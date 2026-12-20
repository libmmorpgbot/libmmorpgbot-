'use strict';
// ── Сезонная элитная фарм-зона 2: соло, своя копия зоны у каждого ──────────
//
// Как данж Элитной фарм-зоны (server/game/farm2.js): по кнопке «Войти в зону»
// в «Событиях» сервер создаёт ЛИЧНУЮ копию этажа (new Room — та же карта и
// монстры, generateFarmZone2({ season: true })) и переносит игрока в неё.
// Других игроков там нет, монстры — только его. Копия останавливает свой цикл
// сама, когда из неё ушёл последний игрок (Room.removePlayer), — так же, как
// копии Страха и Элитной зоны.
//
// Этажа нет в STANDABLE (server/world.js): после перезахода игрок появляется
// в городе, а не в общей копии этажа, где его забег не продолжить. Прямой
// переход на этаж закрыт (enterLocation, handlers2/world.js) — только отсюда.
//
// Дневной лимит минут тратит тикер в server/app.js (по s.floor, так что и в
// личной копии); здесь он только проверяется перед входом.

const Room = require('../game/Room');
const {
  FARM2_SEASON_ENTRY_LEVEL, FARM2_SEASON_DAILY_MINUTES, seasonTicketPeriodOn,
} = require('../../shared/definitions');

// Можно ли этому игроку в зону прямо сейчас. Текст отказа или null.
async function _whyNot(s, t) {
  const players = require('../db/repos/players');
  const progression = require('../db/repos/progression');
  const { STANDABLE, FLOOR_IDS } = require('../world');
  const prog = await players.progressOf(t, s.playerId);
  if (!prog || !prog.charClass) return 'Выберите персонажа';
  if ((prog.lvl || 1) < (FARM2_SEASON_ENTRY_LEVEL || 30)) return `Нужен ${FARM2_SEASON_ENTRY_LEVEL || 30} уровень`;
  if (!(s.seasonTicket && seasonTicketPeriodOn())) return 'Нужен сезонный билет';
  const left = await progression.secondsLeft(t, s.playerId, 'farm2s', (FARM2_SEASON_DAILY_MINUTES || 60) * 60);
  if (left <= 0) return `Время в зоне на сегодня закончилось (${FARM2_SEASON_DAILY_MINUTES || 60} мин в день)`;
  if (s.floor === FLOOR_IDS.farmEliteSeason) return 'Вы уже в зоне';
  // Из инстансов событий (арена, башня, страх, сотрудничество, элитка,
  // турнир) — нельзя: там своё выбывание.
  if (!STANDABLE.has(s.floor)) return 'Сначала выйдите из события';
  if (s.karma > 0) return `На вас карма (${s.karma}) — из локации не выйти, пока она не смоется`;
  return null;
}

// ── переподключение ────────────────────────────────────────────────────────
// «Элит 2 пропадает соединение и сразу вылет с локации, устаём заходить
// каждые 5 минут». Телеграм на телефоне рвёт сокет, стоит свернуть его или
// погасить экран, а копия зоны личная и жила, только пока в ней игрок, —
// после перезахода он оказывался в городе. Теперь копия (вместе с монстрами,
// местом и здоровьем) держится FARM2S_RECONNECT_GRACE_MS: вернулся — снова в
// своей зоне (resumeOnLogin из handlers2/world.js). Минуты, пока нет связи,
// не тратятся: тикер в app.js считает по s.floor живых сессий.
const FARM2S_RECONNECT_GRACE_MS = 3 * 60 * 1000;
// telegramId -> { room, pos: { x, y, hp }, timer }
const _held = new Map();

// Вызывается из обработчика disconnect (server/app.js) ДО s.close(): пока
// сессия ещё знает этаж и комнату.
function holdOnDisconnect(s) {
  if (!s || s.telegramId == null || !s.room) return false;
  const { FLOOR_IDS } = require('../world');
  if (s.floor !== FLOOR_IDS.farmEliteSeason) return false;
  const rec = s.room.players.get(s.socket.id);
  if (!rec || !(rec.hp > 0)) return false;
  const tid = String(s.telegramId);
  const prior = _held.get(tid);
  if (prior) clearTimeout(prior.timer);
  const timer = setTimeout(() => { if (_held.get(tid) === h) _held.delete(tid); }, FARM2S_RECONNECT_GRACE_MS);
  if (timer.unref) timer.unref();
  const h = { room: s.room, pos: { x: rec.x, y: rec.y, hp: rec.hp }, timer };
  _held.set(tid, h);
  return true;
}

// Переподключившийся уже стоит в мире (sendGameStart увёл его в город) —
// вернуть в ту же копию зоны, если время и билет ещё есть.
async function resumeOnLogin(s) {
  if (!s || s.telegramId == null) return false;
  const tid = String(s.telegramId);
  const h = _held.get(tid);
  if (!h) return false;
  clearTimeout(h.timer);
  _held.delete(tid);
  const { tx } = require('../db');
  const { FLOOR_IDS } = require('../world');
  // Те же проверки, что и на входе, кроме «уже в зоне» / «выйдите из события»:
  // сейчас игрок в городе.
  const why = await tx(t => _whyNot(s, t)).catch(() => 'err');
  if (why) return false;
  if (s.floor === FLOOR_IDS.farmEliteSeason) return false;
  const ok = s.socket.data._forceEnterLocation?.('farmEliteSeason', { room: h.room, pos: { x: h.pos.x, y: h.pos.y } });
  if (!ok) return false;
  if (h.pos.hp > 0 && typeof s.room.setPlayerHp === 'function') s.room.setPlayerHp(s.socket.id, h.pos.hp);
  if (!h.room._farm2Members) h.room._farm2Members = new Set();
  h.room._farm2Members.add(s.socket.id);
  s.socket.emit('farm2sStarted', { resumed: true });
  return true;
}

function register(s, safeOn, deps) {
  const err = msg => s.socket.emit('farm2sError', { msg });
  const tx = require('../db').tx;
  let _entering = false;

  safeOn('farm2sEnter', async () => {
    if (!s.authed || _entering) return;
    _entering = true;
    try {
      const why = await tx(t => _whyNot(s, t)).catch(() => 'Ошибка, попробуйте ещё раз');
      if (why) return err(why);
      const { FLOOR_IDS } = require('../world');
      const room = new Room(FLOOR_IDS.farmEliteSeason, deps.io, {}, null);
      const ok = s.socket.data._forceEnterLocation?.('farmEliteSeason', { room, pos: room.farm2Entry() });
      if (!ok) return err('Не удалось войти — попробуйте ещё раз');
      if (typeof room.farm2Deploy === 'function') room.farm2Deploy(s.socket.id);
      s.socket.emit('farm2sStarted', {});
    } finally {
      _entering = false;
    }
  });
}

module.exports = { register, holdOnDisconnect, resumeOnLogin, FARM2S_RECONNECT_GRACE_MS, _held };
