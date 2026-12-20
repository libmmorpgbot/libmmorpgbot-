'use strict';
// ── Movement, combat, floors ────────────────────────────────────────────────
// The hot path. Unlike every other file in handlers2, most of what happens
// here does NOT touch the database: movement and combat run against the Room's
// in-memory world at 40Hz, and going to Postgres per packet would put a round
// trip inside the simulation loop.
//
// So the split is explicit and worth stating, because getting it wrong in
// either direction is a bug:
//
//   IN MEMORY, per packet   position, facing, aggro, hit resolution, the
//                           enemy's current HP. All of it is reconstructible:
//                           if the process dies, the world regenerates from a
//                           fixed seed and players respawn at their last saved
//                           floor. Losing it costs seconds, not progress.
//
//   IN POSTGRES, per event  anything a player KEEPS. XP from a kill, gold,
//                           the item that dropped, their own HP when it
//                           changes meaningfully. These are written as they
//                           happen, not accumulated in a session and flushed.
//
// The old build blurred that line — kill gold accumulated in a per-connection
// variable and was reconciled against a save blob, so an unclean disconnect
// lost it. Here a kill's reward is a transaction at the moment of the kill.

const players = require('../db/repos/players');
const stats = require('../db/repos/stats');
const consumables = require('../db/repos/consumables');
const progression = require('../db/repos/progression');
const seasonTasks = require('../season-tasks');
const karma = require('../karma');
const ach = require('../achievements');
const clans = require('../db/repos/clans');
const plog = require('../db/repos/playerlog');
const ops = require('../tg-ops');
const adminInvis = require('../admin-invis');
const { NC_FACING, NC_AOE_STYLES } = require('../../shared/netcodec');
const party = require('../party');
const loot = require('../game/loot');
const { query } = require('../db');
const {
  CHAR_DEF, FEAR_MAX_WAVE,
  VIP_BONUSES, SEASON_TICKET_DROP_PCT, SEASON_TICKET_XP_PCT, SEASON_TICKET_LIBERTY_PCT, seasonActive, seasonTicketPeriodOn,
  FARM2_LIBERTY_CHANCE, FARM2_SEASON_DROP_MULT, FARM2_SEASON_PARTY_MIN, FARM2_SEASON_DAILY_MINUTES, COOP_LIBERTY_CHANCE, FARM_HIGH_LIBERTY_CHANCE, WORLD_LIBERTY_CHANCE, WORLD_BOSS_DROP_MULT, WORLD_BOSS_CLAN_XP, WORLD_CLOVER_CHANCE, WORLD_SCROLL_CHANCE, WORLD_SPOTS, TALENT_DROP_MIN_LEVEL, TALENT_POINT_CHANCE, TALENT_RESET_CHANCE,
  DUNGEON_BOSS_UNIQUE_SET_CHANCE, DUNGEON_BOSS_CLAN_XP, THRONE_EPIC_CLAN_XP, THRONE_XP_MULT, DUNGEON_BOSS_STAR_SHARDS, ITEM_DEF, GEAR_DROP_MULT,
  GRAM_DROP_CHANCE, GRAM_PER_LEVEL, clanBonusOf, LEVEL_UP_HEAL,
  FARM_LIBERTY_CHANCE,
  RESPAWN_HP_PCT, DEATH_XP_PENALTY_PCT, DEATH_XP_PENALTY_SEC, DEATH_XP_PENALTY_KEY,
  oreDropChance, extraDropRolls, CRAFT_MATS, NEWBIE_BUFF, ELITE_MOB_DROP_MULT, ELITE_MOB_GRAM, SPOT_ELITE_DROP_MULT, SPOT_ELITE_SNOW_CHANCE,
  STICKER_DEF, STICKER_COOLDOWN_MS,
  THRONE_ENTRY_CODEX, THRONE_ENTRY_LEVEL, THRONE_LEGENDARY_DROP_MULT, skinVisual,
} = require('../../shared/definitions');
const _STICKER_IDS = new Set(STICKER_DEF.map(d => d.id));

// crypto, not Math.random: these rolls decide whether a boss drops a rare box,
// and a rare box is worth real money on the market. V8's generator has a state
// recoverable from a handful of outputs.
const rand = () => require('crypto').randomInt(2 ** 30) / (2 ** 30);

const fail = (msg, code) => { throw Object.assign(new Error(msg), { userMessage: msg, code }); };

// Projectile shapes the client may ask other clients to draw. A closed set,
// because it is interpolated into a sprite lookup on the receiving side.
const PROJ_TYPES = new Set(['arrow', 'ball']);

module.exports = function registerWorld(s, safeOn, deps) {
  // One cast at a time per connection. Held here rather than on the session so
  // it is cleared with the handlers when the socket goes.
  let teleportTimer = null;
  const { io, enterFloor, floorIdOf, resolveFloor, floorCtxOf, ticketOnlyFloor, throneCodexOk, throneCodexDone } = deps;

  // Сезон 4: какое задание (ежедневное или еженедельное) двигает это убийство. Этаж — комната,
  // где стоит игрок (у доли пати — своя комната участника).
  async function _seasonKillTask(t, sess, result) {
    const floor = sess && sess.room && sess.room.floor;
    if (result.farmZone) return seasonTasks.bumpIn(t, sess, 'killFarm', 1);
    if (result.dungeon) return seasonTasks.bumpIn(t, sess, 'killDung', 1);
    if (result.farmHigh) return seasonTasks.bumpIn(t, sess, 'killFarmHigh', 1);
    if (result.farmZone2) return seasonTasks.bumpIn(t, sess, 'killFarm2', 1);
    if (floor === floorIdOf('left')) return seasonTasks.bumpIn(t, sess, 'kill1', 1);
    if (floor === floorIdOf('top')) return seasonTasks.bumpIn(t, sess, 'kill2', 1);
    if (floor === floorIdOf('bottom')) return seasonTasks.bumpIn(t, sess, 'kill3', 1);
    return null;
  }

  // ── как локация называется в журнале ────────────────────────────────────
  // Числовой этаж в ленте админки не говорит ничего: «этаж 14» надо ещё
  // расшифровать. Имя берётся из того же ключа, который прислал клиент, а
  // номер остаётся рядом — по нему ищут в коде.
  const FLOOR_RU = {
    hub: 'Центральный зал', left: 'Левый коридор', top: 'Верхний коридор',
    bottom: 'Нижний коридор', right: 'Правый коридор',
    guildWar: 'Война гильдий', farmZone: 'Фарм-зона', farmHigh: 'Фарм зона 2',
    farmZone2: 'Элитная фарм-зона', farmSeason: 'Сезонное крыло', farmHighSeason: 'Сезонное крыло Фарм зоны 2',
    openWorld: 'Мир', abyss: 'Бездна', throne: 'Трон LIBERTY🗽', farmEliteSeason: 'Сезонная элитная фарм-зона 2',
    arena: 'Арена мирового босса', pvpArena: 'Арена 3×3', race10: 'Кровавая Башня',
    fear: 'Страх', coop: 'Сотрудничество', tournament: 'Турнир', trial: 'Испытание',
    dungeon: 'Подземелье',
    dungeonLev: 'Подземелье', dungeonDeathknight: 'Подземелье', dungeonRanger: 'Подземелье',
    dungeonMage: 'Подземелье', dungeonWarlock: 'Подземелье', dungeonRunefighter: 'Подземелье',
    dungeonAssassin: 'Подземелье',
  };
  const _floorName = (target, landed) => {
    const key = String(target || '');
    return (Object.hasOwn(FLOOR_RU, key) ? FLOOR_RU[key] : key) || ('этаж ' + landed);
  };

  // ── character selection ──────────────────────────────────────────────────
  // The class is written once and never again: setClass has `AND char_class IS
  // NULL` in its WHERE, so a second selectChar cannot re-roll a character into
  // a different class and keep the level.
  safeOn('selectChar', async ({ type } = {}) => {
    // `landed` rather than act()'s own return value: act logs `out` into
    // player_logs through _resultMeta, and changing what a handler returns
    // changes what that row says.
    let landed = false;
    await s.act('selectChar', 'authError', async (t, pid) => {
      const prog = await players.progressOf(t, pid);
      if (!prog.charClass) {
        // ── the class gate, and why it is a membership test ────────────────
        // Object.hasOwn, not `CHAR_DEF[type]`. CHAR_DEF is a plain object
        // literal (shared/definitions.js) and so inherits Object.prototype:
        // 'constructor', '__proto__', 'toString', 'valueOf' and
        // 'hasOwnProperty' each answer something TRUTHY that is not a class,
        // and this handler is handed whatever JSON the socket carried — so
        // the client picks the key. This is the same mistake
        // players.js already documents twice, at PREF_FIELDS and at UPG_COL,
        // whose comment names 'constructor' outright.
        //
        // What it cost HERE is not a crash. setClass wrote the key, and every
        // later read of CHAR_DEF[type] — baseHP/baseAtk/baseDef, in
        // Room.setPlayerChar and computeStats — is undefined, so maxHp, atk
        // and def all come out NaN. Damage is applied as
        // Math.max(0, hp - dmg), and `NaN <= 0` is FALSE: the player never
        // dies. Not to monsters, not in open PvP, not in the death battle —
        // which pays its winner GRAM, the real-money currency — and not in
        // arena3 or race10, all three of which they sweep by outlasting the
        // field. Their atk is NaN as well, so the first enemy they touch gets
        // NaN hp and becomes unkillable for everyone else on the floor.
        //
        // And it is IRREVERSIBLE: setClass has `AND char_class IS NULL` in its
        // WHERE, so the row can never be re-rolled. Nothing short of an
        // operator's UPDATE recovers the account — which is exactly why the
        // check belongs at the front door and not only at the far end where
        // the value is finally read.
        //
        // The typeof is part of the check, not decoration. Property keys are
        // coerced to strings, so Object.hasOwn(CHAR_DEF, ['lev']) is TRUE, and
        // it would be that array — not the string — that setClass then binds
        // into char_class.
        if (typeof type !== 'string' || !Object.hasOwn(CHAR_DEF, type)) {
          fail('Неизвестный класс', 'bad_class');
        }
        await players.setClass(t, pid, type);
      }
      // Everything the client needs to build the world, from the database. The
      // old gameStart carried a savedData blob the client had sent moments
      // earlier; this carries what is actually stored.
      await sendGameStart(t, null);
      landed = true;
    });
    // Outside the transaction on purpose: this moves the connection between
    // two Rooms and pushes a second gameStart, none of which belongs inside a
    // database transaction, and it must not run at all if the login failed.
    if (landed) {
      _resumeHeldFearRun(); _resumeHeldRace10Run(); _resumeArena3Match(); _resumeTournament(); _resumeFarm2Run(); _resumeCoopRun();
      // Сезонная Элитка 2 (личная копия) — после остальных: туда только из города.
      require('./farm2season').resumeOnLogin(s)
        .then(ok => { if (ok) plog.log(s.playerId, 'farm2sResume', {}); })
        .catch(err => console.error('[farm2s:resume]', err.message));
      // Запись на Башню/Арену, оставшаяся на оборванном сокете, и награды,
      // выданные событием, пока игрок был без связи (server/modes.js).
      const _m = deps.modes || require('../modes').modes;
      if (_m && _m.reclaimEventQueues) _m.reclaimEventQueues(s.telegramId, s.socket.id);
      if (_m && _m.flushPendingRewards) _m.flushPendingRewards(s.telegramId, s.socket.id).catch(e => console.error('[pendingReward]', e));
    }
  });

  // ── a Страх run held across a disconnect ─────────────────────────────────
  // This is where a reconnect inside FEAR_RECONNECT_GRACE_MS gets its run
  // back, and it is the half that never came across in the rewrite: the
  // disconnect side held the record and expired it, and nothing claimed it.
  // See _fearClaimOnReconnect (server/game/fear.js) for what that cost.
  //
  // It has to happen HERE rather than inside enterFloor, because the fear
  // floor is deliberately not STANDABLE (server/world.js): resolveFloor sends
  // a stored fear floor to the hub, which is right for someone whose run is
  // genuinely over, and the private Room a live run is happening in is not in
  // floorRooms for anyone to walk into anyway. The only handle on it is the
  // held record itself, which carries the Room.
  function _resumeHeldFearRun() {
    const m = deps.modes || require('../modes').modes;
    if (!m || typeof m._fearClaimOnReconnect !== 'function') return;
    const run = m._fearClaimOnReconnect(s.telegramId);
    if (!run || !run.room) return;

    // forceFloor's addPlayer is what reclaims the HALL (Room._fearGraceClaim),
    // so nothing about the run can be trusted until after the move. The two
    // windows are the same length and start together, so they can only ever
    // disagree by a hair — but a run record pointing at a hall this player
    // does not own is the state fearEnter refuses forever, so it is checked
    // rather than assumed.
    const p = s.forceFloor('fear', { room: run.room });
    const held = !!p && run.room.fearLaneOf(s.socket.id) === run.lane;
    if (!held) {
      plog.log(s.playerId, 'refuse:fearResume', {
        wave: run.wave, lane: run.lane, code: p ? 'hall_released' : 'move_failed',
      });
      const spot = p ? deps._returnToHub(s.socket.id) : null;
      // Told, not just logged: the client's own HUD still says "in run" from
      // before the drop, and only a fearFinished clears it.
      if (run.boss) {
        s.socket.emit('bossLairFinished', { cleared: false, level: run.boss, x: spot && spot.x, y: spot && spot.y });
        return;
      }
      s.socket.emit('fearFinished', {
        cleared: false, wave: run.wave, x: spot && spot.x, y: spot && spot.y,
      });
      return;
    }

    m._fearResumeRun(s.socket.id, run);
    plog.log(s.playerId, 'fearResume', { wave: run.wave, lane: run.lane });
    // wave 0 means the drop happened inside the pre-fight countdown, and the
    // timer that would have spawned wave 1 is a closure over a socket id that
    // no longer exists — it no-ops by design (see fearEnter, handlers2/
    // modes.js). Resuming a countdown nobody was watching would just be a
    // second wait, so the wave starts now.
    // A Boss Lair run is the same hall with one boss in it: up already, or
    // spawned now for the same reason as wave 1 above.
    if (run.boss) {
      if (run.wave !== 0) s.socket.emit('bossLairBoss', { level: run.boss });
      else m._lairStartBoss(run.room, s.socket.id, run.lane, run.boss);
      return;
    }
    if (run.wave > 0) s.socket.emit('fearWave', { wave: run.wave, maxWave: FEAR_MAX_WAVE });
    else m._fearStartWave(run.room, s.socket.id, run.lane, 1);
  }

  // ── Кровавая Башня held across a disconnect ─────────────────────────────
  // Same shape as _resumeHeldFearRun just above: a reconnect inside
  // RACE10_RECONNECT_GRACE_MS (server/game/race10.js) gets its run back
  // instead of only finding out it was eliminated. race10 is a normal
  // registered floor, not an instanced hall like Fear's, but it is
  // deliberately not STANDABLE (server/world.js) — a live run is not
  // something a stored floor should silently re-enter on its own — so the
  // sendGameStart just above already sent this connection to the hub, same
  // as it would for anyone whose run genuinely ended. This corrects that.
  function _resumeHeldRace10Run() {
    const m = deps.modes || require('../modes').modes;
    if (!m || typeof m._race10ClaimOnReconnect !== 'function') return;
    const claimed = m._race10ClaimOnReconnect(s.telegramId, s.socket.id);
    if (!claimed) return;
    const run = m._race10 && m._race10.alive.get(s.socket.id);
    // The race itself could have finished in the gap between the hold and
    // this claim (the boss died, or RACE10_MAX_MS ran out) — _race10Finish
    // already paid and logged this racer along with everyone else when that
    // happens (see _race10HoldOnDisconnect's own comment: the hold never
    // touches _race10.alive/names/dmg), so there is nothing left to resume.
    if (!run) return;
    // pos carries the exact spot this racer disconnected from — mid-corridor
    // or already at the boss, _race10ReachBoss writes the same x/y this was
    // captured from — so forceFloor needs nothing more than that to land
    // them back exactly where they left off.
    //
    // claimed.pos is only null on the rare hold that could not capture a
    // spot at all (see _race10HoldOnDisconnect). forceFloor's OWN fallback
    // for a missing pos is this floor's default spawn — the shared boss
    // room — which is not this racer's lane: they'd come back logically in
    // lane N (the assignment below still runs) but physically on the other
    // side of the map from their own monsters, and possibly right next to
    // whoever else is legitimately at the boss. «появился не на своей
    // линии». raceLaneSpot(run.lane) is this floor's OWN idea of where lane
    // N starts, so fall back to that instead.
    let pos = claimed.pos;
    if (!pos && typeof run.lane === 'number') {
      const raceRoom = deps.floorRooms && deps.floorRooms.get(floorIdOf('race10'));
      pos = (raceRoom && typeof raceRoom.raceLaneSpot === 'function' && raceRoom.raceLaneSpot(run.lane)) || null;
    }
    const p = s.forceFloor('race10', { pos });
    if (!p) return;
    // ── «не было монстров ничего, и босса тоже не было» ─────────────────────
    // forceFloor's addPlayer creates a BRAND-NEW room record with
    // _raceLane: null (its own same-tick stale-entry check finds nothing —
    // the real disconnect already ran removePlayer, same as every reconnect
    // this grace exists for). Room._raceVisible gates EVERY race10 entity,
    // corridor monster AND the laneless boss alike, on p._raceLane != null —
    // so without this line the racer lands back exactly where they left off,
    // fully able to fight, and sees nothing at all to fight: no monsters, and
    // the boss room (once they reach it) as empty as the corridor. Position
    // alone was never the whole state; this is the other half of it.
    if (typeof run.lane === 'number') {
      const rec = s.room.players.get(s.socket.id);
      if (rec) { rec._raceLane = run.lane; rec._profileRev++; }
    }
    // forceFloor carries the HUB record's hp (was.hp), not this racer's —
    // overwritten here with the hp actually held, so a disconnect is not a
    // free heal (nor a free wound: it is exactly what they had).
    if (claimed.pos && typeof s.room.setPlayerHp === 'function') {
      s.room.setPlayerHp(s.socket.id, claimed.pos.hp);
    }
    const at = s.room.players.get(s.socket.id) || p;
    s.socket.emit('race10Started', {
      x: at.x, y: at.y, hp: at.hp, lane: run.lane, fightAt: m._race10.fightAt,
      roster: [...m._race10.alive.entries()].map(([id, r]) => ({ id, name: r.name, lane: r.lane })),
    });
    plog.log(s.playerId, 'race10Resume', { lane: run.lane });
  }

  // ── Элитная фарм-зона, пережившая переподключение ────────────────────────
  // Место держит _farm2HoldOnDisconnect (server/game/farm2.js); здесь — вернуть
  // в ту же комнату, на то же место и с тем же здоровьем.
  function _resumeFarm2Run() {
    const m = deps.modes || require('../modes').modes;
    if (!m || typeof m._farm2ResumeOnLogin !== 'function') return;
    const res = m._farm2ResumeOnLogin(s.telegramId, s.socket.id,
      (room, pos) => !!s.socket.data._forceEnterLocation?.('farmZone2', { room, pos: pos && { x: pos.x, y: pos.y } }));
    if (!res) return;
    if (res.pos && res.pos.hp > 0 && typeof s.room.setPlayerHp === 'function') s.room.setPlayerHp(s.socket.id, res.pos.hp);
    const at = s.room.players.get(s.socket.id);
    m.farm2MinutesLeft(s.socket.id).then(minutesLeft => {
      s.socket.emit('farm2Started', { x: at ? at.x : res.pos.x, y: at ? at.y : res.pos.y, hp: at && at.hp, minutesLeft, resumed: true });
    }).catch(() => {});
    plog.log(s.playerId, 'farm2Resume', {});
  }

  // ── Сотрудничество, пережившее переподключение ───────────────────────────
  // Место держит _coopHoldOnDisconnect (server/game/coop.js); здесь — вернуть
  // в ту же комнату и дорожку, на то же место и с тем же здоровьем.
  function _resumeCoopRun() {
    const m = deps.modes || require('../modes').modes;
    if (!m || typeof m._coopResumeOnLogin !== 'function') return;
    const res = m._coopResumeOnLogin(s.telegramId, s.socket.id,
      (room, pos) => !!s.socket.data._forceEnterLocation?.('coop', { room, pos }));
    if (!res) return;
    if (res.pos && res.pos.hp > 0 && typeof s.room.setPlayerHp === 'function') s.room.setPlayerHp(s.socket.id, res.pos.hp);
    const at = s.room.players.get(s.socket.id);
    s.socket.emit('coopStarted', {
      x: at ? at.x : 0, y: at ? at.y : 0, hp: at && at.hp,
      maxStage: require('../../shared/definitions').COOP_STAGE_LEVELS.length, readyAt: 0, resumed: true,
    });
    const stage = res.run.room.coopStage();
    if (stage > 0) s.socket.emit('coopStage', { stage, maxStage: require('../../shared/definitions').COOP_STAGE_LEVELS.length });
    plog.log(s.playerId, 'coopResume', { lane: res.run.lane });
  }

  // ── турнир, переживший перезагрузку ──────────────────────────────────────
  // Всё решает _trResumeOnLogin (server/game/tournament.js): находит прежний
  // socket id этого аккаунта, переносит на новый регистрацию, место в сетке и
  // идущий матч, возвращает в свою яму и шлёт клиенту его состояние. Раньше
  // перезагрузка была поражением: сразу в матче, на следующей раздаче между
  // раундами или потерянной записью во время регистрации.
  function _resumeTournament() {
    const m = deps.modes || require('../modes').modes;
    if (!m || typeof m._trResumeOnLogin !== 'function') return;
    if (m._trResumeOnLogin(s.telegramId, s.socket.id)) plog.log(s.playerId, 'tournamentResume', {});
  }

  // ── Арена Хаоса, пережившая реконнект ────────────────────────────────────
  // _a3ResumeOnLogin переносит участника на новый socket id, но pvpArena не
  // STANDABLE, и sendGameStart уже увёл сессию в хаб. Вернуть на арену,
  // уравнять статы заново (запись в комнате новая) и поставить в дальний зал.
  function _resumeArena3Match() {
    const m = deps.modes || require('../modes').modes;
    if (!m || !m._a3 || !m._a3.live) return;
    if (typeof m._a3ResumeOnLogin === 'function') m._a3ResumeOnLogin(s.telegramId, s.socket.id);
    if (!m._a3.alive.has(s.socket.id)) return;
    const p = s.forceFloor('pvpArena');
    if (!p) return;
    const r = m._a3ResumePlace(s.socket.id);
    if (!r) return;
    s.socket.emit('arena3Started', {
      mode: 'chaos', resumed: true, x: r.x, y: r.y, hp: r.hp, maxHp: r.maxHp, eq: r.eq,
      fightAt: m._a3.fightAt, roundEndAt: m._a3.roundEndAt,
      roster: [...m._a3.names.entries()].map(([id, name]) => ({ id, name })),
      bonuses: [...m._a3.bonuses.values()], score: m._a3ScorePayload(),
    });
    plog.log(s.playerId, 'arena3Resume', {});
  }

  // Login, a floor change and a respawn are the same event to the client: a
  // full 'gameStart' for wherever it now is. The rewrite had invented
  // 'floorChanged' and 'respawned' for the latter two, and nothing in the
  // shipped bundle listens for either — walking through a portal loaded the
  // new floor's enemies onto a client still drawing the old map.
  async function sendGameStart(t, wanted) {
    const state = await s.fullState(t);
    // The floor is RE-CHECKED rather than trusted, because the world can have
    // moved on while the player was away — they may have rebirthed below an
    // arm's level requirement, or a timed zone may have closed.
    const want = wanted == null ? state.progress.floor : wanted;
    // ── ЖИВОЕ здоровье, снятое до переезда ────────────────────────────────
    // state.stats.hp — это player_progress.hp, а его пишет таймер раз в
    // двадцать секунд (savePosition, server/session.js). Сажать по нему
    // любого входящего значило возвращать здоровье двадцатисекундной
    // давности каждому, кто прошёл в дверь: подрался — вышел — снова полный;
    // или вылечился — вышел — и лечения нет. То же несоответствие «живое
    // против сохранённого» уже чинили для зелий (consumables.usePotion),
    // здесь оно осталось.
    //
    // Снимается ДО enterFloor: он выбрасывает запись старого этажа, и после
    // него спрашивать уже некого. Ноль и меньше не переносится — мёртвым
    // сюда приходит возрождение, и правда у него своя, в базе.
    const wasHere = s.room && s.room.players.get(s.socket.id);
    const liveHp = wasHere && wasHere.hp > 0 ? wasHere.hp : null;
    const floor = enterFloor(s, want, state.progress);
    // The room's copy of the numbers, immediately after the join. enterFloor
    // sets the class from the catalog's base figures; these are the ones that
    // decide damage, and a player who joined a floor without them fought at
    // their class's level-1 baseline until the next equip.
    if (s.room && state.stats) {
      s.room.setPlayerStats(s.socket.id, state.stats);
      // Вход в игру приходит сюда без прежней комнаты, возрождение — с
      // нулевым здоровьем: для обоих сохранённое число и есть единственная
      // правда (возрождение записывает своё прямо перед этим вызовом, в той
      // же транзакции). Ставится ПОСЛЕ статов, потому что setPlayerHp
      // обрезает по maxHp, а до setPlayerStats он ещё классовый базовый.
      s.room.setPlayerHp(s.socket.id,
        liveHp != null ? Math.min(liveHp, state.stats.maxHp) : state.stats.hp);
    }
    s.socket.emit('gameStart', { ...state, ...s.worldPayload(floor) });
    // Админу — его флаг и состояние невидимки (кнопка на панели, js/ui.js).
    if (floorCtxOf(s).admin) s.socket.emit('adminState', { admin: true, invis: adminInvis.isOn(s.telegramId) });
    // Свой скин: себе (облик и бонус в recompute) и всем на этаже. На входе
    // pushStats не зовётся — статы легли в комнату строкой выше напрямую.
    if (state.stats) {
      s.socket.emit('selfSkin', { skin: state.stats.skin || null, skinStars: state.stats.skinStars || 0, skinBonus: state.stats.skinBonus || null,
        wskinModel: state.stats.wskinModel || null, wskinFx: state.stats.wskinFx || null, wskinPassives: state.stats.wskinPassives || [],
        lookSkin: state.stats.lookSkin || null, lookModel: state.stats.lookModel || null, lookFx: state.stats.lookFx || null });
      s.syncSkin(skinVisual(state.stats.lookSkin || null, state.stats.lookModel, state.stats.lookFx));
    }
    // Карма — после gameStart: клиент сбрасывает ПК на входе, а карма его
    // включает обратно и не даёт выключить (server/karma.js).
    await karma.onEnter(t, s);
    // The pets already out on this floor, and then ours to everyone else.
    // Both directions matter: joining a floor should not blank the pets that
    // were there, and arriving with one should not require the owner to
    // re-equip it before anybody sees it.
    if (s.room && s.room.petSnapshot) {
      s.socket.emit('playerPets', { pets: s.room.petSnapshot() });
    }
    // Скины тех, кто уже на этаже (свой разошлёт syncSkin при pushStats).
    if (s.room && s.room.skinSnapshot) {
      s.socket.emit('playerSkins', { skins: s.room.skinSnapshot() });
    }
    s.syncPet(state.items && state.items.equipment);
    return floor;
  }


  // ── movement ─────────────────────────────────────────────────────────────
  // No transaction, no database. The position is written by the session's
  // timer and on disconnect — 40 writes a second per player, for a value whose
  // worst case is a few metres of walking, is not a trade worth making.
  //
  // updatePlayerPos now refuses a step into geometry and returns the last good
  // position; that refusal has to reach the client, or the two silently
  // disagree about where the player is and every subsequent packet is judged
  // against the wrong origin.

  // ── which way the player is looking, as an allowlist ─────────────────────
  // The same shape as the class gate above, one packet type down. `facing`
  // arrives two ways — as an INDEX into NC_FACING from the packed 'mv' form,
  // as one of the eight NAMES from 'playerMove' — and neither was checked:
  // 'mv' did `NC_FACING[a[2]] || 'front'`, which reads as a fallback and is
  // not one, because NC_FACING is an Array and so NC_FACING['constructor'] is
  // the Array constructor — truthy, so the `||` never fires — while
  // 'playerMove' handed its string through untouched, so `facing: 'lol'` was
  // simply stored.
  //
  // Room.updatePlayerPos writes this verbatim onto the player record, and the
  // ONE thing that has kept a non-name off the wire is a clamp in a different
  // file: encodeGameState (shared/netcodec.js) sends
  // Math.max(0, NC_FACING.indexOf(p.facing)), which turns anything unknown
  // into 0 — 'front'. That clamp is why this has never been visible, and it
  // is not a check: it is one `indexOf` in a codec, standing in for a rule
  // nobody wrote. The moment a player's facing reaches a client as JSON
  // instead (the nearPlayers entries Room.js builds are already objects with
  // the raw value in them), getOtherPlayerAnimKey (js/game.js) builds
  // `${facing}-idle` from it and _playerTextures (js/pixi-world.js) answers
  // null for a key no sprite sheet has — the branch that sets
  // spr.visible = false. A garbage `facing` is an invisible player, and an
  // invisible player in the death battle or the 3v3 arena is the match.
  //
  // Integers are safe to index with (they cannot name a prototype key) so the
  // index form stays a lookup; the name form is a membership test.
  const facingOf = (v) => {
    if (Number.isInteger(v)) return NC_FACING[v] || 'front';
    return NC_FACING.includes(v) ? v : 'front';
  };

  function applyMove(x, y, facing, moving) {
    if (!s.room) return;
    // Normalised HERE rather than in each handler, so a third movement packet
    // added later cannot get into the room without passing the same gate.
    const res = s.room.updatePlayerPos(s.socket.id, x, y, facingOf(facing), moving);
    if (res && res.refused) {
      s.socket.emit('posCorrect', { x: res.x, y: res.y, reason: res.refused });
    }
  }

  // The packed form: [x*2, y*2, facingIndex, hp, moving]. Coordinates are
  // halved on the wire (see shared/netcodec.js) so they fit a smaller integer.
  safeOn('mv', (a) => {
    if (!Array.isArray(a) || a.length < 4) return;
    applyMove(a[0] / 2, a[1] / 2, a[2], a.length > 4 ? !!a[4] : undefined);
  });

  safeOn('playerMove', ({ x, y, facing, moving } = {}) => applyMove(x, y, facing, moving));

  // ── combat ───────────────────────────────────────────────────────────────
  // The client names WHICH enemy. Everything else — range, line of sight,
  // cooldown, instance isolation, the damage number — is the room's, and the
  // attacker's stats come from setPlayerStats, which came from the database.
  //
  // A kill writes its reward immediately. Not queued, not accumulated: the
  // mob is dead and the xp is owed now, and an unclean disconnect a second
  // later must not undo that.
   // ── a monster dies ───────────────────────────────────────────────────────
  // The rewrite credited the reward to the database and told NOBODY. There was
  // no 'enemyKilled' anywhere in it, and that one omission is every symptom
  // the players reported:
  //
  //   "после смерти не исчезают"  — the corpse is removed when this arrives
  //   "опыт не идёт с монстров"   — the xp number is drawn from this packet
  //   "золото возвращается"       — the client's own count is set from it
  //
  // The gold and the experience were in the database the whole time. Nothing
  // was lost; nothing was shown either, which to a player is the same thing.
  //
  // Three audiences, and they get different packets:
  //   the killer   everything — reward, damage, loot
  //   the party    their share of the same kill
  //   bystanders   the id and the position, so the body disappears for them too
  function rollLoot(result) {
    // The roll happens against a SCRATCH inventory: the loot tables were
    // written to add straight into the player's array, and the array is not
    // the player's any more. What comes back is a list, and the repository
    // decides whether each item fits — an item that does not lands on the
    // floor rather than being destroyed.
    const scratch = [];
    const out = { items: [], boxUncommon: 0, boxRare: 0, normStone: 0, blessStone: 0 };
    if (result.arm === 'coop') return out;
    // Подземелье опыта — без дропа.
    if (result.xpDungeon) return out;
    // Босс Логова: только его фиксированная награда (две заточки и
    // осколки, server/game/fear.js) — ни таблицы зоны, ни боссовых сундуков.
    if (result.bossLair) return out;
    // Зеркальный зал: копии ничего не роняют — награда за раунд (mirror.js).
    if (result.mirror) return out;

    // Таблица той зоны, где убит монстр. Функцией, а не одним вызовом: бонус
    // к дропу ниже бросает её же второй раз.
    // Элитный монстр сезонного крыла: та же таблица зоны, но шанс каждого
    // броска x ELITE_MOB_DROP_MULT (руда ниже — тоже).
    // Сезонная элитная зона — ×FARM2_SEASON_DROP_MULT и здесь (руда ниже).
    const dropMult = (result.elite ? (ELITE_MOB_DROP_MULT || 1) : 1)
      // Элитный монстр на споте — ×SPOT_ELITE_DROP_MULT к шансу каждого броска.
      * (result.spotElite ? (SPOT_ELITE_DROP_MULT || 1) : 1)
      * (result.eliteSeason ? (FARM2_SEASON_DROP_MULT || 1) : 1);
    // Мир — таблица Фарм зоны 2 (те же виды, та же полоса рукава 3); Владыке
    // Мира — она же с WORLD_BOSS_DROP_MULT к каждому шансу.
    const worldMult = (result.isBoss ? (WORLD_BOSS_DROP_MULT || 1) : 1)
      * (result.spotElite ? (SPOT_ELITE_DROP_MULT || 1) : 1);
    const rollTable = inv =>
        result.farmZone  ? loot._rollFarmZoneLoot(inv, result.eid, dropMult)
      : result.farmHigh  ? loot._rollFarmHighLoot(inv, result.eid, dropMult)
      // Бездна — дроп Подземелья, эпик заменён легендарным (_rollAbyssLoot).
      : result.abyss     ? loot._rollAbyssLoot(inv, result.eid, worldMult)
      : result.openWorld ? loot._rollFarmHighLoot(inv, result.eid, worldMult)
      // Владыка Подземелья — дроп Владыки Мира (та же таблица с тем же
      // множителем), а не таблица личей со свитками.
      : result.dungeonBoss ? loot._rollFarmHighLoot(inv, result.eid, worldMult)
      // Сезонная элитная зона — та же таблица, шансы ×FARM2_SEASON_DROP_MULT.
      : result.farmZone2 ? loot._rollFarm2Loot(inv, result.eliteSeason ? (FARM2_SEASON_DROP_MULT || 1) : 1)
      : result.dungeon   ? loot._rollDungeonLoot(inv, result.eid, result.dungeonClass, worldMult)
      : loot._rollMobLoot(inv, result.eid, result.rlvl, dropMult);
    // Трон LIBERTY: каждая легендарная вещь из таблицы остаётся с шансом
    // THRONE_LEGENDARY_DROP_MULT — в 10 раз реже (и во втором броске ниже).
    const throneCut = items => !result.throne ? items : items.filter(it =>
      !(it && it.rarity === 'legendary' && ITEM_DEF.some(d => d.id === it.id))
      || rand() < (THRONE_LEGENDARY_DROP_MULT ?? 1));
    out.items = throneCut(rollTable(scratch) || []);
    // Монета удачи — в Мире и на Троне LIBERTY (все монстры Трона, не только
    // боссы), свой бросок поверх таблицы зоны (боссу — с тем же множителем,
    // что и вся его таблица).
    if ((result.openWorld || result.dungeonBoss || result.throne) && rand() < (WORLD_CLOVER_CHANCE || 0) * worldMult) {
      const coin = CRAFT_MATS.find(m => m.id === 'clover_coin');
      if (coin) out.items.push({ id: coin.id, name: coin.name, rarity: coin.rarity, qty: 1 });
    }
    // Элитный монстр на споте — 1 снежинка с шансом SPOT_ELITE_SNOW_CHANCE.
    if (result.spotElite && rand() < (SPOT_ELITE_SNOW_CHANCE || 0)) {
      const sf = CRAFT_MATS.find(m => m.id === 'snowflake');
      if (sf) out.items.push({ id: sf.id, name: sf.name, rarity: sf.rarity, qty: 1 });
    }
    // Владыка Подземелья сверх дропа Владыки Мира: с шансом
    // DUNGEON_BOSS_UNIQUE_SET_CHANCE — одна случайная часть любого
    // уникального сета (любой класс, любой слот, UNIQUE_SET_ITEMS).
    // Звёздные осколки — с каждого Владыки Подземелья, от и до
    // (DUNGEON_BOSS_STAR_SHARDS), без броска на шанс.
    if (result.dungeonBoss && DUNGEON_BOSS_STAR_SHARDS) {
      const [lo, hi] = DUNGEON_BOSS_STAR_SHARDS;
      const star = CRAFT_MATS.find(m => m.id === 'star_shard');
      const qty = lo + Math.floor(rand() * (hi - lo + 1));
      if (star && qty > 0) out.items.push({ id: star.id, name: star.name, rarity: star.rarity, qty });
    }
    // Император LIBERTY (Трон) — часть уникального сета на 100%, не броском.
    if ((result.dungeonBoss && rand() < (DUNGEON_BOSS_UNIQUE_SET_CHANCE || 0) * GEAR_DROP_MULT) || result.epicBoss) {
      const pool = ITEM_DEF.filter(d => d.uniqueSet);
      if (pool.length) {
        const it = pool[Math.floor(rand() * pool.length)];
        out.items.push({ id: it.id, name: it.name, rarity: it.rarity, qty: 1 });
      }
    }
    // Таланты: очко и свиток забвения — с монстров TALENT_DROP_MIN_LEVEL+.
    if ((result.rlvl || 0) >= (TALENT_DROP_MIN_LEVEL || Infinity)) {
      for (const [id, ch] of [['talent_point', TALENT_POINT_CHANCE], ['talent_reset_scroll', TALENT_RESET_CHANCE]]) {
        if (!(rand() < (ch || 0))) continue;
        const m = CRAFT_MATS.find(x => x.id === id);
        if (m) out.items.push({ id: m.id, name: m.name, rarity: m.rarity, qty: 1 });
      }
    }
    // Свитки уникальных сетов — свои у каждого спота Мира (WORLD_SPOTS[].scrolls),
    // по броску на свиток. Спот приходит с убийством (result.spot, Room.js).
    if (result.openWorld && result.spot) {
      const sp = WORLD_SPOTS.find(x => x.id === result.spot);
      for (const cls of (sp && sp.scrolls) || []) {
        if (rand() >= (WORLD_SCROLL_CHANCE || 0)) continue;
        const sc = CRAFT_MATS.find(m => m.id === `dungeon_scroll_${cls}`);
        if (sc) out.items.push({ id: sc.id, name: sc.name, rarity: sc.rarity, qty: 1 });
      }
    }

    // ── руда ────────────────────────────────────────────────────────────────
    // Единственная вещь, которая падает со всех подходящих монстров сразу, —
    // поэтому и бросается здесь, над таблицами, а не внутри каждой из
    // четырёх. Иначе «со всех» означало бы четыре одинаковых куска кода, и
    // первый же новый режим тихо остался бы без руды.
    //
    // Порог по уровню (ORE_MIN_LEVEL, shared/definitions.js) — третье
    // указание владельца: ниже него шанса нет вовсе, не уменьшенного. rlvl —
    // уровень именно ЭТОГО монстра (Room.js проставляет его при спавне), а
    // не уровень игрока: фарм зоны низкого уровня партией с сильным игроком
    // руды не даёт, как и должно быть у порога по монстру. Сотрудничество
    // сюда не доходит вовсе — оно вышло парой строк выше со своей
    // фиксированной наградой, и это не оплошность: у режима нет добычи по
    // построению.
    //
    // Руда — часть дропа: бонус к дропу ниже бросает её второй раз вместе с
    // таблицей зоны (rollOre там же), а не только таблицу.
    const rollOre = () => {
      if (rand() >= oreDropChance(result.rlvl) * dropMult) return;
      const ore = CRAFT_MATS.find(m => m.id === 'ore_common');
      // Через ту же scratch-корзину и тот же список, что и остальная добыча:
      // дальше её разбирает репозиторий, и руда обязана проходить те же
      // проверки места, что и всё прочее.
      if (ore) out.items.push({ id: ore.id, name: ore.name, rarity: ore.rarity, qty: 1 });
    };
    rollOre();

    // VIP and the season ticket buy a second roll, not a better one — the same
    // table, one more chance at it.
    // Плюс проценты с надетого: редкий плащ и редкий артефакт дают по +20%,
    // легендарные крылья ещё 20. Это второй бросок по той же таблице, а не
    // лучшая таблица — ровно как VIP и билет рядом.
    const bonus = ((VIP_BONUSES[s.vipLevel || 0] || VIP_BONUSES[0] || {}).drop || 0)
      + ((s._roomStats && s._roomStats.gearDropPct) || 0);
    const ticket = (s.seasonTicket && seasonTicketPeriodOn()) ? (SEASON_TICKET_DROP_PCT || 0) : 0;
    const extra = bonus + ticket;
    // Во всех зонах, а не только в коридорах: фарм-зоны и подземелье раньше
    // были исключены, и бонус из панели там молча не значил ничего.
    // Доп. броски идут по таблице той же зоны (rollTable выше) и по руде.
    // Каждые полные 100% бонуса — гарантированный бросок, остаток — шанс
    // ещё одного (extraDropRolls): 350% — это 3-4 броска, а не один.
    for (let n = extraDropRolls(extra, rand); n > 0; n--) {
      out.items.push(...throneCut(rollTable([]) || []));
      rollOre();
    }

    if (result.isBoss && !result.farmZone2) {
      // crypto, not Math.random: a rare box is worth real money on the market.
      const hit = chance => rand() < chance;
      if (hit(0.50)) { out.boxUncommon = 1; out.items.push({ id: 'box_uncommon', qty: 1 }); }
      if (hit(0.10)) { out.boxRare = 1;     out.items.push({ id: 'box_rare', qty: 1 }); }
      if (hit(0.10)) { out.normStone = 1;   out.items.push({ id: 'norm_stone', qty: 1 }); }
      if (hit(0.01)) { out.blessStone = 1;  out.items.push({ id: 'bless_stone', qty: 1 }); }
    }
    return out;
  }

  // ── what a clan point means outside the transaction ───────────────────────
  // Two states the committed row can be in that the session's cached badge
  // cannot represent, and neither may pass in silence.
  async function afterClanXp(clanId, res) {
    try {
      // The clan is gone. Its leader disbanded it while this player was
      // mid-fight and the cached id outlived it, so addXp matched no row and
      // answered null — ordinary, not an error. What is NOT ordinary is going
      // on offering the same dead id on every subsequent kill, so the badge is
      // dropped here and the fact that a point went nowhere leaves a row.
      if (!res) {
        plog.log(s.playerId, 'clanXpOrphan', { clanId });
        await s.refreshClan();
        return;
      }
      // A level is the only part of clan xp anyone can see, and it is not
      // cosmetic: CLAN_LEVELS grants +atk% (clanAtkBonusPct), which reaches
      // combat only through Room.setPlayerClan — Room.js has no database of
      // its own. Told to nobody, a level-up is a perk that stays inert until
      // every member happens to relog, which is the same shape as the xp that
      // was never awarded in the first place.
      if (!s.clan || res.level === s.clan.level) return;
      const view = await clans.fullView(null, clanId);
      // Новый уровень — новый % атаки, а он входит в БМ, который рейтинг
      // хранит. У каждого участника, онлайн он или нет.
      for (const m of (view.members || [])) {
        await stats.refreshBm(null, m.playerId).catch(err =>
          console.error(`[clanXp] refreshBm ${m.playerId}:`, err.message));
      }
      for (const m of (view.members || [])) {
        const sock = deps.socketForPlayerId && deps.socketForPlayerId(m.playerId);
        if (!sock || !sock.data || !sock.data.session) continue;
        // Their own session re-reads the badge — that is what puts the new
        // atk% onto their Room player — and their panel is refreshed FROM the
        // database rather than told a number to remember.
        await sock.data.session.refreshClan();
        sock.emit('clanData', await clans.dataView(null, clanId, m.playerId));
      }
    } catch (err) {
      // Committed either way: the point is in the row. Only the announcement
      // failed, and an announcement nobody hears is precisely the failure this
      // whole path exists to stop being silent about.
      ops.alertError('clanXp.announce', 'Не удалось разослать уровень клана', err,
        { clanId, player: s.username }).catch(() => {});
    }
  }

  // ── снеговик повержен: снежинки ───────────────────────────────────────────
  // Каждому, кто ударил хотя бы раз, — SNOWMAN_ICE_HIT снежинок в рюкзак,
  // добившему — SNOWMAN_ICE_KILL (repos/frost.js). Тем, кто в игре, —
  // свежий рюкзак и пакет «сколько легло / сколько ждёт места»; всем — кто
  // добил и сколько было участников.
  async function onSnowmanKill(result) {
    let paid = [];
    try {
      paid = await require('../db/repos/frost').award(result.snowmanId, result.hitters, result.killerTg);
    } catch (err) {
      ops.alertError('snowman.award', 'Не удалось выдать снежинки за снеговика', err,
        { snowman: result.snowmanId, участников: (result.hitters || []).length }).catch(() => {});
      return;
    }
    for (const r of paid) {
      const sock = deps.socketForPlayerId && deps.socketForPlayerId(r.playerId);
      if (!sock) continue;
      // Транзакция выдачи уже закрыта — рюкзак читается и уходит сразу.
      if (r.delivered > 0 && sock.data && sock.data.session) {
        await sock.data.session.pushItems(null).catch(err => console.error('[snowman] pushItems:', err.message));
      }
      sock.emit('frostReward', { ice: r.ice, killer: r.killer, delivered: r.delivered, pending: r.pending,
        total: r.total, ex: result.ex, ey: result.ey });
    }
    io.emit('snowmanKilled', { killer: s.username || '', players: (result.hitters || []).length });
    plog.log(s.playerId, 'snowmanKill', { snowman: result.snowmanId, участников: (result.hitters || []).length, выдано: paid.length });
  }

  async function onKill(result) {
    if (!result || !result.killed) return;

    // Everyone who can see the body, whether or not they are owed anything.
    // Sent FIRST and outside the transaction: a database hiccup must not leave
    // a corpse standing on twelve screens.
    if (s.room && typeof s.room.viewersOfEnemy === 'function') {
      const others = s.room.viewersOfEnemy(result.enemyUid, s.socket.id);
      if (others && others.length) {
        io.to(others).emit('enemyKilled', {
          id: result.enemyUid, ex: result.ex, ey: result.ey, color: result.color,
        });
      }
    }

    // ── смерть — сразу, награда — потом ──────────────────────────────────────
    // Убийце его 'enemyKilled' уходил ПОСЛЕ транзакции награды: опыт, золото,
    // лут, квест, достижения, карма, клан — десяток запросов подряд плюс
    // ожидание соединения из пула. Всё это время монстр стоял на экране
    // именно у того, кто его добил (остальные видели смерть сразу, строкой
    // выше): «стрела долетела, а он не умирает, как будто задержка».
    //
    // Смерть и награда — разные факты. Смерть известна уже сейчас и в базе
    // не нуждается; награда приходит отдельным пакетом 'killReward', когда
    // транзакция закоммичена. Заодно ушли два прежних пути, где тело
    // убиралось вторым пакетом (срыв награды, сопартийцы).
    s.socket.emit('enemyKilled', {
      id: result.enemyUid, at: result.at,
      dmg: result.dmg, isCrit: result.isCrit,
      ex: result.ex, ey: result.ey, color: result.color,
    });

    // «Снеговики» (ежедневное событие): в зачёт — добивание, награда — по
    // итогам события (server/game/snowrush.js).
    // Снеговики обоих видов в достижениях идут как элитные монстры — тому,
    // кто добил (элитный рейтинг HUD не трогают).
    if (result.snowRush || result.snowman) {
      ach.bumpIn(null, s, 'elite', 1).catch(err => console.error('[snowman] ach:', err.message));
    }
    if (result.snowRush) {
      const kills = require('../game/snowrush').registerKill({ tg: result.killerTg, name: s.username || '' });
      if (kills) s.socket.emit('snowRushKill', { kills });
      return;
    }
    // Снеговик: ни опыта, ни золота, ни лута — только льдинки всем, кто бил.
    if (result.snowman) { onSnowmanKill(result); return; }

    // A guild-war tower is captured rather than killed, and a race boss ends
    // the round — neither pays a reward.
    if (result.captured || result.raceBoss) {
      if (result.captured && deps.modes && deps.modes._gwApplyCapture) deps.modes._gwApplyCapture(result);
      return;
    }

    // Shares. A party splits the kill; the divisor is the whole party, so
    // soloing is never worse than grouping by accident.
    const partyId = party.playerParty.get(s.socket.id);
    const members = partyId ? party.parties.get(partyId) : null;
    // ── и только с теми, кто рядом ───────────────────────────────────────
    // Условием было «в той же комнате» — а комната это ВЕСЬ этаж. Один стоял
    // в городе, второй фармил в коридоре, и опыт с золотом шли обоим:
    // «Опыт идет всем членам пати на всю локу», «один в городе стоит, другой
    // в локе бьёт и опыт идёт».
    //
    // Правило близости у комнаты уже есть и уже работает — им пользуется хил
    // группы (arePlayersNear: одна ветка карты и радиус PARTY_SHARE_R2).
    // Награда за убийство обязана спрашивать то же самое, иначе «пати» — это
    // способ получать опыт, не заходя в игру.
    //
    // Делитель считается ПОСЛЕ отбора, так что стоящий в городе не уменьшает
    // долю тех, кто дерётся.
    const mates = members
      ? [...members.keys()].filter(id => id !== s.socket.id && s.room && s.room.players.has(id)
          && s.room.arePlayersNear(s.socket.id, id))
      : [];
    const share = mates.length + 1;
    const baseGold = Math.round((result.gold || 0) / share);
    // Трон LIBERTY: опыт со всех монстров ×THRONE_XP_MULT — к базе монстра,
    // так что пати делит уже удвоенный опыт, а VIP/билет/клан/зелья идут сверху.
    const killXp = Math.round((result.xp || 0) * (result.throne ? (THRONE_XP_MULT || 1) : 1));
    // Подземелье опыта: XPD_XP_PER_KILL каждому, кто рядом, — без деления.
    const baseXp = (share > 1 && !result.xpDungeon) ? Math.max(1, Math.round(killXp / share)) : killXp;

    // ── VIP and the season ticket, on the numbers they were written for ─────
    // VIP_BONUSES has three columns — xp, gold, drop — and only `drop` was ever
    // read. SEASON_TICKET_XP_PCT (x3 experience, the headline of the card) and
    // SEASON_TICKET_LIBERTY_PCT were not read anywhere at all. So VIP 10 paid
    // exactly what VIP 0 paid, and a bought season card doubled nothing:
    // "Вип бонусы, бонусы от сезонной карты не работают."
    //
    // Additive between the two, applied to the share this player receives so a
    // party member's VIP is theirs and not the group's.
    const vipB = VIP_BONUSES[s.vipLevel || 0] || VIP_BONUSES[0] || {};
    const ticketOn = !!(s.seasonTicket && seasonTicketPeriodOn());
    // The clan's two thirds of the same idea. CLAN_LEVELS lists gold, xp and
    // atk at every level; only atk had a reader, so the tags the clan panel
    // prints — "+15% золото", "+10% опыт" — were decoration. Additive with VIP
    // and the ticket, like everything else here.
    const clanB = clanBonusOf(s.clan && s.clan.level);
    // Проценты с надетых вещей — редкие плащи и артефакты дают по +20% к
    // опыту и к шансу выпадения, эпические питомцы и старшие крылья по +10-20%
    // к опыту. Складываются с VIP, билетом и кланом, как и всё здесь.
    //
    // Берутся из уже прочитанного блока характеристик, а не отдельным запросом:
    // на каждое убийство лишний поход в базу за инвентарём — это самый частый
    // запрос в игре.
    const gearB = (s._roomStats || {});
    const xpPct = (vipB.xp || 0) + (ticketOn ? (SEASON_TICKET_XP_PCT || 0) : 0) + clanB.xp
      + (gearB.gearXpPct || 0);
    const goldPct = (vipB.gold || 0) + clanB.gold;
    const myGold = Math.round(baseGold * (1 + goldPct / 100));
    const myXp = Math.round(baseXp * (1 + xpPct / 100));

    // ── Liberty from the kill ───────────────────────────────────────────────
    // Only the farm zones pay it. An ordinary corridor kill — on any floor, at
    // any level, boss included — pays none: the per-arm corridor table
    // (NEXUM_DROP_CHANCE, 0.5%-5% by arm) is gone, and with it the reason to
    // grind the open world for currency instead of playing the zones built
    // for it. Сотрудничество (Coop) keeps its own flat rate: it is a timed
    // mode with a fixed reward, not a floor, and that roll plus the boss
    // payout is the entire reward of a co-op kill (no gold, no GRAM — see
    // calcGoldDrop and myGram below).
    //
    // The season card's third promise — +10% RELATIVE to the chance, which is
    // what SEASON_TICKET_LIBERTY_PCT is for — used to ride on the corridor
    // branch alone. That branch now pays zero, so it rides on the farm zones
    // instead: the card would otherwise advertise a bonus to a chance that no
    // longer exists anywhere a player can buy into. Coop is still left out of
    // it, being a fixed per-mode rate its own balance is built on.
    const ticketLibertyMult = ticketOn ? 1 + (SEASON_TICKET_LIBERTY_PCT || 0) / 100 : 1;
    const libertyChance = result.arm === 'coop' ? (COOP_LIBERTY_CHANCE || 0)
      : result.farmZone2 ? (FARM2_LIBERTY_CHANCE || 0) * ticketLibertyMult * (result.eliteSeason ? (FARM2_SEASON_DROP_MULT || 1) : 1)
      : result.farmZone ? (FARM_LIBERTY_CHANCE || 0) * ticketLibertyMult
      : result.farmHigh ? (FARM_HIGH_LIBERTY_CHANCE || 0) * ticketLibertyMult
      : (result.openWorld || result.dungeonBoss) ? (WORLD_LIBERTY_CHANCE || 0) * ticketLibertyMult
      : 0;
    // Руны оружия со строкой «Шанс Liberty» — множитель к шансу, как
    // сезонный билет выше. Множитель, а не прибавка: +10% к шансу 0.1% — это
    // 0.11%, а прибавка десяти процентов сделала бы из него 10.1% и обрушила
    // бы весь курс валюты одной руной.
    const runeNexumMult = 1 + ((gearB.gearNexumPct || 0) / 100);
    const myNexum = (result.nexum || 0) || (rand() < libertyChance * runeNexumMult ? 1 : 0);

    // GRAM, the real-money currency. Not from the farm zones and not from the
    // co-op run — those pay their own fixed rewards — and, like Liberty, its
    // chance table never came across from the retired handler file, so
    // `result.gram` was emitted to the client while nothing set it.
    // Элитный монстр сезонного крыла — фиксированные ELITE_MOB_GRAM убийце,
    // хотя обычные монстры фарм-зон GRAM не дают.
    const myGram = result.mirror ? 0 : result.elite ? (ELITE_MOB_GRAM || 0)
      : (result.farmZone || result.farmHigh || result.farmZone2 || result.xpDungeon || result.openWorld || result.dungeon || result.arm === 'coop') ? 0
      : (rand() < (GRAM_DROP_CHANCE || 0) ? (result.rlvl || 1) * (GRAM_PER_LEVEL || 0) : 0);

    // One key per KILL, not per enemy and not per attempt.
    //
    // Keyed on the enemy id alone, a respawning monster paid once and never
    // again: the id is stable across respawns, so the ledger already held that
    // key and money.credit correctly treated the second kill as a replay of the
    // first. Every farmed spawn silently stopped paying — which is what "мобы и
    // не засчитывание" was.
    //
    // `result.at` is stamped inside attackEnemy at the moment of the kill, so it
    // is the same value across a txRetry — which is the case the key exists for
    // — and different for every actual kill.
    const idem = `kill:${s.playerId}:${result.enemyUid}:${result.at || 0}`;

    // The killer's clan, read off the session rather than the database. It is
    // the KILLER's only: the retired build awarded one point per monster to
    // whoever landed the blow (_onKillClanXp, server/handlers/world.js) and
    // the party share below deliberately does not pass it, because paying each
    // member would multiply the rate CLAN_LEVELS is scaled against by the size
    // of the group.
    const myClanId = (s.clan && s.clan.clanId) || null;

    // The transaction decides what happened; the packet reports it AFTERWARDS.
    // Emitting from inside meant the client was told its new balance before the
    // commit — and if anything downstream rolled the transaction back, the
    // number on screen was one the database never held. A player watching gold
    // appear and then revert on the next push is describing exactly that.
    // Карма (server/karma.js): пока она висит, монстры не дают ни опыта, ни
    // дропа — только золото. Убийство, смывшее последнюю единицу, тоже без
    // награды: карма была на момент удара.
    const karmaBlock = s.karma > 0;
    const paidNexum = karmaBlock ? 0 : myNexum;
    const paidGram = karmaBlock ? 0 : myGram;
    const done = await s.act('killReward', 'itemError', async (t, pid) => {
      const prog = await players.progressOf(t, pid);
      const drops = karmaBlock
        ? { items: [], boxUncommon: 0, boxRare: 0, normStone: 0, blessStone: 0 }
        : rollLoot(result);

      // ── the two buff potions that did nothing ──────────────────────────────
      // Six buff potions exist; three were written into player_progress.buffs
      // and never read anywhere. `hp`, `atk` and `atkspeed` are applied in
      // repos/stats.js — `exp` (x2 опыт), `gold` (x2 золото) and `regen` were
      // not applied at all, so half the potions in the game were sold, bought,
      // dropped and drunk for no effect: "зелья бафов не работают".
      //
      // Read from the progress row already fetched a line above, so this costs
      // nothing extra, and applied to THIS player's share — a potion is the
      // drinker's, not the party's.
      const nowMs = Date.now();
      const buffOn = t2 => Number((prog.buffs || {})[t2] || 0) > nowMs;
      const paidGold = buffOn('gold') ? myGold * 2 : myGold;
      // «Награда новичка» stacks on top of the exp potion rather than
      // replacing it — a player who both holds the buff and drinks bp_exp
      // gets NEWBIE_BUFF.xpMult × 2, same as 'atk' stacking with it in
      // stats.js above.
      const paidXp = karmaBlock ? 0 : (buffOn('exp') ? myXp * 2 : myXp) * (buffOn(NEWBIE_BUFF.type) ? NEWBIE_BUFF.xpMult : 1);

      const reward = await consumables.grantKillReward(t, pid, {
        gold: paidGold, xp: paidXp, nexum: paidNexum, gram: paidGram,
        drops: drops.items, idemKey: idem, clanId: myClanId,
      });
      // The quest chain. `result.enemyName` — the field the rewrite passed here
      // — has never existed on a kill result, so this branch was dead and the
      // whole 60-quest chain sat at zero for everyone. The species is decided
      // from `eid`, which the result does carry.
      const quest = await progression.questOnKill(t, pid, { eid: result.eid, rlvl: result.rlvl });
      if (quest) s.socket.emit('questSync', quest);
      // Рейтинг «Элитный» (HUD): убийство элитного монстра засчитывается тому,
      // кто его добил, — в той же транзакции, что и награда.
      if (result.elite) {
        await query(t, `
          INSERT INTO elite_kills (player_id, kills, last_kill_at) VALUES ($1, 1, now())
          ON CONFLICT (player_id) DO UPDATE
            SET kills = elite_kills.kills + 1, last_kill_at = now()`, [pid]);
      }
      // Season 3's farm-zone kill quests. A plain counter, not points —
      // seasonClaimFarmKills (server/handlers2/progression.js) is what turns
      // completed cycles into season points, so this runs unconditionally
      // and never checks seasonActive() itself.
      // Сезон 4, еженедельные: убийства на 1 этаже (левый коридор), на 2
      // этаже (верхний) и в фарм зоне. Фарм-задания 3-го сезона сняты.
      await _seasonKillTask(t, s, result);
      // Карма смывается убитыми монстрами — тому, кто добил.
      await karma.onMobKill(t, s);
      // Достижения — только тому, кто добил, как и элитный рейтинг выше.
      await ach.bumpIn(t, s, 'kills', 1);
      if (result.isBoss) await ach.bumpIn(t, s, 'boss', 1);
      if (result.elite) await ach.bumpIn(t, s, 'elite', 1);
      // Владыка Мира — клану того, кто его добил, той же транзакцией, что и
      // награда: сорвалась награда — не засчитан и клан.
      let clanBoss = null;
      if (result.isBoss && result.openWorld && WORLD_BOSS_CLAN_XP > 0) {
        const m = await clans.clanOf(t, pid);
        // Император LIBERTY (Трон) — тем же источником, своей суммой.
        const amt = result.epicBoss ? THRONE_EPIC_CLAN_XP : WORLD_BOSS_CLAN_XP;
        const xp = m ? await clans.addBonusXp(t, m.clanId, pid, 'world_boss', amt) : null;
        if (xp) clanBoss = { clanId: m.clanId, amount: amt, ...xp };
      }
      // Владыка Подземелья — так же, своим источником и своей суммой.
      if (result.dungeonBoss && DUNGEON_BOSS_CLAN_XP > 0) {
        const m = await clans.clanOf(t, pid);
        const xp = m ? await clans.addBonusXp(t, m.clanId, pid, 'dungeon_boss', DUNGEON_BOSS_CLAN_XP) : null;
        if (xp) clanBoss = { clanId: m.clanId, amount: DUNGEON_BOSS_CLAN_XP, ...xp };
      }
      let refBonus = null;
      // The stats.refreshBm that used to be here has moved into
      // players.grantXp. It was the only refresh in the build, and it sat on
      // ONE level-up path of four: the party share below, claimQuest and
      // completeSpecialQuest all raise a level through the same repository
      // function and none of them reached this line, so a player who levelled
      // in a group or off a quest kept the rating they had before.
      if (reward.xp && reward.xp.levelsGained > 0) {
        // Crossing level 20 pays whoever invited this player their season
        // points — once, ever. Nothing called this in the rewrite, so an
        // invited friend could hit the threshold and the referrer was neither
        // paid nor told.
        refBonus = await progression.payReferralOnLevel(t, pid, reward.xp.lvl || 0);
        ach.onLevel(s, reward.xp.lvl, reward.xp.levelsGained);
      }
      return { reward, drops, refBonus, paidGold, paidXp, clanBoss };
    });
    if (!done) {
      // ── награда не прошла, но моб МЁРТВ ─────────────────────────────────
      // Тело у убийцы уже убрано: 'enemyKilled' ушёл до транзакции (см.
      // «смерть — сразу, награда — потом» в начале onKill).
      // act записал саму ошибку. Эта строка — про то, что увидел ИГРОК:
      // убийство без выплаты это не то же самое, что убийство.
      console.warn(`[kill] ${s.username || s.playerId}: награда не прошла, `
        + `труп ${result.enemyUid} убран без выплаты`);
      return;
    }

    const { reward, drops, refBonus, clanBoss } = done;
    if (clanBoss) {
      s.socket.emit('clanStorageOk', { msg: `Владыка повержен — +${clanBoss.amount} очков вашему клану` });
      if (clanBoss.leveledUp) clans.refreshMembersBm(clanBoss.clanId).catch(() => {});
    }
    // The referrer is a different session and may be offline entirely. The
    // room emit reaches every device they have open and is dropped when there
    // are none — the points themselves are already committed either way.
    if (refBonus) {
      io.to(`tg_${refBonus.referrerTelegramId}`).emit('seasonRefBonus', {
        points: refBonus.points, friend: refBonus.friend, total: refBonus.total,
      });
    }
    // Pushes read the database on their own connection now, which is the point:
    // everything below describes committed state.
    if (reward.xp && reward.xp.levelsGained > 0) {
      await s.pushStats(); await s.pushProgress();
      // pushStats уже пересчитал maxHp по новому уровню, поэтому прибавка
      // ложится на актуальный потолок, а не на прежний.
      const me = s.room && s.room.players.get(s.socket.id);
      if (me && me.hp > 0) {
        s.room.setPlayerHp(s.socket.id,
          Math.min(me.maxHp, me.hp + LEVEL_UP_HEAL * reward.xp.levelsGained));
      }
    }
    await s.pushBalances();
    if (reward.items.length) await s.pushItems();

    const _bagFull = reward.items.some(i => i.dropped);
    const _got = id => reward.items.some(i => i.id === id && !i.dropped);
    // Только награда: смерть убийца получил ещё до транзакции.
    s.socket.emit('killReward', {
      id: result.enemyUid, at: result.at,
      gold: done.paidGold, goldTotal: reward.gold,
      // Сколько ДОШЛО, а не сколько причиталось: под штрафом за смерть
      // grantXp начисляет половину, и цифра над трупом обязана это показать.
      xp: (reward.xp && Number.isFinite(reward.xp.granted)) ? reward.xp.granted : done.paidXp,
      level: reward.xp || null,
      ex: result.ex, ey: result.ey,
      eid: result.eid, rlvl: result.rlvl,
      items: reward.items.filter(i => !i.dropped),
      // Сумка переполнена: не влезшее НЕ ложится на пол (см. ниже), а клиент
      // пишет «Сумка переполнена». Ящики и камни показываются только если
      // реально дошли — иначе над трупом висело бы «+ящик», которого нет.
      bagFull: _bagFull,
      boxUncommon: _got('box_uncommon') ? drops.boxUncommon : 0,
      boxRare: _got('box_rare') ? drops.boxRare : 0,
      normStone: _got('norm_stone') ? drops.normStone : 0,
      blessStone: _got('bless_stone') ? drops.blessStone : 0,
      nexum: paidNexum, gram: paidGram,
    });

    // Элитный монстр: весь сервер узнаёт, кто забрал его GRAM. После
    // транзакции — объявляется только то, что действительно начислено.
    if (result.elite && paidGram > 0) {
      io.emit('chatMsg', {
        username: 'СОБЫТИЕ',
        text: `Игрок ${s.username || '?'} получил ${paidGram} GRAM с элитного монстра`,
        time: new Date().toISOString(),
      });
    }

    // Владыка Подземелья: весь сервер узнаёт, кто его добил, и — отдельной
    // строкой — если выпала часть уникального сета. После транзакции, как и
    // GRAM элитного выше: объявляем только то, что действительно выдано
    // (вещь, не влезшая в сумку, не выпадает вовсе).
    if (result.dungeonBoss || result.epicBoss) {
      const who = s.username || '?';
      const now = new Date().toISOString();
      const bossName = result.epicBoss ? 'Императора LIBERTY' : 'Владыку Подземелья';
      const fromName = result.epicBoss ? 'Императора LIBERTY' : 'Владыки Подземелья';
      io.emit('chatMsg', { username: 'СОБЫТИЕ', text: `💀 ${who} добил ${bossName}!`, time: now });
      for (const it of reward.items) {
        if (it.dropped) continue;
        const def = ITEM_DEF.find(d => d.id === it.id);
        if (def && def.uniqueSet) {
          io.emit('chatMsg', { username: 'СОБЫТИЕ', text: `🌟 ${who} получил с ${fromName} уникальную вещь: ${def.name}!`, time: now });
        }
      }
    }

    // Сумка переполнена — не влезшее просто не выпадает (на пол больше не
    // кладётся). Игрок видит надпись «Сумка переполнена» (флаг bagFull выше).

    // AFTER the killer has been paid and told. The clan point is committed
    // either way; what happens here is a broadcast to other people's sessions,
    // and on the two rare branches it costs several queries — none of which
    // this player's own kill should be waiting behind.
    if (myClanId) await afterClanXp(myClanId, reward.clanXp);

    // Party members are paid on their own sessions, each in its own
    // transaction: one member's full inventory must not undo another's gold.
    for (const mid of mates) {
      const mate = deps.sessionForSocketId && deps.sessionForSocketId(mid);
      if (!mate || !mate.authed) continue;
      mate.act('killRewardShare', 'itemError', async (t, pid) => {
        // Their own VIP, their own season ticket, their own potions. Paying a
        // party member the KILLER's multipliers would make a group's rewards
        // depend on who landed the last hit.
        const mProg = await players.progressOf(t, pid);
        const mNow = Date.now();
        const mBuff = t2 => Number((mProg.buffs || {})[t2] || 0) > mNow;
        const mVip = VIP_BONUSES[mate.vipLevel || 0] || VIP_BONUSES[0] || {};
        const mTicket = !!(mate.seasonTicket && seasonTicketPeriodOn());
        // Their own clan too, for the same reason as their own VIP: a member
        // of a level 10 clan grouped with someone clanless keeps their bonus,
        // and does not lend it out.
        const mClan = clanBonusOf(mate.clan && mate.clan.level);
        const mXpPct = (mVip.xp || 0) + (mTicket ? (SEASON_TICKET_XP_PCT || 0) : 0) + mClan.xp;
        const mGold = Math.round(baseGold * (1 + ((mVip.gold || 0) + mClan.gold) / 100)) * (mBuff('gold') ? 2 : 1);
        // С кармой — без опыта, как и у того, кто добил.
        const mXp = mate.karma > 0 ? 0 : Math.round(baseXp * (1 + mXpPct / 100)) * (mBuff('exp') ? 2 : 1)
          * (mBuff(NEWBIE_BUFF.type) ? NEWBIE_BUFF.xpMult : 1);
        const r = await consumables.grantKillReward(t, pid, {
          gold: mGold, xp: mXp, drops: [], idemKey: `kill:${pid}:${result.enemyUid}:${result.at || 0}`,
        });
        const mq = await progression.questOnKill(t, pid, { eid: result.eid, rlvl: result.rlvl });
        if (mq) mate.socket.emit('questSync', mq);
        // Same season farm-zone counter as the killer's own kill, above — a
        // party's OTHER members never got it: this loop paid their gold/xp
        // share and their regular quest chain, but nothing here ever called
        // bumpFarmKill for them. The Elite farm zone (farmZone2) requires a
        // party of up to FARM2_PARTY_SIZE, so whichever member's client
        // actually lands the kill was the only one whose farm2Kills counter
        // ever moved — «в элитной фарм зоне квест не считается сезонный».
        await _seasonKillTask(t, mate, result);
        if (r.xp && r.xp.levelsGained > 0) ach.onLevel(mate, r.xp.lvl, r.xp.levelsGained);
        await mate.pushBalances(t);
        if (r.xp && r.xp.levelsGained > 0) { await mate.pushStats(t); await mate.pushProgress(t); }
        // Только доля награды. Тело сопартиец уже видел исчезнувшим — он
        // в числе viewersOfEnemy (рядом стоит, раз ему вообще платят), а
        // второй 'enemyKilled' давал вторую вспышку и второй звук смерти.
        mate.socket.emit('killReward', {
          id: result.enemyUid, gold: mGold, goldTotal: r.gold,
          xp: (r.xp && Number.isFinite(r.xp.granted)) ? r.xp.granted : mXp,
          level: r.xp || null,
          ex: result.ex, ey: result.ey,
          eid: result.eid, rlvl: result.rlvl,
        });
      }).catch(() => { /* act reports it; one mate's failure is not the kill's */ });
    }
  }

  // A tower you may not attack answers with a reason. Returning in silence
  // left the player swinging at a castle that never lost hp and never said
  // why — which reads as the game being broken rather than as a rule.
  function immuneMsg(res) {
    if (res.reason === 'closed') return 'Война гильдий сейчас закрыта — замок неуязвим';
    if (res.reason === 'no_clan') return 'Нужен клан, чтобы атаковать замок';
    return 'Нельзя атаковать свой замок';
  }

  // Both attack paths do the same four things in the same order, and the old
  // build's two copies drifted apart twice. One function, called twice.
  // ── отказ, которого никто никогда не видел ───────────────────────────────
  // null здесь — это «Room отказал»: слишком рано после предыдущего ПРИНЯТОГО
  // удара, труп, чужой инстанс, нет линии взгляда. Ни enemyHurt, ни ошибки
  // клиенту, ни строки в логе — поэтому «авто бой с мобами останавливается»
  // нельзя было ни увидеть, ни измерить, и найден он был только замерами на
  // живом сервере.
  //
  // Отдельный отказ штатен: замах по мобу, которого только что добил сосед, —
  // обычное дело. А вот ДОЛЯ отказов в десятки процентов означает ровно одно:
  // клиент бьёт чаще, чем сервер принимает. Поэтому считается доля, и строка
  // печатается не чаще раза в минуту на сокет — это путь с семью ударами в
  // секунду на игрока, и запись на пакет утопила бы журнал.
  // ── и ПОЧЕМУ он отклонён ──────────────────────────────────────────────────
  // Первая версия этого счётчика считала отказы одной кучей и подписывала их
  // выводом: «клиент бьёт чаще, чем Room принимает». В проде она тут же выдала
  // ровно 25% — и оказалась бесполезной, потому что attackEnemy возвращает null
  // по семи разным поводам, и самый частый из них при включённом АВТО
  // совершенно нормален: замах по мобу, которого добил сосед. «Слишком часто» и
  // «цели уже нет» лечатся по-разному, а строка не различала их.
  //
  // Теперь причину называет сама комната (Room._refuse), а здесь она только
  // складывается. Выборка обязана быть осмысленной: «1 из 2» — это не 50%
  // отказов, это два удара.
  const _ATK_MIN_SAMPLE = 40;
  let _atkTried = 0, _atkRefused = 0, _atkLogAt = 0;
  const _atkWhy = new Map();
  // ── «этого монстра нет» — тоже ответ ──────────────────────────────────
  // Отклонённый удар был МОЛЧАЛИВЫМ. Если монстра на сервере уже нет (или он
  // мёртв), а у клиента он остался — смерть не дошла, предсказание откатилось
  // поверх настоящей смерти, — клиент бил его вечно: урон не идёт, монстр не
  // умирает, а в закрытом зале («Страх») его не уберёт и чистка по
  // расстоянию. Теперь на такой удар клиенту говорят, что монстра нет, и он
  // его убирает. Не чаще раза в 2 с на монстра — авто-бой бьёт часто.
  const _goneSaid = new Map();
  function _sayGone(enemyId) {
    if ((typeof enemyId !== 'string' && typeof enemyId !== 'number') || !s.room || typeof s.room.enemyGoneFor !== 'function') return;
    if (!s.room.enemyGoneFor(s.socket.id, enemyId)) return;
    const now = Date.now();
    if (now - (_goneSaid.get(enemyId) || 0) < 2000) return;
    _goneSaid.set(enemyId, now);
    if (_goneSaid.size > 200) for (const [k, t] of _goneSaid) if (now - t > 2000) _goneSaid.delete(k);
    s.socket.emit('enemyGone', { id: enemyId });
  }

  function resolveHit(enemyId, res) {
    _atkTried++;
    if (!res) {
      _atkRefused++;
      _sayGone(enemyId);
      const me = s.room && s.room.players.get(s.socket.id);
      const why = (me && me._refuseWhy) || 'unknown';
      _atkWhy.set(why, (_atkWhy.get(why) || 0) + 1);
      const _now = Date.now();
      // Порог по ДОЛЕ, а не по числу: отдельные отказы штатны всегда. И только
      // по тем причинам, которые означают поломку — «слишком часто» и «нет
      // линии взгляда»; «цели уже нет» это обычная жизнь авто-боя.
      const broken = (_atkWhy.get('too_soon') || 0) + (_atkWhy.get('no_los') || 0);
      if (_atkTried >= _ATK_MIN_SAMPLE && _now - _atkLogAt > 60000 && broken * 5 > _atkTried) {
        _atkLogAt = _now;
        const parts = [..._atkWhy.entries()].sort((x, y) => y[1] - x[1])
          .map(([k, n]) => `${k}=${n}`).join(' ');
        console.warn(`[attack] ${s.username || s.playerId}: отклонено ` +
          `${_atkRefused} из ${_atkTried} ударов — ${parts}`);
      }
      return;
    }
    if (res.immune) { s.socket.emit('guildWarError', { msg: immuneMsg(res) }); return; }
    // Сезон 4, еженедельное: ударить мирового босса 3 раза.
    if (typeof enemyId === 'string' && enemyId.startsWith('evtboss_') && res.dmg > 0) {
      seasonTasks.bumpSoon(s, 'boss', 1);
    }
    // Every mode's stake in this hit — wave counters, the race tally, co-op
    // stages, the floor boss's respawn clock. Only the race boss's death
    // claims the hit outright.
    if (deps.modes && deps.modes._onCombatResult
        && deps.modes._onCombatResult(s.socket.id, enemyId, res, s.room)) return;
    // A killing blow returns no `hp` — the kill branch has nothing left to
    // report — so sending it anyway set the client's copy to undefined for the
    // instant between this packet and enemyKilled.
    if (!res.killed) {
      s.socket.emit('enemyHurt', { id: enemyId, hp: res.hp, dmg: res.dmg, isCrit: res.isCrit });
      return;
    }
    onKill({ ...res, enemyUid: enemyId });
  }

  // ── стикеры ──────────────────────────────────────────────────────────────
  // Чистая картинка, без базы: сервер только сверяет id со списком, держит
  // перезарядку и рассылает тем, кто видит игрока. Себе клиент рисует сам,
  // не дожидаясь ответа. Мёртвым — нельзя: стикер висит над трупом.
  safeOn('sticker', ({ id } = {}) => {
    if (!s.room || !s.authed) return;
    if (typeof id !== 'string' || !_STICKER_IDS.has(id)) return;
    const me = s.room.players.get(s.socket.id);
    if (!me || me.hp <= 0) return;
    const now = Date.now();
    if (now - (s._stickerAt || 0) < STICKER_COOLDOWN_MS) return;
    s._stickerAt = now;
    s.emitNearby(me.x, me.y, 'sticker', { sid: s.socket.id, id });
    // «Мороз», ежедневное: стикер в игре. Вне транзакции — повтор за день ничего не меняет.
    if (s.playerId) {
      require('../db/repos/frosttasks').mark(null, s.playerId, 'sticker')
        .then(fresh => { if (fresh) s.socket.emit('frostTaskReady', { taskId: 'sticker' }); })
        .catch(() => {});
    }
  });

  // Только вид: какую анимацию навыка показать тем, кто видит игрока. Урон и
  // перезарядки тут ни при чём, поэтому проверок — буква и частота.
  safeOn('castAnim', ({ k } = {}) => {
    if (!s.room || !s.authed) return;
    if (typeof k !== 'string' || !/^[qwer]$/.test(k)) return;
    const me = s.room.players.get(s.socket.id);
    if (!me || me.hp <= 0) return;
    const now = Date.now();
    if (now - (s._castAnimAt || 0) < 250) return;
    s._castAnimAt = now;
    s.emitNearby(me.x, me.y, 'castAnim', { sid: s.socket.id, k });
  });

  safeOn('attack', ({ enemyId, splash } = {}) => {
    if (!s.room || !s.authed) return;
    // splash: "Безумие" (advanced deathknight E) — a half-damage hit that
    // rides along with a real one. Dropping the flag turned it into a second
    // full-strength attack.
    //
    // The flag is a REQUEST and nothing more, and it is worth saying so here,
    // because reading only these lines is what produced the exploit report:
    // `splash: true` off the wire was a free half-damage hit for every class
    // at level one, as many of them per swing as the socket limiter allowed.
    // The three things that decide it — may this player splash at all
    // (Room._canSplash: deathknight, E studied, the book learned AND the
    // toggle on), how soon after a real swing, and how many per swing — are
    // all in Room.attackEnemy, and they belong there rather than here: two of
    // them are per-swing state on the room's own player record, and the third
    // reads the skill levels setPlayerStats pushed down from the database.
    // This handler knows nothing the room does not, so a check here could only
    // be a second, drifting copy of that one.
    resolveHit(enemyId, s.room.attackEnemy(s.socket.id, enemyId, { splash: !!splash }));
  });

  safeOn('skillAttack', ({ enemyId, key } = {}) => {
    if (!s.room || !s.authed) return;
    // The multiplier is derived from the slot and the player's own studied
    // level, on this side. The client used to send a number, which is a value
    // somebody edits.
    resolveHit(enemyId, s.room.skillAttackEnemy(s.socket.id, enemyId, key));
  });

  // ── death and respawn ────────────────────────────────────────────────────
  // Respawn restores HP in the database as well as the room, because HP is
  // one of the few live values that is also persisted — a player who dies and
  // reconnects must not come back still dead.
  //
  // ── отметка _respawnAt ставится ДО s.act ─────────────────────────────────
  // Внутри обработчика она стояла «до первого await» — но s.act сам ждёт
  // соединения из пула, прежде чем вообще вызвать обработчик. playerMove,
  // который клиент шлёт вслед за 'respawn', успевал в это окно: комната ещё
  // держала hp=0, переобъявляла смерть, и окно смерти открывалось второй раз.
  // Здесь всё синхронно — отметка ложится раньше, чем придёт любой следующий
  // пакет этого сокета. Только мёртвому: живому она ничего не значит.
  safeOn('respawn', () => {
    // Арена Хаоса: убитый встаёт в лабиринте сам (arena3.js, _a3ScheduleRespawn),
    // а не в зале со штрафом опыта.
    const _m = deps.modes || require('../modes').modes;
    if (_m && _m._a3 && _m._a3.live && _m._a3.alive.has(s.socket.id)) return;
    const _dead = s.room && s.room.players.get(s.socket.id);
    if (_dead && _dead.hp <= 0) _dead._respawnAt = Date.now();
    return s.act('respawn', 'itemError', _respawnFn);
  });
  const _respawnFn = async (t, pid) => {
    // ── only the dead may respawn ──────────────────────────────────────────
    // There was no check of any kind here. This handler is a full heal in the
    // room AND in player_progress, plus a free ride to floor 1, and it sits in
    // the 40-per-5s bucket — so any living player could top themselves up on
    // demand, mid-fight, and do it again two seconds later. In PvP, in the
    // death battle, in the 3v3 arena and in Страх that is not a convenience,
    // it is the whole fight.
    //
    // It also obsoleted the sanctioned way home. useTeleportStone (below)
    // burns an item bought for Liberty (TELEPORT_STONE_PRICE, shared/
    // definitions.js), refuses when already in the hall, refuses while dead,
    // and holds the player still for a cast timer.
    // 'respawn' did the same journey for free, instantly, with a heal on top,
    // and the stone's whole price is the fact that there is no other way.
    //
    // The ROOM is the authority on death, and it is the only one there is.
    // player_progress.hp cannot be used for this: the two writers are this
    // handler (which writes maxHp) and Session.savePosition, which writes hp
    // only `if (p.hp > 0)` — so that column holds the last POSITIVE hp the
    // account was seen with and is never 0. Testing `st.hp <= 0` would refuse
    // every genuine respawn in the game.
    //
    // ── and why the refusal talks back ─────────────────────────────────────
    // The two sides can honestly disagree, and the disagreement is routine on
    // mobile: a player dies, the socket drops before they press anything, and
    // the re-join seats their room hp from that same never-zero column — so
    // the server has them alive while their client is still holding the death
    // screen it was shown before the drop.
    //
    // Refusing in SILENCE there is a loop, not a one-off annoyance.
    // js/game.js's respawnPlayer hides the modal and writes that client's own
    // hp down to 10% of maxHp before it ever emits — and nothing on the server
    // reads a client's hp back to correct it: the packed 'mv' form carries one
    // and this file does not even destructure it, and the Room-side setter
    // written for exactly that (syncPlayerHp) was deleted for want of a single
    // caller — see the note where it stood. So the client keeps the
    // 10% as its base, every later playerHurt subtracts the monster's damage
    // FROM IT rather than from the server's number (js/network.js), it reaches
    // zero while the server still has them at half health, playerDie runs
    // again — and the player presses respawn again, and is refused again, for
    // a death only their own client believes in.
    //
    // So the refusal sends the truth FIRST: one playerHurt carrying the room's
    // own hp and no dmg, which is the branch of that same client handler that
    // assigns hp outright instead of subtracting from it, and that does not
    // re-run playerDie. They end up alive, at the number the server actually
    // holds, and told why.
    //
    // No room record at all means nothing in memory can say they are alive,
    // and a player who is authed with no room entry is exactly who the heal-
    // and-send-to-the-hall below exists for — so that case is allowed. It
    // cannot be farmed either: there is no room to be fighting in.
    const me = s.room && s.room.players.get(s.socket.id);
    if (me && me.hp > 0) {
      s.socket.emit('playerHurt', { id: s.socket.id, hp: me.hp });
      fail('Вы живы — возрождение не требуется', 'not_dead');
    }
    // ── «после смерти несколько раз появляется окно возродиться» ────────────
    // Всё, что ниже, идёт через базу, и на это время сокет продолжает
    // принимать события — в первую очередь playerMove, который клиент шлёт в
    // том же кадре, что и сам 'respawn' (respawnPlayer меняет и HP, и
    // координаты, а netSendMove шлёт именно на такое изменение). Комната в
    // этот момент всё ещё держит hp=0 и в ответ переобъявляет смерть, из-за
    // чего окно возрождения открывается снова — см. updatePlayerPos,
    // server/game/Room.js, где эта отметка и читается. Ставится до первого
    // await: между проверкой выше и этой строкой ничего асинхронного нет.
    if (me) me._respawnAt = Date.now();
    const st = await stats.of(t, pid);
    // No stat row means no character to bring back. Returning here told act()
    // the respawn succeeded, so the log said the player was revived while the
    // death screen stayed up in front of them — the one moment a player is
    // certain to report, answered by a row saying it worked.
    if (!st) fail('Персонаж недоступен — перезайдите', 'no_stats');
    // ── цена смерти ────────────────────────────────────────────────────────
    // Кнопка обещает «Возродиться (10% HP)», экран смерти — «−50% опыта на 5
    // минут». Обещание стояло в игре с самого начала и не значило ничего:
    // здесь лечили ПОЛНОСТЬЮ, а штрафа не существовало нигде.
    //
    // Клиент, что характерно, всё это время делал свою половину честно:
    // respawnPlayer (js/game.js) ставит себе те же 10%. Расходились они ровно
    // на следующей же поправке от сервера — и правым был сервер, потому что
    // здоровье принадлежит ему.
    //
    // Минимум единица: у персонажа с 9 HP десять процентов — это ноль, то
    // есть воскрешение прямо в мёртвого.
    const hp = Math.max(1, Math.floor(st.maxHp * RESPAWN_HP_PCT / 100));
    await players.setHp(t, pid, hp);
    // Срок штрафа ложится рядом со сроками зелий: тот же вопрос «до какой
    // миллисекунды», та же колонка, и он так же переживает перезаход. Читает
    // его players.grantXp — единственное место, через которое опыт вообще
    // попадает игроку.
    const until = Date.now() + DEATH_XP_PENALTY_SEC * 1000;
    await query(t, `
      UPDATE player_progress
         SET buffs = jsonb_set(COALESCE(buffs, '{}'::jsonb), ARRAY[$2],
                               to_jsonb($3::bigint), true),
             updated_at = now()
       WHERE player_id = $1`, [pid, DEATH_XP_PENALTY_KEY, until]);
    // HP only. Room has no `spawnPoint()` — the guard around the call meant it
    // never ran, so the line read as "move them off the corpse" while doing
    // nothing. Where a respawn lands is decided one line down: sendGameStart
    // sends them to floor 1, and enterFloor only restores a stored position
    // when the stored FLOOR matches, so a death on any other floor already
    // arrives at the hub's own spawn.
    if (s.room) s.room.setPlayerHp(s.socket.id, hp);
    // Смерть обнуляет карму — до входа в город, чтобы он не включил ПК снова.
    await karma.resetOnDeath(t, s);
    const floor = await sendGameStart(t, 1);
    // Клиенту — до какой миллисекунды штраф, чтобы экран показывал остаток, а
    // не строку, которая всегда висит одинаково.
    s.socket.emit('deathPenalty', { until, pct: DEATH_XP_PENALTY_PCT });
    // Written NOW, not on the twenty-second timer. A disconnect in the seconds
    // after a death would otherwise leave the hall in the database and the
    // corpse's coordinates beside it — which is a player who logs back in
    // standing where they died, on the floor they left.
    const at = s.room && s.room.players.get(s.socket.id);
    await players.savePosition(t, pid, floor, at ? at.x : 0, at ? at.y : 0);
  };

  // ── floors ───────────────────────────────────────────────────────────────
  // `target` is a floor KEY, which is what the portal table in the client
  // holds. A refusal is its own event, because the client has a modal for it.
  // ── портал к боссу (Подземелье, Трон) ──────────────────────────────────
  // Пад у входа (dungeon.bossPortal, server/game/dungeon.js _aeCaveSpine)
  // переносит на дорогу перед площадью босса. Внутри этажа, поэтому без
  // перехода: сервер сам ставит игрока и говорит клиенту, куда.
  const BOSS_PORTAL_R = 70;
  safeOn('bossPortal', () => {
    if (!s.authed || !s.room) return;
    const bp = s.room._dungeon && s.room._dungeon.bossPortal;
    const p = s.room.players.get(s.socket.id);
    if (!bp || !p || !(p.hp > 0)) return;
    if (Math.hypot(p.x - bp.x, p.y - bp.y) > BOSS_PORTAL_R) return;
    p.x = bp.toX; p.y = bp.toY;
    p._mvAt = undefined;   // новый отсчёт бюджета движения с новой точки
    s.socket.emit('bossPortalDone', { x: p.x, y: p.y });
  });

  safeOn('enterLocation', ({ target } = {}) => s.act('enterLocation', 'locationError', async (t, pid) => {
    const want = floorIdOf(target);
    if (!Number.isFinite(want)) fail('Такой локации нет', 'bad_target');
    const isAdmin = !!floorCtxOf(s).admin;
    if (!isAdmin && s.karma > 0 && want !== s.floor) fail(`На вас карма (${s.karma}) — из локации не выйти, пока она не смоется. Убивайте монстров: каждый −1.`, 'karma');
    // Сезонная элитная фарм-зона 2 — только кнопкой в «Событиях»: сервер
    // создаёт личную копию зоны и переносит игрока сам
    // (server/handlers2/farm2season.js, forceFloor мимо этой проверки).
    if (want === floorIdOf('farmEliteSeason') && want !== s.floor) {
      s.socket.emit('enterLocationDenied', { target, reason: 'group' });
      fail('Вход — кнопкой «Войти в зону» в «Событиях»', 'group');
    }
    const prog = await players.progressOf(t, pid);
    if (resolveFloor(want, prog, floorCtxOf(s)) !== want) {
      // 'level' was the only reason this could ever give, and now it is not:
      // a timed zone refuses because it is closed, which is a different thing
      // to be told and a different thing to do about it.
      //
      // Отказ по билету — третья причина, и она обязана называться своим
      // именем. «Недостаточный уровень» игроку 40-го уровня перед сезонным
      // крылом — это не подсказка, а загадка: он пойдёт качаться, а нужно
      // было купить билет.
      //
      // Порядок разбора важен, и он такой:
      //   закрыто  — сезон кончился, и крыло закрылось вместе с ним: билет
      //              тут уже ни при чём, и звать за ним нечестно;
      //   уровень  — проверяется ПЕРВЫМ из двух оставшихся, потому что тому,
      //              кому не хватает и уровня, про билет говорить рано.
      //              Спрашивается тем же resolveFloor с заведомо выданным
      //              билетом: если и так не пускает, дело не в билете;
      //   билет    — всё остальное.
      const seasonOver = ticketOnlyFloor(want) && !seasonTicketPeriodOn();
      const closed = seasonOver || want === floorIdOf('guildWar') || want === floorIdOf('arena');
      const lowLevel = resolveFloor(want, prog, { seasonTicket: true }) !== want;
      // Трон — за наборы кодекса, а не за уровень: и причина своя, с числом.
      // Уровень проверяется первым: не дорос — причина «уровень», даже если и
      // кодекса не хватает.
      const codex = !closed && want === floorIdOf('throne') && !throneCodexOk(prog)
        && ((prog && prog.lvl) || 1) >= THRONE_ENTRY_LEVEL;
      const ticket = !closed && !codex && !lowLevel;
      const reason = closed ? 'closed' : codex ? 'codex' : ticket ? 'ticket' : 'level';
      // The client's own modal first, then a throw. `return` here left act()
      // writing an 'enterLocation' success row for a portal that refused —
      // so the log placed players on floors they were never allowed onto, and
      // a level-gate bypass and an ordinary refusal looked the same in it.
      s.socket.emit('enterLocationDenied', { target, reason,
        ...(codex ? { need: THRONE_ENTRY_CODEX, have: throneCodexDone(prog) } : {}) });
      fail(closed ? 'Локация сейчас закрыта'
        : codex ? `Нужно ${THRONE_ENTRY_CODEX} закрытых наборов кодекса`
        : ticket ? 'Нужен сезонный билет'
        : 'Недостаточный уровень', reason);
    }
    const landed = await sendGameStart(t, want);
    // Where the player ACTUALLY IS on the new floor, not where they were on
    // the old one. Writing the new floor beside the old coordinates meant the
    // next login read a position that belongs to a different map — and
    // enterFloor trusts a stored position when the floor matches, so it dropped
    // people wherever those numbers happened to land.
    const at = s.room && s.room.players.get(s.socket.id);
    await players.savePosition(t, pid, landed, at ? at.x : 0, at ? at.y : 0);
    // "Войди в Фарм-зону" completes on the transition itself. Unlike the legacy
    // goto_floor quests — which have no zone of their own and so ride on a kill
    // inside the right corridor — this one has a real event to hang off.
    const q = await progression.questOnEvent(t, pid, 'enter_zone', `_zone_${target}`, 1);
    if (q) s.socket.emit('questSync', q);
    return { куда: _floorName(target, landed), этаж: landed };
    // КУДА зашёл, а не только что зашёл. Без этого строка «enterLocation»
    // отвечала «игрок куда-то перешёл» — и на вопрос «где он был, когда
    // пропала вещь» не отвечала вовсе.
  }, r => r));

  // ── streaming repair ─────────────────────────────────────────────────────
  // The world cast is `volatile`, so a client on a bad link legitimately misses
  // packets. This is how it asks for what it lost — bounded hard, because one
  // request makes the server encode and send up to 40 full enemy records.
  safeOn('enemyResync', ({ ids } = {}) => {
    if (!s.room || !Array.isArray(ids)) return;
    s.room.resendEnemies(s.socket.id, ids.slice(0, 40));
  });

  // The other half of the repair, for the case the by-id one cannot reach: a
  // client whose decoder was never given the full record for a handle has no
  // id to ask about. It can only say "I have lost track" — and the fix is for
  // the server to forget what it believes this player holds, so the next cast
  // re-sends everything in their radius in full.
  //
  // Rate-limited on the server as well as the client, because the client's
  // limiter lives on the machine with the problem.
  safeOn('enemyResyncAll', () => {
    if (!s.room) return;
    s.room.forgetKnownEnemies(s.socket.id);
  });


  // ── the map ──────────────────────────────────────────────────────────────
  // Geometry, on request. Sent separately from gameStart and cached by the
  // client against mapVersion, because it is the largest thing a floor change
  // moves and it changes only when the world is regenerated.
  safeOn('worldMapInline', () => {
    if (s.room) s.socket.emit('worldMap', s.room.mapPayload);
  });

  // ── skill visuals ────────────────────────────────────────────────────────
  // A projectile and an area effect are DRAWINGS. They carry no damage — that
  // is decided by attack/skillAttack against the room — so the numbers here
  // are bounded to keep one client from asking every other client to render
  // something absurd, and nothing more is checked.
  const num = (v, lo, hi, d) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d;
  };
  const color = (v) => (typeof v === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(v) ? v : '#ffffff');

  safeOn('spawnProj', (data) => {
    if (!s.room || !data || typeof data !== 'object') return;
    s.room.queueProjectile(s.socket.id, {
      x: num(data.x, -1e5, 1e5, 0), y: num(data.y, -1e5, 1e5, 0),
      vx: num(data.vx, -5000, 5000, 0), vy: num(data.vy, -5000, 5000, 0),
      size: num(data.size, 1, 64, 5), life: num(data.life, 0, 10, 1.5),
      color: color(data.color),
      projType: PROJ_TYPES.has(data.projType) ? data.projType : 'ball',
    });
  });

  safeOn('spawnAoe', (data) => {
    if (!s.room || !data || typeof data !== 'object') return;
    s.room.queueAoe(s.socket.id, {
      x: num(data.x, -1e5, 1e5, 0), y: num(data.y, -1e5, 1e5, 0),
      r: num(data.r, 1, 400, 80),
      style: NC_AOE_STYLES.includes(data.style) ? data.style : 'classic',
      color: color(data.color), color2: color(data.color2 || data.color),
    });
  });

  // A crowd-control effect on a monster. The DURATION is bounded here, and the
  // room decides whether the effect applies at all — the client is saying
  // "my skill landed", not "this monster is now stunned for ten seconds".
  safeOn('skillEffect', ({ enemyId, enemyIds, type, duration } = {}) => {
    if (!s.room) return;
    const dur = num(duration, 0, 10, 0);
    const hitOne = enemyId ? s.room.applySkillEffect(s.socket.id, enemyId, type, dur) : false;
    const hitMany = Array.isArray(enemyIds)
      ? s.room.applySkillEffectMany(s.socket.id, enemyIds.slice(0, 40), type, dur) : [];
    // Nothing landed — nothing to draw, and nothing to say. Refusals are
    // ordinary here (a target walked out of range between the client deciding
    // and the packet arriving), so they are counted rather than alerted; see
    // ccRefused on /health.
    if (!hitOne && !hitMany.length) { s.room.ccRefused = (s.room.ccRefused || 0) + 1; return; }
    const me = s.room.players.get(s.socket.id);
    // Echoed as what ACTUALLY took the effect. Sending back the requested ids
    // made every other client draw a stun on monsters that were never stunned.
    if (me) s.emitNearby(me.x, me.y, 'enemyCC', {
      enemyId: hitOne ? enemyId : undefined,
      enemyIds: hitMany.length ? hitMany : undefined,
      type, duration: dur,
    });
  });

  // Stealth ending. Only ever clears the flag — a client cannot ask to BECOME
  // invisible, which is what the event name suggests and what it must never
  // do: the room hides a player from the enemy AI while `_invis` is set, so
  // the old `p._invis = !!invis` was an unauthenticated, unbounded "no monster
  // may see me" switch.
  //
  // AND NOTHING SETS IT. Worth saying here, because reading only these lines
  // has already produced one audit finding asking the server to start granting
  // stealth "the way the client already animates it". There is no such skill
  // and no such animation: `_invis` was the assassin's E, and the assassin
  // class was deleted with the rest of the old roster (commit e509cf7 —
  // "Assassin's mechanical slot ... was dropped rather than forced onto a
  // character that doesn't fit it"). The client's own invisTimer has had no
  // assignment other than zero since that day, so every `playerInvis` on the
  // wire today carries `invis: false` and nothing else ever could.
  //
  // The handler stays because the shipped bundle still emits the event, and
  // the two `_invis` reads in server/game/Room.js stay because they are the
  // correct half — dev/aggro-check.js asserts BOTH that the AI honours the
  // flag and that nothing grants it, so the day a skill does, that check fails
  // and says the grant/expiry rules (duration, break-on-damage) now have to be
  // server-owned rather than taken from a client packet.
  // Невидимка админа (server/admin-invis.js). Только TG_ADMIN_IDS — проверяет
  // сервер, клиентский флаг ничего не решает.
  safeOn('adminInvis', ({ on } = {}) => {
    if (!floorCtxOf(s).admin) return;
    const invis = adminInvis.set(s.telegramId, !!on);
    s.socket.emit('adminState', { admin: true, invis });
  });

  safeOn('playerInvis', () => {
    if (!s.room) return;
    const p = s.room.players.get(s.socket.id);
    if (p) p._invis = false;
  });

  // A party-wide shield, drawn on everyone standing with the caster.
  safeOn('faithShield', ({ duration } = {}) => {
    if (!s.room) return;
    const partyId = party.playerParty.get(s.socket.id);
    const members = partyId ? party.parties.get(partyId) : null;
    if (!members) return;
    const dur = num(duration, 0, 30, 0);
    for (const [mid] of members) {
      if (mid === s.socket.id) continue;
      if (typeof s.room.arePlayersNear === 'function'
          && !s.room.arePlayersNear(s.socket.id, mid)) continue;
      deps.io.to(mid).emit('faithShieldBuff', { duration: dur });
    }
  });

  // ── the teleport stone ───────────────────────────────────────────────────
  // Consumed when the cast STARTS, and the recall arrives as an ordinary
  // gameStart when the timer fires. Consuming up front is what stops a stone
  // being used to peek at a gate and then refunded by cancelling.
  safeOn('useTeleportStone', () => s.act('useTeleportStone', 'itemError', async (t, pid) => {
    if (s.floor === 1) fail('Вы уже в зале', 'in_hub');
    if (s.karma > 0) fail(`На вас карма (${s.karma}) — телепорт не работает, пока она не смоется`, 'karma');
    if (teleportTimer) fail('Уже произносится телепорт', 'casting');
    // A dead player must respawn, not recall. forceFloor carries the record's
    // hp across, so a stone cast from the death screen spent itself and landed
    // the player in the hub still at zero — the client kept its death overlay
    // up over a hub it had already been moved to.
    const me = s.room && s.room.players.get(s.socket.id);
    if (me && me.hp <= 0) fail('Сначала возродитесь', 'dead');
    const res = await consumables.useTeleportStone(t, pid);
    await s.pushItems(t);
    s.socket.emit('teleportCastStarted', { ms: res.castMs });

    // The player is held still for the duration by the room; this timer only
    // performs the recall. A disconnect mid-cast simply never fires it — the
    // stone is spent, which is the same outcome as cancelling.
    teleportTimer = setTimeout(() => {
      teleportTimer = null;
      if (!s.authed || !s.room) return;
      s.forceFloor(1);
    }, res.castMs);
  }));

  // ── PvP history ──────────────────────────────────────────────────────────
  safeOn('getPvpHistory', () => s.act('getPvpHistory', 'profileError', async (t, pid) => {
    // Same two schemas as the write side (see recordPvpHistory, modes.js).
    // Selecting a column that is not there throws, and this handler's error
    // channel is 'profileError' — which no client listens for — so the panel
    // was empty for two independent reasons, neither of which reached anyone.
    const { hasColumn } = require('../db');
    const outcome = await hasColumn('pvp_history', 'won');
    const cols = outcome
      ? 'kind, mode, opponent, won, reward, created_at'
      : 'kind, mode, opponent, NULL::boolean AS won, NULL::text AS reward, created_at';
    const { rows } = await query(t, `
      SELECT ${cols} FROM pvp_history
       WHERE player_id = $1 ORDER BY id DESC LIMIT 50`, [pid]);
    s.socket.emit('pvpHistoryResult', {
      history: rows.map(r => ({
        kind: r.kind, mode: r.mode, opponent: r.opponent,
        won: r.won, reward: r.reward, at: r.created_at,
      })),
    });
  }));

  safeOn('mapView', ({ open } = {}) => {
    if (!s.room) return;
    const p = s.room.players.get(s.socket.id);
    if (p) p._mapOpen = !!open;
  });
};
