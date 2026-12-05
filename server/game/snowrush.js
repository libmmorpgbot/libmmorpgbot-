'use strict';
// ── Снеговики — ежедневное событие ──────────────────────────────────────────
//
// Заказ: «событие каждый день по UTC+3 в 16:00 — Снеговики: на карте 100
// снеговиков, кто сколько успеет убить за 5 минут».
//
// В SNOW_RUSH_HOUR_MSK на этаже SNOW_RUSH_FLOOR_KEY (Локация 1 ур. — туда
// может зайти любой) встают SNOW_RUSH_COUNT снеговиков (Room.spawnSnowRush).
// Убитого через пару секунд заменяет новый в другом месте. Счёт — сколько
// добил (registerKill из handlers2/world.js). Через SNOW_RUSH_MS оставшиеся
// убираются, первые места получают снежинки (repos/snowevents.js payRush),
// итоги — в общий чат и пакетом 'snowRush' всем.
//
// Пока идёт: каждые несколько секунд всем — 'snowRush' { active, endsAt,
// top: [{ name, kills }] }; добившему — 'snowRushKill' { kills }.
// Состояние в памяти: перезапуск посреди события его обрывает без наград.

const { FLOOR_IDS } = require('./floors');
const { SNOW_RUSH_DAYS_MSK, SNOW_RUSH_HOUR_MSK, SNOW_RUSH_MS, SNOW_RUSH_COUNT, SNOW_RUSH_FLOOR_KEY,
  nextEventStartAt, seasonDayKey } = require('../../shared/definitions');

const RESPAWN_MS = 2000;
const STATUS_MS = 3000;
const TOP_N = 10;

let _io = null, _roomOf = null, _timer = null, _endTimer = null, _statusIv = null;
let _active = null;   // { startedAt, endsAt, day, scores: Map(tg -> { tg, name, kills, at }) }
let _clock = () => Date.now();
let _pay = (day, scores) => require('../db/repos/snowevents').payRush(day, scores);

function floorId() { return FLOOR_IDS[SNOW_RUSH_FLOOR_KEY]; }
function room() { return _roomOf ? _roomOf(floorId()) : null; }
function nextStartAt(now = _clock()) { return nextEventStartAt(SNOW_RUSH_DAYS_MSK, [SNOW_RUSH_HOUR_MSK], now); }

function top(n = TOP_N) {
  if (!_active) return [];
  return [..._active.scores.values()].sort((a, b) => b.kills - a.kills || a.at - b.at)
    .slice(0, n).map(s => ({ name: s.name, kills: s.kills }));
}

function publicStatus() {
  return _active
    ? { active: true, endsAt: _active.endsAt, floor: SNOW_RUSH_FLOOR_KEY, top: top(), now: _clock() }
    : { active: false, nextAt: nextStartAt(), floor: SNOW_RUSH_FLOOR_KEY, now: _clock() };
}
function _broadcast() { if (_io) _io.emit('snowRush', publicStatus()); }

function _onGone() {
  if (!_active) return;
  const t = setTimeout(() => {
    const r = room();
    if (!_active || !r) return;
    const need = SNOW_RUSH_COUNT - r.snowRushAlive();
    if (need > 0) r.spawnSnowRush(Math.min(need, 3), _onGone);
  }, RESPAWN_MS);
  if (t.unref) t.unref();
}

function _schedule() {
  if (_timer) clearTimeout(_timer);
  const at = nextStartAt();
  // setTimeout дольше ~24.8 сут переполняется; до события не больше суток.
  _timer = setTimeout(start, Math.max(0, at - _clock()));
  if (_timer.unref) _timer.unref();
}

function start() {
  _timer = null;
  if (_active) return publicStatus();
  const r = room();
  const now = _clock();
  if (!r || typeof r.spawnSnowRush !== 'function') { _schedule(); return null; }
  _active = { startedAt: now, endsAt: now + SNOW_RUSH_MS, day: seasonDayKey(now), scores: new Map() };
  r.spawnSnowRush(SNOW_RUSH_COUNT, _onGone);
  if (_io) {
    _io.emit('chatMsg', { username: 'СОБЫТИЕ',
      text: `☃ Снеговики! ${SNOW_RUSH_COUNT} снеговиков на Локации 1 ур. — 5 минут, кто больше добьёт!`,
      time: new Date(now).toISOString(), role: 'system' });
  }
  _broadcast();
  _statusIv = setInterval(_broadcast, STATUS_MS);
  if (_statusIv.unref) _statusIv.unref();
  _endTimer = setTimeout(() => { finish().catch(err => console.error('[snowrush] finish:', err.message)); }, SNOW_RUSH_MS);
  if (_endTimer.unref) _endTimer.unref();
  return publicStatus();
}

// Добил снеговика события. who — { tg, name }. Возвращает счёт игрока.
function registerKill(who) {
  if (!_active || !who || !who.tg) return 0;
  const k = String(who.tg);
  const s = _active.scores.get(k) || { tg: k, name: who.name || '', kills: 0, at: 0 };
  s.kills++; s.at = _clock(); if (who.name) s.name = who.name;
  _active.scores.set(k, s);
  return s.kills;
}

async function finish() {
  if (!_active) return null;
  const run = _active;
  _active = null;
  if (_endTimer) { clearTimeout(_endTimer); _endTimer = null; }
  if (_statusIv) { clearInterval(_statusIv); _statusIv = null; }
  const r = room();
  if (r && typeof r.clearSnowRush === 'function') r.clearSnowRush();
  const scores = [...run.scores.values()];
  const ranked = scores.sort((a, b) => b.kills - a.kills || a.at - b.at);
  let paid = null;
  try { paid = await _pay(run.day, ranked); } catch (err) { console.error('[snowrush] pay:', err.message); }
  const results = paid && paid.results ? paid.results : [];
  if (_io) {
    const medal = ['🥇', '🥈', '🥉'];
    const lines = ranked.slice(0, 3).map((s, i) => `${medal[i]} ${s.name || '?'} — ${s.kills}`);
    _io.emit('chatMsg', { username: 'СОБЫТИЕ',
      text: ranked.length ? `☃ Снеговики окончены! ${lines.join(' · ')}` : '☃ Снеговики окончены — никто не добил ни одного.',
      time: new Date(_clock()).toISOString(), role: 'system' });
    _io.emit('snowRush', { ...publicStatus(), finished: true,
      top: ranked.slice(0, TOP_N).map(s => ({ name: s.name, kills: s.kills })) });
  }
  _schedule();
  return { day: run.day, ranked, results };
}

function init({ io = null, roomOf }) { _io = io; _roomOf = roomOf; _schedule(); }
function stop() {
  for (const t of [_timer, _endTimer]) if (t) clearTimeout(t);
  if (_statusIv) clearInterval(_statusIv);
  _timer = _endTimer = _statusIv = null;
}
function isActive() { return !!_active; }
function _setClock(fn) { _clock = fn || (() => Date.now()); }
function _setPay(fn) { _pay = fn; }

module.exports = { init, stop, start, finish, registerKill, publicStatus, nextStartAt, isActive, top, _setClock, _setPay };
