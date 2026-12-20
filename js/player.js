// Delegates to shared/definitions.js so client and server can't drift apart.
function _isStackable(it) { return isStackableItem(it); }

function invSlotCount() {
  return player.inventory.length;
}

function invHasSpace() {
  return invSlotCount() < 150;
}

function addToInventory(it) {
  if (_isStackable(it)) {
    const existing = player.inventory.find(i => i.id === it.id);
    if (existing) { existing.qty = (existing.qty || 1) + 1; return true; }
  }
  if (!invHasSpace()) return false;
  if (_isStackable(it)) {
    player.inventory.push({ ...it, qty: 1 });
  } else {
    player.inventory.push(it);
  }
  return true;
}

function countMaterial(id) {
  const item = player.inventory.find(i => i.id === id);
  return item ? (item.qty || 1) : 0;
}

// Sum of every regular skill book owned, any class/skill mixed together —
// what craftAdvSkillBook (server/index.js) consumes toward ADV_SKILL_BOOK_
// CRAFT.count.
function countSkillBooks() {
  return player.inventory.reduce((s, i) => {
    const mat = CRAFT_MATS.find(m => m.id === i.id);
    return s + (mat && mat.skillKey ? (i.qty || 1) : 0);
  }, 0);
}

function countEnhancedItem(id, minEnh) {
  return player.inventory.filter(i => i.id === id && (i.enhance || 0) >= minEnh).length;
}

// ── Storage (Хранилище NPC) ──────────────────────────────────────
function storageSlotCount() {
  return player.storage.length;
}

function storageHasSpace() {
  return storageSlotCount() < 200;
}

// Both directions are server-side moves now (storageDeposit/storageWithdraw,
// server/index.js). Splitting the move across a client edit and a later save
// is what let one item be observed in both containers at once — the case the
// census then read as duplication and rejected the whole set for.
// A stackable with a stack already on the other side merges into it and
// needs no free slot — the server's moveQty/moveTo agree. Without this a full
// storage refused even "add 10 more potions to the stack that's there".
function _mergesInto(list, it) {
  return !!it && _isStackable(it) &&
    list.some(o => o.id === it.id && (o.enhance || 0) === (it.enhance || 0));
}

// qty — how many from a stack; omitted moves the whole row.
function moveToStorage(idx, qty) {
  const it = player && player.inventory[idx];
  if (!it) return false;
  if (!storageHasSpace() && !_mergesInto(player.storage, it)) return false;
  netStorageDeposit(idx, qty);
  return true;
}

function moveToInventory(idx, qty) {
  const it = player && player.storage[idx];
  if (!it) return false;
  if (!invHasSpace() && !_mergesInto(player.inventory, it)) return false;
  netStorageWithdraw(idx, qty);
  return true;
}

function makePlayer(type) {
  const d = CHAR_DEF[type];
  return {
    type, charDef: d,
    x: 0, y: 0,
    baseAtk: d.baseAtk, baseDef: d.baseDef, baseMaxHp: d.baseHP,
    atk: d.baseAtk, def: d.baseDef, maxHp: d.baseHP, hp: d.baseHP,
    speed: d.speed, baseSpeed: d.speed,
    lvl: 1, xp: 0, xpNext: xpToNext(1),
    gold: 0, kills: 0,
    atkTimer: 0, hurtTimer: 0,
    facing: 'front', atkAnimTimer: 0, castDuration: 0, animFrame: 0, animTimer: 0,
    pendingAttack: null, attackFired: false,
    equipment: {
      weapon:null, helmet:null, body:null, gloves:null, boots:null, ring:null, belt:null, pet:null, cloak:null, artifact:null, helper:null,
    },
    inventory: [],
    storage: [],
    potionBag: { pt1: 30, pt2: 0 },
    hudPotion: 'pt1',
    buffs: {},
    potCd: 0,
    cpPotCd: 0,
    autoHpPct: 0,
    autoBuffTypes: {},
    // Auto-cast (АВТО) settings — see _autoCastSkills (js/game.js) and the
    // picker the AUTO button opens on a long press (openAutoSkillsPicker,
    // js/ui.js). autoSkillsOn is the master switch; autoSkillOff holds the
    // slots the player has switched OFF, so an account that predates this
    // (and any slot never touched) keeps auto-casting exactly as before —
    // storing the ENABLED set instead would have read as "all off" for
    // everyone who upgraded.
    autoSkillsOn: true,
    autoSkillOff: {},
    // Радиус круга АВТО в Мире, в клетках; null — AUTO_RADIUS_DEFAULT
    // (_autoLeashR, js/game.js).
    autoRadius: null,
    // FOREIGN_SKILL_KEY ('X') is the fifth, independent slot's own cooldown
    // — see useForeignSkill, shared/definitions.js.
    skillCooldowns: { Q:0, W:0, E:0, R:0, [FOREIGN_SKILL_KEY]: 0, [SKIN_SKILL_KEY]: 0 },
    // 0 = locked/not yet studied (see studySkill/upgradeSkillWithBook in
    // js/ui.js) — a fresh character has no Q/W/E/R skills until a skill
    // book drops and is spent to study one.
    skillLevels: { Q:0, W:0, E:0, R:0 },
    // The fifth slot's ability — null unless the equipped weapon's
    // legendary rune currently carries one (the reroll jackpot's own doing,
    // never a player choice). { cls, key, level }.
    foreignSkill: null,
    // Шестой слот — навык надетого эпического/легендарного скина
    // (skinSkillOf, shared/definitions.js). { cls, key, level, skinId }.
    skinSkill: null,
    // 0 = locked/not yet studied, 1-10 = level (see PASSIVE_MAX_LEVEL,
    // shared/definitions.js) — keyed by passive id across both the
    // class-exclusive pair and the six universal ones. Studied/upgraded with
    // books exactly like skillLevels above (see studyPassiveSkill/
    // upgradePassiveSkillWithBook in js/ui.js).
    passiveLevels: {},
    cdrPct: 0,
    questIdx: 0,
    questKills: {},
    upgrades: { atk:0, def:0, hp:0, atkSpeed:0, critChance:0, critPower:0, hpRegen:0 },
    bonusSP: 0,
    // Points a Перерождение carried across its level reset — a commitment the
    // upgrades map already holds, never spendable capacity. Server-written;
    // see availableSkillPoints (shared/definitions.js).
    keptSP: 0,
    // "Набор новичка already claimed" — server-owned (starterBonusClaim,
    // server/handlers/gram.js, and stripped from every save by
    // _sanitizeSavedStats); the HUD's Бонус button reads it to know whether
    // there is still anything to claim.
    starterBonus: false,
    // «Письмо получено» — тоже серверное поле (mailBonusClaim, и так же
    // вычищается из сохранений). Награда за письмом одна на аккаунт, и по
    // этому флагу кнопка «Письмо» уходит с экрана насовсем.
    mailBonus: false,
    // Мешок Либерти за скачивание APK (apkBonusClaim) получен — кнопка «APK»
    // под «Морозом» уходит с экрана.
    apkBonus: false,
    empowers: 0,
    // Кодекс: { [setId]: boolean[] } filled-slot progress per set
    // (server-owned, see registerCodexSetItem/codexSync) and the flat stat
    // bonus every COMPLETED set totals to.
    codex: {},
    codexBonus: { atk: 0, def: 0, hp: 0 },
    // derived combat stats (computed by recompute)
    atkSpeed: d.atkSpeed,
    critChance: 0.05, critPower: 1.5,
    hpRegen: 0,
  };
}

// Per-level enhance bonus for one stat unit — the formula itself lives in
// shared/definitions.js (enhanceBonus) so the server's Market validation
// can't drift out of sync with what the client actually applies.
function _enhBonusAt(it, levels) { return enhanceBonus(it, levels); }
function _enhBonus(it) { return _enhBonusAt(it, it.enhance || 0); }

// ── пятый слот: заимствованная способность ──────────────────────────────
// Не занимает Q/W/E/R — свой кулдаун (FOREIGN_SKILL_KEY, shared/
// definitions.js) и свой уровень (player.foreignSkill), независимые от
// родных четырёх. useForeignSkill() ниже запускает ТОТ ЖЕ класс-диспетчер
// (_dispatchSkillEffect), написанный для игрока своего класса, подставляя
// вместо него заимствованный — это единственная причина, по которой
// _skillLvl/_advActive/_skillMult ниже вообще смотрят на _foreignCastCtx:
// без него пришлось бы копировать весь диспетчер под каждый занимаемый
// класс, а не переиспользовать написанную под свой класс механику.
// { cls, key, slot, level } for the duration of one synchronous cast. slot —
// FOREIGN_SKILL_KEY (руна) или SKIN_SKILL_KEY (скин): оба «чужих» слота
// проходят через один и тот же контекст.
let _foreignCastCtx = null;

// A handful of mechanics below override the GENERIC cooldown the header
// (useSkill/useForeignSkill) already set, by writing player.skillCooldowns
// directly for a per-level reduction the header doesn't know about — always
// through this, never the bare letter, or a fifth-slot cast would stomp the
// player's own real Q/W/E/R cooldown instead of its own ('X').
function _cooldownKeyFor(key) {
  return (_foreignCastCtx && _foreignCastCtx.key === key) ? (_foreignCastCtx.slot || FOREIGN_SKILL_KEY) : key;
}

// ── Skill level helpers ───────────────────────────────────────
function _skillLvl(key) {
  if (_foreignCastCtx && _foreignCastCtx.key === key) return _foreignCastCtx.level || 0;
  // Продвинутый вариант — от СВОЕГО уровня (slotSkillLevel, shared/definitions.js),
  // как и на сервере.
  return (typeof slotSkillLevel === 'function' && player) ? slotSkillLevel(player, key)
    : ((player && player.skillLevels && player.skillLevels[key]) || 0);
}
// Сила навыков from equipment (recompute() above). Multiplies the magnitude
// of a skill — its damage and its healing — on top of the +1%/level the skill
// itself already gives. Durations are not touched: those are seconds, and a
// percentage of a duration is a different kind of number to a percentage of a
// hit.
function _skillPowerMult()     { return 1 + ((player && player.skillPct) || 0); }
function _skillDmgMult(key)    { return skillScaleMult(_skillLvl(key), (player && player.skillPct) || 0); }
// The full multiplier for casting `key` right now — the slot's own factor
// (SKILL_DMG_MULT, shared/definitions.js) times the level/gear scaling above.
// The server derives the identical number from the slot name the cast sends,
// so these must come from the one table rather than from literals here.
// _foreignCastCtx's class stands in for player.type during a fifth-slot cast
// — see the block comment above.
function _skillMult(key) {
  const cls = (_foreignCastCtx && _foreignCastCtx.key === key) ? _foreignCastCtx.cls : (player && player.type);
  return skillDamageMult(cls, key, _advActive(key), _skillLvl(key), (player && player.skillPct) || 0);
}
// Секунды от уровня не растут: улучшения дают урон и прочее, а длительности
// и перезарядки всегда как на 1 уровне (skillTimeLevel, shared/definitions.js).
function _skillBuffSec(key)    { return skillTimeLevel(_skillLvl(key)); }
// The same maxSec ceiling the server applies (skillBuffSecOf, shared/
// definitions.js), so the HUD timer ends when the server's window does.
function _cappedBuffSec(key, sec) {
  const cls = (_foreignCastCtx && _foreignCastCtx.key === key) ? _foreignCastCtx.cls : (player && player.type);
  const b = skillBuffOf(cls, key, _advActive(key));
  return (b && b.maxSec) ? Math.min(sec, b.maxSec) : sec;
}
function _skillHealMult(key)   { return (1 + _skillLvl(key) * 0.01) * _skillPowerMult(); }
function _skillMobRange(key)   { return _skillLvl(key) * 10; }

// ── Advanced skills ("вторая профессия") ───────────────────────────────────
// A slot's advanced version shares its base's key/cd/level/cooldown-slot —
// only name/icon/img/desc/behavior change — so switching is purely cosmetic
// bookkeeping plus a branch inside useSkill() below. MUST be learned
// (advSkillLearned, a one-time book spend — see learnAdvSkill, js/ui.js)
// before advSkillActive can mean anything; checking both here means a stray
// active:true with no matching learned:true (e.g. a hand-edited save) can
// never silently activate an unearned skill.
function _advActive(key) {
  // The fifth slot never has one (the reroll jackpot only ever rolls base
  // skill books, never an advanced one) — forced false here
  // rather than left to fall through, because player.advSkillLearned/Active
  // are keyed by the bare letter and would otherwise answer with the
  // player's OWN real slot's adv status for the same key.
  if (_foreignCastCtx && _foreignCastCtx.key === key) return false;
  return !!(player && player.advSkillLearned && player.advSkillLearned[key] &&
    player.advSkillActive && player.advSkillActive[key]);
}
// Resolves which version of a slot to actually show — used by the HUD skill
// buttons and touch hitboxes (js/ui.js, js/input.js) so both always agree
// with what useSkill() below will actually run. cd/key are identical between
// base and advanced by construction (ADV_SKILL_DEF, js/definitions.js), so
// spreading the advanced entry over the base one changes only display fields.
function _activeSkillDef(cls, idx) {
  const base = (typeof SKILL_DEF !== 'undefined' && SKILL_DEF[cls]) ? SKILL_DEF[cls][idx] : null;
  if (!base) return null;
  if (_advActive(base.key)) {
    const adv = (typeof ADV_SKILL_DEF !== 'undefined' && ADV_SKILL_DEF[cls]) ? ADV_SKILL_DEF[cls][idx] : null;
    if (adv) return { ...base, ...adv };
  }
  return base;
}

// Вампиризм (deathknight Q) — heals a % of any damage the player deals
// while vampirismTimer is active. Called from network.js wherever a hit/kill
// event reports how much damage this player's own attack just dealt.
// Возврат считает СЕРВЕР (Room._vampGain): урон применяет он, и другого
// честного числа не существует. Оттуда же приходит 'skillHealTick', который и
// рисует цифру, — поэтому здесь не осталось ничего, кроме таймера иконки.
//
// Функция сохранена: её зовут три места в js/network.js на каждое сообщение о
// нанесённом уроне, и превращать три вызова в три проверки на undefined ради
// пустого тела не стоит.
function _applyVampirism(_dmg) { /* сервер, см. Room._vampGain */ }

// AOE helper with optional damage multiplier (replaces _skillAOE for leveled skills)
function _skillAOEMult(r, mult, key) {
  const m = Math.max(1, mult || 1);
  serverEnemies.forEach(e => {
    if ((e.hp || 0) <= 0) return;
    if (dist(e.x, e.y, player.x, player.y) < r + (e.size || 0) && hasLOS(player.x, player.y, e.x, e.y)) netSkillAttack(e.id, m, key);
  });
}

// Directional AOE with optional damage multiplier
function _skillDirMult(dx, dy, r, arcDot, mult, key) {
  const m = Math.max(1, mult || 1);
  const len = Math.hypot(dx, dy) || 1;
  const nx = dx / len, ny = dy / len;
  serverEnemies.forEach(e => {
    if ((e.hp || 0) <= 0) return;
    const ex = e.x - player.x, ey = e.y - player.y;
    const d = Math.hypot(ex, ey);
    if (d > r + (e.size || 0) || d < 1) return;
    if ((ex / d) * nx + (ey / d) * ny > (arcDot ?? 0.3) && hasLOS(player.x, player.y, e.x, e.y)) netSkillAttack(e.id, m, key);
  });
}

function recompute() {
  const u = player.upgrades || {};
  let a = player.baseAtk + (u.atk || 0) * UPGRADE_STEP.atk;
  let d = player.baseDef + (u.def || 0) * UPGRADE_STEP.def;
  let h = player.baseMaxHp + (u.hp || 0) * UPGRADE_STEP.hp;
  // Кодекс предметов — small, flat, permanent bonus from registered items
  // (server-authoritative, see codexSync/js/network.js). Applies regardless
  // of what's currently equipped, so it sits with the base stats above
  // rather than the per-slot equipment loop below.
  const cx = player.codexBonus || null;
  if (cx) { a += cx.atk || 0; d += cx.def || 0; h += cx.hp || 0; }
  // Надетый скин — как в compute() на сервере: плоские сюда, проценты ниже.
  // Сумма бонусов скинов считает сервер (skinTotalBonus): надетый скин своего
  // класса + скины чужих классов из коллекции за 50%.
  const _skB = player.skinBonus || null;
  if (_skB) { a += _skB.atk; d += _skB.def; h += _skB.hp; }
  let extraCrit = 0, extraAS = 0, hpPct = 0, skillPct = 0;
  // Проценты с предметов. Считаются так же, как на сервере, и применяются
  // после всех плоских прибавок — иначе порядок слагаемых решал бы результат.
  let speedPct = 0, atkPct = _skB ? _skB.atkPct : 0, critPowerAdd = _skB ? _skB.critPower : 0;
  // PvP-бонусы (эпические плащи/артефакты) — только для показа: в PvP-ударе
  // их применяет сервер (Room._pvpAtkOf/_pvpDefOf).
  let pvpAtkPct = 0, pvpDefPct = 0;
  let _runeDefPct = 0;
  // Кодекс за число наборов — то же, что в compute() на сервере.
  if (cx) {
    extraAS += (player.charDef.atkSpeed || 0) * (cx.atkSpeedPct || 0);
    critPowerAdd += cx.critPowerPct || 0;
  }
  // Уникальные сеты — see the identical block in server/db/repos/stats.js's
  // compute(), which this MUST stay step-for-step identical to.
  let uniqueSetCount = 0;
  Object.values(player.equipment).forEach(it => {
    if (!it) return;
    const eb = _enhBonus(it);
    // Звёзды — как в compute() на сервере (itemStarMult).
    const sm = typeof itemStarMult === 'function' ? itemStarMult(it.stars) : 1;
    a += Math.floor(((it.atk || 0) + (eb.atk || 0)) * sm);
    d += Math.floor(((it.def || 0) + (eb.def || 0)) * sm);
    h += Math.floor(((it.hp  || 0) + (eb.hp  || 0)) * sm);
    if (it.critChance) extraCrit += it.critChance * sm;
    if (it.atkSpeed)   extraAS   += it.atkSpeed;
    if (it.hpPct)      hpPct     += it.hpPct * sm;
    // Сила навыков — only the unique weapons carry it today, but it is summed
    // over every slot like any other stat so a future item can grant it too.
    if (it.skillPct)   skillPct  += it.skillPct * sm;
    // ── и то, чего здесь не было ──────────────────────────────────────────
    // Ровно те же поля, что читает сервер (server/db/repos/stats.js). Пока их
    // тут не было, крылья не ускоряли бег НИ НА СКОЛЬКО: скорость собирается
    // ниже, из базовой и пассивок, и бегает по ней именно клиент.
    if (it.speedPct)   speedPct  += it.speedPct;
    if (it.atkPct)     atkPct    += it.atkPct * sm;
    if (it.critPower)  critPowerAdd += it.critPower * sm;
    if (it.pvpAtkPct)  pvpAtkPct += it.pvpAtkPct;
    if (it.pvpDefPct)  pvpDefPct += it.pvpDefPct;
    if (it.uniqueSet)  uniqueSetCount++;
  });
  player.pvpAtkPct = pvpAtkPct; player.pvpDefPct = pvpDefPct;
  // Помощник — то же слагаемое и на том же месте, что в compute() на
  // сервере (server/db/repos/stats.js): плоские к плоским, проценты к
  // процентам. Помощник — предмет в слоте 'helper'; его уровень едет в строке.
  const _heq = player.equipment && player.equipment.helper;
  const _ha = _heq ? { id: _heq.id, level: _heq.hlLevel || 1 } : null;
  const _hb = _ha ? helperBonusAt(_ha.id, _ha.level) : null;
  if (_hb) {
    a += _hb.atk || 0; d += _hb.def || 0; h += _hb.hp || 0;
    extraCrit    += _hb.critChance || 0;
    extraAS      += _hb.atkSpeed   || 0;
    hpPct        += _hb.hpPct      || 0;
    atkPct       += _hb.atkPct     || 0;
    speedPct     += _hb.speedPct   || 0;
    critPowerAdd += _hb.critPower  || 0;
  }
  if (typeof uniqueSetBonusFor === 'function') {
    const usb = uniqueSetBonusFor(uniqueSetCount);
    atkPct += usb.atkPct; hpPct += usb.hpPct; critPowerAdd += usb.critPowerPct;
    extraAS += (player.charDef.atkSpeed || 0) * usb.atkSpeedPct;
  }
  // Заточенный сет — то же, что в compute() на сервере.
  if (typeof gearSetBonusFor === 'function') {
    extraAS += (player.charDef.atkSpeed || 0) * gearSetBonusFor(player.equipment).atkSpeedPct;
  }
  // ── руны надетого ───────────────────────────────────────────────────────
  // Те же слагаемые, что считает сервер (repos/stats.js), и по той же общей
  // таблице: панель обязана показывать числа, по которым уже идёт бой.
  // Проценты делятся на сто здесь, на входе, — дальше всё в долях.
  if (typeof runeBonusTotals === 'function') {
    const rt = runeBonusTotals([].concat(...Object.values(player.equipment)
      .map(it => (it && it.runes) || [])));
    const rn = k => (rt[k] || 0) / 100;
    hpPct += rn('hpPct');
    speedPct += rn('speedPct');
    critPowerAdd += rn('critPowerPct');
    atkPct += rn('atkPct');
    extraCrit += rn('critChancePct');
    extraAS += (player.charDef.atkSpeed || 0) * rn('atkSpeedPct');
    // Защита процентом — своей переменной: плоская def уже сложена выше, а
    // множитель применяется вместе с пассивным, ниже по функции.
    _runeDefPct = rn('defPct');
  } else {
    _runeDefPct = 0;
  }

  // Read by _skillDmgMult/_skillHealMult below. Stored on the player rather
  // than recomputed at cast time so it follows the same rebuild-from-scratch
  // rule as atk/def/maxHp — every equip, unequip and enhance already calls
  // recompute(), so it can never go stale.
  player.skillPct = skillPct;

  // Passive skills (shared/definitions.js) — class-exclusive pair + six
  // universal ones, bought with gold in the Skills → Passive tab (js/ui.js).
  const pt = (typeof passiveBonusTotal === 'function') ? passiveBonusTotal(player.passiveLevels, player.type) : null;
  // Пассивка надетого легендарного скина — поверх своих, как в compute() на
  // сервере. _skinWanted — надетый скин сразу (player.skin ждёт спрайтов).
  if (pt && typeof skinPassiveBonus === 'function' && player._skinWanted) {
    const _spb = skinPassiveBonus(player._skinWanted, player.skinStars);
    for (const k of Object.keys(pt)) pt[k] += _spb[k] || 0;
  }
  // Пассивки надетых скинов оружия — список от сервера (_applySelfWskin).
  if (pt && Array.isArray(player.wskinPassives)) {
    for (const wp of player.wskinPassives) if (wp.def && Object.hasOwn(pt, wp.def.stat)) pt[wp.def.stat] += wp.def.perLevel * wp.level;
  }
  // Таланты (TALENT_TREES) — как в compute() на сервере, тем же talentBonusTotal.
  if (pt && typeof talentBonusTotal === 'function') {
    const _tb = talentBonusTotal(player.talents, player.type);
    for (const k of Object.keys(pt)) pt[k] += _tb[k] || 0;
    // Как в compute(): шанс крита — к extraCrit, урон навыков и PvP — к своим
    // полям (опыт и дроп считает только сервер, в награде за убийство).
    extraCrit += _tb.critChance || 0;
    player.skillPct = (player.skillPct || 0) + (_tb.skillPct || 0);
    player.pvpAtkPct = (player.pvpAtkPct || 0) + (_tb.pvpAtkPct || 0);
    player.pvpDefPct = (player.pvpDefPct || 0) + (_tb.pvpDefPct || 0);
  }
  if (pt) hpPct += pt.hpPct;
  h = Math.floor(h * (1 + hpPct));

  // ── БМ без временного ────────────────────────────────────────────────────
  // Рейтинг сортирует по players.bm, а сервер пишет его БЕЗ зелий, награды
  // новичка, баффов навыков и питомца (refreshBm, server/db/repos/stats.js).
  // calcBM брал player.atk/def/maxHp — со всем этим сверху, — и игрок под
  // зельем видел у себя одно число, а в рейтинге другое. Здесь та же цепочка,
  // что в compute() при buffs = {}, шаг в шаг: atkPct, проценты защиты,
  // пассивная атака, клан.
  {
    let pa = a, pd = d;
    if (atkPct) pa = Math.floor(pa * (1 + atkPct));
    const pDefPct = (pt ? pt.defPct : 0) + _runeDefPct;
    if (pDefPct) pd = Math.floor(pd * (1 + pDefPct));
    if (pt) pa = Math.floor(pa * (1 + pt.atkPct));
    const cb = typeof getClanBonus === 'function' ? getClanBonus() : null;
    if (cb && cb.atk > 0) pa = Math.floor(pa * (1 + cb.atk / 100));
    player.bmAtk = pa; player.bmDef = pd; player.bmMaxHp = h;
  }

  // Buff potion bonuses
  const buffs = player.buffs || {};
  if (buffs.hp        > 0) h = Math.floor(h * 1.10);
  if (buffs.atk       > 0) a = Math.floor(a * 1.20);
  if (buffs.atkspeed  > 0) extraAS += (player.charDef.atkSpeed || 0) * 0.20;
  // «Награда новичка» — NEWBIE_BUFF (shared/definitions.js), the same buff
  // block as the potions above and in the same ORDER as its server twin
  // (server/db/repos/stats.js): must stay step-for-step identical or the two
  // sides floor() their way to different numbers.
  if (buffs[NEWBIE_BUFF.type] > 0) {
    a = Math.floor(a * NEWBIE_BUFF.atkMult);
    d = Math.floor(d * NEWBIE_BUFF.defMult);
  }

  // Процент атаки с предмета (Вилорд) — вместе с пассивным, одним множителем.
  if (atkPct) a = Math.floor(a * (1 + atkPct));
  // Защита процентом — из двух источников (пассивки и руны), но ОДНИМ
  // множителем: +10% от пассивки и +10% от руны это +20%, а не 1.1×1.1.
  // Считается снаружи `if (pt)`, иначе без пассивок руна не давала бы ничего.
  const _defPct = (pt ? pt.defPct : 0) + _runeDefPct;
  if (_defPct) d = Math.floor(d * (1 + _defPct));
  if (pt) {
    a = Math.floor(a * (1 + pt.atkPct));
    extraAS += (player.charDef.atkSpeed || 0) * pt.atkSpeedPct;
  }

  // Clan "Атака" perk (js/definitions.js CLAN_LEVELS, cumulative % at the
  // clan's current level) — was only ever shown in the clan panel and never
  // actually multiplied into combat atk anywhere. getClanBonus() lives in
  // js/clans.js; guarded the same way pt/battleCryTimer etc. are here since
  // this file doesn't otherwise depend on clans.js loading first.
  const clanBonus = typeof getClanBonus === 'function' ? getClanBonus() : null;
  if (clanBonus && clanBonus.atk > 0) a = Math.floor(a * (1 + clanBonus.atk / 100));
  // Уровни клана 11–15 — то же, что в compute() на сервере.
  if (clanBonus) {
    extraAS += (player.charDef.atkSpeed || 0) * ((clanBonus.aspd || 0) / 100);
    critPowerAdd += (clanBonus.crit || 0) / 100;
  }
  // Место в рейтинге кодекса (топ-10 по закрытым наборам) — последним
  // множителем, как в compute() на сервере. Число присылает сервер (xpSync).
  if (player.codexRankPct > 0) a = Math.floor(a * (1 + player.codexRankPct / 100));

  // Active skill buffs (timers live in js/state.js, ticked in js/game.js).
  // Derived here rather than mutating player.atk/def at cast time: this
  // function rebuilds both fields from scratch, so any unrelated recompute()
  // — a level-up, a gear swap, a potion buff expiring — used to silently
  // erase a still-running skill buff while its timer and icon kept going.
  // Уровни баф-навыков: +2% за уровень множителем — как окно 'lvl:' у сервера
  // (Room._atkOf).
  a = Math.floor(a * _lvlAtkMult());
  if (typeof battleCryTimer !== 'undefined' && battleCryTimer > 0) a = Math.floor(a * 1.20);
  // Advanced-skill ATK buffs (own separate timers — see js/state.js's
  // comment block above them for why they can't just share battleCryTimer).
  if (typeof advDkQAtkTimer  !== 'undefined' && advDkQAtkTimer  > 0) a = Math.floor(a * 1.20); // "Истощение" (adv DK Q)
  if (typeof madnessTimer    !== 'undefined' && madnessTimer    > 0) a = Math.floor(a * 1.25); // "Безумие" (adv DK E)
  if (typeof levShieldAtkTimer !== 'undefined' && levShieldAtkTimer > 0) a = Math.floor(a * 1.10); // "Щит" (adv Lev E)
  // "Вспышка" (adv mage E): +30% атаки на время своего бафа защиты (barrierTimer).
  if (typeof barrierTimer !== 'undefined' && barrierTimer > 0 && player.type === 'mage' && _advActive('E')) a = Math.floor(a * 1.30);
  let defMult = 1;
  if (typeof guardTimer       !== 'undefined' && guardTimer       > 0) defMult *= 1.80;
  // "Вспышка" (adv mage E) gives +80% def instead of Barrier's own +50% —
  // barrierTimer is mage-only either way, so the active-skill check just
  // picks which magnitude this cast actually meant.
  if (typeof barrierTimer !== 'undefined' && barrierTimer > 0) {
    defMult *= (player.type === 'mage' && _advActive('E')) ? 1.80 : 1.50;
  }
  if (typeof faithShieldTimer !== 'undefined' && faithShieldTimer > 0) defMult *= 1.50;
  if (typeof butterfliesDefTimer !== 'undefined' && butterfliesDefTimer > 0) defMult *= BUTTERFLIES_DEF_MULT; // «Бабочки»
  if (defMult !== 1) d = Math.floor(d * defMult);
  // "Пульс" (adv Rune Fighter R) — the one skill that buffs maxHP rather
  // than atk/def/crit. Same active-skill-buff treatment as the others here:
  // rebuilt from the timer every recompute() rather than mutated at cast time.
  if (typeof pulseTimer !== 'undefined' && pulseTimer > 0) h = Math.floor(h * 1.30);
  // ── навык питомца ───────────────────────────────────────────────────────
  // Считается здесь ровно потому же, почему и навыки игрока: панель обязана
  // показывать те числа, по которым УЖЕ считает бой сервер (Room._atkOf/
  // _defOf/_critPowerOf/_attackRate). Множители берутся из общей таблицы
  // PET_SKILLS, а не повторяются здесь числами.
  const _petSk = (typeof petSkillTimer !== 'undefined' && petSkillTimer > 0 &&
                  typeof petSkillOf === 'function') ? petSkillOf(petSkillId) : null;
  if (_petSk) {
    if (_petSk.atk) a = Math.floor(a * _petSk.atk);
    if (_petSk.def) d = Math.floor(d * _petSk.def);
  }

  player.atk = a; player.def = d; player.maxHp = h;
  if (player.hp > player.maxHp) player.hp = player.maxHp;

  const lvl = player.lvl - 1;
  const cd  = player.charDef;
  player.atkSpeed   = cd.atkSpeed * (1 + lvl * 0.015) + upgLvlCapped('atkSpeed', u.atkSpeed) * UPGRADE_STEP.atkSpeed + extraAS;
  if (typeof atkSpeedTimer !== 'undefined' && atkSpeedTimer > 0) {
    // ×2 instead of ranger's own ×1.5 for "Ускорение" (adv ranger R); warlock
    // never sets atkSpeedTimer at all except via "Жажда" (adv warlock E), so
    // it's unconditionally ×2 there.
    let _asMult = 1.5;
    if (player.type === 'ranger' && _advActive('R')) _asMult = 2;
    if (player.type === 'warlock') _asMult = 2;
    player.atkSpeed *= _asMult;
  }
  // Ускорение от навыка питомца (Вилорд) — множителем, как и навычное выше.
  if (_petSk && _petSk.haste > 1) player.atkSpeed *= _petSk.haste;
  const _critChanceBuff = (typeof critChanceBuffTimer !== 'undefined' && critChanceBuffTimer > 0) ? 0.05 : 0; // "Баф Крит" (adv ranger E)
  const _critDmgBuff    = (typeof critDmgBuffTimer    !== 'undefined' && critDmgBuffTimer    > 0) ? 0.05 : 0; // "Жадность" (adv DK W)
  // "Пронзание" / "Убийца" (assassin E base/adv) — +50% crit chance either
  // way, adv additionally adding +50% crit power. Own timers (js/state.js)
  // since the magnitude doesn't match either buff above.
  const _pierceCritChance = (typeof pierceTimer !== 'undefined' && pierceTimer > 0) ? 0.50 : 0;
  const _killerCritChance = (typeof killerTimer !== 'undefined' && killerTimer > 0) ? 0.50 : 0;
  const _killerCritPower  = (typeof killerTimer !== 'undefined' && killerTimer > 0) ? 0.50 : 0;
  player.critChance = Math.min(0.80, 0.05 + lvl * 0.004 + upgLvlCapped('critChance', u.critChance) * UPGRADE_STEP.critChance + extraCrit + _critChanceBuff + _pierceCritChance + _killerCritChance);
  player.critPower  = 1.5 + lvl * 0.015 + upgLvlCapped('critPower', u.critPower) * UPGRADE_STEP.critPower + (pt ? pt.critPowerFlat : 0) + _critDmgBuff + critPowerAdd + _killerCritPower
    + ((_petSk && _petSk.critPower) || 0);
  if (typeof netStatsUpdate === 'function') netStatsUpdate(a, d, h, player.critChance, player.critPower);
  player.hpRegen    = lvl * 0.02 + (u.hpRegen    || 0) * UPGRADE_STEP.hpRegen + (buffs.regen > 0 ? 2 : 0) + (pt ? pt.hpRegenFlat : 0);
  player.cdrPct     = pt ? Math.min(0.80, pt.cdrPct) : 0;
  // Крылья — единственный предмет, который двигает скорость бега. Строка
  // собирала её из базовой и пассивок, и бонус предмета сюда не попадал:
  // на сервере он считался, на экране не значил ничего.
  player.speed      = player.baseSpeed * (1 + (pt ? pt.moveSpeedPct : 0) + speedPct);
  // "Бегство" (assassin R base) — ×2 run speed. Server enforces no window for
  // this (movement is client-reported either way); it only needs to tolerate
  // the resulting top speed — see SKILL_SPEED_MAX_PCT folded into
  // _MOVE_SPEED_MAX, server/game/Room.js.
  if (typeof sprintTimer !== 'undefined' && sprintTimer > 0) player.speed *= 2;
  // Арена Хаоса: на время боя у всех равные статы с сервера (chaosEqualStats)
  // — на панелях те же числа, что бьют; «Скорость» с пола — +30% бега.
  if (typeof _chaosApplyToPlayer === 'function') _chaosApplyToPlayer(player);
}

// The panel's figure and the server's are the same function now
// (availableSkillPoints, shared/definitions.js — the skill point accounting
// block there is where the rule itself is written down), so the number on the
// button and the number spendUpgrade sells against cannot drift apart.
function getAvailableSkillPoints() {
  return availableSkillPoints(player);
}

// A request now, not a purchase. The server checks the point budget and the
// gold, charges both and answers with goldSync + progressSync — see the
// spendUpgrade handler in server/index.js. Deducting here and letting the save
// carry it is what made both the point and the price client-authored.
//
// The two local checks are UI courtesy so an obviously impossible click never
// leaves the device; both are enforced again server-side.
function upgradeStats(key) {
  if (!player || !UPGRADE_DEF[key]) return;
  const lvl = (player.upgrades || {})[key] || 0;
  if (player.gold < upgradeCost(lvl)) {
    dmgNum(player.x, player.y - 30, t('npcNotEnoughGold'), '#f88');
    return;
  }
  if (getAvailableSkillPoints() < 1) {
    dmgNum(player.x, player.y - 30, t('notEnoughSkillPoints'), '#f88');
    return;
  }
  netSpendUpgrade(key);
}

// Display only. Gold is the server's number now: it applies the clan bonus and
// the x2 potion itself and sends the new total (goldTotal on enemyKilled,
// goldSync everywhere else), so adding here as well would double-count it and
// put the client back in the business of authoring a balance.
//
// Kept as a function because a dozen call sites still want the figure to float
// over the player's head; it just no longer touches player.gold.
function gainGold(amount) {
  return Math.max(0, Math.floor(Number(amount)) || 0);
}

// Applies a level state the server computed. Everything derived from the level
// lives in these six fields, so taking them as a set is what keeps the sheet,
// the stats and the curve from disagreeing.
function applyLevelState(st) {
  if (!player || !st) return;
  const before = player.lvl;
  if (Number.isFinite(st.lvl))       player.lvl       = st.lvl;
  if (Number.isFinite(st.xp))        player.xp        = st.xp;
  if (Number.isFinite(st.xpNext))    player.xpNext    = st.xpNext;
  if (Number.isFinite(st.baseAtk))   player.baseAtk   = st.baseAtk;
  if (Number.isFinite(st.baseDef))   player.baseDef   = st.baseDef;
  if (Number.isFinite(st.baseMaxHp)) player.baseMaxHp = st.baseMaxHp;
  recompute();
  if (player.lvl > before) {
    // Комментарий здесь уверял, что «the heal itself was applied server-side».
    // Этого не делал никто: во всём server/ нет ни одного места, которое
    // лечило бы на повышении уровня. Теперь делает — handlers2/world.js, там
    // же, где начисляется опыт, — а строка прибавки отсюда убрана, чтобы
    // лечение снова не оказалось двойным.
    dmgNum(player.x, player.y - 38, '↑ УРОВЕНЬ ' + player.lvl, '#ff0');
    dmgNum(player.x, player.y - 54, '+3 очка навыка', '#a0f0a0');
    spawnBurst(player.x, player.y, '#ff0', 14);
    if (typeof onLevelUp === 'function') onLevelUp(player.lvl);
  }
}

function _invMsg(msg) {
  const panel = document.getElementById('panel-inv');
  if (!panel) return;
  const el = document.createElement('div');
  el.className = 'inv-msg-err';
  el.textContent = msg;
  panel.appendChild(el);
  setTimeout(() => el.remove(), 2500);
}

// Equipping and unequipping both save. They used to rely on some later
// autosave carrying the change along, which is fine while grinding (kills and
// loot fire one constantly) but not in the hub: standing at the forge there
// is nothing to trigger a save at all, so the server could go on believing a
// just-equipped item was still loose in the inventory for minutes. That gap
// is what made enhancing a freshly-crafted pet fail with "Предмет не найден"
// — the enhance roll is server-side now (see 'enhanceItem', server/index.js)
// and it looks the target up in the server's own copy, not the client's.
// Requests, not edits. The server moves the item on its own copy and answers
// with inventorySync — see the equipItem/unequipItem handlers in
// server/index.js. Doing it locally and letting the save carry the result is
// what made the item set client-authored, and what the whole item census
// existed to police after the fact.
//
// Deliberately not applied optimistically: the point of the change is that
// there is one copy of the item set, and a local edit reintroduces the second
// one for as long as the round trip lasts. Equipping is not a twitch action.
function equipItem(idx) {
  const it = player.inventory[idx]; if (!it) return;
  if (_isStackable(it) || it.slot === 'use') return;
  if (it.forClass && player.type && !it.forClass.includes(player.type)) {
    _invMsg('Этот предмет не для вашего класса');
    return;
  }
  netEquipItem(idx);
}

function unequipItem(slot) {
  const it = player.equipment[slot];
  if (!it || !invHasSpace()) return;
  netUnequipItem(slot);
}

function usePotion() {
  if (!player || state !== 'playing') return;
  if ((player.potCd || 0) > 0) return;
  const bag = player.potionBag || {};
  const type = player.hudPotion || 'pt1';
  if ((bag[type] || 0) <= 0) return;
  if (player.hp >= player.maxHp) return;
  // Not decremented here: the server spends from its own bag and answers
  // with potionBag, which is what the HUD and the shop read.
  // ── зелье лечит РОВНО ОДИН РАЗ ────────────────────────────────────────
  // Здесь прибавлялось def.hp, а следом приходило число сервера (usePotion →
  // setPlayerHp → 'playerHurt' с готовым hp) и ставилось поверх. Видимое
  // лечение получалось не «плюс двадцать», а разностью двух чисел, которые
  // успели разойтись: «малые хилки как будто по 140, а иногда по 20» и «то
  // сразу фулл хп делают».
  //
  // Прибавка убрана. Цифру рисует ответ сервера — там она настоящая.
  player.potCd = 4;
  spawnBurst(player.x, player.y, '#4f4', 5);
  if (typeof netUsePotion === 'function') netUsePotion(type);
  if (typeof updateInvUI === 'function') updateInvUI();
  netSaveProgress();
}

// ── банка ЦП ─────────────────────────────────────────────────────────────
// 5% запаса ЦП (CP_POTION, shared/definitions.js); перезарядка — те же 4 с,
// что у банки здоровья, но своя: одна не блокирует другую. Сколько ЦП
// прибавилось, присылает сервер (cpSync) — здесь только просьба.
function useCpPotion() {
  if (!player || state !== 'playing') return;
  if ((player.cpPotCd || 0) > 0) return;
  if (((player.potionBag || {})[CP_POTION.id] || 0) <= 0) return;
  if (!(player.maxCp > 0) || (player.cp || 0) >= player.maxCp) return;
  player.cpPotCd = 4;
  spawnBurst(player.x, player.y, '#f59a3c', 5);
  netUseCpPotion();
}

// Порог авто-банки ЦП — свойство экрана, как прозрачность джойстика: в
// localStorage. 0 — выключено, иначе доля запаса ЦП, ниже которой банка
// пьётся сама (js/game.js).
function autoCpPct() {
  let v;
  try { v = parseFloat(localStorage.getItem('liberty.autoCpPct')); } catch (e) { v = 0; }
  return Number.isFinite(v) ? Math.min(0.99, Math.max(0, v)) : 0;
}
function setAutoCpPct(pct) {
  try { localStorage.setItem('liberty.autoCpPct', String(pct)); } catch (e) { /* приватный режим */ }
  // Перерисовать то окно, из которого порог меняли.
  if (document.getElementById('cp-picker-ov')) { if (typeof openCpPicker === 'function') openCpPicker(); }
  else if (typeof openHpPicker === 'function') openHpPicker();
}
function toggleAutoCp() { setAutoCpPct(autoCpPct() > 0 ? 0 : 0.5); }

// Buff types with a drink already asked for and not yet answered.
//
// The auto-re-drink below is driven from the per-frame loop in js/game.js, and
// the condition it fires on is "this timer is at zero" — which stays true for
// every single frame between the emit and the server's buffSync. At 60fps and
// an ordinary round trip that is another six to ten requests, of which the
// first one drinks the potion and the rest come back "Этот бафф уже активен".
//
// That was not a theory. refuse:useBuffPotion was the most frequent event in
// the entire game — 353 of them in one day from one player, more than every
// successful action that player took put together — and each one cost the
// server a row lock and a transaction to say no.
//
// A deadline rather than a plain flag, because a reply that never arrives must
// not wedge the toggle: the worst case is an auto-drink late by
// _BUFF_INFLIGHT_MS, not one that stays off until the page is reloaded.
const _buffInFlight = new Map();   // buffType -> ms after which asking again is allowed
const _BUFF_INFLIGHT_MS = 3000;

function _buffPending(btype) {
  const until = _buffInFlight.get(btype);
  if (!until) return false;
  if (Date.now() >= until) { _buffInFlight.delete(btype); return false; }
  return true;
}

// Called from the buffSync handler (js/network.js) the moment the server
// answers. A function declaration rather than exposing the Map: the bundle is
// one script scope, and a hoisted function is the only thing the other file
// needs to be able to reach.
function _buffClearPending() { _buffInFlight.clear(); }

// A request now. The server removes the potion and holds the timer — it has
// to, because buffs.gold and buffs.exp are what the x2 payouts read, so a
// client-written timer would be a client-written multiplier.
function useBuffPotion(id) {
  if (!player || state !== 'playing') return;
  const def = ITEM_DEF.find(d => d.id === id);
  if (!def || def.slot !== 'buff_potion') return;
  if (((player.buffs || {})[def.buffType] || 0) > 0) {
    dmgNum(player.x, player.y - 26, 'Уже активно!', '#f88');
    return;
  }
  if (_buffPending(def.buffType)) return;
  _buffInFlight.set(def.buffType, Date.now() + _BUFF_INFLIGHT_MS);
  netUseBuffPotion(id);
}

// Re-drink a buff potion of the given type from inventory the moment its
// timer expires — used by the per-type auto toggle (toggleAutoBuffPotion)
// and the game-loop check in js/game.js. No-ops quietly if the bag is empty.
function _autoUseBuffPotionByType(btype) {
  if (!player) return;
  const it = (player.inventory || []).find(i => i.slot === 'buff_potion' && i.buffType === btype);
  if (it && (it.qty || 1) > 0) useBuffPotion(it.id);
}

function toggleAutoBuffPotion(btype) {
  if (!player || !btype) return;
  const auto = player.autoBuffTypes || (player.autoBuffTypes = {});
  auto[btype] = !auto[btype];
  if (auto[btype] && ((player.buffs || {})[btype] || 0) <= 0) _autoUseBuffPotionByType(btype);
  if (typeof updateInvUI === 'function') updateInvUI();
  netSaveProgress();
}

// The locked (tapped/cycled, js/input.js) non-player target — but only if
// it's still alive AND actually visible. A stale lock (the target walked
// behind a wall, or far off since it was picked) must not be usable by
// anything that reads targetId; every dash-skill's target-fallback below,
// and nearestEnemyDir just after it, go through this instead of reading
// targetId directly, same reasoning as the auto-attack fix in js/game.js.
function _lockedEnemy() {
  if (!targetId || targetIsPlayer) return null;
  const t = serverEnemies.find(e => e.id === targetId && (e.hp || 0) > 0);
  if (!t || !hasLOS(player.x, player.y, t.x, t.y)) return null;
  if (_autoCastLeashed() && !_inAutoLeash(t.x, t.y, t.size)) return null;
  return t;
}
// Автокаст в круге АВТО (_autoCasting, js/game.js) — цели только внутри.
function _autoCastLeashed() {
  return typeof _autoCasting !== 'undefined' && _autoCasting
    && typeof _autoLeashOn === 'function' && _autoLeashOn();
}

// Must match SKILL_RANGE_SLACK, server/game/Room.js — the server checks
// CHAR_DEF[type].atkRange + this same slack for these exact skills'
// skillAttackEnemy call, so the client deciding "close enough to cast" has
// to agree with what the server will actually accept: disagreeing either
// way means either chasing forever toward a hit the server would already
// take, or firing early into one it refuses.
const SKILL_RANGE_SLACK = 60;

// The handful of skills where the caster stays put and hits a single
// locked/nearest target — same (class, slot, advActive) list as
// _isRangedSingleTargetSkill server-side (server/game/Room.js). Everything
// else (self buff/heal, AOE-around-caster, directional cone, dash/leap)
// either has no "range to a target" concept or is already its own mechanic
// — see that function's comment for the full reasoning.
function _isRangedSingleTargetSkill(cls, key, advActive) {
  if (key === 'Q' && (cls === 'lev' || cls === 'runefighter' || cls === 'assassin')) return true;
  if (key === 'W' && cls === 'warlock') return true;
  if (key === 'W' && cls === 'ranger' && advActive) return true;
  return false;
}

// Направление удара/навыка. Порядок: выбранная цель (игрок в ПК или моб) →
// джойстик → ближайший видимый враг → куда смотрит герой.
// Раньше джойстик стоял ПЕРВЫМ: при игре «перебежкой» (бежишь от моба и
// жмёшь навык) удар уходил по направлению бега, то есть в пустоту, хотя
// цель была выбрана. Урон по направлению считает _skillDirMult — мимо
// направления он просто никого не задевает. Джойстик теперь решает только
// когда цели нет. A locked target still out of line of sight is not
// something to aim at — same reasoning as the auto-attack "prefer locked
// target" fix in js/game.js.
function nearestEnemyDir() {
  if ((pvpMode || isWarEnemyId(targetId)) && targetIsPlayer && targetId) {
    const op = otherPlayers.get(targetId);
    if (op && (op.hp || 0) > 0 && op.x != null && hasLOS(player.x, player.y, op.x, op.y)) {
      const len = Math.max(1, dist(op.x, op.y, player.x, player.y));
      return { dx: (op.x - player.x) / len, dy: (op.y - player.y) / len };
    }
  }
  const _lt = _lockedEnemy();
  if (_lt) {
    const len = Math.max(1, dist(_lt.x, _lt.y, player.x, player.y));
    return { dx: (_lt.x - player.x) / len, dy: (_lt.y - player.y) / len };
  }
  const jl = Math.hypot(joy.dx, joy.dy);
  if (jl > 0.25) return { dx: joy.dx / jl, dy: joy.dy / jl };
  let closest = null, closestD = Infinity;
  const _leash = _autoCastLeashed();
  serverEnemies.forEach(e => {
    if ((e.hp || 0) <= 0) return;
    if (_leash && !_inAutoLeash(e.x, e.y, e.size)) return;
    if (!hasLOS(player.x, player.y, e.x, e.y)) return;
    const d = dist(e.x, e.y, player.x, player.y);
    if (d < closestD) { closestD = d; closest = e; }
  });
  if (pvpMode || clanWarEnemies.size) {
    otherPlayers.forEach((op, id) => {
      if ((op.hp || 0) <= 0 || op.x == null) return;
      if (!pvpMode && !isWarEnemy(op)) return;
      if (typeof _openWorldAllyUnselectable === 'function' && _openWorldAllyUnselectable(id)) return;
      if (!hasLOS(player.x, player.y, op.x, op.y)) return;
      const d = dist(op.x, op.y, player.x, player.y);
      if (d < closestD) { closestD = d; closest = op; }
    });
  }
  // Никого — туда, куда смотрит герой (раньше всегда вправо).
  if (!closest) return _facingVec();
  const len = Math.max(1, closestD);
  return { dx: (closest.x - player.x) / len, dy: (closest.y - player.y) / len };
}

function nearestEnemy() {
  let closest = null, closestD2 = Infinity;
  const _leash = _autoCastLeashed();
  serverEnemies.forEach(e => {
    if ((e.hp || 0) <= 0) return;
    if (_leash && !_inAutoLeash(e.x, e.y, e.size)) return;
    if (!hasLOS(player.x, player.y, e.x, e.y)) return;
    const dx = e.x - player.x, dy = e.y - player.y;
    const d2 = dx * dx + dy * dy;
    if (d2 < closestD2) { closestD2 = d2; closest = e; }
  });
  return closest;
}

// Move player toward (tx, ty) in small steps, stopping before hitting a wall.
// Radius 12 matches normal movement collision.
function _dashTo(tx, ty) {
  const dx = tx - player.x, dy = ty - player.y;
  const d = Math.hypot(dx, dy);
  if (d < 1) return;
  const nx = dx / d, ny = dy / d;
  const R = 12, STEP = 8;
  let safeX = player.x, safeY = player.y;
  for (let s = STEP; s <= d + STEP; s += STEP) {
    const cx = player.x + nx * Math.min(s, d);
    const cy = player.y + ny * Math.min(s, d);
    // Check center + forward edge + two side edges, plus the level-gate
    // strip so dash/jump skills can't hop straight over a locked gate the
    // player couldn't otherwise walk through.
    if (isWall(cx + nx * R, cy + ny * R) ||
        isWall(cx - ny * R, cy + nx * R) ||
        isWall(cx + ny * R, cy - nx * R) ||
        (typeof _isGateBlocked === 'function' && _isGateBlocked(cx, cy))) break;
    safeX = cx; safeY = cy;
  }
  player.x = safeX; player.y = safeY;
}

// PvP: return targeted/nearest other player as {id, op}, or null
function _pvpPlayerTarget() {
  // Без ПК — только враги по войне кланов.
  if (!pvpMode && !clanWarEnemies.size) return null;
  if (targetIsPlayer && targetId) {
    const op = otherPlayers.get(targetId);
    if (op && (op.hp || 0) > 0 && op.x != null && (pvpMode || isWarEnemy(op))) return { id: targetId, op };
  }
  let best = null, bestId = null, bestD2 = Infinity;
  otherPlayers.forEach((op, id) => {
    if ((op.hp || 0) <= 0 || op.x == null) return;
    if (!pvpMode && !isWarEnemy(op)) return;
    const dx = op.x - player.x, dy = op.y - player.y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) { bestD2 = d2; best = op; bestId = id; }
  });
  return best ? { id: bestId, op: best } : null;
}

// PvP: skill damage AOE hitting all nearby other players
function _pvpSkillAOE(r, mult, key) {
  if (!pvpMode && !clanWarEnemies.size) return;
  otherPlayers.forEach((op, id) => {
    if ((op.hp || 0) <= 0 || op.x == null) return;
    if (!pvpMode && !isWarEnemy(op)) return;
    if (dist(op.x, op.y, player.x, player.y) < r) netPvpSkillAttack(id, mult, key);
  });
}

// PvP: slow all nearby other players
function _pvpSkillSlow(r, duration) {
  if (!pvpMode && !clanWarEnemies.size) return;
  otherPlayers.forEach((op, id) => {
    if ((op.hp || 0) <= 0 || op.x == null) return;
    if (!pvpMode && !isWarEnemy(op)) return;
    if (dist(op.x, op.y, player.x, player.y) < r) {
      op.slowTimer = duration;
      netPvpSkillCC(id, 'slow', duration);
    }
  });
}

function useSkill(idx) {
  if (!player || state !== 'playing') return;
  if ((player.stunTimer || 0) > 0) return;
  // Frozen on the death-battle start line — no getting a buff or a dash off
  // before the countdown ends (the server refuses these too).
  if (typeof _dbFrozen === 'function' && _dbFrozen()) return;
  const skills = SKILL_DEF[player.type];
  if (!skills || !skills[idx]) return;
  // Активный вариант слота — продвинутый, если он включён. Раньше здесь был
  // всегда обычный навык, и перезарядка продвинутого (cd в ADV_SKILL_DEF:
  // «Бабочки» 16 с, «Пульс» 60 с ...) на клиенте не применялась вовсе.
  const sk = (typeof _activeSkillDef === 'function' && _activeSkillDef(player.type, idx)) || skills[idx];
  if (_skillLvl(sk.key) <= 0) {
    dmgNum(player.x, player.y - 38, '🔒 Навык не изучен', '#f17e8b');
    return;
  }
  if ((player.skillCooldowns[sk.key] || 0) > 0) return;

  // From here this press will definitely do something — clear any earlier
  // pending skill-chase (a different press, still approaching its own
  // target) before this one decides whether it needs its own.
  player._skillChase = null;

  // Single-target skills that hit whatever's targeted (the locked/tapped
  // target, or nearest as a fallback — see _lockedEnemy) rather than
  // something centred on the caster: if that target is out of the skill's
  // real cast range, don't fire it (and don't spend the cooldown/animation
  // below) — arm an approach instead, same idea as the existing basic-
  // attack chase (js/game.js's `_chaseArmed`/`player._chasing`). The
  // movement loop there re-runs this exact useSkill(idx) once close enough.
  if (!_pvpPlayerTarget() && _isRangedSingleTargetSkill(player.type, sk.key, _advActive(sk.key))) {
    const _rangeTgt = _lockedEnemy() || nearestEnemy();
    if (_rangeTgt) {
      const _castRange = (player.charDef.atkRange || 60) + SKILL_RANGE_SLACK + (_rangeTgt.size || 0);
      if (dist(_rangeTgt.x, _rangeTgt.y, player.x, player.y) > _castRange) {
        player._skillChase = { idx, targetId: _rangeTgt.id };
        return;
      }
    }
  }

  player.skillCooldowns[sk.key] = sk.cd * (1 - (player.cdrPct || 0));
  skillFlash = { key: sk.key, timer: 0.4 };
  player.atkAnimTimer = SKILL_CAST_TIME; player.castDuration = SKILL_CAST_TIME; player.animFrame = 0; player.animTimer = 0;
  if (typeof camShake === 'function') camShake(sk.key === 'W' ? 3.5 : 2, 0.16);
  // Своя анимация на каждый навык (castAnimKey, js/sprites.js); тем, кто
  // рядом, — та же, через сервер.
  player._skillAnim = 'skill' + sk.key.toLowerCase();
  if (typeof netCastAnim === 'function') netCastAnim(sk.key);

  _dispatchSkillEffect(player.type, sk);
  if (typeof skillFx === 'function') skillFx(player.type, sk.key, _advActive(sk.key), player);
}

// ── пятый слот: заимствованная способность ──────────────────────────────
// Свой заголовок — свой кулдаун-ключ (FOREIGN_SKILL_KEY, а не sk.key своей
// реальной пары), свой уровень/наличие (player.foreignSkill, а не player.
// skillLevels/skillCooldowns[sk.key]) — но тот же _dispatchSkillEffect в
// конце: с подставленным заимствованным классом способность делает РОВНО
// то же, что делала бы у игрока этого класса, а не число из своей таблицы
// под чужим именем. _foreignCastCtx — единственное, что при этом видят
// _skillLvl/_advActive/_skillMult внутри диспетчера, и он снимается сразу
// после синхронного вызова, до того как управление вернётся куда-либо ещё.
function useForeignSkill() { _useExtraSkill(FOREIGN_SKILL_KEY); }
// Шестой слот — навык надетого эпического/легендарного скина. Тот же путь,
// что у руны, только данные из player.skinSkill и свой кулдаун-ключ.
// Шестой слот — навык надетого эпического/легендарного скина. Свой навык
// у каждого скина (SKIN_SKILL_DEF, shared/definitions.js), исполняет его
// _castSkinSkill ниже, а не диспетчер классов.
function useSkinSkill() { _useSkinSkill(); }
function _extraSkillData(slot) {
  if (!player) return null;
  return slot === SKIN_SKILL_KEY ? player.skinSkill : player.foreignSkill;
}
// Показ навыка скина: то же, что кнопкам/карточкам нужно от записи SKILL_DEF.
function skinSkillUiDef(ss) {
  const d = ss && typeof skinSkillDefOf === 'function' ? skinSkillDefOf(ss.key) : null;
  if (!d) return null;
  return { key: SKIN_SKILL_KEY, name: d.name, icon: d.icon, img: skinSkillImg(ss.key), cd: d.cd, desc: skinSkillDesc(d), auto: d.auto !== false, color: d.color };
}

// Цель для удара/рывка навыка скина: игрок в ПК (если есть) или моб.
function _skinTarget() {
  const pv = _pvpPlayerTarget();
  if (pv) return { pvp: true, id: pv.id, x: pv.op.x, y: pv.op.y, ent: pv.op, size: 0 };
  const e = _lockedEnemy() || nearestEnemy();
  return e ? { pvp: false, id: e.id, x: e.x, y: e.y, ent: e, size: e.size || 0 } : null;
}
function _useSkinSkill() {
  if (!player || state !== 'playing') return;
  if ((player.stunTimer || 0) > 0) return;
  if (typeof _dbFrozen === 'function' && _dbFrozen()) return;
  const ss = player.skinSkill;
  const d = ss && typeof skinSkillDefOf === 'function' ? skinSkillDefOf(ss.key) : null;
  if (!d) return;
  if ((ss.level || 0) <= 0) return;
  if ((player.skillCooldowns[SKIN_SKILL_KEY] || 0) > 0) return;
  player._skillChase = null;

  // Удар по цели — сначала подойти на дальность (как у дальних навыков класса).
  if (d.strike) {
    const tg = _skinTarget();
    if (!tg) { dmgNum(player.x, player.y - 38, 'Нет цели', '#aaa'); return; }
    const range = Math.max(d.strike.range, (player.charDef.atkRange || 60) + SKILL_RANGE_SLACK) + tg.size;
    if (!tg.pvp && dist(tg.x, tg.y, player.x, player.y) > range) {
      player._skillChase = { foreign: true, slot: SKIN_SKILL_KEY, targetId: tg.id };
      return;
    }
  }

  player.skillCooldowns[SKIN_SKILL_KEY] = d.cd * (1 - (player.cdrPct || 0));
  skillFlash = { key: SKIN_SKILL_KEY, timer: 0.4 };
  player.atkAnimTimer = SKILL_CAST_TIME; player.castDuration = SKILL_CAST_TIME; player.animFrame = 0; player.animTimer = 0;
  player._skillAnim = null;
  _castSkinSkill(d, ss.level || 0);
}

// Исполнение навыка скина. Урон считает сервер по клавише SKIN_SKILL_KEY
// (класс 'skin' + id скина в общих таблицах); здесь — кого задело, контроль
// и картинка. Множитель локально — только для цифр предсказания.
function _castSkinSkill(d, lvl) {
  const K = SKIN_SKILL_KEY;
  const col = d.color || '#ffb347';
  const mult = Math.max(1, skillDamageMult(SKIN_SKILL_CLS, player.skinSkill.key, false, lvl, player.skillPct || 0) || 1);
  const hitIds = new Set();
  const hitMob = e => {
    if (!e || hitIds.has(e.id) || (e.hp || 0) <= 0) return;
    hitIds.add(e.id);
    netSkillAttack(e.id, mult, K);
    e.hurtTimer = 0.3;
  };
  const mobsIn = (x, y, r) => serverEnemies.filter(e => (e.hp || 0) > 0
    && dist(e.x, e.y, x, y) < r + (e.size || 0) && hasLOS(player.x, player.y, e.x, e.y));
  const pvpIn = (x, y, r) => {
    const out = [];
    if (!pvpMode && !clanWarEnemies.size) return out;
    otherPlayers.forEach((op, id) => {
      if ((op.hp || 0) <= 0 || op.x == null) return;
      if (!pvpMode && !isWarEnemy(op)) return;
      if (dist(op.x, op.y, x, y) < r) out.push(id);
    });
    return out;
  };
  const hitPvp = ids => ids.forEach(id => netPvpSkillAttack(id, mult, K));

  if (d.aoe) {
    spawnAOE(player.x, player.y, d.aoe.r, 'pulse', col);
    netSpawnAoe(player.x, player.y, d.aoe.r, 'pulse', col);
    mobsIn(player.x, player.y, d.aoe.r).forEach(hitMob);
    hitPvp(pvpIn(player.x, player.y, d.aoe.r));
  }
  if (d.cone) {
    const dir = nearestEnemyDir();
    const len = Math.hypot(dir.dx, dir.dy) || 1, nx = dir.dx / len, ny = dir.dy / len;
    faceTowards(player.x + nx * 50, player.y + ny * 50);
    const cx = player.x + nx * d.cone.r * 0.5, cy = player.y + ny * d.cone.r * 0.5;
    spawnAOE(cx, cy, d.cone.r * 0.5, 'pulse', col);
    netSpawnAoe(cx, cy, d.cone.r * 0.5, 'pulse', col);
    serverEnemies.forEach(e => {
      if ((e.hp || 0) <= 0) return;
      const ex = e.x - player.x, ey = e.y - player.y, dd = Math.hypot(ex, ey);
      if (dd > d.cone.r + (e.size || 0) || dd < 1) return;
      if ((ex / dd) * nx + (ey / dd) * ny > 0.3 && hasLOS(player.x, player.y, e.x, e.y)) hitMob(e);
    });
    hitPvp(pvpIn(player.x, player.y, d.cone.r).filter(id => {
      const op = otherPlayers.get(id); const ex = op.x - player.x, ey = op.y - player.y, dd = Math.hypot(ex, ey) || 1;
      return (ex / dd) * nx + (ey / dd) * ny > 0.3;
    }));
  }
  if (d.strike || d.dash) {
    const tg = _skinTarget();
    if (d.dash) {
      let dx, dy;
      if (tg) { dx = tg.x - player.x; dy = tg.y - player.y; }
      else if (joy.dx || joy.dy) { dx = joy.dx; dy = joy.dy; }
      else { const fv = _facingVec(); dx = fv.dx; dy = fv.dy; }
      const l = Math.hypot(dx, dy) || 1;
      const go = tg ? Math.min(d.dash.dist, Math.max(0, l - 30)) : d.dash.dist;
      spawnBurst(player.x, player.y, col, 8);
      _dashTo(player.x + (dx / l) * go, player.y + (dy / l) * go);
    }
    if (tg) {
      faceTowards(tg.x, tg.y);
      const splash = (d.strike && d.strike.splash) || (d.dash && d.dash.r) || 0;
      if (tg.pvp) netPvpSkillAttack(tg.id, mult, K);
      else hitMob(tg.ent);
      spawnAOE(tg.x, tg.y, splash || 40, splash ? 'pulse' : undefined, col);
      if (splash) {
        netSpawnAoe(tg.x, tg.y, splash, 'pulse', col);
        mobsIn(tg.x, tg.y, splash).forEach(hitMob);
        hitPvp(pvpIn(tg.x, tg.y, splash).filter(id => id !== tg.id));
      }
    }
  }
  // Контроль — только по мобам, по которым навык попал.
  const ids = [...hitIds];
  if (ids.length) {
    if (d.stun) ids.forEach(id => { const e = serverEnemiesMap.get(id); if (e) e.stunTimer = d.stun; netSkillStun(id, d.stun); });
    if (d.slow) { ids.forEach(id => { const e = serverEnemiesMap.get(id); if (e) e.slowTimer = d.slow; }); netSkillSlow(ids, d.slow); }
    if (d.defDown && typeof netSkillDefDown === 'function') ids.forEach(id => netSkillDefDown(id, d.defDown));
  }
  if (d.buff) {
    netSkillBuff(K);
    if (skillBonusTypeOf(SKIN_SKILL_CLS, player.skinSkill.key) === 'buff') netSkillAtkBuff(K);
    spawnBurst(player.x, player.y, col, 10);
  }
  if (d.haste) netSkillHaste(K);
  if (d.heal) { netSkillHeal(K); spawnBurst(player.x, player.y, '#6fdc8c', 10); }
  dmgNum(player.x, player.y - 42, '✦ ' + d.name, col);
}

function _useExtraSkill(slot) {
  if (!player || state !== 'playing') return;
  if ((player.stunTimer || 0) > 0) return;
  if (typeof _dbFrozen === 'function' && _dbFrozen()) return;
  const fs = _extraSkillData(slot);
  if (!fs || !fs.cls || !fs.key) return;
  const sk = (SKILL_DEF[fs.cls] || []).find(s => s.key === fs.key);
  if (!sk) return;
  if ((fs.level || 0) <= 0) {
    dmgNum(player.x, player.y - 38, '🔒 Навык не изучен', '#f17e8b');
    return;
  }
  if ((player.skillCooldowns[slot] || 0) > 0) return;

  player._skillChase = null;

  // The fifth slot never has an advanced variant — `false` rather than
  // _advActive(sk.key), which would read the player's OWN real slot's adv
  // flags for the same bare letter.
  if (!_pvpPlayerTarget() && _isRangedSingleTargetSkill(fs.cls, sk.key, false)) {
    const _rangeTgt = _lockedEnemy() || nearestEnemy();
    if (_rangeTgt) {
      const _castRange = (player.charDef.atkRange || 60) + SKILL_RANGE_SLACK + (_rangeTgt.size || 0);
      if (dist(_rangeTgt.x, _rangeTgt.y, player.x, player.y) > _castRange) {
        player._skillChase = { foreign: true, slot, targetId: _rangeTgt.id };
        return;
      }
    }
  }

  player.skillCooldowns[slot] = sk.cd * (1 - (player.cdrPct || 0));
  skillFlash = { key: slot, timer: 0.4 };
  player.atkAnimTimer = SKILL_CAST_TIME; player.castDuration = SKILL_CAST_TIME; player.animFrame = 0; player.animTimer = 0;
  // Чужой навык — анимации под него у класса нет, играет обычный замах.
  player._skillAnim = null;

  _foreignCastCtx = { cls: fs.cls, key: sk.key, slot, level: fs.level || 0 };
  try {
    _dispatchSkillEffect(fs.cls, sk);
  } finally {
    _foreignCastCtx = null;
  }
}

// ── таймеры здесь только для панели ───────────────────────────────────
// Ниже у каждого бафа остаётся свой таймер: он рисует иконку и её обратный
// отсчёт. На БОЙ он больше не влияет — множители применяет сервер, в окне,
// которое открывает netSkillBuff (Room._atkOf/_defOf/_critChanceOf).
//
// Так было не всегда, и это была вся суть жалоб: recompute() пересобирала
// player.atk и player.def, панель показывала «574 защиты», а урон считал
// сервер по своим 319 — и моб бил ровно как раньше.
//
// `cls` — тот класс, чья механика должна сработать: player.type для
// useSkill() выше, заимствованный класс для useForeignSkill(). Внутри этой
// функции нет ни одной ссылки на player.type — только на cls и на sk.key —
// именно поэтому один и тот же диспетчер годится для обоих вызовов.
// ── прибавка к атаке за уровни баф-навыка ──────────────────────────────
// +2% атаки за уровень, пока баф действует (skillBuffAtkOf, shared/
// definitions.js). Бой считает сервер по своему окну (netSkillAtkBuff); эта
// карта — только для цифры атаки в панели, ключ — слот перезарядки.
const _lvlAtkBuffs = {};
function _lvlAtkMult() {
  const now = Date.now();
  let m = 1;
  for (const k in _lvlAtkBuffs) {
    if (_lvlAtkBuffs[k].until > now) m *= 1 + _lvlAtkBuffs[k].pct;
  }
  return m;
}
function _startLvlAtkBuff(cls, key) {
  const b = typeof skillBuffAtkOf === 'function' ? skillBuffAtkOf(cls, key, _advActive(key), _skillLvl(key)) : null;
  if (!b) return;
  _lvlAtkBuffs[_cooldownKeyFor(key)] = { until: Date.now() + b.sec * 1000, pct: b.pct };
  if (typeof netSkillAtkBuff === 'function') netSkillAtkBuff(_cooldownKeyFor(key));
  if (typeof recompute === 'function') recompute();
}
// Кончилась — пересчитать атаку в панели.
if (typeof setInterval === 'function') {
  setInterval(() => {
    const now = Date.now();
    let changed = false;
    for (const k in _lvlAtkBuffs) if (_lvlAtkBuffs[k].until <= now) { delete _lvlAtkBuffs[k]; changed = true; }
    if (changed && typeof recompute === 'function' && player) recompute();
  }, 500);
}

function _dispatchSkillEffect(cls, sk) {
  _startLvlAtkBuff(cls, sk.key);
  if (cls === 'deathknight') {
    if (sk.key === 'Q') {
      // Таймер здесь остаётся только для иконки на панели навыков: лечит
      // окно на СЕРВЕРЕ, и открывает его netSkillHeal, а не эта строка.
      if (_advActive('Q')) { // Истощение — 15% lifesteal + 20% ATK, 10s (+1s per level)
        vampirismTimer = 10 + _skillBuffSec('Q');
        advDkQAtkTimer = 10 + _skillBuffSec('Q');
      if (typeof netSkillBuff === 'function') netSkillBuff('Q');
        recompute();
        if (typeof netSkillHeal === 'function') netSkillHeal('Q');
        dmgNum(player.x, player.y - 40, '🩸 Истощение!', '#f5c542');
        spawnBurst(player.x, player.y, '#f5c542', 12);
      } else { // Вампиризм — 10% lifesteal for 10s (+1s per level)
        vampirismTimer = 10 + _skillBuffSec('Q');
        if (typeof netSkillHeal === 'function') netSkillHeal('Q');
        dmgNum(player.x, player.y - 40, '🩸 Вампиризм!', '#a5f');
        spawnBurst(player.x, player.y, '#a5f', 10);
      }
    } else if (sk.key === 'W') {
      if (_advActive('W')) { // Жадность — +5% crit damage, 20 min (+1s per level)
        critDmgBuffTimer = 1200 + _skillBuffSec('W');
      if (typeof netSkillBuff === 'function') netSkillBuff('W');
        recompute();
        dmgNum(player.x, player.y - 40, '💰 Жадность!', '#f5c542');
        spawnBurst(player.x, player.y, '#f5c542', 10);
      } else { // Смерч клинков — AOE 110
        spawnAOE(player.x, player.y, 110, 'fissure', '#9c2a3a', '#5a3a7a');
        _skillAOEMult(110, _skillMult('W'), 'W'); netSpawnAoe(player.x, player.y, 110, 'fissure', '#9c2a3a', '#5a3a7a');
        _pvpSkillAOE(110, _skillMult('W'), 'W');
      }
    } else if (sk.key === 'E') {
      if (_advActive('E')) { // Безумие — +25% ATK + basic attacks splash AOE, 5s (+1s per level)
        madnessTimer = 5 + _skillBuffSec('E');
      if (typeof netSkillBuff === 'function') netSkillBuff('E');
        recompute();
        dmgNum(player.x, player.y - 40, '💢 Безумие!', '#f5c542');
        spawnBurst(player.x, player.y, '#f5c542', 12);
      } else { // Гнев мертвеца — +20% ATK 5s (+1s per level)
        battleCryTimer = 5 + _skillBuffSec('E');
      if (typeof netSkillBuff === 'function') netSkillBuff('E');
        recompute(); // applies the buff off the timer above and pushes the new stats to the server
        dmgNum(player.x, player.y - 40, '⚔ +20% ATK!', '#a5f');
        spawnBurst(player.x, player.y, '#a5f', 10);
      }
    } else if (sk.key === 'R') { // Рывок тьмы / Охота — dash 280px toward target/enemy, ×1.5 on arrival;
      // advanced additionally strips 20% of the (PvE) target's defense for 10s.
      const _advR = _advActive('R');
      const _pvpR = _pvpPlayerTarget();
      let _rdx, _rdy, _chargeTarget = null, _chargePvpTarget = null;
      if (_pvpR) {
        _rdx = _pvpR.op.x - player.x; _rdy = _pvpR.op.y - player.y;
        _chargePvpTarget = _pvpR;
      } else {
        _chargeTarget = _lockedEnemy() || nearestEnemy();
        if (_chargeTarget) { _rdx = _chargeTarget.x - player.x; _rdy = _chargeTarget.y - player.y; }
        else if (joy.dx || joy.dy) { _rdx = joy.dx; _rdy = joy.dy; }
        else { const fv = _facingVec(); _rdx = fv.dx; _rdy = fv.dy; }
      }
      const len = Math.hypot(_rdx, _rdy) || 1;
      _dashTo(player.x + (_rdx / len) * 280, player.y + (_rdy / len) * 280);
      if (_chargePvpTarget) {
        netPvpSkillAttack(_chargePvpTarget.id, _skillMult('R'), 'R');
        faceTowards(_chargePvpTarget.op.x, _chargePvpTarget.op.y);
        spawnAOE(_chargePvpTarget.op.x, _chargePvpTarget.op.y, 40);
      } else if (_chargeTarget) {
        netSkillAttack(_chargeTarget.id, _skillMult('R'), 'R');
        if (_advR && typeof netSkillDefDown === 'function') netSkillDefDown(_chargeTarget.id, 10);
        faceTowards(_chargeTarget.x, _chargeTarget.y);
        spawnAOE(_chargeTarget.x, _chargeTarget.y, 40);
      }
      if (_advR) dmgNum(player.x, player.y - 40, '🏹 Охота!', '#f5c542');
      spawnBurst(player.x, player.y, _advR ? '#f5c542' : '#a5f', 8);
    }
  } else if (cls === 'ranger') {
    if (sk.key === 'Q') {
      if (_advActive('Q')) { // Град стрел — AOE ×3, radius 220
        spawnAOE(player.x, player.y, 220, 'pulse', '#8fbf5a');
        _skillAOEMult(220, _skillMult('Q'), 'Q'); netSpawnAoe(player.x, player.y, 220, 'pulse', '#8fbf5a');
        _pvpSkillAOE(220, _skillMult('Q'), 'Q');
        dmgNum(player.x, player.y - 40, '🏹 Град стрел!', '#f5c542');
      } else { // Multi-Shot — 3 arrows fan
        const dir = nearestEnemyDir();
        const base = Math.atan2(dir.dy, dir.dx);
        const dmgMult = _skillDmgMult('Q');
        const _pvpKeyQ = _cooldownKeyFor('Q');
        [-0.35, 0, 0.35].forEach(off => {
          const ang = base + off;
          const p = { x: player.x, y: player.y, vx: Math.cos(ang)*380, vy: Math.sin(ang)*380,
            color: '#8fbf5a', dmg: player.atk * dmgMult, pvpMult: dmgMult, pvpKey: _pvpKeyQ, life: 1.5, size: 5, isPlayer: true, projType: 'arrow', angle: ang };
          projs.push(p);
          netSpawnProj({ x: p.x, y: p.y, vx: p.vx, vy: p.vy, color: '#8fbf5a', size: 5, projType: 'arrow', angle: ang, life: 1.5 });
        });
        _skillDirMult(dir.dx, dir.dy, 220, 0.1, dmgMult, 'Q');
      }
    } else if (sk.key === 'W') {
      if (_advActive('W')) { // Остриё — ×3 damage + 2s stun on nearest/PvP target
        const stunDur = 2 + _skillBuffSec('W');
        const pvpTgt = _pvpPlayerTarget();
        if (pvpTgt) {
          spawnAOE(pvpTgt.op.x, pvpTgt.op.y, 40);
          netPvpSkillAttack(pvpTgt.id, _skillMult('W'), 'W');
          pvpTgt.op.stunTimer = stunDur;
          netPvpSkillCC(pvpTgt.id, 'stun', stunDur);
          faceTowards(pvpTgt.op.x, pvpTgt.op.y);
        } else {
          const tgt = _lockedEnemy() || nearestEnemy();
          if (tgt) {
            spawnAOE(tgt.x, tgt.y, 40);
            netSkillAttack(tgt.id, _skillMult('W'), 'W');
            tgt.stunTimer = stunDur;
            netSkillStun(tgt.id, stunDur);
            faceTowards(tgt.x, tgt.y);
          }
        }
        spawnBurst(player.x, player.y, '#f5c542', 8);
        dmgNum(player.x, player.y - 40, '🎯 Остриё!', '#f5c542');
      } else { // Combo Arrow — 3 arrows toward target
        const dir = nearestEnemyDir();
        const ang = Math.atan2(dir.dy, dir.dx);
        const dmgMult = _skillDmgMult('W');
        // Resolved now, not in the timeout: _foreignCastCtx only lives for the
        // synchronous cast, and the arrows below fire after it is cleared.
        const _pvpKeyW = _cooldownKeyFor('W');
        [0, 80, 160].forEach(delayMs => {
          setTimeout(() => {
            if (!player) return;
            projs.push({ x: player.x, y: player.y, vx: Math.cos(ang)*400, vy: Math.sin(ang)*400,
              color: '#a8d47a', dmg: player.atk * dmgMult, pvpMult: dmgMult, pvpKey: _pvpKeyW, life: 1.5, size: 5, isPlayer: true, projType: 'arrow', angle: ang });
            netSpawnProj({ x: player.x, y: player.y, vx: Math.cos(ang)*400, vy: Math.sin(ang)*400,
              color: '#a8d47a', size: 5, projType: 'arrow', angle: ang, life: 1.5 });
          }, delayMs);
        });
        _skillDirMult(dir.dx, dir.dy, 240, 0.5, dmgMult, 'W');
      }
    } else if (sk.key === 'E') {
      if (_advActive('E')) { // Баф Крит — +5% crit chance, 20 min (+1s per level)
        critChanceBuffTimer = 1200 + _skillBuffSec('E');
      if (typeof netSkillBuff === 'function') netSkillBuff('E');
        recompute();
        dmgNum(player.x, player.y - 40, '🎯 Баф Крит!', '#f5c542');
        spawnBurst(player.x, player.y, '#f5c542', 10);
      } else { // Jump — dash 160px (+1s per level)
        dodgeTimer = 0.6 + _skillBuffSec('E');
        const fv = (joy.dx || joy.dy) ? { dx: joy.dx, dy: joy.dy } : _facingVec();
        const len = Math.hypot(fv.dx, fv.dy) || 1;
        _dashTo(player.x + (fv.dx / len) * 160, player.y + (fv.dy / len) * 160);
        spawnBurst(player.x, player.y, '#7e7', 6);
      }
    } else if (sk.key === 'R') { // Скорость атаки / Ускорение — ×1.5 or (advanced) ×2 attack speed
      // for 5s (+1s per level); recompute() itself picks the multiplier off
      // _advActive('R'), so this cast is identical either way.
      atkSpeedTimer = 5 + _skillBuffSec('R');
      recompute();
      // Порог между принятыми ударами сервер считает от скорости атаки, а про
      // этот баф он узнаёт только отсюда — см. Room._attackMinGapMs.
      if (typeof netSkillHaste === 'function') netSkillHaste('R');
      const _advR2 = _advActive('R');
      dmgNum(player.x, player.y - 40, _advR2 ? '⚡ Ускорение!' : '⚡ Скорость!', _advR2 ? '#f5c542' : '#ffd98a');
      spawnBurst(player.x, player.y, _advR2 ? '#f5c542' : '#ffd98a', 8);
    }
  } else if (cls === 'mage') {
    if (sk.key === 'Q') {
      const _advQ = _advActive('Q');
      const dir = nearestEnemyDir();
      const ang = Math.atan2(dir.dy, dir.dx);
      const dmgMult = _skillMult('Q'); // Урон молнии ×3 / Ледяной шар ×2
      projs.push({ x: player.x, y: player.y, vx: Math.cos(ang)*340, vy: Math.sin(ang)*340,
        color: _advQ ? '#f5c542' : '#f60', dmg: player.atk * dmgMult, pvpMult: dmgMult, pvpKey: _cooldownKeyFor('Q'), life: 2, size: 11, isPlayer: true, projType: 'ball', angle: ang });
      _skillDirMult(dir.dx, dir.dy, 160, 0.5, dmgMult, 'Q');
      netSpawnProj({ x: player.x, y: player.y, vx: Math.cos(ang)*340, vy: Math.sin(ang)*340, color: _advQ ? '#f5c542' : '#f60', size: 11, projType: 'ball', angle: ang, life: 2 });
      if (_advQ) { // + 3s stun (+1s per level) on the same target the shot is aimed at
        const stunDur = 3 + _skillBuffSec('Q');
        const pvpTgt = _pvpPlayerTarget();
        if (pvpTgt) {
          pvpTgt.op.stunTimer = stunDur;
          netPvpSkillCC(pvpTgt.id, 'stun', stunDur);
        } else {
          const tgt = _lockedEnemy() || nearestEnemy();
          if (tgt) { tgt.stunTimer = stunDur; netSkillStun(tgt.id, stunDur); }
        }
        dmgNum(player.x, player.y - 40, '⚡ Урон молнии!', '#f5c542');
      }
    } else if (sk.key === 'W') {
      const _advW = _advActive('W');
      const r = _advW ? 220 : 130;
      const dmgMult = _skillMult('W'); // Разряд ×3 / Ледяная нова ×1
      spawnAOE(player.x, player.y, r, 'frost', '#66ccff');
      _skillAOEMult(r, dmgMult, 'W'); netSpawnAoe(player.x, player.y, r, 'frost', '#66ccff');
      const slowIds = [];
      serverEnemies.forEach(e => {
        if ((e.hp || 0) <= 0) return;
        if (dist(e.x, e.y, player.x, player.y) < r) { e.slowTimer = 3; slowIds.push(e.id); }
      });
      if (slowIds.length) netSkillSlow(slowIds, 3);
      _pvpSkillAOE(r, dmgMult, 'W');
      _pvpSkillSlow(r, 3);
      dmgNum(player.x, player.y - 40, _advW ? '⚡ Разряд!' : '❄ Заморозка!', _advW ? '#f5c542' : '#ffe0a8');
      spawnBurst(player.x, player.y, _advW ? '#f5c542' : '#ffe0a8', 12);
    } else if (sk.key === 'E') {
      if (_advActive('E')) { // Вспышка — AOE ×2 damage, radius 220 + the same +80% DEF 3s (+1s per level)
        spawnAOE(player.x, player.y, 220, 'flash', '#c9a3ff');
        _skillAOEMult(220, _skillMult('E'), 'E'); netSpawnAoe(player.x, player.y, 220, 'flash', '#c9a3ff');
        _pvpSkillAOE(220, _skillMult('E'), 'E');
        barrierTimer = _cappedBuffSec('E', 3 + _skillBuffSec('E'));
      if (typeof netSkillBuff === 'function') netSkillBuff('E');
        recompute();
        dmgNum(player.x, player.y - 40, '✨ Вспышка!', '#f5c542');
        spawnBurst(player.x, player.y, '#f5c542', 14);
      } else { // Barrier — +50% DEF for 3s (+1s per level)
        barrierTimer = _cappedBuffSec('E', 3 + _skillBuffSec('E'));
      if (typeof netSkillBuff === 'function') netSkillBuff('E');
        recompute();
        dmgNum(player.x, player.y - 40, '🔮 Барьер!', '#e8e');
        spawnBurst(player.x, player.y, '#e8e', 8);
      }
    } else if (sk.key === 'R') { // Teleport / Перенесение — dash, base 360px (+20px per level);
      // advanced additionally restores 20% HP on arrival.
      const _advR3 = _advActive('R');
      const fv = (joy.dx || joy.dy) ? { dx: joy.dx, dy: joy.dy } : _facingVec();
      const len = Math.hypot(fv.dx, fv.dy) || 1;
      const range = (180 + _skillMobRange('R')) * 2;
      const tx = player.x + (fv.dx / len) * range;
      const ty = player.y + (fv.dy / len) * range;
      spawnBurst(player.x, player.y, '#f4f', 6);
      _dashTo(tx, ty); // steps toward tx/ty, stopping at walls or locked gates
      spawnBurst(player.x, player.y, _advR3 ? '#f5c542' : '#f4f', 6);
      // Лечение начисляет сервер и присылает 'skillHeal' с суммой — здесь
      // остаётся только подпись, чтобы название навыка появилось сразу, а не
      // через круг до сервера и обратно.
      if (_advR3) {
        if (typeof netSkillHeal === 'function') netSkillHeal('R');
        dmgNum(player.x, player.y - 50, 'Перенесение!', '#f5c542');
      }
    }
  } else if (cls === 'warlock') {
    // Навыки исцеления Целителя ещё и бьют по площади вокруг него.
    // [обычный, продвинутый] радиус; множитель — SKILL_DMG_MULT.warlock.
    const WARLOCK_HEAL_AOE_R = { Q: [150, 200], R: [180, 220] };
    const _healAoe = (key, color) => {
      const r = WARLOCK_HEAL_AOE_R[key][_advActive(key) ? 1 : 0];
      spawnAOE(player.x, player.y, r, 'shockwave', color);
      _skillAOEMult(r, _skillMult(key), key);
      netSpawnAoe(player.x, player.y, r, 'shockwave', color);
      _pvpSkillAOE(r, _skillMult(key), key);
    };
    if (sk.key === 'Q') {
      _healAoe('Q', _advActive('Q') ? '#f5c542' : '#a855e0');
      if (_advActive('Q')) { // Бабочки — summon for 10s, healing 2% maxHP/sec; level adds only AoE damage
        // Таймер — для иконки. Тики лечения идут с сервера (_regenTick), где
        // им и место: раньше их отсчитывал кадр, и сервер о них не знал.
        butterfliesTimer = BUTTERFLIES_SEC;
        butterfliesDefTimer = BUTTERFLIES_DEF_SEC;
        recompute();
        // Перезарядка — ровно 16 с, без сокращения уровнем и «Ясным разумом»,
        // как на сервере (SKILL_CD_FIXED_ADV_SEC).
        player.skillCooldowns[_cooldownKeyFor('Q')] = SKILL_CD_FIXED_ADV_SEC.warlock.Q;
        _butterfliesTickAcc = 0;
        if (typeof netSkillHeal === 'function') netSkillHeal('Q');
        dmgNum(player.x, player.y - 40, '🦋 Бабочки!', '#f5c542');
        spawnBurst(player.x, player.y, '#f5c542', 14);
      } else { // Тёмное исцеление — +20% maxHP (+1% per level)
        if (typeof netSkillHeal === 'function') netSkillHeal('Q');
        spawnBurst(player.x, player.y, '#a855e0', 8);
      }
    } else if (sk.key === 'W') { // Оковы тьмы / Колючие оковы — stun nearest/PvP target 3s
      // (+1s per level); advanced also deals ×3 damage (base PvE stun deals
      // none today — only its PvP branch already did, at ×1).
      const _advW3 = _advActive('W');
      const stunDur = 3 + _skillBuffSec('W');
      const dmgMult3 = _skillMult('W');
      const pvpTgt = _pvpPlayerTarget();
      if (pvpTgt) {
        spawnAOE(pvpTgt.op.x, pvpTgt.op.y, 40);
        netPvpSkillAttack(pvpTgt.id, dmgMult3, 'W');
        pvpTgt.op.stunTimer = stunDur;
        netPvpSkillCC(pvpTgt.id, 'stun', stunDur);
        faceTowards(pvpTgt.op.x, pvpTgt.op.y);
      } else {
        const tgt = _lockedEnemy() || nearestEnemy();
        if (tgt) {
          spawnAOE(tgt.x, tgt.y, 40);
          if (_advW3) netSkillAttack(tgt.id, dmgMult3, 'W');
          tgt.stunTimer = stunDur;
          netSkillStun(tgt.id, stunDur);
          faceTowards(tgt.x, tgt.y);
        }
      }
      spawnBurst(player.x, player.y, _advW3 ? '#f5c542' : '#a855e0', 8);
      dmgNum(player.x, player.y - 40, _advW3 ? '⛓ Колючие оковы!' : '⛓ Оковы тьмы!', _advW3 ? '#f5c542' : '#a855e0');
    } else if (sk.key === 'E') { // Тёмный щит / Жажда — +50% DEF self + party 4s (+1s per
      // level); advanced additionally grants ×2 attack speed for the same duration.
      const _advE3 = _advActive('E');
      faithShieldTimer = _cappedBuffSec('E', 4 + _skillBuffSec('E'));
      if (typeof netSkillBuff === 'function') netSkillBuff('E');
      if (_advE3) atkSpeedTimer = _cappedBuffSec('E', 4 + _skillBuffSec('E'));
      recompute();
      // См. комментарий у «Ускорения» лучника выше.
      if (_advE3 && typeof netSkillHaste === 'function') netSkillHaste('E');
      if (typeof netFaithShield === 'function') netFaithShield(faithShieldTimer);
      dmgNum(player.x, player.y - 40, _advE3 ? '⚡ Жажда!' : '🛡 Тёмный щит!', _advE3 ? '#f5c542' : '#a855e0');
      spawnBurst(player.x, player.y, _advE3 ? '#f5c542' : '#a855e0', 10);
    } else if (sk.key === 'R') { // Тёмная молитва / Исцеление — heals self + party for 10%
      // (or, advanced, 20%) of maxHP (+1% per level).
      // Один вызов на всё: сервер лечит и заклинателя, и группу, одной и той
      // же суммой. Прежний обработчик 'healParty' лечил ТОЛЬКО чужих и требовал
      // группу — одиночный чернокнижник не получал ничего, а его собственное
      // лечение целиком жило вот в этой строке и откатывалось на следующей
      // поправке HP.
      const _advR4 = _advActive('R');
      dmgNum(player.x, player.y - 50, _advR4 ? 'Исцеление!' : 'Молитва!', _advR4 ? '#f5c542' : '#a855e0');
      spawnBurst(player.x, player.y, _advR4 ? '#f5c542' : '#a855e0', 14);
      if (typeof netSkillHeal === 'function') netSkillHeal('R');
      _healAoe('R', _advR4 ? '#f5c542' : '#a855e0');
    }
  } else if (cls === 'lev') {
    if (sk.key === 'Q') { // Пинок / Молот гнева — single target, base ×2 + 3s
      // stun, advanced ×3 + 5s stun (+1s per level either way).
      const _advQ2 = _advActive('Q');
      const stunDur = (_advQ2 ? 5 : 3) + _skillBuffSec('Q');
      const dmgMult4 = _skillMult('Q');
      const pvpTgt = _pvpPlayerTarget();
      if (pvpTgt) {
        spawnAOE(pvpTgt.op.x, pvpTgt.op.y, 50);
        netPvpSkillAttack(pvpTgt.id, dmgMult4, 'Q');
        pvpTgt.op.stunTimer = stunDur;
        netPvpSkillCC(pvpTgt.id, 'stun', stunDur);
        faceTowards(pvpTgt.op.x, pvpTgt.op.y);
      } else {
        const tgt = _lockedEnemy() || nearestEnemy();
        if (tgt) {
          spawnAOE(tgt.x, tgt.y, 50);
          netSkillAttack(tgt.id, dmgMult4, 'Q');
          tgt.stunTimer = stunDur;
          netSkillStun(tgt.id, stunDur);
          faceTowards(tgt.x, tgt.y);
        }
      }
      spawnBurst(player.x, player.y, _advQ2 ? '#f5c542' : '#e8e0cc', 8);
      dmgNum(player.x, player.y - 40, _advQ2 ? '🔨 Молот гнева!' : '🥾 Пинок!', _advQ2 ? '#f5c542' : '#e8e0cc');
    } else if (sk.key === 'W') { // Вихрь клинка / Вихрь — AOE, base radius 110,
      // advanced ×2 damage at radius 220.
      const _advW4 = _advActive('W');
      const r2 = _advW4 ? 220 : 110;
      spawnAOE(player.x, player.y, r2, 'shockwave', '#e0d8c9');
      _skillAOEMult(r2, _skillMult('W'), 'W'); netSpawnAoe(player.x, player.y, r2, 'shockwave', '#e0d8c9');
      _pvpSkillAOE(r2, _skillMult('W'), 'W');
    } else if (sk.key === 'E') { // Гнев мертвеца / Щит — +80% DEF 10s (+1s per
      // level) either way; advanced additionally gives +10% ATK for the same duration.
      const _advE4 = _advActive('E');
      guardTimer = _cappedBuffSec('E', 10 + _skillBuffSec('E'));
      if (typeof netSkillBuff === 'function') netSkillBuff('E');
      if (_advE4) levShieldAtkTimer = _cappedBuffSec('E', 10 + _skillBuffSec('E'));
      recompute();
      dmgNum(player.x, player.y - 40, _advE4 ? '🛡 Щит!' : '🛡 +80% DEF!', _advE4 ? '#f5c542' : '#e8e0cc');
      spawnBurst(player.x, player.y, _advE4 ? '#f5c542' : '#e8e0cc', 10);
    } else if (sk.key === 'R') { // Кувырок / Рывок — dash 280px toward
      // target/enemy, ×1.5 on arrival; advanced additionally slows the (PvE)
      // target 30% for 10s.
      const _advR5 = _advActive('R');
      const _pvpR = _pvpPlayerTarget();
      let _rdx, _rdy, _chargeTarget = null, _chargePvpTarget = null;
      if (_pvpR) {
        _rdx = _pvpR.op.x - player.x; _rdy = _pvpR.op.y - player.y;
        _chargePvpTarget = _pvpR;
      } else {
        _chargeTarget = _lockedEnemy() || nearestEnemy();
        if (_chargeTarget) { _rdx = _chargeTarget.x - player.x; _rdy = _chargeTarget.y - player.y; }
        else if (joy.dx || joy.dy) { _rdx = joy.dx; _rdy = joy.dy; }
        else { const fv = _facingVec(); _rdx = fv.dx; _rdy = fv.dy; }
      }
      const len = Math.hypot(_rdx, _rdy) || 1;
      // К цели — ровно до неё, а не на фиксированные 280 px: ближняя цель
      // перепрыгивалась насквозь. Останавливается на дистанции удара (размер
      // цели + зазор); без цели — прежний прыжок на 280 px.
      let _rDist = 280;
      if (_chargeTarget || _chargePvpTarget) {
        const _gap = (_chargeTarget ? (_chargeTarget.size || 16) : 16) + 14;
        _rDist = Math.max(0, Math.min(280, len - _gap));
      }
      if (_rDist > 0) _dashTo(player.x + (_rdx / len) * _rDist, player.y + (_rdy / len) * _rDist);
      if (_chargePvpTarget) {
        netPvpSkillAttack(_chargePvpTarget.id, _skillMult('R'), 'R');
        if (_advR5) { _chargePvpTarget.op.slowTimer = 10; netPvpSkillCC(_chargePvpTarget.id, 'slow', 10); }
        faceTowards(_chargePvpTarget.op.x, _chargePvpTarget.op.y);
        spawnAOE(_chargePvpTarget.op.x, _chargePvpTarget.op.y, 40);
      } else if (_chargeTarget) {
        netSkillAttack(_chargeTarget.id, _skillMult('R'), 'R');
        if (_advR5) { _chargeTarget.slowTimer = 10; netSkillSlow([_chargeTarget.id], 10); }
        faceTowards(_chargeTarget.x, _chargeTarget.y);
        spawnAOE(_chargeTarget.x, _chargeTarget.y, 40);
      }
      spawnBurst(player.x, player.y, _advR5 ? '#f5c542' : '#e8e0cc', 8);
    }
  } else if (cls === 'runefighter') {
    if (sk.key === 'Q') { // Сильный удар / Удар в череп — N hits in a row on
      // the nearest/PvP target. Cooldown improves -1s/level (base only, per
      // the skill's own description) — the generic assignment at the top of
      // useSkill() doesn't know that, so it's overridden here.
      const _advQ5 = _advActive('Q');
      if (!_advQ5) player.skillCooldowns[_cooldownKeyFor('Q')] = Math.max(10, sk.cd - _skillBuffSec('Q')) * (1 - (player.cdrPct || 0));
      const hits = _advQ5 ? 5 : 3;
      const dmgMult = _skillMult('Q');
      const pvpTgt = _pvpPlayerTarget();
      const tgt = pvpTgt ? null : (_lockedEnemy() || nearestEnemy());
      if (pvpTgt || tgt) {
        for (let i = 0; i < hits; i++) {
          setTimeout(() => {
            if (!player) return;
            if (pvpTgt) {
              spawnAOE(pvpTgt.op.x, pvpTgt.op.y, 40);
              netPvpSkillAttack(pvpTgt.id, dmgMult, 'Q');
            } else if ((tgt.hp || 0) > 0) {
              spawnAOE(tgt.x, tgt.y, 40);
              netSkillAttack(tgt.id, dmgMult, 'Q');
            }
          }, i * 120);
        }
        faceTowards(pvpTgt ? pvpTgt.op.x : tgt.x, pvpTgt ? pvpTgt.op.y : tgt.y);
      }
      spawnBurst(player.x, player.y, _advQ5 ? '#f5c542' : '#c98a4a', 8);
      dmgNum(player.x, player.y - 40, _advQ5 ? '💀 Удар в череп!' : '⚔ Сильный удар!', _advQ5 ? '#f5c542' : '#c98a4a');
    } else if (sk.key === 'W') { // Встряска / Сокрушение — AOE; base cooldown
      // improves -1s/level.
      const _advW5 = _advActive('W');
      if (!_advW5) player.skillCooldowns[_cooldownKeyFor('W')] = Math.max(6, sk.cd - _skillBuffSec('W')) * (1 - (player.cdrPct || 0));
      const r = _advW5 ? 220 : 150;
      spawnAOE(player.x, player.y, r, 'shockwave', '#c98a4a');
      _skillAOEMult(r, _skillMult('W'), 'W'); netSpawnAoe(player.x, player.y, r, 'shockwave', '#c98a4a');
      _pvpSkillAOE(r, _skillMult('W'), 'W');
      dmgNum(player.x, player.y - 40, _advW5 ? '💥 Сокрушение!' : '💥 Встряска!', _advW5 ? '#f5c542' : '#c98a4a');
      spawnBurst(player.x, player.y, _advW5 ? '#f5c542' : '#c98a4a', 12);
    } else if (sk.key === 'E') { // Регенерация — HoT, 5+level HP/sec for 10s
      // (server ticks it, Room._regenTick — see RUNEFIGHTER_REGEN_*) /
      // Возврат — instant full heal.
      const _advE5 = _advActive('E');
      if (!_advE5) rfRegenTimer = (typeof RUNEFIGHTER_REGEN_SEC !== 'undefined') ? RUNEFIGHTER_REGEN_SEC : 10;
      if (typeof netSkillHeal === 'function') netSkillHeal('E');
      dmgNum(player.x, player.y - 40, _advE5 ? '❤ Возврат!' : '❤ Регенерация!', _advE5 ? '#f5c542' : '#7fce7f');
      spawnBurst(player.x, player.y, _advE5 ? '#f5c542' : '#7fce7f', 10);
    } else if (sk.key === 'R') {
      const _advR6 = _advActive('R');
      if (_advR6) { // Пульс — +30% maxHP, 10 minutes (+1s/level, same house
        // rule as every other buff duration — see SKILL_BUFFS.runefighter)
        pulseTimer = 600 + _skillBuffSec('R');
        if (typeof netSkillBuff === 'function') netSkillBuff('R');
        recompute();
        dmgNum(player.x, player.y - 40, '💗 Пульс!', '#f5c542');
        spawnBurst(player.x, player.y, '#f5c542', 12);
      } else { // Замедление — leap 280px toward target, ×2 dmg on arrival +
        // 50% slow (3s +1s/level)
        const slowDur = 3 + _skillBuffSec('R');
        const pvpTgt2 = _pvpPlayerTarget();
        let _rdx2, _rdy2, _chargeTarget2 = null, _chargePvpTarget2 = null;
        if (pvpTgt2) { _rdx2 = pvpTgt2.op.x - player.x; _rdy2 = pvpTgt2.op.y - player.y; _chargePvpTarget2 = pvpTgt2; }
        else {
          _chargeTarget2 = _lockedEnemy() || nearestEnemy();
          if (_chargeTarget2) { _rdx2 = _chargeTarget2.x - player.x; _rdy2 = _chargeTarget2.y - player.y; }
          else if (joy.dx || joy.dy) { _rdx2 = joy.dx; _rdy2 = joy.dy; }
          else { const fv = _facingVec(); _rdx2 = fv.dx; _rdy2 = fv.dy; }
        }
        const len2 = Math.hypot(_rdx2, _rdy2) || 1;
        _dashTo(player.x + (_rdx2 / len2) * 280, player.y + (_rdy2 / len2) * 280);
        if (_chargePvpTarget2) {
          netPvpSkillAttack(_chargePvpTarget2.id, _skillMult('R'), 'R');
          _chargePvpTarget2.op.slowTimer = slowDur; netPvpSkillCC(_chargePvpTarget2.id, 'slow', slowDur);
          faceTowards(_chargePvpTarget2.op.x, _chargePvpTarget2.op.y);
          spawnAOE(_chargePvpTarget2.op.x, _chargePvpTarget2.op.y, 40);
        } else if (_chargeTarget2) {
          netSkillAttack(_chargeTarget2.id, _skillMult('R'), 'R');
          _chargeTarget2.slowTimer = slowDur; netSkillSlow([_chargeTarget2.id], slowDur);
          faceTowards(_chargeTarget2.x, _chargeTarget2.y);
          spawnAOE(_chargeTarget2.x, _chargeTarget2.y, 40);
        }
        spawnBurst(player.x, player.y, '#c98a4a', 8);
        dmgNum(player.x, player.y - 40, '❄ Замедление!', '#c98a4a');
      }
    }
  } else if (cls === 'assassin') {
    if (sk.key === 'Q') { // Шепот смерти / Смертоносность — single-target
      // hit; adv ignores 50% of the target's defense (SKILL_DEF_IGNORE,
      // shared/definitions.js — applied server-side in the damage formula
      // itself, nothing to send here beyond the slot). Base cooldown
      // improves -1s/level.
      const _advQ6 = _advActive('Q');
      if (!_advQ6) player.skillCooldowns[_cooldownKeyFor('Q')] = Math.max(10, sk.cd - _skillBuffSec('Q')) * (1 - (player.cdrPct || 0));
      const dmgMult2 = _skillMult('Q');
      const pvpTgt3 = _pvpPlayerTarget();
      if (pvpTgt3) {
        spawnAOE(pvpTgt3.op.x, pvpTgt3.op.y, 40);
        netPvpSkillAttack(pvpTgt3.id, dmgMult2, 'Q');
        faceTowards(pvpTgt3.op.x, pvpTgt3.op.y);
      } else {
        const tgt2 = _lockedEnemy() || nearestEnemy();
        if (tgt2) {
          spawnAOE(tgt2.x, tgt2.y, 40);
          netSkillAttack(tgt2.id, dmgMult2, 'Q');
          faceTowards(tgt2.x, tgt2.y);
        }
      }
      spawnBurst(player.x, player.y, _advQ6 ? '#f5c542' : '#8b2f45', 10);
      dmgNum(player.x, player.y - 40, _advQ6 ? '💀 Смертоносность!' : '🗡 Шепот смерти!', _advQ6 ? '#f5c542' : '#8b2f45');
    } else if (sk.key === 'W') { // Буйство — AOE, radius +10px/level
      // (_skillMobRange) / Крик — AOE, fixed radius 250
      const _advW6 = _advActive('W');
      const r2 = _advW6 ? 250 : (120 + _skillMobRange('W'));
      spawnAOE(player.x, player.y, r2, 'shockwave', '#8b2f45');
      _skillAOEMult(r2, _skillMult('W'), 'W'); netSpawnAoe(player.x, player.y, r2, 'shockwave', '#8b2f45');
      _pvpSkillAOE(r2, _skillMult('W'), 'W');
      dmgNum(player.x, player.y - 40, _advW6 ? '😱 Крик!' : '🌀 Буйство!', _advW6 ? '#f5c542' : '#8b2f45');
      spawnBurst(player.x, player.y, _advW6 ? '#f5c542' : '#8b2f45', 12);
    } else if (sk.key === 'E') { // Пронзание — +50% crit chance / Убийца —
      // +50% crit chance and +50% crit power, both 5s (+1s/level). Base
      // cooldown improves -1s/level.
      const _advE6 = _advActive('E');
      if (!_advE6) player.skillCooldowns[_cooldownKeyFor('E')] = Math.max(20, sk.cd - _skillBuffSec('E')) * (1 - (player.cdrPct || 0));
      if (_advE6) killerTimer = 5 + _skillBuffSec('E'); else pierceTimer = 5 + _skillBuffSec('E');
      if (typeof netSkillBuff === 'function') netSkillBuff('E');
      recompute();
      dmgNum(player.x, player.y - 40, _advE6 ? '🎯 Убийца!' : '🎯 Пронзание!', _advE6 ? '#f5c542' : '#8b2f45');
      spawnBurst(player.x, player.y, _advE6 ? '#f5c542' : '#8b2f45', 10);
    } else if (sk.key === 'R') { // Бегство — ×2 run speed 5s (+1s/level),
      // base cooldown improves -1s/level / Прыжок за спину — leap behind the
      // target, ×2 dmg + heal 30% of own HP on arrival.
      const _advR7 = _advActive('R');
      if (!_advR7) player.skillCooldowns[_cooldownKeyFor('R')] = Math.max(10, sk.cd - _skillBuffSec('R')) * (1 - (player.cdrPct || 0));
      if (_advR7) {
        const pvpTgt4 = _pvpPlayerTarget();
        let _rdx3, _rdy3, _chargeTarget3 = null, _chargePvpTarget3 = null;
        if (pvpTgt4) { _rdx3 = pvpTgt4.op.x - player.x; _rdy3 = pvpTgt4.op.y - player.y; _chargePvpTarget3 = pvpTgt4; }
        else {
          _chargeTarget3 = _lockedEnemy() || nearestEnemy();
          if (_chargeTarget3) { _rdx3 = _chargeTarget3.x - player.x; _rdy3 = _chargeTarget3.y - player.y; }
          else if (joy.dx || joy.dy) { _rdx3 = joy.dx; _rdy3 = joy.dy; }
          else { const fv = _facingVec(); _rdx3 = fv.dx; _rdy3 = fv.dy; }
        }
        const len3 = Math.hypot(_rdx3, _rdy3) || 1;
        _dashTo(player.x + (_rdx3 / len3) * 280, player.y + (_rdy3 / len3) * 280);
        if (_chargePvpTarget3) {
          netPvpSkillAttack(_chargePvpTarget3.id, _skillMult('R'), 'R');
          faceTowards(_chargePvpTarget3.op.x, _chargePvpTarget3.op.y);
          spawnAOE(_chargePvpTarget3.op.x, _chargePvpTarget3.op.y, 40);
        } else if (_chargeTarget3) {
          netSkillAttack(_chargeTarget3.id, _skillMult('R'), 'R');
          faceTowards(_chargeTarget3.x, _chargeTarget3.y);
          spawnAOE(_chargeTarget3.x, _chargeTarget3.y, 40);
        }
        if (typeof netSkillHeal === 'function') netSkillHeal('R');
        dmgNum(player.x, player.y - 40, '🗡 Прыжок за спину!', '#f5c542');
        spawnBurst(player.x, player.y, '#f5c542', 8);
      } else {
        sprintTimer = 5 + _skillBuffSec('R');
        recompute();
        dmgNum(player.x, player.y - 40, '💨 Бегство!', '#8b2f45');
        spawnBurst(player.x, player.y, '#8b2f45', 8);
      }
    }
  }
}

// Rebuilds a saved item against the LIVE catalog (shared/definitions.js),
// trusting the save only for the truly player-specific fields (enhance,
// qty). A saved item's own name/img/stats are a frozen snapshot of whatever
// language/balance was active the last time the account was saved — reading
// through the catalog instead means an item picked up before a language
// switch (or before this account was ever restored) still shows correctly
// translated the next time it's rendered, same as items picked up fresh.
function _rebuildFromCatalog(it) {
  if (!it) return null;
  const base = (typeof itemCatalogBase === 'function') ? itemCatalogBase(it.id) : null;
  if (!base) return it; // unknown id (e.g. a removed item) — keep as-is rather than dropping it
  const item = { ...base };
  if (it.enhance != null) item.enhance = it.enhance;
  if (it.qty != null) item.qty = it.qty;
  // WHICH copy this is. The catalog knows what a Ring of Ash is; only the
  // database knows which of your three you are pointing at, and this rebuild
  // used to throw that away — so the client could name an item only by
  // (id, enhance), and the server had to pick whichever row matched first.
  //
  // For selling or equipping that is harmless: two rows with the same id and
  // the same enhancement are interchangeable. For ENHANCEMENT it is not, and
  // that is the bug — "точишь одну вещь, и всё похожее точится вместе с ней".
  // With two +2 copies the server enhanced the first row it found, which is
  // not the one the player clicked; enhance again and it found the other. Both
  // climbed. Six item types on one live account are sitting in exact pairs
  // because of it.
  if (it.rowId != null) item.rowId = it.rowId;
  // ── и то, чего в каталоге нет вовсе ──────────────────────────────────────
  // `rune` — выпавшие характеристики ЭТОЙ руны, `runes` — руны, стоящие в
  // этом предмете. У обоих нет и не может быть каталожного соответствия: руна
  // на то и руна, что две одинаковые с виду дают разное. Без этих двух строк
  // пересборка стирала бы содержимое при каждом обновлении инвентаря — руна
  // приезжала бы с сервера полной и становилась пустой оболочкой на экране.
  if (it.rune) item.rune = it.rune;
  if (it.runes) item.runes = it.runes;
  // Звёзды экипировки (миграция 057) — свои у каждой строки.
  if (it.stars) item.stars = it.stars;
  // Помощник (миграция 049): уровень и опыт ЭТОЙ строки. Уровень — сразу в
  // имени, чтобы он был виден везде, где видно имя: в сумке, в выборе для
  // рынка, в подсказках.
  if (base.slot === 'helper') {
    item.hlLevel = Math.max(1, Number(it.hlLevel) || 1);
    item.hlXp = Math.max(0, Number(it.hlXp) || 0);
    item.name = `${base.name} · ур. ${item.hlLevel}`;
  }
  return item;
}

function _migrateInventory(inv) {
  const stacked = [];
  const matMap = {};
  inv.forEach(raw => {
    const it = _rebuildFromCatalog(raw);
    if (!it) return;
    if (_isStackable(it)) {
      if (matMap[it.id]) {
        matMap[it.id].qty = (matMap[it.id].qty || 1) + (it.qty || 1);
      } else {
        const entry = { ...it, qty: it.qty || 1 };
        matMap[it.id] = entry;
        stacked.push(entry);
      }
    } else {
      stacked.push(it);
    }
  });
  return stacked;
}

function restoreFromSave(data) {
  if (!player || !data) return;
  // Account-level language preference, synced across devices — applied here
  // (not just localStorage, see js/i18n.js's initLocale) so a login on a
  // fresh device picks up whatever language was last chosen anywhere.
  if (data.lang && typeof setLang === 'function' && data.lang !== currentLang) setLang(data.lang);
  player.lvl      = data.lvl      || 1;
  // Rounded on load: old saves picked up float noise from party-kill splits
  // (e.g. 2182.666666666666g) before those were fixed to divide to whole
  // numbers server-side — this cleans up anything already persisted.
  player.xp       = Math.round(data.xp   || 0);
  // Derived from the level, never read back from the save: a blob claiming
  // xpNext:1 used to level the character up on every point of XP it earned.
  player.xpNext   = xpToNext(player.lvl);
  player.gold     = Math.floor(data.gold || 0);
  player.kills    = data.kills    || 0;
  // migrate old integer potions save → potionBag
  if (data.potionBag) {
    player.potionBag = { pt1: 0, pt2: 0, ...data.potionBag };
  } else {
    player.potionBag = { pt1: data.potions ?? 3, pt2: 0 };
  }
  player.hudPotion  = data.hudPotion  || 'pt1';
  player.buffs      = data.buffs      || {};
  // Сколько раз класс уже менялся. По нему окно решает, предлагать ли Liberty:
  // она только за первую смену.
  player.classChanges = Number(data.classChanges || 0);
  // Штраф за смерть переживает перезаход. Значок «−XP N мин» жил только в
  // памяти вкладки: клиент ставил себе пять минут на смерти, и обновление
  // страницы их стирало — пока сервер продолжал считать штраф. То есть опыта
  // приходило меньше, а почему, на экране не было написано нигде.
  //
  // Сервер отдаёт остаток в СЕКУНДАХ (buffsRemaining), как и все прочие
  // бафы. Переименование нужно потому, что имя у значка своё и историческое.
  const _xpLeft = Number((data.buffs || {}).xpPenalty || 0);
  delete player.buffs.xpPenalty;
  if (_xpLeft > 0) player.buffs.deathPenalty = _xpLeft;
  player.potCd      = 0;
  player.cpPotCd    = 0;
  player.autoHpPct  = data.autoHpPct  != null ? data.autoHpPct : 0;
  player.autoBuffTypes = data.autoBuffTypes || {};
  // Absent means "never set" — auto-cast stays on, which is what every
  // account had before the switch existed.
  player.autoSkillsOn  = data.autoSkillsOn !== false;
  player.autoSkillOff  = data.autoSkillOff || {};
  player.autoRadius    = data.autoRadius != null ? data.autoRadius : null;
  player.baseAtk  = data.baseAtk  || player.baseAtk;
  player.baseDef  = data.baseDef  || player.baseDef;
  player.baseMaxHp= data.baseMaxHp|| player.baseMaxHp;
  player.inventory  = _migrateInventory(data.inventory || []);
  player.storage    = _migrateInventory(data.storage || []);
  player.upgrades = data.upgrades || { atk:0, def:0, hp:0, atkSpeed:0, critChance:0, critPower:0, hpRegen:0 };
  player.bonusSP  = data.bonusSP  || 0;
  player.keptSP   = data.keptSP   || 0;
  player.empowers = data.empowers || 0;
  player.starterBonus = !!data.starterBonus;
  player.mailBonus = !!data.mailBonus;
  player.apkBonus = !!data.apkBonus;
  // Whether the Набор новичка panel may promise the buff line — see
  // savedView(), server/session.js. Server-decided, not derived on the
  // client: this account's own registration date never reaches the client
  // otherwise, and guessing it here is exactly the kind of promise the panel
  // is not allowed to make without the server backing it.
  player.newbieEligible = !!data.newbieEligible;
  player.questIdx  = data.questIdx  || 0;
  player.questKills = data.questKills || {};
  player.specialQuestsDone = data.specialQuestsDone || [];

  // Migrate old save: armor → body
  const rawEq = data.equipment || {};
  if (rawEq.armor && !rawEq.body) rawEq.body = rawEq.armor;
  delete rawEq.armor;

  const blank = { weapon:null, helmet:null, body:null, gloves:null, boots:null, ring:null, belt:null, pet:null, cloak:null, artifact:null, helper:null };
  // strip removed slots from old saves
  const { offhand:_, legs:__, pendant:___, ...cleanEq } = rawEq;
  const rebuiltEq = {};
  Object.keys(cleanEq).forEach(slot => { if (cleanEq[slot]) rebuiltEq[slot] = _rebuildFromCatalog(cleanEq[slot]); });
  player.equipment = { ...blank, ...rebuiltEq };

  player.skillLevels = { Q:0, W:0, E:0, R:0, ...(data.skillLevels || {}) };
  player.passiveLevels = { ...(data.passiveLevels || {}) };
  player.talents = { ...(data.talents || {}) };
  // "Вторая профессия" — advSkillLearned is permanent (one-time book spend,
  // see learnAdvSkill, js/ui.js); advSkillActive is a free toggle on top of
  // it and defaults to false (base skill) even once learned, same as any
  // other loadout choice — see _activeSkillDef, js/player.js.
  player.advSkillLearned = { Q:false, W:false, E:false, R:false, ...(data.advSkillLearned || {}) };
  player.advSkillActive  = { Q:false, W:false, E:false, R:false, ...(data.advSkillActive || {}) };
  player.advSkillLevels  = { ...(data.advSkillLevels || {}) };
  // The fifth, independent slot — null unless the equipped weapon's
  // legendary rune currently carries one. See FOREIGN_SKILL_KEY,
  // shared/definitions.js.
  player.foreignSkill = data.foreignSkill || null;
  player.skinSkill = data.skinSkill || null;
  if (!player.skillCooldowns) player.skillCooldowns = { Q:0, W:0, E:0, R:0 };
  if (player.skillCooldowns[FOREIGN_SKILL_KEY] == null) player.skillCooldowns[FOREIGN_SKILL_KEY] = 0;
  if (player.skillCooldowns[SKIN_SKILL_KEY] == null) player.skillCooldowns[SKIN_SKILL_KEY] = 0;
  // Server corrects this via codexSync moments after connect
  // (registerCodexSetItem is the only path that ever changes it), same as
  // skillLevels/passiveLevels above — restoring it here just avoids a stat
  // flash on load. Guards against the old (pre-sets) array-shaped field too.
  player.codex = (data.codex && typeof data.codex === 'object' && !Array.isArray(data.codex)) ? { ...data.codex } : {};
  player.codexBonus = (typeof codexTotalBonus === 'function') ? codexTotalBonus(player.codex) : { atk:0, def:0, hp:0 };
  recompute();
  player.hp = (data.hp && data.hp > 0) ? Math.min(data.hp, player.maxHp) : player.maxHp;
}

function statStr(it) {
  // Помощник: характеристики зависят от уровня строки, на записи каталога
  // их нет — берутся из helperBonusAt, как в recompute() и на сервере.
  if (it && it.slot === 'helper' && typeof helperBonusAt === 'function') {
    const hb = helperBonusAt(it.id, it.hlLevel || 1);
    return hb ? statStr({ ...hb }) : '';
  }
  const p = [];
  if (it.atk)       p.push('ATK+' + it.atk);
  if (it.def)       p.push('DEF+' + it.def);
  if (it.hp)        p.push('HP+' + it.hp);
  if (it.critChance) p.push('Крит+' + (it.critChance * 100).toFixed(0) + '%');
  if (it.atkSpeed)   p.push('Скор+' + (it.atkSpeed   * 100).toFixed(0) + '%');
  if (it.hpPct)      p.push('HP+' +  (it.hpPct       * 100).toFixed(0) + '%макс');
  if (it.skillPct)   p.push('Навыки+' + (it.skillPct * 100).toFixed(0) + '%');
  // ── новые бонусы ────────────────────────────────────────────────────────
  // Без этих строк крылья показывали бы «ATK+100 DEF+100 HP+1000» и молчали о
  // главном — о скорости бега, ради которой их и надевают. Плащи и артефакты
  // редкого яруса точно так же молчали бы о своих процентах.
  //
  // toFixed(0), как и у соседей: 0.7 × 100 в двоичной дроби даёт
  // 70.00000000000001, и без него в тултипе был бы тот же хвост, который
  // только что убрали из урона.
  if (it.speedPct)   p.push('Бег+'   + (it.speedPct * 100).toFixed(0) + '%');
  if (it.atkPct)     p.push('ATK+'   + (it.atkPct   * 100).toFixed(0) + '%');
  if (it.critPower)  p.push('СилКрит+' + (it.critPower * 100).toFixed(0) + '%');
  if (it.xpPct)      p.push('Опыт+'  + (it.xpPct    * 100).toFixed(0) + '%');
  if (it.dropPct)    p.push('Дроп+'  + (it.dropPct  * 100).toFixed(0) + '%');
  if (it.pvpAtkPct)  p.push('PvP атк+' + (it.pvpAtkPct * 100).toFixed(0) + '%');
  if (it.pvpDefPct)  p.push('PvP защ+' + (it.pvpDefPct * 100).toFixed(0) + '%');
  return p.join('  ');
}
