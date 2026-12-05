// ── Живые слои поверх нарисованных локаций (js/loc-bake.js) ──
// Земля из Blender — неподвижная картинка. Поверх неё, только на таких картах:
//
//   «верх»   — кроны деревьев и верх скал (o_<cx>_<cy>.webp) над героями и
//              монстрами; вокруг игрока в нём вырезано прозрачное окно, чтобы
//              своего героя под деревом было видно;
//   вода     — блики на воде, пятна жара на лаве, искры на льду, пузыри на
//              болоте — по клеткам WATER местности, которые сейчас на экране;
//   погода   — частицы по биому: снег, угли, светлячки, пыль, пепел, туман.
//
// Пламя факелов и жаровен — в js/pixi-world.js (_updateLights): огни из
// meta.json попадают туда через _chunkTorches.
//
// Всё здесь — пулы спрайтов на общих текстурах, ничего не создаётся каждый кадр.
// На слабых устройствах (_qualityTier > 0) окно в кронах — без фильтра
// (прозрачнее весь кусок у игрока), частиц и бликов меньше.

const _LOCFX_OVER_MAX = 48;          // сколько спрайтов «верха» держать на GPU
const _locOverSpr = new Map();       // 'cx,cy' -> Sprite
let _locOverCt = null, _locHole = null, _locHoleTex = null, _locOverFilter = null;
const _locWaterSpr = []; let _locWaterN = 0;
const _locAmbSpr = [];  let _locAmbN = 0;     // ADD — угли, светлячки
const _locAmbSprN = []; let _locAmbNN = 0;    // NORMAL — снег, пыль, пепел, туман
const _locParts = [];
let _locFxFor = null, _locLastTs = 0;

function _locFxLite() { return typeof _qualityTier !== 'undefined' && _qualityTier > 0; }

function _locEnsureOver() {
  if (_locOverCt) return;
  _locOverCt = new PIXI.Container();
  _locOverWrap.addChild(_locOverCt);
  // Окно вокруг игрока: радиальное пятно, которое СТИРАЕТ уже нарисованные
  // кроны. ERASE работает только внутри отдельной текстуры — её даёт фильтр
  // на обёртке (AlphaFilter с alpha 1 ничего не меняет в цвете).
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const c = cv.getContext('2d');
  const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.55, 'rgba(255,255,255,0.8)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(0, 0, 128, 128);
  _locHoleTex = PIXI.Texture.from(cv);
  _locHole = new PIXI.Sprite(_locHoleTex);
  _locHole.anchor.set(0.5);
  _locHole.blendMode = PIXI.BLEND_MODES.ERASE;
  _locOverWrap.addChild(_locHole);
}

function _locSetFilter(on) {
  if (on) {
    if (!_locOverFilter) {
      const AF = PIXI.AlphaFilter || (PIXI.filters && PIXI.filters.AlphaFilter);
      if (!AF) return false;
      _locOverFilter = new AF(1);
      _locOverFilter.resolution = _pixiApp.renderer.resolution;
    }
    if (!_locOverWrap.filters) {
      _locOverWrap.filters = [_locOverFilter];
      _locOverWrap.filterArea = _pixiApp.screen;
    }
    return true;
  }
  if (_locOverWrap.filters) { _locOverWrap.filters = null; _locOverWrap.filterArea = null; }
  return false;
}

function _locUpdateOver(e) {
  _locEnsureOver();
  const R = _tileRange, gen = _tileVisGen;
  let any = false;
  for (let cy = R.c0y; cy <= R.c1y; cy++) for (let cx = R.c0x; cx <= R.c1x; cx++) {
    if (!locBakeHasOver(cx, cy)) continue;
    const key = cx + ',' + cy;
    let sp = _locOverSpr.get(key);
    if (!sp) {
      const img = locBakeOverImg(cx, cy, null);
      if (!img) continue;
      // Кусок 260×260 с полем 2 пикселя: берём середину 256×256, она ровно
      // покрывает чанк (32 пикселя картинки на клетку = 40 мировых).
      const base = new PIXI.BaseTexture(img);
      sp = new PIXI.Sprite(new PIXI.Texture(base, new PIXI.Rectangle(_LOC_M, _LOC_M, _LOC_C, _LOC_C)));
      sp.x = cx * _CHUNK_PX; sp.y = cy * _CHUNK_PX;
      sp.scale.set(_CHUNK_PX / _LOC_C);
      _locOverCt.addChild(sp);
      _locOverSpr.set(key, sp);
    }
    sp._locGen = gen;
    any = true;
  }
  _locOverSpr.forEach(sp => { sp.visible = sp._locGen === gen; });
  if (_locOverSpr.size > _LOCFX_OVER_MAX) {
    for (const [k, sp] of _locOverSpr) {
      if (_locOverSpr.size <= _LOCFX_OVER_MAX) break;
      if (sp.visible) continue;
      _locOverCt.removeChild(sp);
      sp.destroy({ texture: true, baseTexture: true });
      _locOverSpr.delete(k);
    }
  }
  _locOverWrap.visible = any;
  if (!any) { _locSetFilter(false); return; }
  const p = typeof player !== 'undefined' ? player : null;
  const px = p ? p.x : -1e6, py = p ? p.y - 20 : -1e6;
  // Окно проявляется, только пока герой под кроной: иначе соседние деревья
  // светились бы дырой, мимо которой просто проходишь.
  const now = performance.now();
  if (now - _locCovT > 150) { _locCovT = now; _locCovered = p ? _locCoveredAt(px, py) : false; }
  _locHoleA += ((_locCovered ? 1 : 0) - _locHoleA) * 0.12;
  if (_locHoleA < 0.01) _locHoleA = 0;
  const hole = !_locFxLite() && p && _locHoleA > 0 && _locSetFilter(true);
  _locHole.visible = !!hole;
  if (hole) {
    _locHole.x = px; _locHole.y = py;
    _locHole.scale.set(2 * 78 / 128);
    _locHole.alpha = 0.82 * _locHoleA;
    _locOverSpr.forEach(sp => { sp.alpha = 1; });
  } else if (!_locFxLite()) {
    _locSetFilter(false);
    _locOverSpr.forEach(sp => { sp.alpha = 1; });
  } else {
    _locSetFilter(false);
    // Без фильтра стирать нечем: прозрачнее весь кусок, в котором игрок.
    _locOverSpr.forEach(sp => {
      if (!sp.visible) return;
      const inside = px > sp.x - 40 && px < sp.x + _CHUNK_PX + 40 && py > sp.y - 40 && py < sp.y + _CHUNK_PX + 40;
      sp.alpha = inside && _locCovered ? 0.45 : 1;
    });
  }
}

// Закрыт ли герой «верхом»: непрозрачность картинки крон в нескольких точках
// его фигуры (ноги, пояс, голова). Читается с маленького холста, не чаще
// раза в 150 мс.
let _locCovT = 0, _locCovered = false, _locHoleA = 0, _locProbe = null;
function _locCoveredAt(x, y) {
  if (!_locProbe) {
    const cv = document.createElement('canvas'); cv.width = cv.height = 1;
    _locProbe = cv.getContext('2d', { willReadFrequently: true });
  }
  const k = _LOC_C / _CHUNK_PX;
  for (let i = 0; i < 3; i++) {
    const wy = y + 14 - i * 22;
    const cx = Math.floor(x / _CHUNK_PX), cy = Math.floor(wy / _CHUNK_PX);
    if (!locBakeHasOver(cx, cy)) continue;
    const img = locBakeOverImg(cx, cy, null);
    if (!img) continue;
    const ix = _LOC_M + (x - cx * _CHUNK_PX) * k, iy = _LOC_M + (wy - cy * _CHUNK_PX) * k;
    _locProbe.clearRect(0, 0, 1, 1);
    _locProbe.drawImage(img, ix, iy, 1, 1, 0, 0, 1, 1);
    try { if (_locProbe.getImageData(0, 0, 1, 1).data[3] > 90) return true; } catch (err) { return true; }
  }
  return false;
}

// ── вода ──
function _locHash(a, b, s) {
  let h = (a * 374761393 + b * 668265263 + s * 2246822519) | 0;
  h = Math.imul(h ^ (h >>> 15), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const _LOC_WATER_OF = { forest: 'water', swamp: 'bog', wastes: 'lava', abyss: 'lava' };
function _locUpdateWater(e, ts) {
  _locWaterN = 0;
  const Z = typeof _zoneLayout === 'function' ? _zoneLayout() : null;
  if (!Z || !Z.at || !e.water) { _hideRest(_locWaterSpr, 0); return; }
  const R = _tileRange, lite = _locFxLite(), cap = lite ? 90 : 260;
  const tx0 = R.c0x * _CHUNK_T, tx1 = (R.c1x + 1) * _CHUNK_T - 1;
  const ty0 = R.c0y * _CHUNK_T, ty1 = (R.c1y + 1) * _CHUNK_T - 1;
  const W = WORLD_T.WATER, T = TILE, t = ts * 0.001;
  for (let ty = ty0; ty <= ty1 && _locWaterN < cap; ty++) for (let tx = tx0; tx <= tx1 && _locWaterN < cap; tx++) {
    if (Z.at(tx, ty) !== W || tx >= dungeon.w || ty >= dungeon.h) continue;
    const kind = e.water === 'mix' ? (_LOC_WATER_OF[Z.biomeAt(tx, ty)] || 'water') : e.water;
    const h1 = _locHash(tx, ty, 1), h2 = _locHash(tx, ty, 2), h3 = _locHash(tx, ty, 3);
    const x = tx * T, y = ty * T;
    if (kind === 'lava') {
      // Жар дышит пятнами, иногда вспыхивает пузырь.
      const a = 0.09 + 0.07 * Math.sin(t * 1.4 + h1 * 6.28);
      _locWaterSp(x + 20 + (h2 - 0.5) * 10, y + 20 + (h3 - 0.5) * 10, 30, 0xff6a1a, a, _texGlow, 128, 1);
      const b = Math.pow(Math.max(0, Math.sin(t * (0.7 + h2 * 0.6) + h3 * 6.28)), 14);
      if (b > 0.05) _locWaterSp(x + 6 + h1 * 28, y + 6 + h2 * 28, 2 + b * 3, 0xffd070, 0.8 * b, _texDot, 64, 1);
    } else if (kind === 'acid') {
      // Кислота (Трон LIBERTY🗽) течёт: ядовитое свечение дышит, по течению
      // бегут светлые струи, иногда лопается пузырь. Течение — вдоль русла:
      // есть соседи сверху/снизу — вниз, иначе — вбок.
      const vert = Z.at(tx, ty + 1) === W || Z.at(tx, ty - 1) === W;
      const a = 0.11 + 0.07 * Math.sin(t * 1.7 + h1 * 6.28);
      _locWaterSp(x + 20 + (h2 - 0.5) * 10, y + 20 + (h3 - 0.5) * 10, 30, 0x6cff1e, a, _texGlow, 128, 1);
      for (let k = 0; k < 2; k++) {
        const ph = ((t * (0.55 + h2 * 0.3) + h1 + k * 0.5) % 1);
        const along = ph * 40, across = 8 + ((h3 + k * 0.37) % 1) * 24;
        const sp = _locWaterSp(vert ? x + across : x + along, vert ? y + along : y + across, 4.5, 0xdcff80,
          0.38 * Math.sin(ph * Math.PI), _texDot, 64, 1);
        if (vert) sp.scale.x *= 0.3; else sp.scale.y *= 0.3;
      }
      const b = Math.pow(Math.max(0, Math.sin(t * (0.9 + h2 * 0.7) + h3 * 6.28)), 12);
      if (b > 0.05) _locWaterSp(x + 6 + h1 * 28, y + 6 + h2 * 28, 1.5 + b * 3, 0xc8ff50, 0.85 * b, _texDot, 64, 1);
    } else if (kind === 'ice') {
      const b = Math.pow(Math.max(0, Math.sin(t * (0.5 + h1 * 0.5) + h2 * 6.28)), 24);
      if (b > 0.05) _locWaterSp(x + 4 + h3 * 32, y + 4 + h1 * 32, 1.6 + b * 1.6, 0xffffff, 0.9 * b, _texDot, 64, 1);
    } else if (kind === 'bog') {
      const ph = (t * (0.25 + h1 * 0.2) + h2) % 1;
      if (ph < 0.3) _locWaterSp(x + 6 + h3 * 28, y + 6 + h1 * 28, 1.5 + ph * 8, 0x9fd08a, 0.22 * (1 - ph / 0.3), _texDot, 64, 1);
    } else {
      // Вода и оазис: блик ползёт по течению и гаснет.
      const b = Math.pow(Math.max(0, Math.sin(t * (0.8 + h1 * 0.5) + h2 * 6.28)), 3);
      if (b > 0.04) {
        const sp = _locWaterSp(x + 6 + h3 * 28 + Math.sin(t * 0.7 + h1 * 9) * 3, y + 8 + h1 * 24, 5, 0xdff4ff, 0.32 * b, _texDot, 64, 1);
        sp.scale.y *= 0.28;
      }
    }
  }
  _hideRest(_locWaterSpr, _locWaterN);
}
function _locWaterSp(x, y, r, tint, alpha, tex, texSize) {
  const sp = _takePooled(_locWaterSpr, _locWaterN++, _locWaterCt, tex, PIXI.BLEND_MODES.ADD);
  if (sp.texture !== tex) sp.texture = tex;
  sp.x = x; sp.y = y; sp.scale.set(r * 2 / texSize); sp.tint = tint; sp.alpha = alpha;
  return sp;
}

// ── погода ──
const _LOC_AMB = {
  snow:   { n: 70, add: false },
  embers: { n: 45, add: true },
  flies:  { n: 26, add: true },
  dust:   { n: 40, add: false },
  ash:    { n: 50, add: false },
  fog:    { n: 9,  add: false },
};
function _locSpawn(p, kind, vx0, vy0, vw, vh, anywhere) {
  const r = Math.random;
  p.x = vx0 + r() * vw;
  p.y = anywhere ? vy0 + r() * vh : (kind === 'embers' ? vy0 + vh + 10 : kind === 'dust' ? vy0 + r() * vh : vy0 - 10);
  if (!anywhere && kind === 'dust') p.x = vx0 - 10;
  if (!anywhere && (kind === 'flies' || kind === 'fog')) { p.x = vx0 + r() * vw; p.y = vy0 + r() * vh; }
  p.ph = r() * 6.28; p.age = 0; p.s = 0.6 + r() * 0.8;
  switch (kind) {
    case 'snow':   p.vx = -8 + r() * 10; p.vy = 26 + r() * 26; p.life = 1e9; break;
    case 'ash':    p.vx = 6 + r() * 10;  p.vy = 10 + r() * 12; p.life = 1e9; break;
    case 'embers': p.vx = -6 + r() * 12; p.vy = -(22 + r() * 30); p.life = 2.5 + r() * 3; break;
    case 'dust':   p.vx = 28 + r() * 30; p.vy = -3 + r() * 6; p.life = 1e9; break;
    case 'flies':  p.vx = 0; p.vy = 0; p.life = 5 + r() * 6; break;
    case 'fog':    p.vx = 6 + r() * 8; p.vy = -1 + r() * 2; p.life = 14 + r() * 10; break;
  }
}
function _locUpdateAmb(e, ts, camX, camY) {
  _locAmbN = 0; _locAmbNN = 0;
  const cfg = _LOC_AMB[e.fx];
  if (!cfg) { _hideRest(_locAmbSpr, 0); _hideRest(_locAmbSprN, 0); return; }
  const dt = Math.min(0.1, Math.max(0, (ts - _locLastTs) * 0.001));
  const vw = _pixiApp.screen.width / ZOOM, vh = (_pixiApp.screen.height - HEADER_H) / ZOOM;
  const vx0 = camX - 20, vy0 = camY - 20, VW = vw + 40, VH = vh + 40;
  const n = Math.round(cfg.n * (_locFxLite() ? 0.4 : 1) * Math.min(1.6, Math.max(0.6, vw * vh / (520 * 700))));
  while (_locParts.length < n) { const p = {}; _locSpawn(p, e.fx, vx0, vy0, VW, VH, true); _locParts.push(p); }
  _locParts.length = n;
  const t = ts * 0.001;
  for (let i = 0; i < n; i++) {
    const p = _locParts[i];
    p.age += dt;
    if (e.fx === 'flies') {
      p.vx += (Math.sin(t * 0.9 + p.ph * 3) * 14 - p.vx) * dt; p.vy += (Math.cos(t * 0.7 + p.ph * 5) * 10 - p.vy) * dt;
    }
    p.x += (p.vx + (e.fx === 'snow' || e.fx === 'ash' ? Math.sin(t * 1.3 + p.ph) * 10 : 0)) * dt;
    p.y += p.vy * dt;
    const out = p.x < vx0 - 160 || p.x > vx0 + VW + 160 || p.y < vy0 - 160 || p.y > vy0 + VH + 160;
    if (out || p.age > p.life) {
      // Вышла за экран «своим ходом» (снег вниз, угли вверх, пыль вправо) —
      // новая с того края, откуда они приходят; осталась позади, потому что
      // ушла камера, — где угодно на экране.
      const natural = out && ((e.fx === 'snow' || e.fx === 'ash') ? p.y > vy0 + VH : e.fx === 'embers' ? p.y < vy0 : e.fx === 'dust' ? p.x > vx0 + VW : false);
      _locSpawn(p, e.fx, vx0, vy0, VW, VH, out && !natural);
      continue;
    }
    // Появление и угасание по краям жизни, чтобы ничего не выскакивало.
    const fade = p.life > 1e8 ? 1 : Math.min(1, p.age / 0.8, (p.life - p.age) / 0.8);
    switch (e.fx) {
      case 'snow':   _locAmbSp(false, p.x, p.y, 1.6 * p.s, 0xffffff, 0.75 * fade, _texDot, 64); break;
      case 'ash':    _locAmbSp(false, p.x, p.y, 1.3 * p.s, 0x9a948e, 0.6 * fade, _texDot, 64); break;
      case 'dust':   _locAmbSp(false, p.x, p.y, 1.2 * p.s, 0xe8cf9c, 0.35 * fade, _texDot, 64); break;
      case 'embers': {
        const f = 0.7 + 0.3 * Math.sin(t * 9 + p.ph);
        _locAmbSp(true, p.x + Math.sin(t * 2 + p.ph) * 4, p.y, 1.4 * p.s, 0xff8a2a, 0.85 * fade * f, _texDot, 64);
        break;
      }
      case 'flies': {
        const f = Math.pow(0.5 + 0.5 * Math.sin(t * 2.2 + p.ph * 4), 2);
        _locAmbSp(true, p.x, p.y, 7 * p.s, 0xc8ff6a, 0.22 * fade * f, _texGlow, 128);
        _locAmbSp(true, p.x, p.y, 1.3, 0xf4ffb0, 0.9 * fade * f, _texDot, 64);
        break;
      }
      // Над кислотой (Трон) туман ядовито-зелёный.
      case 'fog':    _locAmbSp(false, p.x, p.y, 150 * p.s, (locBakeEntry() || {}).water === 'acid' ? 0x9cff6a : 0xc8d0dc, 0.07 * fade, _texGlow, 128); break;
    }
  }
  _hideRest(_locAmbSpr, _locAmbN); _hideRest(_locAmbSprN, _locAmbNN);
}
function _locAmbSp(add, x, y, r, tint, alpha, tex, texSize) {
  const sp = add ? _takePooled(_locAmbSpr, _locAmbN++, _locAmbCt, tex, PIXI.BLEND_MODES.ADD)
                 : _takePooled(_locAmbSprN, _locAmbNN++, _locAmbCt, tex, 0);
  if (sp.texture !== tex) sp.texture = tex;
  sp.x = x; sp.y = y; sp.scale.set(r * 2 / texSize); sp.tint = tint; sp.alpha = alpha;
}

// Каждый кадр, после всех слоёв мира (pixiWorldRender, js/pixi-world.js).
function locFxUpdate(ts, camX, camY) {
  if (!_locOverWrap) return;
  const e = typeof locBakeEntry === 'function' ? locBakeEntry() : null;
  const d = typeof dungeon !== 'undefined' ? dungeon : null;
  if (_locFxFor !== d) { _locFxFor = d; _locParts.length = 0; }
  if (!e) {
    _locOverWrap.visible = false; _locSetFilter(false);
    _hideRest(_locWaterSpr, 0); _hideRest(_locAmbSpr, 0); _hideRest(_locAmbSprN, 0);
    _locLastTs = ts;
    return;
  }
  _ensureBaked();
  _locUpdateOver(e);
  _locUpdateWater(e, ts);
  _locUpdateAmb(e, ts, camX, camY);
  _locLastTs = ts;
}

// Новая карта: «верх» прежней больше не нужен.
function locFxClear() {
  _locOverSpr.forEach(sp => {
    if (sp.parent) sp.parent.removeChild(sp);
    try { sp.destroy({ texture: true, baseTexture: true }); } catch (err) { /* контекст уже потерян */ }
  });
  _locOverSpr.clear();
  _locParts.length = 0;
}

// Контекст WebGL потерян/пересоздан (_dropGpuState): все спрайты и текстуры —
// на старом контексте, только забыть ссылки; контейнеры создаются заново.
function locFxDrop() {
  _locOverSpr.clear();
  _locOverCt = null; _locHole = null; _locHoleTex = null; _locOverFilter = null;
  _locWaterSpr.length = 0; _locWaterN = 0;
  _locAmbSpr.length = 0; _locAmbN = 0;
  _locAmbSprN.length = 0; _locAmbNN = 0;
}

// Подкраска героев и монстров под свет локации: множитель к их собственному
// оттенку (вспышка от удара, заморозка — остаются видны).
function locFxTint(c) {
  const k = typeof locBakeTint === 'function' ? locBakeTint() : 0xffffff;
  if (k === 0xffffff) return c;
  const r = ((c >> 16) & 255) * ((k >> 16) & 255) / 255;
  const g = ((c >> 8) & 255) * ((k >> 8) & 255) / 255;
  const b = (c & 255) * (k & 255) / 255;
  return (r << 16) | (g << 8) | b;
}
