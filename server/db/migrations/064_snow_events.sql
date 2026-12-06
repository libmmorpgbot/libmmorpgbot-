-- ── Снеговики (ежедневное событие) и задание «ссылка на комментарий» ─────────────
-- snow_rush_runs    — одна строка на проведённое событие (day — день МСК,
--                     'YYYY-MM-DD'): её вставка и есть «награды за этот день
--                     уже розданы» (PRIMARY KEY), повтор ничего не выдаст.
-- snow_rush_results — сколько снеговиков добил каждый, место и снежинки.
-- snow_proofs       — задание «Мороза»: игрок прислал ссылку на комментарий с
--                     упоминанием игры. status: pending → approved / rejected.
--                     Награда (SNOW_PROOF_REWARD) — один раз, при approved.
--                     После rejected можно прислать заново.
CREATE TABLE IF NOT EXISTS snow_rush_runs (
  day        text        PRIMARY KEY,
  players    integer     NOT NULL DEFAULT 0,
  kills      integer     NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS snow_rush_results (
  day        text        NOT NULL REFERENCES snow_rush_runs(day) ON DELETE CASCADE,
  player_id  bigint      NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  kills      integer     NOT NULL CHECK (kills > 0),
  rank       integer     NOT NULL CHECK (rank > 0),
  qty        integer     NOT NULL CHECK (qty >= 0),
  delivered  boolean     NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, player_id)
);

CREATE TABLE IF NOT EXISTS snow_proofs (
  player_id  bigint      PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  status     text        NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
  tries      integer     NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  admin      text
);

COMMENT ON TABLE snow_rush_runs IS 'Снеговики: проведённые события (день МСК), награды розданы';
COMMENT ON TABLE snow_rush_results IS 'Снеговики: добитые снеговики, место и снежинки игрока за день';
COMMENT ON TABLE snow_proofs IS 'Мороз: задание «ссылка на комментарий с упоминанием игры», проверка админом';
