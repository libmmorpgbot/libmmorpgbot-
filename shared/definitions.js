// ─────────────────────────────────────────────────────────────────────────────
//  SHARED GAME DEFINITIONS — single source of truth for server and client
//  Browser: loaded as a plain <script>; constants become global.
//  Node.js: const { ENEMY_DEF, CHAR_DEF, TILE } = require('../shared/definitions');
// ─────────────────────────────────────────────────────────────────────────────

// ── Map constants ─────────────────────────────────────────────────────────────
const TILE = 40;
const WALL = 0, FLOOR = 1;

// How far from a player an enemy has to be before the server stops streaming
// its position/hp to them (see the broadcast in server/game/Room.js and the
// matching client-side prune in js/network.js — both must use this same
// number or one side keeps ghosts the other has dropped).
//
// This used to be unlimited: every player was sent a delta for every enemy in
// the whole world, which measured at ~92% waste (each player could actually
// see ~100 of the ~1270 they were being told about) and ~5 Mbit/s each in
// combat — enough to saturate a phone's uplink and show up as "high ping"
// that was really self-inflicted queueing.
//
// 1400px is deliberately wider than it needs to be for rendering (~700px
// viewport): the minimap draws a 30-tile = 1200px radius around the player,
// so covering that here keeps the minimap fed off the same stream instead of
// needing one of its own. Bosses are never culled by it — the boss HP bar and
// the map's skull markers look them up by id from anywhere on the map.
const ENEMY_AOI_R = 1400;

// ── Character definitions ─────────────────────────────────────────────────────
// Class colors kept as a deliberate, distinct identity per class (steel /
// forest / arcane violet / holy gold / wine / cool steel) rather than run
// through the general dark-fantasy recolor pass — matches the same picks
// made for .cs-dot-*/.cs-btn-* in css/style.css. projColor (ranged attack
// visuals) is left alone; combat-FX readability matters more there than
// theme purity.
const CHAR_DEF = {
  // iconImg: owner-supplied artwork (images/classicon/<cls>.png), replacing
  // the hand-drawn ICON_SVG stroke glyph this held before (js/icons.js's
  // drawClassIconCtx/drawClassBadgeCtx draw these; the old vector `icon`
  // field is gone — nothing else read it once charselect.js/js/ui.js/
  // server/handlers2/social.js were switched over, see their own comments).
  lev:         { name:'Танк',         iconImg:'/images/classicon/lev.png',         color:'#9aa3ab', baseHP:325, baseAtk:3, baseDef:18, speed:130, atkRange:58,  atkSpeed:1.000, atkType:'melee' },
  deathknight: { name:'Рыцарь Смерти',iconImg:'/images/classicon/deathknight.png', color:'#7a5c99', baseHP:250, baseAtk:4, baseDef:13, speed:145, atkRange:58,  atkSpeed:1.197, atkType:'melee' },
  ranger:      { name:'Егерь',        iconImg:'/images/classicon/ranger.png',      color:'#5c7a4a', baseHP:140, baseAtk:2, baseDef:5,  speed:175, atkRange:210, atkSpeed:1.593, atkType:'ranged', projColor:'#8fbf5a' },
  mage:        { name:'Маг',          iconImg:'/images/classicon/mage.png',        color:'#5c7fbf', baseHP:110, baseAtk:4, baseDef:3,  speed:155, atkRange:180, atkSpeed:0.837, atkType:'ranged', projColor:'#66aaff' },
  warlock:     { name:'Целитель',     iconImg:'/images/classicon/warlock.png',     color:'#8a3a4a', baseHP:160, baseAtk:2, baseDef:7,  speed:148, atkRange:170, atkSpeed:1.200, atkType:'ranged', projColor:'#a855e0' },
  runefighter: { name:'Рунный боец',  iconImg:'/images/classicon/runefighter.png', color:'#a86b3f', baseHP:230, baseAtk:3, baseDef:8,  speed:160, atkRange:58,  atkSpeed:1.100, atkType:'melee' },
  assassin:    { name:'Ассасин',      iconImg:'/images/classicon/assassin.png',    color:'#2e2438', baseHP:95,  baseAtk:4, baseDef:2,  speed:165, atkRange:56,  atkSpeed:1.350, atkType:'melee' },
};

// ── Monster level curve ────────────────────────────────────────────────────────
// Global monster level (1-120, see armIndexForLevel below) drives HP/ATK/DEF
// directly through one continuous formula — this replaces the old system
// where per-room, per-zone and "early level" multipliers all stacked on top
// of each other at spawn time (server/game/dungeon.js), which made the
// boss-vs-trash ratio swing wildly depending on where in a corridor you were.
//
// HP/ATK are a flat multiple of the level-1 value: level N is exactly N times
// the level-1 stat (level 2 = ×2, level 3 = ×3, ... level 120 = ×120). No
// compounding — this replaced an earlier exponential-growth curve that made
// stats explode at high levels. DEF stays on its own flat linear formula at
// every level so it never grows faster than a player's own ATK and floors
// damage to a boring "always 1".
const MONSTER_HP1  = 12; // HP at level 1, before archetype/boss multipliers
const MONSTER_ATK1 = 10; // ATK at level 1, before archetype/boss multipliers (halved)

// From MONSTER_GROWTH_FROM upward, HP and ATK compound by MONSTER_GROWTH per
// level instead of continuing the flat "level N = N x the level-1 stat" line.
//
// The line described above still holds below that point, and the curve is
// anchored to exactly what level MONSTER_GROWTH_FROM already produced, so
// levels 1-20 and the entry into the second zone are unchanged. What it fixes
// is further in: because the old growth was a fixed *absolute* step on a
// growing base, its relative size decayed the deeper you went — +4.8% from
// level 21 to 22 but only +2.6% from 38 to 39 — so monsters stopped feeling
// like they were keeping up within a zone. Compounding keeps every level a
// consistent step over the one below it.
//
// DEF deliberately stays on the linear formula below: it is subtracted from
// player damage directly, so growing it faster than players grow ATK floors
// every hit at 1.
const MONSTER_GROWTH      = 1.07;
const MONSTER_GROWTH_FROM = 21;
// What the pre-existing formula produced at the anchor level (the x15 step
// that the second zone's monsters have always started from).
const _MONSTER_HP_ANCHOR  = MONSTER_HP1  * MONSTER_GROWTH_FROM * 15;
const _MONSTER_ATK_ANCHOR = MONSTER_ATK1 * MONSTER_GROWTH_FROM;

function monsterDEFAtLevel(lvl) { return Math.max(0, Math.round(1 * Math.max(1, lvl || 1))); } // doubled
function monsterHPAtLevel(lvl) {
  lvl = Math.max(1, lvl || 1);
  if (lvl < MONSTER_GROWTH_FROM) return MONSTER_HP1 * lvl;
  return Math.round(_MONSTER_HP_ANCHOR * Math.pow(MONSTER_GROWTH, lvl - MONSTER_GROWTH_FROM));
}
function monsterATKAtLevel(lvl) {
  lvl = Math.max(1, lvl || 1);
  if (lvl < MONSTER_GROWTH_FROM) return MONSTER_ATK1 * lvl;
  return Math.round(_MONSTER_ATK_ANCHOR * Math.pow(MONSTER_GROWTH, lvl - MONSTER_GROWTH_FROM));
}
// Archetype flavor: "страж"(guard) trades damage for HP, "воин"(warrior) the
// reverse, so the two pool monsters per zone play differently instead of
// being near-identical reskins. Bosses are a flat HP/ATK multiplier over a
// regular monster of the same level with no extra DEF — a longer fight, not
// a damage sponge that also shrugs off hits.
const MONSTER_ARCHETYPE = {
  guard:   { hp: 1.15, atk: 0.85 },
  warrior: { hp: 0.90, atk: 1.15 },
};
const BOSS_HP_MULT  = 10;
const BOSS_ATK_MULT = 1.5;
function monsterStatsAtLevel(lvl, eType) {
  const hp = monsterHPAtLevel(lvl), atk = monsterATKAtLevel(lvl), def = monsterDEFAtLevel(lvl);
  if (eType === 'boss') return { hp: Math.round(hp * BOSS_HP_MULT), atk: Math.round(atk * BOSS_ATK_MULT), def };
  const arch = MONSTER_ARCHETYPE[eType] || { hp: 1, atk: 1 };
  return { hp: Math.max(1, Math.round(hp * arch.hp)), atk: Math.max(1, Math.round(atk * arch.atk)), def };
}

// ── Per-level name/color rank ────────────────────────────────────────────────
// Every one of the 29 non-boss local room levels in a zone gets its own rank
// title (weakest → strongest) prefixed onto the monster's base name, so e.g.
// "Скелет воин" at room 1 becomes "Слабый Скелет воин" and at room 29
// "Запредельный Скелет воин" — 29 distinct names per base monster, per zone.
// The boss room keeps the base (already-unique) boss name unchanged.
const MONSTER_RANK_M = [
  'Слабый', 'Молодой', 'Обычный', 'Стойкий', 'Опытный', 'Закалённый', 'Хищный',
  'Свирепый', 'Яростный', 'Кровожадный', 'Безжалостный', 'Отчаянный', 'Могучий',
  'Грозный', 'Разъярённый', 'Устрашающий', 'Смертоносный', 'Демонический',
  'Проклятый', 'Кошмарный', 'Легендарный', 'Титанический', 'Апокалиптический',
  'Погибельный', 'Всесокрушающий', 'Первородный', 'Древний', 'Изначальный', 'Запредельный',
];
const MONSTER_RANK_F = [
  'Слабая', 'Молодая', 'Обычная', 'Стойкая', 'Опытная', 'Закалённая', 'Хищная',
  'Свирепая', 'Яростная', 'Кровожадная', 'Безжалостная', 'Отчаянная', 'Могучая',
  'Грозная', 'Разъярённая', 'Устрашающая', 'Смертоносная', 'Демоническая',
  'Проклятая', 'Кошмарная', 'Легендарная', 'Титаническая', 'Апокалиптическая',
  'Погибельная', 'Всесокрушающая', 'Первородная', 'Древняя', 'Изначальная', 'Запредельная',
];
// maxLocalLvl is the arm's own last non-boss room (arms differ in length —
// see ARM_ROOM_COUNTS below), so every arm still sweeps the full rank list
// from 'Слабый' at room 1 to 'Запредельный' right before its boss, regardless
// of how many rooms that arm actually has.
function monsterNameAtLevel(baseName, localLvl, isBoss, fem, maxLocalLvl) {
  if (isBoss) return baseName;
  const ranks = fem ? MONSTER_RANK_F : MONSTER_RANK_M;
  const denom = Math.max(1, (maxLocalLvl || ranks.length) - 1);
  const t = Math.min(1, Math.max(0, ((localLvl || 1) - 1) / denom));
  return ranks[Math.round(t * (ranks.length - 1))] + ' ' + baseName;
}
function _expandHex(hex) {
  hex = hex.replace('#', '');
  return hex.length === 3 ? hex.split('').map(c => c + c).join('') : hex;
}
function _lerpHexColor(c1, c2, t) {
  const a = parseInt(_expandHex(c1), 16), b = parseInt(_expandHex(c2), 16);
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  const r = Math.round(ar + (br - ar) * t), g = Math.round(ag + (bg - ag) * t), bl = Math.round(ab + (bb - ab) * t);
  return '#' + [r, g, bl].map(v => v.toString(16).padStart(2, '0')).join('');
}
// Interpolates from the monster's base (weakest, room 1) color to its
// `endColor` (strongest, last non-boss room) — bosses keep their own fixed
// color. maxLocalLvl works the same as in monsterNameAtLevel above.
function monsterColorAtLevel(baseColor, endColor, localLvl, isBoss, maxLocalLvl) {
  if (isBoss || !endColor) return baseColor;
  const denom = Math.max(1, (maxLocalLvl || MONSTER_RANK_M.length) - 1);
  const t = Math.min(1, Math.max(0, ((localLvl || 1) - 1) / denom));
  return _lerpHexColor(baseColor, endColor, t);
}

// ── Enemy definitions ─────────────────────────────────────────────────────────
// Each of the 4 arms rotates through several DIFFERENT monster species EVERY
// ROOM — room 1 is species A, room 2 is species B, room 3 is species C, room
// 4 is back to species A, and so on (see FLOOR_ENEMIES' `species` list and
// bandForLocalLevel below) — so no two consecutive rooms ever show the same
// sprite, unlike the old design where one species held 10 rooms in a row.
// Every monster IN a room is the same species and the same archetype (all
// guard or all warrior, never mixed) — the archetype flips every time the
// rotation completes a full lap through the arm's species list, so an exact
// species+archetype combo only repeats every few laps, not every room. The
// arm's boss reuses that arm's last (toughest) species' own "elite" tier for
// its look, so the boss always feels like a stronger version of something
// you were just fighting.
//
// hp/atk/def/xp/gold below are monsterStatsAtLevel()/xpAtLevel()/goldAtLevel()
// evaluated at a representative level for each species (or the arm's last
// level for bosses) — a static snapshot used as a display fallback. The main
// open world (server/game/dungeon.js) ignores these numbers entirely and
// calls the level functions fresh for the enemy's actual room level,
// overriding name/color/hp/atk/def/xp/gold per spawn.
// fem: grammatical gender of the base name's leading noun, for rank agreement
// (Крыса/Лоза are feminine, the rest are masculine).
// endColor: the tint monsterColorAtLevel ramps to at the arm's last non-boss
// room (see maxLocalLvl in monsterColorAtLevel above).
const ENEMY_DEF = [
  { eid:'rat_guard', name:'Крыса страж', color:'#8a7a6a', endColor:'#3a2a1a', fem:true, size:13, hp:14, atk:17, def:1, spd:112, xp:1, gold:1, isBoss:false, eType:'guard' },
  { eid:'rat_warrior', name:'Крыса воин', color:'#8a7a6a', endColor:'#3a2a1a', fem:true, size:14, hp:11, atk:23, def:1, spd:118, xp:1, gold:1, isBoss:false, eType:'warrior' },
  { eid:'slime_guard', name:'Слизень страж', color:'#7ac47a', endColor:'#1a3a10', fem:false, size:13, hp:152, atk:187, def:6, spd:52, xp:11, gold:11, isBoss:false, eType:'guard' },
  { eid:'slime_warrior', name:'Слизень воин', color:'#7ac47a', endColor:'#1a3a10', fem:false, size:14, hp:119, atk:253, def:6, spd:56, xp:11, gold:11, isBoss:false, eType:'warrior' },
  { eid:'imp_guard', name:'Бес страж', color:'#c47a5a', endColor:'#4a1408', fem:false, size:14, hp:290, atk:357, def:11, spd:92, xp:21, gold:21, isBoss:false, eType:'guard' },
  { eid:'imp_warrior', name:'Бес воин', color:'#c47a5a', endColor:'#4a1408', fem:false, size:15, hp:227, atk:483, def:11, spd:97, xp:21, gold:21, isBoss:false, eType:'warrior' },
  { eid:'imp_boss', name:'Босс бесов', color:'#ff6a3a', size:22, hp:3600, atk:900, def:15, spd:88, xp:30, gold:30, isBoss:true, eType:'boss' },
  { eid:'zombie_guard', name:'Зомби страж', color:'#8aab7a', endColor:'#1a2a10', fem:false, size:15, hp:428, atk:527, def:16, spd:56, xp:31, gold:31, isBoss:false, eType:'guard' },
  { eid:'zombie_warrior', name:'Зомби воин', color:'#8aab7a', endColor:'#1a2a10', fem:false, size:16, hp:335, atk:713, def:16, spd:60, xp:31, gold:31, isBoss:false, eType:'warrior' },
  { eid:'lizardman_guard', name:'Ящер страж', color:'#6ab26a', endColor:'#0a2a0a', fem:false, size:15, hp:566, atk:697, def:21, spd:76, xp:41, gold:41, isBoss:false, eType:'guard' },
  { eid:'lizardman_warrior', name:'Ящер воин', color:'#6ab26a', endColor:'#0a2a0a', fem:false, size:16, hp:443, atk:943, def:21, spd:80, xp:41, gold:41, isBoss:false, eType:'warrior' },
  { eid:'orc_guard', name:'Орк страж', color:'#7a9a5a', endColor:'#1a2a08', fem:false, size:16, hp:704, atk:867, def:26, spd:71, xp:51, gold:51, isBoss:false, eType:'guard' },
  { eid:'orc_warrior', name:'Орк воин', color:'#7a9a5a', endColor:'#1a2a08', fem:false, size:17, hp:551, atk:1173, def:26, spd:75, xp:51, gold:51, isBoss:false, eType:'warrior' },
  { eid:'orc_boss', name:'Босс орков', color:'#ffb020', size:24, hp:7200, atk:1800, def:30, spd:68, xp:60, gold:60, isBoss:true, eType:'boss' },
  { eid:'plant_guard', name:'Лоза страж', color:'#8aab6a', endColor:'#2a1a3a', fem:true, size:16, hp:842, atk:1037, def:31, spd:46, xp:61, gold:61, isBoss:false, eType:'guard' },
  { eid:'plant_warrior', name:'Лоза воин', color:'#8aab6a', endColor:'#2a1a3a', fem:true, size:17, hp:659, atk:1403, def:31, spd:50, xp:61, gold:61, isBoss:false, eType:'warrior' },
  { eid:'vampire_guard', name:'Вампир страж', color:'#9a8aab', endColor:'#1a0a2a', fem:false, size:17, hp:980, atk:1207, def:36, spd:101, xp:71, gold:71, isBoss:false, eType:'guard' },
  { eid:'vampire_warrior', name:'Вампир воин', color:'#9a8aab', endColor:'#1a0a2a', fem:false, size:18, hp:767, atk:1633, def:36, spd:105, xp:71, gold:71, isBoss:false, eType:'warrior' },
  { eid:'beholder_guard', name:'Бехолдер страж', color:'#a878c0', endColor:'#2a0a3a', fem:false, size:18, hp:1118, atk:1377, def:41, spd:66, xp:81, gold:81, isBoss:false, eType:'guard' },
  { eid:'beholder_warrior', name:'Бехолдер воин', color:'#a878c0', endColor:'#2a0a3a', fem:false, size:19, hp:875, atk:1863, def:41, spd:70, xp:81, gold:81, isBoss:false, eType:'warrior' },
  { eid:'beholder_boss', name:'Босс бехолдеров', color:'#c060ff', size:27, hp:10800, atk:2700, def:45, spd:60, xp:90, gold:90, isBoss:true, eType:'boss' },
  { eid:'ent_guard', name:'Древень страж', color:'#8a6a4a', endColor:'#2a1a08', fem:false, size:20, hp:1256, atk:1547, def:46, spd:41, xp:91, gold:91, isBoss:false, eType:'guard' },
  { eid:'ent_warrior', name:'Древень воин', color:'#8a6a4a', endColor:'#2a1a08', fem:false, size:21, hp:983, atk:2093, def:46, spd:45, xp:91, gold:91, isBoss:false, eType:'warrior' },
  { eid:'demon_guard', name:'Демон страж', color:'#c05050', endColor:'#3a0505', fem:false, size:21, hp:1463, atk:1802, def:53, spd:71, xp:106, gold:106, isBoss:false, eType:'guard' },
  { eid:'demon_warrior', name:'Демон воин', color:'#c05050', endColor:'#3a0505', fem:false, size:22, hp:1145, atk:2438, def:53, spd:75, xp:106, gold:106, isBoss:false, eType:'warrior' },
  { eid:'demon_boss', name:'Босс демонов', color:'#ff2020', size:32, hp:14400, atk:3600, def:60, spd:65, xp:120, gold:120, isBoss:true, eType:'boss' },
];

// Per-arm species rotation, ordered weakest → strongest (the last entry is
// the one whose "elite" tier the arm's boss uses for its look).
const FLOOR_ENEMIES = {
  1: { species: ['rat',     'slime',      'imp']      , boss: 'imp_boss' },
  2: { species: ['zombie',  'lizardman',  'orc']      , boss: 'orc_boss' },
  3: { species: ['plant',   'vampire',    'beholder'] , boss: 'beholder_boss' },
  4: { species: ['ent',     'demon']                  , boss: 'demon_boss' },
};

// Picks the ONE species+archetype (guard or warrior) that every monster in a
// given room shares, cycling through fe.species one room at a time — room 1
// = species[0], room 2 = species[1], ..., wrapping back to species[0] after
// the last one — so every consecutive room gets a different species. The
// archetype flips (guard → warrior → guard...) every time the rotation
// completes a full lap through fe.species, so a room's exact species+
// archetype combo only repeats every species.length*2 rooms (6 rooms for a
// 3-species arm, 4 for arm 4's 2-species one) instead of every room.
function bandForLocalLevel(fe, localLvl) {
  const lvl = Math.max(1, localLvl || 1) - 1;
  const idx = lvl % fe.species.length;
  const lap = Math.floor(lvl / fe.species.length) % 2;
  const sp = fe.species[idx];
  const eid = sp + (lap === 0 ? '_guard' : '_warrior');
  return { pool: [eid], species: sp, eid };
}

// XP/gold: dead simple, 1:1 with the monster's global level — level 1 gives
// 1 XP / 1 gold, level 120 gives 120 XP / 120 gold. No more per-arm ×3/×2^N
// multipliers stacked on top; the level itself already carries the scaling.
function xpAtLevel(lvl)   { return Math.max(1, Math.round(lvl || 1)); }
function goldAtLevel(lvl) { return Math.max(1, Math.round(lvl || 1)); }

// XP needed to go FROM `lvl` to lvl+1. This curve used to live only inside
// gainXP's level-up loop (js/player.js), which made xpNext a number the
// client computed, saved, and was handed straight back on load — so a save
// claiming xpNext:1 levelled up on every point of XP earned, and nothing on
// the server had any way to say otherwise. Both sides derive it from the
// level now (see _sanitizeSavedStats, which recomputes it exactly like
// baseAtk/baseDef/baseMaxHp are recomputed) and the saved value is ignored.
function xpToNext(lvl) {
  const L = Math.max(1, Math.floor(lvl) || 1);
  let mult = L > 5 ? 3 : 1;
  if (L > 20) mult *= 1.6;
  return Math.floor(Math.floor(100 * Math.pow(1.38, L - 1)) * mult);
}

// Total XP an account has ever earned to stand at (lvl, xp) — the whole
// ladder below it plus the progress into the current level. This is the one
// scalar that makes "could this account really have got here" answerable:
// the server counts the XP it has actually handed out and compares totals
// (see _xpAllowed, server/index.js), which a per-level comparison cannot do.
//
// The curve is exponential, so a forged level runs the sum off the top of
// double precision — Infinity compares greater than any ceiling, which is
// the right answer for it, so that case needs no special handling beyond
// leaving the loop early.
function xpTotalAt(lvl, xp) {
  const L = Math.max(1, Math.floor(lvl) || 1);
  let sum = Math.max(0, Number(xp) || 0);
  for (let i = 1; i < L; i++) {
    sum += xpToNext(i);
    if (!isFinite(sum)) return Infinity;
  }
  return sum;
}

// ── Усиление (Empowerment) ──────────────────────────────────────────────
// Available once a character reaches EMPOWER_LEVEL. The level, the XP and the
// upgrades are all left exactly as they are — an empowerment is purely a
// purchase: it burns EMPOWER_COST worth of materials and grants a flat,
// permanent EMPOWER_BONUS_SP skill points (folded into bonusSP by the caller —
// see the empower handler, server/handlers/skills.js). Repeatable: the only
// thing that changes between one empowerment and the next is the price.
const EMPOWER_LEVEL = 30;
const EMPOWER_BONUS_SP = 15;
// box_uncommon/box_rare — BOX_DEF below. rece/recl — CRAFT_MATS' epic/
// legendary recipe scrolls. norm_stone — CRAFT_MATS' ordinary enhance stone.
const EMPOWER_COST = {
  box_uncommon: 10, box_rare: 5, rece: 100, recl: 30, norm_stone: 20,
};
// No more than EMPOWER_MAX empowerments total — the price ladder below has
// nothing past its last tier, and this is what the empower handler
// (server/handlers/skills.js) and the empower panel (js/ui.js) both gate on.
const EMPOWER_MAX = 30;

// Price scales in tiers by empowerment NUMBER (1-based — the 1st, 2nd, ...),
// not per-empowerment doubling: empowerments 1-4 cost the base price, 5-9
// cost ×2, 10-14 ×4, 15-19 ×8, 20-24 ×26, 25-30 ×40. Ranges are inclusive on
// both ends and cover every number up to EMPOWER_MAX; nothing exists past it.
const EMPOWER_TIERS = [
  { upTo: 4, mult: 1 },
  { upTo: 9, mult: 2 },
  { upTo: 14, mult: 4 },
  { upTo: 19, mult: 8 },
  { upTo: 24, mult: 26 },
  { upTo: EMPOWER_MAX, mult: 40 },
];
// `n` is the empowerment NUMBER (1-based), i.e. already empowers+1 — see
// empowerCostFor below for why the +1 happens there and not here.
function empowerMultFor(n) {
  for (const { upTo, mult } of EMPOWER_TIERS) if (n <= upTo) return mult;
  return EMPOWER_TIERS[EMPOWER_TIERS.length - 1].mult;
}
// `empowers` is the count BEFORE this empowerment (player.empowers/
// _lastStats.empowers) — the empowerment about to happen is empowers+1, coerced
// to a Number first (a non-numeric value here, e.g. a string surviving from
// an old save, would silently break the tier lookup: "4"+1 is the string "41",
// not 5). Single source both sides read (the empower handler,
// server/handlers/skills.js, and js/ui.js's empower panel) so the cost shown
// can never drift from what actually gets charged.
function empowerCostFor(empowers) {
  const n = Math.max(0, Math.floor(Number(empowers)) || 0);
  const mult = empowerMultFor(n + 1);
  const out = {};
  for (const [id, need] of Object.entries(EMPOWER_COST)) out[id] = need * mult;
  return out;
}

// Skill points a character's level alone is worth — a flat 3 per level. An
// empowerment does not touch the level (it only grants bonusSP), so nothing
// bends this curve any more. Both client (getAvailableSkillPoints,
// js/player.js) and server (_sanitizeSavedStats' upgrades budget,
// server/anticheat.js) call this so the two can't drift apart — same
// reasoning as xpToNext above.
function skillPointBudget(lvl) {
  const L = Math.max(1, Math.floor(lvl) || 1);
  return L * 3;
}

// ── Skill point accounting ──────────────────────────────────────────────────
// Three fields decide how many stat points (Улучшения) a character has, and
// every one of them is read through the functions below so client and server
// can never disagree on the answer:
//
//   skillPointBudget(lvl)  what the level curve is worth right now
//   bonusSP                permanently GRANTED extra points — the flat
//                          EMPOWER_BONUS_SP per empowerment, plus whatever the
//                          GRAM shop/admin handed out
//   keptSP                 points already COMMITTED to upgrades that a level
//                          reset carried across
//
// keptSP is legacy. The only thing that ever reset a character's level while
// keeping the upgrades it had paid for was Перерождение, the feature
// Усиление replaced — an empowerment leaves the level alone, so nothing sets
// keptSP above 0 any more. It is still read, and still subtracted from BOTH
// sides of the sum below (the carried spend does not count against the
// player, and neither does the part of the level curve that pays for it), so
// records written while Перерождение was live keep adding up instead of
// failing the anti-cheat ceiling and losing their upgrades map.
function spentSkillPoints(upgrades) {
  if (!upgrades || typeof upgrades !== 'object') return 0;
  return Object.values(upgrades)
    .reduce((sum, v) => sum + Math.max(0, Math.floor(Number(v)) || 0), 0);
}

// Points the character may still spend — the one answer both the panel
// (getAvailableSkillPoints, js/player.js) and the purchase (the spendUpgrade
// handler, server/handlers/skills.js) are computed from.
function availableSkillPoints(st) {
  if (!st) return 0;
  const bonus  = Math.max(0, Math.floor(Number(st.bonusSP)) || 0);
  const spent  = spentSkillPoints(st.upgrades);
  // Never above what is actually committed: a reset empties the upgrades map,
  // and the commitment it was carrying goes with it (resetUpgrades clears the
  // field, _sanitizeSavedStats clamps it, and this is the third line of
  // defence — a stale keptSP must not become spendable capacity).
  const kept   = Math.min(Math.max(0, Math.floor(Number(st.keptSP)) || 0), spent);
  const budget = skillPointBudget(st.lvl);
  return Math.max(0, bonus + Math.max(0, budget - kept) - (spent - kept));
}

// The most a legitimate upgrades map can add up to: the curve, the granted
// bonus and the carried commitment. Only _sanitizeSavedStats' budget check
// uses this — spending is gated by availableSkillPoints above.
function skillPointCeiling(st) {
  if (!st) return 0;
  return skillPointBudget(st.lvl)
    + Math.max(0, Math.floor(Number(st.bonusSP)) || 0)
    + Math.max(0, Math.floor(Number(st.keptSP)) || 0);
}

// ── Legacy records: Перерождение ────────────────────────────────────────────
// Усиление replaced Перерождение, which reset the character's level. Two
// one-time repairs below carry those accounts forward. Both are run at login,
// on the STORED record, before anything else reads it (see the auth handler,
// server/handlers/auth.js).
//
// _LEGACY_REBIRTH_BONUS_SP is the flat reward Перерождение paid, frozen here
// as the historical number this arithmetic has to undo. It is deliberately
// NOT EMPOWER_BONUS_SP: retuning what an empowerment is worth today must not
// change how a record written years ago is read.
const _LEGACY_REBIRTH_BONUS_SP = 15;

// Сам счётчик здесь не мигрируется. Перерождение хранило его в `rebirths`,
// лестница цен читает `empowers`, и это одна и та же тальи — переродившийся
// четыре раза находится на четырёх усилениях. В Postgres это делает
// переименование колонки (server/db/migrations/016_empowers.sql), а записи из
// Mongo переносит ETL (dev/etl.js) — оба переносят ЗНАЧЕНИЕ, а не имя, и
// обоим не нужна функция, которую пришлось бы звать на каждом логине.

// The skill points. Records written before keptSP existed had Перерождение
// bank the kept spend into bonusSP instead. Everything above the flat
// _LEGACY_REBIRTH_BONUS_SP per reset that is currently committed to upgrades
// was banked spend, so it moves into keptSP where it belongs; the flat
// rewards, and any shop/admin grant that isn't sitting in the upgrades map,
// stay spendable. The sum of the two fields is unchanged, so the anti-cheat
// ceiling a legacy record already passed still covers it.
//
// Reads `rebirths`, not `empowers`: it runs on the raw stored record, and the
// count it needs is the number of LEVEL RESETS that banked points, which is
// exactly what the old field holds. Empowerments bank nothing.
//
// Returns null when there is nothing to do, so callers can skip the write.
// Idempotent by construction: a record that carries a keptSP field at all —
// including keptSP:0 — is never touched again.
function migrateKeptSP(st) {
  if (!st || typeof st !== 'object') return null;
  if (st.keptSP != null) return null;
  const rebirths = Math.max(0, Math.floor(Number(st.rebirths)) || 0);
  const bonusSP  = Math.max(0, Math.floor(Number(st.bonusSP)) || 0);
  if (rebirths <= 0) return { keptSP: 0, bonusSP };
  const banked = Math.max(0, Math.min(spentSkillPoints(st.upgrades),
    bonusSP - _LEGACY_REBIRTH_BONUS_SP * rebirths));
  return { keptSP: banked, bonusSP: bonusSP - banked };
}

// Gold drop: 30% chance for regular enemies, 100% (guaranteed) for bosses —
// the roll only gates WHETHER gold drops, the amount is always goldAtLevel().
function calcGoldDrop(enemy) {
  // Сотрудничество (Coop) grants no gold at all, boss included — its only
  // rewards are the flat COOP_LIBERTY_CHANCE Liberty roll on a regular kill
  // (server/index.js's attack/skillAttack handlers) and the boss's own fixed
  // 1 bless_stone + 100 Liberty payout (_coopBossTrackKill).
  if (enemy.arm === 'coop') return 0;
  // Подземелье опыта — только опыт (XPD_*).
  if (enemy.xpDungeon) return 0;
  // Подземелье: у каждого лича своё золото (DUNGEON_LICH: командир 500,
  // остальные 300) — его и обещает окно монстров. Формула уровня давала
  // goldAtLevel(DUNGEON_LVL) = 50 вместо них.
  const g = (enemy.dungeon && enemy.gold > 0) ? enemy.gold : goldAtLevel(enemy.rlvl || 1);
  if (enemy.isBoss) return g;
  return Math.random() > 0.30 ? 0 : g;
}

// ── Where a floor's drop chances stop growing ───────────────────────────────
// Every drop chance in the corridors climbs with the room's LOCAL level (the
// 1..roomsInArm position inside its own arm — armLocalLevel below): gear,
// keys, enchant stones and the recipe multiplier all compound per level. Past
// this local level they stop: the 13th room of a floor and every room after
// it on that same floor roll one and the same chance.
//
// Local, not global, so the cap lands in the same place on every floor —
// global levels 13 (arm 1), 33 (arm 2), 53 (arm 3) and 73 (arm 4), each of
// them ARM_OFFSETS[arm - 1] + 13. The last rooms of a floor are still the
// better place to farm than the first ones (the arm multiplier and the rarity
// tier are unchanged), they just no longer keep pulling ahead of room 13.
const DROP_GROWTH_MAX_ROOM_LEVEL = 13;
// Local room level as the drop formulas below see it: real position, capped.
function dropGrowthRoomLevel(localLvl) {
  return Math.min(DROP_GROWTH_MAX_ROOM_LEVEL, Math.max(1, localLvl || 1));
}
// Same cap expressed as a GLOBAL monster level, for the one drop curve that
// is written against global levels rather than local ones
// (itemDropChanceAtLevel). Rarity is still picked from the monster's REAL
// level — only the growth inside the tier freezes — so the 14th-20th rooms of
// a floor keep dropping their own tier, at room 13's chance.
function dropGrowthLevel(lvl) {
  lvl = Math.max(1, lvl || 1);
  return Math.min(lvl, ARM_OFFSETS[armIndexForLevel(lvl) - 1] + DROP_GROWTH_MAX_ROOM_LEVEL);
}

// Equipment (gear) drop: which RARITY drops is decided by the level — 1-10
// is common-only (a gearless-start on-ramp), then arm ranges the same as
// before (each arm from 11 onward = one rarity tier).
const COMMON_ITEM_MAX_LEVEL = 10;
const BOSS_ITEM_DROP_MULT  = 20;
// ── Множитель шансов дропа снаряжения ────────────────────────────────────────
// «Сделай только на экипировки такие шансы» — владелец: ÷2.5 только у
// бросков снаряжения с монстров (обычный дроп в коридорах, снаряжение зон и
// Мира/Трона, уникальное оружие Фарм зоны 2, часть сета с Владыки
// Подземелья). Материалы, камни, ключи, книги, рецепты, руда, сундуки и
// валюты — без него. Сервер: server/game/loot.js, server/handlers2/world.js;
// клиент — таблицы дропа (_pctSmall / _pctText с 'gear', js/ui.js).
// «Увеличь шанс выпадения экипировки в 2 раза» — владелец: ×2 к прежнему.
const GEAR_DROP_MULT = 2 / 2.5;
function itemRarityForLevel(lvl) {
  lvl = Math.max(1, lvl || 1);
  if (lvl <= COMMON_ITEM_MAX_LEVEL) return 'common';
  if (lvl <= ARM_OFFSETS[1]) return 'uncommon';
  if (lvl <= ARM_OFFSETS[2]) return 'rare';
  if (lvl <= ARM_OFFSETS[3]) return 'epic';
  return 'legendary';
}
// The level each rarity tier starts at — used both to know how far into its
// own tier a level is (for the within-tier growth below) and to chain the
// ×5 step-down between tiers.
const _ITEM_RARITY_ORDER = ['common', 'uncommon', 'rare', 'epic', 'legendary'];
function _itemTierMinLevel(rarity) {
  if (rarity === 'common')    return 1;
  if (rarity === 'uncommon')  return COMMON_ITEM_MAX_LEVEL + 1;
  if (rarity === 'rare')      return ARM_OFFSETS[1] + 1;
  if (rarity === 'epic')      return ARM_OFFSETS[2] + 1;
  return ARM_OFFSETS[3] + 1; // legendary
}
// Equipment (gear) drop: within a rarity tier the chance climbs from that
// tier's starting value up to the same ceiling a flat +0.1 percentage-point-
// per-level step would have reached by the tier's last level — BUT smoothly
// (geometric interpolation), not linearly. A flat +0.1pp step made sense for
// the common tier (which starts at 0.1%) but produced a ~25x jump within the
// first level or two of entering uncommon/rare/epic/legendary, since those
// tiers start at a tiny fraction of a percent (1/5th of the previous tier's
// start, see ITEM_TIER_STEPDOWN) — the additive step completely dwarfed the
// starting value instead of gradually building on it. Boss kills still get a
// flat ×20 on top.
const ITEM_DROP_GROWTH_PCT = 0.1;     // percentage points per level — only used to derive each tier's END value (as if linear), not the actual per-level step anymore
const ITEM_TIER_STEPDOWN   = 5;       // each new tier starts at (prev tier start) / 5
function _itemTierStartChancePct(rarity) {
  let pct = ITEM_DROP_GROWTH_PCT; // common tier starts at level 1's value: 0.1%
  for (let i = 0; i < _ITEM_RARITY_ORDER.indexOf(rarity); i++) pct /= ITEM_TIER_STEPDOWN;
  return pct;
}
// Extra multiplier applied uniformly across one rarity's whole curve (start
// AND end alike), on top of the geometric chain above — a knob for tuning a
// single tier's overall drop rate without disturbing the /5 step-down chain
// the other tiers derive their own start from.
const _ITEM_TIER_EXTRA_MULT = { uncommon: 0.1 };
// Last level still inside a given tier (one level before the next tier's
// _itemTierMinLevel, or the world's max level for legendary).
function _itemTierMaxLevel(rarity) {
  const idx = _ITEM_RARITY_ORDER.indexOf(rarity);
  if (idx >= _ITEM_RARITY_ORDER.length - 1) return MAX_MONSTER_LEVEL;
  return _itemTierMinLevel(_ITEM_RARITY_ORDER[idx + 1]) - 1;
}
function itemDropChanceAtLevel(lvl) {
  lvl = Math.max(1, lvl || 1);
  const rarity = itemRarityForLevel(lvl);
  const tierMin = _itemTierMinLevel(rarity);
  const tierMax = _itemTierMaxLevel(rarity);
  const startPct = _itemTierStartChancePct(rarity);
  const endPct = startPct + ITEM_DROP_GROWTH_PCT * (tierMax - tierMin);
  const span = Math.max(1, tierMax - tierMin);
  // The curve is walked with the CAPPED level (dropGrowthLevel above): the
  // rarity, the tier and its endpoints all come from the monster's real
  // level, only how far along its tier the chance has climbed stops at the
  // 13th room of the floor. `frac` is clamped at 0 as well because a level
  // past the cap of a tier that starts later — legendary starts at 61 while
  // arm 4's cap is 73, so this never fires today, but a re-tuned ARM_OFFSETS
  // must not silently produce a negative fraction and a chance BELOW the
  // tier's own starting value.
  const frac = Math.min(1, Math.max(0, (dropGrowthLevel(lvl) - tierMin) / span));
  const pct = startPct * Math.pow(endPct / startPct, frac);
  return Math.min(100, pct * (_ITEM_TIER_EXTRA_MULT[rarity] || 1));
}


// ── Open-world corridors ──────────────────────────────────────────────────────
// The world is one continuous map: a central hub room (spawn + NPCs) with 4
// corridors radiating out. Each corridor is a straight, empty main path with
// rooms branching off in facing pairs (one on each side) at ARM_ROOM_PAIRS[i]
// evenly spaced positions — ARM_ROOM_COUNTS[i] = ARM_ROOM_PAIRS[i] * 2 rooms
// total for that corridor. Arms 1-3 (left/top/bottom) get 20 rooms each, arm
// 4 (right) gets 18 (it only has 2 species instead of 3) — MAX_MONSTER_LEVEL
// (78) is the sum of all 4. Global monster level is assigned by position:
// see ARM_OFFSETS below for where each arm's range starts. Each corridor
// reuses one of the FLOOR_ENEMIES pools/themes below (arm index = old
// "floor" number) so enemy stats/gold/xp/rarity scaling keeps its existing
// tuning per zone.
const ARM_NAMES = ['left', 'top', 'bottom', 'right'];
const ARM_ROOM_PAIRS  = [10, 10, 10, 9];                  // rooms-per-arm ÷ 2, indexed by armIdx-1
const ARM_ROOM_COUNTS = ARM_ROOM_PAIRS.map(p => p * 2);   // [20, 20, 20, 18]
const ARM_OFFSETS = [];                                   // global level right before each arm starts
for (let i = 0, sum = 0; i < ARM_ROOM_COUNTS.length; i++) { ARM_OFFSETS.push(sum); sum += ARM_ROOM_COUNTS[i]; }
const MAX_MONSTER_LEVEL = ARM_OFFSETS[ARM_OFFSETS.length - 1] + ARM_ROOM_COUNTS[ARM_ROOM_COUNTS.length - 1]; // 78
function roomsInArm(armIdx) { return ARM_ROOM_COUNTS[Math.min(ARM_ROOM_COUNTS.length, Math.max(1, armIdx || 1)) - 1]; }
function armIndexForLevel(lvl) {
  lvl = Math.max(1, lvl || 1);
  for (let i = 0; i < ARM_ROOM_COUNTS.length; i++) {
    if (lvl <= ARM_OFFSETS[i] + ARM_ROOM_COUNTS[i]) return i + 1;
  }
  return ARM_ROOM_COUNTS.length;
}
// Character level required to pass through each arm's hub door — a level-1
// player wandering straight into arm 3's monsters would just get shredded, so
// the entrance doubles as a gate. Порог — уровень самых младших монстров
// локации (местный уровень 1 → ARM_OFFSETS + 1): 1 / 21 / 41 / 61.
const ARM_LEVEL_REQ = { left: 0, top: ARM_OFFSETS[1] + 1, bottom: ARM_OFFSETS[2] + 1, right: ARM_OFFSETS[3] + 1 };

// ── Сезон 3: Новые классы ────────────────────────────────────────────────────
// A time-boxed points race. Every point is counted server-side only
// (savedData.seasonPoints2 is stripped from client saves the same way the
// balances are — see _sanitizeSavedStats) so the leaderboard the prizes are
// read off cannot be written to by the people competing on it.
//
// Season 2 scored itemization actions; Season 3 replaces that quest list
// with economy actions built around the game's biggest sinks and the two
// new classes' launch — buying and selling on the player market, buying in
// the GRAM shop, farming either farm zone, enhancing gear (now a flat rate,
// any slot, any rarity, any stone), and winning a tournament round. Kept in
// the same `seasonPoints2` field/`player_season` table as Season 2 — only
// the season NUMBER changes (CURRENT_SEASON, server/db/repos/progression.js)
// — so last season's already-paid totals never carry over as a head start.
// Сезон 4: гонка очков идёт, дата конца не назначена (0). Когда назначат —
// поставить её сюда: seasonActive() погаснет в этот момент, и
// distributeSeasonPrizes сработает сам. 3-й сезон кончился
// Date.UTC(2026, 9, 1, 15) — 1 Oct 2026, 18:00 MSK.
//
// Сезон 5 начался 1 Nov 2026 сразу после конца 4-го. Очки не переносятся:
// player_season хранит строку на (игрок, сезон), и новый номер
// (SEASON_NUMBER) просто начинает с пустых строк, а таблица 4-го сезона
// остаётся как была — по ней раздаются его награды. 5-й сезон кончается
// 1 декабря 2026 в 18:00 по Москве — в тот же час, что и 4-й.
//
// Сезон 6 «Новые облики, PvP-статы в экипировке и улучшение шмота звёздами»
// начался 1 декабря 2026 сразу после конца 5-го и идёт до 1 января 2027,
// 18:00 МСК. Задания и награды — те же, что в 5-м.
const SEASON_NUMBER = 6;
const SEASON4_END_AT = Date.UTC(2026, 10, 1, 15, 0, 0); // 1 Nov 2026, 18:00 MSK (UTC+3)
const SEASON5_END_AT = Date.UTC(2026, 11, 1, 15, 0, 0); // 1 Dec 2026, 18:00 MSK (UTC+3)
const SEASON_END_AT = Date.UTC(2027, 0, 1, 15, 0, 0);   // 1 Jan 2027, 18:00 MSK (UTC+3)
function seasonActive(now = Date.now()) { return !SEASON_END_AT || now < SEASON_END_AT; }

// ── Паки в магазине GRAM — до конца сезона ─────────────────────────────────
// Паки, вернувшиеся в магазин (pkg1-pkg600, Допы, наборы Усиления — у них в
// описании untilSeasonEnd), продаются, пока идёт сезон, и уходят вместе с
// ним. Одна функция на сервер и клиент: сервер по ней отказывает в покупке
// (buyPackage, server/db/repos/shop.js), клиент — прячет карточки и вкладки и
// показывает отсчёт (окно при входе, строка в магазине).
// Привязано к концу 4-го сезона, а не к SEASON_END_AT: паки ушли вместе с
// 4-м сезоном и в 5-м не продаются.
const SHOP_PACKS_END_AT = SEASON4_END_AT;
function shopPackOn(pkg, now = Date.now()) {
  return !pkg || !pkg.untilSeasonEnd || !SHOP_PACKS_END_AT || now < SHOP_PACKS_END_AT;
}
// Письмо-подарок (claimMailBonus) было акцией 3-го сезона и закрыто вместе с
// ним — к сезону 4 не относится.
const MAIL_BONUS_END_AT = Date.UTC(2026, 9, 1, 15, 0, 0);
function mailBonusOn(now = Date.now()) { return now < MAIL_BONUS_END_AT; }

// ── Заточка (enhance) ────────────────────────────────────────────────────
// Flat now, on purpose: any item, any rarity, any stone (normal or safe),
// as long as the roll actually succeeded — a miss costs the stone and pays
// nothing, the task is to enhance, not to attempt. Season 2's slot/rarity/
// stone-type table is gone; every successful enhance is worth the same.
const SEASON_ENHANCE_POINTS = 0;   // Сезон 4: задание снято

// ── Вторая профессия ──────────────────────────────────────────────────────
// Crafting (successfully) an advanced skill book — craftAdvSkillBook,
// server/index.js.
const SEASON_ADV_BOOK_POINTS = 0;  // Сезон 4: задание снято

// ── Сжигание ──────────────────────────────────────────────────────────────
// Books (skill/passive/advanced-skill — all stackable materials): a flat
// rate per copy burned, regardless of which book it is.
const SEASON_BOOK_BURN_POINTS = 60;

// ── Разбор ────────────────────────────────────────────────────────────────
// Gear disassembly (Персонаж → Разбор): destroys the item outright and pays
// a random amount of Liberty (nexum) from an inclusive [min, max] range that
// depends only on rarity. Common is not listed — it cannot be disassembled.
// Легендарное — 30-50, но не части Уникальных сетов, не уникальное оружие
// (uq_*) и не крылья
// (disassembleRangeOf ниже): за них 30-50 Либерти — это ловушка для того,
// кто нажал «выбрать все легендарные».
const DISASSEMBLE_LIBERTY = { uncommon: [1, 2], rare: [5, 10], epic: [20, 30], legendary: [30, 50] };
// Руны — своя шкала: они куются из руды и стоят заметно дороже снаряжения.
const DISASSEMBLE_RUNE_LIBERTY = {
  uncommon: [20, 30], rare: [100, 350], epic: [1000, 2000], legendary: [2000, 5000],
};
// Питомец — ровно треть Liberty, которую стоит его крафт (PET_CRAFT_RECIPES
// ниже, по редкости). Считается лениво: таблица рецептов объявлена позже.
function disassemblePetLiberty(rarity) {
  const rec = PET_CRAFT_RECIPES.find(r => r.rarity === rarity);
  if (!rec || !(rec.nexumCost > 0)) return null;
  const v = Math.round(rec.nexumCost / 3);
  return [v, v];
}
// Сколько даёт разбор этого предмета: [min, max] или null — «не разбирается».
// Одна функция на сервер (repos/progression.js) и на панель (js/ui.js).
// Помощник не разбирается (продаётся на рынке), стопки — тоже (книги,
// материалы, скины).
function disassembleRangeOf(it) {
  if (!it || it.slot === 'helper' || it.stackable) return null;
  if (it.slot === 'pet') return disassemblePetLiberty(it.rarity);
  if (it.slot === 'rune') return DISASSEMBLE_RUNE_LIBERTY[it.rarity] || null;
  if (it.rarity === 'legendary') {
    if (it.slot === 'wings' || it.uniqueSet) return null;
    // Сервер передаёт только id из каталога — уникальность сета смотрим в ITEM_DEF.
    const id = it.id || it.itemId;
    const def = id ? ITEM_DEF.find(d => d.id === id) : null;
    // uq_* — уникальное оружие («…первых», «…бездны»): тоже не за 30-50.
    if (!def || def.uniqueSet || def.slot === 'wings' || /^uq_/.test(def.id)) return null;
  }
  return DISASSEMBLE_LIBERTY[it.rarity] || null;
}
// Сколько предметов можно разобрать одним нажатием «Разобрать выбранные».
const DISASSEMBLE_BATCH_MAX = 100;

// Разбор легендарной книги (книги продвинутых навыков, book_adv_*): книга
// уничтожается, взамен BOOK_DISASSEMBLE_OUT случайных обычных книг — из
// всех книг навыков и пассивок, любого класса, каждая брошена отдельно
// (могут выпасть и две одинаковые). Считает сервер (repos/progression.js,
// disassembleBooks), панель разбора только показывает.
const BOOK_DISASSEMBLE_OUT = 2;
function isLegendaryBook(id) {
  const d = CRAFT_MATS.find(m => m.id === id);
  return !!d && !!d.advSkillKey && d.rarity === 'legendary';
}
function bookDisassemblePool() {
  return CRAFT_MATS.filter(m => (m.skillKey || m.passiveId) && !m.advSkillKey && m.rarity !== 'legendary');
}

// ── Приведи друга ─────────────────────────────────────────────────────────
// Bringing in a player who then reaches SEASON_REF_LEVEL. Paid to the
// REFERRER, once per invited friend ever — the claim flips a flag on the
// friend's own document, so it cannot be collected twice by relogging, and
// it lands whether or not the referrer happens to be online at the time.
// Unchanged from Season 1.
// Entering a scheduled event, and winning one. Read by mode-rewards.js and
// shipped in seasonState so the season panel can name them alongside every
// other source. Sized against their neighbours: below the referral bonus for
// turning up, between the advanced book and an empowerment for taking the win.
// Сезон 4: эти задания сняты — очки 0, addSeasonPoints ничего не пишет.
const SEASON_EVENT_POINTS = 0;
const SEASON_EVENT_WIN_POINTS = 0;
const SEASON_REF_POINTS = 0;
const SEASON_REF_LEVEL  = 20;

// ── Усиление ──────────────────────────────────────────────────────────────
const SEASON_EMPOWER_POINTS = 0;   // Сезон 4: задание снято

// ── Покупка в магазине ────────────────────────────────────────────────────
// Any GRAM shop purchase (server/shop.js's _GRAM_SHOP_PKGS — packages, pets,
// the season ticket, ...), not the player-to-player market. Points scale
// with what was actually paid, floored to whole GRAM — a purchase under 1
// GRAM earns nothing, 1 earns SEASON_SHOP_POINTS_PER_GRAM, 2 earns double,
// and so on.
const SEASON_SHOP_POINTS_PER_GRAM = 0; // Сезон 4: задание снято
function seasonShopPoints(price) {
  return Math.max(0, Math.floor(Number(price) || 0)) * SEASON_SHOP_POINTS_PER_GRAM;
}

// ── Рынок игроков ─────────────────────────────────────────────────────────
// Season 3's headline new sources: BOTH sides of a market trade score,
// scaled by the GRAM that actually moved — awarded inside market.buy()
// (server/db/repos/market.js) in the same transaction as the trade itself.
// Unlike seasonShopPoints above, price is NOT floored to a whole GRAM first
// — a lot of real market listings sit well under 1 GRAM (0.1, 0.2, ...), and
// flooring the price before multiplying zeroed every one of them out, no
// matter how many actually sold. addSeasonPoints itself still floors the
// final POINTS total to a whole number before writing it (player_season.
// points is bigint), so a 0.1-GRAM sale (perGram 10) correctly nets exactly
// 1 point rather than being silently discarded.
// Сезон 4: постоянная награда — только покупка, +10 за каждый GRAM.
const SEASON_MARKET_BUY_POINTS_PER_GRAM = 10;
const SEASON_MARKET_SELL_POINTS_PER_GRAM = 0;
// Снежинки «Мороза» — очки сезона за каждую ЗАРАБОТАННУЮ в активностях:
// снеговик, событие «Снеговики», задания «Мороза» (repos/frost.js earned).
// Награда за место в рейтинге мороза и купленные на маркете — не считаются.
const SEASON_SNOWFLAKE_POINTS = 1;
function seasonMarketPoints(price, perGram) {
  return Math.max(0, Number(price) || 0) * perGram;
}

// ── Турнир ────────────────────────────────────────────────────────────────
// Per ROUND won — every round of the bracket is a single 1v1, so "per
// opponent" and "per round win" are the same count here. Paid to the winner
// only, awarded from server/game/tournament.js's _trPayRoundReward through
// the same socket.data._seasonAward* closure factory mode-rewards.js already
// built for death-battle's entry/win points.
// Сезон 5: +50 за каждый выигранный бой, а победа в гранд-финале (она же
// победа в турнире) — 100 вместо 50.
const SEASON_TOURNAMENT_WIN_POINTS = 50;
const SEASON_TOURNAMENT_FINAL_POINTS = 100;

// ── Фарм-зоны ─────────────────────────────────────────────────────────────
// Repeatable: kill the target count in a zone, then press the claim button
// (seasonClaimFarmKills, server/handlers2/progression.js) to convert the
// completed cycles into season points — the button is what actually credits
// them, not the kill count on its own, so a kill made after the season ends
// cannot slip in under the wire and a claim only ever pays for cycles
// finished while the season was still running (claimFarmKillPoints itself
// checks seasonActive()). Progress lives in player_season.quests (jsonb;
// unused since Season 1) rather than a new column, keyed 'farmKills' /
// 'farm2Kills'. Kill counting itself (bumpFarmKill) happens unconditionally
// in the same transaction as the kill (server/handlers2/world.js's onKill),
// same as every other per-kill counter in this file.
const SEASON_FARM_KILL_TARGET = 5000;
const SEASON_FARM_KILL_POINTS = 10;
const SEASON_FARM2_KILL_TARGET = 5000;
const SEASON_FARM2_KILL_POINTS = 15;
// "Фарм зона 2" as players see it (hub teleport label farmHighLbl) — NOT the
// same zone as farm2 just above, which is actually the Элитная фарм-зона
// under an old internal name (see the "ВНИМАНИЕ ПРО ИМЕНА" comment at this
// zone's own tuning block further down). This zone's kills were never
// credited toward season points at all — world.js's onKill only recognized
// `result.farmZone`/`result.farmZone2`, with no branch for `result.farmHigh`
// even though Room.js already returns it on every kill — so the points
// scale from the same 10/15 (regular/elite) progression: elite already
// costs the same 5000 kills as regular for +5 more per cycle, and this zone
// is higher-level than both, so it continues that at +5 again.
const SEASON_FARM_HIGH_KILL_TARGET = 5000;
const SEASON_FARM_HIGH_KILL_POINTS = 20;

// ── Элитный монстр сезонных крыльев ─────────────────────────────────────────
// Один на весь сервер: появляется в любой открытой локации на месте обычного
// монстра 1-45 уровня (где — решает случай), живёт, пока его не убьют, и
// следующий приходит через 60-70 минут после смерти. В 3 раза крупнее
// обычного монстра, ровно 100 000 здоровья, и шанс каждого броска его
// дропа — x10 к шансу обычного монстра той же зоны (server/game/elite.js,
// Room.spawnEliteMonster).
// ── Элитный монстр на споте ─────────────────────────────────────────────────
// «Сделай чтоб на спотах любой монстр мог становится Элитным, у него здоровье
// х100, шанс дропа и опыта х10 шанс появления 2%». Не путать с элитным
// событием ниже (один на сервер, по расписанию): этот — любой обычный монстр
// спота (у которого есть e.spot, не босс), и решается это каждый раз, когда
// он появляется или возрождается (Room._rollSpotElite). Опыт ×10 — к опыту
// монстра, дроп ×10 — к шансу каждого броска его таблицы (rollLoot,
// server/handlers2/world.js). Золото и прочее — как у обычного.
// «Сделай чтоб монстры на спотах появлялись в 2 раза быстрее»: обычный
// монстр спота (e.spot, не босс) возрождается через SPOT_RESPAWN_S секунд
// вместо прежних 12 (Room.js, ветка возрождения в тике). Боссы спотов — по
// своим таймерам, монстры со своим respawnS (Подземелье опыта) — по своему.
const SPOT_RESPAWN_S = 6;

// Позже: «Снизь шанс появления элитных монстров в 10 раз» — 2% → 0,2%.
const SPOT_ELITE_CHANCE = 0.002;
const SPOT_ELITE_HP_MULT = 100;
const SPOT_ELITE_XP_MULT = 10;
const SPOT_ELITE_DROP_MULT = 10;
const SPOT_ELITE_SIZE_MULT = 1.5;
// Снежинка с элитного монстра на споте — 1 шт. с этим шансом (handlers2/world.js rollLoot).
const SPOT_ELITE_SNOW_CHANCE = 0.05;

const ELITE_MOB_HP = 100000;
const ELITE_MOB_SIZE_MULT = 3;
const ELITE_MOB_DROP_MULT = 10;
// Где может появиться: в любой открытой локации (коридоры, Фарм-зоны и их
// сезонные крылья), на месте обычного монстра уровня 1-45 — его вид и уровень
// элитный и берёт (см. ELITE_FLOORS, server/game/elite.js).
const ELITE_MOB_LVL_MIN = 1;
const ELITE_MOB_LVL_MAX = 45;
// GRAM за убийство элитного монстра — гарантированно, убийце (не группе).
const ELITE_MOB_GRAM = 1;
const ELITE_MOB_RESPAWN_MIN_MS = 60 * 60 * 1000;
const ELITE_MOB_RESPAWN_MAX_MS = 70 * 60 * 1000;
// Когда элитный монстр вообще появляется: только 13 октября 2026 по Москве
// (UTC+3, без перехода на летнее время), с 00:00 до 23:59. Вне окна его нет,
// а живой к концу окна — исчезает. [START, END) в мс UTC.
const ELITE_EVENT_START_AT = Date.UTC(2026, 9, 12, 21, 0, 0); // 13.10.2026 00:00 МСК
const ELITE_EVENT_END_AT   = Date.UTC(2026, 9, 13, 21, 0, 0); // 14.10.2026 00:00 МСК
function eliteEventOn(now = Date.now()) {
  return now >= ELITE_EVENT_START_AT && now < ELITE_EVENT_END_AT;
}

// ── Снеговик (событие «Мороз») ────────────────────────────────────────────
// Элитный монстр-снеговик: один на весь сервер, только в городе (хаб);
// следующий — через SNOWMAN_RESPAWN_MIN/MAX_MS
// после смерти прошлого.
// Здоровье SNOWMAN_HP, любой удар по нему — ровно 1 урона (обычный, навык,
// крит — неважно), поэтому добить его может только толпа. Сам не бьёт и не
// ходит. Каждый, кто ударил хотя бы раз, получает SNOWMAN_ICE_HIT снежинок
// (предмет `snowflake`) в рюкзак, добивший — SNOWMAN_ICE_KILL (вместо, а не
// сверх). Снежинки сдаются в Кодекс: три набора snow_atk / snow_def / snow_hp
// (GEM_CODEX). Рейтинг мороза — по всем заработанным (frost_rating.ice_total),
// сдача в кодекс места в рейтинге не отнимает.
// Логика — server/game/snowman.js, Room.spawnSnowman, repos/frost.js.
// «Сделай чтоб снеговик появлялся только в городе и увеличь здоровье до 2000».
const SNOWMAN_HP = 2000;
const SNOWMAN_ICE_HIT = 1;
const SNOWMAN_ICE_KILL = 5;
const SNOWMAN_RESPAWN_MIN_MS = 40 * 60 * 1000;
const SNOWMAN_RESPAWN_MAX_MS = 60 * 60 * 1000;

// ── Снеговики (ежедневное событие) ─────────────────────────────────────────
// Каждый день в SNOW_RUSH_HOUR_MSK по Москве на SNOW_RUSH_FLOOR (Локация 1 ур.
// — туда может зайти любой) встают SNOW_RUSH_COUNT маленьких снеговиков на
// SNOW_RUSH_MS. У каждого SNOW_RUSH_HP ударов, любой удар — 1 урона (как у
// большого снеговика: сила персонажа не решает, решает скорость). Убитого
// заменяет новый в другом месте. Счёт — сколько добил; по окончании первые
// места получают снежинки (SNOW_RUSH_PRIZES), всем добившим хотя бы одного —
// SNOW_RUSH_PARTICIPANT. Логика — server/game/snowrush.js.
const SNOW_RUSH_DAYS_MSK = [0, 1, 2, 3, 4, 5, 6];
const SNOW_RUSH_HOUR_MSK = 16;
const SNOW_RUSH_MS = 5 * 60 * 1000;
const SNOW_RUSH_COUNT = 100;
const SNOW_RUSH_HP = 10;
const SNOW_RUSH_FLOOR_KEY = 'left';
const SNOW_RUSH_PRIZES = [
  { from: 1, to: 1,  qty: 30 },
  { from: 2, to: 3,  qty: 20 },
  { from: 4, to: 10, qty: 10 },
];
const SNOW_RUSH_PARTICIPANT = 2;
function snowRushPrize(rank) {
  const p = SNOW_RUSH_PRIZES.find(x => rank >= x.from && rank <= x.to);
  return p ? p.qty : SNOW_RUSH_PARTICIPANT;
}
// ── Задания «Мороза» (окно «Мороз», repos/frosttasks.js) ───────────────────
// Ежедневные засчитываются сами (день — по МСК, seasonDayKey), награду игрок
// забирает кнопкой:
//   tg_msg    — написать в чат LIBERTY 🗽 (Telegram-группа, FROST_TG_CHAT;
//               видит игровой бот, server/routes/tg-webhook.js)
//   tg_react  — (убрано) реакция в том же чате
//   sticker   — показать стикер в игре (handlers2/world.js 'sticker')
//   show_item — показать вещь в игровом чате (handlers2/social.js 'chat')
// Еженедельные (неделя — с понедельника МСК, seasonWeekKey): ссылка на свой
// комментарий с упоминанием LIBERTY в соцсети И фото (скриншот) этого
// комментария. Комментарий — под постом по теме: Mini Apps, крипта, игры.
// Проверяет админ кнопкой в Telegram (server/snow-proof-cards.js): ему
// приходит фото с подписью и ссылкой. Принято — награда сразу, отклонено —
// можно прислать заново. hosts — допустимые сайты ссылки.
const FROST_TG_CHAT = 'libbchat';
const FROST_TASK_URL_MAX = 300;
// Фото сжимается на клиенте до JPEG; сокет пропускает пакет до 512 КБ (app.js
// maxHttpBufferSize), base64 раздувает на треть.
const FROST_TASK_PHOTO_MAX = 360 * 1024;
const FROST_TASKS = [
  { id: 'tg_msg',    kind: 'daily',  reward: 3,  name: 'Написать в чат LIBERTY 🗽' },
  // Убрано (retired): не показывается и не выдаётся. Строка остаётся, чтобы
  // номера заданий в кнопках админа (snow-proof-cards) не сдвинулись.
  { id: 'tg_react',  kind: 'daily',  reward: 3,  name: 'Реакция в чате LIBERTY 🗽', retired: true },
  { id: 'sticker',   kind: 'daily',  reward: 3,  name: 'Стикер в игре' },
  { id: 'show_item', kind: 'daily',  reward: 3,  name: 'Показать вещь в игровом чате' },
  { id: 'cm_x',      kind: 'weekly', reward: 10, name: 'Комментарий в X (Twitter)', hosts: ['x.com', 'twitter.com'] },
  { id: 'cm_yt',     kind: 'weekly', reward: 10, name: 'Комментарий на YouTube',    hosts: ['youtube.com', 'youtu.be'] },
  { id: 'cm_fb',     kind: 'weekly', reward: 10, name: 'Комментарий в Facebook',    hosts: ['facebook.com', 'fb.com', 'fb.watch'] },
  { id: 'cm_tg',     kind: 'weekly', reward: 10, name: 'Комментарий в Telegram',    hosts: ['t.me', 'telegram.me'] },
  // Покупки скинов (gachaRoll, handlers2/skins.js) — отмечаются сами. Новые —
  // в конец списка: номер задания стоит в кнопках админских карточек.
  { id: 'buy_lib',   kind: 'daily',  reward: 10,  name: 'Купить скин за Liberty' },
  { id: 'buy_gram',  kind: 'daily',  reward: 10,  name: 'Купить скин за GRAM' },
  { id: 'gram10',    kind: 'weekly', reward: 100, target: 10, skin: 'gram', name: 'Купить 10 скинов за GRAM' },
  // Крутка скинов в магазине снежинок (frostShopBuy, handlers2/progression.js).
  { id: 'buy_snow',  kind: 'daily',  reward: 10,  name: 'Купить скин за снежинки' },
];
function frostTask(id) { const t = FROST_TASKS.find(x => x.id === id); return t && !t.retired ? t : null; }
// Подходит ли ссылка заданию: http(s), сайт из hosts (и его поддомены).
function frostTaskUrlOk(id, url) {
  const task = frostTask(id);
  if (!task || !task.hosts || typeof url !== 'string' || url.length > FROST_TASK_URL_MAX) return false;
  let u; try { u = new URL(url.trim()); } catch (e) { return false; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  const h = u.hostname.toLowerCase();
  return task.hosts.some(x => h === x || h.endsWith('.' + x)) && (u.pathname.length > 1 || u.search.length > 1);
}

// Магазин снежинок (окно «Мороз», repos/frost.js buy): снежинки из рюкзака
// меняются на товар. Цена — за одну штуку товара. Каждого товара — не больше
// FROST_SHOP_WEEK_LIMIT штук в неделю на игрока; неделя — с понедельника 00:00
// МСК (seasonWeekKey, как у магазина сезона).
//   item     — предмет в рюкзак (qty штук)
//   bonusSP  — очки навыков (bonus_sp, как у GRAM-магазина)
//   gacha    — бесплатная крутка баннера скинов ×1 (тот же бросок и гарант,
//              что за Liberty, только без списания Liberty)
const FROST_SHOP = [
  { id: 'frost_hero', price: 100, item: 'hero_stone', qty: 1, name: 'Героическая заточка' },
  { id: 'frost_sp',   price: 30,  bonusSP: 1,                name: 'Очко навыков' },
  { id: 'frost_spin', price: 50,  gacha: 'liberty',          name: 'Крутка скинов за Либерти' },
  { id: 'frost_bag',  price: 20,  item: 'liberty_bag', qty: 1, name: 'Мешок Либерти' },
];
const FROST_SHOP_WEEK_LIMIT = 2;
function frostShopOffer(id) { return FROST_SHOP.find(o => o.id === id) || null; }

// Ежедневная награда рейтинга мороза: каждый день в 00:00 МСК первые места
// рейтинга (frost_rating, тот же порядок, что в окне «Мороз») получают
// снежинки в рюкзак (полон — в frost_rating.pending, как за снеговика). В
// сам рейтинг они не идут: ice_total — только снеговики. Выдача —
// repos/frost.js payDaily, раз в сутки по таблице frost_daily_runs.
const FROST_DAILY_PRIZES = [
  { from: 1,  to: 1,  qty: 10 },
  { from: 2,  to: 10, qty: 5 },
  { from: 11, to: 20, qty: 1 },
];
function frostDailyPrize(rank) {
  const p = FROST_DAILY_PRIZES.find(x => rank >= x.from && rank <= x.to);
  return p ? p.qty : 0;
}

// ── Радиус АВТО в Мире ───────────────────────────────────────────────────
// Круг вокруг точки, где игрок встал (или включил АВТО): цель берётся только
// внутри него, а когда бить некого — персонаж возвращается в точку. Игрок
// выбирает радиус сам ползунком (долгое нажатие на АВТО, js/ui.js). В клетках
// (TILE); хранится в player_prefs.auto_radius, NULL — значит по умолчанию.
const AUTO_RADIUS_MIN = 3;
const AUTO_RADIUS_MAX = 20;
const AUTO_RADIUS_DEFAULT = 9;

// ── Сезон 4: ежедневные и еженедельные задания ──────────────────────────
// Счётчики живут в player_season.quests (строка 4-го сезона): d — день,
// w — неделя, у каждого свой ключ периода (seasonDayKey/seasonWeekKey, по
// Москве). Сменился ключ — счётчики с нуля. Очки начисляются сами в момент,
// когда счётчик дошёл до цели (bumpSeasonTask, progression.js), один раз за
// период. target у mbuy/msell — в GRAM.
const SEASON_DAILY_TASKS = [
  { id: 'chat',  target: 3,  points: 30 },   // сообщения в общий чат
  { id: 'mbuy',  target: 3,  points: 100 },  // купить на маркете на 3 GRAM
  { id: 'msell', target: 3,  points: 100 },  // продать на маркете на 3 GRAM
  { id: 'killDung', target: 20000, points: 50 },  // убить 20 000 монстров в Подземелье
  { id: 'killFarm2', target: 10000, points: 50 }, // убить 10 000 монстров в Элитной фарм-зоне (farm2)
];
const SEASON_WEEKLY_TASKS = [
  { id: 'kill1',    target: 100000, points: 300 },  // 1 этаж (левый коридор)
  { id: 'kill2',    target: 100000, points: 300 },  // 2 этаж (верхний коридор)
  { id: 'kill3',    target: 100000, points: 300 },  // 3 этаж (нижний коридор)
  { id: 'killFarm', target: 100000, points: 300 },  // фарм зона
  { id: 'killFarmHigh', target: 100000, points: 300 },  // фарм зона 2 (farmHigh)
  { id: 'potAtk',   target: 10,     points: 50 },   // скрафтить зелье атаки
  { id: 'tower',    target: 3,      points: 200 },  // участие в Кровавой Башне
  { id: 'boss',     target: 3,      points: 200 },  // удары по мировому боссу
];
// ── Сезон 4: магазин за очки сезона ──────────────────────────────────────
// Платится ТЕМИ ЖЕ очками, по которым идёт рейтинг (так решил владелец):
// покупка опускает игрока в таблице. Лимит — штук каждого товара за неделю
// (seasonWeekKey, по Москве), счётчик в player_season.quests.shop.
// items — что кладётся в инвентарь, sp — очки навыка (bonus_sp).
const SEASON_SHOP = [
  { id: 'bless', cost: 800,  limit: 10, items: [{ id: 'bless_stone', qty: 1 }] },
  { id: 'buffs', cost: 800,  limit: 10, items: [
    { id: 'bp_hp', qty: 1 }, { id: 'bp_exp', qty: 1 }, { id: 'bp_gold', qty: 1 },
    { id: 'bp_regen', qty: 1 }, { id: 'bp_atkspeed', qty: 1 }, { id: 'bp_atk', qty: 1 },
  ] },
  { id: 'boxU',  cost: 300,  limit: 10, items: [{ id: 'box_uncommon', qty: 1 }] },
  { id: 'boxR',  cost: 600,  limit: 10, items: [{ id: 'box_rare', qty: 1 }] },
  { id: 'sp',    cost: 1000, limit: 10, sp: 1 },
];

// Дата по Москве: 'YYYY-MM-DD'. Неделя — понедельник этой недели.
function seasonDayKey(now = Date.now()) {
  return new Date(now + MSK_OFFSET_H * 3600000).toISOString().slice(0, 10);
}
function seasonWeekKey(now = Date.now()) {
  const d = new Date(now + MSK_OFFSET_H * 3600000);
  const dow = (d.getUTCDay() + 6) % 7;            // 0 = понедельник
  return new Date(d.getTime() - dow * 86400000).toISOString().slice(0, 10);
}

// ── Рейтинг ───────────────────────────────────────────────────────────────
// Season 2's floor (5000) was sized against a much bigger economy — a single
// empowerment was worth a tenth of it. Season 3's actions are worth 2-100
// points each, so the floor drops to "has scored at all" instead of hiding
// the whole board from everyone but a handful of whales.
const SEASON_RATING_MIN_POINTS = 1;

// Places 1-20, all real money (USD), paid by hand — no GRAM conversion and
// no auto-credit (distributeSeasonPrizes skips any place whose entry here has
// no `gram` field, which is every entry this season; see that function's own
// comment). SEASON_PRIZES is the single source both the leaderboard-adjacent
// prize table and the "Итоги" screen read from — a place not listed here
// simply isn't paid.
const SEASON_PRIZES = [
  { place: 1,  usd: 100 },
  { place: 2,  usd: 50  },
  { place: 3,  usd: 50  },
  { place: 4,  usd: 10  }, { place: 5,  usd: 10 }, { place: 6,  usd: 10 }, { place: 7,  usd: 10 },
  { place: 8,  usd: 10  }, { place: 9,  usd: 10 }, { place: 10, usd: 10 },
  { place: 11, usd: 5   }, { place: 12, usd: 5  }, { place: 13, usd: 5  }, { place: 14, usd: 5  },
  { place: 15, usd: 5   }, { place: 16, usd: 5  }, { place: 17, usd: 5  }, { place: 18, usd: 5  },
  { place: 19, usd: 5   }, { place: 20, usd: 5  },
];
// ── Сезон 4: Баланс — награды прошлого (3-го) сезона ──────────────────────
// SEASON_PRIZES выше — таблица 3-го сезона в USDT. Победители забирают её
// сами, кнопкой в панели «Сезон» (claimSeasonPrize, progression.js), уже в
// GRAM по курсу 1 GRAM = 1.56 USDT. `gram` в SEASON_PRIZES намеренно не
// добавлен: тогда distributeSeasonPrizes начислял бы их фоном, без кнопки.
const PAST_SEASON = SEASON_NUMBER - 1;
// Сезон 4 платит так же: те же места и суммы (SEASON_PRIZES), в GRAM по
// курсу, кнопкой «Забрать» после конца сезона. Показывается последний
// завершённый сезон; забрать можно за любой завершённый из PRIZE_SEASONS.
const PRIZE_SEASONS = [3, 4, 5, 6];
function prizeSeasonShown(now = Date.now()) { return seasonActive(now) ? PAST_SEASON : SEASON_NUMBER; }
function prizeSeasonClaimable(season, now = Date.now()) {
  return PRIZE_SEASONS.includes(season) && (season < SEASON_NUMBER || !seasonActive(now));
}
// Курс GRAM к USDT — свой у каждого сезона: 3-й платили по 1.56, 4-й и
// дальше — по 1.3 (решение владельца). Курс сезона, которого нет в таблице,
// — GRAM_USDT_RATE.
const GRAM_USDT_RATE = 1.3;
// 5-й и 6-й — 1 USDT = 1 GRAM (решение владельца). Кто забрал награду 5-го
// по прежнему курсу 1.3, получает доплату той же кнопкой (claimSeasonPrize).
const SEASON_GRAM_USDT_RATE = { 3: 1.56, 4: 1.3, 5: 1, 6: 1 };
function seasonGramRate(season) { return SEASON_GRAM_USDT_RATE[season] || GRAM_USDT_RATE; }
function seasonPrizeGram(usd, season = SEASON_NUMBER) {
  return Math.round((Number(usd) || 0) / seasonGramRate(season) * 100) / 100;
}
// Сезоны, награды которых начисляются сами, без кнопки «Забрать»
// (distributeSeasonPrizes, server/workers.js). 4-й — раздаётся всем
// победителям сразу; кто успел нажать кнопку, второй раз не получит.
const SEASON_PRIZE_AUTO = [4];

// ── Quests ──────────────────────────────────────────────────────────────────
// Shared so the server can grant quest rewards itself rather than trusting
// the client to add them to its own inventory (see the claimQuest handler,
// server/index.js). Progress is still tracked client-side; only the reward
// table and the grant are authoritative here.
const _BUFF_POTION_IDS = ['bp_hp', 'bp_exp', 'bp_gold', 'bp_regen', 'bp_atkspeed', 'bp_atk'];
const QUEST_DEF = [
  // ── Левый коридор · Крысиные катакомбы (квесты 1-15) ────
  { id:'f1q1',  floor:1, title:'Первая кровь',        desc:'Убей 10 Крыса страж',        type:'kill',         enemies:['Крыса страж'],      count:10,  reward:{ xp:50,   gold:25,  items:_BUFF_POTION_IDS } },
  { id:'f1q2',  floor:1, title:'Страж падёт',         desc:'Убей 10 Слизень страж',      type:'kill',         enemies:['Слизень страж'],    count:10,  reward:{ xp:50,   gold:25  } },
  { id:'f1q3',  floor:1, title:'Зачистка',    desc:'Убей 20 Слизень страж', type:'kill',         enemies:['Слизень страж'], count:20,   reward:{ xp:60,   gold:30  } },
  { id:'f1q4',  floor:1, title:'Охотник',             desc:'Убей 30 Бес страж',          type:'kill',         enemies:['Бес страж'],        count:30,  reward:{ xp:120,  gold:60  } },
  { id:'f1q5',  floor:1, title:'Каратель',            desc:'Убей 30 Крыса воин',         type:'kill',         enemies:['Крыса воин'],       count:30,  reward:{ xp:120,  gold:60,  items:_BUFF_POTION_IDS } },
  { id:'f1q6',  floor:1, title:'Опытный боец', desc:'Убей 40 Крыса воин',    type:'kill',         enemies:['Крыса воин'],    count:40,   reward:{ xp:150,  gold:75  } },
  { id:'f1q7',  floor:1, title:'Ловец слизи',         desc:'Убей 50 Слизень воин',       type:'kill',         enemies:['Слизень воин'],     count:50,  reward:{ xp:200,  gold:100 } },
  { id:'f1q8',  floor:1, title:'Гроза бесов',         desc:'Убей 50 Бес воин',           type:'kill',         enemies:['Бес воин'],         count:50,  reward:{ xp:200,  gold:100 } },
  { id:'f1q10', floor:1, title:'Ветеран',     desc:'Убей 75 Слизень воин',  type:'kill',         enemies:['Слизень воин'],  count:75,   reward:{ xp:350,  gold:175 } },
  { id:'f1q11', floor:1, title:'Покоритель',  desc:'Убей 100 Крыса страж',  type:'kill',         enemies:['Крыса страж'],   count:100,  reward:{ xp:400,  gold:200, items:_BUFF_POTION_IDS } },
  { id:'f1q12', floor:1, title:'Мясник',              desc:'Убей 100 Бес воин',          type:'kill',         enemies:['Бес воин'],         count:100, reward:{ xp:450,  gold:225 } },
  { id:'f1q13', floor:1, title:'Берсерк',             desc:'Убей 100 Бес страж',         type:'kill',         enemies:['Бес страж'],        count:100, reward:{ xp:450,  gold:225 } },
  { id:'f1q14', floor:1, title:'Закалка',     desc:'Убей 100 Слизень страж', type:'kill',         enemies:['Слизень страж'], count:100,  reward:{ xp:500,  gold:250 } },
  // Sits right before the level-20 quest, and the top arm's own gate needs
  // level 20 anyway (ARM_LEVEL_REQ.top) — so that milestone lines up with
  // what the player has to reach to continue regardless.
  // Kept at this array position and under its original id: questIdx is a
  // POSITIONAL index into this table, so moving or removing an entry would
  // silently shift every player already past it onto a different quest.
  { id:'f1q9',  floor:1, title:'Мастер',      desc:'Убей 150 Бес воин',     type:'kill',         enemies:['Бес воин'],      count:150,  reward:{ xp:300,  gold:150 } },
  // Фарм-зона's own gate is level 20 (_ZONE_LEVEL_REQ.farmZone, server/
  // index.js) — same reasoning as f1q9 just above: by the time a player
  // reaches this quest they've already cleared that gate, so there's
  // nothing left to unlock for it.
  { id:'f1q15', floor:1, title:'Истребитель', desc:'Убей 150 Крыса воин',   type:'kill',         enemies:['Крыса воин'],    count:150,  reward:{ xp:600,  gold:300, items:_BUFF_POTION_IDS } },

  // ── Верхний коридор · Гнилые топи (квесты 16-30) · награда ×2 ──
  { id:'f2q1',  floor:2, title:'Первая кровь II',     desc:'Убей 10 Зомби страж',        type:'kill',         enemies:['Зомби страж'],      count:10,  reward:{ xp:1000, gold:500, items:_BUFF_POTION_IDS } },
  { id:'f2q2',  floor:2, title:'Страж падёт II',      desc:'Убей 10 Ящер страж',         type:'kill',         enemies:['Ящер страж'],       count:10,  reward:{ xp:1000, gold:500 } },
  { id:'f2q3',  floor:2, title:'Зачистка II', desc:'Убей 20 Ящер страж',    type:'kill',         enemies:['Ящер страж'],    count:20,   reward:{ xp:1200, gold:600 } },
  { id:'f2q4',  floor:2, title:'Охотник II',          desc:'Убей 30 Орк страж',          type:'kill',         enemies:['Орк страж'],        count:30,  reward:{ xp:2400, gold:1200 } },
  { id:'f2q5',  floor:2, title:'Каратель II',         desc:'Убей 30 Зомби воин',         type:'kill',         enemies:['Зомби воин'],       count:30,  reward:{ xp:2400, gold:1200, items:_BUFF_POTION_IDS } },
  { id:'f2q6',  floor:2, title:'Опытный боец II', desc:'Убей 40 Зомби страж',   type:'kill',         enemies:['Зомби страж'],   count:40,   reward:{ xp:3000, gold:1500 } },
  { id:'f2q7',  floor:2, title:'Охотник на ящеров',   desc:'Убей 50 Ящер воин',          type:'kill',         enemies:['Ящер воин'],        count:50,  reward:{ xp:4000, gold:2000 } },
  { id:'f2q8',  floor:2, title:'Ярость орков',        desc:'Убей 50 Орк воин',           type:'kill',         enemies:['Орк воин'],         count:50,  reward:{ xp:4000, gold:2000 } },
  { id:'f2q10', floor:2, title:'Ветеран II',  desc:'Убей 75 Ящер воин',     type:'kill',         enemies:['Ящер воин'],     count:75,   reward:{ xp:7000, gold:3500 } },
  { id:'f2q11', floor:2, title:'Чешуйчатая угроза', desc:'Убей 75 Ящер страж',    type:'kill',         enemies:['Ящер страж'],    count:75,   reward:{ xp:8000, gold:4000, items:_BUFF_POTION_IDS } },
  { id:'f2q12', floor:2, title:'Мясник II',           desc:'Убей 100 Орк воин',          type:'kill',         enemies:['Орк воин'],         count:100, reward:{ xp:9000, gold:4500 } },
  { id:'f2q13', floor:2, title:'Берсерк II',          desc:'Убей 100 Орк страж',         type:'kill',         enemies:['Орк страж'],        count:100, reward:{ xp:9000, gold:4500 } },
  { id:'f2q14', floor:2, title:'Мертвецы не спят', desc:'Убей 75 Зомби воин',    type:'kill',         enemies:['Зомби воин'],    count:75,   reward:{ xp:10000, gold:5000 } },
  { id:'f2q9',  floor:2, title:'Гроза орды',  desc:'Убей 150 Орк воин',     type:'kill',         enemies:['Орк воин'],      count:150,  reward:{ xp:6000, gold:3000 } },
  { id:'f2q15', floor:2, title:'Хозяин болот', desc:'Убей 150 Ящер воин',    type:'kill',         enemies:['Ящер воин'],     count:150,  reward:{ xp:12000, gold:6000, items:_BUFF_POTION_IDS } },

  // ── Нижний коридор · Кровавые чертоги (квесты 31-45) · награда ×4 ──
  { id:'f3q1',  floor:3, title:'Первая кровь III',    desc:'Убей 10 Лоза страж',         type:'kill',         enemies:['Лоза страж'],       count:10,  reward:{ xp:2000, gold:1000, items:_BUFF_POTION_IDS } },
  { id:'f3q2',  floor:3, title:'Страж падёт III',     desc:'Убей 10 Вампир страж',       type:'kill',         enemies:['Вампир страж'],     count:10,  reward:{ xp:2000, gold:1000 } },
  { id:'f3q3',  floor:3, title:'Зачистка III', desc:'Убей 20 Вампир страж',  type:'kill',         enemies:['Вампир страж'],  count:20,   reward:{ xp:2400, gold:1200 } },
  { id:'f3q4',  floor:3, title:'Охотник III',         desc:'Убей 30 Бехолдер страж',     type:'kill',         enemies:['Бехолдер страж'],   count:30,  reward:{ xp:4800, gold:2400 } },
  { id:'f3q5',  floor:3, title:'Каратель III',        desc:'Убей 30 Лоза воин',          type:'kill',         enemies:['Лоза воин'],        count:30,  reward:{ xp:4800, gold:2400, items:_BUFF_POTION_IDS } },
  { id:'f3q6',  floor:3, title:'Опытный боец III', desc:'Убей 40 Лоза воин',     type:'kill',         enemies:['Лоза воин'],     count:40,   reward:{ xp:6000, gold:3000 } },
  { id:'f3q7',  floor:3, title:'Охотник на вампиров', desc:'Убей 50 Вампир воин',        type:'kill',         enemies:['Вампир воин'],      count:50,  reward:{ xp:8000, gold:4000 } },
  { id:'f3q8',  floor:3, title:'Взгляд бездны',       desc:'Убей 50 Бехолдер воин',      type:'kill',         enemies:['Бехолдер воин'],    count:50,  reward:{ xp:8000, gold:4000 } },
  { id:'f3q10', floor:3, title:'Ветеран III', desc:'Убей 75 Вампир воин',   type:'kill',         enemies:['Вампир воин'],   count:75,   reward:{ xp:14000, gold:7000 } },
  { id:'f3q11', floor:3, title:'Покоритель III',      desc:'Убей 75 Лоза страж',         type:'kill',         enemies:['Лоза страж'],       count:75,  reward:{ xp:16000, gold:8000, items:_BUFF_POTION_IDS } },
  { id:'f3q12', floor:3, title:'Мясник III',          desc:'Убей 100 Бехолдер воин',     type:'kill',         enemies:['Бехолдер воин'],    count:100, reward:{ xp:18000, gold:9000 } },
  { id:'f3q13', floor:3, title:'Берсерк III',         desc:'Убей 100 Бехолдер страж',    type:'kill',         enemies:['Бехолдер страж'],   count:100, reward:{ xp:18000, gold:9000 } },
  { id:'f3q14', floor:3, title:'Рассвет',     desc:'Убей 100 Вампир воин',  type:'kill',         enemies:['Вампир воин'],   count:100,  reward:{ xp:20000, gold:10000 } },
  { id:'f3q9',  floor:3, title:'Слепящий свет', desc:'Убей 150 Бехолдер воин', type:'kill',         enemies:['Бехолдер воин'], count:150,  reward:{ xp:12000, gold:6000 } },
  { id:'f3q15', floor:3, title:'Конец ночи',  desc:'Убей 150 Вампир страж', type:'kill',         enemies:['Вампир страж'],  count:150,  reward:{ xp:24000, gold:12000, items:_BUFF_POTION_IDS } },

  // ── Правый коридор · Врата преисподней (квесты 46-60) · награда ×8 ──
  { id:'f4q1',  floor:4, title:'Первая кровь IV',     desc:'Убей 10 Древень страж',      type:'kill',         enemies:['Древень страж'],    count:10,  reward:{ xp:4000, gold:2000, items:_BUFF_POTION_IDS } },
  { id:'f4q2',  floor:4, title:'Страж падёт IV',      desc:'Убей 10 Демон страж',        type:'kill',         enemies:['Демон страж'],      count:10,  reward:{ xp:4000, gold:2000 } },
  { id:'f4q3',  floor:4, title:'Зачистка IV', desc:'Убей 20 Демон страж',   type:'kill',         enemies:['Демон страж'],   count:20,   reward:{ xp:4800, gold:2400 } },
  { id:'f4q4',  floor:4, title:'Охотник IV',          desc:'Убей 30 Древень страж',      type:'kill',         enemies:['Древень страж'],    count:30,  reward:{ xp:9600, gold:4800 } },
  { id:'f4q5',  floor:4, title:'Каратель IV',         desc:'Убей 30 Древень воин',       type:'kill',         enemies:['Древень воин'],     count:30,  reward:{ xp:9600, gold:4800, items:_BUFF_POTION_IDS } },
  { id:'f4q6',  floor:4, title:'Опытный боец IV', desc:'Убей 40 Древень воин',  type:'kill',         enemies:['Древень воин'],  count:40,   reward:{ xp:12000, gold:6000 } },
  { id:'f4q7',  floor:4, title:'Изгоняющий демонов',  desc:'Убей 50 Демон страж',        type:'kill',         enemies:['Демон страж'],      count:50,  reward:{ xp:16000, gold:8000 } },
  { id:'f4q8',  floor:4, title:'Пламя преисподней',   desc:'Убей 50 Демон воин',         type:'kill',         enemies:['Демон воин'],       count:50,  reward:{ xp:16000, gold:8000 } },
  { id:'f4q10', floor:4, title:'Ветеран IV',  desc:'Убей 75 Демон страж',   type:'kill',         enemies:['Демон страж'],   count:75,   reward:{ xp:28000, gold:14000 } },
  { id:'f4q11', floor:4, title:'Покоритель IV',       desc:'Убей 75 Древень воин',       type:'kill',         enemies:['Древень воин'],     count:75,  reward:{ xp:32000, gold:16000, items:_BUFF_POTION_IDS } },
  { id:'f4q12', floor:4, title:'Мясник IV',           desc:'Убей 100 Демон воин',        type:'kill',         enemies:['Демон воин'],       count:100, reward:{ xp:36000, gold:18000 } },
  { id:'f4q13', floor:4, title:'Берсерк IV',          desc:'Убей 100 Демон страж',       type:'kill',         enemies:['Демон страж'],      count:100, reward:{ xp:36000, gold:18000 } },
  { id:'f4q14', floor:4, title:'Лесоруб',     desc:'Убей 100 Древень страж', type:'kill',         enemies:['Древень страж'], count:100,  reward:{ xp:40000, gold:20000 } },
  { id:'f4q9',  floor:4, title:'Укротитель пламени', desc:'Убей 150 Демон воин',   type:'kill',         enemies:['Демон воин'],    count:150,  reward:{ xp:24000, gold:12000 } },
  { id:'f4q15', floor:4, title:'Владыка подземелья', desc:'Убей 200 Демон воин',   type:'kill',         enemies:['Демон воин'],    count:200,  reward:{ xp:60000, gold:30000, items:_BUFF_POTION_IDS } },
];


// ── Страх (Fear) event ───────────────────────────────────────────────────────
// A private, on-demand wave-survival instance (server/game/dungeon.js's
// `fear` lanes, server/game/Room.js's fearSpawnWave/fearRegisterKill): wave N
// is N monsters at global level N, 20 per wave, N running 1..FEAR_MAX_WAVE.
// Shared between Room.js (spawning + the wave-clear check) and server/
// index.js (the UI's wave counter), so it lives here rather than being
// duplicated in both.
const FEAR_MAX_WAVE = 59;
// Номер этажа Страха — server/game/floors.js берёт его отсюда (FLOOR_IDS.fear),
// а клиент по нему узнаёт, что стоит в Страхе (лавовый пол, js/game.js).
const FEAR_FLOOR_ID = 11;
// Этажи событий, с которых можно выйти кнопкой «Выйти» (HUD, js/ui.js
// drawEventExitButton; сервер — 'eventLeave', server/handlers2/modes.js).
// Номера — FLOOR_IDS из server/game/floors.js: guildWar 6, arena 8 (мировой
// босс), pvpArena 9 (3х3), race10 10 (Кровавая Башня), fear 11 (Страх и
// Логово), coop 12, farmZone2 13 (Элитная фарм-зона), tournament 16.
// Выход идёт через returnToHub → forceFloor → modes.leaveInstanceFloor —
// тот же путь, что у камня телепорта: забег честно снимается, напарника
// отпускают, в 3х3 и турнире это поражение.
const EVENT_EXIT_FLOORS = [6, 8, 9, 10, FEAR_FLOOR_ID, 12, 13, 16];

// ── Сотрудничество (Coop) event ──────────────────────────────────────────────
// A private, 2-player-only co-op climb (server/game/dungeon.js's `coop`
// lanes, server/game/Room.js's coopSpawnStage/coopRegisterKill): stage N is
// COOP_MOBS_PER_STAGE monsters at COOP_STAGE_LEVELS[N-1], scattered across a
// wide room per lane, gated so neither lane's next stage spawns until BOTH
// have cleared the current one. Shared between Room.js (spawning) and
// server/index.js (the UI's stage counter + level preview), so the level
// list lives here rather than being duplicated in both.
const COOP_STAGE_LEVELS = [10, 15, 20, 25, 30, 40, 50, 60];
const COOP_BOSS_LEVEL = 40;

// ── Логово боссов (Boss Lair) event ──────────────────────────────────────────
// Fear's sibling: the same private on-demand hall (server/game/fear.js,
// Room.js's fear lanes), but instead of waves the player picks ONE boss from
// the ladder below and fights it alone. Only a KILL is limited — dying or
// walking out costs nothing — and a player may kill BOSS_LAIR_DAILY_KILLS of
// them per day in total, whichever they pick. A boss opens once the player
// reaches its level.
//
// Every step up is a stronger boss twice over: monsterStatsAtLevel's own
// 'boss' curve already grows with the level, and bossLairScaling below adds
// more HP/attack on top and makes it run and swing faster.
//
// Bosses open one after another: the first is open from the start, every
// next one once the previous has been killed at least once
// (bossLairUnlocked; the furthest kill is player_progress.boss_lair_max).
const BOSS_LAIR_LEVELS = [10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75];
// Who each rung is: its own sprite (eid → ENEMY_SPRITE_DEF, js/sprites.js),
// name, colour and size, so no two bosses look alike. `base` is the
// ENEMY_DEF entry whose remaining fields it borrows — the liches only exist
// in the dungeon's own table, so they borrow a regular boss's.
const BOSS_LAIR_BOSSES = [
  { level: 10, eid: 'rat_warrior',            base: 'rat_warrior',       key: 'lairBoss10', name: 'Король крыс',        color: '#c9a27a', size: 22 },
  { level: 15, eid: 'slime_warrior',          base: 'slime_warrior',     key: 'lairBoss15', name: 'Великий слизень',    color: '#7ad47a', size: 23 },
  { level: 20, eid: 'imp_boss',               base: 'imp_boss',          key: 'lairBoss20', name: 'Повелитель бесов',   color: '#ff6a3a', size: 24 },
  { level: 25, eid: 'zombie_warrior',         base: 'zombie_warrior',    key: 'lairBoss25', name: 'Чумной вожак',       color: '#9fc27a', size: 25 },
  { level: 30, eid: 'lizardman_warrior',      base: 'lizardman_warrior', key: 'lairBoss30', name: 'Вождь ящеров',       color: '#4fc28a', size: 25 },
  { level: 35, eid: 'orc_boss',               base: 'orc_boss',          key: 'lairBoss35', name: 'Военачальник орков', color: '#ffb020', size: 26 },
  { level: 40, eid: 'plant_warrior',          base: 'plant_warrior',     key: 'lairBoss40', name: 'Хищная лоза',        color: '#a6d65a', size: 27 },
  { level: 45, eid: 'vampire_warrior',        base: 'vampire_warrior',   key: 'lairBoss45', name: 'Граф-вампир',        color: '#d0506a', size: 27 },
  { level: 50, eid: 'beholder_boss',          base: 'beholder_boss',     key: 'lairBoss50', name: 'Всевидящее око',     color: '#c060ff', size: 29 },
  { level: 55, eid: 'ent_warrior',            base: 'ent_warrior',       key: 'lairBoss55', name: 'Древний страж',      color: '#b58a5a', size: 30 },
  { level: 60, eid: 'dungeon_lich_skeleton',  base: 'beholder_boss',     key: 'lairBoss60', name: 'Костяной лорд',      color: '#d8d2c0', size: 30 },
  { level: 65, eid: 'dungeon_lich_blue',      base: 'demon_boss',        key: 'lairBoss65', name: 'Ледяной лич',        color: '#5ab4ff', size: 31 },
  { level: 70, eid: 'dungeon_lich_commander', base: 'demon_boss',        key: 'lairBoss70', name: 'Архилич',            color: '#3f6fe0', size: 32 },
  { level: 75, eid: 'demon_boss',             base: 'demon_boss',        key: 'lairBoss75', name: 'Владыка демонов',    color: '#ff2020', size: 34 },
];
function bossLairBoss(level) {
  return BOSS_LAIR_BOSSES.find(b => b.level === level) || null;
}
// Open from the start, or the previous rung has been killed at least once.
function bossLairUnlocked(level, maxKilled) {
  const i = BOSS_LAIR_LEVELS.indexOf(level);
  if (i < 0) return false;
  return i === 0 || (Number(maxKilled) || 0) >= BOSS_LAIR_LEVELS[i - 1];
}
const BOSS_LAIR_MIN_LEVEL = BOSS_LAIR_LEVELS[0];
const BOSS_LAIR_DAILY_KILLS = 1;
// Reward per kill: two enchant stones — ordinary ones from the bosses up to
// BOSS_LAIR_NORM_MAX_LEVEL, safe ones above it — and as many star shards as
// the boss's level (a level-35 boss — 2 safe stones and 35 shards).
const BOSS_LAIR_STONES = 2;
const BOSS_LAIR_NORM_MAX_LEVEL = 30;
const BOSS_LAIR_SHARD_ID = 'star_shard';
function bossLairStoneId(level) {
  return (Number(level) || 0) <= BOSS_LAIR_NORM_MAX_LEVEL ? 'norm_stone' : 'bless_stone';
}
function bossLairReward(level) {
  return [
    { id: bossLairStoneId(level), qty: BOSS_LAIR_STONES },
    { id: BOSS_LAIR_SHARD_ID, qty: Math.max(1, Math.floor(Number(level) || 0)) },
  ];
}
// Extra multipliers by rung (0 for the level-10 boss, 13 for the level-75):
// HP +12%, attack +6%, move speed +4% and swing interval -4% per rung — on
// top of the flat BOSS_LAIR_HP_MULT/BOSS_LAIR_ATK_MULT every Lair boss gets
// over an ordinary boss of its level.
const BOSS_LAIR_HP_MULT = 30;
const BOSS_LAIR_ATK_MULT = 3;
const BOSS_LAIR_BASE_SPD = 80;
// С 25-го уровня Логово было слишком жёстким: атака и защита боссов с этого
// уровня делятся на BOSS_LAIR_NERF_DIV (здоровье и скорость — как были).
const BOSS_LAIR_NERF_FROM_LEVEL = 25;
const BOSS_LAIR_NERF_DIV = 5;
function bossLairScaling(level) {
  const i = Math.max(0, BOSS_LAIR_LEVELS.indexOf(level));
  const nerf = (Number(level) || 0) >= BOSS_LAIR_NERF_FROM_LEVEL ? 1 / BOSS_LAIR_NERF_DIV : 1;
  return {
    hpMult: (1 + i * 0.12) * BOSS_LAIR_HP_MULT,
    atkMult: (1 + i * 0.06) * BOSS_LAIR_ATK_MULT * nerf,
    defMult: nerf,
    spdMult: 1 + i * 0.04,
    // One base speed for every Lair boss, whatever species it wears — a slow
    // ent sprite on rung 10 must still outrun the rat on rung 1.
    spd: Math.round(BOSS_LAIR_BASE_SPD * (1 + i * 0.04)),
    atkCdMult: 1 / (1 + i * 0.04),
  };
}

// ── Гильдийские боссы ────────────────────────────────────────────────────────
// Боссы Логова с 35-го уровня, только много сильнее: здоровье ×20, атака и
// защита ×3 поверх того, что у того же босса в Логове (bossLairScaling).
// Вызывает лидер клана не ниже GUILD_BOSS_MIN_CLAN_LEVEL, любого на выбор,
// GUILD_BOSS_SUMMONS_PER_WEEK раза в неделю (московская, с понедельника) за
// GUILD_BOSS_SUMMON_COST Liberty со своего баланса. Пока босс жив (не дольше
// GUILD_BOSS_LIFETIME_MS), участники клана входят к нему из вкладки «Босс»;
// умерший вылетает и в этот вызов больше не входит. Дроп получает каждый,
// кто стоит в зале живым в момент убийства (guildBossRollReward).
const GUILD_BOSS_LEVELS = BOSS_LAIR_LEVELS.filter(l => l >= 35);
// Бесплатно (20 декабря, отзыв игроков: «делать фри запуск… бить 30 мин того
// не стоит»); было 500.
const GUILD_BOSS_SUMMON_COST = 0;
const GUILD_BOSS_SUMMONS_PER_WEEK = 2;
const GUILD_BOSS_MIN_CLAN_LEVEL = 11;
const GUILD_BOSS_HP_MULT = 20;
const GUILD_BOSS_ATK_MULT = 3;
const GUILD_BOSS_DEF_MULT = 3;
const GUILD_BOSS_LIFETIME_MS = 60 * 60 * 1000;

// Дроп: каждая строка — случайное количество в [min, max]. Чем выше уровень
// босса, тем ближе бросок к максимуму: равномерное r ∈ [0,1) возводится в
// степень 1 / (1 + 2·t), где t — место босса в лестнице (0 у первого, 1 у
// последнего). У первого бросок честно равномерный, у последнего среднее
// смещено к верхней трети — но всё равно в тех же пределах.
//   kind 'stone'  — безопасные камни заточки
//   kind 'shards' — осколки уникального оружия, общим числом, виды случайные
//   kind 'scroll' — классовые свитки (dungeon_scroll_*), класс каждого случаен
//   kind 'book'   — книги навыков, каждая случайная
//   kind 'ore'    — руда своего вида
const GUILD_BOSS_DROPS = [
  { kind: 'stone',  id: 'bless_stone',  min: 1, max: 10  },
  { kind: 'shards',                     min: 1, max: 300 },
  { kind: 'scroll',                     min: 3, max: 3   },
  { kind: 'book',                       min: 1, max: 3   },
  { kind: 'ore',    id: 'ore_rare',     min: 1, max: 100 },   // синяя
  { kind: 'ore',    id: 'ore_uncommon', min: 1, max: 200 },   // зелёная
];

function guildBossScaling(level) {
  const k = bossLairScaling(level);
  return {
    ...k,
    hpMult: k.hpMult * GUILD_BOSS_HP_MULT,
    atkMult: k.atkMult * GUILD_BOSS_ATK_MULT,
    defMult: (k.defMult || 1) * GUILD_BOSS_DEF_MULT,
  };
}

function _gbQty(min, max, t, rand) {
  const r = Math.pow(rand(), 1 / (1 + 2 * t));
  return Math.min(max, min + Math.floor(r * (max - min + 1)));
}

// Список { id, qty } для одного игрока. rand — источник случайности (сервер
// передаёт крипто-генератор, проверки — свой).
function guildBossRollReward(level, rand = Math.random) {
  const i = GUILD_BOSS_LEVELS.indexOf(level);
  const t = GUILD_BOSS_LEVELS.length > 1 ? Math.max(0, i) / (GUILD_BOSS_LEVELS.length - 1) : 1;
  const bag = new Map();
  const put = (id, n) => { if (id && n > 0) bag.set(id, (bag.get(id) || 0) + n); };
  const pick = list => list[Math.min(list.length - 1, Math.floor(rand() * list.length))];
  for (const d of GUILD_BOSS_DROPS) {
    const n = _gbQty(d.min, d.max, t, rand);
    if (d.kind === 'stone' || d.kind === 'ore') put(d.id, n);
    else if (d.kind === 'shards') for (let k = 0; k < n; k++) put(pick(UNIQUE_SHARDS).id, 1);
    else if (d.kind === 'scroll') for (let k = 0; k < n; k++) put('dungeon_scroll_' + pick(Object.keys(CHAR_DEF)), 1);
    else if (d.kind === 'book') for (let k = 0; k < n; k++) { const b = pickRandomSkillBook(rand); if (b) put(b.id, 1); }
  }
  return [...bag].map(([id, qty]) => ({ id, qty }));
}

// ── Items ─────────────────────────────────────────────────────────────────────
// Canonical item catalog — single source of truth for both client rendering
// and server-side validation (e.g. the Market only ever stores a listing's
// stats as recomputed from here, never whatever the client sent).
// [class, skillKey, name] — name must match SKILL_DEF[class][i].name exactly
// (js/definitions.js) so a book's label always names the ability it unlocks.
const _SKILL_BOOK_SRC = [
  ['lev', 'Q', 'Ледяной удар'], ['lev', 'W', 'Смерч клинков'], ['lev', 'E', 'Гнев мертвеца'], ['lev', 'R', 'Рывок света'],
  ['deathknight', 'Q', 'Вампиризм'], ['deathknight', 'W', 'Вихрь клинка'], ['deathknight', 'E', 'Ярость'], ['deathknight', 'R', 'Кувырок'],
  ['ranger', 'Q', 'Мульти-выстрел'], ['ranger', 'W', 'Комбо стрела'], ['ranger', 'E', 'Прыжок'], ['ranger', 'R', 'Скорость атаки'],
  ['mage', 'Q', 'Ледяной шар'], ['mage', 'W', 'Ледяная нова'], ['mage', 'E', 'Барьер'], ['mage', 'R', 'Телепорт'],
  ['warlock', 'Q', 'Тёмное исцеление'], ['warlock', 'W', 'Оковы тьмы'], ['warlock', 'E', 'Тёмный щит'], ['warlock', 'R', 'Тёмная молитва'],
  ['runefighter', 'Q', 'Сильный удар'], ['runefighter', 'W', 'Встряска'], ['runefighter', 'E', 'Регенерация'], ['runefighter', 'R', 'Замедление'],
  ['assassin', 'Q', 'Шепот смерти'], ['assassin', 'W', 'Буйство'], ['assassin', 'E', 'Пронзание'], ['assassin', 'R', 'Бегство'],
];

// [class, skillKey, name] — advanced-skill counterpart of _SKILL_BOOK_SRC
// above; name must match ADV_SKILL_DEF[class][i].name exactly (js/
// definitions.js). Same slot/key as the base skill it enhances.
const _ADV_SKILL_BOOK_SRC = [
  ['lev', 'Q', 'Молот гнева'], ['lev', 'W', 'Вихрь'], ['lev', 'E', 'Щит'], ['lev', 'R', 'Рывок'],
  ['deathknight', 'Q', 'Истощение'], ['deathknight', 'W', 'Жадность'], ['deathknight', 'E', 'Безумие'], ['deathknight', 'R', 'Охота'],
  ['ranger', 'Q', 'Град стрел'], ['ranger', 'W', 'Остриё'], ['ranger', 'E', 'Баф Крит'], ['ranger', 'R', 'Ускорение'],
  ['mage', 'Q', 'Урон молнии'], ['mage', 'W', 'Разряд'], ['mage', 'E', 'Вспышка'], ['mage', 'R', 'Перенесение'],
  ['warlock', 'Q', 'Бабочки'], ['warlock', 'W', 'Колючие оковы'], ['warlock', 'E', 'Жажда'], ['warlock', 'R', 'Исцеление'],
  ['runefighter', 'Q', 'Удар в череп'], ['runefighter', 'W', 'Сокрушение'], ['runefighter', 'E', 'Возврат'], ['runefighter', 'R', 'Пульс'],
  ['assassin', 'Q', 'Смертоносность'], ['assassin', 'W', 'Крик'], ['assassin', 'E', 'Убийца'], ['assassin', 'R', 'Прыжок за спину'],
];

// [class, passiveId, name] — class-exclusive pair of passives, one book per
// class+passive combo. Name must match PASSIVE_CLASS_DEF's entry for that
// id exactly (further down in this file).
const _PASSIVE_BOOK_SRC = [
  ['lev', 'tankatk', 'Мощь берсерка'], ['lev', 'deftank', 'Несокрушимость'],
  ['deathknight', 'dkatk', 'Кровавый пакт'], ['deathknight', 'dkdef', 'Тёмный панцирь'],
  ['ranger', 'bowatk', 'Меткий глаз'], ['ranger', 'bowdef', 'Чутьё следопыта'],
  ['mage', 'mageatk', 'Поток маны'], ['mage', 'magedef', 'Ледяной щит'],
  ['warlock', 'healatk', 'Тёмная жажда'], ['warlock', 'healdef', 'Оберег тьмы'],
  ['runefighter', 'rfatk', 'Рунная ярость'], ['runefighter', 'rfdef', 'Рунная кожа'],
  ['assassin', 'asatk', 'Клинок в тени'], ['assassin', 'asdef', 'Уклончивость'],
];
// [passiveId, name] — universal passives, no class attached (PASSIVE_COMMON_DEF).
const _PASSIVE_COMMON_BOOK_SRC = [
  ['allatkspeed', 'Стремительность'], ['allhp', 'Живучесть'], ['allcritdmg', 'Кровавая ярость'],
  ['allspeed', 'Быстрые ноги'], ['allcdskill', 'Ясный разум'], ['allregen', 'Регенерация'],
];

const CRAFT_MATS = [
  // ── Recipes (от всех) ───────────────────────────────────
  { id:'recu',  name:'Рецепт необычный',  img:'/images/material/recu.png',  slot:'recipe',   rarity:'uncommon'  },
  { id:'recr',  name:'Рецепт редкий',     img:'/images/material/recr.png',  slot:'recipe',   rarity:'rare'      },
  { id:'rece',  name:'Рецепт эпичный',    img:'/images/material/rece.png',  slot:'recipe',   rarity:'epic'      },
  { id:'recl',  name:'Рецепт легенд.',    img:'/images/material/recl.png',  slot:'recipe',   rarity:'legendary' },
  // ── Руда (сырьё для рун) ────────────────────────────────
  // Обычная падает с КАЖДОГО убитого монстра (ORE_DROP_BASE ниже), остальные
  // четыре не падают вовсе — их переплавляют по лесенке 10 к 1 (см. ту же
  // таблицу MAT_UPGRADE_RECIPES, где живут рецепты).
  //
  // smooth: арт руды рисованный, а не пиксельный, и уменьшать его
  // «по пикселям» нельзя — на 22 px выходит рваный край. Единственные
  // картинки в игре с этой меткой; остальные — пиксель-арт, которому
  // pixelated как раз нужен (см. _matIcon, js/npc.js).
  { id:'ore_common',    name:'Обычная руда',      img:'/images/ore/cres.png', smooth:true, slot:'material', rarity:'common'    },
  { id:'ore_uncommon',  name:'Необычная руда',    img:'/images/ore/ures.png', smooth:true, slot:'material', rarity:'uncommon'  },
  { id:'ore_rare',      name:'Редкая руда',       img:'/images/ore/rres.png', smooth:true, slot:'material', rarity:'rare'      },
  { id:'ore_epic',      name:'Эпическая руда',    img:'/images/ore/eres.png', smooth:true, slot:'material', rarity:'epic'      },
  { id:'ore_legendary', name:'Легендарная руда',  img:'/images/ore/lres.png', smooth:true, slot:'material', rarity:'legendary' },
  // ── Enchant stones ──────────────────────────────────────
  { id:'norm_stone',  name:'Камень обычной заточки',    img:'/images/norm.png',  slot:'material', rarity:'uncommon' },
  { id:'bless_stone', name:'Камень безопасной заточки', img:'/images/bless.png', slot:'material', rarity:'rare'    },
  // Героическая заточка: +1 со 100% шансом, без слома и без отката. Только
  // крафтом (MAT_UPGRADE_RECIPES: 10 безопасных + HERO_STONE_SHARDS осколков).
  { id:'hero_stone',  name:'Камень героической заточки', img:'/images/hero.png', slot:'material', rarity:'legendary' },
  // ── Самоцветы (Фарм-зона → Кодекс самоцветов) ──────────────────────────
  // Падают в Фарм-зоне: бусы и красный самоцвет — с шансом обычной заточки,
  // осколок и камень — с шансом безопасной (FARM_GEM_*_CHANCE ниже). Нужны
  // только для Кодекса самоцветов (GEM_CODEX): сдаются туда поштучно, и у
  // каждого своя лесенка бонусов.
  { id:'gem_jewel', name:'Изумрудные бусы',   img:'/images/material/gem_jewel.png', slot:'material', rarity:'uncommon', gem:true },
  { id:'gem_red',   name:'Красный самоцвет',  img:'/images/material/gem_red.png',   slot:'material', rarity:'uncommon', gem:true },
  { id:'gem_shard', name:'Осколок бездны',    img:'/images/material/gem_shard.png', slot:'material', rarity:'rare',     gem:true },
  { id:'gem_stone', name:'Нефритовый камень', img:'/images/material/gem_stone.png', slot:'material', rarity:'rare',     gem:true },
  // Монета удачи — тоже для Кодекса самоцветов, но падает только в Мире
  // (WORLD_CLOVER_CHANCE ниже); worldOnly убирает её из таблиц дропа
  // фарм-зон, где самоцветы перечислены списком «все gem».
  { id:'clover_coin', name:'Монета удачи', img:'/images/material/clover_coin.png', slot:'material', rarity:'epic', gem:true, worldOnly:true },
  // Снежинка — за снеговика (событие «Мороз», server/game/snowman.js):
  // ударившему SNOWMAN_ICE_HIT, добившему SNOWMAN_ICE_KILL. Сдаётся в три
  // набора Кодекса (snow_atk / snow_def / snow_hp в GEM_CODEX ниже). Иконка —
  // «Snow flake» (mkwong98, OpenGameArt, CC0), раскрашена; см.
  // images/material/LICENSE-snowflake.txt.
  { id:'snowflake', name:'Снежинка', img:'/images/material/snowflake.png', slot:'material', rarity:'epic' },
  // ── Teleport stone (bought from the merchant for Liberty, see
  // TELEPORT_STONE_PRICE below — not a drop) ──────────────────
  { id:'teleport_stone', name:'Камень телепортации', icon:'teleport', slot:'material', rarity:'rare' },
  // ── Star shard — the Boss Lair's reward (bossLairReward below), as many
  // per kill as the boss's level. Nothing spends it yet; it is stockpiled
  // for what comes next. ─────────────────────────────────────────────────
  { id:'star_shard', name:'Звёздный осколок', img:'/images/material/shard.png', slot:'material', rarity:'epic' },
  // ── Таланты (TALENT_TREES ниже) — очко таланта и свиток сброса дерева.
  // Падают с монстров TALENT_DROP_MIN_LEVEL+ (handlers2/world.js rollLoot).
  { id:'talent_point', name:'Очко таланта', img:'/images/material/talent_point.png', slot:'material', rarity:'legendary' },
  { id:'talent_reset_scroll', name:'Свиток забвения', img:'/images/material/talent_reset_scroll.png', slot:'material', rarity:'epic' },
  // ── Room-level keys (от монстров в комнатах подземелья) ──
  { id:'key_uncommon', name:'Необычный ключ', img:'/images/material/keyu.png', slot:'material', rarity:'uncommon' },
  { id:'key_rare',      name:'Редкий ключ',    img:'/images/material/keyr.png', slot:'material', rarity:'rare'     },
  // ── Skill books (изучение/прокачка Q/W/E/R) ──────────────
  // One book per class+skill-key combo — each class's Q/W/E/R is a
  // different ability, so a generic book wouldn't identify which one it
  // unlocks. Names mirror SKILL_DEF (js/definitions.js) so the two never
  // drift apart; the client resolves each book's actual icon/img by looking
  // up forClass+skillKey against SKILL_DEF at render time (see _itemIcon in
  // js/ui.js) rather than duplicating image paths here. See
  // studySkill/upgradeSkillWithBook in js/ui.js.
  ..._SKILL_BOOK_SRC.map(([cls, key, name]) => ({
    id: `book_${cls}_${key}`, name: `Книга: ${name}`,
    slot: 'material', rarity: 'uncommon', forClass: cls, skillKey: key,
  })),
  // ── Passive skill books (изучение/прокачка пассивок) ─────
  // Same idea as the active skill books above, one per passive id — class-
  // exclusive ones carry forClass, universal ones (PASSIVE_COMMON_DEF) don't.
  // Icon/img resolved at render time via passiveId against PASSIVE_CLASS_DEF/
  // PASSIVE_COMMON_DEF (see _itemIcon in js/ui.js). See studyPassiveSkill/
  // upgradePassiveSkillWithBook in js/ui.js.
  ..._PASSIVE_BOOK_SRC.map(([cls, id, name]) => ({
    id: `book_pas_${id}`, name: `Книга: ${name}`,
    slot: 'material', rarity: 'uncommon', forClass: cls, passiveId: id,
  })),
  ..._PASSIVE_COMMON_BOOK_SRC.map(([id, name]) => ({
    id: `book_pas_${id}`, name: `Книга: ${name}`,
    slot: 'material', rarity: 'uncommon', passiveId: id,
  })),
  // ── Advanced skill books ("вторая профессия") ────────────
  // One per class+skill-key combo, same shape as the regular skill books
  // above but a separate item id/pool (book_adv_<cls>_<key>, advSkillKey
  // instead of skillKey) so studySkill/upgradeSkillWithBook's regular flow
  // never sees them by accident. Names mirror ADV_SKILL_DEF (js/
  // definitions.js); icon resolved the same book-glyph way via forClass+
  // advSkillKey (see _itemIcon, js/ui.js). legendary rarity reflects how
  // rare the drop itself is (FARM_ADV_SKILL_BOOK_CHANCE below) — these are a
  // capstone unlock, not a normal upgrade material.
  ..._ADV_SKILL_BOOK_SRC.map(([cls, key, name]) => ({
    id: `book_adv_${cls}_${key}`, name: `Книга: ${name}`,
    slot: 'material', rarity: 'legendary', forClass: cls, advSkillKey: key,
  })),
  // ── Свитки Подземелья (Dungeon scrolls) ──────────────────────────
  // One per class, dropped only in that class's own zone of the Подземелье
  // (see DUNGEON_LICH/DUNGEON_SCROLL_CHANCE above, _rollDungeonLoot in server/
  // game/loot.js). Craft material for UNIQUE_SET_CRAFT_RECIPES below —
  // every set piece asks for all 7, 120 each, regardless of which class's
  // piece is being crafted (owner's own spec, confirmed literally).
  // Object.keys(CHAR_DEF), not DUNGEON_CLASSES: that const is declared
  // further down this file (Подземелье section) and CRAFT_MATS is built
  // before it exists.
  ...Object.keys(CHAR_DEF).map(cls => ({
    id: `dungeon_scroll_${cls}`, name: `Свиток: ${CHAR_DEF[cls].name}`,
    img: `/images/material/dungeon_scroll_${cls}.png`,
    slot: 'material', rarity: 'legendary', forClass: cls,
  })),
  // ── Свиток босса (Boss scroll) ─────────────────────────────
  // The other UNIQUE_SET_CRAFT_RECIPES ingredient, 15 per set piece. Drops
  // from the world boss (rollEventBossDrops below) and from every arm's own
  // boss (imp_boss/orc_boss/beholder_boss/demon_boss — _rollMobLoot, server/
  // game/loot.js, same eType==='boss' branch the skill/passive books already
  // use) at BOSS_SCROLL_CHANCE, 1-2 at a time.
  { id: 'boss_scroll', name: 'Свиток босса', img: '/images/material/recl.png', slot: 'material', rarity: 'legendary' },
];

// ── Level-banded skill-book drop pools ──────────────────────────────────────
// A single monster used to be able to drop ANY of the 20 base skill books
// (any class/key) off one roll. Each kill's candidate pool is just 5 books —
// one per class — picked by the monster's OWN LEVEL, and every pool below
// cycles on that level alone. Which zone the monster stands in no longer
// decides anything: whatever a level-70 monster can drop, some level between
// 1 and 20 drops too.
//
//   skill books      4-level cycle: base Q/W/E/R, wrapping every 4 levels
//   class passives   alternate by level: offense on odd levels, defense on
//                    even ones (2 per class, so nothing else to cycle)
//   universal ones   one per level, wrapping every 6
//
// The advanced ("2 профессия") books are deliberately NOT in any of these
// pools: they are a capstone unlock, and ordinary dungeon monsters are not a
// source of them at any level. They drop in Фарм-зона (FARM_ADV_SKILL_BOOK_
// CHANCE, split per species by FARM_SPECIES_BOOKS), в Фарм зоне 2
// (FARM_HIGH_ADV_SKILL_BOOK_CHANCE, split by FARM_HIGH_SPECIES_ADV_BOOKS) and
// Элитная фарм-зона (FARM2_ADV_SKILL_BOOK_CHANCE), and are crafted at the forge out of 10 base
// books (ADV_SKILL_BOOK_CRAFT) — nowhere else. A short-lived tuning did put
// them on an 8-level cycle alongside the base books, which made them drop in
// the corridors from level 5 on; that is what this replaces.
//
// The zone split THAT replaced — base books and offense passives in arms 1-2,
// advanced books and defense passives in arms 3-4 — meant half the catalog
// simply did not exist below level 41 (a Тёмный панцирь could not drop
// anywhere a character under 41 could stand) and the base books stopped
// existing above it, though base books are exactly what a level-10 skill, and
// therefore the advanced unlock, still needs at that point. Cycling on the
// level keeps each pool at 5 — the per-book odds are unchanged — and makes
// every one of the 36 monster-droppable books reachable in either half of the
// game.
//
// Shared so the server's roll (_rollMobLoot, server/game/loot.js) and the
// map's drop-info panel (_monsterDropBodyHtml, js/ui.js) can never drift
// apart on which books a given level actually offers.
//
// Arms 1 (levels 1-20) and 2 (levels 21-40) also get every drop chance below
// cut to a third — EARLY_ZONE_DROP_MULT — applied as a flat multiplier on
// top of the normal arm/room scaling rather than touching the base rates, so
// later zones are untouched.
const EARLY_ZONE_DROP_MULT = 1 / 3;
// Снаряжение на 1 этаже (коридор 1, уровни монстров 1–20 — серые и зелёные
// вещи) падает в FLOOR1_GEAR_DROP_MULT раза чаще. Только шанс вещи, не
// рецепты/ключи/камни; поверх EARLY_ZONE_DROP_MULT.
const FLOOR1_GEAR_DROP_MULT = 2;
const EARLY_ZONE_ARMS = new Set([1, 2]);
const BOOK_SKILL_KEYS = ['Q', 'W', 'E', 'R'];
function _booksByClassAndKey(pred, keyField) {
  const out = {};
  CRAFT_MATS.filter(pred).forEach(m => { (out[m.forClass] = out[m.forClass] || {})[m[keyField]] = m; });
  return out;
}
const _BASE_SKILL_BOOKS_BY_CLASS = _booksByClassAndKey(m => m.skillKey, 'skillKey');
const _BOOK_CLASSES = Object.keys(_BASE_SKILL_BOOKS_BY_CLASS);
// [offense book, defense book] pair per class — _PASSIVE_BOOK_SRC above
// always lists the offense-flavored book before the defense-flavored one for
// each class, so array order alone tells them apart.
const _CLASS_PASSIVE_BOOKS_BY_CLASS = {};
CRAFT_MATS.filter(m => m.passiveId && m.forClass).forEach(m => {
  (_CLASS_PASSIVE_BOOKS_BY_CLASS[m.forClass] = _CLASS_PASSIVE_BOOKS_BY_CLASS[m.forClass] || []).push(m);
});
const UNIVERSAL_PASSIVE_BOOKS = CRAFT_MATS.filter(m => m.passiveId && !m.forClass);

// One skill key per level, wrapping every four, so any four consecutive
// monster levels — in any arm — offer all twenty base books. Advanced books
// are never returned here; see this section's comment for where they come
// from instead.
function levelSkillBookPool(rlvl) {
  const key = BOOK_SKILL_KEYS[Math.max(0, (Math.floor(rlvl) || 1) - 1) % BOOK_SKILL_KEYS.length];
  return _BOOK_CLASSES.map(cls => _BASE_SKILL_BOOKS_BY_CLASS[cls] && _BASE_SKILL_BOOKS_BY_CLASS[cls][key]).filter(Boolean);
}
// Odd level → the offense-flavored half, even level → the defense one, so
// both are a room away from each other everywhere in the dungeon.
function levelClassPassivePool(rlvl) {
  const idx = Math.max(0, (Math.floor(rlvl) || 1) - 1) % 2;
  return Object.values(_CLASS_PASSIVE_BOOKS_BY_CLASS).map(pair => pair[idx]).filter(Boolean);
}
function levelUniversalPassivePool(rlvl) {
  if (!UNIVERSAL_PASSIVE_BOOKS.length) return [];
  return [UNIVERSAL_PASSIVE_BOOKS[Math.max(0, rlvl - 1) % UNIVERSAL_PASSIVE_BOOKS.length]];
}

// ── Loot boxes ────────────────────────────────────────────────────────────────
// Crafted at the forge (Кузнец → Материалы) from room-level keys. Opening one
// rolls a rarity tier from `odds`, then a random matching gear item.
// ── что вообще может выпасть из ящика ──────────────────────────────────────
// Владелец: «сделай чтоб с необычных и редких ящиков не падали артефакты,
// плащи, питомцы, крылья, удали их оттуда вообще».
//
// Оказалось, что панель ящика это УЖЕ обещала, а сервер выдавал другое. Панель
// (openBoxModal, js/ui.js) перечисляла семь слотов снаряжения, сервер же брал
// «всё, у чего есть слот, кроме use и box» — то есть на редком ящике панель
// показывала 10 предметов, а выдать могла 24. Лишние четырнадцать: пять
// артефактов, пять плащей, три питомца и крылья. На необычном сверх того ещё
// шесть баф-зелий.
//
// Поэтому список один и лежит здесь, а не по копии на каждой стороне: две
// копии одного правила — это и есть то, из-за чего панель врала.
const BOX_LOOT_SLOTS = ['weapon', 'helmet', 'body', 'gloves', 'boots', 'ring', 'belt'];

// noDrop — «этот предмет не выпадает». Панель его и не показывала, а сервер
// показывал: уникальное оружие (Меч бездны, Меч первых и ещё восемь) лежало в
// пуле редкого ящика наравне с обычным. Флаг для того и заведён.
function boxLootPool(rarity) {
  return ITEM_DEF.filter(d => d.rarity === rarity && !d.noDrop && BOX_LOOT_SLOTS.includes(d.slot));
}

const BOX_DEF = [
  {
    id: 'box_uncommon', name: 'Необычный бокс', img: '/images/material/boxu.png', slot: 'box', rarity: 'uncommon',
    keyId: 'key_uncommon', keyCost: 500,
    odds: [ { rarity: 'common', chance: 0.60 }, { rarity: 'uncommon', chance: 0.40 } ],
  },
  {
    id: 'box_rare', name: 'Редкий бокс', img: '/images/material/boxr.png', slot: 'box', rarity: 'rare',
    keyId: 'key_rare', keyCost: 500,
    odds: [ { rarity: 'common', chance: 0.30 }, { rarity: 'uncommon', chance: 0.60 }, { rarity: 'rare', chance: 0.10 } ],
  },
  // Liberty-priced, no key, no roll — crafting spends nexumCost, opening
  // always credits exactly nexumReward. A box with neither `keyId` nor `odds`,
  // which is exactly what tells craftBox/openBox (server/db/repos/craft.js)
  // to take the Liberty branch instead of the key/roll one.
  {
    id: 'liberty_bag', name: 'Мешок Либерти', img: '/images/material/libertybag.png', slot: 'box', rarity: 'epic',
    nexumCost: 600, nexumReward: 500,
  },
  // Сундуки Арены Хаоса (CHAOS_PLACE_CHESTS ниже) — награда за 1-3 место.
  // Без ключа и без броска: `contents` — ровно то, что лежит внутри,
  // открытие (craft.openBox) выдаёт всё разом. buffPotions — по столько
  // КАЖДОГО из шести баф-зелий (bp_*), shards — звёздные осколки.
  {
    id: 'chest_legend', name: 'Сундук Легенды', img: '/images/material/chest_legend.png', slot: 'box', rarity: 'legendary',
    contents: { nexum: 100, buffPotions: 5, shards: 50 },
  },
  {
    id: 'chest_hero', name: 'Сундук Героя', img: '/images/material/chest_hero.png', slot: 'box', rarity: 'epic',
    contents: { nexum: 30, buffPotions: 3, shards: 20 },
  },
  {
    id: 'chest_gladiator', name: 'Сундук Гладиатора', img: '/images/material/chest_gladiator.png', slot: 'box', rarity: 'rare',
    contents: { nexum: 20, buffPotions: 2, shards: 10 },
  },
];
// Шесть баф-зелий, что кладёт сундук (contents.buffPotions — по столько
// каждого). Тот же набор, что у бонусов магазина (_VIP_BP, server/shop.js).
const CHEST_BUFF_POTION_IDS = ['bp_hp', 'bp_exp', 'bp_gold', 'bp_regen', 'bp_atkspeed', 'bp_atk'];
const CHEST_SHARD_ID = 'star_shard';

const ITEM_DEF = [
  // ── Death Knight swords (was assassin's knife tier — same ids/progression,
  //    reforged as swords since deathknight replaced assasin) ────────────
  { id:'sw1', name:'Ржавый меч',       slot:'weapon', forClass:['deathknight'], img:'/images/wep/ck.png', atk:4,                            rarity:'common'   },
  { id:'sw2', name:'Стальной меч',     slot:'weapon', forClass:['deathknight'], img:'/images/wep/uk.png', atk:14, critChance:0.03,          rarity:'uncommon' },
  { id:'sw3', name:'Меч дракона',      slot:'weapon', forClass:['deathknight'], img:'/images/wep/rk.png', atk:23, critChance:0.05,          rarity:'rare'     },
  { id:'sw4', name:'Меч теней',        slot:'weapon', forClass:['deathknight'], img:'/images/wep/ek.png', atk:44, critChance:0.10,          rarity:'epic'     },
  { id:'sw5', name:'Меч героя',        slot:'weapon', forClass:['deathknight'], img:'/images/wep/lk.png', atk:65, critChance:0.25,          rarity:'legendary'},
  // ── Lev's axes ─────────────────────────────────────────
  { id:'tw1', name:'Ржавый топор',     slot:'weapon', forClass:['lev'], img:'/images/wep/ct.png', atk:5,                            rarity:'common'   },
  { id:'tw2', name:'Стальной топор',   slot:'weapon', forClass:['lev'], img:'/images/wep/ut.png', atk:15, def:6,                     rarity:'uncommon' },
  { id:'tw3', name:'Топор дракона',    slot:'weapon', forClass:['lev'], img:'/images/wep/rt.png', atk:23, def:10,                   rarity:'rare'     },
  { id:'tw4', name:'Топор теней',      slot:'weapon', forClass:['lev'], img:'/images/wep/et.png', atk:44, def:16,                   rarity:'epic'     },
  { id:'tw5', name:'Топор героя',      slot:'weapon', forClass:['lev'], img:'/images/wep/lt.png', atk:65, def:24,                   rarity:'legendary'},
  // ── Ranger bows ──────────────────────────────────────────
  { id:'bw1', name:'Деревянный лук',   slot:'weapon', forClass:['ranger'],  img:'/images/wep/cb.png', atk:8,                            rarity:'common'   },
  { id:'bw2', name:'Серебряный лук',   slot:'weapon', forClass:['ranger'],  img:'/images/wep/ub.png', atk:18, atkSpeed:0.03,            rarity:'uncommon' },
  { id:'bw3', name:'Лук охотника',     slot:'weapon', forClass:['ranger'],  img:'/images/wep/rb.png', atk:28, atkSpeed:0.05,            rarity:'rare'     },
  { id:'bw4', name:'Лунный лук',       slot:'weapon', forClass:['ranger'],  img:'/images/wep/eb.png', atk:60, atkSpeed:0.10,            rarity:'epic'     },
  { id:'bw5', name:'Лук героя',        slot:'weapon', forClass:['ranger'],  img:'/images/wep/lb.png', atk:100, atkSpeed:0.15, critChance:0.10, rarity:'legendary'},
  // ── Mage / Warlock staves ─────────────────────────────────
  { id:'st1', name:'Посох новичка',    slot:'weapon', forClass:['mage','warlock'], img:'/images/wep/cs.png', atk:7,                      rarity:'common'   },
  { id:'st2', name:'Посох бойца',      slot:'weapon', forClass:['mage','warlock'], img:'/images/wep/us.png', atk:17, hpPct:0.03,         rarity:'uncommon' },
  { id:'st3', name:'Посох охотника',   slot:'weapon', forClass:['mage','warlock'], img:'/images/wep/rs.png', atk:30, hpPct:0.05,         rarity:'rare'     },
  { id:'st4', name:'Посох Героя',      slot:'weapon', forClass:['mage','warlock'], img:'/images/wep/es.png', atk:60, hpPct:0.10,         rarity:'epic'     },
  { id:'st5', name:'Посох Легенды',    slot:'weapon', forClass:['mage','warlock'], img:'/images/wep/ls.png', atk:120, hpPct:0.20, critChance:0.10, rarity:'legendary'},
  // ── Rune Fighter blades ────────────────────────────────────
  { id:'rf1', name:'Ржавый рунный клинок',  slot:'weapon', forClass:['runefighter'], img:'/images/wep/cn.png', atk:6,                             rarity:'common'   },
  { id:'rf2', name:'Стальной рунный клинок',slot:'weapon', forClass:['runefighter'], img:'/images/wep/un.png', atk:16, critChance:0.03,           rarity:'uncommon' },
  { id:'rf3', name:'Клинок дракона',        slot:'weapon', forClass:['runefighter'], img:'/images/wep/rn.png', atk:26, critChance:0.06,           rarity:'rare'     },
  { id:'rf4', name:'Клинок теней',          slot:'weapon', forClass:['runefighter'], img:'/images/wep/en.png', atk:48, critChance:0.12,           rarity:'epic'     },
  { id:'rf5', name:'Клинок героя',          slot:'weapon', forClass:['runefighter'], img:'/images/wep/ln.png', atk:70, critChance:0.28,           rarity:'legendary'},
  // ── Assassin daggers ────────────────────────────────────────
  { id:'as1', name:'Ржавый кинжал',    slot:'weapon', forClass:['assassin'], img:'/images/wep/cd.png', atk:7,  critChance:0.02,                   rarity:'common'   },
  { id:'as2', name:'Стальной кинжал',  slot:'weapon', forClass:['assassin'], img:'/images/wep/ud.png', atk:17, critChance:0.06,                   rarity:'uncommon' },
  { id:'as3', name:'Кинжал дракона',   slot:'weapon', forClass:['assassin'], img:'/images/wep/rd.png', atk:27, critChance:0.10,                   rarity:'rare'     },
  { id:'as4', name:'Кинжал теней',     slot:'weapon', forClass:['assassin'], img:'/images/wep/ed.png', atk:50, critChance:0.16,                   rarity:'epic'     },
  { id:'as5', name:'Кинжал героя',     slot:'weapon', forClass:['assassin'], img:'/images/wep/ld.png', atk:74, critChance:0.32,                   rarity:'legendary'},
  // Атака редкого/эпического/легендарного снаряжения (шлем, перчи, боты,
  // кольцо, пояс) — втрое против прежней, по просьбе владельца. Оружие,
  // плащи, артефакты и уникальный сет не тронуты.
  // ── Helmet ────────────────────────────────────────────────
  { id:'hm1', name:'Кожаный шлем',     slot:'helmet', img:'/images/arm/ch.png', hp:25,           rarity:'common'   },
  { id:'hm2', name:'Железный шлем',    slot:'helmet', img:'/images/arm/uh.png', hp:50,           rarity:'uncommon' },
  { id:'hm3', name:'Платиновый шлем',  slot:'helmet', img:'/images/arm/rh.png', hp:90,  atk:12, rarity:'rare'     },
  { id:'hm4', name:'Корона героя',     slot:'helmet', img:'/images/arm/eh.png', hp:140, atk:24, rarity:'epic'     },
  { id:'hm5', name:'Шлем легенды',     slot:'helmet', img:'/images/arm/lh.png', hp:210, atk:36, rarity:'legendary'},
  // ── Body ─────────────────────────────────────────────────
  { id:'ar1', name:'Кожаная броня',    slot:'body',   img:'/images/arm/ct.png', def:5,           rarity:'common'   },
  { id:'ar2', name:'Железная броня',   slot:'body',   img:'/images/arm/ut.png', def:11,          rarity:'uncommon' },
  { id:'ar3', name:'Платиновая броня', slot:'body',   img:'/images/arm/rt.png', def:20,          rarity:'rare'     },
  { id:'ar4', name:'Доспех героя',     slot:'body',   img:'/images/arm/et.png', def:33,          rarity:'epic'     },
  { id:'ar5', name:'Доспех легенды',   slot:'body',   img:'/images/arm/lt.png', def:48, hp:50,   rarity:'legendary'},
  // ── Gloves ───────────────────────────────────────────────
  { id:'gl1', name:'Кожаные перчи',    slot:'gloves', img:'/images/arm/cg.png', atk:2,           rarity:'common'   },
  { id:'gl2', name:'Железные перчи',   slot:'gloves', img:'/images/arm/ug.png', atk:5,           rarity:'uncommon' },
  { id:'gl3', name:'Платиновые перчи', slot:'gloves', img:'/images/arm/rg.png', atk:30, rarity:'rare'     },
  { id:'gl4', name:'Перчатки героя',   slot:'gloves', img:'/images/arm/eg.png', atk:48, def:4,   rarity:'epic'     },
  { id:'gl5', name:'Перчатки легенды', slot:'gloves', img:'/images/arm/lg.png', atk:72, def:8,   rarity:'legendary'},
  // ── Boots ────────────────────────────────────────────────
  { id:'bt1', name:'Кожаные боты',     slot:'boots',  img:'/images/arm/cb.png', def:2,           rarity:'common'   },
  { id:'bt2', name:'Железные боты',    slot:'boots',  img:'/images/arm/ub.png', def:4,           rarity:'uncommon' },
  { id:'bt3', name:'Платиновые боты',  slot:'boots',  img:'/images/arm/rb.png', def:8,  atk:9, rarity:'rare'     },
  { id:'bt4', name:'Боты героя',       slot:'boots',  img:'/images/arm/eb.png', def:14, atk:15, rarity:'epic'     },
  { id:'bt5', name:'Боты легенды',     slot:'boots',  img:'/images/arm/lb.png', def:20, atk:30, rarity:'legendary'},
  // ── Ring ─────────────────────────────────────────────────
  { id:'rn1', name:'Кольцо силы',      slot:'ring',   img:'/images/acs/cr.png', atk:4,           rarity:'common'   },
  { id:'rn2', name:'Кольцо защиты',    slot:'ring',   img:'/images/acs/ur.png', def:4,           rarity:'uncommon' },
  { id:'rn3', name:'Кольцо крови',     slot:'ring',   img:'/images/acs/rr.png', atk:9, hp:40,  rarity:'rare'     },
  { id:'rn4', name:'Кольцо героя',     slot:'ring',   img:'/images/acs/er.png', atk:24, def:4,  rarity:'epic'     },
  { id:'rn5', name:'Кольцо легенды',   slot:'ring',   img:'/images/acs/lr.png', atk:42, def:8, hp:50, rarity:'legendary'},
  // ── Belt ─────────────────────────────────────────────────
  { id:'nd1', name:'Пояс силы',        slot:'belt',   img:'/images/acs/cp.png', atk:5,           rarity:'common'   },
  { id:'nd2', name:'Пояс здоровья',    slot:'belt',   img:'/images/acs/up.png', hp:60,           rarity:'uncommon' },
  { id:'nd3', name:'Пояс тьмы',        slot:'belt',   img:'/images/acs/rp.png', atk:24, hp:30,  rarity:'rare'     },
  { id:'nd4', name:'Пояс героя',       slot:'belt',   img:'/images/acs/ep.png', atk:48, hp:80,  rarity:'epic'     },
  { id:'nd5', name:'Пояс легенды',     slot:'belt',   img:'/images/acs/lp.png', atk:72, hp:120, rarity:'legendary'},
  // ── Class cloaks & artifacts (salvage-craft) ──────────────
  // One flavor per class, common+uncommon only, marked with `classItem` so
  // CLASS_GEAR_SALVAGE_RECIPES below can pool them. Crafted at the blacksmith
  // by salvaging junk gear of the target rarity (plus a flat Liberty cost)
  // rather than bought/dropped.
  // Stats started as a straight copy of the pet tier baseline (hp/atk/def +
  // one class-varying stat) then were halved, but the per-class 4th stat
  // (crit/atk-speed/hp%) made otherwise-identical items feel arbitrarily
  // different. It's now a flat, identical-across-classes bonus instead —
  // rolled into `def` for cloaks and into `atk` for artifacts, matching what
  // each slot is themed around — so every class's cloak (and every class's
  // artifact) of a given tier now has the exact same stat block, differing
  // only in name/art. Same name across both tiers of a class — the cloak art
  // already carries the tier (images/cloak/<class>_c|u.png) and the artifact
  // art has no tier variant at all (images/artifact/<class>.png, reused for
  // both).
  { id:'cloak_c_lev',         name:'Плащ танка',          slot:'cloak', classItem:true, forClass:['lev'],         img:'/images/cloak/lev_c.png',         hp:75,  atk:5,  def:10, rarity:'common'   },
  { id:'cloak_c_deathknight', name:'Плащ рыцаря смерти',  slot:'cloak', classItem:true, forClass:['deathknight'], img:'/images/cloak/deathknight_c.png', hp:75,  atk:5,  def:10, rarity:'common'   },
  { id:'cloak_c_ranger',      name:'Плащ лучника',        slot:'cloak', classItem:true, forClass:['ranger'],      img:'/images/cloak/ranger_c.png',      hp:75,  atk:5,  def:10, rarity:'common'   },
  { id:'cloak_c_mage',        name:'Плащ мага',           slot:'cloak', classItem:true, forClass:['mage'],        img:'/images/cloak/mage_c.png',        hp:75,  atk:5,  def:10, rarity:'common'   },
  { id:'cloak_c_warlock',     name:'Плащ целителя',       slot:'cloak', classItem:true, forClass:['warlock'],     img:'/images/cloak/warlock_c.png',     hp:75,  atk:5,  def:10, rarity:'common'   },
  { id:'cloak_c_runefighter', name:'Плащ рунного бойца',  slot:'cloak', classItem:true, forClass:['runefighter'], img:'/images/cloak/runefighter_c.png', hp:75,  atk:5,  def:10, rarity:'common'   },
  { id:'cloak_c_assassin',    name:'Плащ ассасина',       slot:'cloak', classItem:true, forClass:['assassin'],    img:'/images/cloak/assassin_c.png',    hp:75,  atk:5,  def:10, rarity:'common'   },
  { id:'cloak_u_lev',         name:'Плащ танка',          slot:'cloak', classItem:true, forClass:['lev'],         img:'/images/cloak/lev_u.png',         hp:150, atk:13, def:20, rarity:'uncommon' },
  { id:'cloak_u_deathknight', name:'Плащ рыцаря смерти',  slot:'cloak', classItem:true, forClass:['deathknight'], img:'/images/cloak/deathknight_u.png', hp:150, atk:13, def:20, rarity:'uncommon' },
  { id:'cloak_u_ranger',      name:'Плащ лучника',        slot:'cloak', classItem:true, forClass:['ranger'],      img:'/images/cloak/ranger_u.png',      hp:150, atk:13, def:20, rarity:'uncommon' },
  { id:'cloak_u_mage',        name:'Плащ мага',           slot:'cloak', classItem:true, forClass:['mage'],        img:'/images/cloak/mage_u.png',        hp:150, atk:13, def:20, rarity:'uncommon' },
  { id:'cloak_u_warlock',     name:'Плащ целителя',       slot:'cloak', classItem:true, forClass:['warlock'],     img:'/images/cloak/warlock_u.png',     hp:150, atk:13, def:20, rarity:'uncommon' },
  { id:'cloak_u_runefighter', name:'Плащ рунного бойца',  slot:'cloak', classItem:true, forClass:['runefighter'], img:'/images/cloak/runefighter_u.png', hp:150, atk:13, def:20, rarity:'uncommon' },
  { id:'cloak_u_assassin',    name:'Плащ ассасина',       slot:'cloak', classItem:true, forClass:['assassin'],    img:'/images/cloak/assassin_u.png',    hp:150, atk:13, def:20, rarity:'uncommon' },
  // ── редкие плащи ────────────────────────────────────────────────────────
  // Втрое больше статов, чем у необычного, плюс два процентных бонуса,
  // которых нет ни у одного другого слота: опыт и шанс выпадения предметов.
  // Оба считаются там же, где VIP-бонусы — в пути награды за убийство, а не в
  // характеристиках персонажа: это не сила, это добыча.
  { id:'cloak_r_lev',         name:'Плащ танка',          slot:'cloak', classItem:true, forClass:['lev'],         img:'/images/cloak/lev_r.png',         hp:450, atk:39, def:60, xpPct:0.20, dropPct:0.20, rarity:'rare' },
  { id:'cloak_r_deathknight', name:'Плащ рыцаря смерти',  slot:'cloak', classItem:true, forClass:['deathknight'], img:'/images/cloak/deathknight_r.png', hp:450, atk:39, def:60, xpPct:0.20, dropPct:0.20, rarity:'rare' },
  { id:'cloak_r_ranger',      name:'Плащ лучника',        slot:'cloak', classItem:true, forClass:['ranger'],      img:'/images/cloak/ranger_r.png',      hp:450, atk:39, def:60, xpPct:0.20, dropPct:0.20, rarity:'rare' },
  { id:'cloak_r_mage',        name:'Плащ мага',           slot:'cloak', classItem:true, forClass:['mage'],        img:'/images/cloak/mage_r.png',        hp:450, atk:39, def:60, xpPct:0.20, dropPct:0.20, rarity:'rare' },
  { id:'cloak_r_warlock',     name:'Плащ целителя',       slot:'cloak', classItem:true, forClass:['warlock'],     img:'/images/cloak/warlock_r.png',     hp:450, atk:39, def:60, xpPct:0.20, dropPct:0.20, rarity:'rare' },
  { id:'cloak_r_runefighter', name:'Плащ рунного бойца',  slot:'cloak', classItem:true, forClass:['runefighter'], img:'/images/cloak/runefighter_r.png', hp:450, atk:39, def:60, xpPct:0.20, dropPct:0.20, rarity:'rare' },
  { id:'cloak_r_assassin',    name:'Плащ ассасина',       slot:'cloak', classItem:true, forClass:['assassin'],    img:'/images/cloak/assassin_r.png',    hp:450, atk:39, def:60, xpPct:0.20, dropPct:0.20, rarity:'rare' },
  { id:'artifact_c_lev',         name:'Артефакт танка',         slot:'artifact', classItem:true, forClass:['lev'],         img:'/images/artifact/lev.png',         hp:75,  atk:10, def:5,  rarity:'common'   },
  { id:'artifact_c_deathknight', name:'Артефакт рыцаря смерти', slot:'artifact', classItem:true, forClass:['deathknight'], img:'/images/artifact/deathknight.png', hp:75,  atk:10, def:5,  rarity:'common'   },
  { id:'artifact_c_ranger',      name:'Артефакт лучника',       slot:'artifact', classItem:true, forClass:['ranger'],      img:'/images/artifact/ranger.png',      hp:75,  atk:10, def:5,  rarity:'common'   },
  { id:'artifact_c_mage',        name:'Артефакт мага',          slot:'artifact', classItem:true, forClass:['mage'],        img:'/images/artifact/mage.png',        hp:75,  atk:10, def:5,  rarity:'common'   },
  { id:'artifact_c_warlock',     name:'Артефакт целителя',      slot:'artifact', classItem:true, forClass:['warlock'],     img:'/images/artifact/warlock.png',     hp:75,  atk:10, def:5,  rarity:'common'   },
  // runefighter/assassin got their own art per tier instead of reusing one
  // common+uncommon image like the five classes above (img:
  // /images/artifact/<class>_c|u|r.png rather than <class>.png +
  // <class>_r.png) — the owner's asset drop for these two came with three
  // separate pieces, so all three get used rather than discarding one.
  { id:'artifact_c_runefighter', name:'Артефакт рунного бойца', slot:'artifact', classItem:true, forClass:['runefighter'], img:'/images/artifact/runefighter_c.png', hp:75,  atk:10, def:5,  rarity:'common'   },
  { id:'artifact_c_assassin',    name:'Артефакт ассасина',      slot:'artifact', classItem:true, forClass:['assassin'],    img:'/images/artifact/assassin_c.png',    hp:75,  atk:10, def:5,  rarity:'common'   },
  { id:'artifact_u_lev',         name:'Артефакт танка',         slot:'artifact', classItem:true, forClass:['lev'],         img:'/images/artifact/lev.png',         hp:150, atk:23, def:10, rarity:'uncommon' },
  { id:'artifact_u_deathknight', name:'Артефакт рыцаря смерти', slot:'artifact', classItem:true, forClass:['deathknight'], img:'/images/artifact/deathknight.png', hp:150, atk:23, def:10, rarity:'uncommon' },
  { id:'artifact_u_ranger',      name:'Артефакт лучника',       slot:'artifact', classItem:true, forClass:['ranger'],      img:'/images/artifact/ranger.png',      hp:150, atk:23, def:10, rarity:'uncommon' },
  { id:'artifact_u_mage',        name:'Артефакт мага',          slot:'artifact', classItem:true, forClass:['mage'],        img:'/images/artifact/mage.png',        hp:150, atk:23, def:10, rarity:'uncommon' },
  { id:'artifact_u_warlock',     name:'Артефакт целителя',      slot:'artifact', classItem:true, forClass:['warlock'],     img:'/images/artifact/warlock.png',     hp:150, atk:23, def:10, rarity:'uncommon' },
  { id:'artifact_u_runefighter', name:'Артефакт рунного бойца', slot:'artifact', classItem:true, forClass:['runefighter'], img:'/images/artifact/runefighter_u.png', hp:150, atk:23, def:10, rarity:'uncommon' },
  { id:'artifact_u_assassin',    name:'Артефакт ассасина',      slot:'artifact', classItem:true, forClass:['assassin'],    img:'/images/artifact/assassin_u.png',    hp:150, atk:23, def:10, rarity:'uncommon' },
  // ── редкие артефакты ────────────────────────────────────────────────────
  // Втрое больше, чем у необычного ПЛАЩА (150/13/20 × 3 = 450/39/60) — так
  // написано в задании про оба слота, дословно. Первый заход прочитал это как
  // «втрое от своего же необычного артефакта» и дал 450/69/30; владелец
  // поправил.
  //
  // Плюс та же пара процентных бонусов, что у редкого плаща. Надеть можно и
  // то и другое: тогда складывается в +40% к опыту и +40% к выпадению.
  { id:'artifact_r_lev',         name:'Артефакт танка',         slot:'artifact', classItem:true, forClass:['lev'],         img:'/images/artifact/lev_r.png',         hp:450, atk:39, def:60, xpPct:0.20, dropPct:0.20, rarity:'rare' },
  { id:'artifact_r_deathknight', name:'Артефакт рыцаря смерти', slot:'artifact', classItem:true, forClass:['deathknight'], img:'/images/artifact/deathknight_r.png', hp:450, atk:39, def:60, xpPct:0.20, dropPct:0.20, rarity:'rare' },
  { id:'artifact_r_ranger',      name:'Артефакт лучника',       slot:'artifact', classItem:true, forClass:['ranger'],      img:'/images/artifact/ranger_r.png',      hp:450, atk:39, def:60, xpPct:0.20, dropPct:0.20, rarity:'rare' },
  { id:'artifact_r_mage',        name:'Артефакт мага',          slot:'artifact', classItem:true, forClass:['mage'],        img:'/images/artifact/mage_r.png',        hp:450, atk:39, def:60, xpPct:0.20, dropPct:0.20, rarity:'rare' },
  { id:'artifact_r_warlock',     name:'Артефакт целителя',      slot:'artifact', classItem:true, forClass:['warlock'],     img:'/images/artifact/warlock_r.png',     hp:450, atk:39, def:60, xpPct:0.20, dropPct:0.20, rarity:'rare' },
  { id:'artifact_r_runefighter', name:'Артефакт рунного бойца', slot:'artifact', classItem:true, forClass:['runefighter'], img:'/images/artifact/runefighter_r.png', hp:450, atk:39, def:60, xpPct:0.20, dropPct:0.20, rarity:'rare' },
  { id:'artifact_r_assassin',    name:'Артефакт ассасина',      slot:'artifact', classItem:true, forClass:['assassin'],    img:'/images/artifact/assassin_r.png',    hp:450, atk:39, def:60, xpPct:0.20, dropPct:0.20, rarity:'rare' },
  // ── Эпические плащи и артефакты (по одному на класс) ──────────────────
  // Вдвое сильнее редких (hp/atk/def, опыт и дроп) и с PvP-бонусами:
  // pvpAtkPct — к атаке по игрокам, pvpDefPct — к защите от игроков
  // (Room._pvpAtkOf/_pvpDefOf). Крафт — CLASS_GEAR_SALVAGE_RECIPES (случайный класс), магазин GRAM — своего класса.
  { id:'cloak_e_lev', name:'Плащ танка', slot:'cloak', classItem:true, forClass:['lev'], img:'/images/cloak/lev_e.png', hp:900, atk:78, def:120, xpPct:0.40, dropPct:0.40, pvpAtkPct:0.20, pvpDefPct:0.15, rarity:'epic' },
  { id:'cloak_e_deathknight', name:'Плащ рыцаря смерти', slot:'cloak', classItem:true, forClass:['deathknight'], img:'/images/cloak/deathknight_e.png', hp:900, atk:78, def:120, xpPct:0.40, dropPct:0.40, pvpAtkPct:0.20, pvpDefPct:0.15, rarity:'epic' },
  { id:'cloak_e_ranger', name:'Плащ лучника', slot:'cloak', classItem:true, forClass:['ranger'], img:'/images/cloak/ranger_e.png', hp:900, atk:78, def:120, xpPct:0.40, dropPct:0.40, pvpAtkPct:0.20, pvpDefPct:0.15, rarity:'epic' },
  { id:'cloak_e_mage', name:'Плащ мага', slot:'cloak', classItem:true, forClass:['mage'], img:'/images/cloak/mage_e.png', hp:900, atk:78, def:120, xpPct:0.40, dropPct:0.40, pvpAtkPct:0.20, pvpDefPct:0.15, rarity:'epic' },
  { id:'cloak_e_warlock', name:'Плащ целителя', slot:'cloak', classItem:true, forClass:['warlock'], img:'/images/cloak/warlock_e.png', hp:900, atk:78, def:120, xpPct:0.40, dropPct:0.40, pvpAtkPct:0.20, pvpDefPct:0.15, rarity:'epic' },
  { id:'cloak_e_runefighter', name:'Плащ рунного бойца', slot:'cloak', classItem:true, forClass:['runefighter'], img:'/images/cloak/runefighter_e.png', hp:900, atk:78, def:120, xpPct:0.40, dropPct:0.40, pvpAtkPct:0.20, pvpDefPct:0.15, rarity:'epic' },
  { id:'cloak_e_assassin', name:'Плащ ассасина', slot:'cloak', classItem:true, forClass:['assassin'], img:'/images/cloak/assassin_e.png', hp:900, atk:78, def:120, xpPct:0.40, dropPct:0.40, pvpAtkPct:0.20, pvpDefPct:0.15, rarity:'epic' },
  { id:'artifact_e_lev', name:'Артефакт танка', slot:'artifact', classItem:true, forClass:['lev'], img:'/images/artifact/lev_e.png', hp:900, atk:78, def:120, xpPct:0.40, dropPct:0.40, pvpAtkPct:0.20, pvpDefPct:0.15, rarity:'epic' },
  { id:'artifact_e_deathknight', name:'Артефакт рыцаря смерти', slot:'artifact', classItem:true, forClass:['deathknight'], img:'/images/artifact/deathknight_e.png', hp:900, atk:78, def:120, xpPct:0.40, dropPct:0.40, pvpAtkPct:0.20, pvpDefPct:0.15, rarity:'epic' },
  { id:'artifact_e_ranger', name:'Артефакт лучника', slot:'artifact', classItem:true, forClass:['ranger'], img:'/images/artifact/ranger_e.png', hp:900, atk:78, def:120, xpPct:0.40, dropPct:0.40, pvpAtkPct:0.20, pvpDefPct:0.15, rarity:'epic' },
  { id:'artifact_e_mage', name:'Артефакт мага', slot:'artifact', classItem:true, forClass:['mage'], img:'/images/artifact/mage_e.png', hp:900, atk:78, def:120, xpPct:0.40, dropPct:0.40, pvpAtkPct:0.20, pvpDefPct:0.15, rarity:'epic' },
  { id:'artifact_e_warlock', name:'Артефакт целителя', slot:'artifact', classItem:true, forClass:['warlock'], img:'/images/artifact/warlock_e.png', hp:900, atk:78, def:120, xpPct:0.40, dropPct:0.40, pvpAtkPct:0.20, pvpDefPct:0.15, rarity:'epic' },
  { id:'artifact_e_runefighter', name:'Артефакт рунного бойца', slot:'artifact', classItem:true, forClass:['runefighter'], img:'/images/artifact/runefighter_e.png', hp:900, atk:78, def:120, xpPct:0.40, dropPct:0.40, pvpAtkPct:0.20, pvpDefPct:0.15, rarity:'epic' },
  { id:'artifact_e_assassin', name:'Артефакт ассасина', slot:'artifact', classItem:true, forClass:['assassin'], img:'/images/artifact/assassin_e.png', hp:900, atk:78, def:120, xpPct:0.40, dropPct:0.40, pvpAtkPct:0.20, pvpDefPct:0.15, rarity:'epic' },
  // ── Pets ─────────────────────────────────────────────────
  // Own equip slot (EQ_SLOTS 'pet', js/definitions.js), crafted at the forge
  // for Liberty/Nexum (PET_CRAFT_RECIPES below) — not a mob/box drop. Base
  // atk/def/hp scale with rarity like any other slot; each pet also carries
  // one small unique bonus (crit/atk-speed/hp%) so same-rarity pets aren't
  // pure duplicates of each other.
  { id:'pet_aztec',   name:'Ацтек',    slot:'pet', img:'/images/pet/pet_aztec/icon.png',   hp:150, atk:10, def:10, atkSpeed:0.10,   rarity:'common'   },
  { id:'pet_maya',    name:'Майя',     slot:'pet', img:'/images/pet/pet_maya/icon.png',    hp:150, atk:10, def:10, critChance:0.10, rarity:'common'   },
  { id:'pet_bear',    name:'Медведь',  slot:'pet', img:'/images/pet/pet_bear/icon.png',    hp:150, atk:10, def:10, hpPct:0.15,      rarity:'common'   },
  { id:'pet_medusa',  name:'Медуза',   slot:'pet', img:'/images/pet/pet_medusa/icon.png',  hp:300, atk:25, def:20, critChance:0.175,rarity:'uncommon' },
  { id:'pet_bone',    name:'Костяк',   slot:'pet', img:'/images/pet/pet_bone/icon.png',    hp:300, atk:25, def:20, atkSpeed:0.175,  rarity:'uncommon' },
  { id:'pet_ogre',    name:'Огр',      slot:'pet', img:'/images/pet/pet_ogre/icon.png',    hp:300, atk:25, def:20, hpPct:0.25,      rarity:'uncommon' },
  { id:'pet_bonessa', name:'Бонесса',  slot:'pet', img:'/images/pet/pet_bonessa/icon.png', hp:550, atk:45, def:35, critChance:0.25, rarity:'rare'     },
  { id:'pet_cyclops', name:'Циклоп',   slot:'pet', img:'/images/pet/pet_cyclops/icon.png', hp:550, atk:45, def:35, hpPct:0.40,      rarity:'rare'     },
  { id:'pet_yeti',    name:'Йети',     slot:'pet', img:'/images/pet/pet_yeti/icon.png',    hp:550, atk:45, def:35, atkSpeed:0.50,   rarity:'rare'     },
  // ── эпические ───────────────────────────────────────────────────────────
  // Одинаковая основа (100/100/1200 и +10% опыта) и по НАВЫКУ на каждого
  // вместо постоянной прибавки, которая была здесь раньше (у Грута — сила
  // крита, у Нёрба — скорость атаки, у Вилорда — процент атаки). Навык сам
  // срабатывает раз в PET_SKILL_PERIOD_MS; что именно он делает, описано в
  // PET_SKILLS ниже, а тикает его комната (_petSkillTick, server/game/
  // Room.js). Полей бонуса здесь больше нет намеренно: постоянная прибавка и
  // навык складывались бы в двойную выплату за одно и то же.
  { id:'pet_groot',   name:'Грут',     slot:'pet', img:'/images/pet/pet_groot/icon.png',   hp:1200, atk:100, def:100, xpPct:0.10, rarity:'epic' },
  { id:'pet_nerb',    name:'Нёрб',     slot:'pet', img:'/images/pet/pet_nerb/icon.png',    hp:1200, atk:100, def:100, xpPct:0.10, rarity:'epic' },
  { id:'pet_vilord',  name:'Вилорд',   slot:'pet', img:'/images/pet/pet_vilord/icon.png',  hp:1200, atk:100, def:100, xpPct:0.10, rarity:'epic' },

  // ── Крылья ──────────────────────────────────────────────────────────────
  // Новый слот, одиннадцатый. Единственный, где растёт СКОРОСТЬ БЕГА, и
  // единственный, где вещь одна на все классы, а не пять разных.
  //
  // Скорость — не косметика: её знает комната (Room), потому что от неё
  // зависит, догонит ли игрока моб. Поэтому speedPct считается на сервере
  // вместе с остальными характеристиками, а не рисуется клиентом.
  { id:'wing_c', name:'Крылья',           slot:'wings', img:'/images/wings/common.png',    atk:5,   def:5,   speedPct:0.10, rarity:'common'    },
  { id:'wing_u', name:'Крылья',           slot:'wings', img:'/images/wings/uncommon.png',  atk:10,  def:10,  speedPct:0.20, rarity:'uncommon'  },
  { id:'wing_r', name:'Крылья',           slot:'wings', img:'/images/wings/rare.png',      atk:20,  def:20,  speedPct:0.40, rarity:'rare'      },
  { id:'wing_e', name:'Крылья',           slot:'wings', img:'/images/wings/epic.png',      atk:40,  def:40,  hp:500,  speedPct:0.50, xpPct:0.10, rarity:'epic' },
  { id:'wing_l', name:'Крылья',           slot:'wings', img:'/images/wings/legendary.png', atk:100, def:100, hp:1000, speedPct:0.70, xpPct:0.20, dropPct:0.20, rarity:'legendary' },
  // ── Руны ────────────────────────────────────────────────────────────────
  // Вещь с ИНДИВИДУАЛЬНЫМ содержимым: характеристики каждой руны бросаются
  // при создании и живут в своей строке (player_items.rune, миграция 029), а
  // не в каталоге. Поэтому здесь только оболочка — вид (доспех/оружие) и
  // редкость, от которой зависит, СКОЛЬКО характеристик выпадет (см.
  // RUNE_STAT_COUNT ниже). Слот 'rune' не в ENHANCEABLE_SLOTS и не
  // стакается — две руны одной редкости почти наверняка разные вещи, и
  // сложить их в стопку значило бы потерять одну из них.
  //
  // noDrop: руны не падают с монстров (их источник — кузнец и рынок), а без
  // этой метки они попали бы в общий пул выпадения снаряжения.
  //
  // Картинка у рун доспеха здесь — только запасная: настоящая выбирается по
  // выпавшим характеристикам (runeIconOf ниже), потому что художник нарисовал
  // три разных руны на редкость, а не одну.
  { id:'rune_armor_common',     name:'Руна доспеха', slot:'rune', runeKind:'armor',  noDrop:true, img:'/images/rune/armor/chp.png', rarity:'common'    },
  { id:'rune_armor_uncommon',   name:'Руна доспеха', slot:'rune', runeKind:'armor',  noDrop:true, img:'/images/rune/armor/uhp.png', rarity:'uncommon'  },
  { id:'rune_armor_rare',       name:'Руна доспеха', slot:'rune', runeKind:'armor',  noDrop:true, img:'/images/rune/armor/rhp.png', rarity:'rare'      },
  { id:'rune_armor_epic',       name:'Руна доспеха', slot:'rune', runeKind:'armor',  noDrop:true, img:'/images/rune/armor/ehp.png', rarity:'epic'      },
  { id:'rune_armor_legendary',  name:'Руна доспеха', slot:'rune', runeKind:'armor',  noDrop:true, img:'/images/rune/armor/lhp.png', rarity:'legendary' },
  { id:'rune_weapon_common',    name:'Руна оружия',  slot:'rune', runeKind:'weapon', noDrop:true, img:'/images/rune/weapon/wcommon.png',    rarity:'common'    },
  { id:'rune_weapon_uncommon',  name:'Руна оружия',  slot:'rune', runeKind:'weapon', noDrop:true, img:'/images/rune/weapon/wuncommon.png',  rarity:'uncommon'  },
  { id:'rune_weapon_rare',      name:'Руна оружия',  slot:'rune', runeKind:'weapon', noDrop:true, img:'/images/rune/weapon/wrare.png',      rarity:'rare'      },
  { id:'rune_weapon_epic',      name:'Руна оружия',  slot:'rune', runeKind:'weapon', noDrop:true, img:'/images/rune/weapon/wepic.png',      rarity:'epic'      },
  { id:'rune_weapon_legendary', name:'Руна оружия',  slot:'rune', runeKind:'weapon', noDrop:true, img:'/images/rune/weapon/wlegendary.png', rarity:'legendary' },
  // ── HP Potions ────────────────────────────────────────────
  { id:'pt1', name:'Малое зелье',      slot:'use', img:'/images/potion/smallhp.png', hp:20, rarity:'common'   },
  { id:'pt2', name:'Большое зелье',    slot:'use', img:'/images/potion/bighp.png',   hp:500, rarity:'uncommon' },
  // ── Buff Potions ──────────────────────────────────────────
  { id:'bp_hp',       name:'Зелье здоровья',   slot:'buff_potion', img:'/images/potion/hp.png',       rarity:'uncommon', buffType:'hp',       buffDur:600, buffDesc:'+10% HP на 10 мин'            },
  { id:'bp_exp',      name:'Зелье опыта',       slot:'buff_potion', img:'/images/potion/exp.png',      rarity:'uncommon', buffType:'exp',      buffDur:600, buffDesc:'×2 опыт на 10 мин'            },
  { id:'bp_gold',     name:'Зелье золота',      slot:'buff_potion', img:'/images/potion/gold.png',     rarity:'uncommon', buffType:'gold',     buffDur:600, buffDesc:'×2 золото на 10 мин'          },
  { id:'bp_regen',    name:'Зелье регена',      slot:'buff_potion', img:'/images/potion/regen.png',    rarity:'uncommon', buffType:'regen',    buffDur:600, buffDesc:'+2 HP/сек на 10 мин'          },
  { id:'bp_atkspeed', name:'Зелье скорости',    slot:'buff_potion', img:'/images/potion/atkspeed.png', rarity:'uncommon', buffType:'atkspeed', buffDur:600, buffDesc:'+20% скорость атаки на 10 мин' },
  { id:'bp_atk',      name:'Зелье атаки',       slot:'buff_potion', img:'/images/potion/atk.png',      rarity:'uncommon', buffType:'atk',      buffDur:600, buffDesc:'+20% атаки на 10 мин'         },
];

// Pet crafting: Liberty (Nexum)-only, no recipe scrolls — crafting a rarity
// tier gives one random pet from that tier's 3 skins (ITEM_DEF entries with
// slot:'pet'). Unlike ITEM_CRAFT_RECIPES's per-item tiers (sw1→sw2→...),
// pets of the same rarity are horizontal alternatives, not a progression, so
// there's no single `itemId` to craft toward.
// Lives here (not js/definitions.js, where every other recipe table sits)
// because Nexum is server-granted/server-authoritative only (see
// _nexumBalanceCache in server/index.js) — unlike gold, a client can't be
// trusted to deduct it itself, so the craft has to be a server round-trip
// (server/index.js 'craftPet') and the server needs this table too.
// Enchant stones are no longer craftable. They used to have recipes here
// (recipe scrolls + Liberty at the forge); the table is gone rather than
// emptied so nothing can quietly resurrect it. Stones still drop from
// monsters (roomEnchantStoneChance below), come with VIP level rewards and
// are sold in the season packs — only the forge route is closed.
// The craftStone handler in server/index.js still exists and refuses, so a
// client running a cached bundle gets a clear message instead of silence.

// Epic/legendary gear tiers (sw4/5, tw4/5, …) are no longer craftable at all
// — by owner request, the "Предметы" craftsman tab keeps only Уникальное
// оружие (and now Уникальные сеты, see UNIQUE_SET_CRAFT_RECIPES below). The
// table is gone rather than emptied, same as the enchant-stone removal above,
// so nothing can quietly resurrect it. The items themselves (hm4/hm5, etc.)
// still exist in ITEM_DEF and can still drop or be found — only this forge
// route is closed. GEAR_TIER_CRAFT_RECIPES (uncommon/rare) is the same
// removal, its own comment sits where that table used to be, below the
// Уникальное оружие section.

// ── Уникальное оружие ───────────────────────────────────────────────────────
// A separate, top-end weapon line that is not part of the common→legendary
// upgrade chain: it cannot be dropped, bought or upgraded into, only crafted
// from Осколки, and those come from nothing but killing monsters. Two tiers,
// each strictly twice the corresponding tier of the ordinary line.
//
// Осколки are ordinary stackable materials, so they sell on the market and
// merge into one inventory slot per kind like every other material.
// Clan storage: how long someone must have been in the clan before they can
// put shards in or be handed any. Both halves are gated, not just depositing —
// otherwise a freshly invited alt is a way to walk the pool straight out of
// the clan.
const CLAN_STORAGE_MIN_DAYS = 10;
// What the leader pays, once, out of their own gold to open the storage for
// the whole clan. Paid once per clan, never refunded.
const CLAN_STORAGE_UNLOCK_GOLD = 1000000;

const UNIQUE_SHARD_MIN_LEVEL = 15;        // monsters below this level never drop one
const UNIQUE_SHARD_CHANCE    = 0.000002;  // per SHARD KIND, rolled independently on every kill — doubled per owner request
const UNIQUE_SHARD_MAX_QTY   = 1;         // most of one kind a single kill can yield

// Фарм-зона ("Фарм зона", server/game/dungeon.js): its monsters skip the
// normal loot table entirely (see _rollFarmZoneLoot, server/index.js) and
// instead roll only this — same per-kind-independent shape as
// UNIQUE_SHARD_CHANCE above, just flat and far higher since farming shards
// is the zone's whole point. Was 0.001 — doubled by request. Фарм зона 2's
// own rate (FARM_HIGH_SHARD_CHANCE below) is a fixed ×1.3 of this one, so it
// doubles right along with it.
const FARM_SHARD_CHANCE = 0.002;

// Фарм-зона content constants — kept here (not server/game/dungeon.js, which
// only holds its tile geometry) because the client needs them too, to build
// its own reference list of what's actually in the zone (see
// _liveFarmEnemy/_farmZoneMonsterListHtml, js/ui.js) the same way
// ARM_OFFSETS/FLOOR_ENEMIES already serve the regular bestiary.
// Liberty из обычной Фарм-зоны — 0.1% за убийство, число владельца. Раньше
// здесь стоял жёсткий ноль посреди пути награды; теперь «сколько платит эта
// зона» отвечается одним местом.
const FARM_LIBERTY_CHANCE = 0.1 / 100;
const FARM_LVL_MIN = 21;
const FARM_LVL_MAX = 30;
const FARM_MOBS_PER_ROOM = 20;
const FARM_ENTRY_LEVEL = 20;
const FARM_XP_MULT = 3; // 3x normal XP — the zone's own reward, on top of the shard chance
// Both archetypes of every arm-2 species — 21-30 sits inside arm 2's own
// 21-40 range (ARM_OFFSETS[1] = 20), so these are the species already tuned
// for exactly this level band.
const FARM_SPECIES = ['zombie_guard', 'zombie_warrior', 'lizardman_guard', 'lizardman_warrior', 'orc_guard', 'orc_warrior'];

// ── Teleport stones ──────────────────────────────────────────────────────
// A consumable bought from the merchant for Liberty (not gold — MERCHANT_SHOP
// above is gold-only) that recalls the player to the hub from any floor,
// after a channelled cast (see TELEPORT_CAST_MS) that holds them still —
// useTeleportStone, server/index.js.
const TELEPORT_STONE_PRICE = 5;  // Liberty (Nexum) per stone
const TELEPORT_CAST_MS = 7000;   // channel time before the recall lands

// Advanced-skill book roll (_rollFarmZoneLoot, server/index.js): one flat
// roll per kill, same "roll once, pick a random book from the pool" shape
// _rollMobLoot's own skillKey-book roll already uses. Originally scaled down
// from the normal roll's own pre-dropMult base rate (0.00002/100), then
// bumped ×100 on top of that per user request — Фарм-зона's whole point is
// being the fast route to these. Only rolled for farmZone kills, never
// regular ones.
const FARM_ADV_SKILL_BOOK_CHANCE = 0.00002 / 100 * 100; // 0.00002

// Enchant stones, Фарм-зона's other kill-loot roll (_rollFarmZoneLoot).
// Originally 5x/3x the book chance above; no longer derived from it now
// that normal and safe are bumped by different factors (×100/×50) than the
// book roll's own ×100 — each is its own flat number below, still
// traceable back to that original book×5/book×3 baseline.
const FARM_NORM_STONE_CHANCE  = 0.00002 / 100 * 5 * 100; // book(orig)×5, ×100 = 0.0001
const FARM_BLESS_STONE_CHANCE = 0.00002 / 100 * 3 * 50;  // book(orig)×3, ×50  = 0.00003
// Самоцветы Кодекса (GEM_CODEX) — по броску на каждый вид, ставками заточки.
const FARM_GEM_COMMON_CHANCE = FARM_NORM_STONE_CHANCE;   // gem_jewel, gem_red
const FARM_GEM_RARE_CHANCE   = FARM_BLESS_STONE_CHANCE;  // gem_shard, gem_stone

// Epic/legendary recipe scrolls, Фарм-зона's other kill-loot roll — flat
// rates given directly (0.01%/0.001%, swapped with Фарм зона 2's own pair
// below by request), not derived from the book chance the way the enchant
// stones above are. Independent rolls, not split per species like the
// shards/books: a recipe isn't tied to any class or unique weapon, so every
// species in the zone drops both at the same rate.
const FARM_EPIC_RECIPE_CHANCE      = 0.01 / 100;
const FARM_LEGENDARY_RECIPE_CHANCE = 0.001 / 100;

// ── «раскидать дроп по разным монстрам» ───────────────────────
// Деление пула по видам монстров зоны — round-robin по списку в его
// собственном порядке: id №0 первому виду, №1 второму, и так по кругу. 20 книг
// на 6 видов дают 4/4/3/3/3/3, 16 — 3/3/3/3/2/2.
//
// Ставка при этом НЕ делится. Каждый вид роняет свой пул с той же полной
// вероятностью — меняется только то, ЧТО именно выпадет, а не как часто.
// Иначе «раскидать» означало бы просто урезать зону вшестеро.
//
// `offset` сдвигает начало раздачи. Он нужен, когда один и тот же вид делит
// несколько пулов сразу (Фарм зона 2 ниже делит четыре): без сдвига
// монстр, которому достались книги мага, получил бы и пассивки мага, и снова
// мага во второй профессии — набор вида читался бы как «класс такой-то»,
// хотя никакой привязки к классу тут нет и не задумано.
function _splitAcrossSpecies(ids, species, offset = 0) {
  const out = {};
  species.forEach(sp => { out[sp] = []; });
  ids.forEach((id, i) => { out[species[(i + offset) % species.length]].push(id); });
  return out;
}

// Which advanced-skill books each Фарм-зона species can drop. The full
// 20-book pool (_ADV_SKILL_BOOK_SRC, 5 classes × Q/W/E/R) split round-robin
// across the 6 species — in that source list's own class/skill order — gives
// every species its own distinct 3-4 book subset instead of the single
// shared pool every species used to roll from. No thematic pairing intended,
// just an even, deterministic split.
const FARM_SPECIES_BOOKS = _splitAcrossSpecies(
  _ADV_SKILL_BOOK_SRC.map(([cls, key]) => `book_adv_${cls}_${key}`), FARM_SPECIES);

// How many of EVERY kind one weapon costs. All 20 are required, so the two
// numbers below mean 20 000 and 100 000 shards respectively.
const UNIQUE_SHARD_COST = { epic: 1000, legendary: 5000 };

// The 20 kinds. Order is display order (forge recipe list, inventory).
const UNIQUE_SHARDS = [
  { id:'shard_amethyst', name:'Осколок аметиста', img:'/images/uniq/shard/amethyst.png' },
  { id:'shard_dusk',     name:'Осколок сумрака',  img:'/images/uniq/shard/dusk.png'     },
  { id:'shard_gold',     name:'Осколок золота',   img:'/images/uniq/shard/gold.png'     },
  { id:'shard_lilac',    name:'Осколок сирени',   img:'/images/uniq/shard/lilac.png'    },
  { id:'shard_azure',    name:'Осколок лазури',   img:'/images/uniq/shard/azure.png'    },
  { id:'shard_verdant',  name:'Осколок листвы',   img:'/images/uniq/shard/verdant.png'  },
  { id:'shard_ember',    name:'Осколок углей',    img:'/images/uniq/shard/ember.png'    },
  { id:'shard_amber',    name:'Осколок янтаря',   img:'/images/uniq/shard/amber.png'    },
  { id:'shard_star',     name:'Осколок звезды',   img:'/images/uniq/shard/star.png'     },
  { id:'shard_copper',   name:'Осколок меди',     img:'/images/uniq/shard/copper.png'   },
  { id:'shard_onyx',     name:'Осколок оникса',   img:'/images/uniq/shard/onyx.png'     },
  { id:'shard_pearl',    name:'Осколок жемчуга',  img:'/images/uniq/shard/pearl.png'    },
  { id:'shard_ruby',     name:'Осколок рубина',   img:'/images/uniq/shard/ruby.png'     },
  { id:'shard_arcane',   name:'Осколок чар',      img:'/images/uniq/shard/arcane.png'   },
  { id:'shard_rune',     name:'Осколок руны',     img:'/images/uniq/shard/rune.png'     },
  { id:'shard_frost',    name:'Осколок инея',     img:'/images/uniq/shard/frost.png'    },
  { id:'shard_flame',    name:'Осколок пламени',  img:'/images/uniq/shard/flame.png'    },
  { id:'shard_sunset',   name:'Осколок заката',   img:'/images/uniq/shard/sunset.png'   },
  { id:'shard_thunder',  name:'Осколок грозы',    img:'/images/uniq/shard/thunder.png'  },
  { id:'shard_void',     name:'Осколок пустоты',  img:'/images/uniq/shard/void.png'     },
];

// Which unique-weapon shards each Фарм-зона species can drop — same
// round-robin split (and the same 4/4/3/3/3/3 shape) as FARM_SPECIES_BOOKS
// above, in UNIQUE_SHARDS' own display order. Each shard in a species' own
// subset still rolls independently at FARM_SHARD_CHANCE per kill, exactly
// as before — only WHICH 20 shards a given species can drop changes, not
// the per-shard rate — so every species has its own distinct shard subset
// instead of all 20 being rollable off any kill regardless of species.
const FARM_SPECIES_SHARDS = _splitAcrossSpecies(UNIQUE_SHARDS.map(sh => sh.id), FARM_SPECIES);

// ── Фарм зона 2 ──────────────────────────────────────────────────────────
// ВНИМАНИЕ ПРО ИМЕНА. Ниже по файлу есть FARM2_*, а в коде — floor `farmZone2`
// и события `farm2Group*`. Это НЕ эта зона: так называется «Элитная
// фарм-зона», и её имя вшито в уже записанные строки журнала (mode='farm2')
// и в протокол её лобби — переименование осиротило бы и то, и другое.
// Поэтому вторая ОБЫЧНАЯ фарм-зона живёт под своим префиксом
// FARM_HIGH_ / floor `farmHigh`, а farmZone2 остаётся за Элитной.
//
// По устройству это копия обычной Фарм-зоны, а не Элитной: свой пункт в
// списке телепорта хаба, свободный вход в одиночку с FARM_HIGH_ENTRY_LEVEL,
// без группы, без дневного лимита времени и без каскадного вывода. Те же
// четыре комнаты 2x2 (generateFarmHigh, server/game/dungeon.js), тот же
// половинный множитель статов, те же монстры, которые не бросаются сами.
// Отличаются три вещи: полоса уровней, виды и таблица дропа.
const FARM_HIGH_LVL_MIN = 40;
const FARM_HIGH_LVL_MAX = 53;
// «Отдельный телепорт в фарм зону 2, с 40 уровня» — вход открывается ровно на
// нижней границе полосы, в отличие от обычной Фарм-зоны (вход 20, полоса
// 21-30) и от Элитной (вход 25 при полосе 30-40).
const FARM_HIGH_ENTRY_LEVEL = 40;
const FARM_HIGH_MOBS_PER_ROOM = 20;
const FARM_HIGH_XP_MULT = 3; // как в обычной Фарм-зоне — награда самой зоны поверх её таблицы дропа
// 0.1% за убийство — та же ставка, что у обычной Фарм-зоны: это фарм-зона, а
// не Элитная с её 0.3%.
const FARM_HIGH_LIBERTY_CHANCE = 0.1 / 100;
// Растения/вампиры/бехолдеры — виды рукава 3 (FLOOR_ENEMIES[3]), потому что
// 40-53 лежит именно в его полосе (41-60). Обычная Фарм-зона стоит на видах
// рукава 2, так что по монстрам две зоны различимы с первого взгляда.
//
// Порядок этого списка — не косметика: по нему делятся четыре пула ниже
// (_splitAcrossSpecies), так что переставить его местами значит перераздать
// весь дроп зоны.
const FARM_HIGH_SPECIES = FLOOR_ENEMIES[3].species.flatMap(sp => [`${sp}_guard`, `${sp}_warrior`]);

// ── Снаряжение: common → epic, по одному независимому броску на редкость ───
// Не «одна ставка, потом жребий редкости», как в коридорах
// (itemDropChanceAtLevel + itemRarityForLevel, где уровень монстра решает
// РОВНО ОДНУ доступную редкость), а четыре отдельных броска. Здесь так и
// задумано: зона отдаёт весь ряд от common до epic с одного и того же
// монстра, и каждая редкость стоит ровно столько, сколько написано, не
// завися от того, что выпало соседней.
//
// legendary в таблице нет — это потолок коридора 4 (61-78) и крафта, а не
// фарм-зоны. Уникального оружия тут тоже нет: оно остаётся исключением
// Элитной зоны (FARM2_UNIQUE_WEAPON_CHANCE ниже), которая берётся только
// полной группой и под дневным лимитом.
const FARM_HIGH_GEAR_CHANCE = {
  common:   0.005  / 100,
  uncommon: 0.005  / 100,
  rare:     0.005  / 100,
  epic:     0.0003 / 100,
};

// Книги. Три независимых броска, по одному на набор:
//   первая профессия  — 20 базовых книг Q/W/E/R (skillKey);
//   вторая профессия  — 20 книг «2 профессии» (advSkillKey);
//   пассивки          — 16 книг пассивных навыков (passiveId), 10 классовых
//                       и 6 универсальных.
//
// Ни один из трёх не отбирается по уровню монстра, в отличие от коридоров
// (levelSkillBookPool и соседи выше, где на каждом уровне доступны только 5
// книг из 20): все 56 книг игры достижимы в этой зоне — но не с одного вида
// монстра, см. деление ниже.
const FARM_HIGH_SKILL_BOOK_CHANCE     = 0.0009 / 100;
const FARM_HIGH_ADV_SKILL_BOOK_CHANCE = 0.0007 / 100;
const FARM_HIGH_PASSIVE_BOOK_CHANCE   = 0.0009 / 100;

// Осколки уникального оружия — то же независимое поштучное поведение, что и
// FARM_SHARD_CHANCE в обычной Фарм-зоне (один бросок на каждый вид осколка),
// просто ×1.3 выше по прямому запросу владельца. Делится по видам монстров
// зоны (FARM_HIGH_SPECIES_SHARDS ниже), как и книги выше.
const FARM_HIGH_SHARD_CHANCE = FARM_SHARD_CHANCE * 1.3;

// Общее для всей зоны, без деления по видам: камень заточки — один предмет,
// а рецепт не привязан ни к классу, ни к слоту. Epic/legendary — 0.05%/0.005%,
// поменяны местами с обычной Фарм-зоной по запросу.
const FARM_HIGH_NORM_STONE_CHANCE       = 0.05  / 100;
const FARM_HIGH_EPIC_RECIPE_CHANCE      = 0.05  / 100;
const FARM_HIGH_LEGENDARY_RECIPE_CHANCE = 0.005 / 100;
// Камень БЕЗОПАСНОЙ заточки — добавлен позже, той же ставкой, что и в обычной
// Фарм-зоне (FARM_BLESS_STONE_CHANCE), без ×1.3: тот множитель просили только
// для осколков, здесь — «шанс тот же, как и в фарм зоне».
const FARM_HIGH_BLESS_STONE_CHANCE = FARM_BLESS_STONE_CHANCE;

// ── И то же самое «раскидано по разным монстрам» ────────────────────────────
// Ставки выше — общие для всей зоны: любой её монстр роняет epic-шмот с
// шансом 0.0003%, книгу первой профессии с 0.0009% и так далее. Делится не
// шанс, а ПУЛ: от какого вида что именно можно получить.
//
// Снаряжение делится по СЛОТАМ, а не поштучно, потому что слот — это то, что
// игрок держит в голове («с вампиров броня, с бехолдеров кольца»), а
// перечень из десяти id — нет. В каждой из четырёх редкостей ровно один и тот
// же расклад: 4 оружия + по одной вещи на каждый из шести остальных слотов,
// поэтому у любого вида непустой пул на любой редкости.
//
// Шестой вид берёт два слота: слотов семь, видов шесть.
const FARM_HIGH_SPECIES_GEAR_SLOTS = {
  [FARM_HIGH_SPECIES[0]]: ['weapon'],
  [FARM_HIGH_SPECIES[1]]: ['helmet'],
  [FARM_HIGH_SPECIES[2]]: ['body'],
  [FARM_HIGH_SPECIES[3]]: ['gloves'],
  [FARM_HIGH_SPECIES[4]]: ['boots'],
  [FARM_HIGH_SPECIES[5]]: ['ring', 'belt'],
};

// Три книжных пула — round-robin по тем же шести видам. Смещения 0/2/4
// разводят наборы: вид, которому досталась книга Q лева в первой профессии,
// во второй профессии и в пассивках получает уже книги других классов, и его
// набор не читается как «монстр одного класса».
const FARM_HIGH_SPECIES_SKILL_BOOKS = _splitAcrossSpecies(
  _SKILL_BOOK_SRC.map(([cls, key]) => `book_${cls}_${key}`), FARM_HIGH_SPECIES, 0);
const FARM_HIGH_SPECIES_ADV_BOOKS = _splitAcrossSpecies(
  _ADV_SKILL_BOOK_SRC.map(([cls, key]) => `book_adv_${cls}_${key}`), FARM_HIGH_SPECIES, 2);
const FARM_HIGH_SPECIES_PASSIVE_BOOKS = _splitAcrossSpecies(
  CRAFT_MATS.filter(m => m.passiveId).map(m => m.id), FARM_HIGH_SPECIES, 4);

// Осколки — тот же round-robin по видам зоны, что и книги выше. Смещение не
// того же смысла ради, что у книг (осколки не подписаны классом, «читается
// как класс такой-то» тут неоткуда взяться) — просто своё собственное 1,
// чтобы не повторять один-в-один разбивку книг первой профессии (смещение 0).
const FARM_HIGH_SPECIES_SHARDS = _splitAcrossSpecies(UNIQUE_SHARDS.map(sh => sh.id), FARM_HIGH_SPECIES, 1);

// ── Мир ──────────────────────────────────────────────────────────────────
// Заказ: «локацию не как сейчас комнаты, а открытая локация, в разных точках
// спавнятся монстры пачками, локация называется Мир, с 35 уровня, монстры
// 40-59, споты разные как в ММОРПГ — топ, лоу, так же спот, где появляется
// босс 60 уровня».
//
// Поэтому здесь нет ни комнат, ни коридоров: один большой открытый этаж
// (generateWorld, server/game/dungeon.js) с камнями и деревьями поперёк
// поля, а монстры стоят ПАЧКАМИ на именованных спотах. Спот — это точка на
// карте со своей полосой уровней и видами; чем дальше на восток от входа,
// тем он злее. Ударил одного из пачки — проснулась вся пачка (packMateIds,
// Room.js's _wakePack), как в Элитной зоне.
//
// Три яруса спотов:
//   low — 40-45, у входа. Пачки по 3, сами не бросаются (как в фарм-зонах),
//         чтобы игрок 35-39 уровня мог зайти и осмотреться, не умерев на пороге.
//   mid — 46-52, середина карты. Пачки по 4, агрятся на подходе.
//   top — 53-59, дальний восток. Пачки по 5, агрятся.
// И отдельный спот босса — Владыка Мира, 60 уровень, на краю карты за
// последним топ-спотом. Его таймер — общий механизм боссов коридоров
// (arm: 'world', boss_state в базе), так что рестарт сервера его не воскресит.
//
// Виды — те же шесть, что у Фарм зоны 2 (FARM_HIGH_SPECIES, рукав 3), и
// таблица дропа её же (_rollFarmHighLoot): 40-59 лежит в той же полосе
// рукава, а деление пулов по видам работает без своей копии таблиц.
const WORLD_ENTRY_LEVEL = 35;
const WORLD_LVL_MIN = 40;
const WORLD_LVL_MAX = 59;
const WORLD_BOSS_LEVEL = 60;
// Сила обычных монстров Мира: здоровье, атака и защита ×2 («усиль защиту,
// атаку, здоровье монстров на карте Мир в 2 раза») — поверх половинения
// пачек (WEAK_MULT в generateWorld), то есть hp/atk = базовая кривая ×1,
// def = ×2. Владыка Мира этим не задет — у него свой WORLD_BOSS_HP_MULT.
const WORLD_MOB_STAT_MULT = 2;
const WORLD_XP_MULT = 10; // «опыт х10» — владелец; было ×3, как в фарм-зонах
const WORLD_LIBERTY_CHANCE = FARM_HIGH_LIBERTY_CHANCE;
// Свитки уникальных сетов (dungeon_scroll_<класс>, те же, что в Подземелье —
// UNIQUE_SET_CRAFT_RECIPES) — у каждого спота свой набор (WORLD_SPOTS[].scrolls):
// лоу и мид — по одному классу на спот, а три топ-спота вместе дают все семь.
// По независимому броску на каждый свиток спота, 0.003% — «шансы у всех свитков
// 0.003%», и падают любому классу, а не только своему.
const WORLD_SCROLL_CHANCE = 0.003 / 100;
// Монета удачи (clover_coin, Кодекс самоцветов) — 0.003% за убийство любого
// монстра Мира и Трона LIBERTY (уточнение владельца: «настоящий шанс 0.003%»): один бросок,
// отдельный от таблицы зоны. Владыке — со своим WORLD_BOSS_DROP_MULT, как и
// всей его таблице.
const WORLD_CLOVER_CHANCE = 0.003 / 100;
// Владыка — босс 60 уровня по кривой 'boss' (×10 HP) и ещё ×3 сверху: его
// бьют группой, раз в 1-2 часа, а не в одиночку на проходе коридора.
const WORLD_BOSS_HP_MULT = 3;
// Множитель к шансам таблицы зоны для убийства Владыки — плюс обычные
// боссовые сундуки и камни (rollLoot, server/handlers2/world.js).
const WORLD_BOSS_DROP_MULT = 50;
// Очки опыта клану того, кто нанёс Владыке последний удар
// (server/handlers2/world.js, onKill).
const WORLD_BOSS_CLAN_XP = 30;
// ── Бездна ──────────────────────────────────────────────────────────────────
// Та же открытая карта, что у Мира (generateWorld({ abyss: true }), server/
// game/dungeon.js), — те же споты, пачки и дроп Мира (флаг openWorld у
// монстров), но все монстры ABYSS_MOB_LEVEL уровня, а их сила ×ABYSS_MOB_STAT_MULT
// к монстрам Мира («усиль мобов там в 2 раза»): здоровье и атака — базовая
// кривая 60 уровня ×2, защита ×4. Владыки нет. Вход с ABYSS_ENTRY_LEVEL.
// Все споты агрятся на подходе — это не место «осмотреться».
const ABYSS_ENTRY_LEVEL = 50;
const ABYSS_MOB_LEVEL = 60;
const ABYSS_MOB_STAT_MULT = 2;
const ABYSS_XP_MULT = WORLD_XP_MULT;
// Дроп Бездны — всё, что падает в Подземелье (_rollAbyssLoot, server/game/
// loot.js: таблица Фарм зоны 2 + свиток уникального сета любого класса с
// шансом Подземелья), но вместо эпического снаряжения — легендарное, тем же
// шансом. Сверху — то, что уже давал Мир: монета удачи, свитки спотов, Liberty.
const ABYSS_GEAR_RARITY_SWAP = { epic: 'legendary' };
// Имена спотов Бездны — по id спотов Мира (WORLD_SPOTS), позиции те же.
const ABYSS_SPOT_NAMES = {
  road: 'Пепельный тракт', glade: 'Выжженная поляна', mill: 'Мёртвая мельница', ravine: 'Огненные овраги',
  grove: 'Обугленная роща', crypts: 'Склепы падших', stones: 'Круг костей',
  abyss: 'Пасть Бездны', cliff: 'Кровавый утёс', throne: 'Сердце Бездны',
};

// ── Босс Подземелья ─────────────────────────────────────────────────────────
// Стоит на центральной площади общей локации Подземелья (generateDungeonHub,
// server/game/dungeon.js). «В 5 раз сильнее босса в мире и здоровье тоже» —
// здоровье, атака и защита Владыки Мира ×DUNGEON_BOSS_MULT. Дроп — тот же, что
// у Владыки (таблица Мира ×WORLD_BOSS_DROP_MULT, монета удачи, Liberty,
// боссовые сундуки и камни), плюс DUNGEON_BOSS_UNIQUE_SET_CHANCE на одну
// случайную часть любого уникального сета (UNIQUE_SET_ITEMS, любой класс).
// Возрождается раз в сутки в случайное время — dungeonBossNextSpawnAt ниже.
const DUNGEON_BOSS_MULT = 5;
const DUNGEON_BOSS_UNIQUE_SET_CHANCE = 0.01;
const DUNGEON_BOSS_NAME = 'Владыка Подземелья';
// Атака — ×DUNGEON_BOSS_MULT, но поделённая на DUNGEON_BOSS_ATK_DIV («атаку
// уменьши в 3 раза»): итого ×5/3 к Владыке Мира. Бьёт издалека, с
// DUNGEON_BOSS_ATK_RANGE пикселей (у лучника 210, босс крупнее).
const DUNGEON_BOSS_ATK_DIV = 3;
// Здоровье — ещё ×DUNGEON_BOSS_HP_MULT поверх ×DUNGEON_BOSS_MULT («увеличь
// здоровье в 4 раза»): итого ×20 к Владыке Мира.
const DUNGEON_BOSS_HP_MULT = 4;
const DUNGEON_BOSS_ATK_RANGE = 240;
// Ближний бой (CHAR_DEF[..].atkType === 'melee': Танк, Рыцарь Смерти, Рунный
// боец, Ассасин) должен подойти к Владыке вплотную, поэтому против его
// обычных ударов их защита считается ×DUNGEON_BOSS_MELEE_DEF_MULT (Room.js,
// удар монстра). Массовый удар (DUNGEON_BOSS_SLAM) идёт мимо защиты — для
// ближнего боя у него свой, меньший процент (meleeMinPct/meleeMaxPct).
const DUNGEON_BOSS_MELEE_DEF_MULT = 4;
// Очки опыта клану того, кто добил Владыку Подземелья (как WORLD_BOSS_CLAN_XP
// у Владыки Мира), источник 'dungeon_boss' во «Вкладе».
const DUNGEON_BOSS_CLAN_XP = 2000;
// Звёздные осколки (star_shard) — с каждого убийства, случайно от и до.
const DUNGEON_BOSS_STAR_SHARDS = [50, 300];
// Массовый удар Владыки Подземелья (Room.js, _bossSlamTick): каждые
// everyMinMs-everyMaxMs под ним появляется красный круг радиуса r, который
// наполняется windupMs; кто к концу остался внутри — теряет от minPct до
// maxPct максимального здоровья. Пока круг наполняется, босс стоит на месте
// и обычными ударами не бьёт. Ближний бой (atkType 'melee') вынужден стоять
// вплотную, поэтому теряет меньше — от meleeMinPct до meleeMaxPct.
const DUNGEON_BOSS_SLAM = { r: 200, windupMs: 2500, everyMinMs: 10000, everyMaxMs: 15000, minPct: 0.9, maxPct: 1.0, meleeMinPct: 0.3, meleeMaxPct: 0.5 };
// ── Трон LIBERTY🗽 ──────────────────────────────────────────────────────────
// Вместо прежних коридора 60 уровня (right), Мира и Бездны — одна локация
// (generateThrone, server/game/dungeon.js), устроенная как Подземелье: в центре
// площадь, кольцами вокруг — споты. Монстры спотов — те же, что были в
// коридоре 60 уровня (Древень/Демон, 61-77, двадцать спотов). На площадях —
// три босса прежних локаций: Демон коридора (его прежний дроп, arm 'right'),
// Владыка Мира (дроп Владыки Мира, arm 'openWorld') и Владыка Бездны (дроп
// Бездны ×WORLD_BOSS_DROP_MULT, arm 'abyss') — у всех таймер 1-2 часа. В
// центре — эпический босс (arm 'throne'): раз в неделю, весь дроп Владыки Мира
// и со 100% одна случайная часть уникального сета любого класса.
const THRONE_NAME = 'Трон LIBERTY🗽';
// Вход на Трон — с уровня самых младших монстров его спотов (61, как дверь
// прежнего коридора 60 уровня — ARM_LEVEL_REQ.right). Кодекс больше не нужен
// («Убери у трона условия кодекса, только уровень оставь»): 0 закрытых
// наборов — проверка кодекса в resolveFloor (server/world.js), отказе
// enterLocation и телепорте клиента всегда проходит.
const THRONE_ENTRY_LEVEL = ARM_LEVEL_REQ.right;
const THRONE_ENTRY_CODEX = 0;
const ABYSS_BOSS_NAME = 'Владыка Бездны';
const THRONE_EPIC_NAME = 'Император LIBERTY';
// Сила эпического: как у Владыки Подземелья (здоровье, атака, защита, дальний
// бой, массовый удар), здоровье ещё ×THRONE_EPIC_HP_MULT — он раз в неделю.
const THRONE_EPIC_HP_MULT = 2;
const THRONE_EPIC_CLAN_XP = 5000;
// Опыт со ВСЕХ монстров Трона (и боссов) — ×THRONE_XP_MULT к базовому опыту
// монстра, до деления на пати и до VIP/билета/клана/зелий
// (server/handlers2/world.js, baseXp).
const THRONE_XP_MULT = 3; // «опыт х3» — владелец; было ×2
// Споты с порогом по уровню: в этажах прокачки и в Троне вокруг каждого спота
// невидимая стена — войти можно с уровня «нижний уровень спота минус
// SPOT_GATE_SLACK» (spot.req, server/game/floors.js). Стена — круг радиусом
// spot.r + SPOT_GATE_PAD_TILES клеток. Не пускает сервер (Room.updatePlayerPos)
// и не даёт бить монстров внутри закрытого круга снаружи (attackEnemy,
// skillAttackEnemy); клиент рисует красный круг с замком и не ведёт туда АВТО.
// Выйти из круга можно всегда — запирается только вход.
const SPOT_GATE_FLOORS = ['left', 'top', 'bottom', 'throne'];
const SPOT_GATE_SLACK = 0;
const SPOT_GATE_PAD_TILES = 1;
// Порог входа на спот (0 — без порога) и попадает ли точка в закрытый круг.
function spotGateReq(sp) { return sp && sp.req > 0 ? sp.req : 0; }
function spotGateLockedAt(spots, x, y, lvl) {
  if (!spots) return null;
  const L = Number(lvl) || 1;
  for (const sp of spots) {
    if (!sp.req || L >= sp.req) continue;
    const r = sp.gateR || sp.r;
    if ((x - sp.x) ** 2 + (y - sp.y) ** 2 <= r * r) return sp;
  }
  return null;
}
// Легендарные вещи (снаряжение из ITEM_DEF) на Троне падают в 10 раз реже:
// каждая выпавшая остаётся с этим шансом (rollLoot, server/handlers2/world.js).
// Гарантированная часть уникального сета с Императора — не бросок, её не режет.
const THRONE_LEGENDARY_DROP_MULT = 0.1;
// Появляется раз в неделю: воскресенье, 20:00 МСК. Убили — следующее воскресенье.
const THRONE_EPIC_DAYS_MSK = [0];
const THRONE_EPIC_HOURS_MSK = [20];
function throneEpicNextSpawnAt(from = Date.now()) {
  return nextEventStartAt(THRONE_EPIC_DAYS_MSK, THRONE_EPIC_HOURS_MSK, from);
}

// Размер этажа в тайлах.
const WORLD_W = 150;
const WORLD_H = 110;
// Вход — западный край, середина по высоте.
const WORLD_SPAWN = { x: 12, y: 55 };
const WORLD_TIERS = {
  low: { packSize: 3, selfAggro: false },
  mid: { packSize: 4, selfAggro: true },
  top: { packSize: 5, selfAggro: true },
};
// x/y — центр спота в тайлах, r — радиус, в котором стоят пачки, packs —
// сколько пачек, species — индексы в FARM_HIGH_SPECIES (растения 0-1,
// вампиры 2-3, бехолдеры 4-5). Порядок — от входа к боссу.
//
// Карта делится на три края двумя естественными преградами (generateWorld):
// река WORLD_RIVER_X с тремя мостами отделяет луг лоу-спотов от леса
// мид-спотов, скальная гряда WORLD_RIDGE_X с тремя перевалами — лес от
// выжженных пустошей топ-спотов. Споты расставлены так, чтобы ни один не
// касался ни реки, ни гряды.
const WORLD_RIVER_X = 61;
const WORLD_RIDGE_X = 99;
const WORLD_SPOTS = [
  { id: 'road',     name: 'Заросший тракт',   tier: 'low', x: 30,  y: 40, r: 6, lvl: [40, 42], packs: 4, species: [0, 1], scrolls: ['lev'] },
  { id: 'glade',    name: 'Тихая поляна',     tier: 'low', x: 30,  y: 72, r: 6, lvl: [40, 42], packs: 4, species: [0, 1], scrolls: ['deathknight'] },
  { id: 'mill',     name: 'Старая мельница',  tier: 'low', x: 46,  y: 22, r: 7, lvl: [43, 45], packs: 5, species: [1, 2], scrolls: ['ranger'] },
  { id: 'ravine',   name: 'Сырые овраги',     tier: 'low', x: 47,  y: 88, r: 7, lvl: [43, 45], packs: 5, species: [0, 2], scrolls: ['mage'] },
  { id: 'grove',    name: 'Гнилая роща',      tier: 'mid', x: 78,  y: 66, r: 8, lvl: [46, 49], packs: 5, species: [2, 3], scrolls: ['warlock'] },
  { id: 'crypts',   name: 'Вампирьи склепы',  tier: 'mid', x: 82,  y: 22, r: 7, lvl: [49, 52], packs: 4, species: [2, 3], scrolls: ['runefighter'] },
  { id: 'stones',   name: 'Каменный круг',    tier: 'mid', x: 84,  y: 92, r: 6, lvl: [49, 52], packs: 4, species: [3, 4], scrolls: ['assassin'] },
  { id: 'abyss',    name: 'Око бездны',       tier: 'top', x: 112, y: 28, r: 7, lvl: [53, 56], packs: 4, species: [4, 5], scrolls: ['lev', 'deathknight', 'ranger'] },
  { id: 'cliff',    name: 'Чёрный утёс',      tier: 'top', x: 113, y: 84, r: 7, lvl: [53, 56], packs: 4, species: [3, 5], scrolls: ['mage', 'warlock'] },
  { id: 'throne',   name: 'Преддверие трона', tier: 'top', x: 120, y: 55, r: 6, lvl: [57, 59], packs: 3, species: [4, 5], scrolls: ['runefighter', 'assassin'] },
];
const WORLD_BOSS_SPOT = { id: 'lord', name: 'Трон Владыки', x: 137, y: 55, r: 4, bossName: 'Владыка Мира' };
// Дороги — ломаные по тайлам. Первая — тракт от входа через средний мост и
// средний перевал к трону; остальные — ответвления к спотам и северный/южный
// обходы через свои мосты и перевалы. Там, где дорога пересекает реку,
// получается мост, где гряду — перевал.
const WORLD_ROADS = [
  [[6, 55], [22, 55], [40, 57], [61, 56], [88, 52], [99, 55], [114, 55], [131, 55]],
  [[22, 55], [27, 47]],
  [[22, 55], [27, 65]],
  [[40, 57], [44, 30]],
  [[40, 57], [45, 80]],
  [[46, 22], [61, 19], [82, 22], [99, 26], [112, 28]],
  [[47, 88], [61, 91], [84, 92], [99, 88], [113, 84]],
  [[88, 52], [80, 58]],
  [[88, 52], [84, 30]],
  [[80, 74], [84, 86]],
];
// Коды местности, которые сервер шлёт клиенту в openWorld.terrain (RLE, см.
// _worldTerrainRle, server/game/dungeon.js) — по ним js/zones.js выбирает,
// как рисовать клетку. Проходимость решает grid; это — только картинка.
const WORLD_T = { GRASS: 0, ROAD: 1, TREE: 2, WATER: 3, ROCK: 4, BRIDGE: 5, PLAZA: 6 };

// ── Элитная фарм-зона (Elite Farm Zone 2) ────────────────────────────────
// A second, harder farm zone: level 30-40 monsters, entered only as a full
// party of FARM2_PARTY_SIZE (see the farm2Group* lobby, server/index.js —
// only the leader can launch the run, which force-moves every member in
// together) rather than walked into freely like the original Фарм-зона.
// Two baked-in rooms of FARM2_MOBS_PER_ROOM monsters each (own generator,
// generateFarmZone2, server/game/dungeon.js), standing in FARM2_PACK_SIZE
// clusters rather than scattered independently. Like the original farm
// zone's monsters, they never self-pull on proximity (Room.js's tick loop
// excludes both `farmZone` and `farmZone2` from that trigger) — but hitting
// any one member of a pack wakes the whole pack (Room.js's _wakePack),
// unlike the original zone where only the hit monster itself reacts. They
// run monsterStatsAtLevel() hp/atk with no weakMult halving — every OTHER
// packed room's monsters (including the original Фарм-зона's) are halved —
// scaled back down by FARM2_STAT_MULT on top, on top of FARM2_SPD_MULT move
// speed.
const FARM2_LVL_MIN = 30;
const FARM2_LVL_MAX = 40;
const FARM2_ENTRY_LEVEL = 25; // entry gate is below FARM2_LVL_MIN on purpose — see FARM2_LVL_MIN's own comment for what a level-25 party is actually walking into
const FARM2_PARTY_SIZE = 3;
const FARM2_ROOM_COUNT = 2;
const FARM2_MOBS_PER_ROOM = 50;
// Monsters stand in tight clusters of this size (generateFarmZone2, server/
// game/dungeon.js) rather than scattered independently — none of them
// self-pull on proximity (see Room.js's own aggro-tick comment), but hitting
// ANY one member wakes the whole cluster (Room.js's _wakePack).
const FARM2_PACK_SIZE = 4;
const FARM2_SPD_MULT = 2;
// Applied to hp/atk on top of skipping the weakMult halving (see this
// section's own header comment) — i.e. final hp/atk = full monsterStatsAtLevel()
// ÷ 1.5, not the un-scaled full value.
const FARM2_STAT_MULT = 1 / 1.5;
const FARM2_XP_PER_KILL = 1000; // flat, not level-scaled — see FARM_XP_MULT for the original zone's own approach
const FARM2_DAILY_MINUTES = 120; // per-player cap inside the zone, resets daily (UTC) — see _farm2MinutesLeft, server/index.js
// Same zombie/lizardman/orc rotation as the original Фарм-зона — 30-40 still
// sits inside arm 2's own 21-40 range (ARM_OFFSETS[1] = 20), so these are
// already the species tuned for this level band; only the level/stats differ.
const FARM2_SPECIES = FARM_SPECIES;
// ── Сезонная элитная фарм-зона 2 ────────────────────────────────────────────
// Общий этаж за сезонным билетом (как сезонные крылья Фарм-зон): та же карта
// и те же монстры, что в Элитной фарм-зоне (30-40 ур., пачки), но без группы,
// лобби и дневного лимита — входят с телепорта хаба по одному. Вход с
// FARM2_SEASON_ENTRY_LEVEL, опыт FARM2_SEASON_XP_PER_KILL за любого монстра,
// шанс ВСЕГО дропа Элитной зоны (таблица _rollFarm2Loot, Liberty, руда) ×
// FARM2_SEASON_DROP_MULT. generateFarmZone2({ season: true }), server/game/dungeon.js.
const FARM2_SEASON_ENTRY_LEVEL = 30;
const FARM2_SEASON_XP_PER_KILL = 2000;
const FARM2_SEASON_DROP_MULT = 2;
// Вход — только группой (server/party.js) не меньше чем из
// FARM2_SEASON_PARTY_MIN человек; группа распалась — из зоны выводит.
const FARM2_SEASON_PARTY_MIN = 2;
// Монстры зоны сильнее монстров Элитной фарм-зоны: здоровье, атака и защита ×.
const FARM2_SEASON_STAT_MULT = 2;
// Лимит времени в зоне — минут в сутки на игрока (player_daily, mode 'farm2s',
// сутки — по дате базы, как у Элитной зоны). Кончились — выводит в город.
const FARM2_SEASON_DAILY_MINUTES = 120;

// ── Подземелье опыта ─────────────────────────────────────────────────────
// Событие из «Событий»: группа ровно из XPD_PARTY_SIZE человек собирается
// так же, как в Элитной фарм-зоне (лидер создаёт, остальные вступают, лидер
// запускает), и вся пятёрка попадает в свою копию подземелья на
// XPD_DURATION_S секунд, XPD_DAILY_ATTEMPTS раз в день (попытка списывается
// у каждого из пятёрки на старте). Там XPD_MOBS монстров XPD_MOB_LEVEL уровня, каждый
// даёт XPD_XP_PER_KILL опыта — каждому из группы рядом, без деления на долю —
// и возрождается через XPD_RESPAWN_S секунд. Ни дропа, ни золота нет.
// Карта — геометрия Элитной фарм-зоны (generateFarmZone2({ xp: true })).
const XPD_PARTY_SIZE = 5;
const XPD_MOB_LEVEL = 45;
const XPD_ENTRY_LEVEL = XPD_MOB_LEVEL;
const XPD_XP_PER_KILL = 5000;
const XPD_MOBS = 100;
const XPD_RESPAWN_S = 4;
const XPD_DURATION_S = 10 * 60;
const XPD_DAILY_ATTEMPTS = 1;

// ── Зеркальный зал ───────────────────────────────────────────────────────
// Событие из «Событий»: лобби ровно из MIRROR_PARTY_SIZE человек (лидер
// создаёт, остальные вступают, лидер запускает) входит в закрытый зал и
// бьётся с отражениями самих себя — на каждого живого участника по копии его
// класса и его текущих характеристик (server/game/mirror.js). Раундов
// MIRROR_ROUNDS.length, каждый сильнее: множитель к атаке/здоровью копии.
// Копия раз в MIRROR_SKILL_EVERY_MS бьёт навыком ×MIRROR_SKILL_MULT.
// Урон копии по игроку считается по формуле PvP (доля защиты), а не
// вычитанием — иначе защита игрока гасила бы его же атаку в ноль.
// Награда — каждому живому в зале за каждый пройденный раунд.
// Погибший выходит в город; погибли все или вышло время — забег окончен.
const MIRROR_ENTRY_LEVEL = 40;
const MIRROR_PARTY_SIZE = 5;
const MIRROR_DAILY_ATTEMPTS = 2;
const MIRROR_TIME_LIMIT_S = 6 * 60;
const MIRROR_ROUND_PAUSE_MS = 4000;
const MIRROR_SKILL_EVERY_MS = 8000;
const MIRROR_SKILL_MULT = 2.5;
// def — доля защиты оригинала: монстра бьют вычитанием (atk − def), и полная
// защита сделала бы копию неуязвимой для своего же хозяина.
const MIRROR_ROUNDS = [
  { atk: 0.6, hp: 1.5, def: 0.25, reward: [{ id: 'norm_stone', qty: 1 }, { id: 'star_shard', qty: 10 }] },
  { atk: 0.8, hp: 2.5, def: 0.3,  reward: [{ id: 'norm_stone', qty: 1 }, { id: 'star_shard', qty: 20 }] },
  { atk: 1.0, hp: 4.0, def: 0.35, reward: [{ id: 'bless_stone', qty: 1 }, { id: 'star_shard', qty: 40 }] },
];

// Kill-loot rolls (_rollFarm2Loot, server/index.js) — flat 0-1 chances, one
// independent roll per kind per kill, same convention as FARM_SHARD_CHANCE/
// FARM_EPIC_RECIPE_CHANCE above. Liberty is not part of this table — it is
// currency (nexum), rolled and granted the same way COOP_LIBERTY_CHANCE is
// (see the attack/skillAttack handlers, server/index.js).
// 0.3% за убийство — число владельца: «в фарм зоне 0.1 должен быть, а в
// Элитной 0.3».
const FARM2_LIBERTY_CHANCE          = 0.3 / 100;
const FARM2_BOX_RARE_CHANCE         = 0.0001 / 100;
const FARM2_BOX_UNCOMMON_CHANCE     = 0.001 / 100;
const FARM2_NORM_STONE_CHANCE       = 0.03 / 100;
const FARM2_BLESS_STONE_CHANCE      = 0.006 / 100;
const FARM2_EPIC_RECIPE_CHANCE      = 0.1 / 100;
const FARM2_LEGENDARY_RECIPE_CHANCE = 0.01 / 100;
// One flat roll per kill picking a random book from the FULL 20-book pool —
// unlike FARM_SPECIES_BOOKS above there is no per-species split here, every
// book is equally reachable off any of this zone's kills.
const FARM2_ADV_SKILL_BOOK_CHANCE   = 0.005 / 100;
// One random EPIC-tier unique weapon (UNIQUE_WEAPONS below, the `_e` ids —
// legendary is not included) — the ONE deliberate exception to `noDrop`
// (ITEM_DEF.push's own `noDrop: true` tag, further down this file), which
// every other loot roll in the game respects. Not filtered to the killer's
// own class: this is a random kill drop, not a player-chosen craft.
const FARM2_UNIQUE_WEAPON_CHANCE    = 0.000006 / 100;

// ── Подземелье (Dungeon) ──────────────────────────────────────────────────
// Was Башня (Tower): one floor, one central hall with 7 class-gated
// corridors branching off it. Replaced by the owner's own request ("удали
// локацию башня, сделай локацию Подземелье... при входе комната пустая и 7
// телепортов по классам") with an entry floor (own generator,
// generateDungeonHub, server/game/dungeon.js — own floor id,
// server/game/floors.js) that is just an empty hall holding 7 teleport
// pads, one per class (DUNGEON_CLASSES below, same 7 keys as CHAR_DEF).
// Each pad is its own floor transition (server/game/floors.js registers
// one generateDungeonZone(cls) floor per class, the exact same pattern
// every leveling arm already uses for its own hub pad) rather than a
// walk-through corridor — "можно войти только в свою зону классовую" is
// enforced the same way every level-gated floor already is: resolveFloor
// (server/world.js) refuses the transition outright if the requesting
// player's own class doesn't match that pad's zone, so there is no
// in-floor class-gate geometry left to maintain (the old `tower.gates`/
// Room.updatePlayerPos check is gone with it). Every zone floor is
// otherwise identical in principle to the old corridor it replaces:
// DUNGEON_ROOM_COUNT rooms in a chain, DUNGEON_MOBS_PER_ROOM monsters per
// room standing in DUNGEON_PACK_SIZE clusters (a hit on one wakes the whole
// cluster — Room.js's _wakePack, same mechanic FARM2_PACK_SIZE above uses),
// picked at random from DUNGEON_LICH (three flat, non-level-scaled stat
// blocks — see DUNGEON_LICH's own comment for why the level curve is
// skipped entirely here) — same loot table (Фарм зона 2's) and the same
// class scroll drop.
const DUNGEON_CLASSES = Object.keys(CHAR_DEF);
// Room size, unchanged from Башня's own (Tower's own room already fit 4
// packs of 3 comfortably; the new zone floor's own 2-room chain reuses the
// exact same size).
const DUNGEON_ROOM = 18;
const DUNGEON_ROOM_COUNT = 2;
const DUNGEON_PACK_SIZE = 3;
const DUNGEON_MOBS_PER_ROOM = DUNGEON_PACK_SIZE * 4; // 4 clusters of 3 per room
// Stub connecting the zone floor's own entrance to its first room, and each
// room to the next in its chain — same constant Башня used for its own
// branch stubs (TOWER_STUB), carried over unchanged; there's no shared main
// corridor left to keep clear of any more, so no pitch/spacing constant is
// needed alongside it.
const DUNGEON_STUB = 16;
// Representative monster level for display/ore-chance purposes only
// (oreDropChance(rlvl), server/handlers2/world.js) — DUNGEON_LICH's own
// hp/atk are flat, not derived from this. Owner's own number ("уровень
// монстров 50").
const DUNGEON_LVL = 50;
// Вход с телепорта — с уровня монстров Подземелья (решение владельца:
// порог локации = уровень самых младших её монстров). Гейтит пад хаба
// (resolveFloor, server/world.js).
// Позже: «Сделай подземелье 48+» — вход с 48, монстры по-прежнему 50.
const DUNGEON_ENTRY_LEVEL = 48;
// Every stat below is the owner's own number, flat — no monsterStatsAtLevel
// curve involved (unlike every other zone's monsters, which all resolve
// through it one way or another). atkRange copies the ranger's own
// (CHAR_DEF.ranger.atkRange) — "дальность как у лучника" — and atkCdMult
// scales the attack cooldown Room.js's tick loop rolls for every monster
// (1.4-2.0s): was 0.5 ("скорость атаки в 2 раза быстрее обычных монстров"),
// halved again to 0.25 by the owner's own follow-up ("скорость атаки
// монстров там в 2 раза быстрее") — 4x a normal monster's attack speed in
// total. xp is flat 200 off all three ("Опыт сделай 200 со всех") — gold is
// left at its own earlier number, that one was never asked to change.
const DUNGEON_LICH = {
  commander: { eid: 'dungeon_lich_commander', name: 'Командир Лич', color: '#3f6fe0', size: 24,
    hp: 30000, atk: 800, spd: 100, atkRange: CHAR_DEF.ranger.atkRange, atkCdMult: 0.25, xp: 200, gold: 500 },
  blue:      { eid: 'dungeon_lich_blue', name: 'Синий Лич', color: '#3f6fe0', size: 20,
    hp: 15000, atk: 800, spd: 100, atkRange: CHAR_DEF.ranger.atkRange, atkCdMult: 0.25, xp: 200, gold: 300 },
  skeleton:  { eid: 'dungeon_lich_skeleton', name: 'Скелетон Лич', color: '#cfd6dd', size: 20,
    hp: 15000, atk: 800, spd: 100, atkRange: CHAR_DEF.ranger.atkRange, atkCdMult: 0.25, xp: 200, gold: 300 },
};
// Every non-boss room rolls one of the three at random, including the
// commander — nothing reserves him for a fixed slot.
const DUNGEON_SPECIES = ['commander', 'blue', 'skeleton'];
// Свиток — один вид на класс, падает только в комнатах ЭТОГО класса
// (см. _rollDungeonLoot). «Шанс выпадения 0.003%», дословно — владелец сам
// сверял его с FARM2_UNIQUE_WEAPON_CHANCE (0.000006%) и посчитал именно
// такое число: на пять порядков реже книги/камня, но не настолько редко,
// как уникальное оружие Элитной зоны.
const DUNGEON_SCROLL_CHANCE = 0.003 / 100;

// The weapons themselves. Every stat carried over from the ordinary line is
// exactly twice the same class's weapon at that rarity (sw4/sw5, tw4/tw5,
// bw4/bw5, st4/st5) — see ITEM_DEF above. Warlocks share the staff line for
// stats but get their own artwork and entry here, since the unique set ships
// a healer weapon.
//
// On top of that, both tiers carry two things no ordinary weapon has:
//   hp       — flat max HP, like a piece of armour
//   skillPct — skill power: +% to skill DAMAGE and HEALING (see
//              _skillDmgMult/_skillHealMult, js/player.js). Buff durations are
//              measured in seconds and are deliberately left alone — a
//              percentage of a duration is a different kind of number.
const UNIQUE_WEAPONS = [
  // Рыцарь смерти — ×2 of sw4 (atk 44, crit .10) / sw5 (atk 65, crit .25)
  { id:'uq_sword_e', name:'Меч бездны',      slot:'weapon', forClass:['deathknight'], img:'/images/wep/uniq/e_sword.png',  atk:88,  critChance:0.20, hp:300, skillPct:0.20, rarity:'epic'      },
  { id:'uq_sword_l', name:'Меч первых',      slot:'weapon', forClass:['deathknight'], img:'/images/wep/uniq/l_sword.png',  atk:130, critChance:0.50, hp:1000, skillPct:0.50, rarity:'legendary' },
  // Танк — ×2 of tw4 (atk 44, def 16) / tw5 (atk 65, def 24)
  { id:'uq_axe_e',   name:'Топор бездны',    slot:'weapon', forClass:['lev'],         img:'/images/wep/uniq/e_axe.png',    atk:88,  def:32,          hp:300, skillPct:0.20, rarity:'epic'      },
  { id:'uq_axe_l',   name:'Топор первых',    slot:'weapon', forClass:['lev'],         img:'/images/wep/uniq/l_axe.png',    atk:130, def:48,          hp:1000, skillPct:0.50, rarity:'legendary' },
  // Лучник — ×2 of bw4 (atk 60, aspd .10) / bw5 (atk 100, aspd .15, crit .10)
  { id:'uq_bow_e',   name:'Лук бездны',      slot:'weapon', forClass:['ranger'],      img:'/images/wep/uniq/e_bow.png',    atk:120, atkSpeed:0.20,   hp:300, skillPct:0.20, rarity:'epic'      },
  { id:'uq_bow_l',   name:'Лук первых',      slot:'weapon', forClass:['ranger'],      img:'/images/wep/uniq/l_bow.png',    atk:200, atkSpeed:0.30, critChance:0.20, hp:1000, skillPct:0.50, rarity:'legendary' },
  // Маг — ×2 of st4 (atk 60, hp% .10) / st5 (atk 120, hp% .20, crit .10)
  { id:'uq_staff_e', name:'Посох бездны',    slot:'weapon', forClass:['mage'],        img:'/images/wep/uniq/e_staff.png',  atk:120, hpPct:0.20,      hp:300, skillPct:0.20, rarity:'epic'      },
  { id:'uq_staff_l', name:'Посох первых',    slot:'weapon', forClass:['mage'],        img:'/images/wep/uniq/l_staff.png',  atk:240, hpPct:0.40, critChance:0.20, hp:1000, skillPct:0.50, rarity:'legendary' },
  // Целитель — same numbers as the mage staff it replaces for warlocks
  { id:'uq_heal_e',  name:'Жезл бездны',     slot:'weapon', forClass:['warlock'],     img:'/images/wep/uniq/e_healer.png', atk:120, hpPct:0.20,      hp:300, skillPct:0.20, rarity:'epic'      },
  { id:'uq_heal_l',  name:'Жезл первых',     slot:'weapon', forClass:['warlock'],     img:'/images/wep/uniq/l_healer.png', atk:240, hpPct:0.40, critChance:0.20, hp:1000, skillPct:0.50, rarity:'legendary' },
  // Рунный боец — ×2 of rf4 (atk 48, crit .12) / rf5 (atk 70, crit .28)
  { id:'uq_chakram_e', name:'Чакрам бездны', slot:'weapon', forClass:['runefighter'], img:'/images/wep/uniq/e_runefighter.png', atk:96,  critChance:0.24, hp:300, skillPct:0.20, rarity:'epic'      },
  { id:'uq_chakram_l', name:'Чакрам первых', slot:'weapon', forClass:['runefighter'], img:'/images/wep/uniq/l_runefighter.png', atk:140, critChance:0.56, hp:1000, skillPct:0.50, rarity:'legendary' },
  // Ассасин — ×2 of as4 (atk 50, crit .16) / as5 (atk 74, crit .32)
  { id:'uq_trident_e', name:'Трезубец бездны', slot:'weapon', forClass:['assassin'], img:'/images/wep/uniq/e_assassin.png', atk:100, critChance:0.32, hp:300, skillPct:0.20, rarity:'epic'      },
  { id:'uq_trident_l', name:'Трезубец первых', slot:'weapon', forClass:['assassin'], img:'/images/wep/uniq/l_assassin.png', atk:148, critChance:0.64, hp:1000, skillPct:0.50, rarity:'legendary' },
];

// One recipe per weapon: every shard kind at the tier's cost, nothing else.
// No Liberty, no recipe scrolls and chance 1.0 — at these quantities a failed
// roll would destroy months of farming, which is not a risk worth offering.
// Same {itemId, mats, chance} shape every craft recipe family uses, so
// craftGear (server/index.js) validates, charges and grants these through
// exactly the same path as any other family.
const UNIQUE_CRAFT_RECIPES = UNIQUE_WEAPONS.map(w => ({
  itemId: w.id,
  unique: true,
  mats: UNIQUE_SHARDS.map(s => ({ id: s.id, n: UNIQUE_SHARD_COST[w.rarity] })),
  chance: 1.0,
}));

// Spliced into the shared catalogs rather than written inline among the
// ordinary gear, so the whole unique line stays readable in one block.
// Everything that resolves an item by id — _catalogBase and _canonSavedItem
// (server), _canonicalMarketItem (market), itemCatalogBase (client) — reads
// these arrays at call time, so appending here is what makes the entries real
// everywhere at once.
//
// `noDrop` keeps the weapons out of every random pool that picks by rarity:
// the mob loot roll and the loot boxes both do `ITEM_DEF.filter(d => d.rarity
// === ... )`, and without the flag a legendary unique would start falling off
// high-level monsters — the exact opposite of a craft-only reward.
CRAFT_MATS.push(...UNIQUE_SHARDS.map(sh => ({
  ...sh, slot: 'material', rarity: 'epic', uniqueShard: true,
})));
ITEM_DEF.push(...UNIQUE_WEAPONS.map(w => ({ ...w, noDrop: true, unique: true })));

// ── Уникальные сеты (Unique Sets) ────────────────────────────────────────
// A second craft-only gear line, alongside Уникальное оружие (UNIQUE_WEAPONS
// above) — by owner request, six armor pieces per class instead of one
// weapon. Same "craft-only, cannot drop, cannot be bought" shape as the
// weapons: noDrop keeps them out of every rarity-filtered random pool,
// forClass restricts who can EQUIP one (enforced in equipItem, server/
// handlers2/items.js) — crafting itself is unrestricted, same as every
// other class item already in the game (cloak_c_ranger etc.), so nothing
// stops crafting one for the market or an alt.
//
// legs/"низ" piggybacks on the existing `ring` slot rather than a new one:
// the equip/enhance/rune/stat pipeline all key off one small fixed slot
// list (EQ_SLOTS, ENHANCEABLE_SLOTS, _RUNE_ARMOR_SLOTS, CRAFT_ANY_GEAR_SLOTS,
// …) hardcoded in a dozen places across both ends of the wire, and reusing
// `ring` gets every one of them for free — a genuinely new slot would mean
// finding and updating all of them for six items in the whole game.
//
// Per-piece stats are exactly 2× the universal legendary tier at that slot
// (hm5/ar5/gl5/bt5/rn5/nd5, ITEM_DEF above), plus a flat "additional stat"
// on top — xpPct/dropPct, the same extra a rare-tier class item (cloak_r_*,
// artifact_r_*) already carries, rather than inventing a new stat kind for
// this one line.
const UNIQUE_SET_SLOTS = [
  { key: 'helmet', ruName: 'Шлем',     slot: 'helmet', base: { hp: 420, atk: 24 } },
  { key: 'body',   ruName: 'Доспех',   slot: 'body',   base: { def: 96, hp: 100 } },
  { key: 'gloves', ruName: 'Перчатки', slot: 'gloves', base: { atk: 48, def: 16 } },
  { key: 'boots',  ruName: 'Ботинки',  slot: 'boots',  base: { def: 40, atk: 20 } },
  // "Низ"/legs — see this section's own header comment for why it is `ring`.
  { key: 'legs',   ruName: 'Поножи',   slot: 'ring',   base: { atk: 28, def: 16, hp: 100 } },
  { key: 'belt',   ruName: 'Пояс',     slot: 'belt',   base: { atk: 48, hp: 240 } },
];
const UNIQUE_SET_EXTRA_STAT = { xpPct: 0.05, dropPct: 0.05 };

const UNIQUE_SET_ITEMS = Object.keys(CHAR_DEF).flatMap(cls => UNIQUE_SET_SLOTS.map(s => ({
  id: `uq_set_${cls}_${s.key}`,
  name: `${s.ruName}: ${CHAR_DEF[cls].name}`,
  slot: s.slot,
  forClass: [cls],
  img: `/images/uniqueset/${cls}/${s.key}.png`,
  ...s.base,
  ...UNIQUE_SET_EXTRA_STAT,
  rarity: 'legendary',
  uniqueSet: true,
  noDrop: true,
})));
ITEM_DEF.push(...UNIQUE_SET_ITEMS);

// One recipe per piece (42 total) — same flat materials list every time,
// regardless of class or slot: 120 of EVERY class's own Подземелье scroll
// (840 scrolls total) plus 15 Свиток босса. Owner's own spec, confirmed
// literally rather than narrowed to "just that class's scroll" — this is
// meant to be an extreme, months-long endgame grind, not an ordinary craft.
const UNIQUE_SET_SCROLL_COST = 120;
const UNIQUE_SET_BOSS_SCROLL_COST = 15;
const UNIQUE_SET_CRAFT_RECIPES = UNIQUE_SET_ITEMS.map(it => ({
  itemId: it.id,
  uniqueSet: true,
  mats: [
    ...Object.keys(CHAR_DEF).map(cls => ({ id: `dungeon_scroll_${cls}`, n: UNIQUE_SET_SCROLL_COST })),
    { id: 'boss_scroll', n: UNIQUE_SET_BOSS_SCROLL_COST },
  ],
  chance: 1.0,
}));

// ── Бонус за ношение сета (2/3/4/5 предметов) ────────────────────────────
// Cumulative, not "highest tier wins": at 5 pieces worn, all four bonuses
// below are active at once. Read by both ends (server/db/repos/stats.js's
// compute() and js/player.js's recompute() — the two MUST stay step-for-step
// identical, see stats.js's own header comment) off a plain count of
// equipped items carrying `uniqueSet` — a player only ever has one class,
// so there is never more than one set's worth of pieces to count, no setId
// grouping needed.
const UNIQUE_SET_BONUS_TIERS = [
  { count: 2, atkSpeedPct: 0.10 },
  { count: 3, hpPct: 0.20 },
  { count: 4, atkPct: 0.30 },
  { count: 5, critPowerPct: 0.40 },
];
function uniqueSetBonusFor(count) {
  const out = { atkSpeedPct: 0, hpPct: 0, atkPct: 0, critPowerPct: 0 };
  for (const tier of UNIQUE_SET_BONUS_TIERS) {
    if (count < tier.count) continue;
    if (tier.atkSpeedPct) out.atkSpeedPct += tier.atkSpeedPct;
    if (tier.hpPct) out.hpPct += tier.hpPct;
    if (tier.atkPct) out.atkPct += tier.atkPct;
    if (tier.critPowerPct) out.critPowerPct += tier.critPowerPct;
  }
  return out;
}
// ── Бонус заточенного сета (редкий / эпический / легендарный) ────────────
// Все шесть вещей снаряжения одной редкости надеты — сет собран. Порог
// заточки считается по САМОЙ слабой вещи: «весь сет +6» значит, что каждая
// из шести не ниже +6. Действует только наивысший пройденный порог, пороги
// не складываются. Уникальный сет сюда не входит — у него свой бонус выше.
//
// Значения в таблице — эпические; редкий даёт половину, легендарный вдвое
// больше. Скорость атаки — доля от базовой скорости класса, так же, как
// atkSpeedPct уникального сета. Считают обе стороны: compute() в
// server/db/repos/stats.js и recompute() в js/player.js.
const GEAR_SET_SLOTS = ['helmet', 'body', 'gloves', 'boots', 'ring', 'belt'];
const GEAR_SET_RARITY_MULT = { rare: 0.5, epic: 1, legendary: 2 };
const GEAR_SET_ENH_TIERS = [
  { enhance: 2,  atkSpeedPct: 0.03 },
  { enhance: 4,  atkSpeedPct: 0.06 },
  { enhance: 6,  atkSpeedPct: 0.09 },
  { enhance: 8,  atkSpeedPct: 0.12 },
  { enhance: 10, atkSpeedPct: 0.15 },
  { enhance: 12, atkSpeedPct: 0.20 },
];
function gearSetTierPct(rarity, tierIdx) {
  return GEAR_SET_ENH_TIERS[tierIdx].atkSpeedPct * (GEAR_SET_RARITY_MULT[rarity] || 0);
}
// bySlot: { helmet: { rarity, enhance, uniqueSet }, ... } — каталожная
// редкость и заточка надетой в слот вещи. Возвращает, что собрано, чтобы
// и бой, и панель в инвентаре читали одно и то же.
function gearSetBonusFor(bySlot) {
  const out = { rarity: null, worn: 0, minEnhance: 0, tier: -1, atkSpeedPct: 0 };
  const items = GEAR_SET_SLOTS.map(s => bySlot && bySlot[s]).filter(it => it && !it.uniqueSet);
  // Редкость сета — та, которой надето больше всего; при равенстве старшая.
  let best = null, bestN = 0;
  for (const r of Object.keys(GEAR_SET_RARITY_MULT)) {
    const n = items.filter(it => it.rarity === r).length;
    if (n > 0 && n >= bestN) { best = r; bestN = n; }
  }
  if (!best) return out;
  out.rarity = best;
  out.worn = bestN;
  if (bestN < GEAR_SET_SLOTS.length) return out;
  out.minEnhance = Math.min(...items.map(it => it.enhance || 0));
  for (let i = GEAR_SET_ENH_TIERS.length - 1; i >= 0; i--) {
    if (out.minEnhance >= GEAR_SET_ENH_TIERS[i].enhance) { out.tier = i; break; }
  }
  if (out.tier >= 0) out.atkSpeedPct = gearSetTierPct(best, out.tier);
  return out;
}
// 1% — снижено в 10 раз (было 10%) по просьбе владельца.
const BOSS_SCROLL_CHANCE = 0.01;
const BOSS_SCROLL_MIN_QTY = 1;
const BOSS_SCROLL_MAX_QTY = 2;

// What enhancement a crafted item comes out at.
//
// A tier recipe asks for two copies at +8 and the result carries +6 — two
// levels below what was consumed. That rule lived in TWO places and then in
// neither: js/npc.js computed it to show the player what they would get, the
// old server handler computed it again to grant it, and the PostgreSQL rewrite
// dropped the server half. `items.add(..., { enhance: rec.enhance || 0 })` —
// and no recipe has ever had an `enhance` field, so every craft granted +0.
//
// The player was shown a +6 item in the crafting window and handed a +0 one
// after spending the stones to get two items to +8: "заточенную вещь крафтишь,
// не заточенную даёт".
//
// It lives here now because both ends of the wire read this file, so there is
// one rule rather than two copies that agreed until one of them was rewritten.
function craftResultEnhance(rec) {
  const baseMat = (rec && rec.mats || []).find(m => m.minEnhance != null);
  return baseMat ? Math.max(0, baseMat.minEnhance - 2) : 0;
}

// Uncommon/rare gear tiers (sw2/3, tw2/3, …) — removed the same way the
// epic/legendary tiers above were (see that removal's own comment): gone
// rather than emptied, by the same owner request to keep the "Предметы" tab
// down to Уникальное оружие and Уникальные сеты only. The items themselves
// are untouched — hm2/hm3 etc. still exist and can still be found — only
// this forge route is closed.

// Recipe-scroll tier-up (recu→recr→rece→recl): 20 of the lower rarity → 1 of
// the higher, 80% chance. Moved here from js/definitions.js — craftMatUpgrade
// (server/index.js) rolls this itself instead of trusting the client's roll.
const MAT_UPGRADE_RECIPES = [
  { from:'recu', to:'recr', count:20, chance:0.80 },
  { from:'recr', to:'rece', count:20, chance:0.80 },
  { from:'rece', to:'recl', count:20, chance:0.80 },
  // Руда. Десять к одному, теперь БЕЗ потерь (было 50% — владелец перенёс
  // случайность в сам дроп руды, см. ORE_DROP_CHANCE, и здесь она больше не
  // нужна: терять уже добытую руду на полпути к следующему ярусу поверх
  // 5%-го дропа было бы двойным штрафом). Своего кода у лесенки нет: и
  // переплавка (upgradeMat, repos/craft.js), и вкладка «Материалы» у
  // кузнеца читают ЭТУ таблицу, так что четыре строки ниже — весь рецепт.
  { from:'ore_common',   to:'ore_uncommon',  count:10, chance:1.0 },
  { from:'ore_uncommon', to:'ore_rare',      count:10, chance:1.0 },
  { from:'ore_rare',     to:'ore_epic',      count:10, chance:1.0 },
  { from:'ore_epic',     to:'ore_legendary', count:10, chance:1.0 },
  // Безопасная заточка: 10 обычных и 20 Liberty — одна безопасная, без
  // провала. nexumCost — доплата в Liberty ЗА ОДИН крафт (в партии из n —
  // n раз); у остальных строк её нет, и они работают как прежде.
  { from:'norm_stone',   to:'bless_stone',   count:10, nexumCost:20, chance:1.0 },
  // Героическая заточка: 10 безопасных и 1500 звёздных осколков — одна
  // героическая (точит со 100% шансом). extraMats — дополнительные материалы
  // ЗА ОДИН крафт (в партии из n — n раз), списываются в той же транзакции.
  { from:'bless_stone',  to:'hero_stone',    count:10, extraMats:[{ id:'star_shard', n:1500 }], chance:1.0 },
];

// How many upgrades openMatModal's quantity picker (js/npc.js) can queue in
// one craftMatUpgrade — server-enforced ceiling, not just a UI cap: a batch
// still costs one removeQty and one items.add (upgradeMat, server/db/repos/
// craft.js) regardless of size, so this is a sanity limit on the in-memory
// roll loop and the reported count, not a performance one.
const MAT_UPGRADE_MAX_BATCH = 999;

// Recycle any 5 regular skill books (any class/skill, mixed) into one random
// advanced ("2 профессия") skill book — any of the 20 book_adv_<cls>_<key>
// entries, picked uniformly at craft time. See craftAdvSkillBook, server/
// index.js, which rolls this itself the same way craftMatUpgrade does.
// 10 выбранных книг (обычные навыки и пассивки любого класса) → случайная
// легендарная книга 2 профессии СВОЕГО класса, 100%. Было: любые 10 книг
// навыков → книга любого класса с шансом 30%.
const ADV_SKILL_BOOK_CRAFT = { count: 10, chance: 1.0 };
// Обмен книг (вкладка «Обмен» у мастера): 5 выбранных обычных книг → одна
// выбранная обычная книга своего класса (навык, пассивка класса или общая
// пассивка). Легендарные (2 профессия) в обмен не идут и из него не выходят.
// count книг → 1 выбранная книга; кратно count: 10 → 2, 15 → 3 … до maxQty штук за раз.
const BOOK_EXCHANGE = { count: 5, maxQty: 10 };
function isExchangeBook(def) { return !!def && !def.advSkillKey && !!(def.skillKey || def.passiveId); }
function bookExchangeTargets(cls) {
  return CRAFT_MATS.filter(m => isExchangeBook(m) && (!m.forClass || m.forClass === cls));
}
function advBooksForClass(cls) { return CRAFT_MATS.filter(m => m.advSkillKey && m.forClass === cls); }

// ── Рецепты нового снаряжения ───────────────────────────────────────────────
// Здесь появляется ингредиент, которого у проекта раньше не было: «любые N
// предметов такой-то редкости» вместо конкретного id. Задание требует именно
// его — «50 необычных предметов, 5 рар предметов», — и без него пришлось бы
// перечислять пятьдесят рецептов на каждую комбинацию.
//
// Что считается «предметом»: только СНАРЯЖЕНИЕ из семи слотов, которое падает
// с мобов. Плащи, артефакты, питомцы и крылья не считаются и не тратятся —
// иначе крылья можно было бы собрать, скормив им редкий плащ, и игрок узнал
// бы об этом уже после нажатия. Материалы, зелья и книги тоже не в счёт.
//
// Порядок расхода задан жёстко (см. server/db/repos/craft.js): сперва самые
// незаточенные, потом самые старые. Съесть чей-то +9 меч ради плаща — это то,
// за что не прощают, и правило существует ровно поэтому.
const CRAFT_ANY_GEAR_SLOTS = ['weapon', 'helmet', 'body', 'gloves', 'boots', 'ring', 'belt'];

// Плащи и артефакты редкого яруса СВОЕЙ семьи не имеют: они идут теми же двумя
// строками CLASS_GEAR_SALVAGE_RECIPES выше, что и common с uncommon. Заводить
// им отдельный путь значило бы иметь две реализации одного и того же — с
// отдельной панелью, отдельной проверкой класса и отдельным способом разойтись.

// Крылья: пять ярусов, цена растёт вместе с бонусом. Только редкие предметы —
// на этом ярусе они уже валюта, а не находка.
const WINGS_CRAFT_RECIPES = [
  { itemId: 'wing_c', mats: [{ rarity: 'rare', n: 5  }], chance: 1.0, nexumCost: 2000   },
  { itemId: 'wing_u', mats: [{ rarity: 'rare', n: 15 }], chance: 1.0, nexumCost: 5000   },
  { itemId: 'wing_r', mats: [{ rarity: 'rare', n: 25 }], chance: 1.0, nexumCost: 15000  },
  { itemId: 'wing_e', mats: [{ rarity: 'rare', n: 35 }], chance: 1.0, nexumCost: 50000  },
  { itemId: 'wing_l', mats: [{ rarity: 'rare', n: 50 }], chance: 1.0, nexumCost: 100000 },
];

const PET_CRAFT_RECIPES = [
  { rarity:'common',   nexumCost:500,  chance:1.0 },
  { rarity:'uncommon', nexumCost:2000, chance:1.0 },
  { rarity:'rare',     nexumCost:5000, chance:1.0 },
  { rarity:'epic',     nexumCost:30000, chance:1.0 },
];

// ── Навыки эпических питомцев ───────────────────────────────────────────────
// У трёх эпических питомцев вместо постоянной прибавки — навык, который они
// применяют САМИ: раз в PET_SKILL_PERIOD_MS, без нажатия и без кулдауна в
// руках игрока. Считает его комната (_petSkillTick, server/game/Room.js) —
// там же, где живут окна обычных навыков, и по тем же правилам: множители
// применяются в _atkOf/_defOf/_critPowerOf/_attackRate, то есть в бою, а не
// только в панели. Ровно этим отличается рабочий баф от нарисованного —
// см. длинный разбор у SKILL_BUFFS выше.
//
// Формат множителей общий с SKILL_BUFFS и SKILL_HASTE намеренно: atk/def и
// haste — во сколько раз, critPower — прибавка к силе крита (её база 1.5),
// healPct — доля максимума здоровья, которую навык возвращает СРАЗУ (окна у
// такого навыка нет, лечить нечего каждую секунду). Разойтись описанию и
// расчёту негде: и то и другое читается отсюда.
const PET_SKILL_PERIOD_MS = 30000;  // как часто питомец применяет навык
const PET_SKILL_DUR_MS    = 10000;  // сколько держится баф (у лечения его нет)
// Сколько секунд значок разового навыка (Нёрб) висит среди бафов. Само
// лечение мгновенное, держать «бафф» десять секунд значило бы рисовать
// действующим то, что уже кончилось, — значок живёт ровно столько, чтобы
// игрок успел увидеть, что навык сработал.
const PET_SKILL_FLASH_SEC = 3;
const _PS_SEC = PET_SKILL_DUR_MS / 1000, _PS_CD = PET_SKILL_PERIOD_MS / 1000;
const PET_SKILLS = {
  pet_groot: {
    name: 'Каменная кора', img: '/images/pet/pet_groot/skill.png', color: '#8fd17a',
    atk: 1.30, def: 1.20,
    desc: `+30% к атаке и +20% к защите на ${_PS_SEC} с, каждые ${_PS_CD} с`,
  },
  pet_nerb: {
    name: 'Споры жизни', img: '/images/pet/pet_nerb/skill.png', color: '#6fd0c4',
    healPct: 0.30,
    desc: `восстанавливает 30% здоровья, каждые ${_PS_CD} с`,
  },
  pet_vilord: {
    name: 'Жажда крови', img: '/images/pet/pet_vilord/skill.png', color: '#e08a4a',
    critPower: 0.30, haste: 1.10,
    desc: `+30% к силе крита и +10% к скорости атаки на ${_PS_SEC} с, каждые ${_PS_CD} с`,
  },
};

// Навык этого питомца, или null. Object.hasOwn по той же причине, что и у
// skillBuffOf выше: 'constructor' у обычного объекта ИСТИНЕН, и petId
// приходит из сохранения, то есть из данных.
function petSkillOf(petId) {
  return (petId && Object.hasOwn(PET_SKILLS, petId)) ? PET_SKILLS[petId] : null;
}

// ── Руны ────────────────────────────────────────────────────────────────────
// Первая вещь в игре, у которой содержимое СВОЁ у каждого экземпляра: две
// эпические руны доспеха — это два разных набора характеристик. Каталог
// (ITEM_DEF выше) описывает только оболочку, а выпавшие характеристики живут
// в строке предмета (player_items.rune, миграция 029). Всё, что решает, ЧТО
// именно выпадет и сколько это даёт, — здесь, в одном файле на клиент и
// сервер: карточка руны и расчёт характеристик обязаны говорить одно и то же.
//
// Редкость решает ОДНО — сколько характеристик на руне. Сколько даёт каждая,
// решает её собственный цвет (RUNE_STAT_PCT ниже): руна — это набор строк, и
// плохая оранжевая строка на обычной руне ценнее хорошей серой на редкой.
const RUNE_RARITIES = ['common', 'uncommon', 'rare', 'epic', 'legendary'];
const RUNE_STAT_COUNT = { common: 1, uncommon: 2, rare: 3, epic: 4, legendary: 5 };

// Гнёзда. Было три на предмет брони — по прямому указанию владельца сведено
// к одной, как и у оружия. Существующие руны во втором и третьем гнезде
// (если кто-то успел вставить их, пока лимит был три) никуда не денутся и
// продолжат считаться — ограничение проверяется только при ВСТАВКЕ новой
// (socketRune, repos/runes.js), не задним числом.
const RUNE_ARMOR_SOCKETS  = 1;
const RUNE_WEAPON_SOCKETS = 1;

// Крафт. 30% — по прямому заданию владельца; при неудаче вложенное сгорает.
const RUNE_CRAFT_CHANCE = 0.30;

// Перебор цвета одной характеристики. Именно ПЕРЕБОР, а не повышение: цвет
// бросается заново и может выпасть хуже прежнего. Поэтому цена одна на любой
// цвет — платят за бросок, а не за шаг.
const RUNE_REROLL_PRICE = 100;   // Liberty (Nexum)

// Общий перебор — одной кнопкой по всей руне сразу. Базовая цена та же сотня:
// платят по-прежнему за бросок, а не за количество строк.
//
// ЗАМОЧЕК НЕ ПРОПУСКАЕТ ХАРАКТЕРИСТИКУ, А ПОКУПАЕТ ЕЙ НЕПРИКОСНОВЕННОСТЬ —
// и потому удваивает цену. Без этого общий перебор с четырьмя замочками был
// бы просто одиночным переброском за ту же сотню, только удобнее, и одиночная
// кнопка перестала бы иметь смысл. С удвоением выбор настоящий: перебрать всё
// дёшево и рискнуть оранжевым, или сохранить его и заплатить.
//
// Пять строк легендарной с четырьмя замочками — 1600 Liberty за перебор одной
// оставшейся, против 100 за тот же бросок одиночной кнопкой. Это намеренно:
// общий перебор удобен, когда переделывают руну целиком, а не когда точечно
// правят одну строку.
function runeRerollAllPrice(lockCount) {
  const n = Math.max(0, Math.floor(Number(lockCount) || 0));
  return RUNE_REROLL_PRICE * (2 ** n);
}

// Джекпот легендарного перебора: 3% шанс, один раз за КНОПКУ (не за строку —
// общий перебор пяти строк легендарной руны кидает этот шанс один раз, а не
// пять), и только у ОРУЖЕЙНОЙ руны — броня такого не даёт (см. вызов в
// repos/runes.js). Приз — не предмет: способность пишется ПРЯМО В РУНУ
// (rune.bonusSkill), случайного класса, не обязательно своего. Она живёт,
// пока эта конкретная руна стоит в надетом оружии — вынул руну или сменил
// оружие, пятый слот пустеет, но ничего не теряется (способность остаётся
// частью руны); переброс этой же руны заново решает, есть ли способность,
// тем же самым броском, которым решает новые характеристики — старая, какая
// бы ни была, не переживает переброс, если этот конкретный бросок не выпал
// снова. Ниже rare/epic/uncommon/common эта проверка не идёт вовсе.
const RUNE_REROLL_BONUS_SKILL_CHANCE = 0.03;

// Пул — все книги базовых активных навыков (skillKey задан только у них: не
// у пассивок — passiveId, не у книг второй профессии — advSkillKey), всех
// классов разом. Используется и для джекпота (какой класс+навык достанется
// руне), и для апгрейда уже прикреплённой способности (какую книгу спросить
// — см. repos/runes.js). `rand` передаётся снаружи по той же причине, что и
// у rollRuneStats выше: на сервере это обязан быть crypto, не Math.random.
function pickRandomSkillBook(rand = Math.random) {
  const pool = CRAFT_MATS.filter(m => m.skillKey);
  if (!pool.length) return null;
  return pool[Math.floor(rand() * pool.length)];
}

// Цвета характеристик, от худшего к лучшему.
const RUNE_QUALITIES = ['grey', 'green', 'blue', 'purple', 'orange'];
const RUNE_QUALITY_COLOR = {
  grey: '#9aa3ab', green: '#6bbf59', blue: '#4b8fd6', purple: '#a86bd6', orange: '#e08a2e',
};
const RUNE_QUALITY_NAME = {
  grey: 'Серый', green: 'Зелёный', blue: 'Синий', purple: 'Фиолетовый', orange: 'Оранжевый',
};
// Веса броска цвета. Оранжевый редок намеренно: это и есть то, ради чего
// существует перебор за Liberty. Нормируются на сумму, поэтому у легендарной
// руны (где серого нет вовсе) остальные цвета просто делят его долю.
const RUNE_QUALITY_WEIGHT = { grey: 40, green: 30, blue: 18, purple: 9, orange: 3 };

// Сколько процентов даёт характеристика: строка — редкость руны, столбец —
// цвет характеристики. Числа ровно те, что задал владелец.
//
// У легендарной руны серого цвета НЕТ — это не пропуск: её худшая строка
// (+25%) начинается там, где у эпической кончается лучшая (+20%).
const RUNE_STAT_PCT = {
  common:    { grey: 1,  green: 2,  blue: 3,  purple: 4,  orange: 5  },
  uncommon:  { grey: 6,  green: 7,  blue: 8,  purple: 9,  orange: 10 },
  rare:      { grey: 11, green: 12, blue: 13, purple: 14, orange: 15 },
  epic:      { grey: 16, green: 17, blue: 18, purple: 19, orange: 20 },
  legendary: {           green: 25, blue: 30, purple: 40, orange: 50 },
};

// Какие характеристики бывают у руны какого вида. Руну доспеха нельзя
// вставить в оружие и наоборот — наборы не пересекаются по смыслу, и именно
// поэтому вид руны это не украшение, а правило.
//
// Ключи — СОБСТВЕННЫЕ имена рун, а не поля предметов из ITEM_DEF: руна всегда
// даёт ПРОЦЕНТ, а одноимённое поле предмета иногда значит плоскую прибавку
// (atkSpeed у оружия — удары в секунду, не проценты). Разные имена не дают
// им слиться в одно при следующем чтении кода.
const RUNE_ARMOR_STATS  = ['hpPct', 'defPct', 'speedPct', 'critPowerPct', 'xpPct', 'dropPct'];
const RUNE_WEAPON_STATS = ['atkPct', 'atkSpeedPct', 'critChancePct', 'critPowerPct', 'nexumPct'];
const RUNE_STAT_NAME = {
  hpPct: 'Здоровье', defPct: 'Защита', speedPct: 'Скорость бега',
  critPowerPct: 'Сила крита', xpPct: 'Опыт', dropPct: 'Шанс дропа',
  atkPct: 'Атака', atkSpeedPct: 'Скорость атаки', critChancePct: 'Шанс крита',
  nexumPct: 'Шанс Liberty',
};

// Вид и редкость руны читаются из id каталога, а не дублируются в строке
// предмета: два источника правды о том, эпическая руна или нет, разошлись бы
// на первом же изменении каталога.
function runeKindOf(itemId) {
  const def = ITEM_DEF.find(d => d.id === itemId);
  return (def && def.runeKind) || null;
}
function runeRarityOf(itemId) {
  const def = ITEM_DEF.find(d => d.id === itemId);
  return (def && def.slot === 'rune') ? def.rarity : null;
}
function runeCatalogId(kind, rarity) { return `rune_${kind}_${rarity}`; }

// Сколько процентов даёт эта строка руны. Возвращает 0 для невозможного
// сочетания (серый на легендарной) — а не undefined, который дальше по пути
// превратился бы в NaN и съел бы весь расчёт характеристик.
function runeStatPct(rarity, quality) {
  const row = Object.hasOwn(RUNE_STAT_PCT, rarity) ? RUNE_STAT_PCT[rarity] : null;
  if (!row) return 0;
  return Object.hasOwn(row, quality) ? row[quality] : 0;
}

// Цвета, которые вообще может принимать характеристика на руне этой редкости.
function runeQualityPool(rarity) {
  const row = Object.hasOwn(RUNE_STAT_PCT, rarity) ? RUNE_STAT_PCT[rarity] : null;
  if (!row) return [];
  return RUNE_QUALITIES.filter(q => Object.hasOwn(row, q));
}

// Бросок цвета. `rand` передаётся снаружи, потому что на сервере это должен
// быть криптографический источник (руна стоит настоящих денег), а на клиенте
// бросков нет вовсе — он только показывает то, что прислал сервер.
function rollRuneQuality(rarity, rand = Math.random) {
  const pool = runeQualityPool(rarity);
  if (!pool.length) return null;
  const total = pool.reduce((n, q) => n + (RUNE_QUALITY_WEIGHT[q] || 0), 0);
  let roll = rand() * total;
  for (const q of pool) {
    roll -= (RUNE_QUALITY_WEIGHT[q] || 0);
    if (roll < 0) return q;
  }
  return pool[pool.length - 1];
}

// Содержимое новой руны: сколько строк — по редкости, какие именно — без
// повторов (две строки «Здоровье» на одной руне читались бы как ошибка, а
// складывать их пришлось бы отдельным правилом).
function rollRuneStats(kind, rarity, rand = Math.random) {
  const pool = (kind === 'weapon' ? RUNE_WEAPON_STATS : RUNE_ARMOR_STATS).slice();
  const n = Math.min(pool.length, RUNE_STAT_COUNT[rarity] || 0);
  const out = [];
  for (let i = 0; i < n; i++) {
    const pick = Math.floor(rand() * pool.length);
    const stat = pool.splice(pick, 1)[0];
    out.push({ stat, q: rollRuneQuality(rarity, rand) });
  }
  return out;
}

// Переработка. Раньше «перебор» менял только ЦВЕТ строки, оставляя саму
// характеристику как есть — по прямому указанию владельца это неверно:
// «если опыт, может выпасть защита» — переработка обязана бросать И
// характеристику, И её цвет заново, не только один из двух.
//
// Строки под замком (lockedIdx) не трогаются вообще — ни характеристика,
// ни цвет. Остальные получают НОВУЮ характеристику из пула вида (kind) БЕЗ
// повторов — ни с тем, что под замком, ни друг с другом на этой же руне:
// то же правило уникальности, что и при ковке (rollRuneStats), иначе руна
// получила бы две строки «Здоровье» после одной переработки.
//
// Новая характеристика МОЖЕТ совпасть с той, что была на этой же строке до
// переработки — пул исключает только чужие строки, не свою прежнюю. Это не
// баг: переработка честно бросает заново, и «осталось как было» такой же
// законный исход, как и у цвета.
function rerollRuneLine(kind, rarity, currentStats, lockedIdx, rand = Math.random) {
  const locked = new Set(lockedIdx || []);
  const keep = new Set(currentStats
    .filter((_, i) => locked.has(i))
    .map(st => st.stat));
  const pool = (kind === 'weapon' ? RUNE_WEAPON_STATS : RUNE_ARMOR_STATS)
    .filter(s => !keep.has(s));
  return currentStats.map((st, i) => {
    if (locked.has(i)) return { ...st };
    const pick = Math.floor(rand() * pool.length);
    const stat = pool.splice(pick, 1)[0];
    return { stat, q: rollRuneQuality(rarity, rand) };
  });
}

// Суммарная прибавка от набора рун — в ПРОЦЕНТАХ, по ключам RUNE_*_STATS.
// Одна функция на сервер (repos/stats.js) и на панель клиента: разойтись
// показанному и посчитанному тут негде.
//
// Каждая руна приходит как { itemId, stats:[{stat,q}] } — ровно в том виде, в
// каком лежит в строке предмета рядом со своим item_id.
// ── ДВА ПРОИЗВОДИТЕЛЯ ЭТОГО МАССИВА, И ОНИ НЕ СОГЛАСНЫ О ФОРМЕ ─────────────
// stats.js собирает его сам, прямо в SQL: json_build_object('itemId',
// r.item_id, 'stats', r.rune->'stats') — плоско, {itemId, stats}.
//
// items.js (_row(), inventoryOf) строит гнёзда предмета общей функцией _row,
// той же, что рисует руну-предмет в сумке — а у НЕЁ id и rune.stats
// (миграция 029: «содержимое руны едет как есть»). Гнездо получает
// {idx, ..._row(r)} = {idx, id, rune:{stats}, ...} — ВЛОЖЕННО, другими
// именами.
//
// Сервер шлёт клиенту ровно то, что построил items.js — то есть вторую
// форму. recompute() (js/player.js) кормит ею эту функцию, а функция ждала
// только первую. r.itemId был undefined, r.stats — тоже, characterRarity
// не находился, и цикл по characteristics не делал ни одного оборота.
//
// Итог: сервер в бою считал руны верно (stats.js — своя форма, свой
// потребитель), players.bm в базе — верно (тот же stats.js), а ВСЁ, что
// считает клиент сам — HUD «БМ», числа атаки/защиты на экране персонажа,
// «мой БМ» в панели клана (calcBM(player), js/definitions.js) — не менялось
// НИКОГДА, потому что recompute() был вторым потребителем с другим
// ожиданием формы. Отсюда и жалоба «руны как будто не работают вообще»:
// бой их видел, игрок — нет.
//
// Чинится здесь, а не переписыванием одного производителя под другого: обе
// формы уже используются каждая в своём коде (socketedRunesOf отдаёт первую
// и её единственный потребитель — окно гнёзд предмета — эту форму и хочет;
// _runeSocketsHtml/openRuneModal читают вторую и её тоже трогать нельзя, не
// сломав карточку). Единственное безопасное место развязать две формы —
// функция, которую вызывают оба конца, а не переделка того, что каждый
// конец уже показывает на экране.
function runeBonusTotals(runes) {
  const out = {};
  for (const r of (runes || [])) {
    const itemId = r.itemId || r.id;
    const stats = r.stats || (r.rune && r.rune.stats) || [];
    const rarity = runeRarityOf(itemId);
    if (!rarity) continue;
    for (const st of stats) {
      const pct = runeStatPct(rarity, st.q);
      if (!pct) continue;
      out[st.stat] = (out[st.stat] || 0) + pct;
    }
  }
  return out;
}

// Картинка руны. У оружейных она одна на редкость, у рун доспеха художник
// нарисовал три — по ним и выбираем, отдав каждой из шести характеристик свою
// из трёх. Берётся ПЕРВАЯ характеристика руны, потому что порядок строк — это
// порядок броска и он не меняется за жизнь руны.
const _RUNE_ART = {
  hpPct: 'hp', xpPct: 'hp',
  defPct: 'def', critPowerPct: 'def',
  speedPct: 'speed', dropPct: 'speed',
};
const _RUNE_RARITY_LETTER = { common: 'c', uncommon: 'u', rare: 'r', epic: 'e', legendary: 'l' };
function runeIconOf(itemId, stats) {
  const kind = runeKindOf(itemId), rarity = runeRarityOf(itemId);
  if (!kind || !rarity) return null;
  if (kind === 'weapon') return `/images/rune/weapon/w${rarity}.png`;
  const first = (stats && stats[0] && stats[0].stat) || 'hpPct';
  const art = Object.hasOwn(_RUNE_ART, first) ? _RUNE_ART[first] : 'hp';
  return `/images/rune/armor/${_RUNE_RARITY_LETTER[rarity]}${art}.png`;
}

// ── Рецепты рун ─────────────────────────────────────────────────────────────
// ВНИМАНИЕ: материалы владелец пришлёт отдельно — до тех пор здесь только
// цена в Liberty, лесенкой по редкости, и пустой список материалов. Крафт
// читает `mats` как есть, поэтому заполнить их потом — это правка ЭТОЙ
// таблицы и больше ничего: ни обработчик, ни окно кузнеца не знают, из чего
// именно куётся руна.
//
// mats — [{ id, n }], те же id, что у остальных рецептов (CRAFT_MATS).
// ── руда: откуда она берётся ────────────────────────────────────────────────
// Обычная руда падает с КАЖДОГО убитого монстра — единственная вещь в игре с
// таким правилом. Было 70% по первому указанию владельца; снижено до 5% по
// второму — вместе с тем, что переплавка (лесенка ниже) стала стопроцентной,
// так что редкость сдвинута в само падение, а не в шанс потерять уже
// добытую руду на полпути к следующему ярусу.
const ORE_DROP_CHANCE = 0.05;

// Третье указание: руда падает только с монстров 20 уровня и выше — не
// «падает у всех, но реже у младших», а буквально нет броска ниже порога.
// Резкая граница, а не плавная кривая: игрок либо ещё не дорос до фарма
// руды, либо уже там, и нет промежуточного «почти не падает», которое
// выглядело бы как поломка.
const ORE_MIN_LEVEL = 20;

// monsterLevel не задан (undefined/NaN) — значит вызвавший код не знает
// уровня монстра вовсе, а не то, что монстр нулевого уровня. В этом случае
// шанс всё равно 0: молчаливое «пусть будет полный шанс» было бы куда хуже
// молчаливого «пусть будет ноль» — переплатить руды никто не пожалуется, а
// вот дать её там, где не должно, испортит экономику тихо.
function oreDropChance(monsterLevel) {
  return Number(monsterLevel) >= ORE_MIN_LEVEL ? ORE_DROP_CHANCE : 0;
}

// Бонус к дропу (VIP + надетое + сезонный билет), в процентах -> сколько
// ДОПОЛНИТЕЛЬНЫХ бросков по таблице зоны и руде дать за это убийство.
// Каждые полные 100% — гарантированный бросок, остаток — шанс ещё одного:
// 350% = 3 броска + 50% на четвёртый. Раньше бонус был шансом ОДНОГО броска,
// и всё выше 100% молча пропадало (у игрока с 350% руды было столько же,
// сколько у игрока со 100%).
function extraDropRolls(pct, rnd = Math.random) {
  const p = Number(pct);
  if (!(p > 0)) return 0;
  const full = Math.floor(p / 100);
  return full + (rnd() * 100 < p - full * 100 ? 1 : 0);
}

// Какая руда нужна на руну этой редкости. Своя на каждую — ради легендарной
// руны надо пройти всю лесенку переплавки.
const RUNE_ORE_OF = {
  common: 'ore_common', uncommon: 'ore_uncommon', rare: 'ore_rare',
  epic: 'ore_epic', legendary: 'ore_legendary',
};
// Сколько руды на одну руну: строка — вид, столбец — редкость. Числа заданы
// владельцем.
//
// Вверх по редкости количество ПАДАЕТ, и это не опечатка. Руда каждого яруса
// сама стоит двадцати руд предыдущего (десять штук при шансе 50%, см.
// MAT_UPGRADE_RECIPES), так что одинаковое количество на всех ярусах
// означало бы рост цены в двадцать раз на каждом шаге — легендарная руна
// вышла бы в сотни миллионов убийств. Уменьшающийся счёт этот рост гасит.
//
// Оружейные дороже впятеро: гнездо под них одно на персонажа, а под
// доспешные девять.
const RUNE_ORE_COST = {
  armor:  { common: 1000, uncommon: 800, rare: 500, epic: 300, legendary: 100 },
  weapon: { common: 5000, uncommon: 3000, rare: 1500, epic: 1000, legendary: 500 },
};

const RUNE_CRAFT_RECIPES = RUNE_RARITIES.flatMap(rarity =>
  ['armor', 'weapon'].map(kind => ({
    kind, rarity,
    // Liberty здесь больше нет: цена в ней была заглушкой, пока владелец не
    // прислал состав. Прислал — значит руна стоит руду и только руду.
    nexumCost: 0,
    mats: [{ id: RUNE_ORE_OF[rarity], n: RUNE_ORE_COST[kind][rarity] }],
    chance: RUNE_CRAFT_CHANCE,
  })));

// Сколько гнёзд у предмета этого слота. Ноль — «руны сюда не вставляются»:
// плащи, артефакты, крылья, питомцы и расходники гнёзд не имеют.
const _RUNE_ARMOR_SLOTS = new Set(['helmet', 'body', 'gloves', 'boots', 'ring', 'belt']);
function runeSocketsOf(slot) {
  if (slot === 'weapon') return RUNE_WEAPON_SOCKETS;
  return _RUNE_ARMOR_SLOTS.has(slot) ? RUNE_ARMOR_SOCKETS : 0;
}
// Какой вид руны принимает этот слот предмета.
function runeKindForSlot(slot) {
  if (slot === 'weapon') return 'weapon';
  return _RUNE_ARMOR_SLOTS.has(slot) ? 'armor' : null;
}

// Buff potions: Liberty (Nexum)-only, one recipe per jar (ITEM_DEF entries
// with slot:'buff_potion' above) — no materials, no roll, a fixed ×10 stack
// per craft. Each jar is its own recipe rather than a shared pool: the player
// pays for exactly the buff they want. Same "lives here, not js/definitions.js"
// reasoning as PET_CRAFT_RECIPES — Liberty is server-authoritative.
const BUFF_POTION_CRAFT_RECIPES = [
  { itemId:'bp_hp',       nexumCost:100, qty:10, chance:1.0 },
  { itemId:'bp_exp',      nexumCost:100, qty:10, chance:1.0 },
  { itemId:'bp_gold',     nexumCost:100, qty:10, chance:1.0 },
  { itemId:'bp_regen',    nexumCost:100, qty:10, chance:1.0 },
  { itemId:'bp_atkspeed', nexumCost:100, qty:10, chance:1.0 },
  { itemId:'bp_atk',      nexumCost:100, qty:10, chance:1.0 },
];

// Class cloaks & artifacts: salvage junk gear of a rarity into one random
// class-flavored cloak/artifact of that same rarity (ITEM_DEF entries with
// `classItem:true` above), plus a flat Liberty cost. Priced in Liberty, which
// is server-authoritative (see PET_CRAFT_RECIPES above), so — unlike a pure
// gold/mats recipe — the whole exchange (material count check + Liberty
// charge + item grant) has to happen server-side; the client only shows this
// table and waits for the result.
// `extra` — второй ярус цены, которого у прежних рецептов не было. Редкий
// плащ стоит «50 необычных И 5 редких», и одного costRarity для этого мало.
// Поле необязательное: четыре первых рецепта его не имеют и работают как прежде.
const CLASS_GEAR_SALVAGE_RECIPES = [
  { resultSlot:'cloak',    resultRarity:'common',   costRarity:'common',   costCount:30, nexumCost:300  },
  { resultSlot:'cloak',    resultRarity:'uncommon', costRarity:'uncommon', costCount:20, nexumCost:1500 },
  { resultSlot:'artifact', resultRarity:'common',   costRarity:'common',   costCount:30, nexumCost:300  },
  { resultSlot:'artifact', resultRarity:'uncommon', costRarity:'uncommon', costCount:20, nexumCost:1500 },
  { resultSlot:'cloak',    resultRarity:'rare',     costRarity:'uncommon', costCount:50, nexumCost:7000,
    extra: { rarity:'rare', count:5 } },
  { resultSlot:'artifact', resultRarity:'rare',     costRarity:'uncommon', costCount:50, nexumCost:7000,
    extra: { rarity:'rare', count:5 } },
  // Эпические: 30 редких + 10 эпических + 30 000 Liberty. Как и прежние
  // ярусы — вещь случайного класса из всех (раньше было ownClass — только
  // своего; флаг ownClass остался рабочим в craft.js и js/npc.js).
  { resultSlot:'cloak',    resultRarity:'epic',     costRarity:'rare',     costCount:30, nexumCost:30000,
    extra: { rarity:'epic', count:10 } },
  { resultSlot:'artifact', resultRarity:'epic',     costRarity:'rare',     costCount:30, nexumCost:30000,
    extra: { rarity:'epic', count:10 } },
];

// Clan membership cap. Enforced server-side in clanApprove; the client
// renders it next to the member count so a leader can see how full the
// clan is before approving an application.
// ── смена класса ────────────────────────────────────────────────────────────
// Цены владельца: «первая 2000 LIBERTY или 3 gram, последующие 3 Грам».
//
// Первая смена дешёвая и её можно оплатить игровой валютой — попробовать
// другой класс должно быть доступно. Дальше только за реальные деньги: это уже
// не проба, а перебор классов, и он не должен ничего не стоить.
//
// Сколько смен было — считается по журналу движения денег (reason
// 'class_change'), а не отдельной колонкой: журнал append-only, стирать его
// приложению не положено, и он уже хранит ровно этот факт. Колонка была бы
// вторым источником правды о том же самом.
const CLASS_CHANGE_FIRST_NEXUM = 2000;   // Liberty за первую смену
const CLASS_CHANGE_GRAM = 3;             // GRAM за первую (по желанию) и за все следующие
//
// Что происходит при смене — целиком в players.changeClass:
//   всё снаряжение должно быть снято ИГРОКОМ, иначе отказ;
//   навыки и улучшения переносятся, ничего не стирается;
//   уровень, опыт, вещи, валюта, клан и сезон не трогаются.

const CLAN_MAX_MEMBERS = 30;

// Clan description cap. Enforced server-side in clanSetDescription; the
// client uses it as the textarea's maxlength so the leader sees the limit
// while typing instead of finding out only after saving.
const CLAN_DESC_MAX_CHARS = 200;

// Max enchant-stone enhance level (mirrors the client's _ENH_MAX in ui.js)
const ENHANCE_MAX = 15;
// Шанс безопасной заточки можно поднять звёздными осколками (BOSS_LAIR_SHARD_ID
// — награда Логова боссов): каждые ENHANCE_BOOST_SHARDS осколков дают
// +ENHANCE_BOOST_PCT к шансу, но не выше ENHANCE_BOOST_MAX_PCT. Осколки
// тратятся на попытку, как и камень, при любом исходе; промах ведёт себя как
// у любой безопасной заточки.
const ENHANCE_BOOST_SHARDS = 100;
const ENHANCE_BOOST_PCT = 10;
const ENHANCE_BOOST_MAX_PCT = 90;
function enhanceBaseRate(current) {
  return Math.max(10, 80 - (Number(current) || 0) * 10);
}
// Сколько шагов осколками ещё имеет смысл: до потолка, не дальше.
function enhanceBoostMaxSteps(current) {
  return Math.max(0, Math.ceil((ENHANCE_BOOST_MAX_PCT - enhanceBaseRate(current)) / ENHANCE_BOOST_PCT));
}
function enhanceBoostedRate(current, steps) {
  const n = Math.max(0, Math.floor(Number(steps) || 0));
  return Math.min(ENHANCE_BOOST_MAX_PCT, enhanceBaseRate(current) + n * ENHANCE_BOOST_PCT);
}
// Slots whose atk/def/hp scale with enhance level (mirrors _enhBonusAt in player.js).
// `wings` belongs here too — it's a real equipment slot with its own atk/def/hp
// (see ITEM_DEF's wing_c..wing_l) sitting right alongside every other slot in
// EQ_SLOTS (js/definitions.js), and was simply left out of this set by oversight —
// enhanceBonus() already handles it correctly with no slot-specific change needed.
const ENHANCEABLE_SLOTS = new Set(['weapon', 'helmet', 'body', 'gloves', 'boots', 'ring', 'belt', 'pet', 'cloak', 'artifact', 'wings']);
// Прибавка за каждый уровень заточки: 30% базовой характеристики предмета
// (было 10% — утроено), но не меньше 3 атаки/защиты и 15 здоровья за уровень.
const ENHANCE_STAT_PCT = 0.30;
function enhanceBonus(it, levels) {
  if (!levels) return {};
  const b = {};
  if (it.atk) b.atk = Math.max(3, Math.ceil(it.atk * ENHANCE_STAT_PCT)) * levels;
  if (it.def) b.def = Math.max(3, Math.ceil(it.def * ENHANCE_STAT_PCT)) * levels;
  if (it.hp)  b.hp  = Math.max(15, Math.ceil(it.hp * ENHANCE_STAT_PCT)) * levels;
  return b;
}
// ═══════════════════════════════════════════════════════════════════════════
//  СКИНЫ И ГАЧА
// ═══════════════════════════════════════════════════════════════════════════
// Скин — внешний вид персонажа поверх класса (спрайты images/skins/<id>/,
// собраны из пака «400+ Items» SKYZ0R, CC-BY 4.0 — автор указан в «Об игре»).
// Скин дает статы по своей редкости (SKIN_STATS); действует только НАДЕТЫЙ.
// Повторный скин из гачи — +1 звезда (до SKIN_STAR_MAX), каждая звезда сверх
// первой +SKIN_STAR_STEP к статам скина. Сверх максимума повтор
// возвращается Liberty (SKIN_DUP_REFUND).
const SKINS = [
  { id:'sk_peasant', name:'Крестьянин', rarity:'common', cls:'assassin' },
  { id:'sk_wanderer', name:'Путник', rarity:'common', cls:'ranger' },
  { id:'sk_sailor', name:'Моряк', rarity:'common', cls:'assassin' },
  { id:'sk_monk', name:'Монах', rarity:'common', cls:'warlock' },
  { id:'sk_leather', name:'Кожаный воин', rarity:'common', cls:'lev' },
  { id:'sk_elf', name:'Эльф-стрелок', rarity:'uncommon', cls:'ranger' },
  { id:'sk_chain', name:'Кольчужник', rarity:'uncommon', cls:'lev' },
  { id:'sk_wolf', name:'Варвар-волк', rarity:'uncommon', cls:'ranger' },
  { id:'sk_noble', name:'Знать', rarity:'uncommon', cls:'mage' },
  { id:'sk_skel1', name:'Скелет-воин I', rarity:'uncommon', cls:'deathknight' },
  { id:'sk_skel2', name:'Скелет-воин II', rarity:'uncommon', cls:'deathknight' },
  { id:'sk_skel3', name:'Скелет-воин III', rarity:'uncommon', cls:'runefighter' },
  { id:'sk_skel4', name:'Скелет-воин IV', rarity:'uncommon', cls:'assassin' },
  { id:'sk_silver', name:'Серебряный страж', rarity:'rare', cls:'lev' },
  { id:'sk_gold', name:'Золотой страж', rarity:'rare', cls:'runefighter' },
  { id:'sk_mithras', name:'Митрас', rarity:'rare', cls:'ranger' },
  { id:'sk_ahoul', name:'Ахул-воин', rarity:'rare', cls:'deathknight' },
  { id:'sk_whitemage', name:'Белый маг', rarity:'rare', cls:'warlock' },
  { id:'sk_sapphire', name:'Сапфировый маг', rarity:'rare', cls:'mage' },
  { id:'sk_skelmage', name:'Скелет-маг', rarity:'rare', cls:'mage' },
  { id:'sk_fireshaman', name:'Шаман огня', rarity:'rare', cls:'warlock' },
  { id:'sk_stormshaman', name:'Шаман бури', rarity:'rare', cls:'ranger' },
  { id:'sk_darkknight', name:'Тёмный рыцарь', rarity:'epic', cls:'deathknight' },
  { id:'sk_paladin', name:'Белый паладин', rarity:'epic', cls:'lev' },
  { id:'sk_ruby', name:'Рубиновый рыцарь', rarity:'epic', cls:'runefighter' },
  { id:'sk_mystic', name:'Мистик', rarity:'epic', cls:'warlock' },
  { id:'sk_darkmage', name:'Тёмный маг', rarity:'epic', cls:'assassin' },
  { id:'sk_redmage', name:'Красный маг', rarity:'epic', cls:'mage' },
  { id:'sk_lich', name:'Лич', rarity:'epic', cls:'assassin' },
  { id:'sk_king', name:'Король', rarity:'legendary', cls:'lev' },
  { id:'sk_eleythia', name:'Рыцарь Элейтеи', rarity:'legendary', cls:'deathknight' },
  { id:'sk_royal', name:'Знатный рыцарь', rarity:'legendary', cls:'runefighter' },
  { id:'sk_pyro', name:'Пиромант', rarity:'legendary', cls:'mage' },
  { id:'sk_ruin', name:'Маг руин', rarity:'legendary', cls:'warlock' },
  { id:'sk_forestlord', name:'Повелитель леса', rarity:'legendary', cls:'ranger' },
  { id:'sk_runelord', name:'Рунный владыка', rarity:'legendary', cls:'runefighter' },
  // ── Добавлены для равенства классов: у каждого по 2 скина каждой редкости ──
  { id:'sk_militia', name:'Ополченец', rarity:'common', cls:'lev' },
  { id:'sk_guard', name:'Стражник', rarity:'uncommon', cls:'lev' },
  { id:'sk_plated', name:'Латник', rarity:'rare', cls:'lev' },
  { id:'sk_bastion', name:'Страж бастиона', rarity:'epic', cls:'lev' },
  { id:'sk_warlord', name:'Полководец', rarity:'legendary', cls:'lev' },
  { id:'sk_gravedigger', name:'Могильщик', rarity:'common', cls:'deathknight' },
  { id:'sk_darkmerc', name:'Наёмник тьмы', rarity:'common', cls:'deathknight' },
  { id:'sk_blackplate', name:'Чернолатник', rarity:'rare', cls:'deathknight' },
  { id:'sk_vampire', name:'Вампир', rarity:'epic', cls:'deathknight' },
  { id:'sk_darklord', name:'Лорд тьмы', rarity:'legendary', cls:'deathknight' },
  { id:'sk_hunter', name:'Охотник', rarity:'common', cls:'ranger' },
  { id:'sk_tracker', name:'Эльф-следопыт', rarity:'epic', cls:'ranger' },
  { id:'sk_darkarcher', name:'Тёмный стрелок', rarity:'epic', cls:'ranger' },
  { id:'sk_silverelf', name:'Лунный эльф', rarity:'legendary', cls:'ranger' },
  { id:'sk_apprentice', name:'Ученик мага', rarity:'common', cls:'mage' },
  { id:'sk_scribe', name:'Писарь', rarity:'common', cls:'mage' },
  { id:'sk_sorcerer', name:'Чародей', rarity:'uncommon', cls:'mage' },
  { id:'sk_shadowmage', name:'Тёмный чародей', rarity:'epic', cls:'mage' },
  { id:'sk_archmage', name:'Архимаг', rarity:'legendary', cls:'mage' },
  { id:'sk_novice', name:'Послушник', rarity:'common', cls:'warlock' },
  { id:'sk_druid', name:'Друид', rarity:'uncommon', cls:'warlock' },
  { id:'sk_healer', name:'Лекарь', rarity:'uncommon', cls:'warlock' },
  { id:'sk_lifeshaman', name:'Шаман жизни', rarity:'epic', cls:'warlock' },
  { id:'sk_highpriest', name:'Верховный жрец', rarity:'legendary', cls:'warlock' },
  { id:'sk_runestudent', name:'Ученик рун', rarity:'common', cls:'runefighter' },
  { id:'sk_northman', name:'Северянин', rarity:'common', cls:'runefighter' },
  { id:'sk_runeguard', name:'Рунный страж', rarity:'uncommon', cls:'runefighter' },
  { id:'sk_scaled', name:'Чешуйчатый воин', rarity:'rare', cls:'runefighter' },
  { id:'sk_floatblade', name:'Парящий клинок', rarity:'epic', cls:'runefighter' },
  { id:'sk_pickpocket', name:'Карманник', rarity:'uncommon', cls:'assassin' },
  { id:'sk_nightblade', name:'Ночной клинок', rarity:'rare', cls:'assassin' },
  { id:'sk_nomad', name:'Пустынник', rarity:'rare', cls:'assassin' },
  { id:'sk_thiefking', name:'Король воров', rarity:'legendary', cls:'assassin' },
  { id:'sk_poisonlord', name:'Повелитель ядов', rarity:'legendary', cls:'assassin' },
];
const _SKINS_BY_ID = new Map(SKINS.map(s => [s.id, s]));
// Скин-предмет: выпадает из гачи в сумку (стопкой), продаётся на рынке,
// активируется в коллекцию (repos/skins.js activate). Тот же id, что у скина.
// В CRAFT_MATS — чтобы каталог, рынок и сумка знали его без отдельных списков.
for (const s of SKINS) {
  CRAFT_MATS.push({ id: s.id, name: 'Скин: ' + s.name, slot: 'skin', rarity: s.rarity,
    img: `/images/skins/${s.id}/icon.png?v=3`, skinId: s.id, skinCls: s.cls, smooth: true });
}
function skinById(id) { return (id && _SKINS_BY_ID.get(id)) || null; }
const SKIN_RARITIES = ['common', 'uncommon', 'rare', 'epic', 'legendary'];
// Плоские atk/def/hp — к базе (как кодекс); проценты — в доли (0.05 = 5%).
const SKIN_STATS = {
  common:    { atk: 5,   def: 5,   hp: 100 },
  uncommon:  { atk: 12,  def: 12,  hp: 250 },
  rare:      { atk: 25,  def: 25,  hp: 500,  xpPct: 0.03 },
  epic:      { atk: 60,  def: 60,  hp: 1000, atkPct: 0.03, xpPct: 0.05, dropPct: 0.03 },
  legendary: { atk: 120, def: 120, hp: 2000, atkPct: 0.06, xpPct: 0.10, dropPct: 0.05, critPower: 0.10 },
};
const SKIN_STAR_MAX = 5;
const SKIN_STAR_STEP = 0.20;
const SKIN_DUP_REFUND = { common: 1000, uncommon: 2000, rare: 4000, epic: 10000, legendary: 25000 };
// Статы скина на этой звезде. Плоские округляются вниз, проценты — до 0.1%.
// Чужой класс: скин нельзя надеть, но он даёт SKIN_OTHER_CLASS_PCT своего
// бонуса просто из коллекции. Надеть можно только скин СВОЕГО класса — он
// меняет облик и даёт бонус целиком; ненадетые скины своего класса — ничего.
const SKIN_OTHER_CLASS_PCT = 0.5;
function skinTotalBonus(owned, activeId, cls) {
  const out = { atk: 0, def: 0, hp: 0, atkPct: 0, xpPct: 0, dropPct: 0, critPower: 0 };
  const add = (b, m) => { for (const k of Object.keys(out)) out[k] += b[k] * m; };
  const act = skinById(activeId);
  if (act && act.cls === cls && owned && owned[activeId]) add(skinBonusFor(activeId, owned[activeId]), 1);
  for (const id of Object.keys(owned || {})) {
    const s = skinById(id);
    if (!s || s.cls === cls) continue;
    add(skinBonusFor(id, owned[id]), SKIN_OTHER_CLASS_PCT);
  }
  for (const k of Object.keys(out)) {
    out[k] = (k === 'atk' || k === 'def' || k === 'hp') ? Math.floor(out[k]) : Math.round(out[k] * 1000) / 1000;
  }
  return out;
}
function skinBonusFor(skinId, stars) {
  const s = skinById(skinId);
  const out = { atk: 0, def: 0, hp: 0, atkPct: 0, xpPct: 0, dropPct: 0, critPower: 0 };
  if (!s) return out;
  const base = SKIN_STATS[s.rarity] || {};
  const st = Math.max(1, Math.min(SKIN_STAR_MAX, Math.floor(Number(stars) || 1)));
  const m = 1 + (st - 1) * SKIN_STAR_STEP;
  for (const k of Object.keys(out)) {
    const v = (base[k] || 0) * m;
    out[k] = (k === 'atk' || k === 'def' || k === 'hp') ? Math.floor(v) : Math.round(v * 1000) / 1000;
  }
  return out;
}
// ── Навыки скинов ───────────────────────────────────────────────────────────
// Эпический скин даёт +1 активный навык, легендарный — +1 активный и +1
// пассивный. У каждого скина СВОЙ навык (SKIN_SKILL_DEF) — не взятый у
// другого класса, а отдельный, придуманный под класс скина. Действует только
// НАДЕТЫЙ скин (а надеть можно лишь скин своего класса).
//
// Активный навык живёт в своём слоте SKIN_SKILL_KEY (не Q/W/E/R и не
// FOREIGN_SKILL_KEY руны), со своей перезарядкой. Для сервера это пара
// (класс 'skin', клавиша = id скина): ниже (_registerSkinSkills) каждый навык
// вписывается в общие таблицы — SKILL_DMG_MULT, SKILL_CD_SEC, SKILL_BUFFS,
// SKILL_HASTE, SKILL_SELF_HEAL, SKILL_BONUS_TYPE, SKILL_DEF_IGNORE — и дальше
// урон, перезарядку, бафы и лечение проверяет тот же код, что и у обычных
// навыков. Уровень — от звёзд скина (SKIN_GRANT_LEVEL_BY_STARS), книгами не
// качается. Пассивный — пассивка из PASSIVE_CLASS_DEF / PASSIVE_COMMON_DEF по
// id, тоже уровнем от звёзд; складывается с собственными пассивками.
// «Ясный разум» (cdrPct) скинам не выдаётся: сервер считает предел
// перезарядки от SKILL_CDR_MAX (= свой «Ясный разум» 10/10), и сверх него
// касты отбрасывались бы. Скорость бега скина учтена в потолке
// _MOVE_SPEED_MAX (server/game/Room.js).
const SKIN_SKILL_KEY = 'Y';
const SKIN_SKILL_CLS = 'skin';
// Индекс — звёзды скина (1..SKIN_STAR_MAX), значение — уровень навыка/пассивки.
const SKIN_GRANT_LEVEL_BY_STARS = [0, 5, 6, 7, 8, 10];
// Навык скина — набор составляющих, каждую исполняет клиент (_castSkinSkill,
// js/player.js), а сервер проверяет по таблицам:
//   aoe    { r, mult }          урон вокруг себя
//   cone   { r, mult }          урон конусом в сторону цели
//   strike { range, mult, splash? }  удар по цели (splash — ещё и по площади вокруг неё)
//   dash   { dist, mult, r? }   рывок к цели, удар по прибытии (r — по площади)
//   stun / slow / defDown       секунды контроля на всех, по кому попал (сервер режет до 6)
//   defIgnore                   доля защиты цели, которую удар не учитывает
//   buff   { atk, def, critChance, critPower, hp, sec, maxSec }  баф на себя
//   haste  { mult, sec }        ускорение атаки
//   heal   { pct, party? }      лечение доли макс. здоровья (party — и группу)
//   bonus  что растёт с уровнем: damage | heal | buff (SKILL_BONUS_TYPE)
const SKIN_SKILL_DEF = {
  // ── эпические ──
  // Танк
  sk_paladin:    { name: 'Священный молот', icon: 'hammer', color: '#ffe08a', cd: 16, bonus: 'damage',
                   strike: { range: 200, mult: 2.5 }, stun: 2 },
  sk_bastion:    { name: 'Стена бастиона', icon: 'shield', color: '#9fc7ff', cd: 22, bonus: 'buff',
                   aoe: { r: 100, mult: 1.5 }, buff: { def: 1.6, sec: 6, maxSec: 10 } },
  // Рыцарь смерти
  sk_darkknight: { name: 'Клинок бездны', icon: 'swords', color: '#a070ff', cd: 14, bonus: 'damage',
                   cone: { r: 200, mult: 2.5 }, defDown: 4 },
  sk_vampire:    { name: 'Кровавая жатва', icon: 'drop', color: '#e0304a', cd: 18, bonus: 'damage',
                   aoe: { r: 130, mult: 2 }, heal: { pct: 0.10 } },
  // Егерь
  sk_tracker:    { name: 'Ловчая сеть', icon: 'crosshair', color: '#b8d98a', cd: 14, bonus: 'damage',
                   cone: { r: 240, mult: 1.5 }, slow: 4 },
  sk_darkarcher: { name: 'Теневая стрела', icon: 'bow', color: '#8a6aff', cd: 15, bonus: 'damage',
                   strike: { range: 320, mult: 3.5 } },
  // Маг
  sk_redmage:    { name: 'Огненный столп', icon: 'flame', color: '#ff7a3a', cd: 12, bonus: 'damage',
                   strike: { range: 300, mult: 2.5, splash: 80 } },
  sk_shadowmage: { name: 'Тёмная сфера', icon: 'orb', color: '#7a4ad0', cd: 14, bonus: 'damage',
                   aoe: { r: 150, mult: 2 }, slow: 3 },
  // Целитель
  sk_mystic:     { name: 'Мистическая печать', icon: 'sparkles', color: '#c79bff', cd: 20, bonus: 'heal',
                   heal: { pct: 0.15 }, buff: { def: 1.3, sec: 5, maxSec: 10 } },
  sk_lifeshaman: { name: 'Дух жизни', icon: 'leaf', color: '#6fdc8c', cd: 18, bonus: 'heal',
                   heal: { pct: 0.12, party: true } },
  // Рунный боец
  sk_ruby:       { name: 'Рубиновый раскол', icon: 'gem', color: '#ff4a6a', cd: 16, bonus: 'damage',
                   aoe: { r: 120, mult: 3 }, stun: 1 },
  sk_floatblade: { name: 'Парящие клинки', icon: 'dagger', color: '#9fe0ff', cd: 12, bonus: 'damage',
                   cone: { r: 220, mult: 2.5 } },
  // Ассасин
  sk_darkmage:   { name: 'Теневой шаг', icon: 'ghost', color: '#9a7aff', cd: 16, bonus: 'damage', auto: false,
                   dash: { dist: 260, mult: 3 }, defIgnore: 0.3 },
  sk_lich:       { name: 'Проклятие лича', icon: 'skullFace', color: '#7affd0', cd: 14, bonus: 'damage',
                   strike: { range: 260, mult: 2 }, defDown: 6, slow: 3 },
  // ── легендарные ──
  // Танк
  sk_king:       { name: 'Королевский указ', icon: 'crown', color: '#ffd24a', cd: 25, bonus: 'buff',
                   aoe: { r: 120, mult: 2 }, buff: { atk: 1.25, def: 1.25, sec: 8, maxSec: 12 } },
  sk_warlord:    { name: 'Сокрушительный натиск', icon: 'flag', color: '#ff9a4a', cd: 18, bonus: 'damage', auto: false,
                   dash: { dist: 300, mult: 3.5, r: 100 }, stun: 1.5 },
  // Рыцарь смерти
  sk_eleythia:   { name: 'Клятва Элейтеи', icon: 'sun', color: '#fff0a0', cd: 20, bonus: 'damage',
                   aoe: { r: 150, mult: 3 }, heal: { pct: 0.15 } },
  sk_darklord:   { name: 'Тьма владыки', icon: 'demon', color: '#b040ff', cd: 22, bonus: 'damage',
                   aoe: { r: 170, mult: 3.5 }, defDown: 5, slow: 3 },
  // Егерь
  sk_forestlord: { name: 'Корни леса', icon: 'mushroom', color: '#7acb5a', cd: 20, bonus: 'damage',
                   aoe: { r: 180, mult: 2.5 }, stun: 2 },
  sk_silverelf:  { name: 'Лунный залп', icon: 'moon', color: '#d8e8ff', cd: 20, bonus: 'damage',
                   cone: { r: 260, mult: 3 }, haste: { mult: 1.6, sec: 6 } },
  // Маг
  sk_pyro:       { name: 'Метеор', icon: 'fireball', color: '#ff5a1a', cd: 18, bonus: 'damage',
                   strike: { range: 320, mult: 4, splash: 120 }, stun: 1 },
  sk_archmage:   { name: 'Чародейская буря', icon: 'lightning', color: '#8ad0ff', cd: 16, bonus: 'damage',
                   aoe: { r: 220, mult: 3.5 } },
  // Целитель
  sk_ruin:       { name: 'Руинный распад', icon: 'hole', color: '#9a6a4a', cd: 20, bonus: 'damage',
                   aoe: { r: 160, mult: 3 }, defDown: 6, heal: { pct: 0.10 } },
  sk_highpriest: { name: 'Божественный свет', icon: 'star', color: '#fff6c0', cd: 25, bonus: 'heal',
                   heal: { pct: 0.25, party: true }, buff: { def: 1.3, sec: 6, maxSec: 10 } },
  // Рунный боец
  sk_royal:      { name: 'Королевская руна', icon: 'medal', color: '#ffcf4a', cd: 25, bonus: 'buff',
                   buff: { atk: 1.3, critPower: 0.3, sec: 8, maxSec: 12 } },
  sk_runelord:   { name: 'Рунный взрыв', icon: 'burst', color: '#6ab8ff', cd: 20, bonus: 'damage',
                   aoe: { r: 160, mult: 4 }, stun: 1.5 },
  // Ассасин
  sk_thiefking:  { name: 'Удар из тени', icon: 'dagger', color: '#c0a0ff', cd: 18, bonus: 'damage', auto: false,
                   dash: { dist: 280, mult: 4.5 }, defIgnore: 0.5 },
  sk_poisonlord: { name: 'Ядовитое облако', icon: 'flask', color: '#8aff4a', cd: 16, bonus: 'damage',
                   aoe: { r: 160, mult: 2.5 }, slow: 4, defDown: 5 },
};
// Описание навыка — собирается из составляющих, чтобы текст не разошёлся с
// тем, что навык делает.
function skinSkillDesc(def) {
  if (!def) return '';
  const p = [];
  const x = m => '×' + m;
  if (def.aoe) p.push(`${x(def.aoe.mult)} урон вокруг (радиус ${def.aoe.r})`);
  if (def.cone) p.push(`${x(def.cone.mult)} урон конусом (${def.cone.r})`);
  if (def.strike) p.push(`${x(def.strike.mult)} урон по цели` + (def.strike.splash ? ` и вокруг неё (${def.strike.splash})` : ''));
  if (def.dash) p.push(`рывок к цели, ${x(def.dash.mult)} урон` + (def.dash.r ? ` по площади (${def.dash.r})` : ''));
  if (def.defIgnore) p.push(`игнор ${Math.round(def.defIgnore * 100)}% защиты`);
  if (def.stun) p.push(`стан ${def.stun} с`);
  if (def.slow) p.push(`замедление ${def.slow} с`);
  if (def.defDown) p.push(`−20% защиты цели на ${def.defDown} с`);
  if (def.heal) p.push(`лечит ${Math.round(def.heal.pct * 100)}% HP` + (def.heal.party ? ' себе и группе' : ''));
  if (def.buff) {
    const b = def.buff, q = [];
    if (b.atk) q.push(`+${Math.round((b.atk - 1) * 100)}% атаки`);
    if (b.def) q.push(`+${Math.round((b.def - 1) * 100)}% защиты`);
    if (b.critChance) q.push(`+${Math.round(b.critChance * 100)}% шанса крита`);
    if (b.critPower) q.push(`+${Math.round(b.critPower * 100)}% силы крита`);
    if (b.hp) q.push(`+${Math.round((b.hp - 1) * 100)}% здоровья`);
    p.push(q.join(', ') + ` на ${b.sec} с`);
  }
  if (def.haste) p.push(`скорость атаки ×${def.haste.mult} на ${def.haste.sec} с`);
  const s = p.join(', ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
// Иконка навыка скина: images/skill/skin/<id скина>.png — рисунки из набора
// «Painterly Spell Icons» (J. W. Bjerk (eleazzaar), www.jwbjerk.com/art,
// opengameart.org, CC-BY 3.0), уменьшены до 128×128 как остальные иконки.
function skinSkillImg(skinId) { return `/images/skill/skin/${skinId}.png?v=2`; }
function skinSkillDefOf(skinId) {
  return (skinId && Object.hasOwn(SKIN_SKILL_DEF, skinId)) ? SKIN_SKILL_DEF[skinId] : null;
}
// Пассивка легендарного скина — id пассивки.
const SKIN_GRANTS = {
  sk_king:       { passive: 'allhp' },       // Живучесть
  sk_warlord:    { passive: 'dkatk' },       // Кровавый пакт
  sk_eleythia:   { passive: 'deftank' },     // Несокрушимость
  sk_darklord:   { passive: 'allcritdmg' },  // Кровавая ярость
  sk_royal:      { passive: 'allatkspeed' }, // Стремительность
  sk_runelord:   { passive: 'asatk' },       // Клинок в тени
  sk_pyro:       { passive: 'allcritdmg' },  // Кровавая ярость
  sk_archmage:   { passive: 'healdef' },     // Оберег тьмы
  sk_ruin:       { passive: 'mageatk' },     // Поток маны
  sk_highpriest: { passive: 'allregen' },    // Регенерация
  sk_forestlord: { passive: 'allregen' },    // Регенерация
  sk_silverelf:  { passive: 'allspeed' },    // Быстрые ноги
  sk_thiefking:  { passive: 'allspeed' },    // Быстрые ноги
  sk_poisonlord: { passive: 'allatkspeed' }, // Стремительность
};
function skinGrantLevel(stars) {
  const st = Math.max(0, Math.min(SKIN_STAR_MAX, Math.floor(Number(stars) || 0)));
  return SKIN_GRANT_LEVEL_BY_STARS[st] || 0;
}
// Активный навык надетого скина: { cls, key, level, skinId } или null.
// Только эпик и легендарка — у прочих редкостей записи в SKIN_GRANTS нет.
// Для сервера навык — пара (SKIN_SKILL_CLS, id скина), как (класс, клавиша).
function skinSkillOf(skinId, stars) {
  const s = skinById(skinId);
  const lvl = skinGrantLevel(stars);
  if (!s || lvl <= 0 || !skinSkillDefOf(s.id)) return null;
  if (s.rarity !== 'epic' && s.rarity !== 'legendary') return null;
  return { cls: SKIN_SKILL_CLS, key: s.id, level: lvl, skinId: s.id };
}
// Определение пассивки по id среди ВСЕХ классов и общих — у скина пассивка
// может быть чужого класса (passiveDefById ищет только в своём).
function anyPassiveDefById(id) {
  if (!id) return null;
  for (const list of Object.values(PASSIVE_CLASS_DEF)) {
    const p = list.find(x => x.id === id);
    if (p) return p;
  }
  return PASSIVE_COMMON_DEF.find(p => p.id === id) || null;
}
// Пассивка надетого легендарного скина: { id, level, def } или null.
function skinPassiveOf(skinId, stars) {
  const s = skinById(skinId);
  const g = s && Object.hasOwn(SKIN_GRANTS, s.id) ? SKIN_GRANTS[s.id] : null;
  const lvl = skinGrantLevel(stars);
  if (!g || !g.passive || lvl <= 0 || s.rarity !== 'legendary') return null;
  const def = anyPassiveDefById(g.passive);
  return def ? { id: def.id, level: lvl, def } : null;
}
// Прибавка пассивки скина в форме passiveBonusTotal — складывается с ней
// поле к полю (stats.compute на сервере, recompute() на клиенте).
function skinPassiveBonus(skinId, stars) {
  const totals = { atkPct:0, defPct:0, hpPct:0, atkSpeedPct:0, moveSpeedPct:0, critPowerFlat:0, cdrPct:0, hpRegenFlat:0 };
  const sp = skinPassiveOf(skinId, stars);
  if (sp && Object.hasOwn(totals, sp.def.stat)) totals[sp.def.stat] += sp.def.perLevel * sp.level;
  return totals;
}
// ═══════════════════════════════════════════════════════════════════════════
//  СКИНЫ ОРУЖИЯ
// ═══════════════════════════════════════════════════════════════════════════
// Облик (виден лишь на персонаже в скине), статы (WSKIN_STATS) и у эпиков и
// легендарок — пассивки (wskinPassivesOf). Облик
// скина собран из пака SKYZ0R, и оружие в нём — отдельный слой
// (images/skins/<id>/ — тело без оружия, images/wskins/<layer>/ — оружие).
// Классовые облики (без скина) нарисованы с оружием в одном спрайте, их не
// трогаем.
//
// Две половины, надеваются порознь:
//   • модель (WSKIN_MODELS) — само оружие вместо родного оружия скина. kind —
//     чем бьёт класс (WSKIN_KIND_OF_CLS): клинок, лук, посох; модель чужого
//     вида не надеть.
//   • эффект (WSKIN_FX) — свечение и частицы на оружии, на любом.
// Без надетой модели у скина его родное оружие (SKIN_WEAPON), эффект ложится
// и на него.
// Выпадают из двух оружейных призывов — за Liberty (GACHA_BANNERS.arsenal)
// и за GRAM (GACHA_BANNERS.armory), как скины персонажей, — предметами в
// сумку; «Активировать» кладёт в коллекцию, повтор — +1 звезда (до
// SKIN_STAR_MAX, каждая +SKIN_STAR_STEP к статам), сверх — возврат Liberty
// (WSKIN_DUP_REFUND).
// Статы (WSKIN_STATS) дают НАДЕТЫЕ модель и эффект целиком, ненадетые из
// коллекции — SKIN_OTHER_CLASS_PCT (stats.compute) — сильнейший источник
// статов среди скинов: каждая редкость выше, чем у скина персонажа (SKIN_STATS).
// Облик виден только на персонаже в скине, статы — всегда.
const WSKIN_KIND_OF_CLS = { lev: 'blade', deathknight: 'blade', runefighter: 'blade', assassin: 'blade',
  ranger: 'bow', mage: 'staff', warlock: 'staff' };
const WSKIN_KIND_NAME = { blade: 'Клинок', bow: 'Лук', staff: 'Посох' };
// layer — папка слоя в паке и в images/wskins/.
const WSKIN_MODELS = [
  // blade · common
  { id: 'wm_axe', name: 'Топор', rarity: 'common', kind: 'blade', layer: 'Axe' },
  { id: 'wm_shortsword', name: 'Короткий меч', rarity: 'common', kind: 'blade', layer: 'ShortSword' },
  { id: 'wm_swordbasic', name: 'Простой меч', rarity: 'common', kind: 'blade', layer: 'SwordBasic' },
  { id: 'wm_dagger', name: 'Кинжал', rarity: 'common', kind: 'blade', layer: 'Dagger' },
  { id: 'wm_mace', name: 'Булава', rarity: 'common', kind: 'blade', layer: 'Mace' },
  { id: 'wm_machete', name: 'Мачете', rarity: 'common', kind: 'blade', layer: 'Machete' },
  { id: 'wm_pickaxe', name: 'Кирка', rarity: 'common', kind: 'blade', layer: 'PickAxe' },
  { id: 'wm_smithyhamr', name: 'Кузнечный молот', rarity: 'common', kind: 'blade', layer: 'SmithyHamr' },
  { id: 'wm_stonedagger', name: 'Каменный кинжал', rarity: 'common', kind: 'blade', layer: 'StoneDagger' },
  { id: 'wm_boneclub', name: 'Костяная дубина', rarity: 'common', kind: 'blade', layer: 'BoneClub' },
  { id: 'wm_onehandedaxe', name: 'Одноручный топор', rarity: 'common', kind: 'blade', layer: 'OneHandedAxe' },
  { id: 'wm_spear', name: 'Копьё', rarity: 'common', kind: 'blade', layer: 'Spear' },
  { id: 'wm_hamraxe', name: 'Топор-молот', rarity: 'common', kind: 'blade', layer: 'HamrAxe' },
  { id: 'wm_bronzeaxe', name: 'Бронзовый топор', rarity: 'common', kind: 'blade', layer: 'Axe', tint: 'bronze' },
  { id: 'wm_bronzesword', name: 'Бронзовый меч', rarity: 'common', kind: 'blade', layer: 'ShortSword', tint: 'bronze' },
  // blade · uncommon
  { id: 'wm_bastardsword', name: 'Полуторный меч', rarity: 'uncommon', kind: 'blade', layer: 'BastardSword' },
  { id: 'wm_broadsword', name: 'Палаш', rarity: 'uncommon', kind: 'blade', layer: 'BroadSword' },
  { id: 'wm_cutlass', name: 'Абордажная сабля', rarity: 'uncommon', kind: 'blade', layer: 'Cutlass' },
  { id: 'wm_footmansmace', name: 'Пехотная булава', rarity: 'uncommon', kind: 'blade', layer: 'FootmansMace' },
  { id: 'wm_morningstar', name: 'Моргенштерн', rarity: 'uncommon', kind: 'blade', layer: 'MorningStar' },
  { id: 'wm_scimitar', name: 'Скимитар', rarity: 'uncommon', kind: 'blade', layer: 'Scimitar' },
  { id: 'wm_serratedscimitar', name: 'Зубчатый скимитар', rarity: 'uncommon', kind: 'blade', layer: 'SerratedScimitar' },
  { id: 'wm_waraxe', name: 'Боевой топор', rarity: 'uncommon', kind: 'blade', layer: 'WarAxe' },
  { id: 'wm_stonemalibar', name: 'Каменный малибар', rarity: 'uncommon', kind: 'blade', layer: 'StoneMalibar' },
  { id: 'wm_chainmace', name: 'Кистень', rarity: 'uncommon', kind: 'blade', layer: 'ChainMace' },
  { id: 'wm_battleaxe', name: 'Секира', rarity: 'uncommon', kind: 'blade', layer: 'BattleAxe' },
  { id: 'wm_pikeaxe', name: 'Бердыш', rarity: 'uncommon', kind: 'blade', layer: 'PikeAxe' },
  { id: 'wm_curvedhandrazor', name: 'Серп-бритва', rarity: 'uncommon', kind: 'blade', layer: 'CurvedHandRazor' },
  { id: 'wm_obsidianaxe', name: 'Обсидиановый топор', rarity: 'uncommon', kind: 'blade', layer: 'Axe', tint: 'obsidian' },
  { id: 'wm_shadowdagger', name: 'Теневой кинжал', rarity: 'uncommon', kind: 'blade', layer: 'Dagger', tint: 'void' },
  { id: 'wm_obsidianmace', name: 'Обсидиановая булава', rarity: 'uncommon', kind: 'blade', layer: 'FlangedBattleMace', tint: 'obsidian' },
  { id: 'wm_bonesickle', name: 'Костяной серп', rarity: 'uncommon', kind: 'blade', layer: 'CurvedHandRazor', tint: 'bone' },
  // blade · rare
  { id: 'wm_broadsword2', name: 'Рыцарский палаш', rarity: 'rare', kind: 'blade', layer: 'BroadSword2' },
  { id: 'wm_elfsword', name: 'Эльфийский меч', rarity: 'rare', kind: 'blade', layer: 'ElfSword' },
  { id: 'wm_finewaraxe', name: 'Гравированный топор', rarity: 'rare', kind: 'blade', layer: 'FineWarAxe' },
  { id: 'wm_flangedbattlemace', name: 'Шестопёр', rarity: 'rare', kind: 'blade', layer: 'FlangedBattleMace' },
  { id: 'wm_kris', name: 'Крис', rarity: 'rare', kind: 'blade', layer: 'Kris' },
  { id: 'wm_serratedbroadsword', name: 'Пилообразный палаш', rarity: 'rare', kind: 'blade', layer: 'SerratedBroadSword' },
  { id: 'wm_studdedwarhammer', name: 'Боевой молот', rarity: 'rare', kind: 'blade', layer: 'StuddedWarhammer' },
  { id: 'wm_swordofeustace', name: 'Меч Евстафия', rarity: 'rare', kind: 'blade', layer: 'SwordOfEustace' },
  { id: 'wm_swordofjiboo', name: 'Меч Джибу', rarity: 'rare', kind: 'blade', layer: 'SwordOfJiboo' },
  { id: 'wm_stonebattleaxe', name: 'Каменная секира', rarity: 'rare', kind: 'blade', layer: 'StoneBattleAxe' },
  { id: 'wm_ornamentalkuhkri', name: 'Церемониальный кукри', rarity: 'rare', kind: 'blade', layer: 'OrnamentalKuhkri' },
  { id: 'wm_goldhalberd', name: 'Золотой бердыш', rarity: 'rare', kind: 'blade', layer: 'PikeAxe', tint: 'gold' },
  { id: 'wm_venomaxe', name: 'Ядовитый топор', rarity: 'rare', kind: 'blade', layer: 'OneHandedAxe', tint: 'venom' },
  { id: 'wm_boneaxe', name: 'Костяная секира', rarity: 'rare', kind: 'blade', layer: 'BattleAxe', tint: 'bone' },
  { id: 'wm_jadeaxe', name: 'Нефритовый топор', rarity: 'rare', kind: 'blade', layer: 'FineWarAxe', tint: 'jade' },
  { id: 'wm_bloodscimitar', name: 'Кровавый скимитар', rarity: 'rare', kind: 'blade', layer: 'Scimitar', tint: 'blood' },
  { id: 'wm_venomkris', name: 'Ядовитый крис', rarity: 'rare', kind: 'blade', layer: 'Kris', tint: 'venom' },
  { id: 'wm_stormhammer', name: 'Грозовой молот', rarity: 'rare', kind: 'blade', layer: 'SmithyHamr', tint: 'storm' },
  // blade · epic
  { id: 'wm_flambergebroadsword', name: 'Фламберг', rarity: 'epic', kind: 'blade', layer: 'FlambergeBroadsword' },
  { id: 'wm_ornategeneralsword', name: 'Меч полководца', rarity: 'epic', kind: 'blade', layer: 'OrnateGeneralSword' },
  { id: 'wm_mithraspoleaxe', name: 'Алебарда Митры', rarity: 'epic', kind: 'blade', layer: 'MithrasPoleaxe' },
  { id: 'wm_swordofezra', name: 'Меч Эзры', rarity: 'epic', kind: 'blade', layer: 'SwordOfEzra' },
  { id: 'wm_swordofolly', name: 'Меч Олли', rarity: 'epic', kind: 'blade', layer: 'SwordOfOlly' },
  { id: 'wm_trisword', name: 'Трёхклинок', rarity: 'epic', kind: 'blade', layer: 'TriSword' },
  { id: 'wm_frostaxe', name: 'Ледяная секира', rarity: 'epic', kind: 'blade', layer: 'StoneBattleAxe', tint: 'frost' },
  { id: 'wm_executioner', name: 'Топор палача', rarity: 'epic', kind: 'blade', layer: 'WarAxe', tint: 'blood' },
  { id: 'wm_runeaxe', name: 'Рунный топор', rarity: 'epic', kind: 'blade', layer: 'FineWarAxe', tint: 'rune' },
  { id: 'wm_frostsword', name: 'Ледяной меч', rarity: 'epic', kind: 'blade', layer: 'ElfSword', tint: 'frost' },
  { id: 'wm_runesword', name: 'Рунный меч', rarity: 'epic', kind: 'blade', layer: 'BroadSword2', tint: 'rune' },
  { id: 'wm_amethystblade', name: 'Аметистовый клинок', rarity: 'epic', kind: 'blade', layer: 'SwordOfOlly', tint: 'amethyst' },
  { id: 'wm_hellhammer', name: 'Адский молот', rarity: 'epic', kind: 'blade', layer: 'StuddedWarhammer', tint: 'infernal' },
  // blade · legendary
  { id: 'wm_floatingsword', name: 'Парящий меч', rarity: 'legendary', kind: 'blade', layer: 'FloatingSword' },
  { id: 'wm_unicornsword', name: 'Меч единорога', rarity: 'legendary', kind: 'blade', layer: 'UnicornSword' },
  { id: 'wm_vampsword', name: 'Вампирский клинок', rarity: 'legendary', kind: 'blade', layer: 'VampSword' },
  { id: 'wm_dragonaxe', name: 'Драконий секач', rarity: 'legendary', kind: 'blade', layer: 'BattleAxe', tint: 'dragon' },
  { id: 'wm_hellcleaver', name: 'Адский колун', rarity: 'legendary', kind: 'blade', layer: 'HamrAxe', tint: 'infernal' },
  { id: 'wm_stormpoleaxe', name: 'Грозовая алебарда', rarity: 'legendary', kind: 'blade', layer: 'MithrasPoleaxe', tint: 'storm' },
  { id: 'wm_voidaxe', name: 'Топор бездны', rarity: 'legendary', kind: 'blade', layer: 'WarAxe', tint: 'void' },
  { id: 'wm_dragonblade', name: 'Драконий клинок', rarity: 'legendary', kind: 'blade', layer: 'FlambergeBroadsword', tint: 'dragon' },
  { id: 'wm_voidblade', name: 'Клинок бездны', rarity: 'legendary', kind: 'blade', layer: 'TriSword', tint: 'void' },
  { id: 'wm_kingsword', name: 'Меч короля', rarity: 'legendary', kind: 'blade', layer: 'OrnateGeneralSword', tint: 'gold' },
  { id: 'wm_holysword', name: 'Небесный меч', rarity: 'legendary', kind: 'blade', layer: 'UnicornSword', tint: 'holy' },
  // bow · common
  { id: 'wm_huntingbow', name: 'Охотничий лук', rarity: 'common', kind: 'bow', layer: 'HuntingBow' },
  { id: 'wm_bronzebow', name: 'Бронзовый лук', rarity: 'common', kind: 'bow', layer: 'HuntingBow', tint: 'bronze' },
  { id: 'wm_darkhuntbow', name: 'Тёмный охотничий лук', rarity: 'common', kind: 'bow', layer: 'HuntingBow', tint: 'obsidian' },
  // bow · uncommon
  { id: 'wm_bonebow', name: 'Костяной лук', rarity: 'uncommon', kind: 'bow', layer: 'BoneBow' },
  { id: 'wm_forestbow', name: 'Лесной лук', rarity: 'uncommon', kind: 'bow', layer: 'HuntingBow', tint: 'jade' },
  { id: 'wm_venombow', name: 'Ядовитый лук', rarity: 'uncommon', kind: 'bow', layer: 'HuntingBow', tint: 'venom' },
  // bow · rare
  { id: 'wm_longbow', name: 'Длинный лук', rarity: 'rare', kind: 'bow', layer: 'LongBow' },
  { id: 'wm_bloodbow', name: 'Кровавый лук', rarity: 'rare', kind: 'bow', layer: 'BoneBow', tint: 'blood' },
  { id: 'wm_jadebow', name: 'Нефритовый лук', rarity: 'rare', kind: 'bow', layer: 'ElfBow', tint: 'jade' },
  { id: 'wm_obsidianbow', name: 'Обсидиановый лук', rarity: 'rare', kind: 'bow', layer: 'LongBow', tint: 'obsidian' },
  { id: 'wm_amethystbow', name: 'Аметистовый лук', rarity: 'rare', kind: 'bow', layer: 'LongBow', tint: 'amethyst' },
  // bow · epic
  { id: 'wm_elfbow', name: 'Эльфийский лук', rarity: 'epic', kind: 'bow', layer: 'ElfBow' },
  { id: 'wm_dragonlongbow', name: 'Драконий длинный лук', rarity: 'epic', kind: 'bow', layer: 'LongBow', tint: 'dragon' },
  { id: 'wm_frostbow', name: 'Ледяной лук', rarity: 'epic', kind: 'bow', layer: 'ElfBow', tint: 'frost' },
  { id: 'wm_goldbow', name: 'Золотой лук', rarity: 'epic', kind: 'bow', layer: 'ElfBow', tint: 'gold' },
  { id: 'wm_runebow', name: 'Рунный лук', rarity: 'epic', kind: 'bow', layer: 'LongBow', tint: 'rune' },
  { id: 'wm_hellbow', name: 'Адский лук', rarity: 'epic', kind: 'bow', layer: 'BoneBow', tint: 'infernal' },
  // bow · legendary
  { id: 'wm_magicbow', name: 'Зачарованный лук', rarity: 'legendary', kind: 'bow', layer: 'MagicBow' },
  { id: 'wm_dragonbow', name: 'Драконий лук', rarity: 'legendary', kind: 'bow', layer: 'MagicBow', tint: 'dragon' },
  { id: 'wm_voidbow', name: 'Лук бездны', rarity: 'legendary', kind: 'bow', layer: 'MagicBow', tint: 'void' },
  { id: 'wm_stormbow', name: 'Грозовой лук', rarity: 'legendary', kind: 'bow', layer: 'MagicBow', tint: 'storm' },
  { id: 'wm_holybow', name: 'Небесный лук', rarity: 'legendary', kind: 'bow', layer: 'ElfBow', tint: 'holy' },
  // staff · common
  { id: 'wm_staff', name: 'Посох', rarity: 'common', kind: 'staff', layer: 'Staff' },
  { id: 'wm_daggerwand', name: 'Жезл-кинжал', rarity: 'common', kind: 'staff', layer: 'DaggerWand' },
  { id: 'wm_obsidianstaff', name: 'Обсидиановый посох', rarity: 'common', kind: 'staff', layer: 'Staff', tint: 'obsidian' },
  { id: 'wm_bronzewand', name: 'Бронзовый жезл', rarity: 'common', kind: 'staff', layer: 'DaggerWand', tint: 'bronze' },
  // staff · uncommon
  { id: 'wm_spikewand', name: 'Шипастый жезл', rarity: 'uncommon', kind: 'staff', layer: 'SpikeWand' },
  { id: 'wm_magestaff1', name: 'Посох мага', rarity: 'uncommon', kind: 'staff', layer: 'MageStaff1' },
  { id: 'wm_jadestaff', name: 'Нефритовый посох', rarity: 'uncommon', kind: 'staff', layer: 'Staff', tint: 'jade' },
  { id: 'wm_venomwand', name: 'Ядовитый жезл', rarity: 'uncommon', kind: 'staff', layer: 'SpikeWand', tint: 'venom' },
  // staff · rare
  { id: 'wm_eaglewand', name: 'Орлиный жезл', rarity: 'rare', kind: 'staff', layer: 'EagleWand' },
  { id: 'wm_necrowand', name: 'Жезл некроманта', rarity: 'rare', kind: 'staff', layer: 'SpikeWand', tint: 'bone' },
  { id: 'wm_druidstaff', name: 'Посох друида', rarity: 'rare', kind: 'staff', layer: 'MageStaff1', tint: 'jade' },
  { id: 'wm_bloodwand', name: 'Кровавый жезл', rarity: 'rare', kind: 'staff', layer: 'DaggerWand', tint: 'blood' },
  { id: 'wm_runestaff', name: 'Рунный посох', rarity: 'rare', kind: 'staff', layer: 'Staff', tint: 'rune' },
  { id: 'wm_frostwand', name: 'Ледяной жезл', rarity: 'rare', kind: 'staff', layer: 'EagleWand', tint: 'frost' },
  // staff · epic
  { id: 'wm_rubywand', name: 'Рубиновый жезл', rarity: 'epic', kind: 'staff', layer: 'RubyWand' },
  { id: 'wm_magestaff2', name: 'Посох архимага', rarity: 'epic', kind: 'staff', layer: 'MageStaff2' },
  { id: 'wm_froststaff', name: 'Ледяной посох', rarity: 'epic', kind: 'staff', layer: 'MageStaff1', tint: 'frost' },
  { id: 'wm_goldsceptre', name: 'Золотой скипетр', rarity: 'epic', kind: 'staff', layer: 'EagleWand', tint: 'gold' },
  { id: 'wm_stormwand', name: 'Грозовой жезл', rarity: 'epic', kind: 'staff', layer: 'RubyWand', tint: 'storm' },
  { id: 'wm_amethystwand', name: 'Аметистовый жезл', rarity: 'epic', kind: 'staff', layer: 'RubyWand', tint: 'amethyst' },
  // staff · legendary
  { id: 'wm_firerod', name: 'Огненный жезл', rarity: 'legendary', kind: 'staff', layer: 'FireRod' },
  { id: 'wm_dragonstaff', name: 'Драконий посох', rarity: 'legendary', kind: 'staff', layer: 'MageStaff2', tint: 'dragon' },
  { id: 'wm_voidstaff', name: 'Посох бездны', rarity: 'legendary', kind: 'staff', layer: 'MageStaff2', tint: 'void' },
  { id: 'wm_hellrod', name: 'Адский жезл', rarity: 'legendary', kind: 'staff', layer: 'FireRod', tint: 'infernal' },
  { id: 'wm_holystaff', name: 'Небесный посох', rarity: 'legendary', kind: 'staff', layer: 'MageStaff2', tint: 'holy' },
  // Новые формы (images/wskins/X*): нарисованы с нуля и наложены на траекторию
  // родного оружия пака кадр за кадром — рукоять в руке, острие по оси удара.
  { id: 'wm_katana', name: 'Катана', rarity: 'rare', kind: 'blade', layer: 'XKatana' },
  { id: 'wm_spikedclub', name: 'Шипастая палица', rarity: 'rare', kind: 'blade', layer: 'XSpikedClub' },
  { id: 'wm_fangdagger', name: 'Кинжал-клык', rarity: 'rare', kind: 'blade', layer: 'XFangDagger' },
  { id: 'wm_bonecleaver', name: 'Костяной тесак', rarity: 'rare', kind: 'blade', layer: 'XBoneCleaver' },
  { id: 'wm_sawsword', name: 'Пилозуб', rarity: 'rare', kind: 'blade', layer: 'XSawSword' },
  { id: 'wm_scythe', name: 'Коса жнеца', rarity: 'epic', kind: 'blade', layer: 'XScythe' },
  { id: 'wm_doubleaxe', name: 'Двуликая секира', rarity: 'epic', kind: 'blade', layer: 'XDoubleAxe' },
  { id: 'wm_glaive', name: 'Глефа', rarity: 'epic', kind: 'blade', layer: 'XGlaive' },
  { id: 'wm_trident', name: 'Трезубец', rarity: 'epic', kind: 'blade', layer: 'XTrident' },
  { id: 'wm_titanhammer', name: 'Молот титана', rarity: 'epic', kind: 'blade', layer: 'XTitanHammer' },
  { id: 'wm_berserkeraxe', name: 'Секира берсерка', rarity: 'epic', kind: 'blade', layer: 'XBerserkerAxe' },
  { id: 'wm_wyrmaxe', name: 'Секач вирма', rarity: 'legendary', kind: 'blade', layer: 'XDragonAxe' },
  { id: 'wm_crystalsword', name: 'Хрустальный двуручник', rarity: 'legendary', kind: 'blade', layer: 'XCrystalSword' },
  { id: 'wm_flamesword', name: 'Пламенный клинок', rarity: 'legendary', kind: 'blade', layer: 'XFlameSword' },
  { id: 'wm_runeclaymore', name: 'Рунный клеймор', rarity: 'legendary', kind: 'blade', layer: 'XRuneClaymore' },
  { id: 'wm_serpentstaff', name: 'Змеиный посох', rarity: 'rare', kind: 'staff', layer: 'XSerpentStaff' },
  { id: 'wm_lanternstaff', name: 'Посох-фонарь', rarity: 'rare', kind: 'staff', layer: 'XLanternStaff' },
  { id: 'wm_hornstaff', name: 'Рогатый посох', rarity: 'rare', kind: 'staff', layer: 'XHornStaff' },
  { id: 'wm_featherstaff', name: 'Посох-перо', rarity: 'rare', kind: 'staff', layer: 'XFeatherStaff' },
  { id: 'wm_skullstaff', name: 'Посох-череп', rarity: 'epic', kind: 'staff', layer: 'XSkullStaff' },
  { id: 'wm_treestaff', name: 'Посох-древо', rarity: 'epic', kind: 'staff', layer: 'XTreeStaff' },
  { id: 'wm_eyewand', name: 'Жезл ока', rarity: 'epic', kind: 'staff', layer: 'XEyeWand' },
  { id: 'wm_stormstaff', name: 'Посох бури', rarity: 'epic', kind: 'staff', layer: 'XStormStaff' },
  { id: 'wm_crownsceptre', name: 'Скипетр короны', rarity: 'epic', kind: 'staff', layer: 'XCrownSceptre' },
  { id: 'wm_moonstaff', name: 'Лунный посох', rarity: 'legendary', kind: 'staff', layer: 'XMoonStaff' },
  { id: 'wm_crystalstaff', name: 'Кристальный посох', rarity: 'legendary', kind: 'staff', layer: 'XCrystalStaff' },
  { id: 'wm_sunstaff', name: 'Посох солнца', rarity: 'legendary', kind: 'staff', layer: 'XSunStaff' },
];
// ── Тематические модели — перекраска слоя пака ──────────────────────────────
// Модель с `tint` — тот же слой (layer), перекрашенный градиентной картой:
// яркость пикселя → цвет по четырём опорным (тёмный → светлый), с долей
// исходного цвета WSKIN_TINT_KEEP, чтобы не терялись блики и детали. Листы не
// дублируются: клиент перекрашивает лист один раз при растеризации
// (js/sprites.js _rasterizeSheet), иконки запечены той же формулой в
// images/wskins/tint/<id>.png (сборка — wskinRecolorPx ниже).
const WSKIN_TINT_KEEP = 0.12;
const WSKIN_PALETTES = {
  dragon:   ['#1a0402', '#7a1206', '#e0461a', '#ffd27a'],
  frost:    ['#06121e', '#245f96', '#8fd8ff', '#f4ffff'],
  void:     ['#07040f', '#2a1450', '#7a4ad0', '#e0ccff'],
  gold:     ['#241602', '#8a5a10', '#e8b840', '#fff6c8'],
  blood:    ['#120204', '#5a0610', '#c0162a', '#ff9a9a'],
  jade:     ['#03140a', '#0f5a2a', '#3ac46a', '#dcffd4'],
  obsidian: ['#040406', '#1c1922', '#4a4458', '#b8b0c8'],
  bone:     ['#221c12', '#6e624c', '#cfc4a8', '#fffaf0'],
  rune:     ['#021418', '#0a5a6a', '#2ae0e0', '#e4ffff'],
  infernal: ['#0a0000', '#5a0a00', '#ff4a00', '#ffff90'],
  storm:    ['#080c24', '#2a3a8a', '#7a9aff', '#ffffff'],
  venom:    ['#081204', '#2a5a0a', '#8adc1a', '#f2ffa8'],
  holy:     ['#1c1a2a', '#7070a8', '#d8deff', '#ffffff'],
  amethyst: ['#120416', '#5a1a6a', '#d060e0', '#ffe4ff'],
  bronze:   ['#180a03', '#6a3a14', '#c07a3a', '#ffdcaa'],
};
const _hexRgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const _WSKIN_RAMPS = {};
for (const [k, v] of Object.entries(WSKIN_PALETTES)) _WSKIN_RAMPS[k] = v.map(_hexRgb);
// Перекраска массива RGBA (Uint8ClampedArray / Buffer) на месте.
function wskinRecolorPx(px, tint) {
  const ramp = _WSKIN_RAMPS[tint];
  if (!ramp) return px;
  const keep = WSKIN_TINT_KEEP;
  for (let i = 0; i < px.length; i += 4) {
    if (!px[i + 3]) continue;
    const r = px[i], g = px[i + 1], b = px[i + 2];
    let t = ((0.299 * r + 0.587 * g + 0.114 * b) / 255 - 0.04) / 0.8;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const x = t * 3, j = x >= 3 ? 2 : Math.floor(x), f = x - j;
    const a = ramp[j], c = ramp[j + 1];
    px[i]     = Math.round((a[0] + (c[0] - a[0]) * f) * (1 - keep) + r * keep);
    px[i + 1] = Math.round((a[1] + (c[1] - a[1]) * f) * (1 - keep) + g * keep);
    px[i + 2] = Math.round((a[2] + (c[2] - a[2]) * f) * (1 - keep) + b * keep);
  }
  return px;
}
// color — основной цвет свечения, color2 — второй (частицы); fx — вид частиц
// (js/pixi-world.js _wskinParticle).
const WSKIN_FX = [
  { id: 'wf_acid',  name: 'Кислота',  rarity: 'uncommon',  color: '#8dff3a', color2: '#3f9a18', fx: 'drip' },
  { id: 'wf_ember', name: 'Тление',   rarity: 'uncommon',  color: '#ff8a3a', color2: '#c2410c', fx: 'ember' },
  { id: 'wf_fire',  name: 'Пламя',    rarity: 'rare',      color: '#ffb02e', color2: '#ff3b10', fx: 'fire' },
  { id: 'wf_frost', name: 'Мороз',    rarity: 'rare',      color: '#9ff0ff', color2: '#3aa8ff', fx: 'frost' },
  { id: 'wf_storm', name: 'Гроза',    rarity: 'epic',      color: '#dcefff', color2: '#6a8cff', fx: 'storm' },
  { id: 'wf_blood', name: 'Кровь',    rarity: 'epic',      color: '#ff3048', color2: '#8a0018', fx: 'blood' },
  { id: 'wf_void',  name: 'Бездна',   rarity: 'legendary', color: '#c27dff', color2: '#5b1aa0', fx: 'void' },
  { id: 'wf_gold',  name: 'Золото',   rarity: 'legendary', color: '#ffd76a', color2: '#ffb000', fx: 'gold' },
  { id: 'wf_prism', name: 'Призма',   rarity: 'legendary', color: '#ff6ad5', color2: '#6ad5ff', fx: 'prism' },
];
for (const m of WSKIN_MODELS) m.type = 'model';
for (const f of WSKIN_FX) f.type = 'fx';
const WSKINS = [...WSKIN_MODELS, ...WSKIN_FX];
const _WSKINS_BY_ID = new Map(WSKINS.map(w => [w.id, w]));
function wskinById(id) { return (id && _WSKINS_BY_ID.get(id)) || null; }
// Родное оружие каждого скина — слой из пака (заполняет сборка листов).
const SKIN_WEAPON = {
  sk_ahoul: 'SerratedBroadSword',
  sk_apprentice: 'DaggerWand',
  sk_archmage: 'EagleWand',
  sk_bastion: 'HamrAxe',
  sk_blackplate: 'SerratedBroadSword',
  sk_chain: 'BroadSword2',
  sk_darkarcher: 'LongBow',
  sk_darkknight: 'BroadSword',
  sk_darklord: 'TriSword',
  sk_darkmage: 'Kris',
  sk_darkmerc: 'BroadSword',
  sk_druid: 'MageStaff2',
  sk_eleythia: 'UnicornSword',
  sk_elf: 'ElfBow',
  sk_fireshaman: 'MageStaff2',
  sk_floatblade: 'FloatingSword',
  sk_forestlord: 'MagicBow',
  sk_gold: 'BastardSword',
  sk_gravedigger: 'ShortSword',
  sk_guard: 'FootmansMace',
  sk_healer: 'MageStaff1',
  sk_highpriest: 'MageStaff1',
  sk_hunter: 'ElfBow',
  sk_king: 'OrnateGeneralSword',
  sk_leather: 'SwordBasic',
  sk_lich: 'DaggerWand',
  sk_lifeshaman: 'Staff',
  sk_militia: 'OneHandedAxe',
  sk_mithras: 'LongBow',
  sk_monk: 'Staff',
  sk_mystic: 'MageStaff2',
  sk_nightblade: 'CurvedHandRazor',
  sk_noble: 'RubyWand',
  sk_nomad: 'OrnamentalKuhkri',
  sk_northman: 'Scimitar',
  sk_novice: 'Staff',
  sk_paladin: 'SwordOfEzra',
  sk_peasant: 'Dagger',
  sk_pickpocket: 'Kris',
  sk_plated: 'FineWarAxe',
  sk_poisonlord: 'StoneDagger',
  sk_pyro: 'FireRod',
  sk_redmage: 'RubyWand',
  sk_royal: 'ElfSword',
  sk_ruby: 'FlambergeBroadsword',
  sk_ruin: 'MageStaff1',
  sk_runeguard: 'SwordOfJiboo',
  sk_runelord: 'UnicornSword',
  sk_runestudent: 'ShortSword',
  sk_sailor: 'Kris',
  sk_sapphire: 'EagleWand',
  sk_scaled: 'SerratedScimitar',
  sk_scribe: 'EagleWand',
  sk_shadowmage: 'SpikeWand',
  sk_silver: 'BastardSword',
  sk_silverelf: 'MagicBow',
  sk_skelmage: 'MageStaff1',
  sk_sorcerer: 'RubyWand',
  sk_stormshaman: 'ElfBow',
  sk_thiefking: 'OrnamentalKuhkri',
  sk_tracker: 'ElfBow',
  sk_vampire: 'VampSword',
  sk_wanderer: 'ElfBow',
  sk_warlord: 'SwordOfOlly',
  sk_whitemage: 'MageStaff1',
  sk_wolf: 'LongBow',

};
// Статы скинов оружия по редкости: модель — больше атаки, эффект — больше
// защиты и здоровья. Поля те же, что у SKIN_STATS (складываются в skinBonus).
const WSKIN_STATS = {
  model: {
    common:    { atk: 10,  def: 5,   hp: 150 },
    uncommon:  { atk: 25,  def: 12,  hp: 350 },
    rare:      { atk: 55,  def: 30,  hp: 700,  atkPct: 0.03, critPower: 0.05 },
    epic:      { atk: 130, def: 65,  hp: 1400, atkPct: 0.06, critPower: 0.12, xpPct: 0.03 },
    legendary: { atk: 300, def: 150, hp: 3000, atkPct: 0.12, critPower: 0.30, xpPct: 0.06, dropPct: 0.03 },
  },
  fx: {
    common:    { atk: 5,   def: 10,  hp: 200 },
    uncommon:  { atk: 12,  def: 25,  hp: 450,  xpPct: 0.02 },
    rare:      { atk: 30,  def: 55,  hp: 900,  xpPct: 0.04, dropPct: 0.02 },
    epic:      { atk: 65,  def: 130, hp: 1800, atkPct: 0.03, xpPct: 0.07, dropPct: 0.04 },
    legendary: { atk: 150, def: 300, hp: 4000, atkPct: 0.06, xpPct: 0.15, dropPct: 0.10, critPower: 0.15 },
  },
};
// Статы одного скина оружия на этой звезде (как skinBonusFor).
function wskinBonusFor(wskinId, stars) {
  const w = wskinById(wskinId);
  const out = { atk: 0, def: 0, hp: 0, atkPct: 0, xpPct: 0, dropPct: 0, critPower: 0 };
  if (!w) return out;
  const base = (WSKIN_STATS[w.type] || {})[w.rarity] || {};
  const st = Math.max(1, Math.min(SKIN_STAR_MAX, Math.floor(Number(stars) || 1)));
  const m = 1 + (st - 1) * SKIN_STAR_STEP;
  for (const k of Object.keys(out)) {
    const v = (base[k] || 0) * m;
    out[k] = (k === 'atk' || k === 'def' || k === 'hp') ? Math.floor(v) : Math.round(v * 1000) / 1000;
  }
  return out;
}
// Возврат за повтор сверх максимума и цены на рынке — те же, что у скинов
// персонажей (server/inventory.js MARKET_MIN_PRICE_SKIN — общая для обоих).
const WSKIN_DUP_REFUND = SKIN_DUP_REFUND;
// ── Пассивки скинов оружия ──────────────────────────────────────────────────
// Эпик даёт одну пассивку, легендарка — две. Первая — по теме оружия (палитра
// модели или эффект), вторая (у легендарки) — по виду оружия. Уровень — от
// звёзд, как у скинов персонажей (SKIN_GRANT_LEVEL_BY_STARS). Действуют
// надетые модель своего вида и эффект — там же, где их статы (stats.compute),
// поверх своих пассивок и пассивки скина. «Ясный разум» (cdrPct) не выдаётся —
// см. заметку у навыков скинов.
const WSKIN_THEME_PASSIVE = {
  dragon: 'allcritdmg', infernal: 'allcritdmg', void: 'allcritdmg', fire: 'allcritdmg',
  storm: 'allatkspeed', venom: 'allatkspeed', rune: 'allatkspeed', acid: 'allatkspeed',
  frost: 'allhp', obsidian: 'allhp', bone: 'allhp', bronze: 'allhp', gold: 'allhp',
  blood: 'allregen', jade: 'allregen', holy: 'allregen', ember: 'allregen',
  amethyst: 'allspeed', prism: 'allspeed',
};
const WSKIN_KIND_PASSIVE = { blade: 'allatkspeed', bow: 'allspeed', staff: 'allregen', fx: 'allhp' };
const _WSKIN_PASSIVE_POOL = ['allcritdmg', 'allatkspeed', 'allhp', 'allregen', 'allspeed'];
function _wskinHash(id) { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; }
// id пассивок скина оружия (0, 1 или 2) — без звёзд.
function wskinPassiveIds(w) {
  if (!w || (w.rarity !== 'epic' && w.rarity !== 'legendary')) return [];
  const theme = w.type === 'fx' ? w.id.slice(3) : w.tint;
  const first = (theme && WSKIN_THEME_PASSIVE[theme]) || _WSKIN_PASSIVE_POOL[_wskinHash(w.id) % _WSKIN_PASSIVE_POOL.length];
  if (w.rarity === 'epic') return [first];
  let second = WSKIN_KIND_PASSIVE[w.type === 'fx' ? 'fx' : w.kind];
  if (!second || second === first) second = _WSKIN_PASSIVE_POOL.find(p => p !== first && p !== second);
  return [first, second];
}
// Пассивки скина оружия на этих звёздах: [{ id, level, def }].
function wskinPassivesOf(id, stars) {
  const w = wskinById(id);
  const lvl = skinGrantLevel(stars);
  if (!w || lvl <= 0) return [];
  return wskinPassiveIds(w).map(pid => {
    const def = anyPassiveDefById(pid);
    return def ? { id: def.id, level: lvl, def } : null;
  }).filter(Boolean);
}
// Прибавка пассивок скина оружия в форме passiveBonusTotal (как skinPassiveBonus).
function wskinPassiveBonus(id, stars) {
  const totals = { atkPct:0, defPct:0, hpPct:0, atkSpeedPct:0, moveSpeedPct:0, critPowerFlat:0, cdrPct:0, hpRegenFlat:0 };
  for (const p of wskinPassivesOf(id, stars)) if (Object.hasOwn(totals, p.def.stat)) totals[p.def.stat] += p.def.perLevel * p.level;
  return totals;
}
// Иконка скина оружия (путь от корня сайта).
function wskinIconPath(w) {
  if (w.type === 'fx') return `/images/wskins/fx_${w.id.slice(3)}.png`;
  return w.tint ? `/images/wskins/tint/${w.id}.png` : `/images/wskins/${w.layer}/icon.png`;
}
for (const w of WSKINS) {
  CRAFT_MATS.push({ id: w.id, name: (w.type === 'fx' ? 'Эффект оружия: ' : 'Оружие: ') + w.name, slot: 'wskin',
    rarity: w.rarity, img: wskinIconPath(w),
    wskinId: w.id, smooth: true });
}
// Что видно на персонаже: скин и, через «+», надетые модель и эффект
// («sk_king+wm_broadsword|wf_fire»). Одной строкой — её уже разносит путь
// облика скина (Session.syncSkin → 'playerSkin' / 'playerSkins').
function skinVisual(skinId, model, fx) {
  if (!skinId) return null;
  return (model || fx) ? `${skinId}+${model || ''}|${fx || ''}` : skinId;
}
function parseSkinVisual(v) {
  const s = typeof v === 'string' ? v : '';
  const i = s.indexOf('+');
  if (i < 0) return { skin: s || null, model: null, fx: null };
  const [m, f] = s.slice(i + 1).split('|');
  const model = wskinById(m), fx = wskinById(f);
  return { skin: s.slice(0, i) || null, model: model && model.type === 'model' ? m : null, fx: fx && fx.type === 'fx' ? f : null };
}

// Баннеры. odds — проценты по редкостям (сумма 100). pity — гарант: на
// pity.n-й крутке без выпадения pity.rarity (или выше) она выпадает точно.
// Крутка ×10 стоит ×10 и гарантирует хотя бы одну tenGuarantee или выше.
// pool: 'wskin' — баннер скинов оружия (WSKINS), иначе скины персонажей.
const GACHA_BANNERS = {
  liberty: { id: 'liberty', name: 'Обычный призыв', currency: 'nexum', cost: 10000,
    odds: { common: 75, uncommon: 22, rare: 3 },
    pity: { rarity: 'rare', n: 40 }, tenGuarantee: 'uncommon' },
  gram: { id: 'gram', name: 'Героический призыв', currency: 'gram', cost: 10,
    odds: { rare: 85, epic: 13.5, legendary: 1.5 },
    pity: { rarity: 'legendary', n: 60 }, tenGuarantee: 'epic' },
  arsenal: { id: 'arsenal', name: 'Оружейный призыв', currency: 'nexum', cost: 10000, pool: 'wskin',
    odds: { common: 75, uncommon: 22, rare: 3 },
    pity: { rarity: 'rare', n: 40 }, tenGuarantee: 'uncommon' },
  armory: { id: 'armory', name: 'Героический оружейный призыв', currency: 'gram', cost: 10, pool: 'wskin',
    odds: { rare: 85, epic: 13.5, legendary: 1.5 },
    pity: { rarity: 'legendary', n: 60 }, tenGuarantee: 'epic' },
};

// Акции на призыв: скидка pct% на крутку ×count за валюту currency, до
// момента until (мс UTC, не включительно). Цену считает сервер (repos/skins.js
// roll) — клиент только показывает. 14 декабря — до конца дня по Москве.
const GACHA_SALES = [
  { currency: 'gram', count: 10, pct: 30, until: Date.parse('2026-12-14T21:00:00Z') },
];
function gachaSaleOf(banner, n, now = Date.now()) {
  if (!banner) return null;
  return GACHA_SALES.find(s => s.currency === banner.currency && s.count === n && now < s.until) || null;
}
function gachaCost(banner, n, now = Date.now()) {
  const full = banner.cost * n;
  const s = gachaSaleOf(banner, n, now);
  return s ? Math.ceil(full * (100 - s.pct) / 100) : full;
}

// ── Звёзды экипировки ───────────────────────────────────────────────────────
// Две одинаковые вещи (тот же id), обе не ниже +ITEM_STAR_MIN_ENHANCE и с
// равным числом звёзд, скрещиваются: основная +1 звезда, вторая сгорает.
// Каждая звезда +ITEM_STAR_STEP к статам вещи: атака/защита/HP (вместе с
// заточкой) и процентные бонусы. Скорость бега и плоская скорость атаки НЕ
// множатся: у них свои потолки (anticheat), и звезда не должна их пробивать.
const ITEM_STAR_MAX = 5;
const ITEM_STAR_STEP = 0.20;
const ITEM_STAR_MIN_ENHANCE = 5;
const ITEM_STAR_PCT_FIELDS = ['critChance', 'hpPct', 'skillPct', 'atkPct', 'critPower', 'xpPct', 'dropPct'];
function itemStars(it) { return Math.max(0, Math.min(ITEM_STAR_MAX, Math.floor(Number(it && it.stars) || 0))); }
function itemStarMult(stars) {
  return 1 + Math.max(0, Math.min(ITEM_STAR_MAX, Math.floor(Number(stars) || 0))) * ITEM_STAR_STEP;
}

// Items that stack into one inventory slot by id, tracked with a qty
// counter (mirrors _isStackable in player.js)
function isStackableItem(it) { return it.slot === 'material' || it.slot === 'recipe' || it.slot === 'buff_potion' || it.slot === 'box' || it.slot === 'skin' || it.slot === 'wskin'; }

// Look up an item's canonical catalog definition by id (mirrors the server's
// own _catalogBase in server/index.js). Used to rebuild inventory/equipment
// items loaded from a save against the LIVE catalog instead of trusting
// whatever display fields (name, img, stats) were embedded in the save blob
// — those are frozen at whatever language/balance was active the last time
// the account was saved, so trusting them forever would leave old items
// permanently untranslated after a language switch.
function itemCatalogBase(id) {
  return ITEM_DEF.find(d => d.id === id) || CRAFT_MATS.find(d => d.id === id) || BOX_DEF.find(d => d.id === id) || null;
}

// ── Кодекс: наборы предметов (item collections, L2M/Night Crow-style) ──────
// Each entry ("set") requires 2-4 SPECIFIC catalog items, each at its own
// minimum enchant level ("точёный шмот") — registering an owned item that
// meets a slot's {itemId, minEnhance} consumes it into that one slot of that
// one set (see server's registerCodexSetItem). Completing every slot in a
// set grants that set's flat stat bonus permanently. The same base item can
// be required by many different sets, same as a real L2M item collection —
// completing more than one of them needs a separate copy for each.
//
// The list itself is GENERATED deterministically from ITEM_DEF below, not
// hand-authored and never randomized (no Math.random, no Date.now, fixed
// iteration order throughout) — this file is loaded by both the server and
// the client bundle, and the two have to agree on exactly what set #482
// requires without ever shipping the ~1000 entries as hand-maintained data.
//
// Real crafted uniques (UNIQUE_WEAPONS, id-prefixed uq_) are deliberately
// left out of the pool: they're a ~1-in-a-million drop, and consuming one
// into a set for the same flat bonus an ordinary epic gets would be a trap,
// not a sink.
// atk/def are set directly per rarity, atk and def always equal — a set's
// total is the SUM of these across its 2-4 slots, rounded to one decimal at
// the end (see _codexSetBonus below) rather than floored to a whole number,
// so a fractional tier's contribution actually shows up instead of rounding
// away to 0 on a small set. hp keeps its own, unrelated per-tier values —
// only rare+ carry it.
const CODEX_BONUS_BY_RARITY = {
  common:    { atk: 0.1, def: 0.1 },
  uncommon:  { atk: 0.2, def: 0.2 },
  rare:      { atk: 0.5, def: 0.5, hp: 8  },
  epic:      { atk: 1,   def: 1,   hp: 16 },
  legendary: { atk: 3,   def: 3,   hp: 30 },
};

// Руны в кодексе (наборы E, _buildCodexSets) — своя шкала за слот: руна
// куётся из сотен и тысяч руды (RUNE_ORE_COST), это дороже любой вещи той же
// редкости, и бонус ровного снаряжения за неё был бы ловушкой.
const CODEX_RUNE_BONUS_BY_RARITY = {
  common:    { atk: 2,  def: 2,  hp: 20  },
  uncommon:  { atk: 4,  def: 4,  hp: 40  },
  rare:      { atk: 8,  def: 8,  hp: 80  },
  epic:      { atk: 15, def: 15, hp: 150 },
  legendary: { atk: 30, def: 30, hp: 300 },
};

const _CODEX_UNIVERSAL_SLOTS = ['helmet', 'body', 'gloves', 'boots', 'ring', 'belt'];
const _CODEX_RARITY_TIERS = ['common', 'uncommon', 'rare', 'epic', 'legendary'];
const _CODEX_RARITY_RU = { common: 'Обычный', uncommon: 'Необычный', rare: 'Редкий', epic: 'Эпический', legendary: 'Легендарный' };
// How many enchant levels a set at rarity tier `i` (0-4) asks of its slots,
// before a small per-slot offset (below) spreads that into the "mixed
// +levels per slot" shape a real gear collection has, instead of every slot
// demanding the exact same +N.
const _CODEX_TIER_ENHANCE = [0, 2, 4, 6, 8];

function _codexItemsFor(slot, rarity, cls) {
  return ITEM_DEF.filter(it => it.slot === slot && it.rarity === rarity && !it.id.startsWith('uq_') &&
    (!cls || (Array.isArray(it.forClass) && it.forClass.includes(cls))));
}

// Every k-combination of `arr`, in one fixed order — stands in for
// Math.random so the generated set list is exactly reproducible between the
// server process and the client bundle.
function _kCombos(arr, k) {
  const out = []; const combo = [];
  (function rec(start) {
    if (combo.length === k) { out.push(combo.slice()); return; }
    for (let i = start; i < arr.length; i++) { combo.push(arr[i]); rec(i + 1); combo.pop(); }
  })(0);
  return out;
}

function _codexSlotReq(item, tierIdx, offset) {
  return { itemId: item.id, minEnhance: Math.min(ENHANCE_MAX, _CODEX_TIER_ENHANCE[tierIdx] + offset) };
}

// Sums CODEX_BONUS_BY_RARITY over every required slot, plus a small (15%)
// cut of what each slot's own minEnhance would be worth on that item via
// enhanceBonus() — the same curve enhancing the item itself already uses,
// just dialed down: this is a collection bonus, not a second copy of
// enhancing the gear.
// A set's bonus is a pure function of CODEX_BONUS_BY_RARITY — each slot's
// minEnhance is a REQUIREMENT (which item qualifies for that slot), not a
// second reward on top of it. An earlier version also added a cut of the
// item's own enhanceBonus() here, keyed off that specific item's individual
// atk/def/hp — since most gear only carries one or two of those stats, two
// slots at the same rarity and minEnhance could net different atk/def
// totals depending on which item happened to fill them (e.g. gloves-only
// atk vs. a piece with both), which broke the atk == def symmetry
// CODEX_BONUS_BY_RARITY is built around. Removed rather than symmetrized —
// simplest way to keep a set's total fully predictable from its rarity and
// slot count alone.
function _codexSetBonus(slots) {
  const total = { atk: 0, def: 0, hp: 0 };
  slots.forEach(({ itemId }) => {
    const base = itemCatalogBase(itemId);
    if (!base) return;
    const b = (base.slot === 'rune' ? CODEX_RUNE_BONUS_BY_RARITY : CODEX_BONUS_BY_RARITY)[base.rarity] || {};
    total.atk += b.atk || 0; total.def += b.def || 0; total.hp += b.hp || 0;
  });
  // Round to one decimal once at the end, not per slot — common/uncommon's
  // fractional per-slot values (above) need to sum across the whole set
  // first, and this only cleans up float noise (0.30000000000000004) rather
  // than throwing the fraction away like flooring to a whole number would.
  // rare+ are whole numbers already, so this is a no-op for them.
  total.atk = Math.round(total.atk * 10) / 10;
  total.def = Math.round(total.def * 10) / 10;
  total.hp  = Math.round(total.hp * 10) / 10;
  return total;
}

function _buildCodexSets() {
  const CLASSES = ['deathknight', 'lev', 'ranger', 'mage', 'warlock', 'runefighter', 'assassin'];
  const sets = [];
  let n = 0;
  const ctr = {};
  const nextIdx = key => (ctr[key] = (ctr[key] || 0) + 1);
  const push = (name, cls, rarity, slots, kind) => {
    if (slots.some(s => !s)) return; // a required slot had no matching catalog item — skip rather than ship a broken set
    const set = { id: 'col' + (n++), name, cls: cls || null, rarity, slots, bonus: _codexSetBonus(slots) };
    if (kind) set.kind = kind;
    sets.push(set);
  };

  // A) Armor-only sets: 2, 3 or 4 of the 6 universal slots, per rarity tier.
  _CODEX_RARITY_TIERS.forEach((rarity, tIdx) => {
    [2, 3, 4].forEach(k => {
      _kCombos(_CODEX_UNIVERSAL_SLOTS, k).forEach(slotNames => {
        const items = slotNames.map(sl => _codexItemsFor(sl, rarity, null)[0]);
        const reqs = items.map((it, i) => it && _codexSlotReq(it, tIdx, i % 3));
        push(`Комплект стойкости: ${_CODEX_RARITY_RU[rarity]} №${nextIdx('A:' + rarity)}`, null, rarity, reqs);
      });
    });
  });

  // B) Class weapon + 1-2 universal armor pieces, per class, per tier.
  CLASSES.forEach(cls => {
    _CODEX_RARITY_TIERS.forEach((rarity, tIdx) => {
      const weapon = _codexItemsFor('weapon', rarity, cls)[0];
      if (!weapon) return;
      [1, 2].forEach(k => {
        _kCombos(_CODEX_UNIVERSAL_SLOTS, k).forEach(slotNames => {
          const armorItems = slotNames.map(sl => _codexItemsFor(sl, rarity, null)[0]);
          const reqs = [_codexSlotReq(weapon, tIdx, 0), ...armorItems.map((it, i) => it && _codexSlotReq(it, tIdx, (i + 1) % 3))];
          push(`Боевой комплект ${CHAR_DEF[cls].name}: ${_CODEX_RARITY_RU[rarity]} №${nextIdx('B:' + cls + rarity)}`, cls, rarity, reqs);
        });
      });
    });
  });

  // C) Cloak+artifact (and weapon+cloak+artifact) per class — only common/
  // uncommon exist for either slot (CLASS_GEAR_SALVAGE_RECIPES above).
  ['common', 'uncommon'].forEach((rarity, tIdx) => {
    CLASSES.forEach(cls => {
      const cloak = _codexItemsFor('cloak', rarity, cls)[0];
      const artifact = _codexItemsFor('artifact', rarity, cls)[0];
      push(`Комплект силы: ${CHAR_DEF[cls].name} (${_CODEX_RARITY_RU[rarity]})`, cls, rarity,
        [cloak && _codexSlotReq(cloak, tIdx, 0), artifact && _codexSlotReq(artifact, tIdx, 2)]);
      const weapon = _codexItemsFor('weapon', rarity, cls)[0];
      if (weapon) {
        push(`Полный доспех: ${CHAR_DEF[cls].name} (${_CODEX_RARITY_RU[rarity]})`, cls, rarity,
          [_codexSlotReq(weapon, tIdx, 0), cloak && _codexSlotReq(cloak, tIdx, 1), artifact && _codexSlotReq(artifact, tIdx, 2)]);
      }
    });
  });

  // D) Pet + 1-2 universal armor pieces, one running numeral per pet.
  ITEM_DEF.filter(it => it.slot === 'pet').forEach(pet => {
    const tIdx = _CODEX_RARITY_TIERS.indexOf(pet.rarity);
    [1, 2].forEach(k => {
      _kCombos(_CODEX_UNIVERSAL_SLOTS, k).forEach(slotNames => {
        const armorItems = slotNames.map(sl => _codexItemsFor(sl, pet.rarity, null)[0]);
        const reqs = [_codexSlotReq(pet, tIdx, 0), ...armorItems.map((it, i) => it && _codexSlotReq(it, tIdx, (i + 1) % 3))];
        push(`Комплект спутника «${pet.name}» №${nextIdx('D:' + pet.id)}`, null, pet.rarity, reqs);
      });
    });
  });

  // E) Руны. ОБЯЗАТЕЛЬНО последним блоком: id наборов — порядковые ('col'+n),
  // и всё, что встанет выше, сдвинет id уже собранных игроками наборов.
  // Руна не точится — minEnhance 0. Одна и та же руна может стоять в наборе
  // несколько раз: слоты независимы, каждый съедает свою руну.
  // Редкость набора — старшая из его рун (по ней фильтр в панели).
  const RT = _CODEX_RARITY_TIERS;
  const rune = (kind, rarity) => {
    const it = ITEM_DEF.find(d => d.id === `rune_${kind}_${rarity}`);
    return it ? { itemId: it.id, minEnhance: 0 } : null;
  };
  const many = (kind, rarity, k) => Array.from({ length: k }, () => rune(kind, rarity));
  const topOf = list => RT[Math.max(...list.map(r => RT.indexOf(r)))];
  const pushRune = (name, rarities, slots) => push(name, null, topOf(rarities), slots, 'rune');
  // E1) Одной редкости: только доспеха (2-4), только оружия (2-4) и все
  // смеси «доспех + оружие» от 2 до 5 рун.
  RT.forEach(r => {
    const R = _CODEX_RARITY_RU[r];
    [2, 3, 4].forEach(k => pushRune(`Рунный оплот: ${R} ×${k}`, [r], many('armor', r, k)));
    [2, 3, 4].forEach(k => pushRune(`Рунный клинок: ${R} ×${k}`, [r], many('weapon', r, k)));
    for (let total = 2; total <= 5; total++) {
      for (let a = 1; a < total; a++) {
        pushRune(`Рунный круг: ${R} (${a} доспеха + ${total - a} оружия)`, [r],
          [...many('armor', r, a), ...many('weapon', r, total - a)]);
      }
    }
  });
  // E2) Соседние редкости вперемешку: обычная с необычной, необычная с
  // редкой и т. д.
  for (let i = 0; i + 1 < RT.length; i++) {
    const lo = RT[i], hi = RT[i + 1];
    const nm = `${_CODEX_RARITY_RU[lo]} и ${_CODEX_RARITY_RU[hi].toLowerCase()}`;
    pushRune(`Рунная связка доспеха: ${nm}`, [lo, hi], [rune('armor', lo), rune('armor', hi)]);
    pushRune(`Рунная связка оружия: ${nm}`, [lo, hi], [rune('weapon', lo), rune('weapon', hi)]);
    pushRune(`Рунный перекрёсток: ${nm} №1`, [lo, hi], [rune('armor', lo), rune('weapon', hi)]);
    pushRune(`Рунный перекрёсток: ${nm} №2`, [lo, hi], [rune('weapon', lo), rune('armor', hi)]);
    pushRune(`Рунная опора: ${nm}`, [lo, hi], [...many('armor', lo, 2), rune('armor', hi)]);
    pushRune(`Рунное остриё: ${nm}`, [lo, hi], [...many('weapon', lo, 2), rune('weapon', hi)]);
    pushRune(`Рунный квартет: ${nm}`, [lo, hi], [rune('armor', lo), rune('weapon', lo), rune('armor', hi), rune('weapon', hi)]);
  }
  // E3) Лестницы: три редкости подряд и все пять.
  for (let i = 0; i + 2 < RT.length; i++) {
    const tiers = RT.slice(i, i + 3);
    const nm = `${_CODEX_RARITY_RU[tiers[0]]} → ${_CODEX_RARITY_RU[tiers[2]].toLowerCase()}`;
    pushRune(`Лестница доспеха: ${nm}`, tiers, tiers.map(r => rune('armor', r)));
    pushRune(`Лестница оружия: ${nm}`, tiers, tiers.map(r => rune('weapon', r)));
  }
  pushRune('Великая лестница доспеха', RT, RT.map(r => rune('armor', r)));
  pushRune('Великая лестница оружия', RT, RT.map(r => rune('weapon', r)));

  return sets;
}

const CODEX_SETS = _buildCodexSets();
const _CODEX_SETS_BY_ID = new Map(CODEX_SETS.map(s => [s.id, s]));
function codexSetById(id) { return _CODEX_SETS_BY_ID.get(id) || null; }

// Does inventory item `it` satisfy requirement `req` ({itemId, minEnhance})?
// Exact match, not a floor: a slot asking for +1 only takes a +1, never a
// +5 — this used to accept anything AT LEAST minEnhance, which let
// tryFillCodexSlot's first-match pick (js/ui.js) grab whichever matching
// item happened to sit first in the inventory and permanently consume a
// far more valuable over-enchanted item into a low requirement.
function codexItemMeetsReq(it, req) {
  return !!it && !!req && it.id === req.itemId && (it.enhance || 0) === req.minEnhance;
}

// ── Кодекс: бонусы за число завершённых наборов ─────────────────────────────
// Сверх бонусов самих наборов. Пороги накопительные: на 120 наборах игрок
// получает и +20 АТК за 10, и +40 АТК за 120. atkSpeedPct — доля от БАЗОВОЙ
// скорости атаки класса (как у рун и пассивок), critPowerPct — прибавка к
// силе крита в долях (0.10 = +10%, как руна «Сила крита»).
const CODEX_MILESTONES = [
  { n: 10,   atk: 20 },
  { n: 50,   hp: 2000 },
  { n: 70,   def: 50 },
  { n: 120,  atk: 40 },
  { n: 170,  hp: 3000 },
  { n: 250,  def: 70 },
  { n: 300,  atkSpeedPct: 0.10 },
  { n: 400,  critPowerPct: 0.10 },
  { n: 500,  atk: 150 },
  { n: 600,  def: 150 },
  { n: 700,  atkSpeedPct: 0.15 },
  { n: 1000, atk: 300, def: 300, hp: 10000, atkSpeedPct: 0.20 },
];

// ── Рейтинг кодекса ─────────────────────────────────────────────────────────
// Места по числу ЗАКРЫТЫХ наборов (codexTotalBonus(...).completed). Бонус в
// процентах, одним числом сразу к трём: атаке, опыту и шансу дропа. Временный,
// пока держится место, — поэтому в БМ не входит (как зелья).
const CODEX_RANK_BONUS = [
  { from: 1, to: 1,  pct: 15 },
  { from: 2, to: 2,  pct: 10 },
  { from: 3, to: 3,  pct: 5 },
  { from: 4, to: 10, pct: 2 },
];
const CODEX_RANK_TOP = 10;
function codexRankPct(rank) {
  const r = Math.floor(Number(rank));
  if (!(r >= 1)) return 0;
  const row = CODEX_RANK_BONUS.find(b => r >= b.from && r <= b.to);
  return row ? row.pct : 0;
}

// ── Кодекс самоцветов ───────────────────────────────────────────────────────
// Самоцветы из Фарм-зоны сдаются в кодекс поштучно (сдача уничтожает их), у
// каждого вида свой счётчик и своя лесенка. Пороги накопительные, как
// CODEX_MILESTONES: на 20 сданных бусах действуют и порог 1, и 10, и 20.
// atkSpeedPct — доля от базовой скорости атаки класса, как у рун и пассивок.
//
// Счётчики лежат в той же колонке codex, под служебным ключом GEM_CODEX_KEY:
// набора с таким id нет, и всё, что перебирает наборы, его не видит, — а
// codexTotalBonus складывает самоцветы вместе с наборами, так что бонус сам
// попадает и в серверный compute(), и в recompute() клиента.
const _GEM_TIERS_COMMON = [
  { n: 1,   atk: 5 },
  { n: 10,  atk: 5,  def: 5 },
  { n: 20,  atk: 5,  def: 5 },
  { n: 50,  atk: 10 },
  { n: 100, atk: 10, def: 10 },
  { n: 300, atk: 30, def: 30, hp: 3000 },
  { n: 500, atk: 50, def: 50, atkSpeedPct: 0.20 },
];
const _GEM_TIERS_RARE = [
  { n: 1,   atk: 10 },
  { n: 10,  atk: 10,  def: 10 },
  { n: 30,  atk: 20 },
  { n: 60,  atk: 20,  def: 20 },
  { n: 100, atk: 30 },
  { n: 150, atk: 30,  def: 30 },
  { n: 300, atk: 50,  def: 50,  hp: 5000 },
  { n: 500, atk: 100, def: 100, atkSpeedPct: 0.20 },
];
const GEM_CODEX = [
  { id: 'gem_jewel', tiers: _GEM_TIERS_COMMON },
  { id: 'gem_red',   tiers: _GEM_TIERS_COMMON },
  { id: 'gem_shard', tiers: _GEM_TIERS_RARE },
  { id: 'gem_stone', tiers: _GEM_TIERS_RARE },
  // Монета удачи из Мира: только атака, три порога, складываются как у
  // самоцветов — на 200 сданных +40 +70 +110 = +220. Свой потолок `max`.
  { id: 'clover_coin', max: 200, tiers: [
    { n: 30,  atk: 40 },
    { n: 80,  atk: 70 },
    { n: 200, atk: 110 },
  ] },
  // Снежинки (снеговик, событие «Мороз») — три отдельных набора, в каждый
  // сдаётся одна и та же снежинка (`item`), до SNOW_CODEX_MAX штук. Бонус не
  // лесенкой, а за каждую штуку (`per`): 1 снежинка = +1 АТК / +1 ЗАЩ / +10 HP.
  { id:'snow_atk', item:'snowflake', max:1000, per:{ atk: 1 },  tiers: [] },
  { id:'snow_def', item:'snowflake', max:1000, per:{ def: 1 },  tiers: [] },
  { id:'snow_hp',  item:'snowflake', max:1000, per:{ hp: 10 },  tiers: [] },
];
const SNOW_CODEX_MAX = 1000;
const GEM_CODEX_KEY = '_gems';
// Сверх последнего порога сдавать незачем — сервер больше не берёт.
const GEM_CODEX_MAX = 500;
const _GEM_CODEX_BY_ID = new Map(GEM_CODEX.map(g => [g.id, g]));
function gemCodexEntry(id) { return _GEM_CODEX_BY_ID.get(id) || null; }
// Потолок вида: свой `max` (монета удачи — 200) или общий GEM_CODEX_MAX.
function gemCodexMax(id) { const g = gemCodexEntry(id); return (g && g.max) || GEM_CODEX_MAX; }
// Какой предмет сдаётся в этот вид: у самоцветов — сам вид, у наборов
// снежинок — общая снежинка (`item`).
function gemCodexItem(id) { const g = gemCodexEntry(id); return g ? (g.item || g.id) : null; }
// Сколько штук этого вида уже сдано (из колонки codex).
function gemCodexCount(codex, id) {
  const g = codex && codex[GEM_CODEX_KEY];
  return Math.max(0, Math.min(gemCodexMax(id), Math.floor(Number(g && g[id]) || 0)));
}
// Бонус одного вида при `count` сданных — сумма всех пройденных порогов.
function gemCodexBonusFor(id, count) {
  const out = { atk: 0, def: 0, hp: 0, atkSpeedPct: 0 };
  const g = gemCodexEntry(id);
  if (!g) return out;
  if (g.per) {
    out.atk = (g.per.atk || 0) * count; out.def = (g.per.def || 0) * count; out.hp = (g.per.hp || 0) * count;
    return out;
  }
  for (const t of g.tiers) {
    if (count < t.n) break;
    out.atk += t.atk || 0; out.def += t.def || 0; out.hp += t.hp || 0;
    out.atkSpeedPct += t.atkSpeedPct || 0;
  }
  out.atkSpeedPct = Math.round(out.atkSpeedPct * 1000) / 1000;
  return out;
}

// Sums every COMPLETED set's bonus. `progress` is { [setId]: boolean[] } —
// one flag per slot, true once that slot's item has been consumed into it.
// Plus CODEX_MILESTONES for the number of completed sets.
function codexTotalBonus(progress) {
  const total = { atk: 0, def: 0, hp: 0, atkSpeedPct: 0, critPowerPct: 0, completed: 0 };
  if (!progress) return total;
  Object.keys(progress).forEach(setId => {
    const set = codexSetById(setId);
    const filled = progress[setId];
    if (!set || !Array.isArray(filled) || filled.length !== set.slots.length) return;
    if (!filled.every(Boolean)) return;
    total.completed++;
    total.atk += set.bonus.atk || 0;
    total.def += set.bonus.def || 0;
    total.hp  += set.bonus.hp  || 0;
  });
  for (const m of CODEX_MILESTONES) {
    if (total.completed < m.n) break;
    total.atk += m.atk || 0;
    total.def += m.def || 0;
    total.hp  += m.hp  || 0;
    total.atkSpeedPct  += m.atkSpeedPct  || 0;
    total.critPowerPct += m.critPowerPct || 0;
  }
  // Кодекс самоцветов — каждый вид по своей лесенке (GEM_CODEX выше).
  for (const g of GEM_CODEX) {
    const b = gemCodexBonusFor(g.id, gemCodexCount(progress, g.id));
    total.atk += b.atk; total.def += b.def; total.hp += b.hp;
    total.atkSpeedPct += b.atkSpeedPct;
  }
  total.atkSpeedPct  = Math.round(total.atkSpeedPct * 1000) / 1000;
  total.critPowerPct = Math.round(total.critPowerPct * 1000) / 1000;
  // Тот же один знак, которым выше уже чистится бонус ОДНОГО набора.
  // Слагаемые дробные, и сумма трёх наборов приезжала в панель как
  // «+0.6000000000000001 АТК».
  total.atk = Math.round(total.atk * 10) / 10;
  total.def = Math.round(total.def * 10) / 10;
  return total;
}

// ── Room-level monster progression ─────────────────────────────────────────────
// Each corridor (server/game/dungeon.js) chains roomsInArm(armIdx) rooms of
// increasing "local room level" 1..roomsInArm(armIdx) (room 1 = weakest, the
// last = that arm's boss room / strongest) — this resets every arm. The
// global display level (1-78, see armIndexForLevel above) feeds this via
// armLocalLevel(). Monster HP/ATK/DEF no longer scale off local room level at
// all (see monsterStatsAtLevel above, which is a function of the GLOBAL
// level only) — only item/key/enchant-stone drop chance still compounds per
// local room level below.
function armLocalLevel(globalLvl) {
  const armIdx = armIndexForLevel(globalLvl);
  return Math.max(1, globalLvl || 1) - ARM_OFFSETS[armIdx - 1];
}

const ROOM_DROP_GROWTH     = 0.05; // +5% item-drop chance per room level
const ROOM_KEY_GROWTH      = 0.05; // +5% key-drop chance per room level
const ROOM_KEY_BASE = { uncommon: 0.004, rare: 0.0008 }; // room level 1 base chance (5× lower than the previous tuning)
const ROOM_ENCHANT_STONE_BASE   = 0.0001; // room level 1 base chance (Камень обычной заточки) — ×100 lower than the original
const ROOM_ENCHANT_STONE_GROWTH = 0.01; // +1% per room level

// All three take the LOCAL room level and run it through
// dropGrowthRoomLevel() first: growth stops at DROP_GROWTH_MAX_ROOM_LEVEL
// (see its comment up in the gear-drop section), so every room from the 13th
// of a floor onwards — its boss room included — rolls exactly the chance room
// 13 rolls. Capped here rather than at the call sites so the server's roll
// (server/game/loot.js) and the bestiary panel that advertises it
// (js/ui.js) cannot drift apart.
function roomDropMult(lvl) {
  return Math.pow(1 + ROOM_DROP_GROWTH, dropGrowthRoomLevel(lvl) - 1);
}
function roomKeyChance(lvl, tier) {
  const base = ROOM_KEY_BASE[tier] || 0;
  return base * Math.pow(1 + ROOM_KEY_GROWTH, dropGrowthRoomLevel(lvl) - 1);
}
function roomEnchantStoneChance(lvl) {
  return ROOM_ENCHANT_STONE_BASE * Math.pow(1 + ROOM_ENCHANT_STONE_GROWTH, dropGrowthRoomLevel(lvl) - 1);
}

// ── Event boss (summoned from the admin panel) ──────────────────────────────
// Not part of any room chain: spawned on demand into its own sealed arena
// (server/game/dungeon.js), reachable only through the event teleport pad
// that appears in the hub while the event runs. Gone for good once killed
// (the per-arm bosses in ENEMY_DEF respawn on a timer — this one only ever
// comes back when
// an admin summons it again). Its loot does NOT roll per-killer like ordinary
// monsters: the whole table below lands on the ground at once for everyone,
// first come first served (see rollEventBossDrops / the worldDrops system in
// server/game/Room.js).
const EVENT_BOSS_DROP_LIFE_MS = 3 * 60 * 1000; // how long loot stays on the ground

const EVENT_BOSS = {
  eid: 'demon_event_boss',
  name: 'Владыка Демонов',
  color: '#ff2020',
  // Bosses render at size*4.5 while regular monsters render at size*6.75
  // (js/pixi-world.js) — which is why the existing demon_boss (size 32) looks
  // no bigger than a demon warrior (size 22). "5× a regular monster" therefore
  // means 5 * (22 * 6.75) / 4.5 ≈ 165, not simply 5 * 22.
  size: 165,
  // 5x the original 1,000,000 — same request for the world boss and the
  // Кровавая Башня boss (server/game/Room.js's spawnRaceBoss reuses this HP
  // directly). GUILD_WAR_TOWER_HP below is deliberately pinned to this same
  // value ("здоровье как у мирового босса") and scales with it too.
  hp: 5000000, atk: 20, def: 1, spd: 50,
  xp: 120, gold: 120,
  isBoss: true, eType: 'boss',
  // Exempts this one boss from three rules tuned for ordinary room-bound
  // monsters: the safe-zone target skip, the 420px leash, and the de-aggro
  // teleport-home. The arena is 40 tiles across, so without the last two it
  // would reset its 100k HP to full the moment players kited it any distance.
  ignoresSafeZone: true,
};

const _EVENT_BOSS_ARMOR_SLOTS = ['helmet', 'body', 'gloves', 'boots', 'ring', 'belt'];

// Builds the full ground-loot list for one kill. Every entry becomes its own
// separate pile on the floor (hence qty 1 on the stackables) so 10 keys are
// ten things to walk over, not one stack of ten.
function rollEventBossDrops(rand) {
  const rnd = rand || Math.random;
  const out = [];
  const pick = arr => arr[Math.floor(rnd() * arr.length)];
  const add = (base, n) => {
    if (!base) return;
    for (let i = 0; i < n; i++) {
      const it = { ...base };
      if (isStackableItem(base)) it.qty = 1;
      else if (ENHANCEABLE_SLOTS.has(base.slot)) it.enhance = 0;
      out.push(it);
    }
  };
  const mat = id => CRAFT_MATS.find(m => m.id === id);

  add(mat('key_uncommon'), 10);                                    // 10 необычных ключей
  ITEM_DEF.filter(i => i.slot === 'buff_potion').forEach(bp => add(bp, 5)); // 6 видов × 5 = 30 зелий
  add(pick(ITEM_DEF.filter(i => i.rarity === 'uncommon' && _EVENT_BOSS_ARMOR_SLOTS.includes(i.slot))), 1);
  add(pick(ITEM_DEF.filter(i => i.rarity === 'uncommon' && i.slot === 'weapon')), 1);
  const commons = ITEM_DEF.filter(i => i.rarity === 'common' &&
    (i.slot === 'weapon' || _EVENT_BOSS_ARMOR_SLOTS.includes(i.slot)));
  for (let i = 0; i < 5; i++) add(pick(commons), 1);               // 5 случайных common
  add(mat('bless_stone'), 2);                                      // 2 безопасных заточек
  add(mat('norm_stone'), 5);                                       // 5 обычных заточек
  // Свиток босса — материал UNIQUE_SET_CRAFT_RECIPES (см. его собственный
  // комментарий), тем же BOSS_SCROLL_CHANCE/MIN/MAX_QTY, что и с обычных
  // боссов на локациях (_rollMobLoot, server/game/loot.js).
  if (rnd() < BOSS_SCROLL_CHANCE) {
    const qty = BOSS_SCROLL_MIN_QTY + Math.floor(rnd() * (BOSS_SCROLL_MAX_QTY - BOSS_SCROLL_MIN_QTY + 1));
    add(mat('boss_scroll'), qty);
  }
  return out;
}

// Московское время — UTC+3 без перехода на летнее время; по нему заданы
// расписания всех событий (nextEventStartAt ниже).
const MSK_OFFSET_H = 3;

// Smallest GRAM withdrawal the bot will take. Shared so the server's refusal
// and the client's input/validation/hint can't drift apart — they were three
// separate literals before, which is how a change like this gets half applied.
const GRAM_MIN_WITHDRAW = 1;

// ── World boss schedule ─────────────────────────────────────────────────────
// Понедельник, среда, пятница, воскресенье в 20:00 по Москве. The boss still has to be summoned — the schedule just does what an
// admin used to do by hand (see scheduleEventBoss in server/index.js), which
// means an admin summon on an off day still works exactly as before.
const WORLD_BOSS_DAYS_MSK  = [1, 3, 5, 0];
const WORLD_BOSS_HOURS_MSK = [20];

// ── Corridor race schedule ───────────────────────────────────────────────────
// Every day, registration opens at 20:30 Moscow time for RACE10_REG_MS (5
// minutes, server/index.js) and then closes for the day — there is exactly
// one start per window (see _race10Start there), so leaving registration
// open any longer than that would just accept sign-ups for a race that
// already ran.
const RACE10_DAYS_MSK  = [0, 1, 2, 3, 4, 5, 6];
const RACE10_HOURS_MSK = [20.5];

// ── Арена Хаоса: расписание ─────────────────────────────────────────────────
// Раз в день (решение владельца): регистрация 15:00–15:05 МСК, в 15:05 —
// один общий бой на 5 минут со всеми записавшимися.
const ARENA3_DAYS_MSK  = [0, 1, 2, 3, 4, 5, 6];
const ARENA3_HOURS_MSK = [15];
const ARENA3_WINDOW_MS = 5 * 60 * 1000;

// ── Арена Хаоса: каждый сам за себя ─────────────────────────────────────────
// Сменила арену 3х3 (решение владельца) на том же этаже (pvpArena).
// Внутренние имена режима остались прежними (arena3, _a3*, события arena3*).
//
// Матч: регистрация ARENA3_WINDOW_MS; когда она закрывается и записалось не
// меньше CHAOS_MIN_PLAYERS, все записавшиеся (до CHAOS_MAX_PLAYERS — по
// одному на зал лабиринта) переносятся в лабиринт, CHAOS_FREEZE_MS
// стоят, CHAOS_ROUND_MS дерутся. Убийство — +1 очко, убитый через
// CHAOS_RESPAWN_MS встаёт в другом зале и CHAOS_SPAWN_PROTECT_MS неуязвим.
const CHAOS_MIN_PLAYERS = 4;
const CHAOS_MAX_PLAYERS = 36;
const CHAOS_GATHER_MS = 30 * 1000;
const CHAOS_FREEZE_MS = 10 * 1000;
const CHAOS_ROUND_MS = 5 * 60 * 1000;
const CHAOS_RESPAWN_MS = 3000;
const CHAOS_SPAWN_PROTECT_MS = 2000;

// Бонусы на полу: каждую минуту боя (и в первую секунду) появляется
// CHAOS_BONUS_PER_WAVE штук в случайных залах, всего на карте не больше
// CHAOS_BONUS_MAX. Подбирается тем, кто подошёл на CHAOS_BONUS_PICK_R.
const CHAOS_BONUS_EVERY_MS = 60 * 1000;
const CHAOS_BONUS_PER_WAVE = 4;
const CHAOS_BONUS_MAX = 12;
const CHAOS_BONUS_PICK_R = 60;
const CHAOS_BONUSES = {
  heal:   { name: 'Исцеление', color: '#4fdc6a', icon: '✚' },                 // всё здоровье сразу
  rage:   { name: 'Ярость',    color: '#ff4b3e', icon: '⚔', ms: 20000, atkPct: 0.5 },   // +50% урона по игрокам
  shield: { name: 'Щит',       color: '#5aa8ff', icon: '⛨', ms: 20000, dmgCut: 0.5 },   // −50% входящего урона
  haste:  { name: 'Скорость',  color: '#ffd23e', icon: '➤', ms: 20000, speedPct: 0.3 }, // +30% к бегу
};
const CHAOS_BONUS_TYPES = Object.keys(CHAOS_BONUSES);

// ── равные условия ──────────────────────────────────────────────────────────
// «Все участники — 30к БМ и дерутся на равных»: на время боя снаряжение,
// улучшения, пассивки, кодекс, клан, скины, питомец и зелья не действуют.
// Каждый — свой класс на CHAOS_EQUAL_LEVEL уровне со всеми навыками на
// максимуме, а атака, защита и здоровье подогнаны так, чтобы БМ (battlePower,
// server/db/repos/stats.js) был ровно CHAOS_EQUAL_BM:
//   уровень × 50                     — 3 000
//   здоровье × 0.5                   — CHAOS_EQUAL_HP_BM (6 000 → 12 000 HP)
//   атака × 5 + защита × 3           — остальное, в пропорции класса.
// Щита ЦП на арене нет (Room._maxCpOf): он равен 10× здоровья и растянул бы
// каждое убийство на минуты — а очки здесь только за убийства.
const CHAOS_EQUAL_BM = 30000;
const CHAOS_EQUAL_LEVEL = 60;
const CHAOS_EQUAL_HP_BM = 6000;
// st — compute() «болванки» класса (repos/stats.js). Возвращает копию с
// atk/def/maxHp, дающими ровно CHAOS_EQUAL_BM.
function chaosEqualStats(st) {
  const lvlBm = CHAOS_EQUAL_LEVEL * 50;
  const adBm = CHAOS_EQUAL_BM - lvlBm - CHAOS_EQUAL_HP_BM;
  const k = adBm / Math.max(1, 5 * (st.atk || 1) + 3 * (st.def || 1));
  const atk = Math.round((st.atk || 1) * k);
  const def = Math.round((st.def || 1) * k);
  // Здоровье добирает остаток после округления — БМ выходит ровно 30 000.
  const maxHp = 2 * (CHAOS_EQUAL_BM - lvlBm - 5 * atk - 3 * def);
  return { ...st, level: CHAOS_EQUAL_LEVEL, atk, def, maxHp, hp: maxHp, cpFlat: 0, pvpAtkPct: 0, pvpDefPct: 0 };
}

// Награды: места 1-3 — сундуки (BOX_DEF выше), остальным — Liberty. Место с
// сундуком — только с хотя бы одним убийством: иначе четверо, простоявшие в
// углу, делили бы сундуки на ничьих.
const CHAOS_PLACE_CHESTS = ['chest_legend', 'chest_hero', 'chest_gladiator'];
const CHAOS_PART_NEXUM = 10;

// ── Guild War ("Война гильдий") schedule ─────────────────────────────────────
// Два раза в неделю — среда и суббота, 22:00–22:15 по Москве (0 = воскресенье,
// как у турнира ниже). Четыре вышки по углам: две левые и две правые.
// Клан, который к концу окна держит ОБЕ вышки своей стороны, становится её
// владельцем и получает Liberty каждый день (GUILD_WAR_SIDE_LIBERTY) прямо в
// казну клана — раздаёт её лидер. Обе стороны у одного клана — обе выплаты,
// 300 в день. Сторона, которую никто не собрал целиком, остаётся у прежнего
// владельца. Владение живёт между окнами, вышки в начале окна — ничьи.
const GUILD_WAR_DAYS_MSK  = [3, 6];
const GUILD_WAR_HOURS_MSK = [22];
const GUILD_WAR_WINDOW_MS = 15 * 60 * 1000;

// Здоровье ОДНОЙ из четырёх вышек. Раньше здесь был один замок со здоровьем
// мирового босса; вышек теперь четыре, и вместе они стоят столько же — по
// четверти EVENT_BOSS.hp каждая (и меняются вместе с ним).
const GUILD_WAR_TOWER_COUNT = 4;
// 20 декабря бои стали на равных (статы Арены Хаоса, ~1.5–2.3 тыс. урона в
// секунду с обычных ударов), и четверть мирового босса (1.25 млн) стала бы
// ~12 минутами на вышку в одиночку при 15-минутном окне. 200 000 — около
// 2 минут в одиночку и ~25 с впятером.
const GUILD_WAR_TOWER_HP = 200000;
// Если один клан непрерывно держит ВСЕ четыре вышки столько времени — война
// заканчивается досрочно, и обе стороны его. Потеря любой вышки сбрасывает
// отсчёт.
const GUILD_WAR_HOLD_MS = 5 * 60 * 1000;

// Стороны поля: номера вышек (Room.spawnGuildWarTowers — 0 левая верхняя,
// 1 правая верхняя, 2 левая нижняя, 3 правая нижняя) и сколько Liberty в
// сутки даёт владение стороной. Выплата — раз в московские сутки, в 00:00
// (server/game/guildwar.js, _gwPayDaily), в казну клана (clans.nexum).
const GUILD_WAR_SIDES = {
  right: { towers: [1, 3], liberty: 200 },
  left:  { towers: [0, 2], liberty: 100 },
};
const GUILD_WAR_SIDE_KEYS = ['right', 'left'];
// И опыт клану за каждую сторону — в ту же суточную выплату (repos/guildwar.js
// payDaily): клан с обеими сторонами получает вдвое.
const GUILD_WAR_SIDE_CLAN_XP = 100;
// Как часто проверять, не пора ли платить. Выплата идемпотентна (paid_day в
// guild_war_state), так что частая проверка ничего не платит дважды, а
// перезапуск сервера в полночь не теряет день.
const GUILD_WAR_INCOME_INTERVAL_MS = 60 * 60 * 1000;

// ── Tournament ("Турнир", 16-player double elimination) ─────────────────────
// Registration opens Thursday and Sunday at 12:00 and 23:00 Moscow time and stays open
// until either 16 people have signed up (the bracket starts immediately,
// without waiting for the rest of the window) or TOURNAMENT_WINDOW_MS runs
// out with too few — same reg-window shape as arena3/race10 above, just a
// longer window because 16 sign-ups is a much higher bar than 6.
// `days` are Moscow weekdays, 0 = воскресенье .. 6 = суббота (see
// nextEventStartAt's own comment) — 0 = Sunday, 4 = Thursday.
const TOURNAMENT_DAYS_MSK  = [0, 4];
const TOURNAMENT_HOURS_MSK = [12, 23];
const TOURNAMENT_WINDOW_MS = 3 * 60 * 60 * 1000;
const TOURNAMENT_SIZE = 16;
// Рейтинг турнира (server/db/repos/tournament.js): в него попадает каждый
// участник сетки; любая победа в матче (и бой, и неявка соперника) — очко,
// победа во всём турнире — ещё пять сверху.
const TOURNAMENT_POINTS_PER_WIN = 1;
const TOURNAMENT_POINTS_PER_TITLE = 5;
// Каждая победа в турнирном бою даёт столько очков опыта клану победителя
// (repos/tournament.js, в той же транзакции, что и очко рейтинга), победа в
// гранд-финале — TOURNAMENT_CLAN_XP_FINAL вместо этого.
const TOURNAMENT_CLAN_XP_PER_WIN = 30;
const TOURNAMENT_CLAN_XP_FINAL = 300;
const TOURNAMENT_MIN_LEVEL = 15;

// One fight lasts a minute. If both sides are still standing when it runs
// out, whoever dealt more damage over the minute advances — a bracket match
// cannot end in "nobody wins", since there is always a next round waiting on
// exactly one of the two.
const TOURNAMENT_FIGHT_MS = 60 * 1000;
// Grace before the clock actually starts, once a round's players have all
// landed on the ring, so the fight starts from a standstill.
const TOURNAMENT_COUNTDOWN_MS = 15 * 1000;
// How long the ring sits empty between rounds, once every match from the
// round just finished — win, loss or timeout — has been decided.
const TOURNAMENT_ROUND_GAP_MS = 30 * 1000;

// Both events warn everyone over the bot this far ahead, then again on start.
const EVENT_NOTIFY_BEFORE_MS = 30 * 60 * 1000;

// Next occurrence of a weekday+hour schedule, in UTC ms. Moscow is UTC+3
// year-round (no DST since 2014), so the offset is a constant rather than a
// timezone lookup: shift into Moscow time to read the calendar date there,
// then shift that date's midnight back to real UTC before adding the hour.
// Shared so the client's countdown and the server's timers can't disagree.
// `days` are Moscow weekdays, 0 = воскресенье .. 6 = суббота.
// Когда вернётся Босс Подземелья, убитый в `from`: в случайный момент
// СЛЕДУЮЩИХ суток по Москве. Так он появляется ровно раз в сутки, а время
// каждый день своё — не угадать заранее.
function dungeonBossNextSpawnAt(from = Date.now(), rnd = Math.random) {
  const OFF = MSK_OFFSET_H * 3600000, DAY = 86400000;
  const tomorrowMsk = (Math.floor((from + OFF) / DAY) + 1) * DAY;
  return tomorrowMsk - OFF + Math.floor(rnd() * DAY);
}

function nextEventStartAt(days, hours, from = Date.now()) {
  const OFF = MSK_OFFSET_H * 3600000;
  const msk = new Date(from + OFF);
  let best = Infinity;
  // A full week ahead plus today, so a schedule with a single weekday still
  // resolves no matter which day it is asked on.
  for (let d = 0; d <= 7; d++) {
    const midnightMsk = Date.UTC(msk.getUTCFullYear(), msk.getUTCMonth(), msk.getUTCDate() + d);
    if (!days.includes(new Date(midnightMsk).getUTCDay())) continue;
    for (const h of hours) {
      const t = midnightMsk - OFF + h * 3600000;
      if (t > from && t < best) best = t;
    }
  }
  return best === Infinity ? 0 : best;
}

// Кровавая Башня payout, built the same way as rollEventBossDrops: every entry
// is a fully-formed inventory item, so the granting code never has to know what
// any of them are.
//
// Two tiers, and the line between them is "did you reach the boss and land a
// hit on it" — corridor kills do not count (the server only tallies damage
// against the shared boss, see _race10TrackHit). Everyone who managed that
// takes a share home; the top damage-dealer takes triple the Liberty and
// double the potions. Nobody who never reached the boss is paid, so the
// corridors still have to be run.
const RACE10_LIBERTY        = 10;   // to every entrant who hit the boss at least once
const RACE10_LIBERTY_WINNER = 30;   // to the top damage-dealer instead
function race10Rewards(won) {
  const qty = won ? 2 : 1;
  return ITEM_DEF.filter(i => i.slot === 'buff_potion').map(bp => ({ ...bp, qty }));
}
function race10Liberty(won) {
  return won ? RACE10_LIBERTY_WINNER : RACE10_LIBERTY;
}

// ── Passive skills ────────────────────────────────────────────────────────────
// Second skill track next to SKILL_DEF's active Q/W/E/R (js/definitions.js):
// every class gets its OWN pair of passives (one ATK-flavored, one
// DEF-flavored, matching that class's identity) plus six universal passives
// every class can invest in regardless of which one was picked. Studied and
// leveled with books exactly like active skills (studyPassiveSkill/
// upgradePassiveSkillWithBook, js/ui.js — same SKILL_STUDY_COST/
// SKILL_UPGRADE_COST/SKILL_UPGRADE_CHANCE), dropped by monsters the same
// way (js/combat.js), just capped at a lower max level. Bonuses stack as
// flat/percent on top of recompute()'s existing
// atk/def/hp/atkSpeed/critPower/hpRegen/speed pipeline (js/player.js).
// Liberty charged to wipe every stat upgrade and hand back the skill points
// that went into them (see the resetUpgrades handler in server/index.js and
// the button in js/ui.js — both read this so the price shown is the price
// charged).
const UPGRADE_RESET_COST = 200;

// ── Skill damage multipliers ────────────────────────────────────────────────
// The factor a skill applies on top of the level/gear scaling every skill
// shares (skillDamageMult below). Per class, per slot, and per variant: `base`
// is the ordinary skill, `adv` its "вторая профессия" version. null means that
// variant deals no direct damage at all — it is a buff, a heal, a dash or a
// pure crowd-control cast.
//
// These used to live as bare numbers inline in useSkill() (js/player.js) and
// travelled to the server as a number the CLIENT computed: skillAttack carried
// `multiplier` on the wire and the server could only clamp it (x10, Room.js),
// because it had no way to know what the cast should have been worth. A
// modified client simply asked for the ceiling on every hit. With the table
// here, the server derives the figure from the player's own class, skill
// levels and equipment, and the wire carries the skill SLOT instead — which is
// a fact about what was cast, not a number to be trusted.
//
// Keep this the only place the numbers exist. The client reads it for its own
// prediction (projectile damage, floating text) through the same function the
// server uses, so the two cannot drift.
const SKILL_MAX_LEVEL = 10;
const SKILL_DMG_MULT = {
  deathknight: {
    Q: { base: null, adv: null },  // Вампиризм / Истощение — lifesteal buffs
    W: { base: 1,    adv: null },  // Смерч клинков AOE / Жадность (crit buff)
    E: { base: null, adv: null },  // Гнев мертвеца / Безумие — ATK buffs
    R: { base: 1.5,  adv: 1.5  },  // Рывок тьмы / Охота — dash, hit on arrival
  },
  ranger: {
    Q: { base: 1,    adv: 3    },  // Multi-Shot / Град стрел
    W: { base: 1,    adv: 3    },  // Combo Arrow / Остриё
    E: { base: null, adv: null },  // Jump / Баф Крит
    R: { base: null, adv: null },  // attack-speed buffs
  },
  mage: {
    Q: { base: 2,    adv: 3    },  // Ледяной шар / Молния
    W: { base: 1,    adv: 3    },  // Ледяная нова / Разряд
    E: { base: null, adv: 2    },  // Барьер (no damage) / Вспышка
    R: { base: null, adv: null },  // Teleport / Перенесение
  },
  warlock: {
    // Навыки исцеления бьют и по площади вокруг Целителя (радиусы —
    // WARLOCK_HEAL_AOE_R, js/player.js): лечение и урон одним нажатием.
    // advLvlPct — свой шаг урона за уровень у продвинутого варианта вместо
    // общего +1%: улучшение «Бабочек» даёт +2% к урону по площади.
    Q: { base: 1.5,  adv: 2, advLvlPct: 0.02 },  // Тёмное исцеление / Бабочки — AOE
    W: { base: null, adv: 3    },  // Оковы тьмы stun only / Колючие оковы also hit
    E: { base: null, adv: null },  // Тёмный щит / Жажда
    R: { base: 2,    adv: 3    },  // Тёмная молитва / Исцеление — AOE
  },
  lev: {
    Q: { base: 2,    adv: 3    },  // Пинок / Молот гнева
    W: { base: 1,    adv: 2    },  // Вихрь клинка / Вихрь
    E: { base: null, adv: null },  // Гнев мертвеца / Щит
    R: { base: 1.5,  adv: 1.5  },  // Кувырок / Рывок
  },
  runefighter: {
    Q: { base: 1,    adv: 1    },  // Сильный удар (×3 hits) / Удар в череп (×5 hits)
    W: { base: 3,    adv: 4    },  // Встряска / Сокрушение — AOE
    E: { base: null, adv: null },  // Регенерация (HoT) / Возврат (full heal) — no direct damage
    R: { base: 2,    adv: null },  // Замедление — leap, hits on arrival / Пульс — pure buff
  },
  assassin: {
    Q: { base: 3,    adv: 3    },  // Шепот смерти / Смертоносность (ignores 50% target def)
    W: { base: 2,    adv: 3    },  // Буйство / Крик — AOE
    E: { base: null, adv: null },  // Пронзание / Убийца — crit buffs, no direct damage
    R: { base: null, adv: 2    },  // Бегство — speed buff / Прыжок за спину — leap, hits on arrival
  },
};

// Level and gear scaling, shared by every damaging skill: +1% per skill level,
// then the equipment's skill-power bonus (skillPct, e.g. the unique weapons).
// Split out because healing scales identically (_skillHealMult, js/player.js).
function skillScaleMult(skillLvl, skillPct, perLvl = 0.01) {
  const L = Math.max(0, Math.min(SKILL_MAX_LEVEL, Math.floor(Number(skillLvl)) || 0));
  return (1 + L * perLvl) * (1 + Math.max(0, Number(skillPct) || 0));
}

// The authoritative multiplier for one cast. Returns 0 when the slot's active
// variant does no direct damage, so a client claiming a hit from a pure buff
// cast gets nothing rather than a default.
function skillDamageMult(cls, key, advActive, skillLvl, skillPct) {
  const row = (SKILL_DMG_MULT[cls] || {})[key];
  if (!row) return 0;
  const base = advActive ? row.adv : row.base;
  if (!base) return 0;
  return base * skillScaleMult(skillLvl, skillPct, (advActive && row.advLvlPct) || 0.01);
}

// ── длина PvP-боя ───────────────────────────────────────────────────────────
// Урон от уровня растёт быстрее здоровья: атака почти вся из экипировки
// (легендарное оружие одно даёт 65-120), а здоровье — +20 за уровень и
// немного от брони. При одном и том же уроне по формуле дуэль шла ~9 с на
// 15-40 уровне, ~5 с на 60-м и ~1.5 с на 120-м — на высоких уровнях бой
// заканчивался раньше, чем в нём можно было что-то сделать.
//
// Множитель урона в PvP гасит этот рост: 1 до PVP_DMG_LVL_REF, дальше
// (REF/уровень)^EXP — 0.50 на 60-м, 0.31 на 80-м, 0.21 на 100-м, 0.15 на
// 120-м. По модели (dev-симуляция дуэлей 7×7 при одинаковой экипировке своего
// уровня) медианная дуэль длится 8-10 с на любом уровне. Уровень — средний
// из двух бойцов, чтобы удар A по B и B по A резался одинаково.
const PVP_DMG_LVL_REF = 40;
const PVP_DMG_LVL_EXP = 1.7;
function pvpDamageMult(attackerLvl, targetLvl) {
  const a = Math.max(1, Number(attackerLvl) || 1), t = Math.max(1, Number(targetLvl) || 1);
  const lvl = (a + t) / 2;
  return lvl <= PVP_DMG_LVL_REF ? 1 : Math.pow(PVP_DMG_LVL_REF / lvl, PVP_DMG_LVL_EXP);
}

// ── стикеры ─────────────────────────────────────────────────────────────────
// Кнопка над телепортом: игрок выбирает стикер, он всплывает над его головой —
// у него и у всех, кто рядом (handlers2/world.js, 'sticker'). Стикер собран
// из арта самой игры (питомцы, зелья, сундуки, иконки навыков) и подписи;
// anim — CSS-анимация картинки (.stk-a-*, index.html). id — то, что ходит по
// сети и что сервер сверяет со списком.
const STICKER_DEF = [
  { id: 'gg',    img: '/images/props/trophy.png',          text: 'GG',       anim: 'shine' },
  { id: 'hi',    img: '/images/pet/pet_nerb/icon.png',     text: 'ПРИВЕТ!',  anim: 'sway'  },
  { id: 'heal',  img: '/images/potion/bighp.png',          text: 'ХИЛ!',     anim: 'wobble' },
  { id: 'loot',  img: '/images/props/treasure_large.png',  text: 'ЛУТ!',     anim: 'bounce' },
  { id: 'rip',   img: '/images/pet/pet_bone/icon.png',     text: 'RIP',      anim: 'drop'  },
  { id: 'crit',  img: '/images/skill/wstun_v2.png',        text: 'КРИТ!',    anim: 'shake' },
  { id: 'rage',  img: '/images/skill/adim_v2.png',         text: 'ГРРР!',    anim: 'shake' },
  { id: 'fight', img: '/images/skill/rf_stronghit.png',    text: 'В БОЙ!',   anim: 'pulse' },
  { id: 'rich',  img: '/images/material/libertybag.png',   text: 'БОГАЧ',    anim: 'bounce' },
  { id: 'boss',  img: '/images/pet/pet_ogre/icon.png',     text: 'БОСС!',    anim: 'pulse' },
  { id: 'lvlup', img: '/images/skill/rf_regen.png',        text: 'LVL UP!',  anim: 'rise'  },
  { id: 'afk',   img: '/images/props/mushroom_spotted.png', text: 'AFK',     anim: 'sleep' },
];
// Сколько живёт стикер над головой и как часто можно слать новый.
const STICKER_LIFE_MS = 3000;
const STICKER_COOLDOWN_MS = 2500;

// ── CP (Combat Points) ──────────────────────────────────────────────────────
// Второй запас «здоровья», который тратится только в PvP: удар игрока сперва
// снимает CP и лишь остаток — HP. Монстры бьют мимо CP, прямо по здоровью.
// Запас — PVP_CP_MULT от максимального здоровья. Восстанавливается сам, если
// CP_REGEN_DELAY_MS по игроку не попадал другой игрок, — CP_REGEN_PCT_PER_SEC
// от максимума в секунду; после смерти и на входе в PvP-режим — сразу полный.
const PVP_CP_MULT = 10;

// Танк и Рыцарь Смерти: пока ЦП ниже LOW_CP_HASTE_PCT от максимума, скорость
// атаки ×LOW_CP_HASTE_MULT. Множитель поверх всего остального (навыки,
// питомец). Одна функция на сервер (Room._attackRate — он решает, сколько
// ударов принять) и клиент (js/game.js — темп замаха). cp не число —
// запас ещё не тронут и полон, как в Room._gainCp.
const LOW_CP_HASTE_CLASSES = ['lev', 'deathknight'];
const LOW_CP_HASTE_PCT = 0.5;
const LOW_CP_HASTE_MULT = 2;
function lowCpHasteMult(type, cp, maxCp) {
  if (!LOW_CP_HASTE_CLASSES.includes(type)) return 1;
  const m = Number(maxCp), c = Number(cp);
  if (!(m > 0) || !Number.isFinite(c)) return 1;
  return c < m * LOW_CP_HASTE_PCT ? LOW_CP_HASTE_MULT : 1;
}
// ── Замедление обычными ударами Танка и Рыцаря Смерти ─────────────────────
// Каждый обычный удар — +10% замедления цели (монстра или игрока в PvP), до
// потолка; каждый удар заново ставит 10 секунд. Монстров замедляет сервер
// (Room._tick), игроку замедление присылается ('pvpPlayerCC' type 'slowPct').
// Рыцарь Смерти: каждый обычный удар с шансом 20% — микростан цели на 0.3 с.
const DK_MICROSTUN_CHANCE = 0.20;
const DK_MICROSTUN_SEC = 0.3;
const ATK_SLOW_CLASSES = ['lev', 'deathknight'];
const ATK_SLOW_STEP = 0.10;
const ATK_SLOW_MAX = 0.50;
const ATK_SLOW_SEC = 10;
// Новое значение замедления цели после ещё одного удара.
function atkSlowStack(prevPct, prevUntil, now = Date.now()) {
  const live = (prevUntil || 0) > now ? (prevPct || 0) : 0;
  return Math.min(ATK_SLOW_MAX, Math.round((live + ATK_SLOW_STEP) * 100) / 100);
}
const CP_REGEN_DELAY_MS = 10000;
const CP_REGEN_PCT_PER_SEC = 0.05;

// ── перезарядки навыков, которые знает сервер ───────────────────────────────
// Настоящие перезарядки жили только в SKILL_DEF/ADV_SKILL_DEF (js/
// definitions.js, клиент), а сервер держал один общий порог 400 мс на урон
// и 2 с на лечение. Модифицированный клиент кидал сильнейший навык каждые
// 0.4 с и «Возврат» (полное лечение рунного бойца) каждые 2 — бессмертие.
//
// [базовый, продвинутый] в секундах, по слоту. Обязан совпадать с cd в
// SKILL_DEF/ADV_SKILL_DEF — это проверяет dev/skillcd-check.js.
const SKILL_CD_SEC = {
  lev:         { Q: [18, 18], W: [12, 12], E: [20, 20], R: [15, 15] },
  deathknight: { Q: [28, 28], W: [12, 12], E: [20, 20], R: [15, 15] },
  ranger:      { Q: [6, 6],   W: [10, 10], E: [8, 8],   R: [20, 20] },
  mage:        { Q: [5, 5],   W: [10, 10], E: [18, 18], R: [12, 12] },
  warlock:     { Q: [8, 16],  W: [15, 15], E: [18, 18], R: [25, 25] },  // Q прод. «Бабочки» — 16 с
  runefighter: { Q: [20, 20], W: [16, 6],  E: [20, 30], R: [10, 60] },
  assassin:    { Q: [20, 20], W: [8, 8],   E: [30, 30], R: [20, 20] },
};
// Базовые навыки, у которых перезарядка сокращается на секунду за уровень
// (useSkill, js/player.js — ветки с _cooldownKeyFor): до этого минимума.
const SKILL_CD_LEVEL_FLOOR_SEC = {
  runefighter: { Q: 10, W: 6 },
  assassin:    { Q: 10, E: 20, R: 10 },
};
// Самое большое сокращение перезарядки, какое бывает («Ясный разум» 10/10).
const SKILL_CDR_MAX = 0.20;
// Запас на задержку сети и дрожание таймеров: сервер пускает каст чуть
// раньше, чем кончится перезарядка на клиенте, чтобы честный игрок никогда
// не упёрся в отказ.
const SKILL_CD_SERVER_SLACK = 0.9;

// Через сколько миллисекунд после каста этого слота сервер примет следующий.
// Не точная перезарядка игрока, а нижняя граница для любого честного клиента.
// Продвинутые навыки, у которых перезарядка падает с уровнем: −1 с за каждое
// улучшение (уровень 1 — полная перезарядка), не ниже порога.
const SKILL_CD_ADV_LEVEL_FLOOR_SEC = {};
// Продвинутые навыки с неизменной перезарядкой: ни уровень, ни «Ясный разум»
// её не сокращают.
const SKILL_CD_FIXED_ADV_SEC = {
  warlock: { Q: 16 },  // «Бабочки» — никогда не меньше 16 с
};
// Улучшения навыков (первой и второй профессии) время НЕ меняют: ни
// длительность бафов/станов/замедлений, ни перезарядку. Они дают урон,
// лечение и прочее, а всё, что в секундах, всегда как на 1 уровне.
// Изученный навык — 1, неизученный — 0 (его и так нельзя применить).
function skillTimeLevel(skillLvl) {
  return Math.max(0, Math.min(1, Math.floor(Number(skillLvl)) || 0));
}
function skillCooldownFloorMs(cls, key, advActive, skillLvl) {
  skillLvl = skillTimeLevel(skillLvl);
  const row = (SKILL_CD_SEC[cls] || {})[key];
  if (!row) return 0;
  const fixed = advActive && (SKILL_CD_FIXED_ADV_SEC[cls] || {})[key];
  if (fixed) return Math.floor(fixed * 1000 * SKILL_CD_SERVER_SLACK);
  let cd = row[advActive ? 1 : 0];
  const floor = !advActive && (SKILL_CD_LEVEL_FLOOR_SEC[cls] || {})[key];
  if (floor) cd = Math.max(floor, cd - Math.max(0, Math.floor(Number(skillLvl)) || 0));
  const advFloor = advActive && (SKILL_CD_ADV_LEVEL_FLOOR_SEC[cls] || {})[key];
  if (advFloor) cd = Math.max(advFloor, cd - Math.max(0, (Math.floor(Number(skillLvl)) || 1) - 1));
  return Math.floor(cd * 1000 * (1 - SKILL_CDR_MAX) * SKILL_CD_SERVER_SLACK);
}

// Сколько раз ОДИН каст может попасть по одной цели: серии ударов рунного
// бойца и три стрелы егеря. Всё остальное — один раз.
function skillMaxHitsPerTarget(cls, key, advActive) {
  if (cls === 'runefighter' && key === 'Q') return advActive ? 5 : 3;
  if (cls === 'ranger' && !advActive && (key === 'Q' || key === 'W')) return 3;
  return 1;
}

// ── игнор защиты одним ударом ───────────────────────────────────────────────
// «Смертоносность» (продвинутый Q ассасина) режет 50% защиты цели ТОЛЬКО для
// своего собственного попадания — в отличие от «Охоты» (adv DK R), которая
// вешает на моба тянущийся дебафф (enemy.defDownTimer), снижающий защиту для
// ЛЮБОГО следующего удара от кого угодно. Здесь дебаффу неоткуда взяться:
// эффект — свойство самого навыка, а не цели, так что своя маленькая таблица
// вместо ещё одного args-параметра на attackEnemy/pvpSkillAttack.
// «Разряд» (продвинутый W мага): каждый, в кого попал, теряет 20% защиты на
// несколько секунд — монстр (enemy.defDownTimer, тот же механизм, что у
// «Охоты» Рыцаря Смерти) и игрок в PvP (p._defDownUntil, Room._defOf).
const SKILL_DEF_DOWN = {
  mage:     { W: { adv: { pct: 0.20, sec: 5 } } },   // «Разряд»
  assassin: { W: { adv: { pct: 0.20, sec: 5 } } },   // «Крик»
};
function skillDefDownOf(cls, key, advActive) {
  const row = (SKILL_DEF_DOWN[cls] || {})[key];
  return (row && (advActive ? row.adv : row.base)) || null;
}
const SKILL_DEF_IGNORE = {
  assassin: { Q: { adv: 0.5 } },
};
function skillDefIgnoreOf(cls, key, advActive) {
  const row = (SKILL_DEF_IGNORE[cls] || {})[key];
  if (!row) return 0;
  return (advActive ? row.adv : row.base) || 0;
}

// ── навыки, ускоряющие БЕГ ──────────────────────────────────────────────────
// «Бегство» (базовый R ассасина) — первый в игре навык, бафающий скорость
// передвижения, а не атаки. Он не открывает окно на сервере вообще: движение
// проверяет только общий потолок правдоподобной скорости (_MOVE_SPEED_MAX,
// server/game/Room.js), собранный из класса, пассивок и предметов — mult
// здесь прибавляет туда третье слагаемое тем же способом, каким крылья уже
// прибавляют своё (_MOVE_SPEED_ITEM_MAX). Сам множитель клиент применяет
// локально в recompute() (js/player.js), ровно как древние клиентские таймеры
// вроде dodgeTimer — серверу нечего проверять по навыку, которого сам не
// считает, только не пускать бег выше своего же потолка.
const SKILL_SPEED_MAX_PCT = 1.0; // «Бегство»: ×2 скорости — потолок для _MOVE_SPEED_MAX

// The stat-upgrade slots (UPGRADE_DEF, js/definitions.js) and what the next
// point in one costs. Shared so the server can charge it: upgradeStats used to
// deduct the gold and raise the level client-side and let the save carry both.
const UPGRADE_KEYS = ['atk', 'def', 'hp', 'atkSpeed', 'critChance', 'critPower', 'hpRegen', 'cp', 'xp', 'drop'];
// Сколько даёт одно очко в каждом слоте. Одна таблица на клиент и сервер:
// панель печатает из неё подписи, а бой и награда считают по ней же, —
// раньше множители были вписаны числами в три разных файла.
const UPGRADE_STEP = {
  atk: 3, def: 3, hp: 30,
  atkSpeed: 0.01,          // удара в секунду
  critChance: 0.003,       // доля: +0.3%
  critPower: 0.003,        // доля: +0.3%
  hpRegen: 1,              // HP в секунду
  cp: 200,                 // к запасу CP
  xp: 0.001,               // доля: +0.1% к опыту
  drop: 0.001,             // доля: +0.1% к шансу выпадения
};
// Максимальный уровень улучшения. Нет в списке — без потолка. Эффект выше
// потолка не считается (upgLvlCapped) — у тех, кто прокачал больше до
// появления лимита, работает ровно максимум.
const UPGRADE_MAX = { atkSpeed: 120, critPower: 100, critChance: 100 };
function upgLvlCapped(key, lvl) {
  const n = Math.max(0, Number(lvl) || 0);
  const cap = UPGRADE_MAX[key];
  return cap ? Math.min(n, cap) : n;
}
function upgradeCost(level) { return 300 * (Math.max(0, Math.floor(Number(level)) || 0) + 1); }

// ── Quest progress ──────────────────────────────────────────────────────────
// Whether a quest's requirement is met, from the counters alone. It lived only
// in js/quests.js, which is why claimQuest could check WHICH quest was being
// claimed but never whether it had been done — the server had no way to ask.
// Both sides read this now: the client to light up the claim button, the
// server to decide whether to pay.
//
// `kills` is the same flat map both sides keep (savedData.questKills): enemy
// names for the kill types, and a handful of underscore-prefixed keys for the
// others.
// ── quests are bound to SPECIES, not to a display name ──────────────────────
// Every kill quest lists its targets as names — `enemies: ['Крыса страж']` —
// and the kill counter is stored under that same string. That works in exactly
// one language.
//
// js/i18n.js's applyLocale rewrites `q.enemies` to the localised names when the
// language is not Russian. The counters keep their Russian keys, because the
// server writes them from its own untranslated table. So in English the panel
// asks for `questKills['Rat Guard']`, gets undefined, shows 0/10 forever and
// never offers the claim button — the whole quest chain is frozen for anyone
// not playing in Russian. "На русском работают, на других нет."
//
// `eids` is the technical binding: an enemy's `eid` is an identifier, not text,
// and no translation touches it. Computed here, once, from the pristine table
// — before i18n can mutate a single name.
const _EID_BY_ENEMY_NAME = new Map(ENEMY_DEF.map(e => [e.name, e.eid]));
for (const _q of QUEST_DEF) {
  if (!Array.isArray(_q.enemies)) continue;
  // The Russian names are kept under their own key as well: accounts that are
  // mid-quest right now have counters filed under them, and dropping those
  // would reset everyone's progress to zero on deploy.
  _q.legacyNames = [..._q.enemies];
  _q.eids = _q.enemies.map(n => _EID_BY_ENEMY_NAME.get(n) || n);
}

// How many kills of one quest target this player has. Reads the species id AND
// the old name key, because a quest in flight when this shipped has its count
// under the name. The two keys never both receive new writes, so adding them
// cannot double-count.
function questKillsFor(q, kills, i) {
  const k = kills || {};
  const num = key => Math.max(0, Math.floor(Number(k[key])) || 0);
  const byEid = (q.eids && q.eids[i]) ? num(q.eids[i]) : 0;
  const byName = (q.legacyNames && q.legacyNames[i]) ? num(q.legacyNames[i]) : 0;
  return byEid + byName;
}

function questComplete(q, kills, lvl) {
  const k = kills || {};
  const n = key => Math.max(0, Math.floor(Number(k[key])) || 0);
  switch (q && q.type) {
    case 'kill':
      return (q.eids || q.enemies || [])
        .reduce((s, _x, i) => s + questKillsFor(q, k, i), 0) >= q.count;
    case 'kill_multi':
      return (q.eids || q.enemies || [])
        .every((_x, i) => questKillsFor(q, k, i) >= q.count);
    case 'level':         return (Math.max(1, Math.floor(Number(lvl)) || 1)) >= q.level;
    case 'buy_potion':    return n('_potion') >= q.count;
    case 'craft':         return n('_craft') >= 1;
    case 'dungeon_clear': return n('_dungeon_' + q.floor) >= q.count;
    case 'join_guild':    return n('_guild') >= 1;
    case 'goto_floor':    return n('_floor_' + q.targetFloor) >= 1;
    // Заточка: credited only while the quest is the current one (see
    // _questOnEnhance, server/handlers/craft.js), and keyed by the threshold so
    // each of the three enhance quests has to be earned on its own — reaching
    // +5 during the +2 quest does not hand the later ones over.
    case 'enhance':       return n('_enhance_' + q.enhance) >= 1;
    case 'enter_zone':    return n('_zone_' + q.zone) >= 1;
    default:              return false;
  }
}

// ── Merchant (HP potions) ───────────────────────────────────────────────────
// The only shop that charges gold rather than a real-money currency. It lived
// in js/definitions.js where only the client could see it, which is why buying
// a potion was a client-side deduction the save then reported. The server
// charges it now (buyPotion, server/index.js), so both sides read one copy.
const MERCHANT_SHOP = [
  { itemId:'pt1', price:5  },
  { itemId:'pt2', price:500 },
];
const POTION_CAP = 999;          // per kind, in potionBag

// ── Банка ЦП ────────────────────────────────────────────────────────────────
// Восстанавливает CP_POTION.pct (10%) запаса ЦП. Лежит в той же сумке зелий
// (player_progress.potion_bag), что и банки здоровья, под своим ключом, и
// перезарядка у неё та же, что у банок здоровья (4 с, js/player.js). Не в
// ITEM_DEF: тот список читается как «банки здоровья» (slot 'use') и как
// каталог инвентаря, а эта банка ни то, ни другое. Свой потолок — бонус
// у торговца можно купить больше общего POTION_CAP.
// price — в Liberty за штуку, у торговца (consumables.buyCpPotions).
const CP_POTION = { id: 'cp1', name: 'Банка ЦП', img: '/images/potion/cp.png', pct: 0.10, price: 1 };
const CP_POTION_CAP = 99999;

// ── Бонус сезонного билета ──────────────────────────────────────────────────
// Один раз на аккаунт за сезон, владельцу билета — по кнопке «Билет» →
// «Забрать» (server/db/repos/shop.js, claimSeasonBonus). Отметка «выдано» —
// строка kv `season_bonus:<сезон>:<игрок>`.
const SEASON_TICKET_BONUS = { shards: 1000, nexum: 300, buffPotions: 5, cpPotions: 1000 };
// Награда за технические работы — кнопка «Награда» на экране, «Забрать» —
// один раз на аккаунт (claimTechBonus, server/db/repos/shop.js). По
// buffPotions банок каждого вида бафа, snowflakes снежинок и mats { id: шт. }.
// id — метка этой
// раздачи в kv (`tech_bonus:<id>:<игрок>`): новая раздача — новый id, и кнопка
// появится у всех снова. null — кнопки нет.
const TECH_BONUS = { id: '2026-12-20', buffPotions: 0, snowflakes: 0, mats: { talent_point: 1, star_shard: 40 } };
const CLAN_CREATE_COST = 100;    // gold, charged server-side by clanCreate

// ── Награда новичка (newbie buff) ───────────────────────────────────────────
// Активируется САМА, без банки и без нажатия «Выпить», в момент получения
// Набора новичка (claimStarterBonus, server/db/repos/shop.js) — пишется в
// player_progress.buffs под своим ключом ('newbie'), тем же способом, что и
// баф-зелья, только на неделю и без предмета, который держит слот инвентаря.
//
// Множители читает recompute() (js/player.js) и её серверный двойник
// (server/db/repos/stats.js) — оба обязаны применять их в ОДНОМ и том же
// месте буфф-блока, что и остальные баф-зелья (см. правило "step-for-step
// identical" в шапке stats.js), иначе клиент и сервер разойдутся в цифре
// атаки/защиты. xpMult читает killReward (server/handlers2/world.js), там же,
// где banka «Зелье опыта» (buffType 'exp') даёт свои x2 — этот множитель
// накопительный, отдельный от неё.
const NEWBIE_BUFF = {
  type: 'newbie',
  dur: 7 * 24 * 3600, // 7 дней, в секундах — тот же формат, что и buffDur у банок
  xpMult: 5,
  atkMult: 2,
  defMult: 2,
};

// Только для аккаунтов, ЗАРЕГИСТРИРОВАННЫХ не раньше этой даты (players.
// created_at, claimStarterBonus, server/db/repos/shop.js): иначе выкладка среди дня раздала бы бафф каждому, кто
// просто ещё не нажимал «Бонус», а не только новичкам, ради которых он
// придуман. Набор новичка при этом получают ВСЕ как и раньше — не хватает
// только буста, если аккаунт старше этой даты.
const NEWBIE_BUFF_LAUNCH_AT = '2026-09-18T07:25:00Z';

// ── Набор новичка (starter bonus) ──────────────────────────────────────────
// The free one-per-account kit behind the HUD's "Бонус" button, directly
// below "+Pack" (drawStarterBonusButton, js/ui.js). Costs nothing and is
// claimed exactly once — savedData.starterBonus is the flag, set by the
// starterBonusClaim handler's own conditional write (server/handlers/gram.js)
// and stripped from every client save (_sanitizeSavedStats) so a crafted blob
// cannot clear it and claim the kit twice.
//
// The contents live here, not in the handler, because the panel that lists
// them (openStarterBonusPanel, js/ui.js) has to promise exactly what the
// grant delivers — the same reason the GRAM packages are a shared table.
const STARTER_BONUS = {
  // Every common armor slot (_SHOP_ARMOR_SETS.common, server/shop.js) plus the
  // common weapon of the claimer's OWN class (_SHOP_CLASS_WEAPONS).
  gearRarity: 'common',
  // ...по 2 банки каждого баф-зелья (_VIP_BP — 6 kinds).
  buffPotions: 2,
  // ...и 300 малых зелий здоровья, into potionBag rather than the inventory
  // (that is where pt1/pt2 live — see buyPotion, server/handlers/items.js).
  hpPotionId: 'pt1',
  hpPotions: 300,
  // ...и «Награда новичка» — свой бафф, не банка: claimStarterBonus (server/
  // db/repos/shop.js) пишет его в player_progress.buffs НАПРЯМУЮ, тем же
  // способом, что useBuffPotion пишет банку, только на 7 дней сразу и без
  // предмета в инвентаре, который для этого пришлось бы выпить.
  buff: NEWBIE_BUFF,
};

// ── Письмо (mail bonus) ────────────────────────────────────────────────────
// Второй бесплатный набор, за кнопкой «Письмо» в колонке HUD под «Класс»
// (drawMailBonusButton, js/ui.js). От «Набора новичка» он отличается одним:
// наград ДВЕ, и какая из них твоя, решает не выбор игрока, а сезонный билет.
//
//   без билета  free   — то, что получают все;
//   с билетом   ticket — то же, но щедрее, и с сундуками.
//
// Взаимоисключающие: владелец билета не может забрать `free`, а тот, у кого
// билета нет, не может забрать `ticket`. Проверяет это СЕРВЕР, по своей копии
// player_vip.season_ticket (claimMailBonus, server/db/repos/shop.js) — клиент
// рисует ту же развилку только для того, чтобы игрок видел, что ему положено.
//
// Забрать можно один раз на аккаунт: флаг player_progress.mail_bonus2_claimed,
// ставится тем же условным UPDATE, что и у набора новичка, и вычищается из
// каждого клиентского сохранения (_sanitizeSavedStats, server/anticheat.js).
// Отсюда следствие, которое стоит знать заранее: кто забрал `free` без билета,
// а билет купил после — второй раз кнопку не увидит. Один аккаунт, одна
// награда.
//
// Своя колонка, а не переиспользование mail_bonus_claimed (миграция 019, тот
// же приём, что и у неё самой против starter_bonus_claimed): это новый набор
// наград текущего письма, и аккаунт, забравший старое письмо, старым письмом
// сыт не считается — заново видит кнопку и может забрать новое.
//
// Действует, пока идёт 3-й сезон: claimMailBonus (server/db/repos/shop.js)
// проверяет seasonActive() тем же способом, что и остальные сезонные
// награды, и после SEASON_END_AT кнопка выдаёт отказ, даже если флаг ещё
// не поднят.
//
// Состав лежит здесь, а не в обработчике, по той же причине, что и у набора
// новичка: панель, которая его перечисляет (openMailBonusPanel, js/ui.js),
// обязана обещать ровно то, что выдаёт сервер.
const MAIL_BONUS = {
  // По СТОЛЬКО каждого баф-зелья — их шесть видов (_VIP_BP, server/shop.js),
  // то есть «пять банок бафов всех видов» это 5 × 6. Та же мера, что и
  // STARTER_BONUS.buffPotions.
  free:   { buffPotions: 5 },
  ticket: { buffPotions: 20, wing: 'wing_c', boxes: { box_uncommon: 3, box_rare: 3 } },
};

// ── Дружба (второй запуск) ──────────────────────────────────────────────────
// Событие на 40 дней: награды за приглашённых друзей, дошедших до
// FRIEND_EVENT_LEVEL. Считаются ТОЛЬКО аккаунты, созданные по ссылке игрока
// после FRIEND_EVENT_START_AT — у всех счётчик стартует с нуля, друзья,
// приглашённые раньше, не засчитываются.
//
// Начало — 9 ноября 2026, 00:00 по Москве (21:00 UTC 8-го).
//
// Забранные тиры лежат в player_friendship_claims (миграция 022) под номером
// FRIEND_EVENT_TIER_BASE + count: старые записи первой «Дружбы» (1, 5, 10…)
// с ними не пересекаются, и новой миграции не нужно.
//
// pet — питомец на выбор указанной редкости; classGear — предметы этих слотов
// на класс персонажа (на момент получения) редкости classGearRarity.
const FRIEND_EVENT_START_AT = Date.UTC(2026, 10, 8, 21, 0, 0);
const FRIEND_EVENT_DAYS = 40;
const FRIEND_EVENT_END_AT = FRIEND_EVENT_START_AT + FRIEND_EVENT_DAYS * 86400000;
const FRIEND_EVENT_LEVEL = 30;
const FRIEND_EVENT_TIER_BASE = 2000;
const FRIEND_EVENT_TIERS = [
  { count: 1,   nexum: 100 },
  { count: 5,   nexum: 1000 },
  { count: 10,  nexum: 1000,  items: ['wing_u'] },
  { count: 30,  nexum: 2000,  items: ['wing_r'] },
  { count: 50,  nexum: 5000,  items: ['wing_r'], pet: 'rare' },
  { count: 100, nexum: 10000, gram: 10, items: ['wing_e'], pet: 'epic' },
  { count: 300, gram: 30, items: ['wing_l'], pet: 'epic', classGear: ['artifact', 'cloak'], classGearRarity: 'rare' },
];
function friendEventOn(now = Date.now()) { return now >= FRIEND_EVENT_START_AT && now < FRIEND_EVENT_END_AT; }
function friendEventTier(count) { return FRIEND_EVENT_TIERS.find(t => t.count === Number(count)) || null; }
// Питомцы редкости — из каталога, а не списком: новый питомец сам попадёт в выбор.
function friendEventPets(rarity) {
  return ITEM_DEF.filter(d => d.slot === 'pet' && d.rarity === rarity).map(d => d.id);
}

// ── Комбо дня ───────────────────────────────────────────────────────────────
// Под «Дружбой»: угадать три питомца в правильном порядке. Комбинация своя на
// каждые сутки (по дате базы, та же CURRENT_DATE, что у дневных попыток),
// одинаковая для всех и считается на сервере от секрета — клиент её не знает.
// После каждой попытки сервер говорит про каждую позицию: угадан на месте
// ('hit'), есть в комбо, но не здесь ('near'), нет в комбо ('miss').
// Награда раз в сутки: каждое баф-зелье по buffPotions и nexum Liberty.
const DAILY_COMBO = { len: 3, attempts: 5, buffPotions: 1, nexum: 10 };
function dailyComboPets() {
  return ITEM_DEF.filter(d => d.slot === 'pet').map(d => d.id);
}

// ── Cost of learning and upgrading ──────────────────────────────────────────
// Books to unlock a locked (level 0) skill or passive, books per upgrade
// attempt once studied, and the chance an attempt succeeds. These lived in
// js/ui.js, where only the client could see them — which is precisely why
// studying and upgrading had to be client-side decisions that the server could
// only rubber-stamp through the save blob. They are shared now so the server
// can charge and roll them itself (learnPassive/upgradePassive/learnSkill/
// upgradeSkill/learnAdvSkill, server/index.js).
const SKILL_STUDY_COST     = 1;
const SKILL_UPGRADE_COST   = 2;
const SKILL_UPGRADE_CHANCE = 0.30;
const ADV_SKILL_STUDY_COST = 5;
// Продвинутый навык (вторая профессия) качается сам, 1-10, как обычный:
// изучение даёт 1 уровень, каждое улучшение — книга продвинутого навыка и
// бросок шанса. Сила, длительность и лечение продвинутого варианта считаются
// от ЕГО уровня (slotSkillLevel), а не от уровня обычного навыка в слоте.
const ADV_SKILL_UPGRADE_COST = 2;   // как у обычных: 2 книги, шанс 30%
const ADV_SKILL_UPGRADE_CHANCE = 0.30;
function slotSkillLevel(sk, key) {
  sk = sk || {};
  const adv = !!((sk.advSkillLearned || {})[key] && (sk.advSkillActive || {})[key]);
  if (adv) return Math.max(1, Math.floor(Number((sk.advSkillLevels || {})[key])) || 1);
  return Math.max(0, Math.floor(Number((sk.skillLevels || {})[key])) || 0);
}

// Every class+slot and every passive has its OWN book (CRAFT_MATS below) — a
// generic book would not say which of the abilities it is for.
function skillBookId(cls, key)  { return `book_${cls}_${key}`; }
function advSkillBookId(cls, key) { return `book_adv_${cls}_${key}`; }
function passiveBookId(id)      { return `book_pas_${id}`; }

// The fifth skill slot's own identity — never Q/W/E/R, so it can never be
// confused with (or overwrite) one of the player's real four. Shared so the
// client's cooldown/HUD-button key and the server's combat-slot check are
// the same literal. It never comes from a player choice: it is whatever
// bonusSkill a legendary WEAPON rune currently carries (see
// RUNE_REROLL_BONUS_SKILL_CHANCE above and repos/runes.js's _rollBonusSkill/
// upgradeBonusSkill) — socketed and equipped, or it is empty.
const FOREIGN_SKILL_KEY = 'X';

const PASSIVE_MAX_LEVEL = 10;

const PASSIVE_CLASS_DEF = {
  lev: [
    { id:'tankatk', name:'Мощь берсерка',  img:'/images/passive/tankatk.png', stat:'atkPct', perLevel:0.03, desc:'+3% атаки за уровень' },
    { id:'deftank', name:'Несокрушимость', img:'/images/passive/deftank.png', stat:'defPct', perLevel:0.03, desc:'+3% защиты за уровень' },
  ],
  deathknight: [
    { id:'dkatk', name:'Кровавый пакт',  img:'/images/passive/dkatk.png', stat:'atkPct', perLevel:0.03, desc:'+3% атаки за уровень' },
    { id:'dkdef', name:'Тёмный панцирь', img:'/images/passive/dkdef.png', stat:'defPct', perLevel:0.03, desc:'+3% защиты за уровень' },
  ],
  ranger: [
    { id:'bowatk', name:'Меткий глаз',     img:'/images/passive/bowatk.png', stat:'atkPct', perLevel:0.03, desc:'+3% атаки за уровень' },
    { id:'bowdef', name:'Чутьё следопыта', img:'/images/passive/bowdef.png', stat:'defPct', perLevel:0.03, desc:'+3% защиты за уровень' },
  ],
  mage: [
    { id:'mageatk', name:'Поток маны',  img:'/images/passive/mageatk.png', stat:'atkPct', perLevel:0.03, desc:'+3% атаки за уровень' },
    { id:'magedef', name:'Ледяной щит', img:'/images/passive/magedef.png', stat:'defPct', perLevel:0.03, desc:'+3% защиты за уровень' },
  ],
  warlock: [
    { id:'healatk', name:'Тёмная жажда', img:'/images/passive/healatk.png', stat:'atkPct', perLevel:0.03, desc:'+3% атаки за уровень' },
    { id:'healdef', name:'Оберег тьмы',  img:'/images/passive/healdef.png', stat:'defPct', perLevel:0.03, desc:'+3% защиты за уровень' },
  ],
  // Рунный боец и Ассасин пришли без своей пары — и в PvP недосчитывались до
  // +30% атаки и +30% защиты против любого из пяти старых классов при тех же
  // книгах и шмоте. Та же пара, те же проценты, что у всех.
  runefighter: [
    { id:'rfatk', name:'Рунная ярость', img:'/images/passive/rfatk_v2.png', stat:'atkPct', perLevel:0.03, desc:'+3% атаки за уровень' },
    { id:'rfdef', name:'Рунная кожа',   img:'/images/passive/rfdef_v2.png', stat:'defPct', perLevel:0.03, desc:'+3% защиты за уровень' },
  ],
  assassin: [
    { id:'asatk', name:'Клинок в тени', img:'/images/passive/asatk_v2.png', stat:'atkPct', perLevel:0.03, desc:'+3% атаки за уровень' },
    { id:'asdef', name:'Уклончивость',  img:'/images/passive/asdef_v2.png', stat:'defPct', perLevel:0.03, desc:'+3% защиты за уровень' },
  ],
};

// Available to every class regardless of which one was picked — a second,
// universal passive track next to the class-exclusive pair above.
const PASSIVE_COMMON_DEF = [
  { id:'allatkspeed', name:'Стремительность', img:'/images/passive/allatkspeed.png', stat:'atkSpeedPct',  perLevel:0.02, desc:'+2% скорости атаки за уровень' },
  { id:'allhp',       name:'Живучесть',       img:'/images/passive/allhp.png',       stat:'hpPct',        perLevel:0.03, desc:'+3% макс. здоровья за уровень' },
  { id:'allcritdmg',  name:'Кровавая ярость', img:'/images/passive/allcritdmg.png',  stat:'critPowerFlat',perLevel:0.04, desc:'+4% силы крита за уровень' },
  { id:'allspeed',    name:'Быстрые ноги',    img:'/images/passive/allspeed.png',    stat:'moveSpeedPct', perLevel:0.02, desc:'+2% скорости передвижения за уровень' },
  { id:'allcdskill',  name:'Ясный разум',     img:'/images/passive/allcdskill.png',  stat:'cdrPct',       perLevel:0.02, desc:'-2% перезарядки навыков за уровень' },
  { id:'allregen',    name:'Регенерация',     img:'/images/passive/allregen.png',    stat:'hpRegenFlat',  perLevel:0.2,  desc:'+0.2 реген. HP/сек за уровень' },
];

function passiveDefById(cls, id) {
  return (PASSIVE_CLASS_DEF[cls] || []).find(p => p.id === id) || PASSIVE_COMMON_DEF.find(p => p.id === id) || null;
}
function passivesForClass(cls) {
  return [...(PASSIVE_CLASS_DEF[cls] || []), ...PASSIVE_COMMON_DEF];
}
// Sums every passive's (level * perLevel) into one bag of named bonuses —
// recompute() (js/player.js) reads this once per call and folds each field
// into its matching stat, exactly like equipment/buff bonuses already are.
function passiveBonusTotal(passiveLevels, cls) {
  const totals = { atkPct:0, defPct:0, hpPct:0, atkSpeedPct:0, moveSpeedPct:0, critPowerFlat:0, cdrPct:0, hpRegenFlat:0 };
  passivesForClass(cls).forEach(p => {
    const lvl = Math.max(0, Math.min(PASSIVE_MAX_LEVEL, (passiveLevels || {})[p.id] || 0));
    if (lvl > 0) totals[p.stat] += p.perLevel * lvl;
  });
  return totals;
}

// ── Таланты ─────────────────────────────────────────────────────────────────
// Дерево на класс: три ветки, расходятся из центра круга (js/ui.js рисует их
// по 120°). В ветке TALENT_TIERS ярусов, у каждого свой набор узлов: один
// узел, развилка на два или на три пути (col −1/0/+1), на 5-м и 10-м —
// «особый талант» (одно очко, несколько бонусов разом). В узле до
// TALENT_NODE_MAX очков; последний ярус — ключевой узел
// (одно очко): сильный бонус и плата за него. Ярус t открыт, когда в ярусы
// выше него этой ветки вложено TALENT_TIER_STEP·(t−1) очков — по любой из
// дорожек.
//
// Очко таланта — предмет 'talent_point': падает с монстров
// TALENT_DROP_MIN_LEVEL+ с шансом TALENT_POINT_CHANCE, вкладывается в узел
// (repos/talents.js). Свиток забвения ('talent_reset_scroll') сбрасывает
// дерево ТЕКУЩЕГО класса и возвращает очки предметами.
//
// Хранится player_progress.talents: { nodeId: ранг }. id узла начинается с
// класса, поэтому у каждого класса своё дерево: после смены класса старое
// дерево лежит и снова работает, если вернуться.
//
// Узлы дают те же поля, что пассивки (passiveBonusTotal): ложатся в тот же
// pt и в compute() на сервере (repos/stats.js), и в recompute() на клиенте.
const TALENT_DROP_MIN_LEVEL = 55;
const TALENT_POINT_CHANCE = 0.000001 / 100;      // 0.000001%
const TALENT_RESET_CHANCE = 0.00001 / 100;       // 0.00001%
const TALENT_NODE_MAX = 3;
const TALENT_TIER_STEP = 3;
const TALENT_TIERS = 16;                          // 15 ярусов узлов + ключевой
// За одно очко. Первые восемь — те же поля, что у пассивок (pt в compute());
// остальные шесть уходят в свои места: шанс крита — к extraCrit, урон
// навыков — к skillPct, PvP — к pvpAtkPct/pvpDefPct, опыт и дроп — в путь
// награды (gearXpPct/gearDropPct). repos/stats.js и js/player.js — шаг в шаг.
const TALENT_STAT_STEP = {
  atkPct: 0.02, defPct: 0.03, hpPct: 0.03, atkSpeedPct: 0.02,
  moveSpeedPct: 0.01, critPowerFlat: 0.05, cdrPct: 0.02, hpRegenFlat: 3,
  critChance: 0.01, skillPct: 0.03, pvpAtkPct: 0.02, pvpDefPct: 0.02, xpPct: 0.03, dropPct: 0.02,
};
const TALENT_STATS = Object.keys(TALENT_STAT_STEP);
// Три направления, по 15 ярусов. Ярус — список узлов: строка — узел
// характеристики (до TALENT_NODE_MAX очков), объект — «особый талант» (одно
// очко, набор бонусов). Один узел — по центру луча, два — развилка, три —
// тройная развилка (col −1/0/+1). keystone — ключевой узел на ободе.
const _TALENT_ARCHETYPES = {
  fury: {
    tiers: [
      ['atkPct'],
      ['critChance', 'critPowerFlat'],
      ['critChance', 'skillPct', 'critPowerFlat'],
      ['atkPct'],
      [{ atkPct: 0.05, critChance: 0.02 }],
      ['pvpAtkPct', 'atkSpeedPct'],
      ['pvpAtkPct', 'critPowerFlat', 'atkSpeedPct'],
      ['skillPct'],
      ['atkPct', 'critChance'],
      [{ critPowerFlat: 0.15, skillPct: 0.05 }],
      ['atkSpeedPct', 'skillPct'],
      ['critChance', 'atkPct', 'critPowerFlat'],
      ['pvpAtkPct'],
      ['atkPct', 'skillPct'],
      ['critPowerFlat', 'critChance'],
    ],
    keystone: { atkPct: 0.15, critPowerFlat: 0.20, defPct: -0.15 },
  },
  guard: {
    tiers: [
      ['hpPct'],
      ['defPct', 'hpRegenFlat'],
      ['defPct', 'pvpDefPct', 'hpPct'],
      ['hpPct'],
      [{ hpPct: 0.05, defPct: 0.05 }],
      ['hpRegenFlat', 'pvpDefPct'],
      ['defPct', 'hpPct', 'hpRegenFlat'],
      ['pvpDefPct'],
      ['hpPct', 'defPct'],
      [{ hpRegenFlat: 10, pvpDefPct: 0.04 }],
      ['defPct', 'hpPct'],
      ['pvpDefPct', 'hpRegenFlat', 'defPct'],
      ['hpPct'],
      ['defPct', 'pvpDefPct'],
      ['hpPct', 'hpRegenFlat'],
    ],
    keystone: { defPct: 0.20, hpPct: 0.15, atkSpeedPct: -0.10 },
  },
  storm: {
    tiers: [
      ['atkSpeedPct'],
      ['moveSpeedPct', 'cdrPct'],
      ['atkSpeedPct', 'xpPct', 'cdrPct'],
      ['dropPct'],
      [{ atkSpeedPct: 0.04, cdrPct: 0.03 }],
      ['xpPct', 'moveSpeedPct'],
      ['cdrPct', 'dropPct', 'atkSpeedPct'],
      ['atkSpeedPct'],
      ['xpPct', 'dropPct'],
      [{ xpPct: 0.05, dropPct: 0.05 }],
      ['cdrPct', 'atkSpeedPct'],
      ['moveSpeedPct', 'xpPct', 'dropPct'],
      ['cdrPct'],
      ['atkSpeedPct', 'dropPct'],
      ['xpPct', 'cdrPct'],
    ],
    keystone: { atkSpeedPct: 0.12, cdrPct: 0.08, hpPct: -0.12 },
  },
};
// Названия веток и ключевых узлов по классам: [ветка, ключевой узел].
const _TALENT_NAMES = {
  lev:         { fury: ['Ярость щита', 'Карающий бастион'], guard: ['Несокрушимость', 'Живая крепость'], storm: ['Натиск', 'Таран'] },
  deathknight: { fury: ['Жатва', 'Смертный приговор'],      guard: ['Нечестивая броня', 'Костяной трон'], storm: ['Ледяной марш', 'Зимняя буря'] },
  ranger:      { fury: ['Меткость', 'Смертельный выстрел'], guard: ['Выживание', 'Шкура зверя'],        storm: ['Охота', 'Шквал стрел'] },
  mage:        { fury: ['Пламя', 'Огненная душа'],          guard: ['Чародейский щит', 'Вечный барьер'], storm: ['Тайная магия', 'Поток силы'] },
  warlock:     { fury: ['Кара', 'Священный гнев'],          guard: ['Благодать', 'Нетленность'],       storm: ['Вдохновение', 'Божественный ритм'] },
  runefighter: { fury: ['Руны силы', 'Руна разрушения'],    guard: ['Руны камня', 'Руна гор'],         storm: ['Руны ветра', 'Руна вихря'] },
  assassin:    { fury: ['Убийство', 'Кровавый пир'],        guard: ['Уклонение', 'Тень'],              storm: ['Ядовитый клинок', 'Танец клинков'] },
};
const TALENT_TREES = {};
for (const cls of Object.keys(_TALENT_NAMES)) {
  TALENT_TREES[cls] = ['fury', 'guard', 'storm'].map(br => {
    const a = _TALENT_ARCHETYPES[br];
    const [name, ksName] = _TALENT_NAMES[cls][br];
    const nodes = [];
    a.tiers.forEach((list, i) => list.forEach((e, j) => {
      const n = list.length;
      const node = {
        id: n > 1 ? `${cls}.${br}.${i + 1}${'abc'[j]}` : `${cls}.${br}.${i + 1}`,
        tier: i + 1, col: n === 1 ? 0 : n === 2 ? (j ? 1 : -1) : j - 1,
      };
      if (typeof e === 'string') Object.assign(node, { max: TALENT_NODE_MAX, stat: e, per: TALENT_STAT_STEP[e] });
      else Object.assign(node, { max: 1, notable: true, bonus: e });
      nodes.push(node);
    }));
    nodes.push({ id: `${cls}.${br}.ks`, tier: TALENT_TIERS, col: 0, max: 1, keystone: true, name: ksName, bonus: a.keystone });
    return { id: br, name, nodes };
  });
}
const _TALENT_NODE = new Map();
for (const cls of Object.keys(TALENT_TREES)) for (const b of TALENT_TREES[cls]) for (const n of b.nodes) _TALENT_NODE.set(n.id, { cls, branch: b.id, node: n });
function talentNode(id) { return _TALENT_NODE.get(id) || null; }
// Сколько очков нужно вложить в ветку, чтобы открылся ярус.
function talentTierNeed(tier) { return TALENT_TIER_STEP * (Math.max(1, tier) - 1); }
// Очки в ветке (без узлов выше и ниже — всех).
function talentBranchSpent(talents, cls, branch) {
  const b = (TALENT_TREES[cls] || []).find(x => x.id === branch);
  if (!b) return 0;
  let n = 0;
  for (const nd of b.nodes) n += Math.max(0, Math.min(nd.max, Number((talents || {})[nd.id]) || 0));
  return n;
}
function talentSpent(talents, cls) {
  return (TALENT_TREES[cls] || []).reduce((n, b) => n + talentBranchSpent(talents, cls, b.id), 0);
}
// Можно ли вложить ещё очко в узел: null — можно, иначе код причины.
function talentCanLearn(talents, cls, nodeId) {
  const info = talentNode(nodeId);
  if (!info || info.cls !== cls) return 'bad_node';
  const cur = Number((talents || {})[nodeId]) || 0;
  if (cur >= info.node.max) return 'maxed';
  // Ярус открывают очки в ярусах ВЫШЕ него — иначе очки в самом узле
  // «открывали» бы его же.
  const b = TALENT_TREES[cls].find(x => x.id === info.branch);
  let above = 0;
  for (const nd of b.nodes) if (nd.tier < info.node.tier) above += Math.max(0, Math.min(nd.max, Number((talents || {})[nd.id]) || 0));
  if (above < talentTierNeed(info.node.tier)) return 'locked';
  return null;
}
// Сумма бонусов дерева текущего класса — поля как у passiveBonusTotal.
function talentBonusTotal(talents, cls) {
  const t = {};
  for (const k of TALENT_STATS) t[k] = 0;
  for (const b of TALENT_TREES[cls] || []) for (const nd of b.nodes) {
    const r = Math.max(0, Math.min(nd.max, Number((talents || {})[nd.id]) || 0));
    if (!r) continue;
    if (nd.bonus) { for (const [k, v] of Object.entries(nd.bonus)) t[k] += v; }
    else t[nd.stat] += nd.per * r;
  }
  return t;
}
// Сколько бега может дать дерево — для потолка скорости на сервере
// (Room._MOVE_SPEED_MAX).
const TALENT_MOVE_SPEED_MAX_PCT = Math.max(0, ...Object.keys(TALENT_TREES).map(cls => {
  const all = {};
  for (const b of TALENT_TREES[cls]) for (const nd of b.nodes) all[nd.id] = nd.max;
  return talentBonusTotal(all, cls).moveSpeedPct;
}));

// ── VIP System ────────────────────────────────────────────────────────────────
// GRAM threshold to reach THIS level (counter resets after each level-up)
const VIP_THRESHOLDS = [0, 1, 5, 10, 25, 50, 100, 150, 200, 300, 500, 700, 1000, 1500, 2000, 3000];
// Высший уровень — столько, сколько порогов. Клиент (VIP-панель) и сервер
// (addVipSpend) читают его отсюда, отдельного «10» нигде больше нет.
const VIP_MAX_LEVEL = VIP_THRESHOLDS.length - 1;

// The running TOTAL a player must have deposited overall (since VIP 0) to be
// AT each level — index i is VIP_THRESHOLDS[0]+...+VIP_THRESHOLDS[i]. Needed
// because `deposited` (server/db/repos/progression.js's addVipSpend) is a
// lifetime total that never resets, so it must be compared against a running
// total too — comparing it against VIP_THRESHOLDS[i] directly (a per-level
// delta) let players clear several levels off a single purchase, since each
// delta is far smaller than what depositing THAT MANY levels actually costs.
// js/ui.js's VIP panel derives the same numbers for its "total needed"
// display; both read this one array so they cannot drift apart again.
const VIP_CUMULATIVE = VIP_THRESHOLDS.reduce((out, t, i) => {
  out.push(i === 0 ? t : out[i - 1] + t);
  return out;
}, []);

// Cumulative permanent bonuses at each VIP level (index = level)
const VIP_BONUSES = [
  { xp:0,   gold:0,   drop:0   }, // 0 – no VIP
  { xp:5,   gold:0,   drop:0   }, // VIP 1
  { xp:5,   gold:5,   drop:0   }, // VIP 2
  { xp:10,  gold:10,  drop:0   }, // VIP 3
  { xp:20,  gold:20,  drop:0   }, // VIP 4
  { xp:35,  gold:35,  drop:10  }, // VIP 5
  { xp:50,  gold:50,  drop:20  }, // VIP 6
  { xp:60,  gold:60,  drop:25  }, // VIP 7
  { xp:75,  gold:75,  drop:30  }, // VIP 8
  { xp:90,  gold:90,  drop:40  }, // VIP 9
  { xp:100, gold:100, drop:100 }, // VIP 10
  // Дальше +20% за уровень ко всем трём, последний — +50%.
  { xp:120, gold:120, drop:120 }, // VIP 11
  { xp:140, gold:140, drop:140 }, // VIP 12
  { xp:160, gold:160, drop:160 }, // VIP 13
  { xp:180, gold:180, drop:180 }, // VIP 14
  { xp:230, gold:230, drop:230 }, // VIP 15
];

// ── Season ticket (GRAM shop) ───────────────────────────────────────────────
// A single flat-price purchase (server/shop.js's _GRAM_SHOP_PKGS, id
// 'season_ticket') that boosts kill rewards for as long as the CURRENT
// season is running — gated by seasonActive() the same way season points are
// (shared/definitions.js's Сезон 2 section), so a ticket bought near the end
// of a season stops paying the moment it does. Stacks additively on top of
// VIP's own xp/drop bonuses (server/index.js's _vipBon), same percentage
// units; the Liberty (Nexum) drop chance has no VIP bonus of its own to
// stack with, so this is applied as a straight relative multiplier there —
// on the farm-zone rates, the only per-kill Liberty a player can buy into.

// ── Liberty from a corridor kill: none ──────────────────────────────────────
// There is no corridor table any more. A per-arm one used to live here
// (0.5%-5% by arm, index = armIndexForLevel) and it made the open world the
// cheapest place to mine currency: floors are unlimited, always open and
// safe to grind, so the two farm zones — daily-capped and built around their
// own Liberty rates (FARM_LIBERTY_CHANCE / FARM2_LIBERTY_CHANCE above) — were
// competing with a source that never runs out. Liberty is now theirs alone,
// plus the fixed per-mode rates of Сотрудничество and Гонка (COOP_LIBERTY_
// CHANCE below, RACE10_LIBERTY further down).
//
// Deleted rather than zeroed: a table of zeroes is an invitation to "restore"
// numbers that were removed on purpose, and server/handlers2/world.js now
// says the same thing in one literal 0 branch.

// ── Liberty from a Сотрудничество (Coop) kill ───────────────────────────────
// One flat chance for the whole run: a co-op stage escalates through
// COOP_STAGE_LEVELS, so the corridor its monsters happen to fall in is an
// artefact of the stage number, not something the player chose to farm — the
// reason this rate is per-mode and survives the corridors losing theirs.
//
// It lived as a local const inside server/game/coop.js and was returned by
// that factory to nobody — the kill-reward path never had a `coop` branch, so
// a co-op kill silently rolled the old per-arm corridor table instead: 0.5%
// on stage one against the 10% this says, and no reader anywhere to notice.
// Moved here beside FARM2_LIBERTY_CHANCE, which is the same kind of per-zone
// override and whose own comment has pointed at this constant all along.
const COOP_LIBERTY_CHANCE = 0.1;

// ── GRAM from an ordinary kill ──────────────────────────────────────────────
// 0.25% of kills pay GRAM_PER_LEVEL per level of the monster — 0.0000001 each,
// so a level-40 mob is 0.000004 GRAM. Tiny on purpose: this is the real-money
// currency, and the balances column is numeric(24,8) precisely so these
// fractions survive. Rounding a GRAM balance to 2 decimals destroys a whole
// session of farming, which is why _round7 exists in server/inventory.js.
//
// Same story the Liberty constants above tell: local consts in the retired
// handler file that never came across, so `result.gram` was read and emitted
// by the new kill path with nothing ever setting it.
// Было 0.075 (7.5%) — снижено в 30 раз во всех локациях.
const GRAM_DROP_CHANCE = 0.0025;
const GRAM_PER_LEVEL = 0.0000001;

// Билет 4 сезона. Владение — по номеру сезона (player_vip.season_ticket_
// season = SEASON_TICKET_SEASON): билет прошлого сезона здесь не действует.
// Действует весь сезон: SEASON_TICKET_END_AT = 0 — дата конца не назначена.
// Когда назначат — поставить её сюда, и билет погаснет в этот момент.
// Сезон 5: билет снова в продаже — 15 GRAM, до конца 5-го сезона. Билет
// 4-го сезона здесь уже не действует (season_ticket_season = 4 ≠ 5), его
// владельцы покупают новый.
// Сезон 6: билет 6-го сезона, до конца 6-го. Билет 5-го здесь не действует
// (season_ticket_season = 5 ≠ 6) — его нужно купить заново.
const SEASON_TICKET_SEASON = 6;
const SEASON_TICKET_END_AT = SEASON_END_AT;   // билет — до конца 6 сезона
function seasonTicketPeriodOn(now = Date.now()) { return !SEASON_TICKET_END_AT || now < SEASON_TICKET_END_AT; }
// 15 → 7.5 GRAM (14 ноября): цена снижена по просьбе владельца. Баланс GRAM —
// numeric(24,8), так что дробная цена списывается точно.
// Снова 7.5 (16 декабря): «Сделай цену сезонного билета 7.5 грам».
const SEASON_TICKET_GRAM_PRICE = 7.5;
const SEASON_TICKET_XP_PCT = 300;      // x4 experience (+300%) — с 6-го сезона (было x3)
const SEASON_TICKET_DROP_PCT = 60;     // +60 to the bonus loot re-roll chance
const SEASON_TICKET_LIBERTY_PCT = 200; // +200% (relative) to the Liberty drop chance — x3 (было x2)

// ── Clan levels & cumulative bonuses ──────────────────────────
// Each level's bonus is the CUMULATIVE total at that level (not the increment).
// Shared (not just js/definitions.js) because the server needs the same atk%
// the client's recompute() applies — see clanAtkBonusPct below and its
// callers in server/game/Room.js's computeStats.
// Пятнадцать уровней. Опыт клана больше не идёт за убийства — только за
// пожертвования участников (CLAN_DONATIONS ниже): один активный участник
// приносит до 2400 очков в сутки (3 × 200 + 3 × 600).
// Пороги уровней 1–10 — ровно прежние, по просьбе владельца: каждый клан,
// набравший опыт убийствами, остаётся на своём уровне. Новые 11–15 — выше
// прежнего потолка в 800 000.
// aspd и crit (с 11-го) — проценты скорости атаки (доля от базовой скорости
// класса, как у рун и пассивок) и силы крита (прибавка к ней: 5 → +0.05).
const CLAN_LEVELS = [
  { lvl:1,  xpReq:0,      bonus:{ gold:0,  xp:0,  atk:0  }, label:'Новообразованный' },
  { lvl:2,  xpReq:500,    bonus:{ gold:5,  xp:0,  atk:0  }, label:'Слаженный'        },
  { lvl:3,  xpReq:1500,   bonus:{ gold:5,  xp:5,  atk:0  }, label:'Сплочённый'       },
  { lvl:4,  xpReq:4000,   bonus:{ gold:10, xp:5,  atk:0  }, label:'Опытный'          },
  { lvl:5,  xpReq:10000,  bonus:{ gold:10, xp:5,  atk:5  }, label:'Именитый'         },
  { lvl:6,  xpReq:25000,  bonus:{ gold:10, xp:10, atk:5  }, label:'Прославленный'    },
  { lvl:7,  xpReq:60000,  bonus:{ gold:15, xp:10, atk:5  }, label:'Легендарный'      },
  { lvl:8,  xpReq:150000, bonus:{ gold:15, xp:10, atk:10 }, label:'Великий'          },
  { lvl:9,  xpReq:350000, bonus:{ gold:15, xp:15, atk:10 }, label:'Непобедимый'      },
  { lvl:10, xpReq:800000, bonus:{ gold:20, xp:20, atk:15 }, label:'Бессмертный'      },
  { lvl:11, xpReq:1100000, bonus:{ gold:25, xp:20, atk:15, aspd:5, crit:5 }, label:'Титанический'     },
  { lvl:12, xpReq:1500000, bonus:{ gold:25, xp:25, atk:15, aspd:10, crit:10 }, label:'Мифический'       },
  { lvl:13, xpReq:2000000, bonus:{ gold:25, xp:25, atk:20, aspd:15, crit:15 }, label:'Небесный'         },
  { lvl:14, xpReq:2600000, bonus:{ gold:30, xp:25, atk:20, aspd:20, crit:20 }, label:'Вечный'           },
  { lvl:15, xpReq:3300000, bonus:{ gold:30, xp:30, atk:25, aspd:25, crit:25 }, label:'Божественный'     },
];

// ── Пожертвования в клан ─────────────────────────────────────────────────────
// Единственный источник опыта клана. В сутки (московские) — по perDay раз
// каждого вида, всего шесть. Обычное — `shards` осколков КАЖДОГО из двадцати
// видов (UNIQUE_SHARDS), большое — `liberty` Liberty. Жертвовать можно, только
// пробыв в клане CLAN_DONATE_MIN_HOURS: иначе опыт можно было бы носить из
// клана в клан.
const CLAN_DONATIONS = {
  normal: { shards: 30,   xp: 200, perDay: 3 },
  big:    { liberty: 100, xp: 600, perDay: 3 },
};
const CLAN_DONATION_KINDS = ['normal', 'big'];
const CLAN_DONATE_MIN_HOURS = 24;
// Every perk the clan panel advertises at this level, as one object.
//
// clanAtkBonusPct was the only accessor for years, and `gold` and `xp` sat in
// CLAN_LEVELS beside `atk` with no reader anywhere on the server. The client
// read all three and printed them: _renderClanHome (js/clans.js) draws
// "+15% золото" and "+10% опыт" tags from the same table. So the game
// advertised two bonuses it did not pay — invisible until now only because
// clan xp was never awarded either, and every clan in the database sat at
// level 1 where all three are zero.
//
// Handing back the row rather than one field is the part that matters: a
// forgotten column is now a visible omission at the call site, instead of an
// accessor nobody notices is missing.
function clanBonusOf(level) {
  const b = CLAN_LEVELS[(level || 1) - 1]?.bonus;
  return { gold: b?.gold || 0, xp: b?.xp || 0, atk: b?.atk || 0, aspd: b?.aspd || 0, crit: b?.crit || 0 };
}

// The % attack bonus for a clan currently at `level` — used identically by
// the client (recompute(), js/player.js) and the server (computeStats below)
// so a player's effective atk can't drift depending on which side computed
// it last.
function clanAtkBonusPct(level) { return clanBonusOf(level).atk; }

// ── самолечение: одна таблица для клиента и сервера ────────────────────────
// Ключ — класс, потом клавиша навыка. pct считается от maxHp; advPct — то же
// у продвинутой версии навыка. advOnly значит, что базовая версия не лечит
// вовсе, advKind — что продвинутая лечит ИНАЧЕ (у чернокнижника Q это
// «Бабочки»: не разовое лечение, а 5% в секунду на десять секунд).
//
// party: навык лечит ещё и группу. Раньше серверный healParty лечил ТОЛЬКО
// группу и явно пропускал самого заклинателя (`if (sid === s.socket.id)
// continue`), а одиночный чернокнижник не получал вообще ничего — его
// лечение целиком жило на клиенте.
// ── боевые бафы навыков ────────────────────────────────────────────────────
// Множители жили ТОЛЬКО в js/player.js — в recompute(), которая пересобирает
// player.atk и player.def для ОТРИСОВКИ. Сервер о них не знал ничего, а урон
// считает он:
//
//   моб по игроку   dmg = e.atk - p.def        (Room.js, тик)
//   игрок по мобу   dmg = attacker.atk - ...   (attackEnemy / skillAttackEnemy)
//   PvP             и то и другое разом
//
// Поэтому баф менял ЦИФРУ В ПАНЕЛИ и не менял ничего больше. Игрок измерил это
// точнее любого лога: защита 319, моб с атакой 381 бьёт по 62; включает
// «+80% DEF», в панели 574 — моб бьёт те же 62. И «скилл на +20% к атаке не
// работает» — та же причина с другой стороны.
//
// Значения ниже сняты один в один с веток useSkill (js/player.js), а не
// придуманы: sec — базовая длительность, к ней прибавляется уровень навыка,
// ровно как _skillBuffSec.
const SKILL_BUFFS = {
  deathknight: {
    Q: { adv:  { atk: 1.20, sec: 10 } },                        // Истощение
    W: { adv:  { critPower: 0.05, sec: 1200 } },                // Жадность
    E: { base: { atk: 1.20, sec: 5 },                           // Боевой клич
         adv:  { atk: 1.25, sec: 5 } },                         // Безумие
  },
  ranger:  { E: { adv:  { critChance: 0.05, sec: 1200 } } },    // Баф Крит
  // maxSec — потолок длительности защитных бафов: не дольше ~60% своей
  // перезарядки. Без него «+1 с за уровень» доводил Щит танка до 20 с при
  // перезарядке 20 с, то есть до +80% защиты НАВСЕГДА, а при уроне
  // «атака минус защита» это делало танка неубиваемым обычными ударами.
  mage:    { E: { base: { def: 1.50, sec: 3, maxSec: 10 },      // Барьер
                  adv:  { def: 1.80, atk: 1.30, sec: 3, maxSec: 10 } } },  // Вспышка: +80% защиты и +30% атаки
  warlock: { E: { base: { def: 1.50, sec: 4, maxSec: 10 },      // Тёмный щит
                  adv:  { def: 1.50, sec: 4, maxSec: 10 } } },  // Жажда
  lev:     { E: { base: { def: 1.80, sec: 10, maxSec: 12 },     // Гнев мертвеца
                  adv:  { def: 1.80, atk: 1.10, sec: 10, maxSec: 12 } } },  // Щит
  assassin: {
    E: { base: { critChance: 0.50, sec: 5 },                     // Пронзание
         adv:  { critChance: 0.50, critPower: 0.50, sec: 5 } },  // Убийца
  },
  // «Пульс» — единственный навык в игре, бафающий максимум здоровья, а не
  // атаку/защиту/крит. hp читает тот же 'buff'-канал (Room.setSkillWindow/
  // _maxHpOf), а не отдельный механизм — устройство окна уже рассчитано на
  // «один навык даёт несколько множителей сразу» (см. Щит Танка выше).
  runefighter: { R: { adv: { hp: 1.30, sec: 600 } } },           // Пульс
};

// Что даёт этот навык, или null, если он не бафает. Object.hasOwn по той же
// причине, что и везде в этом файле: 'constructor' у обычного объекта ИСТИНЕН.
function skillBuffOf(charClass, key, adv) {
  const byClass = Object.hasOwn(SKILL_BUFFS, charClass) ? SKILL_BUFFS[charClass] : null;
  if (!byClass) return null;
  const slot = Object.hasOwn(byClass, key) ? byClass[key] : null;
  if (!slot) return null;
  const def = adv ? (slot.adv || slot.base) : slot.base;
  return def || null;
}

// Длительность окна бафа/ускорения: базовые секунды плюс секунда (как на
// 1 уровне — skillTimeLevel, улучшения её не растят), но не больше maxSec,
// если он задан. Одна функция на клиент и сервер.
// ── что дают улучшения навыка ───────────────────────────────────────────────
// Категория слота: damage → +1% урона за уровень, heal → +1% лечения,
// mobility → +10px дальности, buff → +SKILL_BUFF_ATK_PCT_PER_LVL атаки (2% за
// уровень, 10 ур. — +20%), пока баф действует. Время действия и перезарядка от
// уровня не зависят вовсе (skillTimeLevel выше).
const SKILL_BONUS_TYPE = {
  lev:         { Q: 'damage', W: 'damage', E: 'buff', R: 'damage'   },
  deathknight: { Q: 'buff',   W: 'damage', E: 'buff', R: 'damage'   },
  ranger:      { Q: 'damage', W: 'damage', E: 'buff', R: 'buff'     },
  mage:        { Q: 'damage', W: 'damage', E: 'buff', R: 'mobility' },
  warlock:     { Q: 'heal',   W: 'buff',   E: 'buff', R: 'heal'     },
  runefighter: { Q: 'damage', W: 'damage', E: 'heal', R: 'buff'     },
  assassin:    { Q: 'damage', W: 'mobility', E: 'buff', R: 'buff'   },
};
const SKILL_BUFF_ATK_PCT_PER_LVL = 0.02;
// Сколько секунд держится прибавка к атаке у баф-слота — ровно время действия
// самого навыка на 1 уровне (js/player.js, ветки useSkill), [базовый,
// продвинутый]. 0 — у этого варианта действия во времени нет (прыжок
// ассасина), и прибавки тоже нет.
const SKILL_BUFF_ATK_SEC = {
  lev:         { E: [11, 11] },                 // Гнев мертвеца / Щит
  deathknight: { Q: [11, 11], E: [6, 6] },      // Вампиризм / Истощение, Ярость / Безумие
  ranger:      { E: [1.6, 1201], R: [6, 6] },   // Прыжок / Баф крит, Скорость / Ускорение
  mage:        { E: [4, 4] },                   // Барьер / Вспышка
  warlock:     { W: [4, 4], E: [5, 5] },        // Оковы, Тёмный щит / Жажда
  runefighter: { R: [4, 601] },                 // Замедление / Пульс
  assassin:    { E: [6, 6], R: [6, 0] },        // Пронзание / Убийца, Бегство / Прыжок за спину
};
function skillBonusTypeOf(cls, key) {
  const byCls = Object.hasOwn(SKILL_BONUS_TYPE, cls) ? SKILL_BONUS_TYPE[cls] : null;
  return (byCls && Object.hasOwn(byCls, key)) ? byCls[key] : null;
}
// Прибавка к атаке за уровни баф-навыка: { pct, sec } или null — pct доля
// (0.08 = +8%), множится на атаку, как и сами бафы.
function skillBuffAtkOf(cls, key, adv, skillLvl) {
  if (skillBonusTypeOf(cls, key) !== 'buff') return null;
  const lvl = Math.max(0, Math.floor(Number(skillLvl)) || 0);
  const row = Object.hasOwn(SKILL_BUFF_ATK_SEC, cls) && Object.hasOwn(SKILL_BUFF_ATK_SEC[cls], key) ? SKILL_BUFF_ATK_SEC[cls][key] : null;
  const sec = row ? row[adv ? 1 : 0] : 0;
  if (lvl <= 0 || !(sec > 0)) return null;
  return { pct: Math.round(lvl * SKILL_BUFF_ATK_PCT_PER_LVL * 1000) / 1000, sec };
}

function skillBuffSecOf(def, skillLvl) {
  const sec = (def.sec || 0) + skillTimeLevel(skillLvl);
  return def.maxSec ? Math.min(sec, def.maxSec) : sec;
}

// Навыки, ускоряющие атаку. sec — длительность, плюс секунда за уровень
// навыка (ровно как у клиента: _skillBuffSec(key) === уровень слота).
const SKILL_HASTE = {
  ranger:  { R: { mult: 1.5, advMult: 2, sec: 5 } },   // «Скорость» / «Ускорение»
  warlock: { E: { mult: 2, advOnly: true, sec: 4, maxSec: 10 } },  // «Жажда» — только продвинутая, потолок как у её щита
};

// Во сколько раз этот навык ускоряет атаку, или null, если не ускоряет.
function skillHasteOf(charClass, key, adv) {
  const byClass = Object.hasOwn(SKILL_HASTE, charClass) ? SKILL_HASTE[charClass] : null;
  if (!byClass) return null;
  const def = Object.hasOwn(byClass, key) ? byClass[key] : null;
  if (!def) return null;
  if (def.advOnly && !adv) return null;
  return (adv && def.advMult) ? def.advMult : def.mult;
}

const SKILL_SELF_HEAL = {
  mage:    { R: { pct: 0.20, advOnly: true } },          // «Перенесение» — только продвинутый
  warlock: {
    Q: { pct: 0.20, advKind: 'butterflies' },            // «Тёмное исцеление» / «Бабочки»
    R: { pct: 0.10, advPct: 0.20, party: true },         // «Тёмная молитва» / «Исцеление»
  },
  // Базовая «Регенерация» перехватывается отдельной веткой в handlers2/
  // social.js ДО этой таблицы — это тик 5+уровень HP/сек десять секунд, а не
  // доля maxHp, и у неё свой механизм (RUNEFIGHTER_REGEN_*, Room._regenTick),
  // ровно как у «Бабочек». Продвинутый «Возврат» — обычное разовое лечение на
  // всё здоровье разом, и advOnly здесь не даёт эту запись случайно
  // сработать на базовом навыке, если та ветка когда-нибудь не сматчится.
  runefighter: { E: { advPct: 1.0, advOnly: true } },     // «Возврат»
  // «Прыжок за спину» (adv R) — восстанавливает 30% здоровья при попадании,
  // тем же разовым механизмом, что и «Перенесение» мага.
  assassin: { R: { advPct: 0.30, advOnly: true } },       // «Прыжок за спину»
};

// «Бабочки» (продвинутый Q чернокнижника): 2% maxHp в секунду, ровно десять
// секунд. Уровень навыка даёт только +2% к урону по площади (advLvlPct в
// SKILL_DMG_MULT); перезарядка — ровно 16 с (SKILL_CD_FIXED_ADV_SEC).
const BUTTERFLIES_SEC = 10;
const BUTTERFLIES_TICK_PCT = 0.02;
// Тот же тик у игрока с включённым ПК (Room._regenTick): в PvP «Бабочки»
// висят без перерыва, и полные 5% в секунду делали целителя неубиваемым.
const BUTTERFLIES_TICK_PCT_PVP = 0.02;
// «Бабочки» вдобавок к лечению дают +30% защиты на первые 6 секунд —
// через тот же 'buff'-канал, что и Тёмный щит (Room.setSkillWindow), только
// в своём слоте, чтобы не затирать и не затираться щитом на E.
const BUTTERFLIES_DEF_MULT = 1.30;
const BUTTERFLIES_DEF_SEC = 6;

// Вампиризм (Q Рыцаря Смерти): доля НАНЕСЁННОГО урона, возвращаемая здоровьем.
// Переехали сюда из js/state.js — сервер применяет урон и, значит, он же
// единственный, кто может честно посчитать возврат. Объявить их в обоих файлах
// нельзя: оба лежат в одном бандле, и второй `const` с тем же именем — это
// SyntaxError на весь клиент.
const VAMPIRISM_SEC = 10;
const VAMPIRISM_PCT = 0.10;
const ADV_VAMPIRISM_PCT = 0.15;   // «Истощение» — продвинутый Q

// «Регенерация» (базовый E рунного бойца): флат HP/сек — не доля maxHp, как у
// «Бабочек», поэтому свой рейт, а не общий тик-процент. RATE — сколько
// восстанавливает уровень 0 (сама таблица SKILL_SELF_HEAL прибавляет уровень
// слота сверху, см. ветку в handlers2/social.js), SEC — фиксированная
// длительность окна (в описании навыка нет прокачки по времени).
const RUNEFIGHTER_REGEN_RATE = 5;
const RUNEFIGHTER_REGEN_SEC = 10;
// Множитель всей ставки (база + уровень): 10 — «Регенерация» лечит в 10 раз
// больше HP и ЦП, чем по исходной формуле (5 + уровень) HP/сек.
const RUNEFIGHTER_REGEN_MULT = 10;

// Безопасная зона: +1 HP в секунду сверх пассивной регенерации. Считал только
// клиент (js/game.js), поэтому в хабе полоса дёргалась 120 → 121 → 120:
// клиент прибавлял, сервер не знал, поправка возвращала обратно.
const SAFE_ZONE_REGEN_PER_SEC = 1;

// Повышение уровня: +35 HP за уровень. Комментарий в js/player.js уверял, что
// «the heal itself was applied server-side» — этого не делал никто.
// ── чем платят за смерть ────────────────────────────────────────────────────
// Ровно то, что написано на кнопке и на экране смерти. Числа лежат здесь, а
// не в обработчике, потому что разошлись они именно так: текст жил в i18n,
// поведение — в другом файле, и сверить их было нечем.
//
// Проценты, а не множители: так они читаются теми же словами, что и надпись.
const RESPAWN_HP_PCT = 10;           // «Возродиться (10% HP)»
const DEATH_XP_PENALTY_PCT = 50;     // «−50% опыта…»
const DEATH_XP_PENALTY_SEC = 300;    // «…на 5 минут»

// Сколько опыта реально дойдёт до игрока. Одна функция на оба конца: сервер
// начисляет по ней, клиент по ней же объясняет, почему число меньше.
function xpAfterDeathPenalty(amount, penaltyUntilMs, nowMs) {
  const amt = Math.max(0, Math.floor(Number(amount) || 0));
  if (!amt) return 0;
  const until = Number(penaltyUntilMs) || 0;
  if (!(until > (Number(nowMs) || 0))) return amt;
  return Math.floor(amt * (100 - DEATH_XP_PENALTY_PCT) / 100);
}

// Ключ в player_progress.buffs. Там уже лежат сроки окончания зелий в
// миллисекундах, и читаются они поимённо (repos/stats.js), так что лишний
// ключ ничему не мешает — а колонка переживает перезаход, чего штрафу и надо.
const DEATH_XP_PENALTY_KEY = 'xpPenalty';

const LEVEL_UP_HEAL = 35;

// Множитель силы лечения: +1% за уровень навыка, и сверху «Сила навыков» с
// предметов. Ровно то, что клиент зовёт _skillHealMult, а серверный healParty
// считал у себя выражением-двойником.
function skillHealMult(skillLvl, skillPct) {
  return (1 + (skillLvl || 0) * 0.01) * (1 + (skillPct || 0));
}

// Сколько это лечит — единственный ответ на вопрос, и его дают обе стороны.
// Возвращает null, если навык не лечит: для продвинутых «Бабочек» разовым
// лечением тоже null, у них свой тик.
function skillSelfHealOf(charClass, key, adv, skillLvl, skillPct, maxHp) {
  const byClass = Object.hasOwn(SKILL_SELF_HEAL, charClass) ? SKILL_SELF_HEAL[charClass] : null;
  if (!byClass) return null;
  const def = Object.hasOwn(byClass, key) ? byClass[key] : null;
  if (!def) return null;
  if (def.advOnly && !adv) return null;
  if (def.advKind && adv) return null;                   // у продвинутой версии свой механизм
  const pct = (adv && def.advPct) ? def.advPct : def.pct;
  return Math.max(1, Math.round(maxHp * pct * skillHealMult(skillLvl, skillPct)));
}

// ── навыки скинов → общие таблицы навыков ──────────────────────────────────
// Каждый навык скина (SKIN_SKILL_DEF выше) вписывается сюда как класс
// SKIN_SKILL_CLS с клавишей = id скина. Дальше сервер считает его урон
// (skillDamageMult), перезарядку (skillCooldownFloorMs), бафы, ускорение и
// лечение теми же функциями, что у обычных навыков, — отдельной проверки
// под скины нет и не нужно.
(function _registerSkinSkills() {
  const C = SKIN_SKILL_CLS;
  for (const t of [SKILL_DMG_MULT, SKILL_CD_SEC, SKILL_BUFFS, SKILL_HASTE, SKILL_SELF_HEAL, SKILL_BONUS_TYPE, SKILL_BUFF_ATK_SEC, SKILL_DEF_IGNORE]) t[C] = {};
  for (const [id, d] of Object.entries(SKIN_SKILL_DEF)) {
    const dmg = (d.aoe && d.aoe.mult) || (d.cone && d.cone.mult) || (d.strike && d.strike.mult) || (d.dash && d.dash.mult) || null;
    SKILL_DMG_MULT[C][id] = { base: dmg, adv: null };
    SKILL_CD_SEC[C][id] = [d.cd, d.cd];
    if (d.buff) SKILL_BUFFS[C][id] = { base: { ...d.buff } };
    if (d.haste) SKILL_HASTE[C][id] = { mult: d.haste.mult, sec: d.haste.sec };
    if (d.heal) SKILL_SELF_HEAL[C][id] = { pct: d.heal.pct, party: !!d.heal.party };
    SKILL_BONUS_TYPE[C][id] = d.bonus || (dmg ? 'damage' : d.heal ? 'heal' : 'buff');
    if (SKILL_BONUS_TYPE[C][id] === 'buff' && d.buff) SKILL_BUFF_ATK_SEC[C][id] = [d.buff.sec + 1, d.buff.sec + 1];
    if (d.defIgnore) SKILL_DEF_IGNORE[C][id] = { base: d.defIgnore };
  }
})();

// ── Оффлайн-фарм ──────────────────────────────────────────────────────────
// Игрок выбирает локацию, выходит из игры, а при следующем входе получает то,
// что успел бы нафармить там за это время. Сервер при этом НЕ крутит мир:
// ни монстров, ни ударов — только считает темп по тем же числам, по которым
// идёт настоящий бой, и прогоняет нужное число убийств через настоящие
// таблицы наград (server/offline-farm.js).
//
// Темп — это «сколько секунд уходит на одного монстра», и складывается он из
// трёх частей:
//
//   ttk    сколько его бить. Урон удара — тот же, что в Room.attackEnemy:
//          max(1, atk − def монстра), в среднем умноженный на
//          (1 + шанс крита × (сила крита − 1)); ударов в секунду — atkSpeed.
//          ttk = hp монстра / (урон удара × atkSpeed).
//   walk   сколько идти до следующего: OFFLINE_FARM_WALK_SEC.
//   rest   сколько отдыхать, если монстр ранит сильнее, чем игрок успевает
//          отрегенерировать. Монстр бьёт раз в OFFLINE_FARM_MOB_SWING_SEC (в
//          Room.js — 1.4-2.0 с) на max(1, atk монстра − def игрока). Если за
//          бой игрок теряет больше, чем восстанавливает, недостающее он
//          доотдыхивает: пассивный реген + OFFLINE_FARM_REST_REGEN_PCT от
//          макс. HP в секунду (это «попил банку / постоял в стороне»).
//
// Монстр, который убивает игрока быстрее, чем игрок его (урон за бой ≥
// макс. HP), в оффлайне не фармится вовсе: живой игрок его бы тоже обходил.
// Если таких в локации все — локация закрыта.
//
//   убийств в час = 3600 / среднее(ttk + walk + rest) × OFFLINE_FARM_EFFICIENCY
//
// Награда за каждое убийство — ровно онлайновая (опыт, золото, Liberty,
// GRAM, дроп, руда, VIP/клан/билет/вещи), см. server/offline-farm.js.
// Без сезонного билета засчитывается OFFLINE_FARM_FREE_HOURS, с билетом —
// OFFLINE_FARM_MAX_HOURS, и это лимит НА СУТКИ (по Москве, seasonDayKey), а не
// на один запуск: иначе после выдачи фарм ставят снова, и так по кругу.
// Остаток на сегодня запоминается при запуске (server/offline-farm.js).
const OFFLINE_FARM_MAX_HOURS = 7;           // с билетом: часов в сутки
const OFFLINE_FARM_FREE_HOURS = 1;          // без билета: часов в сутки
const OFFLINE_FARM_MIN_SEC = 60;            // меньше минуты — не фарм
const OFFLINE_FARM_EFFICIENCY = 1;          // 100% онлайн-темпа — число владельца
const OFFLINE_FARM_WALK_SEC = 1;            // от одного монстра до следующего: монстры стоят плотно, как онлайн
const OFFLINE_FARM_MOB_SWING_SEC = 1.7;     // среднее окно удара монстра, Room.js: 1.4-2.0 с
const OFFLINE_FARM_REST_REGEN_PCT = 0.02;   // отдых: +2% макс. HP в секунду сверх регена
// Монстры коридоров и фарм-зон стоят пачками и потому ослаблены вдвое
// (weakMult / FARM_WEAK_MULT в server/game/dungeon.js) — здесь то же самое.
const OFFLINE_FARM_WEAK_MULT = 0.5;

// Каждая комната коридора, кроме босса, и обе открытые фарм-зоны. Элитная
// фарм-зона — только группой и с дневным лимитом, подземелье — классовое и
// со своими правилами, поэтому их тут нет. Сезонные крылья повторяют таблицы
// своих зон и отдельной строкой не нужны.
//
// reqLevel — тот же уровень, что пустил бы игрока в эту комнату в игре:
// дверь рукава (ARM_LEVEL_REQ) и ворота перед парой комнат в коридоре
// (generateArm: ARM_OFFSETS + pos*2+1 перед позицией pos ≥ 1).
function offlineFarmLocations() {
  const out = [];
  for (let a = 1; a <= ARM_NAMES.length; a++) {
    const dir = ARM_NAMES[a - 1];
    const fe = FLOOR_ENEMIES[a];
    const last = roomsInArm(a) - 1;              // последняя — комната босса
    for (let L = 1; L <= last; L++) {
      const lvl = ARM_OFFSETS[a - 1] + L;
      const pos = Math.floor((L - 1) / 2);
      const gate = pos >= 1 ? ARM_OFFSETS[a - 1] + pos * 2 + 1 : 0;
      out.push({
        id: `c:${dir}:${L}`, kind: 'corridor', arm: dir, lvl, minLvl: lvl, maxLvl: lvl,
        reqLevel: Math.max(ARM_LEVEL_REQ[dir] || 0, gate),
        species: [bandForLocalLevel(fe, L).eid], xpMult: 1,
      });
    }
  }
  out.push({
    id: 'farmZone', kind: 'farmZone', minLvl: FARM_LVL_MIN, maxLvl: FARM_LVL_MAX,
    reqLevel: FARM_ENTRY_LEVEL, species: FARM_SPECIES.slice(), xpMult: FARM_XP_MULT,
  });
  out.push({
    id: 'farmHigh', kind: 'farmHigh', minLvl: FARM_HIGH_LVL_MIN, maxLvl: FARM_HIGH_LVL_MAX,
    reqLevel: FARM_HIGH_ENTRY_LEVEL, species: FARM_HIGH_SPECIES.slice(), xpMult: FARM_HIGH_XP_MULT,
  });
  return out;
}
function offlineFarmLocation(id) {
  return offlineFarmLocations().find(l => l.id === id) || null;
}

// Все монстры, которые могут встретиться в локации, — каждое сочетание вида и
// уровня один раз (в фарм-зонах и то и другое выбирается равновероятно, как в
// generateFarmZone), с теми же hp/atk/def/xp/gold, что им даёт генератор.
function offlineFarmMobs(loc) {
  if (!loc) return [];
  const mobs = [];
  for (const eid of loc.species) {
    const d = ENEMY_DEF.find(e => e.eid === eid);
    if (!d) continue;
    for (let lvl = loc.minLvl; lvl <= loc.maxLvl; lvl++) {
      const st = monsterStatsAtLevel(lvl, d.eType);
      mobs.push({
        eid, eType: d.eType, rlvl: lvl,
        hp: Math.max(1, Math.floor(st.hp * OFFLINE_FARM_WEAK_MULT)),
        atk: Math.floor(st.atk * OFFLINE_FARM_WEAK_MULT),
        def: st.def,
        xp: xpAtLevel(lvl) * (loc.xpMult || 1),
        gold: goldAtLevel(lvl),
      });
    }
  }
  return mobs;
}

// Темп фарма в локации для данных характеристик игрока (блок repos/stats.js:
// atk, def, maxHp, hpRegen, critChance, critPower, atkSpeed). Возвращает
// { ok, killsPerHour, mobs } — mobs это те монстры, которых игрок в
// состоянии бить (их и крутит расчёт наград), — или { ok:false, reason }.
function offlineFarmRate(st, loc) {
  const all = offlineFarmMobs(loc);
  if (!all.length) return { ok: false, reason: 'no_mobs', killsPerHour: 0, mobs: [] };
  const atk = Math.max(0, Number(st && st.atk) || 0);
  const def = Math.max(0, Number(st && st.def) || 0);
  const maxHp = Math.max(1, Number(st && st.maxHp) || 1);
  const regen = Math.max(0, Number(st && st.hpRegen) || 0);
  const cc = Math.min(0.80, Math.max(0, Number(st && st.critChance) || 0));
  const cp = Math.max(1, Number(st && st.critPower) || 1.5);
  const as = Math.max(0.1, Number(st && st.atkSpeed) || 1);
  const restRate = regen + maxHp * OFFLINE_FARM_REST_REGEN_PCT;
  const mobs = [];
  let cycles = 0;
  for (const m of all) {
    const dps = Math.max(1, atk - m.def) * (1 + cc * (cp - 1)) * as;
    const ttk = m.hp / dps;
    const taken = Math.max(1, m.atk - def) * (ttk / OFFLINE_FARM_MOB_SWING_SEC);
    if (taken >= maxHp) continue;                 // этот убьёт раньше
    const deficit = Math.max(0, taken - regen * (ttk + OFFLINE_FARM_WALK_SEC));
    const rest = restRate > 0 ? deficit / restRate : 0;
    cycles += ttk + OFFLINE_FARM_WALK_SEC + rest;
    mobs.push(m);
  }
  if (!mobs.length) return { ok: false, reason: 'too_strong', killsPerHour: 0, mobs: [] };
  const secPerKill = cycles / mobs.length;
  return {
    ok: true, mobs, secPerKill,
    killsPerHour: (3600 / secPerKill) * OFFLINE_FARM_EFFICIENCY,
    // Доля монстров локации, которых игрок в состоянии бить: 1 — все.
    reach: mobs.length / all.length,
  };
}

// ── Достижения ──────────────────────────────────────────────────────────────
// Постоянные, на весь аккаунт: не сбрасываются ни днём, ни сезоном. Каждое —
// это «счётчик дошёл до цели» плюс награда, которую игрок забирает кнопкой.
//
// Счётчики (ACH_METRICS) пишет только сервер — в той же транзакции, что и
// само действие (server/achievements.js): ковка руны, заточка, убийство.
// Клиент получает готовые числа и ничего не считает сам. Одно и то же
// действие двигает один счётчик, а на счётчике висит лестница целей — так
// «скуй 10 обычных рун» и «скуй 50» не считают ковку дважды.
//
// kind 'sum' — прибавляется (сколько раз); 'max' — держит лучший результат
// (до какой заточки дошёл); 'lvl' — не хранится вовсе, читается из уровня
// персонажа: уровень, набранный ДО появления достижений, тоже засчитан.
//
// Награды: { t:'rune', kind, rarity } — руна с выпавшими характеристиками,
// как из кузницы; { t:'item', id, qty }; { t:'gold', n }; { t:'nexum', n }
// (Liberty). id достижения — ключ строки в player_ach_claims (миграция 040):
// менять уже выпущенный id нельзя, иначе награда станет доступна второй раз.
const ACH_METRICS = {
  runeCommon:    { kind: 'sum', cat: 'runes', rarity: 'common' },
  runeUncommon:  { kind: 'sum', cat: 'runes', rarity: 'uncommon' },
  runeRare:      { kind: 'sum', cat: 'runes', rarity: 'rare' },
  runeEpic:      { kind: 'sum', cat: 'runes', rarity: 'epic' },
  runeLegendary: { kind: 'sum', cat: 'runes', rarity: 'legendary' },
  runeFail:      { kind: 'sum', cat: 'runes' },
  runeReroll:    { kind: 'sum', cat: 'runes' },
  runeSocket:    { kind: 'sum', cat: 'runes' },
  enhMax:        { kind: 'max', cat: 'enhance' },
  enhOk:         { kind: 'sum', cat: 'enhance' },
  enhBurn:       { kind: 'sum', cat: 'enhance' },
  kills:         { kind: 'sum', cat: 'battle' },
  boss:          { kind: 'sum', cat: 'battle' },
  elite:         { kind: 'sum', cat: 'battle' },
  lvl:           { kind: 'lvl', cat: 'battle' },
  petCraft:      { kind: 'sum', cat: 'craft' },
  gearCraft:     { kind: 'sum', cat: 'craft' },
  potionCraft:   { kind: 'sum', cat: 'craft' },
  boxOpen:       { kind: 'sum', cat: 'craft' },
  mktSell:       { kind: 'sum', cat: 'social' },
  mktBuy:        { kind: 'sum', cat: 'social' },
  chat:          { kind: 'sum', cat: 'social' },
};
const ACH_CATEGORIES = ['runes', 'enhance', 'battle', 'craft', 'social'];

const _achRune = (kind, rarity) => ({ t: 'rune', kind, rarity });
const _achItem = (id, qty = 1) => ({ t: 'item', id, qty });
const ACHIEVEMENTS = [
  // ── Руны: попытки ковки по редкости — удачные и нет. «10 раз ковал серую —
  // получи серую руну» ────────────────────────────────────────────────────
  { id: 'rune_common_10',     metric: 'runeCommon',    target: 10,  rewards: [_achRune('armor', 'common')] },
  { id: 'rune_common_50',     metric: 'runeCommon',    target: 50,  rewards: [_achRune('weapon', 'common'), _achItem('ore_common', 500)] },
  { id: 'rune_common_100',    metric: 'runeCommon',    target: 100, rewards: [_achRune('armor', 'uncommon')] },
  { id: 'rune_uncommon_10',   metric: 'runeUncommon',  target: 10,  rewards: [_achRune('armor', 'uncommon')] },
  { id: 'rune_uncommon_50',   metric: 'runeUncommon',  target: 50,  rewards: [_achRune('weapon', 'uncommon'), _achItem('ore_uncommon', 300)] },
  { id: 'rune_uncommon_100',  metric: 'runeUncommon',  target: 100, rewards: [_achRune('armor', 'rare')] },
  { id: 'rune_rare_10',       metric: 'runeRare',      target: 10,  rewards: [_achRune('armor', 'rare')] },
  { id: 'rune_rare_50',       metric: 'runeRare',      target: 50,  rewards: [_achRune('weapon', 'rare'), _achItem('ore_rare', 200)] },
  { id: 'rune_rare_100',      metric: 'runeRare',      target: 100, rewards: [_achRune('armor', 'epic')] },
  { id: 'rune_epic_5',        metric: 'runeEpic',      target: 5,   rewards: [_achRune('armor', 'epic')] },
  { id: 'rune_epic_25',       metric: 'runeEpic',      target: 25,  rewards: [_achRune('weapon', 'epic'), _achItem('ore_epic', 100)] },
  { id: 'rune_epic_50',       metric: 'runeEpic',      target: 50,  rewards: [_achRune('armor', 'legendary')] },
  { id: 'rune_legendary_3',   metric: 'runeLegendary', target: 3,   rewards: [_achRune('armor', 'legendary')] },
  { id: 'rune_legendary_10',  metric: 'runeLegendary', target: 10,  rewards: [_achRune('weapon', 'legendary')] },
  { id: 'rune_legendary_25',  metric: 'runeLegendary', target: 25,  rewards: [_achRune('weapon', 'legendary'), _achItem('ore_legendary', 100)] },
  { id: 'rune_fail_10',       metric: 'runeFail',      target: 10,  rewards: [_achItem('ore_common', 1000)] },
  { id: 'rune_fail_100',      metric: 'runeFail',      target: 100, rewards: [_achItem('ore_uncommon', 800)] },
  { id: 'rune_fail_500',      metric: 'runeFail',      target: 500, rewards: [_achItem('ore_rare', 500)] },
  { id: 'rune_reroll_10',     metric: 'runeReroll',    target: 10,  rewards: [{ t: 'nexum', n: 200 }] },
  { id: 'rune_reroll_100',    metric: 'runeReroll',    target: 100, rewards: [{ t: 'nexum', n: 1000 }] },
  { id: 'rune_reroll_500',    metric: 'runeReroll',    target: 500, rewards: [{ t: 'nexum', n: 3000 }] },
  { id: 'rune_socket_1',      metric: 'runeSocket',    target: 1,   rewards: [_achItem('ore_common', 300)] },
  { id: 'rune_socket_10',     metric: 'runeSocket',    target: 10,  rewards: [_achRune('weapon', 'uncommon')] },

  // ── Заточка ─────────────────────────────────────────────────────────────
  { id: 'enh_max_3',   metric: 'enhMax', target: 3,  rewards: [_achItem('norm_stone', 5)] },
  { id: 'enh_max_5',   metric: 'enhMax', target: 5,  rewards: [_achItem('norm_stone', 10)] },
  { id: 'enh_max_7',   metric: 'enhMax', target: 7,  rewards: [_achItem('bless_stone', 3)] },
  { id: 'enh_max_9',   metric: 'enhMax', target: 9,  rewards: [_achItem('bless_stone', 5)] },
  { id: 'enh_max_10',  metric: 'enhMax', target: 10, rewards: [_achItem('bless_stone', 10)] },
  { id: 'enh_max_11',  metric: 'enhMax', target: 11, rewards: [_achItem('bless_stone', 10), _achItem('star_shard', 10)] },
  { id: 'enh_max_12',  metric: 'enhMax', target: 12, rewards: [_achItem('bless_stone', 15), _achItem('star_shard', 20)] },
  { id: 'enh_max_13',  metric: 'enhMax', target: 13, rewards: [_achItem('bless_stone', 20), _achItem('star_shard', 30)] },
  { id: 'enh_max_14',  metric: 'enhMax', target: 14, rewards: [_achItem('bless_stone', 30), _achRune('armor', 'epic')] },
  { id: 'enh_max_15',  metric: 'enhMax', target: 15, rewards: [_achItem('bless_stone', 50), _achRune('weapon', 'legendary')] },
  { id: 'enh_ok_10',   metric: 'enhOk',  target: 10,   rewards: [_achItem('norm_stone', 5)] },
  { id: 'enh_ok_100',  metric: 'enhOk',  target: 100,  rewards: [_achItem('norm_stone', 30)] },
  { id: 'enh_ok_500',  metric: 'enhOk',  target: 500,  rewards: [_achItem('bless_stone', 20)] },
  { id: 'enh_ok_1000', metric: 'enhOk',  target: 1000, rewards: [_achItem('bless_stone', 50)] },
  { id: 'enh_burn_1',  metric: 'enhBurn', target: 1,  rewards: [_achItem('bless_stone', 1)] },
  { id: 'enh_burn_10', metric: 'enhBurn', target: 10, rewards: [_achItem('bless_stone', 5)] },
  { id: 'enh_burn_50', metric: 'enhBurn', target: 50, rewards: [_achItem('bless_stone', 15)] },

  // ── Бой ─────────────────────────────────────────────────────────────────
  { id: 'kills_100',    metric: 'kills', target: 100,    rewards: [{ t: 'gold', n: 1000 }] },
  { id: 'kills_1000',   metric: 'kills', target: 1000,   rewards: [{ t: 'gold', n: 5000 }, _achItem('norm_stone', 5)] },
  { id: 'kills_10000',  metric: 'kills', target: 10000,  rewards: [_achItem('box_uncommon', 3)] },
  { id: 'kills_50000',  metric: 'kills', target: 50000,  rewards: [_achItem('box_rare', 3)] },
  { id: 'kills_100000', metric: 'kills', target: 100000, rewards: [_achItem('box_rare', 5), _achItem('bless_stone', 10)] },
  { id: 'kills_500000', metric: 'kills', target: 500000, rewards: [_achItem('box_rare', 10), _achItem('ore_rare', 400)] },
  { id: 'boss_1',       metric: 'boss',  target: 1,   rewards: [_achItem('norm_stone', 3)] },
  { id: 'boss_10',      metric: 'boss',  target: 10,  rewards: [_achItem('box_uncommon', 1)] },
  { id: 'boss_50',      metric: 'boss',  target: 50,  rewards: [_achItem('box_rare', 2)] },
  { id: 'boss_100',     metric: 'boss',  target: 100, rewards: [_achItem('box_rare', 5)] },
  { id: 'elite_1',      metric: 'elite', target: 1,   rewards: [_achItem('star_shard', 5)] },
  { id: 'elite_10',     metric: 'elite', target: 10,  rewards: [_achItem('star_shard', 30)] },
  { id: 'lvl_10',       metric: 'lvl',   target: 10,  rewards: [{ t: 'gold', n: 1000 }] },
  { id: 'lvl_20',       metric: 'lvl',   target: 20,  rewards: [{ t: 'gold', n: 3000 }, _achItem('norm_stone', 5)] },
  { id: 'lvl_30',       metric: 'lvl',   target: 30,  rewards: [_achItem('box_uncommon', 2)] },
  { id: 'lvl_40',       metric: 'lvl',   target: 40,  rewards: [_achItem('bless_stone', 5)] },
  { id: 'lvl_50',       metric: 'lvl',   target: 50,  rewards: [_achItem('box_rare', 2)] },
  { id: 'lvl_60',       metric: 'lvl',   target: 60,  rewards: [_achItem('box_rare', 3), _achRune('armor', 'rare')] },
  { id: 'lvl_70',       metric: 'lvl',   target: 70,  rewards: [_achItem('box_rare', 5), _achRune('weapon', 'epic')] },

  // ── Ремесло ─────────────────────────────────────────────────────────────
  { id: 'pet_1',       metric: 'petCraft',    target: 1,   rewards: [{ t: 'gold', n: 2000 }] },
  { id: 'pet_5',       metric: 'petCraft',    target: 5,   rewards: [_achItem('box_uncommon', 2)] },
  { id: 'gear_1',      metric: 'gearCraft',   target: 1,   rewards: [_achItem('norm_stone', 3)] },
  { id: 'gear_10',     metric: 'gearCraft',   target: 10,  rewards: [_achItem('bless_stone', 3)] },
  { id: 'potion_10',   metric: 'potionCraft', target: 10,  rewards: [{ t: 'gold', n: 2000 }] },
  { id: 'potion_100',  metric: 'potionCraft', target: 100, rewards: [_achItem('box_uncommon', 2)] },
  { id: 'box_10',      metric: 'boxOpen',     target: 10,  rewards: [_achItem('box_uncommon', 1)] },
  { id: 'box_100',     metric: 'boxOpen',     target: 100, rewards: [_achItem('box_rare', 2)] },

  // ── Общение и рынок ─────────────────────────────────────────────────────
  { id: 'mkt_sell_1',  metric: 'mktSell', target: 1,    rewards: [{ t: 'gold', n: 500 }] },
  { id: 'mkt_sell_50', metric: 'mktSell', target: 50,   rewards: [_achItem('box_uncommon', 2)] },
  { id: 'mkt_buy_1',   metric: 'mktBuy',  target: 1,    rewards: [{ t: 'gold', n: 500 }] },
  { id: 'mkt_buy_50',  metric: 'mktBuy',  target: 50,   rewards: [_achItem('box_uncommon', 2)] },
  { id: 'chat_10',     metric: 'chat',    target: 10,   rewards: [{ t: 'gold', n: 300 }] },
  { id: 'chat_100',    metric: 'chat',    target: 100,  rewards: [{ t: 'gold', n: 1500 }] },
  { id: 'chat_1000',   metric: 'chat',    target: 1000, rewards: [_achItem('box_uncommon', 2)] },
];
const ACH_BY_ID = new Map(ACHIEVEMENTS.map(a => [a.id, a]));
function achievementById(id) {
  return (typeof id === 'string' && ACH_BY_ID.get(id)) || null;
}

// ── Войны кланов ────────────────────────────────────────────────────────────
// Объявить войну может лидер клана этого уровня и выше (server/db/repos/
// clanwars.js). Пока война идёт, убийства врагов не дают кармы.
const CLAN_WAR_MIN_LEVEL = 10;
// Очки клана (опыт клана) убийце за каждого убитого игрока клана-врага.
const CLAN_WAR_KILL_XP = 2;

// ── Карма (ПК в локациях) ────────────────────────────────────────────────────
// Убийство другого игрока в обычной локации (KARMA_FLOOR_KEYS) даёт убийце
// KARMA_PER_PK кармы; каждый убитый монстр смывает KARMA_PER_MOB. Пока карма
// больше нуля, ПК-режим не выключается, телепорты и переходы между
// локациями закрыты, монстры не дают опыта и дропа (только золото).
// Смерть обнуляет карму. Вещи с ПК-шников не выпадают.
// В событиях (турнир, арены, Башня, война гильдий, босс, Страх, сотрудничество)
// карма не копится.
const KARMA_PER_PK = 1000;
// Включил ПК — выключить можно не раньше чем через столько (Room.setPlayerPvpMode).
const PVP_OFF_COOLDOWN_MS = 2 * 60 * 1000;
// Отключился в бою с игроками (или с кармой) — персонаж ещё столько стоит в
// мире, и его можно убить (server/karma.js, linger).
const PVP_LINGER_MS = 15 * 1000;
const KARMA_PER_MOB = 1;
const KARMA_FLOOR_KEYS = [
  'left', 'top', 'bottom', 'right',
  'farmZone', 'farmZone2', 'farmHigh', 'farmSeason', 'farmHighSeason',
  'dungeon', 'dungeonLev', 'dungeonDeathknight', 'dungeonRanger', 'dungeonMage',
  'dungeonWarlock', 'dungeonRunefighter', 'dungeonAssassin', 'openWorld',
];
// Не используется: выпадение вещей с ПК-шников снято. Оставлено для справки.
function karmaDropChance(karma) {
  const k = Math.max(0, Number(karma) || 0);
  return k > 0 ? Math.min(0.8, k / 10000) : 0;
}

// ── Помощники ───────────────────────────────────────────────────────────────
// Летающие спутники: висят у плеча и дают постоянную прибавку к
// характеристикам. С миграции 049 — ПРЕДМЕТЫ: строка player_items со
// слотом 'helper' (HELPER_ITEMS ниже дописывает их в ITEM_DEF), лежат в
// сумке, надеваются в свой слот и продаются на рынке. Уровень и опыт —
// колонки этой строки (hl_level, hl_xp), поэтому едут вместе с предметом,
// в том числе к покупателю. Считаются в характеристики отдельным слагаемым
// от надетого (helperBonusAt ниже — и в compute() на сервере, и в
// recompute() на клиенте).
//
// Крафт — как у уникального оружия: каждый из двадцати видов осколков
// (UNIQUE_SHARDS) по цене редкости, и выпадает СЛУЧАЙНЫЙ помощник этой
// редкости. Каждый крафт — новый предмет, в том числе повтор (лишнего можно
// продать).
//
// Кормление — осколки любого вида, сколько стоит одна порция на текущем
// уровне (helperFeedCost). Берутся с самых больших стопок, чтобы не съесть
// последний редкий вид. Порция даёт HELPER_FEED_XP опыта, шкала уровня —
// helperXpToNext.
//
// Числа в `stats` — на первом уровне. Каждый следующий уровень прибавляет
// HELPER_LEVEL_GROWTH от них (helperBonusAt), то есть на 30-м помощник даёт
// в 1 + 29 × 0.16 = 5.64 раза больше (было 0.08 — рост удвоен). Поля те же, что у предметов
// (atk/def/hp — плоско; critChance/atkSpeed/hpPct/atkPct/critPower/
// speedPct/xpPct/dropPct — как у снаряжения), чтобы и сервер, и панель
// складывали их ровно туда же, куда складывают снаряжение.
//
// `look` — только внешность (js/helpers.js рисует их сам; у дракончиков —
// у всех 8-направленные листы images/helpers/<id>.png, см. _HLP_SHEET_IDS;
// рисунок кодом — только пока лист не загрузился):
// тело, цвета, крылья и эффект, который помощник накладывает на хозяина.
const HELPER_RARITIES = ['common', 'uncommon', 'rare', 'epic', 'legendary'];
const HELPER_CRAFT_COST = { common: 1000, uncommon: 3000, rare: 5000, epic: 10000, legendary: 30000 };
const HELPER_MAX_LEVEL = 30;
const HELPER_FEED_XP = 20;          // опыта за одно кормление
const HELPER_DUP_XP = 100;          // повтор при крафте — опытом в того же
const HELPER_LEVEL_GROWTH = 0.16;   // +16% от характеристик 1-го уровня за уровень
const HELPER_FEED_MAX_BATCH = 50;   // кормлений за одно нажатие «Кормить ×N»

const HELPERS = [
  // ── обычные ──
  { id: 'hl_firefly', name: 'Гоблин-светлячок',   rarity: 'common',    stats: { hp: 120, def: 4 },
    look: { body: 'sprite', c1: '#fff3a0', c2: '#e0b440', glow: '#ffe66b', wings: 'none', fx: 'motes', hair: '#f6c84a', dress: '#f2c440', eye: '#c08a10', wing: '#fff6b0' } },
  { id: 'hl_sprout',  name: 'Дракончик-росток',      rarity: 'common',    stats: { hp: 200 },
    look: { body: 'drake', c1: '#e6f7b0', c2: '#5fae3e', glow: '#8fe36a', wings: 'none', fx: 'leaves', horn: '#e8dcb0', memb: '#9ad86a', eye: '#ffe14a' } },
  { id: 'hl_spark',   name: 'Бесёнок',     rarity: 'common',    stats: { atk: 12 },
    look: { body: 'imp', c1: '#ffc0a0', c2: '#d8402a', glow: '#ff9a4a', wings: 'none', fx: 'sparks', eye: '#ffe24a' } },
  { id: 'hl_pebble',  name: 'Каменный дракончик',     rarity: 'common',    stats: { def: 12 },
    look: { body: 'drake', c1: '#e2d8c6', c2: '#8a8074', glow: '#d8d0c4', wings: 'none', fx: 'ring', horn: '#f2ead8', memb: '#a89c8c', eye: '#7fe0ff' } },
  { id: 'hl_breeze',  name: 'Лучник ветра',     rarity: 'common',    stats: { atk: 6, speedPct: 0.02 },
    look: { body: 'sprite', c1: '#e4f6ff', c2: '#8fc3dc', glow: '#bfe8ff', wings: 'none', fx: 'swirl', hair: '#cfeeff', dress: '#9fd0ea', eye: '#3a8ac8', wing: '#e8faff' } },
  // ── необычные ──
  { id: 'hl_moth',    name: 'Лунный скелет-маг', rarity: 'uncommon', stats: { hp: 300, critChance: 0.02 },
    look: { body: 'sprite', c1: '#e8e0ff', c2: '#9a8ad6', glow: '#c8bbff', wings: 'none', fx: 'motes', hair: '#f4f0ff', dress: '#8a78d0', eye: '#6a4ad8', wing: '#d8ccff', tiara: true, gem: '#c8bbff' } },
  { id: 'hl_bubble',  name: 'Морской дракончик',     rarity: 'uncommon',  stats: { def: 20, hpPct: 0.03 },
    look: { body: 'drake', c1: '#c8f4ff', c2: '#2f8ac0', glow: '#8fdcff', wings: 'none', fx: 'bubbles', horn: '#e0f6ff', memb: '#5ec8e8', eye: '#ffe14a', spike: '#7fe8ff' } },
  { id: 'hl_ember',   name: 'Огненный бес',      rarity: 'uncommon',  stats: { atk: 25, critPower: 0.05 },
    look: { body: 'imp', c1: '#ffd28a', c2: '#e2601f', glow: '#ff7a2e', wings: 'none', fx: 'sparks', eye: '#fff2a0', flameHair: true, horn: '#3a1a10' } },
  { id: 'hl_leaf',    name: 'Лесной хобгоблин',    rarity: 'uncommon',  stats: { hp: 250, xpPct: 0.03 },
    look: { body: 'sprite', c1: '#d6ff9e', c2: '#3f9a4c', glow: '#9bf07a', wings: 'none', fx: 'leaves', hair: '#5cbf4a', dress: '#3f9a4c', eye: '#2a7a30', wing: '#c8ffa0', flower: '#ff8ab8' } },
  { id: 'hl_coin',    name: 'Золотой дракончик',     rarity: 'uncommon',  stats: { atk: 15, dropPct: 0.03 },
    look: { body: 'drake', c1: '#fff3c0', c2: '#d8a228', glow: '#ffd75a', wings: 'none', fx: 'coins', horn: '#fff6dc', memb: '#f0c850', eye: '#ff6a2a', spike: '#fff0a8' } },
  // ── редкие ──
  { id: 'hl_frost',   name: 'Ледяной скелет-лучник', rarity: 'rare',     stats: { def: 40, hpPct: 0.05, critChance: 0.02 },
    look: { body: 'sprite', c1: '#e8fbff', c2: '#5fb8e8', glow: '#9fe4ff', wings: 'none', fx: 'snow', hair: '#f0fbff', dress: '#6ac0ee', eye: '#2a7ad8', wing: '#d8f6ff', tiara: true, gem: '#9fe4ff' } },
  { id: 'hl_storm',   name: 'Грозовой дракон', rarity: 'rare',     stats: { atk: 45, atkSpeed: 0.05 },
    look: { body: 'drake', c1: '#d8d8ff', c2: '#4848b8', glow: '#8f9bff', wings: 'none', fx: 'bolts', horn: '#eceaff', memb: '#7a7ae8', eye: '#e8f0ff', spike: '#c0c8ff', bolts: true } },
  { id: 'hl_crystal', name: 'Багровый маг',  rarity: 'rare',      stats: { hp: 600, critPower: 0.10 },
    look: { body: 'succubus', c1: '#ffd6ec', c2: '#c8306e', glow: '#ff6ab0', wings: 'none', fx: 'shards', skin: '#ffe0d4', hair: '#e8487e', dress: '#2a0f2a', eye: '#ff4a9a', wing: '#8a1f4e', wingBone: '#3a0a22', tail: '#7a1840', trim: '#c8306e', hornC: '#2a0f1e' } },
  // ── эпические ──
  { id: 'hl_phoenix', name: 'Огненный муравей',      rarity: 'epic',      stats: { atk: 80, critPower: 0.15, atkPct: 0.03 },
    look: { body: 'bird',    c1: '#fff1a6', c2: '#ff5a1f', glow: '#ff8a2a', wings: 'flame',   fx: 'flames', trail: true } },
  { id: 'hl_void',    name: 'Некромант бездны',  rarity: 'epic',      stats: { atk: 60, def: 60, critChance: 0.04 },
    look: { body: 'succubus', c1: '#f0d6ff', c2: '#6a1fb0', glow: '#b45cff', wings: 'none', fx: 'void', trail: true, skin: '#d8c4f0', hair: '#1e0a36', dress: '#120424', eye: '#c27aff', wing: '#3a0d6a', wingBone: '#14031f', tail: '#2a0848', trim: '#7a2ad0', hornC: '#0a0212', crown: true, gem: '#b45cff' } },
  { id: 'hl_wisp',    name: 'Изумрудный лич', rarity: 'epic',  stats: { hp: 1000, hpPct: 0.08, xpPct: 0.05 },
    look: { body: 'sprite', c1: '#eaffd8', c2: '#2fb86a', glow: '#6dffa4', wings: 'none', fx: 'leaves', trail: true, hair: '#f4e08a', dress: '#2fb86a', eye: '#1f8a4a', wing: '#c8ffdc', crown: true, gem: '#6dffa4' } },
  // ── легендарные ──
  { id: 'hl_dragon',  name: 'Звёздный дракон', rarity: 'legendary', stats: { atk: 150, atkPct: 0.06, critPower: 0.20 },
    look: { body: 'drake', c1: '#ffe9b0', c2: '#c8301e', glow: '#ffb03a', wings: 'none', fx: 'stars', trail: true, crown: true, breath: true, horn: '#fff2d0', memb: '#e8603a', eye: '#ffe14a', spike: '#ffd060', gem: '#ff3a3a' } },
  { id: 'hl_seraph',  name: 'Костяной паладин',     rarity: 'legendary', stats: { hp: 2000, def: 120, hpPct: 0.10 },
    look: { body: 'sprite', c1: '#fffbe8', c2: '#f0c040', glow: '#fff2a0', wings: 'none', fx: 'holy', trail: true, halo: true, angel: true, hair: '#ffe39a', dress: '#fff6dc', eye: '#d89a20' } },
  { id: 'hl_kitsune', name: 'Небесный муравьиный лев', rarity: 'legendary', stats: { atk: 100, critChance: 0.06, atkSpeed: 0.08, dropPct: 0.05 },
    look: { body: 'fox',     c1: '#fff0fb', c2: '#e05ab8', glow: '#ff8ae0', wings: 'tails',   fx: 'petals', trail: true, crown: true } },
];

const _HELPER_BY_ID = new Map(HELPERS.map(h => [h.id, h]));

// Помощники — предметы каталога: слот 'helper', не выпадают нигде (noDrop),
// только из кузницы. Всё, что перебирает ITEM_DEF, фильтрует по слоту, а
// слота 'helper' нет ни в одном списке добычи — noDrop стоит на всякий
// случай. Характеристик на записи каталога нет: они зависят от уровня
// строки и считаются helperBonusAt, а не сложением полей предмета.
const HELPER_ITEMS = HELPERS.map(h => ({
  id: h.id, name: h.name, rarity: h.rarity, slot: 'helper', helper: true, noDrop: true, icon: 'pet',
}));
ITEM_DEF.push(...HELPER_ITEMS);

// Минимальная цена помощника на рынке, GRAM за штуку, по редкости. Одна
// таблица на сервер (_marketMinPrice, server/inventory.js) и подсказку на
// клиенте.
const HELPER_MARKET_MIN = { common: 1, uncommon: 3, rare: 10, epic: 30, legendary: 60 };
// Map, а не объект: id приходит из базы и из пакета, и 'constructor' у
// обычного объекта был бы «помощником» (см. petSkillOf выше).
function helperById(id) { return (typeof id === 'string' && _HELPER_BY_ID.get(id)) || null; }

// Опыта до следующего уровня. Шкала одна на всех — растёт цена порции, а не
// длина шкалы: «чем выше уровень, тем больше осколков на одно кормление».
function helperXpToNext(level) {
  const lv = Math.max(1, Math.floor(Number(level) || 1));
  return lv >= HELPER_MAX_LEVEL ? 0 : 100;
}

// Сколько осколков (любых видов, вместе) стоит одно кормление на этом уровне.
function helperFeedCost(level) {
  const lv = Math.max(1, Math.min(HELPER_MAX_LEVEL, Math.floor(Number(level) || 1)));
  return 100 * lv;
}

// Плоские поля — целыми, проценты — до тысячной: и сервер, и клиент получают
// из этой функции одно и то же число, округлять у себя им нечего.
const _HELPER_FLAT = new Set(['atk', 'def', 'hp']);
function helperBonusAt(id, level) {
  const def = helperById(id);
  if (!def) return null;
  const lv = Math.max(1, Math.min(HELPER_MAX_LEVEL, Math.floor(Number(level) || 1)));
  const k = 1 + (lv - 1) * HELPER_LEVEL_GROWTH;
  const out = {};
  for (const [stat, v] of Object.entries(def.stats)) {
    out[stat] = _HELPER_FLAT.has(stat) ? Math.floor(v * k) : Math.round(v * k * 1000) / 1000;
  }
  return out;
}

// Опыт после N порций: уровень и остаток на шкале. Чистая — по ней сервер
// решает, сколько порций вообще можно скормить, а окно показывает, куда
// дойдёт шкала.
function helperAddXp(level, xp, gain) {
  let lv = Math.max(1, Math.min(HELPER_MAX_LEVEL, Math.floor(Number(level) || 1)));
  let x = Math.max(0, Math.floor(Number(xp) || 0)) + Math.max(0, Math.floor(Number(gain) || 0));
  while (lv < HELPER_MAX_LEVEL && x >= helperXpToNext(lv)) { x -= helperXpToNext(lv); lv++; }
  if (lv >= HELPER_MAX_LEVEL) x = 0;
  return { level: lv, xp: x };
}

// Сколько стоят N кормлений подряд, начиная с этого уровня и опыта — цена
// растёт на ходу, если по дороге берётся уровень. Останавливается на потолке.
function helperFeedPlan(level, xp, n) {
  let lv = Math.max(1, Math.floor(Number(level) || 1)), x = Math.max(0, Math.floor(Number(xp) || 0));
  let cost = 0, feeds = 0;
  const want = Math.max(0, Math.min(HELPER_FEED_MAX_BATCH, Math.floor(Number(n) || 0)));
  while (feeds < want && lv < HELPER_MAX_LEVEL) {
    cost += helperFeedCost(lv);
    feeds++;
    ({ level: lv, xp: x } = helperAddXp(lv, x, HELPER_FEED_XP));
  }
  return { feeds, cost, level: lv, xp: x };
}

if (typeof module !== 'undefined') module.exports = {
  EVENT_EXIT_FLOORS,
  TILE, WALL, FLOOR, ENEMY_AOI_R, CHAR_DEF, ENEMY_DEF, FLOOR_ENEMIES, bandForLocalLevel, calcGoldDrop,
  xpAtLevel, goldAtLevel, xpToNext, xpTotalAt,
  EMPOWER_LEVEL, EMPOWER_BONUS_SP, EMPOWER_COST, EMPOWER_MAX, EMPOWER_TIERS,
  empowerMultFor, empowerCostFor, skillPointBudget,
  spentSkillPoints, availableSkillPoints, skillPointCeiling,
  migrateKeptSP,
  CLAN_LEVELS, clanAtkBonusPct, clanBonusOf,
  CLAN_DONATIONS, CLAN_DONATION_KINDS, CLAN_DONATE_MIN_HOURS,
  ARM_NAMES, ARM_ROOM_PAIRS, ARM_ROOM_COUNTS, ARM_OFFSETS, MAX_MONSTER_LEVEL, roomsInArm,
  armIndexForLevel, armLocalLevel, ARM_LEVEL_REQ, FEAR_MAX_WAVE, FEAR_FLOOR_ID, COOP_STAGE_LEVELS, COOP_BOSS_LEVEL,
  BOSS_LAIR_LEVELS, BOSS_LAIR_MIN_LEVEL, BOSS_LAIR_DAILY_KILLS, BOSS_LAIR_STONES, BOSS_LAIR_NORM_MAX_LEVEL, BOSS_LAIR_SHARD_ID, bossLairStoneId,
  GUILD_BOSS_LEVELS, GUILD_BOSS_SUMMON_COST, GUILD_BOSS_SUMMONS_PER_WEEK, GUILD_BOSS_MIN_CLAN_LEVEL,
  GUILD_BOSS_HP_MULT, GUILD_BOSS_ATK_MULT, GUILD_BOSS_DEF_MULT, GUILD_BOSS_LIFETIME_MS, GUILD_BOSS_DROPS,
  guildBossScaling, guildBossRollReward,
  bossLairReward, bossLairScaling, BOSS_LAIR_BOSSES, bossLairBoss, bossLairUnlocked, BOSS_LAIR_HP_MULT, BOSS_LAIR_ATK_MULT, BOSS_LAIR_NERF_FROM_LEVEL, BOSS_LAIR_NERF_DIV,
  QUEST_DEF,
  SEASON_NUMBER, SEASON4_END_AT, SEASON5_END_AT, SEASON_END_AT, seasonActive, SHOP_PACKS_END_AT, shopPackOn, MAIL_BONUS_END_AT, mailBonusOn,
  SEASON_ENHANCE_POINTS,
  SEASON_ADV_BOOK_POINTS,
  SEASON_BOOK_BURN_POINTS, DISASSEMBLE_LIBERTY, DISASSEMBLE_RUNE_LIBERTY,
  disassemblePetLiberty, disassembleRangeOf, DISASSEMBLE_BATCH_MAX,
  SEASON_EVENT_POINTS, SEASON_EVENT_WIN_POINTS,
  SEASON_REF_POINTS, SEASON_REF_LEVEL,
  SEASON_EMPOWER_POINTS,
  SEASON_SHOP_POINTS_PER_GRAM, seasonShopPoints,
  SEASON_MARKET_BUY_POINTS_PER_GRAM, SEASON_MARKET_SELL_POINTS_PER_GRAM, seasonMarketPoints, SEASON_SNOWFLAKE_POINTS,
  SEASON_TOURNAMENT_WIN_POINTS, SEASON_TOURNAMENT_FINAL_POINTS,
  SEASON_FARM_KILL_TARGET, SEASON_FARM_KILL_POINTS, SEASON_FARM2_KILL_TARGET, SEASON_FARM2_KILL_POINTS,
  SEASON_FARM_HIGH_KILL_TARGET, SEASON_FARM_HIGH_KILL_POINTS,
  SPOT_RESPAWN_S, SPOT_ELITE_CHANCE, SPOT_ELITE_HP_MULT, SPOT_ELITE_XP_MULT, SPOT_ELITE_DROP_MULT, SPOT_ELITE_SIZE_MULT, SPOT_ELITE_SNOW_CHANCE,
  ELITE_MOB_HP, ELITE_MOB_SIZE_MULT, ELITE_MOB_DROP_MULT, ELITE_MOB_GRAM, ELITE_MOB_LVL_MIN, ELITE_MOB_LVL_MAX, ELITE_MOB_RESPAWN_MIN_MS, ELITE_MOB_RESPAWN_MAX_MS,
  ELITE_EVENT_START_AT, ELITE_EVENT_END_AT, eliteEventOn,
  SNOW_RUSH_DAYS_MSK, SNOW_RUSH_HOUR_MSK, SNOW_RUSH_MS, SNOW_RUSH_COUNT, SNOW_RUSH_HP, SNOW_RUSH_FLOOR_KEY, SNOW_RUSH_PRIZES, SNOW_RUSH_PARTICIPANT, snowRushPrize, FROST_TG_CHAT, FROST_TASK_URL_MAX, FROST_TASK_PHOTO_MAX, FROST_TASKS, frostTask, frostTaskUrlOk,
  SNOWMAN_HP, SNOWMAN_ICE_HIT, SNOWMAN_ICE_KILL, SNOWMAN_RESPAWN_MIN_MS, SNOWMAN_RESPAWN_MAX_MS, FROST_SHOP, FROST_SHOP_WEEK_LIMIT, frostShopOffer, FROST_DAILY_PRIZES, frostDailyPrize,
  SEASON_RATING_MIN_POINTS, SEASON_PRIZES, PAST_SEASON, GRAM_USDT_RATE, SEASON_GRAM_USDT_RATE, seasonGramRate, SEASON_PRIZE_AUTO, seasonPrizeGram, PRIZE_SEASONS, prizeSeasonShown, prizeSeasonClaimable,
  MONSTER_HP1, MONSTER_ATK1, MONSTER_ARCHETYPE,
  BOSS_HP_MULT, BOSS_ATK_MULT,
  monsterHPAtLevel, monsterATKAtLevel, monsterDEFAtLevel, monsterStatsAtLevel,
  MONSTER_RANK_M, MONSTER_RANK_F, monsterNameAtLevel, monsterColorAtLevel,
  UPGRADE_RESET_COST, STARTER_BONUS, NEWBIE_BUFF, NEWBIE_BUFF_LAUNCH_AT, MAIL_BONUS,
  FRIEND_EVENT_START_AT, FRIEND_EVENT_DAYS, FRIEND_EVENT_END_AT, FRIEND_EVENT_LEVEL, FRIEND_EVENT_TIER_BASE,
  FRIEND_EVENT_TIERS, friendEventOn, friendEventTier, friendEventPets, DAILY_COMBO, dailyComboPets,
  PASSIVE_MAX_LEVEL, PASSIVE_CLASS_DEF, PASSIVE_COMMON_DEF,
  SKILL_MAX_LEVEL, SKILL_DMG_MULT, skillScaleMult, skillDamageMult,
  SKILL_DEF_IGNORE, skillDefIgnoreOf, skillBuffSecOf, skillTimeLevel,
  SKILL_BONUS_TYPE, SKILL_BUFF_ATK_PCT_PER_LVL, SKILL_BUFF_ATK_SEC, skillBonusTypeOf, skillBuffAtkOf, pvpDamageMult, STICKER_DEF, STICKER_LIFE_MS, STICKER_COOLDOWN_MS, PVP_CP_MULT, LOW_CP_HASTE_CLASSES, LOW_CP_HASTE_PCT, LOW_CP_HASTE_MULT, lowCpHasteMult, CP_REGEN_DELAY_MS, CP_REGEN_PCT_PER_SEC, SKILL_CD_SEC, skillCooldownFloorMs, skillMaxHitsPerTarget, SKILL_SPEED_MAX_PCT,
  RUNEFIGHTER_REGEN_RATE, RUNEFIGHTER_REGEN_SEC, RUNEFIGHTER_REGEN_MULT,
  SKILL_STUDY_COST, SKILL_UPGRADE_COST, SKILL_UPGRADE_CHANCE, ADV_SKILL_STUDY_COST,
  ADV_SKILL_UPGRADE_COST, ADV_SKILL_UPGRADE_CHANCE, slotSkillLevel, SKILL_CD_ADV_LEVEL_FLOOR_SEC, SKILL_CD_FIXED_ADV_SEC,
  SKILL_DEF_DOWN, skillDefDownOf,
  skillBookId, advSkillBookId, passiveBookId, UPGRADE_KEYS, UPGRADE_STEP, upgradeCost, UPGRADE_MAX, upgLvlCapped,
  FOREIGN_SKILL_KEY,
  MERCHANT_SHOP, POTION_CAP, CP_POTION, CP_POTION_CAP, SEASON_TICKET_BONUS, TECH_BONUS, CLAN_CREATE_COST, questComplete, questKillsFor,
  passiveDefById, passivesForClass, passiveBonusTotal,
  VIP_THRESHOLDS, VIP_CUMULATIVE, VIP_BONUSES, VIP_MAX_LEVEL,
  SEASON_TICKET_SEASON, SEASON_TICKET_END_AT, seasonTicketPeriodOn,
  SEASON_DAILY_TASKS, SEASON_WEEKLY_TASKS, SEASON_SHOP, seasonDayKey, seasonWeekKey,
  ATK_SLOW_CLASSES, ATK_SLOW_STEP, ATK_SLOW_MAX, ATK_SLOW_SEC, atkSlowStack,
  DK_MICROSTUN_CHANCE, DK_MICROSTUN_SEC,
  SEASON_TICKET_GRAM_PRICE, SEASON_TICKET_XP_PCT, SEASON_TICKET_DROP_PCT, SEASON_TICKET_LIBERTY_PCT,
  COOP_LIBERTY_CHANCE, GRAM_DROP_CHANCE, GRAM_PER_LEVEL,
  ITEM_DEF, CRAFT_MATS, BOX_DEF, BOX_LOOT_SLOTS, boxLootPool, ENHANCE_MAX, ENHANCE_BOOST_SHARDS, ENHANCE_BOOST_PCT, ENHANCE_BOOST_MAX_PCT, enhanceBaseRate, enhanceBoostMaxSteps, enhanceBoostedRate, ENHANCEABLE_SLOTS, enhanceBonus, isStackableItem,
  EARLY_ZONE_DROP_MULT, EARLY_ZONE_ARMS, FLOOR1_GEAR_DROP_MULT, UNIVERSAL_PASSIVE_BOOKS, levelSkillBookPool, levelClassPassivePool,
  levelUniversalPassivePool,
  itemCatalogBase, CODEX_BONUS_BY_RARITY,
  PET_SKILLS, petSkillOf, PET_SKILL_PERIOD_MS, PET_SKILL_DUR_MS, PET_SKILL_FLASH_SEC,
  RUNE_RARITIES, RUNE_STAT_COUNT, RUNE_ARMOR_SOCKETS, RUNE_WEAPON_SOCKETS,
  RUNE_CRAFT_CHANCE, RUNE_REROLL_PRICE, runeRerollAllPrice,
  RUNE_REROLL_BONUS_SKILL_CHANCE, pickRandomSkillBook,
  RUNE_QUALITIES, RUNE_QUALITY_COLOR,
  RUNE_QUALITY_NAME, RUNE_QUALITY_WEIGHT, RUNE_STAT_PCT, RUNE_ARMOR_STATS,
  RUNE_WEAPON_STATS, RUNE_STAT_NAME, RUNE_CRAFT_RECIPES,
  ORE_DROP_CHANCE, ORE_MIN_LEVEL, oreDropChance, extraDropRolls, RUNE_ORE_OF, RUNE_ORE_COST,
  runeKindOf, runeRarityOf, runeCatalogId, runeStatPct, runeQualityPool,
  rollRuneQuality, rollRuneStats, rerollRuneLine, runeBonusTotals, runeIconOf,
  runeSocketsOf, runeKindForSlot,
  CODEX_SETS, codexSetById, codexItemMeetsReq, codexTotalBonus, CODEX_MILESTONES,
  CODEX_RANK_BONUS, CODEX_RANK_TOP, codexRankPct,
  ITEM_STAR_MAX, ITEM_STAR_STEP, ITEM_STAR_MIN_ENHANCE, ITEM_STAR_PCT_FIELDS, itemStars, itemStarMult,
  SKINS, skinById, SKIN_RARITIES, SKIN_STATS, SKIN_STAR_MAX, SKIN_STAR_STEP, SKIN_DUP_REFUND, skinBonusFor, GACHA_BANNERS, GACHA_SALES, gachaSaleOf, gachaCost, SKIN_OTHER_CLASS_PCT, skinTotalBonus,
  WSKIN_KIND_OF_CLS, WSKIN_KIND_NAME, WSKIN_MODELS, WSKIN_FX, WSKINS, wskinById, SKIN_WEAPON, WSKIN_DUP_REFUND, WSKIN_STATS, wskinBonusFor, WSKIN_THEME_PASSIVE, WSKIN_KIND_PASSIVE, wskinPassiveIds, wskinPassivesOf, wskinPassiveBonus, WSKIN_PALETTES, wskinRecolorPx, wskinIconPath, skinVisual, parseSkinVisual,
  SKIN_SKILL_KEY, SKIN_SKILL_CLS, SKIN_SKILL_DEF, skinSkillDesc, skinSkillDefOf, skinSkillImg, SKIN_GRANT_LEVEL_BY_STARS, SKIN_GRANTS, skinGrantLevel, skinSkillOf, skinPassiveOf, skinPassiveBonus, anyPassiveDefById,
  GEM_CODEX, GEM_CODEX_KEY, GEM_CODEX_MAX, SNOW_CODEX_MAX, gemCodexEntry, gemCodexMax, gemCodexItem, gemCodexCount, gemCodexBonusFor, WORLD_CLOVER_CHANCE, WORLD_SCROLL_CHANCE, WORLD_MOB_STAT_MULT, GEAR_DROP_MULT,
  PET_CRAFT_RECIPES, BUFF_POTION_CRAFT_RECIPES, MAT_UPGRADE_RECIPES,
  MAT_UPGRADE_MAX_BATCH,
  ADV_SKILL_BOOK_CRAFT, BOOK_EXCHANGE, isExchangeBook, bookExchangeTargets, advBooksForClass,
  UNIQUE_SHARDS, UNIQUE_WEAPONS, UNIQUE_CRAFT_RECIPES, UNIQUE_SHARD_COST,
  UNIQUE_SET_CRAFT_RECIPES, uniqueSetBonusFor,
  GEAR_SET_SLOTS, GEAR_SET_RARITY_MULT, GEAR_SET_ENH_TIERS, gearSetTierPct, gearSetBonusFor,
  BOSS_SCROLL_CHANCE, BOSS_SCROLL_MIN_QTY, BOSS_SCROLL_MAX_QTY,
  CLAN_STORAGE_MIN_DAYS, CLAN_STORAGE_UNLOCK_GOLD,
  UNIQUE_SHARD_MIN_LEVEL, UNIQUE_SHARD_CHANCE, UNIQUE_SHARD_MAX_QTY, FARM_SHARD_CHANCE, FARM_ADV_SKILL_BOOK_CHANCE,
  FARM_NORM_STONE_CHANCE, FARM_BLESS_STONE_CHANCE, FARM_GEM_COMMON_CHANCE, FARM_GEM_RARE_CHANCE, FARM_SPECIES_BOOKS, FARM_SPECIES_SHARDS,
  FARM_EPIC_RECIPE_CHANCE, FARM_LEGENDARY_RECIPE_CHANCE,
  TELEPORT_STONE_PRICE, TELEPORT_CAST_MS,
  FARM_LVL_MIN, FARM_LVL_MAX, FARM_MOBS_PER_ROOM, FARM_ENTRY_LEVEL, FARM_XP_MULT, FARM_SPECIES,
  FARM_HIGH_LVL_MIN, FARM_HIGH_LVL_MAX, FARM_HIGH_ENTRY_LEVEL, FARM_HIGH_MOBS_PER_ROOM,
  FARM_HIGH_XP_MULT, FARM_HIGH_LIBERTY_CHANCE, FARM_HIGH_SPECIES,
  FARM_HIGH_GEAR_CHANCE, FARM_HIGH_SKILL_BOOK_CHANCE, FARM_HIGH_ADV_SKILL_BOOK_CHANCE,
  FARM_HIGH_PASSIVE_BOOK_CHANCE, FARM_HIGH_NORM_STONE_CHANCE, FARM_HIGH_BLESS_STONE_CHANCE,
  FARM_HIGH_EPIC_RECIPE_CHANCE, FARM_HIGH_LEGENDARY_RECIPE_CHANCE,
  FARM_HIGH_SPECIES_GEAR_SLOTS, FARM_HIGH_SPECIES_SKILL_BOOKS,
  FARM_HIGH_SPECIES_ADV_BOOKS, FARM_HIGH_SPECIES_PASSIVE_BOOKS,
  FARM_HIGH_SHARD_CHANCE, FARM_HIGH_SPECIES_SHARDS,
  FARM2_SEASON_ENTRY_LEVEL, FARM2_SEASON_XP_PER_KILL, FARM2_SEASON_DROP_MULT, FARM2_SEASON_PARTY_MIN, FARM2_SEASON_STAT_MULT, FARM2_SEASON_DAILY_MINUTES,
  XPD_PARTY_SIZE, XPD_MOB_LEVEL, XPD_ENTRY_LEVEL, XPD_XP_PER_KILL, XPD_MOBS, XPD_RESPAWN_S, XPD_DURATION_S, XPD_DAILY_ATTEMPTS,
  TALENT_DROP_MIN_LEVEL, TALENT_POINT_CHANCE, TALENT_RESET_CHANCE, TALENT_NODE_MAX, TALENT_TIER_STEP, TALENT_TIERS, TALENT_STAT_STEP, TALENT_STATS,
  TALENT_TREES, talentNode, talentTierNeed, talentBranchSpent, talentSpent, talentCanLearn, talentBonusTotal, TALENT_MOVE_SPEED_MAX_PCT,
  MIRROR_ENTRY_LEVEL, MIRROR_PARTY_SIZE, MIRROR_DAILY_ATTEMPTS, MIRROR_TIME_LIMIT_S, MIRROR_ROUND_PAUSE_MS, MIRROR_SKILL_EVERY_MS, MIRROR_SKILL_MULT, MIRROR_ROUNDS,
  ABYSS_ENTRY_LEVEL, ABYSS_MOB_LEVEL, ABYSS_MOB_STAT_MULT, ABYSS_XP_MULT, ABYSS_SPOT_NAMES, ABYSS_GEAR_RARITY_SWAP,
  WORLD_ENTRY_LEVEL, WORLD_LVL_MIN, WORLD_LVL_MAX, WORLD_BOSS_LEVEL, WORLD_XP_MULT, WORLD_LIBERTY_CHANCE,
  WORLD_BOSS_HP_MULT, WORLD_BOSS_DROP_MULT, WORLD_W, WORLD_H, WORLD_SPAWN, WORLD_TIERS, WORLD_SPOTS, WORLD_BOSS_SPOT,
  WORLD_RIVER_X, WORLD_RIDGE_X, WORLD_ROADS, WORLD_T,
  FARM2_LVL_MIN, FARM2_LVL_MAX, FARM2_ENTRY_LEVEL, FARM2_PARTY_SIZE, FARM2_ROOM_COUNT,
  FARM2_MOBS_PER_ROOM, FARM2_PACK_SIZE, FARM2_SPD_MULT, FARM2_STAT_MULT, FARM2_XP_PER_KILL, FARM2_DAILY_MINUTES, FARM2_SPECIES,
  FARM2_LIBERTY_CHANCE, FARM_LIBERTY_CHANCE, FARM2_BOX_RARE_CHANCE, FARM2_BOX_UNCOMMON_CHANCE,
  FARM2_NORM_STONE_CHANCE, FARM2_BLESS_STONE_CHANCE,
  FARM2_EPIC_RECIPE_CHANCE, FARM2_LEGENDARY_RECIPE_CHANCE, FARM2_ADV_SKILL_BOOK_CHANCE,
  FARM2_UNIQUE_WEAPON_CHANCE,
  DUNGEON_CLASSES, DUNGEON_ROOM, DUNGEON_ROOM_COUNT, DUNGEON_PACK_SIZE, DUNGEON_MOBS_PER_ROOM, DUNGEON_STUB,
  DUNGEON_ENTRY_LEVEL, DUNGEON_LVL, DUNGEON_LICH, DUNGEON_SPECIES, DUNGEON_SCROLL_CHANCE,
  DUNGEON_BOSS_MULT, DUNGEON_BOSS_UNIQUE_SET_CHANCE, DUNGEON_BOSS_NAME, DUNGEON_BOSS_ATK_DIV, DUNGEON_BOSS_HP_MULT, DUNGEON_BOSS_ATK_RANGE, DUNGEON_BOSS_MELEE_DEF_MULT, DUNGEON_BOSS_CLAN_XP, DUNGEON_BOSS_STAR_SHARDS, DUNGEON_BOSS_SLAM, dungeonBossNextSpawnAt,
  THRONE_NAME, THRONE_ENTRY_LEVEL, THRONE_ENTRY_CODEX, ABYSS_BOSS_NAME, THRONE_EPIC_NAME, THRONE_EPIC_HP_MULT, THRONE_EPIC_CLAN_XP, THRONE_XP_MULT, SPOT_GATE_FLOORS, SPOT_GATE_SLACK, SPOT_GATE_PAD_TILES, spotGateReq, spotGateLockedAt, THRONE_LEGENDARY_DROP_MULT, THRONE_EPIC_DAYS_MSK, THRONE_EPIC_HOURS_MSK, throneEpicNextSpawnAt,
  CLASS_GEAR_SALVAGE_RECIPES, BOOK_DISASSEMBLE_OUT, isLegendaryBook, bookDisassemblePool, CLAN_MAX_MEMBERS, CLAN_DESC_MAX_CHARS,
  CLASS_CHANGE_FIRST_NEXUM, CLASS_CHANGE_GRAM,
  craftResultEnhance,
  RESPAWN_HP_PCT, DEATH_XP_PENALTY_PCT, DEATH_XP_PENALTY_SEC, DEATH_XP_PENALTY_KEY,
  CRAFT_ANY_GEAR_SLOTS, WINGS_CRAFT_RECIPES,
  xpAfterDeathPenalty,
  ITEM_DROP_GROWTH_PCT, BOSS_ITEM_DROP_MULT, COMMON_ITEM_MAX_LEVEL, itemDropChanceAtLevel, itemRarityForLevel,
  ROOM_DROP_GROWTH, ROOM_KEY_GROWTH, ROOM_KEY_BASE,
  ROOM_ENCHANT_STONE_BASE, ROOM_ENCHANT_STONE_GROWTH,
  roomDropMult, roomKeyChance, roomEnchantStoneChance,
  DROP_GROWTH_MAX_ROOM_LEVEL, dropGrowthRoomLevel, dropGrowthLevel,
  EVENT_BOSS, EVENT_BOSS_DROP_LIFE_MS, rollEventBossDrops,
  MSK_OFFSET_H,
  RACE10_LIBERTY, RACE10_LIBERTY_WINNER, race10Rewards, race10Liberty,
  WORLD_BOSS_DAYS_MSK, WORLD_BOSS_HOURS_MSK, EVENT_NOTIFY_BEFORE_MS, nextEventStartAt,
  RACE10_DAYS_MSK, RACE10_HOURS_MSK,
  ARENA3_DAYS_MSK, ARENA3_HOURS_MSK, ARENA3_WINDOW_MS,
  CHAOS_MIN_PLAYERS, CHAOS_MAX_PLAYERS, CHAOS_GATHER_MS, CHAOS_FREEZE_MS, CHAOS_ROUND_MS, CHAOS_RESPAWN_MS, CHAOS_SPAWN_PROTECT_MS,
  CHAOS_BONUS_EVERY_MS, CHAOS_BONUS_PER_WAVE, CHAOS_BONUS_MAX, CHAOS_BONUS_PICK_R, CHAOS_BONUSES, CHAOS_BONUS_TYPES,
  CHAOS_EQUAL_BM, CHAOS_EQUAL_LEVEL, CHAOS_EQUAL_HP_BM, chaosEqualStats, CHAOS_PLACE_CHESTS, CHAOS_PART_NEXUM,
  CHEST_BUFF_POTION_IDS, CHEST_SHARD_ID,
  TOURNAMENT_DAYS_MSK, TOURNAMENT_HOURS_MSK, TOURNAMENT_WINDOW_MS, TOURNAMENT_SIZE, TOURNAMENT_MIN_LEVEL,
  TOURNAMENT_POINTS_PER_WIN, TOURNAMENT_POINTS_PER_TITLE, TOURNAMENT_CLAN_XP_PER_WIN, TOURNAMENT_CLAN_XP_FINAL,
  WORLD_BOSS_CLAN_XP, GUILD_WAR_SIDE_CLAN_XP,
  TOURNAMENT_FIGHT_MS, TOURNAMENT_COUNTDOWN_MS, TOURNAMENT_ROUND_GAP_MS,
  GUILD_WAR_DAYS_MSK, GUILD_WAR_HOURS_MSK, GUILD_WAR_WINDOW_MS,
  GUILD_WAR_TOWER_HP, GUILD_WAR_TOWER_COUNT, GUILD_WAR_HOLD_MS, GUILD_WAR_INCOME_INTERVAL_MS,
  GUILD_WAR_SIDES, GUILD_WAR_SIDE_KEYS,
  GRAM_MIN_WITHDRAW,
  SKILL_SELF_HEAL, SKILL_HASTE, skillHasteOf,
  SKILL_BUFFS, skillBuffOf,
  BUTTERFLIES_SEC, BUTTERFLIES_TICK_PCT, BUTTERFLIES_TICK_PCT_PVP, BUTTERFLIES_DEF_MULT, BUTTERFLIES_DEF_SEC,
  VAMPIRISM_SEC, VAMPIRISM_PCT, ADV_VAMPIRISM_PCT,
  SAFE_ZONE_REGEN_PER_SEC, LEVEL_UP_HEAL,
  skillHealMult, skillSelfHealOf,
  OFFLINE_FARM_MAX_HOURS, OFFLINE_FARM_FREE_HOURS, OFFLINE_FARM_MIN_SEC, OFFLINE_FARM_EFFICIENCY, OFFLINE_FARM_WALK_SEC,
  OFFLINE_FARM_MOB_SWING_SEC, OFFLINE_FARM_REST_REGEN_PCT, OFFLINE_FARM_WEAK_MULT,
  offlineFarmLocations, offlineFarmLocation, offlineFarmMobs, offlineFarmRate,
  AUTO_RADIUS_MIN, AUTO_RADIUS_MAX, AUTO_RADIUS_DEFAULT,
  ACH_METRICS, ACH_CATEGORIES, ACHIEVEMENTS, achievementById,
  HELPERS, HELPER_RARITIES, HELPER_CRAFT_COST, HELPER_MAX_LEVEL, HELPER_FEED_XP, HELPER_DUP_XP,
  HELPER_LEVEL_GROWTH, HELPER_FEED_MAX_BATCH, HELPER_ITEMS, HELPER_MARKET_MIN,
  KARMA_PER_PK, PVP_OFF_COOLDOWN_MS, PVP_LINGER_MS, KARMA_PER_MOB, KARMA_FLOOR_KEYS, karmaDropChance,
  CLAN_WAR_MIN_LEVEL, CLAN_WAR_KILL_XP, helperById, helperXpToNext, helperFeedCost,
  helperBonusAt, helperAddXp, helperFeedPlan,
};
