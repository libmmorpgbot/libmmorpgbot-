-- ── Мороз: льдинки за снеговика и рейтинг мороза ───────────────────────────
-- Снеговик (server/game/snowman.js) — элитный монстр раз в час. Каждый, кто
-- его ударил, получает льдинки (SNOWMAN_ICE_HIT), добивший — SNOWMAN_ICE_KILL.
--
-- frost_rating.ice       — льдинки на счету: их будут тратить на предметы.
-- frost_rating.ice_total — всего заработано; по нему рейтинг, трата его не
--                          уменьшает.
-- frost_rating.snowmen   — в скольких снеговиках участвовал, kills — сколько добил.
--
-- frost_log — одна строка на (снеговик, игрок): PRIMARY KEY не даст выдать
-- награду за одного снеговика дважды (повтор после сбоя), а счёт двигается
-- только вслед за новой строкой журнала (repos/frost.js).
CREATE TABLE IF NOT EXISTS frost_rating (
  player_id  bigint      PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  ice        integer     NOT NULL DEFAULT 0 CHECK (ice >= 0),
  ice_total  integer     NOT NULL DEFAULT 0 CHECK (ice_total >= 0),
  snowmen    integer     NOT NULL DEFAULT 0 CHECK (snowmen >= 0),
  kills      integer     NOT NULL DEFAULT 0 CHECK (kills >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS frost_rating_top_idx ON frost_rating (ice_total DESC, kills DESC, updated_at);

CREATE TABLE IF NOT EXISTS frost_log (
  snowman_id text        NOT NULL,
  player_id  bigint      NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  ice        integer     NOT NULL CHECK (ice > 0),
  killer     boolean     NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (snowman_id, player_id)
);

COMMENT ON TABLE frost_rating IS 'Мороз: льдинки игрока (ice — на счету, ice_total — всего, по нему рейтинг)';
COMMENT ON TABLE frost_log IS 'Мороз: выдача льдинок за снеговика, одна строка на игрока и снеговика';
