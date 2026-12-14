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

const [outDir, ...keys] = process.argv.slice(2);
if (!outDir) { console.error('usage: dump-maps.js <dir> [keys...]'); process.exit(1); }
fs.mkdirSync(outDir, { recursive: true });
const want = keys.length ? keys : ['left', 'top', 'bottom', 'dungeon', 'throne'];
for (const key of want) {
  const f = FLOOR_REGISTRY.find(x => x.key === key);
  if (!f) { console.error('нет этажа', key); continue; }
  const m = f.generate();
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
