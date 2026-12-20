#!/usr/bin/env node
'use strict';
// ── Портал к боссу в Подземелье и Троне ─────────────────────────────────────
//
//   DATABASE_URL=postgres://...@127.0.0.1:5499/liberty PG_ALLOW_PLAINTEXT=1 \
//     node dev/boss-portal-check.js
//
// Отзыв: «добежать до босса на локе теперь целый поход с рюкзаком и
// палатками». Пад у входа переносит к площади босса. Проверяется:
//   1. у обеих карт пад и выход на проходимых клетках, выход — вне аггро босса;
//   2. живой клиент в Подземелье: на паде — перенос, вдали от пада — отказ.
const io = require('socket.io-client');
const crypto = require('crypto');

const PORT = Number(process.env.BOSS_PORTAL_PORT || 3149);
process.env.PORT = String(PORT);
process.env.OPS_LIVE = '0';
process.env.NODE_ENV = 'test';
process.env.TG_BOT_TOKEN = process.env.TG_BOT_TOKEN || 'test:token';

const D = require('../server/game/dungeon');
const { pool, close } = require('../server/db');
const app = require('../server/app');
const world = require('../server/world');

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

function mapChecks() {
  console.log('  ── карты ──');
  for (const [f, bossId] of [['generateDungeonHub', 'dungeon_boss'], ['generateThrone', 'throne_epic']]) {
    const d = D[f](), p = d.bossPortal, T = D.TILE;
    const walk = (x, y) => d.grid[Math.floor(y / T)][Math.floor(x / T)] !== D.WALL;
    ok(p && walk(p.x, p.y) && walk(p.toX, p.toY), `${f}: пад и выход проходимы`);
    const b = d.enemies.find(e => e.id === bossId);
    const db = Math.hypot(p.toX - b.x, p.toY - b.y);
    ok(db > b.aggroR + 100, `${f}: выход вне аггро босса (${Math.round(db)} > ${b.aggroR})`);
    ok(Math.hypot(p.x - d.spawn.x, p.y - d.spawn.y) < 300, `${f}: пад рядом со входом`);
    const near = d.enemies.filter(e => !e.isBoss && Math.hypot(e.x - p.toX, e.y - p.toY) < 350);
    ok(!near.length, `${f}: у выхода нет монстров`);
  }
}

async function main() {
  console.log('\nboss-portal-check\n');
  mapChecks();
  await app.boot();
  const tgId = 930000000 + (process.pid % 100000);
  const sock = io(`http://127.0.0.1:${PORT}`, { transports: ['websocket'], forceNew: true });
  await once(sock, 'connect');
  sock.emit('loginTelegramWebApp', { initData: initDataFor(tgId, 'bp' + process.pid) });
  await once(sock, 'authOk', 8000);
  const { rows } = await pool().query('SELECT id FROM players WHERE telegram_id = $1', [String(tgId)]);
  made.push(Number(rows[0].id));
  sock.emit('selectChar', { type: 'mage' });
  await once(sock, 'gameStart', 8000);
  await pool().query('UPDATE player_progress SET lvl = 60 WHERE player_id = $1', [made[0]]);

  console.log('  ── Подземелье ──');
  const gs = once(sock, 'gameStart', 8000);
  sock.emit('enterLocation', { target: 'dungeon' });
  const g = await gs.catch(() => null);
  const s = app.io.sockets.sockets.get(sock.id).data.session;
  ok(g && s.floor === world.FLOOR_IDS.dungeon, 'вошёл в Подземелье');
  const dd = s.room.dungeonData;
  ok(dd && dd.bossPortal && dd.bossPortal.x > 0, 'карта для клиента несёт bossPortal');
  const bp = s.room._dungeon.bossPortal;
  const p = s.room.players.get(sock.id);

  p.x = s.room._dungeon.spawn.x; p.y = s.room._dungeon.spawn.y;
  const none = once(sock, 'bossPortalDone', 800).catch(() => null);
  sock.emit('bossPortal');
  ok(!(await none) && p.x === s.room._dungeon.spawn.x, 'вдали от пада — не переносит');

  p.x = bp.x; p.y = bp.y;
  const done = once(sock, 'bossPortalDone', 3000).catch(() => null);
  sock.emit('bossPortal');
  const r = await done;
  ok(r && r.x === bp.toX && r.y === bp.toY, 'на паде — перенос к боссу');
  ok(p.x === bp.toX && p.y === bp.toY, 'сервер поставил игрока туда же');
  // Следующий шаг с новой точки не считается читом.
  sock.emit('playerMove', { x: bp.toX, y: bp.toY - 20, facing: 0, moving: true });
  await wait(300);
  ok(Math.abs(p.y - (bp.toY - 20)) <= 20, 'шаг с новой точки принят', `${p.x},${p.y}`);
  sock.close();
}

main().catch(e => { console.error(e); fail++; }).finally(async () => {
  try { for (const pid of made) await pool().query('DELETE FROM players WHERE id = $1', [pid]).catch(() => {}); } catch (_) {}
  console.log(`\n  ${pass} passed, ${fail} failed\n`);
  try { await app.shutdown?.(); } catch (_) {}
  try { await close(); } catch (_) {}
  process.exit(fail ? 1 : 0);
});
