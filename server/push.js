'use strict';
// ── Пуш-уведомления Android-приложения (Firebase Cloud Messaging) ──────────
//
// Транспорт — FCM HTTP v1. Ключ — сервисный аккаунт Firebase целиком, JSON в
// переменной FCM_SERVICE_ACCOUNT (Firebase Console → Настройки проекта →
// Сервисные аккаунты → «Создать закрытый ключ»). Без неё модуль молчит: ни
// ошибок, ни запросов — как tg-game.js без токена бота.
//
// Тот же выключатель, что у бота (OPS_LIVE / NODE_ENV=production): проверки,
// которые поднимают сервер, не должны слать пуши живым людям.
//
// Токены пишет клиент приложения после входа (событие 'pushToken',
// server/handlers2/social.js), хранятся в push_tokens (миграция 065).
//
// Что шлётся:
//   * анонсы событий — те же, что бот рассылает в Telegram (modes.js
//     tgBroadcastAll → broadcastHtml);
//   * лот на рынке продан — продавцу, если он не в игре (handlers2/economy.js);
//   * пополнение GRAM зачислено — если игрок не в игре (app.js notifyCredited).
//
// В самом приложении два канала (LibertyApp.kt): «События» и «Личные» —
// игрок может выключить любой в настройках Android.
const crypto = require('crypto');
const { pool } = require('./db');

const _stats = { sent: 0, failed: 0, dropped: 0, skipped: 0 };
let _sa;          // разобранный сервисный аккаунт, null — нет/битый
let _tok = null;  // { value, exp }

function account() {
  if (_sa !== undefined) return _sa;
  try {
    const raw = process.env.FCM_SERVICE_ACCOUNT || '';
    const j = raw ? JSON.parse(raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8')) : null;
    _sa = j && j.client_email && j.private_key && j.project_id ? j : null;
  } catch (e) {
    console.error('[push] FCM_SERVICE_ACCOUNT не разбирается:', e.message);
    _sa = null;
  }
  return _sa;
}

function isLive() {
  const on = process.env.OPS_LIVE === '1'
    || (process.env.OPS_LIVE !== '0' && process.env.NODE_ENV === 'production');
  return on && !!account();
}

function b64url(buf) { return Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_'); }

// OAuth2 по сервисному аккаунту: подписанный JWT меняется на access token
// на час. Кэшируется до минуты до истечения.
let _tokP = null; // запрос токена в полёте — один на всех параллельных
function accessToken() {
  if (_tok && _tok.exp > Date.now() + 60000) return Promise.resolve(_tok.value);
  if (!_tokP) _tokP = _fetchToken().finally(() => { _tokP = null; });
  return _tokP;
}
async function _fetchToken() {
  const sa = account();
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({
    iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: sa.token_uri || 'https://oauth2.googleapis.com/token', iat: now, exp: now + 3600,
  }));
  const sig = b64url(crypto.createSign('RSA-SHA256').update(`${head}.${claim}`).sign(sa.private_key));
  const res = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${head}.${claim}.${sig}` }),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) throw new Error(`oauth ${res.status}: ${j.error || ''} ${j.error_description || ''}`.trim());
  _tok = { value: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return _tok.value;
}

// Одно устройство. true — доставлено в FCM; токен, который FCM не знает,
// удаляется из базы.
async function sendToToken(token, { title, body, channel = 'events', tag = null, data = {} }) {
  if (!isLive()) { _stats.skipped++; return false; }
  const sa = account();
  const message = {
    token,
    notification: { title: String(title).slice(0, 120), body: String(body || '').slice(0, 500) },
    data: Object.fromEntries(Object.entries({ channel, ...data }).map(([k, v]) => [k, String(v)])),
    android: {
      priority: 'high',
      ttl: channel === 'events' ? '3600s' : '86400s',
      notification: { channel_id: channel, icon: 'ic_stat_liberty', color: '#EEC379', ...(tag ? { tag } : {}) },
    },
  };
  try {
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message }),
    });
    if (res.ok) { _stats.sent++; return true; }
    const j = await res.json().catch(() => ({}));
    const code = (j.error && (j.error.details || []).map(d => d.errorCode).find(Boolean)) || (j.error && j.error.status) || '';
    if (res.status === 404 || code === 'UNREGISTERED' || code === 'INVALID_ARGUMENT') {
      _stats.dropped++;
      await pool().query('DELETE FROM push_tokens WHERE token = $1', [token]).catch(() => {});
      return false;
    }
    if (res.status === 401) _tok = null;
    _stats.failed++;
    console.error('[push] FCM', res.status, code, (j.error && j.error.message) || '');
    return false;
  } catch (e) {
    _stats.failed++;
    console.error('[push] send:', e.message);
    return false;
  }
}

async function _sendAll(tokens, msg) {
  // FCM v1 — по запросу на устройство; десяток параллельно.
  let i = 0, ok = 0;
  const worker = async () => { while (i < tokens.length) { const tk = tokens[i++]; if (await sendToToken(tk, msg)) ok++; } };
  await Promise.all(Array.from({ length: Math.min(10, tokens.length) }, worker));
  return ok;
}

async function sendToPlayer(playerId, msg) {
  if (!isLive() || !playerId) return 0;
  const { rows } = await pool().query('SELECT token FROM push_tokens WHERE player_id = $1', [playerId]);
  return _sendAll(rows.map(r => r.token), msg);
}

async function sendToTelegramId(telegramId, msg) {
  if (!isLive() || !telegramId) return 0;
  const { rows } = await pool().query(
    'SELECT t.token FROM push_tokens t JOIN players p ON p.id = t.player_id WHERE p.telegram_id = $1', [String(telegramId)]);
  return _sendAll(rows.map(r => r.token), msg);
}

async function broadcast(msg) {
  if (!isLive()) return 0;
  const { rows } = await pool().query(
    'SELECT t.token FROM push_tokens t JOIN players p ON p.id = t.player_id WHERE NOT p.banned');
  return _sendAll(rows.map(r => r.token), msg);
}

// Текст бота (HTML: «⚔️ <b>Заголовок</b>\n\nтекст») → заголовок и текст пуша.
function fromHtml(html) {
  const s = String(html || '');
  const m = s.match(/^([\s\S]*?)<b>([\s\S]*?)<\/b>/);
  const strip = x => x.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
  if (m) {
    const title = strip(m[1] + m[2]);
    const body = strip(s.slice(m[0].length)).replace(/\n{2,}/g, '\n');
    return { title, body };
  }
  const lines = strip(s).split('\n').filter(Boolean);
  return { title: lines[0] || 'LIBERTY', body: lines.slice(1).join('\n') };
}

function broadcastHtml(html, extra = {}) {
  return broadcast({ ...fromHtml(html), channel: 'events', ...extra });
}

async function register(db, playerId, token, platform, appVer) {
  const tk = String(token || '');
  if (!/^[\w:.-]{20,4096}$/.test(tk)) return false;
  await require('./db').query(db, `
    INSERT INTO push_tokens (token, player_id, platform, app_ver) VALUES ($1, $2, $3, $4)
    ON CONFLICT (token) DO UPDATE SET player_id = EXCLUDED.player_id, platform = EXCLUDED.platform,
      app_ver = EXCLUDED.app_ver, updated_at = now()`,
  [tk, playerId, String(platform || 'android').slice(0, 16), appVer ? String(appVer).slice(0, 32) : null]);
  return true;
}

function status() { return { live: isLive(), configured: !!account(), ..._stats }; }

module.exports = { isLive, sendToToken, sendToPlayer, sendToTelegramId, broadcast, broadcastHtml, fromHtml, register, status };
