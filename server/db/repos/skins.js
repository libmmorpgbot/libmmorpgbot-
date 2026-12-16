'use strict';
// ── Скины и гача ────────────────────────────────────────────────────────────
// Коллекция скинов игрока, надетый скин и крутки баннеров (GACHA_BANNERS,
// shared/definitions.js). Всё — внутри транзакции вызывающего, под
// lockPlayer: списание валюты, счётчик гаранта, выдача скинов и запись в
// gacha_log либо проходят вместе, либо не проходят вовсе.
//
// Броски — crypto, как в repos/craft.js: результат крутки стоит реальных
// денег, и предсказуемый Math.random здесь неуместен.

const crypto = require('crypto');
const { query, hasColumn } = require('../index');
const items = require('./items');
const money = require('./money');
const progression = require('./progression');
const {
  SKINS, skinById, SKIN_RARITIES, SKIN_STAR_MAX, SKIN_DUP_REFUND, GACHA_BANNERS, gachaCost,
  WSKINS, wskinById, WSKIN_DUP_REFUND, WSKIN_KIND_OF_CLS, WSKIN_KIND_NAME,
} = require('../../../shared/definitions');

class SkinError extends Error {
  constructor(code, msg) { super(msg); this.code = code; this.userMessage = msg; }
}
const err = (code, msg) => { throw new SkinError(code, msg); };

const RAND_MAX = 2 ** 30;
function rand() { return crypto.randomInt(RAND_MAX) / RAND_MAX; }
function pickOne(list) { return list[crypto.randomInt(list.length)]; }

async function ready() {
  return hasColumn('player_progress', 'skin_active');
}

const _rank = r => SKIN_RARITIES.indexOf(r);

// Редкость по шансам баннера. `atLeast` — нижняя граница (гарант): шансы
// ниже неё отбрасываются, остальные нормируются.
function rollRarity(banner, atLeast = null) {
  const entries = Object.entries(banner.odds)
    .filter(([r]) => !atLeast || _rank(r) >= _rank(atLeast));
  const total = entries.reduce((s, [, p]) => s + p, 0);
  let x = rand() * total;
  for (const [r, p] of entries) { if ((x -= p) < 0) return r; }
  return entries[entries.length - 1][0];
}

// Скин нужной редкости из пула баннера: скины персонажей или оружия.
// Оружие: эффект с шансом WSKIN_FX_SHARE (если эффекты этой редкости есть),
// иначе модель случайного вида оружия (клинок, лук или посох) — не только
// вида класса крутящего. Вид выбирается равновероятно, потом модель внутри
// него: иначе почти всегда падали бы клинки — их в каталоге в разы больше.
const WSKIN_FX_SHARE = 0.35;
function pickSkin(rarity, poolKind = null) {
  if (poolKind !== 'wskin') {
    const pool = SKINS.filter(s => s.rarity === rarity);
    return pool.length ? pickOne(pool) : null;
  }
  const fx = WSKINS.filter(w => w.type === 'fx' && w.rarity === rarity);
  const models = WSKINS.filter(w => w.type === 'model' && w.rarity === rarity);
  if (fx.length && (!models.length || rand() < WSKIN_FX_SHARE)) return pickOne(fx);
  if (!models.length) return null;
  const kinds = [...new Set(models.map(w => w.kind))];
  const kind = pickOne(kinds);
  return pickOne(models.filter(w => w.kind === kind));
}

// Надетые модель и эффект оружия. Своей колонки у них нет — лежат в
// player_progress.gacha_pity под ключом WSKIN_EQUIP_KEY: так скины оружия
// не требуют миграции (а с ней — ручного migrate-now.sh перед деплоем).
// Ключ с «_» — гарантом баннера он не бывает (id баннеров без «_»), и
// stateOf отдаёт клиенту pity без него.
const WSKIN_EQUIP_KEY = '_wskin';
function wskinEquipOf(pity) {
  const e = (pity && pity[WSKIN_EQUIP_KEY]) || {};
  const m = wskinById(e.m), f = wskinById(e.f);
  return { model: m && m.type === 'model' ? m.id : null, fx: f && f.type === 'fx' ? f.id : null };
}

// Облик — отдельно от надетого (трансмог). Надетое даёт статы и навыки,
// облик решает, что видно на персонаже. Лежит рядом, в gacha_pity под
// WSKIN_LOOK_KEY: { s, m, f } — скин, модель, эффект оружия. Нет значения —
// облик как у надетого; LOOK_NONE — показать без него (облик класса / родное
// оружие / без эффекта); id — свой скин из коллекции. Что из этого годится
// (класс, вид оружия, есть ли в коллекции), решает stats.compute на каждом
// пересчёте — так смена класса не оставляет чужой облик.
const WSKIN_LOOK_KEY = '_look';
const LOOK_NONE = '-';
const LOOK_SLOTS = ['s', 'm', 'f'];
function lookOf(pity) {
  const e = (pity && pity[WSKIN_LOOK_KEY]) || {};
  const out = {};
  for (const k of LOOK_SLOTS) out[k] = typeof e[k] === 'string' && e[k] ? e[k] : null;
  return out;
}

// ── чтение ──────────────────────────────────────────────────────────────────
async function stateOf(db, playerId) {
  if (!await ready()) return { enabled: false };
  const { rows: own } = await query(db,
    'SELECT skin_id, stars, copies FROM player_skins WHERE player_id = $1', [playerId]);
  const { rows: pr } = await query(db,
    'SELECT skin_active, gacha_pity FROM player_progress WHERE player_id = $1', [playerId]);
  const owned = {}, wowned = {};
  for (const r of own) {
    if (skinById(r.skin_id)) owned[r.skin_id] = { stars: r.stars, copies: r.copies };
    else if (wskinById(r.skin_id)) wowned[r.skin_id] = { stars: r.stars, copies: r.copies };
  }
  const pityAll = (pr[0] && pr[0].gacha_pity) || {};
  const pity = {};
  for (const k of Object.keys(pityAll)) if (k[0] !== '_') pity[k] = pityAll[k];
  return {
    enabled: true,
    owned,
    wowned,
    wequip: wskinEquipOf(pityAll),
    look: lookOf(pityAll),
    active: (pr[0] && skinById(pr[0].skin_active)) ? pr[0].skin_active : null,
    pity,
  };
}

// ── надеть / снять ──────────────────────────────────────────────────────────
async function equip(db, playerId, skinId) {
  if (!await ready()) err('off', 'Скины ещё не включены на сервере');
  let id = null;
  if (skinId) {
    const sk = skinById(skinId);
    if (!sk) err('bad_skin', 'Неизвестный скин');
    const { rows: pc } = await query(db, 'SELECT char_class FROM player_progress WHERE player_id = $1', [playerId]);
    if (!pc[0] || sk.cls !== pc[0].char_class) err('wrong_class', 'Этот скин другого класса — он даёт бонус из коллекции, но надеть его нельзя');
    const { rows } = await query(db,
      'SELECT 1 FROM player_skins WHERE player_id = $1 AND skin_id = $2', [playerId, skinId]);
    if (!rows.length) err('not_owned', 'Этого скина у вас нет');
    id = skinId;
  }
  await query(db, 'UPDATE player_progress SET skin_active = $2, updated_at = now() WHERE player_id = $1',
    [playerId, id]);
  // Скин дает статы — они часть БМ.
  await require('./stats').refreshBm(db, playerId);
  return { active: id };
}

// ── крутка ──────────────────────────────────────────────────────────────────
// count — 1 или 10. Возвращает выпавшее по порядку: { skinId, rarity, isNew,
// stars, refund } — refund > 0, когда скин уже на максимуме звёзд и повтор
// вернулся Liberty.
// `paidWith` — крутка уже оплачена чем-то другим (магазин снежинок,
// repos/frost.js): { currency, cost } для gacha_log, Liberty/GRAM не
// списываются. Бросок, гарант и выдача — те же самые.
async function roll(db, playerId, bannerId, count, { paidWith = null } = {}) {
  if (!await ready()) err('off', 'Гача ещё не включена на сервере');
  const banner = Object.hasOwn(GACHA_BANNERS, bannerId) ? GACHA_BANNERS[bannerId] : null;
  if (!banner) err('bad_banner', 'Неизвестный призыв');
  const n = count === 10 ? 10 : 1;

  await items.lockPlayer(db, playerId);

  const cost = paidWith ? paidWith.cost : gachaCost(banner, n);   // с учётом акции (GACHA_SALES)
  const currency = paidWith ? paidWith.currency : banner.currency;
  if (!paidWith) {
    const paid = await money.spend(db, playerId, banner.currency, cost, {
      reason: 'gacha_roll', refType: 'gacha', refId: banner.id,
      idemKey: `gacha:${playerId}:${banner.id}:${crypto.randomUUID()}`,
    });
    if (!paid) {
      err('no_money', `Нужно ${cost.toLocaleString('ru-RU')} ${banner.currency === 'gram' ? 'GRAM' : 'Liberty'}`);
    }
  }

  const { rows: pr } = await query(db,
    'SELECT gacha_pity FROM player_progress WHERE player_id = $1 FOR UPDATE', [playerId]);
  const pityAll = { ...((pr[0] && pr[0].gacha_pity) || {}) };
  let pity = Math.max(0, Math.floor(Number(pityAll[banner.id]) || 0));

  // Броски. Гарант баннера: на pity.n-й крутке подряд без pity.rarity —
  // она выпадает точно. ×10: если среди десяти нет tenGuarantee или выше,
  // последняя перебрасывается с нижней границей tenGuarantee.
  const rarities = [];
  for (let i = 0; i < n; i++) {
    pity++;
    let r = pity >= banner.pity.n ? rollRarity(banner, banner.pity.rarity) : rollRarity(banner);
    if (_rank(r) >= _rank(banner.pity.rarity)) pity = 0;
    rarities.push(r);
  }
  if (n === 10 && banner.tenGuarantee && !rarities.some(r => _rank(r) >= _rank(banner.tenGuarantee))) {
    const r = rollRarity(banner, banner.tenGuarantee);
    rarities[9] = r;
    if (_rank(r) >= _rank(banner.pity.rarity)) pity = 0;
  }
  pityAll[banner.id] = pity;

  // Выдача — ПРЕДМЕТАМИ в сумку (slot 'skin', стопкой): скин можно продать
  // на рынке или активировать (activate ниже — в коллекцию). Место
  // проверяется до записи: каждой новой стопке нужна своя ячейка, а нехватка
  // откатывает всю крутку вместе с оплатой и гарантом.
  const picked = rarities.map(r => pickSkin(r, banner.pool)).filter(Boolean);
  const { rows: haveRows } = await query(db, `
    SELECT DISTINCT item_id FROM player_items
     WHERE player_id = $1 AND container = 'inventory' AND item_id = ANY($2::text[])`,
    [playerId, picked.map(sk => sk.id)]);
  const haveStack = new Set(haveRows.map(r => r.item_id));
  const newStacks = new Set(picked.map(sk => sk.id).filter(id => !haveStack.has(id))).size;
  if (await items.usedSlots(db, playerId) + newStacks > items.SERVER_INV_MAX) {
    err('no_room', `Освободите место в сумке: нужно ${newStacks} ячеек`);
  }
  const { rows: own } = await query(db,
    'SELECT skin_id FROM player_skins WHERE player_id = $1', [playerId]);
  const inColl = new Set(own.map(r => r.skin_id));
  const results = [];
  for (const skin of picked) {
    const rowId = await items.add(db, playerId, skin.id, { qty: 1, source: 'gacha', sourceRef: banner.id });
    if (rowId === null) err('no_room', 'Инвентарь полон');
    results.push({ skinId: skin.id, rarity: skin.rarity, isNew: !inColl.has(skin.id), toBag: true,
      ...(banner.pool === 'wskin' ? { wskin: true } : {}) });
  }

  await query(db, 'UPDATE player_progress SET gacha_pity = $2, updated_at = now() WHERE player_id = $1',
    [playerId, JSON.stringify(pityAll)]);
  await query(db, `INSERT INTO gacha_log (player_id, banner, currency, cost, results)
                   VALUES ($1, $2, $3, $4, $5)`,
    [playerId, banner.id, currency, cost, JSON.stringify(results)]);

  // GRAM-крутка засчитывается в VIP (полной ценой, как GRAM-магазин) — через
  // отметку в только что записанной строке gacha_log, см. creditGachaVip.
  const vip = currency === 'gram' ? await progression.creditGachaVip(db, playerId) : null;

  return { banner: banner.id, count: n, cost, results, refund: 0, pity, touchedActive: false, vip };
}

// ── активировать скин из сумки ──────────────────────────────────────────────
// Предмет-скин (тот же id, что у скина) уходит из сумки в коллекцию: новый —
// с 1 звездой, повтор — +1 звезда (до SKIN_STAR_MAX), сверх максимума —
// возврат Liberty (SKIN_DUP_REFUND). qty — сколько штук активировать разом.
async function activate(db, playerId, skinId, qty = 1) {
  if (!await ready()) err('off', 'Скины ещё не включены на сервере');
  const skin = skinById(skinId);
  if (!skin) err('bad_skin', 'Неизвестный скин');
  const n = Math.max(1, Math.min(50, Math.floor(Number(qty) || 1)));
  await items.lockPlayer(db, playerId);
  if (!await items.removeQty(db, playerId, skin.id, n, { reason: 'skin_activate', refType: 'skin', refId: skin.id })) {
    err('no_item', 'Этого скина нет в сумке');
  }
  const { rows } = await query(db,
    'SELECT stars FROM player_skins WHERE player_id = $1 AND skin_id = $2 FOR UPDATE', [playerId, skin.id]);
  let stars = rows.length ? rows[0].stars : 0;
  const isNew = !rows.length;
  let refund = 0;
  for (let i = 0; i < n; i++) {
    if (stars === 0) {
      await query(db, 'INSERT INTO player_skins (player_id, skin_id) VALUES ($1, $2)', [playerId, skin.id]);
      stars = 1;
    } else if (stars < SKIN_STAR_MAX) {
      await query(db, 'UPDATE player_skins SET stars = stars + 1, copies = copies + 1 WHERE player_id = $1 AND skin_id = $2', [playerId, skin.id]);
      stars++;
    } else {
      await query(db, 'UPDATE player_skins SET copies = copies + 1 WHERE player_id = $1 AND skin_id = $2', [playerId, skin.id]);
      refund += SKIN_DUP_REFUND[skin.rarity] || 0;
    }
  }
  if (refund > 0) {
    await money.credit(db, playerId, 'nexum', refund, {
      reason: 'skin_dup_refund', refType: 'skin', refId: skin.id,
      idemKey: `skin_refund:${playerId}:${skin.id}:${crypto.randomUUID()}`,
    });
  }
  // Коллекция дает бонусы (и свой надетый, и чужие за 50%) — статы и БМ.
  await require('./stats').refreshBm(db, playerId);
  return { skinId: skin.id, rarity: skin.rarity, isNew, stars, refund, count: n };
}

// ── скины оружия: активировать из сумки ─────────────────────────────────────
// Как скины персонажей: новый — с 1 звездой, повтор — +1 звезда (до
// SKIN_STAR_MAX, статы WSKIN_STATS растут), сверх максимума — возврат Liberty
// (WSKIN_DUP_REFUND).
async function wActivate(db, playerId, wskinId, qty = 1) {
  if (!await ready()) err('off', 'Скины ещё не включены на сервере');
  const w = wskinById(wskinId);
  if (!w) err('bad_skin', 'Неизвестный скин оружия');
  const n = Math.max(1, Math.min(50, Math.floor(Number(qty) || 1)));
  await items.lockPlayer(db, playerId);
  if (!await items.removeQty(db, playerId, w.id, n, { reason: 'wskin_activate', refType: 'wskin', refId: w.id })) {
    err('no_item', 'Этого скина нет в сумке');
  }
  const { rows } = await query(db,
    'SELECT stars FROM player_skins WHERE player_id = $1 AND skin_id = $2 FOR UPDATE', [playerId, w.id]);
  const isNew = !rows.length;
  let stars = isNew ? 0 : rows[0].stars;
  let refund = 0;
  for (let i = 0; i < n; i++) {
    if (stars === 0) {
      await query(db, 'INSERT INTO player_skins (player_id, skin_id) VALUES ($1, $2)', [playerId, w.id]);
      stars = 1;
    } else if (stars < SKIN_STAR_MAX) {
      await query(db, 'UPDATE player_skins SET stars = stars + 1, copies = copies + 1 WHERE player_id = $1 AND skin_id = $2', [playerId, w.id]);
      stars++;
    } else {
      await query(db, 'UPDATE player_skins SET copies = copies + 1 WHERE player_id = $1 AND skin_id = $2', [playerId, w.id]);
      refund += WSKIN_DUP_REFUND[w.rarity] || 0;
    }
  }
  if (refund > 0) {
    await money.credit(db, playerId, 'nexum', refund, {
      reason: 'wskin_dup_refund', refType: 'wskin', refId: w.id,
      idemKey: `wskin_refund:${playerId}:${w.id}:${crypto.randomUUID()}`,
    });
  }
  // Звезда надетого скина оружия меняет статы и БМ.
  await require('./stats').refreshBm(db, playerId);
  return { wskinId: w.id, rarity: w.rarity, isNew, stars, refund, count: n };
}

// ── скины оружия: надеть / снять ────────────────────────────────────────────
// kind — 'model' или 'fx'; id = null снимает. Модель — только своего вида
// оружия (клинок / лук / посох по классу).
async function wEquip(db, playerId, kind, wskinId) {
  if (!await ready()) err('off', 'Скины ещё не включены на сервере');
  if (kind !== 'model' && kind !== 'fx') err('bad_kind', 'Неизвестный слот');
  let id = null;
  if (wskinId) {
    const w = wskinById(wskinId);
    if (!w || w.type !== kind) err('bad_skin', 'Неизвестный скин оружия');
    if (kind === 'model') {
      const { rows: pc } = await query(db, 'SELECT char_class FROM player_progress WHERE player_id = $1', [playerId]);
      const need = pc[0] && WSKIN_KIND_OF_CLS[pc[0].char_class];
      if (w.kind !== need) err('wrong_kind', `Вашему классу нужно оружие вида «${WSKIN_KIND_NAME[need] || '?'}»`);
    }
    const { rows } = await query(db,
      'SELECT 1 FROM player_skins WHERE player_id = $1 AND skin_id = $2', [playerId, w.id]);
    if (!rows.length) err('not_owned', 'Этого скина оружия у вас нет');
    id = w.id;
  }
  const { rows: pr } = await query(db,
    'SELECT gacha_pity FROM player_progress WHERE player_id = $1 FOR UPDATE', [playerId]);
  const all = { ...((pr[0] && pr[0].gacha_pity) || {}) };
  const cur = wskinEquipOf(all);
  const next = { m: kind === 'model' ? id : cur.model, f: kind === 'fx' ? id : cur.fx };
  if (next.m || next.f) all[WSKIN_EQUIP_KEY] = next; else delete all[WSKIN_EQUIP_KEY];
  await query(db, 'UPDATE player_progress SET gacha_pity = $2, updated_at = now() WHERE player_id = $1',
    [playerId, JSON.stringify(all)]);
  // Надетые скины оружия дают статы — они часть БМ.
  await require('./stats').refreshBm(db, playerId);
  return { model: next.m || null, fx: next.f || null };
}

// ── облик (трансмог) ────────────────────────────────────────────────────────
// slot — 's' (скин), 'm' (модель оружия), 'f' (эффект); id: null — как у
// надетого, LOOK_NONE — без него, иначе свой скин из коллекции подходящего
// класса / вида оружия.
async function setLook(db, playerId, slot, id) {
  if (!await ready()) err('off', 'Скины ещё не включены на сервере');
  if (!LOOK_SLOTS.includes(slot)) err('bad_kind', 'Неизвестный слот');
  let v = null;
  if (id === LOOK_NONE) v = LOOK_NONE;
  else if (id) {
    const { rows: pc } = await query(db, 'SELECT char_class FROM player_progress WHERE player_id = $1', [playerId]);
    const cls = pc[0] && pc[0].char_class;
    if (slot === 's') {
      const sk = skinById(id);
      if (!sk) err('bad_skin', 'Неизвестный скин');
      if (sk.cls !== cls) err('wrong_class', 'Этот скин другого класса — его облик не подойдёт');
    } else {
      const w = wskinById(id);
      if (!w || w.type !== (slot === 'm' ? 'model' : 'fx')) err('bad_skin', 'Неизвестный скин оружия');
      if (slot === 'm' && w.kind !== WSKIN_KIND_OF_CLS[cls]) err('wrong_kind', `Вашему классу нужно оружие вида «${WSKIN_KIND_NAME[WSKIN_KIND_OF_CLS[cls]] || '?'}»`);
    }
    const { rows } = await query(db,
      'SELECT 1 FROM player_skins WHERE player_id = $1 AND skin_id = $2', [playerId, id]);
    if (!rows.length) err('not_owned', 'Этого скина у вас нет');
    v = id;
  }
  const { rows: pr } = await query(db,
    'SELECT gacha_pity FROM player_progress WHERE player_id = $1 FOR UPDATE', [playerId]);
  const all = { ...((pr[0] && pr[0].gacha_pity) || {}) };
  const next = { ...lookOf(all), [slot]: v };
  for (const k of LOOK_SLOTS) if (!next[k]) delete next[k];
  if (Object.keys(next).length) all[WSKIN_LOOK_KEY] = next; else delete all[WSKIN_LOOK_KEY];
  await query(db, 'UPDATE player_progress SET gacha_pity = $2, updated_at = now() WHERE player_id = $1',
    [playerId, JSON.stringify(all)]);
  return lookOf(all);
}

module.exports = { ready, stateOf, equip, setLook, lookOf, LOOK_NONE, WSKIN_LOOK_KEY, roll, _pickSkin: pickSkin, activate, wActivate, wEquip, wskinEquipOf, WSKIN_EQUIP_KEY, rollRarity, SkinError };
