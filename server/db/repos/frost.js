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
const { SEASON_SNOWFLAKE_POINTS, SNOWMAN_ICE_HIT, SNOWMAN_ICE_KILL, FROST_SHOP, frostShopOffer, FROST_SHOP_WEEK_LIMIT, seasonWeekKey, seasonDayKey, FROST_DAILY_PRIZES, frostDailyPrize } = require('../../../shared/definitions');

const ITEM = 'snowflake';

async function ready() { return hasColumn('frost_rating', 'pending'); }
// Миграция 062 (недельный лимит магазина) применена. Без неё магазин закрыт:
// покупать без счётчика — значит без лимита.
async function shopReady() { return hasColumn('frost_shop_buys', 'bought'); }

// Миграция 063 (ежедневная награда рейтинга) применена.
async function dailyReady() { return hasColumn('frost_daily_prizes', 'delivered'); }

// ── Заработанные снежинки: рейтинг мороза и очки сезона ─────────────────────
// Каждая снежинка из активности (снеговик, событие «Снеговики», задания «Мороза»)
// идёт в frost_rating.ice_total — по нему рейтинг — и даёт
// SEASON_SNOWFLAKE_POINTS очков сезона. Награда за место в рейтинге сюда не
// попадает (иначе первые места сами себя подпирали бы), купленные на маркете —
// тоже: это не «заработано».
// Забег и задания попадают в рейтинг с миграции 069 (колонка rush_tasks —
// и метка): до неё их сосчитает сам перенос в миграции, после — этот код.
async function _allSourcesReady() { return hasColumn('frost_rating', 'rush_tasks'); }
async function seasonForSnow(db, playerId, qty) {
  const pts = Math.floor(Number(qty) || 0) * SEASON_SNOWFLAKE_POINTS;
  if (pts > 0) await require('./progression').addSeasonPoints(db, playerId, pts);
}
// Забег и задания (repos/snowevents.js grantSnowflakes). Строка frost_rating
// уже есть и заблокирована вызывающим.
async function earnedExtra(db, playerId, qty) {
  const n = Math.floor(Number(qty) || 0);
  if (n <= 0) return;
  if (await _allSourcesReady()) {
    await query(db, `UPDATE frost_rating SET ice_total = ice_total + $2, rush_tasks = rush_tasks + $2, updated_at = now()
      WHERE player_id = $1`, [playerId, n]);
  }
  await seasonForSnow(db, playerId, n);
}

// Положить `qty` снежинок в рюкзак. true — легли, false — места нет.
async function _toBag(db, playerId, qty, sourceRef, source = 'snowman') {
  if (qty <= 0) return true;
  const rowId = await items.add(db, playerId, ITEM, { qty, source, sourceRef });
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
      await seasonForSnow(t, pid, ice);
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

// Сколько каждого товара игрок купил на этой неделе: { week, limit,
// bought: { offerId: n } }. Окно «Мороз» рисует по нему «осталось N из 2».
async function shopState(db, playerId, now = Date.now()) {
  if (!await shopReady()) return null;
  const week = seasonWeekKey(now);
  const bought = {};
  for (const o of FROST_SHOP) bought[o.id] = 0;
  const { rows } = await query(db,
    'SELECT offer_id, bought FROM frost_shop_buys WHERE player_id = $1 AND week = $2', [playerId, week]);
  for (const r of rows) if (r.offer_id in bought) bought[r.offer_id] = Number(r.bought);
  return { week, limit: FROST_SHOP_WEEK_LIMIT, bought };
}

// qty — сколько штук товара (не больше остатка недельного лимита); крутка —
// только по одной. Возвращает { offerId, qty, spent, item?, bonusSP?, gacha?,
// shop } — gacha — результат skins.roll для окна с выпавшими скинами, shop —
// свежий shopState.
async function buy(db, playerId, offerId, qty, now = Date.now()) {
  const offer = frostShopOffer(offerId);
  if (!offer) ferr('bad_offer', 'Такого товара нет');
  // Не указано — одна штука; указано — ровно столько (0, дробь, мусор — отказ,
  // а не «одна по умолчанию»).
  const n = qty == null ? 1 : Number(qty);
  if (!Number.isInteger(n) || n < 1 || n > FROST_SHOP_WEEK_LIMIT || (offer.gacha && n !== 1)) {
    ferr('bad_qty', 'Неверное количество');
  }
  if (!await shopReady()) ferr('closed', 'Магазин временно закрыт');
  const spent = offer.price * n;
  const week = seasonWeekKey(now);

  // Порядок блокировок как везде: сначала игрок, потом его строка лимита.
  await items.lockPlayer(db, playerId);
  await query(db, `INSERT INTO frost_shop_buys (player_id, week, offer_id) VALUES ($1, $2, $3)
    ON CONFLICT (player_id, week, offer_id) DO NOTHING`, [playerId, week, offer.id]);
  const { rows: lim } = await query(db, `SELECT bought FROM frost_shop_buys
    WHERE player_id = $1 AND week = $2 AND offer_id = $3 FOR UPDATE`, [playerId, week, offer.id]);
  const before = Number(lim[0].bought);
  const left = Math.max(0, FROST_SHOP_WEEK_LIMIT - before);
  if (left <= 0) ferr('limit', `Лимит на этой неделе исчерпан: ${FROST_SHOP_WEEK_LIMIT} шт.`);
  if (n > left) ferr('limit', `На этой неделе можно купить ещё ${left} шт.`);
  await query(db, `UPDATE frost_shop_buys SET bought = bought + $4, updated_at = now()
    WHERE player_id = $1 AND week = $2 AND offer_id = $3`, [playerId, week, offer.id, n]);

  const ok = await items.removeQty(db, playerId, ITEM, spent,
    { reason: 'frost_shop', refType: 'frost_shop', refId: offer.id });
  if (!ok) ferr('not_enough', `Нужно ${spent} снежинок`);

  const out = { offerId: offer.id, qty: n, spent };
  if (offer.item) {
    const rowId = await items.add(db, playerId, offer.item,
      { qty: (offer.qty || 1) * n, source: 'frost_shop', sourceRef: `${offer.id}:${week}:${before + 1}` });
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
  out.shop = await shopState(db, playerId, now);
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

// ── Ежедневная награда рейтинга ─────────────────────────────────────────────
// Раз в сутки (workers.js, тик раз в минуту): закончился день МСК — первые
// места рейтинга получают снежинки по FROST_DAILY_PRIZES. Место — на момент
// раздачи, в том же порядке, что top(). Вставка строки дня в frost_daily_runs
// — замок «уже роздано»: второй процесс ждёт на ней первого и уходит ни с чем.
// Самая первая раздача после выкатки ничего не платит, а только ставит
// отметку — награда идёт с первой полной полуночи, а не задним числом за день,
// когда о ней никто не знал.
// Возвращает null (нечего делать) или { day, first?, paid, total }.
async function payDaily(now = Date.now()) {
  if (!await ready() || !await dailyReady()) return null;
  const day = seasonDayKey(now - 86400000);
  const lastRank = Math.max(...FROST_DAILY_PRIZES.map(p => p.to));
  return tx(async (t) => {
    const { rows: before } = await query(t, 'SELECT 1 FROM frost_daily_runs LIMIT 1');
    const { rowCount } = await query(t,
      'INSERT INTO frost_daily_runs (day) VALUES ($1) ON CONFLICT DO NOTHING', [day]);
    if (!rowCount) return null;
    if (!before.length) return { day, first: true, paid: 0, total: 0 };
    const real = require('./players').realPlayerSql('p');
    const { rows: top } = await query(t, `
      SELECT r.player_id
        FROM frost_rating r
        JOIN players p ON p.id = r.player_id AND ${real}
       WHERE r.ice_total > 0
       ORDER BY r.ice_total DESC, r.kills DESC, r.updated_at ASC
       LIMIT $1`, [lastRank]);
    const winners = top.map((r, i) => ({ pid: Number(r.player_id), rank: i + 1, qty: frostDailyPrize(i + 1) }))
      .filter(w => w.qty > 0);
    // Блокировки рюкзаков — по возрастанию id, как в award.
    for (const w of [...winners].sort((a, b) => a.pid - b.pid)) await items.lockPlayer(t, w.pid);
    let total = 0;
    for (const w of winners) {
      const { rows } = await query(t,
        'SELECT pending FROM frost_rating WHERE player_id = $1 FOR UPDATE', [w.pid]);
      const owed = Number(rows[0].pending) + w.qty;
      const ok = await _toBag(t, w.pid, owed, 'daily:' + day, 'frost_daily');
      await query(t, 'UPDATE frost_rating SET pending = $2 WHERE player_id = $1', [w.pid, ok ? 0 : owed]);
      await query(t, `INSERT INTO frost_daily_prizes (day, player_id, rank, qty, delivered)
        VALUES ($1, $2, $3, $4, $5)`, [day, w.pid, w.rank, w.qty, ok]);
      total += w.qty;
    }
    await query(t, 'UPDATE frost_daily_runs SET paid = $2, total = $3 WHERE day = $1', [day, winners.length, total]);
    return { day, paid: winners.length, total };
  });
}

module.exports = { earnedExtra, seasonForSnow, ready, award, payDaily, deliverPending, top, buy, shopState, FrostError, ITEM };
