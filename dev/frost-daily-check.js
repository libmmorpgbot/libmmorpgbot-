#!/usr/bin/env node
'use strict';
// ── Рейтинг мороза: ежедневная награда за места, на настоящей базе ─────────
//
//   DATABASE_URL=... node dev/frost-daily-check.js
//
// Заказ: «в рейтинге снежинок +10 снежинок в день за 1 место, 5 за второе,
// 5 за третье и до 10 места, до 20 — +1».
//
// Сверяется то, что легло в базу: снежинки в рюкзаке, pending у полного
// рюкзака, журнал наград, и что один день не раздаётся дважды.

const { tx, query, close } = require('../server/db');
const items = require('../server/db/repos/items');
const players = require('../server/db/repos/players');
const frost = require('../server/db/repos/frost');
const D = require('../shared/definitions');

let pass = 0, fail = 0;
const ok = (c, name, got) => {
  if (c) { pass++; console.log('  \x1b[32mPASS\x1b[0m  ' + name); }
  else { fail++; console.log('  \x1b[31mFAIL\x1b[0m  ' + name + (got !== undefined ? ' — ' + JSON.stringify(got) : '')); }
};

const TAG = 'fdaily-' + String(process.pid).slice(-5);
const DAY = 86400000;
const made = [];
const bag = async pid => (await query(null, `SELECT coalesce(sum(qty), 0)::int AS n FROM player_items
  WHERE player_id = $1 AND item_id = 'snowflake' AND container = 'inventory'`, [pid])).rows[0].n;

(async () => {
  console.log(`\nfrost-daily-check  (${TAG})\n`);
  ok(D.frostDailyPrize(1) === 10, '1 место — 10 снежинок');
  ok(D.frostDailyPrize(2) === 5 && D.frostDailyPrize(3) === 5 && D.frostDailyPrize(10) === 5, '2–10 место — по 5');
  ok(D.frostDailyPrize(11) === 1 && D.frostDailyPrize(20) === 1, '11–20 место — по 1');
  ok(D.frostDailyPrize(21) === 0, '21 место и ниже — ничего');

  await tx(t => items.syncCatalog(t));
  // Чистая база дней: проверка сама решает, какой день «первый».
  await query(null, 'DELETE FROM frost_daily_runs');
  await query(null, 'DELETE FROM frost_rating');

  // 22 игрока: у i-го (0..21) — 1000 - i*10 снежинок за снеговиков.
  const ps = [];
  for (let i = 0; i < 22; i++) {
    // Числовой telegram id: рейтинг берёт только настоящие аккаунты (realPlayerSql).
    const { id } = await tx(t => players.ensure(t, String(9900000000 + process.pid * 100 + i), `${TAG}_${i}`));
    made.push(id); ps.push(id);
    await query(null, `INSERT INTO frost_rating (player_id, ice_total, snowmen, kills) VALUES ($1, $2, 1, 0)`,
      [id, 1000 - i * 10]);
  }
  const base = Date.UTC(2026, 11, 10, 12);   // полдень по МСК, 10 декабря

  const first = await frost.payDaily(base);
  ok(first && first.first && first.paid === 0, 'первая раздача после выкатки — только отметка, без выдачи', first);
  ok(await bag(ps[0]) === 0, 'за день выкатки ничего не выдано', await bag(ps[0]));

  const r1 = await frost.payDaily(base + DAY);
  ok(r1 && r1.paid === 20 && r1.total === 10 + 9 * 5 + 10 * 1, 'следующий день: 20 игрокам, всего 65 снежинок', r1);
  ok(await bag(ps[0]) === 10, '1 место — 10 в рюкзаке', await bag(ps[0]));
  ok(await bag(ps[1]) === 5 && await bag(ps[2]) === 5 && await bag(ps[9]) === 5, '2, 3 и 10 место — по 5');
  ok(await bag(ps[10]) === 1 && await bag(ps[19]) === 1, '11 и 20 место — по 1');
  ok(await bag(ps[20]) === 0 && await bag(ps[21]) === 0, '21 и 22 место — ничего');
  const rt = (await query(null, 'SELECT ice_total FROM frost_rating WHERE player_id = $1', [ps[0]])).rows[0];
  ok(Number(rt.ice_total) === 1000, 'награда не добавляется в сам рейтинг', rt);

  const again = await frost.payDaily(base + DAY + 3600000);
  ok(again === null, 'тот же день второй раз не раздаётся', again);
  const both = await Promise.all([frost.payDaily(base + 2 * DAY), frost.payDaily(base + 2 * DAY)]);
  ok(both.filter(Boolean).length === 1, 'два процесса одновременно — раздаёт только один', both);
  ok(await bag(ps[0]) === 20, '1 место через два дня — 20', await bag(ps[0]));

  const log = (await query(null, `SELECT count(*)::int AS n, sum(qty)::int AS q FROM frost_daily_prizes
    WHERE player_id = ANY($1::bigint[])`, [ps])).rows[0];
  ok(log.n === 40 && log.q === 130, 'журнал: 40 наград на 130 снежинок за два дня', log);
} )().catch(e => { fail++; console.error(e); }).finally(async () => {
  try {
    await query(null, 'DELETE FROM frost_daily_runs');
    if (made.length) await query(null, 'DELETE FROM players WHERE id = ANY($1::bigint[])', [made]);
  } catch (e) { console.error('cleanup:', e.message); }
  console.log(`\n  ${pass} пройшло, ${fail} впало\n`);
  await close();
  process.exit(fail ? 1 : 0);
});
