'use strict';
// ── Crafting, the merchant, the market, GRAM ────────────────────────────────
// The four handlers that move value. In the build this replaces they are the
// four largest files (craft 752 lines, market 532, gram 428, items 502) and the
// bulk of each is compensation: a refund after a failed delivery, a re-listing
// after a failed removal, a "did the account reconnect" branch before every
// write. Every one of those is a step that can itself fail, and several of them
// WERE the bug rather than the fix.
//
// None of it appears here, because a throw rolls the transaction back. What is
// left is: check what the client may name, call the repository, push the truth.

const craft = require('../db/repos/craft');
const plog = require('../db/repos/playerlog');
const runes = require('../db/repos/runes');
const helpers = require('../db/repos/helpers');
const items = require('../db/repos/items');
const market = require('../db/repos/market');
const gram = require('../db/repos/gram');
const usdt = require('../db/repos/usdt');
const money = require('../db/repos/money');
const progression = require('../db/repos/progression');
const seasonTasks = require('../season-tasks');
const ach = require('../achievements');
const players = require('../db/repos/players');
const { query } = require('../db');
const crypto = require('crypto');
const consumables = require('../db/repos/consumables');
const cards = require('../ops-cards');
const share = require('../market-share');
const tgGame = require('../tg-game');
const {
  GRAM_MIN_WITHDRAW, ITEM_DEF, CRAFT_MATS, MERCHANT_SHOP, SEASON_ENHANCE_POINTS,
  CLASS_CHANGE_FIRST_NEXUM, CLASS_CHANGE_GRAM,
} = require('../../shared/definitions');
const { _GRAM_WITHDRAW_FEE_PCT } = require('../shop');

const rowId = v => {
  const n = Math.floor(Number(v));
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
const idx = v => {
  const n = Math.floor(Number(v));
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
};

// ── why a bad payload throws instead of returning ───────────────────────────
// Every `return;` below used to be a bare one, and act() cannot tell a handler
// that decided to do nothing from a handler that finished: it sees no throw, so
// it writes the success row. A client that sent `marketBuy` with a malformed
// listingId produced a player_logs row saying the purchase happened — evidence
// that is worse than silence, because somebody reading it later believes it.
//
// A refusal is recorded as `refuse:<action>` with the code and the message the
// player saw (see act(), server/session.js), and the client gets its own error
// event back so the button it disabled comes alive again. Same helper the other
// three handler files already use.
const fail = (msg, code) => { throw Object.assign(new Error(code || msg), { userMessage: msg, code }); };

module.exports = function registerEconomy(s, safeOn, deps) {
  const pushAll = async (t) => { await s.pushItems(t); await s.pushBalances(t); await s.pushStats(t); };

  // ── crafting ─────────────────────────────────────────────────────────────
  // Six families, one repository function each, and the wire names the client
  // already speaks. The generic `craft` below stays because it is the honest
  // interface — a family and a recipe — but the client asks for gear by the
  // ITEM it wants, pets by rarity, salvage by slot, and it will keep doing that
  // until the client is rewritten. Renaming the events instead would have meant
  // shipping a server the existing bundle cannot talk to.
  //
  // Every one of these answers with the fresh Liberty balance, because that is
  // what the client's handlers read. `pushBalances` already sent the truth a
  // line earlier; this is the same number in the shape the UI expects.
  const nexumOf = async (t, pid) => (await money.balancesOf(t, pid)).nexum;

  // ── как сделка выглядит в журнале ───────────────────────────────────────
  // Ключи по-русски: админка рисует мету парами «ключ: значение», и читает её
  // человек, которому звонит игрок, а не парсер.
  const _itemName = (it) => {
    if (!it) return '—';
    const base = ITEM_DEF.find(d => d.id === it.id) || CRAFT_MATS.find(d => d.id === it.id);
    const name = (base && base.name) || it.name || it.id || '—';
    const enh = it.enhance ? ' +' + it.enhance : '';
    const qty = it.qty > 1 ? ' ×' + it.qty : '';
    return name + enh + qty;
  };
  // Ники обеих сторон одним запросом. id в ленте бесполезен: чтобы позвонить
  // второму участнику сделки, нужно имя.
  const _twoSides = async (t, meId, otherId) => {
    const { rows } = await query(t,
      'SELECT id, username FROM players WHERE id = ANY($1::bigint[])', [[meId, otherId]]);
    const byId = new Map(rows.map(r => [Number(r.id), r.username || ('#' + r.id)]));
    return { self: byId.get(Number(meId)) || ('#' + meId), other: byId.get(Number(otherId)) || ('#' + otherId) };
  };

  // Gear, named by the item it produces. Three recipe lists can make gear and
  // the resolver searches them in the order the old handler did, so an id that
  // appears twice resolves the way it always has.
  // ── what a craft row has to say ──────────────────────────────────────────
  // A craft either produced an item or ate the materials for nothing, and the
  // row used to record the word 'craftGear' for both. `outcome` is the whole
  // difference between "он получил" and "он потратил" — and `itemId` is what
  // the question is usually about.
  const craftMeta = r => r && {
    outcome: r.outcome, itemId: r.itemId, family: r.family, index: r.index,
    chance: r.chance, rarity: r.rarity, slot: r.slot,
  };

  safeOn('craftGear', ({ itemId } = {}) => s.act('craftGear', 'craftGearError', async (t, pid) => {
    if (typeof itemId !== 'string' || !itemId) fail('Не выбран предмет для ковки', 'bad_item');
    const { family, index } = craft.gearRecipeByItemId(itemId);
    const res = await craft.craft(t, pid, family, index);
    if (res.outcome === 'success') await ach.bumpIn(t, s, 'gearCraft', 1);
    await pushAll(t);
    s.socket.emit('gearCrafted', {
      itemId, success: res.outcome === 'success', newNexumBalance: await nexumOf(t, pid),
    });
    return res;
  }, craftMeta));

  safeOn('craftPet', ({ rarity } = {}) => s.act('craftPet', 'petCraftError', async (t, pid) => {
    if (typeof rarity !== 'string' || !rarity) fail('Не выбрана редкость питомца', 'bad_rarity');
    const res = await craft.craftPet(t, pid, rarity);
    if (res.outcome === 'success') await ach.bumpIn(t, s, 'petCraft', 1);
    await pushAll(t);
    // The client wants the pet's catalog entry, not just its id — it draws the
    // reward card from it before the inventory panel is next opened.
    const pet = res.outcome === 'success' ? ITEM_DEF.find(d => d.id === res.itemId) : null;
    s.socket.emit('petCrafted', {
      pet, newNexumBalance: await nexumOf(t, pid), delivered: res.outcome === 'success',
    });
    return res;
  }, craftMeta));

  // ── помощники ─────────────────────────────────────────────────────────────
  // Помощник — предмет (миграция 049): надевается equipItem, продаётся
  // рынком. Здесь только крафт в кузнице и кормление выбранной строки; после
  // обоих клиент получает свежую сумку и характеристики — уровень едет в
  // самой строке (hlLevel/hlXp).
  safeOn('helperCraft', ({ rarity } = {}) => s.act('helperCraft', 'helperError', async (t, pid) => {
    if (typeof rarity !== 'string' || !rarity) fail('Не выбрана редкость помощника', 'bad_rarity');
    const res = await helpers.craft(t, pid, rarity);
    await s.pushItems(t); await s.pushStats(t);
    s.socket.emit('helperCrafted', res);
    return res;
  }, r => r && { id: r.id, rowId: r.rowId, rarity: r.rarity }));

  safeOn('helperFeed', ({ rowId, times } = {}) => s.act('helperFeed', 'helperError', async (t, pid) => {
    const n = Math.floor(Number(times) || 1);
    if (!(n >= 1)) fail('Неверное число кормлений', 'bad_times');
    const res = await helpers.feed(t, pid, rowId, n);
    await s.pushItems(t); await s.pushStats(t);
    s.socket.emit('helperFed', res);
    return res;
  }, r => r && { id: r.id, rowId: r.rowId, feeds: r.feeds, cost: r.cost, from: r.from, to: r.to }));

  // Ковка руны. 30% успеха, при неудаче вложенное сгорает — как и сказано в
  // окне кузнеца перед подтверждением. Содержимое выпавшей руны бросается на
  // сервере (repos/runes.js) и уезжает клиенту вместе с ответом: карточку
  // «что выковалось» рисовать больше нечем, руны в каталоге нет — есть только
  // оболочка и её выпавшие строки.
  safeOn('craftRune', ({ kind, rarity } = {}) => s.act('craftRune', 'runeCraftError', async (t, pid) => {
    if (typeof kind !== 'string' || typeof rarity !== 'string') fail('Не выбран рецепт руны', 'bad_recipe');
    const res = await runes.craftRune(t, pid, kind, rarity);
    // Достижения: любая попытка — в счётчик своей редкости (по просьбе
    // владельца: «не обязательно чтоб удачно было»), неудачная — ещё и в
    // «невезучего кузнеца». Та же транзакция, что и сама ковка.
    await ach.bumpIn(t, s, 'rune' + rarity.charAt(0).toUpperCase() + rarity.slice(1), 1);
    if (res.outcome !== 'success') await ach.bumpIn(t, s, 'runeFail', 1);
    await pushAll(t);
    s.socket.emit('runeCrafted', {
      delivered: res.outcome === 'success',
      itemId: res.itemId || null, rowId: res.rowId || null, stats: res.stats || null,
      newNexumBalance: await nexumOf(t, pid),
    });
    return res;
  }, craftMeta));

  safeOn('craftBuffPotion', ({ itemId } = {}) => s.act('craftBuffPotion', 'craftBuffPotionError', async (t, pid) => {
    if (typeof itemId !== 'string' || !itemId) fail('Не выбрано зелье', 'bad_item');
    const res = await craft.craftBuffPotion(t, pid, itemId);
    // Сезон 4, еженедельное: скрафтить зелье атаки 10 раз.
    if (itemId === 'bp_atk') await seasonTasks.bumpIn(t, s, 'potAtk', 1);
    await ach.bumpIn(t, s, 'potionCraft', 1);
    await pushAll(t);
    s.socket.emit('buffPotionCrafted', {
      itemId, qty: res.qty, newNexumBalance: await nexumOf(t, pid),
    });
    return res;
  }, r => r && { outcome: r.outcome, itemId: r.itemId, qty: r.qty, cost: r.cost }));

  safeOn('craftClassGear', ({ slot, rarity } = {}) =>
    s.act('craftClassGear', 'craftClassGearError', async (t, pid) => {
      if (typeof slot !== 'string' || typeof rarity !== 'string') {
        fail('Не выбран слот или редкость', 'bad_recipe');
      }
      const res = await craft.craftClassGear(t, pid, slot, rarity);
      if (res.outcome === 'success') await ach.bumpIn(t, s, 'gearCraft', 1);
      await pushAll(t);
      const item = ITEM_DEF.find(d => d.id === res.itemId) || null;
      s.socket.emit('classGearCrafted', {
        item, newNexumBalance: await nexumOf(t, pid), delivered: !!item,
      });
      return res;
    }, craftMeta));

  // ── смена класса ─────────────────────────────────────────────────────────
  // Платная и необратимая в одну сторону: снаряжение чужого класса снимается в
  // инвентарь, изученные навыки сбрасываются, очки возвращаются. Всё
  // остальное — уровень, опыт, вещи, валюта, клан, сезон — не трогается.
  //
  // Порядок здесь тот же, что у крафта, и по той же причине: сперва отказы,
  // которые ничего не стоят, потом деньги, потом сама смена. Отказ, за который
  // уже заплачено, — худший вид отказа, и changeClass поэтому проверяет место
  // в инвентаре ДО того, как сюда вернётся.
  // Сколько раз этот игрок уже менял класс. Считается по журналу движения
  // денег: он append-only, стирать его приложению не положено, и он уже хранит
  // ровно этот факт. Отдельная колонка была бы вторым источником правды.
  const classChangesOf = async (t, pid) => {
    const { rows } = await query(t,
      `SELECT count(*)::int n FROM ledger WHERE player_id = $1 AND reason = 'class_change'`,
      [pid]);
    return rows[0].n;
  };

  // Сменой можно взять любой класс, Рунного бойца и Ассасина тоже (раньше
  // они были только для нового персонажа — владелец открыл).
  const CLASS_CHANGE_EXCLUDED = [];

  safeOn('changeClass', ({ type, pay } = {}) =>
    s.act('changeClass', 'classChangeError', async (t, pid) => {
      if (typeof type !== 'string' || !type) fail('Не выбран класс', 'bad_class');
      if (CLASS_CHANGE_EXCLUDED.includes(type)) {
        fail('Этот класс недоступен для смены', 'bad_class');
      }

      // Сухой прогон: он ничего не меняет, кроме случая успеха, — поэтому
      // деньги списываются ПОСЛЕ него. Транзакция общая, так что откат при
      // любом отказе ниже вернёт и то, и другое.
      const probe = await players.changeClass(t, pid, type);
      if (!probe.ok) {
        if (probe.code === 'same_class') fail('Это и есть ваш класс', 'same_class');
        if (probe.code === 'no_class') fail('Сначала выберите класс', 'no_class');
        if (probe.code === 'has_equipment') {
          fail(`Снимите всю экипировку — надето ${probe.worn}`, 'has_equipment');
        }
        fail('Неизвестный класс', 'bad_class');
      }

      // ── чем платить ───────────────────────────────────────────────────
      // Первая смена — на выбор: Liberty или GRAM. Все следующие — только
      // GRAM. Выбор клиента проверяется, а не принимается: «плачу Liberty» на
      // третьей смене должно быть отказом, а не бесплатной сменой.
      const done = await classChangesOf(t, pid);
      const wantsGram = pay === 'gram' || done > 0;
      const currency = wantsGram ? 'gram' : 'nexum';
      const amount = wantsGram ? CLASS_CHANGE_GRAM : CLASS_CHANGE_FIRST_NEXUM;
      const paid = await money.spend(t, pid, currency, amount, {
        reason: 'class_change', refType: 'class', refId: `${probe.from}->${probe.to}`,
        idemKey: `class:${pid}:${probe.to}:${crypto.randomUUID()}`,
      });
      if (!paid) {
        fail(wantsGram
          ? `Смена класса стоит ${CLASS_CHANGE_GRAM} GRAM`
          : `Первая смена класса стоит ${CLASS_CHANGE_FIRST_NEXUM} Liberty`,
        wantsGram ? 'no_gram' : 'no_nexum');
      }

      await pushAll(t);
      // Комната держит свою копию характеристик и класса — без этого игрок до
      // перезахода бил бы старым классом по новым книгам.
      await s.pushStats(t);
      await s.pushProgress(t);
      // Навыки едут вместе с характеристиками: pushStats отправляет и
      // skillLevels — комната читает их оттуда же.
      s.socket.emit('classChanged', {
        from: probe.from, to: probe.to,
        paidCurrency: currency, paidAmount: amount,
        newNexumBalance: await nexumOf(t, pid),
      });
      return { ...probe, currency, amount, nth: done + 1 };
    }, r => r && { from: r.from, to: r.to, currency: r.currency, amount: r.amount, nth: r.nth }));

  safeOn('craftMatUpgrade', ({ from, qty } = {}) =>
    s.act('craftMatUpgrade', 'craftMatUpgradeError', async (t, pid) => {
      if (typeof from !== 'string' || !from) fail('Не выбран материал', 'bad_material');
      const res = await craft.upgradeMat(t, pid, from, qty);
      await pushAll(t);
      // success: at least one of the batch came back — outcome carries the
      // exact 'success'/'partial'/'fail' for anything that wants finer detail
      // than the boolean (onMatUpgraded, js/npc.js).
      s.socket.emit('matUpgraded', {
        from: res.from, to: res.to, success: res.outcome !== 'fail',
        count: res.count, succeeded: res.succeeded,
        newNexumBalance: res.cost > 0 ? await nexumOf(t, pid) : undefined,
      });
      return res;
    }, r => r && { outcome: r.outcome, from: r.from, to: r.to, spent: r.spent, chance: r.chance, count: r.count, succeeded: r.succeeded, cost: r.cost }));

  safeOn('craftBox', ({ boxId } = {}) => s.act('craftBox', 'craftBoxError', async (t, pid) => {
    if (typeof boxId !== 'string' || !boxId) fail('Не выбран сундук', 'bad_box');
    const res = await craft.craftBox(t, pid, boxId);
    await pushAll(t);
    s.socket.emit('boxCrafted', { boxId: res.boxId });
    return res;
  }, r => r && { outcome: r.outcome, boxId: r.boxId, spent: r.spent }));

  // No payload: the recipe is "any ten skill books" and the result is rolled
  // here. The version this replaces took a `key` and tried to build the book id
  // from it, which is not what the table describes — see repos/craft.js.
  // give — { bookId: qty }: какие 10 книг отдать (выбирает игрок).
  safeOn('craftAdvSkillBook', ({ give } = {}) =>
    s.act('craftAdvSkillBook', 'craftAdvSkillBookError', async (t, pid) => {
      const res = await craft.craftAdvSkillBook(t, pid, give || null);
      await pushAll(t);
      s.socket.emit('advSkillBookCrafted', {
        success: res.outcome === 'success', id: res.itemId || null,
      });
      return res;
    }, r => r && { outcome: r.outcome, itemId: r.itemId, spent: r.spent, chance: r.chance }));

  // Обмен книг: 5 выбранных → выбранная книга своего класса.
  safeOn('bookExchange', ({ give, target } = {}) =>
    s.act('bookExchange', 'bookExchangeError', async (t, pid) => {
      if (typeof target !== 'string') fail('Выберите книгу, которую хотите получить', 'bad_target');
      const res = await craft.exchangeBooks(t, pid, give || null, target);
      await pushAll(t);
      s.socket.emit('bookExchanged', { id: res.itemId, qty: res.qty });
      return res;
    }, r => r && { itemId: r.itemId, spent: r.spent, qty: r.qty }));

  // Enchant stones stopped being craftable before this port, and the refusal is
  // kept rather than dropped: the button is still in the shipped client, and a
  // handler that does not exist leaves it spinning with no explanation.
  safeOn('craftStone', () => {
    s.socket.emit('craftStoneError', { msg: 'Камни заточки больше не создаются в кузнице' });
  });

  // ── merchant: teleport stones ────────────────────────────────────────────
  // Банки ЦП у торговца — за Liberty (consumables.buyCpPotions).
  safeOn('buyCpPotion', ({ qty } = {}) => s.act('buyCpPotion', 'goldError', async (t, pid) => {
    const res = await consumables.buyCpPotions(t, pid, qty);
    await s.pushBalances(t);
    s.socket.emit('potionBag', { potionBag: res.potionBag, bought: { id: 'cp1', n: res.qty } });
    return res;
  }, r => r && { банкиЦП: r.qty, liberty: r.cost }));

  safeOn('buyTeleportStone', ({ qty } = {}) =>
    s.act('buyTeleportStone', 'teleportStoneError', async (t, pid) => {
      const res = await consumables.buyTeleportStone(t, pid, qty);
      await pushAll(t);
      s.socket.emit('teleportStoneBought', {
        qty: res.qty, newNexumBalance: await nexumOf(t, pid), delivered: true,
      });
    }));

  // ── enhancement ──────────────────────────────────────────────────────────
  // Named by ROW, not by (id, enhance). The old handler searched the inventory
  // for something matching both, which is ambiguous the moment a player holds
  // two of the same item — and it carries a whole investigation path built for
  // when that search found the wrong one.
  // The client names it by identity plus, for something worn, the slot it is
  // worn in. An equipped item is unambiguous by its slot; two identical items
  // in the bag are interchangeable UNTIL one is enhanced, which is why the
  // client sends the slot at all.
  safeOn('enhanceItem', ({ id, enhance, stoneType, slot, rowId, boost } = {}) =>
    s.act('enhanceItem', 'enhanceError', async (t, pid) => {
    await items.lockPlayer(t, pid);
    // rowId FIRST. Two copies of one item at the same enhancement are
    // interchangeable for selling and equipping, and they stop being
    // interchangeable the moment one of them is enhanced — so this is the one
    // action where "whichever row matches" is the wrong answer. It is also the
    // action a player watches closely, which is why it was noticed as "точишь
    // одну вещь, и всё что на неё похоже точится вместе с ней".
    const row = slot
      ? await items.resolveRow(t, pid, { slot }, 'equipment')
      : await items.resolveRow(t, pid, { rowId, id, enhance }, 'inventory');
    if (!row) throw Object.assign(new Error('gone'), { userMessage: 'Предмет не найден — список обновлён' });
    // boost — шаги звёздными осколками к шансу безопасной заточки (craft.enhance).
    const res = await craft.enhance(t, pid, row,
      stoneType === 'hero' ? 'hero' : stoneType === 'bless' ? 'bless' : 'norm',
      { boost: stoneType === 'bless' ? boost : 0 });
    // Квест «Заточи предмет до +N» — В ТОЙ ЖЕ транзакции, что и сама заточка.
    // Отдельным шагом после неё зачёт мог бы не случиться на удавшемся броске:
    // камень потрачен, вещь заточена, квест стоит. Порог и «только текущий
    // квест» проверяются внутри questOnEnhance.
    // Достижения: удачная заточка, лучший достигнутый уровень, сгоревший
    // предмет. Как и квест ниже — только по результату броска: купленный +10
    // достижение не закрывает.
    if (res && res.outcome === 'success') {
      await ach.bumpIn(t, s, 'enhOk', 1);
      await ach.bumpIn(t, s, 'enhMax', res.to);
    } else if (res && res.outcome === 'burned') {
      await ach.bumpIn(t, s, 'enhBurn', 1);
    }
    if (res && res.outcome === 'success') {
      const _q = await progression.questOnEnhance(t, pid, res.to);
      if (_q) s.socket.emit('questSync', _q);

      // ── очки сезона ────────────────────────────────────────────────────
      // Сезон 3: флэт — любой предмет, любая редкость, любой камень, пока
      // бросок успешен. Раньше (Сезон 2) очки зависели от слота/редкости/
      // типа камня; таблица снята вместе с той таблицей.
      //
      // В ТОЙ ЖЕ транзакции, что и заточка, по той же причине, что и квест
      // строкой выше: иначе на удавшемся броске камень потрачен, вещь
      // заточена, а очки не начислены.
      const _total = await progression.addSeasonPoints(t, pid, SEASON_ENHANCE_POINTS);
      // null означает «сезон не идёт» — тогда и говорить не о чем.
      if (_total != null) {
        s.socket.emit('seasonEventDone', { task: 'enhance', points: SEASON_ENHANCE_POINTS, total: _total });
      }
    }
    await pushAll(t);
    // NAMED FIELDS, not the repository's own object. The client reads
    // `{ id, slot, outcome, newEnhance }` and this used to forward
    // `{ outcome, rowId, from, to, rate }` — so `newEnhance` was undefined,
    // the toast said "Заточка +undefined", and the lookup that reopens the
    // item card (`findIndex(i => i.id === undefined ...)`) found nothing and
    // silently returned. The stone was spent and the item was enhanced;
    // nothing on screen moved. "Все работает правильно, просто ui не меняется."
    //
    // It also explains why reply-shape-check never caught it: that checker
    // reads the KEYS of an emitted object literal, and this emitted a
    // variable, so it counted as unverifiable rather than as a mismatch.
    s.socket.emit('enhanceResult', {
      outcome: res.outcome,
      id: res.itemId,
      rowId: res.rowId,
      slot: slot || null,
      from: res.from,
      to: res.to,
      newEnhance: res.to,
      rate: res.rate,
      boost: res.boost || 0,
    });
    return res;
    // ── the row that answers "мій +12 меч згорів" ─────────────────────────
    // This is the action the question is always about, and the one where the
    // three outcomes are indistinguishable from the outside: success, fail and
    // burned all left the same 'enhanceItem' row. Nothing had to be computed
    // for this — the repository already returns every field, and act() threw
    // them away on the way to the log.
  }, r => r && {
    outcome: r.outcome, itemId: r.itemId, rowId: r.rowId,
    from: r.from, to: r.to, rate: r.rate, boost: r.boost || 0,
  }));

  // ── звёзды экипировки ────────────────────────────────────────────────────
  // rowId — основная вещь (в сумке или надета), matRowId — такая же из сумки.
  safeOn('itemStarUp', ({ rowId: r1, matRowId } = {}) => s.act('itemStarUp', 'itemStarError', async (t, pid) => {
    const a = rowId(r1), b = rowId(matRowId);
    if (!a || !b) fail('Предмет не найден', 'bad_row');
    const res = await craft.starUp(t, pid, a, b);
    await s.pushItems(t); await s.pushStats(t);
    s.socket.emit('itemStarResult', res);
    return res;
  }, r => r && { rowId: r.rowId, itemId: r.itemId, stars: r.stars, consumed: r.consumed }));

  // ── boxes ────────────────────────────────────────────────────────────────
  safeOn('openLootBox', ({ id } = {}) => s.act('openLootBox', 'openBoxError', async (t, pid) => {
    const res = await craft.openBox(t, pid, String(id || ''));
    await ach.bumpIn(t, s, 'boxOpen', 1);
    await pushAll(t);
    s.socket.emit('boxOpened', res);
    return res;
    // A box is the commonest way a rare item enters an account, so this is the
    // row that answers "откуда у него это" — which is the same question as
    // "куда делось моё", asked from the other side.
  }, r => r && { boxId: r.boxId, rarity: r.rarity, itemId: r.itemId, nexumReward: r.nexumReward, contents: r.contents }));

  // ── merchant ─────────────────────────────────────────────────────────────
  // `idx` counts into MERCHANT_SHOP, the table the client renders — not into
  // anything the client owns, so the position is authoritative here in a way it
  // never is for an inventory.
  safeOn('buyPotion', ({ idx: shopIdx, qty } = {}) => s.act('buyPotion', 'goldError', async (t, pid) => {
    const i = idx(shopIdx);
    const entry = i === null ? null : MERCHANT_SHOP[i];
    if (!entry) fail('Такого товара нет у торговца', 'no_entry');
    const res = await consumables.buyPotions(t, pid, entry.itemId, qty);
    await s.pushBalances(t);
    // "Купи 10 зелий" counts here, where the purchase actually happens.
    const q = await progression.questOnEvent(t, pid, 'buy_potion', '_potion', res.qty);
    if (q) s.socket.emit('questSync', q);
    s.socket.emit('potionBag', { potionBag: res.potionBag, bought: { id: res.itemId, n: res.qty } });
    return res;
  }, r => r && { itemId: r.itemId, qty: r.qty }));

  safeOn('sellItem', ({ idx: at, id, enhance, qty = 1 } = {}) => s.act('sellItem', 'sellItemError', async (t, pid) => {
    await items.lockPlayer(t, pid);
    const row = await items.resolveRow(t, pid, { idx: at, id, enhance }, 'inventory');
    if (!row) throw Object.assign(new Error('gone'), { userMessage: 'Предмет не найден — список обновлён' });
    const res = await craft.sellItem(t, pid, row, qty);
    await pushAll(t);
    s.socket.emit('itemSold', { gold: res.gold, newGold: res.goldLeft });
    return res;
    // WHAT was sold and for how much. A sale is irreversible and the item is
    // gone from the bag the instant it happens, so "я не продавал этот меч" has
    // to be answerable from the row alone.
  }, r => r && { itemId: r.itemId, qty: r.qty, gold: r.gold, goldTotal: r.goldTotal }));

  // ── market ───────────────────────────────────────────────────────────────
  // `item` is the client's own copy of the row it wants to sell — the same
  // object the server pushed, so it carries rowId, id and enhance. Only the
  // identity is used; every number in it (price floor, rarity, stats) is
  // re-read from the database.
  //
  // ── `qty` — єдине число з цього об'єкта, яке сюди доїжджає ────────────────
  // І воно НЕ приймається на віру: market.list() перераховує, скільки штук
  // гравець реально тримає, і відмовляє, якщо просять більше. Тут воно просто
  // передається далі — рішення приймає репозиторій, бо саме він тримає
  // блокування гравця і бачить усі рядки предмета.
  //
  // Раніше його не передавали взагалі, і лот завжди дорівнював одному рядку
  // player_items. Через це гравець, у якого стак розкладений на два рядки
  // (46 + 250, клієнт малює 296), виставляв «296» і отримував лот на 46 —
  // список свідків цієї поломки закінчувався тим, що вибрати кількість було
  // просто нічим.
  safeOn('marketList', ({ item, price } = {}) => s.act('marketList', 'marketListError', async (t, pid) => {
    await items.lockPlayer(t, pid);
    const row = await items.resolveRow(t, pid, item || {}, 'inventory');
    if (!row) throw Object.assign(new Error('gone'), { userMessage: 'Предмет не найден — список обновлён' });
    const vip = await progression.vipOf(t, pid);
    const res = await market.list(t, pid, row, price, {
      vipLevel: vip.level, qty: item ? item.qty : null,
    });
    await pushAll(t);
    s.socket.emit('marketListed', { listing: res.listing || res });
    return res;
    // The three market rows are the ones an admin reads back most often, because
    // a lot is the only way an item legitimately crosses accounts. Which lot,
    // which item, what price — none of it was recorded.
  }, r => r && {
    предмет: _itemName(r.item), цена: r.price, лот: r.listingId || r.id,
  }));

  safeOn('marketCancel', ({ listingId } = {}) => s.act('marketCancel', 'marketError', async (t, pid) => {
    const id = rowId(listingId);
    if (!id) fail('Лот не найден — список обновлён', 'bad_listing');
    const res = await market.cancel(t, pid, id);
    await pushAll(t);
    s.socket.emit('marketCancelled', res);
    return res;
  }, r => r && { listingId: r.listingId, item: r.item, delivered: r.delivered }));

  // The buy path. Everything that used to be five branches and a refund is one
  // call — money, item and listing move together or none of them does.
  safeOn('marketBuy', ({ listingId } = {}) => s.act('marketBuy', 'marketError', async (t, pid) => {
    const id = rowId(listingId);
    if (!id) fail('Лот не найден — список обновлён', 'bad_listing');
    const res = await market.buy(t, pid, id);
    // Сезон 4, ежедневные: купить и продать на маркете на 3 GRAM. Продавец
    // может быть не в сети — его счётчик двигается по id, уведомление ниже.
    await seasonTasks.bumpIn(t, s, 'mbuy', res.price);
    const sellerTask = await progression.bumpSeasonTask(t, res.sellerId, 'msell', res.price);
    // Достижения. Продавца может не быть в сети — счётчик по id, без
    // уведомления: окно покажет готовое, когда он его откроет.
    await ach.bumpIn(t, s, 'mktBuy', 1);
    await ach.bumpIn(t, { playerId: res.sellerId }, 'mktSell', 1);
    await pushAll(t);
    // Buying counts toward VIP, and the panel reads its level from this reply.
    const vip = await progression.vipOf(t, pid);
    s.socket.emit('marketBought', {
      ...res,
      vipData: { level: vip.level, deposited: vip.deposited, pending: vip.pending },
    });

    // Tell the seller, if they are online. Best-effort: a seller who is
    // offline must not fail someone else's purchase, and their balance is
    // already correct in the database either way — this is a notification,
    // not the payment.
    const sellerSock = deps.socketForPlayerId && deps.socketForPlayerId(res.sellerId);
    if (sellerSock && sellerTask && sellerTask.completed) {
      sellerSock.emit('seasonTaskDone', { task: 'msell', points: sellerTask.points, total: sellerTask.total });
    }
    // Продавца нет в игре — пуш в приложение (server/push.js), если оно у него
    // стоит. Тот же текст, что тост «Продано» в игре.
    if (!sellerSock) {
      require('../push').sendToPlayer(res.sellerId, {
        title: '💰 Лот продан', channel: 'personal', tag: 'market',
        body: `${_itemName(res.item)} — за ${res.price} GRAM. Получено ${res.payout} GRAM.`,
      }).catch(err => console.error('[push] marketSold:', err.message));
    }
    if (sellerSock) {
      // item and price too: the seller's toast names what sold and for how
      // much, and without them it read "Продано: undefined за undefined".
      sellerSock.emit('marketSold', {
        listingId: res.listingId, payout: res.payout, fee: res.fee,
        price: res.price, item: res.item,
      });
      // And the money. The payout was credited inside the transaction above,
      // but the seller was only TOLD that a sale happened — their GRAM counter
      // kept the number it had at login until they reloaded the game.
      //
      // Through the seller's own session, so the balance is read from the
      // database and pushed the one way every other balance is.
      const sellerSess = sellerSock.data && sellerSock.data.session;
      if (sellerSess && sellerSess.authed) {
        sellerSess.pushBalances().catch(err =>
          console.error('[marketBuy] seller balance:', err.message));
      }
    }
    // ── вторая половина сделки ────────────────────────────────────────────
    // Покупка происходит в транзакции ПОКУПАТЕЛЯ, поэтому у продавца в ленте
    // не было ни строки: вещь ушла с аккаунта, и в его собственном журнале
    // этого не видно. Здесь пишется его строка — что продал, кому и за
    // сколько. Имена обеих сторон, а не только id: в ленте админки читают
    // ники, а не числа.
    try {
      // _twoSides(t, я, другой): self — это ПОКУПАТЕЛЬ (pid, чья транзакция),
      // other — продавец. Раньше стороны были перепутаны: у продавца в ленте
      // «покупатель» был он сам, а у покупателя «продавец» — тоже он сам.
      const who = await _twoSides(t, pid, res.sellerId);
      plog.log(res.sellerId, 'marketSold', {
        предмет: _itemName(res.item), покупатель: who.self, цена: res.price,
        комиссия: res.fee, получено: res.payout, лот: res.listingId,
      });
      res._sellerName = who.other;
    } catch { /* журнал не имеет права сорвать покупку */ }
    return res;
    // Обе стороны в одной строке: это единственная запись, где вещь уходит с
    // одного аккаунта и приходит на другой, и вопрос всегда про обе половины.
  }, r => r && {
    предмет: _itemName(r.item), продавец: r._sellerName || r.sellerId,
    цена: r.price, комиссия: r.fee, лот: r.listingId,
  }));

  safeOn('marketBrowse', ({ slot = null, offset = 0 } = {}) => s.act('marketBrowse', 'marketError', async (t) => {
    // Wrapped, like marketMyListingsData right below. A bare array arrives as
    // `{ listings: undefined }` on the other side, so the market browser was
    // empty no matter what was for sale.
    s.socket.emit('marketBrowseData', {
      listings: await market.browse(t, {
        slot: typeof slot === 'string' ? slot : null,
        offset: idx(offset) || 0,
      }),
    });
  }));

  safeOn('marketMyListings', () => s.act('marketMyListings', 'marketError', async (t, pid) => {
    s.socket.emit('marketMyListingsData', { listings: await market.mine(t, pid) });
  }));

  // ── «Показать в чате» ────────────────────────────────────────────────────
  // Свой активный лот → карточка в общий Telegram-чат (server/market-share.js).
  // Только с действующим сезонным билетом (было — VIP 5+), 3 раза в сутки.
  // Попытка списывается в этой транзакции и откатывается вместе с ней, если
  // отправка не удалась.
  safeOn('marketShare', ({ listingId } = {}) => s.act('marketShare', 'marketError', async (t, pid) => {
    const id = rowId(listingId);
    if (!id) fail('Лот не найден — список обновлён', 'bad_listing');
    const vip = await progression.vipOf(t, pid);
    if (!(vip.seasonTicket && require('../../shared/definitions').seasonTicketPeriodOn())) {
      fail('Показ лота в чате доступен только с сезонным билетом', 'ticket_required');
    }
    const lot = await market.byId(t, id);
    if (!lot || lot.sellerId !== Number(pid) || lot.status !== 'active') {
      fail('Лот не найден — список обновлён', 'bad_listing');
    }
    const att = await progression.takeAttempt(t, pid, share.MARKET_SHARE_MODE, share.MARKET_SHARE_PER_DAY);
    if (!att) fail(`Сегодня лоты уже показаны ${share.MARKET_SHARE_PER_DAY} раза — приходите завтра`, 'share_limit');
    const sent = await tgGame.send(share.chatId(), share.buildCard(lot), { buttons: share.buttons() });
    if (!sent.ok) fail('Не удалось отправить в чат — попробуйте позже', 'share_failed');
    s.socket.emit('marketShared', { listingId: id, left: att.left });
    return { listingId: id, left: att.left, item: lot.item };
  }, r => r && { лот: r.listingId, предмет: _itemName(r.item), осталось: r.left }));

  safeOn('marketShareLeft', () => s.act('marketShareLeft', 'marketError', async (t, pid) => {
    const left = await progression.attemptsLeft(t, pid, share.MARKET_SHARE_MODE, share.MARKET_SHARE_PER_DAY);
    s.socket.emit('marketShareLeftData', { left, max: share.MARKET_SHARE_PER_DAY, vip: share.MARKET_SHARE_VIP });
  }));

  safeOn('marketHistory', () => s.act('marketHistory', 'marketError', async (t, pid) => {
    s.socket.emit('marketHistoryData', { entries: await market.history(t, pid) });
  }));

  safeOn('marketVolume', () => s.act('marketVolume', 'marketError', async (t, pid) => {
    s.socket.emit('marketVolumeData', await market.volume(t, pid));
  }));

  // ── GRAM ─────────────────────────────────────────────────────────────────
  // A deposit is an INTENT now. The client asks for an address and a memo; it
  // does not state an amount, because the amount is whatever arrives on the
  // chain. That single change is what retires "send 0.1 TON, request 1000
  // GRAM, hope the admin is tired".
  //
  // NO PAYLOAD IS READ, and that is the other half of it. A client-supplied
  // memo is the same class of bug as a client-supplied price, only worse:
  // the memo is the ONLY thing that says whose an incoming transfer is (see
  // _memo, repos/gram.js), so a client that could name one could name someone
  // else's and be handed their money. The player RECEIVES a code; they never
  // send one. The shipped client used to send `{ amount, memo }` here and this
  // handler has always ignored both — the client is now changed to match, and
  // this signature is what keeps it that way.
  safeOn('gramDepositRequest', () => s.act('gramDepositRequest', 'gramError', async (t, pid) => {
    const intent = await gram.createIntent(t, pid);
    // Its own event rather than gramTxCreated. An intent is not a transaction
    // that happened: its `amount` is the minimum standing in for a figure only
    // the chain knows, so feeding it to the history list drew a "Пополнение
    // +0.05 GRAM · Ожидание" row for a deposit the player had not made.
    // `reused` rides along because the modal has to be able to tell "here is
    // your code" from "here is the code you already have" — a player who
    // re-opens the panel and sees a countdown restart concludes the previous
    // code is dead and stops trusting the one already pasted into their wallet.
    s.socket.emit('gramDepositIntent', {
      memo: intent.memo, address: intent.address,
      minAmount: intent.minAmount, expiresAt: intent.expiresAt,
      reused: intent.reused,
    });
    return intent;
    // WHICH code this player was handed. When a transfer arrives carrying a
    // comment, this row is what turns it back into an account — and `reused`
    // separates re-opening the panel from minting a second code, which is the
    // difference between one player looking twice and one player accumulating
    // open intents.
  }, r => r && { memo: r.memo, intentId: r.id, reused: r.reused }));

  // ── USDT TRC-20 ──────────────────────────────────────────────────────────
  // Курс и минимум — из админки (repos/usdt.js). Сумму игрок называет сам, но
  // она только «сколько хочу»: сервер добавляет к ней уникальные копейки, и
  // именно по точной сумме перевод потом узнаётся. Зачисляется то, что пришло.
  safeOn('usdtInfo', () => s.act('usdtInfo', 'usdtError', async (t) => {
    s.socket.emit('usdtInfo', await usdt.publicInfo(t));
  }));

  safeOn('usdtDepositRequest', ({ amount } = {}) => s.act('usdtDepositRequest', 'usdtError', async (t, pid) => {
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0) throw Object.assign(new Error('amount'), { userMessage: 'Введите сумму USDT' });
    const it = await usdt.createIntent(t, pid, n);
    s.socket.emit('usdtDepositIntent', {
      amount: it.amount, address: it.address, rate: it.rate, gram: it.gram,
      expiresAt: it.expiresAt, network: 'TRC-20',
    });
    return it;
  }, r => r && { заявка: r.id, сумма: r.amount, курс: r.rate, gram: r.gram }));

  // «Я оплатил» — заявка уходит админам в бот (server/usdt-cards.js). Карточка
  // отправляется ПОСЛЕ коммита: откат не должен оставить в боте заявку,
  // которой нет в базе.
  safeOn('usdtDepositClaim', ({ txHash } = {}) =>
    s.act('usdtDepositClaim', 'usdtError', async (t, pid) => {
      const c = await usdt.claim(t, pid, txHash);
      s.socket.emit('usdtDepositClaimed', { id: c.id, amount: c.usdt, gram: c.gram });
      return c;
    }, r => r && { заявка: r.id, сумма: r.usdt, gram: r.gram, хэш: r.txHint ? r.txHint.slice(0, 12) + '…' : undefined })
      .then(async (c) => { if (c) await require('../usdt-cards').postClaim(c); }));

  safeOn('gramWithdrawRequest', ({ amount, address } = {}) =>
    s.act('gramWithdrawRequest', 'gramError', async (t, pid) => {
      const vip = await progression.vipOf(t, pid);
      if (vip.level < 3) {
        throw Object.assign(new Error('vip'), { userMessage: 'Вывод GRAM доступен с VIP 3' });
      }
      const req = await gram.requestWithdraw(t, pid, amount, address, {
        minAmount: GRAM_MIN_WITHDRAW, feePct: _GRAM_WITHDRAW_FEE_PCT,
      });
      await s.pushBalances(t);
      s.socket.emit('gramTxCreated', { tx: req, newBalance: (await money.balancesOf(t, pid)).gram });
      return req;
      // Вывод реальных денег — строка, к которой вернутся при любом споре.
      // Адрес обрезан: в ленте он нужен, чтобы узнать кошелёк, а не чтобы
      // копировать его оттуда.
    }, r => r && {
      сумма: r.amount, комиссия: r.fee, ксебе: r.payout,
      адрес: address ? String(address).slice(0, 12) + '…' : undefined,
      заявка: r.id,
    }).then(async (req) => {
      // Posted AFTER the transaction commits. Sending the admin card from
      // inside would announce a request that a later rollback un-made.
      if (!req) return;
      const w = await cards.loadWithdraw(req.id, _GRAM_WITHDRAW_FEE_PCT);
      if (w) await cards.postWithdrawRequest(w);
    }));

  safeOn('gramGetHistory', () => s.act('gramGetHistory', 'gramError', async (t, pid) => {
    s.socket.emit('gramHistory', { txs: await gram.historyOf(t, pid) });
  }));

};
