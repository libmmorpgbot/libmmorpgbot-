'use strict';
// ── Сезонная элитная фарм-зона 2: группа через «Создать группу» ────────────
//
// Как у Элитной фарм-зоны (server/game/farm2.js, handlers2/coop.js): игрок
// создаёт группу или вступает в открытую из списка, лидер нажимает «Войти»,
// когда группа полная, — и сервер переносит в зону всех сразу. Сама зона —
// общий этаж (FLOOR_IDS.farmEliteSeason), а не инстанс: групп внутри может
// быть несколько.
//
// Участники хранятся по telegram-id, а не по сокету: короткий обрыв связи в
// зоне не должен разваливать группу. Сторож раз в 5 секунд сверяет, кто где:
//   • участник запущенной группы вне зоны (вышел, телепортировался) — группа
//     распадается, остальных выводит в город, как в Элитной зоне;
//   • участник отключился — держим место FARM2_SEASON_GRACE_MS, потом так же;
//   • в зоне стоит кто-то не из запущенной группы (вход по старой позиции
//     после перезахода, обход) — в город.
// Дневной лимит минут тратит тикер в server/app.js; здесь он только
// проверяется перед созданием, вступлением и стартом.

const {
  FARM2_SEASON_ENTRY_LEVEL, FARM2_SEASON_PARTY_MIN, FARM2_SEASON_DAILY_MINUTES,
  seasonTicketPeriodOn,
} = require('../../shared/definitions');

const PARTY_SIZE = FARM2_SEASON_PARTY_MIN || 2;          // полная группа
const GRACE_MS = 45000;                                  // как у групп (party.js)
const WATCH_MS = 5000;

const groups = new Map();   // leaderTid -> { leaderTid, leaderName, members: Map(tid -> name), running, missing: Map(tid -> ts) }
const groupOf = new Map();  // tid -> leaderTid

let _io = null;
let _deps = null;
let _timer = null;

const tidOf = s => String(s.telegramId);

function _sessionOfTid(tid) {
  if (!_io) return null;
  for (const sk of _io.sockets.sockets.values()) {
    const ss = sk.data && sk.data.session;
    if (ss && ss.authed && String(ss.telegramId) === String(tid)) return ss;
  }
  return null;
}

function stateFor(tid) {
  const leader = groupOf.get(tid);
  const g = leader && groups.get(leader);
  if (!g) return { inGroup: false };
  return {
    inGroup: true, running: !!g.running,
    isLeader: tid === leader,
    leaderId: leader, leaderName: g.leaderName,
    members: [...g.members.entries()].map(([id, name]) => ({ id, name, you: id === tid })),
    maxMembers: PARTY_SIZE - 1,
  };
}
function push(tid, reason) {
  const ss = _sessionOfTid(tid);
  if (!ss) return;
  const st = stateFor(tid);
  if (reason) st.reason = reason;
  ss.socket.emit('farm2sGroupState', st);
}
function openList() {
  const out = [];
  for (const g of groups.values()) {
    if (g.running || g.members.size >= PARTY_SIZE - 1) continue;
    out.push({ id: g.leaderTid, leaderName: g.leaderName, size: g.members.size + 1, maxSize: PARTY_SIZE });
  }
  return out;
}
function broadcastList() {
  if (_io) _io.emit('farm2sGroupList', { groups: openList() });
}

// Группа распалась: всем из неё — новое состояние, кто стоит в зоне — в город.
function dissolve(leaderTid, reason) {
  const g = groups.get(leaderTid);
  if (!g) return;
  groups.delete(leaderTid);
  const all = [g.leaderTid, ...g.members.keys()];
  const fes = require('../world').FLOOR_IDS.farmEliteSeason;
  for (const tid of all) {
    groupOf.delete(tid);
    const ss = _sessionOfTid(tid);
    if (!ss) continue;
    ss.socket.emit('farm2sGroupState', { inGroup: false, reason });
    if (g.running && fes != null && ss.floor === fes && _deps._returnToHub) _deps._returnToHub(ss.socket.id);
  }
  broadcastList();
}

function _leave(tid) {
  const leader = groupOf.get(tid);
  if (!leader) return;
  const g = groups.get(leader);
  if (!g) { groupOf.delete(tid); return; }
  if (leader === tid || g.running) return dissolve(leader, leader === tid ? 'leaderLeft' : 'memberLeft');
  g.members.delete(tid);
  groupOf.delete(tid);
  push(tid);
  push(leader);
  broadcastList();
}

function _watch() {
  if (!_io || !_deps) return;
  const fes = require('../world').FLOOR_IDS.farmEliteSeason;
  const now = Date.now();
  for (const g of [...groups.values()]) {
    if (!g.running) continue;
    for (const tid of [g.leaderTid, ...g.members.keys()]) {
      const ss = _sessionOfTid(tid);
      if (ss && ss.floor === fes) { g.missing.delete(tid); continue; }
      if (ss) { dissolve(g.leaderTid, 'memberLeft'); break; }      // в игре, но не в зоне — ушёл
      if (!g.missing.has(tid)) g.missing.set(tid, now);
      if (now - g.missing.get(tid) > GRACE_MS) { dissolve(g.leaderTid, 'memberLeft'); break; }
    }
  }
  // В зоне — только участники запущенных групп.
  for (const sk of _io.sockets.sockets.values()) {
    const ss = sk.data && sk.data.session;
    if (!ss || !ss.authed || ss.floor !== fes) continue;
    const leader = groupOf.get(tidOf(ss));
    const g = leader && groups.get(leader);
    if (!g || !g.running) {
      sk.emit('farm2sGroupState', { inGroup: false, reason: 'noGroup' });
      if (_deps._returnToHub) _deps._returnToHub(sk.id);
    }
  }
}

function init(io, deps) {
  if (_timer) return;
  _io = io;
  _deps = deps;
  _timer = setInterval(() => { try { _watch(); } catch (e) { console.error('[farm2s:watch]', e.message); } }, WATCH_MS);
  if (_timer.unref) _timer.unref();
}

// Можно ли этому игроку в сезонную зону прямо сейчас. Возвращает текст
// отказа или null.
async function _whyNot(s, t) {
  const players = require('../db/repos/players');
  const progression = require('../db/repos/progression');
  const prog = await players.progressOf(t, s.playerId);
  if (!prog || !prog.charClass) return 'Выберите персонажа';
  if ((prog.lvl || 1) < (FARM2_SEASON_ENTRY_LEVEL || 30)) return `Нужен ${FARM2_SEASON_ENTRY_LEVEL || 30} уровень`;
  if (!(s.seasonTicket && seasonTicketPeriodOn())) return 'Нужен сезонный билет';
  const left = await progression.secondsLeft(t, s.playerId, 'farm2s', (FARM2_SEASON_DAILY_MINUTES || 60) * 60);
  if (left <= 0) return `Время в зоне на сегодня закончилось (${FARM2_SEASON_DAILY_MINUTES || 60} мин в день)`;
  // Из инстансов событий (арена, башня, страх, сотрудничество, элитка,
  // турнир) — нельзя: там своё выбывание.
  const { STANDABLE } = require('../world');
  if (!STANDABLE.has(s.floor)) return 'Сначала выйдите из события';
  return null;
}

function register(s, safeOn, deps) {
  init(deps.io, deps);
  const err = msg => s.socket.emit('farm2sError', { msg });
  const tx = deps.tx || require('../db').tx;

  safeOn('farm2sSync', () => {
    if (!s.authed) return;
    s.socket.emit('farm2sGroupState', stateFor(tidOf(s)));
    s.socket.emit('farm2sGroupList', { groups: openList() });
  });

  safeOn('farm2sGroupCreate', async () => {
    if (!s.authed || groupOf.has(tidOf(s))) return;
    const why = await tx(t => _whyNot(s, t)).catch(() => 'Ошибка, попробуйте ещё раз');
    if (why) return err(why);
    if (groupOf.has(tidOf(s))) return;
    const tid = tidOf(s);
    groups.set(tid, { leaderTid: tid, leaderName: s.username, members: new Map(), running: false, missing: new Map() });
    groupOf.set(tid, tid);
    push(tid);
    broadcastList();
  });

  safeOn('farm2sGroupJoin', async ({ leaderId } = {}) => {
    if (!s.authed || groupOf.has(tidOf(s))) return;
    const g = groups.get(String(leaderId));
    if (!g || g.running || g.members.size >= PARTY_SIZE - 1) return err('Группа недоступна');
    const why = await tx(t => _whyNot(s, t)).catch(() => 'Ошибка, попробуйте ещё раз');
    if (why) return err(why);
    if (groupOf.has(tidOf(s)) || g.running || g.members.size >= PARTY_SIZE - 1 || !groups.has(g.leaderTid)) return err('Группа недоступна');
    g.members.set(tidOf(s), s.username);
    groupOf.set(tidOf(s), g.leaderTid);
    push(g.leaderTid);
    push(tidOf(s));
    broadcastList();
  });

  safeOn('farm2sGroupKick', ({ memberId } = {}) => {
    const g = groups.get(tidOf(s));
    if (!g || g.running || !g.members.has(String(memberId))) return;
    g.members.delete(String(memberId));
    groupOf.delete(String(memberId));
    push(String(memberId), 'kicked');
    push(tidOf(s));
    broadcastList();
  });

  safeOn('farm2sGroupLeave', () => _leave(tidOf(s)));

  safeOn('farm2sGroupStart', async () => {
    const g = groups.get(tidOf(s));
    if (!g || g.running) return;
    if (g.members.size < PARTY_SIZE - 1) return err(`Нужна полная группа из ${PARTY_SIZE} человек`);
    const all = [g.leaderTid, ...g.members.keys()];
    const sessions = all.map(_sessionOfTid);
    if (sessions.some(x => !x)) return err('Участник отключился');
    for (const ss of sessions) {
      const why = await tx(t => _whyNot(ss, t)).catch(() => 'Ошибка, попробуйте ещё раз');
      if (why) return err(`${ss.username}: ${why}`);
    }
    if (!groups.has(g.leaderTid) || g.running) return;
    g.running = true;
    g.missing.clear();
    broadcastList();
    for (const ss of sessions) {
      try { ss.socket.data._forceEnterLocation?.('farmEliteSeason'); } catch (e) { console.error('[farm2s:start]', e.message); }
      ss.socket.emit('farm2sStarted', {});
      push(tidOf(ss));
    }
  });

  // До старта отключение — выход из группы (как в Элитной зоне); в зоне —
  // место держит сторож (GRACE_MS).
  s.socket.on('disconnect', () => {
    if (!s.authed) return;
    const tid = tidOf(s);
    const leader = groupOf.get(tid);
    const g = leader && groups.get(leader);
    if (g && !g.running) _leave(tid);
  });
}

module.exports = { register, init, stateFor, PARTY_SIZE };
