#!/usr/bin/env node
'use strict';
// gacha-vip-check — крутки скинов за GRAM засчитываются в VIP.
//
//   DATABASE_URL=... node dev/gacha-vip-check.js
//
// Три вещи, которые должны держаться:
//   1. крутка, сделанная ДО правки (строка gacha_log с vip_counted = false),
//      засчитывается при входе в игру — игрок не обязан крутить снова;
//   2. новая GRAM-крутка двигает VIP сразу, полной ценой, и сервер шлёт
//      'vipUpdate'; крутка за Liberty VIP не трогает;
//   3. повторный вход ничего не засчитывает второй раз.
const crypto = require('crypto');
const io = require('socket.io-client');

const PORT = Number(process.env.GACHA_VIP_CHECK_PORT || 3157);
process.env.PORT = String(PORT);
process.env.OPS_LIVE = '0';
process.env.NODE_ENV = 'test';
process.env.TG_BOT_TOKEN = process.env.TG_BOT_TOKEN || 'test:token';

const { pool, close } = require('../server/db');
const money = require('../server/db/repos/money');
const { GACHA_BANNERS, VIP_CUMULATIVE } = require('../shared/definitions');
const app = require('../server/app');
const { wipeItemsAll } = require('./fixtures');

let pass = 0, fail = 0; const failures = [];
function ok(c, name, detail) {
  if (c) { pass++; console.log(`  \x1b[32mPASS\x1b[0m  ${name}`); }
  else { fail++; failures.push(name); console.log(`  \x1b[31mFAIL\x1b[0m  ${name}${detail ? ` — ${detail}` : ''}`); }
}
const eq = (a, b, n) => ok(a === b, n, `очікував ${JSON.stringify(b)}, отримав ${JSON.stringify(a)}`);

const TAG = 'gv-' + String(process.pid).slice(-5);
const made = [];

function initDataFor(id, username) {
  const user = JSON.stringify({ id, first_name: username, username });
  const p = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'AA', user });
  const check = [...p.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(process.env.TG_BOT_TOKEN).digest();
  p.set('hash', crypto.createHmac('sha256', secret).update(check).digest('hex'));
  return p.toString();
}
const once = (sock, ev, ms = 8000) => new Promise((res, rej) => {
  const to = setTimeout(() => rej(new Error(`таймаут '${ev}'`)), ms);
  sock.once(ev, d => { clearTimeout(to); res(d); });
});
const wait = ms => new Promise(r => setTimeout(r, ms));

async function connect(tgId, name) {
  const sock = io(`http://127.0.0.1:${PORT}`, { transports: ['websocket'], forceNew: true });
  await once(sock, 'connect');
  sock.emit('loginTelegramWebApp', { initData: initDataFor(tgId, name) });
  const auth = await once(sock, 'authOk', 10000);
  const { rows } = await pool().query('SELECT id FROM players WHERE telegram_id = $1', [String(tgId)]);
  return { sock, auth, pid: Number(rows[0].id) };
}
const vipRow = async pid => (await pool().query(
  'SELECT level, deposited::float8 AS deposited, pending FROM player_vip WHERE player_id = $1', [pid])).rows[0];

async function main() {
  console.log(`\ngacha-vip-check  (${TAG})\n`);
  await app.boot();
  const gram = GACHA_BANNERS.gram, lib = GACHA_BANNERS.liberty;
  ok(gram && gram.currency === 'gram', 'є GRAM-банер');

  const tgId = 920000000 + (process.pid % 100000);
  const name = `${TAG}_roller`;
  let a = await connect(tgId, name);
  made.push(a.pid);
  a.sock.disconnect();
  await wait(300);

  // ── 1. крутки до правки ──────────────────────────────────────────────────
  console.log('  ── старі крутки ──');
  const v0 = await vipRow(a.pid);
  eq(v0.deposited, 0, 'стартовий VIP-депозит 0');
  // Как их записал старый код: vip_counted по умолчанию false. Плюс одна
  // Liberty-крутка — она в VIP идти не должна.
  await pool().query(`INSERT INTO gacha_log (player_id, banner, currency, cost, results) VALUES
    ($1, 'gram', 'gram', $2, '[]'), ($1, 'gram', 'gram', $3, '[]'), ($1, 'liberty', 'nexum', $4, '[]')`,
    [a.pid, gram.cost, gram.cost * 10, lib.cost]);
  a = await connect(tgId, name);
  const old = gram.cost * 11;
  eq(a.auth.vipData && a.auth.vipData.deposited, old, `при вході зараховано ${old} GRAM старих круток — і це вже в authOk`);
  const v1 = await vipRow(a.pid);
  eq(v1.deposited, old, 'у базі той самий депозит');
  let lvl = 0;
  for (let i = 0; i < VIP_CUMULATIVE.length; i++) if (old >= VIP_CUMULATIVE[i]) lvl = i;
  eq(v1.level, lvl, `рівень VIP ${lvl} за ${old} GRAM`);
  ok(lvl === 0 || (v1.pending || []).length === lvl, 'нові рівні лягли в pending — нагороди можна забрати');
  const left = (await pool().query(`SELECT count(*)::int AS n FROM gacha_log
    WHERE player_id = $1 AND currency = 'gram' AND NOT vip_counted`, [a.pid])).rows[0].n;
  eq(left, 0, 'усі GRAM-крутки позначені зарахованими');
  a.sock.disconnect();
  await wait(300);

  // ── 3. повторный вход ────────────────────────────────────────────────────
  a = await connect(tgId, name);
  eq((await vipRow(a.pid)).deposited, old, 'повторний вхід нічого не зарахував удруге');

  // ── 2. новая крутка ──────────────────────────────────────────────────────
  console.log('  ── нова крутка ──');
  await money.credit(null, a.pid, 'gram', gram.cost * 3, { reason: 'seed', idemKey: `${TAG}:g` });
  const vipP = once(a.sock, 'vipUpdate').catch(() => null);
  const resP = once(a.sock, 'gachaResult').catch(() => null);
  a.sock.emit('gachaRoll', { banner: 'gram', count: 1 });
  const res = await resP;
  ok(!!res && res.results && res.results.length === 1, 'крутка пройшла', res && JSON.stringify(res).slice(0, 120));
  const vu = await vipP;
  eq(vu && vu.deposited, old + gram.cost, "сервер надіслав 'vipUpdate' з новим депозитом");
  eq((await vipRow(a.pid)).deposited, old + gram.cost, 'у базі +ціна крутки');

  // Liberty-крутка VIP не двигает.
  await money.credit(null, a.pid, 'nexum', lib.cost, { reason: 'seed', idemKey: `${TAG}:n` });
  const resL = once(a.sock, 'gachaResult').catch(() => null);
  a.sock.emit('gachaRoll', { banner: 'liberty', count: 1 });
  ok(!!(await resL), 'крутка за Liberty пройшла');
  eq((await vipRow(a.pid)).deposited, old + gram.cost, 'крутка за Liberty у VIP не йде');

  // Две параллельные транзакции (вход + крутка) не засчитывают одно дважды.
  console.log('  ── паралельно ──');
  await pool().query(`INSERT INTO gacha_log (player_id, banner, currency, cost, results)
    VALUES ($1, 'gram', 'gram', 7, '[]')`, [a.pid]);
  const progression = require('../server/db/repos/progression');
  const { tx } = require('../server/db');
  await Promise.all([1, 2, 3, 4].map(() => tx(t => progression.creditGachaVip(t, a.pid))));
  eq((await vipRow(a.pid)).deposited, old + gram.cost + 7, 'чотири одночасні зарахування дали +7 рівно один раз');
  a.sock.disconnect();
  await wait(200);
}

async function cleanup() {
  const q = (s, p) => pool().query(s, p).catch(() => {});
  if (made.length) {
    await wipeItemsAll(made);
    for (const t of ['gacha_log', 'player_skins', 'player_skills', 'player_vip', 'player_prefs', 'player_daily',
                     'player_season', 'player_progress', 'ledger', 'balances']) {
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
