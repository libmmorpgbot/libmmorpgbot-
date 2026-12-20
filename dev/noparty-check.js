#!/usr/bin/env node
'use strict';
// Арена Хаоса и Турнир — без групп: пригласить нельзя, вошедший группу покидает.
//   DATABASE_URL=... PG_ALLOW_PLAINTEXT=1 node dev/noparty-check.js
const io = require('socket.io-client');
const crypto = require('crypto');

const PORT = Number(process.env.NOPARTY_PORT || 3149);
process.env.PORT = String(PORT);
process.env.OPS_LIVE = '0';
process.env.NODE_ENV = 'test';
process.env.TG_BOT_TOKEN = process.env.TG_BOT_TOKEN || 'test:token';

const { pool, close } = require('../server/db');
const app = require('../server/app');
const world = require('../server/world');
const { modes } = require('../server/modes');
const party = require('../server/party');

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
  console.log('\nnoparty-check\n');
  await app.boot();
  const base = 940000000 + (process.pid % 100000) * 4, tag = String(process.pid).slice(-4);
  const A = await login(base, 'npa' + tag, 'mage');
  const B = await login(base + 1, 'npb' + tag, 'lev');

  console.log('  ── в городе группа собирается ──');
  const inv = once(A.sock, 'partyInviteReceived');
  B.sock.emit('partyInvite', { targetId: A.sock.id });
  ok(!!(await inv.catch(() => null)), 'приглашение дошло');
  const up = once(B.sock, 'partyUpdated');
  A.sock.emit('partyAccept', { fromId: B.sock.id });
  ok(((await up).members || []).length === 1, 'группа собрана');

  for (const [key, label] of [['pvpArena', 'Арена Хаоса'], ['tournament', 'Турнир']]) {
    console.log(`  ── ${label} ──`);
    if (!party.playerParty.has(A.sock.id)) {
      const u = once(B.sock, 'partyUpdated');
      B.sock.emit('partyInvite', { targetId: A.sock.id });
      await once(A.sock, 'partyInviteReceived');
      A.sock.emit('partyAccept', { fromId: B.sock.id });
      await u;
    }
    ok(party.playerParty.has(A.sock.id), 'перед входом A в группе');
    const p = sessionOf(A.sock).forceFloor(key);
    ok(!!p && sessionOf(A.sock).floor === world.FLOOR_IDS[key], `A на этаже «${label}»`);
    ok(!party.playerParty.has(A.sock.id) && !party.playerParty.has(B.sock.id), 'группа распалась');
    let got = false; A.sock.once('partyInviteReceived', () => { got = true; });
    const bl = once(B.sock, 'partyInviteBlocked');
    B.sock.emit('partyInvite', { targetId: A.sock.id });
    ok(!!(await bl.catch(() => null)), 'пригласить туда нельзя');
    const bl2 = once(A.sock, 'partyInviteBlocked');
    A.sock.emit('partyInvite', { targetId: B.sock.id });
    ok(!!(await bl2.catch(() => null)), 'пригласить оттуда нельзя');
    A.sock.emit('partyAccept', { fromId: B.sock.id });
    await wait(300);
    ok(!got && !party.playerParty.has(A.sock.id), 'и принять нельзя');
    sessionOf(A.sock).forceFloor('hub');
    await wait(200);
  }
  console.log('  ── обратно в городе ──');
  const inv2 = once(A.sock, 'partyInviteReceived');
  B.sock.emit('partyInvite', { targetId: A.sock.id });
  ok(!!(await inv2.catch(() => null)), 'в городе снова можно');
  A.sock.close(); B.sock.close();
}

main().catch(e => { console.error(e); fail++; }).finally(async () => {
  try { for (const pid of made) await pool().query('DELETE FROM players WHERE id = $1', [pid]).catch(() => {}); } catch (_) {}
  console.log(`\n  ${pass} passed, ${fail} failed\n`);
  try { await app.shutdown?.(); } catch (_) {}
  try { await close(); } catch (_) {}
  process.exit(fail ? 1 : 0);
});
