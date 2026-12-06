'use strict';
// ── Еженедельные задания «Мороза»: ссылка на комментарий — карточки для админов ──
// Игрок присылает ссылку на свой комментарий с упоминанием LIBERTY в одной из
// сетей (X, YouTube, Facebook, Telegram — FROST_TASKS в shared/definitions.js)
// → repos/frosttasks.js submit записывает заявку на эту неделю, сюда приходит
// карточка со ссылкой и двумя кнопками — как заявка «Дружбы»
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
    `🔗 Комментарий: ${esc(r.url || '')}`,
    `📅 Неделя: ${esc(r.period || '')}`,
    `🎁 Награда: <b>${task.reward} снежинок</b>`,
    '',
    'Проверьте: по ссылке комментарий этого игрока, и в нём упомянута игра LIBERTY.',
    `🕐 ${when()}`,
  ].join('\n');
}

function buttons(r) {
  const idx = FROST_TASKS.findIndex(t => t.id === r.taskId);
  const tail = `${r.playerId}:${idx}:${r.period}`;
  return [[{ text: '✅ Принять', callback_data: `sp:ok:${tail}` }, { text: '🚫 Отклонить', callback_data: `sp:no:${tail}` }]];
}

async function postProof(r) {
  try {
    // Превью ссылки включено: админ видит комментарий, не открывая его.
    const msg = await ops.send('withdrawals', caption(r), { buttons: buttons(r), disablePreview: false });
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
  const base = esc(String((cq.message && cq.message.text) || '💬 Задание «Мороз»'));
  if (!res) {
    await ops.answerCallback(cq.id, 'Заявка уже обработана');
    if (msgId) await ops.editMessage(msgId, base).catch(() => {});
    return 'noop';
  }
  await ops.answerCallback(cq.id, approve ? `✅ Выдано ${task.reward} снежинок` : '🚫 Отклонено');
  if (msgId) {
    const tail = ['', approve ? '✅ <b>ПРИНЯТО</b>' : '🚫 <b>ОТКЛОНЕНО</b>', `🕐 ${when()}`, `👮 ${esc(who)}`].join('\n');
    await ops.editMessage(msgId, base + '\n' + tail).catch(() => {});
  }
  if (typeof notify === 'function') {
    try { await notify(playerId, { taskId: task.id, approved: approve, qty: approve ? task.reward : 0, pending: res.pending || 0 }); }
    catch { /* игрок узнает при следующем открытии окна */ }
  }
  return 'done';
}

module.exports = { caption, buttons, postProof, handleCallback };
