#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════
#  transfer-player.sh — перенести персонажа на другой Telegram-аккаунт
# ═══════════════════════════════════════════════════════════════════════════
#
#   bash dev/transfer-player.sh <from_telegram_id> <to_telegram_id>
#
# Личность аккаунта — players.telegram_id (миграция 018); всё остальное
# (вещи, прогресс, баланс, клан, ledger) висит на players.id. Поэтому перенос —
# это смена telegram_id у строки игрока: id не меняется, и ничего двигать не
# надо.
#
# Если на целевом telegram_id уже есть аккаунт, он сперва УДАЛЯЕТСЯ целиком —
# тем же каскадом, что и в dev/delete-player.sh (включая его проверку внешних
# ключей). Удаление и перенос идут одной транзакцией: либо всё, либо ничего.
#
# Рефералы, которых привёл старый аккаунт (players.referred_by хранит
# telegram_id), переписываются на новый. Санкции чата (chat_sanctions) не
# переносятся: они про человека, а не про персонажа.
#
# Оба аккаунта должны быть не в игре: сервер держит сессию по telegram_id, и
# автосохранение онлайн-игрока может записать старое состояние поверх.
#
# Нужен пароль doadmin (у liberty_app нет DELETE на ledger/gram_tx).
set -euo pipefail

if [ $# -ne 2 ] || ! [[ "$1" =~ ^[0-9]+$ ]] || ! [[ "$2" =~ ^[0-9]+$ ]] || [ "$1" = "$2" ]; then
  echo "Использование: bash dev/transfer-player.sh <from_telegram_id> <to_telegram_id>" >&2
  exit 1
fi
FROM="$1"
TO="$2"

HOST=private-liberty-db-do-user-42796403-0.m.db.ondigitalocean.com
PORT=25060
DB=liberty

echo
echo "  Liberty — перенос персонажа $FROM → $TO"
echo "  ──────────────────────────────────────────────"
echo
printf "  Пароль doadmin (ввод не отображается): "
read -rs PGPASS
echo; echo
[ -n "$PGPASS" ] || { echo "  Пароль не введён." >&2; exit 1; }

enc() { printf '%s' "$1" | od -An -tx1 -v | tr -d ' \n' | sed 's/../%&/g'; }
URL="postgresql://doadmin:$(enc "$PGPASS")@${HOST}:${PORT}/${DB}?sslmode=require"

PGCONNECT_TIMEOUT=15 psql "$URL" -tAc 'SELECT 1' >/dev/null 2>&1 || {
  echo "  ✗ Не подключился — проверь пароль (нужен doadmin)." >&2; exit 1; }

show() {
  psql "$URL" -tA -v tg="$1" -f - <<'SQL'
SELECT '    username: ' || p.username || ', id: ' || p.id || ', bm: ' || p.bm
    || ', banned: ' || p.banned || ', создан: ' || p.created_at
    || E'\n    ledger: '  || (SELECT count(*) FROM ledger  WHERE player_id = p.id)
    || ', gram_tx: '      || (SELECT count(*) FROM gram_tx WHERE player_id = p.id)
    || ', лотов: '        || (SELECT count(*) FROM market_listings WHERE seller_id = p.id AND status = 'active')
    || ', клан: '         || COALESCE((SELECT role::text FROM clan_members WHERE player_id = p.id), '—')
  FROM players p WHERE p.telegram_id = :'tg';
SQL
}

# Через stdin, а не -c: psql подставляет :'tg' только в тексте из файла/stdin.
uname() {
  psql "$URL" -tA -v ON_ERROR_STOP=1 -v tg="$1" -f - <<'SQL'
SELECT username FROM players WHERE telegram_id = :'tg';
SQL
}
SRC=$(uname "$FROM")
[ -n "$SRC" ] || { echo "  Игрок с telegram_id=$FROM не найден." >&2; exit 1; }
DST=$(uname "$TO")

echo "  Переносится (telegram_id=$FROM):"; show "$FROM"; echo
if [ -n "$DST" ]; then
  echo "  ⚠ Будет УДАЛЁН безвозвратно (telegram_id=$TO):"; show "$TO"; echo
else
  echo "  На telegram_id=$TO аккаунта нет — удалять нечего."; echo
fi

printf "  Введи username переносимого персонажа «%s» для подтверждения: " "$SRC"
read -r CONFIRM
[ "$CONFIRM" = "$SRC" ] || { echo "  Отменено."; exit 1; }
if [ -n "$DST" ]; then
  printf "  Введи username удаляемого аккаунта «%s» для подтверждения: " "$DST"
  read -r CONFIRM
  [ "$CONFIRM" = "$DST" ] || { echo "  Отменено."; exit 1; }
fi
echo

psql "$URL" -v ON_ERROR_STOP=1 -v from="$FROM" -v to="$TO" --single-transaction -f - <<'SQL'
-- 1) Удаление аккаунта на целевом telegram_id (тело из dev/delete-player.sh).
CREATE TEMP TABLE doomed AS
SELECT id, username, telegram_id FROM players WHERE telegram_id = :'to';

DO $guard$
DECLARE unhandled text;
BEGIN
  SELECT string_agg(tbl || '.' || col, ', ') INTO unhandled FROM (
    SELECT cl.relname::text AS tbl, a.attname AS col
      FROM pg_constraint c
      JOIN pg_class cl ON cl.oid = c.conrelid
      JOIN unnest(c.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
      JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.attnum
     WHERE c.contype = 'f'
       AND c.confrelid = 'players'::regclass
       AND c.confdeltype IN ('a', 'r')
  ) f
  WHERE (f.tbl, f.col) NOT IN (
    ('ledger', 'player_id'), ('gram_tx', 'player_id'),
    ('market_listings', 'seller_id'), ('market_listings', 'buyer_id'),
    ('clan_allocations', 'allocated_by'),
    ('unmatched_deposits', 'resolved_player_id')
  );
  IF unhandled IS NOT NULL THEN
    RAISE EXCEPTION
      'transfer-player: на players ссылается таблица, которую скрипт не чистит: %. Добавь для неё DELETE выше и внеси в этот список.',
      unhandled;
  END IF;
END
$guard$;

CREATE TEMP TABLE doomed_items AS
SELECT item_id AS id FROM market_listings
 WHERE item_id IS NOT NULL AND (seller_id IN (SELECT id FROM doomed)
                                OR buyer_id IN (SELECT id FROM doomed));
DELETE FROM market_listings WHERE seller_id IN (SELECT id FROM doomed)
                               OR buyer_id  IN (SELECT id FROM doomed);
DELETE FROM player_items WHERE player_id IS NULL
                           AND id IN (SELECT id FROM doomed_items);

DELETE FROM gram_tx WHERE player_id IN (SELECT id FROM doomed);

UPDATE unmatched_deposits
   SET resolved_player_id = NULL, resolved_at = NULL, resolved_by = NULL
 WHERE resolved_player_id IN (SELECT id FROM doomed);

UPDATE clan_allocations SET allocated_by = NULL
 WHERE allocated_by IN (SELECT id FROM doomed);

DELETE FROM chat_messages WHERE player_id IN (SELECT id FROM doomed);
DELETE FROM clan_chat     WHERE player_id IN (SELECT id FROM doomed);
DELETE FROM direct_messages WHERE sender_id IN (SELECT id FROM doomed);

DELETE FROM player_logs WHERE player_id IN (SELECT id FROM doomed);

UPDATE players SET referred_by = NULL
 WHERE referred_by IN (SELECT telegram_id FROM doomed);

DELETE FROM ledger  WHERE player_id IN (SELECT id FROM doomed);
DELETE FROM players WHERE id IN (SELECT id FROM doomed);

-- 2) Перенос: тот же players.id, новый telegram_id.
UPDATE players SET telegram_id = :'to', updated_at = now()
 WHERE telegram_id = :'from';
-- psql не подставляет :'to' внутри DO, поэтому проверка — делением на ноль.
SELECT 1 / (count(*) = 1)::int FROM players WHERE telegram_id = :'to';

-- 3) Рефералы старого аккаунта — на новый telegram_id.
UPDATE players SET referred_by = :'to' WHERE referred_by = :'from';
SQL

echo "  Готово: персонаж «$SRC» теперь на telegram_id=$TO."
