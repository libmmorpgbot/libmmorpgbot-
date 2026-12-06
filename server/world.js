'use strict';
// ── The floors ──────────────────────────────────────────────────────────────
// One Room per floor, created at boot, and the rule for moving between them.
//
// The rule is where the interesting part is. A floor is STORED for a player
// (so a reconnect puts them back where they were rather than in the hub) but
// never TRUSTED: it is re-evaluated against the level they have NOW, every
// time. The world can have moved on while they were away — they may have
// rebirthed back below an arm's requirement, or a timed zone may have closed —
// and honouring a stored floor blindly is a free teleport past every gate.

const Room = require('./game/Room');
const { FLOOR_IDS, FLOOR_REGISTRY } = require('./game/floors');
const { ARM_LEVEL_REQ, FARM_ENTRY_LEVEL, FARM_HIGH_ENTRY_LEVEL, WORLD_ENTRY_LEVEL, ABYSS_ENTRY_LEVEL, FARM2_SEASON_ENTRY_LEVEL, DUNGEON_ENTRY_LEVEL, THRONE_ENTRY_LEVEL, THRONE_ENTRY_CODEX, codexTotalBonus, seasonActive, seasonTicketPeriodOn } = require('../shared/definitions');

const floorRooms = new Map();

// The generic level gate: every arm's own requirement, plus each simple
// "just a level, no window or queue" zone folded in beside them, so a new one
// needs no dedicated branch below.
const ZONE_LEVEL_REQ = {
  ...ARM_LEVEL_REQ,
  farmZone: FARM_ENTRY_LEVEL,
  farmHigh: FARM_HIGH_ENTRY_LEVEL,
  openWorld: WORLD_ENTRY_LEVEL,
  abyss: ABYSS_ENTRY_LEVEL,
  // Трон LIBERTY🗽 — вместо коридора 60 уровня, Мира и Бездны.
  throne: THRONE_ENTRY_LEVEL,
  farmEliteSeason: FARM2_SEASON_ENTRY_LEVEL,
  // Сезонное крыло — та же зона 20+, только за билетом; уровень с неё никто
  // не снимал, билет добавлен СВЕРХУ (TICKET_ONLY ниже), а не вместо.
  farmSeason: FARM_ENTRY_LEVEL,
  farmHighSeason: FARM_HIGH_ENTRY_LEVEL,
  // Подземелье — тот же гейт, что у Фарм зоны 2 (её лут-таблицу и повторяет),
  // на входном этаже (зал телепортов); каждая из 7 классовых зон за ним
  // гейтится по классу (DUNGEON_CLASS_ZONE below), не по уровню повторно.
  dungeon: DUNGEON_ENTRY_LEVEL,
  dungeonLev: DUNGEON_ENTRY_LEVEL, dungeonDeathknight: DUNGEON_ENTRY_LEVEL,
  dungeonRanger: DUNGEON_ENTRY_LEVEL, dungeonMage: DUNGEON_ENTRY_LEVEL,
  dungeonWarlock: DUNGEON_ENTRY_LEVEL, dungeonRunefighter: DUNGEON_ENTRY_LEVEL,
  dungeonAssassin: DUNGEON_ENTRY_LEVEL,
};

// Which class may stand on which Подземелье zone floor — resolveFloor below
// refuses anyone else onto it, the same way TICKET_ONLY refuses a floor
// without a ticket: validated once, at the door, not continuously in the
// tick loop the way the old Башня's own corridor gates were (Room.js has no
// class-gate check left at all now — there is nothing left for it to guard,
// since only this class's own players are ever routed onto this floor).
const DUNGEON_CLASS_ZONE = {
  [FLOOR_IDS.dungeonLev]: 'lev',
  [FLOOR_IDS.dungeonDeathknight]: 'deathknight',
  [FLOOR_IDS.dungeonRanger]: 'ranger',
  [FLOOR_IDS.dungeonMage]: 'mage',
  [FLOOR_IDS.dungeonWarlock]: 'warlock',
  [FLOOR_IDS.dungeonRunefighter]: 'runefighter',
  [FLOOR_IDS.dungeonAssassin]: 'assassin',
};

// ── этажи за сезонным билетом ───────────────────────────────────────────────
// Уровень — это то, что игрок набирает сам, и он лежит в player_progress, куда
// resolveFloor и смотрит. Билет — покупка за GRAM, он живёт в другой таблице и
// приходит сюда третьим аргументом: у сессии он уже прочитан
// (Session.refreshVip), а изобретать здесь второй запрос к базе на каждый
// переход между этажами значит платить за него на каждом шаге игрока.
//
// Отсутствие ctx — это ОТКАЗ, а не «пропустить проверку». Вызывающий, который
// забыл передать билет, получит хаб, а не бесплатный вход в оплаченное крыло:
// из двух способов ошибиться этот дешевле.
const TICKET_ONLY = new Set([FLOOR_IDS.farmSeason, FLOOR_IDS.farmHighSeason, FLOOR_IDS.farmEliteSeason]);

const FLOOR_KEY = Object.fromEntries(Object.entries(FLOOR_IDS).map(([k, v]) => [v, k]));

// Floors a player can simply STAND on. The instanced and scheduled ones are
// deliberately absent: an arena, a race or a Fear run treats a disconnect as
// elimination, so returning someone to an event they are no longer in would be
// worse than the hub.
const STANDABLE = new Set([
  FLOOR_IDS.hub, FLOOR_IDS.left, FLOOR_IDS.top, FLOOR_IDS.bottom,
  FLOOR_IDS.farmZone, FLOOR_IDS.farmHigh, FLOOR_IDS.farmSeason, FLOOR_IDS.farmHighSeason, FLOOR_IDS.guildWar, FLOOR_IDS.arena,
  // farmEliteSeason здесь нет: у каждого своя копия (handlers2/farm2season.js),
  // и после перезахода игрок появляется в городе, а не в общей копии этажа.
  // Коридор 60 уровня, Мир и Бездна убраны — их заменил Трон: игрок,
  // вышедший там, появляется в городе.
  FLOOR_IDS.throne,
  FLOOR_IDS.dungeon, FLOOR_IDS.dungeonLev, FLOOR_IDS.dungeonDeathknight, FLOOR_IDS.dungeonRanger,
  FLOOR_IDS.dungeonMage, FLOOR_IDS.dungeonWarlock, FLOOR_IDS.dungeonRunefighter, FLOOR_IDS.dungeonAssassin,
]);

// bossStates: { [floorId]: { [arm]: respawnAtMs } }, read out of boss_state
// (server/db/repos/bossstate.js). It used to be `{}` for every floor and the
// callback used to be a no-op, so every restart handed every arm boss back at
// full health no matter when it had last been killed — while the table meant to
// prevent exactly that sat there, correct and empty, since migration 002.
//
// The floor is bound HERE rather than asked for later: Room calls
// onBossDeath(arm, respawnAt) with no idea which floor it belongs to, and the
// one place that knows is the loop creating it.
function initFloors(io, onBossDeath = () => {}, bossStates = {}) {
  for (const f of FLOOR_REGISTRY) {
    try {
      floorRooms.set(f.id, new Room(f.id, io, bossStates[f.id] || {},
        (arm, respawnAt) => onBossDeath(f.id, arm, respawnAt)));
    } catch (err) {
      // A floor that cannot generate is a hard failure: the world is built from
      // a fixed seed, so this is a code problem, not a transient one, and
      // starting without it would mean players falling through a hole.
      console.error(`[world] floor ${f.key} failed to generate:`, err.message);
      throw err;
    }
  }
  return floorRooms.size;
}

// Is this floor open to this player, right now? Returns the floor they may
// actually be on — which is the hub whenever the answer is no.
// The client names a floor by KEY — 'hub', 'farmZone', 'arena' — because that
// is what its portal table holds. Accepting the number too costs one line and
// keeps every internal caller (respawn, the guild-war deploy, the ETL) able to
// say what it means.
function floorIdOf(target) {
  if (typeof target === 'string' && FLOOR_IDS[target] != null) return FLOOR_IDS[target];
  const n = Number(target);
  return Number.isFinite(n) ? n : NaN;
}

// ── the timed zones ─────────────────────────────────────────────────────────
// Two floors are only standable while their event is running, and neither was
// checked anywhere. resolveFloor tested STANDABLE and the LEVEL requirement and
// nothing else — so:
//
//   * a player could walk into the Guild War castle at any hour of any day
//   * and one who logged out inside it was put straight back there on login,
//     because sendGameStart restores progress.floor through this same function
//
// "Война гильдий не активна, но я заспавнился там, потому что вышел там." The
// same hole let anyone sit in the world-boss arena waiting for a summon, alone.
//
// The mode runtime is required lazily: world.js is loaded before modes.js
// exists, and this is only ever called with a live server behind it.
function _timedZoneOpen(f) {
  let modes;
  try { modes = require('./modes').modes; } catch (_err) { return true; }
  if (!modes) return true;
  if (f === FLOOR_IDS.guildWar) {
    // Ownership is permanent and pays income around the clock; only ACCESS
    // follows the window, which is the same rule _gwCloseWindow enforces on
    // the people already inside.
    return !!(modes._gw && modes._gw.phase === 'live');
  }
  if (f === FLOOR_IDS.arena) {
    // Up while the boss lives and while its loot is still on the floor, so
    // nobody who was fighting is locked out of collecting a drop.
    return typeof modes._arenaOpen === 'function' ? !!modes._arenaOpen() : true;
  }
  return true;
}

// `ctx.seasonTicket` — держит ли игрок сезонный билет. Проверяется ровно так
// же, как его бонусы к дропу и опыту (`s.seasonTicket && seasonActive()`,
// server/handlers2/world.js): крыло — часть сезона и закрывается вместе с ним.
function resolveFloor(floorId, progress, ctx = {}) {
  const f = floorIdOf(floorId);
  if (!Number.isFinite(f) || !STANDABLE.has(f)) return FLOOR_IDS.hub;
  if (f === FLOOR_IDS.hub) return FLOOR_IDS.hub;
  // Админ (TG_ADMIN_IDS) — во все локации без условий: ни уровня, ни
  // кодекса, ни билета, ни расписания.
  if (ctx.admin) return DUNGEON_CLASS_ZONE[f] ? FLOOR_IDS.dungeon : f;
  const need = ZONE_LEVEL_REQ[FLOOR_KEY[f]] || 0;
  if ((progress && progress.lvl ? progress.lvl : 1) < need) return FLOOR_IDS.hub;
  if (f === FLOOR_IDS.throne && !throneCodexOk(progress)) return FLOOR_IDS.hub;
  if (TICKET_ONLY.has(f) && !(ctx.seasonTicket && seasonTicketPeriodOn())) return FLOOR_IDS.hub;
  // Классовых зон Подземелья больше нет — оно одна общая локация
  // (generateDungeonHub). Стоявших в старой зоне вход ставит в общую.
  if (DUNGEON_CLASS_ZONE[f]) return resolveFloor(FLOOR_IDS.dungeon, progress, ctx);
  if (!_timedZoneOpen(f)) return FLOOR_IDS.hub;
  return f;
}

// Трон LIBERTY🗽 — за закрытые наборы кодекса, а не за уровень.
function throneCodexDone(progress) {
  try { return codexTotalBonus((progress && progress.codex) || {}).completed || 0; } catch (_) { return 0; }
}
function throneCodexOk(progress) { return throneCodexDone(progress) >= THRONE_ENTRY_CODEX; }

// Что resolveFloor должен знать про ЭТОГО игрока сверх его уровня. Одно место
// на всех вызывающих: и переход по паду, и восстановление этажа при входе
// собирают контекст одинаково, иначе крыло закрывалось бы по одному правилу, а
// открывалось по другому.
function floorCtxOf(session) {
  return { seasonTicket: !!(session && session.seasonTicket),
    admin: !!(session && session.telegramId && require('./tg-ops').isAdmin(session.telegramId)) };
}

// Нужен ли на этот этаж сезонный билет. Спрашивает обработчик перехода — не
// чтобы решить, пускать ли (это дело resolveFloor), а чтобы НАЗВАТЬ причину
// отказа: «нужен сезонный билет» и «недостаточный уровень» — разные вещи и
// разные действия игрока. Список один и тот же, здесь.
function ticketOnlyFloor(floorId) { return TICKET_ONLY.has(floorIdOf(floorId)); }

// Moves a session onto a floor: out of the old Room, into the new one, with
// the level gate applied. Returns the floor they LANDED on, which the caller
// compares against what was asked for to tell "you moved" from "you were
// refused and are still in the hub".
// `force` skips the level gate, and only the SERVER may pass it: a mode
// deploying its entrants into the arena, a run ending and sending everyone
// home, the guild-war window opening. A player request never reaches this with
// force set — enterLocation checks resolveFloor itself and refuses.
function enterFloor(session, wantedFloor, progress, { force = false } = {}) {
  const target = force ? floorIdOf(wantedFloor) : resolveFloor(wantedFloor, progress, floorCtxOf(session));
  const room = floorRooms.get(target);
  if (!room) return session.floor;

  // ── что игрок уносит с собой через дверь ─────────────────────────────────
  // Окна навыков — вампиризм, «Бабочки», ускорение, боевой баф. Они живут в
  // ЗАПИСИ ИГРОКА, а запись у каждого этажа своя, и переход это removePlayer +
  // addPlayer: новая запись создаётся с чистыми полями. Снимаются со старой до
  // того, как её выбросят, и надеваются на новую ниже.
  //
  // (Здоровье переносит вызывающий — sendGameStart, handlers2/world.js: там
  // оно ставится ПОСЛЕ статов, а здесь maxHp ещё классовый базовый.)
  let carryWindows = null;
  let carryPet = null;
  if (session.room && session.room !== room) {
    if (typeof session.room.skillWindowsOf === 'function') {
      carryWindows = session.room.skillWindowsOf(session.socket.id);
    }
    // Питомец едет вместе с окнами: пока новая запись без него, тик питомца
    // обнулял его таймер, и следующий баф откладывался на полный период.
    const _old = session.room.players && session.room.players.get(session.socket.id);
    carryPet = (_old && _old.petId) || null;
    // Same rule as forceFloor's: walking off an instanced floor ends the run
    // that was happening on it. Without this a player who left Страх by any
    // route other than dying kept a run record that silently refused every
    // later entry — to Страх and to every other instanced mode.
    if (typeof session._leaveInstance === 'function') session._leaveInstance(session.floor);
    session.room.removePlayer(session.socket.id);
    session.socket.leave(`floor_${session.floor}`);
  }

  if (session.room !== room) {
    // The clan comes off the SESSION, not off `progress`. player_progress has
    // no clan columns — a clan is a row in clan_members — so these three
    // arguments were undefined on every entry since the rewrite, and the tag
    // over a player's head was null for everyone. Two people in two clans
    // standing beside each other saw nothing over either head.
    const clan = session.clan || null;
    const _added = room.addPlayer(
      session.socket.id, session.username,
      clan && clan.name, clan && clan.icon,
      (clan && clan.atkBonus) || 0, session.telegramId,
      clan && clan.clanId,
    );
    // A reconnect (new socket id, same telegramId) that replaced a stale
    // entry: Room.addPlayer's own raceCarry (server/game/Room.js) already
    // moved a mid-race entry's lane/position/hp onto this new record — but
    // race10.js separately keys its OWN bookkeeping by socket id too, both
    // mid-race (_race10.alive/names/dmg) and while still just registered
    // and waiting (_race10.queue). _race10Rekey moves whichever of those
    // (if any) the stale socket id was in; it's a safe no-op otherwise, so
    // this doesn't need to know which case applies. Without it: a mid-race
    // reconnect would stand in the right corridor but dying again, or
    // hitting the boss, would silently not count — «жалуются... пустая без
    // монстров» is only the placement half of that bug; a reconnect during
    // the registration window would drop the registration outright unless
    // noticed and redone — «жалуются... не забирает на событие».
    if (_added && _added.staleSocketId) {
      const m = require('./modes').modes;
      if (m && typeof m._race10Rekey === 'function') m._race10Rekey(_added.staleSocketId, session.socket.id);
      // То же самое для арены 3х3, у которой этого не было вовсе: её очередь и
      // состав боя тоже ключуются по socket id, а _reclaimQueues/_rekeyQueue,
      // на которые ссылаются шапки обоих файлов, не пережили распил index.js.
      // Без этого реконнект в окно регистрации терял запись молча, а мёртвый
      // socketId висел в очереди и завышал счётчик до ближайшего _a3TryStart.
      if (m && typeof m._a3Rekey === 'function') m._a3Rekey(_added.staleSocketId, session.socket.id);
      // И для турнира: регистрация, место в сетке и идущий матч ключуются по
      // socket id. Основной путь — _trResumeOnLogin (handlers2/world.js), он
      // находит старый id по telegramId; это страховка на тот же случай.
      if (m && typeof m._trRekey === 'function') m._trRekey(_added.staleSocketId, session.socket.id);
    }
    // The CLASS, without which the room has a player record with no `type`:
    // no sprite for anyone else to draw, no class multipliers in combat, and
    // the event modes refusing entry with "Выберите персонажа" to someone who
    // chose one months ago. addPlayer alone does not set it, and nothing was
    // calling this.
    //
    // No savedStats argument, deliberately: that path recomputes combat power
    // from a client blob. The numbers arrive immediately afterwards from
    // pushStats, which computed them here.
    if (progress && progress.charClass) {
      room.setPlayerChar(session.socket.id, progress.charClass);
    }
    session.socket.join(`floor_${target}`);
    session.room = room;
    session.floor = target;
    // Окна навыков — сразу, вместе с классом: до первого тика новой комнаты,
    // чтобы вампиризм не потерял ни одного удара на пороге.
    if (carryPet && typeof room.setPlayerPet === 'function') {
      room.setPlayerPet(session.socket.id, carryPet);
      // Остальные на этаже видят питомца по 'playerPet'; syncPet его больше не
      // пришлёт — для него питомец уже на месте.
      session.socket.to(`floor_${target}`).emit('playerPet', { id: session.socket.id, petId: carryPet });
    }
    if (carryWindows) room.restoreSkillWindows(session.socket.id, carryWindows);
  }

  // Where to stand. A stored position is used when it is on this floor AND
  // walkable — the second half matters because a position saved before the
  // walkability guard existed may be inside geometry, and restoring it would
  // put the player straight back into the bug the guard was added to fix.
  const p = room.players.get(session.socket.id);
  if (p) {
    // ── куда встаёт вошедший, решает ЭТАЖ ────────────────────────────────
    // Здесь стоял _dungeon.spawn напрямую, и он затирал то, что addPlayer
    // выбрал десятью строками выше: в замке гильдий это одна и та же плитка на
    // каждый вход — одна из трёх с половиной тысяч проходимых. Случайность
    // существовала и умирала, не дожив до игрока.
    const entry = room.spawnPointFor();
    const wantX = progress && progress.x, wantY = progress && progress.y;
    // На этаже со случайным входом хранёная позиция не восстанавливается:
    // «вышел у замка → зашёл у замка» обошло бы всю случайность одним
    // движением.
    const useStored = !room.randomEntry &&
      target === (progress && progress.floor) &&
      Number.isFinite(wantX) && Number.isFinite(wantY);
    const at = useStored ? room._nearestWalkable(wantX, wantY) : null;
    const spawn = at || room._nearestWalkable(entry.x, entry.y) || entry;
    p.x = spawn.x; p.y = spawn.y;
    // Отсюда и отсчитывается предохранитель: всё, что клиент пришлёт в
    // ближайшие секунды далеко от этой точки, — это его прежний этаж.
    if (typeof room._markPlaced === 'function') room._markPlaced(p);
  }
  return target;
}

function roomOf(floorId) { return floorRooms.get(Number(floorId)) || null; }

function stopAll() {
  for (const r of floorRooms.values()) {
    try { r._stopLoop(); } catch { /* already stopped */ }
  }
}

// What /health reports. Rooms with nobody in them tick out immediately (see
// the players.size check at the top of _tick), so an idle floor costs nothing
// and reporting it as "0 players, 0ms" is the truth rather than noise.
function statsSnapshot() {
  const out = [];
  for (const r of floorRooms.values()) {
    try { out.push(r.stats()); } catch { /* a floor that cannot report is not fatal */ }
  }
  return out;
}

module.exports = {
  initFloors, enterFloor, resolveFloor, floorCtxOf, ticketOnlyFloor, throneCodexDone, throneCodexOk, floorIdOf, roomOf, stopAll, statsSnapshot,
  floorRooms, FLOOR_IDS, STANDABLE, TICKET_ONLY,
};
