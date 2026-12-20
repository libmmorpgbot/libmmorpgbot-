#!/usr/bin/env node
'use strict';
// ── Таланты: дерево из трёх веток на класс ──────────────────────────────────
//
//   DATABASE_URL=postgres://...@127.0.0.1:5499/liberty PG_ALLOW_PLAINTEXT=1 \
//     node dev/talents-check.js
//
// Живой клиент. Проверяется: очко тратится на узел, ярус закрыт без очков
// выше, ранг упирается в максимум, бонус доходит до характеристик в комнате,
// ключевой узел даёт бонус и плату, сброс тратит свиток и возвращает очки,
// у другого класса — своё дерево.
const io = require('socket.io-client');
const crypto = require('crypto');

const PORT = Number(process.env.TALENTS_PORT || 3150);
process.env.PORT = String(PORT);
process.env.OPS_LIVE = '0';
process.env.NODE_ENV = 'test';
process.env.TG_BOT_TOKEN = process.env.TG_BOT_TOKEN || 'test:token';

const { pool, close } = require('../server/db');
const app = require('../server/app');
const items = require('../server/db/repos/items');
const D = require('../shared/definitions');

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
const sessionOf = sock => { const ss = app.io.sockets.sockets.get(sock.id); return ss && ss.data.session; };
const qty = async (pid, item) => {
  const { rows } = await pool().query('SELECT COALESCE(SUM(qty),0)::int AS n FROM player_items WHERE player_id = $1 AND item_id = $2', [pid, item]);
  return rows[0].n;
};
const grant = async (pid, id, n) => {
  const c = await pool().connect();
  try { await c.query('BEGIN'); await items.lockPlayer(c, pid); await items.add(c, pid, id, { qty: n, source: 'test' }); await c.query('COMMIT'); }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
};
// Один запрос — один ответ: talentLearned или progressError.
async function learn(sock, node) {
  const a = once(sock, 'talentLearned').catch(() => null), b = once(sock, 'progressError').catch(() => null);
  sock.emit('talentLearn', { node });
  const r = await Promise.race([a, b]);
  return r;
}

async function main() {
  console.log('\ntalents-check\n');
  await app.boot();
  const tg = 950000000 + (process.pid % 100000);
  const sock = io(`http://127.0.0.1:${PORT}`, { transports: ['websocket'], forceNew: true });
  await once(sock, 'connect');
  sock.emit('loginTelegramWebApp', { initData: initDataFor(tg, 'tal' + String(process.pid).slice(-5)) });
  await once(sock, 'authOk');
  const { rows } = await pool().query('SELECT id FROM players WHERE telegram_id = $1', [String(tg)]);
  const pid = Number(rows[0].id); made.push(pid);
  await pool().query('UPDATE player_progress SET lvl = 60 WHERE player_id = $1', [pid]);
  sock.emit('selectChar', { type: 'mage' });
  await once(sock, 'gameStart');
  const me = () => sessionOf(sock).room.players.get(sock.id);

  console.log('  ── без очка ──');
  let r = await learn(sock, 'mage.fury.1');
  ok(r && r.msg && /очко/.test(r.msg), 'без очка не учится', JSON.stringify(r));

  await grant(pid, 'talent_point', 20);
  ok(await qty(pid, 'talent_point') === 20, 'выдано 20 очков');

  console.log('  ── ярусы ──');
  r = await learn(sock, 'mage.fury.2a');
  ok(r && /закрыт/.test(r.msg || ''), 'ярус 2 закрыт без очков в ярусе 1');
  r = await learn(sock, 'mage.guard.1');
  ok(r && r.msg && /Неизвестный|закрыт|очко/.test(r.msg) === false ? true : r && r.rank === 1, 'чужая ветка своего класса учится', JSON.stringify(r));
  r = await learn(sock, 'lev.fury.1');
  ok(r && /Неизвестный/.test(r.msg || ''), 'узел чужого класса — отказ');
  const atk0 = me().atk;
  for (let i = 0; i < 3; i++) r = await learn(sock, 'mage.fury.1');
  ok(r && r.rank === 3, 'узел 1 — ранг 3');
  r = await learn(sock, 'mage.fury.1');
  ok(r && /максимум/.test(r.msg || ''), 'выше максимума нельзя');
  await new Promise(res => setTimeout(res, 300));
  ok(me().atk > atk0, `атака выросла: ${atk0} → ${me().atk}`);
  r = await learn(sock, 'mage.fury.2a');
  ok(r && r.rank === 1, 'ярус 2 открылся');
  ok(await qty(pid, 'talent_point') === 20 - 5, 'очки списаны (5)');

  console.log('  ── ключевой узел ──');
  ok(D.TALENT_TIERS === 16 && D.TALENT_TREES.mage[0].nodes.length === 28, 'ветка: 15 ярусов, 27 узлов + ключевой');
  ok(D.TALENT_TREES.mage[0].nodes.some(n => n.notable) && D.TALENT_TREES.mage[0].nodes.some(n => n.col === 0 && n.tier === 3), 'есть особые таланты и тройные развилки');
  await grant(pid, 'talent_point', 50);
  await new Promise(res => setTimeout(res, 5500));   // окно лимита 'heavy' (40 запросов)
  // Ветка ярости по ярусам, пока в ней не 45 очков; на 15 ключевой ещё закрыт.
  const fury = D.TALENT_TREES.mage[0].nodes.filter(n => !n.keystone).sort((x, y) => x.tier - y.tier);
  const mine = { 'mage.fury.1': 3, 'mage.fury.2a': 1 };
  let spentF = 4, checked15 = false;
  for (const n of fury) {
    while ((mine[n.id] || 0) < n.max && spentF < 45) {
      r = await learn(sock, n.id);
      await new Promise(res => setTimeout(res, 150));
      if (!r || r.rank == null) { ok(false, `узел ${n.id} учится`, JSON.stringify(r)); break; }
      mine[n.id] = r.rank; spentF++;
      if (spentF === 15 && !checked15) {
        checked15 = true;
        const k = await learn(sock, 'mage.fury.ks');
        ok(k && /закрыт/.test(k.msg || ''), 'ключевой закрыт при 15 очках в ветке');
      }
    }
  }
  ok(spentF === 45, 'в ветке 45 очков', String(spentF));
  const def0 = me().def, atk1 = me().atk;
  r = await learn(sock, 'mage.fury.ks');
  ok(r && r.rank === 1, 'ключевой изучен на 45 очках');
  await new Promise(res => setTimeout(res, 300));
  ok(me().atk > atk1 && me().def < def0, `ключевой: атака ${atk1}→${me().atk}, защита ${def0}→${me().def}`);
  ok(await qty(pid, 'talent_point') === 70 - 47, 'очков осталось 23 (ещё 1 в ветке защиты)', String(await qty(pid, 'talent_point')));
  const st = sessionOf(sock) && me();
  ok(D.talentBonusTotal(mine, 'mage').critChance > 0, 'дерево даёт шанс крита');

  console.log('  ── сброс ──');
  const e1 = once(sock, 'progressError');
  sock.emit('talentReset');
  ok(/Свиток/.test((await e1).msg), 'без свитка не сбрасывается');
  await grant(pid, 'talent_reset_scroll', 1);
  const done = once(sock, 'talentResetDone');
  sock.emit('talentReset');
  const rr = await done;
  ok(rr.refunded === 47, 'вернулось 47 очков', JSON.stringify(rr));
  ok(await qty(pid, 'talent_point') === 70 && await qty(pid, 'talent_reset_scroll') === 0, 'очки в инвентаре, свиток потрачен');
  const { rows: tr } = await pool().query('SELECT talents FROM player_progress WHERE player_id = $1', [pid]);
  ok(Object.keys(tr[0].talents).length === 0, 'дерево пусто');
  await new Promise(res => setTimeout(res, 300));
  ok(Math.abs(me().atk - atk0) <= 1, 'атака вернулась', `${me().atk} vs ${atk0}`);

  console.log('  ── данные ──');
  ok(Object.keys(D.TALENT_TREES).length === 7 && Object.values(D.TALENT_TREES).every(t => t.length === 3), '7 классов × 3 ветки');
  ok(D.TALENT_DROP_MIN_LEVEL === 55 && D.TALENT_POINT_CHANCE === 0.000001 / 100, 'дроп: 55+, 0.000001%');
  sock.close();
}

main().catch(e => { console.error(e); fail++; }).finally(async () => {
  try { for (const pid of made) await pool().query('DELETE FROM players WHERE id = $1', [pid]).catch(() => {}); } catch (_) {}
  console.log(`\n  ${pass} passed, ${fail} failed\n`);
  try { await app.shutdown?.(); } catch (_) {}
  try { await close(); } catch (_) {}
  process.exit(fail ? 1 : 0);
});
