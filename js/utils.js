function dist(ax, ay, bx, by) { return Math.hypot(ax - bx, ay - by); }
const FACING8_DIRS = ['right', 'frontright', 'front', 'frontleft', 'left', 'backleft', 'back', 'backright'];
// Screen-space delta (dx>0 east/right, dy>0 south/front) → one of 8 facings,
// sector centers at 0°,45°,...,315° matching FACING8_DIRS order. `cur` is the
// previous facing; hysteresis keeps it unless the new angle has moved clearly
// past the current sector's edge, so tiny input jitter near a boundary doesn't
// flip facing (and restart the run animation) every frame.
function facing8FromDelta(dx, dy, cur) {
  if (!dx && !dy) return cur || 'front';
  let angle = Math.atan2(dy, dx) * 180 / Math.PI;
  if (angle < 0) angle += 360;
  const curIdx = FACING8_DIRS.indexOf(cur);
  if (curIdx >= 0) {
    let diff = Math.abs(angle - curIdx * 45);
    if (diff > 180) diff = 360 - diff;
    if (diff <= 28) return cur;
  }
  return FACING8_DIRS[Math.round(angle / 45) % 8];
}
// Поворот, как в «Пепельном крае»: спрайт не перескакивает со «смотрит
// вправо» сразу на «смотрит влево», а доворачивается через промежуточные
// направления — 13 рад/с (вдвое быстрее во время удара, чтобы замах шёл
// туда, куда бьют). p.facing остаётся логическим направлением (по нему
// целятся рывки и прыжки), p._vfacing — только то, что нарисовано.
function smoothFacing8(p, dt, fast) {
  const want = Math.max(0, FACING8_DIRS.indexOf(p.facing || 'front')) * Math.PI / 4;
  if (p._vfAng == null || !Number.isFinite(p._vfAng) || !(dt > 0)) p._vfAng = want;
  let d = want - p._vfAng;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  const r = (fast ? 26 : 13) * Math.min(dt || 0, 0.1);
  p._vfAng += Math.abs(d) < r ? d : Math.sign(d) * r;
  const i = ((Math.round(p._vfAng / (Math.PI / 4)) % 8) + 8) % 8;
  p._vfacing = FACING8_DIRS[i];
  return p._vfacing;
}
function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
const _hasNativeRoundRect = typeof CanvasRenderingContext2D !== 'undefined' &&
  typeof CanvasRenderingContext2D.prototype.roundRect === 'function';

function roundRect(ctx, x, y, w, h, r) {
  if (_hasNativeRoundRect) {
    ctx.beginPath(); ctx.roundRect(x, y, w, h, r); return;
  }
  ctx.beginPath(); ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y); ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r); ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h); ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r); ctx.arcTo(x, y, x + r, y, r); ctx.closePath();
}

// ── Игровые окна вместо системных ───────────────────────────────────────────
// confirm()/prompt()/alert() внутри Telegram открывают системное окно
// клиента (а в части клиентов не открывают ничего — кнопка просто «молчит»).
// Здесь — те же вопросы игровой модалкой, в стиле карточек предметов.
// Всё асинхронно: gameConfirm/gamePrompt/gamePick/gameAlert возвращают
// Promise. Текст выводится как ТЕКСТ (textContent, переносы строк сохраняются),
// так что имя игрока с кавычками или тегами ничего не сломает.
//
//   if (!await gameConfirm('Покинуть клан?', { ok: 'Покинуть', danger: true })) return;
//   const n = await gamePrompt('Сколько?', { value: 10, type: 'number', min: 1, max: 99 });
//   const i = await gamePick('Кому выдать?', ['Вася', 'Петя']);   // индекс или null
function _gdT(key, fallback) { return typeof t === 'function' ? t(key) : fallback; }
function _gameDialog({ title, text, ok, cancel, danger, input, options }) {
  return new Promise(resolve => {
    document.getElementById('game-dialog-ov')?.remove();
    const ov = document.createElement('div');
    ov.id = 'game-dialog-ov';
    ov.className = 'imod-overlay game-dialog-ov';
    const box = document.createElement('div');
    box.className = 'imod-box game-dialog';
    box.onclick = e => e.stopPropagation();
    let done = false;
    const finish = v => {
      if (done) return;
      done = true;
      ov.remove();
      document.removeEventListener('keydown', onKey, true);
      resolve(v);
    };
    const cancelValue = input ? null : options ? null : false;
    ov.onclick = () => finish(cancelValue);
    if (title) {
      const h = document.createElement('div');
      h.className = 'game-dialog-title';
      h.textContent = title;
      box.appendChild(h);
    }
    if (text) {
      const p = document.createElement('div');
      p.className = 'game-dialog-text';
      p.textContent = String(text);
      box.appendChild(p);
    }
    let field = null;
    if (input) {
      field = document.createElement('input');
      field.className = 'game-dialog-input';
      field.type = input.type === 'number' ? 'number' : 'text';
      if (input.type === 'number') { field.inputMode = 'numeric'; if (input.min != null) field.min = input.min; if (input.max != null) field.max = input.max; }
      if (input.placeholder) field.placeholder = input.placeholder;
      field.value = input.value != null ? String(input.value) : '';
      box.appendChild(field);
      if (input.type === 'number' && input.max != null) {
        const quick = document.createElement('div');
        quick.className = 'game-dialog-quick';
        [['1', input.min != null ? input.min : 1], ['½', Math.max(1, Math.floor(input.max / 2))], ['MAX', input.max]].forEach(([lbl, v]) => {
          const b = document.createElement('button');
          b.textContent = lbl;
          b.onclick = () => { field.value = String(v); field.focus(); };
          quick.appendChild(b);
        });
        box.appendChild(quick);
      }
    }
    if (options) {
      const list = document.createElement('div');
      list.className = 'game-dialog-list';
      options.forEach((o, i) => {
        const b = document.createElement('button');
        b.className = 'game-dialog-opt';
        b.textContent = String(o);
        b.onclick = () => finish(i);
        list.appendChild(b);
      });
      box.appendChild(list);
    }
    const btns = document.createElement('div');
    btns.className = 'imod-btns';
    if (cancel !== false) {
      const c = document.createElement('button');
      c.className = 'imod-btn imod-equip';
      c.textContent = cancel || _gdT('cancelBtn', 'Отмена');
      c.onclick = () => finish(cancelValue);
      btns.appendChild(c);
    }
    if (!options) {
      const o = document.createElement('button');
      o.className = 'imod-btn ' + (danger ? 'imod-sell' : 'game-dialog-ok');
      o.textContent = ok || 'OK';
      o.onclick = () => finish(input ? field.value : true);
      btns.appendChild(o);
    }
    box.appendChild(btns);
    ov.appendChild(box);
    const onKey = e => {
      if (e.key === 'Escape') { e.preventDefault(); finish(cancelValue); }
      else if (e.key === 'Enter' && !options) { e.preventDefault(); finish(input ? field.value : true); }
    };
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(ov);
    if (field) setTimeout(() => { field.focus(); field.select && field.select(); }, 30);
  });
}
function gameConfirm(text, opts = {}) {
  return _gameDialog({ title: opts.title, text, ok: opts.ok || _gdT('yesBtn', 'Да'), cancel: opts.cancel, danger: !!opts.danger });
}
function gamePrompt(text, opts = {}) {
  return _gameDialog({ title: opts.title, text, ok: opts.ok || 'OK', cancel: opts.cancel,
    input: { type: opts.type, value: opts.value, min: opts.min, max: opts.max, placeholder: opts.placeholder } });
}
function gamePick(text, options, opts = {}) {
  return _gameDialog({ title: opts.title, text, options, cancel: opts.cancel });
}
function gameAlert(text, opts = {}) {
  return _gameDialog({ title: opts.title, text, ok: opts.ok || 'OK', cancel: false });
}
