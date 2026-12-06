'use strict';
// ── Задания «Мороза» ────────────────────────────────────────────────────────
// Список и награды — FROST_TASKS (shared/definitions.js), таблица frost_tasks
// (миграция 064). Снежинки — тем же путём, что за снеговика: в рюкзак, при
// полном — в frost_rating.pending (repos/snowevents.js grantSnowflakes).
//
// Ежедневные: mark() ставит 'done' за сегодняшний день МСК (повтор ничего не
// меняет), claim() переводит в 'claimed' и выдаёт награду — один раз.
// Еженедельные: submit() — ссылка на проверку ('pending'), decide() — решение
// админа: 'approved' с наградой сразу или 'rejected' (можно прислать заново).

const { query, hasColumn } = require('../index');
const items = require('./items');
const { grantSnowflakes } = require('./snowevents');
const { FROST_TASKS, frostTask, frostTaskUrlOk, seasonDayKey, seasonWeekKey } = require('../../../shared/definitions');

class TaskError extends Error {
  constructor(code, msg) { super(msg); this.code = code; this.userMessage = msg; }
}
const terr = (code, msg) => { throw new TaskError(code, msg); };

async function ready() { return hasColumn('frost_tasks', 'status'); }
function periodOf(task, now = Date.now()) { return task.kind === 'weekly' ? seasonWeekKey(now) : seasonDayKey(now); }

// Состояние всех заданий игрока на сейчас: [{ id, kind, reward, status, url }].
async function state(db, playerId, now = Date.now()) {
  if (!await ready()) return { ready: false, tasks: [] };
  const day = seasonDayKey(now), week = seasonWeekKey(now);
  const { rows } = await query(db, `SELECT task_id, period, status, url FROM frost_tasks
    WHERE player_id = $1 AND period IN ($2, $3)`, [playerId, day, week]);
  const by = new Map(rows.map(r => [r.task_id + '|' + r.period, r]));
  return {
    ready: true, day, week,
    tasks: FROST_TASKS.map(t => {
      const r = by.get(t.id + '|' + (t.kind === 'weekly' ? week : day));
      return { id: t.id, kind: t.kind, reward: t.reward, status: r ? r.status : null, url: r ? r.url || null : null };
    }),
  };
}

// Ежедневное выполнено. true — только что (первый раз за день).
async function mark(db, playerId, taskId, now = Date.now()) {
  const task = frostTask(taskId);
  if (!task || task.kind !== 'daily' || !playerId || !await ready()) return false;
  const { rowCount } = await query(db, `INSERT INTO frost_tasks (player_id, task_id, period, status)
    VALUES ($1, $2, $3, 'done') ON CONFLICT DO NOTHING`, [playerId, task.id, periodOf(task, now)]);
  return rowCount > 0;
}

// Забрать награду ежедневного. Возвращает { taskId, qty, delivered, pending }.
async function claim(db, playerId, taskId, now = Date.now()) {
  const task = frostTask(taskId);
  if (!task || task.kind !== 'daily') terr('bad_task', 'Такого задания нет');
  if (!await ready()) terr('closed', 'Задания временно недоступны');
  await items.lockPlayer(db, playerId);
  const period = periodOf(task, now);
  const { rowCount } = await query(db, `UPDATE frost_tasks SET status = 'claimed', qty = $4, decided_at = now()
    WHERE player_id = $1 AND task_id = $2 AND period = $3 AND status = 'done'`, [playerId, task.id, period, task.reward]);
  if (!rowCount) {
    const { rows } = await query(db, 'SELECT status FROM frost_tasks WHERE player_id = $1 AND task_id = $2 AND period = $3',
      [playerId, task.id, period]);
    terr('not_done', rows.length ? 'Награда уже получена' : 'Задание ещё не выполнено');
  }
  const g = await grantSnowflakes(db, playerId, task.reward, 'frost_task', `${task.id}:${period}`);
  return { taskId: task.id, qty: task.reward, ...g };
}

// Ссылка на комментарий для еженедельного. Возвращает { taskId, period, url }.
async function submit(db, playerId, taskId, url, now = Date.now()) {
  const task = frostTask(taskId);
  if (!task || task.kind !== 'weekly') terr('bad_task', 'Такого задания нет');
  if (!await ready()) terr('closed', 'Задания временно недоступны');
  const link = typeof url === 'string' ? url.trim() : '';
  if (!frostTaskUrlOk(task.id, link)) terr('bad_url', `Нужна ссылка на комментарий: ${task.hosts.join(', ')}`);
  const period = periodOf(task, now);
  const { rows } = await query(db, `SELECT status FROM frost_tasks
    WHERE player_id = $1 AND task_id = $2 AND period = $3 FOR UPDATE`, [playerId, task.id, period]);
  const st = rows.length ? rows[0].status : null;
  if (st === 'approved') terr('done', 'На этой неделе задание уже выполнено');
  if (st === 'pending') terr('pending', 'Ссылка уже на проверке');
  await query(db, `INSERT INTO frost_tasks (player_id, task_id, period, status, url) VALUES ($1, $2, $3, 'pending', $4)
    ON CONFLICT (player_id, task_id, period) DO UPDATE SET status = 'pending', url = EXCLUDED.url,
      tries = frost_tasks.tries + 1, created_at = now(), decided_at = NULL, admin = NULL`,
  [playerId, task.id, period, link]);
  return { taskId: task.id, period, url: link };
}

// Решение админа. null — заявки в ожидании нет (уже решена).
async function decide(db, playerId, taskId, period, approve, admin) {
  const task = frostTask(taskId);
  if (!task || task.kind !== 'weekly') return null;
  await items.lockPlayer(db, playerId);
  const { rowCount } = await query(db, `UPDATE frost_tasks SET status = $4, decided_at = now(), admin = $5, qty = $6
    WHERE player_id = $1 AND task_id = $2 AND period = $3 AND status = 'pending'`,
  [playerId, task.id, period, approve ? 'approved' : 'rejected', String(admin || ''), approve ? task.reward : 0]);
  if (!rowCount) return null;
  if (!approve) return { approved: false, taskId: task.id };
  const g = await grantSnowflakes(db, playerId, task.reward, 'frost_task', `${task.id}:${period}`);
  return { approved: true, taskId: task.id, qty: task.reward, ...g };
}

module.exports = { ready, state, mark, claim, submit, decide, TaskError };
