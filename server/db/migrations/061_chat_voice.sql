-- ── Голосовые сообщения в чате ─────────────────────────────────────────────
-- Запись загружается отдельно (сокет 'chatVoiceUpload') и получает случайный
-- токен; сообщение потом ссылается на неё этим токеном — так голосовое идёт
-- через тот же путь, что и текст: кулдаун, мут/бан, клан, личные.
--
-- Хранится в базе, а не на диске: сервер может переехать или стоять в
-- нескольких экземплярах, а база у них одна. Размер ограничен (≤ 160 КБ,
-- ≤ 30 с), и записи старше 14 дней удаляются (workers.maintain) — чат не
-- архив, а гигабайты чужих голосов — это и место, и ответственность.
--
-- Удалили игрока — его голосовые уходят каскадом вместе с ним.
CREATE TABLE IF NOT EXISTS chat_voice (
  id          bigserial   PRIMARY KEY,
  token       text        NOT NULL UNIQUE,
  player_id   bigint      NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  mime        text        NOT NULL,
  dur_ms      integer     NOT NULL CHECK (dur_ms > 0 AND dur_ms <= 31000),
  data        bytea       NOT NULL,
  used        boolean     NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_voice_created_idx ON chat_voice (created_at);
CREATE INDEX IF NOT EXISTS chat_voice_player_idx  ON chat_voice (player_id, created_at);

-- Сообщение несёт { t: токен, d: длительность в мс }.
ALTER TABLE chat_messages   ADD COLUMN IF NOT EXISTS voice jsonb;
ALTER TABLE clan_chat       ADD COLUMN IF NOT EXISTS voice jsonb;
ALTER TABLE direct_messages ADD COLUMN IF NOT EXISTS voice jsonb;
