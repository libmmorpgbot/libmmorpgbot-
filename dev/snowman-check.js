#!/usr/bin/env node
'use strict';
// ── Снеговик (событие «Мороз») ─────────────────────────────────────────────
//
//   node dev/snowman-check.js
//
// Заказ: «снеговики на карте, это элитные монстры, появляются каждый час,
// здоровье 1000, по нему фиксированный урон 1, каждый кто ударил хотя бы раз
// получает 1 льдинку, а добивший 5 штук; рейтинг мороза».
//
// Без базы: комнаты настоящие, льдинки (repos/frost.js) не трогаются —
// проверяется то, что комната отдаёт обработчику для выдачи.

const { SNOWMAN_HP, SNOWMAN_ICE_HIT, SNOWMAN_ICE_KILL } = require('../shared/definitions');
const Room = require('../server/game/Room');
const { FLOOR_IDS } = require('../server/game/floors');
const snowman = require('../server/game/snowman');

let pass = 0, fail = 0; const failures = [];
function ok(c, name, detail) {
  if (c) { pass++; console.log(`  \x1b[32mPASS\x1b[0m  ${name}`); }
  else { fail++; failures.push(name); console.log(`  \x1b[31mFAIL\x1b[0m  ${name}${detail ? ` — ${detail}` : ''}`); }
}
const eq = (a, b, n) => ok(a === b, n, `ждали ${JSON.stringify(b)}, получили ${JSON.stringify(a)}`);
const head = s => console.log(`\n  ── ${s} ──`);

const emitted = [];
const io = { to: () => ({ emit: () => {} }), emit: (ev, m) => emitted.push([ev, m]), sockets: { sockets: new Map() } };

console.log('\nsnowman-check');

eq(SNOWMAN_HP, 1000, 'здоровье 1000');
eq(SNOWMAN_ICE_HIT, 1, 'за удар — 1 льдинка');
eq(SNOWMAN_ICE_KILL, 5, 'добившему — 5 льдинок');

const rooms = new Map();
for (const f of snowman.SNOWMAN_FLOORS) {
  const r = new Room(f, io, {}, null);
  r._stopLoop();
  rooms.set(f, r);
}
const roomOf = f => rooms.get(Number(f)) || null;

function addHero(room, sid, tg, x, y, atk = 50000) {
  room.addPlayer(sid, 'u' + tg, null, null, 0, String(tg), null);
  room.setPlayerChar(sid, 'deathknight');
  room.setPlayerStats(sid, { level: 60, atk, def: 40, maxHp: 900, critChance: 1, critPower: 3, atkSpeed: 1, hpRegen: 0, skillPct: 1 });
  room.setPlayerHp(sid, 900);
  const p = room.players.get(sid);
  p.x = x; p.y = y;
  return p;
}

// ════════════════════════════════════════════════════════════════════════════
head('появление');
for (const f of snowman.SNOWMAN_FLOORS) {
  const room = rooms.get(f);
  let died = 0;
  const e = room.spawnSnowman(() => { died++; });
  ok(!!e, `этаж ${f}: снеговик поставлен`);
  if (!e) continue;
  eq(e.hp, SNOWMAN_HP, `этаж ${f}: 1000 здоровья`);
  ok(e.snowman && e.eid === 'snowman', `этаж ${f}: помечен как снеговик`);
  ok(!e.aggro && e.atk === 0, `этаж ${f}: не нападает`);
  ok(!room.canStandAt || room.canStandAt(e.x, e.y), `этаж ${f}: стоит на полу`);
  ok(room.isSnowmanAlive(), `этаж ${f}: жив`);
  eq(room.spawnSnowman(() => {}), null, `этаж ${f}: второго, пока жив первый, не ставит`);
  ok(!room.eliteCandidates || !room.eliteCandidates(1, 9999).some(c => c.snowman),
    `этаж ${f}: не служит образцом для элитного монстра`);
  // Убираем, чтобы этаж был чист для следующих разделов. Комната тикает
  // только при игроках на этаже — ставим наблюдателя на время тика.
  e.hp = 0;
  ok(!room.isSnowmanAlive(), `этаж ${f}: с нулём здоровья уже не считается живым`);
  addHero(room, 'w' + f, 900 + f, e.x + 300, e.y);
  room._tick();
  room.removePlayer('w' + f);
  eq(died, 1, `этаж ${f}: о смерти сообщено один раз`);
  ok(!room._enemyMap.has(e.id) && !room.isSnowmanAlive(), `этаж ${f}: убран с этажа`);
}

// ════════════════════════════════════════════════════════════════════════════
head('урон и ударившие');
{
  const room = rooms.get(FLOOR_IDS.left);
  const e = room.spawnSnowman(() => {});
  addHero(room, 'a', 111, e.x + 20, e.y);
  addHero(room, 'b', 222, e.x - 20, e.y);
  addHero(room, 'c', 333, e.x, e.y + 20);
  const r1 = room.attackEnemy('a', e.id);
  ok(r1 && r1.dmg === 1 && !r1.isCrit, 'удар с атакой 50 000 и 100% крита снимает ровно 1', JSON.stringify(r1));
  eq(e.hp, SNOWMAN_HP - 1, 'здоровье 999');
  const r2 = room.attackEnemy('b', e.id);
  eq(r2 && r2.dmg, 1, 'второй игрок — тоже 1');
  eq(e.hp, SNOWMAN_HP - 2, 'здоровье 998');
  ok(room.snowmanInfo().hp === e.hp, 'snowmanInfo отдаёт текущее здоровье');
  e.hp = 1;
  const last = room.attackEnemy('c', e.id);
  ok(last && last.killed && last.snowman, 'добивающий удар убивает', JSON.stringify(last));
  eq(last && last.killerTg, '333', 'добивший — тот, кто ударил последним');
  const hs = new Set((last && last.hitters) || []);
  ok(hs.has('111') && hs.has('222') && hs.has('333') && hs.size === 3, 'в списке все трое ударивших', JSON.stringify(last && last.hitters));
  eq(last && last.snowmanId, e.id, 'id снеговика передан для журнала выдачи');
  room._tick();
  ok(!room._enemyMap.has(e.id), 'после смерти убран, а не воскрес');
  eq(room.attackEnemy('a', e.id), null, 'по мёртвому удар не проходит');
  for (const sid of ['a', 'b', 'c']) room.removePlayer(sid);
}

// ════════════════════════════════════════════════════════════════════════════
head('расписание');
{
  let clock = Date.UTC(2026, 11, 3, 10, 17, 0);
  snowman._setClock(() => clock);
  snowman.init({ io, roomOf });
  let st = snowman.publicStatus();
  eq(st.aliveFloor, null, 'после старта сервера никого нет');
  eq(st.nextAt, Date.UTC(2026, 11, 3, 11, 0, 0), 'следующий — в начале следующего часа');
  clock = Date.UTC(2026, 11, 3, 11, 0, 0);
  emitted.length = 0;
  const s1 = snowman.spawnNow();
  ok(s1 && s1.enemy, 'в 11:00 появляется');
  ok(emitted.some(([ev]) => ev === 'snowmanSpawned'), 'всем сообщено о появлении');
  st = snowman.publicStatus();
  ok(st.aliveFloor && st.hp === SNOWMAN_HP, 'статус: где стоит и сколько здоровья', JSON.stringify(st));
  eq(st.nextAt, Date.UTC(2026, 11, 3, 12, 0, 0), 'следующий срок — 12:00');
  clock = Date.UTC(2026, 11, 3, 12, 0, 0);
  eq(snowman.spawnNow(), null, 'в 12:00 прежний ещё жив — второго не ставит');
  eq(snowman.publicStatus().nextAt, Date.UTC(2026, 11, 3, 13, 0, 0), 'срок сдвинут на 13:00');
  emitted.length = 0;
  s1.enemy.hp = 0;
  const sr = rooms.get(s1.floor);
  addHero(sr, 'w', 999, s1.enemy.x + 300, s1.enemy.y);
  sr._tick();
  sr.removePlayer('w');
  ok(emitted.some(([ev, m]) => ev === 'snowmanStatus' && m.aliveFloor === null), 'смерть разослана статусом');
  clock = Date.UTC(2026, 11, 3, 13, 0, 0);
  ok(snowman.spawnNow(), 'в 13:00 появляется новый');
  snowman.stop();
  snowman._setClock(null);
}

for (const r of rooms.values()) r._stopLoop();
console.log(`\n  ${pass} passed, ${fail} failed`);
if (fail) { console.log('\n  провалено:\n' + failures.map(f => '    - ' + f).join('\n')); process.exit(1); }
process.exit(0);
