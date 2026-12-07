-- ── USDT TRC-20: ручная проверка админом через бота (server/usdt-cards.js) ──
-- Игрок переводит точную сумму и жмёт «Я оплатил» — заявка становится
-- 'claimed' и уходит карточкой в бот; «Принять» — 'confirmed' и GRAM,
-- «Отклонить» — 'rejected'. Автозачисление по сети выключено.
ALTER TABLE usdt_deposits ADD COLUMN IF NOT EXISTS claimed_at  timestamptz;
ALTER TABLE usdt_deposits ADD COLUMN IF NOT EXISTS tx_hint     text;   -- хэш, который вписал игрок
ALTER TABLE usdt_deposits ADD COLUMN IF NOT EXISTS decided_by  text;
ALTER TABLE usdt_deposits ADD COLUMN IF NOT EXISTS decided_at  timestamptz;

ALTER TABLE usdt_deposits DROP CONSTRAINT IF EXISTS usdt_deposits_status_check;
ALTER TABLE usdt_deposits ADD CONSTRAINT usdt_deposits_status_check
  CHECK (status IN ('pending', 'claimed', 'confirmed', 'expired', 'stale', 'rejected'));

-- Сумма на проверке тоже занята: по ней админ узнаёт перевод в кошельке.
DROP INDEX IF EXISTS usdt_deposits_open_amount;
CREATE UNIQUE INDEX IF NOT EXISTS usdt_deposits_open_amount
  ON usdt_deposits (usdt_amount) WHERE status IN ('pending', 'claimed', 'expired') AND tx_id IS NULL;
