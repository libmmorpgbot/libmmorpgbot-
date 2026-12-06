-- ── Пуш-уведомления Android-приложения (server/push.js) ────────────────────
-- Один FCM-токен — одно устройство. PRIMARY KEY по токену: устройство, на
-- котором сменили аккаунт, просто переезжает на новый player_id (upsert в
-- push.register). Токен, который FCM назвал недействительным, удаляется.
CREATE TABLE IF NOT EXISTS push_tokens (
  token      text        PRIMARY KEY,
  player_id  bigint      NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  platform   text        NOT NULL DEFAULT 'android',
  app_ver    text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS push_tokens_player_idx ON push_tokens (player_id);
