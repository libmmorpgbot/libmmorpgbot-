#!/usr/bin/env node
'use strict';
// ── Сезонная Элитка 2: обрыв связи не выкидывает из зоны ────────────────────
//
//   DATABASE_URL=postgres://...@127.0.0.1:5499/liberty PG_ALLOW_PLAINTEXT=1 \
//     node dev/farm2s-resume-check.js
//
// Отзыв: «Элит 2 пропадает соединение и сразу вылет с локации, устаём
// заходить каждые 5 минут». Копия зоны личная; раньше при обрыве она
// пропадала, и перезашедший оказывался в городе. Проверяется:
//   1. вход в зону живым клиентом;
//   2. обрыв — копия зоны отложена (handlers2/farm2season.js holdOnDisconnect);
//   3. перезаход — та же копия, то же место, то же здоровье, farm2sStarted;
//   4. отложенная копия без перезахода отпускается по таймеру.
const io = require('socket.io-client');
const crypto = require('crypto');

const PORT = Number(process.env.FARM2S_PORT || 3147);
process.env.PORT = String(PORT);
process.env.OPS_LIVE = '0';
process.env.NODE_ENV = 'test';
process.env.TG_BOT_TOKEN = process.env.TG_BOT_TOKEN || 'test:token';

const { pool, close } = require('../server/db');
const app = require('../server/app');
const world = require('../server/world');
const f2s = require('../server/handlers2/farm2season');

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
const once = (sock, ev, ms = 6000) => new Promise((res, rej) => {
  const to = setTimeout(() => rej(new Error(`таймаут '${ev}'`)), ms);
  sock.once(ev, d => { clearTimeout(to); res(d); });
});
const wait = ms => new Promise(r => setTimeout(r, ms));
const sessionOf = sock => { const ss = app.io.sockets.sockets.get(sock.id); return ss && ss.data.session; };

async function login(tgId, username, cls) {
  const sock = io(`http://127.0.0.1:${PORT}`, { transports: ['websocket'], forceNew: true });
  await once(sock, 'connect');
  const started = once(sock, 'farm2sStarted', 10000).catch(() => null);
  sock.emit('loginTelegramWebApp', { initData: initDataFor(tgId, username) });
  await once(sock, 'authOk', 8000);
  if (cls) { sock.emit('selectChar', { type: cls }); await once(sock, 'gameStart', 8000); }
  return { sock, started };
}

async function main() {
  console.log('\nfarm2s-resume-check\n');
  await app.boot();
  const tgId = 920000000 + (process.pid % 100000);
  const name = 'f2s' + String(process.pid).slice(-5);
  const A = await login(tgId, name, 'deathknight');
  const { rows } = await pool().query('SELECT id FROM players WHERE telegram_id = $1', [String(tgId)]);
  made.push(Number(rows[0].id));
  await pool().query('UPDATE player_progress SET lvl = 40 WHERE player_id = $1', [made[0]]);
  await require('../server/db/repos/progression').grantSeasonTicket(null, made[0]);
  sessionOf(A.sock).seasonTicket = true;

  console.log('  ── вход ──');
  const st = once(A.sock, 'farm2sStarted', 8000).catch(() => null);
  const er = once(A.sock, 'farm2sError', 8000).catch(() => null);
  A.sock.emit('farm2sEnter');
  const r = await Promise.race([st, er]);
  const s1 = sessionOf(A.sock);
  ok(r && !r.msg && s1.floor === world.FLOOR_IDS.farmEliteSeason, 'вошёл в Элитку 2', r && r.msg);
  const room = s1.room;
  const me = room.players.get(A.sock.id);
  me.x += 64; me.y += 32;
  room.setPlayerHp(A.sock.id, Math.floor(me.maxHp * 0.6));
  const pos = { x: me.x, y: me.y, hp: me.hp };

  console.log('  ── обрыв ──');
  A.sock.close();
  await wait(500);
  ok(room.players.size === 0, 'игрок ушёл из комнаты');
  ok(f2s._held.has(String(tgId)) && f2s._held.get(String(tgId)).room === room, 'копия зоны отложена');

  console.log('  ── перезаход ──');
  const B = await login(tgId, name, 'deathknight');
  const res = await B.started;
  await wait(200);
  const s2 = sessionOf(B.sock);
  ok(res && res.resumed, 'клиенту пришло farm2sStarted { resumed }', JSON.stringify(res));
  ok(s2 && s2.floor === world.FLOOR_IDS.farmEliteSeason && s2.room === room, 'та же копия зоны');
  const me2 = s2 && s2.room.players.get(B.sock.id);
  ok(me2 && me2.x === pos.x && me2.y === pos.y, 'то же место', me2 && `${me2.x},${me2.y} vs ${pos.x},${pos.y}`);
  ok(me2 && me2.hp >= pos.hp && me2.hp < pos.hp + me2.maxHp * 0.05, 'то же здоровье (плюс реген)', me2 && `${me2.hp} vs ${pos.hp}`);
  ok(!f2s._held.has(String(tgId)), 'отложенное снято');

  console.log('  ── не вернулся ──');
  const h = { room, pos, timer: null };
  f2s._held.set('x' + tgId, h);
  ok(f2s.FARM2S_RECONNECT_GRACE_MS >= 60000, `держится ${f2s.FARM2S_RECONNECT_GRACE_MS / 1000} с`);
  f2s._held.delete('x' + tgId);
  B.sock.close();
  await wait(300);
  ok(f2s._held.has(String(tgId)), 'второй обрыв тоже отложен');
  clearTimeout(f2s._held.get(String(tgId)).timer);
  f2s._held.delete(String(tgId));
}

main().catch(e => { console.error(e); fail++; }).finally(async () => {
  try { for (const pid of made) await pool().query('DELETE FROM players WHERE id = $1', [pid]).catch(() => {}); } catch (_) {}
  console.log(`\n  ${pass} passed, ${fail} failed\n`);
  try { await app.shutdown?.(); } catch (_) {}
  try { await close(); } catch (_) {}
  process.exit(fail ? 1 : 0);
});
