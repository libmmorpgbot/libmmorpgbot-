#!/usr/bin/env node
'use strict';
// combat-check — клиентский показ результата удара (js/combat.js), без
// браузера и сервера: предсказание смерти и его откат, удержание ответа
// сервера до попадания своей стрелы, награда отдельным пакетом.
//
//   node dev/combat-check.js
const fs = require('fs'), path = require('path'), vm = require('vm');
let now = 1000;
const ctx = { performance: { now: () => now }, console, Math, JSON, Map, Set };
vm.createContext(ctx);
vm.runInContext(`
  var player = { x: 0, y: 0, atk: 100, type: 'tank', charDef: {} };
  var serverEnemies = [], serverEnemiesMap = new Map();
  var targetId = null, targetIsPlayer = false, projs = [];
  var ENEMY_SPRITE_DEF = {}, PM_MONSTER = {};
  var fx = []; function spawnBurst() { fx.push('burst'); } var Sound = { death() { fx.push('snd'); } };
  function netSpawnProj() {}
`, ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', 'combat.js'), 'utf8'), ctx);
vm.runInContext(`
  var applied = [];
  _combatApply = { hurt: d => { applied.push('hurt:' + d.id); if (d.hp > 0) combatPredictRollback(d.id); const e = serverEnemiesMap.get(d.id); if (e) e.hp = d.hp; },
                   kill: d => { applied.push('kill:' + d.id + (combatPredictConfirm(d.id) ? '(pred)' : '')); },
                   reward: d => applied.push('reward:' + d.id),
                   gone: d => { applied.push('gone:' + d.id + (combatPredictConfirm(d.id) ? '(pred)' : '')); } };
  function mk(id, hp, eid = 'rat') { const e = { id, eid, hp, x: 50, y: 0, size: 10 }; serverEnemies.push(e); serverEnemiesMap.set(id, e); return e; }
`, ctx);
const R = s => vm.runInContext(s, ctx);
let fails = 0, passes = 0;
const ok = (c, n) => { if (c) { passes++; console.log(`  \x1b[32mPASS\x1b[0m  ${n}`); } else { fails++; console.log(`  \x1b[31mFAIL\x1b[0m  ${n}`); } };

// 1. без образцов не предсказывает
R(`mk('a', 50); combatNoteSent('a','basic')`);
ok(R(`combatPredictKill('a')`) === false, 'без образцов урона предсказания нет');
// образец: обычный удар 90
R(`combatSampleDmg('a','rat',90,false)`);
ok(R(`_guaranteedDmg(serverEnemiesMap.get('a'))`) === 84, 'гарантированный урон = увиденный − 6');
// крит и навык не учатся
R(`combatSampleDmg('a','rat',300,true)`);
R(`combatNoteSent('a','skill'); combatSampleDmg('a','rat',20,false)`);
ok(R(`_dmgSeen.get(_kindOf(serverEnemiesMap.get('a'))).min`) === 90, 'крит и ответ после навыка в образцы не идут');
now += 2000;
// 2. предсказание + подтверждение
R(`combatNoteSent('a','basic')`);
ok(R(`combatPredictKill('a')`) === true, 'hp 50 ≤ 84 — смерть предсказана');
ok(R(`serverEnemiesMap.get('a').hp`) === 0 && R(`fx.join()`) === 'burst,snd', 'показана сразу: hp 0, вспышка, звук');
R(`combatResult('kill', { id: 'a' })`);
ok(R(`applied.pop()`) === 'kill:a(pred)', 'подтверждение сервера узнаёт предсказанную смерть');
// 3. откат по enemyHurt
R(`mk('b', 60, 'bat'); combatNoteSent('b','basic'); combatSampleDmg('b','bat',90,false); combatPredictKill('b')`);
R(`combatResult('hurt', { id: 'b', hp: 12, dmg: 48 })`);
ok(R(`serverEnemiesMap.get('b')._predDead === false && serverEnemiesMap.get('b').hp`) === 12 && !R(`serverEnemiesMap.get('b')._predDead`) && R(`serverEnemiesMap.get('b')._deathTimer`) === undefined, 'сервер сказал «жив» — монстр вернулся с hp сервера');
// 4. откат по тишине (удар отклонён)
R(`mk('c', 40, 'cat'); combatNoteSent('c','basic'); combatSampleDmg('c','cat',90,false); combatPredictKill('c')`);
now += 1000; R(`combatTick()`);
ok(R(`serverEnemiesMap.get('c')._predDead`) === true, 'до 1.2 с ждёт');
now += 300; R(`combatTick()`);
ok(R(`serverEnemiesMap.get('c').hp`) === 40, 'ответа нет 1.2 с — откат к прежнему hp');
// 5. удар не ушёл (безопасная зона) — не предсказывать
now += 5000; R(`mk('d', 10)`);
R(`_dmgSeen.get(_kindOf(serverEnemiesMap.get('a'))).at = performance.now()`);
ok(R(`combatPredictKill('d')`) === false, 'удар не отправлен — предсказания нет');
// 6. боссов не предсказывать
R(`mk('boss', 10).isBoss = true; combatNoteSent('boss','basic')`);
ok(R(`combatPredictKill('boss')`) === false, 'босса не предсказывает');
// 7. стрела: результат и награда ждут попадания
R(`applied.length = 0; mk('f', 500); var p1 = { enemyId: 'f' }, p2 = { enemyId: 'f' }; combatArrowFired(p1); combatArrowFired(p2);`);
R(`combatResult('hurt', { id: 'f', hp: 400, dmg: 100 }); combatResult('kill', { id: 'f' }); combatResult('reward', { id: 'f' })`);
ok(R(`applied.length`) === 0, 'пока стрелы летят — ничего не показано');
ok(R(`serverEnemiesMap.get('f')._hpHeld`) === true, 'hp держится от gameState');
R(`combatArrowLanded(p1, true)`);
ok(R(`applied.join()`) === 'hurt:f', 'первая стрела показала свой ответ');
R(`combatArrowLanded(p2, true)`);
ok(R(`applied.join()`) === 'hurt:f,kill:f,reward:f', 'вторая — смерть и награду, в порядке');
ok(R(`serverEnemiesMap.get('f')._hpHeld`) === false, 'удержание снято');
// 8. награда без придержанной смерти не ждёт
R(`applied.length = 0; mk('g', 500); var p3 = { enemyId: 'g' }; combatArrowFired(p3); combatResult('reward', { id: 'g' })`);
ok(R(`applied.join()`) === 'reward:g', 'награда без придержанной смерти — сразу');
// 9. смена мира: награда применяется, остальное забыто
R(`applied.length = 0; var p4 = { enemyId: 'g' }; combatArrowFired(p4); combatResult('kill', { id: 'g' }); combatResult('reward', { id: 'g' }); combatReset()`);
ok(R(`applied.join()`) === 'reward:g', 'combatReset: награда дошла, смерть исчезнувшего мира — нет');

// ── «неубиваемые монстры»: стрела, которая так и не приземлилась ───────────
// Стрела, задевшая игрока в PvP, удалялась без combatArrowLanded, и всё, что
// сервер слал про её монстра, копилось у неё навсегда.
R(`applied.length = 0; mk('s', 300); var lost = { enemyId: 's' }; combatArrowFired(lost);`);
R(`combatResult('hurt', { id: 's', hp: 200, dmg: 100 })`);
ok(R(`applied.length`) === 0, 'потерянная стрела сначала держит ответ (как и положено, пока летит)');
now += 950; R(`combatTick()`);
ok(R(`applied.join()`) === 'hurt:s', 'через 0.9 с combatTick отдаёт ответ сам — даже если стрела не приземлилась');
ok(R(`serverEnemiesMap.get('s')._hpHeld`) === false, 'и снимает удержание hp');
// тот же сценарий, но combatTick не успел (игрок мёртв, update не идёт):
R(`applied.length = 0; var lost2 = { enemyId: 's' }; combatArrowFired(lost2); combatResult('hurt', { id: 's', hp: 150, dmg: 50 })`);
now += 2000;
R(`combatResult('kill', { id: 's' })`);
ok(R(`applied.join()`) === 'hurt:s,kill:s', 'новый результат сперва выталкивает застрявшую стрелу и показывается сразу');
// зависший флаг на монстре без очереди не морозит hp из gameState
R(`mk('h', 100); serverEnemiesMap.get('h')._hpHeld = true; serverEnemiesMap.get('h')._predDead = true;`);
ok(R(`combatHoldsHp(serverEnemiesMap.get('h'))`) === false, 'флаги без реального удержания снимаются — gameState снова пишет hp');
// после отката этот вид больше не предсказывается — не «умирает-воскресает»
now += 5000;
R(`mk('r1', 50); mk('r2', 50); combatNoteSent('r1','basic'); combatSampleDmg('r1','rat',90,false); combatPredictKill('r1')`);
R(`combatResult('hurt', { id: 'r1', hp: 20, dmg: 30 })`);
R(`combatNoteSent('r2','basic')`);
ok(R(`combatPredictKill('r2')`) === false, 'после отката вид rat не предсказывается');
// элитный вариант с тем же eid не наследует оценку обычного
now += 70000;
R(`mk('n1', 500, 'wolf').maxHp = 500; mk('el', 80, 'wolf'); serverEnemiesMap.get('el').maxHp = 3000; serverEnemiesMap.get('el').elite = true;`);
R(`combatNoteSent('n1','basic'); combatSampleDmg('n1','wolf',120,false); combatNoteSent('el','basic')`);
ok(R(`combatPredictKill('el')`) === false, 'оценка с обычного волка не переносится на элитного (тот же eid, другой maxHp)');
// ── «монстра нет»: сервер отклонил удар, потому что цели у него уже нет ────
// Раньше ответа не было вовсе, и предсказанная смерть через 1.2 с откатывалась
// — монстр, мёртвый на сервере, возвращался живым призраком навсегда.
now += 70000;
R(`applied.length = 0; mk('gh', 40, 'ghoul'); combatNoteSent('gh','basic'); combatSampleDmg('gh','ghoul',90,false); combatPredictKill('gh')`);
R(`combatResult('gone', { id: 'gh' })`);
ok(R(`applied.join()`) === 'gone:gh(pred)', '«монстра нет» подтверждает предсказанную смерть');
now += 2000; R(`combatTick()`);
ok(R(`serverEnemiesMap.get('gh').hp`) === 0, 'и отката уже нет — призрак не воскресает');
// «монстра нет» ждёт своей стрелы, как и смерть
R(`applied.length = 0; mk('gq', 300); var pg = { enemyId: 'gq' }; combatArrowFired(pg); combatResult('kill', { id: 'gq' }); combatResult('gone', { id: 'gq' })`);
ok(R(`applied.length`) === 0, '«монстра нет» после смерти ждёт попадания той же стрелы');
R(`combatArrowLanded(pg, true)`);
ok(R(`applied.join()`) === 'kill:gq,gone:gq', 'и идёт после смерти, а не до');
// стрела, чей ответ показан досрочно, не шлёт удар второй раз
R(`mk('dup', 300); var pd = { enemyId: 'dup' }; combatArrowFired(pd);`); now += 1000; R(`combatTick()`);
ok(R(`pd._sent === true`), 'досрочно отданная стрела помечена: game.js не отправит её удар повторно');
console.log(`\n  ${passes} пройшло, ${fails} впало`); process.exit(fails ? 1 : 0);
