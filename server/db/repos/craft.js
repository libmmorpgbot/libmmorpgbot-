'use strict';
// ── Crafting, enhancement, boxes, the merchant ──────────────────────────────
// This is where items are CREATED, so it is the last place a player could hand
// themselves something. Two changes from the old handlers matter more than the
// port itself.
//
// 1. AN ITEM IS NAMED BY ITS ROW, NOT BY (id, enhance).
//
//    enhanceItem took { id, enhance, slot } and searched the inventory for
//    something matching. With two identical items that is ambiguous, and the
//    old code carries a whole logging path (_enhNotFound, 'enhance_slot_
//    mismatch') built to investigate when the search found the wrong one or
//    nothing at all. A row id is unambiguous by construction: the WHERE clause
//    is `id = $1 AND player_id = $2`, so it either names an item this player
//    owns or it names nothing.
//
// 2. THE ROLLS USE crypto, NOT Math.random.
//
//    V8's Math.random is xorshift128+, whose internal state can be recovered
//    from a handful of consecutive outputs. Every roll here decides the value
//    of something convertible to GRAM and then to TON — an enhancement that
//    doubles an item's worth, a box that yields a legendary. That is a bad
//    place for a PRNG whose next output is predictable from its last few, and
//    crypto.randomInt costs nothing at these rates.
//
// Everything runs inside the caller's transaction, so a craft that fails
// halfway consumes nothing: the old code had to order its writes carefully so
// materials were taken only after the result was secured, and get that
// ordering right in eight separate handlers.

const crypto = require('crypto');
const { query } = require('../index');
const items = require('./items');
const money = require('./money');
const {
  ENHANCE_MAX, ENHANCE_BOOST_SHARDS, BOSS_LAIR_SHARD_ID, enhanceBaseRate, enhanceBoostMaxSteps, enhanceBoostedRate, ENHANCEABLE_SLOTS, ITEM_DEF, BOX_DEF, CRAFT_MATS, CHEST_BUFF_POTION_IDS, CHEST_SHARD_ID,
  PET_CRAFT_RECIPES,
  MAT_UPGRADE_RECIPES, MAT_UPGRADE_MAX_BATCH, CLASS_GEAR_SALVAGE_RECIPES, UNIQUE_CRAFT_RECIPES,
  UNIQUE_SET_CRAFT_RECIPES,
  ADV_SKILL_BOOK_CRAFT, craftResultEnhance, BOOK_EXCHANGE, isExchangeBook, bookExchangeTargets, advBooksForClass, BUFF_POTION_CRAFT_RECIPES,
  CRAFT_ANY_GEAR_SLOTS, WINGS_CRAFT_RECIPES, boxLootPool,
  ITEM_STAR_MAX, ITEM_STAR_MIN_ENHANCE,
} = require('../../../shared/definitions');

class CraftError extends Error {
  constructor(code, msg) { super(msg); this.code = code; this.userMessage = msg; }
}
const err = (code, msg) => { throw new CraftError(code, msg); };

// A uniform random float in [0,1) from crypto. randomInt over a large range
// then divided, rather than reading bytes by hand — the modulo bias people get
// wrong is already handled inside randomInt.
const RAND_MAX = 2 ** 30;
function rand() { return crypto.randomInt(RAND_MAX) / RAND_MAX; }

// Choosing WHICH legendary a salvage or a recycle produces is worth as much
// as rolling whether it produces one, so it comes from the same source.
function pickOne(list) { return list[crypto.randomInt(list.length)]; }

// ── enhancement ─────────────────────────────────────────────────────────────
// Success rate is max(10, 80 - enhance*10) percent, exactly as the live build.
// A normal stone destroys the item on a miss; a blessed one does not.
function enhanceRate(current) {
  return enhanceBaseRate(current);
}

// opts.boost — шаги осколками (только с безопасным камнем): каждый стоит
// ENHANCE_BOOST_SHARDS звёздных осколков и даёт +10% к шансу, до 90%.
async function enhance(db, playerId, rowId, stoneType, opts = {}) {
  await items.lockPlayer(db, playerId);

  // 'hero' — героическая заточка: 100%, без слома и без отката.
  const stoneId = stoneType === 'hero' ? 'hero_stone' : stoneType === 'bless' ? 'bless_stone' : 'norm_stone';
  const boost = Math.max(0, Math.floor(Number(opts.boost) || 0));
  if (boost && stoneType !== 'bless') err('bad_stone', 'Осколки — только с безопасной заточкой');

  // The target, named by row and scoped to this player. FOR UPDATE so a
  // concurrent equip cannot move it out from under the roll.
  const { rows } = await query(db, `
    SELECT i.id, i.item_id, i.enhance, i.container, i.slot, c.enhanceable
      FROM player_items i JOIN item_catalog c ON c.item_id = i.item_id
     WHERE i.id = $1 AND i.player_id = $2
     FOR UPDATE OF i`, [rowId, playerId]);
  if (!rows.length) err('not_found', 'Предмет не найден');
  const it = rows[0];

  if (!it.enhanceable || !ENHANCEABLE_SLOTS.has(it.slot || _slotOf(it.item_id))) {
    err('not_enhanceable', 'Этот предмет нельзя точить');
  }
  if (it.enhance >= ENHANCE_MAX) err('maxed', 'Уже максимальная заточка');
  // BEFORE the stone. A normal stone can burn this row, and if the burn is
  // going to be refused by a foreign key the whole transaction rolls back —
  // refunding the stone and leaving the item intact. That is a free attempt,
  // repeatable to +15. Checked here, nothing is spent and nothing rolls back.
  if (stoneType === 'norm') await items.assertDestroyable(db, rowId);

  // The stone is consumed whether the roll succeeds or not — that is the cost
  // of the attempt, and taking it first means a failed roll cannot leave the
  // player holding a stone they already spent.
  if (!await items.removeQty(db, playerId, stoneId, 1)) {
    err('no_stone', 'Нет камня заточки');
  }
  // Шагов не больше, чем нужно до потолка: лишние осколки сверх 90% ничего
  // бы не дали, и брать за них плату нельзя.
  if (boost > enhanceBoostMaxSteps(it.enhance)) err('bad_boost', 'Шанс уже на максимуме');
  // Осколки — та же плата за попытку, что и камень, и в той же транзакции:
  // не хватило — отказ откатывает и камень.
  const shards = boost * ENHANCE_BOOST_SHARDS;
  if (shards && !await items.removeQty(db, playerId, BOSS_LAIR_SHARD_ID, shards)) {
    err('no_shards', `Нужно ${shards} звёздных осколков`);
  }

  const rate = stoneType === 'hero' ? 100 : enhanceBoostedRate(it.enhance, boost);
  const success = stoneType === 'hero' || rand() * 100 < rate;

  // Only a WORN piece moves the battle rating: enhanceBonus is added in
  // repos/stats.js from the equipped rows and from nothing else, so sharpening
  // something in the bag changes no number the board reads. `it.container` is
  // already in hand from the SELECT above — the alternative is refreshing on
  // every attempt, which would put a full load()+compute() behind the button
  // players press hundreds of times in a row.
  const worn = it.container === 'equipment';

  if (success) {
    // No item_ledger row: the account holds exactly what it held a moment ago,
    // one of this item, and the ledger counts quantities rather than value.
    // The stone that paid for the attempt WAS recorded, by items.removeQty
    // above — so the cost of enhancing is in the ledger even though the result
    // is not. What the item is worth afterwards is player_logs' subject.
    await query(db, 'UPDATE player_items SET enhance = enhance + 1 WHERE id = $1', [rowId]);
    if (worn) await require('./stats').refreshBm(db, playerId);
    return { outcome: 'success', rowId, itemId: it.item_id, from: it.enhance, to: it.enhance + 1, rate, boost };
  }
  if (stoneType === 'bless') {
    // Безопасный камень: предмет не горит, но заточка падает на 1 (не ниже
    // +0) — решение владельца, раньше промах не менял ничего. GREATEST в
    // самом UPDATE, а не проверка выше: строка уже заперта FOR UPDATE, и
    // значение, которое падает, — то, что лежит в базе, а не то, что
    // прочитали. Рейтинг пересчитывается, только если вещь надета и уровень
    // действительно сдвинулся.
    const to = Math.max(0, it.enhance - 1);
    if (to !== it.enhance) {
      await query(db, 'UPDATE player_items SET enhance = GREATEST(enhance - 1, 0) WHERE id = $1', [rowId]);
      if (worn) await require('./stats').refreshBm(db, playerId);
    }
    return { outcome: 'fail', rowId, itemId: it.item_id, from: it.enhance, to, rate, boost };
  }
  // Burned. The row is deleted, which is what makes the loss real rather than
  // a flag some later read has to remember to honour.
  //
  // RETURNING feeds the ledger what it needs from the row on its way out. This
  // is one of the five paths that destroy an item WITHOUT going through
  // repos/items.js, so the ledger write is here rather than inherited — a path
  // that skips it is a hole in the invariant, not a missing log line.
  const { rows: burned } = await query(db,
    'DELETE FROM player_items WHERE id = $1 AND player_id = $2 RETURNING item_id, qty', [rowId, playerId]);
  if (burned.length) {
    await items.ledger(db, playerId, burned[0].item_id, -Number(burned[0].qty),
      { rowId, reason: 'enhance_burn', refType: 'enhance', refId: String(it.enhance) });
  }
  // A worn piece that burned is a slot that just emptied — the largest single
  // drop a rating can take outside a rebirth, and the one a player is most
  // likely to check afterwards.
  if (worn) await require('./stats').refreshBm(db, playerId);
  return { outcome: 'burned', rowId, itemId: it.item_id, from: it.enhance, to: null, rate };
}

// ── звёзды экипировки ───────────────────────────────────────────────────────
// Основная вещь (rowId, может быть надета) + материал (matRowId, только из
// сумки): тот же предмет, обе не ниже +ITEM_STAR_MIN_ENHANCE, равные звёзды
// ниже ITEM_STAR_MAX. Основная получает +1 звезду и сохраняет свою заточку,
// материал сгорает. Без броска — результат известен до нажатия.
async function starUp(db, playerId, rowId, matRowId) {
  const { hasColumn } = require('../index');
  if (!await hasColumn('player_items', 'stars')) err('off', 'Звёзды экипировки ещё не включены на сервере');
  const a = Math.floor(Number(rowId)), b = Math.floor(Number(matRowId));
  if (!(a > 0) || !(b > 0)) err('bad_row', 'Предмет не найден');
  if (a === b) err('same_row', 'Нужна вторая такая же вещь');

  await items.lockPlayer(db, playerId);
  const { rows } = await query(db, `
    SELECT i.id, i.item_id, i.enhance, i.stars, i.container, i.slot, c.enhanceable, c.name
      FROM player_items i JOIN item_catalog c ON c.item_id = i.item_id
     WHERE i.id = ANY($1::bigint[]) AND i.player_id = $2
     FOR UPDATE OF i`, [[a, b], playerId]);
  const tgt = rows.find(r => Number(r.id) === a);
  const mat = rows.find(r => Number(r.id) === b);
  if (!tgt || !mat) err('not_found', 'Предмет не найден — список обновлён');
  if (!tgt.enhanceable || !ENHANCEABLE_SLOTS.has(tgt.slot || _slotOf(tgt.item_id))) {
    err('not_starable', 'Этой вещи нельзя добавить звезду');
  }
  if (tgt.container !== 'inventory' && tgt.container !== 'equipment') err('not_found', 'Предмет не найден');
  if (mat.container !== 'inventory') err('mat_not_inv', 'Вторая вещь должна лежать в сумке');
  if (mat.item_id !== tgt.item_id) err('not_same', 'Нужна точно такая же вещь');
  const st = Number(tgt.stars) || 0;
  if (st >= ITEM_STAR_MAX) err('maxed', `У вещи уже ${ITEM_STAR_MAX} звёзд`);
  if ((Number(mat.stars) || 0) !== st) err('stars_differ', `Нужна такая же вещь с ${st} ★`);
  if (tgt.enhance < ITEM_STAR_MIN_ENHANCE || mat.enhance < ITEM_STAR_MIN_ENHANCE) {
    err('low_enhance', `Обе вещи должны быть заточены не ниже +${ITEM_STAR_MIN_ENHANCE}`);
  }
  // Материал сгорает — руны из него сначала вынуть, и рыночная ссылка не
  // должна откатить всю транзакцию (assertDestroyable, как у заточки).
  await items.assertDestroyable(db, b);

  const { rows: eaten } = await query(db,
    'DELETE FROM player_items WHERE id = $1 AND player_id = $2 RETURNING item_id, qty', [b, playerId]);
  if (!eaten.length) err('not_found', 'Предмет не найден');
  await items.ledger(db, playerId, eaten[0].item_id, -Number(eaten[0].qty),
    { rowId: b, reason: 'star_merge', refType: 'star', refId: String(a) });
  await query(db, 'UPDATE player_items SET stars = stars + 1 WHERE id = $1', [a]);
  if (tgt.container === 'equipment') await require('./stats').refreshBm(db, playerId);
  return { rowId: a, itemId: tgt.item_id, name: tgt.name, stars: st + 1, enhance: tgt.enhance, consumed: b };
}

function _slotOf(itemId) {
  const d = ITEM_DEF.find(x => x.id === itemId);
  return d ? d.slot : null;
}

// ── recipes ─────────────────────────────────────────────────────────────────
// Every recipe family shares one shape: consume `mats`, optionally spend Nexum,
// roll `chance`, produce `itemId`. Handling them through one function rather
// than eight near-identical handlers is what stops the families drifting apart
// — in the old code each had its own copy of "take the materials, then grant",
// and the ordering had to be right in all eight.
const FAMILIES = {
  pet:        PET_CRAFT_RECIPES,
  matUpgrade: MAT_UPGRADE_RECIPES,
  classGear:  CLASS_GEAR_SALVAGE_RECIPES,
  unique:     UNIQUE_CRAFT_RECIPES,
  uniqueSet:  UNIQUE_SET_CRAFT_RECIPES,
  wings:      WINGS_CRAFT_RECIPES,
};

// ── ингредиент «любые N предметов такой-то редкости» ────────────────────────
// У всех прежних рецептов материал — конкретный id. Плащи, артефакты и крылья
// просят другое: «50 необычных предметов, 5 рар». Перечислять это списком id
// нельзя — их сотня, и каждый новый предмет пришлось бы дописывать в каждый
// рецепт.
//
// Что берётся и в каком порядке — не мелочь, а главное здесь:
//
//   ТОЛЬКО инвентарь         надетое не трогаем никогда;
//   ТОЛЬКО семь слотов       из тех, что падают с мобов (CRAFT_ANY_GEAR_SLOTS).
//                            Плащ, артефакт, питомец и крылья не считаются и
//                            не тратятся: иначе крылья собирались бы из
//                            редкого плаща, и человек узнал бы об этом после
//                            нажатия;
//   ПОРЯДОК                  сперва самые незаточенные, потом самые старые.
//                            Съесть чей-то +9 меч ради плаща — это то, за что
//                            не прощают.
const _ANY_SET = CRAFT_ANY_GEAR_SLOTS;
const _ANY_IDS_BY_RARITY = new Map();
for (const d of ITEM_DEF) {
  if (!_ANY_SET.includes(d.slot)) continue;
  if (!_ANY_IDS_BY_RARITY.has(d.rarity)) _ANY_IDS_BY_RARITY.set(d.rarity, []);
  _ANY_IDS_BY_RARITY.get(d.rarity).push(d.id);
}
const _isAnyMat = (m) => !!(m && m.rarity && !m.id);

// Сколько таких предметов лежит в инвентаре. Считает ШТУКИ (qty), а не строки:
// одинаковые предметы лежат стопками.
async function _anyRarityCount(db, playerId, rarity) {
  const ids = _ANY_IDS_BY_RARITY.get(rarity) || [];
  if (!ids.length) return 0;
  const { rows } = await query(db, `
    SELECT COALESCE(sum(qty), 0)::int n FROM player_items
     WHERE player_id = $1 AND container = 'inventory' AND item_id = ANY($2)`,
    [playerId, ids]);
  return rows[0].n;
}

// Снимает ровно `need` штук, в описанном выше порядке. Возвращает список того,
// что съедено, — он уходит в ответ игроку: «потрачено» без перечисления это
// как раз тот случай, когда человек не может проверить, что у него взяли.
async function _takeAnyRarity(db, playerId, rarity, need) {
  const ids = _ANY_IDS_BY_RARITY.get(rarity) || [];
  const { rows } = await query(db, `
    SELECT id, item_id, qty, enhance FROM player_items
     WHERE player_id = $1 AND container = 'inventory' AND item_id = ANY($2)
     ORDER BY enhance ASC, id ASC`, [playerId, ids]);
  const eaten = [];
  let left = need;
  for (const r of rows) {
    if (left <= 0) break;
    const take = Math.min(left, Number(r.qty));
    // removeQty, а не удаление строки: предметы лежат стопками, и снять надо
    // ровно `take` штук. Он и сам режет пул в том же порядке (ORDER BY
    // enhance, id), так что порядок соблюдён с обоих концов.
    if (!await items.removeQty(db, playerId, r.item_id, take,
        { enhance: r.enhance || 0, reason: 'craft' })) {
      err('no_mats', `Не хватает предметов редкости ${rarity}`);
    }
    eaten.push({ id: r.item_id, qty: take, enhance: r.enhance || 0 });
    left -= take;
  }
  if (left > 0) err('no_mats', `Не хватает предметов редкости ${rarity}`);
  return eaten;
}

function recipeOf(family, index) {
  const list = FAMILIES[family];
  if (!Array.isArray(list)) err('bad_family', 'Неизвестный тип крафта');
  const rec = list[Math.floor(Number(index))];
  if (!rec) err('bad_recipe', 'Рецепт не найден');
  return rec;
}

// Checks the materials WITHOUT consuming them, so a craft that cannot proceed
// says so before anything is taken. Inside a transaction this is belt and
// braces — a throw would roll it back anyway — but a clear refusal is a better
// answer to the player than a rolled-back mystery.
async function _haveMats(db, playerId, mats) {
  for (const m of mats || []) {
    if (_isAnyMat(m)) {
      if (await _anyRarityCount(db, playerId, m.rarity) < (m.n || 1)) return m;
      continue;
    }
    const { rows } = await query(db, `
      SELECT COALESCE(sum(qty), 0)::int n FROM player_items
       WHERE player_id = $1 AND container = 'inventory' AND item_id = $2
         AND enhance >= $3`, [playerId, m.id, m.minEnhance || 0]);
    if (rows[0].n < (m.n || 1)) return m;
  }
  return null;
}

async function craft(db, playerId, family, index) {
  await items.lockPlayer(db, playerId);
  const rec = recipeOf(family, index);

  const missing = await _haveMats(db, playerId, rec.mats);
  if (missing) {
    // Отказ называет ровно то, чего не хватает. Для ингредиента по редкости
    // это «50 необычных», а не id, которого у него и нет.
    if (_isAnyMat(missing)) {
      const have = await _anyRarityCount(db, playerId, missing.rarity);
      err('no_mats', `Нужно ${missing.n} предметов редкости «${missing.rarity}» (есть ${have})`);
    }
    err('no_mats', `Не хватает материалов: ${missing.id}${missing.minEnhance ? ` +${missing.minEnhance}` : ''}`);
  }
  // Room BEFORE anything is consumed. A craft that produces an item with
  // nowhere to go would otherwise eat the materials and hand back nothing.
  if (!await items.hasRoomFor(db, playerId, rec.itemId)) {
    err('no_room', 'Инвентарь полон');
  }

  if (rec.nexumCost > 0) {
    const paid = await money.spend(db, playerId, 'nexum', rec.nexumCost, {
      reason: 'craft', refType: 'recipe', refId: `${family}:${index}`,
      // Not idempotent across attempts, deliberately: crafting the same recipe
      // twice is two legitimate crafts, so the key has to differ. A random
      // component makes each attempt its own event while still protecting
      // against a single attempt being applied twice inside one transaction.
      idemKey: `craft:${playerId}:${family}:${index}:${crypto.randomUUID()}`,
    });
    if (!paid) err('no_nexum', 'Недостаточно Liberty');
  }

  const eatenAny = [];
  for (const m of rec.mats || []) {
    if (_isAnyMat(m)) {
      eatenAny.push(...await _takeAnyRarity(db, playerId, m.rarity, m.n || 1));
      continue;
    }
    // minEnhance, not enhance. _haveMats counts copies at OR ABOVE the required
    // enhancement, so the take has to mean the same thing — the earlier version
    // passed no filter at all, which let a player pass the check on two +8 and
    // pay with two +0, keeping the enhanced pair. Same word, same meaning, both
    // ends of the operation.
    if (!await items.removeQty(db, playerId, m.id, m.n || 1,
        { minEnhance: m.minEnhance || null })) {
      // Unreachable after _haveMats inside the same transaction, and a throw
      // rather than a return because reaching it means the two disagree.
      err('no_mats', `Не хватает материалов: ${m.id}`);
    }
  }

  const chance = rec.chance == null ? 1 : Number(rec.chance);
  const success = chance >= 1 || rand() < chance;
  if (!success) return { outcome: 'fail', family, index, chance };

  // craftResultEnhance, not `rec.enhance` — no recipe has ever had that field,
  // so this granted +0 for every craft while the crafting window showed the
  // player a +6 item. See the function in shared/definitions.js.
  const rowId = await items.add(db, playerId, rec.itemId,
    { qty: rec.qty || 1, enhance: craftResultEnhance(rec), source: 'craft', sourceRef: String(rec.itemId) });
  if (rowId === null) err('no_room', 'Инвентарь полон');
  // `eaten` уходит игроку списком: крафт по редкости съедает предметы, которые
  // человек сам не выбирал, и он имеет право видеть, какие именно.
  return { outcome: 'success', family, index, chance, itemId: rec.itemId, rowId,
           eaten: eatenAny.length ? eatenAny : undefined };
}

// The advanced-book recycle: ten regular skill books of ANY class and slot,
// mixed freely, for one random advanced book at 30%.
//
// The first version of this function was wrong in a way worth recording,
// because the shape of the mistake will recur. It assumed ADV_SKILL_BOOK_CRAFT
// looked like the other recipes — `{ mats, itemId }` — and it does not; it is
// `{ count, chance }`, and the pool and the result are both computed rather
// than listed. So `_haveMats(undefined)` found nothing missing, `rec.itemId`
// was undefined, and the handler answered "Неизвестная книга" every single
// time. It never crafted anything, and the suite never called it.
//
// The general lesson: a table of recipes is not a schema. Three of the six
// families here carry a different shape, and treating the odd ones as if they
// were `gear` produces functions that fail silently rather than loudly.
// ── книги: выбранные игроком ────────────────────────────────────────────────
// give — { bookId: qty } из сумки: только обычные книги (навыки и пассивки,
// isExchangeBook), ровно `need` штук. Списываются по одному виду за раз; не
// хватило любого — отказ, и вся транзакция откатывается.
// need — ровно столько книг; либо { multipleOf, max } — кратно multipleOf, не больше max.
async function _takeBooks(db, playerId, give, need, why) {
  if (!give || typeof give !== 'object' || Array.isArray(give)) err('bad_books', 'Выберите книги');
  const entries = Object.entries(give).map(([id, q]) => [String(id), Math.floor(Number(q))]).filter(([, q]) => q > 0);
  let total = 0;
  for (const [id, q] of entries) {
    if (!Number.isSafeInteger(q)) err('bad_books', 'Неверное количество');
    if (!isExchangeBook(CRAFT_MATS.find(m => m.id === id))) err('bad_books', 'Эту книгу нельзя обменять');
    total += q;
  }
  if (typeof need === 'object') {
    if (!total || total % need.multipleOf !== 0 || total > need.max) {
      err('bad_books', `Выберите ${need.multipleOf}, ${need.multipleOf * 2}… книг — кратно ${need.multipleOf} (выбрано ${total})`);
    }
  } else if (total !== need) err('bad_books', `Выберите ровно ${need} книг (выбрано ${total})`);
  for (const [id, q] of entries) {
    if (!await items.removeQty(db, playerId, id, q, { reason: why, refType: 'books' })) {
      const def = CRAFT_MATS.find(m => m.id === id);
      err('no_mats', `Не хватает: ${def ? def.name : id} ×${q}`);
    }
  }
  return entries;
}
async function _classOf(db, playerId) {
  const { rows } = await query(db, 'SELECT char_class FROM player_progress WHERE player_id = $1', [playerId]);
  const cls = rows[0] && rows[0].char_class;
  if (!cls) err('no_class', 'Сначала выберите класс');
  return cls;
}

// 10 выбранных книг → случайная легендарная книга 2 профессии СВОЕГО класса
// (ADV_SKILL_BOOK_CRAFT, 100%). Книги выбирает игрок: молча съесть «любые
// десять» значило бы сжечь ту, которую он собирался выучить.
async function craftAdvSkillBook(db, playerId, give) {
  await items.lockPlayer(db, playerId);
  const need = ADV_SKILL_BOOK_CRAFT.count;
  if (!give) err('old_client', 'Обновите игру — книги теперь выбираются вручную');
  const cls = await _classOf(db, playerId);
  const pool = advBooksForClass(cls);
  if (!pool.length) err('bad_recipe', 'Для вашего класса нет легендарных книг');
  await _takeBooks(db, playerId, give, need, 'craft_mats');
  if (rand() >= ADV_SKILL_BOOK_CRAFT.chance) {
    return { outcome: 'fail', chance: ADV_SKILL_BOOK_CRAFT.chance, spent: need };
  }
  const out = pickOne(pool);
  const rowId = await items.add(db, playerId, out.id, { source: 'craft', sourceRef: 'advbook:' + out.id });
  if (rowId === null) err('no_room', 'Инвентарь полон');
  return { outcome: 'success', chance: ADV_SKILL_BOOK_CRAFT.chance, itemId: out.id, rowId, spent: need };
}

// 5 выбранных книг → выбранная обычная книга своего класса (BOOK_EXCHANGE).
async function exchangeBooks(db, playerId, give, targetId) {
  await items.lockPlayer(db, playerId);
  const cls = await _classOf(db, playerId);
  const target = bookExchangeTargets(cls).find(m => m.id === String(targetId));
  if (!target) err('bad_target', 'Эту книгу нельзя получить обменом для вашего класса');
  // Кратно count: 5 книг → 1, 10 → 2, … (не больше maxQty за раз).
  const N = BOOK_EXCHANGE.count;
  const entries = await _takeBooks(db, playerId, give, { multipleOf: N, max: N * (BOOK_EXCHANGE.maxQty || 1) }, 'craft_mats');
  const spent = entries.reduce((s, [, q]) => s + q, 0);
  const qty = Math.floor(spent / N);
  const rowId = await items.add(db, playerId, target.id, { qty, source: 'craft', sourceRef: 'bookswap:' + target.id });
  if (rowId === null) err('no_room', 'Инвентарь полон');
  return { outcome: 'success', itemId: target.id, rowId, spent, qty };
}

// ── pet ─────────────────────────────────────────────────────────────────────
// Liberty in, a random pet of the chosen rarity out. No materials.
//
// Everything the old handler did around this — an economy lock, a busy
// counter, a re-read of the session after the await, a cross-session hand-off
// to another socket, and a manual refund when that hand-off failed — existed
// because the charge and the grant were separate writes with an await between
// them. They are one transaction here, so all of it is gone: if the grant
// cannot happen the charge never committed, and there is nothing to refund
// because nothing was taken.
async function craftPet(db, playerId, rarity) {
  await items.lockPlayer(db, playerId);
  const rec = PET_CRAFT_RECIPES.find(r => r.rarity === rarity);
  if (!rec) err('bad_recipe', 'Неизвестная редкость питомца');

  const candidates = ITEM_DEF.filter(d => d.slot === 'pet' && d.rarity === rarity);
  if (!candidates.length) err('bad_recipe', 'Питомцы этой редкости не найдены');

  const pet = pickOne(candidates);
  if (!await items.hasRoomFor(db, playerId, pet.id)) err('no_room', 'Инвентарь полон');

  if (rec.nexumCost > 0) {
    const paid = await money.spend(db, playerId, 'nexum', rec.nexumCost, {
      reason: 'craft_pet', refType: 'pet', refId: String(rarity),
      idemKey: `craft_pet:${playerId}:${rarity}:${crypto.randomUUID()}`,
    });
    if (!paid) err('no_nexum', 'Недостаточно Liberty');
  }

  const chance = rec.chance == null ? 1 : Number(rec.chance);
  if (chance < 1 && rand() >= chance) return { outcome: 'fail', rarity, chance, cost: rec.nexumCost };

  const rowId = await items.add(db, playerId, pet.id, { source: 'craft', sourceRef: 'pet:' + pet.id });
  if (rowId === null) err('no_room', 'Инвентарь полон');
  return { outcome: 'success', rarity, chance, cost: rec.nexumCost, itemId: pet.id, rowId };
}

// ── buff potions ────────────────────────────────────────────────────────────
// Liberty in, a fixed ×qty stack of the chosen buff jar out — no roll, no
// materials. Each buff type is its own recipe (BUFF_POTION_CRAFT_RECIPES,
// shared/definitions.js) rather than a shared pool: the player picks exactly
// which jar they're paying for.
async function craftBuffPotion(db, playerId, itemId) {
  await items.lockPlayer(db, playerId);
  const rec = BUFF_POTION_CRAFT_RECIPES.find(r => r.itemId === itemId);
  if (!rec) err('bad_recipe', 'Неизвестное зелье');

  if (!await items.hasRoomFor(db, playerId, itemId)) err('no_room', 'Инвентарь полон');

  if (rec.nexumCost > 0) {
    const paid = await money.spend(db, playerId, 'nexum', rec.nexumCost, {
      reason: 'craft_buff_potion', refType: 'buff_potion', refId: itemId,
      idemKey: `craft_bp:${playerId}:${itemId}:${crypto.randomUUID()}`,
    });
    if (!paid) err('no_nexum', 'Недостаточно Liberty');
  }

  const qty = rec.qty || 1;
  const rowId = await items.add(db, playerId, itemId, { qty, source: 'craft', sourceRef: 'buff_potion:' + itemId });
  if (rowId === null) err('no_room', 'Инвентарь полон');
  return { outcome: 'success', itemId, qty, cost: rec.nexumCost, rowId };
}

// ── material upgrade ────────────────────────────────────────────────────────
// Twenty of one tier for one of the next, at 80%.
// `n` batches the same craft: `n` independent rolls at `rec.chance`, one
// removeQty for all of them up front and one items.add for however many
// came back — not `n` round trips through the DB, which is what a client
// loop calling this once per craft would cost. Requested by the owner for
// ore specifically (chance 1.0, so every batch just succeeds outright), but
// the recipe-scroll ladder (chance 0.80) shares this same function and gets
// the same batching for free — n=1 keeps every existing caller's contract
// (outcome is exactly 'success'/'fail', never 'partial').
async function upgradeMat(db, playerId, from, n = 1) {
  await items.lockPlayer(db, playerId);
  const rec = MAT_UPGRADE_RECIPES.find(r => r.from === from);
  if (!rec) err('bad_recipe', 'Неизвестный рецепт');
  const count = Math.max(1, Math.min(Math.floor(Number(n) || 1), MAT_UPGRADE_MAX_BATCH));

  const need = rec.count * count;
  const have = await items.countMatching(db, playerId, { itemIds: [rec.from] });
  if (have < need) {
    const def = CRAFT_MATS.find(m => m.id === rec.from);
    err('no_mats', `Нужно ${need} × ${def ? def.name : rec.from} (есть ${have})`);
  }
  // Дополнительные материалы (героическая заточка: звёздные осколки) — за
  // каждый крафт партии. Проверка до списания, списание ниже вместе с основным.
  const extras = (rec.extraMats || []).map(m => ({ id: m.id, need: m.n * count }));
  for (const m of extras) {
    const h = await items.countMatching(db, playerId, { itemIds: [m.id] });
    if (h < m.need) {
      const def = CRAFT_MATS.find(x => x.id === m.id);
      err('no_mats', `Нужно ${m.need} × ${def ? def.name : m.id} (есть ${h})`);
    }
  }
  if (!await items.hasRoomFor(db, playerId, rec.to)) err('no_room', 'Инвентарь полон');

  // Доплата в Liberty (безопасная заточка) — за каждый крафт партии. Списана
  // в той же транзакции, что и материалы: любой отказ ниже откатит и её.
  const nexumCost = (rec.nexumCost || 0) * count;
  if (nexumCost > 0) {
    const paid = await money.spend(db, playerId, 'nexum', nexumCost, {
      reason: 'craft_mat_upgrade', refType: 'upgrade', refId: rec.to,
      idemKey: `craft_mat:${playerId}:${rec.to}:${crypto.randomUUID()}`,
    });
    if (!paid) err('no_nexum', `Нужно ${nexumCost} Liberty`);
  }

  if (!await items.removeQty(db, playerId, rec.from, need)) {
    err('no_mats', `Нужно ${need} × ${rec.from}`);
  }
  for (const m of extras) {
    if (!await items.removeQty(db, playerId, m.id, m.need)) err('no_mats', `Нужно ${m.need} × ${m.id}`);
  }
  let succeeded = 0;
  for (let i = 0; i < count; i++) if (rand() < rec.chance) succeeded++;
  if (!succeeded) {
    return { outcome: 'fail', from: rec.from, to: rec.to, chance: rec.chance, spent: need, count, succeeded, cost: nexumCost };
  }
  const rowId = await items.add(db, playerId, rec.to,
    { qty: succeeded, source: 'craft', sourceRef: 'upgrade:' + rec.to });
  if (rowId === null) err('no_room', 'Инвентарь полон');
  return {
    outcome: succeeded === count ? 'success' : 'partial',
    from: rec.from, to: rec.to, chance: rec.chance, itemId: rec.to, rowId,
    spent: need, count, succeeded, cost: nexumCost,
  };
}

// ── class cloaks and artifacts ──────────────────────────────────────────────
// Salvage: N pieces of junk gear at a rarity, plus Liberty, for one random
// class-flavoured cloak or artifact of that rarity.
//
// "Junk gear" is now defined by the catalog — non-stackable, matching rarity —
// where the old handler asked the CLIENT'S copy of the inventory. That copy is
// whatever the client last sent, so an item could claim to be a non-stackable
// legendary and be counted as one. Rarity and stackability are columns here.
async function craftClassGear(db, playerId, slot, rarity) {
  await items.lockPlayer(db, playerId);
  const rec = CLASS_GEAR_SALVAGE_RECIPES.find(r => r.resultSlot === slot && r.resultRarity === rarity);
  if (!rec) err('bad_recipe', 'Неизвестный рецепт');

  // ownClass (эпические) — только вещь класса самого игрока.
  const myClass = rec.ownClass ? await _classOf(db, playerId) : null;
  const candidates = ITEM_DEF.filter(d =>
    d.classItem && d.slot === rec.resultSlot && d.rarity === rec.resultRarity
    && (!myClass || (Array.isArray(d.forClass) ? d.forClass.includes(myClass) : d.forClass === myClass)));
  if (!candidates.length) err('bad_recipe', 'Предметы этой редкости не найдены');

  // ── цена, посчитанная ДО того, как что-то потрачено ──────────────────────
  // Оба яруса проверяются здесь и только потом снимаются. Иначе редкий плащ
  // съел бы пятьдесят необычных и лишь после этого сказал бы, что редких не
  // хватает, — а вернуть их было бы уже нечем.
  const costs = [{ rarity: rec.costRarity, count: rec.costCount }];
  if (rec.extra) costs.push({ rarity: rec.extra.rarity, count: rec.extra.count });
  for (const c of costs) {
    const have = await items.countMatching(db, playerId, { rarity: c.rarity, stackable: false });
    if (have < c.count) {
      err('no_mats', `Нужно ${c.count} предметов редкости «${c.rarity}» (есть ${have})`);
    }
  }

  const out = pickOne(candidates);
  if (!await items.hasRoomFor(db, playerId, out.id)) err('no_room', 'Инвентарь полон');

  if (rec.nexumCost > 0) {
    const paid = await money.spend(db, playerId, 'nexum', rec.nexumCost, {
      reason: 'craft_class_gear', refType: 'salvage', refId: `${slot}:${rarity}`,
      idemKey: `craft_class:${playerId}:${slot}:${rarity}:${crypto.randomUUID()}`,
    });
    if (!paid) err('no_nexum', `Нужно ${rec.nexumCost} Liberty`);
  }

  // Consumed AFTER the charge, and both inside the transaction — the ordering
  // no longer decides anything, which is the point. The old handler re-counted
  // the materials after its await and refunded by hand when the count had
  // moved; here a shortfall throws and the charge is not there to refund.
  for (const c of costs) {
    const { ok } = await items.consumeMatching(db, playerId, c.count,
      { rarity: c.rarity, stackable: false });
    if (!ok) err('no_mats', `Нужно ${c.count} предметов редкости «${c.rarity}»`);
  }

  const rowId = await items.add(db, playerId, out.id, { source: 'craft', sourceRef: 'class:' + out.id });
  if (rowId === null) err('no_room', 'Инвентарь полон');
  return { outcome: 'success', slot, rarity, cost: rec.nexumCost, itemId: out.id, rowId };
}

// ── naming a gear recipe by its result ──────────────────────────────────────
// The client asks for gear by the item it wants, not by a position in a list,
// and that is the better interface: an index is a promise never to reorder the
// table. Three lists can produce gear, searched in the order the old handler
// used so a duplicated id resolves the same way it always has.
function gearRecipeByItemId(itemId) {
  const lists = [['unique', UNIQUE_CRAFT_RECIPES], ['uniqueSet', UNIQUE_SET_CRAFT_RECIPES],
                 ['wings', WINGS_CRAFT_RECIPES]];
  for (const [family, list] of lists) {
    const index = list.findIndex(r => r.itemId === itemId);
    if (index >= 0) return { family, index };
  }
  err('bad_recipe', 'Неизвестный рецепт');
}

// ── the box itself ──────────────────────────────────────────────────────────
// Keys into a box, at 100%. Distinct from openBox below, which spends the box
// AND a key to get what is inside — the client calls one `craftBox` and the
// other `openLootBox`, and confusing the two would quietly delete a player's
// key hoard.
async function craftBox(db, playerId, boxId) {
  await items.lockPlayer(db, playerId);
  const box = BOX_DEF.find(b => b.id === boxId);
  if (!box) err('bad_recipe', 'Неизвестный бокс');
  // Сундуки Арены Хаоса не крафтятся — только награда за место.
  if (box.contents) err('bad_recipe', 'Этот сундук не крафтится');

  if (!await items.hasRoomFor(db, playerId, box.id)) err('no_room', 'Инвентарь полон');

  // Liberty-priced boxes (nexumCost set — the Liberty bag) pay in Liberty
  // instead of a key material; everything else keeps the original key path.
  if (box.nexumCost) {
    const paid = await money.spend(db, playerId, 'nexum', box.nexumCost, {
      reason: 'craft_box', refType: 'box', refId: box.id,
      idemKey: `craft_box:${playerId}:${box.id}:${crypto.randomUUID()}`,
    });
    if (!paid) err('no_nexum', 'Недостаточно Liberty');
  } else {
    const have = await items.countMatching(db, playerId, { itemIds: [box.keyId] });
    if (have < box.keyCost) {
      const keyName = (CRAFT_MATS.find(m => m.id === box.keyId) || {}).name || box.keyId;
      err('no_mats', `Нужно ${box.keyCost} × ${keyName} (есть ${have})`);
    }
    if (!await items.removeQty(db, playerId, box.keyId, box.keyCost)) {
      err('no_mats', `Нужно ${box.keyCost} × ${box.keyId}`);
    }
  }

  const rowId = await items.add(db, playerId, box.id, { source: 'craft', sourceRef: 'box:' + box.id });
  if (rowId === null) err('no_room', 'Инвентарь полон');
  return { outcome: 'success', boxId: box.id, spent: box.nexumCost || box.keyCost, rowId };
}


async function openBox(db, playerId, boxId) {
  await items.lockPlayer(db, playerId);

  const box = BOX_DEF.find(b => b.id === boxId);
  if (!box) err('no_box', 'Бокс не найден');

  if (!await items.removeQty(db, playerId, box.id, 1)) err('no_box', 'Бокса нет в инвентаре');
  if (box.keyId && !await items.removeQty(db, playerId, box.keyId, 1)) {
    err('no_key', 'Нет ключа от бокса');
  }

  // Fixed-payout bag (nexumReward set — no key, no odds): the bag itself is
  // already gone (removeQty above), so this can only ever credit once per
  // bag — there is no separate idempotency concern to solve here.
  if (box.nexumReward) {
    await money.credit(db, playerId, 'nexum', box.nexumReward, {
      reason: 'box_open', refType: 'box', refId: box.id,
      idemKey: `box_open:${playerId}:${boxId}:${crypto.randomUUID()}`,
    });
    return { boxId, nexumReward: box.nexumReward };
  }

  // Сундуки Арены Хаоса (chest_legend/hero/gladiator): фиксированное
  // содержимое — Либерти, все шесть баф-зелий по N и звёздные осколки.
  // Всё в одной транзакции: не влезло — ошибка, и сундук остаётся на месте.
  if (box.contents) {
    const c = box.contents;
    const grant = [];
    if (c.buffPotions > 0) CHEST_BUFF_POTION_IDS.forEach(id => grant.push([id, c.buffPotions]));
    if (c.shards > 0) grant.push([CHEST_SHARD_ID, c.shards]);
    const ids = grant.map(g => g[0]);
    const { rows: have } = await query(db, `
      SELECT DISTINCT item_id FROM player_items
       WHERE player_id = $1 AND container = 'inventory' AND item_id = ANY($2::text[])`, [playerId, ids]);
    const newSlots = ids.length - have.length;
    const used = await items.usedSlots(db, playerId);
    if (used + newSlots > items.SERVER_INV_MAX) {
      err('no_room', `Нужно ${newSlots} свободных мест в инвентаре (занято ${used}/${items.SERVER_INV_MAX})`);
    }
    for (const [id, qty] of grant) {
      const rowId = await items.add(db, playerId, id, { qty, source: 'box', sourceRef: 'chest:' + box.id });
      if (rowId === null) err('no_room', 'Инвентарь полон — освободите слот');
    }
    if (c.nexum > 0) {
      await money.credit(db, playerId, 'nexum', c.nexum, {
        reason: 'box_open', refType: 'box', refId: box.id,
        idemKey: `box_open:${playerId}:${boxId}:${crypto.randomUUID()}`,
      });
    }
    return { boxId, contents: { nexum: c.nexum || 0, buffPotions: c.buffPotions || 0, shards: c.shards || 0,
      items: grant.map(([id, qty]) => ({ id, qty })) } };
  }

  // Rarity first, then a uniform pick inside it — the same two-step the live
  // build uses, so the odds a player sees advertised stay true.
  const roll = rand();
  let acc = 0, rarity = box.odds[box.odds.length - 1].rarity;
  for (const o of box.odds) {
    acc += o.chance;
    if (roll < acc) { rarity = o.rarity; break; }
  }

  // Пул — общий с панелью (boxLootPool, shared/definitions.js). Здесь стояла
  // своя копия правила — «всё, у чего есть слот, кроме use и box», — и она с
  // панелью не совпадала: на редком ящике панель обещала 10 предметов, а
  // выдать могло 24. Лишние — артефакты, плащи, питомцы, крылья и уникальное
  // оружие с noDrop; на необычном сверх того баф-зелья.
  const pool = boxLootPool(rarity);
  if (!pool.length) err('empty_pool', 'Пустая таблица наград');
  const won = pool[crypto.randomInt(pool.length)];

  const rowId = await items.add(db, playerId, won.id, { source: 'box', sourceRef: 'won:' + won.id });
  if (rowId === null) err('no_room', 'Инвентарь полон — освободите слот');
  return { boxId, rarity, itemId: won.id, rowId };
}

// ── merchant ────────────────────────────────────────────────────────────────

// The merchant moved to repos/consumables.js. It sells nothing but healing
// potions, and those live in player_progress.potion_bag rather than as
// inventory rows — see the comment there for why 999 potions cannot be 999
// rows. Leaving a second, item-shaped purchase path here would have been a
// second place for the same potion to exist.

async function sellItem(db, playerId, rowId, qty = 1) {
  await items.lockPlayer(db, playerId);

  const { rows } = await query(db, `
    SELECT i.id, i.item_id, i.qty, i.enhance
      FROM player_items i
     WHERE i.id = $1 AND i.player_id = $2 AND i.container = 'inventory'
     FOR UPDATE`, [rowId, playerId]);
  if (!rows.length) err('not_found', 'Предмет не найден');
  const it = rows[0];
  // Named before removeQty, which leaves such a row out of its pool entirely
  // and would answer "Предмет не найден" for an item sitting in plain sight.
  await items.assertDestroyable(db, rowId);

  const def = ITEM_DEF.find(d => d.id === it.item_id);
  // Помощник торговцу не продаётся: у каждой строки свой уровень, а
  // removeQty ниже списывает по (id, заточка) — то есть мог бы забрать не
  // того помощника, на которого нажали. Его продают на рынке.
  if (def && def.slot === 'helper') err('no_sell', 'Помощника можно продать только на рынке');
  // ITEM_DEF entries carry no `price` field at all (that's only ever set on
  // the potion list in CRAFT_MATS) — so every sale fell through to the "no
  // price" branch and paid out a flat 1 gold, whatever the item. Common gear
  // is by far the most frequently sold junk, so give it a real payout; other
  // tiers keep the old fallback until they get one too.
  const unit = def && def.price ? Math.floor(def.price / 2)
    : (def && def.rarity === 'common') ? 3000 : 1;
  const n = Math.max(1, Math.min(it.qty, Math.floor(Number(qty) || 1)));

  if (!await items.removeQty(db, playerId, it.item_id, n, { enhance: it.enhance })) {
    err('not_found', 'Предмет не найден');
  }
  const got = await money.credit(db, playerId, 'gold', unit * n, {
    reason: 'merchant_sell', refType: 'item', refId: it.item_id,
    idemKey: `sell:${playerId}:${rowId}:${crypto.randomUUID()}`,
  });
  // goldLeft AND goldTotal: goldLeft is what the handler reads and what every
  // other repo here calls the remaining balance; goldTotal is kept because
  // dev/craft-check.js asserts on it by that name.
  return { itemId: it.item_id, qty: n, gold: unit * n, goldTotal: got.balance, goldLeft: got.balance };
}

module.exports = {
  starUp, exchangeBooks,
  enhance, enhanceRate, craft, craftAdvSkillBook, openBox,
  craftPet, craftBuffPotion, upgradeMat, craftClassGear, craftBox, gearRecipeByItemId,
  sellItem, recipeOf, rand, CraftError,
};
