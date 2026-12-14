#!/usr/bin/env node
'use strict';
// ── Элитный монстр на споте ───────────────────────────────────────────────────
//
//   node dev/spot-elite-check.js
//
// Заказ: «Сделай чтоб на спотах любой монстр мог становится Элитным, у него
// здоровье х100, шанс дропа и опыта х10 шанс появления 2%».

const D = require('../shared/definitions');
const Room = require('../server/game/Room');
const { FLOOR_IDS } = require('../server/game/floors');
const { encodeGameState, decodeGameState, resetNetCodecMaps } = require('../shared/netcodec');

let pass = 0, fail = 0;
function ok(c, name, detail) {
  if (c) { pass++; console.log(`  \x1b[32mPASS\x1b[0m  ${name}`); }
  else { fail++; console.log(`  \x1b[31mFAIL\x1b[0m  ${name}${detail ? ` — ${detail}` : ''}`); }
}
const eq = (a, b, n) => ok(a === b, n, `ждали ${JSON.stringify(b)}, получили ${JSON.stringify(a)}`);
const head = s => console.log(`\n  ── ${s} ──`);
console.log('\nspot-elite-check');

head('константы');
eq(D.SPOT_ELITE_CHANCE, 0.002, 'шанс 0,2%');
eq(D.SPOT_ELITE_HP_MULT, 100, 'здоровье ×100');
eq(D.SPOT_ELITE_XP_MULT, 10, 'опыт ×10');
eq(D.SPOT_ELITE_DROP_MULT, 10, 'дроп ×10');

const sent = [];
const fakeSocket = { connected: true, volatile: { emit: (ev, b) => sent.push(b) }, emit: (ev, b) => sent.push(b) };
const io = { to: () => ({ emit: () => {} }), emit: () => {}, sockets: { sockets: { get: () => fakeSocket } } };

// Частота на всех этажах со спотами при настоящем Math.random.
head('частота');
let total = 0, elites = 0;
for (let i = 0; i < 40; i++) for (const f of [FLOOR_IDS.top, FLOOR_IDS.left, FLOOR_IDS.bottom, FLOOR_IDS.throne]) {
  const r = new Room(f, io, {}, null);
  for (const e of r.enemies) if (e.spot && !e.isBoss) { total++; if (e.spotElite) elites++; }
  r.destroy && r.destroy();
}
const rate = elites / total;
ok(rate > 0.001 && rate < 0.0035, `около 0,2% (${elites}/${total} = ${(rate * 100).toFixed(2)}%)`);

head('бросок при возрождении');
const realRandom = Math.random;
const room = new Room(FLOOR_IDS.top, io, {}, null);
const mob = room.enemies.find(e => e.spot && !e.isBoss && !e.spotElite);
const boss = room.enemies.find(e => e.isBoss);
const base = { hp: mob.maxHp, xp: mob.xp, name: mob.name, size: mob.size };
Math.random = () => 0.001;
room._rollSpotElite(mob);
if (boss) room._rollSpotElite(boss);
Math.random = realRandom;
ok(mob.spotElite, 'стал элитным');
eq(mob.maxHp, base.hp * 100, 'здоровье ×100');
eq(mob.hp, mob.maxHp, 'живой — с полным здоровьем');
eq(mob.xp, Math.round(base.xp * 10), 'опыт ×10');
ok(mob.name.startsWith('Элитный'), 'имя «Элитный …»', mob.name);
ok(mob.size > base.size, 'крупнее');
ok(!boss || !boss.spotElite, 'босс спота элитным не становится');
// повторный бросок «да» не умножает ещё раз
Math.random = () => 0.001; room._rollSpotElite(mob); Math.random = realRandom;
eq(mob.maxHp, base.hp * 100, 'множители не копятся');

// Смерть и возрождение через настоящий тик с броском «нет» (тик идёт,
// только когда на этаже кто-то есть).
room.addPlayer('p0', 'watcher', null, null, 0, '9000000');
room.setPlayerChar('p0', 'lev', null);
mob.hp = 0; mob.respawnTimer = 0.0001;
Math.random = () => 0.99;
for (let i = 0; i < 3 && mob.hp <= 0; i++) room._tick();
Math.random = realRandom;
ok(!mob.spotElite, 'после возрождения с броском «нет» — снова обычный');
eq(mob.maxHp, base.hp, 'здоровье вернулось');
eq(mob.xp, base.xp, 'опыт вернулся');
eq(mob.name, base.name, 'имя вернулось');

head('возрождение вдвое быстрее');
eq(D.SPOT_RESPAWN_S, 6, 'спот: 6 с вместо 12');
mob.hp = 0; delete mob.respawnTimer;
room._tick();
ok(mob.respawnTimer > 0 && mob.respawnTimer <= 6, 'таймер монстра спота ≤ 6 с', String(mob.respawnTimer));
mob.hp = mob.maxHp;

head('клиент узнаёт о смене');
room.addPlayer('p1', 'tester', null, null, 0, '9000001');
room.setPlayerChar('p1', 'lev', null);
const P = room.players.get('p1'); P._socket = fakeSocket;
P.x = mob.x + 300; P.y = mob.y;
for (let i = 0; i < 3; i++) room._tick();
let cast = room._tickNo + 2;
const collect = () => { cast += 2; const out = []; room._collectEnemiesFor(P, out, cast); return out; };
resetNetCodecMaps();
collect(); collect();
Math.random = () => 0.001; room._rollSpotElite(mob); Math.random = realRandom;
const list = collect();
const ent = list.find(e => e.id === mob.id);
ok(!!ent && ent.eid !== undefined, 'после смены уходит полная запись');
ok(ent && ent.elite === true && ent.maxHp === mob.maxHp, 'с флагом elite и новым здоровьем');
const dec = decodeGameState(encodeGameState(null, list, Date.now()));
const de = dec.enemies.find(e => e.id === mob.id);
ok(de && de.elite && de.maxHp === mob.maxHp, 'и переживает кодек', JSON.stringify(de && { elite: de.elite, maxHp: de.maxHp }));

head('награда за убийство');
mob.hp = 1;
const res = room.damageEnemy ? null : null;
const src = require('fs').readFileSync(require.resolve('../server/game/Room.js'), 'utf8');
eq((src.match(/spotElite: !!enemy\.spotElite/g) || []).length, 2, 'оба пути убийства несут spotElite');
const w = require('fs').readFileSync(require.resolve('../server/handlers2/world.js'), 'utf8');
ok(/result\.spotElite \? \(SPOT_ELITE_DROP_MULT/.test(w), 'rollLoot умножает шанс дропа');

// _rollMobLoot с ×10 действительно падает чаще.
const loot = require('../server/game/loot');
const mk = () => ({ items: [] });
const inv = () => ({ items: new Array(0), slots: 9999 });
let n1 = 0, n10 = 0;
for (let i = 0; i < 4000; i++) {
  n1 += (loot._rollMobLoot([], mob.eid, mob.rlvl || 1, 1) || []).length;
  n10 += (loot._rollMobLoot([], mob.eid, mob.rlvl || 1, 10) || []).length;
}
ok(n10 > n1 * 3, `дроп ×10 падает заметно чаще (${n1} → ${n10})`);
void mk; void inv; void res;

console.log(`\n  ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
