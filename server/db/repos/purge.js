'use strict';
// ── Удаление неактивных аккаунтов (админка → Дашборд) ───────────────────────
//
// Кто не заходил PURGE_INACTIVE_DAYS дней, удаляется из базы ЦЕЛИКОМ: вещи,
// прогресс, баланс, лоты, сообщения, история денег. Вернуть нельзя.
//
// ── почему пароль doadmin, а не права приложения ────────────────────────────
// У liberty_app намеренно нет DELETE на ledger (server/db/migrate.sh): процесс,
// который двигает деньги, не должен уметь стирать запись об этом. А ledger есть
// почти у каждого, кто хоть раз получил Liberty, и внешний ключ держит игрока.
// Поэтому удаление идёт отдельным соединением под doadmin, как и у
// dev/delete-player.sh: пароль вводит админ в момент нажатия, сервер его нигде
// не хранит и не пишет в логи — соединение закрывается сразу после удаления.
//
// Кто сейчас в игре — не трогается, даже если отметка входа старая.

const { Client } = require('pg');
const { query, hasColumn, _parseUrl, _ssl } = require('../index');

const PURGE_INACTIVE_DAYS = 3;
const CHUNK = 500;

// Последняя активность: вход, изменение игрока или прогресса (позиция
// пишется каждые 20 секунд, пока игрок в игре).
async function _activeSql() {
  const login = await hasColumn('players', 'last_login_at') ? 'p.last_login_at' : 'p.created_at';
  return `GREATEST(p.created_at, p.updated_at, COALESCE(${login}, p.created_at),
                   COALESCE(pp.updated_at, p.created_at))`;
}

async function _inactiveIds(run, exclude) {
  const act = await _activeSql();
  const { rows } = await run(`
    SELECT p.id FROM players p LEFT JOIN player_progress pp ON pp.player_id = p.id
     WHERE ${act} < now() - make_interval(days => $1::int)
       AND NOT (p.id = ANY($2::bigint[]))
     ORDER BY p.id`, [PURGE_INACTIVE_DAYS, exclude]);
  return rows.map(r => Number(r.id));
}

// Что будет удалено — для карточки в админке.
async function preview(db, excludeIds = []) {
  const ids = await _inactiveIds((sql, a) => query(db, sql, a), excludeIds);
  if (!ids.length) return { days: PURGE_INACTIVE_DAYS, total: 0 };
  const one = async (sql) => (await query(db, sql, [ids])).rows[0];
  const g = await one(`SELECT count(*)::int n, COALESCE(sum(amount), 0)::float s FROM balances
                        WHERE player_id = ANY($1) AND currency = 'gram' AND amount > 0`);
  const dep = await one(`SELECT count(DISTINCT player_id)::int n FROM gram_tx
                          WHERE player_id = ANY($1) AND type = 'deposit' AND status = 'confirmed'`);
  const lead = await one(`SELECT count(*)::int n FROM clan_members WHERE player_id = ANY($1) AND role = 'leader'`);
  const lots = await one(`SELECT count(*)::int n FROM market_listings WHERE seller_id = ANY($1) AND status = 'active'`);
  return {
    days: PURGE_INACTIVE_DAYS, total: ids.length,
    withGram: g.n, gramSum: Math.round(g.s * 100) / 100,
    depositors: dep.n, clanLeaders: lead.n, activeLots: lots.n,
  };
}

// Соединение под админ-пользователем базы: тот же хост, порт и база, что у
// DATABASE_URL, другой логин и пароль. Поля — по отдельности и TLS — тот же
// _ssl(), что у пула игры (server/db/index.js): строка подключения с
// ?sslmode=require выбрасывала закреплённый CA, а без checkServerIdentity
// приватный адрес DigitalOcean не проходил проверку имени — и любая из этих
// ошибок выглядела как «проверьте пароль».
// PURGE_ADMIN_HOST / PURGE_ADMIN_PORT / PURGE_ADMIN_DB — если игра ходит в базу
// через пул соединений (другой порт или имя), а doadmin — напрямую.
function _adminClient(user, password) {
  const conn = _parseUrl(process.env.DATABASE_URL);
  return new Client({
    host: process.env.PURGE_ADMIN_HOST || conn.host,
    port: Number(process.env.PURGE_ADMIN_PORT || conn.port),
    database: process.env.PURGE_ADMIN_DB || conn.database,
    user, password,
    ssl: _ssl(),
    statement_timeout: 120000, connectionTimeoutMillis: 15000,
  });
}
// Понятная причина отказа подключения вместо одного «проверьте пароль».
function _connectError(e) {
  const code = e && e.code;
  if (code === '28P01') return 'Неверный пароль doadmin';
  if (code === '28000' && /does not exist/i.test((e && e.message) || '')) return 'Такого пользователя базы нет (нужен doadmin)';
  if (code === '28000') return 'Пользователю doadmin вход с этого сервера запрещён (pg_hba / доверенные источники базы)';
  if (code === '3D000') return 'База с таким именем не найдена (PURGE_ADMIN_DB)';
  if (['ENOTFOUND', 'ECONNREFUSED', 'ETIMEDOUT', 'EHOSTUNREACH'].includes(code)) return `База недоступна с сервера (${code})`;
  if (/certificate|SSL|TLS|self.signed/i.test((e && e.message) || '')) return `Ошибка TLS при подключении: ${e.message}`;
  if (/timeout/i.test((e && e.message) || '')) return 'Таймаут подключения к базе';
  return `Не удалось подключиться к базе: ${code || ''} ${(e && e.message) || ''}`.trim();
}

// Клан, у которого удаляется лидер: лидером становится самый сильный из
// оставшихся; если никого не осталось — клан распускается.
async function _fixClans(c, chunk) {
  const { rows: clans } = await c.query(
    `SELECT DISTINCT clan_id FROM clan_members WHERE player_id = ANY($1) AND role = 'leader'`, [chunk]);
  for (const { clan_id: clanId } of clans) {
    const { rows: heir } = await c.query(`
      SELECT m.player_id FROM clan_members m JOIN players p ON p.id = m.player_id
       WHERE m.clan_id = $1 AND NOT (m.player_id = ANY($2))
       ORDER BY p.bm DESC, m.joined_at LIMIT 1`, [clanId, chunk]);
    if (heir.length) {
      // Лидер в клане один (clan_members_leader_key) — старый сперва
      // становится рядовым, потом назначается новый.
      await c.query(`UPDATE clan_members SET role = 'member' WHERE clan_id = $1 AND role = 'leader'`, [clanId]);
      await c.query(`UPDATE clan_members SET role = 'leader' WHERE clan_id = $1 AND player_id = $2`,
        [clanId, heir[0].player_id]);
    }
  }
  return clans.map(r => Number(r.clan_id));
}

async function run({ user, password, excludeIds = [], onProgress = null }) {
  if (!password) throw Object.assign(new Error('no password'), { userMessage: 'Введите пароль админа базы' });
  const c = _adminClient(user || 'doadmin', password);
  try {
    await c.connect();
  } catch (e) {
    console.error('[purge] admin connect:', e.code, e.message);
    throw Object.assign(new Error('admin connect: ' + e.code), { userMessage: _connectError(e) });
  }
  let deleted = 0, clansFixed = 0, clansDisbanded = 0;
  try {
    const ids = await _inactiveIds((sql, a) => c.query(sql, a), excludeIds);
    if (onProgress) onProgress({ deleted: 0, total: ids.length });
    for (let i = 0; i < ids.length; i += CHUNK) {
      const chunk = ids.slice(i, i + CHUNK);
      await c.query('BEGIN');
      try {
        const touched = await _fixClans(c, chunk);
        clansFixed += touched.length;
        // Таблицы, которые держат игрока без каскада (ON DELETE NO ACTION).
        await c.query('DELETE FROM market_listings WHERE seller_id = ANY($1) OR buyer_id = ANY($1)', [chunk]);
        await c.query('UPDATE clan_allocations SET allocated_by = NULL WHERE allocated_by = ANY($1)', [chunk]);
        await c.query('UPDATE unmatched_deposits SET resolved_player_id = NULL WHERE resolved_player_id = ANY($1)', [chunk]);
        await c.query('DELETE FROM gram_tx WHERE player_id = ANY($1)', [chunk]);
        await c.query('DELETE FROM ledger WHERE player_id = ANY($1)', [chunk]);
        // Всё остальное уходит каскадом вместе с игроком.
        const { rowCount } = await c.query('DELETE FROM players WHERE id = ANY($1)', [chunk]);
        deleted += rowCount;
        // Кланы, где никого не осталось, — распустить (как clans.disband).
        for (const clanId of touched) {
          const { rows: left } = await c.query('SELECT 1 FROM clan_members WHERE clan_id = $1 LIMIT 1', [clanId]);
          if (left.length) continue;
          await c.query('SAVEPOINT clan_rm');
          try {
            await c.query('DELETE FROM clan_applications WHERE clan_id = $1', [clanId]);
            await c.query('DELETE FROM clans WHERE id = $1', [clanId]);
            await c.query('RELEASE SAVEPOINT clan_rm');
            clansDisbanded++; clansFixed--;
          } catch (e) {
            await c.query('ROLLBACK TO SAVEPOINT clan_rm');
            console.error('[purge] клан', clanId, 'не распущен:', e.message);
          }
        }
        await c.query('COMMIT');
        if (onProgress) onProgress({ deleted, total: ids.length });
      } catch (e) {
        await c.query('ROLLBACK').catch(() => {});
        throw Object.assign(e, { userMessage: `Удаление остановлено: ${e.message}. Удалено до ошибки: ${deleted}` });
      }
    }
    return { deleted, clansFixed, clansDisbanded, days: PURGE_INACTIVE_DAYS };
  } finally {
    await c.end().catch(() => {});
  }
}

module.exports = { preview, run, PURGE_INACTIVE_DAYS };
