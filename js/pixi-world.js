// ── pixi-world.js — PixiJS WebGL world renderer ────────────────────────────
// Replaces Canvas 2D world drawing; HUD stays on _uiOverlay (2D canvas).

const _isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

let _pixiApp = null;
let _worldCt  = null;   // Container — camera transform applied here
let _tileCt   = null;
let _voidSpr  = null;   // TilingSprite — порода за краем карты
let _lightsCt = null;   // torch flames + warm glow (pooled additive sprites — see _updateLights)
let _aoeGfx   = null;   // AOE rings (Graphics, cleared each frame)
let _npcCt    = null;   // NPC bodies (Container — pooled per-npc sprite+gfx)
let _npcNames = [];      // PIXI.Text per NPC
let _dropCt   = null;   // ground loot (pooled sprites — see _updateDrops)
let _partCt   = null;   // particles (pooled sprites — see _updateParticles)
let _fxGroundCt = null, _fxTopCt = null, _fxSmokeCt = null; // боевые эффекты (js/fx.js)
let _enemyCt  = null;
let _otherPCt = null;
let _projGfx  = null;   // arrows (a stroked line + a head — cheap as geometry)
let _projCt   = null;   // magic bolts (pooled sprites — three circles each was not)
let _playerCt = null;
let _plAura = null;
let _dmgNumCt = null;
let _locWaterCt = null, _locOverWrap = null, _locAmbCt = null;   // js/loc-fx.js
let _petCt = null; // holds every player's pet follower (see _updatePets)
// Помощник игрока (js/helpers.js): эффекты на полу — под игроком, сам он и
// частицы — над ним. См. _updateHelperLayer.
let _helperGroundCt = null, _helperCt = null;
let _decalCt = null;   // ground decals: teleport pads, level gates (below everything)
let _wallCt  = null;   // zone barriers (above everything — they are walls, not floor)

// Entity sprite pools
const _enemyPool  = new Map(); // id  → {ct, spr, gfx}
const _otherPool  = new Map(); // sid → {ct, spr, gfx}
const _npcPool    = new Map(); // npc.id → {ct, spr, gfx}

// Player rendering objects
let _plSpr = null, _plGfx = null, _plSfx = null, _plSfxState = {}, _plWl = null;

// petId whose sheets loadPetSprites() has been asked to fetch for the LOCAL
// player. Other players' pets are fetched as their ids arrive (js/network.js).
let _petLoadedFor = null;

// ── damage numbers ────────────────────────────────────────────────────────
// Measured on this exact PixiJS build (7.4.2, desktop, dev bench): thirty
// damage numbers all changing their text cost 1.257ms a frame as PIXI.Text
// and 0.232ms as BitmapText. PIXI.Text is a canvas rasteriser wearing a
// sprite costume — assigning .text re-runs strokeText/fillText into its own
// private canvas and re-uploads that canvas to the GPU, which for a recycled
// damage number is every single time one appears. BitmapText reads glyphs
// from one atlas baked once, so a new number is a new vertex list and
// nothing else, and all of them collapse into one draw call.
//
// The atlas holds only what damage numbers are made of. Baking a full
// Latin+Cyrillic set was measured at 1.26 SECONDS across three 512px pages —
// unshippable; this set is ~25 glyphs on one page and bakes in ~7ms.
// A glyph the atlas lacks would render as NOTHING, silently, so every string
// is checked first and anything it cannot spell falls back to the PIXI.Text
// it always was. That covers the localised toasts, of which there is never
// more than one or two on screen.
const _DMG_FONT = 'libdmg';
const _DMG_BAKE_PX = 32;
let _dmgFontChars = null;   // Set<charCode>, or false once baking has failed
const _dmgBmp = []; let _dmgBmpN = 0;
const _dmgTxt = []; let _dmgTxtN = 0;
// Иконка перед летящим текстом — вместо эмодзи, которым он раньше начинался
// («🔒 Навык не изучен», «+12💰»): см. emojiSplit, js/icons.js.
const _dmgIco = []; let _dmgIcoN = 0;
const _dmgIcoTex = new Map();
function _dmgIconTex(name, color) {
  const key = name + '|' + color;
  let tex = _dmgIcoTex.get(key);
  if (!tex) {
    const img = typeof _getIconImg === 'function' ? _getIconImg(name, color, 48) : null;
    if (!img) return null;
    tex = PIXI.Texture.from(img);
    _dmgIcoTex.set(key, tex);
  }
  return tex;
}

function _ensureDmgFont() {
  if (_dmgFontChars) return true;
  if (_dmgFontChars === false) return false;
  try {
    const f = PIXI.BitmapFont.from(_DMG_FONT, {
      fontFamily: 'Arial', fontWeight: 'bold', fontSize: _DMG_BAKE_PX,
      fill: '#ffffff', stroke: '#000000', strokeThickness: 6,
    }, { chars: ['0123456789+-.,%()g \u00d7\u2212\u2665\u26a1'], resolution: 1, padding: 4 });
    _dmgFontChars = new Set();
    for (const k in f.chars) _dmgFontChars.add(+k);
    return true;
  } catch (err) {
    // Not silent: without the atlas every number falls back to the slow path
    // for the rest of the session, and that is worth knowing about.
    _dmgFontChars = false;
    if (typeof window.__reportClientError === 'function') {
      window.__reportClientError('bitmapfont', 'bake failed: ' + (err && err.message), err && err.stack);
    }
    return false;
  }
}
function _dmgSpellable(str) {
  if (!_dmgFontChars) return false;
  for (let i = 0; i < str.length; i++) {
    if (!_dmgFontChars.has(str.charCodeAt(i))) return false;
  }
  return true;
}

// Chunk sprite cache — separate from _tileChunks canvas cache (js/game.js).
// That one is capped at _CHUNK_MAX (96) with a comment sizing its worst-case
// CPU-side memory; this one held the GPU-uploaded PIXI.Texture for every
// distinct chunk ever built and was never capped at all. Per _updateTiles'
// own profiling comment below, the texture upload (PIXI.Texture.from, ~5ms
// avg, spikes over 30ms) is the EXPENSIVE half of building a chunk — the
// canvas draw that got the cap is the cheap ~0.6ms half. The only thing that
// ever cleared this was pixiInvalidateChunks(), and that only runs from
// buildTileCanvas() on a fresh gameStart (login/reconnect) — leftover
// plumbing from the old multi-floor game, where every floor change fired it.
// This world is one permanent floor now (MAX_FLOOR=1, server/index.js), so a
// long session that never reconnects never calls it again: every chunk a
// player ever walked past — up to ~8000 across the full map — stayed
// uploaded to the GPU for the rest of the session. That's an unbounded VRAM
// leak, worst on the mobile WebView this actually runs in, and reads exactly
// like the "игра фризит после долгой сессии" reports. Capped the same way
// _tileChunks is, oldest evicted first — see the eviction pass at the end of
// _updateTiles, which skips anything on screen this frame so eviction can
// never pop a visible chunk.
// Не const по той же причине, что и _CHUNK_MAX (js/game.js): на устройстве,
// которому не хватает памяти под холсты, оба потолка опускаются вместе —
// держать 96 спрайтов поверх урезанного кэша холстов незачем, текстуры под
// ними живут на той же памяти.
let _CHUNK_SPR_MAX = 96;
function pixiSetChunkSpriteCap(n) {
  _CHUNK_SPR_MAX = Math.max(8, n | 0);
}
const _chunkSprCache = new Map(); // "cx,cy" → PIXI.Sprite

// Texture caches
const _pTex = {};          // charType|animKey → PIXI.Texture[]
const _eTex = {};          // eid|sheetKey     → {down,up,left,right}: PIXI.Texture[]
const _npcTex = {};        // npc icon id      → PIXI.Texture[]
const _petTex = {};        // petId|animKey    → PIXI.Texture[]

// ── baked round textures ──────────────────────────────────────────────────
// Torch light and hit particles used to be PIXI.Graphics circles rebuilt from
// scratch every single frame: clear(), then beginFill/drawCircle/endFill per
// item. drawCircle is not a GPU primitive — Pixi TESSELLATES it in JavaScript
// into a fan of ~30 triangles, every frame, for every circle, and then
// re-uploads the whole geometry buffer. A burst of 120 particles over ten lit
// torches was ~4600 triangles built by hand in JS per frame, at 60fps.
//
// A textured quad is 2 triangles and needs no tessellation at all: the shape
// lives in the texture, and position/size/colour/alpha are just sprite
// properties the GPU already knows how to interpolate. Same pool, same
// container, one texture — so they all still collapse into a single draw call,
// but the per-frame CPU cost goes to roughly zero.
//
// It also looks better. A drawCircle is a flat disc with a hard tessellated
// edge; a baked radial gradient has real falloff, which is what a torch glow
// and a spark are supposed to have.
let _texGlow = null;  // wide soft falloff — torch light pools
let _texDot  = null;  // solid core, short rim — flames and particles
function _bakeRadial(size, stops) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const c = cv.getContext('2d');
  const h = size / 2;
  const g = c.createRadialGradient(h, h, 0, h, h, h);
  for (let i = 0; i < stops.length; i++) g.addColorStop(stops[i][0], 'rgba(255,255,255,' + stops[i][1] + ')');
  c.fillStyle = g;
  c.fillRect(0, 0, size, size);
  return PIXI.Texture.from(cv);
}
// A stroked circle baked into a texture. `rFrac` is the ring's radius as a
// fraction of half the texture, so a sprite scaled to diameter D draws a ring
// of radius D*rFrac/2. `dash` gives the dashed variants — rotating one of
// those is what produces the portal swirl, on the GPU, for free.
function _bakeRing(size, rFrac, lineW, dash) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const c = cv.getContext('2d');
  const h = size / 2;
  c.strokeStyle = '#ffffff';
  c.lineWidth = lineW;
  if (dash) c.setLineDash(dash);
  c.beginPath();
  c.arc(h, h, h * rFrac, 0, Math.PI * 2);
  c.stroke();
  return PIXI.Texture.from(cv);
}
// A rounded square, filled or outlined. Loot is drawn from these instead of
// drawRoundedRect for the reason measured in dev/render-check.html: a filled
// rounded rect plus a stroked one plus a halo circle came to 462 tessellated
// vertices PER PILE, rebuilt every frame because the pile bobs. Forty piles
// on screen after an event boss was 18,480 vertices a frame — 88% of the
// entire scene's geometry, for loot lying on the floor. As three sprites it
// is eighteen indices.
function _bakeRoundSquare(size, radius, lineW) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const c = cv.getContext('2d');
  const inset = lineW ? lineW / 2 + 1 : 1;
  const x0 = inset, y0 = inset, w = size - inset * 2, h = size - inset * 2;
  const r = Math.min(radius, w / 2, h / 2);
  c.beginPath();
  c.moveTo(x0 + r, y0);
  c.arcTo(x0 + w, y0,     x0 + w, y0 + h, r);
  c.arcTo(x0 + w, y0 + h, x0,     y0 + h, r);
  c.arcTo(x0,     y0 + h, x0,     y0,     r);
  c.arcTo(x0,     y0,     x0 + w, y0,     r);
  c.closePath();
  if (lineW) { c.strokeStyle = '#ffffff'; c.lineWidth = lineW; c.stroke(); }
  else { c.fillStyle = '#ffffff'; c.fill(); }
  return PIXI.Texture.from(cv);
}
// ── портал: воронка, руны, каменный обод ─────────────────────────────────
// Белые (или серые) текстуры: цвет даёт tint, вращение — rotation спрайта.
// Воронка — три закрученных рукава, к краю гаснут.
function _bakeVortex(size) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const c = cv.getContext('2d');
  const h = size / 2;
  c.globalCompositeOperation = 'lighter';
  for (let arm = 0; arm < 3; arm++) {
    const a0 = arm * Math.PI * 2 / 3;
    for (let i = 0; i <= 120; i++) {
      const t = i / 120;
      const a = a0 + t * Math.PI * 2.2;
      const rr = t * h * 0.94;
      const w = 2 + 13 * t * (1 - t * 0.55);
      c.fillStyle = 'rgba(255,255,255,' + (0.16 * Math.sin(Math.PI * Math.min(1, t * 1.15))) + ')';
      c.beginPath(); c.arc(h + Math.cos(a) * rr, h + Math.sin(a) * rr, w, 0, Math.PI * 2); c.fill();
    }
  }
  c.globalCompositeOperation = 'destination-in';
  const g = c.createRadialGradient(h, h, 0, h, h, h);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.82, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(0, 0, size, size);
  return PIXI.Texture.from(cv);
}
// Кольцо рун: 16 значков по окружности rFrac, каждый — 2-4 штриха.
function _bakeRunes(size, rFrac) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const c = cv.getContext('2d');
  const h = size / 2, R = h * rFrac;
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  c.strokeStyle = '#ffffff'; c.lineWidth = 3; c.lineCap = 'round';
  for (let k = 0; k < 16; k++) {
    const a = k * Math.PI * 2 / 16;
    c.save(); c.translate(h + Math.cos(a) * R, h + Math.sin(a) * R); c.rotate(a + Math.PI / 2);
    c.beginPath();
    const n = 2 + Math.floor(rnd() * 3);
    for (let j = 0; j < n; j++) {
      const x0 = (rnd() - 0.5) * 12, y0 = (rnd() - 0.5) * 14, x1 = (rnd() - 0.5) * 12, y1 = (rnd() - 0.5) * 14;
      c.moveTo(x0, y0); c.lineTo(x1, y1);
    }
    c.stroke(); c.restore();
  }
  return PIXI.Texture.from(cv);
}
// Каменный обод: 14 блоков разного тона, тёмные швы между ними, светлая
// кромка изнутри. Серый — tint лишь чуть подкрашивает камень.
function _bakeRim(size) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const c = cv.getContext('2d');
  const h = size / 2, r0 = h * 0.78, r1 = h * 0.98, N = 14;
  let seed = 11;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let k = 0; k < N; k++) {
    const a0 = k * Math.PI * 2 / N + 0.035, a1 = (k + 1) * Math.PI * 2 / N - 0.035;
    const v = 120 + Math.floor(rnd() * 70);
    const g = c.createRadialGradient(h, h, r0, h, h, r1);
    g.addColorStop(0, `rgb(${v + 40},${v + 38},${v + 34})`);
    g.addColorStop(0.35, `rgb(${v},${v - 2},${v - 6})`);
    g.addColorStop(1, `rgb(${v - 55},${v - 57},${v - 60})`);
    c.fillStyle = g;
    c.beginPath(); c.arc(h, h, r1 - rnd() * 3, a0, a1); c.arc(h, h, r0, a1, a0, true); c.closePath(); c.fill();
  }
  c.strokeStyle = 'rgba(20,18,16,0.9)'; c.lineWidth = 3;
  c.beginPath(); c.arc(h, h, r0, 0, Math.PI * 2); c.stroke();
  return PIXI.Texture.from(cv);
}
function _ensureBaked() {
  if (_texGlow) return;
  _texGlow = _bakeRadial(128, [[0, 1], [0.4, 0.38], [0.75, 0.07], [1, 0]]);
  _texDot  = _bakeRadial(64,  [[0, 1], [0.58, 1], [0.84, 0.5], [1, 0]]);
  // Baked at 4x the on-screen size these are ever drawn at, so the edge stays
  // clean when the sprite is scaled down to a ~50px pad.
  _texDisc = _bakeRadial(128, [[0, 1], [0.88, 1], [1, 0]]);
  // Stroke widths are chosen so that at the ~70 world-px diameter these rings
  // are actually drawn at, the on-screen line comes out the same thickness the
  // 2D versions had: lineW * D / 256 world px, x ZOOM for screen px.
  _texRing     = _bakeRing(256, 0.92, 15, null);        // pads/gates: 3 screen px
  _texRingThin = _bakeRing(256, 0.92, 9,  null);        // swirl core ring: 1.6 screen px
  _texRingDash = _bakeRing(256, 0.92, 12, [34, 29]);    // swirl rings: 2.4 screen px, ~11 dashes
  // 64px for an 18-20 world-px pile: corner radius 4/18 and outline 1.5/18 of
  // the pile's own width, scaled up to the bake size.
  _texGemFill = _bakeRoundSquare(64, 14, 0);
  _texGemEdge = _bakeRoundSquare(64, 14, 5);
  _texVortex = _bakeVortex(256);
  _texRunes  = _bakeRunes(256, 0.88);
  _texRim    = _bakeRim(256);
}
let _texDisc = null, _texRing = null, _texRingThin = null, _texRingDash = null;
let _texVortex = null, _texRunes = null, _texRim = null;

// ── затемнение Подземелья ─────────────────────────────────────────────────
// Склеп в духе Diablo: вокруг героя светлое пятно, к краям экрана — темнота
// с холодным оттенком. Один спрайт поверх мира (под HUD, он на своём холсте).
let _darkSpr = null;
function _updateAbyssDark(camX, camY) {
  const on = typeof _abyssFloor === 'function' && _abyssFloor() && typeof player !== 'undefined' && player;
  if (!on) { if (_darkSpr) _darkSpr.visible = false; return; }
  if (!_darkSpr) {
    _darkSpr = new PIXI.Sprite(_fxCanvas(512, (c, s) => {
      const h = s / 2;
      const g = c.createRadialGradient(h, h, s * 0.08, h, h, h);
      g.addColorStop(0, 'rgba(4,6,12,0)'); g.addColorStop(0.35, 'rgba(4,6,12,0.18)');
      g.addColorStop(0.7, 'rgba(4,6,12,0.62)'); g.addColorStop(1, 'rgba(2,3,8,0.88)');
      c.fillStyle = g; c.fillRect(0, 0, s, s);
    }));
    _darkSpr.anchor.set(0.5);
    _pixiApp.stage.addChild(_darkSpr);
  }
  const sw = _pixiApp.screen.width, sh = _pixiApp.screen.height;
  _darkSpr.visible = true;
  _darkSpr.x = (player.x - camX) * ZOOM;
  _darkSpr.y = HEADER_H + (player.y - 24 - camY) * ZOOM;
  // вписать так, чтобы до любого угла экрана доставал тёмный край
  const reach = Math.hypot(Math.max(_darkSpr.x, sw - _darkSpr.x), Math.max(_darkSpr.y, sh - _darkSpr.y));
  _darkSpr.scale.set(reach * 2.15 / 512);
}

// ── боевые эффекты (js/fx.js) ─────────────────────────────────────────────
// Текстуры запекаются один раз на холсте; все частицы — спрайты из пулов,
// по контейнеру на слой, так что любое их число — три вызова отрисовки.
let _fxTex = null;
function _fxCanvas(size, draw) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  draw(cv.getContext('2d'), size);
  return PIXI.Texture.from(cv);
}
function _ensureFxTex() {
  if (_fxTex) return;
  _ensureBaked();
  _fxTex = {
    dot: _texDot,
    glow: _texGlow,
    ring: _bakeRing(256, 0.9, 10, null),
    smoke: _bakeRadial(128, [[0, 0.9], [0.5, 0.45], [1, 0]]),
    // полумесяц: выпуклость вправо (+x), к краям тает
    slash: _fxCanvas(256, (c, s) => {
      const h = s / 2;
      const g = c.createRadialGradient(h - 40, h, 40, h - 40, h, 120);
      g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.55, 'rgba(255,255,255,0.15)');
      g.addColorStop(0.85, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g;
      c.beginPath(); c.arc(h - 40, h, 120, -1.25, 1.25); c.arc(h - 75, h, 95, 1.1, -1.1, true); c.closePath(); c.fill();
    }),
    shard: _fxCanvas(64, (c, s) => {
      c.fillStyle = '#fff'; c.shadowColor = '#fff'; c.shadowBlur = 6;
      c.beginPath(); c.moveTo(s * 0.5, 4); c.lineTo(s * 0.66, s * 0.5); c.lineTo(s * 0.5, s - 4); c.lineTo(s * 0.34, s * 0.5); c.closePath(); c.fill();
    }),
    star: _fxCanvas(64, (c, s) => {
      const h = s / 2;
      const g = c.createRadialGradient(h, h, 0, h, h, h * 0.45);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g; c.fillRect(0, 0, s, s);
      c.fillStyle = '#fff';
      for (const [w, l] of [[3, h], [2, h * 0.6]]) {
        c.save(); c.translate(h, h); if (l < h) c.rotate(Math.PI / 4);
        c.beginPath(); c.moveTo(0, -l); c.lineTo(w, 0); c.lineTo(0, l); c.lineTo(-w, 0); c.closePath(); c.fill();
        c.beginPath(); c.moveTo(-l, 0); c.lineTo(0, w); c.lineTo(l, 0); c.lineTo(0, -w); c.closePath(); c.fill();
        c.restore();
      }
    }),
    // рунный круг: два кольца, засечки, шестиконечная звезда и знаки
    rune: _fxCanvas(256, (c, s) => {
      const h = s / 2;
      c.strokeStyle = '#fff'; c.fillStyle = '#fff'; c.shadowColor = '#fff'; c.shadowBlur = 8;
      c.lineWidth = 6; c.beginPath(); c.arc(h, h, h * 0.9, 0, 6.283); c.stroke();
      c.lineWidth = 3; c.beginPath(); c.arc(h, h, h * 0.74, 0, 6.283); c.stroke();
      for (let i = 0; i < 24; i++) {
        const a = i / 24 * 6.283, r1 = h * 0.76, r2 = h * (i % 3 ? 0.82 : 0.88);
        c.beginPath(); c.moveTo(h + Math.cos(a) * r1, h + Math.sin(a) * r1); c.lineTo(h + Math.cos(a) * r2, h + Math.sin(a) * r2); c.stroke();
      }
      for (let k = 0; k < 2; k++) {
        c.beginPath();
        for (let i = 0; i <= 3; i++) { const a = i / 3 * 6.283 + k * Math.PI / 3 - Math.PI / 2; const x = h + Math.cos(a) * h * 0.72, y = h + Math.sin(a) * h * 0.72; if (i) c.lineTo(x, y); else c.moveTo(x, y); }
        c.stroke();
      }
      c.lineWidth = 2.5; c.beginPath(); c.arc(h, h, h * 0.28, 0, 6.283); c.stroke();
    }),
  };
}
const _fxPools = { ground: [], top: [], smoke: [] };
const _fxN = { ground: 0, top: 0, smoke: 0 };
function _updateFx() {
  if (typeof fxParts === 'undefined') return;
  _fxN.ground = 0; _fxN.top = 0; _fxN.smoke = 0;
  if (fxParts.length) _ensureFxTex();
  for (let i = 0; i < fxParts.length; i++) {
    const p = fxParts[i];
    if (p.delay > 0) continue;
    if (p.x < _vL - 80 || p.x > _vR + 80 || p.y < _vT - 80 || p.y > _vB + 120) continue;
    const prog = 1 - p.life / p.max;
    const a = p.fade === 'inout' ? Math.sin(Math.PI * prog) : (1 - prog * prog);
    if (a <= 0.01) continue;
    const layer = p.layer;
    const ct = layer === 'ground' ? _fxGroundCt : layer === 'smoke' ? _fxSmokeCt : _fxTopCt;
    const tex = _fxTex[p.k] || _fxTex.dot;
    const sp = _takePooled(_fxPools[layer], _fxN[layer]++, ct, tex, layer === 'smoke' ? null : PIXI.BLEND_MODES.ADD);
    if (sp.texture !== tex) sp.texture = tex;
    const size = (p.s0 + (p.s1 - p.s0) * prog) * (p.k === 'ring' || p.k === 'rune' ? 1 : FX_SCALE);
    const k = size / tex.width;
    sp.scale.set(k * p.sx, k);
    sp.x = p.x; sp.y = p.y - p.z;
    sp.rotation = p.align ? Math.atan2(p.vy - p.vz, p.vx) : p.rot;
    sp.tint = p.tint;
    sp.alpha = a * p.a0;
  }
  _hideRest(_fxPools.ground, _fxN.ground);
  _hideRest(_fxPools.top, _fxN.top);
  _hideRest(_fxPools.smoke, _fxN.smoke);
}
let _texGemFill = null, _texGemEdge = null;

// Sprite recycling. Each frame fills a pool from index 0 upward and then hides
// whatever the frame did not reach — so the live sprites are always a prefix
// and the hide loop can stop at the first one already hidden. Nothing is ever
// destroyed: a 120-particle burst pays its allocation once per session, not
// once per burst.
const _lightSpr = []; let _lightN = 0;
const _partSpr  = []; let _partN  = 0;
function _takePooled(pool, idx, parent, tex, blend) {
  let sp = pool[idx];
  if (!sp) {
    sp = new PIXI.Sprite(tex);
    sp.anchor.set(0.5);
    if (blend) sp.blendMode = blend;
    parent.addChild(sp);
    pool[idx] = sp;
  }
  sp.visible = true;
  return sp;
}
function _hideRest(pool, used) {
  for (let i = used; i < pool.length; i++) {
    if (!pool[i].visible) break;
    pool[i].visible = false;
  }
}

const _dropSpr = []; let _dropN = 0;
const _projSpr = []; let _projN = 0;
const _decSpr  = []; let _decN  = 0;
const _wallSpr = []; let _wallN = 0;

// ── ground decals: teleport pads, level gates, zone barriers ─────────────
// All three used to be drawn on the 2D HUD canvas, every frame, in world
// coordinates the overlay had to convert by hand. The portal swirl was the
// expensive one: a createRadialGradient allocation, two setLineDash arc
// strokes, a pulsing core ring and three orbiting sparks — measured at
// 0.205ms per pad per frame on desktop, and the hub shows up to four at once.
//
// Here the same picture is baked textures plus a transform. The swirl is a
// dashed-ring sprite ROTATING, which is a vertex transform the GPU does for
// nothing, instead of re-stroking a dashed circle on the CPU sixty times a
// second. Pads also moved from above the world to the ground layer, which is
// where a thing you walk onto belongs; their labels stay on the overlay, so
// they are still readable over whatever is standing on them.
//
// The caller decides what exists and whether it is locked (see _buildDecals
// in js/game.js) — this only knows how to draw the three shapes.
function pixiDecalsBegin() {
  if (!_pixiApp || _ctxLost) return;
  _ensureBaked();
  _decN = 0; _wallN = 0;
}
function _decSprite(tex, x, y, diam, tint, alpha, rot) {
  const sp = _takePooled(_decSpr, _decN++, _decalCt, tex, null);
  if (sp.texture !== tex) sp.texture = tex;
  sp.x = x; sp.y = y;
  sp.scale.set(diam / tex.orig.width);
  sp.rotation = rot || 0;
  sp.tint = tint; sp.alpha = alpha;
  return sp;
}
// The plain pulsing pad: a translucent disc with a ring breathing around it.
function pixiDecalRing(x, y, r, fillTint, fillA, edgeTint, pulse) {
  if (!_decalCt) return;
  _decSprite(_texDisc, x, y, r * 2, fillTint, fillA * 0.9, 0);
  _decSprite(_texRing, x, y, (r + pulse * 5) * 2 / 0.92, edgeTint, 0.55 + 0.25 * pulse, 0);
}
// The portal swirl: glow, disc, two counter-rotating dashed rings, a pulsing
// core ring, three orbiting sparks.
function pixiDecalSwirl(x, y, r, th, tsec, pulse) {
  if (!_decalCt) return;
  _decSprite(_texGlow, x, y, r * 3.6, th.glow, 0.32 + 0.1 * pulse, 0);
  _decSprite(_texDisc, x, y, r * 2, th.disc, 0.85, 0);
  _decSprite(_texRingDash, x, y, (r + 4) * 2 / 0.92, th.ring1, 0.85, tsec * 0.9);
  _decSprite(_texRingDash, x, y, (r - 7) * 2 / 0.92, th.ring2, 0.55, -tsec * 0.66);
  _decSprite(_texRingThin, x, y, (r - 1 + pulse * 2) * 2 / 0.92, 0xeaffff, 0.5 + 0.4 * pulse, 0);
  for (let i = 0; i < 3; i++) {
    const ang = tsec * 1.7 + i * (Math.PI * 2 / 3);
    _decSprite(_texDot, x + Math.cos(ang) * (r + 5), y + Math.sin(ang) * (r + 5), 4.2, 0xeaffff, 0.95, 0);
  }
}
// Портал (входы, телепорты, возвраты): каменный обод с рунами, внутри —
// тёмная глубина и две встречные воронки, яркая сердцевина и искры, что
// всплывают из воронки и гаснут. Запертый (locked) — воронка еле крутится,
// искр нет, свет приглушён. th — {glow, disc, ring1, ring2} (js/game.js).
const _PORTAL_MOTES = 7;
function pixiDecalPortal(x, y, r, th, tsec, pulse, locked) {
  if (!_decalCt) return;
  const sp = locked ? 0.2 : 1;
  _decSprite(_texGlow, x, y, r * 4, th.glow, (locked ? 0.2 : 0.42) + 0.12 * pulse, 0);
  _decSprite(_texRim, x, y, (r + 9) * 2, 0x9a928a, 1, 0);
  _decSprite(_texDisc, x, y, r * 1.62, th.disc, 0.95, 0);
  _decSprite(_texRingThin, x, y, r * 1.62 / 0.92, th.ring1, (locked ? 0.4 : 0.7) + 0.3 * pulse, 0);
  _decSprite(_texVortex, x, y, r * 1.7, th.ring1, locked ? 0.45 : 0.95, tsec * 1.5 * sp);
  _decSprite(_texVortex, x, y, r * 1.25, th.ring2, locked ? 0.25 : 0.55, -tsec * 0.9 * sp + 1);
  _decSprite(_texGlow, x, y, r * (0.9 + 0.2 * pulse), th.ring2, locked ? 0.25 : 0.55 + 0.3 * pulse, 0);
  _decSprite(_texRunes, x, y, (r + 9) * 2, th.ring2, (locked ? 0.35 : 0.55) + 0.35 * pulse, tsec * 0.18 * sp);
  if (locked) return;
  for (let i = 0; i < _PORTAL_MOTES; i++) {
    const ph = (tsec * 0.55 + i / _PORTAL_MOTES) % 1;
    const ang = i * 2.39996 + Math.floor(tsec * 0.55 + i / _PORTAL_MOTES) * 1.7;
    const d = r * (0.12 + 0.5 * ((i * 0.618) % 1));
    const mx = x + Math.cos(ang) * d, my = y + Math.sin(ang) * d * 0.6 - ph * r * 1.4;
    const a = Math.sin(Math.PI * ph);
    _decSprite(_texGlow, mx, my, 14, th.ring1, 0.35 * a, 0);
    _decSprite(_texDot, mx, my, 4.5, 0xffffff, 0.9 * a, 0);
  }
}
// A zone barrier: a translucent slab with a bright outline, on the layer
// ABOVE the entities — it is a wall, and it used to be drawn over everything
// on the overlay, so keeping it on top is what preserves the look.
function pixiDecalWall(x, y, hw, hh, fillTint, fillA, edgeTint, edgeA) {
  if (!_wallCt) return;
  const W_ = PIXI.Texture.WHITE;
  const put = (cx, cy, w, h, tint, a) => {
    const sp = _takePooled(_wallSpr, _wallN++, _wallCt, W_, null);
    if (sp.texture !== W_) sp.texture = W_;
    sp.x = cx; sp.y = cy;
    sp.scale.set(w / W_.orig.width, h / W_.orig.height);
    sp.rotation = 0;
    sp.tint = tint; sp.alpha = a;
  };
  put(x, y, hw * 2, hh * 2, fillTint, fillA);
  const t = 3;
  put(x, y - hh + t / 2, hw * 2, t, edgeTint, edgeA);
  put(x, y + hh - t / 2, hw * 2, t, edgeTint, edgeA);
  put(x - hw + t / 2, y, t, hh * 2, edgeTint, edgeA);
  put(x + hw - t / 2, y, t, hh * 2, edgeTint, edgeA);
}
function pixiDecalsEnd() {
  if (!_pixiApp || _ctxLost) return;
  _hideRest(_decSpr, _decN);
  _hideRest(_wallSpr, _wallN);
}

// Point a sprite at a texture and give it a display size, writing only what
// actually changed.
//
// PIXI's .width/.height setters are not property assignments — each one reads
// the texture's own dimensions, divides, and re-derives scale, then dirties
// the transform. Every animated entity here wrote both, every frame, forever,
// even though a sprite's display size only changes when its sheet does. The
// guard keys on the texture's SOURCE size rather than the texture itself, so
// stepping through the frames of one animation (all the same size) writes
// nothing, while actually swapping sheets still recomputes.
function _setTexSize(sp, tex, w, h) {
  if (sp.texture !== tex) sp.texture = tex;
  const ow = tex.orig.width || 1, oh = tex.orig.height || 1;
  if (sp._szW === w && sp._szH === h && sp._szOW === ow && sp._szOH === oh) return;
  sp._szW = w; sp._szH = h; sp._szOW = ow; sp._szOH = oh;
  sp.scale.set(w / ow, h / oh);
}

// CSS hex -> PIXI numeric tint, memoised. Particle and projectile colours are
// a handful of fixed strings that used to be .replace()'d and parseInt()'d
// once per item per frame — string allocation in the hottest loop there is.
const _tintCache = new Map();
function _tintOf(css, fallback) {
  if (!css) return fallback;
  let v = _tintCache.get(css);
  if (v === undefined) {
    v = parseInt(css.charCodeAt(0) === 35 ? css.slice(1) : css, 16);
    if (!Number.isFinite(v)) v = fallback;
    _tintCache.set(css, v);
  }
  return v;
}

let _lastBgColor = null; // dirty flag — bg color only changes on floor switch

// ── GPU frame counters ────────────────────────────────────────────────────
// Draw calls are the number that actually explains a mobile GPU's frame time.
// Every one is a pipeline state change plus a bus round trip, and PixiJS only
// merges consecutive objects that share a texture — so "batched" is a claim
// about scene-graph ORDER, not something the engine guarantees. Counting the
// real gl calls is what tells the two apart, and it is what the layer split
// (_enemySprCt / _enemyGfxCt / _enemyLblCt below) is measured against: entity
// count goes up, this number is supposed to stay flat.
//
// Installed once on the live context, read by _drawPerf (js/game.js). The
// wrapper costs one closure call per draw — at the ~40 draws/frame this now
// runs at, that is nothing, and having the number always correct is worth
// more than saving it.
let _gpuDraws = 0, _gpuDrawsSnap = 0;
// Indices, not distinct vertices: one quad is six. A pooled sprite is 6, a
// tessellated drawCircle about 94 — which is the whole point of counting it.
let _gpuVerts = 0, _gpuVertsSnap = 0;
function gpuStats() { return { draws: _gpuDrawsSnap, verts: _gpuVertsSnap }; }
// A frame that throws before reaching renderer.render() used to leave the
// PREVIOUS frame's numbers in place — and the previous frame, on a fresh
// launch, is the empty stage drawn during character select. So a world that
// was failing every single frame reported "draws 2" and looked like it was
// merely quiet. That reading cost real diagnostic time. Cleared at the TOP of
// the frame instead, so "nothing was drawn" reads as nothing.
function _gpuFrameStart() { _gpuDraws = 0; _gpuVerts = 0; _gpuDrawsSnap = 0; _gpuVertsSnap = 0; }
function _hookGpuCounters(gl) {
  if (!gl || gl.__libCounted) return;
  gl.__libCounted = true;
  const de = gl.drawElements.bind(gl);
  const da = gl.drawArrays.bind(gl);
  gl.drawElements = function (mode, count, type, offset) {
    _gpuDraws++; _gpuVerts += count;
    de(mode, count, type, offset);
  };
  gl.drawArrays = function (mode, first, count) {
    _gpuDraws++; _gpuVerts += count;
    da(mode, first, count);
  };
}

// ── init ──────────────────────────────────────────────────
// When the world last drew a frame, and whether there is a renderer at all.
// The watchdog in js/game.js reads both: a blank world with a working HUD is
// exactly what these two tell apart from a working one.
let _pixiLastRender = 0;
let _ctxLost = false;
let _ctxLostN = 0, _ctxRestoredN = 0;
// Сколько ждать webglcontextrestored, прежде чем восстанавливать мир самим —
// см. обработчик webglcontextlost. Меньше секунды означало бы перестраивать
// контекст, который браузер и так собирался вернуть; больше двух — держать
// игрока перед чёрным экраном дольше, чем нужно.
const CTX_RESTORE_WAIT_MS = 1500;
let _ctxRestoreWait = null;
function pixiCtxCounts() { return { lost: _ctxLostN, restored: _ctxRestoredN }; }
function pixiAlive() { return !!_pixiApp && !_ctxLost; }
function pixiLastRenderTs() { return _pixiLastRender; }

// Everything holding a GPU object. After a lost context or a failed renderer
// these all point at resources that no longer exist, and calling destroy() on
// them throws — the old context is gone, there is nothing left to free. So
// they are DROPPED, not destroyed, and rebuilt on demand like they were on a
// cold start.
function _dropGpuState() {
  _enemyPool.clear();
  _otherPool.clear();
  _npcPool.clear();
  _petPool.clear();
  _chunkSprCache.clear();
  // Baked textures and every sprite pooled against them live on the context
  // that just went away — drop the handles, _ensureBaked() rebuilds on demand.
  _texGlow = null; _texDot = null;
  _texDisc = null; _texRing = null; _texRingThin = null; _texRingDash = null;
  _texVortex = null; _texRunes = null; _texRim = null;
  _texGemFill = null; _texGemEdge = null;
  _dropSpr.length = 0; _dropN = 0;
  _projSpr.length = 0; _projN = 0;
  _lightSpr.length = 0; _lightN = 0;
  _partSpr.length = 0; _partN = 0;
  if (typeof locFxDrop === 'function') locFxDrop();
  _fxTex = null; if (_darkSpr) { try { _darkSpr.parent && _darkSpr.parent.removeChild(_darkSpr); } catch (e) { /* stage gone */ } } _darkSpr = null; _fxPools.ground.length = 0; _fxPools.top.length = 0; _fxPools.smoke.length = 0;
  _decSpr.length = 0; _decN = 0;
  _wallSpr.length = 0; _wallN = 0;
  _dmgBmp.length = 0; _dmgTxt.length = 0; _dmgIco.length = 0; _dmgIcoTex.clear();
  // The glyph atlas was uploaded to the context that just died. Uninstall so
  // the name is free and _ensureDmgFont() bakes a fresh one on demand.
  try { if (_dmgFontChars) PIXI.BitmapFont.uninstall(_DMG_FONT); } catch (e) { /* never installed */ }
  _dmgFontChars = null;
  for (const cache of [_pTex, _eTex, _npcTex, _petTex]) {
    Object.keys(cache).forEach(k => delete cache[k]);
  }
  _npcNames.length = 0;
  _plSpr = null; _plGfx = null; _plAura = null; _plSfx = null; _plSfxState = {}; _plWl = null;
  _petLoadedFor = null;
  _lastBgColor = null;
}

// Build a renderer again on the same canvas element. Returns true if there is
// a working world afterwards.
//
// Why this exists: WebGL context creation fails for reasons that have nothing
// to do with this code and everything to do with the device — the browser caps
// how many live contexts a page may hold, the GPU process restarts under
// memory pressure, and a WebView that has been backgrounded can come back with
// its context gone. Each of those is TRANSIENT, and each of them used to leave
// the game permanently blank behind a perfectly working HUD, because pixiInit
// threw once at startup, was logged to a console nobody reads, and was never
// tried again.
// Whether this device can do WebGL at all, asked on a THROWAWAY canvas so the
// answer is about the device rather than about one element's state. An iPhone
// with WebGL disabled answers no here and will answer no in five seconds too:
// retrying is pointless, and five retries with a stack trace each is five
// alerts about a phone that is never going to work.
function pixiWebglSupported() {
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl')
      || probe.getContext('experimental-webgl');
    _releaseProbe(gl);
    return !!gl;
  } catch (e) {
    return false;
  }
}

// ── пробный контекст отдаём сразу ───────────────────────────────────────────
// Браузер держит ограниченное число живых WebGL-контекстов на страницу, и когда
// их становится больше, он отбирает САМЫЙ СТАРЫЙ — то есть контекст игры.
// Пробы выше и в pixiWebglDiagnosis создавались на каждой попытке и жили до
// сборки мусора: каждая проверка «есть ли WebGL» сама подталкивала игру к
// потере контекста, ради которой проверка и делалась. PixiJS в своей пробе
// делает ровно это же.
function _releaseProbe(gl) {
  try {
    const ext = gl && gl.getExtension('WEBGL_lose_context');
    if (ext) ext.loseContext();
  } catch (e) { /* нечего отдавать */ }
}

// ── PixiJS запоминает «WebGL нет» навсегда ──────────────────────────────────
// Renderer.test() — это isWebGLSupported(), а та кэширует ответ в замыкании на
// всё время жизни страницы, И ОТРИЦАТЕЛЬНЫЙ ТОЖЕ. Если в момент самого первого
// pixiInit GPU на мгновение не выдал контекст (Telegram открыл Mini App, пока
// GPU-процесс перезапускался; приложение стартовало в фоне), кэш становится
// false — и каждое следующее new PIXI.Application бросает «Unable to
// auto-detect a suitable renderer», хотя WebGL давно вернулся. Все пять
// попыток восстановления сгорали на закэшированном «нет», и в алерты уходило
// «сдались после 5 попыток — webgl2 ok · webgl1 ok» — сотни раз в сутки.
// Воспроизведено на настоящем клиенте: два отказа getContext при старте — и
// мир не поднимается уже никогда.
//
// Поэтому спрашиваем каждый раз заново, своей пробой (она отдаёт контекст
// сразу). Если WebGL действительно нет, конструктор рендерера упадёт сам, и
// это обычная неудачная попытка — её подберёт _pixiRetry.
if (typeof PIXI !== 'undefined' && PIXI.Renderer && typeof PIXI.Renderer.test === 'function') {
  PIXI.Renderer.test = (opts) => !(opts && opts.forceCanvas) && pixiWebglSupported();
}

// Rebuild the world renderer. Returns the canvas element it is now drawing on,
// or null if it could not.
//
// ON A FRESH ELEMENT, ALWAYS. This is the part that took two attempts to get
// right, and the reason is in PixiJS: ContextSystem.destroy() ends with
//
//   gl.getExtension('WEBGL_lose_context')?.loseContext()
//
// So destroying the old renderer TAKES THE CONTEXT AWAY — which, when you are
// destroying it because the context was just restored, means you have thrown
// away the thing you were recovering. Nothing asks the browser for it a second
// time, so every retry after that found it lost and the world stayed blank
// through all five of them. That is what the live test showed: `isContextLost()`
// still true long after `restoreContext()` had been called and had worked.
//
// Not destroying is not an option either: the old renderer keeps its own
// webglcontextlost/restored listeners on the element and would re-initialise
// itself on top of the new one.
//
// A canvas element gets exactly one context in its lifetime and can never be
// handed a different one. So the element is replaced. cloneNode(false) carries
// the id, class and styling across and brings none of the listeners, none of
// the history, and no context at all — which is precisely what is wanted.
const _recoverReported = new Set();
function pixiRecover(oldCanvas) {
  const alive = _pixiApp && !_ctxLost;
  const app = _pixiApp;
  _pixiApp = null;
  // Only worth destroying while the context still works — that is the case
  // where it frees something. After a loss there is nothing left to free.
  if (app && alive) {
    try { app.destroy(false, { children: false }); } catch (e) { /* already gone */ }
  }
  _dropGpuState();

  if (!oldCanvas || !oldCanvas.parentNode) return null;
  if (!pixiWebglSupported()) return null;

  const fresh = oldCanvas.cloneNode(false);
  oldCanvas.parentNode.replaceChild(fresh, oldCanvas);

  _ctxLost = false;
  try {
    pixiInit(fresh);
    return fresh;
  } catch (err) {
    _pixiApp = null;
    _ctxLost = true;
    // Старый элемент — обратно на место. Иначе в DOM стоит новый, а глобальный
    // `canvas` (js/game.js меняет его только при успехе) указывает на
    // отцепленный старый: следующая попытка видит у него parentNode === null и
    // возвращает null, ничего не пробуя, — и так все оставшиеся. Одна неудача
    // превращалась в пять, и отчёт приходил с «canvas 0x0».
    try { if (fresh.parentNode) fresh.parentNode.replaceChild(oldCanvas, fresh); } catch (e) { /* DOM ушёл */ }
    // Один раз на каждый текст ошибки за страницу: теперь каждая попытка
    // действительно пробует, и упрямо больное устройство иначе присылало бы
    // одно и то же на каждой из них.
    const msg = String((err && err.message) || err);
    if (!_recoverReported.has(msg) && typeof window.__reportClientError === 'function') {
      _recoverReported.add(msg);
      window.__reportClientError('pixi-recover', msg, err && err.stack);
    }
    return null;
  }
}

// Why WebGL refused, in words that identify the device rather than the line of
// code. "Cannot read properties of null" says nothing; "no webgl2, no webgl,
// Adreno 610" says which phones are affected.
function pixiWebglDiagnosis(canvasEl) {
  const out = [];
  try {
    const probe = document.createElement('canvas');
    const gl2 = probe.getContext('webgl2');
    const gl1 = gl2 || probe.getContext('webgl') || probe.getContext('experimental-webgl');
    out.push(gl2 ? 'webgl2 ok' : 'no webgl2');
    out.push(gl1 ? 'webgl1 ok' : 'no webgl1');
    if (gl1) {
      const info = gl1.getExtension('WEBGL_debug_renderer_info');
      if (info) out.push(String(gl1.getParameter(info.UNMASKED_RENDERER_WEBGL)).slice(0, 80));
      if (gl1.isContextLost && gl1.isContextLost()) out.push('probe context already lost');
    }
    _releaseProbe(gl1);
    if (canvasEl) out.push(`canvas ${canvasEl.clientWidth}x${canvasEl.clientHeight}`);
  } catch (err) {
    out.push('probe threw: ' + (err && err.message));
  }
  return out.join(' · ');
}

function pixiInit(canvasEl) {
  _pixiApp = new PIXI.Application({
    view: canvasEl,
    width:  canvasEl.clientWidth  || 375,
    height: canvasEl.clientHeight || 667,
    resolution: typeof gfxWorldRes === 'function' ? gfxWorldRes(_isMobile) : Math.min(window.devicePixelRatio || 1, _isMobile ? 1.0 : 1.5),
    autoDensity: true,
    backgroundAlpha: 1,
    antialias: false,
    powerPreference: _isMobile ? 'default' : 'high-performance',
  });
  _pixiApp.stop(); // manual render call
  try { _hookGpuCounters(_pixiApp.renderer.gl); } catch (e) { /* headless / no gl */ }

  _worldCt  = new PIXI.Container();
  _voidSpr  = _makeVoidSprite();
  _tileCt   = new PIXI.Container();
  _lightsCt = new PIXI.Container();
  _aoeGfx   = new PIXI.Graphics();
  _npcCt    = new PIXI.Container();
  _dropCt   = new PIXI.Container();
  _partCt   = new PIXI.Container();
  _fxGroundCt = new PIXI.Container();
  _fxTopCt    = new PIXI.Container();
  _fxSmokeCt  = new PIXI.Container();
  _enemyCt  = new PIXI.Container();
  _otherPCt = new PIXI.Container();
  _projGfx  = new PIXI.Graphics();
  _projCt   = new PIXI.Container();
  _playerCt = new PIXI.Container();
  _petCt    = new PIXI.Container();
  _helperGroundCt = new PIXI.Container();
  _helperCt = new PIXI.Container();
  _decalCt  = new PIXI.Container();
  _wallCt   = new PIXI.Container();
  _dmgNumCt = new PIXI.Container();
  // Нарисованные локации (js/loc-fx.js): блики воды — над землёй, кроны и
  // частицы погоды — над героями.
  _locWaterCt  = new PIXI.Container();
  _locOverWrap = new PIXI.Container();
  _locAmbCt    = new PIXI.Container();

  // _voidSpr идёт ПЕРВЫМ ребёнком — под всеми тайлами. Он не часть мира и
  // не двигается вместе с ним: это фон за краем карты (см. _makeVoidSprite).
  _worldCt.addChild(
    _voidSpr, _tileCt, _decalCt, _locWaterCt, _lightsCt, _aoeGfx, _fxGroundCt,
    _npcCt, _dropCt, _partCt,
    _enemyCt, _otherPCt, _projGfx, _projCt,
    _helperGroundCt, _petCt, _playerCt, _helperCt, _fxSmokeCt, _fxTopCt, _wallCt,
    _locOverWrap, _locAmbCt, _dmgNumCt
  );
  _worldCt.scale.set(ZOOM); // constant — set once, never changed in the render loop
  _pixiApp.stage.addChild(_worldCt);

  // ── losing the context, and getting it back ──────────────────────────────
  // A WebView takes the GPU context away when it is backgrounded, when memory
  // is short, or when the GPU process restarts. Without a listener the page
  // just stops drawing: the HUD is a separate 2D canvas and keeps working, so
  // what a player sees is a grey rectangle with a perfectly normal interface
  // on top of it — "просто сірий екран замість візуалу гри".
  //
  // preventDefault() on the lost event is not optional. It is what tells the
  // browser this page intends to recover; without it `webglcontextrestored`
  // is NEVER fired, and the grey screen is permanent by specification.
  if (!canvasEl.__pixiCtxHooked) {
    canvasEl.__pixiCtxHooked = true;
    canvasEl.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      _ctxLost = true;
      _ctxLostN++;
      // Not reported. Losing the context is ROUTINE — a WebView hands it back
      // to the system every time the player switches apps — and it is
      // self-healing, so an alert for each one is a stream of messages about
      // something that fixed itself. What is worth waking someone for is a
      // loss that does NOT come back, and that is what the retry path and
      // 'pixi-dead' report.
      console.warn('[pixi] контекст WebGL потерян — восстанавливаем');
      // ── а если он не вернётся сам ─────────────────────────────────────────
      // webglcontextrestored ниже было единственным, что возвращало мир, и в
      // Telegram WebView на Android оно приходит не всегда. Тогда мир оставался
      // чёрным, пока его не подберёт сторож (_worldWatchdog, js/game.js), — а
      // он ждёт свои четыре секунды на появление причины и ещё четыре на её
      // подтверждение. Отсюда «чёрный экран при входе» и отчёты «пустой мир:
      // no-renderer» с устройства, на котором webgl исправен: контекст к тому
      // моменту действительно мёртв, но восстановить его можно было восемью
      // секундами раньше.
      //
      // Через _pixiRetry, а не прямым _pixiRebuild: там уже есть и защита от
      // одновременных попыток, и выдержка между ними, и предел, после которого
      // игроку говорят словами. null вторым аргументом — чтобы не слать отчёт:
      // сам по себе потерянный контекст не новость.
      clearTimeout(_ctxRestoreWait);
      _ctxRestoreWait = setTimeout(() => {
        _ctxRestoreWait = null;
        // Вернулся сам, пока ждали, — или страница ушла в фон, и тогда новый
        // контекст всё равно не дадут: этот случай подбирает visibilitychange
        // (js/game.js), когда игрок вернётся.
        if (!_ctxLost || document.hidden) return;
        if (typeof _pixiRetry === 'function') _pixiRetry(canvas, null);
      }, CTX_RESTORE_WAIT_MS);
    });
    canvasEl.addEventListener('webglcontextrestored', () => {
      clearTimeout(_ctxRestoreWait);
      _ctxRestoreWait = null;
      // Rebuilt from scratch rather than resumed: every texture and buffer
      // uploaded to the old context is gone, and the pools still hold handles
      // to them.
      //
      // Through the one entry point in game.js, which owns what has to happen
      // AROUND the renderer: the `canvas` global points at the old element,
      // the input listeners are attached to it, and the tile cache belongs to
      // the renderer that just died. Rebuilding the renderer alone would give
      // back a world nobody could move around in.
      _ctxRestoredN++;
      if (typeof _pixiRebuild === 'function') _pixiRebuild();
    });
  }
}

function pixiClearEntityPools() {
  _enemyPool.forEach(obj => obj.ct.destroy({ children: true }));
  _enemyPool.clear();
  _otherPool.forEach(obj => obj.ct.destroy({ children: true }));
  _otherPool.clear();
  _petPool.forEach(obj => obj.ct.destroy({ children: true }));
  _petPool.clear();
  Object.keys(_petTex).forEach(k => delete _petTex[k]);
  // Invalidate player texture cache so new char type picks up fresh textures
  Object.keys(_pTex).forEach(k => delete _pTex[k]);
  // NPCs used to never change at runtime (one permanent floor), so this pool
  // was never cleared — harmless then, but now that each location is its own
  // floor with its own NPC set (see initNpcs, js/game.js) an arm floor has
  // NONE, and _updateNpcs' own trim loop only runs while npcs.length > 0
  // (pixi-world.js), so it can never clean up the hub's stale sprites/name
  // labels on its own. Clear both here, the one choke point every floor
  // change already runs through (buildTileCanvas -> pixiInvalidateChunks).
  _npcPool.forEach(obj => obj.ct.destroy({ children: true }));
  _npcPool.clear();
  Object.keys(_npcTex).forEach(k => delete _npcTex[k]);
  _npcNames.forEach(t => { _worldCt.removeChild(t); t.destroy(); });
  _npcNames.length = 0;
}

// Enemies/other-players are only bulk-freed on floor/raid change (above). Within
// a single floor visit, mobs die and respawn with new ids and other players
// enter/leave your AOI continuously — without this, their pooled Container is
// never destroyed, so _enemyPool/_otherPool grow for as long as the floor visit
// lasts and the per-frame visibility sweep (_updateEnemies/_updateOtherPlayers)
// keeps iterating that ever-growing history instead of just what's on screen.
// The growth tracks play time and exploration, so it reads as "gets janky the
// longer/more I move around" rather than a fixed cost.
function pixiRemoveEnemy(id) {
  const obj = _enemyPool.get(id);
  if (!obj) return;
  obj.ct.destroy({ children: true });
  _enemyPool.delete(id);
}
function pixiRemoveOtherPlayer(sid) {
  const obj = _otherPool.get(sid);
  if (!obj) return;
  obj.ct.destroy({ children: true });
  _otherPool.delete(sid);
  pixiRemovePet(sid);
}

// ── что лежит за краем карты ───────────────────────────────────────────────
// «карту переробити щоб кінець карти не була темнота».
//
// За последним тайлом этажа не было ничего: renderer.background.color, то есть
// ровная заливка цветом темы. На краю коридора мир просто обрывался в плоскую
// темноту, и глазу не за что было зацепиться — не «бездна», а невыкрашенный
// холст.
//
// Теперь там текстура: тёмный камень с трещинами и крошкой, замощённый
// TilingSprite'ом. Три причины делать её КОДОМ, а не файлом:
//
//   она подкрашивается под тему (tint) — у костяного склепа, грибных пещер и
//     крепости големов «пустота» разного цвета, и один файл на всех выглядел
//     бы наклейкой;
//   256 × 256 в атласе — это ещё один запрос и ещё сотня килобайт трафика
//     ради фона, который читается расфокусированным зрением;
//   рисуется она один раз за сессию, не за кадр.
//
// Один draw call: TilingSprite повторяет одну текстуру аппаратно.
const _VOID_TEX_PX = 512;
let _voidTexture = null;
function _voidTexture2D() {
  if (_voidTexture) return _voidTexture;
  const N = _VOID_TEX_PX;
  const cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const g = cv.getContext('2d');

  // Основа СВЕТЛАЯ, хотя на экране порода тёмная. Цвет ей задаёт тинт, а
  // тинт УМНОЖАЕТ: тёмная текстура, помноженная на тёмный цвет темы, даёт
  // почти чистый чёрный — первый заход так и вышел, средняя яркость 5 из
  // 255, то есть ровно та темнота, ради ухода от которой всё и делалось.
  // Светлая основа отдаёт тинту полный диапазон, и результат — цвет темы,
  // а не его квадрат.
  g.fillStyle = '#b0a89c';
  g.fillRect(0, 0, N, N);

  // Детерминированный шум. Math.random() дал бы разный фон на разных
  // устройствах — и, что важнее, разный на каждой перезагрузке у одного
  // игрока, а фон, меняющийся сам по себе, читается как баг.
  let seed = 0x9e3779b9;
  const rnd = () => {
    seed ^= seed << 13; seed >>>= 0;
    seed ^= seed >> 17;
    seed ^= seed << 5;  seed >>>= 0;
    return seed / 4294967296;
  };

  // ── шов ──────────────────────────────────────────────────────────────
  // Плитка повторяется на экране примерно раз в 512 px, то есть чаще, чем
  // раз на ширину телефона. Первый заход рисовал каждое пятно и каждую
  // трещину по одному разу: у краёв они обрезались, и на экране была видна
  // прямоугольная сетка швов — фон читался как обои, а не как порода.
  //
  // wrap рисует одну и ту же фигуру девять раз, со сдвигом на ±N по обеим
  // осям. Всё, что вылезло за край, тем самым въезжает с противоположной
  // стороны, и стык становится неотличим от середины.
  const wrap = (draw) => {
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        g.save(); g.translate(ox * N, oy * N); draw(); g.restore();
      }
    }
  };

  // Пятна породы — крупные, мягкие и МАЛОКОНТРАСТНЫЕ. Контраст здесь
  // работает против: он делает узор узнаваемым, а узнаваемый узор на
  // повторяющейся плитке сразу выдаёт повтор.
  for (let i = 0; i < 220; i++) {
    const x = rnd() * N, y = rnd() * N;
    const r = 20 + rnd() * 90;
    const up = rnd() < 0.5;
    const lum = 0.05 + rnd() * 0.10;
    const col = up ? '255,248,236' : '46,39,32';
    wrap(() => {
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, `rgba(${col},${lum.toFixed(3)})`);
      grad.addColorStop(1, `rgba(${col},0)`);
      g.fillStyle = grad;
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    });
  }

  // Трещины — короткие, тонкие и ломаные. Длинная трещина через полплитки
  // становится приметой, по которой глаз и находит повтор.
  g.lineCap = 'round';
  for (let i = 0; i < 70; i++) {
    const x0 = rnd() * N, y0 = rnd() * N;
    const a = rnd() * Math.PI * 2;
    const w = 0.5 + rnd() * 0.9;
    const alpha = 0.10 + rnd() * 0.16;
    const segs = 2 + Math.floor(rnd() * 3);
    const jag = [];
    let ang = a;
    for (let k = 0; k < segs; k++) {
      ang += (rnd() - 0.5) * 1.1;
      jag.push([Math.cos(ang) * (9 + rnd() * 16), Math.sin(ang) * (9 + rnd() * 16)]);
    }
    wrap(() => {
      g.strokeStyle = `rgba(28,23,19,${alpha.toFixed(3)})`;
      g.lineWidth = w;
      g.beginPath(); g.moveTo(x0, y0);
      let x = x0, y = y0;
      for (const [dx, dy] of jag) { x += dx; y += dy; g.lineTo(x, y); }
      g.stroke();
    });
  }

  // Крошка — мелкая, частая и еле заметная: она даёт поверхности зерно, по
  // которому глаз читает камень, и при этом не образует различимых фигур.
  for (let i = 0; i < 3000; i++) {
    const x = rnd() * N, y = rnd() * N;
    const dark = rnd() < 0.5;
    g.fillStyle = dark
      ? `rgba(40,34,28,${(0.05 + rnd() * 0.10).toFixed(3)})`
      : `rgba(255,250,240,${(0.05 + rnd() * 0.10).toFixed(3)})`;
    g.fillRect(x, y, 1, 1);
  }

  _voidTexture = PIXI.Texture.from(cv);
  return _voidTexture;
}


function _makeVoidSprite() {
  const spr = new PIXI.TilingSprite(_voidTexture2D(), 64, 64);
  // Мир и так рисуется в масштабе ZOOM (родитель _worldCt), а текстура фона
  // не должна вместе с ним расти: она мельче тайла, и на увеличении крошка
  // превратилась бы в пятна.
  spr.tileScale.set(1 / ZOOM);
  return spr;
}

// Растянуть на весь экран и сдвинуть под камеру. Спрайт живёт ВНУТРИ
// _worldCt, который смещён камерой, поэтому позиция компенсирует этот сдвиг —
// иначе фон уезжал бы за экран вместе с миром и оставлял голый цвет очистки.
//
// tilePosition сдвигается на ДОЛЮ смещения камеры (_VOID_PARALLAX), а не на
// всё: фон «за краем» глубже пола, и двигаться он должен медленнее. На 1.0 он
// читался бы вторым полом, на 0 — приклеенной к экрану картинкой.
const _VOID_PARALLAX = 0.35;
function _updateVoid(camX, camY) {
  if (!_voidSpr) return;
  const w = _pixiApp.renderer.width / _pixiApp.renderer.resolution;
  const h = _pixiApp.renderer.height / _pixiApp.renderer.resolution;
  // Из экранных координат в координаты _worldCt: он сдвинут на -cam*ZOOM и
  // масштабирован на ZOOM, поэтому делим.
  _voidSpr.x = camX;
  _voidSpr.y = camY - HEADER_H / ZOOM;
  _voidSpr.width = w / ZOOM;
  _voidSpr.height = h / ZOOM;
  _voidSpr.tilePosition.x = -camX * _VOID_PARALLAX / ZOOM;
  _voidSpr.tilePosition.y = -camY * _VOID_PARALLAX / ZOOM;
}

function pixiResize(w, h, dpr) {
  if (!_pixiApp) return;
  _pixiApp.renderer.resolution = dpr;
  _pixiApp.renderer.resize(w, h);
}

// Цвет темы, поднятый до уровня, на котором порода ВИДНА, но заметно темнее
// пола. Порода лежит ГЛУБЖЕ пола, и если она с ним вровень по яркости —
// читается вторым полом, а край карты снова перестаёт быть краем.
//
// Числа подобраны по замеру на живом кадре, а не на глаз: тинт умножает
// светлую основу текстуры (0xb0 ≈ 0.69), и при ×3 + 0x30 порода выходила
// ярче пола. Здесь она садится примерно на две трети его яркости.
//   0x1c — пол яркости: у самых тёмных тем (#0a0c10) собственного цвета
//          почти нет, и без него порода ушла бы обратно в черноту;
//   ×2   — сохраняет ОТТЕНОК темы: у грибных пещер он фиолетовый, у крепости
//          големов рыжий, и это должно остаться заметно.
function _voidTint(cssHex) {
  const n = parseInt(String(cssHex).replace('#', ''), 16);
  if (!Number.isFinite(n)) return 0x342e28;
  const up = c => Math.min(255, Math.round(c * 2) + 0x1c);
  return (up((n >> 16) & 255) << 16) | (up((n >> 8) & 255) << 8) | up(n & 255);
}

function pixiSetBg(cssHex) {
  if (!_pixiApp) return;
  _pixiApp.renderer.background.color = parseInt(cssHex.replace('#', ''), 16);
}

function pixiClearWorld() {
  if (_worldCt) _worldCt.visible = false;
  if (_pixiApp) _pixiApp.renderer.render(_pixiApp.stage);
}

// Called from buildTileCanvas() on floor change
// Один чанк — его спрайт с текстурой; следующий кадр построит его заново
// (js/loc-bake.js: догрузился кусок картинки).
function pixiInvalidateChunk(key) {
  const spr = _chunkSprCache.get(key);
  if (!spr) return;
  _tileCt.removeChild(spr);
  spr.destroy({ texture: true, baseTexture: true });
  _chunkSprCache.delete(key);
}

function pixiInvalidateChunks() {
  _chunkSprCache.forEach(spr => {
    _tileCt.removeChild(spr);
    spr.destroy({ texture: true, baseTexture: true });
  });
  _chunkSprCache.clear();
  pixiClearEntityPools();
}

// ── texture helpers ───────────────────────────────────────

// Выпад на замахе: ближний бой подаётся к цели на 8 px и возвращается,
// дальний — отдача на 3 px назад. Только вид — позиция не меняется.
const _lungeOut = { x: 0, y: 0 };
function _lungeOffset(p) {
  _lungeOut.x = 0; _lungeOut.y = 0;
  const t = p.atkAnimTimer || 0, d = p.castDuration || 0;
  if (t <= 0 || d <= 0 || !p.type) return _lungeOut;
  const cd = CHAR_DEF[p.type];
  const amp = cd && cd.atkType === 'melee' ? 8 : -3;
  const idx = Math.max(0, FACING8_DIRS.indexOf(p.facing || 'front'));
  const a = idx * Math.PI / 4;
  // пик на середине каста — там же, где срабатывает удар (8-й кадр из 15)
  const k = Math.sin(Math.PI * Math.min(1, (1 - t / d) * 1.1)) * amp;
  _lungeOut.x = Math.cos(a) * k; _lungeOut.y = Math.sin(a) * k;
  return _lungeOut;
}

function _playerTextures(charType, animKey) {
  const k = charType + '|' + animKey;
  if (_pTex[k]) return _pTex[k];
  const def   = SPRITE_DEF[charType];
  const cache = spriteCache[charType];
  if (!def || !cache) return null;
  const img = cache[animKey];
  if (!img || img.naturalWidth !== undefined) return null; // not yet rasterized
  const ad = def.anims[animKey];
  const fw = img.frameW, fh = img.frameH;
  const bt = PIXI.BaseTexture.from(img);
  bt.scaleMode = PIXI.SCALE_MODES.LINEAR;
  const arr = [];
  for (let i = 0; i < ad.n; i++) {
    const col = i % ad.cols, row = Math.floor(i / ad.cols);
    arr.push(new PIXI.Texture(bt, new PIXI.Rectangle(col * fw, row * fh, fw, fh)));
  }
  return (_pTex[k] = arr);
}

// ── выгрузка того, что давно не показывалось ─────────────────────────────
// Ленивая загрузка (ниже) решает, что грузить; это решает, что отпускать.
// Без него память только росла: каждый класс, питомец и монстр, хоть раз
// попавший в кадр за сессию, оставался навсегда — холстом в памяти и
// текстурой на GPU. Прошёлся по хабу, сходил в данж, вернулся — и держишь всё
// сразу. Лист, который не рисовали _SHEET_IDLE_MS, освобождается целиком
// (текстура + холст); понадобится снова — подгрузится из кэша браузера, а
// пока грузится, _fallbackTextures покажет стойку.
//
// Свой класс и своего питомца не трогаем никогда: их рисует ещё и 2D-интерфейс
// (портрет в инвентаре, js/ui.js), который про эту выгрузку не знает.
const _SHEET_IDLE_MS  = 60000;
const _SHEET_SWEEP_MS = 5000;
const _sheetSeen = new Map();   // 'p|type|key' · 'pet|id|key' · 'e|eid' -> ts последнего кадра
let _sheetNow = 0, _sheetSweepAt = 0;
function _seen(tag) { _sheetSeen.set(tag, _sheetNow); }

function _freeTexSet(set) {
  if (!set) return;
  const list = Array.isArray(set) ? set : Object.values(set).flat();
  const bt = list[0] && list[0].baseTexture;
  // The frames share one BaseTexture; destroying it drops the GL texture and
  // its entry in PIXI's BaseTexture cache, which is what held the canvas.
  // Frames themselves are left to GC: a hidden pooled sprite may still point
  // at one, and it gets a fresh texture before it is shown again.
  try { if (bt && !bt.destroyed) bt.destroy(); } catch (e) { /* context already gone */ }
}

function _sweepSheets(now) {
  if (now < _sheetSweepAt) return;
  _sheetSweepAt = now + _SHEET_SWEEP_MS;
  if (typeof state !== 'undefined' && state !== 'playing' && state !== 'dead') return;
  if (typeof forgetSheet !== 'function') return;
  const ownType = player && player.type;
  // Свой надетый скин — тоже свой: без этого его листы выгружались через
  // минуту без показа (сторона, в которую давно не смотрел, атака), а свой
  // персонаж их обратно не заказывал — и рисовался кружком.
  const ownSkin = player && typeof spriteKeyOf === 'function' ? spriteKeyOf(player) : null;
  // Слой оружия своего скина — тоже свой, по той же причине.
  const ownWl = ownSkin && typeof weaponLayerKeyOf === 'function' ? weaponLayerKeyOf(player, ownSkin) : null;
  const ownPet  = player && player.equipment && player.equipment.pet && player.equipment.pet.id;
  // Adopt whatever is resident but was never drawn — a fallback idle that the
  // real sheet overtook, a char-select preview, a full set some other path
  // loaded — so it expires like everything else instead of staying forever.
  const pinned = (id, key) => typeof isPinnedSheet === 'function' && isPinnedSheet(id, key);
  const adopt = (kind, root, own) => Object.keys(root).forEach(id => {
    if (id === own || (kind === 'p' && (id === ownSkin || id === ownWl)) || !root[id]) return;
    if (kind === 'e') { if (!_sheetSeen.has('e|' + id)) _sheetSeen.set('e|' + id, now); return; }
    Object.keys(root[id]).forEach(key => {
      if (pinned(id, key)) return;
      const tag = kind + '|' + id + '|' + key;
      if (!_sheetSeen.has(tag) && _sheetReady(root[id][key])) _sheetSeen.set(tag, now);
    });
  });
  adopt('p', spriteCache, ownType);
  adopt('pet', petSpriteCache, ownPet);
  adopt('e', enemySpriteCache, null);
  _sheetSeen.forEach((t, tag) => {
    if (now - t < _SHEET_IDLE_MS) return;
    const [kind, id, key] = tag.split('|');
    // Стойки, загруженные при входе (preloadAllSprites), держатся всегда.
    if (kind !== 'e' && pinned(id, key)) { _sheetSeen.delete(tag); return; }
    if (kind === 'p') {
      if (id === ownType || id === ownSkin || id === ownWl) { _sheetSeen.delete(tag); return; }
      _freeTexSet(_pTex[id + '|' + key]); delete _pTex[id + '|' + key];
    } else if (kind === 'pet') {
      if (id === ownPet) { _sheetSeen.delete(tag); return; }
      _freeTexSet(_petTex[id + '|' + key]); delete _petTex[id + '|' + key];
    } else if (kind === 'e') {
      Object.keys(_eTex).forEach(k => {
        if (k.startsWith(id + '|')) { _freeTexSet(_eTex[k]); delete _eTex[k]; }
      });
    } else { _sheetSeen.delete(tag); return; }
    forgetSheet(kind, id, key);
    _sheetSeen.delete(tag);
  });
}

// Other players' sheets load one at a time, when first drawn (loadSpriteSheet,
// js/sprites.js). Until the wanted one is in, show the same direction's idle,
// then the front idle — a player who starts running for the first time keeps
// their body instead of blinking to a coloured circle for a frame or two.
// Returns { tex, key } — key is the animation actually used, for its frame
// count and cell size.
function _fallbackTextures(getTex, load, id, key) {
  const dir = key.split('-')[0];
  const tries = [key, dir + '-idle', 'front-idle'];
  for (let i = 0; i < tries.length; i++) {
    const k = tries[i];
    if (i > 0 && k === tries[i - 1]) continue;
    const tex = getTex(id, k);
    if (tex) return { tex, key: k };
    if (typeof load === 'function') load(id, k);
  }
  return null;
}

function _petTextures(petId, animKey) {
  const k = petId + '|' + animKey;
  if (_petTex[k]) return _petTex[k];
  const def   = PET_SPRITE_DEF[petId];
  const cache = petSpriteCache[petId];
  if (!def || !cache) return null;
  const img = cache[animKey];
  if (!img || img.naturalWidth !== undefined) return null; // not yet rasterized
  const ad = def.anims[animKey];
  const fw = img.frameW, fh = img.frameH;
  const bt = PIXI.BaseTexture.from(img);
  bt.scaleMode = PIXI.SCALE_MODES.LINEAR;
  const arr = [];
  for (let i = 0; i < ad.n; i++) {
    const col = i % ad.cols, row = Math.floor(i / ad.cols);
    arr.push(new PIXI.Texture(bt, new PIXI.Rectangle(col * fw, row * fh, fw, fh)));
  }
  return (_petTex[k] = arr);
}

// img is only ever a raw <img> while its network load/decode is still in
// flight (enemySpriteCache[eid][sheetKey] flips to a rasterized <canvas>
// once ready, see loadEnemySprites/js/sprites.js) — naturalWidth is
// undefined on a canvas but a number on an <img>, same check _playerTextures
// uses. Building a texture straight off the raw Image (as this used to)
// skipped that rasterize step entirely, so PIXI.BaseTexture.from() paid a
// real GPU upload (~5ms avg, spiking 30-40ms — see profiling notes) off a
// full-size sheet the very first time a new species/animation was seen.
function _enemyTextures(eid, sheetKey) {
  const k = eid + '|' + sheetKey;
  if (_eTex[k]) return _eTex[k];
  const def   = ENEMY_SPRITE_DEF[eid];
  const cache = enemySpriteCache[eid];
  if (!def || !cache) return null;
  const img = cache[sheetKey];
  if (!img || img.naturalWidth !== undefined) return null; // not yet rasterized
  const sh = def.sheets[sheetKey];
  const fw = img.frameW, fh = img.frameH; // rasterized cell size, not the source sheet's
  const bt = PIXI.BaseTexture.from(img);
  bt.scaleMode = PIXI.SCALE_MODES.LINEAR;
  const rows = {};
  for (const [facing, ri] of Object.entries(ENEMY_FACING_ROW)) {
    rows[facing] = [];
    for (let c = 0; c < sh.cols; c++)
      rows[facing].push(new PIXI.Texture(bt, new PIXI.Rectangle(c * fw, ri * fh, fw, fh)));
  }
  return (_eTex[k] = rows);
}

// Монстр «Пограничья» (js/pm-monsters.js): 8 направлений, анимации листа.
// Возвращает высоту макушки или null, пока атлас не загружен.
function _pmUpdateEnemy(e, obj, dt, ds) {
  const def = typeof PM_MONSTER !== 'undefined' ? PM_MONSTER[pmKey(e)] : null;
  if (!def) return null;
  const sh = _pmSheet(def[0]);
  if (!sh) return null;
  if (!obj.pmSpr) {
    obj.pmSpr = new PIXI.Sprite(PIXI.Texture.EMPTY);
    obj.ct.addChildAt(obj.pmSpr, obj.ct.getChildIndex(obj.spr) + 1);
  }
  const an = sh.d.an, dead = e.hp <= 0;
  // Взгляд — по движению, в ударе — на героя.
  const mx = e.x - (obj._pmX ?? e.x), my = e.y - (obj._pmY ?? e.y);
  obj._pmX = e.x; obj._pmY = e.y;
  const sp = Math.hypot(mx, my) / Math.max(dt, 1e-3);
  obj._pmMv = (obj._pmMv || 0) * 0.8 + (sp > 12 ? 0.2 : 0);
  if (obj._pmDir == null) obj._pmDir = 6; // лицом к нам
  if (sp > 12) obj._pmDir = pmDir(mx, my);
  // В ударе — к тому, кого бьёт (ближайший игрок, js/network.js), а не
  // всегда к своему герою.
  if (e.atkAnimTimer > 0) {
    // Цели нет — монстр бьёт кого-то вне нашего экрана: не разворачиваем.
    if (e._atkTx != null) obj._pmDir = pmDir(e._atkTx - e.x, e._atkTy - e.y);
  }
  // Какая анимация: смерть > удар > попадание > бег > стойка.
  let key = 'stance';
  if (dead) key = 'die';
  else if (e.atkAnimTimer > 0 && !obj._pmWasAtk) { key = 'atk'; obj._pmAtkT = 0; }
  obj._pmWasAtk = !dead && e.atkAnimTimer > 0;
  if (!dead) {
    if (obj._pmAtkT != null && obj._pmAtkT < an.atk[2] / 1000) key = 'atk';
    else if ((e.hurtTimer || 0) > 0.15) key = 'hit';
    else if (obj._pmMv > 0.5) key = 'run';
  }
  if (obj._pmAtkT != null) obj._pmAtkT += dt;
  if (obj._pmKey !== key) { obj._pmKey = key; obj._pmT = 0; } else obj._pmT += dt;
  const fr = _pmFrame(an[key] || an.stance, key === 'atk' ? obj._pmAtkT : obj._pmT) * 8 + obj._pmDir;
  const tex = sh.tex[fr] || sh.tex[obj._pmDir];
  const s = obj.pmSpr;
  if (s.texture !== tex) { s.texture = tex; s.anchor.copyFrom(tex.defaultAnchor); }
  // Рост — от размера монстра в Liberty: тело sh.d.bh пикселей атласа.
  const sc = ds * 0.44 * (def[2] || 1) * (e.isBoss ? 1.35 : 1) / sh.d.bh;
  const feet = e.size * 0.6;
  // Высота полёта уже нарисована в кадрах (тень на земле — в атласе).
  const fly = 0;
  s.x = 0; s.y = feet - fly;
  s.scale.set(sc);
  // Тело после смерти лежит и тает.
  const al = dead ? Math.max(0, 1 - Math.max(0, obj._pmT - 0.9) / 0.6) : 1;
  s.alpha = al; s.visible = al > 0;
  const hit = (e.hurtTimer || 0) > 0.2;
  s.tint = locFxTint(hit ? 0xffb0a0 : (e.slowTimer || 0) > 0 ? 0x9cc8ff : (def[1] || 0xffffff));
  obj.spr.visible = false;
  return feet - fly - sh.d.bh * sc * 0.85 + 4;
}

// Монстр рисуется только атласом «Пограничья»; пока атлас грузится (или если
// не загрузился) — без картинки, прежних спрайтов вместо него нет.
function _aeUpdateEnemy(e, obj, dt, ds) {
  const pmTop = _pmUpdateEnemy(e, obj, dt, ds);
  if (pmTop == null) {
    if (obj.pmSpr) obj.pmSpr.visible = false;
    obj.spr.visible = false;
  }
  return pmTop;
}

function _npcTextures(id) {
  if (_npcTex[id]) return _npcTex[id];
  const def = NPC_SPRITE_DEF[id];
  const img = npcSpriteCache[id];
  if (!def || !img || img.naturalWidth !== undefined) return null; // not yet rasterized
  const fw = img.frameW, fh = img.frameH;
  const bt = PIXI.BaseTexture.from(img);
  bt.scaleMode = PIXI.SCALE_MODES.LINEAR;
  const arr = [];
  for (let c = 0; c < def.cols; c++)
    arr.push(new PIXI.Texture(bt, new PIXI.Rectangle(c * fw, 0, fw, fh)));
  return (_npcTex[id] = arr);
}

// ── tiles ─────────────────────────────────────────────────

// Visibility is tracked with a generation stamp on each sprite rather than a
// fresh Set every frame — avoids one GC-pressuring allocation per render on
// mobile, where collection pauses show up as visible hitches.
let _tileVisGen = 0;
let _chunkBuildFailed = false;
let _chunkBuildFails = 0;
let _chunkBuildErr = '';
// What the tile pass actually decided this frame. Read by the blank-world
// diagnostic (js/game.js): "no tiles" and "no tiles because the camera is
// outside the map" are different problems with different fixes, and the first
// report of this could not tell them apart.
//
// `ranAt` is the third thing that report could not distinguish and the one
// that costs the least: it is stamped as the first statement of the pass, so
// a stale one means the pass DID NOT RUN — render() returned before the world
// (a panel), or pixiWorldRender bailed on a lost context — rather than ran
// and found nothing. Those look identical from the chunk counts alone and
// have nothing in common as fixes.
const _tileRange = {
  c0x: -1, c1x: -1, c0y: -1, c1y: -1, built: 0,
  ranAt: 0, failed: false, fails: 0, err: '',
};
function pixiTileRange() {
  _tileRange.failed = _chunkBuildFailed;
  _tileRange.fails = _chunkBuildFails;
  _tileRange.err = _chunkBuildErr;
  return _tileRange;
}
// Building a chunk (_buildChunk: 5-6 full passes over its tiles — wall fill,
// floor, cliff caps, two shadow passes, props) plus the GPU texture upload
// from PIXI.Texture.from() is real synchronous work per chunk. Revealing a
// whole viewport of never-seen chunks at once — floor entry, a dash, a
// teleport — used to build all of them (up to ~12 on a typical viewport) in
// a single frame: a real, reproducible hitch every time it happened. Capping
// how many NEW chunks build per frame spreads that burst across a handful of
// frames instead — a brief progressive pop-in rather than one big freeze.
// Already-built chunks are unaffected, this only throttles first-time builds.
const _CHUNK_BUILD_BUDGET = 2;
// Profiling (see PR discussion) found _buildChunk's own canvas drawing is
// cheap (~0.6ms avg) but PIXI.Texture.from()'s GPU upload is not (~5ms avg,
// spikes over 30ms) — and until now a chunk's build+upload only ever started
// the exact frame the camera reached it, i.e. zero lead time while running.
// _CHUNK_LOOKAHEAD extends the range of chunks considered for building (NOT
// the range marked visible, see the cx/cy bounds check below) by this many
// whole chunk-widths in whichever direction the player is currently moving.
// Because c0x/c1x are chunk INDICES (not the viewport edge's exact world
// position), a lookahead of only 1 chunk index can, depending on where the
// viewport edge sits inside its current chunk, buy anywhere from almost a
// full chunk-width of lead down to almost none — so this is 2, guaranteeing
// at least one full chunk-width (~320 world px, ~2s at normal move speed) of
// lead in the worst-case alignment.
//
// The lookahead was supposed to buy that lead for the EXPENSIVE half — the
// GPU upload — and for a long time it did not, because of something PixiJS
// does that is easy to miss: a Sprite with visible=false is skipped by the
// renderer entirely, and a texture is only uploaded the first time something
// actually draws it. A lookahead chunk is built and then deliberately kept
// hidden until the camera reaches it, so its texImage2D landed in exactly the
// frame it was revealed — the frame the lookahead existed to protect. All the
// lead time bought was the cheap ~0.6ms canvas draw.
//
// Verified rather than reasoned about (dev/render-check.html has an assertion
// for it now): with a hidden sprite, baseTexture._glTextures is empty after a
// render, and populated after the reveal. _prewarmTexture below is what
// actually moves the upload forward.
const _CHUNK_LOOKAHEAD = 2;
// Hand a texture to the GPU now instead of leaving it for whichever frame
// first draws it. renderer.texture.bind() runs the same upload path the
// renderer would, and it is called outside a render pass, so the binding it
// leaves on unit 0 is replaced by the next frame's own setup.
function _prewarmTexture(tex) {
  if (!_pixiApp || _ctxLost) return;
  try { _pixiApp.renderer.texture.bind(tex); } catch (err) { /* context gone mid-build */ }
}
function _updateTiles(camX, camY) {
  // FIRST statement, before every guard and before anything that can throw:
  // this stamp answers "did the tile pass run at all", and it is only worth
  // anything if nothing can get between being called and setting it.
  _tileRange.ranAt = performance.now();
  if (!dungeon || !dungeon.grid) return;
  const maxCx = Math.ceil(dungeon.w * TILE / _CHUNK_PX) - 1;
  const maxCy = Math.ceil(dungeon.h * TILE / _CHUNK_PX) - 1;
  // ── что на самом деле видно ─────────────────────────────────────────────
  // Мир рисуется со сдвигом на HEADER_H, то есть camY — это мир на экранной
  // высоте HEADER_H, а не на нуле. Пока шапка была сплошной плашкой, полоса
  // над ней и правда не была видна. Теперь шапка — три отдельные панели, и
  // между ними виден мир, которого в диапазоне чанков не было: сверху
  // оставалась чёрная полоса, и она же появлялась при движении вверх, пока
  // чанк не достроится.
  //
  // Плюс запас в один чанк во все стороны. Строить ровно то, что видно, —
  // значит начинать строить в тот момент, когда оно уже нужно на экране;
  // чанк вперёд даёт кадру время.
  const _EDGE = 1;
  const _topY = camY - HEADER_H / ZOOM;
  const c0x = Math.max(0, Math.floor(camX / _CHUNK_PX) - _EDGE);
  const c0y = Math.max(0, Math.floor(_topY / _CHUNK_PX) - _EDGE);
  const c1x = Math.min(maxCx, Math.floor((camX + W / ZOOM) / _CHUNK_PX) + _EDGE);
  const c1y = Math.min(maxCy, Math.floor((camY + (H - HEADER_H) / ZOOM) / _CHUNK_PX) + _EDGE);

  const dir = (typeof inputDir === 'function') ? inputDir() : null;
  const bx0 = (dir && dir.dx < -0.15) ? Math.max(0, c0x - _CHUNK_LOOKAHEAD) : c0x;
  const bx1 = (dir && dir.dx >  0.15) ? Math.min(maxCx, c1x + _CHUNK_LOOKAHEAD) : c1x;
  const by0 = (dir && dir.dy < -0.15) ? Math.max(0, c0y - _CHUNK_LOOKAHEAD) : c0y;
  const by1 = (dir && dir.dy >  0.15) ? Math.min(maxCy, c1y + _CHUNK_LOOKAHEAD) : c1y;

  _tileRange.c0x = c0x; _tileRange.c1x = c1x;
  _tileRange.c0y = c0y; _tileRange.c1y = c1y;
  const gen = ++_tileVisGen;
  let _built = 0;
  _visibleTorches.length = 0;
  for (let cy = by0; cy <= by1; cy++) {
    for (let cx = bx0; cx <= bx1; cx++) {
      const key = cx + ',' + cy;
      let spr = _chunkSprCache.get(key);
      if (!spr) {
        if (_built >= _CHUNK_BUILD_BUDGET) continue; // picked up next frame(s)
        _built++;
        let cv = _tileChunks.get(key);
        if (!cv) {
          // Named, because "the world is black" and "chunk 4,7 threw on a
          // missing room record" are the same event and only one of them can
          // be acted on. Reported once; the chunk is skipped rather than
          // taking the frame — a hole in the floor beats no floor at all.
          try {
            cv = _buildChunk(cx, cy);
          } catch (err) {
            // Counted, not just latched. _built is incremented BEFORE this
            // try, so a build that throws still spends its slot of the
            // per-frame budget — a chunk that fails every time it is tried
            // burns the whole budget every frame and nothing is ever put in
            // _tileChunks. That is a permanently black floor with a live
            // renderer, and the count is what tells it apart from one chunk
            // that failed once at startup and was never tried again.
            _chunkBuildFails++;
            // Отказ в памяти под холст лечится не повтором, а освобождением:
            // пока кэш держит свои десятки мегабайт, следующая попытка
            // упрётся в тот же потолок. Один раз на эпизод — _chunkBuildFailed
            // ниже уже служит этой же цели для отчёта, и сбрасывается там же,
            // где он (pixiResetFaults).
            if (err && err.canvasStarved && !_chunkBuildFailed
                && typeof _chunkCanvasStarved === 'function') {
              _chunkCanvasStarved();
            }
            if (!_chunkBuildFailed) {
              _chunkBuildFailed = true;
              _chunkBuildErr = 'чанк ' + key + ': ' + ((err && err.message) || String(err));
              console.error('[tiles] чанк ' + key + ' не построился:', err);
              if (typeof window.__reportClientError === 'function') {
                window.__reportClientError('chunk-build',
                  'чанк ' + key + ': ' + (err && err.message), err && err.stack);
              }
            }
            continue;
          }
          if (_tileChunks.size >= _CHUNK_MAX) _tileChunks.delete(_tileChunks.keys().next().value);
          _tileChunks.set(key, cv);
        }
        const tex = PIXI.Texture.from(cv);
        _prewarmTexture(tex);
        spr = new PIXI.Sprite(tex);
        spr.x = cx * _CHUNK_PX - _CHUNK_G;
        spr.y = cy * _CHUNK_PX - _CHUNK_G;
        _tileCt.addChild(spr);
        _chunkSprCache.set(key, spr);
      }
      // Only chunks truly inside the viewport get marked visible this frame —
      // lookahead chunks outside c0x/c1x/c0y/c1y stay built (upload cost
      // already paid) but hidden until the camera actually reaches them.
      if (cx >= c0x && cx <= c1x && cy >= c0y && cy <= c1y) {
        spr._visGen = gen;
        const torches = _chunkTorches.get(key);
        if (torches) for (let i = 0; i < torches.length; i++) _visibleTorches.push(torches[i]);
      }
    }
  }
  _tileRange.built = _built;
  _chunkSprCache.forEach(spr => { spr.visible = spr._visGen === gen; });
  // Evict oldest-first (Map insertion order, same rule _tileChunks uses)
  // once over the cap, skipping anything visible this frame — see
  // _CHUNK_SPR_MAX above. destroy({texture, baseTexture}) is what actually
  // frees the GPU upload; removing the child alone would not.
  if (_chunkSprCache.size > _CHUNK_SPR_MAX) {
    for (const [k, spr] of _chunkSprCache) {
      if (_chunkSprCache.size <= _CHUNK_SPR_MAX) break;
      if (spr.visible) continue;
      _tileCt.removeChild(spr);
      spr.destroy({ texture: true, baseTexture: true });
      _chunkSprCache.delete(k);
    }
  }
}

// ── torch light + ambient dust ───────────────────────────────
// Torches: the iron bracket is baked flat into the chunk texture (see
// _buildChunk); only the flame flicker + its warm glow pooling onto the
// floor are live, driven off the anchor points _updateTiles collected for
// whichever chunks are actually on screen this frame.
const _visibleTorches = [];

// Four additive sprites per torch — two glow pools and two flame cores — all
// off one texture, so however many torches are on screen they still cost the
// GPU exactly one batched draw call. Colour and softness come from tint and
// the baked falloff; only x/y/scale/alpha change per frame.
function _updateLights(ts) {
  _ensureBaked();
  _lightN = 0;
  // Devices the adaptive tier already flagged as struggling (sustained
  // <20fps, see _drawPerf in game.js) skip the big soft falloff sprite — it's
  // the widest fill here and large translucent quads are exactly what tends
  // to be fill-rate-bound on low-end mobile GPUs — keeping just the flame +
  // one tight glow so torches still read as lit without the extra overdraw.
  const lite = (typeof _qualityTier !== 'undefined' && _qualityTier > 0);
  for (let i = 0; i < _visibleTorches.length; i++) {
    const t = _visibleTorches[i];
    const flick = 0.8 + 0.15 * Math.sin(ts * 0.006 + t.x * 0.11) + 0.08 * Math.sin(ts * 0.023 + t.y * 0.05);
    const fx = t.x + Math.sin(ts * 0.014 + t.x) * 1.2;
    const fy = t.y - 2 + Math.sin(ts * 0.02 + t.y) * 1;
    if (t.small) {
      // Свечи с нарисованной локации (js/loc-bake.js): маленькое тёплое пятно.
      _glowSpr(t.x, t.y, 26 * flick, 0xffb050, 0.16 * flick, _texGlow, 128);
      _glowSpr(fx, fy, 2.2 * flick, 0xffe6a8, 0.85, _texDot, 64);
      continue;
    }
    if (t.big) {
      // Жаровня Подземелья: широкое тёплое пятно и крупное пламя языками.
      if (!lite) _glowSpr(t.x, t.y + 8, 130 * flick, 0xff6a20, 0.16 * flick, _texGlow, 128);
      _glowSpr(t.x, t.y + 4, 62 * flick, 0xff9a40, 0.26 * flick, _texGlow, 128);
      for (let k = 0; k < 3; k++) {
        const ph = ts * 0.012 + k * 2.1 + t.x;
        _glowSpr(t.x + Math.sin(ph) * 3 + (k - 1) * 4, t.y - 4 - k * 3 - Math.abs(Math.sin(ph * 1.3)) * 3, (7 - k) * flick, k ? 0xff7a26 : 0xffb04a, 0.8, _texDot, 64);
      }
      _glowSpr(t.x, t.y - 4, 4 * flick, 0xfff0c0, 0.95, _texDot, 64);
      continue;
    }
    const abyss = typeof _abyssFloor === 'function' && _abyssFloor();
    if (!lite) _glowSpr(t.x, t.y + 10, (abyss ? 85 : 60) * flick, 0xff9d3c, (abyss ? 0.14 : 0.10) * flick, _texGlow, 128);
    _glowSpr(t.x, t.y + 10, 32 * flick, 0xffb85c, 0.18 * flick, _texGlow, 128);
    _glowSpr(fx, fy + 2, 5 * flick, 0xff8a2e, 0.75, _texDot, 64);
    _glowSpr(fx, fy, 3.2 * flick, 0xffe6a8, 0.9, _texDot, 64);
  }
  _hideRest(_lightSpr, _lightN);
}
// Alpha is doubled relative to the old flat discs on purpose: a gradient's
// average coverage over its own radius is well under half a solid disc's, so
// carrying the old numbers across would have made every torch visibly dimmer.
function _glowSpr(x, y, r, tint, alpha, tex, texSize) {
  const sp = _takePooled(_lightSpr, _lightN++, _lightsCt, tex, PIXI.BLEND_MODES.ADD);
  if (sp.texture !== tex) sp.texture = tex;
  sp.x = x; sp.y = y;
  sp.scale.set(r * 2 / texSize);
  sp.tint = tint;
  sp.alpha = alpha;
}

// ── AOE rings ─────────────────────────────────────────────
// Six named styles (spawnAOE's `style` param, js/particles.js) drawn here,
// picked per skill at its call site (js/player.js/game.js) — see each
// draw function's own comment for which cast it's tuned for. `p` is 0..1
// progress through the ring's life (0 = just cast, 1 = about to despawn);
// every style derives its own fade/expand curve from it, matching the
// preview build the visual direction was picked from.
function _easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }
function _easeOutQuad(t) { return 1 - (1 - t) * (1 - t); }
function _hexToNum(s, fallback) {
  const n = parseInt((s || '').replace('#', ''), 16);
  return Number.isFinite(n) ? n : (fallback != null ? fallback : 0xffffff);
}

// Original plain ring, unchanged — default when no style is passed at all.
function _drawAoeClassic(g, x, y, R, p, color) {
  const a = 1 - p;
  g.beginFill(color, a * 0.20);
  g.drawCircle(x, y, R);
  g.endFill();
  g.lineStyle(2 / ZOOM, color, a * 0.85);
  g.drawCircle(x, y, R);
  g.lineStyle(0);
}

// General-purpose expanding ring with a thin trailing echo — Lev's Вихрь
// клинка/Вихрь.
function _drawAoeShockwave(g, x, y, R, p, color) {
  const r = R * _easeOutCubic(p);
  const a = 1 - p;
  g.beginFill(color, a * 0.16);
  g.drawCircle(x, y, r);
  g.endFill();
  g.lineStyle(Math.max(1.5, 3 * (1 - p * 0.5)) / ZOOM, color, a);
  g.drawCircle(x, y, r);
  g.lineStyle(1 / ZOOM, color, a * 0.5);
  g.drawCircle(x, y, Math.max(0, r - 8));
  g.lineStyle(0);
}

// Two staggered rings, reads as a volley rippling outward — Ranger's Град
// стрел.
function _drawAoePulse(g, x, y, R, p, color) {
  const ring = (delay, widthMul, alphaMul) => {
    const pp = Math.min(1, Math.max(0, (p - delay) / (1 - delay)));
    if (pp <= 0) return;
    const r = R * _easeOutQuad(pp);
    const a = (1 - pp) * alphaMul;
    g.lineStyle(2.4 * widthMul / ZOOM, color, a);
    g.drawCircle(x, y, r);
  };
  ring(0, 1.2, 1);
  ring(0.16, 0.7, 0.65);
  g.lineStyle(0);
}

// Bright core bloom (approximated with stacked falling-alpha circles, same
// trick the torch glow above uses — PIXI.Graphics has no radial-gradient
// fill) plus an expanding ring — Mage's Вспышка.
function _drawAoeFlash(g, x, y, R, p, color) {
  const bp = Math.min(1, p / 0.3);
  if (bp < 1) {
    const ba = 1 - bp;
    g.beginFill(0xffffff, ba * 0.55); g.drawCircle(x, y, R * 0.16); g.endFill();
    g.beginFill(0xffffff, ba * 0.30); g.drawCircle(x, y, R * 0.28); g.endFill();
    g.beginFill(color,    ba * 0.35); g.drawCircle(x, y, R * 0.42); g.endFill();
    g.beginFill(color,    ba * 0.16); g.drawCircle(x, y, R * 0.55); g.endFill();
  }
  const r = R * _easeOutCubic(p);
  const a = 1 - p;
  g.lineStyle(2.5 / ZOOM, color, a);
  g.drawCircle(x, y, r);
  g.lineStyle(0);
}

// Ring plus small crystal shards flung outward along its edge — Mage's
// Ледяная нова/Разряд.
function _drawAoeFrost(g, x, y, R, p, color, rand) {
  const r = R * _easeOutCubic(p);
  const a = 1 - p;
  g.lineStyle(2 / ZOOM, color, a);
  g.drawCircle(x, y, r);
  g.beginFill(color, a * 0.12);
  g.drawCircle(x, y, r);
  g.endFill();
  g.lineStyle(0);
  const n = 10;
  for (let i = 0; i < n; i++) {
    const ang = (i / n) * Math.PI * 2 + rand[i] * 0.4;
    const dist = r * (0.55 + rand[i + n] * 0.5);
    const sx = x + Math.cos(ang) * dist, sy = y + Math.sin(ang) * dist;
    const len = 10 * (1 - p * 0.4);
    const dx = Math.cos(ang), dy = Math.sin(ang), px = -dy, py = dx;
    const tipx = sx + dx * len, tipy = sy + dy * len;
    const b1x = sx - dx * len * 0.35 + px * len * 0.28, b1y = sy - dy * len * 0.35 + py * len * 0.28;
    const b2x = sx - dx * len * 0.35 - px * len * 0.28, b2y = sy - dy * len * 0.35 - py * len * 0.28;
    g.beginFill(0xeaf6ff, a);
    g.moveTo(tipx, tipy); g.lineTo(b1x, b1y); g.lineTo(b2x, b2y); g.closePath();
    g.endFill();
  }
}

// Jagged cracks racing outward from the impact point over a pulsing dark
// glow — Deathknight's Вихрь клинка/Безумие splash.
function _drawAoeFissure(g, x, y, R, p, color, color2, rand) {
  const pulseA = Math.sin(p * Math.PI) * 0.35;
  g.beginFill(color2, pulseA * 0.20); g.drawCircle(x, y, R); g.endFill();
  g.beginFill(color2, pulseA * 0.30); g.drawCircle(x, y, R * 0.7); g.endFill();
  g.beginFill(color,  pulseA * 0.30); g.drawCircle(x, y, R * 0.4); g.endFill();

  const appear = Math.min(1, p / 0.25);
  const fade = p < 0.6 ? 1 : 1 - (p - 0.6) / 0.4;
  const crackA = Math.max(0, Math.min(appear, fade));
  const n = 8, segs = 5;
  g.lineStyle(2.2 * (1 - p * 0.3) / ZOOM, color, crackA);
  for (let i = 0; i < n; i++) {
    const baseAng = (i / n) * Math.PI * 2 + rand[i] * 0.5;
    let cx = x, cy = y;
    g.moveTo(cx, cy);
    for (let s = 1; s <= segs; s++) {
      const t = s / segs;
      const rr = R * _easeOutCubic(Math.min(1, p * 1.4)) * t;
      const jitter = (rand[i * segs + s] - 0.5) * R * 0.22 * (1 - t * 0.5);
      const ang = baseAng + jitter / Math.max(rr, 1);
      cx = x + Math.cos(ang) * rr;
      cy = y + Math.sin(ang) * rr;
      g.lineTo(cx, cy);
    }
  }
  g.lineStyle(1.5 / ZOOM, color2, (1 - p) * 0.7);
  g.drawCircle(x, y, R * _easeOutCubic(p));
  g.lineStyle(0);
}

// Thick ring with a turbulent, serrated edge instead of a clean circle —
// Deathknight's own "blade storm" flavor, kept in reserve alongside fissure.
function _drawAoeBloodwave(g, x, y, R, p, color, color2) {
  const r = R * _easeOutCubic(p);
  const a = 1 - p;
  const steps = 40;
  g.lineStyle(3.2 / ZOOM, color2, a);
  g.beginFill(color, a * 0.18);
  for (let i = 0; i <= steps; i++) {
    const ang = (i / steps) * Math.PI * 2;
    const wobble = Math.sin(ang * 7 + p * 10) * 4 + Math.sin(ang * 3 - p * 6) * 6;
    const rr = r + wobble * (1 - p * 0.4);
    const px = x + Math.cos(ang) * rr, py = y + Math.sin(ang) * rr;
    if (i === 0) g.moveTo(px, py); else g.lineTo(px, py);
  }
  g.closePath();
  g.endFill();
  g.lineStyle(0);
}

// ── Массовый удар босса (Room.js, _bossSlamTick) ───────────────────────
// Сервер присылает 'bossSlam' { x, y, r, ms } в момент начала: под боссом
// круг, который за ms наполняется красным от центра к краю. Когда он полон,
// приходит 'bossSlamHit' — удар (pixiBossSlamHit).
const _bossSlams = [];
function pixiBossSlam(d) {
  if (!d || !Number.isFinite(d.x)) return;
  for (let i = _bossSlams.length - 1; i >= 0; i--) if (_bossSlams[i].id === d.id) _bossSlams.splice(i, 1);
  _bossSlams.push({ id: d.id, x: d.x, y: d.y, r: d.r || 200, ms: d.ms || 2500, t0: performance.now() });
}
function pixiBossSlamHit(d) {
  if (!d) return;
  for (let i = _bossSlams.length - 1; i >= 0; i--) if (_bossSlams[i].id === d.id) _bossSlams.splice(i, 1);
  if (typeof spawnAOE === 'function') {
    spawnAOE(d.x, d.y, d.r, 'shockwave', '#ff3030');
    spawnAOE(d.x, d.y, d.r * 0.6, 'flash', '#ffb070');
  }
  if (typeof spawnBurst === 'function') spawnBurst(d.x, d.y, '#ff5040', 24);
  if (typeof camShake === 'function' && typeof player !== 'undefined' && player) {
    const near = Math.hypot(player.x - d.x, player.y - d.y) < d.r * 1.8;
    if (near) camShake(9, 0.45);
  }
}
function pixiBossSlamsClear() { _bossSlams.length = 0; }
function _drawBossSlams(g) {
  const now = performance.now();
  for (let i = _bossSlams.length - 1; i >= 0; i--) {
    const s = _bossSlams[i];
    const k = (now - s.t0) / s.ms;
    // Подстраховка: удар не пришёл (обрыв связи) — круг не висит вечно.
    if (k > 1.6) { _bossSlams.splice(i, 1); continue; }
    if (s.x < _vL - s.r || s.x > _vR + s.r || s.y < _vT - s.r || s.y > _vB + s.r) continue;
    const kk = Math.min(1, Math.max(0, k));
    // Под конец — тревожное мигание.
    const blink = kk > 0.75 ? 0.8 + 0.2 * Math.sin(now / 45) : 1;
    // Вся опасная зона — слабой заливкой, чтобы было видно, куда отходить.
    g.beginFill(0xff1a1a, 0.13); g.drawCircle(s.x, s.y, s.r); g.endFill();
    // Наполнение от центра.
    g.beginFill(0xff2a2a, (0.25 + 0.3 * kk) * blink); g.drawCircle(s.x, s.y, s.r * kk); g.endFill();
    // Кромка наполнения.
    g.lineStyle(2, 0xffb0a0, 0.8 * blink); g.drawCircle(s.x, s.y, s.r * kk);
    // Граница зоны — толстая, с бегущими засечками.
    g.lineStyle(3.5, 0xff3030, 0.95); g.drawCircle(s.x, s.y, s.r);
    g.lineStyle(2, 0xff7a6a, 0.9);
    const n = 24, rot = now / 900;
    for (let j = 0; j < n; j++) {
      const a = rot + j * Math.PI * 2 / n;
      g.moveTo(s.x + Math.cos(a) * (s.r - 9), s.y + Math.sin(a) * (s.r - 9));
      g.lineTo(s.x + Math.cos(a) * (s.r + 3), s.y + Math.sin(a) * (s.r + 3));
    }
    g.lineStyle(0);
  }
}

function _updateAoeRings() {
  _aoeGfx.clear();
  _drawBossSlams(_aoeGfx);
  aoeRings.forEach(ring => {
    // A ring is up to 48 seeded jagged segments (fissure/frost). Off screen it
    // is 48 segments of nothing. The radius is added to the margin so a ring
    // whose centre sits just past the edge still draws the part that reaches in.
    const rr = ring.r || 0;
    if (ring.x < _vL - rr || ring.x > _vR + rr || ring.y < _vT - rr || ring.y > _vB + rr) return;
    const p = 1 - ring.life / ring.maxLife;
    const color = _hexToNum(ring.color, 0x44aaff);
    switch (ring.style) {
      case 'shockwave': _drawAoeShockwave(_aoeGfx, ring.x, ring.y, ring.r, p, color); break;
      case 'pulse':     _drawAoePulse(_aoeGfx, ring.x, ring.y, ring.r, p, color); break;
      case 'flash':     _drawAoeFlash(_aoeGfx, ring.x, ring.y, ring.r, p, color); break;
      case 'frost':     _drawAoeFrost(_aoeGfx, ring.x, ring.y, ring.r, p, color, ring.rand); break;
      case 'fissure':   _drawAoeFissure(_aoeGfx, ring.x, ring.y, ring.r, p, color, _hexToNum(ring.color2, color), ring.rand); break;
      case 'bloodwave': _drawAoeBloodwave(_aoeGfx, ring.x, ring.y, ring.r, p, color, _hexToNum(ring.color2, color)); break;
      default:          _drawAoeClassic(_aoeGfx, ring.x, ring.y, ring.r, p, color);
    }
  });
}

// ── NPCs ──────────────────────────────────────────────────

const _NPC_DISPLAY_H = 74; // world px — square frames, so width == height

function _getNpcObj(id) {
  if (_npcPool.has(id)) return _npcPool.get(id);
  const ct  = new PIXI.Container();
  const gfx = new PIXI.Graphics();
  const spr = new PIXI.Sprite(PIXI.Texture.WHITE);
  spr.visible = false;
  ct.addChild(gfx, spr);
  _npcCt.addChild(ct);
  const obj = { ct, gfx, spr };
  _npcPool.set(id, obj);
  return obj;
}

function _updateNpcs(dt, ts) {
  if (!npcs || !npcs.length) return;
  // Sync name text objects count
  while (_npcNames.length > npcs.length) {
    const t = _npcNames.pop();
    _worldCt.removeChild(t); t.destroy();
  }
  while (_npcNames.length < npcs.length) {
    const n = npcs[_npcNames.length];
    const t = new PIXI.Text(n.name, {
      fontFamily: 'system-ui, Arial', fontSize: 10, fontWeight: 'bold',
      fill: n.color || '#7b5ea7', stroke: '#000', strokeThickness: 3,
    });
    t.anchor.set(0.5, 1);
    _worldCt.addChild(t);
    _npcNames.push(t);
  }
  const bounce = Math.sin(ts * 0.009) * 3;
  for (let i = 0; i < npcs.length; i++) {
    const n = npcs[i], t = _npcNames[i];
    const onScreen = n.x >= _vL && n.x <= _vR && n.y >= _vT && n.y <= _vB;
    t.visible = onScreen;
    const obj = _getNpcObj(n.id);
    obj.ct.visible = onScreen;
    if (!onScreen) continue;
    obj.ct.x = n.x; obj.ct.y = n.y;
    const { gfx, spr } = obj;

    // Sprite (lazy-load on first encounter, matches enemy loading pattern)
    if (!npcSpriteCache[n.icon]) loadNpcSprites(n.icon);
    const def      = NPC_SPRITE_DEF[n.icon];
    const textures = def ? _npcTextures(n.icon) : null;

    // Sprite top/bottom in local space — the shadow and label are derived
    // from this so they line up with the character instead of the small
    // fixed-radius token they were sized for before sprites existed.
    const spriteTop    = -_NPC_DISPLAY_H * 0.55;
    const spriteBottom = spriteTop + _NPC_DISPLAY_H;

    if (textures && def) {
      if (n._animTimer === undefined) { n._animFrame = 0; n._animTimer = 0; }
      n._animTimer += dt;
      const fd = 1 / def.fps;
      while (n._animTimer >= fd) {
        n._animTimer -= fd;
        n._animFrame = (n._animFrame + 1) % def.cols;
      }
      _setTexSize(spr, textures[n._animFrame] || textures[0], _NPC_DISPLAY_H, _NPC_DISPLAY_H);
      spr.x = -_NPC_DISPLAY_H * 0.5;
      spr.y = spriteTop;
      spr.visible = true;
    } else {
      spr.visible = false;
    }

    t.x = n.x; t.y = n.y + (textures ? spriteTop + 8 : -26);

    // The foot shadow and the loading-fallback token never move, and an NPC
    // never changes colour or icon at runtime. The one animated thing on this
    // layer is the chat bubble, and only for whichever single NPC the player
    // is standing next to. Rebuilding the whole Graphics for every NPC in the
    // hub every frame — clear, tessellate, re-upload — produced bit-for-bit
    // identical geometry ~60 times a second. Same guard the enemy and
    // other-player layers already had; the NPC layer never got one.
    const isNear = !!(nearNpc && nearNpc.id === n.id);
    const hasTex = !!(textures && def);
    if (!isNear && !obj._gfxNear && obj._gfxTex === hasTex) continue;
    obj._gfxNear = isNear;
    obj._gfxTex  = hasTex;

    gfx.clear();
    gfx.beginFill(0x000000, 0.3);
    gfx.drawEllipse(0, hasTex ? spriteBottom - 6 : 18, 14, 5);
    gfx.endFill();
    if (!hasTex) {
      // Circle fallback while the sheet is still loading
      gfx.beginFill(_tintOf(n.color, 0x7b5ea7));
      gfx.drawCircle(0, 0, 18);
      gfx.endFill();
    }
    if (isNear) {
      // chat bubble indicator
      const bubbleY = (hasTex ? spriteTop - 20 : -44) + bounce;
      gfx.beginFill(0xffffff, 0.85);
      gfx.drawRoundedRect(-8, bubbleY, 16, 13, 3);
      gfx.endFill();
    }
  }
}

// ── drops ─────────────────────────────────────────────────

function _dropSprite(tex, x, y, size, tint, alpha) {
  const sp = _takePooled(_dropSpr, _dropN++, _dropCt, tex, null);
  if (sp.texture !== tex) sp.texture = tex;
  sp.x = x; sp.y = y;
  sp.scale.set(size / tex.orig.width);
  sp.tint = tint; sp.alpha = alpha;
}

function _updateDrops(ts) {
  _ensureBaked();
  _dropN = 0;
  _drawWorldDrops(ts);
  const s = Math.sin(ts * 0.0054);
  const bob = s * 3;
  for (let i = 0; i < drops.length; i++) {
    const d = drops[i];
    if (d.x < _vL || d.x > _vR || d.y < _vT || d.y > _vB) continue;
    const a = Math.min(1, d.life * 1.5) * (0.85 + 0.15 * s);
    const y = d.y + bob;
    if (d.type === 'gold') {
      _dropSprite(_texDot, d.x, y, 18, 0xffff00, a);
      _dropSprite(_texDot, d.x, y, 10, 0xcc8800, a * 0.9);
    } else {
      _dropSprite(_texGemFill, d.x, y, 20, 0xaaaacc, a * 0.85);
      _dropSprite(_texGemEdge, d.x, y, 20, 0xffffff, a * 0.5);
    }
  }
  _hideRest(_dropSpr, _dropN);
}

// Event-boss ground loot (js/state.js worldDrops). Drawn as rarity-tinted
// gems on the same graphics layer as ordinary drops, with a soft halo so a
// field of 60+ piles reads clearly against the floor tiles.
const _WD_RARITY_HEX = {
  common: 0x9aa0a6, uncommon: 0x6fc46f, rare: 0x5aa8e6, epic: 0xb06fe0, legendary: 0xe0a24a,
};
function _drawWorldDrops(ts) {
  _drawChaosBonuses(ts);
  if (!worldDrops || !worldDrops.size) return;
  const s = Math.sin(ts * 0.0054);
  const bob = s * 3;
  const a = 0.85 + 0.15 * s;
  worldDrops.forEach(d => {
    // An event boss leaves 60+ piles lying across the whole arena, and they
    // bob, so nothing here can be cached between frames. Two things fix that:
    // only draw what is on screen, and draw it as three sprites instead of a
    // halo circle plus two rounded rects — which measured 462 tessellated
    // vertices per pile, rebuilt sixty times a second (dev/render-check.html).
    if (d.x < _vL || d.x > _vR || d.y < _vT || d.y > _vB) return;
    const col = _WD_RARITY_HEX[d.item && d.item.rarity] || 0xc4a276;
    const y = d.y + bob;
    _dropSprite(_texGlow, d.x, y, 46, col, a * 0.30);
    _dropSprite(_texGemFill, d.x, y, 18, col, a * 0.9);
    _dropSprite(_texGemEdge, d.x, y, 18, 0xffffff, a * 0.55);
  });
}

// Бонусы Арены Хаоса (js/chaos.js): пульсирующий ореол цвета бонуса и
// камень в середине — видно издалека в тёмном лабиринте.
function _drawChaosBonuses(ts) {
  if (typeof _chaosBonuses === 'undefined' || !_chaosBonuses.size) return;
  const s = Math.sin(ts * 0.006);
  _chaosBonuses.forEach(b => {
    if (b.x < _vL || b.x > _vR || b.y < _vT || b.y > _vB) return;
    const def = (typeof CHAOS_BONUSES !== 'undefined' && CHAOS_BONUSES[b.type]) || {};
    const col = parseInt(String(def.color || '#ffffff').slice(1), 16);
    const y = b.y + s * 4;
    _dropSprite(_texGlow, b.x, b.y, 90 + s * 12, col, 0.45);
    _dropSprite(_texGlow, b.x, y, 40, 0xffffff, 0.35);
    _dropSprite(_texGemFill, b.x, y, 26, col, 0.95);
    _dropSprite(_texGemEdge, b.x, y, 26, 0xffffff, 0.7);
  });
}

// ── particles ─────────────────────────────────────────────

// One pooled sprite per live particle, all off _texDot, all in one container:
// a single batched draw call regardless of count, and no per-frame geometry.
//
// The colour-sort this used to do is gone along with the Graphics it existed
// for. Grouping same-coloured circles into runs was the only way to stop a
// Graphics starting a fresh fill batch per particle; a sprite carries its
// colour in .tint, which is per-vertex data inside the same batch, so order
// no longer affects anything and the sort was pure cost.
function _updateParticles() {
  _partN = 0;
  if (!particles.length) { _hideRest(_partSpr, 0); return; }
  _ensureBaked();
  for (let i = 0; i < particles.length; i++) {
    const p = particles[i];
    const a = p.life > 0 ? (p.life < 1 ? p.life : 1) : 0;
    if (a <= 0) continue;
    // Off-screen particles were drawn too — a burst you walked away from kept
    // costing a tessellated circle every frame until it expired.
    if (p.x < _vL || p.x > _vR || p.y < _vT || p.y > _vB) continue;
    const sp = _takePooled(_partSpr, _partN++, _partCt, _texDot, null);
    if (sp.texture !== _texDot) sp.texture = _texDot;
    sp.x = p.x; sp.y = p.y;
    sp.scale.set(p.size * 2 / 64);
    sp.tint = _tintOf(p.color, 0xffffff);
    sp.alpha = a;
  }
  _hideRest(_partSpr, _partN);
}

// ── projectiles ───────────────────────────────────────────

// Молния лича: ломаная от sx,sy к tx,ty, каждый кадр заново — дрожит, как
// настоящий разряд. Широкий полупрозрачный ореол, белая сердцевина и одна
// короткая ветка; гаснет к концу жизни (life/maxLife).
function _pixiDrawLightning(p, col) {
  const dx = p.tx - p.sx, dy = p.ty - p.sy, len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len, ny = dx / len;
  const n = Math.max(5, Math.round(len / 16));
  const a = Math.max(0, Math.min(1, p.life / (p.maxLife || 0.3)));
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const k = i / n, off = (i === 0 || i === n) ? 0 : (Math.random() - 0.5) * 30;
    pts.push(p.sx + dx * k + nx * off, p.sy + dy * k + ny * off);
  }
  const line = (w, c, al) => {
    _projGfx.lineStyle(w, c, al);
    _projGfx.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) _projGfx.lineTo(pts[i], pts[i + 1]);
  };
  line(9, col, 0.22 * a);
  line(4, col, 0.7 * a);
  line(1.6, 0xffffff, a);
  // Ветка от середины разряда.
  const m = (Math.floor(n / 2)) * 2, bl = len * 0.25, s = Math.random() < 0.5 ? 1 : -1;
  _projGfx.lineStyle(2, col, 0.6 * a);
  _projGfx.moveTo(pts[m], pts[m + 1]);
  _projGfx.lineTo(pts[m] + (dx / len) * bl * 0.5 + nx * s * bl * 0.6, pts[m + 1] + (dy / len) * bl * 0.5 + ny * s * bl * 0.6);
  _projGfx.lineStyle(0);
  _projSprite(_texGlow, p.tx, p.ty, 46, col, 0.6 * a);
  _projSprite(_texGlow, p.sx, p.sy, 30, col, 0.45 * a);
}

function _pixiDrawProj(p) {
  if (p.projType === 'lightning') {
    // Видна, если на экране хоть один конец разряда.
    const on = (x, y) => x >= _vL && x <= _vR && y >= _vT && y <= _vB;
    if (on(p.sx, p.sy) || on(p.tx, p.ty)) _pixiDrawLightning(p, _tintOf(p.color, 0x9fd4ff));
    return;
  }
  if (p.x < _vL || p.x > _vR || p.y < _vT || p.y > _vB) return;
  const col = _tintOf(p.color, 0xffaa00);
  if (p.projType === 'arrow') {
    const ang = p.angle ?? Math.atan2(p.vy, p.vx);
    const cos = Math.cos(ang), sin = Math.sin(ang);
    const rx = (dx, dy) => p.x + dx * cos - dy * sin;
    const ry = (dx, dy) => p.y + dx * sin + dy * cos;
    _projGfx.lineStyle(2.5, col, 1);
    _projGfx.moveTo(rx(-13, 0), ry(-13, 0));
    _projGfx.lineTo(rx(9,   0), ry(9,   0));
    _projGfx.lineStyle(0);
    _projGfx.beginFill(col);
    _projGfx.drawPolygon([
      rx(13, 0), ry(13, 0),
      rx(6, -3.5), ry(6, -3.5),
      rx(6,  3.5), ry(6,  3.5),
    ]);
    _projGfx.endFill();
  } else {
    // Three concentric circles = ~280 tessellated vertices per bolt, rebuilt
    // every frame because the bolt moves. A mage and a warlock in the same
    // fight put a dozen of these on screen at once. Three sprites is eighteen
    // indices and no geometry at all — and the baked falloff gives the halo a
    // real gradient instead of a flat disc with a hard edge.
    _projSprite(_texGlow, p.x, p.y, (p.size + 7) * 2.6, col, 0.34);
    _projSprite(_texDot,  p.x, p.y, p.size * 2, col, 0.85);
    _projSprite(_texDot,  p.x, p.y, p.size * 0.76, 0xffffff, 0.9);
  }
}
function _projSprite(tex, x, y, size, tint, alpha) {
  const sp = _takePooled(_projSpr, _projN++, _projCt, tex, null);
  if (sp.texture !== tex) sp.texture = tex;
  sp.x = x; sp.y = y;
  sp.scale.set(size / tex.orig.width);
  sp.tint = tint; sp.alpha = alpha;
}

function _updateProjs() {
  _ensureBaked();
  _projGfx.clear();
  _projN = 0;
  projs.forEach(_pixiDrawProj);
  otherProjs.forEach(_pixiDrawProj);
  _hideRest(_projSpr, _projN);
}

// ── damage numbers ────────────────────────────────────────

function _updateDmgNums() {
  const bmpOk = _ensureDmgFont();
  _dmgBmpN = 0; _dmgTxtN = 0; _dmgIcoN = 0;
  for (let i = 0; i < dmgNums.length; i++) {
    const d = dmgNums[i];
    const size  = d.fontSize || 15;
    const tint  = _tintOf(d.color, 0xffffff);
    const alpha = d.life * 1.5 < 1 ? d.life * 1.5 : 1;
    let shown;
    if (bmpOk && _dmgSpellable(d.text)) {
      let t = _dmgBmp[_dmgBmpN];
      if (!t) {
        t = new PIXI.BitmapText('', { fontName: _DMG_FONT, align: 'center' });
        t.anchor.set(0.5, 0.5);
        _dmgNumCt.addChild(t);
        _dmgBmp[_dmgBmpN] = t;
      }
      _dmgBmpN++;
      t.visible = true;
      if (t.text !== d.text) t.text = d.text;
      // Scaled, not re-sized: BitmapText.fontSize rebuilds the glyph layout,
      // scale is a transform the GPU applies for free.
      // Вылет с увеличением и дрожь крита — «Пепельный край».
      const age = d.age || 0;
      const pop = age < 0.12 ? 1 + (1 - age / 0.12) * (d.crit ? 1.3 : 0.7) : 1;
      const sc = size / _DMG_BAKE_PX * pop;
      if (t.scale.x !== sc) t.scale.set(sc);
      t.tint = tint; t.alpha = alpha;
      t.x = d.x + (d.crit && age < 0.25 ? (Math.random() * 5 - 2.5) : 0); t.y = d.y;
      shown = t;
    } else {
      let t = _dmgTxt[_dmgTxtN];
      if (!t) {
        // White + tint rather than a coloured fill: tint is a multiply, so the
        // black outline stays black while the glyph body takes the colour, and
        // changing colour no longer re-rasterises the string.
        t = new PIXI.Text('', {
          fontFamily: 'Arial', fontWeight: 'bold', fontSize: 15,
          fill: '#ffffff', stroke: '#000000', strokeThickness: 3, align: 'center',
        });
        t.anchor.set(0.5, 0.5);
        _dmgNumCt.addChild(t);
        _dmgTxt[_dmgTxtN] = t;
      }
      _dmgTxtN++;
      t.visible = true;
      if (t.text !== d.text) t.text = d.text;
      if (t.style.fontSize !== size) t.style.fontSize = size;
      t.tint = tint; t.alpha = alpha;
      t.x = d.x; t.y = d.y;
      shown = t;
    }
    const tex = d.icon ? _dmgIconTex(d.icon[0], d.icon[1]) : null;
    if (tex && shown) {
      let ic = _dmgIco[_dmgIcoN];
      if (!ic) {
        ic = new PIXI.Sprite(tex);
        ic.anchor.set(0.5, 0.5);
        _dmgNumCt.addChild(ic);
        _dmgIco[_dmgIcoN] = ic;
      }
      _dmgIcoN++;
      ic.visible = true;
      if (ic.texture !== tex) ic.texture = tex;
      const isz = size * 1.25;
      ic.width = isz; ic.height = isz;
      ic.alpha = alpha;
      // Пустая строка (было только «💰») — иконка по центру.
      ic.x = d.text ? d.x - shown.width / 2 - isz * 0.6 : d.x;
      ic.y = d.y;
    }
  }
  _hideRest(_dmgBmp, _dmgBmpN);
  _hideRest(_dmgTxt, _dmgTxtN);
  _hideRest(_dmgIco, _dmgIcoN);
}

// ── стикеры над головой ──────────────────────────────────
// _stickerFx (js/ui.js): у каждого свой <img> в #sticker-layer. Здесь только
// где он и насколько виден: позиция каждый кадр берётся у владельца, так что
// стикер едет вместе с игроком; ушёл владелец — стикер снимается. Своё
// движение у картинки — CSS (.stk-a-*), здесь лишь появление с перелётом,
// лёгкий подъём и исчезновение.
const _STK_SIZE = 72, _STK_ABOVE = 96;
function _stkEaseBack(k) { const c = 1.9; return 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2); }
function _updateStickers(camX, camY) {
  const now = performance.now();
  const life = STICKER_LIFE_MS / 1000;
  const px = _STK_SIZE * ZOOM;
  let keep = 0;
  for (let i = 0; i < _stickerFx.length; i++) {
    const s = _stickerFx[i];
    const age = (now - s.t0) / 1000;
    const owner = s.self ? player : otherPlayers.get(s.sid);
    if (age >= life || !owner || owner.x == null || isNaN(owner.x) || (owner.hp != null && owner.hp <= 0)) {
      if (s.el) s.el.remove();
      continue;
    }
    _stickerFx[keep++] = s;
    if (!s.el) continue;
    const sc = _stkEaseBack(Math.min(1, age / 0.3));
    const alpha = age > life - 0.4 ? Math.max(0, (life - age) / 0.4) : Math.min(1, age / 0.08);
    const sx = (owner.x - camX) * ZOOM;
    const sy = HEADER_H + (owner.y - _STK_ABOVE - 8 * Math.min(1, age / life) - camY) * ZOOM;
    // Масштаб — от центра 64-пиксельной коробки (transform-origin по умолчанию).
    s.el.style.transform = `translate(${(sx - 32).toFixed(1)}px,${(sy - 32).toFixed(1)}px) scale(${(sc * px / 64).toFixed(3)})`;
    s.el.style.opacity = alpha.toFixed(2);
  }
  _stickerFx.length = keep;
}

// ── enemy pool ────────────────────────────────────────────


// ── Эффекты статусов ─────────────────────────────────────────────────────
// Вместо цветных кругов под ногами — у каждого статуса своя картинка:
//   стан       — три звезды кружат над головой;
//   удержание  — из-под земли вырастают корни с листьями и обвивают ноги
//                (замедление навыком, ×0,35 к скорости);
//   мороз      — ледяные кристаллы у ног и снежинки (складное замедление
//                от ударов Танка и Рыцаря Смерти);
//   слом брони — треснувший щит над головой и осыпающиеся осколки
//                («Охота», снижение защиты).
// Рисуется заново каждый кадр, пока статус идёт (это анимация), в свой
// Graphics поверх спрайта; без статусов — один clear() и всё.
// g — Graphics, cx/cy — точка «центр» сущности в координатах g, headY и
// feetY — смещения макушки и ног от cy, w — полуширина сущности, st —
// { stun, root, frost, defDown, rootAge }, ts — секунды.
function _sfxStar(g, x, y, r, rot, col, a) {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const rr = i % 2 ? r * 0.45 : r, an = rot + i * Math.PI / 5 - Math.PI / 2;
    pts.push(x + Math.cos(an) * rr, y + Math.sin(an) * rr);
  }
  g.beginFill(col, a); g.drawPolygon(pts); g.endFill();
  g.beginFill(0xffffff, a * 0.9); g.drawCircle(x, y, r * 0.22); g.endFill();
}
function _drawStatusFx(g, cx, cy, headY, feetY, w, st, ts) {
  // ── удержание: корни ──────────────────────────────────────────────────
  if (st.root) {
    const grow = Math.min(1, (st.rootAge || 0) * 4);
    const fy = cy + feetY, rw = Math.max(10, w * 0.9);
    // Взрыхлённая земля.
    g.beginFill(0x3a2a14, 0.45); g.drawEllipse(cx, fy, rw * 1.15, rw * 0.38); g.endFill();
    const N = 6;
    for (let i = 0; i < N; i++) {
      const side = i % 2 ? 1 : -1;
      const bx = cx + (i / (N - 1) - 0.5) * rw * 1.8, by = fy + (i % 3 - 1) * 2;
      const h = (22 + (i * 7) % 13) * grow;
      const sway = Math.sin(ts * 2.2 + i) * 2.5;
      const tx = bx + side * (rw * 0.35) + sway, ty = by - h;
      const mx = bx - side * 6, my = by - h * 0.55;
      g.lineStyle(3.2, 0x4a3218, 0.95);
      g.moveTo(bx, by); g.quadraticCurveTo(mx, my, tx, ty);
      g.lineStyle(1.4, 0x7aa64a, 0.9);
      g.moveTo(bx, by - 1); g.quadraticCurveTo(mx, my - 1, tx, ty);
      g.lineStyle(0);
      if (grow > 0.6) {
        // Листик на кончике и один посередине.
        g.beginFill(0x8fd65a, 0.95); g.drawEllipse(tx, ty, 3.2, 1.8); g.endFill();
        g.beginFill(0x6fbf3f, 0.9); g.drawEllipse((bx + tx) / 2 - side * 3, (by + ty) / 2, 2.6, 1.5); g.endFill();
      }
    }
  }
  // ── мороз: кристаллы и снежинки ──────────────────────────────────────
  if (st.frost) {
    const fy = cy + feetY, rw = Math.max(10, w * 0.9);
    g.beginFill(0x9fdcff, 0.22); g.drawEllipse(cx, fy, rw * 1.2, rw * 0.4); g.endFill();
    for (let i = 0; i < 5; i++) {
      const an = i / 5 * Math.PI * 2 + 0.4;
      const x = cx + Math.cos(an) * rw, y = fy + Math.sin(an) * rw * 0.33;
      const h = 9 + (i % 3) * 3;
      g.beginFill(0xcff0ff, 0.9);
      g.drawPolygon([x - 3, y, x, y - h, x + 3, y, x, y + 2]);
      g.endFill();
      g.lineStyle(1, 0xffffff, 0.8); g.moveTo(x, y - h); g.lineTo(x, y); g.lineStyle(0);
    }
    for (let i = 0; i < 4; i++) {
      const k = ((ts * 0.6 + i / 4) % 1);
      const x = cx + Math.sin(i * 2.1 + ts) * rw * 0.8, y = cy + headY + (feetY - headY) * k;
      const a = 0.9 * (1 - k);
      g.lineStyle(1.2, 0xe8f8ff, a);
      for (let j = 0; j < 3; j++) {
        const an = j * Math.PI / 3 + ts;
        g.moveTo(x - Math.cos(an) * 3, y - Math.sin(an) * 3); g.lineTo(x + Math.cos(an) * 3, y + Math.sin(an) * 3);
      }
      g.lineStyle(0);
    }
  }
  // ── слом брони: треснувший щит ───────────────────────────────────────
  if (st.defDown) {
    const x = cx + w * 0.75 + 6, y = cy + headY + 6 + Math.sin(ts * 3) * 1.5;
    g.beginFill(0x2a1638, 0.85);
    g.drawPolygon([x - 7, y - 8, x + 7, y - 8, x + 7, y, x, y + 9, x - 7, y]);
    g.endFill();
    g.lineStyle(1.5, 0xc58bff, 0.95);
    g.drawPolygon([x - 7, y - 8, x + 7, y - 8, x + 7, y, x, y + 9, x - 7, y]);
    g.lineStyle(1.6, 0xff6a6a, 0.95);
    g.moveTo(x - 1, y - 8); g.lineTo(x + 2, y - 3); g.lineTo(x - 2, y + 1); g.lineTo(x + 1, y + 7);
    g.lineStyle(0);
    for (let i = 0; i < 3; i++) {
      const k = (ts * 0.9 + i / 3) % 1;
      g.beginFill(0xc58bff, 0.9 * (1 - k));
      g.drawRect(x - 6 + i * 5, y + 9 + k * 16, 2, 2);
      g.endFill();
    }
  }
  // ── стан: звёзды над головой ─────────────────────────────────────────
  if (st.stun) {
    const y0 = cy + headY - 6, rx = Math.max(15, w * 0.9), ry = 5;
    // Задние звёзды — тусклее и меньше, передние — ярче: кольцо читается
    // как объёмное.
    for (let i = 0; i < 3; i++) {
      const an = ts * 4 + i * Math.PI * 2 / 3;
      const depth = (Math.sin(an) + 1) / 2;
      _sfxStar(g, cx + Math.cos(an) * rx, y0 + Math.sin(an) * ry, 5 + depth * 3, ts * 3 + i,
        0xffe14a, 0.55 + depth * 0.45);
    }
    // Искорка.
    const sa = ts * 7;
    g.beginFill(0xffffff, 0.6 + 0.4 * Math.sin(sa));
    g.drawCircle(cx + Math.cos(sa * 0.5) * rx * 0.5, y0 - 6, 1.3);
    g.endFill();
  }
}
// Обёртка для объектов с полем sfx: рисует, если есть статус, иначе
// один раз чистит. rootAge — сколько уже держат корни (для анимации роста).
function _statusFxFor(obj, key, g, cx, cy, headY, feetY, w, st, dt, ts) {
  if (st.root) obj[key + 'RootAge'] = (obj[key + 'RootAge'] || 0) + dt; else obj[key + 'RootAge'] = 0;
  st.rootAge = obj[key + 'RootAge'];
  const any = st.stun || st.root || st.frost || st.defDown;
  if (!any) { if (obj[key + 'On']) { g.clear(); obj[key + 'On'] = false; } return; }
  obj[key + 'On'] = true;
  g.clear();
  _drawStatusFx(g, cx, cy, headY, feetY, w, st, ts);
}

function _getEnemy(id) {
  if (_enemyPool.has(id)) return _enemyPool.get(id);
  const ct  = new PIXI.Container();
  const spr = new PIXI.Sprite(PIXI.Texture.WHITE);
  spr.visible = false;
  const gfx = new PIXI.Graphics();
  // lineJoin 'round': с острыми углами (по умолчанию) у «М», «К», «Й» над
  // именем торчали чёрные шипы.
  const lbl = new PIXI.Text('', { fontFamily: 'system-ui,Arial', fontWeight: 'bold', fontSize: 14, fill: '#e8e8e8', stroke: '#000', strokeThickness: 4, align: 'center', lineJoin: 'round' });
  lbl.anchor.set(0.5, 1);
  // Аура элитного монстра — под спрайтом, как у персонажей.
  const aura = new PIXI.Graphics();
  aura.visible = false;
  // Знак «осторожно» перед «БОСС» — иконкой, а не эмодзи ⚠ в строке.
  const warn = new PIXI.Sprite(PIXI.Texture.EMPTY);
  warn.anchor.set(1, 0.5);
  warn.visible = false;
  const sfx = new PIXI.Graphics();
  ct.addChild(aura, spr, gfx, sfx, lbl, warn);
  _enemyCt.addChild(ct);
  const obj = { ct, spr, gfx, sfx, lbl, aura, warn };
  _enemyPool.set(id, obj);
  return obj;
}

// ── Вышка Войны гильдий: кристальный обелиск ─────────────────────────────
// Рисуется кодом, а не спрайтом: цвет кристалла, луча, рун и кольца на земле
// — цвет владельца относительно смотрящего (свой клан зелёный, чужой
// красный, ничья — серо-голубая). Владелец берётся из _gwState.towers
// (js/network.js, guildWarState): в фиксированной записи врага на проводе
// для него нет места.
const _GW_TOWER_COL = { mine: 0x40c878, enemy: 0xeb463c, neutral: 0x9aa8c0 };
function _gwTowerSide(e) {
  const st = typeof _gwState !== 'undefined' && _gwState && _gwState.towers;
  const t = st && st.find(x => x.i === e.gwIndexClient);
  if (!t || !t.ownerClanName) return { side: 'neutral', name: null };
  const myClan = (typeof clanData !== 'undefined' && clanData && clanData.name) || null;
  return { side: myClan && t.ownerClanName === myClan ? 'mine' : 'enemy', name: t.ownerClanName };
}
function _mixCol(a, b, t) {
  const r = ((a >> 16) & 255) + (((b >> 16) & 255) - ((a >> 16) & 255)) * t;
  const g = ((a >> 8) & 255) + (((b >> 8) & 255) - ((a >> 8) & 255)) * t;
  const bl = (a & 255) + ((b & 255) - (a & 255)) * t;
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
}
function _updateGwTowerObj(e, obj, ts) {
  const { ct, spr, gfx, lbl } = obj;
  ct.x = e.x; ct.y = e.y;
  spr.visible = false;
  if (e.gwIndexClient == null) e.gwIndexClient = Number(String(e.id).replace('gw_tower_', ''));
  const { side, name } = _gwTowerSide(e);
  const col = _GW_TOWER_COL[side];
  const hi = _mixCol(col, 0xffffff, 0.55), lo = _mixCol(col, 0x000000, 0.45);
  const tm = ts * 0.001;
  const hurt = (e.hurtTimer || 0) > 0;
  const g = gfx;
  g.clear();
  const base = 34;                       // земля под постаментом, от центра
  // Кольцо захвата на земле: мягкое пятно и бегущий пунктир.
  for (let i = 6; i >= 1; i--) { g.beginFill(col, 0.035 * (7 - i)); g.drawEllipse(0, base, 40 + i * 9, (40 + i * 9) * 0.42); g.endFill(); }
  const R = 92, segs = 24, off = (tm * 0.6) % (Math.PI * 2 / segs);
  g.lineStyle(4, col, 0.45);
  for (let k = 0; k < segs; k++) {
    const a0 = off + k * Math.PI * 2 / segs, a1 = a0 + Math.PI / segs;
    g.moveTo(Math.cos(a0) * R, base + Math.sin(a0) * R * 0.42);
    for (let q = 1; q <= 4; q++) { const a = a0 + (a1 - a0) * q / 4; g.lineTo(Math.cos(a) * R, base + Math.sin(a) * R * 0.42); }
  }
  g.lineStyle(0);
  // Тень и ступенчатый постамент.
  g.beginFill(0x000000, 0.45); g.drawEllipse(0, base + 2, 52, 15); g.endFill();
  const steps = [[96, 14, 0x3f4450], [76, 14, 0x4b5160], [56, 30, 0x5a6172]];
  let yy = base;
  for (const [w, h, c] of steps) {
    g.beginFill(c); g.drawRect(-w / 2, yy - h, w, h); g.endFill();
    g.beginFill(0xffffff, 0.08); g.drawRect(-w / 2, yy - h, w, 3); g.endFill();
    yy -= h;
  }
  // Руны на постаменте — пульсируют цветом владельца.
  const ra = 0.55 + 0.45 * Math.sin(tm * 2);
  g.beginFill(hi, ra);
  for (let k = -1; k <= 1; k++) { g.drawRect(k * 14 - 1.5, base - 44, 3, 12); g.drawRect(k * 14 - 5, base - 40, 10, 2.5); }
  g.endFill();
  // Парящий кристалл с ореолом и лучом вверх.
  const fy = yy - 34 + Math.sin(tm * 1.6) * 6;
  for (let i = 5; i >= 1; i--) { g.beginFill(col, 0.05 + 0.03 * (6 - i)); g.drawCircle(0, fy, 14 + i * 11); g.endFill(); }
  for (let i = 0; i < 8; i++) { g.beginFill(col, 0.05 * (i + 1) / 8 + 0.02); g.drawRect(-10 + i * 0.6, fy - 190 + i * 22, 20 - i * 1.2, 22); g.endFill(); }
  const crystal = hurt ? 0xffffff : _mixCol(col, 0xffffff, 0.15);
  g.beginFill(_mixCol(crystal, 0x000000, 0.35));
  g.drawPolygon([0, fy - 58, 22, fy - 18, 14, fy + 26, 0, fy + 40, -14, fy + 26, -22, fy - 18]); g.endFill();
  g.beginFill(crystal);
  g.drawPolygon([0, fy - 58, 22, fy - 18, 14, fy + 26, 0, fy + 40, 0, fy - 8]); g.endFill();
  g.beginFill(_mixCol(crystal, 0xffffff, 0.6), 0.9);
  g.drawPolygon([0, fy - 58, -22, fy - 18, -4, fy - 8]); g.endFill();
  g.lineStyle(1.5, hi, 0.8);
  g.drawPolygon([0, fy - 58, 22, fy - 18, 14, fy + 26, 0, fy + 40, -14, fy + 26, -22, fy - 18]);
  g.lineStyle(0);
  // Три осколка на орбите — те, что за кристаллом, тусклее.
  for (let i = 0; i < 3; i++) {
    const a = tm * 1.4 + i * 2.09, ox = Math.cos(a) * 40, oy = Math.sin(a) * 12;
    g.beginFill(_mixCol(crystal, 0xffffff, 0.3), oy < 0 ? 0.55 : 1);
    g.drawPolygon([ox, fy + oy - 8, ox + 5, fy + oy, ox, fy + oy + 8, ox - 5, fy + oy]); g.endFill();
  }
  // Полоса здоровья над кристаллом.
  const bw = 110, by = fy - 98;
  g.beginFill(0x000000, 0.6); g.drawRoundedRect(-bw / 2 - 2, by - 2, bw + 4, 12, 4); g.endFill();
  const pct = Math.max(0, Math.min(1, e.hp / (e.maxHp || 1)));
  g.beginFill(side === 'neutral' ? 0x9aa4b2 : col); g.drawRoundedRect(-bw / 2, by, bw * pct, 8, 3); g.endFill();
  if (e.id === targetId && !targetIsPlayer) {
    g.lineStyle(2.5, 0xff3c3c, 0.65 + 0.35 * Math.sin(tm * 6));
    g.drawEllipse(0, base, 70, 26); g.lineStyle(0);
  }
  // Подпись: «Вышка N» и клан-владелец.
  const txt = name ? `${e.name || ''}\n${name}` : (e.name || '');
  if (lbl.text !== txt) lbl.text = txt;
  lbl.style.fill = side === 'mine' ? '#7dffb0' : side === 'enemy' ? '#ff8a80' : '#dfe6ee';
  lbl.style.fontSize = 16; lbl.style.strokeThickness = 5;
  lbl.x = 0; lbl.y = by - 6;
}

// ── Снеговик (событие «Мороз», server/game/snowman.js) ─────────────────────
// Тело — пиксельный спрайт из открытых источников (images/monsters/Snowman,
// CC0, см. LICENSE.txt там же). Кадр у него один, поэтому живость — кодом:
// дышит (сжимается-вытягивается), трясётся и белеет от удара, вокруг кружат
// снежинки, под ним морозное пятно. Пока картинка не загрузилась (или не
// загрузилась вовсе) — рисуется графикой целиком, как раньше.
// Полоса здоровья и подпись «★ Снеговик / hp из maxHp» — свои: по нему 1000
// ударов, и сколько осталось — главное, что надо видеть.
const _SNOWMAN_SRC = 'images/monsters/Snowman/snowman.png';
const _SNOWMAN_SCALE = 3;                // 47x49 -> 141x147, целое — пиксели ровные
let _snowmanTex = null, _snowmanImg = null;
function _snowmanTexture() {
  if (_snowmanTex) return _snowmanTex;
  if (!_snowmanImg) {
    _snowmanImg = new Image();
    _snowmanImg.onload = () => {
      const bt = PIXI.BaseTexture.from(_snowmanImg);
      bt.scaleMode = PIXI.SCALE_MODES.NEAREST;
      _snowmanTex = new PIXI.Texture(bt);
    };
    _snowmanImg.src = _SNOWMAN_SRC;
  }
  return null;
}

// Спрайт: морозное пятно и тень — в aura (она под спрайтом), тело — spr,
// снежинки и полоса — в gfx поверх.
function _drawSnowmanSprite(e, obj, tex, tm, hurt, shake, K, base) {
  const { spr, gfx, lbl, aura } = obj;
  const a = aura;
  a.clear(); a.visible = true;
  const pul = 0.5 + 0.5 * Math.sin(tm * 2.2);
  for (let i = 5; i >= 1; i--) { a.beginFill(0x9fdcff, (0.03 + 0.02 * pul) * (6 - i)); a.drawEllipse(0, base, (30 + i * 10) * K, (30 + i * 10) * K * 0.4); a.endFill(); }
  a.beginFill(0x000000, 0.35); a.drawEllipse(0, base, 30 * K, 9 * K); a.endFill();
  if (spr.texture !== tex) spr.texture = tex;
  spr.visible = true;
  spr.anchor.set(0.5, 1);
  // Дыхание: чуть шире — чуть ниже, и обратно; от удара — сплющивается.
  const breath = Math.sin(tm * 2.4) * 0.025;
  const squash = hurt ? 0.06 : 0;
  spr.scale.set(_SNOWMAN_SCALE * (1 + breath + squash), _SNOWMAN_SCALE * (1 - breath - squash));
  spr.x = shake; spr.y = base + 2;
  spr.rotation = Math.sin(tm * 1.3) * 0.025;
  spr.tint = locFxTint(hurt ? 0xd8f0ff : 0xffffff);
  spr.alpha = 1;
  // Полоса — на 16 px над макушкой; кольцо цели — под спрайтом, а не поверх.
  const top = spr.y - 49 * _SNOWMAN_SCALE;
  _snowmanOverlay(e, gfx, lbl, tm, K, base, top - 16, a);
}

function _updateSnowmanObj(e, obj, ts) {
  const { ct, spr, gfx, lbl, aura } = obj;
  ct.x = e.x; ct.y = e.y;
  if (obj.pmSpr) obj.pmSpr.visible = false;
  const tm = ts * 0.001;
  const hurt = (e.hurtTimer || 0) > 0;
  const shake = hurt ? Math.sin(tm * 70) * 2.5 : 0;
  const K = 1.4;                                    // крупнее обычного — элитный
  const g = gfx;
  g.clear();
  const base = 30 * K;
  const tex = _snowmanTexture();
  if (tex) { _drawSnowmanSprite(e, obj, tex, tm, hurt, shake, K, base); return; }
  spr.visible = false;
  if (aura && aura.visible) { aura.clear(); aura.visible = false; }
  // Морозное пятно на земле.
  const pul = 0.5 + 0.5 * Math.sin(tm * 2.2);
  for (let i = 5; i >= 1; i--) { g.beginFill(0x9fdcff, (0.03 + 0.02 * pul) * (6 - i)); g.drawEllipse(0, base, (30 + i * 10) * K, (30 + i * 10) * K * 0.4); g.endFill(); }
  g.beginFill(0x000000, 0.35); g.drawEllipse(0, base, 30 * K, 9 * K); g.endFill();
  const snow = hurt ? 0xffffff : 0xf4fbff, shade = 0xc9e4f5;
  const ball = (x, y, r) => {
    g.beginFill(shade); g.drawCircle(x, y, r); g.endFill();
    g.beginFill(snow); g.drawCircle(x - r * 0.12, y - r * 0.12, r * 0.86); g.endFill();
    g.beginFill(0xffffff, 0.7); g.drawCircle(x - r * 0.38, y - r * 0.4, r * 0.22); g.endFill();
  };
  const x0 = shake;
  // Руки-ветки — за телом; машут.
  const wave = Math.sin(tm * 3) * 0.35;
  g.lineStyle(3 * K, 0x6b4423, 1);
  for (const side of [-1, 1]) {
    const sx = x0 + side * 15 * K, sy = -30 * K;
    const a = (side < 0 ? Math.PI + 0.5 : -0.5) + side * wave * (side < 0 ? -1 : 1);
    const ex = sx + Math.cos(a) * 26 * K, ey = sy + Math.sin(a) * 26 * K;
    g.moveTo(sx, sy); g.lineTo(ex, ey);
    const mx = sx + Math.cos(a) * 17 * K, my = sy + Math.sin(a) * 17 * K;
    g.moveTo(mx, my); g.lineTo(mx + Math.cos(a - 0.7) * 8 * K, my + Math.sin(a - 0.7) * 8 * K);
    g.moveTo(ex, ey); g.lineTo(ex + Math.cos(a + 0.6) * 6 * K, ey + Math.sin(a + 0.6) * 6 * K);
  }
  g.lineStyle(0);
  ball(x0, 8 * K, 26 * K);
  ball(x0, -30 * K, 19 * K);
  ball(x0, -58 * K, 14 * K);
  // Пуговицы-угольки.
  g.beginFill(0x1d1d24);
  for (const by of [-38, -29, -20]) g.drawCircle(x0, by * K, 2.4 * K);
  // Глаза и улыбка.
  g.drawCircle(x0 - 5 * K, -62 * K, 2.2 * K); g.drawCircle(x0 + 5 * K, -62 * K, 2.2 * K);
  for (let i = -2; i <= 2; i++) g.drawCircle(x0 + i * 3 * K, -52 * K + Math.abs(i) * -1.1 * K, 1.2 * K);
  g.endFill();
  // Морковка.
  g.beginFill(0xff8a1f); g.drawPolygon([x0, -59 * K, x0 + 15 * K, -56 * K, x0, -54.5 * K]); g.endFill();
  // Шарф с хвостом.
  g.beginFill(0xd8343f); g.drawRoundedRect(x0 - 15 * K, -47 * K, 30 * K, 6 * K, 3 * K); g.endFill();
  const tail = Math.sin(tm * 4) * 2 * K;
  g.beginFill(0xb52632); g.drawPolygon([x0 + 6 * K, -43 * K, x0 + 12 * K, -43 * K, x0 + 14 * K + tail, -30 * K, x0 + 8 * K + tail, -30 * K]); g.endFill();
  // Шляпа.
  g.beginFill(0x22222c); g.drawRect(x0 - 16 * K, -71 * K, 32 * K, 4 * K); g.drawRect(x0 - 10 * K, -90 * K, 20 * K, 20 * K); g.endFill();
  g.beginFill(0x3c8fd6); g.drawRect(x0 - 10 * K, -75 * K, 20 * K, 3.5 * K); g.endFill();
  _snowmanOverlay(e, g, lbl, tm, K, base);
}

// Общее для спрайта и запасной графики: снежинки, полоса здоровья, кольцо
// цели и подпись.
function _snowmanOverlay(e, g, lbl, tm, K, base, barY, ringG) {
  // Снежинки по орбите — те, что сзади, тусклее.
  for (let i = 0; i < 9; i++) {
    const a = tm * 0.8 + i * 0.698, r = (34 + (i % 3) * 8) * K;
    const sx = Math.cos(a) * r, sy = -28 * K + Math.sin(a) * r * 0.35 + Math.sin(tm * 2 + i) * 6;
    g.beginFill(0xe8f7ff, Math.sin(a) < 0 ? 0.45 : 0.95); g.drawCircle(sx, sy, (1.6 + (i % 2)) * K); g.endFill();
  }
  // Полоса здоровья над головой.
  const bw = 100, by = barY != null ? barY : -104 * K;
  g.beginFill(0x000000, 0.6); g.drawRoundedRect(-bw / 2 - 2, by - 2, bw + 4, 11, 4); g.endFill();
  const pct = Math.max(0, Math.min(1, e.hp / (e.maxHp || 1)));
  g.beginFill(0x7fd4ff); g.drawRoundedRect(-bw / 2, by, bw * pct, 7, 3); g.endFill();
  if (e.id === targetId && !targetIsPlayer) {
    const rg = ringG || g;
    rg.lineStyle(2.5, 0xff3c3c, 0.65 + 0.35 * Math.sin(tm * 6));
    rg.drawEllipse(0, base, 40 * K, 14 * K); rg.lineStyle(0);
  }
  const txt = `★ ${e.name || 'Снеговик'}\n❄ ${Math.max(0, Math.round(e.hp || 0))} / ${e.maxHp || 0}`;
  if (lbl.text !== txt) lbl.text = txt;
  lbl.style.fill = '#bfe9ff';
  lbl.style.fontSize = 15; lbl.style.strokeThickness = 5;
  lbl.x = 0; lbl.y = by - 6;
}

// Зеркальный зал: копия игрока (eid 'mirror_<класс>', server/game/mirror.js)
// рисуется спрайтом своего класса, чуть прозрачной и с голубым отливом, —
// как отражение. Полоса здоровья и подпись — как у элитного монстра.
function _updateMirrorObj(e, obj, dt) {
  const { ct, spr, gfx, lbl, aura } = obj;
  ct.x = e.x; ct.y = e.y;
  if (obj.pmSpr) obj.pmSpr.visible = false;
  if (aura && aura.visible) { aura.clear(); aura.visible = false; }
  const cls = e.eid.slice(7);
  const def = typeof SPRITE_DEF !== 'undefined' ? SPRITE_DEF[cls] : null;
  // Направление — по движению, в ударе и стоя — к своему игроку.
  const mx = e.x - (e._mirPx ?? e.x), my = e.y - (e._mirPy ?? e.y);
  e._mirPx = e.x; e._mirPy = e.y;
  const moving = Math.abs(mx) + Math.abs(my) > 0.3;
  let vx = mx, vy = my;
  if (!moving && player) { vx = player.x - e.x; vy = player.y - e.y; }
  if (moving || (e.atkAnimTimer || 0) > 0) e._mirDir = Math.abs(vx) > Math.abs(vy) ? (vx > 0 ? 'right' : 'left') : (vy > 0 ? 'front' : 'back');
  const dir = e._mirDir || 'front';
  const want = e.hp <= 0 ? 'front-idle' : (e.atkAnimTimer || 0) > 0 ? `${dir}-attack` : moving ? `${dir}-run` : `${dir}-idle`;
  if (e._mirKey !== want) { e._mirKey = want; e._mirT = 0; }
  e._mirT = (e._mirT || 0) + dt;
  const got = def ? _fallbackTextures(_playerTextures, typeof loadSpriteSheet === 'function' ? loadSpriteSheet : null, cls, want) : null;
  let dh = _PLAYER_DISPLAY_H;
  if (got && def) {
    const ad = def.anims[got.key] || {};
    const n = ad.n || 1;
    const fi = ad.loop === false ? Math.min(n - 1, Math.floor(e._mirT * (ad.fps || 10)))
      : Math.floor(e._mirT * (ad.fps || 10)) % n;
    const img = spriteCache[cls]?.[got.key];
    const fw = img?.frameW || def.frameW || 64, fh = img?.frameH || def.frameH || 64;
    dh = _PLAYER_DISPLAY_H * (def.dispScale || 1);
    const dw = dh * fw / fh;
    _setTexSize(spr, got.tex[fi] || got.tex[0] || PIXI.Texture.WHITE, dw, dh);
    spr.x = -dw / 2; spr.y = -dh * 0.62;
    spr.tint = (e.hurtTimer || 0) > 0 ? 0xff6666 : 0xc8d6ff;
    spr.alpha = e.hp > 0 ? 0.82 : 0.35;
    spr.visible = true;
  } else spr.visible = false;
  gfx.clear();
  const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 300);
  if (e.hp > 0) {
    gfx.lineStyle(2, 0xb9c7ff, 0.35 + 0.35 * pulse);
    gfx.drawEllipse(0, 6, 22, 8);
    gfx.lineStyle(0);
  }
  if (e.id === targetId && !targetIsPlayer) {
    gfx.lineStyle(2.5, 0xff3c3c, 0.65 + 0.35 * pulse);
    gfx.drawEllipse(0, 6, 28, 11);
    gfx.lineStyle(0);
  }
  if (e.hp <= 0) { if (lbl.text) lbl.text = ''; return; }
  const bw = 60, by = -dh * 0.62 - 6;
  gfx.beginFill(0x10142a, 0.85); gfx.drawRect(-bw / 2 - 1, by - 1, bw + 2, 7); gfx.endFill();
  const pct = Math.max(0, Math.min(1, e.hp / (e.maxHp || 1)));
  gfx.beginFill(0x9fb4ff); gfx.drawRect(-bw / 2, by, bw * pct, 5); gfx.endFill();
  const who = String(e.name || '').replace(/^Отражение\s*/, '');
  const txt = typeof tVars === 'function' ? tVars('mirrorCopyFmt', { name: who }) : (e.name || '');
  if (lbl.text !== txt) lbl.text = txt;
  lbl.style.fill = '#c9d4ff';
  lbl.style.fontSize = 14; lbl.style.strokeThickness = 4;
  lbl.x = 0; lbl.y = by - 4;
  if (obj.warn) obj.warn.visible = false;
}

function _updateEnemyObj(e, obj, dt, pulse, bossGlow) {
  if (e.eid === 'guildwar_tower') { _updateGwTowerObj(e, obj, performance.now()); return; }
  if (e.eid === 'snowman') { _updateSnowmanObj(e, obj, performance.now()); return; }
  if (typeof e.eid === 'string' && e.eid.startsWith('mirror_')) { _updateMirrorObj(e, obj, dt); return; }
  const { ct, spr, gfx } = obj;
  ct.x = e.x; ct.y = e.y;

  const isSelected = e.id === targetId && !targetIsPlayer;

  // Determine animation key (mirrors drawEnemySprite logic)
  if (!e._facing) e._facing = 'down';
  let key;
  if (e.hp <= 0)                               key = 'death';
  else if (e.atkAnimTimer > 0 && !e._atkDone) key = 'attack';
  else if (e.aggro && (e._moveTimer||0) > 0)  key = 'walk';
  else                                         key = 'idle';

  // Advance animation timer (drawEnemySprite did this; now we do it here)
  const def = ENEMY_SPRITE_DEF[e.eid];
  if (def) {
    const sh = def.sheets[key];
    if (sh) {
      if (e._animKey !== key) { e._animKey = key; e._animFrame = 0; e._animTimer = 0; }
      e._animTimer = (e._animTimer || 0) + dt;
      const fd = 1 / sh.fps;
      while (e._animTimer >= fd) {
        e._animTimer -= fd;
        e._animFrame = (e._animFrame || 0) + 1;
        if (e._animFrame >= sh.cols) {
          e._animFrame = sh.loop ? 0 : sh.cols - 1;
          if (!sh.loop && key === 'attack') e._atkDone = true;
        }
      }
    }
  }

  const ds     = (e.isBoss ? e.size * 4.5 : e.size * 6.75) * 0.85;

  // Красная аура элитного монстра. Рисуется так же, как у персонажей
  // (_drawAura), но в масштабе монстра — он в 3 раза крупнее обычного.
  const { aura } = obj;
  if (e.elite && e.hp > 0) {
    const k = Math.max(1, ds / 75);
    aura.clear();
    _drawAura(aura, 0, 0, performance.now(), 'red');
    aura.scale.set(k);
    aura.y = ds * 0.4 - 6 * k;
    aura.visible = true;
  } else if (aura.visible) {
    aura.clear();
    aura.visible = false;
  }
  // Монстр «Пограничья» (js/pm-monsters.js) прежний лист не рисует вовсе —
  // даже пока его атлас грузится, см. _aeUpdateEnemy.
  const pmOwned = typeof pmOwns === 'function' && pmOwns(pmKey(e));
  const texRows = def && !pmOwned ? _enemyTextures(e.eid, key) : null;
  const sh = def?.sheets[key];
  if (texRows && sh) {
    const facing = e._facing || 'down';
    const rowTex = texRows[facing];
    const frame  = Math.min(e._animFrame || 0, sh.cols - 1);
    const tex    = rowTex?.[frame];
    if (tex) {
      _setTexSize(spr, tex, ds, ds);
      let _fx = 0, _fy = 0;
      if ((e._flinchT || 0) > 0) {
        e._flinchT = Math.max(0, e._flinchT - dt);
        const k = Math.sin(Math.PI * (1 - e._flinchT / e._flinchMax)) * e._flinchPx;
        _fx = e._flinchX * k; _fy = e._flinchY * k;
      }
      spr.x        = -ds * 0.5 + _fx;
      spr.y        = -ds * 0.55 + _fy;
      spr.tint    = locFxTint((e.hurtTimer > 0) ? 0xff4444 : 0xffffff);
      spr.visible = true;
    } else { spr.visible = false; }
  } else {
    spr.visible = false;
  }
  // Монстр «Пограничья» (js/pm-monsters.js).
  const aeTop = _aeUpdateEnemy(e, obj, dt, ds);

  const hurt    = (e.hurtTimer||0)  > 0;
  const slowed  = (e.slowTimer||0)  > 0;
  const stunned = (e.stunTimer||0)  > 0;
  const dead    = e.hp <= 0;
  const isBossAlive = e.isBoss && !dead;

  // Эффекты статусов (_drawStatusFx) — свой слой, анимируются каждый кадр.
  {
    const headY = aeTop != null ? aeTop + 6 : -ds * 0.5;
    const feetY = aeTop != null ? e.size * 0.6 : ds * 0.38;
    const w = aeTop != null ? e.size * 0.7 : ds * 0.3;
    _statusFxFor(obj, '_sfx', obj.sfx, 0, 0, headY, feetY, w, {
      stun: !dead && stunned, root: !dead && slowed, defDown: !dead && (e.defDownTimer || 0) > 0,
    }, dt, performance.now() / 1000);
  }

  // The selection ring and boss glow pulse every frame (sin-based), so those
  // force a rebuild while active. Everything else here — HP bar, status
  // tints — only changes when the underlying state changes, so
  // gfx.clear()+redraw (CPU tessellation + a fresh GPU buffer upload) is
  // skipped unless something actually moved. Previously this ran unconditionally
  // for every visible enemy every frame, a cost that scaled with enemy count
  // (crowded rooms, raids) even when nothing on screen was changing.
  const needsRedraw = isSelected || isBossAlive ||
    obj._gfxSelected  !== isSelected ||
    obj._gfxHurt     !== hurt ||
    obj._gfxSlowed    !== slowed ||
    obj._gfxStunned   !== stunned ||
    obj._gfxDead       !== dead ||
    obj._gfxHp          !== e.hp ||
    obj._gfxMaxHp         !== e.maxHp ||
    obj._gfxAeTop        !== aeTop;

  if (!needsRedraw) return;

  gfx.clear();
  obj._gfxSelected = isSelected;

  obj._gfxAeTop = aeTop;
  // Selection ring — у монстров «Пепельного края» кольцо лежит на земле
  // под ногами, сплюснутое, как в той игре.
  if (isSelected) {
    gfx.lineStyle(2.5, 0xff3c3c, 0.65 + 0.35 * pulse);
    if (aeTop != null) { const rr = e.size * 0.85 + 4 + pulse * 2; gfx.drawEllipse(0, e.size * 0.6, rr, rr * 0.42); }
    else gfx.drawCircle(0, 0, e.size + 8 + pulse * 3);
    gfx.lineStyle(0);
  }

  // Status overlays
  // Монстры «Пепельного края»/«Пограничья» вдвое меньше — и круги под ними.
  // (Стан и замедление — эффектами _drawStatusFx выше, не кругами.)

  obj._gfxHurt     = hurt;
  obj._gfxSlowed    = slowed;
  obj._gfxStunned   = stunned;
  obj._gfxDead       = dead;
  obj._gfxHp          = e.hp;
  obj._gfxMaxHp         = e.maxHp;

  if (dead) return; // no bars for corpse

  // HP bar
  const bw  = Math.round(ds * (obj.pmSpr && obj.pmSpr.visible ? 0.45 : 0.7) * 0.85);
  const bh  = 5;
  const bx  = -bw / 2;
  const by  = aeTop != null ? aeTop - 10 : -ds * 0.55 - 8;
  gfx.beginFill(0x440000); gfx.drawRect(bx, by, bw, bh); gfx.endFill();
  const pct = e.hp / e.maxHp;
  const bc  = pct > 0.5 ? 0x22dd22 : pct > 0.25 ? 0xddaa22 : 0xdd2222;
  gfx.beginFill(bc); gfx.drawRect(bx, by, bw * pct, bh); gfx.endFill();

  if (isBossAlive) {
    gfx.lineStyle(3, 0xff3232, bossGlow);
    if (aeTop != null) { const br = e.size * 0.7 + 3; gfx.drawEllipse(0, e.size * 0.6, br, br * 0.5); }
    else gfx.drawCircle(0, 0, e.size + 5);
    gfx.lineStyle(0);
  }

  // Name / boss label above HP bar — level on its own line above the name
  const { lbl } = obj;
  // Both halves used to be Russian string literals, so a player on any of the
  // other five languages read "Уровень" and "БОСС" over every monster's head.
  // The keys already existed and nothing was using them here.
  const lvlLine = e.rlvl > 0
    ? (typeof tVars === 'function' ? tVars('charLevelFmt', { lvl: e.rlvl }) : 'Уровень ' + e.rlvl) + '\n'
    : '';
  const boss = typeof t === 'function' ? t('bossTag') : 'БОСС';
  const nameLine = e.isBoss ? `${boss} · ${e.name || ''}` : e.elite ? `★ ${e.name || ''}` : `${e.name || ''}`;
  const lblText  = lvlLine + nameLine;
  if (lbl.text !== lblText) lbl.text = lblText;
  const big = e.isBoss || e.elite;
  lbl.style.fill         = e.elite ? '#ff5a4a' : e.isBoss ? '#ff9999' : '#e8e8e8';
  lbl.style.fontSize     = big ? 18 : 14;
  lbl.style.strokeThickness = big ? 5 : 4;
  lbl.x = 0;
  lbl.y = by - 4;
  const { warn } = obj;
  if (warn) {
    const tex = e.isBoss ? _dmgIconTex('warning', '#ffb347') : null;
    warn.visible = !!tex;
    if (tex) {
      if (warn.texture !== tex) warn.texture = tex;
      warn.width = warn.height = 20;
      // Строка имени — нижняя строка подписи (якорь подписи — низ по центру).
      const w = PIXI.TextMetrics.measureText(nameLine, lbl.style).width;
      warn.x = -w / 2 - 4;
      warn.y = lbl.y - 12;
    }
  }
}

let _enemyVisGen = 0;
function _updateEnemies(dt, pulse, bossGlow) {
  _visEnm = 0;
  const gen = ++_enemyVisGen;
  // See visibleEnemyIds() (js/state.js) for why this exists: perf mode used
  // to cap other players' sprites only, leaving a packed race10 corridor (or
  // a crowded boss pull) just as expensive with the setting on. Bosses are
  // never filtered by it.
  const visIds = typeof visibleEnemyIds === 'function' ? visibleEnemyIds() : null;
  serverEnemies.forEach(e => {
    if (!_isOnScreen(e.x, e.y)) return;
    if (visIds && !e.isBoss && !e.elite && e.eid !== 'guildwar_tower' && !visIds.has(e.id)) return;
    // Lazy-load sprites on first encounter (mirrors old drawEnemySprite behaviour)
    if (!enemySpriteCache[e.eid] && !String(e.eid).startsWith('mirror_')) loadEnemySprites(e.eid);
    _seen('e|' + e.eid);
    _visEnm++;
    const obj = _getEnemy(e.id);
    obj.ct.visible = true;
    obj._visGen = gen;
    _updateEnemyObj(e, obj, dt, pulse, bossGlow);
  });
  _enemyPool.forEach(obj => { if (obj._visGen !== gen) obj.ct.visible = false; });
}

// Base sprite display height for the local player and other players (world
// px, before each class's own def.dispScale) — ×1.1 over the original 68.
const _PLAYER_DISPLAY_H = 68 * 1.1;

// ── other players ─────────────────────────────────────────

// Username + clan tag for other players are drawn on the 2D UI overlay
// (see _drawOtherPlayerNamesOnUI in game.js), not here — a WebGL PIXI.Text
// gets rasterized once and then scaled by the world container's ZOOM factor,
// which blurs it, and re-centering it every frame from live text metrics is
// what caused the jitter. The overlay draws text at native screen resolution
// every frame, exactly like the local player's own name/clan tag already do.
// ── status auras ──────────────────────────────────────────
// Two ranks of player wear a light aura so they're recognisable on sight:
//   • the #1 player in the rating (server/index.js _refreshTopPlayer tells
//     every client who that is) — purple, since it's the rarer of the two,
//     only the body glow (no ground rings, rays or motes);
//   • anyone at VIP 2 or above who is currently online (server/index.js
//     _vipAuraUsers / the 'vipAuras' broadcast) — gold, only the body glow
//     (no ground rings, rays or motes).
// Top-1 outranks VIP, so the leader shows purple even when they're also VIP.
// Drawn on its own Graphics UNDER the sprite, so it reads as light around
// the character rather than paint on top of them.
//
// Everything here is flat Graphics — the strict CSP this game ships under
// rules out loading a glow texture, so the soft falloff is faked with a few
// stacked translucent ellipses, cheapest-first. Each aura forces one
// Graphics rebuild per frame for the player wearing it.
const _AURA_PALETTES = {
  // pool: ground light · halo: body light · core: hot centre ·
  // rim: pool outline · ray: sweeping spokes · mote: rising sparks
  gold:   { pool: 0xffc63c, halo: 0xffd76a, core: 0xfff3cf, rim: 0xffe9a8, ray: 0xffd76a, mote: 0xfff0c0 },
  purple: { pool: 0x9b3fe0, halo: 0xb56cf0, core: 0xf3e2ff, rim: 0xd8a8ff, ray: 0xb56cf0, mote: 0xe8c8ff },
  // Элитный монстр сезонного крыла — та же аура, что у персонажей, только красная.
  red:    { pool: 0xe0201c, halo: 0xff3a30, core: 0xffd2cc, rim: 0xff7a70, ray: 0xff3a30, mote: 0xffb0a8 },
};

function isTopPlayer(username) {
  const top = window._topPlayer;
  return !!top && !!username && username === top;
}

function hasVipAura(username) {
  const set = window._vipAuraUsers;
  return !!set && !!username && set.has(username);
}

// Which aura (if any) this username wears — 'purple' | 'gold' | null.
// Returning a plain key lets callers cheaply detect a change (and skip the
// redraw/clear) without re-deriving the whole thing.
function auraKindFor(username) {
  if (isTopPlayer(username)) return 'purple';
  if (hasVipAura(username))  return 'gold';
  return null;
}

function _drawAura(g, cx, cy, ts, kind) {
  const c = _AURA_PALETTES[kind];
  if (!c) return;
  const t     = ts * 0.001;
  const pulse = 0.5 + 0.5 * Math.sin(t * 2.2);
  const gy    = cy + 6;                       // ground contact, just below the feet

  // VIP (gold) и лидер рейтинга (purple) — только свечение вокруг персонажа,
  // без кругов на земле, обода, лучей и искр (решение владельца). Чуть ярче
  // обычного halo, чтобы одно оно читалось, и дышит с пульсом.
  if (kind === 'gold' || kind === 'purple') {
    // Много тонких слоёв: при немногих толстых ступени видны как кольца.
    for (let i = 14; i >= 1; i--) {
      g.beginFill(c.halo, (0.012 + 0.0045 * (15 - i)) * (0.8 + 0.3 * pulse));
      g.drawEllipse(cx, cy - 12, 12 + i * 1.45, 20 + i * 1.95);
      g.endFill();
    }
    return;
  }

  // Ground pool: widest and faintest first, so the overlaps build a falloff.
  // Many thin layers rather than few thick ones — at three or four the steps
  // between them read as visible rings instead of as light.
  for (let i = 10; i >= 1; i--) {
    const r = 6 + i * 2.9 + pulse * 2;
    g.beginFill(c.pool, 0.020 + 0.013 * (11 - i));
    g.drawEllipse(cx, gy, r, r * 0.42);
    g.endFill();
  }
  // Body halo — vertical, so the character stands inside the light rather
  // than on top of a lit patch.
  for (let i = 7; i >= 1; i--) {
    g.beginFill(c.halo, 0.013 + 0.009 * (8 - i));
    g.drawEllipse(cx, cy - 12, 12 + i * 2.6, 20 + i * 3.6);
    g.endFill();
  }
  // Bright core where the light meets the floor.
  g.beginFill(c.core, 0.10 + 0.06 * pulse);
  g.drawEllipse(cx, gy, 11, 4.6);
  g.endFill();
  // Rim of the pool.
  const rr = 25 + pulse * 2.5;
  g.lineStyle(2, c.rim, 0.40 + 0.25 * pulse);
  g.drawEllipse(cx, gy, rr, rr * 0.42);
  g.lineStyle(0);
  // Rays sweeping around the rim, at two speeds so the motion isn't a rigid
  // spin. These are what read as "radiant" rather than just "lit".
  for (let i = 0; i < 8; i++) {
    const a  = t * 0.7 + (i * Math.PI * 2) / 8;
    const r1 = 30 + 5 * Math.sin(t * 3 + i);
    g.lineStyle(2, c.ray, 0.16 + 0.16 * pulse);
    g.moveTo(cx + Math.cos(a) * 13, gy + Math.sin(a) * 13 * 0.42);
    g.lineTo(cx + Math.cos(a) * r1, gy + Math.sin(a) * r1 * 0.42);
  }
  g.lineStyle(0);
  // Motes drifting upward around the body.
  for (let i = 0; i < 5; i++) {
    const a  = t * 1.1 + (i * Math.PI * 2) / 5;
    const ry = ((t * 22 + i * 15) % 46);
    g.beginFill(c.mote, 0.5 * (1 - ry / 46));
    g.drawCircle(cx + Math.cos(a) * 17, gy - ry, 1.7);
    g.endFill();
  }
}

// ── оружие скина: слой поверх тела и эффект ───────────────────────────────
// Тело скина нарисовано без оружия, оружие — свой лист (weaponLayerKeyOf,
// js/sprites.js) с теми же кадрами. Эффект скина оружия (WSKIN_FX) — четыре
// копии клинка в цвет эффекта со сдвигом и сложением цвета (контур-свечение,
// без фильтров: batched, как обычные спрайты), подкраска самого клинка и
// частицы от острия (images/wskins/<layer>/tips.json).
function _wlMake() {
  const glow = [];
  for (let i = 0; i < 4; i++) {
    const g = new PIXI.Sprite(PIXI.Texture.WHITE);
    g.visible = false;
    g.blendMode = PIXI.BLEND_MODES.ADD;
    glow.push(g);
  }
  const wep = new PIXI.Sprite(PIXI.Texture.WHITE);
  wep.visible = false;
  return { glow, wep, list: [...glow, wep] };
}
function _wlHide(h) {
  h.wep.visible = false;
  for (const g of h.glow) g.visible = false;
}
function _wlHex(h, s, l) {
  const f = (n) => {
    const k = (n + h / 30) % 12, a = s * Math.min(l, 1 - l);
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return (f(0) << 16) | (f(8) << 8) | f(4);
}
function _wlMix(a, b, k) {
  const r = ((a >> 16) & 255) * (1 - k) + ((b >> 16) & 255) * k;
  const g = ((a >> 8) & 255) * (1 - k) + ((b >> 8) & 255) * k;
  const bl = (a & 255) * (1 - k) + (b & 255) * k;
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
}
// Цвет эффекта сейчас: у «Призмы» — по кругу радуги (шагами по 10°, чтобы
// не плодить оттенков в кэше цветов частиц).
function _wlColorNow(fx, t, second) {
  if (fx.fx === 'prism') return _wlHex((Math.floor(t * 12) * 10 + (second ? 120 : 0)) % 360, 1, 0.62);
  return _tintOf(second ? fx.color2 : fx.color, 0xffffff);
}
const _wlCss = (n) => '#' + n.toString(16).padStart(6, '0');
// Одна частица эффекта от острия (x, y) — в общий particles (js/game.js
// двигает и гасит). atk — во время удара их больше и они быстрее.
function _wskinParticle(fx, x, y, t, atk) {
  const r = Math.random, sp = atk ? 1.6 : 1;
  const c = _wlCss(_wlColorNow(fx, t + r(), r() < 0.4));
  let vx = (r() - 0.5) * 24 * sp, vy = (r() - 0.5) * 24 * sp, life = 0.45 + r() * 0.35, size = 1.6 + r() * 1.6;
  switch (fx.fx) {
    case 'drip':  vx *= 0.3; vy = 35 + r() * 45; break;
    case 'ember': vy = -(20 + r() * 35); size *= 0.8; life += 0.3; break;
    case 'fire':  vy = -(35 + r() * 55) * sp; size *= 1.3; break;
    case 'frost': vy = 10 + r() * 25; break;
    case 'storm': vx *= 4; vy *= 4; life *= 0.35; size *= 0.8; break;
    case 'blood': vx *= 0.6; vy = 50 + r() * 60; size *= 1.2; break;
    case 'void':  vx *= 0.5; vy *= 0.5; life += 0.25; break;
    case 'gold':  vy = -(10 + r() * 20); size *= 1.2; break;
    case 'prism': size *= 1.3; break;
  }
  particles.push({ x, y, vx, vy, color: c, life, size });
}
// Слой оружия одного персонажа. x, y, dw, dh — где и каким размером стоит
// кадр тела; fi — его кадр; own — свои листы грузятся в полный размер.
// wx, wy — сдвиг в мир (кадр чужого игрока стоит в его контейнере).
function _wlDt(h, ts) {
  const d = h.ts ? Math.min(0.05, Math.max(0, (ts - h.ts) / 1000)) : 0;
  h.ts = ts;
  return d;
}
function _wlDraw(h, p, skinKey, animKey, fi, x, y, dw, dh, ts, dt, own, wx = 0, wy = 0) {
  const wl = typeof weaponLayerKeyOf === 'function' ? weaponLayerKeyOf(p, skinKey) : null;
  let tex = null;
  if (wl) {
    const arr = _playerTextures(wl, animKey);
    if (arr) { tex = arr[Math.min(fi, arr.length - 1)]; _seen('p|' + wl + '|' + animKey); }
    else if (own && typeof _loadOneSheet === 'function') _loadOneSheet(spriteCache, wl, SPRITE_DEF[wl], animKey);
    else if (typeof loadSpriteSheet === 'function') loadSpriteSheet(wl, animKey);
  }
  if (!tex) { _wlHide(h); return; }
  _setTexSize(h.wep, tex, dw, dh);
  h.wep.x = x; h.wep.y = y; h.wep.visible = true;
  const fx = p.wskinFx && typeof wskinById === 'function' ? wskinById(p.wskinFx) : null;
  if (!fx) { h.wep.tint = 0xffffff; for (const g of h.glow) g.visible = false; return; }
  const t = ts / 1000;
  const col = _wlColorNow(fx, t, false);
  h.wep.tint = fx.fx === 'void' ? 0x7a4aa8 : _wlMix(0xffffff, col, 0.45);
  const o = Math.max(1, dw / 80), a = 0.42 + 0.18 * Math.sin(t * 5);
  const offs = [[-o, 0], [o, 0], [0, -o], [0, o]];
  for (let i = 0; i < 4; i++) {
    const g = h.glow[i];
    _setTexSize(g, tex, dw, dh);
    g.x = x + offs[i][0]; g.y = y + offs[i][1];
    g.tint = col; g.alpha = a; g.visible = true;
  }
  // Частицы от острия — только когда кадр на экране и частиц не через край.
  if (!dt || particles.length > 90) return;
  const ad = SPRITE_DEF[wl].anims[animKey];
  const tips = typeof weaponTipsOf === 'function' ? weaponTipsOf(SPRITE_DEF[wl].wlayer) : null;
  const pt = tips && ad && tips[ad.tips] && tips[ad.tips][fi];
  if (!pt) return;
  const atk = !animKey.endsWith('-idle') && !animKey.endsWith('-run');
  const rate = (atk ? 40 : 9) * dt;
  for (let n = rate; n > 0; n--) {
    if (n < 1 && Math.random() > n) break;
    _wskinParticle(fx, wx + x + pt[0] / 128 * dw, wy + y + pt[1] / 128 * dh, t, atk);
  }
}

function _getOtherPlayer(sid) {
  if (_otherPool.has(sid)) return _otherPool.get(sid);
  const ct   = new PIXI.Container();
  const aura = new PIXI.Graphics();
  const spr  = new PIXI.Sprite(PIXI.Texture.WHITE);
  spr.visible = false;
  const gfx = new PIXI.Graphics();
  const sfx = new PIXI.Graphics();
  const wl  = _wlMake();
  ct.addChild(aura, spr, ...wl.list, gfx, sfx);
  _otherPCt.addChild(ct);
  const obj = { ct, spr, gfx, aura, sfx, wl };
  _otherPool.set(sid, obj);
  return obj;
}

let _otherVisGen = 0;
function _updateOtherPlayers(pulse, ts) {
  const gen = ++_otherVisGen;
  // Перф-режим (Профиль → Звук): рисуем не всех, а только ближайших —
  // см. visibleOtherPlayerIds (js/state.js). null значит «без ограничения».
  const _visIds = visibleOtherPlayerIds();
  otherPlayers.forEach((p, pid) => {
    if (_visIds && !_visIds.has(pid)) return;
    if (p.x == null || isNaN(p.x) || !_isOnScreen(p.x, p.y)) return;
    const obj = _getOtherPlayer(pid);
    obj._visGen = gen;
    const { ct, spr, gfx, aura } = obj;
    ct.visible = true;
    ct.x = p.x; ct.y = p.y;

    // Rating-leader / VIP aura. Animated, so unlike the gfx layer below it
    // can't sit behind the needsRedraw guard. Drawn in container-local
    // space, hence 0,0.
    const auraKind = auraKindFor(p.username);
    if (auraKind) {
      aura.clear();
      _drawAura(aura, 0, 0, ts, auraKind);
      aura.visible = true;
    } else if (obj._auraKind) {
      aura.clear();
      aura.visible = false;
    }
    obj._auraKind = auraKind;

    const isSelected = pid === targetId && targetIsPlayer;
    const swinging = (p.atkAnimTimer || 0) > 0;

    // Sprite — always updated, the texture/frame changes with the walk/idle
    // animation every frame regardless of whether the Graphics layer redraws.
    const want     = getOtherPlayerAnimKey(p);
    // Скин: его листы, а пока они грузятся — листы класса (чтобы игрок не
    // пропадал с экрана на время загрузки).
    const _ld      = typeof loadSpriteSheet === 'function' ? loadSpriteSheet : null;
    let   _sk      = spriteKeyOf(p);
    let   got      = p.type ? _fallbackTextures(_playerTextures, _ld, _sk, want) : null;
    if (!got && _sk !== p.type && p.type) {
      _sk = p.type;
      got = _fallbackTextures(_playerTextures, _ld, _sk, SPRITE_DEF[_sk] && SPRITE_DEF[_sk].anims[want] ? want : 'front-idle');
    }
    const key      = got ? got.key : want;
    const textures = got && got.tex;
    if (got) _seen('p|' + _sk + '|' + key);
    const def      = SPRITE_DEF[_sk];
    let usedSprite = false;
    if (textures && def) {
      const ad = def.anims[key];
      const fi = Math.min(Math.floor(p.animFrame || 0), (ad?.n || 1) - 1);
      const cache = spriteCache[_sk];
      const img   = cache?.[key];
      const fw    = img?.frameW || def.frameW || 64;
      const fh    = img?.frameH || def.frameH || 64;
      const dh = _PLAYER_DISPLAY_H * (def.dispScale || 1), dw = dh * fw / fh;
      _setTexSize(spr, textures[fi] || PIXI.Texture.WHITE, dw, dh);
      const _lg = _lungeOffset(p);
      spr.x = -dw / 2 + _lg.x; spr.y = -dh * 0.62 + _lg.y;
      spr.visible = true;
      usedSprite = true;
      // Оружие скина — с тем же кадром; частицы — в мировых координатах.
      _wlDraw(obj.wl, p, _sk, key, fi, spr.x, spr.y, dw, dh, ts, _wlDt(obj.wl, ts), false, p.x, p.y);
    } else {
      spr.visible = false;
      _wlHide(obj.wl);
    }

    // Read every frame by the 2D name/clan overlay — cheap, independent of gfx.
    // -39 was tuned against dispScale 1.5, which every class shared until
    // Rune Fighter/Assassin needed a bigger one (js/sprites.js) to read at
    // the same on-screen size as everyone else — a taller sprite pushes the
    // head further up, so the bar/name has to follow or it ends up sitting
    // low against the chest instead of clear above the head. Scaling by the
    // SAME ratio the sprite itself grew by keeps every other class's tuning
    // exactly as it was (dispScale 1.5 → ratio 1 → unchanged).
    const barTop = usedSprite ? -39 * ((def.dispScale || 1.5) / 1.5) : -20;
    p._nameBarTop = barTop;

    const slowed  = (p.slowTimer||0) > 0;
    const stunned = (p.stunTimer||0) > 0;
    const hp = p.hp || 0, maxHp = p.maxHp || 1;
    _statusFxFor(obj, '_sfx', obj.sfx, 0, 0, barTop + 12, 18, 16,
      { stun: stunned && hp > 0, root: slowed && hp > 0 }, 1 / 60, performance.now() / 1000);

    // Selection ring pulses continuously while active, so it forces a redraw
    // every frame it's on. Everything else (swing arc, HP bar, status tints,
    // fallback circle) is state-driven, not animated — skip the Graphics
    // rebuild (CPU tessellation + GPU buffer upload) unless the underlying
    // state actually changed. Previously this ran unconditionally for every
    // visible other player every frame, a cost that scaled with player count
    // (raids, crowded floors) even while everyone stood still.
    const needsRedraw = isSelected ||
      obj._gfxSelected   !== isSelected ||
      obj._gfxSwinging   !== swinging ||
      obj._gfxUsedSprite !== usedSprite ||
      obj._gfxSlowed      !== slowed ||
      obj._gfxStunned      !== stunned ||
      obj._gfxHp             !== hp ||
      obj._gfxMaxHp            !== maxHp;

    if (!needsRedraw) return;

    gfx.clear();
    obj._gfxSelected = isSelected;

    if (isSelected) {
      gfx.lineStyle(2.5, 0xff5050, 0.65 + 0.35 * pulse);
      gfx.drawCircle(0, 0, 22 + pulse * 3);
      gfx.lineStyle(0);
    }

    if (swinging) {
      const [sdx, sdy] = _dirVecFromFacing(p.facing || 'front');
      const sa = Math.atan2(sdy, sdx);
      gfx.lineStyle(2.5, 0xc8dcff, 0.65);
      gfx.arc(0, 0, 30, sa - 0.65, sa + 0.65);
      gfx.lineStyle(0);
    }

    if (!usedSprite) {
      const fc = parseInt((CHAR_DEF[p.type]?.color || '#aaaaaa').replace('#',''), 16);
      gfx.beginFill(fc); gfx.drawCircle(0, 0, 14); gfx.endFill();
    }

    // (Стан и замедление — эффектами _drawStatusFx, слой sfx.)

    const bw = 38, bh = 4;
    gfx.beginFill(0x330000); gfx.drawRect(-bw/2, barTop, bw, bh); gfx.endFill();
    gfx.beginFill(0x22dd22); gfx.drawRect(-bw/2, barTop, bw * Math.max(0, hp/maxHp), bh); gfx.endFill();

    obj._gfxSwinging    = swinging;
    obj._gfxUsedSprite  = usedSprite;
    obj._gfxSlowed       = slowed;
    obj._gfxStunned       = stunned;
    obj._gfxHp              = hp;
    obj._gfxMaxHp             = maxHp;
  });
  _otherPool.forEach(obj => { if (obj._visGen !== gen) obj.ct.visible = false; });
}

// ── player ────────────────────────────────────────────────

function _initPlayer() {
  if (_plSpr) return;
  _plSpr = new PIXI.Sprite(PIXI.Texture.WHITE);
  _plSpr.visible = false;
  _plGfx  = new PIXI.Graphics();
  _plAura = new PIXI.Graphics();
  _plSfx  = new PIXI.Graphics();
  _plWl   = _wlMake();
  // Under the sprite, same as other players' aura layer.
  _playerCt.addChild(_plAura, _plSpr, ..._plWl.list, _plGfx, _plSfx);
}

function _updatePlayer(dt, ts) {
  _initPlayer();
  if (!player || (state !== 'playing' && state !== 'dead')) {
    _playerCt.visible = false;
    return;
  }
  _playerCt.visible = true;
  _playerCt.alpha   = invisTimer > 0 ? 0.35 : 1;
  _plGfx.clear();
  // Свои статусы: стан, удержание (замедление навыком), мороз от ударов
  // Танка/Рыцаря Смерти (atkSlowTimer, js/network.js pvpPlayerCC).
  _statusFxFor(_plSfxState, '_sfx', _plSfx, player.x, player.y, -30, 18, 16, {
    stun: (player.stunTimer || 0) > 0 && player.hp > 0,
    root: (player.slowTimer || 0) > 0 && player.hp > 0,
    frost: (player.atkSlowTimer || 0) > 0 && player.hp > 0,
  }, dt, performance.now() / 1000);

  // The leader sees their own aura too. netUsername is this client's own name,
  // the same value the rating table matches on.
  _plAura.clear();
  const _selfAura = auraKindFor(typeof netUsername !== 'undefined' ? netUsername : null);
  _plAura.visible = !!_selfAura;
  if (_selfAura) _drawAura(_plAura, player.x, player.y, ts, _selfAura);

  // Нужный лист ещё не готов (догружается) — та же сторона в стойке, потом
  // стойка спереди, потом листы класса вместо скина: персонаж не должен
  // превращаться в кружок ни на кадр. Недостающий лист заказывается в полном
  // размере, как и весь свой набор.
  const want     = getSpriteAnimKey(player);
  const _ownLd   = (id, k) => { if (typeof _loadOneSheet === 'function') _loadOneSheet(spriteCache, id, SPRITE_DEF[id], k); };
  let   _psk     = spriteKeyOf(player);
  let   _pgot    = _fallbackTextures(_playerTextures, _ownLd, _psk, want);
  if (!_pgot && _psk !== player.type && player.type) {
    _psk = player.type;
    _pgot = _fallbackTextures(_playerTextures, _ownLd, _psk, SPRITE_DEF[_psk] && SPRITE_DEF[_psk].anims[want] ? want : 'front-idle');
  }
  const key      = _pgot ? _pgot.key : want;
  const textures = _pgot && _pgot.tex;
  const def      = SPRITE_DEF[_psk];
  let usedSprite = false;
  if (textures && def) {
    const ad = def.anims[key];
    const fi = Math.min(Math.floor(player.animFrame), (ad?.n || 1) - 1);
    const cache = spriteCache[_psk];
    const img   = cache?.[key];
    const fw    = img?.frameW || def.frameW || 64;
    const fh    = img?.frameH || def.frameH || 64;
    const dh = _PLAYER_DISPLAY_H * (def.dispScale || 1), dw = dh * fw / fh;
    _setTexSize(_plSpr, textures[fi] || PIXI.Texture.WHITE, dw, dh);
    const _lg = _lungeOffset(player);
    _plSpr.x = player.x - dw / 2 + _lg.x;
    _plSpr.y = player.y - dh * 0.62 + _lg.y;
    _plSpr.tint    = locFxTint((player.hurtTimer > 0) ? 0xff4444 : 0xffffff);
    _plSpr.visible = true;
    usedSprite = true;
    _wlDraw(_plWl, player, _psk, key, fi, _plSpr.x, _plSpr.y, dw, dh, ts, dt, true);
  } else {
    _plSpr.visible = false;
    _wlHide(_plWl);
    const hurt = player.hurtTimer > 0;
    const fc   = parseInt((player.charDef?.color || '#888888').replace('#',''), 16);
    _plGfx.beginFill(hurt ? 0xff4444 : fc);
    _plGfx.drawCircle(player.x, player.y, 14);
    _plGfx.endFill();
    _plGfx.lineStyle(2, 0xffffff, 0.4);
    _plGfx.drawCircle(player.x, player.y, 14);
    _plGfx.lineStyle(0);
  }

  // Swing arc
  if (swingTimer > 0) {
    _plGfx.lineStyle(3, 0xc8dcff, 0.75);
    _plGfx.arc(player.x, player.y, 34, swingAngle - 0.7, swingAngle + 0.7);
    _plGfx.lineStyle(0);
  }

  // HP bar. Same dispScale-proportional offset as the other-players block
  // above (see its comment) — stored in _lastPlayerBarTop so
  // _drawPlayerNameOnUI (js/game.js) positions this player's OWN name the
  // same way _nameBarTop already does for everyone else's.
  const barOffset = usedSprite ? -39 * ((def.dispScale || 1.5) / 1.5) : -28;
  _lastPlayerBarTop = barOffset;
  const barTop = player.y + barOffset;
  const bw = 44, bh = 4, bx = player.x - bw / 2;
  const hpPct = Math.max(0, Math.min(1, player.hp / player.maxHp));
  _plGfx.beginFill(0x1e0000, 0.75); _plGfx.drawRect(bx, barTop, bw, bh); _plGfx.endFill();
  if (hpPct > 0) {
    const bc = hpPct > 0.5 ? 0x2ecc71 : hpPct > 0.25 ? 0xf39c12 : 0xe74c3c;
    _plGfx.beginFill(bc); _plGfx.drawRect(bx, barTop, bw * hpPct, bh); _plGfx.endFill();
  }
}

// ── equipped pets ─────────────────────────────────────────
// Every player's pet is drawn, not just the local one: pet ids arrive via
// the 'playerPets'/'playerPet' events (see js/network.js) and ride on the
// otherPlayers entries. Each pet trails a point behind its owner rather than
// sitting glued to them, so it visibly follows instead of teleporting.
function _dirVecFromFacing(facing) {
  const idx = FACING8_DIRS.indexOf(facing);
  if (idx < 0) return [0, 1]; // default: front
  const rad = idx * 45 * Math.PI / 180;
  return [Math.cos(rad), Math.sin(rad)];
}
function _petFacing4(nx, ny) {
  return Math.abs(nx) > Math.abs(ny) ? (nx > 0 ? 'right' : 'left') : (ny > 0 ? 'front' : 'back');
}
const _PET_TRAIL_OFFSET = 24;  // world px behind the owner the pet trails at
const _PET_SNAP_DIST    = 260; // floor change / respawn — snap instead of visibly sliding across the map
const _PET_DISPLAY_SCALE = 0.5; // fraction of the player's own sprite height (was 1/3, ×1.5)
// Chase cap for OTHER players' pets. The local pet uses its owner's real
// player.speed, but remote players don't report their speed — this just has to be
// at least the fastest class (ranger, 175) plus move-speed passives so a pet
// never visibly lags behind its owner; the trailing offset above, not this,
// is what produces the follow look.
const _PET_REMOTE_SPEED = 260;

// One pooled {ct, spr, gfx} + trailing sim state per pet owner, keyed by
// socket id ('self' for the local player).
const _petPool = new Map();

function _getPetObj(key) {
  let obj = _petPool.get(key);
  if (obj) return obj;
  const ct  = new PIXI.Container();
  const gfx = new PIXI.Graphics();
  const spr = new PIXI.Sprite(PIXI.Texture.WHITE);
  spr.visible = false;
  ct.addChild(gfx, spr);
  _petCt.addChild(ct);
  obj = { ct, gfx, spr, st: null };
  _petPool.set(key, obj);
  return obj;
}

function pixiRemovePet(key) {
  const obj = _petPool.get(key);
  if (!obj) return;
  obj.ct.destroy({ children: true });
  _petPool.delete(key);
}

// Advances one pet's trailing position/facing toward a point behind its
// owner, then draws it. ownerX/ownerY/ownerFacing describe the owner this
// frame; speed caps how fast the pet may close the gap.
function _updateOnePet(key, petId, ownerX, ownerY, ownerFacing, speed, dt) {
  const obj = _getPetObj(key);
  obj._visGen = _petVisGen;

  const [fx, fy] = _dirVecFromFacing(ownerFacing);
  const targetX = ownerX - fx * _PET_TRAIL_OFFSET;
  const targetY = ownerY - fy * _PET_TRAIL_OFFSET;

  if (!obj.st) obj.st = { x: targetX, y: targetY, facing: 'front', moving: false };
  const st = obj.st;

  const dx = targetX - st.x, dy = targetY - st.y;
  const dist = Math.hypot(dx, dy);
  if (dist > _PET_SNAP_DIST) {
    st.x = targetX; st.y = targetY;
    st.moving = false;
  } else if (dist > 0.5) {
    const step = Math.min(dist, (speed || 0) * dt);
    st.x += (dx / dist) * step;
    st.y += (dy / dist) * step;
    st.moving = step > 0.05;
    if (st.moving) st.facing = _petFacing4(dx / dist, dy / dist);
  } else {
    st.moving = false;
  }

  obj.ct.visible = true;
  obj.gfx.clear();
  obj.gfx.beginFill(0x000000, 0.25);
  obj.gfx.drawEllipse(st.x, st.y + 3, 9, 3.5);
  obj.gfx.endFill();

  const def = PET_SPRITE_DEF[petId];
  const want = `${st.facing}-${st.moving ? 'run' : 'idle'}`;
  const got = _fallbackTextures(_petTextures,
    typeof loadPetSheet === 'function' ? loadPetSheet : null, petId, want);
  const animKey = got ? got.key : want;
  const textures = got && got.tex;
  if (got) _seen('pet|' + petId + '|' + animKey);
  if (textures && def) {
    const ad = def.anims[animKey];
    if (st._animKey !== animKey) { st._animKey = animKey; st._animFrame = 0; st._animTimer = 0; }
    st._animTimer += dt;
    const fstep = 1 / ad.fps;
    while (st._animTimer >= fstep) {
      st._animTimer -= fstep;
      st._animFrame = ad.loop ? (st._animFrame + 1) % ad.n : Math.min(ad.n - 1, st._animFrame + 1);
    }
    const cache = petSpriteCache[petId];
    const img   = cache && cache[animKey];
    const fw    = img?.frameW || def.frameW;
    const fh    = img?.frameH || def.frameH;
    const dh = _PLAYER_DISPLAY_H * _PET_DISPLAY_SCALE, dw = dh * fw / fh;
    _setTexSize(obj.spr, textures[st._animFrame] || PIXI.Texture.WHITE, dw, dh);
    obj.spr.x = st.x - dw / 2;
    obj.spr.y = st.y - dh * (def.anchorY != null ? def.anchorY : 0.7);
    obj.spr.visible = true;
  } else {
    obj.spr.visible = false;
  }
}

let _petVisGen = 0;
function _updatePets(dt) {
  if (!_petCt) return;
  const gen = ++_petVisGen;

  if (player && (state === 'playing' || state === 'dead')) {
    const petItem = player.equipment ? player.equipment.pet : null;
    if (petItem && petItem.id) {
      if (_petLoadedFor !== petItem.id) {
        _petLoadedFor = petItem.id;
        if (typeof loadPetSprites === 'function') loadPetSprites(petItem.id);
      }
      _updateOnePet('self', petItem.id, player.x, player.y, player.facing, player.speed, dt);
    }
  }

  // Other players — only the ones actually on screen, matching the same AOI
  // sweep _updateOtherPlayers does, so an off-screen pet costs nothing. Same
  // perf-mode cap as _updateOtherPlayers too: a pet trailing a player this
  // mode already hides has nothing to trail.
  const _visIds = visibleOtherPlayerIds();
  otherPlayers.forEach((p, pid) => {
    if (_visIds && !_visIds.has(pid)) return;
    const petId = otherPets.get(pid);
    if (!petId || p.x == null || isNaN(p.x) || !_isOnScreen(p.x, p.y)) return;
    _updateOnePet(pid, petId, p.x, p.y, p.facing || 'front', _PET_REMOTE_SPEED, dt);
  });

  // Anything not touched this frame (owner gone, off screen, pet unequipped)
  // is hidden — and its trailing state dropped, so it doesn't slide across
  // the map from a stale position when it comes back.
  _petPool.forEach((obj, key) => {
    if (obj._visGen === gen) return;
    if (obj.ct.visible) { obj.ct.visible = false; obj.spr.visible = false; obj.gfx.clear(); }
    obj.st = null;
  });
}

// ── помощник ──────────────────────────────────────────────
// Летит у плеча хозяина, чуть позади по ходу движения, и покачивается.
// Сам кадр рисует helperDrawFrame (js/helpers.js) на маленький холст, а холст
// уходит в PIXI текстурой — так один рисовальщик служит и окну, и миру.
// Перерисовка — не чаще 30 раз в секунду: глаз разницы не видит, а загрузка
// текстуры в видеокарту — самое дорогое в этом слое.
const _HELPER_CV_PX = 160;          // сторона холста, пикселей
const _HELPER_DISPLAY = 78;         // сторона спрайта в мире (рисунок занимает середину)
let _helperObj = null;

function _helperObjFor() {
  if (_helperObj && _helperObj.ct === _helperCt) return _helperObj;
  if (!_helperCt || !_helperGroundCt) return null;
  const cv = document.createElement('canvas');
  cv.width = cv.height = _HELPER_CV_PX;
  const tex = PIXI.Texture.from(cv);
  const spr = new PIXI.Sprite(tex);
  spr.anchor.set(0.5);
  const top = new PIXI.Graphics();
  top.blendMode = PIXI.BLEND_MODES.ADD;
  const ground = new PIXI.Graphics();
  ground.blendMode = PIXI.BLEND_MODES.ADD;
  _helperCt.addChild(top, spr);
  _helperGroundCt.addChild(ground);
  _helperObj = { ct: _helperCt, cv, ctx: cv.getContext('2d'), tex, spr, top, ground, st: null, drawAcc: 1, id: null };
  return _helperObj;
}

function _updateHelperLayer(dt, ts) {
  const def = (typeof helperActiveDef === 'function') ? helperActiveDef() : null;
  const on = def && player && (state === 'playing' || state === 'dead') && player.x != null && !isNaN(player.x);
  if (!on) {
    if (_helperObj) { _helperObj.spr.visible = false; _helperObj.top.clear(); _helperObj.ground.clear(); _helperObj.st = null; }
    return;
  }
  const obj = _helperObjFor();
  if (!obj) return;
  if (obj.id !== def.id) { obj.id = def.id; obj.drawAcc = 1; if (typeof helperFxReset === 'function') helperFxReset(); }

  const [fx, fy] = _dirVecFromFacing(player.facing);
  const side = fx < -0.3 ? 1 : -1;  // с той стороны, куда игрок НЕ смотрит
  const tx = player.x - fx * 14 + side * 26;
  const ty = player.y - fy * 8 - 62;
  if (!obj.st || Math.hypot(tx - obj.st.x, ty - obj.st.y) > _PET_SNAP_DIST) obj.st = { x: tx, y: ty, vx: 0, vy: 0 };
  // Пружина с критическим затуханием: помощник плавно разгоняется и плавно
  // тормозит, без рывка, когда хозяин повернулся и точка у плеча
  // перескочила на другую сторону. Шаг дробим — на просадке кадров
  // пружина не раскачивается.
  const W = 5.5;
  let rest = Math.min(dt, 0.1);
  while (rest > 0) {
    const h = Math.min(rest, 1 / 120); rest -= h;
    obj.st.vx += ((tx - obj.st.x) * W * W - 2 * W * obj.st.vx) * h;
    obj.st.vy += ((ty - obj.st.y) * W * W - 2 * W * obj.st.vy) * h;
    obj.st.x += obj.st.vx * h;
    obj.st.y += obj.st.vy * h;
  }

  // Поворот — через промежуточные направления, как у игрока (smoothFacing8,
  // js/utils.js), только медленнее; угол дробный — соседние
  // направления в листе перетекают друг в друга.
  const want = Math.max(0, FACING8_DIRS.indexOf(player.facing || 'front')) * Math.PI / 4;
  if (obj.faceAng == null) obj.faceAng = want;
  let dAng = want - obj.faceAng;
  while (dAng > Math.PI) dAng -= 2 * Math.PI;
  while (dAng < -Math.PI) dAng += 2 * Math.PI;
  const turn = 7 * Math.min(dt, 0.1);   // рад/с; у игрока — 13
  obj.faceAng += Math.abs(dAng) < turn ? dAng : Math.sign(dAng) * turn;
  const dir = obj.faceAng / (Math.PI / 4);

  // Помощник с листом — каждый кадр (там только drawImage), нарисованный
  // кодом — не чаще 30 раз в секунду, как раньше.
  const hasSheet = typeof _hlpSheet === 'function' && !!_hlpSheet(def.id);
  obj.drawAcc += dt;
  if (hasSheet || obj.drawAcc >= 1 / 30) {
    obj.drawAcc = 0;
    helperDrawFrame(obj.ctx, def, ts / 1000, _HELPER_CV_PX, { dir });
    obj.tex.baseTexture.update();
  }
  obj.spr.visible = true;
  obj.spr.width = obj.spr.height = _HELPER_DISPLAY;
  obj.spr.x = obj.st.x;
  obj.spr.y = obj.st.y;
  helperFxTick(obj.ground, obj.top, def, player, obj.st.x, obj.st.y, dt, ts);
}

// ── main render entry ─────────────────────────────────────

// Every layer, run so that one of them failing costs only itself.
//
// This used to be a straight sequence of calls, so the first one to throw took
// the entire world with it — including renderer.render() at the end, which is
// why a player saw a black screen rather than a world missing one thing. The
// tile layer is the one that matters here: it runs first, and a failure in it
// meant nothing at all was drawn.
//
// Each failure is reported ONCE per layer per session, with the real message
// and stack. Silence is the thing being fixed; a swallowed exception that
// nobody hears about would be the same bug wearing a different coat.
//
// Note what is and is NOT latched here, because it has been misread as the
// cause of a blank floor: the layer is never disabled. It is re-run every
// frame, forever, and only the REPORT is once — so a tile pass that throws on
// every frame looks, from the outside, exactly like one that quietly drew
// nothing, and says so exactly once at the very start of the session. That is
// why the count and the message are kept: the blank-world diagnostic in
// js/game.js reads them, and "слои tiles x41000" is the difference between a
// pass that is failing and a pass that is finding nothing to do.
const _layerFaults = new Map();   // layer name -> { n, msg }
function _layer(name, fn) {
  try { fn(); } catch (err) {
    const seen = _layerFaults.get(name);
    if (seen) { seen.n++; return; }
    _layerFaults.set(name, { n: 1, msg: (err && err.message) || String(err) });
    console.error('[pixi] слой "' + name + '" упал:', err);
    if (typeof window.__reportClientError === 'function') {
      window.__reportClientError('layer-' + name, err && err.message, err && err.stack);
    }
  }
}
// Empty string when every layer is fine, so the caller can print "ок".
function pixiLayerFaults() {
  if (!_layerFaults.size) return '';
  const out = [];
  _layerFaults.forEach((f, name) => out.push(name + ' x' + f.n + ': ' + String(f.msg).slice(0, 60)));
  return out.join('; ');
}

// Both fault records — the layer faults above and the chunk-build latch by
// _updateTiles — exist so a failure is reported once instead of sixty times a
// second, and nothing ever cleared either of them. That is right while the
// failure persists and wrong the moment something has actually been done
// about it: after the renderer is rebuilt every one of those faults describes
// a context that no longer exists, and the NEXT failure — the one that would
// say whether the rebuild helped — is silently swallowed as a repeat.
//
// Called only from the blank-world watchdog's escalation (js/game.js), which
// is the one place that changes anything about the renderer.
function pixiResetFaults() {
  _layerFaults.clear();
  _chunkBuildFailed = false;
  _chunkBuildFails = 0;
  _chunkBuildErr = '';
}

function pixiWorldRender(dt, ts, camX, camY, theme) {
  if (!_pixiApp || _ctxLost) return;
  // Stamped BEFORE the work, not after: if this frame throws halfway through,
  // the renderer is still alive and the watchdog must not mistake one bad
  // frame for a dead context.
  _pixiLastRender = ts;
  _gpuFrameStart();

  const bgCol = theme ? theme.bg : '#060610';
  if (bgCol !== _lastBgColor) {
    pixiSetBg(bgCol);
    // Тем же цветом подкрашивается и текстура за краем карты — одна серая
    // порода на все этажи читалась бы наклейкой поверх темы. Множитель
    // поднимает её над цветом очистки: тинт умножает, и в чистый цвет темы
    // текстура ушла бы обратно в плоскую темноту, ради ухода от которой она
    // и появилась.
    if (_voidSpr) _voidSpr.tint = _voidTint(bgCol);
    _lastBgColor = bgCol;
  }
  _worldCt.visible = true;
  _worldCt.x = -camX * ZOOM;
  _worldCt.y = HEADER_H - camY * ZOOM;

  const pulse    = 0.5 + 0.5 * Math.sin(ts * 0.009);
  const bossGlow = 0.6 + 0.4 * Math.sin(ts * 0.006);
  _sheetNow = ts;

  _layer('void', () => _updateVoid(camX, camY));
  _layer('tiles', () => _updateTiles(camX, camY));
  _layer('lights', () => _updateLights(ts));
  _layer('aoe', () => _updateAoeRings());
  _layer('npcs', () => _updateNpcs(dt, ts));
  _layer('drops', () => _updateDrops(ts));
  _layer('particles', () => _updateParticles());
  _layer('enemies', () => _updateEnemies(dt, pulse, bossGlow));
  _layer('others', () => _updateOtherPlayers(pulse, ts));
  _layer('projs', () => _updateProjs());
  _layer('pets', () => _updatePets(dt));
  _layer('player', () => _updatePlayer(dt, ts));
  _layer('helper', () => _updateHelperLayer(dt, ts));
  _layer('fx', () => _updateFx());
  _layer('locfx', () => locFxUpdate(ts, camX, camY));
  _layer('dark', () => _updateAbyssDark(camX, camY));
  _layer('dmg', () => _updateDmgNums());
  _layer('stickers', () => _updateStickers(camX, camY));
  _layer('sheets', () => _sweepSheets(ts));

  _pixiApp.renderer.render(_pixiApp.stage);
  _gpuDrawsSnap = _gpuDraws; _gpuVertsSnap = _gpuVerts;
}
