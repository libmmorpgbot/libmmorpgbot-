'use strict';
// ── The GRAM shop, the starter kit, referrals ───────────────────────────────
// Three places where a package of items is handed over for something the
// player paid, and all three had the same shape in the build this replaces:
// clone the session's inventory array, mutate the clone, check whether the
// result still fits, spend the balance, then commit the clone — with a
// cross-session branch and a manual refund for the case where the account had
// reconnected somewhere else in between.
//
// The change here is not that the transaction removes the refund path, though
// it does. It is that the GRANT IS BUILT AS DATA FIRST.
//
// `_packageContents` returns a plain list of { itemId, qty, enhance } and
// touches nothing. The room check then asks a precise question — do these
// exact rows fit — rather than the old `_shopNewSlots`, which re-derived the
// slot count from the package definition a second time, in a second function,
// using its own copy of the stacking rules. Two derivations of the same number
// is two things to keep in agreement, and they disagreed: `random` skill books
// were counted as if they might touch every book in the class, so a package
// that needed three slots was refused unless twenty were free.
//
// Random books are also rolled ONCE, in the list, rather than counted one way
// and granted another.

const crypto = require('crypto');
const { query } = require('../index');
const items = require('./items');
const money = require('./money');
const players = require('./players');
const progression = require('./progression');
const { refLink } = require('../../security');
const {
  ITEM_DEF, CRAFT_MATS, BOX_DEF, STARTER_BONUS, NEWBIE_BUFF, NEWBIE_BUFF_LAUNCH_AT, MAIL_BONUS,
  SEASON_TICKET_BONUS, TECH_BONUS, SEASON_TICKET_SEASON, CP_POTION, CP_POTION_CAP,
  seasonActive, seasonTicketPeriodOn, shopPackOn, mailBonusOn, seasonShopPoints, rollRuneStats,
  SEASON_NUMBER, seasonWeekKey,
} = require('../../../shared/definitions');
const {
  _VIP_BP, pkgPrice, _GRAM_SHOP_PKGS, _SHOP_CLASS_WEAPONS, _SHOP_ARMOR_SETS, _WING_ID, _STONE_DEFS,
} = require('../../shop');

class ShopError extends Error {
  constructor(code, msg) { super(msg); this.code = code; this.userMessage = msg; }
}
const err = (code, msg) => { throw new ShopError(code, msg); };
const pick = list => list[crypto.randomInt(list.length)];

// Same source and wrapper as repos/runes.js's craftRune — a granted rune is
// worth real money exactly like a crafted one, so its stats are rolled from
// crypto here too, never Math.random.
const RAND_MAX = 2 ** 30;
function _rand() { return crypto.randomInt(RAND_MAX) / RAND_MAX; }

// ── what a package actually contains ────────────────────────────────────────
// One list, rolled once. Everything downstream — the room check, the grant,
// the answer to the client — reads this and only this.
function _packageContents(pkg, charClass, chosenPet) {
  const out = [];
  const add = (itemId, qty = 1, enhance = 0, rune = null) => {
    if (itemId) out.push({ itemId, qty, enhance, rune });
  };
  const enh = pkg.enhance || 0;

  if (pkg.potions > 0) for (const bp of _VIP_BP) add(bp.id, pkg.potions);

  if (pkg.armor) for (const id of (_SHOP_ARMOR_SETS[pkg.armor] || [])) add(id, 1, enh);

  if (pkg.weapon) {
    const wepMap = _SHOP_CLASS_WEAPONS[charClass] || _SHOP_CLASS_WEAPONS.lev;
    add(wepMap[pkg.weapon], 1, enh);
  }

  if (pkg.classArtifact) {
    const d = ITEM_DEF.find(x => x.slot === 'artifact' && x.rarity === pkg.classArtifact
      && x.forClass && x.forClass.includes(charClass));
    if (d) add(d.id, 1, enh);
  }
  if (pkg.classCloak) {
    const d = ITEM_DEF.find(x => x.slot === 'cloak' && x.rarity === pkg.classCloak
      && x.forClass && x.forClass.includes(charClass));
    if (d) add(d.id, 1, enh);
  }
  if (chosenPet) add(chosenPet.id, 1, enh);

  if (pkg.wings) {
    const wid = _WING_ID[pkg.wings];
    if (wid) add(wid, 1, enh);
  }
  // A rune needs rolled content (player_items.rune) exactly like a crafted
  // one — see repos/runes.js's craftRune — so it can't just be an itemId in
  // this list. One armor-kind and one weapon-kind rune, at the package's
  // rarity, each rolled independently.
  if (pkg.rune) {
    for (const kind of (pkg.runeKinds || ['armor', 'weapon'])) {
      const itemId = `rune_${kind}_${pkg.rune}`;
      if (!ITEM_DEF.some(d => d.id === itemId)) continue;
      const stats = rollRuneStats(kind, pkg.rune, _rand);
      if (stats.length) add(itemId, 1, 0, { stats });
    }
  }

  if (pkg.skillBooks) {
    const classBooks = CRAFT_MATS.filter(m => m.forClass === charClass && m.skillKey);
    if (pkg.skillBooks.each) for (const b of classBooks) add(b.id, pkg.skillBooks.each);
    else if (pkg.skillBooks.random && classBooks.length) {
      // Rolled here, once. crypto rather than Math.random: which book a player
      // gets decides whether the package was worth its price.
      for (let i = 0; i < pkg.skillBooks.random; i++) add(pick(classBooks).id, 1);
    }
  }

  if (pkg.boxes) {
    for (const [boxId, qty] of Object.entries(pkg.boxes)) {
      if (BOX_DEF.find(b => b.id === boxId)) add(boxId, qty);
    }
  }
  if (pkg.stones) {
    for (const [sid, qty] of Object.entries(pkg.stones)) {
      if (_STONE_DEFS[sid] || CRAFT_MATS.find(m => m.id === sid)) add(sid, qty);
    }
  }
  return out;
}

// Would this whole list fit? Asked against the database, and asked about the
// list rather than about the package — a stackable the player already has
// costs no slot, and two entries of the same stackable cost one between them.
async function _roomForAll(db, playerId, list) {
  const { rows } = await query(db, `
    SELECT
      (SELECT count(*) FROM player_items WHERE player_id = $1 AND container = 'inventory') AS used,
      COALESCE((SELECT array_agg(DISTINCT item_id) FROM player_items
                 WHERE player_id = $1 AND container = 'inventory'), '{}') AS held`,
    [playerId]);
  const held = new Set(rows[0].held || []);
  const stackable = new Map();
  for (const it of list) {
    if (stackable.has(it.itemId)) continue;
    stackable.set(it.itemId, null);
  }
  const { rows: cat } = await query(db,
    'SELECT item_id, stackable FROM item_catalog WHERE item_id = ANY($1::text[])',
    [[...stackable.keys()]]);
  for (const c of cat) stackable.set(c.item_id, c.stackable);

  let need = 0;
  const willCreate = new Set();
  for (const it of list) {
    const st = stackable.get(it.itemId);
    if (st === null || st === undefined) continue;              // unknown id, dropped below
    if (st) {
      if (held.has(it.itemId) || willCreate.has(it.itemId)) continue;
      willCreate.add(it.itemId);
    }
    need++;
  }
  const { SERVER_INV_MAX } = require('../../anticheat');
  return { fits: Number(rows[0].used) + need <= SERVER_INV_MAX, need, used: Number(rows[0].used) };
}

async function _grantAll(db, playerId, list) {
  const granted = [];
  for (const it of list) {
    const rowId = await items.add(db, playerId, it.itemId,
      { qty: it.qty, enhance: it.enhance, source: 'shop', sourceRef: it.itemId, rune: it.rune || null });
    if (rowId === null) err('no_room', 'Инвентарь полон');
    granted.push({ ...it, rowId });
  }
  return granted;
}

// ── ограниченные товары ─────────────────────────────────────────────────────
// pkg.stock — штук на весь сервер за сезон, pkg.weekly — штук на игрока в
// неделю. Счётчики — строки kv; «взять одну» — условный upsert в транзакции
// покупки, так что две одновременные покупки последней штуки не пройдут
// обе, а отказ в оплате откатывает и счётчик.
const _stockKey  = pkg => `shop_stock:s${SEASON_NUMBER}:${pkg.id}`;
const _weeklyKey = (pkg, playerId) => `shop_weekly:${seasonWeekKey()}:${pkg.id}:${playerId}`;
async function _takeLimited(db, key, max) {
  const { rows } = await query(db, `
    INSERT INTO kv (key, value) VALUES ($1, '1')
    ON CONFLICT (key) DO UPDATE SET value = ((kv.value)::int + 1)::text, updated_at = now()
     WHERE (kv.value)::int < $2
    RETURNING value`, [key, max]);
  return rows.length > 0;
}
// Что осталось — для витрины: { stock: {id: left}, weekly: {id: leftForMe} }.
async function limitsOf(db, playerId) {
  const lim = _GRAM_SHOP_PKGS.filter(p => p.stock || p.weekly);
  const keys = lim.flatMap(p => [p.stock ? _stockKey(p) : null, p.weekly ? _weeklyKey(p, playerId) : null]).filter(Boolean);
  const { rows } = await query(db, 'SELECT key, value FROM kv WHERE key = ANY($1::text[])', [keys]);
  const used = new Map(rows.map(r => [r.key, Number(r.value) || 0]));
  const stock = {}, weekly = {};
  for (const p of lim) {
    if (p.stock) stock[p.id] = { left: Math.max(0, p.stock - (used.get(_stockKey(p)) || 0)), max: p.stock };
    if (p.weekly) weekly[p.id] = { left: Math.max(0, p.weekly - (used.get(_weeklyKey(p, playerId)) || 0)), max: p.weekly };
  }
  return { stock, weekly };
}

// ── GRAM shop ───────────────────────────────────────────────────────────────
async function buyPackage(db, playerId, pkgId, petId) {
  const pkg = _GRAM_SHOP_PKGS.find(p => p.id === pkgId);
  if (!pkg) err('bad_pkg', 'Пакет не найден');
  if (!shopPackOn(pkg)) err('pack_ended', 'Этот пак продавался до конца сезона');

  await items.lockPlayer(db, playerId);
  const prog = await players.progressOf(db, playerId);
  const charClass = prog.charClass || 'lev';

  // A status flag, not a consumable: a second purchase would spend GRAM for
  // nothing. Read from the database rather than from a session field that is
  // loaded at login and hoped to be current.
  const vip = await progression.vipOf(db, playerId);
  if (pkg.seasonTicket && vip.seasonTicket) err('have_ticket', 'Сезонный билет уже куплен');
  if (pkg.seasonTicket && !seasonTicketPeriodOn()) err('ticket_ended', 'Сезон закончился — билет больше не продаётся');

  let chosenPet = null;
  if (pkg.petChoice) {
    chosenPet = ITEM_DEF.find(d => d.id === petId && d.slot === 'pet' && d.rarity === pkg.petChoice);
    if (!chosenPet) err('no_pet', 'Выберите питомца');
  }

  const list = _packageContents(pkg, charClass, chosenPet);
  const room = await _roomForAll(db, playerId, list);
  if (!room.fits) {
    const { SERVER_INV_MAX } = require('../../anticheat');
    err('no_room', `Нужно ${room.need} свободных мест в инвентаре (занято ${room.used}/${SERVER_INV_MAX})`);
  }

  // Лимиты — до оплаты, в той же транзакции: не прошла оплата — счётчик
  // откатится вместе с ней.
  if (pkg.weekly && !await _takeLimited(db, _weeklyKey(pkg, playerId), pkg.weekly)) {
    err('weekly_limit', 'Этот товар можно купить раз в неделю — загляните с понедельника');
  }
  if (pkg.stock && !await _takeLimited(db, _stockKey(pkg), pkg.stock)) {
    err('sold_out', 'Товар закончился — все штуки на сервере уже раскуплены в этом сезоне');
  }

  const price = pkgPrice(pkg);
  const paid = await money.spend(db, playerId, 'gram', price, {
    reason: 'gram_shop', refType: 'package', refId: pkg.id,
    idemKey: `gram_shop:${playerId}:${pkg.id}:${crypto.randomUUID()}`,
  });
  if (!paid) err('no_gram', 'Недостаточно GRAM');

  const granted = await _grantAll(db, playerId, list);

  if (pkg.gold > 0) {
    await money.credit(db, playerId, 'gold', pkg.gold, {
      reason: 'gram_shop', refType: 'package', refId: pkg.id,
      idemKey: `gram_shop_gold:${playerId}:${pkg.id}:${crypto.randomUUID()}`,
    });
  }
  if (pkg.nexum > 0) {
    await money.credit(db, playerId, 'nexum', pkg.nexum, {
      reason: 'gram_shop', refType: 'package', refId: pkg.id,
      idemKey: `gram_shop_nexum:${playerId}:${pkg.id}:${crypto.randomUUID()}`,
    });
  }
  if (pkg.bonusSP > 0) {
    await query(db, 'UPDATE player_progress SET bonus_sp = bonus_sp + $2 WHERE player_id = $1',
      [playerId, pkg.bonusSP]);
  }
  if (pkg.seasonTicket) await progression.grantSeasonTicket(db, playerId);

  // The purchase counts toward VIP, and toward the season, exactly as before —
  // but inside the same transaction, so a package cannot be paid for without
  // its VIP progress or vice versa.
  const vipAfter = await progression.addVipSpend(db, playerId, price);

  let seasonPoints = 0;
  if (seasonActive()) {
    const pts = seasonShopPoints ? seasonShopPoints(price) : 0;
    if (pts > 0) { await progression.addSeasonPoints(db, playerId, pts); seasonPoints = pts; }
  }

  return {
    pkgId: pkg.id, price, granted, gold: pkg.gold || 0, nexum: pkg.nexum || 0,
    bonusSP: pkg.bonusSP || 0, seasonTicket: !!pkg.seasonTicket,
    vip: vipAfter, seasonPoints, gramLeft: paid.balance,
  };
}

// ── starter kit ─────────────────────────────────────────────────────────────
// Once per account, and the once-ness is a conditional UPDATE rather than a
// read followed by a write. Two taps, two sockets, a reconnect mid-grant: they
// all race on the same row and exactly one of them matches.
//
// The claim is recorded BEFORE the grant, deliberately and unchanged from the
// old handler: a duplicated kit is worse than a lost one. What is new is that
// it cannot be lost either — a failure below rolls the flag back with it.
async function claimStarterBonus(db, playerId) {
  await items.lockPlayer(db, playerId);
  const prog = await players.progressOf(db, playerId);
  const charClass = prog.charClass || 'lev';

  const wepMap = _SHOP_CLASS_WEAPONS[charClass] || _SHOP_CLASS_WEAPONS.lev;
  const list = [];
  for (const id of (_SHOP_ARMOR_SETS[STARTER_BONUS.gearRarity] || [])) list.push({ itemId: id, qty: 1, enhance: 0 });
  const wep = wepMap[STARTER_BONUS.gearRarity] || wepMap.common;
  if (wep) list.push({ itemId: wep, qty: 1, enhance: 0 });
  for (const bp of _VIP_BP) list.push({ itemId: bp.id, qty: STARTER_BONUS.buffPotions, enhance: 0 });

  const room = await _roomForAll(db, playerId, list);
  if (!room.fits) {
    const { SERVER_INV_MAX } = require('../../anticheat');
    err('no_room', `Нужно ${room.need} свободных мест в инвентаре (занято ${room.used}/${SERVER_INV_MAX})`);
  }

  const { rowCount } = await query(db, `
    UPDATE player_progress SET starter_bonus_claimed = true
     WHERE player_id = $1 AND NOT starter_bonus_claimed`, [playerId]);
  if (!rowCount) err('already', 'Набор новичка уже получен');

  const granted = await _grantAll(db, playerId, list);

  // Healing potions go to the bag, not the inventory — 300 of them would be
  // twice the whole inventory.
  if (STARTER_BONUS.hpPotions > 0) {
    await query(db, `
      UPDATE player_progress
         SET potion_bag = jsonb_set(potion_bag, ARRAY[$2::text],
               to_jsonb(LEAST(999, COALESCE((potion_bag->>$2)::int, 0) + $3::int)))
       WHERE player_id = $1`, [playerId, STARTER_BONUS.hpPotionId, STARTER_BONUS.hpPotions]);
  }

  // «Награда новичка» — written straight into buffs, the same column
  // useBuffPotion writes a drunk potion into, just for NEWBIE_BUFF.dur seconds
  // and with no potion to remove first.
  //
  // Gated on players.created_at, not just "reached this line": the kit itself
  // stays available to every account that has not claimed it yet (old players
  // who simply never pressed «Бонус» included), but the buff is the part that
  // shipped for NEW players specifically — an account registered before
  // NEWBIE_BUFF_LAUNCH_AT gets the kit as always and no buff. The EXISTS makes the UPDATE itself a no-op for an old account
  // rather than a second query deciding whether to run it — one round trip,
  // and nothing to race.
  const { rowCount: buffGranted } = await query(db, `
    UPDATE player_progress
       SET buffs = jsonb_set(buffs, ARRAY[$2], to_jsonb($3::bigint), true)
     WHERE player_id = $1
       AND EXISTS (
         SELECT 1 FROM players WHERE id = $1 AND created_at >= $4::timestamptz
       )`, [playerId, NEWBIE_BUFF.type, Date.now() + NEWBIE_BUFF.dur * 1000, NEWBIE_BUFF_LAUNCH_AT]);

  return {
    granted, hpPotions: STARTER_BONUS.hpPotions, charClass,
    buff: buffGranted ? NEWBIE_BUFF : null,
  };
}

// ── письмо ──────────────────────────────────────────────────────────────────
// Одна из двух наград MAIL_BONUS, один раз на аккаунт, и выбор между ними —
// не выбор игрока. Сезонный билет читается ЗДЕСЬ, из player_vip, а не
// принимается от клиента: клиентский `_seasonTicketActive` рисует панель, и
// доверять ему выдачу значило бы отдать более щедрую награду любому, кто
// пришлёт mailBonusClaim с подделанным флагом.
//
// Действует только пока идёт 3-й сезон — seasonActive() проверяется первым,
// до блокировки строки: письмо, закрытое сезоном, не должно даже занимать
// место в очереди на запись.
//
// Флаг — player_progress.mail_bonus2_claimed (миграция 030), не старый
// mail_bonus_claimed: это новый набор наград, не связанный с прошлым
// письмом, и тот, кто уже забирал старое, должен увидеть кнопку снова.
//
// Порядок тот же, что у набора новичка, и по той же причине: флаг ставится
// условным UPDATE до выдачи, потому что задвоенная награда хуже потерянной, —
// а потерянной она быть не может, транзакция откатит флаг вместе с выдачей.
async function claimMailBonus(db, playerId) {
  if (!mailBonusOn()) err('season_over', 'Сезон завершён');
  await items.lockPlayer(db, playerId);
  const vip = await progression.vipOf(db, playerId);
  const hasTicket = !!vip.seasonTicket;
  const tier = hasTicket ? MAIL_BONUS.ticket : MAIL_BONUS.free;

  const list = [];
  for (const bp of _VIP_BP) list.push({ itemId: bp.id, qty: tier.buffPotions, enhance: 0 });
  for (const [id, qty] of Object.entries(tier.mats || {})) list.push({ itemId: id, qty, enhance: 0 });
  for (const [id, qty] of Object.entries(tier.boxes || {})) list.push({ itemId: id, qty, enhance: 0 });
  if (tier.wing) list.push({ itemId: tier.wing, qty: 1, enhance: 0 });

  const room = await _roomForAll(db, playerId, list);
  if (!room.fits) {
    const { SERVER_INV_MAX } = require('../../anticheat');
    err('no_room', `Нужно ${room.need} свободных мест в инвентаре (занято ${room.used}/${SERVER_INV_MAX})`);
  }

  const { rowCount } = await query(db, `
    UPDATE player_progress SET mail_bonus2_claimed = true
     WHERE player_id = $1 AND NOT mail_bonus2_claimed`, [playerId]);
  if (!rowCount) err('already', 'Письмо уже получено');

  const granted = await _grantAll(db, playerId, list);
  return { granted, seasonTicket: hasTicket };
}

// ── мешок за APK ────────────────────────────────────────────────────────────
// Кнопка «APK» под «Морозом»: нажал «Скачать» — Мешок Либерти (liberty_bag),
// один раз на аккаунт. Флаг — player_progress.apk_bonus_claimed (миграция
// 066), ставится условным UPDATE до выдачи, как у набора и письма.
const APK_BONUS_ITEM = 'liberty_bag';
async function claimApkBonus(db, playerId) {
  const { hasColumn } = require('../index');
  if (!await hasColumn('player_progress', 'apk_bonus_claimed')) err('closed', 'Награда временно недоступна');
  await items.lockPlayer(db, playerId);
  const list = [{ itemId: APK_BONUS_ITEM, qty: 1, enhance: 0 }];
  const room = await _roomForAll(db, playerId, list);
  if (!room.fits) {
    const { SERVER_INV_MAX } = require('../../anticheat');
    err('no_room', `Нужно ${room.need} свободное место в инвентаре (занято ${room.used}/${SERVER_INV_MAX})`);
  }
  const { rowCount } = await query(db, `
    UPDATE player_progress SET apk_bonus_claimed = true
     WHERE player_id = $1 AND NOT apk_bonus_claimed`, [playerId]);
  if (!rowCount) err('already', 'Мешок за APK уже получен');
  const granted = await _grantAll(db, playerId, list);
  return { granted };
}

// ── бонус сезонного билета ──────────────────────────────────────────────────
// SEASON_TICKET_BONUS, один раз на аккаунт за сезон, только владельцу билета
// ЭТОГО сезона и только по кнопке «Забрать» (seasonBonusClaim). Билет
// читается здесь, из player_vip, — клиент присылает только просьбу.
//
// Отметка — строка kv `season_bonus:<сезон>:<игрок>`, вставляется условно ДО
// выдачи, в той же транзакции: задвоенная награда хуже потерянной, а
// потерянной она быть не может — откат снимет отметку вместе с выдачей.
// Liberty идёт в журнал денег с тем же ключом идемпотентности, предметы — в
// журнал предметов через items.add, банки ЦП — в сумку зелий.
function _seasonBonusKey(playerId) { return `season_bonus:${SEASON_TICKET_SEASON}:${playerId}`; }

async function seasonBonusAvailable(db, playerId) {
  const vip = await progression.vipOf(db, playerId);
  if (!vip.seasonTicket) return false;
  const { rows } = await query(db, 'SELECT 1 FROM kv WHERE key = $1', [_seasonBonusKey(playerId)]);
  return rows.length === 0;
}

async function claimSeasonBonus(db, playerId) {
  await items.lockPlayer(db, playerId);
  const vip = await progression.vipOf(db, playerId);
  if (!vip.seasonTicket) err('no_ticket', 'Бонус — для владельцев сезонного билета');
  const key = _seasonBonusKey(playerId);

  const B = SEASON_TICKET_BONUS;
  const list = [{ itemId: 'star_shard', qty: B.shards, enhance: 0 }];
  for (const bp of _VIP_BP) list.push({ itemId: bp.id, qty: B.buffPotions, enhance: 0 });
  const room = await _roomForAll(db, playerId, list);
  if (!room.fits) {
    const { SERVER_INV_MAX } = require('../../anticheat');
    err('no_room', `Нужно ${room.need} свободных мест в инвентаре (занято ${room.used}/${SERVER_INV_MAX})`);
  }

  const { rowCount } = await query(db,
    'INSERT INTO kv (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', [key, String(Date.now())]);
  if (!rowCount) err('already', 'Бонус сезонного билета уже получен');

  const granted = await _grantAll(db, playerId, list);
  await money.credit(db, playerId, 'nexum', B.nexum, {
    reason: 'season_bonus', refType: 'season', refId: String(SEASON_TICKET_SEASON), idemKey: key,
  });
  await query(db, `
    UPDATE player_progress
       SET potion_bag = jsonb_set(potion_bag, ARRAY[$2::text],
             to_jsonb(LEAST($4::int, COALESCE((potion_bag->>$2)::int, 0) + $3::int)))
     WHERE player_id = $1`, [playerId, CP_POTION.id, B.cpPotions, CP_POTION_CAP]);
  return { granted, nexum: B.nexum, shards: B.shards, buffPotions: B.buffPotions, cpPotions: B.cpPotions };
}

// ── награда за технические работы ───────────────────────────────────────────
// TECH_BONUS: по TECH_BONUS.buffPotions банок каждого бафа и TECH_BONUS.snowflakes
// снежинок, один раз на аккаунт, по кнопке «Забрать» (techBonusClaim).
// Отметка — строка kv `tech_bonus:<id>:<игрок>`, вставляется условно ДО
// выдачи, в той же транзакции, как у бонуса билета: двойной выдачи не будет,
// а потерянной награда не станет — откат снимет отметку вместе с выдачей.
// Снежинки — в рюкзак, как обычный предмет: в рейтинг «Мороза» и очки сезона
// они не идут (это не заработано).
function _techBonusKey(playerId) { return `tech_bonus:${TECH_BONUS.id}:${playerId}`; }

async function techBonusAvailable(db, playerId) {
  if (!TECH_BONUS) return false;
  const { rows } = await query(db, 'SELECT 1 FROM kv WHERE key = $1', [_techBonusKey(playerId)]);
  return rows.length === 0;
}

async function claimTechBonus(db, playerId) {
  if (!TECH_BONUS) err('closed', 'Награды нет');
  await items.lockPlayer(db, playerId);
  const B = TECH_BONUS;
  const list = B.buffPotions > 0 ? _VIP_BP.map(bp => ({ itemId: bp.id, qty: B.buffPotions, enhance: 0 })) : [];
  if (B.snowflakes > 0) list.push({ itemId: 'snowflake', qty: B.snowflakes, enhance: 0 });
  for (const [itemId, qty] of Object.entries(B.mats || {})) if (qty > 0) list.push({ itemId, qty, enhance: 0 });
  const room = await _roomForAll(db, playerId, list);
  if (!room.fits) {
    const { SERVER_INV_MAX } = require('../../anticheat');
    err('no_room', `Нужно ${room.need} свободных мест в инвентаре (занято ${room.used}/${SERVER_INV_MAX})`);
  }
  const { rowCount } = await query(db,
    'INSERT INTO kv (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', [_techBonusKey(playerId), String(Date.now())]);
  if (!rowCount) err('already', 'Награда уже получена');
  const granted = await _grantAll(db, playerId, list);
  return { granted, buffPotions: B.buffPotions, snowflakes: B.snowflakes, mats: { ...(B.mats || {}) } };
}

// ── referrals ───────────────────────────────────────────────────────────────
// Who this player brought in, and what each of them has earned them. The bonus
// is 5% of every confirmed deposit those friends made — read from gram_tx,
// which is the record of what was actually credited, rather than recomputed

// from a running total nobody reconciles.
async function referralsOf(db, playerId) {
  const { rows: me } = await query(db, 'SELECT telegram_id FROM players WHERE id = $1', [playerId]);
  if (!me.length) return { friends: [], refLink: null };
  const tg = me[0].telegram_id;

  // `t.type`, not `t.kind`, and 'confirmed', not 'credited'. Both were wrong,
  // and the second would have raised even after fixing the first —
  // gram_tx_status_t has no 'credited' member, so the comparison is not a
  // filter that matches nothing, it is an invalid enum literal.
  //
  // The whole referral panel was one 42703 away from ever rendering, and the
  // error went to 'gramError' where the client shows it as a toast: a player
  // opening their invites saw a server error and nothing else.
  const { rows } = await query(db, `
    SELECT p.username, pr.lvl,
           COALESCE(ROUND(SUM(t.amount) FILTER (
             WHERE t.type = 'deposit' AND t.status = 'confirmed') * 0.05, 2), 0) AS bonus
      FROM players p
      LEFT JOIN player_progress pr ON pr.player_id = p.id
      LEFT JOIN gram_tx t ON t.player_id = p.id
     WHERE p.referred_by = $1
     GROUP BY p.id, p.username, pr.lvl
     ORDER BY bonus DESC, p.username`, [tg]);

  // The same builder authOk uses, not a second copy of the string. This reply
  // arrives AFTER authOk and the panel overwrites the link with whatever is in
  // it, so the copy here is the one players actually send to their friends —
  // and it was the one still pointing at ?start=, the form nothing in this
  // build can read. See refLink() in server/security.js.
  return {
    // lvl — уровень персонажа друга; null, пока тот не создал персонажа.
    friends: rows.map(r => ({ username: r.username, lvl: r.lvl == null ? null : Number(r.lvl), bonus: Number(r.bonus) })),
    refLink: refLink(tg),
  };
}

module.exports = {
  buyPackage, limitsOf, claimStarterBonus, claimMailBonus, claimApkBonus, seasonBonusAvailable, claimSeasonBonus, techBonusAvailable, claimTechBonus, referralsOf,
  _packageContents, _roomForAll, ShopError,
};
