-- ── Таланты (shared/definitions.js TALENT_TREES, repos/talents.js) ──────────
-- Вложенные очки: { "mage.fury.1": 3, ... }. id узла начинается с класса, так
-- что деревья разных классов лежат рядом и не мешают друг другу.
ALTER TABLE player_progress
  ADD COLUMN IF NOT EXISTS talents jsonb NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN player_progress.talents IS
  'Таланты: { id узла: ранг }. Очки — предмет talent_point, сброс — talent_reset_scroll';
