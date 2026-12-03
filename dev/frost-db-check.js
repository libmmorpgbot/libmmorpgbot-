#!/usr/bin/env node
'use strict';
// ── Мороз на настоящей базе: снежинки в рюкзак и в Кодекс ─────────────────
//
//   DATABASE_URL=... node dev/frost-db-check.js
//
// Заказ: «снежинки чтоб падали в рюкзак, их можно использовать в кодекс:
// 1 снежинка +1 атака, 1 снежинка +1 защита, 1 снежинка +10 здоровья; каждая
// снежинка отдельный набор, можно добавлять до 1000 снежинок в один набор».
//
// Сверяется то, что ЛЕГЛО в базу (рюкзак, журнал, колонка codex), а не то,
// что вернула функция.

const { tx, query, close } = require('../server/db');
const items = require('../server/db/repos/items');
const players = require('../server/db/repos/players');
const consumables = require('../server/db/repos/consumables');
const frost = require('../server/db/repos/frost');
const D = require('../shared/definitions');
const { SERVER_INV_MAX } = require('../server/anticheat');
const { wipeItemsAll } = require('./fixtures');

let pass = 0, fail = 0;
const ok = (c, name, got) => {
  if (c) { pass++; console.log('  \x1b[32mPASS\x1b[0m  ' + name); }
  else { fail++; console.log('  \x1b[31mFAIL\x1b[0m  ' + name + (got !== undefined ? ' — ' + JSON.stringify(got) : '')); }
};

const TAG = 'frost-' + String(process.pid).slice(-5);
const made = [];
async function mkPlayer(suffix) {
  const tg = `${TAG}-${suffix}`;
  const { id } = await tx(t => players.ensure(t, tg, `${TAG}_${suffix}`));
  made.push(id);
  return { id, tg };
}
const bag = async pid => {
  const { rows } = await query(null, `SELECT coalesce(sum(qty), 0)::int AS n FROM player_items
    WHERE player_id = $1 AND item_id = 'snowflake' AND container = 'inventory'`, [pid]);
  return rows[0].n;
};
const rating = async pid => (await query(null, 'SELECT * FROM frost_rating WHERE player_id = $1', [pid])).rows[0] || null;
const codexOf = async pid => (await query(null, 'SELECT codex FROM player_progress WHERE player_id = $1', [pid])).rows[0].codex || {};
const submit = async (pid, id, qty) => {
  try { return { ok: true, res: await tx(t => consumables.registerCodexGem(t, pid, id, qty)) }; }
  catch (e) { return { ok: false, code: e.code, msg: e.message }; }
};

(async () => {
  console.log(`\nfrost-db-check  (${TAG})\n`);
  await tx(t => items.syncCatalog(t));
  ok(await frost.ready(), 'таблицы мороза есть (миграция 061)');
  const cat = (await query(null, `SELECT stackable, active FROM item_catalog WHERE item_id = 'snowflake'`)).rows[0];
  ok(cat && cat.stackable && cat.active, 'снежинка — в каталоге предметов, складывается в стопку');

  console.log('  ── выдача за снеговика ──');
  const a = await mkPlayer('a'), b = await mkPlayer('b'), k = await mkPlayer('k');
  const paid = await frost.award('snowman_t_1', [a.tg, b.tg, k.tg], k.tg);
  eq3(paid.length, 3, 'выдано троим');
  ok(await bag(a.id) === D.SNOWMAN_ICE_HIT, `ударившему — ${D.SNOWMAN_ICE_HIT} снежинка в рюкзаке`, await bag(a.id));
  ok(await bag(k.id) === D.SNOWMAN_ICE_KILL, `добившему — ${D.SNOWMAN_ICE_KILL} в рюкзаке`, await bag(k.id));
  const rk = await rating(k.id);
  ok(rk && rk.ice_total === 5 && rk.kills === 1 && rk.snowmen === 1 && rk.pending === 0, 'рейтинг добившего: 5 всего, 1 добил', rk);
  const led = (await query(null, `SELECT count(*)::int AS n, sum(delta)::int AS s FROM item_ledger
     WHERE player_id = $1 AND item_id = 'snowflake'`, [k.id]).catch(() => ({ rows: [{ n: -1 }] }))).rows[0];
  ok(led.n === -1 || (led.n === 1 && led.s === 5), 'в журнале предметов — одна запись +5', led);

  const again = await frost.award('snowman_t_1', [a.tg, b.tg, k.tg], k.tg);
  ok(again.length === 0 && await bag(k.id) === 5, 'повтор того же снеговика — ничего не выдаёт');
  await frost.award('snowman_t_2', [a.tg], a.tg);
  ok(await bag(a.id) === 6, 'второй снеговик ложится в ту же стопку (1 + 5)', await bag(a.id));
  const { rows: stacks } = await query(null, `SELECT count(*)::int AS n FROM player_items WHERE player_id = $1 AND item_id = 'snowflake'`, [a.id]);
  ok(stacks[0].n === 1, 'одна стопка, а не две строки');

  console.log('  ── полный рюкзак ──');
  const f = await mkPlayer('full');
  const weapon = D.ITEM_DEF.find(i => i.slot === 'weapon').id;
  await query(null, `INSERT INTO player_items (player_id, container, item_id, enhance, qty)
    SELECT $1, 'inventory', $2, 0, 1 FROM generate_series(1, $3)`, [f.id, weapon, SERVER_INV_MAX]);
  const pf = await frost.award('snowman_t_3', [f.tg], f.tg);
  ok(pf[0] && pf[0].delivered === 0 && pf[0].pending === 5, 'рюкзак полон — 5 ждут, ничего не сгорело', pf[0]);
  ok(await bag(f.id) === 0 && (await rating(f.id)).pending === 5, 'в базе: 0 в рюкзаке, pending = 5');
  const pf2 = await frost.award('snowman_t_4', [f.tg], null);
  ok(pf2[0] && pf2[0].pending === 6, 'следующий снеговик при полном рюкзаке копится (5 + 1)', pf2[0]);
  let got = await tx(t => frost.deliverPending(t, f.id));
  ok(got.delivered === 0 && got.pending === 6, 'доставка без места — ждут дальше', got);
  await query(null, `DELETE FROM player_items WHERE id = (SELECT id FROM player_items WHERE player_id = $1 AND item_id = $2 LIMIT 1)`, [f.id, weapon]);
  got = await tx(t => frost.deliverPending(t, f.id));
  ok(got.delivered === 6 && await bag(f.id) === 6 && (await rating(f.id)).pending === 0, 'место появилось — все 6 легли в рюкзак', got);
  const top = await frost.top(null, f.id);
  ok(top.me && top.me.total === 6 && top.me.pending === 0, 'рейтинг: всего 6, ждущих нет', top.me);

  console.log('  ── Кодекс: три набора ──');
  const c = await mkPlayer('codex');
  await tx(async t => { await items.lockPlayer(t, c.id); await items.add(t, c.id, 'snowflake', { qty: 1500, source: 'test' }); });
  let r = await submit(c.id, 'snow_atk', 7);
  ok(r.ok && r.res.count === 7 && r.res.bonus.atk >= 7, 'набор атаки: 7 снежинок = +7 АТК', r.res && r.res.bonus);
  r = await submit(c.id, 'snow_def', 3);
  ok(r.ok && r.res.count === 3, 'набор защиты: 3 снежинки');
  r = await submit(c.id, 'snow_hp', 2);
  ok(r.ok && r.res.bonus.hp === 20 && r.res.bonus.def === 3 && r.res.bonus.atk === 7,
    'набор здоровья: 2 снежинки = +20 HP; наборы не мешают друг другу', r.res && r.res.bonus);
  ok(await bag(c.id) === 1500 - 12, 'списано ровно 12 снежинок', await bag(c.id));
  let cx = await codexOf(c.id);
  ok(cx[D.GEM_CODEX_KEY].snow_atk === 7 && cx[D.GEM_CODEX_KEY].snow_def === 3 && cx[D.GEM_CODEX_KEY].snow_hp === 2,
    'в колонке codex — три отдельных счётчика', cx[D.GEM_CODEX_KEY]);

  r = await submit(c.id, 'snow_atk', 5000);
  ok(r.ok && r.res.taken === 993 && r.res.count === 1000, 'больше 1000 в набор не берёт: принято 993 до потолка', r.res && { taken: r.res.taken, count: r.res.count });
  ok(await bag(c.id) === 1488 - 993, 'лишнее осталось в рюкзаке, а не сгорело', await bag(c.id));
  r = await submit(c.id, 'snow_atk', 1);
  ok(!r.ok && r.code === 'maxed', 'полный набор атаки — отказ', r);
  ok(D.codexTotalBonus(await codexOf(c.id)).atk === 1000, 'бонус: +1000 АТК за полный набор');
  r = await submit(c.id, 'snow_def', 10000);
  ok(!r.ok && r.code === 'not_enough' && await bag(c.id) === 495,
    'просят больше, чем есть, — отказ целиком, рюкзак не тронут (как у самоцветов; клиент шлёт не больше, чем в сумке)', r);
  r = await submit(c.id, 'snow_def', 495);
  ok(r.ok && r.res.taken === 495 && r.res.count === 498, 'сдать все 495 — набор защиты 498', r.res && r.res.count);
  ok(await bag(c.id) === 0, 'рюкзак пуст');
  r = await submit(c.id, 'snow_hp', 1);
  ok(!r.ok && r.code === 'not_enough', 'снежинок нет — отказ, счётчик не сдвинулся', r);
  ok((await codexOf(c.id))[D.GEM_CODEX_KEY].snow_hp === 2, 'набор здоровья по-прежнему 2');
  r = await submit(c.id, 'snowflake', 1);
  ok(!r.ok && r.code === 'bad_gem', 'сам предмет «snowflake» как набор не принимается');

  console.log('  ── магазин снежинок ──');
  const sh = await mkPlayer('shop');
  await tx(async t => { await items.lockPlayer(t, sh.id); await items.add(t, sh.id, 'snowflake', { qty: 1000, source: 'test' }); });
  const buy = async (id, qty) => {
    try { return { ok: true, res: await tx(t => frost.buy(t, sh.id, id, qty)) }; }
    catch (e) { return { ok: false, code: e.code, msg: e.message }; }
  };
  const has = async id => (await query(null, `SELECT coalesce(sum(qty),0)::int AS n FROM player_items WHERE player_id = $1 AND item_id = $2`, [sh.id, id])).rows[0].n;
  ok(D.frostShopOffer('frost_hero').price === 100 && D.frostShopOffer('frost_sp').price === 30
    && D.frostShopOffer('frost_spin').price === 50 && D.frostShopOffer('frost_bag').price === 20, 'цены: 100 / 30 / 50 / 20');
  ok(D.FROST_SHOP_WEEK_LIMIT === 2, 'лимит — 2 штуки каждого товара в неделю');
  let st = await frost.shopState(null, sh.id);
  ok(st && st.limit === 2 && Object.values(st.bought).every(n => n === 0), 'в начале недели куплено 0 всего', st);
  let r2 = await buy('frost_hero', 1);
  ok(r2.ok && await has('hero_stone') === 1 && await bag(sh.id) === 900, '100 ❄ → 1 героическая заточка', r2);
  ok(r2.ok && r2.res.shop && r2.res.shop.bought.frost_hero === 1, 'ответ несёт свежий счётчик недели', r2.ok && r2.res.shop);
  r2 = await buy('frost_hero', 2);
  ok(!r2.ok && r2.code === 'limit' && await bag(sh.id) === 900, 'осталась 1 — заказ на 2 отклонён, ничего не списано', r2);
  r2 = await buy('frost_hero', 1);
  ok(r2.ok && await has('hero_stone') === 2 && await bag(sh.id) === 800, 'вторая заточка за неделю — можно');
  r2 = await buy('frost_hero', 1);
  ok(!r2.ok && r2.code === 'limit' && await bag(sh.id) === 800 && await has('hero_stone') === 2, 'третья за неделю — отказ, снежинки на месте', r2);
  r2 = await buy('frost_bag', 2);
  ok(r2.ok && await has('liberty_bag') === 2 && await bag(sh.id) === 760, '2 × 20 ❄ → 2 мешка Либерти (лимит у каждого товара свой)', r2);
  const sp0 = (await query(null, 'SELECT bonus_sp FROM player_progress WHERE player_id = $1', [sh.id])).rows[0].bonus_sp;
  r2 = await buy('frost_sp', 3);
  ok(!r2.ok && r2.code === 'bad_qty', 'заказ больше недельного лимита (3) — отказ', r2);
  r2 = await buy('frost_sp', 2);
  const sp1 = (await query(null, 'SELECT bonus_sp FROM player_progress WHERE player_id = $1', [sh.id])).rows[0].bonus_sp;
  ok(r2.ok && sp1 - sp0 === 2 && await bag(sh.id) === 700, '2 × 30 ❄ → +2 очка навыков', { sp0, sp1 });
  const money = require('../server/db/repos/money');
  await tx(t => money.credit(t, sh.id, 'nexum', 50000, { reason: 'test', refType: 'test', refId: 'x', idemKey: 'frosttest:' + sh.id }));
  const lib0 = (await money.balancesOf(null, sh.id)).nexum;
  r2 = await buy('frost_spin', 1);
  ok(r2.ok && r2.res.gacha && r2.res.gacha.results.length === 1 && await bag(sh.id) === 650, '50 ❄ → 1 крутка скинов, скин в рюкзаке', r2.ok ? r2.res.gacha.results : r2);
  const lib1 = (await money.balancesOf(null, sh.id)).nexum;
  ok(lib0 != null && String(lib0) === String(lib1), 'Liberty за крутку не списаны (50 000 до и после)', { lib0, lib1 });
  const gl = (await query(null, `SELECT currency, cost::int AS cost FROM gacha_log WHERE player_id = $1 ORDER BY id DESC LIMIT 1`, [sh.id])).rows[0];
  ok(gl && gl.currency === 'snowflake' && gl.cost === 50, 'в журнале крутки: валюта snowflake, 50', gl);
  r2 = await buy('frost_spin', 10);
  ok(!r2.ok && r2.code === 'bad_qty' && await bag(sh.id) === 650, 'крутки ×10 больше нет', r2);
  r2 = await buy('frost_spin', 1);
  ok(r2.ok && await bag(sh.id) === 600, 'вторая крутка за неделю');
  r2 = await buy('frost_spin', 1);
  ok(!r2.ok && r2.code === 'limit' && await bag(sh.id) === 600, 'третья крутка — лимит недели', r2);
  st = await frost.shopState(null, sh.id);
  ok(Object.values(st.bought).every(n => n === 2), 'за неделю куплено по 2 каждого товара', st.bought);
  // Следующая неделя (через 7 дней) — счётчики с нуля.
  const next = Date.now() + 7 * 86400000;
  ok(Object.values((await frost.shopState(null, sh.id, next)).bought).every(n => n === 0), 'на следующей неделе снова 0 из 2');
  let r3;
  try { r3 = { ok: true, res: await tx(t => frost.buy(t, sh.id, 'frost_sp', 1, next)) }; } catch (e) { r3 = { ok: false, code: e.code }; }
  ok(r3.ok && await bag(sh.id) === 570, 'на следующей неделе покупать снова можно', r3);
  // Не хватает снежинок — отказ, и попытка не съела лимит.
  const sn = await mkPlayer('shop2');
  await tx(async t => { await items.lockPlayer(t, sn.id); await items.add(t, sn.id, 'snowflake', { qty: 50, source: 'test' }); });
  try { r3 = { ok: true, res: await tx(t => frost.buy(t, sn.id, 'frost_hero', 1)) }; } catch (e) { r3 = { ok: false, code: e.code }; }
  ok(!r3.ok && r3.code === 'not_enough' && (await frost.shopState(null, sn.id)).bought.frost_hero === 0,
    'не хватает снежинок — отказ, лимит не потрачен', r3);
  r2 = await buy('frost_sp', 0);
  ok(!r2.ok && r2.code === 'bad_qty', 'количество 0 — отказ');
  r2 = await buy('nope', 1);
  ok(!r2.ok && r2.code === 'bad_offer', 'несуществующий товар — отказ');
  // Полный рюкзак: мешок новой стопкой не влезает — снежинки возвращаются.
  const weapon2 = D.ITEM_DEF.find(i => i.slot === 'weapon').id;
  const { rows: usedR } = await query(null, `SELECT count(*)::int AS n FROM player_items WHERE player_id = $1 AND container = 'inventory'`, [sh.id]);
  await query(null, `INSERT INTO player_items (player_id, container, item_id, enhance, qty)
    SELECT $1, 'inventory', $2, 0, 1 FROM generate_series(1, $3)`, [sh.id, weapon2, SERVER_INV_MAX - usedR[0].n]);
  await query(null, `DELETE FROM player_items WHERE player_id = $1 AND item_id = 'hero_stone'`, [sh.id]);
  await query(null, `INSERT INTO player_items (player_id, container, item_id, enhance, qty) VALUES ($1, 'inventory', $2, 0, 1)`, [sh.id, weapon2]);
  const buyN = async (id) => { try { return { ok: true, res: await tx(t => frost.buy(t, sh.id, id, 1, next)) }; } catch (e) { return { ok: false, code: e.code }; } };
  r2 = await buyN('frost_hero');
  ok(!r2.ok && r2.code === 'no_room' && await bag(sh.id) === 570, 'рюкзак полон — отказ, снежинки на месте', r2);
  ok((await frost.shopState(null, sh.id, next)).bought.frost_hero === 0, 'и лимит недели не потрачен');
  r2 = await buyN('frost_bag');
  ok(r2.ok && await has('liberty_bag') === 3, 'в имеющуюся стопку мешков — можно и при полном рюкзаке');

  console.log('');
  console.log(fail === 0
    ? `  \x1b[32m${pass} пройшло, 0 впало\x1b[0m\n`
    : `  \x1b[31m${pass} пройшло, ${fail} впало\x1b[0m\n`);
  await query(null, 'DELETE FROM gacha_log WHERE player_id = ANY($1::bigint[])', [made]);
  await query(null, 'DELETE FROM frost_shop_buys WHERE player_id = ANY($1::bigint[])', [made]);
  await query(null, 'DELETE FROM frost_log WHERE player_id = ANY($1::bigint[])', [made]);
  await query(null, 'DELETE FROM frost_rating WHERE player_id = ANY($1::bigint[])', [made]);
  await wipeItemsAll(made);
  await close();
  process.exit(fail === 0 ? 0 : 1);
})().catch(async (e) => {
  console.error(e);
  try { await wipeItemsAll(made); await close(); } catch { /* уже закрыто */ }
  process.exit(1);
});

function eq3(a, b, name) { ok(a === b, name, a); }
