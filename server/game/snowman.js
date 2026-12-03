'use strict';
// ── Снеговик (событие «Мороз») ──────────────────────────────────────────────
//
// Заказ: «снеговики на карте, это элитные монстры, появляются каждый час,
// здоровье 1000, по нему фиксированный урон 1, каждый кто ударил хотя бы раз
// получает 1 льдинку, а добивший 5 штук; рейтинг мороза».
//
// Один на весь сервер. Появляется в начале каждого часа (хх:00) в случайной
// открытой локации; если прошлый ещё жив, второго не ставим — стоит прежний.
// Комната (Room.spawnSnowman) только ставит его и сообщает о смерти; урон и
// учёт ударивших — Room._hitSnowman, льдинки — handlers2/world.js + repos/frost.js.
//
// Состояние живёт в памяти: перезапуск сервера убирает живого снеговика, и
// следующий встанет в начале следующего часа.

const { FLOOR_IDS } = require('./floors');

// Открытые локации с обычными монстрами: четыре коридора и обе Фарм-зоны.
// Сезонные крылья (нужен билет), инстансы и режимы — нет.
const SNOWMAN_FLOORS = [
  FLOOR_IDS.left, FLOOR_IDS.top, FLOOR_IDS.bottom, FLOOR_IDS.right,
  FLOOR_IDS.farmZone, FLOOR_IDS.farmHigh,
];
const HOUR_MS = 60 * 60 * 1000;
// Комната не смогла поставить снеговика — повторить через минуту.
const RETRY_MS = 60 * 1000;

let _roomOf = null, _io = null, _timer = null, _nextAt = 0;
// Часы подменяемы ради проверок (dev/snowman-check.js).
let _clock = () => Date.now();

const _FLOOR_KEY = Object.fromEntries(Object.entries(FLOOR_IDS).map(([k, v]) => [v, k]));

function nextHourAt(now = _clock()) { return Math.floor(now / HOUR_MS) * HOUR_MS + HOUR_MS; }

function aliveFloor() {
  if (!_roomOf) return null;
  for (const f of SNOWMAN_FLOORS) {
    const r = _roomOf(f);
    if (r && typeof r.isSnowmanAlive === 'function' && r.isSnowmanAlive()) return f;
  }
  return null;
}

// Для клиента: ключ этажа, где снеговик жив (и его здоровье), и когда
// следующий. Рассылается всем при появлении и смерти — по нему кнопка
// «Мороз» в HUD показывает «жив / через сколько».
function publicStatus() {
  const f = aliveFloor();
  const info = f != null && _roomOf(f).snowmanInfo ? _roomOf(f).snowmanInfo() : null;
  return {
    aliveFloor: f != null ? (_FLOOR_KEY[f] || null) : null,
    hp: info ? info.hp : null, maxHp: info ? info.maxHp : null,
    nextAt: _nextAt || null, now: _clock(),
  };
}
function _broadcast() { if (_io) _io.emit('snowmanStatus', publicStatus()); }

function _schedule(at) {
  if (_timer) clearTimeout(_timer);
  _nextAt = at;
  _timer = setTimeout(spawnNow, Math.max(0, at - _clock()));
  if (_timer.unref) _timer.unref();
}

function _onDeath() { _broadcast(); }

// Ставит снеговика в случайную локацию. Уже жив — ничего, кроме записи
// следующего срока.
function spawnNow() {
  _timer = null;
  const now = _clock();
  if (aliveFloor() != null) { _schedule(nextHourAt(now)); _broadcast(); return null; }
  const floors = SNOWMAN_FLOORS.slice();
  while (floors.length) {
    const f = floors.splice(Math.floor(Math.random() * floors.length), 1)[0];
    const room = _roomOf && _roomOf(f);
    if (!room || typeof room.spawnSnowman !== 'function') continue;
    const e = room.spawnSnowman(_onDeath);
    if (e) {
      _schedule(nextHourAt(now));
      if (_io) _io.emit('snowmanSpawned', { floor: _FLOOR_KEY[f] || null });
      _broadcast();
      return { floor: f, enemy: e };
    }
  }
  _schedule(now + RETRY_MS);
  return null;
}

function init({ io = null, roomOf }) {
  _io = io; _roomOf = roomOf;
  _schedule(nextHourAt());
}

function stop() {
  if (_timer) clearTimeout(_timer);
  _timer = null;
}

function _setClock(fn) { _clock = fn || (() => Date.now()); }

module.exports = { init, stop, spawnNow, publicStatus, aliveFloor, nextHourAt, _setClock, SNOWMAN_FLOORS };
