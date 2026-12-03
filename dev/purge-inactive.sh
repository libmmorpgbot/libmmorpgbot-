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
# Перед удалением создаёт недостающие индексы под внешние ключи на players
# (CONCURRENTLY, игру не блокирует) и удаляет пачками по BATCH (500) — с
# прогрессом «удалено N из M». Прерванный запуск (Ctrl+C) теряет только
# текущую пачку; повторный запуск продолжит с оставшихся.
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

# ── индексы под внешние ключи на players ───────────────────────────────────
# Без них удаление каждого игрока заставляет базу целиком просматривать чат,
# личные сообщения, историю рынка и ещё десяток таблиц (каскад и проверка
# ключа ищут строки этого игрока) — на 13 тысячах аккаунтов это часы и
# нагрузка на базу, под которой тормозит игра. CONCURRENTLY: строится без
# блокировки записи, игра идёт как шла. IF NOT EXISTS: повторный запуск
# ничего не делает. Те же индексы — в миграции 059.
# ── зависшие прошлые запуски ───────────────────────────────────────────────
# Ctrl+C в веб-консоли не всегда доходит до базы: прошлое удаление может
# продолжать выполняться на сервере базы. Оно держит блокировки на тех же
# игроках (новые пачки ждут его) и не даёт достроить индексы (CONCURRENTLY
# ждёт окончания всех старых транзакций). Находим такие сеансы и
# предлагаем их остановить — их транзакция откатывается целиком.
STUCK=$(psql "$URL" -qtA -F' | ' <<SQL
SELECT pid, to_char(now() - xact_start, 'HH24:MI:SS'), left(regexp_replace(query, '\s+', ' ', 'g'), 70)
  FROM pg_stat_activity
 WHERE pid <> pg_backend_pid() AND datname = current_database() AND xact_start IS NOT NULL
   AND (query ILIKE '%purge_ids%' OR query ILIKE '%DELETE FROM players%' OR query ILIKE '%CREATE INDEX CONCURRENTLY%_fk_idx%')
 ORDER BY xact_start;
SQL
)
if [ -n "$STUCK" ]; then
  echo
  echo "  ⚠ В базе ещё выполняются прошлые запуски удаления (pid | сколько идёт | запрос):"
  echo "$STUCK" | sed 's/^/    /'
  printf "  Остановить их? Их незаконченное удаление откатится. [да/нет]: "
  read -r ANS
  # «да» в любом регистре, «д», y/yes — tr не умеет кириллицу, поэтому списком.
  case "$(echo "$ANS" | tr -d ' ')" in
    да|Да|ДА|дА|д|Д|y|Y|yes|Yes|YES) ANS=да ;;
  esac
  if [ "$ANS" = "да" ]; then
    for pid in $(echo "$STUCK" | cut -d'|' -f1); do
      psql "$URL" -qtAc "SELECT pg_terminate_backend($pid)" >/dev/null && echo "    остановлен $pid"
    done
    sleep 2
  else
    echo "  Тогда новые пачки будут ждать их окончания."
  fi
fi

# Нерабочие индексы — недостроенные CONCURRENTLY из прерванного запуска:
# IF NOT EXISTS их пропустил бы, а база ими не пользуется. Сносим и строим
# заново ниже.
for idx in $(psql "$URL" -qtA -c "SELECT c.relname FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid WHERE NOT i.indisvalid AND c.relname LIKE '%\_fk\_idx'"); do
  echo "  Перестраиваю недостроенный индекс $idx…"
  psql "$URL" -qc "DROP INDEX CONCURRENTLY IF EXISTS $idx" || true
done

echo
echo "  Готовлю индексы (один раз, игру не блокирует)…"
for spec in \
  "chat_messages(player_id)" "clan_chat(player_id)" \
  "direct_messages(sender_id)" "direct_messages(pair_hi)" \
  "market_listings(buyer_id)" "clan_allocations(allocated_by)" \
  "clan_applications(player_id)" "unmatched_deposits(resolved_player_id)" \
  "clan_contributions(player_id)" "clan_nexum_log(player_id)" "clan_nexum_log(by_id)" \
  "guild_boss_summons(summoned_by)" "guild_boss_summons(killed_by)" "guild_boss_rewards(player_id)" \
  "tournament_score_log(player_id)" "clan_bonus_xp(player_id)"; do
  tbl=${spec%%(*}; col=${spec#*(}; col=${col%)}
  psql "$URL" -qtAc "SELECT to_regclass('$tbl') IS NOT NULL" | grep -q t || continue
  printf "    %s(%s)… " "$tbl" "$col"
  PGOPTIONS='-c client_min_messages=warning' psql "$URL" -qc "CREATE INDEX CONCURRENTLY IF NOT EXISTS ${tbl}_${col}_fk_idx ON $tbl ($col)" && echo ok \
    || echo "    ⚠ индекс $tbl($col) не создан — удаление будет медленнее"
done

# ── удаление пачками ───────────────────────────────────────────────────────
# По BATCH аккаунтов за транзакцию: прогресс виден, база не держит одну
# гигантскую транзакцию, а прерванный запуск (Ctrl+C) теряет только текущую
# пачку — уже удалённые остаются удалёнными, повторный запуск продолжит.
# Список неактивных пересчитывается перед каждой пачкой: кто зашёл в игру,
# пока идёт удаление, из него выпадает.
BATCH="${BATCH:-500}"
DONE=0; HEIRS=0; DISB=0
echo
echo "  Удаляю пачками по $BATCH…"
while :; do
  printf "    пачка… "
  OUT=$(psql "$URL" -v ON_ERROR_STOP=1 -qtA <<SQL
BEGIN;
CREATE TEMP TABLE purge_ids ON COMMIT DROP AS $IDS LIMIT $BATCH;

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

CREATE TEMP TABLE purge_clans ON COMMIT DROP AS
SELECT clan_id FROM clan_members GROUP BY clan_id
HAVING bool_and(player_id IN (SELECT id FROM purge_ids));

DELETE FROM market_listings WHERE seller_id IN (SELECT id FROM purge_ids) OR buyer_id IN (SELECT id FROM purge_ids);
UPDATE clan_allocations SET allocated_by = NULL WHERE allocated_by IN (SELECT id FROM purge_ids);
UPDATE unmatched_deposits SET resolved_player_id = NULL WHERE resolved_player_id IN (SELECT id FROM purge_ids);
DELETE FROM gram_tx WHERE player_id IN (SELECT id FROM purge_ids);
DELETE FROM ledger  WHERE player_id IN (SELECT id FROM purge_ids);
DELETE FROM players WHERE id IN (SELECT id FROM purge_ids);
DELETE FROM clan_applications WHERE clan_id IN (SELECT clan_id FROM purge_clans);
DELETE FROM clans WHERE id IN (SELECT clan_id FROM purge_clans);

SELECT (SELECT count(*) FROM purge_ids) || ' ' || (SELECT count(*) FROM purge_heirs) || ' ' || (SELECT count(*) FROM purge_clans);
COMMIT;
SQL
) || { echo "  ✗ Ошибка на пачке — уже удалено: $DONE. Запусти скрипт ещё раз, он продолжит." >&2; exit 1; }
  read -r N H C <<<"$(echo "$OUT" | grep -E '^[0-9]+ [0-9]+ [0-9]+$' | tail -1)"
  N=${N:-0}
  [ "$N" -gt 0 ] || { echo "больше нет"; break; }
  DONE=$((DONE + N)); HEIRS=$((HEIRS + ${H:-0})); DISB=$((DISB + ${C:-0}))
  echo "удалено $DONE из $TOTAL"
done

echo
echo "  ✓ Готово: удалено аккаунтов: $DONE, передано кланов: $HEIRS, распущено кланов: $DISB."
echo
