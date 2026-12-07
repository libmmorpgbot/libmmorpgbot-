-- ── Кнопка «APK» (server/apk.js, claimApkBonus в repos/shop.js) ────────────
-- Мешок Либерти за скачивание APK-версии игры — один раз на аккаунт. Флаг
-- ставится условным UPDATE до выдачи, как у набора новичка и письма.
ALTER TABLE player_progress
  ADD COLUMN IF NOT EXISTS apk_bonus_claimed boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN player_progress.apk_bonus_claimed IS
  'Мешок Либерти за скачивание APK получен (кнопка «APK» под «Морозом»), один раз на аккаунт';
