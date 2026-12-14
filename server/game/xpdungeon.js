'use strict';
// ── Подземелье опыта ──────────────────────────────────────────────────────
// Группа ровно из XPD_PARTY_SIZE человек собирается так же, как в Элитной
// фарм-зоне (server/game/farm2.js): лидер создаёт группу, остальные вступают
// из списка открытых групп в «Событиях», лидер запускает. Вся пятёрка
// попадает в свою копию подземелья (new Room, карта generateFarmZone2({ xp:
// true })) на XPD_DURATION_S секунд; по истечении времени каждого, кто ещё
// внутри, возвращает в город.
//
// В отличие от Элитной зоны, ушедший (вышел через портал, отключился, ушёл
// из группы) забег остальным не ломает: время общее и всё равно кончится.
// Отключившийся после перезахода появляется в городе — этажа нет в STANDABLE
// (server/world.js), а прямой вход на него resolveFloor не даёт.
const { XPD_PARTY_SIZE, XPD_DURATION_S } = require('../../shared/definitions');
const { FLOOR_IDS } = require('./floors');
const Room = require('./Room');

module.exports = function createXpDungeon(deps) {
  const { io, _returnToHub } = deps;

  // leaderId -> { leaderName, members: Map<socketId, name> }
  const _xpdGroups = new Map();
  // socketId -> leaderId (лидер указывает сам на себя)
  const _xpdGroupOf = new Map();
  // Лидеры посреди xpdGroupStart — от двойного нажатия.
  const _xpdStarting = new Set();
  // socketId -> run ({ room, ids, endsAt, timer }) — один объект на всю пятёрку.
  const _xpd = new Map();

  function _xpdGroupStateFor(socketId) {
    const leaderId = _xpdGroupOf.get(socketId);
    const g = leaderId && _xpdGroups.get(leaderId);
    if (!g) return { inGroup: false };
    return {
      inGroup: true,
      isLeader: socketId === leaderId,
      leaderId, leaderName: g.leaderName,
      members: [...g.members.entries()].map(([id, name]) => ({ id, name })),
      maxMembers: XPD_PARTY_SIZE - 1,
    };
  }

  function _xpdGroupPush(socketId, reason) {
    const st = _xpdGroupStateFor(socketId);
    if (reason) st.reason = reason;
    io.to(socketId).emit('xpdGroupState', st);
  }

  function _xpdGroupOpenList() {
    const groups = [];
    _xpdGroups.forEach((g, leaderId) => {
      if (g.members.size < XPD_PARTY_SIZE - 1 && io.sockets.sockets.get(leaderId)) {
        groups.push({ id: leaderId, leaderName: g.leaderName, size: g.members.size + 1, maxSize: XPD_PARTY_SIZE });
      }
    });
    return groups;
  }

  function _xpdGroupBroadcastList() {
    io.emit('xpdGroupList', { groups: _xpdGroupOpenList() });
  }

  function _xpdGroupDissolve(leaderId, reason) {
    const g = _xpdGroups.get(leaderId);
    if (!g) return;
    _xpdGroups.delete(leaderId);
    _xpdGroupOf.delete(leaderId);
    g.members.forEach((_, mid) => {
      _xpdGroupOf.delete(mid);
      _xpdGroupPush(mid, reason);
    });
    _xpdGroupBroadcastList();
  }

  // Участник группы ушёл из лобби (сам или отключился).
  function _xpdGroupDrop(socketId) {
    const leaderId = _xpdGroupOf.get(socketId);
    if (!leaderId) return;
    if (leaderId === socketId) {
      _xpdGroupDissolve(leaderId, 'leaderLeft');
      return;
    }
    const g = _xpdGroups.get(leaderId);
    if (g && g.members.has(socketId)) {
      g.members.delete(socketId);
      _xpdGroupOf.delete(socketId);
      _xpdGroupPush(leaderId);
      _xpdGroupBroadcastList();
    }
  }

  function _createXpdRoom() {
    return new Room(FLOOR_IDS.xpDungeon, io, {}, null);
  }

  // Снять одного участника с забега, никуда его не перемещая. Возвращает
  // запись забега или null. Последний ушедший останавливает таймер.
  function _xpdRelease(socketId) {
    const run = _xpd.get(socketId);
    if (!run) return null;
    _xpd.delete(socketId);
    if (run.room) run.room.farm2Release(socketId);
    if (!run.ids.some(id => _xpd.get(id) === run) && run.timer) {
      clearTimeout(run.timer);
      run.timer = null;
    }
    return run;
  }

  // Конец забега для одного участника: в город и сообщение клиенту.
  function _xpdFinish(socketId, reason) {
    const run = _xpdRelease(socketId);
    if (!run) return;
    const spot = _returnToHub(socketId);
    io.to(socketId).emit('xpdFinished', { reason, x: spot?.x, y: spot?.y });
  }

  // Время вышло — всех, кто ещё внутри.
  function _xpdTimeUp(run) {
    run.timer = null;
    run.ids.filter(id => _xpd.get(id) === run).forEach(id => _xpdFinish(id, 'time'));
  }

  // Запуск: комната, перенос, таймер. Проверки — в обработчике
  // (server/handlers2/xpdungeon.js). Возвращает run или null.
  function _xpdLaunch(ids, sockets) {
    const room = _createXpdRoom();
    const entered = sockets.map(sk => sk.data._forceEnterLocation?.('xpDungeon',
      { room, pos: room.farm2Entry() }));
    if (entered.some(ok => !ok)) {
      sockets.forEach((sk, i) => { if (entered[i]) sk.data._forceEnterLocation?.('hub'); });
      return null;
    }
    const spots = ids.map(sid => room.farm2Deploy(sid));
    if (spots.some(sp => !sp)) {
      sockets.forEach(sk => sk.data._forceEnterLocation?.('hub'));
      return null;
    }
    const run = { room, ids: ids.slice(), endsAt: Date.now() + XPD_DURATION_S * 1000, timer: null, spots };
    run.timer = setTimeout(() => {
      try { _xpdTimeUp(run); } catch (err) { console.error('[xpd:timeUp]', err); }
    }, XPD_DURATION_S * 1000);
    if (run.timer.unref) run.timer.unref();
    ids.forEach(sid => _xpd.set(sid, run));
    return run;
  }

  // Ушёл с этажа сам (портал, камень телепорта) — modes.leaveInstanceFloor.
  function _xpdLeftFloor(socketId) {
    if (!_xpdRelease(socketId)) return;
    io.to(socketId).emit('xpdState', { inRun: false });
  }

  // Отключился: место в лобби и в забеге не держится.
  function _xpdOnDisconnect(socketId) {
    _xpdGroupDrop(socketId);
    _xpdRelease(socketId);
  }

  return {
    _xpdGroups, _xpdGroupOf, _xpdStarting, _xpd,
    _xpdGroupStateFor, _xpdGroupPush, _xpdGroupOpenList, _xpdGroupBroadcastList,
    _xpdGroupDissolve, _xpdGroupDrop, _xpdRelease, _xpdFinish, _xpdLaunch,
    _xpdLeftFloor, _xpdOnDisconnect,
  };
};
