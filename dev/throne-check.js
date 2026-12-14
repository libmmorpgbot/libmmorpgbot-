#!/usr/bin/env node
'use strict';
// ── Трон LIBERTY🗽 ──────────────────────────────────────────────────────────
//
//   node dev/throne-check.js
//
// Заказ: «Удали 3 локации 60, безда и мир, перенеси монстров оттуда в новую
// локацию. Она будет называться Трон LIBERTY🗽. Сделай там монстров с 60
// локации, пусть на карте будет 3 босса со всех этих локаций и споты тоже как
// там, сделай одного Эпического босса, появляется 1 раз в неделю, с него со
// 100% шансом падает 1 случайная часть на любой класс Уникального сета, и весь
// дроп что падает с Мирового босса. Локацию сделай похожей на Подземелье».

const D = require('../shared/definitions');
const { TILE, WALL, FLOOR_ENEMIES } = D;
const { generateThrone, generateHub } = require('../server/game/dungeon');
const { FLOOR_IDS, FLOOR_REGISTRY } = require('../server/game/floors');
const { resolveFloor, STANDABLE } = require('../server/world');
const Room = require('../server/game/Room');
const elite = require('../server/game/elite');

let pass = 0, fail = 0;
function ok(c, name, detail) {
  if (c) { pass++; console.log(`  \x1b[32mPASS\x1b[0m  ${name}`); }
  else { fail++; console.log(`  \x1b[31mFAIL\x1b[0m  ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}`); }
}

console.log('\n── этажи ──');
const keys = new Set(FLOOR_REGISTRY.map(f => f.key));
ok(keys.has('throne') && FLOOR_IDS.throne === 30, 'Трон зарегистрирован (этаж 30)');
ok(!keys.has('right') && !keys.has('openWorld') && !keys.has('abyss'), 'коридора 60, Мира и Бездны больше нет');
ok(!STANDABLE.has(FLOOR_IDS.right) && !STANDABLE.has(FLOOR_IDS.openWorld) && !STANDABLE.has(FLOOR_IDS.abyss),
  'на старых этажах не стоит никто: перезашедший оттуда — в городе');
ok(resolveFloor('openWorld', { lvl: 99 }) === FLOOR_IDS.hub && resolveFloor('right', { lvl: 99 }) === FLOOR_IDS.hub,
  'старые адреса ведут в город');
const _cx = n => Object.fromEntries(D.CODEX_SETS.slice(0, n).map(st => [st.id, st.slots.map(() => true)]));
// «Убери у трона условия кодекса, только уровень оставь».
ok(D.THRONE_ENTRY_CODEX === 0, 'кодекс для Трона не нужен (порог 0)');
// Порог по уровню — уровень самых младших монстров Трона (61).
ok(D.THRONE_ENTRY_LEVEL === 61, 'порог Трона — 61 ур. (младшие монстры спотов)');
ok(resolveFloor('throne', { lvl: D.THRONE_ENTRY_LEVEL - 1, codex: _cx(D.THRONE_ENTRY_CODEX) }) === FLOOR_IDS.hub, `с ${D.THRONE_ENTRY_CODEX} наборами, но ниже ${D.THRONE_ENTRY_LEVEL} ур. не пускает`);
ok(resolveFloor('throne', { lvl: D.THRONE_ENTRY_LEVEL, codex: _cx(D.THRONE_ENTRY_CODEX) }) === FLOOR_IDS.throne, `с ${D.THRONE_ENTRY_CODEX} наборами пускает с ${D.THRONE_ENTRY_LEVEL} ур.`);
ok(resolveFloor('throne', { lvl: D.THRONE_ENTRY_LEVEL }) === FLOOR_IDS.throne, `без кодекса пускает с ${D.THRONE_ENTRY_LEVEL} ур.`);
ok(resolveFloor('throne', { lvl: D.THRONE_ENTRY_LEVEL - 1 }) === FLOOR_IDS.hub, `без кодекса ниже ${D.THRONE_ENTRY_LEVEL} ур. не пускает`);
const hub = generateHub();
ok(hub.throneEntry && hub.throneEntry.codex === D.THRONE_ENTRY_CODEX, 'в телепорте хаба есть Трон с порогом кодекса');
ok(!hub.worldEntry && !hub.abyssEntry && !hub.armEntries.some(e => e.dir === 'right'), 'Мира, Бездны и коридора 60 в телепорте нет');
ok(!elite.ELITE_FLOORS.includes(FLOOR_IDS.right), 'элитный монстр не ищет убранный коридор');

const d = generateThrone();
console.log('\n── карта ──');
ok(d.aeMap && d.aeMap.name === 'Трон LIBERTY🗽' && d.aeMap.biome === 'lair', 'название и оформление Подземелья (lair)');
const sx = Math.floor(d.spawn.x / TILE), sy = Math.floor(d.spawn.y / TILE);
const seen = Array.from({ length: d.h }, () => new Uint8Array(d.w));
const st = [[sx, sy]]; seen[sy][sx] = 1;
while (st.length) {
  const [x, y] = st.pop();
  for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
    if (nx < 0 || ny < 0 || nx >= d.w || ny >= d.h || seen[ny][nx] || d.grid[ny][nx] === WALL) continue;
    seen[ny][nx] = 1; st.push([nx, ny]);
  }
}
const at = e => [Math.floor(e.x / TILE), Math.floor(e.y / TILE)];
const walled = d.enemies.filter(e => { const [x, y] = at(e); return d.grid[y][x] === WALL; });
const locked = d.enemies.filter(e => { const [x, y] = at(e); return !seen[y][x]; });
ok(!walled.length, 'ни один монстр не стоит в стене', walled.map(e => e.id));
ok(!locked.length, 'до каждого монстра можно дойти от входа', locked.map(e => e.id));
const rp = d.returnPad;
ok(rp && seen[Math.floor(rp.y / TILE)][Math.floor(rp.x / TILE)], 'пад возврата в город достижим');

console.log('\n── монстры 60 локации ──');
const mobs = d.enemies.filter(e => !e.isBoss);
const species = new Set();
for (let i = 0; i < D.roomsInArm(4); i++) D.bandForLocalLevel(FLOOR_ENEMIES[4], i).pool.forEach(x => species.add(x));
ok(mobs.length >= 190, 'монстров почти столько же, сколько было в коридоре', mobs.length);
ok(mobs.every(e => species.has(e.eid)), 'виды — те же, что в коридоре 60 уровня');
ok(Math.min(...mobs.map(e => e.rlvl)) === 61 && Math.max(...mobs.map(e => e.rlvl)) === 77, 'уровни 61-77, как были');
ok(mobs.every(e => e.arm === 'right'), 'arm прежний (дроп и задания коридора)');
const spots = d.aeMap.spots.filter(s => !s.boss);
ok(spots.length === 12, '12 спотов (меньше, чем 20 в коридоре)', spots.length);

console.log('\n── боссы ──');
const boss = id => d.enemies.find(e => e.id === id);
const dem = boss('throne_demon'), lord = boss('world_boss'), abl = boss('abyss_boss'), epic = boss('throne_epic');
ok(dem && dem.isBoss && dem.eid === FLOOR_ENEMIES[4].boss && dem.rlvl === 78, 'босс коридора 60 уровня (78)');
ok(lord && lord.isBoss && lord.openWorld && lord.name === D.WORLD_BOSS_SPOT.bossName, 'Владыка Мира');
ok(abl && abl.isBoss && abl.abyss && abl.name === D.ABYSS_BOSS_NAME, 'Владыка Бездны');
ok(epic && epic.isBoss && epic.epicBoss && epic.openWorld && epic.name === D.THRONE_EPIC_NAME, 'эпический босс: флаги дропа Владыки Мира');
ok(epic && epic.maxHp > lord.maxHp * 10 && epic.ccImmune && epic.slam, 'эпический — сильнее всех, без контроля, с массовым ударом');
ok(new Set([dem, lord, abl, epic].map(e => e && e.arm)).size === 4, 'у каждого босса свой таймер (свой arm)');
ok(d.aeMap.spots.filter(s => s.boss).length === 4 && d.aeMap.spots.filter(s => s.boss).every(s => s.label), 'на карте подписаны 4 босса');

ok(/this\._dungeon\.throne && \(!p\._pvpZone/.test(require('fs').readFileSync(require('path').join(__dirname, '../server/game/Room.js'), 'utf8')), 'ПК на Троне включается сам');
console.log('\n── раз в неделю ──');
const t0 = Date.UTC(2026, 11, 7, 12);   // понедельник
const n1 = D.throneEpicNextSpawnAt(t0), n2 = D.throneEpicNextSpawnAt(n1 + 1000);
ok(n1 > t0 && n1 - t0 <= 7 * 864e5, 'следующее появление — в пределах недели');
ok(n2 - n1 === 7 * 864e5, 'между появлениями ровно неделя', (n2 - n1) / 864e5);

const io = { to: () => ({ emit: () => {} }), emit: () => {}, sockets: { sockets: new Map() } };
const r = new Room(FLOOR_IDS.throne, io, {}, null);
r._stopLoop();
const st2 = r.getBossStatus();
ok(['right', 'openWorld', 'abyss', 'throne'].every(a => st2[a] && st2[a].alive), 'все 4 босса в статусе боссов');
const ep = r.enemies.find(e => e.id === 'throne_epic');
ep.hp = 0;
ep._respawnAt = null; ep.respawnTimer = undefined;
const st3 = r.getBossStatus();
ok(st3.throne && !st3.throne.alive && st3.throne.respawnIn > 3600e3, 'убитый эпический — не через 1-2 часа, а по расписанию недели');

const src = require('fs').readFileSync(require('path').join(__dirname, '../server/handlers2/world.js'), 'utf8');
ok(/\|\| result\.epicBoss\) \{\s*\n\s*const pool = ITEM_DEF\.filter\(d => d\.uniqueSet\)/.test(src), 'часть уникального сета — со 100% шансом');

console.log(`\n  ${pass} пройшло, ${fail} впало\n`);
process.exit(fail ? 1 : 0);
