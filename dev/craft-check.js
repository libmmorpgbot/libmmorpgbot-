#!/usr/bin/env node
'use strict';
// ── Proof that crafting cannot conjure an item ──────────────────────────────
//
//   DATABASE_URL=... PG_CA_FILE=... node dev/craft-check.js
//
// Crafting is where items are CREATED, so it is the last place a player could
// hand themselves a sword. The tests attack it from every direction the client
// has: crafting without materials, enhancing something owned by someone else,
// opening a box with no key, and — the one that matters most — whether a failed
// craft can leave the materials spent AND the item granted.

const { pool, tx, close } = require('../server/db');
const items = require('../server/db/repos/items');
const money = require('../server/db/repos/money');
const players = require('../server/db/repos/players');
const craft = require('../server/db/repos/craft');
const { wipeItemsAll } = require('./fixtures');
const {
  UNIQUE_SET_CRAFT_RECIPES, UNIQUE_CRAFT_RECIPES, WINGS_CRAFT_RECIPES, CRAFT_ANY_GEAR_SLOTS, MAT_UPGRADE_RECIPES,
  CLASS_GEAR_SALVAGE_RECIPES, PET_CRAFT_RECIPES, BUFF_POTION_CRAFT_RECIPES, ADV_SKILL_BOOK_CRAFT,
  BOX_DEF, ITEM_DEF, CRAFT_MATS, ENHANCE_MAX, ENHANCE_BOOST_SHARDS, enhanceBoostedRate, isStackableItem,
  QUEST_DEF,
} = require('../shared/definitions');

let pass = 0, fail = 0; const failures = [];
function ok(c, name, detail) {
  if (c) { pass++; console.log(`  \x1b[32mPASS\x1b[0m  ${name}`); }
  else { fail++; failures.push(name); console.log(`  \x1b[31mFAIL\x1b[0m  ${name}${detail ? ` — ${detail}` : ''}`); }
}
const eq = (a, b, n) => ok(a === b, n, `очікував ${JSON.stringify(b)}, отримав ${JSON.stringify(a)}`);

const TAG = 'cr-' + String(process.pid).slice(-5);
const made = [];
async function mk(nick) {
  const { id } = await tx(t => players.ensure(t, `${TAG}-${nick}`, `${TAG}_${nick}`));
  made.push(id);
  await tx(t => players.setClass(t, id, 'deathknight'));
  return id;
}
const give = (pid, itemId, qty = 1, enhance = 0) => tx(async t => {
  await items.lockPlayer(t, pid);
  return items.add(t, pid, itemId, { qty, enhance });
});
const invOf = async pid => (await items.inventoryOf(null, pid)).inventory;
const countOf = async (pid, itemId) => {
  const inv = await invOf(pid);
  return inv.filter(i => i.id === itemId).reduce((n, i) => n + i.qty, 0);
};
const caught = async fn => { try { await fn(); return null; } catch (e) { return e.code || e.message; } };

async function main() {
  console.log(`\ncraft-check  (${TAG})\n`);
  await tx(t => items.syncCatalog(t));

  // ── enhancement ──────────────────────────────────────────────────────────
  console.log('  ── заточка ──');
  const p = await mk('a');
  const row = await give(p, 'sw3');

  eq(await caught(() => tx(t => craft.enhance(t, p, row, 'norm'))), 'no_stone',
    'без каменя заточити неможливо');
  eq((await invOf(p)).length, 1, 'невдала спроба нічого не забрала');

  // Someone else's item, named by row id — the only thing the client sends.
  const other = await mk('other');
  const theirRow = await give(other, 'sw3');
  await give(p, 'norm_stone', 10);
  eq(await caught(() => tx(t => craft.enhance(t, p, theirRow, 'norm'))), 'not_found',
    'заточити ЧУЖИЙ предмет за його id — відмова');
  eq(await countOf(p, 'norm_stone'), 10, 'камінь не витратився на чужий предмет');

  // A real attempt: the stone is always consumed, and the outcome is one of
  // three. Repeated so all three branches are seen.
  let seen = { success: 0, fail: 0, burned: 0 };
  for (let i = 0; i < 8; i++) {
    const r = await give(p, 'sw1');
    await give(p, 'norm_stone', 1);
    const before = await countOf(p, 'norm_stone');
    const res = await tx(t => craft.enhance(t, p, r, 'norm'));
    seen[res.outcome]++;
    eq(await countOf(p, 'norm_stone'), before - 1, `спроба ${i + 1}: камінь витрачено незалежно від результату`);
    if (res.outcome === 'burned') {
      const still = (await invOf(p)).some(x => x.rowId === r);
      ok(!still, `спроба ${i + 1}: при згорянні предмет ЗНИК`);
    }
  }
  ok(seen.success + seen.fail + seen.burned === 8, `8 спроб дали 8 результатів (успіх ${seen.success}, згоріло ${seen.burned})`);

  // A blessed stone never destroys the item.
  const safeRow = await give(p, 'sw1');
  await give(p, 'bless_stone', 6);
  for (let i = 0; i < 6; i++) {
    const res = await tx(t => craft.enhance(t, p, safeRow, 'bless'));
    if (res.outcome === 'burned') { ok(false, 'благословенний камінь знищив предмет'); break; }
  }
  ok((await invOf(p)).some(x => x.rowId === safeRow), 'благословенний камінь: предмет пережив усі невдачі');

  // ── квестов на заточку больше нет ────────────────────────────────────────
  // Все квесты — только «убей монстров» (QUEST_DEF, shared/definitions.js).
  ok(!QUEST_DEF.some(q => q.type === 'enhance'), 'квестов «заточи предмет» нет');

  // ── шкала осколков ───────────────────────────────────────────────────────
  // Безопасная заточка: каждые ENHANCE_BOOST_SHARDS звёздных осколков — +10%
  // к шансу, до 90%. +6 — свой шанс 20%, значит до потолка ровно 7 шагов.
  console.log('  ── шкала осколков ──');
  const gp = await mk('boost');
  const gRow = await give(gp, 'sw1', 1, 6);
  await give(gp, 'bless_stone', 1);
  await give(gp, 'norm_stone', 1);
  await give(gp, 'star_shard', ENHANCE_BOOST_SHARDS * 7 - 1);
  eq(await caught(() => tx(t => craft.enhance(t, gp, gRow, 'bless', { boost: 7 }))), 'no_shards',
    'на 7 шагов не хватает одного осколка — отказ');
  eq(await countOf(gp, 'bless_stone'), 1, 'отказ не съел камень');
  eq(await countOf(gp, 'star_shard'), ENHANCE_BOOST_SHARDS * 7 - 1, 'и осколки не тронуты');
  eq(await caught(() => tx(t => craft.enhance(t, gp, gRow, 'bless', { boost: 8 }))), 'bad_boost',
    'восьмой шаг — сверх 90%, за него не берут');
  eq(await caught(() => tx(t => craft.enhance(t, gp, gRow, 'norm', { boost: 1 }))), 'bad_stone',
    'осколки только с безопасной заточкой');
  await give(gp, 'star_shard', 1);
  const br = await tx(t => craft.enhance(t, gp, gRow, 'bless', { boost: 7 }));
  eq(br.rate, 90, 'шанс с 7 шагами — 90% (20 + 70)');
  eq(await countOf(gp, 'star_shard'), 0, `списано ${ENHANCE_BOOST_SHARDS * 7} осколков`);
  eq(await countOf(gp, 'bless_stone'), 0, 'и безопасный камень');
  eq(enhanceBoostedRate(6, 3), 50, '3 шага на +6: 20 + 30 = 50%');
  eq(enhanceBoostedRate(0, 5), 90, 'выше 90% не бывает');

  // The rate curve, stated as the live build states it.
  eq(craft.enhanceRate(0), 80, 'шанс на +1 — 80%');
  eq(craft.enhanceRate(7), 10, 'шанс на +8 — 10% (мінімум)');
  eq(craft.enhanceRate(14), 10, 'нижче 10% не падає');

  // Cannot go past the ceiling.
  const maxed = await give(p, 'sw1', 1, ENHANCE_MAX);
  await give(p, 'norm_stone', 1);
  eq(await caught(() => tx(t => craft.enhance(t, p, maxed, 'norm'))), 'maxed',
    `заточка понад +${ENHANCE_MAX} — відмова`);

  // A material is not enhanceable.
  const mat = await give(p, 'norm_stone', 1);
  eq(await caught(() => tx(t => craft.enhance(t, p, mat, 'norm'))), 'not_enhanceable',
    'матеріал заточити неможливо');

  // ── crafting ─────────────────────────────────────────────────────────────
  // UNIQUE_SET_CRAFT_RECIPES ('uniqueSet' family), not GEAR_CRAFT_RECIPES/
  // GEAR_TIER_CRAFT_RECIPES ('gear'/'gearTier'): both of those are gone
  // (shared/definitions.js — owner request, "Предметы" tab keeps only
  // Уникальное оружие and Уникальные сеты now). Same generic craft() engine,
  // just a different live recipe family to exercise it with — none of its
  // mats carry minEnhance, so the minEnhance-specific sections further down
  // (multi-row take ordering, craftResultEnhance) no longer have a live
  // recipe to run against; see the note where they used to be.
  console.log('  ── крафт ──');
  const c = await mk('crafter');
  const rec = UNIQUE_SET_CRAFT_RECIPES[0];

  eq(await caught(() => tx(t => craft.craft(t, c, 'uniqueSet', 0))), 'no_mats',
    'крафт без матеріалів — відмова');
  eq((await invOf(c)).length, 0, 'нічого не з’явилось');

  eq(await caught(() => tx(t => craft.craft(t, c, 'uniqueSet', 99999))), 'bad_recipe',
    'неіснуючий рецепт — відмова');
  eq(await caught(() => tx(t => craft.craft(t, c, 'нема_такої', 0))), 'bad_family',
    'вигаданий тип крафту — відмова');

  // A real craft: materials go, the item arrives.
  const c2 = await mk('crafter2');
  for (const m of rec.mats) await give(c2, m.id, m.n);
  const matsBefore = {};
  for (const m of rec.mats) matsBefore[m.id] = await countOf(c2, m.id);

  const res = await tx(t => craft.craft(t, c2, 'uniqueSet', 0));
  eq(res.outcome, 'success', `крафт ${rec.itemId} вдався (шанс ${rec.chance})`);
  eq(await countOf(c2, rec.itemId), 1, 'предмет отримано рівно один');
  for (const m of rec.mats) {
    eq(await countOf(c2, m.id), matsBefore[m.id] - m.n, `матеріал ${m.id} списано рівно ${m.n}`);
  }

  // ── boxes ────────────────────────────────────────────────────────────────
  console.log('  ── бокси ──');
  const b = await mk('boxer');
  const box = BOX_DEF[0];
  eq(await caught(() => tx(t => craft.openBox(t, b, box.id))), 'no_box',
    'відкрити бокс, якого немає, — відмова');

  await give(b, box.id, 1);
  eq(await caught(() => tx(t => craft.openBox(t, b, box.id))), 'no_key', 'без ключа — відмова');
  eq(await countOf(b, box.id), 1, 'бокс НЕ витратився при відмові через ключ');

  await give(b, box.keyId, 1);
  const opened = await tx(t => craft.openBox(t, b, box.id));
  ok(opened.itemId, `бокс дав предмет (${opened.rarity}: ${opened.itemId})`);
  eq(await countOf(b, box.id), 0, 'бокс витрачено');
  eq(await countOf(b, box.keyId), 0, 'ключ витрачено');
  const validRarities = box.odds.map(o => o.rarity);
  ok(validRarities.includes(opened.rarity), `рідкість із таблиці боксу (${validRarities.join('/')})`);

  // ── мешок Liberty (Liberty-priced box, fixed-payout open) ────────────────
  console.log('  ── мішок Liberty ──');
  const bag = BOX_DEF.find(x => x.id === 'liberty_bag');
  const lb = await mk('libertybag');
  eq(await caught(() => tx(t => craft.craftBox(t, lb, bag.id))), 'no_nexum',
    'без Liberty бокс не скрафтити');
  eq(await countOf(lb, bag.id), 0, 'нічого не з’явилось');

  await money.credit(null, lb, 'nexum', bag.nexumCost, { reason: 'seed', idemKey: `${TAG}:bag` });
  const craftedBag = await tx(t => craft.craftBox(t, lb, bag.id));
  eq(craftedBag.outcome, 'success', 'мішок скрафтено');
  eq(await countOf(lb, bag.id), 1, 'мішок отримано');
  eq((await money.balancesOf(null, lb)).nexum, 0, 'Liberty списано рівно за рецептом');

  const openedBag = await tx(t => craft.openBox(t, lb, bag.id));
  eq(openedBag.nexumReward, bag.nexumReward, 'відкриття повідомляє правильну суму');
  eq(await countOf(lb, bag.id), 0, 'мішок витрачено при відкритті');
  eq((await money.balancesOf(null, lb)).nexum, bag.nexumReward,
    `нараховано рівно ${bag.nexumReward} Liberty`);

  // The merchant moved to repos/consumables.js with the potion bag it fills —
  // it sold nothing but potions, and those are not inventory rows. Its tests
  // moved with it (dev/consumables-check.js), rather than being left here to
  // exercise a function this file no longer owns.

  // ── THE INVARIANT: a failed craft consumes nothing ───────────────────────
  // Needs a family with BOTH a real item mat (to prove it survives) and a
  // nexumCost (a failure point that fires after the mats/room checks but
  // before anything is taken) — uniqueSet has no nexumCost, so this one runs
  // against WINGS_CRAFT_RECIPES instead, the only remaining family with both.
  console.log('  ── відкат ──');
  const wr = WINGS_CRAFT_RECIPES[0];
  const wrMat = wr.mats[0]; // { rarity, n } — "any N items of this rarity", not a plain id
  const wrJunk = ITEM_DEF.find(d => CRAFT_ANY_GEAR_SLOTS.includes(d.slot) && d.rarity === wrMat.rarity);
  const r2 = await mk('rollback');
  for (let i = 0; i < wrMat.n; i++) await give(r2, wrJunk.id, 1);
  const before2 = await countOf(r2, wrJunk.id);

  // Nexum is missing, so the craft throws AFTER the room check — the materials
  // must come back with the transaction.
  eq(await caught(() => tx(t => craft.craft(t, r2, 'wings', 0))), 'no_nexum', 'без Liberty крафт відхилено');
  eq(await countOf(r2, wrJunk.id), before2, `матеріал ${wrJunk.id} НЕ витрачено при невдачі`);
  eq(await countOf(r2, wr.itemId), 0, 'предмет не створився');

  // ── minEnhance-специфічні перевірки (multi-row take, lowest-first order,
  // craftResultEnhance на реальному крафті) стояли тут і зникли РАЗОМ із
  // GEAR_CRAFT_RECIPES/GEAR_TIER_CRAFT_RECIPES — це були єдині дві родини з
  // mats:[{id, minEnhance}] (owner request: "Предметы" tab keeps only
  // Уникальное оружие/Уникальные сеты now). Сам механізм у craft.js
  // (_haveMats's minEnhance filter, the removeQty ORDER BY enhance ASC take,
  // craftResultEnhance) не чіпався і лишається коректним — просто жодного
  // живого рецепта з таким mat нема, щоб його зараз перевірити. Повернеться
  // тут само собою, якщо колись з'явиться рецепт із minEnhance-матеріалом.

  console.log('  ── рецепт за предметом ──');
  eq(craft.gearRecipeByItemId(rec.itemId).family, 'uniqueSet',
    'сет знайдено в UNIQUE_SET_CRAFT_RECIPES');
  const uniqRec = UNIQUE_CRAFT_RECIPES[0];
  eq(craft.gearRecipeByItemId(uniqRec.itemId).family, 'unique',
    'зброя знайдена в UNIQUE_CRAFT_RECIPES');
  eq(await caught(async () => craft.gearRecipeByItemId('НЕМАЄ')), 'bad_recipe',
    'вигаданий предмет — відмова, а не мовчазний перший рецепт');

  // ── advanced skill book ──────────────────────────────────────────────────
  // 10 ВЫБРАННЫХ обычных книг (навыки/пассивки любого класса) → случайная
  // легендарная книга 2 профессии СВОЕГО класса, 100% (ADV_SKILL_BOOK_CRAFT).
  // Раньше: любые 10 книг навыков → книга любого класса с шансом 30%.
  console.log('  ── книга просунутого навику ──');
  const srcIds = CRAFT_MATS.filter(m => m.skillKey).map(m => m.id);
  const advOwn = new Set(CRAFT_MATS.filter(m => m.advSkillKey && m.forClass === 'deathknight').map(m => m.id));
  const ab = await mk('advbook');

  eq(await caught(() => tx(t => craft.craftAdvSkillBook(t, ab))), 'old_client', 'без выбора книг — отказ (старый клиент)');
  eq(await caught(() => tx(t => craft.craftAdvSkillBook(t, ab, { [srcIds[0]]: 10 }))), 'no_mats', 'без книг — відмова');

  const pick = {};
  for (let i = 0; i < ADV_SKILL_BOOK_CRAFT.count; i++) {
    await give(ab, srcIds[i % srcIds.length], 1);
    pick[srcIds[i % srcIds.length]] = (pick[srcIds[i % srcIds.length]] || 0) + 1;
  }
  eq(await caught(() => tx(t => craft.craftAdvSkillBook(t, ab, { [srcIds[0]]: 1 }))), 'bad_books', 'не 10 книг — отказ');
  eq(await caught(() => tx(t => craft.craftAdvSkillBook(t, ab, { [[...advOwn][0]]: 10 }))), 'bad_books', 'легендарную книгу отдать нельзя');
  const abRes = await tx(t => craft.craftAdvSkillBook(t, ab, pick));
  eq(abRes.outcome, 'success', 'шанс 100% — всегда успех');
  eq(await items.countMatching(null, ab, { itemIds: srcIds }), 0, 'усі 10 книг списано');
  ok(advOwn.has(abRes.itemId), `видано легендарну книгу СВОГО класу (${abRes.itemId})`);

  // ── обмен 5 → выбранная книга своего класса ─────────────────────────────
  console.log('  ── обмін книг 5 → 1 ──');
  const bx = await mk('bookswap');
  const foreign = CRAFT_MATS.filter(m => m.skillKey && m.forClass !== 'deathknight').slice(0, 5);
  for (const m of foreign) await give(bx, m.id, 1);
  const giveBx = Object.fromEntries(foreign.map(m => [m.id, 1]));
  const ownTarget = CRAFT_MATS.find(m => m.skillKey && m.forClass === 'deathknight');
  const otherTarget = CRAFT_MATS.find(m => m.skillKey && m.forClass === 'mage');
  eq(await caught(() => tx(t => craft.exchangeBooks(t, bx, giveBx, otherTarget.id))), 'bad_target', 'книгу чужого класса не получить');
  eq(await caught(() => tx(t => craft.exchangeBooks(t, bx, giveBx, [...advOwn][0]))), 'bad_target', 'легендарную книгу обменом не получить');
  const bxRes = await tx(t => craft.exchangeBooks(t, bx, giveBx, ownTarget.id));
  eq(bxRes.itemId, ownTarget.id, 'получена выбранная книга');
  eq(await items.countMatching(null, bx, { itemIds: foreign.map(m => m.id) }), 0, '5 книг списано');
  eq(await items.countMatching(null, bx, { itemIds: [ownTarget.id] }), 1, 'новая книга в сумке');
  eq(await caught(() => tx(t => craft.exchangeBooks(t, bx, giveBx, ownTarget.id))), 'no_mats', 'второй раз без книг — отказ');

  // ── pet ──────────────────────────────────────────────────────────────────
  console.log('  ── питомець ──');
  const petRec = PET_CRAFT_RECIPES[0];
  const pc = await mk('pet');
  eq(await caught(() => tx(t => craft.craftPet(t, pc, petRec.rarity))), 'no_nexum',
    'без Liberty питомця не створити');
  eq((await invOf(pc)).length, 0, 'нічого не з’явилось');

  await money.credit(null, pc, 'nexum', petRec.nexumCost, { reason: 'seed', idemKey: `${TAG}:pet` });
  const petRes = await tx(t => craft.craftPet(t, pc, petRec.rarity));
  eq(petRes.outcome, 'success', 'питомця створено');
  const petDef = ITEM_DEF.find(d => d.id === petRes.itemId);
  ok(petDef && petDef.slot === 'pet' && petDef.rarity === petRec.rarity,
    `це справді питомець потрібної рідкості (${petRes.itemId})`);
  eq((await money.balancesOf(null, pc)).nexum, 0, 'Liberty списано рівно за рецептом');
  eq(await caught(() => tx(t => craft.craftPet(t, pc, 'вигадана'))), 'bad_recipe',
    'вигадана рідкість — відмова');

  // ── buff potion ──────────────────────────────────────────────────────────
  console.log('  ── банка баффа ──');
  const bpRec = BUFF_POTION_CRAFT_RECIPES[0];
  const bp = await mk('bp');
  eq(await caught(() => tx(t => craft.craftBuffPotion(t, bp, bpRec.itemId))), 'no_nexum',
    'без Liberty банку не створити');
  eq(await countOf(bp, bpRec.itemId), 0, 'нічого не з’явилось');

  await money.credit(null, bp, 'nexum', bpRec.nexumCost, { reason: 'seed', idemKey: `${TAG}:bp1` });
  const bpRes = await tx(t => craft.craftBuffPotion(t, bp, bpRec.itemId));
  eq(bpRes.outcome, 'success', 'банку створено');
  eq(await countOf(bp, bpRec.itemId), bpRec.qty, `видано рівно ${bpRec.qty} банок за рецептом`);
  eq((await money.balancesOf(null, bp)).nexum, 0, 'Liberty списано рівно за рецептом');

  // Second craft merges into the same stack rather than creating a second row.
  await money.credit(null, bp, 'nexum', bpRec.nexumCost, { reason: 'seed', idemKey: `${TAG}:bp2` });
  await tx(t => craft.craftBuffPotion(t, bp, bpRec.itemId));
  eq(await countOf(bp, bpRec.itemId), bpRec.qty * 2, 'другий крафт додався до того ж стеку');
  eq((await invOf(bp)).filter(i => i.id === bpRec.itemId).length, 1,
    'це один рядок інвентарю, а не два');

  eq(await caught(() => tx(t => craft.craftBuffPotion(t, bp, 'вигадане'))), 'bad_recipe',
    'вигадане зілля — відмова');

  // ── material upgrade ─────────────────────────────────────────────────────
  console.log('  ── апгрейд матеріалів ──');
  const mu = MAT_UPGRADE_RECIPES[0];
  const up = await mk('matup');
  eq(await caught(() => tx(t => craft.upgradeMat(t, up, mu.from))), 'no_mats', 'без матеріалів — відмова');
  await give(up, mu.from, mu.count - 1);
  eq(await caught(() => tx(t => craft.upgradeMat(t, up, mu.from))), 'no_mats',
    `${mu.count - 1} з ${mu.count} — відмова`);
  eq(await countOf(up, mu.from), mu.count - 1, 'нічого не списано');

  await give(up, mu.from, 1);
  const muRes = await tx(t => craft.upgradeMat(t, up, mu.from));
  eq(await countOf(up, mu.from), 0, `${mu.count} списано за будь-якого результату`);
  eq(await countOf(up, mu.to), muRes.outcome === 'success' ? 1 : 0,
    `результат збігається з кидком (${muRes.outcome}, шанс ${mu.chance})`);

  // Безопасная заточка: 10 обычных + 20 Liberty за штуку. Без Liberty —
  // отказ, и камни не тронуты; с ней — партия списывает и то и другое.
  const bs = MAT_UPGRADE_RECIPES.find(r => r.to === 'bless_stone');
  ok(!!bs && bs.from === 'norm_stone' && bs.count === 10 && bs.nexumCost === 20 && bs.chance === 1,
    'рецепт безпечної заточки: 10 звичайних + 20 Liberty');
  const bsP = await mk('blessup');
  await give(bsP, bs.from, bs.count * 2);
  eq(await caught(() => tx(t => craft.upgradeMat(t, bsP, bs.from))), 'no_nexum', 'без Liberty — відмова');
  eq(await countOf(bsP, bs.from), bs.count * 2, 'камені не списано при відмові');
  await money.credit(null, bsP, 'nexum', bs.nexumCost * 2, { reason: 'seed', idemKey: `${TAG}:bs` });
  const bsRes = await tx(t => craft.upgradeMat(t, bsP, bs.from, 2));
  eq(bsRes.outcome, 'success', 'партія з 2 — успіх');
  eq(await countOf(bsP, bs.from), 0, `${bs.count * 2} звичайних списано`);
  eq(await countOf(bsP, bs.to), 2, '2 безпечні заточки отримано');
  eq((await money.balancesOf(null, bsP)).nexum, 0, `${bs.nexumCost * 2} Liberty списано`);

  // ── class gear salvage ───────────────────────────────────────────────────
  // "Junk gear" is a catalog property here. The old handler asked the client's
  // copy of the inventory whether an item was stackable and what rarity it was
  // — both attacker-controlled, so a stack of potions could be salvaged as
  // thirty legendaries.
  console.log('  ── плащі та артефакти ──');
  // The UNCOMMON recipe, deliberately: 46 stackables in the catalog carry that
  // rarity and most of them are skill books. If "junk gear" were counted as
  // "things I own of this rarity" — which is what the client's copy amounted to
  // — salvaging a cloak would quietly eat the player's book collection. There
  // is no stackable common at all, so the common recipe cannot prove this and
  // the first version of this test skipped the check without saying so.
  const cg = CLASS_GEAR_SALVAGE_RECIPES.find(r => r.costRarity === 'uncommon');
  const junk = ITEM_DEF.filter(d => !isStackableItem(d) && d.rarity === cg.costRarity);
  const stackJunk = [...CRAFT_MATS, ...ITEM_DEF, ...BOX_DEF]
    .find(d => isStackableItem(d) && d.rarity === cg.costRarity);
  ok(junk.length > 0 && !!stackJunk,
    `у каталозі є і брухт (${junk.length}), і стековані (${stackJunk && stackJunk.id}) рідкості ${cg.costRarity}`);

  const sv = await mk('salvage');
  await money.credit(null, sv, 'nexum', cg.nexumCost * 2, { reason: 'seed', idemKey: `${TAG}:sv` });

  eq(await caught(() => tx(t => craft.craftClassGear(t, sv, cg.resultSlot, cg.resultRarity))),
    'no_mats', 'без брухту — відмова');

  await give(sv, stackJunk.id, cg.costCount + 5);
  eq(await caught(() => tx(t => craft.craftClassGear(t, sv, cg.resultSlot, cg.resultRarity))),
    'no_mats', 'стек тієї ж рідкості НЕ зараховується як брухт');

  for (let i = 0; i < cg.costCount; i++) await give(sv, junk[i % junk.length].id, 1);
  const svRes = await tx(t => craft.craftClassGear(t, sv, cg.resultSlot, cg.resultRarity));
  eq(svRes.outcome, 'success', 'предмет класу створено');
  const svDef = ITEM_DEF.find(d => d.id === svRes.itemId);
  ok(svDef && svDef.classItem && svDef.slot === cg.resultSlot && svDef.rarity === cg.resultRarity,
    `це справді ${cg.resultSlot} рідкості ${cg.resultRarity} (${svRes.itemId})`);
  eq(await items.countMatching(null, sv, { rarity: cg.costRarity, stackable: false }), 1,
    'брухт списано, лишився лише щойно створений предмет');
  eq(await countOf(sv, stackJunk.id), cg.costCount + 5,
    'книги НЕ зачеплені — фільтр по колонці каталогу, а не по кількості речей');
  eq((await money.balancesOf(null, sv)).nexum, cg.nexumCost, 'Liberty списано один раз');

  // ── the rolls come from crypto, not Math.random ──────────────────────────
  console.log('  ── випадковість ──');
  const vals = Array.from({ length: 4000 }, () => craft.rand());
  ok(vals.every(v => v >= 0 && v < 1), 'усі значення в [0,1)');
  const mean = vals.reduce((a, v) => a + v, 0) / vals.length;
  ok(Math.abs(mean - 0.5) < 0.03, `середнє ${mean.toFixed(3)} — розподіл рівномірний`);
  ok(new Set(vals).size > 3900, 'значення не повторюються (не зациклений генератор)');
}

async function cleanup() {
  const q = (s, p) => pool().query(s, p).catch(() => {});
  if (!made.length) return;
  // Предметы — ТЕМИ Ж ДВЕРИМА, якими їх видали. Сирий DELETE лишав у
  // item_ledger видачу без рядків, і нічна звірка справедливо кричала
  // про розходження — 216 пар 27 серпня, усі до одної тестові.
  await wipeItemsAll(made);
  for (const t of ['player_skills', 'player_vip', 'player_prefs', 'player_progress', 'ledger', 'balances']) {
    await q(`DELETE FROM ${t} WHERE player_id = ANY($1)`, [made]);
  }
  await q('DELETE FROM players WHERE id = ANY($1)', [made]);
}

main()
  .catch(err => { fail++; failures.push('НЕОБРОБЛЕНА ПОМИЛКА'); console.error('\n', err); })
  .finally(async () => {
    await cleanup(); await close();
    console.log(`\n  ${pass} пройшло, ${fail} впало`);
    if (failures.length) console.log('  впали: ' + failures.join(' · '));
    process.exit(fail ? 1 : 0);
  });
