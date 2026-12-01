'use strict';
// ═══════════════════════════════════════════════════════════════════════════
//  Рейтинг кодекса — места по числу ЗАКРЫТЫХ наборов и бонус за место
// ═══════════════════════════════════════════════════════════════════════════
//
// Число закрытых наборов лежит колонкой player_progress.codex_done (миграция
// 055), её пишет registerCodexItem в момент закрытия набора. Здесь — первая
// десятка в памяти: stats.load() спрашивает pctOf(playerId) на каждой загрузке
// характеристик, и ходить ради этого в базу было бы лишним запросом на самом
// частом пути. Десятка перечитывается раз в минуту и через пару секунд после
// каждого закрытого набора.
//
// Бонус за место (CODEX_RANK_BONUS, shared/definitions.js) — один процент
// сразу к атаке, опыту и дропу; применяется в stats.compute(). Когда место
// игрока в десятке меняется, его характеристики пересылаются заново (onChange),
// иначе бой шёл бы на старом проценте до следующего pushStats.

const { query, hasColumn } = require('./db');
const { codexTotalBonus, codexRankPct, CODEX_RANK_TOP } = require('../shared/definitions');

const REFRESH_EVERY_MS = 60 * 1000;
const REFRESH_DEBOUNCE_MS = 3000;

let _pct = new Map();           // playerId -> pct
let _onChange = null;
let _debounce = null;
let _timer = null;
let _refreshing = false;

function pctOf(playerId) {
  return _pct.get(Number(playerId)) || 0;
}

async function ready() {
  return hasColumn('player_progress', 'codex_done');
}

// Первая десятка: больше закрытых — выше, при равенстве — кто раньше дошёл.
async function topRows(db, limit) {
  const players = require('./db/repos/players');
  const { rows } = await query(db, `
    SELECT pr.player_id AS "playerId", p.username, pr.codex_done AS done,
           pr.lvl AS level, pr.char_class AS "charClass"
      FROM player_progress pr JOIN players p ON p.id = pr.player_id
     WHERE pr.codex_done > 0 AND ${players.realPlayerSql('p')}
     ORDER BY pr.codex_done DESC, pr.codex_done_at NULLS LAST, pr.player_id
     LIMIT $1`, [limit]);
  return rows.map((r, i) => ({ ...r, playerId: Number(r.playerId), done: Number(r.done),
    rank: i + 1, pct: codexRankPct(i + 1) }));
}

// Место одного игрока (для своей строки вне таблицы) — тем же порядком.
async function rankOf(db, playerId) {
  const players = require('./db/repos/players');
  const { rows } = await query(db, `
    SELECT pr.codex_done AS done, p.username, pr.lvl AS level, pr.char_class AS "charClass",
           (SELECT count(*) FROM player_progress q JOIN players qp ON qp.id = q.player_id
             WHERE q.codex_done > 0 AND ${players.realPlayerSql('qp')}
               AND (q.codex_done > pr.codex_done
                    OR (q.codex_done = pr.codex_done
                        AND COALESCE(q.codex_done_at, 'infinity') < COALESCE(pr.codex_done_at, 'infinity'))
                    OR (q.codex_done = pr.codex_done
                        AND COALESCE(q.codex_done_at, 'infinity') = COALESCE(pr.codex_done_at, 'infinity')
                        AND q.player_id < pr.player_id)))::int + 1 AS rank
      FROM player_progress pr JOIN players p ON p.id = pr.player_id
     WHERE pr.player_id = $1`, [playerId]);
  if (!rows.length) return null;
  const r = rows[0];
  const done = Number(r.done) || 0;
  return { ...r, done, rank: done > 0 ? r.rank : null, pct: done > 0 ? codexRankPct(r.rank) : 0 };
}

async function refresh() {
  if (_refreshing) return;
  _refreshing = true;
  try {
    if (!await ready()) return;
    const top = await topRows(null, CODEX_RANK_TOP);
    const next = new Map();
    for (const r of top) if (r.pct > 0) next.set(r.playerId, r.pct);
    const changed = [];
    for (const [pid, pct] of next) if (_pct.get(pid) !== pct) changed.push(pid);
    for (const pid of _pct.keys()) if (!next.has(pid)) changed.push(pid);
    _pct = next;
    if (changed.length && _onChange) {
      try { await _onChange(changed); } catch (err) { console.error('[codex-rank] onChange:', err.message); }
    }
  } catch (err) {
    console.error('[codex-rank] refresh:', err.message);
  } finally {
    _refreshing = false;
  }
}

// Через пару секунд после закрытого набора: транзакция, которая его закрыла,
// к этому моменту уже закоммичена.
function requestRefresh() {
  if (_debounce) return;
  _debounce = setTimeout(() => { _debounce = null; refresh(); }, REFRESH_DEBOUNCE_MS);
  if (_debounce.unref) _debounce.unref();
}

// Записать новое число закрытых наборов (в транзакции registerCodexItem).
// Время двигается, только когда число выросло — оно решает равенство мест.
async function storeDone(db, playerId, codex) {
  if (!await ready()) return;
  const done = codexTotalBonus(codex || {}).completed;
  await query(db, `
    UPDATE player_progress
       SET codex_done_at = CASE WHEN $2 > codex_done THEN now() ELSE codex_done_at END,
           codex_done = $2
     WHERE player_id = $1 AND codex_done IS DISTINCT FROM $2`, [playerId, done]);
}

// Старые игроки закрыли наборы до миграции 055 — число для них считается здесь,
// один раз на старте: состав наборов знает только JS (definitions.js).
// Страницами по player_id, чтобы не тянуть кодекс всех игроков разом.
async function backfill() {
  if (!await ready()) return { changed: 0 };
  let last = 0, changed = 0;
  for (;;) {
    const { rows } = await query(null, `
      SELECT player_id, codex, codex_done FROM player_progress
       WHERE player_id > $1 AND codex <> '{}'::jsonb
       ORDER BY player_id LIMIT 500`, [last]);
    if (!rows.length) break;
    for (const r of rows) {
      last = r.player_id;
      const done = codexTotalBonus(r.codex || {}).completed;
      if (done === Number(r.codex_done)) continue;
      await query(null, `
        UPDATE player_progress
           SET codex_done = $2, codex_done_at = COALESCE(codex_done_at, updated_at, now())
         WHERE player_id = $1`, [r.player_id, done]);
      changed++;
    }
  }
  return { changed };
}

async function start({ onChange } = {}) {
  _onChange = onChange || null;
  try {
    const res = await backfill();
    if (res.changed) console.log(`[codex-rank] пересчитано закрытых наборов: ${res.changed}`);
  } catch (err) {
    console.error('[codex-rank] backfill:', err.message);
  }
  await refresh();
  if (!_timer) {
    _timer = setInterval(() => refresh(), REFRESH_EVERY_MS);
    if (_timer.unref) _timer.unref();
  }
}

module.exports = { pctOf, topRows, rankOf, refresh, requestRefresh, storeDone, backfill, start, ready };
