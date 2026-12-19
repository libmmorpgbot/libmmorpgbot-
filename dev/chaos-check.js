#!/usr/bin/env node
'use strict';
// ── Арена Хаоса: матч целиком, живыми клиентами ─────────────────────────────
//
//   DATABASE_URL=postgres://...@127.0.0.1:5499/liberty PG_ALLOW_PLAINTEXT=1 \
//     node dev/chaos-check.js
//
// Поднимает настоящий сервер, сокращает часы режима (заморозка, раунд,
// бонусы), закрывает регистрацию вручную и проводит матч из четырёх игроков: равные статы, убийство → очко,
// лента и возрождение, подбор бонуса, места, сундук за первое место и его
// открытие.
const io = require('socket.io-client');
const crypto = require('crypto');

const PORT = Number(process.env.CHAOS_PORT || 3141);
process.env.PORT = String(PORT);
process.env.OPS_LIVE = '0';
process.env.NODE_ENV = 'test';
process.env.TG_BOT_TOKEN = process.env.TG_BOT_TOKEN || 'test:token';

// Часы режима — короче, до того как arena3.js их прочтёт.
const defs = require('../shared/definitions');
defs.CHAOS_FREEZE_MS = 1000;
defs.CHAOS_ROUND_MS = 15000;
defs.CHAOS_BONUS_EVERY_MS = 4000;
defs.CHAOS_RESPAWN_MS = 1000;

const { pool, close } = require('../server/db');
const app = require('../server/app');
const { modes } = require('../server/modes');
const world = require('../server/world');

let pass = 0, fail = 0;
function ok(c, name, detail) {
  if (c) { pass++; console.log(`  \x1b[32mPASS\x1b[0m  ${name}`); }
  else { fail++; console.log(`  \x1b[31mFAIL\x1b[0m  ${name}${detail ? ` — ${detail}` : ''}`); }
}
const TAG = 'ch' + String(process.pid).slice(-4);
const made = [];

function initDataFor(id, username) {
  const user = JSON.stringify({ id, first_name: username, username });
  const params = { auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'AA', user };
  const check = Object.keys(params).sort().map(k => `${k}=${params[k]}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(process.env.TG_BOT_TOKEN).digest();
  const hash = crypto.createHmac('sha256', secret).update(check).digest('hex');
  return new URLSearchParams({ ...params, hash }).toString();
}
const once = (sock, ev, ms = 6000) => new Promise((res, rej) => {
  const to = setTimeout(() => rej(new Error(`таймаут '${ev}'`)), ms);
  sock.once(ev, d => { clearTimeout(to); res(d); });
});
const wait = ms => new Promise(r => setTimeout(r, ms));

const CLASSES = ['deathknight', 'mage', 'ranger', 'assassin'];
async function connectAs(tgId, username, cls) {
  const sock = io(`http://127.0.0.1:${PORT}`, { transports: ['websocket'], forceNew: true });
  await once(sock, 'connect');
  sock.emit('loginTelegramWebApp', { initData: initDataFor(tgId, username) });
  await once(sock, 'authOk', 8000);
  const { rows } = await pool().query('SELECT id FROM players WHERE telegram_id = $1', [String(tgId)]);
  const pid = Number(rows[0].id);
  made.push(pid);
  sock.emit('selectChar', { type: cls });
  await once(sock, 'gameStart', 8000);
  const ev = { kill: [], dead: [], respawn: [], bonuses: [], taken: [], score: [] };
  sock.on('arena3Kill', d => ev.kill.push(d));
  sock.on('arena3Dead', d => ev.dead.push(d));
  sock.on('arena3Respawn', d => ev.respawn.push(d));
  sock.on('arena3Bonuses', d => ev.bonuses.push(d));
  sock.on('arena3BonusTaken', d => ev.taken.push(d));
  sock.on('arena3Score', d => ev.score.push(d));
  return { sock, pid, ev, name: username };
}

async function main() {
  console.log(`\nchaos-check  (${TAG})\n`);
  await app.boot();

  const P = [];
  for (let i = 0; i < 4; i++) P.push(await connectAs(910000100 + i + (process.pid % 1000) * 10, `${TAG}_${i}`, CLASSES[i]));
  // Разные уровни — на арене это не должно иметь значения.
  const lv = [20, 45, 80, 120];
  for (let i = 0; i < 4; i++) await pool().query('UPDATE player_progress SET lvl = $2 WHERE player_id = $1', [P[i].pid, lv[i]]);
  // Уровень в комнате читается из базы при входе — перезайти не нужно,
  // levelOf() в регистрации берёт уровень из комнаты: обновим и там.
  for (const fid of Object.values(world.FLOOR_IDS)) {
    const r = world.roomOf(fid);
    if (!r || !r.players) continue;
    P.forEach((p, i) => { const pp = r.players.get(p.sock.id); if (pp) pp.lvl = lv[i]; });
  }

  console.log('  ── запись ──');
  modes._a3OpenWindow(Date.now());
  const started = P.map(p => once(p.sock, 'arena3Started', 15000));
  for (const p of P) {
    p.sock.emit('arena3Register');
    const r = await Promise.race([once(p.sock, 'arena3Registered', 4000), once(p.sock, 'arena3Error', 4000).then(e => ({ err: e.msg }))]).catch(e => ({ err: e.message }));
    ok(r && r.registered, `${p.name} записан`, r && r.err);
  }
  ok(!modes._a3.live, 'до конца регистрации бой не начинается');
  modes._a3CloseWindow();
  const st = await Promise.all(started).catch(e => { ok(false, 'все попали на арену', e.message); return []; });
  if (st.length !== 4) return;
  ok(st.every(s => s.mode === 'chaos'), 'режим — chaos');
  ok(st.every(s => s.roster && s.roster.length === 4), 'в составе четверо');
  const spots = new Set(st.map(s => s.x + ',' + s.y));
  ok(spots.size === 4, 'каждый в своём зале', [...spots].join(' '));

  const room = world.roomOf(world.FLOOR_IDS.pvpArena);
  const stats = require('../server/db/repos/stats');
  const bms = P.map(p => {
    const rp = room.players.get(p.sock.id);
    return Math.round(stats.battlePower ? stats.battlePower({ level: rp.lvl, atk: rp.atk, def: rp.def, maxHp: rp.maxHp }) : rp.lvl * 50 + rp.atk * 5 + rp.def * 3 + rp.maxHp * 0.5);
  });
  ok(bms.every(b => Math.abs(b - 30000) <= 15), `у всех ~30 000 БМ (${bms.join(', ')})`);
  ok(P.every(p => room.players.get(p.sock.id).lvl === 60), 'у всех один уровень (60)');
  ok(P.every(p => (room.players.get(p.sock.id).cp || 0) === 0), 'CP на арене выключен');
  ok(st.every(s => s.eq && s.eq.maxHp === s.maxHp), 'клиенту пришли равные статы');

  // Удар до конца заморозки — отказ.
  const [A, B, C] = P;
  const ra = room.players.get(A.sock.id), rb = room.players.get(B.sock.id);
  ra.x = rb.x + 40; ra.y = rb.y;
  const hp0 = rb.hp;
  A.sock.emit('pvpAttack', { targetId: B.sock.id });
  await wait(250);
  ok(rb.hp === hp0, 'во время заморозки удар не проходит');

  await once(A.sock, 'arena3Fight', 4000).catch(() => null);
  console.log('  ── бой ──');
  // Защита после старта снимается ударом; бить, пока B не умрёт.
  const t0 = Date.now();
  let hits = 0;
  while (!A.ev.kill.length && Date.now() - t0 < 12000) {
    const rA = room.players.get(A.sock.id), rB = room.players.get(B.sock.id);
    if (rA && rB) { rA.x = rB.x + 40; rA.y = rB.y; }
    A.sock.emit('pvpAttack', { targetId: B.sock.id });
    hits++;
    await wait(120);
  }
  ok(A.ev.kill.length === 1, `убийство засчитано (${hits} ударов, ${((Date.now() - t0) / 1000).toFixed(1)} с)`);
  await wait(200);
  const k = C.ev.kill[0];
  ok(k && k.killer === A.name && k.victim === B.name, 'лента убийств пришла и третьему', JSON.stringify(k));
  ok(B.ev.dead.length === 1 && B.ev.dead[0].by === A.name, 'убитый знает, кто его убил');
  const lastScore = C.ev.score[C.ev.score.length - 1];
  ok(lastScore && lastScore.table[0].name === A.name && lastScore.table[0].kills === 1, 'табло: убийца первым, 1 очко');

  // Дебаффы с прошлой жизни не должны пережить возрождение.
  { const rBd = room.players.get(B.sock.id);
    if (rBd) { rBd._atkSlowPct = 0.3; rBd._atkSlowUntil = Date.now() + 60000; rBd._defDownPct = 0.3; rBd._defDownUntil = Date.now() + 60000; } }

  // Повторные удары по мёртвому — не очки.
  A.sock.emit('pvpAttack', { targetId: B.sock.id });
  await wait(200);
  ok(A.ev.kill.length === 1, 'по мёртвому очков нет');

  const resp = await once(B.sock, 'arena3Respawn', 4000).catch(() => null);
  ok(resp && resp.hp === resp.maxHp && resp.hp > 0, 'возрождение с полным здоровьем');
  const rB2 = room.players.get(B.sock.id);
  ok(rB2 && rB2.hp > 0 && rB2._chaosProtectUntil > Date.now(), 'и с защитой после возрождения');
  ok(rB2 && !(rB2._atkSlowUntil > Date.now()) && !(rB2._defDownUntil > Date.now()) && !rB2._atkSlowPct && !rB2._defDownPct,
    'и без дебаффов (замедление атаки, снижение защиты)');
  ok(resp && resp.cp === (rB2 && rB2.cp) && resp.maxCp != null, 'CP в пакете возрождения', JSON.stringify(resp));
  const hpB = rB2.hp;
  const rA2 = room.players.get(A.sock.id); rA2.x = rB2.x + 40; rA2.y = rB2.y;
  A.sock.emit('pvpAttack', { targetId: B.sock.id });
  await wait(200);
  ok(rB2.hp === hpB, 'под защитой урона нет');

  // 'respawn' от клиента в бою — не уводит из арены.
  B.sock.emit('respawn');
  await wait(300);
  ok(room.players.has(B.sock.id), 'клиентский respawn не уводит с арены');

  console.log('  ── бонусы ──');
  const bon = await new Promise(res => {
    const t = setInterval(() => { const all = [...modes._a3.bonuses.values()]; if (all.length) { clearInterval(t); res(all); } }, 100);
    setTimeout(() => { clearInterval(t); res([]); }, 6000);
  });
  ok(bon.length > 0, `бонусы появились (${bon.map(b => b.type).join(',')})`);
  ok(C.ev.bonuses.length > 0, 'клиенты о них узнали');
  if (bon.length) {
    const b = bon[0];
    const rc = room.players.get(C.sock.id);
    C.sock.emit('arena3Pickup', { id: b.id });
    await wait(200);
    ok(modes._a3.bonuses.has(b.id), 'издалека не подобрать');
    rc.x = b.x; rc.y = b.y;
    C.sock.emit('arena3Pickup', { id: b.id });
    const tk = await once(C.sock, 'arena3BonusTaken', 2000).catch(() => null);
    ok(tk && tk.type === b.type, `подобран: ${b.type}`);
    ok(!modes._a3.bonuses.has(b.id), 'и пропал с пола');
  }

  console.log('  ── итог ──');
  const results = await Promise.all(P.map(p => once(p.sock, 'arena3Result', 20000).catch(() => null)));
  ok(results.every(Boolean), 'итог пришёл всем');
  const rA = results[0];
  ok(rA && rA.place === 1 && rA.kills === 1, `первое место у убийцы (${rA && rA.place})`);
  ok(rA && rA.reward && rA.reward.chest === 'chest_legend', 'ему — Сундук Легенды', JSON.stringify(rA && rA.reward));
  const zero = results.filter(r => r && r.kills === 0);
  ok(zero.length === 3 && zero.every(r => r.reward && !r.reward.chest && r.reward.nexum === 10), 'без убийств — 10 Либерти, без сундука', JSON.stringify(zero.map(r => r.reward)));
  await wait(500);
  ok(!room.players.has(A.sock.id), 'после матча — с арены домой');

  console.log('  ── сундук ──');
  const { rows: inv } = await pool().query("SELECT id, item_id, qty FROM player_items WHERE player_id = $1 AND item_id = 'chest_legend'", [A.pid]);
  ok(inv.length === 1, 'сундук в инвентаре');
  const { rows: bal0 } = await pool().query("SELECT balance FROM balances WHERE player_id = $1 AND currency = 'nexum'", [A.pid]).catch(() => ({ rows: [] }));
  A.sock.emit('openLootBox', { id: 'chest_legend' });
  const opened = await Promise.race([once(A.sock, 'boxOpened', 5000), once(A.sock, 'openBoxError', 5000).then(e => ({ err: e }))]).catch(e => ({ err: e.message }));
  ok(opened && opened.contents && opened.contents.nexum === 100, 'сундук открылся: 100 Либерти', JSON.stringify(opened));
  const { rows: got } = await pool().query("SELECT item_id, qty FROM player_items WHERE player_id = $1 AND item_id = ANY($2::text[])", [A.pid, [...defs.CHEST_BUFF_POTION_IDS, 'star_shard', 'chest_legend']]);
  const q = Object.fromEntries(got.map(r => [r.item_id, Number(r.qty)]));
  ok(defs.CHEST_BUFF_POTION_IDS.every(id => q[id] === 5), 'все баф-зелья ×5', JSON.stringify(q));
  ok(q.star_shard === 50, '50 осколков');
  ok(!q.chest_legend, 'сундук израсходован');
  const { rows: bal1 } = await pool().query("SELECT balance FROM balances WHERE player_id = $1 AND currency = 'nexum'", [A.pid]).catch(() => ({ rows: [] }));
  if (bal0.length || bal1.length) ok(Number(bal1[0]?.balance || 0) - Number(bal0[0]?.balance || 0) === 100, 'баланс Либерти +100');

  console.log('  ── мало игроков ──');
  modes._a3OpenWindow(Date.now());
  for (const p of P.slice(0, 2)) { p.sock.emit('arena3Register'); await once(p.sock, 'arena3Registered', 4000).catch(() => null); }
  const err = once(P[0].sock, 'arena3Error', 4000).catch(() => null);
  modes._a3CloseWindow();
  const e = await err;
  ok(e && /Не набралось/.test(e.msg), `двоих мало — боя нет (${e && e.msg})`);
  ok(!modes._a3.live && modes._a3.queue.size === 0 && modes._a3.phase === 'idle', 'запись очищена, регистрация закрыта');

  P.forEach(p => p.sock.close());
}

main().catch(e => { console.error(e); fail++; }).finally(async () => {
  try {
    const db = require('../server/db');
    for (const pid of made) await db.pool().query('DELETE FROM players WHERE id = $1', [pid]).catch(() => {});
  } catch (_) {}
  console.log(`\n  ${pass} passed, ${fail} failed\n`);
  try { await app.shutdown?.(); } catch (_) {}
  try { await close(); } catch (_) {}
  process.exit(fail ? 1 : 0);
});
