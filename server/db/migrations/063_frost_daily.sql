-- ── Рейтинг мороза: ежедневная награда за места ────────────────────────────
-- Каждый день в 00:00 МСК первые места рейтинга мороза получают снежинки
-- (FROST_DAILY_PRIZES, shared/definitions.js; выдача — repos/frost.js payDaily).
--
-- frost_daily_runs — одна строка на розданный день: её вставка и есть
-- «день уже роздан» (PRIMARY KEY), так что два процесса или перезапуск не
-- раздадут дважды. day — какой день МСК закончился ('YYYY-MM-DD').
-- frost_daily_prizes — кому, за какое место и сколько.
CREATE TABLE IF NOT EXISTS frost_daily_runs (
  day        text        PRIMARY KEY,
  paid       integer     NOT NULL DEFAULT 0,
  total      integer     NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS frost_daily_prizes (
  day        text        NOT NULL REFERENCES frost_daily_runs(day) ON DELETE CASCADE,
  player_id  bigint      NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  rank       integer     NOT NULL CHECK (rank > 0),
  qty        integer     NOT NULL CHECK (qty > 0),
  delivered  boolean     NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (day, player_id)
);

COMMENT ON TABLE frost_daily_runs IS 'Рейтинг мороза: дни, за которые ежедневная награда уже роздана';
COMMENT ON TABLE frost_daily_prizes IS 'Рейтинг мороза: ежедневная награда — место и снежинки за день';
