// ═══════════════════════════════════════════════════════════════════════════
//  СКИНЫ И ГАЧА — окно «Скины» (кнопка в меню HUD)
// ═══════════════════════════════════════════════════════════════════════════
// Вкладка «Призыв» — два баннера (GACHA_BANNERS, shared/definitions.js) с
// шансами и гарантом; «Коллекция» — все скины (SKINS), надеть/снять.
// Всё решает сервер (server/handlers2/skins.js): здесь только показ того,
// что пришло в skinsState / gachaResult.

let _skinsState = null;        // { enabled, owned: {id:{stars,copies}}, active, pity }
let _skinsTab = 'gacha';
let _skinsFilter = 'all';
let _skinsBusy = false;

const _SKIN_RAR_RU = { common: 'Обычный', uncommon: 'Необычный', rare: 'Редкий', epic: 'Эпический', legendary: 'Легендарный' };
function _skinRarName(r) {
  return (typeof _RARITY_NAMES !== 'undefined' && _RARITY_NAMES[r]) || _SKIN_RAR_RU[r] || r;
}
function _skinColor(r) { return (typeof RARITY_COLOR !== 'undefined' && RARITY_COLOR[r]) || '#aea599'; }

// Превью скина — кадр стойки «вперёд» из его листа, увеличенный и обрезанный
// по фигуре. Лист — полоса 4 кадров по 128 px; фигура стоит около x=64,
// макушка ~y=34, ноги ~y=106.
function _skinPreviewHtml(id, w, h) {
  const z = h / 80;                       // 80 px листа по высоте — фигура с тенью
  const bw = 128 * 4 * z, bh = 128 * z;
  const x = -(64 * z - w / 2), y = -(30 * z);
  return `<div class="skn-pv" style="width:${w}px;height:${h}px;background-image:url('images/skins/${id}/Front - Idle.png?v=1');background-size:${bw}px ${bh}px;background-position:${x}px ${y}px"></div>`;
}

function _skinStatsText(id, stars, mult = 1) {
  if (typeof skinBonusFor !== 'function') return '';
  const raw = skinBonusFor(id, stars || 1);
  const b = {};
  for (const k of Object.keys(raw)) b[k] = (k === 'atk' || k === 'def' || k === 'hp') ? Math.floor(raw[k] * mult) : raw[k] * mult;
  const p = [];
  if (b.atk) p.push(`ATK +${b.atk}`);
  if (b.def) p.push(`DEF +${b.def}`);
  if (b.hp) p.push(`HP +${b.hp}`);
  if (b.atkPct) p.push(`ATK +${Math.round(b.atkPct * 1000) / 10}%`);
  if (b.critPower) p.push(`Сила крита +${Math.round(b.critPower * 1000) / 10}%`);
  if (b.xpPct) p.push(`Опыт +${Math.round(b.xpPct * 1000) / 10}%`);
  if (b.dropPct) p.push(`Дроп +${Math.round(b.dropPct * 1000) / 10}%`);
  return p.join(' · ');
}
function _skinStars(n) {
  const max = typeof SKIN_STAR_MAX === 'number' ? SKIN_STAR_MAX : 5;
  return '★'.repeat(n) + '<span style="opacity:.25">' + '★'.repeat(Math.max(0, max - n)) + '</span>';
}

// ── кнопка в колонке HUD — под «Достижениями» ────────────────────────────
function _positionSkinsBtn() {
  const above = document.getElementById('ach-btn');
  const btn = document.getElementById('skins-btn');
  if (!btn || !above) return;
  const aTop = parseFloat(above.style.top) || 0;
  btn.style.top = (aTop + 28 + 4) + 'px';
  btn.style.left = above.style.left;
  btn.style.width = above.style.width;
  btn.style.right = 'auto';
  btn.style.transform = 'none';
}
function showSkinsBtn() {
  const btn = document.getElementById('skins-btn');
  if (btn) { btn.dataset.shown = '1'; btn.style.display = _hudSubBtnDisplay(); _positionSkinsBtn(); }
}

// ── окно ─────────────────────────────────────────────────────────────────
function _skinsPanelOpen() { return document.getElementById('skins-panel')?.style.display === 'block'; }
function openSkinsPanel() {
  const p = document.getElementById('skins-panel');
  if (!p) return;
  p.style.display = 'block';
  switchSkinsTab(_skinsTab);
  if (typeof netSkinsSync === 'function') netSkinsSync();
}
function closeSkinsPanel() {
  const p = document.getElementById('skins-panel');
  if (p) p.style.display = 'none';
  document.getElementById('skn-result-ov')?.remove();
}
function switchSkinsTab(tab) {
  _skinsTab = tab;
  document.querySelectorAll('#skins-panel .rating-tab').forEach(b => b.classList.toggle('active', b.id === 'skintab-' + tab));
  _renderSkinsPanel();
}
function setSkinsFilter(f) { _skinsFilter = f; _renderSkinsPanel(); }

function _renderSkinsPanel() {
  const el = document.getElementById('skins-panel-body');
  if (!el) return;
  if (!_skinsState) { el.innerHTML = `<div class="rating-loading">${t('questLoading')}</div>`; return; }
  if (!_skinsState.enabled) { el.innerHTML = `<div class="rating-empty">${t('skinsOff')}</div>`; return; }
  el.innerHTML = (_skinsTab === 'gacha' ? _gachaHtml() : _collectionHtml())
    + `<div class="skn-credit">${_escHtml(t('skinsCredit'))}</div>`;
}

function _gachaHtml() {
  const bal = { nexum: window._nexumBalance || 0, gram: Number(window._gramBalance) || 0 };
  let html = `<div class="skn-info">${_escHtml(t('skinsInfo'))}</div>`;
  for (const b of Object.values(GACHA_BANNERS)) {
    const isGram = b.currency === 'gram';
    const cur = isGram ? 'GRAM' : 'Liberty';
    const fmt = n => Number(n).toLocaleString('ru-RU');
    const pityLeft = Math.max(1, b.pity.n - (Number(_skinsState.pity[b.id]) || 0));
    // Витрина: по одному скину каждой редкости баннера, старшие — первыми.
    const show = Object.keys(b.odds).slice().reverse()
      .map(r => SKINS.find(s => s.rarity === r)).filter(Boolean);
    const can1 = !_skinsBusy && bal[b.currency] >= b.cost;
    const can10 = !_skinsBusy && bal[b.currency] >= b.cost * 10;
    html += `<div class="skn-banner${isGram ? ' gram' : ''}">
      <div class="skn-banner-hdr">
        <span class="skn-banner-name">${_escHtml(t(isGram ? 'skinsBannerGram' : 'skinsBannerLiberty'))}</span>
        <span class="skn-banner-cost">${fmt(b.cost)} ${cur}</span>
      </div>
      <div class="skn-showcase">${show.map(s => _skinPreviewHtml(s.id, 64, 90)).join('')}</div>
      <div class="skn-odds">${t('skinsOdds')}: ${Object.entries(b.odds).map(([r, p]) =>
        `<span style="color:${_skinColor(r)}">${_skinRarName(r)} <b>${p}%</b></span>`).join('')}</div>
      <div class="skn-sub">${_escHtml(tVars('skinsPityFmt', { r: _skinRarName(b.pity.rarity), n: pityLeft }))}
        · ${_escHtml(tVars('skinsTenGuarFmt', { r: _skinRarName(b.tenGuarantee) }))}</div>
      <div class="skn-btns">
        <button class="skn-btn${can1 ? '' : ' disabled'}" onclick="gachaRoll('${b.id}',1)">${t('skinsRoll1')}<small>${fmt(b.cost)} ${cur}</small></button>
        <button class="skn-btn${can10 ? '' : ' disabled'}" onclick="gachaRoll('${b.id}',10)">${t('skinsRoll10')}<small>${fmt(b.cost * 10)} ${cur}</small></button>
      </div>
    </div>`;
  }
  return html;
}

function _collectionHtml() {
  const owned = _skinsState.owned || {};
  const total = SKINS.length, have = SKINS.filter(s => owned[s.id]).length;
  const rar = ['all', ...SKIN_RARITIES];
  let html = `<div class="skn-sub">${_escHtml(tVars('skinsOwnedFmt', { a: have, b: total }))}</div>`;
  html += `<div class="skn-filter">${rar.map(r => `<button class="${_skinsFilter === r ? 'active' : ''}" onclick="setSkinsFilter('${r}')"
    ${r !== 'all' ? `style="color:${_skinColor(r)}"` : ''}>${r === 'all' ? 'Все' : _skinRarName(r)}</button>`).join('')}</div>`;
  // «Без скина» — вернуть облик класса.
  html += '<div class="skn-grid">';
  if (_skinsFilter === 'all') {
    const none = !_skinsState.active;
    html += `<div class="skn-card${none ? ' active' : ''}" style="--rc:#aea599">
      <div class="skn-pv" style="width:80px;height:112px;display:flex;align-items:center;justify-content:center;margin:0 auto 4px;font-size:30px">🛡</div>
      <div class="skn-name">${_escHtml(t('skinsNone'))}</div><div class="skn-stats"></div>
      <button class="${none ? 'on' : ''}" ${none ? 'disabled' : ''} onclick="skinEquip(null)">${none ? t('skinsEquipped') : t('skinsEquip')}</button>
    </div>`;
  }
  // Свой класс — первыми: только их можно надеть. Чужие дают бонус из
  // коллекции за SKIN_OTHER_CLASS_PCT (skinTotalBonus, сервер).
  const myCls = player && player.type;
  const half = typeof SKIN_OTHER_CLASS_PCT === 'number' ? SKIN_OTHER_CLASS_PCT : 0.5;
  const list = SKINS.filter(s => _skinsFilter === 'all' || s.rarity === _skinsFilter)
    .slice().sort((a, b) => ((b.cls === myCls) - (a.cls === myCls))
      || (owned[b.id] ? 1 : 0) - (owned[a.id] ? 1 : 0) || SKIN_RARITIES.indexOf(b.rarity) - SKIN_RARITIES.indexOf(a.rarity));
  for (const s of list) {
    const o = owned[s.id];
    const own = s.cls === myCls;
    const on = own && _skinsState.active === s.id;
    const rc = _skinColor(s.rarity);
    const clsName = (typeof CHAR_DEF !== 'undefined' && CHAR_DEF[s.cls] && CHAR_DEF[s.cls].name) || s.cls;
    const btn = !o ? `<button disabled style="opacity:.5">${t('skinsLocked')}</button>`
      : own ? `<button class="${on ? 'on' : ''}" onclick="skinEquip(${on ? 'null' : `'${s.id}'`})">${on ? t('skinsUnequip') : t('skinsEquip')}</button>`
      : `<button disabled style="opacity:.85;color:#9fd8b8;border-color:rgba(80,175,149,.35);background:rgba(80,175,149,.08)">${tVars('skinsHalfFmt', { n: Math.round(half * 100) })}</button>`;
    html += `<div class="skn-card${o ? '' : ' locked'}${on ? ' active' : ''}" style="--rc:${rc}">
      <div style="position:absolute;top:5px;left:6px;font-size:9px;font-weight:800;padding:1px 5px;border-radius:5px;
        background:${own ? 'rgba(255,207,74,.18)' : 'rgba(209,204,197,.08)'};color:${own ? '#ffd98a' : '#9d917f'}">${_escHtml(clsName)}</div>
      ${_skinPreviewHtml(s.id, 80, 112)}
      <div class="skn-name">${_escHtml(s.name)}</div>
      <div class="skn-stars">${o ? _skinStars(o.stars) : _skinRarName(s.rarity)}</div>
      <div class="skn-stats">${_escHtml(_skinStatsText(s.id, o ? o.stars : 1, own ? 1 : half))}</div>
      ${btn}
    </div>`;
  }
  html += '</div>';
  return html;
}

// ── действия ─────────────────────────────────────────────────────────────
function gachaRoll(bannerId, count) {
  if (_skinsBusy) return;
  const b = GACHA_BANNERS[bannerId];
  if (!b) return;
  const bal = b.currency === 'gram' ? (Number(window._gramBalance) || 0) : (window._nexumBalance || 0);
  if (bal < b.cost * count) {
    if (typeof _marketToast === 'function') _marketToast(`Нужно ${(b.cost * count).toLocaleString('ru-RU')} ${b.currency === 'gram' ? 'GRAM' : 'Liberty'}`, 'err');
    return;
  }
  _skinsBusy = true;
  _renderSkinsPanel();
  if (typeof netGachaRoll === 'function') netGachaRoll(bannerId, count);
}
function skinEquip(id) {
  if (_skinsBusy) return;
  _skinsBusy = true;
  if (typeof netSkinEquip === 'function') netSkinEquip(id);
}

// ── ответы сервера ───────────────────────────────────────────────────────
function onSkinsState(st) {
  _skinsState = st || { enabled: false };
  _skinsBusy = false;
  if (_skinsPanelOpen()) _renderSkinsPanel();
}
function onSkinError(msg) {
  _skinsBusy = false;
  if (msg && typeof _marketToast === 'function') _marketToast(msg, 'err');
  if (_skinsPanelOpen()) _renderSkinsPanel();
}
function onGachaResult(res) {
  _skinsBusy = false;
  if (res && res.state) _skinsState = res.state;
  if (_skinsPanelOpen()) _renderSkinsPanel();
  if (!res || !Array.isArray(res.results)) return;
  if (typeof Sound !== 'undefined' && Sound.loot) Sound.loot();
  document.getElementById('skn-result-ov')?.remove();
  const ov = document.createElement('div');
  ov.id = 'skn-result-ov';
  ov.onclick = (e) => { if (e.target === ov) ov.remove(); };
  ov.innerHTML = `<div class="skn-res-grid">${res.results.map((r, i) => {
    const s = skinById(r.skinId);
    const rc = _skinColor(r.rarity);
    return `<div class="skn-res ${r.rarity}" style="--rc:${rc};animation-delay:${i * 0.12}s">
      ${r.isNew ? `<span class="skn-res-badge">${t('skinsNew')}</span>` : ''}
      ${_skinPreviewHtml(r.skinId, 84, 118)}
      <div class="skn-name" style="min-height:0">${_escHtml(s ? s.name : r.skinId)}</div>
      <div class="skn-stars">${_skinStars(r.stars)}</div>
      ${r.refund ? `<div class="skn-res-ref">${_escHtml(tVars('skinsRefundFmt', { n: r.refund.toLocaleString('ru-RU') }))}</div>` : ''}
    </div>`;
  }).join('')}</div>
  <button class="skn-btn" onclick="document.getElementById('skn-result-ov').remove()">${t('skinsOk')}</button>`;
  (document.getElementById('skins-panel') || document.getElementById('app')).appendChild(ov);
}
