-- ── Мороз: снежинки за снеговика и рейтинг мороза ──────────────────────────
-- Снеговик (server/game/snowman.js) — элитный монстр, один на весь сервер.
-- Каждый, кто его ударил, получает снежинки (SNOWMAN_ICE_HIT), добивший —
-- SNOWMAN_ICE_KILL. Снежинки — предмет `snowflake` в рюкзаке (player_items);
-- их сдают в Кодекс (наборы snow_atk / snow_def / snow_hp).
--
-- frost_rating.pending   — заработанные, но не доставленные: рюкзак был полон.
--                          Доставляются при следующей выдаче или при открытии
--                          окна «Мороз» (repos/frost.js, deliverPending).
-- frost_rating.ice_total — всего заработано; по нему рейтинг.
-- frost_rating.snowmen   — в скольких снеговиках участвовал, kills — сколько добил.
--
-- frost_log — одна строка на (снеговик, игрок): PRIMARY KEY не даст выдать
-- награду за одного снеговика дважды (повтор после сбоя), а счёт двигается
-- только вслед за новой строкой журнала (repos/frost.js).
CREATE TABLE IF NOT EXISTS frost_rating (
  player_id  bigint      PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  pending    integer     NOT NULL DEFAULT 0 CHECK (pending >= 0),
  ice_total  integer     NOT NULL DEFAULT 0 CHECK (ice_total >= 0),
  snowmen    integer     NOT NULL DEFAULT 0 CHECK (snowmen >= 0),
  kills      integer     NOT NULL DEFAULT 0 CHECK (kills >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- База, где уже стояла первая редакция этой миграции (колонка ice вместо
-- pending): добавить pending. ice там остаётся и больше не читается.
ALTER TABLE frost_rating ADD COLUMN IF NOT EXISTS pending integer NOT NULL DEFAULT 0 CHECK (pending >= 0);
CREATE INDEX IF NOT EXISTS frost_rating_top_idx ON frost_rating (ice_total DESC, kills DESC, updated_at);

CREATE TABLE IF NOT EXISTS frost_log (
  snowman_id text        NOT NULL,
  player_id  bigint      NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  ice        integer     NOT NULL CHECK (ice > 0),
  killer     boolean     NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (snowman_id, player_id)
);

COMMENT ON TABLE frost_rating IS 'Мороз: рейтинг (ice_total — всего снежинок) и недоставленные снежинки (pending, рюкзак был полон)';
COMMENT ON TABLE frost_log IS 'Мороз: выдача снежинок за снеговика, одна строка на игрока и снеговика';
