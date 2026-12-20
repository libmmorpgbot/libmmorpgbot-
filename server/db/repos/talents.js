'use strict';
// ── Таланты: вложить очко, сбросить дерево ──────────────────────────────────
// Правила дерева — shared/definitions.js (TALENT_TREES, talentCanLearn).
// Очко — предмет 'talent_point', тратится на вложение; свиток забвения
// ('talent_reset_scroll') сбрасывает дерево текущего класса и возвращает
// вложенные очки в инвентарь. Всё — в транзакции вызывающего (s.act).

const { query, hasColumn } = require('../index');
const items = require('./items');
const { talentNode, talentCanLearn, talentSpent, TALENT_TREES } = require('../../../shared/definitions');

const POINT_ID = 'talent_point';
const RESET_ID = 'talent_reset_scroll';

function _fail(msg, code) { throw Object.assign(new Error(code || msg), { userMessage: msg, code }); }

async function ready() { return hasColumn('player_progress', 'talents'); }

async function _load(t, pid) {
  const { rows } = await query(t,
    'SELECT char_class, talents FROM player_progress WHERE player_id = $1 FOR UPDATE', [pid]);
  if (!rows.length) _fail('Нет персонажа', 'no_player');
  return { cls: rows[0].char_class, talents: rows[0].talents || {} };
}

async function of(db, pid) {
  if (!await ready()) return {};
  const { rows } = await query(db, 'SELECT talents FROM player_progress WHERE player_id = $1', [pid]);
  return (rows[0] && rows[0].talents) || {};
}

// Одно очко в узел. Возвращает новый ранг.
async function learn(t, pid, nodeId) {
  if (!await ready()) _fail('Таланты ещё не включены', 'not_ready');
  const { cls, talents } = await _load(t, pid);
  if (!cls || !TALENT_TREES[cls]) _fail('Сначала выберите класс', 'no_class');
  const why = talentCanLearn(talents, cls, nodeId);
  if (why === 'bad_node') _fail('Неизвестный талант', why);
  if (why === 'maxed') _fail('Талант уже на максимуме', why);
  if (why === 'locked') _fail('Ярус ещё закрыт — вложите больше очков в ветку выше', why);
  await items.lockPlayer(t, pid);
  if (!await items.removeQty(t, pid, POINT_ID, 1, { reason: 'talent', refType: 'talent', refId: nodeId })) {
    _fail('Нужно очко таланта', 'no_point');
  }
  const rank = (Number(talents[nodeId]) || 0) + 1;
  await query(t, `UPDATE player_progress SET talents = jsonb_set(talents, $2, to_jsonb($3::int), true)
                   WHERE player_id = $1`, [pid, [nodeId], rank]);
  return { node: nodeId, rank, info: talentNode(nodeId) };
}

// Сброс дерева текущего класса: свиток тратится, очки — назад предметами.
async function reset(t, pid) {
  if (!await ready()) _fail('Таланты ещё не включены', 'not_ready');
  const { cls, talents } = await _load(t, pid);
  if (!cls || !TALENT_TREES[cls]) _fail('Сначала выберите класс', 'no_class');
  const spent = talentSpent(talents, cls);
  if (spent <= 0) _fail('В дереве нет вложенных очков', 'empty');
  await items.lockPlayer(t, pid);
  if (!await items.hasRoomFor(t, pid, POINT_ID)) _fail('Нет места в инвентаре', 'bag_full');
  if (!await items.removeQty(t, pid, RESET_ID, 1, { reason: 'talent_reset', refType: 'talent', refId: cls })) {
    _fail('Нужен Свиток забвения', 'no_scroll');
  }
  const keep = {};
  for (const [id, r] of Object.entries(talents)) {
    const info = talentNode(id);
    if (!info || info.cls !== cls) keep[id] = r;
  }
  await query(t, 'UPDATE player_progress SET talents = $2::jsonb WHERE player_id = $1', [pid, JSON.stringify(keep)]);
  if (await items.add(t, pid, POINT_ID, { qty: spent, source: 'talent_reset', sourceRef: cls }) === null) {
    _fail('Не удалось вернуть очки — попробуйте ещё раз', 'add_failed');
  }
  return { refunded: spent };
}

module.exports = { ready, of, learn, reset, POINT_ID, RESET_ID };
