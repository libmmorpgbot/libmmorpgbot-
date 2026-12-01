'use strict';
// ── Talking to a PLAYER, as the game bot ────────────────────────────────────
//
// server/tg-ops.js is the operators' feed and its token is
// `TG_OPS_BOT_TOKEN || TG_BOT_TOKEN`. That fallback is exactly why its dm()
// cannot be reused for a message to a player: on the deployment shape the
// owner runs the ops bot is a SEPARATE bot, so anything sent through it
// arrives from an account the player has never opened a chat with — and
// Telegram refuses every one of those with 403. Silently, because dm() returns
// null on failure and nothing looks at it. A message to a player has to come
// from the bot whose chat they pressed START in, and that is TG_BOT_TOKEN and
// only TG_BOT_TOKEN.
//
// So: one transport, one token, one gate.
//
// ── the gate is the SAME gate, deliberately ────────────────────────────────
// OPS_LIVE exists because every integration test calls app.boot(), and boot()
// starts the workers — so each run announced itself in the operators' channel
// and opened a second getUpdates poll, which takes the withdrawal buttons away
// from the live server. The same sentence with "player" in it is worse, not
// better: a detector that walks the referral flow would send a real welcome
// message, from the real bot, to a real person, in the middle of a test run.
//
// Reusing OPS_LIVE rather than inventing a TG_GAME_LIVE beside it means there
// is ONE switch to get wrong instead of two, and everything already sets it:
// dev/sync.sh overrides `NODE_ENV=test OPS_LIVE=0` after sourcing the
// production env, and every detector that boots a server repeats that at the
// top of its own file. A new variable would have been unset in all of them.
const ops = require('./tg-ops');
const players = require('./db/repos/players');
const { _tgEsc } = require('./security');

// Read at CALL time, not at module load — the same trap tg-ops.js documents
// for isLive(). A constant computed on require() depends on whether the caller
// set the variable before or after the first import of this file, which is an
// ordering nobody can see and every test would get wrong once.
function token() { return process.env.TG_BOT_TOKEN || ''; }

function isLive() {
  const on = process.env.OPS_LIVE === '1'
    || (process.env.OPS_LIVE !== '0' && process.env.NODE_ENV === 'production');
  return on && !!token();
}

// sent — reached the player
// skipped — the gate was shut (a test run, or no token configured)
// blocked — Telegram said no, and the player is the reason: they never pressed
//           START, or they blocked the bot. Not a fault.
// failed — anything else
const _stats = { sent: 0, skipped: 0, blocked: 0, failed: 0, throttled: 0 };

// ── не заваливать Telegram ──────────────────────────────────────────────────
// «Too Many Requests: retry after 96» — Telegram притормозил бота, и каждая
// попытка до конца паузы падала снова, по оповещению на каждую: 50 в минуту.
// Три предохранителя:
//   1. пауза Telegram: после 429 до её конца не шлём ничего и не алертим;
//   2. на один чат — не чаще раза в CHAT_GAP_MS и не больше CHAT_PER_MIN в
//      минуту (Telegram сам ставит предел ~1/с на чат; спам /start и пачка
//      рефералов к одному игроку упирались именно в него);
//   3. на весь бот — не больше GLOBAL_PER_SEC в секунду (предел Telegram ~30).
// Лишнее не ставится в очередь, а пропускается с записью в журнал: это
// уведомления, а не платежи, и очередь на тысячи сообщений хуже их потери.
const CHAT_GAP_MS = 2000;
const CHAT_PER_MIN = 12;
const GLOBAL_PER_SEC = 25;
let _floodUntil = 0;
let _floodAlerted = 0;
const _chatLog = new Map();     // chatId -> [время отправки, …] за последнюю минуту
let _secStamp = 0, _secCount = 0;
function _throttleReason(chatId, now) {
  if (now < _floodUntil) return `пауза Telegram ещё ${Math.ceil((_floodUntil - now) / 1000)} с`;
  const sec = Math.floor(now / 1000);
  if (sec !== _secStamp) { _secStamp = sec; _secCount = 0; }
  if (_secCount >= GLOBAL_PER_SEC) return 'лимит бота в секунду';
  const key = String(chatId);
  const log = (_chatLog.get(key) || []).filter(t => now - t < 60000);
  if (log.length && now - log[log.length - 1] < CHAT_GAP_MS) return 'слишком часто в этот чат';
  if (log.length >= CHAT_PER_MIN) return 'лимит на чат в минуту';
  log.push(now); _chatLog.set(key, log);
  _secCount++;
  // Память не растёт без конца: старые чаты выметаются при каждом тысячном.
  if (_chatLog.size > 5000) for (const [k, v] of _chatLog) if (!v.length || now - v[v.length - 1] > 60000) _chatLog.delete(k);
  return null;
}
function _retryAfter(res) {
  const p = res && res.parameters && Number(res.parameters.retry_after);
  if (Number.isFinite(p) && p > 0) return p;
  const m = /retry after (\d+)/i.exec(String((res && res.description) || ''));
  return m ? Number(m[1]) : 30;
}

async function _api(method, body) {
  try {
    const res = await fetch(`https://api.telegram.org/bot${token()}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return await res.json();
  } catch (err) {
    // Never throw out of here — same rule as tg-ops._api. A welcome message
    // that could not be sent must not become an exception inside whatever was
    // trying to send it.
    console.error('[tg-game]', method, err.message);
    return { ok: false, description: err.message };
  }
}

// Returns a described outcome rather than tg-ops's null-on-anything: a caller
// that wants to know whether the player actually heard from the bot — and
// dev/referral-check.js, which has to prove that a test run heard nothing at
// all — cannot tell "the gate was shut" from "Telegram refused" if both are
// null.
//
// ── the permission gate is the CALLER'S, not this function's ───────────────
// players.canMessage (repos/players.js, migration 013) records whether a
// player has let the bot write to them, and an UNSOLICITED message must check
// it first. This function deliberately does not, because not every send is
// unsolicited: a reply to the /start the player just typed is Telegram's own
// definition of solicited, needs no grant, and gating it would answer the
// first message anybody ever sends the bot with silence.
async function send(chatId, html, { buttons = null, disablePreview = true, quiet = false } = {}) {
  if (!chatId) return { ok: false, skipped: true, description: 'нет чата' };

  if (!isLive()) {
    _stats.skipped++;
    // Printed rather than swallowed, for the same reason tg-ops prints its
    // held-back sends: a test that expected the bot to answer should be able
    // to see that it tried, and what it would have said. Scrubbed because the
    // text is built from player-supplied names.
    console.log(`[tg-game] (не отправлено, OPS_LIVE выключен) → ${chatId}: `
      + ops.scrub(String(html)).replace(/\n/g, ' ').slice(0, 160));
    return { ok: false, skipped: true, description: 'OPS_LIVE выключен' };
  }

  const now = Date.now();
  const why = _throttleReason(chatId, now);
  if (why) {
    _stats.throttled++;
    console.log(`[tg-game] ${chatId}: пропущено — ${why}`);
    return { ok: false, throttled: true, description: why };
  }

  const body = {
    chat_id: String(chatId),
    // scrub() before anything leaves the process: an error string interpolated
    // into a message can carry the API URL, and that URL carries the token.
    text: ops.scrub(String(html)),
    parse_mode: 'HTML',
    link_preview_options: { is_disabled: disablePreview },
  };
  if (buttons) body.reply_markup = { inline_keyboard: buttons };

  const res = await _api('sendMessage', body);
  if (res.ok) { _stats.sent++; return { ok: true, result: res.result }; }

  const desc = String(res.description || '');
  // 403 is the PLAYER, not a fault. They never pressed START, or they blocked
  // the bot afterwards. Counted and printed so it can be read off /health, and
  // deliberately NOT alerted: it is somebody exercising a choice, and an
  // alerts topic that fills with other people's choices is one nobody reads.
  if (res.error_code === 403
      || /blocked|can't initiate|chat not found|deactivated|user is deactivated/i.test(desc)) {
    _stats.blocked++;
    console.log(`[tg-game] ${chatId}: не доставлено — ${desc}`);
    return { ok: false, blocked: true, description: desc };
  }

  // 429 — Telegram велел подождать. Ждём, а операторам говорим ОДИН раз за
  // паузу, а не на каждое сообщение, которое в неё попало.
  if (res.error_code === 429 || /too many requests/i.test(desc)) {
    const wait = _retryAfter(res);
    _floodUntil = Math.max(_floodUntil, Date.now() + wait * 1000);
    _stats.throttled++;
    console.warn(`[tg-game] ${chatId}: Telegram притормозил бота на ${wait} с`);
    if (Date.now() - _floodAlerted > 10 * 60 * 1000) {
      _floodAlerted = Date.now();
      ops.alert('tg.game.flood', `Telegram притормозил игрового бота на ${wait} с`,
        'Сообщения игрокам в это время пропускаются (уведомления, приветствия). Это предохранитель, ошибкой не считается.',
        { чат: String(chatId) }).catch(() => {});
    }
    return { ok: false, throttled: true, description: desc };
  }

  _stats.failed++;
  console.error(`[tg-game] ${chatId}: НЕ ОТПРАВЛЕНО (${desc})`);
  // A bot that cannot write to anyone is a bot whose token was revoked or
  // whose messages are malformed, and both look like silence from outside.
  // quiet — массовая рассылка: она сама присылает итог с первой ошибкой, и
  // сообщение операторам на КАЖДОГО получателя завалило бы канал.
  if (!quiet) {
    ops.alert('tg.game.send', 'Игровой бот не смог отправить сообщение', desc,
      { чат: String(chatId) }).catch(() => {});
  }
  return { ok: false, description: desc };
}

// ── «твой друг зашёл» ────────────────────────────────────────────────────────
// The in-game 'friendJoined' socket event (app.js's login path, tg-webhook's
// bot /start path) only reaches a referrer who happens to have the Mini App
// open at that exact moment — which is the uncommon case. Most invites are
// sent, forgotten, and the referrer finds out (if ever) next time they open
// the app themselves. This is the other half: a real message from the bot,
// so "кто-то зашёл по моей ссылке" reaches them whether or not they are online.
//
// Unsolicited — the referrer did nothing just now to trigger it — so
// canMessage is checked HERE rather than left to either call site, per the
// rule send() above documents. Both call sites reach a friend joining exactly
// the same way, so the gate and the wording live in one place instead of two
// copies that could drift apart.
// Пачкой: если по ссылке одного игрока заходят подряд многие (накрутка или
// просто удачный пост), он получает ОДНО сообщение в FRIEND_BATCH_MS со
// списком, а не по сообщению на каждого — те и упирались в лимит Telegram.
const FRIEND_BATCH_MS = 60 * 1000;
const _friendBatch = new Map();   // referrerTelegramId -> { names: [], timer }
async function notifyFriendJoined(referrerId, referrerTelegramId, friendUsername) {
  if (!referrerId || !referrerTelegramId) return;
  if (!await players.canMessage(null, referrerId)) return;
  const key = String(referrerTelegramId);
  const name = friendUsername ? `@${_tgEsc(friendUsername)}` : 'Друг';
  const b = _friendBatch.get(key);
  if (b) { b.names.push(name); return; }
  // Первый — сразу, остальные за минуту — одним сообщением в её конце.
  const fresh = { names: [], timer: null };
  _friendBatch.set(key, fresh);
  fresh.timer = setTimeout(() => {
    _friendBatch.delete(key);
    if (!fresh.names.length) return;
    const list = fresh.names.slice(0, 10).join(', ') + (fresh.names.length > 10 ? ` и ещё ${fresh.names.length - 10}` : '');
    send(key, `👥 По вашей ссылке зашли ещё ${fresh.names.length}: ${list}`).catch(() => {});
  }, FRIEND_BATCH_MS);
  if (fresh.timer.unref) fresh.timer.unref();
  await send(key, `👥 ${name} зашёл в игру по вашей ссылке!`);
}

// Surfaced on /health beside the ops feed's own numbers: "the bot stopped
// answering" and "the bot was never asked to answer" look identical from
// outside and have completely different causes.
function status() {
  return { configured: !!token(), live: isLive(), ..._stats };
}

module.exports = { send, isLive, status, notifyFriendJoined };
