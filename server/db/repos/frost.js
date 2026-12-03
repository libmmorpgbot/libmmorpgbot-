'use strict';
// ── Мороз: льдинки и рейтинг ────────────────────────────────────────────────
// Таблицы — миграция 061 (frost_rating, frost_log). Льдинки выдаются за
// снеговика (server/game/snowman.js): каждому, кто ударил хотя бы раз, —
// SNOWMAN_ICE_HIT, добившему — SNOWMAN_ICE_KILL.
//
// Выдача идёт по telegram id — как у рейтинга турнира (repos/tournament.js):
// комната знает игроков по нему, и ударивший, который успел перезайти или
// уйти из игры, всё равно получает свою льдинку. Журнал (снеговик, игрок)
// не даёт выдать дважды.

const { query, tx, hasColumn } = require('../index');
const { SNOWMAN_ICE_HIT, SNOWMAN_ICE_KILL } = require('../../../shared/definitions');

async function ready() { return hasColumn('frost_rating', 'ice'); }

// snowmanId — id монстра (уникален: этаж + время появления).
// hitters — telegram id всех, кто ударил; killerTg — того, кто добил.
// Возвращает [{ playerId, ice, killer, balance, total }] — только тем, кому
// что-то выдано в этот раз.
async function award(snowmanId, hitters, killerTg) {
  if (!await ready()) return [];
  const tgs = [...new Set([...(hitters || []), killerTg].filter(Boolean).map(String))];
  if (!tgs.length) return [];
  return tx(async (t) => {
    const { rows: ps } = await query(t,
      'SELECT id, telegram_id FROM players WHERE telegram_id = ANY($1::text[])', [tgs]);
    const out = [];
    for (const p of ps) {
      const pid = Number(p.id);
      const killer = String(p.telegram_id) === String(killerTg);
      const ice = killer ? SNOWMAN_ICE_KILL : SNOWMAN_ICE_HIT;
      const { rowCount } = await query(t, `
        INSERT INTO frost_log (snowman_id, player_id, ice, killer) VALUES ($1, $2, $3, $4)
        ON CONFLICT DO NOTHING`, [String(snowmanId), pid, ice, killer]);
      if (!rowCount) continue;
      const { rows } = await query(t, `
        INSERT INTO frost_rating (player_id, ice, ice_total, snowmen, kills) VALUES ($1, $2, $2, 1, $3)
        ON CONFLICT (player_id) DO UPDATE SET
          ice = frost_rating.ice + EXCLUDED.ice,
          ice_total = frost_rating.ice_total + EXCLUDED.ice_total,
          snowmen = frost_rating.snowmen + 1,
          kills = frost_rating.kills + EXCLUDED.kills,
          updated_at = now()
        RETURNING ice, ice_total`, [pid, ice, killer ? 1 : 0]);
      out.push({ playerId: pid, ice, killer, balance: Number(rows[0].ice), total: Number(rows[0].ice_total) });
    }
    return out;
  });
}

// Сколько льдинок на счету и всего — для окна «Мороз».
async function balance(db, playerId) {
  if (!playerId || !await ready()) return { ice: 0, total: 0, snowmen: 0, kills: 0 };
  const { rows } = await query(db,
    'SELECT ice, ice_total, snowmen, kills FROM frost_rating WHERE player_id = $1', [playerId]);
  if (!rows.length) return { ice: 0, total: 0, snowmen: 0, kills: 0 };
  const r = rows[0];
  return { ice: Number(r.ice), total: Number(r.ice_total), snowmen: Number(r.snowmen), kills: Number(r.kills) };
}

// Рейтинг мороза: первые `limit` по всем заработанным льдинкам и место самого
// игрока, если он ниже. realPlayerSql — тот же фильтр тестовых аккаунтов, что
// у прочих рейтингов.
async function top(db, myPlayerId, limit = 50) {
  if (!await ready()) return { ready: false, rows: [], me: null };
  const real = require('./players').realPlayerSql('p');
  const { rows } = await query(db, `
    SELECT p.username, r.ice_total, r.kills, r.snowmen, pp.lvl AS level, pp.char_class
      FROM frost_rating r
      JOIN players p ON p.id = r.player_id AND ${real}
      LEFT JOIN player_progress pp ON pp.player_id = r.player_id
     WHERE r.ice_total > 0
     ORDER BY r.ice_total DESC, r.kills DESC, r.updated_at ASC
     LIMIT $1`, [limit]);
  let me = null;
  if (myPlayerId) {
    const { rows: m } = await query(db, `
      SELECT r.ice, r.ice_total, r.kills, r.snowmen,
             (SELECT count(*)::int FROM frost_rating q
               WHERE q.ice_total > r.ice_total
                  OR (q.ice_total = r.ice_total AND q.kills > r.kills)
                  OR (q.ice_total = r.ice_total AND q.kills = r.kills AND q.updated_at < r.updated_at)) + 1 AS rank
        FROM frost_rating r WHERE r.player_id = $1`, [myPlayerId]);
    if (m.length) {
      me = { rank: m[0].rank, ice: Number(m[0].ice), total: Number(m[0].ice_total),
        kills: Number(m[0].kills), snowmen: Number(m[0].snowmen) };
    }
  }
  return {
    ready: true,
    rows: rows.map(r => ({ username: r.username, total: Number(r.ice_total), kills: Number(r.kills),
      snowmen: Number(r.snowmen), level: r.level, charClass: r.char_class })),
    me,
  };
}

module.exports = { ready, award, balance, top };
