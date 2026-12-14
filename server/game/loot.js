'use strict';
// Kill-loot rolling, moved out of server/index.js verbatim.
//
// Pure functions over an inventory array and the shared catalog: no models, no
// sockets, no session state — same shape as server/inventory.js, just for the
// "what drops" half instead of the "how items move" half.
const {
  ENEMY_DEF, ITEM_DEF, CRAFT_MATS, BOX_DEF, UNIQUE_SHARDS,
  armIndexForLevel, armLocalLevel, roomDropMult, roomKeyChance, roomEnchantStoneChance,
  EARLY_ZONE_ARMS, EARLY_ZONE_DROP_MULT, FLOOR1_GEAR_DROP_MULT,
  itemDropChanceAtLevel, itemRarityForLevel, BOSS_ITEM_DROP_MULT,
  UNIQUE_SHARD_MIN_LEVEL, UNIQUE_SHARD_CHANCE, UNIQUE_SHARD_MAX_QTY,
  levelSkillBookPool, levelClassPassivePool, levelUniversalPassivePool,
  FARM_SPECIES_SHARDS, FARM_SHARD_CHANCE, FARM_ADV_SKILL_BOOK_CHANCE, FARM_SPECIES_BOOKS,
  FARM_NORM_STONE_CHANCE, FARM_BLESS_STONE_CHANCE, FARM_GEM_COMMON_CHANCE, FARM_GEM_RARE_CHANCE,
  FARM_EPIC_RECIPE_CHANCE, FARM_LEGENDARY_RECIPE_CHANCE,
  FARM_HIGH_GEAR_CHANCE, FARM_HIGH_SKILL_BOOK_CHANCE, FARM_HIGH_ADV_SKILL_BOOK_CHANCE,
  FARM_HIGH_PASSIVE_BOOK_CHANCE, FARM_HIGH_NORM_STONE_CHANCE, FARM_HIGH_BLESS_STONE_CHANCE,
  FARM_HIGH_EPIC_RECIPE_CHANCE, FARM_HIGH_LEGENDARY_RECIPE_CHANCE,
  FARM_HIGH_SPECIES_GEAR_SLOTS, FARM_HIGH_SPECIES_SKILL_BOOKS,
  FARM_HIGH_SPECIES_ADV_BOOKS, FARM_HIGH_SPECIES_PASSIVE_BOOKS,
  FARM_HIGH_SHARD_CHANCE, FARM_HIGH_SPECIES_SHARDS,
  FARM2_BOX_RARE_CHANCE, FARM2_BOX_UNCOMMON_CHANCE,
  FARM2_NORM_STONE_CHANCE, FARM2_BLESS_STONE_CHANCE,
  FARM2_EPIC_RECIPE_CHANCE, FARM2_LEGENDARY_RECIPE_CHANCE, FARM2_ADV_SKILL_BOOK_CHANCE,
  FARM2_UNIQUE_WEAPON_CHANCE,
  DUNGEON_SCROLL_CHANCE, DUNGEON_CLASSES, ABYSS_GEAR_RARITY_SWAP,
  BOSS_SCROLL_CHANCE, BOSS_SCROLL_MIN_QTY, BOSS_SCROLL_MAX_QTY,
  GEAR_DROP_MULT,
} = require('../../shared/definitions');
const { _invAdd } = require('../inventory');

// ── Mob kill loot roll ──────────────────────────────────────────────────────
// Mirrors applyLootToInventory (js/combat.js) exactly — recipe/equipment/
// room-key/enchant-stone/skill-book/passive-book drops on a regular kill.
// This used to be entirely client-rolled and only ever reached the server via
// the next saveProgress blob (which _canonSavedItem trusts for any valid id+
// enhance+qty) — the single biggest "items appearing out of nowhere" vector,
// since it fires on every kill in the game. Mutates `inv` in place via
// _invAdd; the caller ('attack'/'skillAttack' below) decides who this runs
// for (loot-winner arbitration among a party) and reports the result back.
// `mult` — множитель к шансу каждого броска (x10 для элитного монстра).
function _rollMobLoot(inv, eid, rlvl, mult = 1) {
  const eDef = ENEMY_DEF.find(e => e.eid === eid);
  const eType = eDef ? eDef.eType : null;
  const granted = [];

  function addMat(id, qty) {
    const mat = CRAFT_MATS.find(m => m.id === id);
    if (mat && _invAdd(inv, { ...mat, qty })) granted.push({ id: mat.id, name: mat.name, rarity: mat.rarity, qty });
  }

  // Same drop multiplier as the client used: corridor arm × room-level growth.
  // The room level is passed in as-is: roomDropMult/roomKeyChance/
  // roomEnchantStoneChance stop growing at DROP_GROWTH_MAX_ROOM_LEVEL
  // themselves (shared/definitions.js), as does itemDropChanceAtLevel below,
  // so from the 13th room of a floor onward — that floor's boss room included
  // — every room here rolls one and the same chance.
  const _armIdx = armIndexForLevel(rlvl);
  const _localLvl = armLocalLevel(rlvl);
  const _dropMult = _armIdx * roomDropMult(_localLvl);
  // _zoneMult стоит множителем в каждом броске ниже, поэтому множитель
  // элитного монстра (mult) едет вместе с ним.
  const _zoneMult = (EARLY_ZONE_ARMS.has(_armIdx) ? EARLY_ZONE_DROP_MULT : 1) * mult;

  // Recipe drop (all non-boss enemies)
  if (eType && eType !== 'boss') {
    const r = Math.random();
    if      (r < 0.00001 * _dropMult * _zoneMult) addMat('recl', 1);
    else if (r < 0.00021 * _dropMult * _zoneMult) addMat('rece', 1);
    else if (r < 0.00071 * _dropMult * _zoneMult) addMat('recr', 1);
    else if (r < 0.00171 * _dropMult * _zoneMult) addMat('recu', 1);
  }

  // Equipment drop — no cloak/artifact (craft-only), weapons unrestricted by
  // class (same as js/combat.js: any class's weapon can drop for anyone).
  const _itemChance = Math.min(100, itemDropChanceAtLevel(rlvl) * (eType === 'boss' ? BOSS_ITEM_DROP_MULT : 1))
    * _zoneMult * (_armIdx === 1 ? (FLOOR1_GEAR_DROP_MULT || 1) : 1);
  if (Math.random() * 100 < _itemChance * GEAR_DROP_MULT) {   // снаряжение: ×GEAR_DROP_MULT
    const rarity = itemRarityForLevel(rlvl);
    const _gearSlots = ['weapon', 'helmet', 'body', 'gloves', 'boots', 'ring', 'belt'];
    // !d.noDrop excludes the unique weapons: they are epic/legendary `weapon`
    // entries like any other, so without it they would simply start dropping.
    const candidates = ITEM_DEF.filter(d => d.rarity === rarity && !d.noDrop && _gearSlots.includes(d.slot));
    if (candidates.length) {
      const it = candidates[Math.floor(Math.random() * candidates.length)];
      if (_invAdd(inv, { ...it })) granted.push({ id: it.id, name: it.name, rarity: it.rarity, qty: 1 });
    }
  }

  // Room-level key drops (forge box-crafting)
  if (Math.random() < roomKeyChance(_localLvl, 'uncommon') * _zoneMult) addMat('key_uncommon', 1);
  if (Math.random() < roomKeyChance(_localLvl, 'rare') * _zoneMult)     addMat('key_rare', 1);

  // Room-level enchant-stone drop
  if (Math.random() < roomEnchantStoneChance(_localLvl) * _zoneMult) addMat('norm_stone', 1);

  // Осколки для уникального оружия. Every kind rolls on its own, so one kill
  // can yield several different shards but never more than
  // UNIQUE_SHARD_MAX_QTY of the same one. Deliberately flat otherwise: no
  // arm/room multiplier and no boss bonus beyond the zone cut above — the
  // only other gate is the monster's level, so the drop reads the same
  // everywhere past it (outside arms 1-2) and cannot be farmed faster by
  // finding a favourable room.
  //
  // Math.random() has ~2^-53 granularity, so a chance this small is still
  // rolled honestly rather than collapsing to never/always.
  if (rlvl >= UNIQUE_SHARD_MIN_LEVEL) {
    for (const sh of UNIQUE_SHARDS) {
      if (Math.random() < UNIQUE_SHARD_CHANCE * _zoneMult) {
        addMat(sh.id, 1 + Math.floor(Math.random() * UNIQUE_SHARD_MAX_QTY));
      }
    }
  }

  // Skill books — restricted to a 5-book pool (one per class) that rotates
  // with this monster's own level; see levelSkillBookPool (shared/
  // definitions.js). BASE books only: the advanced ("2 профессия") ones are
  // farm-zone/forge-only and never roll here, at any level.
  const _skillBookPool = levelSkillBookPool(rlvl);
  if (_skillBookPool.length) {
    if (eType === 'boss') {
      if (Math.random() < 0.001 * _zoneMult) addMat(_skillBookPool[Math.floor(Math.random() * _skillBookPool.length)].id, 2);
    } else if (Math.random() < 0.00002 * Math.min(_dropMult, 3) * _zoneMult) {
      addMat(_skillBookPool[Math.floor(Math.random() * _skillBookPool.length)].id, 1);
    }
  }

  // Passive skill books — own independent roll/pool, same odds as above.
  // The class-exclusive half alternates offense/defense by level, the 6
  // universal ones rotate one-per-level, same as the skill books above.
  const _allPassiveBooks = levelClassPassivePool(rlvl).concat(levelUniversalPassivePool(rlvl));
  if (_allPassiveBooks.length) {
    if (eType === 'boss') {
      if (Math.random() < 0.001 * _zoneMult) addMat(_allPassiveBooks[Math.floor(Math.random() * _allPassiveBooks.length)].id, 2);
    } else if (Math.random() < 0.00002 * Math.min(_dropMult, 3) * _zoneMult) {
      addMat(_allPassiveBooks[Math.floor(Math.random() * _allPassiveBooks.length)].id, 1);
    }
  }

  // Свиток босса — "с босса на локациях", i.e. every arm's own boss
  // (imp_boss/orc_boss/beholder_boss/demon_boss — the only monsters that
  // reach this function with eType==='boss'; the world boss rolls its own
  // copy in rollEventBossDrops, shared/definitions.js). Material for
  // UNIQUE_SET_CRAFT_RECIPES (shared/definitions.js's own comment there).
  if (eType === 'boss' && Math.random() < BOSS_SCROLL_CHANCE) {
    const qty = BOSS_SCROLL_MIN_QTY + Math.floor(Math.random() * (BOSS_SCROLL_MAX_QTY - BOSS_SCROLL_MIN_QTY + 1));
    addMat('boss_scroll', qty);
  }

  return granted;
}

// ── Фарм-зона kill loot ──────────────────────────────────────────────────
// No equipment/key/regular-skill-book drops at all — just an independent
// FARM_SHARD_CHANCE roll per shard kind (same per-kind-independent shape as
// the normal shard roll in _rollMobLoot above, just flat and much higher,
// since farming shards is this zone's whole point) — picked from the KILLED
// SPECIES' OWN subset (FARM_SPECIES_SHARDS) rather than the full 20-shard
// catalog, same species-split treatment the books below get — independent
// norm/bless enchant-stone rolls (FARM_NORM_STONE_CHANCE/FARM_BLESS_STONE_
// CHANCE — 5x/3x the book chance, see their own comment in shared/
// definitions.js), independent epic/legendary recipe-scroll rolls
// (FARM_EPIC_RECIPE_CHANCE/FARM_LEGENDARY_RECIPE_CHANCE — flat, not species-
// split: a recipe isn't tied to any class or unique weapon), and one flat
// roll for a random advanced-skill book, picked from the killed species' own
// pool (FARM_SPECIES_BOOKS) rather than the full 20-book catalog — different
// species now drop different shards and books instead of all sharing one
// pool. Together with Фарм зоной 2 (_rollFarmHighLoot below), Элитной
// фарм-зоной (_rollFarm2Loot below) and the forge craft (craftAdvSkillBook,
// server/handlers/craft.js — 10 base books at ADV_SKILL_BOOK_CRAFT.chance),
// this is the only way to get an advanced-skill book: ordinary corridor
// monsters never drop one (_rollMobLoot above).
// `mult` — множитель к шансу КАЖДОГО броска: 1 для обычного монстра,
// ELITE_MOB_DROP_MULT для элитного монстра сезонного крыла (x10).
function _rollFarmZoneLoot(inv, eid, mult = 1) {
  const granted = [];
  function addMat(id, qty) {
    const mat = CRAFT_MATS.find(m => m.id === id);
    if (mat && _invAdd(inv, { ...mat, qty })) granted.push({ id: mat.id, name: mat.name, rarity: mat.rarity, qty });
  }
  // Falls back to the full catalog for a species FARM_SPECIES_SHARDS doesn't
  // recognize (shouldn't happen for a real farmZone kill, but an empty
  // subset must never silently drop every shard roll for that species).
  const shardPool = (FARM_SPECIES_SHARDS[eid] && FARM_SPECIES_SHARDS[eid].length)
    ? FARM_SPECIES_SHARDS[eid]
    : UNIQUE_SHARDS.map(s => s.id);
  for (const shId of shardPool) {
    if (Math.random() < FARM_SHARD_CHANCE * mult) addMat(shId, 1);
  }
  if (Math.random() < FARM_NORM_STONE_CHANCE * mult) addMat('norm_stone', 1);
  if (Math.random() < FARM_BLESS_STONE_CHANCE * mult) addMat('bless_stone', 1);
  // Самоцветы Кодекса — по броску на каждый вид, ставками заточки выше.
  if (Math.random() < FARM_GEM_COMMON_CHANCE * mult) addMat('gem_jewel', 1);
  if (Math.random() < FARM_GEM_COMMON_CHANCE * mult) addMat('gem_red', 1);
  if (Math.random() < FARM_GEM_RARE_CHANCE * mult) addMat('gem_shard', 1);
  if (Math.random() < FARM_GEM_RARE_CHANCE * mult) addMat('gem_stone', 1);
  if (Math.random() < FARM_EPIC_RECIPE_CHANCE * mult) addMat('rece', 1);
  if (Math.random() < FARM_LEGENDARY_RECIPE_CHANCE * mult) addMat('recl', 1);
  if (Math.random() < FARM_ADV_SKILL_BOOK_CHANCE * mult) {
    // Falls back to the full pool for a species FARM_SPECIES_BOOKS doesn't
    // recognize (shouldn't happen for a real farmZone kill, but an empty
    // pool must never make this roll silently grant nothing).
    const pool = (FARM_SPECIES_BOOKS[eid] && FARM_SPECIES_BOOKS[eid].length)
      ? FARM_SPECIES_BOOKS[eid]
      : CRAFT_MATS.filter(m => m.advSkillKey).map(m => m.id);
    if (pool.length) addMat(pool[Math.floor(Math.random() * pool.length)], 1);
  }
  return granted;
}

// ── Фарм зона 2 kill loot ────────────────────────────────────────────────
// Независимые плоские броски, по одному на вид добычи, как и в обычной
// Фарм-зоне выше. Отличий два.
//
// ПЕРВОЕ — зона роняет снаряжение, и роняет его иначе, чем коридоры. Там
// один бросок и ОДНА редкость, назначенная уровнем монстра
// (itemRarityForLevel); здесь четыре отдельных броска, common → epic, и с
// одного и того же монстра может выпасть что угодно из этого ряда.
//
// ВТОРОЕ — «раскидано по разным монстрам»: снаряжение, книги первой и второй
// профессии и книги пассивок берутся не из общего каталога, а из
// подмножества УБИТОГО ВИДА (FARM_HIGH_SPECIES_* в shared/definitions.js).
// Ставки при этом общие для зоны — вид решает, ЧТО выпадет, а не как часто.
//
// Осколки уникального оружия теперь падают и здесь — тот же независимый
// поштучный бросок FARM_SHARD_CHANCE, что и в первой Фарм-зоне, только по
// FARM_HIGH_SHARD_CHANCE (её ×1.3, по прямому запросу владельца) и по своему
// пулу вида (FARM_HIGH_SPECIES_SHARDS). Уникальное ОРУЖИЕ само (не осколки —
// готовые предметы) зона всё равно не роняет: это остаётся исключением
// Элитной зоны. Liberty тоже не бросается здесь — это валюта (nexum), её
// бросают и начисляют обработчики attack/skillAttack (server/handlers2/
// world.js) по FARM_HIGH_LIBERTY_CHANCE.
// `mult` — как у _rollFarmZoneLoot выше: x10 к шансам для элитного монстра.
// opts.raritySwap — заменить редкость снаряжения на другую с тем же шансом
// (Бездна: { epic: 'legendary' }, ABYSS_GEAR_RARITY_SWAP).
function _rollFarmHighLoot(inv, eid, mult = 1, opts = {}) {
  const swap = opts.raritySwap || {};
  const granted = [];
  function addMat(id, qty) {
    const mat = CRAFT_MATS.find(m => m.id === id);
    if (mat && _invAdd(inv, { ...mat, qty })) granted.push({ id: mat.id, name: mat.name, rarity: mat.rarity, qty });
  }
  // Один бросок по своему пулу вида. Пустой пул — не «молча ничего»: он
  // означает, что таблица деления не знает этого eid, и тогда бросок идёт по
  // полному набору, как до деления. Для настоящего убийства в зоне такого не
  // бывает (FARM_HIGH_SPECIES и таблицы строятся из одного списка), но
  // молчаливая потеря дропа — худшее, чем можно ответить на рассинхрон.
  function rollFrom(chance, speciesPool, fullPool) {
    if (Math.random() >= chance * mult) return;
    const pool = (speciesPool && speciesPool.length) ? speciesPool : fullPool;
    if (pool.length) addMat(pool[Math.floor(Math.random() * pool.length)], 1);
  }

  // ── снаряжение: свой бросок на каждую редкость ──────────────────────────
  // Слоты — свои у каждого вида, редкости — общие. `!d.noDrop` исключает
  // уникальное оружие: в обычный пул оно попадать не должно, и в этой зоне у
  // него нет и собственного броска.
  const gearSlots = FARM_HIGH_SPECIES_GEAR_SLOTS[eid]
    || ['weapon', 'helmet', 'body', 'gloves', 'boots', 'ring', 'belt'];
  for (const rarity of Object.keys(FARM_HIGH_GEAR_CHANCE)) {
    if (Math.random() >= Math.min(1, FARM_HIGH_GEAR_CHANCE[rarity] * mult) * GEAR_DROP_MULT) continue;
    const r = swap[rarity] || rarity;
    const pool = ITEM_DEF.filter(d => d.rarity === r && !d.noDrop && gearSlots.includes(d.slot));
    if (!pool.length) continue;
    const it = pool[Math.floor(Math.random() * pool.length)];
    if (_invAdd(inv, { ...it })) granted.push({ id: it.id, name: it.name, rarity: it.rarity, qty: 1 });
  }

  // ── книги: первая профессия, вторая профессия, пассивки ─────────────────
  rollFrom(FARM_HIGH_SKILL_BOOK_CHANCE, FARM_HIGH_SPECIES_SKILL_BOOKS[eid],
    CRAFT_MATS.filter(m => m.skillKey).map(m => m.id));
  rollFrom(FARM_HIGH_ADV_SKILL_BOOK_CHANCE, FARM_HIGH_SPECIES_ADV_BOOKS[eid],
    CRAFT_MATS.filter(m => m.advSkillKey).map(m => m.id));
  rollFrom(FARM_HIGH_PASSIVE_BOOK_CHANCE, FARM_HIGH_SPECIES_PASSIVE_BOOKS[eid],
    CRAFT_MATS.filter(m => m.passiveId).map(m => m.id));

  // ── осколки уникального оружия: как в первой Фарм-зоне, по каждому виду
  // осколка отдельно, ×1.3 выше и по своему пулу вида ──────────────────────
  // Пустой пул для незнакомого eid — тот же аварийный случай, что и у
  // rollFrom выше: полный каталог осколков, а не тихая потеря броска.
  const shardPool = (FARM_HIGH_SPECIES_SHARDS[eid] && FARM_HIGH_SPECIES_SHARDS[eid].length)
    ? FARM_HIGH_SPECIES_SHARDS[eid]
    : UNIQUE_SHARDS.map(s => s.id);
  for (const shId of shardPool) {
    if (Math.random() < FARM_HIGH_SHARD_CHANCE * mult) addMat(shId, 1);
  }

  // ── общее для всей зоны, без деления по видам ───────────────────────────
  // Рецепт не привязан ни к классу, ни к слоту, а камень заточки — один
  // предмет: делить тут нечего.
  if (Math.random() < FARM_HIGH_NORM_STONE_CHANCE * mult) addMat('norm_stone', 1);
  // Камень безопасной заточки — добавлен позже, ставкой обычной Фарм-зоны
  // (FARM_HIGH_BLESS_STONE_CHANCE === FARM_BLESS_STONE_CHANCE, без ×1.3
  // осколков) — так же, без деления по видам, как обычный камень выше.
  if (Math.random() < FARM_HIGH_BLESS_STONE_CHANCE * mult) addMat('bless_stone', 1);
  // Самоцветы Кодекса — ставками первой Фарм-зоны. Эта же таблица — дроп
  // Подземелья (_rollDungeonLoot ниже), так что и там они падают.
  if (Math.random() < FARM_GEM_COMMON_CHANCE * mult) addMat('gem_jewel', 1);
  if (Math.random() < FARM_GEM_COMMON_CHANCE * mult) addMat('gem_red', 1);
  if (Math.random() < FARM_GEM_RARE_CHANCE * mult) addMat('gem_shard', 1);
  if (Math.random() < FARM_GEM_RARE_CHANCE * mult) addMat('gem_stone', 1);
  if (Math.random() < FARM_HIGH_EPIC_RECIPE_CHANCE * mult) addMat('rece', 1);
  if (Math.random() < FARM_HIGH_LEGENDARY_RECIPE_CHANCE * mult) addMat('recl', 1);
  return granted;
}

// ── Элитная фарм-зона kill loot ──────────────────────────────────────────
// Same shape as _rollFarmZoneLoot above (independent flat rolls, no
// equipment/key/regular-skill-book drops), but no per-species split: this
// zone only runs FARM2_SPECIES' own two archetypes, so there is no reason to
// carve the box/stone/recipe/book pool up further the way FARM_SPECIES_
// SHARDS/FARM_SPECIES_BOOKS do — one random book from the FULL 20-book pool
// on the one book roll that lands. Liberty is NOT rolled here — it's
// currency (nexum), rolled and granted by the attack/skillAttack handlers
// the same way COOP_LIBERTY_CHANCE is (see FARM2_LIBERTY_CHANCE there).
// mult — множитель ко всем шансам (Сезонная элитная зона: FARM2_SEASON_DROP_MULT).
function _rollFarm2Loot(inv, mult = 1) {
  const granted = [];
  function addMat(id, qty) {
    const mat = CRAFT_MATS.find(m => m.id === id);
    if (mat && _invAdd(inv, { ...mat, qty })) granted.push({ id: mat.id, name: mat.name, rarity: mat.rarity, qty });
  }
  function addBox(id, qty) {
    const box = BOX_DEF.find(b => b.id === id);
    if (box && _invAdd(inv, { ...box, qty })) granted.push({ id: box.id, name: box.name, rarity: box.rarity, qty });
  }
  if (Math.random() < FARM2_BOX_RARE_CHANCE * mult) addBox('box_rare', 1);
  if (Math.random() < FARM2_BOX_UNCOMMON_CHANCE * mult) addBox('box_uncommon', 1);
  if (Math.random() < FARM2_NORM_STONE_CHANCE * mult) addMat('norm_stone', 1);
  if (Math.random() < FARM2_BLESS_STONE_CHANCE * mult) addMat('bless_stone', 1);
  if (Math.random() < FARM2_EPIC_RECIPE_CHANCE * mult) addMat('rece', 1);
  if (Math.random() < FARM2_LEGENDARY_RECIPE_CHANCE * mult) addMat('recl', 1);
  if (Math.random() < FARM2_ADV_SKILL_BOOK_CHANCE * mult) {
    const pool = CRAFT_MATS.filter(m => m.advSkillKey).map(m => m.id);
    if (pool.length) addMat(pool[Math.floor(Math.random() * pool.length)], 1);
  }
  // One random EPIC-tier unique weapon — see FARM2_UNIQUE_WEAPON_CHANCE's
  // own comment on why this is the one deliberate exception to `noDrop`.
  if (Math.random() < Math.min(1, FARM2_UNIQUE_WEAPON_CHANCE * mult) * GEAR_DROP_MULT) {
    const pool = ITEM_DEF.filter(d => d.unique && d.rarity === 'epic');
    if (pool.length) {
      const w = pool[Math.floor(Math.random() * pool.length)];
      if (_invAdd(inv, { ...w, enhance: 0 })) granted.push({ id: w.id, name: w.name, rarity: w.rarity, qty: 1 });
    }
  }
  return granted;
}

// ── Подземелье (Dungeon) kill loot ────────────────────────────────────────
// "Лут с них такой же, как и с фарм зоны 2" — literally the same table
// (_rollFarmHighLoot), reused rather than duplicated: our new eids aren't
// in any of the FARM_HIGH_SPECIES_* per-species maps, so every roll there
// already falls back to its full, un-split pool — see each map's own
// comment for why an unrecognized eid does that rather than silently
// granting nothing. On top of that one independent roll for this zone's
// own class scroll (DUNGEON_SCROLL_CHANCE, shared/definitions.js) — dropped
// only in the zone it belongs to, so `dungeonClass` (set at spawn,
// generateDungeonZone) decides which of the 7 scroll ids can even come up.
function _rollDungeonLoot(inv, eid, dungeonClass, mult = 1) {
  const granted = _rollFarmHighLoot(inv, eid, mult) || [];
  if (dungeonClass && Math.random() < DUNGEON_SCROLL_CHANCE * mult) {
    // 'any' — восьмой спот общей локации: свиток случайного класса.
    const cls = dungeonClass === 'any'
      ? DUNGEON_CLASSES[Math.floor(Math.random() * DUNGEON_CLASSES.length)] : dungeonClass;
    const mat = CRAFT_MATS.find(m => m.id === `dungeon_scroll_${cls}`);
    if (mat && _invAdd(inv, { ...mat, qty: 1 })) granted.push({ id: mat.id, name: mat.name, rarity: mat.rarity, qty: 1 });
  }
  return granted;
}

// ── Бездна ───────────────────────────────────────────────────────────────
// Всё, что даёт Подземелье (_rollDungeonLoot выше: таблица Фарм зоны 2 и
// свиток уникального сета), только вместо эпического снаряжения —
// легендарное (ABYSS_GEAR_RARITY_SWAP). Свиток — любого класса, как на
// восьмом споте Подземелья. Монета удачи, свитки спотов и Liberty Мира
// бросаются отдельно, в server/handlers2/world.js.
function _rollAbyssLoot(inv, eid, mult = 1) {
  const granted = _rollFarmHighLoot(inv, eid, mult, { raritySwap: ABYSS_GEAR_RARITY_SWAP }) || [];
  if (Math.random() < DUNGEON_SCROLL_CHANCE * mult) {
    const cls = DUNGEON_CLASSES[Math.floor(Math.random() * DUNGEON_CLASSES.length)];
    const mat = CRAFT_MATS.find(m => m.id === `dungeon_scroll_${cls}`);
    if (mat && _invAdd(inv, { ...mat, qty: 1 })) granted.push({ id: mat.id, name: mat.name, rarity: mat.rarity, qty: 1 });
  }
  return granted;
}

module.exports = { _rollMobLoot, _rollFarmZoneLoot, _rollFarmHighLoot, _rollFarm2Loot, _rollDungeonLoot, _rollAbyssLoot };
