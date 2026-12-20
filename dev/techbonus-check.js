#!/usr/bin/env node
'use strict';
// ── Награда за технические работы на настоящей базе ─────────────────────────
//
//   DATABASE_URL=... node dev/techbonus-check.js
//
// Заказ: «кнопка забрать, там награда за тех работы — 5 банок бафов каждого
// вида и 10 снежинок, забрать можно 1 раз» (TECH_BONUS, claimTechBonus в
// server/db/repos/shop.js). Сверяется то, что ЛЕГЛО в базу.

const { tx, query, close } = require('../server/db');
const players = require('../server/db/repos/players');
const shop = require('../server/db/repos/shop');
const D = require('../shared/definitions');
const { SERVER_INV_MAX } = require('../server/anticheat');
const { wipeItemsAll } = require('./fixtures');

let pass = 0, fail = 0;
const ok = (c, name, got) => {
  if (c) { pass++; console.log('  \x1b[32mPASS\x1b[0m  ' + name); }
  else { fail++; console.log('  \x1b[31mFAIL\x1b[0m  ' + name + (got !== undefined ? ' — ' + JSON.stringify(got) : '')); }
};

const TAG = 'techb-' + String(process.pid).slice(-5);
const made = [];
async function mkPlayer(suffix) {
  const { id } = await tx(t => players.ensure(t, `${TAG}-${suffix}`, `${TAG}_${suffix}`));
  made.push(id);
  return id;
}
const qtyOf = async (pid, itemId) => {
  const { rows } = await query(null, `SELECT coalesce(sum(qty), 0)::int AS n FROM player_items
    WHERE player_id = $1 AND item_id = $2 AND container = 'inventory'`, [pid, itemId]);
  return rows[0].n;
};
const BP = ['bp_hp', 'bp_exp', 'bp_gold', 'bp_regen', 'bp_atkspeed', 'bp_atk'];

(async () => {
  console.log(`\ntechbonus-check  (${TAG})\n`);
  const B = D.TECH_BONUS;
  ok(B && B.mats && B.mats.talent_point === 1 && B.mats.star_shard === 40, 'награда: 1 очко таланта и 40 звёздных осколков', B);

  const a = await mkPlayer('a');
  ok(await shop.techBonusAvailable(null, a) === true, 'новому игроку кнопка доступна');
  const res = await tx(t => shop.claimTechBonus(t, a));
  ok(res.mats && res.mats.talent_point === 1 && res.mats.star_shard === 40, 'ответ — 1 и 40', res);
  ok(await qtyOf(a, 'talent_point') === 1, 'очко таланта в рюкзаке', await qtyOf(a, 'talent_point'));
  ok(await qtyOf(a, 'star_shard') === 40, 'осколков 40 в рюкзаке', await qtyOf(a, 'star_shard'));
  ok(await qtyOf(a, 'bp_hp') === 0 && await qtyOf(a, 'snowflake') === 0, 'банок и снежинок нет');
  ok(await shop.techBonusAvailable(null, a) === false, 'после получения кнопки нет');

  let code = null;
  try { await tx(t => shop.claimTechBonus(t, a)); } catch (e) { code = e.code; }
  ok(code === 'already', 'второй раз — отказ «уже получена»', code);
  ok(await qtyOf(a, 'talent_point') === 1 && await qtyOf(a, 'star_shard') === 40, 'второй раз ничего не добавил');

  // Два запроса разом — выдача одна.
  const b = await mkPlayer('b');
  const both = await Promise.allSettled([tx(t => shop.claimTechBonus(t, b)), tx(t => shop.claimTechBonus(t, b))]);
  ok(both.filter(r => r.status === 'fulfilled').length === 1, 'два одновременных «Забрать» — выдано один раз', both.map(r => r.status));
  ok(await qtyOf(b, 'talent_point') === 1 && await qtyOf(b, 'star_shard') === 40, 'в базе — одна выдача');

  // Полный рюкзак: отказ, отметки нет — можно забрать, когда освободится место.
  const f = await mkPlayer('full');
  const weapon = D.ITEM_DEF.find(i => i.slot === 'weapon').id;
  await query(null, `INSERT INTO player_items (player_id, container, item_id, enhance, qty)
    SELECT $1, 'inventory', $2, 0, 1 FROM generate_series(1, $3)`, [f, weapon, SERVER_INV_MAX]);
  code = null;
  try { await tx(t => shop.claimTechBonus(t, f)); } catch (e) { code = e.code; }
  ok(code === 'no_room', 'рюкзак полон — отказ «нет мест»', code);
  ok(await shop.techBonusAvailable(null, f) === true, 'и награда осталась доступной');

  console.log(fail === 0
    ? `  \x1b[32m${pass} пройшло, 0 впало\x1b[0m\n`
    : `  \x1b[31m${pass} пройшло, ${fail} впало\x1b[0m\n`);
  await query(null, "DELETE FROM kv WHERE key LIKE 'tech_bonus:%' AND split_part(key, ':', 3)::bigint = ANY($1::bigint[])", [made]);
  await wipeItemsAll(made);
  await close();
  process.exit(fail === 0 ? 0 : 1);
})().catch(async (e) => {
  console.error(e);
  try { await wipeItemsAll(made); await close(); } catch { /* уже закрыто */ }
  process.exit(1);
});
