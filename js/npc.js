// ─────────────────────────────────────────────────────────
//  NPC DIALOG SYSTEM
// ─────────────────────────────────────────────────────────
// Which NPC dialog is currently on screen, or null. Only openNpc/closeNpc
// touch it: the handful of places that rewrite #npc-body directly are
// sub-panels of an already-open NPC, so the id stays true through them.
// Read by refreshStorageNpc (below) to tell "the storage panel is open and
// showing stale indices" from "nothing to redraw".
let _openNpcId = null;

function openNpc(npcId) {
  if (!npcId || !player) return;
  const def = NPC_DEF.find(n => n.id === npcId);
  if (!def) return;

  document.getElementById('npc-emoji-lbl').innerHTML = iconHTML(def.icon, 32, def.color);
  document.getElementById('npc-name-lbl').textContent  = def.name;
  document.getElementById('npc-desc-lbl').textContent  = def.desc;
  document.getElementById('npc-body').innerHTML = _buildNpcBody(npcId);
  // Кузнец оформлен отдельно (#npc-dialog[data-npc="craftsman"], css/style.css),
  // лавка и хранилище — как были.
  document.getElementById('npc-dialog').dataset.npc = npcId;
  const ov = document.getElementById('npc-overlay');
  ov.style.display = 'flex';
  _openNpcId = npcId;
}

// Re-renders whatever NPC panel is open, in place. The merchant shows the gold
// and the potion counts, and both now change server-side — buying used to
// re-open the panel itself right after mutating them locally, which stopped
// working the moment the purchase became a request: the reply arrives later, in
// network.js, with nothing to re-render it.
function refreshNpcPanel() {
  if (!_openNpcId || !player) return;
  const body = document.getElementById('npc-body');
  if (body) body.innerHTML = _buildNpcBody(_openNpcId);
}

function closeNpc() {
  document.getElementById('npc-overlay').style.display = 'none';
  // Storage moves are server-side now (storageDeposit/storageWithdraw), each
  // one applied and persisted as it happens — so there is nothing left here
  // that a flush on close would rescue.
  _openNpcId = null;
}

function _buildNpcBody(npcId) {
  if (npcId === 'merchant') return _merchantBody();
  if (npcId === 'craftsman') return _craftsmanBody();
  if (npcId === 'storage') return _storageBody();
  return '';
}

// ── Merchant ────────────────────────────────────────────
function _potImg(entry, size) {
  if (entry.img) return `<img src="${entry.img}" width="${size}" height="${size}" style="image-rendering:pixelated;vertical-align:middle;border-radius:2px;">`;
  return iconHTML(entry.icon || 'potion', size, '#90d653');
}

// How many potions one tap buys, shared by every row. 'max' is not a number
// but "as many as gold and the 999 cap allow", resolved per row when the shop
// is rendered — the two potions have different prices, so it can't be a single
// figure held here.
// POTION_CAP now lives in shared/definitions.js — the server enforces it in
// buyPotion, and a second `const` here is a duplicate declaration in the
// concatenated bundle, which is a SyntaxError that takes the client down.
const _POTION_QTY_PRESETS = [1, 10, 50, 100];
let _potionQty = 1;

function setPotionQty(q) {
  _potionQty = q;
  openNpc('merchant');
}

// Resolves the shared quantity against one shop row: how many the player has
// room for, and how many of those they can actually pay for.
function _potionBuyPlan(entry) {
  const cur  = (player.potionBag || {})[entry.itemId] || 0;
  const room = Math.max(0, POTION_CAP - cur);
  const afford = entry.price > 0 ? Math.floor((player.gold || 0) / entry.price) : room;
  const want = _potionQty === 'max' ? Math.min(room, afford) : _potionQty;
  return { cur, want, cost: entry.price * want, canBuy: want > 0 && want <= room && want <= afford };
}

function _merchantBody() {
  const p = player;
  const bag = p.potionBag || {};
  const total = (bag.pt1 || 0) + (bag.pt2 || 0);
  let html = `<div class="shop-gold">${iconHTML('coin',16,'#e3941d')} ${typeof t === 'function' ? t('npcGoldLbl') : 'Золото'}: <b>${Math.floor(p.gold)}</b> · ${typeof t === 'function' ? t('npcHpPotionsLbl') : 'Зелий HP'}: <b>${total}/${POTION_CAP}</b></div>`;

  // Quantity picker — applies to every row below it.
  html += '<div class="shop-sec">' + (typeof t === 'function' ? t('npcQtyHdr') : 'Сколько покупать') + '</div>';
  html += '<div class="shop-qty">' + _POTION_QTY_PRESETS.map(q =>
    `<button class="shop-qty-btn${_potionQty === q ? ' on' : ''}" onclick="setPotionQty(${q})">×${q}</button>`
  ).join('') +
    `<button class="shop-qty-btn${_potionQty === 'max' ? ' on' : ''}" onclick="setPotionQty('max')">${typeof t === 'function' ? t('npcQtyMax') : 'Макс'}</button>` +
  '</div>';

  // HP potions
  html += '<div class="shop-sec">' + (typeof t === 'function' ? t('npcHealPotionsHdr') : 'Зелья лечения') + '</div><div class="shop-list">';
  MERCHANT_SHOP_UI.filter(e => {
    const def = ITEM_DEF.find(d => d.id === e.itemId);
    return def && def.slot === 'use';
  }).forEach((entry) => {
    const idx = MERCHANT_SHOP_UI.indexOf(entry);
    const { cur, want, cost, canBuy } = _potionBuyPlan(entry);
    // Falls back to the price of one when nothing can be bought, so a
    // disabled button still says what the potion costs instead of "0".
    const btnQty  = canBuy ? want : (_potionQty === 'max' ? 1 : _potionQty);
    const btnCost = canBuy ? cost : entry.price * btnQty;
    html += `<div class="shop-row">
      <span class="shop-item-icon">${_potImg(entry, 22)}</span>
      <div class="shop-item-info">
        <span class="shop-item-name">${entry.name}</span>
        <span class="shop-item-stat">${entry.desc} · <b style="color:#90d653">×${cur}</b></span>
      </div>
      <button class="shop-btn${canBuy ? '' : ' disabled'}" onclick="buyPotion(${idx},${want})">
        ${btnQty > 1 ? `<span class="shop-btn-qty">×${btnQty}</span> ` : ''}${btnCost}${iconHTML('coin',14,'#e3941d')}
      </button>
    </div>`;
  });
  html += '</div>';

  // Банки ЦП — за Liberty, CP_POTION.price за штуку (buyCpPotions на сервере).
  {
    const nx = window._nexumBalance || 0;
    const have = (bag[CP_POTION.id] || 0);
    const room = Math.max(0, CP_POTION_CAP - have);
    const afford = CP_POTION.price > 0 ? Math.floor(nx / CP_POTION.price) : room;
    const want = _potionQty === 'max' ? Math.min(room, afford) : _potionQty;
    const canBuy = want > 0 && want <= room && want <= afford;
    const btnQty = canBuy ? want : (_potionQty === 'max' ? 1 : _potionQty);
    html += `<div class="shop-sec">Банки ЦП &nbsp;·&nbsp; ${typeof _nexumIconHtml === 'function' ? _nexumIconHtml(14) : ''} Liberty: <b>${Math.floor(nx)}</b></div><div class="shop-list">`;
    html += `<div class="shop-row">
      <span class="shop-item-icon"><img src="${CP_POTION.img}" width="22" height="22" style="image-rendering:pixelated"></span>
      <div class="shop-item-info">
        <span class="shop-item-name">${CP_POTION.name}</span>
        <span class="shop-item-stat">+${Math.round(CP_POTION.pct * 100)}% ЦП · <b style="color:#f59a3c">×${have}</b></span>
      </div>
      <button class="shop-btn${canBuy ? '' : ' disabled'}" onclick="buyCpPotion(${want})">
        ${btnQty > 1 ? `<span class="shop-btn-qty">×${btnQty}</span> ` : ''}${CP_POTION.price * btnQty} Liberty
      </button>
    </div></div>`;
  }

  // Teleport stones — the one merchant row NOT priced in gold. Liberty is
  // server-authoritative (see buyTeleportStone, server/index.js), so unlike
  // every row above, the button only ever asks; the actual stone and the new
  // balance come back through 'teleportStoneBought' (js/network.js).
  const tsMat = typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS.find(m => m.id === 'teleport_stone') : null;
  if (tsMat) {
    const tsHave = typeof countMaterial === 'function' ? countMaterial('teleport_stone') : 0;
    const tsAfford = TELEPORT_STONE_PRICE > 0 ? Math.floor((window._nexumBalance || 0) / TELEPORT_STONE_PRICE) : 0;
    const tsWant = _potionQty === 'max' ? tsAfford : _potionQty;
    const tsCost = TELEPORT_STONE_PRICE * tsWant;
    const tsCanBuy = tsWant > 0 && tsAfford >= tsWant;
    html += `<div class="shop-sec">${typeof t === 'function' ? t('teleportStoneMerchantHdr') : 'Камни телепортации'}
      &nbsp;·&nbsp; ${typeof _nexumIconHtml === 'function' ? _nexumIconHtml(14) : ''} Liberty: <b>${window._nexumBalance || 0}</b></div><div class="shop-list">`;
    html += `<div class="shop-row">
      <span class="shop-item-icon">${_matIcon(tsMat, 22)}</span>
      <div class="shop-item-info">
        <span class="shop-item-name">${tsMat.name}</span>
        <span class="shop-item-stat">${typeof t === 'function' ? t('teleportStoneMerchantSub') : 'Телепорт в центральный зал (каст 7 сек)'} · <b style="color:#7fd7ff">×${tsHave}</b></span>
      </div>
      <button class="shop-btn${tsCanBuy ? '' : ' disabled'}" onclick="buyTeleportStone(${tsWant})">
        ${tsWant > 1 ? `<span class="shop-btn-qty">×${tsWant}</span> ` : ''}${tsCost} Liberty
      </button>
    </div>`;
    html += '</div>';
  }
  return html;
}

// A request now. The server holds the gold and the potion bag, charges the
// price from the shared catalog and answers with goldSync + potionBag — see
// the buyPotion handler in server/index.js. Deducting here and letting the
// save carry it is what made the price and the balance client-authored.
function buyPotion(idx, qty) {
  const entry = MERCHANT_SHOP_UI[idx];
  if (!entry || !player) return;
  const n = Math.max(1, Math.floor(qty) || 1);
  // Local pre-checks are courtesy so an obviously impossible tap never leaves
  // the device; both are enforced again server-side.
  const cur = (player.potionBag || {})[entry.itemId] || 0;
  if (cur + n > POTION_CAP) { _shopMsg(typeof t === 'function' ? t('npcMaxPotions') : 'Максимум 999 зелий!'); return; }
  if (player.gold < entry.price * n) { _shopMsg(typeof t === 'function' ? t('npcNotEnoughGold') : 'Мало золота!'); return; }
  netBuyPotion(idx, n);
}

// Банки ЦП за Liberty: проверка здесь — вежливость, списывает и решает сервер.
function buyCpPotion(qty) {
  if (!player) return;
  const n = Math.max(1, Math.floor(qty) || 1);
  if ((window._nexumBalance || 0) < CP_POTION.price * n) { _shopMsg(`Нужно ${CP_POTION.price * n} Liberty`); return; }
  if (typeof netBuyCpPotion === 'function') netBuyCpPotion(n);
}

// Liberty-priced, unlike buyPotion above — the charge and the grant both
// happen server-side (buyTeleportStone, server/index.js), so this is only a
// courtesy pre-check before asking; the real inventory/balance come back via
// 'teleportStoneBought' (onTeleportStoneBought, js/ui.js).
function buyTeleportStone(qty) {
  if (!player) return;
  const n = Math.max(1, Math.floor(qty) || 1);
  const cost = TELEPORT_STONE_PRICE * n;
  if ((window._nexumBalance || 0) < cost) { _shopMsg(typeof t === 'function' ? t('npcNotEnoughLiberty') : 'Мало Liberty!'); return; }
  // ── спрашиваем, прежде чем списать ──────────────────────────────────────
  // Единственная строка лавки, которая тратит Liberty, — а Liberty покупают
  // за настоящие деньги. Соседние ряды (зелья) стоят золото и списываются по
  // одному касанию; тот же жест в тесном списке промахом по этой кнопке
  // снимал валюту без единого вопроса, и вернуть её нечем. Причём с ×max
  // одно касание могло увести весь баланс сразу.
  //
  // Модалка общая (_showConfirmModal, js/clans.js) — она и написана для
  // «следующей кнопки, которую жалко нажать случайно».
  const mat = typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS.find(m => m.id === 'teleport_stone') : null;
  const name = (mat && mat.name) || 'Камень телепортации';
  const text = typeof tVars === 'function'
    ? tVars('teleportStoneBuyConfirm', { name, n, cost })
    : `Купить ${name} ×${n} за ${cost} Liberty?`;
  const okLbl = typeof t === 'function' ? t('buyBtn') : 'Купить';
  if (typeof _showConfirmModal !== 'function') { netBuyTeleportStone(n); return; }
  _showConfirmModal(text, () => netBuyTeleportStone(n), okLbl);
}

// ── Craftsman ───────────────────────────────────────────
let _craftsmanTab = 'items'; // 'items' | 'mats' | 'consumables' | 'runes' | 'helpers'

function _matIcon(mat, size) {
  if (!mat) return '?';
  if (mat.img) {
    // pixelated нужен пиксель-арту и вредит рисованному: руда приходит
    // картинкой в 64 px и на 22 px с ним идёт рваными ступеньками.
    const rend = mat.smooth ? 'auto' : 'pixelated';
    return `<img src="${mat.img}" width="${size}" height="${size}" style="image-rendering:${rend};vertical-align:middle;border-radius:2px;">`;
  }
  // Значок без картинки красится по редкости материала. Пока у руды нет
  // своего арта, это единственное, что отличает обычную от легендарной в
  // списке: пять одинаковых серых значков читались бы как один материал,
  // выведенный пять раз.
  return iconHTML(mat.icon || '', size, RARITY_COLOR[mat.rarity] || '#aea599');
}

function _matAvailable(m) {
  if (m.minEnhance != null) return countEnhancedItem(m.id, m.minEnhance) >= m.n;
  return countMaterial(m.id) >= m.n;
}

// Шанс успеха — полоской, а не голым числом: 30% и 90% должны выглядеть
// по-разному ещё до того, как прочитаешь цифру.
function _craftChanceHTML(chance) {
  const pct = Math.round((Number(chance) || 0) * 100);
  const tone = pct >= 80 ? 'hi' : pct >= 40 ? 'mid' : 'lo';
  return `<div class="craft-chance ${tone}">
    <div class="craft-chance-top"><span>${typeof t === 'function' ? t('craftChanceLbl') : 'Шанс успеха: '}</span><b>${pct}%</b></div>
    <div class="craft-chance-bar"><i style="width:${pct}%"></i></div>
  </div>`;
}

function _setCraftsmanTab(tab) {
  _craftsmanTab = tab;
  document.getElementById('npc-body').innerHTML = _buildNpcBody('craftsman');
  // На узком экране полоса вкладок листается (css: .craft-tabs) — выбранная
  // не должна оставаться за краем.
  const strip = document.querySelector('#npc-body .craft-tabs');
  const act = strip && strip.querySelector('.craft-tab.active');
  if (strip && act && strip.scrollWidth > strip.clientWidth) {
    strip.scrollLeft = Math.max(0, act.offsetLeft - (strip.clientWidth - act.offsetWidth) / 2);
  }
}

function _craftsmanBody() {
  const p = player;
  const tab = (id, ico, key, dflt) => `<button class="craft-tab${_craftsmanTab === id ? ' active' : ''}" onclick="_setCraftsmanTab('${id}')"><span class="craft-tab-ico">${ico}</span>${typeof t === 'function' ? t(key) : dflt}</button>`;
  const tabs = `<div class="craft-tabs">
    ${tab('items', '⚔️', 'craftTabItems', 'Предметы')}
    ${tab('mats', '📜', 'craftTabMats', 'Материалы')}
    ${tab('consumables', '🧪', 'craftTabConsumables', 'Расходники')}
    ${tab('runes', '🔮', 'craftTabRunes', 'Руны')}
    ${tab('helpers', '🧚', 'craftTabHelpers', 'Помощники')}
    ${tab('exchange', '📚', 'craftTabExchange', 'Обмен')}
  </div>`;

  let html = `<div class="shop-gold craft-wallet">
    <span class="craft-coin">${iconHTML('coin', 16, '#e3941d')}<b>${Math.floor(p.gold).toLocaleString('ru-RU')}</b></span>
    <span class="craft-coin">${_nexumIconHtml(16)}<b>${(window._nexumBalance || 0).toLocaleString('ru-RU')}</b><small>Liberty</small></span>
  </div>`;
  html += tabs;
  html += _craftsmanTab === 'items' ? _craftsmanItemsTab()
    : _craftsmanTab === 'consumables' ? _craftsmanConsumablesTab()
    : _craftsmanTab === 'runes' ? _craftsmanRunesTab()
    : _craftsmanTab === 'helpers' ? (typeof helperCraftTabHTML === 'function' ? helperCraftTabHTML() : '')
    : _craftsmanTab === 'exchange' ? _craftsmanExchangeTab()
    : _craftsmanMatsTab();
  return html;
}

// ── вкладка «Руны» ──────────────────────────────────────────────────────────
// Десять рецептов: два вида (доспех/оружие) на пять редкостей. Редкость
// решает ОДНО — сколько характеристик будет у руны; какие именно и какого
// цвета, решает бросок на сервере, и заранее этого не знает никто.
//
// Шанс пишется на кнопке, а не прячется в подсказке: 30% значит, что семь
// попыток из десяти не дадут ничего, и узнать об этом игрок должен до того,
// как заплатит, а не после.
function _craftsmanRunesTab() {
  // Сетка — значит карточка рецепта закрыта. Без этого сброса ответ сервера,
  // пришедший после того, как игрок уже вернулся в сетку (или ушёл в другую
  // вкладку и обратно), попытался бы перерисовать карточку, которой на
  // экране больше нет — см. _refreshRuneTab ниже.
  _openRuneRecipe = null;
  const recipes = typeof RUNE_CRAFT_RECIPES !== 'undefined' ? RUNE_CRAFT_RECIPES : [];
  if (!recipes.length) return '<div class="craft-empty">Рецепты рун недоступны</div>';
  let html = '';
  for (const kind of ['armor', 'weapon']) {
    const hdr = kind === 'armor' ? 'Руны доспеха' : 'Руны оружия';
    const color = kind === 'armor' ? '#7fb0d8' : '#d8907f';
    html += `<div class="craft-group-hdr" style="color:${color}">${hdr}</div><div class="craft-items-grid">`;
    recipes.filter(r => r.kind === kind).forEach(rec => {
      const id = runeCatalogId(kind, rec.rarity);
      const def = itemCatalogBase(id);
      if (!def) return;
      const rc = RARITY_COLOR[rec.rarity] || '#aea599';
      // Цена руны — руда, и видно её сразу: «есть/нужно». Иначе единственный
      // способ узнать, хватает ли, — нажать и получить отказ.
      const need = (rec.mats || [])[0];
      const have = need ? countMaterial(need.id) : 0;
      const enough = !need || have >= need.n;
      const can = invHasSpace() && enough;
      // «N хар.» под названием редкости убрана по просьбе владельца — та же
      // цифра уже стоит в описании карточки рецепта (openRuneCraftModal),
      // открывающейся по клику на эту же ячейку, и в сетке она была голой
      // строкой без объяснения, что за характеристики.
      //
      // Счётчик «есть/нужно» и подсказка про шанс под сеткой — тоже убраны
      // по просьбе владельца. Зелёная подсветка ячейки (класс .craftable,
      // css/style.css) никуда не делась и по-прежнему честно показывает,
      // хватает ли руды, — без самих цифр.
      html += `<div class="craft-item-cell${can ? ' craftable' : ''}" onclick="openRuneCraftModal('${kind}','${rec.rarity}')" style="--rc:${rc}">
        <div class="craft-item-cell-icon">${_itemIcon(def, 32)}</div>
        <div class="craft-item-cell-name" style="color:${rc}">${_RARITY_NAMES[rec.rarity] || rec.rarity}</div>
      </div>`;
    });
    html += '</div>';
  }

  // ── переплавка руды ─────────────────────────────────────────────────────
  // Рецепты те же и в той же таблице (MAT_UPGRADE_RECIPES), что у свитков, —
  // и открываются тем же окном openMatModal по НАСТОЯЩЕМУ индексу в ней.
  // Перенумеровать их под эту вкладку значило бы завести второй порядок и
  // однажды открыть не тот рецепт.
  const ladder = [];
  MAT_UPGRADE_RECIPES.forEach((recipe, idx) => {
    if (!_isOreRecipe(recipe)) return;
    const fromMat = CRAFT_MATS.find(m => m.id === recipe.from);
    const toMat = CRAFT_MATS.find(m => m.id === recipe.to);
    if (!fromMat || !toMat) return;
    const have = countMaterial(recipe.from);
    const enough = have >= recipe.count;
    const can = enough && invHasSpace();
    const rc = RARITY_COLOR[toMat.rarity] || '#aea599';
    // Соотношение «10 → 1», счётчик «есть/нужно» и подсказка про шанс дропа
    // под сеткой — убраны по просьбе владельца. Переплавка теперь всегда
    // стопроцентная (см. MAT_UPGRADE_RECIPES), так что «· 100%» в подписи
    // всё равно ничего не решала; зелёная подсветка ячейки (.craftable)
    // по-прежнему честно показывает, хватает ли руды.
    ladder.push(`<div class="craft-item-cell${can ? ' craftable' : ''}" onclick="openMatModal(${idx})" style="--rc:${rc}">
      <div class="craft-item-cell-icon">${_matIcon(toMat, 32)}</div>
      <div class="craft-item-cell-name" style="color:${rc}">${toMat.name}</div>
    </div>`);
  });
  if (ladder.length) {
    html += `<div class="craft-group-hdr" style="color:#c9a24b">Переплавка руды</div>`
      + `<div class="craft-items-grid">${ladder.join('')}</div>`;
  }
  return html;
}

// ── карточка рецепта — тем же экраном, что у «Предметов» и «Расходников» ───
// Раньше клик по ячейке сразу спрашивал «Выковать?» во всплывающем окне: ни
// описания, ни списка того, что нужно — просто вопрос. У остальных вкладок
// клик открывает карточку рецепта (openCraftModal, openBuffPotionCraftModal)
// — иконку, что это, список требований с «есть/нужно» и уже там кнопку
// «Крафтить». Здесь та же карточка. Точного процента характеристик она
// показать не может: цвет каждой строки решает бросок при ковке, а до неё
// известно только СКОЛЬКО строк выпадет и ИЗ КАКОГО набора.
let _pendingRuneCraft = null;   // {kind,rarity} — запрос в пути, кнопка занята
let _openRuneRecipe = null;     // {kind,rarity} какая карточка открыта; null — сетка

function openRuneCraftModal(kind, rarity) {
  const rec = (typeof RUNE_CRAFT_RECIPES !== 'undefined' ? RUNE_CRAFT_RECIPES : [])
    .find(r => r.kind === kind && r.rarity === rarity);
  if (!rec || !player) return;
  const id = runeCatalogId(kind, rarity);
  const def = itemCatalogBase(id);
  if (!def) return;
  _openRuneRecipe = { kind, rarity };

  const rc = RARITY_COLOR[rarity] || '#aea599';
  const pending = !!(_pendingRuneCraft && _pendingRuneCraft.kind === kind && _pendingRuneCraft.rarity === rarity);

  // Набор характеристик, из которого бросает ковка, — тот же список и те же
  // имена (RUNE_STAT_NAME), какими подписана уже готовая руна: разойтись
  // описанию и результату негде.
  const pool = kind === 'weapon'
    ? (typeof RUNE_WEAPON_STATS !== 'undefined' ? RUNE_WEAPON_STATS : [])
    : (typeof RUNE_ARMOR_STATS !== 'undefined' ? RUNE_ARMOR_STATS : []);
  const poolNames = pool.map(s => (typeof RUNE_STAT_NAME !== 'undefined' && RUNE_STAT_NAME[s]) || s).join(', ');
  const n = (typeof RUNE_STAT_COUNT !== 'undefined' && RUNE_STAT_COUNT[rarity]) || 0;

  const need = (rec.mats || [])[0];
  const matDef = need ? CRAFT_MATS.find(m => m.id === need.id) : null;
  const have = need ? countMaterial(need.id) : 0;
  const enough = !need || have >= need.n;
  const matsHtml = need ? `<div class="craft-req-row">
    <span class="craft-req-icon">${matDef ? _matIcon(matDef, 20) : need.id}</span>
    <span class="craft-req-name">${matDef ? matDef.name : need.id}</span>
    <span class="craft-req-count" style="color:${enough ? '#98e456' : '#eb4e61'}">${have}/${need.n}</span>
  </div>` : '';

  const canCraft = !pending && invHasSpace() && enough;

  // Подсказка под шансом («при неудаче руда сгорает…») убрана по просьбе
  // владельца — карточка заканчивается сразу кнопкой, без пояснительного
  // абзаца снизу, как и у остальных рецептов (openCraftModal рядом не имеет
  // такого блока вовсе).
  document.getElementById('npc-body').innerHTML = `
    <button class="craft-back-btn" onclick="_setCraftsmanTab('runes')">${typeof t === 'function' ? t('craftBackBtn') : '← Назад'}</button>
    <div class="craft-detail-header" style="--rc:${rc}">
      <div class="craft-detail-icon">${_itemIcon(def, 52)}</div>
      <div class="craft-detail-info">
        <div class="craft-detail-name" style="color:${rc};text-shadow:0 0 8px ${rc}66">${def.name}</div>
        <div class="craft-detail-stats">${n} случайных характеристик из: ${poolNames}</div>
      </div>
    </div>
    <div class="craft-reqs-title">${typeof t === 'function' ? t('craftRequiredLbl') : 'Требуется:'}</div>
    <div class="craft-reqs-list">${matsHtml}</div>
    ${_craftChanceHTML(rec.chance)}
    <button class="shop-btn craft-do-btn${canCraft ? '' : ' disabled'}" onclick="craftRune('${kind}','${rarity}')">${pending ? (typeof t === 'function' ? t('listingBusyLbl') : '...') : (typeof t === 'function' ? t('craftDoBtn') : 'Крафтить')}</button>
  `;
}

// Сама ковка. Платное и с шансом, но вопрос уже задан самой карточкой — всё,
// что нужно знать («хватает ли руды», «какой шанс», «что сгорит»), на экране
// с момента клика по ячейке, и второе всплывающее окно с тем же текстом было
// бы лишним нажатием, а не защитой от ошибки.
function craftRune(kind, rarity) {
  const rec = (typeof RUNE_CRAFT_RECIPES !== 'undefined' ? RUNE_CRAFT_RECIPES : [])
    .find(r => r.kind === kind && r.rarity === rarity);
  if (!rec || !player || _pendingRuneCraft) return;
  if (!netIsLive()) { _shopMsg(typeof t === 'function' ? t('noServerConn') : 'Нет соединения с сервером'); return; }
  if (!invHasSpace()) { _shopMsg(typeof t === 'function' ? t('invFull') : 'Инвентарь полон!'); return; }
  const need = (rec.mats || [])[0];
  const have = need ? countMaterial(need.id) : 0;
  if (need && have < need.n) {
    const matDef = CRAFT_MATS.find(m => m.id === need.id);
    _shopMsg(`Нужно ${need.n} × ${matDef ? matDef.name : need.id} (есть ${have})`);
    return;
  }
  _pendingRuneCraft = { kind, rarity };
  openRuneCraftModal(kind, rarity);   // перерисовать с занятой кнопкой
  netCraftRune(kind, rarity);
}

// Перерисовка после ответа сервера. Открытая карточка рецепта обновляется НА
// МЕСТЕ, тем же экраном, а не возвратом в сетку: ковка проваливается в семи
// случаях из десяти, и «нажал — вернулся в список — ищи ту же ячейку заново»
// было бы наказанием за обычный исход, а не за ошибку. Возврат в сетку
// остаётся только тогда, когда карточка и не была открыта (перерисовка
// баланса на самой сетке).
function _refreshRuneTab() {
  if (!document.getElementById('npc-body')) return;
  if (_openRuneRecipe) { openRuneCraftModal(_openRuneRecipe.kind, _openRuneRecipe.rarity); return; }
  if (_craftsmanTab === 'runes') _setCraftsmanTab('runes');
}

// The ordinary common→legendary gear tiers used to fill this tab (uncommon/
// rare/epic/legendary RARITIES groups, one per tier) — removed by owner
// request, along with their GEAR_TIER_CRAFT_RECIPES/GEAR_CRAFT_RECIPES
// tables (shared/definitions.js). Уникальное оружие and Уникальные сеты are
// what's left, each its own group below.
function _craftsmanItemsTab() {
  let html = _uniqueCraftGroupHTML();
  html += _uniqueSetCraftGroupHTML();
  return html;
}

// Уникальное оружие — its own group at the bottom of the Предметы tab.
// Filtered to the player's own class: each weapon is single-class, so showing
// all ten would be eight cells nobody can ever equip. The shard requirement is
// the same for every class anyway, so nothing is hidden by narrowing it.
function _uniqueCraftGroupHTML() {
  if (typeof UNIQUE_CRAFT_RECIPES === 'undefined' || !player) return '';
  const entries = ITEM_CRAFT_RECIPES
    .map((rec, idx) => ({ rec, idx, item: rec.itemId ? ITEM_DEF.find(i => i.id === rec.itemId) : null }))
    .filter(({ rec, item }) => rec.unique && item &&
      (!item.forClass || item.forClass.includes(player.type)));
  if (!entries.length) return '';

  let html = `<div class="craft-group-hdr" style="color:#d9b3ff">${typeof t === 'function' ? t('craftUniqueHdr') : 'Уникальное оружие'}</div>`;
  const _lv = typeof UNIQUE_SHARD_MIN_LEVEL !== 'undefined' ? UNIQUE_SHARD_MIN_LEVEL : 15;
  html += `<div class="craft-mats-info">${typeof tVars === 'function' ? tVars('craftUniqueNote', { lv: _lv }) : ''}</div>`;
  html += '<div class="craft-items-grid">';
  entries.forEach(({ rec, idx, item }) => {
    const rc = RARITY_COLOR[item.rarity] || '#aea599';
    const canCraft = invHasSpace() && rec.mats.every(m => _matAvailable(m));
    html += `<div class="craft-item-cell${canCraft ? ' craftable' : ''}" onclick="openCraftModal(${idx})" style="--rc:${rc}">
      <div class="craft-item-cell-icon">${_itemIcon(item, 32)}</div>
      <div class="craft-item-cell-name" style="color:${rc}">${item.name}</div>
    </div>`;
  });
  html += '</div>';
  return html;
}

// Уникальные сеты — unlike _uniqueCraftGroupHTML above, NOT filtered to the
// player's own class: "будут показываться все" (owner's own words) — every
// class's set is shown to everyone, only EQUIPPING is class-locked (see
// equipItem's forClass check, server/handlers2/items.js). Grouped one
// sub-heading per class so 42 cells in one flat grid doesn't read as an
// undifferentiated wall. openCraftModal works unchanged: it reads rec.mats
// generically, and 8 plain material entries (7 class scrolls + Свиток
// босса) is exactly what it already knows how to show.
function _uniqueSetCraftGroupHTML() {
  if (typeof UNIQUE_SET_CRAFT_RECIPES === 'undefined') return '';
  const entries = ITEM_CRAFT_RECIPES
    .map((rec, idx) => ({ rec, idx, item: rec.itemId ? ITEM_DEF.find(i => i.id === rec.itemId) : null }))
    .filter(({ rec, item }) => rec.uniqueSet && item);
  if (!entries.length) return '';

  let html = `<div class="craft-group-hdr" style="color:#5fd0e0">${typeof t === 'function' ? t('craftUniqueSetHdr') : 'Уникальные сеты'}</div>`;
  Object.keys(CHAR_DEF).forEach(cls => {
    const clsEntries = entries.filter(({ item }) => (item.forClass || [])[0] === cls);
    if (!clsEntries.length) return;
    const own = player && player.type === cls;
    html += `<div class="craft-group-hdr" style="color:${CHAR_DEF[cls].color};font-size:12px">${CHAR_DEF[cls].name}${own ? '' : ` (${typeof t === 'function' ? t('craftUniqueSetOtherClassHint') : 'нельзя надеть — не тот класс'})`}</div>`;
    html += '<div class="craft-items-grid">';
    clsEntries.forEach(({ rec, idx, item }) => {
      const rc = RARITY_COLOR[item.rarity] || '#aea599';
      const canCraft = invHasSpace() && rec.mats.every(m => _matAvailable(m));
      html += `<div class="craft-item-cell${canCraft ? ' craftable' : ''}" onclick="openCraftModal(${idx})" style="--rc:${rc}">
        <div class="craft-item-cell-icon">${_itemIcon(item, 32)}</div>
        <div class="craft-item-cell-name" style="color:${rc}">${item.name}</div>
      </div>`;
    });
    html += '</div>';
  });
  return html;
}

// ── Расходники: банки баффов ────────────────────────────────────────────
// Liberty-only, one recipe per jar (BUFF_POTION_CRAFT_RECIPES,
// shared/definitions.js) — each jar type crafted separately, a fixed ×10
// stack per craft, no roll. Same server-round-trip shape as pet crafting:
// Liberty is server-authoritative, so this only asks and waits for
// buffPotionCrafted/craftBuffPotionError (js/network.js).
function _craftsmanConsumablesTab() {
  if (typeof BUFF_POTION_CRAFT_RECIPES === 'undefined' || !BUFF_POTION_CRAFT_RECIPES.length) return '';
  const nexumBal = window._nexumBalance || 0;
  let html = `<div class="craft-group-hdr" style="color:#7ee0c0">${typeof t === 'function' ? t('craftBuffPotionsHdr') : 'Банки баффов'}</div><div class="craft-items-grid">`;
  BUFF_POTION_CRAFT_RECIPES.forEach((rec, idx) => {
    const def = ITEM_DEF.find(d => d.id === rec.itemId);
    if (!def) return;
    const rc = RARITY_COLOR[def.rarity] || '#aea599';
    const canCraft = invHasSpace() && nexumBal >= (rec.nexumCost || 0);
    html += `<div class="craft-item-cell${canCraft ? ' craftable' : ''}" onclick="openBuffPotionCraftModal(${idx})" style="--rc:${rc}">
      <div class="craft-item-cell-icon">${_itemIcon(def, 32)}</div>
      <div class="craft-item-cell-name" style="color:${rc}">${def.name}</div>
    </div>`;
  });
  html += '</div>';
  return html;
}

let _pendingBuffPotionCraftIdx = null; // recipe idx awaiting a server response

function openBuffPotionCraftModal(idx) {
  const rec = BUFF_POTION_CRAFT_RECIPES[idx];
  if (!rec || !player) return;
  const def = ITEM_DEF.find(d => d.id === rec.itemId);
  if (!def) return;
  const rc = RARITY_COLOR[def.rarity] || '#aea599';
  const nexumBal = window._nexumBalance || 0;
  const pending = _pendingBuffPotionCraftIdx === idx;

  const costRow = `<div class="craft-req-row">
    <span class="craft-req-icon">${_nexumIconHtml(20)}</span>
    <span class="craft-req-name">Liberty</span>
    <span class="craft-req-count" style="color:${nexumBal >= rec.nexumCost ? '#98e456' : '#eb4e61'}">${nexumBal}/${rec.nexumCost}</span>
  </div>`;

  const canCraft = !pending && invHasSpace() && nexumBal >= (rec.nexumCost || 0);

  document.getElementById('npc-body').innerHTML = `
    <button class="craft-back-btn" onclick="_setCraftsmanTab('consumables')">${typeof t === 'function' ? t('craftBackBtn') : '← Назад'}</button>
    <div class="craft-detail-header" style="--rc:${rc}">
      <div class="craft-detail-icon">${_itemIcon(def, 52)}</div>
      <div class="craft-detail-info">
        <div class="craft-detail-name" style="color:${rc};text-shadow:0 0 8px ${rc}66">${def.name}</div>
        <div class="craft-detail-stats">${def.buffDesc || ''}</div>
      </div>
    </div>
    <div class="craft-reqs-title">${typeof t === 'function' ? t('craftRequiredLbl') : 'Требуется:'}</div>
    <div class="craft-reqs-list">${costRow}</div>
    <div class="craft-chance-row">${typeof tVars === 'function' ? tVars('craftBuffPotionYieldFmt', { n: rec.qty || 1 }) : ''}</div>
    <button class="shop-btn craft-do-btn${canCraft ? '' : ' disabled'}" onclick="craftBuffPotion(${idx})">${pending ? (typeof t === 'function' ? t('listingBusyLbl') : '...') : (typeof t === 'function' ? t('craftDoBtn') : 'Крафтить')}</button>
  `;
}

function craftBuffPotion(idx) {
  const rec = BUFF_POTION_CRAFT_RECIPES[idx];
  if (!rec || !player || _pendingBuffPotionCraftIdx !== null) return;
  if (!netIsLive()) { _shopMsg(typeof t === 'function' ? t('noServerConn') : 'Нет соединения с сервером'); return; }
  if ((window._nexumBalance || 0) < (rec.nexumCost || 0)) { _shopMsg(typeof t === 'function' ? t('npcNotEnoughLiberty') : 'Мало Liberty!'); return; }
  if (!invHasSpace()) { _shopMsg(typeof t === 'function' ? t('invFull') : 'Инвентарь полон!'); return; }

  _pendingBuffPotionCraftIdx = idx;
  openBuffPotionCraftModal(idx); // re-render with the button disabled/busy
  netCraftBuffPotion(rec.itemId);
}

function onBuffPotionCrafted(itemId, qty) {
  const idx = _pendingBuffPotionCraftIdx;
  _pendingBuffPotionCraftIdx = null;
  const def = ITEM_DEF.find(d => d.id === itemId);
  // Без броска — как и было (10 банок за раз, без шанса), поэтому это
  // всегда успех: зелёным, той же _shopMsgOk, что уже красит покупку в
  // лавке. Обычный _shopMsg по умолчанию КРАСНЫЙ (см. .shop-msg в
  // css/style.css) — раньше успех и провал крафта выглядели одинаково.
  if (typeof updateInvUI === 'function') updateInvUI();
  if (idx !== null) openBuffPotionCraftModal(idx);
  showCraftResult({
    ok: true, icon: def ? _itemIcon(def, 64) : '', name: (def ? def.name : itemId) + ' ×' + (qty || 1),
    color: def && RARITY_COLOR[def.rarity], retry: idx !== null ? () => craftBuffPotion(idx) : null,
  });
}

function onBuffPotionCraftError(msg) {
  const idx = _pendingBuffPotionCraftIdx;
  _pendingBuffPotionCraftIdx = null;
  _shopMsg(msg || (typeof t === 'function' ? t('genericErrorLbl') : 'Ошибка'));
  if (idx !== null) openBuffPotionCraftModal(idx);
}

// Crafting consumes 2 items enhanced to the recipe's minEnhance (e.g. +8) —
// the result comes out pre-enhanced 2 levels below that (+6), instead of
// starting back at +0. Shared by the preview (openCraftModal) and the
// actual craft (craftSpecificItem) so they always agree.
// The rule itself lives in shared/definitions.js, which is in this bundle —
// having it written out here as well is how the server's copy could be dropped
// in the rewrite without anything noticing that the two ends now disagreed.
function _craftResultEnhance(rec) {
  return craftResultEnhance(rec);
}
function _itemWithEnhance(item, enhance) {
  if (!enhance) return item;
  const b = enhanceBonus(item, enhance);
  return { ...item, atk: (item.atk || 0) + (b.atk || 0), def: (item.def || 0) + (b.def || 0), hp: (item.hp || 0) + (b.hp || 0) };
}

function openCraftModal(idx) {
  const rec = ITEM_CRAFT_RECIPES[idx];
  if (!rec || !player) return;
  const item = rec.itemId ? ITEM_DEF.find(i => i.id === rec.itemId) : null;
  const mat  = rec.matId  ? CRAFT_MATS.find(m => m.id === rec.matId)  : null;
  const resultDef = item || mat;
  if (!resultDef) return;
  const rc = RARITY_COLOR[resultDef.rarity] || '#aea599';
  const resultEnhance = item ? _craftResultEnhance(rec) : 0;

  const matsHtml = rec.mats.map(m => {
    if (m.minEnhance != null) {
      const iDef = ITEM_DEF.find(i => i.id === m.id);
      const have = countEnhancedItem(m.id, m.minEnhance);
      const ok = have >= m.n;
      const rc2 = iDef ? (RARITY_COLOR[iDef.rarity] || '#aea599') : '#aea599';
      return `<div class="craft-req-row">
        <span class="craft-req-icon">${iDef ? _itemIcon(iDef, 20) : m.id}</span>
        <span class="craft-req-name" style="color:${rc2}">${iDef ? iDef.name : m.id} <b style="color:#e69419">+${m.minEnhance}</b></span>
        <span class="craft-req-count" style="color:${ok ? '#98e456' : '#eb4e61'}">${have}/${m.n}</span>
      </div>`;
    }
    const matDef = CRAFT_MATS.find(c => c.id === m.id);
    const have = countMaterial(m.id);
    const ok = have >= m.n;
    return `<div class="craft-req-row">
      <span class="craft-req-icon">${matDef ? _matIcon(matDef, 20) : m.id}</span>
      <span class="craft-req-name">${matDef ? matDef.name : m.id}</span>
      <span class="craft-req-count" style="color:${ok ? '#98e456' : '#eb4e61'}">${have}/${m.n}</span>
    </div>`;
  }).join('');

  const _nx = window._nexumBalance || 0;
  const costRow = rec.nexumCost ? `<div class="craft-req-row">
    <span class="craft-req-icon">${_nexumIconHtml(20)}</span>
    <span class="craft-req-name">Liberty</span>
    <span class="craft-req-count" style="color:${_nx >= rec.nexumCost ? '#98e456' : '#eb4e61'}">${_nx}/${rec.nexumCost}</span>
  </div>` : rec.goldCost ? `<div class="craft-req-row">
    <span class="craft-req-icon">${iconHTML('coin', 20, '#e3941d')}</span>
    <span class="craft-req-name">${typeof t === 'function' ? t('npcGoldLbl') : 'Золото'}</span>
    <span class="craft-req-count" style="color:${player.gold >= rec.goldCost ? '#98e456' : '#eb4e61'}">${Math.floor(player.gold)}/${rec.goldCost}</span>
  </div>` : '';

  const canCraft = invHasSpace() &&
    rec.mats.every(m => _matAvailable(m)) &&
    player.gold >= (rec.goldCost || 0) &&
    _nx >= (rec.nexumCost || 0);

  const resultIconHtml = item ? _itemIcon(item, 52) : _matIcon(mat, 52);
  const statsHtml = item ? (statStr(_itemWithEnhance(item, resultEnhance)) || '—') : '';
  const enhBadge = resultEnhance ? ` <b style="color:#e69419">+${resultEnhance}</b>` : '';

  const _backTab = rec.matId ? 'mats' : 'items';
  document.getElementById('npc-body').innerHTML = `
    <button class="craft-back-btn" onclick="_setCraftsmanTab('${_backTab}')">${typeof t === 'function' ? t('craftBackBtn') : '← Назад'}</button>
    <div class="craft-detail-header" style="--rc:${rc}">
      <div class="craft-detail-icon">${resultIconHtml}</div>
      <div class="craft-detail-info">
        <div class="craft-detail-name" style="color:${rc};text-shadow:0 0 8px ${rc}66">${resultDef.name}${enhBadge}</div>
        ${statsHtml ? `<div class="craft-detail-stats">${statsHtml}</div>` : ''}
      </div>
    </div>
    <div class="craft-reqs-title">${typeof t === 'function' ? t('craftRequiredLbl') : 'Требуется:'}</div>
    <div class="craft-reqs-list">${matsHtml}${costRow}</div>
    ${_craftChanceHTML(rec.chance)}
    <button class="shop-btn craft-do-btn${canCraft ? '' : ' disabled'}" onclick="craftSpecificItem(${idx})">${typeof t === 'function' ? t('craftDoBtn') : 'Крафтить'}</button>
  `;
}

// Every item/mat recipe — Liberty-priced or not — is now settled entirely by
// the server (craftGear/craftStone, server/index.js): it owns the material
// (and Liberty, where the recipe has one) spend and the roll. This used to
// branch on rec.nexumCost and, for the gold/mats-only tiers, roll and grant
// the result right here — reaching the server only via the next saveProgress
// blob, which trusts any valid item id+enhance outright. The checks below
// still run first so an obviously-impossible craft is refused without a
// round trip; the actual craft always goes through the network now.
function craftSpecificItem(idx) {
  const rec = ITEM_CRAFT_RECIPES[idx];
  if (!rec || !player) return;

  for (const m of rec.mats) {
    if (!_matAvailable(m)) { _shopMsg(typeof t === 'function' ? t('craftNotEnoughMats') : 'Недостаточно материалов!'); return; }
  }
  if ((rec.goldCost || 0) > 0 && player.gold < rec.goldCost) {
    _shopMsg(typeof t === 'function' ? t('npcNotEnoughGold') : 'Мало золота!'); return;
  }
  if ((rec.nexumCost || 0) > 0 && (window._nexumBalance || 0) < rec.nexumCost) {
    _shopMsg(tVars('craftNeedLiberty', { n: rec.nexumCost })); return;
  }
  if (!invHasSpace()) { _shopMsg(typeof t === 'function' ? t('invFull') : 'Инвентарь полон!'); return; }

  if (rec.itemId) {
    _pendingGearCraftIdx = idx;
    if (typeof netCraftGear === 'function') netCraftGear(rec.itemId);
  } else if (rec.matId) {
    _pendingStoneCraftIdx = idx;
    if (typeof netCraftStone === 'function') netCraftStone(rec.matId);
  }
}

// Руда живёт во вкладке «Руны» — там же, где всё, ради чего она нужна. Здесь
// она бы стояла между рецептами свитков, с которыми у неё нет ничего общего,
// кроме способа переплавки.
function _isOreRecipe(recipe) { return String(recipe.from).startsWith('ore_'); }

function _craftsmanMatsTab() {
  let html = '<div class="craft-group-hdr">' + (typeof t === 'function' ? t('craftRecipesHdr') : 'Рецепты') + '</div><div class="craft-items-grid">';
  MAT_UPGRADE_RECIPES.forEach((recipe, idx) => {
    if (_isOreRecipe(recipe)) return;
    const fromMat = CRAFT_MATS.find(m => m.id === recipe.from);
    const toMat   = CRAFT_MATS.find(m => m.id === recipe.to);
    if (!fromMat || !toMat) return;
    const have = countMaterial(recipe.from);
    const extraOk = (recipe.extraMats || []).every(m => countMaterial(m.id) >= m.n);
    const canCraft = have >= recipe.count && extraOk && (window._nexumBalance || 0) >= (recipe.nexumCost || 0) && invHasSpace();
    const rc = RARITY_COLOR[toMat.rarity] || '#aea599';
    html += `<div class="craft-item-cell${canCraft ? ' craftable' : ''}" onclick="openMatModal(${idx})" style="--rc:${rc}">
      <div class="craft-item-cell-icon">${_matIcon(toMat, 32)}</div>
      <div class="craft-item-cell-name" style="color:${rc}">${toMat.name}</div>
    </div>`;
  });
  html += '</div>';

  // Книги 2 профессии переехали во вкладку «Обмен» (_craftsmanExchangeTab).

  // Камни заточки stood here. They are no longer craftable anywhere — the
  // recipes are gone from shared/definitions.js and the server refuses the
  // craft. Stones still drop from monsters, come with VIP levels and are sold
  // in the season packs.

  if (typeof BOX_DEF !== 'undefined' && BOX_DEF.length) {
    html += `<div class="craft-group-hdr" style="color:#e5a546">${typeof t === 'function' ? t('craftBoxesHdr') : 'Боксы'}</div><div class="craft-items-grid">`;
    BOX_DEF.filter(b => !b.contents).forEach(box => {
      const canCraft = (box.nexumCost ? (window._nexumBalance || 0) >= box.nexumCost : countMaterial(box.keyId) >= box.keyCost)
        && invHasSpace();
      const rc = RARITY_COLOR[box.rarity] || '#aea599';
      html += `<div class="craft-item-cell${canCraft ? ' craftable' : ''}" onclick="openBoxCraftModal('${box.id}')" style="--rc:${rc}">
        <div class="craft-item-cell-icon">${_itemIcon(box, 32)}</div>
        <div class="craft-item-cell-name" style="color:${rc}">${box.name}</div>
      </div>`;
    });
    html += '</div>';
  }

  if (typeof PET_CRAFT_RECIPES !== 'undefined' && PET_CRAFT_RECIPES.length) {
    const nexumBal = window._nexumBalance || 0;
    html += `<div class="craft-group-hdr" style="color:#89ba5f">${typeof t === 'function' ? t('craftPetsHdr') : 'Питомцы'}</div><div class="craft-items-grid">`;
    PET_CRAFT_RECIPES.forEach((rec, idx) => {
      const pets = _petsOfRarity(rec.rarity);
      if (!pets.length) return;
      const rc = RARITY_COLOR[rec.rarity] || '#aea599';
      const canCraft = invHasSpace() && nexumBal >= (rec.nexumCost || 0);
      html += `<div class="craft-item-cell${canCraft ? ' craftable' : ''}" onclick="openPetCraftModal(${idx})" style="--rc:${rc}">
        <div class="craft-item-cell-icon">${_itemIcon(pets[0], 32)}</div>
        <div class="craft-item-cell-name" style="color:${rc}">${_RARITY_NAMES[rec.rarity] || rec.rarity}</div>
      </div>`;
    });
    html += '</div>';
  }

  // ── Крылья ──────────────────────────────────────────────────────────────
  // Единственная вещь в игре, у которой все пять редкостей — одна и та же
  // вещь, а не пять разных по классам. Поэтому и раздел свой: в «Плащи и
  // артефакты классов» она не поместилась бы ни по смыслу, ни по форме.
  if (typeof WINGS_CRAFT_RECIPES !== 'undefined' && WINGS_CRAFT_RECIPES.length) {
    const nexumBal = window._nexumBalance || 0;
    html += `<div class="craft-group-hdr" style="color:#7fb0d8">${typeof t === 'function' ? t('craftWingsHdr') : 'Крылья'}</div><div class="craft-items-grid">`;
    WINGS_CRAFT_RECIPES.forEach((rec) => {
      const def = ITEM_DEF.find(d => d.id === rec.itemId);
      if (!def) return;
      const rc = RARITY_COLOR[def.rarity] || '#aea599';
      const need = rec.mats[0];
      const canCraft = invHasSpace()
        && _wingsMatCount(need.rarity) >= need.n
        && nexumBal >= (rec.nexumCost || 0);
      html += `<div class="craft-item-cell${canCraft ? ' craftable' : ''}" onclick="openWingsCraftModal('${rec.itemId}')" style="--rc:${rc}">
        <div class="craft-item-cell-icon">${_itemIcon(def, 32)}</div>
        <div class="craft-item-cell-name" style="color:${rc}">${_RARITY_NAMES[def.rarity] || def.rarity}</div>
      </div>`;
    });
    html += '</div>';
  }

  if (typeof CLASS_GEAR_SALVAGE_RECIPES !== 'undefined' && CLASS_GEAR_SALVAGE_RECIPES.length) {
    const nexumBal = window._nexumBalance || 0;
    html += `<div class="craft-group-hdr" style="color:#c98a4b">${typeof t === 'function' ? t('craftClassGearHdr') : 'Плащи и артефакты классов'}</div><div class="craft-items-grid">`;
    CLASS_GEAR_SALVAGE_RECIPES.forEach((rec, idx) => {
      const pool = _classGearOfRarity(rec.resultSlot, rec.resultRarity)
        .filter(d => !rec.ownClass || (Array.isArray(d.forClass) ? d.forClass.includes(player.type) : d.forClass === player.type));
      if (!pool.length) return;
      const rc = RARITY_COLOR[rec.resultRarity] || '#aea599';
      // Оба яруса, а не первый: у редких рецептов есть `extra` («ещё 5
      // редких»), и без него ячейка светилась бы «можно ковать», пока сервер
      // отказывает. Обещать кнопкой то, чего не будет, — худший вид отказа.
      const canCraft = _salvageMatCount(rec.costRarity) >= rec.costCount
        && (!rec.extra || _salvageMatCount(rec.extra.rarity) >= rec.extra.count)
        && nexumBal >= (rec.nexumCost || 0);
      const label = (rec.resultSlot === 'cloak' ? (_SLOT_NAMES.cloak || 'Плащ') : (_SLOT_NAMES.artifact || 'Артефакт'))
        + ' · ' + (_RARITY_NAMES[rec.resultRarity] || rec.resultRarity);
      html += `<div class="craft-item-cell${canCraft ? ' craftable' : ''}" onclick="openClassGearCraftModal(${idx})" style="--rc:${rc}">
        <div class="craft-item-cell-icon">${_itemIcon(pool[0], 32)}</div>
        <div class="craft-item-cell-name" style="color:${rc}">${label}</div>
      </div>`;
    });
    html += '</div>';
  }

  return html;
}

// ── Class cloak/artifact salvage-crafting. Priced in salvage material (junk
// gear of the target rarity) plus Liberty (CLASS_GEAR_SALVAGE_RECIPES,
// shared/definitions.js) — Liberty is server-authoritative like pet/gear
// crafting above, so this is a real round-trip: craftClassGear just asks,
// the item + new balance only ever come back via onClassGearCrafted/
// onClassGearCraftError (netCraftClassGear/'classGearCrafted' in
// js/network.js).
function _classGearOfRarity(slot, rarity) {
  return ITEM_DEF.filter(d => d.classItem && d.slot === slot && d.rarity === rarity);
}
function _salvageMatCount(rarity) {
  return player.inventory.filter(it => !_isStackable(it) && it.rarity === rarity).length;
}

// ── и то же самое, но по правилам крыльев ──────────────────────────────────
// Крылья считают ТОЛЬКО снаряжение из семи слотов, которое падает с мобов:
// плащ, артефакт, питомец и другие крылья в цену не входят и не тратятся (см.
// CRAFT_ANY_GEAR_SLOTS и _takeAnyRarity в server/db/repos/craft.js).
//
// Считать здесь по-другому значило бы светить кнопку «можно ковать» там, где
// сервер откажет: у человека двадцать пять редких вещей, из них три плаща —
// на экране хватает, на деле нет.
function _wingsMatCount(rarity) {
  const slots = (typeof CRAFT_ANY_GEAR_SLOTS !== 'undefined')
    ? CRAFT_ANY_GEAR_SLOTS : ['weapon', 'helmet', 'body', 'gloves', 'boots', 'ring', 'belt'];
  return player.inventory.filter(it => it.rarity === rarity && slots.includes(it.slot)).length;
}

let _pendingClassGearCraftIdx = null; // recipe idx awaiting a server response

// ── Крылья: своя модалка ────────────────────────────────────────────────────
// Отличие от классовых вещей в одном, но важном: там из классовых вещей всех
// классов (семи — pool.length в openClassGearCraftModal ниже считает их сам,
// ни здесь, ни там число не захардкожено) приходит СЛУЧАЙНАЯ, а здесь предмет
// ровно один и известен до нажатия. Показывать «один случайный из N» там, где
// случайности нет, значило бы пугать игрока на ровном месте.
function openWingsCraftModal(itemId) {
  const rec = (typeof WINGS_CRAFT_RECIPES !== 'undefined')
    ? WINGS_CRAFT_RECIPES.find(r => r.itemId === itemId) : null;
  const def = rec && ITEM_DEF.find(d => d.id === rec.itemId);
  if (!rec || !def || !player) return;

  const rc = RARITY_COLOR[def.rarity] || '#aea599';
  const need = rec.mats[0];
  const have = _wingsMatCount(need.rarity);
  const okMats = have >= need.n;
  const nexumBal = window._nexumBalance || 0;
  const okNexum = nexumBal >= (rec.nexumCost || 0);
  const okRoom = invHasSpace();
  const can = okMats && okNexum && okRoom;

  const costRow = `<div class="craft-req-row">
    <span class="craft-req-icon">${iconHTML('inventory', 20, RARITY_COLOR[need.rarity] || rc)}</span>
    <span class="craft-req-name">${(_RARITY_NAMES[need.rarity] || need.rarity)} предмет</span>
    <span class="craft-req-count" style="color:${okMats ? '#98e456' : '#eb4e61'}">${have}/${need.n}</span>
  </div>
  <div class="craft-req-row">
    <span class="craft-req-icon">${_nexumIconHtml(20)}</span>
    <span class="craft-req-name">Liberty</span>
    <span class="craft-req-count" style="color:${okNexum ? '#98e456' : '#eb4e61'}">${nexumBal}/${rec.nexumCost}</span>
  </div>`;

  const canCraft = can && _pendingWingsCraft !== rec.itemId;
  document.getElementById('npc-body').innerHTML = `
    <button class="craft-back-btn" onclick="_setCraftsmanTab('mats')">${typeof t === 'function' ? t('craftBackBtn') : '← Назад'}</button>
    <div class="craft-detail-header" style="--rc:${rc}">
      <div class="craft-detail-icon">${_itemIcon(def, 56)}</div>
      <div class="craft-detail-info">
        <div class="craft-detail-name" style="color:${rc};text-shadow:0 0 8px ${rc}66">${def.name} · ${_RARITY_NAMES[def.rarity] || def.rarity}</div>
        <div class="craft-detail-stats">${statStr(def)}</div>
      </div>
    </div>
    <div class="craft-reqs-title">${typeof t === 'function' ? t('craftRequiredLbl') : 'Требуется:'}</div>
    <div class="craft-reqs-list">${costRow}</div>
    <button class="shop-btn craft-do-btn${canCraft ? '' : ' disabled'}" onclick="craftWings('${rec.itemId}')">${_pendingWingsCraft === rec.itemId ? (typeof t === 'function' ? t('listingBusyLbl') : '...') : (typeof t === 'function' ? t('craftDoBtn') : 'Крафтить')}</button>
  `;
}

// Ждём ответа сервера — точно так же, как соседний крафт.
let _pendingWingsCraft = null;
function craftWings(itemId) {
  const rec = WINGS_CRAFT_RECIPES.find(r => r.itemId === itemId);
  if (!rec || !player || _pendingWingsCraft) return;
  if (!netIsLive()) { _shopMsg(typeof t === 'function' ? t('noServerConn') : 'Нет соединения с сервером'); return; }
  const need = rec.mats[0];
  if (_wingsMatCount(need.rarity) < need.n) { _shopMsg('Недостаточно предметов!'); return; }
  if ((window._nexumBalance || 0) < (rec.nexumCost || 0)) { _shopMsg('Недостаточно Liberty!'); return; }
  _pendingWingsCraft = itemId;
  openWingsCraftModal(itemId);
  netCraftGear(itemId);
}

function openClassGearCraftModal(idx) {
  const rec = CLASS_GEAR_SALVAGE_RECIPES[idx];
  if (!rec || !player) return;
  // ownClass (эпические) — только вещь своего класса, как и выдаст сервер.
  const pool = _classGearOfRarity(rec.resultSlot, rec.resultRarity)
    .filter(d => !rec.ownClass || (Array.isArray(d.forClass) ? d.forClass.includes(player.type) : d.forClass === player.type));
  if (!pool.length) return;
  const rc = RARITY_COLOR[rec.resultRarity] || '#aea599';
  const have = _salvageMatCount(rec.costRarity);
  const okMats = have >= rec.costCount;
  const nexumBal = window._nexumBalance || 0;
  const okNexum = nexumBal >= (rec.nexumCost || 0);
  const pending = _pendingClassGearCraftIdx === idx;

  const candidatesHtml = pool.map(p => `
    <div class="pet-pick" onclick="openPetStatsModal('${p.id}')">
      <div>${_itemIcon(p, 44)}</div>
      <div style="font-size:11px;color:${rc};margin-top:2px">${p.name}</div>
    </div>`).join('');

  const previewHtml = `<div class="pet-preview-hint">${typeof t === 'function' ? t('craftPetTapHint') : 'Нажмите на предмет — характеристики'}</div>`;

  // Имя яруса — из общей таблицы редкостей, а не из двух заранее известных
  // вариантов: с появлением редкого рецепта их стало три, и `? :` на два
  // случая молча подписал бы «Обычный предмет» под редким.
  const _matLabel = (r) => (_RARITY_NAMES[r] || r) + ' предмет';
  const matLabel = _matLabel(rec.costRarity);
  // Второй ярус цены — только у редких рецептов. Считается и показывается
  // отдельной строкой: «нужно ещё 5 редких» игрок должен видеть ДО нажатия.
  const haveExtra = rec.extra ? _salvageMatCount(rec.extra.rarity) : 0;
  const okExtra = !rec.extra || haveExtra >= rec.extra.count;
  const extraRow = rec.extra ? `<div class="craft-req-row">
    <span class="craft-req-icon">${iconHTML('inventory', 20, RARITY_COLOR[rec.extra.rarity] || rc)}</span>
    <span class="craft-req-name">${_matLabel(rec.extra.rarity)}</span>
    <span class="craft-req-count" style="color:${okExtra ? '#98e456' : '#eb4e61'}">${haveExtra}/${rec.extra.count}</span>
  </div>` : '';
  const costRow = `<div class="craft-req-row">
    <span class="craft-req-icon">${iconHTML('inventory', 20, rc)}</span>
    <span class="craft-req-name">${matLabel}</span>
    <span class="craft-req-count" style="color:${okMats ? '#98e456' : '#eb4e61'}">${have}/${rec.costCount}</span>
  </div>
  ${extraRow}
  <div class="craft-req-row">
    <span class="craft-req-icon">${_nexumIconHtml(20)}</span>
    <span class="craft-req-name">Liberty</span>
    <span class="craft-req-count" style="color:${okNexum ? '#98e456' : '#eb4e61'}">${nexumBal}/${rec.nexumCost}</span>
  </div>`;

  const canCraft = !pending && okMats && okExtra && okNexum;
  const pickOneOfN = rec.ownClass ? (typeof t === 'function' ? t('craftOwnClassItem') : 'Предмет вашего класса')
    : (typeof tVars === 'function' ? tVars('craftPickOneOfN', { n: pool.length }) : `Один случайный из ${pool.length}`);

  document.getElementById('npc-body').innerHTML = `
    <button class="craft-back-btn" onclick="_setCraftsmanTab('mats')">${typeof t === 'function' ? t('craftBackBtn') : '← Назад'}</button>
    <div class="craft-detail-header" style="--rc:${rc}">
      <div class="craft-detail-info">
        <div class="craft-detail-name" style="color:${rc};text-shadow:0 0 8px ${rc}66">${(rec.resultSlot === 'cloak' ? (_SLOT_NAMES.cloak || 'Плащ') : (_SLOT_NAMES.artifact || 'Артефакт'))} · ${_RARITY_NAMES[rec.resultRarity] || rec.resultRarity}</div>
        <div class="craft-detail-stats">${pickOneOfN}</div>
      </div>
    </div>
    <div style="display:flex;gap:6px;margin:8px 0;flex-wrap:wrap">${candidatesHtml}</div>
    ${previewHtml}
    <div class="craft-reqs-title">${typeof t === 'function' ? t('craftRequiredLbl') : 'Требуется:'}</div>
    <div class="craft-reqs-list">${costRow}</div>
    <button class="shop-btn craft-do-btn${canCraft ? '' : ' disabled'}" onclick="craftClassGear(${idx})">${pending ? (typeof t === 'function' ? t('listingBusyLbl') : '...') : (typeof t === 'function' ? t('craftDoBtn') : 'Крафтить')}</button>
  `;
}

function craftClassGear(idx) {
  const rec = CLASS_GEAR_SALVAGE_RECIPES[idx];
  if (!rec || !player || _pendingClassGearCraftIdx !== null) return;
  if (!netIsLive()) { _shopMsg(typeof t === 'function' ? t('noServerConn') : 'Нет соединения с сервером'); return; }
  if (_salvageMatCount(rec.costRarity) < rec.costCount) { _shopMsg('Недостаточно предметов!'); return; }
  if (rec.extra && _salvageMatCount(rec.extra.rarity) < rec.extra.count) { _shopMsg('Недостаточно предметов!'); return; }
  if ((window._nexumBalance || 0) < (rec.nexumCost || 0)) { _shopMsg('Недостаточно Liberty!'); return; }

  _pendingClassGearCraftIdx = idx;
  openClassGearCraftModal(idx); // re-render with the button disabled/busy
  netCraftClassGear(rec.resultSlot, rec.resultRarity);
}

function onClassGearCrafted(item, delivered) {
  const idx = _pendingClassGearCraftIdx;
  _pendingClassGearCraftIdx = null;
  if (item) {
    // The server owns the grant: it added the item (and removed the salvage
    // mats) and its inventorySync landed before this event. delivered:false
    // means it could NOT hand it over — there was no room — so the honest
    // thing is to say so. Adding it here instead, as this used to, both
    // duplicated it when the server HAD delivered and forged one when it
    // hadn't; the save path now rejects the latter outright.
    if (!delivered) _shopMsg(typeof t === 'function' ? t('invFull') : 'Инвентарь полон!');
    if (typeof updateInvUI === 'function') updateInvUI();
  }
  if (idx !== null) openClassGearCraftModal(idx);
  const rec = idx !== null ? CLASS_GEAR_SALVAGE_RECIPES[idx] : null;
  const shown = item || (rec ? _classGearOfRarity(rec.resultSlot, rec.resultRarity)[0] : null);
  if (shown && (!item || delivered)) {
    showCraftResult({
      ok: !!item, icon: _itemIcon(shown, 64), name: shown.name, color: RARITY_COLOR[shown.rarity],
      extra: item ? (statStr(item) || '') : '', retry: idx !== null ? () => craftClassGear(idx) : null,
    });
  }
}

function onClassGearCraftError(msg) {
  const idx = _pendingClassGearCraftIdx;
  _pendingClassGearCraftIdx = null;
  _shopMsg(msg || (typeof t === 'function' ? t('genericErrorLbl') : 'Ошибка'));
  if (idx !== null) openClassGearCraftModal(idx);
}

// ── Pet crafting (Liberty/Nexum-only; result is random among that rarity's
// 3 skins — see PET_CRAFT_RECIPES/ITEM_DEF slot:'pet' in
// shared/definitions.js). Nexum is server-authoritative (unlike gold, which
// every other craft here spends client-side), so this is the one craft flow
// that's a real round-trip: craftPet() just asks the server and waits, the
// item + new balance only ever come from onPetCrafted/onPetCraftError below
// (see netCraftPet/'petCrafted'/'petCraftError' in js/network.js).
function _petsOfRarity(rarity) {
  return ITEM_DEF.filter(d => d.slot === 'pet' && d.rarity === rarity);
}
function _nexumIconHtml(size) {
  return `<img src="/images/nexum-coin_v2.png" width="${size}" height="${size}" style="vertical-align:middle;border-radius:50%">`;
}

let _pendingPetCraftIdx = null; // recipe idx awaiting a server response
// Same idea for the Liberty-priced enchant stones: which craft modal to
// re-render once the server answers (see craftSpecificItem above).
let _pendingStoneCraftIdx = null;

// Only the failure half is left. Its success twin, onStoneCrafted, went with
// the 'stoneCrafted' handler that was its sole caller — nothing on the server
// has emitted that since enchant stones stopped being forged, so the two of
// them sat here propping each other up: a function with a caller and a caller
// with a function, and no event between them. That is what a dead feature
// looks like from the inside, and it is why neither got deleted for so long.
function onStoneCraftError(msg) {
  const idx = _pendingStoneCraftIdx;
  _pendingStoneCraftIdx = null;
  _shopMsg(msg || t('genericErrorLbl'));
  if (idx !== null) openCraftModal(idx);
}

// Same idea for the Liberty-priced epic/legendary gear tiers, which the
// server settles too — but unlike a stone (chance:1.0) this can genuinely
// fail, so the message branches on `success`.
let _pendingGearCraftIdx = null;
function onGearCrafted(itemId, success) {
  const idx = _pendingGearCraftIdx;
  _pendingGearCraftIdx = null;
  // Крылья идут этим же событием (netCraftGear), значит и ожидание снимается
  // здесь — иначе кнопка осталась бы серой до перезахода.
  if (_pendingWingsCraft === itemId) { _pendingWingsCraft = null; openWingsCraftModal(itemId); }
  const item = ITEM_DEF.find(i => i.id === itemId);
  if (typeof updateInvUI === 'function') updateInvUI();
  // Единственный крафт, где исход и правда неясен без броска (chance<1) —
  // зелёное «Создано» либо красный «Провал», а не один и тот же цвет на оба.
  if (idx !== null) openCraftModal(idx);
  const isWings = typeof WINGS_CRAFT_RECIPES !== 'undefined' && WINGS_CRAFT_RECIPES.some(r => r.itemId === itemId);
  const enh = (success && idx !== null && ITEM_CRAFT_RECIPES[idx]) ? _craftResultEnhance(ITEM_CRAFT_RECIPES[idx]) : 0;
  showCraftResult({
    ok: !!success, icon: item ? _itemIcon(item, 64) : '',
    name: (item ? item.name : itemId) + (enh ? ` <b style="color:#e69419">+${enh}</b>` : ''),
    color: item && RARITY_COLOR[item.rarity],
    extra: success && item ? (statStr(_itemWithEnhance(item, enh)) || '') : '',
    retry: isWings ? () => craftWings(itemId) : (idx !== null ? () => craftSpecificItem(idx) : null),
  });
}
function onGearCraftError(msg) {
  const idx = _pendingGearCraftIdx;
  _pendingGearCraftIdx = null;
  _shopMsg(msg || t('genericErrorLbl'));
  if (idx !== null) openCraftModal(idx);
}

// Read-only twin of the inventory item modal (openInvItemModal, js/ui.js) —
// same imod-* shell so a pet looks the same here as it does once owned. The
// three candidates of a rarity share hp/atk/def and differ only in a fourth
// stat, so being able to read that before paying for the roll is the point.
// No enhance block and no buttons: this pet isn't owned yet.
function openPetStatsModal(petId) {
  const p = ITEM_DEF.find(i => i.id === petId);
  if (!p) return;
  const rc = RARITY_COLOR[p.rarity] || '#aea599';

  // Через общую _itemStatRows (js/ui.js), а не своим списком. Свой список
  // здесь знал пять полей из десяти: бонус к опыту эпических питомцев не
  // показывался вовсе, а навык — то, ради чего эту карточку и открывают
  // перед покупкой, — не показался бы тоже. Одна функция на все карточки
  // предметов именно для этого и заведена.
  const statRows = typeof _itemStatRows === 'function' ? _itemStatRows(p) : [];

  closePetStatsModal();
  const ov = document.createElement('div');
  ov.id = 'pet-stats-modal-ov';
  ov.className = 'imod-overlay';
  ov.onclick = closePetStatsModal;
  ov.innerHTML = `<div class="imod-box" onclick="event.stopPropagation()" style="max-width:340px">
    <div class="imod-hdr">
      <span class="imod-big-icon">${_itemIcon(p, 52)}</span>
      <div class="imod-title-block">
        <div class="imod-name" style="color:${rc}">${p.name}</div>
        <div class="imod-sub"><span style="color:${rc}">${_RARITY_NAMES[p.rarity] || p.rarity}</span> · ${_SLOT_NAMES[p.slot] || p.slot}</div>
      </div>
      <button class="npc-close" onclick="closePetStatsModal()" style="touch-action:manipulation">✕</button>
    </div>
    <div class="imod-stats">${statRows.join('<br>') || '—'}</div>
  </div>`;
  document.getElementById('app').appendChild(ov);
}

function closePetStatsModal() {
  const el = document.getElementById('pet-stats-modal-ov');
  if (el) el.remove();
}

function openPetCraftModal(idx) {
  const rec = PET_CRAFT_RECIPES[idx];
  if (!rec || !player) return;
  const pets = _petsOfRarity(rec.rarity);
  if (!pets.length) return;
  const rc = RARITY_COLOR[rec.rarity] || '#aea599';
  const nexumBal = window._nexumBalance || 0;
  const pending = _pendingPetCraftIdx === idx;

  const candidatesHtml = pets.map(p => `
    <div class="pet-pick" onclick="openPetStatsModal('${p.id}')">
      <div>${_itemIcon(p, 44)}</div>
      <div style="font-size:11px;color:${rc};margin-top:2px">${p.name}</div>
    </div>`).join('');

  const previewHtml = `<div class="pet-preview-hint">${typeof t === 'function' ? t('craftPetTapHint') : 'Нажмите на питомца — характеристики'}</div>`;

  const costRow = `<div class="craft-req-row">
    <span class="craft-req-icon">${_nexumIconHtml(20)}</span>
    <span class="craft-req-name">Liberty</span>
    <span class="craft-req-count" style="color:${nexumBal >= rec.nexumCost ? '#98e456' : '#eb4e61'}">${nexumBal}/${rec.nexumCost}</span>
  </div>`;

  const canCraft = !pending && invHasSpace() && nexumBal >= (rec.nexumCost || 0);

  document.getElementById('npc-body').innerHTML = `
    <button class="craft-back-btn" onclick="_setCraftsmanTab('mats')">${typeof t === 'function' ? t('craftBackBtn') : '← Назад'}</button>
    <div class="craft-detail-header" style="--rc:${rc}">
      <div class="craft-detail-info">
        <div class="craft-detail-name" style="color:${rc};text-shadow:0 0 8px ${rc}66">${_RARITY_NAMES[rec.rarity] || rec.rarity}</div>
        <div class="craft-detail-stats">${typeof t === 'function' ? t('craftPetPickOneOf') : 'Один случайный из 3'}</div>
      </div>
    </div>
    <div style="display:flex;gap:6px;margin:8px 0">${candidatesHtml}</div>
    ${previewHtml}
    <div class="craft-reqs-title">${typeof t === 'function' ? t('craftRequiredLbl') : 'Требуется:'}</div>
    <div class="craft-reqs-list">${costRow}</div>
    <button class="shop-btn craft-do-btn${canCraft ? '' : ' disabled'}" onclick="craftPet(${idx})">${pending ? (typeof t === 'function' ? t('listingBusyLbl') : '...') : (typeof t === 'function' ? t('craftDoBtn') : 'Крафтить')}</button>
  `;
}

function craftPet(idx) {
  const rec = PET_CRAFT_RECIPES[idx];
  if (!rec || !player || _pendingPetCraftIdx !== null) return;
  if (!netIsLive()) { _shopMsg(typeof t === 'function' ? t('noServerConn') : 'Нет соединения с сервером'); return; }
  if ((window._nexumBalance || 0) < (rec.nexumCost || 0)) { _shopMsg('Недостаточно Liberty!'); return; }
  if (!invHasSpace()) { _shopMsg(typeof t === 'function' ? t('invFull') : 'Инвентарь полон!'); return; }

  _pendingPetCraftIdx = idx;
  openPetCraftModal(idx); // re-render with the button disabled/busy
  netCraftPet(rec.rarity);
}

function onPetCrafted(pet, delivered) {
  const idx = _pendingPetCraftIdx;
  _pendingPetCraftIdx = null;
  if (pet) {
    // Same rule as onClassGearCrafted above — the server owns the grant, and
    // delivered:false means it had no room to hand the pet over.
    if (!delivered) _shopMsg(typeof t === 'function' ? t('invFull') : 'Инвентарь полон!');
    if (typeof updateInvUI === 'function') updateInvUI();
  }
  if (idx !== null) openPetCraftModal(idx);
  const rec = idx !== null ? PET_CRAFT_RECIPES[idx] : null;
  const shown = pet || (rec ? _petsOfRarity(rec.rarity)[0] : null);
  if (shown && (!pet || delivered)) {
    showCraftResult({
      ok: !!pet, icon: _itemIcon(shown, 64), name: pet ? pet.name : (_RARITY_NAMES[shown.rarity] || ''),
      color: RARITY_COLOR[shown.rarity], extra: pet ? (statStr(pet) || '') : '',
      retry: idx !== null ? () => craftPet(idx) : null,
    });
  }
}

function onPetCraftError(msg) {
  const idx = _pendingPetCraftIdx;
  _pendingPetCraftIdx = null;
  _shopMsg(msg || (typeof t === 'function' ? t('genericErrorLbl') : 'Ошибка'));
  if (idx !== null) openPetCraftModal(idx);
}

function openBoxCraftModal(boxId) {
  const box = BOX_DEF.find(b => b.id === boxId);
  if (!box || !player) return;
  const rc = RARITY_COLOR[box.rarity] || '#aea599';

  // Liberty-priced bag: pays Liberty, not a key material — the cost row and
  // the "contents" row are both different shapes from an ordinary box.
  const nexumBal = window._nexumBalance || 0;
  const ok = box.nexumCost ? nexumBal >= box.nexumCost : countMaterial(box.keyId) >= box.keyCost;
  const canCraft = ok && invHasSpace();

  const costRow = box.nexumCost
    ? `<div class="craft-req-row">
        <span class="craft-req-icon">${_nexumIconHtml(20)}</span>
        <span class="craft-req-name">Liberty</span>
        <span class="craft-req-count" style="color:${ok ? '#98e456' : '#eb4e61'}">${nexumBal}/${box.nexumCost}</span>
      </div>`
    : (() => {
        const keyDef = CRAFT_MATS.find(m => m.id === box.keyId);
        const have = countMaterial(box.keyId);
        return `<div class="craft-req-row">
          <span class="craft-req-icon">${keyDef ? _matIcon(keyDef, 20) : box.keyId}</span>
          <span class="craft-req-name">${keyDef ? keyDef.name : box.keyId}</span>
          <span class="craft-req-count" style="color:${ok ? '#98e456' : '#eb4e61'}">${have}/${box.keyCost}</span>
        </div>`;
      })();

  const contentsHtml = box.nexumReward
    ? `<div class="craft-req-row">
        <span class="craft-req-name" style="color:#7ee0c0">Liberty</span>
        <span class="craft-req-count" style="color:#7ee0c0">${box.nexumReward}</span>
      </div>`
    : box.odds.map(o => {
        const rcO = RARITY_COLOR[o.rarity] || '#aea599';
        return `<div class="craft-req-row">
          <span class="craft-req-name" style="color:${rcO}">${_RARITY_NAMES[o.rarity] || o.rarity}</span>
          <span class="craft-req-count" style="color:${rcO}">${Math.round(o.chance * 100)}%</span>
        </div>`;
      }).join('');

  document.getElementById('npc-body').innerHTML = `
    <button class="craft-back-btn" onclick="_setCraftsmanTab('mats')">${typeof t === 'function' ? t('craftBackBtn') : '← Назад'}</button>
    <div class="craft-detail-header" style="--rc:${rc}">
      <div class="craft-detail-icon">${_itemIcon(box, 52)}</div>
      <div class="craft-detail-info">
        <div class="craft-detail-name" style="color:${rc};text-shadow:0 0 8px ${rc}66">${box.name}</div>
      </div>
    </div>
    <div class="craft-reqs-title">${typeof t === 'function' ? t('craftRequiredLbl') : 'Требуется:'}</div>
    <div class="craft-reqs-list">${costRow}</div>
    <div class="craft-reqs-title">${typeof t === 'function' ? t('craftBoxContentsLbl') : 'Содержимое (1 предмет из бокса):'}</div>
    <div class="craft-reqs-list">${contentsHtml}</div>
    <button class="shop-btn craft-do-btn${canCraft ? '' : ' disabled'}" onclick="craftBox('${box.id}')">${typeof t === 'function' ? t('craftDoBtn') : 'Крафтить'}</button>
  `;
}

// Settled server-side (craftBox, server/index.js) — same reasoning as
// craftSpecificItem above. The checks here just refuse an obviously-
// impossible craft before the round trip.
function craftBox(boxId) {
  const box = BOX_DEF.find(b => b.id === boxId);
  if (!box || !player) return;
  if (box.nexumCost) {
    if ((window._nexumBalance || 0) < box.nexumCost) { _shopMsg(tVars('craftNeedLiberty', { n: box.nexumCost })); return; }
  } else {
    const have = countMaterial(box.keyId);
    if (have < box.keyCost) { _shopMsg(typeof t === 'function' ? t('craftNotEnoughKeys') : 'Недостаточно ключей!'); return; }
  }
  if (!invHasSpace()) { _shopMsg(typeof t === 'function' ? t('invFull') : 'Инвентарь полон!'); return; }
  _pendingBoxCraftId = boxId;
  if (typeof netCraftBox === 'function') netCraftBox(boxId);
}

// The server took the keys and added the box itself, and its inventorySync
// has already landed — nothing to add here, only the panel to refresh.
let _pendingBoxCraftId = null;
function onBoxCrafted(boxId) {
  const id = _pendingBoxCraftId;
  _pendingBoxCraftId = null;
  const box = BOX_DEF.find(b => b.id === boxId);
  if (typeof updateInvUI === 'function') updateInvUI();
  // Ключи → бокс, 100% — как и у зелий, без броска, значит всегда успех.
  if (id !== null) openBoxCraftModal(id);
  showCraftResult({
    ok: true, icon: box ? _itemIcon(box, 64) : '', name: box ? box.name : boxId,
    color: box && RARITY_COLOR[box.rarity], retry: id !== null ? () => craftBox(id) : null,
  });
}
function onBoxCraftError(msg) {
  const id = _pendingBoxCraftId;
  _pendingBoxCraftId = null;
  _shopMsg(msg || t('genericErrorLbl'));
  if (id !== null) openBoxCraftModal(id);
}

// How many upgrades this screen has queued — one shared value, not per
// recipe: the player is only ever looking at one of these at a time, and
// carrying it across a re-render (a fresh craft result, a +/- tap) is the
// whole point. Reset to 1 whenever a DIFFERENT recipe is opened — an amount
// that made sense for one material rarely does for another.
let _matUpgradeQty = 1;
let _matUpgradeQtyIdx = null;

function openMatModal(idx) {
  const recipe = MAT_UPGRADE_RECIPES[idx];
  if (!recipe || !player) return;
  const fromMat = CRAFT_MATS.find(m => m.id === recipe.from);
  const toMat   = CRAFT_MATS.find(m => m.id === recipe.to);
  if (!fromMat || !toMat) return;

  if (_matUpgradeQtyIdx !== idx) { _matUpgradeQty = 1; _matUpgradeQtyIdx = idx; }
  const have = countMaterial(recipe.from);
  // At least 1 even when there isn't enough for a single craft — the field
  // still has to show SOMETHING, and 0 would fight the "min=1" on the input.
  // Доплата в Liberty (безопасная заточка) — тоже ограничивает партию.
  const nexumPer = recipe.nexumCost || 0;
  const nexumBal = window._nexumBalance || 0;
  // Дополнительные материалы (героическая заточка: звёздные осколки).
  const extras = (recipe.extraMats || []).map(m => ({ ...m, mat: CRAFT_MATS.find(x => x.id === m.id), have: countMaterial(m.id) }));
  const maxQty = Math.max(1, Math.min(Math.floor(have / recipe.count),
    nexumPer > 0 ? Math.floor(nexumBal / nexumPer) : Infinity,
    ...extras.map(m => Math.floor(m.have / m.n)),
    typeof MAT_UPGRADE_MAX_BATCH === 'number' ? MAT_UPGRADE_MAX_BATCH : 999));
  _matUpgradeQty = Math.min(Math.max(Math.floor(_matUpgradeQty) || 1, 1), maxQty);
  const need = recipe.count * _matUpgradeQty;
  const nexumNeed = nexumPer * _matUpgradeQty;
  const ok = have >= need;
  const nexumOk = nexumBal >= nexumNeed;
  const extrasOk = extras.every(m => m.have >= m.n * _matUpgradeQty);
  const canCraft = ok && nexumOk && extrasOk && invHasSpace();
  const rcTo = RARITY_COLOR[toMat.rarity] || '#aea599';
  // Below one full craft's worth, there's nothing to pick a quantity OF —
  // the stepper would just offer "1" next to a row already showing "не
  // хватает" in red.
  const showQtyPicker = have >= recipe.count && extras.every(m => m.have >= m.n);
  const btnLbl = _matUpgradeQty > 1
    ? (typeof tVars === 'function' ? tVars('craftDoBtnQtyFmt', { n: _matUpgradeQty }) : `Крафтить ×${_matUpgradeQty}`)
    : (typeof t === 'function' ? t('craftDoBtn') : 'Крафтить');

  document.getElementById('npc-body').innerHTML = `
    <button class="craft-back-btn" onclick="_setCraftsmanTab('mats')">${typeof t === 'function' ? t('craftBackBtn') : '← Назад'}</button>
    <div class="craft-detail-header" style="--rc:${rcTo}">
      <div class="craft-detail-icon">${_matIcon(toMat, 52)}</div>
      <div class="craft-detail-info">
        <div class="craft-detail-name" style="color:${rcTo};text-shadow:0 0 8px ${rcTo}66">${toMat.name}</div>
      </div>
    </div>
    ${showQtyPicker ? `
    <div style="display:flex;align-items:center;gap:8px;margin:10px 0">
      <span style="font-size:11px;color:#a3957c">${typeof t === 'function' ? t('craftQtyLbl') : 'Количество'}</span>
      <button onclick="_stepMatUpgradeQty(${idx},-1)"
        style="width:30px;height:30px;border-radius:8px;border:1px solid rgba(209,204,197,.15);background:rgba(209,204,197,.05);color:#d1ccc5;font-size:16px;font-weight:700">−</button>
      <input type="number" id="mat-upgrade-qty-input" min="1" max="${maxQty}" step="1" value="${_matUpgradeQty}"
        style="width:64px;text-align:center;padding:6px 4px;border-radius:8px;border:1px solid rgba(209,204,197,.15);background:rgba(209,204,197,.05);color:#d1ccc5;font-size:14px;font-weight:700;box-sizing:border-box"
        onchange="_setMatUpgradeQty(${idx})">
      <button onclick="_stepMatUpgradeQty(${idx},1)"
        style="width:30px;height:30px;border-radius:8px;border:1px solid rgba(209,204,197,.15);background:rgba(209,204,197,.05);color:#d1ccc5;font-size:16px;font-weight:700">+</button>
      <button onclick="_maxMatUpgradeQty(${idx})"
        style="margin-left:auto;padding:6px 10px;border-radius:8px;border:1px solid rgba(230,148,25,.3);background:rgba(230,148,25,.08);color:#e69419;font-size:11px;font-weight:700">${typeof t === 'function' ? t('craftQtyMaxBtn') : 'МАКС'}</button>
    </div>` : ''}
    <div class="craft-reqs-title">${typeof t === 'function' ? t('craftRequiredLbl') : 'Требуется:'}</div>
    <div class="craft-reqs-list">
      <div class="craft-req-row">
        <span class="craft-req-icon">${_matIcon(fromMat, 20)}</span>
        <span class="craft-req-name">${fromMat.name}</span>
        <span class="craft-req-count" style="color:${ok ? '#98e456' : '#eb4e61'}">${have}/${need}</span>
      </div>
      ${extras.map(m => `<div class="craft-req-row">
        <span class="craft-req-icon">${_matIcon(m.mat, 20)}</span>
        <span class="craft-req-name">${m.mat ? m.mat.name : m.id}</span>
        <span class="craft-req-count" style="color:${m.have >= m.n * _matUpgradeQty ? '#98e456' : '#eb4e61'}">${m.have}/${m.n * _matUpgradeQty}</span>
      </div>`).join('')}
      ${nexumPer > 0 ? `<div class="craft-req-row">
        <span class="craft-req-icon">${_nexumIconHtml(20)}</span>
        <span class="craft-req-name">Liberty</span>
        <span class="craft-req-count" style="color:${nexumOk ? '#98e456' : '#eb4e61'}">${nexumBal}/${nexumNeed}</span>
      </div>` : ''}
    </div>
    ${_craftChanceHTML(recipe.chance)}
    <button class="shop-btn craft-do-btn${canCraft ? '' : ' disabled'}" onclick="craftMatUpgrade(${idx})">${btnLbl}</button>
  `;
}

// +/- and the raw input all funnel through here so the three stay in sync
// and share the same clamp — openMatModal itself re-derives maxQty from
// current materials, so a full re-render is also how a stale value (e.g.
// after spending some of the stack elsewhere) gets pulled back in range.
function _stepMatUpgradeQty(idx, delta) {
  _matUpgradeQty = (Number(_matUpgradeQty) || 1) + delta;
  openMatModal(idx);
}
function _setMatUpgradeQty(idx) {
  const el = document.getElementById('mat-upgrade-qty-input');
  _matUpgradeQty = el ? Number(el.value) : 1;
  openMatModal(idx);
}
function _maxMatUpgradeQty(idx) {
  _matUpgradeQty = Infinity; // openMatModal clamps this down to the real max
  openMatModal(idx);
}

// Settled server-side (craftMatUpgrade, server/index.js) — same reasoning as
// craftSpecificItem above. The checks here just refuse an obviously-
// impossible craft before the round trip.
function craftMatUpgrade(idx) {
  const recipe = MAT_UPGRADE_RECIPES[idx];
  if (!recipe || !player) return;
  const qty = Math.max(1, Math.floor(_matUpgradeQty) || 1);
  const fromHave = countMaterial(recipe.from);
  if (fromHave < recipe.count * qty || (recipe.extraMats || []).some(m => countMaterial(m.id) < m.n * qty)) { _shopMsg(typeof t === 'function' ? t('craftNotEnoughMats') : 'Недостаточно материалов!'); return; }
  if ((window._nexumBalance || 0) < (recipe.nexumCost || 0) * qty) { _shopMsg(typeof t === 'function' ? t('npcNotEnoughLiberty') : 'Мало Liberty!'); return; }
  if (!invHasSpace())                { _shopMsg(typeof t === 'function' ? t('invFull') : 'Инвентарь полон!'); return; }
  _pendingMatUpgradeIdx = idx;
  if (typeof netCraftMatUpgrade === 'function') netCraftMatUpgrade(recipe.from, qty);
}

// The server took the lower-tier scrolls and, on success, added the higher
// tier itself; its inventorySync has already landed — nothing to add here,
// only the panel to refresh with the right message for the roll's outcome.
// count/succeeded only mean anything above 1 craft — a single one keeps
// reading exactly as it always did ("✓ Получено: …" / "Провал!").
let _pendingMatUpgradeIdx = null;
function onMatUpgraded(from, to, success, count, succeeded) {
  const idx = _pendingMatUpgradeIdx;
  _pendingMatUpgradeIdx = null;
  const mat = CRAFT_MATS.find(m => m.id === to);
  if (typeof updateInvUI === 'function') updateInvUI();
  const matName = mat ? mat.name : to;
  if (idx !== null) openMatModal(idx);
  // Партия: успех, если вышла хоть одна; сколько из скольких — подписью.
  const batch = count > 1;
  const got = batch ? succeeded : (success ? 1 : 0);
  showCraftResult({
    ok: got > 0, icon: mat ? _matIcon(mat, 64) : '', name: matName + (got > 1 ? ' ×' + got : ''),
    color: mat && RARITY_COLOR[mat.rarity],
    sub: batch ? (typeof tVars === 'function' ? tVars('craftResBatch', { n: succeeded, of: count }) : `Успешно: ${succeeded} из ${count}`) : '',
    retry: idx !== null ? () => craftMatUpgrade(idx) : null,
  });
}
function onMatUpgradeError(msg) {
  const idx = _pendingMatUpgradeIdx;
  _pendingMatUpgradeIdx = null;
  _shopMsg(msg || t('genericErrorLbl'));
  if (idx !== null) openMatModal(idx);
}

// ── вкладка «Обмен»: книги ───────────────────────────────────────────────────
// Игрок сам отмечает, какие книги отдать (+/− у каждой), и:
//   5 книг  → выбранная обычная книга своего класса   (BOOK_EXCHANGE)
//   10 книг → случайная легендарная книга своего класса, 100% (ADV_SKILL_BOOK_CRAFT)
// Всё проверяет сервер (craft.exchangeBooks / craftAdvSkillBook).
let _bxGive = {};          // { bookId: qty } — отмечено к обмену
let _bxTarget = null;      // id книги, которую хотим получить
let _bxBusy = false;
function _bxOwnBooks() {
  const out = [];
  const seen = new Set();
  for (const it of (player.inventory || [])) {
    if (!it || seen.has(it.id) || typeof isExchangeBook !== 'function') continue;
    const def = CRAFT_MATS.find(m => m.id === it.id);
    if (!isExchangeBook(def)) continue;
    seen.add(it.id);
    out.push({ def, have: countMaterial(it.id) });
  }
  return out.sort((x, y) => y.have - x.have);
}
function _bxTotal() { return Object.values(_bxGive).reduce((s, n) => s + n, 0); }
function _bxStep(id, d) {
  const have = countMaterial(id);
  const cur = _bxGive[id] || 0;
  const next = Math.max(0, Math.min(have, cur + d));
  // Потолок — больший из двух обменов: кратный (5 × maxQty) или 10 → легендарная.
  const cap = Math.max((ADV_SKILL_BOOK_CRAFT.count || 10), ((BOOK_EXCHANGE.count || 5) * (BOOK_EXCHANGE.maxQty || 1)));
  if (d > 0 && _bxTotal() >= cap) return;
  if (next) _bxGive[id] = next; else delete _bxGive[id];
  _setCraftsmanTab('exchange');
}
// «Выбрать N»: сперва лишние копии (где книг больше всего), не трогая
// книгу, которую сейчас хотим получить.
function _bxAuto(n) {
  _bxGive = {};
  let left = n;
  for (const { def, have } of _bxOwnBooks()) {
    if (def.id === _bxTarget) continue;
    const take = Math.min(have, left);
    if (take > 0) { _bxGive[def.id] = take; left -= take; }
    if (!left) break;
  }
  _setCraftsmanTab('exchange');
}
function _bxClear() { _bxGive = {}; _setCraftsmanTab('exchange'); }
function _bxPickTarget(id) { _bxTarget = _bxTarget === id ? null : id; _setCraftsmanTab('exchange'); }

function _craftsmanExchangeTab() {
  const tt = (k, d) => (typeof t === 'function' ? t(k) : d);
  const cls = player.type;
  const N5 = (typeof BOOK_EXCHANGE !== 'undefined' && BOOK_EXCHANGE.count) || 5;
  const N10 = (typeof ADV_SKILL_BOOK_CRAFT !== 'undefined' && ADV_SKILL_BOOK_CRAFT.count) || 10;
  // Отмеченное, которого в сумке уже нет (продали, выучили) — снять.
  for (const id of Object.keys(_bxGive)) {
    const have = countMaterial(id);
    if (_bxGive[id] > have) { if (have) _bxGive[id] = have; else delete _bxGive[id]; }
  }
  const total = _bxTotal();
  const own = _bxOwnBooks();
  const targets = typeof bookExchangeTargets === 'function' ? bookExchangeTargets(cls) : [];
  const legends = typeof advBooksForClass === 'function' ? advBooksForClass(cls) : [];
  // Кратно N5: 5 → 1 книга, 10 → 2, …
  const swapQty = total > 0 && total % N5 === 0 && total <= N5 * ((BOOK_EXCHANGE && BOOK_EXCHANGE.maxQty) || 1) ? total / N5 : 0;
  const can5 = !_bxBusy && swapQty > 0 && !!_bxTarget;
  const can10 = !_bxBusy && total === N10;
  const cell = (def, on, onclick, extra = '') => `<div class="craft-item-cell${on ? ' craftable' : ''}" onclick="${onclick}" style="--rc:${RARITY_COLOR[def.rarity] || '#aea599'};${on ? 'box-shadow:0 0 0 2px #ffcf4a' : ''}">
      <div class="craft-item-cell-icon">${_itemIcon(def, 32)}</div>
      <div class="craft-item-cell-name" style="color:${RARITY_COLOR[def.rarity] || '#aea599'}">${def.name.replace(/^Книга: /, '')}</div>${extra}
    </div>`;

  let html = `<div style="font-size:11.5px;color:#bfa98a;line-height:1.45;margin:4px 0 10px">${tVars('bxHintFmt', { a: N5, b: N10 })}</div>`;
  // 1. что отдаём
  html += `<div class="craft-group-hdr" style="display:flex;align-items:center;gap:8px">${tt('bxGiveHdr', 'Отдать книги')}
    <span style="margin-left:auto;color:${swapQty || total === N10 ? '#98e456' : '#e6ac19'}">${tVars('bxPickedFmt', { n: total })}</span></div>`;
  html += `<div style="display:flex;gap:6px;margin:0 0 8px">
    <button class="shop-btn" style="flex:1;padding:6px" onclick="_bxAuto(${N5})">${tVars('bxAutoFmt', { n: N5 })}</button>
    <button class="shop-btn" style="flex:1;padding:6px" onclick="_bxAuto(${N10})">${tVars('bxAutoFmt', { n: N10 })}</button>
    <button class="shop-btn" style="flex:none;padding:6px 10px" onclick="_bxClear()">✕</button>
  </div>`;
  if (!own.length) {
    html += `<div style="font-size:12px;color:#a3957c;padding:6px 2px 10px">${tt('bxNoBooks', 'В сумке нет книг для обмена')}</div>`;
  } else {
    html += '<div style="display:flex;flex-direction:column;gap:5px;margin-bottom:12px">' + own.map(({ def, have }) => {
      const n = _bxGive[def.id] || 0;
      return `<div style="display:flex;align-items:center;gap:8px;padding:5px 8px;border-radius:8px;background:${n ? 'rgba(255,207,74,.08)' : 'rgba(209,204,197,.04)'};border:1px solid ${n ? 'rgba(255,207,74,.35)' : 'rgba(209,204,197,.08)'}">
        ${_itemIcon(def, 24)}
        <div style="flex:1;min-width:0;font-size:11.5px;color:${RARITY_COLOR[def.rarity]};overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${def.name.replace(/^Книга: /, '')}${def.forClass && def.forClass !== cls ? ` <span style="color:#7d7262">(${(CHAR_DEF[def.forClass] || {}).name || def.forClass})</span>` : ''}</div>
        <span style="font-size:10.5px;color:#a3957c">×${have}</span>
        <button onclick="_bxStep('${def.id}',-1)" style="width:26px;height:26px;border-radius:7px;border:1px solid rgba(209,204,197,.15);background:rgba(209,204,197,.05);color:#d1ccc5;font-weight:700">−</button>
        <b style="min-width:16px;text-align:center;color:${n ? '#ffcf4a' : '#6d6455'}">${n}</b>
        <button onclick="_bxStep('${def.id}',1)" style="width:26px;height:26px;border-radius:7px;border:1px solid rgba(209,204,197,.15);background:rgba(209,204,197,.05);color:#d1ccc5;font-weight:700">+</button>
      </div>`;
    }).join('') + '</div>';
  }
  // 2. обмен 5 → выбранная
  html += `<div class="craft-group-hdr">${tVars('bxSwapHdrFmt', { n: N5 })}</div>
    <div class="craft-items-grid">${targets.map(d => cell(d, _bxTarget === d.id, `_bxPickTarget('${d.id}')`)).join('')}</div>
    <button class="shop-btn craft-do-btn${can5 ? '' : ' disabled'}" style="margin:8px 0 14px" onclick="bookExchangeDo()">${
      _bxTarget ? tVars('bxSwapBtnFmt', { n: swapQty ? total : N5, name: ((swapQty > 1 ? swapQty + '× ' : '') + ((CRAFT_MATS.find(m => m.id === _bxTarget) || {}).name || '')) }) : tt('bxPickTarget', 'Выберите книгу выше')}</button>`;
  // 3. 10 → случайная легендарная
  html += `<div class="craft-group-hdr" style="color:#f5c542">${tVars('bxLegendHdrFmt', { n: N10 })}</div>
    <div class="craft-items-grid">${legends.map(d => cell(d, false, '')).join('')}</div>
    ${_craftChanceHTML(ADV_SKILL_BOOK_CRAFT.chance)}
    <button class="shop-btn craft-do-btn${can10 ? '' : ' disabled'}" onclick="craftAdvSkillBook()">${tVars('bxLegendBtnFmt', { n: N10 })}</button>`;
  return html;
}

// Старые точки входа — теперь вкладка «Обмен».
function openAdvBookCraftModal() { _setCraftsmanTab('exchange'); }

function bookExchangeDo() {
  if (!player || _bxBusy) return;
  const N5 = (typeof BOOK_EXCHANGE !== 'undefined' && BOOK_EXCHANGE.count) || 5;
  const tot = _bxTotal();
  if (!tot || tot % N5 !== 0 || !_bxTarget) return;
  _bxBusy = true;
  if (typeof netBookExchange === 'function') netBookExchange({ ..._bxGive }, _bxTarget);
}
function craftAdvSkillBook() {
  if (!player || _bxBusy) return;
  const N10 = (typeof ADV_SKILL_BOOK_CRAFT !== 'undefined' && ADV_SKILL_BOOK_CRAFT.count) || 10;
  if (_bxTotal() !== N10) { _shopMsg(tVars('bxPickExactFmt', { n: N10 })); return; }
  _bxBusy = true;
  if (typeof netCraftAdvSkillBook === 'function') netCraftAdvSkillBook({ ..._bxGive });
}
function _bxDone(id, ok, qty) {
  _bxBusy = false;
  _bxGive = {};
  const book = CRAFT_MATS.find(m => m.id === id);
  if (typeof updateInvUI === 'function') updateInvUI();
  _setCraftsmanTab('exchange');
  showCraftResult({
    ok: !!ok, icon: book ? _itemIcon(book, 64) : iconHTML('book', 64, '#f5c542'),
    name: book ? book.name + (qty > 1 ? ` ×${qty}` : '') : '', color: book ? RARITY_COLOR[book.rarity] : '#f5c542',
  });
}
function onAdvSkillBookCrafted(success, id) { _bxDone(id, success); }
function onBookExchanged(id, qty) { if (id === _bxTarget) _bxTarget = null; _bxDone(id, true, qty); }
function onAdvSkillBookCraftError(msg) { _bxBusy = false; _shopMsg(msg || t('genericErrorLbl')); _setCraftsmanTab('exchange'); }
function onBookExchangeError(msg) { _bxBusy = false; _shopMsg(msg || t('genericErrorLbl')); _setCraftsmanTab('exchange'); }

// ── Storage ─────────────────────────────────────────────
let _storageTab = 'inv'; // 'inv' | 'storage'

function _setStorageTab(tab) {
  _storageTab = tab;
  document.getElementById('npc-body').innerHTML = _buildNpcBody('storage');
}

function _storageBody() {
  const tabs = `<div class="craft-tabs">
    <button class="craft-tab${_storageTab==='inv'?' active':''}" onclick="_setStorageTab('inv')">${typeof t === 'function' ? t('storageInvTab') : 'Инвентарь'} (${invSlotCount()}/150)</button>
    <button class="craft-tab${_storageTab==='storage'?' active':''}" onclick="_setStorageTab('storage')">${typeof t === 'function' ? t('storageStorageTab') : 'Хранилище'} (${storageSlotCount()}/200)</button>
  </div>`;
  return tabs + (_storageTab === 'inv' ? _storageInvTab() : _storageStoTab());
}

// ── разделы ─────────────────────────────────────────────────────────────
// Фильтр показа, как и сортировка ниже: ячейка несёт индекс предмета в
// настоящем списке, поэтому нажатие попадает туда же при любом разделе.
// Экипировка — всё, что надевается (включая руны и помощников); расходники —
// то, что используется и исчезает (банки, баф-зелья, боксы); остальное —
// материалы, книги, рецепты — в «Разном». Выбор общий для обеих вкладок и
// запоминается на устройстве.
const _STORAGE_SECTIONS = ['all', 'equip', 'misc', 'cons'];
const _STORAGE_EQUIP_SLOTS = new Set(['weapon', 'helmet', 'body', 'gloves', 'boots', 'ring', 'belt',
  'cloak', 'artifact', 'pet', 'wings', 'rune', 'helper']);
const _STORAGE_CONS_SLOTS = new Set(['use', 'buff_potion', 'box']);
let _storageSection = (() => {
  try { const v = localStorage.getItem('liberty.storageSection'); return _STORAGE_SECTIONS.includes(v) ? v : 'all'; }
  catch (e) { return 'all'; }
})();

function _storageSectionOf(it) {
  if (_STORAGE_EQUIP_SLOTS.has(it.slot)) return 'equip';
  if (_STORAGE_CONS_SLOTS.has(it.slot)) return 'cons';
  return 'misc';
}

function _setStorageSection(v) {
  if (!_STORAGE_SECTIONS.includes(v)) return;
  _storageSection = v;
  try { localStorage.setItem('liberty.storageSection', v); } catch (e) { /* приватный режим */ }
  document.getElementById('npc-body').innerHTML = _buildNpcBody('storage');
}

function _storageSectionBar(list) {
  const n = { all: list.length, equip: 0, misc: 0, cons: 0 };
  for (const it of list) n[_storageSectionOf(it)]++;
  return `<div class="storage-sections">${_STORAGE_SECTIONS.map(k =>
    `<button class="storage-sec${_storageSection === k ? ' active' : ''}" onclick="_setStorageSection('${k}')">` +
    `${t('storageSec_' + k)} <span class="storage-sec-n">${n[k]}</span></button>`).join('')}</div>`;
}

// ── сортировка ──────────────────────────────────────────────────────────
// Только порядок ПОКАЗА: сервер хранит свой (как положили), а ячейка несёт
// индекс предмета в настоящем списке, так что нажатие попадает в тот
// предмет, на который нажали, при любой сортировке. Выбор запоминается на
// устройстве и общий для обеих вкладок.
const _STORAGE_SORTS = ['new', 'type', 'rarity', 'name', 'qty'];
let _storageSort = (() => {
  try { const v = localStorage.getItem('liberty.storageSort'); return _STORAGE_SORTS.includes(v) ? v : 'new'; }
  catch (e) { return 'new'; }
})();
const _STORAGE_RARITY_RANK = { legendary: 0, epic: 1, rare: 2, uncommon: 3, common: 4 };

function _setStorageSort(v) {
  if (!_STORAGE_SORTS.includes(v)) return;
  _storageSort = v;
  try { localStorage.setItem('liberty.storageSort', v); } catch (e) { /* приватный режим */ }
  document.getElementById('npc-body').innerHTML = _buildNpcBody('storage');
}

function _storageTypeRank(it) {
  const cats = typeof _MARKET_CATEGORIES !== 'undefined' ? _MARKET_CATEGORIES : null;
  if (!cats) return 0;
  const i = cats.findIndex(c => c.match(it));
  return i < 0 ? cats.length : i;
}

// [{ it, idx }] in display order; idx stays the position in the real list.
function _storageSorted(list) {
  const out = list.map((it, idx) => ({ it, idx }))
    .filter(e => _storageSection === 'all' || _storageSectionOf(e.it) === _storageSection);
  const rar  = e => (_STORAGE_RARITY_RANK[e.it.rarity] != null ? _STORAGE_RARITY_RANK[e.it.rarity] : 9);
  const name = e => String(e.it.name || '');
  const byName = (a, b) => name(a).localeCompare(name(b)) || (b.it.enhance || 0) - (a.it.enhance || 0) || a.idx - b.idx;
  if (_storageSort === 'type') {
    out.sort((a, b) => _storageTypeRank(a.it) - _storageTypeRank(b.it) || rar(a) - rar(b) || byName(a, b));
  } else if (_storageSort === 'rarity') {
    out.sort((a, b) => rar(a) - rar(b) || _storageTypeRank(a.it) - _storageTypeRank(b.it) || byName(a, b));
  } else if (_storageSort === 'name') {
    out.sort(byName);
  } else if (_storageSort === 'qty') {
    out.sort((a, b) => (b.it.qty || 1) - (a.it.qty || 1) || byName(a, b));
  }
  return out;
}

function _storageSortBar() {
  const opts = _STORAGE_SORTS.map(k => `<option value="${k}"${_storageSort === k ? ' selected' : ''}>${t('storageSort_' + k)}</option>`).join('');
  return `<div class="market-toolbar storage-sort-bar">
    <span class="storage-sort-lbl">${t('storageSortLbl')}</span>
    <select class="market-select" onchange="_setStorageSort(this.value)">${opts}</select>
  </div>`;
}

function _storageItemCell(it, idx, onclickFn) {
  const rc = RARITY_COLOR[it.rarity] || '#aea599';
  const cnt = it.qty > 1 ? `<span style="position:absolute;bottom:1px;right:2px;font-size:7px;color:#cfc0ad;font-weight:bold">×${it.qty}</span>` : '';
  const enh = it.enhance ? `<span style="position:absolute;top:1px;right:3px;font-size:8px;color:#e69419;font-weight:bold">+${it.enhance}</span>` : '';
  return `<div class="craft-item-cell craftable" style="--rc:${rc}" onclick="${onclickFn}(${idx})" title="${it.name}">
    ${enh}${cnt}
    <div class="craft-item-cell-icon">${_itemIcon(it, 32)}</div>
    <div class="craft-item-cell-name" style="color:${rc}">${it.name}</div>
  </div>`;
}

function _storageInvTab() {
  if (!player.inventory.length) return '<div class="craft-mats-info">' + (typeof t === 'function' ? t('storageInvEmpty') : 'Инвентарь пуст') + '</div>';
  const shown = _storageSorted(player.inventory);
  let html = _storageSectionBar(player.inventory) + _storageSortBar() + '<div class="craft-mats-info">' + (typeof t === 'function' ? t('storageTapToStore') : 'Нажмите на предмет, чтобы положить в хранилище') + '</div><div class="craft-items-grid">';
  shown.forEach(({ it, idx }) => { html += _storageItemCell(it, idx, '_doMoveToStorage'); });
  html += '</div>';
  if (!shown.length) html += '<div class="craft-mats-info">' + t('storageSecEmpty') + '</div>';
  return html;
}

function _storageStoTab() {
  if (!player.storage.length) return '<div class="craft-mats-info">' + (typeof t === 'function' ? t('storageEmpty') : 'Хранилище пусто') + '</div>';
  const shown = _storageSorted(player.storage);
  let html = _storageSectionBar(player.storage) + _storageSortBar() + '<div class="craft-mats-info">' + (typeof t === 'function' ? t('storageTapToTake') : 'Нажмите на предмет, чтобы забрать') + '</div><div class="craft-items-grid">';
  shown.forEach(({ it, idx }) => { html += _storageItemCell(it, idx, '_doMoveToInventory'); });
  html += '</div>';
  if (!shown.length) html += '<div class="craft-mats-info">' + t('storageSecEmpty') + '</div>';
  return html;
}

// Both moves ride the ordinary 2s debounce — a save blob carries the whole
// inventory AND storage as full item objects, so flushing per tap would
// re-upload all of it for every item of a bulk move. closeNpc flushes once
// instead; see the note there for why the timing matters.
// A stack (qty > 1) asks how many first — _openStorageQty below; a single
// item moves on the tap, as before: there is nothing to choose.
function _doMoveToStorage(idx, qty) {
  if (!player) return;
  const it = player.inventory[idx];
  if (!it) return;
  if (qty == null && (it.qty || 1) > 1) { _openStorageQty('store', idx); return; }
  if (!moveToStorage(idx, qty)) { _shopMsg(typeof t === 'function' ? t('storageFull') : 'Хранилище полно!'); return; }
  netSaveProgress();
  document.getElementById('npc-body').innerHTML = _buildNpcBody('storage');
}

function _doMoveToInventory(idx, qty) {
  if (!player) return;
  const it = player.storage[idx];
  if (!it) return;
  if (qty == null && (it.qty || 1) > 1) { _openStorageQty('take', idx); return; }
  if (!moveToInventory(idx, qty)) { _shopMsg(typeof t === 'function' ? t('invFull') : 'Инвентарь полон!'); return; }
  netSaveProgress();
  document.getElementById('npc-body').innerHTML = _buildNpcBody('storage');
}

// ── сколько положить / забрать ──────────────────────────────────────────
// Окно поверх панели: ползунок, поле ввода, −/+ и быстрые «1 · половина ·
// все». Предмет запоминается по rowId, а не по индексу: пока окно открыто,
// может прийти inventorySync и сдвинуть список — тогда индекс ищется заново,
// а если предмета больше нет, окно закрывается.
let _stQty = null;   // { mode: 'store'|'take', rowId, id, enhance, max, n }

function _stQtyList(mode) { return mode === 'store' ? player.inventory : player.storage; }
function _stQtyFind() {
  if (!_stQty || !player) return -1;
  const list = _stQtyList(_stQty.mode);
  let i = _stQty.rowId ? list.findIndex(o => o.rowId === _stQty.rowId) : -1;
  if (i < 0) i = list.findIndex(o => o.id === _stQty.id && (o.enhance || 0) === (_stQty.enhance || 0));
  return i;
}

function _openStorageQty(mode, idx) {
  const it = _stQtyList(mode)[idx];
  if (!it) return;
  const max = Math.max(1, it.qty || 1);
  _stQty = { mode, rowId: it.rowId || null, id: it.id, enhance: it.enhance || 0, max, n: max };
  let el = document.getElementById('storage-qty-modal');
  if (!el) {
    el = document.createElement('div');
    el.id = 'storage-qty-modal';
    el.addEventListener('click', e => { if (e.target === el) _closeStorageQty(); });
    document.body.appendChild(el);
  }
  const rc = RARITY_COLOR[it.rarity] || '#aea599';
  const title = mode === 'store' ? t('storageQtyStoreTitle') : t('storageQtyTakeTitle');
  el.innerHTML = `<div class="stq-panel">
    <div class="stq-title">${title}</div>
    <div class="stq-item">
      <div class="stq-icon" style="--rc:${rc}">${_itemIcon(it, 40)}</div>
      <div>
        <div class="stq-name" style="color:${rc}">${it.name}${it.enhance ? ' +' + it.enhance : ''}</div>
        <div class="stq-have">${tVars('storageQtyHave', { n: max })}</div>
      </div>
    </div>
    <div class="stq-row">
      <button class="stq-step" onclick="_stQtySet(_stQty.n - 1)">−</button>
      <input id="stq-input" class="stq-input" type="number" inputmode="numeric" min="1" max="${max}" value="${max}"
        oninput="_stQtySet(this.value, true)">
      <button class="stq-step" onclick="_stQtySet(_stQty.n + 1)">+</button>
    </div>
    <input id="stq-range" class="stq-range" type="range" min="1" max="${max}" value="${max}" oninput="_stQtySet(this.value)">
    <div class="stq-quick">
      <button onclick="_stQtySet(1)">1</button>
      <button onclick="_stQtySet(Math.ceil(_stQty.max / 2))">½</button>
      <button onclick="_stQtySet(_stQty.max)">${t('storageQtyAll')}</button>
    </div>
    <div class="stq-actions">
      <button class="stq-cancel" onclick="_closeStorageQty()">${t('storageQtyCancel')}</button>
      <button id="stq-ok" class="stq-ok" onclick="_confirmStorageQty()">${title} · ${max}</button>
    </div>
  </div>`;
  el.style.display = 'flex';
}

// fromInput: typing — an empty or half-typed field is left alone rather than
// snapped to 1 under the player's fingers; the value is clamped on confirm.
function _stQtySet(v, fromInput) {
  if (!_stQty) return;
  let n = Math.floor(Number(v));
  if (!Number.isFinite(n)) { if (fromInput) return; n = 1; }
  n = Math.max(1, Math.min(_stQty.max, n));
  _stQty.n = n;
  const inp = document.getElementById('stq-input');
  const rng = document.getElementById('stq-range');
  const ok  = document.getElementById('stq-ok');
  if (inp && (!fromInput || String(n) !== inp.value)) inp.value = n;
  if (rng) rng.value = n;
  if (ok) ok.textContent = (_stQty.mode === 'store' ? t('storageQtyStoreTitle') : t('storageQtyTakeTitle')) + ' · ' + n;
}

function _closeStorageQty() {
  _stQty = null;
  const el = document.getElementById('storage-qty-modal');
  if (el) el.style.display = 'none';
}

function _confirmStorageQty() {
  if (!_stQty) return;
  const { mode } = _stQty;
  const n = Math.max(1, Math.min(_stQty.max, _stQty.n || 1));
  const idx = _stQtyFind();
  _closeStorageQty();
  if (idx < 0) { _shopMsg(t('storageQtyGone')); return; }
  if (mode === 'store') _doMoveToStorage(idx, n);
  else _doMoveToInventory(idx, n);
}

// The panel's cells carry raw indices into player.inventory / player.storage
// (see _storageItemCell), so an inventorySync that swaps those arrays under
// an open panel leaves every cell pointing at whatever now sits at that
// index — the next tap moves an item the player never picked. Redraw instead.
// No-op unless the storage NPC is actually on screen.
function refreshStorageNpc() {
  // The quantity window follows its item across a sync: a stack that shrank
  // lowers the cap, one that vanished closes the window.
  if (_stQty && player) {
    const i = _stQtyFind();
    const it = i >= 0 ? _stQtyList(_stQty.mode)[i] : null;
    if (!it) _closeStorageQty();
    else if ((it.qty || 1) !== _stQty.max) {
      _stQty.max = Math.max(1, it.qty || 1);
      const rng = document.getElementById('stq-range'), inp = document.getElementById('stq-input');
      if (rng) rng.max = _stQty.max;
      if (inp) inp.max = _stQty.max;
      _stQtySet(_stQty.n);
    }
  }
  if (_openNpcId !== 'storage' || !player) return;
  document.getElementById('npc-body').innerHTML = _buildNpcBody('storage');
}

function _shopMsg(msg) {
  const body = document.getElementById('npc-body');
  const el = document.createElement('div');
  el.className = 'shop-msg';
  el.textContent = msg;
  body.insertBefore(el, body.firstChild);
  setTimeout(() => el.remove(), 2500);
}

// ── Окно результата крафта ─────────────────────────────────────────────────
// Одно на все рецепты кузнеца: успех — золотые лучи и предмет в свечении его
// редкости, неудача — красная вспышка и треснувший, потускневший предмет.
// Раньше исход писался строкой над карточкой рецепта, одного цвета для
// «получено» и «сгорело», и пропустить её было проще, чем заметить.
//
// opts: ok — успех; icon — HTML значка; name — что крафтили; color — цвет
// редкости; extra — HTML под названием (характеристики руны, «×10»);
// sub — подпись вместо стандартной; retry — функция «Ещё раз».
let _craftResRetry = null;
function showCraftResult(opts) {
  const o = opts || {};
  closeCraftResult();
  _craftResRetry = typeof o.retry === 'function' ? o.retry : null;
  const ok = !!o.ok;
  const col = o.color || (ok ? '#ffcf56' : '#eb4e61');
  const _t = (k, d) => (typeof t === 'function' ? t(k) : d);
  const ov = document.createElement('div');
  ov.id = 'craft-res-ov';
  ov.className = 'craft-res-ov ' + (ok ? 'ok' : 'fail');
  ov.onclick = closeCraftResult;
  ov.innerHTML = `
    <div class="craft-res" onclick="event.stopPropagation()" style="--rc:${col}">
      <div class="craft-res-rays"></div>
      <div class="craft-res-art">
        <div class="craft-res-icon">${o.icon || ''}</div>
        ${ok ? '<i class="craft-res-spark s1">✦</i><i class="craft-res-spark s2">✦</i><i class="craft-res-spark s3">✦</i>'
             : '<i class="craft-res-crack"></i>'}
      </div>
      <div class="craft-res-title">${ok ? _t('craftResOk', 'Успешно!') : _t('craftResFail', 'Неудача')}</div>
      <div class="craft-res-name">${o.name || ''}</div>
      ${o.extra ? `<div class="craft-res-extra">${o.extra}</div>` : ''}
      <div class="craft-res-sub">${o.sub || (ok ? _t('craftResOkSub', 'Предмет уже в инвентаре') : _t('craftResFailSub', 'Материалы сгорели'))}</div>
      <div class="craft-res-btns">
        ${_craftResRetry ? `<button class="craft-res-btn again" onclick="_craftResAgain()">${_t('craftResAgain', 'Ещё раз')}</button>` : ''}
        <button class="craft-res-btn" onclick="closeCraftResult()">${ok ? _t('craftResOkBtn', 'Отлично!') : _t('craftResFailBtn', 'Понятно')}</button>
      </div>
    </div>`;
  document.body.appendChild(ov);
}
function closeCraftResult() {
  document.getElementById('craft-res-ov')?.remove();
}
function _craftResAgain() {
  const fn = _craftResRetry;
  closeCraftResult();
  if (fn) fn();
}

function _shopMsgOk(msg) {
  const body = document.getElementById('npc-body');
  const el = document.createElement('div');
  el.className = 'shop-msg shop-msg-ok';
  el.textContent = msg;
  body.insertBefore(el, body.firstChild);
  setTimeout(() => el.remove(), 2000);
}
