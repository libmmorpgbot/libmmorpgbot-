'use strict';
// ── Background work ─────────────────────────────────────────────────────────
// Four jobs that run on their own clock: reading the chain for deposits,
// reading Telegram for admin button presses, reconciling the ledger, and
// keeping the log partitions ahead of the calendar.
//
// One rule shapes all of them: a background job that fails must be LOUD. The
// failure mode that matters here is not a crash — it is a job that quietly
// stops doing anything. A deposit scanner that cannot reach the chain and a
// scanner with nothing to do look identical from the outside (both credit
// nothing, both raise nothing), and the difference is whether players' money
// is arriving and going nowhere.

const ops = require('./tg-ops');
const tgAdmin = require('./tg-admin');
const cards = require('./ops-cards');
const friendCards = require('./friend-cards');
const snowProofCards = require('./snow-proof-cards');
const usdtCards = require('./usdt-cards');
const gram = require('./db/repos/gram');
const usdt = require('./db/repos/usdt');
const money = require('./db/repos/money');
const items = require('./db/repos/items');
const progression = require('./db/repos/progression');
const { query, stats: poolStats } = require('./db');
const { _GRAM_WITHDRAW_FEE_PCT } = require('./shop');
const { SEASON_PRIZE_AUTO, itemCatalogBase } = require('../shared/definitions');
const friendship = require('./db/repos/friendship');

const DEPOSIT_EVERY_MS = Number(process.env.DEPOSIT_SCAN_MS || 15000);
const RECONCILE_EVERY_MS = Number(process.env.RECONCILE_MS || 6 * 3600 * 1000);
const SEASON_PRIZE_EVERY_MS = Number(process.env.SEASON_PRIZE_MS || 60000);
const TG_POLL_TIMEOUT_S = 25;

const timers = [];

// ── USDT TRC-20 scanner ─────────────────────────────────────────────────────
// Отдельно от TON: своя сеть, свой API (TronGrid), свой счётчик сбоев.
const USDT_EVERY_MS = Number(process.env.USDT_SCAN_MS || 30000);
let _usdtScanning = false;
let _usdtFail = 0;
const _esc = (s) => String(s == null ? '' : s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

// Цена TON для автокурса USDT → GRAM (repos/usdt.js). Не обновилась 3 часа —
// выдача новых заявок закрывается сама; алерт, чтобы это не было тихо.
const USDT_PRICE_EVERY_MS = Number(process.env.USDT_PRICE_MS || 10 * 60 * 1000);
let _usdtPriceFail = 0;
async function refreshUsdtPrice() {
  try {
    await usdt.refreshPrice();
    if (_usdtPriceFail >= 6) await ops.send('alerts', '✅ <b>Цена TON снова обновляется</b> — автокурс USDT работает.').catch(() => {});
    _usdtPriceFail = 0;
  } catch (e) {
    _usdtPriceFail++;
    console.error('[usdt] price:', e.message);
    if (_usdtPriceFail === 6 || _usdtPriceFail === 18) {
      const c = await usdt.getCfg().catch(() => null);
      if (c && c.auto && c.on) {
        await ops.alert('usdt.price.stale', `Цена TON не обновляется уже ~${Math.round(_usdtPriceFail * USDT_PRICE_EVERY_MS / 60000)} мин`,
          'Через 3 часа без цены пополнение USDT закроется само. Можно временно выключить автокурс и задать курс вручную в админке.',
          { ошибка: e.message.slice(0, 200) }).catch(() => {});
      }
    }
  }
}

async function scanUsdt({ notifyPlayer } = {}) {
  if (_usdtScanning) return null;
  _usdtScanning = true;
  try {
    await usdt.expireStale().catch(() => {});
    const res = await usdt.scanOnce();
    if (res.skipped) return res;
    if (res.failed) {
      _usdtFail++;
      if (_usdtFail === 10 || _usdtFail === 100 || _usdtFail === 1000) {
        await ops.alert('usdt.chain.unreachable',
          `Не читается TRON (USDT) уже ~${Math.round(_usdtFail * USDT_EVERY_MS / 60000)} мин`,
          'Переводы не потеряны: метка держится, зачислится, как только TronGrid ответит.',
          { подряд_неудач: _usdtFail });
      }
    } else {
      if (_usdtFail >= 10) await ops.send('alerts', '✅ <b>TRON снова читается</b> — USDT-пополнения зачисляются.');
      _usdtFail = 0;
    }
    for (const c of res.credited) {
      const who = c.username ? '@' + _esc(c.username) : '#' + c.playerId;
      await ops.send('deposits',
        `💵 <b>USDT пополнение</b>\n${who}: <b>${c.usdt} USDT</b> → <b>${c.amount} GRAM</b> (курс ${c.rate})` +
        (c.referral ? `\nРеферал #${c.referral.playerId}: +${c.referral.amount} GRAM` : '') +
        `\n<a href="${_esc(require('./tron').explorerLink(c.txId))}">транзакция</a>`).catch(() => {});
      if (typeof notifyPlayer === 'function') {
        try { await notifyPlayer({ ...c, memo: null }); } catch { /* blocked DM */ }
      }
    }
    for (const u of res.unmatched) {
      await ops.alert('usdt.unmatched.' + u.txId,
        `USDT без заявки: ${u.amount} USDT`,
        'Сумма не совпала ни с одной заявкой (или заявка старше 48 ч). Зачислите вручную после проверки.',
        { от: u.sender, tx: require('./tron').explorerLink(u.txId) }).catch(() => {});
    }
    return res;
  } catch (e) {
    console.error('[usdt] scan error:', e.message);
    return null;
  } finally {
    _usdtScanning = false;
  }
}

// ── deposit scanner ─────────────────────────────────────────────────────────

let _scanning = false;
let _failStreak = 0;

async function scanDeposits({ notifyPlayer } = {}) {
  // Overlap guard. A single flag is enough while this is one process; it
  // becomes a Redis lock the day there are two, and the guard belongs here
  // either way because a slow scan overlapping the next tick would process the
  // same events twice — harmless (crediting is idempotent) but wasteful and
  // confusing in the logs.
  if (_scanning) return null;
  _scanning = true;
  try {
    const res = await gram.scanOnce();

    // A poll that could not reach the chain credits nothing and raises
    // nothing — the exact shape of a silent money outage. Scattered 5xx from
    // the public tier are normal, so the alarm is on CONSECUTIVE failures
    // rather than a count in a window, which would fire on ordinary noise.
    if (res.failed) {
      _failStreak++;
      // ~3 min, ~30 min, ~5 h at a 15s cadence. Escalating rather than
      // repeating, so a long outage stays visible without becoming noise
      // people mute.
      if (_failStreak === 12 || _failStreak === 120 || _failStreak === 1200) {
        const mins = Math.round(_failStreak * DEPOSIT_EVERY_MS / 60000);
        // ops.alert, not ops.send. An unreachable chain is a CONDITION that
        // persists for as long as it persists, and ops.send goes round the
        // throttle, round the burst ceiling and — the part that matters here —
        // round the alert accounting on /health. So the one number that answers
        // "поднимался ли вообще алерт" never counted the money outage, which is
        // the alert it most needed to count. The escalation steps are far
        // enough apart (~3 min, ~30 min, ~5 h) that the 5-minute window has
        // closed between them and each is still sent in full.
        await ops.alert('deposit.chain.unreachable',
          `Не читается блокчейн уже ~${mins} мин`,
          'Депозиты НЕ потеряны: метка сканирования держится, всё зачислится '
          + 'автоматически, как только TonAPI ответит.',
          { подряд_неудач: _failStreak });
      }
    } else if (_failStreak >= 12) {
      // Left on ops.send deliberately, unlike the outage above it. This fires
      // at most once per outage and it is the message that CANCELS an alarm —
      // if the burst ceiling held it back, everyone would go on believing the
      // deposits were still stuck. A recovery notice is worth more delivered
      // than accounted for.
      await ops.send('alerts',
        `✅ <b>Блокчейн снова читается</b> — сканирование возобновлено, ` +
        `переводы за время сбоя зачисляются сейчас.`);
      _failStreak = 0;
    } else {
      _failStreak = 0;
    }

    for (const c of res.credited) {
      await cards.postDepositCredited(c);
      if (typeof notifyPlayer === 'function') {
        try { await notifyPlayer(c); } catch { /* a blocked DM is not a failed deposit */ }
      }
    }
    for (const u of res.unmatched) await cards.postUnmatched(u);

    return res;
  } catch (err) {
    // The scanner must never die. A throw here would stop deposits for
    // everyone until someone noticed the process was quiet.
    console.error('[workers] deposit scan:', err);
    await ops.alertError('deposit.scan', 'Ошибка сканера депозитов', err);
    return null;
  } finally {
    _scanning = false;
  }
}

// ── Telegram polling for the ops bot ────────────────────────────────────────
// Long-poll getUpdates. Only the ops bot is polled here — the game bot is a
// different token and a different process concern, and Telegram allows
// getUpdates from exactly one place per token.

let _offset = 0;
let _polling = false;

// ── a restart is not a second poller ────────────────────────────────────────
// getUpdates holds a connection open for TG_POLL_TIMEOUT_S. On SIGTERM the
// loop's `while (_polling)` cannot notice anything until that request returns,
// so the old process kept Telegram's poll slot for up to 25 seconds after it
// was told to stop — and the NEW process, starting immediately, was told
// Conflict.
//
// The old handling of that made it far worse than the cause: it raised
// "Бот опрашивается из двух мест" and then slept SIXTY SECONDS. So every
// deploy cost a minute of a bot that answered nothing, plus an alarm about a
// second process that did not exist. That is the whole of "бот або дуже довго
// відповідає, або не відповідає".
//
// Three changes. The in-flight request is now abortable, so stop() ends it at
// once and the slot is released before the next process asks for it. A
// conflict backs off briefly and escalates instead of sleeping a flat minute.
// And it only alarms once the conflict has PERSISTED — a handful of seconds
// around a restart is expected and means nothing.
let _pollAbort = null;
const CONFLICT_ALERT_AFTER = 6;      // ~30s of genuine overlap before alarming

// Takes the whole options object rather than picking one callback out of it:
// the callbacks reachable from a button press have grown from one to two
// (a withdrawal decision, and a stranded transfer being placed), and a
// destructure here is a place for the next one to be silently dropped.
async function pollOps(opts = {}) {
  const token = process.env.TG_OPS_BOT_TOKEN || '';
  if (!token || _polling) return;
  _polling = true;
  let conflicts = 0;

  const loop = async () => {
    while (_polling) {
      try {
        const url = `https://api.telegram.org/bot${token}/getUpdates` +
          `?offset=${_offset}&timeout=${TG_POLL_TIMEOUT_S}` +
          `&allowed_updates=${encodeURIComponent('["callback_query","message"]')}`;
        _pollAbort = new AbortController();
        const timer = setTimeout(() => _pollAbort && _pollAbort.abort(),
          (TG_POLL_TIMEOUT_S + 10) * 1000);
        let res;
        try { res = await fetch(url, { signal: _pollAbort.signal }); }
        finally { clearTimeout(timer); _pollAbort = null; }
        const data = await res.json();
        if (!data.ok) {
          if (/conflict/i.test(data.description || '')) {
            conflicts++;
            if (conflicts === CONFLICT_ALERT_AFTER) {
              await ops.alert('tg.conflict', 'Бот опрашивается из двух мест',
                'getUpdates возвращает Conflict дольше 30 секунд. Кнопки выводов и /admin работать не будут, пока второй процесс не остановлен.');
            }
            // 1s, 2s, 4s… to 10s. The overlap around a restart clears in one
            // or two of these.
            await new Promise(r => setTimeout(r, Math.min(10000, 1000 * 2 ** Math.min(conflicts - 1, 4))));
          } else {
            // Anything else — a bad token, Telegram having a moment. `continue`
            // on its own made this a tight loop hammering the API.
            console.error('[workers] getUpdates:', data.description);
            await new Promise(r => setTimeout(r, 3000));
          }
          continue;
        }
        conflicts = 0;
        for (const upd of data.result) {
          _offset = upd.update_id + 1;
          try {
            if (upd.callback_query) await _onCallback(upd.callback_query, opts);
            else if (upd.message) {
              // Each returns whether it took the message, so a command that
              // belongs to neither is simply ignored rather than answered
              // twice or answered wrongly.
              //
              // The unmatched-deposit reply goes FIRST. Its prompt marker is
              // ⟨UDEP:n⟩, which tg-admin's /⟨([a-z]+):([0-9]*)⟩/ cannot match —
              // both belts, because the cost of getting this order wrong is
              // an admin naming who should receive 15 TON and being shown a
              // player card instead.
              if (await cards.handleUnmatchedReply(upd.message)) { /* taken */ }
              else if (!await tgAdmin.handle(upd.message)) {
                await ops.handleTopicIdCommand(upd.message);
              }
            }
          } catch (err) {
            // One malformed update must not stop the loop, and the offset has
            // already advanced so it will not be retried forever.
            console.error('[workers] update:', err);
            await ops.alertError('tg.update', 'Ошибка обработки апдейта', err);
          }
        }
      } catch (err) {
        // Network errors are expected on a long poll; back off briefly rather
        // than hammering. An abort is not an error at all — it is stop() doing
        // exactly what it was asked, and the loop is about to end.
        if (!_polling) break;
        if (err.name !== 'TimeoutError' && err.name !== 'AbortError') {
          console.error('[workers] poll:', err.message);
        }
        await new Promise(r => setTimeout(r, 2000));
      }
    }
  };
  loop();
}

async function _onCallback(cq, { notifyPlayer, notifyCredit, notifyFriendReward, notifySnowProof, notifyUsdt } = {}) {
  // The admin panel first: its buttons all start `a:` and belong to nobody
  // else. A withdrawal card's do not, so the two cannot be confused.
  if (await tgAdmin.handleCallback(cq)) return;

  // Placing a stranded transfer — `u:` — and it returns null when the press
  // was not one of its own, exactly like the withdrawal handler below.
  if (await cards.handleUnmatchedCallback(cq, { notifyCredit }) !== null) return;

  // Заявки на награды «Дружбы» — `fr:` (server/friend-cards.js).
  if (await friendCards.handleCallback(cq, { notify: notifyFriendReward }) !== null) return;

  // Пополнения USDT TRC-20 на ручной проверке — `ud:` (server/usdt-cards.js).
  if (await usdtCards.handleCallback(cq, { notifyCredit, notifyDecided: notifyUsdt }) !== null) return;

  // Еженедельные задания «Мороза»: ссылки на комментарии — `sp:` (server/snow-proof-cards.js).
  if (await snowProofCards.handleCallback(cq, { notify: notifySnowProof }) !== null) return;

  const handled = await cards.handleWithdrawCallback(cq, {
    feePct: _GRAM_WITHDRAW_FEE_PCT,
    notifyPlayer: async (w, action) => {
      if (typeof notifyPlayer !== 'function' || !w) return;
      await notifyPlayer(w, cards.playerWithdrawText(w, action));
    },
  });
  if (handled === null) {
    // Not one of ours. Answered anyway so the client's spinner stops.
    await ops.answerCallback(cq.id, '');
  }
}

// ── reconciliation ──────────────────────────────────────────────────────────
// The check that makes the ledger worth having: for every account, the sum of
// everything that ever moved must equal what the balance says. An empty result
// is the expected one, and the day it stops being empty is the day money moved
// outside repos/money.js — which is exactly the signal that did not exist
// before, when a balance was a number with no history to check it against.
async function reconcile() {
  try {
    const drift = await money.reconcile(null);
    if (!drift.length) return { ok: true, drift: 0 };

    const lines = drift.slice(0, 10).map(d =>
      `• игрок ${d.playerId} · ${d.currency}: баланс ${d.balance}, журнал ${d.ledgerTotal} (расхождение ${d.drift})`);
    // ── why this is an alert and not a send ─────────────────────────────────
    // Drift is PERSISTENT STATE. Once a balance and its ledger disagree they go
    // on disagreeing until somebody fixes the row, so ops.send here posted the
    // whole report again every reconcile cycle, for ever — past the per-key
    // throttle that exists to collapse exactly this, past the burst ceiling,
    // and past the alert counters /health reports. A report that arrives every
    // six hours unchanged is a report that gets muted, and a muted channel is
    // where the NEXT drift goes to die.
    //
    // Through ops.alert it is one message, then a count when it repeats, then a
    // summary when the window closes — and it shows up in ops.status().alerts,
    // which is how anyone finds out the ledger check is even running.
    await ops.alert('money.drift', 'Расхождение баланса и журнала',
      `Счетов с расхождением: ${drift.length}\n${lines.join('\n')}`
      + (drift.length > 10 ? `\n… и ещё ${drift.length - 10}` : '')
      + `\n\nЭто значит, что деньги двигались в обход repos/money.js.`,
      { счетов: drift.length });
    return { ok: false, drift: drift.length };
  } catch (err) {
    console.error('[workers] reconcile:', err);
    await ops.alertError('reconcile', 'Ошибка сверки баланса', err);
    return null;
  }
}

// ── the same check, for items ───────────────────────────────────────────────
// The item half of the sentence above: for every account and every catalog
// item, the sum of everything that ever moved must equal the quantity that
// account holds. Until migration 012 there was no such sum to compare against,
// so an item that appeared from nowhere left no trace at all — which is the
// asymmetry the ledger was built to close, and this is the thing that actually
// reads it.
//
// A SEPARATE function on the same timer rather than two halves of one, because
// a throw in either must not take the other's report with it. The money check
// is the one that has been trusted for months; a new check next to it must not
// be able to silence it.
async function reconcileItems() {
  try {
    const drift = await items.reconcile(null);
    // null, not an empty array: the ledger table does not exist yet, so there
    // is nothing to compare and NOTHING IS BEING PROVED. Reported as its own
    // state rather than as a clean run — "no drift found" and "no check ran"
    // must never print the same way, which is how a switched-off check survives
    // a release.
    if (drift === null) {
      console.warn('[workers] сверка предметов пропущена — миграция 012 не применена');
      return { ok: false, skipped: true };
    }
    if (!drift.length) return { ok: true, drift: 0 };

    const lines = drift.slice(0, 10).map(d =>
      `• игрок ${d.playerId} · ${d.itemId}: на руках ${d.held}, журнал ${d.ledgerTotal} (расхождение ${d.drift})`);
    // ops.alert for the same reason the money one uses it: drift is persistent
    // state, so a plain send would repost the whole report every cycle until
    // somebody fixed the row — past the throttle that exists to collapse
    // exactly this, and into the muting that loses the NEXT one.
    await ops.alert('items.drift', 'Расхождение предметов и журнала',
      `Пар «счёт+предмет» с расхождением: ${drift.length}\n${lines.join('\n')}`
      + (drift.length > 10 ? `\n… и ещё ${drift.length - 10}` : '')
      + `\n\nЭто значит, что предметы появились или исчезли в обход repos/items.js.`,
      { пар: drift.length });
    return { ok: false, drift: drift.length };
  } catch (err) {
    console.error('[workers] reconcileItems:', err);
    await ops.alertError('reconcile.items', 'Ошибка сверки предметов', err);
    return null;
  }
}

// ── season prizes ────────────────────────────────────────────────────────────
// Credits places 1-10's GRAM prize the moment the season ends. Database-only
// (no chain, no Telegram), so — like reconcile/reconcileItems below — it runs
// on every process regardless of OPS_LIVE, and distributeSeasonPrizes itself
// is the thing that makes a tick every minute harmless once it's done: gated
// shut by seasonActive() while the season runs, and a no-op once every
// top-10 row already has a prize_paid_at.
async function paySeasonPrizes() {
  // Текущий сезон (платит сам, когда кончится, если у мест есть `gram`) и
  // закрытые сезоны из SEASON_PRIZE_AUTO — 4-й раздаётся всем победителям
  // на первом же тике после выкатки.
  const seasons = [...new Set([progression.CURRENT_SEASON, ...SEASON_PRIZE_AUTO])];
  for (const season of seasons) {
    try {
      const res = await progression.distributeSeasonPrizes(null, season);
      if (res && res.paid) {
        await ops.send('alerts', `🏆 Сезон ${season}: начислены призы ${res.paid} игрокам, всего ${res.gram} GRAM.`);
      }
    } catch (err) {
      console.error('[workers] season prizes:', err);
      await ops.alertError('season.prizes', `Ошибка начисления призов сезона ${season}`, err);
    }
  }
}

// ── рейтинг мороза: ежедневная награда ──────────────────────────────────────
// Тик раз в минуту; раздаёт, только когда кончился новый день МСК
// (repos/frost.js payDaily — повторный тик за тот же день ничего не делает).
let _frostPaying = false;
async function payFrostDaily() {
  if (_frostPaying) return;
  _frostPaying = true;
  try {
    const res = await require('./db/repos/frost').payDaily();
    if (res && res.paid) {
      await ops.send('alerts', `❄ Рейтинг мороза за ${res.day}: снежинки ${res.paid} игрокам, всего ${res.total}.`);
    }
  } catch (err) {
    console.error('[workers] frost daily:', err);
    await ops.alertError('frost.daily', 'Ошибка ежедневной награды рейтинга мороза', err);
  } finally {
    _frostPaying = false;
  }
}

// ── рейтинг: сверка БМ ──────────────────────────────────────────────────────
// См. syncAllBm (db/repos/stats.js). Раз на старте — чтобы рейтинг сошёлся с
// формулой после выкатки, — и дальше раз в сутки на случай пути, который
// забыл refreshBm.
let _bmSyncing = false;
async function syncBm() {
  if (_bmSyncing) return;
  _bmSyncing = true;
  try {
    // Пороги CLAN_LEVELS могли поменяться с выкаткой — сперва привести
    // сохранённые уровни кланов к опыту, иначе БМ ниже посчитается со старым
    // % атаки клана.
    const moved = await require('./db/repos/clans').syncLevels();
    if (moved.length) console.log(`[workers] уровень клана пересчитан: ${moved.length}`);
    const res = await require('./db/repos/stats').syncAllBm();
    if (res.changed) console.log(`[workers] БМ пересчитан: ${res.changed} из ${res.total}`);
  } catch (err) {
    console.error('[workers] syncBm:', err);
    await ops.alertError('bm.sync', 'Ошибка пересчёта БМ для рейтинга', err);
  } finally {
    _bmSyncing = false;
  }
}

// ── maintenance ─────────────────────────────────────────────────────────────
// Log partitions must exist before the month they cover. A partitioned table
// with no partition for today rejects every insert, so this running late is a
// hard failure rather than a slow one.
async function maintain() {
  try {
    await query(null, 'SELECT ensure_log_partitions(2)');
    // Два месяца, а не шесть. Журнал отвечает на вопрос «что случилось с моим
    // предметом на той неделе», и за пределами пары месяцев его никто не
    // задаёт — а вот денежный и предметный реестры хранят движения ценностей
    // без срока и звёркой сводятся. Шесть месяцев при прежнем объёме были бы
    // несколькими гигабайтами строк «убил моба».
    await query(null, 'SELECT drop_old_log_partitions(2)');
    await gram.expireStaleIntents(null);
  } catch (err) {
    console.error('[workers] maintain:', err);
    await ops.alertError('maintain', 'Ошибка обслуживания БД', err);
  }
}

// ── комбо — админам в бот, сразу на неделю ─────────────────────────────────
// Комбинация меняется вместе с датой базы (CURRENT_DATE, server/db/repos/
// friendship.js) и заранее известна (HMAC от даты). Поэтому админам приходит
// одно сообщение на 7 дней вперёд, а следующее — когда неделя кончится. В kv
// лежит последний день, который уже был отправлен; условный upsert
// срабатывает ровно один раз — ни перезапуск, ни второй процесс не пришлют
// то же самое повторно. Сообщение — в личку каждому админу (TG_ADMIN_IDS) от
// операторского бота; если админов нет или никому не дошло — в топик алертов.
const COMBO_ANNOUNCE_EVERY_MS = 5 * 60 * 1000;
const COMBO_KV_KEY = 'daily_combo_announced_until';
const COMBO_WEEK_DAYS = 7;
const _WD = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

async function announceCombo() {
  if (!ops.isLive()) return;
  try {
    // Отправленная неделя ещё не кончилась — ничего не шлём. Иначе
    // забираем отметку «до какого дня отправлено» одним условным upsert.
    const { rows } = await query(null, `
      INSERT INTO kv (key, value) VALUES ($1, (CURRENT_DATE + $2::int - 1)::text)
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
       WHERE kv.value IS NULL OR kv.value < CURRENT_DATE::text
      RETURNING key`, [COMBO_KV_KEY, COMBO_WEEK_DAYS]);
    if (!rows.length) return;

    const week = await friendship.comboWeek(null, COMBO_WEEK_DAYS);
    const name = id => { const d = itemCatalogBase(id); return d ? d.name : id; };
    const fmt = d => { const [y, m, dd] = d.split('-'); return `${dd}.${m} ${_WD[new Date(Date.UTC(+y, +m - 1, +dd)).getUTCDay()]}`; };
    const html = `🐾 <b>Комбо на неделю — ${ops.esc(fmt(week[0].day))} … ${ops.esc(fmt(week[week.length - 1].day))}</b>\n\n`
      + week.map(w => `<b>${ops.esc(fmt(w.day))}</b>: ${w.combo.map(id => ops.esc(name(id))).join(' → ')}`).join('\n');
    let sent = 0;
    for (const id of ops.adminIds()) {
      if (await ops.dm(id, html)) sent++;
    }
    if (!sent) await ops.send('alerts', html);
  } catch (err) {
    console.error('[workers] combo announce:', err.message);
  }
}

// ── lifecycle ───────────────────────────────────────────────────────────────

function start(opts = {}) {
  // Run once at boot so a partition or an expiry gap is closed immediately
  // rather than at the first scheduled tick — and so does a season-end prize
  // owed since before a restart, rather than waiting out SEASON_PRIZE_EVERY_MS.
  maintain();
  paySeasonPrizes();
  syncBm();

  // Reconciliation and partition maintenance are database-only and safe
  // anywhere. The other two reach OUTSIDE this process — the chain and the
  // operators' bot — and a test run must not do either: polling getUpdates a
  // second time takes the live server's withdrawal buttons away from it, and
  // scanning aims the deposit reader at a wallet holding real money.
  timers.push(setInterval(() => reconcile(), RECONCILE_EVERY_MS));
  // On the money check's clock, not one of its own. The two answer the same
  // question about different nouns, and an operator reading the alerts should
  // not have to work out which of two cadences a silence belongs to.
  timers.push(setInterval(() => reconcileItems(), RECONCILE_EVERY_MS));
  timers.push(setInterval(() => maintain(), 6 * 3600 * 1000));
  timers.push(setInterval(() => paySeasonPrizes(), SEASON_PRIZE_EVERY_MS));
  payFrostDaily();
  timers.push(setInterval(() => payFrostDaily(), 60000));
  timers.push(setInterval(() => syncBm(), 24 * 3600 * 1000));

  const live = ops.isLive();
  if (live) {
    announceCombo();
    timers.push(setInterval(() => announceCombo(), COMBO_ANNOUNCE_EVERY_MS));
    timers.push(setInterval(() => scanDeposits(opts), DEPOSIT_EVERY_MS));
    // USDT зачисляется после проверки админом (server/usdt-cards.js), поэтому
    // сканер сети не запускается — scanUsdt остаётся для будущего автозачисления.
    refreshUsdtPrice();
    timers.push(setInterval(() => { refreshUsdtPrice(); usdt.expireStale().catch(() => {}); }, USDT_PRICE_EVERY_MS));
    pollOps(opts);
  } else {
    console.log('[workers] OPS_LIVE выключен — сканирование депозитов и опрос бота не запущены');
  }

  // unref so these never hold the process open during a shutdown.
  for (const t of timers) t.unref();
  return { deposits: live ? DEPOSIT_EVERY_MS : 0, reconcile: RECONCILE_EVERY_MS, live };
}

function stop() {
  _polling = false;
  // Ends the long poll NOW rather than up to 25 seconds from now. Without
  // this the departing process holds Telegram's poll slot well past its own
  // shutdown, and the next one starts into a Conflict it did not cause.
  if (_pollAbort) { try { _pollAbort.abort(); } catch { /* already gone */ } _pollAbort = null; }
  for (const t of timers) clearInterval(t);
  timers.length = 0;
}

// Reported on /health so "is the scanner alive" has an answer that is not
// "check the logs".
function status() {
  return {
    // Whether this process is allowed to reach outside itself at all. On the
    // /health page it answers "is the deposit scanner actually running", which
    // used to be unanswerable without reading the logs.
    live: ops.isLive(),
    depositScanFailStreak: _failStreak,
    usdtScanFailStreak: _usdtFail,
    scanning: _scanning,
    opsPolling: _polling,
    pool: poolStats(),
  };
}

module.exports = { start, stop, status, scanDeposits, scanUsdt, refreshUsdtPrice, reconcile, reconcileItems, maintain, pollOps, paySeasonPrizes, payFrostDaily };
