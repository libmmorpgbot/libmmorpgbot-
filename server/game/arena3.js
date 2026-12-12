'use strict';
// ── Арена Хаоса: каждый сам за себя ─────────────────────────────────────────
// Сменила арену 3х3 (решение владельца). Раз в день: регистрация 15:00–15:05
// МСК, потом один бой на 5 минут. Этаж тот же (pvpArena) — поэтому
// и внутренние имена прежние: _a3*, события arena3*, файл arena3.js. Снаружи
// на это смотрят server/modes.js (_pvpFrozen/_pvpEliminate, удержание при
// разрыве), handlers2/modes.js (запись, подбор бонусов, кто кого может бить),
// handlers2/world.js (возврат после реконнекта) и соседние режимы (проверка
// «уже в арене» через _a3.queue/_a3.teams).
//
// Как идёт матч:
//   запись 15:00–15:05 МСК → закрылась, записалось не меньше
//   CHAOS_MIN_PLAYERS → все записавшиеся, до CHAOS_MAX_PLAYERS, в лабиринт
//   (generatePvpArena, server/game/dungeon.js), каждый в свой зал →
//   CHAOS_FREEZE_MS стоят → CHAOS_ROUND_MS бой.
//   Убийство — +1 очко убийце и строка в ленте убийств у всех участников.
//   Убитый через CHAOS_RESPAWN_MS встаёт в самом дальнем от соперников зале и
//   CHAOS_SPAWN_PROTECT_MS неуязвим (Room._pvpHurt), пока сам не ударит.
//   Каждую минуту на полу появляются бонусы (CHAOS_BONUSES).
//   Конец — места по убийствам (потом меньше смертей, потом кто раньше
//   набрал), награды по местам (socket.data._a3GrantPlace, mode-rewards.js).
//
// Равные условия: на время боя у каждого статы его класса на одном уровне с
// БМ ровно CHAOS_EQUAL_BM (chaosEqualStats, shared/definitions.js) — их ставит
// Room.setChaosStats и держит лок, пока игрок на этаже.
const {
  ARENA3_DAYS_MSK, ARENA3_HOURS_MSK, ARENA3_WINDOW_MS,
  EVENT_NOTIFY_BEFORE_MS, nextEventStartAt, SKILL_MAX_LEVEL,
  CHAOS_MIN_PLAYERS, CHAOS_MAX_PLAYERS, CHAOS_FREEZE_MS, CHAOS_ROUND_MS,
  CHAOS_RESPAWN_MS, CHAOS_SPAWN_PROTECT_MS,
  CHAOS_BONUS_EVERY_MS, CHAOS_BONUS_PER_WAVE, CHAOS_BONUS_MAX, CHAOS_BONUS_PICK_R, CHAOS_BONUSES, CHAOS_BONUS_TYPES,
  CHAOS_EQUAL_LEVEL, chaosEqualStats, CHAOS_PLACE_CHESTS, CHAOS_PART_NEXUM,
} = require('../../shared/definitions');
const { FLOOR_IDS } = require('../game/floors');

// «Болванка» класса для равных условий: уровень CHAOS_EQUAL_LEVEL, все навыки
// на максимуме во второй профессии, ни снаряжения, ни улучшений, ни пассивок,
// ни кодекса, ни клана, ни зелий. stats.compute — чистая функция, базы не
// трогает (тот же приём, что у «Опробовать персонажа», handlers2/trial.js).
const _eqCache = new Map();
function chaosStatsFor(type) {
  if (_eqCache.has(type)) return _eqCache.get(type);
  const stats = require('../db/repos/stats');
  const keys = ['Q', 'W', 'E', 'R'];
  const row = {
    char_class: type, lvl: CHAOS_EQUAL_LEVEL, xp: 0, hp: 999999, codex: {}, buffs: {},
    upg_atk: 0, upg_def: 0, upg_hp: 0, upg_atk_speed: 0,
    upg_crit_chance: 0, upg_crit_power: 0, upg_hp_regen: 0,
    upg_cp: 0, upg_xp: 0, upg_drop: 0,
    equipped: [], passives: {},
    skill_levels: Object.fromEntries(keys.map(k => [k, SKILL_MAX_LEVEL])),
    adv_learned: Object.fromEntries(keys.map(k => [k, true])),
    adv_active: Object.fromEntries(keys.map(k => [k, true])),
    clan_level: 0,
  };
  const st = chaosEqualStats(stats.compute(row));
  // Ни заимствованного навыка руны, ни навыка скина — пятый и шестой слот у
  // всех пусты.
  st.foreignSkill = null;
  st.skinSkill = null;
  _eqCache.set(type, st);
  return st;
}

module.exports = function createArena3(deps) {
  const {
    io, getRoom, logPlayer, _recordPvpHistory, _returnToHub, _findPlayerAnyFloor, _socketTid,
    notifyEventSoon, broadcastLeadMs, notifyEventStarted, safeTimeout,
    DAILY_DUNGEON_ATTEMPTS, _arena3AttemptsLeft, _lockArena3Daily,
  } = deps;

  // Прежние имена — их читают снаружи (handlers2/modes.js, routes/admin2.js).
  const ARENA3_NEEDED    = CHAOS_MIN_PLAYERS;
  const ARENA3_MIN_LEVEL = 15;
  const ARENA3_FREEZE_MS = CHAOS_FREEZE_MS;
  const ARENA3_ROUND_MS  = CHAOS_ROUND_MS;
  const ARENA3_REWARD    = CHAOS_PART_NEXUM;

  const _a3 = {
    phase: 'idle',       // 'idle' → 'reg' (регистрация 15:00–15:05 МСК) → 'idle'
    queue: new Map(),    // socketId -> { name, lvl, tid }
    live: false,
    starting: false,     // async-деплой в процессе — второй не начинается
    // Участники идущего матча. teams — «кто в бою» (значение 'FFA'): по нему
    // соседние режимы и handlers2 проверяют «уже в арене», поэтому имя прежнее.
    teams: new Map(),
    alive: new Map(),    // socketId -> { name } — на арене сейчас (мёртвый, ждущий возрождения, тоже)
    names: new Map(),    // socketId -> name — для итога и ленты убийств
    score: new Map(),    // socketId -> { name, kills, deaths, lastKillAt, left }
    bonuses: new Map(),  // id -> { id, type, x, y }
    bonusSeq: 0,
    gatherAt: 0,         // когда кончится сбор (0 — сбора нет)
    fightAt: 0,
    roundEndAt: 0,
    respawn: new Map(),  // socketId -> timer
    gatherTimer: null, freezeTimer: null, roundTimer: null, bonusTimer: null,
    openTimer: null, closeTimer: null, notifyTimer: null,
  };

  function _a3NextOpenAt(from = Date.now()) {
    return nextEventStartAt(ARENA3_DAYS_MSK, ARENA3_HOURS_MSK, from);
  }

  function _a3PublicState() {
    return {
      mode: 'chaos',
      phase:   _a3.phase,
      nextAt:  _a3NextOpenAt(),
      queued: _a3.queue.size,
      needed: ARENA3_NEEDED,
      max: CHAOS_MAX_PLAYERS,
      gatherAt: _a3.gatherAt,
      live: _a3.live,
      liveCount: _a3.teams.size,
      roundEndAt: _a3.live ? _a3.roundEndAt : 0,
      minLevel: ARENA3_MIN_LEVEL,
      reward: ARENA3_REWARD,
      chests: CHAOS_PLACE_CHESTS,
      roundMs: CHAOS_ROUND_MS,
      maxAttempts: DAILY_DUNGEON_ATTEMPTS,
    };
  }

  // Всем — счётчик записавшихся меняется от чужих действий (см. прежний
  // комментарий об «счётчик записанных неправильно считается»). Флаг
  // registered — только тем, для кого он правда.
  function _a3Broadcast() {
    const st = _a3PublicState();
    io.emit('arena3State', st);
    _a3.queue.forEach((_, sid) => io.to(sid).emit('arena3State', { ...st, registered: true }));
  }

  // Всем участникам идущего матча.
  function _a3Emit(ev, payload) {
    _a3.teams.forEach((_, sid) => io.to(sid).emit(ev, payload));
  }

  function _a3Schedule() {
    clearTimeout(_a3.openTimer);
    clearTimeout(_a3.notifyTimer);
    _a3.phase = 'idle';
    const openAt = _a3NextOpenAt();
    _a3.openTimer = safeTimeout('a3Open', () => _a3OpenWindow(openAt), Math.max(0, openAt - Date.now()));
    // Предупреждение раньше на длительность самой рассылки (см. историю файла).
    const warnIn = openAt - EVENT_NOTIFY_BEFORE_MS - broadcastLeadMs() - Date.now();
    if (warnIn > 0) _a3.notifyTimer = safeTimeout('a3Notify', () => notifyEventSoon('a3', openAt), warnIn);
  }

  function _a3OpenWindow(openAt) {
    _a3.phase = 'reg';
    notifyEventStarted('a3', openAt);
    clearTimeout(_a3.closeTimer);
    _a3.closeTimer = safeTimeout('a3Close', _a3CloseWindow, ARENA3_WINDOW_MS);
    // gatherAt — когда закроется регистрация и начнётся бой (отсчёт в панели).
    _a3.gatherAt = Date.now() + ARENA3_WINDOW_MS;
    _a3Broadcast();
  }

  // 15:05 МСК: регистрация закрыта — один бой со всеми записавшимися. Не
  // набралось CHAOS_MIN_PLAYERS — события сегодня нет. Кто не попал в бой
  // (больше CHAOS_MAX_PLAYERS, ушёл со связи), снимается с записи.
  function _a3CloseWindow() {
    _a3.phase = 'idle';
    _a3CancelGather();
    const ready = _a3Ready();
    const leftovers = (msg) => {
      [..._a3.queue.keys()].forEach(sid => {
        io.to(sid).emit('arena3Registered', { registered: false });
        io.to(sid).emit('arena3Error', { msg });
      });
      _a3.queue.clear();
      _a3Schedule();
      _a3Broadcast();
    };
    if (_a3.live || ready.length < ARENA3_NEEDED) {
      leftovers(`Не набралось ${ARENA3_NEEDED} игроков — Арена Хаоса завтра в 15:00`);
      return;
    }
    _a3Launch()
      .catch(err => console.error('_a3Launch:', err))
      .finally(() => leftovers('Мест на арене не хватило — до встречи завтра в 15:00'));
  }

  // Заморозка перед боем — ни бить, ни получать (modes._pvpFrozen).
  function _a3Frozen(socketId) {
    return _a3.live && Date.now() < _a3.fightAt && _a3.teams.has(socketId);
  }
  // Каждый сам за себя: союзников нет, а соперник — любой другой участник,
  // даже из своей группы или клана.
  function _a3Allies() { return false; }
  function _a3Enemies(a, b) {
    return _a3.live && a !== b && _a3.teams.has(a) && _a3.teams.has(b);
  }

  function _a3TryStartSafe() { _a3TryStart().catch(err => console.error('_a3TryStart:', err)); }

  function _a3CancelGather() {
    clearTimeout(_a3.gatherTimer);
    _a3.gatherTimer = null;
    _a3.gatherAt = 0;
  }

  // Кто из очереди ещё на связи и стоит в мире. Остальные выбывают из
  // очереди сразу — иначе счётчик врал бы (см. историю файла).
  function _a3Ready() {
    const ready = [..._a3.queue.keys()].filter(sid =>
      io.sockets.sockets.get(sid) && _findPlayerAnyFloor(sid));
    const pruned = [..._a3.queue.keys()].filter(sid => !ready.includes(sid));
    pruned.forEach(sid => _a3.queue.delete(sid));
    if (pruned.length) _a3Broadcast();
    return ready;
  }

  // Бой один в день и стартует только по закрытию регистрации
  // (_a3CloseWindow). Запись и прочие места, что зовут это, ничего не
  // запускают — функция оставлена ради прежних вызовов.
  async function _a3TryStart() {}

  async function _a3Launch() {
    if (_a3.live || _a3.starting) return;
    const room = getRoom(FLOOR_IDS.pvpArena);
    if (!room) return;
    const ready = _a3Ready();
    if (ready.length < ARENA3_NEEDED) { _a3Broadcast(); return; }
    _a3.starting = true;
    try {
      await _a3Deploy(ready, room);
    } catch (err) {
      // _a3.live встаёт посреди деплоя — без отката режим не запустился бы
      // больше никогда, до перезапуска (см. историю файла).
      console.error('_a3Deploy:', err);
      if (!_a3.teams.size) _a3Rollback();
    } finally {
      _a3.starting = false;
    }
  }

  // Снимает признаки идущего боя и все его часы.
  function _a3Rollback() {
    _a3.live = false;
    _a3.fightAt = 0;
    _a3.roundEndAt = 0;
    clearTimeout(_a3.freezeTimer);
    clearTimeout(_a3.roundTimer);
    clearInterval(_a3.bonusTimer);
    _a3.bonusTimer = null;
    for (const t of _a3.respawn.values()) clearTimeout(t);
    _a3.respawn.clear();
    _a3.bonuses.clear();
  }

  function _a3Roster() {
    return [..._a3.names.entries()].map(([id, name]) => ({ id, name }));
  }

  // Таблица мест: убийства ↓, смерти ↑, кто раньше набрал ↑.
  function _a3Ranking() {
    return [..._a3.score.entries()]
      .map(([id, r]) => ({ id, ...r }))
      .sort((a, b) => (b.kills - a.kills) || (a.deaths - b.deaths) || ((a.lastKillAt || Infinity) - (b.lastKillAt || Infinity)));
  }
  function _a3ScorePayload() {
    return { table: _a3Ranking().filter(r => !r.left).map(r => ({ id: r.id, name: r.name, kills: r.kills, deaths: r.deaths })) };
  }
  function _a3PushScore() { _a3Emit('arena3Score', _a3ScorePayload()); }

  async function _a3Deploy(ready, room) {
    const picked = ready.slice(0, CHAOS_MAX_PLAYERS);

    // Попытки — заново по базе прямо перед стартом (см. историю файла).
    const spent = await Promise.all(picked.map(sid => _arena3AttemptsLeft(sid)));
    const outOfAttempts = picked.filter((sid, i) => spent[i] <= 0);
    outOfAttempts.forEach(sid => {
      _a3.queue.delete(sid);
      io.to(sid).emit('arena3Error', { msg: 'Попытка на арену сегодня уже потрачена' });
      io.to(sid).emit('arena3Registered', { registered: false });
    });
    if (outOfAttempts.length) {
      const ok = new Set(picked.filter((sid, i) => spent[i] > 0));
      picked.splice(0, picked.length, ...[...ok]);
      if (picked.length < 2) { _a3Broadcast(); return; }
    }

    _a3.live = true;
    _a3.teams.clear(); _a3.alive.clear(); _a3.names.clear(); _a3.score.clear(); _a3.bonuses.clear();
    _a3.fightAt = Date.now() + CHAOS_FREEZE_MS;
    _a3.roundEndAt = _a3.fightAt + CHAOS_ROUND_MS;

    // Каждого — сразу в его зал, а не в середину карты: иначе gameStart (по
    // дефолтному спавну) и arena3Started спорили бы о том, где он стоит
    // (см. историю файла — «оба отряда в середине»).
    const spots = room.pvpArenaSlots().teamA;
    const joined = [];
    picked.forEach(sid => {
      const pos = spots.length ? spots[joined.length % spots.length] : undefined;
      if (io.sockets.sockets.get(sid)?.data?._forceEnterLocation?.('pvpArena', { pos })) joined.push(sid);
    });
    const placed = room.pvpArenaDeploy(joined);

    // Попытка списывается до старта, и ответ читается (см. историю файла).
    const charged = await Promise.all(placed.map(p => _lockArena3Daily(p.socketId)));
    const paid = placed.filter((_, i) => charged[i]);
    placed.filter((_, i) => !charged[i]).forEach(({ socketId }) => {
      _a3.queue.delete(socketId);
      _returnToHub(socketId);
      io.to(socketId).emit('arena3Registered', { registered: false });
      io.to(socketId).emit('arena3Error', { msg: 'Не удалось списать попытку — бой не начат' });
    });

    // Драться одному не с кем — всех обратно, ждём дальше.
    if (paid.length < 2) {
      paid.forEach(({ socketId }) => _returnToHub(socketId));
      _a3Rollback();
      _a3Broadcast();
      setImmediate(_a3TryStartSafe);
      return;
    }

    paid.forEach(({ socketId }) => {
      const name = _a3.queue.get(socketId)?.name || '?';
      _a3.teams.set(socketId, 'FFA');
      _a3.alive.set(socketId, { name });
      _a3.names.set(socketId, name);
      _a3.score.set(socketId, { name, kills: 0, deaths: 0, lastKillAt: 0, left: false });
      _a3.queue.delete(socketId);
    });
    const roster = _a3Roster();
    paid.forEach(({ socketId }) => {
      const me = _a3EqualizeIn(room, socketId);
      io.to(socketId).emit('arena3Started', {
        mode: 'chaos', x: me.x, y: me.y, hp: me.hp, maxHp: me.maxHp, eq: me.eq,
        fightAt: _a3.fightAt, roundEndAt: _a3.roundEndAt, roster,
        bonuses: [], score: _a3ScorePayload(),
      });
      logPlayer(_socketTid(socketId), _a3.names.get(socketId), 'arena3_start', { mode: 'chaos', players: paid.length });
    });

    clearTimeout(_a3.freezeTimer);
    _a3.freezeTimer = safeTimeout('a3Freeze', () => {
      if (!_a3.live) return;
      _a3Emit('arena3Fight', { roundEndAt: _a3.roundEndAt });
      _a3SpawnBonuses();
      clearInterval(_a3.bonusTimer);
      _a3.bonusTimer = setInterval(() => { if (_a3.live) _a3SpawnBonuses(); }, CHAOS_BONUS_EVERY_MS);
      if (_a3.bonusTimer.unref) _a3.bonusTimer.unref();
    }, CHAOS_FREEZE_MS);

    clearTimeout(_a3.roundTimer);
    _a3.roundTimer = safeTimeout('a3Round', () => {
      _a3Finish().catch(err => console.error('_a3Finish:', err));
    }, CHAOS_FREEZE_MS + CHAOS_ROUND_MS);
    _a3Broadcast();
  }

  // Ставит участнику равные статы в комнате арены и полное здоровье.
  // Возвращает то, что нужно его клиенту.
  function _a3EqualizeIn(room, socketId) {
    const p = room.players.get(socketId);
    if (!p) return { x: 0, y: 0, hp: 0, maxHp: 0, eq: null };
    const st = chaosStatsFor(p.type);
    room.setChaosStats(socketId, st);
    const maxHp = room._maxHpOf(p);
    room.setPlayerHp(socketId, maxHp);
    return {
      x: p.x, y: p.y, hp: p.hp, maxHp,
      // Клиенту — показать на своих панелях те же числа, что бьют.
      eq: { level: st.level, atk: st.atk, def: st.def, maxHp: st.maxHp, critChance: st.critChance, critPower: st.critPower, atkSpeed: st.atkSpeed, bm: 30000 },
    };
  }

  // ── бонусы на полу ───────────────────────────────────────────────────────
  function _a3SpawnBonuses() {
    const room = getRoom(FLOOR_IDS.pvpArena);
    if (!room || !_a3.live) return;
    const spots = room.pvpArenaSlots().teamA;
    const taken = new Set([..._a3.bonuses.values()].map(b => b.x + ',' + b.y));
    const free = spots.filter(sp => !taken.has(sp.x + ',' + sp.y));
    const add = [];
    for (let i = 0; i < CHAOS_BONUS_PER_WAVE && free.length && _a3.bonuses.size < CHAOS_BONUS_MAX; i++) {
      const sp = free.splice(Math.floor(Math.random() * free.length), 1)[0];
      const type = CHAOS_BONUS_TYPES[Math.floor(Math.random() * CHAOS_BONUS_TYPES.length)];
      const b = { id: ++_a3.bonusSeq, type, x: sp.x, y: sp.y };
      _a3.bonuses.set(b.id, b);
      add.push(b);
    }
    if (add.length) _a3Emit('arena3Bonuses', { add, all: [..._a3.bonuses.values()] });
  }

  // Подбор — по позиции игрока на сервере, а не по слову клиента.
  function _a3Pickup(socketId, bonusId) {
    if (!_a3.live || Date.now() < _a3.fightAt || !_a3.alive.has(socketId)) return null;
    const b = _a3.bonuses.get(Number(bonusId));
    if (!b) return null;
    const room = getRoom(FLOOR_IDS.pvpArena);
    const p = room && room.players.get(socketId);
    if (!p || p.hp <= 0) return null;
    const r = CHAOS_BONUS_PICK_R + 30;   // запас на задержку пакета движения
    if ((p.x - b.x) ** 2 + (p.y - b.y) ** 2 > r * r) return null;
    _a3.bonuses.delete(b.id);
    const def = CHAOS_BONUSES[b.type] || {};
    const now = Date.now();
    let until = 0;
    if (b.type === 'heal') room.setPlayerHp(socketId, room._maxHpOf(p));
    else {
      until = now + (def.ms || 0);
      if (b.type === 'rage') p._chaosRageUntil = until;
      if (b.type === 'shield') p._chaosShieldUntil = until;
      if (b.type === 'haste') p._chaosHasteUntil = until;
    }
    const name = _a3.names.get(socketId) || '?';
    _a3Emit('arena3Bonuses', { remove: [b.id], by: name, type: b.type, byId: socketId });
    io.to(socketId).emit('arena3BonusTaken', { type: b.type, until, ms: def.ms || 0 });
    return b;
  }

  // ── смерть ───────────────────────────────────────────────────────────────
  // Зовётся из modes._pvpEliminate на каждую смерть игрока где угодно и
  // отвечает true, только если это участник идущего матча (тогда смерть —
  // дело арены, а не открытого мира). Здесь смерть — не выбывание: очко
  // убийце, строка в ленту, возрождение через CHAOS_RESPAWN_MS.
  function _a3Eliminate(socketId, killerSocketId) {
    if (!_a3.live || !_a3.alive.has(socketId)) return false;
    if (_a3.respawn.has(socketId)) return true;   // уже мёртв, ждёт
    const victim = _a3.score.get(socketId);
    if (victim) victim.deaths++;
    const killer = killerSocketId && killerSocketId !== socketId ? _a3.score.get(killerSocketId) : null;
    if (killer && _a3.alive.has(killerSocketId)) {
      killer.kills++;
      killer.lastKillAt = Date.now();
      const victimTid = _socketTid(socketId), killerTid = _socketTid(killerSocketId);
      if (victimTid) _recordPvpHistory(victimTid, 'death', 'arena3', killer.name || null);
      if (killerTid) _recordPvpHistory(killerTid, 'kill', 'arena3', (victim && victim.name) || null);
    }
    _a3Emit('arena3Kill', {
      killer: killer ? killer.name : null, killerId: killer ? killerSocketId : null,
      victim: (victim && victim.name) || '?', victimId: socketId,
      kills: killer ? killer.kills : 0,
    });
    _a3PushScore();
    io.to(socketId).emit('arena3Dead', { respawnAt: Date.now() + CHAOS_RESPAWN_MS, by: killer ? killer.name : null });
    _a3ScheduleRespawn(socketId, CHAOS_RESPAWN_MS);
    return true;
  }

  function _a3ScheduleRespawn(socketId, ms) {
    clearTimeout(_a3.respawn.get(socketId));
    const timer = setTimeout(() => {
      _a3.respawn.delete(socketId);
      if (!_a3.live || !_a3.alive.has(socketId)) return;
      const room = getRoom(FLOOR_IDS.pvpArena);
      const r = room && room.chaosRespawn(socketId, CHAOS_SPAWN_PROTECT_MS);
      if (!r) return;
      io.to(socketId).emit('arena3Respawn', { ...r, protectMs: CHAOS_SPAWN_PROTECT_MS });
    }, ms);
    if (timer.unref) timer.unref();
    _a3.respawn.set(socketId, timer);
  }

  // Ушёл из боя совсем — камнем телепорта, переходом или не вернулся после
  // разрыва. Очки в таблице остаются (их видят остальные), но место и
  // награда — только тем, кто достоял до конца.
  function _a3Drop(socketId) {
    if (!_a3.teams.has(socketId)) return false;
    clearTimeout(_a3.respawn.get(socketId));
    _a3.respawn.delete(socketId);
    _a3.alive.delete(socketId);
    _a3.teams.delete(socketId);
    const sc = _a3.score.get(socketId);
    if (sc) sc.left = true;
    _a3PushScore();
    // Остался один — драться не с кем, матч заканчивается.
    if (_a3.live && _a3.teams.size < 2) _a3Finish().catch(err => console.error('_a3Finish:', err));
    return true;
  }

  // Из modes.leaveInstanceFloor: игрок уже уходит с этажа сам, переносить его
  // отсюда нельзя (см. историю файла).
  function _a3ReleaseRun(socketId) {
    if (!_a3.teams.has(socketId)) return false;
    io.to(socketId).emit('arena3Eliminated', {});
    return _a3Drop(socketId);
  }

  // ── разрыв связи посреди боя ─────────────────────────────────────────────
  // Место держится A3_RECONNECT_GRACE_MS: вернулся — _a3ResumeOnLogin, и
  // handlers2/world.js ставит его в зал заново; нет — выбывает.
  const A3_RECONNECT_GRACE_MS = 45000;
  const _a3Held = new Map();   // telegramId -> { oldSid, timer }
  function _a3HoldOnDisconnect(socketId, telegramId) {
    if (!_a3.live || !_a3.teams.has(socketId)) return false;
    if (telegramId == null) return _a3Drop(socketId);
    const tid = String(telegramId);
    const prior = _a3Held.get(tid);
    if (prior) clearTimeout(prior.timer);
    clearTimeout(_a3.respawn.get(socketId));
    _a3.respawn.delete(socketId);
    const timer = setTimeout(() => {
      const h = _a3Held.get(tid);
      if (!h || h.oldSid !== socketId) return;
      _a3Held.delete(tid);
      _a3Drop(socketId);
    }, A3_RECONNECT_GRACE_MS);
    if (timer.unref) timer.unref();
    _a3Held.set(tid, { oldSid: socketId, timer });
    return true;
  }
  function _a3ResumeOnLogin(telegramId, newSid) {
    if (telegramId == null) return false;
    const h = _a3Held.get(String(telegramId));
    if (!h) return false;
    clearTimeout(h.timer);
    _a3Held.delete(String(telegramId));
    if (!_a3.live || !_a3.teams.has(h.oldSid)) return false;
    _a3Rekey(h.oldSid, newSid);
    return true;
  }
  function _a3DropHeld() {
    for (const h of _a3Held.values()) clearTimeout(h.timer);
    _a3Held.clear();
  }

  // Вернувшийся после разрыва уже на этаже арены (handlers2/world.js сделал
  // forceFloor) — равные статы заново (запись в комнате новая) и в зал.
  function _a3ResumePlace(socketId) {
    const room = getRoom(FLOOR_IDS.pvpArena);
    if (!room || !_a3.live || !_a3.teams.has(socketId)) return null;
    const { eq } = _a3EqualizeIn(room, socketId);
    const r = room.chaosRespawn(socketId, CHAOS_SPAWN_PROTECT_MS);
    return r && { ...r, eq };
  }

  function _a3Rekey(oldSocketId, newSocketId) {
    if (oldSocketId === newSocketId) return;
    for (const m of [_a3.queue, _a3.teams, _a3.names, _a3.alive, _a3.score]) {
      if (m.has(oldSocketId)) { m.set(newSocketId, m.get(oldSocketId)); m.delete(oldSocketId); }
    }
    if (_a3.respawn.has(oldSocketId)) {
      clearTimeout(_a3.respawn.get(oldSocketId));
      _a3.respawn.delete(oldSocketId);
    }
  }

  // ── конец матча ──────────────────────────────────────────────────────────
  async function _a3Finish() {
    if (!_a3.live) return;
    const heldTid = new Map([..._a3Held].map(([tid, h]) => [h.oldSid, tid]));
    _a3DropHeld();
    _a3Rollback();
    // Снимки и очистка ДО расселения: _returnToHub зовёт leaveInstanceFloor →
    // _a3ReleaseRun, и он не должен счесть финиш уходом (см. историю файла).
    const ranking = _a3Ranking().filter(r => !r.left && _a3.teams.has(r.id));
    const total = ranking.length;
    const table = ranking.slice(0, 10).map(r => ({ name: r.name, kills: r.kills, deaths: r.deaths }));
    const everyone = [..._a3.teams.keys()];
    _a3.teams.clear(); _a3.alive.clear(); _a3.names.clear(); _a3.score.clear();
    everyone.forEach(sid => _returnToHub(sid));

    for (let i = 0; i < ranking.length; i++) {
      const r = ranking[i];
      const place = i + 1;
      const result = { mode: 'chaos', place, total, kills: r.kills, deaths: r.deaths, table };
      const s = io.sockets.sockets.get(r.id);
      if (!s && heldTid.has(r.id)) {
        require('../modes').modes.queuePendingReward(heldTid.get(r.id), { kind: 'arena3', result });
        continue;
      }
      let reward = { chest: null, nexum: 0 };
      if (s?.data?._a3GrantPlace) reward = await s.data._a3GrantPlace(place, r.kills);
      io.to(r.id).emit('arena3Result', { ...result, reward });
      logPlayer(_socketTid(r.id), r.name, 'arena3_end', { mode: 'chaos', place, total, kills: r.kills, deaths: r.deaths, reward });
      const tid = _socketTid(r.id);
      if (tid) _recordPvpHistory(tid, place === 1 ? 'win' : 'lose', 'arena3', null);
    }
    _a3Broadcast();
    _a3TryStartSafe();
  }

  return {
    ARENA3_NEEDED, ARENA3_MIN_LEVEL, ARENA3_FREEZE_MS, ARENA3_REWARD, ARENA3_ROUND_MS,
    _a3, _a3NextOpenAt, _a3PublicState, _a3Broadcast, _a3Schedule, _a3OpenWindow, _a3CloseWindow,
    _a3Frozen, _a3Allies, _a3Enemies, _a3TryStartSafe, _a3TryStart, _a3Deploy, _a3Eliminate, _a3Finish,
    _a3ReleaseRun, _a3Rekey, _a3HoldOnDisconnect, _a3ResumeOnLogin, _a3ResumePlace, _a3Pickup,
    _a3ScorePayload, chaosStatsFor,
  };
};

module.exports.chaosStatsFor = chaosStatsFor;
