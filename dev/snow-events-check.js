#!/usr/bin/env node
'use strict';
// ── «Снеговики» (ежедневное событие) и задание «ссылка на комментарий» ──────────
//
//   DATABASE_URL=... node dev/snow-events-check.js
//
// Заказ: «событие каждый день по UTC+3 в 16:00 — Снеговики, на карте 100
// снеговиков, кто сколько успеет убить за 5 минут» и «задание во вкладке
// снега: прикрепить фото комментария в любом паблике с упоминанием игры
// LIBERTY, награда 30» (позже: «не нужно фото, пусть присылает ссылку на комментарий»).

const D = require('../shared/definitions');
const { FLOOR_IDS } = require('../server/game/floors');
const Room = require('../server/game/Room');
const rush = require('../server/game/snowrush');

let pass = 0, fail = 0;
const ok = (c, name, got) => {
  if (c) { pass++; console.log('  \x1b[32mPASS\x1b[0m  ' + name); }
  else { fail++; console.log('  \x1b[31mFAIL\x1b[0m  ' + name + (got !== undefined ? ' — ' + JSON.stringify(got) : '')); }
};

(async () => {
  console.log('\n── расписание ──');
  const mon = Date.UTC(2026, 11, 7, 10);          // 13:00 МСК
  const n1 = rush.nextStartAt(mon);
  ok(new Date(n1).toISOString() === '2026-12-07T13:00:00.000Z', 'в 16:00 МСК = 13:00 UTC того же дня', new Date(n1).toISOString());
  const n2 = rush.nextStartAt(n1 + 1000);
  ok(n2 - n1 === 864e5, 'и так каждый день', (n2 - n1) / 864e5);
  ok(D.SNOW_RUSH_MS === 5 * 60e3 && D.SNOW_RUSH_COUNT === 100, '5 минут, 100 снеговиков');

  console.log('\n── карта ──');
  const io = { to: () => ({ emit: () => {} }), emit: () => {}, sockets: { sockets: new Map() } };
  const room = new Room(FLOOR_IDS[D.SNOW_RUSH_FLOOR_KEY], io, {}, null);
  room._stopLoop();
  const got = room.spawnSnowRush(100, () => {});
  ok(got.length === 100 && room.snowRushAlive() === 100, 'встало 100 снеговиков', got.length);
  ok(got.every(e => !room._isWall(e.x, e.y)), 'ни один не в стене');
  const e0 = got[0];
  const p = { telegramId: '111', username: 'a' };
  let r;
  for (let i = 0; i < D.SNOW_RUSH_HP; i++) r = room._hitSnowman(p, e0);
  ok(r && r.killed && r.snowRush && r.killerTg === '111', `${D.SNOW_RUSH_HP} ударов — снеговик добит, в зачёт добившему`);
  const cleared = room.clearSnowRush();
  ok(cleared === 100 && room.snowRushAlive() === 0, 'конец события убирает оставшихся', cleared);

  console.log('\n── счёт и итоги ──');
  const rooms = new Map();
  let paidWith = null;
  rush._setPay(async (day, scores) => { paidWith = { day, scores }; return { day, results: [] }; });
  const rr = new Room(FLOOR_IDS[D.SNOW_RUSH_FLOOR_KEY], io, {}, null); rr._stopLoop(); rooms.set(rr.floor, rr);
  rush.init({ io, roomOf: f => rooms.get(f) });
  rush.start();
  ok(rush.isActive() && rr.snowRushAlive() === 100, 'событие началось');
  rush.registerKill({ tg: '1', name: 'Аня' }); rush.registerKill({ tg: '2', name: 'Боря' }); rush.registerKill({ tg: '2', name: 'Боря' });
  ok(rush.top()[0].name === 'Боря' && rush.top()[0].kills === 2, 'таблица — по числу добитых', rush.top());
  const fin = await rush.finish();
  ok(!rush.isActive() && rr.snowRushAlive() === 0, 'конец: снеговики убраны');
  ok(paidWith && paidWith.scores.length === 2 && paidWith.scores[0].tg === '2', 'награды — по итоговому месту', paidWith && paidWith.scores);
  ok(rush.registerKill({ tg: '1' }) === 0, 'после конца добивания не считаются');
  rush.stop();

  ok(D.snowRushPrize(1) === 30 && D.snowRushPrize(3) === 20 && D.snowRushPrize(10) === 10 && D.snowRushPrize(11) === D.SNOW_RUSH_PARTICIPANT,
    'снежинки: 1 — 30, 2–3 — 20, 4–10 — 10, остальным добившим — ' + D.SNOW_RUSH_PARTICIPANT);

  if (!process.env.DATABASE_URL) {
    console.log('\n  (без DATABASE_URL — проверки базы пропущены)');
  } else {
    const { tx, query, close } = require('../server/db');
    const items = require('../server/db/repos/items');
    const players = require('../server/db/repos/players');
    const snow = require('../server/db/repos/snowevents');
    const bag = async pid => (await query(null, `SELECT coalesce(sum(qty), 0)::int AS n FROM player_items
      WHERE player_id = $1 AND item_id = 'snowflake' AND container = 'inventory'`, [pid])).rows[0].n;
    await tx(t => items.syncCatalog(t));
    const base = 9910000000 + (process.pid % 10000) * 100;
    const ids = [];
    for (let i = 0; i < 12; i++) ids.push((await tx(t => players.ensure(t, String(base + i), `snowchk_${i}`))).id);

    console.log('\n── награды на базе ──');
    const day = 'chk-' + process.pid;
    const scores = ids.map((id, i) => ({ tg: String(base + i), kills: 20 - i, at: i }));
    const res = await snow.payRush(day, scores);
    ok(res && res.results.length === 12, 'итоги записаны всем 12', res && res.results.length);
    ok(await bag(ids[0]) === 30 && await bag(ids[1]) === 20 && await bag(ids[4]) === 10 && await bag(ids[11]) === D.SNOW_RUSH_PARTICIPANT,
      'снежинки легли в рюкзак по местам', [await bag(ids[0]), await bag(ids[1]), await bag(ids[4]), await bag(ids[11])]);
    ok(await snow.payRush(day, scores) === null, 'тот же день второй раз не платится');

    console.log('\n── задание: ссылка на комментарий ──');
    const pid = ids[5]; const before = await bag(pid);
    ok((await tx(t => snow.proofState(t, pid))).status === null, 'сначала задание не начато');
    await tx(t => snow.submitProof(t, pid));
    ok((await tx(t => snow.proofState(t, pid))).status === 'pending', 'ссылка отправлена — на проверке');
    let dup = null; try { await tx(t => snow.submitProof(t, pid)); } catch (e) { dup = e.userMessage; }
    ok(dup === 'Заявка уже на проверке', 'вторая ссылка во время проверки не принимается', dup);
    await tx(t => snow.decideProof(t, pid, false, 'adm'));
    ok((await tx(t => snow.proofState(t, pid))).status === 'rejected' && await bag(pid) === before, 'отклонено — без награды');
    await tx(t => snow.submitProof(t, pid));
    const dec = await tx(t => snow.decideProof(t, pid, true, 'adm'));
    ok(dec && dec.approved && await bag(pid) === before + D.SNOW_PROOF_REWARD, `принято — ${D.SNOW_PROOF_REWARD} снежинок`, await bag(pid) - before);
    ok(await tx(t => snow.decideProof(t, pid, true, 'adm')) === null && await bag(pid) === before + D.SNOW_PROOF_REWARD, 'повторное нажатие ничего не выдаёт');
    let again = null; try { await tx(t => snow.submitProof(t, pid)); } catch (e) { again = e.userMessage; }
    ok(again === 'Награда за задание уже получена', 'после награды задание закрыто', again);

    await query(null, 'DELETE FROM snow_rush_runs WHERE day = $1', [day]);
    await query(null, 'DELETE FROM players WHERE id = ANY($1::bigint[])', [ids]).catch(() => {});
    await close();
  }

  const prog = require('fs').readFileSync(require('path').join(__dirname, '../server/handlers2/progression.js'), 'utf8');
  ok(/safeOn\('snowProofSubmit', \(\{ url \} = \{\}\)/.test(prog) && !/data:image/.test(prog), 'задание принимает ссылку, а не фото');
  const src = require('fs').readFileSync(require('path').join(__dirname, '../server/handlers2/world.js'), 'utf8');
  ok(/if \(result\.snowRush\) \{[\s\S]{0,200}registerKill/.test(src), 'добивание идёт в зачёт события, без снежинок большого снеговика');
  console.log(`\n  ${pass} прошло, ${fail} упало\n`);
  process.exit(fail ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
