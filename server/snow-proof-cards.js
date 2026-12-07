'use strict';
// ── Еженедельные задания «Мороза»: комментарий — карточки для админов ───────
// Игрок присылает ссылку на свой комментарий с упоминанием LIBERTY в одной из
// сетей (X, YouTube, Facebook, Telegram — FROST_TASKS в shared/definitions.js)
// и фото (скриншот) этого комментария. Комментарий — под постом по теме
// Mini Apps, крипты или игр. repos/frosttasks.js submit записывает заявку на
// эту неделю, сюда приходит фото с подписью (ссылка, условия) и двумя
// кнопками — как заявка «Дружбы»
// (server/friend-cards.js). «Принять» — награда задания, один раз за неделю;
// «Отклонить» — игрок может прислать другую ссылку. После решения карточка
// переписывается: кнопки уходят, вписываются итог, админ и время.
//
// callback_data: sp:ok:<playerId>:<номер задания>:<неделя>  /  sp:no:…

const ops = require('./tg-ops');
const { tx } = require('./db');
const ft = require('./db/repos/frosttasks');
const { FROST_TASKS, frostTask } = require('../shared/definitions');

const esc = ops.esc;
function when(d) { return new Date(d || Date.now()).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'; }

function caption(r) {
  const task = frostTask(r.taskId) || { name: r.taskId, reward: 0 };
  return [
    `💬 <b>Задание «Мороз»: ${esc(task.name)}</b>`,
    '',
    `👤 Игрок: <b>${esc(r.username || '?')}</b> · id ${r.playerId} · tg <code>${esc(r.telegramId || '')}</code>`,
    `🔗 Ссылка: ${esc(r.url || '')}`,
    `📅 Неделя: ${esc(r.period || '')}`,
    `🎁 Награда: <b>${task.reward} снежинок</b>`,
    '',
    'Проверьте: на фото и по ссылке — комментарий этого игрока; в нём упомянута игра LIBERTY '
      + 'и есть ссылка на игру (t.me/… бота LIBERTY); пост, под которым он оставлен, — про Mini Apps, крипту или игры.',
    `🕐 ${when()}`,
  ].join('\n');
}

function buttons(r) {
  const idx = FROST_TASKS.findIndex(t => t.id === r.taskId);
  const tail = `${r.playerId}:${idx}:${r.period}`;
  return [[{ text: '✅ Принять', callback_data: `sp:ok:${tail}` }, { text: '🚫 Отклонить', callback_data: `sp:no:${tail}` }]];
}

async function postProof(r, photo) {
  try {
    // С фото — фото с подписью; без него (старые клиенты до выкатки) — текст
    // с превью ссылки, как раньше.
    const msg = photo
      ? await ops.sendPhoto('withdrawals', photo, caption(r), { buttons: buttons(r) })
      : await ops.send('withdrawals', caption(r), { buttons: buttons(r), disablePreview: false });
    if (!msg) ops.alert('snowProof.card', 'Заявка задания «Мороз» не дошла до админов', `игрок ${r.playerId}`).catch(() => {});
    return msg;
  } catch (err) {
    console.error('[snow-proof] post:', err.message);
    return null;
  }
}

// null — не наша кнопка.
async function handleCallback(cq, { notify } = {}) {
  const m = /^sp:(ok|no):(\d+):(\d+):([\w-]+)$/.exec(String(cq.data || ''));
  if (!m) return null;
  const approve = m[1] === 'ok', playerId = Number(m[2]);
  const task = FROST_TASKS[Number(m[3])], period = m[4];
  const adminId = String(cq.from && cq.from.id || '');
  if (!ops.isAdmin(adminId)) { await ops.answerCallback(cq.id, 'Недостаточно прав', true); return 'denied'; }
  if (!task) { await ops.answerCallback(cq.id, 'Задание не найдено', true); return 'error'; }
  const who = cq.from && (cq.from.username ? '@' + cq.from.username : cq.from.first_name) || adminId;
  let res;
  try { res = await tx(t => ft.decide(t, playerId, task.id, period, approve, who)); }
  catch (err) { await ops.answerCallback(cq.id, `Ошибка: ${err.userMessage || err.message}`.slice(0, 190), true); return 'error'; }
  const msgId = cq.message && cq.message.message_id;
  // У карточки с фото текст — подпись (caption), и правится она своим методом.
  const isPhoto = !!(cq.message && cq.message.photo);
  const base = esc(String((cq.message && (isPhoto ? cq.message.caption : cq.message.text)) || '💬 Задание «Мороз»'));
  const rewrite = html => (isPhoto ? ops.editCaption(msgId, html) : ops.editMessage(msgId, html));
  if (!res) {
    await ops.answerCallback(cq.id, 'Заявка уже обработана');
    if (msgId) await rewrite(base).catch(() => {});
    return 'noop';
  }
  await ops.answerCallback(cq.id, approve ? `✅ Выдано ${task.reward} снежинок` : '🚫 Отклонено');
  if (msgId) {
    const tail = ['', approve ? '✅ <b>ПРИНЯТО</b>' : '🚫 <b>ОТКЛОНЕНО</b>', `🕐 ${when()}`, `👮 ${esc(who)}`].join('\n');
    await rewrite(base + '\n' + tail).catch(() => {});
  }
  if (typeof notify === 'function') {
    try { await notify(playerId, { taskId: task.id, approved: approve, qty: approve ? task.reward : 0, pending: res.pending || 0 }); }
    catch { /* игрок узнает при следующем открытии окна */ }
  }
  return 'done';
}

module.exports = { caption, buttons, postProof, handleCallback };
