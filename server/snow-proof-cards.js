'use strict';
// ── Задание «Мороза»: фото комментария — карточки для админов ───────────────
// Игрок присылает фото (скриншот комментария в любом паблике с упоминанием
// игры LIBERTY) → repos/snowevents.js submitProof записывает заявку, сюда
// приходит фото с подписью и двумя кнопками — как заявка «Дружбы»
// (server/friend-cards.js). «Принять» — SNOW_PROOF_REWARD снежинок, один раз;
// «Отклонить» — игрок может прислать другое фото. После решения подпись
// переписывается: кнопки уходят, вписываются итог, админ и время.
//
// callback_data: sp:ok:<playerId>  /  sp:no:<playerId>

const ops = require('./tg-ops');
const { tx } = require('./db');
const snow = require('./db/repos/snowevents');
const { SNOW_PROOF_REWARD } = require('../shared/definitions');

const esc = ops.esc;
function when(d) { return new Date(d || Date.now()).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'; }

function caption(r) {
  return [
    '📸 <b>Задание «Мороз»: комментарий о LIBERTY</b>',
    '',
    `👤 Игрок: <b>${esc(r.username || '?')}</b> · id ${r.playerId} · tg <code>${esc(r.telegramId || '')}</code>`,
    `🎁 Награда: <b>${SNOW_PROOF_REWARD} снежинок</b>`,
    '',
    'Проверьте: на фото комментарий в паблике, и в нём упомянута игра LIBERTY.',
    `🕐 ${when()}`,
  ].join('\n');
}

function buttons(playerId) {
  return [[{ text: '✅ Принять', callback_data: `sp:ok:${playerId}` }, { text: '🚫 Отклонить', callback_data: `sp:no:${playerId}` }]];
}

async function postProof(r, buf) {
  try {
    const msg = await ops.sendPhoto('withdrawals', buf, caption(r), { buttons: buttons(r.playerId) });
    if (!msg) ops.alert('snowProof.card', 'Фото задания «Мороз» не дошло до админов', `игрок ${r.playerId}`).catch(() => {});
    return msg;
  } catch (err) {
    console.error('[snow-proof] post:', err.message);
    return null;
  }
}

// null — не наша кнопка.
async function handleCallback(cq, { notify } = {}) {
  const m = /^sp:(ok|no):(\d+)$/.exec(String(cq.data || ''));
  if (!m) return null;
  const approve = m[1] === 'ok', playerId = Number(m[2]);
  const adminId = String(cq.from && cq.from.id || '');
  if (!ops.isAdmin(adminId)) { await ops.answerCallback(cq.id, 'Недостаточно прав', true); return 'denied'; }
  const who = cq.from && (cq.from.username ? '@' + cq.from.username : cq.from.first_name) || adminId;
  let res;
  try { res = await tx(t => snow.decideProof(t, playerId, approve, who)); }
  catch (err) { await ops.answerCallback(cq.id, `Ошибка: ${err.userMessage || err.message}`.slice(0, 190), true); return 'error'; }
  const msgId = cq.message && cq.message.message_id;
  const base = esc(String((cq.message && cq.message.caption) || '📸 Задание «Мороз»'));
  if (!res) {
    await ops.answerCallback(cq.id, 'Заявка уже обработана');
    if (msgId) await ops.editCaption(msgId, base).catch(() => {});
    return 'noop';
  }
  await ops.answerCallback(cq.id, approve ? `✅ Выдано ${SNOW_PROOF_REWARD} снежинок` : '🚫 Отклонено');
  if (msgId) {
    const tail = ['', approve ? '✅ <b>ПРИНЯТО</b>' : '🚫 <b>ОТКЛОНЕНО</b>', `🕐 ${when()}`, `👮 ${esc(who)}`].join('\n');
    await ops.editCaption(msgId, base + '\n' + tail).catch(() => {});
  }
  if (typeof notify === 'function') {
    try { await notify(playerId, { approved: approve, qty: approve ? SNOW_PROOF_REWARD : 0, pending: res.pending || 0 }); }
    catch { /* игрок узнает при следующем открытии окна */ }
  }
  return 'done';
}

module.exports = { caption, buttons, postProof, handleCallback };
