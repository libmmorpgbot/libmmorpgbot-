'use strict';
// ── Maintenance mode ────────────────────────────────────────────────────────
// A switch an operator can throw before a deploy: new logins are refused with
// a message rather than a socket that closes for no stated reason.
//
// ── и он переживает перезапуск ──────────────────────────────────────────────
// Раньше флаг жил только в памяти процесса — «это свойство ЭТОГО процесса,
// того самого, который сейчас перезапустят». Рассуждение красивое и неверное:
// режим включают ИМЕННО ПЕРЕД выкаткой, а выкатка перезапускает процесс. То
// есть флаг гарантированно умирал ровно там, где был нужен.
//
// Владелец описал это точно: «весь час апка на технічні роботи має бути
// закрита, бо після твого деплою було спало і всі могли заходити».
//
// Теперь он лежит файлом РЯДОМ с приложением, а не в каталоге приложения:
// выкатка перезаписывает каталог целиком, и файл внутри неё не пережил бы и
// одного деплоя.
//
// Страх из прежнего комментария — «запрёт всех навсегда» — снят сроком: флаг
// старше суток игнорируется и стирается. Забытый режим обслуживания
// перестаёт быть режимом обслуживания и становится поломкой.
const fs = require('fs');
const path = require('path');
const ops = require('./tg-ops');

const FLAG_PATH = process.env.MAINTENANCE_FLAG
  || path.join(path.dirname(path.dirname(__dirname)), 'maintenance.on');
const FLAG_MAX_AGE_MS = 24 * 60 * 60 * 1000;

// ── «Сколько продлятся» ─────────────────────────────────────────────────────
// Длительность задаёт админ (в минутах) — при отсчёте «через 10 минут» или
// при включении. Игрокам показывается ориентир: в объявлении, на полосе
// отсчёта и на заставке «Идёт обновление» («примерно до 15:40»). Срок — только
// подсказка: режим по нему сам НЕ выключается, выключает админ.
//
// Конец работ (_until) пишется в тот же файл флага вторым числом, чтобы
// пережить перезапуск при выкатке, — иначе после деплоя заставка забыла бы,
// сколько ещё ждать.
const DUR_MIN = 5, DUR_MAX = 24 * 60, DUR_DEFAULT = 30;
function _clampDur(min) {
  const n = Math.round(Number(min));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.max(DUR_MIN, Math.min(DUR_MAX, n));
}
let _until = 0;      // когда работы ориентировочно закончатся (ms), 0 — не задано
let _plannedDur = 0; // длительность, объявленная при отсчёте, минуты

function _readFlag() {
  // ── проверки не игра ────────────────────────────────────────────────────
  // Флаг лежит файлом на МАШИНЕ, поэтому его подхватывает и тестовый сервер,
  // который поднимает любая живая проверка из dev/. Такой сервер отказывал во
  // входе всем — и проверки падали по таймауту ожидания входа, ничего при этом
  // не сломав в игре.
  //
  // Режим обслуживания — свойство БОЕВОГО сервера. Тестовый под ним не ходит.
  if (process.env.NODE_ENV === 'test') return false;
  try {
    const raw = fs.readFileSync(FLAG_PATH, 'utf8');
    const parts = String(raw).trim().split(/\s+/);
    const at = Number(parts[0]) || 0;
    _until = Number(parts[1]) || 0;
    if (!at) return false;
    if (Date.now() - at > FLAG_MAX_AGE_MS) {
      console.warn('[maintenance] флаг старше суток — снимаю, это уже не обслуживание');
      try { fs.unlinkSync(FLAG_PATH); } catch { /* уже нет */ }
      return false;
    }
    return true;
  } catch { return false; }
}

function _writeFlag(on) {
  // По той же причине: проверка, включившая режим у себя, не должна закрывать
  // боевую игру файлом на общей машине.
  if (process.env.NODE_ENV === 'test') return;
  try {
    if (on) fs.writeFileSync(FLAG_PATH, String(Date.now()) + (_until ? ' ' + _until : ''));
    else fs.unlinkSync(FLAG_PATH);
  } catch (err) {
    // Не роняем режим из-за файла: в памяти он всё равно включён, а о том,
    // что он не переживёт перезапуск, надо сказать вслух.
    if (!(err && err.code === 'ENOENT')) {
      console.error('[maintenance] не смог записать флаг', FLAG_PATH, '-', err.message);
    }
  }
}

// Прочитан при загрузке модуля: сервер поднимается уже в том состоянии, в
// котором его оставили.
let _on = _readFlag();
if (_on) {
  console.warn('[maintenance] сервер поднялся В РЕЖИМЕ ОБСЛУЖИВАНИЯ (флаг ' + FLAG_PATH + ')');
}
// Ставится из server/app.js при старте: модуль не должен требовать io, чтобы
// его можно было прочитать и без сервера (админка, тесты).
let _io = null;
function attach(io) { _io = io; }

function isOn() { return _on; }
function until() { return _on && _until ? _until : null; }
// Для authError/kicked: клиент рисует «примерно до …» по часам сервера.
function payload() { return { until: until(), now: Date.now() }; }

// ── выставить за дверь тех, кто уже внутри ──────────────────────────────────
// Отклонять новые входы мало: смысл режима — чтобы к базе никто не ходил, а
// уже подключённый игрок ходит к ней каждым действием. Владелец так и сказал:
// «коли активні тех роботи, всіх викидувало і нікого не пускало, крім
// адмінів».
//
// Админы остаются. Тот, кто включил режим, не должен вылетать первым — ему в
// этот момент как раз и надо смотреть, что происходит.
//
// 'kicked' — тот же канал, которым пользуется блокировка аккаунта
// (routes/admin2.js), и клиент его уже обрабатывает. Новое событие пришлось
// бы учить понимать, а этот режим включают тогда, когда учить некогда.
function _evictAll() {
  if (!_io) return 0;
  let n = 0;
  for (const sock of _io.sockets.sockets.values()) {
    const sess = sock.data && sock.data.session;
    const tg = sess && sess.telegramId;
    if (tg && ops.isAdmin(tg)) continue;
    sock.emit('kicked', { reason: 'Технические работы', code: 'maintenance', ...payload() });
    sock.disconnect(true);
    n++;
  }
  return n;
}

// durMin — сколько примерно продлятся работы; без него берётся объявленная
// при отсчёте длительность, а у уже включённого режима срок не трогается.
function set(on, durMin) {
  // Режим включили или выключили руками — запланированный отсчёт больше не
  // нужен (включили раньше срока или передумали).
  const planned = _plannedDur;
  _clearSchedule(false);
  const was = _on;
  _on = !!on;
  if (_on) {
    const d = _clampDur(durMin) || (was ? 0 : planned);
    if (d) _until = Date.now() + d * 60000;
    else if (!was) _until = 0;
  } else {
    _until = 0;
  }
  _writeFlag(_on);
  if (was !== _on) {
    const evicted = _on ? _evictAll() : 0;
    ops.send('alerts', _on
      ? `🔧 <b>Режим обслуживания ВКЛЮЧЁН</b> — входы отклоняются, отключено игроков: ${evicted}`
        + (_until ? ` · ориентир ~${Math.round((_until - Date.now()) / 60000)} мин` : '')
      : '✅ <b>Режим обслуживания выключен</b>').catch(() => {});
  }
  return _on;
}

// Поменять ориентир у уже идущих работ («ещё 20 минут»). Срок отсчитывается
// от текущего момента. Заставки игроков узнают новый срок при следующей
// попытке входа.
function setDuration(durMin) {
  const d = _clampDur(durMin);
  if (!_on || !d) return null;
  _until = Date.now() + d * 60000;
  _writeFlag(true);
  ops.send('alerts', `⏱ <b>Техработы: новый ориентир</b> — ещё ~${d} мин`).catch(() => {});
  return _until;
}

// ── «Через 10 минут» ────────────────────────────────────────────────────────
// Кнопка в админке не закрывает игру сразу, а ставит отсчёт: всем, кто в игре
// (и кто войдёт за эти минуты), приходит 'maintenanceSoon' { at, now } — на
// экране висит «Технические работы через 09:59», в чат — объявление. Когда
// время выходит, режим включается сам (set(true): выставить всех, кроме
// админов, и закрыть вход).
//
// Отсчёт живёт в памяти процесса: перезапуск за эти минуты его снимает (и
// клиенты, переподключившись, отсчёта уже не получат). Обычный порядок —
// отсчёт → режим → выкатка, так что перезапуск между ними не по плану.
let _soonAt = 0;
let _soonTimer = null;

function _broadcastSoon() {
  if (_io) _io.emit('maintenanceSoon', _soonPayload());
}
function _soonPayload() {
  return { at: _soonAt || null, now: Date.now(), dur: _soonAt ? (_plannedDur || null) : null };
}

function _clearSchedule(announce) {
  const had = !!_soonAt;
  if (_soonTimer) clearTimeout(_soonTimer);
  _soonTimer = null;
  _soonAt = 0;
  _plannedDur = 0;
  if (had) _broadcastSoon();
  if (had && announce) {
    if (_io) _io.emit('chatMsg', { username: 'СОБЫТИЕ', text: '✅ Технические работы отменены — играем дальше!', time: new Date().toISOString() });
    ops.send('alerts', '✅ <b>Отсчёт до техработ отменён</b>').catch(() => {});
  }
  return had;
}

// delayMs — через сколько включить режим, durMin — сколько примерно продлятся
// работы. Повторный вызов переставляет срок.
function schedule(delayMs, durMin) {
  const ms = Math.max(10 * 1000, Math.min(Number(delayMs) || 0, 60 * 60 * 1000));
  if (_soonTimer) clearTimeout(_soonTimer);
  _soonAt = Date.now() + ms;
  _plannedDur = _clampDur(durMin);
  _soonTimer = setTimeout(() => { _soonTimer = null; _soonAt = 0; set(true); }, ms);
  if (_soonTimer.unref) _soonTimer.unref();
  _broadcastSoon();
  const min = Math.max(1, Math.round(ms / 60000));
  const durTxt = _plannedDur ? fmtDur(_plannedDur) : '';
  if (_io) {
    _io.emit('chatMsg', { username: 'СОБЫТИЕ',
      text: `🔧 Через ${min} мин. начнутся технические работы`
        + (durTxt ? `, примерно на ${durTxt}` : '')
        + ` — игра будет недоступна. Завершите бои и сделки!`,
      time: new Date().toISOString() });
  }
  ops.send('alerts', `⏳ <b>Техработы через ${min} мин.</b> — режим включится сам`
    + (durTxt ? ` · продлятся ~${durTxt}` : '')).catch(() => {});
  return _soonAt;
}

function cancelSchedule() { return _clearSchedule(true); }
function scheduledAt() { return _soonAt || null; }
function plannedDur() { return _soonAt ? (_plannedDur || null) : null; }
// «40 мин», «1 ч», «1 ч 30 мин» — для объявлений в чат.
function fmtDur(min) {
  const h = Math.floor(min / 60), m = min % 60;
  return h ? (m ? `${h} ч ${m} мин` : `${h} ч`) : `${m} мин`;
}

// Только что вошедшему — текущий отсчёт, если он идёт.
function sendSoonTo(socket) {
  if (_soonAt && socket) socket.emit('maintenanceSoon', _soonPayload());
}

// Путь наружу — чтобы админка и проверки могли сказать, ГДЕ лежит флаг, а не
// только включён он или нет.
module.exports = { isOn, set, attach, schedule, cancelSchedule, scheduledAt, sendSoonTo,
  until, payload, setDuration, plannedDur, fmtDur, DUR_DEFAULT, FLAG_PATH };
