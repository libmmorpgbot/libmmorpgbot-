'use strict';
// GRAM shop / VIP reward tables, moved out of server/index.js verbatim.
//
// Pure data and pure functions over the shared catalog: no models, no
// sockets, no session state — same shape as server/inventory.js.
const { CRAFT_MATS, BOX_DEF, ITEM_DEF, UNIQUE_WEAPONS, SEASON_TICKET_GRAM_PRICE } = require('../shared/definitions');

// ── VIP item data (server-side subset of js/definitions.js) ──────────────────
const _VIP_WEAPONS = {
  deathknight: {
    uncommon:  { id:'sw2', name:'Стальной меч',   slot:'weapon', img:'/images/wep/uk.png', atk:14, critChance:0.03,      rarity:'uncommon' },
    rare:      { id:'sw3', name:'Меч дракона',    slot:'weapon', img:'/images/wep/rk.png', atk:23, critChance:0.05,       rarity:'rare'     },
    epic:      { id:'sw4', name:'Меч теней',      slot:'weapon', img:'/images/wep/ek.png', atk:44, critChance:0.10,       rarity:'epic'     },
    legendary: { id:'sw5', name:'Меч героя',      slot:'weapon', img:'/images/wep/lk.png', atk:65, critChance:0.25,       rarity:'legendary'},
  },
  lev: {
    uncommon:  { id:'tw2', name:'Стальной топор', slot:'weapon', img:'/images/wep/ut.png', atk:15, def:6,                rarity:'uncommon' },
    rare:      { id:'tw3', name:'Топор дракона',  slot:'weapon', img:'/images/wep/rt.png', atk:23, def:10,               rarity:'rare'     },
    epic:      { id:'tw4', name:'Топор теней',    slot:'weapon', img:'/images/wep/et.png', atk:44, def:16,               rarity:'epic'     },
    legendary: { id:'tw5', name:'Топор героя',    slot:'weapon', img:'/images/wep/lt.png', atk:65, def:24,               rarity:'legendary'},
  },
  ranger: {
    uncommon:  { id:'bw2', name:'Серебряный лук', slot:'weapon', img:'/images/wep/ub.png', atk:18, atkSpeed:0.03,         rarity:'uncommon' },
    rare:      { id:'bw3', name:'Лук охотника',   slot:'weapon', img:'/images/wep/rb.png', atk:28, atkSpeed:0.05,         rarity:'rare'     },
    epic:      { id:'bw4', name:'Лунный лук',     slot:'weapon', img:'/images/wep/eb.png', atk:60, atkSpeed:0.10,         rarity:'epic'     },
    legendary: { id:'bw5', name:'Лук героя',      slot:'weapon', img:'/images/wep/lb.png', atk:100,atkSpeed:0.15,critChance:0.10,rarity:'legendary'},
  },
};
_VIP_WEAPONS.mage = {
  uncommon:  { id:'st2', name:'Посох бойца',    slot:'weapon', img:'/images/wep/us.png', atk:17, hpPct:0.03,  rarity:'uncommon' },
  rare:      { id:'st3', name:'Посох охотника', slot:'weapon', img:'/images/wep/rs.png', atk:30, hpPct:0.05,  rarity:'rare'     },
  epic:      { id:'st4', name:'Посох Героя',    slot:'weapon', img:'/images/wep/es.png', atk:60, hpPct:0.10,  rarity:'epic'     },
  legendary: { id:'st5', name:'Посох Легенды',  slot:'weapon', img:'/images/wep/ls.png', atk:100,hpPct:0.15,  rarity:'legendary'},
};
_VIP_WEAPONS.warlock = _VIP_WEAPONS.mage;
_VIP_WEAPONS.runefighter = {
  uncommon:  { id:'rf2', name:'Стальной рунный клинок', slot:'weapon', img:'/images/wep/un.png', atk:16, critChance:0.03, rarity:'uncommon' },
  rare:      { id:'rf3', name:'Клинок дракона',         slot:'weapon', img:'/images/wep/rn.png', atk:26, critChance:0.06, rarity:'rare'     },
  epic:      { id:'rf4', name:'Клинок теней',           slot:'weapon', img:'/images/wep/en.png', atk:48, critChance:0.12, rarity:'epic'     },
  legendary: { id:'rf5', name:'Клинок героя',           slot:'weapon', img:'/images/wep/ln.png', atk:70, critChance:0.28, rarity:'legendary'},
};
_VIP_WEAPONS.assassin = {
  uncommon:  { id:'as2', name:'Стальной кинжал', slot:'weapon', img:'/images/wep/ud.png', atk:17, critChance:0.06, rarity:'uncommon' },
  rare:      { id:'as3', name:'Кинжал дракона',  slot:'weapon', img:'/images/wep/rd.png', atk:27, critChance:0.10, rarity:'rare'     },
  epic:      { id:'as4', name:'Кинжал теней',    slot:'weapon', img:'/images/wep/ed.png', atk:50, critChance:0.16, rarity:'epic'     },
  legendary: { id:'as5', name:'Кинжал героя',    slot:'weapon', img:'/images/wep/ld.png', atk:74, critChance:0.32, rarity:'legendary'},
};

const _VIP_BP = [
  { id:'bp_hp',       name:'Зелье здоровья',  slot:'buff_potion', img:'/images/potion/hp.png',       rarity:'uncommon', buffType:'hp',       buffDur:600},
  { id:'bp_exp',      name:'Зелье опыта',      slot:'buff_potion', img:'/images/potion/exp.png',      rarity:'uncommon', buffType:'exp',      buffDur:600},
  { id:'bp_gold',     name:'Зелье золота',     slot:'buff_potion', img:'/images/potion/gold.png',     rarity:'uncommon', buffType:'gold',     buffDur:600},
  { id:'bp_regen',    name:'Зелье регена',     slot:'buff_potion', img:'/images/potion/regen.png',    rarity:'uncommon', buffType:'regen',    buffDur:600},
  { id:'bp_atkspeed', name:'Зелье скорости',   slot:'buff_potion', img:'/images/potion/atkspeed.png', rarity:'uncommon', buffType:'atkspeed', buffDur:600},
  { id:'bp_atk',      name:'Зелье атаки',      slot:'buff_potion', img:'/images/potion/atk.png',      rarity:'uncommon', buffType:'atk',      buffDur:600},
];

// ── GRAM Shop ─────────────────────────────────────────────────────────────────
// Plain nominal price — the end-of-season -30% sale that used to apply here
// (for as long as seasonActive() held) was removed at the owner's request.
// This is the authoritative price, charged in gramShopBuy; js/ui.js's own
// pkgPrice mirrors it exactly, for the same reason js/ui.js's copy always
// has: what the client shows and gates "afford" on must match what actually
// gets charged, or a card reads as affordable/priced at one number and the
// purchase bills another.
function pkgPrice(pkg) {
  return pkg.gram;
}
// skillBooks grants skill books for the buyer's OWN class (see charClass
// below) — `random: N` picks N books independently at random (can repeat),
// `each: N` grants N copies of EVERY one of the class's 4 books.
// Every earlier package (pkg1-pkg600, extrapkg1-6, rmat1-3) was removed here
// at the owner's request. A past receipt for any of those ids still shows
// the generic «Пакет» fallback (packageFallbackLbl, js/ui.js), the same way
// an old pkg300 receipt already did before this list ever grew that large —
// which is also why the packages added back below use fresh ids rather than
// reusing one of the retired ones.
//
// Паки pkg1-pkg600, Допы (extrapkg1-6) и наборы Усиления (rmat1-3) снова в
// продаже по просьбе владельца — в прежнем составе и с прежними id, так что
// старые чеки подписываются именем пака. Без распродажи: цена — pkg.gram.
// untilSeasonEnd — только до конца сезона (shopPackOn, shared/definitions.js).
// Три пака, что продавались без них, остаются.
//
// Сезонный билет 5-го сезона — не предметы, а флаг в player_vip
// (grantSeasonTicket): x4 опыт, +60% к дропу, x3 к шансу Liberty и вход в
// сезонные комнаты Фарм-зон, пока идёт сезон. Цена — общая константа.
const _GRAM_SHOP_PKGS = [
  { id:'season_ticket', gram: SEASON_TICKET_GRAM_PRICE, seasonTicket:true },
  { id:'pkg1',   gram:1, untilSeasonEnd:true,   gold:10000,  potions:2,   armor:null,       weapon:null,       bonusSP:0,  skillBooks:null },
  { id:'pkg5',   gram:5, untilSeasonEnd:true,   gold:5000,   potions:10,  armor:'uncommon', weapon:'uncommon', bonusSP:0,  skillBooks:{ random:1 } },
  { id:'pkg10',  gram:20, untilSeasonEnd:true,  gold:7000,   potions:20,  armor:'uncommon', weapon:'uncommon', bonusSP:1,  skillBooks:{ random:5 }, enhance:5, nexum:500 },
  { id:'pkg50',  gram:100, untilSeasonEnd:true, gold:50000,  potions:50,  armor:'rare',     weapon:'rare',     bonusSP:5,  skillBooks:{ each:4 },  boxes:{ box_rare:5 },  enhance:3, nexum:4000 },
  { id:'pkg100', gram:180, untilSeasonEnd:true, gold:100000, potions:100, armor:'rare',     weapon:'rare',     bonusSP:10, skillBooks:{ each:12 }, boxes:{ box_rare:15 }, enhance:8, nexum:10000 },
  // Top tier — the full epic gear set (6 armor slots + the class weapon),
  // both at +8, plus a heavy stack of everything else the smaller packages
  // hand out.
  { id:'pkg600', gram:600, untilSeasonEnd:true, potions:200, armor:'epic', weapon:'epic', bonusSP:20,
    skillBooks:{ each:30 }, boxes:{ box_rare:30, box_uncommon:30 },
    stones:{ bless_stone:30, norm_stone:100, rece:100, recl:50 },
    enhance:8, nexum:20000 },
  // Допы — pet+cloak+artifact+wings+rune (js/ui.js's _SPECIAL_PET_PKGS_UI).
  // No `enhance` on the first five: rarity is the reward, every item comes
  // out at +0. classCloak/classArtifact only exist up to rare, so the top
  // two stay at rare there.
  { id:'extrapkg1', gram:30, untilSeasonEnd:true,  gold:0, potions:0, armor:null, weapon:null, bonusSP:0, skillBooks:null,
    petChoice:'common',   classCloak:'common', classArtifact:'common', wings:'common',   rune:'common' },
  { id:'extrapkg2', gram:65, untilSeasonEnd:true,  gold:0, potions:0, armor:null, weapon:null, bonusSP:0, skillBooks:null,
    petChoice:'uncommon', classCloak:'uncommon', classArtifact:'uncommon', wings:'uncommon', rune:'uncommon' },
  { id:'extrapkg3', gram:220, untilSeasonEnd:true, gold:0, potions:0, armor:null, weapon:null, bonusSP:0, skillBooks:null,
    petChoice:'rare',     classCloak:'rare',   classArtifact:'rare',   wings:'rare',     rune:'rare' },
  { id:'extrapkg4', gram:370, untilSeasonEnd:true, gold:0, potions:0, armor:null, weapon:null, bonusSP:0, skillBooks:null,
    petChoice:'epic',     classCloak:'rare',   classArtifact:'rare',   wings:'rare',     rune:'rare' },
  { id:'extrapkg5', gram:550, untilSeasonEnd:true, gold:0, potions:0, armor:null, weapon:null, bonusSP:0, skillBooks:null,
    petChoice:'epic',     classCloak:'rare',   classArtifact:'rare',   wings:'epic',     rune:'epic' },
  // Админский — a single item, legendary wings, deliberately pre-enhanced.
  { id:'extrapkg6', gram:700, untilSeasonEnd:true, wings:'legendary', enhance:10 },
  // Усиление — pure material packs (the same pkg.boxes/pkg.stones handling;
  // `stones` resolves any CRAFT_MATS id). Id'ы rmat1-3 — со времён
  // Перерождения, они записаны в чеках прошлых покупок.
  { id:'rmat1', gram:25, untilSeasonEnd:true, boxes:{ box_uncommon:10, box_rare:5  }, stones:{ rece:100, recl:30,  norm_stone:20  } },
  { id:'rmat2', gram:40, untilSeasonEnd:true, boxes:{ box_uncommon:20, box_rare:10 }, stones:{ rece:200, recl:60,  norm_stone:40  } },
  { id:'rmat3', gram:80, untilSeasonEnd:true, boxes:{ box_uncommon:50, box_rare:25 }, stones:{ rece:500, recl:150, norm_stone:100 } },
  // 4 активные книги (Q/W/E/R, по 1 каждая) под класс покупателя + оружие
  // uncommon-редкости («зелёное», см. RARITY_COLOR в js/definitions.js) под
  // тот же класс.
  { id:'books_weapon_pkg', gram:5, skillBooks:{ each:1 }, weapon:'uncommon' },
  // Все 6 зелий бафов по 1 штуке + 50 000 золота.
  { id:'potions_gold_pkg', gram:1, potions:1, gold:50000 },
  // Мешок Либерти — раньше выдавал сам бокс liberty_bag (shared/
  // definitions.js BOX_DEF, nexumCost:600/nexumReward:500 через крафт-
  // станцию); теперь начисляет Liberty (nexum) напрямую вместо бокса —
  // `pkg.nexum` кредитуется прямо в buyPackage (server/db/repos/shop.js), без
  // бокса и лишнего инвентарного слота.
  { id:'liberty_bag_pkg', gram:10, nexum:700 },
  // ── Редкие товары ── ограниченное количество (SHOP_LIMITS ниже):
  // stock — штук на ВЕСЬ сервер за сезон, weekly — штук на игрока в неделю
  // (неделя — с понедельника по МСК, seasonWeekKey). Плащ и артефакт —
  // своего класса покупателя.
  { id:'shop_cloak_e',     gram:120, classCloak:'epic',    stock:5 },
  { id:'shop_artifact_e',  gram:120, classArtifact:'epic', stock:5 },
  { id:'shop_rune_w_e',    gram:60,  rune:'epic', runeKinds:['weapon'], stock:5 },
  { id:'shop_rune_a_e',    gram:30,  rune:'epic', runeKinds:['armor'],  stock:5 },
  { id:'shop_star_shards', gram:50,  stones:{ star_shard:5000 }, weekly:1 },
];

// Weapon IDs per class and rarity for the shop (reuses ITEM_DEF entries)
const _SHOP_CLASS_WEAPONS = {
  lev:         { common:'tw1', uncommon:'tw2', rare:'tw3', epic:'tw4' },
  deathknight: { common:'sw1', uncommon:'sw2', rare:'sw3', epic:'sw4' },
  ranger:      { common:'bw1', uncommon:'bw2', rare:'bw3', epic:'bw4' },
  mage:        { common:'st1', uncommon:'st2', rare:'st3', epic:'st4' },
  warlock:     { common:'st1', uncommon:'st2', rare:'st3', epic:'st4' },
  runefighter: { common:'rf1', uncommon:'rf2', rare:'rf3', epic:'rf4' },
  assassin:    { common:'as1', uncommon:'as2', rare:'as3', epic:'as4' },
};
// Armor slot IDs per rarity for the shop
const _SHOP_ARMOR_SETS = {
  common:   ['hm1','ar1','gl1','bt1','rn1','nd1'],
  uncommon: ['hm2','ar2','gl2','bt2','rn2','nd2'],
  rare:     ['hm3','ar3','gl3','bt3','rn3','nd3'],
  epic:     ['hm4','ar4','gl4','bt4','rn4','nd4'],
};
// Wings item id per rarity (ITEM_DEF's wing_c..wing_l) — used by the
// extrapkg1-6 packages' `wings` field, the same way _SHOP_ARMOR_SETS
// resolves `armor`.
const _WING_ID = {
  common: 'wing_c', uncommon: 'wing_u', rare: 'wing_r', epic: 'wing_e', legendary: 'wing_l',
};
// How many NEW inventory slots a package needs, given what the player already
// holds. Mirrors exactly what gramShopBuy grants below — stackables that merge
// into an existing entry cost nothing, everything else is one slot per item.
// Kept next to the package tables so the two can't drift apart.
function _shopNewSlots(pkg, inv, charClass) {
  const has = id => inv.some(i => i && i.id === id);
  const pending = new Set();          // ids this purchase will itself create
  let slots = 0;
  const need = (id, stackable) => {
    if (stackable) {
      if (has(id) || pending.has(id)) return;
      pending.add(id);
    }
    slots++;
  };

  if (pkg.potions > 0) _VIP_BP.forEach(bp => need(bp.id, true));
  if (pkg.armor) (_SHOP_ARMOR_SETS[pkg.armor] || []).forEach(() => slots++);
  if (pkg.weapon) {
    const wepMap = _SHOP_CLASS_WEAPONS[charClass] || _SHOP_CLASS_WEAPONS.lev;
    if (wepMap[pkg.weapon]) slots++;
  }
  if (pkg.skillBooks) {
    const classBooks = CRAFT_MATS.filter(m => m.forClass === charClass && m.skillKey);
    if (pkg.skillBooks.each) classBooks.forEach(bk => need(bk.id, true));
    // `random` picks N books independently, so worst case it touches every one
    else if (pkg.skillBooks.random) classBooks.forEach(bk => need(bk.id, true));
  }
  if (pkg.boxes) Object.keys(pkg.boxes).forEach(boxId => need(boxId, true));
  if (pkg.stones) Object.keys(pkg.stones).forEach(sid => need(sid, true));
  if (pkg.classArtifact) slots++;
  if (pkg.classCloak) slots++;
  if (pkg.petChoice) slots++;
  return slots;
}

const _GRAM_WITHDRAW_FEE_PCT = 0.10;

const _STONE_DEFS = {
  norm_stone:  { id:'norm_stone',  name:'Камень обычной заточки',    img:'/images/norm.png',  slot:'material', rarity:'uncommon' },
  bless_stone: { id:'bless_stone', name:'Камень безопасной заточки', img:'/images/bless.png', slot:'material', rarity:'rare'     },
};

// ── награды VIP 11-15 ───────────────────────────────────────────────────────
// Уникальное оружие (UNIQUE_WEAPONS) своего класса; если у класса его нет,
// идёт обычное классовое оружие той же редкости (таблица ниже — запасной путь).
const _VIP_CLASS_WEAPON = {
  lev:         { epic: 'tw4', legendary: 'tw5' },
  deathknight: { epic: 'sw4', legendary: 'sw5' },
  ranger:      { epic: 'bw4', legendary: 'bw5' },
  mage:        { epic: 'st4', legendary: 'st5' },
  warlock:     { epic: 'st4', legendary: 'st5' },
  runefighter: { epic: 'rf4', legendary: 'rf5' },
  assassin:    { epic: 'as4', legendary: 'as5' },
};
function _vipUniqueWeaponId(charClass, rarity) {
  const uq = UNIQUE_WEAPONS.find(w => w.rarity === rarity && (w.forClass || []).includes(charClass));
  if (uq) return uq.id;
  return (_VIP_CLASS_WEAPON[charClass] || _VIP_CLASS_WEAPON.lev)[rarity];
}
const _VIP_EPIC_PETS = ['pet_groot', 'pet_nerb', 'pet_vilord'];
const _VIP_LEGENDARY_SET = ['hm5', 'ar5', 'gl5', 'bt5', 'rn5', 'nd5'];

function _vipLevelItems(vipLevel, charClass) {
  const wepMap = _VIP_WEAPONS[charClass] || _VIP_WEAPONS.lev;
  const items = [];
  function addStone(id, qty) { if (qty > 0) items.push({ ..._STONE_DEFS[id], qty }); }
  function addBP(qty)        { _VIP_BP.forEach(bp => items.push({ ...bp, qty })); }
  function addWep(rarity, enhance) {
    const w = wepMap[rarity]; if (w) items.push({ ...w, enhance: enhance || 0, qty: 1 });
  }
  function addDef(id, enhance) {
    const d = ITEM_DEF.find(x => x.id === id); if (d) items.push({ ...d, enhance: enhance || 0, qty: 1 });
  }
  function addBox(id, qty) {
    if (qty <= 0) return;
    const b = BOX_DEF.find(x => x.id === id);
    if (b) items.push({ ...b, qty });
  }
  switch (vipLevel) {
    case 2:  addBox('box_uncommon', 3); break;
    case 3:  addStone('bless_stone', 2); addBox('box_uncommon', 5); break;
    case 4:  addStone('bless_stone', 5); addBP(10); addBox('box_rare', 2); addBox('box_uncommon', 3); break;
    case 5:  addStone('bless_stone', 7); addBP(10); addBox('box_rare', 5); break;
    case 6:  addWep('uncommon', 8); addStone('bless_stone', 7); addBP(10); addBox('box_rare', 10); break;
    case 7:  addWep('rare', 8); addStone('norm_stone', 20); addStone('bless_stone', 10); addBox('box_rare', 15); break;
    case 8:  addWep('epic', 1); addBP(50); addStone('norm_stone', 50); addStone('bless_stone', 30); addBox('box_rare', 20); break;
    case 9:  addWep('epic', 8); addBP(80); addStone('norm_stone', 70); addStone('bless_stone', 30); addBox('box_rare', 25); break;
    case 10: addWep('legendary', 0); addBP(100); addStone('norm_stone', 100); addStone('bless_stone', 100); addBox('box_rare', 30); break;
    // 11 — уникальное эпическое оружие +0, 12 — эпические крылья, 13 — эпический
    // питомец (случайный из трёх), 14 — легендарный сет из шести вещей,
    // 15 — уникальное легендарное оружие.
    case 11: addDef(_vipUniqueWeaponId(charClass, 'epic'), 0); addBP(120); addStone('norm_stone', 120); addStone('bless_stone', 120); addBox('box_rare', 35); break;
    case 12: addDef('wing_e'); addBP(150); addStone('norm_stone', 150); addStone('bless_stone', 150); addBox('box_rare', 40); break;
    case 13: addDef(_VIP_EPIC_PETS[Math.floor(Math.random() * _VIP_EPIC_PETS.length)]); addBP(180); addStone('norm_stone', 180); addStone('bless_stone', 180); addBox('box_rare', 45); break;
    case 14: _VIP_LEGENDARY_SET.forEach(id => addDef(id)); addBP(200); addStone('norm_stone', 200); addStone('bless_stone', 200); addBox('box_rare', 50); break;
    case 15: addDef(_vipUniqueWeaponId(charClass, 'legendary'), 0); addBP(250); addStone('norm_stone', 250); addStone('bless_stone', 250); addBox('box_rare', 60); break;
    default: break;
  }
  return items;
}

function _vipGoldReward(vipLevel) {
  if (vipLevel === 7) return 10000;
  if (vipLevel === 8) return 20000;
  return 0;
}

module.exports = {
  _VIP_WEAPONS, _VIP_BP,
  pkgPrice, _GRAM_SHOP_PKGS,
  _SHOP_CLASS_WEAPONS, _SHOP_ARMOR_SETS, _WING_ID, _shopNewSlots,
  _GRAM_WITHDRAW_FEE_PCT, _STONE_DEFS, _vipLevelItems, _vipGoldReward,
};
