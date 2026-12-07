'use strict';
// ── Снеговики (ежедневное событие) ───────────────────────────────────────────
// Таблицы — миграция 064. Снежинки выдаются тем же путём, что за снеговика
// (repos/frost.js): в рюкзак, а при полном — в frost_rating.pending, откуда их
// доставит следующая выдача или открытие окна «Мороз».

const { query, tx, hasColumn } = require('../index');
const items = require('./items');
const { snowRushPrize } = require('../../../shared/definitions');

const ITEM = 'snowflake';

async function ready() { return hasColumn('snow_rush_results', 'kills'); }

// Снежинки игроку внутри транзакции вызывающего. Возвращает { delivered, pending }.
// Заработанное в активности — ещё и в рейтинг мороза и в очки сезона
// (repos/frost.js earnedExtra).
async function grantSnowflakes(db, playerId, qty, source, sourceRef) {
  await query(db, 'INSERT INTO frost_rating (player_id) VALUES ($1) ON CONFLICT DO NOTHING', [playerId]);
  const { rows } = await query(db, 'SELECT pending FROM frost_rating WHERE player_id = $1 FOR UPDATE', [playerId]);
  await require('./frost').earnedExtra(db, playerId, qty);
  const owed = Number(rows[0].pending) + qty;
  const rowId = owed > 0 ? await items.add(db, playerId, ITEM, { qty: owed, source, sourceRef }) : null;
  const ok = rowId != null;
  await query(db, 'UPDATE frost_rating SET pending = $2 WHERE player_id = $1', [playerId, ok ? 0 : owed]);
  return { delivered: ok ? owed : 0, pending: ok ? 0 : owed };
}

// Итоги события. scores — [{ tg, kills }] (telegram id — как комната знает
// игроков). Возвращает null (уже роздано / нет таблиц) или
// { day, results: [{ playerId, username, kills, rank, qty, delivered, pending }] }.
async function payRush(day, scores) {
  if (!await ready()) return null;
  const list = (scores || []).filter(s => s && s.tg && s.kills > 0);
  return tx(async (t) => {
    const { rowCount } = await query(t, 'INSERT INTO snow_rush_runs (day) VALUES ($1) ON CONFLICT DO NOTHING', [day]);
    if (!rowCount) return null;
    if (!list.length) return { day, results: [] };
    const { rows: ps } = await query(t,
      'SELECT id, telegram_id, username FROM players WHERE telegram_id = ANY($1::text[])', [list.map(s => String(s.tg))]);
    const byTg = new Map(ps.map(p => [String(p.telegram_id), p]));
    const ranked = list.filter(s => byTg.has(String(s.tg)))
      .sort((a, b) => b.kills - a.kills || a.at - b.at)
      .map((s, i) => ({ ...s, rank: i + 1, p: byTg.get(String(s.tg)) }));
    for (const r of [...ranked].sort((a, b) => Number(a.p.id) - Number(b.p.id))) await items.lockPlayer(t, Number(r.p.id));
    const out = []; let kills = 0;
    for (const r of ranked) {
      const pid = Number(r.p.id), qty = snowRushPrize(r.rank);
      const g = await grantSnowflakes(t, pid, qty, 'snow_rush', `${day}:${r.rank}`);
      await query(t, `INSERT INTO snow_rush_results (day, player_id, kills, rank, qty, delivered)
        VALUES ($1, $2, $3, $4, $5, $6)`, [day, pid, r.kills, r.rank, qty, g.delivered > 0]);
      kills += r.kills;
      out.push({ playerId: pid, username: r.p.username, kills: r.kills, rank: r.rank, qty, ...g });
    }
    await query(t, 'UPDATE snow_rush_runs SET players = $2, kills = $3 WHERE day = $1', [day, out.length, kills]);
    return { day, results: out };
  });
}

module.exports = { ready, grantSnowflakes, payRush };
