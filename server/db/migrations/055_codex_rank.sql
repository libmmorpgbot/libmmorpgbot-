-- ── Рейтинг кодекса ─────────────────────────────────────────────────────────
-- codex_done — сколько наборов кодекса ЗАКРЫТО (все слоты заполнены), то же
-- число, что codexTotalBonus(codex).completed. Хранится колонкой, чтобы
-- рейтинг был индексным запросом, а не разбором JSON каждого игрока.
-- codex_done_at — когда число последний раз выросло: при равенстве выше тот,
-- кто дошёл до него раньше.
-- Заполняется для старых игроков на старте сервера (server/codex-rank.js,
-- backfill) — пересчитать наборы может только JS, их состав в definitions.js.
-- До миграции сервер колонку не спрашивает (hasColumn), рейтинг просто пуст.
ALTER TABLE player_progress ADD COLUMN IF NOT EXISTS codex_done int NOT NULL DEFAULT 0;
ALTER TABLE player_progress ADD COLUMN IF NOT EXISTS codex_done_at timestamptz;
CREATE INDEX IF NOT EXISTS player_progress_codex_done_idx
  ON player_progress (codex_done DESC, codex_done_at, player_id) WHERE codex_done > 0;
