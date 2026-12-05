// ── Локации, отрендеренные в Blender ─────────────────────
// Для открытых локаций (этажи прокачки, фарм-зоны, Мир, Бездна, Подземелье,
// карты событий) земля целиком нарисована заранее. В images/loc/<dir>/:
//   <cx>_<cy>.webp   — земля, по куску на чанк js/game.js (8×8 клеток,
//                      32 пикселя на клетку, по краю поле в 2 пикселя, чтобы
//                      при сглаживании на стыках не было швов);
//   o_<cx>_<cy>.webp — «верх»: кроны деревьев и верх скал с прозрачностью,
//                      рисуется поверх героев (js/loc-fx.js);
//   lo.webp          — вся карта мелко (8 пикселей на клетку): заглушка, пока
//                      грузится кусок, и миникарта;
//   meta.json        — огни (живое пламя поверх нарисованных факелов) и
//                      список кусков «верха».
// Список карт — LOC_BAKE (js/loc-bake-data.js).
//
// Карта узнаётся по своей местности: id — FNV-1a от RLE, который присылает
// сервер (aeMap.terrain / openWorld.terrain), а у карт без местности — от
// сетки стен плюс оформление (aeEvent или подземелье класса). Поменяется
// генерация карты на сервере — id не совпадёт, и земля снова рисуется кодом,
// а не картинкой, которая уже не совпадает со стенами. Кусок, который так и не
// загрузился, тоже рисуется кодом.

const _LOC_P = 32, _LOC_C = 256, _LOC_M = 2, _LOC_LO = 8;   // пикс/клетку, кусок, поле, мелкая карта
const _LOC_RETRIES = 3;
// Сколько раскодированных кусков держать (по ~270 КБ): вся карта Мира — это
// 266 кусков, на телефоне столько в памяти не нужно. Выброшенный кусок при
// возврате берётся из кэша браузера, без повторного скачивания.
const _LOC_KEEP = 72;

function _locFnv(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}
function _locGridId(d) {
  const look = d.aeEvent || (d.dungeonZone || d.classPads ? 'dz' : null);
  if (!look || !d.grid) return null;
  let h = 0x811c9dc5;
  for (let y = 0; y < d.grid.length; y++) {
    const row = d.grid[y];
    for (let x = 0; x < row.length; x++) h = Math.imul(h ^ row[x], 0x01000193);
  }
  return 'g' + (h >>> 0).toString(16).padStart(8, '0') + ':' + look;
}

let _locFor = null, _locEntry = null;
const _locImgs = new Map();      // 'dir|cx,cy' или 'dir|o:cx,cy' -> { img, ok, failed }
let _locMeta = null;             // { fires: Map 'cx,cy' -> [{x,y,big,small}], over: Set } для _locEntry
let _locLo = null;               // { img, ok } — lo.webp текущей карты
const _locPend = new Set();      // чанки, построенные заглушкой: перестроить, когда придёт lo.webp

// Запись для текущей карты или null.
function locBakeEntry() {
  const d = typeof dungeon !== 'undefined' ? dungeon : null;
  if (!d || typeof LOC_BAKE === 'undefined') return null;
  if (typeof _zonesEnabled !== 'undefined' && !_zonesEnabled) return null;
  if (_locFor === d) return _locEntry;
  _locFor = d; _locEntry = null; _locMeta = null; _locLo = null; _locPend.clear();
  const terr = (d.aeMap && d.aeMap.terrain) || (d.openWorld && d.openWorld.terrain);
  const id = terr ? _locFnv(terr) + (d.openWorld && d.openWorld.abyss ? 'a' : '') : _locGridId(d);
  const e = id && LOC_BAKE[id];
  if (e && e.w === d.w && e.h === d.h) {
    _locEntry = e;
    _locLoadSide(e);
  }
  return _locEntry;
}

function _locUrl(e, name, retry) {
  return '/images/loc/' + e.dir + '/' + name + '?v=' + e.v + (retry ? '&retry=' + retry : '');
}

// meta.json и lo.webp — по одному разу на карту.
function _locLoadSide(e) {
  const lo = { img: new Image(), ok: false };
  _locLo = lo;
  lo.img.decoding = 'async';
  lo.img.onload = () => {
    if (_locLo !== lo) return;
    lo.ok = true;
    // Чанки, нарисованные однотонной заливкой, — теперь размытой картой.
    for (const k of _locPend) { const [cx, cy] = k.split(',').map(Number); _locRebuild(cx, cy); }
    _locPend.clear();
  };
  lo.img.src = _locUrl(e, 'lo.webp');
  let tries = 0;
  const loadMeta = () => {
    fetch(_locUrl(e, 'meta.json', tries)).then(r => {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(m => {
      if (_locEntry !== e) return;
      const fires = new Map();
      for (const f of (m.fires || [])) {
        const k = Math.floor(f[0] / _CHUNK_PX) + ',' + Math.floor(f[1] / _CHUNK_PX);
        // 0 факел, 1 жаровня/костёр, 2 фонарь, 3 свечи — js/pixi-world.js _updateLights
        const t = { x: f[0], y: f[1] + (f[2] === 1 ? 4 : 2), big: f[2] === 1, small: f[2] === 3 };
        if (!fires.has(k)) fires.set(k, []);
        fires.get(k).push(t);
      }
      _locMeta = { fires, over: new Set(m.over || []) };
      // Огни уже построенных чанков — без перестройки, _updateTiles читает их каждый кадр.
      if (typeof _chunkTorches !== 'undefined') {
        for (const [k, list] of fires) if (_chunkTorches.has(k)) _chunkTorches.set(k, list);
      }
    }).catch(err => {
      if (_locEntry !== e) return;
      if (++tries <= _LOC_RETRIES) { setTimeout(loadMeta, 700 * tries); return; }
      console.warn('[loc] meta.json не загрузился — без живых огней и крон:', err && err.message);
    });
  };
  loadMeta();
}

// Загрузка одной картинки-куска с повторами. onDone(ok) — когда загрузилась
// или окончательно нет.
function _locPiece(k, name, onDone) {
  let s = _locImgs.get(k);
  if (s) return s;
  const e = _locEntry;
  s = { img: null, ok: false, failed: false, tries: 0 };
  _locImgs.set(k, s);
  if (_locImgs.size > _LOC_KEEP) {
    for (const [kk, ss] of _locImgs) {
      if (_locImgs.size <= _LOC_KEEP) break;
      if (ss.ok && kk !== k) _locImgs.delete(kk);
    }
  }
  const load = () => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      if (_locImgs.get(k) !== s) return;   // карта уже другая
      s.img = img; s.ok = true;
      onDone(true);
    };
    img.onerror = () => {
      if (_locImgs.get(k) !== s) return;
      if (++s.tries <= _LOC_RETRIES) { setTimeout(load, 700 * s.tries); return; }
      s.failed = true;
      console.warn('[loc] кусок не загрузился:', k);
      onDone(false);
    };
    img.src = _locUrl(e, name, s.tries);
  };
  load();
  return s;
}

// Кусок чанка (cx, cy): { img, sx, sy, sw, sh } — нарисовать img из
// прямоугольника источника на весь холст чанка; { pending, base, lo } — ещё
// грузится (залить base или нарисовать lo — размытую мелкую карту; после
// загрузки чанк перестроится); null — рисовать кодом.
function locBakeChunk(cx, cy) {
  const e = locBakeEntry();
  if (!e) return null;
  const s = _locPiece(e.dir + '|' + cx + ',' + cy, cx + '_' + cy + '.webp', () => _locRebuild(cx, cy));
  if (s.failed) return null;
  if (!s.ok) {
    let lo = null;
    if (_locLo && _locLo.ok) {
      // Холст чанка — это мир [x0 - G, x0 + PX + G]; в lo.webp клетка — 8 пикселей.
      const k = _LOC_LO / TILE, g = _CHUNK_G * k;
      lo = { img: _locLo.img, sx: Math.max(0, cx * _CHUNK_T * _LOC_LO - g), sy: Math.max(0, cy * _CHUNK_T * _LOC_LO - g),
             sw: _CHUNK_T * _LOC_LO + 2 * g, sh: _CHUNK_T * _LOC_LO + 2 * g };
    } else _locPend.add(cx + ',' + cy);
    return { pending: true, base: e.base, lo };
  }
  // В куске 1 мировой пиксель = P/TILE пикселя картинки, начало куска — на M
  // пикселей левее/выше чанка.
  const k2 = _LOC_P / TILE, g = _CHUNK_G * k2;
  return { img: s.img, sx: _LOC_M - g, sy: _LOC_M - g, sw: _LOC_C + 2 * g, sh: _LOC_C + 2 * g };
}

// Огни чанка из meta.json ([] — пока не загрузился или огней нет).
function locBakeFires(cx, cy) {
  return (_locMeta && _locMeta.fires.get(cx + ',' + cy)) || [];
}

// Есть ли у чанка «верх» (кроны/скалы поверх героев).
function locBakeHasOver(cx, cy) {
  return !!(_locMeta && _locMeta.over.has(cx + ',' + cy));
}

// Картинка «верха» чанка: Image, когда загрузилась, иначе null (onReady
// позовётся после загрузки).
function locBakeOverImg(cx, cy, onReady) {
  const e = locBakeEntry();
  if (!e) return null;
  const s = _locPiece(e.dir + '|o:' + cx + ',' + cy, 'o_' + cx + '_' + cy + '.webp', ok => { if (ok && onReady) onReady(); });
  return s.ok ? s.img : null;
}

// Мелкая карта целиком (8 пикселей на клетку) для миникарты, или null.
function locBakeLo() {
  const e = locBakeEntry();
  return e && _locLo && _locLo.ok ? _locLo.img : null;
}

// Фильтр для вкладки «Карта»: тёмные рендеры (ночь, подземелья) осветлить,
// светлые (снег, пустыня) оставить как есть.
function locBakeMapFilter() {
  const e = locBakeEntry();
  if (!e || !e.base) return 'none';
  const n = parseInt(e.base.slice(1), 16);
  const lum = (0.299 * (n >> 16 & 255) + 0.587 * (n >> 8 & 255) + 0.114 * (n & 255)) / 255;
  return lum < 0.3 ? 'brightness(1.45) saturate(1.1)' : 'none';
}

// Оттенок, которым подкрашены герои и монстры на этой карте (0xffffff — никакого).
function locBakeTint() {
  const e = locBakeEntry();
  return e && e.tint ? parseInt(e.tint, 16) : 0xffffff;
}

// Загруженный (или окончательно не загрузившийся) кусок — перестроить только
// его чанк: холст из кэша и спрайт с текстурой.
function _locRebuild(cx, cy) {
  const key = cx + ',' + cy;
  if (typeof _tileChunks !== 'undefined') _tileChunks.delete(key);
  if (typeof pixiInvalidateChunk === 'function') pixiInvalidateChunk(key);
}

// Новая карта — прежние куски не нужны (картинки остаются в кэше браузера).
function locBakeReset() {
  _locImgs.clear();
  _locFor = null; _locEntry = null; _locMeta = null; _locLo = null; _locPend.clear();
  if (typeof locFxClear === 'function') locFxClear();
}
