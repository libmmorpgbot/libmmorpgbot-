#!/usr/bin/env node
'use strict';
// ── Бои гильдий: равные статы и захват вышки по урону ───────────────────────
//
//   node dev/guildwar-eq-check.js
//
// Отзыв: «Бои гильдии печальное зрелище. Может стоит сделать их по аналогии
// с 30к бм. И захват вышек не по ласт удару, а по урону». Без базы: одна
// комната Войны гильдий с заглушкой io.
//   1. пока окно открыто — у всех на этаже статы Арены Хаоса, клиенту gwEq;
//      окно закрыто — свои статы;
//   2. вышку берёт клан с наибольшим уроном, а не добивший;
//   3. после захвата счёт урона начинается заново.
process.env.NODE_ENV = 'test';
const Room = require('../server/game/Room');
const { FLOOR_IDS } = require('../server/game/floors');
const { chaosStatsFor } = require('../server/game/arena3');

let pass = 0, fail = 0;
function ok(c, name, detail) {
  if (c) { pass++; console.log(`  \x1b[32mPASS\x1b[0m  ${name}`); }
  else { fail++; console.log(`  \x1b[31mFAIL\x1b[0m  ${name}${detail ? ` — ${detail}` : ''}`); }
}
const sent = [];
const io = { to: id => ({ emit: (ev, d) => sent.push({ id, ev, d }) }), emit() {}, sockets: { sockets: new Map() } };

const room = new Room(FLOOR_IDS.guildWar, io, {}, null);
let open = false;
room._gwIsOpen = () => open;
room._gwEqStats = chaosStatsFor;
const [tower] = room.spawnGuildWarTowers();

function join(sid, clan, type) {
  room.addPlayer(sid, sid, clan, 1, 0, sid, clan);
  const p = room.players.get(sid);
  p.type = type;
  room.setPlayerStats(sid, { level: 200, atk: 50000, def: 20000, maxHp: 900000, critChance: 0.5, critPower: 3, atkSpeed: 0.5 });
  p.x = tower.x + 60; p.y = tower.y; p.hp = p.maxHp;
  return p;
}

console.log('\nguildwar-eq-check\n  ── равные статы ──');
const a = join('A1', 'Alpha', 'mage');
room._tick();
ok(!a._eqLock && a.atk === 50000, 'окно закрыто — свои статы');
open = true;
room._tick();
const eq = chaosStatsFor('mage');
ok(a._eqLock && a.atk === eq.atk && a.maxHp === eq.maxHp, `окно открыто — статы Арены Хаоса (atk ${a.atk}, hp ${a.maxHp})`);
ok(a.hp === room._maxHpOf(a), 'и полное здоровье');
const msg = sent.find(m => m.id === 'A1' && m.ev === 'gwEq');
ok(msg && msg.d.eq.atk === eq.atk && msg.d.eq.bm === 30000, 'клиенту ушёл gwEq');
room.setPlayerStats('A1', { level: 200, atk: 99999, def: 1, maxHp: 1, critChance: 0, critPower: 1, atkSpeed: 1 });
ok(a.atk === eq.atk, 'сессия не может вернуть настоящие статы, пока на этаже');

console.log('  ── захват по урону ──');
const b = join('B1', 'Beta', 'ranger');
room._tick();
const hp0 = tower.maxHp;
room._gwTally(tower, a, Math.floor(hp0 * 0.7));
tower.hp -= Math.floor(hp0 * 0.7);
room._gwTally(tower, b, tower.hp);
const dealtB = tower.hp;
tower.hp = 0;
const r = room._gwCapture(tower, b, dealtB, false);
ok(r.captured && r.newOwnerClanName === 'Alpha', `добил Beta, но 70% урона у Alpha — вышка Alpha (${r.newOwnerClanName})`);
ok(r.dmgTop && r.dmgTop[0].name === 'Alpha' && r.dmgTop[0].pct === 70, 'в итоге — проценты урона', JSON.stringify(r.dmgTop));
ok(tower.hp === tower.maxHp && !tower._gwDmg, 'вышка целая, счёт урона обнулён');

room._gwTally(tower, b, 10);
tower.hp = 0;
const r2 = room._gwCapture(tower, b, 10, false);
ok(r2.newOwnerClanName === 'Beta', 'после захвата прежний урон не считается');

console.log(`\n  ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
