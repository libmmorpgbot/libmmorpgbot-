'use strict';
// ── Голосовые сообщения чата (миграция 061) ─────────────────────────────────
// Два шага, как у предмета в чате: сначала запись загружается и получает
// случайный токен (upload), потом сообщение ссылается на неё (claim). Так
// голосовое проходит ровно тем же путём, что и текст, — кулдаун, мут/бан,
// клан, личные, — а не отдельной дорогой, на которой что-то из этого забыли.
//
// Токен — 128 случайных бит: по нему запись и раздаётся (GET /api/voice/:t).
// Угадать его нельзя, а знает его только тот, кому пришло сообщение.

const crypto = require('crypto');
const { query } = require('../index');

const MAX_BYTES = 160 * 1024;          // ~30 с Opus при 32 кбит/с с запасом
const MAX_DUR_MS = 30000;
const MIN_DUR_MS = 500;
const PER_HOUR = 60;                   // загрузок на игрока в час
const CLAIM_WINDOW_MIN = 10;           // загруженное, но не отправленное — сгорает
const KEEP_DAYS = 14;

class VoiceError extends Error {
  constructor(code, msg) { super(msg); this.code = code; this.userMessage = msg; }
}
const err = (code, msg) => { throw new VoiceError(code, msg); };

// Что это за файл — по первым байтам, а не по тому, что сказал клиент.
// Браузеры пишут WebM/Opus (Chrome, Android), Ogg/Opus (Firefox) и MP4/AAC
// (Safari, iOS); больше ничего не принимаем.
function sniffMime(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'audio/webm';
  if (buf.toString('latin1', 0, 4) === 'OggS') return 'audio/ogg';
  if (buf.toString('latin1', 4, 8) === 'ftyp') return 'audio/mp4';
  return null;
}

function _asBuffer(data) {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof ArrayBuffer) return Buffer.from(data);
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return null;
}

async function upload(db, playerId, data, durMs) {
  const buf = _asBuffer(data);
  if (!buf || !buf.length) err('empty', 'Пустая запись');
  if (buf.length > MAX_BYTES) err('too_big', 'Запись слишком большая');
  const mime = sniffMime(buf);
  if (!mime) err('format', 'Неподдерживаемый формат записи');
  const dur = Math.round(Number(durMs));
  if (!Number.isFinite(dur) || dur < MIN_DUR_MS) err('short', 'Слишком короткая запись');
  const d = Math.min(MAX_DUR_MS, dur);
  const { rows: [c] } = await query(db, `
    SELECT count(*)::int AS n FROM chat_voice
     WHERE player_id = $1 AND created_at > now() - interval '1 hour'`, [playerId]);
  if (c.n >= PER_HOUR) err('rate', 'Слишком много голосовых, попробуйте позже');
  const token = crypto.randomBytes(16).toString('hex');
  await query(db, `
    INSERT INTO chat_voice (token, player_id, mime, dur_ms, data)
    VALUES ($1, $2, $3, $4, $5)`, [token, playerId, mime, d, buf]);
  return { t: token, d };
}

// Запись становится частью сообщения. Только своя, только свежая и только
// один раз: одну загрузку нельзя разослать десятью сообщениями в обход
// кулдауна на загрузку.
async function claim(db, playerId, token) {
  if (typeof token !== 'string' || !/^[0-9a-f]{32}$/.test(token)) return null;
  const { rows } = await query(db, `
    UPDATE chat_voice SET used = true
     WHERE token = $1 AND player_id = $2 AND NOT used
       AND created_at > now() - make_interval(mins => $3)
     RETURNING dur_ms`, [token, playerId, CLAIM_WINDOW_MIN]);
  return rows.length ? { t: token, d: Number(rows[0].dur_ms) } : null;
}

async function fetchVoice(db, token) {
  if (typeof token !== 'string' || !/^[0-9a-f]{32}$/.test(token)) return null;
  const { rows } = await query(db, `
    SELECT mime, data FROM chat_voice WHERE token = $1 AND used`, [token]);
  return rows.length ? { mime: rows[0].mime, data: rows[0].data } : null;
}

// Старые записи и брошенные загрузки. Сообщение в истории остаётся — клиент
// покажет «запись удалена».
async function purge(db) {
  const { rowCount } = await query(db, `
    DELETE FROM chat_voice
     WHERE created_at < now() - make_interval(days => $1)
        OR (NOT used AND created_at < now() - interval '1 hour')`, [KEEP_DAYS]);
  return rowCount;
}

module.exports = { upload, claim, fetchVoice, purge, sniffMime, VoiceError, MAX_BYTES, MAX_DUR_MS };
