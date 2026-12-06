-- ── Снеговики (ежедневное событие) и задания «Мороза» ──────────────────────
-- snow_rush_runs    — одна строка на проведённое событие (day — день МСК,
--                     'YYYY-MM-DD'): её вставка и есть «награды за этот день
--                     уже розданы» (PRIMARY KEY), повтор ничего не выдаст.
-- snow_rush_results — сколько снеговиков добил каждый, место и снежинки.
-- frost_tasks       — задания «Мороза» (FROST_TASKS, shared/definitions.js).
--                     period — день МСК (ежедневные) или понедельник недели
--                     (еженедельные), 'YYYY-MM-DD'. Ежедневные: done → claimed
--                     (награда при claimed). Еженедельные: pending → approved
--                     (награда сразу) / rejected (можно прислать заново).
--                     Со счётчиком (target): open → done (progress = target) → claimed.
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

CREATE TABLE IF NOT EXISTS frost_tasks (
  player_id  bigint      NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  task_id    text        NOT NULL,
  period     text        NOT NULL,
  status     text        NOT NULL CHECK (status IN ('open', 'done', 'claimed', 'pending', 'approved', 'rejected')),
  url        text,
  qty        integer     NOT NULL DEFAULT 0,
  progress   integer     NOT NULL DEFAULT 0,
  tries      integer     NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  admin      text,
  PRIMARY KEY (player_id, task_id, period)
);
CREATE INDEX IF NOT EXISTS frost_tasks_pending_idx ON frost_tasks (status) WHERE status = 'pending';

COMMENT ON TABLE snow_rush_runs IS 'Снеговики: проведённые события (день МСК), награды розданы';
COMMENT ON TABLE snow_rush_results IS 'Снеговики: добитые снеговики, место и снежинки игрока за день';
COMMENT ON TABLE frost_tasks IS 'Мороз: ежедневные (сами, забрать кнопкой) и еженедельные задания (ссылка, проверка админом)';
