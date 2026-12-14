'use strict';
// ── Подземелье опыта: лобби группы и запуск ─────────────────────────────────
// Лобби — то же, что у Элитной фарм-зоны (handlers2/coop.js, farm2Group*):
// создать / вступить / выгнать / выйти / начать. Начать может только лидер
// полной группы из XPD_PARTY_SIZE человек. Состояние — server/game/xpdungeon.js.

const { XPD_PARTY_SIZE, XPD_ENTRY_LEVEL, XPD_DURATION_S, XPD_XP_PER_KILL, XPD_MOB_LEVEL, XPD_MOBS, XPD_RESPAWN_S, XPD_DAILY_ATTEMPTS } =
  require('../../shared/definitions');
const { FLOOR_IDS } = require('../game/floors');

module.exports = function registerXpDungeon(s, safeOn, deps) {
  const { io, modes, parties, playerParty, _removeFromParty, _returnToHub } = deps;
  const err = msg => s.socket.emit('xpdError', { msg });

  const sessionOf = sid => (deps.sessionForSocketId ? deps.sessionForSocketId(sid) : null)
    || (io.sockets.sockets.get(sid)?.data?.session) || null;
  const levelOfSid = sid => {
    const ss = sessionOf(sid);
    const p = ss && ss.room && ss.room.players.get(sid);
    return (p && p.lvl) || 1;
  };

  // Почему этот сокет не может в лобби/забег прямо сейчас (текст) или null.
  function busyWhy(sid) {
    const m = modes;
    if (m._xpd.has(sid)) return 'Вы уже в Подземелье опыта';
    if (m._a3 && (m._a3.queue.has(sid) || (m._a3.live && m._a3.teams.has(sid)))) return 'на Арене Хаоса';
    if (m._race10 && (m._race10.queue.has(sid) || (m._race10.live && m._race10.alive.has(sid)))) return 'в Кровавой Башне';
    if (m._fear && m._fear.has(sid)) return 'в Страхе';
    if ((m._coop && m._coop.has(sid)) || (m._coopGroupOf && m._coopGroupOf.has(sid))) return 'в Сотрудничестве';
    if ((m._farm2 && m._farm2.has(sid)) || (m._farm2GroupOf && m._farm2GroupOf.has(sid))) return 'в Элитной фарм-зоне';
    return null;
  }

  const NO_ATTEMPT = 'Попытка на сегодня уже использована';

  async function precheck() {
    if (!s.authed || !s.room) return 'Выберите персонажа';
    if (!s.room.players.get(s.socket.id)) return 'Выберите персонажа';
    const busy = busyWhy(s.socket.id);
    if (busy) return busy.startsWith('Вы') ? busy : `Вы сейчас ${busy}`;
    if (levelOfSid(s.socket.id) < XPD_ENTRY_LEVEL) return `Нужен ${XPD_ENTRY_LEVEL} уровень`;
    if (await modes.attemptsLeft(s.socket.id, 'xpd') <= 0) return NO_ATTEMPT;
    return null;
  }

  const stateNow = async () => {
    const run = modes._xpd.get(s.socket.id);
    return {
      entryLevel: XPD_ENTRY_LEVEL, partySize: XPD_PARTY_SIZE, durationS: XPD_DURATION_S,
      xpPerKill: XPD_XP_PER_KILL, mobLevel: XPD_MOB_LEVEL, mobs: XPD_MOBS, respawnS: XPD_RESPAWN_S,
      maxAttempts: XPD_DAILY_ATTEMPTS, attemptsLeft: Math.max(0, await modes.attemptsLeft(s.socket.id, 'xpd')),
      inRun: !!run, endsAt: run ? run.endsAt : null, now: Date.now(),
    };
  };

  safeOn('xpdSync', async () => {
    s.socket.emit('xpdState', await stateNow());
    s.socket.emit('xpdGroupState', modes._xpdGroupStateFor(s.socket.id));
    s.socket.emit('xpdGroupList', { groups: modes._xpdGroupOpenList() });
  });

  safeOn('xpdGroupCreate', async () => {
    if (modes._xpdGroupOf.has(s.socket.id)) return;
    const why = await precheck();
    if (why) return err(why);
    if (modes._xpdGroupOf.has(s.socket.id)) return;
    modes._xpdGroups.set(s.socket.id, { leaderName: s.username, members: new Map() });
    modes._xpdGroupOf.set(s.socket.id, s.socket.id);
    modes._xpdGroupPush(s.socket.id);
    modes._xpdGroupBroadcastList();
  });

  safeOn('xpdGroupJoin', async ({ leaderId } = {}) => {
    if (!leaderId || typeof leaderId !== 'string' || modes._xpdGroupOf.has(s.socket.id)) return;
    if (!modes._xpdGroups.get(leaderId)) return err('Группа недоступна');
    const why = await precheck();
    if (why) return err(why);
    // Перепроверка после ожидания базы: место могли занять, группу — распустить.
    const g = modes._xpdGroups.get(leaderId);
    if (modes._xpdGroupOf.has(s.socket.id)) return;
    if (!g || g.members.size >= XPD_PARTY_SIZE - 1 || !io.sockets.sockets.get(leaderId)) return err('Группа недоступна');
    g.members.set(s.socket.id, s.username);
    modes._xpdGroupOf.set(s.socket.id, leaderId);
    modes._xpdGroupPush(leaderId);
    modes._xpdGroupPush(s.socket.id);
    modes._xpdGroupBroadcastList();
  });

  safeOn('xpdGroupKick', ({ memberId } = {}) => {
    const g = modes._xpdGroups.get(s.socket.id);
    if (!g || !memberId || !g.members.has(memberId)) return;
    g.members.delete(memberId);
    modes._xpdGroupOf.delete(memberId);
    modes._xpdGroupPush(memberId, 'kicked');
    modes._xpdGroupPush(s.socket.id);
    modes._xpdGroupBroadcastList();
  });

  safeOn('xpdGroupLeave', () => { modes._xpdGroupDrop(s.socket.id); s.socket.emit('xpdGroupState', { inGroup: false }); });

  safeOn('xpdGroupStart', async () => {
    if (!s.authed || modes._xpd.has(s.socket.id) || modes._xpdStarting.has(s.socket.id)) return;
    const g = modes._xpdGroups.get(s.socket.id);
    if (!g) return;
    modes._xpdStarting.add(s.socket.id);
    try { await startRun(g); } finally { modes._xpdStarting.delete(s.socket.id); }
  });

  async function startRun(g) {
    const memberIds = [...g.members.keys()];
    if (memberIds.length < XPD_PARTY_SIZE - 1) return err(`Нужна полная группа из ${XPD_PARTY_SIZE} человек`);
    const memberSockets = memberIds.map(id => io.sockets.sockets.get(id));
    const vanished = memberIds.filter((id, i) => !memberSockets[i]);
    if (vanished.length) {
      vanished.forEach(id => { g.members.delete(id); modes._xpdGroupOf.delete(id); });
      modes._xpdGroupPush(s.socket.id);
      modes._xpdGroupBroadcastList();
      return err('Участник отключился');
    }
    const allIds = [s.socket.id, ...memberIds];
    const allNames = [s.username, ...memberIds.map(id => g.members.get(id))];
    // Кто-то за это время ушёл в другое событие, понизился (нет) или
    // оказался с кармой — назвать его, группу не трогать.
    for (let i = 0; i < allIds.length; i++) {
      const sid = allIds[i];
      const ss = sessionOf(sid);
      if (!ss || !ss.room || !ss.room.players.get(sid)) return err(`${allNames[i]}: не выбран персонаж`);
      const busy = busyWhy(sid);
      if (busy) return err(`${allNames[i]} сейчас ${busy.replace(/^Вы уже в /, 'в ')}`);
      if (levelOfSid(sid) < XPD_ENTRY_LEVEL) return err(`${allNames[i]}: нужен ${XPD_ENTRY_LEVEL} уровень`);
      if (ss.karma > 0) return err(`${allNames[i]}: на персонаже карма`);
    }
    // Попытка дня — у каждого. Сначала спросить всех, потом списать; не
    // списалось у кого-то (или вход сорвался) — вернуть уже списанные.
    const left = await Promise.all(allIds.map(sid => modes.attemptsLeft(sid, 'xpd')));
    const spentIdx = left.findIndex(n => n <= 0);
    if (spentIdx !== -1) {
      return err(spentIdx === 0 ? NO_ATTEMPT : `У ${allNames[spentIdx]} попытка на сегодня уже использована`);
    }
    // Пока ждали базу, группа могла измениться.
    if (modes._xpdGroups.get(s.socket.id) !== g || g.members.size !== XPD_PARTY_SIZE - 1
        || memberIds.some(id => !g.members.has(id) || !io.sockets.sockets.get(id))) {
      return err('Состав группы изменился — нажмите ещё раз');
    }
    const taken = [];
    for (let i = 0; i < allIds.length; i++) {
      if (await modes.takeAttempt(allIds[i], 'xpd')) { taken.push(allIds[i]); continue; }
      await Promise.all(taken.map(sid => modes.refundAttempt(sid, 'xpd')));
      return err(i === 0 ? NO_ATTEMPT : `У ${allNames[i]} попытка на сегодня уже использована`);
    }

    {
      // Пати ровно из этой пятёрки — опыт за убийство идёт тем, кто рядом.
      allIds.forEach(sid => {
        const old = playerParty.get(sid);
        if (old) _removeFromParty(old, sid);
      });
      const partyId = allIds.join('_');
      const partyMap = new Map();
      allIds.forEach((sid, i) => partyMap.set(sid, allNames[i]));
      parties.set(partyId, partyMap);
      allIds.forEach(sid => playerParty.set(sid, partyId));
      partyMap.forEach((_, mid) => {
        const others = [];
        partyMap.forEach((name, oid) => { if (oid !== mid) others.push({ id: oid, name }); });
        io.to(mid).emit('partyUpdated', { members: others });
      });

      const allSockets = [s.socket, ...memberSockets];
      const run = modes._xpdLaunch(allIds, allSockets);
      if (!run) {
        await Promise.all(taken.map(sid => modes.refundAttempt(sid, 'xpd')));
        allSockets.forEach(sk => sk.emit('xpdError', { msg: 'Не удалось войти — попробуйте ещё раз' }));
        return;
      }
      modes._xpdGroups.delete(s.socket.id);
      allIds.forEach(sid => modes._xpdGroupOf.delete(sid));
      modes._xpdGroupBroadcastList();
      allSockets.forEach((sk, i) => {
        const p = run.room.players.get(allIds[i]);
        sk.emit('xpdStarted', { x: run.spots[i].x, y: run.spots[i].y, hp: p?.maxHp, endsAt: run.endsAt, now: Date.now(),
          attemptsLeft: Math.max(0, left[i] - 1) });
      });
    }
  }

  // Окно итога закрыто: забег уже снят, игрок в городе — клиенту догнать.
  safeOn('xpdReturn', () => {
    if (!(s.floor === FLOOR_IDS.hub || (s.floor === FLOOR_IDS.xpDungeon && !modes._xpd.has(s.socket.id)))) return;
    const spot = _returnToHub(s.socket.id);
    if (spot) s.socket.emit('deathBattleReturned', spot);
  });
};
