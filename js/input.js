const SKILL_SZ  = hud(48);   // skill-button diameter (they ride the fan's arc)
const POTION_R  = hud(26);

// ─────────────────────────────────────────────────────────
//  ACTION FAN  (bottom-right)
// ─────────────────────────────────────────────────────────
// Every right-hand control is polar around a single pivot instead of the old
// stacked 2x2 grid: the manual-attack button sits ON the pivot, the four
// skills ride an arc around it, potion and target sit on a wider arc above,
// the АВТО/РУЧ chip rides the potion button's own ray a bit further out (so
// it renders directly above it, same size as it — see getAutoBtnPos), and
// the buff/debuff chips follow an outer arc of their own (drawBuffStrip,
// js/ui.js). Angles are
// canvas-standard — y grows downward, so -90° is straight up and -180°
// straight left — and the pivot is pinned to the bottom-right corner, so the
// whole cluster follows the screen size without any piece needing a layout
// rule of its own. Anything new that wants a place on the fan should ask
// fanPos() for it rather than hardcoding coordinates.
// Радиусы и отступы — через hud() (js/constants.js): весь веер обязан
// уменьшаться ЦЕЛИКОМ, иначе кнопки сойдут со своей дуги. Углы ниже не
// масштабируются и не должны: угол не имеет размера.
const FAN_MX = hud(64), FAN_MY = hud(70);  // pivot inset from the right edge / nav bar
const FAN_R_ATK   = hud(40);     // attack button — drawn on the pivot itself
const FAN_R_SKILL = hud(96);     // the four skill buttons
const FAN_R_OUTER = hud(192);    // potion / target
const FAN_A_SKILL  = -74;        // topmost skill …
const FAN_A_STEP   = -37;        // … and counter-clockwise from there
const FAN_A_POTION = -84;
const FAN_A_TARGET = -104;
const FAN_A_CPPOT  = -124;      // банка ЦП — та же дуга, левее цели

function fanCenter() { return { x: W - FAN_MX, y: H - NAV_H - FAN_MY }; }

function fanPos(r, deg) {
  const c = fanCenter(), a = deg * Math.PI / 180;
  return { x: c.x + r * Math.cos(a), y: c.y + r * Math.sin(a) };
}

// С доп. навыками (руна X и/или скин Y) дуга навыков сжимается: в обычной
// раскладке 5-е место (-222°) уходит ниже хаба на ~18px и залезает под
// нижнее меню. Сжатая дуга (-66°, шаг -34°) вмещает пять кнопок, нижняя
// остаётся над навбаром; шестая (руна + скин сразу) встаёт на внешнюю дугу
// зелья/цели, левее банки ЦП. Без доп. навыков — раскладка прежняя.
const FAN_A_SKILL_TIGHT = -66;
const FAN_A_STEP_TIGHT  = -34;
const FAN_A_SEAT6       = -142;
function fanExtraSeats() {
  const p = (typeof player !== 'undefined') ? player : null;
  // Место навыка скина есть всегда: без эпического/легендарного скина
  // кнопка рисуется пустой, с подписью «Скин» (drawSkillButtons).
  return p ? (p.foreignSkill ? 1 : 0) + 1 : 0;
}
function fanSkillAngle(idx) {
  return fanExtraSeats() ? FAN_A_SKILL_TIGHT + idx * FAN_A_STEP_TIGHT : FAN_A_SKILL + idx * FAN_A_STEP;
}
function fanSeatPos(idx) {
  return idx >= 5 ? fanPos(FAN_R_OUTER, FAN_A_SEAT6) : fanPos(FAN_R_SKILL, fanSkillAngle(idx));
}
// Кнопка навыка надетого скина (SKIN_SKILL_KEY): сразу за способностью руны,
// если она есть, иначе на её месте.
function skinSkillSeatIdx() { return (typeof player !== 'undefined' && player && player.foreignSkill) ? 5 : 4; }
function getSkinSkillBtnPos() { return getSkillBtnPos(skinSkillSeatIdx(), 'skillY'); }

// Cached joystick center — recomputed only on resize via updateJoyCenter()
const _joyCenter = { x: 0, y: 0 };
function joyCenter() { return _joyCenter; }
// hudOverride (js/ui.js) is the one seam every position below goes through:
// a player who dragged this element in openHudEditMode gets its saved spot
// back instead of the usual fanPos() formula — everything else about the
// element (radius, draw code, hit test) stays exactly the same either way.
function updateJoyCenter() {
  const o = (typeof hudOverride === 'function') ? hudOverride('joystick') : null;
  if (o) { _joyCenter.x = o.x; _joyCenter.y = o.y; return; }
  _joyCenter.x = W * 0.27; _joyCenter.y = H - NAV_H - hud(130);
}

function _inJoyZone(cx, cy) {
  const jc = joyCenter();
  return cx < W * 0.5 && cy > H * 0.45 && cy < H - NAV_H &&
         dist(cx, cy, jc.x, jc.y) < JOY_R * 1.35;
}

// Skill button `idx`, counted from the top of the arc down. x/y/w/h is the
// bounding box (what the gradient cache and the drawing code read); cx/cy/r
// is the circle actually drawn and hit-tested.
const _SKILL_HUD_IDS = ['skillQ', 'skillW', 'skillE', 'skillR', 'skillX'];
// hudId — для навыка скина (skillY): его место на дуге плавает (4-е без
// способности руны, 5-е с ней), а сохранённая перестановка — своя.
function getSkillBtnPos(idx, hudId) {
  const r = SKILL_SZ / 2;
  const p0 = fanSeatPos(idx);
  const o = (typeof hudOverride === 'function') ? hudOverride(hudId || _SKILL_HUD_IDS[idx]) : null;
  const p = o || p0;
  return { x: p.x - r, y: p.y - r, w: SKILL_SZ, h: SKILL_SZ, cx: p.x, cy: p.y, r };
}

// Attack is the fan's hub — the biggest button, right in the corner where the
// thumb rests. Target and Potion ride the outer arc above the skills, Target
// to the left of Potion (icon size scales off these radii, so the numbers
// here alone decide how big each icon renders).
function getAttackBtnPos() {
  const c = fanCenter();
  const o = (typeof hudOverride === 'function') ? hudOverride('attack') : null;
  return { x: o ? o.x : c.x, y: o ? o.y : c.y, r: FAN_R_ATK };
}

// ── кружок навыка питомца ───────────────────────────────────────────────────
// Единственное, что стоит НИЖЕ хаба, а не выше: весь веер уходит вверх-влево
// (углы FAN_A_* отрицательные), и правый нижний угол под кнопкой атаки —
// единственное свободное место рядом с большим пальцем. Это показометр, а не
// кнопка: навык питомца применяется сам, нажимать нечего — поэтому он и
// меньше навыков игрока, и хит-теста у него нет.
//
// Радиус и угол подобраны так, чтобы кружок целиком помещался в отступы хаба
// (FAN_MX/FAN_MY = 64/70 от края и навбара) и не налезал на саму атаку:
// 60·cos45° ≈ 42, плюс радиус 17 — это 59 при доступных 64 и 70, а до края
// атаки (40) остаётся три пикселя. Всё через hud(), как и остальной веер.
const FAN_R_PET = hud(60);
const FAN_A_PET = 45;
const PET_BTN_R = hud(17);
function getPetBtnPos() {
  const p0 = fanPos(FAN_R_PET, FAN_A_PET);
  const o = (typeof hudOverride === 'function') ? hudOverride('pet') : null;
  const p = o || p0;
  return { x: p.x, y: p.y, r: PET_BTN_R };
}

// Банка ЦП (useCpPotion, js/player.js) — на дуге зелья и цели, левее цели.
function getCpPotionBtnPos() {
  const p0 = fanPos(FAN_R_OUTER, FAN_A_CPPOT);
  const o = (typeof hudOverride === 'function') ? hudOverride('cppotion') : null;
  const p = o || p0;
  return { x: p.x, y: p.y, r: POTION_R + 2 };
}

function getTargetBtnPos() {
  const p0 = fanPos(FAN_R_OUTER, FAN_A_TARGET);
  const o = (typeof hudOverride === 'function') ? hudOverride('target') : null;
  const p = o || p0;
  return { x: p.x, y: p.y, r: POTION_R };
}

// Ширина и высота — через hud(): это единственное место, откуда считает себя
// вся левая колонка (Дружба, Комбо, Письмо, Бонус и список пати под ними), так
// что уменьшается она отсюда одна.
function getPvpBtnPos() {
  return { x: 8, y: HEADER_H + 6, w: hud(80), h: hud(26) };
}

// Под Мир/ПК — «Дружба» (таймер до конца события — в её окне),
// под ней — «Комбо дня». Раньше на этих местах стояли «Проф» и «Класс»; они
// переехали кнопками во вкладку «Навыки» (index.html, inv-tab-content-2).
// Пока событие «Дружба» не идёт (friendEventOn), её слот схлопнут до нулевой
// высоты, и «Комбо» поднимается под Мир/ПК.
function _friendBtnVisible() {
  return typeof friendEventOn === 'function' && friendEventOn(Date.now());
}
function getFriendBtnPos() {
  const pvp = getPvpBtnPos();
  if (!_friendBtnVisible()) return { x: pvp.x, y: pvp.y + pvp.h, w: pvp.w, h: 0 };
  return { x: pvp.x, y: pvp.y + pvp.h + 6, w: pvp.w, h: pvp.h };
}
function getComboBtnPos() {
  const fb = getFriendBtnPos();
  return { x: fb.x, y: fb.y + fb.h + 6, w: fb.w, h: getPvpBtnPos().h };
}

// Прямо под «Класс», та же колонка — «Письмо»: одна из двух наград
// MAIL_BONUS, забирается один раз (openMailBonusPanel, js/ui.js). Место
// безусловно, как и у «Бонуса» ниже: колонка не должна прыгать в тот момент,
// когда награду забрали.
// Прямо под «Класс» — «Оффлайн» (синяя, openOfflineFarmPanel, js/ui.js).
// Видна всем; без сезонного билета нажатие только говорит, что он нужен.
function _hasSeasonTicket() {
  return typeof _seasonTicketActive !== 'undefined' && !!_seasonTicketActive;
}

// «Оффлайн» — в строке имени на плашке, вплотную слева от «Турнира», той же
// высоты. Геометрия плашки — та же формула, что в drawHeader и
// _positionTournamentBtn (js/ui.js): px/pw/pRight, кнопка турнира шириной
// hud(78) у правого края. Ник в drawHeader обрезается до этой кнопки.
function getOfflineFarmBtnPos() {
  const mp = hudMiniMapRect();
  const px = hud(6), py = hud(4), pw = mp.x - px - hud(4);
  const pRight = px + pw - hud(11);
  const w = hud(64), h = hud(22);
  return { x: pRight - hud(78) - hud(5) - w, y: py + hud(5), w, h };
}

// «БОСС» — красная, сразу под «Комбо», только на Троне LIBERTY🗽
// (openThroneBossPanel, js/ui.js). Вне Трона слот схлопнут до нулевой высоты.
function _bossBtnVisible() {
  return typeof dungeon !== 'undefined' && !!dungeon && !!dungeon.throne;
}
function getBossBtnPos() {
  const cb = getComboBtnPos();
  if (!_bossBtnVisible()) return { x: cb.x, y: cb.y + cb.h, w: cb.w, h: 0 };
  return { x: cb.x, y: cb.y + cb.h + 6, w: cb.w, h: cb.h };
}

// Под «Комбо» (и под «БОССом» на Троне).
function getMailBonusBtnPos() {
  const cb = getBossBtnPos();
  return { x: cb.x, y: cb.y + cb.h + 6, w: cb.w, h: getComboBtnPos().h };
}

// Кнопка бонуса сезонного билета — в слоте «Письма», когда письма нет, и
// справа от него, когда есть оба.
function getSeasonBonusBtnPos() {
  const mb = getMailBonusBtnPos();
  const mailOn = typeof _mailBonusAvailable === 'function' && _mailBonusAvailable();
  return mailOn ? { x: mb.x + mb.w + 6, y: mb.y, w: mb.w, h: mb.h } : mb;
}

// Directly below Письмо, same column — opens the free "Набор новичка"
// kit (openStarterBonusPanel, js/ui.js). Only drawn while the account still
// has it to claim, but the position is unconditional: the party list below is
// laid out from it either way (see _partyHudStartY).
// «Награда» (за технические работы) — в слоте кнопки «Билет» (её убрали с
// экрана), а если «Билет» всё же показан — справа от него.
function getTechBonusBtnPos() {
  const sb = getSeasonBonusBtnPos();
  const seasonOn = typeof _seasonBonusAvail !== 'undefined' && _seasonBonusAvail;
  return seasonOn ? { x: sb.x + sb.w + 6, y: sb.y, w: sb.w, h: sb.h } : sb;
}

function getStarterBonusBtnPos() {
  const mb = getMailBonusBtnPos();
  return { x: mb.x, y: mb.y + mb.h + 6, w: mb.w, h: mb.h };
}

// «Мороз» (снеговик и рейтинг мороза, openFrostPanel, js/ui.js). Встаёт
// на место «Бонуса», когда набор уже забран, иначе — под ним.
function getFrostBtnPos() {
  const bb = getStarterBonusBtnPos();
  const bonusOn = typeof _starterBonusAvailable === 'function' && _starterBonusAvailable();
  return bonusOn ? { x: bb.x, y: bb.y + bb.h + 6, w: bb.w, h: bb.h } : bb;
}

// «APK» — сразу под «Морозом» (openApkPanel, js/ui.js): скачать APK-версию
// игры и получить Мешок Либерти. Пока мешок не получен и игра открыта не в
// самом приложении; иначе слот схлопнут до нулевой высоты.
function getApkBtnPos() {
  const fb = getFrostBtnPos();
  const on = typeof _apkBtnVisible === 'function' && _apkBtnVisible();
  return on ? { x: fb.x, y: fb.y + fb.h + 6, w: fb.w, h: fb.h } : { x: fb.x, y: fb.y + fb.h, w: fb.w, h: 0 };
}

// «🚪 Выйти» — под «Морозом» (и «APK»), только на этаже события
// (_onEventFloor, js/ui.js). Вне события слот схлопнут до нулевой высоты.
function getEventExitBtnPos() {
  const ab = getApkBtnPos();
  const on = typeof _onEventFloor === 'function' && _onEventFloor();
  return on ? { x: ab.x, y: ab.y + ab.h + 6, w: ab.w, h: getFrostBtnPos().h } : { x: ab.x, y: ab.y + ab.h, w: ab.w, h: 0 };
}

// Бывший слот «Элитный» под «Морозом» (и «APK», «Выйти»). Кнопку убрали с
// экрана, слот схлопнут до нулевой высоты: от него строятся список пати и
// панель Guild War.
function getEliteBtnPos() {
  const ab = getEventExitBtnPos();
  return { x: ab.x, y: ab.y + ab.h, w: ab.w, h: 0 };
}

function getPartyLeaveBtnPos() {
  const bh = hud(26), gap = 4;
  const startY = _partyHudStartY();
  const count = (typeof partyMembers !== 'undefined') ? partyMembers.length : 0;
  return { x: getPvpBtnPos().x, y: startY + count * (bh + gap), w: hud(80), h: hud(22) };
}

// Party member list starts directly below the Бонус slot (which sits below
// +Pack, which sits below Профессия) — used to be two slots further down,
// past the since-removed Special and "ТЕХ" gift buttons. Laid out from that
// slot whether or not the button is currently drawn, so the list does not
// jump the moment the kit is claimed.
function _partyHudStartY() {
  const eb = getEliteBtnPos();
  return eb.y + eb.h + 6;
}

// x is offset so the Пати+/Инфо pair as a whole sits centered on screen —
// see getPartyInfoBtnPos, whose width completes the pair's total span back
// to W/2 ± (80 + 6 + 52) / 2.
function getPartyBtnPos() {
  return { x: W / 2 - hud(69), y: HEADER_H + hud(52), w: hud(80), h: hud(26) };
}

// "Инфо" button right next to Пати+ — view whoever is currently targeted
// (any nearby player, not just someone who invited you), see
// showPeerProfileModal (js/ui.js) and netRequestPlayerProfile (js/network.js).
function getPartyInfoBtnPos() {
  const pb = getPartyBtnPos();
  return { x: pb.x + pb.w + 6, y: pb.y, w: hud(52), h: pb.h };
}

function getPotionBtnPos() {
  const p0 = fanPos(FAN_R_OUTER, FAN_A_POTION);
  const o = (typeof hudOverride === 'function') ? hudOverride('potion') : null;
  const p = o || p0;
  return { x: p.x, y: p.y, r: POTION_R + 2 };
}

// АВТО/РУЧ chip — same angle as the potion (health) button, riding further
// out along that same ray so it sits directly above it, and the same size
// (POTION_R) instead of the small chip it used to be clipped onto the skill
// arc's rim as. Drawn round, but the box stays x/y/w/h — that is what the
// hit test and dev/harness.js read.
function getAutoBtnPos() {
  const r = POTION_R;
  const p0 = fanPos(FAN_R_OUTER + r * 2 + hud(8), FAN_A_POTION);
  const o = (typeof hudOverride === 'function') ? hudOverride('auto') : null;
  const p = o || p0;
  return { x: p.x - r, y: p.y - r, w: r * 2, h: r * 2, cx: p.x, cy: p.y, r };
}

// Invite accept/decline buttons (for popup)
function getPartyAcceptPos()  { return { x: W / 2 - 68, y: H / 2 + 18, w: 58, h: 26 }; }
function getPartyDeclinePos() { return { x: W / 2 + 10, y: H / 2 + 18, w: 58, h: 26 }; }

// ─────────────────────────────────────────────────────────
//  HUD EDIT MODE — свободная перестановка кнопок игроком
// ─────────────────────────────────────────────────────────
// Каждый элемент здесь — обычная точка (x,y) плюс радиус, ЧИТАЕТСЯ теми же
// getXBtnPos()/joyCenter(), что рисование и хит-тест вне режима
// редактирования. Перетаскивание не заводит вторую систему координат — оно
// двигает первую: drag пишет через setHudOverride (js/ui.js) прямо туда,
// откуда эти функции сами берут число вместо своей обычной формулы fanPos().
// Поэтому «выйти из режима редактирования» — не отдельный шаг сохранения:
// оно уже сохранено при отпускании пальца (_hudEditUp ниже).
let hudEditMode = false;
let _hudDragId = null;
let _hudDragTouchId = null;

// Что можно перетащить ПРЯМО СЕЙЧАС. skillX/pet/chat/teleport входят в
// список только пока реально показаны на экране — иначе ручка висела бы
// над пустым местом и путала, что именно двигаешь.
function _hudEditElements() {
  const list = [
    { id: 'attack', label: t('hudElAttack'), get: () => { const p = getAttackBtnPos(); return { x: p.x, y: p.y, r: p.r }; } },
    { id: 'skillQ', label: 'Q', get: () => { const p = getSkillBtnPos(0); return { x: p.cx, y: p.cy, r: p.r }; } },
    { id: 'skillW', label: 'W', get: () => { const p = getSkillBtnPos(1); return { x: p.cx, y: p.cy, r: p.r }; } },
    { id: 'skillE', label: 'E', get: () => { const p = getSkillBtnPos(2); return { x: p.cx, y: p.cy, r: p.r }; } },
    { id: 'skillR', label: 'R', get: () => { const p = getSkillBtnPos(3); return { x: p.cx, y: p.cy, r: p.r }; } },
    { id: 'joystick', label: t('hudElJoystick'), get: () => { const c = joyCenter(); return { x: c.x, y: c.y, r: JOY_R }; } },
    { id: 'potion', label: t('hudElPotion'), get: () => { const p = getPotionBtnPos(); return { x: p.x, y: p.y, r: p.r }; } },
    { id: 'cppotion', label: 'Банка ЦП', get: () => { const p = getCpPotionBtnPos(); return { x: p.x, y: p.y, r: p.r }; } },
    { id: 'target', label: t('hudElTarget'), get: () => { const p = getTargetBtnPos(); return { x: p.x, y: p.y, r: p.r }; } },
    { id: 'auto', label: t('hudElAuto'), get: () => { const p = getAutoBtnPos(); return { x: p.cx, y: p.cy, r: p.r }; } },
  ];
  if (player && player.foreignSkill) {
    list.push({ id: 'skillX', label: '5', get: () => { const p = getSkillBtnPos(4); return { x: p.cx, y: p.cy, r: p.r }; } });
  }
  if (player) {
    list.push({ id: 'skillY', label: '6', get: () => { const p = getSkinSkillBtnPos(); return { x: p.cx, y: p.cy, r: p.r }; } });
  }
  if (player && player.equipment && player.equipment.pet && typeof petSkillOf === 'function' && petSkillOf(player.equipment.pet.id)) {
    list.push({ id: 'pet', label: t('hudElPet'), get: () => { const p = getPetBtnPos(); return { x: p.x, y: p.y, r: p.r }; } });
  }
  [['chat', 'chat-btn', 'hudElChat'], ['teleport', 'teleport-btn', 'hudElTeleport'], ['sticker', 'sticker-btn', 'hudElSticker']].forEach(([id, elId, key]) => {
    const el = document.getElementById(elId);
    if (el && el.dataset.shown === '1') list.push({ id, label: t(key), get: () => _hudDomCenter(elId) });
  });
  return list;
}

// Live rect of a DOM HUD button (chat-btn/teleport-btn) in CANVAS space —
// same left/top subtraction _toCanvasXY uses below, so a drag handle drawn
// from this lines up with the real button whether it's still at its CSS
// default or already has an inline override (_hudApplyDomOverride) applied.
function _hudDomCenter(elId) {
  const el = document.getElementById(elId);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const cr = canvas.getBoundingClientRect();
  return { x: r.left - cr.left + r.width / 2, y: r.top - cr.top + r.height / 2, r: Math.max(r.width, r.height) / 2 };
}

function _hudApplyDomOverride(elId, cx, cy) {
  const el = document.getElementById(elId);
  if (!el) return;
  const w = el.offsetWidth || 42, h = el.offsetHeight || 42;
  el.style.left = Math.round(cx - w / 2) + 'px';
  el.style.top = Math.round(cy - h / 2) + 'px';
  el.style.right = 'auto';
  el.style.bottom = 'auto';
}

// Called on load, resize and reset (js/game.js's resize, resetHudLayoutAndApply
// below) — snaps chat-btn/teleport-btn to their saved spot, or back to the
// plain CSS default (index.html) when there is none.
function applyDomHudOverrides() {
  [['chat', 'chat-btn'], ['teleport', 'teleport-btn'], ['sticker', 'sticker-btn']].forEach(([id, elId]) => {
    const el = document.getElementById(elId);
    if (!el) return;
    const o = (typeof hudOverride === 'function') ? hudOverride(id) : null;
    if (o) _hudApplyDomOverride(elId, o.x, o.y);
    else { el.style.left = ''; el.style.top = ''; el.style.right = ''; el.style.bottom = ''; }
  });
}

// Closest registered element under (cx,cy), within its own radius plus a
// forgiving margin — same "circle, not bounding box" reasoning as
// _checkSkillTouch above: on a crowded HUD a box test would hand a tap in
// the gap between two neighbours to whichever happened to be checked first.
function _hudEditFindAt(cx, cy) {
  const els = _hudEditElements();
  let best = null, bestD = Infinity;
  for (const e of els) {
    const p = e.get();
    if (!p) continue;
    const d = Math.hypot(cx - p.x, cy - p.y);
    if (d <= p.r + 14 && d < bestD) { bestD = d; best = e; }
  }
  return best;
}

function _hudEditDown(cx, cy, touchId) {
  const found = _hudEditFindAt(cx, cy);
  if (!found) return;
  _hudDragId = found.id;
  _hudDragTouchId = touchId;
  _hudEditMove(cx, cy, touchId);
}

// Clamped well inside the screen (not to H-NAV_H specifically): the fifth
// skill slot's own default position already dips under the nav bar on
// purpose (see drawActionFan, js/ui.js) — a player is free to put anything
// there deliberately, this margin only keeps a drag from losing the button
// off the edge of the screen entirely.
function _hudEditMove(cx, cy, touchId) {
  if (!_hudDragId || _hudDragTouchId !== touchId) return;
  const margin = 24;
  const x = Math.min(W - margin, Math.max(margin, cx));
  const y = Math.min(H - margin, Math.max(margin, cy));
  if (typeof setHudOverride === 'function') setHudOverride(_hudDragId, x, y);
  if (_hudDragId === 'joystick') updateJoyCenter();
  else if (_hudDragId === 'chat') _hudApplyDomOverride('chat-btn', x, y);
  else if (_hudDragId === 'teleport') _hudApplyDomOverride('teleport-btn', x, y);
  else if (_hudDragId === 'sticker') { _hudApplyDomOverride('sticker-btn', x, y); _stickerTogglePicker(false); }
  // Attack/potion/target/auto (js/ui.js's _uiBtnGrads) and every skill seat
  // (_skillBtnGradCache) each cache their own gradient object ONCE per
  // resize with the position baked in — a perf win the rest of the year,
  // but it means drawAttackButton() and friends would keep painting the
  // OLD spot all the way through a drag if these caches were left alone.
  // Edit mode is rare and deliberate, never mid-fight, so rebuilding both
  // every frame here is the cheap side to be on.
  if (typeof _uiBtnGrads !== 'undefined') _uiBtnGrads = null;
  if (typeof _skillBtnGradCache !== 'undefined') _skillBtnGradCache = null;
}

function _hudEditUp(touchId) {
  if (_hudDragTouchId !== touchId) return;
  _hudDragId = null;
  _hudDragTouchId = null;
  if (typeof _saveHudLayout === 'function') _saveHudLayout();
}

// Entry point — called from the HUD settings panel (Профиль → Звук,
// js/ui.js's _renderSoundPicker). Forces tab 0: editing a HUD nobody can
// see would just be confusing.
function openHudEditMode() {
  if (!player) return;
  hudEditMode = true;
  if (typeof setTab === 'function') setTab(0);
  const bar = document.getElementById('hud-edit-toolbar');
  if (bar) bar.style.display = 'flex';
  // Bottom nav is plain DOM, outside the canvas this file otherwise owns
  // during edit mode — hidden for the duration so a stray tap can't leave
  // the game view (and the toolbar's own "Готово") behind on another tab.
  const nav = document.getElementById('bottom-nav');
  if (nav) nav.style.visibility = 'hidden';
}

function closeHudEditMode() {
  hudEditMode = false;
  _hudDragId = null;
  _hudDragTouchId = null;
  const bar = document.getElementById('hud-edit-toolbar');
  if (bar) bar.style.display = 'none';
  const nav = document.getElementById('bottom-nav');
  if (nav) nav.style.visibility = '';
}

function resetHudLayoutAndApply() {
  if (typeof resetHudLayout === 'function') resetHudLayout();
  updateJoyCenter();
  applyDomHudOverrides();
}

function _isOnScreen(wx, wy) {
  return wx >= _vL && wx <= _vR && wy >= _vT && wy <= _vB;
}

// True while in a live 3v3 match for an id that shouldn't be selectable as a
// target: your own teammates, since assist should only ever offer the enemy
// team. There is nothing else on this floor to exclude — the match is
// players only now.
function _a3Unselectable(id) {
  if (typeof _a3InMatch === 'undefined' || !_a3InMatch || !_a3Team) return false;
  return (_a3Mates[_a3Team] || []).includes(id);
}

// True while standing inside Guild War's zone for a candidate sharing your
// own clan. The zone deliberately suspends the usual clan-immunity rule for
// everyone ELSE (see _isPvpImmune, server/index.js — "open PvP between
// different clans"), but keeps it for your own clan, so the server always
// refuses a hit on one anyway; offering one as a target/assist candidate is
// just a wasted swing and a wrong lock. Gated on live position exactly like
// the server's own nowInGw check (Room.js's tick loop), not on pvpMode alone
// — that flag is shared with the open world's manual PvP toggle, where clan
// ties still fully protect (the generic fallback in _isPvpImmune), so there
// is nothing GW-specific to gate on there.
function _gwUnselectable(id) {
  if (!player || typeof _isGuildWarTile !== 'function') return false;
  const myClan = (typeof clanData !== 'undefined' && clanData && clanData.name) || null;
  if (!myClan) return false;
  if (!_isGuildWarTile(Math.floor(player.x / TILE), Math.floor(player.y / TILE))) return false;
  const op = otherPlayers.get(id);
  return !!op && op.clanName === myClan;
}

// ── open-world PK: the general case the two exclusions above don't cover ──
// «В ПК режиме берёт асист на авто на соклановца или того кто в пати» —
// _a3Unselectable/_gwUnselectable only ever protect an ALLY inside their own
// mode (an arena3 teammate, a clanmate standing in the GW zone); outside
// both of those, AUTO's proximity scan had no ally check at all, even though
// the server's own party/clan immunity (_isPvpImmune, server/handlers2/
// modes.js) refuses a hit on a partymate or clanmate everywhere by default.
// Same class of bug the two functions above exist to prevent: AUTO locking
// onto — and wasting a swing on — someone it can never actually hit, instead
// of picking a real target. Deliberately does NOT run inside arena3/
// tournament/death battle or the GW zone: those suspend the ordinary party/
// clan rule and decide ally-vs-enemy by team assignment instead (already
// handled above, or by design not protected at all), so re-applying it here
// would wrongly shield an assigned OPPONENT who happens to share a party or
// clan with the attacker.
//
// Manual target selection (clicking a player directly, js/input.js's own
// click handler) is untouched — a player can still tap a clanmate/partymate
// on purpose; this only keeps AUTO from doing it for them.
function _openWorldAllyUnselectable(id) {
  if (typeof _a3InMatch !== 'undefined' && _a3InMatch) return false;
  if (typeof _trInMatch !== 'undefined' && _trInMatch) return false;
  if (player && typeof _isGuildWarTile === 'function' &&
      _isGuildWarTile(Math.floor(player.x / TILE), Math.floor(player.y / TILE))) return false;
  if (typeof partyMembers !== 'undefined' && partyMembers.some(m => m.id === id)) return true;
  const myClan = (typeof clanData !== 'undefined' && clanData && clanData.name) || null;
  if (!myClan) return false;
  const op = otherPlayers.get(id);
  return !!op && op.clanName === myClan;
}

// Same reasoning as _gwUnselectable just above, for a tower rather
// than a clanmate: the server refuses a hit on your own currently-held tower
// outright ('own_tower', Room.js), so offering it as a target/assist
// candidate is just a wasted swing and a wrong lock. Takes the enemy record
// (not just an id) since the tower lives in the enemy list, not
// otherPlayers. Ownership isn't on the enemy record itself — netcodec's
// fixed enemy wire shape has no room for it, see updateGuildWarHpBar's own
// comment (js/ui.js) — so this reads _gwState instead, kept in sync by
// js/network.js's guildWarState handler.
function _gwTowerUnselectable(e) {
  if (!e || e.eid !== 'guildwar_tower') return false;
  const myClan = (typeof clanData !== 'undefined' && clanData && clanData.name) || null;
  if (!myClan) return false;
  const i = Number(String(e.id).replace('gw_tower_', ''));
  const t = typeof _gwState !== 'undefined' && _gwState && (_gwState.towers || []).find(x => x.i === i);
  return !!t && t.ownerClanName === myClan;
}

// True while racing (Кровавая Башня) for a racer in a different lane than
// yours — visible (see the pIsRacer exception in Room.js's per-player
// candidate filter, server/game/Room.js), but not selectable: every lane is
// its own sealed corridor until the one shared room every lane opens into,
// so a party invite or profile lookup across lanes has nobody real to reach.
// Both being past bossRoomX0 (sent as part of dungeon.race10 — see
// dungeonData, Room.js) is the same "converged" exception the server's own
// visibility check already makes, so nothing here needs to track it
// separately once both racers have actually arrived.
function _raceUnselectable(id) {
  if (typeof _race10Lane === 'undefined' || _race10Lane == null) return false;
  const op = otherPlayers.get(id);
  if (!op || op.raceLane == null || op.raceLane === _race10Lane) return false;
  const bx = typeof dungeon !== 'undefined' && dungeon && dungeon.race10 && dungeon.race10.bossRoomX0;
  if (bx != null && player.x >= bx && op.x >= bx) return false;
  return true;
}

// Кнопка фокуса: первое нажатие — ближайший монстр; быстрые повторные (в
// пределах _CYCLE_REPEAT_MS) листают дальше по расстоянию. Раньше каждое
// нажатие брало «следующего после текущей цели», и если цель осталась от
// прошлой пачки, следующей по списку оказывалась ещё более дальняя группа —
// «подбежал к пачке, нажал фокус, выбрал дальних».
const _CYCLE_REPEAT_MS = 1500;
let _cycleLastAt = 0;
function cycleTarget() {
  if (!player) return;
  const _now = Date.now();
  const _repeat = _now - _cycleLastAt < _CYCLE_REPEAT_MS;
  _cycleLastAt = _now;
  const isOnline = !!(socket?.connected);
  const activeEnemies = serverEnemies; // see the comment on the identical fallback in js/ui.js's drawTargetFrame()
  const candidates = [];
  activeEnemies.forEach(e => {
    if ((e.hp || 0) > 0 && _isOnScreen(e.x, e.y) && !_a3Unselectable(e.id) && !_gwTowerUnselectable(e))
      candidates.push({ id: e.id, isPlayer: false, d: dist(e.x, e.y, player.x, player.y) });
  });
  // Selectable regardless of pvpMode: locking onto a player this way is only
  // ever used for viewing their profile or inviting them to a party — the
  // actual attack logic (js/game.js) refuses to swing at a targetIsPlayer
  // target unless pvpMode is separately on, so there's nothing to guard here.
  if (isOnline) {
    otherPlayers.forEach((op, id) => {
      if ((op.hp || 0) > 0 && op.x != null && _isOnScreen(op.x, op.y) && !_a3Unselectable(id) && !_raceUnselectable(id) && !_gwUnselectable(id))
        candidates.push({ id, isPlayer: true, d: dist(op.x, op.y, player.x, player.y) });
    });
  }
  candidates.sort((a, b) => a.d - b.d);
  if (candidates.length === 0) { targetId = null; targetIsPlayer = false; _chaseArmed = false; return; }
  let next;
  if (!_repeat) {
    // Первое нажатие: ближайший монстр (игроки — только если монстров нет).
    next = candidates.find(c => !c.isPlayer) || candidates[0];
  } else {
    const curIdx = candidates.findIndex(c => c.id === targetId && c.isPlayer === targetIsPlayer);
    next = candidates[(curIdx + 1) % candidates.length];
  }
  targetId = next.id;
  targetIsPlayer = next.isPlayer;
  _chaseArmed = false; // selecting a target this way is just aiming, not committing to chase it
}

function _trySelectEntityAtTouch(cx, cy) {
  if (!player || state !== 'playing') return;
  const worldX = cx / ZOOM + camera.x;
  const worldY = (cy - HEADER_H) / ZOOM + camera.y;
  const isOnline = !!(socket?.connected);
  const activeEnemies = serverEnemies; // see the comment on the identical fallback in js/ui.js's drawTargetFrame()
  const tapR = 28;
  let best = null, bestD = Infinity;
  activeEnemies.forEach(e => {
    if ((e.hp || 0) <= 0 || _a3Unselectable(e.id) || _gwTowerUnselectable(e)) return;
    const d = dist(worldX, worldY, e.x, e.y);
    if (d < e.size + tapR && d < bestD) { bestD = d; best = { id: e.id, isPlayer: false }; }
  });
  if (isOnline) {
    otherPlayers.forEach((op, id) => {
      if ((op.hp || 0) <= 0 || op.x == null || _a3Unselectable(id) || _gwUnselectable(id)) return;
      const d = dist(worldX, worldY, op.x, op.y);
      if (d < 22 + tapR && d < bestD) { bestD = d; best = { id, isPlayer: true }; }
    });
  }
  if (best) { targetId = best.id; targetIsPlayer = best.isPlayer; _chaseArmed = false; }
}

function joyGuard() { return state === 'playing' && activeTab === 0; }

function _checkSkillTouch(cx, cy) {
  if (!player) return false;
  const skills = SKILL_DEF[player.type];
  if (!skills) return false;
  for (let i = 0; i < 4; i++) {
    // Circular, not the bounding box: on the arc the boxes of neighbouring
    // buttons clip each other's corners, so a box test would hand a tap in
    // the gap between two skills to whichever one happens to be checked first.
    const b = getSkillBtnPos(i);
    if (Math.hypot(cx - b.cx, cy - b.cy) <= b.r + 6) {
      useSkill(i);
      return true;
    }
  }
  // The fifth, independent slot — seat 4 on the same arc, only present once
  // the equipped weapon's legendary rune actually carries one
  // (drawSkillButtons/js/ui.js only draws it then either).
  if (player.foreignSkill) {
    const b = getSkillBtnPos(4);
    if (Math.hypot(cx - b.cx, cy - b.cy) <= b.r + 6) {
      useForeignSkill();
      return true;
    }
  }
  // Навык надетого эпического/легендарного скина.
  {
    const b = getSkinSkillBtnPos();
    if (Math.hypot(cx - b.cx, cy - b.cy) <= b.r + 6) {
      if (player.skinSkill) useSkinSkill();
      else if (typeof dmgNum === 'function') dmgNum(player.x, player.y - 40, t('skinSeatHint'), '#f2b46b');
      return true;
    }
  }
  return false;
}

// Potion button: a quick tap uses the potion immediately; holding it down
// opens the auto-use settings picker instead (and suppresses the tap-use).
const POTION_LONGPRESS_MS = 450;
let _potionTouchId = null;
let _potionPressTimer = null;
let _potionLongFired = false;
// Какая банка под пальцем: 'hp' — здоровье, 'cp' — ЦП. Долгое нажатие
// открывает окно своей банки: openHpPicker или openCpPicker (js/ui.js).
let _potionKind = 'hp';
function _potionBtnPos(kind) { return kind === 'cp' ? getCpPotionBtnPos() : getPotionBtnPos(); }

function _potionPressStart(touchId, kind) {
  _potionTouchId = touchId;
  _potionKind = kind || 'hp';
  _potionLongFired = false;
  clearTimeout(_potionPressTimer);
  _potionPressTimer = setTimeout(() => {
    _potionLongFired = true;
    if (_potionKind === 'cp') { if (typeof openCpPicker === 'function') openCpPicker(); }
    else if (typeof openHpPicker === 'function') openHpPicker();
  }, POTION_LONGPRESS_MS);
}

function _potionPressEnd(touchId) {
  if (_potionTouchId !== touchId) return;
  clearTimeout(_potionPressTimer);
  _potionPressTimer = null;
  _potionTouchId = null;
  if (!_potionLongFired) {
    if (_potionKind === 'cp') { if (typeof useCpPotion === 'function') useCpPotion(); }
    else usePotion();
  }
}

function _potionPressCancel(touchId) {
  if (touchId !== undefined && _potionTouchId !== touchId) return;
  clearTimeout(_potionPressTimer);
  _potionPressTimer = null;
  _potionTouchId = null;
}

function _checkPotionTouch(cx, cy, touchId) {
  for (const kind of ['hp', 'cp']) {
    const pb = _potionBtnPos(kind);
    if (Math.hypot(cx - pb.x, cy - pb.y) < pb.r + 6) {
      _potionPressStart(touchId, kind);
      return true;
    }
  }
  return false;
}

function _checkTargetBtnTouch(cx, cy) {
  const tb = getTargetBtnPos();
  if (Math.hypot(cx - tb.x, cy - tb.y) < tb.r + 6) {
    cycleTarget();
    return true;
  }
  return false;
}

function _checkPvpBtnTouch(cx, cy) {
  const pb = getPvpBtnPos();
  if (cx >= pb.x && cx <= pb.x + pb.w && cy >= pb.y && cy <= pb.y + pb.h) {
    if (!pvpMode && typeof inSafeZone === 'function' && player && inSafeZone(player.x, player.y)) {
      if (typeof dmgNum === 'function') dmgNum(player.x, player.y - 40, 'Нельзя в безопасной зоне', '#f88');
      return true;
    }
    // Первая локация (левый рукав, dungeonLvl 2 — server/game/floors.js's
    // FLOOR_IDS.left) is a no-PK starting zone up to level 20: the server
    // refuses the toggle outright (Room.setPlayerPvpMode), this just keeps the
    // client's own optimistic pvpMode flag from drifting out of sync with it.
    if (!pvpMode && dungeonLvl === 2) {
      if (typeof dmgNum === 'function') dmgNum(player.x, player.y - 40, 'Нельзя в начальной локации', '#f88');
      return true;
    }
    // Карма держит ПК включённым, пока не смоется (server/karma.js).
    if (pvpMode && playerKarma > 0) {
      if (typeof dmgNum === 'function') dmgNum(player.x, player.y - 40, `Карма ${playerKarma} — ПК не выключить`, '#f88');
      return true;
    }
    // Включённый ПК держится 2 минуты (сервер проверяет то же, Room.setPlayerPvpMode).
    if (pvpMode && Date.now() < pvpOffAt) {
      const sec = Math.ceil((pvpOffAt - Date.now()) / 1000);
      if (typeof dmgNum === 'function') dmgNum(player.x, player.y - 40, `Мир через ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`, '#f88');
      return true;
    }
    if (!pvpMode) pvpOffAt = Date.now() + (typeof PVP_OFF_COOLDOWN_MS !== 'undefined' ? PVP_OFF_COOLDOWN_MS : 120000);
    pvpMode = !pvpMode;
    if (typeof netSetPvpMode === 'function') netSetPvpMode(pvpMode);
    if (!pvpMode && targetIsPlayer) { targetId = null; targetIsPlayer = false; }
    return true;
  }
  return false;
}

function _checkBossBtnTouch(cx, cy) {
  if (!_bossBtnVisible()) return false;
  const bb = getBossBtnPos();
  if (cx >= bb.x && cx <= bb.x + bb.w && cy >= bb.y && cy <= bb.y + bb.h) {
    if (typeof openThroneBossPanel === 'function') openThroneBossPanel();
    return true;
  }
  return false;
}

function _checkComboBtnTouch(cx, cy) {
  const cb = getComboBtnPos();
  if (cx >= cb.x && cx <= cb.x + cb.w && cy >= cb.y && cy <= cb.y + cb.h) {
    if (typeof openFriendPanel === 'function') openFriendPanel('combo');
    return true;
  }
  return false;
}

// Та же оговорка, что и у «Бонуса» ниже: пока награда не забрана, слот ловит
// нажатие, а после — обязан перестать, иначе он съедал бы нажатия по тому,
// что нарисовано под ним.
function _checkSeasonBonusBtnTouch(cx, cy) {
  if (typeof _seasonBonusAvail === 'undefined' || !_seasonBonusAvail) return false;
  const sb = getSeasonBonusBtnPos();
  if (cx >= sb.x && cx <= sb.x + sb.w && cy >= sb.y && cy <= sb.y + sb.h) {
    if (typeof openSeasonBonusPanel === 'function') openSeasonBonusPanel();
    return true;
  }
  return false;
}

function _checkTechBonusBtnTouch(cx, cy) {
  if (typeof _techBonusAvail === 'undefined' || !_techBonusAvail) return false;
  const tb = getTechBonusBtnPos();
  if (cx >= tb.x && cx <= tb.x + tb.w && cy >= tb.y && cy <= tb.y + tb.h) {
    if (typeof openTechBonusPanel === 'function') openTechBonusPanel();
    return true;
  }
  return false;
}

function _checkMailBonusBtnTouch(cx, cy) {
  if (typeof _mailBonusAvailable === 'function' && !_mailBonusAvailable()) return false;
  const mb = getMailBonusBtnPos();
  if (cx >= mb.x && cx <= mb.x + mb.w && cy >= mb.y && cy <= mb.y + mb.h) {
    if (typeof openMailBonusPanel === 'function') openMailBonusPanel();
    return true;
  }
  return false;
}

// Same gate the drawing uses (_starterBonusAvailable, js/ui.js): once the kit
// is claimed the button is gone, and its slot must stop swallowing taps meant
// for whatever is drawn under it.
function _checkStarterBonusBtnTouch(cx, cy) {
  if (typeof _starterBonusAvailable === 'function' && !_starterBonusAvailable()) return false;
  const bb = getStarterBonusBtnPos();
  if (cx >= bb.x && cx <= bb.x + bb.w && cy >= bb.y && cy <= bb.y + bb.h) {
    if (typeof openStarterBonusPanel === 'function') openStarterBonusPanel();
    return true;
  }
  return false;
}

function _checkFrostBtnTouch(cx, cy) {
  if (typeof player === 'undefined' || !player || !player.type) return false;
  const fb = getFrostBtnPos();
  if (cx >= fb.x && cx <= fb.x + fb.w && cy >= fb.y && cy <= fb.y + fb.h) {
    if (typeof openFrostPanel === 'function') openFrostPanel();
    return true;
  }
  return false;
}

function _checkEventExitBtnTouch(cx, cy) {
  if (typeof _onEventFloor !== 'function' || !_onEventFloor()) return false;
  const eb = getEventExitBtnPos();
  if (cx >= eb.x && cx <= eb.x + eb.w && cy >= eb.y && cy <= eb.y + eb.h) {
    if (typeof _askEventExit === 'function') _askEventExit();
    return true;
  }
  return false;
}

function _checkApkBtnTouch(cx, cy) {
  if (typeof _apkBtnVisible !== 'function' || !_apkBtnVisible()) return false;
  const ab = getApkBtnPos();
  if (cx >= ab.x && cx <= ab.x + ab.w && cy >= ab.y && cy <= ab.y + ab.h) {
    if (typeof openApkPanel === 'function') openApkPanel();
    return true;
  }
  return false;
}

function _checkFriendBtnTouch(cx, cy) {
  if (!_friendBtnVisible()) return false;
  const fb = getFriendBtnPos();
  if (cx >= fb.x && cx <= fb.x + fb.w && cy >= fb.y && cy <= fb.y + fb.h) {
    if (typeof openFriendPanel === 'function') openFriendPanel();
    return true;
  }
  return false;
}

function _checkOfflineFarmBtnTouch(cx, cy) {
  const ob = getOfflineFarmBtnPos();
  if (cx >= ob.x && cx <= ob.x + ob.w && cy >= ob.y && cy <= ob.y + ob.h) {
    // Без билета тоже открывается: засчитывается пробный час (сервер решает).
    if (typeof openOfflineFarmPanel === 'function') openOfflineFarmPanel();
    return true;
  }
  return false;
}

function _checkPartyLeaveBtnTouch(cx, cy) {
  if (!partyMembers || partyMembers.length === 0) return false;
  const lb = getPartyLeaveBtnPos();
  if (cx >= lb.x && cx <= lb.x + lb.w && cy >= lb.y && cy <= lb.y + lb.h) {
    if (typeof netPartyLeave === 'function') netPartyLeave();
    return true;
  }
  return false;
}

function _checkPartyInfoBtnTouch(cx, cy) {
  if (!player || !targetIsPlayer || !targetId) return false;
  const ib = getPartyInfoBtnPos();
  if (cx >= ib.x && cx <= ib.x + ib.w && cy >= ib.y && cy <= ib.y + ib.h) {
    if (typeof netRequestPlayerProfile === 'function') netRequestPlayerProfile(targetId);
    return true;
  }
  return false;
}

function _checkPartyBtnTouch(cx, cy) {
  if (!player) return false;
  if (_checkPartyInfoBtnTouch(cx, cy)) return true;
  const pb = getPartyBtnPos();
  if (cx >= pb.x && cx <= pb.x + pb.w && cy >= pb.y && cy <= pb.y + pb.h) {
    if (targetIsPlayer && targetId) {
      if (typeof netPartyInvite === 'function') netPartyInvite(targetId);
    }
    return true;
  }
  return false;
}

function _checkPartyInviteTouch(cx, cy) {
  if (!partyInvitePending) return false;
  const ac = getPartyAcceptPos(), dc = getPartyDeclinePos();
  if (cx >= ac.x && cx <= ac.x + ac.w && cy >= ac.y && cy <= ac.y + ac.h) {
    if (typeof netPartyAccept === 'function') netPartyAccept(partyInvitePending.fromId);
    return true;
  }
  if (cx >= dc.x && cx <= dc.x + dc.w && cy >= dc.y && cy <= dc.y + dc.h) {
    if (typeof netPartyDecline === 'function') netPartyDecline(partyInvitePending.fromId);
    return true;
  }
  return false;
}

function _checkAttackBtnTouch(cx, cy) {
  if (!player) return false;
  const ab = getAttackBtnPos();
  if (Math.hypot(cx - ab.x, cy - ab.y) < ab.r + 8) {
    // Only force an immediate swing on a FRESH press. Once sustained attack
    // is already armed (or full autoAttackMode is on), atkTimer is already
    // ticking down toward the next swing on its own — forcing it to -1 again
    // here on a repeat tap would skip whatever cooldown is left and fire
    // faster than the character's real attack speed (this was the manual-
    // attack-feels-faster-than-auto bug).
    if (!_chaseArmed && !autoAttackMode && (player.atkAnimTimer || 0) <= 0) {
      player.atkTimer = -1;
    }
    // В АВТО атака и так идёт сама; _chaseArmed там лишь мешал (см.
    // _autoLeashOn, js/game.js).
    if (!autoAttackMode) _chaseArmed = true;
    return true;
  }
  return false;
}

const AUTO_ATTACK_VIP_MIN = 2;
// AUTO button: a quick tap flips auto-attack, holding it opens the auto-cast
// settings — which skills the auto may use, and whether it casts at all. Same
// tap/hold split the potion button above uses for its own picker, so the
// gesture is already one this HUD teaches.
const AUTO_LONGPRESS_MS = 450;
let _autoTouchId = null;
let _autoPressTimer = null;
let _autoLongFired = false;

function _autoPressStart(touchId) {
  _autoTouchId = touchId;
  _autoLongFired = false;
  clearTimeout(_autoPressTimer);
  _autoPressTimer = setTimeout(() => {
    _autoLongFired = true;
    // Opened regardless of VIP: the settings are the player's own and worth
    // seeing before they pay for the mode that uses them. The toggle itself
    // (below) is what stays gated.
    if (typeof openAutoSkillsPicker === 'function') openAutoSkillsPicker();
  }, AUTO_LONGPRESS_MS);
}

function _autoPressEnd(touchId) {
  if (_autoTouchId !== touchId) return;
  clearTimeout(_autoPressTimer);
  _autoPressTimer = null;
  _autoTouchId = null;
  if (_autoLongFired) return;
  if (player && (window._vipData?.level || 0) < AUTO_ATTACK_VIP_MIN) {
    if (typeof dmgNum === 'function') dmgNum(player.x, player.y - 38, `🔒 Авто-атака с VIP ${AUTO_ATTACK_VIP_MIN}`, '#f93');
    return;
  }
  autoAttackMode = !autoAttackMode;
  // Включил АВТО — точка круга там, где стоишь сейчас (js/game.js, _autoLeashR).
  if (typeof _autoAnchor !== 'undefined') _autoAnchor = null;
  _chaseArmed = false;
}

function _autoPressCancel(touchId) {
  if (touchId !== undefined && _autoTouchId !== touchId) return;
  clearTimeout(_autoPressTimer);
  _autoPressTimer = null;
  _autoTouchId = null;
}

function _checkAutoBtnTouch(cx, cy, touchId) {
  const ab = getAutoBtnPos();
  if (cx >= ab.x && cx <= ab.x + ab.w && cy >= ab.y && cy <= ab.y + ab.h) {
    _autoPressStart(touchId);
    return true;
  }
  return false;
}

// Canvas can be offset from the viewport origin — on desktop #app is
// centered by the body flexbox (and capped at max-height:932px), so once the
// window is wider/taller than a phone screen, raw e.clientX/clientY no
// longer line up with the W/H pixel space every button/joystick hitbox is
// computed in. Mobile browsers happen to render #app flush against the
// viewport, which is why this only ever showed up on desktop.
function _toCanvasXY(clientX, clientY) {
  const r = canvas.getBoundingClientRect();
  return { x: clientX - r.left, y: clientY - r.top };
}

function onTS(e) {
  e.preventDefault();
  if (hudEditMode) {
    for (const t of e.changedTouches) {
      const p = _toCanvasXY(t.clientX, t.clientY);
      _hudEditDown(p.x, p.y, t.identifier);
    }
    return;
  }
  for (const t of e.changedTouches) {
    const p = _toCanvasXY(t.clientX, t.clientY);
    _perfToggleTap(p.x, p.y);
  }
  if (!joyGuard()) return;
  const jc = joyCenter();
  for (const t of e.changedTouches) {
    const p = _toCanvasXY(t.clientX, t.clientY);
    // continue, not return — this only means "ignore this one touch", not
    // "stop processing every other simultaneous touch in this event" (a
    // multi-touch batch, e.g. one finger already on the attack button while
    // another lands near the nav bar, was dropping the rest of the batch).
    if (p.y > H - NAV_H) continue;
    if (_checkPartyInviteTouch(p.x, p.y)) continue;
    if (_checkPartyLeaveBtnTouch(p.x, p.y)) continue;
    if (_checkPvpBtnTouch(p.x, p.y)) continue;
    if (_checkFriendBtnTouch(p.x, p.y)) continue;
    if (_checkComboBtnTouch(p.x, p.y)) continue;
    if (_checkBossBtnTouch(p.x, p.y)) continue;
    if (_checkOfflineFarmBtnTouch(p.x, p.y)) continue;
    if (_checkSeasonBonusBtnTouch(p.x, p.y)) continue;
    if (_checkTechBonusBtnTouch(p.x, p.y)) continue;
    if (_checkMailBonusBtnTouch(p.x, p.y)) continue;
    if (_checkStarterBonusBtnTouch(p.x, p.y)) continue;
    if (_checkFrostBtnTouch(p.x, p.y)) continue;
    if (_checkApkBtnTouch(p.x, p.y)) continue;
    if (_checkEventExitBtnTouch(p.x, p.y)) continue;
    if (_checkPartyBtnTouch(p.x, p.y)) continue;
    if (_checkAutoBtnTouch(p.x, p.y, t.identifier)) continue;
    if (_checkAttackBtnTouch(p.x, p.y)) continue;
    if (_checkPotionTouch(p.x, p.y, t.identifier)) continue;
    if (_checkTargetBtnTouch(p.x, p.y)) continue;
    if (_checkSkillTouch(p.x, p.y)) continue;
    // Starting (or already holding) the joystick claims this touch entirely —
    // don't ALSO tap-select whatever enemy/NPC happens to be rendered behind
    // it on screen (that was firing on every joystick press-down, since this
    // ran unconditionally before the joystick-zone check below).
    if (joy.active || _inJoyZone(p.x, p.y)) {
      if (!joy.active) {
        joy.active = true; joy.id = t.identifier;
        joy.sx = jc.x; joy.sy = jc.y; joy.dx = 0; joy.dy = 0;
      }
      continue;
    }
    _trySelectEntityAtTouch(p.x, p.y);
  }
}

function onTM(e) {
  e.preventDefault();
  if (hudEditMode) {
    for (const t of e.changedTouches) {
      const p = _toCanvasXY(t.clientX, t.clientY);
      _hudEditMove(p.x, p.y, t.identifier);
    }
    return;
  }
  if (!joyGuard()) return;
  // joy.active is required here, not just the identifier match: touch
  // identifiers are small integers many mobile browsers hand out
  // sequentially and REUSE once a touch ends. onTE below cleared
  // joy.active but left joy.id holding that now-stale identifier, so once
  // some later, completely unrelated touch (tapping a skill button,
  // attacking, anything) happened to be assigned the same reused id, its
  // touchmove would silently hijack the joystick — matching what looks
  // like "the joystick keeps steering no matter where I tap afterwards."
  for (const t of e.changedTouches) {
    if (joy.active && t.identifier === joy.id) {
      const p = _toCanvasXY(t.clientX, t.clientY);
      setJoy(p.x, p.y);
    }
    // Dragging off the potion button cancels a pending tap/long-press
    // instead of firing either once the finger lifts elsewhere.
    if (t.identifier === _potionTouchId) {
      const p = _toCanvasXY(t.clientX, t.clientY);
      const pb = _potionBtnPos(_potionKind);
      if (Math.hypot(p.x - pb.x, p.y - pb.y) > pb.r + 40) _potionPressCancel(t.identifier);
    }
    // Same for the AUTO button's own tap/hold.
    if (t.identifier === _autoTouchId) {
      const p = _toCanvasXY(t.clientX, t.clientY);
      const ab = getAutoBtnPos();
      if (p.x < ab.x - 40 || p.x > ab.x + ab.w + 40 || p.y < ab.y - 40 || p.y > ab.y + ab.h + 40) {
        _autoPressCancel(t.identifier);
      }
    }
  }
}

function onTE(e) {
  if (hudEditMode) {
    for (const t of e.changedTouches) _hudEditUp(t.identifier);
    return;
  }
  for (const t of e.changedTouches) {
    if (t.identifier === joy.id) { joy.active = false; joy.id = null; joy.dx = 0; joy.dy = 0; }
    _potionPressEnd(t.identifier);
    _autoPressEnd(t.identifier);
  }
  if (e.touches.length === 0) { joy.active = false; joy.id = null; joy.dx = 0; joy.dy = 0; }
}

function onTC() {
  if (hudEditMode) { _hudDragId = null; _hudDragTouchId = null; return; }
  joy.active = false; joy.id = null; joy.dx = 0; joy.dy = 0; _potionPressCancel(); _autoPressCancel();
}

function onMD(e) {
  const p = _toCanvasXY(e.clientX, e.clientY);
  if (hudEditMode) { _hudEditDown(p.x, p.y, 'mouse'); return; }
  _perfToggleTap(p.x, p.y);
  if (!joyGuard()) return;
  if (p.y > H - NAV_H) return;
  const jc = joyCenter();
  if (_checkPartyInviteTouch(p.x, p.y)) return;
  if (_checkPartyLeaveBtnTouch(p.x, p.y)) return;
  if (_checkPvpBtnTouch(p.x, p.y)) return;
  if (_checkFriendBtnTouch(p.x, p.y)) return;
  if (_checkComboBtnTouch(p.x, p.y)) return;
  if (_checkBossBtnTouch(p.x, p.y)) return;
  if (_checkOfflineFarmBtnTouch(p.x, p.y)) return;
  if (_checkSeasonBonusBtnTouch(p.x, p.y)) return;
  if (_checkTechBonusBtnTouch(p.x, p.y)) return;
  if (_checkMailBonusBtnTouch(p.x, p.y)) return;
  if (_checkStarterBonusBtnTouch(p.x, p.y)) return;
  if (_checkFrostBtnTouch(p.x, p.y)) return;
  if (_checkApkBtnTouch(p.x, p.y)) return;
  if (_checkEventExitBtnTouch(p.x, p.y)) return;
  if (_checkPartyBtnTouch(p.x, p.y)) return;
  if (_checkAutoBtnTouch(p.x, p.y, 'mouse')) return;
  if (_checkAttackBtnTouch(p.x, p.y)) return;
  if (_checkPotionTouch(p.x, p.y, 'mouse')) return;
  if (_checkTargetBtnTouch(p.x, p.y)) return;
  if (_checkSkillTouch(p.x, p.y)) return;
  if (_inJoyZone(p.x, p.y)) {
    joy.active = true; joy.sx = jc.x; joy.sy = jc.y; joy.dx = 0; joy.dy = 0;
    return;
  }
  _trySelectEntityAtTouch(p.x, p.y);
}

function onMM(e) {
  if (hudEditMode) {
    if (_hudDragId) { const p = _toCanvasXY(e.clientX, e.clientY); _hudEditMove(p.x, p.y, 'mouse'); }
    return;
  }
  if (_potionTouchId === 'mouse') {
    const p = _toCanvasXY(e.clientX, e.clientY);
    const pb = _potionBtnPos(_potionKind);
    if (Math.hypot(p.x - pb.x, p.y - pb.y) > pb.r + 40) _potionPressCancel('mouse');
  }
  if (_autoTouchId === 'mouse') {
    const p = _toCanvasXY(e.clientX, e.clientY);
    const ab = getAutoBtnPos();
    if (p.x < ab.x - 40 || p.x > ab.x + ab.w + 40 || p.y < ab.y - 40 || p.y > ab.y + ab.h + 40) {
      _autoPressCancel('mouse');
    }
  }
  if (joy.active && joyGuard()) {
    const p = _toCanvasXY(e.clientX, e.clientY);
    setJoy(p.x, p.y);
  }
}
function onMU() {
  if (hudEditMode) { _hudEditUp('mouse'); return; }
  joy.active = false; joy.dx = 0; joy.dy = 0; _potionPressEnd('mouse'); _autoPressEnd('mouse');
}

function setJoy(cx, cy) {
  const dx = cx - joy.sx, dy = cy - joy.sy, len = Math.hypot(dx, dy);
  if (len > JOY_R) { joy.dx = dx / len; joy.dy = dy / len; }
  else { joy.dx = dx / JOY_R; joy.dy = dy / JOY_R; }
}

// Below this raw magnitude (fraction of JOY_R), treat the stick as centered.
// A real thumb resting near the middle — or just touchscreen digitizer noise
// on an otherwise-still finger — reports 1-2px of jitter around dead center.
// joy.dx/dy near zero still have SOME direction (angle is unstable at tiny
// magnitude), and inputDir() below normalizes that to a full-strength unit
// vector — so without a deadzone, that noise was flipping player.facing
// back and forth at full confidence (the hysteresis check only compares the
// two normalized axes against each other, and noise makes them trade off
// arbitrarily), which resets the walk/idle animation frame every time and
// reads as the character sprite twitching/jittering while barely moving.
const _JOY_DEADZONE = 0.12;

// Pre-allocated return value — callers must consume before next call
const _inputDirResult = { dx: 0, dy: 0, len: 0 };
function inputDir() {
  let dx = joy.dx, dy = joy.dy;
  // Полный WASD наравне со стрелками. W раньше движением НЕ был: он же хоткей
  // навыка W, и удержание «вверх» вместо поворота персонажа раз за разом
  // кастовало навык — анимация каста забирает player.atkAnimTimer, который
  // глушит весь код движения и поворота, пока играет. Теперь навыки живут на
  // Q/E/R и на цифрах 1-4 (см. initInput ниже), W освободился под движение, а
  // повторный keydown от удержания клавиши навык больше не перезапускает.
  if (keys['ArrowLeft']  || keys['KeyA']) dx -= 1;
  if (keys['ArrowRight'] || keys['KeyD']) dx += 1;
  if (keys['ArrowUp']    || keys['KeyW']) dy -= 1;
  if (keys['ArrowDown']  || keys['KeyS']) dy += 1;
  const l = Math.hypot(dx, dy);
  if (l > _JOY_DEADZONE) {
    _inputDirResult.dx = dx / l; _inputDirResult.dy = dy / l; _inputDirResult.len = Math.min(1, l);
  } else {
    _inputDirResult.dx = 0; _inputDirResult.dy = 0; _inputDirResult.len = 0;
  }
  return _inputDirResult;
}

function initInput() {
  window.addEventListener('keydown', e => {
    // Typing into a text field is not gameplay input. These listeners are on
    // window, so every character typed into the chat line, the codex search
    // or the market's own search box also reached the game: q/w/e/r cast
    // skills, f drank a potion, and w/a/s/d were held as movement until the
    // matching keyup. A PC player searching the market for "sword" fired two
    // skills and walked. Movement is left to keyup to clear (it only ever
    // sets keys to false, so a skipped keydown cannot strand a key down).
    const el = e.target;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
    // HUD edit mode owns every key the same way it owns every touch below —
    // WASD moving the character (or Q/W/E/R casting) while the player is
    // mid-drag on a button would fight the very thing being repositioned.
    if (hudEditMode) return;
    keys[e.code] = true;
    if (state === 'playing' && activeTab === 0) {
      // e.repeat — удержание клавиши. Браузер повторяет keydown, пока клавишу
      // держат, и без этой проверки зажатая клавиша навыка слала каст каждые
      // несколько десятков миллисекунд.
      if (e.repeat) return;
      // По ФИЗИЧЕСКОЙ клавише, а не по букве: с кириллической раскладкой Q
      // печатает «й», и ни один навык с клавиатуры не кастовался.
      //
      // W в этой таблице нет — он ушёл под движение. Второй навык остался на
      // цифре 2, и все четыре продублированы цифрами 1-4: это обычная для
      // такой игры раскладка, и она не спорит с WASD ни одной клавишей.
      const map = {
        KeyQ: 0, KeyE: 2, KeyR: 3,
        Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3,
        Numpad1: 0, Numpad2: 1, Numpad3: 2, Numpad4: 3,
      };
      if (e.code in map) useSkill(map[e.code]);
      // The fifth, independent slot — 5 continues the same 1-4 numbering
      // rather than taking a letter, since
      // it has no fixed name to mnemonic off (it's whichever class's
      // ability the jackpot handed out).
      if ((e.code === 'Digit5' || e.code === 'Numpad5') && player.foreignSkill) useForeignSkill();
      // Навык надетого скина — 6.
      if ((e.code === 'Digit6' || e.code === 'Numpad6') && player.skinSkill) useSkinSkill();
      if (e.code === 'KeyF') usePotion();
      if (e.code === 'KeyG') useCpPotion();
      if (e.code === 'Tab') { e.preventDefault(); cycleTarget(); }
    }
  });
  window.addEventListener('keyup', e => { keys[e.code] = false; });
  bindCanvasInput(canvas);
  window.addEventListener('mousemove',   onMM);
  window.addEventListener('mouseup',     onMU);
}

// The five listeners that live on the CANVAS ELEMENT rather than on window.
// Split out because the element can be replaced at runtime: recovering from a
// lost WebGL context means building the renderer on a fresh canvas (a used one
// cannot be given a working context back — see pixiRecover), and a fresh
// element has none of these. Without rebinding, the world would come back and
// the joystick would not.
function bindCanvasInput(el) {
  if (!el) return;
  el.addEventListener('touchstart',  onTS, { passive: false });
  el.addEventListener('touchmove',   onTM, { passive: false });
  el.addEventListener('touchend',    onTE);
  el.addEventListener('touchcancel', onTC);
  el.addEventListener('mousedown',   onMD);
}
