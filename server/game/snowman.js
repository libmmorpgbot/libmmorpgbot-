'use strict';
// ── Снеговик (событие «Мороз») ──────────────────────────────────────────────
//
// Заказ: «снеговики на карте, это элитные монстры, появляются каждый час,
// здоровье 1000, по нему фиксированный урон 1, каждый кто ударил хотя бы раз
// получает 1 льдинку, а добивший 5 штук; рейтинг мороза».
//
// Позже: «появляться в случайной локации: 1 уровень, 20 уровень, 40 уровень,
// Фарм зона 1, Фарм зона 2; время спавна от 40 до 60 минут; при появлении
// надпись "снеговик появился там-то"».
//
// Один на весь сервер. Следующий встаёт через случайные 40-60 минут после
// смерти прошлого (и после старта сервера); пока жив — второго нет.
// О появлении: плашка у всех (snowmanSpawned) и строка в общем чате.
// Комната (Room.spawnSnowman) только ставит его и сообщает о смерти; урон и
// учёт ударивших — Room._hitSnowman, снежинки — handlers2/world.js + repos/frost.js.
//
// Состояние живёт в памяти: перезапуск сервера убирает живого снеговика, и
// следующий встанет через 40-60 минут после старта.

const { FLOOR_IDS } = require('./floors');
const { SNOWMAN_RESPAWN_MIN_MS, SNOWMAN_RESPAWN_MAX_MS } = require('../../shared/definitions');

// Коридоры с дверью на 1, 20 и 40 уровне (ARM_LEVEL_REQ) и обе Фарм-зоны.
const SNOWMAN_FLOORS = [
  FLOOR_IDS.left, FLOOR_IDS.top, FLOOR_IDS.bottom,
  FLOOR_IDS.farmZone, FLOOR_IDS.farmHigh,
];
// Для строки в чате (сервер пишет по-русски, как и прочие «СОБЫТИЕ»).
const FLOOR_NAME_RU = {
  [FLOOR_IDS.left]: 'Локация 1 ур.', [FLOOR_IDS.top]: 'Локация 20 ур.', [FLOOR_IDS.bottom]: 'Локация 40 ур.',
  [FLOOR_IDS.farmZone]: 'Фарм зона', [FLOOR_IDS.farmHigh]: 'Фарм зона 2',
};
// Комната не смогла поставить снеговика — повторить через минуту.
const RETRY_MS = 60 * 1000;

let _roomOf = null, _io = null, _timer = null, _nextAt = 0;
// Часы подменяемы ради проверок (dev/snowman-check.js).
let _clock = () => Date.now();

const _FLOOR_KEY = Object.fromEntries(Object.entries(FLOOR_IDS).map(([k, v]) => [v, k]));

// Случайный срок 40-60 минут от `now`.
function respawnAt(now = _clock()) {
  return now + SNOWMAN_RESPAWN_MIN_MS + Math.floor(Math.random() * (SNOWMAN_RESPAWN_MAX_MS - SNOWMAN_RESPAWN_MIN_MS + 1));
}

function aliveFloor() {
  if (!_roomOf) return null;
  for (const f of SNOWMAN_FLOORS) {
    const r = _roomOf(f);
    if (r && typeof r.isSnowmanAlive === 'function' && r.isSnowmanAlive()) return f;
  }
  return null;
}

// Для клиента: ключ этажа, где снеговик жив, и его здоровье. Рассылается
// всем при появлении и смерти — по нему кнопка «Мороз» показывает, где он.
// Срок следующего НЕ отдаётся: «таймер не показывать, появляется рандомно» —
// его не должно быть видно ни на экране, ни в сетевом пакете.
function publicStatus() {
  const f = aliveFloor();
  const info = f != null && _roomOf(f).snowmanInfo ? _roomOf(f).snowmanInfo() : null;
  return {
    aliveFloor: f != null ? (_FLOOR_KEY[f] || null) : null,
    hp: info ? info.hp : null, maxHp: info ? info.maxHp : null,
    now: _clock(),
  };
}
// Только для сервера и проверок: когда следующий (null, пока жив).
function nextAt() { return _nextAt || null; }
function _broadcast() { if (_io) _io.emit('snowmanStatus', publicStatus()); }

function _schedule(at) {
  if (_timer) clearTimeout(_timer);
  _nextAt = at;
  _timer = setTimeout(spawnNow, Math.max(0, at - _clock()));
  if (_timer.unref) _timer.unref();
}

function _unschedule() {
  if (_timer) clearTimeout(_timer);
  _timer = null; _nextAt = 0;
}

function _onDeath() { _schedule(respawnAt()); _broadcast(); }

// Ставит снеговика в случайную локацию. Уже жив — ничего: следующий срок
// заведёт его смерть.
function spawnNow() {
  _timer = null;
  const now = _clock();
  if (aliveFloor() != null) { _unschedule(); _broadcast(); return null; }
  const floors = SNOWMAN_FLOORS.slice();
  while (floors.length) {
    const f = floors.splice(Math.floor(Math.random() * floors.length), 1)[0];
    const room = _roomOf && _roomOf(f);
    if (!room || typeof room.spawnSnowman !== 'function') continue;
    const e = room.spawnSnowman(_onDeath);
    if (e) {
      _unschedule();
      if (_io) {
        _io.emit('snowmanSpawned', { floor: _FLOOR_KEY[f] || null });
        _io.emit('chatMsg', { username: 'СОБЫТИЕ', text: `☃ Снеговик появился: ${FLOOR_NAME_RU[f] || 'локация'}!`,
          time: new Date(now).toISOString(), role: 'system' });
      }
      _broadcast();
      return { floor: f, enemy: e };
    }
  }
  _schedule(now + RETRY_MS);
  return null;
}

function init({ io = null, roomOf }) {
  _io = io; _roomOf = roomOf;
  _schedule(respawnAt());
}

function stop() {
  if (_timer) clearTimeout(_timer);
  _timer = null;
}

function _setClock(fn) { _clock = fn || (() => Date.now()); }

module.exports = { init, stop, spawnNow, publicStatus, nextAt, aliveFloor, respawnAt, _setClock, SNOWMAN_FLOORS };
