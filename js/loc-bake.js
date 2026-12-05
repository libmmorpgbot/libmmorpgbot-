// ── Локации, отрендеренные в Blender ─────────────────────
// Для открытых локаций (этажи прокачки, фарм-зоны, Мир, Бездна, Подземелье)
// земля целиком нарисована заранее: images/loc/<dir>/<cx>_<cy>.webp — по
// куску на чанк js/game.js (8×8 клеток, 32 пикселя на клетку, по краю поле в
// 2 пикселя, чтобы при сглаживании на стыках не было швов). Список —
// LOC_BAKE (js/loc-bake-data.js).
//
// Карта узнаётся по своей местности: id — FNV-1a от RLE, который присылает
// сервер (aeMap.terrain / openWorld.terrain). Поменяется генерация карты на
// сервере — id не совпадёт, и земля снова рисуется кодом, а не картинкой,
// которая уже не совпадает со стенами. Кусок, который так и не загрузился,
// тоже рисуется кодом.

const _LOC_P = 32, _LOC_C = 256, _LOC_M = 2;   // пикс/клетку, кусок, поле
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

let _locFor = null, _locEntry = null;
const _locImgs = new Map();      // 'dir|cx,cy' -> { img, ok, failed }

// Запись для текущей карты или null.
function locBakeEntry() {
  const d = typeof dungeon !== 'undefined' ? dungeon : null;
  if (!d || typeof LOC_BAKE === 'undefined') return null;
  if (typeof _zonesEnabled !== 'undefined' && !_zonesEnabled) return null;
  if (_locFor === d) return _locEntry;
  _locFor = d; _locEntry = null;
  const terr = (d.aeMap && d.aeMap.terrain) || (d.openWorld && d.openWorld.terrain);
  if (!terr) return null;
  const id = _locFnv(terr) + (d.openWorld && d.openWorld.abyss ? 'a' : '');
  const e = LOC_BAKE[id];
  if (e && e.w === d.w && e.h === d.h) _locEntry = e;
  return _locEntry;
}

// Кусок чанка (cx, cy): { img, sx, sy, sw, sh } — нарисовать img из
// прямоугольника источника на весь холст чанка; { pending, base } — ещё
// грузится (залить base, после загрузки чанк перестроится); null — рисовать
// кодом.
function locBakeChunk(cx, cy) {
  const e = locBakeEntry();
  if (!e) return null;
  const k = e.dir + '|' + cx + ',' + cy;
  let s = _locImgs.get(k);
  if (!s) {
    s = { img: null, ok: false, failed: false, tries: 0 };
    _locImgs.set(k, s);
    if (_locImgs.size > _LOC_KEEP) {
      for (const [kk, ss] of _locImgs) {
        if (_locImgs.size <= _LOC_KEEP) break;
        if (ss.ok) _locImgs.delete(kk);
      }
    }
    const load = () => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        if (_locImgs.get(k) !== s) return;   // карта уже другая
        s.img = img; s.ok = true;
        _locRebuild(cx, cy);
      };
      img.onerror = () => {
        if (_locImgs.get(k) !== s) return;
        if (++s.tries <= _LOC_RETRIES) { setTimeout(load, 700 * s.tries); return; }
        s.failed = true;
        console.warn('[loc] кусок не загрузился, рисуем кодом:', k);
        _locRebuild(cx, cy);
      };
      img.src = '/images/loc/' + e.dir + '/' + cx + '_' + cy + '.webp?v=' + e.v + (s.tries ? '&retry=' + s.tries : '');
    };
    load();
  }
  if (s.failed) return null;
  if (!s.ok) return { pending: true, base: e.base };
  // Холст чанка — это мир [x0 - G, x0 + PX + G]; в куске 1 мировой пиксель =
  // P/TILE пикселя картинки, начало куска — на M пикселей левее/выше чанка.
  const k2 = _LOC_P / TILE, g = _CHUNK_G * k2;
  return { img: s.img, sx: _LOC_M - g, sy: _LOC_M - g, sw: _LOC_C + 2 * g, sh: _LOC_C + 2 * g };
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
  _locFor = null; _locEntry = null;
}
