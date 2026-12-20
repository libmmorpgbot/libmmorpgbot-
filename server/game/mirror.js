'use strict';
// ── Зеркальный зал ──────────────────────────────────────────────────────────
// Пятёрка из лобби в закрытом зале бьётся с отражениями самих себя.
// Правила и числа — shared/definitions.js (MIRROR_*), вход — handlers2/
// mirror.js. Здесь — то, что живёт только в памяти: зал, раунды, таймер.
//
// Зал — свой приватный Room этажа Страха, как у гильдийского босса: все
// участники встают в дорожку 0 через Room.guildBossJoin (видят друг друга и
// копии, removePlayer не держит зал за отключившимся). На каждый раунд — по
// копии на каждого живого участника (Room.mirrorSpawn), снимок его текущих
// характеристик × множитель раунда.
//
// Погибший уходит в город сам (клиент сразу жмёт «возродиться» → respawn →
// leaveInstanceFloor → _mirLeftFloor). Ушедших тик замечает сам: кого нет в
// зале, тот из забега снят. Никого живого в зале — забег окончен.

const Room = require('./Room');
const { FLOOR_IDS } = require('./floors');
const { generateMirrorArena } = require('./dungeon');
const { MIRROR_ROUNDS, MIRROR_TIME_LIMIT_S, MIRROR_ROUND_PAUSE_MS, MIRROR_PARTY_SIZE } = require('../../shared/definitions');

const MIR_TICK_MS = 400;
// После конца — постоять пару секунд, чтобы увидеть итог.
const MIR_LINGER_MS = 3000;

module.exports = function createMirror(deps) {
  const { io, _returnToHub } = deps;

  // socketId -> run. Один объект run на всю группу.
  const _mir = new Map();
  // Кто посреди mirrorStart — от двойного нажатия.
  const _mirStarting = new Set();
  let _seq = 0;

  // ── лобби ─────────────────────────────────────────────────────────────────
  // Как у Подземелья опыта (server/game/xpdungeon.js): лидер создаёт, другие
  // вступают из списка открытых групп, запускает лидер полной пятёрки.
  // leaderId -> { leaderName, members: Map<socketId, name> }
  const _mirGroups = new Map();
  // socketId -> leaderId (лидер указывает сам на себя)
  const _mirGroupOf = new Map();

  function _mirGroupStateFor(socketId) {
    const leaderId = _mirGroupOf.get(socketId);
    const g = leaderId && _mirGroups.get(leaderId);
    if (!g) return { inGroup: false };
    return {
      inGroup: true, isLeader: socketId === leaderId, leaderId, leaderName: g.leaderName,
      members: [...g.members.entries()].map(([id, name]) => ({ id, name })),
      maxMembers: MIRROR_PARTY_SIZE - 1,
    };
  }
  function _mirGroupPush(socketId, reason) {
    const st = _mirGroupStateFor(socketId);
    if (reason) st.reason = reason;
    io.to(socketId).emit('mirrorGroupState', st);
  }
  function _mirGroupOpenList() {
    const groups = [];
    _mirGroups.forEach((g, leaderId) => {
      if (g.members.size < MIRROR_PARTY_SIZE - 1 && io.sockets.sockets.get(leaderId)) {
        groups.push({ id: leaderId, leaderName: g.leaderName, size: g.members.size + 1, maxSize: MIRROR_PARTY_SIZE });
      }
    });
    return groups;
  }
  function _mirGroupBroadcastList() { io.emit('mirrorGroupList', { groups: _mirGroupOpenList() }); }
  // reason — клиенту, почему группы больше нет; null — тихо (группа ушла в бой).
  function _mirGroupDissolve(leaderId, reason) {
    const g = _mirGroups.get(leaderId);
    if (!g) return;
    _mirGroups.delete(leaderId);
    _mirGroupOf.delete(leaderId);
    g.members.forEach((_, mid) => {
      _mirGroupOf.delete(mid);
      if (reason) _mirGroupPush(mid, reason);
    });
    _mirGroupBroadcastList();
  }
  // Ушёл из лобби (сам или отключился). Лидер уходит — группа распускается.
  function _mirGroupDrop(socketId) {
    const leaderId = _mirGroupOf.get(socketId);
    if (!leaderId) return;
    if (leaderId === socketId) return _mirGroupDissolve(leaderId, 'leaderLeft');
    const g = _mirGroups.get(leaderId);
    if (g && g.members.has(socketId)) {
      g.members.delete(socketId);
      _mirGroupOf.delete(socketId);
      _mirGroupPush(leaderId);
      g.members.forEach((_, mid) => _mirGroupPush(mid));
      _mirGroupBroadcastList();
    }
  }

  const _emitRun = (run, ev, payload) => {
    for (const sid of run.ids) if (_mir.get(sid) === run) io.to(sid).emit(ev, payload);
  };

  function _mirPublic(run) {
    return {
      inRun: true, round: run.round + 1, maxRound: MIRROR_ROUNDS.length,
      endsAt: run.endsAt, now: Date.now(), alive: run.room.mirrorAlive(run.id),
      fighting: run.fighting,
    };
  }

  // Запуск: зал, перенос, таймеры. Проверки и попытки — в обработчике.
  function _mirLaunch(ids, sockets) {
    const room = new Room(FLOOR_IDS.fear, io, {}, null);
    // Свой колизей в оформлении Арены Хаоса вместо комнаты Страха.
    room.reshapeDungeon(generateMirrorArena());
    const key = `mir${++_seq}`;
    const entered = sockets.map(sk => sk.data._forceEnterLocation?.('fear',
      { room, pos: room.fearLaneEntry(0) }));
    if (entered.some(ok => !ok)) {
      sockets.forEach((sk, i) => { if (entered[i]) sk.data._forceEnterLocation?.('hub'); });
      return null;
    }
    const spots = ids.map(sid => room.guildBossJoin(sid, key));
    if (spots.some(sp => !sp)) {
      sockets.forEach(sk => sk.data._forceEnterLocation?.('hub'));
      return null;
    }
    const run = {
      id: key, room, ids: ids.slice(), spots,
      round: -1, fighting: false, done: false,
      startedAt: Date.now(), endsAt: Date.now() + MIRROR_TIME_LIMIT_S * 1000,
      rewards: new Map(),   // socketId -> [{ id, qty, name, img }]
      dead: new Set(),      // кого тик видел с нулём здоровья
      timers: new Set(), tick: null,
    };
    ids.forEach(sid => _mir.set(sid, run));
    run.tick = setInterval(() => {
      try { _mirTick(run); } catch (err) { console.error('[mirror:tick]', err); }
    }, MIR_TICK_MS);
    if (run.tick.unref) run.tick.unref();
    _later(run, () => _mirNextRound(run), MIRROR_ROUND_PAUSE_MS);
    return run;
  }

  function _later(run, fn, ms) {
    const t = setTimeout(() => {
      run.timers.delete(t);
      if (run.done) return;
      try { fn(); } catch (err) { console.error('[mirror]', err); }
    }, ms);
    if (t.unref) t.unref();
    run.timers.add(t);
  }

  // Участники, которые ещё в забеге и стоят в зале.
  function _inside(run) {
    return run.ids.filter(sid => _mir.get(sid) === run && run.room.players.has(sid));
  }
  function _aliveInside(run) {
    return _inside(run).filter(sid => run.room.players.get(sid).hp > 0);
  }

  function _mirNextRound(run) {
    if (run.done) return;
    run.round++;
    const k = MIRROR_ROUNDS[run.round];
    run.room.mirrorPurge(run.id, true);
    const alive = _aliveInside(run);
    if (!alive.length) return _mirFinish(run, 'wiped');
    const copies = [];
    for (const sid of alive) {
      const p = run.room.players.get(sid);
      const e = run.room.mirrorSpawn(p, k, run.id);
      if (e) copies.push({ id: e.id, of: p.username || '', type: p.type || 'lev' });
    }
    run.fighting = true;
    _emitRun(run, 'mirrorRound', { ..._mirPublic(run), copies });
  }

  function _mirTick(run) {
    if (run.done) return;
    // Кого нет в зале (отключился, ушёл) — снять с забега.
    for (const sid of run.ids) {
      if (_mir.get(sid) === run && !run.room.players.has(sid)) _mir.delete(sid);
    }
    for (const sid of _inside(run)) if (!(run.room.players.get(sid).hp > 0)) run.dead.add(sid);
    if (Date.now() >= run.endsAt) return _mirFinish(run, 'time');
    const alive = _aliveInside(run);
    if (!alive.length) {
      if (!_inside(run).length) return _mirFinish(run, 'wiped');
      // Есть кто-то в зале с нулём здоровья — он уже уходит; дождаться.
      return;
    }
    if (!run.fighting || run.room.mirrorAlive(run.id) > 0) return;
    // Раунд пройден.
    run.fighting = false;
    const cleared = run.round + 1;
    const last = cleared >= MIRROR_ROUNDS.length;
    _emitRun(run, 'mirrorCleared', { round: cleared, maxRound: MIRROR_ROUNDS.length, last });
    for (const sid of alive) _mirPay(run, sid, run.round);
    if (last) _later(run, () => _mirFinish(run, 'cleared'), MIR_LINGER_MS);
    else _later(run, () => _mirNextRound(run), MIRROR_ROUND_PAUSE_MS);
  }

  // Награда раунда — каждому живому в зале (server/mode-rewards.js).
  function _mirPay(run, sid, roundIdx) {
    const sock = io.sockets.sockets.get(sid);
    const grant = sock && sock.data && sock.data._grantMirrorReward;
    if (typeof grant !== 'function') return;
    Promise.resolve(grant(roundIdx, run.id)).then(res => {
      if (!res) return;
      const list = run.rewards.get(sid) || [];
      for (const it of res.items || []) list.push(it);
      run.rewards.set(sid, list);
      io.to(sid).emit('mirrorReward', { round: roundIdx + 1, items: res.items || [], missed: res.missed || [] });
    }).catch(err => console.error('[mirror:pay]', err));
  }

  // Конец забега: всех, кто ещё внутри, — домой, копии убрать, зал забыть.
  function _mirFinish(run, reason) {
    if (run.done) return;
    run.done = true;
    clearInterval(run.tick);
    for (const t of run.timers) clearTimeout(t);
    run.timers.clear();
    const cleared = reason === 'cleared' ? MIRROR_ROUNDS.length : Math.max(0, run.round + (run.fighting ? 0 : 1));
    run.room.mirrorPurge(run.id, false);
    for (const sid of run.ids) {
      const mine = _mir.get(sid) === run;
      _mir.delete(sid);
      if (!mine) continue;
      const inRoom = run.room.players.has(sid);
      const spot = inRoom ? _returnToHub(sid) : null;
      io.to(sid).emit('mirrorFinished', {
        reason, cleared, maxRound: MIRROR_ROUNDS.length,
        rewards: run.rewards.get(sid) || [], x: spot?.x, y: spot?.y,
      });
    }
  }

  // Ушёл с этажа сам (смерть → respawn, камень телепорта, «Выйти») —
  // modes.leaveInstanceFloor. Никуда не переносит: игрока уже уносят.
  function _mirLeftFloor(socketId) {
    const run = _mir.get(socketId);
    if (!run) return false;
    _mir.delete(socketId);
    const dead = run.dead.has(socketId) || !(run.room.players.get(socketId)?.hp > 0);
    io.to(socketId).emit('mirrorFinished', {
      reason: dead ? 'dead' : 'left', cleared: Math.max(0, run.round + (run.fighting ? 0 : 1)),
      maxRound: MIRROR_ROUNDS.length, rewards: run.rewards.get(socketId) || [],
    });
    // Последний ушёл — тик закроет забег на следующем шаге.
    return true;
  }

  function _mirOnDisconnect(socketId) { _mirGroupDrop(socketId); _mir.delete(socketId); }

  return {
    _mirGroups, _mirGroupOf, _mirGroupStateFor, _mirGroupPush, _mirGroupOpenList, _mirGroupBroadcastList,
    _mirGroupDissolve, _mirGroupDrop,
    _mir, _mirStarting, _mirLaunch, _mirPublic, _mirFinish, _mirLeftFloor, _mirOnDisconnect, _mirTick,
  };
};
