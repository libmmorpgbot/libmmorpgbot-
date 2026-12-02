#!/usr/bin/env bash
# ═══════════════════════════════════════════════════════════════════════════
#  purge-inactive.sh — удалить аккаунты, не заходившие N дней (по умолчанию 3)
# ═══════════════════════════════════════════════════════════════════════════
#
#   bash /srv/liberty/app/dev/purge-inactive.sh          не заходили 3+ дня
#   DAYS=7 bash /srv/liberty/app/dev/purge-inactive.sh   не заходили 7+ дней
#
# То же, что кнопка «Удалить неактивные аккаунты» в админке
# (server/db/repos/purge.js), только из консоли сервера: удаляет ЦЕЛИКОМ —
# вещи, прогресс, GRAM, лоты, сообщения, историю денег (ledger, gram_tx).
# Вернуть нельзя. Поэтому сперва показывает, кто попадает под удаление, и
# ничего не трогает, пока не напишешь УДАЛИТЬ.
#
# «Не заходил» — последняя активность: вход (players.last_login_at, миграция
# 058), изменение игрока или его прогресса (позиция пишется каждые 20 секунд,
# пока игрок в игре) — так что тот, кто сейчас играет, под удаление не
# попадает. Клан удалённого лидера переходит к сильнейшему из оставшихся,
# опустевший клан распускается.
#
# Пароль doadmin вводится (read -s), а не пишется в команду — не попадает ни
# на экран, ни в ~/.bash_history. Подключение — как у dev/delete-player.sh.
set -euo pipefail

DAYS="${DAYS:-3}"
[[ "$DAYS" =~ ^[0-9]+$ ]] && [ "$DAYS" -ge 1 ] || { echo "DAYS должно быть числом ≥ 1" >&2; exit 1; }

HOST=private-liberty-db-do-user-42796403-0.m.db.ondigitalocean.com
PORT=25060
DB=liberty

echo
echo "  Liberty — удаление аккаунтов, не заходивших ${DAYS}+ дн."
echo "  ─────────────────────────────────────────────────"
echo
printf "  Пароль doadmin (ввод не отображается): "
read -rs PGPASS
echo; echo
[ -n "$PGPASS" ] || { echo "  Пароль не введён." >&2; exit 1; }

enc() { printf '%s' "$1" | od -An -tx1 -v | tr -d ' \n' | sed 's/../%&/g'; }
URL="postgresql://doadmin:$(enc "$PGPASS")@${HOST}:${PORT}/${DB}?sslmode=require"
unset PGPASS

ERR=$(PGCONNECT_TIMEOUT=15 psql "$URL" -tAc 'SELECT 1' 2>&1 >/dev/null) || {
  echo "  ✗ Не подключился к базе:" >&2
  echo "    $ERR" >&2
  exit 1; }

# Последняя активность — то же выражение, что в repos/purge.js. Колонки
# last_login_at может ещё не быть (миграция 058 не накатана) — тогда без неё.
HAS_LOGIN=$(psql "$URL" -tAc "SELECT count(*) FROM information_schema.columns WHERE table_name='players' AND column_name='last_login_at'")
if [ "$HAS_LOGIN" = "1" ]; then LOGIN="COALESCE(p.last_login_at, p.created_at)"; else LOGIN="p.created_at"; fi
ACT="GREATEST(p.created_at, p.updated_at, $LOGIN, COALESCE(pp.updated_at, p.created_at))"
IDS="SELECT p.id FROM players p LEFT JOIN player_progress pp ON pp.player_id = p.id WHERE $ACT < now() - make_interval(days => $DAYS)"

echo "  Под удаление попадают:"
psql "$URL" -tA -F' ' <<SQL | sed 's/^/    /'
WITH ids AS ($IDS)
SELECT 'аккаунтов:              ' || (SELECT count(*) FROM ids)
UNION ALL SELECT 'с GRAM на балансе:      ' || count(*) || '  (всего ' || COALESCE(round(sum(amount), 2), 0) || ' GRAM)'
  FROM balances WHERE player_id IN (SELECT id FROM ids) AND currency = 'gram' AND amount > 0
UNION ALL SELECT 'пополняли GRAM:         ' || count(DISTINCT player_id)
  FROM gram_tx WHERE player_id IN (SELECT id FROM ids) AND type = 'deposit' AND status = 'confirmed'
UNION ALL SELECT 'лидеров кланов:         ' || count(*)
  FROM clan_members WHERE player_id IN (SELECT id FROM ids) AND role = 'leader'
UNION ALL SELECT 'активных лотов на рынке:' || count(*)
  FROM market_listings WHERE seller_id IN (SELECT id FROM ids) AND status = 'active';
SQL

TOTAL=$(psql "$URL" -tAc "SELECT count(*) FROM ($IDS) x")
if [ "$TOTAL" = "0" ]; then echo; echo "  Удалять некого."; echo; exit 0; fi

echo
echo "  Первые 20 по уровню:"
psql "$URL" -tA -F' · ' <<SQL | sed 's/^/    /'
SELECT p.username, 'ур. ' || COALESCE(pp.lvl, 0), 'был: ' || to_char($ACT, 'DD.MM.YYYY')
  FROM players p LEFT JOIN player_progress pp ON pp.player_id = p.id
 WHERE p.id IN ($IDS)
 ORDER BY pp.lvl DESC NULLS LAST LIMIT 20;
SQL

echo
echo "  ⚠ Будет удалено $TOTAL аккаунтов целиком. Вернуть нельзя."
printf "  Напиши УДАЛИТЬ, чтобы продолжить: "
read -r CONFIRM
[ "$CONFIRM" = "УДАЛИТЬ" ] || { echo "  Отменено, ничего не удалено."; exit 1; }

echo
echo "  Удаляю…"
psql "$URL" -v ON_ERROR_STOP=1 -q <<SQL
BEGIN;
CREATE TEMP TABLE purge_ids ON COMMIT DROP AS $IDS;

-- Клан удалённого лидера — сильнейшему из оставшихся (лидер один,
-- clan_members_leader_key: старого сперва в рядовые).
CREATE TEMP TABLE purge_heirs ON COMMIT DROP AS
SELECT DISTINCT ON (m.clan_id) m.clan_id, h.player_id AS heir
  FROM clan_members m
  JOIN clan_members h ON h.clan_id = m.clan_id AND h.player_id NOT IN (SELECT id FROM purge_ids)
  JOIN players hp ON hp.id = h.player_id
 WHERE m.role = 'leader' AND m.player_id IN (SELECT id FROM purge_ids)
 ORDER BY m.clan_id, hp.bm DESC, h.joined_at;
UPDATE clan_members SET role = 'member'
 WHERE role = 'leader' AND clan_id IN (SELECT clan_id FROM purge_heirs);
UPDATE clan_members c SET role = 'leader'
  FROM purge_heirs h WHERE c.clan_id = h.clan_id AND c.player_id = h.heir;

-- Кланы, где останутся одни удаляемые, — распустить.
CREATE TEMP TABLE purge_clans ON COMMIT DROP AS
SELECT clan_id FROM clan_members GROUP BY clan_id
HAVING bool_and(player_id IN (SELECT id FROM purge_ids));

-- Таблицы, которые держат игрока без каскада.
DELETE FROM market_listings WHERE seller_id IN (SELECT id FROM purge_ids) OR buyer_id IN (SELECT id FROM purge_ids);
UPDATE clan_allocations SET allocated_by = NULL WHERE allocated_by IN (SELECT id FROM purge_ids);
UPDATE unmatched_deposits SET resolved_player_id = NULL WHERE resolved_player_id IN (SELECT id FROM purge_ids);
DELETE FROM gram_tx WHERE player_id IN (SELECT id FROM purge_ids);
DELETE FROM ledger  WHERE player_id IN (SELECT id FROM purge_ids);

-- Всё остальное — каскадом вместе с игроком.
DELETE FROM players WHERE id IN (SELECT id FROM purge_ids);

DELETE FROM clan_applications WHERE clan_id IN (SELECT clan_id FROM purge_clans);
DELETE FROM clans WHERE id IN (SELECT clan_id FROM purge_clans);

SELECT 'удалено аккаунтов: ' || (SELECT count(*) FROM purge_ids)
    || ', передано кланов: ' || (SELECT count(*) FROM purge_heirs)
    || ', распущено кланов: ' || (SELECT count(*) FROM purge_clans) AS "Итог";
COMMIT;
SQL
echo
echo "  ✓ Готово."
echo
