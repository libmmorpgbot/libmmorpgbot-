'use strict';
// ── Quests, season, VIP and daily attempts ──────────────────────────────────
// Everything here is a "this may happen only once" rule, and every one of them
// was previously a value inside the client-writable blob:
//
//   specialQuestsDone : []      omit an id and the reward is claimable again
//   vipPending        : [...]   write a tier in and get its items for free
//   seasonTicket      : true    a permanent x2 xp / drop / Liberty bonus
//   seasonPoints2     : n       decides who takes a real USDT prize
//   fearAttempts      : n       reset it and the daily limit is gone
//
// The sanitizer eventually stripped each of them — but only after each had
// been exploited, and only for the exact key someone remembered. The pattern
// that keeps producing the bug is storing "has this happened" as a NUMBER OR
// FLAG THE CLIENT SENDS BACK.
//
// Here a claim is a ROW. Its existence is the fact. There is no field to omit,
// because absence is what "not claimed" already means, and the primary key is
// what makes a second claim impossible rather than merely checked-for.

const crypto = require('crypto');
const { query, tx, hasColumn } = require('../index');
const items = require('./items');
const money = require('./money');
const {
  VIP_CUMULATIVE, QUEST_DEF, questComplete, seasonActive, armIndexForLevel,
  SEASON_REF_POINTS, SEASON_REF_LEVEL, SEASON_END_AT, SEASON_RATING_MIN_POINTS,
  SEASON_EVENT_POINTS, SEASON_EVENT_WIN_POINTS,
  SEASON_PRIZES, PAST_SEASON, seasonPrizeGram, SEASON_NUMBER, SEASON_PRIZE_AUTO, SEASON_TOURNAMENT_FINAL_POINTS, SEASON_ENHANCE_POINTS, SEASON_ADV_BOOK_POINTS,
  SEASON_BOOK_BURN_POINTS, SEASON_EMPOWER_POINTS, disassembleRangeOf,
  BOOK_DISASSEMBLE_OUT, isLegendaryBook, bookDisassemblePool, DISASSEMBLE_BATCH_MAX,
  SEASON_SHOP_POINTS_PER_GRAM, SEASON_MARKET_BUY_POINTS_PER_GRAM, SEASON_MARKET_SELL_POINTS_PER_GRAM, SEASON_SNOWFLAKE_POINTS,
  SEASON_TOURNAMENT_WIN_POINTS, SEASON_FARM_KILL_TARGET, SEASON_FARM_KILL_POINTS,
  SEASON_FARM2_KILL_TARGET, SEASON_FARM2_KILL_POINTS,
  SEASON_FARM_HIGH_KILL_TARGET, SEASON_FARM_HIGH_KILL_POINTS, CRAFT_MATS,
  SEASON_TICKET_SEASON, SEASON_DAILY_TASKS, SEASON_WEEKLY_TASKS, SEASON_SHOP, seasonDayKey, seasonWeekKey,
} = require('../../../shared/definitions');

class ProgressionError extends Error {
  constructor(code, msg) { super(msg); this.code = code; this.userMessage = msg; }
}
const err = (code, msg) => { throw new ProgressionError(code, msg); };

// The season a date belongs to. Kept as an explicit number rather than derived
// from "is the current season active", so a claim written a second before the
// deadline is still attributed to the season it was earned in.
// Сезон 5 — номер в shared/definitions.js (SEASON_NUMBER), один на сервер и клиент.
const CURRENT_SEASON = SEASON_NUMBER;

// ── special quests ──────────────────────────────────────────────────────────
// One row per (player, quest). The PRIMARY KEY is the once-only rule: the
// second INSERT raises 23505 rather than needing a "have they already?" read
// that another request can land between.

async function claimSpecialQuest(db, playerId, questId) {
  const { rows: q } = await query(db,
    'SELECT id, reward_gold, reward_xp, reward_nexum, active FROM special_quests WHERE id = $1',
    [questId]);
  if (!q.length || !q[0].active) err('no_quest', 'Завдання недоступне');

  const { rowCount } = await query(db, `
    INSERT INTO player_special_quests (player_id, quest_id) VALUES ($1, $2)
    ON CONFLICT DO NOTHING`, [playerId, questId]);
  // Zero rows means the row was already there — already claimed. Not an error
  // worth a stack trace, but definitely not a second payout.
  if (!rowCount) err('already', 'Нагороду вже отримано');

  const reward = q[0];
  const idem = `special_quest:${playerId}:${questId}`;
  if (Number(reward.reward_gold) > 0) {
    await money.credit(db, playerId, 'gold', Number(reward.reward_gold),
      { reason: 'special_quest', refType: 'special_quest', refId: String(questId), idemKey: `${idem}:gold` });
  }
  if (Number(reward.reward_nexum) > 0) {
    await money.credit(db, playerId, 'nexum', Number(reward.reward_nexum),
      { reason: 'special_quest', refType: 'special_quest', refId: String(questId), idemKey: `${idem}:nexum` });
  }
  return {
    gold: Number(reward.reward_gold), xp: Number(reward.reward_xp), nexum: Number(reward.reward_nexum),
  };
}

async function claimedSpecialQuests(db, playerId) {
  const { rows } = await query(db,
    'SELECT quest_id FROM player_special_quests WHERE player_id = $1', [playerId]);
  return rows.map(r => Number(r.quest_id));
}

// ── the quest chain ─────────────────────────────────────────────────────────
// Counters are server-written from events the server already sees (kills,
// purchases, joining a clan). The client used to hold them, so it could walk
// the whole 60-quest chain in one go by reporting them complete.

// One counter, up by n. jsonb_set with the create flag, because the path may
// not exist yet, and in SQL rather than read-modify-write in JS so that two
// kills landing in the same tick both count.
async function bumpQuest(db, playerId, key, by = 1) {
  const n = Math.max(1, Math.floor(Number(by)) || 1);
  const { rows } = await query(db, `
    UPDATE player_progress
       SET quest_kills = jsonb_set(
             quest_kills, ARRAY[$2],
             to_jsonb(COALESCE((quest_kills ->> $2)::int, 0) + $3::int), true),
           updated_at = now()
     WHERE player_id = $1
    RETURNING quest_idx, quest_kills`, [playerId, String(key), n]);
  return rows.length ? { questIdx: rows[0].quest_idx, questKills: rows[0].quest_kills } : null;
}

async function questState(db, playerId) {
  const { rows } = await query(db,
    'SELECT quest_idx, quest_kills FROM player_progress WHERE player_id = $1', [playerId]);
  return rows.length ? { questIdx: rows[0].quest_idx, questKills: rows[0].quest_kills } : null;
}

// ── which counters a kill moves ─────────────────────────────────────────────
// Only the ACTIVE quest's counters are touched. That is not an optimisation:
// counting for quests further down the chain would let a player arrive at one
// already complete, having never seen it.
//
// The name matched against is the CATALOG name — 'Крыса страж' — not the
// decorated one the player reads on screen ('Свирепая Крыса страж'). The rank
// prefix is a display detail of the monster's level, and quests are written
// against the species.
//
// This whole rule was absent from the rewrite. `bumpQuestKill` existed, was
// correct, and was called with `result.enemyName` — a field no code path has
// ever set. Every kill evaluated `if (undefined)` and moved on. Two players
// spent a day at it: 174k gold earned, quest one of sixty still on zero.
// `count` — сколько таких убийств засчитать разом. Онлайн это всегда одно;
// больше приходит только от оффлайн-фарма (server/offline-farm.js), который
// отдаёт убийства пачкой по виду.
async function questOnKill(db, playerId, { eid, rlvl, count = 1 } = {}) {
  const st = await questState(db, playerId);
  if (!st) return null;
  const q = QUEST_DEF[Math.max(0, Math.floor(Number(st.questIdx)) || 0)];
  if (!q) return null;

  if ((q.type === 'kill' || q.type === 'kill_multi') && eid) {
    // Matched and counted by SPECIES ID. It used to look the enemy up by eid,
    // take its display NAME, and both match and store under that — which ties
    // the whole quest chain to one language, because the client translates
    // those names and then cannot find its own counters. See the eids binding
    // in shared/definitions.js.
    if ((q.eids || []).includes(eid)) return bumpQuest(db, playerId, eid, count);
    return null;
  }

  // The legacy floor quests. With one seamless world there is no floor to walk
  // into any more, so reaching the corridor a kill happened in is what stands
  // in for clearing it — the same rule the client applied.
  const arm = rlvl > 0 ? armIndexForLevel(rlvl) : 0;
  if (q.type === 'dungeon_clear' && arm > q.floor) {
    const have = Math.max(0, Math.floor(Number((st.questKills || {})['_dungeon_' + q.floor])) || 0);
    if (have < q.count) return bumpQuest(db, playerId, '_dungeon_' + q.floor, q.count - have);
    return null;
  }
  if (q.type === 'goto_floor' && arm >= q.targetFloor) {
    return bumpQuest(db, playerId, '_floor_' + q.targetFloor, 1);
  }
  return null;
}

// ── заточка ────────────────────────────────────────────────────────────────
// Квесты «Заточи предмет до +N» (type 'enhance' в QUEST_DEF). Зачитывается по
// РЕЗУЛЬТАТУ успешного броска — из обработчика enhanceItem, единственного
// места, где уровень заточки вообще достигается. Владение вещью не считается:
// купленный на рынке +5 квест не закрывает.
//
// Отдельная функция, а не questOnEvent, по двум причинам, и обе про порог:
//   ключ несёт сам порог (_enhance_2/_3/_5), так что каждый из трёх квестов
//     зарабатывается отдельно — дойти до +5 на квесте с +2 не отдаёт два
//     следующих;
//   счётчик — ФЛАГ, а не сумма: bumpQuest прибавляет, и вторая заточка до
//     того же порога записала бы двойку. Читается он через `>= 1`, так что на
//     поведение это не влияет, но в записи игрока лежала бы неправда.
//
// Как и у остальных счётчиков, двигается только ТЕКУЩИЙ квест: иначе игрок
// добирался бы до квеста уже выполненным.
async function questOnEnhance(db, playerId, newEnhance) {
  const lvl = Math.max(0, Math.floor(Number(newEnhance)) || 0);
  const st = await questState(db, playerId);
  if (!st) return null;
  const q = QUEST_DEF[Math.max(0, Math.floor(Number(st.questIdx)) || 0)];
  if (!q || q.type !== 'enhance' || lvl < q.enhance) return null;
  const key = '_enhance_' + q.enhance;
  if (Math.max(0, Math.floor(Number((st.questKills || {})[key])) || 0) >= 1) return null;
  return bumpQuest(db, playerId, key, 1);
}

// Counters that are not kills. Each is only moved while the quest that reads
// it is the active one, for the same reason questOnKill checks.
async function questOnEvent(db, playerId, type, key, by = 1) {
  const st = await questState(db, playerId);
  if (!st) return null;
  const q = QUEST_DEF[Math.max(0, Math.floor(Number(st.questIdx)) || 0)];
  if (!q || q.type !== type) return null;
  return bumpQuest(db, playerId, key, by);
}

// Advancing the chain is guarded by questComplete() — the same shared function
// the client uses to enable the button, so the two cannot disagree about
// whether a quest is done. `quest_idx = $2` in the WHERE is what stops a
// double-tap claiming the same quest twice.
async function claimQuest(db, playerId, questIdx) {
  const { rows } = await query(db, `
    SELECT quest_idx, quest_kills, lvl FROM player_progress
     WHERE player_id = $1 FOR UPDATE`, [playerId]);
  if (!rows.length) err('no_player', 'Гравця не знайдено');
  const st = rows[0];
  if (st.quest_idx !== questIdx) err('wrong_quest', 'Це не поточне завдання');

  const def = QUEST_DEF[questIdx];
  if (!def) err('no_quest', 'Завдання не існує');
  // questComplete(q, kills, lvl) — three arguments, not two. Handing it one
  // object meant `kills` was the WRAPPER: every `kills[name]` lookup missed,
  // every count read zero, and `lvl` was undefined so a level quest compared
  // against 1. No quest of any type could be claimed, ever, regardless of what
  // the counters held.
  if (!questComplete(def, st.quest_kills, st.lvl)) {
    err('not_done', 'Завдання ще не виконано');
  }

  await query(db, `
    UPDATE player_progress SET quest_idx = quest_idx + 1, quest_kills = '{}'::jsonb, updated_at = now()
     WHERE player_id = $1 AND quest_idx = $2`, [playerId, questIdx]);
  return { nextIdx: questIdx + 1, reward: def.reward || {} };
}

// ── VIP ─────────────────────────────────────────────────────────────────────
// Progress accrues from real GRAM spending. The tiers a player has crossed but
// not collected live in an array; claiming empties it and grants the items in
// the same transaction, so a claim that fails delivery grants nothing.

async function addVipSpend(db, playerId, gramAmount) {
  const amt = Number(gramAmount);
  if (!Number.isFinite(amt) || amt <= 0) return null;

  const { rows } = await query(db, `
    UPDATE player_vip SET deposited = deposited + $2::numeric, updated_at = now()
     WHERE player_id = $1
    RETURNING level, deposited`, [playerId, amt]);
  if (!rows.length) return null;

  const deposited = Number(rows[0].deposited);
  const was = rows[0].level;
  // The highest threshold this total has reached. Derived from the total, not
  // incremented — so a correction to `deposited` cannot leave the level behind.
  // Against VIP_CUMULATIVE, not VIP_THRESHOLDS directly: the latter is only the
  // per-level delta, and comparing a lifetime total against a single step's
  // cost let one purchase clear several levels at once (shared/definitions.js).
  let now = 0;
  for (let i = 0; i < VIP_CUMULATIVE.length; i++) if (deposited >= VIP_CUMULATIVE[i]) now = i;
  if (now <= was) return { level: was, deposited, newTiers: [] };

  const gained = [];
  for (let t = was + 1; t <= now; t++) gained.push(t);
  await query(db, `
    UPDATE player_vip SET level = $2, pending = pending || $3::smallint[]
     WHERE player_id = $1`, [playerId, now, gained]);
  return { level: now, deposited, newTiers: gained };
}

// ── крутки скинов за GRAM → VIP ─────────────────────────────────────────────
// Каждая GRAM-крутка (gacha_log, repos/skins.js) засчитывается в VIP полной
// ценой, как покупка в GRAM-магазине. Один UPDATE и отмечает незасчитанные
// крутки, и возвращает их сумму: две параллельные транзакции (крутка и вход)
// не засчитают одну крутку дважды — вторая ждёт блокировку строки и после
// неё уже не выбирает её. Зовётся при крутке и при входе в игру, так что
// крутки, сделанные до этой правки, засчитываются при следующем входе.
// Транзакция вызывающего обязательна: отметка и начисление — вместе или никак.
async function creditGachaVip(db, playerId) {
  if (!await hasColumn('gacha_log', 'vip_counted')) return null;   // миграция 059 ещё не прошла
  const { rows } = await query(db, `
    UPDATE gacha_log SET vip_counted = true
     WHERE player_id = $1 AND currency = 'gram' AND NOT vip_counted
    RETURNING cost`, [playerId]);
  const sum = rows.reduce((acc, r) => acc + Number(r.cost || 0), 0);
  if (!(sum > 0)) return null;
  // addVipSpend молча ничего не делает без строки player_vip — а крутки уже
  // отмечены. Строка создаётся при регистрации, это страховка.
  await query(db, 'INSERT INTO player_vip (player_id) VALUES ($1) ON CONFLICT DO NOTHING', [playerId]);
  return addVipSpend(db, playerId, sum);
}

// Collects every pending tier. The array is cleared in the SAME statement that
// reads it, so two clicks cannot both see the same tiers — the second finds an
// empty array. The old version read, awaited, then cleared, and the window
// between handed out the whole item set twice.
async function claimVip(db, playerId, itemsForTier) {
  await items.lockPlayer(db, playerId);

  // RETURNING old.pending — a PostgreSQL 18 feature, and the reason this is
  // one statement instead of three.
  //
  // A plain RETURNING gives the NEW row, so `RETURNING pending` after setting
  // it to '{}' returns an empty array: the tiers were consumed and the caller
  // was handed nothing to grant. That is exactly the bug — silently eating a
  // player's VIP rewards — and it only showed up because the test counted the
  // items granted rather than trusting the call to have worked.
  //
  // The alternative on older PostgreSQL is SELECT ... FOR UPDATE, then UPDATE:
  // correct, but two statements, and the gap between them is where the old
  // Mongo code handed out the whole item set twice.
  const { rows } = await query(db, `
    UPDATE player_vip SET pending = '{}', updated_at = now()
     WHERE player_id = $1 AND array_length(pending, 1) > 0
    RETURNING old.pending AS claimed, new.level AS level`, [playerId]);
  if (!rows.length) return { tiers: [], granted: [] };

  const tiers = rows[0].claimed.map(Number);
  const granted = [];
  for (const tier of tiers) {
    for (const it of (itemsForTier(tier) || [])) {
      // A throw here rolls the whole thing back INCLUDING the array clear, so
      // the tiers stay claimable. That is the behaviour the old code had to
      // implement by hand ("nothing is consumed on failure: vipPending is left
      // intact") and got wrong when the clear and the grant were separate.
      if (await items.add(db, playerId, it.id,
          { qty: it.qty || 1, enhance: it.enhance || 0, source: 'vip', sourceRef: 'tier' }) === null) {
        err('no_room', 'Інвентар повний — звільніть місце і заберіть нагороди знову');
      }
      granted.push(it);
    }
  }
  return { tiers, granted, level: rows[0].level };
}

// Билет — только если куплен на ТЕКУЩИЙ сезон билета (SEASON_TICKET_SEASON).
// До миграции 035 колонки нет: тогда билета нет ни у кого (3-й сезон кончился).
async function _ticketColOk() { return hasColumn('player_vip', 'season_ticket_season'); }

async function vipOf(db, playerId) {
  const colOk = await _ticketColOk();
  const { rows } = await query(db,
    `SELECT level, deposited, pending, season_ticket,
            ${colOk ? 'season_ticket_season' : '0 AS season_ticket_season'}
       FROM player_vip WHERE player_id = $1`, [playerId]);
  if (!rows.length) return { level: 0, deposited: 0, pending: [], seasonTicket: false };
  return {
    level: rows[0].level, deposited: Number(rows[0].deposited),
    pending: rows[0].pending.map(Number),
    seasonTicket: !!rows[0].season_ticket && Number(rows[0].season_ticket_season) === SEASON_TICKET_SEASON,
  };
}

// Once per account, and the conditional write is what makes it so: two
// purchases sent together cannot both spend, because the second matches no row.
//
// INSERT ... ON CONFLICT, а не голый UPDATE. Голый UPDATE не находит строки,
// если её нет, — и тогда билет за 10 GRAM просто не записывается: buyPackage
// (server/db/repos/shop.js) возврат не проверяет, gramShopResult всё равно
// говорит seasonTicket:true, клиент зажигает значок до конца сессии, а после
// перезахода vipOf читает пустоту и билета нет. Ровно «сезонний білет після
// перезаходу не відображається», только уже навсегда.
//
// Строку создаёт players.ensure на каждом входе, так что сегодня попасть сюда
// без неё нельзя, — но это гарантия ЧУЖОГО файла, а здесь речь о настоящих
// деньгах. Условие once-only переехало в WHERE ветки DO UPDATE и работает
// точно так же: строка есть и билет уже стоит — ноль строк, второй платёж
// отбивается.
async function grantSeasonTicket(db, playerId) {
  if (!await _ticketColOk()) err('ticket_soon', 'Билет станет доступен после обновления сервера');
  const { rowCount } = await query(db, `
    INSERT INTO player_vip (player_id, season_ticket, season_ticket_season) VALUES ($1, true, $2)
    ON CONFLICT (player_id) DO UPDATE
       SET season_ticket = true, season_ticket_season = $2, updated_at = now()
     WHERE player_vip.season_ticket_season IS DISTINCT FROM $2`, [playerId, SEASON_TICKET_SEASON]);
  return rowCount === 1;
}

// ── season ──────────────────────────────────────────────────────────────────

async function addSeasonPoints(db, playerId, points, season = CURRENT_SEASON) {
  const n = Math.max(0, Math.floor(Number(points) || 0));
  if (!n || !seasonActive()) return null;
  const { rows } = await query(db, `
    INSERT INTO player_season (player_id, season, points) VALUES ($1, $2, $3)
    ON CONFLICT (player_id, season) DO UPDATE SET points = player_season.points + EXCLUDED.points
    RETURNING points`, [playerId, season, n]);
  return Number(rows[0].points);
}

// ── farm-zone kill quests: bump on kill, claim converts cycles to points ───
// `zone` is a plain key under player_season.quests (jsonb; unused since
// Season 1) — 'farmKills' or 'farm2Kills'. Bumping never touches points or
// checks seasonActive(): it is just a counter, same as questOnKill counts
// kills unconditionally elsewhere in this file; the button below is the only
// place a kill actually becomes points.
// `by` — пачка убийств разом (оффлайн-фарм); онлайн всегда одно.
async function bumpFarmKill(db, playerId, zone, season = CURRENT_SEASON, by = 1) {
  const n = Math.max(1, Math.floor(Number(by)) || 1);
  const { rows } = await query(db, `
    INSERT INTO player_season (player_id, season, quests) VALUES ($1, $2, jsonb_build_object($3::text, $4::int))
    ON CONFLICT (player_id, season) DO UPDATE
      SET quests = jsonb_set(player_season.quests, ARRAY[$3],
                              to_jsonb(COALESCE((player_season.quests->>$3)::int, 0) + $4::int))
    RETURNING quests->>$3 AS progress`, [playerId, season, zone, n]);
  return Number(rows[0].progress);
}

// The claim button. Converts as many COMPLETE cycles as progress currently
// covers in one press — kill 12000 before ever claiming and one press pays
// 2 cycles' worth of points, keeping the 2000 leftover toward the third
// rather than discarding it. FOR UPDATE because this is read-then-write
// (unlike the plain counter above): two claims arriving together must not
// both read the same progress and both think they earned the same cycle.
async function claimFarmKillPoints(db, playerId, zone, target, pointsPerCycle, season = CURRENT_SEASON) {
  // Сезон 4: фарм-задания 3-го сезона сняты.
  err('task_removed', 'В 4 сезоне этого задания нет');
  if (!seasonActive()) err('season_over', 'Сезон завершён');
  await query(db, `
    INSERT INTO player_season (player_id, season) VALUES ($1, $2)
    ON CONFLICT (player_id, season) DO NOTHING`, [playerId, season]);
  const { rows } = await query(db, `
    SELECT quests FROM player_season WHERE player_id = $1 AND season = $2 FOR UPDATE`, [playerId, season]);
  const progress = Number((rows[0]?.quests || {})[zone] || 0);
  const cycles = Math.floor(progress / target);
  if (cycles <= 0) err('not_enough', 'Пока недостаточно убийств');
  const remaining = progress - cycles * target;
  const points = cycles * pointsPerCycle;
  const { rows: out } = await query(db, `
    UPDATE player_season
       SET quests = jsonb_set(quests, ARRAY[$3], to_jsonb($4::int)),
           points = points + $5
     WHERE player_id = $1 AND season = $2
    RETURNING points`, [playerId, season, zone, remaining, points]);
  return { cycles, points, remaining, total: Number(out[0].points) };
}

// ── Сезон 4: ежедневные и еженедельные задания ──────────────────────────
// quests.d / quests.w = { k: ключ периода, <id>: прогресс, done: [id...] }.
// Ключ сменился (новый день / новая неделя) — период начинается с нуля.
// Дошёл счётчик до цели — очки начисляются здесь же, в той же записи, и id
// попадает в done: второй раз за период не заплатит. FOR UPDATE — два
// начисления подряд (убийство и доля пати в одной транзакции, два удара)
// не прочитают один и тот же прогресс.
const _TASK_DEFS = {};
for (const d of SEASON_DAILY_TASKS) _TASK_DEFS[d.id] = { ...d, period: 'd' };
for (const d of SEASON_WEEKLY_TASKS) _TASK_DEFS[d.id] = { ...d, period: 'w' };

function _taskPeriod(q, period, now) {
  const k = period === 'd' ? seasonDayKey(now) : seasonWeekKey(now);
  const cur = q && q[period];
  return (cur && cur.k === k) ? { ...cur, done: Array.isArray(cur.done) ? cur.done : [] } : { k, done: [] };
}

async function bumpSeasonTask(db, playerId, taskId, amount = 1, now = Date.now(), season = CURRENT_SEASON) {
  const def = _TASK_DEFS[taskId];
  const n = Number(amount) || 0;
  if (!def || !(n > 0) || !seasonActive(now)) return null;
  await query(db, `
    INSERT INTO player_season (player_id, season) VALUES ($1, $2)
    ON CONFLICT (player_id, season) DO NOTHING`, [playerId, season]);
  const { rows } = await query(db, `
    SELECT quests FROM player_season WHERE player_id = $1 AND season = $2 FOR UPDATE`, [playerId, season]);
  const q = rows[0]?.quests || {};
  const per = _taskPeriod(q, def.period, now);
  if (per.done.includes(taskId)) return { taskId, done: true, completed: false, progress: def.target };
  // GRAM — дробный; остальное — целые. Округление до 8 знаков, как баланс.
  const progress = Math.round((Number(per[taskId] || 0) + n) * 1e8) / 1e8;
  per[taskId] = Math.min(progress, def.target);
  const completed = progress >= def.target;
  if (completed) per.done = [...per.done, taskId];
  const { rows: out } = await query(db, `
    UPDATE player_season
       SET quests = jsonb_set(COALESCE(quests, '{}'::jsonb), ARRAY[$3], $4::jsonb),
           points = points + $5
     WHERE player_id = $1 AND season = $2
    RETURNING points`, [playerId, season, def.period, JSON.stringify(per), completed ? def.points : 0]);
  return {
    taskId, completed, done: completed, progress: per[taskId],
    points: completed ? def.points : 0, total: Number(out[0].points),
  };
}

// Что рисует вкладка «Задания»: каждое задание с целью, очками и прогрессом
// текущего дня / недели.
function seasonTasksOf(quests, now = Date.now()) {
  const list = (defs, period) => {
    const per = _taskPeriod(quests || {}, period, now);
    return defs.map(d => ({
      id: d.id, target: d.target, points: d.points,
      progress: Number(per[d.id] || 0), done: per.done.includes(d.id),
    }));
  };
  return { daily: list(SEASON_DAILY_TASKS, 'd'), weekly: list(SEASON_WEEKLY_TASKS, 'w') };
}

// ── Сезон 4: магазин ────────────────────────────────────────────────────────
// quests.shop = { k: ключ недели, <offerId>: куплено }. Сменилась неделя —
// счётчики с нуля. Порядок блокировок как везде: сначала игрок
// (items.lockPlayer), потом его строка сезона FOR UPDATE — два клика подряд
// не пройдут проверку очков и лимита по одному и тому же чтению.
const _SHOP_BY_ID = new Map(SEASON_SHOP.map(o => [o.id, o]));

function _shopPeriod(q, now) {
  const k = seasonWeekKey(now);
  const cur = q && q.shop;
  return (cur && cur.k === k) ? { ...cur } : { k };
}

function seasonShopOf(quests, now = Date.now()) {
  const per = _shopPeriod(quests || {}, now);
  return SEASON_SHOP.map(o => ({
    id: o.id, cost: o.cost, limit: o.limit, items: o.items || [], sp: o.sp || 0,
    bought: Number(per[o.id] || 0),
  }));
}

async function buySeasonShop(db, playerId, offerId, now = Date.now(), season = CURRENT_SEASON) {
  const offer = typeof offerId === 'string' ? _SHOP_BY_ID.get(offerId) : null;
  if (!offer) err('bad_offer', 'Товар не найден');
  if (!seasonActive(now)) err('season_over', 'Сезон завершён — магазин закрыт');
  await items.lockPlayer(db, playerId);
  await query(db, `
    INSERT INTO player_season (player_id, season) VALUES ($1, $2)
    ON CONFLICT (player_id, season) DO NOTHING`, [playerId, season]);
  const { rows } = await query(db, `
    SELECT points, quests FROM player_season
     WHERE player_id = $1 AND season = $2 FOR UPDATE`, [playerId, season]);
  const points = Number(rows[0].points);
  const per = _shopPeriod(rows[0].quests || {}, now);
  const bought = Number(per[offer.id] || 0);
  if (bought >= offer.limit) err('limit', `Лимит на этой неделе исчерпан (${offer.limit})`);
  if (points < offer.cost) err('no_points', `Не хватает очков сезона: нужно ${offer.cost}`);

  for (const it of (offer.items || [])) {
    if (!await items.hasRoomFor(db, playerId, it.id)) err('inv_full', 'Инвентарь полон');
    const rowId = await items.add(db, playerId, it.id,
      { qty: it.qty || 1, source: 'season_shop', sourceRef: `${offer.id}:${per.k}:${bought + 1}` });
    if (rowId === null) err('inv_full', 'Инвентарь полон');
  }
  if (offer.sp) {
    await query(db, `
      UPDATE player_progress SET bonus_sp = bonus_sp + $2, updated_at = now()
       WHERE player_id = $1`, [playerId, offer.sp]);
  }

  per[offer.id] = bought + 1;
  const { rows: out } = await query(db, `
    UPDATE player_season
       SET quests = jsonb_set(COALESCE(quests, '{}'::jsonb), '{shop}', $3::jsonb),
           points = points - $4
     WHERE player_id = $1 AND season = $2
    RETURNING points`, [playerId, season, JSON.stringify(per), offer.cost]);
  return { offerId: offer.id, cost: offer.cost, bought: per[offer.id], total: Number(out[0].points) };
}

// The referral bonus: paid once, when an invited friend crosses the level
// threshold. `ref_paid` lives on the FRIEND's row — on the old model it was a
// field in the friend's own blob, so they could clear it and have their
// referrer paid again on the next login.
async function paySeasonReferral(db, friendId, referrerId, friendLevel, season = CURRENT_SEASON) {
  if (friendLevel < SEASON_REF_LEVEL || !seasonActive()) return null;
  const { rowCount } = await query(db, `
    INSERT INTO player_season (player_id, season, ref_paid) VALUES ($1, $2, true)
    ON CONFLICT (player_id, season) DO UPDATE SET ref_paid = true
     WHERE NOT player_season.ref_paid`, [friendId, season]);
  if (!rowCount) return null;                       // already paid for this friend
  return addSeasonPoints(db, referrerId, SEASON_REF_POINTS, season);
}

// ── the whole referral payout, from one level-up ────────────────────────────
// Resolves the referrer from the friend's own row rather than asking a caller
// to carry it around, so every path that can raise a level can call this the
// same way. Returns what to tell the referrer, or null when there is nothing
// to say — which is the usual case, since it pays exactly once ever.
//
// Nothing called paySeasonReferral in the rewrite, so an invited friend could
// reach level 20 and their referrer was never paid and never told.
async function payReferralOnLevel(db, playerId, newLevel) {
  if (!(newLevel >= SEASON_REF_LEVEL) || !seasonActive()) return null;
  const { rows } = await query(db, `
    SELECT f.username,
           (SELECT r.id FROM players r WHERE r.telegram_id = f.referred_by) AS referrer_id,
           f.referred_by
      FROM players f WHERE f.id = $1`, [playerId]);
  if (!rows.length || !rows[0].referrer_id) return null;
  const total = await paySeasonReferral(db, playerId, rows[0].referrer_id, newLevel);
  if (total === null) return null;
  return {
    referrerTelegramId: rows[0].referred_by,
    points: SEASON_REF_POINTS,
    friend: rows[0].username,
    total,
  };
}

// The leaderboard. Indexed by (season, points DESC) WHERE points > 0, so this
// is an index scan rather than the full-collection sort plus in-memory ordering
// the Mongo version ran on every request — from a PLAYER-facing handler.
async function seasonBoard(db, { season = CURRENT_SEASON, limit = 50, minPoints = 1 } = {}) {
  const { rows } = await query(db, `
    SELECT s.player_id, s.points, p.username, p.bm, pp.char_class
      FROM player_season s JOIN players p ON p.id = s.player_id
      LEFT JOIN player_progress pp ON pp.player_id = s.player_id
     WHERE s.season = $1 AND s.points >= $2
     ORDER BY s.points DESC, s.player_id
     LIMIT $3`, [season, minPoints, Math.min(limit, 200)]);
  return rows.map((r, i) => ({
    place: i + 1, playerId: Number(r.player_id), username: r.username,
    points: Number(r.points), bm: r.bm, charClass: r.char_class,
  }));
}

async function seasonOf(db, playerId, season = CURRENT_SEASON) {
  const { rows } = await query(db, `
    SELECT points, tier, boss_paid, ref_paid, quests, prize_gram,
           (SELECT count(*) + 1 FROM player_season s2
             WHERE s2.season = $2 AND s2.points > s.points)::int AS place
      FROM player_season s WHERE player_id = $1 AND season = $2`, [playerId, season]);
  if (!rows.length) {
    return { points: 0, tier: 0, place: null, bossPaid: false, refPaid: false, quests: {}, prizeGram: 0 };
  }
  const r = rows[0];
  return {
    points: Number(r.points), tier: r.tier, place: r.place,
    bossPaid: r.boss_paid, refPaid: r.ref_paid, quests: r.quests,
    prizeGram: Number(r.prize_gram || 0),
  };
}

// ── season-end prizes ────────────────────────────────────────────────────
// Season 2's places 1-10 auto-credited GRAM the moment the season ended.
// Season 3's SEASON_PRIZES entries carry no `gram` field at all — the prizes
// are real USD, paid by hand outside the game — so every place here now
// takes the `continue` branch below and this is a safe no-op for the current
// season. Left in place (rather than deleted) so an OLDER season, re-run
// with an explicit `season` argument, still pays out exactly as it did.
//
// place is computed over the FULL ranked board, not just the still-unpaid
// rows — otherwise a job that crashed after paying places 1-3 would, on
// retry, rank the remaining unpaid rows starting from 1 again and hand place
// 4's finisher place 1's prize. Filtering to unpaid happens only after the
// real place is known.
//
// Safe to call on every tick of the background job that drives this
// (server/workers.js): seasonActive() gates it shut while the season runs,
// and once nothing is left with prize_paid_at IS NULL it does nothing.
async function distributeSeasonPrizes(db, season = CURRENT_SEASON) {
  // Закрытый сезон (номер меньше текущего) уже не идёт, что бы ни говорил
  // seasonActive() — тот смотрит на дату конца ТЕКУЩЕГО сезона.
  if (season >= CURRENT_SEASON && seasonActive()) return { paid: 0, reason: 'active' };
  // Сезон из SEASON_PRIZE_AUTO платит USDT-таблицу в GRAM по курсу сезона
  // (seasonPrizeGram), остальные — только явный `gram` у места, как сезон 2.
  const auto = SEASON_PRIZE_AUTO.includes(season);
  const { rows } = await query(db, `
    WITH ranked AS (
      SELECT player_id, prize_paid_at,
             row_number() OVER (ORDER BY points DESC, player_id) AS place
        FROM player_season
       WHERE season = $1 AND points >= $2
    )
    SELECT player_id, place FROM ranked
     WHERE place <= $3 AND prize_paid_at IS NULL
     ORDER BY place`, [season, SEASON_RATING_MIN_POINTS, SEASON_PRIZES.length]);
  if (!rows.length) return { paid: 0, gram: 0 };

  let paid = 0, total = 0;
  for (const r of rows) {
    const prize = SEASON_PRIZES[Number(r.place) - 1];
    const gram = prize ? (prize.gram || (auto ? seasonPrizeGram(prize.usd, season) : 0)) : 0;
    if (!(gram > 0)) continue;
    const done = await tx(async (t) => {
      // Та же строка, что берёт кнопка «Забрать» (claimSeasonPrize), — под
      // FOR UPDATE: нажатие и раздача не заплатят дважды. idemKey общий с
      // кнопкой — вторая, независимая защита.
      const lock = await query(t, `
        SELECT prize_paid_at FROM player_season
         WHERE player_id = $1 AND season = $2 FOR UPDATE`, [r.player_id, season]);
      if (!lock.rows.length || lock.rows[0].prize_paid_at) return false;
      await money.credit(t, r.player_id, 'gram', gram, {
        reason: 'season_prize', refType: 'season', refId: String(season),
        idemKey: `season_prize:${season}:${r.player_id}`,
      });
      await query(t, `
        UPDATE player_season SET prize_gram = $3, prize_paid_at = now()
         WHERE player_id = $1 AND season = $2`, [r.player_id, season, gram]);
      return true;
    });
    if (done) { paid++; total += gram; }
  }
  return { paid, gram: Math.round(total * 100) / 100 };
}

// Победители прошлого сезона — список под карточкой «Сезон 4». Топ-20 по
// SEASON_PRIZES; награда в GRAM (seasonPrizeGram), claimed — забрал ли уже.
// `mine` — строка того, кто спрашивает: кнопку «Забрать» рисует только она.
async function seasonWinners(db, season = PAST_SEASON, playerId = null) {
  const { rows } = await query(db, `
    SELECT s.player_id, s.points, p.username, s.prize_paid_at, s.prize_gram,
           row_number() OVER (ORDER BY s.points DESC, s.player_id) AS place
      FROM player_season s JOIN players p ON p.id = s.player_id
     WHERE s.season = $1 AND s.points >= $2
     ORDER BY s.points DESC, s.player_id
     LIMIT $3`, [season, SEASON_RATING_MIN_POINTS, SEASON_PRIZES.length]);
  return rows.map(r => {
    const place = Number(r.place);
    const cash = SEASON_PRIZES[place - 1];
    const gram = cash ? seasonPrizeGram(cash.usd, season) : null;
    // Забрал по прежнему курсу (меньше, чем положено теперь) — не «получено»,
    // а «доплата»: та же кнопка, на разницу.
    const paid = r.prize_paid_at ? Number(r.prize_gram) || 0 : 0;
    const topup = r.prize_paid_at && gram != null && gram - paid > 0.005 ? Math.round((gram - paid) * 100) / 100 : 0;
    return {
      place, username: r.username, points: Number(r.points),
      prizeUsd: cash ? cash.usd : null,
      prizeGram: gram,
      claimed: !!r.prize_paid_at && !topup,
      topup,
      mine: playerId != null && String(r.player_id) === String(playerId),
    };
  });
}

// Кнопка «Забрать» победителя прошлого сезона. Место считается по всей
// таблице сезона (она заморожена: CURRENT_SEASON уже следующий). Строка
// игрока берётся FOR UPDATE — два нажатия подряд не заплатят дважды; idemKey
// у money.credit — вторая, независимая защита.
async function claimSeasonPrize(db, playerId, season = PAST_SEASON) {
  const lock = await query(db, `
    SELECT 1 FROM player_season WHERE player_id = $1 AND season = $2 FOR UPDATE`,
    [playerId, season]);
  if (!lock.rows.length) err('not_winner', 'Вы не в списке победителей');
  const { rows } = await query(db, `
    WITH ranked AS (
      SELECT player_id, prize_paid_at, prize_gram,
             row_number() OVER (ORDER BY points DESC, player_id) AS place
        FROM player_season
       WHERE season = $1 AND points >= $2
    )
    SELECT place, prize_paid_at, prize_gram FROM ranked WHERE player_id = $3`,
    [season, SEASON_RATING_MIN_POINTS, playerId]);
  const r = rows[0];
  const prize = r ? SEASON_PRIZES[Number(r.place) - 1] : null;
  if (!prize) err('not_winner', 'Вы не в списке победителей');
  const gram = seasonPrizeGram(prize.usd, season);
  // Уже забрал — доплата, если курс сезона с тех пор стал щедрее (5-й:
  // было 1.3 USDT за GRAM, стало 1). Своим idemKey: доплата — отдельная
  // проводка, и повторное нажатие её не задвоит.
  if (r.prize_paid_at) {
    const paid = Number(r.prize_gram) || 0;
    const diff = Math.round((gram - paid) * 100) / 100;
    if (!(diff > 0.005)) err('already_claimed', 'Награда уже получена');
    await money.credit(db, playerId, 'gram', diff, {
      reason: 'season_prize', refType: 'season', refId: String(season),
      idemKey: `season_prize_topup:${season}:${playerId}:${gram}`,
    });
    await query(db, 'UPDATE player_season SET prize_gram = $3 WHERE player_id = $1 AND season = $2',
      [playerId, season, gram]);
    return { place: Number(r.place), gram: diff, topup: true };
  }
  await money.credit(db, playerId, 'gram', gram, {
    reason: 'season_prize', refType: 'season', refId: String(season),
    idemKey: `season_prize:${season}:${playerId}`,
  });
  await query(db, `
    UPDATE player_season SET prize_gram = $3, prize_paid_at = now()
     WHERE player_id = $1 AND season = $2`, [playerId, season, gram]);
  return { place: Number(r.place), gram };
}

// ── daily attempts ──────────────────────────────────────────────────────────
// One row per (player, day, mode). The old version kept these in the blob and
// updated them with a read-modify-write, so two entries started in the same
// second each spent one attempt and only one was recorded.
//
// The upsert below is the whole rule: `used + 1 <= limit` inside the WHERE
// means "take an attempt if one is left" is a single decision. Zero rows back
// means none was left, and nothing was spent.

// ── разбор снаряжения ────────────────────────────────────────────────────────
// Gear is destroyed outright: no gold, no materials back, only Liberty
// (nexum) — a random amount inside the rarity's [min, max] from
// DISASSEMBLE_LIBERTY. The two writes — the item gone, the currency credited
// — happen in one transaction, either both happen or neither does.
//
// The VALUE comes from item_catalog, never from the request. A crafted call
// claiming a common is an epic is the difference between "cannot disassemble"
// and 10-20 Liberty.

// What one row is worth. Non-stackable only: books have their own flat rate,
// and materials are worth nothing.
async function disassembleValueOf(db, playerId, rowId) {
  const { rows } = await query(db, `
    SELECT pi.id, pi.item_id, c.rarity, c.stackable, c.slot
      FROM player_items pi JOIN item_catalog c ON c.item_id = pi.item_id
     WHERE pi.id = $1 AND pi.player_id = $2 AND pi.container = 'inventory'`,
    [rowId, playerId]);
  if (!rows.length) return null;
  const r = rows[0];
  // Цена — по слоту и редкости из каталога (disassembleRangeOf,
  // shared/definitions.js): снаряжение, питомец (треть цены крафта) или руна.
  // Помощник и стопки не разбираются.
  const range = disassembleRangeOf({ id: r.item_id, slot: r.slot, rarity: r.rarity, stackable: r.stackable });
  if (!range) return null;
  return { itemId: r.item_id, rarity: r.rarity, range };
}

async function disassembleItem(db, playerId, rowId) {
  await items.lockPlayer(db, playerId);

  const v = await disassembleValueOf(db, playerId, rowId);
  if (!v) err('not_found', 'Предмет не найден — список обновлён');

  // Refused here rather than by the foreign key three statements later, where
  // the rollback would take the credited Liberty back out with it.
  await items.assertDestroyable(db, rowId);

  const [min, max] = v.range;
  const liberty = min + crypto.randomInt(max - min + 1);

  // RETURNING, so the ledger is told what was destroyed by the statement that
  // destroyed it. One of the five paths that delete an item without going
  // through repos/items.js, so the ledger write belongs here explicitly.
  const { rows: gone } = await query(db,
    'DELETE FROM player_items WHERE id = $1 AND player_id = $2 RETURNING item_id, qty', [rowId, playerId]);
  if (!gone.length) err('not_found', 'Предмет не найден — список обновлён');
  await items.ledger(db, playerId, gone[0].item_id, -Number(gone[0].qty),
    { rowId, reason: 'disassemble', refType: 'disassemble', refId: v.rarity });

  await money.credit(db, playerId, 'nexum', liberty,
    { reason: 'disassemble', refType: 'disassemble', refId: v.rarity, idemKey: `disassemble:${rowId}` });

  return { disassembled: 1, liberty, itemId: v.itemId, rarity: v.rarity };
}

// «Разобрать выбранные»: несколько строк одной транзакцией. Строка, которой
// уже нет (продана, надета в другой вкладке) или которую разобрать нельзя,
// пропускается, а не валит всё: игрок выбрал пачку, и одна устаревшая строка
// не должна отменять остальные. Каждая разбирается тем же disassembleItem.
async function disassembleMany(db, playerId, rowIds) {
  await items.lockPlayer(db, playerId);
  let liberty = 0, count = 0, skipped = 0;
  for (const rowId of rowIds) {
    const v = await disassembleValueOf(db, playerId, rowId);
    if (!v) { skipped++; continue; }
    try {
      await items.assertDestroyable(db, rowId);
    } catch (e) { skipped++; continue; }
    const res = await disassembleItem(db, playerId, rowId);
    liberty += res.liberty; count++;
  }
  if (!count) err('not_found', 'Нечего разбирать — список обновлён');
  return { disassembled: count, liberty, skipped };
}

// Разбор легендарных книг: `qty` книг одного вида -> по BOOK_DISASSEMBLE_OUT
// случайных обычных книг за каждую. Всё в одной транзакции: не влезло в
// сумку — откат целиком, легендарные книги остаются на месте.
async function disassembleBooks(db, playerId, itemId, qty) {
  if (!isLegendaryBook(itemId)) err('cannot_disassemble', 'Эту книгу нельзя разобрать');
  const pool = bookDisassemblePool();
  if (!pool.length) err('cannot_disassemble', 'Разбор книг недоступен');
  await items.lockPlayer(db, playerId);
  const have = await items.countMatching(db, playerId, { itemIds: [itemId] });
  if (!have) err('not_found', 'Книга не найдена — список обновлён');
  const n = Math.max(1, Math.min(Math.floor(Number(qty)) || 1, have, DISASSEMBLE_BATCH_MAX));
  if (!await items.removeQty(db, playerId, itemId, n, { reason: 'disassemble', refType: 'disassemble', refId: 'book' })) {
    err('not_found', 'Книга не найдена — список обновлён');
  }
  const got = new Map();
  for (let i = 0; i < n * BOOK_DISASSEMBLE_OUT; i++) {
    const b = pool[crypto.randomInt(pool.length)];
    got.set(b.id, (got.get(b.id) || 0) + 1);
  }
  const out = [];
  for (const [id, cnt] of got) {
    const row = await items.add(db, playerId, id, { qty: cnt, source: 'disassemble_book', sourceRef: itemId });
    if (!row) err('inventory_full', 'Сумка полна — освободите место');
    const def = pool.find(b => b.id === id);
    out.push({ id, name: def ? def.name : id, qty: cnt });
  }
  return { disassembled: n, got: out };
}

// Books are stackable, so they are addressed by id and count rather than by
// row, and they pay a flat rate whichever book it is.
async function burnBooks(db, playerId, itemId, qty) {
  // Сезон 4: сжигание книг снято.
  err('task_removed', 'В 4 сезоне сжигания нет');
  if (!seasonActive()) err('season_over', 'Сезон завершён');
  const def = CRAFT_MATS.find(m => m.id === itemId);
  if (!def || !(def.skillKey || def.passiveId || def.advSkillKey)) {
    err('cannot_burn', 'Эту вещь нельзя сжечь');
  }
  await items.lockPlayer(db, playerId);

  const have = await items.countMatching(db, playerId, { itemIds: [itemId] });
  if (!have) err('not_found', 'Предмет не найден — список обновлён');
  const n = Math.max(1, Math.min(Math.floor(Number(qty)) || 1, have));

  if (!await items.removeQty(db, playerId, itemId, n)) {
    err('not_found', 'Предмет не найден — список обновлён');
  }
  const points = n * SEASON_BOOK_BURN_POINTS;
  const total = await addSeasonPoints(db, playerId, points);
  return { burned: n, points, total: total == null ? 0 : total };
}

// Everything the season tab renders from, in the shape the client already
// merges into its own copy. The constants ride along because the client draws
// the whole "what is worth how much" table from them.
async function seasonState(db, playerId) {
  const mine = await seasonOf(db, playerId);
  const vip = await vipOf(db, playerId);
  return {
    endAt: SEASON_END_AT,
    active: seasonActive(),
    // ── билет едет вместе с сезоном, а не отдельным пакетом ────────────────
    // Значок билета в ленте бафов (drawBuffStrip, js/ui.js) рисуется только
    // когда сошлись ДВЕ величины: `_seasonTicketActive` — из authOk, и
    // `_seasonState.active` — отсюда. Вторая половина доезжала только когда
    // игрок сам откроет панель «Сезон», и именно это описывает жалоба
    // «сезонний білет після перезаходу не відображається, потрібно в сезон
    // зайти». Логин теперь шлёт и её (server/app.js), но двумя разными
    // пакетами: authOk — обязательный, seasonState — отдельный emit за своим
    // catch, который на сбое чтения молча пропускается, и билет снова
    // невидим до открытия панели.
    //
    // Половинки, которые обязаны сойтись, не должны ехать порознь. Флаг
    // билета читается из той же строки player_vip, что и authOk, и кладётся
    // в ЭТОТ payload — тот единственный, который и логин, и панель «Сезон»
    // отдают одинаково. Расходиться теперь нечему.
    ticket: !!vip.seasonTicket,
    points: mine.points,
    place: mine.place,
    minRatingPoints: SEASON_RATING_MIN_POINTS,
    prizes: SEASON_PRIZES,
    enhancePoints: SEASON_ENHANCE_POINTS,
    advBookPoints: SEASON_ADV_BOOK_POINTS,
    bookBurnPoints: SEASON_BOOK_BURN_POINTS,
    ref: { points: SEASON_REF_POINTS, level: SEASON_REF_LEVEL },
    eventPoints: SEASON_EVENT_POINTS,
    eventWinPoints: SEASON_EVENT_WIN_POINTS,
    empowerPoints: SEASON_EMPOWER_POINTS,
    shopPointsPerGram: SEASON_SHOP_POINTS_PER_GRAM,
    marketBuyPointsPerGram: SEASON_MARKET_BUY_POINTS_PER_GRAM,
    snowflakePoints: SEASON_SNOWFLAKE_POINTS,
    marketSellPointsPerGram: SEASON_MARKET_SELL_POINTS_PER_GRAM,
    tournamentWinPoints: SEASON_TOURNAMENT_WIN_POINTS,
    tournamentFinalPoints: SEASON_TOURNAMENT_FINAL_POINTS,
    // Repeatable kill-then-claim quests. Progress lives in player_season.
    // quests (jsonb) — bumped on every qualifying kill (server/handlers2/
    // world.js), converted into season points only by the claim button
    // (seasonClaimFarmKills, server/handlers2/progression.js), never by the
    // kill count reaching the target on its own.
    farm: {
      target: SEASON_FARM_KILL_TARGET, points: SEASON_FARM_KILL_POINTS,
      progress: Number((mine.quests || {}).farmKills || 0),
    },
    farm2: {
      target: SEASON_FARM2_KILL_TARGET, points: SEASON_FARM2_KILL_POINTS,
      progress: Number((mine.quests || {}).farm2Kills || 0),
    },
    farmHigh: {
      target: SEASON_FARM_HIGH_KILL_TARGET, points: SEASON_FARM_HIGH_KILL_POINTS,
      progress: Number((mine.quests || {}).farmHighKills || 0),
    },
    // Сезон 4: ежедневные и еженедельные задания (seasonTasksOf).
    tasks: seasonTasksOf(mine.quests),
    // Сезон 4: магазин за очки (buySeasonShop) — товары и сколько куплено
    // на этой неделе.
    shop: seasonShopOf(mine.quests),
  };
}

async function takeAttempt(db, playerId, mode, limit) {
  const { rows } = await query(db, `
    INSERT INTO player_daily (player_id, day, mode, used)
    VALUES ($1, CURRENT_DATE, $2, 1)
    ON CONFLICT (player_id, day, mode) DO UPDATE
      SET used = player_daily.used + 1
      WHERE player_daily.used < $3
    RETURNING used`, [playerId, mode, limit]);
  return rows.length ? { used: rows[0].used, left: limit - rows[0].used } : null;
}

// Вернуть попытку, списанную минуту назад: вход сорвался уже после списания
// (Сотрудничество — второй участник не смог заплатить или не дошёл до
// комнаты). За сегодня и не ниже нуля; true — если было что возвращать.
async function refundAttempt(db, playerId, mode) {
  const { rows } = await query(db, `
    UPDATE player_daily SET used = used - 1
     WHERE player_id = $1 AND day = CURRENT_DATE AND mode = $2 AND used > 0
    RETURNING used`, [playerId, mode]);
  return rows.length > 0;
}

async function attemptsLeft(db, playerId, mode, limit) {
  const { rows } = await query(db, `
    SELECT used FROM player_daily
     WHERE player_id = $1 AND day = CURRENT_DATE AND mode = $2`, [playerId, mode]);
  return limit - (rows.length ? rows[0].used : 0);
}

// Elite farm zone bills minutes rather than entries, so the same "spend only
// what is left" shape applies to a seconds budget.
//
// The ::int casts are required, not decorative: node-postgres sends every
// parameter as text, and inside LEAST() PostgreSQL has no column to infer the
// type from — it resolves both arguments as text and then refuses to assign
// text to an integer column. Anywhere a parameter is used only inside a
// function call rather than compared against a column, it needs the cast.
async function spendSeconds(db, playerId, mode, seconds, budgetSeconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  if (!s) return { spent: 0, left: await secondsLeft(db, playerId, mode, budgetSeconds) };
  const { rows } = await query(db, `
    INSERT INTO player_daily (player_id, day, mode, seconds)
    VALUES ($1, CURRENT_DATE, $2, LEAST($3::int, $4::int))
    ON CONFLICT (player_id, day, mode) DO UPDATE
      SET seconds = LEAST(player_daily.seconds + $3::int, $4::int)
    RETURNING seconds`, [playerId, mode, s, budgetSeconds]);
  return { spent: s, left: budgetSeconds - rows[0].seconds };
}

async function secondsLeft(db, playerId, mode, budgetSeconds) {
  const { rows } = await query(db, `
    SELECT seconds FROM player_daily
     WHERE player_id = $1 AND day = CURRENT_DATE AND mode = $2`, [playerId, mode]);
  return budgetSeconds - (rows.length ? rows[0].seconds : 0);
}

// Логово боссов: the strongest boss this player has ever killed there
// (0 — none yet). Decides which bosses are open (bossLairUnlocked,
// shared/definitions.js). Only ever raised: re-killing an easier boss must
// not lock the harder ones again.
async function bossLairMax(db, playerId) {
  const { rows } = await query(db,
    'SELECT boss_lair_max FROM player_progress WHERE player_id = $1', [playerId]);
  return rows.length ? Number(rows[0].boss_lair_max) || 0 : 0;
}
async function recordBossLairKill(db, playerId, level) {
  const { rows } = await query(db, `
    UPDATE player_progress SET boss_lair_max = GREATEST(boss_lair_max, $2::smallint)
     WHERE player_id = $1 RETURNING boss_lair_max`, [playerId, level]);
  return rows.length ? Number(rows[0].boss_lair_max) || 0 : 0;
}

module.exports = {
  bossLairMax, recordBossLairKill,
  disassembleItem, disassembleMany, disassembleBooks, burnBooks, seasonState, buySeasonShop, seasonShopOf,
  claimSpecialQuest, claimedSpecialQuests,
  bumpQuest, questState, questOnKill, questOnEvent, questOnEnhance, claimQuest,
  addVipSpend, creditGachaVip, claimVip, vipOf, grantSeasonTicket,
  addSeasonPoints, bumpFarmKill, claimFarmKillPoints, bumpSeasonTask, seasonTasksOf,
  paySeasonReferral, payReferralOnLevel, seasonBoard, seasonOf,
  distributeSeasonPrizes, seasonWinners, claimSeasonPrize,
  takeAttempt, refundAttempt, attemptsLeft, spendSeconds, secondsLeft,
  CURRENT_SEASON, ProgressionError,
};
