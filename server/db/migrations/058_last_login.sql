-- ── Время последнего входа ──────────────────────────────────────────────────
-- Для удаления неактивных аккаунтов из админки (repos/purge.js): «не заходил
-- N дней». Пишется при каждом входе (players.ensure). Для уже существующих —
-- последняя известная активность: обновление игрока или его прогресса
-- (позиция сохраняется каждые 20 секунд, пока игрок в игре).
ALTER TABLE players ADD COLUMN IF NOT EXISTS last_login_at timestamptz;

UPDATE players p
   SET last_login_at = GREATEST(p.created_at, p.updated_at, COALESCE(pp.updated_at, p.created_at))
  FROM player_progress pp
 WHERE pp.player_id = p.id AND p.last_login_at IS NULL;

UPDATE players SET last_login_at = GREATEST(created_at, updated_at) WHERE last_login_at IS NULL;

CREATE INDEX IF NOT EXISTS players_last_login_idx ON players (last_login_at);
