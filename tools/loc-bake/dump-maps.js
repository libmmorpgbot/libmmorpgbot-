#!/usr/bin/env node
'use strict';
// ── Выгрузка карт для рендера в Blender ─────────────────────────────────────
//
//   node tools/loc-bake/dump-maps.js <папка> [ключ этажа ...]
//
// Для каждого этажа (FLOOR_REGISTRY, server/game/floors.js) пишет
// <папка>/<ключ>.json: размер, местность (коды WORLD_T по клеткам), споты,
// площадь босса, вход/возврат, ось дороги и id карты — тот же FNV-1a от RLE
// местности, по которому клиент находит рендер (js/loc-bake.js, LOC_BAKE).
// Дальше — tools/loc-bake/bake.py.

const fs = require('fs');
const path = require('path');
const { FLOOR_REGISTRY } = require('../../server/game/floors');
const { TILE } = require('../../shared/definitions');

function fnv(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

// RLE местности (_worldTerrainRle, server/game/dungeon.js): «код, длина в
// base36, точка» подряд → строки по клетке на символ.
function unRle(rle, w, h) {
  let flat = '';
  for (const part of rle.split('.')) {
    if (!part) continue;
    flat += part[0].repeat(parseInt(part.slice(1), 36));
  }
  if (flat.length !== w * h) throw new Error(`RLE: ${flat.length} клеток вместо ${w * h}`);
  const rows = [];
  for (let y = 0; y < h; y++) rows.push(flat.slice(y * w, (y + 1) * w));
  return rows;
}

// Карты без местности (только сетка стен) — id как у клиента: _locGridId,
// js/loc-bake.js (FNV по числам сетки) + «:» + оформление.
function gridId(grid, look) {
  let h = 0x811c9dc5;
  for (const row of grid) for (const v of row) h = Math.imul(h ^ v, 0x01000193);
  return 'g' + (h >>> 0).toString(16).padStart(8, '0') + ':' + look;
}

// Местность для таких карт придумывается здесь: в сетке только стены.
// Коды WORLD_T: 0 земля, 1 дорога, 2 дерево, 3 вода/лава, 4 скала, 6 площадь.
const SYNTH = {
  // Арена мирового босса (Владыка Демонов, EVENT_BOSS): зал 40×40 клеток
  // посреди скалы. Пол — плиты, в центре площадь с пентаграммой под боссом,
  // к ней дорожки с четырёх сторон; за стенами — лавовый ров и сталагмиты.
  arena(m) {
    const w = m.w, h = m.h, T = TILE;
    const g = m.grid;
    const cx = m.arena.cx / T, cy = m.arena.cy / T;
    // расстояние (в клетках) от стены до ближайшей проходимой клетки
    const dist = [];
    for (let y = 0; y < h; y++) {
      dist.push([]);
      for (let x = 0; x < w; x++) {
        if (g[y][x]) { dist[y].push(0); continue; }
        let best = 99;
        for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
          const yy = y + dy, xx = x + dx;
          if (yy >= 0 && yy < h && xx >= 0 && xx < w && g[yy][xx]) best = Math.min(best, Math.max(Math.abs(dx), Math.abs(dy)));
        }
        dist[y].push(best);
      }
    }
    let seed = 12345;
    const rnd = () => ((seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x6d2b79f5 | 0) >>> 0) / 4294967296;
    // ров неровный: где-то шире; и пара лавовых озёр в скале по углам
    const wav = (x, y) => Math.sin(x * 0.55 + Math.cos(y * 0.37) * 2) + Math.sin(y * 0.61 + Math.cos(x * 0.29) * 2);
    const lavaWide = (x, y) => wav(x, y) > -0.4;
    const pools = [[4, 5, 3.2], [55, 7, 2.6], [6, 54, 2.8], [54, 53, 3.4], [30, 4, 2.2], [4, 31, 2.0], [56, 29, 2.3], [31, 56, 2.1]];
    const lavaPool = (x, y) => pools.some(([px, py, r]) => Math.hypot(x + 0.5 - px, y + 0.5 - py) < r + 0.6 * Math.sin(x * 1.3 + y));
    const terrain = [];
    for (let y = 0; y < h; y++) {
      let row = '';
      for (let x = 0; x < w; x++) {
        const px = x + 0.5, py = y + 0.5;
        const d = dist[y][x];
        let c = '0';
        if (g[y][x]) {
          const r = Math.hypot(px - cx, py - cy);
          if (r < 9.5) c = '6';
          else if ((Math.abs(px - cx) < 1.6 || Math.abs(py - cy) < 1.6)) c = '1';
        } else if (d === 2 || (d === 3 && lavaWide(x, y)) || lavaPool(x, y)) c = '3';
        else if (d >= 4 && d <= 8 && rnd() < 0.3) c = '2';
        else c = '4';
        row += c;
      }
      terrain.push(row);
    }
    const P = v => v / T;
    // огни по краю зала — жаровни в углах и посередине сторон
    const x0 = 10.6, x1 = 49.4, y0 = 10.6, y1 = 49.4;
    const fires = [[x0, y0], [x1, y0], [x0, y1], [x1, y1], [cx, y0], [cx, y1], [x1, cy]].map(([x, y]) => [x, y, 1]);
    return {
      key: 'arena', id: gridId(g, m.aeEvent), w, h, tile: T, biome: 'lair', name: 'Арена мирового босса',
      terrain, grid: g.map(r => r.join('')),
      spots: [{ id: 'boss', x: cx, y: cy, r: 7, boss: true, req: 0, door: null, gateR: 0 }],
      spawn: { x: P(m.spawn.x), y: P(m.spawn.y) },
      returnPad: m.returnPad ? { x: P(m.returnPad.x), y: P(m.returnPad.y) } : null,
      spine: null, throne: false, dungeonZone: null, fires,
    };
  },
};

const [outDir, ...keys] = process.argv.slice(2);
if (!outDir) { console.error('usage: dump-maps.js <dir> [keys...]'); process.exit(1); }
fs.mkdirSync(outDir, { recursive: true });
const want = keys.length ? keys : ['left', 'top', 'bottom', 'dungeon', 'throne'];
for (const key of want) {
  const f = FLOOR_REGISTRY.find(x => x.key === key);
  if (!f) { console.error('нет этажа', key); continue; }
  const m = f.generate();
  if (SYNTH[key]) {
    const out = SYNTH[key](m);
    fs.writeFileSync(path.join(outDir, key + '.json'), JSON.stringify(out));
    console.log(key, out.id, out.w + 'x' + out.h, 'spots', out.spots.length);
    continue;
  }
  const A = m.aeMap;
  if (!A || !A.terrain) { console.error(key, ': нет aeMap.terrain'); continue; }
  const out = {
    key, id: fnv(A.terrain), w: m.w, h: m.h, tile: TILE, biome: A.biome, name: A.name,
    terrain: unRle(A.terrain, m.w, m.h),
    grid: m.grid.map(r => r.join('')),
    spots: (A.spots || []).map(s => ({ id: s.id, x: s.x / TILE, y: s.y / TILE, r: s.r / TILE, boss: !!s.boss,
      req: s.req || 0, door: s.door ? { x: s.door.x / TILE, y: s.door.y / TILE } : null, gateR: s.gateR ? s.gateR / TILE : 0 })),
    spawn: { x: m.spawn.x / TILE, y: m.spawn.y / TILE },
    returnPad: m.returnPad ? { x: m.returnPad.x / TILE, y: m.returnPad.y / TILE } : null,
    spine: A.spine ? { x: A.spine.x / TILE, y0: A.spine.y0 / TILE, y1: A.spine.y1 / TILE } : null,
    throne: !!m.throne, dungeonZone: m.dungeonZone || null,
  };
  fs.writeFileSync(path.join(outDir, key + '.json'), JSON.stringify(out));
  console.log(key, out.id, out.w + 'x' + out.h, 'spots', out.spots.length);
}
