#!/usr/bin/env node
'use strict';
// ── Подземелье опыта: лобби на 5, 5 минут, 5000 опыта, без дропа ────────────
//
//   DATABASE_URL=... node dev/xpdungeon-check.js
//
// Заказ: «Сделай новое событие Подземелье опыта, монстры 45 уровня, дают 5000
// опыта, войти можно собрав пати 5 человек, собирается как в других событиях.
// Даётся 5 минут, на локации 100 монстров и респавн 4 секунды, дропа нет».
// и позже: «Сделай подземелье опыта 1 попытка в день и увеличь время до 10 минут».
//
// Ниже шапка dev/modes-check.js (вход настоящими сокетами на поднятый сервер).
//
// Boots the real server and drives it with real socket.io clients, because the
// modes are the one part of this rewrite whose bodies were kept verbatim —
// which means the risk is not in their logic but in everything AROUND them
// having moved underneath. Every closure they call was a different function an
// hour ago: the room lookup, the return-to-hub, the daily attempt, the level
// gate, the party.
//
// So this asks the questions a repository test cannot:
//
//   * does a mode's registration actually refuse someone below the level, now
//     that the level comes from the room rather than from a client blob?
//   * does a daily attempt get SPENT, in the database, and does the second
//     attempt see the first one?
//   * does a party form, and does leaving it end the run it gated?
//   * does forceFloor move a player into an instanced room without leaving a
//     copy of them in the old one?
//
// The scheduled modes (3v3, the race, the death battle) open on real clock
// windows, so their registration is exercised by asserting the REFUSAL and its
// reason rather than by waiting up to an hour for a window.

const io = require('socket.io-client');
const crypto = require('crypto');

const PORT = Number(process.env.XPD_PORT || 3137);
process.env.PORT = String(PORT);
// This process must not reach the operators' bot. It boots the real server,
// and boot() starts the workers: a second getUpdates poll takes the withdrawal
// buttons away from the live server, and the deposit scanner would be aimed at
// a wallet holding real money. dev/sync.sh sets these too — both, because a
// run started any other way has to be just as safe.
process.env.OPS_LIVE = '0';
process.env.NODE_ENV = 'test';
process.env.TG_BOT_TOKEN = process.env.TG_BOT_TOKEN || 'test:token';

const { pool, close } = require('../server/db');
const app = require('../server/app');
const { wipeItemsAll } = require('./fixtures');

let pass = 0, fail = 0; const failures = [];
function ok(c, name, detail) {
  if (c) { pass++; console.log(`  \x1b[32mPASS\x1b[0m  ${name}`); }
  else { fail++; failures.push(name); console.log(`  \x1b[31mFAIL\x1b[0m  ${name}${detail ? ` — ${detail}` : ''}`); }
}
const eq = (a, b, n) => ok(a === b, n, `очікував ${JSON.stringify(b)}, отримав ${JSON.stringify(a)}`);

const TAG = 'xpd-' + String(process.pid).slice(-5);
const made = [];

// The same initData shape server/security.js verifies, signed with the token
// this process is running under — the login path is not what is under test.
function initDataFor(id, username) {
  const user = JSON.stringify({ id, first_name: username, username });
  const params = { auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'AA', user };
  const check = Object.keys(params).sort().map(k => `${k}=${params[k]}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(process.env.TG_BOT_TOKEN).digest();
  const hash = crypto.createHmac('sha256', secret).update(check).digest('hex');
  return new URLSearchParams({ ...params, hash }).toString();
}

const once = (sock, ev, ms = 4000) => new Promise((res, rej) => {
  const to = setTimeout(() => rej(new Error(`таймаут очікування '${ev}'`)), ms);
  sock.once(ev, d => { clearTimeout(to); res(d); });
});
const maybe = (sock, ev, ms = 1200) => once(sock, ev, ms).catch(() => null);
const wait = ms => new Promise(r => setTimeout(r, ms));

async function connectAs(tgId, username) {
  const sock = io(`http://127.0.0.1:${PORT}`, { transports: ['websocket'], forceNew: true });
  await once(sock, 'connect');
  sock.emit('loginTelegramWebApp', { initData: initDataFor(tgId, username) });
  const auth = await once(sock, 'authOk', 8000);
  const { rows } = await pool().query('SELECT id FROM players WHERE telegram_id = $1', [String(tgId)]);
  const pid = Number(rows[0].id);
  made.push(pid);
  sock.emit('selectChar', { type: 'deathknight' });
  await once(sock, 'gameStart', 8000);
  return { sock, pid, auth };
}

const setLevel = (pid, lvl) => pool().query(
  'UPDATE player_progress SET lvl = $2 WHERE player_id = $1', [pid, lvl]);


async function main() {
  console.log(`\nxpdungeon-check  (${TAG})\n`);
  const D = require('../shared/definitions');
  const { generateFarmZone2 } = require('../server/game/dungeon');
  const { FLOOR_IDS } = require('../server/game/floors');

  console.log('  ── карта ──');
  {
    const m = generateFarmZone2({ xp: true });
    eq(m.enemies.length, 100, 'на локации 100 монстров');
    ok(m.enemies.every(e => e.rlvl === 45), 'все 45 уровня');
    ok(m.enemies.every(e => e.xp === 5000), 'каждый даёт 5000 опыта');
    ok(m.enemies.every(e => e.respawnS === 4), 'возрождение через 4 с');
    ok(m.enemies.every(e => e.xpDungeon && !e.farmZone2 && e.gold === 0), 'флаг xpDungeon, золота нет');
    eq(D.calcGoldDrop(m.enemies[0]), 0, 'calcGoldDrop = 0');
    ok(JSON.stringify(m.grid) === JSON.stringify(generateFarmZone2().grid), 'геометрия = Элитной зоне (готовый рендер)');
    eq(FLOOR_IDS.xpDungeon, 31, 'свой этаж 31');
    eq(D.XPD_PARTY_SIZE, 5, 'группа из 5');
    eq(D.XPD_DURATION_S, 600, '10 минут');
    eq(D.XPD_DAILY_ATTEMPTS, 1, '1 попытка в день');
  }

  await app.boot();
  console.log('');
  const modesRt = require('../server/modes').modes;

  const TG = [900000101, 900000102, 900000103, 900000104, 900000105];
  const pre = [];
  for (let i = 0; i < 5; i++) pre.push(await connectAs(TG[i], `${TAG}_${i}`));
  for (const c of pre) await setLevel(c.pid, 50);
  await setLevel(pre[4].pid, 30);
  pre.forEach(c => c.sock.disconnect());
  await wait(300);
  const P = [];
  for (let i = 0; i < 5; i++) P.push(await connectAs(TG[i], `${TAG}_${i}`));
  await pool().query('DELETE FROM player_daily WHERE player_id = ANY($1)', [P.map(c => c.pid)]);

  console.log('  ── лобби ──');
  P[0].sock.emit('xpdSync');
  const st = await once(P[0].sock, 'xpdState');
  ok(st.partySize === 5 && st.xpPerKill === 5000 && st.durationS === 600 && st.maxAttempts === 1 && st.attemptsLeft === 1 && st.mobs === 100,
    `xpdState отдаёт условия (${JSON.stringify(st)})`);

  P[0].sock.emit('xpdGroupCreate');
  const g0 = await once(P[0].sock, 'xpdGroupState');
  ok(g0.inGroup && g0.isLeader && g0.maxMembers === 4, 'лидер создал группу на 5');

  P[4].sock.emit('xpdGroupJoin', { leaderId: P[0].sock.id });
  const low = await maybe(P[4].sock, 'xpdError');
  ok(!!low && /45/.test(low.msg), `30 уровень не пускает (${low && low.msg})`);

  for (let i = 1; i < 4; i++) {
    P[i].sock.emit('xpdGroupJoin', { leaderId: P[0].sock.id });
    const gi = await once(P[i].sock, 'xpdGroupState');
    ok(gi.inGroup && !gi.isLeader, `участник ${i} вступил`);
  }
  P[0].sock.emit('xpdGroupStart');
  const notFull = await maybe(P[0].sock, 'xpdError');
  ok(!!notFull && /5/.test(notFull.msg), `неполная группа не стартует (${notFull && notFull.msg})`);

  // пятый — с подходящим уровнем
  P[4].sock.disconnect();
  await setLevel(P[4].pid, 50);
  await wait(300);
  P[4] = await connectAs(TG[4], `${TAG}_4`);
  P[4].sock.emit('xpdGroupJoin', { leaderId: P[0].sock.id });
  const g4 = await once(P[4].sock, 'xpdGroupState');
  ok(g4.inGroup, 'пятый вступил');

  console.log('  ── запуск ──');
  const starts = P.map(c => once(c.sock, 'xpdStarted', 6000).catch(() => null));
  P[0].sock.emit('xpdGroupStart');
  const got = await Promise.all(starts);
  ok(got.every(Boolean), 'всех пятерых перенесло');
  const run = modesRt._xpd.get(P[0].sock.id);
  ok(!!run && P.every(c => modesRt._xpd.get(c.sock.id) === run), 'один забег на всех');
  const left = run ? run.endsAt - Date.now() : 0;
  ok(left > 595000 && left <= 600000, `таймер 10 минут (${Math.round(left / 1000)} с)`);
  ok(got.every(x => x && x.attemptsLeft === 0), 'клиенту: попыток осталось 0');
  {
    const { rows } = await pool().query(`SELECT count(*)::int n FROM player_daily WHERE mode='xpd' AND used=1 AND day=CURRENT_DATE AND player_id = ANY($1)`, [P.map(c => c.pid)]);
    eq(rows[0].n, 5, 'попытка списана у всех пятерых');
  }
  ok(run && run.room.floor === FLOOR_IDS.xpDungeon, 'комната этажа Подземелья опыта');
  ok(P.every(c => run.room.players.has(c.sock.id)), 'все пятеро в комнате');
  eq(run && run.room.enemies.filter(e => e.hp > 0).length, 100, 'в комнате 100 живых монстров');
  const party = require('../server/party');
  const pid0 = party.playerParty.get(P[0].sock.id);
  ok(!!pid0 && P.every(c => party.playerParty.get(c.sock.id) === pid0), 'собрана пати из пятерых');

  console.log('  ── награда за убийство ──');
  {
    const xpOf = async pid => Number((await pool().query('SELECT xp, lvl FROM player_progress WHERE player_id=$1', [pid])).rows[0].xp);
    const before = await Promise.all(P.map(c => xpOf(c.pid)));
    const e = run.room.enemies.find(x => x.hp > 0);
    // всех ставим рядом с монстром, монстра — на 1 хп
    P.forEach(c => { const p = run.room.players.get(c.sock.id); p.x = e.x + 30; p.y = e.y; });
    e.hp = 1;
    const rewards = P.map(c => once(c.sock, 'killReward', 6000).catch(() => null));
    // удар через обычный обработчик атаки
    P[0].sock.emit('attack', { enemyId: e.id });
    const r = await Promise.all(rewards);
    ok(r[0] && r[0].xp >= 5000, `убийце >= 5000 опыта (${r[0] && r[0].xp})`);
    ok(r.slice(1).every(x => x && x.xp >= 5000), `каждому рядом >= 5000, без деления (${r.map(x => x && x.xp).join(',')})`);
    ok(r[0] && !r[0].gold && !(r[0].items || []).length && !r[0].nexum, 'ни золота, ни дропа, ни Liberty');
    const after = await Promise.all(P.map(c => xpOf(c.pid)));
    ok(after.every((v, i) => v !== before[i]), `опыт записан в базу всем пятерым (${before.join(',')} → ${after.join(',')})`);
    // возрождение через 4 с
    await wait(500);
    ok(e.hp <= 0, 'монстр мёртв');
    await wait(4500);
    ok(e.hp === e.maxHp, `через 4 с возродился (hp ${e.hp}/${e.maxHp})`);
  }

  console.log('  ── уход одного не ломает забег ──');
  {
    P[4].sock.disconnect();
    await wait(400);
    ok(!modesRt._xpd.has(P[4].sock.id) && P.slice(0, 4).every(c => modesRt._xpd.get(c.sock.id) === run),
      'отключившийся снят, остальные внутри');
  }

  console.log('  ── время вышло ──');
  {
    const fins = P.slice(0, 4).map(c => once(c.sock, 'xpdFinished', 6000).catch(() => null));
    clearTimeout(run.timer);
    run.timer = setTimeout(() => {}, 1);
    // как по таймеру
    run.ids.filter(id => modesRt._xpd.get(id) === run).forEach(id => modesRt._xpdFinish(id, 'time'));
    const f = await Promise.all(fins);
    ok(f.every(x => x && x.reason === 'time'), 'всем пришло xpdFinished/time');
    ok(P.slice(0, 4).every(c => !modesRt._xpd.has(c.sock.id)), 'забег снят');
    await wait(300);
    const { rows } = await pool().query('SELECT 1');
    ok(rows.length === 1, 'база жива');
  }

  console.log('  ── вторая попытка за день ──');
  {
    P[1].sock.emit('xpdGroupCreate');
    const e2 = await maybe(P[1].sock, 'xpdError');
    ok(!!e2 && /попытка/i.test(e2.msg), `повторно создать группу нельзя (${e2 && e2.msg})`);
    P[2].sock.emit('xpdSync');
    const st2 = await once(P[2].sock, 'xpdState');
    eq(st2.attemptsLeft, 0, 'xpdState: попыток 0');
  }

  console.log('  ── прямой вход закрыт ──');
  {
    P[1].sock.emit('enterLocation', { target: 'xpDungeon' });
    const den = await maybe(P[1].sock, 'locationError', 2000) || await maybe(P[1].sock, 'enterLocationDenied', 500);
    ok(!!den, 'enterLocation на этаж отказан');
  }

  P.forEach(c => c.sock.disconnect());
  await wait(200);
}

async function cleanup() {
  const q = (s, p) => pool().query(s, p).catch(() => {});
  if (made.length) {
    // Предметы — ТЕМИ Ж ДВЕРИМА, якими їх видали. Сирий DELETE лишав у
    // item_ledger видачу без рядків, і нічна звірка справедливо кричала
    // про розходження — 216 пар 27 серпня, усі до одної тестові.
    await wipeItemsAll(made);
    for (const t of ['player_skills', 'player_vip', 'player_prefs', 'player_daily',
                     'player_season', 'player_progress', 'pvp_history', 'ledger', 'balances']) {
      await q(`DELETE FROM ${t} WHERE player_id = ANY($1)`, [made]);
    }
    await q('DELETE FROM players WHERE id = ANY($1)', [made]);
  }
  try { await app.shutdown('test', { exit: false }); } catch { /* already down */ }
}

main()
  .catch(err => { fail++; failures.push('НЕОБРОБЛЕНА ПОМИЛКА'); console.error('\n', err); })
  .finally(async () => {
    await cleanup();
    await close().catch(() => {});
    console.log(`\n  ${pass} пройшло, ${fail} впало`);
    if (failures.length) console.log('  впали: ' + failures.join(' · '));
    process.exit(fail ? 1 : 0);
  });
