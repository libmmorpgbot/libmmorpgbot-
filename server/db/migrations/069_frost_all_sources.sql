-- ── Рейтинг мороза: снежинки со всех активностей (repos/frost.js earned) ──
-- Было: ice_total рос только за снеговика. Теперь — за всё заработанное:
-- снеговик, событие «Снеговики» (snow_rush_results.qty), задания «Мороза»
-- (frost_tasks.qty у выданных). Награда за место в рейтинге не считается.
--
-- frost_rating.rush_tasks — сколько из ice_total пришло из забега и заданий.
-- Это же колонка-метка: пока её нет, код не прибавляет забег и задания к
-- рейтингу, а этот перенос прибавляет всё, что было выдано до него, — ни одна
-- выдача не посчитается дважды и не потеряется.
ALTER TABLE frost_rating ADD COLUMN IF NOT EXISTS rush_tasks integer NOT NULL DEFAULT 0 CHECK (rush_tasks >= 0);

WITH earned AS (
  SELECT player_id, sum(qty)::int AS q FROM (
    SELECT player_id, qty FROM snow_rush_results WHERE qty > 0
    UNION ALL
    SELECT player_id, qty FROM frost_tasks WHERE status IN ('claimed', 'approved') AND qty > 0
  ) x GROUP BY player_id
)
INSERT INTO frost_rating (player_id, ice_total, rush_tasks)
SELECT player_id, q, q FROM earned
ON CONFLICT (player_id) DO UPDATE
  SET ice_total = frost_rating.ice_total + EXCLUDED.ice_total,
      rush_tasks = frost_rating.rush_tasks + EXCLUDED.rush_tasks;

COMMENT ON COLUMN frost_rating.ice_total IS 'Всего заработано снежинок: снеговик, забег, задания (без награды за место)';
