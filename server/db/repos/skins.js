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
const {
  SKINS, skinById, SKIN_RARITIES, SKIN_STAR_MAX, SKIN_DUP_REFUND, GACHA_BANNERS,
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

function pickSkin(rarity) {
  const pool = SKINS.filter(s => s.rarity === rarity);
  return pool.length ? pickOne(pool) : null;
}

// ── чтение ──────────────────────────────────────────────────────────────────
async function stateOf(db, playerId) {
  if (!await ready()) return { enabled: false };
  const { rows: own } = await query(db,
    'SELECT skin_id, stars, copies FROM player_skins WHERE player_id = $1', [playerId]);
  const { rows: pr } = await query(db,
    'SELECT skin_active, gacha_pity FROM player_progress WHERE player_id = $1', [playerId]);
  const owned = {};
  for (const r of own) if (skinById(r.skin_id)) owned[r.skin_id] = { stars: r.stars, copies: r.copies };
  return {
    enabled: true,
    owned,
    active: (pr[0] && skinById(pr[0].skin_active)) ? pr[0].skin_active : null,
    pity: (pr[0] && pr[0].gacha_pity) || {},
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
async function roll(db, playerId, bannerId, count) {
  if (!await ready()) err('off', 'Гача ещё не включена на сервере');
  const banner = Object.hasOwn(GACHA_BANNERS, bannerId) ? GACHA_BANNERS[bannerId] : null;
  if (!banner) err('bad_banner', 'Неизвестный призыв');
  const n = count === 10 ? 10 : 1;

  await items.lockPlayer(db, playerId);

  const cost = banner.cost * n;
  const paid = await money.spend(db, playerId, banner.currency, cost, {
    reason: 'gacha_roll', refType: 'gacha', refId: banner.id,
    idemKey: `gacha:${playerId}:${banner.id}:${crypto.randomUUID()}`,
  });
  if (!paid) {
    err('no_money', `Нужно ${cost.toLocaleString('ru-RU')} ${banner.currency === 'gram' ? 'GRAM' : 'Liberty'}`);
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

  // Выдача. Звёзды и копии — по очереди, так что два одинаковых скина в одной
  // десятке дают новый скин и сразу +1 звезду.
  const { rows: own } = await query(db,
    'SELECT skin_id, stars FROM player_skins WHERE player_id = $1 FOR UPDATE', [playerId]);
  const stars = new Map(own.map(r => [r.skin_id, r.stars]));
  const results = [];
  let refund = 0;
  for (const rarity of rarities) {
    const skin = pickSkin(rarity);
    if (!skin) continue;
    const had = stars.get(skin.id);
    let res;
    if (had == null) {
      await query(db, `INSERT INTO player_skins (player_id, skin_id) VALUES ($1, $2)`, [playerId, skin.id]);
      stars.set(skin.id, 1);
      res = { skinId: skin.id, rarity, isNew: true, stars: 1, refund: 0 };
    } else if (had < SKIN_STAR_MAX) {
      await query(db, `UPDATE player_skins SET stars = stars + 1, copies = copies + 1
                        WHERE player_id = $1 AND skin_id = $2`, [playerId, skin.id]);
      stars.set(skin.id, had + 1);
      res = { skinId: skin.id, rarity, isNew: false, stars: had + 1, refund: 0 };
    } else {
      await query(db, `UPDATE player_skins SET copies = copies + 1
                        WHERE player_id = $1 AND skin_id = $2`, [playerId, skin.id]);
      const back = SKIN_DUP_REFUND[rarity] || 0;
      refund += back;
      res = { skinId: skin.id, rarity, isNew: false, stars: had, refund: back };
    }
    results.push(res);
  }
  if (refund > 0) {
    await money.credit(db, playerId, 'nexum', refund, {
      reason: 'gacha_dup_refund', refType: 'gacha', refId: banner.id,
      idemKey: `gacha_refund:${playerId}:${banner.id}:${crypto.randomUUID()}`,
    });
  }

  await query(db, 'UPDATE player_progress SET gacha_pity = $2, updated_at = now() WHERE player_id = $1',
    [playerId, JSON.stringify(pityAll)]);
  await query(db, `INSERT INTO gacha_log (player_id, banner, currency, cost, results)
                   VALUES ($1, $2, $3, $4, $5)`,
    [playerId, banner.id, banner.currency, cost, JSON.stringify(results)]);

  // Звезда надетого скина поднялась — статы и БМ тоже.
  const { rows: act } = await query(db,
    'SELECT skin_active FROM player_progress WHERE player_id = $1', [playerId]);
  const active = act[0] && act[0].skin_active;
  const touchedActive = !!active && results.some(r => r.skinId === active && !r.isNew && !r.refund);
  // Скины чужих классов дают бонус прямо из коллекции, так что статы и БМ
  // меняет почти любая крутка — пересчёт всегда (handler шлёт pushStats).
  await require('./stats').refreshBm(db, playerId);

  return { banner: banner.id, count: n, cost, results, refund, pity, touchedActive };
}

module.exports = { ready, stateOf, equip, roll, rollRarity, SkinError };
