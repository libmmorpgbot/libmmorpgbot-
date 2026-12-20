#!/usr/bin/env node
'use strict';
// ── Зеркальный зал: группа против своих отражений ───────────────────────────
//
//   DATABASE_URL=postgres://...@127.0.0.1:5499/liberty PG_ALLOW_PLAINTEXT=1 \
//     node dev/mirror-check.js
//
// Двое живых клиентов в одной группе. Проверяется:
//   1. вход всей группой, попытка списана, оба в одном зале;
//   2. раунд 1 — по копии на каждого, класс в eid, удар копии по игроку;
//   3. раунд пройден — награда обоим в инвентарь;
//   4. погибший уходит в город, раунд 2 платится только живому;
//   5. раунд 3 — забег пройден, все в городе, второй вход — отказ.
const io = require('socket.io-client');
const crypto = require('crypto');

const PORT = Number(process.env.MIRROR_PORT || 3148);
process.env.PORT = String(PORT);
process.env.OPS_LIVE = '0';
process.env.NODE_ENV = 'test';
process.env.TG_BOT_TOKEN = process.env.TG_BOT_TOKEN || 'test:token';

const { pool, close } = require('../server/db');
const app = require('../server/app');
const world = require('../server/world');
const party = require('../server/party');
const { modes } = require('../server/modes');
const { MIRROR_ROUNDS } = require('../shared/definitions');

let pass = 0, fail = 0;
function ok(c, name, detail) {
  if (c) { pass++; console.log(`  \x1b[32mPASS\x1b[0m  ${name}`); }
  else { fail++; console.log(`  \x1b[31mFAIL\x1b[0m  ${name}${detail ? ` — ${detail}` : ''}`); }
}
const made = [];

function initDataFor(id, username) {
  const user = JSON.stringify({ id, first_name: username, username });
  const params = { auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'AA', user };
  const check = Object.keys(params).sort().map(k => `${k}=${params[k]}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(process.env.TG_BOT_TOKEN).digest();
  const hash = crypto.createHmac('sha256', secret).update(check).digest('hex');
  return new URLSearchParams({ ...params, hash }).toString();
}
const once = (sock, ev, ms = 8000) => new Promise((res, rej) => {
  const to = setTimeout(() => rej(new Error(`таймаут '${ev}'`)), ms);
  sock.once(ev, d => { clearTimeout(to); res(d); });
});
const wait = ms => new Promise(r => setTimeout(r, ms));
const sessionOf = sock => { const ss = app.io.sockets.sockets.get(sock.id); return ss && ss.data.session; };

async function login(tgId, username, cls) {
  const sock = io(`http://127.0.0.1:${PORT}`, { transports: ['websocket'], forceNew: true });
  await once(sock, 'connect');
  sock.emit('loginTelegramWebApp', { initData: initDataFor(tgId, username) });
  await once(sock, 'authOk');
  const { rows } = await pool().query('SELECT id FROM players WHERE telegram_id = $1', [String(tgId)]);
  made.push(Number(rows[0].id));
  await pool().query('UPDATE player_progress SET lvl = 45 WHERE player_id = $1', [rows[0].id]);
  sock.emit('selectChar', { type: cls });
  await once(sock, 'gameStart');
  return { sock, pid: Number(rows[0].id), name: username };
}
const qty = async (pid, item) => {
  const { rows } = await pool().query('SELECT COALESCE(SUM(qty),0)::int AS n FROM player_items WHERE player_id = $1 AND item_id = $2', [pid, item]);
  return rows[0].n;
};
const killCopies = (room, runId) => { for (const e of room.enemies) if (e.mirror === runId) e.hp = 0; };

async function main() {
  console.log('\nmirror-check\n');
  await app.boot();
  const base = 930000000 + (process.pid % 100000) * 2;
  const A = await login(base, 'mira' + String(process.pid).slice(-4), 'mage');
  const B = await login(base + 1, 'mirb' + String(process.pid).slice(-4), 'deathknight');
  const pa = sessionOf(A.sock).room.players.get(A.sock.id);
  ok(pa && pa.lvl >= 45, 'уровень 45', pa && pa.lvl);

  const pId = 'mirtest';
  party.parties.set(pId, new Map([[A.sock.id, A.name], [B.sock.id, B.name]]));
  party.playerParty.set(A.sock.id, pId); party.playerParty.set(B.sock.id, pId);

  console.log('  ── вход группой ──');
  const sa = once(A.sock, 'mirrorStarted'), sb = once(B.sock, 'mirrorStarted');
  const ea = once(A.sock, 'mirrorError', 5000).catch(() => null);
  A.sock.emit('mirrorStart');
  const ra = await Promise.race([sa, ea]);
  ok(ra && !ra.msg, 'A вошёл', ra && ra.msg);
  const rb = await sb.catch(() => null);
  ok(rb && rb.size === 2, 'B вошёл вместе с группой');
  const run = modes._mir.get(A.sock.id);
  ok(run && modes._mir.get(B.sock.id) === run, 'один забег на двоих');
  const room = run.room;
  ok(sessionOf(A.sock).room === room && sessionOf(B.sock).room === room && sessionOf(A.sock).floor === world.FLOOR_IDS.fear, 'оба в одном зале');
  ok(await modes.attemptsLeft(A.sock.id, 'mirror') === 0 && await modes.attemptsLeft(B.sock.id, 'mirror') === 0, 'попытка списана у обоих');

  console.log('  ── раунд 1 ──');
  const hurt = [];
  A.sock.on('playerHurt', d => hurt.push(d)); B.sock.on('playerHurt', d => hurt.push(d));
  const r1 = await once(A.sock, 'mirrorRound', 8000);
  ok(r1.round === 1 && r1.copies.length === 2, 'две копии', JSON.stringify(r1.copies));
  const pm = room.players.get(A.sock.id);
  const copies = room.enemies.filter(e => e.mirror === run.id);
  const cm = copies.find(e => e.eid === 'mirror_mage'), cd = copies.find(e => e.eid === 'mirror_deathknight');
  ok(cm && cd, 'классы копий в eid');
  ok(cm && Math.abs(cm.atk - Math.round(room._atkOf(pm) * MIRROR_ROUNDS[0].atk)) <= 1 && cm.atkRange > 0, 'копия мага — атака ×0.6, дальний бой', cm && `${cm.atk}`);
  // Подвести копии вплотную.
  for (const e of copies) { e.x = pm.x + 20; e.y = pm.y; e.atkTimer = 0; }
  await wait(2500);
  const fromCopy = hurt.filter(h => String(h.atkId || '').startsWith('mirror_'));
  ok(fromCopy.length > 0 && fromCopy.every(h => h.dmg >= 1), 'копия бьёт игрока', JSON.stringify(fromCopy.slice(0, 3)));
  ok(fromCopy.some(h => h.dmg > 1), 'урон копии не гаснет в защите', fromCopy.map(h => h.dmg).join(','));

  const n0a = await qty(A.pid, 'norm_stone'), n0b = await qty(B.pid, 'norm_stone');
  for (const sid of [A.sock.id, B.sock.id]) { const p = room.players.get(sid); p.hp = p.maxHp; }
  const ca = once(A.sock, 'mirrorCleared'), rwa = once(A.sock, 'mirrorReward'), rwb = once(B.sock, 'mirrorReward');
  killCopies(room, run.id);
  const c1 = await ca;
  ok(c1.round === 1 && !c1.last, 'раунд 1 пройден');
  const [w1, w2] = await Promise.all([rwa, rwb]);
  ok(w1.items.length && w2.items.length, 'награда обоим', JSON.stringify(w1.items));
  ok(await qty(A.pid, 'norm_stone') === n0a + 3 && await qty(B.pid, 'norm_stone') === n0b + 3, 'камни в инвентаре');

  console.log('  ── смерть B ──');
  const r2 = await once(A.sock, 'mirrorRound', 8000);
  ok(r2.round === 2 && room.mirrorAlive(run.id) === 2, 'раунд 2: две копии');
  const outB = once(B.sock, 'mirrorFinished');
  room.players.get(B.sock.id).hp = 0;
  await wait(600);
  B.sock.emit('respawn');
  const fb = await outB;
  ok(fb.reason === 'dead', 'B выбыл: погиб', JSON.stringify(fb));
  await wait(300);
  ok(sessionOf(B.sock).floor === world.FLOOR_IDS.hub, 'B в городе');
  const b0 = await qty(B.pid, 'bless_stone'), a0 = await qty(A.pid, 'bless_stone');
  let gotB = false; B.sock.on('mirrorReward', () => { gotB = true; });
  const rw2 = once(A.sock, 'mirrorReward');
  for (const e of room.enemies) if (e.mirror === run.id) e.atk = 1;
  killCopies(room, run.id);
  await rw2;
  await wait(300);
  ok(await qty(A.pid, 'bless_stone') === a0 + 1 && !gotB && await qty(B.pid, 'bless_stone') === b0, 'раунд 2 оплачен только живому');

  console.log('  ── раунд 3 ──');
  const r3 = await once(A.sock, 'mirrorRound', 8000);
  ok(r3.round === 3 && room.mirrorAlive(run.id) === 1, 'раунд 3: одна копия (B ушёл)');
  const fin = once(A.sock, 'mirrorFinished', 8000);
  killCopies(room, run.id);
  const fa = await fin;
  ok(fa.reason === 'cleared' && fa.cleared === 3 && fa.rewards.length >= 4, 'забег пройден', JSON.stringify(fa));
  await wait(300);
  ok(sessionOf(A.sock).floor === world.FLOOR_IDS.hub && !modes._mir.has(A.sock.id), 'A в городе, забег снят');
  ok(room.enemies.every(e => e.mirror !== run.id), 'копии убраны');

  const e2 = once(A.sock, 'mirrorError');
  A.sock.emit('mirrorStart');
  ok(/Попытка|попытка/.test((await e2).msg), 'второй вход — нет попытки');
  const st = once(A.sock, 'mirrorState');
  A.sock.emit('mirrorSync');
  const s1 = await st;
  ok(s1.attemptsLeft === 0 && !s1.inRun && s1.groupSize === 2, 'mirrorState', JSON.stringify(s1));
  party.parties.delete(pId); party.playerParty.delete(A.sock.id); party.playerParty.delete(B.sock.id);
  A.sock.close(); B.sock.close();
}

main().catch(e => { console.error(e); fail++; }).finally(async () => {
  try { for (const pid of made) await pool().query('DELETE FROM players WHERE id = $1', [pid]).catch(() => {}); } catch (_) {}
  console.log(`\n  ${pass} passed, ${fail} failed\n`);
  try { await app.shutdown?.(); } catch (_) {}
  try { await close(); } catch (_) {}
  process.exit(fail ? 1 : 0);
});
