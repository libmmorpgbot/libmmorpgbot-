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

// Превью скина — портрет images/skins/<id>/portrait.png: персонаж в три
// четверти, собранный из слоёв пака в родном разрешении (чётче кадра листа
// 128×128), с родным оружием и контровым светом. Ноги — по низу рамки.
function _skinPreviewHtml(id, w, h) {
  return `<div class="skn-pv" style="width:${w}px;height:${h}px;background-image:url('images/skins/${id}/portrait.png?v=1');background-size:auto 100%;background-position:50% 100%"></div>`;
}

function _skinStatsText(id, stars, mult = 1) {
  const wf = typeof wskinById === 'function' && wskinById(id);
  const fn = wf ? wskinBonusFor : skinBonusFor;
  if (typeof fn !== 'function') return '';
  const raw = fn(id, stars || 1);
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
// Навык (эпик/легендарка) и пассивка (легендарка) скина — строкой для
// карточки коллекции. Работают только у НАДЕТОГО скина своего класса.
function _skinGrantHtml(id, stars) {
  if (typeof skinSkillOf !== 'function') return '';
  const st = Math.max(1, stars || 1);
  const ss = skinSkillOf(id, st), sp = skinPassiveOf(id, st);
  if (!ss && !sp) return '';
  const p = [];
  if (ss) {
    const d = skinSkillDefOf(ss.key);
    if (d) p.push(`<img src="${skinSkillImg(ss.key)}" width="16" height="16" style="vertical-align:-3px;border-radius:3px"> ${_escHtml(d.name)} <span style="opacity:.7">ур.${ss.level}</span><br><span style="opacity:.75;font-weight:400">${_escHtml(skinSkillDesc(d))}</span>`);
  }
  if (sp) p.push(`✧ ${_escHtml(sp.def.name)} <span style="opacity:.7">ур.${sp.level}</span>`);
  return `<div class="skn-stats" style="color:#ffb347">${p.join('<br>')}</div>`;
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
  // Качество графики (Настройки): «высокое» — лучи на баннерах вращаются,
  // «низкое» — сцены баннеров стоят совсем, без искр и парения.
  const q = typeof gfxQuality === 'function' ? gfxQuality() : 'mid';
  p.classList.toggle('gfx-hi', q === 'high');
  p.classList.toggle('gfx-lo', q === 'low');
  switchSkinsTab(_skinsTab);
  if (typeof netSkinsSync === 'function') netSkinsSync();
}
function closeSkinsPanel() {
  if (_bannerObs) { _bannerObs.disconnect(); _bannerObs = null; }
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
  el.innerHTML = (_skinsTab === 'gacha' ? _gachaHtml() : _skinsTab === 'weapons' ? _weaponsHtml() : _collectionHtml())
    + `<div class="skn-credit">${_escHtml(t('skinsCredit'))}</div>`;
  _watchLiveBanners(el);
}
// Лучи, искры, парение приза и блик кнопки ×10 идут только у баннера, который
// сейчас в кадре (класс .live): четыре сцены, крутящиеся сразу, отнимали
// кадры на слабых телефонах, а увидеть можно одну-две.
let _bannerObs = null;
function _watchLiveBanners(root) {
  if (_bannerObs) { _bannerObs.disconnect(); _bannerObs = null; }
  const list = root.querySelectorAll('.skn-banner');
  if (!list.length) return;
  if (typeof IntersectionObserver !== 'function') { list.forEach(b => b.classList.add('live')); return; }
  _bannerObs = new IntersectionObserver(es => es.forEach(e => e.target.classList.toggle('live', e.isIntersecting)),
    { root, threshold: 0.35 });
  list.forEach(b => _bannerObs.observe(b));
}

// Тема баннера: фон сцены и цвет лучей.
const _BANNER_THEME = { liberty: 'steel', gram: 'royal', arsenal: 'ember', armory: 'abyss' };
// Главный приз витрины меняется раз в сутки, чтобы баннер «жил».
function _dayPick(list) {
  if (!list.length) return null;
  return list[Math.floor(Date.now() / 86400000) % list.length];
}
function _bannerShow(b) {
  const isW = b.pool === 'wskin';
  const myCls = player && player.type;
  // по одному предмету каждой редкости баннера, старшие — первыми
  return Object.keys(b.odds).slice().reverse().map(r => {
    if (isW) {
      // призыв даёт модели любого вида оружия — на витрине тоже все виды
      const all = WSKIN_MODELS.filter(m => m.rarity === r);
      const fresh = all.filter(m => m.layer.startsWith('X'));   // новые формы — на витрину в первую очередь
      return _dayPick(fresh.length ? fresh : all.length ? all : WSKINS.filter(w => w.rarity === r));
    }
    const own = SKINS.filter(s => s.rarity === r && s.cls === myCls);
    return _dayPick(own.length ? own : SKINS.filter(s => s.rarity === r));
  }).filter(Boolean);
}
// Сколько осталось до конца акции: «3 д 5 ч» / «5 ч 12 мин».
function _saleLeft(until) {
  const m = Math.max(1, Math.floor((until - Date.now()) / 60000));
  const d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60), mm = m % 60;
  return d ? tVars('skinsLeftDH', { d, h }) : tVars('skinsLeftHM', { h, m: mm });
}
function _gachaHtml() {
  const bal = { nexum: window._nexumBalance || 0, gram: Number(window._gramBalance) || 0 };
  let html = `<details class="skn-info"><summary>${_escHtml(t('skinsHow'))}</summary>${_escHtml(t('skinsInfo'))}</details>`;
  for (const b of Object.values(GACHA_BANNERS)) {
    const isGram = b.currency === 'gram';
    const isW = b.pool === 'wskin';
    const cur = isGram ? 'GRAM' : 'Liberty';
    const fmt = n => Number(n).toLocaleString('ru-RU');
    const done = Number(_skinsState.pity[b.id]) || 0;
    const pityLeft = Math.max(1, b.pity.n - done);
    const pityPct = Math.min(100, Math.round(done / b.pity.n * 100));
    const show = _bannerShow(b);
    const top = Object.keys(b.odds).slice(-1)[0];
    const can1 = !_skinsBusy && bal[b.currency] >= b.cost;
    const cost10 = gachaCost(b, 10), sale = gachaSaleOf(b, 10);
    const can10 = !_skinsBusy && bal[b.currency] >= cost10;
    const pv = (it, big) => isW ? _wskinIconHtml(it, big ? 112 : 60)
      : _skinPreviewHtml(it.id, big ? 118 : 66, big ? 166 : 92);
    const side = it => it ? `<div class="skn-hero-item" style="--rc:${_skinColor(it.rarity)}">${pv(it, false)}</div>` : '<div></div>';
    const name = t(isW ? (isGram ? 'skinsBannerArmory' : 'skinsBannerArsenal') : isGram ? 'skinsBannerGram' : 'skinsBannerLiberty');
    html += `<div class="skn-banner th-${_BANNER_THEME[b.id] || 'steel'}" style="--tc:${_skinColor(top)}">
      <div class="skn-hero">
        <div class="skn-rays"></div><div class="skn-embers"></div>
        ${side(show[1])}
        <div class="skn-hero-item main" style="--rc:${_skinColor(show[0] && show[0].rarity)}">${show[0] ? pv(show[0], true) : ''}</div>
        ${side(show[2])}
        <div class="skn-hero-tag">${_escHtml(t('skinsTopPrize'))} · <b>${_skinRarName(top)}</b>
          ${show[0] ? `<span style="color:${_skinColor(show[0].rarity)}">${_escHtml(show[0].name)}</span>` : ''}</div>
        <div class="skn-hero-cost">${fmt(b.cost)} ${cur}</div>
        <div class="skn-banner-name">${_escHtml(name)}</div>
      </div>
      <div class="skn-banner-body">
        ${sale ? `<div class="skn-sale-bar">${_escHtml(tVars('skinsSaleFmt', { p: sale.pct, t: _saleLeft(sale.until) }))}</div>` : ''}
        <div class="skn-odds">${Object.entries(b.odds).map(([r, p]) =>
          `<span class="skn-chip" style="--rc:${_skinColor(r)}"><i></i>${_skinRarName(r)} <b>${p}%</b></span>`).join('')}</div>
        <div class="skn-pity">
          <div class="skn-pity-lbl"><span>${_escHtml(tVars('skinsPityFmt', { r: _skinRarName(b.pity.rarity), n: pityLeft }))}</span><span>${done}/${b.pity.n}</span></div>
          <div class="skn-pity-bar" style="--rc:${_skinColor(b.pity.rarity)}"><i style="width:${pityPct}%"></i></div>
        </div>
        <div class="skn-btns">
          <button class="skn-btn${can1 ? '' : ' disabled'}" onclick="gachaRoll('${b.id}',1)">${t('skinsRoll1')}<small>${fmt(b.cost)} ${cur}</small></button>
          <button class="skn-btn x10${can10 ? '' : ' disabled'}" onclick="gachaRoll('${b.id}',10)">${t('skinsRoll10')}
            ${sale ? `<span class="skn-sale-rib">−${sale.pct}%</span>` : ''}
            <small>${sale ? `<s>${fmt(b.cost * 10)}</s> ` : ''}${fmt(cost10)} ${cur}</small>
            <span class="skn-btn-tag" style="--rc:${_skinColor(b.tenGuarantee)}">${_escHtml(tVars('skinsTenGuarFmt', { r: _skinRarName(b.tenGuarantee) }))}</span></button>
        </div>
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
  html += `<div class="skn-sub" style="color:#8fd3ff">${_escHtml(t('skinsLookInfo'))}</div>`;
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
      ${_lookBtn('s', null)}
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
    const inBag = typeof countMaterial === 'function' ? countMaterial(s.id) : 0;
    const actBtn = inBag ? `<button style="margin-bottom:4px;background:rgba(255,207,74,.15);border-color:rgba(255,207,74,.5)" onclick="skinActivate('${s.id}')">${tVars('skinsActivateFmt', { n: inBag })}</button>` : '';
    const btn = actBtn + (!o ? `<button disabled style="opacity:.5">${t('skinsLocked')}</button>`
      : own ? `<button class="${on ? 'on' : ''}" onclick="skinEquip(${on ? 'null' : `'${s.id}'`})">${on ? t('skinsUnequip') : t('skinsEquip')}</button>`
      : `<button disabled style="opacity:.85;color:#9fd8b8;border-color:rgba(80,175,149,.35);background:rgba(80,175,149,.08)">${tVars('skinsHalfFmt', { n: Math.round(half * 100) })}</button>`);
    const look = o && own ? _lookBtn('s', s.id) : '';
    html += `<div class="skn-card r-${s.rarity}${o ? '' : ' locked'}${on ? ' active' : ''}" style="--rc:${rc}">
      <div style="position:absolute;top:5px;left:6px;font-size:9px;font-weight:800;padding:1px 5px;border-radius:5px;
        background:${own ? 'rgba(255,207,74,.18)' : 'rgba(209,204,197,.08)'};color:${own ? '#ffd98a' : '#9d917f'}">${_escHtml(clsName)}</div>
      ${_skinPreviewHtml(s.id, 80, 112)}
      <div class="skn-name">${_escHtml(s.name)}</div>
      <div class="skn-stars">${o ? _skinStars(o.stars) : _skinRarName(s.rarity)}</div>
      <div class="skn-stats">${_escHtml(_skinStatsText(s.id, o ? o.stars : 1, own ? 1 : half))}</div>
      ${_skinGrantHtml(s.id, o ? o.stars : 1)}
      ${btn}
      ${look}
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
  const need = gachaCost(b, count);
  if (bal < need) {
    if (typeof _marketToast === 'function') _marketToast(`Нужно ${need.toLocaleString('ru-RU')} ${b.currency === 'gram' ? 'GRAM' : 'Liberty'}`, 'err');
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

// ── облик (трансмог) ─────────────────────────────────────────────────────
// Надетое (active / wequip) даёт статы и навыки; облик (look) — что видно.
// slot 's' | 'm' | 'f'. Что показано сейчас — тем же правилом, что у
// сервера (stats.compute): годный облик из коллекции, иначе надетое.
function _lookShown(slot) {
  const st = _skinsState || {};
  const lk = (st.look || {})[slot];
  const eqv = slot === 's' ? (st.active || null) : ((st.wequip || {})[slot === 'm' ? 'model' : 'fx'] || null);
  if (lk === '-') return null;
  if (!lk) return eqv;
  if (slot === 's') { const k = skinById(lk); return k && (st.owned || {})[lk] && player && k.cls === player.type ? lk : eqv; }
  const w = wskinById(lk);
  const ok = w && (st.wowned || {})[lk] && (slot === 'f' ? w.type === 'fx' : (w.type === 'model' && player && w.kind === WSKIN_KIND_OF_CLS[player.type]));
  return ok ? lk : eqv;
}
function _lookBtn(slot, id) {
  const on = _lookShown(slot) === id;
  const arg = id == null ? "'-'" : `'${id}'`;
  return `<button class="skn-look${on ? ' on' : ''}" ${on ? 'disabled' : ''} style="margin-top:4px;font-size:11px;${on ? 'color:#8fd3ff;border-color:rgba(120,190,255,.55);background:rgba(120,190,255,.12)' : ''}"
    onclick="skinLook('${slot}',${arg})">${on ? t('skinsLookOn') : t('skinsLookShow')}</button>`;
}
function skinLook(slot, id) {
  if (_skinsBusy) return;
  const st = _skinsState || {};
  const eqv = slot === 's' ? (st.active || null) : ((st.wequip || {})[slot === 'm' ? 'model' : 'fx'] || null);
  // Облик совпал с надетым — хранить его незачем: «как надето».
  const v = (id === '-' ? null : id) === eqv ? null : id;
  _skinsBusy = true;
  if (typeof netSkinLook === 'function') netSkinLook(slot, v);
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
  const best = res.results.reduce((m, r) => SKIN_RARITIES.indexOf(r.rarity) > SKIN_RARITIES.indexOf(m) ? r.rarity : m, 'common');
  ov.className = 'best-' + best;
  ov.style.setProperty('--bc', _skinColor(best));
  ov.onclick = (e) => { if (e.target === ov) ov.remove(); };
  ov.innerHTML = `<div class="skn-res-rays"></div><div class="skn-res-flash"></div><div class="skn-res-grid">${res.results.map((r, i) => {
    const w = r.wskin && typeof wskinById === 'function' ? wskinById(r.skinId) : null;
    const s = w ? null : skinById(r.skinId);
    const rc = _skinColor(r.rarity);
    return `<div class="skn-res ${r.rarity}" style="--rc:${rc};animation-delay:${i * 0.12}s">
      ${r.isNew ? `<span class="skn-res-badge">${t('skinsNew')}</span>` : ''}
      ${w ? `<div style="height:118px;display:flex;align-items:center;justify-content:center">${_wskinIconHtml(w, 84)}</div>` : _skinPreviewHtml(r.skinId, 84, 118)}
      <div class="skn-name" style="min-height:0">${_escHtml(w ? w.name : s ? s.name : r.skinId)}</div>
      <div class="skn-res-ref" style="color:#cfc4ad">${_escHtml(w ? _wskinSub(w) : s ? _skinClsName(s.cls) : '')}</div>
    </div>`;
  }).join('')}</div>
  <div style="color:#cfc4ad;font-size:12px;margin-top:12px;text-align:center">${_escHtml(t('skinsToBag'))}</div>
  <button class="skn-btn" onclick="document.getElementById('skn-result-ov').remove()">${t('skinsOk')}</button>`;
  (document.getElementById('skins-panel') || document.getElementById('app')).appendChild(ov);
}


// ── скин-предмет в сумке ─────────────────────────────────────────────────
function _skinClsName(cls) {
  return (typeof CHAR_DEF !== 'undefined' && CHAR_DEF[cls] && CHAR_DEF[cls].name) || cls || '';
}
let _skinActBusy = false;
function skinActivate(skinId, qty) {
  if (_skinActBusy) return;
  _skinActBusy = true;
  if (typeof netSkinActivate === 'function') netSkinActivate(skinId, qty || 1);
}
function onSkinActivated(res) {
  _skinActBusy = false;
  if (res && res.state) _skinsState = res.state;
  if (typeof Sound !== 'undefined' && Sound.loot) Sound.loot();
  const w = res && res.wskinId && typeof wskinById === 'function' ? wskinById(res.wskinId) : null;
  if (w && typeof _marketToast === 'function') {
    _marketToast(res.refund ? tVars('skinsActRefundFmt', { name: w.name, n: res.refund.toLocaleString('ru-RU') })
      : res.isNew ? tVars('wskinsActNewFmt', { name: w.name }) : tVars('skinsActStarFmt', { name: w.name, n: res.stars }), 'ok');
  }
  const s = res && !w && skinById(res.skinId);
  if (s && typeof _marketToast === 'function') {
    _marketToast(res.refund ? tVars('skinsActRefundFmt', { name: s.name, n: res.refund.toLocaleString('ru-RU') })
      : res.isNew ? tVars('skinsActNewFmt', { name: s.name }) : tVars('skinsActStarFmt', { name: s.name, n: res.stars }), 'ok');
  }
  if (typeof closeInvItemModal === 'function') closeInvItemModal();
  if (_skinsPanelOpen()) _renderSkinsPanel();
}
function openSkinItemModal(idx) {
  const it = player && player.inventory[idx];
  const s = it && skinById(it.skinId || it.id);
  if (!s) return;
  if (typeof closeInvItemModal === 'function') closeInvItemModal();
  const rc = _skinColor(s.rarity);
  const own = player.type === s.cls;
  const half = typeof SKIN_OTHER_CLASS_PCT === 'number' ? SKIN_OTHER_CLASS_PCT : 0.5;
  const have = (_skinsState && _skinsState.owned && _skinsState.owned[s.id]) || null;
  const qty = it.qty || 1;
  const ov = document.createElement('div');
  ov.id = 'inv-item-modal-ov';
  ov.className = 'imod-overlay';
  ov.onclick = closeInvItemModal;
  ov.innerHTML = `<div class="imod-box" onclick="event.stopPropagation()" style="max-width:340px">
    <div class="imod-hdr">
      <span class="imod-big-icon">${_itemIcon(it, 52)}</span>
      <div class="imod-title-block">
        <div class="imod-name" style="color:${rc}">${_escHtml(s.name)}${qty > 1 ? ` <span style="color:#cfc0ad">×${qty}</span>` : ''}</div>
        <div class="imod-sub"><span style="color:${rc}">${_skinRarName(s.rarity)}</span> · ${t('skinsBtn')} · <span style="color:${own ? '#ffd98a' : '#9d917f'}">${_escHtml(_skinClsName(s.cls))}</span></div>
      </div>
      <button class="npc-close" onclick="closeInvItemModal()" style="touch-action:manipulation">✕</button>
    </div>
    <div style="display:flex;justify-content:center;margin:4px 0 8px">${_skinPreviewHtml(s.id, 110, 150)}</div>
    <div class="imod-stats" style="font-size:12px">${_escHtml(_skinStatsText(s.id, 1, 1))}</div>
    <div style="font-size:11px;color:#a3957c;line-height:1.45;margin:8px 0">${_escHtml(own ? t('skinsItemOwnHint') : tVars('skinsItemOtherHintFmt', { n: Math.round(half * 100) }))}
      ${have ? `<br>${_escHtml(tVars('skinsItemHaveFmt', { n: have.stars }))}` : ''}</div>
    <div class="imod-btns">
      <button class="imod-btn imod-equip" onclick="skinActivate('${s.id}',1)">${t('skinsActivate')}</button>
      ${qty > 1 ? `<button class="imod-btn" style="background:linear-gradient(135deg,#3a2c0c,#6b4e14);color:#ffd46a" onclick="skinActivate('${s.id}',${qty})">${tVars('skinsActivateAllFmt', { n: qty })}</button>` : ''}
    </div>
    ${typeof _chatShareBtnHtml === 'function' ? _chatShareBtnHtml(it) : ''}
    <div style="font-size:10px;color:#72685a;text-align:center;margin-top:8px">${_escHtml(t('skinsItemMarketHint'))}</div>
  </div>`;
  document.getElementById('app').appendChild(ov);
  if (!_skinsState && typeof netSkinsSync === 'function') netSkinsSync();
}


// ═══════════════════════════════════════════════════════════════════════════
//  СКИНЫ ОРУЖИЯ — вкладка «Оружие», предмет в сумке
// ═══════════════════════════════════════════════════════════════════════════
// Модель и эффект надеваются порознь (netWskinEquip); видны только поверх
// скина персонажа (weaponLayerKeyOf, js/sprites.js). Всё решает сервер
// (repos/skins.js wEquip / wActivate).
let _wskinBusy = false;
function _wskinImg(w) {
  return wskinIconPath(w).slice(1) + '?v=1';
}
function _wskinIconHtml(w, size) {
  const rc = _skinColor(w.rarity);
  const glow = w.type === 'fx' ? `box-shadow:0 0 ${Math.round(size / 5)}px ${w.color}, inset 0 0 ${Math.round(size / 6)}px ${w.color}55;` : '';
  return `<div class="wsk-ico" style="width:${size}px;height:${size}px;border-color:${rc};${glow}">
    <img src="${_wskinImg(w)}" alt="" style="width:${Math.round(size * 0.86)}px;height:${Math.round(size * 0.86)}px"></div>`;
}
// Пассивки скина оружия (эпик — одна, легендарка — две) — строкой для
// карточки и окна предмета. Уровень — от звёзд.
function _wskinGrantHtml(id, stars) {
  if (typeof wskinPassivesOf !== 'function') return '';
  const ps = wskinPassivesOf(id, Math.max(1, stars || 1));
  if (!ps.length) return '';
  return `<div class="skn-stats" style="color:#ffb347">${ps.map(p =>
    `<img src="${p.def.img}" width="14" height="14" style="vertical-align:-3px;border-radius:3px"> ${_escHtml(p.def.name)} <span style="opacity:.7">ур.${p.level}</span>`).join('<br>')}</div>`;
}
function _wskinSub(w) {
  return w.type === 'fx' ? t('wskinsFx') : (WSKIN_KIND_NAME[w.kind] || '');
}
function _weaponsHtml() {
  const wo = _skinsState.wowned || {};
  const eq = _skinsState.wequip || {};
  const myKind = player && WSKIN_KIND_OF_CLS[player.type];
  let html = `<details class="skn-info"><summary>${_escHtml(t('skinsHow'))}</summary>${_escHtml(t('wskinsInfo'))}</details>`;
  html += `<div class="skn-sub" style="color:#8fd3ff">${_escHtml(t('skinsLookInfo'))}</div>`;
  if (!_lookShown('s')) html += `<div class="skn-sub" style="color:#ffb347">${_escHtml(t('wskinsNeedSkin'))}</div>`;
  // Ненадетые скины оружия (и модели чужого вида, которые надеть нельзя) из
  // коллекции дают долю статов (SKIN_OTHER_CLASS_PCT, stats.compute на
  // сервере) — как скины чужих классов; надетые — целиком.
  const _half = typeof SKIN_OTHER_CLASS_PCT === 'number' ? SKIN_OTHER_CLASS_PCT : 0.5;
  const card = (w, on, own, inKind) => {
    const inBag = typeof countMaterial === 'function' ? countMaterial(w.id) : 0;
    const act = inBag ? `<button style="margin-bottom:4px;background:rgba(255,207,74,.15);border-color:rgba(255,207,74,.5)" onclick="wskinActivate('${w.id}')">${tVars('skinsActivateFmt', { n: inBag })}</button>` : '';
    const btn = act + (!own ? `<button disabled style="opacity:.5">${t('skinsLocked')}</button>`
      : !inKind ? `<button disabled style="opacity:.85;color:#9fd8b8;border-color:rgba(80,175,149,.35);background:rgba(80,175,149,.08)">${tVars('skinsHalfFmt', { n: Math.round(_half * 100) })}</button>`
      : `<button class="${on ? 'on' : ''}" onclick="wskinEquip('${w.type}',${on ? 'null' : `'${w.id}'`})">${on ? t('skinsUnequip') : t('skinsEquip')}</button>`);
    return `<div class="skn-card r-${w.rarity}${own ? '' : ' locked'}${on ? ' active' : ''}" style="--rc:${_skinColor(w.rarity)}">
      <div style="display:flex;justify-content:center;margin:6px 0 4px">${_wskinIconHtml(w, 64)}</div>
      <div class="skn-name">${_escHtml(w.name)}</div>
      <div class="skn-stars">${wo[w.id] ? _skinStars(wo[w.id].stars || 1) : ''}</div>
      <div class="skn-stars" style="color:${_skinColor(w.rarity)}">${_skinRarName(w.rarity)} · ${_escHtml(_wskinSub(w))}</div>
      <div class="skn-stats">${_escHtml(_skinStatsText(w.id, wo[w.id] ? wo[w.id].stars : 1, on ? 1 : _half))}</div>
      ${_wskinGrantHtml(w.id, wo[w.id] ? wo[w.id].stars : 1)}
      ${btn}
      ${own && inKind ? _lookBtn(w.type === 'fx' ? 'f' : 'm', w.id) : ''}
    </div>`;
  };
  const noneCard = (label, on, kind) => `<div class="skn-card${on ? ' active' : ''}" style="--rc:#aea599">
      <div style="height:70px;display:flex;align-items:center;justify-content:center;font-size:28px">${kind === 'fx' ? '○' : '🗡'}</div>
      <div class="skn-name">${_escHtml(label)}</div><div class="skn-stars"></div>
      <button class="${on ? 'on' : ''}" ${on ? 'disabled' : ''} onclick="wskinEquip('${kind}',null)">${on ? t('skinsEquipped') : t('skinsEquip')}</button>
      ${_lookBtn(kind === 'fx' ? 'f' : 'm', null)}
    </div>`;
  const rk = r => SKIN_RARITIES.indexOf(r);
  // Модели: своего вида — первыми, внутри — что есть, потом по редкости.
  const models = WSKIN_MODELS.slice().sort((a, b) => ((b.kind === myKind) - (a.kind === myKind))
    || (wo[b.id] ? 1 : 0) - (wo[a.id] ? 1 : 0) || rk(b.rarity) - rk(a.rarity));
  html += `<div class="skn-sect">${_escHtml(t('wskinsModels'))} · ${_escHtml(tVars('wskinsKindFmt', { k: WSKIN_KIND_NAME[myKind] || '?' }))}</div>`;
  html += `<div class="skn-grid">${noneCard(t('wskinsNative'), !eq.model, 'model')}${models.map(w => card(w, eq.model === w.id, !!wo[w.id], w.kind === myKind)).join('')}</div>`;
  const fxs = WSKIN_FX.slice().sort((a, b) => (wo[b.id] ? 1 : 0) - (wo[a.id] ? 1 : 0) || rk(b.rarity) - rk(a.rarity));
  html += `<div class="skn-sect">${_escHtml(t('wskinsFx'))}</div>`;
  html += `<div class="skn-grid">${noneCard(t('wskinsNoFx'), !eq.fx, 'fx')}${fxs.map(w => card(w, eq.fx === w.id, !!wo[w.id], true)).join('')}</div>`;
  return html;
}
function wskinEquip(kind, id) {
  if (_skinsBusy) return;
  _skinsBusy = true;
  if (typeof netWskinEquip === 'function') netWskinEquip(kind, id);
}
function wskinActivate(id, qty) {
  if (_skinActBusy) return;
  _skinActBusy = true;
  if (typeof netWskinActivate === 'function') netWskinActivate(id, qty || 1);
}
function openWskinItemModal(idx) {
  const it = player && player.inventory[idx];
  const w = it && typeof wskinById === 'function' ? wskinById(it.wskinId || it.id) : null;
  if (!w) return;
  if (typeof closeInvItemModal === 'function') closeInvItemModal();
  const rc = _skinColor(w.rarity);
  const qty = it.qty || 1;
  const ov = document.createElement('div');
  ov.id = 'inv-item-modal-ov';
  ov.className = 'imod-overlay';
  ov.onclick = closeInvItemModal;
  ov.innerHTML = `<div class="imod-box" onclick="event.stopPropagation()" style="max-width:340px">
    <div class="imod-hdr">
      <span class="imod-big-icon">${_itemIcon(it, 52)}</span>
      <div class="imod-title-block">
        <div class="imod-name" style="color:${rc}">${_escHtml(w.name)}${qty > 1 ? ` <span style="color:#cfc0ad">×${qty}</span>` : ''}</div>
        <div class="imod-sub"><span style="color:${rc}">${_skinRarName(w.rarity)}</span> · ${_escHtml(_wskinSub(w))}</div>
      </div>
      <button class="npc-close" onclick="closeInvItemModal()" style="touch-action:manipulation">✕</button>
    </div>
    <div style="display:flex;justify-content:center;margin:4px 0 8px">${_wskinIconHtml(w, 110)}</div>
    <div style="font-size:12px;color:#9fd8b8;text-align:center;font-weight:700">${_escHtml(_skinStatsText(w.id, 1))}</div>
    <div style="text-align:center">${_wskinGrantHtml(w.id, 1)}</div>
    <div style="font-size:11px;color:#a3957c;line-height:1.45;margin:8px 0">${_escHtml(t('wskinsInfo'))}<br><br>${_escHtml(t('wskinsItemHint'))}</div>
    <div class="imod-btns">
      <button class="imod-btn imod-equip" onclick="wskinActivate('${w.id}',1)">${t('skinsActivate')}</button>
      ${qty > 1 ? `<button class="imod-btn" style="background:linear-gradient(135deg,#3a2c0c,#6b4e14);color:#ffd46a" onclick="wskinActivate('${w.id}',${qty})">${tVars('skinsActivateAllFmt', { n: qty })}</button>` : ''}
    </div>
    ${typeof _chatShareBtnHtml === 'function' ? _chatShareBtnHtml(it) : ''}
    <div style="font-size:10px;color:#72685a;text-align:center;margin-top:8px">${_escHtml(t('skinsItemMarketHint'))}</div>
  </div>`;
  document.getElementById('app').appendChild(ov);
  if (!_skinsState && typeof netSkinsSync === 'function') netSkinsSync();
}
