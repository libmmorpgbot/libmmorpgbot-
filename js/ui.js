// ─────────────────────────────────────────────────────────
//  PANEL UIs
// ─────────────────────────────────────────────────────────
function _itemIcon(it, size) {
  // Руна. Картинка зависит от того, ЧТО у неё выпало (у рун доспеха их три на
  // редкость), поэтому берётся не из каталога, а из содержимого строки —
  // см. runeIconOf, shared/definitions.js. Без этого все руны одной редкости
  // выглядели бы одинаково, хотя дают разное.
  if (it && it.slot === 'rune' && typeof runeIconOf === 'function') {
    const img = runeIconOf(it.id, (it.rune && it.rune.stats) || []);
    if (img) return `<img src="${img}" width="${size}" height="${size}" style="image-rendering:pixelated;vertical-align:middle">`;
  }
  // Skill books: the book glyph framed around that skill's own icon/art, so
  // each one is identifiable at a glance instead of all looking identical.
  if (it && it.skillKey && it.forClass) {
    const sk = (SKILL_DEF[it.forClass] || []).find(s => s.key === it.skillKey);
    const gs = Math.round(size * 0.58);
    const glyph = sk && sk.img
      ? `<img src="${sk.img}" width="${gs}" height="${gs}" style="image-rendering:pixelated;border-radius:2px">`
      : iconHTML((sk && sk.icon) || 'book', gs, '#e3941d');
    return `<div style="position:relative;width:${size}px;height:${size}px">
      ${iconHTML('book', size, '#c48a3a')}
      <div style="position:absolute;left:50%;top:46%;transform:translate(-50%,-50%)">${glyph}</div>
    </div>`;
  }
  // Advanced-skill books ("вторая профессия") — same book-glyph treatment as
  // regular skill books above, framing ADV_SKILL_DEF's art instead of
  // SKILL_DEF's, with a gold ring so the rare drop reads differently at a
  // glance even before the tooltip/name is read.
  if (it && it.advSkillKey && it.forClass) {
    const sk = ((typeof ADV_SKILL_DEF !== 'undefined' && ADV_SKILL_DEF[it.forClass]) || []).find(s => s.key === it.advSkillKey);
    const gs = Math.round(size * 0.58);
    const glyph = sk && sk.img
      ? `<img src="${sk.img}" width="${gs}" height="${gs}" style="image-rendering:pixelated;border-radius:2px">`
      : iconHTML((sk && sk.icon) || 'book', gs, '#f5c542');
    return `<div style="position:relative;width:${size}px;height:${size}px">
      ${iconHTML('book', size, '#f5c542')}
      <div style="position:absolute;left:50%;top:46%;transform:translate(-50%,-50%)">${glyph}</div>
    </div>`;
  }
  // Passive skill books: same book-glyph treatment, framing the passive's
  // own icon (PASSIVE_CLASS_DEF for class-exclusive ones, PASSIVE_COMMON_DEF
  // for universal ones — passiveDefById checks both).
  if (it && it.passiveId) {
    const pd = typeof passiveDefById === 'function' ? passiveDefById(it.forClass, it.passiveId) : null;
    const gs = Math.round(size * 0.58);
    const glyph = pd && pd.img
      ? `<img src="${pd.img}" width="${gs}" height="${gs}" style="image-rendering:pixelated;border-radius:2px">`
      : iconHTML('star', gs, '#e3941d');
    return `<div style="position:relative;width:${size}px;height:${size}px">
      ${iconHTML('book', size, '#c48a3a')}
      <div style="position:absolute;left:50%;top:46%;transform:translate(-50%,-50%)">${glyph}</div>
    </div>`;
  }
  // Помощник рисуется кодом (js/helpers.js), картинки у него нет — значок
  // один раз растрируется в dataURL и дальше берётся из кеша.
  if (it && it.slot === 'helper' && typeof helperIconUrl === 'function') {
    const url = helperIconUrl(it.id);
    if (url) return `<img src="${url}" width="${size}" height="${size}" style="border-radius:3px">`;
  }
  if (it && it.img) {
    // `smooth` — рисованный арт (руда), которому пиксельное уменьшение только
    // рвёт края; у всего остального в игре пиксель-арт, и ему pixelated нужен.
    return `<img src="${it.img}" width="${size}" height="${size}"
      style="image-rendering:${it.smooth ? 'auto' : 'pixelated'};border-radius:3px;"
      onerror="this.style.display='none'">`;
  }
  const rc = it ? (RARITY_COLOR[it.rarity] || '#aea599') : '#6c6354';
  return iconHTML((it && it.icon) || 'weapon', size, rc);
}
function updateInvUI() {
  if (!player) return;
  const p = player;
  const inv = p.inventory;

  // ── Кольцо снаряжения ────────────────────────────────────────────────────
  // Одиннадцать слотов по кругу вокруг анимированного портрета
  // (eq-center-canvas, _startInvPortraitAnim ниже), в порядке EQ_SLOTS по
  // часовой стрелке от верха. Позиции — в процентах от квадрата .eq-ring, так
  // что кольцо тянется под любую ширину экрана без пересчёта.
  const _RING_R = 40; // радиус кольца, % от стороны
  document.getElementById('eq-ring-slots').innerHTML = EQ_SLOTS.map(({ slot, label, emptyIcon }, i) => {
    const it = p.equipment[slot];
    const a = -Math.PI / 2 + i * 2 * Math.PI / EQ_SLOTS.length;
    const pos = `left:${(50 + _RING_R * Math.cos(a)).toFixed(2)}%;top:${(50 + _RING_R * Math.sin(a)).toFixed(2)}%`;
    if (!it) {
      return `<div class="eq-rslot" title="${label}" style="${pos}">${iconHTML(emptyIcon, 22, '#6b5b3a')}</div>`;
    }
    const rc = RARITY_COLOR[it.rarity] || '#aea599';
    return `<div class="eq-rslot filled" onclick="openEqItemModal('${slot}')"
      title="${it.name + (it.enhance ? ' +' + it.enhance : '') + ' — ' + statStr(it)}"
      style="${pos};--rc:${rc}">
      ${_itemIcon(it, 32)}
      ${it.enhance || it.stars ? `<span class="eq-rslot-enh">${it.enhance ? `+${it.enhance}` : ''}${it.stars ? `<i class="eq-rslot-star${it.enhance ? ' gap' : ''}">★${it.stars}</i>` : ''}</span>` : ''}
      ${it.slot === 'helper' ? `<span class="eq-rslot-enh">${it.hlLevel || 1}</span>` : ''}
    </div>`;
  }).join('');
  _startInvPortraitAnim();

  // Шапка: имя и класс по центру, над кольцом.
  document.getElementById('char-preview').innerHTML = `
    <div class="eq-ring-head">
      <div class="eq-ring-name">${_escHtml((typeof netUsername !== 'undefined' && netUsername) || p.charDef.name)}</div>
      <div class="eq-ring-sub">
        ${p.charDef.iconImg ? `<img src="${p.charDef.iconImg}" width="18" height="18" alt="">` : iconHTML(p.charDef.icon, 16, p.charDef.color)}
        <span style="color:${p.charDef.color}">${p.charDef.name}</span> · ${tVars('charLevelFmt', { lvl: p.lvl })}
      </div>
    </div>
  `;

  // Под кольцом — только БМ.
  const _bm = typeof calcBM === 'function' ? calcBM(p) : 0;
  document.getElementById('eq-ring-info').innerHTML = `
    <div class="eq-ring-orn"></div>
    <div class="eq-ring-bm-lbl">${t('bmAbbrev')}</div>
    <div class="eq-ring-bm">${Number(_bm).toLocaleString('ru-RU')}</div>
    <div class="eq-ring-orn"></div>
  `;

  _renderGearSetPanel();

  // Inventory grid — materials stack by id
  document.getElementById('inv-count').textContent = invSlotCount() + '/150';
  const _displayInv = [];
  inv.forEach((it, idx) => {
    if (_isStackable(it)) {
      _displayInv.push({ it, idx, count: it.qty || 1 });
    } else {
      _displayInv.push({ it, idx });
    }
  });

  document.getElementById('inv-grid').innerHTML = Array.from({ length: 150 }, (_, i) => {
    const entry = _displayInv[i];
    if (!entry) return `<div class="inv-cell"></div>`;
    const { it, idx, count } = entry;
    const rc = RARITY_COLOR[it.rarity] || '#aea599';
    const enh = it.enhance ? `<span style="position:absolute;top:1px;right:2px;font-size:7px;color:#e69419;font-weight:bold">+${it.enhance}</span>`
      : it.slot === 'helper' ? `<span style="position:absolute;top:1px;right:2px;font-size:7px;color:#9fdcff;font-weight:bold">ур.${it.hlLevel || 1}</span>` : '';
    const cntBadge = count ? `<span style="position:absolute;bottom:1px;right:2px;font-size:7px;color:#cfc0ad;font-weight:bold">×${count}</span>`
      : '';
    // Звёзды — в левом верхнем углу, напротив заточки (+N справа). Внизу слева
    // они ложились на название вещи, а у стопки там же стоит ×N.
    const starBadge = it.stars ? `<span style="position:absolute;top:1px;left:2px;font-size:7px;color:#ffcf4a;font-weight:bold">★${it.stars}</span>` : '';
    const clickable = idx !== undefined;
    return `<div class="inv-cell filled" onclick="${clickable ? `openInvItemModal(${idx})` : ''}"
      title="${it.name + (it.enhance ? ' +' + it.enhance : '') + ' — ' + statStr(it)}"
      style="border-color:${rc}77;position:relative">
      <div style="display:flex;justify-content:center;align-items:center">${_itemIcon(it, 24)}</div>
      <div style="font-size:7px;color:${rc};text-align:center;margin-top:1px;overflow:hidden;white-space:normal;word-break:break-word;line-height:1.2">${it.name}</div>
      ${enh}${starBadge}${cntBadge}
    </div>`;
  }).join('');
  _refreshTeleportBadge();
}

// ── Бонус заточенного сета ──────────────────────────────────────────────
// Шесть вещей одной редкости (gearSetBonusFor, shared/definitions.js) и
// шесть порогов заточки. Вкладка редкости выбирается сама — по тому, чего
// надето больше всего, — но её можно переключить, чтобы посмотреть цифры
// другой редкости. Индикаторы порогов загораются, только когда надеты все
// шесть вещей и самая слабая из них заточена не ниже порога.
let _gearSetTab = null;   // null — по надетому
function _gearSetPickTab(r) { _gearSetTab = r; _renderGearSetPanel(); }
function _renderGearSetPanel() {
  const host = document.getElementById('eq-set-bonus');
  if (!host || !player || typeof gearSetBonusFor !== 'function') return;
  const eq = player.equipment || {};
  const live = gearSetBonusFor(eq);
  const rar = _gearSetTab || live.rarity || 'epic';
  const rc = RARITY_COLOR[rar];
  // Состояние ВЫБРАННОЙ вкладки: сколько её вещей надето и какой порог взят.
  const mine = GEAR_SET_SLOTS.map(s => eq[s] && !eq[s].uniqueSet && eq[s].rarity === rar ? eq[s] : null);
  const worn = mine.filter(Boolean).length;
  const full = worn === GEAR_SET_SLOTS.length;
  const minEnh = full ? Math.min(...mine.map(it => it.enhance || 0)) : 0;
  let tier = -1;
  if (full) GEAR_SET_ENH_TIERS.forEach((tr, i) => { if (minEnh >= tr.enhance) tier = i; });
  const fmtPct = v => String(Math.round(v * 1000) / 10);

  const tabs = Object.keys(GEAR_SET_RARITY_MULT).map(r => `
    <button type="button" class="gsb-tab${r === rar ? ' on' : ''}${r === live.rarity && live.tier >= 0 ? ' live' : ''}"
      style="--rc:${RARITY_COLOR[r]}" onclick="_gearSetPickTab('${r}')">${_RARITY_NAMES[r] || r}</button>`).join('');

  const pips = GEAR_SET_SLOTS.map((s, i) => {
    const it = mine[i];
    return `<div class="gsb-pip${it ? ' on' : ''}" title="${_escHtml(it ? it.name : s)}">
      ${iconHTML(s, 16, it ? rc : '#4a4234')}
      ${it ? `<span class="gsb-pip-enh">+${it.enhance || 0}</span>` : ''}
    </div>`;
  }).join('');

  const tiers = GEAR_SET_ENH_TIERS.map((tr, i) => {
    const cls = i === tier ? ' on cur' : i < tier ? ' on' : '';
    return `<div class="gsb-tier${cls}">
      <div class="gsb-tier-lamp"></div>
      <div class="gsb-tier-enh">+${tr.enhance}</div>
      <div class="gsb-tier-pct">+${fmtPct(gearSetTierPct(rar, i))}%</div>
    </div>`;
  }).join('');

  let status;
  if (!full) status = tVars('gearSetNeedAll', { n: worn });
  else if (tier < 0) status = tVars('gearSetNeedEnh', { e: GEAR_SET_ENH_TIERS[0].enhance });
  else status = tVars('gearSetActive', { pct: fmtPct(gearSetTierPct(rar, tier)) });

  host.innerHTML = `
    <div class="gsb${tier >= 0 ? ' active' : ''}" style="--rc:${rc}">
      <div class="gsb-head">
        <span class="gsb-title">${t('gearSetTitle')}</span>
        <span class="gsb-sub">${iconHTML('lightning', 11, '#e3941d')} ${t('gearSetAtkSpeed')}</span>
      </div>
      <div class="gsb-tabs">${tabs}</div>
      <div class="gsb-pips">${pips}</div>
      <div class="gsb-tiers">${tiers}</div>
      <div class="gsb-status">${status}</div>
    </div>`;
}

// ── стикеры ─────────────────────────────────────────────────────────────
// Кнопка над телепортом открывает панель; выбранный стикер всплывает над
// головой — у себя сразу, у тех, кто рядом, через сервер ('sticker',
// handlers2/world.js). Рисует _updateStickers (js/pixi-world.js).
// Один активный стикер на игрока: новый заменяет прежний.
// Рисуется не в PIXI, а DOM-элементом в #sticker-layer поверх мира: так
// анимацию и белый контур наклейки делает CSS (.stk-*, index.html). el —
// этот элемент, новый на каждый стикер, чтобы анимация шла с начала
// (_updateStickers, js/pixi-world.js, двигает и снимает его).
let _stickerFx = [];          // { sid, self, def, t0, el }
let _stickerSentAt = 0;
const _STICKER_PICKER_W = 272; // 4×58 + 3×6 + 2×8 + рамка

// Одна и та же разметка для панели выбора и для стикера над головой.
function _stickerHtml(d) {
  return `<span class="stk-art stk-a-${d.anim}"><img src="${d.img}" alt="" draggable="false"></span>` +
    `<span class="stk-cap">${d.text}</span>`;
}

function _stickerTogglePicker(force) {
  const pk = document.getElementById('sticker-picker');
  const btn = document.getElementById('sticker-btn');
  if (!pk || !btn) return;
  const open = force !== undefined ? !!force : pk.style.display === 'none';
  if (!open) { pk.style.display = 'none'; btn.classList.remove('on'); return; }
  if (!pk.dataset.built) {
    pk.innerHTML = STICKER_DEF.map(d =>
      `<button type="button" onclick="_stickerSend('${d.id}')" aria-label="${d.text}">${_stickerHtml(d)}</button>`).join('');
    pk.dataset.built = '1';
  }
  // Справа от кнопки, низом по её низу. Кнопку можно перетащить к правому
  // краю (редактор HUD) — тогда панель уходит влево от неё.
  const app = document.getElementById('app').getBoundingClientRect();
  const r = btn.getBoundingClientRect();
  let left = r.right - app.left + 8;
  if (left + _STICKER_PICKER_W > app.width - 6) left = Math.max(6, r.left - app.left - 8 - _STICKER_PICKER_W);
  pk.style.left = left + 'px';
  pk.style.top = 'auto';
  pk.style.bottom = Math.max(6, app.bottom - r.bottom) + 'px';
  pk.classList.toggle('cooling', Date.now() - _stickerSentAt < STICKER_COOLDOWN_MS);
  pk.style.display = 'grid';
  btn.classList.add('on');
}

// Нажатие мимо панели закрывает её — иначе она так и висит поверх джойстика.
document.addEventListener('pointerdown', (ev) => {
  const pk = document.getElementById('sticker-picker');
  if (!pk || pk.style.display === 'none') return;
  if (pk.contains(ev.target) || document.getElementById('sticker-btn').contains(ev.target)) return;
  _stickerTogglePicker(false);
}, true);

function _stickerSend(id) {
  if (!player || player.hp <= 0) return;
  const now = Date.now();
  if (now - _stickerSentAt < STICKER_COOLDOWN_MS) return;
  _stickerSentAt = now;
  _stickerSpawn(socket && socket.id, id, true);
  if (typeof netSendSticker === 'function') netSendSticker(id);
  _stickerTogglePicker(false);
}

function _stickerSpawn(sid, id, self) {
  const def = STICKER_DEF.find(d => d.id === id);
  if (!def) return;
  _stickerFx = _stickerFx.filter(s => {
    const drop = self ? s.self : s.sid === sid;
    if (drop && s.el) s.el.remove();
    return !drop;
  });
  const layer = document.getElementById('sticker-layer');
  let el = null;
  if (layer) {
    el = document.createElement('div');
    el.className = 'stk';
    el.innerHTML = _stickerHtml(def);
    el.style.opacity = '0';
    layer.appendChild(el);
  }
  _stickerFx.push({ sid, self: !!self, def, t0: performance.now(), el });
  if (_stickerFx.length > 24) { const old = _stickerFx.shift(); if (old.el) old.el.remove(); }
}

// ── Teleport stones ─────────────────────────────────────────────────────
// Badge on #teleport-btn (index.html) mirrors how many teleport_stone the
// player currently holds — hidden at 0, same shape as #chat-badge's unread
// count. Refreshed here (every inventory redraw already covers a purchase's
// inventorySync) and again explicitly after a teleport is used, since that
// consumes a stone without necessarily re-running updateInvUI first.
function _refreshTeleportBadge() {
  const badge = document.getElementById('teleport-stone-badge');
  if (!badge) return;
  const n = (typeof countMaterial === 'function' && player) ? countMaterial('teleport_stone') : 0;
  if (n > 0) { badge.textContent = n > 99 ? '99+' : String(n); badge.style.display = 'flex'; }
  else { badge.style.display = 'none'; }
}

// Client-local mirror of the server's cast window (set from
// 'teleportCastStarted', js/network.js). Purely cosmetic — the server is
// sole authority over whether the player can actually move or attack during
// a cast (_teleportCastFrozen folded into _pvpFrozen, server/index.js) —
// but this is what drives the blue swirl (_buildDecals, js/game.js) and
// lets the button itself ignore extra taps while one is already running.
let _teleportCastUntil = 0;
function _teleportCasting() {
  return Date.now() < _teleportCastUntil;
}

// Always recalls to the hub after a channelled cast — no destination picker
// any more, a teleport stone only ever goes home. Consuming the stone and
// starting/timing the cast are both server-side (useTeleportStone,
// server/index.js); this is only the button's own courtesy pre-check (a
// 0-stone tap refuses locally instead of paying a round trip for a message
// 'itemError' would show anyway) plus the request itself.
function _useTeleportStone() {
  if (!player) return;
  if (_teleportCasting()) return; // already mid-cast, ignore the extra tap
  const have = typeof countMaterial === 'function' ? countMaterial('teleport_stone') : 0;
  if (have <= 0) {
    dmgNum(player.x, player.y - 40, typeof t === 'function' ? t('teleportStoneNoneMsg') : 'Нет камня телепортации', '#f17e8b');
    return;
  }
  if (typeof netUseTeleportStone === 'function') netUseTeleportStone();
}

// Merchant purchase result (buyTeleportStone, server/index.js) — the stone
// itself arrives via the usual inventorySync, this only has to refresh what
// displays a count (merchant panel, badge) and report the outcome.
function onTeleportStoneBought(qty, delivered) {
  if (typeof updateInvUI === 'function') updateInvUI();
  if (typeof refreshNpcPanel === 'function') refreshNpcPanel();
  _refreshTeleportBadge();
  if (typeof _shopMsg === 'function') {
    _shopMsg(delivered
      ? (typeof t === 'function' ? t('craftCreatedPrefix') : '✓ Создано: ') + `×${qty} ` + (typeof t === 'function' ? t('teleportBtnTitle') : 'Камни телепортации')
      : (typeof t === 'function' ? t('invFull') : 'Инвентарь полон!'));
  }
}
function onTeleportStoneError(msg) {
  if (typeof _shopMsg === 'function') _shopMsg(msg || t('genericErrorLbl'));
}

// ── Inventory portrait (eq-center-canvas) ──────────────────
// Always shows the player's frontleft-idle animation, looping, instead of a
// static class icon — same rasterize-then-draw approach as the char-select
// preview (_csDrawFrame, js/charselect.js), just pinned to one direction/
// state rather than switching with input. Self-terminating: each tick checks
// the panel is still open before scheduling the next frame, so leaving the
// Персонаж tab (or the Инвентарь sub-tab) stops it within one frame without
// needing an explicit stop call anywhere panels get switched.
let _invPortraitRAF = null;
let _invPortraitState = { frame: 0, timer: 0, type: null };
const _INV_PORTRAIT_ANIM = 'frontleft-idle';

function _startInvPortraitAnim() {
  if (_invPortraitRAF) return;
  let last = performance.now();
  function tick(now) {
    const panel = document.getElementById('panel-inv');
    const canvas = document.getElementById('eq-center-canvas');
    if (!panel || !panel.classList.contains('open') || _invTab !== 0 || !canvas) {
      _invPortraitRAF = null;
      return;
    }
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    _drawInvPortraitFrame(canvas, dt);
    _invPortraitRAF = requestAnimationFrame(tick);
  }
  _invPortraitRAF = requestAnimationFrame(tick);
}

function _drawInvPortraitFrame(canvas, dt) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width, H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  const type = player && player.type;
  const def = type && SPRITE_DEF[type];
  const animDef = def && def.anims[_INV_PORTRAIT_ANIM];
  if (!type || !def || !animDef) return;

  if (_invPortraitState.type !== type) _invPortraitState = { frame: 0, timer: 0, type };
  const s = _invPortraitState;
  const fps = animDef.fps || 7;
  s.timer += dt;
  while (s.timer >= 1 / fps) { s.timer -= 1 / fps; s.frame = (s.frame + 1) % animDef.n; }

  const img = spriteCache[type] && spriteCache[type][_INV_PORTRAIT_ANIM];
  if (img && _sheetReady(img)) {
    const fw = img.frameW || def.frameW, fh = img.frameH || def.frameH;
    const col = s.frame % animDef.cols;
    const row = Math.floor(s.frame / animDef.cols);
    ctx.drawImage(img, col * fw, row * fh, fw, fh, 0, 0, W, H);
    return;
  }
  // Sheet not loaded/rasterized yet (shouldn't normally happen — loadSprites
  // runs for the player's own type at gameStart) — kick off loading and show
  // the class-colored fallback the char-select canvas uses meanwhile.
  if (typeof loadSprites === 'function') loadSprites(type, () => {});
  const cd = CHAR_DEF[type];
  if (!cd) return;
  ctx.fillStyle = cd.color + 'aa';
  ctx.beginPath();
  ctx.arc(W / 2, H / 2, Math.min(W, H) * 0.32, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = cd.color;
  ctx.lineWidth = 3;
  ctx.stroke();
}

// ─────────────────────────────────────────────────────────
//  HP PICKER MODAL
// ─────────────────────────────────────────────────────────
function openHpPicker() {
  if (!player) return;
  const existing = document.getElementById('hp-picker-ov');
  if (existing) existing.remove();

  const bag = player.potionBag || {};
  const hudPt = player.hudPotion || 'pt1';
  const curAuto = player.autoHpPct || 0;
  // autoHpPct doubles as its own on/off flag, same convention the server
  // already validated (0-1 inclusive, players.js/anticheat.js) before this
  // was four fixed buttons — 0 is "off", anything else is "on at this
  // threshold", so the slider needs no separate flag of its own.
  const autoOn = curAuto > 0;
  const autoPctInt = Math.round((autoOn ? curAuto : 0.5) * 100);

  const hpPots = ITEM_DEF.filter(d => d.slot === 'use');
  const potCells = hpPots.map(def => {
    const cnt = bag[def.id] || 0;
    const isHud = def.id === hudPt;
    const imgEl = def.img
      ? `<img src="${def.img}" width="28" height="28" style="image-rendering:pixelated;display:block;margin:0 auto 2px">`
      : iconHTML(def.icon || 'potion', 28, isHud ? '#90d653' : '#9c9383');
    return `<div onclick="setHudPotion('${def.id}');openHpPicker()" style="
      flex:1;padding:10px 6px;border-radius:10px;text-align:center;cursor:pointer;
      border:2px solid ${isHud ? '#90d653' : 'rgba(209,204,197,0.1)'};
      background:${isHud ? 'rgba(143,214,82,0.12)' : 'rgba(209,204,197,0.04)'};
    ">
      ${imgEl}
      <div style="font-size:10px;color:${isHud ? '#90d653' : '#968a7a'};font-weight:${isHud?'700':'400'}">${def.name}</div>
      <div style="font-size:11px;color:#98e456;margin-top:2px">×${cnt}</div>
      <div style="font-size:9px;color:#72685a">${tVars('potCooldownFmt', { hp: def.hp, s: 4 })}</div>
      ${isHud ? `<div style="font-size:9px;color:#90d653;font-weight:700;margin-top:2px">${t('inHudBadge')}</div>` : ''}
    </div>`;
  }).join('');

  // Was four fixed buttons (откл/30/50/70) — replaced by a 1-99 slider per
  // request, so any threshold in between is reachable instead of just those
  // three. The on/off half is its own pill (toggleAutoHp), since a slider
  // has no natural "off" position at its own minimum.
  const autoToggleBtn = `<button onclick="toggleAutoHp()" style="
      padding:6px 14px;border-radius:8px;cursor:pointer;font-size:12px;font-weight:700;
      background:${autoOn ? '#29361e' : 'rgba(209,204,197,0.06)'};
      color:${autoOn ? '#90d653' : '#968a7a'};
      border:1px solid ${autoOn ? '#90d65344' : 'transparent'};
    ">${autoOn ? t('onLbl') : t('offLbl')}</button>`;
  const autoSlider = autoOn ? `<div style="display:flex;align-items:center;gap:10px;margin-top:10px">
      <input type="range" id="auto-hp-slider" min="1" max="99" step="1" value="${autoPctInt}"
        oninput="document.getElementById('auto-hp-pct-label').textContent=this.value+'%'"
        onchange="setAutoHpPct(Number(this.value)/100)"
        style="flex:1;accent-color:#90d653">
      <span id="auto-hp-pct-label" style="min-width:40px;text-align:right;font-weight:700;color:#90d653">${autoPctInt}%</span>
    </div>` : '';

  // Same toggle every buff potion's own card already has (toggleAutoBuffPotion,
  // js/player.js) — gathered here so switching all of them doesn't mean
  // opening six separate item cards one at a time. ITEM_DEF, not the bag: the
  // list is what CAN be auto-used, not what happens to be in stock right now.
  const buffDefs = ITEM_DEF.filter(d => d.slot === 'buff_potion');
  const autoBuffRows = buffDefs.map(def => {
    const on = !!((player.autoBuffTypes || {})[def.buffType]);
    return `<div style="display:flex;align-items:center;gap:8px;padding:6px 0">
      <img src="${def.img}" width="20" height="20" style="image-rendering:pixelated;flex:0 0 auto">
      <span style="flex:1;font-size:12px;color:#c5bfb7">${def.name}</span>
      <button onclick="toggleAutoBuffPotion('${def.buffType}');openHpPicker()" style="
          padding:4px 12px;border-radius:8px;cursor:pointer;font-size:11px;font-weight:700;
          background:${on ? '#29361e' : 'rgba(209,204,197,0.06)'};
          color:${on ? '#90d653' : '#968a7a'};
          border:1px solid ${on ? '#90d65344' : 'transparent'};
        ">${on ? t('onLbl') : t('offLbl')}</button>
    </div>`;
  }).join('');

  const ov = document.createElement('div');
  ov.id = 'hp-picker-ov';
  ov.onclick = () => ov.remove();
  ov.style.cssText = 'position:fixed;inset:0;z-index:220;background:rgba(0,0,0,.75);backdrop-filter:blur(4px);display:flex;align-items:flex-end;justify-content:center;';
  ov.innerHTML = `<div onclick="event.stopPropagation()" style="width:100%;max-height:88vh;overflow-y:auto;background:#16120a;border-radius:18px 18px 0 0;border-top:1px solid rgba(209,204,197,.1);padding:18px 16px 30px;">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
      <div style="font-size:15px;font-weight:800;color:#90d653">${t('npcHealPotionsHdr')}</div>
      <button onclick="document.getElementById('hp-picker-ov').remove()" style="width:28px;height:28px;border:none;border-radius:50%;background:rgba(209,204,197,.08);color:#968a7a;font-size:13px;cursor:pointer;">✕</button>
    </div>
    <div style="display:flex;gap:10px;margin-bottom:16px">${potCells}</div>
    <div style="display:flex;justify-content:space-between;align-items:center">
      <span style="font-size:11px;color:#72685a">${t('autoUseHint')}</span>
      ${autoToggleBtn}
    </div>
    ${autoSlider}
    ${_cpPickerSection()}
    <div style="font-size:11px;font-weight:700;color:#a3957c;margin:18px 0 4px">${t('autoBuffsHdr')}</div>
    ${autoBuffRows}
    <button onclick="usePotion();document.getElementById('hp-picker-ov').remove()" style="
      width:100%;margin-top:14px;padding:12px;border:none;border-radius:12px;
      background:linear-gradient(135deg,#29361e,#415331);color:#90d653;font-size:15px;font-weight:700;cursor:pointer;
    ">${t('useBtn')}</button>
  </div>`;
  document.getElementById('app').appendChild(ov);
}

// Банки ЦП в том же окне: сколько есть и авто-использование по порогу ЦП.
function _cpPickerSection() {
  const cnt = (player.potionBag || {})[CP_POTION.id] || 0;
  const cur = autoCpPct();
  const on = cur > 0, pctInt = Math.round((on ? cur : 0.5) * 100);
  return `<div style="margin-top:18px;padding-top:14px;border-top:1px solid rgba(209,204,197,.08)">
    <div style="display:flex;align-items:center;gap:10px">
      <img src="${CP_POTION.img}" width="28" height="28" style="image-rendering:pixelated">
      <div style="flex:1">
        <div style="font-size:13px;font-weight:700;color:#f59a3c">${CP_POTION.name} ×${cnt}</div>
        <div style="font-size:10px;color:#72685a">+${Math.round(CP_POTION.pct * 100)}% ЦП · перезарядка 4 с · клавиша G</div>
      </div>
      <button onclick="toggleAutoCp()" style="padding:6px 14px;border-radius:8px;cursor:pointer;font-size:12px;font-weight:700;
        background:${on ? 'rgba(245,154,60,.18)' : 'rgba(209,204,197,0.06)'};color:${on ? '#f59a3c' : '#968a7a'};
        border:1px solid ${on ? 'rgba(245,154,60,.35)' : 'transparent'}">${on ? t('onLbl') : t('offLbl')}</button>
    </div>
    ${on ? `<div style="display:flex;align-items:center;gap:10px;margin-top:10px">
      <span style="font-size:11px;color:#72685a">ЦП ниже</span>
      <input type="range" min="1" max="99" step="1" value="${pctInt}"
        oninput="document.getElementById('auto-cp-pct-label').textContent=this.value+'%'"
        onchange="setAutoCpPct(Number(this.value)/100)" style="flex:1;accent-color:#f59a3c">
      <span id="auto-cp-pct-label" style="min-width:40px;text-align:right;font-weight:700;color:#f59a3c">${pctInt}%</span>
    </div>` : ''}
  </div>`;
}

// ── окно банок ЦП ─────────────────────────────────────────────────────────
// Открывается удержанием кнопки банки ЦП (js/input.js) — устроено как окно
// банок здоровья: сколько банок, авто вкл/выкл и ползунок порога.
function openCpPicker() {
  if (!player) return;
  const existing = document.getElementById('cp-picker-ov');
  if (existing) existing.remove();
  const cnt = (player.potionBag || {})[CP_POTION.id] || 0;
  const cur = autoCpPct();
  const on = cur > 0, pctInt = Math.round((on ? cur : 0.5) * 100);
  const ov = document.createElement('div');
  ov.id = 'cp-picker-ov';
  ov.onclick = () => ov.remove();
  ov.style.cssText = 'position:fixed;inset:0;z-index:220;background:rgba(0,0,0,.75);backdrop-filter:blur(4px);display:flex;align-items:flex-end;justify-content:center;';
  ov.innerHTML = `<div onclick="event.stopPropagation()" style="width:100%;max-height:88vh;overflow-y:auto;background:#16120a;border-radius:18px 18px 0 0;border-top:1px solid rgba(209,204,197,.1);padding:18px 16px 30px;">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
      <div style="font-size:15px;font-weight:800;color:#f59a3c">Банки ЦП</div>
      <button onclick="document.getElementById('cp-picker-ov').remove()" style="width:28px;height:28px;border:none;border-radius:50%;background:rgba(209,204,197,.08);color:#968a7a;font-size:13px;cursor:pointer;">✕</button>
    </div>
    <div style="padding:10px 6px;border-radius:10px;text-align:center;border:2px solid #f59a3c;background:rgba(245,154,60,0.10);margin-bottom:16px">
      <img src="${CP_POTION.img}" width="28" height="28" style="image-rendering:pixelated;display:block;margin:0 auto 2px">
      <div style="font-size:10px;color:#f59a3c;font-weight:700">${CP_POTION.name}</div>
      <div style="font-size:11px;color:#f5b06a;margin-top:2px">×${cnt.toLocaleString()}</div>
      <div style="font-size:9px;color:#72685a">+${Math.round(CP_POTION.pct * 100)}% ЦП · перезарядка 4 с · клавиша G</div>
    </div>
    <div style="display:flex;justify-content:space-between;align-items:center">
      <span style="font-size:11px;color:#72685a">Пить автоматически, когда ЦП ниже порога</span>
      <button onclick="toggleAutoCp()" style="padding:6px 14px;border-radius:8px;cursor:pointer;font-size:12px;font-weight:700;
        background:${on ? 'rgba(245,154,60,.18)' : 'rgba(209,204,197,0.06)'};color:${on ? '#f59a3c' : '#968a7a'};
        border:1px solid ${on ? 'rgba(245,154,60,.35)' : 'transparent'}">${on ? t('onLbl') : t('offLbl')}</button>
    </div>
    ${on ? `<div style="display:flex;align-items:center;gap:10px;margin-top:10px">
      <input type="range" min="1" max="99" step="1" value="${pctInt}"
        oninput="document.getElementById('auto-cp-pct-label2').textContent=this.value+'%'"
        onchange="setAutoCpPct(Number(this.value)/100)" style="flex:1;accent-color:#f59a3c">
      <span id="auto-cp-pct-label2" style="min-width:40px;text-align:right;font-weight:700;color:#f59a3c">${pctInt}%</span>
    </div>` : ''}
    <button onclick="useCpPotion();document.getElementById('cp-picker-ov').remove()" style="
      width:100%;margin-top:14px;padding:12px;border:none;border-radius:12px;
      background:linear-gradient(135deg,#4a2a10,#7a4416);color:#f59a3c;font-size:15px;font-weight:700;cursor:pointer;
    ">${t('useBtn')}</button>
  </div>`;
  document.getElementById('app').appendChild(ov);
}

function setAutoHpPct(pct) {
  if (!player) return;
  player.autoHpPct = pct;
  netSaveProgress();
  openHpPicker();
}

// The slider's own on/off pill — 0 stays "off" (game.js's `_autoPct > 0`
// gate, unchanged), anything else is "on at that threshold", so turning it
// back on needs SOME nonzero value to land on rather than reopening at 0
// and reading as still off. 50% is the same default the old fixed buttons
// used to sit closest to.
function toggleAutoHp() {
  if (!player) return;
  setAutoHpPct((player.autoHpPct || 0) > 0 ? 0 : 0.5);
}

// ─────────────────────────────────────────────────────────
//  AUTO-CAST PICKER (which skills АВТО is allowed to use)
// ─────────────────────────────────────────────────────────
// Opened by holding the AUTO button (js/input.js) or from the skills panel.
// АВТО used to cast whatever was off cooldown, in slot order, with no say in
// it: no way to keep an ultimate for a boss, to stop a knockback scattering a
// pull, or to have the auto simply attack without spending anything.
function openAutoSkillsPicker() {
  if (!player) return;
  const existing = document.getElementById('auto-skills-ov');
  if (existing) existing.remove();

  const skills = SKILL_DEF[player.type] || [];
  const master = player.autoSkillsOn !== false;
  const off = player.autoSkillOff || {};
  const vipMin = (typeof AUTO_SKILL_VIP_MIN !== 'undefined') ? AUTO_SKILL_VIP_MIN : 2;
  const vipNow = (window._vipData && window._vipData.level) || 0;

  const masterBtns = [true, false].map(on => `<button onclick="setAutoSkillsOn(${on})" style="
    flex:1;padding:8px 4px;border-radius:8px;cursor:pointer;font-size:12px;font-weight:700;
    background:${master === on ? '#29361e' : 'rgba(209,204,197,0.06)'};
    color:${master === on ? '#90d653' : '#968a7a'};
    border:1px solid ${master === on ? '#90d65344' : 'transparent'};
  ">${on ? t('onLbl') : t('offLbl')}</button>`).join('');

  const rows = skills.map((base, i) => {
    // The variant actually in play — an advanced skill can be auto-castable
    // where its base version isn't (or the other way round), and this has to
    // agree with what _autoCastSkills (js/game.js) will really do.
    const sk = (typeof _activeSkillDef === 'function') ? _activeSkillDef(player.type, i) : base;
    if (!sk) return '';
    const learned = _skillLvl(sk.key) > 0;
    const neverAuto = sk.auto === false;
    const enabled = !off[sk.key];
    const glyph = sk.img
      ? `<img src="${sk.img}" width="22" height="22" style="image-rendering:pixelated;border-radius:3px;display:block">`
      : iconHTML(sk.icon, 22, '#e3941d');
    let right;
    if (neverAuto) {
      // Dash/jump/teleport: firing these unattended throws the character
      // across the room, so they are not offered at all rather than offered
      // and quietly ignored.
      right = `<span style="font-size:11px;color:#645f57">${t('autoSkillNotForAuto')}</span>`;
    } else if (!learned) {
      right = `<span style="font-size:11px;color:#645f57">${t('notStudiedLbl')}</span>`;
    } else {
      right = `<button onclick="toggleAutoSkill('${sk.key}')" style="
        min-width:62px;padding:7px 10px;border-radius:8px;cursor:pointer;font-size:11.5px;font-weight:800;
        background:${enabled ? 'rgba(143,214,82,0.12)' : 'rgba(209,204,197,0.05)'};
        color:${enabled ? '#90d653' : '#968a7a'};
        border:1px solid ${enabled ? '#90d65355' : 'rgba(209,204,197,0.1)'};
      ">${enabled ? t('onLbl') : t('offLbl')}</button>`;
    }
    const dim = (!master || neverAuto || !learned) ? 0.55 : 1;
    return `<div style="display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:10px;
      background:rgba(209,204,197,0.04);opacity:${dim}">
      <div style="width:26px;height:26px;display:flex;align-items:center;justify-content:center">${glyph}</div>
      <div style="flex:1;min-width:0">
        <div style="font-size:12.5px;font-weight:700;color:#d1ccc5">
          <span style="color:#e3941d">${sk.key}</span> · ${sk.name}
        </div>
        <div style="font-size:10.5px;color:#72685a;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${sk.desc || ''}</div>
      </div>
      ${right}
    </div>`;
  }).join('');

  const vipWarn = vipNow < vipMin
    ? `<div style="font-size:11px;color:#eaa742;margin-top:10px">🔒 ${tVars('autoSkillsVipHintFmt', { n: vipMin })}</div>`
    : '';

  // Радиус круга АВТО в Мире (_autoLeashR, js/game.js). Пока окно открыто,
  // круг рисуется вокруг персонажа — поэтому фон здесь светлее и без размытия.
  const radius = Math.round(_autoLeashR() / TILE);
  const radiusRow = `<div style="font-size:11.5px;color:#b2a288;margin-bottom:4px;display:flex;justify-content:space-between">
      <span>${t('autoRadiusLbl')}</span>
      <span id="auto-radius-val" style="color:#90d653;font-weight:800">${tVars('autoRadiusValFmt', { n: radius })}</span>
    </div>
    <input type="range" min="${AUTO_RADIUS_MIN}" max="${AUTO_RADIUS_MAX}" step="1" value="${radius}"
      oninput="setAutoRadius(this.value, false)" onchange="setAutoRadius(this.value, true)"
      style="width:100%;accent-color:#90d653;margin:2px 0 4px">
    <div style="font-size:10.5px;color:#72685a;margin-bottom:14px">${t('autoRadiusHint')}</div>`;

  _autoRadiusPreview = true;
  const ov = document.createElement('div');
  ov.id = 'auto-skills-ov';
  ov.onclick = () => closeAutoSkillsPicker();
  ov.style.cssText = 'position:fixed;inset:0;z-index:220;background:rgba(0,0,0,.35);display:flex;align-items:flex-end;justify-content:center;';
  ov.innerHTML = `<div onclick="event.stopPropagation()" style="width:100%;background:#16120a;border-radius:18px 18px 0 0;border-top:1px solid rgba(209,204,197,.1);padding:18px 16px 30px;">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
      <div style="font-size:15px;font-weight:800;color:#90d653">${t('autoSkillsHdr')}</div>
      <button onclick="closeAutoSkillsPicker()" style="width:28px;height:28px;border:none;border-radius:50%;background:rgba(209,204,197,.08);color:#968a7a;font-size:13px;cursor:pointer;">✕</button>
    </div>
    ${radiusRow}
    <div style="font-size:11px;color:#72685a;margin-bottom:10px">${t('autoSkillsHint')}</div>
    <div style="font-size:11.5px;color:#b2a288;margin-bottom:6px">${t('autoSkillsMasterLbl')}</div>
    <div style="display:flex;gap:8px;margin-bottom:14px">${masterBtns}</div>
    <div style="display:flex;flex-direction:column;gap:6px">${rows}</div>
    ${vipWarn}
  </div>`;
  document.getElementById('app').appendChild(ov);
}

function closeAutoSkillsPicker() {
  _autoRadiusPreview = false;
  const el = document.getElementById('auto-skills-ov');
  if (el) el.remove();
}

// Ползунок двигается — круг на карте и число меняются сразу; сохраняется,
// когда палец отпущен (save), чтобы не слать настройки на каждый шаг.
function setAutoRadius(v, save) {
  if (!player) return;
  const n = Math.min(AUTO_RADIUS_MAX, Math.max(AUTO_RADIUS_MIN, Math.round(Number(v) || AUTO_RADIUS_DEFAULT)));
  player.autoRadius = n;
  const lbl = document.getElementById('auto-radius-val');
  if (lbl) lbl.textContent = tVars('autoRadiusValFmt', { n });
  if (save) netSaveProgress();
}

function setAutoSkillsOn(on) {
  if (!player) return;
  player.autoSkillsOn = !!on;
  netSaveProgress();
  openAutoSkillsPicker();
}

// Stores the OFF set, not the ON one: a slot nobody has touched — and every
// account that predates this picker — keeps auto-casting exactly as before.
function toggleAutoSkill(key) {
  if (!player) return;
  const off = player.autoSkillOff || (player.autoSkillOff = {});
  if (off[key]) delete off[key];
  else off[key] = true;
  netSaveProgress();
  openAutoSkillsPicker();
}

function closePotionModal() {
  const el = document.getElementById('hp-picker-ov');
  if (el) el.remove();
  const el2 = document.getElementById('pt-modal');
  if (el2) el2.style.display = 'none';
}

function setHudPotion(itemId) {
  if (!player) return;
  player.hudPotion = itemId;
  updateInvUI();
  netSaveProgress();
}

// ─────────────────────────────────────────────────────────
//  PEER PROFILE MODAL (view another player's stats/equipment —
//  currently reached from the party invite popup's info button)
// ─────────────────────────────────────────────────────────
// Read by openPeerItemModal (below) when a filled slot is clicked — the
// item objects live only inside `profile`, which is this function's own
// closure, so the click handler (built as an onclick-attribute string, not
// a real closure) needs somewhere outside it to read the same data from.
let _peerProfileEquipment = null;

function showPeerProfileModal(fromName, profile) {
  if (!profile) return;
  const existing = document.getElementById('peer-profile-ov');
  if (existing) existing.remove();
  _peerProfileEquipment = profile.equipment;

  const fmt1 = v => ((v || 0) * 100).toFixed(1) + '%';
  const eqCells = EQ_SLOTS.map(({ slot, label, emptyIcon }) => {
    const it = profile.equipment[slot];
    const rc = it ? (RARITY_COLOR[it.rarity] || '#aea599') : '';
    const enhBadge = it && it.enhance ? `<span style="position:absolute;top:1px;right:2px;font-size:7px;color:#e69419;font-weight:bold">+${it.enhance}</span>` : '';
    const onclick = it ? ` onclick="event.stopPropagation();openPeerItemModal('${slot}')"` : '';
    return `<div class="eq-cell${it ? ' filled' : ''}"${onclick}
      title="${it ? it.name + (it.enhance ? ' +' + it.enhance : '') + ' — ' + statStr(it) : label}"
      style="${it ? 'border-color:' + rc + '55;position:relative' : 'cursor:default'}">
      <div class="cell-icon">${it ? _itemIcon(it, 28) : iconHTML(emptyIcon, 22, '#6c6354')}</div>
      <div class="cell-lbl" style="${it ? 'color:' + rc : ''}">${it ? it.name : label}</div>
      ${enhBadge}
    </div>`;
  }).join('');

  const ov = document.createElement('div');
  ov.id = 'peer-profile-ov';
  ov.onclick = () => ov.remove();
  ov.style.cssText = 'position:fixed;inset:0;z-index:220;background:rgba(0,0,0,.75);backdrop-filter:blur(4px);display:flex;align-items:flex-end;justify-content:center;';
  ov.innerHTML = `<div onclick="event.stopPropagation()" style="width:100%;max-height:82vh;overflow-y:auto;background:#16120a;border-radius:18px 18px 0 0;border-top:1px solid rgba(209,204,197,.1);padding:18px 16px 30px;">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
      <div style="font-size:15px;font-weight:800;color:#90d653">${_escHtml(fromName || profile.name || '')}</div>
      <button onclick="document.getElementById('peer-profile-ov').remove()" style="width:28px;height:28px;border:none;border-radius:50%;background:rgba(209,204,197,.08);color:#968a7a;font-size:13px;cursor:pointer;">✕</button>
    </div>
    <div class="prof-hero">
      <div class="prof-emoji">${profile.charIconImg ? `<img src="${profile.charIconImg}" width="40" height="40" style="object-fit:contain;vertical-align:middle;">` : ''}</div>
      <div>
        <div class="prof-cls" style="color:${profile.charColor}">${profile.className}</div>
        <div class="prof-lvl">${tVars('charLevelFmt', { lvl: profile.lvl })}</div>
      </div>
    </div>
    <div class="stat-grid" style="margin-top:12px">
      <div class="stat-card"><div class="stat-ic">${iconHTML('heart',14,'#da4658')}</div><div class="stat-vl">${profile.hp}/${profile.maxHp}</div><div class="stat-nm">HP</div></div>
      <div class="stat-card"><div class="stat-ic">${iconHTML('sword',14,'#da952e')}</div><div class="stat-vl">${profile.atk}</div><div class="stat-nm">${t('clanPerkAtk')}</div></div>
      <div class="stat-card"><div class="stat-ic">${iconHTML('shield',14,'#d1aa65')}</div><div class="stat-vl">${profile.def}</div><div class="stat-nm">${t('statDef')}</div></div>
      <div class="stat-card"><div class="stat-ic">${iconHTML('lightning',14,'#e3941d')}</div><div class="stat-vl">${(profile.atkSpeed || 0).toFixed(2)}</div><div class="stat-nm">${t('statAtkSpeedAbbrev')}</div></div>
      <div class="stat-card"><div class="stat-ic">${iconHTML('star',14,'#da4658')}</div><div class="stat-vl">${fmt1(profile.critChance)}</div><div class="stat-nm">${t('statCritChance')}</div></div>
      <div class="stat-card"><div class="stat-ic">${iconHTML('flame',14,'#da952e')}</div><div class="stat-vl">${(profile.critPower || 0).toFixed(2)}x</div><div class="stat-nm">${t('statCritPower')}</div></div>
      <div class="stat-card"><div class="stat-ic">${iconHTML('hpPlus',14,'#79b644')}</div><div class="stat-vl">${(profile.hpRegen || 0).toFixed(2)}</div><div class="stat-nm">${t('statHpRegen')}</div></div>
      <div class="stat-card"><div class="stat-ic">${iconHTML('star',14,'#eaa742')}</div><div class="stat-vl">${profile.bm}</div><div class="stat-nm">${t('bmAbbrev')}</div></div>
    </div>
    <div style="font-size:12px;font-weight:700;color:#a2988a;margin:14px 0 8px">${t('peerEquipHdr')}</div>
    <div id="peer-eq-grid" class="eq-grid-5col">${eqCells}</div>
  </div>`;
  document.getElementById('app').appendChild(ov);
}

// Opens on top of the peer profile modal when a filled equipment cell is
// clicked — full stat breakdown for that one item, reusing the same stat
// rows the market compare modal uses (_ITEM_STAT_FIELDS, above), just
// without a second card to diff against.
function openPeerItemModal(slot) {
  const it = _peerProfileEquipment && _peerProfileEquipment[slot];
  if (!it) return;
  const existing = document.getElementById('peer-item-ov');
  if (existing) existing.remove();
  const rc = RARITY_COLOR[it.rarity] || '#aea599';
  const rows = _ITEM_STAT_FIELDS.filter(f => it[f.key]).map(f => `<div class="compare-stat-row">
      <span class="compare-stat-lbl">${f.label()}</span>
      <span class="compare-stat-val">${f.fmt(it[f.key])}</span>
    </div>`).join('');
  const ov = document.createElement('div');
  ov.className = 'market-modal-overlay';
  ov.id = 'peer-item-ov';
  ov.onclick = () => ov.remove();
  ov.innerHTML = `
    <div class="market-modal-sheet" onclick="event.stopPropagation()">
      <div style="display:flex;align-items:center;margin-bottom:14px">
        <div style="font-size:16px;font-weight:800;color:#90d653">${t('itemDetailsTitle')}</div>
        <button onclick="document.getElementById('peer-item-ov').remove()" style="margin-left:auto;width:28px;height:28px;border:none;border-radius:50%;background:rgba(209,204,197,.08);color:#968a7a;cursor:pointer">✕</button>
      </div>
      <div class="item-detail-card">
        <div class="market-row-icon" style="width:44px;height:44px">${_itemIcon(it, 32)}</div>
        <div style="flex:1;min-width:0">
          <div style="font-weight:700;color:${rc}">${it.name || '?'}${it.enhance ? ' +' + it.enhance : ''}${_starBadge(it)}</div>
        </div>
      </div>
      ${rows || `<div class="compare-card-empty">${t('compareNoStatsLbl')}</div>`}
    </div>`;
  document.getElementById('app').appendChild(ov);
}

// ── предмет в чате ───────────────────────────────────────────────────────
// «В чат» в карточке предмета вставляет [Имя] в поле ввода и запоминает,
// какую строку player_items показываем. Отправляется только id строки —
// статы сервер читает сам (items.chatItemOf), подделать их нельзя.
// Поле ввода не фокусируется: клавиатура не должна выскакивать сама, игрок
// может дописать текст или сразу нажать «отправить».
let _chatItemRef = null;          // { rowId, tag }

function _chatShareBtnHtml(it) {
  if (!it || it.rowId == null) return '';
  return `<div class="imod-btns"><button class="imod-btn" style="background:rgba(120,170,255,.12);color:#9cc4ff;border:1px solid #9cc4ff33" onclick="chatShareItem(${Number(it.rowId)})">💬 ${t('chatShareItemBtn')}</button></div>`;
}

function _findOwnItemByRow(rowId) {
  if (!player) return null;
  const hit = (list) => (list || []).find(x => x && x.rowId === rowId) || null;
  return hit(player.inventory)
    || hit(Object.values(player.equipment || {}))
    || hit(player.storage);
}

function chatShareItem(rowId) {
  const it = _findOwnItemByRow(rowId);
  if (!it) return;
  const base = typeof itemCatalogBase === 'function' ? itemCatalogBase(it.id) : null;
  const name = (base && base.name) || it.name || '?';
  const tag = `[${name}]`;
  if (typeof closeInvItemModal === 'function') closeInvItemModal();
  if (typeof _chatOpen === 'function') _chatOpen();
  const inp = document.getElementById('chat-input');
  if (!inp) return;
  // Один предмет на сообщение: прежний тег убираем, чтобы в тексте не висело
  // название, за которым уже ничего не стоит.
  let v = inp.value;
  if (_chatItemRef && _chatItemRef.tag) v = v.split(_chatItemRef.tag).join('').replace(/\s{2,}/g, ' ').trim();
  const room = Math.max(0, 100 - tag.length - 1);
  v = v.slice(0, room).trim();
  inp.value = v ? `${v} ${tag}` : tag;
  _chatItemRef = { rowId, tag };
}

// Какой предмет уйдёт с этим текстом. Тег стёрли руками — значит, передумал.
function _chatTakeItemRow(text) {
  const ref = _chatItemRef;
  _chatItemRef = null;
  return ref && String(text || '').includes(ref.tag) ? ref.rowId : null;
}

// Снимок с сервера -> полный предмет из каталога (как в инвентаре).
function _chatItemFull(snap) {
  if (!snap || !snap.id || typeof _rebuildFromCatalog !== 'function') return null;
  const it = _rebuildFromCatalog({ ...snap });
  if (!it || !it.rarity) return null;
  delete it.rowId;
  return it;
}

function openChatItemModal(ref) {
  const it = typeof _chatItemAt === 'function' ? _chatItemAt(ref) : null;
  if (!it) return;
  if (typeof closeInvItemModal === 'function') closeInvItemModal();
  const skin = it.slot === 'skin' && typeof skinById === 'function' ? skinById(it.skinId || it.id) : null;
  const rc = (skin && typeof _skinColor === 'function' && _skinColor(skin.rarity)) || RARITY_COLOR[it.rarity] || '#aea599';
  const enh = it.enhance || 0;
  let body;
  if (skin) {
    body = `<div style="display:flex;justify-content:center;margin:4px 0 8px">${typeof _skinPreviewHtml === 'function' ? _skinPreviewHtml(skin.id, 110, 150) : ''}</div>
      <div class="imod-stats" style="font-size:12px">${_skinClsTag(it)}<br>${_escHtml(typeof _skinStatsText === 'function' ? _skinStatsText(skin.id, 1, 1) : '')}</div>`;
  } else if (it.slot === 'wskin' && typeof wskinById === 'function' && wskinById(it.wskinId || it.id)) {
    const w = wskinById(it.wskinId || it.id);
    body = `<div style="display:flex;justify-content:center;margin:4px 0 8px">${_wskinIconHtml(w, 96)}</div>
      <div class="imod-stats" style="font-size:12px">${_escHtml(_wskinSub(w))}<br>${_escHtml(_skinStatsText(w.id, 1, 1))}</div>${_wskinGrantHtml(w.id, 1)}`;
  } else if (it.slot === 'rune' && typeof _runeStatRows === 'function') {
    body = `<div class="imod-stats">${_runeStatRows(it, { canReroll: false })}</div>`;
  } else {
    const rows = _itemStatRows(it, _enhBonus(it));
    // Гнёзда — только посмотреть: щелчок по чужому гнезду ничего не вынимает.
    const socks = _runeSocketsHtml(it).replace(/\sonclick="[^"]*"/g, '').replace(/cursor:pointer;?/g, '');
    body = `<div class="imod-stats">${rows.join('<br>') || '—'}${socks}</div>`;
  }
  const sub = `<span style="color:${rc}">${_RARITY_NAMES[it.rarity] || it.rarity || ''}</span> · ${_SLOT_NAMES[it.slot] || it.slot || ''}${it.qty > 1 ? ` · ×${it.qty}` : ''}`;
  const ov = document.createElement('div');
  ov.id = 'inv-item-modal-ov';
  ov.className = 'imod-overlay';
  ov.onclick = closeInvItemModal;
  ov.innerHTML = `<div class="imod-box" onclick="event.stopPropagation()" style="max-width:340px">
    <div class="imod-hdr">
      <span class="imod-big-icon">${_itemIcon(it, 52)}</span>
      <div class="imod-title-block">
        <div class="imod-name" style="color:${rc}">${_escHtml(it.name || '?')}${enh ? ` <span style="color:#e69419">+${enh}</span>` : ''}${_starBadge(it)}</div>
        <div class="imod-sub">${sub}</div>
      </div>
      <button class="npc-close" onclick="closeInvItemModal()" style="touch-action:manipulation">✕</button>
    </div>
    ${body}
  </div>`;
  document.getElementById('app').appendChild(ov);
}

function updateProfileUI() {
  if (!player) return;
  const p = player, d = p.charDef;
  const th = getTheme(dungeonLvl);
  const pct = Math.floor(p.xp / p.xpNext * 100);
  const fmt1 = v => (v * 100).toFixed(1) + '%';
  document.getElementById('profile-body').innerHTML = `
    <div class="prof-hero">
      <div class="prof-emoji">${iconHTML(d.icon, 40, d.color)}</div>
      <div>
        <div class="prof-cls" style="color:${d.color}">${d.name}</div>
        <div class="prof-lvl">${tVars('charLevelFmt', { lvl: p.lvl })} · ${th.name}</div>
      </div>
    </div>
    <div class="xp-lbl">${tVars('xpFmt', { xp: Math.floor(p.xp), xpNext: p.xpNext })}</div>
    <div class="xp-bg"><div class="xp-fill" style="width:${pct}%"></div></div>
    <div class="stat-grid">
      <div class="stat-card"><div class="stat-ic">${iconHTML('heart',14,'#da4658')}</div><div class="stat-vl">${Math.ceil(p.hp)}</div><div class="stat-nm">HP</div></div>
      <div class="stat-card"><div class="stat-ic">${iconHTML('sword',14,'#da952e')}</div><div class="stat-vl">${p.atk}</div><div class="stat-nm">${t('clanPerkAtk')}</div></div>
      <div class="stat-card"><div class="stat-ic">${iconHTML('shield',14,'#d1aa65')}</div><div class="stat-vl">${p.def}</div><div class="stat-nm">${t('statDef')}</div></div>
      <div class="stat-card"><div class="stat-ic">${iconHTML('lightning',14,'#e3941d')}</div><div class="stat-vl">${p.atkSpeed.toFixed(2)}</div><div class="stat-nm">${t('statAtkSpeedAbbrev')}</div></div>
      <div class="stat-card"><div class="stat-ic">${iconHTML('star',14,'#da4658')}</div><div class="stat-vl">${fmt1(p.critChance)}</div><div class="stat-nm">${t('statCritChance')}</div></div>
      <div class="stat-card"><div class="stat-ic">${iconHTML('flame',14,'#da952e')}</div><div class="stat-vl">${p.critPower.toFixed(2)}x</div><div class="stat-nm">${t('statCritPower')}</div></div>
      <div class="stat-card"><div class="stat-ic">${iconHTML('hpPlus',14,'#79b644')}</div><div class="stat-vl">${p.hpRegen.toFixed(2)}</div><div class="stat-nm">${t('statHpRegen')}</div></div>
    </div>`;
  updateUpgradeUI();
}

function updateUpgradeUI() {
  if (!player) return;
  const el = document.getElementById('upgrade-grid');
  if (!el) return;
  const goldLbl = document.getElementById('upg-gold-lbl');
  if (goldLbl) goldLbl.innerHTML = iconHTML('coin', 14, '#e3941d') + ' ' + player.gold;
  const availSP = getAvailableSkillPoints();
  const spLbl = document.getElementById('upg-sp-lbl');
  if (spLbl) spLbl.textContent = tVars('skillPointsFmt', { n: availSP });
  const u = player.upgrades || {};
  el.innerHTML = Object.entries(UPGRADE_DEF).map(([key, cfg]) => {
    const lvl  = u[key] || 0;
    // The price the server will actually charge — upgradeCost() is in
    // shared/definitions.js, so it is in this bundle's scope, and the
    // deduction bills from that same function (spendUpgrade, down through
    // server/db/repos/players.js). This line used to re-type the formula
    // as `300 * (lvl + 1)`. That is the same number only for as long as
    // nobody edits the shared one: the moment pricing moves, the button
    // keeps printing the old cost AND keeps enabling itself against it,
    // so the click leaves the device and comes back rejected — which
    // reads as "the upgrade button is broken", not as a stale copy of a
    // formula, and sends you looking in the wrong file.
    const cost = upgradeCost(lvl);
    // Потолок улучшения (UPGRADE_MAX, shared/definitions.js) — тот же, что
    // проверяет сервер.
    const max = (typeof UPGRADE_MAX !== 'undefined' && UPGRADE_MAX[key]) || 0;
    const atMax = max > 0 && lvl >= max;
    const can  = !atMax && player.gold >= cost && availSP >= 1;
    return `<div class="upg-row">
      <div class="upg-info">
        <span class="upg-label">${iconHTML(cfg.icon, 14, '#b2a58e')} ${cfg.label}</span>
        <span class="upg-meta">${t('levelAbbrev')}${max ? `${Math.min(lvl, max)} / ${max}` : lvl} · ${cfg.desc}</span>
      </div>
      ${atMax
        ? `<button class="upg-btn disabled" style="color:#ffcf56;font-weight:800">MAX</button>`
        : `<button class="upg-btn${can ? '' : ' disabled'}" onclick="upgradeStats('${key}')">
        ${iconHTML('coin',12,'#e3941d')}${cost} + 1 ${t('spAbbrev')}
      </button>`}
    </div>`;
  }).join('');

  const rw = document.getElementById('upg-reset-wrap');
  if (rw) {
    const spent = Object.values(u).reduce((s, v) => s + (v || 0), 0);
    const bal = window._nexumBalance || 0;
    const can = spent > 0 && bal >= UPGRADE_RESET_COST;
    rw.innerHTML = `
      <button class="upg-reset-btn${can ? '' : ' disabled'}" onclick="openUpgradeResetModal()">
        ${t('upgResetBtn')} · ${_nexumIconHtml(13)} ${UPGRADE_RESET_COST}
      </button>
      <div class="upg-reset-hint">${spent > 0
        ? tVars('upgResetHint', { n: spent })
        : t('upgResetNothing')}</div>`;
  }
}

// ─────────────────────────────────────────────────────────
//  ВСЕ БОНУСЫ — Улучшения → второй суб-таб. Один общий процент per stat
//  (опыт/золото/доп. шанс дропа/шанс Liberty), по клику разворачивается в
//  разбивку по источникам (VIP/клан/билет/снаряжение+руны).
// ─────────────────────────────────────────────────────────
let _charStatsTab = 'stats';
function switchCharStatsTab(which) {
  _charStatsTab = which;
  const statsBtn  = document.getElementById('chartab-stats');
  const bonusBtn  = document.getElementById('chartab-bonuses');
  const statsPane = document.getElementById('char-stats-pane');
  const bonusPane = document.getElementById('all-bonuses-pane');
  if (statsBtn)  statsBtn.classList.toggle('active', which === 'stats');
  if (bonusBtn)  bonusBtn.classList.toggle('active', which === 'bonuses');
  if (statsPane) statsPane.style.display = which === 'stats' ? '' : 'none';
  if (bonusPane) bonusPane.style.display = which === 'bonuses' ? '' : 'none';
  if (which === 'bonuses') updateAllBonusesUI();
}

// Снаряжение + руны, той же арифметикой, что и сервер (stats.compute(),
// server/db/repos/stats.js): проценты предметов складываются как доли
// (0.2 = 20%), руны отдают уже готовые проценты (runeBonusTotals) и делятся
// на 100 один раз при сложении — тем же порядком, той же таблицей
// (shared/definitions.js), просто на клиенте, потому что эти три числа
// нужны только здесь, для показа, и на сервер никогда не едут обратно.
function _gearBonusTotals() {
  let xpPct = 0, dropPct = 0;
  const eq = (player && player.equipment) || {};
  const runes = [];
  Object.values(eq).forEach(it => {
    if (!it) return;
    if (it.xpPct)   xpPct   += it.xpPct;
    if (it.dropPct) dropPct += it.dropPct;
    if (it.runes && it.runes.length) runes.push(...it.runes);
  });
  const runeTot = typeof runeBonusTotals === 'function' ? runeBonusTotals(runes) : {};
  xpPct   += (runeTot.xpPct    || 0) / 100;
  dropPct += (runeTot.dropPct  || 0) / 100;
  const nexumPct = (runeTot.nexumPct || 0) / 100;
  return {
    xpPct:    Math.round(xpPct    * 100),
    dropPct:  Math.round(dropPct  * 100),
    nexumPct: Math.round(nexumPct * 100),
  };
}

// Which row is expanded — one at a time, module-level so a re-render (a gear
// change, a fresh VIP purchase) doesn't collapse it back closed.
let _bonusRowOpen = null;
function _toggleBonusRow(key) {
  _bonusRowOpen = _bonusRowOpen === key ? null : key;
  updateAllBonusesUI();
}

function updateAllBonusesUI() {
  const el = document.getElementById('all-bonuses-body');
  if (!el || !player) return;

  const vipLevel  = (window._vipData && window._vipData.level) || 0;
  const vipB      = (typeof VIP_BONUSES !== 'undefined' && (VIP_BONUSES[vipLevel] || VIP_BONUSES[0])) || {};
  const clanLevel = (typeof clanData !== 'undefined' && clanData) ? clanData.level : 0;
  const clanB     = typeof clanBonusOf === 'function' ? clanBonusOf(clanLevel) : { xp: 0, gold: 0 };
  const ticketOn  = typeof _seasonTicketActive !== 'undefined' && _seasonTicketActive;
  const gear      = _gearBonusTotals();

  // Exactly the sources each total is actually built from server-side
  // (handlers2/world.js's kill-reward path) — a source that cannot affect a
  // given stat (clan has no drop bonus, VIP has no Liberty bonus) is left
  // out of that row rather than padded in at a permanent 0%.
  const rows = [
    { key: 'xp', icon: 'star', label: t('allBonusXpLbl'), sources: [
      { label: t('allBonusFromVip'),   value: vipB.xp || 0 },
      { label: t('allBonusFromClan'),  value: clanB.xp || 0 },
      { label: t('allBonusFromTicket'), value: ticketOn ? (typeof SEASON_TICKET_XP_PCT !== 'undefined' ? SEASON_TICKET_XP_PCT : 0) : 0 },
      { label: t('allBonusFromGear'),  value: gear.xpPct },
    ] },
    { key: 'gold', icon: 'coin', label: t('allBonusGoldLbl'), sources: [
      { label: t('allBonusFromVip'),  value: vipB.gold || 0 },
      { label: t('allBonusFromClan'), value: clanB.gold || 0 },
    ] },
    { key: 'drop', icon: 'inventory', label: t('allBonusDropLbl'), sources: [
      { label: t('allBonusFromVip'),   value: vipB.drop || 0 },
      { label: t('allBonusFromTicket'), value: ticketOn ? (typeof SEASON_TICKET_DROP_PCT !== 'undefined' ? SEASON_TICKET_DROP_PCT : 0) : 0 },
      { label: t('allBonusFromGear'),  value: gear.dropPct },
    ] },
    // Liberty — the one row that is a RELATIVE multiplier in the farm zones
    // only (ticketLibertyMult/runeNexumMult, handlers2/world.js), not an
    // additive share of a kill's reward the way the three above are. Shown
    // the same way regardless, since it is still "this many % more chance,
    // from these sources" to the player — allBonusNexumHint spells out the
    // "farm zones only, multiplies rather than adds" difference underneath.
    { key: 'nexum', label: t('allBonusNexumLbl'), hint: t('allBonusNexumHint'), sources: [
      { label: t('allBonusFromTicket'), value: ticketOn ? (typeof SEASON_TICKET_LIBERTY_PCT !== 'undefined' ? SEASON_TICKET_LIBERTY_PCT : 0) : 0 },
      { label: t('allBonusFromGear'),   value: gear.nexumPct },
    ] },
  ];

  el.innerHTML = rows.map(r => {
    const total = r.sources.reduce((s, x) => s + (x.value || 0), 0);
    const open = _bonusRowOpen === r.key;
    const icon = r.key === 'nexum' ? _nexumIconHtml(14) : iconHTML(r.icon, 14, '#b2a58e');
    const sourceRows = r.sources.map(s => `
      <div style="display:flex;justify-content:space-between;padding:4px 0 4px 26px;font-size:12px;color:#a3957c">
        <span>${s.label}</span>
        <span style="font-weight:700;color:${s.value > 0 ? '#98e456' : '#6b6255'}">+${s.value}%</span>
      </div>`).join('');
    return `<div class="upg-row" style="flex-direction:column;align-items:stretch;cursor:pointer" onclick="_toggleBonusRow('${r.key}')">
      <div style="display:flex;justify-content:space-between;align-items:center;width:100%">
        <span class="upg-label">${icon} ${r.label}</span>
        <span style="font-weight:700;color:#90d653">+${total}% ${open ? '▲' : '▼'}</span>
      </div>
      ${open ? sourceRows : ''}
      ${open && r.hint ? `<div style="padding:2px 0 4px 26px;font-size:11px;color:#72685a">${r.hint}</div>` : ''}
    </div>`;
  }).join('');
}

// ─────────────────────────────────────────────────────────
//  UPGRADE RESET  (Улучшения → Сбросить, стоит Liberty)
// ─────────────────────────────────────────────────────────
function openUpgradeResetModal() {
  if (!player) return;
  const spent = Object.values(player.upgrades || {}).reduce((s, v) => s + (v || 0), 0);
  if (spent <= 0) return;
  const bal = window._nexumBalance || 0;
  if (bal < UPGRADE_RESET_COST) {
    dmgNum(player.x, player.y - 30, tVars('upgResetNeedFmt', { n: UPGRADE_RESET_COST }), '#f88');
    return;
  }
  const ov = document.createElement('div');
  ov.id = 'upg-reset-ov';
  ov.onclick = () => ov.remove();
  ov.style.cssText = 'position:fixed;inset:0;z-index:240;background:rgba(0,0,0,.75);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:20px;';
  ov.innerHTML = `<div onclick="event.stopPropagation()" style="width:100%;max-width:340px;background:#16120a;border-radius:16px;border:1px solid rgba(209,204,197,.12);padding:20px 18px;">
    <div style="font-size:16px;font-weight:800;color:#e5aa52;margin-bottom:10px">${t('upgResetTitle')}</div>
    <div style="font-size:13px;color:#a2988a;line-height:1.5;margin-bottom:16px">
      ${tVars('upgResetConfirm', { n: spent, cost: UPGRADE_RESET_COST })}
    </div>
    <div style="display:flex;gap:10px">
      <button onclick="document.getElementById('upg-reset-ov').remove()" style="
        flex:1;padding:11px;border:none;border-radius:10px;background:rgba(209,204,197,.07);
        color:#968a7a;font-size:14px;font-weight:600;cursor:pointer">${t('cancelBtn')}</button>
      <button onclick="_confirmUpgradeReset()" style="
        flex:1;padding:11px;border:none;border-radius:10px;
        background:linear-gradient(135deg,#4a3410,#6b4a17);color:#e5aa52;
        font-size:14px;font-weight:700;cursor:pointer">${t('upgResetGo')}</button>
    </div>
  </div>`;
  document.getElementById('app').appendChild(ov);
}

// ─────────────────────────────────────────────────────────
//  СМЕНА КЛАССА  (Профиль → Сменить класс, стоит Liberty)
// ─────────────────────────────────────────────────────────
// Два шага, не один: сперва браузер классов — статы и навыки каждого, как на
// экране выбора персонажа, с кнопкой «Выбрать класс» под каждым — потом,
// только для выбранного, стоимость и явное подтверждение (Да/Нет). Раньше
// нажатие на имя класса СРАЗУ отправляло смену — единственным способом узнать
// навыки нового класса было уже сменить его. Теперь смотреть и подтверждать —
// два разных действия.
function openClassChangeModal() {
  if (!player) return;
  const ov = document.createElement('div');
  ov.id = 'class-change-ov';
  ov.onclick = (e) => { if (e.target === ov) ov.remove(); };
  ov.style.cssText = 'position:fixed;inset:0;z-index:240;background:rgba(0,0,0,.75);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:20px;';
  // ov-scroll (css/style.css): the global `* { touch-action:none }` rule
  // kills finger-scroll everywhere so a joystick drag never scrolls the page
  // instead — every overlay that needs to scroll has to opt back in by name,
  // and this one is exactly the kind the rule's own comment warns about
  // (looks fully working, "Забрать"/"Выбрать класс" clicks land, just never
  // moves under a finger).
  ov.innerHTML = `<div id="cc-body" class="ov-scroll" onclick="event.stopPropagation()" style="width:100%;max-width:380px;max-height:86vh;overflow-y:auto;background:#16120a;border-radius:16px;border:1px solid rgba(209,204,197,.12);padding:20px 18px;"></div>`;
  document.getElementById('app').appendChild(ov);
  _ccRenderPicker();
}

// Шаг 1: карточка на класс — статы (те же _CS_STAT_MAX/_csBadgeText, что и
// экран выбора персонажа, js/charselect.js — одна шкала, одна подпись бейджа
// на оба экрана) и его полный список навыков (SKILL_DEF, js/definitions.js).
function _ccRenderPicker() {
  const body = document.getElementById('cc-body');
  if (!body || !player) return;
  const cur = player.type;
  // Все классы, кроме текущего — Рунный боец и Ассасин тоже.
  const classes = Object.keys(CHAR_DEF).filter(c => c !== cur);
  body.innerHTML = `
    <div style="font-size:16px;font-weight:800;color:#e5aa52;margin-bottom:14px">Смена класса</div>
    ${classes.map(c => _ccClassCard(c)).join('')}
    <button onclick="document.getElementById('class-change-ov').remove()" style="
      width:100%;padding:11px;border:none;border-radius:10px;background:rgba(209,204,197,.07);
      color:#968a7a;font-size:14px;font-weight:600;cursor:pointer;margin-top:4px">${t('cancelBtn')}</button>`;
}

function _ccStatRow(label, val, max, color) {
  const pct = Math.round(Math.min(1, val / max) * 100);
  const shown = (typeof val === 'number' && val % 1 !== 0) ? val.toFixed(2) : val;
  return `<div class="cs-sbar"><span class="cs-sbl">${label}</span>
    <div class="cs-sbtrack"><div class="cs-sbfill" style="width:${pct}%;background:${color}"></div></div>
    <span class="cs-sbv">${shown}</span></div>`;
}

function _ccClassCard(type) {
  const d = CHAR_DEF[type];
  const skills = (typeof SKILL_DEF !== 'undefined' && SKILL_DEF[type]) || [];
  const skillsHtml = skills.map(sk => `
    <div class="cs-skill">
      ${sk.img
        ? `<img src="${sk.img}" width="28" height="28" style="image-rendering:pixelated;border-radius:6px;flex-shrink:0">`
        : `<div class="cs-skill-key">${sk.key}</div>`}
      <div class="cs-skill-body">
        <div class="cs-skill-name">${sk.name}</div>
        <div class="cs-skill-desc">${sk.desc}</div>
        <div class="cs-skill-cd">${t('csCooldown')}: ${sk.cd} ${t('csCooldownSec')}</div>
      </div>
    </div>`).join('');
  return `
    <div style="border:1px solid rgba(209,204,197,.14);border-radius:12px;padding:12px;margin-bottom:12px;background:rgba(209,204,197,.03)">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
        <div style="font-size:15px;font-weight:700;color:${d.color}">${d.name}</div>
        <div style="font-size:12px;color:#a2988a">${_csBadgeText(type)}</div>
      </div>
      <div style="margin-bottom:4px">
        ${_ccStatRow('HP',   d.baseHP,  _CS_STAT_MAX.hp,  d.color)}
        ${_ccStatRow('ATK',  d.baseAtk, _CS_STAT_MAX.atk, d.color)}
        ${_ccStatRow('DEF',  d.baseDef, _CS_STAT_MAX.def, d.color)}
        ${_ccStatRow('СПД',  d.speed,   _CS_STAT_MAX.spd, d.color)}
        ${_ccStatRow('АТ/С', d.atkSpeed,_CS_STAT_MAX.as,  d.color)}
      </div>
      <div class="cs-skills-list" style="margin:8px 0 10px">${skillsHtml}</div>
      <button onclick="_ccRenderConfirm('${type}')" style="
        width:100%;padding:10px;border-radius:9px;border:1px solid rgba(229,170,82,.4);
        background:rgba(229,170,82,.14);color:#e5aa52;font-size:13px;font-weight:700;cursor:pointer">
        ${t('ccPickClass')}</button>
    </div>`;
}

// Шаг 2: цена и явное «да/нет» — то, что раньше показывалось СРАЗУ надо всеми
// именами классов разом, теперь только под тем одним, что выбрали на шаге 1.
// «Нет» возвращает к браузеру (шаг 1), а не закрывает окно целиком — человек
// смотрел навыки, чтобы выбрать, не чтобы начинать заново.
function _ccRenderConfirm(type) {
  const body = document.getElementById('cc-body');
  if (!body || !player) return;
  const d = CHAR_DEF[type];
  const costLib = (typeof CLASS_CHANGE_FIRST_NEXUM !== 'undefined') ? CLASS_CHANGE_FIRST_NEXUM : 2000;
  const costGram = (typeof CLASS_CHANGE_GRAM !== 'undefined') ? CLASS_CHANGE_GRAM : 3;
  const bal = window._nexumBalance || 0;
  const gbal = window._gramBalance || 0;
  // Первая смена или нет. Число приходит от сервера (он считает его по журналу
  // движения денег), клиент только показывает то, что действительно можно.
  const isFirst = Number(player.classChanges || 0) === 0;
  // Смена требует, чтобы всё было снято. Считаем здесь, чтобы сказать это ДО
  // нажатия, а не отказом после.
  const wornNow = Object.values(player.equipment || {}).filter(Boolean).length;
  _classPay = 'nexum';

  body.innerHTML = `
    <div style="font-size:16px;font-weight:800;color:#e5aa52;margin-bottom:10px">Смена класса</div>
    <div style="font-size:13px;color:#a2988a;line-height:1.5;margin-bottom:14px">
      Новый класс — <b style="color:${d.color}">${d.name}</b>.<br>
      <b style="color:#e0a24a">Снимите всю экипировку</b> — иначе смена не пройдёт.<br>
      Навыки и улучшения переносятся полностью.<br>
      Уровень, опыт, вещи, валюта и клан остаются.<br>
      ${isFirst
        ? `Первая смена — <b style="color:#e5aa52">${costLib}</b> Liberty (у вас ${bal})
           или <b style="color:#4fd67a">${costGram}</b> GRAM.`
        : `Стоит <b style="color:#4fd67a">${costGram}</b> GRAM (у вас ${gbal.toFixed(2)}).
           Бесплатная за Liberty была только первой.`}
    </div>
    ${wornNow > 0
      ? `<div style="font-size:12px;color:#eb4e61;margin-bottom:12px">Надето вещей: ${wornNow}. Снимите всё и вернитесь.</div>
         <button onclick="_ccRenderPicker()" style="
           width:100%;padding:11px;border:none;border-radius:10px;background:rgba(209,204,197,.07);
           color:#968a7a;font-size:14px;font-weight:600;cursor:pointer">${t('cancelBtn')}</button>`
      : `${isFirst ? `<div style="display:flex;gap:8px;margin-bottom:10px">
          <button onclick="_setClassPay('nexum')" id="cc-pay-nexum" style="
            flex:1;padding:9px;border-radius:9px;border:1px solid rgba(229,170,82,.5);
            background:rgba(229,170,82,.12);color:#e5aa52;font-size:13px;font-weight:700;cursor:pointer">
            ${costLib} Liberty</button>
          <button onclick="_setClassPay('gram')" id="cc-pay-gram" style="
            flex:1;padding:9px;border-radius:9px;border:1px solid rgba(79,214,122,.35);
            background:rgba(209,204,197,.05);color:#4fd67a;font-size:13px;font-weight:700;cursor:pointer">
            ${costGram} GRAM</button>
         </div>
         <div style="font-size:11px;color:#7d7466;margin-bottom:10px">Выберите, чем платить</div>` : ''}
        <div style="font-size:13px;color:#d9cfbe;font-weight:700;margin-bottom:10px;text-align:center">${t('ccConfirmQ')}</div>
        <div style="display:flex;gap:8px">
          <button onclick="_ccRenderPicker()" style="
            flex:1;padding:11px;border:none;border-radius:10px;background:rgba(209,204,197,.07);
            color:#968a7a;font-size:14px;font-weight:700;cursor:pointer">${t('ccNo')}</button>
          <button onclick="_confirmClassChange('${type}')" style="
            flex:1;padding:11px;border:none;border-radius:10px;background:rgba(79,214,122,.16);
            border:1px solid rgba(79,214,122,.4);color:#4fd67a;font-size:14px;font-weight:700;cursor:pointer">${t('ccYes')}</button>
        </div>`}`;
}

// Чем платить. Первая смена может пройти за Liberty; на всех следующих сервер
// возьмёт GRAM независимо от выбора — и скажет об этом, если GRAM не хватает.
let _classPay = 'nexum';
function _setClassPay(kind) {
  _classPay = kind;
  const a = document.getElementById('cc-pay-nexum');
  const b = document.getElementById('cc-pay-gram');
  if (a) a.style.background = kind === 'nexum' ? 'rgba(229,170,82,.12)' : 'rgba(209,204,197,.05)';
  if (b) b.style.background = kind === 'gram' ? 'rgba(79,214,122,.12)' : 'rgba(209,204,197,.05)';
}

function _confirmClassChange(type) {
  // На второй и дальше платить можно только GRAM — выбора нет, и клиент его
  // не предлагает. Отправляем то же, что решит сервер, чтобы отказ не пришёл
  // из-за расхождения.
  if (Number((player && player.classChanges) || 0) > 0) _classPay = 'gram';
  const ov = document.getElementById('class-change-ov');
  if (ov) ov.remove();
  if (typeof netChangeClass === 'function') netChangeClass(type, _classPay);
}

function onClassChanged(from, to) {
  // ── игра перезагружается ────────────────────────────────────────────────
  // Смена класса меняет слишком многое, чтобы дособирать это по частям:
  // спрайты персонажа, набор умений, панель профессии, то, что можно надеть.
  // Показ экрана выбора персонажа здесь когда-то заменял перезагрузку, но
  // владелец захотел его убрать: после смены класса игрок должен остаться в
  // игре, а не увидеть карусель (та же карусель, что и у нового аккаунта, —
  // и с ней «Опробовать персонажа», не предназначенную для того, кто уже
  // играет).
  //
  // Перезагрузка честнее любой досборки: клиент возвращается с полным
  // состоянием от сервера. Секунда задержки — чтобы человек успел прочитать,
  // что смена прошла.
  const name = (CHAR_DEF[to] && CHAR_DEF[to].name) || to;
  if (player) dmgNum(player.x, player.y - 30, 'Класс: ' + name, '#98e456');
  if (typeof _marketToast === 'function') {
    _marketToast('Класс изменён: ' + name + ' — перезагружаю', 'ok');
  }
  setTimeout(() => { location.reload(); }, 1200);
}

function _confirmUpgradeReset() {
  const ov = document.getElementById('upg-reset-ov');
  if (ov) ov.remove();
  if (typeof netResetUpgrades === 'function') netResetUpgrades();
}

function onUpgradesReset(pointsReturned) {
  if (typeof updateUpgradeUI === 'function') updateUpgradeUI();
  if (typeof updateProfileUI === 'function') updateProfileUI();
  if (typeof updateInvUI === 'function') updateInvUI();
  if (player) dmgNum(player.x, player.y - 30, tVars('upgResetDone', { n: pointsReturned }), '#98e456');
}

function onUpgradesResetError(msg) {
  if (player) dmgNum(player.x, player.y - 30, msg || t('genericErrorLbl'), '#f88');
}

// ── определение предмета по id, из ЛЮБОГО каталога ────────────────────────
// Каталогов три и они не пересекаются: ITEM_DEF — снаряжение и зелья,
// CRAFT_MATS — материалы, книги и камни заточки, BOX_DEF — сундуки. Искать в
// одном ITEM_DEF значит молча не найти половину: список награды «Письма»
// на первом заходе показал шесть зелий и ни одной заточки и ни одного
// сундука — ровно потому, что они лежат в двух других.
function _anyItemDef(id) {
  return (typeof ITEM_DEF !== 'undefined' && ITEM_DEF.find(d => d.id === id))
      || (typeof CRAFT_MATS !== 'undefined' && CRAFT_MATS.find(d => d.id === id))
      || (typeof BOX_DEF !== 'undefined' && BOX_DEF.find(d => d.id === id))
      || null;
}

// ─────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────
//  EMPOWER  (Персонаж → Усиление)
//  EMPOWER_LEVEL/EMPOWER_BONUS_SP/EMPOWER_COST/EMPOWER_TIERS live in
//  shared/definitions.js — the server's own empower handler
//  (server/handlers2/progression.js) reads the SAME functions, so the
//  requirement, the price and the cap shown here can never drift from what
//  actually gets charged and granted.
// ─────────────────────────────────────────────────────────
function _empowerCostDef(id) { return _anyItemDef(id); }
// dungeonLvl === 1 is the hub — server/game/floors.js's FLOOR_IDS.hub, which
// the client never imports (it's server-only), so this mirrors that literal
// the same way _resumeSameFloor (js/network.js) already compares dungeonLvl
// against a raw floor id. The server's own empower handler enforces the real
// gate (currentFloor !== FLOOR_IDS.hub); this is only what disables the
// button so a player isn't sent to the confirm dialog just to have the
// server refuse it a moment later.
function _inHub() { return dungeonLvl === 1; }
function _empowerReady() {
  if (!player) return false;
  if (!_inHub()) return false;
  if ((player.lvl || 1) < EMPOWER_LEVEL) return false;
  // Потолок: тридцатое усиление — последнее, за ним у лестницы цен ничего
  // нет. Сервер откажет и так, но кнопка не должна вести в диалог, который
  // заведомо кончится отказом.
  if ((player.empowers || 0) >= EMPOWER_MAX) return false;
  return Object.entries(empowerCostFor(player.empowers || 0)).every(([id, need]) => countMaterial(id) >= need);
}

// One reward row — icon + label — shared by every shop/reward panel below
// (empower cost, VIP tiers, GRAM packs, season packs). It was copy-pasted as a
// local `ri()` inside five of them, which is how the same markup ended up
// maintained in five places at once.
function ri(img, label, cls) {
  return `<div class="vip-ri${cls ? ' vip-ri-' + cls : ''}"><img class="vip-ri-img" src="${img}"><span class="vip-ri-label">${label}</span></div>`;
}

function updateEmpowerUI() {
  if (!player) return;
  const el = document.getElementById('empower-body');
  if (!el) return;
  const lvlOk = (player.lvl || 1) >= EMPOWER_LEVEL;
  const done = player.empowers || 0;
  const nextN = done + 1;
  const capped = done >= EMPOWER_MAX;
  // Множитель берётся из той же функции, что и цена, а не пересчитывается
  // здесь по «каждое пятое ×2»: это правило больше не действует, цена растёт
  // по диапазонам и держится до конца каждого.
  const mult = capped ? 0 : empowerMultFor(nextN);
  const rows = Object.entries(empowerCostFor(done)).map(([id, need]) => {
    const def = _empowerCostDef(id);
    const have = countMaterial(id);
    const ok = have >= need;
    const label = `<span style="color:${ok ? '#98e456' : '#f88'}">${have}/${need}</span>`;
    return ri(def ? def.img : '', label, '');
  }).join('');
  const ready = _empowerReady();
  const multHint = (!capped && mult > 1)
    ? `<div style="padding:0 12px 10px;font-size:12.5px;font-weight:700;color:#eb4e61">${tVars('empowerMultFmt', { n: nextN, mult })}</div>`
    : '';
  const capHint = capped
    ? `<div style="padding:0 12px 10px;font-size:12.5px;font-weight:700;color:#eb4e61">${tVars('empowerCapFmt', { max: EMPOWER_MAX })}</div>`
    : '';
  const hubHint = _inHub() ? '' :
    `<div style="padding:0 12px 10px;font-size:12.5px;font-weight:700;color:#f88">${t('empowerNeedHubLbl')}</div>`;

  el.innerHTML = `
    <div class="sec-title">${t('empowerTabLbl')}</div>
    <div style="padding:0 12px 10px;font-size:12.5px;color:#a2988a;line-height:1.55">${t('empowerDesc')}</div>
    <div style="padding:0 12px 12px;font-size:13px;font-weight:700;color:${lvlOk ? '#98e456' : '#f88'}">
      ${tVars('empowerLevelReqFmt', { lvl: EMPOWER_LEVEL, cur: player.lvl || 1 })}
    </div>
    ${hubHint}
    ${capHint}
    ${multHint}
    <div class="vip-items-row" style="padding:0 12px">${rows}</div>
    <div style="padding:16px 12px 20px">
      <button class="upg-reset-btn${ready ? '' : ' disabled'}" onclick="${ready ? 'openEmpowerConfirm()' : ''}">
        ${t('empowerBtn')}
      </button>
      <div class="upg-reset-hint">${tVars('empowerCountFmt', { n: done, max: EMPOWER_MAX })}</div>
    </div>`;
}

function openEmpowerConfirm() {
  if (!_empowerReady()) return;
  const existing = document.getElementById('empower-confirm-ov');
  if (existing) existing.remove();
  const ov = document.createElement('div');
  ov.id = 'empower-confirm-ov';
  ov.onclick = () => ov.remove();
  ov.style.cssText = 'position:fixed;inset:0;z-index:240;background:rgba(0,0,0,.75);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:20px;';
  ov.innerHTML = `<div onclick="event.stopPropagation()" style="width:100%;max-width:340px;background:#16120a;border-radius:16px;border:1px solid rgba(209,204,197,.12);padding:20px 18px;">
    <div style="font-size:16px;font-weight:800;color:#e5aa52;margin-bottom:10px">${t('empowerConfirmTitle')}</div>
    <div style="font-size:13px;color:#a2988a;line-height:1.5;margin-bottom:16px">${t('empowerConfirmBody')}</div>
    <div style="display:flex;gap:10px">
      <button onclick="document.getElementById('empower-confirm-ov').remove()" style="
        flex:1;padding:11px;border:none;border-radius:10px;background:rgba(209,204,197,.07);
        color:#968a7a;font-size:14px;font-weight:600;cursor:pointer">${t('cancelBtn')}</button>
      <button onclick="_confirmEmpower()" style="
        flex:1;padding:11px;border:none;border-radius:10px;
        background:linear-gradient(135deg,#4a3410,#6b4a17);color:#e5aa52;
        font-size:14px;font-weight:700;cursor:pointer">${t('empowerGo')}</button>
    </div>
  </div>`;
  document.getElementById('app').appendChild(ov);
}

function _confirmEmpower() {
  const ov = document.getElementById('empower-confirm-ov');
  if (ov) ov.remove();
  if (typeof netEmpower === 'function') netEmpower();
}

function onEmpowerDone() {
  if (typeof updateEmpowerUI === 'function') updateEmpowerUI();
  if (typeof updateUpgradeUI === 'function') updateUpgradeUI();
  if (typeof updateProfileUI === 'function') updateProfileUI();
  if (typeof updateInvUI === 'function') updateInvUI();
  if (player) dmgNum(player.x, player.y - 30, t('empowerDoneToast'), '#98e456');
}

function onEmpowerError(msg) {
  if (player) dmgNum(player.x, player.y - 30, msg || t('genericErrorLbl'), '#f88');
}

// ─────────────────────────────────────────────────────────
//  SKILL UPGRADE UI
// ─────────────────────────────────────────────────────────
function _skillBonusDesc(type, level, mobilityMult) {
  if (level <= 0) return null;
  switch (type) {
    case 'damage':   return `+${level}% ${t('bonusToDamage')}`;
    // +2% атаки за уровень, пока баф действует (skillBuffAtkOf). Время
    // действия от уровня не растёт — см. skillTimeLevel.
    case 'buff':     return `+${Math.round(level * (typeof SKILL_BUFF_ATK_PCT_PER_LVL === 'number' ? SKILL_BUFF_ATK_PCT_PER_LVL : 0.02) * 100)}% ${t('bonusToBuffAtk')}`;
    case 'heal':     return `+${level}% ${t('bonusToHeal')}`;
    // 10px/level is the shared 'mobility' rate (SKILL_BONUS_TYPE above) — true
    // for assassin W's AOE radius, but mage R's dash distance was doubled
    // (js/player.js useSkill, sk.key==='R') without touching _skillMobRange
    // itself, so its own per-level gain is actually double the shared rate.
    case 'mobility': return `+${level * 10 * (mobilityMult || 1)}${t('bonusToRange')}`;
    default:         return null;
  }
}

function _skillBonusTypeLabel(type) {
  switch (type) {
    case 'damage':   return t('bonusTypeDamage');
    case 'buff':     return t('bonusTypeBuff');
    case 'heal':     return t('bonusTypeHeal');
    case 'mobility': return t('bonusTypeMobility');
    default:         return '';
  }
}

// Costs and book ids now live in shared/definitions.js — the server charges
// and rolls them itself, so both sides have to read one copy.
function _skillBookId(cls, key) { return skillBookId(cls, key); }
function _skillBookDef(cls, key) {
  return CRAFT_MATS.find(m => m.id === _skillBookId(cls, key));
}

// ── Advanced skills ("вторая профессия") ─────────────────────────────────
// Separate book pool/id space from the regular skill books above — see
// ADV_SKILL_DEF (js/definitions.js) and _ADV_SKILL_BOOK_SRC (shared/
// definitions.js). One-time unlock (ADV_SKILL_STUDY_COST), then a free
// toggle (toggleAdvSkill) between base/advanced for that slot — see
// _activeSkillDef/useSkill, js/player.js.
function _advSkillBookId(cls, key) { return advSkillBookId(cls, key); }
function _advSkillBookDef(cls, key) {
  return CRAFT_MATS.find(m => m.id === _advSkillBookId(cls, key));
}

// Drives the Профессия HUD button's glow (drawProfessionButton, below) —
// true once at least one Q/W/E/R slot is maxed and its book is in hand but
// not yet learned, same "something to claim" signal as other HUD badges.
function _professionHasReady() {
  if (!player) return false;
  const skills = SKILL_DEF[player.type];
  if (!skills) return false;
  const sl = player.skillLevels || {};
  const al = player.advSkillLearned || {};
  return skills.some(sk => (sl[sk.key] || 0) >= 10 && !al[sk.key] &&
    countMaterial(_advSkillBookId(player.type, sk.key)) >= ADV_SKILL_STUDY_COST);
}

function updateSkillsUI() {
  if (!player) return;
  const el = document.getElementById('skill-upgrade-panel');
  if (!el) return;
  const skills = SKILL_DEF[player.type];
  if (!skills) { el.innerHTML = `<div style="padding:16px;color:#645f57;text-align:center">${t('selectCharacterHint')}</div>`; return; }
  const bonusTypes = (SKILL_BONUS_TYPE || {})[player.type] || {};
  const sl = player.skillLevels || {};

  el.innerHTML = `
    <div class="skill-upg-header">
      <span>${iconHTML('book', 13, '#e3941d')} ${t('skillBooksHdr')}</span>
      <span class="skill-upg-hint">${tVars('studyUpgradeHintFmt', { a: SKILL_STUDY_COST, b: SKILL_UPGRADE_COST, c: Math.round(SKILL_UPGRADE_CHANCE * 100) })}</span>
    </div>
    <!-- Second way into the auto-cast picker. The first is holding the AUTO
         button on the HUD, which nobody finds without being told. -->
    <button onclick="openAutoSkillsPicker()" style="
      width:100%;margin-bottom:10px;padding:10px;border:1px solid rgba(143,214,82,0.25);border-radius:10px;
      background:rgba(143,214,82,0.08);color:#90d653;font-size:12.5px;font-weight:700;cursor:pointer;
    ">${t('autoModeAbbrev')} · ${t('autoSkillsOpenBtn')}
      <div style="font-size:10px;color:#72685a;font-weight:400;margin-top:3px">${t('autoSkillsHoldHint')}</div>
    </button>
    ${skills.map(sk => {
      const level = sl[sk.key] || 0;
      const locked = level <= 0;
      const maxed = level >= 10;
      const bonusType = bonusTypes[sk.key] || 'damage';
      const mobilityMult = (player.type === 'mage' && sk.key === 'R') ? 2 : 1;
      const bonusNow  = locked ? null : _skillBonusDesc(bonusType, level, mobilityMult);
      const bonusNext = (locked || maxed) ? null : _skillBonusDesc(bonusType, level + 1, mobilityMult);
      const bookId = _skillBookId(player.type, sk.key);
      const bookName = (_skillBookDef(player.type, sk.key) || {}).name || t('skillBookFallback');
      const bookCount = countMaterial(bookId);

      const dots = Array.from({ length: 10 }, (_, i) =>
        `<span class="sk-dot${i < level ? ' filled' : ''}"></span>`
      ).join('');

      // Book-framed icon — the skill's own icon/art nested inside the book
      // glyph, so each skill's book is visually identifiable at a glance.
      const skillGlyph = sk.img
        ? `<img src="${sk.img}" width="15" height="15" style="image-rendering:pixelated;border-radius:2px">`
        : iconHTML(sk.icon, 15, locked ? '#645f57' : '#e3941d');
      const iconEl = `<div style="position:relative;width:26px;height:26px;opacity:${locked ? 0.4 : 1}">
        ${iconHTML('book', 26, locked ? '#645f57' : '#c48a3a')}
        <div style="position:absolute;left:50%;top:46%;transform:translate(-50%,-50%)">${skillGlyph}</div>
      </div>`;

      let btnLabel, btnAction, btnDisabled;
      if (locked) {
        btnDisabled = bookCount < SKILL_STUDY_COST;
        btnLabel = iconHTML('book', 12, '#e3941d') + ` ${SKILL_STUDY_COST} · ${tVars('studyBtnFmt', { n: bookCount })}`;
        btnAction = `studySkill('${sk.key}')`;
      } else if (maxed) {
        btnDisabled = true;
        btnLabel = t('maxLbl');
        btnAction = '';
      } else {
        btnDisabled = bookCount < SKILL_UPGRADE_COST;
        btnLabel = iconHTML('book', 12, '#e3941d') + ` ${SKILL_UPGRADE_COST} · ${tVars('upgradeBtnFmt', { pct: Math.round(SKILL_UPGRADE_CHANCE * 100), n: bookCount })}`;
        btnAction = `upgradeSkillWithBook('${sk.key}')`;
      }

      // Advanced skill ("вторая профессия") — only ever shown once this slot
      // itself is maxed (level 10). Learning is a one-time book spend
      // (dropped only in the Фарм-зона, see FARM_ADV_SKILL_BOOK_CHANCE); once
      // learned, advActive is a free toggle — see toggleAdvSkill below.
      let advHtml = '';
      if (maxed) {
        const adv = ((typeof ADV_SKILL_DEF !== 'undefined' && ADV_SKILL_DEF[player.type]) || []).find(a => a.key === sk.key);
        if (adv) {
          const advLearned = !!(player.advSkillLearned || {})[sk.key];
          const advActive  = !!(player.advSkillActive  || {})[sk.key];
          const advBookId  = _advSkillBookId(player.type, sk.key);
          const advBookName = (_advSkillBookDef(player.type, sk.key) || {}).name || t('skillBookFallback');
          const advBookCount = countMaterial(advBookId);
          const advGlyph = adv.img
            ? `<img src="${adv.img}" width="15" height="15" style="image-rendering:pixelated;border-radius:2px">`
            : iconHTML(adv.icon, 15, '#f5c542');
          const advIconEl = `<div style="position:relative;width:26px;height:26px">
            ${iconHTML('book', 26, '#f5c542')}
            <div style="position:absolute;left:50%;top:46%;transform:translate(-50%,-50%)">${advGlyph}</div>
          </div>`;
          let advBtnLabel, advBtnAction, advBtnDisabled;
          if (!advLearned) {
            advBtnDisabled = advBookCount < ADV_SKILL_STUDY_COST;
            advBtnLabel = iconHTML('book', 12, '#f5c542') + ` ${ADV_SKILL_STUDY_COST} · ${tVars('advStudyBtnFmt', { n: advBookCount })}`;
            advBtnAction = `learnAdvSkill('${sk.key}')`;
          } else {
            advBtnDisabled = false;
            advBtnLabel = advActive ? t('advSwitchToBaseBtn') : t('advSwitchToAdvBtn');
            advBtnAction = `toggleAdvSkill('${sk.key}')`;
          }
          // Уровень продвинутого навыка 1-10 и кнопка улучшения (книга
          // продвинутого навыка за попытку, шанс ADV_SKILL_UPGRADE_CHANCE).
          const advLvl = advLearned ? Math.max(1, (player.advSkillLevels || {})[sk.key] || 1) : 0;
          const advMaxed = advLvl >= SKILL_MAX_LEVEL;
          const advDots = advLearned ? Array.from({ length: SKILL_MAX_LEVEL }, (_, i) =>
            `<span class="sk-dot${i < advLvl ? ' filled' : ''}"></span>`).join('') : '';
          const advUpgCan = advLearned && !advMaxed && advBookCount >= ADV_SKILL_UPGRADE_COST;
          const advUpgBtn = advLearned && !advMaxed
            ? `<button class="skill-upg-btn adv-btn${advUpgCan ? '' : ' disabled'}" onclick="upgradeAdvSkill('${sk.key}')">${iconHTML('book', 12, '#f5c542')} ${ADV_SKILL_UPGRADE_COST} · ${tVars('advUpgradeBtnFmt', { p: Math.round(ADV_SKILL_UPGRADE_CHANCE * 100), n: advBookCount })}</button>`
            : '';
          advHtml = `<div class="adv-skill-box${advActive ? ' active' : ''}">
            <div class="adv-skill-hdr">${iconHTML('star', 11, '#f5c542')} ${t('advSkillHdr')}${advActive ? `<span class="adv-skill-active-badge">${t('advActiveLbl')}</span>` : ''}</div>
            <div class="skill-upg-top">
              <div class="skill-upg-icon" style="position:relative">
                ${advIconEl}
                ${!advLearned ? `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center">${iconHTML('lock', 15, '#d1ccc5')}</div>` : ''}
              </div>
              <div class="skill-upg-info">
                <div class="skill-upg-name" style="color:#f5c542">${adv.name}${advLearned ? `<span class="skill-upg-lvl"> ${advMaxed ? t('maxAbbrev') : t('levelAbbrev') + advLvl}</span>` : ''}</div>
                <div class="skill-upg-desc">${adv.desc}</div>
                <div class="skill-upg-type">${!advLearned ? advBookName : ''}</div>
              </div>
            </div>
            ${advLearned ? `<div class="sk-dots">${advDots}</div>` : ''}
            ${advUpgBtn}
            <button class="skill-upg-btn adv-btn${advBtnDisabled ? ' disabled' : ''}" onclick="${advBtnAction}">${advBtnLabel}</button>
          </div>`;
        }
      }

      return `<div class="skill-upg-card">
        <div class="skill-upg-top">
          <div class="skill-upg-icon" style="position:relative">
            ${iconEl}
            ${locked ? `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center">${iconHTML('lock', 15, '#d1ccc5')}</div>` : ''}
          </div>
          <div class="skill-upg-info">
            <div class="skill-upg-name">${sk.name}<span class="skill-upg-lvl">${locked ? ' 🔒 ' + t('notStudiedLbl') : maxed ? ' ' + t('maxAbbrev') : ' ' + t('levelAbbrev') + level}</span></div>
            <div class="skill-upg-desc">${sk.desc}</div>
            <div class="skill-upg-type">${locked ? bookName : _skillBonusTypeLabel(bonusType)}</div>
          </div>
        </div>
        ${!locked ? `<div class="sk-dots">${dots}</div>` : ''}
        ${!locked ? `<div class="sk-bonus-row">
          ${bonusNow ? `<span class="sk-bonus-now">${bonusNow}</span>` : ''}
          ${bonusNext ? `<span class="sk-bonus-next">→ ${bonusNext}</span>` : ''}
        </div>` : ''}
        <button class="skill-upg-btn${btnDisabled ? ' disabled' : ''}" onclick="${btnAction}">${btnLabel}</button>
        ${advHtml}
      </div>`;
    }).join('')}
    ${_foreignSkillCardHtml()}
    ${_skinSkillCardHtml()}
  `;
}

// ── шестой слот: навык надетого скина ───────────────────────────────────
// Эпический/легендарный скин своего класса, НАДЕТЫЙ (skinSkillOf, shared/
// definitions.js). Уровень — от звёзд скина, книгами не качается: кнопки
// улучшения нет, только пояснение. Снял скин — карточка и кнопка пропадают.
function _skinSkillCardHtml() {
  if (!player || !player.skinSkill) return '';
  const ss = player.skinSkill;
  const skDef = skinSkillUiDef(ss) || {};
  const level = ss.level || 0;
  const bonusType = ((SKILL_BONUS_TYPE || {})[ss.cls] || {})[ss.key] || 'damage';
  const bonusNow = _skillBonusDesc(bonusType, level, 1);
  const dots = Array.from({ length: 10 }, (_, i) =>
    `<span class="sk-dot${i < level ? ' filled' : ''}"></span>`
  ).join('');
  const skillGlyph = skDef.img
    ? `<img src="${skDef.img}" width="26" height="26" style="border-radius:4px">`
    : iconHTML(skDef.icon, 22, skDef.color || '#ffb347');
  const skin = (typeof skinById === 'function') ? skinById(ss.skinId) : null;
  return `<div class="skill-upg-card foreign-skill-card" style="border-color:rgba(255,179,71,.45)">
    <div class="skill-upg-header" style="border-bottom:none;padding:0 0 6px;margin-bottom:2px">
      <span style="color:#ffb347">${iconHTML('star', 12, '#ffb347')} ${t('skinSkillHdr')}${skin ? ' · ' + _escHtml(skin.name) : ''}</span>
    </div>
    <div class="skill-upg-top">
      <div class="skill-upg-icon" style="position:relative">${skillGlyph}</div>
      <div class="skill-upg-info">
        <div class="skill-upg-name">${skDef.name || ''}<span class="skill-upg-lvl"> ${t('levelAbbrev')}${level}</span></div>
        <div class="skill-upg-desc">${skDef.desc || ''}</div>
        <div class="skill-upg-type">⏱ ${skDef.cd || 0} с · ${_skillBonusTypeLabel(bonusType)}</div>
      </div>
    </div>
    <div class="sk-dots">${dots}</div>
    <div class="sk-bonus-row">${bonusNow ? `<span class="sk-bonus-now">${bonusNow}</span>` : ''}</div>
    <div class="sk-foreign-note">${t('skinSkillNote')}</div>
  </div>`;
}
// Пассивка надетого легендарного скина — на вкладке пассивок, без кнопок.
function _skinPassiveCardHtml() {
  if (!player || !player.skinPassive) return '';
  const sp = player.skinPassive;
  const p = sp.def;
  const skin = (typeof skinById === 'function') ? skinById(player._skinWanted) : null;
  const dots = Array.from({ length: PASSIVE_MAX_LEVEL }, (_, i) =>
    `<span class="sk-dot${i < sp.level ? ' filled' : ''}"></span>`
  ).join('');
  return `<div class="sec-title" style="margin-top:14px;color:#ffb347">${t('skinPassiveHdr')}${skin ? ' · ' + _escHtml(skin.name) : ''}</div>
  <div class="skill-upg-card" style="border-color:rgba(255,179,71,.45)">
    <div class="skill-upg-top">
      <div class="skill-upg-icon"><img src="${p.img}" width="22" height="22" style="image-rendering:pixelated;border-radius:3px"></div>
      <div class="skill-upg-info">
        <div class="skill-upg-name">${p.name}<span class="skill-upg-lvl"> ${t('levelAbbrev')}${sp.level}</span></div>
        <div class="skill-upg-desc">${p.desc}</div>
      </div>
    </div>
    <div class="sk-dots">${dots}</div>
    <div class="sk-bonus-row"><span class="sk-bonus-now">${_passiveBonusText(p, sp.level)}</span></div>
    <div class="sk-foreign-note">${t('skinPassiveNote')}</div>
  </div>`;
}

// Пассивки надетых скинов оружия (эпик — одна, легендарка — две) — там же,
// без кнопок. Список приходит от сервера (_applySelfWskin, js/network.js).
function _wskinPassiveCardsHtml() {
  const list = player && Array.isArray(player.wskinPassives) ? player.wskinPassives : [];
  if (!list.length) return '';
  const cards = list.map(sp => {
    const p = sp.def;
    const src = typeof wskinById === 'function' ? wskinById(sp.from) : null;
    const dots = Array.from({ length: PASSIVE_MAX_LEVEL }, (_, i) => `<span class="sk-dot${i < sp.level ? ' filled' : ''}"></span>`).join('');
    return `<div class="skill-upg-card" style="border-color:rgba(255,179,71,.45)">
    <div class="skill-upg-top">
      <div class="skill-upg-icon"><img src="${p.img}" width="22" height="22" style="image-rendering:pixelated;border-radius:3px"></div>
      <div class="skill-upg-info">
        <div class="skill-upg-name">${p.name}<span class="skill-upg-lvl"> ${t('levelAbbrev')}${sp.level}</span></div>
        <div class="skill-upg-desc">${p.desc}${src ? ` · <span style="color:${RARITY_COLOR[src.rarity] || '#ffb347'}">${_escHtml(src.name)}</span>` : ''}</div>
      </div>
    </div>
    <div class="sk-dots">${dots}</div>
    <div class="sk-bonus-row"><span class="sk-bonus-now">${_passiveBonusText(p, sp.level)}</span></div>
  </div>`;
  }).join('');
  return `<div class="sec-title" style="margin-top:14px;color:#ffb347">${t('wskinPassiveHdr')}</div>${cards}
    <div class="sk-foreign-note" style="margin-top:-4px">${t('wskinPassiveNote')}</div>`;
}

// ── пятый слот: заимствованная способность ──────────────────────────────
// Никогда не выбор игрока: единственный способ получить её — джекпот
// переработки ОРУЖЕЙНОЙ легендарной руны (RUNE_REROLL_BONUS_SKILL_CHANCE,
// shared/definitions.js, 3%), и она живёт ВНУТРИ этой руны — снял руну или
// сменил оружие, player.foreignSkill приходит null (xpSync, js/network.js),
// карточка просто не рисуется, ничего не потеряно. Эта карточка живёт
// ОТДЕЛЬНО от четырёх обычных выше: свой уровень, свой кулдаун
// (FOREIGN_SKILL_KEY) — учить её нечему, только качать книгами того же
// класса+ключа, что и её собственная механика.
function _foreignSkillCardHtml() {
  if (!player || !player.foreignSkill) return '';
  const fs = player.foreignSkill;
  const skDef = (SKILL_DEF[fs.cls] || []).find(s => s.key === fs.key) || {};
  const level = fs.level || 0;
  const maxed = level >= 10;
  const bonusType = ((SKILL_BONUS_TYPE || {})[fs.cls] || {})[fs.key] || 'damage';
  const mobilityMult = (fs.cls === 'mage' && fs.key === 'R') ? 2 : 1;
  const bonusNow  = _skillBonusDesc(bonusType, level, mobilityMult);
  const bonusNext = maxed ? null : _skillBonusDesc(bonusType, level + 1, mobilityMult);
  const bookCount = countMaterial(_skillBookId(fs.cls, fs.key));
  const dots = Array.from({ length: 10 }, (_, i) =>
    `<span class="sk-dot${i < level ? ' filled' : ''}"></span>`
  ).join('');
  const skillGlyph = skDef.img
    ? `<img src="${skDef.img}" width="15" height="15" style="image-rendering:pixelated;border-radius:2px">`
    : iconHTML(skDef.icon, 15, '#c084fc');
  const iconEl = `<div style="position:relative;width:26px;height:26px">
    ${iconHTML('book', 26, '#c084fc')}
    <div style="position:absolute;left:50%;top:46%;transform:translate(-50%,-50%)">${skillGlyph}</div>
  </div>`;
  const btnHtml = maxed
    ? `<button class="skill-upg-btn disabled">${t('maxLbl')}</button>`
    : `<button class="skill-upg-btn foreign-btn${bookCount < SKILL_UPGRADE_COST ? ' disabled' : ''}" onclick="upgradeForeignSkillWithBook()">${iconHTML('book', 12, '#1a1024')} ${SKILL_UPGRADE_COST} · ${tVars('upgradeBtnFmt', { pct: Math.round(SKILL_UPGRADE_CHANCE * 100), n: bookCount })}</button>`;

  return `<div class="skill-upg-card foreign-skill-card">
    <div class="skill-upg-header" style="border-bottom:none;padding:0 0 6px;margin-bottom:2px">
      <span style="color:#c084fc">${iconHTML('star', 12, '#c084fc')} ${t('foreignSkillHdr')}</span>
    </div>
    <div class="skill-upg-top">
      <div class="skill-upg-icon" style="position:relative">${iconEl}</div>
      <div class="skill-upg-info">
        <div class="skill-upg-name">${skDef.name || ''}<span class="skill-upg-lvl">${maxed ? ' ' + t('maxAbbrev') : ' ' + t('levelAbbrev') + level}</span></div>
        <div class="skill-upg-desc">${skDef.desc || ''}</div>
        <div class="skill-upg-type">${_skillBonusTypeLabel(bonusType)}</div>
      </div>
    </div>
    <div class="sk-dots">${dots}</div>
    <div class="sk-bonus-row">
      ${bonusNow ? `<span class="sk-bonus-now">${bonusNow}</span>` : ''}
      ${bonusNext ? `<span class="sk-bonus-next">→ ${bonusNext}</span>` : ''}
    </div>
    ${btnHtml}
    <div class="sk-foreign-note">${t('foreignSkillTiedToRuneNote')}</div>
  </div>`;
}

function upgradeForeignSkillWithBook() {
  if (!player || !player.foreignSkill) return;
  const fs = player.foreignSkill;
  if ((fs.level || 0) >= SKILL_MAX_LEVEL) return;
  if (countMaterial(_skillBookId(fs.cls, fs.key)) < SKILL_UPGRADE_COST) {
    dmgNum(player.x, player.y - 30, tVars('needNSkillBooksFmt', { n: SKILL_UPGRADE_COST }), '#f17e8b');
    return;
  }
  netUpgradeForeignSkill();
}

// ── Learning and upgrading ──────────────────────────────────────────────────
// These five used to do the whole thing locally: check the books, remove them,
// roll the chance, write the new level and let the next debounced save carry
// it. That made the level a client-authored value, which is what let a stale
// save roll a studied passive back — and let a modified client write itself max
// levels outright.
//
// They are requests now. The server counts the books out of its own copy,
// rolls the chance itself, and answers with progressSync (the new levels) and
// inventorySync (the books it spent); upgradeRolled carries the success/failure
// so the same floating text still plays. Nothing is applied here — see the
// progressSync handler in js/network.js.
//
// The local pre-checks that remain are UI courtesy, not rules: they keep the
// button from sending a request the server will obviously refuse. Every one of
// them is enforced again server-side.
function studySkill(key) {
  if (!player) return;
  const sl = player.skillLevels || {};
  if ((sl[key] || 0) > 0) return;
  if (countMaterial(_skillBookId(player.type, key)) < SKILL_STUDY_COST) {
    dmgNum(player.x, player.y - 30, t('needSkillBookToast'), '#f17e8b');
    return;
  }
  netLearnSkill(key);
}

function upgradeSkillWithBook(key) {
  if (!player) return;
  const sl = player.skillLevels || {};
  const lvl = sl[key] || 0;
  if (lvl <= 0) { dmgNum(player.x, player.y - 30, t('studySkillFirstToast'), '#f17e8b'); return; }
  if (lvl >= SKILL_MAX_LEVEL) return;
  if (countMaterial(_skillBookId(player.type, key)) < SKILL_UPGRADE_COST) {
    dmgNum(player.x, player.y - 30, tVars('needNSkillBooksFmt', { n: SKILL_UPGRADE_COST }), '#f17e8b');
    return;
  }
  netUpgradeSkill(key);
}

// ── Advanced skills ("вторая профессия") ─────────────────────────────────
function learnAdvSkill(key) {
  if (!player) return;
  const sl = player.skillLevels || {};
  if ((sl[key] || 0) < SKILL_MAX_LEVEL) return;   // this slot isn't maxed yet
  if ((player.advSkillLearned || {})[key]) return;
  if (countMaterial(_advSkillBookId(player.type, key)) < ADV_SKILL_STUDY_COST) {
    dmgNum(player.x, player.y - 30, t('needAdvSkillBookToast'), '#f17e8b');
    return;
  }
  netLearnAdvSkill(key);
}

function upgradeAdvSkill(key) {
  if (!player || !(player.advSkillLearned || {})[key]) return;
  if (((player.advSkillLevels || {})[key] || 1) >= SKILL_MAX_LEVEL) return;
  if (countMaterial(_advSkillBookId(player.type, key)) < ADV_SKILL_UPGRADE_COST) {
    dmgNum(player.x, player.y - 30, t('needAdvSkillBookToast'), '#f17e8b');
    return;
  }
  netUpgradeAdvSkill(key);
}

// Free toggle between a slot's base and advanced version — no cost either
// direction, only gated on having learned it (learnAdvSkill above). Shares
// the same cooldown/level as the base skill (see _activeSkillDef, js/
// player.js), so switching mid-fight never resets or dodges a cooldown.
//
// Still a request rather than a local flip: this is what decides which
// variant's damage the SERVER applies (_skillMultFor, server/game/Room.js), so
// its copy is the one that has to change.
function toggleAdvSkill(key) {
  if (!player) return;
  if (!(player.advSkillLearned || {})[key]) return;
  netToggleAdvSkill(key);
}

// ─────────────────────────────────────────────────────────
//  ПРОФЕССИЯ PANEL — full-screen codex reached from the HUD button below
//  Мир/ПК (drawProfessionButton, getProfessionBtnPos). Re-presents the same
//  underlying state as the Character→Skills tab's adv-skill-box (SKILL_DEF,
//  ADV_SKILL_DEF, player.skillLevels/advSkillLearned/advSkillActive) as one
//  standalone "what I have → what I'll get" page instead of one box per card
//  buried in the upgrade list — same data, same learnAdvSkill/toggleAdvSkill
//  actions, just laid out to actually show off the transformation.
function openProfessionPanel() {
  const panel = document.getElementById('profession-panel');
  if (!panel || !player) return;
  panel.style.display = 'flex';
  renderProfessionPanel();
}

function closeProfessionPanel() {
  const panel = document.getElementById('profession-panel');
  if (panel) panel.style.display = 'none';
}

function _refreshProfessionPanelIfOpen() {
  const panel = document.getElementById('profession-panel');
  if (panel && panel.style.display !== 'none') renderProfessionPanel();
}

function renderProfessionPanel() {
  const body = document.getElementById('profession-panel-body');
  if (!body || !player) return;
  const skills = SKILL_DEF[player.type];
  if (!skills) { body.innerHTML = ''; return; }
  const advSkills = (typeof ADV_SKILL_DEF !== 'undefined' && ADV_SKILL_DEF[player.type]) || [];
  const cc = _FARM_ADV_BOOK_CLASS_COLOR[player.type] || '#cdb8ec';
  const sl = player.skillLevels || {};
  const al = player.advSkillLearned || {};
  const aa = player.advSkillActive || {};
  const cls = (typeof CHAR_DEF !== 'undefined' ? CHAR_DEF[player.type] : null) || {};

  const cards = skills.map(sk => {
    const level = sl[sk.key] || 0;
    const maxed = level >= 10;
    const adv = advSkills.find(a => a.key === sk.key);
    const learned = !!al[sk.key];
    const active = !!aa[sk.key];
    const advBookCount = countMaterial(_advSkillBookId(player.type, sk.key));

    // 0 = slot not maxed yet, 1 = maxed but missing books, 2 = maxed & ready
    // to learn, 3 = learned (free toggle from here on).
    const stage = !maxed ? 0 : learned ? 3 : (advBookCount >= ADV_SKILL_STUDY_COST ? 2 : 1);

    const baseGlyph = sk.img
      ? `<img src="${sk.img}" class="profp-icon-img" alt="">`
      : iconHTML(sk.icon, 22, '#e3941d');
    const advGlyph = adv
      ? (adv.img ? `<img src="${adv.img}" class="profp-icon-img" alt="">` : iconHTML(adv.icon, 22, cc))
      : '';

    let stateHtml;
    if (stage === 0) {
      stateHtml = `<div class="profp-lockrow">${iconHTML('lock', 12, '#645f57')} ${tVars('profpLockedFmt', { n: level })}</div>`;
    } else if (stage === 1) {
      stateHtml = `<div class="profp-lockrow">${iconHTML('book', 12, '#a58fc4')} ${tVars('profpNeedBooksFmt', { have: advBookCount, need: ADV_SKILL_STUDY_COST })}</div>`;
    } else if (stage === 2) {
      stateHtml = `<button class="profp-learn-btn" onclick="learnAdvSkill('${sk.key}')">${iconHTML('star', 12, '#150f08')} ${t('profpLearnBtn')}</button>`;
    } else {
      stateHtml = `<div class="profp-toggle" onclick="toggleAdvSkill('${sk.key}')">
        <span class="profp-toggle-opt${!active ? ' on' : ''}">${sk.name}</span>
        <span class="profp-toggle-switch${active ? ' adv' : ''}" style="--cc:${cc}"><span class="profp-toggle-knob"></span></span>
        <span class="profp-toggle-opt${active ? ' on' : ''}" style="--cc:${cc}">${adv ? adv.name : ''}</span>
      </div>`;
    }

    return `
      <div class="profp-card${stage === 3 ? ' learned' : ''}" style="--cc:${cc}">
        <div class="profp-card-key">${sk.key}</div>
        <div class="profp-flow">
          <div class="profp-node">
            <div class="profp-node-icon">${baseGlyph}</div>
            <div class="profp-node-name">${sk.name}</div>
            <div class="profp-bar"><div class="profp-bar-fill" style="width:${Math.min(100, level * 10)}%"></div></div>
          </div>
          <div class="profp-connector">
            <span class="profp-fx profp-fx-${stage === 3 ? 'pulse' : 'classic'}" style="--fx:${stage >= 1 ? cc : '#4a4438'}"></span>
          </div>
          <div class="profp-node adv">
            <div class="profp-node-icon${stage < 3 ? ' dim' : ''}">${advGlyph}${stage < 3 ? `<div class="profp-node-lockbadge">${iconHTML('lock', 10, '#d1ccc5')}</div>` : ''}</div>
            <div class="profp-node-name" style="color:${stage === 3 ? cc : '#8a8070'}">${adv ? adv.name : ''}</div>
          </div>
        </div>
        <div class="profp-descs">
          <div class="profp-desc-row${stage === 3 && active ? ' dim' : ''}">
            <span class="profp-desc-tag">${t('profpNowLbl')}</span>${sk.desc}
          </div>
          ${adv ? `<div class="profp-desc-row${stage === 3 && active ? ' lit' : ''}" style="--cc:${cc}">
            <span class="profp-desc-tag">${t('profpWillBeLbl')}</span>${adv.desc}
          </div>` : ''}
        </div>
        ${stateHtml}
      </div>`;
  }).join('');

  body.innerHTML = `
    <div class="profp-banner" style="--cc:${cc}">
      <div class="profp-banner-icon">${iconHTML(cls.icon || 'star', 24, cc)}</div>
      <div>
        <div class="profp-banner-cls">${cls.name || ''}</div>
        <div class="profp-banner-sub">${t('profpBannerSub')}</div>
      </div>
    </div>
    <div class="profp-cards">${cards}</div>
    <div class="profp-hint">${t('profpFarmHint')}</div>
    ${/* Кнопки смены класса здесь БОЛЬШЕ НЕТ: она переехала на экран, под
         «Проф» на экране, а теперь — во вкладку «Навыки». Внутри панели это было два нажатия и
         место, где её никто не искал. */ ''}
  `;
}

// ─────────────────────────────────────────────────────────
//  CODEX PANEL — L2M/Night Crow-style item collections. Each of CODEX_SETS
//  (shared/definitions.js, ~1000 generated entries) needs 2-4 specific items,
//  each at its own minimum enchant level, consumed one at a time into that
//  set's slots; completing every slot folds the set's flat stat bonus into
//  player.codexBonus forever. The server owns all progress and the resulting
//  bonus (registerCodexSetItem/codexSync, server/index.js) — this only
//  renders what arrived and asks for a change (tryFillCodexSlot below).
// ─────────────────────────────────────────────────────────
let _codexFilters = { q: '', cls: 'all', rarity: 'all', status: 'all', kind: 'all' };
const _CODEX_PAGE = 40;
let _codexShown = _CODEX_PAGE;

function openCodexPanel() {
  const panel = document.getElementById('codex-panel');
  if (!panel || !player) return;
  panel.style.display = 'flex';
  renderCodexPanel();
}

function closeCodexPanel() {
  const panel = document.getElementById('codex-panel');
  if (panel) panel.style.display = 'none';
}

function _refreshCodexPanelIfOpen() {
  const panel = document.getElementById('codex-panel');
  if (panel && panel.style.display !== 'none') renderCodexPanel();
}

function _codexSetDone(set, filled) {
  return Array.isArray(filled) && filled.length === set.slots.length && filled.every(Boolean);
}

// Does this (not-yet-complete) set have at least one unfilled slot the
// inventory can fill RIGHT NOW — the same {itemId, minEnhance} match
// tryFillCodexSlot uses (codexItemMeetsReq, shared/definitions.js). These
// are the sets a player can act on immediately, so they're worth surfacing
// above ones that still need farming.
function _codexSetHasReadySlot(set, filled, inv) {
  if (_codexSetDone(set, filled)) return false;
  return set.slots.some((req, i) => !(filled && filled[i]) &&
    inv.some(it => typeof codexItemMeetsReq === 'function' && codexItemMeetsReq(it, req)));
}

// Filtered + sorted view over CODEX_SETS: sets with an immediately-fillable
// slot surface first (there's something to DO right now), then sets with
// progress but nothing ready, then completed ones sink to the bottom since
// there's nothing left to do with them.
function _codexSetsFiltered() {
  if (typeof CODEX_SETS === 'undefined') return [];
  const { q, cls, rarity, status, kind } = _codexFilters;
  const qLower = q.trim().toLowerCase();
  const codex = (player && player.codex) || {};
  const inv = (player && player.inventory) || [];
  const filtered = CODEX_SETS.filter(set => {
    // Class-agnostic sets (universal armor combos) pass every class filter
    // — they're not the pursuit of one class over another, so narrowing to
    // "Танк" shouldn't hide them, only the OTHER classes' own weapon sets.
    if (cls !== 'all' && set.cls && set.cls !== cls) return false;
    if (rarity !== 'all' && set.rarity !== rarity) return false;
    // Рунные наборы (set.kind === 'rune') — отдельной вкладкой.
    if (kind === 'rune' && set.kind !== 'rune') return false;
    if (kind === 'gear' && set.kind === 'rune') return false;
    if (qLower && !set.name.toLowerCase().includes(qLower)) return false;
    const filled = codex[set.id];
    const doneCount = Array.isArray(filled) ? filled.filter(Boolean).length : 0;
    const done = _codexSetDone(set, filled);
    if (status === 'progress' && (doneCount === 0 || done)) return false;
    if (status === 'done' && !done) return false;
    return true;
  });
  // Readiness is computed once per set here rather than inline in the
  // comparator below — the comparator runs O(n log n) times during sort,
  // and re-scanning the whole inventory per slot on every one of those
  // calls would be needlessly quadratic.
  const readyById = new Map(filtered.map(set => [set.id, _codexSetHasReadySlot(set, codex[set.id], inv)]));
  return filtered.sort((a, b) => {
    const readyA = readyById.get(a.id), readyB = readyById.get(b.id);
    if (readyA !== readyB) return readyA ? -1 : 1;
    const fa = codex[a.id], fb = codex[b.id];
    const da = Array.isArray(fa) ? fa.filter(Boolean).length : 0;
    const db = Array.isArray(fb) ? fb.filter(Boolean).length : 0;
    const doneA = _codexSetDone(a, fa), doneB = _codexSetDone(b, fb);
    if (doneA !== doneB) return doneA ? 1 : -1;
    if (da !== db) return db - da;
    return 0;
  });
}

function _codexSetFilter(key, val) {
  _codexFilters[key] = val;
  _codexShown = _CODEX_PAGE;
  renderCodexPanel();
}

function _codexShowMore() {
  _codexShown += _CODEX_PAGE;
  renderCodexPanel();
}

// Tries to fill one slot of one set from whatever's in the inventory right
// now. Confirmed client-side purely so a misclick doesn't destroy an item —
// the server re-checks the item/enchant match and slot availability itself
// regardless. When nothing in the inventory qualifies, this just tells the
// player exactly what the slot still needs instead of failing silently.
async function tryFillCodexSlot(setId, slotIdx) {
  if (!player || typeof codexSetById !== 'function') return;
  const set = codexSetById(setId);
  if (!set) return;
  const req = set.slots[slotIdx];
  if (!req) return;
  const idx = (player.inventory || []).findIndex(it => typeof codexItemMeetsReq === 'function' && codexItemMeetsReq(it, req));
  if (idx < 0) {
    const base = typeof itemCatalogBase === 'function' ? itemCatalogBase(req.itemId) : null;
    const label = base ? base.name : req.itemId;
    const msg = `Нужен «${label}» ровно +${req.minEnhance}`;
    if (typeof _marketToast === 'function') _marketToast(msg, 'err');
    return;
  }
  const it = player.inventory[idx];
  if (!await gameConfirm(`Внести «${it.name}${it.enhance ? ' +' + it.enhance : ''}» в набор «${set.name}»? Предмет будет уничтожен без возврата.`, { danger: true })) return;
  // The confirmation above names this exact item and warns it will be
  // destroyed without return. Sending only the index means the server destroys
  // whatever sits at that position when the message ARRIVES — and a kill or a
  // pickup between the dialog opening and the click renumbers the list. The
  // row id names the item the player actually agreed to lose.
  netRegisterCodexSetItem(setId, slotIdx, idx, it);
}

function _codexSetRowHtml(set) {
  const codex = (player && player.codex) || {};
  const filled = Array.isArray(codex[set.id]) ? codex[set.id] : set.slots.map(() => false);
  const doneCount = filled.filter(Boolean).length;
  const done = doneCount === set.slots.length;
  const bonusParts = [];
  if (set.bonus.atk) bonusParts.push(`+${set.bonus.atk} АТК`);
  if (set.bonus.def) bonusParts.push(`+${set.bonus.def} ЗАЩ`);
  if (set.bonus.hp)  bonusParts.push(`+${set.bonus.hp} HP`);

  const inv = player.inventory || [];
  const slotsHtml = set.slots.map((req, i) => {
    const base = typeof itemCatalogBase === 'function' ? itemCatalogBase(req.itemId) : null;
    const rc = base ? (RARITY_COLOR[base.rarity] || '#aea599') : '#aea599';
    const isFilled = !!filled[i];
    // Ready = not filled yet, but the inventory already holds an item that
    // meets this slot's {itemId, minEnhance} — same check tryFillCodexSlot
    // uses to auto-fill, so "highlighted" and "actually fillable by one tap"
    // never disagree.
    const isReady = !isFilled && inv.some(it => typeof codexItemMeetsReq === 'function' && codexItemMeetsReq(it, req));
    const title = `${base ? base.name : req.itemId}${req.minEnhance ? ' +' + req.minEnhance : ''}` +
      (isFilled ? ' — уже внесено' : isReady ? ' — есть в инвентаре, нажми чтобы внести' : '');
    return `<div class="codexslot${isFilled ? ' filled' : ''}${isReady ? ' ready' : ''}" style="--rc:${rc}" title="${_escAttr(title)}"
      ${isFilled ? '' : `onclick="tryFillCodexSlot('${set.id}', ${i})"`}>
      ${base ? _itemIcon(base, 28) : ''}
      ${req.minEnhance ? `<span class="codexslot-enh">+${req.minEnhance}</span>` : ''}
      ${isFilled ? `<span class="codexslot-check">✓</span>` : ''}
    </div>`;
  }).join('');

  return `<div class="codex-set-row${done ? ' done' : ''}">
    <span class="codex-set-star">${iconHTML('star', 15, done ? '#e8b93e' : '#4a4438')}</span>
    <div class="codex-set-main">
      <div class="codex-set-name">${set.name}</div>
      <div class="codex-set-bonus">${bonusParts.join(' &nbsp; ') || '—'}</div>
    </div>
    <div class="codex-set-slots">${slotsHtml}</div>
    <div class="codex-set-frac${done ? ' done' : ''}">${doneCount}/${set.slots.length}</div>
  </div>`;
}

// Раскрыт ли список бонусов за наборы (блок над наборами).
let _codexMsOpen = false;

// ── Кодекс самоцветов ───────────────────────────────────────────────────────
// Четыре вида, у каждого свой счётчик и своя лесенка (GEM_CODEX,
// shared/definitions.js). Сдача уничтожает камни, поэтому «Сдать все» —
// с подтверждением; всё решает сервер (registerCodexGem).
let _gemCodexOpen = null;          // id вида с раскрытой лесенкой
function _gemInvCount(id) {
  return (player && player.inventory || []).reduce((n, it) => n + (it && it.id === id ? (it.qty || 1) : 0), 0);
}
function _gemTierText(t) {
  return [
    t.atk ? `+${t.atk} АТК` : '', t.def ? `+${t.def} ЗАЩ` : '',
    t.hp ? `+${t.hp.toLocaleString('ru-RU')} HP` : '',
    t.atkSpeedPct ? `+${Math.round(t.atkSpeedPct * 100)}% скор. атаки` : '',
  ].filter(Boolean).join(' · ');
}
// `n` — сколько сдать (по умолчанию 1); all — всё, что есть, до потолка вида.
// Наборы снежинок сдают общий предмет (gemCodexItem), самоцветы — себя.
async function gemCodexSubmit(id, all, n) {
  if (typeof gemCodexCount !== 'function') return;
  const itemId = typeof gemCodexItem === 'function' ? (gemCodexItem(id) || id) : id;
  const left = gemCodexMax(id) - gemCodexCount(player.codex || {}, id);
  const have = _gemInvCount(itemId);
  const qty = Math.min(all ? have : (n || 1), have, left);
  if (qty <= 0) return;
  const mat = CRAFT_MATS.find(m => m.id === itemId);
  const what = itemId === id ? 'Камни будут уничтожены.' : 'Снежинки будут уничтожены.';
  if (qty > 1 && !await gameConfirm(`Сдать в кодекс ${qty} шт. «${mat ? mat.name : itemId}»? ${what}`)) return;
  netRegisterCodexGem(id, qty);
}

// ── Снежинки (снеговик, событие «Мороз») ───────────────────────────────────
// Три набора — атака, защита, здоровье, — в каждый сдаётся одна и та же
// снежинка, до SNOW_CODEX_MAX штук; бонус за каждую штуку (GEM_CODEX: snow_*).
const _SNOW_SET_UI = {
  snow_atk: { name: 'Набор атаки',    per: '+1 АТК',  cls: 'atk' },
  snow_def: { name: 'Набор защиты',   per: '+1 ЗАЩ',  cls: 'def' },
  snow_hp:  { name: 'Набор здоровья', per: '+10 HP', cls: 'hp' },
};
function _snowCodexHtml() {
  if (typeof GEM_CODEX === 'undefined') return '';
  const sets = GEM_CODEX.filter(g => g.item === 'snowflake');
  if (!sets.length) return '';
  const codex = (player && player.codex) || {};
  const have = _gemInvCount('snowflake');
  const cards = sets.map(g => {
    const ui = _SNOW_SET_UI[g.id] || { name: g.id, per: '', cls: '' };
    const n = gemCodexCount(codex, g.id), max = gemCodexMax(g.id);
    const cur = gemCodexBonusFor(g.id, n);
    const pct = Math.round(n / max * 100);
    const left = max - n;
    const btn = (q, label) => `<button class="gemcx-btn" ${have >= q && left >= q ? '' : 'disabled'} onclick="gemCodexSubmit('${g.id}', false, ${q})">${label}</button>`;
    return `<div class="gemcx-card snowcx-card snowcx-${ui.cls}">
      <div class="gemcx-top">
        <img class="gemcx-img" src="/images/material/snowflake.png" alt="">
        <div class="gemcx-main">
          <div class="gemcx-name">${ui.name} <span class="snowcx-per">· 1 ❄ = ${ui.per}</span></div>
          <div class="gemcx-bonus">${_gemTierText(cur) || 'Бонуса пока нет'}</div>
        </div>
        <div class="gemcx-count"><b>${n}</b>/${max}</div>
      </div>
      <div class="codex-ms-bar"><div class="codex-ms-fill snowcx-fill" style="width:${pct}%"></div></div>
      <div class="gemcx-actions">
        ${left > 0 ? `${btn(1, '+1')}${btn(10, '+10')}${btn(100, '+100')}
        <button class="gemcx-btn all" ${have > 0 ? '' : 'disabled'} onclick="gemCodexSubmit('${g.id}', true)">Все</button>`
        : `<span class="gemcx-have">Собран полностью!</span>`}
      </div>
    </div>`;
  }).join('');
  return `<div class="gemcx snowcx">
    <div class="codex-ms-head"><span class="codex-ms-title">❄ Снежинки</span><span class="snowcx-have">В сумке: <b>${have}</b></span></div>
    <div class="gemcx-hint">Снежинки дают за снеговика (кнопка «Мороз»). Каждый набор собирается отдельно, до ${typeof SNOW_CODEX_MAX !== 'undefined' ? SNOW_CODEX_MAX : 1000} снежинок в набор. Сданные снежинки уничтожаются.</div>
    ${cards}
  </div>`;
}
function _gemCodexHtml() {
  if (typeof GEM_CODEX === 'undefined') return '';
  const codex = (player && player.codex) || {};
  // Наборы снежинок (g.item) — своим блоком, _snowCodexHtml.
  const cards = GEM_CODEX.filter(g => !g.item).map(g => {
    const mat = CRAFT_MATS.find(m => m.id === g.id) || { name: g.id, img: '' };
    const n = gemCodexCount(codex, g.id);
    const have = _gemInvCount(g.id);
    const cur = gemCodexBonusFor(g.id, n);
    const next = g.tiers.find(t => n < t.n) || null;
    const prevN = next ? ((g.tiers[g.tiers.indexOf(next) - 1] || {}).n || 0) : 0;
    const pct = next ? Math.max(0, Math.min(100, Math.round((n - prevN) / (next.n - prevN) * 100))) : 100;
    const open = _gemCodexOpen === g.id;
    const rows = open ? g.tiers.map(t => `<div class="codex-ms-row ${n >= t.n ? 'done' : (t === next ? 'next' : 'locked')}">
        <span class="codex-ms-n">${n >= t.n ? '✓' : t.n}</span>
        <span class="codex-ms-txt">${n >= t.n ? `<b>${t.n}</b> · ` : ''}${_gemTierText(t)}</span></div>`).join('') : '';
    const max = gemCodexMax(g.id);
    const canAdd = have > 0 && n < max;
    return `<div class="gemcx-card">
      <div class="gemcx-top">
        <img class="gemcx-img" src="${mat.img}" alt="">
        <div class="gemcx-main">
          <div class="gemcx-name">${mat.name}</div>
          <div class="gemcx-bonus">${_gemTierText(cur) || 'Бонуса пока нет'}</div>
        </div>
        <div class="gemcx-count"><b>${n}</b>/${max}</div>
      </div>
      ${next ? `<div class="codex-ms-next">Следующий: <b>${next.n} шт.</b> — ${_gemTierText(next)}</div>
        <div class="codex-ms-bar"><div class="codex-ms-fill" style="width:${pct}%"></div></div>`
      : `<div class="codex-ms-next">Собран полностью!</div>`}
      <div class="gemcx-actions">
        <span class="gemcx-have">В сумке: ${have}</span>
        <button class="gemcx-btn" ${canAdd ? '' : 'disabled'} onclick="gemCodexSubmit('${g.id}', false)">Сдать 1</button>
        <button class="gemcx-btn all" ${canAdd && have > 1 ? '' : 'disabled'} onclick="gemCodexSubmit('${g.id}', true)">Сдать все</button>
        <button class="codex-ms-toggle" onclick="_gemCodexOpen=_gemCodexOpen==='${g.id}'?null:'${g.id}';renderCodexPanel()">${open ? '▴' : 'Пороги ▾'}</button>
      </div>
      ${open ? `<div class="codex-ms-list">${rows}</div>` : ''}
    </div>`;
  }).join('');
  return `<div class="gemcx">
    <div class="codex-ms-head"><span class="codex-ms-title">Самоцветы</span></div>
    <div class="gemcx-hint">Самоцветы падают в Фарм-зоне, Фарм зоне 2, Подземелье и Мире, Монета удачи — только в Мире. Каждый вид сдаётся отдельно, бонусы порогов складываются. Сданные предметы уничтожаются.</div>
    ${cards}
  </div>`;
}

function renderCodexPanel() {
  const body = document.getElementById('codex-panel-body');
  if (!body || !player) return;

  // Re-rendering the whole body on every keystroke (the search input lives
  // inside it) would otherwise steal focus and the caret on each character —
  // restore both afterward when the search box was the thing being typed in.
  const prevInput = document.getElementById('codex-search-input');
  const hadFocus = prevInput && document.activeElement === prevInput;
  const caret = hadFocus ? prevInput.selectionStart : null;

  const bonus = player.codexBonus || { atk: 0, def: 0, hp: 0 };
  const bonusParts = [];
  if (bonus.atk) bonusParts.push(`+${bonus.atk} АТК`);
  if (bonus.def) bonusParts.push(`+${bonus.def} ЗАЩ`);
  if (bonus.hp)  bonusParts.push(`+${bonus.hp} HP`);
  if (bonus.atkSpeedPct)  bonusParts.push(`+${Math.round(bonus.atkSpeedPct * 100)}% СКОР. АТК`);
  if (bonus.critPowerPct) bonusParts.push(`+${Math.round(bonus.critPowerPct * 100)}% СИЛА КРИТА`);
  const codex = player.codex || {};
  const allSets = (typeof CODEX_SETS !== 'undefined') ? CODEX_SETS : [];
  const doneTotal = allSets.filter(s => _codexSetDone(s, codex[s.id])).length;
  // Бонусы за число завершённых наборов (CODEX_MILESTONES, shared/definitions.js).
  // Сверху — ближайший порог с полосой прогресса; весь список раскрывается
  // кнопкой, чтобы двенадцать строк не отодвигали сами наборы вниз.
  const _msText = m => [
    m.atk ? `+${m.atk} АТК` : '', m.def ? `+${m.def} ЗАЩ` : '',
    m.hp ? `+${m.hp.toLocaleString('ru-RU')} HP` : '',
    m.atkSpeedPct ? `+${Math.round(m.atkSpeedPct * 100)}% скор. атаки` : '',
    m.critPowerPct ? `+${Math.round(m.critPowerPct * 100)}% силы крита` : '',
  ].filter(Boolean).join(' · ');
  const _ms = (typeof CODEX_MILESTONES !== 'undefined') ? CODEX_MILESTONES : [];
  const _next = _ms.find(m => doneTotal < m.n) || null;
  const _prevN = _next ? ((_ms[_ms.indexOf(_next) - 1] || {}).n || 0) : 0;
  const _pct = _next ? Math.max(0, Math.min(100, Math.round((doneTotal - _prevN) / (_next.n - _prevN) * 100))) : 100;
  const _gotN = _ms.filter(m => doneTotal >= m.n).length;
  const msRows = _ms.map(m => {
    const st = doneTotal >= m.n ? 'done' : (m === _next ? 'next' : 'locked');
    return `<div class="codex-ms-row ${st}">
      <span class="codex-ms-n">${st === 'done' ? '✓' : m.n}</span>
      <span class="codex-ms-txt">${st === 'done' ? `<b>${m.n}</b> · ` : ''}${_msText(m)}</span>
    </div>`;
  }).join('');
  const milestonesHtml = `
    <div class="codex-ms">
      <div class="codex-ms-head">
        <span class="codex-ms-title">Бонусы за наборы</span>
        <span class="codex-ms-count">${_gotN}/${_ms.length}</span>
      </div>
      ${_next ? `
        <div class="codex-ms-next">Следующий: <b>${_next.n} наборов</b> — ${_msText(_next)}</div>
        <div class="codex-ms-bar"><div class="codex-ms-fill" style="width:${_pct}%"></div></div>
        <div class="codex-ms-prog">${doneTotal} / ${_next.n}</div>`
      : `<div class="codex-ms-next">Все бонусы получены!</div>`}
      <button class="codex-ms-toggle" onclick="_codexMsOpen=!_codexMsOpen;renderCodexPanel()">
        ${_codexMsOpen ? 'Скрыть ▴' : 'Все бонусы ▾'}</button>
      ${_codexMsOpen ? `<div class="codex-ms-list">${msRows}</div>` : ''}
    </div>`;

  const filtered = _codexSetsFiltered();
  const shown = filtered.slice(0, _codexShown);
  const rowsHtml = shown.length ? shown.map(_codexSetRowHtml).join('') : `<div class="rating-empty">Ничего не найдено</div>`;
  const moreBtn = filtered.length > _codexShown
    ? `<button class="codex-more-btn" onclick="_codexShowMore()">Показать ещё (${filtered.length - _codexShown})</button>` : '';

  const clsOptions = ['lev', 'deathknight', 'ranger', 'mage', 'warlock', 'runefighter', 'assassin']
    .map(c => `<option value="${c}"${_codexFilters.cls === c ? ' selected' : ''}>${CHAR_DEF[c].name}</option>`).join('');
  const rarityOptions = ['common', 'uncommon', 'rare', 'epic', 'legendary']
    .map(r => `<option value="${r}"${_codexFilters.rarity === r ? ' selected' : ''}>${_RARITY_NAMES[r]}</option>`).join('');

  body.innerHTML = `
    <div class="codex-hint">Каждый набор — 2-5 конкретных предметов (или рун), часто с требованием по заточке. Внесённый предмет расходуется без возврата; бонус набора остаётся навсегда, как только заполнены все его слоты.</div>
    <div class="codex-total">
      <div class="codex-total-label">Бонус кодекса · наборов завершено ${doneTotal}/${allSets.length}</div>
      <div class="codex-total-stats">${bonusParts.length ? bonusParts.join(' &nbsp; ') : '—'}</div>
    </div>
    ${_snowCodexHtml()}
    ${_gemCodexHtml()}
    ${milestonesHtml}
    <div class="codex-toolbar">
      <input id="codex-search-input" class="codex-search" type="text" placeholder="Поиск по названию…"
        value="${_escAttr(_codexFilters.q)}" oninput="_codexSetFilter('q', this.value)">
      <select class="codex-select" onchange="_codexSetFilter('cls', this.value)">
        <option value="all"${_codexFilters.cls === 'all' ? ' selected' : ''}>Все классы</option>
        ${clsOptions}
      </select>
      <select class="codex-select" onchange="_codexSetFilter('kind', this.value)">
        <option value="all"${_codexFilters.kind === 'all' ? ' selected' : ''}>Все наборы</option>
        <option value="gear"${_codexFilters.kind === 'gear' ? ' selected' : ''}>Снаряжение</option>
        <option value="rune"${_codexFilters.kind === 'rune' ? ' selected' : ''}>Руны</option>
      </select>
      <select class="codex-select" onchange="_codexSetFilter('rarity', this.value)">
        <option value="all"${_codexFilters.rarity === 'all' ? ' selected' : ''}>Все редкости</option>
        ${rarityOptions}
      </select>
    </div>
    <div class="codex-status-tabs">
      <button class="codex-status-tab${_codexFilters.status === 'all' ? ' active' : ''}" onclick="_codexSetFilter('status','all')">Все</button>
      <button class="codex-status-tab${_codexFilters.status === 'progress' ? ' active' : ''}" onclick="_codexSetFilter('status','progress')">В процессе</button>
      <button class="codex-status-tab${_codexFilters.status === 'done' ? ' active' : ''}" onclick="_codexSetFilter('status','done')">Завершено</button>
    </div>
    <div class="codex-set-list-meta">Показано ${shown.length} из ${filtered.length}</div>
    <div class="codex-set-list">${rowsHtml}</div>
    ${moreBtn}
  `;

  if (hadFocus) {
    const el = document.getElementById('codex-search-input');
    if (el) { el.focus(); if (caret != null) el.setSelectionRange(caret, caret); }
  }
}

// ─────────────────────────────────────────────────────────
//  PASSIVE SKILL UI
// ─────────────────────────────────────────────────────────
let _activeSkillSubTab = 'active';

function switchSkillTab(tab) {
  _activeSkillSubTab = tab;
  // «Профессия» подсвечивается, когда в ней есть что изучить или улучшить —
  // так же, как подсвечивалась кнопка на экране.
  const profBtn = document.getElementById('skill-prof-btn');
  if (profBtn && typeof _professionHasReady === 'function') profBtn.classList.toggle('ready', !!_professionHasReady());
  const wrapActive  = document.getElementById('skill-active-wrap');
  const wrapPassive = document.getElementById('skill-passive-wrap');
  const btnActive   = document.getElementById('sktab-active');
  const btnPassive  = document.getElementById('sktab-passive');
  if (!wrapActive || !wrapPassive) return;
  const onPassive = tab === 'passive';
  const onTalent  = tab === 'talent';
  const wrapTalent = document.getElementById('skill-talent-wrap');
  wrapActive.style.display  = (onPassive || onTalent) ? 'none' : '';
  wrapPassive.style.display = onPassive ? '' : 'none';
  if (wrapTalent) wrapTalent.style.display = onTalent ? '' : 'none';
  btnActive?.classList.toggle('active', !onPassive && !onTalent);
  btnPassive?.classList.toggle('active', onPassive);
  document.getElementById('sktab-talent')?.classList.toggle('active', onTalent);
  if (onTalent) updateTalentUI(); else if (onPassive) updatePassiveSkillsUI(); else updateSkillsUI();
}

function _passiveBonusText(p, level) {
  if (level <= 0) return null;
  const val = p.perLevel * level;
  if (p.stat === 'hpRegenFlat') return `+${val.toFixed(1)} ${t('hpPerSecSuffix')}`;
  if (p.stat === 'cdrPct') return `-${Math.round(val * 100)}% ${t('skillCdrSuffix')}`;
  const label = {
    atkPct: t('passiveStatAtk'), defPct: t('passiveStatDef'), hpPct: t('passiveStatHp'),
    atkSpeedPct: t('passiveStatAtkSpeed'), moveSpeedPct: t('passiveStatMoveSpeed'), critPowerFlat: t('passiveStatCritPower'),
  }[p.stat] || '';
  return `+${Math.round(val * 100)}% ${label}`;
}

// One book per passive id (shared/definitions.js CRAFT_MATS, id
// "book_pas_<id>") — mirrors _skillBookId/_skillBookDef above exactly.
function _passiveBookId(id) { return passiveBookId(id); }
function _passiveBookDef(id) {
  return CRAFT_MATS.find(m => m.id === _passiveBookId(id));
}

function _passiveCardHtml(p) {
  if (!player) return '';
  const pl = player.passiveLevels || {};
  const level = pl[p.id] || 0;
  const locked = level <= 0;
  const maxed = level >= PASSIVE_MAX_LEVEL;
  const bonusNow  = locked ? null : _passiveBonusText(p, level);
  const bonusNext = (locked || maxed) ? null : _passiveBonusText(p, level + 1);
  const bookId = _passiveBookId(p.id);
  const bookName = (_passiveBookDef(p.id) || {}).name || t('skillBookFallback');
  const bookCount = countMaterial(bookId);

  const dots = Array.from({ length: PASSIVE_MAX_LEVEL }, (_, i) =>
    `<span class="sk-dot${i < level ? ' filled' : ''}"></span>`
  ).join('');

  // Book-framed icon — the passive's own icon nested inside the book glyph,
  // same visual treatment as active skill books.
  const passiveGlyph = `<img src="${p.img}" width="15" height="15" style="image-rendering:pixelated;border-radius:2px;opacity:${locked ? 0.5 : 1}">`;
  const iconEl = `<div style="position:relative;width:26px;height:26px;opacity:${locked ? 0.4 : 1}">
    ${iconHTML('book', 26, locked ? '#645f57' : '#c48a3a')}
    <div style="position:absolute;left:50%;top:46%;transform:translate(-50%,-50%)">${passiveGlyph}</div>
  </div>`;

  let btnLabel, btnAction, btnDisabled;
  if (locked) {
    btnDisabled = bookCount < SKILL_STUDY_COST;
    btnLabel = iconHTML('book', 12, '#e3941d') + ` ${SKILL_STUDY_COST} · ${tVars('studyBtnFmt', { n: bookCount })}`;
    btnAction = `studyPassiveSkill('${p.id}')`;
  } else if (maxed) {
    btnDisabled = true;
    btnLabel = t('maxLbl');
    btnAction = '';
  } else {
    btnDisabled = bookCount < SKILL_UPGRADE_COST;
    btnLabel = iconHTML('book', 12, '#e3941d') + ` ${SKILL_UPGRADE_COST} · ${tVars('upgradeBtnFmt', { pct: Math.round(SKILL_UPGRADE_CHANCE * 100), n: bookCount })}`;
    btnAction = `upgradePassiveSkillWithBook('${p.id}')`;
  }

  return `<div class="skill-upg-card">
    <div class="skill-upg-top">
      <div class="skill-upg-icon" style="position:relative">
        ${iconEl}
        ${locked ? `<div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center">${iconHTML('lock', 15, '#d1ccc5')}</div>` : ''}
      </div>
      <div class="skill-upg-info">
        <div class="skill-upg-name">${p.name}<span class="skill-upg-lvl">${locked ? ' 🔒 ' + t('notStudiedLbl') : maxed ? ' ' + t('maxAbbrev') : ' ' + t('levelAbbrev') + level}</span></div>
        <div class="skill-upg-desc">${p.desc}</div>
        <div class="skill-upg-type">${locked ? bookName : ''}</div>
      </div>
    </div>
    ${!locked ? `<div class="sk-dots">${dots}</div>` : ''}
    ${!locked ? `<div class="sk-bonus-row">
      ${bonusNow ? `<span class="sk-bonus-now">${bonusNow}</span>` : ''}
      ${bonusNext ? `<span class="sk-bonus-next">→ ${bonusNext}</span>` : ''}
    </div>` : ''}
    <button class="skill-upg-btn${btnDisabled ? ' disabled' : ''}" onclick="${btnAction}">${btnLabel}</button>
  </div>`;
}

function updatePassiveSkillsUI() {
  const el = document.getElementById('passive-skill-panel');
  if (!el || !player) return;
  const classDef = PASSIVE_CLASS_DEF[player.type] || [];

  el.innerHTML = `
    <div class="skill-upg-header">
      <span>${iconHTML('book', 13, '#e3941d')} ${t('passiveBooksHdr')}</span>
      <span class="skill-upg-hint">${tVars('studyUpgradeHintFmt', { a: SKILL_STUDY_COST, b: SKILL_UPGRADE_COST, c: Math.round(SKILL_UPGRADE_CHANCE * 100) })}</span>
    </div>
    <div class="sec-title">${tVars('classPassivesFmt', { cls: CHAR_DEF[player.type]?.name || '' })}</div>
    ${classDef.map(_passiveCardHtml).join('')}
    <div class="sec-title" style="margin-top:14px">${t('commonPassivesHdr')}</div>
    ${PASSIVE_COMMON_DEF.map(_passiveCardHtml).join('')}
    ${_skinPassiveCardHtml()}
    ${_wskinPassiveCardsHtml()}
  `;
}

function studyPassiveSkill(id) {
  if (!player) return;
  if (!passiveDefById(player.type, id)) return;
  if (((player.passiveLevels || {})[id] || 0) > 0) return;   // already studied
  if (countMaterial(_passiveBookId(id)) < SKILL_STUDY_COST) {
    dmgNum(player.x, player.y - 30, t('needPassiveBookToast'), '#f17e8b');
    return;
  }
  netLearnPassive(id);
}

function upgradePassiveSkillWithBook(id) {
  if (!player) return;
  if (!passiveDefById(player.type, id)) return;
  const lvl = (player.passiveLevels || {})[id] || 0;
  if (lvl <= 0) { dmgNum(player.x, player.y - 30, t('studyPassiveFirstToast'), '#f17e8b'); return; }
  if (lvl >= PASSIVE_MAX_LEVEL) return;
  if (countMaterial(_passiveBookId(id)) < SKILL_UPGRADE_COST) {
    dmgNum(player.x, player.y - 30, tVars('needNPassiveBooksFmt', { n: SKILL_UPGRADE_COST }), '#f17e8b');
    return;
  }
  netUpgradePassive(id);
}

// ─────────────────────────────────────────────────────────
//  TALENT TREE UI (shared/definitions.js TALENT_TREES)
// ─────────────────────────────────────────────────────────
// Три ветки колонками, ярусы сверху вниз, ключевой узел внизу. Нажатие на
// узел только выбирает его — очко таланта редкое, поэтому трата идёт отдельной
// кнопкой под деревом, где видно, что именно даст узел.
let _talentSel = null;

function _talentName(ru) {
  if (typeof currentLang === 'undefined' || currentLang === 'ru') return ru;
  const e = (typeof I18N_TALENTS !== 'undefined') && I18N_TALENTS[ru];
  return (e && e[currentLang]) || ru;
}

function _talentStatShort(stat) {
  return t({
    atkPct: 'tlStatAtk', defPct: 'tlStatDef', hpPct: 'tlStatHp', atkSpeedPct: 'tlStatAtkSpd',
    moveSpeedPct: 'tlStatMove', critPowerFlat: 'tlStatCrit', cdrPct: 'tlStatCdr', hpRegenFlat: 'tlStatRegen',
    critChance: 'tlStatCritCh', skillPct: 'tlStatSkill', pvpAtkPct: 'tlStatPvpAtk', pvpDefPct: 'tlStatPvpDef',
    xpPct: 'tlStatXp', dropPct: 'tlStatDrop',
  }[stat] || 'tlStatAtk');
}

function _talentValText(stat, v) {
  const sign = v < 0 ? '−' : '+';
  const a = Math.abs(v);
  if (stat === 'hpRegenFlat') return `${sign}${+a.toFixed(1)}`;
  return `${sign}${+(a * 100).toFixed(1)}%`;
}

function _talentEffectText(nd, ranks) {
  if (nd.bonus) {
    return Object.entries(nd.bonus).map(([k, v]) =>
      `<span style="color:${v < 0 ? '#f17e8b' : '#8fe08f'}">${_talentValText(k, v)} ${_talentStatShort(k)}</span>`).join(', ');
  }
  return `${_talentValText(nd.stat, nd.per * Math.max(1, ranks))} ${_talentStatShort(nd.stat)}`;
}

function updateTalentUI() {
  const el = document.getElementById('talent-panel');
  if (!el || !player) return;
  const cls = player.type;
  const tree = (typeof TALENT_TREES !== 'undefined') && TALENT_TREES[cls];
  if (!tree) { el.innerHTML = ''; return; }
  const tl = player.talents || {};
  const points = countMaterial('talent_point');
  const scrolls = countMaterial('talent_reset_scroll');
  const spent = talentSpent(tl, cls);
  if (_talentSel && !talentNode(_talentSel)) _talentSel = null;

  const circle = _talentCircleSVG(tree, tl, cls, points);
  // innerHTML ниже пересоздаёт прокрутку — запоминаем, где был игрок.
  const oldSc = document.getElementById('tl-scroll');
  const keep = oldSc && oldSc.dataset.z === String(_talentZoom) ? { l: oldSc.scrollLeft, t: oldSc.scrollTop } : null;
  const legend = tree.map((b, bi) => `<div class="tl-leg" style="--c:${_TL_COLORS[b.id]}">
      <i></i><b>${_talentName(b.name)}</b><span>${talentBranchSpent(tl, cls, b.id)}</span></div>`).join('');

  let detail = `<div class="tl-detail tl-hint">${t('talentPickHint')}</div>`;
  if (_talentSel) {
    const info = talentNode(_talentSel);
    const nd = info.node;
    const r = tl[nd.id] || 0;
    const why = talentCanLearn(tl, cls, nd.id);
    const now = r > 0 ? _talentEffectText(nd, r) : '—';
    const next = r < nd.max ? _talentEffectText(nd, r + 1) : null;
    let btn;
    if (why === 'maxed') btn = `<button class="skill-upg-btn disabled">${t('maxLbl')}</button>`;
    else if (why === 'locked') btn = `<button class="skill-upg-btn disabled">🔒 ${tVars('talentLockedFmt', { n: talentTierNeed(nd.tier) })}</button>`;
    else btn = `<button class="skill-upg-btn${points < 1 ? ' disabled' : ''}" onclick="talentLearnSel()"><img src="/images/material/talent_point.png" width="16" height="16" style="image-rendering:pixelated;vertical-align:-3px"> ${tVars('talentLearnBtnFmt', { n: points })}</button>`;
    detail = `<div class="tl-detail">
      <div class="tl-detail-name"><img src="${_talentImg(nd, info.branch)}" width="26" height="26" style="image-rendering:pixelated;vertical-align:-7px;margin-right:4px">${nd.keystone ? _talentName(nd.name) : nd.notable ? t('talentNotableLbl') : _talentStatShort(nd.stat)} <span>${r}/${nd.max}</span></div>
      ${nd.bonus ? `<div class="tl-detail-row">${t(nd.keystone ? 'talentKeystoneLbl' : 'talentNotableLbl')}: ${_talentEffectText(nd, 1)}</div>`
        : `<div class="tl-detail-row">${t('talentNowLbl')}: ${now}${next ? ` <span class="sk-bonus-next">→ ${next}</span>` : ''}</div>`}
      ${btn}
    </div>`;
  }

  el.innerHTML = `
    <div class="skill-upg-header">
      <span><img src="/images/material/talent_point.png" width="18" height="18" style="image-rendering:pixelated;vertical-align:-4px"> ${tVars('talentPointsFmt', { n: points })}</span>
      <span class="skill-upg-hint">${tVars('talentSpentFmt', { n: spent })}</span>
    </div>
    <div class="tl-rules">${tVars('talentRulesFmt', { lvl: TALENT_DROP_MIN_LEVEL, step: TALENT_TIER_STEP })}</div>
    <div class="tl-legend">${legend}</div>
    <div class="tl-circle-wrap">
      <div class="tl-circle" id="tl-scroll">${circle}</div>
      <button class="tl-zoom" onclick="_talentToggleZoom()">🔍 ${t(_talentZoom === 2 ? 'talentZoomOut' : 'talentZoomIn')}</button>
    </div>
    ${detail}
    <button class="skill-upg-btn tl-reset${scrolls < 1 || spent < 1 ? ' disabled' : ''}" onclick="talentResetAsk()"><img src="/images/material/talent_reset_scroll.png" width="18" height="18" style="image-rendering:pixelated;vertical-align:-4px"> ${tVars('talentResetBtnFmt', { n: scrolls })}</button>
  `;
  const sc = document.getElementById('tl-scroll');
  if (sc) {
    sc.dataset.z = String(_talentZoom);
    if (keep) { sc.scrollLeft = keep.l; sc.scrollTop = keep.t; }
    else _talentCenter(sc, 0);
  }
}

// ── круговое дерево ──
// Центр — медальон с очками; ветки расходятся по 120° (ярость вверх, защита
// влево-вниз, буря вправо-вниз). Ярус = кольцо, развилка = две дорожки по
// обе стороны луча ветки. Связи — по соседним ярусам ветки с |Δcol| ≤ 1.
const _TL_COLORS = { fury: '#e8553e', guard: '#4f9be8', storm: '#a774ef' };
const _TL_ANGLE  = { fury: -90, guard: 150, storm: 30 };
// Радиус яруса: 15 ярусов узлов + ключевой — круг большой (viewBox ±480),
// поэтому он в прокрутке и с переключателем масштаба (_talentZoom).
// Вокруг ярусов с особыми талантами (5 и 10) — лишний зазор: у них оправа шире.
function _tlR(tier) {
  if (!tier) return 0;
  return 44 + tier * 28 + 7 * ((tier >= 5) + (tier >= 6) + (tier >= 10) + (tier >= 11));
}
const _TL_RIM = 552;
// Лёгкая закрутка веток по ходу часовой — «галактика» из трёх рукавов.
const _TL_TWIST = 1.3;
let _talentZoom = 2;
const _TL_ICON = {
  atkPct: 'sword', defPct: 'shield', hpPct: 'heart', atkSpeedPct: 'lightning',
  moveSpeedPct: 'run', critPowerFlat: 'crosshair', cdrPct: 'hourglass', hpRegenFlat: 'hpPlus',
};
const _TL_KS_ICON = { fury: 'flame', guard: 'castle', storm: 'wind' };
// Пиксельные иконки узлов (images/talents/*.png) — из набора «496 pixel art
// icons for medieval/fantasy RPG», Henrique Lazarini (7Soul1), CC0.
function _talentImg(nd, branch) {
  return `/images/talents/${nd.keystone ? 'ks_' + branch : nd.notable ? 'nt_' + branch : nd.stat}.png`;
}

function _tlPolar(branch, tier, col) {
  const r = _tlR(tier);
  const a = (_TL_ANGLE[branch] + tier * _TL_TWIST) * Math.PI / 180 + (r ? col * 33 / r : 0);
  return { x: r * Math.cos(a), y: r * Math.sin(a), r, a };
}

// Изогнутая связь: интерполяция в полярных координатах, так дорожки
// развилки расходятся дугой, а не прямой.
function _tlEdgePath(p, q) {
  const pts = [];
  for (let k = 0; k <= 8; k++) {
    const u = k / 8, r = p.r + (q.r - p.r) * u, a = p.a + (q.a - p.a) * u;
    pts.push(`${(r * Math.cos(a)).toFixed(1)},${(r * Math.sin(a)).toFixed(1)}`);
  }
  return 'M' + pts.join(' L');
}

function _tlIcon(name, x, y, size, color) {
  const p = (typeof ICON_SVG !== 'undefined') && ICON_SVG[name];
  if (!p) return '';
  return `<svg x="${x - size / 2}" y="${y - size / 2}" width="${size}" height="${size}" viewBox="0 0 24 24" stroke="${color}" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round" pointer-events="none">${p}</svg>`;
}

function _talentCircleSVG(tree, tl, cls, points) {
  const defs = [`<radialGradient id="tlBg" cx="0" cy="0" r="${_TL_RIM}" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#2a1a33"/><stop offset="0.7" stop-color="#160e1b"/><stop offset="1" stop-color="#0d0910"/></radialGradient>
    <filter id="tlGlow" x="-80%" y="-80%" width="260%" height="260%"><feGaussianBlur stdDeviation="3.2" result="b"/>
      <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>`];
  const back = [], edges = [], nodes = [];
  const RIM = _TL_RIM;
  back.push(`<circle r="${RIM}" fill="url(#tlBg)" stroke="#5a3d2a" stroke-width="3"/>`);
  back.push(`<circle r="${RIM - 8}" fill="none" stroke="#3a2a1f" stroke-width="1.5"/>`);
  // Насечки по ободу.
  for (let k = 0; k < 120; k++) {
    const a = k * 3 * Math.PI / 180, r1 = k % 5 ? RIM - 6 : RIM - 13;
    back.push(`<line x1="${(r1 * Math.cos(a)).toFixed(1)}" y1="${(r1 * Math.sin(a)).toFixed(1)}" x2="${((RIM - 1) * Math.cos(a)).toFixed(1)}" y2="${((RIM - 1) * Math.sin(a)).toFixed(1)}" stroke="#6b4a30" stroke-width="1.5"/>`);
  }
  // Кольца на границах узора (ярусы 1, 6, 11) и перед ключевыми.
  for (const t of [1, 6, 11, TALENT_TIERS]) back.push(`<circle r="${_tlR(t)}" fill="none" stroke="#3a2a40" stroke-width="1.5" stroke-dasharray="3 6"/>`);

  for (const b of tree) {
    const color = _TL_COLORS[b.id];
    const base = _TL_ANGLE[b.id] * Math.PI / 180;
    // Сектор ветки — лёгкая подсветка её цветом.
    defs.push(`<radialGradient id="tlSec_${b.id}" cx="0" cy="0" r="${RIM}" gradientUnits="userSpaceOnUse">
      <stop offset="0.1" stop-color="${color}" stop-opacity="0.16"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient>`);
    const a0 = base - Math.PI / 3 + 0.06, a1 = base + Math.PI / 3 - 0.06, R = RIM - 16;
    back.push(`<path d="M0,0 L${(R * Math.cos(a0)).toFixed(1)},${(R * Math.sin(a0)).toFixed(1)} A${R},${R} 0 0 1 ${(R * Math.cos(a1)).toFixed(1)},${(R * Math.sin(a1)).toFixed(1)} Z" fill="url(#tlSec_${b.id})"/>`);

    const pos = {};
    for (const nd of b.nodes) pos[nd.id] = _tlPolar(b.id, nd.tier, nd.col || 0);
    const center = { x: 0, y: 0, r: 30, a: base };
    for (const nd of b.nodes) {
      const r = tl[nd.id] || 0;
      const parents = nd.tier === 1 ? [null] : b.nodes.filter(x => x.tier === nd.tier - 1 && Math.abs((x.col || 0) - (nd.col || 0)) <= 1);
      for (const par of parents) {
        const from = par ? pos[par.id] : center;
        const lit = r > 0 && (!par || (tl[par.id] || 0) > 0);
        edges.push(`<path d="${_tlEdgePath(from, pos[nd.id])}" fill="none" stroke="${lit ? color : '#3d2d40'}" stroke-width="${lit ? 3.2 : 2}" stroke-linecap="round"${lit ? ' filter="url(#tlGlow)"' : ''}/>`);
      }
    }
    for (const nd of b.nodes) {
      const p = pos[nd.id], r = tl[nd.id] || 0;
      const why = talentCanLearn(tl, cls, nd.id);
      const locked = r === 0 && why === 'locked';
      const ready = !why && points > 0;
      const sel = _talentSel === nd.id;
      const R = nd.keystone ? 19 : nd.notable ? 16 : 13;
      const fill = r > 0 ? color : '#1d1420';
      const stroke = locked ? '#3d2d40' : (r > 0 ? '#f3d9a0' : color);
      const ic = _talentImg(nd, b.id);
      const icColor = r > 0 ? '#fff6e0' : (locked ? '#5b4a5e' : '#d9c9b0');
      let g = `<g class="tl-n${ready ? ' ready' : ''}" onclick="_talentSelect('${nd.id}')" style="cursor:pointer">`;
      g += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${R + 5}" fill="transparent"/>`;
      if (sel) g += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${R + 4.5}" fill="none" stroke="#8fd0ff" stroke-width="2"/>`;
      if (ready) g += `<circle class="tl-pulse" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${R + 2}" fill="none" stroke="${color}" stroke-width="2"/>`;
      if (nd.keystone) {
        // Ключевой — ромб-оправа вокруг круга.
        const d = R + 5;
        g += `<path d="M${p.x.toFixed(1)},${(p.y - d).toFixed(1)} L${(p.x + d).toFixed(1)},${p.y.toFixed(1)} L${p.x.toFixed(1)},${(p.y + d).toFixed(1)} L${(p.x - d).toFixed(1)},${p.y.toFixed(1)} Z" transform="rotate(${_TL_ANGLE[b.id] + 90} ${p.x.toFixed(1)} ${p.y.toFixed(1)})" fill="#120c15" stroke="${locked ? '#3d2d40' : '#e3c56d'}" stroke-width="1.6"${r > 0 ? ' filter="url(#tlGlow)"' : ''}/>`;
      }
      g += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${R}" fill="${fill}" fill-opacity="${r > 0 ? 0.9 : 1}" stroke="${stroke}" stroke-width="${r > 0 ? 2 : 1.5}"${r > 0 ? ' filter="url(#tlGlow)"' : ''}/>`;
      // Кольцо ранга: доля r/max дугой по ободу узла.
      if (nd.notable) {
        // Особый — серебряная восьмиугольная оправа.
        const d = R + 4, pts = [];
        for (let k = 0; k < 8; k++) { const a = (k * 45 + 22.5) * Math.PI / 180; pts.push(`${(p.x + d * Math.cos(a)).toFixed(1)},${(p.y + d * Math.sin(a)).toFixed(1)}`); }
        g += `<polygon points="${pts.join(' ')}" fill="#120c15" stroke="${locked ? '#3d2d40' : '#cfd8e6'}" stroke-width="1.6"${r > 0 ? ' filter="url(#tlGlow)"' : ''}/>`;
      }
      if (!nd.bonus && r > 0 && r < nd.max) {
        const C = 2 * Math.PI * (R + 2.5);
        g += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${R + 2.5}" fill="none" stroke="#f3d9a0" stroke-width="2" stroke-dasharray="${(C * r / nd.max).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 ${p.x.toFixed(1)} ${p.y.toFixed(1)})"/>`;
      }
      // Пиксельная иконка узла: у закрытого — тусклая и серая, у открытого,
      // но не изученного — приглушённая, у изученного — в полную силу.
      const isz = nd.keystone ? 30 : nd.notable ? 25 : 21;
      g += `<image href="${ic}" x="${(p.x - isz / 2).toFixed(1)}" y="${(p.y - isz / 2).toFixed(1)}" width="${isz}" height="${isz}" class="tl-img${locked ? ' off' : (r > 0 ? '' : ' dim')}" pointer-events="none"/>`;
      if (!nd.bonus) g += `<text x="${(p.x + R * 0.75).toFixed(1)}" y="${(p.y + R + 1).toFixed(1)}" class="tl-rk${r >= nd.max ? ' full' : ''}">${locked ? '' : r}</text>`;
      g += '</g>';
      nodes.push(g);
    }
  }
  // Медальон в центре: очки таланта.
  const mid = `<circle r="31" fill="#1a1020" stroke="#e3c56d" stroke-width="2.5" filter="url(#tlGlow)"/>
    <circle r="25" fill="none" stroke="#6b4a30" stroke-width="1"/>
    <image href="/images/material/talent_point.png" x="-12" y="-22" width="24" height="24" style="image-rendering:pixelated"/>
    <text y="15" class="tl-mid">${points}</text>`;
  const V = RIM + 6;
  return `<svg viewBox="${-V} ${-V} ${2 * V} ${2 * V}" class="tl-svg" style="width:${_talentZoom === 2 ? 1040 : 100}${_talentZoom === 2 ? 'px' : '%'}"><defs>${defs.join('')}</defs>${back.join('')}${edges.join('')}${nodes.join('')}${mid}</svg>`;
}

// В центр круга. Панель могла ещё не получить размер (вкладка открывается
// анимацией) — тогда пробуем ещё несколько раз.
function _talentCenter(sc, tries) {
  if (!sc.isConnected) return;
  if (!sc.clientWidth && tries < 20) { setTimeout(() => _talentCenter(sc, tries + 1), 60); return; }
  sc.scrollLeft = (sc.scrollWidth - sc.clientWidth) / 2;
  sc.scrollTop = (sc.scrollHeight - sc.clientHeight) / 2;
}

function _talentToggleZoom() { _talentZoom = _talentZoom === 2 ? 1 : 2; updateTalentUI(); }

function _talentSelect(id) { _talentSel = id; updateTalentUI(); }

function talentLearnSel() {
  if (!player || !_talentSel) return;
  if (countMaterial('talent_point') < 1) { dmgNum(player.x, player.y - 30, t('talentNoPointToast'), '#f17e8b'); return; }
  if (talentCanLearn(player.talents || {}, player.type, _talentSel)) return;
  netTalentLearn(_talentSel);
}

function talentResetAsk() {
  if (!player) return;
  if (countMaterial('talent_reset_scroll') < 1) { dmgNum(player.x, player.y - 30, t('talentNoScrollToast'), '#f17e8b'); return; }
  if (talentSpent(player.talents || {}, player.type) < 1) return;
  _showConfirmModal(t('talentResetConfirm'), () => netTalentReset(), t('talentResetShortBtn'));
}

// Which location (hub or one of the 4 corridor arms) the player is currently
// in, as a tile bounding box — so the "Мир" map only ever draws that one
// location instead of the whole world (hub + all 4 arms stacked end to end).
// Uses the player's Y position against each arm's own room-derived Y range
// rather than requiring the player stand inside a specific room rectangle,
// since most play happens in the connecting corridor between rooms.
function _currentLocationBounds() {
  if (!dungeon || !dungeon.rooms) return null;
  const margin = 6;
  const sz = dungeon.safeZone;
  if (sz && player.x >= sz.x1 && player.x <= sz.x2 && player.y >= sz.y1 && player.y <= sz.y2) {
    return {
      tx0: Math.max(0, Math.floor(sz.x1 / TILE) - margin),
      ty0: Math.max(0, Math.floor(sz.y1 / TILE) - margin),
      tx1: Math.min(dungeon.w - 1, Math.ceil(sz.x2 / TILE) + margin),
      ty1: Math.min(dungeon.h - 1, Math.ceil(sz.y2 / TILE) + margin),
    };
  }
  // Подземелье's own class zone floor — the whole floor IS the zone (no
  // hub/corridor mixed onto it the way farmHigh/farmZone share their grid),
  // so there's no `bounds` sub-object to check the way the namedZones list
  // below needs: dungeonZone alone (generateDungeonZone, server/game/
  // dungeon.js) is enough to both name it and cover it entirely.
  // Трон LIBERTY🗽 — вся карта одна локация (generateThrone).
  if (dungeon.throne) return { tx0: 0, ty0: 0, tx1: dungeon.w - 1, ty1: dungeon.h - 1, zoneLabel: 'throneLbl' };
  if (dungeon.dungeonZone) {
    // Общая локация ('all'): класс свитка — у спота, где стоит игрок.
    const _dr = dungeon.dungeonZone === 'all' && typeof _getRoomAt === 'function' ? _getRoomAt(player.x, player.y) : null;
    return {
      tx0: 0, ty0: 0, tx1: dungeon.w - 1, ty1: dungeon.h - 1,
      zoneLabel: 'dungeonLbl', dungeonClass: (_dr && _dr.dungeonClass) || dungeon.dungeonZone,
    };
  }
  // Sealed zones that carry their own tile-space `bounds` (Фарм-зона, Война
  // гильдий, Кровавая Башня — see their dungeon.js entries). Checked by raw
  // tile bounds rather than _getRoomAt's room-only lookup, so standing in a
  // zone's connecting corridor (not inside one of its rooms) still resolves
  // here instead of falling through to the whole-map fallback below — this
  // was the actual bug: a Фарм-зона player between rooms had no `arm` match
  // (farmZone isn't one of ARM_NAMES) and no room hit either, so every path
  // above missed and the "shouldn't normally happen" fallback fired for
  // completely normal play. zoneLabel lets drawMapPanel's status line reuse
  // this same detection instead of re-deriving it.
  const px = player.x / TILE, py = player.y / TILE;
  // Сезонное крыло приходит под тем же полем `farmZone` (та же зона, те же
  // монстры, та же палитра плитки) и отличается флагом seasonWing — им и
  // отличается подпись места, иначе игрок в крыле читал бы «Фарм зона» и не
  // понимал, в какой из двух половин стоит.
  const namedZones = [
    { z: dungeon.farmZone, zoneLabel: dungeon.farmZone && dungeon.farmZone.seasonWing ? 'farmSeasonLbl' : 'farmZoneLbl' },
    { z: dungeon.farmHigh, zoneLabel: dungeon.farmHigh && dungeon.farmHigh.seasonWing ? 'farmHighSeasonLbl' : 'farmHighLbl' },
    { z: dungeon.openWorld, zoneLabel: dungeon.openWorld && dungeon.openWorld.abyss ? 'abyssLbl' : 'worldLbl' },
    { z: dungeon.farmZone2, zoneLabel: dungeon.farmZone2 && dungeon.farmZone2.seasonWing ? 'farm2sTab' : 'farm2Tab' },
    { z: dungeon.guildWar, zoneLabel: 'guildWarLbl' },
    { z: dungeon.race10,   zoneLabel: 'race10ArenaLbl' },
  ];
  for (const { z, zoneLabel } of namedZones) {
    const zb = z && z.bounds;
    if (!zb || px < zb.x0 || px > zb.x1 || py < zb.y0 || py > zb.y1) continue;
    return {
      tx0: Math.max(0, zb.x0 - margin), ty0: Math.max(0, zb.y0 - margin),
      tx1: Math.min(dungeon.w - 1, zb.x1 + margin), ty1: Math.min(dungeon.h - 1, zb.y1 + margin),
      zoneLabel,
    };
  }
  const playerTy = player.y / TILE;
  for (const dir of ARM_NAMES) {
    const armRooms = dungeon.rooms.filter(r => r.arm === dir);
    if (!armRooms.length) continue;
    const minTy = Math.min(...armRooms.map(r => r.by1));
    const maxTy = Math.max(...armRooms.map(r => r.by2));
    if (playerTy < minTy - margin || playerTy > maxTy + margin) continue;
    const minTx = Math.min(...armRooms.map(r => r.bx1));
    const maxTx = Math.max(...armRooms.map(r => r.bx2));
    // Include the arm's own entrance point so its corridor lead-in (between
    // the teleport pad and the first room pair) never gets clipped off.
    const entry = (dungeon.armEntries || []).find(e => e.dir === dir);
    const entryTx = entry ? entry.x / TILE : minTx;
    return {
      tx0: Math.max(0, Math.floor(Math.min(minTx, entryTx)) - margin),
      ty0: Math.max(0, minTy - margin),
      tx1: Math.min(dungeon.w - 1, maxTx + margin),
      ty1: Math.min(dungeon.h - 1, maxTy + margin),
    };
  }
  // Shouldn't normally happen (hub + 4 arms should cover every reachable Y) —
  // fall back to the whole map rather than drawing nothing.
  return { tx0: 0, ty0: 0, tx1: dungeon.w - 1, ty1: dungeon.h - 1 };
}

function drawMapPanel() {
  if (!dungeon || !player) return;
  // Заголовок вкладки: в Мире — «Карта мира», везде ещё — как был.
  const _mt = document.querySelector('#panel-map [data-i18n="mapPanelTitle"]');
  if (_mt) _mt.textContent = t(dungeon.openWorld ? (dungeon.openWorld.abyss ? 'abyssMapTitle' : 'worldMapTitle') : 'mapPanelTitle');
  if (dungeon.openWorld && typeof worldMapCanvas === 'function' && worldMapCanvas()) { drawWorldMapPanel(); return; }
  const th = getTheme(dungeonLvl);
  const mc = document.getElementById('map-canvas');
  const panel = document.getElementById('panel-map');
  const pw = panel.clientWidth;
  const ph = Math.max(180, Math.floor((panel.clientHeight - 240) * 0.85));
  // Холст — в разрешении экрана: картинка локации на телефоне иначе мылится.
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  mc.width = Math.round(pw * dpr); mc.height = Math.round(ph * dpr);
  mc.style.width = pw + 'px'; mc.style.height = ph + 'px';
  const mx2 = mc.getContext('2d');
  mx2.setTransform(dpr, 0, 0, dpr, 0, 0);
  const b = _currentLocationBounds() || { tx0: 0, ty0: 0, tx1: dungeon.w - 1, ty1: dungeon.h - 1 };
  const bw = b.tx1 - b.tx0 + 1, bh = b.ty1 - b.ty0 + 1;
  const sc = Math.min((pw - 20) / bw, (ph - 10) / bh);
  const ox = (pw - bw * sc) / 2, oy = 8;
  const wx = tx => ox + (tx - b.tx0) * sc, wy = ty => oy + (ty - b.ty0) * sc;
  mx2.fillStyle = '#070604'; mx2.fillRect(0, 0, pw, ph);
  // Нарисованная в Blender локация (js/loc-bake.js) — её настоящая картинка;
  // иначе (или пока грузится) — силуэт пола.
  const _lo = typeof locBakeLo === 'function' ? locBakeLo() : null;
  if (_lo) {
    const P = _LOC_LO;
    mx2.imageSmoothingEnabled = true;
    mx2.save();
    mx2.beginPath(); mx2.roundRect ? mx2.roundRect(ox, oy, bw * sc, bh * sc, 8) : mx2.rect(ox, oy, bw * sc, bh * sc); mx2.clip();
    mx2.filter = locBakeMapFilter();
    mx2.drawImage(_lo, b.tx0 * P, b.ty0 * P, bw * P, bh * P, ox, oy, bw * sc, bh * sc);
    mx2.filter = 'none';
    mx2.restore();
  } else for (let ty = b.ty0; ty <= b.ty1; ty++) {
    for (let tx = b.tx0; tx <= b.tx1; tx++) {
      const t = dungeon.grid[ty][tx]; if (t === WALL) continue;
      mx2.fillStyle = th.mmFloor;
      mx2.fillRect(wx(tx), wy(ty), Math.max(1, sc - 0.5), Math.max(1, sc - 0.5));
    }
  }
  mx2.fillStyle = '#79dc23';
  mx2.beginPath(); mx2.arc(wx(player.x / TILE), wy(player.y / TILE), Math.max(2, sc * 0.7), 0, Math.PI * 2); mx2.fill();
  // There is no offline mode in this game — serverEnemies is the only enemy
  // list that ever exists. The old `: enemies` fallback below referenced a
  // global that was never declared anywhere; it silently never ran while the
  // socket stayed connected, but any real disconnect (a backgrounded tab
  // losing its connection, a network blip) hit it immediately and threw a
  // ReferenceError out of render() — which is called from the
  // requestAnimationFrame loop, so the throw skipped the loop's own
  // rAF(loop) call at the end and froze the entire game, permanently, even
  // after the socket reconnected moments later.
  const inBounds = (x, y) => {
    const tx = x / TILE, ty = y / TILE;
    return tx >= b.tx0 && tx <= b.tx1 && ty >= b.ty0 && ty <= b.ty1;
  };
  // Bosses still come from serverEnemies — they're streamed from anywhere on
  // the map, unlike regular monsters, so their skulls stay accurate.
  const aliveEnemies = serverEnemies.filter(e => (e.hp || 0) > 0 && inBounds(e.x, e.y));
  // Regular monsters come from the panel's own coarse feed instead: this view
  // spans a whole arm, far more than the radius serverEnemies now covers.
  // Until the first batch lands (it's requested when the panel opens), fall
  // back to the nearby ones so the map is never momentarily empty.
  const _dotR = Math.max(1.5, sc * 0.5);
  mx2.fillStyle = '#e9364b';
  mx2.beginPath();
  if (_mapBlips) {
    for (let i = 0; i < _mapBlips.length; i += 2) {
      const tx = _mapBlips[i], ty = _mapBlips[i + 1];
      if (tx < b.tx0 || tx > b.tx1 || ty < b.ty0 || ty > b.ty1) continue;
      mx2.moveTo(wx(tx) + _dotR, wy(ty));
      mx2.arc(wx(tx), wy(ty), _dotR, 0, Math.PI * 2);
    }
  } else {
    aliveEnemies.forEach(e => {
      if (e.isBoss) return;
      mx2.moveTo(wx(e.x / TILE) + _dotR, wy(e.y / TILE));
      mx2.arc(wx(e.x / TILE), wy(e.y / TILE), _dotR, 0, Math.PI * 2);
    });
  }
  mx2.fill();
  // Boss skull icon on map
  const _bossIconSz = Math.max(10, Math.round(sc * 4));
  mx2.font = `${_bossIconSz}px serif`;
  mx2.textAlign = 'center'; mx2.textBaseline = 'middle';
  aliveEnemies.forEach(e => {
    if (!e.isBoss) return;
    mx2.fillText('💀', wx(e.x / TILE), wy(e.y / TILE));
  });
  // NPC blips on map
  mx2.fillStyle = '#e69419';
  mx2.beginPath();
  npcs.filter(n => inBounds(n.x, n.y)).forEach(n => {
    mx2.moveTo(wx(n.x / TILE) + Math.max(2, sc * 0.7), wy(n.y / TILE));
    mx2.arc(wx(n.x / TILE), wy(n.y / TILE), Math.max(2, sc * 0.7), 0, Math.PI * 2);
  });
  mx2.fill();
  const _pRoom = (typeof _getRoomAt === 'function') ? _getRoomAt(player.x, player.y) : null;
  // _armLabel/_ARM_LABEL (js/game.js) only return the bare adjective (e.g.
  // "left") — corridorSuffix is appended at each call site instead of baked
  // into the shared helper, matching how enteredCorridorToast's own template
  // already does it. b.zoneLabel (set by _currentLocationBounds for Фарм-
  // зона/Guild War/race10) takes priority — _pRoom.arm can be 'farmZone',
  // which isn't one of ARM_NAMES and would otherwise reach _armLabel with a
  // key it doesn't know.
  const _locLabel = b.zoneLabel ? t(b.zoneLabel)
    : (_pRoom?.arm && ARM_NAMES.includes(_pRoom.arm)) ? (_armLabel(_pRoom.arm) + ' ' + t('corridorSuffix') + ' · ' + t('levelAbbrev') + ' ' + _pRoom.monsterLvl)
    : t('centralHall');
  document.getElementById('map-status').textContent =
    _locLabel + ' · ' + tVars('enemiesCountFmt', { n: aliveEnemies.length });
}

// ── Карта Мира ──────────────────────────────────────────────────────────────
// Вместо сетки «пол/стена» — картинка местности (worldMapCanvas, js/zones.js)
// целиком, в рамке, и поверх неё то, ради чего на карту смотрят: споты с
// именами и уровнями в цвете яруса, трон Владыки (жив или когда вернётся),
// вход, игрок, монстры и другие игроки. Холст — в разрешении экрана, иначе
// подписи на телефоне расплываются.
function drawWorldMapPanel() {
  // Нарисованная в Blender местность (js/loc-bake.js), пока не загрузилась —
  // схема местности.
  const img = (typeof locBakeLo === 'function' && locBakeLo()) || worldMapCanvas();
  const mc = document.getElementById('map-canvas');
  const panel = document.getElementById('panel-map');
  const pw = panel.clientWidth;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const pad = 10, legendH = 30;
  const mapW = pw - pad * 2, sc = mapW / dungeon.w, mapH = dungeon.h * sc;
  const ph = Math.ceil(mapH + pad * 2 + legendH);
  mc.width = Math.round(pw * dpr); mc.height = Math.round(ph * dpr);
  mc.style.width = pw + 'px'; mc.style.height = ph + 'px';
  const c = mc.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.fillStyle = '#100d11'; c.fillRect(0, 0, pw, ph);
  const wx = tx => pad + tx * sc, wy = ty => pad + ty * sc;

  // рамка и сама местность
  const rr = (x, y, w, h, r) => {
    c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  };
  c.save();
  rr(pad, pad, mapW, mapH, 10); c.clip();
  c.imageSmoothingEnabled = true;
  // Рендер локации тёмный, как ночь в игре: на карте его чуть осветлить.
  const _baked = typeof locBakeLo === 'function' && img === locBakeLo();
  if (_baked) c.filter = locBakeMapFilter();
  c.drawImage(img, pad, pad, mapW, mapH);
  c.filter = 'none';

  // споты: круг яруса и пунктир по краю
  const spots = dungeon.openWorld.spots || [];
  for (const sp of spots) {
    const col = _WORLD_TIER_COLOR[sp.tier] || '#fff';
    const x = wx(sp.x / TILE), y = wy(sp.y / TILE), r = (sp.r / TILE + 1.5) * sc;
    c.fillStyle = col + '30';
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
    c.setLineDash([4, 3]); c.lineWidth = 1.5; c.strokeStyle = col + 'cc';
    c.stroke(); c.setLineDash([]);
  }

  // монстры — с ленты карты, пока она не пришла — ближние
  const dotR = Math.max(1.3, sc * 0.32);
  c.fillStyle = '#ff4a5e';
  c.beginPath();
  if (_mapBlips) {
    for (let i = 0; i < _mapBlips.length; i += 2) {
      const x = wx(_mapBlips[i]), y = wy(_mapBlips[i + 1]);
      c.moveTo(x + dotR, y); c.arc(x, y, dotR, 0, Math.PI * 2);
    }
  } else {
    serverEnemies.forEach(e => {
      if ((e.hp || 0) <= 0 || e.isBoss) return;
      const x = wx(e.x / TILE), y = wy(e.y / TILE);
      c.moveTo(x + dotR, y); c.arc(x, y, dotR, 0, Math.PI * 2);
    });
  }
  c.fill();

  // другие игроки
  c.fillStyle = '#7ec4ff';
  c.beginPath();
  otherPlayers.forEach(op => {
    if (op.x == null) return;
    const x = wx(op.x / TILE), y = wy(op.y / TILE);
    c.moveTo(x + 2.5, y); c.arc(x, y, 2.5, 0, Math.PI * 2);
  });
  c.fill();

  // вход
  const rp = dungeon.returnPad;
  if (rp) {
    const x = wx(rp.x / TILE), y = wy(rp.y / TILE);
    c.lineWidth = 2; c.strokeStyle = '#4ee69a';
    c.beginPath(); c.arc(x, y, 5, 0, Math.PI * 2); c.stroke();
  }

  // трон Владыки: череп, серый и с таймером, пока босс мёртв
  const boss = spots.find(sp => sp.tier === 'boss');
  const bs = (typeof bossStatus !== 'undefined' && bossStatus && bossStatus.openWorld) || null;
  const bossAlive = !bs || bs.alive;
  if (boss) {
    const x = wx(boss.x / TILE), y = wy(boss.y / TILE);
    if (bossAlive) {
      const g = c.createRadialGradient(x, y, 0, x, y, 16);
      g.addColorStop(0, 'rgba(192,96,255,0.7)'); g.addColorStop(1, 'rgba(192,96,255,0)');
      c.fillStyle = g; c.fillRect(x - 16, y - 16, 32, 32);
    }
    c.globalAlpha = bossAlive ? 1 : 0.45;
    c.font = '16px serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText('\u{1F480}', x, y);
    c.globalAlpha = 1;
  }

  // игрок: белое кольцо и зелёная точка — видно на любой земле
  const px = wx(player.x / TILE), py = wy(player.y / TILE);
  c.fillStyle = 'rgba(141,238,70,0.25)';
  c.beginPath(); c.arc(px, py, 9, 0, Math.PI * 2); c.fill();
  c.lineWidth = 2; c.strokeStyle = '#fff';
  c.beginPath(); c.arc(px, py, 5, 0, Math.PI * 2); c.stroke();
  c.fillStyle = '#8dee46';
  c.beginPath(); c.arc(px, py, 3.5, 0, Math.PI * 2); c.fill();

  // подписи — последними, поверх всего
  const lbl = (text, x, y, col, size) => {
    c.font = `bold ${size}px system-ui, Arial`; c.textAlign = 'center'; c.textBaseline = 'alphabetic';
    c.lineWidth = 3; c.lineJoin = 'round'; c.strokeStyle = 'rgba(0,0,0,0.85)'; c.strokeText(text, x, y);
    c.fillStyle = col; c.fillText(text, x, y);
  };
  const fs = Math.max(9, Math.min(12, sc * 3.2));
  for (const sp of spots) {
    const x = wx(sp.x / TILE), top = wy(sp.y / TILE) - (sp.r / TILE + 1.5) * sc;
    const lv = sp.lvl[0] === sp.lvl[1] ? `${sp.lvl[0]}` : `${sp.lvl[0]}-${sp.lvl[1]}`;
    if (sp.tier === 'boss') {
      // Подписи трона — ПОД черепом: сверху над ним уже стоит подпись
      // «Преддверия трона», и две строки ложились друг на друга.
      // Одна строка: вторая под ней ложилась на подпись «Чёрного утёса».
      const text = bossAlive ? `${sp.name} [${lv}]`
        : `${sp.name} · ${tVars('worldBossShortFmt', { m: Math.max(1, Math.ceil(((bs.respawnAt || 0) - Date.now()) / 60000)) })}`;
      // Трон у самого края карты: подпись прижимается к рамке по своей
      // настоящей ширине, а не уезжает за неё.
      c.font = `bold ${fs}px system-ui, Arial`;
      const half = c.measureText(text).width / 2 + 4;
      const bx = Math.min(x, pad + mapW - half), below = wy(sp.y / TILE) + (sp.r / TILE + 1.5) * sc;
      lbl(text, bx, below + fs + 2, bossAlive ? _WORLD_TIER_COLOR.boss : '#9a8aa8', fs);
    } else {
      lbl(sp.name, x, top - fs - 2, _WORLD_TIER_COLOR[sp.tier], fs);
      lbl(`[${lv}]`, x, top - 2, '#f2ead8', fs - 1);
    }
  }
  if (rp) lbl(t('worldEntranceLbl'), wx(rp.x / TILE) + 4, wy(rp.y / TILE) + fs + 8, '#8ff0c0', fs);
  c.restore();

  // рамка поверх краёв
  rr(pad, pad, mapW, mapH, 10);
  c.lineWidth = 2; c.strokeStyle = '#c9a45c'; c.stroke();
  rr(pad - 3, pad - 3, mapW + 6, mapH + 6, 12);
  c.lineWidth = 1; c.strokeStyle = 'rgba(201,164,92,0.35)'; c.stroke();

  // легенда ярусов под картой
  const items = [
    [_WORLD_TIER_COLOR.low, t('worldTierLow')], [_WORLD_TIER_COLOR.mid, t('worldTierMid')],
    [_WORLD_TIER_COLOR.top, t('worldTierTop')], [_WORLD_TIER_COLOR.boss, t('worldTierBoss')],
  ].filter((_, i) => i < 3 || !dungeon.openWorld.abyss);  // в Бездне Владыки нет
  c.font = '11px system-ui, Arial'; c.textBaseline = 'middle'; c.textAlign = 'left';
  const widths = items.map(([, s]) => c.measureText(s).width + 22);
  let lx = (pw - widths.reduce((a, b) => a + b, 0)) / 2;
  const ly = pad * 2 + mapH + legendH / 2 - 4;
  items.forEach(([col, s], i) => {
    c.fillStyle = col; c.beginPath(); c.arc(lx + 5, ly, 4.5, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#c9c2b4'; c.fillText(s, lx + 13, ly);
    lx += widths[i];
  });

  // строка статуса: где стоишь
  const room = (typeof _getRoomAt === 'function') ? _getRoomAt(player.x, player.y) : null;
  const here = room && room.spot && spots.find(sp => sp.id === room.spot);
  const alive = _mapBlips ? _mapBlips.length / 2 : serverEnemies.filter(e => (e.hp || 0) > 0).length;
  document.getElementById('map-status').textContent =
    t(dungeon.openWorld && dungeon.openWorld.abyss ? 'abyssLbl' : 'worldLbl') + (here ? ' · ' + here.name : '') + ' · ' + tVars('enemiesCountFmt', { n: alive });
}

// Which corridor arm (1-4) the player currently stands in, by the same
// room-Y-range check _currentLocationBounds uses — covers the corridor
// between room pairs too, not just a room's own rectangle (unlike a bare
// _getRoomAt, which returns null there). null in the hub/safe zone or any
// zone that isn't one of the 4 arms (Фарм-зона, Guild War, race10 — those
// have their own bestiary list or none at all).
function _currentArmIdx() {
  if (!dungeon || !dungeon.rooms || !player) return null;
  // Трон: монстры спотов — монстры прежнего коридора 60 уровня (рукав 4).
  if (dungeon.throne) return 4;
  const sz = dungeon.safeZone;
  if (sz && player.x >= sz.x1 && player.x <= sz.x2 && player.y >= sz.y1 && player.y <= sz.y2) return null;
  const margin = 6;
  const playerTy = player.y / TILE;
  for (let i = 0; i < ARM_NAMES.length; i++) {
    const armRooms = dungeon.rooms.filter(r => r.arm === ARM_NAMES[i]);
    if (!armRooms.length) continue;
    const minTy = Math.min(...armRooms.map(r => r.by1));
    const maxTy = Math.max(...armRooms.map(r => r.by2));
    if (playerTy < minTy - margin || playerTy > maxTy + margin) continue;
    return i + 1;
  }
  return null;
}

function _floorEnemyPool(n, localLvl) {
  const eMap = new Map(ENEMY_DEF.map(e => [e.eid, e]));
  const fe = FLOOR_ENEMIES[n];
  const band = bandForLocalLevel(fe, localLvl);
  const regular = band.pool.map(eid => eMap.get(eid)).filter(Boolean);
  const boss    = eMap.get(fe.boss);
  return { regular, boss };
}

// Flat monster reference list (no corridor/location grouping) — one row per
// GLOBAL LEVEL 1-MAX_MONSTER_LEVEL (matching what actually spawns at that
// level, name/color included), collapsed by default; tapping a row expands
// its full stat/drop breakdown for the one regular species+archetype that
// room spawns (which one depends on the level's room within its arm, cycling
// every room, see FLOOR_ENEMIES/bandForLocalLevel in shared/definitions.js —
// or the zone boss on its one level).
// Which bestiary list should be showing right now — a specific arm, the
// Фарм-зона species list, or the hub (no list). Movement doesn't pause while
// this panel is open (mapBlips keeps drawMapPanel's canvas live for the same
// reason — see js/network.js), so the list itself needs a way to notice the
// player walked into a different corridor without rebuilding (and collapsing
// any expanded row in) the DOM on every tick while they haven't actually
// moved between locations — see _refreshFloorUIIfLocationChanged below.
function _floorUISignature() {
  const _b = (typeof _currentLocationBounds === 'function') ? _currentLocationBounds() : null;
  if (_b && (_b.zoneLabel === 'farmZoneLbl' || _b.zoneLabel === 'farmSeasonLbl')) return 'farm';
  if (_b && (_b.zoneLabel === 'farmHighLbl' || _b.zoneLabel === 'farmHighSeasonLbl')) return 'farmHigh';
  if (_b && _b.zoneLabel === 'dungeonLbl') return 'dungeon:' + _b.dungeonClass;
  if (_b && _b.zoneLabel === 'worldLbl') return 'world';
  if (_b && _b.zoneLabel === 'abyssLbl') return 'abyss';
  if (_b && (_b.zoneLabel === 'farm2Tab' || _b.zoneLabel === 'farm2sTab')) return _b.zoneLabel;
  return _currentArmIdx() || 'hub';
}
let _lastFloorUISignature = null;
function _refreshFloorUIIfLocationChanged() {
  const sig = _floorUISignature();
  if (sig === _lastFloorUISignature) return;
  updateFloorUI();
}

function updateFloorUI() {
  const grid = document.getElementById('floor-grid');
  if (!grid) return;
  _lastFloorUISignature = _floorUISignature();
  // Фарм-зона isn't part of the arm/level system this list otherwise walks —
  // showing the regular 1-78 bestiary while standing inside it would name
  // monsters nobody here actually is. Swap to its own species list instead.
  const _b = (typeof _currentLocationBounds === 'function') ? _currentLocationBounds() : null;
  // Крыло — те же виды и та же таблица дропа, что и первая зона, поэтому и
  // список тот же самый: своя копия расходилась бы с ней на первой же правке.
  if (_b && (_b.zoneLabel === 'farmZoneLbl' || _b.zoneLabel === 'farmSeasonLbl')) { grid.innerHTML = _farmZoneMonsterListHtml(); return; }
  if (_b && (_b.zoneLabel === 'farmHighLbl' || _b.zoneLabel === 'farmHighSeasonLbl')) { grid.innerHTML = _farmHighMonsterListHtml(); return; }
  if (_b && _b.zoneLabel === 'dungeonLbl') { grid.innerHTML = _dungeonMonsterListHtml(_b.dungeonClass); return; }
  if (_b && (_b.zoneLabel === 'worldLbl' || _b.zoneLabel === 'abyssLbl')) { grid.innerHTML = _worldSpotListHtml(); return; }
  if (_b && (_b.zoneLabel === 'farm2Tab' || _b.zoneLabel === 'farm2sTab')) { grid.innerHTML = _farm2ZoneMonsterListHtml(_b.zoneLabel === 'farm2sTab'); return; }

  // Scoped to wherever the player actually is: the hub has no monsters at
  // all, and each corridor only ever spawns its own level band (arm 1 =
  // levels 1-20, arm 2 = 21-40, ...) — showing the full 1-78 reference list
  // regardless of location named monsters nobody standing there could ever
  // meet.
  const _armIdx = _currentArmIdx();
  if (!_armIdx) {
    grid.innerHTML = `<div style="padding:0 4px 12px;color:#83725a;font-size:11px;line-height:1.5">${t('noMonstersHereHint')}</div>`;
    return;
  }
  let html = '';
  for (let lvl = 1; lvl <= MAX_MONSTER_LEVEL; lvl++) {
    const armIdx = armIndexForLevel(lvl);
    if (armIdx !== _armIdx) continue;
    const floor = armIdx;
    const localLvl = armLocalLevel(lvl);
    const roomCount = roomsInArm(armIdx);
    const maxLocalLvl = roomCount - 1;
    const isBossLvl = localLvl === roomCount;
    const { regular, boss } = _floorEnemyPool(floor, localLvl);
    html += isBossLvl
      ? _levelAccordionItem(lvl, [_liveEnemy(boss, lvl, localLvl, true, maxLocalLvl)], floor, true)
      : _levelAccordionItem(lvl, regular.map(base => _liveEnemy(base, lvl, localLvl, false, maxLocalLvl)), floor, false);
  }
  // Трон: кроме монстров рукава 4 и Демона — ещё три босса со своим дропом.
  if (dungeon && dungeon.throne) html += _throneBossItemsHtml();
  grid.innerHTML = html;
}

// Боссы Трона (generateThrone, server/game/dungeon.js) с их таблицами:
// Владыка Мира, Владыка Бездны и Император LIBERTY. Демон — уже в списке
// выше, строкой последнего уровня рукава.
function _throneBossItemsHtml() {
  const color = (typeof _WORLD_TIER_COLOR !== 'undefined' && _WORLD_TIER_COLOR.boss) || '#ff8a6a';
  const list = [
    { kind: 'world', name: typeof WORLD_BOSS_SPOT !== 'undefined' ? WORLD_BOSS_SPOT.bossName : 'Владыка Мира', color: '#c060ff' },
    { kind: 'abyss', name: typeof ABYSS_BOSS_NAME !== 'undefined' ? ABYSS_BOSS_NAME : 'Владыка Бездны', color: '#ff4a5e' },
    { kind: 'epic',  name: typeof THRONE_EPIC_NAME !== 'undefined' ? THRONE_EPIC_NAME : 'Император LIBERTY', color: '#ffd76a' },
  ];
  return list.map(b => `
    <div class="mon-item">
      <div class="mon-hdr" onclick="_toggleMonster(this)">
        <span class="dot" style="background:${b.color}"></span>
        <div class="mon-titles">
          <span class="mon-lvl" style="color:${color}">${t('worldTierBoss')} · ${t('levelAbbrev')} ${WORLD_BOSS_LEVEL}</span>
          <div class="mon-name-row"><span class="mon-name">${b.name}</span><span class="fi-boss-tag">${t('bossTag')}</span></div>
        </div>
        <span class="mon-chevron">›</span>
      </div>
      <div class="mon-body">${_dungeonBossDropHtml({ kind: b.kind, throne: true })}</div>
    </div>`).join('');
}

// Builds the enemy instance exactly as it would spawn at this level (same
// monsterStatsAtLevel/monsterNameAtLevel/monsterColorAtLevel calls dungeon.js
// uses), so the reference list always matches what's actually in the world.
function _liveEnemy(base, lvl, localLvl, isBoss, maxLocalLvl) {
  const stats = monsterStatsAtLevel(lvl, isBoss ? 'boss' : base.eType);
  // Same hp/atk/spd multipliers spawnRoomEnemies applies (server/game/dungeon.js):
  // regular monsters spawn in packs so their stats are halved individually,
  // the level-20 starting-arm boss gets an extra x10 HP, and every monster
  // past level 20 (floors 2-4) moves x1.5 faster. Without these the reference
  // list showed 2x the real HP/ATK for every regular monster (1/10th for that
  // one boss), and the un-boosted base speed for anything on floor 2+.
  const weakMult = isBoss ? 1 : 0.5;
  const isLvl20Boss = isBoss && lvl === 20;
  const boss20HpMult = isLvl20Boss ? 10 : 1;
  const spdMult = (lvl > 20 || isLvl20Boss) ? 1.5 : 1;
  return {
    ...base, isBoss,
    name: monsterNameAtLevel(base.name, localLvl, isBoss, base.fem, maxLocalLvl),
    color: monsterColorAtLevel(base.color, base.endColor, localLvl, isBoss, maxLocalLvl),
    hp: Math.floor(stats.hp * weakMult * boss20HpMult), atk: Math.floor(stats.atk * weakMult), def: stats.def,
    spd: base.spd * spdMult,
    xp: xpAtLevel(lvl), gold: goldAtLevel(lvl),
  };
}

// ── Фарм-зона reference list ─────────────────────────────────────────────
// Every FARM_SPECIES entry rolls its OWN level 21-30 independently at spawn
// (server/game/dungeon.js) — there is no single "level" for this zone the
// way a normal room has one. This snapshots each species at the midpoint
// (FARM_LVL_MIN..FARM_LVL_MAX average) purely for a representative stat
// line; farmBestiaryHint says as much in the panel itself.
function _liveFarmEnemy(base) {
  const lvl = Math.round((FARM_LVL_MIN + FARM_LVL_MAX) / 2);
  const stats = monsterStatsAtLevel(lvl, base.eType);
  // Named/colored the same way dungeon.js's actual spawn does (localLvl
  // relative to ARM_OFFSETS[1], arm 2's own rank scale) — see its comment
  // for why: a level-27 zombie here should look identical to one anywhere
  // else in the open world.
  const localLvl = lvl - ARM_OFFSETS[1];
  const maxLocalLvl = roomsInArm(2) - 1;
  return {
    ...base, isBoss: false,
    name: monsterNameAtLevel(base.name, localLvl, false, base.fem, maxLocalLvl),
    color: monsterColorAtLevel(base.color, base.endColor, localLvl, false, maxLocalLvl),
    hp: Math.floor(stats.hp * 0.5), atk: Math.floor(stats.atk * 0.5), def: stats.def,
    xp: xpAtLevel(lvl) * FARM_XP_MULT, gold: goldAtLevel(lvl),
  };
}

// Drop breakdown shared by every Фарм-зона species — the zone skips the
// normal loot table entirely (no recipes/gear/keys/stones/regular skill
// books, no GRAM/Liberty — see _rollFarmZoneLoot, server/index.js), so this
// is deliberately NOT _monsterDropBodyHtml: that function's rows would all
// be either wrong (recipe/gear chances that never actually roll here) or
// misleadingly absent (no hint that shards/adv books exist at all).

// One row of that icon/label/chance list — and of _monsterDropBodyHtml's,
// further down. That function used to carry its own copy of this, nested
// inside itself and differing only in how the template literal was indented,
// which shadowed this one for the whole of it. Nothing in either place said
// so, so every edit made here — a class name, a colour, an extra span —
// landed on the Фарм-зона panel and silently missed the monster panel, and
// the two lists drifted apart until someone diffed the rendered HTML. It
// lives at top level, once; the nested callers resolve to it.
function _dropRow(icon, label, valHtml, color, bookId) {
  const st = color ? ` style="color:${color}"` : '';
  // Строка книги навыка открывает её карточку (openBookInfoModal): по одному
  // названию не понять, что это за навык и какому классу он нужен.
  const click = bookId
    ? ` onclick="event.stopPropagation();openBookInfoModal('${bookId}')" style="cursor:pointer"`
    : '';
  return `<div class="fi-drop"${click}>
    <span class="fi-drop-icon">${icon}</span>
    <span class="fi-drop-lbl"${st}>${label}</span>
    <span class="fi-drop-val"${st}>${valHtml}</span>
  </div>`;
}

// Formats a percentage that can be arbitrarily tiny (a Фарм-зона book/shard
// chance split across a species' own few-item pool routinely lands well
// below 0.0001%) without collapsing to a misleading "0%". A fixed 4-decimal
// format is enough for the zone's coarser rates (gold, stones) but truncates
// anything smaller than that to all zeros — this picks enough decimal
// places to keep the first couple of significant digits instead, however
// small v is.
// gear === 'gear' — шанс снаряжения: ×GEAR_DROP_MULT, как бросает сервер.
function _pctSmall(v, gear) {
  if (gear === 'gear' && typeof GEAR_DROP_MULT !== 'undefined') v = Math.min(100, v) * GEAR_DROP_MULT;
  if (!(v > 0)) return '0%';
  const leadingZeros = Math.max(0, -Math.floor(Math.log10(v)));
  const digits = Math.min(15, leadingZeros + 3);
  return v.toFixed(digits).replace(/0+$/, '').replace(/\.$/, '') + '%';
}

// Руда в зонах — тот же общий бросок поверх любой таблицы, что и в коридорах
// (rollLoot, server/handlers2/world.js), по уровню монстра. Все зоны лежат
// выше ORE_MIN_LEVEL целиком, так что уровня нижней границы зоны хватает.
function _zoneOreRow(lvl) {
  const ore = typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS.find(m => m.id === 'ore_common') : null;
  const chance = typeof oreDropChance === 'function' ? oreDropChance(lvl) : 0;
  if (!ore || !(chance > 0)) return '';
  const _mi = typeof _matIcon === 'function' ? _matIcon : () => '';
  const rc = (typeof RARITY_COLOR !== 'undefined' ? RARITY_COLOR[ore.rarity] : null) || '#aea599';
  return _dropRow(_mi(ore, 16), ore.name, _pctSmall(chance * 100), rc);
}

// Unlike the books below, a shard roll is independent PER SHARD (see
// _rollFarmZoneLoot, server/index.js) — every shard in the killed species'
// own subset (FARM_SPECIES_SHARDS, shared/definitions.js) has its own
// FARM_SHARD_CHANCE shot on every kill, so the per-shard rate shown here
// doesn't get divided by the pool size the way the shared book roll does.
function _farmSpeciesShardRows(eid) {
  const ids = (typeof FARM_SPECIES_SHARDS !== 'undefined' && FARM_SPECIES_SHARDS[eid]) || [];
  const pool = ids.map(id => (typeof UNIQUE_SHARDS !== 'undefined' ? UNIQUE_SHARDS : []).find(s => s.id === id)).filter(Boolean);
  if (!pool.length) return '';
  const _mi = typeof _matIcon === 'function' ? _matIcon : () => '';
  const pct = _pctSmall(FARM_SHARD_CHANCE * 100);
  return pool.map(sh => _dropRow(_mi(sh, 20), sh.name, pct, '#c9a24b')).join('');
}

// One shared roll per kill picks a single random book out of THIS species'
// own pool (FARM_SPECIES_BOOKS, shared/definitions.js — see
// _rollFarmZoneLoot, server/index.js) — the drop itself is NOT per-book
// independent. This breaks that one shared chance down per book (equal share
// of the species' own pool) so players can see which class+skill book a
// given species is actually good for, instead of one opaque merged line
// shared by every species.
const _FARM_ADV_BOOK_CLASS_COLOR = { lev: '#9aa3ab', deathknight: '#a58fc4', ranger: '#8fbf5a', mage: '#66aaff', warlock: '#c47a92', runefighter: '#a86b3f', assassin: '#6a5578' };
function _farmSpeciesBookRows(eid) {
  const ids = (typeof FARM_SPECIES_BOOKS !== 'undefined' && FARM_SPECIES_BOOKS[eid]) || [];
  const pool = ids.map(id => (typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS : []).find(m => m.id === id)).filter(Boolean);
  if (!pool.length) return '';
  const perBookPct = _pctSmall(FARM_ADV_SKILL_BOOK_CHANCE / pool.length * 100);
  return pool.map(b => {
    const def = (typeof ADV_SKILL_DEF !== 'undefined' && ADV_SKILL_DEF[b.forClass] || []).find(s => s.key === b.advSkillKey);
    const icon = def && def.img
      ? `<img src="${def.img}" style="width:20px;height:20px;border-radius:5px;image-rendering:pixelated">`
      : '📖';
    return _dropRow(icon, b.name, perBookPct, _FARM_ADV_BOOK_CLASS_COLOR[b.forClass] || '#f5c542', b.id);
  }).join('');
}

// Самоцветы Кодекса — одна ставка во всех трёх зонах, где они падают (Фарм-зона,
// Фарм зона 2, Подземелье), см. FARM_GEM_*_CHANCE и server/game/loot.js.
function _gemDropRows() {
  const _mi = typeof _matIcon === 'function' ? _matIcon : () => '';
  return (typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS : []).filter(m => m.gem && !m.worldOnly).map(g => {
    const ch = g.rarity === 'rare' ? FARM_GEM_RARE_CHANCE : FARM_GEM_COMMON_CHANCE;
    return _dropRow(_mi(g, 16), g.name, _pctSmall(ch * 100), g.rarity === 'rare' ? '#cdb8ec' : '#8fe8a0');
  }).join('');
}

function _farmDropBodyHtml(e, { noGems = false } = {}) {
  const normPct  = _pctSmall(FARM_NORM_STONE_CHANCE * 100);
  const blessPct = _pctSmall(FARM_BLESS_STONE_CHANCE * 100);
  const epicRecPct = _pctSmall(FARM_EPIC_RECIPE_CHANCE * 100);
  const legRecPct  = _pctSmall(FARM_LEGENDARY_RECIPE_CHANCE * 100);
  const _mi = typeof _matIcon === 'function' ? _matIcon : () => '';
  const normStone  = typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS.find(m => m.id === 'norm_stone')  : null;
  const blessStone = typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS.find(m => m.id === 'bless_stone') : null;
  const epicRec = typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS.find(m => m.id === 'rece') : null;
  const legRec  = typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS.find(m => m.id === 'recl') : null;
  return `
    ${_dropRow('✨', t('clanPerkXp'), `<b style="color:#b4eb84">${e.xp}</b>`, '#b4eb84')}
    ${_dropRow('🪙', t('npcGoldLbl'), `${e.gold}g · 30%`)}
    ${/* Liberty. Строки не было вовсе — «в фарм зоне в дропе не указан
         LIBERTY», — и это было честно ровно до сегодня: зона платила ноль.
         Теперь платит, и панель обязана называть то же число, по которому
         идёт бросок. */ ''}
    ${(typeof FARM_LIBERTY_CHANCE !== 'undefined' && FARM_LIBERTY_CHANCE > 0)
      ? _dropRow(_nexumIconHtml(16), t('libertyLbl'), _pctSmall(FARM_LIBERTY_CHANCE * 100), '#e8c15a')
      : ''}
    ${_zoneOreRow(FARM_LVL_MIN)}
    ${_farmSpeciesShardRows(e.eid)}
    ${normStone  ? _dropRow(_mi(normStone, 16),  normStone.name,  normPct,  '#f17e8b') : ''}
    ${blessStone ? _dropRow(_mi(blessStone, 16), blessStone.name, blessPct, '#efc680') : ''}
    ${/* Самоцветы Кодекса — та же ставка, что у камней заточки выше. */ ''}
    ${noGems ? '' : _gemDropRows()}
    ${epicRec ? _dropRow(_mi(epicRec, 16), epicRec.name, epicRecPct, '#c98fef') : ''}
    ${legRec  ? _dropRow(_mi(legRec, 16),  legRec.name,  legRecPct,  '#f5c542') : ''}
    ${_farmSpeciesBookRows(e.eid)}
  `;
}

// noGems — для окна оффлайн-фарма: самоцветы Кодекса там не падают.
function _farmZoneMonsterListHtml({ noGems = false } = {}) {
  const eMap = new Map(ENEMY_DEF.map(e => [e.eid, e]));
  const species = (typeof FARM_SPECIES !== 'undefined' ? FARM_SPECIES : [])
    .map(eid => eMap.get(eid)).filter(Boolean).map(_liveFarmEnemy);
  const items = species.map(e => `
    <div class="mon-item">
      <div class="mon-hdr" onclick="_toggleMonster(this)">
        <span class="dot" style="background:${e.color}"></span>
        <div class="mon-titles">
          <span class="mon-lvl">${t('farmLevelRangeLbl')}</span>
          <div class="mon-name-row"><span class="mon-name">${e.name}</span></div>
        </div>
        <span class="mon-chevron">›</span>
      </div>
      <div class="mon-body">${_farmDropBodyHtml(e, { noGems })}</div>
    </div>`).join('');
  return `<div style="padding:0 4px 12px;color:#83725a;font-size:11px;line-height:1.5">${t('farmBestiaryHint')}</div>${items}`;
}

// ── Фарм зона 2: бестиарий зоны ───────────────────────────────────────────
// Та же форма, что у _farmZoneMonsterListHtml выше — аккордеон по видам, —
// но зона делит между видами не один пул, а четыре (снаряжение и три
// книжных набора, FARM_HIGH_SPECIES_* в shared/definitions.js), и панель
// обязана это показывать: ставка у всей зоны общая, а вид решает, ЧТО
// именно выпадет. Поэтому каждая строка — доля предмета в СВОЁМ пуле
// (chance / pool.length), а не доля от каталога: игрок должен видеть, за чем
// именно ему идти к этому монстру.
function _farmHighBookRows(ids, chance, iconFor) {
  const pool = (ids || []).map(id => (typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS : []).find(m => m.id === id)).filter(Boolean);
  if (!pool.length) return '';
  const per = _pctSmall(chance / pool.length * 100);
  return pool.map(b => _dropRow(iconFor(b), b.name, per,
    _FARM_ADV_BOOK_CLASS_COLOR[b.forClass] || '#cdb8ec', b.id)).join('');
}

// Иконка книги — та же, что рисует её инвентарная запись: картинка самого
// навыка, если она есть в каталоге, иначе значок книги.
function _farmHighSkillBookIcon(b) {
  const src = b.advSkillKey
    ? (typeof ADV_SKILL_DEF !== 'undefined' && ADV_SKILL_DEF[b.forClass] || []).find(sk => sk.key === b.advSkillKey)
    : b.skillKey
      ? (typeof SKILL_DEF !== 'undefined' && SKILL_DEF[b.forClass] || []).find(sk => sk.key === b.skillKey)
      : null;
  return src && src.img
    ? `<img src="${src.img}" style="width:16px;height:16px;border-radius:4px;image-rendering:pixelated">`
    : iconHTML('book', 16, '#f5c542');
}

// Снаряжение вида: свои слоты, и по одному броску на КАЖДУЮ редкость
// (FARM_HIGH_GEAR_CHANCE) — не один бросок с жребием редкости, как в
// коридорах. Поэтому и рисуется по разделу на редкость, с её собственным
// заголовком: иначе шестнадцать строк подряд отличались бы только цветом, и
// «сколько стоит эпик» пришлось бы выискивать глазами.
// swap — замена редкости тем же шансом (Бездна: эпик → легендарное).
function _farmHighGearSections(eid, swap = null) {
  const slots = (typeof FARM_HIGH_SPECIES_GEAR_SLOTS !== 'undefined' && FARM_HIGH_SPECIES_GEAR_SLOTS[eid]) || [];
  if (!slots.length || typeof FARM_HIGH_GEAR_CHANCE === 'undefined') return '';
  return Object.keys(FARM_HIGH_GEAR_CHANCE).map(baseRarity => {
    const rarity = (swap && swap[baseRarity]) || baseRarity;
    const pool = ITEM_DEF.filter(d => d.rarity === rarity && !d.noDrop && slots.includes(d.slot));
    if (!pool.length) return '';
    const rc = (typeof RARITY_COLOR !== 'undefined' ? RARITY_COLOR[rarity] : null) || '#aea599';
    const rn = (typeof _RARITY_NAMES !== 'undefined' ? _RARITY_NAMES[rarity] : null) || rarity;
    const per = _pctSmall(FARM_HIGH_GEAR_CHANCE[baseRarity] / pool.length * 100, 'gear');
    const rows = pool.map(it => _dropRow(_itemIcon(it, 16), it.name, per, rc)).join('');
    return `<div class="fi-drops-hdr" style="margin-top:8px">${tVars('gearRarityFmt', { rn })}</div><div class="fi-drops">${rows}</div>`;
  }).join('');
}

// Осколки уникального оружия — тот же независимый поштучный бросок, что и в
// обычной Фарм-зоне (_farmSpeciesShardRows выше), просто по FARM_HIGH_SHARD_
// CHANCE (её ×1.3) и по своему пулу вида (FARM_HIGH_SPECIES_SHARDS).
function _farmHighShardRows(eid) {
  const ids = (typeof FARM_HIGH_SPECIES_SHARDS !== 'undefined' && FARM_HIGH_SPECIES_SHARDS[eid]) || [];
  const pool = ids.map(id => (typeof UNIQUE_SHARDS !== 'undefined' ? UNIQUE_SHARDS : []).find(s => s.id === id)).filter(Boolean);
  if (!pool.length) return '';
  const _mi = typeof _matIcon === 'function' ? _matIcon : () => '';
  const pct = _pctSmall(FARM_HIGH_SHARD_CHANCE * 100);
  return pool.map(sh => _dropRow(_mi(sh, 20), sh.name, pct, '#c9a24b')).join('');
}

// Строки, одинаковые для всех видов зоны: опыт, золото, Liberty, оба камня
// заточки и оба рецепта. Всё остальное поделено, и живёт в разделах ниже.
// Подземелье берёт эти же строки, но Liberty там не бросается вовсе (ветка
// Liberty в server/handlers2/world.js знает только фарм-зоны), — отсюда
// opts.liberty, а уровень для руды свой у каждой из двух зон.
function _farmHighZoneRows(e, opts = {}) {
  const liberty = opts.liberty !== false;
  const oreLvl = opts.lvl || FARM_HIGH_LVL_MIN;
  const _mi = typeof _matIcon === 'function' ? _matIcon : () => '';
  const normStone  = typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS.find(m => m.id === 'norm_stone')  : null;
  const blessStone = typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS.find(m => m.id === 'bless_stone') : null;
  const epicRec   = typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS.find(m => m.id === 'rece') : null;
  const legRec    = typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS.find(m => m.id === 'recl') : null;
  return `
    ${_dropRow('✨', t('clanPerkXp'), `<b style="color:#b4eb84">${e.xp}</b>`, '#b4eb84')}
    ${_dropRow('🪙', t('npcGoldLbl'), `${e.gold}g · 30%`)}
    ${(liberty && typeof FARM_HIGH_LIBERTY_CHANCE !== 'undefined' && FARM_HIGH_LIBERTY_CHANCE > 0)
      ? _dropRow(_nexumIconHtml(16), t('libertyLbl'), _pctSmall(FARM_HIGH_LIBERTY_CHANCE * 100), '#e8c15a')
      : ''}
    ${_zoneOreRow(oreLvl)}
    ${normStone  ? _dropRow(_mi(normStone, 16),  normStone.name,  _pctSmall(FARM_HIGH_NORM_STONE_CHANCE * 100),  '#f17e8b') : ''}
    ${blessStone ? _dropRow(_mi(blessStone, 16), blessStone.name, _pctSmall(FARM_HIGH_BLESS_STONE_CHANCE * 100), '#efc680') : ''}
    ${opts.noGems ? '' : _gemDropRows()}
    ${opts.coin ? _worldCoinDropRow() : ''}
    ${(opts.scrolls || []).map(_worldScrollDropRow).join('')}
    ${epicRec   ? _dropRow(_mi(epicRec, 16),   epicRec.name,   _pctSmall(FARM_HIGH_EPIC_RECIPE_CHANCE * 100), '#c98fef') : ''}
    ${legRec    ? _dropRow(_mi(legRec, 16),    legRec.name,    _pctSmall(FARM_HIGH_LEGENDARY_RECIPE_CHANCE * 100), '#f5c542') : ''}`;
}

// Монета удачи — дроп только Мира, поэтому строкой в таблице зоны лишь там
// (opts.coin, _worldSpotListHtml), рядом с самоцветами, которые сдаются туда же.
function _worldCoinDropRow() {
  const coin = typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS.find(m => m.id === 'clover_coin') : null;
  if (!coin || typeof WORLD_CLOVER_CHANCE === 'undefined') return '';
  const _mi = typeof _matIcon === 'function' ? _matIcon : () => '';
  return _dropRow(_mi(coin, 16), coin.name, _pctSmall(WORLD_CLOVER_CHANCE * 100), '#b6e26a');
}

// Свиток уникального сета — у каждого спота Мира свои (WORLD_SPOTS[].scrolls).
function _worldScrollDropRow(cls) {
  const sc = typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS.find(m => m.id === `dungeon_scroll_${cls}`) : null;
  if (!sc || typeof WORLD_SCROLL_CHANCE === 'undefined') return '';
  const _mi = typeof _matIcon === 'function' ? _matIcon : () => '';
  return _dropRow(_mi(sc, 16), sc.name, _pctSmall(WORLD_SCROLL_CHANCE * 100), '#f5c542');
}

function _farmHighSpeciesBodyHtml(e, { noGems = false, coin = false, scrolls = null, abyss = false } = {}) {
  const sec = (hdr, rows) => rows ? `<div class="fi-drops-hdr" style="margin-top:8px">${hdr}</div><div class="fi-drops">${rows}</div>` : '';
  const S = typeof FARM_HIGH_SPECIES_SKILL_BOOKS   !== 'undefined' ? FARM_HIGH_SPECIES_SKILL_BOOKS[e.eid]   : [];
  const A = typeof FARM_HIGH_SPECIES_ADV_BOOKS     !== 'undefined' ? FARM_HIGH_SPECIES_ADV_BOOKS[e.eid]     : [];
  const P = typeof FARM_HIGH_SPECIES_PASSIVE_BOOKS !== 'undefined' ? FARM_HIGH_SPECIES_PASSIVE_BOOKS[e.eid] : [];
  return `
    <div class="fi-mstats">
      <span>HP <b>${e.hp}</b></span>
      <span>ATK <b>${e.atk}</b></span>
      <span>DEF <b>${e.def}</b></span>
      <span>${t('spdAbbrev')} <b>${e.spd}</b></span>
    </div>
    ${sec(t('farmHighZoneDropHdr'), _farmHighZoneRows(e, { noGems, coin, scrolls, lvl: abyss ? e.lvl : undefined }))}
    ${abyss && typeof _dungeonScrollRow === 'function' ? sec(t('abyssScrollHdr'), _dungeonScrollRow('any')) : ''}
    ${_farmHighGearSections(e.eid, abyss && typeof ABYSS_GEAR_RARITY_SWAP !== 'undefined' ? ABYSS_GEAR_RARITY_SWAP : null)}
    ${sec(t('uniqueShardsHdr'), _farmHighShardRows(e.eid))}
    ${sec(t('farmHighSkillBooksHdr'), _farmHighBookRows(S, FARM_HIGH_SKILL_BOOK_CHANCE, _farmHighSkillBookIcon))}
    ${sec(t('farmHighAdvBooksHdr'), _farmHighBookRows(A, FARM_HIGH_ADV_SKILL_BOOK_CHANCE, _farmHighSkillBookIcon))}
    ${sec(t('farmHighPassiveBooksHdr'), _farmHighBookRows(P, FARM_HIGH_PASSIVE_BOOK_CHANCE, b => _itemIcon(b, 16)))}`;
}

// noGems — для окна оффлайн-фарма: самоцветы Кодекса там не падают.
function _farmHighMonsterListHtml({ noGems = false } = {}) {
  const eMap = new Map(ENEMY_DEF.map(e => [e.eid, e]));
  const lvl = Math.round((FARM_HIGH_LVL_MIN + FARM_HIGH_LVL_MAX) / 2);
  // Имя/цвет ранга — по шкале САМОЙ ЗОНЫ, ровно как их считает её настоящий
  // спавн (generateFarmHigh, server/game/dungeon.js — там же разбор, почему
  // не по шкале рукава). Здесь показан средний уровень полосы, значит и ранг
  // средний.
  const localLvl = lvl - FARM_HIGH_LVL_MIN + 1;
  const maxLocalLvl = FARM_HIGH_LVL_MAX - FARM_HIGH_LVL_MIN + 1;
  const items = (typeof FARM_HIGH_SPECIES !== 'undefined' ? FARM_HIGH_SPECIES : [])
    .map(eid => eMap.get(eid)).filter(Boolean)
    .map(base => {
      const stats = monsterStatsAtLevel(lvl, base.eType);
      const e = {
        ...base,
        // Те же половинные hp/atk, что кладёт генератор зоны.
        name: monsterNameAtLevel(base.name, localLvl, false, base.fem, maxLocalLvl),
        color: monsterColorAtLevel(base.color, base.endColor, localLvl, false, maxLocalLvl),
        hp: Math.floor(stats.hp * 0.5), atk: Math.floor(stats.atk * 0.5), def: stats.def,
        xp: xpAtLevel(lvl) * FARM_HIGH_XP_MULT, gold: goldAtLevel(lvl),
      };
      return `
    <div class="mon-item">
      <div class="mon-hdr" onclick="_toggleMonster(this)">
        <span class="dot" style="background:${e.color}"></span>
        <div class="mon-titles">
          <span class="mon-lvl">${tVars('farmHighLevelRangeFmt', { a: FARM_HIGH_LVL_MIN, b: FARM_HIGH_LVL_MAX })}</span>
          <div class="mon-name-row"><span class="mon-name">${e.name}</span></div>
        </div>
        <span class="mon-chevron">›</span>
      </div>
      <div class="mon-body">${_farmHighSpeciesBodyHtml(e, { noGems })}</div>
    </div>`;
    }).join('');
  const hint = tVars('farmHighBestiaryHint', { a: FARM_HIGH_LVL_MIN, b: FARM_HIGH_LVL_MAX });
  return `<div style="padding:0 4px 12px;color:#83725a;font-size:11px;line-height:1.5">${hint}</div>${items}`;
}

// ── Мир: список спотов ────────────────────────────────────────────────────
// Вместо бестиария по уровням — споты, как их видит игрок на карте: имя,
// ярус, полоса уровней, сколько пачек и кто в них стоит. Раскрытая строка
// показывает дроп каждого вида — та же таблица Фарм зоны 2
// (_farmHighSpeciesBodyHtml), на среднем уровне спота. У трона — жив ли
// Владыка и когда вернётся (bossStatus.openWorld, js/network.js).
// Бездна (dungeon.openWorld.abyss) — те же споты под своими именами, все
// монстры ABYSS_MOB_LEVEL, сила ×ABYSS_MOB_STAT_MULT, все агрятся, без Владыки.
function _worldSpotListHtml() {
  const eMap = new Map(ENEMY_DEF.map(e => [e.eid, e]));
  const tierLbl = { low: 'worldTierLow', mid: 'worldTierMid', top: 'worldTierTop' };
  const maxLocalLvl = WORLD_LVL_MAX - WORLD_LVL_MIN + 1;
  const abyss = !!(dungeon && dungeon.openWorld && dungeon.openWorld.abyss) && typeof ABYSS_MOB_LEVEL !== 'undefined';
  const sMult = WORLD_MOB_STAT_MULT * (abyss ? ABYSS_MOB_STAT_MULT : 1);
  const xMult = abyss ? ABYSS_XP_MULT : WORLD_XP_MULT;
  const rows = WORLD_SPOTS.map(sp0 => {
    const sp = abyss ? { ...sp0, name: ABYSS_SPOT_NAMES[sp0.id] || sp0.name, lvl: [ABYSS_MOB_LEVEL, ABYSS_MOB_LEVEL] } : sp0;
    const lvl = Math.round((sp.lvl[0] + sp.lvl[1]) / 2);
    const localLvl = Math.min(maxLocalLvl, lvl - WORLD_LVL_MIN + 1);
    const tier = abyss ? { ...WORLD_TIERS[sp.tier], selfAggro: true } : WORLD_TIERS[sp.tier];
    const species = sp.species.map(i => eMap.get(FARM_HIGH_SPECIES[i])).filter(Boolean).map(base => {
      const stats = monsterStatsAtLevel(lvl, base.eType);
      return {
        ...base,
        name: monsterNameAtLevel(base.name, localLvl, false, base.fem, maxLocalLvl),
        color: monsterColorAtLevel(base.color, base.endColor, localLvl, false, maxLocalLvl),
        hp: Math.floor(stats.hp * 0.5 * sMult), atk: Math.floor(stats.atk * 0.5 * sMult), def: Math.floor(stats.def * sMult),
        xp: xpAtLevel(lvl) * xMult, gold: goldAtLevel(lvl),
      };
    });
    const color = _WORLD_TIER_COLOR[sp.tier];
    const note = tier.selfAggro ? t('worldAggroNote') : t('worldPassiveNote');
    return `
    <div class="mon-item">
      <div class="mon-hdr" onclick="_toggleMonster(this)">
        <span class="dot" style="background:${color}"></span>
        <div class="mon-titles">
          <span class="mon-lvl" style="color:${color}">${abyss ? `${t('levelAbbrev')} ${sp.lvl[0]}` : `${t(tierLbl[sp.tier])} · ${tVars('farmHighLevelRangeFmt', { a: sp.lvl[0], b: sp.lvl[1] })}`}</span>
          <div class="mon-name-row"><span class="mon-name">${sp.name}</span></div>
        </div>
        <span class="mon-chevron">›</span>
      </div>
      <div class="mon-body">
        <div style="padding:4px 0 8px;color:#83725a;font-size:11px">${tVars('worldPacksFmt', { n: sp.packs, k: tier.packSize })} · ${note}</div>
        ${species.map(e => `<div style="margin:6px 0 2px;font-weight:bold;color:${e.color}">${e.name}</div>${_farmHighSpeciesBodyHtml({ ...e, lvl }, { coin: true, scrolls: sp.scrolls, abyss })}`).join('')}
      </div>
    </div>`;
  }).join('');
  const bs = (typeof bossStatus !== 'undefined' && bossStatus && bossStatus.openWorld) || null;
  const bossLine = !bs || bs.alive ? t('worldBossAlive')
    : tVars('worldBossRespawnFmt', { m: Math.max(1, Math.ceil(((bs.respawnAt || 0) - Date.now()) / 60000)) });
  const boss = `
    <div class="mon-item">
      <div class="mon-hdr" onclick="_toggleMonster(this)">
        <span class="dot" style="background:${_WORLD_TIER_COLOR.boss}"></span>
        <div class="mon-titles">
          <span class="mon-lvl" style="color:${_WORLD_TIER_COLOR.boss}">${t('worldTierBoss')} · ${t('levelAbbrev')} ${WORLD_BOSS_LEVEL}</span>
          <div class="mon-name-row"><span class="mon-name">${WORLD_BOSS_SPOT.bossName} — ${WORLD_BOSS_SPOT.name}</span></div>
        </div>
        <span class="mon-chevron">›</span>
      </div>
      <div style="padding:0 8px 8px;color:#83725a;font-size:11px">${bossLine}</div>
      <div class="mon-body">${_dungeonBossDropHtml({ kind: 'world' })}</div>
    </div>`;
  if (abyss) {
    const ah = tVars('abyssSpotsHint', { e: ABYSS_ENTRY_LEVEL, l: ABYSS_MOB_LEVEL, m: ABYSS_MOB_STAT_MULT });
    return `<div style="padding:0 4px 12px;color:#83725a;font-size:11px;line-height:1.5">${ah}</div>${rows}`;
  }
  const hint = tVars('worldSpotsHint', { e: WORLD_ENTRY_LEVEL, b: WORLD_BOSS_LEVEL });
  return `<div style="padding:0 4px 12px;color:#83725a;font-size:11px;line-height:1.5">${hint}</div>${rows}${boss}`;
}

// ── Подземелье: бестиарий зоны (owner's own ask — "на карте виден список
// лута") ──────────────────────────────────────────────────────────────────
// Same accordion shape as _farmHighMonsterListHtml above, but the loot
// itself (_rollDungeonLoot, server/game/loot.js) reuses Фарм зона 2's table
// UNSPLIT: none of DUNGEON_LICH's eids are in any FARM_HIGH_SPECIES_* map,
// so every roll there already falls back to its own FULL pool (see that
// function's own comment) rather than a per-species slice — every section
// below shows that same full pool for all three Lich, not a species split.
// Plus one row this zone alone has: the class scroll, which only drops
// here, in the zone matching its own class.
function _dungeonFullGearRows() {
  const slots = ['weapon', 'helmet', 'body', 'gloves', 'boots', 'ring', 'belt'];
  return Object.keys(FARM_HIGH_GEAR_CHANCE).map(rarity => {
    const pool = ITEM_DEF.filter(d => d.rarity === rarity && !d.noDrop && slots.includes(d.slot));
    if (!pool.length) return '';
    const rc = (typeof RARITY_COLOR !== 'undefined' ? RARITY_COLOR[rarity] : null) || '#aea599';
    const rn = (typeof _RARITY_NAMES !== 'undefined' ? _RARITY_NAMES[rarity] : null) || rarity;
    const per = _pctSmall(FARM_HIGH_GEAR_CHANCE[rarity] / pool.length * 100, 'gear');
    const rows = pool.map(it => _dropRow(_itemIcon(it, 16), it.name, per, rc)).join('');
    return `<div class="fi-drops-hdr" style="margin-top:8px">${tVars('gearRarityFmt', { rn })}</div><div class="fi-drops">${rows}</div>`;
  }).join('');
}
function _dungeonFullBookRows(ids, chance, iconFor) {
  const pool = (ids || []).map(id => (typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS : []).find(m => m.id === id)).filter(Boolean);
  if (!pool.length) return '';
  const per = _pctSmall(chance / pool.length * 100);
  return pool.map(b => _dropRow(iconFor(b), b.name, per, _FARM_ADV_BOOK_CLASS_COLOR[b.forClass] || '#cdb8ec', b.id)).join('');
}
function _dungeonFullShardRows() {
  const pool = typeof UNIQUE_SHARDS !== 'undefined' ? UNIQUE_SHARDS : [];
  if (!pool.length) return '';
  const _mi = typeof _matIcon === 'function' ? _matIcon : () => '';
  const pct = _pctSmall(FARM_HIGH_SHARD_CHANCE * 100);
  return pool.map(sh => _dropRow(_mi(sh, 20), sh.name, pct, '#c9a24b')).join('');
}
function _dungeonScrollRow(cls) {
  const mats = typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS : [];
  const _mi = typeof _matIcon === 'function' ? _matIcon : () => '';
  // 'all' — вне спотов, 'any' — восьмой спот: свиток любого класса.
  if (cls === 'all' || cls === 'any') {
    const all = mats.filter(m => /^dungeon_scroll_/.test(m.id));
    const note = cls === 'any' ? 'Любой из свитков' : 'Свой свиток на каждом споте';
    return `<div style="font-size:10px;color:#83725a;margin:2px 0 4px">${note}</div>`
      + all.map(m => _dropRow(_mi(m, 16), m.name, _pctSmall(DUNGEON_SCROLL_CHANCE * 100 / (cls === 'any' ? all.length : 1)), '#7fd7ff')).join('');
  }
  const mat = mats.find(m => m.id === `dungeon_scroll_${cls}`);
  if (!mat) return '';
  return _dropRow(_mi(mat, 16), mat.name, _pctSmall(DUNGEON_SCROLL_CHANCE * 100), '#7fd7ff');
}
function _dungeonSpeciesBodyHtml(e, cls) {
  const sec = (hdr, rows) => rows ? `<div class="fi-drops-hdr" style="margin-top:8px">${hdr}</div><div class="fi-drops">${rows}</div>` : '';
  return `
    <div class="fi-mstats">
      <span>HP <b>${e.hp}</b></span>
      <span>ATK <b>${e.atk}</b></span>
      <span>DEF <b>${e.def || 0}</b></span>
      <span>${t('spdAbbrev')} <b>${e.spd}</b></span>
    </div>
    ${sec(t('farmHighZoneDropHdr'), _farmHighZoneRows(e, { liberty: false, lvl: DUNGEON_LVL }))}
    ${_dungeonFullGearRows()}
    ${sec(t('uniqueShardsHdr'), _dungeonFullShardRows())}
    ${sec(t('farmHighSkillBooksHdr'), _dungeonFullBookRows(_SKILL_BOOK_SRC.map(([c, k]) => `book_${c}_${k}`), FARM_HIGH_SKILL_BOOK_CHANCE, _farmHighSkillBookIcon))}
    ${sec(t('farmHighAdvBooksHdr'), _dungeonFullBookRows(_ADV_SKILL_BOOK_SRC.map(([c, k]) => `book_adv_${c}_${k}`), FARM_HIGH_ADV_SKILL_BOOK_CHANCE, _farmHighSkillBookIcon))}
    ${sec(t('farmHighPassiveBooksHdr'), _dungeonFullBookRows((typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS : []).filter(m => m.passiveId).map(m => m.id), FARM_HIGH_PASSIVE_BOOK_CHANCE, b => _itemIcon(b, 16)))}
    ${sec(t('dungeonScrollHdr'), _dungeonScrollRow(cls))}`;
}
function _dungeonMonsterListHtml(cls) {
  const items = (typeof DUNGEON_SPECIES !== 'undefined' ? DUNGEON_SPECIES : [])
    .map(key => DUNGEON_LICH[key]).filter(Boolean)
    .map(sp => `
    <div class="mon-item">
      <div class="mon-hdr" onclick="_toggleMonster(this)">
        <span class="dot" style="background:${sp.color}"></span>
        <div class="mon-titles">
          <span class="mon-lvl">${t('levelAbbrev')} ${DUNGEON_LVL}</span>
          <div class="mon-name-row"><span class="mon-name">${sp.name}</span></div>
        </div>
        <span class="mon-chevron">›</span>
      </div>
      <div class="mon-body">${_dungeonSpeciesBodyHtml(sp, cls)}</div>
    </div>`).join('');
  return `<div style="padding:0 4px 12px;color:#83725a;font-size:11px;line-height:1.5">${t('dungeonBestiaryHint')}</div>${_dungeonBossItemHtml()}${items}`;
}
// Владыка Подземелья (generateDungeonHub, server/game/dungeon.js): жив ли и
// когда вернётся (bossStatus.dungeon), сила и чем особенен его дроп.
function _dungeonBossItemHtml() {
  if (typeof DUNGEON_BOSS_NAME === 'undefined') return '';
  const bs = (typeof bossStatus !== 'undefined' && bossStatus && bossStatus.dungeon) || null;
  let line = t('dungeonBossAlive');
  if (bs && !bs.alive) {
    const mins = Math.max(1, Math.ceil(((bs.respawnAt || 0) - Date.now()) / 60000));
    line = tVars('dungeonBossRespawnFmt', { h: Math.floor(mins / 60), m: mins % 60 });
  }
  const st = monsterStatsAtLevel(WORLD_BOSS_LEVEL, 'boss');
  const hp = Math.floor(st.hp * WORLD_BOSS_HP_MULT * DUNGEON_BOSS_MULT * DUNGEON_BOSS_HP_MULT);
  const color = (typeof _WORLD_TIER_COLOR !== 'undefined' && _WORLD_TIER_COLOR.boss) || '#ff8a6a';
  return `
    <div class="mon-item open">
      <div class="mon-hdr" onclick="_toggleMonster(this)">
        <span class="dot" style="background:${color}"></span>
        <div class="mon-titles">
          <span class="mon-lvl" style="color:${color}">${t('worldTierBoss')} · ${t('levelAbbrev')} ${WORLD_BOSS_LEVEL}</span>
          <div class="mon-name-row"><span class="mon-name">${DUNGEON_BOSS_NAME}</span></div>
        </div>
        <span class="mon-chevron">›</span>
      </div>
      <div style="padding:0 8px 8px;color:#83725a;font-size:11px">${line}</div>
      <div class="mon-body" style="display:block">
        <div class="fi-mstats">
          <span>HP <b>${hp}</b></span>
          <span>ATK <b>${Math.round(st.atk * DUNGEON_BOSS_MULT / DUNGEON_BOSS_ATK_DIV)}</b></span>
          <span>DEF <b>${st.def * DUNGEON_BOSS_MULT}</b></span>
        </div>
        <div style="padding:4px 0 8px;color:#83725a;font-size:11px;line-height:1.5">${tVars('dungeonBossDropNote', { p: _pctSmall(DUNGEON_BOSS_UNIQUE_SET_CHANCE * 100, 'gear') })}</div>
        ${_dungeonBossDropHtml()}
      </div>
    </div>`;
}

// Весь дроп босса-Владыки — ровно то, что бросает сервер (rollLoot,
// server/handlers2/world.js): таблица Мира (_rollFarmHighLoot, у Владыки
// Бездны — _rollAbyssLoot) с WORLD_BOSS_DROP_MULT к каждому шансу и полными
// пулами (их eid нет в таблицах деления по видам), монета удачи с тем же
// множителем, Liberty, руда по уровню, боссовые сундуки и камни, очки клану.
// opts.kind:
//   'dungeon' — Владыка Подземелья: + звёздные осколки и бросок части сета;
//   'world'   — Владыка Мира;
//   'abyss'   — Владыка Бездны (Трон): эпик → легендарное, свиток любого класса;
//   'epic'    — Император LIBERTY (Трон): + часть сета на 100%.
// opts.throne — убит на Троне: опыт ×THRONE_XP_MULT, легендарное
// снаряжение ×THRONE_LEGENDARY_DROP_MULT.
function _dungeonBossDropHtml(opts = {}) {
  const kind = opts.kind || 'dungeon';
  const throne = !!opts.throne;
  const M = typeof WORLD_BOSS_DROP_MULT !== 'undefined' ? WORLD_BOSS_DROP_MULT : 1;
  const pc = c => _pctSmall(Math.min(1, c * M) * 100);
  const mats = typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS : [];
  const mat = id => mats.find(m => m.id === id);
  const _mi = typeof _matIcon === 'function' ? _matIcon : () => '';
  const sec = (hdr, rows) => rows ? `<div class="fi-drops-hdr" style="margin-top:8px">${hdr}</div><div class="fi-drops">${rows}</div>` : '';
  const row = (m, chance, color) => m ? _dropRow(_mi(m, 16), m.name, chance, color) : '';

  // Опыт и золото — как у спавна (server/game/dungeon.js): Император ×2,
  // Владыка Бездны ×ABYSS_MOB_STAT_MULT; на Троне опыт ещё ×THRONE_XP_MULT.
  const sm = kind === 'epic' ? 2 : kind === 'abyss' ? (typeof ABYSS_MOB_STAT_MULT !== 'undefined' ? ABYSS_MOB_STAT_MULT : 1) : 1;
  const xp = Math.round(xpAtLevel(WORLD_BOSS_LEVEL) * WORLD_XP_MULT * 20 * sm
    * (throne && typeof THRONE_XP_MULT !== 'undefined' ? THRONE_XP_MULT : 1));
  const gold = goldAtLevel(WORLD_BOSS_LEVEL) * 20 * sm;
  const star = mat('star_shard');
  const SS = typeof DUNGEON_BOSS_STAR_SHARDS !== 'undefined' ? DUNGEON_BOSS_STAR_SHARDS : null;
  const main = [
    (kind === 'dungeon' && star && SS) ? _dropRow(_mi(star, 16), star.name, `&times;${SS[0]}–${SS[1]} · <b style="color:#ffd76a">100%</b>`, '#ffd76a') : '',
    _dropRow('✨', t('clanPerkXp'), `<b style="color:#b4eb84">${xp}</b>`, '#b4eb84'),
    _dropRow('🪙', t('npcGoldLbl'), `${gold}g · 100%`),
    (typeof WORLD_LIBERTY_CHANCE !== 'undefined' && WORLD_LIBERTY_CHANCE > 0)
      ? _dropRow(_nexumIconHtml(16), t('libertyLbl'), _pctSmall(WORLD_LIBERTY_CHANCE * 100), '#e8c15a') : '',
    _zoneOreRow(WORLD_BOSS_LEVEL),
    row(mat('norm_stone'), pc(FARM_HIGH_NORM_STONE_CHANCE), '#f17e8b'),
    row(mat('bless_stone'), pc(FARM_HIGH_BLESS_STONE_CHANCE), '#efc680'),
    row(mat('gem_jewel'), pc(FARM_GEM_COMMON_CHANCE), '#7fd7ff'),
    row(mat('gem_red'), pc(FARM_GEM_COMMON_CHANCE), '#ff7b7b'),
    row(mat('gem_shard'), pc(FARM_GEM_RARE_CHANCE), '#c98fef'),
    row(mat('gem_stone'), pc(FARM_GEM_RARE_CHANCE), '#c98fef'),
    typeof WORLD_CLOVER_CHANCE !== 'undefined' ? row(mat('clover_coin'), pc(WORLD_CLOVER_CHANCE), '#b6e26a') : '',
    row(mat('rece'), pc(FARM_HIGH_EPIC_RECIPE_CHANCE), '#c98fef'),
    row(mat('recl'), pc(FARM_HIGH_LEGENDARY_RECIPE_CHANCE), '#f5c542'),
  ].join('');

  // Боссовые сундуки и камни — фиксированные шансы, как у всех боссов.
  const box = id => (typeof BOX_DEF !== 'undefined' ? BOX_DEF : []).find(b => b.id === id);
  const bu = box('box_uncommon'), br = box('box_rare');
  const chests = [
    bu ? _dropRow(_itemIcon(bu, 16), bu.name, '<b style="color:#90d653">50%</b>', '#90d653') : '',
    br ? _dropRow(_itemIcon(br, 16), br.name, '<b style="color:#a58950">10%</b>', '#a58950') : '',
    row(mat('norm_stone'), '<b style="color:#f17e8b">10%</b>', '#f17e8b'),
    row(mat('bless_stone'), '<b style="color:#efc680">1%</b>', '#efc680'),
  ].join('');

  // Уникальный сет: у Владыки Подземелья — бросок (снаряжение, ×GEAR_DROP_MULT),
  // у Императора — одна часть на 100%. Вещь — любая из всех классов и слотов.
  let setRows = '';
  if (kind === 'dungeon' || kind === 'epic') {
    const setPool = ITEM_DEF.filter(d => d.uniqueSet);
    const setChance = kind === 'epic' ? 100
      : Math.min(100, DUNGEON_BOSS_UNIQUE_SET_CHANCE * 100) * (typeof GEAR_DROP_MULT !== 'undefined' ? GEAR_DROP_MULT : 1);
    const setPer = _pctSmall(setChance / Math.max(1, setPool.length));
    setRows = _dropRow('🎲', t('dungeonBossSetAny'), `<b style="color:#f5c542">${_pctSmall(setChance)}</b>`, '#f5c542')
      + setPool.map(it => _dropRow(_itemIcon(it, 16), it.name, setPer, '#f5c542')).join('');
  }

  // Снаряжение — по броску на редкость, пул без деления по видам. Бездна —
  // эпик заменён легендарным; на Троне легендарное остаётся ×0.1.
  const swap = kind === 'abyss' && typeof ABYSS_GEAR_RARITY_SWAP !== 'undefined' ? ABYSS_GEAR_RARITY_SWAP : {};
  const slots = ['weapon', 'helmet', 'body', 'gloves', 'boots', 'ring', 'belt'];
  const gear = Object.keys(FARM_HIGH_GEAR_CHANCE).map(baseRarity => {
    const rarity = swap[baseRarity] || baseRarity;
    const pool = ITEM_DEF.filter(d => d.rarity === rarity && !d.noDrop && slots.includes(d.slot));
    if (!pool.length) return '';
    const rc = (typeof RARITY_COLOR !== 'undefined' ? RARITY_COLOR[rarity] : null) || '#aea599';
    const rn = (typeof _RARITY_NAMES !== 'undefined' ? _RARITY_NAMES[rarity] : null) || rarity;
    const cut = (throne && rarity === 'legendary' && typeof THRONE_LEGENDARY_DROP_MULT !== 'undefined') ? THRONE_LEGENDARY_DROP_MULT : 1;
    const per = _pctSmall(Math.min(1, FARM_HIGH_GEAR_CHANCE[baseRarity] * M) * cut / pool.length * 100, 'gear');
    return sec(tVars('gearRarityFmt', { rn }), pool.map(it => _dropRow(_itemIcon(it, 16), it.name, per, rc)).join(''));
  }).join('');

  // Владыка Бездны — ещё свиток уникального сета любого класса (_rollAbyssLoot).
  let abyssScrolls = '';
  if (kind === 'abyss' && typeof DUNGEON_SCROLL_CHANCE !== 'undefined') {
    const all = mats.filter(m => /^dungeon_scroll_/.test(m.id));
    const per = _pctSmall(Math.min(1, DUNGEON_SCROLL_CHANCE * M) / Math.max(1, all.length) * 100);
    abyssScrolls = all.map(m => _dropRow(_mi(m, 16), m.name, per, '#7fd7ff')).join('');
  }

  const shards = (typeof UNIQUE_SHARDS !== 'undefined' ? UNIQUE_SHARDS : [])
    .map(sh => _dropRow(_mi(sh, 20), sh.name, pc(FARM_HIGH_SHARD_CHANCE), '#c9a24b')).join('');
  const books = (ids, chance, iconFor) => {
    const pool = ids.map(id => mat(id)).filter(Boolean);
    if (!pool.length) return '';
    const per = _pctSmall(Math.min(1, chance * M) / pool.length * 100);
    return pool.map(b => _dropRow(iconFor(b), b.name, per, _FARM_ADV_BOOK_CLASS_COLOR[b.forClass] || '#cdb8ec', b.id)).join('');
  };
  const clanXp = kind === 'dungeon' ? (typeof DUNGEON_BOSS_CLAN_XP !== 'undefined' ? DUNGEON_BOSS_CLAN_XP : 0)
    : kind === 'epic' ? (typeof THRONE_EPIC_CLAN_XP !== 'undefined' ? THRONE_EPIC_CLAN_XP : 0)
    : (typeof WORLD_BOSS_CLAN_XP !== 'undefined' ? WORLD_BOSS_CLAN_XP : 0);
  const clan = clanXp > 0
    ? `<div style="margin-top:8px;color:#d08cff;font-size:11px">${tVars('dungeonBossClanLine', { n: clanXp })}</div>` : '';

  return `${clan}
    ${sec(t('dungeonBossSetHdr'), setRows)}
    ${sec(tVars('dungeonBossMainHdr', { m: M }), main)}
    ${sec(t('dungeonBossChestHdr'), chests)}
    ${gear}
    ${sec(t('abyssScrollHdr'), abyssScrolls)}
    ${sec(t('uniqueShardsHdr'), shards)}
    ${sec(t('farmHighSkillBooksHdr'), books(mats.filter(m => m.skillKey).map(m => m.id), FARM_HIGH_SKILL_BOOK_CHANCE, _farmHighSkillBookIcon))}
    ${sec(t('farmHighAdvBooksHdr'), books(mats.filter(m => m.advSkillKey).map(m => m.id), FARM_HIGH_ADV_SKILL_BOOK_CHANCE, _farmHighSkillBookIcon))}
    ${sec(t('farmHighPassiveBooksHdr'), books(mats.filter(m => m.passiveId).map(m => m.id), FARM_HIGH_PASSIVE_BOOK_CHANCE, b => _itemIcon(b, 16)))}`;
}

function _levelAccordionItem(lvl, variants, floor, isBossLvl) {
  const head = variants[0];
  const nameRow = isBossLvl
    ? `<span class="mon-name">${head.name}</span><span class="fi-boss-tag">${t('bossTag')}</span>`
    : `<span class="mon-name">${variants.map(v => v.name).join(' / ')}</span>`;
  const body = variants.map(e => `
    <div class="mon-variant">
      ${variants.length > 1 ? `<div class="mon-variant-hdr"><span class="dot" style="background:${e.color}"></span>${e.name}</div>` : ''}
      ${_monsterDropBodyHtml(e, floor, lvl)}
    </div>`).join('');
  return `
    <div class="mon-item">
      <div class="mon-hdr" onclick="_toggleMonster(this)">
        <span class="dot" style="background:${head.color}"></span>
        <div class="mon-titles">
          <span class="mon-lvl">${tVars('charLevelFmt', { lvl })}</span>
          <div class="mon-name-row">${nameRow}</div>
        </div>
        <span class="mon-chevron">›</span>
      </div>
      <div class="mon-body">${body}</div>
    </div>`;
}

function _toggleMonster(hdrEl) {
  const item = hdrEl.closest('.mon-item');
  if (!item) return;
  const opening = !item.classList.contains('open');
  item.classList.toggle('open', opening);
  const body = item.querySelector('.mon-body');
  if (body) body.style.display = opening ? 'block' : 'none';
}

// Every row below mirrors a real roll in applyLootToInventory() (js/combat.js)
// — same drop-chance formulas, same item pools — so this list is a complete,
// accurate picture of everything that enemy can drop, not just a subset.
function _monsterDropBodyHtml(e, floor, lvl) {
  const isBoss = !!e.isBoss;
  const onThrone = !!(typeof dungeon !== 'undefined' && dungeon && dungeon.throne);
  const hp  = e.hp;
  const atk = e.atk;

  // dropMult matches _dropMult in combat.js exactly: arm index × room-level
  // growth (roomDropMult), used for recipes below. The room level goes in
  // uncapped — roomDropMult/roomKeyChance/roomEnchantStoneChance apply
  // DROP_GROWTH_MAX_ROOM_LEVEL themselves (shared/definitions.js), which is
  // why rooms 13-20 of a floor all print the same numbers here: past that
  // room the chances stop growing, and this panel says so.
  //
  // There is no Liberty row: an ordinary corridor kill pays none any more
  // (see the Liberty branch in server/handlers2/world.js). It still drops in
  // the two farm zones, and those panels have their own row for it.
  const localLvl = typeof armLocalLevel === 'function' ? armLocalLevel(lvl) : (floor >= 1 ? 1 : 1);
  const dropMult = floor * (typeof roomDropMult === 'function' ? roomDropMult(localLvl) : 1);
  // Mirrors _zoneMult in _rollMobLoot (server/index.js) exactly: arms 1-2
  // (levels 1-40) get every drop chance below cut to a third.
  const zoneMult = (typeof EARLY_ZONE_ARMS !== 'undefined' && EARLY_ZONE_ARMS.has(floor)) ? EARLY_ZONE_DROP_MULT : 1;
  function _pctText(v, gear) {
    if (gear === 'gear' && typeof GEAR_DROP_MULT !== 'undefined') v = Math.min(100, v) * GEAR_DROP_MULT;
    if (v <= 0) return '0%';
    if (v >= 1)   return v.toFixed(1).replace(/\.0$/, '') + '%';
    if (v >= 0.1) return v.toFixed(2).replace(/\.?0+$/, '') + '%';
    // Мельче — со значащими цифрами (_pctSmall): toFixed(4) показывал «0%»
    // у шансов вроде легендарной экипировки.
    return _pctSmall(v);
  }

  // Gold: deterministic amount = level, 30% chance to drop (100% for boss)
  const goldText = isBoss
    ? `<span style="color:#e6ac19">${e.gold}g</span>`
    : `${e.gold}g · 30%`;

  // GRAM — только с монстров коридоров (myGram, server/handlers2/world.js):
  // GRAM_DROP_CHANCE на убийство, GRAM_PER_LEVEL за каждый уровень монстра.
  const gramRow = (typeof GRAM_DROP_CHANCE !== 'undefined' && GRAM_DROP_CHANCE > 0 && typeof GRAM_PER_LEVEL !== 'undefined')
    ? `<div class="fi-drop">
        <span class="fi-drop-lbl">GRAM</span>
        <span class="fi-drop-val">${(lvl * GRAM_PER_LEVEL).toFixed(8).replace(/0+$/, '').replace(/\.$/, '')} · ${_pctText(GRAM_DROP_CHANCE * 100)}</span>
      </div>`
    : '';

  const _coin = onThrone && typeof WORLD_CLOVER_CHANCE !== 'undefined' && typeof CRAFT_MATS !== 'undefined'
    ? CRAFT_MATS.find(m => m.id === 'clover_coin') : null;
  const cloverRow = _coin
    ? _dropRow(typeof _matIcon === 'function' ? _matIcon(_coin, 16) : '', _coin.name,
      `&times;1 · <b style="color:#b6e26a">${_pctText(Math.min(1, WORLD_CLOVER_CHANCE * (isBoss && typeof WORLD_BOSS_DROP_MULT !== 'undefined' ? WORLD_BOSS_DROP_MULT : 1)) * 100)}</b>`, '#b6e26a')
    : '';

  // XP: deterministic = level
  // Трон LIBERTY (rollLoot / killXp, server/handlers2/world.js): опыт
  // ×THRONE_XP_MULT, легендарное снаряжение ×THRONE_LEGENDARY_DROP_MULT,
  // монета удачи (боссу — ×WORLD_BOSS_DROP_MULT).
  const xpFinal = onThrone ? Math.round(e.xp * (typeof THRONE_XP_MULT !== 'undefined' ? THRONE_XP_MULT : 1)) : e.xp;
  const xpColor = isBoss ? '#79dc23' : '#b4eb84';

  const _mi = typeof _matIcon === 'function' ? _matIcon : () => '';

  // Boss-only rows — fixed chances matching the server's boss-kill payout
  const _boxUncommon = BOX_DEF.find(bx=>bx.id==='box_uncommon');
  const _boxRare = BOX_DEF.find(bx=>bx.id==='box_rare');
  const _normStone = CRAFT_MATS.find(m=>m.id==='norm_stone');
  const _blessStone = CRAFT_MATS.find(m=>m.id==='bless_stone');
  const stoneRow = isBoss
    ? _dropRow(_itemIcon(_boxUncommon, 16), _boxUncommon.name, `&times;1 · <b style="color:#90d653">50%</b>`, '#90d653')
    + _dropRow(_itemIcon(_boxRare, 16), _boxRare.name, `&times;1 · <b style="color:#a58950">10%</b>`, '#a58950')
    + _dropRow(_mi(_normStone, 16), _normStone.name, `&times;1 · <b style="color:#f17e8b">10%</b>`, '#f17e8b')
    + _dropRow(_mi(_blessStone, 16), _blessStone.name, `&times;1 · <b style="color:#efc680">1%</b>`, '#efc680')
    : '';

  // Recipe drops (non-boss only) — one roll picks at most one of the 4
  // tiers via cumulative thresholds in combat.js; the numbers below are the
  // equivalent independent per-item percentages (the gaps between those
  // thresholds), so they can be shown as separate rows.
  let recipeSection = '';
  if (!isBoss) {
    const recipeDrops = [
      { id:'recl', base:0.001 },
      { id:'rece', base:0.02  },
      { id:'recr', base:0.05  },
      { id:'recu', base:0.1   },
    ];
    const rows = recipeDrops.map(d => {
      const mat = CRAFT_MATS.find(m => m.id === d.id);
      if (!mat) return '';
      const rc = (typeof RARITY_COLOR !== 'undefined' ? RARITY_COLOR[mat.rarity] : null) || '#aea599';
      return _dropRow(_mi(mat, 16), mat.name, `&times;1 · <b style="color:${rc}">${_pctText(d.base * dropMult * zoneMult)}</b>`, rc);
    }).join('');
    recipeSection = `<div class="fi-drops-hdr" style="margin-top:8px">${t('craftRecipesHdr')}</div><div class="fi-drops">${rows}</div>`;
  }

  // Room-level keys + enchant stone (non-boss only — bosses use the fixed
  // stoneRow above instead)
  let keySection = '';
  if (!isBoss && typeof roomKeyChance === 'function') {
    const matU = CRAFT_MATS.find(m => m.id === 'key_uncommon');
    const matR = CRAFT_MATS.find(m => m.id === 'key_rare');
    const matN = CRAFT_MATS.find(m => m.id === 'norm_stone');
    const rows =
      (matU ? _dropRow(_mi(matU, 16), matU.name, `&times;1 · <b>${_pctText(roomKeyChance(localLvl, 'uncommon') * zoneMult * 100)}</b>`) : '') +
      (matR ? _dropRow(_mi(matR, 16), matR.name, `&times;1 · <b>${_pctText(roomKeyChance(localLvl, 'rare') * zoneMult * 100)}</b>`) : '') +
      (matN && typeof roomEnchantStoneChance === 'function' ? _dropRow(_mi(matN, 16), matN.name, `&times;1 · <b>${_pctText(roomEnchantStoneChance(localLvl) * zoneMult * 100)}</b>`) : '');
    keySection = `<div class="fi-drops-hdr" style="margin-top:8px">${t('keysStonesHdr')}</div><div class="fi-drops">${rows}</div>`;
  }

  // Руда — как и на сервере (rollLoot, server/handlers2/world.js): один
  // бросок поверх любой из таблиц, по уровню ИМЕННО этого монстра (lvl), не
  // ограничен боссами/обычными. Ниже порога (ORE_MIN_LEVEL) строка не
  // показывается вовсе, а не показывается с 0% — ноль читался бы как «может
  // выпасть, просто редко», а до порога не может вообще.
  let oreSection = '';
  if (typeof ORE_MIN_LEVEL !== 'undefined' && lvl >= ORE_MIN_LEVEL) {
    const ore = CRAFT_MATS.find(m => m.id === 'ore_common');
    const oreChance = (typeof oreDropChance === 'function' ? oreDropChance(lvl) : 0) * 100;
    if (ore && oreChance > 0) {
      const rc = (typeof RARITY_COLOR !== 'undefined' ? RARITY_COLOR[ore.rarity] : null) || '#aea599';
      const rows = _dropRow(_mi(ore, 16), ore.name, `&times;1 · <b style="color:${rc}">${_pctText(oreChance)}</b>`, rc);
      oreSection = `<div class="fi-drops-hdr" style="margin-top:8px">Руда</div><div class="fi-drops">${rows}</div>`;
    }
  }

  // Equipment drop: one continuous chance (+0.1%/level, never resets across
  // zones) picks a single rarity by the level's arm (itemDropChanceAtLevel/
  // itemRarityForLevel) then one item uniformly among ALL candidates at that
  // rarity — every class's weapon competes alongside every armor/accessory
  // slot now (js/combat.js no longer restricts weapons to the killing
  // player's own class), so each item's share is 1-in-candidates.length,
  // not a fixed 1-in-7. No 'cloak'/'artifact' — craft-only, matches js/combat.js.
  let gearSection = '';
  if (typeof itemDropChanceAtLevel === 'function') {
    const pct = Math.min(100, itemDropChanceAtLevel(lvl) * (isBoss ? BOSS_ITEM_DROP_MULT : 1)) * zoneMult
      * (floor === 1 && typeof FLOOR1_GEAR_DROP_MULT === 'number' ? FLOOR1_GEAR_DROP_MULT : 1);
    const rarity = itemRarityForLevel(lvl);
    const throneCut = (onThrone && rarity === 'legendary' && typeof THRONE_LEGENDARY_DROP_MULT !== 'undefined') ? THRONE_LEGENDARY_DROP_MULT : 1;
    const rc = (typeof RARITY_COLOR !== 'undefined' ? RARITY_COLOR[rarity] : null) || '#aea599';
    const rn = (typeof _RARITY_NAMES !== 'undefined' ? _RARITY_NAMES[rarity] : null) || rarity;
    const GEAR_SLOTS = ['weapon', 'helmet', 'body', 'gloves', 'boots', 'ring', 'belt'];
    // !d.noDrop matches the server's own pool (_rollMobLoot, server/index.js):
    // the unique weapons are craft-only and must not be advertised as drops.
    const candidates = ITEM_DEF.filter(d => d.rarity === rarity && !d.noDrop && GEAR_SLOTS.includes(d.slot));
    const perItemPct = candidates.length ? pct * throneCut / candidates.length : 0;
    const rows = candidates.map(it => _dropRow(_itemIcon(it, 16), it.name, `&times;1 · <b style="color:${rc}">${_pctText(perItemPct, 'gear')}</b>`, rc)).join('');
    gearSection = `<div class="fi-drops-hdr" style="margin-top:8px">${tVars('gearRarityFmt', { rn })}</div><div class="fi-drops">${rows}</div>`;
  }

  // Skill books — restricted to a 5-book pool (one per class) that rotates
  // with this monster's own level; see levelSkillBookPool (shared/
  // definitions.js). Four consecutive levels cover all twenty base Q/W/E/R
  // books — same roll/pool the server rolls in _rollMobLoot (server/game/
  // loot.js), so this list is exactly what this monster can actually drop,
  // not the full 20-book catalog. The advanced ("2 профессия") books are not
  // in it and must not be advertised here: they come from the farm zones and
  // the forge craft only (see _farmSpeciesBookRows/_farm2AdvBookRows below).
  let bookSection = '';
  {
    const pool = typeof levelSkillBookPool === 'function' ? levelSkillBookPool(lvl) : CRAFT_MATS.filter(m => m.skillKey);
    if (pool.length) {
      const rows = pool.map(b => {
        const className = (CHAR_DEF[b.forClass] || {}).name || b.forClass;
        const label = `${b.name} <span style="opacity:.6">(${className})</span>`;
        return isBoss
          ? _dropRow(_itemIcon(b, 16), label, `&times;2 · <b style="color:#98e456">${_pctText(100 / pool.length * 0.001 * zoneMult)}</b>`, '#98e456', b.id)
          : _dropRow(_itemIcon(b, 16), label, `&times;1 · <b>${_pctText(0.00002 * Math.min(dropMult, 3) / pool.length * zoneMult * 100)}</b>`, '', b.id);
      }).join('');
      bookSection = `<div class="fi-drops-hdr" style="margin-top:8px">${t('skillBooksAllClassesHdr')}</div><div class="fi-drops">${rows}</div>`;
    }
  }

  // Passive skill books — same mechanic/odds as active skill books above,
  // separate roll and separate pool. The class-exclusive half alternates
  // offense/defense by level (odd/even), the 6 universal ones rotate
  // one-per-level the same way the skill books cycle Q/W/E/R.
  let passiveBookSection = '';
  {
    const classPool = typeof levelClassPassivePool === 'function' ? levelClassPassivePool(lvl) : [];
    const universalPool = typeof levelUniversalPassivePool === 'function' ? levelUniversalPassivePool(lvl) : CRAFT_MATS.filter(m => m.passiveId && !m.forClass);
    const allPassiveBooks = classPool.concat(universalPool);
    if (allPassiveBooks.length) {
      const rows = allPassiveBooks.map(b => {
        const label = b.forClass
          ? `${b.name} <span style="opacity:.6">(${(CHAR_DEF[b.forClass] || {}).name || b.forClass})</span>`
          : `${b.name} <span style="opacity:.6">(${t('commonTag')})</span>`;
        return isBoss
          ? _dropRow(_itemIcon(b, 16), label, `&times;2 · <b style="color:#98e456">${_pctText(100 / allPassiveBooks.length * 0.001 * zoneMult)}</b>`, '#98e456', b.id)
          : _dropRow(_itemIcon(b, 16), label, `&times;1 · <b>${_pctText(0.00002 * Math.min(dropMult, 3) / allPassiveBooks.length * zoneMult * 100)}</b>`, '', b.id);
      }).join('');
      passiveBookSection = `<div class="fi-drops-hdr" style="margin-top:8px">${t('passiveBooksAllClassesHdr')}</div><div class="fi-drops">${rows}</div>`;
    }
  }

  // Осколки уникального оружия. Listed for the same reason every other roll
  // is: this panel promises a complete picture of what an enemy drops, so a
  // roll that exists and isn't shown makes the rest of it untrustworthy.
  // Below the level gate there is nothing to show at all.
  let shardSection = '';
  if (typeof UNIQUE_SHARDS !== 'undefined' && lvl >= UNIQUE_SHARD_MIN_LEVEL) {
    // "×1" rather than "×1–1" when a kill can only ever yield one.
    const qtyText = UNIQUE_SHARD_MAX_QTY > 1 ? `1–${UNIQUE_SHARD_MAX_QTY}` : '1';
    const rows = UNIQUE_SHARDS.map(sh => {
      const def = CRAFT_MATS.find(m => m.id === sh.id) || sh;
      return _dropRow(_itemIcon(def, 16), def.name,
        `&times;${qtyText} · <b style="color:#d9b3ff">${_pctText(UNIQUE_SHARD_CHANCE * zoneMult * 100)}</b>`,
        '#d9b3ff');
    }).join('');
    shardSection = `<div class="fi-drops-hdr" style="margin-top:8px">${t('uniqueShardsHdr')}</div><div class="fi-drops">${rows}</div>`;
  }

  return `
    <div class="fi-mstats">
      <span>HP <b>${hp}</b></span>
      <span>ATK <b>${atk}</b></span>
      <span>DEF <b>${e.def}</b></span>
      <span>${t('spdAbbrev')} <b>${e.spd}</b></span>
    </div>
    <div class="fi-drops-hdr">${t('dropHdr')}</div>
    <div class="fi-drops">
      <div class="fi-drop">
        <span class="fi-drop-lbl">${t('clanPerkXp')}</span>
        <span class="fi-drop-val" style="color:${xpColor}">${xpFinal} XP</span>
      </div>
      <div class="fi-drop">
        <span class="fi-drop-lbl">${t('npcGoldLbl')}</span>
        <span class="fi-drop-val">${goldText}</span>
      </div>
      ${gramRow}
      ${cloverRow}
      ${stoneRow}
    </div>
    ${recipeSection}
    ${keySection}
    ${oreSection}
    ${gearSection}
    ${bookSection}
    ${passiveBookSection}
    ${shardSection}`;
}

// ─────────────────────────────────────────────────────────
//  TAB MANAGEMENT
// ─────────────────────────────────────────────────────────
let _invTab = 0;

function setMapTab() {
  if (typeof netSetMapView === 'function') netSetMapView(activeTab === 2);
  updateFloorUI();
  setTimeout(drawMapPanel, 320);
}

function setInvTab(n) {
  _invTab = n;
  document.querySelectorAll('.inv-tab').forEach((el, i) => el.classList.toggle('active', i === n));
  document.getElementById('inv-tab-content-0').style.display = n === 0 ? '' : 'none';
  document.getElementById('inv-tab-content-1').style.display = n === 1 ? '' : 'none';
  document.getElementById('inv-tab-content-2').style.display = n === 2 ? '' : 'none';
  document.getElementById('inv-tab-content-3').style.display = n === 3 ? '' : 'none';
  document.getElementById('inv-tab-content-4').style.display = n === 4 ? '' : 'none';
  if (n === 0) updateInvUI();
  if (n === 1) updateProfileUI();
  if (n === 1 && _charStatsTab === 'bonuses') updateAllBonusesUI();
  if (n === 2) switchSkillTab(_activeSkillSubTab);
  if (n === 3) updateEmpowerUI();
  if (n === 4) updateDisassembleUI();
}

// Chat floats above the world canvas and only makes sense while actually
// playing — hidden on every other bottom-nav tab. dataset.shown gates this
// so a button that hasn't been unlocked yet (before login/char-select
// finishes) never gets forced visible.
const _CHAT_BTN_ID = 'chat-btn';
// Teleport-stone button sits right above chat-btn and follows the exact same
// tab-only visibility rule (see _syncGameOnlyBtns below).
const _TELEPORT_BTN_ID = 'teleport-btn';
// VIP/Market/Магазин/События/Сезон/Кодекс — seven of them got crowded enough
// to need a fold-away menu (hud-menu-btn) rather than sitting on screen the
// whole time; see toggleHudMenu below. Same dataset.shown gating, plus they
// only ever show while the menu is expanded.
const _HUD_MENU_BTN_IDS = ['vip-btn', 'market-btn', 'gram-shop-btn', 'rating-btn', 'events-btn', 'season-btn', 'codex-btn', 'ach-btn', 'skins-btn'];
let _hudMenuExpanded = false;
// hud-menu-btn's own visibility is tab-only (like chat); the seven behind it
// need tab AND expanded — this is that second check, shared by every
// showXBtn below and by the tab-switch sync.
function _hudSubBtnDisplay() { return (activeTab === 0 && _hudMenuExpanded) ? 'flex' : 'none'; }

function _syncGameOnlyBtns(n) {
  const chatEl = document.getElementById(_CHAT_BTN_ID);
  if (chatEl && chatEl.dataset.shown === '1') chatEl.style.display = (n === 0) ? 'flex' : 'none';
  const teleEl = document.getElementById(_TELEPORT_BTN_ID);
  if (teleEl && teleEl.dataset.shown === '1') teleEl.style.display = (n === 0) ? 'flex' : 'none';
  const stkEl = document.getElementById('sticker-btn');
  if (stkEl && stkEl.dataset.shown === '1') stkEl.style.display = (n === 0) ? 'flex' : 'none';
  if (n !== 0) _stickerTogglePicker(false);
  const stkLayer = document.getElementById('sticker-layer');
  if (stkLayer) stkLayer.style.display = (n === 0) ? '' : 'none';
  const menuEl = document.getElementById('hud-menu-btn');
  if (menuEl && menuEl.dataset.shown === '1') menuEl.style.display = (n === 0) ? 'flex' : 'none';
  const tourEl = document.getElementById('tournament-hud-btn');
  if (tourEl && tourEl.dataset.shown === '1') tourEl.style.display = (n === 0) ? 'flex' : 'none';
  const updEl = document.getElementById('updates-hud-btn');
  if (updEl && updEl.dataset.shown === '1') updEl.style.display = (n === 0) ? 'flex' : 'none';
  const subDisplay = (n === 0 && _hudMenuExpanded) ? 'flex' : 'none';
  _HUD_MENU_BTN_IDS.forEach(id => {
    const el = document.getElementById(id);
    if (el && el.dataset.shown === '1') el.style.display = subDisplay;
  });
  // chat-btn's own visibility just changed above — keep the last-message
  // preview bubble (js/network.js) in sync with it (also hidden off the
  // Игра tab).
  if (typeof _refreshChatPreview === 'function') _refreshChatPreview();
}

// Folds the VIP/Market/.../Кодекс column away behind hud-menu-btn — seven
// buttons permanently on screen was too much clutter, so only the toggle
// stays put and the rest render only while expanded.
function toggleHudMenu() {
  _hudMenuExpanded = !_hudMenuExpanded;
  const btn = document.getElementById('hud-menu-btn');
  if (btn) btn.classList.toggle('expanded', _hudMenuExpanded);
  _syncGameOnlyBtns(activeTab);
  if (_hudMenuExpanded) _positionHudColumn();
}

function setTab(n) {
  activeTab = n;
  // Keep the world rendering through the panel slide-in/out animation (~0.28s
  // CSS transition) so it doesn't freeze mid-slide; render() stops drawing the
  // hidden world once this grace window elapses. See _menuGraceUntil in game.js.
  _menuGraceUntil = performance.now() + 350;
  document.querySelectorAll('.nav-tab').forEach((el, i) => el.classList.toggle('active', i === n));
  document.querySelectorAll('.bpanel').forEach(p => { p.classList.remove('open'); });
  _syncGameOnlyBtns(n);
  if (n !== 0) {
    // Чат живёт только на вкладке «Игра»: уход с неё по любой причине
    // (кнопка из окна, уведомление) оставлял панель чата висеть поверх.
    if (typeof _chatClose === 'function' && document.getElementById('chat-panel')?.classList.contains('open')) _chatClose();
    joy.active = false; joy.dx = 0; joy.dy = 0;
    const tb = document.getElementById('npc-talk-btn');
    if (tb) tb.style.display = 'none';
  }
  // Leaving the map panel stops the world-wide dot feed (setMapTab turns it
  // back on when the map panel itself is the one showing).
  if (n !== 2 && typeof netSetMapView === 'function') netSetMapView(false);
  const pid = ['', 'panel-inv', 'panel-map', 'panel-quests', 'panel-clans', 'panel-profile'][n];
  if (pid) {
    const el = document.getElementById(pid);
    el.style.display = 'block';
    requestAnimationFrame(() => { el.classList.add('open'); el.scrollTop = 0; });
    if (n === 1) {
      if (_invTab === 1) updateProfileUI();
      else if (_invTab === 2) switchSkillTab(_activeSkillSubTab);
      else if (_invTab === 3) updateEmpowerUI();
      else updateInvUI();
    }
    if (n === 2) { setMapTab(); }
    if (n === 3 && typeof updateQuestUI === 'function') updateQuestUI();
    if (n === 4 && typeof updateClanUI === 'function') {
      // Ask for current clan state as the panel opens — see netClanRequest.
      if (typeof netClanRequest === 'function') netClanRequest();
      updateClanUI();
    }
    if (n === 5) switchProfileTab(window._profileTab || 'wallet');
  }
}

// ─────────────────────────────────────────────────────────
//  HUD STATE  (caches shared by the header and the buttons)
// ─────────────────────────────────────────────────────────
// Avatar bg gradient (re-created only when character color changes)
let _avBgGrad = null, _avBgColor = '';
// All button + target-frame gradients — rebuilt when null (set null on resize)
let _uiBtnGrads = null;

// Minimap floor-tile buffer — see the cache block inside drawMiniMapPanel().
// Only rebuilt when the player crosses into a new tile (or theme/scale
// changes); every other frame just blits it at the current sub-tile offset.
// Invalidated on floor change too, see buildTileCanvas() in js/game.js.
let _mmTileCv = null, _mmTileCvTx = null, _mmTileCvTy = null, _mmTileCvSc = null, _mmTileCvTheme = null;
const _MM_MARGIN = 2; // buffer margin (tiles) beyond the visible window

// Telegram profile photo shown in the header avatar slot in place of the
// class-color/icon avatar, once it loads. Set once from initDataUnsafe at
// login (see _initTelegramWidget in network.js) — not every user has one,
// so drawHeader() keeps the existing icon avatar as a fallback.
let _tgAvatarImg = null, _tgAvatarReady = false;
// crossOrigin='anonymous' стоял ради чистого холста — и был ровно тем, из-за
// чего аватарки не было вообще. CDN телеграма (t.me/i/userpic/…) заголовков
// CORS не шлёт, а с этим атрибутом браузер такую картинку не грузит НИКАК:
// срабатывает onerror, и вместо лица игрока рисовалась иконка класса.
//
// Платили при этом ни за что: во всём клиенте нет ни одного getImageData и ни
// одного toDataURL, то есть «испорченный» холст ничему не мешает. Проверено
// поиском, а не по памяти.
//
// Порядок такой: сначала с CORS — вдруг однажды CDN начнёт их слать, и холст
// останется чистым; при отказе тот же URL заново, уже без атрибута.
function setTelegramAvatar(url) {
  if (!url) return;
  const load = (withCors) => {
    const img = new Image();
    if (withCors) img.crossOrigin = 'anonymous';
    img.onload = () => { _tgAvatarImg = img; _tgAvatarReady = true; };
    img.onerror = () => {
      if (withCors) { load(false); return; }
      _tgAvatarReady = false; _tgAvatarImg = null;
      console.warn('[hud] аватар телеграма не загрузился: ' + url);
    };
    img.src = url;
    if (!_tgAvatarImg) _tgAvatarImg = img;
  };
  load(true);
}

// ─────────────────────────────────────────────────────────
//  HUD PANEL SHELL
// ─────────────────────────────────────────────────────────
// Every floating HUD plate — the header, the minimap, the target frame, the
// party list — is the same shell: a glass-navy body, a lit frame, a highlight
// along the top edge and four corner ticks. Drawn from one place so the look
// only has to be changed once.
const HUD_FRAME     = 'rgba(138,106,47,0.85)';
const HUD_FRAME_DIM = 'rgba(138,106,47,0.4)';
const HUD_GLOW      = 'rgba(0,0,0,0.35)';
const HUD_TEXT      = '#f1e8d3';
const HUD_TEXT_DIM  = '#cab792';

// Both header plates — the player one and the map one — are this tall, so
// they read as one row (hudMiniMapRect / drawHeader below).
const HUD_PLATE_H = hud(96);

function _hudCorners(x, y, w, h, len, color) {
  ctx.strokeStyle = color || 'rgba(238,210,155,0.7)';
  ctx.lineWidth = 1.6; ctx.lineCap = 'round';
  const corners = [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]];
  for (const [cx, cy, sx, sy] of corners) {
    ctx.beginPath();
    ctx.moveTo(cx + sx * 3, cy + sy * len);
    ctx.lineTo(cx + sx * 3, cy + sy * 3);
    ctx.lineTo(cx + sx * len, cy + sy * 3);
    ctx.stroke();
  }
  ctx.lineCap = 'butt';
}

// The whole HUD is redrawn at 15fps into a cached canvas (see _renderUI,
// js/game.js), so building these two gradients per panel per rebuild is
// nothing next to keeping them in sync with a resize.
// Середина между двумя цветами (#rrggbb) — средний тон градиента полосы.
function _hudMid(a, b) {
  if (!/^#[0-9a-f]{6}$/i.test(a) || !/^#[0-9a-f]{6}$/i.test(b)) return b;
  const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const A = p(a), B = p(b);
  return '#' + A.map((v, i) => Math.round(v * 0.4 + B[i] * 0.6).toString(16).padStart(2, '0')).join('');
}

function _hudPanel(x, y, w, h, r, frame) {
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, 'rgba(49,34,51,0.93)');
  g.addColorStop(1, 'rgba(19,13,19,0.95)');
  ctx.fillStyle = g;
  roundRect(ctx, x, y, w, h, r); ctx.fill();

  ctx.strokeStyle = HUD_GLOW; ctx.lineWidth = 3;
  roundRect(ctx, x - 1, y - 1, w + 2, h + 2, r + 1); ctx.stroke();
  ctx.strokeStyle = frame || HUD_FRAME; ctx.lineWidth = 1.2;
  roundRect(ctx, x, y, w, h, r); ctx.stroke();
  ctx.strokeStyle = 'rgba(238,210,155,0.13)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(x + r, y + 1.5); ctx.lineTo(x + w - r, y + 1.5); ctx.stroke();

  _hudCorners(x, y, w, h, 10);
}

// A value bar (HP, XP, a party member's health) in the HUD's own style:
// sunken track, gradient fill, a shine along the top of the fill.
function _hudBar(x, y, w, h, pct, c0, c1, label, labelColor, fontScale) {
  // Полоса «Пепельного края»: скруглённая, тёмный жёлоб с тонкой светлой
  // каймой, заливка — вертикальный градиент (светлый верх, тёмный низ),
  // цифры по центру. c0 — тёмный тон, c1 — светлый.
  x = Math.round(x); y = Math.round(y); w = Math.round(w); h = Math.round(h);
  ctx.fillStyle = 'rgba(0,0,0,0.6)';
  roundRect(ctx, x, y, w, h, h / 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.08)'; ctx.lineWidth = 1;
  roundRect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, (h - 1) / 2); ctx.stroke();
  const fw = Math.max(0, Math.min(1, pct)) * w;
  if (fw > 1) {
    const g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, c1); g.addColorStop(0.6, _hudMid(c0, c1)); g.addColorStop(1, c0);
    ctx.fillStyle = g;
    ctx.save();
    roundRect(ctx, x, y, w, h, h / 2); ctx.clip();
    roundRect(ctx, x, y, Math.max(h, fw), h, h / 2); ctx.fill();
    ctx.restore();
  }
  if (label) {
    // h*0.62 put the HP/XP readout at 6-7px on a scaled HUD — canvas text has
    // no hinting at that size, so it renders as a grey smear rather than
    // digits. Floored at 12 (scaled down again by fontScale for callers that
    // ask for it — the player's own HP/XP bar, now printing the full,
    // un-abbreviated number, wants it smaller so a long value still fits):
    // a thin bar's text overhangs it a little, which reads fine (it's how
    // most game HUDs draw health text) and beats "technically inside,
    // actually illegible."
    const fs = fontScale || 1;
    let fontPx = Math.max(Math.round(12 * fs), Math.round(h * 0.85 * fs));
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = `bold ${fontPx}px 'Fira Sans Condensed', system-ui, sans-serif`;
    // Shrink-to-fit: a full, comma-separated HP/XP number can run longer than
    // an abbreviated one ever did, and this is the guard against it running
    // past the bar's own ends.
    const maxTextW = w - 6;
    while (fontPx > 7 && ctx.measureText(label).width > maxTextW) {
      fontPx -= 0.5;
      ctx.font = `bold ${fontPx}px 'Fira Sans Condensed', system-ui, sans-serif`;
    }
    const lx = Math.round(x + w / 2), ly = Math.round(y + h / 2 + 0.5);
    // A real stroke instead of a second offset fillText: the old approach
    // read as a soft shadow that blurred INTO the glyph at small sizes
    // rather than outlining it.
    ctx.lineJoin = 'round'; ctx.miterLimit = 2;
    ctx.lineWidth = Math.max(2.5, fontPx * 0.22);
    ctx.strokeStyle = 'rgba(0,0,0,0.8)';
    ctx.strokeText(label, lx, ly);
    ctx.fillStyle = labelColor || '#fbf5e9';
    ctx.fillText(label, lx, ly);
  }
}

// Header numbers are read at a glance, not counted — 5.5B of gold in full is
// noise on a 60px chip. Anything under 10k keeps its exact value.
function _hudNum(v) {
  const n = Number(v) || 0;
  if (n >= 1e9) return (n / 1e9).toFixed(1) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e4) return (n / 1e3).toFixed(1) + 'K';
  if (n >= 100 || Number.isInteger(n)) return String(Math.floor(n));
  return n.toFixed(2);
}

// ─────────────────────────────────────────────────────────
//  UNIFIED HEADER  (player plate + floating minimap)
// ─────────────────────────────────────────────────────────
// The minimap is its own plate to the right of the player one and hangs
// below the header band, over the world — which is why the HUD's right-hand
// button column starts underneath it (_positionHudMenuBtn below).
function hudMiniMapRect() {
  // И потолок, и доля от ширины — обе через hud(): на узком экране размер
  // диктует доля, и оставить её прежней значило бы не уменьшить карту там,
  // где тесно как раз сильнее всего.
  const w = Math.round(Math.min(hud(96), W * 0.26 * HUD_SCALE));
  return { x: W - w - 8, y: 4, w, h: HUD_PLATE_H };
}

function drawMiniMapPanel() {
  const p = player;
  const mp = hudMiniMapRect();
  const _MM_RADIUS = 30;                       // tiles each direction from the player
  const mmX = mp.x + 3, mmY = mp.y + 3, mmW = mp.w - 6, mmH = mp.h - 6;
  const mmSc = mmW / (_MM_RADIUS * 2);
  const th = getTheme(dungeonLvl);
  // The window is only as square as the plate is: the player stays at its
  // centre either way, so the vertical span is measured off mmH rather than
  // assumed equal to the horizontal one.
  const winTilesX = mmW / mmSc, winTilesY = mmH / mmSc;
  const winTx = p.x / TILE - winTilesX / 2, winTy = p.y / TILE - winTilesY / 2;

  _hudPanel(mp.x, mp.y, mp.w, mp.h, 11);

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  roundRect(ctx, mmX, mmY, mmW, mmH, 8); ctx.clip();
  ctx.fillStyle = '#0d090e'; ctx.fillRect(mmX, mmY, mmW, mmH);

  // The floor pattern only actually changes when the player crosses into a
  // new tile — this window's origin is float-precision but the underlying
  // grid isn't — so rebuilding a ~3700-rect path and filling it EVERY frame
  // (profiled at ~1.1ms, the single biggest chunk of drawHeader's cost) was
  // redoing the same work up to a dozen-plus times between actual changes.
  // Redraw the static pattern into an offscreen buffer only on a tile
  // crossing (or scale/theme change); every other frame just blits it,
  // repositioned for the current sub-tile offset.
  // Мир: вместо силуэта «пол/стена» — окно той же картинки местности, что и
  // во вкладке карты (worldMapCanvas, js/zones.js): лес, река, дороги в цвете.
  // Нарисованная в Blender локация (js/loc-bake.js) — окно её мелкой картинки.
  const _mmLo = typeof locBakeLo === 'function' ? locBakeLo() : null;
  const _wmc = _mmLo || (dungeon.openWorld && typeof worldMapCanvas === 'function' ? worldMapCanvas() : null);
  if (_wmc) {
    ctx.imageSmoothingEnabled = true;
    const P = _mmLo ? _LOC_LO : WORLD_MAP_PX;
    ctx.drawImage(_wmc, winTx * P, winTy * P, winTilesX * P, winTilesY * P, mmX, mmY, mmW, mmH);
    ctx.imageSmoothingEnabled = false;
  }
  const _mmTileFx = Math.floor(winTx), _mmTileFy = Math.floor(winTy);
  if (_wmc) { /* местность уже нарисована */ } else if (!_mmTileCv || _mmTileCvTx !== _mmTileFx || _mmTileCvTy !== _mmTileFy || _mmTileCvSc !== mmSc || _mmTileCvTheme !== th.mmFloor) {
    _mmTileCvTx = _mmTileFx; _mmTileCvTy = _mmTileFy; _mmTileCvSc = mmSc; _mmTileCvTheme = th.mmFloor;
    const bufTilesX = Math.ceil(winTilesX) + _MM_MARGIN * 2 + 2;
    const bufTilesY = Math.ceil(winTilesY) + _MM_MARGIN * 2 + 2;
    const bufPxX = Math.ceil(bufTilesX * mmSc), bufPxY = Math.ceil(bufTilesY * mmSc);
    if (!_mmTileCv) _mmTileCv = document.createElement('canvas');
    if (_mmTileCv.width !== bufPxX || _mmTileCv.height !== bufPxY) { _mmTileCv.width = bufPxX; _mmTileCv.height = bufPxY; }
    const mctx = _mmTileCv.getContext('2d');
    mctx.clearRect(0, 0, bufPxX, bufPxY);
    mctx.fillStyle = th.mmFloor;
    mctx.beginPath();
    const bufTx0 = _mmTileFx - _MM_MARGIN, bufTy0 = _mmTileFy - _MM_MARGIN;
    const tx0 = Math.max(0, bufTx0), tx1 = Math.min(dungeon.w - 1, bufTx0 + bufTilesX - 1);
    const ty0 = Math.max(0, bufTy0), ty1 = Math.min(dungeon.h - 1, bufTy0 + bufTilesY - 1);
    for (let ty = ty0; ty <= ty1; ty++) {
      const row = dungeon.grid[ty];
      for (let tx = tx0; tx <= tx1; tx++) {
        if (row[tx] === WALL) continue;
        mctx.rect((tx - bufTx0) * mmSc, (ty - bufTy0) * mmSc, Math.max(1, Math.ceil(mmSc)), Math.max(1, Math.ceil(mmSc)));
      }
    }
    mctx.fill();
  }
  const _mmBlitX = mmX - (winTx - (_mmTileCvTx - _MM_MARGIN)) * mmSc;
  const _mmBlitY = mmY - (winTy - (_mmTileCvTy - _MM_MARGIN)) * mmSc;
  // Half strength: each location's own floor colour still identifies where you
  // are, but at full opacity it shouts over the blips, which are the point.
  if (!_wmc) {
    ctx.globalAlpha = 0.42;
    ctx.drawImage(_mmTileCv, _mmBlitX, _mmBlitY);
    ctx.globalAlpha = 1;
  }

  const mmEnemies = serverEnemies;
  const _mmR = Math.max(1, mmSc * 0.8);
  ctx.fillStyle = 'rgba(233,55,76,0.9)';
  ctx.beginPath();
  mmEnemies.forEach(e => {
    if ((e.hp || 0) <= 0 || e.isBoss) return;
    const ex = mmX + (e.x / TILE - winTx) * mmSc, ey = mmY + (e.y / TILE - winTy) * mmSc;
    ctx.moveTo(ex + _mmR, ey); ctx.arc(ex, ey, _mmR, 0, Math.PI * 2);
  });
  ctx.fill();
  // Boss skull icon on minimap
  const _bossIconSz = Math.max(8, Math.round(mmSc * 4));
  ctx.font = `${_bossIconSz}px serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  mmEnemies.forEach(e => {
    if ((e.hp || 0) <= 0 || !e.isBoss) return;
    const ex = mmX + (e.x / TILE - winTx) * mmSc, ey = mmY + (e.y / TILE - winTy) * mmSc;
    ctx.fillText('💀', ex, ey);
  });
  // Радиус АВТО (_autoLeashR, js/game.js): включено — яркий круг вокруг
  // точки, где стоит АВТО, и сама точка; выключено (или открыт ползунок) —
  // бледный круг вокруг игрока, чтобы было видно, что попадёт в зону.
  if (typeof _autoLeashZone === 'function' && _autoLeashZone() && typeof _autoLeashR === 'function') {
    const on = typeof _autoLeashOn === 'function' && _autoLeashOn();
    const preview = typeof _autoRadiusPreview !== 'undefined' && _autoRadiusPreview;
    const a = on && typeof _autoAnchorPt === 'function' ? _autoAnchorPt() : p;
    const ax = mmX + (a.x / TILE - winTx) * mmSc, ay = mmY + (a.y / TILE - winTy) * mmSc;
    const ar = _autoLeashR() / TILE * mmSc;
    if (on || preview) {
      ctx.fillStyle = 'rgba(141,238,70,0.10)';
      ctx.beginPath(); ctx.arc(ax, ay, ar, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(141,238,70,0.85)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(ax, ay, ar, 0, Math.PI * 2); ctx.stroke();
      if (on) {
        ctx.fillStyle = 'rgba(141,238,70,0.9)';
        ctx.beginPath(); ctx.arc(ax, ay, 1.8, 0, Math.PI * 2); ctx.fill();
      }
    } else {
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = 'rgba(141,238,70,0.35)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(ax, ay, ar, 0, Math.PI * 2); ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  // Телепорты: светящееся кольцо с точкой. Пад за краем окна прижимаем к
  // краю стрелкой-точкой — видно, куда идти к выходу.
  if (typeof minimapPads === 'function') {
    const _PAD_COL = { portal: '#5fd6ff', return: '#4ee69a', season: '#ffd24a', event: '#ff7a5c', locked: '#7a6e86' };
    const _pr = Math.max(3, mmSc * 2.2);
    const _tt = performance.now() / 1000;
    for (const pd of minimapPads()) {
      let px = mmX + (pd.x / TILE - winTx) * mmSc, py = mmY + (pd.y / TILE - winTy) * mmSc;
      const col = _PAD_COL[pd.kind] || '#5fd6ff';
      const inside = px >= mmX + 3 && px <= mmX + mmW - 3 && py >= mmY + 3 && py <= mmY + mmH - 3;
      if (!inside) {
        px = Math.max(mmX + 4, Math.min(mmX + mmW - 4, px));
        py = Math.max(mmY + 4, Math.min(mmY + mmH - 4, py));
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(px, py, 2.2, 0, Math.PI * 2); ctx.fill();
        continue;
      }
      const pulse = 1 + Math.sin(_tt * 3 + pd.x) * 0.18;
      ctx.globalAlpha = 0.35;
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(px, py, _pr * 1.6 * pulse, 0, Math.PI * 2); ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = col; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(px, py, _pr, 0, Math.PI * 2); ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(px, py, Math.max(1, _pr * 0.35), 0, Math.PI * 2); ctx.fill();
    }
  }
  const _mmRn = Math.max(1, mmSc);
  ctx.fillStyle = 'rgba(240,168,60,0.95)';
  ctx.beginPath();
  npcs.forEach(n => {
    const nx = mmX + (n.x / TILE - winTx) * mmSc, ny = mmY + (n.y / TILE - winTy) * mmSc;
    ctx.moveTo(nx + _mmRn, ny); ctx.arc(nx, ny, _mmRn, 0, Math.PI * 2);
  });
  ctx.fill();
  if (socket?.connected) {
    const _mmRop = Math.max(1.5, mmSc);
    ctx.fillStyle = 'rgba(235,201,135,0.95)';
    ctx.beginPath();
    otherPlayers.forEach(op => {
      if (op.x == null) return;
      const ox = mmX + (op.x / TILE - winTx) * mmSc, oy = mmY + (op.y / TILE - winTy) * mmSc;
      ctx.moveTo(ox + _mmRop, oy); ctx.arc(ox, oy, _mmRop, 0, Math.PI * 2);
    });
    ctx.fill();
  }
  // Player is always at the window's center
  const pdx = mmX + mmW / 2, pdy = mmY + mmH / 2;
  ctx.fillStyle = 'rgba(121,220,35,0.28)';
  ctx.beginPath(); ctx.arc(pdx, pdy, 5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#8dee46';
  ctx.beginPath(); ctx.arc(pdx, pdy, 2.5, 0, Math.PI * 2); ctx.fill();
  ctx.restore();

  ctx.strokeStyle = HUD_FRAME_DIM; ctx.lineWidth = 1;
  roundRect(ctx, mmX, mmY, mmW, mmH, 8); ctx.stroke();
}

function drawHeader() {
  if (!player || !dungeon) return;
  const p = player;
  const F = 'system-ui, -apple-system, sans-serif';

  ctx.save();

  drawMiniMapPanel();

  // ── Player plate ──────────────────────────────────────────
  const mp = hudMiniMapRect();
  // Всё внутри плашки разложено под ЕЁ высоту, а она уменьшается вместе с
  // остальным HUD. Поэтому здесь исходные числа, пропущенные через hud() и
  // hudF(): иначе аватар, полосы и чипы остались бы прежними в плашке,
  // которая под них уже мала.
  const px = hud(6), py = hud(4), pw = mp.x - px - hud(4), ph = HUD_PLATE_H;
  const pRight = px + pw - hud(11);
  _hudPanel(px, py, pw, ph, 12);

  // ── Значок уровня, как в «Пепельном крае» ─────────────────
  // Круглая тёмная медаль с золотым кольцом и крупной золотой цифрой.
  const avR = hud(23), avX = px + hud(30), avY = py + hud(32);
  ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = hud(4);
  ctx.beginPath(); ctx.arc(avX, avY, avR + hud(3), 0, Math.PI * 2); ctx.stroke();
  const _lvG = ctx.createRadialGradient(avX - avR * 0.2, avY - avR * 0.3, 1, avX, avY, avR * 1.4);
  _lvG.addColorStop(0, '#3a2d24'); _lvG.addColorStop(0.7, '#151116');
  ctx.fillStyle = _lvG;
  ctx.beginPath(); ctx.arc(avX, avY, avR, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#8a6a2f'; ctx.lineWidth = hud(2);
  ctx.beginPath(); ctx.arc(avX, avY, avR + hud(1), 0, Math.PI * 2); ctx.stroke();
  ctx.font = `bold ${hudF(p.lvl >= 100 ? 17 : 21)}px 'Philosopher', Georgia, serif`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#e2b75e';
  ctx.fillText(p.lvl, avX, avY + 1);

  // Class badge — the opposite corner from the level badge, same size/style.
  // Drawn regardless of hasTgAvatar above: when the Telegram photo is showing
  // in the main circle, this is the only place the class portrait itself
  // still appears on the avatar (the name+class line below is text only).
  const cbR = hud(11), cbX = avX + hud(14), cbY = avY + avR - 2;
  drawClassBadgeCtx(ctx, p.type, cbX, cbY, cbR * 2);
  ctx.strokeStyle = 'rgba(22,15,23,0.96)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(cbX, cbY, cbR, 0, Math.PI * 2); ctx.stroke();

  // ── Name + class ──────────────────────────────────────────
  const infoX = avX + avR + hud(12);
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  ctx.font = `bold ${hudF(15)}px 'Philosopher', Georgia, serif`; ctx.fillStyle = HUD_TEXT;
  // Ник — до кнопки «Оффлайн» в той же строке (getOfflineFarmBtnPos,
  // js/input.js): длинный обрезается многоточием, а не уходит под кнопку.
  let nick = (netUsername || p.charDef.name).slice(0, 14);
  const nickMaxW = getOfflineFarmBtnPos().x - hud(6) - infoX;
  if (ctx.measureText(nick).width > nickMaxW) {
    while (nick.length > 1 && ctx.measureText(nick + '…').width > nickMaxW) nick = nick.slice(0, -1);
    nick += '…';
  }
  ctx.fillText(nick, infoX, py + hud(20));
  ctx.font = `${hudF(11)}px ${F}`; ctx.fillStyle = p.charDef.color + 'e0';
  ctx.fillText(p.charDef.name, infoX, py + hud(35));
  // БМ (battle might) reads as part of the class line — "Танк БМ 3150" — not
  // as a currency, so it sits here rather than in the chip row below.
  const bmX = infoX + ctx.measureText(p.charDef.name).width + hud(8);
  ctx.font = `bold ${hudF(9)}px ${F}`; ctx.fillStyle = 'rgba(240,196,110,0.8)';
  ctx.fillText(t('bmAbbrev'), bmX, py + hud(35));
  const bmLblW = ctx.measureText(t('bmAbbrev')).width;
  ctx.font = `bold ${hudF(11)}px ${F}`; ctx.fillStyle = '#f0c46e';
  ctx.fillText(_hudNum(typeof calcBM === 'function' ? calcBM(p) : 0), bmX + bmLblW + hud(4), py + hud(35));

  // ── HP / XP ───────────────────────────────────────────────
  // Full numbers, not _hudNum's K/M/B rounding: unlike the BM figure above,
  // this is the one pair of stats a player actually reads exact values off
  // of moment to moment. fontScale 0.7 makes room for the longer string —
  // see _hudBar's shrink-to-fit for the rest of that margin.
  //
  // CP (PvP-запас, см. PVP_CP_MULT) — отдельной полосой над HP, как только
  // сервер прислал его (cpSync); до того три полосы не влезают, и раскладка
  // остаётся прежней.
  const barX = infoX, barW = pRight - infoX;
  const hasCp = p.maxCp > 0;
  if (hasCp) {
    _hudBar(barX, py + hud(39), barW, hud(8),
      Math.max(0, p.cp || 0) / p.maxCp,
      // CP — оранжевая полоса.
      '#9a4a10', '#f59a3c',
      'CP ' + Math.ceil(Math.max(0, p.cp || 0)).toLocaleString() + ' / ' + Math.floor(p.maxCp).toLocaleString(),
      null, 0.7);
  }
  _hudBar(barX, py + hud(hasCp ? 49 : 42), barW, hud(hasCp ? 10 : 12),
    p.maxHp ? p.hp / p.maxHp : 0,
    '#8a2219', '#e0563f',
    Math.ceil(p.hp).toLocaleString() + ' / ' + Math.floor(p.maxHp).toLocaleString(),
    null, 0.7);
  // Floor the XP readout: party kills split their reward (result.xp / members
  // on the server), so xp is legitimately fractional and float addition turns
  // that into "858.9999999999418" on the bar.
  _hudBar(barX, py + hud(hasCp ? 61 : 58), barW, hud(hasCp ? 8 : 10),
    p.xpNext ? p.xp / p.xpNext : 0,
    '#6a48b0', '#a27fe3',
    Math.floor(p.xp).toLocaleString() + ' / ' + Math.floor(p.xpNext).toLocaleString(),
    null, 0.7);

  // ── Currency chips ────────────────────────────────────────
  // Liberty (Nexum) is the balance players track exactly — teleport stones,
  // gear crafting and pet crafting all cost precise Nexum amounts — so it is
  // spelled out in full instead of through _hudNum's K/M/B rounding, which
  // is fine for a glance at gold but hides the figure players need here.
  const chipY = py + hud(74), chipH = hud(20), chipGap = hud(5), chipX0 = px + hud(10);
  const _nxBal = window._nexumBalance || 0;
  const _grBal = window._gramBalance || 0;
  const chips = [
    { icon: 'coin', color: '#f0b44a', val: _hudNum(p.gold) },
    { img: '/images/nexum-coin_v2.png', color: '#5fe08f', val: Math.floor(_nxBal).toLocaleString() },
    { img: '/images/gram-icon.png', color: '#7fd0ff', val: _grBal >= 1000 ? _hudNum(_grBal) : _grBal.toFixed(2) },
  ];
  const chipW = (pRight + 1 - chipX0 - chipGap * (chips.length - 1)) / chips.length;
  ctx.textBaseline = 'middle';
  for (let i = 0; i < chips.length; i++) {
    const c = chips[i], cx = chipX0 + i * (chipW + chipGap);
    ctx.fillStyle = 'rgba(23,16,23,0.85)';
    roundRect(ctx, cx, chipY, chipW, chipH, hud(9)); ctx.fill();
    ctx.strokeStyle = 'rgba(215,174,91,0.30)'; ctx.lineWidth = 1;
    roundRect(ctx, cx, chipY, chipW, chipH, hud(9)); ctx.stroke();
    if (c.img) {
      const img = _getPotImg(c.img);
      if (img && img.complete && img.naturalWidth > 0) ctx.drawImage(img, cx + hud(3), chipY + hud(4), hud(12), hud(12));
      else drawIconCtx(ctx, 'coin', cx + hud(9), chipY + chipH / 2, hud(11), c.color);
    } else {
      drawIconCtx(ctx, c.icon, cx + hud(9), chipY + chipH / 2, hud(11), c.color);
    }
    // Same size as the HP/XP readout above (_hudBar's fontScale-0.7 base) —
    // the two are read in the same glance, and one visibly bigger than the
    // other reads as two HUDs stitched together rather than one. Same
    // shrink-to-fit floor (7) too, so an un-rounded Liberty balance stays
    // inside its chip instead of running under the next one.
    const textX = cx + hud(19), maxTextW = cx + chipW - hud(4) - textX;
    let fontPx = Math.round(12 * 0.7);
    ctx.font = `bold ${fontPx}px ${F}`;
    while (fontPx > 7 && ctx.measureText(c.val).width > maxTextW) {
      fontPx -= 0.5;
      ctx.font = `bold ${fontPx}px ${F}`;
    }
    ctx.textAlign = 'left';
    ctx.lineJoin = 'round'; ctx.lineWidth = 2.2;
    ctx.strokeStyle = 'rgba(0,0,0,0.75)';
    ctx.strokeText(c.val, textX, chipY + chipH / 2 + 0.5);
    ctx.fillStyle = c.color;
    ctx.fillText(c.val, textX, chipY + chipH / 2 + 0.5);
  }

  ctx.restore();
}

// ─────────────────────────────────────────────────────────
//  JOYSTICK
// ─────────────────────────────────────────────────────────
// ── прозрачность ──────────────────────────────────────────────────────────
// Джойстик лежит поверх мира в нижней трети экрана — там, куда игрок идёт.
// Непрозрачная база закрывает ровно то место, на которое он смотрит, когда
// решает, куда шагнуть; поэтому прозрачность здесь не украшение, а
// настройка управления, и её ставит игрок, а не я.
//
// В localStorage, а не на сервере: это свойство ЭКРАНА, а не аккаунта. На
// телефоне под солнцем нужно плотнее, на планшете дома — легче, и синхрон
// между устройствами тут был бы вредом.
const JOY_ALPHA_MIN = 0.15, JOY_ALPHA_MAX = 1;
let _joyAlpha = null;
function joyAlpha() {
  if (_joyAlpha === null) {
    let v;
    // Приватный режим и заблокированные куки бросают на самом ЧТЕНИИ, а не
    // возвращают null. Непойманное — это чёрный экран вместо игры.
    try { v = parseFloat(localStorage.getItem('liberty.joyAlpha')); } catch (e) { v = NaN; }
    _joyAlpha = Number.isFinite(v) ? Math.min(JOY_ALPHA_MAX, Math.max(JOY_ALPHA_MIN, v)) : 0.66;
  }
  return _joyAlpha;
}
function setJoyAlpha(v) {
  const n = Math.min(JOY_ALPHA_MAX, Math.max(JOY_ALPHA_MIN, Number(v)));
  if (!Number.isFinite(n)) return;
  _joyAlpha = n;
  try { localStorage.setItem('liberty.joyAlpha', String(n)); } catch (e) { /* приватный режим */ }
}

// ── расположение кнопок HUD (свободная перестановка) ───────────────────────
// Тот же принцип, что у joyAlpha чуть выше: свойство ЭКРАНА игрока, не
// аккаунта — в localStorage, без синхронизации между устройствами. Каждая
// запись — ЦЕНТР переставленного элемента как доля экрана (0..1 от W/H), а
// не пиксели: при повороте или на другом устройстве позиция масштабируется
// вместе с экраном, а не остаётся приколоченной к старым пикселям.
//
// Пусто (нет записи для id) значит «элемент на своём обычном месте» —
// getAttackBtnPos/getSkillBtnPos/joyCenter/и т.д. (js/input.js) сами решают,
// что это за место, по своей обычной формуле fanPos(). hudOverride() —
// единственная точка, где эти формулы можно подменить: она не заводит
// вторую систему координат, она просто отдаёт другое число вместо той же
// формулы, когда игрок это место передвинул (openHudEditMode, js/input.js).
let _hudLayout = null;
function hudLayout() {
  if (_hudLayout === null) {
    let parsed = null;
    try { parsed = JSON.parse(localStorage.getItem('liberty.hudLayout')); } catch (e) { parsed = null; }
    _hudLayout = (parsed && typeof parsed === 'object') ? parsed : {};
  }
  return _hudLayout;
}
function _saveHudLayout() {
  try { localStorage.setItem('liberty.hudLayout', JSON.stringify(hudLayout())); } catch (e) { /* приватный режим */ }
}
function hudOverride(id) {
  const o = hudLayout()[id];
  if (!o || !Number.isFinite(o.xPct) || !Number.isFinite(o.yPct)) return null;
  return { x: o.xPct * W, y: o.yPct * H };
}
function setHudOverride(id, x, y) {
  hudLayout()[id] = { xPct: x / W, yPct: y / H };
}
function resetHudLayout() {
  _hudLayout = {};
  _saveHudLayout();
}

let _joyKnobGrad = null, _joyKnobGradKx = null, _joyKnobGradKy = null;
// Ring, four direction arrows, four studs on the diagonals, and a knob that
// lights up while it is being pushed — the arrows are what make it read as a
// pad rather than a circle drawn on the floor.
function drawJoystick() {
  const jc = joyCenter();
  const held = joy.active && (joy.dx || joy.dy);

  ctx.save();
  // Значение ползунка (Профиль → Звук) — это покой; под пальцем джойстик
  // всё равно плотнее, иначе настройка «почти прозрачно» отняла бы у игрока
  // и то, чем он целится.
  const _ja = joyAlpha();
  ctx.globalAlpha = held ? Math.min(1, _ja + 0.29) : _ja;

  // Джойстик «Пепельного края»: прозрачный диск с тонким кольцом и золотая
  // ручка с бликом — без стрелок и заклёпок.
  const ring = ctx.createRadialGradient(jc.x, jc.y, 0, jc.x, jc.y, JOY_R);
  ring.addColorStop(0, 'rgba(255,255,255,0.05)'); ring.addColorStop(0.55, 'rgba(255,255,255,0.05)');
  ring.addColorStop(0.56, 'rgba(255,255,255,0.11)'); ring.addColorStop(0.58, 'rgba(255,255,255,0.11)');
  ring.addColorStop(0.6, 'rgba(255,255,255,0.03)'); ring.addColorStop(1, 'rgba(255,255,255,0.03)');
  ctx.fillStyle = ring;
  ctx.beginPath(); ctx.arc(jc.x, jc.y, JOY_R, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.17)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(jc.x, jc.y, JOY_R - 0.75, 0, Math.PI * 2); ctx.stroke();

  const kx = jc.x + joy.dx * JOY_R, ky = jc.y + joy.dy * JOY_R;
  if (_joyKnobGrad === null || kx !== _joyKnobGradKx || ky !== _joyKnobGradKy) {
    _joyKnobGrad = ctx.createRadialGradient(kx - JOY_KNOB * 0.2, ky - JOY_KNOB * 0.3, 0, kx, ky, JOY_KNOB * 1.1);
    _joyKnobGrad.addColorStop(0, '#f6e3b4'); _joyKnobGrad.addColorStop(0.55, '#b98c3e'); _joyKnobGrad.addColorStop(1, '#5b4120');
    _joyKnobGradKx = kx; _joyKnobGradKy = ky;
  }
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.65)'; ctx.shadowBlur = 10; ctx.shadowOffsetY = 4;
  ctx.fillStyle = _joyKnobGrad;
  ctx.beginPath(); ctx.arc(kx, ky, JOY_KNOB, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  ctx.strokeStyle = 'rgba(0,0,0,0.3)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(kx, ky, JOY_KNOB + 1, 0, Math.PI * 2); ctx.stroke();

  ctx.restore();
}

// ── Кнопки «Пепельного края» ───────────────────────────────────────────────
// Круглая тёмная кнопка: радиальный градиент с бликом слева сверху, золотое
// кольцо (ring — цвет кольца, w — толщина), тень под кнопкой.
function _aeBtn(x, y, r, ring, w, glow) {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.7)'; ctx.shadowBlur = 12; ctx.shadowOffsetY = 4;
  const g = ctx.createRadialGradient(x - r * 0.2, y - r * 0.36, 1, x, y, r * 1.1);
  g.addColorStop(0, '#3b2c2a'); g.addColorStop(0.72, '#151016');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  if (glow) {
    ctx.save(); ctx.shadowColor = glow; ctx.shadowBlur = 18;
    ctx.strokeStyle = ring; ctx.lineWidth = w;
    ctx.beginPath(); ctx.arc(x, y, r - w / 2, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }
  ctx.strokeStyle = ring; ctx.lineWidth = w;
  ctx.beginPath(); ctx.arc(x, y, r - w / 2, 0, Math.PI * 2); ctx.stroke();
}
// Перезарядка сектором-«часами» поверх кнопки: frac — оставшаяся доля.
function _aeCdSweep(x, y, r, frac) {
  if (!(frac > 0)) return;
  ctx.fillStyle = 'rgba(0,0,0,0.72)';
  ctx.beginPath(); ctx.moveTo(x, y);
  ctx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(1, frac));
  ctx.closePath(); ctx.fill();
}

// ─────────────────────────────────────────────────────────
//  ACTION FAN BACKDROP
// ─────────────────────────────────────────────────────────
// The tray the four skill buttons ride on, plus the collar around the attack
// hub at its centre. Geometry comes from fanCenter()/fanPos() in js/input.js,
// so this and the buttons (and the hit tests) can never drift apart. Purely
// decorative — nothing here is touchable.
const FAN_TRAY_IN = hud(60), FAN_TRAY_OUT = hud(126);   // skill tray
// Swept counter-clockwise, far enough round to seat the lowest skill button
// whole. Both ends run off the screen — the near one past the right edge, the
// far one under the bottom nav — and are simply clipped there, the way the
// tray is meant to read: as a wheel the screen corner cuts into.
const FAN_TRAY_A0 = -44, FAN_TRAY_A1 = -210;
const FAN_COLLAR_IN = hud(46), FAN_COLLAR_OUT = hud(57);
// How many seats the tray currently has to hold — four, or five once the
// fifth, independent slot (player.foreignSkill, granted only by the
// legendary-rune-reroll jackpot) has an ability in it. Formula reproduces
// the FAN_TRAY_A1 constant above exactly at
// seatCount=4 (same ~25° buffer past the last seat as at the near end), so
// the tray is pixel-identical to before for every player without one.
function _fanSeatCount() {
  if (!player) return 4;
  return 4 + (player.foreignSkill ? 1 : 0) + 1;
}
function _fanTrayA1(seatCount) { return fanSkillAngle(Math.min(seatCount, 5) - 1) - 25; }

// Annular sector from a0° to a1°, swept counter-clockwise (a1 < a0)
function _fanSector(c, rIn, rOut, a0, a1) {
  const r0 = a0 * Math.PI / 180, r1 = a1 * Math.PI / 180;
  ctx.beginPath();
  ctx.arc(c.x, c.y, rOut, r0, r1, true);
  ctx.arc(c.x, c.y, rIn,  r1, r0, false);
  ctx.closePath();
}

function _fanGem(x, y, s) {
  ctx.beginPath();
  ctx.moveTo(x, y - s); ctx.lineTo(x + s, y); ctx.lineTo(x, y + s); ctx.lineTo(x - s, y);
  ctx.closePath(); ctx.fill();
}

// В «Пепельном крае» под навыками нет подставки — кнопки висят над миром
// сами по себе. Подставка Liberty выключена; вернуть — true здесь.
let _hudFanTray = false;
function drawActionFan() {
  if (!player || !_hudFanTray) return;
  if (!_uiBtnGrads) _buildUiBtnGrads();
  const c = _uiBtnGrads.fanC;

  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, W, H - NAV_H); ctx.clip();

  const seatCount = _fanSeatCount();
  const trayA1 = _fanTrayA1(seatCount);

  _fanSector(c, FAN_TRAY_IN, FAN_TRAY_OUT, FAN_TRAY_A0, trayA1);
  ctx.fillStyle = _uiBtnGrads.fanBg; ctx.fill();
  ctx.strokeStyle = 'rgba(203,161,89,0.34)'; ctx.lineWidth = 1.5; ctx.stroke();

  // A hairline between each pair of seats, so the tray reads as four (or,
  // fifth slot active, five) slots rather than one band — and a gem on the
  // rim above each one.
  const rims = [FAN_TRAY_A0, trayA1];
  ctx.strokeStyle = 'rgba(203,161,89,0.16)'; ctx.lineWidth = 1;
  for (let i = 0; i < Math.min(seatCount, 5) - 1; i++) {
    const deg = (fanSkillAngle(i) + fanSkillAngle(i + 1)) / 2;
    rims.push(deg);
    const a = deg * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
    ctx.beginPath();
    ctx.moveTo(c.x + FAN_TRAY_IN * ca,  c.y + FAN_TRAY_IN * sa);
    ctx.lineTo(c.x + FAN_TRAY_OUT * ca, c.y + FAN_TRAY_OUT * sa);
    ctx.stroke();
  }

  _fanSector(c, FAN_COLLAR_IN, FAN_COLLAR_OUT, FAN_TRAY_A0 + 6, trayA1 - 6);
  ctx.fillStyle = _uiBtnGrads.fanCollar; ctx.fill();
  ctx.strokeStyle = 'rgba(203,161,89,0.30)'; ctx.lineWidth = 1; ctx.stroke();

  ctx.fillStyle = 'rgba(203,161,89,0.5)';
  for (const deg of rims) {
    const a = deg * Math.PI / 180;
    const gx = c.x + FAN_TRAY_OUT * Math.cos(a), gy = c.y + FAN_TRAY_OUT * Math.sin(a);
    if (gx > W - 6 || gy > H - NAV_H - 6) continue;  // half a gem on the cut edges reads as dirt
    _fanGem(gx, gy, 3.5);
  }

  ctx.restore();
}

// ─────────────────────────────────────────────────────────
//  SKILL BUTTONS (on the fan's arc — getSkillBtnPos, js/input.js)
// ─────────────────────────────────────────────────────────
// Gradient cache: 5 seats (the 4 real slots plus the fifth, independent
// one — index 4, only ever drawn once player.foreignSkill is set) × 3
// states (flash / ready / cooldown). Always built for all 5 regardless of
// whether the fifth is in use today — cheap, and means learning a jackpot
// skill mid-session needs no cache-busting hook of its own.
// Invalidated on resize via _skillBtnGradCache = null in game.js
let _skillBtnGradCache = null;
function _buildSkillBtnGrads() {
  _skillBtnGradCache = Array.from({ length: 5 }, (_, i) => {
    const b = getSkillBtnPos(i);
    const flash = ctx.createLinearGradient(b.x, b.y, b.x, b.y + b.h);
    flash.addColorStop(0, 'rgba(63,43,65,0.97)'); flash.addColorStop(1, 'rgba(33,22,34,0.99)');
    const ready = ctx.createLinearGradient(b.x, b.y, b.x, b.y + b.h);
    ready.addColorStop(0, 'rgba(39,27,40,0.97)'); ready.addColorStop(1, 'rgba(20,14,21,0.99)');
    const cd = ctx.createLinearGradient(b.x, b.y, b.x, b.y + b.h);
    cd.addColorStop(0, 'rgba(23,16,23,0.97)'); cd.addColorStop(1, 'rgba(14,10,14,0.99)');
    return { flash, ready, cd, x: b.x, y: b.y, w: b.w, h: b.h };
  });
}

const _F_SKILL = 'system-ui, -apple-system, Arial';
function drawSkillButtons() {
  if (!player) return;
  const skills = SKILL_DEF[player.type];
  if (!skills) return;
  if (!_skillBtnGradCache) _buildSkillBtnGrads();

  // The four real slots, plus — once the equipped weapon's legendary rune
  // carries one — the fifth, independent one: its own icon/cd (from the
  // borrowed ability's own definition, not player.type's), its own cooldown
  // key (FOREIGN_SKILL_KEY, never one of Q/W/E/R), locked by its OWN level
  // (player.foreignSkill.level), never player.skillLevels.
  const fs = player.foreignSkill;
  const seats = [0, 1, 2, 3].map(i => ({
    // Resolved to whichever version (base/advanced) is active — key/cd/level
    // are identical either way (see _activeSkillDef, js/player.js), only the
    // icon/art shown here differs.
    sk: (typeof _activeSkillDef === 'function') ? _activeSkillDef(player.type, i) : skills[i],
    cooldownKey: null, // resolved from sk.key below — real slots only
  }));
  if (fs) {
    seats.push({
      sk: (SKILL_DEF[fs.cls] || []).find(s => s.key === fs.key) || { key: FOREIGN_SKILL_KEY, cd: 0 },
      cooldownKey: FOREIGN_SKILL_KEY,
      locked: (fs.level || 0) <= 0,
    });
  }
  // Навык надетого эпического/легендарного скина — своё место (skillY).
  const ss = player.skinSkill;
  if (ss) {
    seats.push({
      sk: skinSkillUiDef(ss) || { key: SKIN_SKILL_KEY, cd: 0 },
      cooldownKey: SKIN_SKILL_KEY,
      locked: (ss.level || 0) <= 0,
      pos: getSkinSkillBtnPos(),
    });
  } else {
    // Без эпического/легендарного скина место не пропадает: пустая
    // неактивная кнопка с подписью «Скин».
    seats.push({ sk: { key: SKIN_SKILL_KEY, cd: 0 }, cooldownKey: SKIN_SKILL_KEY, empty: true, pos: getSkinSkillBtnPos() });
  }

  for (let i = 0; i < seats.length; i++) {
    const { sk, locked: seatLocked } = seats[i];
    const cooldownKey = seats[i].cooldownKey || sk.key;
    const grads = _skillBtnGradCache[i];
    const b = seats[i].pos || grads; // positions cached inside grads
    const locked = seatLocked != null ? seatLocked : ((player.skillLevels || {})[sk.key] || 0) <= 0;
    const cd = player.skillCooldowns[cooldownKey] || 0;
    const ready = !locked && cd <= 0;
    const isFlash = skillFlash && skillFlash.key === cooldownKey && skillFlash.timer > 0;
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const r = b.w / 2;

    if (seats[i].empty) {
      _aeBtn(cx, cy, r, '#5a4628', 2, null);
      ctx.save();
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath(); ctx.arc(cx, cy, r - 2, 0, Math.PI * 2); ctx.fill();
      ctx.font = `bold ${hudF(12)}px 'Fira Sans Condensed', ${_F_SKILL}`;
      ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(169,156,136,0.85)';
      ctx.fillText(t('skinSeatLabel'), cx, cy);
      ctx.restore();
      continue;
    }

    // Кнопка «Пепельного края»: тёмный круг, золотое кольцо; вспышка — ярче.
    _aeBtn(cx, cy, r, isFlash ? '#f3d892' : '#8a6a2f', 2, isFlash ? 'rgba(226,183,94,0.6)' : null);
    ctx.save();
    ctx.beginPath(); ctx.arc(cx, cy, r - 2, 0, Math.PI * 2); ctx.clip();
    ctx.globalAlpha = locked ? 0.4 : 1;
    const img = sk.img ? _getPotImg(sk.img) : null;
    if (img && img.complete && img.naturalWidth > 0) {
      const d = (r - 2) * 2;
      ctx.drawImage(img, cx - d / 2, cy - d / 2, d, d);
    } else {
      drawIconCtx(ctx, sk.icon, cx, cy, r * 1.05, '#f1e8d3');
    }
    ctx.globalAlpha = 1;
    // Перезарядка — тёмный сектор, убывающий по часовой, как в той игре.
    if (!locked && cd > 0) _aeCdSweep(cx, cy, r, cd / Math.max(cd, sk.cd || cd));
    ctx.restore();
    if (locked) {
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath(); ctx.arc(cx, cy, r - 2, 0, Math.PI * 2); ctx.fill();
    }

    // Not-yet-studied skills show a lock instead of a cooldown countdown
    if (locked) {
      drawIconCtx(ctx, 'lock', cx, cy, r * 0.8, '#a99c88');
    } else if (!ready) {
      ctx.font = `bold ${hudF(15)}px 'Fira Sans Condensed', ${_F_SKILL}`; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
      ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.85)'; ctx.lineJoin = 'round';
      const _cdt = cd >= 10 ? Math.ceil(cd) : cd.toFixed(1);
      ctx.strokeText(_cdt, cx, cy); ctx.fillStyle = '#f1e8d3'; ctx.fillText(_cdt, cx, cy);
    }
  }
}

// ─────────────────────────────────────────────────────────
//  HUD EDIT MODE — ручки поверх каждого переставляемого элемента
// ─────────────────────────────────────────────────────────
// Рисует пунктирное кольцо и подпись над КАЖДЫМ элементом из
// _hudEditElements() (js/input.js) на его ТЕКУЩЕМ месте — обычном или уже
// переставленном, разницы нет: get() каждого элемента читает те же
// getXBtnPos()/joyCenter(), что рисование вне режима редактирования, а те
// сами читают hudOverride(). Перетаскиваемый прямо сейчас элемент
// подсвечен ярче — единственный визуальный признак того, какое кольцо
// сейчас «в руке» у игрока.
function drawHudEditOverlay() {
  if (!hudEditMode || typeof _hudEditElements !== 'function') return;
  const els = _hudEditElements();
  ctx.save();
  els.forEach(e => {
    const p = e.get();
    if (!p) return;
    const active = _hudDragId === e.id;
    const rr = p.r + 6;
    ctx.beginPath();
    ctx.setLineDash([4, 4]);
    ctx.lineWidth = active ? 2.5 : 1.5;
    ctx.strokeStyle = active ? '#ebab4b' : 'rgba(235,171,74,0.65)';
    ctx.arc(p.x, p.y, rr, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);
    if (active) {
      ctx.fillStyle = 'rgba(235,171,74,0.18)';
      ctx.beginPath(); ctx.arc(p.x, p.y, rr, 0, Math.PI * 2); ctx.fill();
    }
    ctx.font = `bold ${hudF(11)}px ${_F_SKILL}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(25,17,26,0.9)';
    ctx.strokeText(e.label, p.x, p.y - rr - 12);
    ctx.fillStyle = '#f2d39c';
    ctx.fillText(e.label, p.x, p.y - rr - 12);
  });
  ctx.restore();
}

// ─────────────────────────────────────────────────────────
//  НАВЫК ПИТОМЦА — кружок в правом нижнем углу, под атакой
// ─────────────────────────────────────────────────────────
// Выглядит как навык игрока и читается так же: пока идёт откат — затемнён и
// с числом, как только готов — светится. Отличие одно и оно намеренное:
// нажимать нечего. Навык питомца применяется сам раз в тридцать секунд
// (Room._petSkillTick), поэтому у кружка нет ни хит-теста, ни вспышки
// нажатия — он показывает, а не принимает.
//
// Иконка берётся с НАДЕТОГО питомца, а не с petSkillId: во время действия
// бафа питомца можно снять или сменить, и кружок обязан показывать того, кто
// будет применять навык дальше, а не того, чей баф ещё висит (для бафа есть
// своя фишка в drawBuffStrip).
function drawPetSkillButton() {
  if (!player || typeof petSkillOf !== 'function') return;
  const pet = player.equipment && player.equipment.pet;
  const sk = pet ? petSkillOf(pet.id) : null;
  if (!sk) return;                       // у неэпического питомца навыка нет

  const b = getPetBtnPos();
  const cx = b.x, cy = b.y, r = b.r;
  // Остаток отката. 0 — «фаза неизвестна» (сервер ещё не сказал), и тогда
  // кружок показывается готовым: врать числом хуже, чем не показывать его.
  const left = petSkillNextAt > 0 ? Math.max(0, (petSkillNextAt - Date.now()) / 1000) : 0;
  const active = typeof petSkillTimer !== 'undefined' && petSkillTimer > 0;
  const ready = left <= 0;

  // Фон
  ctx.fillStyle = active ? 'rgba(38,58,44,0.92)' : ready ? 'rgba(52,38,53,0.92)' : 'rgba(30,22,31,0.92)';
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();

  // ── иконка видна ВСЕГДА ──────────────────────────────────────────────────
  // У навыков игрока на откате иконка гасится до 0.45 и накрывается чёрным —
  // там это работает, потому что откат кончается и кнопка снова светится.
  // Здесь бы не сработало никогда: питомец применяет навык в ту же секунду,
  // в которую откат кончился, и «готового» состояния у кружка практически
  // нет. Погашенная иконка означала бы просто иконку, которую не видно.
  //
  // Поэтому откат показывается ЗАТЕНЁННЫМ СЕКТОРОМ поверх целой иконки —
  // сектор тает по часовой стрелке, как в любой другой игре, и по нему
  // видно, сколько ещё ждать, не читая число.
  const period = (typeof PET_SKILL_PERIOD_MS !== 'undefined' ? PET_SKILL_PERIOD_MS : 30000) / 1000;
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, r - 1.5, 0, Math.PI * 2); ctx.clip();
  const img = _getPotImg(sk.img);
  if (img && img.complete && img.naturalWidth > 0) ctx.drawImage(img, cx - r, cy - r, r * 2, r * 2);
  // Пока навык ДЕЙСТВУЕТ — сектор не рисуется вовсе. Откат в эти секунды уже
  // идёт (он начинается с применения), и затенять кружок ровно тогда, когда
  // навык работает, значит показывать «нельзя» в момент «работает». Отсчёт
  // до следующего применения вернётся сразу, как только баф кончится.
  if (!ready && !active && period > 0) {
    const frac = Math.min(1, left / period);     // сколько ОСТАЛОСЬ
    ctx.fillStyle = 'rgba(10,7,10,0.62)';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r, -Math.PI / 2 + Math.PI * 2 * (1 - frac), Math.PI * 1.5);
    ctx.closePath(); ctx.fill();
  }
  ctx.restore();
  ctx.globalAlpha = 1;

  // Рамка. Пока навык действует — его собственным цветом: единственное
  // состояние, которое стоит выделить, потому что оно длится десять секунд.
  ctx.lineWidth = active ? 2.5 : 1.5;
  ctx.strokeStyle = active ? (sk.color || '#8fd17a')
    : ready ? 'rgba(203,161,89,0.7)' : 'rgba(66,45,68,0.7)';
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();

  // Число. Пока навык действует — это ЕГО остаток, а не отката: в эти
  // секунды игроку важно, сколько ещё держится прибавка. Потом — отсчёт до
  // следующего применения, тем же шрифтом и по тому же правилу, что у
  // навыков игрока (десятая доля на последней секунде).
  const num = active ? petSkillTimer : left;
  if (active || !ready) {
    ctx.font = `bold ${hudF(12)}px ${_F_SKILL}`; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    const txt = num >= 10 ? String(Math.ceil(num)) : num.toFixed(1);
    // Обводка обязательна: число ложится прямо на картинку навыка, а она
    // яркая — без неё цифры читаются только на тёмной её половине.
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(6,4,6,0.9)';
    ctx.strokeText(txt, cx, cy);
    ctx.fillStyle = active ? (sk.color || '#8fd17a') : '#f2eee5';
    ctx.fillText(txt, cx, cy);
  }
}

// ─────────────────────────────────────────────────────────
//  CACHED BUTTON GRADIENTS  (rebuilt only on resize / first call)
// ─────────────────────────────────────────────────────────
function _buildUiBtnGrads() {
  const pb  = getPotionBtnPos();
  const tb  = getTargetBtnPos();
  const ab  = getAttackBtnPos();
  const aab = getAutoBtnPos();
  const pvp = getPvpBtnPos();
  const prof = getComboBtnPos();
  const pty = getPartyBtnPos();

  const pg0 = ctx.createRadialGradient(pb.x-5, pb.y-5, 2, pb.x, pb.y, pb.r);
  pg0.addColorStop(0,'rgba(32,22,33,0.98)'); pg0.addColorStop(1,'rgba(19,13,19,0.99)');
  const pg1 = ctx.createRadialGradient(pb.x-5, pb.y-5, 2, pb.x, pb.y, pb.r);
  pg1.addColorStop(0,'rgba(44,63,27,0.98)'); pg1.addColorStop(1,'rgba(18,27,11,0.99)');

  const tg0 = ctx.createRadialGradient(tb.x-4, tb.y-4, 2, tb.x, tb.y, tb.r);
  tg0.addColorStop(0,'rgba(32,22,33,0.98)'); tg0.addColorStop(1,'rgba(19,13,19,0.99)');
  const tg1 = ctx.createRadialGradient(tb.x-4, tb.y-4, 2, tb.x, tb.y, tb.r);
  tg1.addColorStop(0,'rgba(52,13,18,0.98)'); tg1.addColorStop(1,'rgba(24,6,8,0.99)');

  const pvg0 = ctx.createLinearGradient(pvp.x, pvp.y, pvp.x, pvp.y+pvp.h);
  pvg0.addColorStop(0,'rgba(32,22,33,0.97)'); pvg0.addColorStop(1,'rgba(19,13,19,0.99)');
  const pvg1 = ctx.createLinearGradient(pvp.x, pvp.y, pvp.x, pvp.y+pvp.h);
  pvg1.addColorStop(0,'rgba(66,14,20,0.98)'); pvg1.addColorStop(1,'rgba(33,7,10,0.99)');

  const pfg0 = ctx.createLinearGradient(prof.x, prof.y, prof.x, prof.y+prof.h);
  pfg0.addColorStop(0,'rgba(32,22,33,0.97)'); pfg0.addColorStop(1,'rgba(19,13,19,0.99)');
  const pfg1 = ctx.createLinearGradient(prof.x, prof.y, prof.x, prof.y+prof.h);
  pfg1.addColorStop(0,'rgba(44,30,66,0.97)'); pfg1.addColorStop(1,'rgba(21,13,32,0.99)');


  const ptg0 = ctx.createLinearGradient(pty.x, pty.y, pty.x, pty.y+pty.h);
  ptg0.addColorStop(0,'rgba(24,36,14,0.97)'); ptg0.addColorStop(1,'rgba(12,18,7,0.99)');
  const ptg1 = ctx.createLinearGradient(pty.x, pty.y, pty.x, pty.y+pty.h);
  ptg1.addColorStop(0,'rgba(47,13,17,0.97)'); ptg1.addColorStop(1,'rgba(24,6,8,0.99)');

  const ag0 = ctx.createRadialGradient(ab.x-6, ab.y-6, 3, ab.x, ab.y, ab.r);
  ag0.addColorStop(0,'rgba(28,19,29,0.90)'); ag0.addColorStop(1,'rgba(15,11,16,0.92)');
  const ag1 = ctx.createRadialGradient(ab.x-6, ab.y-6, 3, ab.x, ab.y, ab.r);
  ag1.addColorStop(0,'rgba(56,14,19,0.98)'); ag1.addColorStop(1,'rgba(26,7,9,0.99)');
  const ag2 = ctx.createRadialGradient(ab.x-6, ab.y-6, 3, ab.x, ab.y, ab.r);
  ag2.addColorStop(0,'rgba(39,27,40,0.98)'); ag2.addColorStop(1,'rgba(20,14,21,0.99)');

  const aag0 = ctx.createLinearGradient(aab.x, aab.y, aab.x, aab.y+aab.h);
  aag0.addColorStop(0,'rgba(33,7,10,0.95)'); aag0.addColorStop(1,'rgba(17,4,6,0.97)');
  const aag1 = ctx.createLinearGradient(aab.x, aab.y, aab.x, aab.y+aab.h);
  aag1.addColorStop(0,'rgba(22,32,13,0.95)'); aag1.addColorStop(1,'rgba(11,16,7,0.97)');

  // Action-fan backdrop (drawActionFan below) — concentric with the attack hub
  const fc = fanCenter();
  const fanBg = ctx.createRadialGradient(fc.x, fc.y, FAN_R_ATK, fc.x, fc.y, FAN_TRAY_OUT);
  fanBg.addColorStop(0,'rgba(28,19,29,0.88)'); fanBg.addColorStop(1,'rgba(12,8,13,0.66)');
  const fanCollar = ctx.createRadialGradient(fc.x, fc.y, FAN_COLLAR_IN, fc.x, fc.y, FAN_COLLAR_OUT);
  fanCollar.addColorStop(0,'rgba(47,32,48,0.88)'); fanCollar.addColorStop(1,'rgba(20,14,21,0.88)');

  // Cache positions too — avoids creating new objects every _renderUI() call
  _uiBtnGrads = { pg0, pg1, tg0, tg1, pvg0, pvg1, pfg0, pfg1, ptg0, ptg1, ag0, ag1, ag2, aag0, aag1,
                  fanBg, fanCollar, fanC: fc,
                  potBtn: pb, tgtBtn: tb, atkBtn: ab, autoBtn: aab, pvpBtn: pvp, comboBtn: prof,
                  ptyBtn: pty };
}

// ─────────────────────────────────────────────────────────
//  POTION BUTTON
// ─────────────────────────────────────────────────────────
const _potImgCache = {};
function _getPotImg(src) {
  if (!src) return null;
  if (!_potImgCache[src]) {
    const img = new Image();
    img.src = src;
    _potImgCache[src] = img;
  }
  return _potImgCache[src];
}

function drawPotionButton() {
  if (!player) return;
  if (!_uiBtnGrads) _buildUiBtnGrads();
  const pb = _uiBtnGrads.potBtn;
  const bag = player.potionBag || {};
  const hudPt = player.hudPotion || 'pt1';
  const count = bag[hudPt] || 0;
  const ready = count > 0 && player.hp < player.maxHp;
  const cd = player.potCd || 0;
  const F = 'system-ui, -apple-system, Arial';

  ctx.save();

  // Зелье — малая кнопка «Пепельного края» с тонкой каймой.
  _aeBtn(pb.x, pb.y, pb.r, ready && cd <= 0 ? '#8a6a2f' : '#43363f', 1.5, null);

  // Draw PNG image or fallback SVG icon
  const hudDef = ITEM_DEF.find(d => d.id === hudPt);
  ctx.globalAlpha = ready && cd <= 0 ? 1 : 0.45;
  if (hudDef && hudDef.img) {
    const img = _getPotImg(hudDef.img);
    if (img && img.complete && img.naturalWidth > 0) {
      const is = Math.round(pb.r * 0.85);
      ctx.drawImage(img, pb.x - is / 2, pb.y - is / 2 - 5, is, is);
    } else {
      drawIconCtx(ctx, 'potion', pb.x, pb.y - 5, Math.round(pb.r * 0.69), '#a4823e');
    }
  } else {
    drawIconCtx(ctx, 'potion', pb.x, pb.y - 5, Math.round(pb.r * 0.69), ready && cd <= 0 ? '#90d653' : '#a4823e');
  }

  ctx.globalAlpha = 1;
  ctx.font = `bold ${hudF(10)}px ${F}`; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = ready && cd <= 0 ? '#90d653' : 'rgba(169,134,63,0.7)';
  ctx.fillText('×' + count, pb.x, pb.y + pb.r - 3);

  // Show cooldown if active
  if (cd > 0) {
    ctx.font = `bold ${hudF(9)}px ${F}`; ctx.fillStyle = '#f17e8b';
    ctx.fillText(cd.toFixed(1) + t('secAbbrev'), pb.x, pb.y + pb.r + 10);
  } else {
    ctx.font = `${hudF(7)}px ${F}`; ctx.fillStyle = 'rgba(169,146,101,0.55)';
    ctx.fillText('[F]', pb.x, pb.y + pb.r + 10);
  }

  ctx.restore();
}

// ─────────────────────────────────────────────────────────
//  CP POTION BUTTON
// ─────────────────────────────────────────────────────────
// Банка ЦП — рядом с зельем здоровья, того же вида, с оранжевой каймой в
// цвет полосы ЦП. Тап — выпить, удержание — настройки авто (openHpPicker).
let _cpPotImg = null;
function drawCpPotionButton() {
  if (!player || !(player.maxCp > 0)) return;
  const pb = getCpPotionBtnPos();
  const count = (player.potionBag || {})[CP_POTION.id] || 0;
  const cd = player.cpPotCd || 0;
  const ready = count > 0 && (player.cp || 0) < player.maxCp && cd <= 0;
  const F = 'system-ui, -apple-system, Arial';
  ctx.save();
  _aeBtn(pb.x, pb.y, pb.r, ready ? '#f59a3c' : '#43363f', 1.5, null);
  if (!_cpPotImg) { _cpPotImg = new Image(); _cpPotImg.src = CP_POTION.img; }
  ctx.globalAlpha = ready ? 1 : 0.45;
  if (_cpPotImg.complete && _cpPotImg.naturalWidth > 0) {
    const is = Math.round(pb.r * 0.85);
    ctx.drawImage(_cpPotImg, pb.x - is / 2, pb.y - is / 2 - 5, is, is);
  } else {
    drawIconCtx(ctx, 'potion', pb.x, pb.y - 5, Math.round(pb.r * 0.69), '#f59a3c');
  }
  ctx.globalAlpha = 1;
  if (cd > 0) _aeCdSweep(pb.x, pb.y, pb.r - 1.5, cd / 4);
  ctx.textAlign = 'center';
  ctx.font = `bold ${hudF(10)}px ${F}`; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#f1e8d3';
  ctx.fillText('×' + (count >= 10000 ? Math.floor(count / 1000) + 'k' : count), pb.x, pb.y + pb.r - 3);
  ctx.font = `${hudF(7)}px ${F}`; ctx.fillStyle = 'rgba(245,154,60,0.7)';
  ctx.fillText(autoCpPct() > 0 ? 'АВТО ' + Math.round(autoCpPct() * 100) + '%' : 'ЦП [G]', pb.x, pb.y + pb.r + 10);
  ctx.restore();
}

// ─────────────────────────────────────────────────────────
//  TARGET BUTTON
// ─────────────────────────────────────────────────────────
function drawTargetButton() {
  if (!player) return;
  if (!_uiBtnGrads) _buildUiBtnGrads();
  const tb = _uiBtnGrads.tgtBtn;
  const hasTarget = !!targetId;

  ctx.save();

  _aeBtn(tb.x, tb.y, tb.r, hasTarget ? '#e0553f' : '#43363f', 1.5, null);
  if (hasTarget) {
    ctx.strokeStyle = 'rgba(235,73,92,0.15)'; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(tb.x, tb.y, tb.r + 2, 0, Math.PI * 2); ctx.stroke();
  }

  drawIconCtx(ctx, 'crosshair', tb.x, tb.y, hud(20), hasTarget ? '#f17e8b' : '#a49783');

  ctx.restore();
}

// ─────────────────────────────────────────────────────────
//  BUFF / DEBUFF STRIP  (left of skill panel)
// ─────────────────────────────────────────────────────────
// Размер фишки и раскладка её мест — отдельно от рисования, потому что
// «ничего ни на что не налезает» иначе остаётся обещанием, которое каждый
// раз проверяют глазами по скриншоту. Так это считает dev/render-check.html
// ТЕМ ЖЕ кодом, которым рисуется, а не своей копией формулы.
const BUFF_CHIP_SZ = hud(22);
const BUFF_SEATS = 11;
const BUFF_R0 = FAN_R_SKILL + hud(46), BUFF_RING_STEP = hud(28);
const BUFF_A0 = -100, BUFF_A_END = -200;
const BUFF_RINGS = 8;

function buffSeats(count) {
  const HALF = BUFF_CHIP_SZ / 2;
  const A_STEP = (BUFF_A0 - BUFF_A_END) / (BUFF_SEATS - 1);
  const FLOOR = H - NAV_H - 4;
  const cpEl = typeof document !== 'undefined' ? document.getElementById('chat-preview') : null;
  const chatUp = !!(cpEl && cpEl.style.display && cpEl.style.display !== 'none');
  const CHAT_TOP = H - 118, CHAT_BOT = H - 72;
  const CHAT_RIGHT = chatUp ? 58 + Math.min(170, W - 250) + 6 : -1e4;
  const jc = joyCenter();
  const pb = getPotionBtnPos(), tb = getTargetBtnPos();
  const seats = [];
  for (let ring = 0; ring < BUFF_RINGS && seats.length < count; ring++) {
    const r = BUFF_R0 + ring * BUFF_RING_STEP;
    for (let i = 0; i < BUFF_SEATS && seats.length < count; i++) {
      const p = fanPos(r, BUFF_A0 - i * A_STEP);
      if (p.y + HALF > FLOOR) continue;
      if (p.y + HALF > CHAT_TOP && p.y - HALF < CHAT_BOT && p.x - HALF < CHAT_RIGHT) continue;
      if (Math.hypot(p.x - jc.x, p.y - jc.y) < JOY_R + HALF + 6) continue;
      if (Math.hypot(p.x - pb.x, p.y - pb.y) < pb.r + HALF + 4) continue;
      if (Math.hypot(p.x - tb.x, p.y - tb.y) < tb.r + HALF + 4) continue;
      seats.push(p);
    }
  }
  return seats;
}

function drawBuffStrip() {
  if (!player) return;
  const p = player;

  // Collect active buffs / debuffs
  const chips = [];

  // Potion buffs
  const pbuffs = p.buffs || {};
  for (const [btype, rem] of Object.entries(pbuffs)) {
    if (rem <= 0) continue;
    const bdef = ITEM_DEF.find(d => d.buffType === btype && d.slot === 'buff_potion');
    if (!bdef) continue;
    const secs = Math.ceil(rem);
    chips.push({ kind:'pot', img: bdef.img, label: secs < 60 ? secs + t('secAbbrev') : Math.ceil(rem/60) + t('minAbbrev'), color:'#e5a546' });
  }

  // «Награда новичка» — NEWBIE_BUFF (shared/definitions.js). Not a potion, so
  // the loop above skips it (no buff_potion item carries buffType 'newbie'):
  // it is written straight into buffs by claimStarterBonus, and gets its own
  // chip here for the same reason the season ticket below does.
  const _newbieLeft = pbuffs[NEWBIE_BUFF.type] || 0;
  if (_newbieLeft > 0) {
    chips.push({ kind:'icon', icon:'star', label: _fmtChipEta(_newbieLeft * 1000), color:'#f0b44a' });
  }

  // Season ticket — shown alongside potion buffs (same chip style) whenever
  // this account owns it and the season is still running.
  // Билет 4 сезона: пока у сезона нет даты конца (SEASON_TICKET_END_AT = 0),
  // вместо таймера — «S4».
  if (typeof _seasonTicketOn === 'function' && _seasonTicketOn()) {
    const _stLeft = SEASON_TICKET_END_AT ? Math.max(0, SEASON_TICKET_END_AT - Date.now()) : 0;
    chips.push({ kind:'pot', img:'/images/season_ticket.png?v=2',
      label: _stLeft > 0 ? _fmtChipEta(_stLeft) : 'S' + SEASON_TICKET_SEASON, color:'#ffcf56' });
  }

  // Skill buffs
  const skillBuffs = [
    { t: typeof barrierTimer     !== 'undefined' ? barrierTimer     : 0, icon:'barrier',   color:'#eec47c' },
    { t: typeof battleCryTimer   !== 'undefined' ? battleCryTimer   : 0, icon:'battleCry', color:'#e8a034' },
    { t: typeof atkSpeedTimer    !== 'undefined' ? atkSpeedTimer    : 0, icon:'lightning', color:'#bf9a6a' },
    { t: typeof faithShieldTimer !== 'undefined' ? faithShieldTimer : 0, icon:'shield',    color:'#ebad4e' },
    { t: typeof invisTimer       !== 'undefined' ? invisTimer       : 0, icon:'teleport',  color:'#f2d197' },
    { t: typeof dodgeTimer       !== 'undefined' ? dodgeTimer       : 0, icon:'dash',      color:'#98e456' },
    { t: typeof guardTimer       !== 'undefined' ? guardTimer       : 0, icon:'shield',    color:'#bbab8a' },
    { t: typeof vampirismTimer   !== 'undefined' ? vampirismTimer   : 0, icon:'drop',      color:'#c23b5e' },
  ];
  for (const b of skillBuffs) {
    if (b.t > 0) chips.push({ kind:'icon', icon: b.icon, label: Math.ceil(b.t) + t('secAbbrev'), color: b.color });
  }

  // Навык питомца. Своя картинка, а не вектор из drawIconCtx: иконку рисовал
  // художник под конкретного питомца, и подменять её общим значком значило бы
  // показывать не тот навык. kind:'img' — квадратная отрисовка (у 'pot'
  // пропорции склянки, 16x13, и квадратная иконка в них плющится).
  if (typeof petSkillTimer !== 'undefined' && petSkillTimer > 0 && typeof petSkillOf === 'function') {
    const _psk = petSkillOf(typeof petSkillId !== 'undefined' ? petSkillId : null);
    if (_psk) chips.push({ kind:'img', img: _psk.img, label: Math.ceil(petSkillTimer) + t('secAbbrev'), color: _psk.color });
  }

  // Debuffs
  if ((p.slowTimer   || 0) > 0) chips.push({ kind:'icon', icon:'wind',      label: Math.ceil(p.slowTimer)   + t('secAbbrev'), color:'#efc680', debuff:true });
  if ((p.stunTimer   || 0) > 0) chips.push({ kind:'icon', icon:'holyLight', label: Math.ceil(p.stunTimer)   + t('secAbbrev'), color:'#ebad4e', debuff:true });
  if ((p.freezeTimer || 0) > 0) chips.push({ kind:'icon', icon:'iceNova',   label: Math.ceil(p.freezeTimer) + t('secAbbrev'), color:'#ccaf88', debuff:true });
  // Death XP penalty — remaining seconds, same as any other player.buffs entry
  const _penaltyLeft = (p.buffs || {}).deathPenalty || 0;
  if (_penaltyLeft > 0) {
    const _pm = Math.ceil(_penaltyLeft / 60);
    chips.push({ kind:'icon', icon:'star', label: '−XP ' + _pm + t('minAbbrev'), color:'#c34d5b', debuff:true });
  }

  if (!chips.length) return;

  // Chips ride an arc of their own just outside the skill buttons (fanPos,
  // js/input.js), running the fan's whole outer edge: from below the potion
  // at the top round to just above the nav bar at the bottom left. That sweep
  // is divided into BUFF_SEATS evenly spaced seats; once they are full the
  // next chip opens a ring further out, at the same angles.
  // The arc deliberately starts below the potion rather than beside it: a
  // seat squeezed between potion and target left one chip stranded up in the
  // corner with a gap under it, since the seat below it was always dropped
  // by the button guards further down.
  const SZ = BUFF_CHIP_SZ, HALF = SZ / 2;
  // Seats a chip can't actually be seen in are skipped, and the chip rides the
  // next ring out instead:
  //  · below the nav bar;
  //  · under the chat preview bubble while it is up — #chat-preview
  //    (index.html) is a DOM element layered over this canvas, so it paints
  //    over anything drawn there regardless of draw order. Its geometry is the
  //    CSS one (left:58px, bottom:72px, up to ~46px tall, max-width capped
  //    against the viewport), mirrored here;
  //  · inside the joystick, which a long list would otherwise swing into;
  //  · under the potion / target buttons, which sit on their own wider arc
  //    right where the top of this one starts.
  const seats = buffSeats(chips.length);
  const F2 = 'system-ui, -apple-system, Arial';

  ctx.save();

  for (let i = 0; i < seats.length; i++) {
    const cx = seats[i].x - HALF, cy = seats[i].y - HALF;
    const chip = chips[i];

    // Background cell
    ctx.fillStyle = chip.debuff ? 'rgba(37,8,11,0.90)' : 'rgba(20,14,21,0.90)';
    roundRect(ctx, cx, cy, SZ, SZ, 5); ctx.fill();
    ctx.globalAlpha = 0.75;
    ctx.strokeStyle = chip.color; ctx.lineWidth = 1;
    roundRect(ctx, cx, cy, SZ, SZ, 5); ctx.stroke();
    ctx.globalAlpha = 1;

    // Icon (upper portion of cell)
    const iconCX = cx + SZ / 2, iconCY = cy + SZ / 2 - 3;
    if ((chip.kind === 'pot' || chip.kind === 'img') && chip.img) {
      const img = _getPotImg(chip.img);
      if (img && img.complete && img.naturalWidth > 0) {
        // Склянка рисуется своими пропорциями, квадратная иконка — своими.
        if (chip.kind === 'img') ctx.drawImage(img, cx + 3, cy + 1, SZ - 6, SZ - 6);
        else ctx.drawImage(img, cx + 3, cy + 2, 16, 13);
      }
    } else {
      drawIconCtx(ctx, chip.icon, iconCX, iconCY, hud(11), chip.color);
    }

    // Time label at bottom of cell
    ctx.font = `bold ${hudF(6)}px ${F2}`; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = chip.color;
    ctx.fillText(chip.label, cx + SZ / 2, cy + SZ - 2);
  }

  ctx.restore();
}

// ─────────────────────────────────────────────────────────
//  PK / МИР BUTTON
// ─────────────────────────────────────────────────────────
function drawPvpButton() {
  if (!player) return;
  if (!_uiBtnGrads) _buildUiBtnGrads();
  const pb = _uiBtnGrads.pvpBtn;
  const F = 'system-ui, -apple-system, Arial';

  ctx.save();

  ctx.fillStyle = pvpMode ? _uiBtnGrads.pvg1 : _uiBtnGrads.pvg0;
  roundRect(ctx, pb.x, pb.y, pb.w, pb.h, 9); ctx.fill();

  ctx.strokeStyle = pvpMode ? 'rgba(226,70,88,0.85)' : 'rgba(93,154,198,0.55)';
  ctx.lineWidth = 1.5;
  roundRect(ctx, pb.x, pb.y, pb.w, pb.h, 9); ctx.stroke();

  if (pvpMode) {
    ctx.strokeStyle = 'rgba(226,70,88,0.12)'; ctx.lineWidth = 4;
    roundRect(ctx, pb.x - 2, pb.y - 2, pb.w + 4, pb.h + 4, 11); ctx.stroke();
  }

  const pvpLabel = pvpMode ? t('pvpOnLabel') : t('pvpOffLabel');
  const pvpColor = pvpMode ? '#ef6d7c' : 'rgba(224,188,127,0.9)';
  drawIconCtx(ctx, pvpMode ? 'pvpOn' : 'pvpOff', pb.x + pb.w / 2 - hud(14), pb.y + pb.h / 2, hud(12), pvpColor);
  ctx.font = `bold ${hudF(11)}px ${F}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillStyle = pvpColor;
  ctx.fillText(pvpLabel, pb.x + pb.w / 2 - hud(5), pb.y + pb.h / 2);
  // Карма — над кнопкой: пока она есть, ПК не выключить.
  if (typeof playerKarma !== 'undefined' && playerKarma > 0) {
    ctx.font = `bold ${hudF(10)}px ${F}`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.75)';
    const kt = `☠ Карма ${playerKarma}`;
    ctx.strokeText(kt, pb.x + pb.w / 2, pb.y - hud(3));
    ctx.fillStyle = '#ff6a7a';
    ctx.fillText(kt, pb.x + pb.w / 2, pb.y - hud(3));
  } else if (pvpMode && typeof pvpOffAt !== 'undefined' && Date.now() < pvpOffAt) {
    // Сколько ещё ПК не выключить.
    const sec = Math.ceil((pvpOffAt - Date.now()) / 1000);
    const ct = `⏳ ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    ctx.font = `bold ${hudF(10)}px ${F}`; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.75)';
    ctx.strokeText(ct, pb.x + pb.w / 2, pb.y - hud(3));
    ctx.fillStyle = '#f2b37a';
    ctx.fillText(ct, pb.x + pb.w / 2, pb.y - hud(3));
  }

  ctx.restore();
}

// ─────────────────────────────────────────────────────────
//  КОМБО BUTTON — под «Дружбой» (getComboBtnPos, js/input.js), открывает
//  окно «Дружбы» сразу на вкладке «Комбо дня». Стоит на месте прежней
//  «Класс»; «Проф» и «Класс» переехали во вкладку «Навыки».
// ─────────────────────────────────────────────────────────
function drawComboButton() {
  if (!player || !player.type) return;
  _drawEventHudBtn(getComboBtnPos(), 'pet', t('comboBtnLbl'), Math.PI);
}

// ─────────────────────────────────────────────────────────
//  БОСС BUTTON — красная, под «Комбо», только на Троне LIBERTY🗽
//  (getBossBtnPos, js/input.js). Окно: 4 босса Трона, их дроп и респаун.
//  Статус — из bossStatus[arm] (gameStart + событие 'bossStatus' при смерти,
//  js/network.js); arm у каждого босса свой (server/game/dungeon.js
//  generateThrone).
// ─────────────────────────────────────────────────────────
function drawThroneBossButton() {
  if (!player || !player.type) return;
  if (typeof _bossBtnVisible !== 'function' || !_bossBtnVisible()) return;
  const r = getBossBtnPos();
  if (!r.h) return;
  const F = 'system-ui, -apple-system, Arial';
  const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 380);
  ctx.save();
  const grad = ctx.createLinearGradient(r.x, r.y, r.x, r.y + r.h);
  grad.addColorStop(0, '#b3121f');
  grad.addColorStop(1, '#5a050c');
  ctx.fillStyle = grad;
  roundRect(ctx, r.x, r.y, r.w, r.h, 9); ctx.fill();
  ctx.strokeStyle = `rgba(255,120,120,${(0.55 + 0.4 * pulse).toFixed(3)})`;
  ctx.lineWidth = 1.5;
  roundRect(ctx, r.x, r.y, r.w, r.h, 9); ctx.stroke();
  const anyAlive = _throneBossList().some(b => _throneBossState(b).alive);
  const lbl = (anyAlive ? '💀 ' : '⏳ ') + t('throneBossBtnLbl');
  ctx.font = `bold ${hudF(11)}px ${F}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffe2e2';
  ctx.fillText(lbl, r.x + r.w / 2, r.y + r.h / 2, r.w - hud(6));
  ctx.restore();
}

function _throneBossList() {
  return [
    { id: 'throne_epic',  arm: 'throne',    name: 'Император LIBERTY', lvl: 60, color: '#ffd76a', drop: 'throneBossDropEpic',  info: 'throneBossInfoEpic', weekly: true },
    { id: 'throne_demon', arm: 'right',     name: 'Босс демонов',      lvl: 78, color: '#ff8a6a', drop: 'throneBossDropDemon', info: 'throneBossInfoDemon' },
    { id: 'world_boss',   arm: 'openWorld', name: 'Владыка Мира',      lvl: 60, color: '#c060ff', drop: 'throneBossDropLord',  info: 'throneBossInfoLord' },
    { id: 'abyss_boss',   arm: 'abyss',     name: 'Владыка Бездны',    lvl: 60, color: '#ff4a5e', drop: 'throneBossDropAbyss', info: 'throneBossInfoAbyss' },
  ];
}

// Сервер шлёт 'bossStatus' только при смерти: когда respawnAt прошёл,
// босс уже снова стоит на карте.
function _throneBossState(b) {
  const st = (typeof bossStatus !== 'undefined' && bossStatus) ? bossStatus[b.arm] : null;
  const now = Date.now();
  if (!st || st.alive || !st.respawnAt || st.respawnAt <= now) return { alive: true };
  return { alive: false, left: st.respawnAt - now };
}

function _throneBossFmtLeft(ms) {
  const m = Math.max(1, Math.ceil(ms / 60000));
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  if (d > 0) return t('throneBossLeftD').replace('{d}', d).replace('{h}', h).replace('{m}', mm);
  return t('dungeonBossRespawnFmt').replace('{h}', h).replace('{m}', mm);
}

function _throneBossRender() {
  const body = document.getElementById('throne-boss-body');
  if (!body) return;
  const live = (typeof serverEnemies !== 'undefined' && serverEnemies) ? serverEnemies : [];
  body.innerHTML = _throneBossList().map(b => {
    const se = live.find ? live.find(e => e && e.id === b.id) : null;
    const name = (se && se.name) || b.name;
    const lvl = (se && (se.rlvl || se.level)) || b.lvl;
    const st = _throneBossState(b);
    const status = st.alive
      ? `<span style="color:#7cf08a;font-weight:700">● ${t('throneBossAlive')}</span>`
      : `<span style="color:#ffb46a;font-weight:700">⏳ ${_throneBossFmtLeft(st.left)}</span>`;
    const resp = b.weekly ? t('throneBossWeekly') : t('throneBossResp12');
    return `<div style="border:1px solid ${b.color}55;background:linear-gradient(180deg,${b.color}18,rgba(0,0,0,.25));border-radius:12px;padding:10px 11px;margin-bottom:9px">
      <div style="display:flex;align-items:baseline;gap:6px">
        <div style="font-weight:800;font-size:14.5px;color:${b.color}">💀 ${name}</div>
        <div style="font-size:12px;color:#d9c2c2">[${lvl}]</div>
        ${b.weekly ? `<div style="margin-left:auto;font-size:10.5px;font-weight:800;color:#1a0f00;background:#ffd76a;border-radius:6px;padding:1px 6px">${t('throneBossEpicTag')}</div>` : ''}
      </div>
      <div style="font-size:12px;color:#cdb8b8;margin-top:3px">${t(b.info)}</div>
      <div style="font-size:12px;color:#f3e3c8;margin-top:6px"><b>${t('throneBossDropHdr')}:</b> ${t(b.drop)}</div>
      <div style="display:flex;justify-content:space-between;gap:8px;margin-top:7px;font-size:12px">
        ${status}<span style="color:#a58f8f">${resp}</span>
      </div>
    </div>`;
  }).join('') + `<div style="font-size:11.5px;color:#ff9a9a;text-align:center;margin-top:2px">⚔ ${t('throneBossPvpNote')}</div>`;
}

let _throneBossIv = null;
function openThroneBossPanel() {
  closeThroneBossPanel();
  const ov = document.createElement('div');
  ov.id = 'throne-boss-ov';
  ov.onclick = () => closeThroneBossPanel();
  ov.style.cssText = 'position:fixed;inset:0;z-index:240;background:rgba(0,0,0,.75);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px;';
  ov.innerHTML = `<div onclick="event.stopPropagation()" style="width:100%;max-width:380px;max-height:86vh;display:flex;flex-direction:column;background:#1a0a0c;border-radius:16px;border:1px solid rgba(255,90,90,.35);padding:14px 14px 12px;">
    <div style="display:flex;align-items:center;margin-bottom:10px;flex-shrink:0">
      <div style="font-weight:800;font-size:16px;color:#ff6a6a">💀 ${t('throneBossTitle')}</div>
      <button onclick="closeThroneBossPanel()" style="margin-left:auto;background:none;border:none;color:#c99;font-size:20px;cursor:pointer;padding:0 6px">×</button>
    </div>
    <div id="throne-boss-body" class="ov-scroll" style="flex:1;min-height:0;overflow:auto;margin:0 -4px;padding:0 4px"></div>
  </div>`;
  document.getElementById('app').appendChild(ov);
  _throneBossRender();
  _throneBossIv = setInterval(() => {
    if (!document.getElementById('throne-boss-ov')) { clearInterval(_throneBossIv); _throneBossIv = null; return; }
    _throneBossRender();
  }, 10000);
}

function closeThroneBossPanel() {
  const ov = document.getElementById('throne-boss-ov');
  if (ov) ov.remove();
  if (_throneBossIv) { clearInterval(_throneBossIv); _throneBossIv = null; }
}

// ─────────────────────────────────────────────────────────
//  ОФФЛАЙН BUTTON — на плашке слева от «Турнира», синяя, видна всем. Окно открывается только
//  с сезонным билетом (_checkOfflineFarmBtnTouch, js/input.js); сервер
//  проверяет билет сам (server/offline-farm.js).
// ─────────────────────────────────────────────────────────
function drawOfflineFarmButton() {
  if (!player || !player.type) return;
  const ob = getOfflineFarmBtnPos();
  const F = 'system-ui, -apple-system, Arial';

  ctx.save();
  const grad = ctx.createLinearGradient(ob.x, ob.y, ob.x, ob.y + ob.h);
  grad.addColorStop(0, '#2f6aa8');
  grad.addColorStop(1, '#543956');
  ctx.fillStyle = grad;
  roundRect(ctx, ob.x, ob.y, ob.w, ob.h, 7); ctx.fill();
  ctx.strokeStyle = 'rgba(127,180,232,0.75)';
  ctx.lineWidth = 1.5;
  roundRect(ctx, ob.x, ob.y, ob.w, ob.h, 7); ctx.stroke();

  const lbl = t('offlineFarmBtn');
  ctx.font = `bold ${hudF(11)}px ${F}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#e6f0fa';
  ctx.fillText(lbl, ob.x + ob.w / 2, ob.y + ob.h / 2, ob.w - hud(8));
  ctx.restore();
}

// ─────────────────────────────────────────────────────────
//  ЭНЕРГОСБЕРЕЖЕНИЕ — кнопка 🌙 над стикерами (drawPowerSaveButton ниже).
//  Экран чёрный, мир не рисуется (render() в js/game.js выходит сразу), игра считается реже — автобой идёт дальше. На экране:
//  сколько прошло, сколько убито, опыт, золото, Liberty, GRAM и весь дроп.
// ─────────────────────────────────────────────────────────
let _psOn = false, _ps = null, _psTimer = null;
// Кнопка — DOM, как стикеры, и стоит прямо над #sticker-btn: показывается
// вместе с ним и идёт за ним, если стикеры передвинули в редакторе HUD.
// Вызывается из кадра HUD (js/game.js), меняет стиль только при отличии.
function drawPowerSaveButton() {
  const st = document.getElementById('sticker-btn');
  let b = document.getElementById('ps-btn');
  if (!st) return;
  if (!b) {
    b = document.createElement('button');
    b.id = 'ps-btn'; b.title = t('psTitle'); b.setAttribute('aria-label', t('psTitle'));
    b.textContent = '🌙';
    b.onclick = () => enterPowerSave();
    st.parentNode.insertBefore(b, st);
    // Стикеры прячут и показывают в нескольких местах (вкладки меню, смерть,
    // режимы), а кадр HUD при открытом меню не идёт — следим за самой кнопкой.
    if (typeof MutationObserver === 'function') {
      new MutationObserver(drawPowerSaveButton).observe(st, { attributes: true, attributeFilter: ['style', 'class'] });
    }
  }
  const show = st.style.display !== 'none' && !!player && activeTab === 0;
  const disp = show ? 'flex' : 'none';
  if (b.style.display !== disp) b.style.display = disp;
  if (typeof drawAdminInvisButton === 'function') drawAdminInvisButton();
  if (show) {
    const left = st.offsetLeft + 'px', top = (st.offsetTop - st.offsetHeight - 10) + 'px';
    if (b.style.left !== left) b.style.left = left;
    if (b.style.top !== top) b.style.top = top;
    if (typeof drawAdminInvisButton === 'function') drawAdminInvisButton();
  }
}
// 🚪 «Выйти» — под «Морозом» (getEventExitBtnPos, js/input.js), только на
// этаже события (EVENT_EXIT_FLOORS, shared/definitions.js). Сервер сам
// решает, можно ли ('eventLeave').
function _onEventFloor() {
  return typeof EVENT_EXIT_FLOORS !== 'undefined' && typeof dungeonLvl !== 'undefined'
    && !!dungeon && EVENT_EXIT_FLOORS.includes(dungeonLvl);
}
function drawEventExitButton() {
  if (!player || !player.type || !_onEventFloor()) return;
  const eb = getEventExitBtnPos();
  if (!(eb.h > 0)) return;
  const F = 'system-ui, -apple-system, Arial';
  const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 600);
  ctx.save();
  // Тёмно-красная плашка — той же формы, что «Мороз» и «APK» над ней.
  const grad = ctx.createLinearGradient(eb.x, eb.y, eb.x, eb.y + eb.h);
  grad.addColorStop(0, '#3a1216');
  grad.addColorStop(1, '#1c080a');
  ctx.fillStyle = grad;
  roundRect(ctx, eb.x, eb.y, eb.w, eb.h, 9); ctx.fill();
  ctx.strokeStyle = `rgba(255,140,140,${(0.45 + 0.25 * pulse).toFixed(3)})`;
  ctx.lineWidth = 1.5;
  roundRect(ctx, eb.x, eb.y, eb.w, eb.h, 9); ctx.stroke();
  ctx.font = `bold ${hudF(11)}px ${F}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffd0d0';
  ctx.fillText('🚪 ' + t('evtExitBtn'), eb.x + eb.w / 2, eb.y + eb.h / 2, eb.w - hud(6));
  ctx.restore();
}
async function _askEventExit() {
  if (!_onEventFloor()) return;
  // В 3х3 и турнире уход — поражение; в остальных пропадает прогресс забега.
  const pvp = dungeonLvl === 9 || dungeonLvl === 16;
  const ok = typeof gameConfirm === 'function'
    ? await gameConfirm(t(pvp ? 'evtExitAskPvp' : 'evtExitAsk'), { ok: t('evtExitBtn'), danger: true })
    : true;
  if (ok && _onEventFloor() && typeof netEventLeave === 'function') netEventLeave();
}
// 👻 Невидимка админа — над 🌙, только у админа (adminState, js/network.js).
function drawAdminInvisButton() {
  const ps = document.getElementById('ps-btn');
  let b = document.getElementById('admin-invis-btn');
  const isAdmin = typeof _adminState !== 'undefined' && _adminState.admin;
  if (!isAdmin) { if (b) b.style.display = 'none'; return; }
  if (!ps) return;
  if (!b) {
    b = document.createElement('button');
    b.id = 'admin-invis-btn';
    b.textContent = '👻';
    b.onclick = () => netAdminInvis(!_adminState.invis);
    ps.parentNode.insertBefore(b, ps);
  }
  const on = !!_adminState.invis;
  const lbl = on ? 'Невидимка: ВКЛ' : 'Невидимка: ВЫКЛ';
  if (b.title !== lbl) { b.title = lbl; b.setAttribute('aria-label', lbl); }
  b.classList.toggle('on', on);
  const show = ps.style.display !== 'none';
  const disp = show ? 'flex' : 'none';
  if (b.style.display !== disp) b.style.display = disp;
  if (!show) return;
  const left = ps.style.left || (ps.offsetLeft + 'px');
  const top = ((parseFloat(ps.style.top) || ps.offsetTop) - ps.offsetHeight - 10) + 'px';
  if (b.style.left !== left) b.style.left = left;
  if (b.style.top !== top) b.style.top = top;
}
function _psFmtTime(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60;
  return (h ? h + ':' : '') + String(m).padStart(h ? 2 : 1, '0') + ':' + String(x).padStart(2, '0');
}
// «1ч 26м» — экран меняется раз в минуту, а не каждую секунду.
function _psFmtMins(ms) {
  const m = Math.floor(Math.max(0, ms) / 60000), h = Math.floor(m / 60);
  return (h ? h + t('psH') + ' ' : '') + (m % 60) + t('psM');
}
function _psFmtNum(n) { return Math.round(n).toLocaleString('ru-RU'); }
function enterPowerSave() {
  if (_psOn || !player) return;
  _psOn = true;
  _ps = { start: Date.now(), kills: 0, xp: 0, gold: 0, nexum: 0, gram: 0, deaths: 0, wasDead: state === 'dead',
    lvl0: player.level || 1, drops: new Map(), msgs: [] };
  let ov = document.getElementById('ps-ov');
  if (!ov) { ov = document.createElement('div'); ov.id = 'ps-ov'; document.body.appendChild(ov); }
  ov.innerHTML = `<div class="ps-wrap" id="ps-wrap">
      <div id="ps-events" class="ps-events"></div>
      <div class="ps-title">🌙 ${t('psTitle')}</div>
      <div id="ps-time" class="ps-time">0${t('psM')}</div>
      <div id="ps-status" class="ps-status"></div>
      <div class="ps-extra">
        <div class="ps-orn"><i></i></div>
        <div id="ps-stats" class="ps-stats"></div>
        <div class="ps-orn ps-sub"><i></i><span>${t('psDrops')} <em id="ps-drop-n" class="ps-dn"></em></span><i></i></div>
        <div id="ps-drops" class="ps-drops"></div>
      </div>
      <div class="ps-exit" id="ps-exit"><i id="ps-exit-fill"></i><span>${t('psHoldExit')}</span></div>
    </div>`;
  _psBindHoldExit();
  // ── под капотом ──────────────────────────────────────────────────────────
  // Всё, что под чёрным окном, — спрятано и не анимируется (body.ps-on, css):
  // canvas мира и HUD не перерисовываются, CSS-анимации кнопок стоят. Игровой
  // цикл переходит с кадров на таймер (js/game.js loop), звук спит.
  document.body.classList.add('ps-on');
  try { if (typeof Sound !== 'undefined' && Sound.setSuspended) Sound.setSuspended(true); } catch (_) {}
  try { if (typeof Music !== 'undefined' && Music.setSuspended) Music.setSuspended(true); } catch (_) {}
  _psWakeLock(true);
  // Системный таймер Pixi (наведение мыши в EventSystem) крутит кадры сам по
  // себе, даже когда мир не рисуется, — на время режима его останавливаем.
  try { const st = PIXI.Ticker.system; _psPixiSys = !!(st && st.started); if (_psPixiSys) st.stop(); } catch (_) {}
  _psRender();
  // Статистика — раз в 20 секунд, время — в минутах: ничего не будит экран
  // каждую секунду.
  _psTimer = setInterval(_psRender, 20000);
  // Защита OLED от выгорания: раз в 90 секунд всё содержимое сдвигается
  // скачком на случайные 15–30 px, как Always-On Display.
  _psShiftTimer = setInterval(_psShift, 90000);
}
function exitPowerSave() {
  if (!_psOn) return;
  _psOn = false;
  if (_psTimer) { clearInterval(_psTimer); _psTimer = null; }
  if (_psShiftTimer) { clearInterval(_psShiftTimer); _psShiftTimer = null; }
  document.body.classList.remove('ps-on');
  try { if (typeof Sound !== 'undefined' && Sound.setSuspended) Sound.setSuspended(false); } catch (_) {}
  try { if (typeof Music !== 'undefined' && Music.setSuspended) Music.setSuspended(false); } catch (_) {}
  _psWakeLock(false);
  try { if (_psPixiSys) PIXI.Ticker.system.start(); } catch (_) {}
  _psPixiSys = false;
  // Мир снова рисуется с нуля — даём сторожу чёрного экрана (js/game.js)
  // обычную паузу, и убираем его плашку, если она успела появиться.
  if (typeof _visibleSince !== 'undefined') _visibleSince = performance.now();
  { const gd = document.getElementById('gfx-dead'); if (gd && gd.dataset.src === 'world') gd.remove(); }
  const ov = document.getElementById('ps-ov');
  if (ov) ov.remove();
  if (_ps && typeof showEventBossBanner === 'function') {
    showEventBossBanner(tVars('psSummary', { t: _psFmtTime(Date.now() - _ps.start), k: _psFmtNum(_ps.kills), xp: _psFmtNum(_ps.xp) }), '#aab4ff');
  }
}
let _psShiftTimer = null, _psPixiSys = false;
function _psShift() {
  const w = document.getElementById('ps-wrap');
  if (!w) return;
  const r = () => (15 + Math.random() * 15) * (Math.random() < 0.5 ? -1 : 1);
  w.style.transform = `translate(${Math.round(r())}px, ${Math.round(r())}px)`;
}
// Выход — удержанием 2 секунды: в кармане или в руке случайно не нажмётся.
function _psBindHoldExit() {
  const btn = document.getElementById('ps-exit');
  const fill = document.getElementById('ps-exit-fill');
  if (!btn || !fill) return;
  let timer = null;
  const cancel = () => {
    if (timer) { clearTimeout(timer); timer = null; }
    fill.classList.add('ps-reset'); fill.style.width = '0';
  };
  btn.addEventListener('pointerdown', e => {
    e.preventDefault();
    cancel();
    void fill.offsetWidth;
    fill.classList.remove('ps-reset'); fill.style.width = '100%';
    timer = setTimeout(() => { timer = null; exitPowerSave(); }, 2000);
  });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => btn.addEventListener(ev, cancel));
  btn.addEventListener('contextmenu', e => e.preventDefault());
}
// Screen Wake Lock: экран не гаснет и вкладку не усыпят, пока идёт автобой.
// Телеграм и Android-приложение держат экран и сами — тут на случай браузера.
let _psLock = null;
function _psWakeLock(on) {
  if (!on) {
    document.removeEventListener('visibilitychange', _psRelock);
    if (_psLock) { _psLock.release().catch(() => {}); _psLock = null; }
    return;
  }
  document.addEventListener('visibilitychange', _psRelock);
  _psRelock();
}
function _psRelock() {
  if (!_psOn || document.visibilityState !== 'visible' || !navigator.wakeLock) return;
  navigator.wakeLock.request('screen').then(l => { _psLock = l; }).catch(() => {});
}
// Дроп копится по id предмета: { def, qty, rarity, first }. def — строка
// каталога (картинка, имя), чтобы плитка рисовалась той же иконкой, что в сумке.
function _psAddDrop(id, qty, extra) {
  const key = String(id || (extra && extra.name) || '?');
  let d = _ps.drops.get(key);
  if (!d) {
    const cat = (typeof ITEM_DEF !== 'undefined' && ITEM_DEF.find(x => x.id === id))
      || (typeof BOX_DEF !== 'undefined' && BOX_DEF.find(x => x.id === id))
      || (typeof CRAFT_MATS !== 'undefined' && CRAFT_MATS.find(x => x.id === id)) || null;
    const def = Object.assign({}, cat || {}, extra || {}, { id });
    d = { def, qty: 0, rarity: def.rarity || 'common', first: Date.now() };
    _ps.drops.set(key, d);
  }
  d.qty += Math.max(1, Math.floor(Number(qty) || 1));
  d.last = Date.now();
  _ps.lastDrop = key;
}
// Каждая награда за убийство (_applyKillReward, js/network.js).
function psOnReward(d) {
  if (!_psOn || !_ps || !d) return;
  if (d.xp) _ps.kills++;
  _ps.xp += Number(d.xp) || 0;
  _ps.gold += Number(d.gold) || 0;
  _ps.nexum += Number(d.nexum) || 0;
  _ps.gram += Number(d.gram) || 0;
  (d.items || []).forEach(it => _psAddDrop(it.id, it.qty, it));
  if (d.boxUncommon) _psAddDrop('box_uncommon', d.boxUncommon);
  if (d.boxRare) _psAddDrop('box_rare', d.boxRare);
  if (d.normStone) _psAddDrop('norm_stone', d.normStone);
  if (d.blessStone) _psAddDrop('bless_stone', d.blessStone);
}
// ── События над заголовком ─────────────────────────────────────────────────
// Где сейчас снеговик (Мороз), какие события начнутся в ближайшие
// _PS_EVT_SOON_MS или уже идут, и последние объявления игры (плашка сверху,
// showEventBossBanner) — сама плашка под чёрным окном не видна.
const _PS_EVT_SOON_MS = 30 * 60 * 1000;
const _PS_EVT_LIVE_MAX_MS = 15 * 60 * 1000;
const _PS_MSG_TTL_MS = 10 * 60 * 1000;
function _psSchedEvents() {
  const list = [];
  const add = (title, days, hours, win) => {
    if (!Array.isArray(days) || !Array.isArray(hours)) return;
    list.push({ title, days, hours, win: Math.min(win || 0, _PS_EVT_LIVE_MAX_MS) });
  };
  try {
    add('snowRushTitle', SNOW_RUSH_DAYS_MSK, [SNOW_RUSH_HOUR_MSK], SNOW_RUSH_MS);
    add('worldBossTab', WORLD_BOSS_DAYS_MSK, WORLD_BOSS_HOURS_MSK, 10 * 60 * 1000);
    add('race10Tab', RACE10_DAYS_MSK, RACE10_HOURS_MSK, 5 * 60 * 1000);
    add('a3Tab', ARENA3_DAYS_MSK, ARENA3_HOURS_MSK, ARENA3_WINDOW_MS);
    add('guildWarTab', GUILD_WAR_DAYS_MSK, GUILD_WAR_HOURS_MSK, GUILD_WAR_WINDOW_MS);
    add('tournamentTab', TOURNAMENT_DAYS_MSK, TOURNAMENT_HOURS_MSK, TOURNAMENT_WINDOW_MS);
  } catch (_) { /* расписание не загружено — просто без него */ }
  return list;
}
function psOnBanner(text) {
  if (!_psOn || !_ps || !text) return;
  _ps.msgs.unshift({ text: String(text), at: Date.now() });
  if (_ps.msgs.length > 3) _ps.msgs.length = 3;
  _psRenderEvents();
}
function _psRenderEvents() {
  const box = document.getElementById('ps-events');
  if (!box || !_ps) return;
  const now = Date.now();
  const lines = [];
  // Снеговик Мороза — пока жив, с локацией.
  try {
    const st = typeof _frostStatus !== 'undefined' ? _frostStatus : null;
    if (st && st.aliveFloor && typeof _frostLocName === 'function') {
      lines.push({ cls: 'ps-ev-hot', text: tVars('psSnowmanAt', { loc: _frostLocName(st.aliveFloor) }) });
    }
  } catch (_) {}
  // Расписание: скоро начнётся или уже идёт.
  if (typeof nextEventStartAt === 'function') {
    _psSchedEvents().forEach(ev => {
      const name = t(ev.title);
      const cur = ev.win > 0 ? nextEventStartAt(ev.days, ev.hours, now - ev.win) : 0;
      const live = ev.title === 'snowRushTitle' && typeof _snowRush !== 'undefined' && _snowRush
        ? !!_snowRush.active : (cur && cur <= now);
      if (live) { lines.push({ cls: 'ps-ev-hot', text: tVars('psEvtLive', { name }) }); return; }
      const at = nextEventStartAt(ev.days, ev.hours, now);
      if (at && at - now <= _PS_EVT_SOON_MS) {
        lines.push({ cls: 'ps-ev-soon', text: tVars('psEvtSoon', { name, m: Math.max(1, Math.ceil((at - now) / 60000)) }) });
      }
    });
  }
  // Последние объявления — не дублируя уже показанную строку снеговика.
  _ps.msgs = _ps.msgs.filter(m => now - m.at < _PS_MSG_TTL_MS);
  _ps.msgs.forEach(m => {
    const ago = Math.floor((now - m.at) / 60000);
    lines.push({ cls: 'ps-ev-msg', text: m.text + (ago > 0 ? ` · ${ago}${t('psM')}` : '') });
  });
  const html = lines.map(l => `<div class="ps-ev ${l.cls}">${_escHtml(l.text)}</div>`).join('');
  if (box.innerHTML !== html) box.innerHTML = html;
}
function _psRender() {
  if (!_psOn || !_ps) return;
  _psRenderEvents();
  const dead = state === 'dead';
  if (dead && !_ps.wasDead) _ps.deaths++;
  _ps.wasDead = dead;
  const el = id => document.getElementById(id);
  const tEl = el('ps-time'), tTxt = _psFmtMins(Date.now() - _ps.start);
  if (tEl && tEl.textContent !== tTxt) tEl.textContent = tTxt;
  if (el('ps-status') && player) {
    const hp = player.maxHp > 0 ? Math.max(0, Math.min(1, player.hp / player.maxHp)) : 0;
    const lvlUp = (player.level || 1) - _ps.lvl0;
    el('ps-status').innerHTML = `<div class="ps-line">${t('lvlAbbrevPs')} ${player.level || 1}${lvlUp > 0 ? ` <b class="ps-up">+${lvlUp}</b>` : ''}
        <span class="ps-dot"></span>${dead ? `<b class="ps-warn">${t('psDead')}</b>` : (autoAttackMode ? `<b class="ps-ok">${t('psAutoOn')}</b>` : `<b class="ps-warn">${t('psAutoOff')}</b>`)}</div>
      <div class="ps-hp" title="${_psFmtNum(Math.max(0, player.hp))} / ${_psFmtNum(player.maxHp)}"><i style="width:${Math.round(hp * 100)}%"></i></div>`;
  }
  const hours = Math.max(1 / 60, (Date.now() - _ps.start) / 3600e3);
  const perH = v => _psFmtNum(v / hours);
  if (el('ps-stats')) {
    const c = (ico, v, l, h) => `<div class="ps-cell"><div class="ps-v">${v}</div><div class="ps-l">${ico} ${l}</div><div class="ps-h">${h != null ? `${h} ${t('psPerHour')}` : '&nbsp;'}</div></div>`;
    el('ps-stats').innerHTML = c('⚔', _psFmtNum(_ps.kills), t('psKills'), perH(_ps.kills))
      + c('✨', _psFmtNum(_ps.xp), t('psXp'), perH(_ps.xp))
      + c('🪙', _psFmtNum(_ps.gold), t('psGold'), perH(_ps.gold))
      + c('🗽', _psFmtNum(_ps.nexum), 'Liberty', perH(_ps.nexum));
  }
  if (el('ps-drops')) {
    const RO = ['legendary', 'epic', 'rare', 'uncommon', 'common'];
    const list = [..._ps.drops.entries()].sort((a, b) =>
      (RO.indexOf(a[1].rarity) - RO.indexOf(b[1].rarity)) || (b[1].qty - a[1].qty));
    const total = list.reduce((n, [, d]) => n + d.qty, 0);
    if (el('ps-drop-n')) el('ps-drop-n').textContent = total ? `${_psFmtNum(total)} · ${list.length} ${t('psKinds')}` : '';
    const col = r => (typeof RARITY_COLOR !== 'undefined' && RARITY_COLOR[r]) || '#9a8f7c';
    el('ps-drops').innerHTML = list.length
      ? list.map(([k, d]) => {
        const c = col(d.rarity);
        // Та же иконка, что в сумке: _itemIcon знает книги (навыки, пассивки,
        // вторая профессия), руны, свитки и картинки каталога. Знак вопроса —
        // только для предмета, которого нет ни в одном каталоге.
        const known = d.def.img || d.def.icon || d.def.skillKey || d.def.advSkillKey || d.def.passiveId || d.def.slot;
        const icon = known && typeof _itemIcon === 'function' ? _itemIcon(d.def, 34)
          : (d.def.img ? `<img src="${d.def.img}" width="34" height="34">` : '<span class="ps-q">❔</span>');
        return `<div class="ps-tile" style="--rc:${c}" title="${_escHtml(d.def.name || k)}">
            <div class="ps-ic">${icon}<b class="ps-qty">${_psFmtNum(d.qty)}</b></div></div>`;
      }).join('')
      : `<div class="ps-none">${t('psNoDrops')}</div>`;
  }
}

// ─────────────────────────────────────────────────────────
//  ПИСЬМО BUTTON — под «Класс», одна из двух наград MAIL_BONUS.
//  Состав обеих лежит в shared/definitions.js, выдаёт claimMailBonus
//  (server/db/repos/shop.js). См. getMailBonusBtnPos/_checkMailBonusBtnTouch,
//  js/input.js.
// ─────────────────────────────────────────────────────────
// player.mailBonus — флаг аккаунта, приезжает при входе (restoreFromSave,
// js/player.js) и ставится в тот момент, когда награда выдана. Пока он false,
// кнопка на экране; после — исчезает совсем, вместе со своим слотом нажатий:
// забрать можно один раз, а мёртвая кнопка в HUD это просто мусор.
// Тот же сезонный гейт, что и на сервере (seasonActive(), claimMailBonus) —
// после конца 3-го сезона кнопка обязана исчезнуть сама, а не ждать, пока
// игрок нажмёт и получит отказ.
function _mailBonusAvailable() {
  const on = typeof mailBonusOn !== 'function' || mailBonusOn();
  return !!player && !player.mailBonus && on;
}

// Какая из двух наград причитается ЭТОМУ игроку. Здесь — только чтобы
// нарисовать панель: выдачей распоряжается сервер по своей копии билета, и
// расходятся эти два мнения ровно в одном случае — билет купили в другой
// вкладке. Тогда правым остаётся сервер, а панель поправится по ответу.
function _mailBonusTier() {
  return (typeof _seasonTicketActive !== 'undefined' && _seasonTicketActive) ? 'ticket' : 'free';
}

function drawMailBonusButton() {
  if (!_mailBonusAvailable()) return;
  if (!_uiBtnGrads) _buildUiBtnGrads();
  const mb = getMailBonusBtnPos();
  const F = 'system-ui, -apple-system, Arial';

  ctx.save();

  // Холодная бирюза, а не янтарь «Бонуса»: две бесплатные награды подряд в
  // одной колонке, и различать их обязано что-то кроме подписи в 11 пикселей.
  // Та же бегущая полоса, но своей фазой — иначе кнопки пульсировали бы в
  // такт и читались как одна.
  const sweep = (Math.sin(Date.now() / 1100 + Math.PI / 2) + 1) / 2;
  const grad = ctx.createLinearGradient(mb.x, mb.y, mb.x + mb.w, mb.y + mb.h);
  grad.addColorStop(0, '#2f2030');
  grad.addColorStop(Math.max(0, sweep - 0.3), '#49324b');
  grad.addColorStop(sweep, '#4fc3ff');
  grad.addColorStop(Math.min(1, sweep + 0.3), '#49324b');
  grad.addColorStop(1, '#2f2030');
  ctx.fillStyle = grad;
  roundRect(ctx, mb.x, mb.y, mb.w, mb.h, 9); ctx.fill();

  ctx.strokeStyle = 'rgba(79,195,255,0.7)';
  ctx.lineWidth = 1.5;
  roundRect(ctx, mb.x, mb.y, mb.w, mb.h, 9); ctx.stroke();

  const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 320);
  ctx.strokeStyle = `rgba(79,195,255,${(0.10 + 0.12 * pulse).toFixed(3)})`; ctx.lineWidth = 4;
  roundRect(ctx, mb.x - 2, mb.y - 2, mb.w + 4, mb.h + 4, 11); ctx.stroke();

  drawIconCtx(ctx, 'mail', mb.x + mb.w / 2 - hud(16), mb.y + mb.h / 2, hud(12), '#bfe4ff');
  ctx.font = `bold ${hudF(11)}px ${F}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#bfe4ff';
  ctx.fillText(t('mailBonusBtn'), mb.x + mb.w / 2 - hud(7), mb.y + mb.h / 2);

  ctx.restore();
}

// ── бонус сезонного билета ──────────────────────────────────────────────────
// Кнопка «Билет» — золотая, пока есть что забрать (_seasonBonusAvail); окно с
// наградами и «Забрать» (netSeasonBonusClaim). Что именно дать и кому, решает
// сервер (claimSeasonBonus, server/db/repos/shop.js).
function drawSeasonBonusButton() {
  if (typeof _seasonBonusAvail === 'undefined' || !_seasonBonusAvail) return;
  const sb = getSeasonBonusBtnPos();
  const F = 'system-ui, -apple-system, Arial';
  ctx.save();
  const sweep = (Math.sin(Date.now() / 1000) + 1) / 2;
  const grad = ctx.createLinearGradient(sb.x, sb.y, sb.x + sb.w, sb.y + sb.h);
  grad.addColorStop(0, '#2a1d12');
  grad.addColorStop(Math.max(0, sweep - 0.3), '#4a3418');
  grad.addColorStop(sweep, '#e2b75e');
  grad.addColorStop(Math.min(1, sweep + 0.3), '#4a3418');
  grad.addColorStop(1, '#2a1d12');
  ctx.fillStyle = grad;
  roundRect(ctx, sb.x, sb.y, sb.w, sb.h, 9); ctx.fill();
  ctx.strokeStyle = 'rgba(226,183,94,0.85)'; ctx.lineWidth = 1.5;
  roundRect(ctx, sb.x, sb.y, sb.w, sb.h, 9); ctx.stroke();
  const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 300);
  ctx.strokeStyle = `rgba(226,183,94,${(0.12 + 0.14 * pulse).toFixed(3)})`; ctx.lineWidth = 4;
  roundRect(ctx, sb.x - 2, sb.y - 2, sb.w + 4, sb.h + 4, 11); ctx.stroke();
  ctx.font = `bold ${hudF(11)}px ${F}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffe9b0';
  ctx.fillText('Билет', sb.x + sb.w / 2, sb.y + sb.h / 2);
  ctx.restore();
}

function openSeasonBonusPanel() {
  const old = document.getElementById('season-bonus-ov');
  if (old) old.remove();
  const B = SEASON_TICKET_BONUS;
  const row = (img, name, qty) => `<div class="db-reward-row">${img ? `<img src="${img}" alt="">` : '<span class="db-reward-fallback">🎁</span>'}
      <span>${name}</span><span class="db-reward-qty">${qty}</span></div>`;
  const shard = typeof _anyItemDef === 'function' ? _anyItemDef('star_shard') : null;
  const rows = [
    row(shard && shard.img, (shard && shard.name) || 'Звёздный осколок', '×' + B.shards),
    row('/images/nexum-coin_v2.png', 'Liberty', '+' + B.nexum),
    ...ITEM_DEF.filter(d => d.slot === 'buff_potion').map(d => row(d.img, d.name, '×' + B.buffPotions)),
    row(CP_POTION.img, CP_POTION.name, '×' + B.cpPotions),
  ];
  const ov = document.createElement('div');
  ov.id = 'season-bonus-ov';
  ov.onclick = () => ov.remove();
  ov.style.cssText = 'position:fixed;inset:0;z-index:230;background:rgba(0,0,0,.75);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px;';
  ov.innerHTML = `<div onclick="event.stopPropagation()" style="width:100%;max-width:360px;max-height:84vh;overflow-y:auto;background:var(--leather);border:1px solid var(--panel-line);border-radius:16px;padding:18px 16px;box-shadow:0 10px 40px rgba(0,0,0,.6)">
    <div style="font-family:var(--font-display);font-size:19px;font-weight:700;color:var(--gold);text-align:center;margin-bottom:4px">Бонус сезонного билета</div>
    <div style="font-size:12px;color:var(--parchment-dim);text-align:center;margin-bottom:12px">Один раз за сезон — для владельцев билета</div>
    <div>${rows.join('')}</div>
    <button id="season-bonus-claim" onclick="claimSeasonBonus()" style="width:100%;margin-top:14px;padding:12px;border:none;border-radius:12px;
      background:linear-gradient(#f3d892,#e2b75e 55%,#b88a3a);color:#2a1a08;font-size:15px;font-weight:800;cursor:pointer">Забрать</button>
    <button onclick="document.getElementById('season-bonus-ov').remove()" style="width:100%;margin-top:8px;padding:10px;border:1px solid var(--panel-line);border-radius:12px;background:transparent;color:var(--parchment-dim);font-size:13px;cursor:pointer">${t('cancelBtn')}</button>
  </div>`;
  document.getElementById('app').appendChild(ov);
}

function claimSeasonBonus() {
  const b = document.getElementById('season-bonus-claim');
  if (b) { b.disabled = true; b.textContent = '…'; }
  if (typeof netSeasonBonusClaim === 'function') netSeasonBonusClaim();
}

// ── награда за технические работы ───────────────────────────────────────────
// Кнопка «Награда» — бирюзовая, пока есть что забрать (_techBonusAvail); окно
// со списком и «Забрать» (netTechBonusClaim). Выдаёт сервер (claimTechBonus,
// server/db/repos/shop.js), один раз на аккаунт.
function drawTechBonusButton() {
  if (typeof _techBonusAvail === 'undefined' || !_techBonusAvail) return;
  const tb = getTechBonusBtnPos();
  const F = 'system-ui, -apple-system, Arial';
  ctx.save();
  const sweep = (Math.sin(Date.now() / 1000) + 1) / 2;
  const grad = ctx.createLinearGradient(tb.x, tb.y, tb.x + tb.w, tb.y + tb.h);
  grad.addColorStop(0, '#10262a');
  grad.addColorStop(Math.max(0, sweep - 0.3), '#16444a');
  grad.addColorStop(sweep, '#5fd6e0');
  grad.addColorStop(Math.min(1, sweep + 0.3), '#16444a');
  grad.addColorStop(1, '#10262a');
  ctx.fillStyle = grad;
  roundRect(ctx, tb.x, tb.y, tb.w, tb.h, 9); ctx.fill();
  ctx.strokeStyle = 'rgba(95,214,224,0.85)'; ctx.lineWidth = 1.5;
  roundRect(ctx, tb.x, tb.y, tb.w, tb.h, 9); ctx.stroke();
  const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 300);
  ctx.strokeStyle = `rgba(95,214,224,${(0.12 + 0.14 * pulse).toFixed(3)})`; ctx.lineWidth = 4;
  roundRect(ctx, tb.x - 2, tb.y - 2, tb.w + 4, tb.h + 4, 11); ctx.stroke();
  ctx.font = `bold ${hudF(11)}px ${F}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#d8faff';
  ctx.fillText('\u{1F381} ' + t('techBonusBtn'), tb.x + tb.w / 2, tb.y + tb.h / 2);
  ctx.restore();
}

function openTechBonusPanel() {
  const old = document.getElementById('tech-bonus-ov');
  if (old) old.remove();
  const B = TECH_BONUS;
  if (!B) return;
  const rows = B.buffPotions > 0 ? ITEM_DEF.filter(d => d.slot === 'buff_potion').map(d => _bonusItemRow(_itemIcon(d, 16), d.name, B.buffPotions)) : [];
  const sf = typeof _anyItemDef === 'function' ? _anyItemDef('snowflake') : null;
  if (B.snowflakes > 0) rows.push(_bonusItemRow(sf ? _itemIcon(sf, 16) : '\u2744\uFE0F', (sf && sf.name) || t('snowflakeLbl'), B.snowflakes));
  for (const [id, qty] of Object.entries(B.mats || {})) {
    const def = typeof _anyItemDef === 'function' ? _anyItemDef(id) : null;
    if (def && qty > 0) rows.push(_bonusItemRow(_itemIcon(def, 16), def.name, qty));
  }
  const ov = document.createElement('div');
  ov.id = 'tech-bonus-ov';
  ov.onclick = () => ov.remove();
  ov.style.cssText = 'position:fixed;inset:0;z-index:230;background:rgba(0,0,0,.75);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px;';
  ov.innerHTML = `<div onclick="event.stopPropagation()" style="width:100%;max-width:360px;max-height:84vh;overflow-y:auto;background:var(--leather);border:1px solid var(--panel-line);border-radius:16px;padding:18px 16px;box-shadow:0 10px 40px rgba(0,0,0,.6)">
    <div style="font-family:var(--font-display);font-size:19px;font-weight:700;color:#8fe6ee;text-align:center;margin-bottom:4px">${t('techBonusTitle')}</div>
    <div style="font-size:12px;color:var(--parchment-dim);text-align:center;margin-bottom:12px">${t('techBonusSub')}</div>
    <div>${rows.join('')}</div>
    <button id="tech-bonus-claim" onclick="claimTechBonus()" style="width:100%;margin-top:14px;padding:12px;border:none;border-radius:12px;
      background:linear-gradient(#bff4f8,#5fd6e0 55%,#2e9aa6);color:#08262a;font-size:15px;font-weight:800;cursor:pointer">${t('claimBtn')}</button>
    <button onclick="document.getElementById('tech-bonus-ov').remove()" style="width:100%;margin-top:8px;padding:10px;border:1px solid var(--panel-line);border-radius:12px;background:transparent;color:var(--parchment-dim);font-size:13px;cursor:pointer">${t('cancelBtn')}</button>
  </div>`;
  document.getElementById('app').appendChild(ov);
}

function claimTechBonus() {
  const b = document.getElementById('tech-bonus-claim');
  if (b) { b.disabled = true; b.textContent = '…'; }
  if (typeof netTechBonusClaim === 'function') netTechBonusClaim();
}

// Строки одной награды: баф-зелья всех видов, затем материалы, затем сундуки,
// затем крылья — в том же порядке, в каком их складывает claimMailBonus,
// чтобы обещание и выдача читались одним списком.
function _mailBonusRows(tier) {
  const out = [];
  for (const bp of ITEM_DEF.filter(d => d.slot === 'buff_potion')) {
    out.push(_bonusItemRow(_itemIcon(bp, 16), bp.name, tier.buffPotions));
  }
  for (const [id, qty] of Object.entries({ ...(tier.mats || {}), ...(tier.boxes || {}) })) {
    const def = _anyItemDef(id);
    if (def) out.push(_bonusItemRow(_itemIcon(def, 16), def.name, qty));
  }
  if (tier.wing) {
    const def = _anyItemDef(tier.wing);
    if (def) out.push(_bonusItemRow(_itemIcon(def, 16), def.name, 1));
  }
  return out.join('');
}

// Карточка одной из двух наград. Показываются ОБЕ — и та, что игроку не
// достанется, тоже: правило «с билетом одна, без билета другая» иначе
// пришлось бы объяснять словами, а так оно видно.
function _mailBonusCard(kind, mine) {
  const tier = MAIL_BONUS[kind];
  const title = kind === 'ticket' ? t('mailBonusTicketHdr') : t('mailBonusFreeHdr');
  const accent = kind === 'ticket' ? '#ffcf56' : '#4fc3ff';
  const lockNote = kind === 'ticket' ? t('mailBonusNeedTicket') : t('mailBonusHaveTicket');
  return `<div style="border:1px solid ${mine ? accent + '66' : 'rgba(216,207,190,.10)'};
      border-radius:12px;padding:12px 12px 8px;margin-bottom:10px;
      background:${mine ? 'rgba(79,195,255,.05)' : 'transparent'};${mine ? '' : 'opacity:.5'}">
    <div style="font-size:13px;font-weight:800;color:${mine ? accent : '#897855'};margin-bottom:8px">
      ${title}${mine ? '' : ` <span style="font-weight:600;font-size:11px">· ${lockNote}</span>`}</div>
    <div class="vip-items-row">${_mailBonusRows(tier)}</div>
  </div>`;
}

function openMailBonusPanel() {
  if (!_mailBonusAvailable()) return;
  const existing = document.getElementById('mail-bonus-ov');
  if (existing) existing.remove();
  const mine = _mailBonusTier();

  const ov = document.createElement('div');
  ov.id = 'mail-bonus-ov';
  ov.onclick = () => ov.remove();
  ov.style.cssText = 'position:fixed;inset:0;z-index:240;background:rgba(0,0,0,.75);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:20px;';
  // Прокручивается СПИСОК, а не всё окно. У «Набора новичка» окно прокручивалось
  // целиком, и там это сходило с рук: одна награда, список короткий. Здесь их
  // две, вместе они выше экрана — и «Забрать» уезжала под нижний край. Кнопку,
  // ради которой окно открыли, искать прокруткой игрок не должен.
  ov.innerHTML = `<div onclick="event.stopPropagation()" style="width:100%;max-width:340px;max-height:82vh;display:flex;flex-direction:column;background:#181119;border-radius:16px;border:1px solid rgba(79,195,255,.22);padding:20px 18px;">
    <div style="font-size:16px;font-weight:800;color:#4fc3ff;margin-bottom:6px">${t('mailBonusTitle')}</div>
    <div style="font-size:12.5px;color:#b19f7b;line-height:1.5;margin-bottom:12px">${t('mailBonusDesc')}</div>
    <div class="ov-scroll" style="flex:1;min-height:0;overflow:auto;margin:0 -4px;padding:0 4px">
      ${_mailBonusCard('free', mine === 'free')}
      ${_mailBonusCard('ticket', mine === 'ticket')}
    </div>
    <div id="mail-bonus-err" style="display:none;font-size:12.5px;color:#f88;margin-top:10px"></div>
    <div style="display:flex;gap:10px;margin-top:16px;flex-shrink:0">
      <button onclick="document.getElementById('mail-bonus-ov').remove()" style="
        flex:1;padding:11px;border:none;border-radius:10px;background:rgba(216,207,190,.07);
        color:#5797c4;font-size:14px;font-weight:600;cursor:pointer">${t('cancelBtn')}</button>
      <button id="mail-bonus-go" onclick="_confirmMailBonus()" style="
        flex:1;padding:11px;border:none;border-radius:10px;
        background:linear-gradient(135deg,#473149,#6f4c73);color:#bfe4ff;
        font-size:14px;font-weight:700;cursor:pointer">${t('mailBonusClaimBtn')}</button>
    </div>
  </div>`;
  document.getElementById('app').appendChild(ov);
}

function _confirmMailBonus() {
  const btn = document.getElementById('mail-bonus-go');
  if (btn) { btn.disabled = true; btn.style.opacity = '.55'; btn.textContent = '…'; }
  if (typeof netMailBonusClaim === 'function') netMailBonusClaim();
}

function onMailBonusDone(withTicket) {
  const ov = document.getElementById('mail-bonus-ov');
  if (ov) ov.remove();
  if (typeof updateInvUI === 'function') updateInvUI();
  if (player) {
    dmgNum(player.x, player.y - 30,
      withTicket ? t('mailBonusDoneTicketToast') : t('mailBonusDoneToast'), '#4fc3ff');
  }
}

function onMailBonusError(msg) {
  const box = document.getElementById('mail-bonus-err');
  const btn = document.getElementById('mail-bonus-go');
  if (btn) { btn.disabled = false; btn.style.opacity = '1'; btn.textContent = t('mailBonusClaimBtn'); }
  if (box) { box.style.display = 'block'; box.textContent = msg || 'Ошибка'; }
  else if (player) dmgNum(player.x, player.y - 30, msg || 'Ошибка', '#f88');
}

// ─────────────────────────────────────────────────────────
//  БОНУС BUTTON — below Письмо, the free one-per-account "Набор новичка".
//  Contents: STARTER_BONUS (shared/definitions.js); granted by the
//  starterBonusClaim handler (server/handlers/gram.js). See
//  getStarterBonusBtnPos/_checkStarterBonusBtnTouch, js/input.js.
// ─────────────────────────────────────────────────────────
// player.starterBonus is the account's claim flag, restored from the stored
// record at login (restoreFromSave, js/player.js) and set the moment a claim
// lands. Once it is true the button stops being drawn and its slot stops
// taking taps — the kit cannot be claimed twice, and a permanently dead
// button on the HUD is just clutter.
function _starterBonusAvailable() {
  return !!player && !player.starterBonus;
}

// The kit, resolved from the shared catalog rather than restated here: one
// common item per armour slot plus the common weapon of this character's own
// class. Exactly what the server grants off _SHOP_ARMOR_SETS.common /
// _SHOP_CLASS_WEAPONS (server/shop.js), which are those same catalog entries.
const _STARTER_GEAR_SLOTS = ['helmet', 'body', 'gloves', 'boots', 'ring', 'belt'];
function _starterBonusGear() {
  const cls = (player && player.type) || 'lev';
  const gear = _STARTER_GEAR_SLOTS
    .map(sl => ITEM_DEF.find(d => d.slot === sl && d.rarity === STARTER_BONUS.gearRarity && !d.forClass))
    .filter(Boolean);
  const wep = ITEM_DEF.find(d => d.slot === 'weapon' && d.rarity === STARTER_BONUS.gearRarity
    && d.forClass && d.forClass.includes(cls));
  if (wep) gear.push(wep);
  return gear;
}

function drawStarterBonusButton() {
  if (!_starterBonusAvailable()) return;
  if (!_uiBtnGrads) _buildUiBtnGrads();
  const bb = getStarterBonusBtnPos();
  const F = 'system-ui, -apple-system, Arial';

  ctx.save();

  // Warm amber, so it reads as a gift rather than as a second purchase button
  // next to +Pack's emerald. Same sweeping band, half a cycle out of phase,
  // so the two never pulse in lockstep.
  const sweep = (Math.sin(Date.now() / 1100 + Math.PI) + 1) / 2;
  const grad = ctx.createLinearGradient(bb.x, bb.y, bb.x + bb.w, bb.y + bb.h);
  grad.addColorStop(0, '#2f2030');
  grad.addColorStop(Math.max(0, sweep - 0.3), '#49324b');
  grad.addColorStop(sweep, '#f0b44a');
  grad.addColorStop(Math.min(1, sweep + 0.3), '#49324b');
  grad.addColorStop(1, '#2f2030');
  ctx.fillStyle = grad;
  roundRect(ctx, bb.x, bb.y, bb.w, bb.h, 9); ctx.fill();

  ctx.strokeStyle = 'rgba(240,180,74,0.7)';
  ctx.lineWidth = 1.5;
  roundRect(ctx, bb.x, bb.y, bb.w, bb.h, 9); ctx.stroke();

  const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 320);
  ctx.strokeStyle = `rgba(240,180,74,${(0.10 + 0.12 * pulse).toFixed(3)})`; ctx.lineWidth = 4;
  roundRect(ctx, bb.x - 2, bb.y - 2, bb.w + 4, bb.h + 4, 11); ctx.stroke();

  drawIconCtx(ctx, 'star', bb.x + bb.w / 2 - hud(16), bb.y + bb.h / 2, hud(12), '#ffe0a3');
  ctx.font = `bold ${hudF(11)}px ${F}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffe0a3';
  ctx.fillText(t('starterBonusBtn'), bb.x + bb.w / 2 - hud(7), bb.y + bb.h / 2);

  ctx.restore();
}

// ─────────────────────────────────────────────────────────
//  ЭЛИТНЫЙ BUTTON — под «Бонус», та же колонка (где раньше была «Дружба»).
//  Открывает рейтинг: кто сколько элитных монстров сезонных крыльев убил.
//  Данные — eliteRating (server/handlers2/progression.js). См.
//  getEliteBtnPos/_checkEliteBtnTouch, js/input.js.
// ─────────────────────────────────────────────────────────
// Строка таймера под названием: до начала — обратный отсчёт; в день
// события — где монстр сейчас (красным) или через сколько следующий; после
// — ничего. { text, color, live, alive }.
function _eliteHudLine() {
  const now = _eliteNow();
  if (now < ELITE_EVENT_START_AT) {
    const ms = ELITE_EVENT_START_AT - now;
    const sec = Math.floor(ms / 1000), d = Math.floor(sec / 86400);
    const p2 = n => String(n).padStart(2, '0');
    const txt = d > 0
      ? `${d}${t('eliteDaysShort')} ${p2(Math.floor(sec / 3600) % 24)}:${p2(Math.floor(sec / 60) % 60)}:${p2(sec % 60)}`
      : _eliteFmtLeft(ms);
    return { text: txt, color: '#ffe0b8', live: false };
  }
  if (now >= ELITE_EVENT_END_AT) return null;
  const st = (_eliteData && _eliteData.status) || {};
  if (st.aliveFloor) {
    // Короткие имена: «Фарм зона 2» в узкую кнопку не помещается.
    const short = { farmZone: 'eliteHudFarm1', farmHigh: 'eliteHudFarm2',
      farmSeason: 'eliteHudSeason1', farmHighSeason: 'eliteHudSeason2' }[st.aliveFloor];
    const loc = short ? t(short) : _eliteLocName(st.aliveFloor);
    return { text: '● ' + loc, color: '#ff5b4f', live: true, alive: true };
  }
  if (st.nextAt && st.nextAt > now) {
    const left = _eliteFmtLeft(st.nextAt - now);
    return { text: '⏱ ' + (left.startsWith('00:') ? left.slice(3) : left), color: '#ffe0b8', live: true };
  }
  return { text: '● ' + t('eliteHudLive'), color: '#7ef08a', live: true };
}

// Сервер рассылает это всем при появлении, смерти монстра и конце события.
function onEliteStatus(st) {
  if (!st) return;
  if (Number.isFinite(st.now)) _eliteClockSkew = st.now - Date.now();
  _eliteData = Object.assign({}, _eliteData || {}, { status: st });
  _eliteRenderTimer();
}

function drawEliteButton() {
  if (!player || !player.type) return;
  const eb = getEliteBtnPos();
  const F = 'system-ui, -apple-system, Arial';
  const line = _eliteHudLine();
  const tnow = Date.now();
  const pulse = 0.5 + 0.5 * Math.sin(tnow / (line && line.alive ? 220 : 420));

  ctx.save();
  // Тёмно-красная плашка с бегущим бликом — как у «Бонуса», только кровь.
  const sweep = (Math.sin(tnow / 1300) + 1) / 2;
  const grad = ctx.createLinearGradient(eb.x, eb.y, eb.x + eb.w, eb.y + eb.h);
  grad.addColorStop(0, '#2a0a0e');
  grad.addColorStop(Math.max(0, sweep - 0.3), '#3d0f14');
  grad.addColorStop(sweep, line && line.live ? '#a3201c' : '#6d1a18');
  grad.addColorStop(Math.min(1, sweep + 0.3), '#3d0f14');
  grad.addColorStop(1, '#1a0709');
  ctx.fillStyle = grad;
  roundRect(ctx, eb.x, eb.y, eb.w, eb.h, 9); ctx.fill();

  ctx.strokeStyle = `rgba(255,80,66,${(0.55 + 0.35 * pulse).toFixed(3)})`;
  ctx.lineWidth = 1.5;
  roundRect(ctx, eb.x, eb.y, eb.w, eb.h, 9); ctx.stroke();
  // Внешнее свечение — сильнее, пока идёт событие, и бьётся чаще, пока монстр жив.
  const glowA = line && line.live ? 0.18 + 0.22 * pulse : 0.08 + 0.10 * pulse;
  ctx.strokeStyle = `rgba(255,50,40,${glowA.toFixed(3)})`; ctx.lineWidth = 4;
  roundRect(ctx, eb.x - 2, eb.y - 2, eb.w + 4, eb.h + 4, 11); ctx.stroke();

  const twoLines = !!line;
  const y1 = twoLines ? eb.y + hud(13) : eb.y + eb.h / 2;
  // Иконка и надпись центрируются вместе по реальной ширине текста: на
  // других языках и при другом масштабе HUD фиксированные отступы вылезали
  // за край кнопки.
  const lbl = t('eliteBtnLbl');
  const icoSz = hud(11), gap = hud(3);
  ctx.font = `bold ${hudF(11)}px ${F}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  let tw = ctx.measureText(lbl).width;
  const maxTw = eb.w - hud(8) - icoSz - gap;
  if (tw > maxTw) { ctx.font = `bold ${hudF(10)}px ${F}`; tw = Math.min(ctx.measureText(lbl).width, maxTw); }
  const x0 = eb.x + (eb.w - (icoSz + gap + tw)) / 2;
  drawIconCtx(ctx, 'skull', x0 + icoSz / 2, y1, icoSz, '#ff6a5c');
  ctx.fillStyle = '#ffc2b8';
  ctx.fillText(lbl, x0 + icoSz + gap, y1, maxTw);

  if (line) {
    const y2 = eb.y + eb.h - hud(12);
    ctx.font = `bold ${hudF(10)}px ui-monospace, Menlo, Consolas, ${F}`;
    ctx.textAlign = 'center';
    // Тонкая подложка под таймер.
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    roundRect(ctx, eb.x + hud(5), y2 - hud(7), eb.w - hud(10), hud(14), 6); ctx.fill();
    ctx.fillStyle = line.color;
    if (line.alive) ctx.globalAlpha = 0.7 + 0.3 * pulse;
    let txt = line.text;
    const maxW = eb.w - hud(12);
    while (txt.length > 3 && ctx.measureText(txt).width > maxW) txt = txt.slice(0, -2) + '…';
    ctx.fillText(txt, eb.x + eb.w / 2, y2);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

// Последний ответ сервера (eliteRating) и сдвиг его часов от наших: таймер
// считается по серверному времени, иначе у игрока со сбитыми часами он
// показывал бы не то.
let _eliteData = null;
let _eliteClockSkew = 0;
let _eliteTick = null;

// Виды, которыми может оказаться элитный монстр: все, кто живёт на уровнях
// 1-45 — три вида первого этажа, три второго и три третьего (на третьем
// этаже и в Фарм-зоне 2 до 45-го уровня доходят только они).
const _ELITE_SPECIES = ['rat', 'slime', 'imp', 'zombie', 'lizardman', 'orc', 'plant', 'vampire', 'beholder'];

function _eliteNow() { return Date.now() + _eliteClockSkew; }

// 1д 02:03:04 / 02:03:04
function _eliteFmtLeft(ms) {
  ms = Math.max(0, ms);
  const sec = Math.floor(ms / 1000);
  const d = Math.floor(sec / 86400), h = Math.floor(sec / 3600) % 24, m = Math.floor(sec / 60) % 60, ss = sec % 60;
  const p2 = n => String(n).padStart(2, '0');
  return (d > 0 ? `${d}${t('eliteDaysShort')} ` : '') + `${p2(h)}:${p2(m)}:${p2(ss)}`;
}

// Спрайт вида — кадр из атласа «Пограничья» (js/pm-monsters.js).
function _eliteMonsterThumb(eid, px) {
  const html = typeof pmThumbHTML === 'function' ? pmThumbHTML(eid, px, 'elp-mon-img') : '';
  return html || `<div class="elp-mon-img" style="width:${px}px;height:${px}px"></div>`;
}

function _eliteLocName(key) {
  if (key === 'hub') return t('hallShort');
  const floorN = { left: 1, top: 2, bottom: 3, right: 4 }[key];
  if (floorN) return tVars('eliteFloorFmt', { n: floorN });
  if (key === 'farmZone') return t('farmZoneLbl');
  if (key === 'farmHigh') return t('farmHighLbl');
  if (key === 'farmSeason') return t('farmSeasonLbl');
  if (key === 'farmHighSeason') return t('farmHighSeasonLbl');
  return key || '';
}

// Верхняя плашка: до начала / идёт (до конца, где монстр или когда
// следующий) / закончилось. Перерисовывается раз в секунду.
function _eliteTimerHtml() {
  const now = _eliteNow();
  const start = ELITE_EVENT_START_AT, end = ELITE_EVENT_END_AT;
  if (now < start) {
    return `<div class="elp-timer-lbl">${t('eliteStartsIn')}</div>
      <div class="elp-timer">${_eliteFmtLeft(start - now)}</div>
      <div class="elp-timer-sub">${t('eliteDateLbl')}</div>`;
  }
  if (now >= end) {
    return `<div class="elp-timer-lbl">${t('eliteOver')}</div>
      <div class="elp-timer-sub">${t('eliteDateLbl')}</div>`;
  }
  const st = (_eliteData && _eliteData.status) || {};
  let live = '';
  if (st.aliveFloor) {
    live = `<div class="elp-live"><span class="elp-dot"></span>${t('eliteAliveNow')} <b>${_escHtml(_eliteLocName(st.aliveFloor))}</b></div>`;
  } else if (st.nextAt && st.nextAt > now) {
    live = `<div class="elp-live">${t('eliteNextIn')} <b>${_eliteFmtLeft(st.nextAt - now)}</b></div>`;
  }
  return `<div class="elp-timer-lbl elp-on">${t('eliteEndsIn')}</div>
    <div class="elp-timer">${_eliteFmtLeft(end - now)}</div>${live}`;
}

function _eliteRatingHtml(data) {
  const rows = (data && data.rows) || [];
  if (!rows.length) return `<div class="rating-empty">${t('eliteEmpty')}</div>`;
  const myUsername = typeof netUsername !== 'undefined' ? netUsername : '';
  return rows.map((r, i) => {
    const rank = i + 1;
    const rankCls = rank === 1 ? 'rating-rank-1' : rank === 2 ? 'rating-rank-2' : rank === 3 ? 'rating-rank-3' : '';
    const medal = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : rank;
    const isMe = r.username === myUsername;
    const uname = _escHtml(r.username || '');
    const init = _escHtml((r.username || '?')[0].toUpperCase());
    return `<div class="rating-row${isMe ? ' rating-me' : ''}">
      <div class="rating-rank ${rankCls}">${medal}</div>
      <div class="rating-avatar">${init}</div>
      <div style="flex:1;min-width:0">
        <div class="rating-name">@${uname} ${classBadgeHTML(r.charClass, 18)}</div>
        <div class="rating-sub">${t('levelAbbrev')} ${r.level || 1}</div>
      </div>
      <div class="rating-bm">
        <div class="rating-bm-val" style="color:#ff6a5c">${(r.kills || 0).toLocaleString()}</div>
        <div class="rating-bm-lbl">${t('eliteKillsLbl')}</div>
      </div>
    </div>`;
  }).join('');
}

function _eliteRenderTimer() {
  const el = document.getElementById('elp-timer-box');
  if (!el) { if (_eliteTick) { clearInterval(_eliteTick); _eliteTick = null; } return; }
  el.innerHTML = _eliteTimerHtml();
}

function onEliteRatingData(data) {
  _eliteData = data || null;
  if (data && data.status && Number.isFinite(data.status.now)) _eliteClockSkew = data.status.now - Date.now();
  _eliteRenderTimer();
  const list = document.getElementById('elite-list');
  if (list) list.innerHTML = _eliteRatingHtml(data);
  const me = document.getElementById('elite-me');
  if (me) {
    const m = (data && data.me) || {};
    me.textContent = m.kills > 0 && m.rank
      ? tVars('eliteMyRankFmt', { rank: m.rank, n: m.kills })
      : t('eliteNoKillsYet');
  }
}

function onEliteRatingError(msg) {
  const list = document.getElementById('elite-list');
  if (list) list.innerHTML = `<div class="rating-empty">${_escHtml(msg || t('ratingErrorToast'))}</div>`;
}

function _closeElitePanel() {
  const ov = document.getElementById('elite-ov');
  if (ov) ov.remove();
  if (_eliteTick) { clearInterval(_eliteTick); _eliteTick = null; }
}

function openElitePanel() {
  _closeElitePanel();
  const ov = document.createElement('div');
  ov.id = 'elite-ov';
  ov.onclick = _closeElitePanel;

  const gramIco = '<img src="/images/gram-icon.png" class="elp-rew-img" alt="">';
  const rewards = [
    { ico: gramIco, val: `${ELITE_MOB_GRAM} GRAM`, lbl: t('eliteRewGram'), cls: 'elp-rew-gram' },
    { ico: '<span class="elp-rew-emo">🎁</span>', val: `x${ELITE_MOB_DROP_MULT}`, lbl: t('eliteRewDrop'), cls: 'elp-rew-drop' },
    { ico: '<span class="elp-rew-emo">❤️</span>', val: ELITE_MOB_HP.toLocaleString('ru-RU'), lbl: t('eliteRewHp'), cls: 'elp-rew-hp' },
    { ico: '<span class="elp-rew-emo">👹</span>', val: `x${ELITE_MOB_SIZE_MULT}`, lbl: t('eliteRewSize'), cls: 'elp-rew-size' },
  ].map(r => `<div class="elp-rew ${r.cls}">${r.ico}<div class="elp-rew-val">${r.val}</div><div class="elp-rew-lbl">${r.lbl}</div></div>`).join('');

  const eMap = new Map(ENEMY_DEF.map(e => [e.eid, e]));
  const monsters = _ELITE_SPECIES.map(sp => {
    const d = eMap.get(sp + '_warrior') || eMap.get(sp + '_guard');
    if (!d) return '';
    return `<div class="elp-mon"><div class="elp-mon-glow"></div>${_eliteMonsterThumb(d.eid, 76)}
      <div class="elp-mon-name">${_escHtml(d.name.replace(/ (воин|страж)$/, ''))}</div></div>`;
  }).join('');

  const locs = [
    tVars('eliteFloorFmt', { n: 1 }), tVars('eliteFloorFmt', { n: 2 }), tVars('eliteFloorFmt', { n: 3 }),
    t('farmZoneLbl'), t('farmHighLbl'), t('eliteSeasonRoomsLbl'),
  ].map(l => `<span class="elp-chip">${_escHtml(l)}</span>`).join('');

  ov.className = 'elp-ov';
  ov.innerHTML = `<div class="elp-card" onclick="event.stopPropagation()">
    <button class="elp-x" onclick="_closeElitePanel()">✕</button>
    <div class="elp-scroll ov-scroll">
      <div class="elp-hero">
        <div class="elp-hero-aura"></div>
        ${_eliteMonsterThumb('orc_warrior', 96)}
        <div class="elp-title">${t('eliteTitle')}</div>
        <div id="elp-timer-box" class="elp-timer-box">${_eliteTimerHtml()}</div>
      </div>

      <div class="elp-sec-hdr">${t('eliteRewardsHdr')}</div>
      <div class="elp-rews">${rewards}</div>

      <div class="elp-sec-hdr">${t('eliteMonstersHdr')}</div>
      <div class="elp-mons">${monsters}</div>

      <div class="elp-sec-hdr">${t('eliteWhereHdr')}</div>
      <div class="elp-chips">${locs}</div>

      <div class="elp-sec-hdr">${t('eliteRulesHdr')}</div>
      <ul class="elp-rules">
        <li>${t('eliteRule1')}</li><li>${t('eliteRule2')}</li><li>${t('eliteRule3')}</li>
      </ul>

      <div class="elp-sec-hdr">${t('eliteRatingHdr')}</div>
      <div id="elite-me" class="elp-me">…</div>
      <div id="elite-list"><div class="rating-loading">${t('questLoading')}</div></div>
    </div>
  </div>`;
  document.body.appendChild(ov);
  if (_eliteData) onEliteRatingData(_eliteData);
  // Таймер — каждую секунду; данные (где монстр, рейтинг) — раз в 30 секунд.
  let n = 0;
  _eliteTick = setInterval(() => {
    _eliteRenderTimer();
    if (++n % 30 === 0 && typeof netEliteRating === 'function') netEliteRating();
  }, 1000);
  if (typeof netEliteRating === 'function') netEliteRating();
}

// ─────────────────────────────────────────────────────────
//  МОРОЗ — снеговик каждые 40-60 минут и рейтинг мороза.
//  Кнопка в левой колонке под «Бонусом» (getFrostBtnPos, js/input.js),
//  окно — openFrostPanel. Данные: snowmanStatus (рассылка при появлении и
//  смерти), frostRating (рейтинг и свои льдинки, server/handlers2/progression.js).
// ─────────────────────────────────────────────────────────
let _frostStatus = null;       // { aliveFloor, hp, maxHp, now }
let _frostClockSkew = 0;
let _frostData = null;         // последний ответ frostRating
let _frostTick = null;

function _frostNow() { return Date.now() + _frostClockSkew; }

// Коридоры — по уровню двери (ARM_LEVEL_REQ): «Локация 1 / 20 / 40 ур.».
const _FROST_ARM_LVL = { left: 1, top: 20, bottom: 40 };
function _frostLocName(key) {
  const lvl = _FROST_ARM_LVL[key];
  if (lvl) return tVars('frostLocFmt', { n: lvl });
  return _eliteLocName(key);
}

// Строка под названием на кнопке: где снеговик, пока он жив. Таймера нет —
// следующий появляется в случайный момент, и сервер срок не сообщает.
function _frostHudLine() {
  const st = _frostStatus;
  if (!st || !st.aliveFloor) return null;
  return { text: '● ' + _frostLocName(st.aliveFloor), color: '#9fe4ff', alive: true };
}

function onSnowmanStatus(st) {
  if (!st) return;
  if (Number.isFinite(st.now)) _frostClockSkew = st.now - Date.now();
  _frostStatus = st;
  _frostRenderTimer();
  if (_psOn) _psRenderEvents();
}

function onSnowmanSpawned({ floor }) {
  if (typeof showEventBossBanner === 'function') {
    showEventBossBanner(tVars('frostSpawnedMsg', { loc: _frostLocName(floor) }), '#7fd4ff');
  }
}

function onSnowmanKilled({ killer, players }) {
  if (typeof showEventBossBanner === 'function') {
    showEventBossBanner(tVars('frostKilledMsg', { name: killer || '?', n: players || 0 }), '#7fd4ff');
  }
}

// Свои льдинки за снеговика: цифра над героем и плашка сверху.
function onFrostReward({ ice, killer, delivered, pending }) {
  if (player && typeof dmgNum === 'function') dmgNum(player.x, player.y - 60, `+${ice} ❄`, '#9fe4ff', 20);
  // Приходит сразу за snowmanKilled — та же плашка, уже со своей наградой.
  // Рюкзак полон — снежинки ждут на сервере (frost_rating.pending), и об этом
  // надо сказать, иначе награда выглядит пропавшей.
  const msg = pending > 0 && !(delivered > 0)
    ? tVars('frostRewardFullMsg', { n: pending })
    : tVars(killer ? 'frostRewardKillMsg' : 'frostRewardMsg', { n: ice });
  showEventBossBanner(msg, '#7fd4ff');
  if (_frostData && _frostData.me) _frostData.me.pending = pending || 0;
  if (document.getElementById('frost-ov') && typeof netFrostRating === 'function') netFrostRating();
}

function drawFrostButton() {
  if (!player || !player.type) return;
  const fb = getFrostBtnPos();
  const F = 'system-ui, -apple-system, Arial';
  const line = _frostHudLine();
  const tnow = Date.now();
  const pulse = 0.5 + 0.5 * Math.sin(tnow / (line && line.alive ? 220 : 480));
  ctx.save();
  // Ледяная плашка с бегущим бликом.
  const sweep = (Math.sin(tnow / 1400) + 1) / 2;
  const grad = ctx.createLinearGradient(fb.x, fb.y, fb.x + fb.w, fb.y + fb.h);
  grad.addColorStop(0, '#0b1d2c');
  grad.addColorStop(Math.max(0, sweep - 0.3), '#123047');
  grad.addColorStop(sweep, line && line.alive ? '#3d9fd6' : '#24658f');
  grad.addColorStop(Math.min(1, sweep + 0.3), '#123047');
  grad.addColorStop(1, '#091722');
  ctx.fillStyle = grad;
  roundRect(ctx, fb.x, fb.y, fb.w, fb.h, 9); ctx.fill();
  ctx.strokeStyle = `rgba(150,220,255,${(0.55 + 0.35 * pulse).toFixed(3)})`;
  ctx.lineWidth = 1.5;
  roundRect(ctx, fb.x, fb.y, fb.w, fb.h, 9); ctx.stroke();
  if (line && line.alive) {
    ctx.strokeStyle = `rgba(120,210,255,${(0.18 + 0.22 * pulse).toFixed(3)})`; ctx.lineWidth = 4;
    roundRect(ctx, fb.x - 2, fb.y - 2, fb.w + 4, fb.h + 4, 11); ctx.stroke();
  }
  const twoLines = !!line;
  const y1 = twoLines ? fb.y + fb.h * 0.32 : fb.y + fb.h / 2;
  const lbl = '☃ ' + t('frostBtnLbl');
  ctx.font = `bold ${hudF(11)}px ${F}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#e4f6ff';
  ctx.fillText(lbl, fb.x + fb.w / 2, y1, fb.w - hud(6));
  if (line) {
    const y2 = fb.y + fb.h * 0.72;
    ctx.font = `bold ${hudF(9)}px ui-monospace, Menlo, Consolas, ${F}`;
    ctx.fillStyle = line.color;
    if (line.alive) ctx.globalAlpha = 0.7 + 0.3 * pulse;
    let txt = line.text;
    const maxW = fb.w - hud(8);
    while (txt.length > 3 && ctx.measureText(txt).width > maxW) txt = txt.slice(0, -2) + '…';
    ctx.fillText(txt, fb.x + fb.w / 2, y2);
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

// ─────────────────────────────────────────────────────────
//  APK — кнопка под «Морозом»: у игры есть APK-версия, «Скачать» отдаёт
//  файл (/download/liberty.apk, server/apk.js) и Мешок Либерти, один раз на
//  аккаунт (apkBonusClaim, server/handlers2/progression.js). См.
//  getApkBtnPos/_checkApkBtnTouch, js/input.js.
// ─────────────────────────────────────────────────────────
const APK_DOWNLOAD_PATH = '/download/liberty.apk';
// В самом приложении (WebView с меткой LibertyAndroidApp в user agent,
// android/…/MainActivity.kt) звать скачивать APK незачем.
function _inAndroidApp() { return /LibertyAndroidApp/.test(navigator.userAgent || ''); }
function _apkBtnVisible() {
  return !!player && !!player.type && !player.apkBonus && !_inAndroidApp();
}
function drawApkButton() {
  if (!_apkBtnVisible()) return;
  const ab = getApkBtnPos();
  const F = 'system-ui, -apple-system, Arial';
  const tnow = Date.now();
  ctx.save();
  // Золото, как кнопка «Скачать APK» на баннере, с бегущим бликом.
  const sweep = (Math.sin(tnow / 1300 + 1.3) + 1) / 2;
  const grad = ctx.createLinearGradient(ab.x, ab.y, ab.x + ab.w, ab.y + ab.h);
  grad.addColorStop(0, '#2a1d08');
  grad.addColorStop(Math.max(0, sweep - 0.3), '#4a3410');
  grad.addColorStop(sweep, '#d9a531');
  grad.addColorStop(Math.min(1, sweep + 0.3), '#4a3410');
  grad.addColorStop(1, '#241806');
  ctx.fillStyle = grad;
  roundRect(ctx, ab.x, ab.y, ab.w, ab.h, 9); ctx.fill();
  const pulse = 0.5 + 0.5 * Math.sin(tnow / 400);
  ctx.strokeStyle = `rgba(255,209,102,${(0.6 + 0.3 * pulse).toFixed(3)})`;
  ctx.lineWidth = 1.5;
  roundRect(ctx, ab.x, ab.y, ab.w, ab.h, 9); ctx.stroke();
  ctx.font = `bold ${hudF(11)}px ${F}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffe7a8';
  ctx.fillText('📱 ' + t('apkBtnLbl'), ab.x + ab.w / 2, ab.y + ab.h / 2, ab.w - hud(6));
  ctx.restore();
}
function openApkPanel() {
  const old = document.getElementById('apk-ov');
  if (old) old.remove();
  const bag = typeof BOX_DEF !== 'undefined' ? BOX_DEF.find(b => b.id === 'liberty_bag') : null;
  const bagIco = bag && bag.img ? `<img src="${bag.img}" alt="" width="34" height="34" style="image-rendering:pixelated">` : '🎁';
  const ov = document.createElement('div');
  ov.id = 'apk-ov';
  ov.onclick = () => ov.remove();
  ov.innerHTML = `<div class="apk-card ov-scroll" onclick="event.stopPropagation()">
    <button class="apk-x" onclick="document.getElementById('apk-ov').remove()" aria-label="✕">✕</button>
    <img class="apk-banner" src="/images/apk-banner.jpg" alt="LIBERTY MMORPG — APK">
    <div class="apk-body">
      <div class="apk-title">${t('apkTitle')}</div>
      <div class="apk-desc">${t('apkDesc')}</div>
      <ul class="apk-list"><li>${t('apkPro1')}</li><li>${t('apkPro2')}</li><li>${t('apkPro3')}</li></ul>
      <div class="apk-gift">${bagIco}<span>${t('apkGift')}</span></div>
      <div id="apk-err" class="apk-err" style="display:none"></div>
      <button id="apk-go" class="apk-go" onclick="_apkDownload()"><span class="apk-droid">🤖</span>${t('apkDownloadBtn')}</button>
      <div class="apk-note">${t('apkNote')}</div>
    </div>
  </div>`;
  document.getElementById('app').appendChild(ov);
}
// Сначала — открыть ссылку (в том же нажатии, иначе браузер и Telegram её
// заблокируют), потом — попросить мешок.
function _apkDownload() {
  const url = location.origin + APK_DOWNLOAD_PATH;
  const twa = window.Telegram && window.Telegram.WebApp;
  try {
    if (twa && twa.initData && typeof twa.openLink === 'function') twa.openLink(url);
    else { const w = window.open(url, '_blank'); if (!w) location.href = url; }
  } catch (_) { location.href = url; }
  const btn = document.getElementById('apk-go');
  if (btn) { btn.disabled = true; btn.style.opacity = '.6'; }
  if (!netApkBonusClaim() && btn) { btn.disabled = false; btn.style.opacity = '1'; }
}
function onApkBonusDone() {
  const ov = document.getElementById('apk-ov');
  if (ov) ov.remove();
  if (typeof updateInvUI === 'function') updateInvUI();
  showEventBossBanner('🎁 ' + t('apkGotMsg'), '#ffd166');
}
function onApkBonusError(msg) {
  const btn = document.getElementById('apk-go');
  if (btn) { btn.disabled = false; btn.style.opacity = '1'; }
  const e = document.getElementById('apk-err');
  if (e) { e.textContent = msg || t('apkFailMsg'); e.style.display = ''; }
  else showEventBossBanner('⚠ ' + (msg || t('apkFailMsg')), '#ff8a80');
  if (player && player.apkBonus) { const ov = document.getElementById('apk-ov'); if (ov) setTimeout(() => ov.remove(), 1800); }
}

// Снеговик для окна — тот же спрайт, что в мире (images/monsters/Snowman,
// CC0), увеличенный без сглаживания.
function _frostSnowmanImg(px) {
  return `<img class="frp-snowman" src="images/monsters/Snowman/snowman.png" alt="" width="${px}" height="${Math.round(px * 49 / 47)}">`;
}

function _frostTimerHtml() {
  const st = _frostStatus || (_frostData && _frostData.status) || {};
  const now = _frostNow();
  if (st.aliveFloor) {
    const hp = Number.isFinite(st.hp) ? `<div class="elp-timer-sub">❄ ${st.hp} / ${st.maxHp}</div>` : '';
    return `<div class="elp-timer-lbl elp-on">${t('frostAliveNow')}</div>
      <div class="frp-loc"><span class="elp-dot frp-dot"></span>${_escHtml(_frostLocName(st.aliveFloor))}</div>${hp}`;
  }
  return `<div class="elp-timer-lbl">${t('frostNoneNow')}</div>
    <div class="frp-wait">${t('frostEveryHour')}</div>`;
}

function _frostRenderTimer() {
  const el = document.getElementById('frp-timer-box');
  if (!el) return;
  el.innerHTML = _frostTimerHtml();
}

// Подпись под снежинками в строке рейтинга: у мест с ежедневной наградой —
// сколько снежинок место приносит в день (FROST_DAILY_PRIZES).
function _frostPrizeLbl(rank) {
  const n = typeof frostDailyPrize === 'function' ? frostDailyPrize(rank) : 0;
  return n ? `<span style="color:#ffd76a">${tVars('frostDailyBadge', { n })}</span>` : t('frostIceLbl');
}

function _frostRatingHtml(data) {
  const rows = (data && data.rows) || [];
  if (!rows.length) return `<div class="rating-empty">${t('frostEmpty')}</div>`;
  const myUsername = typeof netUsername !== 'undefined' ? netUsername : '';
  return rows.map((r, i) => {
    const rank = i + 1;
    const rankCls = rank === 1 ? 'rating-rank-1' : rank === 2 ? 'rating-rank-2' : rank === 3 ? 'rating-rank-3' : '';
    const medal = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : rank;
    const isMe = r.username === myUsername;
    const uname = _escHtml(r.username || '');
    const init = _escHtml((r.username || '?')[0].toUpperCase());
    return `<div class="rating-row${isMe ? ' rating-me' : ''}">
      <div class="rating-rank ${rankCls}">${medal}</div>
      <div class="rating-avatar">${init}</div>
      <div style="flex:1;min-width:0">
        <div class="rating-name">@${uname} ${classBadgeHTML(r.charClass, 18)}</div>
        <div class="rating-sub">${tVars('frostRowSub', { kills: r.kills || 0, n: r.snowmen || 0 })}</div>
      </div>
      <div class="rating-bm">
        <div class="rating-bm-val" style="color:#9fe4ff">${(r.total || 0).toLocaleString()} ❄</div>
        <div class="rating-bm-lbl">${_frostPrizeLbl(rank)}</div>
      </div>
    </div>`;
  }).join('');
}

function onFrostRatingData(data) {
  _frostData = data || null;
  if (data && data.shop !== undefined) _frostShopState = data.shop;
  if (data && data.status) onSnowmanStatus(data.status);
  if (data && data.rush) onSnowRush(data.rush);
  if (data && data.tasks) onFrostTasks(data.tasks);
  const list = document.getElementById('frost-list');
  if (list) list.innerHTML = data && data.ready === false ? `<div class="rating-empty">${t('frostNotReady')}</div>` : _frostRatingHtml(data);
  if (data && data.delivered > 0) showEventBossBanner(tVars('frostDeliveredMsg', { n: data.delivered }), '#7fd4ff');
  _frostRenderMe();
  _frostRenderShop();
}

// «В рюкзаке: N ❄ · место · всего» — N считается по рюкзаку (снежинки — обычный
// предмет), остальное — из рейтинга. Плюс недоставленные и кнопка в Кодекс.
function _frostRenderMe() {
  const me = document.getElementById('frost-me');
  if (!me) return;
  const m = (_frostData && _frostData.me) || null;
  const inBag = typeof _gemInvCount === 'function' ? _gemInvCount('snowflake') : 0;
  let html = m && m.total > 0
    ? tVars('frostMyFmt', { ice: inBag, rank: m.rank, total: m.total })
    : (inBag > 0 ? tVars('frostMyFmt', { ice: inBag, rank: '—', total: 0 }) : t('frostNoIceYet'));
  if (m && m.pending > 0) html += `<div class="frp-pending">${tVars('frostPendingFmt', { n: m.pending })}</div>`;
  if (inBag > 0) html += `<button class="frp-codex-btn" onclick="_closeFrostPanel();openCodexPanel()">${t('frostToCodexBtn')}</button>`;
  me.innerHTML = html;
}

function onFrostRatingError(msg) {
  const list = document.getElementById('frost-list');
  if (list) list.innerHTML = `<div class="rating-empty">${_escHtml(msg || t('ratingErrorToast'))}</div>`;
}

// ── Магазин снежинок (FROST_SHOP, repos/frost.js buy) ──────────────────────
let _frostShopBusy = false;
let _frostShopState = null;   // { week, limit, bought: { offerId: n } } — с сервера
// Крутка скинов — три скина баннера в ряд, средний крупнее и спереди.
const _FROST_SPIN_SKINS = ['sk_mystic', 'sk_king', 'sk_pyro'];
function _frostShopIcon(o) {
  if (o.gacha) {
    return `<span class="frs-skins">${_FROST_SPIN_SKINS.map((id, i) =>
      `<img class="frs-skin${i === 1 ? ' mid' : ''}" src="/images/skins/${id}/icon.png?v=3" alt="">`).join('')}</span>`;
  }
  if (o.item) {
    const d = typeof _anyItemDef === 'function' ? _anyItemDef(o.item) : null;
    if (d && d.img) return `<img class="frs-img" src="${d.img}" alt="">`;
  }
  if (o.bonusSP) return '<span class="frs-emo">⭐</span>';
  return '<span class="frs-emo">🎁</span>';
}
function _frostShopName(o) {
  const key = { frost_hero: 'frostShopHero', frost_sp: 'frostShopSp', frost_spin: 'frostShopSpin', frost_bag: 'frostShopBag' }[o.id];
  return key ? t(key) : o.name;
}
function _frostShopLeft(o) {
  const st = _frostShopState;
  const limit = st ? st.limit : (typeof FROST_SHOP_WEEK_LIMIT !== 'undefined' ? FROST_SHOP_WEEK_LIMIT : 2);
  const bought = st && st.bought ? Number(st.bought[o.id] || 0) : 0;
  return { left: Math.max(0, limit - bought), limit, known: !!st };
}
function _frostShopHtml() {
  if (typeof FROST_SHOP === 'undefined') return '';
  const have = typeof _gemInvCount === 'function' ? _gemInvCount('snowflake') : 0;
  const cards = FROST_SHOP.map(o => {
    const { left, limit, known } = _frostShopLeft(o);
    const can = known && left > 0 && have >= o.price && !_frostShopBusy;
    const lim = known ? tVars('frostShopLeftFmt', { n: left, max: limit }) : '…';
    return `<div class="frs-card${known && left <= 0 ? ' out' : ''}">
      <div class="frs-ico">${_frostShopIcon(o)}</div>
      <div class="frs-name">${_escHtml(_frostShopName(o))}</div>
      <div class="frs-lim${known && left <= 0 ? ' out' : ''}">${lim}</div>
      <div class="frs-btns"><button class="frs-btn" ${can ? '' : 'disabled'}
        onclick="frostShopBuy('${o.id}', 1)">${known && left <= 0 ? t('frostShopSoldOut') : o.price + ' ❄'}</button></div>
    </div>`;
  }).join('');
  return `<div class="frs-have">${tVars('frostShopHaveFmt', { n: have })}<span class="frs-reset">${t('frostShopWeekNote')}</span></div><div class="frs-grid">${cards}</div>`;
}
function _frostRenderShop() {
  const el = document.getElementById('frost-shop');
  if (el) el.innerHTML = _frostShopHtml();
}
async function frostShopBuy(id, qty) {
  const o = typeof frostShopOffer === 'function' ? frostShopOffer(id) : null;
  if (!o || _frostShopBusy || _frostShopLeft(o).left < qty) return;
  const cost = o.price * qty;
  if (!await gameConfirm(tVars('frostShopConfirmFmt', { what: _frostShopName(o), n: qty, cost }))) return;
  _frostShopBusy = true; _frostRenderShop();
  netFrostShopBuy(id, qty);
  // Ответа нет (обрыв) — кнопки не должны остаться выключенными навсегда.
  setTimeout(() => { if (_frostShopBusy) { _frostShopBusy = false; _frostRenderShop(); } }, 8000);
}
function onFrostShopResult(d) {
  _frostShopBusy = false;
  if (d.shop) _frostShopState = d.shop;
  const o = typeof frostShopOffer === 'function' ? frostShopOffer(d.offerId) : null;
  // Крутка показывает выпавшие скины своим окном (gachaResult, js/skins.js) —
  // поднимаем его над окном «Мороз».
  if (d.gacha) {
    const ov = document.getElementById('skn-result-ov');
    if (ov) { ov.classList.add('frs-over'); document.body.appendChild(ov); }
  } else if (o) {
    showEventBossBanner(tVars('frostShopBoughtFmt', { what: _frostShopName(o), n: d.qty }), '#7fd4ff');
  }
  // Рюкзак (inventorySync) приходит раньше этого ответа — числа уже свежие.
  _frostRenderShop(); _frostRenderMe();
}
function onFrostShopError(msg) {
  _frostShopBusy = false; _frostRenderShop();
  showEventBossBanner('⚠ ' + (msg || t('frostShopFailed')), '#ff8a80');
}

// ─────────────────────────────────────────────────────────
//  СНЕГОВИКИ — ежедневное событие (server/game/snowrush.js): в 16:00 МСК
//  SNOW_RUSH_COUNT снеговиков на Локации 1 ур. на 5 минут, счёт — добитые.
//  Пока идёт — плашка сверху: таймер, свой счёт, лидер. Подробно — в окне
//  «Мороз» (раздел «Снеговики»).
// ─────────────────────────────────────────────────────────
let _snowRush = null;        // { active, endsAt | nextAt, top, floor, finished }
let _snowRushMine = 0;
let _snowRushSkew = 0;
function _srNow() { return Date.now() + _snowRushSkew; }
function _srFmt(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
}

function onSnowRush(st) {
  if (Number.isFinite(st.now)) _snowRushSkew = st.now - Date.now();
  const wasActive = !!(_snowRush && _snowRush.active);
  _snowRush = st;
  if (st.active && !wasActive) {
    _snowRushMine = 0;
    if (typeof showEventBossBanner === 'function') showEventBossBanner(tVars('snowRushStartMsg', { n: SNOW_RUSH_COUNT }), '#7fd4ff');
  }
  if (st.finished && Array.isArray(st.top)) {
    const lead = st.top[0];
    if (typeof showEventBossBanner === 'function') {
      showEventBossBanner(lead ? tVars('snowRushEndMsg', { name: lead.name || '?', n: lead.kills, mine: _snowRushMine })
        : t('snowRushEndNone'), '#7fd4ff');
    }
  }
  _srRenderBox();
  if (typeof _eventsPanelOpen === 'function' && _eventsPanelOpen()) _renderEventsBody();
}

function onSnowRushKill({ kills }) {
  _snowRushMine = kills || 0;
  if (player && typeof dmgNum === 'function') dmgNum(player.x, player.y - 60, `☃ ${_snowRushMine}`, '#9fe4ff', 20);
}

// Плашка сверху по центру, только пока событие идёт.
function drawSnowRushHud() {
  const st = _snowRush;
  if (!st || !st.active || !player || !player.type) return;
  const left = st.endsAt - _srNow();
  if (left <= 0) return;
  const F = 'system-ui, -apple-system, Arial';
  const w = hud(210), h = hud(40);
  const x = (W - w) / 2, y = hud(130);
  const pulse = 0.5 + 0.5 * Math.sin(Date.now() / 300);
  ctx.save();
  ctx.fillStyle = 'rgba(8,24,38,.86)';
  roundRect(ctx, x, y, w, h, 10); ctx.fill();
  ctx.strokeStyle = `rgba(150,220,255,${(0.5 + 0.4 * pulse).toFixed(3)})`; ctx.lineWidth = 1.5;
  roundRect(ctx, x, y, w, h, 10); ctx.stroke();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `bold ${hudF(12)}px ${F}`; ctx.fillStyle = '#e4f6ff';
  ctx.fillText(`☃ ${t('snowRushTitle')} · ${_srFmt(left)} · ${tVars('snowRushMineFmt', { n: _snowRushMine })}`, x + w / 2, y + h * 0.33, w - hud(8));
  const lead = st.top && st.top[0];
  ctx.font = `${hudF(10)}px ${F}`; ctx.fillStyle = '#9fe4ff';
  ctx.fillText(lead ? tVars('snowRushLeadFmt', { name: lead.name || '?', n: lead.kills }) : t('snowRushWhere'), x + w / 2, y + h * 0.72, w - hud(8));
  ctx.restore();
}

function _srBoxHtml() {
  const st = _snowRush;
  const now = _srNow();
  const head = `<div class="frp-sr-sub">${tVars('snowRushRuleFmt', { n: SNOW_RUSH_COUNT, hp: SNOW_RUSH_HP })}</div>`;
  if (!st) return head;
  let body;
  if (st.active) {
    const rows = (st.top || []).map((r, i) => `<div class="frp-sr-row"><span>${i + 1}. ${_escHtml(r.name || '?')}</span><b>${r.kills} ☃</b></div>`).join('');
    body = `<div class="frp-sr-live">● ${t('snowRushLive')} · ${_srFmt(st.endsAt - now)} · ${tVars('snowRushMineFmt', { n: _snowRushMine })}</div>${rows}`;
  } else {
    body = `<div class="frp-sr-next">${tVars('snowRushNextFmt', { t: _srFmt((st.nextAt || now) - now) })}</div>`;
  }
  const prizes = (typeof SNOW_RUSH_PRIZES !== 'undefined' ? SNOW_RUSH_PRIZES : []).map(p =>
    `<span class="elp-chip frp-chip">${p.from === p.to ? p.from : p.from + '–' + p.to}: ${p.qty} ❄</span>`).join('')
    + `<span class="elp-chip frp-chip">${t('snowRushOthers')}: ${SNOW_RUSH_PARTICIPANT} ❄</span>`;
  return head + body + `<div class="elp-chips" style="margin-top:6px">${prizes}</div>`;
}
function _srRenderBox() {
  const el = document.getElementById('frost-rush');
  if (el) el.innerHTML = _srBoxHtml();
}

// ── Задания «Мороза»: ежедневные и еженедельные (repos/frosttasks.js) ──────
// Ежедневные отмечаются сами (чат LIBERTY 🗽, стикер, вещь в чате) — здесь
// кнопка «Забрать». Еженедельные — ссылка на комментарий, проверяет админ.
let _frostTasks = null;      // [{ id, kind, reward, status, url }]
let _ftBusy = {};            // id → true, пока ждём ответа
let _ftPhoto = {};           // id → data URL сжатого скриншота комментария
let _ftRefAsked = false;     // ссылку на игру (реферальную) уже запросили
function _ftCopyLink(btn) {
  const link = window._refLink || '';
  if (!link || !navigator.clipboard) return;
  navigator.clipboard.writeText(link).then(() => {
    if (btn) { const old = btn.textContent; btn.textContent = t('copiedLbl'); setTimeout(() => { btn.textContent = old; }, 2000); }
  }).catch(() => {});
}
const _FT_ICO = { tg_msg: '💬', sticker: '😺', show_item: '🗡', cm_x: '𝕏', cm_yt: '▶️', cm_fb: 'f', cm_tg: '✈️', buy_lib: '🎭', buy_gram: '💎', gram10: '🎁', buy_snow: '❄️' };
function _ftList() {
  if (_frostTasks) return _frostTasks;
  return FROST_TASKS.filter(d => !d.retired).map(d => ({ id: d.id, kind: d.kind, reward: d.reward, status: null, url: null, target: d.target, progress: 0, skin: !!d.skin }));
}
function _ftRowHtml(x) {
  const ico = `<span class="frp-ft-ico">${_FT_ICO[x.id] || '❄'}</span>`;
  const name = `<div class="frp-ft-name">${t('ft_' + x.id)}</div>`;
  const rew = `<span class="frp-ft-rew">+${x.reward} ❄${x.skin ? ' +🎭' : ''}</span>`;
  const busy = !!_ftBusy[x.id];
  let right = '', extra = '';
  if (x.target && x.status !== 'claimed' && x.status !== 'done') {
    const pr = Math.min(x.target, x.progress || 0);
    right = `<span class="frp-ft-st">${pr}/${x.target}</span>`;
    extra = `<div class="frp-ft-bar"><i style="width:${Math.round(pr / x.target * 100)}%"></i></div>`
      + (x.skin ? `<div class="frp-ft-note">${t('ftSkinNote')}</div>` : '');
  } else if (x.kind === 'daily' || x.target) {
    if (x.status === 'claimed') right = `<span class="frp-ft-st ok">✅</span>`;
    else if (x.status === 'done') right = `<button class="frp-codex-btn frp-ft-btn" ${busy ? 'disabled' : ''} onclick="_ftClaim('${x.id}')">${busy ? '…' : t('ftClaim')}</button>`;
    else right = `<span class="frp-ft-st">${t('ftTodo')}</span>`;
  } else {
    if (x.status === 'approved') right = `<span class="frp-ft-st ok">✅</span>`;
    else if (x.status === 'pending') right = `<span class="frp-ft-st wait">⏳ ${t('ftPending')}</span>`;
    else {
      if (x.status === 'rejected') extra += `<div class="frp-sp-no">🚫 ${t('snowProofRejected')}</div>`;
      const def = FROST_TASKS.find(d => d.id === x.id) || { hosts: [] };
      const ph = _ftPhoto[x.id];
      extra += `<div class="frp-ft-form"><input id="ft-url-${x.id}" class="frp-sp-input" type="url" inputmode="url" maxlength="${FROST_TASK_URL_MAX}"
          placeholder="https://${def.hosts[0] || ''}/…" autocomplete="off" onkeydown="if(event.key==='Enter')_ftSend('${x.id}')"></div>
        <div class="frp-ft-form frp-ft-photo">
          <button class="frp-codex-btn frp-ft-attach${ph ? ' has' : ''}" ${busy ? 'disabled' : ''} onclick="document.getElementById('ft-file-${x.id}').click()">${ph ? `<img src="${ph}" alt="">✓ ${t('ftPhotoChange')}` : `📎 ${t('ftPhotoAttach')}`}</button>
          <input id="ft-file-${x.id}" type="file" accept="image/*" style="display:none" onchange="_ftPickPhoto('${x.id}', this)">
          <button class="frp-codex-btn" ${busy ? 'disabled' : ''} onclick="_ftSend('${x.id}')">📨 ${busy ? '…' : t('ftSendBoth')}</button></div>`;
    }
  }
  return `<div class="frp-ft-row"><div class="frp-ft-top">${ico}${name}${rew}${right}</div>${extra}</div>`;
}
function _ftHtml(kind) {
  const list = _ftList().filter(x => x.kind === kind);
  const desc = kind === 'daily' ? t('ftDailyDesc') : t('ftWeeklyDesc');
  // Условия еженедельных — списком: по ним админ и принимает заявку.
  // Ссылка на игру для комментария — своя реферальная (та же, что в
  // Профиле → Друзья): приходит с getReferrals, запрашиваем, если её ещё нет.
  let gameLink = '';
  if (kind === 'weekly') {
    const link = window._refLink || '';
    if (!link && typeof netGetReferrals === 'function' && !_ftRefAsked) { _ftRefAsked = true; netGetReferrals(); }
    gameLink = `<div class="frp-ft-link"><span>${t('ftGameLinkLbl')}</span>
      <code id="ft-game-link">${link ? _escHtml(link) : t('questLoading')}</code>
      ${link ? `<button class="frp-ft-copy" onclick="_ftCopyLink(this)">${t('copyBtn')}</button>` : ''}</div>`;
  }
  const rules = kind === 'weekly'
    ? `<div class="frp-ft-rules"><b>${t('ftRulesHdr')}</b><ul>${['ftRule1', 'ftRule2', 'ftRule3', 'ftRule4'].map(k => `<li>${t(k)}</li>`).join('')}</ul>${gameLink}</div>`
    : '';
  return `<div class="frp-sp-desc">${desc}</div>` + rules + list.map(_ftRowHtml).join('');
}
function _ftRender() {
  const kept = {};
  document.querySelectorAll('[id^="ft-url-"]').forEach(el => { if (el.value) kept[el.id] = el.value; });
  const d = document.getElementById('frost-daily'), w = document.getElementById('frost-weekly');
  if (d) d.innerHTML = _ftHtml('daily');
  if (w) w.innerHTML = _ftHtml('weekly');
  for (const id in kept) { const el = document.getElementById(id); if (el) el.value = kept[id]; }
  _ftBadge();
}
function _ftSetBusy(id, on) {
  if (on) { _ftBusy[id] = true; setTimeout(() => { if (_ftBusy[id]) { delete _ftBusy[id]; _ftRender(); } }, 10000); }
  else delete _ftBusy[id];
  _ftRender();
}
function _ftClaim(id) {
  if (_ftBusy[id] || !netFrostTaskClaim(id)) return;
  _ftSetBusy(id, true);
}
function _ftSend(id) {
  if (_ftBusy[id]) return;
  const inp = document.getElementById('ft-url-' + id);
  const url = inp ? inp.value.trim() : '';
  const def = FROST_TASKS.find(d => d.id === id);
  if (!def || !frostTaskUrlOk(id, url) || url.length > FROST_TASK_URL_MAX) {
    showEventBossBanner('⚠ ' + tVars('ftBadUrl', { hosts: def ? def.hosts.join(', ') : '' }), '#ff8a80'); return;
  }
  if (!_ftPhoto[id]) { showEventBossBanner('⚠ ' + t('ftNeedPhoto'), '#ff8a80'); return; }
  if (!netFrostTaskLink(id, url, _ftPhoto[id])) return;
  _ftSetBusy(id, true);
}
// Скриншот комментария: сжать до JPEG, чтобы пролезть в сокет
// (FROST_TASK_PHOTO_MAX). Держится до отправки или перезагрузки.
function _ftPickPhoto(id, input) {
  const f = input && input.files && input.files[0];
  if (input) input.value = '';
  if (!f) return;
  if (!/^image\//.test(f.type)) { showEventBossBanner('⚠ ' + t('snowProofBadFile'), '#ff8a80'); return; }
  const img = new Image();
  const url = URL.createObjectURL(f);
  img.onload = () => {
    URL.revokeObjectURL(url);
    let side = 1400, q = 0.82, data = '';
    for (let i = 0; i < 8; i++) {
      const k = Math.min(1, side / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(img.width * k)); cv.height = Math.max(1, Math.round(img.height * k));
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      data = cv.toDataURL('image/jpeg', q);
      if ((data.length - 23) * 0.75 <= FROST_TASK_PHOTO_MAX * 0.95) break;
      side = Math.round(side * 0.8); q = Math.max(0.5, q - 0.06);
    }
    _ftPhoto[id] = data;
    _ftRender();
  };
  img.onerror = () => { URL.revokeObjectURL(url); showEventBossBanner('⚠ ' + t('snowProofBadFile'), '#ff8a80'); };
  img.src = url;
}
function onFrostTasks(st) {
  if (st && Array.isArray(st.tasks) && st.tasks.length) _frostTasks = st.tasks;
  _ftRender();
}
function onFrostTaskDone({ taskId, qty, pending, skin, tasks }) {
  delete _ftBusy[taskId]; onFrostTasks(tasks);
  let msg = tVars(pending > 0 ? 'snowProofOkFullMsg' : 'snowProofOkMsg', { n: qty });
  if (skin) { const sk = typeof skinById === 'function' ? skinById(skin.skinId) : null; msg += ' · 🎭 ' + (sk ? sk.name : skin.skinId); }
  showEventBossBanner(msg, '#7fd4ff');
  if (typeof _frostRenderMe === 'function') _frostRenderMe();
}
function onFrostTaskSent({ taskId, tasks }) {
  delete _ftBusy[taskId]; delete _ftPhoto[taskId]; onFrostTasks(tasks);
  showEventBossBanner('🔗 ' + t('snowProofSentMsg'), '#7fd4ff');
}
function onFrostTaskError(msg) {
  _ftBusy = {}; _ftRender();
  showEventBossBanner('⚠ ' + (msg || t('snowProofFailed')), '#ff8a80');
}
function onFrostTaskReady({ taskId }) {
  if (_frostTasks) { const x = _frostTasks.find(y => y.id === taskId); if (x && (!x.status || x.status === 'open')) { x.status = 'done'; if (x.target) x.progress = x.target; } _ftRender(); }
  showEventBossBanner('❄ ' + tVars('ftReadyMsg', { name: t('ft_' + taskId) }), '#7fd4ff');
}
function onSnowProofDecided({ taskId, approved, qty, pending }) {
  if (_frostTasks) { const x = _frostTasks.find(y => y.id === taskId); if (x) x.status = approved ? 'approved' : 'rejected'; }
  _ftRender();
  showEventBossBanner(approved ? tVars(pending > 0 ? 'snowProofOkFullMsg' : 'snowProofOkMsg', { n: qty }) : t('snowProofNoMsg'), approved ? '#7fd4ff' : '#ff8a80');
  if (approved && typeof _frostRenderMe === 'function') _frostRenderMe();
}

function _closeFrostPanel() {
  const ov = document.getElementById('frost-ov');
  if (ov) ov.remove();
  if (_frostTick) { clearInterval(_frostTick); _frostTick = null; }
}

// Вкладки окна «Мороз»: сам мороз (снеговик, событие, магазин, рейтинг) и
// «Задания» (ежедневные и еженедельные). Выбор помнится до перезагрузки.
let _frostTab = 'main';
function _frostSetTab(tab) {
  _frostTab = tab === 'tasks' ? 'tasks' : 'main';
  for (const k of ['main', 'tasks']) {
    const pane = document.getElementById('frp-tab-' + k), btn = document.getElementById('frp-tab-btn-' + k);
    if (pane) pane.style.display = k === _frostTab ? '' : 'none';
    if (btn) btn.classList.toggle('on', k === _frostTab);
  }
}
// Сколько наград ждёт «Забрать» — цифра на вкладке «Задания».
function _ftBadge() {
  const el = document.getElementById('frp-tab-badge');
  if (!el) return;
  const n = _ftList().filter(x => x.status === 'done').length;
  el.textContent = n ? String(n) : '';
  el.style.display = n ? '' : 'none';
}
function openFrostPanel() {
  _closeFrostPanel();
  const ov = document.createElement('div');
  ov.id = 'frost-ov';
  ov.className = 'elp-ov';
  ov.onclick = _closeFrostPanel;
  const rewards = [
    { ico: '<img class="frp-rew-img" src="images/material/snowflake.png" alt="">', val: `+${SNOWMAN_ICE_HIT}`, lbl: t('frostRewHit') },
    { ico: '🏆', val: `+${SNOWMAN_ICE_KILL}`, lbl: t('frostRewKill') },
    { ico: '❤️', val: SNOWMAN_HP.toLocaleString('ru-RU'), lbl: t('frostRewHp') },
    { ico: '⚔️', val: '1', lbl: t('frostRewDmg') },
  ].map(r => `<div class="elp-rew frp-rew"><span class="elp-rew-emo">${r.ico}</span><div class="elp-rew-val">${r.val}</div><div class="elp-rew-lbl">${r.lbl}</div></div>`).join('');
  const locs = ['left', 'top', 'bottom', 'farmZone', 'farmHigh'].map(_frostLocName).map(l => `<span class="elp-chip frp-chip">${_escHtml(l)}</span>`).join('');
  ov.innerHTML = `<div class="elp-card frp-card" onclick="event.stopPropagation()">
    <button class="elp-x" onclick="_closeFrostPanel()">✕</button>
    <div class="elp-scroll ov-scroll">
      <div class="elp-hero">
        <div class="elp-hero-aura frp-aura"></div>
        ${_frostSnowmanImg(110)}
        <div class="elp-title frp-title">${t('frostTitle')}</div>
        <div id="frp-timer-box" class="elp-timer-box frp-timer-box">${_frostTimerHtml()}</div>
      </div>

      <div id="frost-me" class="elp-me frp-me">…</div>

      <div class="frp-tabs">
        <button id="frp-tab-btn-main" class="frp-tab${_frostTab === 'main' ? ' on' : ''}" onclick="_frostSetTab('main')">❄ ${t('frostTitle')}</button>
        <button id="frp-tab-btn-tasks" class="frp-tab${_frostTab === 'tasks' ? ' on' : ''}" onclick="_frostSetTab('tasks')">📋 ${t('ftTabTasks')}<span id="frp-tab-badge" class="frp-tab-badge"></span></button>
      </div>

      <div id="frp-tab-tasks" style="${_frostTab === 'tasks' ? '' : 'display:none'}">
      <div class="elp-sec-hdr frp-hdr">📅 ${t('ftDailyHdr')}</div>
      <div id="frost-daily" class="frp-sp">${_ftHtml('daily')}</div>

      <div class="elp-sec-hdr frp-hdr">🗓 ${t('ftWeeklyHdr')}</div>
      <div id="frost-weekly" class="frp-sp">${_ftHtml('weekly')}</div>
      </div>

      <div id="frp-tab-main" style="${_frostTab === 'main' ? '' : 'display:none'}">

      <div class="elp-sec-hdr frp-hdr">${t('frostShopHdr')}</div>
      <div id="frost-shop">${_frostShopHtml()}</div>

      <div class="elp-sec-hdr frp-hdr">${t('frostRewardsHdr')}</div>
      <div class="elp-rews">${rewards}</div>

      <div class="elp-sec-hdr frp-hdr">${t('eliteWhereHdr')}</div>
      <div class="elp-chips">${locs}</div>

      <div class="elp-sec-hdr frp-hdr">${t('eliteRulesHdr')}</div>
      <ul class="elp-rules frp-rules">
        <li>${t('frostRule1')}</li><li>${t('frostRule2')}</li><li>${t('frostRule3')}</li><li>${t('frostRule4')}</li><li>${t('frostRuleDaily')}</li>
      </ul>

      <div class="elp-sec-hdr frp-hdr">${t('frostRatingHdr')}</div>
      <div class="frp-rating-note">${t('frostRatingNote')}</div>
      <div id="frost-list"><div class="rating-loading">${t('questLoading')}</div></div>
      </div>
    </div>
  </div>`;
  document.body.appendChild(ov);
  _ftBadge();
  if (_frostData) onFrostRatingData(_frostData);
  // Таймер — каждую секунду; данные (здоровье снеговика, рейтинг) — раз в 20 с.
  let n = 0;
  _frostTick = setInterval(() => {
    _frostRenderTimer();
    _srRenderBox();
    if (++n % 20 === 0 && typeof netFrostRating === 'function') netFrostRating();
  }, 1000);
  if (typeof netFrostRating === 'function') netFrostRating();
}

// Одна строка списка награды — значок, что это и сколько. Общая для «Набора
// новичка» и «Письма»: список у них разный, а вид строки один.
function _bonusItemRow(icon, label, qty) {
  return `<div class="vip-ri"><span class="vip-ri-img" style="display:inline-flex;align-items:center;justify-content:center">${icon}</span><span class="vip-ri-label">${label}${qty ? ` <b style="color:#ffe0a3">×${qty}</b>` : ''}</span></div>`;
}

function openStarterBonusPanel() {
  if (!_starterBonusAvailable()) return;
  const existing = document.getElementById('starter-bonus-ov');
  if (existing) existing.remove();

  const gearRows = _starterBonusGear()
    .map(it => _bonusItemRow(_itemIcon(it, 16), it.name, 1)).join('');
  const bpRows = ITEM_DEF.filter(d => d.slot === 'buff_potion')
    .map(bp => _bonusItemRow(_itemIcon(bp, 16), bp.name, STARTER_BONUS.buffPotions)).join('');
  const hpDef = ITEM_DEF.find(d => d.id === STARTER_BONUS.hpPotionId);
  const hpRow = hpDef ? _bonusItemRow(_itemIcon(hpDef, 16), hpDef.name, STARTER_BONUS.hpPotions) : '';
  // Не строка списка, а отдельная строка под ним: это не предмет в
  // инвентаре, а бафф, который активируется сам (см. NEWBIE_BUFF,
  // shared/definitions.js, и claimStarterBonus, server/db/repos/shop.js).
  //
  // Только для аккаунтов моложе NEWBIE_BUFF_LAUNCH_AT — player.newbieEligible
  // приходит с сервером (savedView, server/session.js) и отражает ровно то,
  // что claimStarterBonus решит по created_at. Показать строку старому
  // аккаунту значило бы обещать бафф, которого сервер не выдаст.
  const buffLine = player.newbieEligible ? tVars('starterBonusBuffFmt', {
    xp: STARTER_BONUS.buff.xpMult, atk: STARTER_BONUS.buff.atkMult, def: STARTER_BONUS.buff.defMult,
    days: Math.round(STARTER_BONUS.buff.dur / 86400),
  }) : '';

  const ov = document.createElement('div');
  ov.id = 'starter-bonus-ov';
  ov.onclick = () => ov.remove();
  ov.style.cssText = 'position:fixed;inset:0;z-index:240;background:rgba(0,0,0,.75);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:20px;';
  ov.innerHTML = `<div class="ov-scroll" onclick="event.stopPropagation()" style="width:100%;max-width:340px;max-height:82vh;overflow:auto;background:#181119;border-radius:16px;border:1px solid rgba(240,180,74,.22);padding:20px 18px;">
    <div style="font-size:16px;font-weight:800;color:#f0b44a;margin-bottom:6px">${t('starterBonusTitle')}</div>
    <div style="font-size:12.5px;color:#b19f7b;line-height:1.5;margin-bottom:12px">${t('starterBonusDesc')}</div>
    <div class="vip-items-row">${gearRows}${bpRows}${hpRow}</div>
    ${buffLine ? `<div style="font-size:12.5px;color:#f0b44a;font-weight:700;margin-top:10px">${buffLine}</div>` : ''}
    <div id="starter-bonus-err" style="display:none;font-size:12.5px;color:#f88;margin-top:10px"></div>
    <div style="display:flex;gap:10px;margin-top:16px">
      <button onclick="document.getElementById('starter-bonus-ov').remove()" style="
        flex:1;padding:11px;border:none;border-radius:10px;background:rgba(216,207,190,.07);
        color:#5797c4;font-size:14px;font-weight:600;cursor:pointer">${t('cancelBtn')}</button>
      <button id="starter-bonus-go" onclick="_confirmStarterBonus()" style="
        flex:1;padding:11px;border:none;border-radius:10px;
        background:linear-gradient(135deg,#49324b,#5b3f5e);color:#ffe0a3;
        font-size:14px;font-weight:700;cursor:pointer">${t('starterBonusClaimBtn')}</button>
    </div>
  </div>`;
  document.getElementById('app').appendChild(ov);
}

// Disabled while the request is out, so a double tap cannot fire a second
// claim the server would only refuse anyway.
function _confirmStarterBonus() {
  const btn = document.getElementById('starter-bonus-go');
  if (btn) { btn.disabled = true; btn.style.opacity = '.55'; btn.textContent = '…'; }
  if (typeof netStarterBonusClaim === 'function') netStarterBonusClaim();
}

function onStarterBonusDone() {
  const ov = document.getElementById('starter-bonus-ov');
  if (ov) ov.remove();
  if (typeof updateInvUI === 'function') updateInvUI();
  if (typeof updateProfileUI === 'function') updateProfileUI();
  if (player) dmgNum(player.x, player.y - 30, t('starterBonusDoneToast'), '#f0b44a');
}

// Shown inside the panel rather than as a floating number: every refusal here
// is something the player can act on (make inventory room, wait a second),
// and the panel is what they are looking at.
function onStarterBonusError(msg) {
  const box = document.getElementById('starter-bonus-err');
  const btn = document.getElementById('starter-bonus-go');
  if (btn) { btn.disabled = false; btn.style.opacity = '1'; btn.textContent = t('starterBonusClaimBtn'); }
  if (box) { box.style.display = 'block'; box.textContent = msg || 'Ошибка'; }
  else if (player) dmgNum(player.x, player.y - 30, msg || 'Ошибка', '#f88');
}

// ─────────────────────────────────────────────────────────
//  TARGET FRAME
// ─────────────────────────────────────────────────────────
function drawTargetFrame() {
  if (!targetId || !player) return;
  const isOnline = !!(socket?.connected);

  let name, hp, maxHp, color, cp = null, maxCp = 0;
  if (targetIsPlayer && isOnline) {
    const op = otherPlayers.get(targetId);
    if (!op) return;
    name = op.username || '?';
    hp = op.hp || 0; maxHp = op.maxHp || 1; color = '#f17e8b';
    // Известно только по нашим попаданиям (pvpHit), и через CP_REGEN_DELAY_MS
    // без ударов сервер начинает его восстанавливать — дальше число устарело.
    if (op.maxCp > 0 && Date.now() - (op._cpAt || 0) < CP_REGEN_DELAY_MS) { cp = op.cp; maxCp = op.maxCp; }
  } else {
    const e = serverEnemiesMap.get(targetId);
    if (!e) return;
    name = e.name || '?';
    hp = Math.max(0, e.hp || 0); maxHp = e.maxHp || 1; color = e.color || '#e69419';
  }

  const bw = 168, bh = 44;
  // Centred, unless that would run under the minimap plate hanging over the
  // world on a narrow screen — then it slides left to clear it.
  const _mpx = hudMiniMapRect().x;
  const bx = Math.min(W / 2 - bw / 2, _mpx - 6 - bw);
  const by = HEADER_H + 6;
  const F = 'system-ui, -apple-system, Arial';
  const pct = Math.max(0, Math.min(1, hp / maxHp));

  ctx.save();

  // Same plate as the rest of the HUD, framed in the target's own colour so a
  // player target still reads differently from a monster at a glance.
  _hudPanel(bx, by, bw, bh, 10, 'rgba(226,96,112,0.55)');

  drawIconCtx(ctx, 'crosshair', bx + hud(15), by + hud(12), hud(11), color);
  ctx.font = `bold ${hudF(10.5)}px ${F}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(name.slice(0, 16), bx + 25, by + 12);

  _hudBar(bx + 9, by + 22, bw - 18, 12, pct,
    pct > 0.5 ? '#7a1b26' : '#7a1b26', pct > 0.5 ? '#e0475b' : '#e0475b',
    Math.ceil(hp) + ' / ' + maxHp);
  if (maxCp > 0) {
    _hudBar(bx + 9, by + 36, bw - 18, 5, Math.max(0, Math.min(1, cp / maxCp)), '#8a6a10', '#f2d23c', null);
  }

  ctx.restore();
}

// ─────────────────────────────────────────────────────────
//  ATTACK BUTTON (manual)
// ─────────────────────────────────────────────────────────
function drawAttackButton() {
  if (!player) return;
  if (!_uiBtnGrads) _buildUiBtnGrads();
  const ab = _uiBtnGrads.atkBtn;
  const hasTarget = !!targetId;
  const animBusy = (player.atkAnimTimer || 0) > 0;
  const ready = (player.atkTimer || 0) <= 0 && !animBusy;

  ctx.save();
  // Большая кнопка удара «Пепельного края»: толстое золотое кольцо и мягкое
  // золотое свечение; цель в радиусе — свечение ярче.
  _aeBtn(ab.x, ab.y, ab.r, autoAttackMode ? '#8a6a2f' : '#e2b75e', 2.5,
    autoAttackMode ? null : (hasTarget && ready ? 'rgba(255,190,90,0.75)' : 'rgba(226,183,94,0.3)'));
  if (animBusy && player.castDuration > 0) _aeCdSweep(ab.x, ab.y, ab.r - 2.5, (player.atkAnimTimer || 0) / player.castDuration * 0.6);

  ctx.globalAlpha = autoAttackMode ? 0.55 : (animBusy ? 0.7 : 1);
  const iconColor = hasTarget && ready ? '#ffe2a8' : (autoAttackMode ? '#a99c88' : '#f1e8d3');
  drawIconCtx(ctx, 'sword', ab.x, ab.y, Math.round(ab.r * 0.87), iconColor);

  ctx.globalAlpha = 1;
  ctx.restore();
}

// ─────────────────────────────────────────────────────────
//  AUTO / MANUAL TOGGLE
// ─────────────────────────────────────────────────────────
function drawAutoToggle() {
  if (!player) return;
  if (!_uiBtnGrads) _buildUiBtnGrads();
  const ab = _uiBtnGrads.autoBtn;
  const F = 'system-ui, -apple-system, Arial';
  const cx = ab.x + ab.w / 2, cy = ab.y + ab.h / 2, r = ab.w / 2;
  ctx.save();
  _aeBtn(cx, cy, r, autoAttackMode ? '#74c15c' : '#43363f', 1.5, autoAttackMode ? 'rgba(116,193,92,0.45)' : null);

  // 8 was sized for the chip's old fixed 15px (base, pre-hud()) radius; the
  // button is now the potion button's size (POTION_R's own base of 26)
  // instead, so the label scales by that same 26/15 ratio in base units
  // before hudF() applies HUD_SCALE — applying HUD_SCALE to `r` itself here
  // would double-scale it, since r (ab.w/2) has already been through hud().
  ctx.font = `bold ${hudF(8 * 26 / 15)}px ${F}`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = autoAttackMode ? '#a8e08a' : '#e2b75e';
  ctx.fillText(autoAttackMode ? t('autoModeAbbrev') : t('manualModeAbbrev'), cx, cy + 0.5);
  ctx.restore();
}

// ─────────────────────────────────────────────────────────
//  PARTY BUTTON (invite / leave)
// ─────────────────────────────────────────────────────────
function drawPartyButton() {
  if (!player) return;
  const canInvite = targetIsPlayer && !!targetId;
  if (!canInvite) return;

  if (!_uiBtnGrads) _buildUiBtnGrads();
  const pb = _uiBtnGrads.ptyBtn;
  const F = 'system-ui, -apple-system, Arial';
  ctx.save();

  ctx.fillStyle = _uiBtnGrads.ptg0;
  roundRect(ctx, pb.x, pb.y, pb.w, pb.h, 9); ctx.fill();

  ctx.strokeStyle = 'rgba(127,181,79,0.8)';
  ctx.lineWidth = 1.5;
  roundRect(ctx, pb.x, pb.y, pb.w, pb.h, 9); ctx.stroke();

  drawIconCtx(ctx, 'party', pb.x + hud(14), pb.y + pb.h / 2, hud(12), '#90d653');
  ctx.font = `bold ${hudF(10)}px ${F}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#90d653';
  ctx.fillText(t('partyInviteBtnLbl'), pb.x + 23, pb.y + pb.h / 2);

  // Инфо — view this target's stats/equipment (works on anyone targeted,
  // not just someone who invited you; see showPeerProfileModal, js/ui.js)
  const ib = getPartyInfoBtnPos();
  ctx.fillStyle = _uiBtnGrads.ptg0;
  roundRect(ctx, ib.x, ib.y, ib.w, ib.h, 9); ctx.fill();
  ctx.strokeStyle = 'rgba(127,181,79,0.8)'; ctx.lineWidth = 1.5;
  roundRect(ctx, ib.x, ib.y, ib.w, ib.h, 9); ctx.stroke();
  ctx.font = `bold ${hudF(10)}px ${F}`; ctx.textAlign = 'center';
  ctx.fillStyle = '#90d653';
  ctx.fillText(t('partyInfoBtnLbl'), ib.x + ib.w / 2, ib.y + ib.h / 2 + 1);

  ctx.restore();
}

// ─────────────────────────────────────────────────────────
//  PARTY HUD (all member HP bars)
// ─────────────────────────────────────────────────────────
let _partyHpGrads = null; // cached {hi,mid,lo,hbx,ctx} — invalidated on resize

function drawPartyHUD() {
  if (!partyMembers.length || !player) return;
  const F = 'system-ui, -apple-system, Arial';
  const bw = 130, bh = 26, gap = 4;
  const pvpBtn = getPvpBtnPos();
  const startX = pvpBtn.x;
  const startY = _partyHudStartY();

  // Cache the three HP bar gradients (position fixed, only depends on startX)
  const _hbx = startX + 20, _hbw = 130 - 24;
  if (!_partyHpGrads || _partyHpGrads.hbx !== _hbx || _partyHpGrads.c !== ctx) {
    const _gh = ctx.createLinearGradient(_hbx, 0, _hbx + _hbw, 0);
    _gh.addColorStop(0, '#314f17'); _gh.addColorStop(1, '#6fb136');
    const _gm = ctx.createLinearGradient(_hbx, 0, _hbx + _hbw, 0);
    _gm.addColorStop(0, '#7a4a0c'); _gm.addColorStop(1, '#e39827');
    const _gl = ctx.createLinearGradient(_hbx, 0, _hbx + _hbw, 0);
    _gl.addColorStop(0, '#64131c'); _gl.addColorStop(1, '#d33d4e');
    _partyHpGrads = { hi: _gh, mid: _gm, lo: _gl, hbx: _hbx, c: ctx };
  }

  partyMembers.forEach((member, i) => {
    const op = otherPlayers.get(member.id);
    const hp = op ? (op.hp || 0) : 0;
    const maxHp = op ? (op.maxHp || 1) : 1;
    const pct = Math.max(0, Math.min(1, hp / maxHp));
    const bx = startX;
    const by = startY + i * (bh + gap);

    ctx.save();
    const bg = ctx.createLinearGradient(bx, by, bx, by + bh);
    bg.addColorStop(0, 'rgba(18,27,11,0.97)'); bg.addColorStop(1, 'rgba(9,13,6,0.99)');
    ctx.fillStyle = bg;
    roundRect(ctx, bx, by, bw, bh, 8); ctx.fill();
    ctx.strokeStyle = 'rgba(117,163,77,0.55)'; ctx.lineWidth = 1.2;
    roundRect(ctx, bx, by, bw, bh, 8); ctx.stroke();

    drawIconCtx(ctx, 'party', bx + hud(11), by + bh / 2, hud(11), '#90d653');

    ctx.font = `bold ${hudF(9)}px ${F}`; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#90d653';
    ctx.fillText((member.name || '?').slice(0, 12), bx + 20, by + 10);

    const hbx = bx + 20, hby = by + 13, hbw = bw - 24, hbh = 8;
    ctx.fillStyle = 'rgba(20,27,13,0.9)';
    roundRect(ctx, hbx, hby, hbw, hbh, 3); ctx.fill();
    if (pct > 0) {
      ctx.fillStyle = pct > 0.5 ? _partyHpGrads.hi : pct > 0.25 ? _partyHpGrads.mid : _partyHpGrads.lo;
      roundRect(ctx, hbx, hby, hbw * pct, hbh, 3); ctx.fill();
    }
    ctx.font = `${hudF(6.5)}px ${F}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(216,207,190,0.88)';
    ctx.fillText(Math.ceil(hp) + '/' + maxHp, hbx + hbw / 2, hby + hbh / 2);

    ctx.restore();
  });

  // Leave party button below member list
  const lb = getPartyLeaveBtnPos();
  ctx.save();
  const lbg = ctx.createLinearGradient(lb.x, lb.y, lb.x, lb.y + lb.h);
  lbg.addColorStop(0, 'rgba(47,13,17,0.97)'); lbg.addColorStop(1, 'rgba(24,6,8,0.99)');
  ctx.fillStyle = lbg;
  roundRect(ctx, lb.x, lb.y, lb.w, lb.h, 7); ctx.fill();
  ctx.strokeStyle = 'rgba(209,71,87,0.75)'; ctx.lineWidth = 1.2;
  roundRect(ctx, lb.x, lb.y, lb.w, lb.h, 7); ctx.stroke();
  drawIconCtx(ctx, 'partyLeave', lb.x + hud(13), lb.y + lb.h / 2, hud(10), '#ef6d7c');
  ctx.font = `bold ${hudF(9)}px ${F}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ef6d7c';
  ctx.fillText(t('partyLeaveBtnLbl'), lb.x + 22, lb.y + lb.h / 2);
  ctx.restore();
}

// ─────────────────────────────────────────────────────────
//  PARTY INVITE POPUP
// ─────────────────────────────────────────────────────────
function drawPartyInvitePopup() {
  if (!partyInvitePending) return;
  const inv = partyInvitePending;
  const F = 'system-ui, -apple-system, Arial';
  const pw = 220, ph = 76;
  const px = W / 2 - pw / 2, py = H / 2 - ph / 2;

  ctx.save();
  ctx.fillStyle = 'rgba(0,0,0,0.55)'; ctx.fillRect(0, 0, W, H);

  const bg = ctx.createLinearGradient(px, py, px, py + ph);
  bg.addColorStop(0, 'rgba(18,27,11,0.99)'); bg.addColorStop(1, 'rgba(9,13,6,0.99)');
  ctx.fillStyle = bg;
  roundRect(ctx, px, py, pw, ph, 12); ctx.fill();
  ctx.strokeStyle = 'rgba(127,181,79,0.75)'; ctx.lineWidth = 1.5;
  roundRect(ctx, px, py, pw, ph, 12); ctx.stroke();

  drawIconCtx(ctx, 'party', px + hud(20), py + hud(18), hud(16), '#90d653');
  ctx.font = `bold ${hudF(12)}px ${F}`; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#dcd4c3';
  ctx.fillText(t('partyInviteTitle'), px + 34, py + 14);
  ctx.font = `${hudF(10)}px ${F}`; ctx.fillStyle = '#90d653';
  ctx.fillText(inv.fromName, px + 34, py + 28);

  // Accept button
  const ac = getPartyAcceptPos();
  ctx.fillStyle = 'rgba(29,44,16,0.99)';
  roundRect(ctx, ac.x, ac.y, ac.w, ac.h, 8); ctx.fill();
  ctx.strokeStyle = 'rgba(127,181,79,0.8)'; ctx.lineWidth = 1.2;
  roundRect(ctx, ac.x, ac.y, ac.w, ac.h, 8); ctx.stroke();
  ctx.font = `bold ${hudF(11)}px ${F}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = '#90d653';
  ctx.fillText(t('acceptBtn'), ac.x + ac.w / 2, ac.y + ac.h / 2);

  // Decline button
  const dc = getPartyDeclinePos();
  ctx.fillStyle = 'rgba(38,12,15,0.99)';
  roundRect(ctx, dc.x, dc.y, dc.w, dc.h, 8); ctx.fill();
  ctx.strokeStyle = 'rgba(190,60,75,0.8)'; ctx.lineWidth = 1.2;
  roundRect(ctx, dc.x, dc.y, dc.w, dc.h, 8); ctx.stroke();
  ctx.fillStyle = '#ef6d7c';
  ctx.fillText(t('declineBtn'), dc.x + dc.w / 2, dc.y + dc.h / 2);

  // Timer bar
  const alpha = Math.min(1, inv.timer / 3);
  ctx.globalAlpha = 0.5;
  ctx.fillStyle = '#90d653';
  roundRect(ctx, px + 8, py + ph - 6, (pw - 16) * alpha, 3, 2); ctx.fill();
  ctx.globalAlpha = 1;

  ctx.restore();
}

// ─────────────────────────────────────────────────────────
//  INVENTORY ITEM MODAL
// ─────────────────────────────────────────────────────────
const _ENH_MAX = 15;
function _enhSuccessRate(enh) { return Math.max(10, 80 - enh * 10); }
function _enhStoneQty(stoneId) {
  if (!player) return 0;
  const s = player.inventory.find(i => i.id === stoneId);
  return s ? (s.qty || 1) : 0;
}
// Все стопки сразу — осколков на защиту нужно 100, а стопок может быть
// несколько (сервер считает по всем: items.removeQty).
function _enhMatTotal(id) {
  if (!player) return 0;
  return player.inventory.reduce((n, i) => n + (i && i.id === id ? (i.qty || 1) : 0), 0);
}
// ── шкала осколков у безопасной заточки ──────────────────────────────────
// Каждый шаг — ENHANCE_BOOST_SHARDS звёздных осколков и +10% к шансу, до 90%
// (enhanceBoostedRate, shared/definitions.js; сервер считает так же).
// Сбрасывается при открытии панели другой вещи.
const _ENH_BOOST_COST = typeof ENHANCE_BOOST_SHARDS === 'number' ? ENHANCE_BOOST_SHARDS : 100;
let _enhBoost = 0;
let _enhBoostFor = null;
function _enhBoostClamp(enh) {
  const byShards = Math.floor(_enhMatTotal('star_shard') / _ENH_BOOST_COST);
  _enhBoost = Math.max(0, Math.min(_enhBoost, enhanceBoostMaxSteps(enh), byShards));
  return _enhBoost;
}
function _stepEnhBoost(kind, key, d) {
  _enhBoost = Math.max(0, _enhBoost + d);
  openEnhancePanel(kind, key);
}
// Хватает ли на попытку этим способом: камень, а для шагов шкалы — осколки.
function _enhCanPay(stoneType) {
  const stoneId = stoneType === 'hero' ? 'hero_stone' : stoneType === 'bless' ? 'bless_stone' : 'norm_stone';
  if (_enhStoneQty(stoneId) <= 0) return t('noStoneToast');
  const need = stoneType === 'bless' ? _enhBoost * _ENH_BOOST_COST : 0;
  if (need && _enhMatTotal('star_shard') < need) return tVars('enhBoostNoShardsFmt', { n: need });
  return null;
}
const _RARITY_NAMES = { common:'Обычный', uncommon:'Необычный', rare:'Редкий', epic:'Эпический', legendary:'Легендарный' };
// ── все бонусы предмета, одной функцией ─────────────────────────────────────
// Карточка предмета собирала этот список ДВАЖДЫ — для инвентаря и для
// надетого, — и оба знали только про атаку, защиту, здоровье, крит, скорость
// атаки, HP% и силу навыков. Скорость бега, бонус к опыту, бонус к выпадению,
// сила крита и процент атаки не показывались НИГДЕ: предмет их давал (они
// считаются на сервере), а в карточке их не было. Выглядело как «статов не
// хватает».
//
// Одна функция на оба места, чтобы следующий новый бонус не пришлось
// вспоминать дважды.
function _itemStatRows(it, eb) {
  eb = eb || {};
  const rows = [];
  // Звёзды: +20% за каждую к атаке/защите/HP (с заточкой) и к процентам —
  // ровно как считают сервер и recompute() (itemStarMult). Звёздная прибавка
  // — золотым в скобках, рядом с оранжевой заточкой.
  const sm = typeof itemStarMult === 'function' ? itemStarMult(it.stars) : 1;
  const withEnh = (label, base, add) => {
    const raw = (base || 0) + (add || 0);
    const total = Math.floor(raw * sm);
    if (!total) return;
    const star = total - raw;
    rows.push(`${label} <b>+${total}</b>${add ? ` <span style="color:#e69419">(+${add})</span>` : ''}${star ? ` <span style="color:#ffcf4a">(★+${star})</span>` : ''}`);
  };
  withEnh('ATK', it.atk, eb.atk);
  withEnh('DEF', it.def, eb.def);
  withEnh('HP', it.hp, eb.hp);
  const pct = (v) => (Math.round(v * 1000) / 10).toString();
  if (it.critChance) rows.push(`${t('statCritInline')} <b>${pct(it.critChance * sm)}%</b>`);
  if (it.atkSpeed)   rows.push(`${t('statSpeedInline')} <b>${pct(it.atkSpeed)}%</b>`);
  if (it.hpPct)      rows.push(`HP% <b>+${pct(it.hpPct * sm)}%</b>`);
  if (it.skillPct)   rows.push(`${t('statSkillPowerInline')} <b>+${pct(it.skillPct * sm)}%</b>`);
  // Ниже — то, чего в карточке не было вовсе.
  if (it.speedPct)   rows.push(`Скорость бега <b>+${pct(it.speedPct)}%</b>`);
  if (it.atkPct)     rows.push(`ATK <b>+${pct(it.atkPct * sm)}%</b>`);
  if (it.critPower)  rows.push(`Сила крита <b>+${pct(it.critPower * sm)}%</b>`);
  if (it.xpPct)      rows.push(`Опыт <b>+${pct(it.xpPct * sm)}%</b>`);
  if (it.dropPct)    rows.push(`Шанс дропа <b>+${pct(it.dropPct * sm)}%</b>`);
  if (it.pvpAtkPct)  rows.push(`${t('statPvpAtkLbl')} <b style="color:#ff8a7a">+${pct(it.pvpAtkPct)}%</b>`);
  if (it.pvpDefPct)  rows.push(`${t('statPvpDefLbl')} <b style="color:#7ac8ff">+${pct(it.pvpDefPct)}%</b>`);
  // Навык питомца — последней строкой и с картинкой: он не прибавка к
  // характеристике, а отдельное действие, и читается как отдельная строка.
  // Текст берётся из PET_SKILLS (shared/definitions.js) — там же, откуда его
  // берёт сервер, поэтому описание не может разойтись с тем, что навык
  // действительно делает.
  const psk = typeof petSkillOf === 'function' ? petSkillOf(it.id) : null;
  if (psk) {
    rows.push(`<span style="display:inline-flex;align-items:center;gap:5px">` +
      `<img src="${psk.img}" alt="" style="width:18px;height:18px;image-rendering:pixelated;vertical-align:middle">` +
      `<b style="color:${psk.color}">${psk.name}</b></span> — ${psk.desc}`);
  }
  return rows;
}

const _SLOT_NAMES   = { weapon:'Оружие', helmet:'Шлем', body:'Броня', gloves:'Перчатки', boots:'Боты', ring:'Кольцо', belt:'Пояс', pet:'Питомец', cloak:'Плащ', artifact:'Артефакт', wings:'Крылья', helper:'Помощник', use:'Расходник', material:'Материал', recipe:'Рецепт', buff_potion:'Зелье усиления', box:'Бокс' };

// ─────────────────────────────────────────────────────────
//  РУНЫ — карточка руны, гнёзда предмета, выбор руны
// ─────────────────────────────────────────────────────────
// Руна — единственная вещь, у которой содержимое своё у каждого экземпляра
// (см. миграцию 029). Поэтому и рисуется она не из каталога, а из того, что
// приехало в строке: каталог знает только «руна доспеха, эпическая».
//
// Проценты берутся из общей таблицы (runeStatPct, shared/definitions.js) —
// той же, по которой сервер считает бой. Никаких чисел здесь нет намеренно.
//
// ЗАМОЧКИ живут здесь, в UI, и никуда не сохраняются намеренно: это не
// свойство руны, а отметка «в этот раз не трогай», и переживать закрытие
// карточки ей незачем. Сервер получает их списком на один запрос.
let _runeLocks = new Set();
let _runeLocksRow = null;

function _runeStatRows(it, opts = {}) {
  const stats = (it.rune && it.rune.stats) || [];
  if (!stats.length) return '<div style="opacity:.6">Характеристик нет</div>';
  return stats.map((st, i) => {
    const pct = runeStatPct(it.rarity, st.q);
    const col = RUNE_QUALITY_COLOR[st.q] || '#aea599';
    const name = RUNE_STAT_NAME[st.stat] || st.stat;
    const locked = opts.canReroll && _runeLocks.has(i);
    // Замочек — слева от строки, чтобы читалось как отметка на ней. Закрытый
    // подсвечен: игрок должен видеть, что не будет тронуто, не наводя курсор.
    const lock = opts.canReroll
      ? `<span onclick="_runeToggleLock(${i})" title="${locked ? 'Снять замок' : 'Не менять эту характеристику'}"
              style="cursor:pointer;font-size:13px;line-height:1;flex:0 0 auto;
                     opacity:${locked ? 1 : 0.35}">${locked ? '🔒' : '🔓'}</span>`
      : '';
    // Кнопка одиночного перебора в строке была здесь — по просьбе владельца
    // убрана: одна общая кнопка под списком (_runeRerollAllBar) делает то же
    // самое, а замочки решают, какие строки она не тронет. Цена всё ещё
    // видна — в подтверждении перед списанием (_runeRerollAllConfirm).
    return `<div style="display:flex;align-items:center;gap:6px;margin:3px 0;
                        opacity:${locked ? 0.55 : 1}">
      ${lock}
      <span style="width:9px;height:9px;border-radius:50%;background:${col};flex:0 0 auto"></span>
      <span>${name}</span><b style="color:${col}">+${pct}%</b>
    </div>`;
  }).join('');
}

// Переключить замочек и перерисовать карточку. Перерисовка обязательна: от
// замочка зависит и цена общей кнопки, и наличие одиночной в строке.
function _runeToggleLock(i) {
  if (_runeLocks.has(i)) _runeLocks.delete(i); else _runeLocks.add(i);
  _refreshOpenRuneModal();
}

// Подвал карточки: общая кнопка «Переработать» и строка «меняются N из M».
// Цену сама не считает и не показывает — та же функция runeRerollAllPrice
// зовётся один раз, в подтверждении перед списанием (_runeRerollAllConfirm),
// а не здесь заодно: цифре не нужно жить в двух местах, чтобы разойтись при
// следующей правке одного из них.
function _runeRerollAllBar(it) {
  const stats = (it.rune && it.rune.stats) || [];
  if (!stats.length) return '';
  const locks = _runeLocks.size;
  const free = stats.length - locks;
  if (free <= 0) {
    return `<div style="font-size:11px;color:#c98d8d;text-align:center;padding:2px 4px">
      Все характеристики под замком — перебирать нечего</div>`;
  }
  const note = locks
    ? `меняются ${free} из ${stats.length} · ${locks} под замком (×${2 ** locks})`
    : `меняются все ${stats.length}`;
  // Кнопка называется просто «Переработать» — по просьбе владельца, без
  // «всё» и без цены в подписи: сумма меняется от замочков, и честно её
  // показывает только подтверждение перед списанием
  // (_runeRerollAllConfirm) — раньше это же число дублировалось здесь и
  // могло разойтись с ним при следующей правке цены.
  return `<div style="display:flex;flex-direction:column;gap:4px">
    <button class="imod-btn imod-enhance-btn" style="padding:9px;font-size:13px"
            onclick="_runeRerollAllConfirm(${it.rowId})">Переработать</button>
    <div style="font-size:11px;color:#b19f7b;text-align:center">${note}</div>
  </div>`;
}

// Полоска гнёзд под характеристиками предмета. Пустое гнездо — кнопка
// «вставить», занятое — иконка руны, по которой её можно вынуть.
function _runeSocketsHtml(it) {
  const n = typeof runeSocketsOf === 'function' ? runeSocketsOf(it.slot) : 0;
  if (!n) return '';
  const inSock = {};
  ((it.runes) || []).forEach(r => { inSock[r.idx] = r; });
  const cells = [];
  for (let i = 0; i < n; i++) {
    const r = inSock[i];
    if (r) {
      const img = runeIconOf(r.id, (r.rune && r.rune.stats) || []);
      const rBase = itemCatalogBase(r.id) || {};
      const rc = RARITY_COLOR[rBase.rarity] || '#aea599';
      // Что эта руна даёт — раньше гнездо показывало только иконку, и чтобы
      // узнать, что в него вставлено, приходилось вынимать руну обратно в
      // сумку. Тот же формат «характеристика +N%», что и в списке подбора
      // руны (_runeSocketTap ниже) и в строке лота (_marketRowHtml).
      const desc = ((r.rune && r.rune.stats) || []).map(st =>
        `<span style="color:${RUNE_QUALITY_COLOR[st.q] || '#aea599'}">${RUNE_STAT_NAME[st.stat] || st.stat} +${runeStatPct(rBase.rarity, st.q)}%</span>`).join(' · ');
      cells.push(`<div style="display:flex;align-items:center;gap:8px">
        <div onclick="_runeSocketTap(${it.rowId},${i})" title="Вынуть"
          style="width:34px;height:34px;flex:0 0 auto;border:1px solid ${rc};border-radius:7px;display:flex;
                 align-items:center;justify-content:center;cursor:pointer;background:rgba(0,0,0,.25)">
          <img src="${img}" width="26" height="26" style="image-rendering:pixelated">
        </div>
        ${desc ? `<span style="font-size:11px;line-height:1.4">${desc}</span>` : ''}
      </div>`);
    } else {
      cells.push(`<div onclick="_runeSocketTap(${it.rowId},${i})" title="Вставить руну"
        style="width:34px;height:34px;border:1px dashed rgba(203,161,89,.5);border-radius:7px;
               display:flex;align-items:center;justify-content:center;cursor:pointer;
               color:rgba(203,161,89,.7);font-size:18px">+</div>`);
    }
  }
  return `<div style="margin-top:8px">
    <div style="font-size:11px;opacity:.7;margin-bottom:4px">Гнёзда рун</div>
    <div style="display:flex;flex-wrap:wrap;gap:10px">${cells.join('')}</div>
  </div>`;
}

// Тап по гнезду: занятое — вынуть, пустое — показать подходящие руны из
// сумки. «Подходящие» решает общая функция (runeKindForSlot): руна доспеха в
// оружие не лезет, и наоборот.
function _runeSocketTap(hostRowId, idx) {
  if (!player) return;
  const host = _findRowById(hostRowId);
  if (!host) return;
  const filled = ((host.runes) || []).find(r => r.idx === idx);
  if (filled) {
    _showConfirmModal(`Вынуть руну из гнезда ${idx + 1}?`,
      () => { netRuneUnsocket(filled.rowId); closeInvItemModal(); }, 'Вынуть');
    return;
  }
  const want = runeKindForSlot(host.slot);
  const list = (player.inventory || [])
    .map((r, i) => ({ r, i }))
    .filter(({ r }) => r && r.slot === 'rune' && runeKindOf(r.id) === want);
  if (!list.length) {
    _shopMsgOrToast(want === 'weapon' ? 'Нет рун оружия' : 'Нет рун доспеха');
    return;
  }
  const rows = list.map(({ r }) => {
    const rc = RARITY_COLOR[r.rarity] || '#aea599';
    const img = runeIconOf(r.id, (r.rune && r.rune.stats) || []);
    const stats = ((r.rune && r.rune.stats) || []).map(st =>
      `<span style="color:${RUNE_QUALITY_COLOR[st.q] || '#aea599'}">${RUNE_STAT_NAME[st.stat] || st.stat} +${runeStatPct(r.rarity, st.q)}%</span>`).join(' · ');
    return `<div class="season-book-row" onclick="_runePick(${hostRowId},${idx},${r.rowId})" style="cursor:pointer">
      <div style="display:flex;align-items:center;justify-content:center"><img src="${img}" width="24" height="24" style="image-rendering:pixelated"></div>
      <span class="season-book-name" style="color:${rc}">${r.name}<br><span style="font-size:10px">${stats}</span></span>
    </div>`;
  }).join('');
  const ov = document.createElement('div');
  ov.id = 'rune-pick-ov';
  ov.className = 'imod-overlay';
  ov.onclick = () => ov.remove();
  ov.innerHTML = `<div class="imod-box" onclick="event.stopPropagation()" style="max-width:340px">
    <div class="imod-hdr"><div class="imod-title-block">
      <div class="imod-name" style="color:#cba159">Выберите руну</div>
      <div class="imod-sub">гнездо ${idx + 1}</div>
    </div><button class="npc-close" onclick="document.getElementById('rune-pick-ov').remove()">✕</button></div>
    <div style="max-height:50vh;overflow:auto">${rows}</div>
  </div>`;
  document.getElementById('app').appendChild(ov);
}

function _runePick(hostRowId, idx, runeRowId) {
  const ov = document.getElementById('rune-pick-ov');
  if (ov) ov.remove();
  netRuneSocket(hostRowId, runeRowId, idx);
  closeInvItemModal();
}

// Строка предмета по её id — и в сумке, и в надетом. Руна живёт в предмете, а
// открыт может быть любой из двух списков.
function _findRowById(rowId) {
  if (!player) return null;
  const inv = (player.inventory || []).find(i => i && i.rowId === rowId);
  if (inv) return inv;
  return Object.values(player.equipment || {}).find(i => i && i.rowId === rowId) || null;
}

// ── ЖИВОЕ ОБНОВЛЕНИЕ ОТКРЫТОЙ КАРТОЧКИ ──────────────────────────────────────
// Перебор менял руну в базе, инвентарь приезжал заново — а на экране остаться
// мог прежний текст: карточка это отдельный оверлей, и updateInvUI() до неё
// не доходит. Игроку приходилось закрывать и открывать заново, чтобы увидеть,
// за что он заплатил.
//
// Перерисовывается по rowId из СВЕЖЕГО инвентаря, а не из того, что было в
// руках при открытии: после inventorySync старый объект — это копия, которую
// уже заменили, и рисовать по ней значило бы показывать вчерашнее.
//
// Зовётся из inventorySync, а не только из ответа на перебор: так же
// обновляется карточка, если руну изменило что-то ещё.
let _openRuneRow = null;

function _refreshOpenRuneModal() {
  if (_openRuneRow == null) return;
  if (!document.getElementById('inv-item-modal-ov')) { _openRuneRow = null; return; }
  const it = _findRowById(_openRuneRow);
  // Руны больше нет там, где она была — вставили в предмет, продали, потеряли.
  // Закрыть честнее, чем оставить карточку того, чего у игрока уже нет.
  if (!it || it.slot !== 'rune') { closeInvItemModal(); _openRuneRow = null; return; }
  openRuneModal(it);
}

// Общий перебор спрашивается отдельно от одиночного: цена другая, и она
// зависит от замочков, которые игрок мог поставить пять минут назад и забыть.
// Поэтому в вопросе — и сумма, и сколько строк она тронет.
function _runeRerollAllConfirm(rowId) {
  const it = _findRowById(rowId);
  if (!it) return;
  const stats = (it.rune && it.rune.stats) || [];
  const locked = [..._runeLocks].filter(i => i >= 0 && i < stats.length).sort((a, b) => a - b);
  const free = stats.length - locked.length;
  if (free <= 0) { _shopMsgOrToast('Все характеристики под замком'); return; }
  const price = typeof runeRerollAllPrice === 'function'
    ? runeRerollAllPrice(locked.length) : RUNE_REROLL_PRICE;
  const kept = locked.length
    ? `<br><span style="opacity:.75;font-size:11px">Под замком остаются: ` +
      locked.map(i => RUNE_STAT_NAME[stats[i].stat] || stats[i].stat).join(', ') + '</span>'
    : '';
  _showConfirmModal(
    `Перебросить ${free} ${free === 1 ? 'характеристику' : 'характеристики'} за ${price} Liberty?${kept}<br>` +
    `<span style="opacity:.75;font-size:11px">Характеристика и цвет бросаются заново — может выпасть и хуже нынешнего.</span>`,
    () => netRuneRerollAll(rowId, locked), 'Переработать');
}

// Одиночный перебор одной строки — _runeRerollConfirm — убран отсюда вместе
// с кнопкой перед характеристикой (по просьбе владельца): общая кнопка
// внизу карточки (_runeRerollAllConfirm) делает то же самое, а замочки
// решают, какие строки она не тронет, так что второй способ добраться до
// того же действия был лишним. netRuneReroll/'runeReroll' на сервере
// остались нетронутыми — эта функция была их единственным клиентским
// вызывающим, но менять протокол никто не просил.

// Карточка самой руны. Ни надеть, ни заточить её нельзя — руна попадает в
// предмет через его гнёзда, поэтому кнопок здесь нет вовсе.
function openRuneModal(it) {
  if (!it) return;
  const rc = RARITY_COLOR[it.rarity] || '#aea599';
  const img = runeIconOf(it.id, (it.rune && it.rune.stats) || []);
  closeInvItemModal();
  // Замочки принадлежат ОТКРЫТОЙ руне. Открыли другую — старые отметки к ней
  // не относятся, и перенести их значило бы удвоить цену за то, чего игрок не
  // отмечал. Перерисовка той же руны (после перебора) их сохраняет.
  if (_runeLocksRow !== it.rowId) { _runeLocks = new Set(); _runeLocksRow = it.rowId; }
  _openRuneRow = it.rowId;
  const ov = document.createElement('div');
  ov.id = 'inv-item-modal-ov';
  ov.className = 'imod-overlay';
  ov.onclick = closeInvItemModal;
  ov.innerHTML = `<div class="imod-box" onclick="event.stopPropagation()" style="max-width:340px">
    <div class="imod-hdr">
      <span class="imod-big-icon"><img src="${img}" width="46" height="46" style="image-rendering:pixelated"></span>
      <div class="imod-title-block">
        <div class="imod-name" style="color:${rc}">${it.name}</div>
        <div class="imod-sub"><span style="color:${rc}">${_RARITY_NAMES[it.rarity] || it.rarity}</span> · ${runeKindOf(it.id) === 'weapon' ? 'для оружия' : 'для доспеха'}</div>
      </div>
      <button class="npc-close" onclick="closeInvItemModal()" style="touch-action:manipulation">✕</button>
    </div>
    <div class="imod-stats">${_runeStatRows(it, { canReroll: true })}</div>
    ${_runeRerollAllBar(it)}
    ${_chatShareBtnHtml(it)}
    <div style="font-size:11px;color:#b19f7b;padding:0 4px 4px">
      Вставляется через гнёзда предмета: откройте вещь и нажмите на гнездо.
      Замочек оставляет характеристику нетронутой и удваивает цену общего перебора.
    </div>
  </div>`;
  document.getElementById('app').appendChild(ov);
}

// Короткое сообщение поверх экрана — там, где панели лавки нет (карточка
// предмета открыта из инвентаря, а не у торговца).
// `ok` — необязательный: true красит зелёным (успех, _shopMsgOk), false
// красным (провал — _shopMsg и без него уже красный, см. .shop-msg в
// css/style.css, но toast-заглушка ниже по умолчанию красит всё одним
// оранжевым и без явного false осталась бы им же), undefined сохраняет
// прежнее поведение для всего, что не исход крафта (перебор, отказы).
function _shopMsgOrToast(msg, ok) {
  if (ok === true && typeof _shopMsgOk === 'function' && document.getElementById('npc-body')) {
    _shopMsgOk(msg); return;
  }
  if (typeof _shopMsg === 'function' && document.getElementById('npc-body')) { _shopMsg(msg); return; }
  if (player && typeof dmgNum === 'function') {
    dmgNum(player.x, player.y - 40, msg, ok === true ? '#90d653' : ok === false ? '#eb4e61' : '#f2b46b');
  }
}

// ── ответы сервера ──────────────────────────────────────────────────────────
function onRuneCrafted(itemId, stats, delivered) {
  // Снимается ДО перерисовки: карточка рецепта (openRuneCraftModal) читает
  // _pendingRuneCraft, чтобы решить, занята кнопка или нет, а перерисовывает
  // её как раз _refreshRuneTab() ниже.
  if (typeof _pendingRuneCraft !== 'undefined') _pendingRuneCraft = null;
  if (typeof updateInvUI === 'function') updateInvUI();
  // Что ковали — из открытой карточки рецепта: при неудаче сервер itemId не
  // присылает, а показать надо ту самую руну, что не вышла.
  const tried = (typeof _openRuneRecipe !== 'undefined' && _openRuneRecipe) || null;
  const id = itemId || (tried ? runeCatalogId(tried.kind, tried.rarity) : null);
  const base = (id && itemCatalogBase(id)) || {};
  if (typeof _refreshRuneTab === 'function') _refreshRuneTab();
  const lines = delivered ? `<div class="craft-res-stats">${(stats || []).map(st => {
    const col = RUNE_QUALITY_COLOR[st.q] || '#aea599';
    return `<span style="--qc:${col}"><i></i>${RUNE_STAT_NAME[st.stat] || st.stat} <b>+${runeStatPct(base.rarity, st.q)}%</b></span>`;
  }).join('')}</div>` : '';
  if (typeof showCraftResult === 'function') {
    showCraftResult({
      ok: !!delivered, icon: base.img ? _itemIcon(base, 64) : '',
      name: `${base.name || 'Руна'} · ${_RARITY_NAMES[base.rarity] || ''}`,
      color: RARITY_COLOR[base.rarity], extra: lines,
      retry: tried ? () => craftRune(tried.kind, tried.rarity) : null,
    });
  }
}
function onRuneCraftError(msg) {
  if (typeof _pendingRuneCraft !== 'undefined') _pendingRuneCraft = null;
  _shopMsgOrToast(msg || 'Ошибка');
  // Раньше карточки не было — ошибка просто всплывала текстом. Теперь на
  // экране могла остаться занятая кнопка (сетевой сбой, отказ сервера), и её
  // нужно разблокировать, иначе «Крафтить» так и останется недоступной.
  if (typeof _refreshRuneTab === 'function') _refreshRuneTab();
}
function onRuneError(msg) { _shopMsgOrToast(msg || 'Ошибка'); }
// before/after — {stat, q}, не голый цвет: переработка бросает и
// характеристику, и цвет вместе (см. rerollRuneLine, shared/definitions.js).
function _runeLineLabel(o) {
  return `${RUNE_STAT_NAME[o.stat] || o.stat} (${RUNE_QUALITY_NAME[o.q] || o.q})`;
}

// bonusSkill — джекпот легендарного перебора ОРУЖЕЙНОЙ руны
// (RUNE_REROLL_BONUS_SKILL_CHANCE, shared/definitions.js): 3% шанс на
// заимствованную способность случайного класса, пишется прямо в руну и
// заменяет любую прежнюю каждым нажатием — так что либо новая объявляется,
// либо (bonusSkillLost) прежняя молча пропала бы без этого сообщения, и
// игрок решил бы, что это баг, а не цена этого конкретного переброса.
function _bonusSkillSuffix(res) {
  if (res && res.bonusSkill) {
    const bs = res.bonusSkill;
    const sk = (typeof SKILL_DEF !== 'undefined' && (SKILL_DEF[bs.cls] || []).find(s => s.key === bs.key)) || null;
    return ` — заимствованная способность: ${sk ? sk.name : bs.key}!`;
  }
  if (res && res.bonusSkillLost) return ' — заимствованная способность руны пропала';
  return '';
}

function onRuneRerolled(res) {
  if (!res || !res.after) return;
  _shopMsgOrToast(`Новый вид: ${_runeLineLabel(res.after)}${_bonusSkillSuffix(res)}`);
  if (typeof updateInvUI === 'function') updateInvUI();
  _refreshOpenRuneModal();
}

// Общий перебор. Показывается, ЧТО изменилось, а не только итог: игрок
// заплатил за несколько бросков сразу и имеет право увидеть каждый. Строки
// под замком в отчёт не попадают — они и не бросались.
function onRuneRerolledAll(res) {
  if (!res) return;
  const locked = new Set(res.locked || []);
  const parts = (res.after || []).map((a, i) => {
    if (locked.has(i)) return null;
    const b = (res.before || [])[i];
    const same = b && b.stat === a.stat && b.q === a.q;
    return same ? `${_runeLineLabel(a)} (без изменений)` : `${b ? _runeLineLabel(b) : '?'} → ${_runeLineLabel(a)}`;
  }).filter(Boolean);
  _shopMsgOrToast((parts.join(', ') || 'Переработка выполнена') + _bonusSkillSuffix(res));
  if (typeof updateInvUI === 'function') updateInvUI();
  _refreshOpenRuneModal();
}

function openInvItemModal(idx) {
  if (!player) return;
  const it = player.inventory[idx];
  if (!it) return;

  // Buff potion — show use modal
  if (it.slot === 'buff_potion') {
    closeInvItemModal();
    const btype = it.buffType;
    const active = btype && ((player.buffs || {})[btype] || 0) > 0;
    const remaining = active ? Math.ceil((player.buffs[btype] || 0) / 60) : 0;
    const qty = it.qty || 1;
    const autoOn = !!((player.autoBuffTypes || {})[btype]);
    const ov = document.createElement('div');
    ov.id = 'inv-item-modal-ov';
    ov.className = 'imod-overlay';
    ov.onclick = closeInvItemModal;
    ov.innerHTML = `<div class="imod-box" onclick="event.stopPropagation()" style="max-width:340px">
      <div class="imod-hdr">
        <span class="imod-big-icon">${_itemIcon(it, 52)}</span>
        <div class="imod-title-block">
          <div class="imod-name" style="color:#e5a546">${it.name}</div>
          <div class="imod-sub"><span style="color:#e5a546">${_RARITY_NAMES[it.rarity]||it.rarity}</span> · ${t('buffPotionSlotName')} · ×${qty}</div>
        </div>
        <button class="npc-close" onclick="closeInvItemModal()" style="touch-action:manipulation">✕</button>
      </div>
      <div class="imod-stats">${it.buffDesc || ''}</div>
      ${active ? `<div style="padding:8px 12px;background:rgba(229,165,70,0.1);border-radius:8px;color:#e5a546;font-size:12px;text-align:center">${tVars('activeRemainingFmt', { n: remaining })}</div>` : ''}
      <div class="imod-btns">
        <button class="imod-btn imod-equip${active ? ' disabled' : ''}" onclick="${active ? '' : `useBuffPotion('${it.id}');closeInvItemModal()`}">
          ${active ? t('alreadyActiveLbl') : t('useBtn')}
        </button>
        <button class="imod-btn" onclick="toggleAutoBuffPotion('${btype}');openInvItemModal(${idx})" style="
          background:${autoOn ? 'rgba(144,214,83,0.15)' : 'rgba(209,204,197,0.08)'};
          color:${autoOn ? '#90d653' : '#968a7a'};
          border:1px solid ${autoOn ? '#90d65344' : 'transparent'};
        ">
          ${t('autoLbl')}: ${autoOn ? t('onLbl') : t('offLbl')}
        </button>
      </div>
      <div style="font-size:10px;color:#72685a;text-align:center;margin-top:8px">${t('autoBuffHint')}</div>
    </div>`;
    document.getElementById('app').appendChild(ov);
    return;
  }

  if (it.slot === 'box') { closeInvItemModal(); openBoxModal(idx); return; }
  // Помощник — своё окно: уровень, опыт, кормление, надеть (js/helpers.js).
  if (it.slot === 'helper' && typeof openHelperItemModal === 'function') { openHelperItemModal('inv', idx); return; }

  if (it.skillKey || it.advSkillKey || it.passiveId) { openBookInfoModal(it.id); return; }
  // Скин-предмет — своё окно: облик, класс, бонус, «Активировать» (js/skins.js).
  if (it.slot === 'skin' && typeof openSkinItemModal === 'function') { openSkinItemModal(idx); return; }
  if (it.slot === 'wskin' && typeof openWskinItemModal === 'function') { openWskinItemModal(idx); return; }
  if (_isStackable(it) || it.slot === 'use') return;

  const rc    = RARITY_COLOR[it.rarity] || '#aea599';
  const enh   = it.enhance || 0;
  const eb    = _enhBonus(it);

  // Руна открывается своей карточкой: у неё нет ни заточки, ни надевания, а
  // есть содержимое, которого нет в каталоге.
  if (it.slot === 'rune') { openRuneModal(it); return; }

  // Stats display with enhance bonus highlighted
  const statRows = _itemStatRows(it, eb);

  closeInvItemModal();
  const ov = document.createElement('div');
  ov.id = 'inv-item-modal-ov';
  ov.className = 'imod-overlay';
  ov.onclick = closeInvItemModal;
  ov.innerHTML = `<div class="imod-box" onclick="event.stopPropagation()">
    <div class="imod-hdr">
      <span class="imod-big-icon">${_itemIcon(it, 52)}</span>
      <div class="imod-title-block">
        <div class="imod-name" style="color:${rc}">${it.name}${enh ? ` <span style="color:#e69419">+${enh}</span>` : ''}${_starBadge(it)}</div>
        <div class="imod-sub"><span style="color:${rc}">${_RARITY_NAMES[it.rarity]||it.rarity}</span> · ${_SLOT_NAMES[it.slot]||it.slot}</div>
      </div>
      <button class="npc-close" onclick="closeInvItemModal()" style="touch-action:manipulation">✕</button>
    </div>
    <div class="imod-stats">${statRows.join('<br>') || '—'}${_runeSocketsHtml(it)}</div>
    <div class="imod-btns">
      <button class="imod-btn imod-equip" onclick="equipFromModal(${idx})">${t('equipBtn')}</button>
      <button class="imod-btn imod-enhance-btn" onclick="openEnhancePanel('inv',${idx})">${iconHTML('hammer',16,'currentColor')} ${t('enhanceBtnLbl')}</button>
    </div>
    ${_starBtnHtml(it, 'inv', idx)}
    ${_chatShareBtnHtml(it)}
    <div class="imod-btns">
      ${it.rarity === 'common' ? `<button class="imod-btn imod-sell" onclick="sellCommonItem(${idx})">${t('sellForFmt')}${iconHTML('coin',12,'#e3941d')}</button>` : ''}
    </div>
  </div>`;
  document.getElementById('app').appendChild(ov);
}

// ── Карточка книги навыка ───────────────────────────────────────────────────
// Открывается из списков дропа и из инвентаря: какой навык учит книга, какого
// он вида (обычный Q/W/E/R, вторая профессия, пассивка), какому классу нужен
// и что делает. Всё берётся из тех же таблиц, что и сами навыки (SKILL_DEF,
// ADV_SKILL_DEF, PASSIVE_CLASS_DEF, PASSIVE_COMMON_DEF), — своих описаний тут
// нет, разойтись им не с чем.
function openBookInfoModal(bookId) {
  const b = (typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS : []).find(m => m.id === bookId);
  if (!b) return;
  let def, kind;
  if (b.advSkillKey) {
    def = ((typeof ADV_SKILL_DEF !== 'undefined' && ADV_SKILL_DEF[b.forClass]) || []).find(sk => sk.key === b.advSkillKey);
    kind = `Навык второй профессии · клавиша ${b.advSkillKey}`;
  } else if (b.skillKey) {
    def = ((typeof SKILL_DEF !== 'undefined' && SKILL_DEF[b.forClass]) || []).find(sk => sk.key === b.skillKey);
    kind = `Активный навык · клавиша ${b.skillKey}`;
  } else if (b.passiveId) {
    const pool = b.forClass
      ? ((typeof PASSIVE_CLASS_DEF !== 'undefined' && PASSIVE_CLASS_DEF[b.forClass]) || [])
      : (typeof PASSIVE_COMMON_DEF !== 'undefined' ? PASSIVE_COMMON_DEF : []);
    def = pool.find(p => p.id === b.passiveId);
    kind = 'Пассивный навык';
  } else return;

  const clsName = b.forClass ? ((CHAR_DEF[b.forClass] || {}).name || b.forClass) : 'Любой класс';
  const clsColor = (b.forClass && _FARM_ADV_BOOK_CLASS_COLOR[b.forClass]) || '#d1ccc5';
  const rc = RARITY_COLOR[b.rarity] || '#aea599';
  const icon = b.passiveId
    ? _itemIcon(b, 52)
    : (def && def.img ? `<img src="${def.img}" style="width:52px;height:52px;border-radius:10px;image-rendering:pixelated">` : _itemIcon(b, 52));
  const lines = [];
  if (def && def.name) lines.push(`Навык: <b style="color:#e8dcc8">${_esc(def.name)}</b>`);
  lines.push(`Класс: <b style="color:${clsColor}">${_esc(clsName)}</b>`);
  if (def && def.desc) lines.push(_esc(def.desc));
  if (def && def.cd) lines.push(`Перезарядка: ${def.cd} с`);
  const mine = player && b.forClass && player.type === b.forClass;
  if (player && b.forClass && !mine) lines.push('<span style="color:#e0806b">Не для вашего класса</span>');

  closeInvItemModal();
  const ov = document.createElement('div');
  ov.id = 'inv-item-modal-ov';
  ov.className = 'imod-overlay';
  ov.onclick = closeInvItemModal;
  ov.innerHTML = `<div class="imod-box" onclick="event.stopPropagation()">
    <div class="imod-hdr">
      <span class="imod-big-icon">${icon}</span>
      <div class="imod-title-block">
        <div class="imod-name" style="color:${rc}">${_esc(b.name)}</div>
        <div class="imod-sub">${kind}</div>
      </div>
      <button class="npc-close" onclick="closeInvItemModal()" style="touch-action:manipulation">✕</button>
    </div>
    <div class="imod-stats">${lines.join('<br>')}</div>
  </div>`;
  document.getElementById('app').appendChild(ov);
}

function closeInvItemModal() {
  const el = document.getElementById('inv-item-modal-ov');
  if (el) el.remove();
  // Карточки больше нет — значит и обновлять нечего. Без этого следующий
  // inventorySync открыл бы её заново поверх закрытого экрана.
  _openRuneRow = null;
  // Отложенные шаги заточки (показ результата через _ENH_ANIM_MS и переход
  // обратно к предмету через _ENH_RESULT_HOLD_MS) проверяли только, есть ли
  // на экране ОКНО предмета. А окно есть и тогда, когда игрок уже закрыл
  // заточку и открыл другой предмет (openInvItemModal/openEqItemModal сперва
  // зовут эту функцию, потом строят новое): таймер старой попытки подменял
  // новое окно прежним предметом — «начинаю точить другой, а открывается
  // предыдущий». Номер попытки меняется при каждом закрытии, и шаг, чей
  // номер устарел, больше ничего не трогает.
  _enhGen++;
  _enhResultContinue = null;
}

function equipFromModal(idx) {
  closeInvItemModal();
  equipItem(idx);
}

// Selling is server-side (see the sellItem handler, server/index.js): it owns
// both halves of the trade, including the price. Removing the item and adding
// the gold locally, then relying on the next saveProgress to carry it, is
// exactly the pattern the save path no longer accepts — the item removal would
// land but the gold would be clamped back off, i.e. the player would sell for
// nothing. The inventory and the balance both come back over
// inventorySync/itemSold.

function sellCommonItem(idx) {
  if (!player) return;
  const it = player.inventory[idx];
  if (!it || it.rarity !== 'common') return;
  if (typeof netSellItem === 'function') netSellItem(idx, it.id, it.enhance || 0);
  closeInvItemModal();
}

// ── Разбор (Персонаж → Разбор) ──────────────────────────────
// Disassembling is server-side, same shape as selling: the item is destroyed
// and Liberty (nexum) credited in one server transaction, nothing applied
// locally. DISASSEMBLE_LIBERTY (shared/definitions.js) is the single source
// of truth for which rarities qualify and their [min, max] payout — mirrored
// here only to decide what to show; the server re-checks it regardless.
// Удобный разбор: фильтр по виду (снаряжение / питомцы / руны) и редкости,
// выбор нескольких предметов касанием и одна кнопка «Разобрать выбранные» с
// одним подтверждением. Выбор хранится по rowId (а не по месту в сумке):
// после каждого inventorySync список перестраивается, и место предмета
// могло сместиться, а rowId — нет.
let _disKind = 'all';                 // all | gear | pet | rune
const _disSel = new Set();            // rowId выбранных
function _disRange(it) {
  if (!it || typeof disassembleRangeOf !== 'function') return null;
  const stack = typeof _isStackable === 'function' && _isStackable(it);
  return disassembleRangeOf({ id: it.id, uniqueSet: it.uniqueSet, slot: it.slot, rarity: it.rarity, stackable: stack });
}
function _disKindOf(it) { return it.slot === 'pet' ? 'pet' : it.slot === 'rune' ? 'rune' : 'gear'; }
function _disRows() {
  return (player.inventory || []).map((it, idx) => ({ it, idx, range: _disRange(it) }))
    .filter(r => r.it && r.range && r.it.rowId);
}
function updateDisassembleUI() {
  if (!player) return;
  const body = document.getElementById('disassemble-body');
  if (!body) return;
  const all = _disRows();
  // Выбор того, чего больше нет в сумке, — снимается.
  const alive = new Set(all.map(r => r.it.rowId));
  for (const id of [..._disSel]) if (!alive.has(id)) _disSel.delete(id);
  const counts = { all: all.length, gear: 0, pet: 0, rune: 0, book: 0 };
  all.forEach(r => counts[_disKindOf(r.it)]++);
  const books = _disBookRows();
  counts.book = books.reduce((n, b) => n + b.qty, 0);
  // Вкладка «Книги» — своя: книги лежат стопками, не выбираются галочкой и
  // платят не Либерти, а обычными книгами (netBookDisassemble).
  if (_disKind === 'book') { _disRenderBooks(body, books, counts); return; }
  const shown = all.filter(r => _disKind === 'all' || _disKindOf(r.it) === _disKind);
  const RORDER = ['uncommon', 'rare', 'epic', 'legendary'];
  shown.sort((x, y) => RORDER.indexOf(x.it.rarity) - RORDER.indexOf(y.it.rarity)
    || String(x.it.name).localeCompare(String(y.it.name)));

  const tab = (k, lbl) => `<button class="dis-tab${_disKind === k ? ' on' : ''}" onclick="_disSetKind('${k}')">${lbl} <span>${counts[k]}</span></button>`;
  const rarHere = RORDER.filter(r => shown.some(x => x.it.rarity === r));
  const rarBtns = rarHere.map(r => {
    const ids = shown.filter(x => x.it.rarity === r).map(x => x.it.rowId);
    const on = ids.length && ids.every(id => _disSel.has(id));
    return `<button class="dis-rar${on ? ' on' : ''}" style="--rc:${RARITY_COLOR[r] || '#aea599'}" onclick="_disToggleRarity('${r}')">${_RARITY_NAMES[r] || r} ×${ids.length}</button>`;
  }).join('');

  const rows = shown.map(({ it, idx, range }) => {
    const rc = RARITY_COLOR[it.rarity] || '#aea599';
    const enh = it.enhance ? ` <span style="color:#e69419">+${it.enhance}</span>` : '';
    const st = it.stars ? ` <span style="color:#ffcf4a">★${it.stars}</span>` : '';
    const sel = _disSel.has(it.rowId);
    const val = range[0] === range[1] ? `${range[0]}` : `${range[0]}-${range[1]}`;
    return `<div class="dis-row${sel ? ' sel' : ''}" onclick="_disToggle(${it.rowId})">
        <span class="dis-chk">${sel ? '✓' : ''}</span>
        <div style="display:flex;align-items:center;justify-content:center">${_itemIcon(it, 26)}</div>
        <span class="dis-name" style="color:${rc}">${_esc(it.name)}${enh}${st}</span>
        <span class="dis-val">${typeof _nexumIconHtml === 'function' ? _nexumIconHtml(13) : ''} ${val}</span>
        <button class="dis-one" onclick="event.stopPropagation();_disassembleConfirm(${idx})">${t('disassembleOneBtn')}</button>
      </div>`;
  }).join('');

  let sMin = 0, sMax = 0, n = 0;
  all.forEach(r => { if (_disSel.has(r.it.rowId)) { sMin += r.range[0]; sMax += r.range[1]; n++; } });
  const sum = sMin === sMax ? `${sMin}` : `${sMin}-${sMax}`;
  const allOn = shown.length && shown.every(r => _disSel.has(r.it.rowId));

  const rl = (lbl, rg) => rg ? `<li>${lbl}: ${rg[0] === rg[1] ? rg[0] : rg[0] + '-' + rg[1]}</li>` : '';
  const G = typeof DISASSEMBLE_LIBERTY !== 'undefined' ? DISASSEMBLE_LIBERTY : {};
  const R = typeof DISASSEMBLE_RUNE_LIBERTY !== 'undefined' ? DISASSEMBLE_RUNE_LIBERTY : {};
  const P = r => typeof disassemblePetLiberty === 'function' ? disassemblePetLiberty(r) : null;
  const N = _RARITY_NAMES;
  body.innerHTML = `
    <div class="dis-wrap">
      <details class="db-rules dis-rules">
        <summary><b>${t('disassembleHdr')}</b> <span style="color:#968a7a">${t('disassemblePricesLbl')}</span></summary>
        <div class="dis-rules-cols">
          <div><b>${t('disassembleGearLbl')}</b><ul>${rl(N.uncommon, G.uncommon)}${rl(N.rare, G.rare)}${rl(N.epic, G.epic)}${rl(N.legendary, G.legendary)}</ul></div>
          <div><b>${t('disassemblePetLbl')}</b><ul>${rl(N.common, P('common'))}${rl(N.uncommon, P('uncommon'))}${rl(N.rare, P('rare'))}${rl(N.epic, P('epic'))}</ul></div>
          <div><b>${t('disassembleRuneLbl')}</b><ul>${rl(N.uncommon, R.uncommon)}${rl(N.rare, R.rare)}${rl(N.epic, R.epic)}${rl(N.legendary, R.legendary)}</ul></div>
        </div>
        <div class="imod-enh-chance">${t('seasonBurnNote')}</div>
      </details>
      <div class="dis-tabs">${tab('all', t('disassembleAllLbl'))}${tab('gear', t('disassembleGearLbl'))}${tab('pet', t('disassemblePetLbl'))}${tab('rune', t('disassembleRuneLbl'))}${tab('book', t('disassembleBookLbl'))}</div>
      ${shown.length ? `<div class="dis-rars">
        <button class="dis-rar${allOn ? ' on' : ''}" style="--rc:#d8cfbe" onclick="_disToggleAll()">${allOn ? t('disassembleNoneLbl') : t('disassembleSelAllLbl')}</button>${rarBtns}</div>` : ''}
      <div class="dis-list">${rows || `<div class="db-phase">${t('disassembleEmptyLbl')}</div>`}</div>
      <div class="dis-bar">
        <span>${tVars('disassembleSelFmt', { n })} · ${typeof _nexumIconHtml === 'function' ? _nexumIconHtml(14) : ''} <b style="color:#7ee0c0">${sum}</b></span>
        <button class="dis-go" ${n ? '' : 'disabled'} onclick="_disassembleSelected()">${t('disassembleSelBtn')}</button>
      </div>
    </div>`;
}
function _disSetKind(k) { _disKind = k; updateDisassembleUI(); }
// Легендарные книги в сумке, по стопке на вид.
function _disBookRows() {
  if (typeof isLegendaryBook !== 'function') return [];
  const m = new Map();
  (player.inventory || []).forEach(it => {
    if (!it || !isLegendaryBook(it.id)) return;
    const cur = m.get(it.id);
    if (cur) cur.qty += (it.qty || 1);
    else m.set(it.id, { it, qty: it.qty || 1 });
  });
  return [...m.values()].sort((a, b) => String(a.it.name).localeCompare(String(b.it.name)));
}
function _disRenderBooks(body, books, counts) {
  const tab = (k, lbl) => `<button class="dis-tab${_disKind === k ? ' on' : ''}" onclick="_disSetKind('${k}')">${lbl} <span>${counts[k]}</span></button>`;
  const rows = books.map(({ it, qty }) => `<div class="dis-row">
      <span class="dis-chk"></span>
      <div style="display:flex;align-items:center;justify-content:center">${_itemIcon(it, 26)}</div>
      <span class="dis-name" style="color:${RARITY_COLOR.legendary || '#e69419'}">${_esc(it.name)} <span style="color:#968a7a">×${qty}</span></span>
      <span class="dis-val" style="display:flex;gap:4px">
        <button class="dis-go" onclick="event.stopPropagation();_disBook('${_escAttr(it.id)}',1)">${t('disBookOneBtn')}</button>
        ${qty > 1 ? `<button class="dis-go" onclick="event.stopPropagation();_disBook('${_escAttr(it.id)}',${qty})">${tVars('disBookAllBtn', { n: qty })}</button>` : ''}
      </span>
    </div>`).join('');
  body.innerHTML = `
    <div class="dis-wrap">
      <div class="imod-enh-chance" style="margin:4px 0 8px">${t('disBookRuleLbl')}</div>
      <div class="dis-tabs">${tab('all', t('disassembleAllLbl'))}${tab('gear', t('disassembleGearLbl'))}${tab('pet', t('disassemblePetLbl'))}${tab('rune', t('disassembleRuneLbl'))}${tab('book', t('disassembleBookLbl'))}</div>
      <div class="dis-list">${rows || `<div class="db-phase">${t('disassembleEmptyLbl')}</div>`}</div>
    </div>`;
}
async function _disBook(id, qty) {
  const row = _disBookRows().find(b => b.it.id === id);
  if (!row) return;
  const max = typeof DISASSEMBLE_BATCH_MAX !== 'undefined' ? DISASSEMBLE_BATCH_MAX : 100;
  const n = Math.max(1, Math.min(qty, row.qty, max));
  const per = typeof BOOK_DISASSEMBLE_OUT !== 'undefined' ? BOOK_DISASSEMBLE_OUT : 2;
  if (!await gameConfirm(tVars('disBookConfirmFmt', { name: row.it.name, n, m: n * per }), { danger: true, ok: t('disassembleOneBtn') })) return;
  if (typeof netBookDisassemble === 'function') netBookDisassemble(id, n);
}
function _disToggle(rowId) { if (_disSel.has(rowId)) _disSel.delete(rowId); else _disSel.add(rowId); updateDisassembleUI(); }
function _disShown() { return _disRows().filter(r => _disKind === 'all' || _disKindOf(r.it) === _disKind); }
function _disToggleRarity(r) {
  const ids = _disShown().filter(x => x.it.rarity === r).map(x => x.it.rowId);
  const on = ids.every(id => _disSel.has(id));
  ids.forEach(id => on ? _disSel.delete(id) : _disSel.add(id));
  updateDisassembleUI();
}
function _disToggleAll() {
  const ids = _disShown().map(x => x.it.rowId);
  const on = ids.length && ids.every(id => _disSel.has(id));
  ids.forEach(id => on ? _disSel.delete(id) : _disSel.add(id));
  updateDisassembleUI();
}
async function _disassembleSelected() {
  if (!player) return;
  const picked = _disRows().filter(r => _disSel.has(r.it.rowId));
  if (!picked.length) return;
  const max = typeof DISASSEMBLE_BATCH_MAX !== 'undefined' ? DISASSEMBLE_BATCH_MAX : 100;
  const list = picked.slice(0, max);
  let mn = 0, mx = 0;
  list.forEach(r => { mn += r.range[0]; mx += r.range[1]; });
  // Ценное (эпик+, питомцы, руны от редкой) — перечисляется в подтверждении
  // поимённо, чтобы его не разобрали случайно вместе с пачкой зелёных.
  const pricey = list.filter(r => ['epic', 'legendary'].includes(r.it.rarity) || r.it.slot === 'pet'
    || (r.it.slot === 'rune' && r.it.rarity !== 'uncommon'));
  const names = pricey.slice(0, 8).map(r => '• ' + r.it.name + (r.it.enhance ? ' +' + r.it.enhance : '')).join('\n');
  const msg = tVars('disassembleManyConfirmFmt', { n: list.length, min: mn, max: mx })
    + (pricey.length ? '\n\n' + t('disassembleValuableLbl') + '\n' + names + (pricey.length > 8 ? '\n…' : '') : '');
  if (!await gameConfirm(msg, { danger: true, ok: t('disassembleOneBtn') })) return;
  if (typeof netItemDisassembleMany === 'function') netItemDisassembleMany(list.map(r => r.it.rowId));
  list.forEach(r => _disSel.delete(r.it.rowId));
}

// Disassembling is irreversible, so it asks first and says exactly what the
// item is and the range it could pay.
async function _disassembleConfirm(idx) {
  if (!player) return;
  const it = player.inventory[idx];
  if (!it) return;
  const range = _disRange(it);
  if (!range) return;
  if (!await gameConfirm(tVars('disassembleConfirmFmt', { name: it.name, min: range[0], max: range[1] }), { danger: true, ok: t('disassembleOneBtn') })) return;
  if (typeof netItemDisassemble === 'function') netItemDisassemble(idx, it.id, it.enhance || 0);
}

// ── Loot boxes ────────────────────────────────────────────
// Пул — общий с сервером (boxLootPool, shared/definitions.js). Здесь стоял
// свой список слотов, и он был ПРАВ, а сервер выдавал шире: панель обещала
// десять предметов, сервер мог отдать двадцать четыре. Теперь список один, и
// разойтись им нечем.
//
// Оружие фильтруется по классу дополнительно, и только здесь: панель
// показывает то, что игроку пригодится. Сервер этого не делает — из ящика
// по-прежнему может прийти оружие чужого класса.
function _boxCandidates(rarity) {
  return boxLootPool(rarity).filter(d =>
    d.slot !== 'weapon' || (d.forClass && player && d.forClass.includes(player.type)));
}

// Сундук Арены Хаоса: всё содержимое известно заранее — Liberty, шесть
// баф-зелий по N штук и звёздные осколки.
function _chestContentsHtml(c) {
  const def = id => (typeof CRAFT_MATS !== 'undefined' && CRAFT_MATS.find(d => d.id === id))
    || (typeof ITEM_DEF !== 'undefined' && ITEM_DEF.find(d => d.id === id));
  const cell = (id, n) => {
    const d = def(id);
    return d ? `<span title="${d.name}" style="display:inline-flex;align-items:center;gap:2px;margin:3px 5px">${_itemIcon(d, 26)}<b>×${n}</b></span>` : '';
  };
  const bps = typeof CHEST_BUFF_POTION_IDS !== 'undefined' ? CHEST_BUFF_POTION_IDS : [];
  return `<div class="box-odds-row">
      <div class="box-odds-hdr" style="color:#7ee0c0">${_nexumIconHtml(18)} ${c.nexum || 0} Liberty</div>
    </div>
    ${c.buffPotions ? `<div class="box-odds-row"><div class="box-odds-hdr">${t('chestBuffs')} ×${c.buffPotions}</div>
      <div class="box-odds-icons">${bps.map(id => cell(id, c.buffPotions)).join('')}</div></div>` : ''}
    ${c.shards ? `<div class="box-odds-row"><div class="box-odds-icons">${cell(typeof CHEST_SHARD_ID !== 'undefined' ? CHEST_SHARD_ID : 'star_shard', c.shards)}</div></div>` : ''}`;
}

function openBoxModal(idx) {
  if (!player) return;
  const it = player.inventory[idx];
  if (!it) return;
  const boxDef = BOX_DEF.find(b => b.id === it.id);
  if (!boxDef) return;
  const qty = it.qty || 1;
  const rc = RARITY_COLOR[boxDef.rarity] || '#aea599';

  // Fixed-payout bag (nexumReward, no odds): there's nothing to roll, so the
  // "contents" line just names the Liberty amount instead of a rarity table.
  const contentsHtml = boxDef.contents
    ? _chestContentsHtml(boxDef.contents)
    : boxDef.nexumReward
    ? `<div class="box-odds-row">
        <div class="box-odds-hdr" style="color:#7ee0c0">${_nexumIconHtml(18)} ${boxDef.nexumReward} Liberty</div>
      </div>`
    : boxDef.odds.map(o => {
        const rcO = RARITY_COLOR[o.rarity] || '#aea599';
        const cands = _boxCandidates(o.rarity);
        const icons = cands.map(c => `<span title="${c.name}" style="display:inline-block;margin:2px">${_itemIcon(c, 26)}</span>`).join('');
        return `<div class="box-odds-row">
          <div class="box-odds-hdr" style="color:${rcO}">${_RARITY_NAMES[o.rarity] || o.rarity} · <b>${Math.round(o.chance * 100)}%</b></div>
          <div class="box-odds-icons">${icons || '—'}</div>
        </div>`;
      }).join('');

  closeInvItemModal();
  const ov = document.createElement('div');
  ov.id = 'inv-item-modal-ov';
  ov.className = 'imod-overlay';
  ov.onclick = closeInvItemModal;
  ov.innerHTML = `<div class="imod-box" onclick="event.stopPropagation()" style="max-width:380px;max-height:80vh;overflow-y:auto">
    <div class="imod-hdr">
      <span class="imod-big-icon">${_itemIcon(boxDef, 52)}</span>
      <div class="imod-title-block">
        <div class="imod-name" style="color:${rc}">${boxDef.name}</div>
        <div class="imod-sub"><span style="color:${rc}">${_RARITY_NAMES[boxDef.rarity] || boxDef.rarity}</span> · ${t('boxSlotName')} · ×${qty}</div>
      </div>
      <button class="npc-close" onclick="closeInvItemModal()" style="touch-action:manipulation">✕</button>
    </div>
    <div style="font-size:11px;color:#968a7a">${boxDef.nexumReward || boxDef.contents ? '' : t('boxOpensRandomHint')}</div>
    <div class="box-odds-list">${contentsHtml}</div>
    <div class="imod-btns">
      <button class="imod-btn imod-equip" onclick="openLootBox(${idx})">${t('openBtn')}</button>
    </div>
  </div>`;
  document.getElementById('app').appendChild(ov);
}

// Settled server-side ('openLootBox', server/index.js) — used to roll both
// the rarity and the resulting item right here, reaching the server only via
// the next saveProgress. The server owns both rolls and the grant now; this
// just asks and waits for onBoxOpened to report what it got.
function openLootBox(idx) {
  if (!player) return;
  const it = player.inventory[idx];
  if (!it) return;
  const boxDef = BOX_DEF.find(b => b.id === it.id);
  if (!boxDef) return;
  if (!invHasSpace()) { dmgNum(player.x, player.y - 30, t('invFull'), '#f17e8b'); return; }
  if (typeof netOpenLootBox === 'function') netOpenLootBox(it.id);
  closeInvItemModal();
}

// The payload is the server's raw craft.openBox() return (server/db/repos/
// craft.js) — {boxId, nexumReward} for a fixed-payout bag, {boxId, rarity,
// itemId, rowId} for an ordinary roll. Resolved to a full item def here
// rather than trusting a pre-built one, same "server names it, client looks
// it up" rule as everywhere else items are granted.
function onBoxOpened({ itemId, nexumReward, contents } = {}) {
  if (!player) return;
  if (contents) {
    dmgNum(player.x, player.y - 30, '+' + (contents.nexum || 0) + ' Liberty', '#7ee0c0');
    if (contents.buffPotions) setTimeout(() => player && dmgNum(player.x, player.y - 50, '+' + t('chestBuffs') + ' ×' + contents.buffPotions, '#ffd36b'), 350);
    if (contents.shards) setTimeout(() => player && dmgNum(player.x, player.y - 70, '+' + contents.shards + '× ' + ((ITEM_DEF.find(d => d.id === 'star_shard') || CRAFT_MATS.find(d => d.id === 'star_shard') || {}).name || 'shard'), '#c9a7ff'), 700);
    return;
  }
  if (nexumReward) {
    dmgNum(player.x, player.y - 30, '+' + nexumReward + ' Liberty', '#7ee0c0');
    return;
  }
  const item = itemId ? ITEM_DEF.find(d => d.id === itemId) : null;
  if (!item) return;
  dmgNum(player.x, player.y - 30, '+ ' + item.name, RARITY_COLOR[item.rarity] || '#c4a276');
}

function onOpenBoxError(msg) {
  _marketToast(msg || t('purchaseErrorLbl'), 'err');
}

// ── Заточка: отдельная панель, а не всегда открытый блок ───────────────────
// Раньше выбор камня сидел прямо под статами предмета, разница между
// «обычным» и «безопасным» была только в title= (тултип, которого на
// сенсорном экране никто не видит — см. .imod-enh-warn выше), а нажатие
// применяло результат мгновенно: без паузы, без какого-либо признака
// попытки кроме летящей цифры над персонажем. Кнопка «Заточка» на самом
// предмете открывает отдельный шаг — выбор с текстовым объяснением обоих
// камней, затем анимация попытки, и только потом явный ✅/❌/💥 — прежде чем
// панель вернётся к предмету.
let _enhAnim = null;            // { kind:'inv'|'eq', key, at } — set while a request is in flight
let _enhResultContinue = null;  // the one function the result view's button/timeout may call
let _enhGen = 0;                // bumped on every modal close and every new attempt — see closeInvItemModal
const _ENH_ANIM_MS = 1100;      // minimum time the "in progress" view stays up
const _ENH_RESULT_HOLD_MS = 1600; // how long the result auto-advances after, if not tapped

function openEnhancePanel(kind, key) {
  if (!player) return;
  const it = kind === 'inv' ? player.inventory[key] : player.equipment[key];
  const ov = document.getElementById('inv-item-modal-ov');
  const box = ov && ov.querySelector('.imod-box');
  if (!it || !box) return;
  const enh = it.enhance || 0;
  const canEnh = enh < _ENH_MAX;
  const rc = RARITY_COLOR[it.rarity] || '#aea599';
  const backFn = kind === 'inv' ? `openInvItemModal(${key})` : `openEqItemModal('${key}')`;

  let body;
  if (canEnh) {
    const next1 = _enhBonusAt(it, 1);
    const nextParts = [];
    if (next1.atk) nextParts.push(`+${next1.atk} ATK`);
    if (next1.def) nextParts.push(`+${next1.def} DEF`);
    if (next1.hp)  nextParts.push(`+${next1.hp} HP`);
    const rate = _enhSuccessRate(enh);
    const rateColor = rate >= 80 ? '#98e456' : rate >= 50 ? '#e6ac19' : rate >= 30 ? '#e69419' : '#eb4e61';
    const normQty  = _enhStoneQty('norm_stone');
    const blessQty = _enhStoneQty('bless_stone');
    const heroQty  = _enhStoneQty('hero_stone');
    const shardQty = _enhMatTotal('star_shard');
    const keyLit = kind === 'inv' ? String(key) : `'${key}'`;
    const forKey = kind + ':' + key + ':' + enh;
    if (_enhBoostFor !== forKey) { _enhBoost = 0; _enhBoostFor = forKey; }
    const steps = _enhBoostClamp(enh);
    const maxSteps = enhanceBoostMaxSteps(enh);
    const boosted = enhanceBoostedRate(enh, steps);
    const canMore = steps < maxSteps && shardQty >= (steps + 1) * _ENH_BOOST_COST;
    const maxPct = typeof ENHANCE_BOOST_MAX_PCT === 'number' ? ENHANCE_BOOST_MAX_PCT : 90;
    // Девять делений по 10%: оранжевые — свой шанс, голубые — добавлено
    // осколками, пустые — до потолка.
    const cells = [];
    for (let p = 10; p <= maxPct; p += 10) {
      cells.push(`<span class="enh-boost-cell${p <= rate ? ' is-base' : p <= boosted ? ' is-boost' : ''}"></span>`);
    }
    const boostBlock = maxSteps > 0 ? `
        <div class="enh-boost">
          <div class="enh-boost-hdr">
            <img src="/images/material/shard.png" width="16" height="16">
            <span>${t('enhBoostLbl')}</span>
            <span class="enh-boost-have">${tVars('enhBoostHaveFmt', { n: shardQty })}</span>
          </div>
          <div class="enh-boost-bar">${cells.join('')}</div>
          <div class="enh-boost-ctl">
            <button class="enh-boost-btn${steps > 0 ? '' : ' disabled'}" onclick="_stepEnhBoost('${kind}',${keyLit},-1)">−</button>
            <div class="enh-boost-val">
              <b>${boosted}%</b>
              <span>${steps ? tVars('enhBoostCostFmt', { n: steps * _ENH_BOOST_COST, pct: steps * 10 }) : t('enhBoostNone')}</span>
            </div>
            <button class="enh-boost-btn${canMore ? '' : ' disabled'}" onclick="_stepEnhBoost('${kind}',${keyLit},1)">+</button>
          </div>
        </div>` : '';
    // Single-quoted, not JSON.stringify: this whole thing lands inside a
    // double-quoted onclick="...", and JSON.stringify('weapon') comes out
    // itself double-quoted — closing that attribute early. That was the
    // exact reason enhancing an EQUIPPED item's stone buttons silently did
    // nothing at all: the onclick the browser actually parsed was the
    // truncated `enhanceEqItem(`, an incomplete call it can't compile, so
    // clicking through never even reached netEnhanceItem. Slot names are
    // plain identifiers (weapon, helmet, ring, …), so a bare single-quoted
    // literal is safe here the way it already was for unequipFromModal.
    body = `
      <div class="imod-enh-block">
        <div class="imod-enh-title">${tVars('enhanceTitleFmt', { cur: enh > 0 ? '+' + enh : '0', next: '<span style="color:#e69419">+' + (enh + 1) + '</span>' })}</div>
        ${nextParts.length ? `<div class="imod-enh-preview">${nextParts.join(' · ')}</div>` : ''}
        <div class="imod-enh-chance">${tVars('enhChanceFmt', { rate: `<b style="color:${rateColor}">${rate}</b>` })}</div>
      </div>
      <div class="enh-opt-card">
        <div class="enh-opt-hdr">
          <img src="/images/norm.png" width="20" height="20" style="image-rendering:pixelated">
          <span class="enh-opt-title">${t('enhNormalCardTitle')}</span>
          <span class="enh-opt-qty">×${normQty}</span>
        </div>
        <div class="enh-opt-desc">${t('enhNormalCardDesc')}</div>
        <button class="imod-btn enh-opt-btn${normQty > 0 ? '' : ' disabled'}" onclick="_beginEnhance('${kind}',${keyLit},'norm')">${t('enhTryBtnLbl')}</button>
      </div>
      <div class="enh-opt-card enh-opt-safe">
        <div class="enh-opt-hdr">
          <img src="/images/bless.png" width="20" height="20" style="image-rendering:pixelated">
          <span class="enh-opt-title">${t('enhSafeCardTitle')}</span>
          <span class="enh-opt-qty">×${blessQty}</span>
        </div>
        <div class="enh-opt-desc">${t('enhSafeCardDesc')}</div>
        ${boostBlock}
        <button class="imod-btn enh-opt-btn${blessQty > 0 ? '' : ' disabled'}" onclick="_beginEnhance('${kind}',${keyLit},'bless')">${steps ? tVars('enhTryBoostedFmt', { n: boosted }) : t('enhTryBtnLbl')}</button>
      </div>
      <div class="enh-opt-card enh-opt-safe" style="border-color:rgba(91,200,255,.45);background:linear-gradient(135deg,rgba(40,120,170,.18),rgba(20,40,60,.25))">
        <div class="enh-opt-hdr">
          <img src="/images/hero.png" width="20" height="20" style="image-rendering:pixelated">
          <span class="enh-opt-title" style="color:#7fd8ff">${t('enhHeroCardTitle')}</span>
          <span class="enh-opt-qty">×${heroQty}</span>
        </div>
        <div class="enh-opt-desc">${t('enhHeroCardDesc')}</div>
        <button class="imod-btn enh-opt-btn${heroQty > 0 ? '' : ' disabled'}" onclick="_beginEnhance('${kind}',${keyLit},'hero')">${tVars('enhTryBoostedFmt', { n: 100 })}</button>
      </div>`;
  } else {
    body = `<div class="imod-enh-block"><div class="imod-enh-title" style="color:#e69419">${t('maxEnhanceLbl')}</div></div>`;
  }

  box.innerHTML = `
    <div class="imod-hdr">
      <button class="npc-close" onclick="${backFn}" style="touch-action:manipulation">←</button>
      <span class="imod-big-icon">${_itemIcon(it, 44)}</span>
      <div class="imod-title-block">
        <div class="imod-name" style="color:${rc}">${it.name}${enh ? ` <span style="color:#e69419">+${enh}</span>` : ''}</div>
      </div>
      <button class="npc-close" onclick="closeInvItemModal()" style="touch-action:manipulation">✕</button>
    </div>
    ${body}`;
}

// Re-validates the stone the same way enhanceItem/enhanceEqItem already did
// (a stale panel — someone else's window, a slow tap — could still show a
// button that's no longer affordable), switches the panel to the "in
// progress" view, and fires the real request. onEnhanceResult holds the
// reveal back until _ENH_ANIM_MS has visibly passed, so a fast server reply
// can never skip straight past the animation the player was just shown.
function _beginEnhance(kind, key, stoneType) {
  if (!player) return;
  const it = kind === 'inv' ? player.inventory[key] : player.equipment[key];
  if (!it) return;
  const _noPay = _enhCanPay(stoneType);
  if (_noPay) { dmgNum(player.x, player.y - 30, _noPay, '#f17e8b'); return; }
  _enhAnim = { kind, key, at: Date.now(), gen: ++_enhGen };
  const ov = document.getElementById('inv-item-modal-ov');
  const box = ov && ov.querySelector('.imod-box');
  if (box) {
    box.innerHTML = `
      <div class="imod-hdr" style="justify-content:flex-end">
        <button class="npc-close" onclick="closeInvItemModal()" style="touch-action:manipulation">✕</button>
      </div>
      <div class="enh-anim-wrap">
        <div class="enh-anim-ring">${_itemIcon(it, 40)}</div>
        <div class="enh-anim-lbl">${t('enhInProgressLbl')}</div>
      </div>`;
  }
  if (kind === 'inv') enhanceItem(key, stoneType);
  else enhanceEqItem(key, stoneType);
}

// Enhancing used to be resolved entirely here (roll the chance, spend the
// stone, bump .enhance) and only reach the server on the next autosave —
// which is exactly how an item could show up already at max enhance without
// ever touching a stone. The roll now happens server-side (see 'enhanceItem'
// in server/index.js); this just asks and waits for onEnhanceResult to apply
// whatever the server actually did.
function enhanceItem(idx, stoneType) {
  if (!player) return;
  const it = player.inventory[idx];
  if (!it) return;
  const enh = it.enhance || 0;
  if (enh >= _ENH_MAX) return;
  const _noPay = _enhCanPay(stoneType);
  if (_noPay) { dmgNum(player.x, player.y - 30, _noPay, '#f17e8b'); return; }
  // rowId names the exact copy. Without it the server matched on (id, enhance)
  // and enhanced whichever row came first, which is how enhancing one item
  // walked every identical one up alongside it.
  if (typeof netEnhanceItem === 'function') netEnhanceItem(it.id, enh, stoneType, null, it.rowId, stoneType === 'bless' ? _enhBoost : 0);
}

function openEqItemModal(slot) {
  if (!player) return;
  const it = player.equipment[slot];
  if (!it) return;
  if (it.slot === 'helper' && typeof openHelperItemModal === 'function') { openHelperItemModal('eq', slot); return; }

  const rc   = RARITY_COLOR[it.rarity] || '#aea599';
  const enh  = it.enhance || 0;
  const eb   = _enhBonus(it);

  const statRows = _itemStatRows(it, eb);

  closeInvItemModal();
  const ov = document.createElement('div');
  ov.id = 'inv-item-modal-ov';
  ov.className = 'imod-overlay';
  ov.onclick = closeInvItemModal;
  ov.innerHTML = `<div class="imod-box" onclick="event.stopPropagation()">
    <div class="imod-hdr">
      <span class="imod-big-icon">${_itemIcon(it, 52)}</span>
      <div class="imod-title-block">
        <div class="imod-name" style="color:${rc}">${it.name}${enh ? ` <span style="color:#e69419">+${enh}</span>` : ''}${_starBadge(it)}</div>
        <div class="imod-sub"><span style="color:${rc}">${_RARITY_NAMES[it.rarity]||it.rarity}</span> · ${_SLOT_NAMES[it.slot]||it.slot} · <span style="color:#eec276">${t('equippedLbl')}</span></div>
      </div>
      <button class="npc-close" onclick="closeInvItemModal()" style="touch-action:manipulation">✕</button>
    </div>
    <div class="imod-stats">${statRows.join('<br>') || '—'}${_runeSocketsHtml(it)}</div>
    <div class="imod-btns">
      <button class="imod-btn imod-equip" style="background:linear-gradient(135deg,#381c1f,#672d34);color:#f28a96" onclick="unequipFromModal('${slot}')">${t('unequipBtn')}</button>
      <button class="imod-btn imod-enhance-btn" onclick="openEnhancePanel('eq','${slot}')">${iconHTML('hammer',16,'currentColor')} ${t('enhanceBtnLbl')}</button>
    </div>
    ${_starBtnHtml(it, 'eq', slot)}
    ${_chatShareBtnHtml(it)}
  </div>`;
  document.getElementById('app').appendChild(ov);
}

function unequipFromModal(slot) {
  closeInvItemModal();
  unequipItem(slot);
}

// Same server round-trip as enhanceItem above, targeting an equipped slot
// instead of an inventory index.
function enhanceEqItem(slot, stoneType) {
  if (!player) return;
  const it = player.equipment[slot];
  if (!it) return;
  const enh = it.enhance || 0;
  if (enh >= _ENH_MAX) return;
  const _noPay = _enhCanPay(stoneType);
  if (_noPay) { dmgNum(player.x, player.y - 30, _noPay, '#f17e8b'); return; }
  if (typeof netEnhanceItem === 'function') netEnhanceItem(it.id, enh, stoneType, slot, null, stoneType === 'bless' ? _enhBoost : 0);
}

// Applies whatever server/index.js's 'enhanceItem' handler actually rolled.
// inventorySync (js/network.js) lands first on the same socket and already
// wrote the new inventory/equipment into `player` — this only decides WHEN
// and HOW the user finds out. A server reply on a good connection can land
// well under a second — reopening the item modal instantly, as this used to,
// made the "in progress" view from _beginEnhance flash for a frame or not
// show at all, and the only thing marking success vs. failure was a floating
// number over the character, easy to miss if the modal was covering them.
// Held back to _ENH_ANIM_MS so the animation always gets to play out, then
// handed to _revealEnhanceResult for the actual ✅/❌/💥.
function onEnhanceResult({ id, slot, outcome, newEnhance, rowId, from } = {}) {
  if (!player) return;
  const startedAt = _enhAnim ? _enhAnim.at : null;
  const gen = _enhAnim ? _enhAnim.gen : -1;
  _enhAnim = null;
  const wait = startedAt != null ? Math.max(0, _ENH_ANIM_MS - (Date.now() - startedAt)) : 0;
  setTimeout(() => _revealEnhanceResult({ id, slot, outcome, newEnhance, rowId, from, gen }), wait);
}

function _revealEnhanceResult({ id, slot, outcome, newEnhance, rowId, from, gen }) {
  if (!player) return;
  // Окно этой попытки уже закрыто (или вместо него открыт другой предмет) —
  // цифра над персонажем ниже всё равно покажет итог, но окна не трогаем.
  const live = gen === _enhGen;
  const iconName = outcome === 'success' ? 'checkCircle' : outcome === 'fail' ? 'xCircle' : 'burst';
  const iconColor = outcome === 'success' ? '#98e456' : outcome === 'fail' ? '#f17e8b' : '#eb4e61';
  const icon = iconHTML(iconName, 48, iconColor);
  const cls  = outcome === 'success' ? 'success' : outcome === 'fail' ? 'fail' : 'burn';
  // Промах безопасного камня снимает одну заточку — говорим, до какой.
  const dropped = outcome === 'fail' && Number.isFinite(from) && Number.isFinite(newEnhance) && newEnhance < from;
  const text = outcome === 'success' ? tVars('enhSuccessToast', { n: newEnhance })
    : outcome === 'burned' ? t('itemBurnedToast')
    : dropped ? tVars('enhFailedDownToast', { n: newEnhance }) : t('enhFailedToast');
  // Kept alongside the in-modal indicator, not replaced by it — a player
  // who has already closed the panel (see below) still gets the same
  // floating-number feedback every other reward in the game uses.
  dmgNum(player.x, player.y - 30, text, outcome === 'success' ? '#e69419' : outcome === 'fail' ? '#f17e8b' : '#eb4e61');

  if (!live) return;

  let done = false;
  const advance = () => {
    if (done || gen !== _enhGen) return;
    done = true;
    _enhResultContinue = null;
    // The player may have dismissed the panel while the animation/result
    // were up — closeInvItemModal only clears _enhResultContinue, so this is
    // the one place that actually has to check: reopening a modal nobody
    // asked to see again would be worse than saying nothing further.
    if (!document.getElementById('inv-item-modal-ov')) return;
    if (outcome === 'burned') { closeInvItemModal(); return; }
    if (slot) { openEqItemModal(slot); return; }
    // By row when the server named one — the inventory can hold two copies of
    // the same item at the same level, and identity alone reopens whichever
    // comes first. Identity stays as the fallback.
    let idx = rowId != null
      ? player.inventory.findIndex(i => i && i.rowId === rowId)
      : -1;
    if (idx < 0) {
      idx = player.inventory.findIndex(i => i && i.id === id && (i.enhance || 0) === newEnhance);
    }
    if (idx >= 0) openInvItemModal(idx); else closeInvItemModal();
  };
  _enhResultContinue = advance;

  const ov = document.getElementById('inv-item-modal-ov');
  const box = ov && ov.querySelector('.imod-box');
  if (!box) { advance(); return; }
  box.innerHTML = `
    <div class="imod-hdr" style="justify-content:flex-end">
      <button class="npc-close" onclick="closeInvItemModal()" style="touch-action:manipulation">✕</button>
    </div>
    <div class="enh-result-wrap">
      <div class="enh-result-icon">${icon}</div>
      <div class="enh-result-lbl ${cls}">${text}</div>
      <button class="imod-btn imod-equip" style="width:100%" onclick="_enhResultContinue&&_enhResultContinue()">${t('enhContinueBtnLbl')}</button>
    </div>`;
  setTimeout(advance, _ENH_RESULT_HOLD_MS);
}

function onEnhanceError(msg) {
  _marketToast(msg || t('purchaseErrorLbl'), 'err');
  // A rejection (stone spent elsewhere first, item gone, whatever else the
  // server refused) means onEnhanceResult never fires for this attempt — so
  // without this, a panel _beginEnhance already switched to "Идёт заточка…"
  // would sit there forever, since nothing else was ever going to move it
  // on. Back to the choice screen for whichever item was mid-attempt, same
  // as the animation would have led to on a real reply.
  if (_enhAnim) {
    const { kind, key, gen } = _enhAnim;
    _enhAnim = null;
    if (gen !== _enhGen) return; // окно этой попытки уже закрыто
    const it = kind === 'inv' ? player?.inventory[key] : player?.equipment[key];
    if (it) openEnhancePanel(kind, key);
    else closeInvItemModal();
  }
}


// ─────────────────────────────────────────────────────────
//  СЕЗОН — rotating kill quests + points leaderboard
// ─────────────────────────────────────────────────────────
// Points and quest progress are server-owned (see the season handlers in
// server/index.js); everything here renders what arrived and asks for a
// refresh, it never computes a point itself.
function _positionSeasonBtn() {
  const evBtn = document.getElementById('events-btn');
  const btn   = document.getElementById('season-btn');
  if (!btn || !evBtn) return;
  const eTop = parseFloat(evBtn.style.top) || 0;
  btn.style.top       = (eTop + 28 + 4) + 'px';
  btn.style.left      = evBtn.style.left;
  btn.style.width     = evBtn.style.width;
  btn.style.right     = 'auto';
  btn.style.transform = 'none';
}

function showSeasonBtn() {
  const btn = document.getElementById('season-btn');
  if (btn) { btn.dataset.shown = '1'; btn.style.display = _hudSubBtnDisplay(); _positionSeasonBtn(); }
}

// Stacks directly below the Season button, same offset every other button in
// this column uses.
function _positionCodexBtn() {
  const seasonBtn = document.getElementById('season-btn');
  const btn        = document.getElementById('codex-btn');
  if (!btn || !seasonBtn) return;
  const sTop = parseFloat(seasonBtn.style.top) || 0;
  btn.style.top       = (sTop + 28 + 4) + 'px';
  btn.style.left      = seasonBtn.style.left;
  btn.style.width     = seasonBtn.style.width;
  btn.style.right     = 'auto';
  btn.style.transform = 'none';
}

function showCodexBtn() {
  const btn = document.getElementById('codex-btn');
  if (btn) { btn.dataset.shown = '1'; btn.style.display = _hudSubBtnDisplay(); _positionCodexBtn(); }
}

// ── Достижения ──────────────────────────────────────────────────────────────
// Постоянные цели на весь аккаунт (ACHIEVEMENTS, shared/definitions.js).
// Счётчики и «уже забрано» — с сервера (achState); здесь только рисуется,
// что пришло, и по тем же целям решается, гореть ли кнопке «Забрать».
// Выдачу сервер проверяет заново (server/achievements.js).
let _achState = { ready: false, metrics: {}, claimed: [] };
let _achCat = 'runes';
let _achBusy = null;   // id, по которому только что нажали «Забрать»

const _ACH_CAT_ICON = { runes: '🔮', enhance: '⚒️', battle: '⚔️', craft: '🧪', social: '💬' };
// Цвет раздела — рамка карточки, если у метрики нет своего (у рун — цвет
// редкости, см. _achAccent).
const _ACH_CAT_COLOR = { runes: '#a58fc4', enhance: '#e3941d', battle: '#e8574f', craft: '#6fbf73', social: '#5aa9e6' };
// Значок цели: картинка из игры, где она есть, иначе эмодзи.
const _ACH_METRIC_IMG = {
  runeCommon: '/images/rune/armor/chp.png', runeUncommon: '/images/rune/armor/uhp.png',
  runeRare: '/images/rune/armor/rhp.png', runeEpic: '/images/rune/armor/ehp.png',
  runeLegendary: '/images/rune/armor/lhp.png', runeSocket: '/images/rune/weapon/wrare.png',
  runeFail: '/images/ore/cres.png', enhMax: '/images/bless.png', enhOk: '/images/norm.png',
  elite: '/images/material/shard.png', potionCraft: '/images/potion/atk.png', boxOpen: '/images/material/boxu.png',
};
const _ACH_METRIC_ICON = {
  runeReroll: '🎲', enhBurn: '🔥', kills: '⚔️', boss: '👹', lvl: '⭐',
  petCraft: '🐾', gearCraft: '🛡️', mktSell: '💰', mktBuy: '🛒', chat: '💬',
};
// Ступени лестницы одной метрики: бронза → серебро → золото → изумруд →
// легендарная. Длинные лестницы (заточка, уровень) растягиваются на те же пять.
const _ACH_TIERS = ['bronze', 'silver', 'gold', 'emerald', 'legend'];
const _ACH_ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];

function _achProgress(a) { return Number((_achState.metrics || {})[a.metric] || 0); }
function _achClaimed(a) { return (_achState.claimed || []).includes(a.id); }
function _achClaimable(a) { return _achState.ready && !_achClaimed(a) && _achProgress(a) >= a.target; }
function _achReadyCount(cat) {
  return ACHIEVEMENTS.filter(a => (!cat || ACH_METRICS[a.metric].cat === cat) && _achClaimable(a)).length;
}

function _achName(a) {
  return tVars('achM_' + a.metric, { n: Number(a.target).toLocaleString('ru-RU') });
}
// Номер ступени в лестнице своей метрики и её металл.
function _achStep(a) {
  const ladder = ACHIEVEMENTS.filter(x => x.metric === a.metric).sort((x, y) => x.target - y.target);
  const i = Math.max(0, ladder.indexOf(a));
  const tier = ladder.length <= 1 ? 0 : Math.round((i / (ladder.length - 1)) * (ladder.length <= 3 ? 2 : 4));
  return { i, n: ladder.length, tier: _ACH_TIERS[tier] };
}
function _achAccent(a) {
  const m = ACH_METRICS[a.metric] || {};
  if (m.rarity && typeof RARITY_COLOR !== 'undefined') return RARITY_COLOR[m.rarity];
  return _ACH_CAT_COLOR[m.cat] || '#c4a276';
}
function _achIconHTML(a, big) {
  const img = _ACH_METRIC_IMG[a.metric];
  return img ? `<img class="ach-ico-img${big ? ' big' : ''}" src="${img}" alt="">`
    : `<span class="ach-ico-emo${big ? ' big' : ''}">${_ACH_METRIC_ICON[a.metric] || '★'}</span>`;
}

// Картинка и подпись награды — из того же каталога, что и инвентарь.
function _achRewardInfo(r) {
  if (r.t === 'gold') return { img: '', ico: '🪙', name: `${Number(r.n).toLocaleString('ru-RU')} ${t('achGold')}`, col: '#ffd35c' };
  if (r.t === 'nexum') return { img: '/images/nexum-coin_v2.png', name: `${Number(r.n).toLocaleString('ru-RU')} Liberty`, col: '#7fd3ff' };
  const id = r.itemId || (r.t === 'rune' ? runeCatalogId(r.kind, r.rarity) : r.id);
  const def = itemCatalogBase(id);
  const rar = r.t === 'rune' ? (r.rarity || (def && def.rarity)) : (def && def.rarity);
  const col = (typeof RARITY_COLOR !== 'undefined' && RARITY_COLOR[rar]) || '#c4a276';
  const name = r.t === 'rune'
    ? `${(def && def.name) || t('achRune')} · ${(typeof _RARITY_NAMES !== 'undefined' && _RARITY_NAMES[rar]) || rar}`
    : ((def && def.name) || id);
  const qty = r.t === 'item' && (r.qty || 1) > 1 ? ` ×${Number(r.qty).toLocaleString('ru-RU')}` : '';
  return { img: (def && def.img) || '', name: name + qty, col, rar };
}
function _achRewardHTML(r) {
  const x = _achRewardInfo(r);
  const pic = x.img ? `<img class="ach-rw-img" src="${x.img}" alt="">` : `<span class="ach-rw-ico">${x.ico || '★'}</span>`;
  return `<span class="ach-rw" style="--rc:${x.col}">${pic}<span>${x.name}</span></span>`;
}

function _achRowHTML(a) {
  const claimed = _achClaimed(a), ok = _achClaimable(a);
  const cur = Math.min(_achProgress(a), a.target);
  const pct = Math.max(0, Math.min(100, Math.floor((cur / Math.max(1, a.target)) * 100)));
  const st = _achStep(a);
  const state = claimed ? 'done' : ok ? 'ready' : (cur > 0 ? 'going' : 'idle');
  const right = claimed ? `<span class="ach-stamp">✓ ${t('achClaimedLbl')}</span>`
    : ok ? `<button class="ach-claim" ${_achBusy === a.id ? 'disabled' : ''} onclick="claimAchievement('${a.id}')">${t('achClaimBtn')}</button>`
    : `<span class="ach-pct">${pct}%</span>`;
  return `
    <div class="ach-card ${state}" style="--ac:${_achAccent(a)}">
      <div class="ach-medal ${st.tier}">
        ${_achIconHTML(a)}
        <i class="ach-step">${_ACH_ROMAN[st.i] || st.i + 1}</i>
      </div>
      <div class="ach-body">
        <div class="ach-top">
          <div class="ach-titles">
            <div class="ach-title">${_achName(a)}</div>
            <div class="ach-sub">${t('achStageLbl')} ${st.i + 1}/${st.n} · ${cur.toLocaleString('ru-RU')} / ${Number(a.target).toLocaleString('ru-RU')}</div>
          </div>
          ${right}
        </div>
        <div class="ach-bar"><div class="ach-bar-fill" style="width:${claimed ? 100 : pct}%"></div></div>
        <div class="ach-rws">${a.rewards.map(_achRewardHTML).join('')}</div>
      </div>
    </div>`;
}

function _achHeroHTML() {
  const total = ACHIEVEMENTS.length;
  const done = ACHIEVEMENTS.filter(_achClaimed).length;
  const inCat = ACHIEVEMENTS.filter(a => ACH_METRICS[a.metric].cat === _achCat);
  const catDone = inCat.filter(_achClaimed).length;
  const ready = _achReadyCount(null);
  const pct = Math.round((done / Math.max(1, total)) * 100);
  return `
    <div class="ach-hero" style="--cc:${_ACH_CAT_COLOR[_achCat] || '#e3941d'}">
      <div class="ach-ring" style="--p:${pct}">
        <div class="ach-ring-in"><b>${done}</b><span>/ ${total}</span></div>
      </div>
      <div class="ach-hero-txt">
        <div class="ach-hero-title">🏆 ${t('achTotalLbl')}</div>
        <div class="ach-hero-cat">${_ACH_CAT_ICON[_achCat] || ''} ${t('achCat_' + _achCat)}: <b>${catDone} / ${inCat.length}</b></div>
        <div class="ach-hero-bar"><i style="width:${Math.round((catDone / Math.max(1, inCat.length)) * 100)}%"></i></div>
        ${ready ? `<div class="ach-hero-ready">✨ ${tVars('achReadyLbl', { n: ready })}</div>` : ''}
      </div>
    </div>`;
}

function _renderAchPanel() {
  const body = document.getElementById('ach-panel-body');
  const tabs = document.getElementById('ach-tabs');
  if (!body || !tabs) return;
  tabs.innerHTML = ACH_CATEGORIES.map(c => {
    const n = _achReadyCount(c);
    return `<button class="rating-tab${c === _achCat ? ' active' : ''}" onclick="switchAchCat('${c}')">${_ACH_CAT_ICON[c] || ''} ${t('achCat_' + c)}${n ? `<i class="ach-badge">${n}</i>` : ''}</button>`;
  }).join('');
  if (!_achState.ready) {
    body.innerHTML = `<div class="s4-wrap"><div class="s4-empty">${t('achSoon')}</div></div>`;
    return;
  }
  const list = ACHIEVEMENTS.filter(a => ACH_METRICS[a.metric].cat === _achCat);
  // Готовые к выдаче — сверху, полученные — вниз, остальные — как в каталоге.
  const rank = a => (_achClaimable(a) ? 0 : _achClaimed(a) ? 2 : 1);
  const sorted = list.map((a, i) => ({ a, i })).sort((x, y) => rank(x.a) - rank(y.a) || x.i - y.i).map(x => x.a);
  body.innerHTML = `<div class="s4-wrap ach-wrap">${_achHeroHTML()}${sorted.map(_achRowHTML).join('')}</div>`;
}

// ── окно «Достижение выполнено!» ────────────────────────────────────────────
// Что именно пришло — из ответа сервера (granted), а не из каталога: у руны
// показываются ВЫПАВШИЕ характеристики, их каталог не знает.
function showAchClaimed(id, granted) {
  const a = achievementById(id);
  if (!a) return;
  document.getElementById('ach-win-ov')?.remove();
  const st = _achStep(a);
  const rows = (Array.isArray(granted) && granted.length ? granted : a.rewards).map(g => {
    const x = _achRewardInfo(g);
    const pic = x.img ? `<img src="${x.img}" alt="">` : `<span>${x.ico || '★'}</span>`;
    const lines = (g.t === 'rune' && Array.isArray(g.stats)) ? `<div class="ach-win-stats">${g.stats.map(sl => {
      const col = RUNE_QUALITY_COLOR[sl.q] || '#aea599';
      return `<span style="--qc:${col}"><i></i>${RUNE_STAT_NAME[sl.stat] || sl.stat} <b>+${runeStatPct(x.rar, sl.q)}%</b></span>`;
    }).join('')}</div>` : '';
    return `<div class="ach-win-rw" style="--rc:${x.col}"><div class="ach-win-pic">${pic}</div><div><div class="ach-win-name">${x.name}</div>${lines}</div></div>`;
  }).join('');
  const ov = document.createElement('div');
  ov.id = 'ach-win-ov';
  ov.className = 'ach-win-ov';
  ov.onclick = () => ov.remove();
  ov.innerHTML = `
    <div class="db-win-panel ach-win" onclick="event.stopPropagation()" style="--ac:${_achAccent(a)}">
      <div class="ach-win-rays"></div>
      <div class="ach-medal big ${st.tier}">${_achIconHTML(a, true)}<i class="ach-step">${_ACH_ROMAN[st.i] || st.i + 1}</i></div>
      <div class="db-win-title">${t('achWinTitle')}</div>
      <div class="db-win-sub">${_achName(a)}</div>
      <div class="ach-win-list">${rows}</div>
      <button class="db-win-btn" onclick="document.getElementById('ach-win-ov')?.remove()">${t('achWinBtn')}</button>
    </div>`;
  document.body.appendChild(ov);
}

function _refreshAchDot() {
  const btn = document.getElementById('ach-btn');
  if (btn) btn.classList.toggle('has-ready', _achReadyCount(null) > 0);
}

function onAchState(st) {
  _achState = { ready: !!(st && st.ready), metrics: (st && st.metrics) || {}, claimed: (st && st.claimed) || [] };
  _achBusy = null;
  _refreshAchDot();
  if (_achPanelOpen()) _renderAchPanel();
}

function openAchPanel() {
  const panel = document.getElementById('ach-panel');
  if (!panel) return;
  panel.style.display = 'flex';
  _renderAchPanel();
  if (typeof netAchSync === 'function') netAchSync();
}
function closeAchPanel() {
  const panel = document.getElementById('ach-panel');
  if (panel) panel.style.display = 'none';
}
function _achPanelOpen() { return document.getElementById('ach-panel')?.style.display === 'flex'; }
function switchAchCat(c) {
  if (!ACH_CATEGORIES.includes(c)) return;
  _achCat = c;
  _renderAchPanel();
}
function claimAchievement(id) {
  if (_achBusy) return;
  _achBusy = id;
  _renderAchPanel();
  if (typeof netAchClaim === 'function') netAchClaim(id);
}
function onAchError() {
  _achBusy = null;
  if (_achPanelOpen()) _renderAchPanel();
}

// Под кнопкой «Кодекс», тем же шагом, что и вся колонка.
function _positionAchBtn() {
  const codexBtn = document.getElementById('codex-btn');
  const btn = document.getElementById('ach-btn');
  if (!btn || !codexBtn) return;
  const cTop = parseFloat(codexBtn.style.top) || 0;
  btn.style.top       = (cTop + 28 + 4) + 'px';
  btn.style.left      = codexBtn.style.left;
  btn.style.width     = codexBtn.style.width;
  btn.style.right     = 'auto';
  btn.style.transform = 'none';
}
function showAchBtn() {
  const btn = document.getElementById('ach-btn');
  if (btn) { btn.dataset.shown = '1'; btn.style.display = _hudSubBtnDisplay(); _positionAchBtn(); }
}

// ── Оффлайн-фарм ────────────────────────────────────────────────────────────
// Окно выбора: сервер присылает список локаций с темпом ДЛЯ ЭТОГО игрока
// (offlineFarmInfo, server/offline-farm.js) — клиент ничего не считает сам,
// только показывает. «Начать» — в два нажатия: после старта игра закрывается.
const _OFARM_ARM_RU = { left: 'Левый коридор', top: 'Верхний коридор', bottom: 'Нижний коридор', right: 'Правый коридор' };
let _ofarmConfirm = null;   // id локации, на которой нажали «Начать» первый раз
let _ofarmPending = null;   // итог фарма, пришедший до входа в мир
let _ofarmLast = null;      // последний список локаций
let _ofarmError = '';
let _ofarmVipOk = true;      // есть ли сезонный билет (решает сервер, здесь — только вид)
let _ofarmDayOut = false;    // суточный лимит исчерпан (решает сервер)
let _ofarmOpen = null;       // id локации, у которой раскрыт список дропа

// Весь дроп локации — те же списки, что в бестиарии (кнопка «Монстры»):
// оффлайн крутит те же таблицы (server/offline-farm.js), значит и показывать
// надо их же, а не свою копию.
function _ofarmDropHtml(id) {
  const loc = (typeof offlineFarmLocation === 'function') ? offlineFarmLocation(id) : null;
  if (!loc) return '';
  let html;
  if (loc.kind === 'farmZone') html = _farmZoneMonsterListHtml({ noGems: true });
  else if (loc.kind === 'farmHigh') html = _farmHighMonsterListHtml({ noGems: true });
  else {
    const arm = ARM_NAMES.indexOf(loc.arm) + 1;
    const base = ENEMY_DEF.find(e => e.eid === loc.species[0]);
    if (!arm || !base) return '';
    const e = _liveEnemy(base, loc.lvl, armLocalLevel(loc.lvl), false, roomsInArm(arm) - 1);
    html = `<div class="mon-variant">${_monsterDropBodyHtml(e, arm, loc.lvl)}</div>`;
  }
  return `<div class="ofarm-drop">
    <div class="ofarm-drop-note">Каждое убийство в оффлайне бросает ту же таблицу, что и в игре, вместе со вторым броском за VIP, сезонный билет и вещи. Самоцветы для Кодекса в оффлайне не падают.</div>
    ${html}
  </div>`;
}

function offlineFarmToggleDrop(id) {
  _ofarmOpen = _ofarmOpen === id ? null : id;
  renderOfflineFarmPanel();
}

// «1 ч 5 мин», «7 ч», «12 мин».
function _ofarmDur(sec) {
  const h = Math.floor((sec || 0) / 3600), m = Math.floor(((sec || 0) % 3600) / 60);
  if (h && !m) return `${h} ч`;
  return (h ? `${h} ч ` : '') + `${m} мин`;
}

// Плитка добычи: иконка предмета, количество в углу, название под ней.
function _ofarmItemTile(it) {
  const def = (typeof _anyItemDef === 'function' && _anyItemDef(it.id)) || it;
  const rc = (typeof RARITY_COLOR !== 'undefined' && RARITY_COLOR[it.rarity || def.rarity]) || '#6a5f6b';
  const name = _escHtml(it.name || def.name || it.id);
  const qty = (it.qty || 1) > 1 ? `<span class="ofarm-tile-qty">×${_ofarmFmt(it.qty)}</span>` : '';
  return `<div class="ofarm-tile" title="${name}" style="border-color:${rc}66">
    <div class="ofarm-tile-ico">${_itemIcon(def, 30)}${qty}</div>
    <div class="ofarm-tile-name">${name}</div>
  </div>`;
}

function openOfflineFarmPanel() {
  const panel = document.getElementById('offline-farm-panel');
  if (!panel || !player) return;
  panel.style.display = 'flex';
  _ofarmConfirm = null; _ofarmError = ''; _ofarmOpen = null;
  const body = document.getElementById('offline-farm-panel-body');
  if (body) body.innerHTML = '<div class="ofarm-hint">Загрузка…</div>';
  if (typeof netOfflineFarmInfo === 'function') netOfflineFarmInfo();
}

function closeOfflineFarmPanel() {
  const panel = document.getElementById('offline-farm-panel');
  if (panel) panel.style.display = 'none';
  _ofarmConfirm = null;
}

function offlineFarmShowError(msg) {
  _ofarmError = msg || '';
  _ofarmConfirm = null;
  const panel = document.getElementById('offline-farm-panel');
  if (panel && panel.style.display !== 'none' && _ofarmLast) renderOfflineFarmPanel(_ofarmLast);
  else if (msg && player) dmgNum(player.x, player.y - 30, msg, '#f17e8b');
}

// Значки окна — свои, штрихом, в цвет текста: общий набор iconHTML не знает
// ни луны, ни монеты, а эмодзи на разных телефонах рисуются по-разному.
const _OFARM_SVG = {
  moon:  '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
  sword: '<path d="M14.5 17.5 3 6V3h3l11.5 11.5"/><path d="m13 19 6-6"/><path d="m16 16 4 4"/><path d="m19 21 2-2"/>',
  star:  '<path d="m12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/>',
  coin:  '<circle cx="12" cy="12" r="9"/><path d="M14.8 9a2 2 0 0 0-1.8-1h-2a2 2 0 0 0 0 4h2a2 2 0 0 1 0 4h-2a2 2 0 0 1-1.8-1"/><path d="M12 6v2m0 8v2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  lock:  '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  skull: '<path d="M12 3a8 8 0 0 0-5 14.2V20h10v-2.8A8 8 0 0 0 12 3z"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/>',
  zone:  '<path d="M3 20h18"/><path d="m5 20 4-9 3 5 2-3 5 7"/><circle cx="17" cy="6" r="2"/>',
  door:  '<path d="M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16"/><path d="M3 21h18"/><circle cx="14" cy="12" r="1"/>',
  bag:   '<path d="M6 7h12l1 14H5L6 7z"/><path d="M9 7a3 3 0 0 1 6 0"/>',
  up:    '<path d="m6 15 6-6 6 6"/>',
  ticket:'<path d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v2a2 2 0 0 0 0 4v2a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2v-2a2 2 0 0 0 0-4V8z"/><path d="M13 6v12" stroke-dasharray="2 2"/>',
  play:  '<path d="M7 4v16l13-8L7 4z"/>',
};
function _ofI(name, size = 16) {
  return `<svg class="of-svg" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${_OFARM_SVG[name] || ''}</svg>`;
}

function _ofarmLocName(l) {
  if (l.kind === 'farmZone') return 'Фарм-зона';
  if (l.kind === 'farmHigh') return 'Фарм зона 2';
  return _OFARM_ARM_RU[l.arm] || 'Коридор';
}
function _ofarmLocSub(l) {
  const lv = l.minLvl === l.maxLvl ? `ур. ${l.minLvl}` : `ур. ${l.minLvl}–${l.maxLvl}`;
  if (l.kind !== 'corridor') return `Монстры ${lv}`;
  const loc = (typeof offlineFarmLocation === 'function') ? offlineFarmLocation(l.id) : null;
  const d = loc && loc.species[0] ? ENEMY_DEF.find(e => e.eid === loc.species[0]) : null;
  return `Комната ${lv}${d ? ' · ' + d.name : ''}`;
}
function _ofarmFmt(n) { return Math.round(n || 0).toLocaleString('ru-RU'); }
// 215 000 → «215 тыс.», 1 530 000 → «1,53 млн» — в плитке темпа места мало.
function _ofarmShort(n) {
  n = Math.round(n || 0);
  if (n >= 1e6) return (n / 1e6).toLocaleString('ru-RU', { maximumFractionDigits: 2 }) + ' млн';
  if (n >= 1e4) return Math.round(n / 1e3).toLocaleString('ru-RU') + ' тыс.';
  return n.toLocaleString('ru-RU');
}
// Полоса-индикатор: доля 0..1, подпись слева и справа.
function _ofarmMeter(label, frac, right, cls = '') {
  const w = Math.max(0, Math.min(1, frac || 0)) * 100;
  return `<div class="of-meter ${cls}">
    <div class="of-meter-lbl"><span>${label}</span><b>${right}</b></div>
    <div class="of-meter-bar"><div style="width:${w.toFixed(1)}%"></div></div>
  </div>`;
}

function _ofarmRowHtml(l, best) {
  const name = _ofarmLocName(l), sub = _ofarmLocSub(l);
  const open = _ofarmOpen === l.id;
  const isBest = best && l.id === best.id;
  const kindCls = l.kind === 'corridor' ? 'k-corr' : l.kind === 'farmHigh' ? 'k-high' : 'k-zone';
  const ico = !l.open ? 'lock' : !l.ok ? 'skull' : (l.kind === 'corridor' ? 'door' : 'zone');
  const state = !l.open ? ' locked' : !l.ok ? ' tough' : '';
  const dropBtn = `<button class="of-btn-ghost${open ? ' open' : ''}" onclick="offlineFarmToggleDrop('${l.id}')">${_ofI('bag', 14)}${open ? 'Скрыть дроп' : 'Дроп'}</button>`;
  const head = `
    <div class="of-card-top" onclick="offlineFarmToggleDrop('${l.id}')">
      <div class="of-ico ${kindCls}">${_ofI(ico, 20)}</div>
      <div class="of-card-info">
        <div class="of-card-name">${name}${isBest ? `<span class="of-badge">${_ofI('star', 11)}Больше опыта</span>` : ''}</div>
        <div class="of-card-sub">${sub}</div>
      </div>
    </div>`;
  let mid;
  if (!l.open) {
    const lvl = (player && player.lvl) || 0;
    mid = _ofarmMeter(`${_ofI('lock', 12)} Откроется на ${l.reqLevel} уровне`, l.reqLevel ? lvl / l.reqLevel : 0, `${lvl} / ${l.reqLevel}`, 'm-lock');
  } else if (!l.ok) {
    mid = `<div class="of-warn">${_ofI('skull', 14)} Монстры слишком сильны — вы не переживёте бой</div>`;
  } else {
    const xpFrac = best && best.xpPerHour ? l.xpPerHour / best.xpPerHour : 0;
    mid = `
      <div class="of-stats">
        <div class="of-stat s-kill">${_ofI('sword', 15)}<b>${_ofarmShort(l.killsPerHour)}</b><span>убийств/ч</span></div>
        <div class="of-stat s-xp">${_ofI('star', 15)}<b>${_ofarmShort(l.xpPerHour)}</b><span>опыта/ч</span></div>
        <div class="of-stat s-gold">${_ofI('coin', 15)}<b>${_ofarmShort(l.goldPerHour)}</b><span>золота/ч</span></div>
      </div>
      ${_ofarmMeter('Опыт относительно лучшей', xpFrac, Math.round(xpFrac * 100) + '%', 'm-xp')}
      ${_ofarmMeter('Монстров по силам', l.reach, Math.round((l.reach || 0) * 100) + '%', l.reach < 1 ? 'm-warn' : 'm-ok')}`;
  }
  const confirm = _ofarmConfirm === l.id;
  const go = (l.open && l.ok && !_ofarmDayOut)
    ? `<button class="of-btn-go${confirm ? ' confirm' : ''}" onclick="offlineFarmStartTap('${l.id}')">${confirm ? 'Точно? Игра закроется' : _ofI('play', 13) + 'Начать'}</button>`
    : '';
  return `<div class="of-card${state}${isBest ? ' best' : ''}${open ? ' open' : ''}">
    ${head}${mid}
    <div class="of-card-foot">${dropBtn}${go}</div>
    ${open ? _ofarmDropHtml(l.id) : ''}
  </div>`;
}

function renderOfflineFarmPanel(data) {
  _ofarmLast = data || _ofarmLast;
  const body = document.getElementById('offline-farm-panel-body');
  if (!body || !_ofarmLast) return;
  const d = _ofarmLast;
  const locs = d.locations || [];
  _ofarmVipOk = !!d.seasonTicket;
  // Остаток на сегодня. Старый сервер его не присылает — тогда весь лимит.
  const leftSec = d.leftSec != null ? Number(d.leftSec) : (d.maxHours || 1) * 3600;
  const usedSec = Number(d.usedSec) || 0;
  _ofarmDayOut = leftSec < (d.minSec || 60);
  const ready = locs.filter(l => l.open && l.ok);
  const best = ready.reduce((b, l) => (!b || l.xpPerHour > b.xpPerHour) ? l : b, null);
  const zones = locs.filter(l => l.kind !== 'corridor');
  // Коридоры — только открытые и следующая закрытая комната: вся лестница из
  // семидесяти шести строк новичку не нужна.
  const corr = locs.filter(l => l.kind === 'corridor');
  const openCorr = corr.filter(l => l.open).sort((a, b) => b.minLvl - a.minLvl);
  const nextLocked = corr.filter(l => !l.open).sort((a, b) => a.reqLevel - b.reqLevel)[0];

  // Шкала лимита: по клетке на час билетного потолка. Горят часы, которые
  // засчитаются ЭТОМУ игроку; без билета остальные — золотистым контуром.
  // Израсходованные сегодня часы — приглушены.
  const tk = d.ticketHours || 7, mine = d.maxHours || 1;
  const usedH = usedSec / 3600;
  const segs = Array.from({ length: tk }, (_, i) =>
    `<div class="of-seg${i < mine ? (i + 1 <= usedH ? ' used' : ' on') : ' tk'}"><span>${i + 1}</span></div>`).join('');

  body.innerHTML = `
    <div class="of-hero">
      <div class="of-hero-moon">${_ofI('moon', 30)}<i></i><i></i><i></i></div>
      <div class="of-hero-txt">
        <div class="of-hero-t">Персонаж фармит, пока вас нет</div>
        <div class="of-hero-s">Опыт, золото, Liberty и предметы — с вашими бонусами VIP, клана, билета и рун.</div>
      </div>
    </div>
    <div class="of-limit">
      <div class="of-limit-head">
        <span>${_ofI('clock', 15)} Лимит на сегодня</span>
        <b>${_ofarmDayOut ? 'исчерпан' : 'осталось ' + _ofarmDur(leftSec)}</b>
      </div>
      <div class="of-segs">${segs}</div>
      <div class="of-limit-legend">
        <span><i class="of-dot on"></i>Без билета — ${d.freeHours || 1} ч в сутки</span>
        <span><i class="of-dot tk"></i>С билетом — ${tk} ч в сутки</span>
      </div>
      <div class="of-ticket ${_ofarmVipOk ? 'yes' : 'no'}">${_ofI('ticket', 14)}${_ofarmVipOk
        ? 'Сезонный билет активен — до ' + tk + ' ч в сутки'
        : 'Нет сезонного билета — ' + mine + ' ч в сутки. С билетом — до ' + tk + ' ч'}${_ofarmDayOut
        ? '. Новый лимит — после 00:00 МСК' : ''}</div>
    </div>
    <div class="of-steps">
      <div><b>1</b>Выберите локацию</div><div><b>2</b>Игра закроется</div><div><b>3</b>Награда при входе</div>
    </div>
    ${_ofarmError ? `<div class="ofarm-err">${_escHtml(_ofarmError)}</div>` : ''}
    <div class="of-group">Фарм-зоны</div>
    ${zones.map(l => _ofarmRowHtml(l, best)).join('')}
    <div class="of-group">Коридоры</div>
    ${openCorr.map(l => _ofarmRowHtml(l, best)).join('')}
    ${nextLocked ? _ofarmRowHtml(nextLocked, best) : ''}
    <div class="of-foot-note">Темп считается по вашей атаке, скорости атаки, криту, защите и здоровью. Запуск — из центрального зала.</div>`;
}

function offlineFarmStartTap(id) {
  if (_ofarmConfirm !== id) {
    _ofarmConfirm = id; _ofarmError = '';
    renderOfflineFarmPanel();
    return;
  }
  _ofarmConfirm = null;
  if (typeof netOfflineFarmStart === 'function') netOfflineFarmStart(id);
}

// Итог приходит сразу за authOk, а показывать его можно только в мире —
// поэтому сначала запоминается, а показывается из _finishOnlineStart.
function offlineFarmSetPending(res) {
  _ofarmPending = res || null;
  const btn = document.getElementById('hud-menu-btn');
  if (btn && btn.dataset.shown === '1') offlineFarmShowPending();
}

function offlineFarmShowPending() {
  const res = _ofarmPending;
  if (!res) return;
  _ofarmPending = null;
  const panel = document.getElementById('offline-farm-panel');
  const body = document.getElementById('offline-farm-panel-body');
  if (!panel || !body) return;
  const loc = (typeof offlineFarmLocation === 'function') ? offlineFarmLocation(res.loc) : null;
  const dur = _ofarmDur(res.seconds);
  let html;
  if (res.tooShort) {
    html = `<div class="of-hero"><div class="of-hero-moon">${_ofI('moon', 30)}</div><div class="of-hero-txt">
      <div class="of-hero-t">Слишком коротко</div><div class="of-hero-s">Оффлайн-фарм длился меньше минуты — награды нет.</div></div></div>`;
  } else {
    // Кольцо: засчитанное время от лимита. Сверх лимита — отдельной строкой.
    const maxSec = res.maxSeconds || res.seconds || 1;
    const usedSec = Math.min(res.seconds || 0, maxSec);
    const frac = usedSec / maxSec;
    const R = 52, C = 2 * Math.PI * R;
    const overSec = Math.max(0, (res.awaySeconds || 0) - maxSec);
    const ring = `
      <div class="of-ring">
        <svg viewBox="0 0 120 120" width="132" height="132">
          <defs><linearGradient id="ofRingG" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stop-color="#7fb4e8"/><stop offset="1" stop-color="#3a7bc8"/></linearGradient></defs>
          <circle cx="60" cy="60" r="${R}" class="of-ring-bg"/>
          <circle cx="60" cy="60" r="${R}" class="of-ring-fg" stroke="url(#ofRingG)"
            stroke-dasharray="${C.toFixed(1)}" stroke-dashoffset="${(C * (1 - frac)).toFixed(1)}"/>
        </svg>
        <div class="of-ring-c"><b>${dur}</b><span>из ${_ofarmDur(maxSec)}</span></div>
      </div>`;
    const timeInfo = `
      <div class="of-time-list">
        <div class="of-time-row"><i class="of-dot on"></i><span>Засчитано</span><b>${dur}</b></div>
        ${res.capped
          ? `<div class="of-time-row over"><i class="of-dot over"></i><span>Сверх лимита</span><b>${_ofarmDur(overSec)}</b></div>`
          : `<div class="of-time-row"><i class="of-dot rest"></i><span>Оставалось</span><b>${_ofarmDur(maxSec - usedSec)}</b></div>`}
        <div class="of-time-row"><i class="of-dot lim"></i><span>Лимит</span><b>${_ofarmDur(maxSec)}</b></div>
        ${loc ? `<div class="of-time-where">${_ofI(loc.kind === 'corridor' ? 'door' : 'zone', 13)} ${_ofarmLocName(loc)} · ${_ofarmLocSub({ ...loc, open: true })}</div>` : ''}
      </div>`;
    const tile = (cls, icon, label, v) => `<div class="of-res ${cls}"><div class="of-res-ico">${icon}</div><div class="of-res-v">${v}</div><div class="of-res-l">${label}</div></div>`;
    const lib = typeof _nexumIconHtml === 'function' ? _nexumIconHtml(20) : _ofI('coin', 18);
    html = `
      <div class="of-sum-head">${ring}${timeInfo}</div>
      ${res.capped ? `<div class="of-capped">${_ofI('clock', 14)} Засчитан остаток лимита на сегодня — ${_ofarmDur(maxSec)}${maxSec < 7 * 3600 ? '. С сезонным билетом — до 7 ч в сутки' : ''}</div>` : ''}
      <div class="of-res-grid">
        ${tile('r-kill', _ofI('sword', 18), 'Убито монстров', _ofarmFmt(res.kills))}
        ${tile('r-xp', _ofI('star', 18), 'Опыт', '+' + _ofarmFmt(res.xp))}
        ${tile('r-gold', _ofI('coin', 18), 'Золото', '+' + _ofarmFmt(res.gold))}
        ${res.nexum ? tile('r-lib', lib, 'Liberty', '+' + _ofarmFmt(res.nexum)) : ''}
        ${res.gram ? tile('r-gram', _ofI('coin', 18), 'GRAM', '+' + Number(res.gram).toFixed(7)) : ''}
        ${res.levelsGained ? tile('r-lvl', _ofI('up', 18), 'Новых уровней', '+' + res.levelsGained) : ''}
      </div>
      ${(res.items || []).length ? `<div class="of-group">Добыча <span>${(res.items || []).reduce((n, i) => n + (i.qty || 1), 0)}</span></div><div class="ofarm-items">${res.items.map(_ofarmItemTile).join('')}</div>` : ''}
      ${(res.lost || []).length ? `<div class="of-group lost">Не влезло в сумку</div><div class="ofarm-items lost">${res.lost.map(_ofarmItemTile).join('')}</div>` : ''}`;
  }
  body.innerHTML = html + `<button class="of-btn-go of-ok" onclick="closeOfflineFarmPanel()">Отлично</button>`;
  panel.style.display = 'flex';
}

// Сезон 2. Three tabs: Сезон (description + rewards), Задания (how to earn
// points), Рейтинг (leaderboard, 5000+ points only). Points are server-owned
// (see the season handlers in server/index.js) — everything here renders
// what arrived and asks for a refresh, it never computes a point itself.
let _seasonTab = 'season';

function openSeasonPanel() {
  const panel = document.getElementById('season-panel');
  if (!panel) return;
  panel.style.display = 'flex';
  // Сезон 4: «Сезон» (карточка и победители прошлого) и «Задания».
  if (!['season', 'tasks', 'shop', 'rating'].includes(_seasonTab)) _seasonTab = 'season';
  if (_seasonTab === 'rating' && typeof netSeasonRating === 'function') netSeasonRating();
  document.querySelectorAll('#season-panel .rating-tab').forEach(b => b.classList.remove('active'));
  document.getElementById('stab-' + _seasonTab)?.classList.add('active');
  if (typeof netSeasonSync === 'function') netSeasonSync();
  if (typeof netSeasonWinners === 'function') netSeasonWinners();
  _renderSeasonBody();
}

function closeSeasonPanel() {
  const panel = document.getElementById('season-panel');
  if (panel) panel.style.display = 'none';
}

function _seasonPanelOpen() {
  return document.getElementById('season-panel')?.style.display === 'flex';
}

function switchSeasonTab(tab) {
  _seasonTab = tab;
  document.querySelectorAll('#season-panel .rating-tab').forEach(b => b.classList.remove('active'));
  document.getElementById('stab-' + tab)?.classList.add('active');
  // The leaderboard is a database query, so it is fetched on demand rather
  // than pushed — asking for it here keeps it fresh without polling.
  if (tab === 'rating' && typeof netSeasonRating === 'function') netSeasonRating();
  _renderSeasonBody();
}

function _renderSeasonBody() {
  const body = document.getElementById('season-panel-body');
  if (!body) return;
  body.innerHTML = _seasonTab === 'rating' ? _seasonRatingHTML()
                  : _seasonTab === 'tasks' ? _seasonTasksHTML()
                  : _seasonTab === 'shop' ? _seasonShopHTML()
                  : _seasonInfoHTML();
}

// Prize table. All 20 places pay real USD, by hand, outside the game — see
// distributeSeasonPrizes's own comment (server/db/repos/progression.js) for
// why nothing here is auto-credited this season. Consecutive places worth
// the same amount are grouped into one row ("4-10 место — $10") rather than
// seven identical lines — that grouping is the only thing this function
// does that the server-sent SEASON_PRIZES array doesn't already say.
function _seasonPrizeGroups(prizes) {
  const groups = [];
  for (const p of prizes) {
    const last = groups[groups.length - 1];
    if (last && last.usd === p.usd && p.place === last.to + 1) last.to = p.place;
    else groups.push({ from: p.place, to: p.place, usd: p.usd });
  }
  return groups;
}
function _seasonPrizesHTML() {
  const st = _seasonState || {};
  const groups = _seasonPrizeGroups(st.prizes || []);
  const medal = p => p === 1 ? '🥇' : p === 2 ? '🥈' : p === 3 ? '🥉' : '🏅';
  return `<div class="db-rewards-hdr">${t('seasonPrizesHdr')}</div>
    <div class="db-rewards">
      ${groups.map(g => `<div class="db-reward-row">
        <span class="db-reward-fallback">${medal(g.from)}</span>
        <span>${g.from === g.to ? tVars('seasonPlaceFmt', { n: g.from }) : tVars('seasonPlaceRangeFmt', { a: g.from, b: g.to })}</span>
        <span class="db-reward-qty">${tVars('seasonPrizeUsdFmt', { n: g.usd })}</span>
      </div>`).join('')}
    </div>`;
}

// ── «Сезон» — карточка Сезона 4 и победители прошлого сезона ─────────────
// Список — с сервера (seasonWinnersData). Кнопка «Забрать» только в строке
// самого игрока (mine) и только пока награда не получена (claimed).
function _seasonInfoHTML() {
  const w = _seasonWinners;
  const list = (w && w.list) || [];
  const medal = p => p === 1 ? '🥇' : p === 2 ? '🥈' : p === 3 ? '🥉' : p;
  const rows = list.map(x => {
    const prize = x.prizeGram != null ? `${x.prizeGram} GRAM` : '—';
    const btn = x.mine && !x.claimed && x.prizeGram != null
      ? `<button class="s4-claim" onclick="_seasonClaimPrize(this)">${x.topup ? tVars('seasonTopupBtnFmt', { n: x.topup }) : t('seasonClaimBtn')}</button>`
      : '';
    return `<div class="s4-row${x.mine ? ' me' : ''}${x.place <= 3 ? ' top' : ''}">
      <span class="s4-place p${Math.min(x.place, 4)}">${medal(x.place)}</span>
      <span class="s4-name">${_esc(x.username)}</span>
      <span class="s4-gram">${prize}</span>${btn}
    </div>`;
  }).join('');
  const fallback = w === null ? t('seasonLoading') : t('seasonNoPlayers');
  return `
    <div class="s4-wrap">
      <div class="season-card">
        <div class="season-card-rule"><span>✦ LIBERTY ✦</span></div>
        <div class="season-card-title">${t('season2Title')}</div>
        <div class="season-card-sub">${t('season2Desc')}</div>
        ${_s4EndsHTML()}
      </div>
      <div class="s4-sec-hdr"><span>🏆 ${tVars('seasonPastWinnersHdr', { n: (w && w.season) || PAST_SEASON })}</span></div>
      ${rows || `<div class="s4-empty">${fallback}</div>`}
    </div>`;
}

// Награды 4 сезона — те же места и суммы, что в 3-м (SEASON_PRIZES), в USDT;
// выплата — в GRAM по курсу кнопкой во вкладке «Сезон» после конца сезона.
function _s4PrizesHTML() {
  const prizes = ((_seasonState || {}).prizes) || (typeof SEASON_PRIZES !== 'undefined' ? SEASON_PRIZES : []);
  if (!prizes.length) return '';
  const groups = _seasonPrizeGroups(prizes);
  const medal = p => p === 1 ? '🥇' : p === 2 ? '🥈' : p === 3 ? '🥉' : '🏅';
  return `<div class="s4-sec-hdr"><span>🎁 ${tVars('seasonPrizesHdrFmt', { n: SEASON_NUMBER })}</span></div>
    ${groups.map(g => `<div class="s4-row${g.from <= 3 ? ' top' : ''}">
      <span class="s4-place">${medal(g.from)}</span>
      <span class="s4-name">${g.from === g.to ? tVars('seasonPlaceFmt', { n: g.from }) : tVars('seasonPlaceRangeFmt', { a: g.from, b: g.to })}</span>
      <span class="s4-gram">${g.usd} USDT</span>
    </div>`).join('')}
    <div class="s4-empty" style="padding:8px 0 0">${tVars('seasonPrizesNote', { r: String(typeof seasonGramRate === 'function' ? seasonGramRate(SEASON_NUMBER) : 1.3).replace('.', ',') })}</div>`;
}

// Сколько осталось до конца сезона (SEASON_END_AT, shared/definitions.js).
function _s4EndsHTML() {
  const end = typeof SEASON_END_AT !== 'undefined' ? SEASON_END_AT : 0;
  if (!end) return '';
  const left = end - Date.now();
  return `<div class="s4-ends">${left > 0 ? '⏳ ' + tVars('seasonEndsIn', { t: _fmtEventEta(left) }) : t('seasonEnded')}</div>`;
}

function _seasonClaimPrize(btn) {
  if (btn) btn.disabled = true;
  if (typeof netSeasonClaimPrize === 'function') netSeasonClaimPrize((_seasonWinners && _seasonWinners.season) || PAST_SEASON);
}

// ── "Итоги сезона" — the screen the button above opens once the season is
// over. Every prize here was already credited server-side the moment the
// season ended (distributeSeasonPrizes) — this only shows who won what, it
// does not itself move anything.
function _openSeasonWinners() {
  if (typeof netSeasonWinners === 'function') netSeasonWinners();
  _renderSeasonWinners();
}

function _renderSeasonWinners() {
  const existing = document.getElementById('season-winners-ov');
  if (existing) existing.remove();
  const list = (_seasonWinners && _seasonWinners.list) || [];
  const fallback = _seasonWinners === null ? t('seasonLoading') : t('seasonNoPlayers');
  const rows = list.map(x => {
    const mine = player && x.username === player.username;
    const prizeTxt = x.prizeUsd != null ? `$${x.prizeUsd}` : '—';
    const pc = x.place <= 3 ? ' p' + x.place : '';
    return `<div class="season-row${mine ? ' me' : ''}">
      <span class="season-place${pc}">${x.place}</span>
      <span class="season-name">${_esc(x.username)}</span>
      <span class="season-pts">${x.points}</span>
      <span class="season-prize">${prizeTxt}</span>
    </div>`;
  }).join('');
  const mine = list.find(x => player && x.username === player.username);
  const myNote = (mine && mine.prizeUsd != null)
    ? `<div class="imod-enh-chance" style="margin-top:10px;color:#7ee0c0">${tVars('seasonWinnersMyPrize', { n: mine.prizeUsd })}</div>`
    : '';
  const ov = document.createElement('div');
  ov.className = 'market-modal-overlay';
  ov.id = 'season-winners-ov';
  ov.onclick = () => ov.remove();
  ov.innerHTML = `
    <div class="market-modal-sheet" onclick="event.stopPropagation()">
      <div style="display:flex;align-items:center;margin-bottom:14px">
        <div style="font-size:16px;font-weight:800;color:#ffcf56">${t('seasonWinnersHdr')}</div>
        <button onclick="document.getElementById('season-winners-ov').remove()" style="margin-left:auto;width:28px;height:28px;border:none;border-radius:50%;background:rgba(209,204,197,.08);color:#968a7a;cursor:pointer">✕</button>
      </div>
      ${rows || `<div class="db-phase">${fallback}</div>`}
      ${myNote}
    </div>`;
  document.body.appendChild(ov);
}

function onSeasonWinners() {
  if (document.getElementById('season-winners-ov')) _renderSeasonWinners();
  if (_seasonPanelOpen() && _seasonTab === 'season') _renderSeasonBody();
}

// ── "Задания" tab: every way to earn points, plus the burn controls ────────
// The point VALUES all come from _seasonState (pushed by seasonSync), never
// hard-coded here — the advertised figure and the paid one cannot drift
// apart that way.
function _seasonBookStacks() {
  if (!player || !Array.isArray(player.inventory)) return [];
  const out = [];
  for (const it of player.inventory) {
    if (!it) continue;
    const base = typeof itemCatalogBase === 'function' ? itemCatalogBase(it.id) : null;
    if (!base || !(base.skillKey || base.passiveId || base.advSkillKey)) continue;
    out.push({ id: it.id, name: it.name || base.name, qty: it.qty || 1 });
  }
  return out;
}

// One farm-zone quest card: label, target, progress bar, claim button. The
// button is always clickable — the server is the real gate (claimFarmKillPoints
// refuses under target) — but dimmed below 100% so it reads as "not yet"
// rather than inviting a tap that will just bounce.
function _seasonFarmQuestHTML(label, q, zoneKey) {
  q = q || { target: 5000, points: 10, progress: 0 };
  const pct = Math.max(0, Math.min(100, Math.round((q.progress / Math.max(1, q.target)) * 100)));
  const ready = q.progress >= q.target;
  return `
    <div style="margin-top:10px;padding:10px;border:1px solid rgba(209,204,197,.14);border-radius:10px">
      <div style="font-size:13px;color:#d9cfbe;margin-bottom:8px">${tVars('seasonFarmTaskFmt', { label, target: q.target, n: q.points })}</div>
      <div class="cs-sbar">
        <div class="cs-sbtrack"><div class="cs-sbfill" style="width:${pct}%;background:#50af95"></div></div>
        <span class="cs-sbv">${tVars('seasonFarmProgressFmt', { cur: Math.min(q.progress, q.target), target: q.target })}</span>
      </div>
      <button class="db-action" style="margin-top:8px${ready ? '' : ';opacity:.5'}" onclick="_seasonClaimFarm('${zoneKey}')">${t('seasonFarmClaimBtn')}</button>
    </div>`;
}

function _seasonClaimFarm(zone) {
  if (typeof netSeasonClaimFarmKills === 'function') netSeasonClaimFarmKills(zone);
}

// Сезон 4: постоянная награда, ежедневные и еженедельные задания. Прогресс и
// цели — с сервера (seasonState.tasks); очки приходят сами, когда задание
// выполнено (seasonTaskDone), кнопки нет.
const _S4_TASK_ICON = {
  chat: '💬', mbuy: '🛒', msell: '💰', killDung: '💀', kill1: '⚔️', kill2: '🗡️', kill3: '🍄', killFarm: '🌾',
  killFarm2: '💎', killFarmHigh: '🌿',
  potAtk: '⚗️', tower: '🏰', boss: '👹',
};
// До сброса: ежедневные — полночь по Москве, еженедельные — понедельник.
function _s4ResetLeft(weekly) {
  const off = (typeof MSK_OFFSET_H !== 'undefined' ? MSK_OFFSET_H : 3) * 3600000;
  const now = Date.now(), msk = new Date(now + off);
  const midnight = Date.UTC(msk.getUTCFullYear(), msk.getUTCMonth(), msk.getUTCDate() + 1) - off;
  if (!weekly) return midnight - now;
  const dow = (msk.getUTCDay() + 6) % 7;            // 0 = понедельник
  return midnight + (6 - dow) * 86400000 - now;
}
function _seasonTaskRowHTML(x) {
  const isGram = x.id === 'mbuy' || x.id === 'msell';
  const cur = Math.min(x.progress || 0, x.target);
  const fmt = n => isGram ? (Math.floor(n * 100) / 100) : Number(n).toLocaleString('ru-RU');
  const pct = Math.max(0, Math.min(100, Math.round((cur / Math.max(1e-9, x.target)) * 100)));
  return `
    <div class="s4-task${x.done ? ' done' : ''}">
      <div class="s4-ico">${x.done ? '✓' : (_S4_TASK_ICON[x.id] || '★')}</div>
      <div class="s4-task-body">
        <div class="s4-task-top">
          <span class="s4-task-name">${t('seasonTask_' + x.id)}</span>
          <span class="s4-reward">+${x.points}</span>
        </div>
        <div class="s4-bar"><div class="s4-bar-fill" style="width:${pct}%"></div></div>
        <div class="s4-task-prog">${x.done ? t('seasonTaskDoneLbl') : `${fmt(cur)} / ${fmt(x.target)}`}</div>
      </div>
    </div>`;
}

function _seasonTasksHTML() {
  const st = _seasonState || {};
  const tasks = st.tasks || { daily: [], weekly: [] };
  const sec = (icon, hdr, list, weekly) => {
    const done = list.filter(x => x.done).length;
    return `
      <div class="s4-sec-hdr">
        <span>${icon} ${t(hdr)}</span>
        <span class="s4-sec-meta">${done}/${list.length} · ⏳ ${_fmtEventEta(_s4ResetLeft(weekly))}</span>
      </div>
      ${list.map(_seasonTaskRowHTML).join('')}`;
  };
  return `
    <div class="s4-wrap">
      <div class="s4-hero">
        <div class="s4-hero-num">${(st.points || 0).toLocaleString('ru-RU')}</div>
        <div class="s4-hero-lbl">${t('seasonPointsLbl')}</div>
        ${_s4EndsHTML()}
      </div>
      <div class="s4-sec-hdr"><span>📈 ${t('seasonTasksPermHdr')}</span></div>
      <div class="s4-task perm">
        <div class="s4-ico">🛒</div>
        <div class="s4-task-body"><span class="s4-task-name">${tVars('seasonMarketBuyFmt', { n: st.marketBuyPointsPerGram || 10 })}</span></div>
      </div>
      ${st.snowflakePoints > 0 ? `<div class="s4-task perm">
        <div class="s4-ico">❄️</div>
        <div class="s4-task-body"><span class="s4-task-name">${tVars('seasonSnowFmt', { n: st.snowflakePoints })}</span></div>
      </div>` : ''}
      ${st.tournamentWinPoints > 0 ? `<div class="s4-task perm">
        <div class="s4-ico">🏆</div>
        <div class="s4-task-body"><span class="s4-task-name">${tVars('seasonTournamentWinFmt', { n: st.tournamentWinPoints, f: st.tournamentFinalPoints || st.tournamentWinPoints })}</span></div>
      </div>` : ''}
      ${sec('☀️', 'seasonTasksDailyHdr', tasks.daily || [], false)}
      ${sec('📅', 'seasonTasksWeeklyHdr', tasks.weekly || [], true)}
    </div>`;
}

// ── Сезон 4: магазин за очки ─────────────────────────────────────────────
// Товары, цены и сколько уже куплено — с сервера (seasonState.shop). Покупка
// списывает очки сезона, по которым идёт рейтинг, — об этом говорит и
// подсказка, и подтверждение.
// Картинки тех же предметов, что лежат в инвентаре; очко навыка — тот же
// значок, что у очков навыка в GRAM-магазине (_shopSpUri).
const _S4_SHOP_IMG = {
  bless: '/images/bless.png', buffs: '/images/potion/atk.png',
  boxU: '/images/material/boxu.png', boxR: '/images/material/boxr.png',
};
function _s4ShopIconHTML(id) {
  const src = id === 'sp' ? _shopSpUri : _S4_SHOP_IMG[id];
  return src ? `<img src="${src}" alt="" style="width:80%;height:80%;object-fit:contain;image-rendering:auto">` : '★';
}
function _seasonShopHTML() {
  const st = _seasonState || {};
  const pts = st.points || 0;
  const list = st.shop || [];
  const rows = list.map(o => {
    const left = Math.max(0, o.limit - (o.bought || 0));
    const can = st.active !== false && left > 0 && pts >= o.cost;
    return `
    <div class="s4-task${left ? '' : ' done'}">
      <div class="s4-ico">${_s4ShopIconHTML(o.id)}</div>
      <div class="s4-task-body">
        <div class="s4-task-top">
          <span class="s4-task-name">${t('seasonShop_' + o.id)}</span>
          <span class="s4-reward">${o.cost.toLocaleString('ru-RU')}</span>
        </div>
        <div class="s4-task-prog" style="display:flex;justify-content:space-between;align-items:center;gap:8px">
          <span>${tVars('seasonShopLeftFmt', { n: left, m: o.limit })}</span>
          <button class="codex-more-btn" style="margin:0;padding:4px 12px;width:auto"${can ? '' : ' disabled'}
            onclick="_seasonShopBuy('${o.id}')">${t('seasonShopBuyBtn')}</button>
        </div>
      </div>
    </div>`;
  }).join('');
  return `
    <div class="s4-wrap">
      <div class="s4-hero">
        <div class="s4-hero-num">${pts.toLocaleString('ru-RU')}</div>
        <div class="s4-hero-lbl">${t('seasonPointsLbl')}</div>
      </div>
      <div class="s4-sec-hdr">
        <span>🛒 ${t('seasonShopHdr')}</span>
        <span class="s4-sec-meta">⏳ ${_fmtEventEta(_s4ResetLeft(true))}</span>
      </div>
      <div class="s4-empty" style="text-align:left;padding:4px 2px 8px">${t('seasonShopHint')}</div>
      ${rows || `<div class="s4-empty">${t('seasonLoading')}</div>`}
    </div>`;
}
async function _seasonShopBuy(id) {
  const o = ((_seasonState || {}).shop || []).find(x => x.id === id);
  if (!o) return;
  if (!await gameConfirm(tVars('seasonShopConfirm', { name: t('seasonShop_' + id), n: o.cost }))) return;
  if (typeof netSeasonShopBuy === 'function') netSeasonShopBuy(id);
}

// Same "ask, then send the whole stack" shape as bulk actions elsewhere.
async function _seasonBurnBookConfirm(id) {
  const s = _seasonBookStacks().find(x => x.id === id);
  if (!s) return;
  const pts = s.qty * ((_seasonState || {}).bookBurnPoints || 60);
  if (!await gameConfirm(tVars('season2BurnBookConfirm', { name: s.name, n: s.qty, p: pts }), { danger: true })) return;
  if (typeof netSeasonBurnBook === 'function') netSeasonBurnBook(id, s.qty);
}

// ── "Рейтинг" tab: top 20 ────────────────────────────────────────────────
function _seasonRatingHTML() {
  const r = _seasonRating;
  if (!r) return `<div class="s4-wrap"><div class="s4-empty">${t('seasonLoading')}</div></div>`;
  const list = r.list || [];
  const isMe = x => r.me && x.username === r.me.username;
  // Пьедестал: 2 — 1 — 3.
  const podSlot = (x, place) => x ? `
    <div class="s4-pod p${place}${isMe(x) ? ' me' : ''}">
      <div class="s4-pod-medal">${place === 1 ? '🥇' : place === 2 ? '🥈' : '🥉'}</div>
      ${classBadgeHTML(x.charClass, place === 1 ? 34 : 28)}
      <div class="s4-pod-name">${_esc(x.username)}</div>
      <div class="s4-pod-pts">${Number(x.points).toLocaleString('ru-RU')}</div>
      <div class="s4-pod-base">${place}</div>
    </div>` : `<div class="s4-pod p${place} empty"><div class="s4-pod-base">${place}</div></div>`;
  const podium = list.length ? `<div class="s4-podium">${podSlot(list[1], 2)}${podSlot(list[0], 1)}${podSlot(list[2], 3)}</div>` : '';
  const row = (x, extra = '') => `
    <div class="s4-row${isMe(x) ? ' me' : ''}"${extra}>
      <span class="s4-place p4">${x.place}</span>
      ${classBadgeHTML(x.charClass)}
      <span class="s4-name">${_esc(x.username)}</span>
      <span class="s4-pts">${Number(x.points).toLocaleString('ru-RU')}</span>
    </div>`;
  const rest = list.slice(3).map(x => row(x)).join('');
  const meOutside = r.me && r.me.place > 0 && !list.some(isMe);
  return `<div class="s4-wrap">
    <div class="s4-sec-hdr"><span>🏆 ${tVars('seasonRatingHdrFmt', { n: SEASON_NUMBER })}</span></div>
    ${podium || `<div class="s4-empty">${t('seasonNoPlayers')}</div>`}
    ${rest}
    ${meOutside ? `<div class="s4-me-sep">···</div>${row(r.me)}` : ''}
    ${_s4PrizesHTML()}
  </div>`;
}

// Pushed by the server on every points change.
function onSeasonState() {
  if (_seasonPanelOpen() && _seasonTab !== 'rating') _renderSeasonBody();
  // The ticket info modal (_openSeasonTicketInfo) may be sitting on the
  // default/stale _seasonState from before this sync landed — rebuild it now
  // that the real one is in. Renders only, does NOT re-request a sync (that
  // would loop: seasonState -> onSeasonState -> sync -> seasonState -> ...).
  if (document.getElementById('season-ticket-info-ov')) _renderSeasonTicketInfo();
}
function onSeasonRating() {
  if (_seasonPanelOpen() && _seasonTab === 'rating') _renderSeasonBody();
}

// ─────────────────────────────────────────────────────────
//  DEAD SCREEN
// ─────────────────────────────────────────────────────────
function drawDead() {
  ctx.fillStyle = 'rgba(0,0,0,.65)'; ctx.fillRect(0, 0, W, H);
}

// ─────────────────────────────────────────────────────────
//  GRAM WALLET (Profile tab)
// ─────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────
//  RATING PANEL
// ─────────────────────────────────────────────────────────
let _ratingTab = 'players';
let _ratingData = { players: null, clans: null, codex: null };

// Турнир sits inline in the player plate's own NAME row, right-aligned to
// the same pRight edge the HP/XP bars and currency chips use — the row has
// the name on the left and empty space the rest of the way across, which is
// exactly where the owner pointed it. The plate itself is canvas-drawn
// (drawHeader, above in this file); its geometry is duplicated here rather
// than shared because drawHeader computes it fresh every frame from locals,
// with nothing exported — px/py/pw/pRight use the exact same hud()-scaled
// formula it does, so a drift between the two can't put this button over the
// HP bar instead of the name row. Not part of the hud-menu-btn column at
// all — see the comment on it in index.html for why it gets its own anchor.
function _positionTournamentBtn() {
  const btn = document.getElementById('tournament-hud-btn');
  if (!btn) return;
  if (!W) { requestAnimationFrame(_positionHudColumn); return; }
  const mp = hudMiniMapRect();
  const px = hud(6), py = hud(4), pw = mp.x - px - hud(4);
  const pRight = px + pw - hud(11);
  const w = hud(78), h = hud(22);
  btn.style.top    = (py + hud(5)) + 'px';
  btn.style.left   = (pRight - w) + 'px';
  btn.style.width  = w + 'px';
  btn.style.height = h + 'px';
  btn.style.right  = 'auto';
  btn.style.transform = 'none';
  btn.style.fontSize = hudF(11.5) + 'px';
}

// «Обновления» — первая в правой колонке, сразу под мини-картой; «Меню» и всё,
// что под ним, цепляется уже за неё (_positionHudMenuBtn). Её высота — та,
// на которую сдвинулась колонка.
const _UPD_BTN_H = 26;
function _positionUpdatesBtn() {
  const btn = document.getElementById('updates-hud-btn');
  if (!btn) return;
  if (!W) { requestAnimationFrame(_positionHudColumn); return; }
  const mp = hudMiniMapRect();
  btn.style.top    = (mp.y + mp.h + 6) + 'px';
  btn.style.left   = mp.x + 'px';
  btn.style.width  = mp.w + 'px';
  btn.style.height = _UPD_BTN_H + 'px';
}

// ── Обновления (patches.html) ───────────────────────────────────────────────
// Новый патч — поднять UPDATES_VERSION: у всех, кто его ещё не открывал,
// загорится точка на кнопке. Хранится у игрока в браузере — это удобство, а
// не данные, и без хранилища точка просто горит, пока панель не открыта.
const UPDATES_VERSION = '2026-12-20';
const _UPD_SEEN_KEY = 'liberty_updates_seen';
function _updatesSeen() {
  try { return localStorage.getItem(_UPD_SEEN_KEY) === UPDATES_VERSION; } catch { return false; }
}
function _refreshUpdatesDot() {
  const btn = document.getElementById('updates-hud-btn');
  if (btn) btn.classList.toggle('has-new', !_updatesSeen());
}
// Окно игры не должна сдвигать страница в панели. Переход по #якорю внутри
// iframe прокручивает и все окна над ним — #app с overflow:hidden тоже, — и
// шапка панели с крестиком уезжала за экран, а снизу показывался чат. Сами
// страницы это теперь не делают (patches.html, guide.html), а здесь — страховка
// на любую другую: пока панель открыта, #app возвращается на место.
function _pinAppScroll() {
  const app = document.getElementById('app');
  if (!app || app._updPinned) return;
  app._updPinned = true;
  app.addEventListener('scroll', () => {
    const panel = document.getElementById('updates-panel');
    if (panel && panel.style.display !== 'none' && (app.scrollTop || app.scrollLeft)) {
      app.scrollTop = 0; app.scrollLeft = 0;
    }
  });
}
function openUpdatesPanel() {
  const panel = document.getElementById('updates-panel');
  const frame = document.getElementById('updates-frame');
  if (!panel || !frame) return;
  _pinAppScroll();
  // Версия в адресе — чтобы новый патч не показывался из кэша старым.
  const src = '/patches.html?v=' + UPDATES_VERSION;
  if (frame.getAttribute('src') !== src) frame.setAttribute('src', src);
  panel.style.display = 'flex';
  try { localStorage.setItem(_UPD_SEEN_KEY, UPDATES_VERSION); } catch { /* приватный режим */ }
  _refreshUpdatesDot();
}
function closeUpdatesPanel() {
  const panel = document.getElementById('updates-panel');
  if (panel) panel.style.display = 'none';
  const app = document.getElementById('app');
  if (app) { app.scrollTop = 0; app.scrollLeft = 0; }
}

// hud-menu-btn sits directly under the minimap plate, aligned to it —
// everything else in this column chains its position off the button above it,
// so this one anchor cascades the whole stack.
function _positionHudMenuBtn() {
  const btn = document.getElementById('hud-menu-btn');
  if (!btn) return;
  // W is set by the canvas resize (js/game.js). The login handshake can beat
  // that on a warm cache, and this column is laid out from the right edge —
  // without a width the whole stack lands at x=0, on top of the Мир/Проф
  // buttons. Come back on the next frame instead of writing NaNpx.
  if (!W) { requestAnimationFrame(_positionHudColumn); return; }
  const mp = hudMiniMapRect();
  // Под кнопкой «Обновления», если она есть на экране (_positionUpdatesBtn).
  const upd = document.getElementById('updates-hud-btn');
  const updOn = upd && upd.dataset.shown === '1';
  btn.style.top   = (mp.y + mp.h + 6 + (updOn ? _UPD_BTN_H + 4 : 0)) + 'px';
  btn.style.left  = mp.x + 'px';
  btn.style.width = mp.w + 'px';
  btn.style.right = 'auto';
  btn.style.transform = 'none';
}

// Re-runs the whole chain top-down. Called on resize (js/game.js) and
// whenever the column is unfolded, so a stale or half-applied layout can
// never survive on screen.
function _positionHudColumn() {
  _positionTournamentBtn();
  _positionUpdatesBtn();
  _positionHudMenuBtn();
  _positionRatingBtn();
  _positionVipBtn();
  _positionMarketBtn();
  _positionGramShopBtn();
  _positionEventsBtn();
  _positionSeasonBtn();
  _positionCodexBtn();
  _positionAchBtn();
  if (typeof _positionSkinsBtn === 'function') _positionSkinsBtn();
}

function showTournamentHudBtn() {
  const btn = document.getElementById('tournament-hud-btn');
  if (btn) { btn.dataset.shown = '1'; btn.style.display = (activeTab === 0) ? 'flex' : 'none'; _positionTournamentBtn(); }
  const upd = document.getElementById('updates-hud-btn');
  if (upd) {
    upd.dataset.shown = '1'; upd.style.display = (activeTab === 0) ? 'flex' : 'none'; _refreshUpdatesDot();
    // Колонка под ней сдвигается — пересобирается вся цепочка.
    _positionHudColumn();
  }
}

function showHudMenuBtn() {
  const btn = document.getElementById('hud-menu-btn');
  if (btn) { btn.dataset.shown = '1'; btn.style.display = (activeTab === 0) ? 'flex' : 'none'; _positionHudMenuBtn(); }
}

function _positionRatingBtn() {
  const menuBtn = document.getElementById('hud-menu-btn');
  const btn     = document.getElementById('rating-btn');
  if (!btn || !menuBtn) return;
  const mTop = parseFloat(menuBtn.style.top) || 0;
  btn.style.top       = (mTop + 28 + 4) + 'px';
  btn.style.left      = menuBtn.style.left;
  btn.style.width     = menuBtn.style.width;
  btn.style.right     = 'auto';
  btn.style.transform = 'none';
}

function showRatingBtn() {
  const btn = document.getElementById('rating-btn');
  if (btn) { btn.dataset.shown = '1'; btn.style.display = _hudSubBtnDisplay(); _positionRatingBtn(); }
}

function openRatingPanel() {
  const panel = document.getElementById('rating-panel');
  if (!panel) return;
  if (player && (player.lvl || 1) < FEATURE_UNLOCK_LEVEL) {
    if (typeof dmgNum === 'function') dmgNum(player.x, player.y - 38, tVars('ratingUnlockToast', { n: FEATURE_UNLOCK_LEVEL }), '#eaa742');
    return;
  }
  panel.style.display = 'flex';
  _ratingData = { players: null, clans: null, codex: null };
  switchRatingTab(_ratingTab);
}

function closeRatingPanel() {
  const panel = document.getElementById('rating-panel');
  if (panel) panel.style.display = 'none';
}

function switchRatingTab(tab) {
  _ratingTab = tab;
  document.querySelectorAll('.rating-tab').forEach(b => b.classList.remove('active'));
  const btn = document.getElementById('rtab-' + tab);
  if (btn) btn.classList.add('active');
  _renderRatingBody();
  if (typeof netGetRating === 'function') netGetRating(tab);
}

function onRatingData(tab, rows) {
  _ratingData[tab] = rows;
  if (_ratingTab === tab) _renderRatingBody();
}

// getRating refused. The tab is left EMPTY rather than filled with a lie, and
// the panel says so instead of showing the loading line forever — which is
// what it did while nothing listened for this: _ratingData[tab] stays null on
// a refusal, _renderRatingBody draws t('questLoading') for null, and the
// five-minute ticker below re-asks and fails again, silently, for as long as
// the panel is open. Rendered into the body rather than toasted because the
// player is looking at the panel: a toast four seconds long cannot explain a
// spinner that stays.
function onRatingError(msg) {
  const el = document.getElementById('rating-body');
  if (el) el.innerHTML = `<div class="rating-empty">${_escHtml(msg || t('ratingErrorToast'))}</div>`;
  if (typeof _marketToast === 'function') _marketToast(msg || t('ratingErrorToast'), 'err');
}

function _ratingPanelOpen() {
  return document.getElementById('rating-panel')?.style.display === 'flex';
}

// getRating (server/index.js) is a plain request/response — nothing pushes
// fresh standings on its own, so a panel left open just kept showing
// whatever it fetched on open/tab-switch forever (everyone's BM/clan totals
// climbing in the background, invisible to anyone already looking at the
// list). Same ticker shape the Events panel uses for its own countdown
// (_eventsPanelOpen, just above): re-request the tab actually on screen
// every 5 minutes while the panel is open, no-op otherwise.
if (typeof setInterval === 'function') {
  setInterval(() => {
    if (_ratingPanelOpen() && typeof netGetRating === 'function') netGetRating(_ratingTab);
  }, 5 * 60 * 1000);
}

function _renderRatingBody() {
  const el = document.getElementById('rating-body');
  if (!el) return;
  const rows = _ratingData[_ratingTab];
  if (!rows) {
    el.innerHTML = `<div class="rating-loading">${t('questLoading')}</div>`;
    return;
  }
  // Рейтинг кодекса: подсказка о наградах сверху — даже над пустой таблицей.
  const _codexInfo = _ratingTab === 'codex'
    ? `<div class="rating-sub" style="padding:6px 10px 8px;line-height:1.35;opacity:.85">${_escHtml(t('ratingCodexInfo'))}</div>`
    : '';
  if (!rows.length) {
    el.innerHTML = _codexInfo + `<div class="rating-empty">${t('noDataLbl')}</div>`;
    return;
  }

  if (_ratingTab === 'codex') {
    const myUsername = typeof netUsername !== 'undefined' ? netUsername : '';
    let html = _codexInfo;
    rows.forEach((r, i) => {
      if (r.gap) html += `<div class="rating-gap">• • •</div>`;
      const rank = r.rank != null ? r.rank : (r.isSelf ? null : i + 1);
      const rankCls = rank === 1 ? 'rating-rank-1' : rank === 2 ? 'rating-rank-2' : rank === 3 ? 'rating-rank-3' : '';
      const medal = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : (rank || '—');
      const isMe = r.username === myUsername || r.isSelf;
      const init = _escHtml((r.username || '?')[0].toUpperCase());
      const uname = _escHtml(r.username || '');
      const bonus = r.pct > 0
        ? ` · <span style="color:#4fd67a">${_escHtml(tVars('ratingCodexBonus', { n: r.pct }))}</span>`
        : '';
      html += `<div class="rating-row${isMe ? ' rating-me' : ''}">
        <div class="rating-rank ${rankCls}">${medal}</div>
        <div class="rating-avatar">${init}</div>
        <div style="flex:1;min-width:0">
          <div class="rating-name">@${uname}${isMe ? ` <span style="font-size:10px;color:#ebaa49;opacity:.7">${t('youMarker')}</span>` : ''} ${classBadgeHTML(r.charClass, 18)}</div>
          <div class="rating-sub">${t('levelAbbrev')} ${r.level || 1}${bonus}</div>
        </div>
        <div class="rating-bm">
          <div class="rating-bm-val">${(Number(r.done) || 0).toLocaleString()}</div>
          <div class="rating-bm-lbl">${t('ratingCodexSets')}</div>
        </div>
      </div>`;
    });
    el.innerHTML = html;
  } else if (_ratingTab === 'players') {
    const myUsername = typeof netUsername !== 'undefined' ? netUsername : '';
    let html = '';
    rows.forEach((r, i) => {
      const isGap = r.gap;
      if (isGap) {
        html += `<div class="rating-gap">• • •</div>`;
      }
      const rank = r.rank != null ? r.rank : i + 1;
      const rankCls = rank === 1 ? 'rating-rank-1' : rank === 2 ? 'rating-rank-2' : rank === 3 ? 'rating-rank-3' : '';
      const medal = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : rank;
      const isMe = r.username === myUsername || r.isSelf;
      // Escaped for the same reason as the market row above — a player whose
      // Telegram account has no @handle carries their first_name here, and
      // every row of this table lands in innerHTML.
      const init = _escHtml((r.username || '?')[0].toUpperCase());
      const uname = _escHtml(r.username || '');
      html += `<div class="rating-row${isMe ? ' rating-me' : ''}">
        <div class="rating-rank ${rankCls}">${medal}</div>
        <div class="rating-avatar">${init}</div>
        <div style="flex:1;min-width:0">
          <div class="rating-name">@${uname}${isMe ? ` <span style="font-size:10px;color:#ebaa49;opacity:.7">${t('youMarker')}</span>` : ''} ${classBadgeHTML(r.charClass, 18)}</div>
          <div class="rating-sub">${t('levelAbbrev')} ${r.level || 1}</div>
        </div>
        <div class="rating-bm">
          <div class="rating-bm-val">${(r.bm || 0).toLocaleString()}</div>
          <div class="rating-bm-lbl">${t('bmAbbrev')}</div>
        </div>
      </div>`;
    });
    el.innerHTML = html;
  } else {
    el.innerHTML = rows.map((r, i) => {
      const medal = i === 0 ? '🥇' : i === 1 ? '🥈' : i === 2 ? '🥉' : (i + 1);
      const rankCls = i === 0 ? 'rating-rank-1' : i === 1 ? 'rating-rank-2' : i === 2 ? 'rating-rank-3' : '';
      return `<div class="rating-row">
        <div class="rating-rank ${rankCls}">${medal}</div>
        <div class="rating-clan-icon">${typeof clanIconSVG === 'function' ? clanIconSVG(r.icon || 1, 22) : '🛡'}</div>
        <div style="flex:1;min-width:0">
          <div class="rating-name">${r.name}</div>
          <div class="rating-sub">${tVars('membersAbbrevFmt', { n: r.memberCount })}</div>
        </div>
        <div class="rating-bm">
          <div class="rating-bm-val">${(r.totalBm || 0).toLocaleString()}</div>
          <div class="rating-bm-lbl">${t('bmAbbrev')}</div>
        </div>
      </div>`;
    }).join('');
  }
}

// ─────────────────────────────────────────────────────────
//  VIP PANEL
// ─────────────────────────────────────────────────────────

function _positionVipBtn() {
  const ratingBtn = document.getElementById('rating-btn');
  const vipBtn    = document.getElementById('vip-btn');
  if (!vipBtn || !ratingBtn) return;
  const rTop = parseFloat(ratingBtn.style.top) || 0;
  vipBtn.style.top       = (rTop + 28 + 4) + 'px';
  vipBtn.style.left      = ratingBtn.style.left;
  vipBtn.style.width     = ratingBtn.style.width;
  vipBtn.style.right     = 'auto';
  vipBtn.style.transform = 'none';
}

function showVipBtn() {
  const btn = document.getElementById('vip-btn');
  if (btn) { btn.dataset.shown = '1'; btn.style.display = _hudSubBtnDisplay(); _positionVipBtn(); }
}

function openVipPanel() {
  const panel = document.getElementById('vip-panel');
  if (!panel) return;
  panel.style.display = 'flex';
  renderVipPanel();
}

function closeVipPanel() {
  const panel = document.getElementById('vip-panel');
  if (panel) panel.style.display = 'none';
}

// VIP_THRESHOLDS[lvl] is only the GRAM delta for that one level-up; `deposited`
// (server/db/repos/progression.js's addVipSpend) is a lifetime total that
// never resets, so what it's actually compared against is VIP_CUMULATIVE —
// the running TOTAL a player must have deposited overall (since VIP 0) to be
// at each level. Read from shared/definitions.js so this can't drift from the
// server's own copy again; the local fallback only covers a load order where
// that script hasn't run yet.
function _vipCumulative(thresholds) {
  const out = [0];
  for (let i = 1; i < thresholds.length; i++) out.push(out[i - 1] + thresholds[i]);
  return out;
}

function renderVipPanel() {
  const el = document.getElementById('vip-body');
  if (!el) return;
  const vip       = window._vipData || { level: 0, deposited: 0, pending: [] };
  const level     = vip.level     || 0;
  const deposited = vip.deposited || 0;
  const pending   = vip.pending   || [];
  const bonuses   = typeof VIP_BONUSES    !== 'undefined' ? VIP_BONUSES    : null;
  const thresholds= typeof VIP_THRESHOLDS !== 'undefined' ? VIP_THRESHOLDS : [0,1,5,10,25,50,100,150,200,300,500,700,1000,1500,2000,3000];
  const cumulative= typeof VIP_CUMULATIVE !== 'undefined' ? VIP_CUMULATIVE : _vipCumulative(thresholds);
  const bon       = bonuses ? (bonuses[level] || bonuses[0]) : { xp:0, gold:0, drop:0 };

  let progressHtml;
  if (level < thresholds.length - 1) {
    const needed   = thresholds[level + 1] || 1;
    // deposited is the LIFETIME total (server/db/repos/progression.js never
    // resets it); needed is only the delta for this one level-up. Progress
    // within the current level is deposited minus what the previous levels
    // already used up — dividing the raw lifetime total by the delta shows a
    // bar stuck near 100% for anyone past VIP 1, worse the higher the level.
    const progress = Math.max(0, deposited - cumulative[level]);
    const pct      = Math.min(100, (progress / needed) * 100).toFixed(1);
    progressHtml = `
      <div class="vip-progress-wrap">
        <div class="vip-progress-label">
          <span>${tVars('vipNextFmt', { lvl: level + 1, total: cumulative[level + 1] })}</span>
          <span>${progress.toFixed ? progress.toFixed(2) : progress} / ${needed} GRAM</span>
        </div>
        <div class="vip-progress-bar"><div class="vip-progress-fill" style="width:${pct}%"></div></div>
      </div>`;
  } else {
    progressHtml = `<div class="vip-max-badge">${t('vipMaxBadge')}</div>`;
  }

  el.innerHTML = `
    <div class="vip-level-badge">VIP ${level}</div>
    ${progressHtml}
    <div class="vip-bonuses">
      <div class="vip-bonus-item ${bon.xp   > 0 ? '' : 'vip-bonus-dim'}">⚡ +${bon.xp}% XP</div>
      <div class="vip-bonus-item ${bon.gold > 0 ? '' : 'vip-bonus-dim'}">💰 +${bon.gold}% ${t('vipGoldLbl')}</div>
      <div class="vip-bonus-item ${bon.drop > 0 ? '' : 'vip-bonus-dim'}">🎁 +${bon.drop}% ${t('vipDropLbl')}</div>
    </div>
    <div class="vip-section-title">${t('vipLevelsHdr')}</div>
    <div class="vip-levels">${_renderVipLevels(level, pending, bonuses, cumulative)}</div>
  `;
}

function _renderVipLevels(curLevel, pending, bonuses, cumulative) {
  let html = '';
  for (let lvl = 1; lvl < cumulative.length; lvl++) {
    const b         = bonuses ? (bonuses[lvl] || { xp:0, gold:0, drop:0 }) : { xp:0, gold:0, drop:0 };
    const isPending = pending.includes(lvl);
    const isDone    = curLevel >= lvl && !isPending;
    const cls       = isPending ? 'vip-card vip-card-pending' : isDone ? 'vip-card vip-card-done' : 'vip-card vip-card-locked';
    const badge     = isPending ? '🎁' : isDone ? '✓' : lvl;
    const bonHtml   = [
      b.xp   > 0 ? `<span>+${b.xp}% XP</span>`     : '',
      b.gold > 0 ? `<span>+${b.gold}% ${t('vipGoldLbl')}</span>` : '',
      b.drop > 0 ? `<span>+${b.drop}% ${t('vipDropLbl')}</span>`   : '',
    ].join('');
    html += `
      <div class="${cls}">
        <div class="vip-card-head">
          <div class="vip-card-badge">${badge}</div>
          <div class="vip-card-title">VIP ${lvl}</div>
          <div class="vip-card-gram">${cumulative[lvl]} GRAM</div>
        </div>
        ${bonHtml ? `<div class="vip-card-bonuses">${bonHtml}</div>` : ''}
        ${_vipItemDesc(lvl)}
        ${isPending ? `<button class="vip-claim-btn" onclick="netClaimVipRewards()">${t('vipClaimBtn')}</button>` : ''}
      </div>`;
  }
  return html;
}

function _vipItemDesc(lvl) {
  const wepSfx = { deathknight:'k', lev:'t', ranger:'b', mage:'s', warlock:'s', runefighter:'n', assassin:'d' }[player?.type] || 't';
  const wepPfx = { uncommon:'u', rare:'r', epic:'e', legendary:'l' };

  function wep(rarity, enhance) {
    return ri(`/images/wep/${wepPfx[rarity]}${wepSfx}.png`, enhance ? `+${enhance}` : '★', rarity);
  }
  // Уникальное оружие своего класса (UNIQUE_WEAPONS); у кого его нет —
  // обычное классовое той же редкости, как и выдаёт сервер (server/shop.js).
  function uqWep(rarity) {
    const cls = player?.type;
    const uq = typeof UNIQUE_WEAPONS !== 'undefined'
      ? UNIQUE_WEAPONS.find(w => w.rarity === rarity && (w.forClass || []).includes(cls)) : null;
    return uq ? ri(uq.img, '★', rarity) : wep(rarity, 0);
  }
  function bless(qty) { return ri('/images/bless.png',       `×${qty}`, 'rare');   }
  function norm(qty)  { return ri('/images/norm.png',        `×${qty}`, 'uncommon'); }
  function boxU(qty)  { return ri('/images/material/boxu.png', `×${qty}`, 'uncommon'); }
  function boxR(qty)  { return ri('/images/material/boxr.png', `×${qty}`, 'rare'); }
  function gold(amt)  {
    const uri = `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23f1c40f' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><circle cx='12' cy='12' r='9'/><path d='M12 7v10'/><path d='M15 9.5a3 3 0 0 0-6 0c0 1.5 1 2.2 3 3 2 .8 3 1.5 3 3a3 3 0 0 1-6 0'/></svg>`;
    return ri(uri, `${(amt/1000).toFixed(0)}${t('vipGoldShortSuffix')}`, 'gold');
  }
  function pots(qty) {
    return ['hp','exp','gold','regen','atkspeed','atk']
      .map(p => ri(`/images/potion/${p}.png`, `×${qty}`, '')).join('');
  }

  const rows = {
    2:  boxU(3),
    3:  bless(2) + boxU(5),
    4:  bless(5) + pots(10) + boxR(2) + boxU(3),
    5:  bless(7) + pots(10) + boxR(5),
    6:  wep('uncommon', 8) + bless(7) + pots(10) + boxR(10),
    7:  wep('rare', 8) + norm(20) + bless(10) + gold(10000) + boxR(15),
    8:  wep('epic', 1) + pots(50) + norm(50) + bless(30) + gold(20000) + boxR(20),
    9:  wep('epic', 8) + pots(80) + norm(70) + bless(30) + boxR(25),
    10: wep('legendary', 0) + pots(100) + norm(100) + bless(100) + boxR(30),
    11: uqWep('epic') + pots(120) + norm(120) + bless(120) + boxR(35),
    12: ri('/images/wings/epic.png', '★', 'epic') + pots(150) + norm(150) + bless(150) + boxR(40),
    13: ri('/images/pet/pet_groot/icon.png', '?', 'epic') + pots(180) + norm(180) + bless(180) + boxR(45),
    14: ['lh', 'lt', 'lg', 'lb'].map(k => ri(`/images/arm/${k}.png`, '★', 'legendary')).join('')
        + ri('/images/acs/lr.png', '★', 'legendary') + ri('/images/acs/lp.png', '★', 'legendary')
        + pots(200) + norm(200) + bless(200) + boxR(50),
    15: uqWep('legendary') + pots(250) + norm(250) + bless(250) + boxR(60),
  };
  const d = rows[lvl];
  return d ? `<div class="vip-items-row">${d}</div>` : '';
}

// ─────────────────────────────────────────────────────────
//  MARKET PANEL
// ─────────────────────────────────────────────────────────
const MARKET_MIN_PRICE = 0.1;
const MARKET_MAX_PRICE = 1000;
const MARKET_FEE_PCT   = 0.20; // burned — mirrors server; display only, not authoritative
// Стеля видачі browse() (MARKET_BROWSE_MAX, server/db/repos/market.js) —
// дзеркало, як і три константи вище: сервер лишається джерелом правди, тут це
// число потрібне рівно для одного — щоб СКАЗАТИ гравцеві, що список обрізаний.
// Мовчазне обрізання і є скарга «на маркеті не все відображається»: список
// виглядав повним, просто без 82% ринку. Поки лотів менше за стелю (зараз їх
// ~573 при стелі 1000), підказка не показується взагалі.
const MARKET_BROWSE_MAX = 1000;
// Per-category floors — mirrors _marketMinPrice (server/index.js) exactly;
// display/pre-check only, the server is the real authority. Keys/recipes/
// stones are per unit (scaled by however many are in this listing), rare
// gear is a flat per-listing floor.
// Зеркало серверной _marketMinPrice — и округляет теми же тремя знаками.
// Разойтись им нельзя: подсказка под полем и проверка сервера должны называть
// ОДНО число, иначе игрок снова вводит объявленное и получает отказ.
// Дешёвое — только пачкой: стакающийся предмет дешевле 0.1 GRAM за штуку
// выставляется от 10 шт. (то же правило, что _marketMinQty на сервере).
function _marketMinQtyFor(it) {
  if (!it || !_isStackable(it)) return 1;
  return _marketMinPriceForRaw(it, 1) < 0.1 ? 10 : 1;
}
function _marketMinPriceFor(it, qty) {
  return Math.round(_marketMinPriceForRaw(it, qty) * 1000) / 1000;
}
function _marketMinPriceForRaw(it, qty) {
  if (!it) return MARKET_MIN_PRICE;
  const n = qty || it.qty || 1;
  if (it.id === 'norm_stone') return 0.40 * n;
  if (it.id === 'bless_stone') return 0.75 * n;
  if (it.slot === 'skin' || it.slot === 'wskin') return ({ common: 3, uncommon: 6, rare: 10, epic: 30, legendary: 60 }[it.rarity] || MARKET_MIN_PRICE) * n;   // MARKET_MIN_PRICE_SKIN
  if (it.id === 'hero_stone') return 37.5 * n;   // MARKET_MIN_PRICE_HERO_STONE
  if (it.gem) return 0.40 * n;                  // самоцветы Кодекса — MARKET_MIN_PRICE_GEM
  if (it.id === 'snowflake') return 0.3 * n;    // снежинка — MARKET_MIN_PRICE_SNOWFLAKE, за штуку
  if (it.id === 'key_rare') return 0.006 * n;
  if (it.id && it.id.startsWith('key_')) return 0.003 * n;
  if (it.slot === 'recipe') return 0.01 * n;
  if (it.slot === 'buff_potion') return 0.3 * n;
  if (it.slot === 'box') return (it.id === 'liberty_bag' ? 5 : it.id === 'box_rare' ? 2 : 1) * n;
  // Руда — одна цена на все пять редкостей, за штуку.
  if (it.id && it.id.startsWith('ore_')) return 0.01 * n;
  // Звёздный осколок — за штуку.
  if (it.id === 'star_shard') return 0.02 * n;
  // Осколки для крафта — тоже за штуку.
  if (it.uniqueShard) return 0.01 * n;
  // Руна — своя цена по редкости, flat (руны не стакаются). Без этой строки
  // все пять проваливались в MARKET_MIN_PRICE ниже: руна не в
  // ENHANCEABLE_SLOTS, ни один rarity-чек для снаряжения её не ловит.
  // Помощник — свой порог по редкости, общая таблица с сервером.
  if (it.slot === 'helper') return ((typeof HELPER_MARKET_MIN !== 'undefined' && HELPER_MARKET_MIN[it.rarity]) || MARKET_MIN_PRICE) * n;
  if (it.slot === 'rune') {
    const runeFloor = { common: 1, uncommon: 5, rare: 20, epic: 50, legendary: 100 };
    return runeFloor[it.rarity] || MARKET_MIN_PRICE;
  }
  // Rare pet/wings/artifact share their own floor, above rare weapon/armor's
  // — has to win over both the flat cloak/artifact floor right below (an
  // artifact IS 'rare' at this rarity, unlike cloak) and the generic
  // rare-gear check further down.
  if (it.rarity === 'rare' && (it.slot === 'pet' || it.slot === 'wings' || it.slot === 'artifact')) return 20;
  // Cloak (any rarity — there's no 'rare' tier for it) and common/uncommon
  // artifact (rare artifact is carved out above) keep this flat floor — has
  // to win over the rarity-based gear checks below, or an uncommon cloak
  // (cloak_u_<class>) would fall through to the cheaper floor.
  if ((it.slot === 'cloak' || it.slot === 'artifact') && it.rarity === 'epic') return 170;   // MARKET_MIN_PRICE_EPIC_CLOAK_ARTIFACT
  if (it.slot === 'cloak' || it.slot === 'artifact') return 2;
  // Skill/passive books — "вторая профессия" (advSkillKey) has its own,
  // higher floor and must be checked before the regular floor below, which
  // covers both active skill books (skillKey) and passive ones (passiveId).
  if (it.advSkillKey) return 3 * n;
  if (it.skillKey || it.passiveId) return 0.4 * n;
  // Epic pet joins epic weapon/armor/wings here (unlike rare/uncommon pet
  // below, which stay on the generic floor).
  if (it.rarity === 'legendary' && typeof ENHANCEABLE_SLOTS !== 'undefined' && ENHANCEABLE_SLOTS.has(it.slot)) return 18;   // MARKET_MIN_PRICE_LEGENDARY_GEAR
  if (it.rarity === 'epic' && typeof ENHANCEABLE_SLOTS !== 'undefined' && ENHANCEABLE_SLOTS.has(it.slot)) return 8;
  if (it.rarity === 'rare' && typeof ENHANCEABLE_SLOTS !== 'undefined' && ENHANCEABLE_SLOTS.has(it.slot) && it.slot !== 'pet') return 3;
  if (it.rarity === 'uncommon' && typeof ENHANCEABLE_SLOTS !== 'undefined' && ENHANCEABLE_SLOTS.has(it.slot) && it.slot !== 'pet') return 0.3;
  return MARKET_MIN_PRICE;
}

let _marketTab    = 'lots';
let _marketLots    = [];
let _marketMine     = [];
let _marketHist     = [];
let _marketVolumeData = null;
let _marketLoaded  = { lots: false, mine: false, history: false, volume: false };
let _pendingSellItem = null; // { item } while a marketList request is in flight — used to roll back on error
let _marketSellPick  = null; // selected inventory index in the sell picker modal

function _positionMarketBtn() {
  const vipBtn    = document.getElementById('vip-btn');
  const marketBtn = document.getElementById('market-btn');
  if (!marketBtn || !vipBtn) return;
  const vTop = parseFloat(vipBtn.style.top) || 0;
  marketBtn.style.top       = (vTop + 28 + 4) + 'px';
  marketBtn.style.left      = vipBtn.style.left;
  marketBtn.style.width     = vipBtn.style.width;
  marketBtn.style.right     = 'auto';
  marketBtn.style.transform = 'none';
}

function _positionGramShopBtn() {
  const marketBtn   = document.getElementById('market-btn');
  const shopBtn     = document.getElementById('gram-shop-btn');
  if (!shopBtn || !marketBtn) return;
  const mTop = parseFloat(marketBtn.style.top) || 0;
  shopBtn.style.top       = (mTop + 28 + 4) + 'px';
  shopBtn.style.left      = marketBtn.style.left;
  shopBtn.style.width     = marketBtn.style.width;
  shopBtn.style.right     = 'auto';
  shopBtn.style.transform = 'none';
}

function showMarketBtn() {
  const btn = document.getElementById('market-btn');
  if (btn) { btn.dataset.shown = '1'; btn.style.display = _hudSubBtnDisplay(); _positionMarketBtn(); }
}

// ─────────────────────────────────────────────────────────
//  EVENTS (События)
// ─────────────────────────────────────────────────────────
// One entry point for every scheduled event; each is a page inside the panel.
// The server owns the schedules (shared/definitions.js) and pushes their state, so everything here just renders what
// arrived and counts the seconds down locally.
function _positionEventsBtn() {
  const shopBtn = document.getElementById('gram-shop-btn');
  const btn     = document.getElementById('events-btn');
  if (!btn || !shopBtn) return;
  const sTop = parseFloat(shopBtn.style.top) || 0;
  btn.style.top       = (sTop + 28 + 4) + 'px';
  btn.style.left      = shopBtn.style.left;
  btn.style.width     = shopBtn.style.width;
  btn.style.right     = 'auto';
  btn.style.transform = 'none';
}

function showEventsBtn() {
  const btn = document.getElementById('events-btn');
  if (btn) { btn.dataset.shown = '1'; btn.style.display = _hudSubBtnDisplay(); _positionEventsBtn(); }
}

function _fmtBossTime(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(s / 60), r = s % 60;
  return m + ':' + String(r).padStart(2, '0');
}

// Countdowns longer than an hour ("следующая битва в четверг") read as
// nonsense in m:ss, so anything past 60 minutes is shown as д/ч/м instead.
function _fmtEventEta(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 3600) return _fmtBossTime(ms);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return d > 0 ? `${d}д ${h}ч` : `${h}ч ${m}м`;
}

// Single-unit countdown for the tiny buff-strip chips (22px cell, 6px font)
// — "5д 3ч" from _fmtEventEta doesn't fit, so this picks just the largest
// unit that applies.
function _fmtChipEta(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  if (s < 60) return s + t('secAbbrev');
  const m = Math.floor(s / 60);
  if (m < 60) return m + t('minAbbrev');
  const h = Math.floor(s / 3600);
  if (h < 24) return h + 'ч';
  return Math.floor(s / 86400) + 'д';
}

// Weekday + time of the next occurrence, so the panel says when it is rather
// than only how long is left.
function _fmtEventWhen(at) {
  if (!at) return '';
  const d = new Date(at);
  const days = t('eventWeekdays').split(',');
  return `${days[d.getDay()]}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

let _eventTab = 'a3';
// 'list' — the event picker (events-tab-list) fills the whole panel.
// 'detail' — a single event's own page (openEventDetail's target) instead,
// reached by tapping a row in the list; the back arrow (showEventsList)
// returns to it. See the .events-detail toggle in css/style.css.
let _eventsView = 'list';

// ── one page layout for every event ─────────────────────────────────────────
// Each event used to draw its own page: an unlabeled big number (the same
// slot meant "time until it opens", "people in the queue", "attempts left"
// or "current wave" depending on the event and its phase), a grey phase
// line under it and a bullet list. Players could not tell what the number
// was, whether they could play right now, or what was required.
//
// Now every event is a MODEL (_<event>Model below) — what state it is in,
// what the headline number means, what to press, the key facts — and one
// renderer draws all of them the same way (_evtPageHTML). The list reads the
// same models, so the status pill on a card is always the one on its page.
//
// pill.kind decides the colour and the list section:
//   mine — the player is already in it (queued, fighting, in a group)
//   live — happening right now for everyone (boss up, castle open)
//   open — the player can join right now
//   soon — waiting for its scheduled time
//   off  — closed for this player (level too low, attempts/time used up)
const _EVT_META = {
  a3:         { color: '#5b8def', art: 'a3',       title: 'a3Tab',        sub: 'eventSubA3',         sched: 'eventSchedA3' },
  race10:     { color: '#eb4e61', art: 'race10',   title: 'race10Tab',    sub: 'eventSubRace10',     sched: 'eventSchedRace10' },
  fear:       { color: '#8a6fbf', art: 'fear',     title: 'fearTab',      sub: 'eventSubFear',       sched: 'eventSchedFear' },
  bossLair:   { color: '#e5484d', art: 'lair',     title: 'bossLairTab',  sub: 'eventSubBossLair',   sched: 'eventSchedBossLair' },
  coop:       { color: '#4caf6b', art: 'coop',     title: 'coopTab',      sub: 'eventSubCoop',       sched: 'eventSchedCoop' },
  farm2:      { color: '#e0a23c', art: 'farm2',    title: 'farm2Tab',     sub: 'eventSubFarm2',      sched: 'eventSchedFarm2' },
  // Сезонная элитная фарм-зона 2 — общий этаж за билетом (farmEliteSeason).
  farm2s:     { color: '#ffcf56', art: 'farm2',    title: 'farm2sTab',    sub: 'eventSubFarm2s',     sched: 'eventSchedFarm2s' },
  // Подземелье опыта — пятёрка на 5 минут (server/game/xpdungeon.js).
  xpd:        { color: '#9be37a', art: 'fear',     title: 'xpdTab',       sub: 'eventSubXpd',        sched: 'eventSchedXpd' },
  // Зеркальный зал — группа против своих отражений (server/game/mirror.js).
  mirror:     { color: '#b9c7ff', art: 'fear',     title: 'mirrorTab',    sub: 'eventSubMirror',     sched: 'eventSchedFear' },
  boss:       { color: '#ffd18a', art: 'boss',     title: 'worldBossTab', sub: 'eventSubBoss',       sched: 'eventSchedBoss' },
  guildWar:   { color: '#8a5cf6', art: 'guildWar', title: 'guildWarTab',  sub: 'eventSubGuildWar',   sched: 'eventSchedGuildWar' },
  // No dedicated art yet — battle.jpg stands in until tournament.jpg exists.
  tournament: { color: '#ffb020', art: 'battle',   title: 'tournamentTab', sub: 'eventSubTournament', sched: 'eventSchedTournament' },
  // «Снеговики» — каждый день в 16:00 МСК (server/game/snowrush.js).
  snowRush:   { color: '#7fd4ff', art: 'snowRush', title: 'snowRushTitle', sub: 'eventSubSnowRush',   sched: 'eventSchedSnowRush' },
};
const _EVT_ORDER = ['snowRush', 'mirror', 'xpd', 'a3', 'race10', 'fear', 'bossLair', 'coop', 'farm2', 'farm2s', 'boss', 'guildWar', 'tournament'];

function _evtModel(tab) {
  return tab === 'boss'       ? _worldBossModel()
       : tab === 'race10'     ? _race10Model()
       : tab === 'fear'       ? _fearModel()
       : tab === 'bossLair'   ? _bossLairModel()
       : tab === 'coop'       ? _coopModel()
       : tab === 'farm2'      ? _farm2Model()
       : tab === 'farm2s'     ? _farm2SeasonModel()
       : tab === 'xpd'        ? _xpdModel()
       : tab === 'mirror'     ? _mirrorModel()
       : tab === 'guildWar'   ? _guildWarModel()
       : tab === 'tournament' ? _tournamentModel()
       : tab === 'snowRush'   ? _snowRushModel()
       : _arena3Model();
}

const _EVT_CLOCK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12,6 12,12 16,14"/></svg>`;
const _EVT_ARROW_SVG = `<svg class="event-tab-arrow" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9,18 15,12 9,6"/></svg>`;

function _evtPill(kind, text) { return { kind, text }; }
function _evtPillHTML(p) {
  return p ? `<span class="evt-pill evt-pill-${p.kind}"><i></i>${p.text}</span>` : '';
}
function _evtKnown(v) { return v !== null && v !== undefined; }
function _evtLvl() { return (player && player.lvl) || 1; }
function _evtEtaUntil(at) { return _fmtEventEta(Math.max(0, (at || 0) - Date.now())); }
function _evtBtn(label, onclick, cls = '') {
  return onclick
    ? `<button class="db-action ${cls}" onclick="${onclick}">${label}</button>`
    : `<button class="db-action ${cls}" disabled>${label}</button>`;
}
// Facts cell for "attempts": the real count once the server has told us,
// the daily allowance until then.
function _evtAttemptsFact(st) {
  return [t('evtFactAttempts'), _evtKnown(st.attemptsLeft)
    ? `${st.attemptsLeft}/${st.maxAttempts}`
    : tVars('evtFactPerDayFmt', { n: st.maxAttempts })];
}
// Shared "attempts left" headline for the on-demand events.
function _evtAttemptsStat(st, note) {
  return {
    label: t('evtStatAttempts'),
    value: _evtKnown(st.attemptsLeft) ? `${st.attemptsLeft}/${st.maxAttempts}` : `?/${st.maxAttempts}`,
    note,
  };
}
// Section headers in the old strings end with a colon ("Правила:") — the page
// renders them as headings, so it goes.
function _evtHdr(s) { return String(s || '').replace(/[:：]\s*$/, ''); }

// opts.hero=false — the standalone Турнир panel draws the page without the
// art banner, it has its own header.
function _evtPageHTML(tab, m, opts = {}) {
  const meta = _EVT_META[tab] || _EVT_META.a3;
  const hero = opts.hero === false ? '' : `
    <div class="evp-hero" style="--art:url('/images/events/${meta.art}.jpg')">
      <div class="evp-hero-text">
        <div class="evp-title">${t(meta.title)}</div>
        <div class="evp-sub">${t(meta.sub)}</div>
        ${_evtPillHTML(m.pill)}
      </div>
    </div>`;
  const stat = m.stat ? `
    <div class="evp-status">
      <div class="evp-stat-label">${m.stat.label}</div>
      <div class="evp-stat-value${m.stat.text ? ' is-text' : ''}">${m.stat.value}</div>
      ${m.stat.note ? `<div class="evp-stat-note">${m.stat.note}</div>` : ''}
    </div>` : '';
  const facts = (m.facts || []).filter(Boolean);
  const factsHTML = facts.length ? `
    <div class="evp-facts">${facts.map(([k, v]) => `
      <div class="evp-fact"><div class="evp-fact-k">${k}</div><div class="evp-fact-v">${v}</div></div>`).join('')}
    </div>` : '';
  const rules = (m.rules || []).filter(Boolean);
  const rulesHTML = rules.length ? `
    <div class="evp-section">
      <div class="evp-sec-hdr">${t('evtHowHdr')}</div>
      <ol class="evp-steps">${rules.map(r => `<li>${r}</li>`).join('')}</ol>
    </div>` : '';
  const rewardsHTML = m.rewards ? `
    <div class="evp-section">
      <div class="evp-sec-hdr">${_evtHdr(m.rewardsHdr || t('evtRewardsHdr'))}</div>
      ${m.rewards}
    </div>` : '';
  return `
    <div class="evp" style="--cc:${meta.color}">
      ${hero}
      ${opts.hero === false ? `<div class="evp-pill-row">${_evtPillHTML(m.pill)}</div>` : ''}
      ${stat}
      ${m.action ? `<div class="evp-action">${m.action}</div>` : ''}
      ${m.hint ? `<div class="evp-hint">${m.hint}</div>` : ''}
      ${m.extra ? `<div class="evp-section">${m.extraHdr ? `<div class="evp-sec-hdr">${m.extraHdr}</div>` : ''}${m.extra}</div>` : ''}
      ${factsHTML}
      ${rulesHTML}
      ${rewardsHTML}
    </div>`;
}

// The list: one card per event, grouped by what the player can do with it
// right now. Within a group the original order stays, so a card only moves
// when its state actually changes.
function _eventsListHTML() {
  const groups = { now: [], soon: [], off: [] };
  _EVT_ORDER.forEach(tab => {
    const meta = _EVT_META[tab];
    let m;
    try { m = _evtModel(tab); } catch (e) { m = { pill: null }; }
    const kind = m.pill ? m.pill.kind : 'soon';
    const grp = kind === 'soon' ? 'soon' : kind === 'off' ? 'off' : 'now';
    groups[grp].push(`
      <button class="event-tab-item evt-${kind}" id="etab-${tab}" onclick="openEventDetail('${tab}')" style="--cc:${meta.color}; --art:url('/images/events/${meta.art}.jpg')">
        <span class="event-tab-text">
          <span class="event-tab-label">${t(meta.title)}</span>
          <span class="event-tab-sub">${t(meta.sub)}</span>
          ${_evtPillHTML(m.pill)}
          <span class="event-tab-sched">${_EVT_CLOCK_SVG}<span>${t(meta.sched)}</span></span>
        </span>
        ${_EVT_ARROW_SVG}
      </button>`);
  });
  const sec = (key, hdr) => groups[key].length
    ? `<div class="evt-sec-hdr evt-sec-${key}">${t(hdr)}</div>${groups[key].join('')}` : '';
  return sec('now', 'evtSecNow') + sec('soon', 'evtSecSoon') + sec('off', 'evtSecOff');
}

// Re-rendered every second by the ticker below; only touches the DOM when
// something visible changed, so a tap that lands mid-tick is never eaten by
// its button being replaced under the finger.
function _evtSetHTML(el, html) {
  if (!el || el._evtHtml === html) return;
  el.innerHTML = html;
  el._evtHtml = html;
}

function _renderEventsList() {
  _evtSetHTML(document.getElementById('events-tab-list'), _eventsListHTML());
}

function openEventsPanel() {
  const panel = document.getElementById('events-panel');
  if (!panel) return;
  panel.style.display = 'flex';
  if (typeof netArena3Sync === 'function') netArena3Sync();
  if (typeof netRace10Sync === 'function') netRace10Sync();
  if (typeof netFearSync === 'function') netFearSync();
  if (typeof netBossLairSync === 'function') netBossLairSync();
  if (typeof netCoopSync === 'function') netCoopSync();
  if (typeof netFarm2Sync === 'function') netFarm2Sync();
  if (typeof netXpdSync === 'function') netXpdSync();
  if (typeof netMirrorSync === 'function') netMirrorSync();
  if (typeof netTournamentSync === 'function') netTournamentSync();
  if (typeof socket !== 'undefined' && socket && socket.connected) socket.emit('snowRushStatus');
  showEventsList();
}

function closeEventsPanel() {
  const panel = document.getElementById('events-panel');
  if (panel) panel.style.display = 'none';
}

// Back to the event picker — the panel's "home" page.
function showEventsList() {
  _eventsView = 'list';
  document.getElementById('events-panel')?.classList.remove('events-detail');
  _renderEventsList();
}

// Navigate into one event's own page — the list is replaced by the event's
// page and the header grows a back arrow that returns to the list.
function openEventDetail(tab) {
  _eventTab = _EVT_META[tab] ? tab : 'a3';
  _eventsView = 'detail';
  document.getElementById('events-panel')?.classList.add('events-detail');
  const body = document.getElementById('events-panel-body');
  if (body) body.scrollTop = 0;
  _renderEventsBody();
}

function _eventsPanelOpen() {
  return document.getElementById('events-panel')?.style.display === 'flex';
}

// Whatever the panel is showing — the list or one event's page.
function _renderEventsBody() {
  if (_eventsView !== 'detail') { _renderEventsList(); return; }
  _evtSetHTML(document.getElementById('events-panel-body'), _evtPageHTML(_eventTab, _evtModel(_eventTab)));
}

// ── Арена Хаоса (бывшая 3х3) ────────────────────────────────────────────────
// Регистрация 15:00–15:05 МСК, потом один бой. Всё — из _a3State, который присылает сервер
// (_initArena3Handlers, js/network.js).
function _arena3Model() {
  const st = (typeof _a3State !== 'undefined' && _a3State) || { phase: 'idle', nextAt: 0, queued: 0, needed: 4, max: 20, minLevel: 15, reward: 10 };
  const inMatch = typeof _a3InMatch !== 'undefined' && _a3InMatch;
  const open = st.phase === 'reg';
  const tooLow = _evtLvl() < (st.minLevel || 15);
  // null means the panel hasn't synced yet — don't lock the button on a count
  // we haven't actually been told.
  const spent = _evtKnown(st.attemptsLeft) && st.attemptsLeft <= 0;
  const gather = st.gatherAt && st.gatherAt > Date.now()
    ? tVars('a3GatherFmt', { t: _evtEtaUntil(st.gatherAt) }) : '';
  const queue = { label: t('evtStatQueue'), value: `${st.queued}/${st.needed}` };

  let pill, stat, action;
  if (inMatch) {
    const myId = typeof socket !== 'undefined' && socket ? socket.id : null;
    const tbl = typeof _chaosTable !== 'undefined' ? _chaosTable : [];
    const i = tbl.findIndex(r => r.id === myId);
    pill = _evtPill('mine', t('evtPillInMatch'));
    stat = { label: t('evtStatScore'), value: tVars('a3MyScoreFmt', { k: i >= 0 ? tbl[i].kills : 0, p: i >= 0 ? i + 1 : '–', n: tbl.length || '–' }), text: true };
    action = _evtBtn(t('a3PhaseFighting'));
  } else if (!open) {
    const eta = _evtEtaUntil(st.nextAt);
    pill = _evtPill('soon', tVars('evtPillInFmt', { t: eta }));
    stat = { label: t('evtStatStartsIn'), value: eta, note: st.nextAt ? _fmtEventWhen(st.nextAt) : '' };
    action = _evtBtn(t('dbClosedBtn'));
  } else if (tooLow) {
    pill = _evtPill('off', tVars('evtPillLvlFmt', { n: st.minLevel }));
    stat = { ...queue, note: tVars('a3NeedLevelFmt', { n: st.minLevel }) };
    action = _evtBtn(tVars('a3NeedLevelFmt', { n: st.minLevel }));
  } else if (spent && !_a3Registered) {
    pill = _evtPill('off', t('evtPillNoAttempts'));
    stat = { ...queue, note: t('evtNoteTomorrow') };
    action = _evtBtn(t('a3NoAttempts'));
  } else if (_a3Registered) {
    pill = _evtPill('mine', t('evtPillQueued'));
    stat = { ...queue, note: gather || t('a3PhaseQueued') };
    action = _evtBtn(t('dbLeaveBtn'), 'netArena3Unregister()', 'db-leave');
  } else {
    pill = _evtPill('open', t('evtPillReg'));
    stat = { ...queue, note: gather || t('a3PhaseIdle') };
    action = _evtBtn(t('dbJoinBtn'), 'netArena3Register()');
  }

  return {
    pill, stat, action,
    facts: [
      [t('evtFactLevel'), `${st.minLevel}+`],
      [t('evtFactWhen'), t('eventSchedA3')],
      [t('evtFactPlayers'), `${st.needed}–${st.max || 36}`],
    ],
    rules: [
      t('a3RuleSchedule'), tVars('a3Rule1', { n: st.needed }), t('a3Rule2'), t('a3Rule3'), t('a3Rule4'),
      t('a3RuleBonus'), t('a3RuleDuration'), t('a3RuleChest'), tVars('a3Rule5', { n: st.minLevel }),
    ],
    rewardsHdr: t('a3RewardHdr'),
    rewards: typeof chaosRewardsHtml === 'function' ? chaosRewardsHtml(st.reward) : '',
  };
}

// ── «Снеговики» (ежедневное событие, server/game/snowrush.js) ──────────────
// _snowRush — последний пакет 'snowRush' (onSnowRush ниже): идёт ли, когда
// кончится или начнётся, первая десятка.
function _srGo() {
  closeEventsPanel();
  if (typeof _requestEnterLocation === 'function') _requestEnterLocation('left', _TELEPORT_LABEL.left);
}
function _snowRushModel() {
  const st = _snowRush;
  const now = _srNow();
  let pill, stat, action, extra = '';
  if (st && st.active) {
    const left = Math.max(0, st.endsAt - now);
    pill = _evtPill('live', t('evtPillLive'));
    stat = { label: t('srMineLbl'), value: String(_snowRushMine), note: `${t('snowRushLive')} · ${_srFmt(left)}` };
    action = _evtBtn('☃ ' + t('srGoBtn'), '_srGo()');
    const rows = (st.top || []).map((r, i) => `<div class="frp-sr-row"><span>${i + 1}. ${_escHtml(r.name || '?')}</span><b>${r.kills} ☃</b></div>`).join('');
    extra = rows || `<div class="frp-sr-sub">${t('snowRushWhere')}</div>`;
  } else {
    const at = (st && st.nextAt) || 0;
    const eta = at ? _srFmt(at - now) : '—';
    pill = _evtPill('soon', tVars('evtPillInFmt', { t: eta }));
    stat = { label: t('evtStatStartsIn'), value: eta, note: at ? _fmtEventWhen(at) : '' };
    action = _evtBtn(t('srWaitBtn'));
  }
  const prizes = (typeof SNOW_RUSH_PRIZES !== 'undefined' ? SNOW_RUSH_PRIZES : []).map(p => `
        <div class="db-reward-row">
          <img src="images/material/snowflake.png" alt="">
          <span>${p.from === p.to ? tVars('srPlaceFmt', { n: p.from }) : tVars('srPlacesFmt', { a: p.from, b: p.to })}</span><span class="db-reward-qty">+${p.qty}</span>
        </div>`).join('');
  return {
    pill, stat, action,
    facts: [
      [t('evtFactWhen'), t('eventSchedSnowRush')],
      [t('srFactWhere'), _TELEPORT_LABEL.left],
      [t('srFactCount'), String(SNOW_RUSH_COUNT)],
      [t('srFactTime'), Math.round(SNOW_RUSH_MS / 60000) + ' ' + t('minAbbrev')],
    ],
    rules: [tVars('snowRushRuleFmt', { n: SNOW_RUSH_COUNT, hp: SNOW_RUSH_HP }), t('srRule2'), t('srRule3')],
    extraHdr: st && st.active ? t('srTopHdr') : '',
    extra,
    rewardsHdr: t('evtRewardsHdr'),
    rewards: `<div class="db-rewards">${prizes}
        <div class="db-reward-row">
          <img src="images/material/snowflake.png" alt="">
          <span>${t('snowRushOthers')}</span><span class="db-reward-qty">+${SNOW_RUSH_PARTICIPANT}</span>
        </div>
      </div>`,
  };
}

// ── Турнир (32-player double elimination) ────────────────────────────────────
// _trState is pushed by js/network.js's tournamentState handler; _trAlive
// covers the gap between rounds (see server/game/tournament.js's file header)
// where this player is neither actively fighting nor free to register again.
function _tournamentModel() {
  const st = (typeof _trState !== 'undefined' && _trState) || { phase: 'idle', nextAt: 0, queued: 0, needed: TOURNAMENT_SIZE, live: false, minLevel: TOURNAMENT_MIN_LEVEL, round: 0, totalRounds: 8, gapEndAt: 0 };
  const inMatch = typeof _trInMatch !== 'undefined' && _trInMatch;
  const alive = typeof _trAlive !== 'undefined' && _trAlive;
  const open = st.phase === 'reg';
  const tooLow = _evtLvl() < (st.minLevel || 15);
  const round = { label: t('evtStatRound'), value: `${st.round}/${st.totalRounds}` };
  const signed = { label: t('evtStatRegistered'), value: tVars('trCountFmt', { n: st.queued || 0, need: st.needed }) };

  let pill, stat, action;
  if (inMatch) {
    pill = _evtPill('mine', t('evtPillInMatch'));
    stat = { ...round, note: (typeof _trOpponent !== 'undefined' && _trOpponent) ? tVars('trOpponentFmt', { name: _escHtml(_trOpponent) }) : '' };
    action = _evtBtn(t('trPhaseFighting'));
  } else if (alive) {
    // Between rounds the gap has a real end time from the server — show that
    // ticking down; the registration count means nothing once the bracket runs.
    const gapLeft = (st.gapEndAt || 0) - Date.now();
    pill = _evtPill('mine', t('evtPillInMatch'));
    stat = gapLeft > 0
      ? { label: t('evtStatNextRound'), value: _fmtEventEta(gapLeft), note: tVars('trRoundFmt', { n: st.round, total: st.totalRounds }) }
      : { ...round, note: t('trPhaseWaiting') };
    action = _evtBtn(t('trPhaseWaiting'));
  } else if (!open) {
    const eta = _evtEtaUntil(st.nextAt);
    pill = _evtPill('soon', tVars('evtPillInFmt', { t: eta }));
    stat = { label: t('evtStatStartsIn'), value: eta, note: st.nextAt ? _fmtEventWhen(st.nextAt) : '' };
    action = _evtBtn(t('dbClosedBtn'));
  } else if (tooLow) {
    pill = _evtPill('off', tVars('evtPillLvlFmt', { n: st.minLevel }));
    stat = { ...signed, note: tVars('trNeedLevelFmt', { n: st.minLevel }) };
    action = _evtBtn(tVars('trNeedLevelFmt', { n: st.minLevel }));
  } else if (_trRegistered) {
    pill = _evtPill('mine', t('evtPillQueued'));
    stat = { ...signed, note: t('trPhaseQueued') };
    action = _evtBtn(t('dbLeaveBtn'), 'netTournamentUnregister()', 'db-leave');
  } else {
    pill = _evtPill('open', t('evtPillReg'));
    stat = { ...signed, note: t('a3PhaseIdle') };
    action = _evtBtn(t('dbJoinBtn'), 'netTournamentRegister()');
  }

  return {
    pill, stat, action,
    facts: [
      [t('evtFactLevel'), `${st.minLevel}+`],
      [t('evtFactWhen'), t('eventSchedTournament')],
      [t('evtFactPlayers'), String(st.needed || TOURNAMENT_SIZE)],
    ],
    rules: [t('trRule1'), t('trRule2'), t('trRule3'), t('trRule4'), t('trRule5'), t('trRule6'), t('trRule7'), t('trRule8'), t('trRule9')],
  };
}

// The standalone Турнир panel's "Регистрация" tab shows the same page, minus
// the art banner (that panel has its own header).
function _tournamentBodyHTML() {
  return _evtPageHTML('tournament', _tournamentModel(), { hero: false });
}

function onTournamentState() {
  if (_eventsPanelOpen() && _eventTab === 'tournament') _renderEventsBody();
  // The standalone panel (tournament-hud-btn) shows the same registration
  // card on its own "Регистрация" tab, and its "Сетка" tab highlights the
  // live round — both need to hear about every state push too.
  if (_tournamentPanelOpen() && (_tourTab === 'reg' || _tourTab === 'bracket')) _renderTournamentPanelBody();
}

// ── Турнир panel (tournament-hud-btn) ────────────────────────────────────────
// Separate from the compact card above: this is the dedicated screen with its
// own three tabs (Регистрация / Сетка / Рейтинг), opened from the standing
// gold button under the minimap rather than from the "События" list.
let _tourTab = 'reg';
let _tourRatingData = null; // null = not loaded yet, [] = loaded and empty

function openTournamentPanel() {
  const panel = document.getElementById('tournament-panel');
  if (!panel) return;
  panel.style.display = 'flex';
  if (typeof netTournamentSync === 'function') netTournamentSync();
  switchTournamentTab(_tourTab);
}

function closeTournamentPanel() {
  const panel = document.getElementById('tournament-panel');
  if (panel) panel.style.display = 'none';
}

function _tournamentPanelOpen() {
  return document.getElementById('tournament-panel')?.style.display === 'flex';
}

function switchTournamentTab(tab) {
  _tourTab = tab;
  ['reg', 'bracket', 'rating'].forEach(id => document.getElementById('ttab-' + id)?.classList.toggle('active', id === tab));
  _renderTournamentPanelBody();
  if (tab === 'rating' && typeof netGetTournamentRating === 'function') netGetTournamentRating();
}

// Период вращения лучей — тот же, что у .trx-hero-glow в css/style.css.
const _TRX_GLOW_SPIN_MS = 30000;
function _renderTournamentPanelBody() {
  const el = document.getElementById('tournament-panel-body');
  if (!el) return;
  // Вкладка «Регистрация» перерисовывается раз в секунду (setInterval ниже).
  // Раньше каждый тик заново вставлял весь HTML, и лучи за кубком
  // (.trx-hero-glow) начинали вращение с нуля — круг дёргался раз в секунду.
  // Теперь DOM трогается, только когда текст правда поменялся, а у
  // пересозданных лучей фаза берётся от часов: поворот продолжается с того
  // же угла, где был.
  _evtSetHTML(el, _tourTab === 'bracket' ? _trxBracketHTML()
                : _tourTab === 'rating'  ? _trxRatingHTML()
                : _trxRegHTML());
  const glow = el.querySelector('.trx-hero-glow');
  // Только у только что вставленных: уже крутящимся сдвиг задержки дал бы рывок.
  if (glow && !glow.style.animationDelay) glow.style.animationDelay = `-${(Date.now() % _TRX_GLOW_SPIN_MS) / 1000}s`;
}

// Which colour tag a match's tag reads as — 'ub'/'ubFinal' are the upper
// bracket, everything else (including the finals) reuses lb/gf; see
// server/game/tournament.js's _trBuildRoundGroups for where these tags come
// from originally.
const _TOUR_TAG_LABEL = {
  ub: 'Верх', ubFinal: 'Финал верха',
  lb: 'Низ', lbSemi: 'Низ', lbFinal: 'Финал низа',
  grandFinal: 'Гранд-финал',
};
function _tourTagClass(tag) {
  return tag === 'grandFinal' ? 'gf' : (tag === 'ub' || tag === 'ubFinal') ? 'ub' : 'lb';
}

// ── Турнир: оформление окна («trx») ─────────────────────────────────────────
// Три вкладки панели: «Турнир» — статус, места, призы и формат; «Сетка» —
// этапы и бои по раундам, свои бои подсвечены; «Рейтинг» — пьедестал, своё
// место и общий список (+1 за любую победу, +5 за победу в турнире).
const _TRX_ROUND_NAME = {
  1: '1/8 финала', 2: 'Четвертьфинал', 3: 'Полуфинал верха', 4: 'Финал верха',
  5: 'Нижняя сетка', 6: 'Полуфинал низа', 7: 'Финал низа', 8: 'Гранд-финал',
};
const _TRX_TROPHY = `<svg viewBox="0 0 64 64" width="56" height="56" aria-hidden="true">
  <defs><linearGradient id="trxg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe9a8"/><stop offset=".55" stop-color="#f0b84a"/><stop offset="1" stop-color="#b47a1c"/></linearGradient></defs>
  <path d="M20 8h24v14c0 7-5 13-12 13S20 29 20 22z" fill="url(#trxg)"/>
  <path d="M20 12h-7c0 8 4 13 9 14M44 12h7c0 8-4 13-9 14" fill="none" stroke="#f0b84a" stroke-width="3" stroke-linecap="round"/>
  <path d="M29 35h6v8h-6z" fill="#d49a32"/><path d="M22 43h20l2 8H20z" fill="url(#trxg)"/><rect x="18" y="51" width="28" height="5" rx="2" fill="#b47a1c"/>
  <path d="M32 13l2 4.2 4.6.6-3.3 3.2.8 4.6L32 23.4l-4.1 2.2.8-4.6-3.3-3.2 4.6-.6z" fill="#fff6d6" opacity=".9"/></svg>`;

function _trxState() {
  return (typeof _trState !== 'undefined' && _trState) || { phase: 'idle', nextAt: 0, queued: 0, needed: TOURNAMENT_SIZE, live: false, minLevel: TOURNAMENT_MIN_LEVEL, round: 0, totalRounds: 8, bracket: [] };
}
function _trxMe() { return (typeof netUsername !== 'undefined' && netUsername) || (player && player.username) || ''; }

function _trxRegHTML() {
  const st = _trxState();
  const m = _tournamentModel();
  const need = st.needed || TOURNAMENT_SIZE;
  const q = Math.min(need, st.queued || 0);
  const live = st.phase === 'live';
  const slots = Array.from({ length: need }, (_, i) => `<i class="${live || i < q ? 'on' : ''}"></i>`).join('');
  const status = live
    ? `<b>Идёт ${_TRX_ROUND_NAME[st.round] ? _TRX_ROUND_NAME[st.round].toLowerCase() : 'раунд ' + st.round}</b><span>раунд ${st.round} из ${st.totalRounds}</span>`
    : st.phase === 'reg'
      ? `<b>${q} / ${need}</b><span>стартует, как только наберётся ${need}</span>`
      : `<b>${m.stat && m.stat.value ? m.stat.value : '—'}</b><span>до открытия регистрации${m.stat && m.stat.note ? ' · ' + m.stat.note : ''}</span>`;
  const prize = (icon, title, val, sub) => `<div class="trx-prize"><span class="trx-prize-ic">${icon}</span><div><b>${title}</b><small>${sub}</small></div><em>${val}</em></div>`;
  const coin = '<img src="/images/nexum-coin_v2.png" alt="">';
  return `
    <div class="trx">
      <div class="trx-hero">
        <div class="trx-hero-glow"></div>
        <div class="trx-trophy">${_TRX_TROPHY}</div>
        <div class="trx-hero-title">Турнир</div>
        <div class="trx-hero-sub">игроков: ${need} · двойное выбывание · ${t('eventSchedTournament')}</div>
        <div class="trx-pill-row">${_evtPillHTML(m.pill)}</div>
        <div class="trx-status">${status}</div>
        <div class="trx-slots">${slots}</div>
        ${m.stat && m.stat.note && st.phase === 'reg' ? `<div class="trx-note">${m.stat.note}</div>` : ''}
        <div class="trx-action">${m.action || ''}</div>
      </div>

      <div class="trx-hdr">Награды</div>
      <div class="trx-prizes">
        ${prize('👑', 'Чемпион', `${coin}+100`, '+5 очков рейтинга')}
        ${prize('🥈', 'Финалист', `${coin}+50`, 'за гранд-финал')}
        ${prize('⚔', 'Победа в верхней сетке', `${coin}+10`, 'за каждый раунд')}
        ${prize('🛡', 'Победа в нижней сетке', `${coin}+5`, 'за каждый раунд')}
      </div>
      <div class="trx-note center">Каждая победа — <b>+1 очко</b> рейтинга и <b>+${TOURNAMENT_CLAN_XP_PER_WIN} очков</b> вашему клану (гранд-финал — <b>+${TOURNAMENT_CLAN_XP_FINAL}</b>), победа в турнире — <b>+5</b> очков. В рейтинг попадает каждый участник.</div>
      ${SEASON_TOURNAMENT_WIN_POINTS > 0 ? `<div class="trx-note center">Очки сезона: <b>+${SEASON_TOURNAMENT_WIN_POINTS}</b> за каждый выигранный бой, <b>+${SEASON_TOURNAMENT_FINAL_POINTS}</b> за победу в гранд-финале.</div>` : ''}

      <div class="trx-hdr">Формат</div>
      <div class="trx-format">
        <div class="trx-fmt ub"><b>Верхняя сетка</b><span>${need} → 1 · без поражений</span></div>
        <div class="trx-fmt-arrow">↓ проигрыш</div>
        <div class="trx-fmt lb"><b>Нижняя сетка</b><span>второй шанс · проигрыш — выбывание</span></div>
        <div class="trx-fmt gf"><b>Гранд-финал</b><span>победитель верха против победителя низа</span></div>
      </div>
      <div class="trx-facts">
        <div><span>Уровень</span><b>${st.minLevel || TOURNAMENT_MIN_LEVEL}+</b></div>
        <div><span>Бой</span><b>1 минута</b></div>
        <div><span>Ничья</span><b>по урону</b></div>
        <div><span>Раундов</span><b>${st.totalRounds || 8}</b></div>
      </div>
    </div>`;
}

function _trxBracketHTML() {
  const st = _trxState();
  const bracket = Array.isArray(st.bracket) ? st.bracket : [];
  const total = st.totalRounds || 8;
  const cur = st.phase === 'live' ? st.round : (bracket.length ? total + 1 : 0);
  const steps = Array.from({ length: total }, (_, i) => {
    const r = i + 1;
    const cls = r < cur ? 'done' : r === cur ? 'cur' : '';
    return `<div class="trx-step ${cls}"><i>${r < cur ? '✓' : r}</i><span>${_TRX_ROUND_NAME[r] || 'Раунд ' + r}</span></div>`;
  }).join('');
  if (!bracket.length) {
    return `<div class="trx"><div class="trx-steps">${steps}</div>
      <div class="trx-empty">${_TRX_TROPHY}<b>Сетка появится со стартом турнира</b><span>участников нужно: ${st.needed || TOURNAMENT_SIZE}</span></div></div>`;
  }
  const me = _trxMe();
  const last = bracket[bracket.length - 1];
  const gf = last && last.matches && last.matches.find(x => x.tag === 'grandFinal' && x.winnerId);
  const champ = gf ? (gf.winnerId === gf.a.id ? gf.a.name : gf.b.name) : null;
  const card = mt => {
    const decided = !!mt.winnerId;
    const row = (side) => {
      const won = decided && mt.winnerId === side.id, lost = decided && !won;
      return `<div class="trx-side${won ? ' win' : ''}${lost ? ' lose' : ''}${side.name === me ? ' me' : ''}"><span>${_escHtml(side.name)}</span>${won ? '<em>✓</em>' : ''}</div>`;
    };
    const mine = mt.a.name === me || mt.b.name === me;
    return `<div class="trx-match ${_tourTagClass(mt.tag)}${mine ? ' mine' : ''}${decided ? '' : ' open'}">${row(mt.a)}${row(mt.b)}</div>`;
  };
  const cols = bracket.map(r => {
    const groups = [['ub', 'Верхняя'], ['lb', 'Нижняя'], ['gf', 'Финал']].map(([k, label]) => {
      const ms = (r.matches || []).filter(mt => _tourTagClass(mt.tag) === k);
      return ms.length ? `<div class="trx-grp ${k}">${label}</div>${ms.map(card).join('')}` : '';
    }).join('');
    return `<div class="trx-col${r.round === cur ? ' live' : ''}">
      <div class="trx-col-hd"><b>${_TRX_ROUND_NAME[r.round] || 'Раунд ' + r.round}</b><span>раунд ${r.round}</span></div>${groups}</div>`;
  }).join('');
  return `<div class="trx">
    ${champ ? `<div class="trx-champ">${_TRX_TROPHY}<div><span>Чемпион турнира</span><b>${_escHtml(champ)}</b></div></div>` : ''}
    <div class="trx-steps">${steps}</div>
    <div class="tour-cols trx-cols">${cols}</div>
    <div class="trx-legend"><span class="ub">верхняя сетка</span><span class="lb">нижняя сетка</span><span class="me">ваши бои</span></div>
  </div>`;
}

function _trxRatingHTML() {
  const d = _tourRatingData;
  if (d === null) return `<div class="rating-loading">${t('questLoading')}</div>`;
  const rows = (d && d.rows) || [];
  const me = d && d.me;
  const rule = `<div class="trx-note center">+1 очко за любую победу в бою · +5 за победу в турнире</div>`;
  if (!rows.length) return `<div class="trx">${rule}<div class="trx-empty">${_TRX_TROPHY}<b>Рейтинг пока пуст</b><span>сыграйте в турнире — и вы в нём</span></div></div>`;
  const meName = _trxMe();
  const podium = rows.slice(0, 3);
  const order = [1, 0, 2].filter(i => podium[i]);
  const pod = order.map(i => {
    const r = podium[i];
    return `<div class="trx-pod p${i + 1}">
      <div class="trx-pod-cls">${typeof classBadgeHTML === 'function' ? classBadgeHTML(r.charClass, 30) : ''}</div>
      <div class="trx-pod-name">${_escHtml(r.username)}</div>
      <div class="trx-pod-pts">${r.points}<small>очк.</small></div>
      <div class="trx-pod-base"><span>${i + 1}</span></div>
    </div>`;
  }).join('');
  const meCard = me ? `<div class="trx-mecard">
      <div class="trx-mecard-rank">#${me.rank}</div>
      <div class="trx-mecard-main"><b>Ваше место</b><span>${me.wins} побед · ${me.titles} ${me.titles === 1 ? 'титул' : 'титулов'} · ${me.played} турн.</span></div>
      <div class="trx-mecard-pts">${me.points}<small>очков</small></div>
    </div>` : `<div class="trx-note center">Вас пока нет в рейтинге — зарегистрируйтесь на турнир</div>`;
  const list = rows.map((r, i) => `
    <div class="trx-row${r.username === meName ? ' me' : ''}">
      <span class="trx-row-n${i < 3 ? ' top' + (i + 1) : ''}">${i + 1}</span>
      <span class="trx-row-cls">${typeof classBadgeHTML === 'function' ? classBadgeHTML(r.charClass, 20) : ''}</span>
      <div class="trx-row-main"><b>${_escHtml(r.username)}</b><span>${r.titles ? `🏆×${r.titles} · ` : ''}${r.wins} побед · ${r.played} турн.</span></div>
      <span class="trx-row-pts">${r.points}</span>
    </div>`).join('');
  return `<div class="trx">${meCard}<div class="trx-podium">${pod}</div>${rule}<div class="trx-list">${list}</div></div>`;
}

function onTournamentRatingData(data) {
  // { rows, me } от сервера (repos/tournament.js); старый ответ — голый массив.
  _tourRatingData = Array.isArray(data) ? { rows: data, me: null } : (data || { rows: [], me: null });
  if (_tournamentPanelOpen() && _tourTab === 'rating') _renderTournamentPanelBody();
}

function onTournamentRatingError(msg) {
  const el = document.getElementById('tournament-panel-body');
  if (el && _tourTab === 'rating') el.innerHTML = `<div class="rating-empty">${_escHtml(msg || t('ratingErrorToast'))}</div>`;
  if (typeof _marketToast === 'function') _marketToast(msg || t('ratingErrorToast'), 'err');
}

// ── Кровавая Башня (corridor race) ──────────────────────────────────────────
// Open every day at 20:30 MSK for 5 minutes (see _race10Schedule,
// server/index.js); everyone who signs up runs, there is no headcount.
function _race10Model() {
  const st = (typeof _race10State !== 'undefined' && _race10State) || { phase: 'idle', nextAt: 0, queued: 0, startAt: 0, capacity: 0, minLevel: 10, reward: 10 };
  const inMatch = typeof _race10InMatch !== 'undefined' && _race10InMatch;
  const open = st.phase === 'reg';
  const tooLow = _evtLvl() < (st.minLevel || 10);
  const spent = _evtKnown(st.attemptsLeft) && st.attemptsLeft <= 0;
  const regEnds = { label: t('evtStatRegEnds'), value: _evtEtaUntil(st.startAt) };
  const waiting = tVars('race10Waiting', { n: st.queued || 0 });

  let pill, stat, action;
  if (inMatch) {
    pill = _evtPill('mine', t('evtPillInMatch'));
    stat = {
      label: t('evtStatRank'),
      value: _race10Total ? `${_race10Rank || '–'}/${_race10Total}` : '–',
      note: tVars('race10ScoreFmt', { dmg: Math.floor(_race10MyDamage || 0), rank: _race10Rank || 0, total: _race10Total || 0 }),
    };
    action = _evtBtn(t('race10PhaseFighting'));
  } else if (!open) {
    const eta = _evtEtaUntil(st.nextAt);
    pill = _evtPill('soon', tVars('evtPillInFmt', { t: eta }));
    stat = { label: t('evtStatStartsIn'), value: eta, note: st.nextAt ? _fmtEventWhen(st.nextAt) : '' };
    action = _evtBtn(t('dbClosedBtn'));
  } else if (tooLow) {
    pill = _evtPill('off', tVars('evtPillLvlFmt', { n: st.minLevel }));
    stat = { ...regEnds, note: tVars('a3NeedLevelFmt', { n: st.minLevel }) };
    action = _evtBtn(tVars('a3NeedLevelFmt', { n: st.minLevel }));
  } else if (spent && !_race10Registered) {
    pill = _evtPill('off', t('evtPillNoAttempts'));
    stat = { ...regEnds, note: t('evtNoteTomorrow') };
    action = _evtBtn(t('a3NoAttempts'));
  } else if (_race10Registered) {
    pill = _evtPill('mine', t('evtPillQueued'));
    stat = { ...regEnds, note: `${t('a3PhaseQueued')} · ${waiting}` };
    action = _evtBtn(t('dbLeaveBtn'), 'netRace10Unregister()', 'db-leave');
  } else {
    pill = _evtPill('open', t('evtPillReg'));
    stat = { ...regEnds, note: waiting };
    action = _evtBtn(t('dbJoinBtn'), 'netRace10Register()');
  }

  return {
    pill, stat, action,
    facts: [
      [t('evtFactLevel'), `${st.minLevel}+`],
      [t('evtFactWhen'), t('eventSchedRace10')],
      [t('evtFactPlayers'), t('evtPlayersAll')],
      _evtAttemptsFact(st),
    ],
    rules: [
      t('race10Rule6'), t('race10Rule1'), t('race10Rule8'), t('race10Rule2'), t('race10Rule3'),
      t('race10Rule4'), t('race10Rule5'),
      tVars('a3Rule5', { n: st.minLevel }),
    ],
    rewardsHdr: t('race10RewardHdr'),
    rewards: `<div class="db-rewards">
        <div class="db-reward-row">
          <img src="/images/nexum-coin_v2.png" alt="">
          <span>${t('race10RewardAll')}</span><span class="db-reward-qty">+${st.reward}</span>
        </div>
        <div class="db-reward-row">
          <img src="/images/nexum-coin_v2.png" alt="">
          <span>${t('race10RewardWin')}</span><span class="db-reward-qty">+${st.winReward}</span>
        </div>
        <div class="db-reward-row">
          <span class="db-reward-fallback">🧪</span>
          <span>${t('race10RewardPotions')}</span><span class="db-reward-qty">×1 / ×2</span>
        </div>
      </div>`,
  };
}

// ── Страх (Fear) ─────────────────────────────────────────────────────────────
// On-demand: no schedule, no queue — the only gates are the min level and
// whether today's attempts are used up. Entering IS starting.
function _fearModel() {
  const st = (typeof _fearState !== 'undefined' && _fearState) || { attemptsLeft: null, maxAttempts: 2, maxWave: 59, minLevel: 10 };
  const inRun = typeof _fearInRun !== 'undefined' && _fearInRun;
  const spent = _evtKnown(st.attemptsLeft) && st.attemptsLeft <= 0;
  const tooLow = !inRun && _evtLvl() < (st.minLevel || 10);

  let pill, stat, action;
  if (inRun) {
    // wave is 0 for the grace window between landing in the hall and wave 1
    // actually spawning (see server's fearEnter) — "not fighting yet".
    pill = _evtPill('mine', t('evtPillInMatch'));
    stat = {
      label: t('evtStatWave'),
      value: `${_fearWave > 0 ? _fearWave : '–'}/${st.maxWave}`,
      note: _fearWave > 0 ? '' : t('fearPhaseReady'),
    };
    action = _evtBtn(t('fearInRunBtn'));
  } else if (tooLow) {
    pill = _evtPill('off', tVars('evtPillLvlFmt', { n: st.minLevel }));
    stat = _evtAttemptsStat(st, tVars('a3NeedLevelFmt', { n: st.minLevel }));
    action = _evtBtn(tVars('a3NeedLevelFmt', { n: st.minLevel }));
  } else if (spent) {
    pill = _evtPill('off', t('evtPillNoAttempts'));
    stat = _evtAttemptsStat(st, t('evtNoteTomorrow'));
    action = _evtBtn(t('a3NoAttempts'));
  } else {
    pill = _evtPill('open', t('evtPillReady'));
    stat = _evtAttemptsStat(st, t('fearPhaseIdle'));
    action = _evtBtn(t('fearEnterBtn'), 'netFearEnter()');
  }

  return {
    pill, stat, action,
    facts: [
      [t('evtFactLevel'), `${st.minLevel}+`],
      [t('evtFactWhen'), t('eventSchedFear')],
      [t('evtFactPlayers'), t('evtPlayersSolo')],
      _evtAttemptsFact(st),
    ],
    rules: [
      tVars('a3Rule5', { n: st.minLevel }), tVars('fearRule1', { n: st.maxAttempts }), t('fearRule2'),
      tVars('fearRule3', { n: st.maxWave }), t('fearRule4'), t('fearRule5'),
    ],
  };
}

// ── Логово боссов ────────────────────────────────────────────────────────────
// Fear's private hall with ONE boss of the player's choosing. The page is the
// ladder itself: every boss is its own card — sprite, level, how hard it hits,
// what it pays — with its own "В бой" button. Only a kill is limited (one a
// day, any boss); entering and dying are free. State comes from
// _bossLairState / _bossLairInRun (js/network.js _initBossLairHandlers).

// The boss as it looks in the hall: a frame of its «Пограничье» atlas
// (js/pm-monsters.js).
function _lairBossIcon(eid, size) {
  const html = typeof pmThumbHTML === 'function' ? pmThumbHTML(eid, size, 'lair-sprite') : '';
  return html || iconHTML('crown', Math.round(size * 0.6), '#e5484d');
}

function _lairFmt(n) {
  n = Math.round(n || 0);
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
  if (n >= 1e4) return Math.round(n / 1e3) + 'k';
  return String(n);
}

// What the server will spawn for this level (Room.fearSpawnBoss): that rung's
// own boss (BOSS_LAIR_BOSSES) on the 'boss' stat curve, times its multipliers.
function _lairBossInfo(lvl) {
  const row = bossLairBoss(lvl) || {};
  const st = monsterStatsAtLevel(lvl, 'boss');
  const k = bossLairScaling(lvl);
  return {
    eid: row.eid, name: row.key ? t(row.key) : (row.name || ''), color: row.color || '#e5484d',
    hp: st.hp * k.hpMult, atk: st.atk * k.atkMult,
    spdPct: Math.round((k.spdMult - 1) * 100), atkSpdPct: Math.round((1 / k.atkCdMult - 1) * 100),
  };
}

function _lairBossCardsHTML(st, inRun, lvl) {
  const shard = typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS.find(m => m.id === BOSS_LAIR_SHARD_ID) : null;
  const spent = _evtKnown(st.killsLeft) && st.killsLeft <= 0;
  st = { ...st, levels: st.levels || BOSS_LAIR_LEVELS };
  return `<div class="lair-list">${st.levels.map(bl => {
    const b = _lairBossInfo(bl);
    const stone = typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS.find(m => m.id === bossLairStoneId(bl)) : null;
    // Opens in order: the previous boss must have been killed once.
    const locked = !bossLairUnlocked(bl, st.maxKilled);
    const prev = st.levels[st.levels.indexOf(bl) - 1];
    const fighting = inRun && _bossLairLevel === bl;
    let btn;
    if (fighting) btn = `<button class="lair-go" disabled>${t('evtPillInMatch')}</button>`;
    else if (locked) btn = `<span class="lair-lock">${iconHTML('lock', 14)}<span>${tVars('bossLairLockFmt', { n: prev })}</span></span>`;
    else if (inRun || spent || lvl < st.minLevel) btn = `<button class="lair-go" disabled>${spent ? t('bossLairTomorrow') : t('bossLairFightBtn')}</button>`;
    else btn = `<button class="lair-go" onclick="netBossLairEnter(${bl})">${t('bossLairFightBtn')}</button>`;
    const fast = b.spdPct > 0
      ? `<span>${t('bossLairSpd')} <b>+${b.spdPct}%</b></span>` : '';
    return `
      <div class="lair-boss${locked ? ' is-locked' : ''}${fighting ? ' is-fighting' : ''}" style="--bc:${b.color}">
        <div class="lair-ico">${_lairBossIcon(b.eid, 56)}<span class="lair-badge">${bl}</span></div>
        <div class="lair-info">
          <div class="lair-name">${b.name}<span class="lair-lvl">${tVars('bossLairLvlFmt', { n: bl })}</span></div>
          <div class="lair-stats">
            <span>❤ <b>${_lairFmt(b.hp)}</b></span>
            <span>⚔ <b>${_lairFmt(b.atk)}</b></span>
            ${fast}
          </div>
          <div class="lair-rew">
            <span class="lair-rew-lbl">${t('evtRewardsHdr')}:</span>
            ${stone ? `<span class="lair-rew-it" title="${stone.name}">${_itemIcon(stone, 18)}×${BOSS_LAIR_STONES}</span>` : ''}
            ${shard ? `<span class="lair-rew-it" title="${shard.name}">${_itemIcon(shard, 18)}×${bl}</span>` : ''}
          </div>
        </div>
        <div class="lair-act">${btn}</div>
      </div>`;
  }).join('')}</div>`;
}

function _bossLairModel() {
  const st = (typeof _bossLairState !== 'undefined' && _bossLairState) || { levels: BOSS_LAIR_LEVELS, minLevel: BOSS_LAIR_MIN_LEVEL, maxKills: 1, killsLeft: null, maxKilled: 0 };
  const inRun = typeof _bossLairInRun !== 'undefined' && _bossLairInRun;
  const lvl = _evtLvl();
  const spent = _evtKnown(st.killsLeft) && st.killsLeft <= 0;
  const kills = {
    label: t('evtStatKills'),
    value: _evtKnown(st.killsLeft) ? `${st.killsLeft}/${st.maxKills}` : `?/${st.maxKills}`,
  };

  let pill, stat;
  if (inRun) {
    pill = _evtPill('mine', t('evtPillInMatch'));
    stat = {
      label: t('evtStatNow'), text: true,
      value: tVars('bossLairFightFmt', { n: _bossLairLevel }),
      note: _bossLairUp ? t('bossLairPhaseFight') : t('bossLairPhaseCountdown'),
    };
  } else if (lvl < st.minLevel) {
    pill = _evtPill('off', tVars('evtPillLvlFmt', { n: st.minLevel }));
    stat = { ...kills, note: tVars('a3NeedLevelFmt', { n: st.minLevel }) };
  } else if (spent) {
    pill = _evtPill('off', t('evtPillKilledToday'));
    stat = { ...kills, note: t('bossLairNoteTomorrow') };
  } else {
    pill = _evtPill('open', t('evtPillReady'));
    stat = { ...kills, note: t('bossLairNotePick') };
  }

  return {
    pill, stat,
    extraHdr: t('bossLairBossesHdr'),
    extra: _lairBossCardsHTML(st, inRun, lvl),
    facts: [
      [t('evtFactLevel'), `${st.minLevel}+`],
      [t('evtFactWhen'), t('eventSchedFear')],
      [t('evtFactPlayers'), t('evtPlayersSolo')],
      [t('evtFactLimit'), t('bossLairLimitVal')],
    ],
    rules: [t('bossLairRule1'), t('bossLairRule2'), t('bossLairRule3'), t('bossLairRule4'), t('bossLairRule5'), t('bossLairRule6')],
  };
}

function onBossLairState() {
  _updateEventsBtnHighlight();
  if (_eventsPanelOpen()) _renderEventsBody();
}

// The kill's result screen — what the server actually paid (reward.items),
// not what the table promises: a full inventory or a day already used shows
// as such instead of a fake prize.
function showBossLairResult(level, reward) {
  const modal = document.getElementById('lair-result-modal');
  if (!modal) return;
  const r = reward || {};
  const rows = (r.items || []).map(it => {
    const def = typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS.find(m => m.id === it.id) : null;
    const img = (def && def.img) || it.img;
    return `<div class="db-reward-row">${img ? `<img src="${img}" alt="">` : '<span class="db-reward-fallback">🎁</span>'}
      <span>${(def && def.name) || it.name || it.id}</span><span class="db-reward-qty">×${it.qty || 1}</span></div>`;
  });
  let sub = tVars('bossLairResultSubFmt', { n: level });
  if (reward && r.counted === false) sub = t('bossLairResultNone');
  else if (!reward) sub = t('bossLairResultError');
  else if ((r.missed || []).length) sub += ' ' + t('bossLairResultMissed');
  document.getElementById('lair-result-sub').textContent = sub;
  document.getElementById('lair-result-rewards').innerHTML = rows.join('');
  modal.style.display = 'flex';
}

// Сотрудничество пройдено: окно, а не баннер. Баннер жил в том же элементе,
// что и отсчёт до мирового босса, а сервер сразу после победы переносит обоих
// в город — новый мир приходил следом, сбрасывал отсчёт и прятал итог через
// долю секунды. Окно закрывает только сам игрок.
// r — что прислал coopBossReward: кому досталось (won/winnerName) и что именно.
function showCoopResult(r) {
  const modal = document.getElementById('coop-result-modal');
  if (!modal || !r) return;
  const nameOf = id => {
    const def = typeof _anyItemDef === 'function' ? _anyItemDef(id) : null;
    return (def && def.name) || id;
  };
  const imgOf = id => {
    const def = typeof _anyItemDef === 'function' ? _anyItemDef(id) : null;
    return def && def.img;
  };
  const row = (img, name, qty, note) => `<div class="db-reward-row">${img ? `<img src="${img}" alt="">` : '<span class="db-reward-fallback">🎁</span>'}
      <span>${name}${note ? ` <small style="color:#f07886">${note}</small>` : ''}</span><span class="db-reward-qty">${qty}</span></div>`;
  const rows = [];
  if (r.nexum) rows.push(row('/images/nexum-coin_v2.png', 'Liberty', '+' + r.nexum));
  (r.items || []).forEach(it => rows.push(row(imgOf(it.id), nameOf(it.id), '×' + (it.qty || 1))));
  (r.missed || []).forEach(it => rows.push(row(imgOf(it.id), nameOf(it.id), '×' + (it.qty || 1), t('coopResultMissedNote'))));
  let sub;
  if (r.won) sub = r.failed ? t('coopBossRewardFailedMsg') : t('coopResultYoursMsg');
  else sub = r.winnerName ? tVars('coopBossLostNamedMsg', { name: r.winnerName }) : t('coopBossLostMsg');
  document.getElementById('coop-result-icon').textContent = r.won ? '👑' : '🏆';
  document.getElementById('coop-result-title').textContent = t('coopClearedMsg');
  document.getElementById('coop-result-sub').textContent = sub;
  document.getElementById('coop-result-rewards').innerHTML = rows.join('');
  modal.style.display = 'flex';
}

function closeCoopResult() {
  const modal = document.getElementById('coop-result-modal');
  if (modal) modal.style.display = 'none';
}

function closeBossLairResult() {
  const modal = document.getElementById('lair-result-modal');
  if (modal) modal.style.display = 'none';
}

// ── Сотрудничество (Coop) tab ────────────────────────────────────────────────
// Group lobby instead of random matchmaking: a leader creates a group
// (netCoopGroupCreate), it shows up in everyone else's open-group list
// (_coopOpenGroups, pushed as coopGroupList), someone else joins it
// (netCoopGroupJoin), the leader can kick that member back out
// (netCoopGroupKick), and only the leader can actually launch the run
// (netCoopGroupStart) — see js/network.js's _initCoopHandlers. Headline
// number is the current stage while running, otherwise how many of the
// daily attempts are left.
function _coopGroupPanelHTML(g) {
  const memberRow = g.memberId
    ? `<div class="coop-grp-row">
         <span class="coop-grp-name">${_esc(g.memberName)}</span>
         ${g.isLeader ? `<button class="coop-grp-kick" onclick="netCoopGroupKick()">${t('coopKickBtn')}</button>` : `<span class="coop-grp-tag">${t('coopYouTag')}</span>`}
       </div>`
    : `<div class="coop-grp-row coop-grp-empty"><span class="coop-grp-name">${t('coopSlotOpenLbl')}</span></div>`;
  const leaderRow = `<div class="coop-grp-row">
       <span class="coop-grp-name">${_esc(g.leaderName)}</span>
       <span class="coop-grp-tag">${g.isLeader ? t('coopYouTag') : t('coopLeaderTag')}</span>
     </div>`;

  const mainAction = g.isLeader
    ? (g.memberId
        ? `<button class="db-action" onclick="netCoopGroupStart()">${t('coopStartBtn')}</button>`
        : `<button class="db-action" disabled>${t('coopWaitingMemberLbl')}</button>`)
    : `<button class="db-action" disabled>${t('coopWaitingLeaderLbl')}</button>`;
  const secondaryLbl = g.isLeader ? t('coopDisbandBtn') : t('coopLeaveGroupBtn');

  return `
    <div class="coop-grp-box">
      ${leaderRow}
      ${memberRow}
    </div>
    ${mainAction}
    <button class="db-action db-leave" onclick="netCoopGroupLeave()">${secondaryLbl}</button>`;
}

function _coopOpenGroupsHTML() {
  const groups = (typeof _coopOpenGroups !== 'undefined' && _coopOpenGroups) || [];
  if (!groups.length) return `<div class="coop-open-empty">${t('coopNoGroupsLbl')}</div>`;
  return `<div class="coop-open-list">${groups.map(gr => `
    <div class="coop-open-row">
      <span class="coop-grp-name">${_esc(gr.leaderName)}</span>
      <button class="coop-join-btn" onclick="netCoopGroupJoin('${gr.id}')">${t('coopJoinBtn')}</button>
    </div>`).join('')}</div>`;
}

function _coopModel() {
  const st = (typeof _coopState !== 'undefined' && _coopState) || { attemptsLeft: null, maxAttempts: 1, maxStage: 8, minLevel: 10 };
  const inRun = typeof _coopInRun !== 'undefined' && _coopInRun;
  const group = typeof _coopGroup !== 'undefined' ? _coopGroup : null;
  const spent = _evtKnown(st.attemptsLeft) && st.attemptsLeft <= 0;
  const tooLow = !inRun && _evtLvl() < (st.minLevel || 10);

  let pill, stat, action;
  if (inRun) {
    // stage is 0 for the grace window between landing and stage 1 actually
    // spawning (see server's coopGroupStart) — "not fighting yet".
    pill = _evtPill('mine', t('evtPillInMatch'));
    stat = {
      label: t('evtStatStage'),
      value: `${_coopStageNo > 0 ? _coopStageNo : '–'}/${st.maxStage}`,
      note: _coopStageNo > 0 ? '' : t('coopPhaseReady'),
    };
    action = _evtBtn(t('fearInRunBtn'));
  } else if (group) {
    pill = _evtPill('mine', t('evtPillInGroup'));
    stat = _evtAttemptsStat(st, group.isLeader ? t('coopPhaseLeaderLbl') : t('coopPhaseMemberLbl'));
    action = _coopGroupPanelHTML(group);
  } else if (tooLow) {
    pill = _evtPill('off', tVars('evtPillLvlFmt', { n: st.minLevel }));
    stat = _evtAttemptsStat(st, tVars('a3NeedLevelFmt', { n: st.minLevel }));
    action = _evtBtn(tVars('a3NeedLevelFmt', { n: st.minLevel }));
  } else if (spent) {
    pill = _evtPill('off', t('evtPillNoAttempts'));
    stat = _evtAttemptsStat(st, t('evtNoteTomorrow'));
    action = _evtBtn(t('a3NoAttempts'));
  } else {
    pill = _evtPill('open', t('evtPillReady'));
    stat = _evtAttemptsStat(st, t('fearPhaseIdle'));
    action = _evtBtn(t('coopCreateGroupBtn'), 'netCoopGroupCreate()')
      + `<div class="evp-sub-hdr">${t('evtOpenGroupsHdr')}</div>${_coopOpenGroupsHTML()}`;
  }

  return {
    pill, stat, action,
    facts: [
      [t('evtFactLevel'), `${st.minLevel}+`],
      [t('evtFactWhen'), t('eventSchedCoop')],
      [t('evtFactPlayers'), '2'],
      _evtAttemptsFact(st),
    ],
    rules: [
      t('coopRule1'), tVars('a3Rule5', { n: st.minLevel }),
      st.maxAttempts === 1 ? t('coopRuleOneAttempt') : tVars('fearRule1', { n: st.maxAttempts }),
      t('coopRule2'), t('coopRule3'), t('coopRule4'), t('coopRule5'),
    ],
  };
}

// Called from the network handlers on every server push.
function onCoopState() {
  _updateEventsBtnHighlight();
  if (_eventsPanelOpen() && _eventTab === 'coop') _renderEventsBody();
}

// ── Элитная фарм-зона tab ────────────────────────────────────────────────────
// Same group-lobby shape as Coop's own tab above, just FARM2_PARTY_SIZE seats
// (leader + up to 2 members) instead of 2 — a leader creates a group
// (netFarm2GroupCreate), it shows up in everyone else's open-group list
// (_farm2OpenGroups, pushed as farm2GroupList), someone else joins it
// (netFarm2GroupJoin), the leader can kick any one member back out
// (netFarm2GroupKick, which — unlike Coop — needs to say WHICH member), and
// only the leader can actually launch the run (netFarm2GroupStart) — see
// js/network.js's _initFarm2Handlers. No stage counter: this is a free-roam
// farm zone, not a wave/boss run, so the headline number is minutes left of
// the daily cap instead.
function _farm2GroupPanelHTML(g) {
  const openSlots = Math.max(0, (g.maxMembers || 2) - (g.members || []).length);
  const memberRows = (g.members || []).map(m => `
    <div class="coop-grp-row">
      <span class="coop-grp-name">${_esc(m.name)}</span>
      ${g.isLeader ? `<button class="coop-grp-kick" onclick="netFarm2GroupKick('${m.id}')">${t('coopKickBtn')}</button>` : (socket && m.id === socket.id ? `<span class="coop-grp-tag">${t('coopYouTag')}</span>` : '')}
    </div>`).join('');
  const openRows = Array.from({ length: openSlots }, () =>
    `<div class="coop-grp-row coop-grp-empty"><span class="coop-grp-name">${t('coopSlotOpenLbl')}</span></div>`).join('');
  const leaderRow = `<div class="coop-grp-row">
       <span class="coop-grp-name">${_esc(g.leaderName)}</span>
       <span class="coop-grp-tag">${g.isLeader ? t('coopYouTag') : t('coopLeaderTag')}</span>
     </div>`;

  const mainAction = g.isLeader
    ? (openSlots === 0
        ? `<button class="db-action" onclick="netFarm2GroupStart()">${t('coopStartBtn')}</button>`
        : `<button class="db-action" disabled>${t('coopWaitingMemberLbl')}</button>`)
    : `<button class="db-action" disabled>${t('coopWaitingLeaderLbl')}</button>`;
  const secondaryLbl = g.isLeader ? t('coopDisbandBtn') : t('coopLeaveGroupBtn');

  return `
    <div class="coop-grp-box">
      ${leaderRow}
      ${memberRows}
      ${openRows}
    </div>
    ${mainAction}
    <button class="db-action db-leave" onclick="netFarm2GroupLeave()">${secondaryLbl}</button>`;
}

function _farm2OpenGroupsHTML() {
  const groups = (typeof _farm2OpenGroups !== 'undefined' && _farm2OpenGroups) || [];
  if (!groups.length) return `<div class="coop-open-empty">${t('coopNoGroupsLbl')}</div>`;
  return `<div class="coop-open-list">${groups.map(gr => `
    <div class="coop-open-row">
      <span class="coop-grp-name">${_esc(gr.leaderName)} (${gr.size}/${gr.maxSize})</span>
      <button class="coop-join-btn" onclick="netFarm2GroupJoin('${gr.id}')">${t('coopJoinBtn')}</button>
    </div>`).join('')}</div>`;
}

function _xpdGroupPanelHTML(g) {
  const openSlots = Math.max(0, (g.maxMembers || 4) - (g.members || []).length);
  const memberRows = (g.members || []).map(m => `
    <div class="coop-grp-row">
      <span class="coop-grp-name">${_esc(m.name)}</span>
      ${g.isLeader ? `<button class="coop-grp-kick" onclick="netXpdGroupKick('${m.id}')">${t('coopKickBtn')}</button>` : (socket && m.id === socket.id ? `<span class="coop-grp-tag">${t('coopYouTag')}</span>` : '')}
    </div>`).join('');
  const openRows = Array.from({ length: openSlots }, () =>
    `<div class="coop-grp-row coop-grp-empty"><span class="coop-grp-name">${t('coopSlotOpenLbl')}</span></div>`).join('');
  const leaderRow = `<div class="coop-grp-row">
       <span class="coop-grp-name">${_esc(g.leaderName)}</span>
       <span class="coop-grp-tag">${g.isLeader ? t('coopYouTag') : t('coopLeaderTag')}</span>
     </div>`;

  const mainAction = g.isLeader
    ? (openSlots === 0
        ? `<button class="db-action" onclick="netXpdGroupStart()">${t('coopStartBtn')}</button>`
        : `<button class="db-action" disabled>${t('coopWaitingMemberLbl')}</button>`)
    : `<button class="db-action" disabled>${t('coopWaitingLeaderLbl')}</button>`;
  const secondaryLbl = g.isLeader ? t('coopDisbandBtn') : t('coopLeaveGroupBtn');

  return `
    <div class="coop-grp-box">
      ${leaderRow}
      ${memberRows}
      ${openRows}
    </div>
    ${mainAction}
    <button class="db-action db-leave" onclick="netXpdGroupLeave()">${secondaryLbl}</button>`;
}

function _xpdOpenGroupsHTML() {
  const groups = (typeof _xpdOpenGroups !== 'undefined' && _xpdOpenGroups) || [];
  if (!groups.length) return `<div class="coop-open-empty">${t('coopNoGroupsLbl')}</div>`;
  return `<div class="coop-open-list">${groups.map(gr => `
    <div class="coop-open-row">
      <span class="coop-grp-name">${_esc(gr.leaderName)} (${gr.size}/${gr.maxSize})</span>
      <button class="coop-join-btn" onclick="netXpdGroupJoin('${gr.id}')">${t('coopJoinBtn')}</button>
    </div>`).join('')}</div>`;
}

// ── Подземелье опыта ─────────────────────────────────────────────────────────
// Лобби — как у Элитной фарм-зоны (группа из 5), в забеге — таймер.
function _xpdLeftMs() { return Math.max(0, (_xpdEndsAt || 0) - (Date.now() + (_xpdSkew || 0))); }
function _xpdModel() {
  const st = (typeof _xpdState !== 'undefined' && _xpdState) || { entryLevel: 45, partySize: 5, durationS: 600, xpPerKill: 5000, mobLevel: 45, mobs: 100, respawnS: 4, maxAttempts: 1, attemptsLeft: null };
  const inRun = typeof _xpdInRun !== 'undefined' && _xpdInRun;
  const group = typeof _xpdGroup !== 'undefined' ? _xpdGroup : null;
  const tooLow = !inRun && _evtLvl() < st.entryLevel;
  const spent = _evtKnown(st.attemptsLeft) && st.attemptsLeft <= 0;
  const mins = Math.round(st.durationS / 60);
  const xpStat = note => _evtAttemptsStat(st, note);
  let pill, stat, action;
  if (inRun) {
    pill = _evtPill('mine', t('evtPillInMatch'));
    stat = { label: t('xpdTimeLeftLbl'), value: _srFmt(_xpdLeftMs()), note: t('xpdInRunNote') };
    action = _evtBtn(t('fearInRunBtn'));
  } else if (group) {
    pill = _evtPill('mine', t('evtPillInGroup'));
    stat = xpStat(group.isLeader ? t('coopPhaseLeaderLbl') : t('coopPhaseMemberLbl'));
    action = _xpdGroupPanelHTML(group);
  } else if (tooLow) {
    pill = _evtPill('off', tVars('evtPillLvlFmt', { n: st.entryLevel }));
    stat = xpStat(tVars('a3NeedLevelFmt', { n: st.entryLevel }));
    action = _evtBtn(tVars('a3NeedLevelFmt', { n: st.entryLevel }));
  } else if (spent) {
    pill = _evtPill('off', t('evtPillNoAttempts'));
    stat = xpStat(t('evtNoteTomorrow'));
    action = _evtBtn(t('xpdNoAttemptLbl'));
  } else {
    pill = _evtPill('open', t('evtPillReady'));
    stat = xpStat(t('fearPhaseIdle'));
    action = _evtBtn(t('coopCreateGroupBtn'), 'netXpdGroupCreate()')
      + `<div class="evp-sub-hdr">${t('evtOpenGroupsHdr')}</div>${_xpdOpenGroupsHTML()}`;
  }
  return {
    pill, stat, action,
    facts: [
      [t('evtFactLevel'), `${st.entryLevel}+`],
      [t('evtFactWhen'), t('eventSchedFear')],
      [t('evtFactPlayers'), String(st.partySize)],
      [t('evtFactLimit'), tVars('xpdMinutesFmt', { n: mins })],
      _evtAttemptsFact(st),
    ],
    rules: [
      tVars('xpdRule1', { n: st.entryLevel, p: st.partySize }),
      tVars('xpdRule2', { n: mins }),
      tVars('xpdRule3', { m: st.mobs, l: st.mobLevel, s: st.respawnS }),
      tVars('xpdRule4', { xp: st.xpPerKill }),
      t('xpdRule5'),
      tVars('xpdRule6', { n: st.maxAttempts }),
    ],
  };
}

function onXpdState() {
  if (_eventsPanelOpen() && _eventTab === 'xpd') _renderEventsBody();
}

// Плашка с таймером сверху, пока идёт забег.
function drawXpdHud() {
  if (typeof _xpdInRun === 'undefined' || !_xpdInRun || !player || !player.type) return;
  const left = _xpdLeftMs();
  if (left <= 0) return;
  const F = 'system-ui, -apple-system, Arial';
  const w = hud(210), h = hud(34);
  const x = (W - w) / 2, y = hud(130);
  ctx.save();
  ctx.fillStyle = 'rgba(14,30,12,.86)';
  roundRect(ctx, x, y, w, h, 10); ctx.fill();
  ctx.strokeStyle = left < 30000 ? 'rgba(255,140,120,.85)' : 'rgba(160,240,120,.75)'; ctx.lineWidth = 1.5;
  roundRect(ctx, x, y, w, h, 10); ctx.stroke();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `bold ${hudF(13)}px ${F}`; ctx.fillStyle = '#eaffdf';
  ctx.fillText(`⚔ ${t('xpdTab')} · ${_srFmt(left)}`, x + w / 2, y + h / 2, w - hud(8));
  ctx.restore();
}

// ── Зеркальный зал ───────────────────────────────────────────────────────────
// Без лобби: входит текущая группа целиком (или один). В забеге — раунд и таймер.
function _mirLeftMs() { return Math.max(0, (_mirEndsAt || 0) - (Date.now() + (_mirSkew || 0))); }
function _mirRewardsHTML(st) {
  const rows = (st.rounds || []).map((r, i) => {
    const items = (r.reward || []).map(it => {
      const def = (typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS : []).find(m => m.id === it.id);
      return `${def ? def.name : it.id} ×${it.qty}`;
    }).join(', ');
    return `<li>${tVars('mirrorRewardRowFmt', { n: i + 1, a: Math.round(r.atk * 100), h: Math.round(r.hp * 100) })}: ${items}</li>`;
  });
  return rows.length ? `<ol class="evp-steps">${rows.join('')}</ol>` : '';
}
// Лобби — как у Подземелья опыта: группа ровно из partySize, запускает лидер.
function _mirGroupPanelHTML(g) {
  const openSlots = Math.max(0, (g.maxMembers || 4) - (g.members || []).length);
  const memberRows = (g.members || []).map(m => `
    <div class="coop-grp-row">
      <span class="coop-grp-name">${_esc(m.name)}</span>
      ${g.isLeader ? `<button class="coop-grp-kick" onclick="netMirrorGroupKick('${m.id}')">${t('coopKickBtn')}</button>` : (socket && m.id === socket.id ? `<span class="coop-grp-tag">${t('coopYouTag')}</span>` : '')}
    </div>`).join('');
  const openRows = Array.from({ length: openSlots }, () =>
    `<div class="coop-grp-row coop-grp-empty"><span class="coop-grp-name">${t('coopSlotOpenLbl')}</span></div>`).join('');
  const leaderRow = `<div class="coop-grp-row">
       <span class="coop-grp-name">${_esc(g.leaderName)}</span>
       <span class="coop-grp-tag">${g.isLeader ? t('coopYouTag') : t('coopLeaderTag')}</span>
     </div>`;
  const mainAction = g.isLeader
    ? (openSlots === 0
        ? `<button class="db-action" onclick="netMirrorGroupStart()">${t('coopStartBtn')}</button>`
        : `<button class="db-action" disabled>${t('coopWaitingMemberLbl')}</button>`)
    : `<button class="db-action" disabled>${t('coopWaitingLeaderLbl')}</button>`;
  return `
    <div class="coop-grp-box">${leaderRow}${memberRows}${openRows}</div>
    ${mainAction}
    <button class="db-action db-leave" onclick="netMirrorGroupLeave()">${g.isLeader ? t('coopDisbandBtn') : t('coopLeaveGroupBtn')}</button>`;
}
function _mirOpenGroupsHTML() {
  const groups = (typeof _mirOpenGroups !== 'undefined' && _mirOpenGroups) || [];
  if (!groups.length) return `<div class="coop-open-empty">${t('coopNoGroupsLbl')}</div>`;
  return `<div class="coop-open-list">${groups.map(gr => `
    <div class="coop-open-row">
      <span class="coop-grp-name">${_esc(gr.leaderName)} (${gr.size}/${gr.maxSize})</span>
      <button class="coop-join-btn" onclick="netMirrorGroupJoin('${gr.id}')">${t('coopJoinBtn')}</button>
    </div>`).join('')}</div>`;
}
function _mirrorModel() {
  const st = (typeof _mirState !== 'undefined' && _mirState) || { entryLevel: 40, partySize: 5, maxAttempts: 2, attemptsLeft: null, timeLimitS: 360, rounds: [] };
  const inRun = typeof _mirInRun !== 'undefined' && _mirInRun;
  const group = typeof _mirGroup !== 'undefined' ? _mirGroup : null;
  const tooLow = !inRun && _evtLvl() < st.entryLevel;
  const spent = _evtKnown(st.attemptsLeft) && st.attemptsLeft <= 0;
  const mins = Math.round((st.timeLimitS || 360) / 60);
  const aStat = note => _evtAttemptsStat(st, note);
  let pill, stat, action;
  if (inRun) {
    pill = _evtPill('mine', t('evtPillInMatch'));
    stat = { label: tVars('mirrorRoundFmt', { n: _mirRound || 0, max: _mirMaxRound }), value: _srFmt(_mirLeftMs()), text: true };
    action = _evtBtn(t('mirrorLeaveBtn'), 'netMirrorLeave()');
  } else if (group) {
    pill = _evtPill('mine', t('evtPillInGroup'));
    stat = aStat(group.isLeader ? t('coopPhaseLeaderLbl') : t('coopPhaseMemberLbl'));
    action = _mirGroupPanelHTML(group);
  } else if (tooLow) {
    pill = _evtPill('off', tVars('evtPillLvlFmt', { n: st.entryLevel }));
    stat = aStat(tVars('a3NeedLevelFmt', { n: st.entryLevel }));
    action = _evtBtn(tVars('a3NeedLevelFmt', { n: st.entryLevel }));
  } else if (spent) {
    pill = _evtPill('off', t('evtPillNoAttempts'));
    stat = aStat(t('evtNoteTomorrow'));
    action = _evtBtn(t('xpdNoAttemptLbl'));
  } else {
    pill = _evtPill('open', t('evtPillReady'));
    stat = aStat(t('fearPhaseIdle'));
    action = _evtBtn(t('coopCreateGroupBtn'), 'netMirrorGroupCreate()')
      + `<div class="evp-sub-hdr">${t('evtOpenGroupsHdr')}</div>${_mirOpenGroupsHTML()}`;
  }
  return {
    pill, stat, action,
    facts: [
      [t('evtFactLevel'), `${st.entryLevel}+`],
      [t('evtFactWhen'), t('eventSchedFear')],
      [t('evtFactPlayers'), String(st.partySize || 5)],
      [t('evtFactLimit'), tVars('xpdMinutesFmt', { n: mins })],
      _evtAttemptsFact(st),
    ],
    rules: [
      tVars('mirrorRule1', { n: st.entryLevel, p: st.partySize || 5 }),
      t('mirrorRule2'),
      tVars('mirrorRule3', { n: (st.rounds || []).length || 3, m: mins }),
      t('mirrorRule4'),
      tVars('mirrorRule5', { n: st.maxAttempts || 2 }),
    ],
    rewards: _mirRewardsHTML(st),
  };
}
function onMirrorState() {
  if (_eventsPanelOpen() && _eventTab === 'mirror') _renderEventsBody();
}
// Плашка «Раунд n/3 · таймер» сверху, пока идёт забег.
function drawMirrorHud() {
  if (typeof _mirInRun === 'undefined' || !_mirInRun || !player || !player.type) return;
  const left = _mirLeftMs();
  const F = 'system-ui, -apple-system, Arial';
  const w = hud(230), h = hud(34);
  // Ниже рамки цели — в зале цель выбрана почти всегда.
  const x = (W - w) / 2, y = hud(166);
  ctx.save();
  ctx.fillStyle = 'rgba(18,20,40,.86)';
  roundRect(ctx, x, y, w, h, 10); ctx.fill();
  ctx.strokeStyle = left < 30000 ? 'rgba(255,140,120,.85)' : 'rgba(185,199,255,.75)'; ctx.lineWidth = 1.5;
  roundRect(ctx, x, y, w, h, 10); ctx.stroke();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `bold ${hudF(13)}px ${F}`; ctx.fillStyle = '#eef1ff';
  const r = _mirRound ? tVars('mirrorRoundFmt', { n: _mirRound, max: _mirMaxRound }) : t('mirrorGetReady');
  ctx.fillText(`🪞 ${r} · ${_srFmt(left)}`, x + w / 2, y + h / 2, w - hud(8));
  ctx.restore();
}

function _farm2Model() {
  const st = (typeof _farm2State !== 'undefined' && _farm2State) || { entryLevel: 30, partySize: 3, dailyMinutes: 120, minutesLeft: null };
  const inRun = typeof _farm2InRun !== 'undefined' && _farm2InRun;
  const group = typeof _farm2Group !== 'undefined' ? _farm2Group : null;
  const spent = _evtKnown(st.minutesLeft) && st.minutesLeft <= 0;
  const tooLow = !inRun && _evtLvl() < (st.entryLevel || 30);
  const minutes = note => ({
    label: t('evtStatMinutes'),
    value: _evtKnown(st.minutesLeft) ? tVars('farm2MinutesFmt', { n: st.minutesLeft, max: st.dailyMinutes }) : `?/${st.dailyMinutes}`,
    note,
  });

  let pill, stat, action;
  if (inRun) {
    pill = _evtPill('mine', t('evtPillInMatch'));
    stat = minutes(t('coopPhaseReady'));
    action = _evtBtn(t('fearInRunBtn'));
  } else if (group) {
    pill = _evtPill('mine', t('evtPillInGroup'));
    stat = minutes(group.isLeader ? t('coopPhaseLeaderLbl') : t('coopPhaseMemberLbl'));
    action = _farm2GroupPanelHTML(group);
  } else if (tooLow) {
    pill = _evtPill('off', tVars('evtPillLvlFmt', { n: st.entryLevel }));
    stat = minutes(tVars('a3NeedLevelFmt', { n: st.entryLevel }));
    action = _evtBtn(tVars('a3NeedLevelFmt', { n: st.entryLevel }));
  } else if (spent) {
    pill = _evtPill('off', t('evtPillNoTime'));
    stat = minutes(t('evtNoteTomorrow'));
    action = _evtBtn(t('farm2NoTimeLbl'));
  } else {
    pill = _evtPill('open', t('evtPillReady'));
    stat = minutes(t('fearPhaseIdle'));
    action = _evtBtn(t('coopCreateGroupBtn'), 'netFarm2GroupCreate()')
      + `<div class="evp-sub-hdr">${t('evtOpenGroupsHdr')}</div>${_farm2OpenGroupsHTML()}`;
  }

  return {
    pill, stat, action,
    facts: [
      [t('evtFactLevel'), `${st.entryLevel}+`],
      [t('evtFactWhen'), t('eventSchedFear')],
      [t('evtFactPlayers'), String(st.partySize)],
      [t('evtFactLimit'), t('eventSchedFarm2')],
    ],
    rules: [
      tVars('farm2Rule1', { n: st.entryLevel }), tVars('farm2Rule2', { n: st.partySize }), t('farm2Rule3'),
      t('farm2Rule4'), tVars('farm2Rule5', { n: st.dailyMinutes }),
    ],
    rewardsHdr: t('farm2DropHdr'),
    rewards: _farm2DropRows(),
  };
}

// Карта Элитной / Сезонной элитной фарм-зоны: монстры (те же виды и полоса
// уровней, что ставит generateFarmZone2, с её множителями силы) и дроп зоны —
// та же таблица, что в «Событиях» (в сезонной — шансы ×FARM2_SEASON_DROP_MULT).
function _farm2ZoneMonsterListHtml(season) {
  const eMap = new Map(ENEMY_DEF.map(e => [e.eid, e]));
  const lvl = Math.round((FARM2_LVL_MIN + FARM2_LVL_MAX) / 2);
  const sm = season ? (typeof FARM2_SEASON_STAT_MULT !== 'undefined' ? FARM2_SEASON_STAT_MULT : 2) : 1;
  const mult = season ? (typeof FARM2_SEASON_DROP_MULT !== 'undefined' ? FARM2_SEASON_DROP_MULT : 2) : 1;
  const xp = season ? (typeof FARM2_SEASON_XP_PER_KILL !== 'undefined' ? FARM2_SEASON_XP_PER_KILL : 2000) : FARM2_XP_PER_KILL;
  const species = (typeof FARM2_SPECIES !== 'undefined' ? FARM2_SPECIES : []).map(id => eMap.get(id)).filter(Boolean);
  const mons = species.map(base => {
    const st = monsterStatsAtLevel(lvl, base.eType);
    const hp = Math.round(st.hp * FARM2_STAT_MULT * sm), atk = Math.round(st.atk * FARM2_STAT_MULT * sm), def = Math.round(st.def * sm);
    return `<div class="mon-item">
      <div class="mon-hdr" onclick="_toggleMonster(this)">
        <span class="dot" style="background:${base.color || '#e0a23c'}"></span>
        <div class="mon-titles">
          <span class="mon-lvl" style="color:#e0a23c">${tVars('farmHighLevelRangeFmt', { a: FARM2_LVL_MIN, b: FARM2_LVL_MAX })}</span>
          <div class="mon-name-row"><span class="mon-name">${base.name}</span></div>
        </div>
        <span class="mon-chevron">›</span>
      </div>
      <div class="mon-body">
        <div class="fi-mstats"><span>HP <b>${hp}</b></span><span>ATK <b>${atk}</b></span><span>DEF <b>${def}</b></span><span>${t('spdAbbrev')} <b>${Math.round(base.spd * FARM2_SPD_MULT)}</b></span></div>
      </div>
    </div>`;
  }).join('');
  const hint = season
    ? tVars('farm2sMapHintFmt', { n: (typeof FARM2_SEASON_PARTY_MIN !== 'undefined' ? FARM2_SEASON_PARTY_MIN : 2), s: sm, m: mult, xp })
    : t('farm2Rule4');
  return `<div style="padding:0 4px 12px;color:#83725a;font-size:11px;line-height:1.5">${hint}</div>${mons}
    <div class="fi-drops-hdr" style="margin:12px 4px 6px">${season ? tVars('farm2sDropHdrFmt', { m: mult }) : t('farm2DropHdr')}</div>
    ${_farm2DropRows(mult, xp)}`;
}

// ── Сезонная элитная фарм-зона 2 ────────────────────────────────────────
// Не группа и не инстанс: общий этаж за сезонным билетом, вход кнопкой
// отсюда (или пунктом телепорта в хабе). Пускает сервер (TICKET_ONLY и
// уровень, server/world.js); здесь — только состояние кнопки.
// ── Сезонная элитная фарм-зона 2 ────────────────────────────────────────
// Соло: у каждого своя копия зоны, как данж Элитной фарм-зоны. Кнопка
// «Войти в зону» — сервер создаёт копию и переносит игрока
// (server/handlers2/farm2season.js). Нужны сезонный билет, уровень и минуты.
function _farm2SeasonModel() {
  const entry = typeof FARM2_SEASON_ENTRY_LEVEL !== 'undefined' ? FARM2_SEASON_ENTRY_LEVEL : 30;
  const xp = typeof FARM2_SEASON_XP_PER_KILL !== 'undefined' ? FARM2_SEASON_XP_PER_KILL : 2000;
  const mult = typeof FARM2_SEASON_DROP_MULT !== 'undefined' ? FARM2_SEASON_DROP_MULT : 2;
  const dayMin = typeof FARM2_SEASON_DAILY_MINUTES !== 'undefined' ? FARM2_SEASON_DAILY_MINUTES : 60;
  const ticket = typeof _seasonTicketOn === 'function' && _seasonTicketOn();
  const inside = !!(typeof dungeon !== 'undefined' && dungeon && dungeon.farmZone2 && dungeon.farmZone2.seasonWing);
  const tooLow = _evtLvl() < entry;
  const fst = window._farm2sState || null;
  const minLeft = fst && fst.minutesLeft != null ? fst.minutesLeft : null;
  const timeUp = minLeft != null && minLeft <= 0;
  const stat = {
    label: t('evtStatMinutes'),
    value: minLeft != null ? tVars('farm2MinutesFmt', { n: minLeft, max: dayMin }) : `?/${dayMin}`,
    note: `${t('evtStatXpPerKill')}: ${xp} · ${tVars('farm2sDropNoteFmt', { m: mult })}`,
  };
  let pill, action;
  if (inside) {
    pill = _evtPill('mine', t('evtPillInZone'));
    action = _evtBtn(t('evtPillInZone'));
  } else if (tooLow) {
    pill = _evtPill('off', tVars('evtPillLvlFmt', { n: entry }));
    action = _evtBtn(tVars('a3NeedLevelFmt', { n: entry }));
  } else if (!ticket) {
    pill = _evtPill('off', t('evtPillNeedTicket'));
    action = _evtBtn(t('farm2sBuyTicketBtn'), 'closeEventsPanel(); openGramShopPanel()');
  } else if (timeUp) {
    pill = _evtPill('off', t('evtPillNoTime'));
    action = _evtBtn(t('farm2NoTimeLbl'));
  } else {
    pill = _evtPill('open', t('evtPillReady'));
    action = _evtBtn(t('farm2sEnterBtn'), '_enterFarm2Season()');
  }
  return {
    pill, stat, action,
    facts: [
      [t('evtFactLevel'), `${entry}+`],
      [t('evtFactPlayers'), t('farm2sSoloLbl')],
      [t('evtFactAccess'), '🎟 ' + t('farm2sTicketFact')],
      [t('evtFactLimit'), tVars('farm2sLimitFmt', { n: dayMin })],
    ],
    rules: [
      tVars('farm2sRule1', { n: entry }), t('farm2sRuleSolo'), tVars('farm2sRuleLimit', { n: dayMin }),
      tVars('farm2sRule3', { xp, m: mult }), tVars('farm2sRuleStronger', { m: (typeof FARM2_SEASON_STAT_MULT !== 'undefined' ? FARM2_SEASON_STAT_MULT : 2) }), t('farm2Rule4'),
    ],
    rewardsHdr: tVars('farm2sDropHdrFmt', { m: mult }),
    rewards: _farm2DropRows(mult, xp),
  };
}
function _enterFarm2Season() {
  if (typeof netFarm2sEnter === 'function') netFarm2sEnter();
}

// The advanced-skill-book roll is ONE shared chance across the FULL 20-book
// pool (all classes × Q/W/E/R — see _rollFarm2Loot, server/index.js, which
// picks from the exact same `CRAFT_MATS.filter(m => m.advSkillKey)` set), so
// this breaks that single chance down per book (equal share of the pool) and
// renders each one's own class-skill icon, same idea as the original
// Фарм-зона's per-species _farmSpeciesBookRows above.
function _farm2AdvBookRows(mult = 1) {
  const pool = (typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS : []).filter(m => m.advSkillKey);
  if (!pool.length) return '';
  const perBookPct = _pctSmall(FARM2_ADV_SKILL_BOOK_CHANCE * mult / pool.length * 100);
  return pool.map(b => {
    const def = (typeof ADV_SKILL_DEF !== 'undefined' && ADV_SKILL_DEF[b.forClass] || []).find(s => s.key === b.advSkillKey);
    const icon = def && def.img
      ? `<img src="${def.img}" style="width:16px;height:16px;border-radius:4px;image-rendering:pixelated">`
      : iconHTML('book', 16, '#f5c542');
    return _dropRow(icon, b.name, perBookPct, _FARM_ADV_BOOK_CLASS_COLOR[b.forClass] || '#f5c542', b.id);
  }).join('');
}

// Same idea for the unique-weapon roll: one shared chance across the 5
// EPIC-tier uniques (see _rollFarm2Loot's `ITEM_DEF.filter(d => d.unique &&
// d.rarity === 'epic')` pool), broken down per weapon so each class's own
// drop and art shows up by name instead of one opaque merged line.
function _farm2UniqueWeaponRows(mult = 1) {
  const pool = (typeof ITEM_DEF !== 'undefined' ? ITEM_DEF : []).filter(d => d.unique && d.rarity === 'epic');
  if (!pool.length) return '';
  const perWeaponPct = _pctSmall(FARM2_UNIQUE_WEAPON_CHANCE * mult / pool.length * 100, 'gear');
  return pool.map(w => _dropRow(_itemIcon(w, 16), w.name, perWeaponPct, '#ff8a3d')).join('');
}

// Icon + label + chance row per drop kind — same _dropRow/_itemIcon pattern
// the original Фарм-зона's own monster-info panel uses (_farmDropBodyHtml
// above), so a player can see at a glance WHAT each line actually is instead
// of reading a name off a plain bullet list.
// mult/xp — для сезонной элитной зоны (шансы ×mult, свой опыт за монстра).
function _farm2DropRows(mult = 1, xpPerKill = null) {
  const boxRare     = typeof BOX_DEF !== 'undefined' ? BOX_DEF.find(b => b.id === 'box_rare') : null;
  const boxUncommon = typeof BOX_DEF !== 'undefined' ? BOX_DEF.find(b => b.id === 'box_uncommon') : null;
  const normStone    = typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS.find(m => m.id === 'norm_stone')  : null;
  const blessStone   = typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS.find(m => m.id === 'bless_stone') : null;
  const epicRec = typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS.find(m => m.id === 'rece') : null;
  const legRec  = typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS.find(m => m.id === 'recl') : null;

  const rows = [
    _dropRow(_nexumIconHtml(16), t('libertyLbl'), _pctSmall(FARM2_LIBERTY_CHANCE * mult * 100), '#e8c15a'),
    boxRare     ? _dropRow(_itemIcon(boxRare, 16),     boxRare.name,     _pctSmall(FARM2_BOX_RARE_CHANCE * mult * 100),     '#a58950') : '',
    boxUncommon ? _dropRow(_itemIcon(boxUncommon, 16), boxUncommon.name, _pctSmall(FARM2_BOX_UNCOMMON_CHANCE * mult * 100), '#90d653') : '',
    normStone   ? _dropRow(_itemIcon(normStone, 16),   normStone.name,   _pctSmall(FARM2_NORM_STONE_CHANCE * mult * 100),   '#f17e8b') : '',
    blessStone  ? _dropRow(_itemIcon(blessStone, 16),  blessStone.name,  _pctSmall(FARM2_BLESS_STONE_CHANCE * mult * 100),  '#efc680') : '',
    epicRec     ? _dropRow(_itemIcon(epicRec, 16),     epicRec.name,     _pctSmall(FARM2_EPIC_RECIPE_CHANCE * mult * 100),  '#c98fef') : '',
    legRec      ? _dropRow(_itemIcon(legRec, 16),      legRec.name,      _pctSmall(FARM2_LEGENDARY_RECIPE_CHANCE * mult * 100), '#f5c542') : '',
    _dropRow(iconHTML('star', 16, '#b4eb84'), t('clanPerkXp'), `<b style="color:#b4eb84">${xpPerKill || FARM2_XP_PER_KILL}</b>`, '#b4eb84'),
    // Золото — calcGoldDrop (shared/definitions.js): уровень монстра, 30%.
    _dropRow('🪙', t('npcGoldLbl'), `${goldAtLevel(FARM2_LVL_MIN)}–${goldAtLevel(FARM2_LVL_MAX)}g · 30%`),
    _zoneOreRow(FARM2_LVL_MIN),
    _farm2AdvBookRows(mult),
    _farm2UniqueWeaponRows(mult),
  ];
  return `<div class="fi-drops">${rows.join('')}</div>`;
}

// Called from the network handlers on every server push.
function onFarm2State() {
  _updateEventsBtnHighlight();
  if (_eventsPanelOpen() && _eventTab === 'farm2') _renderEventsBody();
}

// Called from the network handlers on every server push.
function onFearState() {
  _updateEventsBtnHighlight();
  if (_eventsPanelOpen() && _eventTab === 'fear') _renderEventsBody();
}

// Called from the network handlers on every server push.
function onRace10State() {
  _updateEventsBtnHighlight();
  if (_eventsPanelOpen() && _eventTab === 'race10') _renderEventsBody();
}

// Live damage-race feedback while the fight is on — rank/total aren't
// persisted in _race10State (they only make sense mid-fight), just enough
// module state to redraw the panel between pushes.
let _race10Rank = 0, _race10Total = 0;
function onRace10Score(rank, total) {
  _race10Rank = rank; _race10Total = total;
  if (_eventsPanelOpen() && _eventTab === 'race10') _renderEventsBody();
}

function showRace10Result(won, winnerName, myDamage, timedOut, reward, items) {
  const modal = document.getElementById('race10-result-modal');
  if (!modal) return;
  const title = won ? t('race10Victory') : (timedOut ? t('a3NoResult') : t('race10Defeat'));
  document.getElementById('race10-result-icon').textContent = won ? '👑' : (timedOut ? '⏳' : '💀');
  document.getElementById('race10-result-title').textContent = title;
  document.getElementById('race10-result-title').style.color = won ? '#ffd18a' : '#f07886';
  document.getElementById('race10-result-sub').textContent = won
    ? t('race10VictorySub')
    : (timedOut ? t('race10NoResultSub') : tVars('race10DefeatSub', { name: winnerName || '?', dmg: Math.floor(myDamage || 0) }));
  // Paid to everyone who landed a hit on the boss, not only the winner — so
  // this block is no longer a victory-only decoration and has to render an
  // item list too. Empty (and hidden) for anyone who never reached the boss:
  // claiming a reward that did not land is the one thing it must not do.
  const _rwRows = [];
  if (reward) {
    _rwRows.push(`<div class="db-reward-row"><img src="/images/nexum-coin_v2.png" alt="">
       <span>Liberty</span><span class="db-reward-qty">+${reward}</span></div>`);
  }
  (items || []).forEach(it => {
    _rwRows.push(`<div class="db-reward-row">${it.img
      ? `<img src="${it.img}" alt="">`
      : '<span class="db-reward-fallback">🧪</span>'}
       <span>${it.name || it.id}</span><span class="db-reward-qty">×${it.qty || 1}</span></div>`);
  });
  document.getElementById('race10-result-rewards').innerHTML = _rwRows.join('');
  modal.style.display = 'flex';
}

function closeRace10Result() {
  const modal = document.getElementById('race10-result-modal');
  if (modal) modal.style.display = 'none';
  // Same reasoning as closeArena3Result: server already moved this player
  // back to the hub safe zone when the race ended, this just makes the
  // client catch up visually.
  if (typeof netRace10Return === 'function') netRace10Return();
}

// Called from the network handlers on every server push.
function onArena3State() {
  _updateEventsBtnHighlight();
  if (_eventsPanelOpen() && _eventTab === 'a3') _renderEventsBody();
}

function closeArena3Result() {
  const modal = document.getElementById('a3-result-modal');
  if (modal) modal.style.display = 'none';
  // Server already moved this player back to the hub spawn (a safe zone) the
  // moment the match ended — this just makes the client catch up visually
  // instead of leaving them rendered wherever the arena left them.
  if (typeof netArena3Return === 'function') netArena3Return();
}

// ── 3v3 match countdown ──────────────────────────────────────────────────────
// A small on-screen clock for the round's 3-minute duration (ARENA3_ROUND_MS,
// server/index.js), shown from the moment the pre-fight freeze ends until the
// match's result modal appears. Built lazily, same pattern as _dbFreezeEl above.
let _a3TimerTick = null;
function _a3TimerEl() {
  let el = document.getElementById('a3-match-timer');
  if (!el) {
    el = document.createElement('div');
    el.id = 'a3-match-timer';
    document.body.appendChild(el);
  }
  return el;
}
function showArena3Timer(endAt) {
  if (!endAt) return;
  const el = _a3TimerEl();
  clearInterval(_a3TimerTick);
  const paint = () => {
    const msLeft = Math.max(0, endAt - Date.now());
    const s = Math.ceil(msLeft / 1000);
    el.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    el.style.display = 'block';
    if (msLeft <= 0) clearInterval(_a3TimerTick);
  };
  paint();
  _a3TimerTick = setInterval(paint, 250);
}
function hideArena3Timer() {
  clearInterval(_a3TimerTick);
  _a3TimerTick = null;
  const el = document.getElementById('a3-match-timer');
  if (el) el.style.display = 'none';
}

// ── Guild War (Война гильдий) ────────────────────────────────────────────────
// _gwState is pushed by js/network.js's guildWarState handler (and seeded by
// gameStart) — phase/nextAt drive the countdown, ownerClanName describes who
// holds the tower whether or not the zone is open right now.
// Схема поля боя: четыре угловые комнаты с вышками-кристаллами, зал в
// центре, входы посередине сторон. Цвет кристалла — владелец вышки
// относительно смотрящего (_gwSideOf: свой / чужой / ничья). Без бесконечных
// CSS-анимаций: панель перерисовывается раз в секунду, и анимация
// начиналась бы заново каждый раз.
const _GW_SIDE_FILL = { mine: '#40c878', enemy: '#eb463c', neutral: '#c6b594' };
function _gwFieldHTML(st, live) {
  const owners = new Map(((live && st.towers) || []).map(x => [x.i, x.ownerClanName]));
  const corners = [[38, 38], [162, 38], [38, 162], [162, 162]];
  const room = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="5" class="gwf-room"/>`;
  const rooms = [
    room(10, 10, 56, 56), room(134, 10, 56, 56), room(10, 134, 56, 56), room(134, 134, 56, 56),
    room(68, 68, 64, 64),
    room(82, 10, 36, 36), room(82, 154, 36, 36), room(10, 82, 36, 36), room(154, 82, 36, 36),
  ].join('');
  const halls = [
    'M66 30H82', 'M118 30H134', 'M66 170H82', 'M118 170H134',
    'M30 66V82', 'M30 118V134', 'M170 66V82', 'M170 118V134',
    'M100 46V68', 'M100 132V154', 'M46 100H68', 'M132 100H154',
    'M58 58L74 74', 'M142 58L126 74', 'M58 142L74 126', 'M142 142L126 126',
  ].map(d => `<path d="${d}" class="gwf-hall"/>`).join('');
  const gems = corners.map(([cx, cy], i) => {
    const owner = owners.get(i) || null;
    const side = _gwSideOf(owner);
    const c = _GW_SIDE_FILL[side];
    const y0 = cy - 9;
    return `<g class="gwf-tw gwf-${side}">
      <ellipse cx="${cx}" cy="${cy + 13}" rx="16" ry="5" fill="${c}" opacity=".28"/>
      <circle cx="${cx}" cy="${y0}" r="17" fill="${c}" opacity=".16"/>
      <polygon points="${cx},${y0 - 15} ${cx + 9},${y0 - 3} ${cx + 6},${y0 + 11} ${cx},${y0 + 17} ${cx - 6},${y0 + 11} ${cx - 9},${y0 - 3}" fill="${c}" stroke="#fff" stroke-opacity=".55" stroke-width="1"/>
      <polygon points="${cx},${y0 - 15} ${cx - 9},${y0 - 3} ${cx - 2},${y0 + 1}" fill="#fff" opacity=".45"/>
      <text x="${cx}" y="${cy + 25}" class="gwf-num">${i + 1}</text>
    </g>`;
  }).join('');
  const entries = [[100, 28], [100, 172], [28, 100], [172, 100]]
    .map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4" class="gwf-entry"/>`).join('');
  const legend = [0, 1, 2, 3].map(i => {
    const owner = owners.get(i) || null;
    const side = _gwSideOf(owner);
    return `<div class="gwf-leg gwf-leg-${side}"><i style="background:${_GW_SIDE_FILL[side]}"></i>
      <b>${i + 1}</b><span>${owner ? _escHtml(owner) : t('gwTowerNeutral')}</span></div>`;
  }).join('');
  return `<div class="gwf">
    <svg class="gwf-map" viewBox="0 0 200 200" aria-hidden="true">
      <rect x="0" y="0" width="200" height="200" rx="14" class="gwf-bg"/>
      ${halls}${rooms}${entries}
      <text x="100" y="105" class="gwf-castle">🏰</text>
      ${gems}
    </svg>
    <div class="gwf-legend">${legend}</div>
  </div>`;
}

// Полоса «держит все 4»: сколько из пяти минут уже выстояно.
function _gwHoldHTML(st) {
  const now = Date.now() + (typeof _gwClockSkew !== 'undefined' ? _gwClockSkew : 0);
  if (!(st.holdClanName && st.holdUntil > now)) {
    return `<div class="gwh gwh-idle">${t('gwHoldHint')}</div>`;
  }
  const holdMs = st.holdMs || 5 * 60 * 1000;
  const left = st.holdUntil - now;
  const pct = Math.max(0, Math.min(100, (1 - left / holdMs) * 100));
  const side = _gwSideOf(st.holdClanName);
  const sec = Math.ceil(left / 1000);
  const tleft = `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  return `<div class="gwh gwh-${side}">
    <div class="gwh-txt">${_escHtml(tVars(side === 'mine' ? 'gwHoldMineFmt' : 'gwHoldFmt', { clan: st.holdClanName, t: tleft }))}</div>
    <div class="gwh-bar"><i style="width:${pct.toFixed(1)}%"></i></div>
  </div>`;
}

// Кто владеет правой и левой стороной и сколько Liberty это даёт в сутки.
// Своя сторона подсвечена — та же пара «мы / чужие», что и на схеме.
function _gwOwnerHTML(st) {
  const sides = st.sides || {};
  const row = (key) => {
    const sd = sides[key] || {};
    const def = (typeof GUILD_WAR_SIDES !== 'undefined' && GUILD_WAR_SIDES[key]) || { liberty: 0 };
    const has = !!sd.clanName;
    const mine = has && sd.clanName === _gwMyClan();
    const icon = has && typeof clanIconSVG === 'function' ? clanIconSVG(sd.clanIcon || 1, 30) : '🏰';
    return `<div class="gwo${mine ? ' gwo-mine' : ''}">
      <div class="gwo-ico">${icon}</div>
      <div class="gwo-body">
        <div class="gwo-k">${t(key === 'right' ? 'gwSideRight' : 'gwSideLeft')} · ${tVars('gwSidePerDayFmt', { n: def.liberty })}</div>
        <div class="gwo-v">${has ? _escHtml(sd.clanName) : t('guildWarNoOwnerLbl')}</div>
        ${has ? `<div class="gwo-note">${t('gwOwnerIncome')}</div>` : ''}
      </div>
    </div>`;
  };
  return `<div class="gwo-hdr">${t('gwOwnerHdr')}</div>${row('right')}${row('left')}`;
}

function _gwRewardsHTML() {
  const S = (typeof GUILD_WAR_SIDES !== 'undefined') ? GUILD_WAR_SIDES : { right: { liberty: 200 }, left: { liberty: 100 } };
  return `<div class="gwr">
    <div class="gwr-shards"><img src="/images/nexum-coin_v2.png" alt="" title="Liberty"></div>
    <div class="gwr-txt"><b>${tVars('gwRewardShardsFmt', { r: S.right.liberty, l: S.left.liberty, a: S.right.liberty + S.left.liberty })}</b>
      <span>${t('gwRewardShardsNote')}</span></div>
  </div>`;
}

function _guildWarModel() {
  const st = (typeof _gwState !== 'undefined' && _gwState) || {};
  const live = st.phase === 'live';
  const won = st.phase === 'won';
  const now = Date.now() + (typeof _gwClockSkew !== 'undefined' ? _gwClockSkew : 0);
  // Escaped: a clan's name is typed by its founder, and this panel shows it to
  // everyone on the server.
  const owner = st.ownerClanName ? _escHtml(st.ownerClanName) : t('guildWarNoOwnerLbl');

  let pill, stat;
  if (won) {
    pill = _evtPill('live', t('gwPillWon'));
    stat = { label: t('evtStatNow'), value: tVars('gwWonFmt', { clan: owner }), text: true };
  } else if (live) {
    pill = _evtPill('live', t('evtPillLive'));
    const left = st.closesAt ? _fmtEventEta(Math.max(0, st.closesAt - now)) : '—';
    stat = { label: t('gwStatEndsIn'), value: left, note: t('guildWarNoteOpen') };
  } else {
    const eta = st.nextAt ? _evtEtaUntil(st.nextAt) : '—';
    pill = _evtPill('soon', st.nextAt ? tVars('evtPillInFmt', { t: eta }) : t('guildWarPhaseClosed'));
    stat = { label: t('evtStatStartsIn'), value: eta, note: st.nextAt ? _fmtEventWhen(st.nextAt) : '' };
  }

  const field = _gwFieldHTML(st, live || won)
    + (live ? _gwHoldHTML(st) : won ? '' : `<div class="gwh gwh-idle">${t('gwTowersResetNote')}</div>`);
  return {
    pill, stat,
    hint: t('evtGwHint'),
    extraHdr: t('gwFieldHdr'),
    extra: field + _gwOwnerHTML(st),
    facts: [
      [t('evtFactWhen'), t('eventSchedGuildWar')],
      [t('evtFactPlayers'), t('evtPlayersClans')],
      [t('gwFactTowers'), t('gwFactTowersVal')],
      [t('gwFactHold'), t('gwFactHoldVal')],
    ],
    rules: [t('guildWarRule1'), t('guildWarRule2'), t('gwRuleHold'), t('guildWarRule3'), t('gwRuleNoWin')],
    rewardsHdr: t('gwRewardsHdr'),
    rewards: _gwRewardsHTML(),
  };
}

// ── World boss ───────────────────────────────────────────────────────────────
// Alive right now, mid-summon countdown, or waiting for its next scheduled
// appearance. _evtBossState is filled from gameStart and the eventBoss*
// pushes (see network.js).
function _worldBossModel() {
  const st = (typeof _evtBossState !== 'undefined' && _evtBossState) || {};
  const alive = !!(typeof _evtBossAlive !== 'undefined' ? _evtBossAlive : st.alive);
  const summonAt = st.spawnAt || 0;
  const pending = summonAt > Date.now();

  let pill, stat;
  if (alive) {
    pill = _evtPill('live', t('evtPillBossAlive'));
    stat = { label: t('evtStatNow'), value: t('wbPhaseAlive'), text: true, note: t('wbNoteAlive') };
  } else if (pending) {
    const eta = _fmtBossTime(summonAt - Date.now());
    pill = _evtPill('live', tVars('evtPillSummonFmt', { t: eta }));
    stat = { label: t('evtStatSpawnsIn'), value: eta, note: t('wbNoteSummon') };
  } else {
    const eta = st.nextAt ? _evtEtaUntil(st.nextAt) : '—';
    pill = _evtPill('soon', st.nextAt ? tVars('evtPillInFmt', { t: eta }) : t('wbPhaseIdle'));
    stat = { label: t('evtStatStartsIn'), value: eta, note: st.nextAt ? _fmtEventWhen(st.nextAt) : '' };
  }

  return {
    pill, stat,
    hint: t('evtBossHint'),
    facts: [
      [t('evtFactWhen'), t('eventSchedBoss')],
      [t('evtFactPlayers'), t('evtPlayersAll')],
    ],
    rules: [t('wbRule1'), t('wbRule2'), t('wbRule3')],
    rewardsHdr: t('wbRewardsHdr'),
    rewards: `<div class="db-rewards">${_worldBossDropRows()}</div>`,
  };
}

// Static description of EVENT_BOSS's drop table (rollEventBossDrops, shared/
// definitions.js) — every quantity here is fixed on every single kill (the
// whole table lands on the floor at once, first come first served); only
// WHICH specific item fills the three "random" slots varies, so those show
// as a category with a placeholder icon rather than a concrete item.
function _worldBossDropRows() {
  const mat = id => (typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS.find(m => m.id === id) : null);
  const rows = [];
  const row = (img, name, qty) => rows.push(
    `<div class="db-reward-row">${img ? `<img src="${img}" alt="">` : '<span class="db-reward-fallback">🎁</span>'}
     <span>${name}</span><span class="db-reward-qty">×${qty}</span></div>`);

  const key = mat('key_uncommon');
  if (key) row(key.img, key.name, 10);

  (typeof ITEM_DEF !== 'undefined' ? ITEM_DEF.filter(i => i.slot === 'buff_potion') : [])
    .forEach(bp => row(bp.img, bp.name, 5));

  row(null, t('wbDropUncommonArmor'), 1);
  row(null, t('wbDropUncommonWeapon'), 1);
  row(null, t('wbDropCommonItems'), 5);

  const bless = mat('bless_stone');
  if (bless) row(bless.img, bless.name, 2);
  const norm = mat('norm_stone');
  if (norm) row(norm.img, norm.name, 5);

  return rows.join('');
}

// Called from the network handlers on every server push — keeps the Events
// button's highlight in step with whichever registration window is open
// (Кровавая Башня, арена 3×3).
function _updateEventsBtnHighlight() {
  const btn = document.getElementById('events-btn');
  if (!btn) return;
  const raceOpen = typeof _race10State !== 'undefined' && _race10State.phase === 'reg';
  const a3Open = typeof _a3State !== 'undefined' && _a3State.phase === 'reg';
  const open = raceOpen || a3Open;
  btn.classList.toggle('db-open', open);
  const label = document.getElementById('events-btn-text');
  if (label) label.textContent = open ? t('dbBtnOpen') : t('eventsBtn');
}

// One ticker for the whole Events panel — the list's status pills and the open
// event's page both count down; only what's visible is rendered, and
// _evtSetHTML skips the DOM entirely when nothing changed.
if (typeof setInterval === 'function') {
  setInterval(() => { if (_eventsPanelOpen()) _renderEventsBody(); }, 1000);
  // Same idea for the standalone Турнир panel's own "Регистрация" tab: the
  // between-round gap countdown (_tournamentBodyHTML's gapLeft) only reads
  // as a live timer if something repaints it once a second — onTournamentState
  // alone only fires on server pushes (round start/end), not every tick.
  setInterval(() => { if (_tournamentPanelOpen() && _tourTab === 'reg') _renderTournamentPanelBody(); }, 1000);
}

// Pre-fight countdown overlay. Everyone is standing on their start point,
// frozen, until this hits zero — big and centred so it's unmissable, and
// pointer-events:none so it can't swallow a joystick touch the instant the
// freeze lifts. Built lazily like the event-boss banner.
//
// Shared by the PvP events' pre-fight freeze (arena 3×3, tournament,
// Кровавая Башня) and Fear's pre-wave-1 grace window (FEAR_START_DELAY_MS on the server) — a player can never be in
// both at once, so one DOM node/timer pair is safe to reuse rather than
// forking a near-identical copy.
let _dbFreezeTick = null;
function _dbFreezeEl() {
  let el = document.getElementById('db-freeze');
  if (!el) {
    el = document.createElement('div');
    el.id = 'db-freeze';
    el.innerHTML = '<div class="db-freeze-num"></div><div class="db-freeze-lbl"></div>';
    document.body.appendChild(el);
  }
  return el;
}

function showFreezeCountdown(untilTs, label) {
  const el = _dbFreezeEl();
  const num = el.querySelector('.db-freeze-num');
  const lbl = el.querySelector('.db-freeze-lbl');
  lbl.textContent = label;
  clearInterval(_dbFreezeTick);
  const paint = () => {
    const left = Math.max(0, (untilTs || 0) - Date.now());
    if (left <= 0) { hideFreezeCountdown(); return; }
    num.textContent = Math.ceil(left / 1000);
    el.style.display = 'flex';
  };
  paint();
  _dbFreezeTick = setInterval(paint, 200);
}

function hideFreezeCountdown() {
  clearInterval(_dbFreezeTick);
  _dbFreezeTick = null;
  const el = document.getElementById('db-freeze');
  if (el) el.style.display = 'none';
}

function showDeathBattleFreeze(fightAt) { showFreezeCountdown(fightAt, t('dbFreezeLbl')); }
function hideDeathBattleFreeze() { hideFreezeCountdown(); }

function showFearCountdown(readyAt) { showFreezeCountdown(readyAt, t('fearFreezeLbl')); }
function hideFearCountdown() { hideFreezeCountdown(); }
function showCoopCountdown(readyAt) { showFreezeCountdown(readyAt, t('coopFreezeLbl')); }
function hideCoopCountdown() { hideFreezeCountdown(); }

function openMarketPanel() {
  const panel = document.getElementById('market-panel');
  if (!panel) return;
  if (player && (player.lvl || 1) < FEATURE_UNLOCK_LEVEL) {
    if (typeof dmgNum === 'function') dmgNum(player.x, player.y - 38, tVars('marketUnlockToast', { n: FEATURE_UNLOCK_LEVEL }), '#eaa742');
    return;
  }
  panel.style.display = 'flex';
  _ensureMarketStripScroll();
  switchMarketTab(_marketTab);
}

function closeMarketPanel() {
  const panel = document.getElementById('market-panel');
  if (panel) panel.style.display = 'none';
}

function switchMarketTab(tab) {
  // ── фильтр принадлежит вкладке, а не панели ──────────────────────────────
  // Поиск, категория и редкость, выставленные на «Лотах», продолжали резать
  // «Мои лоты» и «Историю»: у игрока семь активных лотов, а вкладка
  // показывала «ничего не найдено». Именно это прочиталось как «пропали 2
  // зелёных плаща и 1 серый» — вещи всё это время лежали на рынке.
  //
  // Сбрасывается при СМЕНЕ вкладки, а не при каждом заходе: повторное нажатие
  // на уже открытую вкладку не должно стирать то, что человек только что
  // набрал.
  if (tab !== _marketTab) {
    _marketCategoryFilter = 'all';
    _marketFilters.q = '';
    _marketFilters.rarity = 'all';
    const _q = document.getElementById('market-search-input');
    if (_q) _q.value = '';
  }
  _marketTab = tab;
  document.querySelectorAll('#market-panel .rating-tab').forEach(b => b.classList.remove('active'));
  const btn = document.getElementById('mtab-' + tab);
  if (btn) btn.classList.add('active');
  _renderMarketBody();
  if (tab === 'lots') netMarketBrowse();
  else if (tab === 'mine') { netMarketMyListings(); if (typeof netMarketShareLeft === 'function') netMarketShareLeft(); }
  else if (tab === 'history') netMarketHistory();
  else if (tab === 'volume') netMarketVolume();
}

function _renderMarketBody() {
  const el = document.getElementById('market-body');
  if (!el) return;
  // The search box lives inside the body, which is rewritten wholesale on
  // every keystroke — restore focus and the caret afterwards, or typing a
  // query loses the field after its first character. Same handling as the
  // codex panel's own search (renderCodexPanel).
  const prevInput = document.getElementById('market-search-input');
  const hadFocus = prevInput && document.activeElement === prevInput;
  const caret = hadFocus ? prevInput.selectionStart : null;
  // Horizontal scroll position of the category strip: it is re-created by
  // every render too, so without this a click on a tab far along the strip
  // snaps the strip back to the start under the player's cursor.
  const prevStrip = el.querySelector('.market-cat-tabs');
  const stripLeft = prevStrip ? prevStrip.scrollLeft : 0;

  if (_marketTab === 'lots') _renderMarketLots(el);
  else if (_marketTab === 'mine') _renderMarketMine(el);
  else if (_marketTab === 'history') _renderMarketHistoryTab(el);
  else _renderMarketVolumeTab(el);

  const strip = el.querySelector('.market-cat-tabs');
  if (strip && stripLeft) strip.scrollLeft = stripLeft;
  if (hadFocus) {
    const input = document.getElementById('market-search-input');
    if (input) { input.focus(); if (caret != null) input.setSelectionRange(caret, caret); }
  }
}

// The category strip is a horizontal scroller with its scrollbar hidden by
// design (a phone flicks it with a finger). On a PC there is no finger, no
// horizontal wheel on an ordinary mouse, and nothing visible to drag — so
// every category past the visible width was simply unreachable, which is the
// reported "с ПК невозможно листать вкладки". A vertical wheel over the strip
// is turned into horizontal scrolling here, and the strip can be dragged with
// the mouse like a finger; the CSS gives fine-pointer devices a slim
// scrollbar back on top of that.
//
// Delegated from the panel, not bound to the strip: every render replaces the
// strip element, and re-binding on each of them would leak a listener per
// keystroke.
let _marketStripWired = false;
function _ensureMarketStripScroll() {
  if (_marketStripWired) return;
  const panel = document.getElementById('market-panel');
  if (!panel) return;
  _marketStripWired = true;
  const stripOf = e => (e.target && e.target.closest) ? e.target.closest('.market-cat-tabs') : null;
  const scrollable = s => s && s.scrollWidth > s.clientWidth + 1;

  panel.addEventListener('wheel', e => {
    const strip = stripOf(e);
    if (!scrollable(strip)) return;      // nothing to scroll: leave the body's own vertical scroll alone
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (!d) return;
    strip.scrollLeft += d;
    e.preventDefault();
  }, { passive: false });

  // Mouse drag. Touch is left alone — it already pans the strip natively
  // (see the touch-action override in css/style.css) and hijacking it here
  // would fight that.
  let drag = null;
  let swallowClick = false;
  panel.addEventListener('pointerdown', e => {
    // Cleared on the way in, not on a timer: a drag that ends outside the
    // strip never produces the click that would consume the flag, and a
    // stale one would then eat the next real tab click.
    swallowClick = false;
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    const strip = stripOf(e);
    if (!scrollable(strip)) return;
    drag = { strip, x: e.clientX, left: strip.scrollLeft, moved: false };
  });
  panel.addEventListener('pointermove', e => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    // A few pixels of slack so an ordinary click on a tab still clicks it.
    if (!drag.moved && Math.abs(dx) < 4) return;
    drag.moved = true;
    drag.strip.scrollLeft = drag.left - dx;
    e.preventDefault();
  });
  const endDrag = () => {
    if (drag && drag.moved) swallowClick = true;
    drag = null;
  };
  panel.addEventListener('pointerup', endDrag);
  panel.addEventListener('pointercancel', endDrag);
  panel.addEventListener('pointerleave', endDrag);
  // Swallow the click that ends a drag — releasing the mouse over a tab you
  // only dragged past must not switch the category. Capture phase, since the
  // tabs carry inline onclick handlers.
  panel.addEventListener('click', e => {
    if (!swallowClick) return;
    swallowClick = false;
    if (!stripOf(e)) return;
    e.stopPropagation();
    e.preventDefault();
  }, true);
}

function _marketRowHtml(l, mode) {
  const it = l.item || {};
  const rc = RARITY_COLOR[it.rarity] || '#aea599';
  const qtySuffix = it.qty > 1 ? ` ×${it.qty}` : '';
  // Seller name escaped: it comes from the seller's Telegram account, which
  // falls back to first_name when no @handle is set — arbitrary text, and
  // this string is written straight into innerHTML below. Same reasoning as
  // _escAttr's comment in js/network.js.
  // Руна в лоте описывается СВОИМ содержимым: имя и редкость у двух эпических
  // рун доспеха одинаковые, а дают они разное, и без этой строки покупатель
  // не видит, за что платит. Для остальных вещей строка прежняя.
  const runeLine = (it.slot === 'rune' && it.rune && it.rune.stats)
    ? it.rune.stats.map(st =>
        `<span style="color:${RUNE_QUALITY_COLOR[st.q] || '#aea599'}">` +
        `${RUNE_STAT_NAME[st.stat] || st.stat} +${runeStatPct(it.rarity, st.q)}%</span>`).join(' · ')
    : '';
  const sub = runeLine
    || (mode === 'buy' ? `@${_escHtml(l.sellerUsername || '?')}` : _marketItemStats(it));
  // Свой лот купить нельзя, и сервер это отказывает (market.js: own_lot). Но
  // до сих пор кнопка выглядела рабочей: игрок жал «Купить», ждал, и получал
  // отказ — на действие, которое ни при каких условиях не могло состояться.
  // Кнопка, которая не может сработать, не должна нажиматься.
  const _mine = mode === 'buy' && typeof netUsername !== 'undefined' && netUsername
    && String(l.sellerUsername || '').toLowerCase() === String(netUsername).toLowerCase();
  // Compare only makes sense against an equipment slot the character can
  // actually wear — books/potions/materials have no EQ_SLOTS counterpart to
  // diff against, so the button is left out for those rows entirely.
  const _canCompare = mode === 'buy' && EQ_SLOTS.some(s => s.slot === it.slot);
  const compareBtn = _canCompare
    ? `<button class="market-compare-btn" onclick="openMarketCompare('${l.id}')">${t('compareBtn')}</button>`
    : '';
  const action = mode === 'buy'
    ? (_mine
      ? `<button class="market-buy-btn disabled" disabled>${t('marketOwnLotBtn')}</button>`
      : `<button class="market-buy-btn" onclick="openMarketBuyConfirm('${l.id}')">${t('buyBtn')}</button>`)
    : `<button class="market-cancel-btn" onclick="marketCancelListing('${l.id}')">${t('cancelListingBtn')}</button>`;
  // «Показать в чате» — только у своих лотов. Сезонный билет и 3 раза в сутки; сервер
  // проверяет оба условия сам (marketShare, server/handlers2/economy.js),
  // здесь — только подпись со счётчиком и подсказка без лишнего запроса.
  const shareBtn = mode === 'mine'
    ? `<button class="market-share-btn${_marketShareLeft === 0 ? ' disabled' : ''}" onclick="marketShareListing('${l.id}')">` +
      `${t('marketShareBtn')}${_marketShareLeft != null ? ` (${_marketShareLeft}/${_marketShareMax})` : ''}</button>`
    : '';
  return `<div class="market-row">
    <div class="market-row-icon" style="position:relative">${_itemIcon(it, 28)}${_starCorner(it)}</div>
    <div class="market-row-info">
      <div class="market-row-name" style="color:${rc}">${it.name || '?'}${it.enhance ? ' +' + it.enhance : ''}${qtySuffix}${_starBadge(it)}</div>
      ${_skinClsTag(it)}
      <div class="market-row-sub">${sub}</div>
      <div class="market-row-actions">${action}${shareBtn}${compareBtn}</div>
    </div>
    <div class="market-row-price">${l.price.toFixed(2)}<br><span style="font-size:9px;color:#a3957c;font-weight:600">GRAM</span></div>
  </div>`;
}

// Market category filter — checked in order, first match wins, so more
// specific categories (books, which are craft-mat items with a book_ id)
// come ahead of their broader slot (material).
const _MARKET_CATEGORIES = [
  { key: 'weapon',    get label() { return t('catWeapon'); },    match: it => it.slot === 'weapon' },
  { key: 'helmet',    get label() { return t('catHelmet'); },    match: it => it.slot === 'helmet' },
  { key: 'body',      get label() { return t('catBody'); },      match: it => it.slot === 'body' },
  { key: 'gloves',    get label() { return t('catGloves'); },    match: it => it.slot === 'gloves' },
  { key: 'boots',     get label() { return t('catBoots'); },     match: it => it.slot === 'boots' },
  { key: 'ring',      get label() { return t('catRing'); },      match: it => it.slot === 'ring' },
  { key: 'belt',      get label() { return t('catBelt'); },      match: it => it.slot === 'belt' },
  { key: 'cloak',     get label() { return t('catCloak'); },     match: it => it.slot === 'cloak' },
  { key: 'artifact',  get label() { return t('catArtifact'); },  match: it => it.slot === 'artifact' },
  { key: 'skins',     get label() { return t('catSkins'); },     match: it => it.slot === 'skin' || it.slot === 'wskin' },
  { key: 'books',     get label() { return t('catBooks'); },     match: it => (it.id || '').startsWith('book_') },
  { key: 'potions',   get label() { return t('catPotions'); },   match: it => it.slot === 'use' || it.slot === 'buff_potion' },
  { key: 'materials', get label() { return t('catMaterials'); }, match: it => it.slot === 'material' || it.slot === 'recipe' },
  { key: 'other',     get label() { return t('catOther'); },     match: () => true },
];
let _marketCategoryFilter = 'all';
// Search box + the two selects above the category strip. They compose with
// the category filter rather than replacing it: the strip's counts are taken
// over what these leave, so a tab always says how many rows it would show.
const _marketFilters = { q: '', rarity: 'all', sort: 'new' };
// Legendary first — someone sorting a market by rarity is scanning for the
// best thing on it, not reading the tiers bottom-up.
const _MARKET_RARITY_RANK = { legendary: 0, epic: 1, rare: 2, uncommon: 3, common: 4 };
const _MARKET_SORTS = [
  { key: 'new',      get label() { return t('marketSortNew'); } },
  { key: 'rarity',   get label() { return t('marketSortRarity'); } },
  { key: 'priceAsc', get label() { return t('marketSortPriceAsc'); } },
  { key: 'priceDsc', get label() { return t('marketSortPriceDsc'); } },
];

function _marketCategoryOf(it) {
  return (_MARKET_CATEGORIES.find(c => c.match(it)) || _MARKET_CATEGORIES[_MARKET_CATEGORIES.length - 1]).key;
}

function setMarketCategory(key) {
  _marketCategoryFilter = key;
  _renderMarketBody();
}

function _marketSetFilter(key, val) {
  _marketFilters[key] = val;
  _renderMarketBody();
}

// Name match only, on the same string the row displays — the catalog name is
// what a player is looking at when they type.
function _marketMatchesSearch(it, q) {
  if (!q) return true;
  return String(it.name || '').toLowerCase().includes(q);
}

function _marketSortLots(lots) {
  const rank = it => (_MARKET_RARITY_RANK[(it || {}).rarity] != null ? _MARKET_RARITY_RANK[it.rarity] : 9);
  // slice(): _marketLots/_marketMine are the arrays the server's own order
  // (newest first) lives in, and 'new' has to be able to go back to it.
  const out = lots.slice();
  if (_marketFilters.sort === 'rarity') {
    out.sort((a, b) => rank(a.item) - rank(b.item) || a.price - b.price);
  } else if (_marketFilters.sort === 'priceAsc') {
    out.sort((a, b) => a.price - b.price);
  } else if (_marketFilters.sort === 'priceDsc') {
    out.sort((a, b) => b.price - a.price);
  }
  return out;
}

function _marketToolbarHtml() {
  const rarityOpts = ['legendary', 'epic', 'rare', 'uncommon', 'common'].map(r =>
    `<option value="${r}"${_marketFilters.rarity === r ? ' selected' : ''}>${_RARITY_NAMES[r] || r}</option>`).join('');
  const sortOpts = _MARKET_SORTS.map(s =>
    `<option value="${s.key}"${_marketFilters.sort === s.key ? ' selected' : ''}>${s.label}</option>`).join('');
  return `<div class="market-toolbar">
    <input id="market-search-input" class="market-search" type="text" autocomplete="off"
      placeholder="${_escAttr(t('marketSearchPlaceholder'))}" value="${_escAttr(_marketFilters.q)}"
      oninput="_marketSetFilter('q', this.value)">
    <select class="market-select" onchange="_marketSetFilter('rarity', this.value)">
      <option value="all"${_marketFilters.rarity === 'all' ? ' selected' : ''}>${t('allRaritiesLbl')}</option>
      ${rarityOpts}
    </select>
    <select class="market-select" onchange="_marketSetFilter('sort', this.value)">${sortOpts}</select>
  </div>`;
}

function _renderMarketFiltered(lots, mode) {
  const q = (_marketFilters.q || '').trim().toLowerCase();
  // Search and rarity first: the category counts below are what's left after
  // them, so "Оружие 3" during a search means three weapons match the search.
  const pool = lots.filter(l => {
    const it = l.item || {};
    if (_marketFilters.rarity !== 'all' && it.rarity !== _marketFilters.rarity) return false;
    return _marketMatchesSearch(it, q);
  });

  const counts = new Map(_MARKET_CATEGORIES.map(c => [c.key, 0]));
  pool.forEach(l => {
    const key = _marketCategoryOf(l.item || {});
    counts.set(key, counts.get(key) + 1);
  });

  const allTab = `<button class="market-cat-tab${_marketCategoryFilter === 'all' ? ' active' : ''}" onclick="setMarketCategory('all')">${t('allCatLbl')} <span class="market-cat-count">${pool.length}</span></button>`;
  const catTabs = _MARKET_CATEGORIES.map(c => {
    const n = counts.get(c.key);
    // The selected category keeps its tab even at zero — otherwise the strip
    // drops the very tab that explains why the list below is empty, and the
    // filter stays silently applied with nothing to switch off.
    if (!n && _marketCategoryFilter !== c.key) return '';
    return `<button class="market-cat-tab${_marketCategoryFilter === c.key ? ' active' : ''}" onclick="setMarketCategory('${c.key}')">${c.label} <span class="market-cat-count">${n}</span></button>`;
  }).join('');
  const tabsHtml = `<div class="market-cat-tabs">${allTab}${catTabs}</div>`;

  const inCat = _marketCategoryFilter === 'all' ? pool : pool.filter(l => _marketCategoryOf(l.item || {}) === _marketCategoryFilter);
  const shown = _marketSortLots(inCat);
  const emptyMsg = (q || _marketFilters.rarity !== 'all') ? t('marketNothingFoundHint') : t('noItemsInCategoryHint');
  const listHtml = shown.length
    ? shown.map(l => _marketRowHtml(l, mode)).join('')
    : `<div class="rating-empty">${emptyMsg}</div>`;
  return _marketToolbarHtml() + tabsHtml + listHtml;
}

function _renderMarketLots(el) {
  if (!_marketLoaded.lots) { el.innerHTML = `<div class="rating-loading">${t('questLoading')}</div>`; return; }
  if (!_marketLots.length) { el.innerHTML = `<div class="rating-empty">${t('nobodySellingHint')}</div>`; return; }
  // Рівно стільки, скільки віддає сервер за один запит, означає «швидше за
  // все, там є ще». Пошук і лічильники категорій рахуються по завантаженому
  // масиву, тож у цьому випадку вони описують не весь ринок — і гравець має
  // це бачити, а не гадати, чому знайомий лот «зник».
  const cut = _marketLots.length >= MARKET_BROWSE_MAX
    ? `<div class="market-truncated">${tVars('marketTruncatedFmt', { n: MARKET_BROWSE_MAX })}</div>`
    : '';
  el.innerHTML = cut + _renderMarketFiltered(_marketLots, 'buy');
}

function _renderMarketMine(el) {
  const addBtn = `<button class="market-add-btn" onclick="openMarketSellPicker()">${t('addListingBtn')}</button>`;
  if (!_marketLoaded.mine) { el.innerHTML = addBtn + `<div class="rating-loading">${t('questLoading')}</div>`; return; }
  if (!_marketMine.length) { el.innerHTML = addBtn + `<div class="rating-empty">${t('noActiveLotsHint')}</div>`; return; }
  el.innerHTML = addBtn + _renderMarketFiltered(_marketMine, 'mine');
}

function _renderMarketHistoryTab(el) {
  if (!_marketLoaded.history) { el.innerHTML = `<div class="rating-loading">${t('questLoading')}</div>`; return; }
  if (!_marketHist.length) { el.innerHTML = `<div class="rating-empty">${t('historyEmptyHint')}</div>`; return; }
  el.innerHTML = _marketHist.map(h => {
    const it = h.item || {};
    const rc = RARITY_COLOR[it.rarity] || '#aea599';
    const isSell = h.role === 'sell';
    const cancelled = h.status === 'cancelled';
    const statusCls = cancelled ? 'market-hist-cancelled' : (isSell ? 'market-hist-sell' : 'market-hist-buy');
    const statusLbl = cancelled ? t('cancelledLbl') : (isSell ? t('soldLbl') : t('boughtLbl'));
    const date = new Date(h.soldAt || h.createdAt).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const amt = cancelled ? '' : (isSell ? (h.price * (1 - MARKET_FEE_PCT)).toFixed(2) : h.price.toFixed(2));
    const amtSign = cancelled ? '' : (isSell ? '+' : '-');
    return `<div class="market-row">
      <div class="market-row-icon" style="position:relative">${_itemIcon(it, 28)}${_starCorner(it)}</div>
      <div class="market-row-info">
        <div class="market-row-name" style="color:${rc}">${it.name || '?'}${it.enhance ? ' +' + it.enhance : ''}${it.qty > 1 ? ' ×' + it.qty : ''}${_starBadge(it)}</div>
        ${_skinClsTag(it)}
        <div class="market-row-sub">${h.counterpart ? '@' + h.counterpart + ' · ' : ''}${date}</div>
        <span class="market-hist-status ${statusCls}">${statusLbl}</span>
      </div>
      <div class="market-row-price">${amt ? amtSign + amt + '<br><span style="font-size:9px;color:#a3957c;font-weight:600">GRAM</span>' : ''}</div>
    </div>`;
  }).join('');
}

// «Объём» — lifetime GRAM moved through the market (bought + sold) and how
// far that purchasing put the account toward its next VIP level. The totals
// come from the server (market.volume, server/db/repos/market.js); the VIP
// bar itself reuses window._vipData exactly like renderVipPanel does — it is
// the account's real progress, market purchases being only one of the ways
// to fill it (GRAM shop packages fill the same bar).
function _renderMarketVolumeTab(el) {
  if (!_marketLoaded.volume || !_marketVolumeData) {
    el.innerHTML = `<div class="rating-loading">${t('questLoading')}</div>`;
    return;
  }
  const v = _marketVolumeData;
  const bought = Number(v.bought) || 0;
  const sold   = Number(v.sold)   || 0;
  const total  = Number(v.total)  || (bought + sold);
  const fmt    = n => n.toFixed(2);

  const vip        = window._vipData || { level: 0, deposited: 0, pending: [] };
  const level      = vip.level     || 0;
  const deposited  = vip.deposited || 0;
  const thresholds = typeof VIP_THRESHOLDS !== 'undefined' ? VIP_THRESHOLDS : [0,1,5,10,25,50,100,150,200,300,500,700,1000,1500,2000,3000];
  const cumulative = typeof VIP_CUMULATIVE !== 'undefined' ? VIP_CUMULATIVE : _vipCumulative(thresholds);

  let vipProgressHtml;
  if (level < thresholds.length - 1) {
    const needed   = thresholds[level + 1] || 1;
    const progress = Math.max(0, deposited - cumulative[level]);
    const pct      = Math.min(100, (progress / needed) * 100).toFixed(1);
    vipProgressHtml = `
      <div class="vip-progress-wrap">
        <div class="vip-progress-label">
          <span>${tVars('vipNextFmt', { lvl: level + 1, total: cumulative[level + 1] })}</span>
          <span>${progress.toFixed(2)} / ${needed} GRAM</span>
        </div>
        <div class="vip-progress-bar"><div class="vip-progress-fill" style="width:${pct}%"></div></div>
      </div>`;
  } else {
    vipProgressHtml = `<div class="vip-max-badge">${t('vipMaxBadge')}</div>`;
  }

  el.innerHTML = `
    <div class="vip-level-badge">VIP ${level}</div>
    <div class="stat-grid">
      <div class="stat-card">
        <div class="stat-ic">🛒</div>
        <div class="stat-vl">${fmt(bought)}</div>
        <div class="stat-nm">${t('marketVolumeBoughtLbl')}</div>
      </div>
      <div class="stat-card">
        <div class="stat-ic">💰</div>
        <div class="stat-vl">${fmt(sold)}</div>
        <div class="stat-nm">${t('marketVolumeSoldLbl')}</div>
      </div>
      <div class="stat-card">
        <div class="stat-ic">📊</div>
        <div class="stat-vl">${fmt(total)}</div>
        <div class="stat-nm">${t('marketVolumeTotalLbl')}</div>
      </div>
    </div>
    <div class="vip-section-title">${t('marketVolumeVipHdr')}</div>
    ${vipProgressHtml}
  `;
}

function _marketToast(text, type) {
  const ok = type !== 'err';
  const toast = document.createElement('div');
  toast.style.cssText = `position:fixed;top:80px;left:50%;transform:translateX(-50%);background:${ok ? '#29361e' : '#381c1f'};border:1px solid ${ok ? '#89ba5f' : '#d55d6b'};color:${ok ? '#89ba5f' : '#f17e8b'};padding:10px 18px;border-radius:10px;font-size:13px;font-weight:600;z-index:9999;pointer-events:none;max-width:80vw;text-align:center`;
  toast.textContent = text;
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 4000);
}

// ─────────────────────────────────────────────────────────
//  EVENT BOSS — countdown banner + arrival/defeat announcement
// ─────────────────────────────────────────────────────────
// One persistent strip under the HUD counting down to the summoned boss
// (shared/definitions.js EVENT_BOSS), replaced by a short flash message when
// it actually arrives or dies. Created lazily so the markup lives in one
// place instead of index.html.
let _evtBossSpawnAt = 0, _evtBossTick = null;

function _evtBossEl() {
  let el = document.getElementById('evt-boss-banner');
  if (!el) {
    el = document.createElement('div');
    el.id = 'evt-boss-banner';
    el.style.cssText = 'position:fixed;top:74px;left:50%;transform:translateX(-50%);' +
      'background:rgba(22,18,10,.94);border:1px solid #d55d6b;color:#f5dbae;' +
      'padding:8px 16px;border-radius:10px;font-size:13px;font-weight:700;z-index:350;' +
      'pointer-events:none;max-width:88vw;text-align:center;display:none;' +
      'box-shadow:0 4px 18px rgba(0,0,0,.5)';
    document.body.appendChild(el);
  }
  return el;
}

// spawnAt = 0 clears the countdown (boss arrived, or nothing pending).
function setEventBossCountdown(spawnAt) {
  _evtBossSpawnAt = spawnAt || 0;
  clearInterval(_evtBossTick);
  _evtBossTick = null;
  const el = _evtBossEl();
  // Прятать только СВОЙ отсчёт: тем же элементом показываются сообщения
  // режимов (showEventBossBanner), и каждый новый мир, сбрасывая отсчёт в 0,
  // стирал их — итог Сотрудничества мелькал на долю секунды.
  if (!_evtBossSpawnAt || _evtBossSpawnAt <= Date.now()) {
    if (el.dataset.kind !== 'msg') el.style.display = 'none';
    return;
  }
  el.dataset.kind = 'countdown';
  const paint = () => {
    const left = Math.max(0, _evtBossSpawnAt - Date.now());
    if (left <= 0) { clearInterval(_evtBossTick); _evtBossTick = null; el.style.display = 'none'; return; }
    const m = Math.floor(left / 60000), s = Math.floor(left % 60000 / 1000);
    el.style.borderColor = '#d55d6b';
    el.style.display = 'block';
    el.textContent = tVars('evtBossIncomingFmt', { time: m + ':' + String(s).padStart(2, '0') });
  };
  paint();
  _evtBossTick = setInterval(paint, 1000);
}

// Dedicated HP readout for the event boss. Its own bar over its head is
// useless at this scale: 100k HP against a level-13 character's ~55 damage
// moves that bar 0.2px per hit, which reads as "damage isn't registering"
// even though every shot lands. This shows the exact numbers and a percentage
// so progress is unmistakable, and because it's shared it also makes a raid's
// combined DPS visible.
function _evtBossHpEl() {
  let el = document.getElementById('evt-boss-hp');
  if (!el) {
    el = document.createElement('div');
    el.id = 'evt-boss-hp';
    el.style.cssText = 'position:fixed;top:110px;left:50%;transform:translateX(-50%);' +
      'width:min(420px,92vw);z-index:340;pointer-events:none;display:none;text-align:center';
    el.innerHTML =
      '<div id="evt-hp-name" style="font-size:12px;font-weight:800;color:#f5dbae;text-shadow:0 1px 3px #000;margin-bottom:3px"></div>' +
      '<div style="height:14px;background:rgba(10,8,4,.85);border:1px solid #7a2b33;border-radius:7px;overflow:hidden">' +
      '<div id="evt-hp-fill" style="height:100%;width:100%;background:linear-gradient(90deg,#8c1f2a,#e0432f);transition:width .18s linear"></div>' +
      '</div>' +
      '<div id="evt-hp-num" style="font-size:11px;color:#d9c9a8;text-shadow:0 1px 3px #000;margin-top:2px;font-variant-numeric:tabular-nums"></div>';
    document.body.appendChild(el);
  }
  return el;
}

// Called from the game loop (throttled) — reads the live enemy snapshot.
// Doubles as the race10 boss's HP readout (own eid, see the comment in
// js/sprites.js) — a player is never near both at once, so sharing the one
// element is harmless and saves building a second copy of this bar.
function updateEventBossHpBar() {
  const el = _evtBossHpEl();
  const b = (typeof serverEnemies !== 'undefined')
    ? serverEnemies.find(e => (e.eid === 'demon_event_boss' || e.eid === 'race10_boss') && (e.hp || 0) > 0) : null;
  if (!b) { el.style.display = 'none'; return; }
  el.style.display = 'block';
  const pct = Math.max(0, Math.min(1, b.hp / (b.maxHp || 1)));
  document.getElementById('evt-hp-name').textContent = b.name || '';
  document.getElementById('evt-hp-fill').style.width = (pct * 100).toFixed(2) + '%';
  document.getElementById('evt-hp-num').textContent =
    Math.ceil(b.hp).toLocaleString('ru-RU') + ' / ' + (b.maxHp || 0).toLocaleString('ru-RU') +
    '  ·  ' + (pct * 100).toFixed(1) + '%';
}

function showEventBossBanner(text, color) {
  if (typeof psOnBanner === 'function') psOnBanner(text);
  clearInterval(_evtBossTick);
  _evtBossTick = null;
  _evtBossSpawnAt = 0;
  const el = _evtBossEl();
  el.dataset.kind = 'msg';
  el.style.borderColor = color || '#d55d6b';
  el.style.display = 'block';
  el.textContent = text;
  clearTimeout(showEventBossBanner._t);
  showEventBossBanner._t = setTimeout(() => { el.style.display = 'none'; el.dataset.kind = ''; }, 8000);
}

// ── Guild War (Война гильдий) HP bar + capture banner ────────────────────────
// Own elements rather than reusing evt-boss-hp/evt-boss-banner above: this is
// ownership state (an owner name/icon line), not a countdown, and the zone
// being sealed doesn't guarantee a player can never also be near the world
// boss's arena at the same time.
// ── Панель Войны гильдий: четыре вышки и отсчёт удержания ────────────────
// Видна, пока игрок на этаже Войны гильдий. Кто владеет какой вышкой —
// из _gwState.towers (guildWarState, js/network.js); здоровье — живое, из
// serverEnemies; отсчёт до победы — holdUntil по часам сервера.
let _gwClockSkew = 0;
function _gwMyClan() { return (typeof clanData !== 'undefined' && clanData && clanData.name) || null; }
function _gwSideOf(name) { return !name ? 'neutral' : (name === _gwMyClan() ? 'mine' : 'enemy'); }
const _GW_SIDE_CSS = { mine: '#40c878', enemy: '#eb463c', neutral: '#c6b594' };

function _gwHpEl() {
  let el = document.getElementById('gw-tower-hp');
  if (!el) {
    el = document.createElement('div');
    el.id = 'gw-tower-hp';
    el.className = 'gwp';
    el.innerHTML = '<div class="gwp-top"><span class="gwp-title"></span><span class="gwp-left"></span></div>' +
      '<div class="gwp-towers"></div><div class="gwp-hold"></div>';
    document.body.appendChild(el);
  }
  return el;
}

function _gwFmt(ms) {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

// Called from the game loop (throttled, see js/game.js's _updateTeleportPads).
function updateGuildWarHpBar() {
  const el = _gwHpEl();
  const onFloor = typeof dungeon !== 'undefined' && dungeon && dungeon.guildWar;
  const towers = (typeof serverEnemies !== 'undefined') ? serverEnemies.filter(e => e.eid === 'guildwar_tower') : [];
  if (!onFloor || !towers.length) { el.style.display = 'none'; return; }
  el.style.display = 'block';
  // Левая колонка, сразу под «Элитный» (и под списком пати, если он есть):
  // раньше панель висела по центру сверху и закрывала поле боя прямо над
  // персонажем. Координаты кнопок — в пикселях холста интерфейса, холст
  // может стоять не в углу окна, поэтому прибавляем его смещение.
  if (typeof getEliteBtnPos === 'function') {
    const eb = getEliteBtnPos();
    let y = eb.y + eb.h + 6;
    if (typeof partyMembers !== 'undefined' && partyMembers.length && typeof getPartyLeaveBtnPos === 'function') {
      const lb = getPartyLeaveBtnPos();
      y = lb.y + lb.h + 6;
    }
    const r = (typeof _uiOverlay !== 'undefined' && _uiOverlay) ? _uiOverlay.getBoundingClientRect() : { left: 0, top: 0 };
    const left = Math.round(r.left + eb.x) + 'px', top = Math.round(r.top + y) + 'px';
    if (el.style.left !== left) el.style.left = left;
    if (el.style.top !== top) el.style.top = top;
  }
  const st = _gwState || {};
  const now = Date.now() + _gwClockSkew;
  el.querySelector('.gwp-title').textContent = t('gwShortLbl');
  el.querySelector('.gwp-left').textContent = st.phase === 'live' && st.closesAt ? '⏳ ' + _gwFmt(st.closesAt - now) : '';
  const owners = new Map((st.towers || []).map(x => [x.i, x.ownerClanName]));
  const rows = [0, 1, 2, 3].map(i => {
    const e = towers.find(x => x.id === 'gw_tower_' + i);
    const owner = owners.get(i) || null;
    const side = _gwSideOf(owner);
    const pct = e ? Math.max(0, Math.min(1, e.hp / (e.maxHp || 1))) : 1;
    return `<div class="gwp-t gwp-${side}">
      <div class="gwp-gem" style="--c:${_GW_SIDE_CSS[side]}">${i + 1}</div>
      <div class="gwp-info">
        <div class="gwp-own">${owner ? _escHtml(owner) : t('gwTowerNeutral')}</div>
        <div class="gwp-bar"><i style="width:${(pct * 100).toFixed(1)}%;background:${_GW_SIDE_CSS[side]}"></i></div>
      </div>
    </div>`;
  }).join('');
  const tw = el.querySelector('.gwp-towers');
  if (tw._html !== rows) { tw.innerHTML = rows; tw._html = rows; }
  const hold = el.querySelector('.gwp-hold');
  if (st.holdClanName && st.holdUntil) {
    const side = _gwSideOf(st.holdClanName);
    hold.className = 'gwp-hold gwp-hold-' + side;
    hold.textContent = tVars(side === 'mine' ? 'gwHoldShortMineFmt' : 'gwHoldShortFmt', { clan: st.holdClanName, t: _gwFmt(st.holdUntil - now) });
  } else {
    hold.className = 'gwp-hold';
    hold.textContent = t('gwHoldShortHint');
  }
}

function _gwBannerEl() {
  let el = document.getElementById('gw-captured-banner');
  if (!el) {
    el = document.createElement('div');
    el.id = 'gw-captured-banner';
    el.className = 'gwp-banner';
    document.body.appendChild(el);
  }
  return el;
}

function _gwShowBanner(text, kind, ms) {
  const el = _gwBannerEl();
  el.className = 'gwp-banner gwp-banner-' + kind;
  el.textContent = text;
  el.style.display = 'block';
  clearTimeout(_gwShowBanner._t);
  _gwShowBanner._t = setTimeout(() => { el.style.display = 'none'; }, ms || 6000);
}

// Вышка перешла к другому клану.
function showGuildWarCapturedBanner(newOwnerClanName, newOwnerClanIcon, prevOwnerClanName, tower, dmgTop) {
  const side = _gwSideOf(newOwnerClanName);
  const n = tower != null ? tower + 1 : '?';
  // Захват по урону: кто сколько процентов здоровья вышки снёс.
  const top = (dmgTop || []).filter(r => r && r.name).map(r => `${r.name} ${r.pct}%`).join(' · ');
  _gwShowBanner(tVars('gwTowerCapturedFmt', { n, clan: newOwnerClanName || '?' }) + (top ? ` (${top})` : ''), side, 5000);
}

// Клан удержал все четыре вышки.
function showGuildWarVictoryBanner(clanName) {
  _gwShowBanner(tVars('gwVictoryFmt', { clan: clanName || '?' }), _gwSideOf(clanName) === 'mine' ? 'mine' : 'win', 10000);
}

// Refresh hook for js/network.js's guildWarState handler — currently just a
// placeholder for a future Events-panel status entry (owner/countdown), same
// role onRace10State/onArena3State play for their own panels; the HP bar
// above already updates on its own throttled cadence and doesn't need this.
function onGuildWarState() {
  if (_gwState && Number.isFinite(_gwState.now)) _gwClockSkew = _gwState.now - Date.now();
}

// ── Buy flow ────────────────────────────────────────────────
function openMarketBuyConfirm(listingId) {
  // Compared as TEXT. The id arrives from an onclick attribute, so it is
  // always a string; the lot's own id used to be a Mongo _id string and is now
  // a PostgreSQL bigint arriving as a number. `'229' === 229` is false, the
  // lookup missed, and this returned — no request, no error, no log line.
  // "Не покупается" with nothing anywhere to say why.
  const l = _marketLots.find(x => String(x.id) === String(listingId));
  if (!l) return;
  if (typeof invHasSpace === 'function' && !invHasSpace()) {
    _marketToast(t('invFullFreeSpaceToast'), 'err');
    return;
  }
  const existing = document.getElementById('market-buy-ov');
  if (existing) existing.remove();
  const it  = l.item || {};
  const rc  = RARITY_COLOR[it.rarity] || '#aea599';
  const bal = window._gramBalance || 0;
  const canAfford = bal >= l.price;
  const ov = document.createElement('div');
  ov.className = 'market-modal-overlay';
  ov.id = 'market-buy-ov';
  ov.onclick = () => ov.remove();
  ov.innerHTML = `
    <div class="market-modal-sheet" onclick="event.stopPropagation()">
      <div style="display:flex;align-items:center;margin-bottom:14px">
        <div style="font-size:16px;font-weight:800;color:#90d653">${t('confirmPurchaseTitle')}</div>
        <button onclick="document.getElementById('market-buy-ov').remove()" style="margin-left:auto;width:28px;height:28px;border:none;border-radius:50%;background:rgba(209,204,197,.08);color:#968a7a;cursor:pointer">✕</button>
      </div>
      <div style="display:flex;align-items:center;gap:12px;padding:10px;background:rgba(209,204,197,.04);border-radius:10px;margin-bottom:14px">
        <div class="market-row-icon" style="width:44px;height:44px;position:relative">${_itemIcon(it, 32)}${_starCorner(it, 9)}</div>
        <div style="flex:1;min-width:0">
          <div style="font-weight:700;color:${rc}">${it.name || '?'}${it.enhance ? ' +' + it.enhance : ''}${it.qty > 1 ? ' ×' + it.qty : ''}${_starBadge(it)}</div>
          ${_skinClsTag(it)}
          <div style="font-size:11px;color:#a3957c;margin-top:2px">${_marketItemStats(it) || '&nbsp;'}</div>
          <div style="font-size:11px;color:#a3957c;margin-top:2px">${tVars('sellerLbl', { u: _escHtml(l.sellerUsername || '?') })}</div>
        </div>
      </div>
      <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:6px"><span style="color:#b2a288">${t('priceLbl')}</span><span style="font-weight:700;color:#90d653">${l.price.toFixed(2)} GRAM</span></div>
      <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:16px"><span style="color:#b2a288">${t('yourBalanceLbl')}</span><span style="font-weight:700;color:${canAfford ? '#f5dbae' : '#ee6676'}">${bal.toFixed(7)} GRAM</span></div>
      ${canAfford
        ? `<button class="gram-btn gram-btn-green" style="width:100%;padding:13px" onclick="_confirmMarketBuy('${listingId}')">${tVars('buyForFmt', { price: l.price.toFixed(2) })}</button>`
        : `<div style="text-align:center;color:#ee6676;font-size:12px;font-weight:600">${t('notEnoughGramLbl')}</div>`}
    </div>`;
  document.body.appendChild(ov);
}

function _confirmMarketBuy(listingId) {
  const ov = document.getElementById('market-buy-ov');
  if (ov) ov.remove();
  netMarketBuy(listingId);
}

// ── Item stat rows — shared by the market compare modal and the peer
// item-detail modal below. Mirrors statStr's field list (js/player.js) but
// keeps each stat on its own row with a translated label, so two items'
// values can be aligned instead of concatenated into one string.
const _ITEM_STAT_FIELDS = [
  { key: 'atk',        label: () => t('clanPerkAtk'),          fmt: v => '+' + v },
  { key: 'def',        label: () => t('statDef'),              fmt: v => '+' + v },
  { key: 'hp',         label: () => 'HP',                      fmt: v => '+' + v },
  { key: 'critChance', label: () => t('statCritChance'),       fmt: v => '+' + (v * 100).toFixed(0) + '%' },
  { key: 'atkSpeed',   label: () => t('statAtkSpeedAbbrev'),   fmt: v => '+' + (v * 100).toFixed(0) + '%' },
  { key: 'hpPct',      label: () => t('statHpPctLbl'),         fmt: v => '+' + (v * 100).toFixed(0) + '%' },
  { key: 'skillPct',   label: () => t('statSkillPowerInline'), fmt: v => '+' + (v * 100).toFixed(0) + '%' },
  { key: 'speedPct',   label: () => t('statSpeedInline'),      fmt: v => '+' + (v * 100).toFixed(0) + '%' },
  { key: 'atkPct',     label: () => t('statAtkPctLbl'),        fmt: v => '+' + (v * 100).toFixed(0) + '%' },
  { key: 'critPower',  label: () => t('statCritPower'),        fmt: v => '+' + (v * 100).toFixed(0) + '%' },
  { key: 'xpPct',      label: () => t('statXpPctLbl'),         fmt: v => '+' + (v * 100).toFixed(0) + '%' },
  { key: 'dropPct',    label: () => t('statDropPctLbl'),       fmt: v => '+' + (v * 100).toFixed(0) + '%' },
  { key: 'pvpAtkPct',  label: () => t('statPvpAtkLbl'),        fmt: v => '+' + (v * 100).toFixed(0) + '%' },
  { key: 'pvpDefPct',  label: () => t('statPvpDefLbl'),        fmt: v => '+' + (v * 100).toFixed(0) + '%' },
];

// One item's card inside the compare modal. Each stat row is colored
// against `other`'s value for the same key — bigger wins, since nothing in
// this game has a stat where lower is better. `it` may be null (empty slot).
function _compareCardHtml(headerLbl, it, other) {
  if (!it) {
    return `<div class="compare-card">
      <div class="compare-card-hdr">${headerLbl}</div>
      <div class="compare-card-empty">${t('compareEmptySlotLbl')}</div>
    </div>`;
  }
  const rc = RARITY_COLOR[it.rarity] || '#aea599';
  const rows = _ITEM_STAT_FIELDS.filter(f => it[f.key] || (other && other[f.key])).map(f => {
    const v  = it[f.key] || 0;
    const ov = (other && other[f.key]) || 0;
    const cls = v === ov ? '' : (v > ov ? 'better' : 'worse');
    return `<div class="compare-stat-row">
      <span class="compare-stat-lbl">${f.label()}</span>
      <span class="compare-stat-val ${cls}">${f.fmt(v)}</span>
    </div>`;
  }).join('');
  return `<div class="compare-card">
    <div class="compare-card-hdr">${headerLbl}</div>
    <div style="display:flex;align-items:center;gap:10px">
      <div class="market-row-icon" style="width:40px;height:40px">${_itemIcon(it, 28)}</div>
      <div class="compare-card-name" style="color:${rc};margin-top:0;min-width:0;flex:1">${it.name || '?'}${it.enhance ? ' +' + it.enhance : ''}${_starBadge(it)}</div>
    </div>
    ${rows || `<div class="compare-card-empty">${t('compareNoStatsLbl')}</div>`}
  </div>`;
}

// ── Compare flow — market listing vs. whatever is currently worn in the
// same slot. Two cards side by side rather than a diff table: each reads
// on its own (icon, name, full stat list), with per-stat coloring doing the
// side-by-side comparison work without hiding either item's own numbers.
function openMarketCompare(listingId) {
  const l = _marketLots.find(x => String(x.id) === String(listingId));
  if (!l || !player) return;
  const existing = document.getElementById('market-compare-ov');
  if (existing) existing.remove();
  const it = l.item || {};
  const equipped = player.equipment[it.slot] || null;
  // ── заточка ─────────────────────────────────────────────────────────────
  // l.item/player.equipment carry the item's RAW base atk/def/hp — the
  // enhance bonus is a separate additive (recompute(), js/player.js: `a +=
  // (it.atk||0) + (eb.atk||0)`), never stored back onto the item itself. The
  // card already showed "+N" next to the name, but the numbers underneath
  // were the unenhanced base — a +12 sword and a +0 one of the same base
  // item compared identical. _itemWithEnhance (js/npc.js, already used for
  // the craft-result preview) folds enhanceBonus into a display copy without
  // touching the real item/equipment objects.
  // Звёзды — туда же: две одинаковые +5 вещи с разными звёздами дают разное.
  const itDisp = _itemWithStars(_itemWithEnhance(it, it.enhance || 0));
  const equippedDisp = equipped ? _itemWithStars(_itemWithEnhance(equipped, equipped.enhance || 0)) : null;
  const ov = document.createElement('div');
  ov.className = 'market-modal-overlay';
  ov.id = 'market-compare-ov';
  ov.onclick = () => ov.remove();
  ov.innerHTML = `
    <div class="market-modal-sheet" onclick="event.stopPropagation()">
      <div style="display:flex;align-items:center;margin-bottom:14px">
        <div style="font-size:16px;font-weight:800;color:#90d653">${t('compareTitle')}</div>
        <button onclick="document.getElementById('market-compare-ov').remove()" style="margin-left:auto;width:28px;height:28px;border:none;border-radius:50%;background:rgba(209,204,197,.08);color:#968a7a;cursor:pointer">✕</button>
      </div>
      <div class="compare-grid">
        ${_compareCardHtml(t('compareEquippedLbl'), equippedDisp, itDisp)}
        ${_compareCardHtml(t('compareMarketLbl'), itDisp, equippedDisp)}
      </div>
    </div>`;
  document.body.appendChild(ov);
}

function marketCancelListing(listingId) {
  netMarketCancel(listingId);
}

// ── «Показать в чате» ───────────────────────────────────────────────────────
// Сколько показов осталось сегодня — приходит с сервера (marketShareLeftData)
// при открытии вкладки «Мои лоты» и после каждого показа. null — ещё не знаем.
let _marketShareLeft = null;
let _marketShareMax = 3;
let _marketShareVip = 5;
let _marketShareBusy = false;
function marketShareListing(listingId) {
  if (_marketShareBusy) return;
  // Предпроверка только для подсказки — настоящая проверка на сервере.
  if (typeof _seasonTicketOn === 'function' && !_seasonTicketOn()) {
    _marketToast(t('marketShareTicketToast'), 'err');
    return;
  }
  if (_marketShareLeft === 0) {
    _marketToast(t('marketShareLimitToast'), 'err');
    return;
  }
  _marketShareBusy = true;
  setTimeout(() => { _marketShareBusy = false; }, 4000);
  netMarketShare(listingId);
}
function onMarketShared(listingId, left) {
  _marketShareBusy = false;
  _marketShareLeft = left;
  _marketToast(tVars('marketShareDoneToast', { left, max: _marketShareMax }), 'ok');
  if (_marketTab === 'mine') _renderMarketBody();
}
function onMarketShareLeft(left, max, vip) {
  _marketShareLeft = left;
  if (max) _marketShareMax = max;
  if (vip) _marketShareVip = vip;
  if (_marketTab === 'mine') _renderMarketBody();
}

// ── Sell flow ───────────────────────────────────────────────
function openMarketSellPicker() {
  if (!player) return;
  // Display-only pre-check — the server enforces the real gate (marketList,
  // server/index.js) and rejects with marketListError regardless of this.
  if ((window._vipData?.level || 0) < 1) {
    _marketToast(t('marketListVipRequiredToast'), 'err');
    return;
  }
  const existing = document.getElementById('market-sell-ov');
  if (existing) existing.remove();
  _marketSellPick = null;
  const ov = document.createElement('div');
  ov.className = 'market-modal-overlay';
  ov.id = 'market-sell-ov';
  ov.onclick = () => ov.remove();
  ov.innerHTML = `
    <div class="market-modal-sheet" onclick="event.stopPropagation()">
      <div style="display:flex;align-items:center;margin-bottom:10px">
        <div style="font-size:16px;font-weight:800;color:#90d653">${t('listItemTitle')}</div>
        <button onclick="document.getElementById('market-sell-ov').remove()" style="margin-left:auto;width:28px;height:28px;border:none;border-radius:50%;background:rgba(209,204,197,.08);color:#968a7a;cursor:pointer">✕</button>
      </div>
      <div style="font-size:11px;color:#a3957c;margin-bottom:8px">${t('selectFromInvHint')}</div>
      <div class="market-pick-grid" id="market-pick-grid"></div>
      <div id="market-sell-confirm" style="display:none;margin-top:6px">
        <div style="display:flex;align-items:center;gap:10px;padding:10px;background:rgba(209,204,197,.04);border-radius:10px;margin-bottom:12px" id="market-sell-selected"></div>
        <div id="market-qty-row" style="display:none;margin-bottom:10px">
          <div style="font-size:11px;color:#a3957c;margin-bottom:5px" id="market-qty-label">${t('quantityLbl')}</div>
          <input type="number" id="market-qty-input" min="1" step="1" value="1"
            style="width:100%;padding:11px;border-radius:9px;border:1px solid rgba(209,204,197,.15);background:rgba(209,204,197,.05);color:#d1ccc5;font-size:15px;font-weight:700;box-sizing:border-box"
            oninput="_updateMarketPriceHint();_updateMarketFeePreview()" onblur="_clampMarketQtyInput()">
        </div>
        <div style="font-size:11px;color:#a3957c;margin-bottom:5px" id="market-price-hint">${tVars('priceForOneFmt', { min: MARKET_MIN_PRICE, max: MARKET_MAX_PRICE })}</div>
        <input type="number" id="market-price-input" min="${MARKET_MIN_PRICE}" max="${MARKET_MAX_PRICE}" step="0.1" value="1"
          style="width:100%;padding:11px;border-radius:9px;border:1px solid rgba(209,204,197,.15);background:rgba(209,204,197,.05);color:#d1ccc5;font-size:15px;font-weight:700;margin-bottom:6px;box-sizing:border-box" oninput="_updateMarketFeePreview()">
        <div id="market-fee-preview" style="font-size:11px;color:#a3957c;margin-bottom:14px"></div>
        <button class="market-add-btn" id="market-confirm-btn" onclick="_confirmMarketList()">${t('listForSaleBtn')}</button>
      </div>
    </div>`;
  document.body.appendChild(ov);
  _renderMarketPickGrid();
}

function closeMarketSellPicker() {
  const ov = document.getElementById('market-sell-ov');
  if (ov) ov.remove();
  _marketSellPick = null;
}

function _renderMarketPickGrid() {
  const grid = document.getElementById('market-pick-grid');
  if (!grid || !player) return;
  if (!player.inventory.length) { grid.innerHTML = `<div class="rating-empty" style="grid-column:1/-1">${t('storageInvEmpty')}</div>`; return; }
  grid.innerHTML = player.inventory.map((it, idx) => {
    const rc  = RARITY_COLOR[it.rarity] || '#aea599';
    const sel = _marketSellPick === idx ? ' selected' : '';
    const cnt = it.qty > 1 ? `<span style="position:absolute;bottom:1px;right:2px;font-size:7px;color:#cfc0ad;font-weight:bold">×${it.qty}</span>` : '';
    // Заточка — тем же значком, что и в инвентаре/хранилище (правый верхний
    // угол, оранжевым). Без неё в сетке две одинаковые вещи разной заточки
    // неотличимы до клика, и выставить на продажу можно было не ту копию —
    // владелец сообщил, что при выборе предмета для лота заточку не видно.
    const enh = it.enhance ? `<span style="position:absolute;top:1px;right:2px;font-size:7px;color:#e69419;font-weight:bold">+${it.enhance}</span>` : '';
    return `<div class="market-pick-cell${sel}" style="border-color:${rc}55" onclick="_pickMarketSellItem(${idx})" title="${it.name}${it.enhance ? ' +' + it.enhance : ''}${it.stars ? ' ' + '★'.repeat(it.stars) : ''}">
      ${_itemIcon(it, 26)}${cnt}${enh}${it.qty > 1 ? '' : _starCorner(it, 7)}
    </div>`;
  }).join('');
}

// Скільки одиниць охоплює лот, який зараз збирається — значення поля
// кількості, коли воно показане, і 1 в усіх інших випадках. Витягнуто в
// окрему функцію, бо це число потрібне вже трьом місцям (підлога ціни, текст
// підказки і сам запит), а рахувалося воно з DOM у кожному окремо.
function _currentMarketQty() {
  const qtyInput = document.getElementById('market-qty-input');
  const qtyRow   = document.getElementById('market-qty-row');
  if (!qtyRow || qtyRow.style.display === 'none' || !qtyInput) return 1;
  const n = Math.floor(Number(qtyInput.value));
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

// Current pick's item + however many units this listing covers right now
// (the qty input when it's showing, otherwise 1) — the one place both the
// hint and the validation read the live minimum from.
function _currentMarketMinPrice() {
  const idx = _marketSellPick;
  const it  = idx !== null && player ? player.inventory[idx] : null;
  if (!it) return MARKET_MIN_PRICE;
  return _marketMinPriceFor(it, _currentMarketQty());
}

// Refreshes the price input's floor (both the hint text and its `min`
// attribute) for whatever's picked right now — called on pick and on every
// qty change, since keys/recipes/stones price per unit.
//
// Текст підказки називає кількість. Ціна тут завжди була за ВЕСЬ лот, і поки
// лот дорівнював усьому стаку, «за всё количество» це й означало. Тепер
// кількість обирає гравець, і без числа в підказці «1.8» за 296 ключів та
// «1.8» за один ключ виглядають однаково.
function _updateMarketPriceHint() {
  const hint  = document.getElementById('market-price-hint');
  const input = document.getElementById('market-price-input');
  if (!hint || !input) return;
  const min = _currentMarketMinPrice();
  const n   = _currentMarketQty();
  hint.textContent = n > 1
    ? tVars('priceForLotFmt', { n, min, max: MARKET_MAX_PRICE })
    : tVars('priceForOneFmt', { min, max: MARKET_MAX_PRICE });
  input.min = min;
}

function _pickMarketSellItem(idx) {
  _marketSellPick = idx;
  _renderMarketPickGrid();
  const it = player.inventory[idx];
  const box = document.getElementById('market-sell-selected');
  const confirmWrap = document.getElementById('market-sell-confirm');
  const qtyRow = document.getElementById('market-qty-row');
  if (!it || !box || !confirmWrap) return;
  const rc = RARITY_COLOR[it.rarity] || '#aea599';
  const have = it.qty || 1;
  const minQty = _marketMinQtyFor(it);
  const stackable = _isStackable(it) && have > 1;
  box.innerHTML = `<div class="market-row-icon" style="width:40px;height:40px">${_itemIcon(it, 28)}</div>
    <div><div style="font-weight:700;color:${rc}">${it.name}${it.enhance ? ' +' + it.enhance : ''}${_starBadge(it)}</div>
    <div style="font-size:11px;color:#a3957c;margin-top:2px">${_marketItemStats(it) || (have > 1 ? tVars('youHaveFmt', { n: have }) : '')}</div></div>`;
  confirmWrap.style.display = 'block';
  if (qtyRow) {
    qtyRow.style.display = stackable ? 'block' : 'none';
    if (stackable) {
      const qtyInput = document.getElementById('market-qty-input');
      // ── типове значення — ОДНА штука ────────────────────────────────────
      // Стояв увесь стак, і це було не «зручно за замовчуванням», а пастка:
      // єдиний спосіб продати 10 ключів із 300 — помітити крихітне поле й
      // переписати в ньому число, а промах коштував усього стака. Просили
      // рівно це: «треба щоб можна було вибрати скільки штук предмета ти
      // продаєш, по дефолту 1».
      //
      // Максимум лишається підказкою в підписі: поле на 1 без «макс. 296»
      // не каже, до скільки його взагалі можна підняти.
      if (qtyInput) { qtyInput.max = have; qtyInput.min = Math.min(minQty, have); qtyInput.value = Math.min(minQty, have); }
      const qtyLabel = document.getElementById('market-qty-label');
      if (qtyLabel) qtyLabel.textContent = tVars('quantityMaxFmt', { n: have })
        + (minQty > 1 ? ' · ' + tVars('marketMinQtyFmt', { n: minQty }) : '');
    }
  }
  // Меньше 10 штук дешёвого предмета — выставить нельзя, кнопка гаснет.
  const confirmBtn = document.getElementById('market-confirm-btn');
  if (confirmBtn) {
    const short = have < minQty;
    confirmBtn.classList.toggle('disabled', short);
    confirmBtn.textContent = short ? tVars('marketMinQtyFmt', { n: minQty }) : t('listForSaleBtn');
  }
  _updateMarketPriceHint();
  _updateMarketFeePreview();
}

// onblur only, not oninput — «нельзя стереть число чтоб вписать нужное».
// Rewriting input.value on every keystroke meant clearing the field to type
// a new amount produced an empty string first, Number('') is 0, and the
// clamp below snapped that straight back to 1 before the next digit ever
// landed — so selecting all and typing "50" always came out "150". Live
// updates while typing still happen (see the input's own oninput, now just
// _updateMarketPriceHint/_updateMarketFeePreview, both of which already
// tolerate an empty/invalid field via _currentMarketQty()'s own fallback to
// 1 without touching the DOM); only leaving the field clamps it for real.
function _clampMarketQtyInput() {
  const idx = _marketSellPick;
  const it  = idx !== null && player ? player.inventory[idx] : null;
  const input = document.getElementById('market-qty-input');
  if (!it || !input) return;
  const have = it.qty || 1;
  const minQty = Math.min(_marketMinQtyFor(it), have);
  let v = Math.floor(Number(input.value));
  if (!Number.isFinite(v) || v < minQty) v = minQty;
  if (v > have) v = have;
  input.value = v;
  _updateMarketPriceHint();
  _updateMarketFeePreview();
}

function _updateMarketFeePreview() {
  const el    = document.getElementById('market-fee-preview');
  const input = document.getElementById('market-price-input');
  if (!el || !input) return;
  const min = _currentMarketMinPrice();
  const p = Number(input.value);
  if (!Number.isFinite(p) || p < min || p > MARKET_MAX_PRICE) {
    el.textContent = tVars('priceRangeFmt', { min, max: MARKET_MAX_PRICE });
    el.style.color = '#ee6676';
    return;
  }
  const payout = p * (1 - MARKET_FEE_PCT);
  el.textContent = tVars('feePreviewFmt', { n: payout.toFixed(2), pct: Math.round(MARKET_FEE_PCT * 100) });
  el.style.color = '#a3957c';
}

function _setSellPickerBusy(busy) {
  const btn = document.getElementById('market-confirm-btn');
  if (btn) { btn.disabled = busy; btn.style.opacity = busy ? '0.5' : '1'; btn.textContent = busy ? t('listingBusyLbl') : t('listForSaleBtn'); }
}

function _confirmMarketList() {
  if (_marketSellPick === null || !player || _pendingSellItem) return;
  const priceInput = document.getElementById('market-price-input');
  const p = Number(priceInput?.value);
  const minPrice = _currentMarketMinPrice();
  if (!Number.isFinite(p) || p < minPrice || p > MARKET_MAX_PRICE) {
    _marketToast(tVars('priceRangeFmt', { min: minPrice, max: MARKET_MAX_PRICE }), 'err');
    return;
  }
  const idx = _marketSellPick;
  const it  = player.inventory[idx];
  if (!it) return;
  const _minQty = _marketMinQtyFor(it);
  if (_currentMarketQty() < _minQty) {
    _marketToast(tVars('marketMinQtyFmt', { n: _minQty }), 'err');
    return;
  }
  // Bail out before touching the inventory if there's no connection: the
  // splice below is optimistic and is only ever rolled back by a
  // marketListError from the server, so emitting into a dead socket left the
  // item removed from the inventory with no listing and no error to undo it.
  if (!netIsLive()) {
    _marketToast(t('noServerConn'), 'err');
    return;
  }
  // No optimistic removal. The item leaves on the inventorySync the server
  // sends once the listing is actually created — the inventory is a projection
  // of the server's copy now, and editing it here re-creates the second copy
  // the whole change was about.
  //
  // It also removed the failure mode this used to have: the rollback lived in
  // the marketListError handler, so anything that stopped that reply from
  // arriving — a thrown handler, a dropped connection — took the item off the
  // player's screen permanently, with no way to get it back but a reload.
  //
  // The save flush is gone with it: it existed to push a client-side inventory
  // to the server before the ownership check, and the server has not read the
  // client's inventory for some time.
  // Кількість береться тією ж функцією, що й підлога ціни, — інакше вони
  // розходяться, і гравець платить за перевірку однією кількістю, а надсилає
  // іншу. Обрізання по `have` лишається: сервер усе одно перерахує, скільки
  // штук у гравця насправді (market.list), але надсилати завідомо неможливе
  // число означає віддати гравцеві помилку замість лота.
  const have = it.qty || 1;
  let itemSnapshot = it;
  if (_isStackable(it) && have > 1) {
    itemSnapshot = { ...it, qty: Math.min(_currentMarketQty(), have) };
  }
  _pendingSellItem = { item: itemSnapshot };
  _setSellPickerBusy(true);
  netMarketList(itemSnapshot, Math.round(p * 100) / 100);
}

// ── Server event handlers (called from network.js) ───────────────────────────
// ── a lot names an item; the catalog says what it looks like ────────────────
// The server sends id, enhance, qty, name, rarity and slot — the identity and
// nothing else. The renderer wants the picture (`img`/`icon`) and the stat
// line, which are catalog facts this client already holds, and without them
// every lot on the market drew the same grey weapon glyph with a blank
// subtitle whatever it actually was.
//
// Enriched exactly as the inventory is (_rebuildFromCatalog, js/player.js), so
// a sword looks the same in a lot as it does in the bag. Sending the fields
// from the server instead would put a second copy of the catalog on the wire
// for every browse.
function _marketEnrich(listings) {
  if (!Array.isArray(listings)) return [];
  if (typeof _rebuildFromCatalog !== 'function') return listings;
  return listings.map(l => (l && l.item ? { ...l, item: _rebuildFromCatalog(l.item) || l.item } : l));
}

function onMarketBrowseData(listings) {
  _marketLots = _marketEnrich(listings);
  _marketLoaded.lots = true;
  if (_marketTab === 'lots') _renderMarketBody();
}
function onMarketMyListingsData(listings) {
  _marketMine = _marketEnrich(listings);
  _marketLoaded.mine = true;
  if (_marketTab === 'mine') _renderMarketBody();
}
function onMarketHistoryData(entries) {
  _marketHist = _marketEnrich(entries);
  _marketLoaded.history = true;
  if (_marketTab === 'history') _renderMarketBody();
}
function onMarketVolumeData(data) {
  _marketVolumeData = data || {};
  _marketLoaded.volume = true;
  if (_marketTab === 'volume') _renderMarketBody();
}
function onMarketListed(listing) {
  _pendingSellItem = null;
  closeMarketSellPicker();
  // ── ЧЕРЕЗ _marketEnrich, як і всі інші три списки ────────────────────────
  // Сервер надсилає лише тотожність предмета (id/enhance/qty/name/rarity/slot)
  // — картинки в ній немає й ніколи не було, її дістає з каталогу вже клієнт.
  // Три списки, що приходять із сервера, проходять через _marketEnrich; цей
  // один рядок — ні, і тому щойно виставлений лот малювався запасним значком
  // _itemIcon: `iconHTML('weapon')`, тобто діагональна стрілка вправо-вгору.
  // Рівно те, що й побачив гравець: «вони без нормальної аватарки, а стрілка
  // якась замість неї». Варто було перемкнутися на іншу вкладку й назад —
  // список перечитувався через mine() і картинка з'являлася, що й ховало
  // причину: сервер надсилає те саме в обох випадках, різниця тільки тут.
  _marketMine.unshift(_marketEnrich([listing])[0]);
  if (_marketTab === 'mine') _renderMarketBody();
  netSaveProgressNow();
  _marketToast(tVars('listedForFmt', { name: listing.item?.name || '', price: listing.price }), 'ok');
}
function onMarketCancelled(listingId, item, delivered) {
  _marketMine = _marketMine.filter(l => l.id !== listingId);
  // The server owns the return: it puts the item back and its inventorySync
  // has already arrived, so it is in player.inventory right now. delivered:
  // false means it had no room — the listing stays put rather than the item
  // being conjured here, which the save path would reject anyway.
  updateInvUI();
  if (_marketTab === 'mine') _renderMarketBody();
  if (item && !delivered) {
    _marketToast(t('invFullItemLostToast'), 'err');
    return;
  }
  netSaveProgressNow();
  _marketToast(t('listingCancelledToast'), 'ok');
}
function onMarketBought(listingId, item, delivered) {
  _marketLots = _marketLots.filter(l => l.id !== listingId);
  // Already in player.inventory via the inventorySync that came with this
  // purchase — the server owns the grant. delivered:false means it could not
  // hand it over; forging it here is exactly what the save path now rejects.
  if (item && !delivered) {
    _marketToast(t('invFullItemLostToast'), 'err');
  }
  updateInvUI();
  if (_marketTab === 'lots') _renderMarketBody();
  netSaveProgressNow();
  _marketToast(tVars('boughtItemToast', { name: `${item?.name || ''}${item?.qty > 1 ? ' ×' + item.qty : ''}` }), 'ok');
}
function onMarketSold(data) {
  // The item comes across as a catalog reference (id/qty/enhance), the same
  // shape the buy toast resolves — so the name is looked up the same way
  // rather than expected pre-rendered.
  const it = data.item ? itemCatalogBase(data.item.id) : null;
  const nm = (it && it.name) || (data.item && data.item.id) || '';
  const qty = data.item && data.item.qty > 1 ? ' \u00d7' + data.item.qty : '';
  _marketToast(tVars('soldItemToast', {
    name: nm + qty,
    price: Number(data.price || 0).toFixed(2),
    payout: (data.payout || 0).toFixed(2),
  }), 'ok');
  const panel = document.getElementById('market-panel');
  if (_marketTab === 'mine' && panel && panel.style.display !== 'none') netMarketMyListings();
}
function onMarketError(msg) {
  _marketShareBusy = false;
  _marketToast(msg || t('genericErrorLbl'), 'err');
}
// Nothing is restored locally any more, in either case. The item never left
// the local inventory to begin with — it leaves on the server's inventorySync
// — so both of these only have to stop the spinner and say what happened.
function onMarketListError(msg) {
  if (_clearPendingSell()) _marketToast(msg || t('genericErrorLbl'), 'err');
}
// Called when the socket drops while a marketList request is in flight
// (js/network.js's 'disconnect' handler). It says nothing about whether the
// request landed: the server creates the listing and persists the removal
// before it answers, so a drop in the round trip can just as easily mean
// "already sold" as "never arrived".
//
// It used to guess "never arrived" and put the item back, and when the guess
// was wrong the item existed twice over. There is no guess left to make: the
// server pushes an authoritative inventorySync on rejoin (see the end of
// selectChar, server/index.js) and that is the answer.
function onMarketConnectionLost() {
  if (_clearPendingSell()) _marketToast(t('noServerConn'), 'err');
}
// Shared by both handlers above. Returns true if there was a pending sell at
// all — which is what decides whether a toast is warranted.
function _clearPendingSell() {
  if (!_pendingSellItem) return false;
  _pendingSellItem = null;
  _setSellPickerBusy(false);
  return true;
}

// ─────────────────────────────────────────────────────────
//  GRAM SHOP PANEL
// ─────────────────────────────────────────────────────────
// Plain nominal price — the end-of-season -30% sale that used to run here
// (for as long as seasonActive() held) was removed at the owner's request.
// server/shop.js's own pkgPrice(pkg) is what actually gets charged; this
// copy only decides what to show/gate "afford" on, and the two must keep
// matching.
function pkgPrice(pkg) {
  return pkg.gram;
}
// Price line for the shop cards and confirm modals below.
function packPriceHtml(gram, color) {
  return `<span style="color:${color || '#8bd66a'}">${gram} GRAM</span>`;
}
// Паки pkg1-pkg600 и наборы Усиления (rmat1-3) снова в продаже по просьбе
// владельца — те же id и состав, что до их снятия, так что старые чеки снова
// подписываются именем пака. Зеркало server/shop.js _GRAM_SHOP_PKGS: там
// проверка и выдача, здесь только карточка. Порядок на вкладке — по цене
// (_renderGramShopPanel), сезонный билет — первым.
const _GRAM_SHOP_PKGS_UI = [
  // ── Редкое ── зеркало «Редких товаров» server/shop.js: stock — штук на весь
  // сервер за сезон, weekly — покупок на игрока в неделю. Остатки приходят с
  // сервера (gramShopLimits → window._shopLimits).
  { id:'shop_cloak_e',     gram:120, shopTab:'rare', stock:5, rareKind:'cloak',  color:'#c084fc', get label() { return t('shopRareCloakLbl'); } },
  { id:'shop_artifact_e',  gram:120, shopTab:'rare', stock:5, rareKind:'artifact', color:'#c084fc', get label() { return t('shopRareArtifactLbl'); } },
  { id:'shop_rune_w_e',    gram:60,  shopTab:'rare', stock:5, rareKind:'runeW',  color:'#ff8a5c', get label() { return t('shopRareRuneWLbl'); } },
  { id:'shop_rune_a_e',    gram:30,  shopTab:'rare', stock:5, rareKind:'runeA',  color:'#6fc7ff', get label() { return t('shopRareRuneALbl'); } },
  { id:'shop_star_shards', gram:50,  shopTab:'rare', weekly:1, rareKind:'shards', color:'#7ee0c0', stones:{ star_shard:5000 }, get label() { return t('shopRareShardsLbl'); } },
  // Сезонный билет 6-го сезона — не предметы, а флаг (x4 опыт, +60% дроп, x3 Liberty,
  // сезонные комнаты). Бонусы — строками на карточке
  // (_shopExtraRewardRows), цена — та же константа, что берёт сервер.
  { id:'season_ticket', gram: SEASON_TICKET_GRAM_PRICE, get label() { return t('seasonTicketShopLbl'); }, color:'#ffcf56', seasonTicket:true },
  // 4 активные книги (по классу) + зелёное (uncommon) оружие — mirror of
  // server/shop.js's books_weapon_pkg. skillBooks/weapon are already fully
  // rendered generically by _gramShopPkgHtml/_shopExtraRewardRows below.
  { id:'books_weapon_pkg', gram:5, get label() { return t('gramPkgLabel_books_weapon'); }, color:'#8bd66a', skillBooks:{ each:1 }, weapon:'uncommon' },
  // Все зелья бафов по 1 штуке + 50 000 золота — mirror of server/shop.js's
  // potions_gold_pkg.
  { id:'potions_gold_pkg', gram:1, get label() { return t('gramPkgLabel_potions_gold'); }, color:'#f1c40f', potions:1, gold:50000 },
  { id:'pkg1',   gram:1, untilSeasonEnd:true,   get label() { return t('gramPkgLabel_pkg1'); },   gold:10000,  potions:2,  armor:null,       weapon:null,       bonusSP:0,  color:'#a3957c', skillBooks:null },
  { id:'pkg5',   gram:5, untilSeasonEnd:true,   get label() { return t('gramPkgLabel_pkg5'); },   gold:5000,   potions:10, armor:'Uncommon', weapon:'Uncommon', bonusSP:0,  color:'#89ba5f', skillBooks:{ random:1 } },
  { id:'pkg10',  gram:20, untilSeasonEnd:true,  get label() { return t('gramPkgLabel_pkg10'); },  gold:7000,   potions:20, armor:'Uncommon', weapon:'Uncommon', bonusSP:1,  color:'#eab65d', skillBooks:{ random:5 }, enhance:5, nexum:500 },
  { id:'pkg50',  gram:100, untilSeasonEnd:true, get label() { return t('gramPkgLabel_pkg50'); },  gold:50000,  potions:50, armor:'Rare',     weapon:'Rare',     bonusSP:5,  color:'#e5a546', skillBooks:{ each:4 },  boxes:{ box_rare:5 },  enhance:3, nexum:4000 },
  { id:'pkg100', gram:180, untilSeasonEnd:true, get label() { return t('gramPkgLabel_pkg100'); }, gold:100000, potions:100,armor:'Rare',     weapon:'Rare',     bonusSP:10, color:'#eb4e61', skillBooks:{ each:12 }, boxes:{ box_rare:15 }, enhance:8, nexum:10000 },
  { id:'pkg600', gram:600, untilSeasonEnd:true, get label() { return t('gramPkgLabel_pkg600'); }, potions:200, armor:'Epic', weapon:'Epic', bonusSP:20, color:'#c084fc',
    skillBooks:{ each:30 }, boxes:{ box_rare:30, box_uncommon:30 },
    stones:{ bless_stone:30, norm_stone:100, rece:100, recl:50 },
    enhance:8, nexum:20000 },
  // Усиление tab — pure material packs.
  { id:'rmat1', gram:25, untilSeasonEnd:true, get label() { return t('empowerMatPkgLabel_rmat1'); }, color:'#e5aa52', shopTab:'empower',
    boxes:{ box_uncommon:10, box_rare:5  }, stones:{ rece:100, recl:30,  norm_stone:20  } },
  { id:'rmat2', gram:40, untilSeasonEnd:true, get label() { return t('empowerMatPkgLabel_rmat2'); }, color:'#e5aa52', shopTab:'empower',
    boxes:{ box_uncommon:20, box_rare:10 }, stones:{ rece:200, recl:60,  norm_stone:40  } },
  { id:'rmat3', gram:80, untilSeasonEnd:true, get label() { return t('empowerMatPkgLabel_rmat3'); }, color:'#e5aa52', shopTab:'empower',
    boxes:{ box_uncommon:50, box_rare:25 }, stones:{ rece:500, recl:150, norm_stone:100 } },
  // Мешок Либерти — mirror of server/shop.js's liberty_bag_pkg; that copy is
  // what actually validates and grants, this one only draws the card. Now
  // credits Liberty (nexum) directly instead of granting the liberty_bag
  // box — same generic `nexum` rendering as any other package (see
  // _shopExtraRewardRows below).
  { id:'liberty_bag_pkg', gram:10, get label() { return t('gramPkgLabel_liberty_bag'); }, color:'#7ee0c0', nexum:700 },
];

const _STONE_IMG = { norm_stone: '/images/norm.png', bless_stone: '/images/bless.png' };
// pkg.stones isn't stone-specific — server/index.js's grant code resolves
// any CRAFT_MATS id through it, which is how rece/recl (rmat1-3) land there
// too. _STONE_IMG only covers the two actual stones, so fall back to
// CRAFT_MATS' own img/name for everything else.
function _stoneOrMatImg(id) {
  return _STONE_IMG[id] || (CRAFT_MATS.find(m => m.id === id) || {}).img || '';
}
function _stoneOrMatLabel(id) {
  if (id === 'bless_stone') return t('blessStoneLbl');
  if (id === 'norm_stone') return t('normStoneLbl');
  return (CRAFT_MATS.find(m => m.id === id) || {}).name || id;
}

// ── Паки до конца сезона: отсчёт и окно при входе ─────────────────────────
// Вернувшиеся паки (untilSeasonEnd) продаются до SHOP_PACKS_END_AT — конца
// сезона (shopPackOn, shared/definitions.js; сервер отказывает по той же
// функции). Отсчёт — в строке магазина и в окне при каждом входе в игру.
function _shopPacksOn() { return shopPackOn({ untilSeasonEnd: true }); }
function _shopPacksLeftSec() { return Math.max(0, Math.floor((SHOP_PACKS_END_AT - Date.now()) / 1000)); }
// «2д 07:14:09» — с секундами: тикает на глазах, пока открыт магазин или окно.
function _shopPacksLeftText() {
  const s = _shopPacksLeftSec();
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60), sec = s % 60;
  const p2 = n => String(n).padStart(2, '0');
  return (d > 0 ? `${d}д ` : '') + `${p2(h)}:${p2(m)}:${p2(sec)}`;
}
function _shopPacksBannerHtml() {
  if (!_shopPacksOn() || !SHOP_PACKS_END_AT) return '';
  return `<div class="shop-packs-banner">
    ${iconHTML('clock', 14, '#ffcf56')}
    <span>${t('shopPacksLeftLbl')}</span>
    <b class="shop-packs-timer">${_shopPacksLeftText()}</b>
  </div>`;
}
// Один таймер на все видимые отсчёты (.shop-packs-timer). Гаснет сам, когда
// на экране не осталось ни одного; по концу сезона закрывает окно и
// перерисовывает магазин — паков в нём больше нет.
let _shopPacksTick = null;
function _startShopPacksTimer() {
  if (_shopPacksTick || !SHOP_PACKS_END_AT) return;
  _shopPacksTick = setInterval(() => {
    const els = document.querySelectorAll('.shop-packs-timer');
    if (!els.length) { clearInterval(_shopPacksTick); _shopPacksTick = null; return; }
    const txt = _shopPacksLeftText();
    els.forEach(el => { el.textContent = txt; });
    _fillShopPacksSegs();
    if (!_shopPacksOn()) {
      clearInterval(_shopPacksTick); _shopPacksTick = null;
      document.getElementById('shop-packs-ov')?.remove();
      const panel = document.getElementById('gram-shop-panel');
      if (panel && panel.style.display !== 'none') _renderGramShopPanel();
    }
  }, 1000);
}
function _fillShopPacksSegs() {
  const segs = document.querySelectorAll('#shop-packs-ov .shop-sale-seg b');
  if (!segs.length) return;
  const s = _shopPacksLeftSec();
  const vals = [Math.floor(s / 86400), Math.floor((s % 86400) / 3600), Math.floor((s % 3600) / 60), s % 60];
  segs.forEach((el, i) => { el.textContent = String(vals[i]).padStart(2, '0'); });
}
function _closeShopPacksModal() {
  const ov = document.getElementById('shop-packs-ov');
  if (!ov) return;
  ov.classList.add('closing');
  setTimeout(() => ov.remove(), 180);
}
// На КАЖДОМ входе в игру, пока паки в продаже (_finishOnlineStart,
// js/network.js). Если поверх уже открыто окно «Обновление», ждёт, пока его
// закроют, — два окна разом друг друга перекрывают.
function showShopPacksModal() {
  if (!_shopPacksOn() || !SHOP_PACKS_END_AT) return;
  if (document.getElementById('whatsnew-ov')) { setTimeout(showShopPacksModal, 1000); return; }
  document.getElementById('shop-packs-ov')?.remove();
  // Витрина — картинки из самих паков: легендарные крылья (Админский),
  // эпический питомец (Допы), редкая шкатулка (Усиление) и Liberty.
  const img = id => (ITEM_DEF.find(d => d.id === id) || {}).img;
  const pet = (ITEM_DEF.find(d => d.slot === 'pet' && d.rarity === 'epic') || {}).img;
  const shelf = [img('wing_l'), pet, '/images/material/boxr.png', '/images/nexum-coin_v2.png']
    .filter(Boolean).map((src, i) => `<div class="shop-sale-item" style="animation-delay:${0.15 + i * 0.08}s"><img src="${src}" alt=""></div>`).join('');
  const segs = ['д', 'ч', 'м', 'с'].map(u => `<div class="shop-sale-seg"><b>00</b><span>${u}</span></div>`).join('');
  const ov = document.createElement('div');
  ov.className = 'shop-sale-overlay';
  ov.id = 'shop-packs-ov';
  ov.onclick = _closeShopPacksModal;
  ov.innerHTML = `
    <div class="shop-sale-card" onclick="event.stopPropagation()">
      <div class="shop-sale-glow"></div>
      <button class="shop-sale-close" onclick="_closeShopPacksModal()" aria-label="✕">✕</button>
      <div class="shop-sale-ribbon">${t('shopPacksModalRibbon')}</div>
      <div class="shop-sale-big shop-packs-big">${t('shopPacksModalTitle')}</div>
      <div class="shop-sale-shelf">${shelf}</div>
      <div class="shop-sale-text">${t('shopPacksModalText')}</div>
      <div class="shop-sale-left">${t('shopPacksLeftLbl')}</div>
      <div class="shop-sale-segs">${segs}</div>
      <button class="shop-sale-go" onclick="_closeShopPacksModal();openGramShopPanel()">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>
        ${t('navShopBtn')}
      </button>
    </div>`;
  document.body.appendChild(ov);
  _fillShopPacksSegs();
  // Общий таймер гаснет, когда на экране нет ни одного .shop-packs-timer, —
  // скрытый элемент держит его живым, пока открыто окно.
  const keep = document.createElement('span');
  keep.className = 'shop-packs-timer'; keep.hidden = true;
  ov.appendChild(keep);
  _startShopPacksTimer();
}

function showGramShopBtn() {
  const btn = document.getElementById('gram-shop-btn');
  if (btn) { btn.dataset.shown = '1'; btn.style.display = _hudSubBtnDisplay(); _positionGramShopBtn(); }
}

// ─────────────────────────────────────────────────────────
//  "Допы" TAB PACKAGES (GRAM shop) — pet+cloak+artifact+wings+rune bundles.
//  Mirror of the same-id entries in server/shop.js's _GRAM_SHOP_PKGS (that's
//  what actually validates and grants them — this copy only draws the
//  cards). Снова в продаже вместе с вкладкой «Допы» по просьбе владельца.
const _SPECIAL_PET_PKGS_UI = [
  { id:'extrapkg1', gram:30, untilSeasonEnd:true,  get label() { return t('shopTierStarter'); },   petChoice:'common',   classCloak:'common',   classArtifact:'common', wings:'common',   rune:'common',   color:'#9c9086' },
  { id:'extrapkg2', gram:65, untilSeasonEnd:true,  get label() { return t('shopTierBasic'); },     petChoice:'uncommon', classCloak:'uncommon', classArtifact:'uncommon', wings:'uncommon', rune:'uncommon', color:'#6f9c4a' },
  { id:'extrapkg3', gram:220, untilSeasonEnd:true, get label() { return t('shopTierAdvanced'); }, petChoice:'rare',     classCloak:'rare',     classArtifact:'rare',   wings:'rare',     rune:'rare',     color:'#a58950' },
  { id:'extrapkg4', gram:370, untilSeasonEnd:true, get label() { return t('shopTierExcellent'); }, petChoice:'epic',     classCloak:'rare',     classArtifact:'rare',   wings:'rare',     rune:'rare',     color:'#deb568' },
  { id:'extrapkg5', gram:550, untilSeasonEnd:true, get label() { return t('shopTierTop'); },       petChoice:'epic',     classCloak:'rare',     classArtifact:'rare',   wings:'epic',     rune:'epic',     color:'#e6af5e' },
  { id:'extrapkg6', gram:700, untilSeasonEnd:true, get label() { return t('shopTierAdmin'); },     wings:'legendary', enhance:10, color:'#c084fc' },
];

// Shared reward-icon row bits (armor set icons, weapon prefix map, the gold
// coin icon) used by _gramShopPkgHtml below.
const _SHOP_ARMOR_ICONS = {
  common:   ['arm/ch.png','arm/ct.png','arm/cg.png','arm/cb.png','acs/cr.png','acs/cp.png'],
  uncommon: ['arm/uh.png','arm/ut.png','arm/ug.png','arm/ub.png','acs/ur.png','acs/up.png'],
  rare:     ['arm/rh.png','arm/rt.png','arm/rg.png','arm/rb.png','acs/rr.png','acs/rp.png'],
  epic:     ['arm/eh.png','arm/et.png','arm/eg.png','arm/eb.png','acs/er.png','acs/ep.png'],
};
const _SHOP_WEP_PFX_MAP = { common:'c', uncommon:'u', rare:'r', epic:'e' };
const _SHOP_POTION_NAMES = ['hp','exp','gold','regen','atkspeed','atk'];
const _shopCoinUri = `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23f1c40f' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><circle cx='12' cy='12' r='9'/><path d='M12 7v10'/><path d='M15 9.5a3 3 0 0 0-6 0c0 1.5 1 2.2 3 3 2 .8 3 1.5 3 3a3 3 0 0 1-6 0'/></svg>`;
const _shopSpUri = `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23c084fc' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><polygon points='12,2 15.09,8.26 22,9.27 17,14.14 18.18,21.02 12,17.77 5.82,21.02 7,14.14 2,9.27 8.91,8.26'/></svg>`;
const _shopBookUri = `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23e3941d' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><path d='M4 4.5A2.5 2.5 0 0 1 6.5 2H20v17H6.5A2.5 2.5 0 0 0 4 21.5'/><path d='M4 4.5v17'/><line x1='9' y1='7' x2='16' y2='7'/><line x1='9' y1='11' x2='16' y2='11'/></svg>`;

// Renders the armor/weapon/bonusSP/nexum/potions rows any pkg carries —
// used by _gramShopPkgHtml below.
function _shopExtraRewardRows(pkg, ri) {
  let rows = '';
  if (pkg.potions) {
    rows += _SHOP_POTION_NAMES.map(p => ri(`/images/potion/${p}.png`, `×${pkg.potions}`, '')).join('');
  }
  if (pkg.armor) {
    const key = pkg.armor.toLowerCase();
    const icons = _SHOP_ARMOR_ICONS[key] || [];
    const enhLbl = pkg.enhance ? `+${pkg.enhance}` : '';
    rows += icons.map(i => ri(`/images/${i}`, enhLbl, key)).join('');
  }
  if (pkg.weapon) {
    const key = pkg.weapon.toLowerCase();
    const pfx = _SHOP_WEP_PFX_MAP[key] || 'c';
    const wepSfx = { deathknight:'k', lev:'t', ranger:'b', mage:'s', warlock:'s', runefighter:'n', assassin:'d' }[player?.type] || 't';
    rows += ri(`/images/wep/${pfx}${wepSfx}.png`, pkg.enhance ? `+${pkg.enhance}` : '', key);
  }
  // 'gold', not 'epic': these two are a currency amount, not an item at
  // epic rarity — see the same fix on the skillBooks row below for why
  // 'epic' used to leak in here (a class named after the VIP panel's own
  // gold-accent tier, reused instead of the dedicated 'gold' class).
  if (pkg.bonusSP) rows += ri(_shopSpUri, `+${pkg.bonusSP} ${t('bonusSpSuffixShort')}`, 'gold');
  if (pkg.nexum) rows += ri('/images/nexum-coin_v2.png', `+${pkg.nexum} Liberty`, 'gold');
  // Сезонный билет — не предмет, а набор бонусов: каждый своей строкой
  // прямо на карточке, тап по любой — то же подробно (_openSeasonTicketInfo).
  if (pkg.seasonTicket) {
    rows += _seasonTicketBonusList().map(b => `<div class="vip-ri vip-ri-gold" style="cursor:pointer" onclick="event.stopPropagation();_openSeasonTicketInfo()">
      <span class="vip-ri-img" style="display:inline-flex;align-items:center;justify-content:center;font-size:18px">${b.icon}</span>
      <span class="vip-ri-label">${b.text}</span>
    </div>`).join('');
  }
  return rows;
}

// Full breakdown for the Сезонный билет row above — the card itself only
// shows the name/icon, tapping it opens this. Point VALUES come straight off
// the shared SEASON_TICKET_* constants (shared/definitions.js), never
// duplicated here; the duration line reuses the same seasonEndsIn/seasonEnded
// text and countdown the Сезон panel's own info tab shows (_seasonInfoHTML).
// Что даёт сезонный билет — один список на карточку магазина и на окно
// подробностей. Числа — из тех же констант, что читает сервер.
function _seasonTicketBonusList() {
  return [
    { icon: '⭐', text: tVars('seasonTicketXpRowFmt', { m: 1 + SEASON_TICKET_XP_PCT / 100 }) },
    { icon: '🎁', text: tVars('seasonTicketDropRowFmt', { n: SEASON_TICKET_DROP_PCT }) },
    { icon: '💰', text: tVars('seasonTicketLibertyRowFmt', { m: 1 + SEASON_TICKET_LIBERTY_PCT / 100 }) },
    { icon: '🎟', text: t('seasonTicketRoomsRow') },
  ];
}

function _openSeasonTicketInfo() {
  // _seasonState only ever gets refreshed by a seasonSync round trip (see
  // openSeasonPanel) — nothing pushes it at login. A player who opens this
  // modal without having opened the Сезон panel first this session was still
  // looking at state.js's default { active:false, endAt:0 }, which read as
  // "season ended" even mid-season. Ask for a fresh one every time this
  // opens; onSeasonState re-renders (without re-syncing) once it lands, if
  // the modal is still up.
  if (typeof netSeasonSync === 'function') netSeasonSync();
  _renderSeasonTicketInfo();
}

function _renderSeasonTicketInfo() {
  const existing = document.getElementById('season-ticket-info-ov');
  if (existing) existing.remove();
  const left = SEASON_TICKET_END_AT ? Math.max(0, SEASON_TICKET_END_AT - Date.now()) : 0;
  const durationLine = !SEASON_TICKET_END_AT ? tVars('seasonTicketWholeSeason', { n: SEASON_TICKET_SEASON })
    : left > 0 ? tVars('seasonEndsIn', { t: _fmtEventEta(left) }) : t('seasonEnded');
  const ov = document.createElement('div');
  ov.className = 'market-modal-overlay';
  ov.id = 'season-ticket-info-ov';
  ov.onclick = () => ov.remove();
  ov.innerHTML = `
    <div class="market-modal-sheet" onclick="event.stopPropagation()">
      <div style="display:flex;align-items:center;margin-bottom:14px">
        <img src="/images/season_ticket.png?v=2" width="40" height="40" style="margin-right:10px;border-radius:6px">
        <div style="font-size:16px;font-weight:800;color:#ffcf56">${t('seasonTicketShopLbl')}</div>
        <button onclick="document.getElementById('season-ticket-info-ov').remove()" style="margin-left:auto;width:28px;height:28px;border:none;border-radius:50%;background:rgba(209,204,197,.08);color:#968a7a;cursor:pointer">✕</button>
      </div>
      <div style="background:rgba(209,204,197,.04);border-radius:10px;padding:12px 14px;margin-bottom:14px;font-size:13px;line-height:1.9;color:#c5bfb7">
        ${_seasonTicketBonusList().map(b => `<div>${b.icon} ${b.text}</div>`).join('')}
      </div>
      <div style="font-size:13px;color:#7ee0c0;text-align:center;font-weight:700">${durationLine}</div>
    </div>`;
  document.body.appendChild(ov);
}

// ─────────────────────────────────────────────────────────
//  PET+CLOAK+ARTIFACT+WINGS+RUNE PACKAGES (extrapkg1-6, mirror of
//  server/shop.js's _GRAM_SHOP_PKGS entries of the same id). Bought through
//  gramShopBuy like any other GRAM package — petChoice/classCloak/
//  classArtifact/wings/rune/enhance are already fully supported there — but
//  with their own card/picker instead of reusing _gramShopPkgHtml/
//  openGramShopConfirm (built for a different reward-row layout).
// ─────────────────────────────────────────────────────────
// petChoice/classCloak/classArtifact/wings/rune all resolve to a single
// icon each (a sample pet of the right rarity for the picker preview; the
// buyer's own class's cloak/artifact; a sample wing/rune of the package's
// rarity — the rune's actual rolled stats are only decided at purchase, same
// as a crafted one). None of them carry a +N — every item this tab grants
// comes out at +0 (see server/shop.js's _GRAM_SHOP_PKGS).
function _petCloakArtifactRows(pkg, ri) {
  const enhLbl = pkg.enhance ? `+${pkg.enhance}` : '';
  const cls = player?.type;
  const cloak = (cls && pkg.classCloak) ? ITEM_DEF.find(d => d.slot === 'cloak' && d.rarity === pkg.classCloak && d.forClass && d.forClass.includes(cls)) : null;
  const artifact = (cls && pkg.classArtifact) ? ITEM_DEF.find(d => d.slot === 'artifact' && d.rarity === pkg.classArtifact && d.forClass && d.forClass.includes(cls)) : null;
  const petSample = pkg.petChoice ? ITEM_DEF.find(d => d.slot === 'pet' && d.rarity === pkg.petChoice) : null;
  const wings = pkg.wings ? ITEM_DEF.find(d => d.slot === 'wings' && d.rarity === pkg.wings) : null;
  // Two runes per package — armor-kind and weapon-kind — mirroring what
  // _packageContents (server/db/repos/shop.js) actually grants for pkg.rune.
  const runeArmor = pkg.rune ? ITEM_DEF.find(d => d.slot === 'rune' && d.runeKind === 'armor' && d.rarity === pkg.rune) : null;
  const runeWeapon = pkg.rune ? ITEM_DEF.find(d => d.slot === 'rune' && d.runeKind === 'weapon' && d.rarity === pkg.rune) : null;
  return (petSample ? ri(petSample.img, `${t('petChoiceLbl')} ${enhLbl}`, pkg.petChoice) : '')
    + (cloak ? ri(cloak.img, enhLbl, pkg.classCloak) : '')
    + (artifact ? ri(artifact.img, enhLbl, pkg.classArtifact) : '')
    + (wings ? ri(wings.img, enhLbl, pkg.wings) : '')
    + (runeArmor ? ri(runeArmor.img, '', pkg.rune) : '')
    + (runeWeapon ? ri(runeWeapon.img, '', pkg.rune) : '');
}

function _specialPetPkgHtml(pkg, bal) {
  const canAfford = bal >= pkgPrice(pkg);
  const rows = _petCloakArtifactRows(pkg, ri);
  // Only a package with petChoice has anything to actually pick (which pet,
  // among however many share that rarity) — extrapkg6 has no pet at all, so
  // it skips the picker modal and buys directly (behind its own confirm()).
  const buyAction = pkg.petChoice ? `openSpecialPetPickerModal('${pkg.id}')` : `_buySpecialPkgDirect('${pkg.id}')`;
  const buyLabel = pkg.petChoice ? t('specialChooseBtn') : t('buyBtn');

  return `<div class="gram-shop-card" style="border-color:${pkg.color}44">
    <div class="gram-shop-card-head">
      <div>
        <div class="gram-shop-title" style="color:${pkg.color}">${pkg.label}</div>
        <div class="gram-shop-price">${packPriceHtml(pkg.gram)}</div>
      </div>
      <button class="gram-shop-buy-btn${canAfford ? '' : ' disabled'}"
        style="border-color:${pkg.color};color:${canAfford ? pkg.color : '#645f57'}"
        onclick="${canAfford ? buyAction : ''}">
        ${canAfford ? buyLabel : t('notEnoughBtn')}
      </button>
    </div>
    <div class="vip-items-row">${rows}</div>
  </div>`;
}

// Which pet id the current picker modal has selected — reset each time it
// opens, consumed by _confirmPetPkgBuy. Mirrors _specialPicker's shape.
let _petPicker = null;

function openSpecialPetPickerModal(pkgId) {
  const pkg = _SPECIAL_PET_PKGS_UI.find(p => p.id === pkgId);
  if (!pkg || !player) return;
  const bal = window._gramBalance || 0;
  if (bal < pkgPrice(pkg)) return;
  const pets = ITEM_DEF.filter(d => d.slot === 'pet' && d.rarity === pkg.petChoice);
  if (!pets.length) return;
  _petPicker = { pkgId, petId: pets[0].id };
  const existing = document.getElementById('pet-picker-ov');
  if (existing) existing.remove();
  const ov = document.createElement('div');
  ov.className = 'market-modal-overlay';
  ov.id = 'pet-picker-ov';
  ov.onclick = () => { _petPicker = null; ov.remove(); };
  document.body.appendChild(ov);
  _renderPetPicker();
}

function _renderPetPicker() {
  const ov = document.getElementById('pet-picker-ov');
  if (!ov || !_petPicker || !player) return;
  const pkg = _SPECIAL_PET_PKGS_UI.find(p => p.id === _petPicker.pkgId);
  if (!pkg) return;
  const pets = ITEM_DEF.filter(d => d.slot === 'pet' && d.rarity === pkg.petChoice);

  const rows = pets.map(p => {
    const sel = p.id === _petPicker.petId;
    return `<div onclick="event.stopPropagation();_petPickerSelect('${p.id}')" style="
      display:flex;align-items:center;gap:10px;padding:8px;border-radius:10px;cursor:pointer;margin-bottom:6px;
      border:2px solid ${sel ? pkg.color : 'rgba(209,204,197,0.1)'};
      background:${sel ? pkg.color + '22' : 'rgba(209,204,197,0.04)'};
    ">
      <img src="${p.img}" width="36" height="36" style="image-rendering:pixelated">
      <div style="font-weight:700;color:${sel ? pkg.color : '#e8ddc9'}">${p.name}</div>
    </div>`;
  }).join('');

  ov.innerHTML = `
    <div class="market-modal-sheet" onclick="event.stopPropagation()">
      <div style="display:flex;align-items:center;margin-bottom:10px">
        <div style="font-size:16px;font-weight:800;color:${pkg.color}">${pkg.label} — ${packPriceHtml(pkg.gram, pkg.color)}</div>
        <button onclick="_petPicker=null;document.getElementById('pet-picker-ov').remove()" style="margin-left:auto;width:28px;height:28px;border:none;border-radius:50%;background:rgba(209,204,197,.08);color:#968a7a;cursor:pointer">✕</button>
      </div>
      <div style="font-size:12px;color:#b2a288;margin-bottom:8px">${t('petPickerHint')}</div>
      <div style="margin-bottom:10px">${rows}</div>
      <button class="gram-btn gram-btn-green" style="width:100%;padding:13px"
        onclick="_confirmPetPkgBuy()">${tVars('buyForFmt', { price: pkgPrice(pkg) })}</button>
    </div>`;
}

function _petPickerSelect(petId) {
  if (!_petPicker) return;
  _petPicker.petId = petId;
  _renderPetPicker();
}

function _confirmPetPkgBuy() {
  if (!_petPicker) return;
  const { pkgId, petId } = _petPicker;
  const ov = document.getElementById('pet-picker-ov');
  if (ov) ov.remove();
  _petPicker = null;
  if (typeof netGramShopBuy === 'function') netGramShopBuy(pkgId, petId);
}

// A Допы package with no petChoice (extrapkg6) has nothing to pick, so it
// never opens _renderPetPicker — this is its whole purchase flow, one
// confirm() standing in for that modal's own explicit buy step.
async function _buySpecialPkgDirect(pkgId) {
  const pkg = _SPECIAL_PET_PKGS_UI.find(p => p.id === pkgId);
  if (!pkg || !player) return;
  const bal = window._gramBalance || 0;
  if (bal < pkgPrice(pkg)) return;
  if (!await gameConfirm(`${pkg.label} — ${tVars('buyForFmt', { price: pkgPrice(pkg) })}?`, { ok: t('affordableBuyBtn') })) return;
  if (typeof netGramShopBuy === 'function') netGramShopBuy(pkg.id, null);
}

function openGramShopPanel() {
  const panel = document.getElementById('gram-shop-panel');
  if (!panel) return;
  panel.style.display = 'flex';
  document.querySelectorAll('#gram-shop-panel .rating-tab').forEach(b => b.classList.toggle('active', b.id === 'shtab-' + _shopTab));
  if (typeof netGramShopLimits === 'function') netGramShopLimits();
  _renderGramShopPanel();
}

// ── Редкое: карточка ограниченного товара ──────────────────────────────────
// Большая иконка, характеристики, полоска «осталось N из 5 на сервере» или
// «раз в неделю», кнопка с тремя отказами (раскуплено / уже куплено на этой
// неделе / не хватает GRAM). Проверяет всё равно сервер.
function _rareShopItemDef(pkg) {
  const cls = (player && player.type) || 'lev';
  const find = fn => (typeof ITEM_DEF !== 'undefined' ? ITEM_DEF.find(fn) : null);
  if (pkg.rareKind === 'cloak')    return find(d => d.slot === 'cloak' && d.rarity === 'epic' && (d.forClass || []).includes(cls));
  if (pkg.rareKind === 'artifact') return find(d => d.slot === 'artifact' && d.rarity === 'epic' && (d.forClass || []).includes(cls));
  if (pkg.rareKind === 'runeW')    return find(d => d.id === 'rune_weapon_epic');
  if (pkg.rareKind === 'runeA')    return find(d => d.id === 'rune_armor_epic');
  if (pkg.rareKind === 'shards')   return typeof CRAFT_MATS !== 'undefined' ? CRAFT_MATS.find(m => m.id === 'star_shard') : null;
  return null;
}
function _rareShopDesc(pkg, def) {
  if (pkg.rareKind === 'cloak' || pkg.rareKind === 'artifact') {
    const d = def || {};
    return [
      `HP <b>${d.hp || 0}</b> · ATK <b>${d.atk || 0}</b> · DEF <b>${d.def || 0}</b>`,
      tVars('shopRareXpDropFmt', { n: Math.round((d.xpPct || 0) * 100) }),
      `<span style="color:#ff9d7a">${tVars('shopRarePvpFmt', { a: Math.round((d.pvpAtkPct || 0) * 100), d: Math.round((d.pvpDefPct || 0) * 100) })}</span>`,
      t('shopRareOwnClass'),
    ];
  }
  if (pkg.rareKind === 'runeW') return [t('shopRareRuneWDesc'), t('shopRareRuneRolled')];
  if (pkg.rareKind === 'runeA') return [t('shopRareRuneADesc'), t('shopRareRuneRolled')];
  if (pkg.rareKind === 'shards') return [tVars('shopRareShardsDesc', { n: '5 000' })];
  return [];
}
function _rareShopState(pkg, bal) {
  const L = window._shopLimits || null;
  const st = pkg.stock ? (L && L.stock && L.stock[pkg.id]) : null;
  const wk = pkg.weekly ? (L && L.weekly && L.weekly[pkg.id]) : null;
  const soldOut = !!(st && st.left <= 0);
  const weekUsed = !!(wk && wk.left <= 0);
  const canAfford = bal >= pkgPrice(pkg);
  return { st, wk, soldOut, weekUsed, canAfford, ok: !soldOut && !weekUsed && canAfford };
}
function _rareShopCardHtml(pkg, bal) {
  const def = _rareShopItemDef(pkg);
  const S = _rareShopState(pkg, bal);
  const img = def ? (def.img || '') : '';
  let limit = '';
  if (pkg.stock) {
    const left = S.st ? S.st.left : null, max = pkg.stock;
    const pct = left == null ? 100 : Math.round(left / max * 100);
    limit = `<div class="rs-limit">
      <div class="rs-limit-top"><span>${t('shopRareStockLbl')}</span><b>${left == null ? '…' : left} / ${max}</b></div>
      <div class="rs-bar"><i style="width:${pct}%"></i></div></div>`;
  } else if (pkg.weekly) {
    limit = `<div class="rs-limit rs-weekly${S.weekUsed ? ' used' : ''}">🗓 ${S.weekUsed ? t('shopRareWeekUsed') : t('shopRareWeekly')}</div>`;
  }
  const btnTxt = S.soldOut ? t('shopRareSoldOut') : S.weekUsed ? t('shopRareBoughtWeek') : S.canAfford ? t('affordableBuyBtn') : t('notEnoughBtn');
  return `<div class="rs-card${S.soldOut ? ' sold' : ''}" style="--cc:${pkg.color}">
    <div class="rs-art">${img ? `<img src="${img}" alt="">` : ''}${pkg.rareKind === 'shards' ? '<span class="rs-qty">×5000</span>' : ''}</div>
    <div class="rs-main">
      <div class="rs-title">${pkg.label}</div>
      <div class="rs-tags"><span class="rs-tag">${t(pkg.rareKind === 'shards' ? 'shopRareTagWeekly' : 'shopRareTagLimited')}</span>${def && def.rarity === 'epic' ? `<span class="rs-tag epic">${(typeof _RARITY_NAMES !== 'undefined' && _RARITY_NAMES.epic) || 'Epic'}</span>` : ''}</div>
      <div class="rs-desc">${_rareShopDesc(pkg, def).map(x => `<div>${x}</div>`).join('')}</div>
      ${limit}
      <div class="rs-buy-row">
        <span class="rs-price"><img src="/images/gram-icon.png" alt="">${pkg.gram}</span>
        <button class="rs-buy${S.ok ? '' : ' off'}" onclick="${S.ok ? `openGramShopConfirm('${pkg.id}')` : ''}">${btnTxt}</button>
      </div>
    </div>
  </div>`;
}

function closeGramShopPanel() {
  const panel = document.getElementById('gram-shop-panel');
  if (panel) panel.style.display = 'none';
}

// "Паки" (the regular _GRAM_SHOP_PKGS_UI entries with no shopTab tag —
// pkg1's "Базовый"/pkg10's "Стандарт" etc.) vs "Допы" (pet+cloak+artifact+
// wings+rune bundles, _SPECIAL_PET_PKGS_UI) vs "Усиление" (rmat1-3 — the same
// _GRAM_SHOP_PKGS_UI array, tagged shopTab:'empower' — pure material packs
// that only grant items; the empowerment itself is still done from the
// Персонаж → Усиление panel, see updateEmpowerUI above).
let _shopTab = 'rare';

function switchShopTab(tab) {
  _shopTab = tab;
  document.querySelectorAll('#gram-shop-panel .rating-tab').forEach(b => b.classList.remove('active'));
  document.getElementById('shtab-' + tab)?.classList.add('active');
  _renderGramShopPanel();
}

function _renderGramShopPanel() {
  const el = document.getElementById('gram-shop-body');
  if (!el) return;
  const bal = window._gramBalance || 0;
  const balBar = `<div class="gs-balance">
      <img src="/images/gram-icon.png" alt="">
      <div><div class="gs-balance-lbl">${t('yourBalanceLbl')}</div><div class="gs-balance-val">${bal.toFixed(2)} <span>GRAM</span></div></div>
    </div>`;
  // Паки до конца сезона (shopPackOn): кончился сезон — нет ни карточек, ни
  // вкладок «Допы» и «Усиление», и магазин возвращается на «Паки».
  const packsOn = _shopPacksOn();
  ['pets', 'empower'].forEach(id => {
    const b = document.getElementById('shtab-' + id);
    if (b) b.style.display = packsOn ? '' : 'none';
  });
  if (!packsOn && _shopTab !== 'packs' && _shopTab !== 'rare') {
    _shopTab = 'packs';
    document.querySelectorAll('#gram-shop-panel .rating-tab').forEach(b => b.classList.toggle('active', b.id === 'shtab-packs'));
  }
  let body;
  if (_shopTab === 'rare') {
    body = `<div class="rs-intro">${t('shopRareIntro')}</div>`
      + _GRAM_SHOP_PKGS_UI.filter(pkg => pkg.shopTab === 'rare').map(pkg => _rareShopCardHtml(pkg, bal)).join('');
  } else if (_shopTab === 'empower') {
    body = _GRAM_SHOP_PKGS_UI.filter(pkg => pkg.shopTab === 'empower' && shopPackOn(pkg)).map(pkg => _gramShopPkgHtml(pkg, bal)).join('');
  } else if (_shopTab === 'pets') {
    body = _SPECIAL_PET_PKGS_UI.filter(pkg => shopPackOn(pkg)).map(pkg => _specialPetPkgHtml(pkg, bal)).join('');
  } else {
    // По цене, сезонный билет — первым.
    body = _GRAM_SHOP_PKGS_UI.filter(pkg => !pkg.shopTab && shopPackOn(pkg))
      .sort((a, b) => (b.seasonTicket ? 1 : 0) - (a.seasonTicket ? 1 : 0) || a.gram - b.gram)
      .map(pkg => _gramShopPkgHtml(pkg, bal)).join('');
  }
  el.innerHTML = balBar + _shopPacksBannerHtml() + body;
  _startShopPacksTimer();
}

function _gramShopPkgHtml(pkg, bal) {
  // One per account — a second "purchase" would just spend GRAM for no
  // additional effect (server refuses it outright, see gramShopBuy).
  const alreadyOwned = !!(pkg.seasonTicket && _seasonTicketActive);
  const canAfford = !alreadyOwned && bal >= pkgPrice(pkg);
  const kGold = pkg.gold >= 1000 ? (pkg.gold / 1000).toFixed(0) + 'k' : pkg.gold;

  // same ri() pattern as VIP

  // gold (guarded, not assumed — kept defensive for any future gold-free
  // package), then everything _shopExtraRewardRows also renders
  // (potions/armor/weapon/bonusSP/nexum), then this shop's own two extra
  // kinds (skillBooks/boxes).
  let rows = pkg.gold ? ri(_shopCoinUri, kGold + ' ' + t('gramShopGoldSuffix'), 'gold') : '';
  rows += _shopExtraRewardRows(pkg, ri);

  // skill books — for the buyer's own class (see _skillBooksLabel below).
  // 'gold', not 'epic': a book isn't epic-rarity, this is the same
  // currency/bonus-reward accent as bonusSP/nexum above.
  if (pkg.skillBooks) {
    rows += ri(_shopBookUri, _skillBooksLabel(pkg.skillBooks), 'gold');
  }

  // boxes (BOX_DEF — see _boxesLabel below)
  if (pkg.boxes) {
    rows += _boxesLabel(pkg.boxes).map(({ img, label, cls }) => ri(img, label, cls)).join('');
  }

  // Enchant stones (pkg300) / arbitrary materials (rmat1-3 — rece/recl)
  if (pkg.stones) {
    rows += Object.entries(pkg.stones).map(([id, qty]) => ri(_stoneOrMatImg(id), `×${qty}`, '')).join('');
  }

  return `<div class="gram-shop-card" style="border-color:${pkg.color}44;--cc:${pkg.color}">
    <div class="gram-shop-card-head">
      ${pkg.seasonTicket ? `<img src="/images/season_ticket.png?v=2" alt="" onclick="_openSeasonTicketInfo()" style="width:64px;height:auto;margin-right:10px;cursor:pointer;filter:drop-shadow(0 2px 6px rgba(255,207,86,.35))">` : ''}
      <div${pkg.seasonTicket ? ' style="flex:1"' : ''}>
        <div class="gram-shop-title" style="color:${pkg.color}">${pkg.label}</div>
        <div class="gram-shop-price">${packPriceHtml(pkg.gram)}</div>
      </div>
      <button class="gram-shop-buy-btn${canAfford ? '' : ' disabled'}"
        style="border-color:${pkg.color};color:${canAfford ? pkg.color : '#645f57'}"
        onclick="${canAfford ? `openGramShopConfirm('${pkg.id}')` : ''}">
        ${alreadyOwned ? t('seasonTicketOwnedBtn') : canAfford ? t('affordableBuyBtn') : t('notEnoughBtn')}
      </button>
    </div>
    <div class="vip-items-row">${rows}</div>
  </div>`;
}

// Shared between the shop card preview and the confirm modal. The icon row
// has no room for "по 12 каждой книги навыка (все 4)" — just the total count
// (each × the 4 class books, or random's own count) reads at a glance.
function _skillBooksLabel(skillBooks) {
  if (!skillBooks) return '';
  const total = skillBooks.each ? skillBooks.each * 4 : (skillBooks.random || 0);
  return tVars('skillBooksTotalLbl', { n: total });
}

// Shared between the shop card preview and the confirm modal — mirrors
// server/index.js's pkg.boxes handling in the gramShopBuy handler.
const _BOX_IMG = { box_uncommon: '/images/material/boxu.png', box_rare: '/images/material/boxr.png', liberty_bag: '/images/material/libertybag.png' };
const _BOX_CLS = { box_uncommon: 'uncommon', box_rare: 'rare', liberty_bag: 'epic' };
function _boxesLabel(boxes) {
  return Object.entries(boxes).map(([id, qty]) => ({
    img: _BOX_IMG[id] || '', label: `×${qty}`, cls: _BOX_CLS[id] || '',
  }));
}
// box_rare/box_uncommon use their own plural forms (t()), since Russian
// declines a count noun differently from its dictionary form ("редких
// бокса", not "редкий бокс"). Any other BOX_DEF id — just liberty_bag for
// now — falls back to the item's own already-localized name (BOX_DEF.name,
// set by js/i18n.js's I18N_BOXES pass) rather than silently reusing
// uncommonBoxesLbl the way this used to for anything that wasn't box_rare.
function _boxesLine(boxes) {
  return Object.entries(boxes).map(([id, qty]) => {
    const name = id === 'box_rare' ? t('rareBoxesLbl')
      : id === 'box_uncommon' ? t('uncommonBoxesLbl')
      : (typeof BOX_DEF !== 'undefined' && BOX_DEF.find(b => b.id === id) || {}).name || id;
    return `${qty}× ${name}`;
  }).join(', ');
}

function openGramShopConfirm(pkgId) {
  const pkg = _GRAM_SHOP_PKGS_UI.find(p => p.id === pkgId);
  if (!pkg) return;
  const bal = window._gramBalance || 0;
  const price = pkgPrice(pkg);
  const canAfford = bal >= price;
  const existing = document.getElementById('gram-shop-confirm-ov');
  if (existing) existing.remove();
  const kGold = pkg.gold >= 1000 ? (pkg.gold / 1000).toFixed(0) + 'k' : pkg.gold;
  const enhSuffix  = pkg.enhance ? ` +${pkg.enhance}` : '';
  // Ветка `pkg.perks` жила здесь ради одного товара — «+Pack», у которого
  // сверх игровых наград шли внеигровые: видеокурс, закрытый чат,
  // консультации. Товара нет, поля perks нет ни у одного пакета, и ветка
  // была бы кодом, который нельзя выполнить.
  let itemsHtml;
  {
    const goldLine   = pkg.gold ? `<div style="color:#c5bfb7">${tVars('goldAmountFmt', { n: kGold })}</div>` : '';
    const potionLine = pkg.potions ? `<div style="color:#c5bfb7">${tVars('eachPotionFmt', { n: pkg.potions })}</div>` : '';
    const armorLine  = pkg.armor  ? `<div style="color:#c5bfb7">${tVars('fullArmorSetFmt', { rarity: pkg.armor })}${enhSuffix}</div>` : '';
    const weaponLine = pkg.weapon ? `<div style="color:#c5bfb7">${tVars('classWeaponFmt', { rarity: pkg.weapon })}${enhSuffix}</div>` : '';
    const spLine     = pkg.bonusSP ? `<div style="color:#c5bfb7">${tVars('bonusSkillPointsFmt', { n: pkg.bonusSP })}</div>` : '';
    const bookLine   = pkg.skillBooks ? `<div style="color:#c5bfb7">• ${_skillBooksLabel(pkg.skillBooks)} ${t('classBooksSuffix')}</div>` : '';
    const boxLine    = pkg.boxes ? `<div style="color:#c5bfb7">• ${_boxesLine(pkg.boxes)}</div>` : '';
    const stoneLine  = pkg.stones ? `<div style="color:#c5bfb7">• ${Object.entries(pkg.stones).map(([id, qty]) => `${qty}× ${_stoneOrMatLabel(id)}`).join(', ')}</div>` : '';
    const nexumLine  = pkg.nexum ? `<div style="color:#6fc7ff">• +${pkg.nexum} Liberty</div>` : '';
    // Own icon rows, same as the shop card — text lines don't fit a status
    // effect as well as the usual granted-item list.
    const ticketRows = pkg.seasonTicket ? `<div class="vip-items-row">${_shopExtraRewardRows(pkg, ri)}</div>` : '';
    itemsHtml = `${goldLine}${potionLine}${armorLine}${weaponLine}${spLine}${bookLine}${boxLine}${stoneLine}${nexumLine}${ticketRows}`;
    if (pkg.shopTab === 'rare') {
      const def = _rareShopItemDef(pkg);
      itemsHtml = `<div style="display:flex;gap:12px;align-items:center">
        ${def && def.img ? `<img src="${def.img}" style="width:56px;height:56px;object-fit:contain;filter:drop-shadow(0 0 8px ${pkg.color}88)">` : ''}
        <div style="color:#c5bfb7">${def ? `<b style="color:${pkg.color}">${def.name}</b>` : ''}${_rareShopDesc(pkg, def).map(x => `<div>${x}</div>`).join('')}</div></div>`;
    }
  }
  const ov = document.createElement('div');
  ov.className = 'market-modal-overlay';
  ov.id = 'gram-shop-confirm-ov';
  ov.onclick = () => ov.remove();
  ov.innerHTML = `
    <div class="market-modal-sheet" onclick="event.stopPropagation()">
      <div style="display:flex;align-items:center;margin-bottom:14px">
        <div style="font-size:16px;font-weight:800;color:${pkg.color}">${pkg.label} — ${packPriceHtml(pkg.gram, pkg.color)}</div>
        <button onclick="document.getElementById('gram-shop-confirm-ov').remove()" style="margin-left:auto;width:28px;height:28px;border:none;border-radius:50%;background:rgba(209,204,197,.08);color:#968a7a;cursor:pointer">✕</button>
      </div>
      <div style="background:rgba(209,204,197,.04);border-radius:10px;padding:12px 14px;margin-bottom:14px;font-size:13px;line-height:1.8">
        ${itemsHtml}
      </div>
      <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:16px">
        <span style="color:#b2a288">${t('costLbl')}</span>
        <span style="font-weight:700">${packPriceHtml(pkg.gram, pkg.color)}</span>
      </div>
      <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:16px">
        <span style="color:#b2a288">${t('yourBalanceLbl')}</span>
        <span style="font-weight:700;color:#f5dbae">${bal.toFixed(7)} GRAM</span>
      </div>
      <button class="gram-btn gram-btn-green" style="width:100%;padding:13px${canAfford ? '' : ';opacity:.5;cursor:not-allowed'}"
        onclick="${canAfford ? `_confirmGramShopBuy('${pkgId}')` : ''}">${canAfford ? tVars('buyForFmt', { price }) : t('notEnoughGramLbl')}</button>
    </div>`;
  document.body.appendChild(ov);
}

function _confirmGramShopBuy(pkgId) {
  const ov = document.getElementById('gram-shop-confirm-ov');
  if (ov) ov.remove();
  if (typeof netGramShopBuy === 'function') netGramShopBuy(pkgId);
}

function onGramShopResult(data) {
  window._gramBalance = data.newBalance;
  if (data.nexum != null) window._nexumBalance = data.nexum;
  if (player) {
    // Guarded, like every line under it. An unguarded assignment from a field
    // the server does not send is not a fallback, it is an erasure.
    if (data.gold != null) player.gold = data.gold;
    if (data.items) player.inventory = data.items;
    if (data.bonusSP != null) player.bonusSP = data.bonusSP;
    if (data.nexum != null) player.nexumBalance = data.nexum;
  }
  // VIP arrives on its own event (vipUpdate) right after this one — it was
  // never a field here, so the branch that read it never ran.
  // A gramShopResult for 'season_ticket' only ever arrives on a successful
  // purchase (the server refuses a second one before any GRAM moves), so
  // this is safe to set unconditionally — no separate confirmation needed.
  // The server says so outright now (seasonTicket); the package-id test is
  // kept as the fallback for a client that is one deploy behind.
  if (data.seasonTicket || data.pkgId === 'season_ticket') _seasonTicketActive = true;
  // Ищется только среди живых товаров. Купленный когда-то "+Pack" (pkg300)
  // среди них больше не значится — товар убран целиком, — и его чек честно
  // подпишется общим «Пакет» из packageFallbackLbl, а не именем позиции,
  // которой в игре уже нет.
  const pkg = _GRAM_SHOP_PKGS_UI.find(p => p.id === data.pkgId);
  // Pet+cloak+artifact+wings+rune packages (extrapkg1-6) — bought through
  // this same handler but shown on the GRAM shop's own Допы tab
  // (_SPECIAL_PET_PKGS_UI), so they have no label of their own either.
  const ppkg = pkg ? null : _SPECIAL_PET_PKGS_UI.find(p => p.id === data.pkgId);
  const lbl = pkg ? pkg.label
            : ppkg ? ppkg.label
            : t('packageFallbackLbl');
  _marketToast(tVars('pkgBoughtToast', { lbl }), 'ok');
  // Every package kind above (regular/pet) now renders inside this one
  // panel/tab pair, so a single re-render covers whichever tab is open.
  const panel = document.getElementById('gram-shop-panel');
  if (panel && panel.style.display !== 'none') _renderGramShopPanel();
  // Кошелёк мог остаться открытым за панелью магазина — держим его число
  // в синхроне.
  if (activeTab === 5 && window._profileTab === 'wallet') updateGramUI();
  updateInvUI();
  if (activeTab === 1 && _invTab === 1) updateProfileUI();
  if (activeTab === 1 && _invTab === 0) updateUpgradeUI();
}

function onGramShopError(msg) {
  _marketToast(msg || t('purchaseErrorLbl'), 'err');
}

let _gramTxList = [];
let _refFriendsList = [];
let _pvpHistoryList = [];

// Карточка аккаунта над вкладками профиля — только в Android-приложении
// (UA LibertyAndroidApp): там вход через Telegram Login Widget, и сменить
// аккаунт можно только этой кнопкой (_switchTelegramAccount, js/network.js).
function _renderAccountCard() {
  const card = document.getElementById('pf-account');
  if (!card) return;
  const isApp = /LibertyAndroidApp/.test(navigator.userAgent);
  card.style.display = isApp ? 'flex' : 'none';
  if (!isApp) return;
  // Кнопка диагностики — только в версиях приложения, где она есть (1.1.0+).
  const diag = document.getElementById('pf-acc-diag');
  if (diag) diag.style.display = (window.AndroidLiberty && typeof window.AndroidLiberty.openDiagnostics === 'function') ? 'flex' : 'none';
  const name = (typeof player !== 'undefined' && player && player.username) || '';
  const nameEl = document.getElementById('pf-acc-name');
  if (nameEl) nameEl.textContent = name || '—';
  const ava = document.getElementById('pf-acc-ava');
  if (ava) {
    const photo = window._tgPhotoUrl;
    if (photo) { ava.style.backgroundImage = `url("${String(photo).replace(/"/g, '')}")`; ava.textContent = ''; }
    else { ava.style.backgroundImage = ''; ava.textContent = (Array.from(name)[0] || '?').toUpperCase(); }
  }
}
function switchProfileTab(tab) {
  window._profileTab = tab;
  _renderAccountCard();
  document.querySelectorAll('.profile-tab').forEach(b => b.classList.remove('active'));
  const btn = document.getElementById('ptab-' + tab);
  if (btn) btn.classList.add('active');
  if (tab === 'wallet') updateGramUI();
  else if (tab === 'lang') _renderLangPicker();
  else if (tab === 'sound') _renderSoundPicker();
  else if (tab === 'history') updatePvpHistoryUI();
  else updateFriendsUI();
}

// ── Sound toggle (Профиль → Звук) ───────────────────────────
function _renderSoundPicker() {
  if (window._profileTab !== 'sound') return;
  const el = document.getElementById('gram-body');
  if (!el || typeof Sound === 'undefined') return;
  const sfxOn = !Sound.muted;
  const bgmOn = typeof Music !== 'undefined' && !Music.muted;
  el.innerHTML = `
    <div class="gram-section-title" style="margin-bottom:10px">${t('bgmSectionTitle')}</div>
    <div class="lang-card-grid">
      <button class="lang-card${bgmOn ? ' active' : ''}" onclick="_setBgmMuted(false)">
        <span class="lang-card-flag">🎵</span>
        <span class="lang-card-name">${t('sfxOnLbl')}</span>
        ${bgmOn ? '<span class="lang-card-check">✓</span>' : ''}
      </button>
      <button class="lang-card${bgmOn ? '' : ' active'}" onclick="_setBgmMuted(true)">
        <span class="lang-card-flag">🔇</span>
        <span class="lang-card-name">${t('sfxOffLbl')}</span>
        ${bgmOn ? '' : '<span class="lang-card-check">✓</span>'}
      </button>
    </div>

    <div class="gram-section-title" style="margin:18px 0 10px">${t('sfxSectionTitle')}</div>
    <div class="lang-card-grid">
      <button class="lang-card${sfxOn ? ' active' : ''}" onclick="_setSfxMuted(false)">
        <span class="lang-card-flag">🔊</span>
        <span class="lang-card-name">${t('sfxOnLbl')}</span>
        ${sfxOn ? '<span class="lang-card-check">✓</span>' : ''}
      </button>
      <button class="lang-card${sfxOn ? '' : ' active'}" onclick="_setSfxMuted(true)">
        <span class="lang-card-flag">🔇</span>
        <span class="lang-card-name">${t('sfxOffLbl')}</span>
        ${sfxOn ? '' : '<span class="lang-card-check">✓</span>'}
      </button>
    </div>
    <div style="font-size:11px;color:#82745b;margin-top:12px;text-align:center">${t('sfxHint')}</div>

    <div class="gram-section-title" style="margin:18px 0 10px">${t('joyAlphaTitle')}</div>
    <div class="joy-alpha-row">
      <input id="joy-alpha" type="range" min="15" max="100" step="5"
             value="${Math.round(joyAlpha() * 100)}"
             oninput="_onJoyAlpha(this.value)" aria-label="${_escAttr(t('joyAlphaTitle'))}">
      <span id="joy-alpha-val" class="joy-alpha-val">${Math.round(joyAlpha() * 100)}%</span>
    </div>
    <div style="font-size:11px;color:#82745b;margin-top:8px;text-align:center">${t('joyAlphaHint')}</div>

    <div class="gram-section-title" style="margin:18px 0 10px">${t('perfModeTitle')}</div>
    <div class="lang-card-grid">
      <button class="lang-card${perfModeOn() ? ' active' : ''}" onclick="_setPerfMode(true)">
        <span class="lang-card-flag">⚡</span>
        <span class="lang-card-name">${t('perfModeOnLbl')}</span>
        ${perfModeOn() ? '<span class="lang-card-check">✓</span>' : ''}
      </button>
      <button class="lang-card${perfModeOn() ? '' : ' active'}" onclick="_setPerfMode(false)">
        <span class="lang-card-flag">👥</span>
        <span class="lang-card-name">${t('perfModeOffLbl')}</span>
        ${perfModeOn() ? '' : '<span class="lang-card-check">✓</span>'}
      </button>
    </div>
    <div style="font-size:11px;color:#82745b;margin-top:8px;text-align:center">${t('perfModeHint')}</div>

    <div class="gram-section-title" style="margin:18px 0 10px">${t('gfxQTitle')}</div>
    <div class="lang-card-grid" style="grid-template-columns:repeat(3,1fr)">
      ${[['low', '🔋', 'gfxQLow'], ['mid', '⚖️', 'gfxQMid'], ['high', '💎', 'gfxQHigh']].map(([q, ic, k]) => `
      <button class="lang-card${gfxQuality() === q ? ' active' : ''}" onclick="_setGfxQuality('${q}')">
        <span class="lang-card-flag">${ic}</span>
        <span class="lang-card-name">${t(k)}</span>
        ${gfxQuality() === q ? '<span class="lang-card-check">✓</span>' : ''}
      </button>`).join('')}
    </div>
    <div style="font-size:11px;color:#82745b;margin-top:8px;text-align:center">${t('gfxQHint')}</div>

    <div class="gram-section-title" style="margin:18px 0 10px">${t('hudLayoutTitle')}</div>
    <button class="skill-upg-btn" style="background:linear-gradient(135deg,#654668,#4187b9)" onclick="openHudEditMode()">${t('hudLayoutOpenBtn')}</button>
    <div style="font-size:11px;color:#82745b;margin-top:8px;text-align:center">${t('hudLayoutHint')}</div>
  `;
}

function _setGfxQuality(q) {
  setGfxQuality(q);
  if (typeof _doResize === 'function') _doResize(true);
  _renderSoundPicker();
}

function _setPerfMode(v) {
  setPerfMode(v);
  _renderSoundPicker();
}

// Только число рядом с ползунком, без перерисовки вкладки: перерисовка
// пересоздала бы сам input и увела бы палец с ползунка на первом же
// движении.
function _onJoyAlpha(v) {
  setJoyAlpha(Number(v) / 100);
  const out = document.getElementById('joy-alpha-val');
  if (out) out.textContent = Math.round(joyAlpha() * 100) + '%';
}

function _setSfxMuted(v) {
  if (typeof Sound === 'undefined') return;
  Sound.setMuted(v);
  _renderSoundPicker();
}

function _setBgmMuted(v) {
  if (typeof Music === 'undefined') return;
  Music.setMuted(v);
  _renderSoundPicker();
}

// ── Language picker (Профиль → Язык) ───────────────────────
function _renderLangPicker() {
  if (window._profileTab !== 'lang') return;
  const el = document.getElementById('gram-body');
  if (!el || typeof I18N_LANGS === 'undefined') return;
  const cards = I18N_LANGS.map(l => `
    <button class="lang-card${l.code === currentLang ? ' active' : ''}" onclick="setLang('${l.code}')">
      <span class="lang-card-flag">${l.flag}</span>
      <span class="lang-card-name">${l.native}</span>
      ${l.code === currentLang ? '<span class="lang-card-check">✓</span>' : ''}
    </button>`).join('');
  el.innerHTML = `
    <div class="gram-section-title" style="margin-bottom:10px">${t('langPickerTitle')}</div>
    <div class="lang-card-grid">${cards}</div>
    <div style="font-size:11px;color:#82745b;margin-top:12px;text-align:center">${t('langPickerHint')}</div>
    ${typeof tutorialRestart === 'function' ? `<button class="lang-card" style="width:100%;margin-top:14px;justify-content:center" onclick="tutorialRestart()">${t('tutRestartBtn')}</button>` : ''}
  `;
}

// Сортировка списка друзей: 'lvl' — по уровню, 'bonus' — по доходу (GRAM);
// повторный клик по той же кнопке меняет направление. null — порядок сервера.
let _refSort = { key: null, desc: true };

function _refSortedFriends() {
  const list = _refFriendsList.slice();
  const { key, desc } = _refSort;
  if (!key) return list;
  const val = f => Number(f[key]) || 0;
  list.sort((a, b) => (desc ? val(b) - val(a) : val(a) - val(b)));
  return list;
}

function _refSortBtnsHtml() {
  const btn = (key, label) => {
    const on = _refSort.key === key;
    const arrow = on ? (_refSort.desc ? ' ▼' : ' ▲') : '';
    return `<button onclick="_refSetSort('${key}')" style="padding:4px 8px;margin-left:4px;border-radius:8px;border:1px solid ${on ? '#89ba5f' : 'rgba(255,255,255,.15)'};background:${on ? 'rgba(137,186,95,.18)' : 'transparent'};color:${on ? '#89ba5f' : '#b8a888'};font-size:11px;font-weight:700;cursor:pointer">${label}${arrow}</button>`;
  };
  return btn('lvl', t('friendsSortLvl')) + btn('bonus', t('friendsSortIncome'));
}

function _refFriendsListHtml() {
  const friends = _refSortedFriends();
  if (friends.length === 0) return `<div class="ref-empty">${t('noFriendsInvitedHint')}<br><span style="font-size:12px">${t('sendLinkHint')}</span></div>`;
  return friends.map(f => {
    const init = _escHtml((f.username || '?')[0].toUpperCase());
    return `<div class="ref-friend-row">
              <div class="ref-friend-avatar">${init}</div>
              <div class="ref-friend-name">@${f.username ? _escHtml(f.username) : t('playerFallbackLbl')}</div>
              ${f.lvl ? `<div class="ref-friend-lvl">${t('levelAbbrev')} ${Number(f.lvl)}</div>` : ''}
              <div class="ref-friend-bonus">+${(Number(f.bonus) || 0).toFixed(2)} GRAM</div>
            </div>`;
  }).join('');
}

// Перерисовывает только список и кнопки — без нового запроса рефералов.
function _refSetSort(key) {
  if (_refSort.key === key) _refSort.desc = !_refSort.desc;
  else _refSort = { key, desc: true };
  const list = document.getElementById('ref-friends-list');
  const btns = document.getElementById('ref-sort-btns');
  if (list) list.innerHTML = _refFriendsListHtml();
  if (btns) btns.innerHTML = _refSortBtnsHtml();
}

function updateFriendsUI() {
  const el = document.getElementById('gram-body');
  if (!el) return;
  const refLink = window._refLink || '';
  const friends = _refFriendsList;
  const totalBonus = friends.reduce((s, f) => s + (f.bonus || 0), 0);

  el.innerHTML = `
    <div class="ref-card">
      <div class="ref-card-title">${t('refLinkCardTitle')}</div>
      <div class="ref-link-box">
        <span id="ref-link-val" style="flex:1;font-size:12px">${refLink || t('questLoading')}</span>
        <button class="ref-copy-btn" onclick="refCopyLink()">${t('copyBtn')}</button>
      </div>
      <div style="font-size:11px;color:#82745b;margin-top:8px">${tVars('refBonusHintFmt', { pct: '<b style="color:#89ba5f">5%</b>' })}</div>
    </div>

    <div class="ref-stats-row">
      <div class="ref-stat-box">
        <div class="ref-stat-num">${friends.length}</div>
        <div class="ref-stat-lbl">${t('friendsCountLbl')}</div>
      </div>
      <div class="ref-stat-box">
        <div class="ref-stat-num">${totalBonus.toFixed(2)}</div>
        <div class="ref-stat-lbl">${t('gramReceivedLbl')}</div>
      </div>
    </div>

    <div style="display:flex;align-items:center;gap:6px;margin-bottom:8px">
      <div class="gram-section-title" style="margin:0;flex:1">${t('friendsListHdr')}</div>
      <span id="ref-sort-btns">${_refSortBtnsHtml()}</span>
    </div>
    <div id="ref-friends-list">${_refFriendsListHtml()}</div>
  `;

  if (typeof netGetReferrals === 'function') netGetReferrals();
}

function refCopyLink() {
  const link = window._refLink || '';
  if (!link) return;
  navigator.clipboard.writeText(link).then(() => {
    const btn = document.querySelector('.ref-copy-btn');
    if (btn) { const old = btn.textContent; btn.textContent = t('copiedLbl'); btn.style.color = '#89ba5f'; setTimeout(() => { btn.textContent = old; btn.style.color = ''; }, 2000); }
  }).catch(() => {});
}

function onRefData(data) {
  _refFriendsList = data.friends || [];
  window._refLink = data.refLink || '';
  if (window._profileTab === 'friends') updateFriendsUI();
  if (document.getElementById('frost-weekly') && typeof _ftRender === 'function') _ftRender();
  if (document.getElementById('friend-ov') && _friendTab === 'friends') _friendRender();
}

function onFriendJoined(data) {
  _refFriendsList.unshift({ username: data.username, lvl: 1, bonus: 0 });
  const el = document.getElementById('ref-friends-list');
  if (el && window._profileTab === 'friends') updateFriendsUI();
  // Toast notification
  const toast = document.createElement('div');
  toast.style.cssText = 'position:fixed;top:80px;left:50%;transform:translateX(-50%);background:#29361e;border:1px solid #89ba5f;color:#89ba5f;padding:10px 18px;border-radius:10px;font-size:13px;font-weight:600;z-index:9999;pointer-events:none';
  toast.textContent = tVars('friendJoinedToast', { u: data.username || t('playerFallbackLbl') });
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 4000);
}

function onRefBonusReceived(data) {
  const f = _refFriendsList.find(x => x.username === data.fromUsername);
  if (f) f.bonus = (f.bonus || 0) + data.bonus;
  if (window._profileTab === 'friends') updateFriendsUI();
  const toast = document.createElement('div');
  toast.style.cssText = 'position:fixed;top:80px;left:50%;transform:translateX(-50%);background:#362d1e;border:1px solid #eec379;color:#eec379;padding:10px 18px;border-radius:10px;font-size:13px;font-weight:600;z-index:9999;pointer-events:none';
  toast.textContent = tVars('refBonusReceivedToast', { n: data.bonus.toFixed(2), u: data.fromUsername });
  document.body.appendChild(toast);
  setTimeout(() => toast.remove(), 4000);
}

function _pvpHistoryModeLbl(mode) {
  return mode === 'arena3' ? t('pvpModeArena3')
    : mode === 'race10' ? t('pvpModeRace10')
    : mode === 'open_pvp' ? t('pvpModeOpenPvp')
    : t('pvpModeDeathBattle');
}

function _pvpHistoryRowHTML(row) {
  const opponent = row.opponent ? _escHtml(row.opponent) : '';
  let icon, cls, text;
  if (row.kind === 'kill') {
    icon = '⚔️'; cls = 'pvp-hist-kill';
    text = opponent ? tVars('pvpHistKillFmt', { u: opponent }) : t('pvpHistKill');
  } else if (row.kind === 'death') {
    icon = '💀'; cls = 'pvp-hist-death';
    text = opponent ? tVars('pvpHistDeathFmt', { u: opponent }) : t('pvpHistDeath');
  } else if (row.kind === 'win') {
    icon = '🏆'; cls = 'pvp-hist-win';
    text = t('pvpHistWin');
  } else {
    icon = '❌'; cls = 'pvp-hist-lose';
    text = t('pvpHistLose');
  }
  const date = new Date(row.at).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  return `<div class="pvp-hist-row">
    <div class="pvp-hist-icon ${cls}">${icon}</div>
    <div class="pvp-hist-info">
      <div class="pvp-hist-text ${cls}">${text}</div>
      <div class="pvp-hist-meta">${_pvpHistoryModeLbl(row.mode)} · ${date}</div>
    </div>
  </div>`;
}

function updatePvpHistoryUI() {
  const el = document.getElementById('gram-body');
  if (!el) return;
  const rows = _pvpHistoryList;

  el.innerHTML = `
    <div class="gram-section-title" style="margin-bottom:8px">${t('pvpHistoryHdr')}</div>
    <div id="pvp-history-list">
      ${rows.length === 0
        ? `<div class="ref-empty">${t('noPvpHistoryHint')}</div>`
        : rows.map(_pvpHistoryRowHTML).join('')
      }
    </div>
  `;

  if (typeof netGetPvpHistory === 'function') netGetPvpHistory();
}

function onPvpHistoryResult(history) {
  _pvpHistoryList = history || [];
  if (window._profileTab === 'history') updatePvpHistoryUI();
}

// ─────────────────────────────────────────────────────────
//  WALLET ICONS
// ─────────────────────────────────────────────────────────
// Inlined rather than <img src="…">, for the same reason every other icon in
// this game is (see clanIconSVG, js/clans.js): these sit inside buttons and
// status chips whose colour changes with their state, and an <img> cannot
// inherit that — a disabled button would keep a bright glyph, and the deposit
// arrow would stay green inside a row that had just turned red.
//
// The two supplied glyphs arrived as fill="#000000" on an 800px canvas. Both
// the fill and the fixed size are dropped here: currentColor lets one copy
// serve every place at every size, and pasting an 800px icon into a 32px chip
// would hand the browser a layout it has to undo on every render.
function _gramIconDeposit(size) {
  const sz = size || 18;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${sz}" height="${sz}" fill="currentColor" style="display:block;flex-shrink:0"><path d="M19.6 21H4.4C3.1 21 2 19.9 2 18.6V14h2v4.2c0 .6.4.8 1 .8h14c.6 0 1-.4 1-1v-4h2v4.6c0 1.3-1.1 2.4-2.4 2.4z"/><path d="M15.3 12.1L13.4 14v-4c0-2 0-4.9 2.4-7-3.4.6-5.1 3.2-5.2 7v4l-1.9-1.9L7 13l5 5 5-5-1.7-.9z"/></svg>`;
}

function _gramIconWithdraw(size) {
  const sz = size || 18;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="${sz}" height="${sz}" fill="currentColor" style="display:block;flex-shrink:0"><path d="M480,224a31.991,31.991,0,0,0-32,32V448H64V256a32,32,0,0,0-64,0V480a31.991,31.991,0,0,0,32,32H480a31.991,31.991,0,0,0,32-32V256A31.991,31.991,0,0,0,480,224Z" fill-rule="evenodd"/><path d="M224,320a32,32,0,0,0,64,0V128h96L256,0,128,128h96Z" fill-rule="evenodd"/></svg>`;
}

// The GRAM diamond is a BRAND mark, not a UI glyph, so unlike the two above it
// keeps its own blue and white and must never be switched to currentColor —
// the currency would change colour depending on which panel it sat in.
// Source of truth stays at images/gram-mark.svg; this is that file inlined so
// the balance card paints in the first frame instead of flashing an empty box
// while an <img> round-trips.
function _gramMarkSvg(size) {
  const sz = size || 22;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${sz}" height="${sz}" fill="none" style="display:block;flex-shrink:0"><path d="M66.523 11.333H33.477c-4.401 0-6.601 0-8.592.616a13.792 13.792 0 0 0-4.808 2.625c-1.594 1.341-2.784 3.192-5.164 6.894L4.408 37.81c-1.572 2.446-2.358 3.67-2.572 4.956a6.322 6.322 0 0 0 .362 3.37c.482 1.212 1.51 2.24 3.567 4.296l39.033 39.034c1.821 1.82 2.731 2.731 3.781 3.072.924.3 1.918.3 2.842 0 1.05-.34 1.96-1.251 3.78-3.072l39.035-39.034c2.056-2.056 3.084-3.084 3.566-4.296a6.32 6.32 0 0 0 .362-3.37c-.214-1.287-1-2.51-2.572-4.956L85.087 21.47c-2.38-3.703-3.57-5.554-5.164-6.895a13.792 13.792 0 0 0-4.808-2.625c-1.99-.616-4.191-.616-8.592-.616z" fill="#30A1F5"/><path d="M60.268 24.224c.537-1.45 2.59-1.45 3.126 0l3.71 10.027a2.2 2.2 0 0 0 1.3 1.3l10.027 3.71c1.451.537 1.451 2.59 0 3.126l-10.027 3.71a2.2 2.2 0 0 0-1.3 1.3l-3.71 10.027c-.537 1.451-2.59 1.451-3.126 0l-3.71-10.027a2.2 2.2 0 0 0-1.3-1.3l-10.027-3.71c-1.451-.537-1.451-2.589 0-3.126l10.027-3.71a2.2 2.2 0 0 0 1.3-1.3l3.71-10.027z" fill="#fff"/></svg>`;
}

// Stroke icons in the same house style as index.html's own nav/panel glyphs
// (24-box, currentColor, round caps) so the wallet block does not read as
// pasted in from somewhere else.
function _gramIconWallet(size) {
  const sz = size || 18;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${sz}" height="${sz}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="display:block;flex-shrink:0"><path d="M3 7.5A2.5 2.5 0 0 1 5.5 5H18a2 2 0 0 1 2 2v1"/><path d="M3 7.5V17a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-3"/><path d="M21 10v4h-4a2 2 0 0 1 0-4z"/></svg>`;
}

// There is no unlink glyph, deliberately. A broken-chain icon sat on
// «Отвязать» and the owner asked for it gone: every other icon in this tab
// labels something the player is meant to reach for — deposit, withdraw, copy,
// the wallet itself — and dressing the one destructive control the same way
// gave it the same invitation. The word alone says it, and the button's colour
// and border already carry the warning.

// What replaces the spinner once the wait stops being ordinary. A spinner
// means "any second now" and after three minutes that is no longer true; a
// clock means "later", which is what the panel underneath it goes on to say.
function _gramIconClock(size) {
  const sz = size || 26;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${sz}" height="${sz}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" style="display:block"><circle cx="12" cy="12" r="9"/><path d="M12 7v5.2l3.2 2"/></svg>`;
}

function _gramIconCheck(size) {
  const sz = size || 26;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${sz}" height="${sz}" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" style="display:block"><path d="M20 6 9 17l-5-5"/></svg>`;
}

function _gramIconCopy(size) {
  const sz = size || 15;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${sz}" height="${sz}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" style="display:block;flex-shrink:0"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;
}

// ─────────────────────────────────────────────────────────
//  WALLET FORMATTING
// ─────────────────────────────────────────────────────────
// Every digit is kept. GRAM drops per kill are tiny — a player who farmed
// 0.0000042 has to be able to see it, which is why the balance was printed to
// seven places in the first place — but seven places of noise is also why the
// number was unreadable at a glance. The whole part and the fraction are
// returned separately so the card can render the fraction smaller and dimmer
// instead of dropping it.
function _gramSplitAmount(n) {
  const v = Number(n) || 0;
  const fixed = Math.abs(v).toFixed(7);
  const dot = fixed.indexOf('.');
  return {
    sign: v < 0 ? '-' : '',
    whole: fixed.slice(0, dot),
    frac: fixed.slice(dot + 1).replace(/0+$/, ''),
  };
}

// One-line form for rows and toasts: trailing zeros trimmed, never scientific
// notation (toFixed guarantees that; a bare String(1e-7) prints "1e-7", which
// a player reads as a broken number).
function _gramFmtAmount(n) {
  const p = _gramSplitAmount(n);
  return p.sign + p.whole + (p.frac ? '.' + p.frac : '');
}

// Ported from the Rewardix wallet's rowStatus. Two rules matter:
//
//  • A CONFIRMED transaction is final. It must never render as expired or
//    waiting, whatever else the row carries — "истёк" printed over money that
//    already arrived is the one wrong answer a player will act on.
//  • Every status the server can actually send is named. 'expired' and
//    'forfeited' both used to fall through the old two-way test to "⏳
//    Ожидание", so a dead intent looked exactly like one still being watched,
//    and a forfeited withdrawal looked like one still being processed.
function _gramTxRowStatus(tx) {
  const s = tx && tx.status;
  // 'confirmed' is what the database stores and what gramHistory replays;
  // 'credited' is what the live gramTxUpdate push carries the moment the chain
  // scanner settles a deposit (server/app.js notifyCredited). They are the same
  // event seen from two places, and a client that knew only one of them showed
  // money that had just landed as "⏳ Ожидание" until the next history fetch.
  if (s === 'confirmed' || s === 'credited') return 'ok';
  if (s === 'rejected') return 'no';
  if (s === 'forfeited') return 'no';
  if (s === 'expired') return 'dim';
  return 'wait';
}

function _gramTxStatusLabel(kind) {
  return kind === 'ok' ? t('txDoneLbl')
    : kind === 'no' ? t('txRejectedLbl')
      : kind === 'dim' ? t('txExpiredLbl')
        : t('txWaitingLbl');
}

// The address/comment pair, laid out the way Rewardix's CopyRow is: the label
// above in small caps, the value on its own line in mono so it can wrap
// without pushing the copy control off the row, and the copy button as a chip
// rather than an icon floating in whitespace. `value` is escaped by the
// caller's _esc — it is server text, and it lands in innerHTML.
function _gramCopyRow(label, id, value, tone) {
  const col = tone === 'code' ? '#f4d7a7' : '#d2c1a4';
  return `<div class="gram-copy-row">
    <div class="gram-copy-row-lbl">${label}</div>
    <div class="gram-copy-row-body">
      <span id="${id}" class="gram-copy-row-val" style="color:${col}">${value}</span>
      <button class="gram-copy-chip" onclick="gramCopy('${id}')" aria-label="${_escAttr(label)}">${_gramIconCopy(15)}</button>
    </div>
  </div>`;
}

// ── Пополнение по СБП ──────────────────────────────────────────────────────
// Оплата переводом на карту — вручную, через поддержку. Кнопка открывает
// личный диалог с поддержкой с уже набранным сообщением; сумму игрок дописывает.
const SBP_SUPPORT_USER = 'Libertysuppp';
function _openSbpSupport() {
  const url = `https://t.me/${SBP_SUPPORT_USER}?text=${encodeURIComponent(t('sbpDepositMsg'))}`;
  const twa = window.Telegram && window.Telegram.WebApp;
  // Внутри Telegram — его же переход, без закрытия игры.
  if (twa && twa.initData && typeof twa.openTelegramLink === 'function') { twa.openTelegramLink(url); return; }
  // Android-приложение: переход по t.me оно само отдаёт приложению Telegram.
  if (/LibertyAndroidApp/.test(navigator.userAgent)) { location.href = url; return; }
  window.open(url, '_blank', 'noopener');
}

// ── Пополнение USDT (TRC-20) ───────────────────────────────────────────────
// Сервер (server/db/repos/usdt.js) выдаёт точную сумму с «копейками» и адрес.
// Перевод узнаётся по сумме, поэтому она должна прийти ровно такой.
let _usdtInfo = null, _usdtInfoAt = 0, _usdtLastAmt = 0, _usdtClaimedId = null, _usdtIntent = null, _usdtWaitTimer = null, _usdtDeadlineTimer = null;
function _usdtLogoSvg(sz) {
  return `<svg viewBox="0 0 32 32" width="${sz}" height="${sz}"><circle cx="16" cy="16" r="16" fill="#26a17b"/><path fill="#fff" d="M17.9 17.4v0c-.1 0-.7.1-2 .1-1 0-1.7 0-2-.1v0c-3.9-.2-6.8-.9-6.8-1.7s2.9-1.5 6.8-1.7v2.7c.3 0 1 .1 2 .1 1.2 0 1.8-.1 2-.1v-2.7c3.9.2 6.8.9 6.8 1.7s-2.9 1.5-6.8 1.7zm0-3.6v-2.4h5.4V7.8H8.7v3.6h5.4v2.4c-4.4.2-7.7 1.1-7.7 2.1s3.3 1.9 7.7 2.1v7.6h3.8V18c4.4-.2 7.7-1.1 7.7-2.1s-3.3-1.9-7.7-2.1z"/></svg>`;
}
function onUsdtInfo(info) {
  _usdtInfo = info || null;
  _usdtInfoAt = Date.now();
  const b = document.getElementById('gram-usdt-btn');
  if (b) b.style.display = _usdtInfo && _usdtInfo.on ? '' : 'none';
  const sub = document.getElementById('gram-usdt-sub');
  if (sub && _usdtInfo && _usdtInfo.on) sub.textContent = tVars('usdtRateFmt', { rate: _gramFmtAmount(_usdtInfo.rate) });
  if (document.getElementById('usdt-modal-wrap') && !_usdtIntent) _usdtRenderForm();
}
function openUsdtDepositModal() {
  closeUsdtModal();
  _usdtIntent = null;
  const div = document.createElement('div');
  div.id = 'usdt-modal-wrap';
  div.innerHTML = `
    <div onclick="closeUsdtModal()" style="position:fixed;inset:0;z-index:400;background:rgba(0,0,0,.75);backdrop-filter:blur(4px);display:flex;align-items:flex-end;justify-content:center;">
      <div class="gram-sheet" onclick="event.stopPropagation()">
        <div class="gram-sheet-hdr">
          <span class="gram-sheet-ico usdt-sheet-ico">${_usdtLogoSvg(22)}</span>
          <div class="gram-sheet-title">${t('usdtModalTitle')}</div>
          <button class="gram-sheet-close" onclick="closeUsdtModal()" aria-label="✕">✕</button>
        </div>
        <div id="usdt-body"></div>
        <div id="usdt-msg" class="gram-msg" style="display:none;margin-top:10px"></div>
      </div>
    </div>`;
  document.body.appendChild(div);
  _usdtRenderForm();
  if (typeof netUsdtInfo === 'function') netUsdtInfo();
}
function closeUsdtModal() {
  const w = document.getElementById('usdt-modal-wrap');
  if (w) w.remove();
  clearTimeout(_usdtWaitTimer);
  clearInterval(_usdtDeadlineTimer);
}
function _usdtSay(text, type) {
  const m = document.getElementById('usdt-msg');
  if (!m) return;
  if (!text) { m.style.display = 'none'; return; }
  m.className = 'gram-msg' + (type === 'err' ? ' gram-msg-err' : '');
  m.textContent = text;
  m.style.display = '';
}
function _usdtRenderForm() {
  const el = document.getElementById('usdt-body');
  if (!el) return;
  const info = _usdtInfo;
  if (!info) { el.innerHTML = `<div class="gram-hint" style="text-align:center;padding:16px 0">${t('usdtLoading')}</div>`; return; }
  if (!info.on) { el.innerHTML = `<div class="gram-hint" style="text-align:center;padding:16px 0">${t('usdtClosedMsg')}</div>`; return; }
  el.innerHTML = `
    <div class="usdt-rate">${tVars('usdtRateFmt', { rate: _gramFmtAmount(info.rate) })}</div>
    <div class="gram-hint" style="margin:12px 0 6px">${tVars('usdtAmountHint', { min: info.min })}</div>
    <input id="usdt-amount" type="number" inputmode="decimal" min="${info.min}" step="1" placeholder="${info.min}" value="${_usdtLastAmt || info.min}" class="gram-input" style="width:100%;box-sizing:border-box" oninput="_usdtEstimate()">
    <div class="usdt-est" id="usdt-est">&nbsp;</div>
    <button class="gram-btn gram-btn-green" id="usdt-go" style="width:100%;padding:13px;margin-top:10px" onclick="_usdtRequest()">${t('usdtGetDetailsBtn')}</button>
    <div class="usdt-note">${t('usdtNetNote')}</div>`;
  _usdtEstimate();
}
function _usdtEstimate() {
  const inp = document.getElementById('usdt-amount'), est = document.getElementById('usdt-est');
  if (!inp || !est || !_usdtInfo) return;
  const n = Number(inp.value);
  _usdtLastAmt = n > 0 ? n : 0;
  est.innerHTML = n > 0
    ? tVars('usdtEstFmt', { gram: _gramFmtAmount(n * _usdtInfo.rate), usdt: _gramFmtAmount(n) })
      + (n < _usdtInfo.min ? `<div class="usdt-est-min">${tVars('usdtMinMsg', { min: _usdtInfo.min })}</div>` : '')
    : '&nbsp;';
}
function _usdtRequest() {
  const inp = document.getElementById('usdt-amount');
  const n = Number(inp && inp.value);
  if (!_usdtInfo || !(n >= _usdtInfo.min)) { _usdtSay(tVars('usdtMinMsg', { min: _usdtInfo ? _usdtInfo.min : '' }), 'err'); return; }
  _usdtSay('');
  const btn = document.getElementById('usdt-go');
  if (btn) { btn.disabled = true; btn.textContent = t('usdtLoading'); }
  clearTimeout(_usdtWaitTimer);
  _usdtWaitTimer = setTimeout(() => onUsdtError({ msg: t('depositCodeTimeoutMsg') }), 15000);
  netUsdtDepositRequest(n);
}
function onUsdtError({ msg } = {}) {
  clearTimeout(_usdtWaitTimer);
  const btn = document.getElementById('usdt-go');
  if (btn) { btn.disabled = false; btn.textContent = t('usdtGetDetailsBtn'); }
  const pb = document.getElementById('usdt-paid');
  if (pb) { pb.disabled = false; pb.textContent = t('usdtPaidBtn'); }
  if (document.getElementById('usdt-modal-wrap')) _usdtSay(msg || t('serviceUnavailableToast'), 'err');
  else if (typeof _gramMsg === 'function') _gramMsg(msg, 'err');
}
function onUsdtDepositIntent(d) {
  clearTimeout(_usdtWaitTimer);
  if (!d || !d.amount || !d.address) { onUsdtError({ msg: t('depositCodeErrorMsg') }); return; }
  _usdtIntent = d;
  const el = document.getElementById('usdt-body');
  if (!el) return;
  _usdtSay('');
  el.innerHTML = `
    <div class="usdt-step">${t('usdtSendExact')}</div>
    <div class="usdt-copy-row" onclick="_usdtCopy('amount', this)">
      <div class="usdt-copy-val usdt-amt">${_esc(d.amount)} <span>USDT</span></div>
      <button class="usdt-copy-btn">${t('copyBtn')}</button>
    </div>
    <div class="usdt-step">${t('usdtToAddress')}</div>
    <div class="usdt-copy-row" onclick="_usdtCopy('address', this)">
      <div class="usdt-copy-val usdt-addr">${_esc(d.address)}</div>
      <button class="usdt-copy-btn">${t('copyBtn')}</button>
    </div>
    <div class="usdt-get">${tVars('usdtYouGetFmt', { gram: _gramFmtAmount(d.gram), rate: _gramFmtAmount(d.rate) })}</div>
    <div class="usdt-warn">
      <div>⚠️ ${t('usdtWarnNet')}</div>
      <div>⚠️ ${t('usdtWarnExact')}</div>
    </div>
    <div class="gram-dep-deadline"><span class="gram-dep-deadline-ico">⏳</span><span class="gram-dep-deadline-main" id="usdt-deadline"></span></div>
    <div class="usdt-step">${t('usdtHashLbl')}</div>
    <input id="usdt-hash" type="text" autocomplete="off" spellcheck="false" class="gram-input gram-input-addr" style="width:100%;box-sizing:border-box" placeholder="${t('usdtHashPh')}">
    <button class="gram-btn gram-btn-green" id="usdt-paid" style="width:100%;padding:13px;margin-top:12px" onclick="_usdtClaim()">${t('usdtPaidBtn')}</button>
    <div class="gram-hint" style="margin-top:8px;text-align:center">${t('usdtAutoNote')}</div>
    <button class="gram-btn usdt-btn-ghost" style="width:100%;padding:11px;margin-top:12px" onclick="_usdtIntent=null;_usdtRenderForm()">${t('usdtOtherAmount')}</button>`;
  clearInterval(_usdtDeadlineTimer);
  const paint = () => {
    const dl = document.getElementById('usdt-deadline');
    if (!dl) { clearInterval(_usdtDeadlineTimer); return; }
    const left = new Date(d.expiresAt).getTime() - Date.now();
    if (left <= 0) { dl.textContent = t('usdtExpired'); clearInterval(_usdtDeadlineTimer); return; }
    const m = Math.floor(left / 60000), sec = Math.floor(left / 1000) % 60;
    dl.textContent = tVars('usdtValidFmt', { t: `${m}:${String(sec).padStart(2, '0')}` });
  };
  paint();
  _usdtDeadlineTimer = setInterval(paint, 1000);
}
function _usdtCopy(what, row) {
  const v = _usdtIntent && _usdtIntent[what];
  if (!v) return;
  const done = () => {
    const b = row && row.querySelector('.usdt-copy-btn');
    if (b) { b.textContent = t('copiedLbl'); setTimeout(() => { b.textContent = t('copyBtn'); }, 1800); }
  };
  if (navigator.clipboard) navigator.clipboard.writeText(String(v)).then(done).catch(() => {});
}
// «Я оплатил» — заявка уходит админу в бот.
function _usdtClaim() {
  const h = document.getElementById('usdt-hash');
  const btn = document.getElementById('usdt-paid');
  if (btn) { btn.disabled = true; btn.textContent = t('usdtLoading'); }
  _usdtSay('');
  clearTimeout(_usdtWaitTimer);
  _usdtWaitTimer = setTimeout(() => onUsdtError({ msg: t('depositCodeTimeoutMsg') }), 15000);
  netUsdtDepositClaim(h ? h.value.trim() : '');
}
function onUsdtDepositClaimed(d) {
  clearTimeout(_usdtWaitTimer);
  clearInterval(_usdtDeadlineTimer);
  _usdtClaimedId = d && d.id;
  if (typeof netGramHistory === 'function') netGramHistory();
  const el = document.getElementById('usdt-body');
  if (!el) return;
  el.innerHTML = `
    <div style="text-align:center;padding:14px 0 6px">
      <div style="font-size:40px">🕐</div>
      <div class="usdt-done usdt-wait">${_esc(d.amount)} USDT → ${_gramFmtAmount(d.gram)} GRAM</div>
      <div class="gram-hint">${t('usdtClaimedMsg')}</div>
      <button class="gram-btn gram-btn-green" style="width:100%;padding:13px;margin-top:14px" onclick="closeUsdtModal()">OK</button>
    </div>`;
}
// Админ решил заявку. Зачисление само придёт через gramDepositCredited;
// здесь — отказ (и итог в окне, если оно ещё открыто).
function onUsdtDepositDecided(d) {
  if (!d) return;
  if (typeof netGramHistory === 'function') netGramHistory();
  if (d.approved) return;
  const txt = tVars('usdtRejectedMsg', { usdt: _gramFmtAmount(d.usdt) });
  const el = document.getElementById('usdt-body');
  if (el && _usdtClaimedId === d.id) {
    el.innerHTML = `<div style="text-align:center;padding:14px 0 6px"><div style="font-size:40px">🚫</div>
      <div class="gram-hint" style="margin-top:8px">${txt}</div>
      <button class="gram-btn usdt-btn-ghost" style="width:100%;padding:13px;margin-top:14px" onclick="closeUsdtModal()">OK</button></div>`;
  } else if (typeof _gramMsg === 'function') _gramMsg(txt, 'err');
}
// Пришло зачисление, пока открыто окно USDT, — показываем итог в нём.
function _usdtOnCredited(d) {
  const el = document.getElementById('usdt-body');
  if (!el || (!_usdtIntent && !_usdtClaimedId)) return;
  _usdtClaimedId = null;
  clearInterval(_usdtDeadlineTimer);
  _usdtIntent = null;
  el.innerHTML = `
    <div style="text-align:center;padding:14px 0 6px">
      <div style="font-size:40px">✅</div>
      <div class="usdt-done">+${_gramFmtAmount(d.amount)} GRAM</div>
      <div class="gram-hint">${t('usdtCreditedMsg')}</div>
      <button class="gram-btn gram-btn-green" style="width:100%;padding:13px;margin-top:14px" onclick="closeUsdtModal()">OK</button>
    </div>`;
}

function updateGramUI() {
  const el = document.getElementById('gram-body');
  if (!el) return;
  if (!_usdtInfoAt || Date.now() - _usdtInfoAt > 60000) {
    _usdtInfoAt = Date.now();
    if (typeof netUsdtInfo === 'function') netUsdtInfo();
  }
  const balance = window._gramBalance || 0;

  const amt = _gramSplitAmount(balance);

  el.innerHTML = `
    <!-- Where a landed deposit announces itself when the player is standing in
         this tab. Filled by _renderGramCreditBanner from _gramLastCredit, and
         deliberately the FIRST thing in the body: the credit is the one event
         here the player is actually waiting on, and burying it under the
         airdrop promo is how "I cannot see my deposit arrive" happens. -->
    <div id="gram-credit-banner"></div>

    <div class="gram-balance-card">
      <div class="gram-balance-chip">${_gramMarkSvg(26)}</div>
      <div class="gram-balance-label">${t('gramBalanceLbl')}</div>
      <div class="gram-balance-amount" id="gram-balance-val"><span class="gram-bal-whole">${amt.whole}</span>${amt.frac ? `<span class="gram-bal-frac">.${amt.frac}</span>` : ''} <span class="gram-unit">GRAM</span></div>
    </div>

    <div class="gram-actions">
      <button class="gram-action gram-action-dep" onclick="openGramDepositModal()">
        <span class="gram-action-ico">${_gramIconDeposit(19)}</span>
        <span>${t('depositBtn')}</span>
      </button>
      <button class="gram-action gram-action-wd" onclick="openGramWithdrawModal()">
        <span class="gram-action-ico">${_gramIconWithdraw(17)}</span>
        <span>${t('withdrawBtn')}</span>
      </button>
    </div>

    <!-- Пополнение по СБП — переводом на карту через поддержку: кнопка
         открывает диалог с SBP_SUPPORT_USER с готовым текстом (_openSbpSupport). -->
    <button class="gram-sbp-btn" onclick="_openSbpSupport()">
      <span class="gram-sbp-logo" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="22" height="22"><path fill="#5b57a2" d="M2 5.2l2.9 5.2v3.2L2 18.8z"/><path fill="#d90751" d="M13.2 8.5l2.7-1.7h5.6l-8.3 5.1z"/><path fill="#fab617" d="M13.2 8.4v6.9l-2.8-1.7V3.3z"/><path fill="#ed6f26" d="M21.5 6.8l-8.3 5.1-2.8-1.7L2 5.2z"/><path fill="#63b22f" d="M13.2 15.3l-2.8-1.6v7l2.8-1.8z"/><path fill="#1487c9" d="M21.5 17.2l-8.3-5.1-2.8 1.6L2 18.8z"/><path fill="#017f36" d="M10.4 20.7l2.8-1.8 8.3-1.7z"/><path fill="#984995" d="M2 18.8l8.4-5.1-2.8-1.7-2.7 1.6z"/></svg>
      </span>
      <span class="gram-sbp-txt">
        <span class="gram-sbp-title">${t('sbpDepositBtn')}</span>
        <span class="gram-sbp-sub">${t('sbpDepositSub')}</span>
      </span>
      <span class="gram-sbp-arrow" aria-hidden="true">›</span>
    </button>

    <!-- Пополнение USDT TRC-20 (openUsdtDepositModal). Видна, только когда
         админ задал кошелёк и курс — сервер говорит это в usdtInfo. -->
    <button class="gram-sbp-btn gram-usdt-btn" id="gram-usdt-btn" onclick="openUsdtDepositModal()" style="${_usdtInfo && _usdtInfo.on ? '' : 'display:none'}">
      <span class="gram-sbp-logo gram-usdt-logo" aria-hidden="true">${_usdtLogoSvg(24)}</span>
      <span class="gram-sbp-txt">
        <span class="gram-sbp-title">${t('usdtDepositBtn')}</span>
        <span class="gram-sbp-sub" id="gram-usdt-sub">${_usdtInfo && _usdtInfo.on ? tVars('usdtRateFmt', { rate: _gramFmtAmount(_usdtInfo.rate) }) : ''}</span>
      </span>
      <span class="gram-sbp-arrow" aria-hidden="true">›</span>
    </button>

    <!-- Where _gramMsg writes. It had nowhere to write at all: this element
         existed in neither index.html nor any render, so every message that
         function carries was dropped on the floor — including the server's
         own refusals (gramError, e.g. the VIP gate on withdrawal and
         "Недостаточно средств") and the "request created" confirmations. A
         withdrawal that the server turned down looked exactly like one that
         went through: nothing happened either way. -->
    <div id="gram-msg" class="gram-msg" style="display:none;margin-bottom:14px"></div>

    <div class="gram-section">
      <div class="gram-section-title">${t('gramWalletHdr')}</div>
      <div id="ton-connect-row"></div>
    </div>

    <div class="gram-airdrop-card">
      <!-- images/airdrop.png is cut to 192×192 (10 KB) and must not be drawn
           larger than 96 CSS px — past that it softens. 60px here leaves the
           2× headroom the cut was sized for. -->
      <img class="gram-airdrop-img" src="/images/airdrop.png" width="60" height="60" alt="">
      <div class="gram-airdrop-txt">
        <div class="gram-airdrop-title">AirDrop <span class="gram-airdrop-soon">${t('airdropSoonLbl')}</span></div>
        <div class="gram-airdrop-sub">${t('airdropCollectHint')}</div>
      </div>
    </div>

    <div class="gram-section">
      <div class="gram-section-title">${t('txHistoryHdr')}</div>
      <div id="gram-history-list"><div class="gram-hint" style="text-align:center;padding:12px 0">${t('questLoading')}</div></div>
    </div>
  `;

  _renderGramCreditBanner();
  _renderTonConnectRow();
  // The list is re-rendered from what is already in hand before the refetch,
  // so reopening the tab does not blank a history we can already draw — and so
  // a credit that landed while the tab was closed is on screen in the first
  // frame rather than one round trip later.
  if (_gramTxList.length) _renderGramHistory();
  // Pulls the wallet library in the moment the panel is opened, so a player
  // who connected before sees that state instead of a "connect" button. The
  // library is the only thing that can restore that session.
  if (typeof tcWarmUp === 'function') tcWarmUp();
  if (typeof netGramHistory === 'function') netGramHistory();
}

// Short "UQ...ab3f" form for display — TON addresses are long and don't need
// to be shown in full outside the copy-paste boxes that specifically need it.
function _shortenTonAddr(addr) {
  if (!addr) return '';
  return addr.length > 12 ? addr.slice(0, 6) + '…' + addr.slice(-4) : addr;
}

// Shown while the wallet library downloads on first use — a second or two on
// mobile, during which the button would otherwise look dead.
function _tcSetBusy(busy) {
  const el = document.getElementById('ton-connect-row');
  if (!el) return;
  // The CONNECT control, not "the first button in the row". Once this row could
  // draw a linked card with a connect prompt inside it, the first button became
  // the copy chip — so the loading state landed on the control the player had
  // not pressed, and the one they had pressed stayed live and pressable.
  const btn = el.querySelector('.gram-connect-btn') || el.querySelector('button');
  if (!btn) return;
  if (busy) {
    btn.dataset.label = btn.innerHTML;
    btn.innerHTML = typeof t === 'function' ? t('questLoading') : 'Загрузка…';
    btn.disabled = true;
  } else if (btn.dataset.label) {
    btn.innerHTML = btn.dataset.label;
    btn.disabled = false;
  }
}
// The connected wallet, laid out like Rewardix's WalletSheet: an icon chip, a
// status line, the address on its own row in mono, and the unlink control as a
// real bordered button.
//
// It used to be three spans and an underlined word crammed onto one 12px line,
// with the address elided to "UQ6f…ab3f" and no way to read or copy the rest —
// so the one question the row exists to answer ("is the wallet I think I
// linked the one that is linked?") could not be answered from it.
//
// ── the two facts this row must not merge ──────────────────────────────────
// It asked tcAddress() and nothing else, and tcAddress() is TON Connect
// restoring a session out of THIS BROWSER'S localStorage. So the row was
// answering "can this browser sign?" while looking like it answered "which
// wallet is my money going to?" — which is why the phone said «Кошелёк
// подключён» and the desktop said «Подключить кошелёк» about one account.
//
//   linked   the ACCOUNT's wallet, from the server (migration 015). The same
//            on every device. What the withdrawal form pre-fills.
//   local    a live TON Connect session, i.e. the ability to SIGN. Per-device
//            by construction — the wallet app approves on the phone it is
//            paired with — and no server can hand it to another browser.
//
// The row says WHICH of the two it has, and that is not decoration: offering
// «Отправить из кошелька» on a device that cannot sign is the same lie as the
// black screen — the tap does nothing and the player has no way to find out
// why.
function _renderTonConnectRow() {
  const el = document.getElementById('ton-connect-row');
  if (!el) return;
  const local  = typeof tcAddress === 'function' ? tcAddress() : null;
  const linked = window._linkedWallet || null;
  // The ACCOUNT's answer wins the headline. `local` is the fallback for the one
  // moment there is no account answer yet — a wallet just connected and the
  // server has not replied, or migration 015 is not applied — where showing the
  // session is better than showing nothing.
  const addr = linked || local;
  // Neither of these was authored by this client (one comes off the wire, one
  // out of the wallet library) and both land in innerHTML — escaped on the way
  // in rather than trusted.
  const safe = _esc(addr || '');

  // ── what this DEVICE can do about it ─────────────────────────────────────
  // Three states, and the two that are not "everything agrees" each get a way
  // out that does not involve an operator.
  let note = '';
  if (addr && !local) {
    // The desktop case the owner reported, said out loud instead of being
    // rendered as «Подключить кошелёк» over a wallet that IS linked.
    note = `<div class="gram-wallet-note" id="gram-wallet-note">
        <div class="gram-hint">${t('tcNoSessionHere')}</div>
        <button class="gram-connect-btn" onclick="tcConnect()">${t('tcConnectHereBtn')}</button>
      </div>`;
  } else if (addr && local && linked && local !== linked) {
    // Two wallets, one account: this browser holds a session the account does
    // not know about. It is NOT published on its own — a restored session that
    // could overwrite the account would let opening the phone undo a change
    // made on the desktop (see _walletPublishIfNeeded) — so the player is shown
    // both and given one press that makes it deliberate.
    note = `<div class="gram-wallet-note" id="gram-wallet-note">
        <div class="gram-hint">${t('tcOtherWalletHere')}: ${_esc(_shortenTonAddr(local))}</div>
        <button class="gram-connect-btn" onclick="_gramLinkThisWallet()">${t('tcUseThisWalletBtn')}</button>
      </div>`;
  }

  el.innerHTML = addr
    ? `<div class="gram-wallet-card">
        <div class="gram-wallet-head">
          <span class="gram-wallet-chip gram-wallet-chip-on">${_gramIconWallet(19)}</span>
          <div class="gram-wallet-head-txt">
            <div class="gram-wallet-status">${linked ? t('tcLinkedLbl') : t('tcConnectedLbl')}</div>
            <div class="gram-wallet-short">${_esc(_shortenTonAddr(addr))}</div>
          </div>
        </div>
        <div class="gram-wallet-addr">
          <div class="gram-copy-row-lbl">${t('tcAddressLbl')}</div>
          <div class="gram-copy-row-body">
            <span id="gram-tc-addr-val" class="gram-copy-row-val">${safe}</span>
            <button class="gram-copy-chip" onclick="gramCopy('gram-tc-addr-val')" aria-label="${_escAttr(t('tcAddressLbl'))}">${_gramIconCopy(15)}</button>
          </div>
        </div>
        ${note}
        <button class="gram-unlink-btn" onclick="_gramUnlinkWallet()">${t('tcDisconnectBtn')}</button>
      </div>`
    : `<div class="gram-wallet-card gram-wallet-card-off">
        <span class="gram-wallet-chip">${_gramIconWallet(19)}</span>
        <div class="gram-wallet-off-txt">${t('tcNotConnectedHint')}</div>
        <button class="gram-connect-btn" onclick="tcConnect()">${t('tcConnectBtn')}</button>
      </div>`;
}

// «Отвязать» unlinks the ACCOUNT, not this browser — that is what the word
// means to the player pressing it, and a button that drops one device's session
// while the other one still withdraws to the same wallet is the same lie as the
// desktop not knowing about the phone.
//
// Both halves are needed and only one of them is ours to do: the server owns
// the account fact, and the browser owns its own TON Connect session. Neither
// can do the other's half.
//
// It goes through here rather than straight to tcDisconnect() so the player is
// TOLD what happened. tcDisconnect is fire-and-forget: if the library never
// loaded, or the disconnect throws inside it, the row simply stays as it was
// and the tap reads as a dead button — the exact silent-refusal shape this tab
// is not allowed to have any more.
function _gramUnlinkWallet() {
  // The ACCOUNT first, and before the local disconnect on purpose: it is the
  // half that matters on the other device, and a library that throws below must
  // not be able to swallow it.
  if (typeof netWalletUnlink === 'function') {
    netWalletUnlink();
  } else {
    // The bundle lost js/network.js's wallet half. The device can still be
    // unlinked, the account cannot, and saying nothing here would leave the
    // player believing an account-wide unlink that never left the browser.
    console.warn('[wallet] netWalletUnlink отсутствует — отвязано только устройство');
    if (typeof window.__reportClientError === 'function') {
      window.__reportClientError('walletUnlink', 'netWalletUnlink missing — device-only unlink');
    }
    _gramMsg(t('serviceUnavailableToast'), 'err');
  }
  if (typeof tcDisconnect !== 'function') { _gramMsg(t('serviceUnavailableToast'), 'err'); return; }
  try {
    tcDisconnect();
  } catch (e) {
    _gramMsg(t('serviceUnavailableToast'), 'err');
    console.warn('[wallet] unlink failed:', e);
    return;
  }
  // The confirmation is left to the server's walletState reply (js/network.js),
  // which is the only thing that knows the ACCOUNT's link actually went away.
  // Announcing it here would claim an unlink that had not happened yet — and
  // for an account-level fact, this browser is not in a position to claim it at
  // all.
}

// «Привязать этот кошелёк» — the way out of the one state that cannot resolve
// itself. This browser holds a session for a wallet the account does not know
// about, and it was RESTORED rather than connected, so nothing published it.
// One press makes it deliberate, which is exactly the distinction the publish
// rule turns on — and it is what lets a player change their payout address
// without an operator.
function _gramLinkThisWallet() {
  const addr = typeof tcAddress === 'function' ? tcAddress() : null;
  if (!addr) { _gramMsg(t('tcNoLocalSessionMsg'), 'err'); return; }
  if (typeof netWalletLink !== 'function') { _gramMsg(t('serviceUnavailableToast'), 'err'); return; }
  netWalletLink(addr);
}

// Whether a wallet was connected the last time the row was drawn. Kept so the
// connect→disconnect edge can be told apart from a re-render, which is what
// decides whether the "отвязан" confirmation is honest.
let _gramWalletWasOn = false;

// Called by js/tonconnect.js whenever the wallet connect status changes —
// keeps the wallet tab (and any open deposit/withdraw modal) in sync without
// the player needing to close and reopen anything.
//
// `deliberate` is true only when the player just went through the connect modal
// on THIS device; a session the library restored out of this browser's storage
// arrives with it false. See js/tonconnect.js for why the two cannot be treated
// alike.
function _onTonConnectChange(deliberate) {
  const addr = typeof tcAddress === 'function' ? tcAddress() : null;
  // The «Кошелёк отвязан» confirmation moved to the server's walletState reply,
  // because with an account-level link that sentence is a claim about the
  // ACCOUNT and this callback only knows about the browser. What is left here
  // is the one case the server has nothing to say about: a device session that
  // went away with nothing linked to the account at all — a player who never
  // published one, or a server without migration 015.
  if (_gramWalletWasOn && !addr && !window._linkedWallet) _gramMsg(t('tcUnlinkConfirmToast'), 'ok');
  _gramWalletWasOn = !!addr;
  _walletPublishIfNeeded(addr, deliberate);
  _onWalletStateChange();
}

// ── when a device may speak for the ACCOUNT ─────────────────────────────────
// The whole of "newest wins" lives in this function, and the reason it is not
// simply "report whatever this device has" is that a device reports on every
// launch, not only when the player decides something.
//
// Two devices, two wallets: the player connects wallet B on the desktop, then
// opens the phone, whose library restores wallet A out of its own storage. If a
// restore could publish, merely OPENING THE APP would move the account's payout
// address back to a wallet the player had already replaced — silently, with the
// withdrawal form pre-filling it from then on. That is the exact failure the
// owner warned about: ending up withdrawing to an address you forgot about.
//
// So a restored session speaks only when the account has never had an address,
// and that case is the BACKFILL — the reason the owner's own phone, which has a
// wallet linked and a server that has never heard of it, fixes the desktop by
// being opened once rather than by the player re-linking anything.
//
// `_walletEverLinked` is why the backfill cannot undo an unlink: after
// «Отвязать» the account has no address but HAS been linked, so a restored
// session stays quiet and only a fresh connect (or «Привязать этот кошелёк»)
// speaks again.
function _walletPublishIfNeeded(addr, deliberate) {
  if (!addr) return;
  if (typeof netWalletLink !== 'function') {
    // The bundle lost js/network.js's wallet half: the wallet works on this
    // device and the account will never learn about it, which looks exactly
    // like the bug this whole change fixes.
    console.warn('[wallet] netWalletLink отсутствует — привязка никуда не уйдёт');
    if (typeof window.__reportClientError === 'function') {
      window.__reportClientError('walletLink', 'netWalletLink missing — address never reported');
    }
    return;
  }
  const linked = window._linkedWallet || null;
  if (addr === linked) return;                    // the account already knows
  if (!deliberate && (linked || window._walletEverLinked)) return;
  netWalletLink(addr);
}

// Everything that depends on which wallet the account is linked to, in one
// place: the panel row, the deposit sheet's send button and the withdrawal
// form's address. Called both when THIS DEVICE's session changes and when the
// SERVER says the account's did (js/network.js walletState), because either can
// change what any of the three should show — and before this existed only the
// first of the two could redraw anything.
function _onWalletStateChange() {
  _renderTonConnectRow();
  const depBtn = document.getElementById('ton-deposit-send-wrap');
  if (depBtn) _renderTonDepositSection();
  const wdAddr = document.getElementById('gram-wd-addr');
  // The ACCOUNT's address first. That is where this player's money is supposed
  // to go, it is the same on every device, and on a desktop with no signing
  // session it is the only address there is — which is the case that used to
  // leave the field empty and the player pasting by hand.
  const fill = window._linkedWallet || (typeof tcAddress === 'function' ? tcAddress() : null);
  if (wdAddr && fill && !wdAddr.value) wdAddr.value = fill;
  if (document.getElementById('ton-wd-connect-wrap')) _renderTonWithdrawConnectHint();
}

function _renderGramHistory() {
  const el = document.getElementById('gram-history-list');
  if (!el) return;
  if (!_gramTxList.length) {
    el.innerHTML = `<div class="gram-hint" style="text-align:center;padding:12px 0">${t('noTxYetHint')}</div>`;
    return;
  }
  // Per-row status the way Rewardix's deposit list does it: the row is TINTED
  // by its outcome — icon chip, amount and label together — instead of the
  // outcome being one 10px word in the corner that reads the same whether the
  // money arrived or the intent died. A row that is not going to pay out is
  // dimmed whole, so a list of six can be understood without reading it.
  el.innerHTML = _gramTxList.map(tx => {
    const isDeposit = tx.type === 'deposit';
    const st = _gramTxRowStatus(tx);
    const dir = isDeposit ? 'dep' : 'wd';
    const date = new Date(tx.createdAt).toLocaleString('ru-RU', { day:'2-digit', month:'2-digit', hour:'2-digit', minute:'2-digit' });
    // A deposit's amount is only real once the chain has been read: an intent
    // carries the MINIMUM as a placeholder, so printing it on a pending row
    // promised a figure the player had not sent. Shown for anything settled,
    // withheld while it is still a guess.
    const showAmt = st === 'ok' || !isDeposit || !!tx.usdt;
    return `<div class="gram-tx-row gram-tx-${st}">
      <div class="gram-tx-icon gram-tx-${dir}">${isDeposit ? _gramIconDeposit(15) : _gramIconWithdraw(14)}</div>
      <div class="gram-tx-info">
        <div class="gram-tx-type">${isDeposit ? t('depositTypeLbl') : t('withdrawTypeLbl')}</div>
        <div class="gram-tx-date">${date}${tx.memo ? ` · ${t('txMemoLbl')} ${_esc(tx.memo)}` : ''}${tx.usdt ? ` · ${_gramFmtAmount(tx.usdt)} USDT` : ''}</div>
      </div>
      <div class="gram-tx-right">
        ${showAmt ? `<div class="gram-tx-amount gram-tx-${dir}">${isDeposit ? '+' : '−'}${_gramFmtAmount(tx.amount)} GRAM</div>` : ''}
        <div class="gram-tx-status gram-st-${st}">${_gramTxStatusLabel(st)}</div>
      </div>
    </div>`;
  }).join('');
}

// The balance number is markup (whole part, dimmed fraction, unit), so it is
// re-rendered rather than assigned as text. Assigning textContent here is what
// the two callers below used to do, and it silently ate the "GRAM" unit the
// moment any transaction landed — the card went from "12.5 GRAM" to "12.5 "
// and stayed that way until the tab was reopened.
function _setGramBalanceText() {
  const bal = document.getElementById('gram-balance-val');
  if (!bal) return;
  const p = _gramSplitAmount(window._gramBalance || 0);
  bal.innerHTML = `<span class="gram-bal-whole">${p.whole}</span>${p.frac ? `<span class="gram-bal-frac">.${p.frac}</span>` : ''} <span class="gram-unit">GRAM</span>`;
}

function onGramHistory(txs) {
  _gramTxList = txs || [];
  _renderGramHistory();
}

function onGramTxCreated(tx) {
  _gramTxList.unshift(tx);
  _renderGramHistory();
  _setGramBalanceText();
}

function onGramTxUpdate(id, status) {
  // Not `t` for the predicate: `t` is the translation function, and shadowing
  // it inside a callback that lives next to a dozen `t('...')` calls is a trap
  // waiting for the next edit to this line.
  const tx = _gramTxList.find(x => x.id === id);
  if (tx) { tx.status = status; _renderGramHistory(); }
  _setGramBalanceText();
}

// ─────────────────────────────────────────────────────────
//  A DEPOSIT LANDED
// ─────────────────────────────────────────────────────────
// 'gramDepositCredited' is pushed by the server the moment the chain scanner
// matches a transfer to this player's intent and credits it (see
// server/db/repos/gram.js creditOnce). It is the ONLY moment the client can
// know the money moved — there is no polling and no "I paid" button any more —
// so everything about making that moment visible hangs off this one function.
//
// The credit can land in three different places and all three are handled:
//
//   • deposit modal open   → the modal flips to its success state
//   • wallet tab open      → a banner at the top of the tab, balance updated
//   • anywhere else        → a floating card, because the player is in the
//                            dungeon and will not see either of the above
//
// The last one is the one that is easy to leave out and the one that matters
// most: a player who sent TON from their phone's wallet app comes back to a
// game that is not on the wallet tab.
let _gramLastCredit = null;
let _gramCreditToastTimer = null;
// How long the floating confirmation stays. Longer than _marketToast's four
// seconds on purpose — this one carries a number the player will want to read
// twice, and it is dismissible before then.
const GRAM_CREDIT_TOAST_MS = 8000;

function onGramDepositCredited(data) {
  const d = data || {};
  if (typeof _usdtOnCredited === 'function') _usdtOnCredited(d);
  const amount = Number(d.amount) || 0;
  // The server sends the authoritative post-credit balance. Trusting it over a
  // local add keeps the card from ever showing a number the server disagrees
  // with; if it is absent for any reason, fall back to adding the delta rather
  // than leaving the balance stale.
  const balance = Number.isFinite(Number(d.balance)) && d.balance != null
    ? Number(d.balance)
    : (window._gramBalance || 0) + amount;
  window._gramBalance = balance;
  if (typeof player !== 'undefined' && player) player.gramBalance = balance;

  _gramLastCredit = {
    amount, balance,
    memo: d.memo ? String(d.memo) : '',
    txHash: d.txHash ? String(d.txHash) : '',
    at: d.at || Date.now(),
  };

  // Patch the matching history row in place so the list is right in this
  // frame, then ask the server for the real one. Without the local patch the
  // row the player is staring at keeps saying "Ожидание" for a whole round
  // trip after the success card has told them it arrived.
  const row = _gramLastCredit.memo && _gramTxList.find(x => x.memo === _gramLastCredit.memo);
  if (row) { row.status = 'confirmed'; row.amount = amount; row.txHash = _gramLastCredit.txHash; }
  else {
    _gramTxList.unshift({
      id: 'credit-' + _gramLastCredit.at, type: 'deposit', amount,
      status: 'confirmed', memo: _gramLastCredit.memo,
      txHash: _gramLastCredit.txHash, createdAt: _gramLastCredit.at,
    });
  }
  if (typeof netGramHistory === 'function' && typeof netIsLive === 'function' && netIsLive()) netGramHistory();

  // The same cue a good drop makes. Wrapped because the audio graph is built
  // lazily and can be missing entirely (muted, no user gesture yet) — a cue
  // that throws must never be what stops the confirmation being drawn.
  if (typeof Sound !== 'undefined' && Sound && typeof Sound.loot === 'function') {
    try { Sound.loot(); } catch (e) { console.warn('[wallet] credit cue failed:', e); }
  }

  // Whatever the sheet was waiting for, the waiting is over. Cleared before
  // anything is drawn so the slow timer cannot fire afterwards and rewrite a
  // success panel into «зачисление задерживается».
  _gramSentPending = null;
  clearTimeout(_gramSlowTimer);

  const modalOpen = !!document.getElementById('gram-dep-code');
  if (modalOpen) {
    _setGramDepositState('credited');
  } else {
    // The tab, if it happens to be the one on screen, and the floating card
    // either way — the tab render alone is invisible to a player in the world.
    _gramCreditToast(_gramLastCredit);
  }
  if (activeTab === 5 && window._profileTab === 'wallet') {
    _setGramBalanceText();
    _renderGramCreditBanner();
    _renderGramHistory();
  }
}

// The in-tab banner. Rendered from _gramLastCredit rather than from the event,
// so opening the wallet tab minutes later still shows what landed — a credit
// that happened while the player was in the dungeon is not a thing they should
// have to reconstruct from the history list.
function _renderGramCreditBanner() {
  const el = document.getElementById('gram-credit-banner');
  if (!el) return;
  if (!_gramLastCredit) { el.innerHTML = ''; return; }
  const c = _gramLastCredit;
  // The CARD closes it, not only the cross. This banner carries no action
  // of its own — the balance it names is on the card above it and the row
  // it names is in the list below — so every tap on it means the same
  // thing, and a person who has read a message taps the message.
  el.innerHTML = `<div class="gram-credit-card" onclick="_gramDismissCredit()">
    <span class="gram-credit-chip">${_gramIconCheck(24)}</span>
    <div class="gram-credit-txt">
      <div class="gram-credit-title">${t('depositCreditedTitle')}</div>
      <div class="gram-credit-amount">${tVars('depositCreditedAmountFmt', { n: _gramFmtAmount(c.amount) })}</div>
      <div class="gram-credit-sub">${tVars('depositNewBalanceFmt', { n: _gramFmtAmount(c.balance) })}</div>
    </div>
    <button class="gram-credit-close" onclick="event.stopPropagation();_gramDismissCredit()" aria-label="${_escAttr(t('closeLbl'))}">✕</button>
  </div>`;
}

// Every surface at once, because they are one message. Dismissing the toast
// and then finding the same words waiting in the wallet tab — behind a
// 24×24 dot — is what «на що не тикай, воно не закривалось» was.
// Escape closes it too. The owner plays on a desktop as well as a phone,
// and a sheet tall enough to fill the viewport leaves no overlay to click
// beside it. Registered once, at load, next to nothing else that listens
// for this key (index.html closes the chat on Escape; the two cannot both
// be the topmost thing on screen).
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (document.getElementById('gram-modal-wrap')) { closeGramModal(); return; }
  if (document.getElementById('gram-credit-toast') || document.querySelector('.gram-credit-card')) {
    _gramDismissCredit();
  }
});
function _gramDismissCredit() {
  _gramLastCredit = null;
  clearTimeout(_gramCreditToastTimer);
  const toast = document.getElementById('gram-credit-toast');
  if (toast) toast.remove();
  _renderGramCreditBanner();
}

// The floating confirmation, for a credit that lands while the player is
// anywhere but this tab. Built here rather than reusing _marketToast because
// that one is a single line of text with pointer-events off — it cannot carry
// the amount, the new balance, or a way to go and look at them.
function _gramCreditToast(c) {
  const old = document.getElementById('gram-credit-toast');
  if (old) old.remove();
  clearTimeout(_gramCreditToastTimer);
  const el = document.createElement('div');
  el.id = 'gram-credit-toast';
  el.className = 'gram-credit-toast';
  el.innerHTML = `<span class="gram-credit-chip">${_gramIconCheck(22)}</span>
    <div class="gram-credit-txt">
      <div class="gram-credit-title">${t('depositCreditedTitle')}</div>
      <div class="gram-credit-amount">${tVars('depositCreditedAmountFmt', { n: _gramFmtAmount(c.amount) })}</div>
      <div class="gram-credit-sub">${tVars('depositNewBalanceFmt', { n: _gramFmtAmount(c.balance) })}</div>
    </div>
    <button class="gram-credit-x" aria-label="${_escAttr(t('closeLbl'))}">✕</button>`;
  // The GRAM mark used to sit here. It was decoration, and the owner was
  // holding a card with NO way to dismiss it: the only handler on the whole
  // toast navigated. Tapping to get rid of a message and being moved to
  // another tab instead reads as the message following you.
  el.querySelector('.gram-credit-x').onclick = (ev) => {
    ev.stopPropagation();
    _gramDismissCredit();
  };
  // The body still opens the wallet — that is the useful thing to do with a
  // credit — and now it is a choice rather than the only outcome.
  el.onclick = () => {
    el.remove();
    clearTimeout(_gramCreditToastTimer);
    if (typeof setTab === 'function') { setTab(5); switchProfileTab('wallet'); }
  };
  document.body.appendChild(el);
  _gramCreditToastTimer = setTimeout(() => el.remove(), GRAM_CREDIT_TOAST_MS);
}

// ── Deposit modal ─────────────────────────────────────────
// The code comes from the SERVER and from nowhere else. The modal opens with a
// loading state where the code goes and fills it in when 'gramDepositIntent'
// arrives (see _initGramHandlers, js/network.js).
//
// What this replaces computed the memo right here:
//
//     const memo = (player && player.telegramId) ? player.telegramId
//                  : (netUsername || String(Date.now()));
//
// Nothing in this bundle ever sets player.telegramId, so it was always the
// second branch — the player's USERNAME, which is drawn above their head in
// the world. The server has always minted its own LBT-xxxxxxxxxxxx and matched
// on that, so every transfer sent with the shown comment matched nothing and
// landed in unmatched_deposits for an admin to place by hand.
//
// There is deliberately NO fallback any more, not even a "temporary" one. A
// locally invented memo is money sent to a comment nothing will match, so
// showing no code at all — and saying so — is strictly better than showing one.
let _gramDepositState = 'idle';       // idle | loading | ready | error | sent | slow | credited
let _gramDepositTimer = null;
// How long the modal waits before calling the request lost. Longer than any
// healthy round trip and shorter than a player's patience.
const GRAM_DEPOSIT_WAIT_MS = 15000;

// ── the code's deadline, somewhere it can actually be seen ───────────────
// It used to be the LAST line of the sheet: 11px, #5c5344 on #16120a — the
// dimmest thing on the panel — printed under the minimum and under the
// «ничего не потеряется» note, 49px from the bottom edge of a 915px phone
// and below the fold on anything shorter. Measured in a real browser at
// 390×844 before it moved, not guessed at.
//
// It now sits directly under the code it belongs to, and it counts down. An
// hour on its own answers nothing: a Mini App covers the phone's clock, so
// «до 17:50» makes the player go and find out what time it is before the
// line means anything.
//
// Honest about what expiry is here. server/db/repos/gram.js keeps ONE open
// intent per player and refreshes expires_at on every open — the column is
// display only, the scanner matches on created_at against a seven-day
// grace and never reads it. So a transfer already sent still credits after
// this reaches zero, and refreshing returns the SAME memo with a new
// window. The expired panel says exactly that rather than implying the
// money went somewhere.
let _gramCodeUntil = null;      // ms epoch of the deadline on screen, or null
let _gramCodeTimer = null;

function _gramStopDeadline() {
  clearInterval(_gramCodeTimer);
  _gramCodeTimer = null;
}

// «до 17:50» when the deadline is today — a thirty-minute window almost
// always is — and the date as well when it is not, so a code minted at 23:55
// cannot read as one that expired eleven hours ago. ru-RU for the same
// reason every other date in this file uses it: 24-hour and unambiguous,
// where the browser's own locale would hand some players 5:50 PM.
function _gramClockText(ms) {
  const d = new Date(ms);
  const hm = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const now = new Date();
  const sameDay = d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
  if (sameDay) return hm;
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit' }) + ', ' + hm;
}

// One tick draws, and decides whether there will be another. Bound to the
// ELEMENT rather than to the modal: if the node is gone — a redraw into
// another state, a closed sheet, a reopened panel — the ticker stops itself
// instead of writing once a second into something nobody is looking at.
function _gramRenderDeadline() {
  const el = document.getElementById('gram-dep-deadline');
  if (!el || !_gramCodeUntil) { _gramStopDeadline(); return; }
  const left = _gramCodeUntil - Date.now();
  if (left > 0) {
    const total = Math.round(left / 1000);
    const mmss = Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
    el.className = 'gram-dep-deadline';
    el.innerHTML = '<span class="gram-dep-deadline-ico">' + _gramIconClock(19) + '</span>'
      + '<div class="gram-dep-deadline-txt">'
      +   '<div class="gram-dep-deadline-main">'
      +     tVars('depositCodeValidUntilFmt', { n: _gramClockText(_gramCodeUntil) })
      +   '</div>'
      +   '<div class="gram-dep-deadline-left">'
      +     tVars('depositCodeLeftFmt', { n: mmss })
      +   '</div>'
      + '</div>';
    return;
  }
  _gramStopDeadline();
  el.className = 'gram-dep-deadline gram-dep-deadline-out';
  el.innerHTML = '<span class="gram-dep-deadline-ico">' + _gramIconClock(19) + '</span>'
    + '<div class="gram-dep-deadline-txt">'
    +   '<div class="gram-dep-deadline-main">' + t('depositCodeExpiredTitle') + '</div>'
    +   '<div class="gram-dep-deadline-left">' + t('depositCodeExpiredDesc') + '</div>'
    +   '<button class="gram-dep-refresh" onclick="_requestGramDepositCode()">'
    +     t('depositCodeRefreshBtn') + '</button>'
    + '</div>';
}

function _gramStartDeadline(iso) {
  _gramStopDeadline();
  const at = iso ? new Date(iso).getTime() : NaN;
  _gramCodeUntil = Number.isFinite(at) ? at : null;
  const el = document.getElementById('gram-dep-deadline');
  // No deadline from the server is not an excuse to invent one. The block
  // stays empty and the code stays usable — expires_at is display only.
  if (!_gramCodeUntil) { if (el) el.innerHTML = ''; return; }
  _gramRenderDeadline();
  _gramCodeTimer = setInterval(_gramRenderDeadline, 1000);
}

// ── what the player is waiting on, between signing and crediting ────────────
// Held outside the DOM because the DOM is the thing that goes away: the player
// leaves for their wallet app and comes back, and the amount and the code have
// to still be there to redraw the waiting panel with.
let _gramSentPending = null;          // { amount, memo } while a transfer is in flight
let _gramSlowTimer = null;

// When a spinner stops being honest. The chain confirms in seconds, the trace
// then has to settle (server/ton.js refuses an in_progress event, because its
// id is provisional), and only then does the scanner see it — it runs every
// 15s (DEPOSIT_SCAN_MS, server/workers.js). A healthy credit is under a minute
// and a slow one is a couple; past three, something is different from the
// happy path and saying nothing about it is the bug.
//
// It does NOT mean the money is lost, and the panel it switches to says so:
// the intent stays matchable for INTENT_GRACE_MS — seven days — so a transfer
// found on day three still credits. The state exists to stop a spinner
// claiming "any second now" for an hour.
const GRAM_DEPOSIT_SLOW_MS = 180 * 1000;

function openGramDepositModal() {
  const html = `
    <div id="gram-modal-overlay" onclick="closeGramModal()" style="position:fixed;inset:0;z-index:400;background:rgba(0,0,0,.75);backdrop-filter:blur(4px);display:flex;align-items:flex-end;justify-content:center;">
      <div class="gram-sheet" onclick="event.stopPropagation()">
        <div class="gram-sheet-hdr">
          <span class="gram-sheet-ico gram-sheet-ico-dep">${_gramIconDeposit(17)}</span>
          <div class="gram-sheet-title">${t('depositModalTitle')}</div>
          <button class="gram-sheet-close" onclick="closeGramModal()" aria-label="✕">✕</button>
        </div>

        <!-- The amount field and the one-tap wallet button are only useful
             before the transfer leaves; once the deposit credits they are
             replaced wholesale by the success state, so they live in a wrapper
             _setGramDepositState can hide in one move. -->
        <div id="gram-dep-form">
          <div style="margin-bottom:10px">
            <div class="gram-hint" style="margin-bottom:6px">${t('transferAmountHint')}</div>
            <!-- No floor until the server names one. It used to say min="1"
                 while the server's real minimum is 0.05 TON, so the browser
                 refused a legitimate small top-up before anything was sent. -->
            <input id="gram-dep-amount" type="number" min="0" step="0.01" placeholder="${t('enterGramAmountPlaceholder')}" class="gram-input" style="width:100%;box-sizing:border-box" oninput="_renderTonDepositSection()">
          </div>

          <div id="ton-deposit-send-wrap" style="margin-bottom:6px"></div>
        </div>

        <!-- Address, code, expiry and the warning all live in here together,
             because they are one thing: they are only true once the server has
             issued the code. Showing the address on its own while the code is
             still loading (or failed) is an invitation to pay without one, and
             a payment with no comment is another unmatched_deposits row.
             The credited state replaces this block too — the code is spent. -->
        <div id="gram-dep-code"></div>

        <div id="gram-modal-msg" class="gram-msg" style="display:none;margin-top:10px"></div>
      </div>
    </div>`;
  const div = document.createElement('div');
  div.id = 'gram-modal-wrap';
  div.innerHTML = html;
  document.body.appendChild(div);
  // Cleared, never carried over from the last open. A stale memo from a
  // previous session is exactly as unmatched as an invented one.
  window._gramDepositMemo = null;
  _requestGramDepositCode();
}

// ── asking the server for this player's code ────────────────────────────────
// The timeout is not decoration. _emitWhenAuthed drops the emit after its
// retries if the socket never comes back, and the rate limiter can refuse the
// packet outright — both leave the modal waiting on a reply that is never
// coming. Without this the player watches a spinner forever and reads it as a
// broken game; with it they get the reason and a button that tries again.
function _requestGramDepositCode() {
  if (typeof netGramDepositIntent !== 'function') {
    _setGramDepositState('error', t('serviceUnavailableToast'));
    return;
  }
  _setGramDepositState('loading');
  clearTimeout(_gramDepositTimer);
  _gramDepositTimer = setTimeout(() => {
    _gramDepositFailed(t('depositCodeTimeoutMsg'));
  }, GRAM_DEPOSIT_WAIT_MS);
  netGramDepositIntent();
}

// The server answered. This is the ONLY writer of window._gramDepositMemo —
// both ways of paying read it from here, so the copy-paste box and the wallet
// button cannot end up carrying different comments.
function onGramDepositIntent({ memo, address, minAmount, expiresAt }) {
  clearTimeout(_gramDepositTimer);
  // A code with no address is not payable, and neither is an address with no
  // code. Refusing the pair rather than rendering half of it keeps the modal
  // from ever showing something that looks like instructions and is not.
  if (!memo || !address) { _gramDepositFailed(t('depositCodeErrorMsg')); return; }
  window._gramDepositMemo = memo;
  // The wallet button sends to THIS address, not to the one authOk handed the
  // client at login: both halves of the modal must carry the same destination
  // and the same comment, and this is the pair the server just validated.
  window._gramDepositAddress = address;
  window._gramDepositMin = Number(minAmount) > 0 ? Number(minAmount) : null;
  _setGramDepositState('ready', null, { memo, address, expiresAt });
}

// A refusal, a timeout, or a reply that made no sense. Returns true when it
// actually belonged to a deposit modal that was waiting — js/network.js's
// gramError handler uses that to decide whether the message still needs to go
// to the wallet panel behind the modal.
function _gramDepositFailed(msg) {
  if (_gramDepositState !== 'loading') return false;
  clearTimeout(_gramDepositTimer);
  window._gramDepositMemo = null;
  window._gramDepositAddress = null;
  _setGramDepositState('error', msg || t('depositCodeErrorMsg'));
  return true;
}

// Everything about the modal that depends on whether a code has arrived — and,
// now, on whether the money has — in one place: the code block, the amount
// field's minimum, the wallet button, and the success state that replaces all
// of them.
//
// There is no "I paid" button any more. It never did anything: the intent that
// makes a transfer creditable is minted when this modal OPENS, and the chain
// scanner credits it on its own. What the button actually did was teach the
// player that their tap was the thing that moved the money — so a chain that
// took two minutes read as a button that had not worked, and pressing it again
// looked like the fix. The modal now watches instead, and says so.
function _setGramDepositState(state, msg, intent) {
  _gramDepositState = state;
  const el = document.getElementById('gram-dep-code');
  if (!el) { _gramDepositState = 'idle'; return; }
  const form = document.getElementById('gram-dep-form');
  // The deadline belongs to the code, and every branch below either redraws
  // it or replaces it wholesale. Stopping the ticker here — once, for all of
  // them — is what keeps an interval from outliving its element.
  _gramStopDeadline();

  if (state === 'loading') {
    el.innerHTML = `<div class="gram-dep-panel gram-dep-panel-center">
      <span class="gram-spinner"></span>
      <div class="gram-dep-panel-sub">${t('depositCodeLoadingLbl')}</div>
    </div>`;
  } else if (state === 'error') {
    el.innerHTML = `<div class="gram-warn" style="margin-top:6px">${_esc(msg || t('depositCodeErrorMsg'))}</div>
      <button class="gram-btn" style="width:100%;padding:12px;margin-top:10px;background:rgba(209,204,197,.06);border:1px solid rgba(209,204,197,.15);color:#d1ccc5" onclick="_requestGramDepositCode()">${t('depositRetryBtn')}</button>`;
  } else if (state === 'sent' || state === 'slow') {
    // ── signed, not yet credited ──────────────────────────────────────────
    // The gap the owner was pointing at. This used to be closeGramModal():
    // the player picked an amount, paid from their wallet, came back to the
    // Mini App — and the sheet was gone, which after sending real money reads
    // as "it failed". The sheet stays and says what it is doing instead.
    //
    // The form goes, for the same reason it goes on 'credited': a transfer
    // against this code is already in flight, and a second one signed while
    // the first is confirming is a genuine double payment (tcSendDeposit
    // refuses it for five minutes, but an offer the player has to be refused
    // is worse than no offer).
    const p = _gramSentPending || { amount: 0, memo: window._gramDepositMemo || '' };
    if (form) form.style.display = 'none';
    const slow = state === 'slow';
    el.innerHTML = `<div class="gram-dep-panel gram-dep-panel-center gram-dep-wait${slow ? ' gram-dep-wait-slow' : ''}">
      <span class="gram-wait-chip${slow ? ' gram-wait-chip-slow' : ''}">${slow ? _gramIconClock(28) : '<span class="gram-spinner"></span>'}</span>
      <div class="gram-dep-ok-title">${slow ? t('depositSlowTitle') : t('depositSentTitle')}</div>
      <div class="gram-dep-sent-amount">${tVars('depositSentAmountFmt', { n: _gramFmtAmount(p.amount) })}</div>
      ${p.memo ? `<div class="gram-dep-sent-memo">${tVars('depositSentCodeFmt', { n: _esc(p.memo) })}</div>` : ''}
      <div class="gram-dep-panel-sub">${slow ? t('depositSlowDesc') : t('depositSentDesc')}</div>
      <div class="gram-hint" style="margin-top:10px;line-height:1.5">${slow ? t('depositSlowNote') : t('depositSafeNote')}</div>
      <button class="gram-btn" style="width:100%;padding:13px;margin-top:14px;background:rgba(209,204,197,.06);border:1px solid rgba(209,204,197,.15);color:#d1ccc5" onclick="closeGramModal()">${t('depositDoneBtn')}</button>
    </div>`;
  } else if (state === 'credited') {
    // The moment the whole redesign exists for. The form and the code are gone
    // — that code is spent, and leaving it on screen invites a second transfer
    // against an intent that is already closed.
    const c = _gramLastCredit || { amount: 0, balance: window._gramBalance || 0, txHash: '' };
    if (form) form.style.display = 'none';
    el.innerHTML = `<div class="gram-dep-panel gram-dep-panel-center gram-dep-ok">
      <span class="gram-credit-chip gram-credit-chip-lg">${_gramIconCheck(30)}</span>
      <div class="gram-dep-ok-title">${t('depositCreditedTitle')}</div>
      <div class="gram-dep-ok-amount">${tVars('depositCreditedAmountFmt', { n: _gramFmtAmount(c.amount) })}</div>
      <div class="gram-dep-panel-sub">${tVars('depositNewBalanceFmt', { n: _gramFmtAmount(c.balance) })}</div>
      ${c.txHash ? `<div class="gram-dep-ok-hash">${t('depositTxHashLbl')} ${_esc(_shortenTonAddr(c.txHash))}</div>` : ''}
      <button class="gram-btn gram-btn-green" style="width:100%;padding:13px;margin-top:14px" onclick="closeGramModal()">${t('depositDoneBtn')}</button>
      <button class="gram-dep-again" onclick="_gramDepositAgain()">${t('depositAnotherBtn')}</button>
    </div>`;
  } else {
    const min = window._gramDepositMin;
    if (form) form.style.display = '';
    el.innerHTML = `
      ${_gramCopyRow(t('transferToWalletHint'), 'gram-addr-val', _esc(intent.address))}
      ${_gramCopyRow(t('memoRequiredHint'), 'gram-memo-val', _esc(intent.memo), 'code')}

      <!-- Filled by _gramStartDeadline below, and rewritten every second
           after that. Rendered empty here rather than with the first frame
           of the countdown baked in, so there is exactly one function that
           decides what this block says. -->
      <div class="gram-dep-deadline" id="gram-dep-deadline"></div>

      <div class="gram-warn">${t('memoWarnHint')}</div>

      <!-- The watching state, ported from Rewardix's DepositSheet. Nothing is
           ever lost while we wait — the scanner's watermark holds through an
           API outage and credits everything once it recovers — and the panel
           has to SAY so, or a slow confirmation reads as "my money vanished".
           It also says the window can be closed, because the credit arrives on
           a socket push that does not care whether anyone is looking. -->
      <div class="gram-dep-watch">
        <span class="gram-spinner gram-spinner-sm"></span>
        <div>
          <div class="gram-dep-watch-title">${t('depositWatchingTitle')}</div>
          <div class="gram-dep-watch-sub">${t('depositWatchingDesc')}</div>
        </div>
      </div>
      <div class="gram-hint" style="margin-top:8px">${t('depositSafeNote')}</div>
      ${min ? `<div class="gram-hint" style="margin-top:4px">${tVars('depositMinAmountFmt', { n: min })}</div>` : ''}`;
    // After the innerHTML above, because that is the write that creates the
    // node this ticks into.
    _gramStartDeadline(intent && intent.expiresAt);
    // The server's floor, on the field, now that it is known.
    const amt = document.getElementById('gram-dep-amount');
    if (amt && min) amt.min = String(min);
  }

  // Never while a transfer is settled or in flight: the wallet button sends
  // against a code that has just been spent, or one that is already carrying
  // money through the chain.
  if (state !== 'credited' && state !== 'sent' && state !== 'slow') _renderTonDepositSection();
}

// ── the transfer left the wallet ────────────────────────────────────────────
// Called by _tcDepositSend the moment TON Connect says the player approved and
// signed. It is NOT a credit — the money is on the chain and the scanner has
// not seen it yet — so everything this puts on screen has to be about waiting.
//
// Survives the trip to the wallet app for the plain reason that nothing tears
// it down any more: the modal is a node under document.body, the visibility
// handlers in js/game.js and js/network.js resync the world and the socket
// without touching it, and this function no longer closes it.
function _gramDepositSent(amount, memo) {
  _gramSentPending = { amount, memo: memo || window._gramDepositMemo || '' };
  clearTimeout(_gramSlowTimer);
  _gramSlowTimer = setTimeout(() => {
    // Only from 'sent'. A credit that landed meanwhile has already moved the
    // panel on, and rewriting it back to "задерживается" over money that
    // arrived is the one wrong answer a player will act on.
    if (_gramDepositState !== 'sent') return;
    console.info('[wallet] deposit not credited after ' + (GRAM_DEPOSIT_SLOW_MS / 1000) + 's, memo ' + _gramSentPending?.memo);
    _setGramDepositState('slow');
  }, GRAM_DEPOSIT_SLOW_MS);
  // The sheet can genuinely be gone — the overlay closes on a tap outside, and
  // the wallet's own modal sat on top of it for as long as the player took.
  // Then there is nowhere to draw the waiting state, and a confirmation the
  // player never sees is money sent into silence.
  if (!document.getElementById('gram-dep-code')) {
    _gramMsg(t('tcTxSentToast'), 'ok');
    return;
  }
  _setGramDepositState('sent');
}

// "Пополнить ещё" from the success state. A fresh code, not the spent one —
// the server's intent is closed the moment it credits, so reusing the memo on
// screen would produce a transfer that lands in unmatched_deposits.
function _gramDepositAgain() {
  window._gramDepositMemo = null;
  window._gramDepositAddress = null;
  window._gramDepositMin = null;
  _gramLastCredit = null;
  // The previous transfer is finished with. Leaving its amount and code behind
  // would let the slow timer fire into a panel about a deposit that already
  // credited.
  _gramSentPending = null;
  clearTimeout(_gramSlowTimer);
  const amt = document.getElementById('gram-dep-amount');
  if (amt) amt.value = '';
  _requestGramDepositCode();
}

// Fills #ton-deposit-send-wrap inside the (currently open) deposit modal:
// a connect prompt if no wallet is linked yet, or a one-tap "send from
// wallet" button that fires an actual on-chain transfer once one is. The
// manual copy-paste address/memo boxes below stay available either way —
// TON Connect only makes *sending* easier.
//
// It is gated on the same code the copy-paste box shows, and that is the whole
// point of the gate: this button builds the on-chain comment cell itself
// (tcSendDeposit, js/tonconnect.js), so a version of it that could fire before
// the code arrived would send a real transfer with an empty comment — money on
// the chain that nothing can trace back to an account. Both ways of paying
// carry the server's code or neither of them works.
function _renderTonDepositSection() {
  const el = document.getElementById('ton-deposit-send-wrap');
  if (!el) return;
  if (!window._gramDepositMemo) { el.innerHTML = ''; return; }
  // tcAddress() and NOT the linked address, deliberately. Sending needs a
  // signature, and only this browser's TON Connect session can produce one —
  // a linked address says where this account's money goes, not that anything
  // here can move it.
  const addr = typeof tcAddress === 'function' ? tcAddress() : null;
  if (!addr) {
    // A player who has just read «Кошелёк привязан» two rows up and is then
    // offered a bare «Подключить кошелёк» concludes the button is broken. The
    // prompt names the DEVICE when there is an account-level link to contrast
    // it with.
    const linked = window._linkedWallet || null;
    const why = linked
      ? `<div class="gram-hint" style="text-align:center;margin-bottom:8px">${t('tcNoSessionHere')}</div>`
      : '';
    el.innerHTML = why + `<button class="gram-btn" style="width:100%;padding:12px;background:rgba(209,204,197,.06);border:1px solid rgba(209,204,197,.15);color:#d1ccc5;margin-bottom:10px" onclick="tcConnect()">${linked ? t('tcConnectHereBtn') : t('tcConnectBtn')}</button>
      <div class="gram-hint" style="text-align:center;margin-bottom:10px">${t('tcOrManualHint')}</div>`;
    return;
  }
  // An empty field used to render "Отправить 0 GRAM из кошелька" on a live
  // button — an offer to send nothing, which _tcDepositSend then refuses. The
  // button now asks for the amount instead, and is disabled until there is one
  // worth sending, so the refusal is prevented rather than reported.
  const raw = document.getElementById('gram-dep-amount')?.value || '';
  const value = parseFloat(raw);
  const min = window._gramDepositMin || 0;
  const ready = Number.isFinite(value) && value > 0 && value >= min;
  el.innerHTML = `<button id="ton-deposit-send-btn" class="gram-btn gram-btn-green" style="width:100%;padding:13px;margin-bottom:10px${ready ? '' : ';opacity:.45'}" ${ready ? '' : 'disabled '}onclick="_tcDepositSend()">${ready ? tVars('tcSendFromWalletFmt', { n: _gramFmtAmount(value) }) : t('enterGramAmountPlaceholder')}</button>
    <div class="gram-hint" style="text-align:center;margin-bottom:10px">${t('tcOrManualHint')}</div>`;
}

// Sends the entered amount as a real on-chain transfer from the connected
// wallet, carrying the server's code as the on-chain comment — the same code
// the copy-paste box shows. Nothing is registered afterwards: the intent that
// makes this transfer creditable already exists (it is what issued the code),
// and emitting anything here would mint a SECOND one.
async function _tcDepositSend() {
  const memo = window._gramDepositMemo;
  const wallet = window._gramDepositAddress;
  // Belt and braces with the render gate above: this is the last line before a
  // real transfer leaves a real wallet, and a transfer with no comment cannot
  // be matched to anyone afterwards.
  if (!memo || !wallet) { _gramModalMsg(t('depositCodeWaitToast'), 'err'); return; }
  // ── this device cannot sign ──────────────────────────────────────────────
  // The render above hides the button when there is no session, and that is
  // not enough. The sheet stays open across a round trip to the wallet app, a
  // session can be dropped while it is open, and tcSendDeposit's own throw
  // arrives here as the generic «Не удалось отправить транзакцию» — telling a
  // player their transfer failed when nothing was ever attempted, and naming
  // no way to fix it.
  //
  // A LINKED ADDRESS IS NOT A SESSION. On the desktop the account can be
  // linked, the card correctly says so, and this browser still cannot move a
  // single nanoton — so the refusal names the device, and the panel is redrawn
  // with the connect prompt the player can actually act on.
  const local = typeof tcAddress === 'function' ? tcAddress() : null;
  if (!local) {
    _gramModalMsg(t('tcNoLocalSessionMsg'), 'err');
    // Into player_logs as `client:tcDepositSend`, the same reporter every other
    // client-side failure uses. A refusal that only ever existed as a toast is
    // a refusal nobody can count, and how often a player reaches the send
    // button with no session is the only way to find out whether the card is
    // still lying somewhere.
    if (typeof window.__reportClientError === 'function') {
      window.__reportClientError('tcDepositSend', 'send refused: no TON Connect session on this device');
    }
    _renderTonDepositSection();
    return;
  }
  const min = window._gramDepositMin || 0;
  const amount = parseFloat(document.getElementById('gram-dep-amount')?.value);
  if (!amount || amount < min) {
    _gramModalMsg(min ? tVars('depositMinAmountFmt', { n: min }) : t('tcEnterAmountFirstToast'), 'err');
    return;
  }
  if (typeof tcSendDeposit !== 'function') { _gramModalMsg(t('serviceUnavailableToast'), 'err'); return; }
  const btn = document.getElementById('ton-deposit-send-btn');
  if (btn) { btn.disabled = true; btn.textContent = t('tcSendingLbl'); }
  try {
    await tcSendDeposit(wallet, amount, memo);
    // The sheet STAYS. It used to close here, and that single line is what the
    // player was reporting: paying from the wallet backgrounds the Mini App,
    // sendTransaction resolves the moment they approve, and the first thing
    // they saw on coming back was the sheet folding away. Nothing had failed
    // and nothing said so.
    _gramDepositSent(amount, memo);
  } catch (e) {
    _gramModalMsg(t('tcTxErrorToast'), 'err');
    console.warn('[wallet] deposit send failed:', e);
    if (btn) { btn.disabled = false; _renderTonDepositSection(); }
  }
}

// gramDepositConfirm() — the "Я оплатил" handler — is GONE, along with the
// button. It had already stopped being a request (the record is minted when
// the modal opens, and the chain scanner credits it), so all it did was close
// the modal on a claim only the player could make. Its real cost was what it
// taught: that the tap was what moved the money. A player whose transfer was
// still confirming pressed it, saw nothing change, and pressed it again.
// The modal watches for 'gramDepositCredited' instead — see
// onGramDepositCredited and the 'credited' branch of _setGramDepositState.

// ── Withdraw modal ────────────────────────────────────────
// Mirrors the server's own gate (gramWithdrawRequest, server/index.js), which
// refuses below this level and is what actually enforces it. Said here, on the
// press, because the refusal used to arrive only after the player had opened
// the form, typed an amount and pasted a wallet address — the one moment they
// had already decided the withdrawal was going to happen.
const GRAM_WITHDRAW_VIP_MIN = 3;

function openGramWithdrawModal() {
  const vip = (window._vipData && window._vipData.level) || 0;
  if (vip < GRAM_WITHDRAW_VIP_MIN) {
    _gramMsg(tVars('withdrawVipRequiredFmt', { n: GRAM_WITHDRAW_VIP_MIN }), 'err');
    return;
  }
  const balance = window._gramBalance || 0;
  const html = `
    <div id="gram-modal-overlay" onclick="closeGramModal()" style="position:fixed;inset:0;z-index:400;background:rgba(0,0,0,.75);backdrop-filter:blur(4px);display:flex;align-items:flex-end;justify-content:center;">
      <div onclick="event.stopPropagation()" style="width:100%;max-width:500px;background:#16120a;border-radius:18px 18px 0 0;border-top:1px solid rgba(209,204,197,.1);padding:22px 20px 36px;">
        <div style="display:flex;align-items:center;margin-bottom:18px">
          <div style="font-size:16px;font-weight:800;color:#e5a546">${t('withdrawModalTitle')}</div>
          <button onclick="closeGramModal()" style="margin-left:auto;width:28px;height:28px;border:none;border-radius:50%;background:rgba(209,204,197,.08);color:#968a7a;cursor:pointer">✕</button>
        </div>

        <div style="background:rgba(229,165,70,0.08);border:1px solid rgba(229,165,70,0.2);border-radius:10px;padding:10px 14px;margin-bottom:16px;font-size:13px;color:#ba9865">
          ${tVars('availableFeeFmt', { bal: `<b>${balance.toFixed(7)}</b>` })}
        </div>

        <div style="margin-bottom:12px">
          <div class="gram-hint" style="margin-bottom:6px">${tVars('withdrawAmountHint', { n: GRAM_MIN_WITHDRAW })}</div>
          <input id="gram-wd-amount" type="number" min="${GRAM_MIN_WITHDRAW}" step="0.01" placeholder="${t('gramAmountPlaceholder')}" class="gram-input" style="width:100%;box-sizing:border-box" oninput="_updateWdPreview()">
        </div>
        <div id="gram-wd-preview" style="font-size:12px;color:#a3957c;margin:-6px 0 12px;padding:0 2px"></div>

        <div style="margin-bottom:16px">
          <div class="gram-hint" style="margin-bottom:6px">${t('tonAddrHint')}</div>
          <input id="gram-wd-addr" type="text" placeholder="UQ..." class="gram-input gram-input-addr" style="width:100%;box-sizing:border-box">
          <div id="ton-wd-connect-wrap" style="margin-top:8px"></div>
        </div>

        <button class="gram-btn gram-btn-orange" style="width:100%;padding:14px;font-size:15px" onclick="gramWithdrawConfirm()">
          ${t('submitWithdrawBtn')}
        </button>
        <div id="gram-modal-msg" class="gram-msg" style="display:none;margin-top:10px"></div>
      </div>
    </div>`;
  const div = document.createElement('div');
  div.id = 'gram-modal-wrap';
  div.innerHTML = html;
  document.body.appendChild(div);
  // The ACCOUNT's wallet first, and this is the half of the bug the player
  // notices second: on the desktop this field used to open empty, because the
  // only address the client had was a TON Connect session that lived in the
  // phone's localStorage. It is the same address on every device now.
  const connectedAddr = window._linkedWallet || (typeof tcAddress === 'function' ? tcAddress() : null);
  if (connectedAddr) document.getElementById('gram-wd-addr').value = connectedAddr;
  _renderTonWithdrawConnectHint();
}

// Small "connect wallet to autofill" link shown under the address field
// while no wallet is linked; disappears once one connects (see
// _onWalletStateChange, which re-renders this if the modal is still open).
//
// The account's linked address counts, not just this browser's session: the
// field above is already filled from it, and offering to connect a wallet in
// order to fill a filled field is the desktop being told to fix something that
// is not broken.
function _renderTonWithdrawConnectHint() {
  const el = document.getElementById('ton-wd-connect-wrap');
  if (!el) return;
  const addr = window._linkedWallet || (typeof tcAddress === 'function' ? tcAddress() : null);
  el.innerHTML = addr ? '' : `<button style="background:none;border:none;color:#e5a546;font-size:12px;cursor:pointer;text-decoration:underline;padding:0" onclick="tcConnect()">${t('tcConnectBtn')}</button>`;
}

function _updateWdPreview() {
  const el = document.getElementById('gram-wd-preview');
  if (!el) return;
  const v = parseFloat(document.getElementById('gram-wd-amount')?.value);
  if (!v || v < 10) { el.textContent = ''; return; }
  const fee = Math.round(v * 0.10 * 100) / 100;
  const net = Math.round((v - fee) * 100) / 100;
  el.textContent = tVars('feeReceiveFmt', { fee, net });
}

function gramWithdrawConfirm() {
  const amount = parseFloat(document.getElementById('gram-wd-amount').value);
  const addr   = (document.getElementById('gram-wd-addr').value || '').trim();
  const balance = window._gramBalance || 0;
  if (!amount || amount < GRAM_MIN_WITHDRAW) {
    _gramModalMsg(tVars('minWithdrawToast', { n: GRAM_MIN_WITHDRAW }), 'err'); return;
  }
  if (!addr)                     { _gramModalMsg(t('enterTonAddrToast'), 'err'); return; }
  if (amount > balance)          { _gramModalMsg(t('notEnoughFundsToast'), 'err'); return; }
  if (typeof netGramWithdraw === 'function') {
    netGramWithdraw(amount, addr);
    closeGramModal();
    const net = Math.round((amount - amount * 0.10) * 100) / 100;
    _gramMsg(tVars('withdrawRequestCreatedFmt', { net }), 'ok');
  } else {
    _gramModalMsg(t('serviceUnavailableToast'), 'err');
  }
}

function gramCopy(elId) {
  const el = document.getElementById(elId);
  if (!el) return;
  navigator.clipboard?.writeText(el.textContent.trim()).then(() => {
    el.style.color = '#90d653';
    setTimeout(() => { el.style.color = ''; }, 1000);
  });
}

function closeGramModal() {
  const w = document.getElementById('gram-modal-wrap');
  if (w) w.remove();
  _gramStopDeadline();
  _gramCodeUntil = null;
  // A sheet closed FROM the success panel has already delivered the news —
  // whether by «Готово», the cross, or a tap outside. Leaving _gramLastCredit
  // set would put the identical message back as a banner the moment the
  // wallet tab redraws, which is the loop the owner was stuck in.
  if (_gramDepositState === 'credited') {
    _gramLastCredit = null;
    _renderGramCreditBanner();
  }
  // The deposit code dies with the modal that showed it. Leaving it on window
  // would let a later reopen paint a stale code — matchable or not, it would
  // not be the one this open asked for — and would leave the pending timer
  // firing into a modal that no longer exists.
  clearTimeout(_gramDepositTimer);
  _gramDepositState = 'idle';
  window._gramDepositMemo = null;
  window._gramDepositAddress = null;
  window._gramDepositMin = null;
  // The waiting state dies with the sheet that showed it. The credit does not:
  // it arrives on a socket push and onGramDepositCredited draws it as the
  // floating card instead — which is what the panel promised when it said the
  // window could be closed.
  _gramSentPending = null;
  clearTimeout(_gramSlowTimer);
}

// ── saying something the player can actually see ────────────────────────────
// Both entry points below used to `return` when their own strip was missing
// from the DOM, which is the silent refusal this tab is not allowed to have.
// The strips are missing far more often than it looks:
//
//   #gram-modal-msg  exists only while a deposit/withdraw modal is open
//   #gram-msg        exists only while the WALLET tab specifically is rendered
//
// so a refusal arriving with the player on Друзья, on Язык, or three floors
// down in the dungeon had nowhere to land and was dropped without a trace.
//
// One chooser now picks the best place that is actually on screen, in the only
// order that makes sense: the modal strip first WHENEVER a modal is open —
// even for a message that was not the modal's own — because the modal's
// backdrop is drawn over the panel strip, and a refusal written underneath it
// is a refusal nobody can read.
//
// And it is logged either way. If every target is somehow gone, the message
// still exists somewhere an operator can find it.
function _gramSay(text, type) {
  if (type === 'err') console.warn('[wallet] ' + text);
  else console.info('[wallet] ' + text);
  const cls = 'gram-msg ' + (type === 'err' ? 'gram-msg-err' : 'gram-msg-ok');
  const modal = document.getElementById('gram-modal-msg');
  const strip = document.getElementById('gram-msg');
  const el = modal || strip;
  if (!el) {
    // Nothing on screen belongs to the wallet at all — say it where the player
    // IS. A toast is a worse place for this than a panel strip, and it is
    // infinitely better than nowhere.
    if (typeof _marketToast === 'function') _marketToast(text, type);
    return;
  }
  el.textContent = text;
  el.style.display = 'block';
  el.className = cls;
  // Only the panel strip auto-hides. The modal's own strip is removed with the
  // modal, and hiding it early would take the reason away while the player is
  // still looking at the thing that refused.
  if (el === strip) {
    clearTimeout(_gramSay._t);
    _gramSay._t = setTimeout(() => { if (el) el.style.display = 'none'; }, 5000);
  }
}

function _gramModalMsg(text, type) { _gramSay(text, type); }
function _gramMsg(text, type) { _gramSay(text, type); }

// ── "What's new" login modal ─────────────────────────────────────────────
// Shown once per WHATS_NEW_VERSION (js/network.js's _finishOnlineStart calls
// this on a genuine first join, gated on the localStorage flag below) — a
// centered dialog rather than the market panel's bottom sheet, since this is
// a one-shot announcement, not a repeated in-flow action. Reuses
// .market-modal-overlay for the backdrop (blur + touch-action fix already
// there) with .whatsnew-modal-sheet overriding it to a centered, full-radius
// box instead of a bottom sheet — see css/style.css.
//
// A glowing icon badge (real SVG, matching every other icon in this game)
// stands in for the emoji the previous version used inline in the title
// text — consistent with the rest of the UI, which never uses emoji as an
// icon, and the badge/eyebrow/display-font title read as a considered
// moment rather than a plain text popup.
// ── Ролик при входе на Трон LIBERTY 🗽 ────────────────────────────────────
// ~6 секунд: тьма, полосы кино, зал Трона, из темноты выходит Император
// (кадры его атласа images/pm/liberty_emperor.webp), замах — вспышка и
// толчок, имя и реплика. Тап — пропустить. Не чаще раза в 30 минут, чтобы
// смерть и возврат не показывали его снова и снова (js/network.js, загрузка этажа).
const THRONE_INTRO_COOLDOWN_MS = 30 * 60 * 1000;
let _tiRaf = 0;
function playThroneIntro(force) {
  if (document.getElementById('ti-ov')) return;
  let last = 0;
  try { last = Number(localStorage.getItem('throneIntroAt')) || 0; } catch (_) {}
  if (!force && Date.now() - last < THRONE_INTRO_COOLDOWN_MS) return;
  try { localStorage.setItem('throneIntroAt', String(Date.now())); } catch (_) {}
  const d = typeof PM_SPR !== 'undefined' ? PM_SPR.liberty_emperor : null;
  const ov = document.createElement('div');
  ov.id = 'ti-ov';
  ov.onclick = () => _tiEnd();
  const embers = Array.from({ length: 26 }, () =>
    `<i style="left:${(Math.random() * 100).toFixed(1)}%;animation-delay:${(Math.random() * 4).toFixed(2)}s;animation-duration:${(3 + Math.random() * 3).toFixed(2)}s"></i>`).join('');
  ov.innerHTML = `<div class="ti-bg"></div><div class="ti-glow"></div><div class="ti-embers">${embers}</div>
    <canvas id="ti-cv"></canvas><div class="ti-flash"></div>
    <div class="ti-bar top"></div><div class="ti-bar bot"></div>
    <div class="ti-txt">
      <div class="ti-eyebrow">${t('tiEyebrow')}</div>
      <div class="ti-title">${t('tiTitle')}</div>
      <div class="ti-quote">${t('tiQuote')}</div>
      <div class="ti-chips"><span>💀 ${t('tiChip1')}</span><span>👑 ${t('tiChip2')}</span></div>
    </div>
    <div class="ti-skip">${t('tiSkip')} ›</div>`;
  document.body.appendChild(ov);
  const cv = document.getElementById('ti-cv');
  const ctx2 = cv.getContext('2d');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const fit = () => { cv.width = innerWidth * dpr; cv.height = innerHeight * dpr; };
  fit();
  const img = new Image();
  img.src = '/images/pm/liberty_emperor.webp?v=' + (typeof PM_VER !== 'undefined' ? PM_VER : 1);
  const t0 = performance.now();
  // Раскадровка по времени (мс): 0–1200 тьма, 1200–2600 стойка (выход),
  // 2600–3300 замах, дальше стойка; 6200 — конец.
  const an = d ? d.an : null;
  const frameAt = ms => {
    if (!an) return 0;
    const seq = (name, from) => { const [a, n, dur] = an[name]; return a + Math.min(n - 1, Math.floor((ms - from) / (dur / n))); };
    const loop = (name, from) => { const [a, n, dur] = an[name]; return a + Math.floor(((ms - from) % dur) / (dur / n)); };
    if (ms >= 2600 && ms < 3300) return seq('atk', 2600);
    return loop('stance', 0);
  };
  let shook = false;
  const draw = now => {
    const ms = now - t0;
    if (!document.getElementById('ti-ov')) return;
    ctx2.setTransform(1, 0, 0, 1, 0, 0);
    ctx2.clearRect(0, 0, cv.width, cv.height);
    if (d && img.complete && img.naturalWidth) {
      const f = d.f, i = frameAt(ms) * 6;
      const H = Math.min(cv.height * 0.36, cv.width * 0.75), sc = H / (d.bh || 200);
      const appear = Math.max(0, Math.min(1, (ms - 1000) / 1400));
      const zoom = 0.9 + 0.12 * Math.min(1, ms / 6000);
      const cx = cv.width / 2, by = cv.height * 0.62;
      ctx2.save();
      ctx2.globalAlpha = appear;
      ctx2.translate(cx, by); ctx2.scale(sc * zoom, sc * zoom);
      // тень под ногами
      ctx2.fillStyle = 'rgba(0,0,0,.55)';
      ctx2.beginPath(); ctx2.ellipse(0, 0, f[i + 2] * 0.45, 14, 0, 0, Math.PI * 2); ctx2.fill();
      ctx2.filter = `brightness(${(0.25 + 0.75 * appear).toFixed(2)})`;
      ctx2.drawImage(img, f[i], f[i + 1], f[i + 2], f[i + 3], -f[i + 4], -f[i + 5], f[i + 2], f[i + 3]);
      ctx2.restore();
    }
    if (ms > 2950 && !shook) { shook = true; ov.classList.add('hit'); }
    if (ms > 6200) { _tiEnd(); return; }
    _tiRaf = requestAnimationFrame(draw);
  };
  _tiRaf = requestAnimationFrame(draw);
  if (typeof Sound !== 'undefined' && Sound.bossSpawn) { try { setTimeout(() => Sound.bossSpawn(), 2900); } catch (_) {} }
}
function _tiEnd() {
  const ov = document.getElementById('ti-ov');
  if (!ov || ov.classList.contains('out')) return;
  cancelAnimationFrame(_tiRaf);
  ov.classList.add('out');
  setTimeout(() => ov.remove(), 450);
}

const WHATS_NEW_VERSION = 'winter2';
// Презентация обновления: слайды листаются кнопками, точками и свайпом.
// Картинка слайда — арт события, кадр локации или крупный значок. Кнопка
// слайда (go) открывает то, о чём он: событие, окно «Мороза», турнир.
let _wnIdx = 0;
function _wnSlides() {
  return [
    { img: 'images/loc-cards/left.webp', ico: '✨', c: '#ffd76a', k: 'Gfx', chips: ['wnGfxC1', 'wnGfxC2', 'wnGfxC3'] },
    { img: 'images/loc-cards/throne.webp', ico: '👑', c: '#ff8a6a', k: 'Emp', chips: ['wnEmpC1', 'wnEmpC2'] },
    { img: 'images/loc-cards/farmZone.webp', ico: '🌀', c: '#8fd8ff', k: 'Tp', chips: ['wnTpC1', 'wnTpC2'] },
    { img: 'images/events/snowRush.jpg', ico: '☃️', c: '#7fd4ff', k: 'Sr', chips: ['wnSrC1', 'wnSrC2', 'wnSrC3'],
      go: () => { if (typeof openEventsPanel === 'function') { openEventsPanel(); openEventDetail('snowRush'); } } },
    { img: 'images/loc-cards/farmHigh.webp', ico: '📋', c: '#9fe2ff', k: 'Ft', chips: ['wnFtC1', 'wnFtC2', 'wnFtC3'],
      go: () => { if (typeof openFrostPanel === 'function') { openFrostPanel(); _frostSetTab('tasks'); } } },
    { img: null, ico: '🌙', c: '#aab4ff', k: 'Ps', chips: ['wnPsC1', 'wnPsC2', 'wnPsC3'] },
    { img: 'images/events/battle.jpg', ico: '🏆', c: '#ffb020', k: 'Tr', chips: ['wnTrC1', 'wnTrC2'],
      go: () => { if (typeof openEventsPanel === 'function') { openEventsPanel(); openEventDetail('tournament'); } } },
  ];
}
function openWhatsNewModal() {
  const existing = document.getElementById('whatsnew-ov');
  if (existing) existing.remove();
  _wnIdx = 0;
  const ov = document.createElement('div');
  ov.className = 'market-modal-overlay whatsnew-modal-overlay';
  ov.id = 'whatsnew-ov';
  ov.onclick = () => closeWhatsNewModal();
  ov.innerHTML = `<div class="wn-box" onclick="event.stopPropagation()">
      <button class="wn-x" onclick="closeWhatsNewModal()">✕</button>
      <div id="wn-slide" class="wn-slide"></div>
      <div id="wn-dots" class="wn-dots"></div>
      <div class="wn-nav">
        <button id="wn-prev" class="wn-btn ghost" onclick="_wnGo(-1)">‹</button>
        <button id="wn-act" class="wn-btn"></button>
        <button id="wn-next" class="wn-btn ghost" onclick="_wnGo(1)">›</button>
      </div>
    </div>`;
  document.body.appendChild(ov);
  // Свайп влево/вправо по слайду.
  const box = ov.querySelector('.wn-box');
  let sx = null;
  box.addEventListener('touchstart', e => { sx = e.touches[0].clientX; }, { passive: true });
  box.addEventListener('touchend', e => {
    if (sx == null) return;
    const dx = e.changedTouches[0].clientX - sx; sx = null;
    if (Math.abs(dx) > 40) _wnGo(dx < 0 ? 1 : -1);
  });
  _wnRender(0);
}
function _wnGo(d) {
  const n = _wnSlides().length;
  const next = Math.max(0, Math.min(n - 1, _wnIdx + d));
  if (next !== _wnIdx) _wnRender(d);
}
function _wnRender(dir) {
  const list = _wnSlides();
  if (dir) _wnIdx = Math.max(0, Math.min(list.length - 1, _wnIdx + dir));
  const sl = list[_wnIdx];
  const el = document.getElementById('wn-slide');
  if (!el) return;
  const art = sl.img
    ? `<div class="wn-art" style="background-image:url('${sl.img}')"></div>`
    : `<div class="wn-art wn-art-ico"><span>${sl.ico}</span></div>`;
  el.style.setProperty('--wc', sl.c);
  el.className = 'wn-slide' + (dir > 0 ? ' in-r' : dir < 0 ? ' in-l' : ' in');
  el.innerHTML = `${art}<div class="wn-fade"></div>
    <div class="wn-txt">
      <div class="wn-eyebrow">${t('whatsNewTitle')} · ${_wnIdx + 1}/${list.length}</div>
      <div class="wn-title"><span class="wn-ico">${sl.ico}</span>${t('wn' + sl.k + 'T')}</div>
      <div class="wn-desc">${t('wn' + sl.k + 'D')}</div>
      <div class="wn-chips">${sl.chips.map(c => `<span>${t(c)}</span>`).join('')}</div>
    </div>`;
  document.getElementById('wn-dots').innerHTML = list.map((_, i) =>
    `<i class="${i === _wnIdx ? 'on' : ''}" onclick="_wnRender(${i - _wnIdx})"></i>`).join('');
  const last = _wnIdx === list.length - 1;
  document.getElementById('wn-prev').style.visibility = _wnIdx ? 'visible' : 'hidden';
  document.getElementById('wn-next').style.visibility = last ? 'hidden' : 'visible';
  const act = document.getElementById('wn-act');
  if (sl.go) { act.textContent = t('wn' + sl.k + 'Go'); act.onclick = () => { closeWhatsNewModal(); sl.go(); }; }
  else if (last) { act.textContent = t('wnPlay'); act.onclick = () => closeWhatsNewModal(); }
  else { act.textContent = t('wnNext'); act.onclick = () => _wnGo(1); }
}

function closeWhatsNewModal() {
  const ov = document.getElementById('whatsnew-ov');
  if (ov) ov.remove();
  try { localStorage.setItem('whatsNewSeen', WHATS_NEW_VERSION); } catch (_) {}
}

// ─────────────────────────────────────────────────────────
//  ДРУЖБА — кнопка под «Бонусом» (getFriendBtnPos, js/input.js) и окно с
//  двумя вкладками: «Дружба» (награды за друзей, дошедших до
//  FRIEND_EVENT_LEVEL) и «Комбо дня» (угадать трёх питомцев по порядку).
//  Состав наград — FRIEND_EVENT_TIERS / DAILY_COMBO (shared/definitions.js);
//  выдаёт и считает сервер (server/db/repos/friendship.js).
// ─────────────────────────────────────────────────────────
let _friendData = null;          // последний friendEventData
let _friendClockSkew = 0;        // серверное now − локальное
let _friendTab = 'friends';
let _friendTimerIv = null;
const _friendPetPick = {};       // тир → выбранный питомец
let _comboPicks = [];            // текущий набор в «Комбо дня»
let _friendBusy = false;

function _friendNow() { return Date.now() + _friendClockSkew; }

function _friendFmtLeft(ms) {
  if (ms <= 0) return '00:00:00';
  const sec = Math.floor(ms / 1000), d = Math.floor(sec / 86400);
  const p2 = n => String(n).padStart(2, '0');
  const hms = `${p2(Math.floor(sec / 3600) % 24)}:${p2(Math.floor(sec / 60) % 60)}:${p2(sec % 60)}`;
  return d > 0 ? `${d}${t('friendDaysShort')} ${hms}` : hms;
}

function drawFriendButton() {
  if (!player || !player.type) return;
  if (typeof _friendBtnVisible === 'function' && !_friendBtnVisible()) return;
  const fb = getFriendBtnPos();
  if (!fb.h) return;
  _drawEventHudBtn(fb, 'heart', t('friendBtnLbl'), 0);
}

// «Дружба» и «Комбо» — одна плашка: изумрудная, с бегущим бликом, того же
// размера, что вся левая колонка. phase сдвигает блик, чтобы две соседние
// кнопки не мигали в такт.
function _drawEventHudBtn(r, icon, lbl, phase) {
  const F = 'system-ui, -apple-system, Arial';
  const tnow = Date.now();
  const pulse = 0.5 + 0.5 * Math.sin(tnow / 420 + phase);
  ctx.save();
  const sweep = (Math.sin(tnow / 1200 + 1 + phase) + 1) / 2;
  const grad = ctx.createLinearGradient(r.x, r.y, r.x + r.w, r.y + r.h);
  grad.addColorStop(0, '#0d2a22');
  grad.addColorStop(Math.max(0, sweep - 0.3), '#14382c');
  grad.addColorStop(sweep, '#2f9e6f');
  grad.addColorStop(Math.min(1, sweep + 0.3), '#14382c');
  grad.addColorStop(1, '#0b2019');
  ctx.fillStyle = grad;
  roundRect(ctx, r.x, r.y, r.w, r.h, 9); ctx.fill();
  ctx.strokeStyle = `rgba(110,230,170,${(0.5 + 0.3 * pulse).toFixed(3)})`;
  ctx.lineWidth = 1.5;
  roundRect(ctx, r.x, r.y, r.w, r.h, 9); ctx.stroke();

  const icoSz = hud(11), gap = hud(3);
  ctx.font = `bold ${hudF(11)}px ${F}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  let tw = ctx.measureText(lbl).width;
  const maxTw = r.w - hud(8) - icoSz - gap;
  if (tw > maxTw) { ctx.font = `bold ${hudF(10)}px ${F}`; tw = Math.min(ctx.measureText(lbl).width, maxTw); }
  const x0 = r.x + (r.w - (icoSz + gap + tw)) / 2;
  drawIconCtx(ctx, icon, x0 + icoSz / 2, r.y + r.h / 2, icoSz, '#7cf0b4');
  ctx.fillStyle = '#c8ffe2';
  ctx.fillText(lbl, x0 + icoSz + gap, r.y + r.h / 2, maxTw);
  ctx.restore();
}

function openFriendPanel(tab) {
  if (tab) _friendTab = tab;
  const existing = document.getElementById('friend-ov');
  if (existing) existing.remove();
  const ov = document.createElement('div');
  ov.id = 'friend-ov';
  ov.onclick = () => closeFriendPanel();
  ov.style.cssText = 'position:fixed;inset:0;z-index:240;background:rgba(0,0,0,.75);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px;';
  ov.innerHTML = `<div onclick="event.stopPropagation()" style="width:100%;max-width:380px;max-height:86vh;display:flex;flex-direction:column;background:#0b1a16;border-radius:16px;border:1px solid rgba(110,230,170,.25);padding:16px 14px;">
    <div style="display:flex;gap:6px;margin-bottom:10px;flex-shrink:0">
      <button class="friend-tab" data-tab="friends" onclick="_friendSetTab('friends')">${t('friendTabFriends')}</button>
      <button class="friend-tab" data-tab="combo" onclick="_friendSetTab('combo')">${t('friendTabCombo')}</button>
      <button onclick="closeFriendPanel()" style="margin-left:auto;background:none;border:none;color:#7fa391;font-size:20px;cursor:pointer;padding:0 6px">×</button>
    </div>
    <div id="friend-body" class="ov-scroll" style="flex:1;min-height:0;overflow:auto;margin:0 -4px;padding:0 4px"></div>
    <div id="friend-err" style="display:none;font-size:12.5px;color:#f88;margin-top:8px;flex-shrink:0"></div>
  </div>`;
  document.getElementById('app').appendChild(ov);
  _friendRender();
  if (_friendTimerIv) clearInterval(_friendTimerIv);
  _friendTimerIv = setInterval(() => {
    const el = document.getElementById('friend-timer');
    if (el) el.textContent = _friendFmtLeft(FRIEND_EVENT_END_AT - _friendNow());
    if (!document.getElementById('friend-ov')) { clearInterval(_friendTimerIv); _friendTimerIv = null; }
  }, 1000);
  if (typeof netFriendEventSync === 'function') netFriendEventSync();
  if (!window._refLink && typeof netGetReferrals === 'function') netGetReferrals();
}

function closeFriendPanel() {
  const ov = document.getElementById('friend-ov');
  if (ov) ov.remove();
  if (_friendTimerIv) { clearInterval(_friendTimerIv); _friendTimerIv = null; }
}

function _friendSetTab(tab) {
  _friendTab = tab;
  _friendErr('');
  _friendRender();
}

function _friendErr(msg) {
  const box = document.getElementById('friend-err');
  if (!box) return;
  box.style.display = msg ? 'block' : 'none';
  box.textContent = msg || '';
}

function _friendRender() {
  const body = document.getElementById('friend-body');
  if (!body) return;
  document.querySelectorAll('#friend-ov .friend-tab').forEach(b =>
    b.classList.toggle('active', b.dataset.tab === _friendTab));
  body.innerHTML = _friendTab === 'combo' ? _comboHtml() : _friendHtml();
}

// Строки наград тира — тем же видом, что у письма и набора новичка.
function _friendTierRows(tier) {
  const out = [];
  if (tier.nexum) out.push(_bonusItemRow(_nexumIconHtml(16), 'Liberty', tier.nexum));
  if (tier.gram) out.push(_bonusItemRow('💎', 'GRAM', tier.gram));
  for (const id of tier.items || []) {
    const def = _anyItemDef(id);
    if (def) out.push(_bonusItemRow(_itemIcon(def, 16), `<span style="color:${RARITY_COLOR[def.rarity] || '#ccc'}">${def.name}</span>`, 1));
  }
  if (tier.pet) {
    const any = _anyItemDef(friendEventPets(tier.pet)[0]);
    const col = any ? (RARITY_COLOR[any.rarity] || '#ccc') : '#ccc';
    out.push(_bonusItemRow(_itemIcon({ slot: 'pet', ...(any || {}) }, 16),
      `<span style="color:${col}">${t('friendPetChoiceLbl')}</span>`, 1));
  }
  for (const slot of tier.classGear || []) {
    const cls = (player && player.type) || 'lev';
    const def = ITEM_DEF.find(d => d.slot === slot && d.rarity === tier.classGearRarity
      && Array.isArray(d.forClass) && d.forClass.includes(cls));
    if (def) out.push(_bonusItemRow(_itemIcon(def, 16), `<span style="color:${RARITY_COLOR[def.rarity] || '#ccc'}">${def.name}</span>`, 1));
  }
  return out.join('');
}

function _friendPetPicker(tier, enabled) {
  const pool = friendEventPets(tier.pet);
  const sel = _friendPetPick[tier.count];
  return `<div style="display:flex;gap:6px;flex-wrap:wrap;margin:6px 0 2px">${pool.map(id => {
    const def = _anyItemDef(id) || { id, name: id };
    const on = sel === id;
    return `<button ${enabled ? `onclick="_friendPickPet(${tier.count},'${id}')"` : 'disabled'} title="${def.name}" style="
      display:flex;flex-direction:column;align-items:center;gap:2px;padding:5px 6px;border-radius:9px;cursor:${enabled ? 'pointer' : 'default'};
      background:${on ? 'rgba(110,230,170,.18)' : 'rgba(255,255,255,.04)'};border:1px solid ${on ? '#6ee6aa' : 'rgba(255,255,255,.10)'};
      color:#cfe;font-size:10px;min-width:58px">${_itemIcon(def, 28)}<span>${def.name}</span></button>`;
  }).join('')}</div>`;
}

function _friendPickPet(count, id) {
  _friendPetPick[count] = id;
  _friendRender();
}

function _friendHtml() {
  const d = _friendData;
  const link = window._refLink || '';
  const count = d ? d.count : 0;
  const claimed = new Set((d && d.claimed) || []);
  const pending = new Set((d && d.pending) || []);
  const rejected = new Set((d && d.rejected) || []);
  const head = `
    <div style="font-size:16px;font-weight:800;color:#7cf0b4;margin-bottom:4px">${t('friendTitle')}</div>
    <div style="font-size:12px;color:#8fb3a2;line-height:1.5;margin-bottom:8px">${tVars('friendDesc', { lvl: FRIEND_EVENT_LEVEL })}</div>
    <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;color:#9fc7b4;margin-bottom:8px">
      <span>${t('friendEndsLbl')}</span>
      <b id="friend-timer" style="font-family:ui-monospace,Menlo,Consolas,monospace;color:#d6ffe9">${_friendFmtLeft(FRIEND_EVENT_END_AT - _friendNow())}</b>
    </div>
    <div class="ref-link-box" style="margin-bottom:8px">
      <span style="flex:1;font-size:11px;word-break:break-all">${link ? _escHtml(link) : t('questLoading')}</span>
      <button class="ref-copy-btn" onclick="refCopyLink()">${t('copyBtn')}</button>
    </div>
    <div class="ref-stats-row" style="margin-bottom:10px">
      <div class="ref-stat-box"><div class="ref-stat-num">${d ? count : '…'}</div><div class="ref-stat-lbl">${tVars('friendDoneLbl', { lvl: FRIEND_EVENT_LEVEL })}</div></div>
      <div class="ref-stat-box"><div class="ref-stat-num">${d ? d.invited : '…'}</div><div class="ref-stat-lbl">${t('friendInvitedLbl')}</div></div>
    </div>`;
  const tiers = FRIEND_EVENT_TIERS.map(tier => {
    const got = claimed.has(tier.count);
    const wait = pending.has(tier.count);
    const denied = rejected.has(tier.count);
    const ready = !got && !wait && !denied && count >= tier.count;
    const btn = got
      ? `<span style="color:#7cf0b4;font-weight:700;font-size:12px">✓ ${t('friendClaimedLbl')}</span>`
      : wait
      ? `<span style="color:#e8c15a;font-weight:700;font-size:12px">⏳ ${t('friendPendingLbl')}</span>`
      : denied
      ? `<span style="color:#f17e8b;font-weight:700;font-size:12px">✕ ${t('friendRejectedLbl')}</span>`
      : ready
        ? `<button onclick="_friendClaim(${tier.count})" style="padding:7px 14px;border:none;border-radius:9px;background:linear-gradient(135deg,#1f6b4c,#2f9e6f);color:#e6fff2;font-weight:800;font-size:12px;cursor:pointer">${t('friendClaimBtn')}</button>`
        : `<span style="color:#7f9a8d;font-size:12px;font-weight:700">${Math.min(count, tier.count)}/${tier.count}</span>`;
    return `<div style="border:1px solid ${ready ? 'rgba(110,230,170,.55)' : 'rgba(193,213,204,.10)'};border-radius:12px;padding:10px 10px 6px;margin-bottom:8px;${got ? 'opacity:.55' : ''}">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px">
        <div style="font-size:13px;font-weight:800;color:${ready ? '#7cf0b4' : '#b9d6c8'}">${tVars('friendTierHdr', { n: tier.count })}</div>
        ${btn}
      </div>
      <div class="vip-items-row">${_friendTierRows(tier)}</div>
      ${tier.pet && !got && !wait && !denied ? _friendPetPicker(tier, ready) : ''}
    </div>`;
  }).join('');
  return head + tiers + `<div style="font-size:11px;color:#6f8a7d;margin:4px 2px 2px;line-height:1.45">${tVars('friendRulesNote', { lvl: FRIEND_EVENT_LEVEL })}</div>`;
}

function _friendClaim(count) {
  if (_friendBusy) return;
  const tier = FRIEND_EVENT_TIERS.find(x => x.count === count);
  if (!tier) return;
  if (tier.pet && !_friendPetPick[count]) { _friendErr(t('friendPickPetErr')); return; }
  _friendErr('');
  _friendBusy = true;
  setTimeout(() => { _friendBusy = false; }, 5000);
  if (typeof netFriendEventClaim === 'function') netFriendEventClaim(count, _friendPetPick[count] || null);
}

// ── Комбо дня ───────────────────────────────────────────────────────────────
// Догадки за сегодня хранятся у игрока локально (только для показа) — сервер
// помнит попытки и выигрыш сам, и ключ меняется вместе с датой базы.
function _comboHistKey(day) { return 'combo_hist_' + (day || ''); }
function _comboHist(day) {
  try { return JSON.parse(localStorage.getItem(_comboHistKey(day)) || '[]') || []; } catch { return []; }
}
function _comboHistPush(day, entry) {
  try {
    const h = _comboHist(day); h.push(entry);
    localStorage.setItem(_comboHistKey(day), JSON.stringify(h.slice(-10)));
  } catch { /* локальная история — только для показа */ }
}

function _comboHtml() {
  const c = _friendData && _friendData.combo;
  const len = (c && c.len) || DAILY_COMBO.len;
  const pets = (c && c.pets) || dailyComboPets();
  const left = c ? c.left : DAILY_COMBO.attempts;
  const won = !!(c && c.won);
  const reward = ITEM_DEF.filter(d => d.slot === 'buff_potion')
    .map(bp => _bonusItemRow(_itemIcon(bp, 16), bp.name, DAILY_COMBO.buffPotions)).join('')
    + _bonusItemRow(_nexumIconHtml(16), 'Liberty', DAILY_COMBO.nexum);
  const markColor = { hit: '#57d98a', near: '#e8c15a', miss: '#5d6b66' };
  const hist = c ? _comboHist(c.day) : [];
  const histHtml = hist.map(h => `<div style="display:flex;gap:6px;margin-bottom:5px">${h.picks.map((id, i) => {
    const def = _anyItemDef(id) || { id, name: id };
    return `<div style="flex:1;display:flex;align-items:center;gap:4px;padding:4px;border-radius:8px;border:2px solid ${markColor[h.result[i]] || '#555'};background:rgba(0,0,0,.2);font-size:10px;color:#cfe">${_itemIcon(def, 20)}<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${def.name}</span></div>`;
  }).join('')}</div>`).join('');

  const slots = Array.from({ length: len }, (_, i) => {
    const id = _comboPicks[i];
    const def = id ? (_anyItemDef(id) || { id, name: id }) : null;
    return `<div onclick="${id ? `_comboUnpick(${i})` : ''}" style="flex:1;height:64px;border-radius:10px;border:1px dashed rgba(110,230,170,.45);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;cursor:${id ? 'pointer' : 'default'};background:rgba(110,230,170,.05);font-size:10px;color:#cfe">
      ${def ? `${_itemIcon(def, 30)}<span>${def.name}</span>` : `<span style="font-size:18px;color:#4f7464">${i + 1}</span>`}</div>`;
  }).join('');

  const grid = pets.map(id => {
    const def = _anyItemDef(id) || { id, name: id };
    const used = _comboPicks.includes(id);
    return `<button ${won || used || left <= 0 ? 'disabled' : `onclick="_comboPick('${id}')"`} style="display:flex;flex-direction:column;align-items:center;gap:2px;padding:6px 2px;border-radius:9px;
      background:rgba(255,255,255,.04);border:1px solid ${RARITY_COLOR[def.rarity] ? RARITY_COLOR[def.rarity] + '55' : 'rgba(255,255,255,.1)'};color:#cfe;font-size:10px;cursor:pointer;${used ? 'opacity:.35' : ''}">
      ${_itemIcon(def, 32)}<span>${def.name}</span></button>`;
  }).join('');

  const canGo = !won && left > 0 && _comboPicks.length === len;
  return `
    <div style="font-size:16px;font-weight:800;color:#7cf0b4;margin-bottom:4px">${t('comboTitle')}</div>
    <div style="font-size:12px;color:#8fb3a2;line-height:1.5;margin-bottom:8px">${tVars('comboDesc', { n: len })}</div>
    <div class="vip-items-row" style="margin-bottom:10px">${reward}</div>
    ${won
      ? `<div style="padding:12px;border-radius:12px;background:rgba(87,217,138,.12);border:1px solid rgba(87,217,138,.45);color:#9ff0c2;font-weight:700;text-align:center;margin-bottom:10px">${t('comboWonLbl')}</div>`
      : `<div style="display:flex;gap:6px;margin-bottom:8px">${slots}</div>
         <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-bottom:10px">${grid}</div>
         <button ${canGo ? 'onclick="_comboGo()"' : 'disabled'} style="width:100%;padding:11px;border:none;border-radius:10px;
           background:${canGo ? 'linear-gradient(135deg,#1f6b4c,#2f9e6f)' : 'rgba(255,255,255,.06)'};color:${canGo ? '#e6fff2' : '#6f8a7d'};font-weight:800;font-size:14px;cursor:${canGo ? 'pointer' : 'default'}">
           ${left > 0 ? tVars('comboCheckBtn', { left, max: (c && c.max) || DAILY_COMBO.attempts }) : t('comboNoAttemptsLbl')}</button>`}
    ${histHtml ? `<div style="font-size:11px;color:#8fb3a2;margin:12px 0 6px">${t('comboHistHdr')}</div>${histHtml}
      <div style="font-size:10.5px;color:#6f8a7d;margin-top:4px">${t('comboLegend')}</div>` : ''}`;
}

function _comboPick(id) {
  const len = (_friendData && _friendData.combo && _friendData.combo.len) || DAILY_COMBO.len;
  if (_comboPicks.length >= len || _comboPicks.includes(id)) return;
  _comboPicks.push(id);
  _friendRender();
}
function _comboUnpick(i) {
  _comboPicks.splice(i, 1);
  _friendRender();
}
function _comboGo() {
  if (_friendBusy) return;
  _friendErr('');
  _friendBusy = true;
  setTimeout(() => { _friendBusy = false; }, 5000);
  if (typeof netDailyComboGuess === 'function') netDailyComboGuess(_comboPicks.slice());
}

// ── ответы сервера ──────────────────────────────────────────────────────────
function onFriendEventData(data) {
  if (Number.isFinite(data.now)) _friendClockSkew = data.now - Date.now();
  _friendData = data;
  _friendRender();
}

function onFriendEventRequested(data) {
  _friendBusy = false;
  if (data.status) _friendData = { ...(_friendData || {}), ...data.status };
  _friendRender();
  if (typeof _marketToast === 'function') _marketToast(t('friendRequestSentToast'), 'ok');
}

// Админ решил заявку — приходит, даже если окно закрыто.
function onFriendEventDecided(data) {
  if (data.approved) {
    if (typeof updateInvUI === 'function') updateInvUI();
    const parts = [];
    if (data.nexum) parts.push(`+${data.nexum} Liberty`);
    if (data.gram) parts.push(`+${data.gram} GRAM`);
    if (typeof _marketToast === 'function') {
      _marketToast(`${tVars('friendApprovedToast', { n: data.count })} ${parts.join(' · ')}`, 'ok');
    }
    if (typeof Sound !== 'undefined') Sound.loot?.();
  } else if (typeof _marketToast === 'function') {
    _marketToast(tVars('friendRejectedToast', { n: data.count }), 'err');
  }
  if (document.getElementById('friend-ov') && typeof netFriendEventSync === 'function') netFriendEventSync();
}

function onDailyComboResult(data) {
  _friendBusy = false;
  if (data.picks && data.result) _comboHistPush(data.day, { picks: data.picks, result: data.result });
  if (data.combo) _friendData = { ...(_friendData || {}), combo: data.combo };
  _comboPicks = [];
  _friendRender();
  if (data.won) {
    if (typeof updateInvUI === 'function') updateInvUI();
    if (typeof _marketToast === 'function') _marketToast(t('comboWonToast'), 'ok');
    if (typeof Sound !== 'undefined') Sound.loot?.();
  } else if (typeof _marketToast === 'function') {
    const hits = (data.result || []).filter(r => r === 'hit').length;
    _marketToast(tVars('comboMissToast', { hits, n: (data.result || []).length, left: data.left }), 'err');
  }
}

function onFriendEventError(msg) {
  _friendBusy = false;
  if (document.getElementById('friend-ov')) _friendErr(msg || t('genericErrorLbl'));
  else if (typeof _marketToast === 'function') _marketToast(msg || t('genericErrorLbl'), 'err');
}


// ═══════════════════════════════════════════════════════════════════════════
//  ЗВЁЗДЫ ЭКИПИРОВКИ
// ═══════════════════════════════════════════════════════════════════════════
// Две одинаковые вещи (тот же id), обе не ниже +5 и с равными звёздами:
// основная получает +1 звезду (до 5), вторая сгорает. Каждая звезда +20% к
// статам вещи. Всё проверяет и делает сервер (craft.starUp, 'itemStarUp');
// здесь — карточка с выбором второй вещи и предпросмотром.
// Значок звёзд в углу иконки (как «+N» заточки в другом углу).
function _starCorner(it, size) {
  return it && it.stars ? `<span style="position:absolute;bottom:0;left:2px;font-size:${size || 8}px;color:#ffcf4a;font-weight:800;text-shadow:0 0 3px #000">★${it.stars}</span>` : '';
}
// Копия вещи для показа, где звёзды уже вложены в статы — ровно как их
// считают сервер и recompute() (itemStarMult): атака/защита/HP вниз до
// целого, проценты из ITEM_STAR_PCT_FIELDS. Скорость бега и атаки — как есть.
function _itemWithStars(it) {
  if (!it || !it.stars || typeof itemStarMult !== 'function') return it;
  const m = itemStarMult(it.stars);
  const out = { ...it };
  for (const k of ['atk', 'def', 'hp']) if (out[k]) out[k] = Math.floor(out[k] * m);
  const pf = typeof ITEM_STAR_PCT_FIELDS !== 'undefined' ? ITEM_STAR_PCT_FIELDS : [];
  for (const k of pf) if (out[k]) out[k] = Math.round(out[k] * m * 1000) / 1000;
  return out;
}
// Статы вещи на рынке так, как она их даст: с заточкой и звёздами.
function _marketItemStats(it) {
  if (!it) return '';
  const withEnh = typeof _itemWithEnhance === 'function' ? _itemWithEnhance(it, it.enhance || 0) : it;
  return statStr(_itemWithStars(withEnh)) || '';
}
// Скин на рынке: для какого класса. Без этого покупатель видел только имя
// и редкость и мог купить скин, который его класс не наденет (свой скин
// даёт бонус целиком, чужой — лишь долю в коллекции, skinTotalBonus).
// Свой класс подсвечен.
function _skinClsTag(it) {
  if (!it || it.slot !== 'skin' || typeof skinById !== 'function') return '';
  const sk = skinById(it.skinId || it.id);
  if (!sk) return '';
  const name = typeof _skinClsName === 'function' ? _skinClsName(sk.cls) : sk.cls;
  const own = typeof player !== 'undefined' && player && player.type === sk.cls;
  return `<div class="market-skin-cls" style="font-size:10px;font-weight:700;margin-top:1px;color:${own ? '#ffd98a' : '#9d917f'}">` +
    `${_escHtml(tVars('skinClsFor', { c: name }))}${own ? ' ✓' : ''}</div>`;
}
function _starBadge(it) {
  return it && it.stars ? ` <span style="color:#ffcf4a;white-space:nowrap">${'★'.repeat(it.stars)}</span>` : '';
}
function _canHaveStars(it) {
  return !!it && typeof ENHANCEABLE_SLOTS !== 'undefined' && ENHANCEABLE_SLOTS.has(it.slot) && !_isStackable(it);
}
function _starBtnHtml(it, kind, key) {
  if (!_canHaveStars(it)) return '';
  const st = it.stars || 0;
  const keyLit = kind === 'inv' ? String(key) : `'${key}'`;
  const max = typeof ITEM_STAR_MAX === 'number' ? ITEM_STAR_MAX : 5;
  return `<div class="imod-btns"><button class="imod-btn" style="background:linear-gradient(135deg,#3a2c0c,#6b4e14);color:#ffd46a"
    onclick="openStarPanel('${kind}',${keyLit})">★ ${st >= max ? t('itemStarMaxed') : t('itemStarBtn')}</button></div>`;
}
let _starPick = null;      // rowId выбранной второй вещи
let _starFor = null;       // kind:key открытой карточки
let _starBusy = false;
function _starCandidates(it) {
  const minE = typeof ITEM_STAR_MIN_ENHANCE === 'number' ? ITEM_STAR_MIN_ENHANCE : 5;
  return (player.inventory || []).map((x, idx) => ({ x, idx })).filter(({ x }) =>
    x && x !== it && x.rowId !== it.rowId && x.id === it.id
    && (x.enhance || 0) >= minE && (x.stars || 0) === (it.stars || 0));
}
function openStarPanel(kind, key) {
  if (!player) return;
  const it = kind === 'inv' ? player.inventory[key] : player.equipment[key];
  const ov = document.getElementById('inv-item-modal-ov');
  const box = ov && ov.querySelector('.imod-box');
  if (!it || !box) return;
  const forKey = kind + ':' + key;
  if (_starFor !== forKey) { _starPick = null; _starFor = forKey; }
  const rc = RARITY_COLOR[it.rarity] || '#aea599';
  const st = it.stars || 0;
  const max = typeof ITEM_STAR_MAX === 'number' ? ITEM_STAR_MAX : 5;
  const minE = typeof ITEM_STAR_MIN_ENHANCE === 'number' ? ITEM_STAR_MIN_ENHANCE : 5;
  const backFn = kind === 'inv' ? `openInvItemModal(${key})` : `openEqItemModal('${key}')`;
  const keyLit = kind === 'inv' ? String(key) : `'${key}'`;
  const stars = n => '★'.repeat(n) + `<span style="opacity:.25">${'★'.repeat(Math.max(0, max - n))}</span>`;
  let body;
  if (st >= max) {
    body = `<div class="imod-enh-block"><div class="imod-enh-title" style="color:#ffcf4a">${stars(st)}</div>
      <div class="imod-enh-chance">${t('itemStarMaxed')}</div></div>`;
  } else {
    const cand = _starCandidates(it);
    if (_starPick != null && !cand.some(c => c.x.rowId === _starPick)) _starPick = null;
    const lowOwn = (it.enhance || 0) < minE;
    const next = { ...it, stars: st + 1 };
    const nowRows = _itemStatRows(it, _enhBonus(it));
    const nextRows = _itemStatRows(next, _enhBonus(next));
    const list = cand.length ? cand.map(({ x }) => {
      const on = _starPick === x.rowId;
      return `<div onclick="_starPick=${x.rowId};openStarPanel('${kind}',${keyLit})" style="display:flex;align-items:center;gap:10px;padding:8px;border-radius:9px;margin-bottom:6px;cursor:pointer;
        border:1px solid ${on ? '#ffcf4a' : 'rgba(209,204,197,.12)'};background:${on ? 'rgba(255,207,74,.10)' : 'rgba(209,204,197,.04)'}">
        ${_itemIcon(x, 30)}
        <div style="flex:1;min-width:0"><div style="color:${rc};font-weight:700;font-size:12.5px">${x.name} <span style="color:#e69419">+${x.enhance || 0}</span>${_starBadge(x)}</div></div>
        <span style="font-size:16px;color:${on ? '#ffcf4a' : '#5d5446'}">${on ? '●' : '○'}</span>
      </div>`;
    }).join('') : `<div style="font-size:12px;color:#a3957c;padding:6px 2px">${tVars('itemStarNoneFmt', { n: minE, s: st })}</div>`;
    const can = !lowOwn && _starPick != null && !_starBusy;
    body = `
      <div class="imod-enh-block">
        <div class="imod-enh-title" style="color:#ffcf4a;font-size:18px">${stars(st)} → ${stars(st + 1)}</div>
        <div class="imod-enh-chance" style="line-height:1.45">${tVars('itemStarRuleFmt', { n: minE })}</div>
      </div>
      <div style="display:flex;gap:8px;font-size:11.5px;margin:6px 0 10px">
        <div style="flex:1;padding:8px;border-radius:9px;background:rgba(209,204,197,.04)"><div style="color:#a3957c;margin-bottom:4px">${t('itemStarNow')}</div>${nowRows.join('<br>') || '—'}</div>
        <div style="flex:1;padding:8px;border-radius:9px;background:rgba(255,207,74,.07);border:1px solid rgba(255,207,74,.25)"><div style="color:#ffcf4a;margin-bottom:4px">${t('itemStarAfter')}</div>${nextRows.join('<br>') || '—'}</div>
      </div>
      ${lowOwn ? `<div style="font-size:12px;color:#eb4e61;margin-bottom:8px">${tVars('itemStarLowFmt', { n: minE })}</div>` : ''}
      <div style="font-size:11px;color:#a3957c;margin-bottom:6px">${t('itemStarPickLbl')}</div>
      ${list}
      <button class="imod-btn" style="width:100%;margin-top:8px;background:linear-gradient(135deg,#7a5320,#b07a24);color:#fff3cf;${can ? '' : 'opacity:.45;pointer-events:none'}"
        onclick="confirmStarUp('${kind}',${keyLit})">★ ${t('itemStarDo')}</button>`;
  }
  box.innerHTML = `
    <div class="imod-hdr">
      <button class="npc-close" onclick="${backFn}" style="touch-action:manipulation">←</button>
      <span class="imod-big-icon">${_itemIcon(it, 44)}</span>
      <div class="imod-title-block">
        <div class="imod-name" style="color:${rc}">${it.name}${it.enhance ? ` <span style="color:#e69419">+${it.enhance}</span>` : ''}${_starBadge(it)}</div>
      </div>
      <button class="npc-close" onclick="closeInvItemModal()" style="touch-action:manipulation">✕</button>
    </div>
    ${body}`;
}
function confirmStarUp(kind, key) {
  if (!player || _starBusy || _starPick == null) return;
  const it = kind === 'inv' ? player.inventory[key] : player.equipment[key];
  if (!it || it.rowId == null) return;
  _starBusy = true;
  if (typeof netItemStarUp === 'function') netItemStarUp(it.rowId, _starPick);
}
function onItemStarResult(res) {
  _starBusy = false;
  _starPick = null;
  if (!res || !player) return;
  if (typeof Sound !== 'undefined' && Sound.loot) Sound.loot();
  if (typeof _marketToast === 'function') _marketToast(tVars('itemStarDoneFmt', { name: res.name || '', n: res.stars }), 'ok');
  // Карточка остаётся на той же вещи: она могла сменить индекс в сумке.
  const eqSlot = Object.keys(player.equipment || {}).find(s => player.equipment[s] && player.equipment[s].rowId === res.rowId);
  const idx = (player.inventory || []).findIndex(x => x && x.rowId === res.rowId);
  if (eqSlot) { _starFor = null; openEqItemModal(eqSlot); openStarPanel('eq', eqSlot); }
  else if (idx >= 0) { _starFor = null; openInvItemModal(idx); openStarPanel('inv', idx); }
}
function onItemStarError(msg) {
  _starBusy = false;
  if (msg && typeof _marketToast === 'function') _marketToast(msg, 'err');
}

// ─────────────────────────────────────────────────────────
//  ТЕХРАБОТЫ — отсчёт на экране (server/maintenance.js schedule)
// ─────────────────────────────────────────────────────────
// Админ нажал «Через 10 минут» — сервер шлёт 'maintenanceSoon' { at, now }
// всем в игре и каждому вошедшему, пока идёт отсчёт; at = null — отменили.
// Своя полоса вверху экрана (не evt-boss-banner: тот перебивают сообщения
// режимов, а этот отсчёт должен висеть до конца). Время сервера пересчитано
// на часы устройства — у телефона они могут уйти на минуты.
let _maintSoonAt = 0, _maintSoonTick = null;
function _maintSoonEl() {
  let el = document.getElementById('maint-soon-bar');
  if (!el) {
    el = document.createElement('div');
    el.id = 'maint-soon-bar';
    document.body.appendChild(el);
  }
  return el;
}
function onMaintenanceSoon(d) {
  const at = d && d.at ? Number(d.at) : 0;
  const skew = d && d.now ? Number(d.now) - Date.now() : 0;
  _maintSoonAt = at ? at - skew : 0;
  clearInterval(_maintSoonTick); _maintSoonTick = null;
  const el = _maintSoonEl();
  if (!_maintSoonAt) { el.style.display = 'none'; return; }
  // Сколько примерно продлятся — если админ задал длительность.
  const dur = d && Number(d.dur) > 0 ? Number(d.dur) : 0;
  const durTxt = dur && typeof _maintFmtDur === 'function'
    ? ` · ${tVars('maintSoonDur', { dur: _maintFmtDur(dur * 60000) })}` : '';
  const paint = () => {
    const left = Math.max(0, _maintSoonAt - Date.now());
    const sec = Math.ceil(left / 1000);
    const time = Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
    el.innerHTML = `<span class="msb-ico">🔧</span><span>${tVars('maintSoonFmt', { time: `<b>${time}</b>` })}${durTxt}</span>`;
    el.classList.toggle('urgent', left <= 60000);
    el.style.display = 'flex';
    if (left <= 0) { clearInterval(_maintSoonTick); _maintSoonTick = null; el.innerHTML = `<span class="msb-ico">🔧</span><span>${t('maintSoonNow')}</span>`; }
  };
  paint();
  _maintSoonTick = setInterval(paint, 1000);
}
