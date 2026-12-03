-- ── Индексы под внешние ключи на players ────────────────────────────────────
-- Удаление игрока (кнопка «Удалить неактивные» в админке, dev/purge-inactive.sh)
-- каскадом чистит или обнуляет его строки в этих таблицах, а проверка ключа
-- ищет их. Без индекса по колонке игрока каждое удаление — полный просмотр
-- таблицы (чат, личные сообщения, история рынка…): на тысячах аккаунтов это
-- часы и нагрузка на базу. dev/purge-inactive.sh создаёт их же CONCURRENTLY
-- (без блокировки) — здесь IF NOT EXISTS, чтобы не строить второй раз.
CREATE INDEX IF NOT EXISTS chat_messages_player_id_fk_idx          ON chat_messages (player_id);
CREATE INDEX IF NOT EXISTS clan_chat_player_id_fk_idx              ON clan_chat (player_id);
CREATE INDEX IF NOT EXISTS direct_messages_sender_id_fk_idx        ON direct_messages (sender_id);
CREATE INDEX IF NOT EXISTS direct_messages_pair_hi_fk_idx          ON direct_messages (pair_hi);
CREATE INDEX IF NOT EXISTS market_listings_buyer_id_fk_idx         ON market_listings (buyer_id);
CREATE INDEX IF NOT EXISTS clan_allocations_allocated_by_fk_idx    ON clan_allocations (allocated_by);
CREATE INDEX IF NOT EXISTS clan_applications_player_id_fk_idx      ON clan_applications (player_id);
CREATE INDEX IF NOT EXISTS unmatched_deposits_resolved_player_id_fk_idx ON unmatched_deposits (resolved_player_id);
CREATE INDEX IF NOT EXISTS clan_contributions_player_id_fk_idx     ON clan_contributions (player_id);
CREATE INDEX IF NOT EXISTS clan_nexum_log_player_id_fk_idx         ON clan_nexum_log (player_id);
CREATE INDEX IF NOT EXISTS clan_nexum_log_by_id_fk_idx             ON clan_nexum_log (by_id);
CREATE INDEX IF NOT EXISTS guild_boss_summons_summoned_by_fk_idx   ON guild_boss_summons (summoned_by);
CREATE INDEX IF NOT EXISTS guild_boss_summons_killed_by_fk_idx     ON guild_boss_summons (killed_by);
CREATE INDEX IF NOT EXISTS guild_boss_rewards_player_id_fk_idx     ON guild_boss_rewards (player_id);
CREATE INDEX IF NOT EXISTS tournament_score_log_player_id_fk_idx   ON tournament_score_log (player_id);
CREATE INDEX IF NOT EXISTS clan_bonus_xp_player_id_fk_idx          ON clan_bonus_xp (player_id);
