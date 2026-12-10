'use strict';
// ── Potions, buffs, teleport stones, world drops ────────────────────────────
// The last four paths by which an item or a stat changes hands. Each one was a
// place the client could be trusted a little, and "a little" is what the whole
// migration exists to remove.
//
// The pattern repeats from the other repositories and is worth naming once
// more: the client says WHICH thing to use, never WHAT USING IT DOES. It sends
// a row id or a potion id; the effect — how much HP, how long the buff, what
// the drop contains — is read from the catalog on this side.

const crypto = require('crypto');
const { query } = require('../index');
const items = require('./items');
const money = require('./money');
const {
  ITEM_DEF, POTION_CAP, CP_POTION, CP_POTION_CAP, TELEPORT_CAST_MS, TELEPORT_STONE_PRICE, MERCHANT_SHOP,
  codexSetById, codexItemMeetsReq, codexTotalBonus,
  gemCodexEntry, gemCodexCount, gemCodexMax, gemCodexItem, GEM_CODEX_KEY,
} = require('../../../shared/definitions');

class UseError extends Error {
  constructor(code, msg) { super(msg); this.code = code; this.userMessage = msg; }
}
const err = (code, msg) => { throw new UseError(code, msg); };

const HP_POTIONS = new Map(ITEM_DEF.filter(d => d.slot === 'use').map(d => [d.id, d]));
const BUFF_POTIONS = new Map(ITEM_DEF.filter(d => d.slot === 'buff_potion').map(d => [d.id, d]));

// ── HP potions ──────────────────────────────────────────────────────────────
// The heal amount comes from the catalog, not the request. The old handler
// took an `amount` from the client and a non-numeric one produced hp = NaN —
// which compares false against every threshold, so the player became
// effectively immortal. There is no amount to send here.
//
// maxHp is read through the stats repository so the cap is the same number
// combat uses; taking it from anywhere else is how a heal ends up able to
// exceed the health bar it is drawn against.
// ── the potion bag ──────────────────────────────────────────────────────────
// Healing potions are NOT inventory rows. They live in player_progress.
// potion_bag, a jsonb map of id -> count, and that is not a leftover from the
// old save blob — it is load-bearing. POTION_CAP is 999 and pt1 is not
// stackable, so as rows a full bag would be 999 of the player's 150 inventory
// slots. The HUD, the shop's cap and the quick-use key all read the bag.
//
// The first version of this file spent potions with items.removeQty, against
// the inventory. Nothing there ever held one: the ETL carries potion_bag
// across as potion_bag, and the merchant fills the same map. So every migrated
// player would have opened the game with a visibly full potion bag and a heal
// key that answered "Нет такого зелья" — the potions were never lost, they
// were just being looked for in the wrong place.
//
// Both statements below are single UPDATEs with the arithmetic in SQL. Reading
// the map, changing it in JavaScript and writing it back would lose a
// concurrent purchase to the last writer.
async function potionBagOf(db, playerId) {
  const { rows } = await query(db,
    'SELECT potion_bag FROM player_progress WHERE player_id = $1', [playerId]);
  return rows.length ? (rows[0].potion_bag || {}) : {};
}

async function usePotion(db, playerId, potionId, liveHp = null) {
  const def = HP_POTIONS.get(potionId);
  if (!def) err('bad_potion', 'Неизвестное зелье');

  // ПЕРВЫМ. Не ради самой блокировки — потион_баг и так меняется одним
  // оператором, — а ради ПОРЯДКА. Всё остальное в проекте берёт строку игрока
  // до player_progress; эта функция начиналась с UPDATE player_progress и
  // потому шла навстречу killReward. PostgreSQL видел цикл и убивал одну из
  // транзакций: «deadlock detected» в usePotion и в killReward одновременно,
  // у одного и того же игрока, с точностью до секунды.
  await items.lockPlayer(db, playerId);

  // The decrement and the "do you have one" check are the same statement, so
  // two heal keys pressed together cannot both spend the last potion.
  const { rows } = await query(db, `
    UPDATE player_progress
       SET potion_bag = jsonb_set(potion_bag, ARRAY[$2::text],
             to_jsonb(COALESCE((potion_bag->>$2)::int, 0) - 1))
     WHERE player_id = $1 AND COALESCE((potion_bag->>$2)::int, 0) >= 1
    RETURNING COALESCE((potion_bag->>$2)::int, 0) AS left`, [playerId, potionId]);
  if (!rows.length) err('no_potion', 'Нет такого зелья');

  const stats = require('./stats');
  const st = await stats.of(db, playerId);
  if (!st) err('no_player', 'Игрок не найден');

  // ── от чего лечим ────────────────────────────────────────────────────────
  // От HP В КОМНАТЕ, а не из player_progress: эта колонка обновляется раз в
  // двадцать секунд, и лечение от неё — это и есть «то сразу фулл хп делают,
  // то не делают». Разбор целиком — в комментарии над функцией.
  //
  // Значение приходит от вызывающего и клиенту не принадлежит: обработчик
  // читает его из s.room, то есть из собственной памяти сервера. Клиент
  // по-прежнему сообщает только КАКОЕ зелье.
  //
  // Запасной путь — сохранённое hp — оставлен для вызова без комнаты (игрок
  // между этажами, тест). Он не хуже прежнего поведения, но и не лучше, поэтому
  // это именно запасной путь, а не равноправная ветка.
  const base = Number.isFinite(liveHp)
    ? Math.max(0, Math.min(st.maxHp, liveHp))
    : st.hp;
  // ЦЕЛОЕ. player_progress.hp — integer, а HP в комнате дробное: регенерация
  // прибавляет hpRegen * dt сорок раз в секунду. Незакруглённое значение
  // роняло запись на `invalid input syntax for type integer`, транзакция
  // откатывалась целиком — и зелье не тратилось ВООБЩЕ, хотя игрок его выпил.
  // players.setHp усекает у себя, а этот UPDATE идёт мимо неё.
  const healed = Math.round(Math.min(st.maxHp, base + (def.hp || 0)));
  await query(db, 'UPDATE player_progress SET hp = $2 WHERE player_id = $1', [playerId, healed]);
  return {
    potionId, healed: Math.round(healed - base), hp: healed, maxHp: st.maxHp,
    left: Number(rows[0].left),
  };
}

// The merchant sells potions and nothing else — MERCHANT_SHOP is pt1 and pt2.
// Gold out, bag up, one transaction, capped in the same statement that does
// the adding so a burst of clicks cannot walk past the ceiling.
async function buyPotions(db, playerId, itemId, qty = 1) {
  const entry = MERCHANT_SHOP.find(e => e.itemId === itemId);
  if (!entry) err('not_sold', 'Торговец этого не продаёт');
  const n = Math.max(1, Math.min(POTION_CAP, Math.floor(Number(qty) || 1)));

  const bag = await potionBagOf(db, playerId);
  const have = Math.max(0, Math.floor(Number(bag[itemId]) || 0));
  if (have + n > POTION_CAP) err('potion_cap', `Максимум ${POTION_CAP} зелий!`);

  const paid = await money.spend(db, playerId, 'gold', entry.price * n, {
    reason: 'merchant_buy', refType: 'potion', refId: itemId,
    idemKey: `merchant:${playerId}:${itemId}:${crypto.randomUUID()}`,
  });
  if (!paid) err('no_gold', 'Мало золота!');

  const { rows } = await query(db, `
    UPDATE player_progress
       SET potion_bag = jsonb_set(potion_bag, ARRAY[$2::text],
             to_jsonb(LEAST($4::int, COALESCE((potion_bag->>$2)::int, 0) + $3::int)))
     WHERE player_id = $1
    RETURNING potion_bag`, [playerId, itemId, n, POTION_CAP]);
  if (!rows.length) err('no_player', 'Игрок не найден');

  return { itemId, qty: n, cost: entry.price * n, goldLeft: paid.balance, potionBag: rows[0].potion_bag };
}

// ── банка ЦП ────────────────────────────────────────────────────────────────
// Тратит одну банку из сумки тем же условным UPDATE, что и usePotion (проверка
// «есть ли» и списание — один оператор). Сколько вернуть ЦП, решает комната
// (Room.restoreCpPct) — у неё живой запас; здесь только списание.
async function useCpPotion(db, playerId) {
  await items.lockPlayer(db, playerId);
  const { rows } = await query(db, `
    UPDATE player_progress
       SET potion_bag = jsonb_set(potion_bag, ARRAY[$2::text],
             to_jsonb(COALESCE((potion_bag->>$2)::int, 0) - 1))
     WHERE player_id = $1 AND COALESCE((potion_bag->>$2)::int, 0) >= 1
    RETURNING COALESCE((potion_bag->>$2)::int, 0) AS left`, [playerId, CP_POTION.id]);
  if (!rows.length) err('no_potion', 'Нет банок ЦП');
  return { left: Number(rows[0].left) };
}

async function useBuffPotion(db, playerId, potionId) {
  const def = BUFF_POTIONS.get(potionId);
  if (!def || !def.buffType) err('bad_potion', 'Неизвестное зелье');

  await items.lockPlayer(db, playerId);
  if (!await items.removeQty(db, playerId, potionId, 1)) err('no_potion', 'Нет такого зелья');

  const dur = Math.max(1, Math.floor(Number(def.buffDur) || 600));
  const now = Date.now();

  // ── one potion, one duration ─────────────────────────────────────────────
  // The item says "+20% атаки на 10 мин" and that is the whole rule: while a
  // buff of this type is running you cannot drink another, and when you can,
  // you get exactly buffDur.
  //
  // The version this replaces let a second potion EXTEND the first, up to four
  // durations. Nobody asked for that, and it contradicts the text on the item
  // the player is holding — the report was simply "банки бафов теперь почему
  // то на 40 минут", which is 10 × 4: the ceiling, reached and displayed.
  //
  // Refusing while active is also what stops the potion being spent for
  // nothing, which is the failure mode the old build guarded against with the
  // same check ("Уже активно!", handlers/items.js).
  const { rows } = await query(db, `
    UPDATE player_progress
       SET buffs = jsonb_set(buffs, ARRAY[$2], to_jsonb(($3::numeric + $4::numeric)::bigint), true),
           updated_at = now()
     WHERE player_id = $1
       AND COALESCE((buffs ->> $2)::numeric, 0) <= $3::numeric
    RETURNING buffs`,
    [playerId, def.buffType, now, dur * 1000]);
  // Zero rows means the WHERE did not match: the buff is still running. The
  // potion has already been taken out of the bag by removeQty above, so this
  // has to throw rather than return — the throw rolls the whole transaction
  // back and the potion stays where it was.
  if (!rows.length) err('already_active', 'Этот бафф уже активен');
  const left = buffsRemaining(rows[0].buffs);
  return { potionId, buffType: def.buffType, seconds: left[def.buffType] || 0, buffs: left };
}

// Expires whatever has run out. Called on a timer and on login, so a buff that
// ended while the player was offline is gone when they come back rather than
// resuming.
// ── buffs are expiries, not countdowns ──────────────────────────────────────
// Stored as the epoch millisecond a buff ENDS. Nothing has to tick, a restart
// cannot lose time, and "how long is left" is a subtraction.
//
// It used to be seconds-remaining with an expireBuffs() to decrement them, and
// expireBuffs was called from exactly one place: its own test. A buff drunk
// once lasted forever, every reload showed the full ten minutes again, and a
// single potion bought a permanent stat bonus.
//
// The WIRE format is still seconds, because the client decrements its own copy
// every frame to animate the bar. Only the storage changed.
function buffsRemaining(buffs, now = Date.now()) {
  const out = {};
  for (const [type, until] of Object.entries(buffs || {})) {
    const left = Math.ceil((Number(until) - now) / 1000);
    if (left > 0) out[type] = left;
  }
  return out;
}

// Whether a named buff is running right now. The one question stats.js asks.
function buffActive(buffs, type, now = Date.now()) {
  return Number((buffs || {})[type] || 0) > now;
}

// Housekeeping only: an expired entry costs nothing to leave, but a row that
// accumulates every buff a player ever drank is a row that grows forever.
async function pruneBuffs(db, playerId) {
  const { rows } = await query(db, `
    UPDATE player_progress
       SET buffs = COALESCE((
             SELECT jsonb_object_agg(k, val::jsonb)
               FROM jsonb_each_text(buffs) AS e(k, val)
              WHERE (val)::numeric > (EXTRACT(EPOCH FROM now()) * 1000)
           ), '{}'::jsonb)
     WHERE player_id = $1
    RETURNING buffs`, [playerId]);
  return rows.length ? rows[0].buffs : null;
}

// ── teleport stones ─────────────────────────────────────────────────────────
// The stone is consumed when the cast STARTS, and the destination is validated
// by the caller against the same level gates a walk-in uses. Consuming up front
// is deliberate: a player who cancels mid-cast has still spent it, which is
// what stops a stone being used to peek at a gate and then refunded.
// Bought from the merchant for Liberty. The old handler needed an economy
// lock, a busy counter, a re-read of the session after the charge, a hand-off
// to whatever socket the account had reconnected on, and a manual refund when
// that hand-off failed — sixty lines to make a charge and a grant look like one
// operation. Here they are one, so what is left is the price and the cap.
async function buyTeleportStone(db, playerId, qty = 1) {
  const n = Math.max(1, Math.min(99, Math.floor(Number(qty)) || 1));
  await items.lockPlayer(db, playerId);
  if (!await items.hasRoomFor(db, playerId, 'teleport_stone')) err('no_room', 'Инвентарь полон');

  const cost = TELEPORT_STONE_PRICE * n;
  const paid = await money.spend(db, playerId, 'nexum', cost, {
    reason: 'buy_teleport_stone', refType: 'merchant', refId: 'teleport_stone',
    idemKey: `tp_buy:${playerId}:${crypto.randomUUID()}`,
  });
  if (!paid) err('no_nexum', `Нужно ${cost} Liberty`);

  const rowId = await items.add(db, playerId, 'teleport_stone',
    { qty: n, source: 'merchant', sourceRef: 'teleport_stone' });
  if (rowId === null) err('no_room', 'Инвентарь полон');
  return { qty: n, cost, rowId };
}

// Банки ЦП у торговца — за Liberty, CP_POTION.price за штуку. Списание и
// пополнение сумки в одной транзакции; потолок сумки — CP_POTION_CAP,
// проверен до списания и ещё раз в самом UPDATE.
async function buyCpPotions(db, playerId, qty = 1) {
  const n = Math.max(1, Math.min(CP_POTION_CAP, Math.floor(Number(qty)) || 1));
  await items.lockPlayer(db, playerId);
  const bag = await potionBagOf(db, playerId);
  const have = Math.max(0, Math.floor(Number(bag[CP_POTION.id]) || 0));
  if (have + n > CP_POTION_CAP) err('potion_cap', `Максимум ${CP_POTION_CAP} банок ЦП`);
  const cost = CP_POTION.price * n;
  const paid = await money.spend(db, playerId, 'nexum', cost, {
    reason: 'merchant_buy', refType: 'cp_potion', refId: CP_POTION.id,
    idemKey: `cp_buy:${playerId}:${crypto.randomUUID()}`,
  });
  if (!paid) err('no_nexum', `Нужно ${cost} Liberty`);
  const { rows } = await query(db, `
    UPDATE player_progress
       SET potion_bag = jsonb_set(potion_bag, ARRAY[$2::text],
             to_jsonb(LEAST($4::int, COALESCE((potion_bag->>$2)::int, 0) + $3::int)))
     WHERE player_id = $1
    RETURNING potion_bag`, [playerId, CP_POTION.id, n, CP_POTION_CAP]);
  if (!rows.length) err('no_player', 'Игрок не найден');
  return { qty: n, cost, potionBag: rows[0].potion_bag };
}

async function useTeleportStone(db, playerId) {
  await items.lockPlayer(db, playerId);
  if (!await items.removeQty(db, playerId, 'teleport_stone', 1)) {
    err('no_stone', 'Нет камня телепорта');
  }
  return { castMs: TELEPORT_CAST_MS };
}

// ── world drops ─────────────────────────────────────────────────────────────
// A drop on the floor is claimed by ROW ID from the room's own list, and the
// caller has already checked that this player may take it (distance, party
// rules, whether it is still there). This only performs the grant, so the
// inventory-full case is a refusal the caller can show rather than an item
// destroyed on the way in.
async function pickupDrop(db, playerId, itemId, qty = 1, enhance = 0) {
  await items.lockPlayer(db, playerId);
  if (!await items.hasRoomFor(db, playerId, itemId)) err('no_room', 'Инвентарь полон');
  const rowId = await items.add(db, playerId, itemId,
    { qty, enhance, source: 'drop', sourceRef: itemId });
  if (rowId === null) err('no_room', 'Инвентарь полон');
  return { itemId, qty, enhance, rowId };
}

// Kill rewards, as one transaction: gold, xp and any dropped item together.
// The old code applied these through three different paths — gold via a
// pending-spend accumulator, xp via _grantXp, items via _commitServerItems —
// so a disconnect between them credited some and not others.
// `gold` and `nexum` in the answer are BALANCES, not amounts — the client
// displays them verbatim rather than adding anything itself.
//
// Returning zero when nothing was credited was the bug behind "золото то есть
// то нету". A monster that rolls no gold is ordinary and common; every one of
// them told the client its balance was now zero, and the number on screen
// vanished until the next monster that happened to pay. Kill a rat, see 6.
// Kill another, see 0. The database had 6 the whole time.
//
// So the balance is read whether or not anything moved. One extra query per
// kill on the path that already did a write, in exchange for a number that
// cannot lie.
//
// `clanId` is the killer's clan, or null. It is passed in rather than looked
// up because the session already holds it (Session.clan, refreshed on every
// membership change) and a SELECT per kill to re-derive it is exactly the
// per-kill cost the retired build's in-memory Map existed to avoid. Answering
// with `clanXp` rather than swallowing the result is what lets the caller see
// a level change — and see a clan that has vanished under a cached id.
async function grantKillReward(db, playerId, { gold = 0, xp = 0, nexum = 0, gram = 0, drops = [], idemKey, clanId = null }) {
  // items.js states the rule at the top of the file: lockPlayer must be the
  // FIRST statement of any transaction that mutates items. This path granted
  // drops without it, so hasRoomFor -> add was a read-then-write across two
  // statements with nothing holding the row still between them. Two rewards
  // landing together — an own kill and a party share, two quick kills, a mode
  // payout arriving mid-kill — could both read 149 slots and both insert.
  // It was masked incidentally by grantXp taking FOR UPDATE on player_progress
  // first, which does not happen when xp is 0.
  await items.lockPlayer(db, playerId);
  const out = { gold: 0, xp: null, nexum: 0, gram: 0, items: [], clanXp: null };

  if (gold > 0) {
    const r = await money.credit(db, playerId, 'gold', gold,
      { reason: 'mob_kill', idemKey: `${idemKey}:gold` });
    out.gold = r.balance;
  }
  if (nexum > 0) {
    const r = await money.credit(db, playerId, 'nexum', nexum,
      { reason: 'mob_drop', idemKey: `${idemKey}:nexum` });
    out.nexum = r.balance;
  }
  // GRAM from a kill. Tiny — GRAM_PER_LEVEL is 0.0000001 per mob level — and
  // real money, so it goes through money.js like everything else and lands in
  // the ledger with its own idempotency key. The balances column is
  // numeric(24,8), which holds it exactly; a float would not.
  if (gram > 0) {
    const r = await money.credit(db, playerId, 'gram', gram,
      { reason: 'mob_drop', idemKey: `${idemKey}:gram` });
    out.gram = r.balance;
  }
  if (!(gold > 0) || !(nexum > 0) || !(gram > 0)) {
    const bal = await money.balancesOf(db, playerId);
    if (!(gold > 0)) out.gold = bal.gold;
    if (!(nexum > 0)) out.nexum = bal.nexum;
    if (!(gram > 0)) out.gram = bal.gram;
  }
  if (xp > 0) {
    const players = require('./players');
    out.xp = await players.grantXp(db, playerId, xp);
  }
  for (const d of drops) {
    // A full inventory drops the item on the floor rather than failing the
    // kill — the reward for the kill is not owed anywhere else, and refusing
    // the whole transaction over a slot would also refuse the xp and gold.
    if (!await items.hasRoomFor(db, playerId, d.id)) { out.items.push({ ...d, dropped: true }); continue; }
    const rowId = await items.add(db, playerId, d.id,
      { qty: d.qty || 1, enhance: d.enhance || 0, source: 'kill', sourceRef: idemKey });
    out.items.push(rowId === null ? { ...d, dropped: true } : { ...d, rowId });
  }
  // ── the kill's clan point ─────────────────────────────────────────────────
  // Here, and not on a timer, because a timer is what the port already threw
  // away: the retired build banked these in a process-local Map and flushed
  // every 20 seconds, so a crash or a deploy destroyed whatever had not
  // flushed. Here the kill is already a transaction, so two more statements
  // inside it are two more round trips on a path that already makes half a
  // dozen — and the point cannot be lost independently of the gold and the xp
  // it was earned alongside.
  //
  // LAST, deliberately. The clans row is the only thing this transaction
  // touches that OTHER PLAYERS also write, so every clan-mate farming at once
  // contends on it. Taking it after the payout means it is held for the quest
  // counter and the commit rather than for the whole reward.
  if (clanId) {
    const clans = require('./clans');
    out.clanXp = await clans.addXp(db, clanId, clans.CLAN_XP_PER_KILL);
  }
  return out;
}

// ── codex ───────────────────────────────────────────────────────────────────
// Registering CONSUMES an owned item into one slot of one set. The item is
// destroyed — that is the trade — so the checks have to happen before the
// removal, and both have to be in one transaction or a crash between them
// takes the item and gives nothing.
async function registerCodexItem(db, playerId, setId, slotIdx, rowId) {
  const set = codexSetById(setId);
  if (!set) err('no_set', 'Набор не найден');
  const idx = Math.floor(Number(slotIdx));
  const req = set.slots[idx];
  if (!req) err('bad_slot', 'Неверный слот набора');

  await items.lockPlayer(db, playerId);

  const { rows } = await query(db, `
    SELECT id, item_id, enhance FROM player_items
     WHERE id = $1 AND player_id = $2 AND container = 'inventory'
     FOR UPDATE`, [rowId, playerId]);
  if (!rows.length) err('not_found', 'Предмет не найден');
  const it = rows[0];
  // Вещь со вставленными рунами или бывшая на рынке не съедается — тот же
  // запрет, что у продажи и разбора (repos/items.js).
  await items.assertDestroyable(db, rowId);

  // The same shared predicate the client uses to enable the button, so the two
  // cannot disagree about whether an item qualifies.
  if (!codexItemMeetsReq({ id: it.item_id, enhance: it.enhance }, req)) {
    err('wrong_item', `Нужен ${req.itemId}${req.minEnhance ? ` +${req.minEnhance}` : ''}`);
  }

  const { rows: prog } = await query(db,
    'SELECT codex FROM player_progress WHERE player_id = $1 FOR UPDATE', [playerId]);
  const codex = prog[0].codex || {};
  const filled = Array.isArray(codex[setId]) ? [...codex[setId]] : new Array(set.slots.length).fill(false);
  if (filled.length !== set.slots.length) filled.length = set.slots.length;
  if (filled[idx]) err('already', 'Этот слот уже заполнен');

  // RETURNING so the ledger learns what was consumed from the statement that
  // consumed it. Registering into the codex destroys the item outside
  // repos/items.js, so this path records its own movement — a destruction with
  // no ledger row is exactly the asymmetry migration 012 exists to close.
  const { rows: eaten } = await query(db,
    'DELETE FROM player_items WHERE id = $1 AND player_id = $2 RETURNING item_id, qty', [rowId, playerId]);
  if (!eaten.length) err('not_found', 'Предмет не найден');
  await items.ledger(db, playerId, eaten[0].item_id, -Number(eaten[0].qty),
    { rowId, reason: 'codex_register', refType: 'codex', refId: setId });
  filled[idx] = true;
  codex[setId] = filled.map(Boolean);

  await query(db, 'UPDATE player_progress SET codex = $2, updated_at = now() WHERE player_id = $1',
    [playerId, JSON.stringify(codex)]);
  // Рейтинг кодекса — число закрытых наборов (server/codex-rank.js).
  const codexRank = require('../../codex-rank');
  if (codex[setId].every(Boolean)) {
    await codexRank.storeDone(db, playerId, codex);
    codexRank.requestRefresh();
  }

  // The codex adds FLAT atk/def/hp (codexTotalBonus, repos/stats.js), so this
  // is one of the inputs the stored battle rating is built from. It is also
  // the one a player has just paid for with a destroyed item, which makes a
  // rating that does not move the most conspicuous place to get this wrong.
  await require('./stats').refreshBm(db, playerId);

  const complete = codex[setId].every(Boolean);
  return { setId, slotIdx: idx, complete, codex, bonus: codexTotalBonus(codex) };
}

// ── Кодекс самоцветов ───────────────────────────────────────────────────────
// Сдать `qty` самоцветов одного вида: они уничтожаются, счётчик вида растёт.
// Больше потолка вида (gemCodexMax) не берётся — лишнее остаётся в сумке, а не сгорает.
// Списание и счётчик — в одной транзакции, под блокировкой предметов и строки
// прогресса: сбой между ними не должен забрать камни и не дать ничего.
async function registerCodexGem(db, playerId, gemId, qty) {
  if (!gemCodexEntry(gemId)) err('bad_gem', 'Этот предмет не сдаётся в кодекс');
  const want = Math.floor(Number(qty));
  if (!Number.isFinite(want) || want < 1) err('bad_qty', 'Неверное количество');

  await items.lockPlayer(db, playerId);
  const { rows: prog } = await query(db,
    'SELECT codex FROM player_progress WHERE player_id = $1 FOR UPDATE', [playerId]);
  if (!prog.length) err('no_player', 'Персонаж не найден');
  const codex = prog[0].codex || {};
  const have = gemCodexCount(codex, gemId);
  const take = Math.min(want, gemCodexMax(gemId) - have);
  // Наборы снежинок (snow_*) сдают общий предмет `snowflake`, самоцветы — себя.
  const itemId = gemCodexItem(gemId);
  const snow = itemId !== gemId;
  if (take <= 0) err('maxed', snow ? 'Этот набор снежинок уже собран полностью' : 'Этот самоцвет уже собран полностью');

  const ok = await items.removeQty(db, playerId, itemId, take,
    { reason: 'codex_gem', refType: 'codex', refId: gemId });
  if (!ok) err('not_enough', snow ? 'Не хватает снежинок в сумке' : 'Не хватает самоцветов в сумке');

  const gems = { ...(codex[GEM_CODEX_KEY] || {}) };
  gems[gemId] = have + take;
  codex[GEM_CODEX_KEY] = gems;
  await query(db, 'UPDATE player_progress SET codex = $2, updated_at = now() WHERE player_id = $1',
    [playerId, JSON.stringify(codex)]);
  // Бонус кодекса — часть боевой оценки, как и у наборов выше.
  await require('./stats').refreshBm(db, playerId);
  return { gemId, taken: take, count: have + take, codex, bonus: codexTotalBonus(codex) };
}

module.exports = {
  usePotion, useCpPotion, buyCpPotions, buyPotions, potionBagOf, useBuffPotion,
  buffsRemaining, buffActive, pruneBuffs,
  useTeleportStone, buyTeleportStone, pickupDrop, grantKillReward,
  registerCodexItem, registerCodexGem,
  HP_POTIONS, BUFF_POTIONS, POTION_CAP, UseError,
};
