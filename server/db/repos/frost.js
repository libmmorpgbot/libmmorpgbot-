'use strict';
// ── Мороз: снежинки и рейтинг ───────────────────────────────────────────────
// Таблицы — миграция 061 (frost_rating, frost_log). Снежинки (предмет
// `snowflake`) выдаются за снеговика (server/game/snowman.js) прямо в рюкзак:
// каждому, кто ударил хотя бы раз, — SNOWMAN_ICE_HIT, добившему —
// SNOWMAN_ICE_KILL. Дальше их сдают в Кодекс (snow_atk / snow_def / snow_hp).
//
// Выдача идёт по telegram id — как у рейтинга турнира (repos/tournament.js):
// комната знает игроков по нему, и ударивший, который успел перезайти или
// уйти из игры, всё равно получает свои снежинки. Журнал (снеговик, игрок)
// не даёт выдать дважды.
//
// Рюкзак полон (снежинок в нём ещё нет, а свободной клетки нет) — снежинки
// не сгорают: копятся в frost_rating.pending и доставляются при следующей
// выдаче или при открытии окна «Мороз» (deliverPending).

const { query, tx, hasColumn } = require('../index');
const items = require('./items');
const { SNOWMAN_ICE_HIT, SNOWMAN_ICE_KILL, frostShopOffer, FROST_SHOP_MAX_QTY } = require('../../../shared/definitions');

const ITEM = 'snowflake';

async function ready() { return hasColumn('frost_rating', 'pending'); }

// Положить `qty` снежинок в рюкзак. true — легли, false — места нет.
async function _toBag(db, playerId, qty, sourceRef) {
  if (qty <= 0) return true;
  const rowId = await items.add(db, playerId, ITEM, { qty, source: 'snowman', sourceRef });
  return rowId != null;
}

// snowmanId — id монстра (уникален: этаж + время появления).
// hitters — telegram id всех, кто ударил; killerTg — того, кто добил.
// Возвращает [{ playerId, ice, killer, delivered, pending, total }] — только
// тем, кому что-то выдано в этот раз. delivered — сколько легло в рюкзак
// (вместе с прежними недоставленными), pending — сколько ждёт места.
async function award(snowmanId, hitters, killerTg) {
  if (!await ready()) return [];
  const tgs = [...new Set([...(hitters || []), killerTg].filter(Boolean).map(String))];
  if (!tgs.length) return [];
  return tx(async (t) => {
    const { rows: ps } = await query(t,
      'SELECT id, telegram_id FROM players WHERE telegram_id = ANY($1::text[]) ORDER BY id', [tgs]);
    // Блокировки предметов — первыми и по возрастанию id (см. items.lockPlayer):
    // одна транзакция трогает рюкзаки многих игроков сразу.
    for (const p of ps) await items.lockPlayer(t, Number(p.id));
    const out = [];
    for (const p of ps) {
      const pid = Number(p.id);
      const killer = String(p.telegram_id) === String(killerTg);
      const ice = killer ? SNOWMAN_ICE_KILL : SNOWMAN_ICE_HIT;
      const { rowCount } = await query(t, `
        INSERT INTO frost_log (snowman_id, player_id, ice, killer) VALUES ($1, $2, $3, $4)
        ON CONFLICT DO NOTHING`, [String(snowmanId), pid, ice, killer]);
      if (!rowCount) continue;
      const { rows } = await query(t, `
        INSERT INTO frost_rating (player_id, ice_total, snowmen, kills) VALUES ($1, $2, 1, $3)
        ON CONFLICT (player_id) DO UPDATE SET
          ice_total = frost_rating.ice_total + EXCLUDED.ice_total,
          snowmen = frost_rating.snowmen + 1,
          kills = frost_rating.kills + EXCLUDED.kills,
          updated_at = now()
        RETURNING pending, ice_total`, [pid, ice, killer ? 1 : 0]);
      const owed = Number(rows[0].pending) + ice;
      const ok = await _toBag(t, pid, owed, snowmanId);
      await query(t, 'UPDATE frost_rating SET pending = $2 WHERE player_id = $1', [pid, ok ? 0 : owed]);
      out.push({ playerId: pid, ice, killer, delivered: ok ? owed : 0, pending: ok ? 0 : owed,
        total: Number(rows[0].ice_total) });
    }
    return out;
  });
}

// Доставить недоставленные снежинки, если в рюкзаке появилось место. Внутри
// транзакции вызывающего (s.act). Возвращает { delivered, pending }.
async function deliverPending(db, playerId) {
  if (!playerId || !await ready()) return { delivered: 0, pending: 0 };
  await items.lockPlayer(db, playerId);
  const { rows } = await query(db,
    'SELECT pending FROM frost_rating WHERE player_id = $1 FOR UPDATE', [playerId]);
  const owed = rows.length ? Number(rows[0].pending) : 0;
  if (owed <= 0) return { delivered: 0, pending: 0 };
  const ok = await _toBag(db, playerId, owed, 'pending');
  if (!ok) return { delivered: 0, pending: owed };
  await query(db, 'UPDATE frost_rating SET pending = 0 WHERE player_id = $1', [playerId]);
  return { delivered: owed, pending: 0 };
}

// ── Магазин снежинок ────────────────────────────────────────────────────────
// Снежинки из рюкзака — на товар (FROST_SHOP). Всё в одной транзакции
// вызывающего: списание снежинок и выдача либо проходят вместе, либо нет
// (нет места в рюкзаке — откатывается и списание).
class FrostError extends Error {
  constructor(code, msg) { super(msg); this.code = code; this.userMessage = msg; }
}
const ferr = (code, msg) => { throw new FrostError(code, msg); };

// qty — сколько штук товара; у крутки — 1 или 10 (как на баннере).
// Возвращает { offerId, qty, spent, item?, bonusSP?, gacha? } — gacha —
// результат skins.roll для окна с выпавшими скинами.
async function buy(db, playerId, offerId, qty) {
  const offer = frostShopOffer(offerId);
  if (!offer) ferr('bad_offer', 'Такого товара нет');
  // Не указано — одна штука; указано — ровно столько (0, дробь, мусор — отказ,
  // а не «одна по умолчанию»).
  let n = qty == null ? 1 : Number(qty);
  if (!Number.isInteger(n)) ferr('bad_qty', 'Неверное количество');
  if (offer.gacha && n >= 1) n = n === 10 ? 10 : 1;
  if (!(n >= 1 && n <= FROST_SHOP_MAX_QTY)) ferr('bad_qty', 'Неверное количество');
  const spent = offer.price * n;

  await items.lockPlayer(db, playerId);
  const ok = await items.removeQty(db, playerId, ITEM, spent,
    { reason: 'frost_shop', refType: 'frost_shop', refId: offer.id });
  if (!ok) ferr('not_enough', `Нужно ${spent} снежинок`);

  const out = { offerId: offer.id, qty: n, spent };
  if (offer.item) {
    const rowId = await items.add(db, playerId, offer.item,
      { qty: (offer.qty || 1) * n, source: 'frost_shop', sourceRef: offer.id });
    if (rowId == null) ferr('no_room', 'Освободите место в рюкзаке');
    out.item = offer.item; out.itemQty = (offer.qty || 1) * n;
  }
  if (offer.bonusSP) {
    await query(db, 'UPDATE player_progress SET bonus_sp = bonus_sp + $2, updated_at = now() WHERE player_id = $1',
      [playerId, offer.bonusSP * n]);
    out.bonusSP = offer.bonusSP * n;
  }
  if (offer.gacha) {
    // Тот же бросок, гарант и выдача скинов в рюкзак, что за Liberty; в
    // gacha_log — валюта «snowflake» и цена в снежинках.
    out.gacha = await require('./skins').roll(db, playerId, offer.gacha, n,
      { paidWith: { currency: 'snowflake', cost: spent } });
  }
  return out;
}

// Рейтинг мороза: первые `limit` по всем заработанным снежинкам и место самого
// игрока, если он ниже. realPlayerSql — тот же фильтр тестовых аккаунтов, что
// у прочих рейтингов.
async function top(db, myPlayerId, limit = 50) {
  if (!await ready()) return { ready: false, rows: [], me: null };
  const real = require('./players').realPlayerSql('p');
  const { rows } = await query(db, `
    SELECT p.username, r.ice_total, r.kills, r.snowmen, pp.lvl AS level, pp.char_class
      FROM frost_rating r
      JOIN players p ON p.id = r.player_id AND ${real}
      LEFT JOIN player_progress pp ON pp.player_id = r.player_id
     WHERE r.ice_total > 0
     ORDER BY r.ice_total DESC, r.kills DESC, r.updated_at ASC
     LIMIT $1`, [limit]);
  let me = null;
  if (myPlayerId) {
    const { rows: m } = await query(db, `
      SELECT r.pending, r.ice_total, r.kills, r.snowmen,
             (SELECT count(*)::int FROM frost_rating q
               WHERE q.ice_total > r.ice_total
                  OR (q.ice_total = r.ice_total AND q.kills > r.kills)
                  OR (q.ice_total = r.ice_total AND q.kills = r.kills AND q.updated_at < r.updated_at)) + 1 AS rank
        FROM frost_rating r WHERE r.player_id = $1`, [myPlayerId]);
    if (m.length) {
      me = { rank: m[0].rank, pending: Number(m[0].pending), total: Number(m[0].ice_total),
        kills: Number(m[0].kills), snowmen: Number(m[0].snowmen) };
    }
  }
  return {
    ready: true,
    rows: rows.map(r => ({ username: r.username, total: Number(r.ice_total), kills: Number(r.kills),
      snowmen: Number(r.snowmen), level: r.level, charClass: r.char_class })),
    me,
  };
}

module.exports = { ready, award, deliverPending, top, buy, FrostError, ITEM };
