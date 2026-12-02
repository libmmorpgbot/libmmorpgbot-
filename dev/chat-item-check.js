#!/usr/bin/env node
'use strict';
// chat-item-check — предмет, показанный в чате.
//
//   DATABASE_URL=... node dev/chat-item-check.js
//
// Что должно держаться:
//   1. общий чат: клиент шлёт только id строки, сервер сам кладёт снимок
//      предмета (id, заточка, звёзды) и гарантирует [Имя] в тексте;
//   2. чужой предмет показать нельзя — «Предмет не найден», сообщения нет;
//   3. снимок сохраняется: он приходит в истории общего чата и личных;
//   4. личные сообщения несут предмет обеим сторонам.
const crypto = require('crypto');
const io = require('socket.io-client');

const PORT = Number(process.env.CHAT_ITEM_CHECK_PORT || 3159);
process.env.PORT = String(PORT);
process.env.OPS_LIVE = '0';
process.env.NODE_ENV = 'test';
process.env.TG_BOT_TOKEN = process.env.TG_BOT_TOKEN || 'test:token';

const { pool, close } = require('../server/db');
const { itemCatalogBase } = require('../shared/definitions');
const app = require('../server/app');
const { wipeItemsAll } = require('./fixtures');

let pass = 0, fail = 0; const failures = [];
function ok(c, name, detail) {
  if (c) { pass++; console.log(`  \x1b[32mPASS\x1b[0m  ${name}`); }
  else { fail++; failures.push(name); console.log(`  \x1b[31mFAIL\x1b[0m  ${name}${detail ? ` — ${detail}` : ''}`); }
}
const eq = (a, b, n) => ok(a === b, n, `очікував ${JSON.stringify(b)}, отримав ${JSON.stringify(a)}`);

const TAG = 'ci' + String(process.pid).slice(-5);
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
  const auth = await once(sock, 'authOk', 10000);
  const { rows } = await pool().query('SELECT id, username FROM players WHERE telegram_id = $1', [String(tgId)]);
  return { sock, auth, pid: Number(rows[0].id), username: rows[0].username };
}

async function main() {
  console.log(`\nchat-item-check  (${TAG})\n`);
  await app.boot();
  const ITEM = 'sw4';
  const name = itemCatalogBase(ITEM).name;
  const tag = `[${name}]`;

  const base = 930000000 + (process.pid % 100000);
  const a = await connect(base, `${TAG}_a`);
  const b = await connect(base + 1, `${TAG}_b`);
  made.push(a.pid, b.pid);

  const ins = async (pid) => Number((await pool().query(`
    INSERT INTO player_items (player_id, item_id, container, qty, enhance)
    VALUES ($1, $2, 'inventory', 1, 5) RETURNING id`, [pid, ITEM])).rows[0].id);
  const rowA = await ins(a.pid);
  const rowB = await ins(b.pid);

  // ── 1. общий чат ─────────────────────────────────────────────────────────
  console.log('  ── загальний чат ──');
  const mine = d => d && d.username === a.username;
  const gotB = once(b.sock, 'chatMsg', 6000, mine).catch(() => null);
  a.sock.emit('chat', { text: 'дивись', itemRow: rowA });
  const m = await gotB;
  ok(!!m, 'повідомлення з предметом дійшло до іншого гравця');
  ok(!!m && m.item && m.item.id === ITEM, 'у ньому знімок предмета', m && JSON.stringify(m.item));
  eq(m && m.item && m.item.enhance, 5, 'заточка — з бази');
  ok(!!m && m.text.includes(tag), `сервер дописав ${tag} у текст`, m && m.text);
  ok(!!m && !('rowId' in (m.item || {})), 'id рядка назовні не йде');

  // ── 2. чужой предмет ─────────────────────────────────────────────────────
  console.log('  ── чужий предмет ──');
  await wait(3100);
  const errP = once(a.sock, 'chatError', 4000).catch(() => null);
  const leak = once(b.sock, 'chatMsg', 1500, mine).catch(() => null);
  a.sock.emit('chat', { text: 'це моє', itemRow: rowB });
  const er = await errP;
  ok(!!er && /не найден/i.test(er.msg || ''), 'чужий рядок — «Предмет не найден»', er && er.msg);
  ok(!(await leak), 'і повідомлення не розіслано');

  // Подделанные статы игнорируются: приходит только itemRow.
  await wait(3100);
  const fakeP = once(b.sock, 'chatMsg', 6000, mine).catch(() => null);
  a.sock.emit('chat', { text: '', itemRow: rowA, item: { id: ITEM, enhance: 15 } });
  const fk = await fakeP;
  ok(!!fk && fk.item && fk.item.enhance === 5, 'підсунутий клієнтом item ігнорується, порожній текст з предметом дозволено', fk && JSON.stringify(fk));
  eq(fk && fk.text, tag, 'текст = лише тег');

  // ── 3. история ───────────────────────────────────────────────────────────
  const histP = once(b.sock, 'chatHistory', 5000).catch(() => null);
  b.sock.emit('chatHistory');
  const hist = await histP;
  const hi = (hist || []).filter(x => x.username === a.username && x.item);
  ok(hi.length >= 2 && hi.every(x => x.item.id === ITEM && x.item.enhance === 5), 'історія загального чату зберігає предмет', JSON.stringify(hi).slice(0, 160));

  // ── 4. личные ────────────────────────────────────────────────────────────
  console.log('  ── особисті ──');
  await wait(3100);
  const echo = once(a.sock, 'privMsg', 6000).catch(() => null);
  const dm = once(b.sock, 'privMsg', 6000).catch(() => null);
  a.sock.emit('privMsg', { toUsername: b.username, text: 'тримай', itemRow: rowA });
  const [e1, d1] = await Promise.all([echo, dm]);
  ok(!!d1 && d1.item && d1.item.id === ITEM, 'отримувач бачить предмет', d1 && JSON.stringify(d1));
  ok(!!e1 && e1.item && e1.item.id === ITEM, 'відправник теж');
  const dhP = once(b.sock, 'privMsgHistory', 5000).catch(() => null);
  b.sock.emit('privMsgHistory', { withUsername: a.username });
  const dh = await dhP;
  const last = dh && dh.messages && dh.messages[dh.messages.length - 1];
  ok(!!last && last.item && last.item.enhance === 5, 'історія особистих зберігає предмет', last && JSON.stringify(last));

  a.sock.disconnect(); b.sock.disconnect();
  await wait(200);
}

async function cleanup() {
  const q = (s, p) => pool().query(s, p).catch(() => {});
  if (made.length) {
    await q('DELETE FROM chat_messages WHERE player_id = ANY($1)', [made]);
    await q('DELETE FROM direct_messages WHERE sender_id = ANY($1)', [made]);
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
