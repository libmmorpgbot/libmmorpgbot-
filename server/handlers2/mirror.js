'use strict';
// ── Зеркальный зал: лобби и вход ────────────────────────────────────────────
// Лобби — как у Подземелья опыта (handlers2/xpdungeon.js): создать / вступить /
// выгнать / выйти / начать. Начать может только лидер полной группы из
// MIRROR_PARTY_SIZE человек; все должны стоять в городе, иметь
// MIRROR_ENTRY_LEVEL и попытку дня — иначе отказ с именем того, кто не может.
// Попытка списывается у каждого. Бой — server/game/mirror.js.

const { MIRROR_ENTRY_LEVEL, MIRROR_PARTY_SIZE, MIRROR_DAILY_ATTEMPTS, MIRROR_TIME_LIMIT_S, MIRROR_ROUNDS } =
  require('../../shared/definitions');
const { FLOOR_IDS } = require('../game/floors');

module.exports = function registerMirror(s, safeOn, deps) {
  const { io, modes, _returnToHub } = deps;
  const err = msg => s.socket.emit('mirrorError', { msg });
  const NO_ATTEMPT = 'Попытки на сегодня закончились';

  const sessionOf = sid => (deps.sessionForSocketId ? deps.sessionForSocketId(sid) : null)
    || (io.sockets.sockets.get(sid)?.data?.session) || null;
  const playerOf = sid => {
    const ss = sessionOf(sid);
    return ss && ss.room ? ss.room.players.get(sid) : null;
  };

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

  // Можно ли этому сокету в лобби прямо сейчас (текст отказа или null).
  async function precheck() {
    if (!s.authed || !s.room) return 'Выберите персонажа';
    const p = playerOf(s.socket.id);
    if (!p || !p.type) return 'Выберите персонажа';
    const busy = busyWhy(s.socket.id);
    if (busy) return `Вы сейчас ${busy}`;
    if ((p.lvl || 1) < MIRROR_ENTRY_LEVEL) return `Нужен ${MIRROR_ENTRY_LEVEL} уровень`;
    if (await modes.attemptsLeft(s.socket.id, 'mirror') <= 0) return NO_ATTEMPT;
    return null;
  }

  const stateNow = async () => {
    const run = modes._mir.get(s.socket.id);
    return {
      entryLevel: MIRROR_ENTRY_LEVEL, partySize: MIRROR_PARTY_SIZE, maxAttempts: MIRROR_DAILY_ATTEMPTS,
      attemptsLeft: s.authed ? Math.max(0, await modes.attemptsLeft(s.socket.id, 'mirror')) : 0,
      timeLimitS: MIRROR_TIME_LIMIT_S,
      rounds: MIRROR_ROUNDS.map(r => ({ atk: r.atk, hp: r.hp, reward: r.reward })),
      ...(run ? modes._mirPublic(run) : { inRun: false }),
    };
  };

  safeOn('mirrorSync', async () => {
    if (!s.authed) return;
    s.socket.emit('mirrorState', await stateNow());
    s.socket.emit('mirrorGroupState', modes._mirGroupStateFor(s.socket.id));
    s.socket.emit('mirrorGroupList', { groups: modes._mirGroupOpenList() });
  });

  safeOn('mirrorGroupCreate', async () => {
    if (modes._mirGroupOf.has(s.socket.id)) return;
    const why = await precheck();
    if (why) return err(why);
    if (modes._mirGroupOf.has(s.socket.id)) return;
    modes._mirGroups.set(s.socket.id, { leaderName: s.username, members: new Map() });
    modes._mirGroupOf.set(s.socket.id, s.socket.id);
    modes._mirGroupPush(s.socket.id);
    modes._mirGroupBroadcastList();
  });

  safeOn('mirrorGroupJoin', async ({ leaderId } = {}) => {
    if (!leaderId || typeof leaderId !== 'string' || modes._mirGroupOf.has(s.socket.id)) return;
    if (!modes._mirGroups.get(leaderId)) return err('Группа недоступна');
    const why = await precheck();
    if (why) return err(why);
    // Перепроверка после ожидания базы: место могли занять, группу — распустить.
    const g = modes._mirGroups.get(leaderId);
    if (modes._mirGroupOf.has(s.socket.id)) return;
    if (!g || g.members.size >= MIRROR_PARTY_SIZE - 1 || !io.sockets.sockets.get(leaderId)) return err('Группа недоступна');
    g.members.set(s.socket.id, s.username);
    modes._mirGroupOf.set(s.socket.id, leaderId);
    modes._mirGroupPush(leaderId);
    g.members.forEach((_, mid) => modes._mirGroupPush(mid));
    modes._mirGroupBroadcastList();
  });

  safeOn('mirrorGroupKick', ({ memberId } = {}) => {
    const g = modes._mirGroups.get(s.socket.id);
    if (!g || !memberId || !g.members.has(memberId)) return;
    g.members.delete(memberId);
    modes._mirGroupOf.delete(memberId);
    modes._mirGroupPush(memberId, 'kicked');
    modes._mirGroupPush(s.socket.id);
    g.members.forEach((_, mid) => modes._mirGroupPush(mid));
    modes._mirGroupBroadcastList();
  });

  safeOn('mirrorGroupLeave', () => {
    const leaderId = modes._mirGroupOf.get(s.socket.id);
    modes._mirGroupDrop(s.socket.id);
    s.socket.emit('mirrorGroupState', { inGroup: false });
    const g = leaderId && leaderId !== s.socket.id && modes._mirGroups.get(leaderId);
    if (g) g.members.forEach((_, mid) => modes._mirGroupPush(mid));
  });

  safeOn('mirrorGroupStart', async () => {
    if (!s.authed || !s.room) return;
    const g = modes._mirGroups.get(s.socket.id);
    if (!g) return;
    const ids = [s.socket.id, ...g.members.keys()];
    if (ids.some(id => modes._mirStarting.has(id))) return;
    ids.forEach(id => modes._mirStarting.add(id));
    try { await startRun(g, ids); } finally { ids.forEach(id => modes._mirStarting.delete(id)); }
  });

  async function startRun(g, ids) {
    if (ids.length < MIRROR_PARTY_SIZE) return err(`Нужна полная группа из ${MIRROR_PARTY_SIZE} человек`);
    const names = [s.username || '', ...ids.slice(1).map(id => g.members.get(id))];
    const vanished = ids.filter(id => !io.sockets.sockets.get(id));
    if (vanished.length) {
      vanished.forEach(id => modes._mirGroupDrop(id));
      return err('Участник отключился');
    }
    for (let i = 0; i < ids.length; i++) {
      const sid = ids[i], who = i === 0 ? 'Вы' : names[i];
      const ss = sessionOf(sid);
      const p = playerOf(sid);
      if (!p || !p.type) return err(`${who}: не выбран персонаж`);
      const busy = busyWhy(sid);
      if (busy) return err(`${who} сейчас ${busy}`);
      if (ss.floor !== FLOOR_IDS.hub) return err(i === 0 ? 'Начать можно только из города' : `${names[i]} не в городе`);
      if ((p.lvl || 1) < MIRROR_ENTRY_LEVEL) return err(`${who}: нужен ${MIRROR_ENTRY_LEVEL} уровень`);
      if (!(p.hp > 0)) return err(`${who}: персонаж мёртв`);
    }
    // Попытка дня — у каждого. Сначала спросить всех, потом списать; не
    // списалось у кого-то (или вход сорвался) — вернуть уже списанные.
    const left = await Promise.all(ids.map(sid => modes.attemptsLeft(sid, 'mirror')));
    const spent = left.findIndex(n => n <= 0);
    if (spent !== -1) return err(spent === 0 ? NO_ATTEMPT : `У ${names[spent]} закончились попытки на сегодня`);
    // Пока ждали базу, группа могла измениться.
    if (modes._mirGroups.get(s.socket.id) !== g || g.members.size !== MIRROR_PARTY_SIZE - 1
        || ids.slice(1).some(id => !g.members.has(id) || !io.sockets.sockets.get(id) || busyWhy(id))) {
      return err('Состав группы изменился — нажмите ещё раз');
    }
    const taken = [];
    for (let i = 0; i < ids.length; i++) {
      if (await modes.takeAttempt(ids[i], 'mirror')) { taken.push(ids[i]); continue; }
      await Promise.all(taken.map(sid => modes.refundAttempt(sid, 'mirror')));
      return err(i === 0 ? NO_ATTEMPT : `У ${names[i]} закончились попытки на сегодня`);
    }
    const sockets = ids.map(id => io.sockets.sockets.get(id));
    const run = sockets.every(Boolean) ? modes._mirLaunch(ids, sockets) : null;
    if (!run) {
      await Promise.all(taken.map(sid => modes.refundAttempt(sid, 'mirror')));
      sockets.forEach(sk => sk && sk.emit('mirrorError', { msg: 'Не удалось войти — попробуйте ещё раз' }));
      return;
    }
    // Лобби своё дело сделало — тихо, без «группа распущена».
    modes._mirGroupDissolve(s.socket.id, null);
    sockets.forEach((sk, i) => {
      const p = run.room.players.get(ids[i]);
      sk.emit('mirrorGroupState', { inGroup: false });
      sk.emit('mirrorStarted', {
        x: run.spots[i].x, y: run.spots[i].y, hp: p && p.maxHp,
        ...modes._mirPublic(run), attemptsLeft: Math.max(0, left[i] - 1), size: ids.length,
      });
    });
  }

  // Выйти самому (кнопка в HUD) — домой; забег для остальных идёт дальше.
  safeOn('mirrorLeave', () => {
    if (!modes._mir.has(s.socket.id)) return;
    const spot = _returnToHub(s.socket.id);
    if (spot) s.socket.emit('deathBattleReturned', spot);
  });
};
