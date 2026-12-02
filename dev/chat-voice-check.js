#!/usr/bin/env node
'use strict';
// chat-voice-check — голосовые сообщения в чате.
//
//   DATABASE_URL=... node dev/chat-voice-check.js
//
// Что должно держаться:
//   1. загрузка: формат определяется по байтам (не WebM/Ogg/MP4 — отказ),
//      размер ограничен, ответ — токен через ack;
//   2. сообщение с токеном доходит до других с { t, d } и подписью 🎤 m:ss;
//      запись раздаётся по GET /api/voice/<токен> с правильным типом;
//   3. токен одноразовый и только свой: повтор и чужой — «не найдено»;
//   4. не отправленная запись не раздаётся;
//   5. личные и история несут голосовое.
const crypto = require('crypto');
const io = require('socket.io-client');

const PORT = Number(process.env.CHAT_VOICE_CHECK_PORT || 3161);
process.env.PORT = String(PORT);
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

const TAG = 'cv' + String(process.pid).slice(-5);
const made = [];

function initDataFor(id, username) {
  const user = JSON.stringify({ id, first_name: username, username });
  const p = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'AA', user });
  const check = [...p.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(process.env.TG_BOT_TOKEN).digest();
  p.set('hash', crypto.createHmac('sha256', secret).update(check).digest('hex'));
  return p.toString();
}
const once = (sock, ev, ms = 8000, pred = () => true) => new Promise((res, rej) => {
  const to = setTimeout(() => { sock.off(ev, h); rej(new Error(`таймаут '${ev}'`)); }, ms);
  function h(d) { if (!pred(d)) return; clearTimeout(to); sock.off(ev, h); res(d); }
  sock.on(ev, h);
});
const wait = ms => new Promise(r => setTimeout(r, ms));

async function connect(tgId, name) {
  const sock = io(`http://127.0.0.1:${PORT}`, { transports: ['websocket'], forceNew: true });
  await once(sock, 'connect');
  sock.emit('loginTelegramWebApp', { initData: initDataFor(tgId, name) });
  await once(sock, 'authOk', 10000);
  const { rows } = await pool().query('SELECT id, username FROM players WHERE telegram_id = $1', [String(tgId)]);
  return { sock, pid: Number(rows[0].id), username: rows[0].username };
}
const upload = (sock, data, durMs) => new Promise(res =>
  sock.timeout(8000).emit('chatVoiceUpload', { data, durMs }, (err, r) => res(err ? { error: 'timeout' } : r)));
// Начало настоящего WebM (EBML) и немного «звука».
const webm = (n = 4000) => Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81]), crypto.randomBytes(n)]);

async function main() {
  console.log(`\nchat-voice-check  (${TAG})\n`);
  await app.boot();
  const base = 940000000 + (process.pid % 100000);
  const a = await connect(base, `${TAG}_a`);
  const b = await connect(base + 1, `${TAG}_b`);
  made.push(a.pid, b.pid);
  const mine = d => d && d.username === a.username;

  // ── 1. загрузка ──────────────────────────────────────────────────────────
  console.log('  ── завантаження ──');
  const bad = await upload(a.sock, crypto.randomBytes(3000), 3000);
  ok(bad && bad.error && /формат/i.test(bad.error), 'не аудіо — відмова за форматом', JSON.stringify(bad));
  await wait(2100);
  const big = await upload(a.sock, webm(200 * 1024), 5000);
  ok(big && big.error, 'завелике — відмова', JSON.stringify(big));
  await wait(2100);
  const up = await upload(a.sock, webm(), 4200);
  ok(up && /^[0-9a-f]{32}$/.test(up.t || ''), 'нормальний запис — токен', JSON.stringify(up));
  eq(up && up.d, 4200, 'тривалість збережена');

  // ── 4. не отправленная запись не раздаётся ───────────────────────────────
  const r0 = await fetch(`http://127.0.0.1:${PORT}/api/voice/${up.t}`);
  eq(r0.status, 404, 'ще не надісланий запис не віддається');

  // ── 2. сообщение ─────────────────────────────────────────────────────────
  console.log('  ── повідомлення ──');
  const gotB = once(b.sock, 'chatMsg', 6000, mine).catch(() => null);
  a.sock.emit('chat', { text: '', voice: up.t });
  const m = await gotB;
  ok(!!m && m.voice && m.voice.t === up.t && m.voice.d === 4200, 'інший гравець отримав голосове', m && JSON.stringify(m));
  eq(m && m.text, '🎤 0:04', 'підпис для старих клієнтів');
  const r1 = await fetch(`http://127.0.0.1:${PORT}/api/voice/${up.t}`);
  eq(r1.status, 200, 'запис віддається після надсилання');
  eq(r1.headers.get('content-type'), 'audio/webm', 'тип — за байтами');
  const body = Buffer.from(await r1.arrayBuffer());
  eq(body.length, webm().length, 'байти ті самі');

  // ── 3. одноразовый и только свой ─────────────────────────────────────────
  console.log('  ── одноразовий і свій ──');
  await wait(3100);
  const errA = once(a.sock, 'chatError', 4000).catch(() => null);
  a.sock.emit('chat', { text: '', voice: up.t });
  ok(/не найдено/i.test(((await errA) || {}).msg || ''), 'повтор того ж токена — «не найдено»');
  await wait(2100);
  const upB = await upload(b.sock, webm(), 2000);
  await wait(3100);
  const errA2 = once(a.sock, 'chatError', 4000).catch(() => null);
  const leak = once(b.sock, 'chatMsg', 1500, mine).catch(() => null);
  a.sock.emit('chat', { text: '', voice: upB.t });
  ok(/не найдено/i.test(((await errA2) || {}).msg || ''), 'чужий токен — «не найдено»');
  ok(!(await leak), 'і нічого не розіслано');

  // ── 5. личные и история ──────────────────────────────────────────────────
  console.log('  ── особисті та історія ──');
  await wait(2100);
  const up2 = await upload(a.sock, webm(), 12500);
  await wait(3100);
  const dm = once(b.sock, 'privMsg', 6000).catch(() => null);
  a.sock.emit('privMsg', { toUsername: b.username, text: '', voice: up2.t });
  const d1 = await dm;
  ok(!!d1 && d1.voice && d1.voice.t === up2.t, 'особисте голосове дійшло', d1 && JSON.stringify(d1));
  const dhP = once(b.sock, 'privMsgHistory', 5000).catch(() => null);
  b.sock.emit('privMsgHistory', { withUsername: a.username });
  const dh = await dhP;
  const last = dh && dh.messages && dh.messages[dh.messages.length - 1];
  ok(!!last && last.voice && last.voice.d === 12500, 'історія особистих несе голосове', last && JSON.stringify(last));
  const hP = once(b.sock, 'chatHistory', 5000).catch(() => null);
  b.sock.emit('chatHistory');
  const h = (await hP) || [];
  ok(h.some(x => x.voice && x.voice.t === up.t), 'історія загального чату несе голосове');

  // Мусорный токен по HTTP — 404, не 500.
  const r2 = await fetch(`http://127.0.0.1:${PORT}/api/voice/..%2F..%2Fetc`);
  eq(r2.status, 404, 'кривий токен — 404');

  a.sock.disconnect(); b.sock.disconnect();
  await wait(200);
}

async function cleanup() {
  const q = (s, p) => pool().query(s, p).catch(() => {});
  if (made.length) {
    await q('DELETE FROM chat_messages WHERE player_id = ANY($1)', [made]);
    await q('DELETE FROM direct_messages WHERE sender_id = ANY($1)', [made]);
    await q('DELETE FROM chat_voice WHERE player_id = ANY($1)', [made]);
    await wipeItemsAll(made);
    for (const t of ['player_skins', 'player_skills', 'player_vip', 'player_prefs', 'player_daily',
                     'player_season', 'player_progress', 'player_achievements', 'ledger', 'balances']) {
      await q(`DELETE FROM ${t} WHERE player_id = ANY($1)`, [made]);
    }
    await q('DELETE FROM players WHERE id = ANY($1)', [made]);
  }
  try { await app.shutdown('test', { exit: false }); } catch { /* already down */ }
}

main()
  .catch(err => { fail++; failures.push('НЕОБРОБЛЕНА ПОМИЛКА'); console.error('\n', err); })
  .finally(async () => {
    await cleanup(); await close().catch(() => {});
    console.log(`\n  ${pass} пройшло, ${fail} впало`);
    if (failures.length) console.log('  впали: ' + failures.join(' · '));
    process.exit(fail ? 1 : 0);
  });
