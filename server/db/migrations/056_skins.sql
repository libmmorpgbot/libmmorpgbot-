-- ── Скины и гача ────────────────────────────────────────────────────────────
-- player_skins — коллекция: какой скин есть, сколько звёзд (повторы из гачи
-- поднимают звезду до SKIN_STAR_MAX), сколько всего выпало копий.
-- player_progress.skin_active — надетый скин (NULL — облик класса).
-- player_progress.gacha_pity — счётчики гаранта по баннерам: {"gram": 12, ...}
-- gacha_log — каждая крутка: что стоило и что выпало (вопрос «что мне выпало»).
-- До миграции сервер эти таблицы не спрашивает (hasColumn), окно скинов
-- отвечает «скоро».
CREATE TABLE IF NOT EXISTS player_skins (
  player_id   bigint      NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  skin_id     text        NOT NULL,
  stars       integer     NOT NULL DEFAULT 1 CHECK (stars BETWEEN 1 AND 10),
  copies      integer     NOT NULL DEFAULT 1 CHECK (copies >= 1),
  obtained_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (player_id, skin_id)
);
ALTER TABLE player_progress ADD COLUMN IF NOT EXISTS skin_active text;
ALTER TABLE player_progress ADD COLUMN IF NOT EXISTS gacha_pity jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE TABLE IF NOT EXISTS gacha_log (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  player_id  bigint      NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  banner     text        NOT NULL,
  currency   text        NOT NULL,
  cost       numeric(24,8) NOT NULL,
  results    jsonb       NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS gacha_log_player_idx ON gacha_log (player_id, created_at DESC);
