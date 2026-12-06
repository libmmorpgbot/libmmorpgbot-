'use strict';
// ── Невидимка админа ────────────────────────────────────────────────────────
// Админ (TG_ADMIN_IDS, server/tg-ops.js) включает её кнопкой в игре
// (событие 'adminInvis', server/handlers2/world.js). Пока включена, другие
// игроки его не видят (каст игроков, Room.js), и монстры на него не агрятся.
// Хранится по telegramId в памяти: переживает переход между локациями и
// переподключение, сбрасывается перезапуском сервера.
const on = new Set();

function isOn(telegramId) { return !!telegramId && on.has(String(telegramId)); }
function set(telegramId, value) {
  const id = String(telegramId || '');
  if (!id) return false;
  if (value) on.add(id); else on.delete(id);
  return on.has(id);
}

module.exports = { isOn, set };
