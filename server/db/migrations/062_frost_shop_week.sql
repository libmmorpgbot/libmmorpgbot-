-- ── Магазин снежинок: недельный лимит ──────────────────────────────────────
-- Каждого товара магазина снежинок (FROST_SHOP) — не больше
-- FROST_SHOP_WEEK_LIMIT штук в неделю. week — понедельник недели по МСК
-- (seasonWeekKey, 'YYYY-MM-DD'); новая неделя — новые строки, счёт с нуля.
-- Строку блокирует покупка (repos/frost.js buy) после items.lockPlayer, так
-- что два клика подряд не пройдут проверку по одному чтению.
CREATE TABLE IF NOT EXISTS frost_shop_buys (
  player_id  bigint      NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  week       text        NOT NULL,
  offer_id   text        NOT NULL,
  bought     integer     NOT NULL DEFAULT 0 CHECK (bought >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (player_id, week, offer_id)
);

COMMENT ON TABLE frost_shop_buys IS 'Магазин снежинок: сколько штук каждого товара игрок купил за неделю (лимит FROST_SHOP_WEEK_LIMIT)';
