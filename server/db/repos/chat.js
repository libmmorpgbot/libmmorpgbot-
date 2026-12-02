'use strict';
// ── Clan chat and direct messages ──────────────────────────────────────────
// Both were Maps in the process. Not caches — the Map was the store, so every
// restart erased every conversation, and two players connected to the same
// server could see different histories after a reconnect.
//
// The rate limit lives with the handler rather than here: it is a property of
// a connection, not of the data.

const { query, hasColumn } = require('../index');

// Предмет, показанный в чате (миграция 060). Снимок, а не ссылка на строку:
// предмет могут продать, заточить или разобрать, а сообщение должно показывать
// то, что было в момент отправки. До миграции колонки нет — пишем без неё.
const _itemCol = (table) => hasColumn(table, 'item').catch(() => false);
const _voiceCol = (table) => hasColumn(table, 'voice').catch(() => false);
const _objOut = (v) => (v && typeof v === 'object' ? v : undefined);

// Вложения сообщения: предмет (060) и голосовое (061). Колонка, которой ещё
// нет, просто не пишется и не читается.
async function _extraCols(table, extra) {
  const cols = [], vals = [];
  if (extra && extra.item && await _itemCol(table)) { cols.push('item'); vals.push(JSON.stringify(extra.item)); }
  if (extra && extra.voice && await _voiceCol(table)) { cols.push('voice'); vals.push(JSON.stringify(extra.voice)); }
  return { cols, vals };
}
async function _selectExtra(table, prefix = '') {
  return `${await _itemCol(table) ? `, ${prefix}item` : ''}${await _voiceCol(table) ? `, ${prefix}voice` : ''}`;
}
function _extraOut(r) {
  const o = {};
  const item = _objOut(r.item), voice = _objOut(r.voice);
  if (item) o.item = item;
  if (voice) o.voice = voice;
  return o;
}
// Вставка с вложениями: base — обычные колонки и значения.
async function _insertMsg(db, table, baseCols, baseVals, extra) {
  const { cols, vals } = await _extraCols(table, extra);
  const all = [...baseCols, ...cols];
  const ph = all.map((_, i) => `$${i + 1}`).join(', ');
  const { rows } = await query(db, `INSERT INTO ${table} (${all.join(', ')}) VALUES (${ph}) RETURNING id, created_at`,
    [...baseVals, ...vals]);
  const stored = {};
  if (cols.includes('item')) stored.item = extra.item;
  if (cols.includes('voice')) stored.voice = extra.voice;
  return { row: rows[0], stored };
}

// Общий чат. Обработчик (handlers2/social.js) писал сам; теперь здесь, чтобы
// вложения хранились одинаково во всех трёх каналах.
async function postGlobal(db, playerId, username, text, extra = null) {
  const { row, stored } = await _insertMsg(db, 'chat_messages', ['player_id', 'username', 'text'], [playerId, username, text], extra);
  return { id: Number(row.id), username, text, time: row.created_at, ...stored };
}
async function globalHistory(db, limit = 50) {
  const { rows } = await query(db, `
    SELECT m.username, m.text, m.created_at, p.telegram_id${await _selectExtra('chat_messages', 'm.')}
      FROM chat_messages m LEFT JOIN players p ON p.id = m.player_id
     ORDER BY m.id DESC LIMIT $1`, [Math.min(200, limit)]);
  return rows.reverse().map(r => ({ username: r.username, text: r.text, time: r.created_at, telegramId: r.telegram_id, ..._extraOut(r) }));
}

class ChatError extends Error {
  constructor(code, msg) { super(msg); this.code = code; this.userMessage = msg; }
}
const err = (code, msg) => { throw new ChatError(code, msg); };

// ── clan ────────────────────────────────────────────────────────────────────
async function postClan(db, clanId, playerId, username, text, extra = null) {
  const { row, stored } = await _insertMsg(db, 'clan_chat', ['clan_id', 'player_id', 'username', 'text'],
    [clanId, playerId, username, text], extra);
  return { id: Number(row.id), username, text, time: row.created_at, ...stored };
}

async function clanHistory(db, clanId, limit = 50) {
  const { rows } = await query(db, `
    SELECT username, text, created_at${await _selectExtra('clan_chat')} FROM clan_chat
     WHERE clan_id = $1 ORDER BY id DESC LIMIT $2`, [clanId, Math.min(200, limit)]);
  return rows.reverse().map(r => ({ username: r.username, text: r.text, time: r.created_at, ..._extraOut(r) }));
}

// ── direct ──────────────────────────────────────────────────────────────────
// Who a name belongs to. Case-insensitive because the client's "написать
// @Имя" box is typed by hand, and exact-match-only turns a capital letter into
// "Пользователь не найден".
async function playerByUsername(db, username) {
  const u = String(username || '').replace(/^@/, '').trim();
  if (!u) return null;
  const { rows } = await query(db, `
    SELECT id, username, telegram_id FROM players
     WHERE lower(username) = lower($1)
     ORDER BY (username = $1) DESC, id
     LIMIT 1`, [u]);
  return rows.length ? { id: Number(rows[0].id), username: rows[0].username, telegramId: rows[0].telegram_id } : null;
}

const pair = (a, b) => (a < b ? [a, b] : [b, a]);

async function sendDirect(db, fromId, fromUsername, toId, text, extra = null) {
  if (fromId === toId) err('self', 'Нельзя написать самому себе');
  const [lo, hi] = pair(fromId, toId);
  const { row, stored } = await _insertMsg(db, 'direct_messages', ['pair_lo', 'pair_hi', 'sender_id', 'username', 'text'],
    [lo, hi, fromId, fromUsername, text], extra);
  return { id: Number(row.id), username: fromUsername, text, time: row.created_at, ...stored };
}

async function directHistory(db, aId, bId, limit = 50) {
  const [lo, hi] = pair(aId, bId);
  const { rows } = await query(db, `
    SELECT username, text, created_at${await _selectExtra('direct_messages')} FROM direct_messages
     WHERE pair_lo = $1 AND pair_hi = $2 ORDER BY id DESC LIMIT $3`,
    [lo, hi, Math.min(200, limit)]);
  return rows.reverse().map(r => ({ username: r.username, text: r.text, time: r.created_at, ..._extraOut(r) }));
}

module.exports = { postGlobal, globalHistory, postClan, clanHistory, playerByUsername, sendDirect, directHistory, ChatError };
