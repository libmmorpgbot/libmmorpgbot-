#!/usr/bin/env node
'use strict';
// ── «Снеговики» (ежедневное событие) и задания «Мороза» ─────────────────────────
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

    console.log('\n── задания «Мороза»: ежедневные ──');
    const ft = require('../server/db/repos/frosttasks');
    const pid = ids[5]; let before = await bag(pid);
    const now = Date.UTC(2026, 11, 8, 12);
    const st0 = await tx(t => ft.state(t, pid, now));
    ok(st0.tasks.length === D.FROST_TASKS.filter(x => !x.retired).length && !st0.tasks.some(x => x.id === 'tg_react') && st0.tasks.every(x => x.status === null), D.FROST_TASKS.length + ' заданий, все не начаты', st0.tasks.length);
    let err = null; try { await tx(t => ft.claim(t, pid, 'sticker', now)); } catch (e) { err = e.userMessage; }
    ok(err === 'Задание ещё не выполнено', 'невыполненное не забрать', err);
    ok(await ft.mark(null, pid, 'sticker', now) === true && await ft.mark(null, pid, 'sticker', now) === false, 'стикер отмечен один раз за день');
    const c = await tx(t => ft.claim(t, pid, 'sticker', now));
    ok(c.qty === 3 && await bag(pid) === before + 3, 'забрал — +3 снежинки', await bag(pid) - before);
    err = null; try { await tx(t => ft.claim(t, pid, 'sticker', now)); } catch (e) { err = e.userMessage; }
    ok(err === 'Награда уже получена', 'второй раз за день — нет', err);
    ok(await ft.mark(null, pid, 'sticker', now + 864e5) === true, 'на следующий день — снова');
    ok(await ft.mark(null, pid, 'cm_x', now) === false, 'еженедельное само не отмечается');

    console.log('\n── задания «Мороза»: еженедельные ──');
    before = await bag(pid);
    err = null; try { await tx(t => ft.submit(t, pid, 'cm_yt', 'https://t.me/x/1', now)); } catch (e) { err = e.code; }
    ok(err === 'bad_url', 'ссылка не той сети не принимается', err);
    const sub = await tx(t => ft.submit(t, pid, 'cm_yt', 'https://www.youtube.com/watch?v=abc&lc=Ugx', now));
    ok((await tx(t => ft.state(t, pid, now))).tasks.find(x => x.id === 'cm_yt').status === 'pending', 'YouTube — на проверке');
    err = null; try { await tx(t => ft.submit(t, pid, 'cm_yt', 'https://youtu.be/abc', now)); } catch (e) { err = e.code; }
    ok(err === 'pending', 'вторая ссылка во время проверки — нет', err);
    await tx(t => ft.decide(t, pid, 'cm_yt', sub.period, false, 'adm'));
    ok(await bag(pid) === before, 'отклонено — без награды');
    await tx(t => ft.submit(t, pid, 'cm_yt', 'https://youtu.be/abc', now));
    const dec = await tx(t => ft.decide(t, pid, 'cm_yt', sub.period, true, 'adm'));
    ok(dec && dec.approved && await bag(pid) === before + 10, 'принято — 10 снежинок', await bag(pid) - before);
    ok(await tx(t => ft.decide(t, pid, 'cm_yt', sub.period, true, 'adm')) === null && await bag(pid) === before + 10, 'повторное нажатие ничего не выдаёт');
    err = null; try { await tx(t => ft.submit(t, pid, 'cm_yt', 'https://youtu.be/q', now)); } catch (e) { err = e.code; }
    ok(err === 'done', 'на этой неделе закрыто', err);
    const next = await tx(t => ft.submit(t, pid, 'cm_yt', 'https://youtu.be/q', now + 7 * 864e5));
    ok(next.period !== sub.period, 'через неделю — снова можно', [sub.period, next.period]);
    const cards = require('../server/snow-proof-cards');
    const b = cards.buttons({ playerId: pid, taskId: 'cm_yt', period: sub.period })[0][0].callback_data;
    ok(/^sp:ok:\d+:5:[\w-]+$/.test(b) && b.length <= 64, 'кнопка админа: игрок, задание, неделя (≤64 байт)', b);

    console.log('\n── задания «Мороза»: покупки скинов ──');
    const skins = require('../server/db/repos/skins');
    const pid2 = ids[6];
    ok(await ft.mark(null, pid2, 'buy_gram', now) === true, 'покупка за GRAM — ежедневное выполнено');
    ok(await ft.mark(null, pid2, 'buy_lib', now) === true, 'покупка за Liberty — ежедневное выполнено');
    const cb = await tx(t => ft.claim(t, pid2, 'buy_gram', now));
    ok(cb.qty === 10, 'за покупку — 10 снежинок', cb.qty);
    ok(await ft.mark(null, pid2, 'gram10', now, 1) === false, '1 из 10 — ещё не выполнено');
    let g = (await tx(t => ft.state(t, pid2, now))).tasks.find(x => x.id === 'gram10');
    ok(g.progress === 1 && g.target === 10 && g.status === 'open', 'счётчик 1/10', g);
    err = null; try { await tx(t => ft.claim(t, pid2, 'gram10', now)); } catch (e) { err = e.code; }
    ok(err === 'not_done', 'до 10 награду не забрать', err);
    ok(await ft.mark(null, pid2, 'gram10', now, 10) === true, 'крутка ×10 — 10/10, выполнено');
    g = (await tx(t => ft.state(t, pid2, now))).tasks.find(x => x.id === 'gram10');
    ok(g.progress === 10 && g.status === 'done', 'счётчик не больше 10', g);
    const ready = await skins.ready().catch(() => false);
    if (ready) {
      const b0 = await bag(pid2);
      const cg = await tx(t => ft.claim(t, pid2, 'gram10', now));
      ok(cg.qty === 100 && cg.skin && cg.skin.skinId && await bag(pid2) === b0 + 100, 'награда: 100 снежинок и скин', cg);
      const sk = await query(null, `SELECT count(*)::int AS n FROM player_items WHERE player_id = $1 AND item_id = $2`, [pid2, cg.skin.skinId]);
      ok(sk.rows[0].n >= 1, 'скин лёг в сумку');
    } else console.log('  (гача не включена в тестовой базе — выдача скина не проверена)');
    ok(await ft.mark(null, pid2, 'gram10', now, 5) === false, 'после награды на этой неделе не копится');
    ok((await tx(t => ft.state(t, pid2, now + 7 * 864e5))).tasks.find(x => x.id === 'gram10').progress === 0, 'новая неделя — с нуля');
    err = null; try { await tx(t => ft.submit(t, pid2, 'gram10', 'https://t.me/a/1', now)); } catch (e) { err = e.code; }
    ok(err === 'bad_task', 'ссылкой счётчик не закрыть', err);
    await query(null, 'DELETE FROM frost_tasks WHERE player_id = ANY($1::bigint[])', [[pid, pid2]]);

    await query(null, 'DELETE FROM snow_rush_runs WHERE day = $1', [day]);
    await query(null, 'DELETE FROM players WHERE id = ANY($1::bigint[])', [ids]).catch(() => {});
    await close();
  }

  const src = require('fs').readFileSync(require('path').join(__dirname, '../server/handlers2/world.js'), 'utf8');
  const prog = require('fs').readFileSync(require('path').join(__dirname, '../server/handlers2/progression.js'), 'utf8');
  ok(/safeOn\('frostTaskClaim'/.test(prog) && /safeOn\('frostTaskLink'/.test(prog), 'есть «забрать» и «ссылка» для заданий');
  const hook = require('fs').readFileSync(require('path').join(__dirname, '../server/routes/tg-webhook.js'), 'utf8');
  ok(/'tg_msg'/.test(hook) && !/'tg_react'/.test(hook), 'чат LIBERTY 🗽: сообщение отмечает задание, реакция — нет');
  ok(/mark\(null, s\.playerId, 'sticker'\)/.test(src), 'стикер в игре отмечает задание');
  const sk = require('fs').readFileSync(require('path').join(__dirname, '../server/handlers2/skins.js'), 'utf8');
  ok(/'buy_gram' : 'buy_lib'/.test(sk) && /'gram10', Date\.now\(\), res\.count/.test(sk), 'покупка скина (не за снежинки) отмечает задания');
  const pg = require('fs').readFileSync(require('path').join(__dirname, '../server/handlers2/progression.js'), 'utf8');
  ok(/mark\(t, pid, 'buy_snow'\)/.test(pg) && require('../shared/definitions').frostTask('buy_snow'), 'крутка скина за снежинки отмечает своё задание');
  ok(/if \(result\.snowRush \|\| result\.snowman\) \{\s*ach\.bumpIn\(null, s, 'elite', 1\)/.test(src), 'снеговики засчитываются в достижения как элитные');
  ok(/if \(result\.snowRush\) \{[\s\S]{0,200}registerKill/.test(src), 'добивание идёт в зачёт события, без снежинок большого снеговика');
  console.log(`\n  ${pass} прошло, ${fail} упало\n`);
  process.exit(fail ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
