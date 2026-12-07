'use strict';
// ── Пополнение USDT (TRC-20) → GRAM ────────────────────────────────────────
// Как TON-депозиты (repos/gram.js), только без комментария: у перевода TRC-20
// его нет. Поэтому платёж узнаётся по СУММЕ.
//
//   1. Игрок пишет, сколько хочет отправить (10 USDT). createIntent выдаёт
//      уникальную сумму с «копейками» — 10.0347 — и фиксирует курс: игрок
//      сразу видит, сколько GRAM получит.
//   2. scanOnce читает подтверждённые входящие USDT (server/tron.js) и ищет
//      заявку ровно на эту сумму. Нашёл — GRAM по курсу заявки, один раз.
//   3. Не нашёл (не та сумма, биржа удержала комиссию из суммы, заявка давно
//      истекла) — usdt_unmatched и карточка админам: деньги не теряются,
//      зачисляются руками.
//
// Однократность держат две вещи, независимо: tx_id UNIQUE в usdt_deposits
// (одна транзакция — одна заявка) и idemKey `deposit:usdt:<id>` в ledger
// (одна заявка — одно начисление).
//
// Настройки — kv 'usdt:cfg' (админка, routes/admin2.js): автокурс по цене
// TON со скидкой или ручной курс, адрес TRC-20, минимум, включено ли. Адрес можно задать и env
// USDT_TRC20_WALLET.

const crypto = require('crypto');
const { query, tx } = require('../index');
const money = require('./money');
const tron = require('../../tron');

// Кошелёк проекта для USDT TRC-20 — по умолчанию; админка или env его заменяют.
const DEFAULT_WALLET = 'TMMBL8265PsdTWBUMWbdPsBgXTrtW4VYgz';
const CFG_KEY = 'usdt:cfg';
const WM_KEY = 'usdt:last_ts';
const INTENT_TTL_MS = 60 * 60 * 1000;        // столько показываем «действует до»
const MATCH_GRACE_MS = 48 * 3600 * 1000;     // а сопоставляем — столько
const RESCAN_OVERLAP_MS = 15 * 60 * 1000;    // перечитываем хвост: повторы отсекает tx_id
const MAX_USDT = 100000;
const REFERRAL_PCT = 0.05;

class UsdtError extends Error { constructor(code, msg) { super(msg); this.code = code; this.userMessage = msg; } }
const err = (code, msg) => { throw new UsdtError(code, msg); };

const round = (n, d) => Math.round(Number(n) * 10 ** d) / 10 ** d;

// ── настройки ───────────────────────────────────────────────────────────────
// Курс бывает двух видов:
//   auto (по умолчанию) — по рынку. 1 GRAM = 1 TON, значит за 1 USDT честно
//     1 / цена TON в $; игроку — на `discount`% меньше (запас на колебания
//     и комиссии). Цену TON раз в 10 мин обновляет воркер (refreshPrice).
//   ручной — `rate` из админки, если автокурс выключен.
// Если автокурс включён, а цена давно не обновлялась (PRICE_STALE_MS), выдача
// новых заявок закрывается: старая цена при обвале TON — это раздача GRAM.
const PRICE_KEY = 'usdt:ton_usd';
const PRICE_STALE_MS = 3 * 3600 * 1000;
const DISCOUNT_DEFAULT = 12;

async function _kvJson(db, key) {
  try {
    const { rows } = await query(db, 'SELECT value FROM kv WHERE key = $1', [key]);
    return rows.length ? (JSON.parse(rows[0].value) || {}) : {};
  } catch { return {}; }
}
async function _kvSet(key, val) {
  await query(null, `INSERT INTO kv (key, value) VALUES ($1, $2)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [key, JSON.stringify(val)]);
}

async function getCfg(db = null) {
  const c = await _kvJson(db, CFG_KEY);
  const pr = await _kvJson(db, PRICE_KEY);
  const wallet = String(c.wallet || process.env.USDT_TRC20_WALLET || DEFAULT_WALLET).trim();
  const manualRate = Number(c.rate) > 0 ? Number(c.rate) : 0;
  const auto = c.auto !== false;
  const discount = Number.isFinite(Number(c.discount)) && c.discount !== null && c.discount !== '' ? Number(c.discount) : DISCOUNT_DEFAULT;
  const min = Number(c.min) > 0 ? Number(c.min) : 5;
  const on = c.on !== false;
  const tonUsd = Number(pr.price) > 0 ? Number(pr.price) : 0;
  const priceAt = Number(pr.at) || 0;
  const priceFresh = tonUsd > 0 && Date.now() - priceAt < PRICE_STALE_MS;
  const marketRate = tonUsd > 0 ? round(1 / tonUsd, 6) : 0;
  const rate = auto ? (priceFresh ? round(marketRate * (1 - discount / 100), 4) : 0) : manualRate;
  return {
    wallet, rate, manualRate, auto, discount, min, on,
    tonUsd, priceAt, priceFresh, priceSrc: pr.src || null, marketRate,
    ready: on && rate > 0 && tron.validAddress(wallet),
  };
}
async function setCfg(patch) {
  const cur = await getCfg();
  const next = { wallet: cur.wallet, rate: cur.manualRate, auto: cur.auto, discount: cur.discount, min: cur.min, on: cur.on };
  if (patch.wallet !== undefined) {
    const w = String(patch.wallet || '').trim();
    if (w && !tron.validAddress(w)) err('bad_wallet', 'Неверный адрес TRC-20 (проверьте каждый символ)');
    next.wallet = w;
  }
  if (patch.rate !== undefined && patch.rate !== null && patch.rate !== '') {
    const r = Number(patch.rate);
    if (!(r > 0) || r > 1e6) err('bad_rate', 'Курс — число больше нуля');
    next.rate = round(r, 8);
  }
  if (patch.auto !== undefined) next.auto = !!patch.auto;
  if (patch.discount !== undefined && patch.discount !== null && patch.discount !== '') {
    const d = Number(patch.discount);
    if (!(d >= 0 && d <= 50)) err('bad_discount', 'Скидка от рынка — от 0 до 50%');
    next.discount = round(d, 2);
  }
  if (patch.min !== undefined && patch.min !== null && patch.min !== '') {
    const m = Number(patch.min);
    if (!(m >= 1) || m > MAX_USDT) err('bad_min', 'Минимум — от 1 USDT');
    next.min = round(m, 2);
  }
  if (patch.on !== undefined) next.on = !!patch.on;
  if (!next.auto && !(next.rate > 0)) err('bad_rate', 'Автокурс выключен — задайте курс вручную');
  await _kvSet(CFG_KEY, next);
  return getCfg();
}

// Цена TON в долларах: TonAPI (им уже читаются TON-депозиты), запасной —
// CoinGecko. Цена вне 0.01–1000 $ — сбой источника, не рынок.
async function _fetchJson(url, headers = {}) {
  const ctl = new AbortController();
  const tm = setTimeout(() => ctl.abort(), 10000);
  try {
    const r = await fetch(url, { headers, signal: ctl.signal });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.json();
  } finally { clearTimeout(tm); }
}
const _sane = (p) => Number.isFinite(p) && p > 0.01 && p < 1000;
async function fetchTonUsd() {
  const errs = [];
  try {
    const base = process.env.TONAPI_BASE || 'https://tonapi.io';
    const key = process.env.TONAPI_KEY || '';
    const d = await _fetchJson(`${base}/v2/rates?tokens=ton&currencies=usd`, key ? { Authorization: `Bearer ${key}` } : {});
    const p = Number(d && d.rates && (d.rates.TON || d.rates.ton) && (d.rates.TON || d.rates.ton).prices && ((d.rates.TON || d.rates.ton).prices.USD || (d.rates.TON || d.rates.ton).prices.usd));
    if (_sane(p)) return { price: p, src: 'tonapi' };
    errs.push('tonapi: bad price');
  } catch (e) { errs.push('tonapi: ' + e.message); }
  try {
    const d = await _fetchJson('https://api.coingecko.com/api/v3/simple/price?ids=the-open-network&vs_currencies=usd');
    const p = Number(d && d['the-open-network'] && d['the-open-network'].usd);
    if (_sane(p)) return { price: p, src: 'coingecko' };
    errs.push('coingecko: bad price');
  } catch (e) { errs.push('coingecko: ' + e.message); }
  throw new Error(errs.join('; '));
}
async function refreshPrice() {
  const r = await fetchTonUsd();
  await _kvSet(PRICE_KEY, { price: r.price, src: r.src, at: Date.now() });
  return r;
}

// То, что видит игрок: курс и минимум, без адреса — его выдаёт заявка.
async function publicInfo(db = null) {
  const c = await getCfg(db);
  return { on: c.ready, rate: c.rate, min: c.min };
}

// ── заявка ──────────────────────────────────────────────────────────────────
async function createIntent(db, playerId, want) {
  const c = await getCfg(db);
  if (!c.ready) err('closed', 'Пополнение USDT временно недоступно');
  const base = round(want, 2);
  if (!(base >= c.min)) err('too_small', `Минимум — ${c.min} USDT`);
  if (base > MAX_USDT) err('too_big', `Максимум — ${MAX_USDT} USDT`);
  // Прошлая открытая заявка игрока больше не нужна: показываем одну сумму.
  await query(db, `UPDATE usdt_deposits SET status = 'expired', expires_at = LEAST(expires_at, now())
    WHERE player_id = $1 AND status = 'pending'`, [playerId]);
  // «Копейки» 0.0001–0.0999: до 999 одновременных заявок на одну круглую
  // сумму. Уникальный индекс делает совпадение невозможным, цикл — повтором.
  for (let i = 0; i < 12; i++) {
    const cents = 1 + crypto.randomInt(999);
    const amount = (base + cents / 10000).toFixed(4);
    // ON CONFLICT, а не catch 23505: заявка создаётся внутри транзакции
    // обработчика, и ошибка уникальности оборвала бы всю транзакцию.
    const { rows } = await query(db, `INSERT INTO usdt_deposits (player_id, usdt_amount, rate, expires_at)
      VALUES ($1, $2::numeric, $3::numeric, now() + ($4 || ' milliseconds')::interval)
      ON CONFLICT (usdt_amount) WHERE status IN ('pending', 'expired') AND tx_id IS NULL DO NOTHING
      RETURNING id, usdt_amount, rate, expires_at`, [playerId, amount, c.rate, String(INTENT_TTL_MS)]);
    if (!rows.length) continue;
    const r = rows[0];
    return {
      id: Number(r.id), address: c.wallet, amount: Number(r.usdt_amount).toFixed(4),
      rate: Number(r.rate), gram: round(Number(r.usdt_amount) * Number(r.rate), 4), expiresAt: r.expires_at,
    };
  }
  err('busy', 'Не удалось подобрать сумму, попробуйте ещё раз');
}

// ── сопоставление ───────────────────────────────────────────────────────────
// Заявка на ровно эту сумму, созданная не позже перевода и не раньше окна.
async function _findIntent(t, transfer) {
  const ts = transfer.ts || Date.now();
  const { rows } = await query(t, `SELECT id FROM usdt_deposits
    WHERE usdt_amount = $1::numeric AND status IN ('pending', 'expired') AND tx_id IS NULL
      AND created_at <= to_timestamp($2 / 1000.0) + interval '5 minutes'
      AND created_at >  to_timestamp($2 / 1000.0) - ($3 || ' milliseconds')::interval
    ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [transfer.amount, ts, String(MATCH_GRACE_MS)]);
  return rows.length ? Number(rows[0].id) : null;
}

async function _seen(transfer) {
  const { rows } = await query(null, `SELECT 1 FROM usdt_deposits WHERE tx_id = $1
    UNION ALL SELECT 1 FROM usdt_unmatched WHERE tx_id = $1 LIMIT 1`, [transfer.txId]);
  return rows.length > 0;
}

async function _referral(t, playerId, gram, depId) {
  const { rows } = await query(t, `SELECT r.id AS ref_id FROM players p JOIN players r ON r.telegram_id = p.referred_by
    WHERE p.id = $1`, [playerId]);
  if (!rows.length) return null;
  const bonus = Math.round(Number(gram) * REFERRAL_PCT * 100) / 100;
  if (!(bonus > 0)) return null;
  await money.credit(t, Number(rows[0].ref_id), 'gram', bonus, {
    reason: 'deposit_referral', refType: 'usdt_deposit', refId: String(depId), idemKey: `deposit:usdt:referral:${depId}`,
  });
  return { playerId: Number(rows[0].ref_id), amount: bonus };
}

// Одна транзакция: зачислить по заявке или записать как несопоставленную.
async function _handle(transfer) {
  return tx(async (t) => {
    const id = await _findIntent(t, transfer);
    if (!id) {
      const { rowCount } = await query(t, `INSERT INTO usdt_unmatched (tx_id, usdt_amount, sender, chain_ts)
        VALUES ($1, $2::numeric, $3, to_timestamp($4 / 1000.0)) ON CONFLICT (tx_id) DO NOTHING`,
      [transfer.txId, transfer.amount, transfer.sender, transfer.ts || Date.now()]);
      return rowCount ? { unmatched: transfer } : null;
    }
    const { rows } = await query(t, 'SELECT player_id, rate FROM usdt_deposits WHERE id = $1', [id]);
    const playerId = Number(rows[0].player_id);
    const gram = round(Number(transfer.amount) * Number(rows[0].rate), 8);
    await query(t, `UPDATE usdt_deposits SET status = 'confirmed', tx_id = $2, sender = $3, gram = $4::numeric, credited_at = now()
      WHERE id = $1`, [id, transfer.txId, transfer.sender, gram]);
    const credited = await money.credit(t, playerId, 'gram', gram, {
      reason: 'deposit', refType: 'usdt_deposit', refId: String(id), idemKey: `deposit:usdt:${id}`,
    });
    const referral = await _referral(t, playerId, gram, id);
    const { rows: who } = await query(t, 'SELECT username, telegram_id FROM players WHERE id = $1', [playerId]);
    return { credited: {
      depositId: id, playerId, username: who[0] && who[0].username, telegramId: who[0] && who[0].telegram_id,
      usdt: Number(transfer.amount), rate: Number(rows[0].rate), amount: gram, balance: credited.balance,
      txId: transfer.txId, sender: transfer.sender, referral,
    } };
  });
}

// ── ручная проверка (server/usdt-cards.js) ────────────────────────────────
// «Я оплатил»: последняя заявка игрока уходит на проверку. Хэш транзакции —
// по желанию: с ним админу быстрее найти перевод, и один хэш нельзя зачислить
// дважды (tx_id UNIQUE).
const MAX_OPEN_CLAIMS = 3;
async function claim(db, playerId, txHint) {
  const hint = String(txHint || '').trim().replace(/^0x/i, '');
  if (hint && !/^[0-9a-fA-F]{64}$/.test(hint)) err('bad_hash', 'Хэш транзакции — 64 символа (0-9, a-f). Можно оставить пустым');
  const { rows: open } = await query(db, `SELECT count(*)::int AS n FROM usdt_deposits WHERE player_id = $1 AND status = 'claimed'`, [playerId]);
  if (open[0].n >= MAX_OPEN_CLAIMS) err('too_many', 'Уже есть заявки на проверке — дождитесь решения');
  if (hint) {
    const { rows: dup } = await query(db, `SELECT 1 FROM usdt_deposits WHERE tx_id = $1 OR (tx_hint = $1 AND status IN ('claimed', 'confirmed'))`, [hint.toLowerCase()]);
    if (dup.length) err('dup_hash', 'Эта транзакция уже отправлена на проверку');
  }
  const { rows } = await query(db, `SELECT id FROM usdt_deposits
    WHERE player_id = $1 AND status IN ('pending', 'expired') AND tx_id IS NULL
      AND created_at > now() - ($2 || ' milliseconds')::interval
    ORDER BY created_at DESC LIMIT 1 FOR UPDATE`, [playerId, String(MATCH_GRACE_MS)]);
  if (!rows.length) err('no_intent', 'Сначала получите реквизиты и переведите точную сумму');
  const id = Number(rows[0].id);
  const { rows: r } = await query(db, `UPDATE usdt_deposits SET status = 'claimed', claimed_at = now(), tx_hint = $2
    WHERE id = $1 RETURNING id, usdt_amount, rate, created_at`, [id, hint ? hint.toLowerCase() : null]);
  const { rows: who } = await query(db, 'SELECT username, telegram_id FROM players WHERE id = $1', [playerId]);
  const c = await getCfg(db);
  return {
    id, playerId, username: who[0] && who[0].username, telegramId: who[0] && who[0].telegram_id,
    usdt: Number(r[0].usdt_amount).toFixed(4), rate: Number(r[0].rate),
    gram: round(Number(r[0].usdt_amount) * Number(r[0].rate), 8), txHint: hint ? hint.toLowerCase() : null,
    wallet: c.wallet, createdAt: r[0].created_at,
  };
}

// Решение админа. null — заявка уже решена (или не на проверке).
async function decide(t, id, approve, who) {
  const { rows } = await query(t, `SELECT id, player_id, usdt_amount, rate, tx_hint FROM usdt_deposits
    WHERE id = $1 AND status = 'claimed' FOR UPDATE`, [id]);
  if (!rows.length) return null;
  const d = rows[0], playerId = Number(d.player_id);
  if (!approve) {
    await query(t, `UPDATE usdt_deposits SET status = 'rejected', decided_by = $2, decided_at = now() WHERE id = $1`, [id, who]);
    return { approved: false, playerId, usdt: Number(d.usdt_amount) };
  }
  if (d.tx_hint) {
    const { rows: dup } = await query(t, 'SELECT id FROM usdt_deposits WHERE tx_id = $1', [d.tx_hint]);
    if (dup.length) err('dup_hash', `Эта транзакция уже зачислена (заявка #${dup[0].id})`);
  }
  const gram = round(Number(d.usdt_amount) * Number(d.rate), 8);
  await query(t, `UPDATE usdt_deposits SET status = 'confirmed', tx_id = $2, gram = $3::numeric, credited_at = now(),
    decided_by = $4, decided_at = now() WHERE id = $1`, [id, d.tx_hint || null, gram, who]);
  const credited = await money.credit(t, playerId, 'gram', gram, {
    reason: 'deposit', refType: 'usdt_deposit', refId: String(id), idemKey: `deposit:usdt:${id}`,
  });
  const referral = await _referral(t, playerId, gram, id);
  const { rows: w } = await query(t, 'SELECT username, telegram_id FROM players WHERE id = $1', [playerId]);
  return {
    approved: true, depositId: id, playerId, telegramId: w[0] && w[0].telegram_id, username: w[0] && w[0].username,
    usdt: Number(d.usdt_amount), rate: Number(d.rate), amount: gram, balance: credited.balance,
    txId: d.tx_hint || `usdt-${id}`, referral,
  };
}

async function _watermark() {
  const { rows } = await query(null, 'SELECT value FROM kv WHERE key = $1', [WM_KEY]);
  const n = rows.length ? Number(rows[0].value) : 0;
  return Number.isFinite(n) ? n : 0;
}
async function _setWatermark(v) {
  await query(null, `INSERT INTO kv (key, value) VALUES ($1, $2)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [WM_KEY, String(v)]);
}

// Один проход сканера. { failed, credited[], unmatched[] } — как у gram.scanOnce.
async function scanOnce() {
  const c = await getCfg();
  if (!tron.validAddress(c.wallet)) return { failed: false, skipped: true, credited: [], unmatched: [] };
  let wm = await _watermark();
  // Пустая метка — первый запуск: прошлое кошелька не перечитываем (там нет
  // наших заявок), начинаем с «сейчас минус окно».
  if (!wm) { wm = Date.now() - RESCAN_OVERLAP_MS; await _setWatermark(wm); }
  let transfers;
  try { transfers = await tron.fetchIncoming(c.wallet, wm - RESCAN_OVERLAP_MS); }
  catch (e) { console.error('[usdt] scan:', e.message); return { failed: true, credited: [], unmatched: [] }; }
  const credited = [], unmatched = [];
  let maxTs = wm;
  for (const tr of transfers) {
    if (tr.ts > maxTs) maxTs = tr.ts;
    if (await _seen(tr)) continue;
    const r = await _handle(tr);
    if (r && r.credited) credited.push(r.credited);
    if (r && r.unmatched) unmatched.push(r.unmatched);
  }
  if (maxTs > wm) await _setWatermark(maxTs);
  return { failed: false, credited, unmatched };
}

// Истёкшие ещё сопоставляются (окно MATCH_GRACE_MS) и держат свою сумму;
// старше окна — 'stale': выпадают из уникального индекса, сумма снова свободна.
async function expireStale(db = null) {
  await query(db, `UPDATE usdt_deposits SET status = 'expired' WHERE status = 'pending' AND expires_at < now()`);
  await query(db, `UPDATE usdt_deposits SET status = 'stale'
    WHERE status = 'expired' AND tx_id IS NULL AND created_at < now() - ($1 || ' milliseconds')::interval`, [String(MATCH_GRACE_MS + 3600000)]);
}

module.exports = { claim, decide, getCfg, setCfg, publicInfo, fetchTonUsd, refreshPrice, PRICE_STALE_MS, createIntent, scanOnce, expireStale, UsdtError,
  INTENT_TTL_MS, MATCH_GRACE_MS };
