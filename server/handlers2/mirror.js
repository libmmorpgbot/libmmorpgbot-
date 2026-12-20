'use strict';
// ── Зеркальный зал: вход ────────────────────────────────────────────────────
// Отдельного лобби нет: входит текущая группа (party) целиком или один игрок.
// Нажать «Войти» может любой участник группы; все в сети участники должны
// стоять в городе, иметь MIRROR_ENTRY_LEVEL и попытку дня — иначе отказ с
// именем того, кто не может. Попытка списывается у каждого. Бой —
// server/game/mirror.js.

const { MIRROR_ENTRY_LEVEL, MIRROR_DAILY_ATTEMPTS, MIRROR_TIME_LIMIT_S, MIRROR_ROUNDS } =
  require('../../shared/definitions');
const { FLOOR_IDS } = require('../game/floors');

module.exports = function registerMirror(s, safeOn, deps) {
  const { io, modes, parties, playerParty, _returnToHub } = deps;
  const err = msg => s.socket.emit('mirrorError', { msg });
  const NO_ATTEMPT = 'Попытка на сегодня уже использована';

  const sessionOf = sid => (deps.sessionForSocketId ? deps.sessionForSocketId(sid) : null)
    || (io.sockets.sockets.get(sid)?.data?.session) || null;

  function busyWhy(sid) {
    const m = modes;
    if (m._mir.has(sid)) return 'в Зеркальном зале';
    if (m._xpd && m._xpd.has(sid)) return 'в Подземелье опыта';
    if (m._a3 && (m._a3.queue.has(sid) || (m._a3.live && m._a3.teams.has(sid)))) return 'на Арене Хаоса';
    if (m._race10 && (m._race10.queue.has(sid) || (m._race10.live && m._race10.alive.has(sid)))) return 'в Кровавой Башне';
    if (m._fear && m._fear.has(sid)) return 'в Страхе';
    if (m._coop && m._coop.has(sid)) return 'в Сотрудничестве';
    if (m._farm2 && m._farm2.has(sid)) return 'в Элитной фарм-зоне';
    if (m._gbRoomOf && m._gbRoomOf(sid)) return 'у гильдийского босса';
    return null;
  }

  // Кто входит: вся группа (в сети) или один.
  function groupOf(sid) {
    const partyId = playerParty && playerParty.get(sid);
    const members = partyId && parties && parties.get(partyId);
    if (!members || !members.size) return [{ sid, name: s.username || '' }];
    const out = [];
    members.forEach((name, id) => { if (io.sockets.sockets.get(id)) out.push({ sid: id, name }); });
    if (!out.some(m => m.sid === sid)) out.unshift({ sid, name: s.username || '' });
    return out;
  }

  const stateNow = async () => {
    const run = modes._mir.get(s.socket.id);
    return {
      entryLevel: MIRROR_ENTRY_LEVEL, maxAttempts: MIRROR_DAILY_ATTEMPTS,
      attemptsLeft: s.authed ? Math.max(0, await modes.attemptsLeft(s.socket.id, 'mirror')) : 0,
      timeLimitS: MIRROR_TIME_LIMIT_S,
      rounds: MIRROR_ROUNDS.map(r => ({ atk: r.atk, hp: r.hp, reward: r.reward })),
      groupSize: groupOf(s.socket.id).length,
      ...(run ? modes._mirPublic(run) : { inRun: false }),
    };
  };

  safeOn('mirrorSync', async () => {
    if (!s.authed) return;
    s.socket.emit('mirrorState', await stateNow());
  });

  safeOn('mirrorStart', async () => {
    if (!s.authed || !s.room || modes._mirStarting.has(s.socket.id)) return;
    const group = groupOf(s.socket.id);
    const ids = group.map(m => m.sid);
    if (ids.some(id => modes._mirStarting.has(id))) return;
    ids.forEach(id => modes._mirStarting.add(id));
    try {
      for (const { sid, name } of group) {
        const who = sid === s.socket.id ? 'Вы' : name;
        const ss = sessionOf(sid);
        const p = ss && ss.room && ss.room.players.get(sid);
        if (!p || !p.type) return err(`${who}: не выбран персонаж`);
        const busy = busyWhy(sid);
        if (busy) return err(`${who} сейчас ${busy}`);
        if (ss.floor !== FLOOR_IDS.hub) return err(sid === s.socket.id ? 'Войти можно только из города' : `${name} не в городе`);
        if ((p.lvl || 1) < MIRROR_ENTRY_LEVEL) return err(`${who}: нужен ${MIRROR_ENTRY_LEVEL} уровень`);
        if (!(p.hp > 0)) return err(`${who}: персонаж мёртв`);
      }
      const left = await Promise.all(ids.map(sid => modes.attemptsLeft(sid, 'mirror')));
      const spent = left.findIndex(n => n <= 0);
      if (spent !== -1) return err(spent === 0 && ids[0] === s.socket.id ? NO_ATTEMPT : `У ${group[spent].name} попытка на сегодня уже использована`);
      // Пока ждали базу, кто-то мог уйти.
      if (ids.some(id => !io.sockets.sockets.get(id) || busyWhy(id))) return err('Состав группы изменился — нажмите ещё раз');
      const taken = [];
      for (let i = 0; i < ids.length; i++) {
        if (await modes.takeAttempt(ids[i], 'mirror')) { taken.push(ids[i]); continue; }
        await Promise.all(taken.map(sid => modes.refundAttempt(sid, 'mirror')));
        return err(`У ${group[i].name} попытка на сегодня уже использована`);
      }
      const sockets = ids.map(id => io.sockets.sockets.get(id));
      const run = sockets.every(Boolean) ? modes._mirLaunch(ids, sockets) : null;
      if (!run) {
        await Promise.all(taken.map(sid => modes.refundAttempt(sid, 'mirror')));
        sockets.forEach(sk => sk && sk.emit('mirrorError', { msg: 'Не удалось войти — попробуйте ещё раз' }));
        return;
      }
      sockets.forEach((sk, i) => {
        const p = run.room.players.get(ids[i]);
        sk.emit('mirrorStarted', {
          x: run.spots[i].x, y: run.spots[i].y, hp: p && p.maxHp,
          ...modes._mirPublic(run), attemptsLeft: Math.max(0, left[i] - 1), size: ids.length,
        });
      });
    } finally {
      ids.forEach(id => modes._mirStarting.delete(id));
    }
  });

  // Выйти самому (кнопка в HUD) — домой; забег для остальных идёт дальше.
  safeOn('mirrorLeave', () => {
    if (!modes._mir.has(s.socket.id)) return;
    const spot = _returnToHub(s.socket.id);
    if (spot) s.socket.emit('deathBattleReturned', spot);
  });
};
