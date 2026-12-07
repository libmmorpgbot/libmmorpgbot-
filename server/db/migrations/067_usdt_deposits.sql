-- ── Пополнение USDT (TRC-20) → GRAM (server/db/repos/usdt.js) ──────────────
-- У перевода TRC-20 нет комментария, поэтому платёж узнаётся по СУММЕ: игрок
-- называет, сколько хочет отправить, сервер выдаёт уникальную сумму с
-- «копейками» (10 → 10.0347) и ждёт ровно её. Курс фиксируется в заявке в
-- момент создания — игрок видит, сколько GRAM получит, и получает именно это.
CREATE TABLE IF NOT EXISTS usdt_deposits (
  id           bigserial    PRIMARY KEY,
  player_id    bigint       NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  usdt_amount  numeric(24,6) NOT NULL CHECK (usdt_amount > 0),
  rate         numeric(24,8) NOT NULL CHECK (rate > 0),       -- GRAM за 1 USDT
  gram         numeric(24,8),                                 -- начислено
  status       text         NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending', 'confirmed', 'expired', 'stale')),  -- stale: старше окна, сумма освобождена
  tx_id        text         UNIQUE,                           -- хэш транзакции TRON
  sender       text,
  created_at   timestamptz  NOT NULL DEFAULT now(),
  expires_at   timestamptz  NOT NULL,
  credited_at  timestamptz
);
-- Две открытые заявки на одну сумму — и платёж не отличить. Уникальность
-- среди ждущих (и недавно истёкших — они ещё сопоставляются, см. usdt.js).
CREATE UNIQUE INDEX IF NOT EXISTS usdt_deposits_open_amount
  ON usdt_deposits (usdt_amount) WHERE status IN ('pending', 'expired') AND tx_id IS NULL;
CREATE INDEX IF NOT EXISTS usdt_deposits_player ON usdt_deposits (player_id, created_at DESC);

-- Пришло, но ни к одной заявке не подошло (не та сумма, заявка давно истекла).
-- Один раз на транзакцию: сканер перечитывает недавнее окно нарочно.
CREATE TABLE IF NOT EXISTS usdt_unmatched (
  tx_id       text          PRIMARY KEY,
  usdt_amount numeric(24,6) NOT NULL,
  sender      text,
  chain_ts    timestamptz,
  created_at  timestamptz   NOT NULL DEFAULT now(),
  resolved_by text,
  resolved_at timestamptz
);
