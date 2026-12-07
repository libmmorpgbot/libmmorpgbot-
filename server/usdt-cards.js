'use strict';
// ── Пополнение USDT TRC-20: карточки ручной проверки для админов ───────────
// Игрок получил точную сумму («копейки» делают её уникальной), перевёл и нажал
// «Я оплатил» (repos/usdt.js claim). Сюда приходит карточка в тему депозитов:
// игрок, точная сумма, GRAM по зафиксированному курсу, кошелёк и ссылки на
// tronscan. Админ сверяет, что перевод на эту сумму пришёл, и жмёт:
//   «Принять»   — GRAM игроку (и 5% пригласившему), один раз;
//   «Отклонить» — ничего не начисляется, игрок видит отказ.
// После решения карточка переписывается: кнопки уходят, вписываются итог,
// админ и время — как у заявок «Дружбы» и заданий «Мороза».
//
// callback_data: ud:ok:<id заявки>  /  ud:no:<id заявки>

const ops = require('./tg-ops');
const { tx } = require('./db');
const usdt = require('./db/repos/usdt');

const esc = ops.esc;
function when(d) { return new Date(d || Date.now()).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'; }
const fmt = n => String(Math.round(Number(n) * 1e4) / 1e4);

function text(c) {
  const wallet = `https://tronscan.org/#/address/${encodeURIComponent(c.wallet || '')}/transfers`;
  return [
    `💵 <b>Пополнение USDT (TRC-20) — проверить</b> · заявка #${c.id}`,
    '',
    `👤 Игрок: <b>${esc(c.username || '?')}</b> · id ${c.playerId} · tg <code>${esc(c.telegramId || '')}</code>`,
    `💰 Сумма: <b><code>${esc(c.usdt)}</code> USDT</b>`,
    `💎 К зачислению: <b>${fmt(c.gram)} GRAM</b> (курс 1 USDT = ${c.rate} GRAM)`,
    `👛 Кошелёк: <code>${esc(c.wallet || '')}</code> · <a href="${esc(wallet)}">входящие на tronscan</a>`,
    c.txHint
      ? `🔗 Хэш от игрока: <a href="https://tronscan.org/#/transaction/${esc(c.txHint)}">${esc(c.txHint.slice(0, 10))}…${esc(c.txHint.slice(-6))}</a>`
      : '🔗 Хэш игрок не указал — ищите перевод по точной сумме',
    '',
    'Проверьте: на кошелёк пришёл USDT (TRC-20) ровно на эту сумму, после создания заявки, и этот перевод ещё не зачислен.',
    `🕐 ${when()}`,
  ].join('\n');
}

function buttons(c) {
  return [[{ text: '✅ Принять', callback_data: `ud:ok:${c.id}` }, { text: '🚫 Отклонить', callback_data: `ud:no:${c.id}` }]];
}

async function postClaim(c) {
  try {
    const msg = await ops.send('deposits', text(c), { buttons: buttons(c) });
    if (!msg) ops.alert('usdt.card', 'Заявка на пополнение USDT не дошла до админов', `заявка #${c.id}, игрок ${c.playerId}`).catch(() => {});
    return msg;
  } catch (err) {
    console.error('[usdt-cards] post:', err.message);
    return null;
  }
}

// null — не наша кнопка.
async function handleCallback(cq, { notifyCredit, notifyDecided } = {}) {
  const m = /^ud:(ok|no):(\d+)$/.exec(String(cq.data || ''));
  if (!m) return null;
  const approve = m[1] === 'ok', id = Number(m[2]);
  const adminId = String(cq.from && cq.from.id || '');
  if (!ops.isAdmin(adminId)) { await ops.answerCallback(cq.id, 'Недостаточно прав', true); return 'denied'; }
  const who = cq.from && (cq.from.username ? '@' + cq.from.username : cq.from.first_name) || adminId;
  let res;
  try { res = await tx(t => usdt.decide(t, id, approve, String(who))); }
  catch (err) { await ops.answerCallback(cq.id, `Ошибка: ${err.userMessage || err.message}`.slice(0, 190), true); return 'error'; }
  const msgId = cq.message && cq.message.message_id;
  const base = esc(String((cq.message && cq.message.text) || `💵 Пополнение USDT · заявка #${id}`));
  if (!res) {
    await ops.answerCallback(cq.id, 'Заявка уже обработана');
    if (msgId) await ops.editMessage(msgId, base).catch(() => {});
    return 'noop';
  }
  await ops.answerCallback(cq.id, approve ? `✅ Зачислено ${fmt(res.amount)} GRAM` : '🚫 Отклонено');
  if (msgId) {
    const tail = ['',
      approve ? `✅ <b>ПРИНЯТО</b> — ${fmt(res.amount)} GRAM` + (res.referral ? ` (+${res.referral.amount} пригласившему)` : '') : '🚫 <b>ОТКЛОНЕНО</b>',
      `🕐 ${when()}`, `👮 ${esc(who)}`].join('\n');
    await ops.editMessage(msgId, base + '\n' + tail).catch(() => {});
  }
  try {
    if (approve && typeof notifyCredit === 'function') await notifyCredit({ ...res, memo: null });
    if (typeof notifyDecided === 'function') {
      await notifyDecided(res.playerId, { id, approved: approve, usdt: res.usdt, gram: approve ? res.amount : 0 });
    }
  } catch { /* игрок увидит при следующем входе: в базе уже правда */ }
  return 'done';
}

module.exports = { text, buttons, postClaim, handleCallback };
