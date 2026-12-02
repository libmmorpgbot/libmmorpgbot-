// ═══════════════════════════════════════════════════════════════════════
//  LOCALIZATION — ru (source of truth) / en / uk / es / tr / pt (Brazil)
// ═══════════════════════════════════════════════════════════════════════
// Architecture: every data array (ITEM_DEF, QUEST_DEF, ENEMY_DEF, SKILL_DEF,
// CHAR_DEF, PASSIVE_CLASS_DEF, PASSIVE_COMMON_DEF, NPC_DEF, MERCHANT_SHOP,
// EQ_SLOTS, UPGRADE_DEF, CLAN_LEVELS, _RARITY_NAMES, _SLOT_NAMES) already has
// Russian text baked directly into its name/desc/title/label fields, and
// every UI call site just reads those fields (`ITEM_DEF.find(d => d.id ===
// x).name`). Rather than rewiring every one of those (100+) call sites,
// applyLocale() below MUTATES the fields in place when the language changes
// — every existing lookup then automatically shows the right language with
// zero call-site changes. _i18nSnapshot() captures a pristine copy of every
// RU field ONCE (before any mutation ever happens), so applyLocale() always
// derives a language's text from the untouched original, however many times
// the user switches back and forth — never from a possibly-already-mutated
// current value.
//
// Scope note: this pass covers game "content" (item/material/quest/skill/
// class/NPC/rarity names) and the static chrome wired up via data-i18n
// attributes (nav tabs, chat panel, death screen). It deliberately does NOT
// retranslate the live monster nameplate (target-frame health bar, drawn
// from server-computed e.name) — the server bakes a rank word + species
// name with no per-client language concept, and localizing it correctly
// needs either server changes or the client independently recomputing names
// from e.eid — a reasonable follow-up, not attempted here. Quest kill-
// tracking (which matches by these same RU species names client-side, see
// onEnemyKill in js/quests.js) is kept correct since QUEST_DEF's enemies[]
// arrays are retranslated in lockstep with ENEMY_DEF's names below.
// Dynamically-generated modal HTML deep inside js/ui.js (market rows, craft
// dialogs, etc.) isn't rewired either — untranslated UI chrome just falls
// back to displaying Russian, which never breaks anything.

const I18N_LANGS = [
  { code: 'ru', native: 'Русский',    flag: '🇷🇺' },
  { code: 'en', native: 'English',    flag: '🇬🇧' },
  { code: 'uk', native: 'Українська', flag: '🇺🇦' },
  { code: 'es', native: 'Español',    flag: '🇪🇸' },
  { code: 'tr', native: 'Türkçe',     flag: '🇹🇷' },
  { code: 'pt', native: 'Português',  flag: '🇧🇷' },
];
let currentLang = 'ru';

// ── UI chrome strings (static HTML wired via data-i18n / data-i18n-placeholder) ──
const I18N_UI = {
  navGame:      { ru: 'Игра',      en: 'Game',      uk: 'Гра',        es: 'Juego',       tr: 'Oyun',      pt: 'Jogo' },
  navChar:      { ru: 'Персонаж',  en: 'Character', uk: 'Персонаж',   es: 'Personaje',   tr: 'Karakter',  pt: 'Personagem' },
  navMap:       { ru: 'Карта',     en: 'Map',        uk: 'Карта',      es: 'Mapa',        tr: 'Harita',    pt: 'Mapa' },
  navQuests:    { ru: 'Квесты',    en: 'Quests',     uk: 'Квести',     es: 'Misiones',    tr: 'Görevler',  pt: 'Missões' },
  navClans:     { ru: 'Кланы',     en: 'Clans',      uk: 'Клани',      es: 'Clanes',      tr: 'Klanlar',   pt: 'Clãs' },
  navProfile:   { ru: 'Профиль',   en: 'Profile',    uk: 'Профіль',    es: 'Perfil',      tr: 'Profil',    pt: 'Perfil' },

  chatTabGlobal:{ ru: 'Общий', en: 'Global', uk: 'Загальний', es: 'General', tr: 'Genel',   pt: 'Geral' },
  chatTabClan:  { ru: 'Клан',  en: 'Clan',   uk: 'Клан',      es: 'Clan',    tr: 'Klan',    pt: 'Clã' },
  chatTabDm:    { ru: 'Беседа',en: 'Chat',   uk: 'Бесіда',    es: 'Chat',    tr: 'Sohbet',  pt: 'Conversa' },
  chatTitle:    { ru: 'Чат',   en: 'Chat',   uk: 'Чат',       es: 'Chat',    tr: 'Sohbet',  pt: 'Chat' },
  chatPlaceholder: { ru: 'Сообщение...', en: 'Message...', uk: 'Повідомлення...', es: 'Mensaje...', tr: 'Mesaj...', pt: 'Mensagem...' },
  chatPlaceholderClan: { ru: 'Сообщение клану...', en: 'Message to clan...', uk: 'Повідомлення клану...', es: 'Mensaje al clan...', tr: 'Klana mesaj...', pt: 'Mensagem ao clã...' },
  chatPlaceholderDmEmpty: { ru: '@ник сообщение...', en: '@nick message...', uk: '@нік повідомлення...', es: '@nick mensaje...', tr: '@kullanıcı mesaj...', pt: '@nick mensagem...' },
  chatPlaceholderDmActive: { ru: 'Сообщение @{u}...', en: 'Message @{u}...', uk: 'Повідомлення @{u}...', es: 'Mensaje a @{u}...', tr: '@{u} mesaj...', pt: 'Mensagem @{u}...' },
  chatDmNoPartner: { ru: 'Выберите беседу выше или отметьте @ник', en: 'Pick a conversation above or mention @nick', uk: 'Оберіть бесіду вище або відмітьте @нік', es: 'Elige una conversación arriba o menciona a @nick', tr: 'Yukarıdan bir sohbet seç ya da @kullanıcı etiketle', pt: 'Escolha uma conversa acima ou mencione @nick' },
  chatTranslateError: { ru: 'Не удалось перевести', en: 'Translation failed', uk: 'Не вдалося перекласти', es: 'No se pudo traducir', tr: 'Çeviri başarısız', pt: 'Falha ao traduzir' },
  chatTranslateBusy: { ru: 'Слишком часто — подождите секунду', en: 'Too fast — wait a second', uk: 'Занадто часто — зачекайте секунду', es: 'Demasiado rápido: espera un segundo', tr: 'Çok hızlı — bir saniye bekleyin', pt: 'Rápido demais — espere um segundo' },
  chatTranslateUnavailable: { ru: 'Перевод временно недоступен, попробуйте позже', en: 'Translation is unavailable right now, try again later', uk: 'Переклад тимчасово недоступний, спробуйте пізніше', es: 'La traducción no está disponible ahora, inténtalo más tarde', tr: 'Çeviri şu anda kullanılamıyor, daha sonra deneyin', pt: 'A tradução está indisponível agora, tente mais tarde' },

  deathTitle:   { ru: 'ВЫ ПАЛИ', en: 'YOU DIED', uk: 'ВИ ЗАГИНУЛИ', es: 'HAS MUERTO', tr: 'ÖLDÜN', pt: 'VOCÊ MORREU' },
  deathRespawn: { ru: 'Возродиться (10% HP)', en: 'Respawn (10% HP)', uk: 'Відродитися (10% HP)', es: 'Reaparecer (10% HP)', tr: 'Yeniden Doğ (%10 HP)', pt: 'Reviver (10% HP)' },

  profileTabWallet:  { ru: 'Кошелёк', en: 'Wallet', uk: 'Гаманець', es: 'Billetera', tr: 'Cüzdan', pt: 'Carteira' },
  profileTabFriends: { ru: 'Друзья',  en: 'Friends', uk: 'Друзі',    es: 'Amigos',    tr: 'Arkadaşlar', pt: 'Amigos' },
  profileTabLang:    { ru: 'Язык',    en: 'Language', uk: 'Мова',    es: 'Idioma',    tr: 'Dil',    pt: 'Idioma' },
  langPickerTitle:   { ru: 'Язык игры', en: 'Game Language', uk: 'Мова гри', es: 'Idioma del juego', tr: 'Oyun Dili', pt: 'Idioma do Jogo' },
  profileTabSound:   { ru: 'Звук',    en: 'Sound', uk: 'Звук',    es: 'Sonido',    tr: 'Ses',    pt: 'Som' },
  profileTabHistory: { ru: 'История', en: 'History', uk: 'Історія', es: 'Historial', tr: 'Geçmiş', pt: 'Histórico' },
  pvpHistoryHdr:     { ru: 'История боёв', en: 'Battle history', uk: 'Історія боїв', es: 'Historial de combates', tr: 'Savaş geçmişi', pt: 'Histórico de batalhas' },
  noPvpHistoryHint:  { ru: 'Пока нет истории боёв', en: 'No battle history yet', uk: 'Поки немає історії боїв', es: 'Aún no hay historial de combates', tr: 'Henüz savaş geçmişi yok', pt: 'Ainda não há histórico de batalhas' },
  pvpModeDeathBattle:{ ru: 'Битва на смерть', en: 'Death Battle', uk: 'Битва на смерть', es: 'Batalla a muerte', tr: 'Ölüm Savaşı', pt: 'Batalha mortal' },
  pvpModeArena3:     { ru: 'Арена 3х3', en: 'Arena 3v3', uk: 'Арена 3х3', es: 'Arena 3v3', tr: 'Arena 3v3', pt: 'Arena 3x3' },
  pvpModeRace10:     { ru: 'Кровавая Башня', en: 'Blood Tower', uk: 'Кривава Вежа', es: 'Torre de Sangre', tr: 'Kan Kulesi', pt: 'Torre de Sangue' },
  pvpModeOpenPvp:    { ru: 'PvP', en: 'PvP', uk: 'PvP', es: 'PvP', tr: 'PvP', pt: 'PvP' },
  pvpHistKillFmt:    { ru: 'Вы убили {u}', en: 'You killed {u}', uk: 'Ви вбили {u}', es: 'Mataste a {u}', tr: '{u} adlı oyuncuyu öldürdün', pt: 'Você matou {u}' },
  pvpHistKill:       { ru: 'Убийство', en: 'Kill', uk: 'Вбивство', es: 'Asesinato', tr: 'Öldürme', pt: 'Assassinato' },
  pvpHistDeathFmt:   { ru: 'Вас убил {u}', en: '{u} killed you', uk: 'Вас вбив {u}', es: '{u} te mató', tr: '{u} seni öldürdü', pt: '{u} te matou' },
  pvpHistDeath:      { ru: 'Вас убили', en: 'You died', uk: 'Вас вбили', es: 'Moriste', tr: 'Öldün', pt: 'Você morreu' },
  pvpHistWin:        { ru: 'Победа', en: 'Victory', uk: 'Перемога', es: 'Victoria', tr: 'Zafer', pt: 'Vitória' },
  pvpHistLose:       { ru: 'Поражение', en: 'Defeat', uk: 'Поразка', es: 'Derrota', tr: 'Yenilgi', pt: 'Derrota' },
  sfxSectionTitle:   { ru: 'Звуковые эффекты', en: 'Sound effects', uk: 'Звукові ефекти', es: 'Efectos de sonido', tr: 'Ses efektleri', pt: 'Efeitos sonoros' },
  sfxOnLbl:          { ru: 'Включены', en: 'On', uk: 'Увімкнено', es: 'Activados', tr: 'Açık', pt: 'Ativados' },
  sfxOffLbl:         { ru: 'Выключены', en: 'Off', uk: 'Вимкнено', es: 'Desactivados', tr: 'Kapalı', pt: 'Desativados' },
  sfxHint:           { ru: 'Удары, смерть врагов, лут и появление босса', en: 'Hits, enemy deaths, loot and boss spawns', uk: 'Удари, смерть ворогів, лут і поява боса', es: 'Golpes, muertes de enemigos, botín y aparición del jefe', tr: 'Vuruşlar, düşman ölümleri, ganimet ve boss belirmesi', pt: 'Acertos, mortes de inimigos, saque e aparição do chefe' },
  bgmSectionTitle:   { ru: 'Фоновая музыка', en: 'Background music', uk: 'Фонова музика', es: 'Música de fondo', tr: 'Arka plan müziği', pt: 'Música de fundo' },
  perfModeTitle:     { ru: 'Оптимизация', en: 'Optimization', uk: 'Оптимізація', es: 'Optimización', tr: 'Optimizasyon', pt: 'Otimização' },
  perfModeOnLbl:     { ru: 'Включена', en: 'On', uk: 'Увімкнена', es: 'Activada', tr: 'Açık', pt: 'Ativada' },
  perfModeOffLbl:    { ru: 'Выключена', en: 'Off', uk: 'Вимкнена', es: 'Desactivada', tr: 'Kapalı', pt: 'Desativada' },
  perfModeHint:      { ru: 'На переполненной локации показывает только ближайших игроков и монстров — меньше лагов на слабых устройствах', en: 'On a crowded floor, shows only the nearest players and monsters — fewer lags on weaker devices', uk: 'На переповненій локації показує лише найближчих гравців і монстрів — менше лагів на слабких пристроях', es: 'En una zona con mucha gente, muestra solo a los jugadores y monstruos más cercanos — menos lag en dispositivos débiles', tr: 'Kalabalık bir bölgede sadece en yakın oyuncuları ve canavarları gösterir — zayıf cihazlarda daha az gecikme', pt: 'Em uma área cheia, mostra apenas os jogadores e monstros mais próximos — menos lag em dispositivos fracos' },

  // ── Расположение HUD (Профиль → Звук, openHudEditMode/js/input.js) ──────
  // Свойство экрана, не аккаунта — хранится в localStorage (hudLayout,
  // js/ui.js), как и джойстик/perfMode выше, а не на сервере.
  hudLayoutTitle:    { ru: 'Расположение кнопок', en: 'Button layout', uk: 'Розташування кнопок', es: 'Disposición de botones', tr: 'Düğme yerleşimi', pt: 'Disposição dos botões' },
  hudLayoutOpenBtn:  { ru: 'Настроить расположение', en: 'Customize layout', uk: 'Налаштувати розташування', es: 'Personalizar disposición', tr: 'Yerleşimi özelleştir', pt: 'Personalizar disposição' },
  hudLayoutHint:     { ru: 'Атака, навыки, джойстик, зелье, цель, авто/ручной, питомец, чат, телепорт — любую кнопку можно перетащить туда, где удобнее', en: 'Attack, skills, joystick, potion, target, auto/manual, pet, chat, teleport — drag any button wherever feels better', uk: 'Атака, навички, джойстик, зілля, ціль, авто/ручний, вихованець, чат, телепорт — будь-яку кнопку можна перетягнути туди, де зручніше', es: 'Ataque, habilidades, joystick, poción, objetivo, auto/manual, mascota, chat, teletransporte — arrastra cualquier botón a donde te resulte más cómodo', tr: 'Saldırı, yetenekler, joystick, iksir, hedef, otomatik/manuel, evcil hayvan, sohbet, ışınlanma — herhangi bir düğmeyi istediğin yere sürükleyebilirsin', pt: 'Ataque, habilidades, joystick, poção, alvo, auto/manual, mascote, chat, teletransporte — arraste qualquer botão para onde for mais confortável' },
  hudEditHint:       { ru: 'Перетащите кнопки, куда удобно', en: 'Drag the buttons wherever you like', uk: 'Перетягніть кнопки, куди зручно', es: 'Arrastra los botones a donde quieras', tr: 'Düğmeleri istediğin yere sürükle', pt: 'Arraste os botões para onde quiser' },
  hudEditResetBtn:   { ru: 'Сбросить', en: 'Reset', uk: 'Скинути', es: 'Restablecer', tr: 'Sıfırla', pt: 'Redefinir' },
  hudEditDoneBtn:    { ru: 'Готово', en: 'Done', uk: 'Готово', es: 'Listo', tr: 'Bitti', pt: 'Concluído' },
  hudElAttack:       { ru: 'Атака', en: 'Attack', uk: 'Атака', es: 'Ataque', tr: 'Saldırı', pt: 'Ataque' },
  hudElJoystick:     { ru: 'Джойстик', en: 'Joystick', uk: 'Джойстик', es: 'Joystick', tr: 'Joystick', pt: 'Joystick' },
  hudElPotion:       { ru: 'Зелье', en: 'Potion', uk: 'Зілля', es: 'Poción', tr: 'İksir', pt: 'Poção' },
  hudElTarget:       { ru: 'Цель', en: 'Target', uk: 'Ціль', es: 'Objetivo', tr: 'Hedef', pt: 'Alvo' },
  hudElAuto:         { ru: 'Авто/Ручн', en: 'Auto/Manual', uk: 'Авто/Ручн', es: 'Auto/Manual', tr: 'Oto/Manuel', pt: 'Auto/Manual' },
  hudElPet:          { ru: 'Питомец', en: 'Pet', uk: 'Вихованець', es: 'Mascota', tr: 'Evcil hayvan', pt: 'Mascote' },
  hudElChat:         { ru: 'Чат', en: 'Chat', uk: 'Чат', es: 'Chat', tr: 'Sohbet', pt: 'Chat' },
  hudElSticker:      { ru: 'Стикеры', en: 'Stickers', uk: 'Стікери', es: 'Pegatinas', tr: 'Çıkartmalar', pt: 'Figurinhas' },
  hudElTeleport:     { ru: 'Телепорт', en: 'Teleport', uk: 'Телепорт', es: 'Teletransporte', tr: 'Işınlanma', pt: 'Teletransporte' },

  // ── Events panel (События) ──────────────────────────────────────────────
  eventsBtn:    { ru: 'События', en: 'Events', uk: 'Події', es: 'Eventos', tr: 'Etkinlikler', pt: 'Eventos' },
  eventsHdr:    { ru: 'События', en: 'Events', uk: 'Події', es: 'Eventos', tr: 'Etkinlikler', pt: 'Eventos' },
  worldBossTab: { ru: 'Мировой босс', en: 'World boss', uk: 'Світовий бос', es: 'Jefe mundial', tr: 'Dünya patronu', pt: 'Chefe mundial' },
  // Day names for the "next event" line, indexed by Date#getDay() — Sunday
  // first, matching JS, not the Russian week.
  // ── Events panel: list sections, status pills, labelled headline number
  // and facts grid (_evtPageHTML, js/ui.js) ───────────────────────────────
  evtSecNow: { ru: 'Доступно сейчас', en: 'Available now', uk: 'Доступно зараз', es: 'Disponible ahora', tr: 'Şimdi açık', pt: 'Disponível agora' },
  evtSecSoon: { ru: 'Скоро', en: 'Coming up', uk: 'Незабаром', es: 'Próximamente', tr: 'Yakında', pt: 'Em breve' },
  evtSecOff: { ru: 'Пока недоступно', en: 'Not available yet', uk: 'Поки недоступно', es: 'No disponible aún', tr: 'Henüz kapalı', pt: 'Indisponível por agora' },
  evtPillReg: { ru: 'Идёт запись', en: 'Sign-up open', uk: 'Триває запис', es: 'Inscripción abierta', tr: 'Kayıt açık', pt: 'Inscrições abertas' },
  evtPillLive: { ru: 'Идёт сейчас', en: 'Live now', uk: 'Триває зараз', es: 'En curso', tr: 'Şu an sürüyor', pt: 'Acontecendo agora' },
  evtPillReady: { ru: 'Можно начать', en: 'Ready to start', uk: 'Можна почати', es: 'Listo para empezar', tr: 'Başlamaya hazır', pt: 'Pronto para começar' },
  evtPillInMatch: { ru: 'Вы участвуете', en: 'You’re in', uk: 'Ви берете участь', es: 'Estás participando', tr: 'Katılıyorsun', pt: 'Você está participando' },
  evtPillQueued: { ru: 'Вы записаны', en: 'You’re signed up', uk: 'Ви записані', es: 'Estás inscrito', tr: 'Kayıtlısın', pt: 'Você está inscrito' },
  evtPillInGroup: { ru: 'Вы в группе', en: 'You’re in a group', uk: 'Ви в групі', es: 'Estás en un grupo', tr: 'Gruptasın', pt: 'Você está em um grupo' },
  evtPillInFmt: { ru: 'Через {t}', en: 'In {t}', uk: 'Через {t}', es: 'En {t}', tr: '{t} sonra', pt: 'Em {t}' },
  evtPillLvlFmt: { ru: 'Нужен {n} ур.', en: 'Requires lvl {n}', uk: 'Потрібен {n} рів.', es: 'Requiere nv. {n}', tr: 'Sv. {n} gerekli', pt: 'Requer nv. {n}' },
  evtPillNoAttempts: { ru: 'Попытки кончились', en: 'No attempts left', uk: 'Спроби скінчилися', es: 'Sin intentos', tr: 'Hak kalmadı', pt: 'Sem tentativas' },
  evtPillNoTime: { ru: 'Время на сегодня вышло', en: 'No time left today', uk: 'Час на сьогодні вийшов', es: 'Sin tiempo hoy', tr: 'Bugünlük süre bitti', pt: 'Sem tempo hoje' },
  evtPillBossAlive: { ru: 'Босс на карте!', en: 'Boss is up!', uk: 'Бос на карті!', es: '¡El jefe está activo!', tr: 'Patron sahada!', pt: 'O chefe apareceu!' },
  evtPillSummonFmt: { ru: 'Появится через {t}', en: 'Spawns in {t}', uk: 'Зʼявиться через {t}', es: 'Aparece en {t}', tr: '{t} sonra doğar', pt: 'Surge em {t}' },
  evtStatStartsIn: { ru: 'До начала', en: 'Starts in', uk: 'До початку', es: 'Empieza en', tr: 'Başlamasına', pt: 'Começa em' },
  evtStatRegEnds: { ru: 'Запись закроется через', en: 'Sign-up closes in', uk: 'Запис закриється через', es: 'La inscripción cierra en', tr: 'Kaydın kapanmasına', pt: 'Inscrições fecham em' },
  evtStatQueue: { ru: 'В очереди', en: 'In queue', uk: 'У черзі', es: 'En cola', tr: 'Sırada', pt: 'Na fila' },
  evtStatAttempts: { ru: 'Попыток на сегодня', en: 'Attempts left today', uk: 'Спроб на сьогодні', es: 'Intentos hoy', tr: 'Bugünkü hak', pt: 'Tentativas hoje' },
  evtStatWave: { ru: 'Волна', en: 'Wave', uk: 'Хвиля', es: 'Oleada', tr: 'Dalga', pt: 'Onda' },
  evtStatStage: { ru: 'Этап', en: 'Stage', uk: 'Етап', es: 'Etapa', tr: 'Aşama', pt: 'Etapa' },
  evtStatMinutes: { ru: 'Осталось минут сегодня', en: 'Minutes left today', uk: 'Залишилось хвилин сьогодні', es: 'Minutos restantes hoy', tr: 'Bugün kalan dakika', pt: 'Minutos restantes hoje' },
  evtStatScore: { ru: 'Счёт', en: 'Score', uk: 'Рахунок', es: 'Marcador', tr: 'Skor', pt: 'Placar' },
  evtStatRank: { ru: 'Ваше место', en: 'Your place', uk: 'Ваше місце', es: 'Tu posición', tr: 'Sıran', pt: 'Sua posição' },
  evtStatRound: { ru: 'Раунд', en: 'Round', uk: 'Раунд', es: 'Ronda', tr: 'Tur', pt: 'Rodada' },
  evtStatNextRound: { ru: 'До следующего раунда', en: 'Next round in', uk: 'До наступного раунду', es: 'Siguiente ronda en', tr: 'Sonraki tura', pt: 'Próxima rodada em' },
  evtStatRegistered: { ru: 'Записались', en: 'Signed up', uk: 'Записалися', es: 'Inscritos', tr: 'Kayıtlı', pt: 'Inscritos' },
  evtStatSpawnsIn: { ru: 'Босс появится через', en: 'Boss spawns in', uk: 'Бос зʼявиться через', es: 'El jefe aparece en', tr: 'Patronun doğmasına', pt: 'O chefe surge em' },
  evtStatNow: { ru: 'Сейчас', en: 'Right now', uk: 'Зараз', es: 'Ahora', tr: 'Şu an', pt: 'Agora' },
  evtNoteTomorrow: { ru: 'Новые попытки — завтра', en: 'New attempts tomorrow', uk: 'Нові спроби — завтра', es: 'Nuevos intentos mañana', tr: 'Yeni haklar yarın', pt: 'Novas tentativas amanhã' },
  evtFactLevel: { ru: 'Уровень', en: 'Level', uk: 'Рівень', es: 'Nivel', tr: 'Seviye', pt: 'Nível' },
  evtFactWhen: { ru: 'Когда', en: 'When', uk: 'Коли', es: 'Cuándo', tr: 'Ne zaman', pt: 'Quando' },
  evtFactPlayers: { ru: 'Игроки', en: 'Players', uk: 'Гравці', es: 'Jugadores', tr: 'Oyuncular', pt: 'Jogadores' },
  evtFactAttempts: { ru: 'Попытки', en: 'Attempts', uk: 'Спроби', es: 'Intentos', tr: 'Haklar', pt: 'Tentativas' },
  evtFactOwner: { ru: 'Замок у клана', en: 'Castle held by', uk: 'Замок у клану', es: 'Castillo de', tr: 'Kale sahibi', pt: 'Castelo de' },
  evtFactAccess: { ru: 'Доступ', en: 'Access', uk: 'Доступ', es: 'Acceso', tr: 'Erişim', pt: 'Acesso' },
  evtStatXpPerKill: { ru: 'Опыт за монстра', en: 'XP per monster', uk: 'Досвід за монстра', es: 'EXP por monstruo', tr: 'Canavar başına XP', pt: 'XP por monstro' },
  evtPillInZone: { ru: 'Вы в зоне', en: 'You are in the zone', uk: 'Ви в зоні', es: 'Estás en la zona', tr: 'Bölgedesin', pt: 'Você está na zona' },
  evtPillNeedTicket: { ru: 'Нужен сезонный билет', en: 'Season ticket required', uk: 'Потрібен сезонний квиток', es: 'Requiere pase de temporada', tr: 'Sezon bileti gerekli', pt: 'Requer passe de temporada' },
  locationPartyToast: { ru: '🔒 Вход только группой от {n} человек', en: '🔒 Party of {n}+ only', uk: '🔒 Вхід лише групою від {n} осіб', es: '🔒 Solo en grupo de {n}+', tr: '🔒 Yalnızca {n}+ kişilik grupla', pt: '🔒 Só em grupo de {n}+' },
  farm2sNeedPartyFmt: { ru: 'Нужна группа от {n} человек', en: 'Party of {n}+ required', uk: 'Потрібна група від {n} осіб', es: 'Requiere grupo de {n}+', tr: '{n}+ kişilik grup gerekli', pt: 'Requer grupo de {n}+' },
  farm2sPlayersMinFmt: { ru: 'Группа от {n}', en: 'Party of {n}+', uk: 'Група від {n}', es: 'Grupo de {n}+', tr: '{n}+ kişilik grup', pt: 'Grupo de {n}+' },
  farm2sRule2Party: { ru: 'Вход только группой от {n} человек — каждый заходит сам, кнопкой здесь; кто вышел из группы — возвращается в город', en: 'Party of {n}+ only — each member enters by themselves with the button here; leaving the party sends you to the city', uk: 'Вхід лише групою від {n} осіб — кожен заходить сам, кнопкою тут; хто вийшов із групи — повертається в місто', es: 'Solo en grupo de {n}+: cada uno entra por su cuenta con el botón de aquí; quien sale del grupo vuelve a la ciudad', tr: 'Yalnızca {n}+ kişilik grupla — herkes buradaki düğmeyle kendisi girer; gruptan çıkan şehre döner', pt: 'Só em grupo de {n}+: cada um entra sozinho pelo botão aqui; quem sai do grupo volta à cidade' },
  farm2sRuleStronger: { ru: 'Монстры в {m} раза сильнее, чем в Элитной фарм-зоне', en: 'Monsters are {m}× stronger than in the Elite Farm Zone', uk: 'Монстри в {m} рази сильніші, ніж в Елітній фарм-зоні', es: 'Los monstruos son {m}× más fuertes que en la Zona élite', tr: 'Canavarlar Elit Farm Bölgesi’nden {m} kat güçlü', pt: 'Os monstros são {m}× mais fortes que na Zona elite' },
  farm2sMapHintFmt: { ru: 'Сезонная элитная фарм-зона 2: только группой от {n}, монстры ×{s} к Элитной зоне, {xp} опыта за каждого, шанс всего дропа ×{m}.', en: 'Seasonal Elite Farm Zone 2: party of {n}+ only, monsters ×{s} vs the Elite Zone, {xp} XP each, all drop chances ×{m}.', uk: 'Сезонна елітна фарм-зона 2: лише групою від {n}, монстри ×{s} до Елітної зони, {xp} досвіду за кожного, шанс усього дропу ×{m}.', es: 'Zona élite 2 de temporada: solo en grupo de {n}+, monstruos ×{s} respecto a la Zona élite, {xp} EXP cada uno, todo el botín ×{m}.', tr: 'Sezonluk Elit Farm Bölgesi 2: yalnızca {n}+ kişilik grup, canavarlar Elit Bölge’ye göre ×{s}, her biri {xp} XP, tüm ganimet ×{m}.', pt: 'Zona elite 2 da temporada: só em grupo de {n}+, monstros ×{s} em relação à Zona elite, {xp} XP cada, todo o loot ×{m}.' },
  farm2sTimeUpFmt: { ru: '⏳ Время в сезонной элитной зоне на сегодня закончилось ({n} мин в день)', en: '⏳ Your time in the seasonal elite zone is up for today ({n} min/day)', uk: '⏳ Час у сезонній елітній зоні на сьогодні скінчився ({n} хв на день)', es: '⏳ Se acabó tu tiempo en la zona élite de temporada por hoy ({n} min/día)', tr: '⏳ Sezonluk elit bölgedeki bugünkü süren doldu (günde {n} dk)', pt: '⏳ Seu tempo na zona elite da temporada acabou por hoje ({n} min/dia)' },
  farm2sLimitFmt: { ru: '{n} мин/день', en: '{n} min/day', uk: '{n} хв/день', es: '{n} min/día', tr: 'Günde {n} dk', pt: '{n} min/dia' },
  farm2sRuleLimit: { ru: 'В зоне можно быть {n} минут в день — время кончилось, и выводит в город; новые минуты — со следующего дня', en: 'You can stay in the zone {n} minutes a day — when time runs out you are sent to the city; new minutes from the next day', uk: 'У зоні можна бути {n} хвилин на день — час скінчився, і виводить у місто; нові хвилини — з наступного дня', es: 'Puedes estar en la zona {n} minutos al día; al acabarse vuelves a la ciudad; minutos nuevos al día siguiente', tr: 'Bölgede günde {n} dakika kalabilirsin — süre dolunca şehre dönersin; yeni dakikalar ertesi gün', pt: 'Pode ficar na zona {n} minutos por dia; quando acaba, volta à cidade; minutos novos no dia seguinte' },
  farm2sTab: { ru: 'Сезонная элитная фарм-зона 2', en: 'Seasonal Elite Farm Zone 2', uk: 'Сезонна елітна фарм-зона 2', es: 'Zona de farmeo élite 2 de temporada', tr: 'Sezonluk Elit Farm Bölgesi 2', pt: 'Zona de farm elite 2 da temporada' },
  eventSubFarm2s: { ru: 'С сезонным билетом, группой от 2', en: 'With the season ticket, party of 2+', uk: 'Із сезонним квитком, групою від 2', es: 'Con pase de temporada, grupo de 2+', tr: 'Sezon biletiyle, 2+ kişilik grup', pt: 'Com passe de temporada, grupo de 2+' },
  eventSchedFarm2s: { ru: '60 мин/день', en: '60 min/day', uk: '60 хв/день', es: '60 min/día', tr: 'Günde 60 dk', pt: '60 min/dia' },
  farm2sDropNoteFmt: { ru: 'Шанс всего дропа ×{m}', en: 'All drop chances ×{m}', uk: 'Шанс усього дропу ×{m}', es: 'Probabilidad de todo el botín ×{m}', tr: 'Tüm ganimet şansı ×{m}', pt: 'Chance de todo o loot ×{m}' },
  farm2sEnterBtn: { ru: 'Войти в зону', en: 'Enter the zone', uk: 'Увійти в зону', es: 'Entrar a la zona', tr: 'Bölgeye gir', pt: 'Entrar na zona' },
  farm2sBuyTicketBtn: { ru: 'Купить сезонный билет', en: 'Buy the season ticket', uk: 'Купити сезонний квиток', es: 'Comprar pase de temporada', tr: 'Sezon bileti al', pt: 'Comprar passe de temporada' },
  farm2sPlayersAny: { ru: 'Один или с друзьями', en: 'Solo or with friends', uk: 'Сам або з друзями', es: 'Solo o con amigos', tr: 'Tek başına ya da arkadaşlarla', pt: 'Sozinho ou com amigos' },
  farm2sTicketFact: { ru: 'Сезонный билет', en: 'Season ticket', uk: 'Сезонний квиток', es: 'Pase de temporada', tr: 'Sezon bileti', pt: 'Passe de temporada' },
  farm2sRule1: { ru: 'Вход с {n} уровня — только с сезонным билетом', en: 'Entry from level {n} — season ticket only', uk: 'Вхід з {n} рівня — лише із сезонним квитком', es: 'Entrada desde el nivel {n}, solo con pase de temporada', tr: '{n}. seviyeden giriş — sadece sezon biletiyle', pt: 'Entrada a partir do nível {n}, só com passe de temporada' },
  farm2sRule2: { ru: 'Группа не нужна и лимита времени нет: заходите кнопкой здесь или с телепорта в городе', en: 'No party and no time limit: enter with the button here or from the city teleport', uk: 'Група не потрібна і ліміту часу немає: заходьте кнопкою тут або з телепорту в місті', es: 'Sin grupo ni límite de tiempo: entra con el botón o desde el teletransporte de la ciudad', tr: 'Grup ve süre sınırı yok: buradaki düğmeyle ya da şehir ışınlayıcısından gir', pt: 'Sem grupo e sem limite de tempo: entre pelo botão aqui ou pelo teleporte da cidade' },
  farm2sRule3: { ru: 'Те же монстры 30–40 уровня, что в Элитной фарм-зоне: {xp} опыта за каждого, шанс всего дропа ×{m}', en: 'The same level 30–40 monsters as in the Elite Farm Zone: {xp} XP each, all drop chances ×{m}', uk: 'Ті самі монстри 30–40 рівня, що в Елітній фарм-зоні: {xp} досвіду за кожного, шанс усього дропу ×{m}', es: 'Los mismos monstruos de nivel 30–40 que en la Zona élite: {xp} EXP cada uno, todo el botín ×{m}', tr: 'Elit Farm Bölgesi’ndeki 30–40 seviye canavarlar: her biri {xp} XP, tüm ganimet şansı ×{m}', pt: 'Os mesmos monstros nível 30–40 da Zona elite: {xp} XP cada, todo o loot ×{m}' },
  farm2sDropHdrFmt: { ru: 'Дроп (шансы ×{m})', en: 'Loot (chances ×{m})', uk: 'Дроп (шанси ×{m})', es: 'Botín (probabilidades ×{m})', tr: 'Ganimet (şans ×{m})', pt: 'Loot (chances ×{m})' },
  evtFactLimit: { ru: 'Лимит', en: 'Limit', uk: 'Ліміт', es: 'Límite', tr: 'Sınır', pt: 'Limite' },
  evtFactPerDayFmt: { ru: '{n} в день', en: '{n} per day', uk: '{n} на день', es: '{n} al día', tr: 'Günde {n}', pt: '{n} por dia' },
  evtPlayersSolo: { ru: 'Соло', en: 'Solo', uk: 'Соло', es: 'En solitario', tr: 'Tek kişi', pt: 'Solo' },
  evtPlayersAll: { ru: 'Все желающие', en: 'Everyone', uk: 'Усі охочі', es: 'Todos', tr: 'Herkes', pt: 'Todos' },
  evtPlayersClans: { ru: 'Кланы', en: 'Clans', uk: 'Клани', es: 'Clanes', tr: 'Klanlar', pt: 'Clãs' },
  evtHowHdr: { ru: 'Как это работает', en: 'How it works', uk: 'Як це працює', es: 'Cómo funciona', tr: 'Nasıl işler', pt: 'Como funciona' },
  evtRewardsHdr: { ru: 'Награды', en: 'Rewards', uk: 'Нагороди', es: 'Recompensas', tr: 'Ödüller', pt: 'Recompensas' },
  evtOpenGroupsHdr: { ru: 'Открытые группы', en: 'Open groups', uk: 'Відкриті групи', es: 'Grupos abiertos', tr: 'Açık gruplar', pt: 'Grupos abertos' },
  evtBossHint: { ru: 'Записываться не нужно — босс сам появится на карте в указанное время.', en: 'No sign-up needed — the boss appears on the map at the scheduled time.', uk: 'Записуватися не потрібно — бос сам зʼявиться на карті у зазначений час.', es: 'No hace falta inscribirse: el jefe aparece en el mapa a la hora indicada.', tr: 'Kayıt gerekmez — patron belirtilen saatte haritada belirir.', pt: 'Não precisa se inscrever — o chefe aparece no mapa no horário marcado.' },
  evtGwHint: { ru: 'Записываться не нужно — в 22:00 заходи через портал в зале и сражайся вместе с кланом.', en: 'No sign-up needed — at 22:00 step through the portal in the hall and fight alongside your clan.', uk: 'Записуватися не треба — о 22:00 заходь через портал у залі й бийся разом із кланом.', es: 'No hace falta inscribirse: a las 22:00 entra por el portal del salón y lucha con tu clan.', tr: 'Kayıt gerekmez — 22:00’de salondaki portaldan gir ve klanınla savaş.', pt: 'Não precisa se inscrever — às 22:00 entre pelo portal do salão e lute com seu clã.' },
  // ── Логово боссов (_bossLairModel, js/ui.js) ─────────────────────────────
  lairBoss10: { ru: 'Король крыс', en: 'Rat King', uk: 'Король щурів', es: 'Rey de las ratas', tr: 'Fare Kralı', pt: 'Rei dos Ratos' },
  lairBoss15: { ru: 'Великий слизень', en: 'Great Slime', uk: 'Великий слиз', es: 'Gran limo', tr: 'Büyük Balçık', pt: 'Grande Lodo' },
  lairBoss20: { ru: 'Повелитель бесов', en: 'Imp Overlord', uk: 'Володар бісів', es: 'Señor de los diablillos', tr: 'İblis Efendisi', pt: 'Senhor dos Diabretes' },
  lairBoss25: { ru: 'Чумной вожак', en: 'Plague Leader', uk: 'Чумний ватажок', es: 'Líder de la peste', tr: 'Veba Lideri', pt: 'Líder da Praga' },
  lairBoss30: { ru: 'Вождь ящеров', en: 'Lizard Chieftain', uk: 'Вождь ящерів', es: 'Cacique lagarto', tr: 'Kertenkele Reisi', pt: 'Chefe Lagarto' },
  lairBoss35: { ru: 'Военачальник орков', en: 'Orc Warlord', uk: 'Воєначальник орків', es: 'Caudillo orco', tr: 'Ork Savaş Lordu', pt: 'Senhor da Guerra Orc' },
  lairBoss40: { ru: 'Хищная лоза', en: 'Carnivorous Vine', uk: 'Хижа лоза', es: 'Enredadera carnívora', tr: 'Yırtıcı Sarmaşık', pt: 'Vinha Carnívora' },
  lairBoss45: { ru: 'Граф-вампир', en: 'Vampire Count', uk: 'Граф-вампір', es: 'Conde vampiro', tr: 'Vampir Kont', pt: 'Conde Vampiro' },
  lairBoss50: { ru: 'Всевидящее око', en: 'All-Seeing Eye', uk: 'Всевидюче око', es: 'Ojo que todo lo ve', tr: 'Her Şeyi Gören Göz', pt: 'Olho que Tudo Vê' },
  lairBoss55: { ru: 'Древний страж', en: 'Ancient Warden', uk: 'Прадавній вартовий', es: 'Guardián ancestral', tr: 'Kadim Muhafız', pt: 'Guardião Ancestral' },
  lairBoss60: { ru: 'Костяной лорд', en: 'Bone Lord', uk: 'Кістяний лорд', es: 'Señor de los huesos', tr: 'Kemik Lordu', pt: 'Senhor dos Ossos' },
  lairBoss65: { ru: 'Ледяной лич', en: 'Frost Lich', uk: 'Крижаний ліч', es: 'Liche de hielo', tr: 'Buz Lich', pt: 'Lich de Gelo' },
  lairBoss70: { ru: 'Архилич', en: 'Archlich', uk: 'Архіліч', es: 'Archiliche', tr: 'Baş Lich', pt: 'Arquilich' },
  lairBoss75: { ru: 'Владыка демонов', en: 'Demon Lord', uk: 'Володар демонів', es: 'Señor de los demonios', tr: 'Şeytan Lordu', pt: 'Senhor dos Demônios' },
  bossLairTab: { ru: 'Логово боссов', en: 'Boss Lair', uk: 'Лігво босів', es: 'Guarida de jefes', tr: 'Patron İni', pt: 'Covil dos Chefes' },
  eventSubBossLair: { ru: 'Бой один на один с боссом на выбор', en: 'One-on-one with a boss of your choice', uk: 'Бій сам на сам з босом на вибір', es: 'Duelo contra el jefe que elijas', tr: 'Seçtiğin patronla teke tek', pt: 'Duelo contra o chefe que você escolher' },
  eventSchedBossLair: { ru: 'Всегда · 1 босс в день', en: 'Always · 1 boss a day', uk: 'Завжди · 1 бос на день', es: 'Siempre · 1 jefe al día', tr: 'Her zaman · günde 1 patron', pt: 'Sempre · 1 chefe por dia' },
  bossLairFreezeLbl: { ru: 'Босс появится через', en: 'Boss appears in', uk: 'Бос зʼявиться через', es: 'El jefe aparece en', tr: 'Patron beliriyor', pt: 'O chefe surge em' },
  bossLairBossMsg: { ru: 'Босс {n} уровня появился!', en: 'The level {n} boss is here!', uk: 'Бос {n} рівня зʼявився!', es: '¡Apareció el jefe de nivel {n}!', tr: '{n}. seviye patron geldi!', pt: 'O chefe de nível {n} apareceu!' },
  bossLairDiedMsg: { ru: 'Босс {n} уровня оказался сильнее', en: 'The level {n} boss was too strong', uk: 'Бос {n} рівня виявився сильнішим', es: 'El jefe de nivel {n} fue más fuerte', tr: '{n}. seviye patron daha güçlüydü', pt: 'O chefe de nível {n} foi mais forte' },
  bossLairFightFmt: { ru: 'Бой с боссом {n} ур.', en: 'Fighting the lvl {n} boss', uk: 'Бій з босом {n} рів.', es: 'Contra el jefe nv. {n}', tr: 'Sv. {n} patronla savaş', pt: 'Lutando com o chefe nv. {n}' },
  bossLairPhaseCountdown: { ru: 'Босс вот-вот появится', en: 'The boss is about to appear', uk: 'Бос ось-ось зʼявиться', es: 'El jefe está por aparecer', tr: 'Patron birazdan geliyor', pt: 'O chefe está prestes a surgir' },
  bossLairPhaseFight: { ru: 'Убейте босса, чтобы забрать награду', en: 'Kill the boss to claim the reward', uk: 'Вбийте боса, щоб забрати нагороду', es: 'Mata al jefe para obtener la recompensa', tr: 'Ödül için patronu öldür', pt: 'Derrote o chefe para pegar a recompensa' },
  bossLairNoteTomorrow: { ru: 'Следующий босс — завтра', en: 'Next boss tomorrow', uk: 'Наступний бос — завтра', es: 'Siguiente jefe mañana', tr: 'Sonraki patron yarın', pt: 'Próximo chefe amanhã' },
  bossLairNotePick: { ru: 'Выберите босса ниже', en: 'Pick a boss below', uk: 'Оберіть боса нижче', es: 'Elige un jefe abajo', tr: 'Aşağıdan bir patron seç', pt: 'Escolha um chefe abaixo' },
  bossLairBossesHdr: { ru: 'Боссы', en: 'Bosses', uk: 'Боси', es: 'Jefes', tr: 'Patronlar', pt: 'Chefes' },
  bossLairFightBtn: { ru: 'В бой', en: 'Fight', uk: 'У бій', es: 'Luchar', tr: 'Savaş', pt: 'Lutar' },
  bossLairTomorrow: { ru: 'Завтра', en: 'Tomorrow', uk: 'Завтра', es: 'Mañana', tr: 'Yarın', pt: 'Amanhã' },
  bossLairLockFmt: { ru: 'После босса {n} ур.', en: 'After the lvl {n} boss', uk: 'Після боса {n} рів.', es: 'Tras el jefe nv. {n}', tr: 'Sv. {n} patrondan sonra', pt: 'Após o chefe nv. {n}' },
  bossLairLvlFmt: { ru: '{n} ур.', en: 'lvl {n}', uk: '{n} рів.', es: 'nv. {n}', tr: 'sv. {n}', pt: 'nv. {n}' },
  bossLairSpd: { ru: 'Скорость', en: 'Speed', uk: 'Швидкість', es: 'Velocidad', tr: 'Hız', pt: 'Velocidade' },
  bossLairLimitVal: { ru: '1 босс в день', en: '1 boss a day', uk: '1 бос на день', es: '1 jefe al día', tr: 'Günde 1 patron', pt: '1 chefe por dia' },
  evtStatKills: { ru: 'Убийств на сегодня', en: 'Kills left today', uk: 'Вбивств на сьогодні', es: 'Muertes disponibles hoy', tr: 'Bugünkü öldürme hakkı', pt: 'Abates restantes hoje' },
  evtPillKilledToday: { ru: 'Босс на сегодня убит', en: 'Boss done for today', uk: 'Боса на сьогодні вбито', es: 'Jefe hecho por hoy', tr: 'Bugünlük patron bitti', pt: 'Chefe feito por hoje' },
  bossLairRule1: { ru: 'Выберите босса и сразитесь с ним один на один в закрытом зале', en: 'Pick a boss and fight it one-on-one in a sealed hall', uk: 'Оберіть боса і бʼйтеся з ним сам на сам у закритій залі', es: 'Elige un jefe y enfréntalo a solas en una sala cerrada', tr: 'Bir patron seç ve kapalı salonda teke tek savaş', pt: 'Escolha um chefe e enfrente-o sozinho num salão fechado' },
  bossLairRule2: { ru: 'Боссы с 10 по 75 уровень: у каждого свой облик, и каждый следующий сильнее, быстрее бегает и чаще бьёт', en: 'Bosses from level 10 to 75: each has its own look, and each next one is stronger, runs faster and hits more often', uk: 'Боси з 10 по 75 рівень: у кожного свій вигляд, і кожен наступний сильніший, швидше бігає і частіше бʼє', es: 'Jefes del nivel 10 al 75: cada uno con su aspecto, y cada siguiente es más fuerte, más rápido y golpea más seguido', tr: '10-75. seviye patronlar: her birinin kendi görünümü var, her biri daha güçlü, daha hızlı ve daha sık vurur', pt: 'Chefes do nível 10 ao 75: cada um com sua aparência, e cada próximo é mais forte, mais rápido e bate mais' },
  bossLairRule3: { ru: 'Боссы открываются по очереди: убейте босса, чтобы открыть следующего', en: 'Bosses open in order: kill one to unlock the next', uk: 'Боси відкриваються по черзі: вбийте боса, щоб відкрити наступного', es: 'Los jefes se abren en orden: mata uno para desbloquear el siguiente', tr: 'Patronlar sırayla açılır: sonrakini açmak için birini öldür', pt: 'Os chefes abrem em ordem: derrote um para liberar o próximo' },
  bossLairRule4: { ru: 'В день можно убить одного босса — любого на выбор', en: 'One boss kill a day — any boss you like', uk: 'На день можна вбити одного боса — будь-якого на вибір', es: 'Puedes matar un jefe al día, el que quieras', tr: 'Günde bir patron öldürebilirsin — dilediğini', pt: 'Um chefe por dia — qualquer um que quiser' },
  bossLairRule5: { ru: 'Вход и смерть бесплатны — тратится только убийство', en: 'Entering and dying are free — only a kill counts', uk: 'Вхід і смерть безкоштовні — витрачається лише вбивство', es: 'Entrar y morir es gratis: solo cuenta la muerte del jefe', tr: 'Giriş ve ölüm ücretsiz — sadece öldürme sayılır', pt: 'Entrar e morrer é grátis — só o abate conta' },
  bossLairRule6: { ru: 'Награда: 2 камня заточки (с боссов 10–30 ур. — обычные, с 35 ур. — безопасные) и столько звёздных осколков, какой уровень у босса', en: 'Reward: 2 enchant stones (normal from level 10–30 bosses, safe from level 35) and as many star shards as the boss level', uk: 'Нагорода: 2 камені гартування (з босів 10–30 рів. — звичайні, з 35 рів. — безпечні) і стільки зоряних уламків, який рівень у боса', es: 'Recompensa: 2 piedras de encantamiento (normales de jefes nv. 10–30, seguras desde nv. 35) y tantos fragmentos estelares como el nivel del jefe', tr: 'Ödül: 2 büyü taşı (10–30. sv. patronlardan normal, 35. sv.den itibaren güvenli) ve patronun seviyesi kadar yıldız parçası', pt: 'Recompensa: 2 pedras de encantamento (normais dos chefes nv. 10–30, seguras a partir do nv. 35) e tantos fragmentos estelares quanto o nível do chefe' },
  bossLairResultTitle: { ru: 'Босс повержен!', en: 'Boss defeated!', uk: 'Боса переможено!', es: '¡Jefe derrotado!', tr: 'Patron yenildi!', pt: 'Chefe derrotado!' },
  bossLairResultSubFmt: { ru: 'Босс {n} уровня — ваша награда:', en: 'Level {n} boss — your reward:', uk: 'Бос {n} рівня — ваша нагорода:', es: 'Jefe de nivel {n}: tu recompensa:', tr: '{n}. seviye patron — ödülün:', pt: 'Chefe de nível {n} — sua recompensa:' },
  bossLairResultNone: { ru: 'Босс на сегодня уже был убит — награды нет', en: 'A boss was already killed today — no reward', uk: 'Боса на сьогодні вже вбито — нагороди немає', es: 'Ya mataste un jefe hoy: sin recompensa', tr: 'Bugün zaten bir patron öldürüldü — ödül yok', pt: 'Um chefe já foi derrotado hoje — sem recompensa' },
  bossLairResultError: { ru: 'Не удалось выдать награду — напишите в поддержку', en: 'The reward could not be paid — contact support', uk: 'Не вдалося видати нагороду — напишіть у підтримку', es: 'No se pudo entregar la recompensa: contacta con soporte', tr: 'Ödül verilemedi — destekle iletişime geç', pt: 'Não foi possível entregar a recompensa — fale com o suporte' },
  bossLairResultMissed: { ru: 'Инвентарь полон — часть не поместилась.', en: 'Inventory full — some did not fit.', uk: 'Інвентар повний — частина не вмістилася.', es: 'Inventario lleno: algo no cupo.', tr: 'Envanter dolu — bir kısmı sığmadı.', pt: 'Inventário cheio — parte não coube.' },
  eventWeekdays:{ ru: 'Вс,Пн,Вт,Ср,Чт,Пт,Сб', en: 'Sun,Mon,Tue,Wed,Thu,Fri,Sat', uk: 'Нд,Пн,Вт,Ср,Чт,Пт,Сб', es: 'Dom,Lun,Mar,Mié,Jue,Vie,Sáb', tr: 'Paz,Pzt,Sal,Çar,Per,Cum,Cmt', pt: 'Dom,Seg,Ter,Qua,Qui,Sex,Sáb' },
  // One-line "what it is · when it runs" subtitle for each row in the events
  // list (index.html's #events-tab-list) — the schedule half is static text
  // mirroring the real windows server/index.js runs them on (
  // ARENA3_/RACE10_/GUILD_WAR_*_DAYS_MSK/HOURS_MSK, shared/definitions.js),
  // not a live countdown (that's what the event's own detail page is for).
  eventSubA3:       { ru: 'Командный бой 3 на 3', en: '3v3 team battle', uk: 'Командний бій 3 на 3', es: 'Batalla en equipo 3 contra 3', tr: '3v3 takım savaşı', pt: 'Batalha em equipe 3x3' },
  eventSubRace10:   { ru: 'Найди портал к боссу среди 50 комнат', en: 'Find the boss portal among 50 rooms', uk: 'Знайди портал до боса серед 50 кімнат', es: 'Encuentra el portal al jefe entre 50 salas', tr: '50 oda arasında patron portalını bul', pt: 'Encontre o portal do chefe entre 50 salas' },
  eventSubFear:     { ru: 'Волны монстров на выживание', en: 'Survive endless waves of monsters', uk: 'Хвилі монстрів на виживання', es: 'Oleadas de monstruos, sobrevive', tr: 'Canavar dalgalarına karşı hayatta kal', pt: 'Ondas de monstros, sobreviva' },
  eventSubCoop:     { ru: 'Совместное прохождение вдвоём', en: 'Clear it together with a partner', uk: 'Спільне проходження удвох', es: 'Complétalo junto a otro jugador', tr: 'İki kişiyle birlikte tamamla', pt: 'Complete junto com outro jogador' },
  eventSubBoss:     { ru: 'Общий рейд на мирового босса', en: 'Raid the shared world boss', uk: 'Спільний рейд на світового боса', es: 'Asalto conjunto al jefe mundial', tr: 'Ortak dünya patronuna baskın', pt: 'Ataque conjunto ao chefe mundial' },
  eventSubGuildWar: { ru: 'Кланы бьются за 4 вышки', en: 'Guilds fight for 4 towers', uk: 'Гільдії бʼються за 4 вишки', es: 'Los clanes luchan por 4 torres', tr: 'Klanlar 4 kule için savaşır', pt: 'Clãs lutam por 4 torres' },

  // Schedule line (third row on each event card) — same fixed windows the
  // eventSub* strings above used to carry after their own "·", split into
  // its own row now that the card has room for one. Mirrors the real
  // windows server/index.js runs them on (ARENA3_/RACE10_/
  // GUILD_WAR_*_DAYS_MSK/HOURS_MSK, shared/definitions.js), not a live
  // countdown (that's what the event's own detail page is for).
  eventSchedA3:       { ru: 'Ежедневно 21:00–22:00 МСК', en: 'Daily 21:00–22:00 MSK', uk: 'Щодня 21:00–22:00 МСК', es: 'Todos los días 21:00–22:00 MSK', tr: 'Her gün 21:00–22:00 MSK', pt: 'Todos os dias 21:00–22:00 MSK' },
  eventSchedRace10:   { ru: 'Ежедневно в 20:30 МСК', en: 'Daily at 20:30 MSK', uk: 'Щодня о 20:30 МСК', es: 'Todos los días a las 20:30 MSK', tr: 'Her gün 20:30 MSK', pt: 'Todos os dias às 20:30 MSK' },
  eventSchedFear:     { ru: 'Доступно всегда', en: 'Always available', uk: 'Доступно завжди', es: 'Siempre disponible', tr: 'Her zaman açık', pt: 'Sempre disponível' },
  eventSchedCoop:     { ru: 'Доступно всегда', en: 'Always available', uk: 'Доступно завжди', es: 'Siempre disponible', tr: 'Her zaman açık', pt: 'Sempre disponível' },
  eventSchedBoss:     { ru: 'Пн, Ср, Пт, Вс в 20:00 МСК', en: 'Mon, Wed, Fri, Sun at 20:00 MSK', uk: 'Пн, Ср, Пт, Нд о 20:00 МСК', es: 'Lun, Mié, Vie, Dom a las 20:00 MSK', tr: 'Pzt, Çar, Cum, Paz 20:00 MSK', pt: 'Seg, Qua, Sex, Dom às 20:00 MSK' },
  eventSchedGuildWar: { ru: 'Ср и Сб 22:00–22:15 МСК', en: 'Wed & Sat 22:00–22:15 MSK', uk: 'Ср і Сб 22:00–22:15 МСК', es: 'Mié y Sáb 22:00–22:15 MSK', tr: 'Çar ve Cmt 22:00–22:15 MSK', pt: 'Qua e Sáb 22:00–22:15 MSK' },
  // ── Турнир (32-player double elimination) ────────────────────────────────
  tournamentTab:        { ru: 'Турнир', en: 'Tournament', uk: 'Турнір', es: 'Torneo', tr: 'Turnuva', pt: 'Torneio' },
  eventSubTournament: { ru: "Турнир на 32 участника, двойное выбывание", en: "32-player double-elimination tournament", uk: "Турнір на 32 учасники, подвійне вибування", es: "Torneo de 32 participantes, doble eliminación", tr: "32 kişilik çift eleme turnuvası", pt: "Torneio de 32 participantes, dupla eliminação" },
  eventSchedTournament: { ru: 'Чт и Вс в 12:00 и 23:00 МСК', en: 'Thu & Sun at 12:00 and 23:00 MSK', uk: 'Чт і Нд о 12:00 та 23:00 МСК', es: 'Jue y dom a las 12:00 y 23:00 (hora de Moscú)', tr: 'Per ve Paz 12:00 ve 23:00 Moskova saati', pt: 'Qui e dom às 12:00 e 23:00 (horário de Moscou)' },
  trArenaLbl:           { ru: 'Ринг турнира', en: 'Tournament ring', uk: 'Ринг турніру', es: 'Ring del torneo', tr: 'Turnuva ringi', pt: 'Ringue do torneio' },
  trPhaseIdle:          { ru: 'До регистрации на турнир', en: 'Tournament registration opens in', uk: 'До реєстрації на турнір', es: 'Hasta la inscripción al torneo', tr: 'Turnuva kaydına kalan süre', pt: 'Até a inscrição no torneio' },
  trPhaseQueued:        { ru: 'Вы записаны, ждём остальных', en: "You're signed up, waiting for others", uk: 'Ви записані, чекаємо інших', es: 'Estás inscrito, esperando a los demás', tr: 'Kayıt oldun, diğerleri bekleniyor', pt: 'Você está inscrito, aguardando os outros' },
  trPhaseFighting:      { ru: 'Бой идёт', en: 'Match in progress', uk: 'Бій триває', es: 'Combate en curso', tr: 'Maç sürüyor', pt: 'Partida em andamento' },
  trPhaseWaiting:       { ru: 'Вы прошли дальше — ждите следующий раунд', en: 'You advanced — wait for the next round', uk: 'Ви пройшли далі — чекайте наступний раунд', es: 'Avanzaste — espera la siguiente ronda', tr: 'İlerledin — bir sonraki turu bekle', pt: 'Você avançou — aguarde a próxima rodada' },
  trNeedLevelFmt:       { ru: 'Нужен {n} уровень', en: 'Requires level {n}', uk: 'Потрібен {n} рівень', es: 'Requiere nivel {n}', tr: '{n}. seviye gerekli', pt: 'Requer nível {n}' },
  trCountFmt:           { ru: '{n}/{need}', en: '{n}/{need}', uk: '{n}/{need}', es: '{n}/{need}', tr: '{n}/{need}', pt: '{n}/{need}' },
  trRoundFmt:           { ru: 'Раунд {n} из {total}', en: 'Round {n} of {total}', uk: 'Раунд {n} з {total}', es: 'Ronda {n} de {total}', tr: '{total} turdan {n}.', pt: 'Rodada {n} de {total}' },
  trOpponentFmt:        { ru: 'Соперник: {name}', en: 'Opponent: {name}', uk: 'Суперник: {name}', es: 'Rival: {name}', tr: 'Rakip: {name}', pt: 'Adversário: {name}' },
  trWonRoundMsg:        { ru: '✅ Победа в раунде! Ждите следующий', en: '✅ Round won! Wait for the next one', uk: '✅ Перемога в раунді! Чекайте наступний', es: '✅ ¡Ronda ganada! Espera la siguiente', tr: '✅ Turu kazandın! Bir sonrakini bekle', pt: '✅ Rodada vencida! Aguarde a próxima' },
  trEliminatedMsg:      { ru: '💀 Вы выбыли из турнира', en: '💀 You are out of the tournament', uk: '💀 Ви вибули з турніру', es: '💀 Has quedado eliminado del torneo', tr: '💀 Turnuvadan elendin', pt: '💀 Você foi eliminado do torneio' },
  trChampionMsg:        { ru: '🏆 Вы — ЧЕМПИОН ТУРНИРА!', en: '🏆 You are the TOURNAMENT CHAMPION!', uk: '🏆 Ви — ЧЕМПІОН ТУРНІРУ!', es: '🏆 ¡Eres el CAMPEÓN DEL TORNEO!', tr: '🏆 TURNUVA ŞAMPİYONUSUN!', pt: '🏆 Você é o CAMPEÃO DO TORNEIO!' },
  trRunnerUpMsg:        { ru: 'Финал турнира: вы заняли 2-е место', en: 'Tournament final: you finished 2nd', uk: 'Фінал турніру: ви посіли 2-е місце', es: 'Final del torneo: quedaste en 2.º lugar', tr: 'Turnuva finali: 2. oldun', pt: 'Final do torneio: você ficou em 2º lugar' },
  trRule1: { ru: "Регистрация — по четвергам и воскресеньям в 12:00 и 23:00 по Москве, ровно 32 участника", en: "Registration — Thursdays and Sundays at 12:00 and 23:00 Moscow time, exactly 32 participants", uk: "Реєстрація — щочетверга й щонеділі о 12:00 та 23:00 за Москвою, рівно 32 учасники", es: "Inscripción: jueves y domingos a las 12:00 y 23:00 hora de Moscú, exactamente 32 participantes", tr: "Kayıt — perşembe ve pazar 12:00 ve 23:00 (Moskova saati), tam 32 katılımcı", pt: "Inscrição: quintas e domingos às 12:00 e 23:00 de Moscou, exatamente 32 participantes" },
  trRule2: { ru: "Наберётся 32 человека — сетка стартует сразу, не дожидаясь конца окна", en: "Once 32 people sign up, the bracket starts immediately", uk: "Набереться 32 людини — сітка стартує одразу, не чекаючи кінця вікна", es: "Con 32 inscritos el cuadro empieza de inmediato", tr: "32 kişi olunca tablo hemen başlar", pt: "Com 32 inscritos a chave começa na hora" },
  trRule3:              { ru: 'Проигрыш в первом бою не выбивает — даётся один шанс отыграться в нижней сетке', en: "Losing your first match doesn't eliminate you — you get one chance to fight back in the lower bracket", uk: 'Поразка в першому бою не вибиває — дається один шанс відігратися в нижній сітці', es: 'Perder el primer combate no te elimina — tienes una oportunidad de recuperarte en el cuadro inferior', tr: 'İlk maçı kaybetmek elemez — alt kademede bir şans daha verilir', pt: 'Perder a primeira luta não elimina — você tem uma chance de se recuperar na chave baixa' },
  trRule4:              { ru: 'Проигрыш в нижней сетке — выбывание из турнира', en: 'Losing in the lower bracket eliminates you from the tournament', uk: 'Поразка в нижній сітці — вибування з турніру', es: 'Perder en el cuadro inferior te elimina del torneo', tr: 'Alt kademede kaybetmek turnuvadan eler', pt: 'Perder na chave baixa elimina você do torneio' },
  trRule5:              { ru: 'Бой длится 1 минуту; если оба живы к концу — побеждает тот, кто нанёс больше урона', en: 'A fight lasts 1 minute; if both are still alive at the end, whoever dealt more damage wins', uk: 'Бій триває 1 хвилину; якщо обидва живі наприкінці — перемагає той, хто завдав більше шкоди', es: 'El combate dura 1 minuto; si ambos siguen vivos al final, gana quien haya causado más daño', tr: 'Dövüş 1 dakika sürer; sonunda ikisi de hayattaysa daha çok hasar veren kazanır', pt: 'A luta dura 1 minuto; se ambos ainda estiverem vivos no final, vence quem causou mais dano' },
  trRule6: { ru: "Следующий раунд начинается через 30 секунд после завершения всех боёв текущего", en: "The next round starts 30 seconds after every fight in the current one has finished", uk: "Наступний раунд починається через 30 секунд після завершення всіх боїв поточного", es: "La siguiente ronda empieza 30 segundos después de terminar todos los combates", tr: "Bir sonraki tur, mevcut turdaki tüm dövüşler bittikten 30 saniye sonra başlar", pt: "A próxima rodada começa 30 segundos após o fim de todas as lutas da atual" },
  trRule7:              { ru: 'Финал турнира решает всё сразу, без переигровки', en: 'The tournament final decides everything in one match, no replay', uk: 'Фінал турніру вирішує все одразу, без перегравання', es: 'La final del torneo lo decide todo de una vez, sin repetición', tr: 'Turnuva finali tek maçta biter, tekrar oynanmaz', pt: 'A final do torneio decide tudo de uma vez, sem revanche' },
  trRule8:              { ru: 'Награда: победа в раунде верхней сетки +10 Liberty, нижней — +5. Финал: +100 чемпиону, +50 финалисту', en: 'Reward: an upper-bracket round win is +10 Liberty, a lower-bracket one +5. Final: +100 to the champion, +50 to the runner-up', uk: 'Нагорода: перемога в раунді верхньої сітки +10 Liberty, нижньої — +5. Фінал: +100 чемпіону, +50 фіналісту', es: 'Recompensa: ganar una ronda del cuadro superior da +10 Liberty, del inferior +5. Final: +100 al campeón, +50 al subcampeón', tr: 'Ödül: üst kademe tur kazanımı +10 Liberty, alt kademe +5. Final: şampiyona +100, finaliste +50', pt: 'Recompensa: vencer uma rodada da chave alta dá +10 Liberty, da chave baixa +5. Final: +100 para o campeão, +50 para o vice' },
  trRule9: { ru: 'Рейтинг: в него попадает каждый участник; любая победа в бою — +1 очко, победа в турнире — +5', en: 'Rating: every participant is in it; any match win is +1 point, winning the tournament is +5', uk: 'Рейтинг: до нього потрапляє кожен учасник; будь-яка перемога — +1 очко, перемога в турнірі — +5', es: 'Ranking: entran todos los participantes; cada victoria +1 punto, ganar el torneo +5', tr: 'Sıralama: her katılımcı girer; her galibiyet +1 puan, turnuvayı kazanmak +5', pt: 'Ranking: todos os participantes entram; cada vitória +1 ponto, vencer o torneio +5' },
  updatesTitle:         { ru: 'Обновления', en: 'Updates', uk: 'Оновлення', es: 'Actualizaciones', tr: 'Güncellemeler', pt: 'Atualizações' },
  tournamentHudBtn:     { ru: 'Турнир', en: 'Tournament', uk: 'Турнір', es: 'Torneo', tr: 'Turnuva', pt: 'Torneio' },
  tourTabReg:           { ru: 'Регистрация', en: 'Registration', uk: 'Реєстрація', es: 'Inscripción', tr: 'Kayıt', pt: 'Inscrição' },
  tourTabBracket:       { ru: 'Сетка', en: 'Bracket', uk: 'Сітка', es: 'Cuadro', tr: 'Kura', pt: 'Chave' },
  tourTabRating:        { ru: 'Рейтинг', en: 'Rating', uk: 'Рейтинг', es: 'Clasificación', tr: 'Sıralama', pt: 'Classificação' },
  // ── 3v3 arena ───────────────────────────────────────────────────────────
  a3Tab:        { ru: '3х3', en: '3v3', uk: '3х3', es: '3v3', tr: '3v3', pt: '3v3' },
  a3ArenaLbl:   { ru: 'Арена 3х3', en: '3v3 Arena', uk: 'Арена 3х3', es: 'Arena 3v3', tr: '3v3 Arena', pt: 'Arena 3v3' },
  a3TeamA:      { ru: 'Синие', en: 'Blue', uk: 'Сині', es: 'Azules', tr: 'Mavi', pt: 'Azuis' },
  a3StartedFmt: { ru: '⚔️ Бой! Ваша команда: {team}', en: '⚔️ Fight! Your team: {team}', uk: '⚔️ Бій! Ваша команда: {team}', es: '⚔️ ¡Lucha! Tu equipo: {team}', tr: '⚔️ Savaş! Takımın: {team}', pt: '⚔️ Luta! Seu time: {team}' },
  a3PhaseIdle:  { ru: 'Ждём игроков', en: 'Waiting for players', uk: 'Чекаємо гравців', es: 'Esperando jugadores', tr: 'Oyuncular bekleniyor', pt: 'Aguardando jogadores' },
  a3PhaseClosed:{ ru: 'До открытия арены 3х3', en: '3v3 arena opens in', uk: 'До відкриття арени 3х3', es: 'La arena 3v3 abre en', tr: '3v3 arenası açılışına', pt: 'A arena 3v3 abre em' },
  a3RuleSchedule:{ ru: 'Открыта каждый день с 21:00 до 22:00 по Москве', en: 'Open every day, 21:00–22:00 Moscow time', uk: 'Відкрита щодня з 21:00 до 22:00 за Москвою', es: 'Abierta todos los días de 21:00 a 22:00 (hora de Moscú)', tr: 'Her gün 21:00–22:00 Moskova saatiyle açık', pt: 'Aberta todos os dias das 21h às 22h (horário de Moscou)' },
  a3PhaseQueued:{ ru: 'Вы в очереди', en: "You're in the queue", uk: 'Ви в черзі', es: 'Estás en la cola', tr: 'Sıradasın', pt: 'Você está na fila' },
  a3PhaseFighting:{ ru: 'Бой идёт', en: 'Match in progress', uk: 'Бій триває', es: 'Combate en curso', tr: 'Maç sürüyor', pt: 'Partida em andamento' },
  a3ScoreFmt:   { ru: 'Синие {a} — {b} Красные', en: 'Blue {a} — {b} Red', uk: 'Сині {a} — {b} Червоні', es: 'Azules {a} — {b} Rojos', tr: 'Mavi {a} — {b} Kırmızı', pt: 'Azuis {a} — {b} Vermelhos' },
  a3NeedLevelFmt:{ ru: 'Нужен {n} уровень', en: 'Level {n} required', uk: 'Потрібен {n} рівень', es: 'Se requiere nivel {n}', tr: '{n}. seviye gerekli', pt: 'Nível {n} necessário' },
  a3Eliminated: { ru: 'Вы выбыли — возврат в мир', en: 'You are out — back to the world', uk: 'Ви вибули — повернення у світ', es: 'Estás fuera: de vuelta al mundo', tr: 'Elendin — dünyaya dönüş', pt: 'Você saiu — de volta ao mundo' },
  a3Rule1:      { ru: 'Матч стартует, как только наберётся {n} человек', en: 'The match starts as soon as {n} players are queued', uk: 'Матч стартує, щойно набереться {n} осіб', es: 'La partida empieza cuando haya {n} jugadores', tr: '{n} oyuncu toplanınca maç başlar', pt: 'A partida começa quando houver {n} jogadores' },
  a3Rule2:      { ru: 'Делит на две команды по 3 случайным образом', en: 'Split at random into two teams of three', uk: 'Ділить на дві команди по 3 випадково', es: 'División aleatoria en dos equipos de tres', tr: 'Rastgele üçerli iki takıma bölünür', pt: 'Divisão aleatória em dois times de três' },
  a3Rule3:      { ru: 'Союзники не могут ранить друг друга', en: 'Allies cannot damage each other', uk: 'Союзники не можуть поранити одне одного', es: 'Los aliados no pueden dañarse entre sí', tr: 'Müttefikler birbirine hasar veremez', pt: 'Aliados não podem se ferir' },
  a3Rule4:      { ru: 'Побеждает команда, у которой остался живой', en: 'The team with anyone left standing wins', uk: 'Перемагає команда, у якої лишився живий', es: 'Gana el equipo que aún tenga a alguien en pie', tr: 'Ayakta kalanı olan takım kazanır', pt: 'Vence o time que ainda tiver alguém de pé' },
  a3RuleBoss:   { ru: 'У каждой команды свой страж (30 000 HP): его нельзя атаковать или взять в ассист, но уничтожив вражеского — вы побеждаете мгновенно', en: 'Each team has its own guard (30,000 HP): you can\'t attack or assist-target your own, but destroying the enemy\'s wins instantly', uk: 'У кожної команди свій страж (30 000 HP): його не можна атакувати чи взяти в асист, але знищивши ворожого — ви перемагаєте миттєво', es: 'Cada equipo tiene su propio guardián (30.000 HP): no puedes atacar ni asistir al tuyo, pero destruir el del rival gana al instante', tr: 'Her takımın kendi muhafızı var (30.000 CAN): kendinize saldıramaz veya asist hedefi alamazsınız, ama düşmanınkini yok etmek anında kazandırır', pt: 'Cada time tem seu próprio guardião (30.000 HP): você não pode atacar nem assistir o seu, mas destruir o do inimigo vence na hora' },
  a3RuleDuration: { ru: 'Бой длится 3 минуты — если к этому времени никто не победил, матч завершается без результата', en: 'The match lasts 3 minutes — if nobody has won by then, it ends with no result', uk: 'Бій триває 3 хвилини — якщо на той час ніхто не переміг, матч завершується без результату', es: 'La partida dura 3 minutos; si nadie ha ganado para entonces, termina sin resultado', tr: 'Maç 3 dakika sürer — o zamana kadar kimse kazanmadıysa sonuçsuz biter', pt: 'A partida dura 3 minutos — se ninguém venceu até lá, ela termina sem resultado' },
  a3Rule5:      { ru: 'Только с {n} уровня', en: 'Level {n} and above only', uk: 'Тільки з {n} рівня', es: 'Solo desde el nivel {n}', tr: 'Sadece {n}. seviyeden itibaren', pt: 'Somente a partir do nível {n}' },
  a3Rule6:      { ru: '{n} попытки в день, тратится при старте матча', en: '{n} attempts a day, spent when the match starts', uk: '{n} спроби на день, витрачається на старті матчу', es: '{n} intentos al día, se gasta al empezar la partida', tr: 'Günde {n} hak, maç başlayınca harcanır', pt: '{n} tentativas por dia, gasta ao começar a partida' },
  a3AttemptsFmt:{ ru: 'Попыток сегодня: {n}/{max}', en: 'Attempts today: {n}/{max}', uk: 'Спроб сьогодні: {n}/{max}', es: 'Intentos hoy: {n}/{max}', tr: 'Bugünkü hak: {n}/{max}', pt: 'Tentativas hoje: {n}/{max}' },
  a3NoAttempts: { ru: 'Попытки на сегодня кончились', en: 'No attempts left today', uk: 'Спроби на сьогодні скінчились', es: 'No quedan intentos hoy', tr: 'Bugünlük hak kalmadı', pt: 'Sem tentativas hoje' },
  a3RewardHdr:  { ru: 'Награда каждому победителю:', en: 'Each winner takes:', uk: 'Нагорода кожному переможцю:', es: 'Cada ganador se lleva:', tr: 'Her kazananın ödülü:', pt: 'Cada vencedor leva:' },
  a3Victory:    { ru: 'ПОБЕДА', en: 'VICTORY', uk: 'ПЕРЕМОГА', es: 'VICTORIA', tr: 'ZAFER', pt: 'VITÓRIA' },
  a3VictorySub: { ru: 'Ваша команда выстояла', en: 'Your team held the arena', uk: 'Ваша команда вистояла', es: 'Tu equipo aguantó', tr: 'Takımın dayandı', pt: 'Seu time resistiu' },
  a3Defeat:     { ru: 'ПОРАЖЕНИЕ', en: 'DEFEAT', uk: 'ПОРАЗКА', es: 'DERROTA', tr: 'YENİLGİ', pt: 'DERROTA' },
  a3DefeatSub:  { ru: 'Команда пала', en: 'Your team fell', uk: 'Команда полягла', es: 'Tu equipo cayó', tr: 'Takımın düştü', pt: 'Seu time caiu' },
  a3NoResult:   { ru: 'БЕЗ РЕЗУЛЬТАТА', en: 'NO RESULT', uk: 'БЕЗ РЕЗУЛЬТАТУ', es: 'SIN RESULTADO', tr: 'SONUÇ YOK', pt: 'SEM RESULTADO' },
  a3NoResultSub:{ ru: 'Матч закрыт: никто не добил соперника', en: 'Match closed: nobody finished the other side', uk: 'Матч закрито: ніхто не добив суперника', es: 'Partida cerrada: nadie acabó con el rival', tr: 'Maç kapandı: kimse rakibi bitiremedi', pt: 'Partida encerrada: ninguém finalizou o adversário' },
  a3ResultClose:{ ru: 'В мир', en: 'To the world', uk: 'У світ', es: 'Al mundo', tr: 'Dünyaya', pt: 'Para o mundo' },

  // ── "Кровавая Башня": 50 rooms, find the boss portal (Bloody Tower) ─────────────
  race10Tab:      { ru: 'Кровавая Башня', en: 'Bloody Tower', uk: 'Кривава Вежа', es: 'Torre Sangrienta', tr: 'Kanlı Kule', pt: 'Torre Sangrenta' },
  race10ArenaLbl: { ru: 'Кровавая Башня', en: 'Bloody Tower', uk: 'Кривава Вежа', es: 'Torre Sangrienta', tr: 'Kanlı Kule', pt: 'Torre Sangrenta' },
  race10StartedMsg: { ru: '⚔️ Кровавая Башня открыта! Ищите портал к боссу', en: '⚔️ The Bloody Tower is open! Find the portal to the boss', uk: '⚔️ Криваву Вежу відкрито! Шукайте портал до боса', es: '⚔️ ¡La Torre Sangrienta está abierta! Busca el portal al jefe', tr: '⚔️ Kanlı Kule açıldı! Patron portalını bul', pt: '⚔️ A Torre Sangrenta está aberta! Encontre o portal do chefe' },
  race10PortalFoundMsg: { ru: '🌀 Портал к боссу здесь — шагните в него!', en: '🌀 The boss portal is here — step in!', uk: '🌀 Портал до боса тут — ступіть у нього!', es: '🌀 ¡El portal al jefe está aquí: entra!', tr: '🌀 Patron portalı burada — içine gir!', pt: '🌀 O portal do chefe está aqui — entre!' },
  race10PortalLbl: { ru: 'Портал к боссу', en: 'Boss portal', uk: 'Портал до боса', es: 'Portal al jefe', tr: 'Patron portalı', pt: 'Portal do chefe' },
  // Shown the instant a racer steps into the boss portal and the server
  // carries them into the shared boss room (race10ReachedBoss, js/network.js).
  race10ReachedBossMsg: { ru: '👹 Вы у босса — бейте!', en: '👹 You reached the boss — attack!', uk: '👹 Ви біля боса — бийте!', es: '👹 ¡Llegaste al jefe — ataca!', tr: '👹 Patrona ulaştın — saldır!', pt: '👹 Você chegou ao chefe — ataque!' },
  race10PhaseFighting: { ru: 'Забег идёт', en: 'Race in progress', uk: 'Забіг триває', es: 'Carrera en curso', tr: 'Yarış sürüyor', pt: 'Corrida em andamento' },
  race10PhaseIdle: { ru: 'До открытия Кровавой Башни', en: 'Bloody Tower opens in', uk: 'До відкриття Кривавої Вежі', es: 'La Torre Sangrienta abre en', tr: 'Kanlı Kule açılışına', pt: 'A Torre Sangrenta abre em' },
  race10Rule6:    { ru: 'Открыта каждый день в 20:30 по Москве, всего на 5 минут', en: 'Open every day at 20:30 Moscow time, for 5 minutes only', uk: 'Відкрита щодня о 20:30 за Москвою, лише на 5 хвилин', es: 'Abierta todos los días a las 20:30 (hora de Moscú), solo 5 minutos', tr: 'Her gün 20:30 Moskova saatiyle, sadece 5 dakika açık', pt: 'Aberta todos os dias às 20h30 (horário de Moscou), por apenas 5 minutos' },
  race10Eliminated: { ru: 'Вы выбыли — возврат в мир', en: 'You are out — back to the world', uk: 'Ви вибули — повернення у світ', es: 'Estás fuera: de vuelta al mundo', tr: 'Elendin — dünyaya dönüş', pt: 'Você saiu — de volta ao mundo' },
  race10ScoreFmt: { ru: 'Урон боссу: {dmg} (место {rank}/{total})', en: 'Boss damage: {dmg} (rank {rank}/{total})', uk: 'Шкода босу: {dmg} (місце {rank}/{total})', es: 'Daño al jefe: {dmg} (puesto {rank}/{total})', tr: 'Patron hasarı: {dmg} (sıra {rank}/{total})', pt: 'Dano ao chefe: {dmg} (posição {rank}/{total})' },
  race10Rule1:    { ru: 'Регистрация 5 минут после открытия, затем один общий старт — бегут все, кто записался', en: 'Registration is open for 5 minutes, then everyone who signed up starts together', uk: 'Реєстрація 5 хвилин після відкриття, потім спільний старт — біжать усі, хто записався', es: 'La inscripción dura 5 minutos y luego todos los inscritos salen a la vez', tr: 'Kayıt 5 dakika açık kalır, sonra kaydolan herkes birlikte başlar', pt: 'A inscrição fica aberta 5 minutos e depois todos os inscritos começam juntos' },
  race10Rule8:    { ru: 'Одна попытка в день', en: 'One attempt per day', uk: 'Одна спроба на день', es: 'Un intento por día', tr: 'Günde bir hak', pt: 'Uma tentativa por dia' },
  race10Rule2:    { ru: 'Все появляются в центральном зале. Вокруг — 50 комнат, монстров нет', en: 'Everyone appears in the central hall. Around it are 50 rooms, no monsters', uk: 'Усі з\'являються в центральній залі. Навколо — 50 кімнат, монстрів немає', es: 'Todos aparecen en la sala central. Alrededor hay 50 salas, sin monstruos', tr: 'Herkes merkez salonda başlar. Etrafında 50 oda var, canavar yok', pt: 'Todos aparecem no salão central. Ao redor há 50 salas, sem monstros' },
  race10Rule3:    { ru: 'В одной случайной комнате открывается портал к боссу — мировому боссу, без дропа', en: 'A portal to the boss opens in one random room — the world boss, no loot', uk: 'В одній випадковій кімнаті відкривається портал до боса — світового боса, без дропу', es: 'En una sala al azar se abre un portal al jefe — el jefe mundial, sin botín', tr: 'Rastgele bir odada patrona portal açılır — dünya patronu, ganimetsiz', pt: 'Em uma sala aleatória abre-se um portal para o chefe — o chefe mundial, sem loot' },
  race10Rule4:    { ru: 'Побеждает тот, кто нанёс боссу больше всего урона — не обязательно добивший', en: 'Whoever dealt the boss the most total damage wins — not necessarily the one who finishes it', uk: 'Перемагає той, хто завдав босу найбільше шкоди — не обов\'язково той, хто добив', es: 'Gana quien haya hecho más daño total al jefe, no necesariamente quien lo remate', tr: 'Patrona en çok toplam hasarı veren kazanır — bitiren kişi olması gerekmez', pt: 'Vence quem causou mais dano total ao chefe — não necessariamente quem o derruba' },
  race10Waiting:  { ru: 'Записалось: {n}', en: 'Signed up: {n}', uk: 'Записалося: {n}', es: 'Inscritos: {n}', tr: 'Kaydolan: {n}', pt: 'Inscritos: {n}' },
  race10Rule5:    { ru: 'Смерть — выбывание из забега', en: 'Dying eliminates you from the race', uk: 'Смерть — вибування із забігу', es: 'Morir te elimina de la carrera', tr: 'Ölmek yarıştan eler', pt: 'Morrer elimina você da corrida' },
  raceBarrierLockedMsg: { ru: '🔒 Убейте всех монстров, чтобы пройти', en: '🔒 Kill every monster to pass', uk: '🔒 Вбийте всіх монстрів, щоб пройти', es: '🔒 Mata a todos los monstruos para pasar', tr: '🔒 Geçmek için tüm canavarları öldür', pt: '🔒 Mate todos os monstros para passar' },
  coopBarrierLockedMsg: { ru: '🔒 Дождитесь, пока напарник зачистит этаж', en: '🔒 Wait for your partner to clear the floor', uk: '🔒 Зачекайте, поки напарник зачистить поверх', es: '🔒 Espera a que tu compañero limpie el piso', tr: '🔒 Ortağının katı temizlemesini bekle', pt: '🔒 Espere seu parceiro limpar o andar' },
  race10RewardAll:{ ru: 'Liberty — всем, кто ударил босса', en: 'Liberty — everyone who hit the boss', uk: 'Liberty — усім, хто вдарив боса', es: 'Liberty — a todos los que golpearon al jefe', tr: 'Liberty — patrona vuran herkese', pt: 'Liberty — todos que acertaram o chefe' },
  race10RewardWin:{ ru: 'Liberty — победителю', en: 'Liberty — to the winner', uk: 'Liberty — переможцю', es: 'Liberty — al ganador', tr: 'Liberty — kazanana', pt: 'Liberty — ao vencedor' },
  race10RewardPotions:{ ru: 'Банки бафов, все виды', en: 'Buff potions, every kind', uk: 'Банки бафів, усі види', es: 'Pociones de mejora, de cada tipo', tr: 'Her türden güçlendirme iksiri', pt: 'Poções de bônus, de cada tipo' },
  race10RewardHdr:{ ru: 'Награды:', en: 'Rewards:', uk: 'Нагороди:', es: 'Recompensas:', tr: 'Ödüller:', pt: 'Recompensas:' },
  race10Victory:  { ru: 'ПОБЕДА', en: 'VICTORY', uk: 'ПЕРЕМОГА', es: 'VICTORIA', tr: 'ZAFER', pt: 'VITÓRIA' },
  race10VictorySub:{ ru: 'Вы нанесли боссу больше всего урона', en: 'You dealt the boss the most damage', uk: 'Ви завдали босу найбільше шкоди', es: 'Le hiciste más daño al jefe que nadie', tr: 'Patrona en çok hasarı sen verdin', pt: 'Você causou mais dano ao chefe' },
  race10Defeat:   { ru: 'ЗАБЕГ ЗАВЕРШЁН', en: 'RACE OVER', uk: 'ЗАБІГ ЗАВЕРШЕНО', es: 'CARRERA TERMINADA', tr: 'YARIŞ BİTTİ', pt: 'CORRIDA ENCERRADA' },
  race10DefeatSub:{ ru: 'Победил {name} — ваш урон боссу: {dmg}', en: '{name} won — your damage to the boss: {dmg}', uk: 'Переміг {name} — ваша шкода босу: {dmg}', es: '{name} ganó — tu daño al jefe: {dmg}', tr: '{name} kazandı — patrona verdiğin hasar: {dmg}', pt: '{name} venceu — seu dano ao chefe: {dmg}' },
  race10NoResultSub:{ ru: 'Забег закрыт: никто не одолел босса вовремя', en: 'Race closed: nobody brought the boss down in time', uk: 'Забіг закрито: ніхто не здолав боса вчасно', es: 'Carrera cerrada: nadie derrotó al jefe a tiempo', tr: 'Yarış kapandı: kimse patronu zamanında yenemedi', pt: 'Corrida encerrada: ninguém derrotou o chefe a tempo' },


  // ── Сезон ─────────────────────────────────────────────────────────────────
  seasonBtn:      { ru: 'Сезон', en: 'Season', uk: 'Сезон', es: 'Temporada', tr: 'Sezon', pt: 'Temporada' },
  seasonHdr:      { ru: 'Сезон', en: 'Season', uk: 'Сезон', es: 'Temporada', tr: 'Sezon', pt: 'Temporada' },
  seasonTabSeason:{ ru: 'Сезон', en: 'Season', uk: 'Сезон', es: 'Temporada', tr: 'Sezon', pt: 'Temporada' },
  seasonTabTasks: { ru: 'Задания', en: 'Tasks', uk: 'Завдання', es: 'Tareas', tr: 'Görevler', pt: 'Tarefas' },
  seasonTabRating:{ ru: 'Рейтинг', en: 'Rating', uk: 'Рейтинг', es: 'Clasificación', tr: 'Sıralama', pt: 'Classificação' },
  season2Title: { ru: 'Сезон 6', en: 'Season 6', uk: 'Сезон 6', es: 'Temporada 6', tr: 'Sezon 6', pt: 'Temporada 6' },
  season2Desc: {
    ru: 'Новые облики, PvP-статы в экипировке и улучшение шмота звёздами! Очки обнулены, задания и награды — те же. Удачи в 6 сезоне!',
    en: 'New skins, PvP stats on gear and star upgrades for equipment! Points are reset; tasks and rewards stay the same. Good luck in Season 6!',
    uk: 'Нові образи, PvP-стати в екіпіровці та покращення спорядження зірками! Очки обнулено, завдання й нагороди — ті самі. Удачі в 6 сезоні!',
    es: '¡Nuevos aspectos, estadísticas PvP en el equipo y mejora del equipo con estrellas! Los puntos se reinician; tareas y premios siguen igual. ¡Suerte en la temporada 6!',
    tr: 'Yeni kostümler, ekipmanda PvP statları ve yıldızlarla eşya geliştirme! Puanlar sıfırlandı; görevler ve ödüller aynı. 6. sezonda bol şans!',
    pt: 'Novas skins, atributos PvP no equipamento e melhoria do equipamento com estrelas! Pontos zerados; tarefas e prêmios continuam os mesmos. Boa sorte na temporada 6!',
  },
  advUpgradeBtnFmt: { ru: 'Улучшить · шанс {p}% · у вас {n}', en: 'Upgrade · {p}% chance · you have {n}', uk: 'Покращити · шанс {p}% · у вас {n}', es: 'Mejorar · {p}% de probabilidad · tienes {n}', tr: 'Geliştir · %{p} şans · sende {n}', pt: 'Melhorar · {p}% de chance · você tem {n}' },
  seasonPrizesHdrFmt: { ru: 'Награды {n} сезона', en: 'Season {n} rewards', uk: 'Нагороди {n} сезону', es: 'Premios de la temporada {n}', tr: '{n}. sezon ödülleri', pt: 'Recompensas da temporada {n}' },
  seasonPrizesNote: { ru: 'После окончания сезона награда выплачивается в GRAM по курсу (1 GRAM = {r} USDT)', en: 'After the season ends the reward is paid in GRAM at the rate (1 GRAM = {r} USDT)', uk: 'Після завершення сезону нагорода виплачується в GRAM за курсом (1 GRAM = {r} USDT)', es: 'Al terminar la temporada el premio se paga en GRAM al cambio (1 GRAM = {r} USDT)', tr: 'Sezon bitince ödül kurdan GRAM olarak ödenir (1 GRAM = {r} USDT)', pt: 'Ao fim da temporada o prêmio é pago em GRAM pela cotação (1 GRAM = {r} USDT)' },
  seasonTabShop:      { ru: 'Магазин', en: 'Shop', uk: 'Магазин', es: 'Tienda', tr: 'Mağaza', pt: 'Loja' },
  seasonShopHdr:      { ru: 'Магазин сезона', en: 'Season shop', uk: 'Магазин сезону', es: 'Tienda de temporada', tr: 'Sezon mağazası', pt: 'Loja da temporada' },
  seasonShopHint:     { ru: 'Покупки списывают очки сезона — место в рейтинге опустится. Лимиты обновляются каждый понедельник.', en: 'Purchases spend season points — your rating place will drop. Limits reset every Monday.', uk: 'Покупки списують очки сезону — місце в рейтингу знизиться. Ліміти оновлюються щопонеділка.', es: 'Las compras gastan puntos de temporada: bajarás en la clasificación. Los límites se renuevan cada lunes.', tr: 'Satın alımlar sezon puanı harcar — sıralaman düşer. Limitler her pazartesi yenilenir.', pt: 'As compras gastam pontos da temporada — sua posição no ranking cai. Os limites renovam toda segunda-feira.' },
  seasonShopLeftFmt:  { ru: 'Осталось {n}/{m} на неделе', en: '{n}/{m} left this week', uk: 'Залишилось {n}/{m} на тижні', es: 'Quedan {n}/{m} esta semana', tr: 'Bu hafta {n}/{m} kaldı', pt: 'Restam {n}/{m} nesta semana' },
  seasonShopBuyBtn:   { ru: 'Купить', en: 'Buy', uk: 'Купити', es: 'Comprar', tr: 'Satın al', pt: 'Comprar' },
  seasonShopConfirm:  { ru: 'Купить «{name}» за {n} очков сезона? Очки спишутся из рейтинга.', en: 'Buy "{name}" for {n} season points? The points come off your rating.', uk: 'Купити «{name}» за {n} очок сезону? Очки спишуться з рейтингу.', es: '¿Comprar «{name}» por {n} puntos de temporada? Se restan de tu clasificación.', tr: '"{name}" {n} sezon puanına alınsın mı? Puanlar sıralamandan düşülür.', pt: 'Comprar "{name}" por {n} pontos da temporada? Os pontos saem do seu ranking.' },
  seasonShopBoughtToast: { ru: 'Куплено: {name} · −{n} очков', en: 'Bought: {name} · −{n} points', uk: 'Куплено: {name} · −{n} очок', es: 'Comprado: {name} · −{n} puntos', tr: 'Alındı: {name} · −{n} puan', pt: 'Comprado: {name} · −{n} pontos' },
  seasonShop_bless:   { ru: 'Камень безопасной заточки', en: 'Safe Enchant Stone', uk: 'Камінь безпечного заточування', es: 'Piedra de encantamiento seguro', tr: 'Güvenli Güçlendirme Taşı', pt: 'Pedra de Encantamento Seguro' },
  seasonShop_buffs:   { ru: 'Пак бафов (все 6 зелий)', en: 'Buff pack (all 6 potions)', uk: 'Пак бафів (усі 6 зілль)', es: 'Pack de mejoras (las 6 pociones)', tr: 'Güçlendirme paketi (6 iksirin tümü)', pt: 'Pacote de buffs (as 6 poções)' },
  seasonShop_boxU:    { ru: 'Необычный бокс', en: 'Uncommon Box', uk: 'Незвичайний бокс', es: 'Caja poco común', tr: 'Nadir Olmayan Kutu', pt: 'Caixa Incomum' },
  seasonShop_boxR:    { ru: 'Редкий бокс', en: 'Rare Box', uk: 'Рідкісний бокс', es: 'Caja rara', tr: 'Nadir Kutu', pt: 'Caixa Rara' },
  seasonShop_sp:      { ru: '1 очко навыка', en: '1 skill point', uk: '1 очко навички', es: '1 punto de habilidad', tr: '1 yetenek puanı', pt: '1 ponto de habilidade' },
  seasonTaskDoneLbl:  { ru: 'Выполнено', en: 'Completed', uk: 'Виконано', es: 'Completada', tr: 'Tamamlandı', pt: 'Concluída' },
  seasonRatingHdrFmt: { ru: 'Рейтинг {n} сезона', en: 'Season {n} rating', uk: 'Рейтинг {n} сезону', es: 'Clasificación de la temporada {n}', tr: '{n}. sezon sıralaması', pt: 'Classificação da temporada {n}' },
  seasonTasksPermHdr:   { ru: 'Постоянная награда', en: 'Permanent reward', uk: 'Постійна нагорода', es: 'Recompensa permanente', tr: 'Kalıcı ödül', pt: 'Recompensa permanente' },
  seasonTasksDailyHdr:  { ru: 'Ежедневные задания', en: 'Daily tasks', uk: 'Щоденні завдання', es: 'Tareas diarias', tr: 'Günlük görevler', pt: 'Tarefas diárias' },
  seasonTasksWeeklyHdr: { ru: 'Еженедельные задания', en: 'Weekly tasks', uk: 'Щотижневі завдання', es: 'Tareas semanales', tr: 'Haftalık görevler', pt: 'Tarefas semanais' },
  // Достижения (js/ui.js, _renderAchPanel). achM_<метрика> — подпись цели, {n} — число.
  achBtn: { ru: 'Достижения', en: 'Achievements', uk: 'Досягнення', es: 'Logros', tr: 'Başarımlar', pt: 'Conquistas' },
  achTotalLbl: { ru: 'наград получено', en: 'rewards claimed', uk: 'нагород отримано', es: 'recompensas obtenidas', tr: 'ödül alındı', pt: 'recompensas obtidas' },
  achClaimBtn: { ru: 'Забрать', en: 'Claim', uk: 'Забрати', es: 'Reclamar', tr: 'Al', pt: 'Resgatar' },
  achClaimedLbl: { ru: 'Получено', en: 'Claimed', uk: 'Отримано', es: 'Obtenido', tr: 'Alındı', pt: 'Obtido' },
  achSoon: { ru: 'Достижения появятся после обновления сервера', en: 'Achievements will appear after the server update', uk: 'Досягнення з’являться після оновлення сервера', es: 'Los logros aparecerán tras la actualización del servidor', tr: 'Başarımlar sunucu güncellemesinden sonra gelecek', pt: 'As conquistas aparecerão após a atualização do servidor' },
  achGold: { ru: 'золота', en: 'gold', uk: 'золота', es: 'de oro', tr: 'altın', pt: 'de ouro' },
  achRune: { ru: 'Руна', en: 'Rune', uk: 'Руна', es: 'Runa', tr: 'Rün', pt: 'Runa' },
  achReadyToast: { ru: '🏆 Достижение выполнено: {name}', en: '🏆 Achievement complete: {name}', uk: '🏆 Досягнення виконано: {name}', es: '🏆 Logro completado: {name}', tr: '🏆 Başarım tamamlandı: {name}', pt: '🏆 Conquista concluída: {name}' },
  achWinTitle: { ru: 'Достижение выполнено!', en: 'Achievement unlocked!', uk: 'Досягнення виконано!', es: '¡Logro desbloqueado!', tr: 'Başarım açıldı!', pt: 'Conquista desbloqueada!' },
  achWinBtn: { ru: 'Отлично!', en: 'Great!', uk: 'Чудово!', es: '¡Genial!', tr: 'Harika!', pt: 'Ótimo!' },
  achStageLbl: { ru: 'Ступень', en: 'Stage', uk: 'Щабель', es: 'Nivel', tr: 'Aşama', pt: 'Nível' },
  achReadyLbl: { ru: 'Можно забрать: {n}', en: 'Ready to claim: {n}', uk: 'Можна забрати: {n}', es: 'Listos para reclamar: {n}', tr: 'Alınabilir: {n}', pt: 'Prontas para resgatar: {n}' },
  whatsNewTrTitle: { ru: 'Турнир на 32 и рейтинг', en: '32-player tournament & rating', uk: 'Турнір на 32 і рейтинг', es: 'Torneo de 32 y clasificación', tr: '32 kişilik turnuva ve sıralama', pt: 'Torneio de 32 e ranking' },
  whatsNewTrDesc: { ru: 'Турнир теперь на 32 игрока: 10 раундов, двойное выбывание, по четвергам и воскресеньям в 12:00 и 23:00 МСК. В рейтинг попадает каждый участник: любая победа в бою +1 очко, победа в турнире +5. Каждая победа приносит +30 очков вашему клану, победа в гранд-финале — +300.', en: 'The tournament is now 32 players: 10 rounds, double elimination, Thursdays and Sundays at 12:00 and 23:00 Moscow time. Every participant is in the rating: any match win is +1 point, winning the tournament is +5. Every win also gives your clan +30 XP, a grand final win +300.', uk: 'Турнір тепер на 32 гравці: 10 раундів, подвійне вибування, щочетверга й щонеділі о 12:00 та 23:00 за Москвою. У рейтинг потрапляє кожен учасник: будь-яка перемога в бою +1 очко, перемога в турнірі +5. Кожна перемога дає +30 очок вашому клану, перемога у гранд-фіналі — +300.', es: 'El torneo ahora es de 32 jugadores: 10 rondas, doble eliminación, jueves y domingos a las 12:00 y 23:00 hora de Moscú. Todos los participantes entran en la clasificación: cada victoria en combate +1 punto, ganar el torneo +5. Cada victoria da +30 de experiencia a tu clan, ganar la gran final +300.', tr: 'Turnuva artık 32 kişilik: 8 tur, çift eleme, perşembe ve pazar 12:00 ve 23:00 (Moskova). Her katılımcı sıralamada: her maç galibiyeti +1 puan, turnuvayı kazanmak +5. Her galibiyet klanına +30 deneyim verir, büyük finali kazanmak +300.', pt: 'O torneio agora é de 32 jogadores: 10 rodadas, eliminação dupla, quintas e domingos às 12:00 e 23:00 de Moscou. Todos os participantes entram no ranking: cada vitória em combate +1 ponto, vencer o torneio +5. Cada vitória dá +30 de experiência ao seu clã, vencer a grande final +300.' },
  whatsNewTrOpen: { ru: 'Открыть турнир', en: 'Open tournament', uk: 'Відкрити турнір', es: 'Abrir torneo', tr: 'Turnuvayı aç', pt: 'Abrir torneio' },
  whatsNewTrChipSize: { ru: 'игрока', en: 'players', uk: 'гравці', es: 'jugadores', tr: 'oyuncu', pt: 'jogadores' },
  whatsNewTrChipWin: { ru: 'за победу', en: 'per win', uk: 'за перемогу', es: 'por victoria', tr: 'galibiyet başı', pt: 'por vitória' },
  whatsNewTrChipClan: { ru: 'очков клану', en: 'clan XP', uk: 'досвіду клану', es: 'exp. de clan', tr: 'klan deneyimi', pt: 'exp. do clã' },
  achCat_runes: { ru: 'Руны', en: 'Runes', uk: 'Руни', es: 'Runas', tr: 'Rünler', pt: 'Runas' },
  achCat_enhance: { ru: 'Заточка', en: 'Enchant', uk: 'Гартування', es: 'Encantar', tr: 'Büyü', pt: 'Encantar' },
  achCat_battle: { ru: 'Бой', en: 'Battle', uk: 'Бій', es: 'Combate', tr: 'Savaş', pt: 'Combate' },
  achCat_craft: { ru: 'Ремесло', en: 'Craft', uk: 'Ремесло', es: 'Oficio', tr: 'Zanaat', pt: 'Ofício' },
  achCat_social: { ru: 'Общение', en: 'Social', uk: 'Спілкування', es: 'Social', tr: 'Sosyal', pt: 'Social' },
  achM_runeCommon: { ru: 'Куй обычные (серые) руны {n} раз', en: 'Forge common (grey) runes {n} times', uk: 'Куй звичайні (сірі) руни {n} разів', es: 'Forja runas comunes (grises) {n} veces', tr: '{n} kez sıradan (gri) rün dövmeyi dene', pt: 'Forje runas comuns (cinzas) {n} vezes' },
  achM_runeUncommon: { ru: 'Куй необычные (зелёные) руны {n} раз', en: 'Forge uncommon (green) runes {n} times', uk: 'Куй незвичайні (зелені) руни {n} разів', es: 'Forja runas poco comunes (verdes) {n} veces', tr: '{n} kez nadir olmayan (yeşil) rün dövmeyi dene', pt: 'Forje runas incomuns (verdes) {n} vezes' },
  achM_runeRare: { ru: 'Куй редкие (синие) руны {n} раз', en: 'Forge rare (blue) runes {n} times', uk: 'Куй рідкісні (сині) руни {n} разів', es: 'Forja runas raras (azules) {n} veces', tr: '{n} kez nadir (mavi) rün dövmeyi dene', pt: 'Forje runas raras (azuis) {n} vezes' },
  achM_runeEpic: { ru: 'Куй эпические (фиолетовые) руны {n} раз', en: 'Forge epic (purple) runes {n} times', uk: 'Куй епічні (фіолетові) руни {n} разів', es: 'Forja runas épicas (moradas) {n} veces', tr: '{n} kez destansı (mor) rün dövmeyi dene', pt: 'Forje runas épicas (roxas) {n} vezes' },
  achM_runeLegendary: { ru: 'Куй легендарные (золотые) руны {n} раз', en: 'Forge legendary (gold) runes {n} times', uk: 'Куй легендарні (золоті) руни {n} разів', es: 'Forja runas legendarias (doradas) {n} veces', tr: '{n} kez efsanevi (altın) rün dövmeyi dene', pt: 'Forje runas lendárias (douradas) {n} vezes' },
  achM_runeFail: { ru: 'Невезучий кузнец: {n} неудачных ковок рун', en: 'Unlucky smith: {n} failed rune forges', uk: 'Невдаха-коваль: {n} невдалих кувань рун', es: 'Herrero sin suerte: {n} forjas de runas fallidas', tr: 'Şanssız demirci: {n} başarısız rün dövme', pt: 'Ferreiro azarado: {n} forjas de runas falhas' },
  achM_runeReroll: { ru: 'Переработай руну {n} раз', en: 'Reroll runes {n} times', uk: 'Переброс руни {n} разів', es: 'Rehaz runas {n} veces', tr: 'Rünleri {n} kez yeniden at', pt: 'Refaça runas {n} vezes' },
  achM_runeSocket: { ru: 'Вставь руны в предметы: {n}', en: 'Socket runes: {n}', uk: 'Встав руни в предмети: {n}', es: 'Engasta una runa {n} veces', tr: 'Eşyaya {n} kez rün tak', pt: 'Encaixe uma runa {n} vezes' },
  achM_enhMax: { ru: 'Заточи предмет до +{n}', en: 'Enchant an item to +{n}', uk: 'Загартуй предмет до +{n}', es: 'Encanta un objeto a +{n}', tr: 'Bir eşyayı +{n} seviyesine yükselt', pt: 'Encante um item até +{n}' },
  achM_enhOk: { ru: 'Успешно заточи предметы {n} раз', en: 'Enchant items successfully {n} times', uk: 'Успішно загартуй предмети {n} разів', es: 'Encanta objetos con éxito {n} veces', tr: 'Eşyaları {n} kez başarıyla yükselt', pt: 'Encante itens com sucesso {n} vezes' },
  achM_enhBurn: { ru: 'Сожги предметы на заточке: {n}', en: 'Burn {n} items while enchanting', uk: 'Спали предмети на гартуванні: {n}', es: 'Quema {n} objetos al encantar', tr: 'Yükseltirken {n} eşya yak', pt: 'Queime {n} itens ao encantar' },
  achM_kills: { ru: 'Убей {n} монстров', en: 'Kill {n} monsters', uk: 'Убий {n} монстрів', es: 'Mata {n} monstruos', tr: '{n} canavar öldür', pt: 'Mate {n} monstros' },
  achM_boss: { ru: 'Добей боссов: {n}', en: 'Slay bosses: {n}', uk: 'Добий босів: {n}', es: 'Derrota {n} jefes', tr: '{n} boss öldür', pt: 'Derrote {n} chefes' },
  achM_elite: { ru: 'Убей элитных монстров: {n}', en: 'Kill elite monsters: {n}', uk: 'Убий елітних монстрів: {n}', es: 'Mata {n} monstruos de élite', tr: '{n} elit canavar öldür', pt: 'Mate {n} monstros de elite' },
  achM_lvl: { ru: 'Достигни {n} уровня', en: 'Reach level {n}', uk: 'Досягни {n} рівня', es: 'Alcanza el nivel {n}', tr: '{n}. seviyeye ulaş', pt: 'Alcance o nível {n}' },
  achM_petCraft: { ru: 'Создай питомцев: {n}', en: 'Craft pets: {n}', uk: 'Створи улюбленців: {n}', es: 'Crea {n} mascotas', tr: '{n} evcil hayvan üret', pt: 'Crie {n} mascotes' },
  achM_gearCraft: { ru: 'Скуй снаряжение: {n} шт.', en: 'Craft gear: {n}', uk: 'Скуй спорядження: {n} шт.', es: 'Forja {n} piezas de equipo', tr: '{n} ekipman döv', pt: 'Forje {n} equipamentos' },
  achM_potionCraft: { ru: 'Свари {n} зелий бафа', en: 'Brew {n} buff potions', uk: 'Звари {n} зілля бафу', es: 'Prepara {n} pociones de mejora', tr: '{n} güçlendirme iksiri yap', pt: 'Prepare {n} poções de bônus' },
  achM_boxOpen: { ru: 'Открой {n} боксов', en: 'Open {n} boxes', uk: 'Відкрий {n} боксів', es: 'Abre {n} cajas', tr: '{n} kutu aç', pt: 'Abra {n} caixas' },
  achM_mktSell: { ru: 'Продай лоты на маркете: {n}', en: 'Sell market lots: {n}', uk: 'Продай лоти на маркеті: {n}', es: 'Vende {n} lotes en el mercado', tr: 'Pazarda {n} ilan sat', pt: 'Venda {n} lotes no mercado' },
  achM_mktBuy: { ru: 'Купи лоты на маркете: {n}', en: 'Buy market lots: {n}', uk: 'Купи лоти на маркеті: {n}', es: 'Compra {n} lotes en el mercado', tr: 'Pazardan {n} ilan al', pt: 'Compre {n} lotes no mercado' },
  achM_chat: { ru: 'Напиши {n} сообщений в чат', en: 'Send {n} chat messages', uk: 'Напиши {n} повідомлень у чат', es: 'Envía {n} mensajes al chat', tr: 'Sohbete {n} mesaj yaz', pt: 'Envie {n} mensagens no chat' },
  seasonTaskDoneToast:  { ru: 'Задание выполнено: {name} · +{n} очков', en: 'Task complete: {name} · +{n} points', uk: 'Завдання виконано: {name} · +{n} очок', es: 'Tarea completada: {name} · +{n} puntos', tr: 'Görev tamamlandı: {name} · +{n} puan', pt: 'Tarefa concluída: {name} · +{n} pontos' },
  seasonTask_chat:     { ru: 'Отправить 3 сообщения в игровой чат', en: 'Send 3 messages in the game chat', uk: 'Надіслати 3 повідомлення в ігровий чат', es: 'Envía 3 mensajes en el chat del juego', tr: 'Oyun sohbetine 3 mesaj gönder', pt: 'Envie 3 mensagens no chat do jogo' },
  seasonTask_mbuy:     { ru: 'Купить на маркете на 3 GRAM', en: 'Buy 3 GRAM worth on the market', uk: 'Купити на маркеті на 3 GRAM', es: 'Compra por 3 GRAM en el mercado', tr: 'Pazardan 3 GRAM\'lık al', pt: 'Compre 3 GRAM no mercado' },
  seasonTask_msell:    { ru: 'Продать на маркете на 3 GRAM', en: 'Sell 3 GRAM worth on the market', uk: 'Продати на маркеті на 3 GRAM', es: 'Vende por 3 GRAM en el mercado', tr: 'Pazarda 3 GRAM\'lık sat', pt: 'Venda 3 GRAM no mercado' },
  seasonTask_killFarm2: { ru: 'Убить 10 000 монстров в Элитной фарм-зоне', en: 'Kill 10,000 monsters in the Elite farm zone', uk: 'Вбити 10 000 монстрів в Елітній фарм-зоні', es: 'Mata 10.000 monstruos en la zona de farmeo élite', tr: 'Elit farm bölgesinde 10.000 canavar öldür', pt: 'Mate 10.000 monstros na zona de farm de elite' },
  seasonTask_killDung: { ru: 'Убить 20 000 монстров в Подземелье', en: 'Kill 20,000 monsters in the Dungeon', uk: 'Вбити 20 000 монстрів у Підземеллі', es: 'Mata 20.000 monstruos en la Mazmorra', tr: 'Zindanda 20.000 canavar öldür', pt: 'Mate 20.000 monstros na Masmorra' },
  seasonTask_kill1:    { ru: 'Убить 100 000 монстров на 1 этаже', en: 'Kill 100,000 monsters on floor 1', uk: 'Вбити 100 000 монстрів на 1 поверсі', es: 'Mata 100.000 monstruos en el piso 1', tr: '1. katta 100.000 canavar öldür', pt: 'Mate 100.000 monstros no andar 1' },
  seasonTask_kill2:    { ru: 'Убить 100 000 монстров на 2 этаже', en: 'Kill 100,000 monsters on floor 2', uk: 'Вбити 100 000 монстрів на 2 поверсі', es: 'Mata 100.000 monstruos en el piso 2', tr: '2. katta 100.000 canavar öldür', pt: 'Mate 100.000 monstros no andar 2' },
  seasonTask_killFarm: { ru: 'Убить 100 000 монстров в фарм зоне', en: 'Kill 100,000 monsters in the farm zone', uk: 'Вбити 100 000 монстрів у фарм-зоні', es: 'Mata 100.000 monstruos en la zona de farmeo', tr: 'Farm bölgesinde 100.000 canavar öldür', pt: 'Mate 100.000 monstros na zona de farm' },
  seasonTask_kill3:    { ru: 'Убить 100 000 монстров на 3 этаже', en: 'Kill 100,000 monsters on floor 3', uk: 'Вбити 100 000 монстрів на 3 поверсі', es: 'Mata 100.000 monstruos en el piso 3', tr: '3. katta 100.000 canavar öldür', pt: 'Mate 100.000 monstros no andar 3' },
  seasonTask_killFarmHigh: { ru: 'Убить 100 000 монстров в Фарм зоне 2', en: 'Kill 100,000 monsters in Farm Zone 2', uk: 'Вбити 100 000 монстрів у Фарм-зоні 2', es: 'Mata 100.000 monstruos en la Zona de farmeo 2', tr: 'Farm Bölgesi 2\'de 100.000 canavar öldür', pt: 'Mate 100.000 monstros na Zona de farm 2' },
  seasonTask_potAtk:   { ru: 'Скрафтить зелье атаки 10 раз', en: 'Craft an Attack Potion 10 times', uk: 'Скрафтити зілля атаки 10 разів', es: 'Fabrica 10 veces la poción de ataque', tr: 'Saldırı iksirini 10 kez üret', pt: 'Fabrique a poção de ataque 10 vezes' },
  seasonTask_tower:    { ru: 'Участвовать в Кровавой Башне 3 раза', en: 'Take part in the Bloody Tower 3 times', uk: 'Взяти участь у Кривавій Вежі 3 рази', es: 'Participa 3 veces en la Torre Sangrienta', tr: 'Kanlı Kule\'ye 3 kez katıl', pt: 'Participe da Torre Sangrenta 3 vezes' },
  seasonTask_boss:     { ru: 'Ударить мирового босса 3 раза', en: 'Hit the world boss 3 times', uk: 'Вдарити світового боса 3 рази', es: 'Golpea al jefe mundial 3 veces', tr: 'Dünya patronuna 3 kez vur', pt: 'Acerte o chefe mundial 3 vezes' },
  seasonPastWinnersHdr: { ru: 'Победители {n} сезона', en: 'Season {n} winners', uk: 'Переможці {n} сезону', es: 'Ganadores de la temporada {n}', tr: '{n}. sezon kazananları', pt: 'Vencedores da temporada {n}' },
  seasonTopupBtnFmt: { ru: 'Доплата +{n}', en: 'Top-up +{n}', uk: 'Доплата +{n}', es: 'Suplemento +{n}', tr: 'Ek ödeme +{n}', pt: 'Complemento +{n}' },
  seasonClaimBtn: { ru: 'Забрать', en: 'Claim', uk: 'Забрати', es: 'Reclamar', tr: 'Al', pt: 'Resgatar' },
  seasonPrizeClaimedToast: { ru: 'Награда получена: {n} GRAM', en: 'Reward claimed: {n} GRAM', uk: 'Нагороду отримано: {n} GRAM', es: 'Premio recibido: {n} GRAM', tr: 'Ödül alındı: {n} GRAM', pt: 'Recompensa recebida: {n} GRAM' },
  seasonEnhanceFmt: {
    ru: 'Заточка любой вещи любой заточкой — +{n} очков', en: 'Enhance any item with any stone — +{n} points',
    uk: 'Заточка будь-якої речі будь-якою заточкою — +{n} очок', es: 'Mejorar cualquier objeto con cualquier piedra — +{n} puntos',
    tr: 'Herhangi bir eşyayı herhangi bir taşla geliştir — +{n} puan', pt: 'Aprimorar qualquer item com qualquer pedra — +{n} pontos',
  },
  seasonTournamentWinFmt: {
    ru: 'Турнир — +{n} очков за каждый выигранный бой, +{f} за победу в гранд-финале', en: 'Tournament — +{n} points per fight won, +{f} for winning the grand final',
    uk: 'Турнір — +{n} очок за кожен виграний бій, +{f} за перемогу в гранд-фіналі', es: 'Torneo — +{n} puntos por cada combate ganado, +{f} por ganar la gran final',
    tr: 'Turnuva — kazanılan her dövüş için +{n} puan, büyük finali kazanmak için +{f}', pt: 'Torneio — +{n} pontos por luta vencida, +{f} por vencer a grande final',
  },
  seasonMarketBuyFmt: {
    ru: 'Покупка на рынке — +{n} очков за каждый потраченный GRAM', en: 'Buying on the market — +{n} points per GRAM spent',
    uk: 'Купівля на ринку — +{n} очок за кожен витрачений GRAM', es: 'Comprar en el mercado — +{n} puntos por cada GRAM gastado',
    tr: 'Pazardan alışveriş — harcanan her GRAM için +{n} puan', pt: 'Comprar no mercado — +{n} pontos por GRAM gasto',
  },
  seasonMarketSellFmt: {
    ru: 'Продажа на рынке — +{n} очков за каждый вырученный GRAM', en: 'Selling on the market — +{n} points per GRAM earned',
    uk: 'Продаж на ринку — +{n} очок за кожен вирученний GRAM', es: 'Vender en el mercado — +{n} puntos por cada GRAM obtenido',
    tr: 'Pazarda satış — kazanılan her GRAM için +{n} puan', pt: 'Vender no mercado — +{n} pontos por GRAM ganho',
  },
  seasonFarmQuestsHdr: {
    ru: 'Задания на убийства:', en: 'Kill quests:', uk: 'Завдання на вбивства:',
    es: 'Misiones de caza:', tr: 'Avlanma görevleri:', pt: 'Missões de caça:',
  },
  seasonFarmTaskFmt: {
    ru: '{label}: убей {target} монстров — +{n} очков', en: '{label}: kill {target} monsters — +{n} points',
    uk: '{label}: вбий {target} монстрів — +{n} очок', es: '{label}: mata {target} monstruos — +{n} puntos',
    tr: '{label}: {target} canavar öldür — +{n} puan', pt: '{label}: mate {target} monstros — +{n} pontos',
  },
  seasonFarmProgressFmt: {
    ru: '{cur} / {target}', en: '{cur} / {target}', uk: '{cur} / {target}',
    es: '{cur} / {target}', tr: '{cur} / {target}', pt: '{cur} / {target}',
  },
  seasonFarmClaimBtn: {
    ru: 'Забрать очки', en: 'Claim points', uk: 'Забрати очки',
    es: 'Reclamar puntos', tr: 'Puanları al', pt: 'Resgatar pontos',
  },
  season2AdvBookFmt: {
    ru: 'Скрафтить книгу второй профессии — +{n} очков', en: 'Craft an advanced (2nd profession) skill book — +{n} points',
    uk: 'Скрафтити книгу другої професії — +{n} очок', es: 'Crear un libro de segunda profesión — +{n} puntos',
    tr: 'İkinci meslek kitabı hazırla — +{n} puan', pt: 'Criar um livro de segunda profissão — +{n} pontos',
  },
  season2EmpowerFmt: {
    ru: 'Усиление — +{n} очков', en: 'Empowerment — +{n} points', uk: 'Посилення — +{n} очок',
    es: 'Potenciación — +{n} puntos', tr: 'Güçlendirme — +{n} puan', pt: 'Potencialização — +{n} pontos',
  },
  season2ShopFmt: {
    ru: 'Покупка в магазине GRAM — +{n} очков за каждый потраченный GRAM (от 1 GRAM)',
    en: 'Buying in the GRAM shop — +{n} points per GRAM spent (from 1 GRAM)',
    uk: 'Купівля в магазині GRAM — +{n} очок за кожен витрачений GRAM (від 1 GRAM)',
    es: 'Comprar en la tienda de GRAM — +{n} puntos por cada GRAM gastado (desde 1 GRAM)',
    tr: 'GRAM mağazasından alışveriş — harcanan her GRAM için +{n} puan (1 GRAM\'dan itibaren)',
    pt: 'Comprar na loja de GRAM — +{n} pontos por GRAM gasto (a partir de 1 GRAM)',
  },
  season2BurnBookFmt: {
    ru: 'Книга (любая) — +{n} очков за штуку', en: 'A book (any) — +{n} points each',
    uk: 'Книга (будь-яка) — +{n} очок за штуку', es: 'Un libro (cualquiera) — +{n} puntos cada uno',
    tr: 'Kitap (herhangi biri) — parça başına +{n} puan', pt: 'Um livro (qualquer) — +{n} pontos cada',
  },
  season2BurnBookConfirm: {
    ru: 'Сжечь «{name}» ×{n} и получить {p} очков? Отменить будет нельзя.',
    en: 'Burn "{name}" ×{n} for {p} points? This cannot be undone.',
    uk: 'Спалити «{name}» ×{n} і отримати {p} очок? Скасувати не вийде.',
    es: '¿Quemar «{name}» ×{n} por {p} puntos? No se puede deshacer.',
    tr: '"{name}" ×{n} yakılsın ve {p} puan kazanılsın mı? Geri alınamaz.',
    pt: 'Queimar «{name}» ×{n} por {p} pontos? Não dá para desfazer.',
  },
  seasonPlaceRangeFmt: {
    ru: '{a}–{b} место', en: 'Places {a}-{b}', uk: '{a}–{b} місце',
    es: 'Puestos {a}-{b}', tr: '{a}-{b}. sıra', pt: '{a}º-{b}º lugar',
  },
  season2RatingMinFmt: {
    ru: 'В рейтинге показаны игроки, набравшие от {n} очков',
    en: 'The leaderboard only shows players with {n}+ points',
    uk: 'У рейтингу показані гравці, які набрали від {n} очок',
    es: 'La clasificación solo muestra jugadores con {n}+ puntos',
    tr: 'Sıralamada yalnızca {n}+ puana sahip oyuncular gösterilir',
    pt: 'A classificação só mostra jogadores com {n}+ pontos',
  },
  seasonTicketShopLbl: { ru: 'Билет 6 сезона', en: 'Season 6 ticket', uk: 'Квиток 6 сезону', es: 'Pase de la temporada 6', tr: '6. sezon bileti', pt: 'Passe da temporada 6' },
  seasonTicketRoomsRow: { ru: 'Вход в сезонные комнаты Фарм-зон', en: 'Access to the Farm Zones\' season rooms', uk: 'Вхід до сезонних кімнат Ферм-зон', es: 'Acceso a las salas de temporada de las Zonas de Farmeo', tr: 'Farm Bölgelerinin sezon odalarına giriş', pt: 'Acesso às salas de temporada das Zonas de Farm' },
  seasonTicketWholeSeason: { ru: 'Действует весь {n} сезон', en: 'Valid for all of Season {n}', uk: 'Діє весь {n} сезон', es: 'Válido toda la temporada {n}', tr: '{n}. sezon boyunca geçerli', pt: 'Válido durante toda a temporada {n}' },
  seasonTicketXpRowFmt: {
    ru: 'x{m} к опыту', en: 'x{m} experience', uk: 'x{m} до досвіду',
    es: 'x{m} de experiencia', tr: 'Deneyimde x{m}', pt: 'x{m} de experiência',
  },
  seasonTicketDropRowFmt: {
    ru: '+{n}% к выпадению предметов', en: '+{n}% item drop chance', uk: '+{n}% до випадіння предметів',
    es: '+{n}% de probabilidad de objetos', tr: 'Eşya düşme şansına +%{n}', pt: '+{n}% de chance de itens',
  },
  seasonTicketLibertyRowFmt: {
    ru: 'x{m} к шансу выпадения LIBERTY', en: 'x{m} Liberty drop chance', uk: 'x{m} до шансу випадіння LIBERTY',
    es: 'x{m} de probabilidad de Liberty', tr: 'Liberty düşme şansında x{m}', pt: 'x{m} de chance de Liberty',
  },
  seasonPointsLbl:{ ru: 'Очки сезона', en: 'Season points', uk: 'Очки сезону', es: 'Puntos de temporada', tr: 'Sezon puanı', pt: 'Pontos da temporada' },
  seasonEndsIn:   { ru: 'До конца сезона: {t}', en: 'Season ends in {t}', uk: 'До кінця сезону: {t}', es: 'La temporada acaba en {t}', tr: 'Sezon bitişine {t}', pt: 'A temporada acaba em {t}' },
  seasonEnded:    { ru: 'Сезон завершён', en: 'Season is over', uk: 'Сезон завершено', es: 'La temporada terminó', tr: 'Sezon bitti', pt: 'A temporada acabou' },
  seasonLoading:  { ru: 'Загрузка...', en: 'Loading...', uk: 'Завантаження...', es: 'Cargando...', tr: 'Yükleniyor...', pt: 'Carregando...' },
  seasonEventDoneMsg: { ru: '+{n} очков сезона', en: '+{n} season points', uk: '+{n} очок сезону', es: '+{n} puntos de temporada', tr: '+{n} sezon puanı', pt: '+{n} pontos da temporada' },
  normStoneLbl:    { ru: 'обычных заточек', en: 'normal stones', uk: 'звичайних заточок', es: 'piedras normales', tr: 'normal taş', pt: 'pedras normais' },
  blessStoneLbl:   { ru: 'безопасных заточек', en: 'safe stones', uk: 'безпечних заточок', es: 'piedras seguras', tr: 'güvenli taş', pt: 'pedras seguras' },

  seasonRefTask:     { ru: 'Пригласи друга, который достигнет {lv} уровня — +{n} очков', en: 'Invite a friend who reaches level {lv} — +{n} points', uk: 'Запроси друга, який досягне {lv} рівня — +{n} очок', es: 'Invita a un amigo que llegue al nivel {lv}: +{n} puntos', tr: '{lv}. seviyeye ulaşan bir arkadaş davet et — +{n} puan', pt: 'Convide um amigo que alcance o nível {lv} — +{n} pontos' },
  seasonRefNote:     { ru: 'Начисляется один раз за каждого приглашённого друга. Ссылка — в профиле.', en: 'Paid once per invited friend. The link is in your profile.', uk: 'Нараховується один раз за кожного запрошеного друга. Посилання — у профілі.', es: 'Se paga una vez por cada amigo invitado. El enlace está en tu perfil.', tr: 'Davet edilen her arkadaş için bir kez ödenir. Bağlantı profilinizde.', pt: 'Pago uma vez por amigo convidado. O link está no seu perfil.' },
  seasonRefBonusMsg: { ru: '+{n} очков сезона за друга {name}', en: '+{n} season points for {name}', uk: '+{n} очок сезону за друга {name}', es: '+{n} puntos de temporada por {name}', tr: '{name} için +{n} sezon puanı', pt: '+{n} pontos da temporada por {name}' },
  seasonBurnHdr:  { ru: 'Сжигание книг:', en: 'Burning books:', uk: 'Спалювання книг:', es: 'Quemar libros:', tr: 'Kitap yakma:', pt: 'Queimar livros:' },
  seasonBurnNote: { ru: 'Предмет будет уничтожен', en: 'The item will be destroyed', uk: 'Предмет буде знищено', es: 'El objeto será destruido', tr: 'Eşya yok edilecek', pt: 'O item será destruído' },
  seasonBurnBtn:  { ru: 'Сжечь (+{n})', en: 'Burn (+{n})', uk: 'Спалити (+{n})', es: 'Quemar (+{n})', tr: 'Yak (+{n})', pt: 'Queimar (+{n})' },
  seasonBurnedToast: { ru: 'Сожжено: {n} · +{p} очков', en: 'Burned: {n} · +{p} points', uk: 'Спалено: {n} · +{p} очок', es: 'Quemados: {n} · +{p} puntos', tr: 'Yakıldı: {n} · +{p} puan', pt: 'Queimados: {n} · +{p} pontos' },
  seasonNoPlayers: { ru: 'Пока никто не набрал очков', en: 'Nobody has scored yet', uk: 'Поки ніхто не набрав очок', es: 'Nadie ha puntuado aún', tr: 'Henüz kimse puan almadı', pt: 'Ninguém pontuou ainda' },
  seasonPrizesHdr: { ru: 'Награды сезона:', en: 'Season prizes:', uk: 'Нагороди сезону:', es: 'Premios de temporada:', tr: 'Sezon ödülleri:', pt: 'Prêmios da temporada:' },
  seasonPlaceFmt: { ru: '{n} место', en: 'Place {n}', uk: '{n} місце', es: 'Puesto {n}', tr: '{n}. sıra', pt: '{n}º lugar' },
  seasonPrizeUsdFmt: { ru: '${n}', en: '${n}', uk: '${n}', es: '${n}', tr: '${n}', pt: '${n}' },
  seasonWinnersBtn: { ru: 'Забрать награду', en: 'Claim reward', uk: 'Забрати нагороду', es: 'Reclamar premio', tr: 'Ödülü al', pt: 'Resgatar prêmio' },
  seasonWinnersHdr: { ru: 'Итоги сезона', en: 'Season results', uk: 'Підсумки сезону', es: 'Resultados de la temporada', tr: 'Sezon sonuçları', pt: 'Resultados da temporada' },
  seasonWinnersMyPrize: { ru: 'Ваша награда — ${n}, выплачивается вручную администрацией', en: 'Your reward — ${n}, paid out by hand by the team', uk: 'Ваша нагорода — ${n}, виплачується вручну адміністрацією', es: 'Tu premio — ${n}, pagado a mano por el equipo', tr: 'Ödülün — ${n}, ekip tarafından elden ödenir', pt: 'Sua recompensa — ${n}, paga manualmente pela equipe' },
  seasonNextStart: { ru: 'Дата следующего сезона будет объявлена позже', en: 'The next season\'s date will be announced later', uk: 'Дату наступного сезону буде оголошено пізніше', es: 'La fecha de la próxima temporada se anunciará más adelante', tr: 'Sonraki sezonun tarihi daha sonra duyurulacak', pt: 'A data da próxima temporada será anunciada em breve' },

  // ── Страх (Fear): private wave-survival instance ──────────────────────────
  fearTab:      { ru: 'Страх', en: 'Fear', uk: 'Страх', es: 'Miedo', tr: 'Korku', pt: 'Medo' },
  fearLbl:      { ru: 'Страх', en: 'Fear', uk: 'Страх', es: 'Miedo', tr: 'Korku', pt: 'Medo' },
  fearPhaseIdle:{ ru: 'Войдите, чтобы начать', en: 'Enter to begin', uk: 'Увійдіть, щоб почати', es: 'Entra para empezar', tr: 'Başlamak için gir', pt: 'Entre para começar' },
  fearPhaseFighting: { ru: 'Волна {wave}/{max}', en: 'Wave {wave}/{max}', uk: 'Хвиля {wave}/{max}', es: 'Oleada {wave}/{max}', tr: 'Dalga {wave}/{max}', pt: 'Onda {wave}/{max}' },
  fearPhaseReady: { ru: 'Приготовьтесь...', en: 'Get ready...', uk: 'Приготуйтеся...', es: 'Prepárate...', tr: 'Hazır ol...', pt: 'Prepare-se...' },
  fearFreezeLbl: { ru: 'Монстры появятся через', en: 'Monsters arrive in', uk: 'Монстри з\'являться через', es: 'Los monstruos llegan en', tr: 'Canavarlar geliyor', pt: 'Monstros chegam em' },
  fearInRunBtn: { ru: 'В бою', en: 'Fighting', uk: 'У бою', es: 'En combate', tr: 'Savaşta', pt: 'Em combate' },
  fearEnterBtn: { ru: 'Войти', en: 'Enter', uk: 'Увійти', es: 'Entrar', tr: 'Gir', pt: 'Entrar' },
  fearWaveMsg:  { ru: 'Волна {wave} из {max}', en: 'Wave {wave} of {max}', uk: 'Хвиля {wave} з {max}', es: 'Oleada {wave} de {max}', tr: 'Dalga {wave}/{max}', pt: 'Onda {wave} de {max}' },
  fearClearedMsg: { ru: 'Все волны пройдены!', en: 'All waves cleared!', uk: 'Усі хвилі пройдено!', es: '¡Todas las oleadas superadas!', tr: 'Tüm dalgalar tamamlandı!', pt: 'Todas as ondas superadas!' },
  fearDiedMsg:  { ru: 'Вы погибли на волне {wave} из {max}', en: 'You died on wave {wave} of {max}', uk: 'Ви загинули на хвилі {wave} з {max}', es: 'Moriste en la oleada {wave} de {max}', tr: '{wave}/{max}. dalgada öldün', pt: 'Você morreu na onda {wave} de {max}' },
  fearRule1:    { ru: '{n} попытки в день, тратится при входе', en: '{n} attempts a day, spent on entry', uk: '{n} спроби на день, витрачається при вході', es: '{n} intentos al día, se gasta al entrar', tr: 'Günde {n} hak, girişte harcanır', pt: '{n} tentativas por dia, gasta ao entrar' },
  fearRule2:    { ru: 'Монстры приходят волнами по 20, уровень волны растёт с каждой', en: 'Monsters arrive in waves of 20, the level rising with every wave', uk: 'Монстри приходять хвилями по 20, рівень хвилі зростає з кожною', es: 'Los monstruos llegan en oleadas de 20, subiendo de nivel en cada una', tr: 'Canavarlar her dalgada seviyesi artan 20\'şer kişilik gruplar halinde gelir', pt: 'Monstros chegam em ondas de 20, com o nível subindo a cada onda' },
  fearRule3:    { ru: 'Дойдите до волны {n}, чтобы пройти испытание целиком', en: 'Reach wave {n} to clear the whole gauntlet', uk: 'Дійдіть до хвилі {n}, щоб пройти випробування повністю', es: 'Llega a la oleada {n} para superar todo el desafío', tr: 'Tüm bu zorlu sınavı tamamlamak için {n}. dalgaya ulaş', pt: 'Chegue à onda {n} para vencer o desafio inteiro' },
  fearRule4:    { ru: 'Смерть выбрасывает из подземелья в центральный зал', en: 'Dying kicks you out of the dungeon, back to the central hall', uk: 'Смерть викидає з підземелля до центрального залу', es: 'Morir te expulsa de la mazmorra, de vuelta al salón central', tr: 'Ölmek seni zindandan atıp merkez salona geri gönderir', pt: 'Morrer te expulsa da masmorra, de volta ao salão central' },
  fearRule5:    { ru: 'Опыт с монстров увеличен в 10 раз', en: 'XP from monsters is multiplied by 10', uk: 'Досвід з монстрів збільшено у 10 разів', es: 'La XP de los monstruos se multiplica por 10', tr: 'Canavarlardan gelen tecrübe 10 kat artırıldı', pt: 'XP dos monstros multiplicada por 10' },

  // ── Сотрудничество (Coop): 2-player-only synchronized instance ───────────
  coopTab: { ru: 'Сотрудничество', en: 'Coop', uk: 'Співпраця', es: 'Cooperativo', tr: 'İş birliği', pt: 'Cooperativo' },
  coopLbl: { ru: 'Сотрудничество', en: 'Coop', uk: 'Співпраця', es: 'Cooperativo', tr: 'İş birliği', pt: 'Cooperativo' },
  coopPhaseFighting: { ru: 'Этап {stage}/{max}', en: 'Stage {stage}/{max}', uk: 'Етап {stage}/{max}', es: 'Fase {stage}/{max}', tr: 'Aşama {stage}/{max}', pt: 'Fase {stage}/{max}' },
  coopPhaseReady: { ru: 'Приготовьтесь...', en: 'Get ready...', uk: 'Приготуйтеся...', es: 'Prepárate...', tr: 'Hazır ol...', pt: 'Prepare-se...' },
  coopPhaseLeaderLbl: { ru: 'Ваша группа', en: 'Your group', uk: 'Ваша група', es: 'Tu grupo', tr: 'Grubun', pt: 'Seu grupo' },
  coopPhaseMemberLbl: { ru: 'Вы в группе', en: 'In a group', uk: 'Ви в групі', es: 'En un grupo', tr: 'Bir gruptasın', pt: 'Em um grupo' },
  coopFreezeLbl: { ru: 'Монстры появятся через', en: 'Monsters arrive in', uk: 'Монстри з\'являться через', es: 'Los monstruos llegan en', tr: 'Canavarlar geliyor', pt: 'Monstros chegam em' },
  coopStageMsg: { ru: 'Этап {stage} из {max}', en: 'Stage {stage} of {max}', uk: 'Етап {stage} з {max}', es: 'Fase {stage} de {max}', tr: 'Aşama {stage}/{max}', pt: 'Fase {stage} de {max}' },
  coopWaitingPartnerMsg: { ru: 'Ваш коридор зачищен — ждём напарника', en: 'Your corridor is clear — waiting for your partner', uk: 'Ваш коридор зачищено — чекаємо напарника', es: 'Tu pasillo está despejado — esperando a tu compañero', tr: 'Koridorun temizlendi — ortağın bekleniyor', pt: 'Seu corredor está limpo — esperando seu parceiro' },
  coopBossSpawnedMsg: { ru: 'Оба зачистили! Появился босс', en: 'Both cleared! The boss has appeared', uk: 'Обидва зачистили! З\'явився бос', es: '¡Ambos despejaron! Apareció el jefe', tr: 'İkiniz de temizlediniz! Patron belirdi', pt: 'Ambos limparam! O chefe apareceu' },
  coopResultYoursMsg: { ru: 'Награда по жребию досталась вам', en: 'The reward was drawn for you', uk: 'Нагорода за жеребом дісталася вам', es: 'La recompensa te tocó a ti', tr: 'Ödül kurayla sana çıktı', pt: 'A recompensa foi sorteada para você' },
  coopResultMissedNote: { ru: '— не поместилось', en: '— did not fit', uk: '— не вмістилося', es: '— no cupo', tr: '— sığmadı', pt: '— não coube' },
  coopBossWonMsg: { ru: 'Босс повержен! Вам досталась награда', en: 'Boss defeated! You got the reward', uk: 'Боса переможено! Нагорода дісталася вам', es: '¡Jefe derrotado! La recompensa es tuya', tr: 'Patron yenildi! Ödül senin', pt: 'Chefe derrotado! A recompensa é sua' },
  coopBossLostMsg: { ru: 'Босс повержен! Награда досталась напарнику', en: 'Boss defeated! Your partner got the reward', uk: 'Боса переможено! Нагорода дісталася напарнику', es: '¡Jefe derrotado! La recompensa fue para tu compañero', tr: 'Patron yenildi! Ödül ortağına gitti', pt: 'Chefe derrotado! A recompensa foi para seu parceiro' },
  coopBossWonListMsg: { ru: 'Награда ваша: {list}', en: 'Reward is yours: {list}', uk: 'Нагорода ваша: {list}', es: 'La recompensa es tuya: {list}', tr: 'Ödül senin: {list}', pt: 'A recompensa é sua: {list}' },
  coopBossLostNamedMsg: { ru: 'Награда по жребию досталась напарнику — {name}', en: 'The reward was drawn for your partner — {name}', uk: 'Нагорода за жеребом дісталася напарнику — {name}', es: 'La recompensa fue sorteada para tu compañero — {name}', tr: 'Ödül kurayla ortağına çıktı — {name}', pt: 'A recompensa foi sorteada para seu parceiro — {name}' },
  coopBossBagFullMsg: { ru: 'Сумка полна — не поместилось: {list}', en: 'Bag is full — did not fit: {list}', uk: 'Сумка повна — не вмістилося: {list}', es: 'Bolsa llena — no cupo: {list}', tr: 'Çanta dolu — sığmadı: {list}', pt: 'Bolsa cheia — não coube: {list}' },
  coopBossRewardFailedMsg: { ru: 'Не удалось выдать награду — напишите в поддержку', en: 'Could not grant the reward — please contact support', uk: 'Не вдалося видати нагороду — напишіть у підтримку', es: 'No se pudo entregar la recompensa — contacta con soporte', tr: 'Ödül verilemedi — lütfen destekle iletişime geçin', pt: 'Não foi possível entregar a recompensa — contate o suporte' },
  coopPartnerAwayMsg: { ru: 'Напарник потерял связь — ждём его до {sec} с', en: 'Your partner lost connection — waiting up to {sec}s', uk: 'Напарник втратив зв’язок — чекаємо до {sec} с', es: 'Tu compañero perdió la conexión — esperando hasta {sec} s', tr: 'Partnerin bağlantısı koptu — {sec} sn bekleniyor', pt: 'Seu parceiro perdeu a conexão — aguardando até {sec} s' },
  coopPartnerBackMsg: { ru: 'Напарник вернулся', en: 'Your partner is back', uk: 'Напарник повернувся', es: 'Tu compañero ha vuelto', tr: 'Partnerin geri döndü', pt: 'Seu parceiro voltou' },
  coopPartnerLeftMsg: { ru: 'Забег прерван — напарник вышел или отключился', en: 'Run ended — your partner left or disconnected', uk: 'Проходження перервано — напарник вийшов або відключився', es: 'Carrera terminada — tu compañero salió o se desconectó', tr: 'Koşu bitti — ortağın ayrıldı veya bağlantısı koptu', pt: 'Corrida encerrada — seu parceiro saiu ou desconectou' },
  coopRefundedMsg: { ru: 'Попытка возвращена.', en: 'Attempt refunded.', uk: 'Спробу повернено.', es: 'Intento devuelto.', tr: 'Deneme iade edildi.', pt: 'Tentativa devolvida.' },
  coopClearedMsg: { ru: 'Подземелье пройдено!', en: 'Dungeon cleared!', uk: 'Підземелля пройдено!', es: '¡Mazmorra completada!', tr: 'Zindan tamamlandı!', pt: 'Masmorra concluída!' },
  coopDiedMsg: { ru: 'Забег прерван — кто-то из вас погиб', en: 'Run ended — one of you died', uk: 'Проходження перервано — хтось із вас загинув', es: 'Partida interrumpida — uno de los dos murió', tr: 'Zindan yarıda kaldı — biriniz öldü', pt: 'Partida interrompida — um de vocês morreu' },
  coopRule1: { ru: 'Создайте группу или войдите в чужую — начать забег может только лидер группы', en: 'Create a group or join someone else’s — only the group leader can start the run', uk: 'Створіть групу або приєднайтеся до чужої — розпочати проходження може лише лідер групи', es: 'Crea un grupo o únete al de otro — solo el líder del grupo puede empezar la partida', tr: 'Bir grup kur ya da başkasının grubuna katıl — zindanı yalnızca grup lideri başlatabilir', pt: 'Crie um grupo ou entre no de outro — só o líder do grupo pode começar a partida' },
  coopCreateGroupBtn: { ru: 'Создать группу', en: 'Create group', uk: 'Створити групу', es: 'Crear grupo', tr: 'Grup kur', pt: 'Criar grupo' },
  coopJoinBtn: { ru: 'Войти', en: 'Join', uk: 'Увійти', es: 'Entrar', tr: 'Katıl', pt: 'Entrar' },
  coopStartBtn: { ru: 'Начать', en: 'Start', uk: 'Почати', es: 'Empezar', tr: 'Başlat', pt: 'Começar' },
  coopKickBtn: { ru: 'Изгнать', en: 'Kick', uk: 'Виключити', es: 'Expulsar', tr: 'At', pt: 'Expulsar' },
  coopDisbandBtn: { ru: 'Расформировать группу', en: 'Disband group', uk: 'Розпустити групу', es: 'Disolver grupo', tr: 'Grubu dağıt', pt: 'Dissolver grupo' },
  coopLeaveGroupBtn: { ru: 'Покинуть группу', en: 'Leave group', uk: 'Покинути групу', es: 'Abandonar grupo', tr: 'Gruptan ayrıl', pt: 'Sair do grupo' },
  coopYouTag: { ru: 'вы', en: 'you', uk: 'ви', es: 'tú', tr: 'sen', pt: 'você' },
  coopLeaderTag: { ru: 'лидер', en: 'leader', uk: 'лідер', es: 'líder', tr: 'lider', pt: 'líder' },
  coopSlotOpenLbl: { ru: 'место свободно', en: 'slot open', uk: 'місце вільне', es: 'lugar libre', tr: 'yer boş', pt: 'vaga livre' },
  coopWaitingMemberLbl: { ru: 'Ждём участника...', en: 'Waiting for a member...', uk: 'Чекаємо учасника...', es: 'Esperando a alguien...', tr: 'Üye bekleniyor...', pt: 'Esperando um jogador...' },
  coopWaitingLeaderLbl: { ru: 'Ждём, когда лидер начнёт', en: 'Waiting for the leader to start', uk: 'Чекаємо, коли лідер почне', es: 'Esperando al líder', tr: 'Liderin başlatması bekleniyor', pt: 'Esperando o líder começar' },
  coopNoGroupsLbl: { ru: 'Открытых групп пока нет', en: 'No open groups yet', uk: 'Відкритих груп поки немає', es: 'Aún no hay grupos abiertos', tr: 'Henüz açık grup yok', pt: 'Ainda não há grupos abertos' },
  coopGroupKickedMsg: { ru: 'Лидер исключил вас из группы', en: 'The leader kicked you from the group', uk: 'Лідер виключив вас із групи', es: 'El líder te expulsó del grupo', tr: 'Lider seni gruptan attı', pt: 'O líder te expulsou do grupo' },
  coopGroupDissolvedMsg: { ru: 'Группа распущена', en: 'The group was disbanded', uk: 'Групу розпущено', es: 'El grupo se disolvió', tr: 'Grup dağıtıldı', pt: 'O grupo foi dissolvido' },
  coopRuleOneAttempt: { ru: 'Одна попытка в день, тратится при входе', en: 'One attempt per day, spent on entry', uk: 'Одна спроба на день, витрачається при вході', es: 'Un intento al día, se gasta al entrar', tr: 'Günde 1 hak, girişte harcanır', pt: 'Uma tentativa por dia, gasta ao entrar' },
  coopRule2: { ru: '8 этапов по 40 монстров, уровень растёт: 10, 15, 20, 25, 30, 40, 50, 60', en: '8 stages of 40 monsters, level rising: 10, 15, 20, 25, 30, 40, 50, 60', uk: '8 етапів по 40 монстрів, рівень зростає: 10, 15, 20, 25, 30, 40, 50, 60', es: '8 fases de 40 monstruos, con el nivel subiendo: 10, 15, 20, 25, 30, 40, 50, 60', tr: '40 canavarlık 8 aşama, seviye artarak: 10, 15, 20, 25, 30, 40, 50, 60', pt: '8 fases de 40 monstros, com o nível subindo: 10, 15, 20, 25, 30, 40, 50, 60' },
  coopRule3: { ru: 'Следующий этап открывается, только когда оба игрока зачистят текущий', en: 'The next stage opens only once both players clear the current one', uk: 'Наступний етап відкривається лише тоді, коли обидва гравці зачистять поточний', es: 'La siguiente fase se abre solo cuando ambos jugadores despejan la actual', tr: 'Sonraki aşama, ancak iki oyuncu da mevcut aşamayı temizleyince açılır', pt: 'A próxima fase só abre quando os dois jogadores limparem a atual' },
  coopRule4: { ru: 'В конце — общий босс 40 уровня: каждому из вас 50 Liberty и 1 безопасный камень заточки', en: 'At the end — a shared level-40 boss: 50 Liberty and 1 safe enchant stone for each of you', uk: 'У кінці — спільний бос 40 рівня: кожному з вас 50 Liberty і 1 безпечний камінь гартування', es: 'Al final, un jefe compartido de nivel 40: 50 Liberty y 1 piedra de encantamiento segura para cada uno', tr: 'Sonda ortak bir seviye 40 patron: her birinize 50 Liberty ve 1 güvenli büyü taşı', pt: 'No fim — um chefe compartilhado de nível 40: 50 Liberty e 1 pedra de encantamento segura para cada um' },
  coopRule5: { ru: 'Смерть любого из двоих завершает забег для обоих', en: "Either player's death ends the run for both", uk: 'Смерть будь-кого з двох завершує проходження для обох', es: 'La muerte de cualquiera de los dos termina la partida para ambos', tr: 'İkinizden birinin ölmesi zindanı ikiniz için de bitirir', pt: 'A morte de qualquer um dos dois encerra a partida para ambos' },

  farm2Tab: { ru: 'Элитная фарм-зона', en: 'Elite Farm Zone', uk: 'Елітна фарм-зона', es: 'Zona de farmeo élite', tr: 'Elit farm bölgesi', pt: 'Zona de farm elite' },
  eventSubFarm2: { ru: 'Группа из 3', en: 'Party of 3', uk: 'Група з 3', es: 'Grupo de 3', tr: '3 kişilik grup', pt: 'Grupo de 3' },
  eventSchedFarm2: { ru: '120 мин/день', en: '120 min/day', uk: '120 хв/день', es: '120 min/día', tr: 'Günde 120 dk', pt: '120 min/dia' },
  farm2Lbl: { ru: 'Элитная фарм-зона', en: 'Elite Farm Zone', uk: 'Елітна фарм-зона', es: 'Zona de farmeo élite', tr: 'Elit farm bölgesi', pt: 'Zona de farm elite' },
  farm2NoTimeLbl: { ru: 'Время на сегодня закончилось', en: 'Out of time for today', uk: 'Час на сьогодні вичерпано', es: 'Se acabó el tiempo de hoy', tr: 'Bugünlük süren doldu', pt: 'Acabou o tempo de hoje' },
  farm2MinutesFmt: { ru: '{n}/{max} мин', en: '{n}/{max} min', uk: '{n}/{max} хв', es: '{n}/{max} min', tr: '{n}/{max} dk', pt: '{n}/{max} min' },
  farm2GroupKickedMsg: { ru: 'Лидер исключил вас из группы', en: 'The leader kicked you from the group', uk: 'Лідер виключив вас із групи', es: 'El líder te expulsó del grupo', tr: 'Lider seni gruptan attı', pt: 'O líder te expulsou do grupo' },
  farm2GroupDissolvedMsg: { ru: 'Группа распущена', en: 'The group was disbanded', uk: 'Групу розпущено', es: 'El grupo se disolvió', tr: 'Grup dağıtıldı', pt: 'O grupo foi dissolvido' },
  farm2TimeCapMsg: { ru: 'Дневной лимит времени в зоне исчерпан', en: "You've hit today's time limit in the zone", uk: 'Денний ліміт часу в зоні вичерпано', es: 'Has agotado tu límite diario de tiempo en la zona', tr: 'Bölgedeki günlük süre sınırına ulaştın', pt: 'Você atingiu o limite diário de tempo na zona' },
  farm2PartyBrokenMsg: { ru: 'В зоне осталось меньше 3 человек из группы — все выведены', en: 'Fewer than 3 of the party are still in the zone — everyone was pulled out', uk: 'У зоні лишилося менше 3 учасників групи — усіх виведено', es: 'Quedan menos de 3 del grupo en la zona — se saca a todos', tr: 'Bölgede gruptan 3 kişiden az kaldı — herkes dışarı çıkarıldı', pt: 'Restam menos de 3 do grupo na zona — todos foram retirados' },
  farm2Rule1: { ru: 'Вход с {n} уровня, только полной группой из 3 человек', en: 'Entry from level {n}, only as a full party of 3', uk: 'Вхід з {n} рівня, лише повною групою з 3 осіб', es: 'Entrada desde el nivel {n}, solo con un grupo completo de 3', tr: '{n}. seviyeden itibaren giriş, yalnızca 3 kişilik tam grupla', pt: 'Entrada a partir do nível {n}, só com grupo completo de 3' },
  farm2Rule2: { ru: 'Войти в зону может только лидер группы — он затягивает за собой остальных участников (группа из {n} человек)', en: 'Only the group leader can start the run — everyone else is pulled in with them (a party of {n})', uk: 'Увійти в зону може лише лідер групи — він затягує за собою решту учасників (група з {n} осіб)', es: 'Solo el líder del grupo puede entrar en la zona — arrastra consigo al resto de los miembros (grupo de {n})', tr: 'Bölgeye yalnızca grup lideri girebilir — diğer üyeleri de peşinden çeker ({n} kişilik grup)', pt: 'Só o líder do grupo pode entrar na zona — ele puxa os demais membros junto (grupo de {n})' },
  farm2WhyDisconnect: { ru: 'отключился', en: 'disconnected', uk: 'відключився', es: 'se desconectó', tr: 'bağlantısı koptu', pt: 'desconectou' },
  farm2WhyLeftZone: { ru: 'вышел из зоны', en: 'left the zone', uk: 'вийшов із зони', es: 'salió de la zona', tr: 'bölgeden çıktı', pt: 'saiu da zona' },
  farm2WhyLeftParty: { ru: 'вышел из группы', en: 'left the party', uk: 'вийшов із групи', es: 'dejó el grupo', tr: 'gruptan ayrıldı', pt: 'saiu do grupo' },
  farm2WhyTimeCap: { ru: 'закончилось время на сегодня', en: 'out of time for today', uk: 'скінчився час на сьогодні', es: 'sin tiempo por hoy', tr: 'bugünlük süresi bitti', pt: 'sem tempo hoje' },
  farm2Rule3: { ru: 'Если в зоне останется меньше 3 человек группы, всех выводит из зоны', en: 'If fewer than 3 of the party are still in the zone, everyone is pulled out', uk: 'Якщо в зоні лишиться менше 3 учасників групи, усіх виводить із зони', es: 'Si quedan menos de 3 del grupo en la zona, se saca a todos', tr: 'Bölgede gruptan 3 kişiden azı kalırsa herkes dışarı çıkarılır', pt: 'Se restarem menos de 3 do grupo na zona, todos são retirados' },
  farm2Rule4: { ru: '2 комнаты по 50 монстров, сильнее обычных и вдвое быстрее — стоят пачками по 4, сами не нападают, но удар по одному будит всю пачку', en: '2 rooms of 50 monsters each, stronger than ordinary ones and twice as fast — standing in packs of 4, they never attack first, but hitting one wakes the whole pack', uk: '2 кімнати по 50 монстрів, сильніші за звичайних і вдвічі швидші — стоять зграями по 4, самі не нападають, але удар по одному будить усю зграю', es: '2 salas de 50 monstruos, más fuertes de lo normal y el doble de rápidos — están en manadas de 4, nunca atacan primero, pero golpear a uno despierta a toda la manada', tr: 'Her biri 50 canavarlık 2 oda; normalden güçlü ve iki kat hızlılar — 4\'erli sürüler halinde dururlar, kendileri saldırmaz ama birine vurmak tüm sürüyü uyandırır', pt: '2 salas de 50 monstros, mais fortes que os comuns e duas vezes mais rápidos — ficam em bandos de 4, nunca atacam primeiro, mas bater em um acorda o bando inteiro' },
  farm2Rule5: { ru: 'Не более {n} минут в зоне на игрока в день', en: 'Up to {n} minutes in the zone per player per day', uk: 'Не більше {n} хвилин у зоні на гравця за день', es: 'Máximo {n} minutos en la zona por jugador al día', tr: 'Oyuncu başına günde en fazla {n} dakika bölgede', pt: 'No máximo {n} minutos na zona por jogador por dia' },
  farm2DropHdr: { ru: 'Дроп с монстров', en: 'Monster drops', uk: 'Дроп з монстрів', es: 'Botín de los monstruos', tr: 'Canavarlardan düşenler', pt: 'Itens dos monstros' },
  libertyLbl: { ru: 'Liberty', en: 'Liberty', uk: 'Liberty', es: 'Liberty', tr: 'Liberty', pt: 'Liberty' },

  wbPhaseAlive: { ru: 'Босс на карте', en: 'Boss is on the map', uk: 'Бос на карті', es: 'El jefe está en el mapa', tr: 'Patron haritada', pt: 'O chefe está no mapa' },
  wbPhaseSummon:{ ru: 'До появления босса', en: 'Boss appears in', uk: 'До появи боса', es: 'El jefe aparece en', tr: 'Patron geliyor', pt: 'O chefe aparece em' },
  wbPhaseIdle:  { ru: 'До следующего босса', en: 'Next boss in', uk: 'До наступного боса', es: 'Próximo jefe en', tr: 'Sonraki patrona', pt: 'Próximo chefe em' },
  wbNoteAlive:  { ru: 'Он в безопасной зоне — добычу заберут без тебя', en: 'He is in the safe zone — the loot will go without you', uk: 'Він у безпечній зоні — здобич заберуть без тебе', es: 'Está en la zona segura: el botín se irá sin ti', tr: 'Güvenli bölgede — ganimeti sensiz alırlar', pt: 'Ele está na zona segura — o loot vai sem você' },
  wbNoteSummon: { ru: 'Босс уже вызван — идёт отсчёт', en: 'Already summoned — counting down', uk: 'Боса вже викликано — триває відлік', es: 'Ya invocado: cuenta atrás', tr: 'Çağrıldı — geri sayım sürüyor', pt: 'Já invocado — contagem regressiva' },
  wbScheduleHdr:{ ru: 'Расписание:', en: 'Schedule:', uk: 'Розклад:', es: 'Horario:', tr: 'Program:', pt: 'Programação:' },
  wbRule1:      { ru: 'Понедельник, среда, пятница, воскресенье — в 20:00 по Москве', en: 'Monday, Wednesday, Friday, Sunday at 20:00 Moscow time', uk: 'Понеділок, середа, п’ятниця, неділя — о 20:00 за Москвою', es: 'Lunes, miércoles, viernes y domingo a las 20:00 hora de Moscú', tr: 'Pazartesi, çarşamba, cuma, pazar 20:00 Moskova saati', pt: 'Segunda, quarta, sexta e domingo às 20:00 horário de Moscou' },
  wbRule2:      { ru: 'Появляется в безопасной зоне — драться может каждый', en: 'Spawns in the safe zone — anyone can fight him', uk: 'З’являється в безпечній зоні — битися може кожен', es: 'Aparece en la zona segura: cualquiera puede luchar', tr: 'Güvenli bölgede doğar — herkes dövüşebilir', pt: 'Aparece na zona segura — qualquer um pode lutar' },
  wbRule3:      { ru: 'Добыча падает на пол для всех: кто успел, тот забрал', en: 'Loot drops on the floor for everyone — first come, first served', uk: 'Здобич падає на підлогу для всіх: хто встиг, той забрав', es: 'El botín cae al suelo para todos: quien llega primero se lo lleva', tr: 'Ganimet herkes için yere düşer: kapan alır', pt: 'O loot cai no chão para todos: quem chegar primeiro leva' },
  wbRewardsHdr: { ru: 'Полный дроп с одного убийства:', en: 'Full drop from one kill:', uk: 'Повний дроп з одного вбивства:', es: 'Botín completo de una muerte:', tr: 'Tek öldürmeden tam ganimet:', pt: 'Loot completo de uma morte:' },
  wbDropUncommonArmor: { ru: 'Случайная uncommon броня', en: 'Random uncommon armor piece', uk: 'Випадкова uncommon броня', es: 'Pieza de armadura uncommon aleatoria', tr: 'Rastgele uncommon zırh parçası', pt: 'Peça de armadura uncommon aleatória' },
  wbDropUncommonWeapon: { ru: 'Случайное uncommon оружие', en: 'Random uncommon weapon', uk: 'Випадкова uncommon зброя', es: 'Arma uncommon aleatoria', tr: 'Rastgele uncommon silah', pt: 'Arma uncommon aleatória' },
  wbDropCommonItems: { ru: 'Случайные common предметы', en: 'Random common items', uk: 'Випадкові common предмети', es: 'Objetos common aleatorios', tr: 'Rastgele common eşyalar', pt: 'Itens common aleatórios' },

  // Общие подписи событий — префикс db остался от удалённой «Битвы на смерть».
  dbBtnOpen:    { ru: 'События · набор!', en: 'Events · open!', uk: 'Події · набір!', es: '¡Eventos · abiertos!', tr: 'Etkinlik · kayıt!', pt: 'Eventos · abertos!' },
  dbJoinBtn:    { ru: 'Записаться', en: 'Sign up', uk: 'Записатися', es: 'Inscribirse', tr: 'Kaydol', pt: 'Inscrever-se' },
  dbLeaveBtn:   { ru: 'Отменить запись', en: 'Cancel sign-up', uk: 'Скасувати запис', es: 'Cancelar inscripción', tr: 'Kaydı iptal et', pt: 'Cancelar inscrição' },
  dbClosedBtn:  { ru: 'Регистрация закрыта', en: 'Registration closed', uk: 'Реєстрацію закрито', es: 'Inscripción cerrada', tr: 'Kayıt kapalı', pt: 'Inscrição encerrada' },
  dbRulesHdr:   { ru: 'Правила:', en: 'Rules:', uk: 'Правила:', es: 'Reglas:', tr: 'Kurallar:', pt: 'Regras:' },
  dbFreezeLbl:  { ru: 'Приготовьтесь', en: 'Get ready', uk: 'Приготуйтеся', es: 'Prepárate', tr: 'Hazır ol', pt: 'Prepare-se' },
  dbFightMsg:   { ru: '⚔️ БОЙ!', en: '⚔️ FIGHT!', uk: '⚔️ БІЙ!', es: '⚔️ ¡LUCHA!', tr: '⚔️ SAVAŞ!', pt: '⚔️ LUTEM!' },
  langPickerHint:    { ru: 'Изменения применяются сразу', en: 'Changes apply immediately', uk: 'Зміни застосовуються одразу', es: 'Los cambios se aplican de inmediato', tr: 'Değişiklikler hemen uygulanır', pt: 'As alterações se aplicam imediatamente' },

  // ── Character select ──
  csBadgeMelee:  { ru: 'Ближний бой', en: 'Melee', uk: 'Ближній бій', es: 'Cuerpo a Cuerpo', tr: 'Yakın Dövüş', pt: 'Corpo a Corpo' },
  csBadgeRanged: { ru: 'Дальний бой', en: 'Ranged', uk: 'Дальній бій', es: 'A Distancia', tr: 'Menzilli', pt: 'À Distância' },
  csBadgeSupport:{ ru: 'Поддержка', en: 'Support', uk: 'Підтримка', es: 'Soporte', tr: 'Destek', pt: 'Suporte' },
  csCooldown:    { ru: 'Кулдаун', en: 'Cooldown', uk: 'Перезарядка', es: 'Reutilización', tr: 'Bekleme Süresi', pt: 'Recarga' },
  csCooldownSec: { ru: 'сек', en: 's', uk: 'сек', es: 's', tr: 'sn', pt: 's' },
  csContinue:    { ru: 'Продолжить', en: 'Continue', uk: 'Продовжити', es: 'Continuar', tr: 'Devam Et', pt: 'Continuar' },
  csCreateChar:  { ru: 'Создать персонажа', en: 'Create Character', uk: 'Створити персонажа', es: 'Crear Personaje', tr: 'Karakter Oluştur', pt: 'Criar Personagem' },
  csTryChar:     { ru: 'Опробовать персонажа', en: 'Try Character', uk: 'Спробувати персонажа', es: 'Probar Personaje', tr: 'Karakteri Dene', pt: 'Testar Personagem' },
  trialLeaveBtn: { ru: '← Вернуться к выбору', en: '← Back to selection', uk: '← Повернутися до вибору', es: '← Volver a la selección', tr: '← Seçime dön', pt: '← Voltar à seleção' },
  csLoadingSprites: { ru: 'Загрузка спрайтов...', en: 'Loading sprites...', uk: 'Завантаження спрайтів...', es: 'Cargando sprites...', tr: 'Sprite\'lar yükleniyor...', pt: 'Carregando sprites...' },
  csWaitingServer:  { ru: 'Ожидание сервера...', en: 'Waiting for server...', uk: 'Очікування сервера...', es: 'Esperando al servidor...', tr: 'Sunucu bekleniyor...', pt: 'Aguardando o servidor...' },
  csStarting:       { ru: 'Запуск!', en: 'Starting!', uk: 'Запуск!', es: '¡Iniciando!', tr: 'Başlatılıyor!', pt: 'Iniciando!' },
  // ── Смена класса (js/ui.js openClassChangeModal / _ccRenderPicker / _ccRenderConfirm) ──
  ccPickClass:   { ru: 'Выбрать класс', en: 'Pick this class', uk: 'Обрати клас', es: 'Elegir esta clase', tr: 'Bu sınıfı seç', pt: 'Escolher esta classe' },
  ccConfirmQ:    { ru: 'Точно хотите сменить класс?', en: 'Change class for real?', uk: 'Точно хочете змінити клас?', es: '¿Cambiar de clase de verdad?', tr: 'Sınıfı gerçekten değiştir?', pt: 'Trocar de classe mesmo?' },
  ccYes:         { ru: 'Да', en: 'Yes', uk: 'Так', es: 'Sí', tr: 'Evet', pt: 'Sim' },
  ccNo:          { ru: 'Нет', en: 'No', uk: 'Ні', es: 'No', tr: 'Hayır', pt: 'Não' },
  // ── Write-access gate (js/network.js _waShowGate) ──
  // Shown before the character select to a Mini App player whose Telegram
  // account has not let the bot DM them. Refusing means not entering, so the
  // copy says that plainly rather than leaving it to be discovered.
  //
  // The reason list names what the bot ACTUALLY sends — the outcome of a GRAM
  // withdrawal (server/ops-cards.js playerWithdrawText) — and nothing else.
  // Promising notifications the bot does not have would be the first thing a
  // player notices is untrue, on a screen whose whole job is to be believed.
  waGateTitle:   { ru: 'Разреши боту писать тебе', en: 'Let the bot message you', uk: 'Дозволь боту писати тобі', es: 'Permite que el bot te escriba', tr: 'Botun sana yazmasına izin ver', pt: 'Permita que o bot te escreva' },
  waGateBody:    { ru: 'Без этого бот не сможет отправить тебе ни одного сообщения.', en: 'Without it the bot cannot send you a single message.', uk: 'Без цього бот не зможе надіслати тобі жодного повідомлення.', es: 'Sin esto el bot no puede enviarte ni un mensaje.', tr: 'Bu olmadan bot sana tek bir mesaj bile gönderemez.', pt: 'Sem isso o bot não pode te enviar nenhuma mensagem.' },
  waGateReason:  { ru: 'Заявка на вывод GRAM: выполнена, отменена или отклонена', en: 'GRAM withdrawal: completed, cancelled or declined', uk: 'Заявка на вивід GRAM: виконана, скасована або відхилена', es: 'Retiro de GRAM: completado, cancelado o rechazado', tr: 'GRAM çekimi: tamamlandı, iptal edildi veya reddedildi', pt: 'Saque de GRAM: concluído, cancelado ou recusado' },
  waGateOnly:    { ru: 'Больше бот не пишет ни о чём — ни рассылок, ни рекламы.', en: 'The bot writes about nothing else — no mailouts, no ads.', uk: 'Більше бот не пише ні про що — ні розсилок, ні реклами.', es: 'El bot no escribe sobre nada más: sin correos masivos ni anuncios.', tr: 'Bot başka hiçbir şey yazmaz — toplu ileti yok, reklam yok.', pt: 'O bot não escreve sobre mais nada — sem disparos, sem anúncios.' },
  waGateAllow:   { ru: 'Разрешить', en: 'Allow', uk: 'Дозволити', es: 'Permitir', tr: 'İzin ver', pt: 'Permitir' },
  waGateWaiting: { ru: 'Ждём ответа Telegram...', en: 'Waiting for Telegram...', uk: 'Чекаємо відповідь Telegram...', es: 'Esperando a Telegram...', tr: 'Telegram bekleniyor...', pt: 'Aguardando o Telegram...' },
  waGateRefused: { ru: 'Без разрешения в игру не пустим. Нажми ещё раз и выбери «Allow».', en: 'Without permission we cannot let you in. Tap again and choose “Allow”.', uk: 'Без дозволу в гру не пустимо. Натисни ще раз і обери «Allow».', es: 'Sin permiso no podemos dejarte entrar. Toca otra vez y elige «Allow».', tr: 'İzin olmadan oyuna alamayız. Tekrar dokun ve «Allow» seç.', pt: 'Sem permissão não podemos deixar você entrar. Toque de novo e escolha «Allow».' },
  waGateRetry:   { ru: 'Попробовать ещё раз', en: 'Try again', uk: 'Спробувати ще раз', es: 'Intentar de nuevo', tr: 'Tekrar dene', pt: 'Tentar de novo' },
  waGateThanks:  { ru: 'Спасибо!', en: 'Thanks!', uk: 'Дякуємо!', es: '¡Gracias!', tr: 'Teşekkürler!', pt: 'Obrigado!' },
  waGateThanksBody: { ru: 'Пишем только по делу.', en: 'We only write when it matters.', uk: 'Пишемо тільки по суті.', es: 'Solo escribimos cuando importa.', tr: 'Sadece gerektiğinde yazarız.', pt: 'Só escrevemos quando importa.' },
  waGateEnter:   { ru: 'Погнали', en: 'Let’s go', uk: 'Погнали', es: 'Vamos', tr: 'Hadi başlayalım', pt: 'Vamos lá' },

  // ── Quests ──
  questCompleteToast: { ru: 'Квест выполнен!', en: 'Quest complete!', uk: 'Квест виконано!', es: '¡Misión completada!', tr: 'Görev tamamlandı!', pt: 'Missão concluída!' },
  questSpecialCompleteToast: { ru: 'Специальный квест выполнен!', en: 'Special quest complete!', uk: 'Спеціальний квест виконано!', es: '¡Misión especial completada!', tr: 'Özel görev tamamlandı!', pt: 'Missão especial concluída!' },
  questLevelLbl: { ru: 'Уровень', en: 'Level', uk: 'Рівень', es: 'Nivel', tr: 'Seviye', pt: 'Nível' },
  questLoading: { ru: 'Загрузка...', en: 'Loading...', uk: 'Завантаження...', es: 'Cargando...', tr: 'Yükleniyor...', pt: 'Carregando...' },
  questNoSpecial: { ru: 'Специальных квестов пока нет', en: 'No special quests yet', uk: 'Спеціальних квестів поки немає', es: 'Aún no hay misiones especiales', tr: 'Henüz özel görev yok', pt: 'Ainda não há missões especiais' },
  questDoneCheck: { ru: 'Выполнено', en: 'Done', uk: 'Виконано', es: 'Completado', tr: 'Tamamlandı', pt: 'Concluído' },
  questSending: { ru: 'Отправка...', en: 'Sending...', uk: 'Надсилання...', es: 'Enviando...', tr: 'Gönderiliyor...', pt: 'Enviando...' },
  questTypeSubscribe: { ru: 'Подписаться', en: 'Subscribe', uk: 'Підписатися', es: 'Suscribirse', tr: 'Abone Ol', pt: 'Inscrever-se' },
  questTypeLink: { ru: 'Перейти', en: 'Go', uk: 'Перейти', es: 'Ir', tr: 'Git', pt: 'Ir' },
  questTypeDo: { ru: 'Выполнить', en: 'Complete', uk: 'Виконати', es: 'Completar', tr: 'Tamamla', pt: 'Completar' },
  questClaimReward: { ru: 'Забрать награду', en: 'Claim Reward', uk: 'Забрати нагороду', es: 'Reclamar Recompensa', tr: 'Ödülü Al', pt: 'Resgatar Recompensa' },
  questBoughtSuffix: { ru: 'куплено', en: 'bought', uk: 'куплено', es: 'comprado', tr: 'satın alındı', pt: 'comprado' },
  questTimesSuffix: { ru: 'раз', en: 'times', uk: 'разів', es: 'veces', tr: 'kez', pt: 'vezes' },
  questJoinGuildBtn: { ru: 'Вступить в гильдию', en: 'Join the Clan', uk: 'Вступити до клану', es: 'Únete al Clan', tr: 'Klana Katıl', pt: 'Entrar no Clã' },
  questReachCorridor: { ru: 'Дойди до монстров уровня {lvl}+ в коридоре', en: 'Reach level {lvl}+ monsters in the corridor', uk: 'Дійди до монстрів рівня {lvl}+ у коридорі', es: 'Llega a monstruos de nivel {lvl}+ en el corredor', tr: 'Koridorda seviye {lvl}+ canavarlara ulaş', pt: 'Chegue a monstros de nível {lvl}+ no corredor' },
  questVisitBlacksmith: { ru: 'Зайди к кузнецу', en: 'Visit the blacksmith', uk: 'Завітай до коваля', es: 'Visita al herrero', tr: 'Demirciye git', pt: 'Visite o ferreiro' },
  questEnhanceHint: { ru: 'Заточи любой предмет до +{n} у кузнеца', en: 'Enhance any item to +{n} at the blacksmith', uk: 'Загостри будь-який предмет до +{n} у коваля', es: 'Mejora cualquier objeto hasta +{n} en el herrero', tr: 'Demircide herhangi bir eşyayı +{n} seviyesine yükselt', pt: 'Aprimore qualquer item até +{n} no ferreiro' },
  questEnterFarmZone: { ru: 'Зайди в Фарм-зону через портал в Городе', en: 'Enter the Farm Zone through the town portal', uk: 'Зайди у Ферм-зону через портал у Місті', es: 'Entra en la Zona de Farmeo a través del portal de la Ciudad', tr: 'Şehir portalından Çiftlik Bölgesi\'ne gir', pt: 'Entre na Zona de Farm pelo portal da Cidade' },
  questFloorLbl: { ru: 'Этаж', en: 'Floor', uk: 'Поверх', es: 'Piso', tr: 'Kat', pt: 'Andar' },
  questCompletedSuffix: { ru: 'выполнено', en: 'done', uk: 'виконано', es: 'completado', tr: 'tamamlandı', pt: 'concluído' },
  tabSkillsActive:  { ru: 'Активные',   en: 'Active',   uk: 'Активні',      es: 'Activas',     tr: 'Aktif',       pt: 'Ativas' },
  tabSkillsPassive: { ru: 'Пассивные',  en: 'Passive',  uk: 'Пасивні',      es: 'Pasivas',     tr: 'Pasif',       pt: 'Passivas' },
  tabQuestStory:    { ru: 'Сюжетный',   en: 'Story',    uk: 'Сюжетний',     es: 'Historia',    tr: 'Hikaye',      pt: 'História' },
  tabQuestSpecial:  { ru: 'Специальный',en: 'Special',  uk: 'Спеціальний',  es: 'Especial',    tr: 'Özel',        pt: 'Especial' },

  // ── NPC dialogs (merchant/blacksmith/storage) ──
  npcGoldLbl:      { ru: 'Золото', en: 'Gold', uk: 'Золото', es: 'Oro', tr: 'Altın', pt: 'Ouro' },
  npcHpPotionsLbl: { ru: 'Зелий HP', en: 'HP Potions', uk: 'Зіль HP', es: 'Pociones HP', tr: 'HP İksirleri', pt: 'Poções de HP' },
  npcHealPotionsHdr: { ru: 'Зелья лечения', en: 'Healing Potions', uk: 'Зілля лікування', es: 'Pociones Curativas', tr: 'İyileştirme İksirleri', pt: 'Poções de Cura' },
  npcQtyHdr:   { ru: 'Сколько покупать', en: 'How many to buy', uk: 'Скільки купувати', es: 'Cuántas comprar', tr: 'Kaç tane alınacak', pt: 'Quantas comprar' },
  npcQtyMax:   { ru: 'Макс', en: 'Max', uk: 'Макс', es: 'Máx', tr: 'Maks', pt: 'Máx' },
  npcNotEnoughGold: { ru: 'Мало золота!', en: 'Not enough gold!', uk: 'Мало золота!', es: '¡Oro insuficiente!', tr: 'Yeterli altın yok!', pt: 'Ouro insuficiente!' },
  npcMaxPotions:    { ru: 'Максимум 999 зелий!', en: 'Maximum 999 potions!', uk: 'Максимум 999 зіль!', es: '¡Máximo 999 pociones!', tr: 'En fazla 999 iksir!', pt: 'Máximo de 999 poções!' },
  npcBoughtPrefix:  { ru: '✓ Куплено: ', en: '✓ Bought: ', uk: '✓ Куплено: ', es: '✓ Comprado: ', tr: '✓ Satın alındı: ', pt: '✓ Comprado: ' },
  npcNone:          { ru: 'нет', en: 'none', uk: 'немає', es: 'ninguno', tr: 'yok', pt: 'nenhum' },
  // Окно результата крафта (showCraftResult, js/npc.js).
  craftResOk: { ru: 'Успешно!', en: 'Success!', uk: 'Успішно!', es: '¡Éxito!', tr: 'Başarılı!', pt: 'Sucesso!' },
  craftResFail: { ru: 'Неудача', en: 'Failed', uk: 'Невдача', es: 'Fallo', tr: 'Başarısız', pt: 'Falhou' },
  craftResOkSub: { ru: 'Предмет уже в инвентаре', en: 'The item is already in your inventory', uk: 'Предмет уже в інвентарі', es: 'El objeto ya está en tu inventario', tr: 'Eşya envanterinde', pt: 'O item já está no inventário' },
  craftResFailSub: { ru: 'Материалы сгорели', en: 'The materials were lost', uk: 'Матеріали згоріли', es: 'Los materiales se perdieron', tr: 'Malzemeler yandı', pt: 'Os materiais foram perdidos' },
  craftResBatch: { ru: 'Успешно: {n} из {of}', en: 'Succeeded: {n} of {of}', uk: 'Успішно: {n} з {of}', es: 'Con éxito: {n} de {of}', tr: 'Başarılı: {n} / {of}', pt: 'Sucesso: {n} de {of}' },
  craftResAgain: { ru: 'Ещё раз', en: 'Again', uk: 'Ще раз', es: 'Otra vez', tr: 'Tekrar', pt: 'De novo' },
  craftResOkBtn: { ru: 'Отлично!', en: 'Great!', uk: 'Чудово!', es: '¡Genial!', tr: 'Harika!', pt: 'Ótimo!' },
  craftResFailBtn: { ru: 'Понятно', en: 'Got it', uk: 'Зрозуміло', es: 'Entendido', tr: 'Anladım', pt: 'Entendi' },
  craftTabItems:    { ru: 'Предметы', en: 'Items', uk: 'Предмети', es: 'Objetos', tr: 'Eşyalar', pt: 'Itens' },
  craftTabMats:     { ru: 'Материалы', en: 'Materials', uk: 'Матеріали', es: 'Materiales', tr: 'Malzemeler', pt: 'Materiais' },
  craftTabConsumables: { ru: 'Расходники', en: 'Consumables', uk: 'Розхідники', es: 'Consumibles', tr: 'Sarf Malzemeleri', pt: 'Consumíveis' },
  craftBuffPotionsHdr: { ru: 'Банки баффов', en: 'Buff jars', uk: 'Банки баффів', es: 'Frascos de mejora', tr: 'Buff kavanozları', pt: 'Frascos de buff' },
  craftBuffPotionYieldFmt: { ru: 'За один крафт: ×{n} банок', en: 'Per craft: ×{n} jars', uk: 'За один крафт: ×{n} банок', es: 'Por elaboración: ×{n} frascos', tr: 'Her üretimde: ×{n} kavanoz', pt: 'Por criação: ×{n} frascos' },
  craftRecipesPrefix: { ru: 'Рецепты: ', en: 'Recipes: ', uk: 'Рецепти: ', es: 'Recetas: ', tr: 'Tarifler: ', pt: 'Receitas: ' },
  craftRecipesHdr:  { ru: 'Рецепты', en: 'Recipes', uk: 'Рецепти', es: 'Recetas', tr: 'Tarifler', pt: 'Receitas' },
  craftBoxesHdr:    { ru: 'Боксы', en: 'Boxes', uk: 'Бокси', es: 'Cajas', tr: 'Kutular', pt: 'Caixas' },
  craftAdvBooksHdr: { ru: 'Книги 2 профессии', en: 'Advanced skill books', uk: 'Книги 2 професії', es: 'Libros de 2ª profesión', tr: '2. Meslek Kitapları', pt: 'Livros da 2ª profissão' },
  craftAdvBookRandom: { ru: 'Случайная книга', en: 'Random book', uk: 'Випадкова книга', es: 'Libro aleatorio', tr: 'Rastgele kitap', pt: 'Livro aleatório' },
  craftAnySkillBook: { ru: 'Любые книги навыков', en: 'Any skill books', uk: 'Будь-які книги навичок', es: 'Cualquier libro de habilidad', tr: 'Herhangi bir yetenek kitabı', pt: 'Quaisquer livros de habilidade' },
  comboBtnLbl: { ru: 'Комбо', en: 'Combo', uk: 'Комбо', es: 'Combo', tr: 'Kombo', pt: 'Combo' },
  skillProfBtn: { ru: '📖 Профессия', en: '📖 Profession', uk: '📖 Професія', es: '📖 Profesión', tr: '📖 Meslek', pt: '📖 Profissão' },
  skillClassBtn: { ru: '⚔️ Смена класса', en: '⚔️ Change class', uk: '⚔️ Зміна класу', es: '⚔️ Cambiar clase', tr: '⚔️ Sınıf değiştir', pt: '⚔️ Mudar classe' },
  classChangeBtnLbl:{ ru: 'Класс', en: 'Class', uk: 'Клас', es: 'Clase', tr: 'Sınıf', pt: 'Classe' },
  craftWingsHdr:    { ru: 'Крылья', en: 'Wings', uk: 'Крила', es: 'Alas', tr: 'Kanatlar', pt: 'Asas' },
  craftPetsHdr:     { ru: 'Питомцы', en: 'Pets', uk: 'Улюбленці', es: 'Mascotas', tr: 'Evcil Hayvanlar', pt: 'Mascotes' },
  craftClassGearHdr: { ru: 'Плащи и артефакты классов', en: 'Class Cloaks & Artifacts', uk: 'Плащі та артефакти класів', es: 'Capas y Artefactos de Clase', tr: 'Sınıf Pelerinleri ve Eserleri', pt: 'Capas e Artefatos de Classe' },
  craftPetPickOneOf: { ru: 'Один случайный из 3', en: 'One random of 3', uk: 'Один випадковий з 3', es: 'Uno al azar de 3', tr: '3 üzerinden rastgele biri', pt: 'Um aleatório entre 3' },
  craftPickOneOfN: { ru: 'Один случайный из {n}', en: 'One random of {n}', uk: 'Один випадковий з {n}', es: 'Uno al azar de {n}', tr: '{n} üzerinden rastgele biri', pt: 'Um aleatório entre {n}' },
  craftCommonItemLbl:   { ru: 'Обычный предмет',   en: 'Common item',   uk: 'Звичайний предмет',   es: 'Objeto común',     tr: 'Sıradan eşya',    pt: 'Item comum' },
  craftUncommonItemLbl: { ru: 'Необычный предмет', en: 'Uncommon item', uk: 'Незвичайний предмет', es: 'Objeto poco común', tr: 'Nadir olmayan eşya', pt: 'Item incomum' },
  craftPetTapHint: { ru: 'Нажмите на питомца — увидите характеристики', en: 'Tap a pet to see its stats', uk: 'Натисніть на улюбленця — побачите характеристики', es: 'Toca una mascota para ver sus estadísticas', tr: 'Özelliklerini görmek için bir evcil hayvana dokun', pt: 'Toque em um mascote para ver seus atributos' },
  rarityGroupUncommon:  { ru: 'Необычные',   en: 'Uncommon',   uk: 'Незвичайні',   es: 'Poco Comunes', tr: 'Nadir Olmayanlar', pt: 'Incomuns' },
  rarityGroupRare:      { ru: 'Редкие',      en: 'Rare',       uk: 'Рідкісні',     es: 'Raros',        tr: 'Nadirler',          pt: 'Raros' },
  rarityGroupEpic:      { ru: 'Эпические',   en: 'Epic',       uk: 'Епічні',       es: 'Épicos',       tr: 'Efsanevi Öncesi',   pt: 'Épicos' },
  rarityGroupLegendary: { ru: 'Легендарные', en: 'Legendary',  uk: 'Легендарні',   es: 'Legendarios',  tr: 'Efsaneler',         pt: 'Lendários' },
  craftBackBtn:     { ru: '← Назад', en: '← Back', uk: '← Назад', es: '← Atrás', tr: '← Geri', pt: '← Voltar' },
  craftRequiredLbl: { ru: 'Требуется:', en: 'Required:', uk: 'Потрібно:', es: 'Se requiere:', tr: 'Gerekli:', pt: 'Necessário:' },
  craftChanceLbl:   { ru: 'Шанс успеха: ', en: 'Success chance: ', uk: 'Шанс успіху: ', es: 'Probabilidad de éxito: ', tr: 'Başarı şansı: ', pt: 'Chance de sucesso: ' },
  craftDoBtn:       { ru: 'Крафтить', en: 'Craft', uk: 'Крафтити', es: 'Fabricar', tr: 'Üret', pt: 'Fabricar' },
  craftNotEnoughMats: { ru: 'Недостаточно материалов!', en: 'Not enough materials!', uk: 'Недостатньо матеріалів!', es: '¡Materiales insuficientes!', tr: 'Yeterli malzeme yok!', pt: 'Materiais insuficientes!' },
  craftCreatedPrefix: { ru: '✓ Создано: ', en: '✓ Created: ', uk: '✓ Створено: ', es: '✓ Creado: ', tr: '✓ Oluşturuldu: ', pt: '✓ Criado: ' },
  craftQtyLbl:      { ru: 'Количество', en: 'Quantity', uk: 'Кількість', es: 'Cantidad', tr: 'Miktar', pt: 'Quantidade' },
  craftQtyMaxBtn:   { ru: 'МАКС', en: 'MAX', uk: 'МАКС', es: 'MÁX', tr: 'MAKS', pt: 'MÁX' },
  craftDoBtnQtyFmt: { ru: 'Крафтить ×{n}', en: 'Craft ×{n}', uk: 'Крафтити ×{n}', es: 'Fabricar ×{n}', tr: 'Üret ×{n}', pt: 'Fabricar ×{n}' },
  craftBoxContentsLbl: { ru: 'Содержимое (1 предмет из бокса):', en: 'Contents (1 item from box):', uk: 'Вміст (1 предмет з боксу):', es: 'Contenido (1 objeto de la caja):', tr: 'İçindekiler (kutudan 1 eşya):', pt: 'Conteúdo (1 item da caixa):' },
  craftNotEnoughKeys: { ru: 'Недостаточно ключей!', en: 'Not enough keys!', uk: 'Недостатньо ключів!', es: '¡Llaves insuficientes!', tr: 'Yeterli anahtar yok!', pt: 'Chaves insuficientes!' },
  storageInvTab:    { ru: 'Инвентарь', en: 'Inventory', uk: 'Інвентар', es: 'Inventario', tr: 'Envanter', pt: 'Inventário' },
  storageStorageTab:{ ru: 'Хранилище', en: 'Storage', uk: 'Сховище', es: 'Almacén', tr: 'Depo', pt: 'Armazém' },
  storageInvEmpty:  { ru: 'Инвентарь пуст', en: 'Inventory is empty', uk: 'Інвентар порожній', es: 'El inventario está vacío', tr: 'Envanter boş', pt: 'O inventário está vazio' },
  storageEmpty:     { ru: 'Хранилище пусто', en: 'Storage is empty', uk: 'Сховище порожнє', es: 'El almacén está vacío', tr: 'Depo boş', pt: 'O armazém está vazio' },
  storageTapToStore:{ ru: 'Нажмите на предмет, чтобы положить в хранилище', en: 'Tap an item to store it', uk: 'Натисніть на предмет, щоб покласти у сховище', es: 'Toca un objeto para guardarlo', tr: 'Depolamak için bir eşyaya dokun', pt: 'Toque em um item para guardá-lo' },
  storageSec_all: { ru: 'Все', en: 'All', uk: 'Усі', es: 'Todo', tr: 'Tümü', pt: 'Tudo' },
  storageSec_equip: { ru: 'Экипировка', en: 'Equipment', uk: 'Екіпіровка', es: 'Equipo', tr: 'Ekipman', pt: 'Equipamento' },
  storageSec_misc: { ru: 'Разное', en: 'Misc', uk: 'Різне', es: 'Varios', tr: 'Çeşitli', pt: 'Diversos' },
  storageSec_cons: { ru: 'Расходники', en: 'Consumables', uk: 'Витратні', es: 'Consumibles', tr: 'Sarf', pt: 'Consumíveis' },
  storageSecEmpty: { ru: 'В этом разделе пусто', en: 'Nothing in this section', uk: 'У цьому розділі порожньо', es: 'No hay nada en esta sección', tr: 'Bu bölüm boş', pt: 'Nada nesta seção' },
  storageSortLbl:   { ru: 'Сортировка', en: 'Sort', uk: 'Сортування', es: 'Ordenar', tr: 'Sırala', pt: 'Ordenar' },
  storageSort_new:  { ru: 'Как положили', en: 'As stored', uk: 'Як поклали', es: 'Según llegada', tr: 'Eklenme sırası', pt: 'Ordem de chegada' },
  storageSort_type: { ru: 'По типу', en: 'By type', uk: 'За типом', es: 'Por tipo', tr: 'Türe göre', pt: 'Por tipo' },
  storageSort_rarity: { ru: 'По редкости', en: 'By rarity', uk: 'За рідкістю', es: 'Por rareza', tr: 'Nadirliğe göre', pt: 'Por raridade' },
  storageSort_name: { ru: 'По названию', en: 'By name', uk: 'За назвою', es: 'Por nombre', tr: 'Ada göre', pt: 'Por nome' },
  storageSort_qty:  { ru: 'По количеству', en: 'By amount', uk: 'За кількістю', es: 'Por cantidad', tr: 'Miktara göre', pt: 'Por quantidade' },
  storageQtyStoreTitle: { ru: 'Положить', en: 'Store', uk: 'Покласти', es: 'Guardar', tr: 'Depola', pt: 'Guardar' },
  storageQtyTakeTitle:  { ru: 'Забрать', en: 'Take', uk: 'Забрати', es: 'Retirar', tr: 'Al', pt: 'Retirar' },
  storageQtyHave:   { ru: 'Всего: {n}', en: 'Total: {n}', uk: 'Усього: {n}', es: 'Total: {n}', tr: 'Toplam: {n}', pt: 'Total: {n}' },
  storageQtyAll:    { ru: 'Все', en: 'All', uk: 'Усі', es: 'Todo', tr: 'Tümü', pt: 'Tudo' },
  storageQtyCancel: { ru: 'Отмена', en: 'Cancel', uk: 'Скасувати', es: 'Cancelar', tr: 'İptal', pt: 'Cancelar' },
  storageQtyGone:   { ru: 'Предмет уже перемещён', en: 'The item has already moved', uk: 'Предмет уже переміщено', es: 'El objeto ya se movió', tr: 'Eşya zaten taşındı', pt: 'O item já foi movido' },
  storageTapToTake: { ru: 'Нажмите на предмет, чтобы забрать', en: 'Tap an item to take it', uk: 'Натисніть на предмет, щоб забрати', es: 'Toca un objeto para recuperarlo', tr: 'Almak için bir eşyaya dokun', pt: 'Toque em um item para retirá-lo' },
  storageFull:      { ru: 'Хранилище полно!', en: 'Storage is full!', uk: 'Сховище повне!', es: '¡Almacén lleno!', tr: 'Depo dolu!', pt: 'Armazém cheio!' },
  bagOverflow:      { ru: 'Сумка переполнена', en: 'Bag is full', uk: 'Сумка переповнена', es: 'Bolsa llena', tr: 'Çanta dolu', pt: 'Bolsa cheia' },
  invFull:          { ru: 'Инвентарь полон!', en: 'Inventory is full!', uk: 'Інвентар повний!', es: '¡Inventario lleno!', tr: 'Envanter dolu!', pt: 'Inventário cheio!' },

  // ── Clans ──
  clanNoClanTitle: { ru: 'У вас нет клана', en: "You don't have a clan", uk: 'У вас немає клану', es: 'No tienes clan', tr: 'Bir klanınız yok', pt: 'Você não tem um clã' },
  clanNoClanSub:   { ru: 'Создайте свой клан или найдите существующий', en: 'Create your own clan or find an existing one', uk: 'Створіть свій клан або знайдіть наявний', es: 'Crea tu propio clan o busca uno existente', tr: 'Kendi klanını kur ya da mevcut birine katıl', pt: 'Crie seu próprio clã ou encontre um existente' },
  clanCreateBtn:   { ru: '+ Создать клан', en: '+ Create Clan', uk: '+ Створити клан', es: '+ Crear Clan', tr: '+ Klan Oluştur', pt: '+ Criar Clã' },
  clanFindBtn:     { ru: 'Найти клан', en: 'Find Clan', uk: 'Знайти клан', es: 'Buscar Clan', tr: 'Klan Bul', pt: 'Buscar Clã' },
  clanBackBtn:     { ru: '← Назад', en: '← Back', uk: '← Назад', es: '← Atrás', tr: '← Geri', pt: '← Voltar' },
  clanCreateTitle: { ru: 'Создать клан', en: 'Create Clan', uk: 'Створити клан', es: 'Crear Clan', tr: 'Klan Oluştur', pt: 'Criar Clã' },
  clanCostLbl:     { ru: 'Стоимость', en: 'Cost', uk: 'Вартість', es: 'Costo', tr: 'Maliyet', pt: 'Custo' },
  clanNotEnough:   { ru: '(не хватает)', en: '(not enough)', uk: '(не вистачає)', es: '(insuficiente)', tr: '(yetersiz)', pt: '(insuficiente)' },
  clanNameLbl:     { ru: 'Название (до 10 символов)', en: 'Name (up to 10 characters)', uk: "Назва (до 10 символів)", es: 'Nombre (hasta 10 caracteres)', tr: 'İsim (en fazla 10 karakter)', pt: 'Nome (até 10 caracteres)' },
  clanNamePlaceholder: { ru: 'Название...', en: 'Name...', uk: 'Назва...', es: 'Nombre...', tr: 'İsim...', pt: 'Nome...' },
  clanIconLbl:     { ru: 'Иконка клана', en: 'Clan Icon', uk: 'Іконка клану', es: 'Ícono del Clan', tr: 'Klan Simgesi', pt: 'Ícone do Clã' },
  clanChangeBtn:   { ru: 'Изменить', en: 'Change', uk: 'Змінити', es: 'Cambiar', tr: 'Değiştir', pt: 'Alterar' },
  clanCreateSubmit:{ ru: 'Создать', en: 'Create', uk: 'Створити', es: 'Crear', tr: 'Oluştur', pt: 'Criar' },
  clanPickIconTitle:{ ru: 'Выбери иконку', en: 'Choose an Icon', uk: 'Обери іконку', es: 'Elige un Ícono', tr: 'Bir Simge Seç', pt: 'Escolha um Ícone' },
  clanEnterName:   { ru: 'Введите название', en: 'Enter a name', uk: 'Введіть назву', es: 'Ingresa un nombre', tr: 'Bir isim gir', pt: 'Digite um nome' },
  clanNeedGold:    { ru: 'Нужно {n} золота', en: 'Need {n} gold', uk: 'Потрібно {n} золота', es: 'Se necesitan {n} de oro', tr: '{n} altın gerekiyor', pt: 'Necessário {n} de ouro' },
  clanNotFound:    { ru: 'Кланы не найдены', en: 'No clans found', uk: 'Клани не знайдено', es: 'No se encontraron clanes', tr: 'Klan bulunamadı', pt: 'Nenhum clã encontrado' },
  clanLevelMembersFmt: { ru: 'Ур. {lvl} · {n} участников', en: 'Lvl. {lvl} · {n} members', uk: 'Рів. {lvl} · {n} учасників', es: 'Niv. {lvl} · {n} miembros', tr: 'Sv. {lvl} · {n} üye', pt: 'Nív. {lvl} · {n} membros' },
  clanJoinBtn:     { ru: 'Вступить', en: 'Join', uk: 'Вступити', es: 'Unirse', tr: 'Katıl', pt: 'Entrar' },
  clanApplySending:{ ru: 'Отправка...', en: 'Sending...', uk: 'Надсилання...', es: 'Enviando...', tr: 'Gönderiliyor...', pt: 'Enviando...' },
  clanApplySentBtn:{ ru: 'Отправлено', en: 'Sent', uk: 'Надіслано', es: 'Enviado', tr: 'Gönderildi', pt: 'Enviado' },
  clanDescPlaceholder: { ru: 'Расскажите о клане...', en: 'Tell everyone about your clan...', uk: 'Розкажіть про клан...', es: 'Cuéntanos sobre tu clan...', tr: 'Klanınızı anlatın...', pt: 'Conte sobre o clã...' },
  clanDescEmpty:   { ru: 'Описание клана пока не добавлено', en: 'No clan description yet', uk: 'Опис клану ще не додано', es: 'Aún no hay descripción del clan', tr: 'Henüz klan açıklaması yok', pt: 'Ainda sem descrição do clã' },
  clanDescEditTitle: { ru: 'Изменить описание', en: 'Edit description', uk: 'Змінити опис', es: 'Editar descripción', tr: 'Açıklamayı düzenle', pt: 'Editar descrição' },
  clanSaveBtn:     { ru: 'Сохранить', en: 'Save', uk: 'Зберегти', es: 'Guardar', tr: 'Kaydet', pt: 'Salvar' },
  clanCancelBtn:   { ru: 'Отмена', en: 'Cancel', uk: 'Скасувати', es: 'Cancelar', tr: 'İptal', pt: 'Cancelar' },
  clanSearchTitle: { ru: 'Найти клан', en: 'Find Clan', uk: 'Знайти клан', es: 'Buscar Clan', tr: 'Klan Bul', pt: 'Buscar Clã' },
  clanNamePlaceholder2: { ru: 'Название клана...', en: 'Clan name...', uk: 'Назва клану...', es: 'Nombre del clan...', tr: 'Klan adı...', pt: 'Nome do clã...' },
  clanSearchBtn:   { ru: 'Найти', en: 'Search', uk: 'Знайти', es: 'Buscar', tr: 'Ara', pt: 'Buscar' },
  clanTabHome:     { ru: 'Клан', en: 'Clan', uk: 'Клан', es: 'Clan', tr: 'Klan', pt: 'Clã' },
  clanTabMembers:  { ru: 'Участники', en: 'Members', uk: 'Учасники', es: 'Miembros', tr: 'Üyeler', pt: 'Membros' },
  clanTabPerks:    { ru: 'Навыки', en: 'Perks', uk: 'Навички', es: 'Habilidades', tr: 'Yetenekler', pt: 'Habilidades' },
  clanTabStorage:  { ru: 'Хранилище', en: 'Storage', uk: 'Сховище', es: 'Almacén', tr: 'Depo', pt: 'Depósito' },
  clanTabActivity: { ru: 'Активность', en: 'Activity', uk: 'Активність', es: 'Actividad', tr: 'Etkinlik', pt: 'Atividade' },
  clanStorageLockedFmt: { ru: 'Хранилище клана закрыто. Лидер может открыть его за {n} золота — один раз, на весь клан.', en: 'Clan storage is locked. The leader can open it for {n} gold — once, for the whole clan.', uk: 'Сховище клану закрите. Лідер може відкрити його за {n} золота — один раз, на весь клан.', es: 'El almacén del clan está bloqueado. El líder puede abrirlo por {n} de oro, una vez para todo el clan.', tr: 'Klan deposu kilitli. Lider {n} altına açabilir — tüm klan için bir kez.', pt: 'O depósito do clã está bloqueado. O líder pode abri-lo por {n} de ouro — uma vez, para todo o clã.' },
  clanStorageLockedMember: { ru: 'Открыть хранилище может только лидер клана', en: 'Only the clan leader can open the storage', uk: 'Відкрити сховище може лише лідер клану', es: 'Solo el líder del clan puede abrir el almacén', tr: 'Depoyu yalnızca klan lideri açabilir', pt: 'Apenas o líder do clã pode abrir o depósito' },
  clanStorageUnlockBtn: { ru: 'Открыть за {n} золота', en: 'Open for {n} gold', uk: 'Відкрити за {n} золота', es: 'Abrir por {n} de oro', tr: '{n} altına aç', pt: 'Abrir por {n} de ouro' },
  clanStorageUnlockAsk: { ru: 'Открыть хранилище клана за {n} золота? Вернуть их будет нельзя.', en: 'Open clan storage for {n} gold? This cannot be refunded.', uk: 'Відкрити сховище клану за {n} золота? Повернути їх не можна.', es: '¿Abrir el almacén del clan por {n} de oro? No hay reembolso.', tr: 'Klan deposunu {n} altına aç? Geri ödeme yok.', pt: 'Abrir o depósito do clã por {n} de ouro? Sem reembolso.' },
  clanStorageYourGold: { ru: 'У вас золота', en: 'Your gold', uk: 'У вас золота', es: 'Tu oro', tr: 'Altınınız', pt: 'Seu ouro' },
  clanStorageUnlockedToast: { ru: 'Хранилище клана открыто!', en: 'Clan storage opened!', uk: 'Сховище клану відкрито!', es: '¡Almacén del clan abierto!', tr: 'Klan deposu açıldı!', pt: 'Depósito do clã aberto!' },
  clanStorageHdr:  { ru: 'Осколки клана', en: 'Clan shards', uk: 'Осколки клану', es: 'Fragmentos del clan', tr: 'Klan parçaları', pt: 'Fragmentos do clã' },
  clanStorageLoading: { ru: 'Загрузка...', en: 'Loading...', uk: 'Завантаження...', es: 'Cargando...', tr: 'Yükleniyor...', pt: 'Carregando...' },
  clanStorageEmpty:{ ru: 'Хранилище пусто', en: 'Storage is empty', uk: 'Сховище порожнє', es: 'El almacén está vacío', tr: 'Depo boş', pt: 'O depósito está vazio' },
  clanStorageGateFmt: { ru: 'Хранилище доступно после {d} дней в клане. Вы в клане {cur} дн.', en: 'Storage unlocks after {d} days in the clan. You have been here {cur} days.', uk: 'Сховище доступне після {d} днів у клані. Ви в клані {cur} дн.', es: 'El almacén se desbloquea tras {d} días en el clan. Llevas {cur} días.', tr: 'Depo klanda {d} gün sonra açılır. {cur} gündür buradasınız.', pt: 'O depósito abre após {d} dias no clã. Você está há {cur} dias.' },
  clanStorageAllocHdr:{ ru: 'Выдано вам', en: 'Allocated to you', uk: 'Видано вам', es: 'Asignado a ti', tr: 'Size ayrılan', pt: 'Alocado para você' },
  clanStorageAllocHdrLeader:{ ru: 'Выдачи (ожидают получения)', en: 'Allocations (awaiting collection)', uk: 'Видачі (очікують отримання)', es: 'Asignaciones (por recoger)', tr: 'Ayrılanlar (alınmayı bekliyor)', pt: 'Alocações (aguardando coleta)' },
  clanStorageNoAlloc:{ ru: 'Выдач нет', en: 'Nothing allocated', uk: 'Видач немає', es: 'Nada asignado', tr: 'Ayrılan yok', pt: 'Nada alocado' },
  clanStorageDepositHdr:{ ru: 'Положить в хранилище', en: 'Deposit', uk: 'Покласти в сховище', es: 'Depositar', tr: 'Yatır', pt: 'Depositar' },
  clanStorageNoShards:{ ru: 'У вас нет Осколков', en: 'You have no Shards', uk: 'У вас немає Осколків', es: 'No tienes Fragmentos', tr: 'Parçanız yok', pt: 'Você não tem Fragmentos' },
  clanStorageDepositBtn:{ ru: 'Положить', en: 'Deposit', uk: 'Покласти', es: 'Depositar', tr: 'Yatır', pt: 'Depositar' },
  clanStorageDepositAllBtn:{ ru: 'Положить всё', en: 'Deposit all', uk: 'Покласти все', es: 'Depositar todo', tr: 'Hepsini yatır', pt: 'Depositar tudo' },
  clanStorageGiveBtn:{ ru: 'Выдать', en: 'Give', uk: 'Видати', es: 'Dar', tr: 'Ver', pt: 'Dar' },
  clanStorageCancelBtn:{ ru: 'Вернуть', en: 'Return', uk: 'Повернути', es: 'Devolver', tr: 'Geri al', pt: 'Devolver' },
  clanStorageClaimBtn:{ ru: 'Забрать всё', en: 'Collect all', uk: 'Забрати все', es: 'Recoger todo', tr: 'Hepsini al', pt: 'Coletar tudo' },
  clanStorageDepositAsk:{ ru: 'Сколько «{name}» положить? (максимум {max})', en: 'How many "{name}" to deposit? (max {max})', uk: 'Скільки «{name}» покласти? (максимум {max})', es: '¿Cuántos "{name}" depositar? (máx {max})', tr: 'Kaç "{name}" yatırılsın? (en fazla {max})', pt: 'Quantos "{name}" depositar? (máx {max})' },
  clanStorageGiveWho:{ ru: 'Кому выдать «{name}»? Введите номер:\n{list}', en: 'Who gets "{name}"? Enter a number:\n{list}', uk: 'Кому видати «{name}»? Введіть номер:\n{list}', es: '¿Quién recibe "{name}"? Escribe un número:\n{list}', tr: '"{name}" kime verilsin? Bir numara girin:\n{list}', pt: 'Quem recebe "{name}"? Digite um número:\n{list}' },
  clanStorageGiveHowMany:{ ru: 'Сколько «{name}» выдать игроку {who}? (максимум {max})', en: 'How many "{name}" for {who}? (max {max})', uk: 'Скільки «{name}» видати гравцю {who}? (максимум {max})', es: '¿Cuántos "{name}" para {who}? (máx {max})', tr: '{who} için kaç "{name}"? (en fazla {max})', pt: 'Quantos "{name}" para {who}? (máx {max})' },
  clanStorageCancelAsk:{ ru: 'Вернуть выдачу в хранилище?', en: 'Return this allocation to storage?', uk: 'Повернути видачу до сховища?', es: '¿Devolver esta asignación al almacén?', tr: 'Bu ayrılanı depoya geri al?', pt: 'Devolver esta alocação ao depósito?' },
  clanStorageTooMany:{ ru: 'Максимум {max}', en: 'Maximum {max}', uk: 'Максимум {max}', es: 'Máximo {max}', tr: 'En fazla {max}', pt: 'Máximo {max}' },
  clanStorageBadPick:{ ru: 'Неверный номер', en: 'Invalid number', uk: 'Невірний номер', es: 'Número inválido', tr: 'Geçersiz numara', pt: 'Número inválido' },
  clanStorageNoEligible:{ ru: 'Нет участников, которые в клане достаточно давно', en: 'No members have been in the clan long enough', uk: 'Немає учасників, які в клані достатньо давно', es: 'Ningún miembro lleva suficiente tiempo en el clan', tr: 'Klanda yeterince uzun süredir olan üye yok', pt: 'Nenhum membro está no clã há tempo suficiente' },
  clanStorageClaimedToast:{ ru: 'Получено Осколков: {n}', en: 'Shards collected: {n}', uk: 'Отримано Осколків: {n}', es: 'Fragmentos recogidos: {n}', tr: 'Alınan parça: {n}', pt: 'Fragmentos coletados: {n}' },
  clanPointsLbl:   { ru: 'Очки клана', en: 'Clan Points', uk: 'Очки клану', es: 'Puntos del Clan', tr: 'Klan Puanı', pt: 'Pontos do Clã' },
  clanUntilLevel:  { ru: 'до ур.{lvl}', en: 'to lvl.{lvl}', uk: 'до рів.{lvl}', es: 'al niv.{lvl}', tr: 'sv.{lvl}\'e', pt: 'ao nív.{lvl}' },
  clanMaxLevel:    { ru: 'Макс. уровень', en: 'Max Level', uk: 'Макс. рівень', es: 'Nivel Máx.', tr: 'Maks. Seviye', pt: 'Nível Máx.' },
  clanNoBonusYet:  { ru: 'бонусов пока нет', en: 'no bonuses yet', uk: 'бонусів поки немає', es: 'aún sin bonos', tr: 'henüz bonus yok', pt: 'ainda sem bônus' },
  clanYourBmLbl:   { ru: 'Ваша БМ', en: 'Your BM', uk: 'Ваш БМ', es: 'Tu PC', tr: 'Senin SG', pt: 'Seu PC' },
  clanDisbandBtn:  { ru: 'Расформировать', en: 'Disband', uk: 'Розпустити', es: 'Disolver', tr: 'Feshet', pt: 'Dissolver' },
  clanLeaveBtn:    { ru: 'Покинуть клан', en: 'Leave Clan', uk: 'Покинути клан', es: 'Abandonar Clan', tr: 'Klandan Ayrıl', pt: 'Sair do Clã' },
  clanKickBtn:     { ru: 'Исключить', en: 'Kick', uk: 'Виключити', es: 'Expulsar', tr: 'At', pt: 'Expulsar' },
  clanKickAsk: { ru: 'Исключить «{name}» из клана?', en: 'Kick "{name}" from the clan?', uk: 'Виключити «{name}» з клану?', es: '¿Expulsar a "{name}" del clan?', tr: '"{name}" klandan atılsın mı?', pt: 'Expulsar "{name}" do clã?' },
  clanTransferBtn: { ru: 'Сделать лидером', en: 'Make leader', uk: 'Зробити лідером', es: 'Nombrar líder', tr: 'Lider yap', pt: 'Tornar líder' },
  clanTransferAsk: { ru: 'Сделать «{name}» лидером клана? Вы станете обычным участником.', en: 'Make "{name}" the clan leader? You will become a regular member.', uk: 'Зробити «{name}» лідером клану? Ви станете звичайним учасником.', es: '¿Nombrar a "{name}" líder del clan? Pasarás a ser un miembro normal.', tr: '"{name}" klan lideri yapılsın mı? Siz sıradan bir üye olacaksınız.', pt: 'Tornar "{name}" líder do clã? Você se tornará um membro comum.' },
  clanActivityHdr: { ru: 'Вклад участников', en: 'Members’ contributions', uk: 'Внесок учасників', es: 'Aportes de los miembros', tr: 'Üyelerin katkıları', pt: 'Contribuições dos membros' },
  clanActivityEmpty: { ru: 'Пока никто ничего не пожертвовал', en: 'Nobody has donated anything yet', uk: 'Поки ніхто нічого не пожертвував', es: 'Nadie ha donado nada aún', tr: 'Henüz kimse bağış yapmadı', pt: 'Ninguém doou nada ainda' },
  clanActivityLeftClan: { ru: 'покинул клан', en: 'left the clan', uk: 'покинув клан', es: 'dejó el clan', tr: 'klandan ayrıldı', pt: 'saiu do clã' },
  clanActivityPtsFmt: { ru: '{n} очков', en: '{n} pts', uk: '{n} очок', es: '{n} pts', tr: '{n} puan', pt: '{n} pts' },
  clxTabHome: { ru: 'Клан', en: 'Clan', uk: 'Клан', es: 'Clan', tr: 'Klan', pt: 'Clã' },
  clxTabMembers: { ru: 'Состав', en: 'Members', uk: 'Склад', es: 'Miembros', tr: 'Üyeler', pt: 'Membros' },
  clxTabPerks: { ru: 'Бонусы', en: 'Perks', uk: 'Бонуси', es: 'Bonos', tr: 'Bonus', pt: 'Bônus' },
  clxTabStorage: { ru: 'Склад', en: 'Storage', uk: 'Сховище', es: 'Almacén', tr: 'Depo', pt: 'Armazém' },
  clxTabDonors: { ru: 'Вклад', en: 'Donors', uk: 'Внесок', es: 'Aportes', tr: 'Katkı', pt: 'Doações' },
  clxTabBoss: { ru: 'Босс', en: 'Boss', uk: 'Бос', es: 'Jefe', tr: 'Boss', pt: 'Chefe' },
  clxTabWars: { ru: 'Войны', en: 'Wars', uk: 'Війни', es: 'Guerras', tr: 'Savaşlar', pt: 'Guerras' },
  clanDonateHdr: { ru: 'Пожертвования клану', en: 'Donate to the clan', uk: 'Пожертви клану', es: 'Donar al clan', tr: 'Klana bağış', pt: 'Doar ao clã' },
  clanDonateNote: { ru: 'Только так растёт уровень клана. До {n} раз в сутки (МСК).', en: 'The only way the clan levels up. Up to {n} times a day (MSK).', uk: 'Лише так росте рівень клану. До {n} разів на добу (МСК).', es: 'La única forma de subir el nivel del clan. Hasta {n} veces al día (MSK).', tr: 'Klan seviyesi yalnızca böyle artar. Günde en fazla {n} kez (MSK).', pt: 'É a única forma de o clã subir de nível. Até {n} vezes por dia (MSK).' },
  clanDonateNormal: { ru: 'Обычное', en: 'Regular', uk: 'Звичайне', es: 'Normal', tr: 'Normal', pt: 'Normal' },
  clanDonateBig: { ru: 'Большое', en: 'Large', uk: 'Велике', es: 'Grande', tr: 'Büyük', pt: 'Grande' },
  clanDonateShardsFmt: { ru: '{n} осколков каждого вида', en: '{n} of every shard kind', uk: '{n} осколків кожного виду', es: '{n} de cada tipo de fragmento', tr: 'her parça türünden {n}', pt: '{n} de cada tipo de fragmento' },
  clanDonatePtsFmt: { ru: '+{n} очков клана', en: '+{n} clan points', uk: '+{n} очок клану', es: '+{n} puntos de clan', tr: '+{n} klan puanı', pt: '+{n} pontos de clã' },
  clanDonateLeftFmt: { ru: 'сегодня {u}/{m}', en: 'today {u}/{m}', uk: 'сьогодні {u}/{m}', es: 'hoy {u}/{m}', tr: 'bugün {u}/{m}', pt: 'hoje {u}/{m}' },
  clanDonateBtn: { ru: 'Пожертвовать', en: 'Donate', uk: 'Пожертвувати', es: 'Donar', tr: 'Bağışla', pt: 'Doar' },
  clanDonateWaitFmt: { ru: 'Жертвовать можно через {h} ч после вступления — осталось {left} ч', en: 'You can donate {h} h after joining — {left} h left', uk: 'Жертвувати можна через {h} год після вступу — лишилось {left} год', es: 'Puedes donar {h} h después de unirte — faltan {left} h', tr: 'Katıldıktan {h} saat sonra bağış yapabilirsin — {left} saat kaldı', pt: 'Pode doar {h} h após entrar — faltam {left} h' },
  clanDonateSoon: { ru: 'Пожертвования скоро появятся', en: 'Donations are coming soon', uk: 'Пожертви скоро зʼявляться', es: 'Las donaciones llegarán pronto', tr: 'Bağışlar yakında', pt: 'Doações em breve' },
  clanDonateAsk: { ru: 'Пожертвовать клану: {what}?', en: 'Donate to the clan: {what}?', uk: 'Пожертвувати клану: {what}?', es: '¿Donar al clan: {what}?', tr: 'Klana bağışla: {what}?', pt: 'Doar ao clã: {what}?' },
  clanActivityQtyFmt: { ru: '{n} Осколков', en: '{n} Shards', uk: '{n} Осколків', es: '{n} Fragmentos', tr: '{n} Parça', pt: '{n} Fragmentos' },
  clanApplicationsFmt: { ru: 'Заявки ({n})', en: 'Applications ({n})', uk: 'Заявки ({n})', es: 'Solicitudes ({n})', tr: 'Başvurular ({n})', pt: 'Solicitações ({n})' },
  clanApproveBtn:  { ru: 'Принять', en: 'Accept', uk: 'Прийняти', es: 'Aceptar', tr: 'Kabul Et', pt: 'Aceitar' },
  clanDeclineBtn:  { ru: 'Отказать', en: 'Decline', uk: 'Відхилити', es: 'Rechazar', tr: 'Reddet', pt: 'Recusar' },
  clanMembersByBmFmt: { ru: 'Участники ({n}) · по БМ', en: 'Members ({n}) · by BM', uk: 'Учасники ({n}) · за БМ', es: 'Miembros ({n}) · por PC', tr: 'Üyeler ({n}) · SG\'ye göre', pt: 'Membros ({n}) · por PC' },
  clanPerkGold:    { ru: 'Золото', en: 'Gold', uk: 'Золото', es: 'Oro', tr: 'Altın', pt: 'Ouro' },
  clanPerkXp:      { ru: 'Опыт', en: 'XP', uk: 'Досвід', es: 'XP', tr: 'Tecrübe', pt: 'XP' },
  clanPerkAspd:    { ru: 'Скорость атаки', en: 'Attack speed', uk: 'Швидкість атаки', es: 'Velocidad de ataque', tr: 'Saldırı hızı', pt: 'Velocidade de ataque' },
  clanPerkCrit:    { ru: 'Сила крита', en: 'Crit power', uk: 'Сила криту', es: 'Poder crítico', tr: 'Kritik gücü', pt: 'Poder crítico' },
  clanPerkAtk:     { ru: 'Атака', en: 'Attack', uk: 'Атака', es: 'Ataque', tr: 'Saldırı', pt: 'Ataque' },
  clanPerksHdr:    { ru: 'Бонусы клана по уровням', en: 'Clan Bonuses by Level', uk: 'Бонуси клану за рівнями', es: 'Bonos del Clan por Nivel', tr: 'Seviyeye Göre Klan Bonusları', pt: 'Bônus do Clã por Nível' },
  clanConfirmLeave:{ ru: 'Покинуть клан?', en: 'Leave the clan?', uk: 'Покинути клан?', es: '¿Abandonar el clan?', tr: 'Klandan ayrılınsın mı?', pt: 'Sair do clã?' },
  clanConfirmDisband: { ru: 'Расформировать клан? Это нельзя отменить.', en: 'Disband the clan? This cannot be undone.', uk: 'Розпустити клан? Це неможливо скасувати.', es: '¿Disolver el clan? Esto no se puede deshacer.', tr: 'Klan feshedilsin mi? Bu geri alınamaz.', pt: 'Dissolver o clã? Isso não pode ser desfeito.' },
  clanLevelUpToast:{ ru: 'Клан уровень {lvl}!', en: 'Clan level {lvl}!', uk: 'Рівень клану {lvl}!', es: '¡Nivel de clan {lvl}!', tr: 'Klan seviyesi {lvl}!', pt: 'Nível do clã {lvl}!' },

  // ── Обучение новичка (js/tutorial.js) ──
  tutTitle:     { ru: 'Обучение {n}/{total}', en: 'Tutorial {n}/{total}', uk: 'Навчання {n}/{total}', es: 'Tutorial {n}/{total}', tr: 'Eğitim {n}/{total}', pt: 'Tutorial {n}/{total}' },
  tutAckBtn:    { ru: 'Понятно', en: 'Got it', uk: 'Зрозуміло', es: 'Entendido', tr: 'Anladım', pt: 'Entendi' },
  tutFinishBtn: { ru: 'В бой!', en: 'To battle!', uk: 'До бою!', es: '¡A la batalla!', tr: 'Savaşa!', pt: 'À batalha!' },
  tutSkipBtn:   { ru: 'Пропустить', en: 'Skip', uk: 'Пропустити', es: 'Saltar', tr: 'Atla', pt: 'Pular' },
  tutSkipAsk:   { ru: 'Пропустить обучение? Вернуть его можно в Профиле.', en: 'Skip the tutorial? You can restart it from the Profile.', uk: 'Пропустити навчання? Повернути його можна в Профілі.', es: '¿Saltar el tutorial? Puedes reiniciarlo desde el Perfil.', tr: 'Eğitim atlansın mı? Profil sekmesinden yeniden başlatabilirsin.', pt: 'Pular o tutorial? Você pode reiniciá-lo no Perfil.' },
  tutSkipYes:   { ru: 'Пропустить', en: 'Skip', uk: 'Пропустити', es: 'Saltar', tr: 'Atla', pt: 'Pular' },
  tutSkipNo:    { ru: 'Продолжить', en: 'Keep going', uk: 'Продовжити', es: 'Continuar', tr: 'Devam et', pt: 'Continuar' },
  tutGoTab:     { ru: '👇 Открой вкладку «{tab}» внизу', en: '👇 Open the "{tab}" tab below', uk: '👇 Відкрий вкладку «{tab}» внизу', es: '👇 Abre la pestaña «{tab}» abajo', tr: '👇 Aşağıdan "{tab}" sekmesini aç', pt: '👇 Abra a aba «{tab}» abaixo' },
  tutRestartBtn:{ ru: '📜 Пройти обучение заново', en: '📜 Restart the tutorial', uk: '📜 Пройти навчання знову', es: '📜 Repetir el tutorial', tr: '📜 Eğitimi yeniden başlat', pt: '📜 Refazer o tutorial' },

  tut_lang_t:   { ru: 'Выбери язык', en: 'Choose your language', uk: 'Обери мову', es: 'Elige tu idioma', tr: 'Dilini seç', pt: 'Escolha seu idioma' },
  tut_lang_d:   { ru: 'Язык игры меняется в «Профиль» → «Язык». Если всё устраивает — жми «Понятно».', en: 'The game language is in Profile → Language. Happy with it? Tap "Got it".', uk: 'Мова гри змінюється в «Профіль» → «Мова». Якщо все влаштовує — тисни «Зрозуміло».', es: 'El idioma se cambia en Perfil → Idioma. ¿Todo bien? Pulsa «Entendido».', tr: 'Oyun dili Profil → Dil bölümünden değişir. Memnunsan "Anladım"a dokun.', pt: 'O idioma fica em Perfil → Idioma. Tudo certo? Toque em «Entendi».' },
  tut_move_t:   { ru: 'Пройдись', en: 'Take a walk', uk: 'Пройдися', es: 'Da un paseo', tr: 'Biraz yürü', pt: 'Dê uma volta' },
  tut_move_d:   { ru: 'Зажми джойстик слева внизу и веди палец — герой пойдёт следом.', en: 'Hold the joystick in the bottom-left and slide your finger — your hero follows.', uk: 'Затисни джойстик зліва внизу і веди палець — герой піде слідом.', es: 'Mantén el joystick de abajo a la izquierda y desliza el dedo: tu héroe te sigue.', tr: 'Sol alttaki joystick\'e basılı tut ve parmağını kaydır — kahramanın takip eder.', pt: 'Segure o joystick no canto inferior esquerdo e deslize o dedo — seu herói segue.' },
  tut_portal_t: { ru: 'Иди к телепорту', en: 'Go to the teleport', uk: 'Йди до телепорту', es: 'Ve al teletransporte', tr: 'Işınlayıcıya git', pt: 'Vá ao teleporte' },
  tut_portal_d: { ru: 'Встань на светящийся круг «Телепорт» и выбери «1 уровень» — там первые монстры. Остальные зоны откроются с уровнем.', en: 'Step onto the glowing "Teleport" circle and pick "Level 1" — the first monsters are there. Other zones unlock as you level up.', uk: 'Стань на коло «Телепорт», що світиться, і обери «1 рівень» — там перші монстри. Інші зони відкриються з рівнем.', es: 'Pisa el círculo brillante «Teletransporte» y elige «Nivel 1»: allí están los primeros monstruos. Las demás zonas se abren al subir de nivel.', tr: 'Parlayan "Işınlayıcı" dairesine bas ve "Seviye 1"i seç — ilk canavarlar orada. Diğer bölgeler seviye atladıkça açılır.', pt: 'Pise no círculo brilhante «Teleporte» e escolha «Nível 1» — os primeiros monstros estão lá. As outras zonas abrem conforme você sobe de nível.' },
  tut_kill_t:   { ru: 'Победи монстров', en: 'Defeat monsters', uk: 'Перемож монстрів', es: 'Derrota monstruos', tr: 'Canavarları yen', pt: 'Derrote monstros' },
  tut_kill_d:   { ru: 'Жми большую кнопку с мечом — герой сам подбежит к ближайшему монстру и ударит. За монстров дают опыт, золото и вещи.', en: 'Tap the big sword button — your hero runs to the nearest monster and strikes. Monsters give XP, gold and items.', uk: 'Тисни велику кнопку з мечем — герой сам підбіжить до найближчого монстра і вдарить. За монстрів дають досвід, золото і речі.', es: 'Pulsa el gran botón de la espada: tu héroe corre hacia el monstruo más cercano y ataca. Los monstruos dan XP, oro y objetos.', tr: 'Büyük kılıç tuşuna dokun — kahramanın en yakın canavara koşup vurur. Canavarlar tecrübe, altın ve eşya verir.', pt: 'Toque no grande botão da espada — seu herói corre até o monstro mais próximo e ataca. Monstros dão XP, ouro e itens.' },
  tut_potion_t: { ru: 'Лечись зельем', en: 'Heal with a potion', uk: 'Лікуйся зіллям', es: 'Cúrate con una poción', tr: 'İksirle iyileş', pt: 'Cure-se com uma poção' },
  tut_potion_d: { ru: 'Когда здоровье проседает, жми кнопку с зельем над атакой. Цифра на ней — сколько зелий осталось.', en: 'When your health drops, tap the potion button above the attack. The number on it is how many you have left.', uk: 'Коли здоров\'я просідає, тисни кнопку із зіллям над атакою. Цифра на ній — скільки зілля лишилось.', es: 'Cuando tu salud baje, pulsa el botón de la poción sobre el ataque. El número indica cuántas te quedan.', tr: 'Canın azaldığında saldırının üstündeki iksir tuşuna dokun. Üstündeki sayı kalan iksir sayısıdır.', pt: 'Quando a vida cair, toque no botão da poção acima do ataque. O número nele mostra quantas restam.' },
  tut_quests_t: { ru: 'Загляни в квесты', en: 'Check your quests', uk: 'Зазирни в квести', es: 'Revisa tus misiones', tr: 'Görevlerine bak', pt: 'Veja suas missões' },
  tut_quests_d: { ru: 'Во вкладке «Квесты» — задания с наградами. Выполняй их по ходу игры и забирай награду.', en: 'The Quests tab has tasks with rewards. Complete them as you play and claim the reward.', uk: 'У вкладці «Квести» — завдання з нагородами. Виконуй їх по ходу гри та забирай нагороду.', es: 'La pestaña Misiones tiene tareas con recompensas. Complétalas mientras juegas y reclama el premio.', tr: 'Görevler sekmesinde ödüllü görevler var. Oynarken tamamla ve ödülünü al.', pt: 'A aba Missões tem tarefas com recompensas. Complete-as enquanto joga e pegue a recompensa.' },
  tut_upgrade_t:{ ru: 'Улучши характеристики', en: 'Upgrade your stats', uk: 'Покращ характеристики', es: 'Mejora tus atributos', tr: 'Özelliklerini geliştir', pt: 'Melhore seus atributos' },
  tut_upgrade_d:{ ru: '«Персонаж» → «Улучшения»: качай атаку, защиту, здоровье и другое за золото и очки навыка — очки дают за каждый уровень.', en: 'Character → Upgrades: raise attack, defense, health and more with gold and skill points — you get points every level.', uk: '«Персонаж» → «Покращення»: качай атаку, захист, здоров\'я та інше за золото й очки навички — очки дають за кожен рівень.', es: 'Personaje → Mejoras: sube ataque, defensa, salud y más con oro y puntos de habilidad; ganas puntos en cada nivel.', tr: 'Karakter → Geliştirmeler: altın ve yetenek puanıyla saldırı, savunma, can ve dahasını yükselt — her seviyede puan kazanırsın.', pt: 'Personagem → Melhorias: aumente ataque, defesa, vida e mais com ouro e pontos de habilidade — você ganha pontos a cada nível.' },
  tut_equip_t:  { ru: 'Надень снаряжение', en: 'Equip gear', uk: 'Одягни спорядження', es: 'Equipa tu equipo', tr: 'Ekipman kuşan', pt: 'Equipe itens' },
  tut_equip_d:  { ru: '«Персонаж» → «Инвентарь»: нажми на вещь, которая выпала с монстра, и надень её. Нет вещей — жми «Понятно».', en: 'Character → Inventory: tap an item a monster dropped and equip it. No items yet? Tap "Got it".', uk: '«Персонаж» → «Інвентар»: натисни на річ, що випала з монстра, і одягни її. Немає речей — тисни «Зрозуміло».', es: 'Personaje → Inventario: toca un objeto que soltó un monstruo y equípalo. ¿Sin objetos? Pulsa «Entendido».', tr: 'Karakter → Envanter: canavardan düşen bir eşyaya dokun ve kuşan. Eşyan yoksa "Anladım"a dokun.', pt: 'Personagem → Inventário: toque num item que um monstro deixou e equipe. Sem itens? Toque em «Entendi».' },
  tut_skill_t:  { ru: 'Изучи навык', en: 'Learn a skill', uk: 'Вивчи навичку', es: 'Aprende una habilidad', tr: 'Bir yetenek öğren', pt: 'Aprenda uma habilidade' },
  tut_skill_d:  { ru: 'С монстров падают книги навыков. «Персонаж» → «Навыки»: изучи навык книгой — он появится на кнопке рядом с атакой. Книги нет — жми «Понятно».', en: 'Monsters drop skill books. Character → Skills: learn a skill with a book — it appears on a button next to the attack. No book yet? Tap "Got it".', uk: 'З монстрів падають книги навичок. «Персонаж» → «Навички»: вивчи навичку книгою — вона з\'явиться на кнопці біля атаки. Книги немає — тисни «Зрозуміло».', es: 'Los monstruos sueltan libros de habilidad. Personaje → Habilidades: aprende una con un libro y aparecerá en un botón junto al ataque. ¿Sin libro? Pulsa «Entendido».', tr: 'Canavarlar yetenek kitabı düşürür. Karakter → Yetenekler: kitapla bir yetenek öğren — saldırının yanındaki tuşta belirir. Kitabın yoksa "Anladım"a dokun.', pt: 'Monstros deixam livros de habilidade. Personagem → Habilidades: aprenda uma com um livro — ela aparece num botão ao lado do ataque. Sem livro? Toque em «Entendi».' },
  tut_level_t:  { ru: 'Дойди до 10 уровня', en: 'Reach level 10', uk: 'Дійди до 10 рівня', es: 'Llega al nivel 10', tr: '10. seviyeye ulaş', pt: 'Chegue ao nível 10' },
  tut_level_d:  { ru: 'Бей монстров и улучшайся. С уровнем открываются новые телепорты (20, 40, 60) и Фарм зона — там монстры сильнее, а награды больше.', en: 'Fight monsters and upgrade. Levels unlock new teleports (20, 40, 60) and the Farm Zone — tougher monsters, bigger rewards.', uk: 'Бий монстрів і покращуйся. З рівнем відкриваються нові телепорти (20, 40, 60) і Ферм-зона — там монстри сильніші, а нагороди більші.', es: 'Lucha y mejora. Al subir de nivel se abren nuevos teletransportes (20, 40, 60) y la Zona de Farmeo: monstruos más duros, mejores premios.', tr: 'Canavar kes ve gelişmeye devam et. Seviyeler yeni ışınlayıcıları (20, 40, 60) ve Farm Bölgesini açar — daha zor canavarlar, daha büyük ödüller.', pt: 'Lute e evolua. Os níveis abrem novos teleportes (20, 40, 60) e a Zona de Farm — monstros mais fortes, recompensas maiores.' },
  tut_final_t:  { ru: 'Обучение пройдено! 🎉', en: 'Tutorial complete! 🎉', uk: 'Навчання пройдено! 🎉', es: '¡Tutorial completado! 🎉', tr: 'Eğitim tamamlandı! 🎉', pt: 'Tutorial concluído! 🎉' },
  tut_final_d:  { ru: 'Дальше — кланы, PvP, подземелья и рынок. Загляни в «Меню» справа вверху. Удачи, герой!', en: 'Next up: clans, PvP, dungeons and the market. Check the "Menu" in the top right. Good luck, hero!', uk: 'Далі — клани, PvP, підземелля і ринок. Зазирни в «Меню» праворуч угорі. Удачі, герою!', es: 'Lo siguiente: clanes, PvP, mazmorras y el mercado. Mira el «Menú» arriba a la derecha. ¡Suerte, héroe!', tr: 'Sırada klanlar, PvP, zindanlar ve pazar var. Sağ üstteki "Menü"ye göz at. Bol şans, kahraman!', pt: 'A seguir: clãs, PvP, masmorras e o mercado. Veja o «Menu» no canto superior direito. Boa sorte, herói!' },
};

// ── In-world HUD/canvas text ──
Object.assign(I18N_UI, {
  pvpOffToast:     { ru: 'ПК режим выключен', en: 'PvP mode off', uk: 'PvP режим вимкнено', es: 'Modo PvP desactivado', tr: 'PvP modu kapalı', pt: 'Modo PvP desativado' },
  safeZoneLbl:     { ru: '🛡 Безопасная зона · реген HP', en: '🛡 Safe Zone · HP regen', uk: '🛡 Безпечна зона · реген HP', es: '🛡 Zona Segura · regen. HP', tr: '🛡 Güvenli Bölge · HP yenilenme', pt: '🛡 Zona Segura · regen. HP' },
  armLeft:  { ru: 'левый',   en: 'left',   uk: 'лівий',    es: 'izquierdo', tr: 'sol',   pt: 'esquerdo' },
  armTop:   { ru: 'верхний', en: 'top',    uk: 'верхній',  es: 'superior',  tr: 'üst',    pt: 'superior' },
  armBottom:{ ru: 'нижний',  en: 'bottom', uk: 'нижній',   es: 'inferior',  tr: 'alt',    pt: 'inferior' },
  armRight: { ru: 'правый',  en: 'right',  uk: 'правий',   es: 'derecho',   tr: 'sağ',    pt: 'direito' },
  corridorSuffix: { ru: 'коридор', en: 'corridor', uk: 'коридор', es: 'corredor', tr: 'koridor', pt: 'corredor' },
  updateReloading: { ru: 'Обновление — перезаходим…', en: 'Update — reconnecting…', uk: 'Оновлення — перезаходимо…', es: 'Actualización — reconectando…', tr: 'Güncelleme — yeniden bağlanılıyor…', pt: 'Atualização — reconectando…' },
  levelAbbrev: { ru: 'Ур.', en: 'Lv.', uk: 'Рів.', es: 'Niv.', tr: 'Sv.', pt: 'Nív.' },
  lockedNeedLevel: { ru: '🔒 Нужен {n} уровень', en: '🔒 Level {n} required', uk: '🔒 Потрібен {n} рівень', es: '🔒 Se requiere nivel {n}', tr: '🔒 Seviye {n} gerekli', pt: '🔒 Necessário nível {n}' },
  centralHall:   { ru: 'Город', en: 'Town', uk: 'Місто', es: 'Ciudad', tr: 'Şehir', pt: 'Cidade' },
  hallShort:     { ru: 'Город', en: 'Town', uk: 'Місто', es: 'Ciudad', tr: 'Şehir', pt: 'Cidade' },
  // Сезонное крыло Фарм-зоны — ещё 4 комнаты за падом, вход только с сезонным
  // билетом (см. _seasonPad, js/game.js).
  lockedNeedTicket: { ru: '🔒 Нужен сезонный билет', en: '🔒 Season ticket required', uk: '🔒 Потрібен сезонний квиток', es: '🔒 Se requiere pase de temporada', tr: '🔒 Sezon bileti gerekli', pt: '🔒 Necessário passe de temporada' },
  lockedWrongClass: { ru: '🔒 Не ваш класс', en: '🔒 Not your class', uk: '🔒 Не ваш клас', es: '🔒 No es tu clase', tr: '🔒 Senin sınıfın değil', pt: '🔒 Não é a sua classe' },
  farmSeasonShort: { ru: 'Сезон', en: 'Season', uk: 'Сезон', es: 'Temp.', tr: 'Sezon', pt: 'Temp.' },
  farmHighShort:   { ru: 'Ферма 2', en: 'Farm 2', uk: 'Ферма 2', es: 'Granja 2', tr: 'Farm 2', pt: 'Fazenda 2' },
  farmZoneShort:   { ru: 'Ферма', en: 'Farm', uk: 'Ферма', es: 'Granja', tr: 'Farm', pt: 'Fazenda' },
  enteredCorridorToast: { ru: 'Вы вошли в {arm} коридор', en: 'You entered the {arm} corridor', uk: 'Ви увійшли в {arm} коридор', es: 'Entraste al corredor {arm}', tr: '{arm} koridora girdin', pt: 'Você entrou no corredor {arm}' },
  deathGoldLbl:  { ru: 'золота', en: 'gold', uk: 'золота', es: 'de oro', tr: 'altın', pt: 'de ouro' },
  deathKillsLbl: { ru: 'убийств', en: 'kills', uk: 'вбивств', es: 'muertes', tr: 'öldürme', pt: 'mortes' },
  deathXpPenalty:{ ru: '−50% XP (5 мин)', en: '−50% XP (5 min)', uk: '−50% XP (5 хв)', es: '−50% XP (5 min)', tr: '−%50 XP (5 dk)', pt: '−50% XP (5 min)' },

  // ── Network toasts ──
  noServerConn:  { ru: 'Нет соединения с сервером', en: 'No connection to the server', uk: "Немає з'єднання з сервером", es: 'Sin conexión con el servidor', tr: 'Sunucuya bağlantı yok', pt: 'Sem conexão com o servidor' },
  loggedInElsewhere: { ru: 'Вы вошли с другого устройства', en: 'You logged in from another device', uk: 'Ви увійшли з іншого пристрою', es: 'Iniciaste sesión desde otro dispositivo', tr: 'Başka bir cihazdan giriş yaptın', pt: 'Você entrou de outro dispositivo' },
  faithShieldToast: { ru: '🛡 Щит веры!', en: '🛡 Shield of Faith!', uk: '🛡 Щит віри!', es: '🛡 ¡Escudo de Fe!', tr: '🛡 İnanç Kalkanı!', pt: '🛡 Escudo da Fé!' },
  stunToast:     { ru: 'СТАН!', en: 'STUN!', uk: 'ОГЛУШЕННЯ!', es: '¡ATURDIDO!', tr: 'SERSEMLETME!', pt: 'ATORDOADO!' },
  slowToast:     { ru: 'ЗАМЕДЛЕНИЕ!', en: 'SLOW!', uk: 'УПОВІЛЬНЕННЯ!', es: '¡RALENTIZADO!', tr: 'YAVAŞLATMA!', pt: 'LENTIDÃO!' },
  safeStoneLbl:  { ru: 'Безоп. камень', en: 'Safe Stone', uk: 'Безпечний камінь', es: 'Piedra Segura', tr: 'Güvenli Taş', pt: 'Pedra Segura' },
  enchantStoneLbl: { ru: 'Камень заточки', en: 'Enchant Stone', uk: 'Камінь гартування', es: 'Piedra de Encantamiento', tr: 'Büyü Taşı', pt: 'Pedra de Encantamento' },
  partyCountToast: { ru: 'Пати: {n} чел.', en: 'Party: {n}', uk: 'Паті: {n}', es: 'Grupo: {n}', tr: 'Grup: {n}', pt: 'Grupo: {n}' },
  leftPartyToast: { ru: '{name} покинул пати', en: '{name} left the party', uk: '{name} покинув паті', es: '{name} abandonó el grupo', tr: '{name} gruptan ayrıldı', pt: '{name} saiu do grupo' },
  partyDeclinedToast: { ru: '{name} отклонил(а) приглашение', en: '{name} declined the invite', uk: '{name} відхилив(ла) запрошення', es: '{name} rechazó la invitación', tr: '{name} daveti reddetti', pt: '{name} recusou o convite' },
  allyPrayerToast: { ru: 'Молитва союзника!', en: "Ally's Prayer!", uk: 'Молитва союзника!', es: '¡Oración del Aliado!', tr: 'Müttefik Duası!', pt: 'Oração do Aliado!' },
  adminGiftToast: { ru: '🎁 Подарок от админа!', en: '🎁 Gift from admin!', uk: '🎁 Подарунок від адміна!', es: '🎁 ¡Regalo del admin!', tr: '🎁 Yöneticiden hediye!', pt: '🎁 Presente do admin!' },
  lvlNTeleport: { ru: '{n} уровень', en: 'Level {n}', uk: '{n} рівень', es: 'Nivel {n}', tr: 'Seviye {n}', pt: 'Nível {n}' },
});

// ── Inventory / profile / skills / map panels (js/ui.js dynamic HTML) ──
Object.assign(I18N_UI, {
  charLevelFmt: { ru: 'Уровень {lvl}', en: 'Level {lvl}', uk: 'Рівень {lvl}', es: 'Nivel {lvl}', tr: 'Seviye {lvl}', pt: 'Nível {lvl}' },
  bmAbbrev:     { ru: 'БМ', en: 'BM', uk: 'БМ', es: 'PC', tr: 'SG', pt: 'PC' },
  gearSetTitle:    { ru: 'Заточенный сет', en: 'Enhanced set', uk: 'Заточений сет', es: 'Set mejorado', tr: 'Güçlü set', pt: 'Set aprimorado' },
  gearSetAtkSpeed: { ru: 'скор. атаки', en: 'atk. speed', uk: 'швид. атаки', es: 'vel. ataque', tr: 'saldırı hızı', pt: 'vel. ataque' },
  gearSetNeedAll:  { ru: 'Надень все 6 вещей этой редкости — {n}/6', en: 'Wear all 6 items of this rarity — {n}/6', uk: 'Вдягни всі 6 речей цієї рідкості — {n}/6', es: 'Equipa los 6 objetos de esta rareza — {n}/6', tr: 'Bu nadirlikteki 6 eşyanın hepsini kuşan — {n}/6', pt: 'Equipe os 6 itens desta raridade — {n}/6' },
  gearSetNeedEnh:  { ru: 'Сет собран. Заточи все вещи до +{e}', en: 'Set complete. Enhance every item to +{e}', uk: 'Сет зібрано. Заточи всі речі до +{e}', es: 'Set completo. Mejora todo a +{e}', tr: 'Set tamam. Tüm eşyaları +{e} yap', pt: 'Set completo. Aprimore tudo para +{e}' },
  gearSetActive:   { ru: 'Активно: +{pct}% к скорости атаки', en: 'Active: +{pct}% attack speed', uk: 'Активно: +{pct}% до швидкості атаки', es: 'Activo: +{pct}% vel. de ataque', tr: 'Aktif: +%{pct} saldırı hızı', pt: 'Ativo: +{pct}% vel. de ataque' },
  buffCountSuffix: { ru: 'бафф', en: 'buff', uk: 'бафф', es: 'buff', tr: 'buff', pt: 'buff' },
  offLbl: { ru: 'ВЫКЛ', en: 'OFF', uk: 'ВИМК', es: 'APAG', tr: 'KAPALI', pt: 'DESL' },
  onLbl: { ru: 'ВКЛ', en: 'ON', uk: 'УВІМК', es: 'ENC', tr: 'AÇIK', pt: 'LIG' },
  autoLbl: { ru: 'Авто', en: 'Auto', uk: 'Авто', es: 'Auto', tr: 'Oto', pt: 'Auto' },
  autoBuffHint: { ru: 'Авто-повтор: зелье пьётся заново само, как только действие закончится (если оно есть в сумке)', en: 'Auto-repeat: the potion is re-drunk automatically the moment it wears off (if you still have one)', uk: 'Авто-повтор: зілля випивається знову само, щойно дія закінчиться (якщо воно є в сумці)', es: 'Auto-repetición: la poción se vuelve a beber sola en cuanto se agota (si aún tienes una)', tr: 'Oto-tekrar: iksir etkisi bitince (envanterinde varsa) kendiliğinden yeniden içilir', pt: 'Auto-repetição: a poção é bebida de novo sozinha assim que o efeito acaba (se você ainda tiver uma)' },
  potCooldownFmt: { ru: 'HP+{hp} · откат {s}с', en: 'HP+{hp} · {s}s cooldown', uk: 'HP+{hp} · відкат {s}с', es: 'HP+{hp} · reutil. {s}s', tr: 'HP+{hp} · {s}sn bekleme', pt: 'HP+{hp} · recarga {s}s' },
  inHudBadge: { ru: '✓ В HUD', en: '✓ In HUD', uk: '✓ У HUD', es: '✓ En HUD', tr: '✓ HUD\'da', pt: '✓ No HUD' },
  autoUseHint: { ru: 'Авто-использование при HP &lt;', en: 'Auto-use when HP &lt;', uk: 'Авто-використання при HP &lt;', es: 'Uso automático cuando HP &lt;', tr: 'HP &lt; olduğunda otomatik kullan', pt: 'Uso automático quando HP &lt;' },
  autoBuffsHdr: { ru: 'Автоприём зелий усиления', en: 'Auto-use buff potions', uk: 'Автоприйом зілля посилення', es: 'Uso automático de pociones de mejora', tr: 'Güçlendirme iksirlerini otomatik kullan', pt: 'Uso automático de poções de reforço' },
  useBtn: { ru: 'Использовать', en: 'Use', uk: 'Використати', es: 'Usar', tr: 'Kullan', pt: 'Usar' },
  xpFmt: { ru: 'Опыт: {xp} / {xpNext}', en: 'XP: {xp} / {xpNext}', uk: 'Досвід: {xp} / {xpNext}', es: 'XP: {xp} / {xpNext}', tr: 'Tecrübe: {xp} / {xpNext}', pt: 'XP: {xp} / {xpNext}' },
  statDef: { ru: 'Защита', en: 'Defense', uk: 'Захист', es: 'Defensa', tr: 'Savunma', pt: 'Defesa' },
  statAtkSpeedAbbrev: { ru: 'Скор. ат.', en: 'Atk. spd.', uk: 'Швид. ат.', es: 'Vel. atq.', tr: 'Sld. hızı', pt: 'Vel. atq.' },
  statCritChance: { ru: 'Крит шанс', en: 'Crit chance', uk: 'Шанс криту', es: 'Prob. crítico', tr: 'Kritik şansı', pt: 'Chance crítico' },
  statCritPower: { ru: 'Крит сила', en: 'Crit power', uk: 'Сила криту', es: 'Poder crítico', tr: 'Kritik gücü', pt: 'Poder crítico' },
  statHpRegen: { ru: 'HP реген', en: 'HP regen', uk: 'HP реген', es: 'Regen HP', tr: 'HP yenilenme', pt: 'Regen HP' },
  statHpPctLbl: { ru: 'HP %', en: 'HP %', uk: 'HP %', es: 'HP %', tr: 'HP %', pt: 'HP %' },
  statAtkPctLbl: { ru: 'Атака %', en: 'Attack %', uk: 'Атака %', es: 'Ataque %', tr: 'Saldırı %', pt: 'Ataque %' },
  statXpPctLbl: { ru: 'Опыт %', en: 'XP %', uk: 'Досвід %', es: 'XP %', tr: 'Tecrübe %', pt: 'XP %' },
  statDropPctLbl: { ru: 'Дроп %', en: 'Drop %', uk: 'Дроп %', es: 'Drop %', tr: 'Düşüş %', pt: 'Drop %' },
  peerEquipHdr: { ru: 'Экипировка', en: 'Equipment', uk: 'Екіпіровка', es: 'Equipo', tr: 'Ekipman', pt: 'Equipamento' },
  skillPointsFmt: { ru: 'Очки навыка: {n}', en: 'Skill points: {n}', uk: 'Очки навички: {n}', es: 'Puntos de habilidad: {n}', tr: 'Yetenek puanı: {n}', pt: 'Pontos de habilidade: {n}' },
  notEnoughSkillPoints: { ru: 'Мало очков навыка!', en: 'Not enough skill points!', uk: 'Мало очок навички!', es: '¡Puntos de habilidad insuficientes!', tr: 'Yeterli yetenek puanı yok!', pt: 'Pontos de habilidade insuficientes!' },
  yesBtn: { ru: 'Да', en: 'Yes', uk: 'Так', es: 'Sí', tr: 'Evet', pt: 'Sim' },
  giveBtn: { ru: 'Выдать', en: 'Give', uk: 'Видати', es: 'Dar', tr: 'Ver', pt: 'Dar' },
  clanStorageGiveWhoPick: { ru: 'Кому выдать «{name}»?', en: 'Who gets "{name}"?', uk: 'Кому видати «{name}»?', es: '¿A quién dar «{name}»?', tr: '"{name}" kime verilsin?', pt: 'Para quem dar «{name}»?' },
  clanTreasuryGiveWho: { ru: 'Кому выдать Liberty из казны?', en: 'Who gets Liberty from the treasury?', uk: 'Кому видати Liberty з казни?', es: '¿A quién dar Liberty del tesoro?', tr: 'Hazineden Liberty kime verilsin?', pt: 'Para quem dar Liberty do tesouro?' },
  cancelBtn: { ru: 'Отмена', en: 'Cancel', uk: 'Скасувати', es: 'Cancelar', tr: 'İptal', pt: 'Cancelar' },
  craftNeedLiberty: { ru: 'Нужно {n} Liberty', en: 'Need {n} Liberty', uk: 'Потрібно {n} Liberty', es: 'Se necesitan {n} Liberty', tr: '{n} Liberty gerekli', pt: 'Precisa de {n} Liberty' },
  upgResetBtn: { ru: 'Сбросить улучшения', en: 'Reset upgrades', uk: 'Скинути покращення', es: 'Restablecer mejoras', tr: 'Geliştirmeleri sıfırla', pt: 'Redefinir melhorias' },
  upgResetHint: { ru: 'Вернётся очков навыка: {n}', en: 'Skill points returned: {n}', uk: 'Повернеться очок навички: {n}', es: 'Puntos de habilidad devueltos: {n}', tr: 'İade edilecek yetenek puanı: {n}', pt: 'Pontos de habilidade devolvidos: {n}' },
  upgResetNothing: { ru: 'Улучшений пока нет', en: 'No upgrades yet', uk: 'Покращень поки немає', es: 'Aún no hay mejoras', tr: 'Henüz geliştirme yok', pt: 'Ainda sem melhorias' },
  upgResetTitle: { ru: 'Сброс улучшений', en: 'Reset upgrades', uk: 'Скидання покращень', es: 'Restablecer mejoras', tr: 'Geliştirmeleri sıfırla', pt: 'Redefinir melhorias' },
  upgResetConfirm: { ru: 'Все улучшения обнулятся, а {n} очк. навыка вернутся. Спишется {cost} Liberty. Потраченное золото не возвращается.', en: 'All upgrades go to zero and {n} skill points come back. {cost} Liberty will be charged. Gold spent on them is not refunded.', uk: 'Усі покращення обнуляться, а {n} очок навички повернуться. Спишеться {cost} Liberty. Витрачене золото не повертається.', es: 'Todas las mejoras se ponen a cero y se devuelven {n} puntos de habilidad. Se cobrarán {cost} Liberty. El oro gastado no se reembolsa.', tr: 'Tüm geliştirmeler sıfırlanır ve {n} yetenek puanı geri gelir. {cost} Liberty düşülecek. Harcanan altın iade edilmez.', pt: 'Todas as melhorias vão a zero e {n} pontos de habilidade voltam. Serão cobrados {cost} Liberty. O ouro gasto não é reembolsado.' },
  upgResetGo: { ru: 'Сбросить', en: 'Reset', uk: 'Скинути', es: 'Restablecer', tr: 'Sıfırla', pt: 'Redefinir' },
  upgResetDone: { ru: 'Возвращено очков: {n}', en: '{n} points returned', uk: 'Повернуто очок: {n}', es: '{n} puntos devueltos', tr: '{n} puan iade edildi', pt: '{n} pontos devolvidos' },
  upgResetNeedFmt: { ru: 'Нужно {n} Liberty', en: 'Need {n} Liberty', uk: 'Потрібно {n} Liberty', es: 'Se necesitan {n} Liberty', tr: '{n} Liberty gerekli', pt: 'Precisa de {n} Liberty' },
  charStatsSubTab: { ru: 'Характеристики', en: 'Stats', uk: 'Характеристики', es: 'Estadísticas', tr: 'Statlar', pt: 'Atributos' },
  allBonusesSubTab: { ru: 'Все бонусы', en: 'All bonuses', uk: 'Усі бонуси', es: 'Todas las bonificaciones', tr: 'Tüm bonuslar', pt: 'Todos os bônus' },
  allBonusXpLbl: { ru: 'Опыт', en: 'Experience', uk: 'Досвід', es: 'Experiencia', tr: 'Tecrübe', pt: 'Experiência' },
  allBonusGoldLbl: { ru: 'Золото', en: 'Gold', uk: 'Золото', es: 'Oro', tr: 'Altın', pt: 'Ouro' },
  allBonusDropLbl: { ru: 'Доп. шанс дропа', en: 'Extra drop chance', uk: 'Дод. шанс дропу', es: 'Probabilidad extra de botín', tr: 'Ek eşya düşme şansı', pt: 'Chance extra de item' },
  allBonusNexumLbl: { ru: 'Шанс Liberty (фарм-зоны)', en: 'Liberty chance (farm zones)', uk: 'Шанс Liberty (ферм-зони)', es: 'Probabilidad de Liberty (zonas de farmeo)', tr: 'Liberty şansı (farm bölgeleri)', pt: 'Chance de Liberty (zonas de farm)' },
  allBonusNexumHint: { ru: 'Множитель к шансу, а не прибавка, и работает только в фарм-зонах и Сотрудничестве', en: 'A multiplier to the chance, not an addition, and only applies in the farm zones and Co-op', uk: 'Множник до шансу, а не прибавка, і працює лише у ферм-зонах та Співробітництві', es: 'Un multiplicador de la probabilidad, no una suma, y solo aplica en las zonas de farmeo y en Cooperación', tr: 'Şansa eklenen değil, çarpan bir bonustur ve yalnızca farm bölgelerinde ve İş Birliğinde geçerlidir', pt: 'Um multiplicador da chance, não uma soma, e só se aplica nas zonas de farm e na Cooperação' },
  allBonusFromVip: { ru: 'От VIP', en: 'From VIP', uk: 'Від VIP', es: 'De VIP', tr: 'VIP\'den', pt: 'De VIP' },
  allBonusFromClan: { ru: 'От клана', en: 'From clan', uk: 'Від клану', es: 'Del clan', tr: 'Klandan', pt: 'Do clã' },
  allBonusFromTicket: { ru: 'От сезонного билета', en: 'From season ticket', uk: 'Від сезонного квитка', es: 'Del pase de temporada', tr: 'Sezon biletinden', pt: 'Do passe de temporada' },
  allBonusFromGear: { ru: 'От снаряжения и рун', en: 'From gear and runes', uk: 'Від спорядження і рун', es: 'Del equipo y las runas', tr: 'Ekipman ve runlardan', pt: 'Do equipamento e runas' },
  empowerDesc: { ru: 'Даёт +15 очков навыка навсегда и НИЧЕГО не сбрасывает: уровень, опыт, статы и уже вложенные улучшения остаются как были. Доступно с 30 уровня, в Городе, и повторяется — цена растёт по мере того, сколько усилений уже пройдено.', en: 'Grants +15 skill points forever and resets NOTHING: your level, experience, stats and the upgrades you already invested all stay as they are. Available from level 30, in Town, and repeatable — the price grows with how many empowerments you have already done.', uk: 'Дає +15 очок навички назавжди і НІЧОГО не скидає: рівень, досвід, стати та вже вкладені покращення лишаються як були. Доступно з 30 рівня, у Місті, і повторюється — ціна зростає з кожним пройденим посиленням.', es: 'Otorga +15 puntos de habilidad para siempre y NO reinicia nada: tu nivel, experiencia, estadísticas y las mejoras ya invertidas se mantienen igual. Disponible desde el nivel 30, en la Ciudad, y repetible — el precio sube según cuántas potenciaciones ya hiciste.', tr: 'Kalıcı olarak +15 yetenek puanı verir ve HİÇBİR ŞEYİ sıfırlamaz: seviyen, deneyimin, statların ve zaten yatırdığın geliştirmeler olduğu gibi kalır. 30. seviyeden itibaren, Şehirde kullanılabilir ve tekrarlanabilir — fiyat, kaç güçlendirme yaptığına göre artar.', pt: 'Concede +15 pontos de habilidade para sempre e NÃO reinicia nada: seu nível, experiência, atributos e as melhorias já investidas permanecem como estão. Disponível a partir do nível 30, na Cidade, e repetível — o preço cresce conforme quantas potencializações você já fez.' },
  empowerLevelReqFmt: { ru: 'Уровень {cur} / {lvl} для усиления', en: 'Level {cur} / {lvl} to empower', uk: 'Рівень {cur} / {lvl} для посилення', es: 'Nivel {cur} / {lvl} para potenciar', tr: 'Güçlendirme için seviye {cur} / {lvl}', pt: 'Nível {cur} / {lvl} para potencializar' },
  empowerNeedHubLbl: { ru: 'Усиление доступно только в Городе', en: 'Empowerment is only available in Town', uk: 'Посилення доступне лише в Місті', es: 'La potenciación solo está disponible en la Ciudad', tr: 'Güçlendirme sadece Şehirde kullanılabilir', pt: 'A potencialização só está disponível na Cidade' },
  empowerBtn: { ru: 'Усилиться', en: 'Empower', uk: 'Посилитися', es: 'Potenciar', tr: 'Güçlen', pt: 'Potencializar' },
  empowerCountFmt: { ru: 'Усилений пройдено: {n} / {max}', en: 'Empowerments done: {n} / {max}', uk: 'Посилень пройдено: {n} / {max}', es: 'Potenciaciones hechas: {n} / {max}', tr: 'Yapılan güçlendirme: {n} / {max}', pt: 'Potencializações feitas: {n} / {max}' },
  empowerMultFmt: { ru: 'Усиление №{n} — стоимость ×{mult}', en: 'Empowerment #{n} — cost ×{mult}', uk: 'Посилення №{n} — вартість ×{mult}', es: 'Potenciación n.º {n} — coste ×{mult}', tr: 'Güçlendirme #{n} — maliyet ×{mult}', pt: 'Potencialização nº {n} — custo ×{mult}' },
  empowerCapFmt: { ru: 'Достигнут предел — больше {max} усилений не бывает', en: 'Limit reached — there is no empowerment past {max}', uk: 'Досягнуто межу — більше {max} посилень не буває', es: 'Límite alcanzado — no hay potenciación más allá de {max}', tr: 'Sınıra ulaşıldı — {max} üstü güçlendirme yok', pt: 'Limite atingido — não há potencialização além de {max}' },
  empowerMatPkgLabel_rmat1: { ru: 'Набор I', en: 'Set I', uk: 'Набір I', es: 'Set I', tr: 'Set I', pt: 'Conjunto I' },
  empowerMatPkgLabel_rmat2: { ru: 'Набор II', en: 'Set II', uk: 'Набір II', es: 'Set II', tr: 'Set II', pt: 'Conjunto II' },
  empowerMatPkgLabel_rmat3: { ru: 'Набор III', en: 'Set III', uk: 'Набір III', es: 'Set III', tr: 'Set III', pt: 'Conjunto III' },
  empowerConfirmTitle: { ru: 'Усиление', en: 'Empowerment', uk: 'Посилення', es: 'Potenciación', tr: 'Güçlendirme', pt: 'Potencialização' },
  empowerConfirmBody: { ru: 'Вы получите +15 очков навыка навсегда. Уровень, опыт и улучшения останутся как есть — ничего не сбрасывается. Указанные предметы будут потрачены.', en: 'You will receive +15 skill points forever. Your level, experience and upgrades stay exactly as they are — nothing is reset. The listed items will be consumed.', uk: 'Ви отримаєте +15 очок навички назавжди. Рівень, досвід і покращення лишаться як є — нічого не скидається. Вказані предмети буде витрачено.', es: 'Recibirás +15 puntos de habilidad para siempre. Tu nivel, experiencia y mejoras se mantienen tal cual — nada se reinicia. Los objetos indicados se consumirán.', tr: 'Kalıcı olarak +15 yetenek puanı alacaksın. Seviyen, deneyimin ve geliştirmelerin olduğu gibi kalır — hiçbir şey sıfırlanmaz. Listelenen eşyalar harcanacak.', pt: 'Você receberá +15 pontos de habilidade para sempre. Seu nível, experiência e melhorias permanecem como estão — nada é reiniciado. Os itens listados serão consumidos.' },
  empowerGo: { ru: 'Усилиться', en: 'Empower', uk: 'Посилитися', es: 'Potenciar', tr: 'Güçlen', pt: 'Potencializar' },
  empowerDoneToast: { ru: '✓ Усиление получено!', en: '✓ Empowerment granted!', uk: '✓ Посилення отримано!', es: '✓ ¡Potenciación obtenida!', tr: '✓ Güçlendirme alındı!', pt: '✓ Potencialização obtida!' },
  spAbbrev: { ru: 'ОН', en: 'SP', uk: 'ОН', es: 'PH', tr: 'YP', pt: 'PH' },
  selectCharacterHint: { ru: 'Выберите персонажа', en: 'Select a character', uk: 'Оберіть персонажа', es: 'Selecciona un personaje', tr: 'Bir karakter seç', pt: 'Selecione um personagem' },
  skillBooksHdr: { ru: 'Книги навыков', en: 'Skill Books', uk: 'Книги навичок', es: 'Libros de Habilidad', tr: 'Yetenek Kitapları', pt: 'Livros de Habilidade' },
  passiveBooksHdr: { ru: 'Книги пассивок', en: 'Passive Books', uk: 'Книги пасивок', es: 'Libros Pasivos', tr: 'Pasif Kitaplar', pt: 'Livros Passivos' },
  studyUpgradeHintFmt: { ru: 'Изучение: {a} кн. · Улучшение: {b} кн. · {c}% шанс', en: 'Study: {a} bk. · Upgrade: {b} bk. · {c}% chance', uk: 'Вивчення: {a} кн. · Покращення: {b} кн. · {c}% шанс', es: 'Estudiar: {a} lib. · Mejorar: {b} lib. · {c}% prob.', tr: 'Öğren: {a} kitap · Geliştir: {b} kitap · %{c} şans', pt: 'Estudar: {a} liv. · Melhorar: {b} liv. · {c}% chance' },
  skillBookFallback: { ru: 'Книга навыков', en: 'Skill Book', uk: 'Книга навичок', es: 'Libro de Habilidad', tr: 'Yetenek Kitabı', pt: 'Livro de Habilidade' },
  maxLbl: { ru: 'Максимум', en: 'Maximum', uk: 'Максимум', es: 'Máximo', tr: 'Maksimum', pt: 'Máximo' },
  maxAbbrev: { ru: 'МАКС', en: 'MAX', uk: 'МАКС', es: 'MÁX', tr: 'MAKS', pt: 'MÁX' },
  notStudiedLbl: { ru: 'Не изучен', en: 'Not studied', uk: 'Не вивчено', es: 'No estudiado', tr: 'Öğrenilmedi', pt: 'Não estudado' },
  studyBtnFmt: { ru: 'Изучить ({n})', en: 'Study ({n})', uk: 'Вивчити ({n})', es: 'Estudiar ({n})', tr: 'Öğren ({n})', pt: 'Estudar ({n})' },
  upgradeBtnFmt: { ru: 'Улучшить ({pct}%) — {n}', en: 'Upgrade ({pct}%) — {n}', uk: 'Покращити ({pct}%) — {n}', es: 'Mejorar ({pct}%) — {n}', tr: 'Geliştir (%{pct}) — {n}', pt: 'Melhorar ({pct}%) — {n}' },
  needSkillBookToast: { ru: 'Нужна книга этого навыка!', en: 'You need this skill\'s book!', uk: 'Потрібна книга цього навику!', es: '¡Necesitas el libro de esta habilidad!', tr: 'Bu yeteneğin kitabına ihtiyacın var!', pt: 'Você precisa do livro desta habilidade!' },
  needPassiveBookToast: { ru: 'Нужна книга этой пассивки!', en: 'You need this passive\'s book!', uk: 'Потрібна книга цієї пасивки!', es: '¡Necesitas el libro de esta pasiva!', tr: 'Bu pasifin kitabına ihtiyacın var!', pt: 'Você precisa do livro desta passiva!' },
  studySkillFirstToast: { ru: 'Сначала изучите навык!', en: 'Study the skill first!', uk: 'Спочатку вивчіть навик!', es: '¡Primero estudia la habilidad!', tr: 'Önce yeteneği öğren!', pt: 'Estude a habilidade primeiro!' },
  studyPassiveFirstToast: { ru: 'Сначала изучите пассивку!', en: 'Study the passive first!', uk: 'Спочатку вивчіть пасивку!', es: '¡Primero estudia la pasiva!', tr: 'Önce pasifi öğren!', pt: 'Estude a passiva primeiro!' },
  needNSkillBooksFmt: { ru: 'Нужно {n} книги этого навыка!', en: 'Need {n} of this skill\'s books!', uk: 'Потрібно {n} книги цього навику!', es: '¡Necesitas {n} libros de esta habilidad!', tr: 'Bu yetenekten {n} kitap gerekli!', pt: 'Necessário {n} livros desta habilidade!' },
  // ── пятый слот: заимствованная способность (джекпот переработки
  // ОРУЖЕЙНОЙ легендарной руны, RUNE_REROLL_BONUS_SKILL_CHANCE) — никогда
  // не выбор игрока, поэтому здесь нет ни "доступна книга", ни подтверждения
  // изучения/замены: только заголовок карточки и объяснение, откуда она.
  foreignSkillHdr: { ru: 'Заимствованная способность', en: 'Borrowed ability', uk: 'Запозичена здібність', es: 'Habilidad prestada', tr: 'Ödünç yetenek', pt: 'Habilidade emprestada' },
  foreignSkillTiedToRuneNote: { ru: 'Даёт легендарная руна оружия — снимете её или смените оружие, слот опустеет (но ничего не потеряется)', en: 'Granted by a legendary weapon rune — unsocket it or switch weapons and the slot empties (nothing is lost)', uk: 'Дає легендарна руна зброї — знімете її чи зміните зброю, слот спорожніє (але нічого не втратиться)', es: 'La otorga una runa legendaria de arma — quítala o cambia de arma y la ranura queda vacía (nada se pierde)', tr: 'Efsanevi silah rünü verir — sökersen veya silah değiştirirsen yuva boşalır (hiçbir şey kaybolmaz)', pt: 'Concedida por uma runa lendária de arma — remova-a ou troque de arma e o slot esvazia (nada se perde)' },
  needNPassiveBooksFmt: { ru: 'Нужно {n} книги этой пассивки!', en: 'Need {n} of this passive\'s books!', uk: 'Потрібно {n} книги цієї пасивки!', es: '¡Necesitas {n} libros de esta pasiva!', tr: 'Bu pasiften {n} kitap gerekli!', pt: 'Necessário {n} livros desta passiva!' },
  failToast: { ru: 'Неудача...', en: 'Failed...', uk: 'Невдача...', es: 'Fallo...', tr: 'Başarısız...', pt: 'Falhou...' },

  // ── Advanced skills ("вторая профессия") — js/ui.js's learnAdvSkill/
  // toggleAdvSkill, unlocked once a slot's own level hits 10. Book drops
  // only in the Фарм-зона (FARM_ADV_SKILL_BOOK_CHANCE, shared/definitions.js).
  advSkillHdr: { ru: 'Продвинутый навык', en: 'Advanced skill', uk: 'Просунута навичка', es: 'Habilidad avanzada', tr: 'Gelişmiş yetenek', pt: 'Habilidade avançada' },
  advActiveLbl: { ru: 'Активен', en: 'Active', uk: 'Активна', es: 'Activa', tr: 'Aktif', pt: 'Ativa' },
  advStudyBtnFmt: { ru: 'Изучить ({n})', en: 'Learn ({n})', uk: 'Вивчити ({n})', es: 'Aprender ({n})', tr: 'Öğren ({n})', pt: 'Aprender ({n})' },
  advSwitchToAdvBtn: { ru: 'Переключить на продвинутый', en: 'Switch to advanced', uk: 'Перемкнути на просунутий', es: 'Cambiar a avanzada', tr: 'Gelişmişe geç', pt: 'Mudar para avançada' },
  advSwitchToBaseBtn: { ru: '✓ Активен — переключить на базовый', en: '✓ Active — switch to base', uk: '✓ Активна — перемкнути на базову', es: '✓ Activa — cambiar a base', tr: '✓ Aktif — temele geç', pt: '✓ Ativa — mudar para base' },
  needAdvSkillBookToast: { ru: 'Нужна книга продвинутого навыка! Падает только в Фарм зоне', en: 'You need the advanced-skill book! Only drops in the Farm Zone', uk: 'Потрібна книга просунутого навику! Випадає лише у Ферм-зоні', es: '¡Necesitas el libro de habilidad avanzada! Solo cae en la Zona de Farmeo', tr: 'Gelişmiş yetenek kitabına ihtiyacın var! Sadece Farm Bölgesi\'nde düşer', pt: 'Você precisa do livro de habilidade avançada! Só cai na Zona de Farm' },
  classPassivesFmt: { ru: 'Классовые ({cls})', en: 'Class ({cls})', uk: 'Класові ({cls})', es: 'De Clase ({cls})', tr: 'Sınıf ({cls})', pt: 'De Classe ({cls})' },
  commonPassivesHdr: { ru: 'Общие', en: 'Common', uk: 'Загальні', es: 'Comunes', tr: 'Ortak', pt: 'Comuns' },
  bonusToDamage: { ru: 'к урону', en: 'to damage', uk: 'до шкоди', es: 'al daño', tr: 'hasara', pt: 'ao dano' },
  bonusToDuration: { ru: 'с. действия', en: 's. duration', uk: 'с. дії', es: 's. duración', tr: 'sn. süre', pt: 's. duração' },
  bonusToHeal: { ru: 'к лечению', en: 'to healing', uk: 'до лікування', es: 'a la curación', tr: 'iyileşmeye', pt: 'à cura' },
  bonusToRange: { ru: 'px дальность', en: 'px range', uk: 'px дальність', es: 'px alcance', tr: 'px menzil', pt: 'px alcance' },
  bonusTypeDamage: { ru: '+1%/ур. урон', en: '+1%/lvl dmg', uk: '+1%/рів. шкода', es: '+1%/niv. daño', tr: '+%1/sv. hasar', pt: '+1%/nív. dano' },
  bonusTypeBuff: { ru: '+2%/ур. атаки на время бафа', en: '+2%/lvl attack while active', uk: '+2%/рів. атаки на час бафу', es: '+2%/niv. ataque mientras dure', tr: 'Etkiyken sv. başına +%2 saldırı', pt: '+2%/nív. ataque enquanto ativo' },
  bonusToBuffAtk: { ru: 'к атаке на время бафа', en: 'attack while active', uk: 'до атаки на час бафу', es: 'de ataque mientras dure', tr: 'saldırı (etkiyken)', pt: 'de ataque enquanto ativo' },
  bonusTypeHeal: { ru: '+1%/ур. лечение', en: '+1%/lvl heal', uk: '+1%/рів. лікування', es: '+1%/niv. curación', tr: '+%1/sv. iyileşme', pt: '+1%/nív. cura' },
  bonusTypeMobility: { ru: '+10px/ур. дальность', en: '+10px/lvl range', uk: '+10px/рів. дальність', es: '+10px/niv. alcance', tr: '+10px/sv. menzil', pt: '+10px/nív. alcance' },
  passiveStatAtk: { ru: 'к атаке', en: 'to attack', uk: 'до атаки', es: 'al ataque', tr: 'saldırıya', pt: 'ao ataque' },
  passiveStatDef: { ru: 'к защите', en: 'to defense', uk: 'до захисту', es: 'a la defensa', tr: 'savunmaya', pt: 'à defesa' },
  passiveStatHp: { ru: 'к макс. HP', en: 'to max HP', uk: 'до макс. HP', es: 'al HP máx.', tr: 'maks. HP\'ye', pt: 'ao HP máx.' },
  passiveStatAtkSpeed: { ru: 'к скор. атаки', en: 'to atk. speed', uk: 'до швид. атаки', es: 'a la vel. de atq.', tr: 'saldırı hızına', pt: 'à vel. de atq.' },
  passiveStatMoveSpeed: { ru: 'к скорости', en: 'to speed', uk: 'до швидкості', es: 'a la velocidad', tr: 'hıza', pt: 'à velocidade' },
  passiveStatCritPower: { ru: 'к силе крита', en: 'to crit power', uk: 'до сили криту', es: 'al poder crítico', tr: 'kritik gücüne', pt: 'ao poder crítico' },
  hpPerSecSuffix: { ru: 'HP/сек', en: 'HP/sec', uk: 'HP/сек', es: 'HP/seg', tr: 'HP/sn', pt: 'HP/seg' },
  skillCdrSuffix: { ru: 'КД навыков', en: 'skill CD', uk: 'КД навичок', es: 'CD de habilidades', tr: 'yetenek bekleme', pt: 'CD de habilidades' },
  enemiesCountFmt: { ru: 'Враги: {n}', en: 'Enemies: {n}', uk: 'Вороги: {n}', es: 'Enemigos: {n}', tr: 'Düşmanlar: {n}', pt: 'Inimigos: {n}' },
  bossTag: { ru: 'БОСС', en: 'BOSS', uk: 'БОС', es: 'JEFE', tr: 'PATRON', pt: 'CHEFE' },
  dropHdr: { ru: 'Дроп', en: 'Drops', uk: 'Дроп', es: 'Botín', tr: 'Düşenler', pt: 'Itens' },
  keysStonesHdr: { ru: 'Ключи и камни', en: 'Keys & Stones', uk: 'Ключі та камені', es: 'Llaves y Piedras', tr: 'Anahtarlar ve Taşlar', pt: 'Chaves e Pedras' },
  gearRarityFmt: { ru: 'Экипировка ({rn})', en: 'Gear ({rn})', uk: 'Спорядження ({rn})', es: 'Equipo ({rn})', tr: 'Ekipman ({rn})', pt: 'Equipamento ({rn})' },
  skillBooksAllClassesHdr: { ru: 'Книги навыков (все классы)', en: 'Skill Books (all classes)', uk: 'Книги навичок (всі класи)', es: 'Libros de Habilidad (todas las clases)', tr: 'Yetenek Kitapları (tüm sınıflar)', pt: 'Livros de Habilidade (todas as classes)' },
  passiveBooksAllClassesHdr: { ru: 'Книги пассивок (все классы)', en: 'Passive Books (all classes)', uk: 'Книги пасивок (всі класи)', es: 'Libros Pasivos (todas las clases)', tr: 'Pasif Kitaplar (tüm sınıflar)', pt: 'Livros Passivos (todas as classes)' },
  commonTag: { ru: 'общая', en: 'common', uk: 'загальна', es: 'común', tr: 'ortak', pt: 'comum' },
  spdAbbrev: { ru: 'СПД', en: 'SPD', uk: 'ШВД', es: 'VEL', tr: 'HIZ', pt: 'VEL' },
  secAbbrev: { ru: 'с', en: 's', uk: 'с', es: 's', tr: 'sn', pt: 's' },
  minAbbrev: { ru: 'м', en: 'm', uk: 'хв', es: 'm', tr: 'dk', pt: 'm' },
  pvpOnLabel: { ru: 'ПК', en: 'PK', uk: 'ПК', es: 'JcJ', tr: 'PK', pt: 'JcJ' },
  pvpOffLabel: { ru: 'Мир', en: 'Peace', uk: 'Мир', es: 'Paz', tr: 'Barış', pt: 'Paz' },
  professionBtnLbl: { ru: 'Проф', en: 'Prof', uk: 'Проф', es: 'Prof', tr: 'Mslk', pt: 'Prof' },
  partyInviteBtnLbl: { ru: 'Пати+', en: 'Party+', uk: 'Паті+', es: 'Grupo+', tr: 'Grup+', pt: 'Grupo+' },
  partyInfoBtnLbl: { ru: 'Инфо', en: 'Info', uk: 'Інфо', es: 'Info', tr: 'Bilgi', pt: 'Info' },
  partyLeaveBtnLbl: { ru: 'Выйти', en: 'Leave', uk: 'Вийти', es: 'Salir', tr: 'Ayrıl', pt: 'Sair' },
  partyInviteTitle: { ru: 'Приглашение в пати', en: 'Party invitation', uk: 'Запрошення в паті', es: 'Invitación de grupo', tr: 'Grup daveti', pt: 'Convite de grupo' },
  acceptBtn: { ru: 'Принять', en: 'Accept', uk: 'Прийняти', es: 'Aceptar', tr: 'Kabul Et', pt: 'Aceitar' },
  declineBtn: { ru: 'Отказ', en: 'Decline', uk: 'Відмова', es: 'Rechazar', tr: 'Reddet', pt: 'Recusar' },
  uniqueShardsHdr: { ru: 'Осколки уникального оружия', en: 'Unique weapon shards', uk: 'Осколки унікальної зброї', es: 'Fragmentos de arma única', tr: 'Eşsiz silah parçaları', pt: 'Fragmentos de arma única' },
  craftUniqueHdr:  { ru: 'Уникальное оружие', en: 'Unique weapons', uk: 'Унікальна зброя', es: 'Armas únicas', tr: 'Eşsiz silahlar', pt: 'Armas únicas' },
  craftUniqueSetHdr: { ru: 'Уникальные сеты', en: 'Unique sets', uk: 'Унікальні сети', es: 'Sets únicos', tr: 'Eşsiz setler', pt: 'Sets únicos' },
  craftUniqueSetOtherClassHint: { ru: 'нельзя надеть — не тот класс', en: 'cannot be worn — wrong class', uk: 'не можна вдягнути — не той клас', es: 'no se puede equipar — clase incorrecta', tr: 'giyilemez — yanlış sınıf', pt: 'não pode ser equipado — classe errada' },
  craftUniqueNote: { ru: 'Собирается только из Осколков. Осколки падают с монстров от {lv} уровня.', en: 'Built from Shards only. Shards drop from monsters level {lv} and up.', uk: 'Збирається лише з Осколків. Осколки падають з монстрів від {lv} рівня.', es: 'Se fabrica solo con Fragmentos. Caen de monstruos de nivel {lv} o superior.', tr: 'Yalnızca Parçalardan yapılır. Parçalar {lv}. seviyeden itibaren canavarlardan düşer.', pt: 'Feita apenas de Fragmentos. Caem de monstros a partir do nível {lv}.' },
  buffPotionSlotName: { ru: 'Зелье усиления', en: 'Buff Potion', uk: 'Зілля посилення', es: 'Poción de Refuerzo', tr: 'Güçlendirme İksiri', pt: 'Poção de Reforço' },
  boxSlotName: { ru: 'Бокс', en: 'Box', uk: 'Бокс', es: 'Caja', tr: 'Kutu', pt: 'Caixa' },
  activeRemainingFmt: { ru: '✓ Активно · осталось ~{n} мин', en: '✓ Active · ~{n} min left', uk: '✓ Активно · залишилось ~{n} хв', es: '✓ Activo · quedan ~{n} min', tr: '✓ Aktif · ~{n} dk kaldı', pt: '✓ Ativo · restam ~{n} min' },
  alreadyActiveLbl: { ru: 'Уже активно', en: 'Already active', uk: 'Вже активно', es: 'Ya activo', tr: 'Zaten aktif', pt: 'Já ativo' },
  statCritInline: { ru: 'Крит', en: 'Crit', uk: 'Крит', es: 'Crít', tr: 'Kritik', pt: 'Crít' },
  statSkillPowerInline: { ru: 'Сила навыков', en: 'Skill power', uk: 'Сила навичок', es: 'Poder de habilidad', tr: 'Beceri gücü', pt: 'Poder de habilidade' },
  statSpeedInline: { ru: 'Скор', en: 'Spd', uk: 'Швид', es: 'Vel', tr: 'Hız', pt: 'Vel' },
  enhanceTitleFmt: { ru: 'Заточка: {cur} → {next}', en: 'Enchant: {cur} → {next}', uk: 'Гартування: {cur} → {next}', es: 'Encantamiento: {cur} → {next}', tr: 'Büyü: {cur} → {next}', pt: 'Encantamento: {cur} → {next}' },
  enhChanceFmt: { ru: 'Шанс: {rate}%', en: 'Chance: {rate}%', uk: 'Шанс: {rate}%', es: 'Probabilidad: {rate}%', tr: 'Şans: %{rate}', pt: 'Chance: {rate}%' },
  maxEnhanceLbl: { ru: '✦ Максимальная заточка', en: '✦ Max enchant', uk: '✦ Максимальне гартування', es: '✦ Encantamiento máximo', tr: '✦ Maks. büyü', pt: '✦ Encantamento máximo' },
  equippedLbl: { ru: 'Надето', en: 'Equipped', uk: 'Одягнено', es: 'Equipado', tr: 'Kuşanıldı', pt: 'Equipado' },
  // Ровно три знака во всех шести. Кнопка режима — 30 CSS-пикселей в
  // поперечнике, и четвёртая буква в неё не входит: «АВТО» на четыре знака
  // упиралось в золотую окантовку и обрезалось краем ассета.
  autoModeAbbrev: { ru: 'АВТ', en: 'AUT', uk: 'АВТ', es: 'AUT', tr: 'OTO', pt: 'AUT' },
  // Целиком, а не обрубком: кнопка круглая и 52 px в поперечнике, четыре
  // буквы мелким кеглем в неё входят, а «ЦЕЛ» читалось как опечатка.
  targetAbbrev:   { ru: 'ЦЕЛЬ', en: 'TARGET', uk: 'ЦІЛЬ', es: 'OBJETIVO', tr: 'HEDEF', pt: 'ALVO' },
  autoRadiusLbl: { ru: 'Радиус автофарма', en: 'Auto-farm radius', uk: 'Радіус автофарму', es: 'Radio del auto-farmeo', tr: 'Oto-farm yarıçapı', pt: 'Raio do auto-farm' },
  autoRadiusValFmt: { ru: '{n} кл.', en: '{n} tiles', uk: '{n} кл.', es: '{n} casillas', tr: '{n} kare', pt: '{n} casas' },
  autoRadiusHint: { ru: 'Везде, кроме Кровавой Башни, Сотрудничества и Войны гильдий, АВТО бьёт только монстров внутри круга и возвращается в его центр.', en: 'Everywhere except the Blood Tower, Co-op and the Guild War, AUTO only attacks monsters inside the circle and returns to its centre.', uk: 'Скрізь, крім Кривавої Вежі, Співпраці та Війни гільдій, АВТО б’є лише монстрів усередині кола й повертається до його центру.', es: 'En todas partes salvo la Torre de Sangre, el Cooperativo y la Guerra de gremios, AUTO solo ataca a los monstruos dentro del círculo y vuelve a su centro.', tr: 'Kanlı Kule, Ortak mod ve Lonca Savaşı dışında her yerde OTO yalnızca daire içindeki canavarlara saldırır ve merkezine döner.', pt: 'Em todo lugar, exceto na Torre de Sangue, no Cooperativo e na Guerra de guildas, o AUTO só ataca monstros dentro do círculo e volta ao centro.' },
  autoSkillsHdr: { ru: 'Умения в АВТО', en: 'Skills in AUTO', uk: 'Уміння в АВТО', es: 'Habilidades en AUTO', tr: 'OTO’da yetenekler', pt: 'Habilidades no AUTO' },
  autoSkillsMasterLbl: { ru: 'Кастовать умения автоматически', en: 'Cast skills automatically', uk: 'Кастувати уміння автоматично', es: 'Lanzar habilidades automáticamente', tr: 'Yetenekleri otomatik kullan', pt: 'Usar habilidades automaticamente' },
  autoSkillsHint: { ru: 'В режиме АВТО персонаж сам применяет отмеченные умения — по одному раз в 1,2 с и только в бою.', en: 'In AUTO the character casts the ticked skills itself — one every 1.2s, and only in a fight.', uk: 'У режимі АВТО персонаж сам застосовує позначені уміння — по одному раз на 1,2 с і лише в бою.', es: 'En AUTO el personaje lanza solo las habilidades marcadas: una cada 1,2 s y solo en combate.', tr: 'OTO modunda karakter işaretli yetenekleri kendisi kullanır — 1,2 saniyede bir ve yalnızca savaşta.', pt: 'No AUTO o personagem usa sozinho as habilidades marcadas — uma a cada 1,2 s e só em combate.' },
  autoSkillsVipHintFmt: { ru: 'Авто-умения работают с VIP {n}', en: 'Auto-cast requires VIP {n}', uk: 'Авто-уміння працюють з VIP {n}', es: 'El lanzamiento automático requiere VIP {n}', tr: 'Otomatik kullanım VIP {n} gerektirir', pt: 'O uso automático requer VIP {n}' },
  autoSkillNotForAuto: { ru: 'Не для авто', en: 'Not auto-cast', uk: 'Не для авто', es: 'No automática', tr: 'Otomatik değil', pt: 'Não automática' },
  autoSkillsOpenBtn: { ru: 'Настроить умения в АВТО', en: 'Configure skills in AUTO', uk: 'Налаштувати уміння в АВТО', es: 'Configurar habilidades en AUTO', tr: 'OTO yeteneklerini ayarla', pt: 'Configurar habilidades no AUTO' },
  autoSkillsHoldHint: { ru: 'Также открывается долгим нажатием на кнопку АВТО', en: 'Also opens by holding the AUTO button', uk: 'Також відкривається довгим натисканням на кнопку АВТО', es: 'También se abre manteniendo pulsado el botón AUTO', tr: 'OTO düğmesini basılı tutarak da açılır', pt: 'Também abre segurando o botão AUTO' },
  manualModeAbbrev: { ru: 'РУЧ', en: 'MAN', uk: 'РУЧ', es: 'MAN', tr: 'MAN', pt: 'MAN' },
  boxOpensRandomHint: { ru: 'Открытие даёт 1 случайный предмет:', en: 'Opening gives 1 random item:', uk: 'Відкриття дає 1 випадковий предмет:', es: 'Al abrir se obtiene 1 objeto aleatorio:', tr: 'Açmak 1 rastgele eşya verir:', pt: 'Abrir dá 1 item aleatório:' },
  openBtn: { ru: 'Открыть', en: 'Open', uk: 'Відкрити', es: 'Abrir', tr: 'Aç', pt: 'Abrir' },
  noStoneToast: { ru: 'Нет камня!', en: 'No stone!', uk: 'Немає каменя!', es: '¡Sin piedra!', tr: 'Taş yok!', pt: 'Sem pedra!' },
  enhSuccessToast: { ru: '+{n} Успех!', en: '+{n} Success!', uk: '+{n} Успіх!', es: '+{n} ¡Éxito!', tr: '+{n} Başarılı!', pt: '+{n} Sucesso!' },
  itemBurnedToast: { ru: 'Вещь сгорела!', en: 'The item burned!', uk: 'Річ згоріла!', es: '¡El objeto se destruyó!', tr: 'Eşya yandı!', pt: 'O item queimou!' },
  enhFailedToast: { ru: 'Заточка не удалась', en: 'Enchant failed', uk: 'Гартування не вдалося', es: 'El encantamiento falló', tr: 'Büyü başarısız oldu', pt: 'O encantamento falhou' },
  enhFailedDownToast: { ru: 'Заточка не удалась: −1, теперь +{n}', en: 'Enchant failed: −1, now +{n}', uk: 'Гартування не вдалося: −1, тепер +{n}', es: 'El encantamiento falló: −1, ahora +{n}', tr: 'Büyü başarısız: −1, şimdi +{n}', pt: 'O encantamento falhou: −1, agora +{n}' },
  unequipBtn: { ru: 'Снять', en: 'Unequip', uk: 'Зняти', es: 'Desequipar', tr: 'Çıkar', pt: 'Desequipar' },
  enhanceBtnLbl: { ru: 'Заточка', en: 'Enchant', uk: 'Гартування', es: 'Encantar', tr: 'Büyüle', pt: 'Encantar' },
  enhNormalCardTitle: { ru: 'Обычная заточка', en: 'Normal enchant', uk: 'Звичайне гартування', es: 'Encantamiento normal', tr: 'Normal büyü', pt: 'Encantamento normal' },
  enhBoostLbl: { ru: 'Осколки: +10% за 100', en: 'Shards: +10% per 100', uk: 'Уламки: +10% за 100', es: 'Fragmentos: +10% por 100', tr: 'Parça: 100 için +%10', pt: 'Fragmentos: +10% por 100' },
  enhBoostHaveFmt: { ru: 'есть {n}', en: 'have {n}', uk: 'є {n}', es: 'tienes {n}', tr: 'var: {n}', pt: 'tem {n}' },
  enhBoostCostFmt: { ru: '+{pct}% за {n} осколков', en: '+{pct}% for {n} shards', uk: '+{pct}% за {n} уламків', es: '+{pct}% por {n} fragmentos', tr: '{n} parça ile +%{pct}', pt: '+{pct}% por {n} fragmentos' },
  enhBoostNone: { ru: 'без осколков', en: 'no shards', uk: 'без уламків', es: 'sin fragmentos', tr: 'parçasız', pt: 'sem fragmentos' },
  enhBoostNoShardsFmt: { ru: 'Нужно {n} звёздных осколков', en: 'Need {n} star shards', uk: 'Потрібно {n} зоряних уламків', es: 'Necesitas {n} fragmentos estelares', tr: '{n} yıldız parçası gerekli', pt: 'Precisa de {n} fragmentos estelares' },
  enhTryBoostedFmt: { ru: 'Заточить · {n}%', en: 'Enchant · {n}%', uk: 'Загартувати · {n}%', es: 'Encantar · {n}%', tr: 'Büyüle · %{n}', pt: 'Encantar · {n}%' },
  enhHeroCardTitle: { ru: 'Героическая заточка', en: 'Heroic enchant', uk: 'Героїчне гартування', es: 'Encantamiento heroico', tr: 'Kahraman büyü', pt: 'Encantamento heroico' },
  enhHeroCardDesc: { ru: 'Легендарный камень. Заточка +1 со 100% шансом — без слома и без снижения. Крафтится у мастера: 10 безопасных заточек + 1500 звёздных осколков.', en: 'Legendary stone. +1 enchant with a 100% chance — no breaking, no drop. Crafted at the craftsman: 10 safe stones + 1500 star shards.', uk: 'Легендарний камінь. Гартування +1 зі 100% шансом — без зламу і без зниження. Крафтиться у майстра: 10 безпечних заточок + 1500 зоряних уламків.', es: 'Piedra legendaria. +1 de encantamiento con 100% de probabilidad: sin romper ni bajar. Se fabrica con el artesano: 10 piedras seguras + 1500 fragmentos estelares.', tr: 'Efsanevi taş. %100 şansla +1 büyü — kırılma ve düşüş yok. Zanaatkârda üretilir: 10 güvenli taş + 1500 yıldız parçası.', pt: 'Pedra lendária. +1 de encantamento com 100% de chance — sem quebrar, sem cair. Fabricada no artesão: 10 pedras seguras + 1500 fragmentos estelares.' },
  enhSafeCardTitle: { ru: 'Безопасная заточка', en: 'Safe enchant', uk: 'Безпечне гартування', es: 'Encantamiento seguro', tr: 'Güvenli büyü', pt: 'Encantamento seguro' },
  enhNormalCardDesc: { ru: 'Дешёвый камень. Если заточка не удастся — предмет сломается и будет потерян навсегда.', en: 'Cheap stone. If the enchant fails, the item breaks and is lost for good.', uk: 'Дешевий камінь. Якщо гартування не вдасться — предмет зламається і буде втрачено назавжди.', es: 'Piedra barata. Si el encantamiento falla, el objeto se rompe y se pierde para siempre.', tr: 'Ucuz taş. Büyü başarısız olursa eşya kırılır ve sonsuza dek kaybolur.', pt: 'Pedra barata. Se o encantamento falhar, o item quebra e é perdido para sempre.' },
  enhSafeCardDesc: { ru: 'Редкий камень. Если заточка не удастся — предмет останется целым, но заточка снизится на 1.', en: 'Rare stone. If the enchant fails, the item stays intact, but its enchant level drops by 1.', uk: 'Рідкісний камінь. Якщо гартування не вдасться — предмет залишиться цілим, але гартування знизиться на 1.', es: 'Piedra rara. Si el encantamiento falla, el objeto queda intacto, pero su nivel de encantamiento baja en 1.', tr: 'Nadir taş. Büyü başarısız olursa eşya sağlam kalır, ancak büyü seviyesi 1 düşer.', pt: 'Pedra rara. Se o encantamento falhar, o item permanece intacto, mas o nível de encantamento cai 1.' },
  enhTryBtnLbl: { ru: 'Заточить', en: 'Enchant', uk: 'Гартувати', es: 'Encantar', tr: 'Büyüle', pt: 'Encantar' },
  enhInProgressLbl: { ru: 'Идёт заточка…', en: 'Enchanting…', uk: 'Триває гартування…', es: 'Encantando…', tr: 'Büyüleniyor…', pt: 'Encantando…' },
  enhContinueBtnLbl: { ru: 'Продолжить', en: 'Continue', uk: 'Продовжити', es: 'Continuar', tr: 'Devam et', pt: 'Continuar' },
  youMarker: { ru: '(вы)', en: '(you)', uk: '(ви)', es: '(tú)', tr: '(sen)', pt: '(você)' },
  noDataLbl: { ru: 'Нет данных', en: 'No data', uk: 'Немає даних', es: 'Sin datos', tr: 'Veri yok', pt: 'Sem dados' },
  membersAbbrevFmt: { ru: '{n} участн.', en: '{n} members', uk: '{n} учасн.', es: '{n} miembros', tr: '{n} üye', pt: '{n} membros' },
  ratingUnlockToast: { ru: '🔒 Рейтинг с {n} уровня', en: '🔒 Rating from level {n}', uk: '🔒 Рейтинг з {n} рівня', es: '🔒 Clasificación desde nivel {n}', tr: '🔒 Sıralama seviye {n}\'den itibaren', pt: '🔒 Classificação a partir do nível {n}' },
  marketUnlockToast: { ru: '🔒 Маркет с {n} уровня', en: '🔒 Market from level {n}', uk: '🔒 Маркет з {n} рівня', es: '🔒 Mercado desde nivel {n}', tr: '🔒 Pazar seviye {n}\'den itibaren', pt: '🔒 Mercado a partir do nível {n}' },
  vipNextFmt: { ru: 'До VIP {lvl} · всего нужно {total} GRAM', en: 'To VIP {lvl} · {total} GRAM total needed', uk: 'До VIP {lvl} · всього потрібно {total} GRAM', es: 'Hasta VIP {lvl} · se necesitan {total} GRAM en total', tr: 'VIP {lvl}\'e · toplam {total} GRAM gerekli', pt: 'Até VIP {lvl} · necessário {total} GRAM no total' },
  vipMaxBadge: { ru: '👑 Максимальный VIP достигнут!', en: '👑 Max VIP reached!', uk: '👑 Максимальний VIP досягнуто!', es: '👑 ¡VIP máximo alcanzado!', tr: '👑 Maks. VIP\'e ulaşıldı!', pt: '👑 VIP máximo alcançado!' },
  vipGoldLbl: { ru: 'Золото', en: 'Gold', uk: 'Золото', es: 'Oro', tr: 'Altın', pt: 'Ouro' },
  vipDropLbl: { ru: 'Дроп', en: 'Drop', uk: 'Дроп', es: 'Botín', tr: 'Düşen', pt: 'Itens' },
  vipLevelsHdr: { ru: 'Уровни VIP', en: 'VIP Levels', uk: 'Рівні VIP', es: 'Niveles VIP', tr: 'VIP Seviyeleri', pt: 'Níveis VIP' },
  vipClaimBtn: { ru: 'Забрать награду', en: 'Claim Reward', uk: 'Забрати нагороду', es: 'Reclamar Recompensa', tr: 'Ödülü Al', pt: 'Resgatar Recompensa' },
  vipGoldShortSuffix: { ru: 'k зол.', en: 'k gold', uk: 'k зол.', es: 'k oro', tr: 'bin altın', pt: 'k ouro' },
  marketOwnLotBtn: { ru: 'Ваш лот', en: 'Your listing', uk: 'Ваш лот', es: 'Tu anuncio', tr: 'Senin ilanın', pt: 'Seu anúncio' },
  marketOwnLotToast: { ru: 'Нельзя купить собственный лот', en: 'You cannot buy your own listing', uk: 'Не можна купити власний лот', es: 'No puedes comprar tu propio anuncio', tr: 'Kendi ilanını satın alamazsın', pt: 'Você não pode comprar seu próprio anúncio' },
  buyBtn: { ru: 'Купить', en: 'Buy', uk: 'Купити', es: 'Comprar', tr: 'Satın Al', pt: 'Comprar' },
  compareBtn: { ru: 'Сравнить', en: 'Compare', uk: 'Порівняти', es: 'Comparar', tr: 'Karşılaştır', pt: 'Comparar' },
  compareTitle: { ru: 'Сравнение предметов', en: 'Item Comparison', uk: 'Порівняння предметів', es: 'Comparación de Objetos', tr: 'Eşya Karşılaştırma', pt: 'Comparação de Itens' },
  compareEquippedLbl: { ru: 'Надето сейчас', en: 'Currently Equipped', uk: 'Надіто зараз', es: 'Equipado Actualmente', tr: 'Şu Anda Takılı', pt: 'Equipado Atualmente' },
  compareMarketLbl: { ru: 'Лот на рынке', en: 'Market Listing', uk: 'Лот на ринку', es: 'Anuncio del Mercado', tr: 'Pazardaki İlan', pt: 'Anúncio do Mercado' },
  compareEmptySlotLbl: { ru: 'Слот пуст', en: 'Slot is empty', uk: 'Слот порожній', es: 'Ranura vacía', tr: 'Yuva boş', pt: 'Slot vazio' },
  compareNoStatsLbl: { ru: 'Нет характеристик', en: 'No stats', uk: 'Немає характеристик', es: 'Sin estadísticas', tr: 'İstatistik yok', pt: 'Sem estatísticas' },
  itemDetailsTitle: { ru: 'Характеристики предмета', en: 'Item Details', uk: 'Характеристики предмета', es: 'Detalles del Objeto', tr: 'Eşya Detayları', pt: 'Detalhes do Item' },
  friendBtnLbl: { ru: 'Дружба', en: 'Friendship', uk: 'Дружба', es: 'Amistad', tr: 'Dostluk', pt: 'Amizade' },
  friendDaysShort: { ru: 'д', en: 'd', uk: 'д', es: 'd', tr: 'g', pt: 'd' },
  friendTabFriends: { ru: '🤝 Дружба', en: '🤝 Friendship', uk: '🤝 Дружба', es: '🤝 Amistad', tr: '🤝 Dostluk', pt: '🤝 Amizade' },
  friendTabCombo: { ru: '🐾 Комбо дня', en: '🐾 Daily combo', uk: '🐾 Комбо дня', es: '🐾 Combo del día', tr: '🐾 Günün kombosu', pt: '🐾 Combo do dia' },
  friendTitle: { ru: 'Дружба', en: 'Friendship', uk: 'Дружба', es: 'Amistad', tr: 'Dostluk', pt: 'Amizade' },
  friendDesc: { ru: 'Приглашайте друзей по своей ссылке. Друг засчитывается, когда дойдёт до {lvl} уровня.', en: 'Invite friends with your link. A friend counts once they reach level {lvl}.', uk: 'Запрошуйте друзів за своїм посиланням. Друг зараховується, коли досягне {lvl} рівня.', es: 'Invita amigos con tu enlace. Un amigo cuenta al llegar al nivel {lvl}.', tr: 'Bağlantınla arkadaşlarını davet et. Arkadaş {lvl}. seviyeye ulaşınca sayılır.', pt: 'Convide amigos com seu link. Um amigo conta ao chegar ao nível {lvl}.' },
  friendEndsLbl: { ru: 'До конца события', en: 'Event ends in', uk: 'До кінця події', es: 'El evento termina en', tr: 'Etkinliğin bitimine', pt: 'O evento termina em' },
  friendDoneLbl: { ru: 'Друзей с {lvl} ур.', en: 'Friends at lvl {lvl}', uk: 'Друзів з {lvl} рів.', es: 'Amigos nv. {lvl}', tr: '{lvl}. sv. arkadaş', pt: 'Amigos nv. {lvl}' },
  friendInvitedLbl: { ru: 'Приглашено', en: 'Invited', uk: 'Запрошено', es: 'Invitados', tr: 'Davet edilen', pt: 'Convidados' },
  friendClaimedLbl: { ru: 'Получено', en: 'Claimed', uk: 'Отримано', es: 'Recibido', tr: 'Alındı', pt: 'Recebido' },
  friendClaimBtn: { ru: 'Забрать', en: 'Claim', uk: 'Забрати', es: 'Reclamar', tr: 'Al', pt: 'Resgatar' },
  friendTierHdr: { ru: '{n} — друзей', en: '{n} — friends', uk: '{n} — друзів', es: '{n} — amigos', tr: '{n} — arkadaş', pt: '{n} — amigos' },
  friendPetChoiceLbl: { ru: 'Питомец на выбор', en: 'Pet of your choice', uk: 'Улюбленець на вибір', es: 'Mascota a elegir', tr: 'Seçmeli evcil hayvan', pt: 'Mascote à escolha' },
  friendPickPetErr: { ru: 'Сначала выберите питомца', en: 'Pick a pet first', uk: 'Спершу оберіть улюбленця', es: 'Elige una mascota primero', tr: 'Önce bir evcil hayvan seç', pt: 'Escolha um mascote primeiro' },
  friendRulesNote: { ru: 'Считаются только новые аккаунты, созданные по вашей ссылке во время события и дошедшие до {lvl} уровня. Друзья, приглашённые раньше, не засчитываются — у всех счётчик с нуля.', en: 'Only new accounts created with your link during the event and reaching level {lvl} count. Friends invited earlier do not count — everyone starts from zero.', uk: 'Рахуються лише нові акаунти, створені за вашим посиланням під час події, що досягли {lvl} рівня. Друзі, запрошені раніше, не зараховуються — у всіх лічильник з нуля.', es: 'Solo cuentan cuentas nuevas creadas con tu enlace durante el evento que lleguen al nivel {lvl}. Los amigos invitados antes no cuentan: todos empiezan de cero.', tr: 'Yalnızca etkinlik sırasında bağlantınla açılan ve {lvl}. seviyeye ulaşan yeni hesaplar sayılır. Daha önce davet edilenler sayılmaz — herkes sıfırdan başlar.', pt: 'Só contam contas novas criadas com seu link durante o evento que chegarem ao nível {lvl}. Amigos convidados antes não contam — todos começam do zero.' },
  friendPendingLbl: { ru: 'На рассмотрении', en: 'Under review', uk: 'На розгляді', es: 'En revisión', tr: 'İnceleniyor', pt: 'Em análise' },
  friendRejectedLbl: { ru: 'Отклонено', en: 'Rejected', uk: 'Відхилено', es: 'Rechazado', tr: 'Reddedildi', pt: 'Recusado' },
  friendRequestSentToast: { ru: 'Заявка отправлена администрации — награда придёт после проверки', en: 'Request sent — the reward arrives after review', uk: 'Заявку надіслано адміністрації — нагорода прийде після перевірки', es: 'Solicitud enviada — la recompensa llegará tras la revisión', tr: 'Talep gönderildi — ödül incelemeden sonra gelir', pt: 'Pedido enviado — a recompensa chega após a análise' },
  friendApprovedToast: { ru: 'Дружба: награда за {n} друзей выдана!', en: 'Friendship: reward for {n} friends granted!', uk: 'Дружба: нагороду за {n} друзів видано!', es: 'Amistad: ¡recompensa por {n} amigos entregada!', tr: 'Dostluk: {n} arkadaş ödülü verildi!', pt: 'Amizade: recompensa por {n} amigos entregue!' },
  friendRejectedToast: { ru: 'Дружба: заявка на награду за {n} друзей отклонена', en: 'Friendship: request for {n} friends rejected', uk: 'Дружба: заявку на нагороду за {n} друзів відхилено', es: 'Amistad: solicitud por {n} amigos rechazada', tr: 'Dostluk: {n} arkadaş ödül talebi reddedildi', pt: 'Amizade: pedido por {n} amigos recusado' },
  comboTitle: { ru: 'Комбо дня', en: 'Daily combo', uk: 'Комбо дня', es: 'Combo del día', tr: 'Günün kombosu', pt: 'Combo do dia' },
  comboDesc: { ru: 'Угадайте {n} питомцев в правильном порядке. Комбо одно на всех и меняется каждые сутки.', en: 'Guess {n} pets in the right order. One combo for everyone, new every day.', uk: 'Вгадайте {n} улюбленців у правильному порядку. Комбо одне на всіх і змінюється щодоби.', es: 'Adivina {n} mascotas en el orden correcto. Un combo para todos, nuevo cada día.', tr: '{n} evcil hayvanı doğru sırayla tahmin et. Kombo herkes için aynı, her gün yenilenir.', pt: 'Adivinhe {n} mascotes na ordem certa. Um combo para todos, novo a cada dia.' },
  comboWonLbl: { ru: '✓ Комбо дня собрано — награда получена. Новое завтра!', en: '✓ Daily combo solved — reward claimed. New one tomorrow!', uk: '✓ Комбо дня зібрано — нагороду отримано. Нове завтра!', es: '✓ Combo del día resuelto — recompensa recibida. ¡Nuevo mañana!', tr: '✓ Günün kombosu çözüldü — ödül alındı. Yenisi yarın!', pt: '✓ Combo do dia resolvido — recompensa recebida. Novo amanhã!' },
  comboCheckBtn: { ru: 'Проверить · попыток {left}/{max}', en: 'Check · {left}/{max} tries', uk: 'Перевірити · спроб {left}/{max}', es: 'Comprobar · intentos {left}/{max}', tr: 'Kontrol et · hak {left}/{max}', pt: 'Verificar · tentativas {left}/{max}' },
  comboNoAttemptsLbl: { ru: 'Попытки закончились — новое комбо завтра', en: 'No tries left — new combo tomorrow', uk: 'Спроби закінчилися — нове комбо завтра', es: 'Sin intentos — nuevo combo mañana', tr: 'Hak kalmadı — yeni kombo yarın', pt: 'Sem tentativas — novo combo amanhã' },
  comboHistHdr: { ru: 'Ваши попытки сегодня', en: 'Your tries today', uk: 'Ваші спроби сьогодні', es: 'Tus intentos de hoy', tr: 'Bugünkü denemelerin', pt: 'Suas tentativas hoje' },
  comboLegend: { ru: '🟩 на своём месте · 🟨 есть в комбо, но не здесь · ⬛ нет в комбо', en: '🟩 right place · 🟨 in the combo, wrong place · ⬛ not in the combo', uk: '🟩 на своєму місці · 🟨 є в комбо, але не тут · ⬛ немає в комбо', es: '🟩 lugar correcto · 🟨 en el combo, otro lugar · ⬛ no está en el combo', tr: '🟩 doğru yer · 🟨 komboda var, yeri yanlış · ⬛ komboda yok', pt: '🟩 lugar certo · 🟨 no combo, lugar errado · ⬛ fora do combo' },
  comboWonToast: { ru: 'Комбо дня собрано! Банки бафов и Liberty в инвентаре', en: 'Daily combo solved! Buff potions and Liberty added', uk: 'Комбо дня зібрано! Банки бафів і Liberty в інвентарі', es: '¡Combo del día resuelto! Pociones y Liberty añadidas', tr: 'Günün kombosu çözüldü! İksirler ve Liberty eklendi', pt: 'Combo do dia resolvido! Poções e Liberty adicionadas' },
  comboMissToast: { ru: 'Угадано на месте: {hits}/{n} · осталось попыток: {left}', en: 'Right place: {hits}/{n} · tries left: {left}', uk: 'Вгадано на місці: {hits}/{n} · спроб лишилось: {left}', es: 'En su lugar: {hits}/{n} · intentos: {left}', tr: 'Doğru yerde: {hits}/{n} · kalan hak: {left}', pt: 'No lugar: {hits}/{n} · tentativas: {left}' },
  marketShareBtn: { ru: '📢 В чат', en: '📢 To chat', uk: '📢 У чат', es: '📢 Al chat', tr: '📢 Sohbete', pt: '📢 No chat' },
  marketShareTicketToast: { ru: 'Показ лота в чате доступен только с сезонным билетом', en: 'Showing a lot in chat requires a season ticket', uk: 'Показ лота в чаті доступний лише із сезонним квитком', es: 'Mostrar un lote en el chat requiere el pase de temporada', tr: 'Sohbette ilan göstermek için sezon bileti gerekir', pt: 'Mostrar um lote no chat requer o passe da temporada' },
  marketShareVipToast: { ru: 'Показ лота в чате доступен с VIP {vip}', en: 'Showing a lot in chat requires VIP {vip}', uk: 'Показ лота в чаті доступний з VIP {vip}', es: 'Mostrar en el chat requiere VIP {vip}', tr: 'Sohbette göstermek için VIP {vip} gerekir', pt: 'Mostrar no chat requer VIP {vip}' },
  marketShareLimitToast: { ru: 'Сегодня показы закончились — приходите завтра', en: 'No shows left today — come back tomorrow', uk: 'Сьогодні показів більше немає — приходьте завтра', es: 'No quedan muestras hoy — vuelve mañana', tr: 'Bugün gösterim hakkı kalmadı — yarın gel', pt: 'Sem exibições hoje — volte amanhã' },
  marketShareDoneToast: { ru: 'Лот показан в чате @libbchat · осталось {left}/{max}', en: 'Lot posted to @libbchat · {left}/{max} left', uk: 'Лот показано в чаті @libbchat · залишилось {left}/{max}', es: 'Lote publicado en @libbchat · quedan {left}/{max}', tr: 'İlan @libbchat sohbetinde · kalan {left}/{max}', pt: 'Lote publicado em @libbchat · restam {left}/{max}' },
  cancelListingBtn: { ru: 'Снять', en: 'Cancel', uk: 'Зняти', es: 'Cancelar', tr: 'Kaldır', pt: 'Cancelar' },
  catWeapon: { ru: 'Оружие', en: 'Weapons', uk: 'Зброя', es: 'Armas', tr: 'Silahlar', pt: 'Armas' },
  catHelmet: { ru: 'Шлемы', en: 'Helmets', uk: 'Шоломи', es: 'Cascos', tr: 'Kasklar', pt: 'Elmos' },
  catBody: { ru: 'Броня', en: 'Armor', uk: 'Броня', es: 'Armadura', tr: 'Zırh', pt: 'Armadura' },
  catGloves: { ru: 'Перчатки', en: 'Gloves', uk: 'Рукавиці', es: 'Guantes', tr: 'Eldivenler', pt: 'Luvas' },
  catBoots: { ru: 'Ботинки', en: 'Boots', uk: 'Черевики', es: 'Botas', tr: 'Botlar', pt: 'Botas' },
  catRing: { ru: 'Кольца', en: 'Rings', uk: 'Кільця', es: 'Anillos', tr: 'Yüzükler', pt: 'Anéis' },
  catBelt: { ru: 'Пояса', en: 'Belts', uk: 'Пояси', es: 'Cinturones', tr: 'Kemerler', pt: 'Cintos' },
  catCloak: { ru: 'Плащи', en: 'Cloaks', uk: 'Плащі', es: 'Capas', tr: 'Pelerinler', pt: 'Capas' },
  catArtifact: { ru: 'Артефакты', en: 'Artifacts', uk: 'Артефакти', es: 'Artefactos', tr: 'Eserler', pt: 'Artefatos' },
  catBooks: { ru: 'Книги', en: 'Books', uk: 'Книги', es: 'Libros', tr: 'Kitaplar', pt: 'Livros' },
  catPotions: { ru: 'Расходники', en: 'Consumables', uk: 'Витратні', es: 'Consumibles', tr: 'Tüketilenler', pt: 'Consumíveis' },
  catMaterials: { ru: 'Материалы', en: 'Materials', uk: 'Матеріали', es: 'Materiales', tr: 'Malzemeler', pt: 'Materiais' },
  catOther: { ru: 'Прочее', en: 'Other', uk: 'Інше', es: 'Otro', tr: 'Diğer', pt: 'Outro' },
  allCatLbl: { ru: 'Все', en: 'All', uk: 'Всі', es: 'Todos', tr: 'Tümü', pt: 'Todos' },
  marketSearchPlaceholder: { ru: 'Поиск предмета…', en: 'Search items…', uk: 'Пошук предмета…', es: 'Buscar objetos…', tr: 'Eşya ara…', pt: 'Buscar itens…' },
  allRaritiesLbl: { ru: 'Все редкости', en: 'All rarities', uk: 'Всі рідкості', es: 'Todas las rarezas', tr: 'Tüm nadirlikler', pt: 'Todas as raridades' },
  marketSortNew: { ru: 'Сначала новые', en: 'Newest first', uk: 'Спочатку нові', es: 'Más recientes', tr: 'Önce yeniler', pt: 'Mais recentes' },
  marketSortRarity: { ru: 'По редкости', en: 'By rarity', uk: 'За рідкістю', es: 'Por rareza', tr: 'Nadirliğe göre', pt: 'Por raridade' },
  marketSortPriceAsc: { ru: 'Цена ↑', en: 'Price ↑', uk: 'Ціна ↑', es: 'Precio ↑', tr: 'Fiyat ↑', pt: 'Preço ↑' },
  marketSortPriceDsc: { ru: 'Цена ↓', en: 'Price ↓', uk: 'Ціна ↓', es: 'Precio ↓', tr: 'Fiyat ↓', pt: 'Preço ↓' },
  marketNothingFoundHint: { ru: 'Ничего не найдено', en: 'Nothing found', uk: 'Нічого не знайдено', es: 'No se encontró nada', tr: 'Bir şey bulunamadı', pt: 'Nada encontrado' },
  noItemsInCategoryHint: { ru: 'Нет предметов в этой категории', en: 'No items in this category', uk: 'Немає предметів у цій категорії', es: 'No hay objetos en esta categoría', tr: 'Bu kategoride eşya yok', pt: 'Nenhum item nesta categoria' },
  nobodySellingHint: { ru: 'Пока никто ничего не продаёт', en: 'Nobody is selling anything yet', uk: 'Поки ніхто нічого не продає', es: 'Nadie está vendiendo nada todavía', tr: 'Henüz kimse bir şey satmıyor', pt: 'Ninguém está vendendo nada ainda' },
  addListingBtn: { ru: '+ Выставить лот', en: '+ List Item', uk: '+ Виставити лот', es: '+ Publicar Artículo', tr: '+ İlan Ver', pt: '+ Anunciar Item' },
  marketListVipRequiredToast: { ru: 'Продажа на маркете доступна с VIP 1', en: 'Selling on the market requires VIP 1', uk: 'Продаж на маркеті доступний з VIP 1', es: 'Vender en el mercado requiere VIP 1', tr: 'Pazarda satış VIP 1 gerektirir', pt: 'Vender no mercado requer VIP 1' },
  noActiveLotsHint: { ru: 'У вас нет активных лотов', en: "You don't have active listings", uk: 'У вас немає активних лотів', es: 'No tienes publicaciones activas', tr: 'Aktif ilanın yok', pt: 'Você não tem anúncios ativos' },
  historyEmptyHint: { ru: 'История пуста', en: 'History is empty', uk: 'Історія порожня', es: 'El historial está vacío', tr: 'Geçmiş boş', pt: 'O histórico está vazio' },
  cancelledLbl: { ru: 'Снято', en: 'Cancelled', uk: 'Знято', es: 'Cancelado', tr: 'Kaldırıldı', pt: 'Cancelado' },
  soldLbl: { ru: 'Продано', en: 'Sold', uk: 'Продано', es: 'Vendido', tr: 'Satıldı', pt: 'Vendido' },
  boughtLbl: { ru: 'Куплено', en: 'Bought', uk: 'Куплено', es: 'Comprado', tr: 'Satın alındı', pt: 'Comprado' },
  invFullFreeSpaceToast: { ru: 'Инвентарь полон — освободите место', en: 'Inventory full — free up space', uk: 'Інвентар повний — звільніть місце', es: 'Inventario lleno — libera espacio', tr: 'Envanter dolu — yer aç', pt: 'Inventário cheio — libere espaço' },
  confirmPurchaseTitle: { ru: 'Подтверждение покупки', en: 'Confirm Purchase', uk: 'Підтвердження покупки', es: 'Confirmar Compra', tr: 'Satın Almayı Onayla', pt: 'Confirmar Compra' },
  sellerLbl: { ru: 'Продавец: @{u}', en: 'Seller: @{u}', uk: 'Продавець: @{u}', es: 'Vendedor: @{u}', tr: 'Satıcı: @{u}', pt: 'Vendedor: @{u}' },
  priceLbl: { ru: 'Цена', en: 'Price', uk: 'Ціна', es: 'Precio', tr: 'Fiyat', pt: 'Preço' },
  yourBalanceLbl: { ru: 'Ваш баланс', en: 'Your balance', uk: 'Ваш баланс', es: 'Tu saldo', tr: 'Bakiyeniz', pt: 'Seu saldo' },
  buyForFmt: { ru: 'Купить за {price} GRAM', en: 'Buy for {price} GRAM', uk: 'Купити за {price} GRAM', es: 'Comprar por {price} GRAM', tr: '{price} GRAM\'a satın al', pt: 'Comprar por {price} GRAM' },
  notEnoughGramLbl: { ru: 'Недостаточно GRAM', en: 'Not enough GRAM', uk: 'Недостатньо GRAM', es: 'GRAM insuficiente', tr: 'Yeterli GRAM yok', pt: 'GRAM insuficiente' },
  listItemTitle: { ru: 'Выставить предмет', en: 'List Item', uk: 'Виставити предмет', es: 'Publicar Objeto', tr: 'Eşya İlanı Ver', pt: 'Anunciar Item' },
  selectFromInvHint: { ru: 'Выберите предмет из инвентаря', en: 'Select an item from your inventory', uk: 'Оберіть предмет з інвентаря', es: 'Selecciona un objeto de tu inventario', tr: 'Envanterinden bir eşya seç', pt: 'Selecione um item do seu inventário' },
  quantityLbl: { ru: 'Количество', en: 'Quantity', uk: 'Кількість', es: 'Cantidad', tr: 'Miktar', pt: 'Quantidade' },
  // Сколько штук вообще можно выставить — стоит в подписи к полю, а не
  // где-то ниже: поле теперь по умолчанию стоит на 1, и без этого числа
  // игрок не видит, до скольких его вообще можно поднять.
  quantityMaxFmt: { ru: 'Количество (макс. {n})', en: 'Quantity (max {n})', uk: 'Кількість (макс. {n})', es: 'Cantidad (máx. {n})', tr: 'Miktar (en fazla {n})', pt: 'Quantidade (máx. {n})' },
  // Цена всегда была за ВЕСЬ лот, а не за штуку, и раньше лот был равен
  // всему стаку — отсюда прежняя формулировка «за всё количество».
  // Теперь количество выбирает игрок, и подпись обязана назвать то
  // число, за которое он назначает цену: иначе «1.8» за 296 ключей и
  // «1.8» за один ключ выглядят одинаково.
  priceForLotFmt: { ru: 'Цена за лот ×{n} ({min}–{max} GRAM)', en: 'Price for the lot ×{n} ({min}–{max} GRAM)', uk: 'Ціна за лот ×{n} ({min}–{max} GRAM)', es: 'Precio del lote ×{n} ({min}–{max} GRAM)', tr: 'Lot fiyatı ×{n} ({min}–{max} GRAM)', pt: 'Preço do lote ×{n} ({min}–{max} GRAM)' },
  priceForOneFmt: { ru: 'Цена за 1 шт. ({min}–{max} GRAM)', en: 'Price for 1 pc. ({min}–{max} GRAM)', uk: 'Ціна за 1 шт. ({min}–{max} GRAM)', es: 'Precio por 1 ud. ({min}–{max} GRAM)', tr: '1 adet için fiyat ({min}–{max} GRAM)', pt: 'Preço por 1 un. ({min}–{max} GRAM)' },
  // Показывается только тогда, когда рынок реально упёрся в потолок
  // выдачи (MARKET_BROWSE_MAX). Молчаливое обрезание — это ровно та
  // жалоба «на маркеті не все відображається»: список выглядел полным.
  marketTruncatedFmt: { ru: 'Показаны первые {n} лотов — уточните поиск', en: 'Showing the first {n} listings — narrow your search', uk: 'Показано перші {n} лотів — уточніть пошук', es: 'Mostrando los primeros {n} anuncios — afina tu búsqueda', tr: 'İlk {n} ilan gösteriliyor — aramanı daralt', pt: 'Mostrando os primeiros {n} anúncios — refine a busca' },
  listForSaleBtn: { ru: 'Выставить на продажу', en: 'List for Sale', uk: 'Виставити на продаж', es: 'Publicar para la Venta', tr: 'Satışa Çıkar', pt: 'Anunciar para Venda' },
  youHaveFmt: { ru: 'У вас: ×{n}', en: 'You have: ×{n}', uk: 'У вас: ×{n}', es: 'Tienes: ×{n}', tr: 'Sende: ×{n}', pt: 'Você tem: ×{n}' },
  priceRangeFmt: { ru: 'Цена должна быть от {min} до {max} GRAM', en: 'Price must be between {min} and {max} GRAM', uk: 'Ціна має бути від {min} до {max} GRAM', es: 'El precio debe estar entre {min} y {max} GRAM', tr: 'Fiyat {min} ile {max} GRAM arasında olmalı', pt: 'O preço deve estar entre {min} e {max} GRAM' },
  feePreviewFmt: { ru: 'Комиссия {pct}% сгорает — вы получите {n} GRAM', en: '{pct}% fee is burned — you will receive {n} GRAM', uk: 'Комісія {pct}% згорає — ви отримаєте {n} GRAM', es: 'La comisión del {pct}% se quema — recibirás {n} GRAM', tr: '%{pct} komisyon yanar — {n} GRAM alacaksın', pt: 'A taxa de {pct}% é queimada — você receberá {n} GRAM' },
  listingBusyLbl: { ru: 'Выставляем…', en: 'Listing…', uk: 'Виставляємо…', es: 'Publicando…', tr: 'İlan veriliyor…', pt: 'Publicando…' },
  listedForFmt: { ru: 'Лот «{name}» выставлен за {price} GRAM', en: 'Listing "{name}" posted for {price} GRAM', uk: 'Лот «{name}» виставлено за {price} GRAM', es: 'Artículo «{name}» publicado por {price} GRAM', tr: '"{name}" ilanı {price} GRAM\'a verildi', pt: 'Anúncio «{name}» publicado por {price} GRAM' },
  listingCancelledToast: { ru: 'Лот снят, предмет возвращён в инвентарь', en: 'Listing cancelled, item returned to inventory', uk: 'Лот знято, предмет повернуто в інвентар', es: 'Anuncio cancelado, objeto devuelto al inventario', tr: 'İlan kaldırıldı, eşya envantere döndü', pt: 'Anúncio cancelado, item devolvido ao inventário' },
  invFullItemLostToast: { ru: 'Инвентарь полон — предмет не поместился!', en: "Inventory full — the item didn't fit!", uk: 'Інвентар повний — предмет не помістився!', es: '¡Inventario lleno — el objeto no cupo!', tr: 'Envanter dolu — eşya sığmadı!', pt: 'Inventário cheio — o item não coube!' },
  boughtItemToast: { ru: 'Куплено: {name}', en: 'Bought: {name}', uk: 'Куплено: {name}', es: 'Comprado: {name}', tr: 'Satın alındı: {name}', pt: 'Comprado: {name}' },
  soldItemToast: { ru: 'Продано: {name} за {price} GRAM (+{payout} вам)', en: 'Sold: {name} for {price} GRAM (+{payout} to you)', uk: 'Продано: {name} за {price} GRAM (+{payout} вам)', es: 'Vendido: {name} por {price} GRAM (+{payout} para ti)', tr: 'Satıldı: {name}, {price} GRAM\'a (+{payout} sana)', pt: 'Vendido: {name} por {price} GRAM (+{payout} para você)' },
  genericErrorLbl: { ru: 'Ошибка', en: 'Error', uk: 'Помилка', es: 'Error', tr: 'Hata', pt: 'Erro' },
  locationDeniedToast: { ru: 'Не удалось перейти — попробуйте ещё раз', en: 'Could not travel — try again', uk: 'Не вдалося перейти — спробуйте ще раз', es: 'No se pudo viajar — inténtalo de nuevo', tr: 'Geçiş yapılamadı — tekrar dene', pt: 'Não foi possível viajar — tente de novo' },
  locationClosedToast: { ru: 'Локация сейчас закрыта', en: 'This location is closed right now', uk: 'Локація зараз зачинена', es: 'Esta ubicación está cerrada ahora', tr: 'Bu bölge şu an kapalı', pt: 'Este local está fechado agora' },
  locationLevelToast: { ru: 'Недостаточный уровень для этой локации', en: 'Your level is too low for this location', uk: 'Недостатній рівень для цієї локації', es: 'Tu nivel es demasiado bajo para esta ubicación', tr: 'Bu bölge için seviyen yetersiz', pt: 'Seu nível é baixo demais para este local' },
  locationTicketToast: { ru: 'В эти комнаты пускают только с сезонным билетом', en: 'These rooms are open only with a season ticket', uk: 'У ці кімнати пускають лише із сезонним квитком', es: 'Estas salas solo se abren con un pase de temporada', tr: 'Bu odalara yalnızca sezon biletiyle girilir', pt: 'Estas salas só abrem com um passe de temporada' },
  ratingErrorToast: { ru: 'Не удалось загрузить рейтинг', en: 'Could not load the rating', uk: 'Не вдалося завантажити рейтинг', es: 'No se pudo cargar la clasificación', tr: 'Sıralama yüklenemedi', pt: 'Não foi possível carregar o ranking' },
  profileErrorToast: { ru: 'Не удалось загрузить профиль', en: 'Could not load the profile', uk: 'Не вдалося завантажити профіль', es: 'No se pudo cargar el perfil', tr: 'Profil yüklenemedi', pt: 'Não foi possível carregar o perfil' },
  prefsErrorToast: { ru: 'Настройки не сохранились — проверьте связь', en: 'Settings were not saved — check your connection', uk: 'Налаштування не збереглися — перевірте зв\'язок', es: 'Los ajustes no se guardaron — revisa tu conexión', tr: 'Ayarlar kaydedilmedi — bağlantını kontrol et', pt: 'As configurações não foram salvas — verifique a conexão' },
  shopTabRare: { ru: 'Редкое', en: 'Rare', uk: 'Рідкісне', es: 'Raro', tr: 'Nadir', pt: 'Raro' },
  shopRareIntro: { ru: 'Ограниченные товары: плащи, артефакты и руны — всего 5 штук каждого на весь сервер за сезон, осколки — раз в неделю.', en: 'Limited goods: cloaks, artifacts and runes — only 5 of each for the whole server per season; shards once a week.', uk: 'Обмежені товари: плащі, артефакти й руни — лише 5 штук кожного на весь сервер за сезон, уламки — раз на тиждень.', es: 'Artículos limitados: capas, artefactos y runas, solo 5 de cada uno para todo el servidor por temporada; fragmentos una vez por semana.', tr: 'Sınırlı ürünler: pelerin, eser ve rünler — sezon başına tüm sunucuda her birinden yalnızca 5 adet; parçalar haftada bir.', pt: 'Itens limitados: capas, artefatos e runas, só 5 de cada para o servidor inteiro por temporada; fragmentos uma vez por semana.' },
  shopRareCloakLbl: { ru: 'Эпический плащ', en: 'Epic cloak', uk: 'Епічний плащ', es: 'Capa épica', tr: 'Epik pelerin', pt: 'Capa épica' },
  shopRareArtifactLbl: { ru: 'Эпический артефакт', en: 'Epic artifact', uk: 'Епічний артефакт', es: 'Artefacto épico', tr: 'Epik eser', pt: 'Artefato épico' },
  shopRareRuneWLbl: { ru: 'Эпическая руна оружия', en: 'Epic weapon rune', uk: 'Епічна руна зброї', es: 'Runa épica de arma', tr: 'Epik silah rünü', pt: 'Runa épica de arma' },
  shopRareRuneALbl: { ru: 'Эпическая руна брони', en: 'Epic armor rune', uk: 'Епічна руна броні', es: 'Runa épica de armadura', tr: 'Epik zırh rünü', pt: 'Runa épica de armadura' },
  shopRareShardsLbl: { ru: '5000 звёздных осколков', en: '5000 star shards', uk: '5000 зоряних уламків', es: '5000 fragmentos estelares', tr: '5000 yıldız parçası', pt: '5000 fragmentos estelares' },
  shopRareXpDropFmt: { ru: 'Опыт и дроп +{n}%', en: 'XP and drop +{n}%', uk: 'Досвід і дроп +{n}%', es: 'EXP y botín +{n}%', tr: 'XP ve ganimet +%{n}', pt: 'XP e loot +{n}%' },
  shopRarePvpFmt: { ru: 'PvP: атака +{a}%, защита +{d}%', en: 'PvP: attack +{a}%, defense +{d}%', uk: 'PvP: атака +{a}%, захист +{d}%', es: 'PvP: ataque +{a}%, defensa +{d}%', tr: 'PvP: saldırı +%{a}, savunma +%{d}', pt: 'PvP: ataque +{a}%, defesa +{d}%' },
  shopRareOwnClass: { ru: 'Для вашего класса', en: 'For your class', uk: 'Для вашого класу', es: 'Para tu clase', tr: 'Sınıfına özel', pt: 'Para a sua classe' },
  shopRareRuneWDesc: { ru: 'Вставляется в оружие', en: 'Goes into a weapon', uk: 'Вставляється у зброю', es: 'Se engarza en el arma', tr: 'Silaha takılır', pt: 'Encaixa na arma' },
  shopRareRuneADesc: { ru: 'Вставляется в броню', en: 'Goes into armor', uk: 'Вставляється у броню', es: 'Se engarza en la armadura', tr: 'Zırha takılır', pt: 'Encaixa na armadura' },
  shopRareRuneRolled: { ru: 'Статы — случайные, как при ковке', en: 'Random stats, as when forged', uk: 'Стати — випадкові, як під час кування', es: 'Estadísticas aleatorias, como al forjar', tr: 'Rastgele özellikler, dövmedeki gibi', pt: 'Atributos aleatórios, como na forja' },
  shopRareShardsDesc: { ru: '{n} звёздных осколков — для героической заточки, помощников и звёзд', en: '{n} star shards — for heroic enhancement, helpers and stars', uk: '{n} зоряних уламків — для героїчного заточення, помічників і зірок', es: '{n} fragmentos estelares: para mejora heroica, ayudantes y estrellas', tr: '{n} yıldız parçası — kahramanca güçlendirme, yardımcılar ve yıldızlar için', pt: '{n} fragmentos estelares — para aprimoramento heroico, ajudantes e estrelas' },
  shopRareStockLbl: { ru: 'Осталось на сервере', en: 'Left on the server', uk: 'Залишилось на сервері', es: 'Quedan en el servidor', tr: 'Sunucuda kalan', pt: 'Restam no servidor' },
  shopRareWeekly: { ru: 'Можно купить 1 раз в неделю', en: 'Can be bought once a week', uk: 'Можна купити 1 раз на тиждень', es: 'Se puede comprar una vez por semana', tr: 'Haftada bir kez alınabilir', pt: 'Pode ser comprado uma vez por semana' },
  shopRareWeekUsed: { ru: 'Уже куплено на этой неделе — снова с понедельника', en: 'Already bought this week — again from Monday', uk: 'Уже куплено цього тижня — знову з понеділка', es: 'Ya comprado esta semana: de nuevo desde el lunes', tr: 'Bu hafta alındı — pazartesiden itibaren tekrar', pt: 'Já comprado nesta semana — de novo a partir de segunda' },
  shopRareSoldOut: { ru: 'Раскуплено', en: 'Sold out', uk: 'Розкуплено', es: 'Agotado', tr: 'Tükendi', pt: 'Esgotado' },
  shopRareBoughtWeek: { ru: 'Куплено', en: 'Bought', uk: 'Куплено', es: 'Comprado', tr: 'Alındı', pt: 'Comprado' },
  shopRareTagLimited: { ru: '5 на сервер', en: '5 per server', uk: '5 на сервер', es: '5 por servidor', tr: 'Sunucuya 5', pt: '5 por servidor' },
  shopRareTagWeekly: { ru: 'Раз в неделю', en: 'Weekly', uk: 'Раз на тиждень', es: 'Semanal', tr: 'Haftalık', pt: 'Semanal' },
  gramShopBalanceFmt: { ru: 'Баланс: {bal} GRAM', en: 'Balance: {bal} GRAM', uk: 'Баланс: {bal} GRAM', es: 'Saldo: {bal} GRAM', tr: 'Bakiye: {bal} GRAM', pt: 'Saldo: {bal} GRAM' },
  affordableBuyBtn: { ru: 'Купить', en: 'Buy', uk: 'Купити', es: 'Comprar', tr: 'Satın Al', pt: 'Comprar' },
  notEnoughBtn: { ru: 'Мало', en: "Can't afford", uk: 'Мало', es: 'Insuficiente', tr: 'Yetersiz', pt: 'Insuficiente' },
  seasonTicketOwnedBtn: { ru: 'Куплено', en: 'Owned', uk: 'Куплено', es: 'Adquirido', tr: 'Alındı', pt: 'Adquirido' },
  gramShopGoldSuffix: { ru: 'зол.', en: 'gold', uk: 'зол.', es: 'oro', tr: 'altın', pt: 'ouro' },
  bonusSpSuffixShort: { ru: 'ОН', en: 'SP', uk: 'ОН', es: 'PH', tr: 'YP', pt: 'PH' },
  skillBooksTotalLbl: { ru: '{n} книг', en: '{n} books', uk: '{n} книг', es: '{n} libros', tr: '{n} kitap', pt: '{n} livros' },
  fullArmorSetFmt: { ru: '• Полный {rarity} сет', en: '• Full {rarity} set', uk: '• Повний {rarity} сет', es: '• Set {rarity} completo', tr: '• Tam {rarity} set', pt: '• Set {rarity} completo' },
  classWeaponFmt: { ru: '• Оружие {rarity} (по классу)', en: '• {rarity} weapon (class-specific)', uk: '• Зброя {rarity} (за класом)', es: '• Arma {rarity} (según clase)', tr: '• {rarity} silah (sınıfa göre)', pt: '• Arma {rarity} (por classe)' },
  bonusSkillPointsFmt: { ru: '• +{n} очков навыка', en: '• +{n} skill points', uk: '• +{n} очок навички', es: '• +{n} puntos de habilidad', tr: '• +{n} yetenek puanı', pt: '• +{n} pontos de habilidade' },
  classBooksSuffix: { ru: '(по классу)', en: '(class-specific)', uk: '(за класом)', es: '(según clase)', tr: '(sınıfa göre)', pt: '(por classe)' },
  rareBoxesLbl: { ru: 'редких бокса', en: 'rare boxes', uk: 'рідкісних бокси', es: 'cajas raras', tr: 'nadir kutu', pt: 'caixas raras' },
  uncommonBoxesLbl: { ru: 'необычных бокса', en: 'uncommon boxes', uk: 'незвичайних бокси', es: 'cajas poco comunes', tr: 'nadir olmayan kutu', pt: 'caixas incomuns' },
  gramPkgLabel_pkg1: { ru: 'Стартовый', en: 'Starter', uk: 'Стартовий', es: 'Inicial', tr: 'Başlangıç', pt: 'Inicial' },
  gramPkgLabel_pkg5: { ru: 'Базовый', en: 'Basic', uk: 'Базовий', es: 'Básico', tr: 'Temel', pt: 'Básico' },
  gramPkgLabel_pkg10: { ru: 'Стандарт', en: 'Standard', uk: 'Стандарт', es: 'Estándar', tr: 'Standart', pt: 'Padrão' },
  gramPkgLabel_pkg50: { ru: 'Элитный', en: 'Elite', uk: 'Елітний', es: 'Élite', tr: 'Elit', pt: 'Elite' },
  gramPkgLabel_pkg100: { ru: 'Легендарный', en: 'Legendary', uk: 'Легендарний', es: 'Legendario', tr: 'Efsanevi', pt: 'Lendário' },
  gramPkgLabel_pkg600: { ru: 'Эпический', en: 'Epic', uk: 'Епічний', es: 'Épico', tr: 'Epik', pt: 'Épico' },
  gramPkgLabel_books_weapon: { ru: 'Книги и оружие', en: 'Books & Weapon', uk: 'Книги і зброя', es: 'Libros y arma', tr: 'Kitaplar ve Silah', pt: 'Livros e Arma' },
  gramPkgLabel_potions_gold: { ru: 'Зелья и золото', en: 'Potions & Gold', uk: 'Зілля і золото', es: 'Pociones y oro', tr: 'İksirler ve Altın', pt: 'Poções e Ouro' },
  gramPkgLabel_liberty_bag: { ru: '700 Либерти', en: '700 Liberty', uk: '700 Ліберті', es: '700 Libertad', tr: '700 Liberty', pt: '700 Liberdade' },
  mailBonusBtn: { ru: 'Письмо', en: 'Mail', uk: 'Лист', es: 'Carta', tr: 'Mektup', pt: 'Carta' },
  mailBonusTitle: { ru: 'Письмо', en: 'Mail', uk: 'Лист', es: 'Carta', tr: 'Mektup', pt: 'Carta' },
  mailBonusDesc: { ru: 'Подарок — один раз на аккаунт. Что именно придёт, решает сезонный билет: с ним награда своя, без него своя.', en: 'A gift — one per account. Which one arrives depends on the season ticket: holders get theirs, everyone else gets the other.', uk: 'Подарунок — один раз на акаунт. Що саме прийде, вирішує сезонний квиток: з ним нагорода своя, без нього своя.', es: 'Un regalo, uno por cuenta. Cuál llega lo decide el pase de temporada: con él, una recompensa; sin él, la otra.', tr: 'Bir hediye — hesap başına bir kez. Hangisinin geleceğini sezon bileti belirler: bilet sahibine biri, diğerlerine öteki.', pt: 'Um presente — um por conta. Qual chega depende do passe de temporada: com ele, uma recompensa; sem ele, a outra.' },
  mailBonusFreeHdr: { ru: 'Для всех', en: 'For everyone', uk: 'Для всіх', es: 'Para todos', tr: 'Herkes için', pt: 'Para todos' },
  mailBonusTicketHdr: { ru: 'С сезонным билетом', en: 'With the season ticket', uk: 'Із сезонним квитком', es: 'Con el pase de temporada', tr: 'Sezon biletiyle', pt: 'Com o passe de temporada' },
  mailBonusNeedTicket: { ru: 'нужен билет', en: 'ticket required', uk: 'потрібен квиток', es: 'requiere el pase', tr: 'bilet gerekli', pt: 'requer o passe' },
  mailBonusHaveTicket: { ru: 'у вас есть билет', en: 'you hold the ticket', uk: 'у вас є квиток', es: 'ya tienes el pase', tr: 'biletiniz var', pt: 'você tem o passe' },
  mailBonusClaimBtn: { ru: 'Забрать', en: 'Claim', uk: 'Забрати', es: 'Reclamar', tr: 'Al', pt: 'Resgatar' },
  mailBonusDoneToast: { ru: '✓ Письмо получено!', en: '✓ Mail claimed!', uk: '✓ Лист отримано!', es: '✓ ¡Carta recibida!', tr: '✓ Mektup alındı!', pt: '✓ Carta recebida!' },
  mailBonusDoneTicketToast: { ru: '✓ Награда за сезонный билет!', en: '✓ Season-ticket reward!', uk: '✓ Нагорода за сезонний квиток!', es: '✓ ¡Recompensa del pase de temporada!', tr: '✓ Sezon bileti ödülü!', pt: '✓ Recompensa do passe de temporada!' },
  starterBonusBtn: { ru: 'Бонус', en: 'Bonus', uk: 'Бонус', es: 'Bono', tr: 'Bonus', pt: 'Bônus' },
  eliteBtnLbl: { ru: 'Элитный', en: 'Elite', uk: 'Елітний', es: 'Élite', tr: 'Elit', pt: 'Elite' },
  eliteTitle: { ru: 'Элитный монстр', en: 'Elite monster', uk: 'Елітний монстр', es: 'Monstruo élite', tr: 'Elit canavar', pt: 'Monstro de elite' },
  eliteDesc: { ru: '13 октября с 00:00 до 23:59 (МСК) раз в 60-70 минут в любой локации появляется элитный монстр уровня 1-45: 100 000 здоровья, дроп x10 и 1 GRAM тому, кто его добьёт.', en: 'On October 13, 00:00-23:59 (Moscow), an elite monster of level 1-45 appears in any location every 60-70 minutes: 100,000 HP, x10 drops and 1 GRAM for the finishing blow.', uk: '13 жовтня з 00:00 до 23:59 (МСК) кожні 60-70 хвилин у будь-якій локації з\'являється елітний монстр рівня 1-45: 100 000 здоров\'я, дроп x10 і 1 GRAM тому, хто його доб\'є.', es: 'El 13 de octubre, de 00:00 a 23:59 (Moscú), aparece un monstruo élite de nivel 1-45 en cualquier zona cada 60-70 minutos: 100 000 de vida, botín x10 y 1 GRAM para quien lo remate.', tr: '13 Ekim 00:00-23:59 (Moskova) arasında her 60-70 dakikada bir herhangi bir bölgede 1-45 seviye elit canavar çıkar: 100 000 can, x10 ganimet ve son vuruşu yapana 1 GRAM.', pt: 'Em 13 de outubro, das 00:00 às 23:59 (Moscou), um monstro de elite de nível 1-45 surge em qualquer local a cada 60-70 minutos: 100 000 de vida, drop x10 e 1 GRAM para quem der o golpe final.' },
  eliteStartsIn: { ru: 'До начала', en: 'Starts in', uk: 'До початку', es: 'Empieza en', tr: 'Başlamasına', pt: 'Começa em' },
  eliteEndsIn: { ru: 'Событие идёт · до конца', en: 'Live · ends in', uk: 'Подія триває · до кінця', es: 'En curso · termina en', tr: 'Devam ediyor · bitişe', pt: 'Ao vivo · termina em' },
  eliteOver: { ru: 'Событие завершено', en: 'Event is over', uk: 'Подію завершено', es: 'Evento terminado', tr: 'Etkinlik bitti', pt: 'Evento encerrado' },
  eliteDateLbl: { ru: '13 октября · 00:00–23:59 МСК', en: 'October 13 · 00:00–23:59 Moscow', uk: '13 жовтня · 00:00–23:59 МСК', es: '13 de octubre · 00:00–23:59 Moscú', tr: '13 Ekim · 00:00–23:59 Moskova', pt: '13 de outubro · 00:00–23:59 Moscou' },
  eliteDaysShort: { ru: 'д', en: 'd', uk: 'д', es: 'd', tr: 'g', pt: 'd' },
  eliteAliveNow: { ru: 'Монстр сейчас здесь:', en: 'The monster is now in:', uk: 'Монстр зараз тут:', es: 'El monstruo está en:', tr: 'Canavar şu an burada:', pt: 'O monstro está em:' },
  eliteNextIn: { ru: 'Следующий через', en: 'Next one in', uk: 'Наступний через', es: 'El siguiente en', tr: 'Sonraki', pt: 'Próximo em' },
  eliteRewardsHdr: { ru: 'Награды', en: 'Rewards', uk: 'Нагороди', es: 'Recompensas', tr: 'Ödüller', pt: 'Recompensas' },
  eliteRewGram: { ru: 'за последний удар', en: 'for the final blow', uk: 'за останній удар', es: 'por el golpe final', tr: 'son vuruşa', pt: 'pelo golpe final' },
  eliteRewDrop: { ru: 'шанс дропа', en: 'drop chance', uk: 'шанс дропу', es: 'prob. de botín', tr: 'düşme şansı', pt: 'chance de drop' },
  eliteRewHp: { ru: 'здоровья', en: 'HP', uk: 'здоров’я', es: 'de vida', tr: 'can', pt: 'de vida' },
  eliteRewSize: { ru: 'размер', en: 'size', uk: 'розмір', es: 'tamaño', tr: 'boyut', pt: 'tamanho' },
  eliteMonstersHdr: { ru: 'Кем может стать (ур. 1–45)', en: 'Who it can be (lv. 1–45)', uk: 'Ким може стати (рів. 1–45)', es: 'Quién puede ser (niv. 1–45)', tr: 'Ne olabilir (sv. 1–45)', pt: 'Quem pode ser (nív. 1–45)' },
  eliteWhereHdr: { ru: 'Где искать', en: 'Where to look', uk: 'Де шукати', es: 'Dónde buscar', tr: 'Nerede aranır', pt: 'Onde procurar' },
  eliteRulesHdr: { ru: 'Правила', en: 'Rules', uk: 'Правила', es: 'Reglas', tr: 'Kurallar', pt: 'Regras' },
  eliteRule1: { ru: 'Один на весь сервер', en: 'One per server', uk: 'Один на весь сервер', es: 'Uno por servidor', tr: 'Sunucu başına bir tane', pt: 'Um por servidor' },
  eliteRule2: { ru: 'Появляется через 60–70 минут после гибели предыдущего', en: 'Respawns 60–70 minutes after the previous one dies', uk: 'З’являється через 60–70 хвилин після загибелі попереднього', es: 'Reaparece 60–70 minutos después de morir el anterior', tr: 'Öncekinin ölümünden 60–70 dk sonra çıkar', pt: 'Reaparece 60–70 minutos após a morte do anterior' },
  eliteRule3: { ru: 'Светится красным и в 3 раза больше обычного', en: 'Glows red and is 3× bigger than usual', uk: 'Світиться червоним і втричі більший за звичайного', es: 'Brilla en rojo y es 3× más grande', tr: 'Kırmızı parlar ve 3 kat büyüktür', pt: 'Brilha em vermelho e é 3× maior' },
  eliteRatingHdr: { ru: 'Рейтинг охотников', en: 'Hunter ranking', uk: 'Рейтинг мисливців', es: 'Ranking de cazadores', tr: 'Avcı sıralaması', pt: 'Ranking de caçadores' },
  eliteFloorFmt: { ru: '{n} этаж', en: 'Floor {n}', uk: '{n} поверх', es: 'Piso {n}', tr: '{n}. kat', pt: 'Andar {n}' },
  eliteSeasonRoomsLbl: { ru: 'Сезонные комнаты', en: 'Season rooms', uk: 'Сезонні кімнати', es: 'Salas de temporada', tr: 'Sezon odaları', pt: 'Salas de temporada' },
  eliteHudLive: { ru: 'ИДЁТ', en: 'LIVE', uk: 'ТРИВАЄ', es: 'EN VIVO', tr: 'CANLI', pt: 'AO VIVO' },
  eliteHudFarm1: { ru: 'Фарм 1', en: 'Farm 1', uk: 'Ферм 1', es: 'Farm 1', tr: 'Farm 1', pt: 'Farm 1' },
  eliteHudFarm2: { ru: 'Фарм 2', en: 'Farm 2', uk: 'Ферм 2', es: 'Farm 2', tr: 'Farm 2', pt: 'Farm 2' },
  eliteHudSeason1: { ru: 'Сезон 1', en: 'Season 1', uk: 'Сезон 1', es: 'Temp. 1', tr: 'Sezon 1', pt: 'Temp. 1' },
  eliteHudSeason2: { ru: 'Сезон 2', en: 'Season 2', uk: 'Сезон 2', es: 'Temp. 2', tr: 'Sezon 2', pt: 'Temp. 2' },
  eliteKillsLbl: { ru: 'убийств', en: 'kills', uk: 'вбивств', es: 'muertes', tr: 'öldürme', pt: 'abates' },
  eliteMyRankFmt: { ru: 'Ваше место: {rank} · убийств: {n}', en: 'Your rank: {rank} · kills: {n}', uk: 'Ваше місце: {rank} · вбивств: {n}', es: 'Tu puesto: {rank} · muertes: {n}', tr: 'Sıranız: {rank} · öldürme: {n}', pt: 'Sua posição: {rank} · abates: {n}' },
  eliteNoKillsYet: { ru: 'Вы ещё не убили ни одного элитного монстра', en: 'You have not killed an elite monster yet', uk: 'Ви ще не вбили жодного елітного монстра', es: 'Aún no has matado ningún monstruo élite', tr: 'Henüz hiç elit canavar öldürmediniz', pt: 'Você ainda não matou nenhum monstro de elite' },
  eliteEmpty: { ru: 'Пока никто не убил элитного монстра', en: 'Nobody has killed an elite monster yet', uk: 'Поки ніхто не вбив елітного монстра', es: 'Nadie ha matado aún un monstruo élite', tr: 'Henüz kimse elit canavar öldürmedi', pt: 'Ninguém matou um monstro de elite ainda' },
  starterBonusTitle: { ru: 'Набор новичка', en: 'Starter kit', uk: 'Набір новачка', es: 'Kit de inicio', tr: 'Başlangıç seti', pt: 'Kit inicial' },
  starterBonusDesc: { ru: 'Бесплатный набор — выдаётся один раз на аккаунт. Оружие подбирается под ваш класс.', en: 'A free kit — one per account. The weapon matches your class.', uk: 'Безкоштовний набір — видається один раз на акаунт. Зброя добирається під ваш клас.', es: 'Un kit gratuito, uno por cuenta. El arma corresponde a tu clase.', tr: 'Ücretsiz set — hesap başına bir kez. Silah sınıfınıza göre seçilir.', pt: 'Um kit gratuito — um por conta. A arma corresponde à sua classe.' },
  starterBonusBuffFmt: { ru: '+ «Награда новичка»: опыт ×{xp}, атака ×{atk}, защита ×{def} на {days} дн.', en: '+ "Newbie reward": ×{xp} XP, ×{atk} ATK, ×{def} DEF for {days} days', uk: '+ «Нагорода новачка»: досвід ×{xp}, атака ×{atk}, захист ×{def} на {days} дн.', es: '+ "Recompensa de novato": XP ×{xp}, ATQ ×{atk}, DEF ×{def} durante {days} días', tr: '+ "Acemi ödülü": ×{xp} XP, ×{atk} saldırı, ×{def} savunma, {days} gün', pt: '+ "Recompensa de novato": XP ×{xp}, ATQ ×{atk}, DEF ×{def} por {days} dias' },
  starterBonusClaimBtn: { ru: 'Забрать', en: 'Claim', uk: 'Забрати', es: 'Reclamar', tr: 'Al', pt: 'Resgatar' },
  starterBonusDoneToast: { ru: '✓ Набор новичка получен!', en: '✓ Starter kit claimed!', uk: '✓ Набір новачка отримано!', es: '✓ ¡Kit de inicio reclamado!', tr: '✓ Başlangıç seti alındı!', pt: '✓ Kit inicial resgatado!' },
  goldAmountFmt: { ru: '• {n} золота', en: '• {n} gold', uk: '• {n} золота', es: '• {n} de oro', tr: '• {n} altın', pt: '• {n} de ouro' },
  eachPotionFmt: { ru: '• {n}× каждое зелье (6 видов)', en: '• {n}× of each potion (6 kinds)', uk: '• {n}× кожне зілля (6 видів)', es: '• {n}× de cada poción (6 tipos)', tr: '• her iksirden {n}× (6 çeşit)', pt: '• {n}× de cada poção (6 tipos)' },
  costLbl: { ru: 'Стоимость', en: 'Cost', uk: 'Вартість', es: 'Costo', tr: 'Maliyet', pt: 'Custo' },
  packageFallbackLbl: { ru: 'Пакет', en: 'Package', uk: 'Пакет', es: 'Paquete', tr: 'Paket', pt: 'Pacote' },
  pkgBoughtToast: { ru: '✓ {lbl} куплен!', en: '✓ {lbl} purchased!', uk: '✓ {lbl} придбано!', es: '✓ ¡{lbl} comprado!', tr: '✓ {lbl} satın alındı!', pt: '✓ {lbl} comprado!' },
  purchaseErrorLbl: { ru: 'Ошибка покупки', en: 'Purchase error', uk: 'Помилка покупки', es: 'Error de compra', tr: 'Satın alma hatası', pt: 'Erro na compra' },
  specialChooseBtn: { ru: 'Выбрать', en: 'Choose', uk: 'Обрати', es: 'Elegir', tr: 'Seç', pt: 'Escolher' },
  shopTierStarter:   { ru: 'Стартовый',    en: 'Starter',    uk: 'Стартовий',    es: 'Inicial',      tr: 'Başlangıç',  pt: 'Inicial' },
  shopTierBasic:     { ru: 'Базовый',      en: 'Basic',      uk: 'Базовий',      es: 'Básico',       tr: 'Temel',      pt: 'Básico' },
  shopTierAdvanced:  { ru: 'Продвинутый',  en: 'Advanced',   uk: 'Просунутий',   es: 'Avanzado',     tr: 'Gelişmiş',   pt: 'Avançado' },
  shopTierExcellent: { ru: 'Превосходный', en: 'Excellent',  uk: 'Відмінний',    es: 'Excelente',    tr: 'Mükemmel',   pt: 'Excelente' },
  shopTierTop:       { ru: 'Топовый',      en: 'Top',        uk: 'Топовий',      es: 'Superior',     tr: 'En İyi',     pt: 'Top' },
  shopTierAdmin:     { ru: 'Админский',    en: 'Admin',      uk: 'Адмінський',   es: 'Admin',        tr: 'Yönetici',   pt: 'Admin' },
  petChoiceLbl: { ru: 'Питомец', en: 'Pet', uk: 'Улюбленець', es: 'Mascota', tr: 'Evcil hayvan', pt: 'Mascote' },
  petPickerHint: { ru: 'Выберите питомца', en: 'Choose a pet', uk: 'Оберіть улюбленця', es: 'Elige una mascota', tr: 'Bir evcil hayvan seç', pt: 'Escolha um mascote' },
  refLinkCardTitle: { ru: 'Ваша реферальная ссылка', en: 'Your referral link', uk: 'Ваше реферальне посилання', es: 'Tu enlace de referido', tr: 'Referans bağlantın', pt: 'Seu link de indicação' },
  copyBtn: { ru: 'Копировать', en: 'Copy', uk: 'Копіювати', es: 'Copiar', tr: 'Kopyala', pt: 'Copiar' },
  copiedLbl: { ru: 'Скопировано!', en: 'Copied!', uk: 'Скопійовано!', es: '¡Copiado!', tr: 'Kopyalandı!', pt: 'Copiado!' },
  refBonusHintFmt: { ru: 'За каждый депозит друга вы получаете {pct}', en: 'You get {pct} on every deposit a friend makes', uk: 'За кожен депозит друга ви отримуєте {pct}', es: 'Recibes {pct} en cada depósito de un amigo', tr: 'Bir arkadaşın her yatırımından {pct} kazanırsın', pt: 'Você recebe {pct} a cada depósito de um amigo' },
  friendsCountLbl: { ru: 'Друзей', en: 'Friends', uk: 'Друзів', es: 'Amigos', tr: 'Arkadaş', pt: 'Amigos' },
  gramReceivedLbl: { ru: 'GRAM получено', en: 'GRAM received', uk: 'GRAM отримано', es: 'GRAM recibido', tr: 'Alınan GRAM', pt: 'GRAM recebido' },
  friendsSortLvl: { ru: 'Уровень', en: 'Level', uk: 'Рівень', es: 'Nivel', tr: 'Seviye', pt: 'Nível' },
  friendsSortIncome: { ru: 'Доход', en: 'Income', uk: 'Дохід', es: 'Ingresos', tr: 'Gelir', pt: 'Renda' },
  friendsListHdr: { ru: 'Список друзей', en: 'Friends List', uk: 'Список друзів', es: 'Lista de Amigos', tr: 'Arkadaş Listesi', pt: 'Lista de Amigos' },
  noFriendsInvitedHint: { ru: 'Пока нет приглашённых друзей', en: 'No friends invited yet', uk: 'Поки немає запрошених друзів', es: 'Aún no hay amigos invitados', tr: 'Henüz davet edilen arkadaş yok', pt: 'Ainda não há amigos convidados' },
  sendLinkHint: { ru: 'Отправьте ссылку и получайте бонусы', en: 'Send the link and earn bonuses', uk: 'Надішліть посилання та отримуйте бонуси', es: 'Envía el enlace y gana bonos', tr: 'Bağlantıyı gönder ve bonus kazan', pt: 'Envie o link e ganhe bônus' },
  playerFallbackLbl: { ru: 'игрок', en: 'player', uk: 'гравець', es: 'jugador', tr: 'oyuncu', pt: 'jogador' },
  friendJoinedToast: { ru: 'Друг @{u} присоединился!', en: 'Friend @{u} joined!', uk: 'Друг @{u} приєднався!', es: '¡Tu amigo @{u} se unió!', tr: 'Arkadaşın @{u} katıldı!', pt: 'Amigo @{u} entrou!' },
  refBonusReceivedToast: { ru: '+{n} GRAM от реферала @{u}', en: '+{n} GRAM from referral @{u}', uk: '+{n} GRAM від реферала @{u}', es: '+{n} GRAM de referido @{u}', tr: 'Referans @{u}\'den +{n} GRAM', pt: '+{n} GRAM de indicado @{u}' },
  airdropCollectHint: { ru: 'Собирайте монеты Liberty', en: 'Collect Liberty coins', uk: 'Збирайте монети Liberty', es: 'Recolecta monedas Liberty', tr: 'Liberty parası topla', pt: 'Colete moedas Liberty' },
  gramWalletHdr: { ru: 'Кошелёк TON', en: 'TON wallet', uk: 'Гаманець TON', es: 'Cartera TON', tr: 'TON cüzdanı', pt: 'Carteira TON' },
  tcNotConnectedHint: { ru: 'Подключите кошелёк — пополнение и вывод в один тап', en: 'Connect a wallet — deposit and withdraw in one tap', uk: 'Підключіть гаманець — поповнення та виведення в один тап', es: 'Conecta una cartera: depositar y retirar en un toque', tr: 'Bir cüzdan bağla — tek dokunuşla yatır ve çek', pt: 'Conecte uma carteira — depositar e sacar em um toque' },
  tcUnlinkConfirmToast: { ru: 'Кошелёк отвязан', en: 'Wallet unlinked', uk: 'Гаманець відв\'язано', es: 'Cartera desvinculada', tr: 'Cüzdan bağlantısı kaldırıldı', pt: 'Carteira desvinculada' },
  tcAddressLbl: { ru: 'Адрес', en: 'Address', uk: 'Адреса', es: 'Dirección', tr: 'Adres', pt: 'Endereço' },
  gramAvailableLbl: { ru: 'Доступно', en: 'Available', uk: 'Доступно', es: 'Disponible', tr: 'Kullanılabilir', pt: 'Disponível' },
  txExpiredLbl: { ru: 'Истёк', en: 'Expired', uk: 'Минув', es: 'Expirado', tr: 'Süresi doldu', pt: 'Expirado' },
  txForfeitedLbl: { ru: 'Аннулировано', en: 'Forfeited', uk: 'Анульовано', es: 'Anulado', tr: 'İptal edildi', pt: 'Anulado' },
  txMemoLbl: { ru: 'Код', en: 'Code', uk: 'Код', es: 'Código', tr: 'Kod', pt: 'Código' },
  airdropSoonLbl: { ru: 'Скоро', en: 'Soon', uk: 'Скоро', es: 'Pronto', tr: 'Yakında', pt: 'Em breve' },
  gramBalanceLbl: { ru: 'Баланс GRAM', en: 'GRAM Balance', uk: 'Баланс GRAM', es: 'Saldo GRAM', tr: 'GRAM Bakiyesi', pt: 'Saldo GRAM' },
  // No arrow glyph in the label any more: the button carries a real inlined
  // SVG icon now (_gramIconDeposit), and '↓ ↓ Пополнить' is what you get when a
  // text arrow survives alongside it.
  depositBtn: { ru: 'Пополнить', en: 'Deposit', uk: 'Поповнити', es: 'Depositar', tr: 'Yatır', pt: 'Depositar' },
  withdrawBtn: { ru: 'Вывести', en: 'Withdraw', uk: 'Вивести', es: 'Retirar', tr: 'Çek', pt: 'Sacar' },
  txHistoryHdr: { ru: 'История операций', en: 'Transaction History', uk: 'Історія операцій', es: 'Historial de Transacciones', tr: 'İşlem Geçmişi', pt: 'Histórico de Transações' },
  noTxYetHint: { ru: 'Операций пока нет', en: 'No transactions yet', uk: 'Операцій поки немає', es: 'Aún no hay transacciones', tr: 'Henüz işlem yok', pt: 'Ainda não há transações' },
  txDoneLbl: { ru: '✓ Выполнено', en: '✓ Done', uk: '✓ Виконано', es: '✓ Completado', tr: '✓ Tamamlandı', pt: '✓ Concluído' },
  txRejectedLbl: { ru: '✕ Отклонено', en: '✕ Rejected', uk: '✕ Відхилено', es: '✕ Rechazado', tr: '✕ Reddedildi', pt: '✕ Rejeitado' },
  txWaitingLbl: { ru: '⏳ Ожидание', en: '⏳ Waiting', uk: '⏳ Очікування', es: '⏳ Esperando', tr: '⏳ Bekleniyor', pt: '⏳ Aguardando' },
  depositTypeLbl: { ru: 'Пополнение', en: 'Deposit', uk: 'Поповнення', es: 'Depósito', tr: 'Yatırma', pt: 'Depósito' },
  withdrawTypeLbl: { ru: 'Вывод', en: 'Withdrawal', uk: 'Виведення', es: 'Retiro', tr: 'Çekme', pt: 'Saque' },
  depositModalTitle: { ru: 'Пополнение GRAM', en: 'Deposit GRAM', uk: 'Поповнення GRAM', es: 'Depositar GRAM', tr: 'GRAM Yatır', pt: 'Depositar GRAM' },
  transferToWalletHint: { ru: 'Переведите GRAM на адрес кошелька:', en: 'Transfer GRAM to this wallet address:', uk: 'Переведіть GRAM на адресу гаманця:', es: 'Transfiere GRAM a esta dirección de billetera:', tr: 'GRAM\'ı bu cüzdan adresine transfer et:', pt: 'Transfira GRAM para este endereço de carteira:' },
  memoRequiredHint: { ru: 'Обязательно укажите MEMO (комментарий):', en: 'Be sure to include the MEMO (comment):', uk: "Обов'язково вкажіть MEMO (коментар):", es: 'Asegúrate de incluir el MEMO (comentario):', tr: 'MEMO (yorum) eklemeyi unutma:', pt: 'Certifique-se de incluir o MEMO (comentário):' },
  memoWarnHint: { ru: '⚠ Без мемо перевод не будет зачислен', en: "⚠ Without the memo, the transfer won't be credited", uk: '⚠ Без мемо переказ не буде зараховано', es: '⚠ Sin el memo, la transferencia no se acreditará', tr: '⚠ Memo olmadan transfer hesaba geçmez', pt: '⚠ Sem o memo, a transferência não será creditada' },
  transferAmountHint: { ru: 'Сумма перевода:', en: 'Transfer amount:', uk: 'Сума переказу:', es: 'Monto de la transferencia:', tr: 'Transfer tutarı:', pt: 'Valor da transferência:' },
  enterGramAmountPlaceholder: { ru: 'Введите сумму GRAM', en: 'Enter the GRAM amount', uk: 'Введіть суму GRAM', es: 'Ingresa el monto en GRAM', tr: 'GRAM tutarını gir', pt: 'Digite o valor em GRAM' },
  // ── the deposit code the server issues ────────────────────────────────
  // Shown in place of the code while it is being fetched, and instead of it
  // when it could not be. The modal never invents one to fill the gap: a
  // locally made-up comment is a transfer nothing can match to an account.
  depositCodeLoadingLbl: { ru: 'Получаем код пополнения...', en: 'Getting your deposit code...', uk: 'Отримуємо код поповнення...', es: 'Obteniendo tu código de depósito...', tr: 'Yatırma kodun alınıyor...', pt: 'Obtendo seu código de depósito...' },
  depositCodeErrorMsg: { ru: 'Не удалось получить код пополнения. Не отправляйте перевод без него — он не будет зачислен.', en: "Couldn't get your deposit code. Don't send a transfer without it — it won't be credited.", uk: 'Не вдалося отримати код поповнення. Не надсилайте переказ без нього — його не буде зараховано.', es: 'No se pudo obtener tu código de depósito. No envíes la transferencia sin él — no se acreditará.', tr: 'Yatırma kodun alınamadı. Onsuz transfer gönderme — hesabına geçmez.', pt: 'Não foi possível obter seu código de depósito. Não envie a transferência sem ele — não será creditada.' },
  depositCodeTimeoutMsg: { ru: 'Сервер не ответил. Проверьте связь и повторите.', en: 'The server did not answer. Check your connection and try again.', uk: 'Сервер не відповів. Перевірте зв\'язок і повторіть.', es: 'El servidor no respondió. Revisa tu conexión e inténtalo de nuevo.', tr: 'Sunucu yanıt vermedi. Bağlantını kontrol edip tekrar dene.', pt: 'O servidor não respondeu. Verifique sua conexão e tente novamente.' },
  depositRetryBtn: { ru: 'Повторить', en: 'Try again', uk: 'Повторити', es: 'Reintentar', tr: 'Tekrar dene', pt: 'Tentar novamente' },
  depositCodeWaitToast: { ru: 'Код пополнения ещё не получен', en: 'The deposit code has not arrived yet', uk: 'Код поповнення ще не отримано', es: 'El código de depósito aún no ha llegado', tr: 'Yatırma kodu henüz gelmedi', pt: 'O código de depósito ainda não chegou' },
  depositAutoCreditHint: { ru: 'Перевод зачислится автоматически — обычно в течение минуты после подтверждения сети.', en: 'The transfer is credited automatically — usually within a minute of network confirmation.', uk: 'Переказ зарахується автоматично — зазвичай протягом хвилини після підтвердження мережі.', es: 'La transferencia se acredita automáticamente — normalmente en un minuto tras la confirmación de la red.', tr: 'Transfer otomatik olarak hesabına geçer — genelde ağ onayından sonra bir dakika içinde.', pt: 'A transferência é creditada automaticamente — normalmente em um minuto após a confirmação da rede.' },
  depositMinAmountFmt: { ru: 'Минимальная сумма — {n} TON', en: 'Minimum amount — {n} TON', uk: 'Мінімальна сума — {n} TON', es: 'Monto mínimo — {n} TON', tr: 'Minimum tutar — {n} TON', pt: 'Valor mínimo — {n} TON' },
  depositCodeValidUntilFmt: { ru: 'Код действует до {n}', en: 'Code valid until {n}', uk: 'Код дійсний до {n}', es: 'Código válido hasta {n}', tr: 'Kod {n} tarihine kadar geçerli', pt: 'Código válido até {n}' },
  depositCodeLeftFmt: { ru: 'осталось {n}', en: '{n} left', uk: 'залишилось {n}', es: 'quedan {n}', tr: '{n} kaldı', pt: 'restam {n}' },
  depositCodeExpiredTitle: { ru: 'Срок этого кода истёк', en: 'This code has run out', uk: 'Строк цього коду вичерпано', es: 'Este código ha caducado', tr: 'Bu kodun süresi doldu', pt: 'Este código expirou' },
  depositCodeExpiredDesc: { ru: 'Обновите его — код останется прежним, продлится только срок. Уже отправленный перевод зачислится в любом случае.', en: 'Refresh it — the code stays the same, only the window is extended. A transfer already sent is credited either way.', uk: 'Оновіть його — код лишиться тим самим, продовжиться лише строк. Уже надісланий переказ буде зараховано в будь-якому разі.', es: 'Actualízalo: el código no cambia, solo se amplía el plazo. Una transferencia ya enviada se acredita igualmente.', tr: 'Yenile — kod aynı kalır, yalnızca süresi uzar. Zaten gönderilmiş transfer yine de hesaba geçer.', pt: 'Atualize — o código continua o mesmo, só o prazo é estendido. Uma transferência já enviada é creditada de qualquer forma.' },
  depositCodeRefreshBtn: { ru: 'Обновить код', en: 'Refresh code', uk: 'Оновити код', es: 'Actualizar código', tr: 'Kodu yenile', pt: 'Atualizar código' },
  joyAlphaTitle: { ru: 'Прозрачность джойстика', en: 'Joystick opacity', uk: 'Прозорість джойстика', es: 'Opacidad del joystick', tr: 'Joystick saydamlığı', pt: 'Opacidade do joystick' },
  joyAlphaHint: { ru: 'Джойстик лежит поверх мира. Чем ниже, тем лучше видно, куда идёшь.', en: 'The stick sits over the world. Lower it to see where you are going.', uk: 'Джойстик лежить поверх світу. Чим нижче, тим краще видно, куди йдеш.', es: 'El joystick va sobre el mundo. Bájalo para ver hacia dónde vas.', tr: 'Joystick dünyanın üstünde durur. Düşürünce nereye gittiğin daha iyi görünür.', pt: 'O joystick fica sobre o mundo. Diminua para ver para onde você vai.' },
  closeLbl: { ru: 'Закрыть', en: 'Close', uk: 'Закрити', es: 'Cerrar', tr: 'Kapat', pt: 'Fechar' },
  // ── the deposit landing ───────────────────────────────────────────────────
  // What the player sees the instant 'gramDepositCredited' arrives. It is the
  // only confirmation there is now: nothing in the client can tell the money
  // moved, so if this is not shown the deposit is invisible until the player
  // happens to reopen the tab and read the balance.
  depositWatchingTitle: { ru: 'Ждём ваш перевод', en: 'Waiting for your transfer', uk: 'Чекаємо ваш переказ', es: 'Esperando tu transferencia', tr: 'Transferini bekliyoruz', pt: 'Aguardando sua transferência' },
  depositWatchingDesc: { ru: 'Окно можно закрыть — зачисление придёт в любом случае.', en: 'You can close this — the credit arrives either way.', uk: 'Вікно можна закрити — зарахування прийде в будь-якому разі.', es: 'Puedes cerrar esto: el abono llegará igualmente.', tr: 'Bunu kapatabilirsin — yükleme yine de gelir.', pt: 'Pode fechar — o crédito chega de qualquer forma.' },
  depositSafeNote: { ru: 'Ничего не потеряется: сканер сети досчитает перевод, даже если подтверждение задержится.', en: 'Nothing is lost: the chain scanner picks the transfer up even if confirmation is slow.', uk: 'Нічого не загубиться: сканер мережі дорахує переказ, навіть якщо підтвердження затримається.', es: 'Nada se pierde: el escáner de la red registra la transferencia aunque la confirmación tarde.', tr: 'Hiçbir şey kaybolmaz: ağ tarayıcısı onay gecikse bile transferi yakalar.', pt: 'Nada se perde: o scanner da rede registra a transferência mesmo se a confirmação demorar.' },
  depositCreditedTitle: { ru: 'Пополнение зачислено', en: 'Deposit credited', uk: 'Поповнення зараховано', es: 'Depósito acreditado', tr: 'Yatırma hesabına geçti', pt: 'Depósito creditado' },
  depositCreditedAmountFmt: { ru: '+{n} GRAM', en: '+{n} GRAM', uk: '+{n} GRAM', es: '+{n} GRAM', tr: '+{n} GRAM', pt: '+{n} GRAM' },
  depositNewBalanceFmt: { ru: 'Новый баланс — {n} GRAM', en: 'New balance — {n} GRAM', uk: 'Новий баланс — {n} GRAM', es: 'Nuevo saldo — {n} GRAM', tr: 'Yeni bakiye — {n} GRAM', pt: 'Novo saldo — {n} GRAM' },
  depositAnotherBtn: { ru: 'Пополнить ещё', en: 'Deposit again', uk: 'Поповнити ще', es: 'Depositar otra vez', tr: 'Tekrar yatır', pt: 'Depositar de novo' },
  depositDoneBtn: { ru: 'Готово', en: 'Done', uk: 'Готово', es: 'Listo', tr: 'Tamam', pt: 'Pronto' },
  depositTxHashLbl: { ru: 'Транзакция', en: 'Transaction', uk: 'Транзакція', es: 'Transacción', tr: 'İşlem', pt: 'Transação' },
  // ── signed, not yet credited ───────────────────────────────────────────
  // The state between the wallet's confirmation and the chain scanner's. It
  // says how long the ordinary case takes and that the window may be closed,
  // because a player who thinks they must stand and watch reads a two-minute
  // confirmation as a hang.
  depositSentTitle: { ru: 'Перевод отправлен', en: 'Transfer sent', uk: 'Переказ надіслано', es: 'Transferencia enviada', tr: 'Transfer gönderildi', pt: 'Transferência enviada' },
  depositSentAmountFmt: { ru: '{n} GRAM', en: '{n} GRAM', uk: '{n} GRAM', es: '{n} GRAM', tr: '{n} GRAM', pt: '{n} GRAM' },
  depositSentCodeFmt: { ru: 'Код {n}', en: 'Code {n}', uk: 'Код {n}', es: 'Código {n}', tr: 'Kod {n}', pt: 'Código {n}' },
  depositSentDesc: { ru: 'Ждём зачисления. Обычно это занимает меньше минуты. Окно можно закрыть — GRAM придут в любом случае.', en: 'Waiting for the credit. It usually takes under a minute. You can close this — the GRAM arrive either way.', uk: 'Чекаємо на зарахування. Зазвичай це займає менше хвилини. Вікно можна закрити — GRAM надійдуть у будь-якому разі.', es: 'Esperando el abono. Normalmente tarda menos de un minuto. Puedes cerrar esto: los GRAM llegarán igualmente.', tr: 'Yüklemeyi bekliyoruz. Genellikle bir dakikadan kısa sürer. Bunu kapatabilirsin — GRAM yine de gelir.', pt: 'Aguardando o crédito. Normalmente leva menos de um minuto. Pode fechar — os GRAM chegam de qualquer forma.' },
  // Past three minutes. Late, not lost — and the note under it is the part
  // that has to be true: the intent stays matchable for seven days.
  depositSlowTitle: { ru: 'Зачисление задерживается', en: 'The credit is taking longer', uk: 'Зарахування затримується', es: 'El abono está tardando', tr: 'Yükleme gecikiyor', pt: 'O crédito está demorando' },
  depositSlowDesc: { ru: 'Перевод ещё не найден в сети. Так бывает: подтверждение иногда идёт дольше обычного.', en: 'The transfer has not turned up on the network yet. It happens — confirmation is sometimes slower than usual.', uk: 'Переказ ще не знайдено в мережі. Так буває: підтвердження іноді йде довше за звичайне.', es: 'La transferencia aún no aparece en la red. Pasa: a veces la confirmación tarda más de lo normal.', tr: 'Transfer ağda henüz görünmedi. Olur — onay bazen normalden uzun sürer.', pt: 'A transferência ainda não apareceu na rede. Acontece: a confirmação às vezes demora mais que o normal.' },
  depositSlowNote: { ru: 'Код остаётся действительным несколько дней. Как только перевод найдётся, GRAM зачислятся сами — даже если закрыть окно.', en: 'The code stays valid for several days. As soon as the transfer turns up the GRAM are credited on their own — even with this window closed.', uk: 'Код залишається дійсним кілька днів. Щойно переказ знайдеться, GRAM зарахуються самі — навіть якщо закрити вікно.', es: 'El código sigue siendo válido varios días. En cuanto aparezca la transferencia, los GRAM se acreditan solos, incluso con esta ventana cerrada.', tr: 'Kod birkaç gün geçerli kalır. Transfer göründüğü anda GRAM kendiliğinden yüklenir — bu pencere kapalı olsa bile.', pt: 'O código continua válido por vários dias. Assim que a transferência aparecer, os GRAM são creditados sozinhos — mesmo com esta janela fechada.' },
  serviceUnavailableToast: { ru: 'Сервис недоступен', en: 'Service unavailable', uk: 'Сервіс недоступний', es: 'Servicio no disponible', tr: 'Hizmet kullanılamıyor', pt: 'Serviço indisponível' },
  withdrawModalTitle: { ru: 'Вывод GRAM', en: 'Withdraw GRAM', uk: 'Виведення GRAM', es: 'Retirar GRAM', tr: 'GRAM Çek', pt: 'Sacar GRAM' },
  availableFeeFmt: { ru: 'Доступно: {bal} GRAM · Комиссия 10%', en: 'Available: {bal} GRAM · 10% fee', uk: 'Доступно: {bal} GRAM · Комісія 10%', es: 'Disponible: {bal} GRAM · Comisión 10%', tr: 'Kullanılabilir: {bal} GRAM · %10 komisyon', pt: 'Disponível: {bal} GRAM · Taxa de 10%' },
  withdrawAmountHint: { ru: 'Сумма вывода (мин. {n} GRAM):', en: 'Withdrawal amount (min. {n} GRAM):', uk: 'Сума виведення (мін. {n} GRAM):', es: 'Monto a retirar (mín. {n} GRAM):', tr: 'Çekim tutarı (min. {n} GRAM):', pt: 'Valor do saque (mín. {n} GRAM):' },
  gramAmountPlaceholder: { ru: 'Сумма GRAM', en: 'GRAM amount', uk: 'Сума GRAM', es: 'Monto en GRAM', tr: 'GRAM tutarı', pt: 'Valor em GRAM' },
  tonAddrHint: { ru: 'TON-адрес получателя:', en: "Recipient's TON address:", uk: 'TON-адреса отримувача:', es: 'Dirección TON del destinatario:', tr: 'Alıcının TON adresi:', pt: 'Endereço TON do destinatário:' },
  withdrawVipRequiredFmt: { ru: '🔒 Вывод GRAM доступен с VIP {n}', en: '🔒 Withdrawing GRAM requires VIP {n}', uk: '🔒 Виведення GRAM доступне з VIP {n}', es: '🔒 Retirar GRAM requiere VIP {n}', tr: '🔒 GRAM çekmek VIP {n} gerektirir', pt: '🔒 Sacar GRAM requer VIP {n}' },
  submitWithdrawBtn: { ru: 'Подать заявку на вывод', en: 'Submit Withdrawal Request', uk: 'Подати заявку на виведення', es: 'Enviar Solicitud de Retiro', tr: 'Çekim Talebi Gönder', pt: 'Enviar Solicitação de Saque' },
  feeReceiveFmt: { ru: 'Комиссия {fee} GRAM — к получению: {net} GRAM', en: 'Fee {fee} GRAM — you will receive: {net} GRAM', uk: 'Комісія {fee} GRAM — до отримання: {net} GRAM', es: 'Comisión {fee} GRAM — recibirás: {net} GRAM', tr: 'Komisyon {fee} GRAM — alacağın: {net} GRAM', pt: 'Taxa {fee} GRAM — você receberá: {net} GRAM' },
  minWithdrawToast: { ru: 'Минимум {n} GRAM', en: 'Minimum {n} GRAM', uk: 'Мінімум {n} GRAM', es: 'Mínimo {n} GRAM', tr: 'Minimum {n} GRAM', pt: 'Mínimo {n} GRAM' },
  enterTonAddrToast: { ru: 'Введите TON-адрес', en: 'Enter a TON address', uk: 'Введіть TON-адресу', es: 'Ingresa una dirección TON', tr: 'Bir TON adresi gir', pt: 'Digite um endereço TON' },
  notEnoughFundsToast: { ru: 'Недостаточно средств', en: 'Insufficient funds', uk: 'Недостатньо коштів', es: 'Fondos insuficientes', tr: 'Yetersiz bakiye', pt: 'Fundos insuficientes' },
  withdrawRequestCreatedFmt: { ru: 'Заявка на вывод создана — к получению: {net} GRAM', en: 'Withdrawal request created — you will receive: {net} GRAM', uk: 'Заявку на виведення створено — до отримання: {net} GRAM', es: 'Solicitud de retiro creada — recibirás: {net} GRAM', tr: 'Çekim talebi oluşturuldu — alacağın: {net} GRAM', pt: 'Solicitação de saque criada — você receberá: {net} GRAM' },
  equipBtn: { ru: 'Надеть', en: 'Equip', uk: 'Одягнути', es: 'Equipar', tr: 'Kuşan', pt: 'Equipar' },
  sellForFmt: { ru: 'Продать за 100', en: 'Sell for 100', uk: 'Продати за 100', es: 'Vender por 100', tr: '100\'e sat', pt: 'Vender por 100' },
  evtBossIncomingFmt: { ru: '⚔️ Через {time} появится босс — портал в зале', en: '⚔️ A boss appears in {time} — portal in the hall', uk: '⚔️ Через {time} з\'явиться бос — портал у залі', es: '⚔️ Un jefe aparecerá en {time} — portal en el salón', tr: '⚔️ {time} sonra bir boss belirecek — salonda portal', pt: '⚔️ Um chefe aparecerá em {time} — portal no salão' },
  evtArenaLbl: { ru: '⚔️ Арена босса', en: '⚔️ Boss Arena', uk: '⚔️ Арена боса', es: '⚔️ Arena del Jefe', tr: '⚔️ Boss Arenası', pt: '⚔️ Arena do Chefe' },
  evtBossArrived: { ru: '🔥 Босс появился! Портал в зале', en: '🔥 The boss has appeared!', uk: '🔥 Бос з\'явився!', es: '🔥 ¡El jefe ha aparecido!', tr: '🔥 Boss belirdi!', pt: '🔥 O chefe apareceu!' },
  evtBossDefeated: { ru: '🏆 Босс повержен! Собирайте добычу', en: '🏆 The boss is defeated! Grab the loot', uk: '🏆 Боса переможено! Збирайте здобич', es: '🏆 ¡Jefe derrotado! Recoge el botín', tr: '🏆 Boss yenildi! Ganimeti topla', pt: '🏆 Chefe derrotado! Pegue o loot' },

  guildWarLbl: { ru: '🏰 Война гильдий', en: '🏰 Guild War', uk: '🏰 Війна гільдій', es: '🏰 Guerra de Clanes', tr: '🏰 Klan Savaşı', pt: '🏰 Guerra de Clãs' },
  farmZoneLbl: { ru: '🌾 Фарм зона', en: '🌾 Farm Zone', uk: '🌾 Ферм-зона', es: '🌾 Zona de Farmeo', tr: '🌾 Farm Bölgesi', pt: '🌾 Zona de Farm' },
  farmHighSeasonLbl: { ru: '🎟 Фарм зона 2 · сезонные комнаты', en: '🎟 Farm Zone 2 · season rooms', uk: '🎟 Ферм-зона 2 · сезонні кімнати', es: '🎟 Zona de Farmeo 2 · salas de temporada', tr: '🎟 Farm Bölgesi 2 · sezon odaları', pt: '🎟 Zona de Farm 2 · salas de temporada' },
  farmHighLbl: { ru: '🌾 Фарм зона 2', en: '🌾 Farm Zone 2', uk: '🌾 Ферм-зона 2', es: '🌾 Zona de Farmeo 2', tr: '🌾 Farm Bölgesi 2', pt: '🌾 Zona de Farm 2' },
  abyssScrollHdr: { ru: 'Свитки уникальных сетов (как в Подземелье)', en: 'Unique set scrolls (as in the Dungeon)', uk: 'Сувої унікальних сетів (як у Підземеллі)', es: 'Pergaminos de sets únicos (como en la Mazmorra)', tr: 'Eşsiz set parşömenleri (Zindan’daki gibi)', pt: 'Pergaminhos de sets únicos (como na Masmorra)' },
  farmEliteSeasonLbl: { ru: '🎟 Сезонная элитная фарм-зона 2', en: '🎟 Seasonal Elite Farm Zone 2', uk: '🎟 Сезонна елітна фарм-зона 2', es: '🎟 Zona de farmeo élite 2 de temporada', tr: '🎟 Sezonluk Elit Farm Bölgesi 2', pt: '🎟 Zona de farm elite 2 da temporada' },
  ticketShortLbl: { ru: 'билет', en: 'ticket', uk: 'квиток', es: 'pase', tr: 'bilet', pt: 'passe' },
  abyssLbl: { ru: '🔥 Бездна', en: '🔥 Abyss', uk: '🔥 Безодня', es: '🔥 Abismo', tr: '🔥 Uçurum', pt: '🔥 Abismo' },
  abyssMapTitle: { ru: 'Карта Бездны', en: 'Abyss map', uk: 'Карта Безодні', es: 'Mapa del Abismo', tr: 'Uçurum haritası', pt: 'Mapa do Abismo' },
  abyssSpotsHint: { ru: 'Бездна: вход с {e} уровня. Все монстры {l} уровня и в {m} раза сильнее монстров Мира, нападают сами и стоят пачками — ударишь одного, придёт вся пачка. Дроп — всё, что падает в Подземелье, только вместо эпического снаряжения — легендарное; плюс монета удачи, свитки спотов и Liberty, как в Мире.', en: 'Abyss: entry from level {e}. All monsters are level {l} and {m}× stronger than in the World, aggressive and in packs — hit one and the whole pack comes. Loot: everything from the Dungeon, but legendary gear instead of epic; plus the lucky coin, spot scrolls and Liberty as in the World.', uk: 'Безодня: вхід з {e} рівня. Усі монстри {l} рівня й у {m} рази сильніші за монстрів Світу, нападають самі й стоять зграями — вдариш одного, прийде вся зграя. Дроп — усе, що падає в Підземеллі, тільки замість епічного спорядження — легендарне; плюс монета удачі, сувої спотів і Liberty, як у Світі.', es: 'Abismo: entrada desde el nivel {e}. Todos los monstruos son de nivel {l} y {m}× más fuertes que en el Mundo, agresivos y en grupos: golpea a uno y viene todo el grupo. Botín: todo lo de la Mazmorra, pero equipo legendario en vez de épico; además la moneda de la suerte, pergaminos y Liberty como en el Mundo.', tr: 'Uçurum: {e}. seviyeden giriş. Tüm canavarlar {l}. seviye ve Dünya’dakilerden {m} kat güçlü, saldırgan ve sürü halinde — birine vurursan tüm sürü gelir. Ganimet: Zindan’daki her şey, ama epik ekipman yerine efsanevi; ayrıca Dünya’daki gibi şans parası, parşömenler ve Liberty.', pt: 'Abismo: entrada a partir do nível {e}. Todos os monstros são nível {l} e {m}× mais fortes que no Mundo, agressivos e em grupos — bata em um e o grupo todo vem. Loot: tudo da Masmorra, mas equipamento lendário em vez de épico; além da moeda da sorte, pergaminhos e Liberty como no Mundo.' },
  worldLbl: { ru: '🌍 Мир', en: '🌍 World', uk: '🌍 Світ', es: '🌍 Mundo', tr: '🌍 Dünya', pt: '🌍 Mundo' },
  worldMapTitle: { ru: 'Карта мира', en: 'World map', uk: 'Карта світу', es: 'Mapa del mundo', tr: 'Dünya haritası', pt: 'Mapa do mundo' },
  worldEntranceLbl: { ru: 'Вход', en: 'Entrance', uk: 'Вхід', es: 'Entrada', tr: 'Giriş', pt: 'Entrada' },
  worldBossShortFmt: { ru: '⏳ {m} мин', en: '⏳ {m} min', uk: '⏳ {m} хв', es: '⏳ {m} min', tr: '⏳ {m} dk', pt: '⏳ {m} min' },
  worldTierLow: { ru: 'Лоу-спот', en: 'Low spot', uk: 'Лоу-спот', es: 'Zona baja', tr: 'Düşük bölge', pt: 'Spot baixo' },
  worldTierMid: { ru: 'Мид-спот', en: 'Mid spot', uk: 'Мід-спот', es: 'Zona media', tr: 'Orta bölge', pt: 'Spot médio' },
  worldTierTop: { ru: 'Топ-спот', en: 'Top spot', uk: 'Топ-спот', es: 'Zona alta', tr: 'Üst bölge', pt: 'Spot alto' },
  worldTierBoss: { ru: 'Босс', en: 'Boss', uk: 'Бос', es: 'Jefe', tr: 'Boss', pt: 'Chefe' },
  worldPacksFmt: { ru: '{n} пачек по {k}', en: '{n} packs of {k}', uk: '{n} зграй по {k}', es: '{n} grupos de {k}', tr: '{k} kişilik {n} grup', pt: '{n} grupos de {k}' },
  worldPassiveNote: { ru: 'Сами не нападают', en: 'Do not attack first', uk: 'Самі не нападають', es: 'No atacan primero', tr: 'Önce saldırmaz', pt: 'Não atacam primeiro' },
  worldAggroNote: { ru: 'Агрятся на подходе', en: 'Aggro on approach', uk: 'Агряться при наближенні', es: 'Atacan al acercarse', tr: 'Yaklaşınca saldırır', pt: 'Atacam ao se aproximar' },
  worldBossAlive: { ru: 'Владыка на троне', en: 'The Lord is on the throne', uk: 'Володар на троні', es: 'El Señor está en el trono', tr: 'Efendi tahtında', pt: 'O Senhor está no trono' },
  worldBossRespawnFmt: { ru: 'Вернётся через {m} мин', en: 'Returns in {m} min', uk: 'Повернеться за {m} хв', es: 'Vuelve en {m} min', tr: '{m} dk sonra döner', pt: 'Volta em {m} min' },
  dungeonBossAlive: { ru: 'Владыка Подземелья на площади', en: 'The Lord of the Dungeon is in the square', uk: 'Володар Підземелля на площі', es: 'El Señor de la Mazmorra está en la plaza', tr: 'Zindan Efendisi meydanda', pt: 'O Senhor da Masmorra está na praça' },
  dungeonBossRespawnFmt: { ru: 'Вернётся через {h} ч {m} мин', en: 'Returns in {h} h {m} min', uk: 'Повернеться за {h} год {m} хв', es: 'Vuelve en {h} h {m} min', tr: '{h} sa {m} dk sonra döner', pt: 'Volta em {h} h {m} min' },
  dungeonBossSetHdr: { ru: 'Уникальный сет — любая часть', en: 'Unique set — any piece', uk: 'Унікальний сет — будь-яка частина', es: 'Conjunto único — cualquier pieza', tr: 'Benzersiz set — herhangi bir parça', pt: 'Conjunto único — qualquer peça' },
  dungeonBossSetAny: { ru: 'Любая часть сета', en: 'Any set piece', uk: 'Будь-яка частина сету', es: 'Cualquier pieza', tr: 'Herhangi bir parça', pt: 'Qualquer peça' },
  dungeonBossMainHdr: { ru: 'Дроп Владыки (шансы ×{m})', en: 'Lord drops (chances ×{m})', uk: 'Дроп Володаря (шанси ×{m})', es: 'Botín del Señor (probabilidad ×{m})', tr: 'Efendi ganimeti (şans ×{m})', pt: 'Drop do Senhor (chances ×{m})' },
  dungeonBossChestHdr: { ru: 'Боссовые сундуки и камни', en: 'Boss chests and stones', uk: 'Боссові скрині та камені', es: 'Cofres y piedras de jefe', tr: 'Boss sandıkları ve taşları', pt: 'Baús e pedras de chefe' },
  dungeonBossClanLine: { ru: '+{n} очков клану того, кто добьёт', en: '+{n} points to the clan of whoever lands the final blow', uk: '+{n} очок клану того, хто доб’є', es: '+{n} puntos para el clan de quien lo remate', tr: 'Son vuruşu yapanın klanına +{n} puan', pt: '+{n} pontos para o clã de quem der o golpe final' },
  dungeonBossDropNote: { ru: 'Здоровье в 20 раз, защита в 5 раз больше, чем у Владыки Мира. Бьёт издалека. Появляется раз в сутки в случайное время. Дроп — как у Владыки Мира, плюс с шансом {p} любая часть уникального сета.', en: '20 times the health and 5 times the defense of the Lord of the World. Attacks from range. Appears once a day at a random time. Drops the same as the Lord of the World, plus a {p} chance of any unique set piece.', uk: 'Здоров’я у 20 разів, захист у 5 разів більші, ніж у Володаря Світу. Б’є здалеку. З’являється раз на добу у випадковий час. Дроп — як у Володаря Світу, плюс із шансом {p} будь-яка частина унікального сету.', es: 'Vida 20 veces y defensa 5 veces mayores que las del Señor del Mundo. Ataca a distancia. Aparece una vez al día a una hora aleatoria. Botín como el del Señor del Mundo, más un {p} de probabilidad de cualquier pieza de conjunto única.', tr: 'Dünya Efendisi’nden 20 kat fazla can ve 5 kat fazla savunma. Uzaktan saldırır. Günde bir kez rastgele bir saatte çıkar. Ganimeti Dünya Efendisi ile aynı, ayrıca {p} şansla herhangi bir benzersiz set parçası.', pt: 'Vida 20 vezes e defesa 5 vezes maiores que as do Senhor do Mundo. Ataca à distância. Aparece uma vez por dia em horário aleatório. Drop igual ao do Senhor do Mundo, mais {p} de chance de qualquer peça de conjunto única.' },
  worldSpotsHint: { ru: 'Открытая локация, вход с {e} уровня. Монстры стоят пачками на спотах: ударишь одного — придёт вся пачка. Лоу-споты у входа сами не нападают, мид и топ агрятся на подходе. Дроп — как в Фарм зоне 2. На востоке, за кольцом скал, — Владыка Мира, {b} уровень, возвращается раз в 1-2 часа.', en: 'An open location, entry from level {e}. Monsters stand in packs on spots: hit one and the whole pack comes. Low spots near the entrance never attack first, mid and top spots aggro on approach. Drops are the same as in Farm Zone 2. In the east, behind a ring of rocks, is the Lord of the World, level {b}, returning every 1-2 hours.', uk: 'Відкрита локація, вхід з {e} рівня. Монстри стоять зграями на спотах: вдариш одного — прийде вся зграя. Лоу-споти біля входу самі не нападають, мід і топ агряться при наближенні. Дроп — як у Ферм-зоні 2. На сході, за кільцем скель, — Володар Світу, {b} рівень, повертається раз на 1-2 години.', es: 'Una zona abierta, entrada desde el nivel {e}. Los monstruos están en grupos en sus zonas: golpea a uno y viene todo el grupo. Las zonas bajas junto a la entrada no atacan primero; las medias y altas atacan al acercarse. El botín es el de la Zona de Farmeo 2. Al este, tras un anillo de rocas, está el Señor del Mundo, nivel {b}, que vuelve cada 1-2 horas.', tr: 'Açık bir bölge, {e}. seviyeden giriş. Canavarlar bölgelerde gruplar halinde durur: birine vurursan bütün grup gelir. Girişteki düşük bölgeler önce saldırmaz, orta ve üst bölgeler yaklaşınca saldırır. Ganimet Farm Bölgesi 2 ile aynıdır. Doğuda, kayalardan bir halkanın ardında, {b}. seviye Dünya Efendisi durur; 1-2 saatte bir geri gelir.', pt: 'Uma área aberta, entrada a partir do nível {e}. Os monstros ficam em grupos nos spots: acerte um e o grupo inteiro vem. Os spots baixos perto da entrada não atacam primeiro; os médios e altos atacam ao se aproximar. O drop é o mesmo da Zona de Farm 2. No leste, atrás de um anel de rochas, está o Senhor do Mundo, nível {b}, que volta a cada 1-2 horas.' },
  dungeonLbl: { ru: '🕳️ Подземелье', en: '🕳️ Dungeon', uk: '🕳️ Підземелля', es: '🕳️ Mazmorra', tr: '🕳️ Zindan', pt: '🕳️ Masmorra' },
  farmSeasonLbl: { ru: '🎟 Фарм зона · сезонные комнаты', en: '🎟 Farm Zone · season rooms', uk: '🎟 Ферм-зона · сезонні кімнати', es: '🎟 Zona de Farmeo · salas de temporada', tr: '🎟 Farm Bölgesi · sezon odaları', pt: '🎟 Zona de Farm · salas de temporada' },
  portalLbl: { ru: '🌀 Телепорт', en: '🌀 Portal', uk: '🌀 Телепорт', es: '🌀 Portal', tr: '🌀 Portal', pt: '🌀 Portal' },
  portalPickTitle: { ru: 'Куда телепортироваться?', en: 'Where to teleport?', uk: 'Куди телепортуватися?', es: '¿A dónde teletransportarse?', tr: 'Nereye ışınlanmak istersin?', pt: 'Para onde teleportar?' },
  // Teleport-stone button (above the chat button) — spends a stone bought
  // from the merchant (see teleportStoneMerchantHdr) to recall to the hub
  // after a channelled cast, from anywhere.
  teleportBtnTitle: { ru: 'Камни телепортации', en: 'Teleport stones', uk: 'Камені телепортації', es: 'Piedras de teletransporte', tr: 'Işınlanma taşları', pt: 'Pedras de teleporte' },
  teleportStoneNoneMsg: { ru: 'Нет камня телепортации — купите у торговца', en: 'No teleport stone — buy one from the merchant', uk: 'Немає каменя телепортації — купіть у торговця', es: 'Sin piedra de teletransporte — cómprala al mercader', tr: 'Işınlanma taşı yok — tüccardan satın al', pt: 'Sem pedra de teleporte — compre com o mercador' },
  // Вкладка кузнеца с рунами. Остальные подписи рун (названия
  // характеристик, цвета) живут в shared/definitions.js — там же, где
  // числа, по которым сервер считает бой.
  craftTabRunes: { ru: 'Руны', en: 'Runes', uk: 'Руни', es: 'Runas', tr: 'Rünler', pt: 'Runas' },
  craftTabHelpers: { ru: 'Помощники', en: 'Helpers', uk: 'Помічники', es: 'Ayudantes', tr: 'Yardımcılar', pt: 'Ajudantes' },
  teleportStoneMerchantHdr: { ru: 'Камни телепортации', en: 'Teleport stones', uk: 'Камені телепортації', es: 'Piedras de teletransporte', tr: 'Işınlanma taşları', pt: 'Pedras de teleporte' },
  teleportStoneMerchantSub: { ru: 'Телепорт в центральный зал (каст 7 сек)', en: 'Teleports to the central hall (7s cast)', uk: 'Телепорт у центральний зал (каст 7 сек)', es: 'Teletransporta al salón central (canalización de 7s)', tr: 'Merkez salona ışınlanma (7sn kanal)', pt: 'Teleporta para o salão central (canalização de 7s)' },
  // Подтверждение покупки. Liberty — валюта, за которую платят реальными
  // деньгами, и промах по кнопке в тесном ряду лавки списывал её молча.
  teleportStoneBuyConfirm: { ru: 'Купить {name} ×{n} за {cost} Liberty?', en: 'Buy {name} ×{n} for {cost} Liberty?', uk: 'Купити {name} ×{n} за {cost} Liberty?', es: '¿Comprar {name} ×{n} por {cost} Liberty?', tr: '{name} ×{n} {cost} Liberty karşılığında alınsın mı?', pt: 'Comprar {name} ×{n} por {cost} Liberty?' },
  npcNotEnoughLiberty: { ru: 'Мало Liberty!', en: 'Not enough Liberty!', uk: 'Мало Liberty!', es: '¡Falta Liberty!', tr: 'Yetersiz Liberty!', pt: 'Liberty insuficiente!' },
  // Map panel's monster reference list, Фарм-зона variant — see
  // updateFloorUI/_farmZoneMonsterListHtml, js/ui.js.
  farmBestiaryHint: { ru: 'Уровень варьируется 21-30 у каждого монстра отдельно — здесь показан средний.', en: 'Each monster rolls its own level 21-30 — shown here is the average.', uk: 'Рівень варіюється 21-30 в кожного монстра окремо — тут показано середній.', es: 'Cada monstruo tiene su propio nivel 21-30 — aquí se muestra el promedio.', tr: 'Her canavarın kendi seviyesi 21-30 arasında — burada ortalama gösteriliyor.', pt: 'Cada monstro sorteia seu próprio nível 21-30 — aqui é mostrada a média.' },
  farmLevelRangeLbl: { ru: 'Уровень 21-30', en: 'Level 21-30', uk: 'Рівень 21-30', es: 'Nivel 21-30', tr: 'Seviye 21-30', pt: 'Nível 21-30' },
  // Тот же список, вариант Фарм зоны 2 — полоса и заголовки её книжных
  // наборов подставляются числами, потому что зона может переехать, а строка
  // перевода — нет (см. _farmHighMonsterListHtml, js/ui.js).
  farmHighBestiaryHint: { ru: 'Снаряжение и книги поделены между видами: шанс у всех одинаковый, но каждый вид роняет свой набор. Уровень у каждого монстра свой, {a}-{b} — здесь показан средний.', en: 'Gear and books are split between species: the chance is the same for all of them, but each species drops its own set. Each monster rolls its own level, {a}-{b} — shown here is the average.', uk: 'Спорядження та книги поділені між видами: шанс в усіх однаковий, але кожен вид роняє свій набір. Рівень у кожного монстра свій, {a}-{b} — тут показано середній.', es: 'El equipo y los libros están repartidos entre las especies: la probabilidad es la misma para todas, pero cada especie suelta su propio conjunto. Cada monstruo tiene su nivel, {a}-{b} — aquí se muestra el promedio.', tr: 'Ekipman ve kitaplar türler arasında paylaştırılmıştır: şans hepsinde aynıdır ama her tür kendi setini düşürür. Her canavarın kendi seviyesi var, {a}-{b} — burada ortalama gösteriliyor.', pt: 'Equipamento e livros são divididos entre as espécies: a chance é a mesma para todas, mas cada espécie solta o seu próprio conjunto. Cada monstro sorteia o seu nível, {a}-{b} — aqui é mostrada a média.' },
  farmHighLevelRangeFmt: { ru: 'Уровень {a}-{b}', en: 'Level {a}-{b}', uk: 'Рівень {a}-{b}', es: 'Nivel {a}-{b}', tr: 'Seviye {a}-{b}', pt: 'Nível {a}-{b}' },
  farmHighSkillBooksHdr: { ru: 'Книги 1-й профессии', en: '1st profession books', uk: 'Книги 1-ї професії', es: 'Libros de 1.ª profesión', tr: '1. meslek kitapları', pt: 'Livros da 1.ª profissão' },
  farmHighAdvBooksHdr: { ru: 'Книги 2-й профессии', en: '2nd profession books', uk: 'Книги 2-ї професії', es: 'Libros de 2.ª profesión', tr: '2. meslek kitapları', pt: 'Livros da 2.ª profissão' },
  farmHighPassiveBooksHdr: { ru: 'Книги пассивных навыков', en: 'Passive skill books', uk: 'Книги пасивних навичок', es: 'Libros de habilidades pasivas', tr: 'Pasif yetenek kitapları', pt: 'Livros de habilidades passivas' },
  farmHighZoneDropHdr: { ru: 'Падает с любого монстра зоны', en: 'Drops from any monster in the zone', uk: 'Падає з будь-якого монстра зони', es: 'Cae de cualquier monstruo de la zona', tr: 'Bölgedeki herhangi bir canavardan düşer', pt: 'Cai de qualquer monstro da zona' },
  noMonstersHereHint: { ru: 'Здесь монстров нет — зайдите в один из коридоров, чтобы увидеть список.', en: 'No monsters here — enter one of the corridors to see the list.', uk: 'Тут монстрів немає — зайдіть в один з коридорів, щоб побачити список.', es: 'Aquí no hay monstruos — entra en uno de los corredores para ver la lista.', tr: 'Burada canavar yok — listeyi görmek için koridorlardan birine gir.', pt: 'Não há monstros aqui — entre em um dos corredores para ver a lista.' },
  // Map panel's monster reference list, Подземелье variant — see
  // updateFloorUI/_dungeonMonsterListHtml, js/ui.js.
  dungeonBestiaryHint: { ru: 'Лут такой же, как в Фарм зоне 2, плюс свиток этого класса. Уровень у всех фиксированный, 50.', en: 'Loot is the same as Фарм зона 2, plus this class\'s own scroll. Every monster here is a fixed level 50.', uk: 'Лут такий самий, як у Фарм зоні 2, плюс сувій цього класу. Рівень у всіх фіксований, 50.', es: 'El botín es el mismo que en Фарм зона 2, más el pergamino de esta clase. Todos son de nivel fijo 50.', tr: 'Ganimet Фарм зона 2 ile aynı, artı bu sınıfın kendi tomarı. Herkes sabit 50. seviyede.', pt: 'O saque é o mesmo da Фарм зона 2, mais o pergaminho desta classe. Todos têm nível fixo 50.' },
  dungeonScrollHdr: { ru: 'Классовый свиток', en: 'Class scroll', uk: 'Класовий сувій', es: 'Pergamino de clase', tr: 'Sınıf tomarı', pt: 'Pergaminho de classe' },

  // ── Профессия HUD panel (openProfessionPanel, js/ui.js) — second-profession
  // codex reachable from the HUD button under Мир/ПК.
  professionHdr: { ru: 'Профессия', en: 'Profession', uk: 'Професія', es: 'Profesión', tr: 'Meslek', pt: 'Profissão' },
  profpBannerSub: { ru: 'Вторая грань каждого умения', en: 'A second edge to every skill', uk: 'Друга грань кожного вміння', es: 'Una segunda faceta de cada habilidad', tr: 'Her yeteneğin ikinci yüzü', pt: 'Uma segunda face de cada habilidade' },
  profpLockedFmt: { ru: 'Прокачай навык книгами — {n}/10', en: 'Level the skill up with books — {n}/10', uk: 'Прокачай навичку книгами — {n}/10', es: 'Sube la habilidad con libros — {n}/10', tr: 'Kitaplarla yeteneği yükselt — {n}/10', pt: 'Suba a habilidade com livros — {n}/10' },
  profpNeedBooksFmt: { ru: 'Книг найдено {have} из {need}', en: '{have} of {need} books found', uk: 'Книг знайдено {have} з {need}', es: '{have} de {need} libros encontrados', tr: '{have}/{need} kitap bulundu', pt: '{have} de {need} livros encontrados' },
  profpLearnBtn: { ru: 'Изучить', en: 'Learn', uk: 'Вивчити', es: 'Aprender', tr: 'Öğren', pt: 'Aprender' },
  profpNowLbl: { ru: 'Сейчас', en: 'Now', uk: 'Зараз', es: 'Ahora', tr: 'Şimdi', pt: 'Agora' },
  profpWillBeLbl: { ru: 'Станет', en: 'Will become', uk: 'Стане', es: 'Se convertirá', tr: 'Olacak', pt: 'Se tornará' },
  profpFarmHint: { ru: '📖 Книги продвинутых навыков падают только в Фарм зоне (21-30 ур.)', en: '📖 Advanced-skill books drop only in the Farm Zone (lvl 21-30)', uk: '📖 Книги просунутих навичок падають лише у Ферм-зоні (21-30 рів.)', es: '📖 Los libros de habilidad avanzada solo caen en la Zona de Farmeo (niv. 21-30)', tr: '📖 Gelişmiş yetenek kitapları yalnızca Farm Bölgesi\'nde düşer (sv. 21-30)', pt: '📖 Livros de habilidade avançada só caem na Zona de Farm (nv. 21-30)' },

  // ── "What's new" login modal (js/ui.js's openWhatsNewModal, shown once per
  // WHATS_NEW_VERSION via localStorage — see js/network.js's _finishOnlineStart) ──
  whatsNewTitle: { ru: 'Обновление', en: 'Update', uk: 'Оновлення', es: 'Actualización', tr: 'Güncelleme', pt: 'Atualização' },
  whatsNewCloseBtn: { ru: 'Понятно', en: 'Got it', uk: 'Зрозуміло', es: 'Entendido', tr: 'Anladım', pt: 'Entendi' },
  guildWarTab: { ru: 'Война гильдий', en: 'Guild War', uk: 'Війна гільдій', es: 'Guerra de Clanes', tr: 'Klan Savaşı', pt: 'Guerra de Clãs' },
  guildWarPhaseOpen:   { ru: 'Локация открыта', en: 'Zone is open', uk: 'Локація відкрита', es: 'Zona abierta', tr: 'Bölge açık', pt: 'Zona aberta' },
  guildWarPhaseClosed: { ru: 'До открытия локации', en: 'Zone opens in', uk: 'До відкриття локації', es: 'La zona abre en', tr: 'Bölge açılana kadar', pt: 'A zona abre em' },
  guildWarNoteOpen: { ru: 'Заходи через портал в зале', en: 'Enter through the portal in the hall', uk: 'Заходь через портал у залі', es: 'Entra por el portal en el salón', tr: 'Salondaki portaldan gir', pt: 'Entre pelo portal no salão' },
  guildWarOwnerLbl:   { ru: 'Замком владеет', en: 'Tower held by', uk: 'Замком володіє', es: 'Torre en poder de', tr: 'Kaleye sahip', pt: 'Torre controlada por' },
  guildWarNoOwnerLbl: { ru: 'Замок пока никем не захвачен', en: 'The tower is unclaimed', uk: 'Замок ще нікому не належить', es: 'La torre está sin dueño', tr: 'Kale henüz ele geçirilmedi', pt: 'A torre está sem dono' },
  guildWarScheduleHdr: { ru: 'Расписание:', en: 'Schedule:', uk: 'Розклад:', es: 'Horario:', tr: 'Program:', pt: 'Programação:' },
  gwTowerNeutral: { ru: 'ничья', en: 'neutral', uk: 'нічия', es: 'neutral', tr: 'tarafsız', pt: 'neutra' },
  gwHoldFmt: { ru: '«{clan}» держит все 4 вышки — победа через {t}', en: '“{clan}” holds all 4 towers — wins in {t}', uk: '«{clan}» тримає всі 4 вишки — перемога через {t}', es: '«{clan}» controla las 4 torres — gana en {t}', tr: '“{clan}” 4 kuleyi tutuyor — {t} sonra kazanır', pt: '“{clan}” domina as 4 torres — vence em {t}' },
  gwHoldMineFmt: { ru: 'Мы держим все 4 вышки! Победа через {t}', en: 'We hold all 4 towers! Victory in {t}', uk: 'Ми тримаємо всі 4 вишки! Перемога через {t}', es: '¡Tenemos las 4 torres! Victoria en {t}', tr: '4 kuleyi tutuyoruz! Zafer {t} sonra', pt: 'Temos as 4 torres! Vitória em {t}' },
  gwShortLbl: { ru: '🏰 Война', en: '🏰 War', uk: '🏰 Війна', es: '🏰 Guerra', tr: '🏰 Savaş', pt: '🏰 Guerra' },
  gwHoldShortFmt: { ru: '«{clan}»: победа через {t}', en: '“{clan}”: wins in {t}', uk: '«{clan}»: перемога через {t}', es: '«{clan}»: gana en {t}', tr: '“{clan}”: {t} sonra kazanır', pt: '“{clan}”: vence em {t}' },
  gwHoldShortMineFmt: { ru: '🏆 Победа через {t}', en: '🏆 Victory in {t}', uk: '🏆 Перемога через {t}', es: '🏆 Victoria en {t}', tr: '🏆 Zafer {t} sonra', pt: '🏆 Vitória em {t}' },
  gwHoldShortHint: { ru: 'Держите все 4 · 5 мин', en: 'Hold all 4 · 5 min', uk: 'Тримайте всі 4 · 5 хв', es: 'Mantén las 4 · 5 min', tr: '4’ünü tut · 5 dk', pt: 'Segure as 4 · 5 min' },
  gwHoldHint: { ru: 'Удержите все 4 вышки 5 минут подряд', en: 'Hold all 4 towers for 5 minutes in a row', uk: 'Утримайте всі 4 вишки 5 хвилин поспіль', es: 'Mantén las 4 torres 5 minutos seguidos', tr: '4 kuleyi art arda 5 dakika tut', pt: 'Segure as 4 torres por 5 minutos seguidos' },
  gwTowerCapturedFmt: { ru: 'Вышка {n} захвачена кланом «{clan}»', en: 'Tower {n} captured by “{clan}”', uk: 'Вишку {n} захоплено кланом «{clan}»', es: 'Torre {n} capturada por «{clan}»', tr: 'Kule {n}, “{clan}” tarafından ele geçirildi', pt: 'Torre {n} capturada por “{clan}”' },
  gwVictoryFmt: { ru: '🏆 Клан «{clan}» удержал все 4 вышки и победил!', en: '🏆 “{clan}” held all 4 towers and won!', uk: '🏆 Клан «{clan}» утримав усі 4 вишки й переміг!', es: '🏆 ¡«{clan}» mantuvo las 4 torres y ganó!', tr: '🏆 “{clan}” 4 kuleyi tuttu ve kazandı!', pt: '🏆 “{clan}” segurou as 4 torres e venceu!' },
  gwFieldHdr: { ru: 'Поле боя', en: 'Battlefield', uk: 'Поле бою', es: 'Campo de batalla', tr: 'Savaş alanı', pt: 'Campo de batalha' },
  gwSideRight: { ru: 'Правые вышки (2 и 4)', en: 'Right towers (2 and 4)', uk: 'Праві вишки (2 і 4)', es: 'Torres derechas (2 y 4)', tr: 'Sağ kuleler (2 ve 4)', pt: 'Torres da direita (2 e 4)' },
  gwSideLeft: { ru: 'Левые вышки (1 и 3)', en: 'Left towers (1 and 3)', uk: 'Ліві вишки (1 і 3)', es: 'Torres izquierdas (1 y 3)', tr: 'Sol kuleler (1 ve 3)', pt: 'Torres da esquerda (1 e 3)' },
  gwSidePerDayFmt: { ru: '{n} Liberty в сутки', en: '{n} Liberty a day', uk: '{n} Liberty на добу', es: '{n} Liberty al día', tr: 'günde {n} Liberty', pt: '{n} Liberty por dia' },
  gwOwnerHdr: { ru: 'Владельцы вышек', en: 'Tower owners', uk: 'Власники вишок', es: 'Dueños de las torres', tr: 'Kule sahipleri', pt: 'Donos das torres' },
  gwOwnerIncome: { ru: 'Получает Liberty в казну каждый день', en: 'Gets Liberty into the clan treasury every day', uk: 'Отримує Liberty до скарбниці щодня', es: 'Recibe Liberty en el tesoro cada día', tr: 'Her gün hazineye Liberty alır', pt: 'Recebe Liberty no tesouro todo dia' },
  gwRewardsHdr: { ru: 'Награда', en: 'Reward', uk: 'Нагорода', es: 'Premio', tr: 'Ödül', pt: 'Prêmio' },
  gwRewardShardsFmt: { ru: 'Обе правые вышки — {r} Liberty в сутки, обе левые — {l}, все четыре — {a}', en: 'Both right towers — {r} Liberty a day, both left — {l}, all four — {a}', uk: 'Обидві праві вишки — {r} Liberty на добу, обидві ліві — {l}, усі чотири — {a}', es: 'Ambas torres derechas — {r} Liberty al día, ambas izquierdas — {l}, las cuatro — {a}', tr: 'İki sağ kule — günde {r} Liberty, iki sol — {l}, dördü — {a}', pt: 'As duas torres da direita — {r} Liberty por dia, as duas da esquerda — {l}, as quatro — {a}' },
  gwRewardShardsNote: { ru: 'Каждый день до следующей войны — в казну клана, раздаёт лидер', en: 'Every day until the next war — into the clan treasury, the leader hands it out', uk: 'Щодня до наступної війни — до скарбниці клану, роздає лідер', es: 'Cada día hasta la próxima guerra — al tesoro del clan, lo reparte el líder', tr: 'Bir sonraki savaşa kadar her gün — klan hazinesine, lider dağıtır', pt: 'Todo dia até a próxima guerra — no tesouro do clã, o líder distribui' },
  gwPillWon: { ru: 'Есть победитель', en: 'We have a winner', uk: 'Є переможець', es: 'Hay ganador', tr: 'Kazanan belli', pt: 'Temos um vencedor' },
  gwWonFmt: { ru: 'Победил клан «{clan}»', en: 'Clan “{clan}” won', uk: 'Переміг клан «{clan}»', es: 'Ganó el clan «{clan}»', tr: '“{clan}” klanı kazandı', pt: 'O clã “{clan}” venceu' },
  gwStatEndsIn: { ru: 'До конца битвы', en: 'Battle ends in', uk: 'До кінця битви', es: 'La batalla termina en', tr: 'Savaşın bitmesine', pt: 'A batalha termina em' },
  gwTowersResetNote: { ru: 'В начале битвы все 4 вышки становятся ничьими', en: 'All 4 towers turn neutral when the battle starts', uk: 'На початку битви всі 4 вишки стають нічиїми', es: 'Al empezar la batalla las 4 torres quedan neutrales', tr: 'Savaş başında 4 kule de tarafsız olur', pt: 'No início da batalha as 4 torres ficam neutras' },
  gwFactTowers: { ru: 'Вышки', en: 'Towers', uk: 'Вишки', es: 'Torres', tr: 'Kuleler', pt: 'Torres' },
  gwFactTowersVal: { ru: '4, по одной в каждом углу', en: '4, one in each corner', uk: '4, по одній у кожному куті', es: '4, una en cada esquina', tr: '4, her köşede bir', pt: '4, uma em cada canto' },
  gwFactHold: { ru: 'Для победы', en: 'To win', uk: 'Для перемоги', es: 'Para ganar', tr: 'Kazanmak için', pt: 'Para vencer' },
  gwFactHoldVal: { ru: 'Обе вышки своей стороны к 22:15', en: 'Both towers of a side at 22:15', uk: 'Обидві вишки своєї сторони о 22:15', es: 'Las dos torres de un lado a las 22:15', tr: '22:15’te bir tarafın iki kulesi', pt: 'As duas torres de um lado às 22:15' },
  gwRuleHold: { ru: 'Все 4 вышки 5 минут подряд — досрочная победа: обе стороны сразу, 300 Liberty в сутки', en: 'All 4 towers for 5 minutes in a row is an early win: both sides at once, 300 Liberty a day', uk: 'Усі 4 вишки 5 хвилин поспіль — дострокова перемога: обидві сторони одразу, 300 Liberty на добу', es: 'Las 4 torres 5 minutos seguidos es victoria anticipada: ambos lados, 300 Liberty al día', tr: '4 kuleyi art arda 5 dakika tutmak erken zaferdir: iki taraf birden, günde 300 Liberty', pt: 'As 4 torres por 5 minutos seguidos é vitória antecipada: os dois lados, 300 Liberty por dia' },
  gwRuleNoWin: { ru: 'Сторона, которую к 22:15 никто не собрал целиком, остаётся у прежнего владельца', en: 'A side nobody holds whole at 22:15 stays with its previous owner', uk: 'Сторона, яку до 22:15 ніхто не зібрав цілком, лишається в попереднього власника', es: 'Un lado que nadie controle entero a las 22:15 sigue con su dueño anterior', tr: '22:15’te kimsenin tamamen tutmadığı taraf önceki sahibinde kalır', pt: 'Um lado que ninguém controle inteiro às 22:15 fica com o dono anterior' },
  guildWarRule1: { ru: 'Два раза в неделю — в среду и субботу с 22:00 до 22:15 по Москве', en: 'Twice a week — Wednesday and Saturday 22:00–22:15 Moscow time', uk: 'Двічі на тиждень — у середу й суботу з 22:00 до 22:15 за Москвою', es: 'Dos veces por semana — miércoles y sábado de 22:00 a 22:15 hora de Moscú', tr: 'Haftada iki kez — çarşamba ve cumartesi 22:00–22:15 Moskova saati', pt: 'Duas vezes por semana — quarta e sábado das 22:00 às 22:15 horário de Moscou' },
  guildWarRule2: { ru: 'В углах карты 4 вышки. Добей вышку — и она перейдёт твоему клану; бой открытый, PvP разрешён', en: 'There are 4 towers in the corners. Finish a tower off and it goes to your clan; open PvP', uk: 'У кутах мапи 4 вишки. Добий вишку — і вона перейде твоєму клану; бій відкритий, PvP дозволено', es: 'Hay 4 torres en las esquinas. Remata una torre y pasa a tu clan; PvP abierto', tr: 'Köşelerde 4 kule var. Kuleyi yık, klanına geçsin; açık PvP', pt: 'Há 4 torres nos cantos. Derrube uma torre e ela passa ao seu clã; PvP aberto' },
  guildWarRule3: { ru: 'Клан, удержавший обе правые вышки (2 и 4), получает 200 Liberty в сутки, обе левые (1 и 3) — 100. Деньги идут в казну клана, раздаёт лидер', en: 'The clan holding both right towers (2 and 4) gets 200 Liberty a day, both left (1 and 3) — 100. The money goes to the clan treasury; the leader hands it out', uk: 'Клан, що втримав обидві праві вишки (2 і 4), отримує 200 Liberty на добу, обидві ліві (1 і 3) — 100. Гроші йдуть до скарбниці, роздає лідер', es: 'El clan con ambas torres derechas (2 y 4) recibe 200 Liberty al día, ambas izquierdas (1 y 3) — 100. Va al tesoro del clan; lo reparte el líder', tr: 'İki sağ kuleyi (2 ve 4) tutan klan günde 200 Liberty, iki solu (1 ve 3) tutan 100 alır. Para klan hazinesine gider, lider dağıtır', pt: 'O clã com as duas torres da direita (2 e 4) recebe 200 Liberty por dia, as duas da esquerda (1 e 3) — 100. Vai para o tesouro do clã; o líder distribui' },
  tcConnectBtn: { ru: '🔗 Подключить кошелёк', en: '🔗 Connect Wallet', uk: '🔗 Підключити гаманець', es: '🔗 Conectar Billetera', tr: '🔗 Cüzdan Bağla', pt: '🔗 Conectar Carteira' },
  tcDisconnectBtn: { ru: 'Отвязать', en: 'Unlink', uk: 'Відв\'язати', es: 'Desvincular', tr: 'Bağlantıyı kaldır', pt: 'Desvincular' },
  tcConnectedLbl: { ru: 'Кошелёк подключён', en: 'Wallet connected', uk: 'Гаманець підключено', es: 'Billetera conectada', tr: 'Cüzdan bağlandı', pt: 'Carteira conectada' },
  tcLinkedLbl: { ru: 'Кошелёк привязан', en: 'Wallet linked', uk: 'Гаманець прив\'язано', es: 'Billetera vinculada', tr: 'Cüzdan bağlı', pt: 'Carteira vinculada' },
  tcNoSessionHere: { ru: 'На этом устройстве кошелёк не подключён — отправить перевод отсюда нельзя', en: 'No wallet is connected on this device — you cannot send from here', uk: 'На цьому пристрої гаманець не підключено — надіслати переказ звідси не можна', es: 'No hay billetera conectada en este dispositivo: no puedes enviar desde aquí', tr: 'Bu cihazda bağlı cüzdan yok — buradan gönderemezsiniz', pt: 'Nenhuma carteira conectada neste dispositivo — não dá para enviar daqui' },
  tcConnectHereBtn: { ru: 'Подключить на этом устройстве', en: 'Connect on this device', uk: 'Підключити на цьому пристрої', es: 'Conectar en este dispositivo', tr: 'Bu cihazda bağla', pt: 'Conectar neste dispositivo' },
  tcOtherWalletHere: { ru: 'На этом устройстве подключён другой кошелёк', en: 'A different wallet is connected on this device', uk: 'На цьому пристрої підключено інший гаманець', es: 'En este dispositivo hay conectada otra billetera', tr: 'Bu cihazda başka bir cüzdan bağlı', pt: 'Outra carteira está conectada neste dispositivo' },
  tcUseThisWalletBtn: { ru: 'Привязать этот кошелёк', en: 'Link this wallet', uk: 'Прив\'язати цей гаманець', es: 'Vincular esta billetera', tr: 'Bu cüzdanı bağla', pt: 'Vincular esta carteira' },
  tcNoLocalSessionMsg: { ru: 'Кошелёк не подключён на этом устройстве — подключите его здесь, чтобы отправить перевод', en: 'The wallet is not connected on this device — connect it here to send', uk: 'Гаманець не підключено на цьому пристрої — підключіть його тут, щоб надіслати переказ', es: 'La billetera no está conectada en este dispositivo: conéctala aquí para enviar', tr: 'Cüzdan bu cihazda bağlı değil — göndermek için burada bağlayın', pt: 'A carteira não está conectada neste dispositivo — conecte-a aqui para enviar' },
  tcLinkFailedMsg: { ru: 'Не удалось сохранить кошелёк — попробуйте ещё раз', en: 'Could not save the wallet — please try again', uk: 'Не вдалося зберегти гаманець — спробуйте ще раз', es: 'No se pudo guardar la billetera: inténtalo de nuevo', tr: 'Cüzdan kaydedilemedi — lütfen tekrar deneyin', pt: 'Não foi possível salvar a carteira — tente novamente' },
  tcSendFromWalletFmt: { ru: 'Отправить {n} GRAM из кошелька', en: 'Send {n} GRAM from wallet', uk: 'Надіслати {n} GRAM з гаманця', es: 'Enviar {n} GRAM desde la billetera', tr: 'Cüzdandan {n} GRAM gönder', pt: 'Enviar {n} GRAM da carteira' },
  tcSendingLbl: { ru: 'Отправка...', en: 'Sending...', uk: 'Надсилання...', es: 'Enviando...', tr: 'Gönderiliyor...', pt: 'Enviando...' },
  tcOrManualHint: { ru: 'Или переведите вручную:', en: 'Or transfer manually:', uk: 'Або переведіть вручну:', es: 'O transfiere manualmente:', tr: 'Ya da manuel gönder:', pt: 'Ou transfira manualmente:' },
  tcTxSentToast: { ru: 'Транзакция отправлена — ожидайте подтверждения', en: 'Transaction sent — awaiting confirmation', uk: 'Транзакцію надіслано — очікуйте підтвердження', es: 'Transacción enviada — espera confirmación', tr: 'İşlem gönderildi — onay bekleniyor', pt: 'Transação enviada — aguarde confirmação' },
  tcTxErrorToast: { ru: 'Не удалось отправить транзакцию', en: 'Failed to send the transaction', uk: 'Не вдалося надіслати транзакцію', es: 'No se pudo enviar la transacción', tr: 'İşlem gönderilemedi', pt: 'Falha ao enviar a transação' },
  tcEnterAmountFirstToast: { ru: 'Сначала введите сумму', en: 'Enter an amount first', uk: 'Спочатку введіть суму', es: 'Primero ingresa un monto', tr: 'Önce bir tutar gir', pt: 'Primeiro digite um valor' },
  className_lev:         { ru: 'Танк',           en: 'Tank',          uk: 'Танк',          es: 'Tanque',                 tr: 'Tank',           pt: 'Tanque' },
  className_deathknight: { ru: 'Рыцарь Смерти',  en: 'Death Knight',  uk: 'Лицар Смерті',  es: 'Caballero de la Muerte', tr: 'Ölüm Şövalyesi', pt: 'Cavaleiro da Morte' },
  className_ranger:      { ru: 'Егерь',          en: 'Ranger',        uk: 'Єгер',          es: 'Guardabosques',         tr: 'Avcı',           pt: 'Guardião' },
  className_mage:        { ru: 'Маг',            en: 'Mage',          uk: 'Маг',           es: 'Mago',                   tr: 'Büyücü',         pt: 'Mago' },
  className_warlock:     { ru: 'Целитель',       en: 'Healer',        uk: 'Цілитель',      es: 'Sanador',               tr: 'Şifacı',         pt: 'Curandeiro' },
  className_runefighter: { ru: 'Рунный боец',    en: 'Rune Fighter',  uk: 'Рунний боєць',  es: 'Guerrero rúnico',      tr: 'Rün Savaşçısı',  pt: 'Guerreiro Rúnico' },
  className_assassin:    { ru: 'Ассасин',        en: 'Assassin',      uk: 'Асасин',        es: 'Asesino',                tr: 'Suikastçı',      pt: 'Assassino' },
  hudMenuBtn: { ru: 'Меню', en: 'Menu', uk: 'Меню', es: 'Menú', tr: 'Menü', pt: 'Menu' },
  navRatingBtn: { ru: 'Рейтинг', en: 'Rating', uk: 'Рейтинг', es: 'Clasificación', tr: 'Sıralama', pt: 'Classificação' },
  navCodexBtn: { ru: 'Кодекс', en: 'Codex', uk: 'Кодекс', es: 'Códice', tr: 'Kodeks', pt: 'Códex' },
  offlineFarmBtn: { ru: 'Оффлайн', en: 'Offline', uk: 'Офлайн', es: 'Offline', tr: 'Çevrimdışı', pt: 'Offline' },
  offlineFarmNeedTicket: { ru: 'Нужен сезонный билет', en: 'Season ticket required', uk: 'Потрібен сезонний квиток', es: 'Se necesita el pase de temporada', tr: 'Sezon bileti gerekli', pt: 'É necessário o passe de temporada' },
  offlineFarmHdr: { ru: 'Оффлайн-фарм', en: 'Offline farming', uk: 'Офлайн-фарм', es: 'Farmeo offline', tr: 'Çevrimdışı farm', pt: 'Farm offline' },
  navMarketBtn: { ru: 'Маркет', en: 'Market', uk: 'Маркет', es: 'Mercado', tr: 'Pazar', pt: 'Mercado' },
  // Паки до конца сезона (showShopPacksModal, js/ui.js).
  shopPacksModalRibbon: { ru: 'Только до конца сезона', en: 'Until the season ends', uk: 'Лише до кінця сезону', es: 'Solo hasta el fin de temporada', tr: 'Yalnızca sezon sonuna kadar', pt: 'Só até o fim da temporada' },
  shopPacksModalTitle: { ru: 'Паки вернулись!', en: 'Packs are back!', uk: 'Паки повернулися!', es: '¡Vuelven los packs!', tr: 'Paketler geri döndü!', pt: 'Os pacotes voltaram!' },
  shopPacksModalText: { ru: 'Все паки, Допы с питомцами и крыльями и наборы Усиления снова в магазине. С окончанием сезона они исчезнут — успейте забрать.', en: 'All packs, Extras with pets and wings, and Empowerment sets are back in the shop. They disappear when the season ends — grab them while you can.', uk: 'Усі паки, Допи з улюбленцями й крилами та набори Посилення знову в магазині. Із закінченням сезону вони зникнуть — встигніть забрати.', es: 'Todos los packs, los Extras con mascotas y alas y los packs de Potenciación vuelven a la tienda. Desaparecen al terminar la temporada: ¡aprovecha!', tr: 'Tüm paketler, evcil hayvan ve kanatlı Ekstralar ve Güçlendirme setleri mağazada. Sezon bitince kaybolacaklar — kaçırma.', pt: 'Todos os pacotes, os Extras com mascotes e asas e os kits de Fortalecimento voltaram à loja. Eles somem quando a temporada acabar — aproveite.' },
  shopPacksLeftLbl: { ru: 'Паки уйдут из магазина через:', en: 'Packs leave the shop in:', uk: 'Паки зникнуть з магазину через:', es: 'Los packs se van de la tienda en:', tr: 'Paketlerin mağazadan kalkmasına:', pt: 'Os pacotes saem da loja em:' },
  navShopBtn: { ru: 'Магазин', en: 'Shop', uk: 'Магазин', es: 'Tienda', tr: 'Mağaza', pt: 'Loja' },
  skillsHdrUpper: { ru: 'НАВЫКИ', en: 'SKILLS', uk: 'НАВИЧКИ', es: 'HABILIDADES', tr: 'YETENEKLER', pt: 'HABILIDADES' },
  gearSectionHdr: { ru: 'Снаряжение (нажми для снятия)', en: 'Equipment (tap to unequip)', uk: 'Спорядження (натисни, щоб зняти)', es: 'Equipo (toca para desequipar)', tr: 'Ekipman (çıkarmak için dokun)', pt: 'Equipamento (toque para desequipar)' },
  itemsSectionHdr: { ru: 'Предметы (нажми для экипировки)', en: 'Items (tap to equip)', uk: 'Предмети (натисни, щоб одягнути)', es: 'Objetos (toca para equipar)', tr: 'Eşyalar (kuşanmak için dokun)', pt: 'Itens (toque para equipar)' },
  upgradesTabLbl: { ru: 'Улучшения', en: 'Upgrades', uk: 'Покращення', es: 'Mejoras', tr: 'Geliştirmeler', pt: 'Melhorias' },
  enemiesLbl: { ru: 'Враги', en: 'Enemies', uk: 'Вороги', es: 'Enemigos', tr: 'Düşmanlar', pt: 'Inimigos' },
  monstersHdr: { ru: 'Монстры', en: 'Monsters', uk: 'Монстри', es: 'Monstruos', tr: 'Canavarlar', pt: 'Monstros' },
  skinsBtn: { ru: 'Скины', en: 'Skins', uk: 'Скіни', es: 'Aspectos', tr: 'Kostümler', pt: 'Skins' },
  skinsTabGacha: { ru: 'Призыв', en: 'Summon', uk: 'Призов', es: 'Invocar', tr: 'Çağırma', pt: 'Invocar' },
  skinsTabCollection: { ru: 'Коллекция', en: 'Collection', uk: 'Колекція', es: 'Colección', tr: 'Koleksiyon', pt: 'Coleção' },
  skinsBannerLiberty: { ru: 'Обычный призыв', en: 'Standard summon', uk: 'Звичайний призов', es: 'Invocación estándar', tr: 'Standart çağırma', pt: 'Invocação padrão' },
  skinsBannerGram: { ru: 'Героический призыв', en: 'Heroic summon', uk: 'Героїчний призов', es: 'Invocación heroica', tr: 'Kahraman çağırma', pt: 'Invocação heroica' },
  skinsOdds: { ru: 'Шансы', en: 'Odds', uk: 'Шанси', es: 'Probabilidades', tr: 'Şanslar', pt: 'Chances' },
  skinsPityFmt: { ru: 'Гарант {r}: через {n} круток', en: '{r} guaranteed in {n} rolls', uk: 'Гарант {r}: через {n} круток', es: '{r} garantizado en {n} tiradas', tr: '{r} garantisi: {n} çekiliş sonra', pt: '{r} garantido em {n} giros' },
  skinsTenGuarFmt: { ru: '×10 — минимум один {r}', en: '×10 — at least one {r}', uk: '×10 — мінімум один {r}', es: '×10 — al menos un {r}', tr: '×10 — en az bir {r}', pt: '×10 — pelo menos um {r}' },
  skinsRoll1: { ru: 'Призыв ×1', en: 'Summon ×1', uk: 'Призов ×1', es: 'Invocar ×1', tr: 'Çağır ×1', pt: 'Invocar ×1' },
  skinsRoll10: { ru: 'Призыв ×10', en: 'Summon ×10', uk: 'Призов ×10', es: 'Invocar ×10', tr: 'Çağır ×10', pt: 'Invocar ×10' },
  skinsNew: { ru: 'НОВЫЙ', en: 'NEW', uk: 'НОВИЙ', es: 'NUEVO', tr: 'YENİ', pt: 'NOVO' },
  skinsRefundFmt: { ru: '+{n} Liberty (макс. звёзды)', en: '+{n} Liberty (max stars)', uk: '+{n} Liberty (макс. зірки)', es: '+{n} Liberty (estrellas máx.)', tr: '+{n} Liberty (maks. yıldız)', pt: '+{n} Liberty (estrelas máx.)' },
  skinsEquip: { ru: 'Надеть', en: 'Equip', uk: 'Вдягнути', es: 'Equipar', tr: 'Giy', pt: 'Equipar' },
  skinsUnequip: { ru: 'Снять', en: 'Unequip', uk: 'Зняти', es: 'Quitar', tr: 'Çıkar', pt: 'Remover' },
  skinsEquipped: { ru: 'Надет', en: 'Equipped', uk: 'Вдягнуто', es: 'Equipado', tr: 'Giyildi', pt: 'Equipado' },
  skinsLocked: { ru: 'Нет в коллекции', en: 'Not owned', uk: 'Немає в колекції', es: 'No lo tienes', tr: 'Koleksiyonda yok', pt: 'Não possui' },
  skinsNone: { ru: 'Облик класса', en: 'Class look', uk: 'Вигляд класу', es: 'Aspecto de clase', tr: 'Sınıf görünümü', pt: 'Aparência da classe' },
  skinsOwnedFmt: { ru: 'Собрано {a} из {b}', en: 'Collected {a} of {b}', uk: 'Зібрано {a} з {b}', es: 'Reunidos {a} de {b}', tr: '{b} içinden {a} toplandı', pt: 'Coletados {a} de {b}' },
  skinsOff: { ru: 'Скины скоро появятся', en: 'Skins are coming soon', uk: 'Скіни скоро з’являться', es: 'Los aspectos llegarán pronto', tr: 'Kostümler yakında', pt: 'Skins em breve' },
  skinsInfo: { ru: 'Скин выпадает в сумку: его можно продать на рынке или активировать в коллекцию. Надеть можно только скин своего класса — он даёт бонус целиком. Скины других классов в коллекции дают 50% своего бонуса. Повтор: +1 звезда (до 5), каждая +20% к статам.', en: 'A skin changes your look and gives stats by rarity. You can only wear skins of your class — they give the full bonus. Skins of other classes can\'t be worn but give 50% of their bonus just from your collection. Duplicate: +1 star (up to 5), each +20% stats.', uk: 'Скін змінює вигляд і дає стати за рідкістю. Вдягнути можна лише скін свого класу — він дає бонус повністю. Скіни інших класів вдягнути не можна, але вони дають 50% свого бонусу просто з колекції. Повтор: +1 зірка (до 5), кожна +20% до статів.', es: 'El aspecto cambia tu apariencia y da estadísticas según su rareza. Solo puedes equipar aspectos de tu clase: dan el bono completo. Los de otras clases no se equipan, pero dan el 50% de su bono desde la colección. Repetido: +1 estrella (hasta 5), cada una +20%.', tr: 'Kostüm görünümünü değiştirir ve nadirliğine göre stat verir. Sadece kendi sınıfının kostümünü giyebilirsin — tam bonus verir. Diğer sınıfların kostümleri giyilemez ama koleksiyondan bonuslarının %50\'sini verir. Tekrar: +1 yıldız (5\'e kadar), her biri +%20.', pt: 'A skin muda a aparência e dá atributos pela raridade. Você só pode equipar skins da sua classe — dão o bônus completo. Skins de outras classes não podem ser equipadas, mas dão 50% do bônus só pela coleção. Repetida: +1 estrela (até 5), cada uma +20%.' },
  skinsHalfFmt: { ru: 'Бонус {n}%', en: 'Bonus {n}%', uk: 'Бонус {n}%', es: 'Bono {n}%', tr: 'Bonus %{n}', pt: 'Bônus {n}%' },
  skinsOk: { ru: 'Отлично', en: 'Great', uk: 'Чудово', es: 'Genial', tr: 'Harika', pt: 'Ótimo' },
  skinsCredit: { ru: 'Графика скинов: SKYZ0R, «400+ Items», CC-BY 4.0', en: 'Skin art: SKYZ0R, "400+ Items", CC-BY 4.0', uk: 'Графіка скінів: SKYZ0R, «400+ Items», CC-BY 4.0', es: 'Arte de aspectos: SKYZ0R, «400+ Items», CC-BY 4.0', tr: 'Kostüm grafikleri: SKYZ0R, «400+ Items», CC-BY 4.0', pt: 'Arte das skins: SKYZ0R, «400+ Items», CC-BY 4.0' },
  itemStarBtn: { ru: 'Звезда', en: 'Star', uk: 'Зірка', es: 'Estrella', tr: 'Yıldız', pt: 'Estrela' },
  itemStarMaxed: { ru: 'Максимум звёзд', en: 'Max stars', uk: 'Максимум зірок', es: 'Estrellas al máximo', tr: 'Maksimum yıldız', pt: 'Estrelas no máximo' },
  itemStarRuleFmt: { ru: 'Скрести с такой же вещью: обе не ниже +{n} и с одинаковыми звёздами. Вторая вещь сгорит, основная получит +1 ★ (+20% к статам).', en: 'Merge with an identical item: both at least +{n} with equal stars. The second item is destroyed, the main one gets +1 ★ (+20% stats).', uk: 'Схрести з такою ж річчю: обидві не нижче +{n} і з однаковими зірками. Друга річ згорить, основна отримає +1 ★ (+20% до статів).', es: 'Combina con un objeto idéntico: ambos al menos +{n} y con las mismas estrellas. El segundo se destruye y el principal gana +1 ★ (+20% de estadísticas).', tr: 'Aynı eşyayla birleştir: ikisi de en az +{n} ve eşit yıldızlı olmalı. İkinci eşya yok olur, ana eşya +1 ★ alır (+%20 stat).', pt: 'Combine com um item idêntico: ambos pelo menos +{n} e com as mesmas estrelas. O segundo é destruído, o principal ganha +1 ★ (+20% atributos).' },
  itemStarNow: { ru: 'Сейчас', en: 'Now', uk: 'Зараз', es: 'Ahora', tr: 'Şimdi', pt: 'Agora' },
  itemStarAfter: { ru: 'После', en: 'After', uk: 'Після', es: 'Después', tr: 'Sonra', pt: 'Depois' },
  itemStarPickLbl: { ru: 'Вторая вещь (сгорит):', en: 'Second item (destroyed):', uk: 'Друга річ (згорить):', es: 'Segundo objeto (se destruye):', tr: 'İkinci eşya (yok olur):', pt: 'Segundo item (destruído):' },
  itemStarNoneFmt: { ru: 'В сумке нет такой же вещи +{n} и выше с {s} ★.', en: 'No identical item +{n} or higher with {s} ★ in your bag.', uk: 'У сумці немає такої ж речі +{n} і вище з {s} ★.', es: 'No tienes un objeto idéntico +{n} o más con {s} ★.', tr: 'Çantada +{n} veya üstü, {s} ★ aynı eşya yok.', pt: 'Não há item idêntico +{n} ou mais com {s} ★ na bolsa.' },
  itemStarLowFmt: { ru: 'Сначала заточи эту вещь до +{n}.', en: 'Enhance this item to +{n} first.', uk: 'Спершу заточи цю річ до +{n}.', es: 'Primero mejora este objeto a +{n}.', tr: 'Önce bu eşyayı +{n} yap.', pt: 'Primeiro aprimore este item para +{n}.' },
  itemStarDo: { ru: 'Скрестить', en: 'Merge', uk: 'Схрестити', es: 'Combinar', tr: 'Birleştir', pt: 'Combinar' },
  itemStarDoneFmt: { ru: '{name}: теперь {n} ★', en: '{name}: now {n} ★', uk: '{name}: тепер {n} ★', es: '{name}: ahora {n} ★', tr: '{name}: artık {n} ★', pt: '{name}: agora {n} ★' },
  craftTabExchange: { ru: 'Обмен', en: 'Exchange', uk: 'Обмін', es: 'Intercambio', tr: 'Takas', pt: 'Troca' },
  bxHintFmt: { ru: 'Отметь, какие книги отдать. Каждые {a} книг — одна обычная книга своего класса на выбор ({a} → 1, 10 → 2). {b} книг — случайная легендарная книга своего класса, шанс 100%.', en: 'Mark which books to give. Every {a} books — one common book of your class of your choice ({a} → 1, 10 → 2). {b} books — a random legendary book of your class, 100% chance.', uk: 'Познач, які книги віддати. Кожні {a} книг — одна звичайна книга свого класу на вибір ({a} → 1, 10 → 2). {b} книг — випадкова легендарна книга свого класу, шанс 100%.', es: 'Marca qué libros entregar. Cada {a} libros: un libro común de tu clase a elegir ({a} → 1, 10 → 2). {b} libros: un libro legendario aleatorio de tu clase, 100%.', tr: 'Hangi kitapları vereceğini işaretle. Her {a} kitap — sınıfının seçtiğin bir sıradan kitabı ({a} → 1, 10 → 2). {b} kitap — sınıfının rastgele efsanevi kitabı, %100.', pt: 'Marque quais livros dar. Cada {a} livros — um livro comum da sua classe à escolha ({a} → 1, 10 → 2). {b} livros — um livro lendário aleatório da sua classe, 100%.' },
  bxGiveHdr: { ru: 'Отдать книги', en: 'Books to give', uk: 'Віддати книги', es: 'Libros a entregar', tr: 'Verilecek kitaplar', pt: 'Livros a dar' },
  bxPickedFmt: { ru: 'Выбрано: {n}', en: 'Selected: {n}', uk: 'Вибрано: {n}', es: 'Elegidos: {n}', tr: 'Seçili: {n}', pt: 'Selecionados: {n}' },
  bxAutoFmt: { ru: 'Выбрать {n}', en: 'Pick {n}', uk: 'Вибрати {n}', es: 'Elegir {n}', tr: '{n} seç', pt: 'Escolher {n}' },
  bxNoBooks: { ru: 'В сумке нет книг для обмена', en: 'No books to exchange in your bag', uk: 'У сумці немає книг для обміну', es: 'No tienes libros para intercambiar', tr: 'Çantada takas edilecek kitap yok', pt: 'Não há livros para trocar na bolsa' },
  bxSwapHdrFmt: { ru: '{n} книг → книга на выбор', en: '{n} books → book of your choice', uk: '{n} книг → книга на вибір', es: '{n} libros → libro a elegir', tr: '{n} kitap → seçtiğin kitap', pt: '{n} livros → livro à escolha' },
  bxSwapBtnFmt: { ru: 'Обменять {n} → {name}', en: 'Exchange {n} → {name}', uk: 'Обміняти {n} → {name}', es: 'Cambiar {n} → {name}', tr: '{n} takas et → {name}', pt: 'Trocar {n} → {name}' },
  bxPickTarget: { ru: 'Выберите книгу выше', en: 'Choose a book above', uk: 'Оберіть книгу вище', es: 'Elige un libro arriba', tr: 'Yukarıdan bir kitap seç', pt: 'Escolha um livro acima' },
  bxLegendHdrFmt: { ru: '{n} книг → случайная легендарная', en: '{n} books → random legendary', uk: '{n} книг → випадкова легендарна', es: '{n} libros → legendario aleatorio', tr: '{n} kitap → rastgele efsanevi', pt: '{n} livros → lendário aleatório' },
  bxLegendBtnFmt: { ru: 'Обменять {n} книг', en: 'Exchange {n} books', uk: 'Обміняти {n} книг', es: 'Cambiar {n} libros', tr: '{n} kitabı takas et', pt: 'Trocar {n} livros' },
  bxPickExactFmt: { ru: 'Выберите ровно {n} книг', en: 'Select exactly {n} books', uk: 'Оберіть рівно {n} книг', es: 'Elige exactamente {n} libros', tr: 'Tam olarak {n} kitap seç', pt: 'Selecione exatamente {n} livros' },
  statPvpAtkLbl: { ru: 'Атака в PvP', en: 'PvP attack', uk: 'Атака в PvP', es: 'Ataque PvP', tr: 'PvP saldırı', pt: 'Ataque PvP' },
  statPvpDefLbl: { ru: 'Защита в PvP', en: 'PvP defense', uk: 'Захист у PvP', es: 'Defensa PvP', tr: 'PvP savunma', pt: 'Defesa PvP' },
  craftOwnClassItem: { ru: 'Предмет вашего класса', en: 'Item of your class', uk: 'Предмет вашого класу', es: 'Objeto de tu clase', tr: 'Sınıfına ait eşya', pt: 'Item da sua classe' },
  maintTitle: { ru: 'Идёт обновление', en: 'Update in progress', uk: 'Йде оновлення', es: 'Actualización en curso', tr: 'Güncelleme yapılıyor', pt: 'Atualização em andamento' },
  maintChatBtn: { ru: 'Вступайте в чат', en: 'Join the chat', uk: 'Вступайте в чат', es: 'Únete al chat', tr: 'Sohbete katıl', pt: 'Entre no chat' },
  maintChatSub: { ru: 'для информации', en: 'for news', uk: 'для інформації', es: 'para informarte', tr: 'bilgi için', pt: 'para informações' },
  catSkins: { ru: 'Скины', en: 'Skins', uk: 'Скіни', es: 'Aspectos', tr: 'Kostümler', pt: 'Skins' },
  skinsToBag: { ru: 'Скины в сумке: активируй их в коллекцию или продай на рынке', en: 'Skins are in your bag: activate them into your collection or sell on the market', uk: 'Скіни в сумці: активуй їх у колекцію або продай на ринку', es: 'Los aspectos están en tu bolsa: actívalos en tu colección o véndelos en el mercado', tr: 'Kostümler çantada: koleksiyona etkinleştir veya pazarda sat', pt: 'As skins estão na bolsa: ative na coleção ou venda no mercado' },
  skinsActivate: { ru: 'Активировать', en: 'Activate', uk: 'Активувати', es: 'Activar', tr: 'Etkinleştir', pt: 'Ativar' },
  skinsActivateFmt: { ru: 'Активировать ({n})', en: 'Activate ({n})', uk: 'Активувати ({n})', es: 'Activar ({n})', tr: 'Etkinleştir ({n})', pt: 'Ativar ({n})' },
  skinsActivateAllFmt: { ru: 'Активировать все ({n})', en: 'Activate all ({n})', uk: 'Активувати всі ({n})', es: 'Activar todos ({n})', tr: 'Hepsini etkinleştir ({n})', pt: 'Ativar todas ({n})' },
  skinsActNewFmt: { ru: '«{name}» добавлен в коллекцию', en: '«{name}» added to your collection', uk: '«{name}» додано до колекції', es: '«{name}» añadido a la colección', tr: '«{name}» koleksiyona eklendi', pt: '«{name}» adicionada à coleção' },
  skinsActStarFmt: { ru: '«{name}»: теперь {n} ★', en: '«{name}»: now {n} ★', uk: '«{name}»: тепер {n} ★', es: '«{name}»: ahora {n} ★', tr: '«{name}»: artık {n} ★', pt: '«{name}»: agora {n} ★' },
  skinsActRefundFmt: { ru: '«{name}» уже 5 ★ — получено {n} Liberty', en: '«{name}» is already 5 ★ — got {n} Liberty', uk: '«{name}» вже 5 ★ — отримано {n} Liberty', es: '«{name}» ya tiene 5 ★: recibes {n} Liberty', tr: '«{name}» zaten 5 ★ — {n} Liberty alındı', pt: '«{name}» já tem 5 ★ — recebeu {n} Liberty' },
  skinsItemOwnHint: { ru: 'Скин твоего класса: после активации его можно надеть — облик и полный бонус.', en: 'Your class skin: after activation you can wear it — look and full bonus.', uk: 'Скін твого класу: після активації його можна вдягнути — вигляд і повний бонус.', es: 'Aspecto de tu clase: tras activarlo puedes equiparlo, con apariencia y bono completo.', tr: 'Kendi sınıfının kostümü: etkinleştirince giyebilirsin — görünüm ve tam bonus.', pt: 'Skin da sua classe: após ativar, pode equipar — aparência e bônus completo.' },
  skinsItemOtherHintFmt: { ru: 'Скин другого класса: надеть нельзя, но в коллекции даёт {n}% бонуса.', en: 'Another class skin: can\'t be worn, but gives {n}% of its bonus in your collection.', uk: 'Скін іншого класу: вдягнути не можна, але в колекції дає {n}% бонусу.', es: 'Aspecto de otra clase: no se equipa, pero da el {n}% del bono en la colección.', tr: 'Başka sınıfın kostümü: giyilemez ama koleksiyonda bonusun %{n}\'ini verir.', pt: 'Skin de outra classe: não pode equipar, mas dá {n}% do bônus na coleção.' },
  skinsItemHaveFmt: { ru: 'Уже в коллекции: {n} ★ — активация добавит звезду.', en: 'Already in collection: {n} ★ — activating adds a star.', uk: 'Вже в колекції: {n} ★ — активація додасть зірку.', es: 'Ya en la colección: {n} ★; activarlo añade una estrella.', tr: 'Zaten koleksiyonda: {n} ★ — etkinleştirmek yıldız ekler.', pt: 'Já na coleção: {n} ★ — ativar adiciona uma estrela.' },
  skinsItemMarketHint: { ru: 'Скин можно продать на рынке', en: 'You can sell the skin on the market', uk: 'Скін можна продати на ринку', es: 'Puedes vender el aspecto en el mercado', tr: 'Kostümü pazarda satabilirsin', pt: 'Pode vender a skin no mercado' },
  marketMinQtyFmt:  { ru: 'Продаётся от {n} шт.', en: 'Sold from {n} pcs', uk: 'Продається від {n} шт.', es: 'Se vende desde {n} uds.', tr: 'En az {n} adet satılır', pt: 'Vendido a partir de {n} un.' },
  ratingCodexTab:   { ru: 'Кодекс', en: 'Codex', uk: 'Кодекс', es: 'Códice', tr: 'Kodeks', pt: 'Códice' },
  ratingCodexSets:  { ru: 'наборов', en: 'sets', uk: 'наборів', es: 'sets', tr: 'set', pt: 'sets' },
  ratingCodexInfo:  { ru: 'Места по числу закрытых наборов кодекса. 1 место: +15% к атаке, опыту и дропу · 2 место: +10% · 3 место: +5% · 4–10 места: +2%', en: 'Ranked by completed codex sets. 1st: +15% attack, XP and drop · 2nd: +10% · 3rd: +5% · 4th–10th: +2%', uk: 'Місця за кількістю закритих наборів кодексу. 1 місце: +15% до атаки, досвіду та дропу · 2 місце: +10% · 3 місце: +5% · 4–10 місця: +2%', es: 'Clasificación por sets del códice completados. 1.º: +15% ataque, EXP y botín · 2.º: +10% · 3.º: +5% · 4.º–10.º: +2%', tr: 'Tamamlanan kodeks setlerine göre sıralama. 1.: +%15 saldırı, XP ve ganimet · 2.: +%10 · 3.: +%5 · 4.–10.: +%2', pt: 'Classificação por sets do códice concluídos. 1º: +15% ataque, XP e drop · 2º: +10% · 3º: +5% · 4º–10º: +2%' },
  ratingCodexBonus: { ru: '+{n}% атака/опыт/дроп', en: '+{n}% atk/XP/drop', uk: '+{n}% атака/досвід/дроп', es: '+{n}% atq/EXP/botín', tr: '+%{n} saldırı/XP/ganimet', pt: '+{n}% atq/XP/drop' },
  ratingPlayersTab: { ru: 'Игроки', en: 'Players', uk: 'Гравці', es: 'Jugadores', tr: 'Oyuncular', pt: 'Jogadores' },
  vipSystemHdr: { ru: 'VIP Система', en: 'VIP System', uk: 'VIP Система', es: 'Sistema VIP', tr: 'VIP Sistemi', pt: 'Sistema VIP' },
  marketTabLots: { ru: 'Лоты', en: 'Listings', uk: 'Лоти', es: 'Publicaciones', tr: 'İlanlar', pt: 'Anúncios' },
  marketTabMine: { ru: 'Мои лоты', en: 'My Listings', uk: 'Мої лоти', es: 'Mis Publicaciones', tr: 'İlanlarım', pt: 'Meus Anúncios' },
  marketTabHistory: { ru: 'История', en: 'History', uk: 'Історія', es: 'Historial', tr: 'Geçmiş', pt: 'Histórico' },
  marketTabVolume: { ru: 'Объём', en: 'Volume', uk: 'Обсяг', es: 'Volumen', tr: 'Hacim', pt: 'Volume' },
  marketVolumeBoughtLbl: { ru: 'Куплено всего', en: 'Total bought', uk: 'Куплено всього', es: 'Total comprado', tr: 'Toplam satın alınan', pt: 'Total comprado' },
  marketVolumeSoldLbl: { ru: 'Продано всего', en: 'Total sold', uk: 'Продано всього', es: 'Total vendido', tr: 'Toplam satılan', pt: 'Total vendido' },
  marketVolumeTotalLbl: { ru: 'Общий объём', en: 'Total volume', uk: 'Загальний обсяг', es: 'Volumen total', tr: 'Toplam hacim', pt: 'Volume total' },
  marketVolumeVipHdr: { ru: 'Прогресс в VIP', en: 'VIP progress', uk: 'Прогрес у VIP', es: 'Progreso VIP', tr: 'VIP ilerlemesi', pt: 'Progresso VIP' },
  gramShopHdr: { ru: 'Магазин GRAM', en: 'GRAM Shop', uk: 'Магазин GRAM', es: 'Tienda GRAM', tr: 'GRAM Mağazası', pt: 'Loja GRAM' },
  shopTabPacks: { ru: 'Паки', en: 'Packs', uk: 'Паки', es: 'Packs', tr: 'Paketler', pt: 'Pacotes' },
  shopTabPets: { ru: 'Допы', en: 'Extras', uk: 'Додатки', es: 'Extras', tr: 'Ekstralar', pt: 'Extras' },
  shopTabEmpower: { ru: 'Усиление', en: 'Empowerment', uk: 'Посилення', es: 'Potenciación', tr: 'Güçlendirme', pt: 'Potencialização' },
  talkBtnLbl: { ru: 'Поговорить', en: 'Talk', uk: 'Поговорити', es: 'Hablar', tr: 'Konuş', pt: 'Falar' },
  deathXpPenaltyLine: { ru: '−50% опыта на 5 минут', en: '−50% XP for 5 minutes', uk: '−50% досвіду на 5 хвилин', es: '−50% de XP durante 5 minutos', tr: '5 dakika boyunca −%50 tecrübe', pt: '−50% de XP por 5 minutos' },
  chatMentionHint: { ru: 'Отметьте @ник в сообщении, чтобы начать беседу', en: 'Mention @nick in a message to start a conversation', uk: 'Відмітьте @нік у повідомленні, щоб почати бесіду', es: 'Menciona a @nick en un mensaje para iniciar una conversación', tr: 'Sohbet başlatmak için mesajda @kullanıcı etiketle', pt: 'Mencione @nick em uma mensagem para iniciar uma conversa' },
  skillsTabLbl: { ru: 'Навыки', en: 'Skills', uk: 'Навички', es: 'Habilidades', tr: 'Yetenekler', pt: 'Habilidades' },
  empowerTabLbl: { ru: 'Усиление', en: 'Empowerment', uk: 'Посилення', es: 'Potenciación', tr: 'Güçlendirme', pt: 'Potencialização' },
  disassembleTabLbl: { ru: 'Разбор', en: 'Disassembly', uk: 'Розбір', es: 'Desmontaje', tr: 'Sökme', pt: 'Desmontagem' },
  disassembleHdr: { ru: 'Разбор предметов на Либерти:', en: 'Disassemble items for Liberty:', uk: 'Розбір предметів на Ліберті:', es: 'Desmontar objetos por Liberty:', tr: 'Eşyaları Liberty için sök:', pt: 'Desmontar itens por Liberty:' },
  disassembleRangeFmt: { ru: '{r} — {min}-{max} Либерти', en: '{r} — {min}-{max} Liberty', uk: '{r} — {min}-{max} Ліберті', es: '{r} — {min}-{max} Liberty', tr: '{r} — {min}-{max} Liberty', pt: '{r} — {min}-{max} Liberty' },
  disassembleBtnFmt: { ru: 'Разобрать ({min}-{max})', en: 'Disassemble ({min}-{max})', uk: 'Розібрати ({min}-{max})', es: 'Desmontar ({min}-{max})', tr: 'Sök ({min}-{max})', pt: 'Desmontar ({min}-{max})' },
  disassembleEmptyLbl: { ru: 'Нет предметов, которые можно разобрать', en: 'No items available to disassemble', uk: 'Немає предметів для розбору', es: 'No hay objetos para desmontar', tr: 'Sökülecek eşya yok', pt: 'Nenhum item para desmontar' },
  disassembleOneBtn: { ru: 'Разобрать', en: 'Disassemble', uk: 'Розібрати', es: 'Desmontar', tr: 'Sök', pt: 'Desmontar' },
  disassemblePricesLbl: { ru: '(цены — нажмите)', en: '(prices — tap)', uk: '(ціни — натисніть)', es: '(precios — toca)', tr: '(fiyatlar — dokun)', pt: '(preços — toque)' },
  disassembleAllLbl: { ru: 'Все', en: 'All', uk: 'Усі', es: 'Todo', tr: 'Tümü', pt: 'Todos' },
  disassembleGearLbl: { ru: 'Снаряжение', en: 'Gear', uk: 'Спорядження', es: 'Equipo', tr: 'Ekipman', pt: 'Equipamento' },
  disassemblePetLbl: { ru: 'Питомцы', en: 'Pets', uk: 'Улюбленці', es: 'Mascotas', tr: 'Evcil hayvanlar', pt: 'Mascotes' },
  disassembleRuneLbl: { ru: 'Руны', en: 'Runes', uk: 'Руни', es: 'Runas', tr: 'Rünler', pt: 'Runas' },
  disassembleSelAllLbl: { ru: 'Выбрать всё', en: 'Select all', uk: 'Вибрати все', es: 'Seleccionar todo', tr: 'Tümünü seç', pt: 'Selecionar tudo' },
  disassembleNoneLbl: { ru: 'Снять выбор', en: 'Clear', uk: 'Зняти вибір', es: 'Quitar selección', tr: 'Seçimi kaldır', pt: 'Limpar seleção' },
  disassembleSelFmt: { ru: 'Выбрано: {n}', en: 'Selected: {n}', uk: 'Вибрано: {n}', es: 'Seleccionados: {n}', tr: 'Seçilen: {n}', pt: 'Selecionados: {n}' },
  disassembleSelBtn: { ru: 'Разобрать выбранные', en: 'Disassemble selected', uk: 'Розібрати вибрані', es: 'Desmontar seleccionados', tr: 'Seçilenleri sök', pt: 'Desmontar selecionados' },
  disassembleManyConfirmFmt: { ru: 'Разобрать предметы ({n} шт.) за {min}-{max} Либерти? Отменить будет нельзя.', en: 'Disassemble {n} items for {min}-{max} Liberty? This cannot be undone.', uk: 'Розібрати предмети ({n} шт.) за {min}-{max} Ліберті? Скасувати не вийде.', es: '¿Desmontar {n} objetos por {min}-{max} Liberty? No se puede deshacer.', tr: '{n} eşya {min}-{max} Liberty için sökülsün mü? Geri alınamaz.', pt: 'Desmontar {n} itens por {min}-{max} Liberty? Não dá para desfazer.' },
  disassembleValuableLbl: { ru: 'Среди них ценные:', en: 'Valuable ones among them:', uk: 'Серед них цінні:', es: 'Entre ellos hay valiosos:', tr: 'Aralarında değerliler var:', pt: 'Entre eles há valiosos:' },
  disassembleDoneFmt: { ru: 'Разобрано: {n} · +{liberty} Либерти', en: 'Disassembled: {n} · +{liberty} Liberty', uk: 'Розібрано: {n} · +{liberty} Ліберті', es: 'Desmontados: {n} · +{liberty} Liberty', tr: 'Sökülen: {n} · +{liberty} Liberty', pt: 'Desmontados: {n} · +{liberty} Liberty' },
  disassembleConfirmFmt: { ru: 'Разобрать «{name}» за {min}-{max} Либерти? Отменить будет нельзя.', en: 'Disassemble "{name}" for {min}-{max} Liberty? This cannot be undone.', uk: 'Розібрати «{name}» за {min}-{max} Ліберті? Скасувати не вийде.', es: '¿Desmontar "{name}" por {min}-{max} Liberty? No se puede deshacer.', tr: '"{name}" {min}-{max} Liberty için sökülsün mü? Geri alınamaz.', pt: 'Desmontar "{name}" por {min}-{max} Liberty? Não dá para desfazer.' },
  hudBtnLbl: { ru: 'В HUD', en: 'To HUD', uk: 'У HUD', es: 'Al HUD', tr: 'HUD\'a', pt: 'No HUD' },
  mapPanelTitle: { ru: 'Карта подземелья', en: 'Dungeon Map', uk: 'Карта підземелля', es: 'Mapa de la Mazmorra', tr: 'Zindan Haritası', pt: 'Mapa da Masmorra' },
  mapYouLbl: { ru: 'Вы', en: 'You', uk: 'Ви', es: 'Tú', tr: 'Sen', pt: 'Você' },
  skillLevelUpToast: { ru: '↑ Навык +{n} ур.!', en: '↑ Skill +{n} lvl.!', uk: '↑ Навик +{n} рів.!', es: '↑ ¡Habilidad +{n} niv.!', tr: '↑ Yetenek +{n} sv.!', pt: '↑ Habilidade +{n} nív.!' },
  passiveLevelUpToast: { ru: '↑ Пассивка +{n} ур.!', en: '↑ Passive +{n} lvl.!', uk: '↑ Пасивка +{n} рів.!', es: '↑ ¡Pasiva +{n} niv.!', tr: '↑ Pasif +{n} sv.!', pt: '↑ Passiva +{n} nív.!' },
});

function t(key) {
  const e = I18N_UI[key];
  if (!e) return key;
  return e[currentLang] || e.ru || key;
}
// Same as t() but substitutes {varName} placeholders from `vars`.
function tVars(key, vars) {
  let s = t(key);
  Object.keys(vars || {}).forEach(k => { s = s.split('{' + k + '}').join(vars[k]); });
  return s;
}

// Applies every [data-i18n] / [data-i18n-placeholder] element in the current
// DOM — covers the static chrome (nav tabs, chat panel, death screen,
// profile sub-tabs). Called on load and on every language switch.
function applyDomTranslations() {
  document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-placeholder]').forEach(el => { el.placeholder = t(el.dataset.i18nPlaceholder); });
  document.querySelectorAll('[data-i18n-aria]').forEach(el => { el.setAttribute('aria-label', t(el.dataset.i18nAria)); });
}

// ── Content dictionaries (keyed by the same ids the data already uses) ──

const I18N_CLASSES = {
  lev:         { en: 'Tank',        uk: 'Танк',         es: 'Tanque',              tr: 'Tank',            pt: 'Tanque' },
  deathknight: { en: 'Death Knight',uk: 'Лицар Смерті', es: 'Caballero de la Muerte', tr: 'Ölüm Şövalyesi', pt: 'Cavaleiro da Morte' },
  ranger:      { en: 'Ranger',      uk: 'Єгер',         es: 'Guardabosques',       tr: 'Avcı',            pt: 'Guardião' },
  mage:        { en: 'Mage',        uk: 'Маг',          es: 'Mago',                tr: 'Büyücü',          pt: 'Mago' },
  warlock:     { en: 'Healer',      uk: 'Цілитель',     es: 'Sanador',             tr: 'Şifacı',          pt: 'Curandeiro' },
  runefighter: { en: 'Rune Fighter',uk: 'Рунний боєць', es: 'Guerrero rúnico',    tr: 'Rün Savaşçısı',  pt: 'Guerreiro Rúnico' },
  assassin:    { en: 'Assassin',    uk: 'Асасин',       es: 'Asesino',             tr: 'Suikastçı',       pt: 'Assassino' },
};

// key: class -> skillKey -> {name, desc}
const I18N_SKILLS = {
  lev: {
    Q: { name: { en: 'Frost Strike',   uk: 'Крижаний удар', es: 'Golpe Helado',      tr: 'Buz Darbesi',     pt: 'Golpe Gélido' },
         desc: { en: '×2 damage to target + 3s stun', uk: '×2 урону по цілі + оглушення 3 сек', es: '×2 daño al objetivo + 3s de aturdimiento', tr: 'Hedefe ×2 hasar + 3sn sersemletme', pt: '×2 de dano no alvo + atordoamento de 3s' } },
    W: { name: { en: 'Blade Whirl',    uk: 'Вихор клинків', es: 'Torbellino de Hojas', tr: 'Bıçak Kasırgası', pt: 'Redemoinho de Lâminas' },
         desc: { en: 'AOE damage, radius 110', uk: 'АОЕ урон, радіус 110', es: 'Daño en área, radio 110', tr: 'Alan hasarı, yarıçap 110', pt: 'Dano em área, raio 110' } },
    E: { name: { en: 'Wrath of the Dead', uk: 'Гнів мерця', es: 'Ira del Muerto',    tr: 'Ölünün Gazabı',   pt: 'Fúria do Morto' },
         desc: { en: '+80% defense for 10s', uk: '+80% захисту на 10 сек', es: '+80% de defensa durante 10s', tr: '10sn boyunca +%80 savunma', pt: '+80% de defesa por 10s' } },
    R: { name: { en: 'Dash of Light',  uk: 'Ривок світла',  es: 'Arremetida de Luz', tr: 'Işık Atılımı',    pt: 'Investida da Luz' },
         desc: { en: 'Dashes to target dealing damage', uk: 'Ривок до цілі з уроном', es: 'Embiste hacia el objetivo infligiendo daño', tr: 'Hedefe atılıp hasar verir', pt: 'Avança até o alvo causando dano' } },
  },
  deathknight: {
    Q: { name: { en: 'Vampirism',      uk: 'Вампіризм',     es: 'Vampirismo',        tr: 'Vampirlik',       pt: 'Vampirismo' },
         desc: { en: 'Lifesteal 10% of damage dealt for 10s (HP and 10× CP)', uk: 'Вампіризм 10% від удару на 10 сек (HP і ×10 ЦП)', es: 'Robo de vida 10% del daño infligido durante 10s (HP y ×10 CP)', tr: '10sn boyunca verilen hasarın %10\'unu can olarak al (HP ve ×10 CP)', pt: 'Roubo de vida de 10% do dano causado por 10s (HP e ×10 CP)' } },
    W: { name: { en: 'Blade Vortex',   uk: 'Вихор клинка',  es: 'Vórtice de Hoja',   tr: 'Bıçak Girdabı',   pt: 'Vórtice de Lâmina' },
         desc: { en: 'AOE damage, radius 110', uk: 'АОЕ урон, радіус 110', es: 'Daño en área, radio 110', tr: 'Alan hasarı, yarıçap 110', pt: 'Dano em área, raio 110' } },
    E: { name: { en: 'Rage',           uk: 'Лють',          es: 'Furia',             tr: 'Öfke',            pt: 'Fúria' },
         desc: { en: '+20% attack for 5s', uk: '+20% атаки на 5 сек', es: '+20% de ataque durante 5s', tr: '5sn boyunca +%20 saldırı', pt: '+20% de ataque por 5s' } },
    R: { name: { en: 'Roll',           uk: 'Кувирок',       es: 'Voltereta',         tr: 'Takla',           pt: 'Rolamento' },
         desc: { en: 'Dashes to target dealing damage', uk: 'Ривок до цілі з уроном', es: 'Embiste hacia el objetivo infligiendo daño', tr: 'Hedefe atılıp hasar verir', pt: 'Avança até o alvo causando dano' } },
  },
  ranger: {
    Q: { name: { en: 'Multi-Shot',     uk: 'Мультипостріл', es: 'Disparo Múltiple', tr: 'Çoklu Atış',      pt: 'Tiro Múltiplo' },
         desc: { en: '3 arrows at ±0.35 rad angle', uk: '3 стріли під кутом ±0.35 рад', es: '3 flechas en ángulo ±0.35 rad', tr: '±0.35 rad açıyla 3 ok', pt: '3 flechas em ângulo de ±0.35 rad' } },
    W: { name: { en: 'Combo Arrow',    uk: 'Комбо-стріла',  es: 'Flecha Combo',     tr: 'Kombo Ok',        pt: 'Flecha Combo' },
         desc: { en: '3 arrows ×1 damage', uk: '3 стріли ×1 урон', es: '3 flechas ×1 daño', tr: '3 ok ×1 hasar', pt: '3 flechas ×1 dano' } },
    E: { name: { en: 'Jump',           uk: 'Стрибок',       es: 'Salto',             tr: 'Zıplama',         pt: 'Salto' },
         desc: { en: 'Dash 160px', uk: 'Ривок 160px', es: 'Embestida 160px', tr: '160px atılım', pt: 'Investida de 160px' } },
    R: { name: { en: 'Attack Speed',   uk: 'Швидкість атаки', es: 'Velocidad de Ataque', tr: 'Saldırı Hızı', pt: 'Velocidade de Ataque' },
         desc: { en: '×1.5 attack speed for 5s', uk: '×1.5 швидкості атаки на 5 сек', es: '×1.5 velocidad de ataque durante 5s', tr: '5sn boyunca ×1.5 saldırı hızı', pt: '×1.5 de velocidade de ataque por 5s' } },
  },
  mage: {
    Q: { name: { en: 'Frost Orb',      uk: 'Крижана куля',  es: 'Orbe de Hielo',    tr: 'Buz Küresi',      pt: 'Orbe de Gelo' },
         desc: { en: 'Projectile ×2 damage', uk: 'Снаряд ×2 урону', es: 'Proyectil ×2 daño', tr: 'Mermi ×2 hasar', pt: 'Projétil ×2 de dano' } },
    W: { name: { en: 'Frost Nova',     uk: 'Крижана нова',  es: 'Nova de Hielo',    tr: 'Buz Nova',        pt: 'Nova de Gelo' },
         desc: { en: 'AOE damage 130 + 3s freeze', uk: 'АОЕ урон 130 + заморозка 3 сек', es: 'Daño en área 130 + congelación 3s', tr: 'Alan hasarı 130 + 3sn donma', pt: 'Dano em área 130 + congelamento de 3s' } },
    E: { name: { en: 'Barrier',        uk: 'Бар\'єр',       es: 'Barrera',          tr: 'Bariyer',         pt: 'Barreira' },
         desc: { en: '+50% defense for 3s', uk: '+50% захисту на 3 сек', es: '+50% de defensa durante 3s', tr: '3sn boyunca +%50 savunma', pt: '+50% de defesa por 3s' } },
    R: { name: { en: 'Teleport',       uk: 'Телепорт',      es: 'Teletransporte',   tr: 'Işınlanma',       pt: 'Teleporte' },
         desc: { en: 'Dash 360px in facing direction', uk: 'Ривок 360px за напрямком', es: 'Embestida 360px en la dirección', tr: 'Baktığı yöne 360px atılım', pt: 'Investida de 360px na direção' } },
  },
  warlock: {
    Q: { name: { en: 'Dark Heal',      uk: 'Темне зцілення', es: 'Curación Oscura', tr: 'Karanlık Şifa',   pt: 'Cura Sombria' },
         desc: { en: '+20% maxHP and 10× as much CP, AOE damage ×1.5 (radius 150)', uk: '+20% від макс. HP і в 10 разів більше ЦП, урон ×1.5 по площі (радіус 150)', es: '+20% de HP máx. y 10 veces más CP, daño en área ×1.5 (radio 150)', tr: '+%20 maksimum HP ve 10 kat CP, alan hasarı ×1.5 (yarıçap 150)', pt: '+20% do HP máximo e 10 vezes mais CP, dano em área ×1.5 (raio 150)' } },
    W: { name: { en: 'Chains of Darkness', uk: 'Кайдани темряви', es: 'Cadenas de Oscuridad', tr: 'Karanlık Zincirleri', pt: 'Correntes das Trevas' },
         desc: { en: 'Roots target in place for 3s', uk: 'Утримує ціль на місці 3 сек', es: 'Inmoviliza al objetivo durante 3s', tr: 'Hedefi 3sn boyunca yerinde tutar', pt: 'Prende o alvo no lugar por 3s' } },
    E: { name: { en: 'Dark Shield',    uk: 'Темний щит',    es: 'Escudo Oscuro',    tr: 'Karanlık Kalkan', pt: 'Escudo Sombrio' },
         desc: { en: '+50% defense to self and party for 4s', uk: '+50% захисту собі й паті на 4 сек', es: '+50% de defensa a ti y al grupo durante 4s', tr: '4sn boyunca kendine ve gruba +%50 savunma', pt: '+50% de defesa para você e o grupo por 4s' } },
    R: { name: { en: 'Dark Prayer',    uk: 'Темна молитва', es: 'Oración Oscura',   tr: 'Karanlık Dua',    pt: 'Oração Sombria' },
         desc: { en: '+10% maxHP to self and +10% to party and 10× as much CP; AOE damage ×2 (radius 180)', uk: '+10% макс. HP собі та +10% паті і в 10 разів більше ЦП; +30% захисту на 6 сек; урон ×2 по площі (радіус 180)', es: '+10% de HP máx. a ti y +10% al grupo y 10 veces más CP; +30% de defensa durante 6s; daño en área ×2 (radio 180)', tr: 'Kendine +%10, grubuna +%10 maksimum HP ve 10 kat CP; 6sn boyunca +%30 savunma; alan hasarı ×2 (yarıçap 180)', pt: '+10% do HP máximo para você e +10% para o grupo e 10 vezes mais CP; +30% de defesa por 6s; dano em área ×2 (raio 180)' } },
  },
  runefighter: {
    Q: { name: { en: 'Strong Strike', uk: 'Сильний удар', es: 'Golpe Fuerte', tr: 'Güçlü Vuruş', pt: 'Golpe Forte' },
         desc: { en: '3 hits in a row', uk: '3 удари поспіль', es: '3 golpes seguidos', tr: 'Art arda 3 vuruş', pt: '3 golpes seguidos' } },
    W: { name: { en: 'Shake', uk: 'Струс', es: 'Sacudida', tr: 'Sarsıntı', pt: 'Tremor' },
         desc: { en: 'AOE ×3 damage, radius 150', uk: 'АОЕ ×3 урону, радіус 150', es: 'Daño en área ×3, radio 150', tr: 'Alan hasarı ×3, yarıçap 150', pt: 'Dano em área ×3, raio 150' } },
    E: { name: { en: 'Regeneration', uk: 'Регенерація', es: 'Regeneración', tr: 'Yenilenme', pt: 'Regeneração' },
         desc: { en: '+5 HP and 50 CP/sec for 10s', uk: '+5 HP і 50 ЦП/сек на 10 сек', es: '+5 HP y 50 CP/seg durante 10s', tr: '10sn boyunca +5 HP ve 50 CP/sn', pt: '+5 HP e 50 CP/seg por 10s' } },
    R: { name: { en: 'Slow', uk: 'Уповільнення', es: 'Ralentización', tr: 'Yavaşlatma', pt: 'Lentidão' },
         desc: { en: 'Leap ×2 damage + 50% slow for 3s', uk: 'Стрибок ×2 урону + уповільнення 50% на 3 сек', es: 'Salto ×2 daño + ralentización 50% durante 3s', tr: 'Sıçrama ×2 hasar + %50 yavaşlatma, 3sn', pt: 'Salto ×2 de dano + lentidão de 50% por 3s' } },
  },
  assassin: {
    Q: { name: { en: 'Death Whisper', uk: 'Шепіт смерті', es: 'Susurro de Muerte', tr: 'Ölüm Fısıltısı', pt: 'Sussurro da Morte' },
         desc: { en: '×3 damage strike', uk: 'Удар ×3 урону', es: 'Golpe ×3 daño', tr: '×3 hasarlı vuruş', pt: 'Golpe ×3 de dano' } },
    W: { name: { en: 'Rampage', uk: 'Буйство', es: 'Frenesí', tr: 'Çılgınlık', pt: 'Fúria' },
         desc: { en: 'AOE ×2 damage, radius 120', uk: 'АОЕ ×2 урону, радіус 120', es: 'Daño en área ×2, radio 120', tr: 'Alan hasarı ×2, yarıçap 120', pt: 'Dano em área ×2, raio 120' } },
    E: { name: { en: 'Pierce', uk: 'Пронизування', es: 'Perforación', tr: 'Delme', pt: 'Perfuração' },
         desc: { en: '+50% crit chance for 5s', uk: '+50% шансу криту на 5 сек', es: '+50% de probabilidad crítica durante 5s', tr: '5sn boyunca +%50 kritik şansı', pt: '+50% de chance crítica por 5s' } },
    R: { name: { en: 'Flee', uk: 'Втеча', es: 'Huida', tr: 'Kaçış', pt: 'Fuga' },
         desc: { en: '×2 run speed for 5s', uk: '×2 швидкості бігу на 5 сек', es: '×2 velocidad de carrera durante 5s', tr: '5sn boyunca ×2 koşu hızı', pt: '×2 de velocidade de corrida por 5s' } },
  },
};

// Advanced skills ("вторая профессия") — same [class][key] -> {name, desc}
// shape as I18N_SKILLS above, applied to ADV_SKILL_DEF (js/definitions.js)
// by the same applyLocale/_i18nSnapshot pass, just keyed off its own
// _i18nOrigName/_i18nOrigDesc snapshot (see both functions below).
const I18N_ADV_SKILLS = {
  lev: {
    Q: { name: { en: 'Hammer of Wrath', uk: 'Молот гніву', es: 'Martillo de Ira', tr: 'Gazap Çekici', pt: 'Martelo da Ira' },
         desc: { en: '×3 damage to target + 5s stun', uk: '×3 урону по цілі + оглушення 5 сек', es: '×3 daño al objetivo + 5s de aturdimiento', tr: 'Hedefe ×3 hasar + 5sn sersemletme', pt: '×3 de dano no alvo + atordoamento de 5s' } },
    W: { name: { en: 'Whirl', uk: 'Вихор', es: 'Torbellino', tr: 'Kasırga', pt: 'Redemoinho' },
         desc: { en: 'AOE damage ×2, radius 220', uk: 'АОЕ урон ×2, радіус 220', es: 'Daño en área ×2, radio 220', tr: 'Alan hasarı ×2, yarıçap 220', pt: 'Dano em área ×2, raio 220' } },
    E: { name: { en: 'Shield', uk: 'Щит', es: 'Escudo', tr: 'Kalkan', pt: 'Escudo' },
         desc: { en: '+80% defense and +10% attack for 10s', uk: '+80% захисту та +10% атаки на 10 сек', es: '+80% de defensa y +10% de ataque durante 10s', tr: '10sn boyunca +%80 savunma ve +%10 saldırı', pt: '+80% de defesa e +10% de ataque por 10s' } },
    R: { name: { en: 'Dash', uk: 'Ривок', es: 'Arremetida', tr: 'Atılım', pt: 'Investida' },
         desc: { en: 'Dashes to target, slowing them 30% for 10s', uk: 'Стрибає до цілі, сповільнюючи її на 30% на 10 сек', es: 'Embiste hacia el objetivo, ralentizándolo 30% durante 10s', tr: 'Hedefe atılır, %30 yavaşlatarak 10sn', pt: 'Avança até o alvo, reduzindo sua velocidade em 30% por 10s' } },
  },
  deathknight: {
    Q: { name: { en: 'Exhaustion', uk: 'Виснаження', es: 'Agotamiento', tr: 'Tükenme', pt: 'Exaustão' },
         desc: { en: 'Lifesteal 15% (HP and 10× CP) + attack +20% for 10s', uk: 'Вампіризм 15% (HP і ×10 ЦП) + атака +20% на 10 сек', es: 'Robo de vida 15% (HP y ×10 CP) + ataque +20% durante 10s', tr: '%15 can çalma (HP ve ×10 CP) + %20 saldırı, 10sn', pt: 'Roubo de vida de 15% (HP e ×10 CP) + ataque +20% por 10s' } },
    W: { name: { en: 'Greed', uk: 'Жадібність', es: 'Codicia', tr: 'Açgözlülük', pt: 'Ganância' },
         desc: { en: '+5% crit damage for 20 minutes', uk: '+5% крит. урону на 20 хвилин', es: '+5% de daño crítico durante 20 minutos', tr: '20 dakika boyunca +%5 kritik hasar', pt: '+5% de dano crítico por 20 minutos' } },
    E: { name: { en: 'Madness', uk: 'Безумство', es: 'Locura', tr: 'Çılgınlık', pt: 'Loucura' },
         desc: { en: '+25% attack, basic hits deal AOE damage, for 5s', uk: '+25% атаки, звичайні удари завдають АОЕ урону, на 5 сек', es: '+25% de ataque, los golpes básicos infligen daño en área, durante 5s', tr: '+%25 saldırı, normal vuruşlar 5sn boyunca alan hasarı verir', pt: '+25% de ataque, golpes básicos causam dano em área, por 5s' } },
    R: { name: { en: 'Hunt', uk: 'Полювання', es: 'Caza', tr: 'Av', pt: 'Caça' },
         desc: { en: 'Dashes to target, stripping 20% of their defense for 10s', uk: 'Стрибає до цілі, знімаючи 20% її захисту на 10 сек', es: 'Embiste hacia el objetivo, reduciendo 20% de su defensa durante 10s', tr: 'Hedefe atılır, 10sn boyunca savunmasının %20\'sini düşürür', pt: 'Avança até o alvo, removendo 20% de sua defesa por 10s' } },
  },
  ranger: {
    Q: { name: { en: 'Arrow Storm', uk: 'Град стріл', es: 'Lluvia de Flechas', tr: 'Ok Fırtınası', pt: 'Chuva de Flechas' },
         desc: { en: 'AOE damage ×3, radius 220', uk: 'АОЕ урон ×3, радіус 220', es: 'Daño en área ×3, radio 220', tr: 'Alan hasarı ×3, yarıçap 220', pt: 'Dano em área ×3, raio 220' } },
    W: { name: { en: 'Piercing Tip', uk: 'Вістря', es: 'Punta Afilada', tr: 'Sivri Uç', pt: 'Ponta Afiada' },
         desc: { en: '×3 damage to target + 2s stun', uk: '×3 урону по цілі + оглушення 2 сек', es: '×3 daño al objetivo + 2s de aturdimiento', tr: 'Hedefe ×3 hasar + 2sn sersemletme', pt: '×3 de dano no alvo + atordoamento de 2s' } },
    E: { name: { en: 'Crit Buff', uk: 'Баф криту', es: 'Bufo de Crítico', tr: 'Kritik Bafı', pt: 'Buff de Crítico' },
         desc: { en: '+5% crit chance for 20 minutes', uk: '+5% шансу криту на 20 хвилин', es: '+5% de probabilidad crítica durante 20 minutos', tr: '20 dakika boyunca +%5 kritik şansı', pt: '+5% de chance de crítico por 20 minutos' } },
    R: { name: { en: 'Acceleration', uk: 'Прискорення', es: 'Aceleración', tr: 'Hızlanma', pt: 'Aceleração' },
         desc: { en: '×2 attack speed for 5s', uk: '×2 швидкості атаки на 5 сек', es: '×2 velocidad de ataque durante 5s', tr: '5sn boyunca ×2 saldırı hızı', pt: '×2 de velocidade de ataque por 5s' } },
  },
  mage: {
    Q: { name: { en: 'Lightning Damage', uk: 'Урон блискавки', es: 'Daño de Rayo', tr: 'Yıldırım Hasarı', pt: 'Dano de Raio' },
         desc: { en: 'Projectile ×3 damage + 3s stun', uk: 'Снаряд ×3 урону + оглушення 3 сек', es: 'Proyectil ×3 daño + 3s de aturdimiento', tr: 'Mermi ×3 hasar + 3sn sersemletme', pt: 'Projétil ×3 de dano + atordoamento de 3s' } },
    W: { name: { en: 'Discharge', uk: 'Розряд', es: 'Descarga', tr: 'Boşalım', pt: 'Descarga' },
         desc: { en: 'AOE damage ×3, radius 220; strips 20% defense from targets hit for 5s', uk: 'АОЕ урон ×3, радіус 220; знімає 20% захисту з уражених на 5 с', es: 'Daño en área ×3, radio 220; quita un 20% de defensa a los alcanzados durante 5 s', tr: 'Alan hasarı ×3, yarıçap 220; vurulanların savunmasını 5 sn boyunca %20 düşürür', pt: 'Dano em área ×3, raio 220; tira 20% da defesa dos atingidos por 5 s' } },
    E: { name: { en: 'Flash', uk: 'Спалах', es: 'Destello', tr: 'Parlama', pt: 'Clarão' },
         desc: { en: 'AOE damage ×2, radius 220 + defense +80% and attack +30% for 3s', uk: 'АОЕ урон ×2, радіус 220 + захист +80% і атака +30% на 3 сек', es: 'Daño en área ×2, radio 220 + defensa +80% y ataque +30% durante 3s', tr: 'Alan hasarı ×2, yarıçap 220 + savunma +%80 ve saldırı +%30, 3sn', pt: 'Dano em área ×2, raio 220 + defesa +80% e ataque +30% por 3s' } },
    R: { name: { en: 'Transference', uk: 'Перенесення', es: 'Transferencia', tr: 'Aktarım', pt: 'Transferência' },
         desc: { en: 'Dash 360px + restores 20% health and 10× as much CP', uk: 'Ривок 360px + відновлює 20% здоров\'я і в 10 разів більше ЦП', es: 'Embestida 360px + restaura 20% de salud y 10 veces más CP', tr: '360px atılım + %20 can yeniler ve 10 kat CP', pt: 'Investida de 360px + restaura 20% de vida e 10 vezes mais CP' } },
  },
  warlock: {
    Q: { name: { en: 'Butterflies', uk: 'Метелики', es: 'Mariposas', tr: 'Kelebekler', pt: 'Borboletas' },
         desc: { en: 'Summons butterflies for 10s — heal 2% HP per second and 10× as much CP; +30% defense for 6s; AOE damage ×2 (radius 200), +2% damage per level; cooldown 16s', uk: 'Викликає метеликів на 10 сек — лікують 2% HP щосекунди і в 10 разів більше ЦП; урон ×2 по площі (радіус 200), +2% урону за рівень; перезарядка 16 с', es: 'Invoca mariposas durante 10s — curan 2% de HP por segundo y 10 veces más CP; daño en área ×2 (radio 200), +2% de daño por nivel; recarga 16 s', tr: '10sn boyunca kelebekler çağırır — saniyede %2 HP iyileştirir ve 10 kat CP; alan hasarı ×2 (yarıçap 200), seviye başına +%2 hasar; bekleme süresi 16 sn', pt: 'Invoca borboletas por 10s — curam 2% de HP por segundo e 10 vezes mais CP; dano em área ×2 (raio 200), +2% de dano por nível; recarga 16 s' } },
    W: { name: { en: 'Thorned Chains', uk: 'Колючі кайдани', es: 'Cadenas Espinosas', tr: 'Dikenli Zincirler', pt: 'Correntes Espinhosas' },
         desc: { en: 'Roots target for 3s, dealing ×3 damage', uk: 'Утримує ціль 3 сек, завдаючи ×3 урону', es: 'Inmoviliza al objetivo 3s, infligiendo ×3 daño', tr: 'Hedefi 3sn tutar, ×3 hasar verir', pt: 'Prende o alvo por 3s, causando ×3 de dano' } },
    E: { name: { en: 'Thirst', uk: 'Спрага', es: 'Sed', tr: 'Susuzluk', pt: 'Sede' },
         desc: { en: '+50% defense to self and party, ×2 attack speed, for 4s', uk: '+50% захисту собі й паті, ×2 швидкості атаки, на 4 сек', es: '+50% de defensa a ti y al grupo, ×2 velocidad de ataque, durante 4s', tr: 'Kendine ve gruba +%50 savunma, ×2 saldırı hızı, 4sn', pt: '+50% de defesa para você e o grupo, ×2 de velocidade de ataque, por 4s' } },
    R: { name: { en: 'Healing', uk: 'Зцілення', es: 'Curación', tr: 'İyileştirme', pt: 'Cura' },
         desc: { en: 'Heals 20% HP to self and party and 10× as much CP; AOE damage ×3 (radius 220)', uk: 'Лікує 20% HP собі й паті і в 10 разів більше ЦП; урон ×3 по площі (радіус 220)', es: 'Cura 20% de HP a ti y al grupo y 10 veces más CP; daño en área ×3 (radio 220)', tr: 'Kendine ve gruba %20 HP iyileştirir ve 10 kat CP; alan hasarı ×3 (yarıçap 220)', pt: 'Cura 20% de HP para você e o grupo e 10 vezes mais CP; dano em área ×3 (raio 220)' } },
  },
  runefighter: {
    Q: { name: { en: 'Skull Strike', uk: 'Удар у череп', es: 'Golpe al Cráneo', tr: 'Kafatası Darbesi', pt: 'Golpe no Crânio' },
         desc: { en: '5 hits in a row', uk: '5 ударів поспіль', es: '5 golpes seguidos', tr: 'Art arda 5 vuruş', pt: '5 golpes seguidos' } },
    W: { name: { en: 'Crush', uk: 'Розтрощення', es: 'Aplastamiento', tr: 'Ezme', pt: 'Esmagamento' },
         desc: { en: 'AOE ×4 damage, radius 220', uk: 'АОЕ ×4 урону, радіус 220', es: 'Daño en área ×4, radio 220', tr: 'Alan hasarı ×4, yarıçap 220', pt: 'Dano em área ×4, raio 220' } },
    E: { name: { en: 'Restore', uk: 'Повернення', es: 'Restauración', tr: 'Geri Dönüş', pt: 'Restauração' },
         desc: { en: 'Restores all HP and 10× as much CP', uk: 'Відновлює все здоров\'я і в 10 разів більше ЦП', es: 'Restaura toda la salud y 10 veces más CP', tr: 'Tüm canı yeniler ve 10 kat CP', pt: 'Restaura toda a vida e 10 vezes mais CP' } },
    R: { name: { en: 'Pulse', uk: 'Пульс', es: 'Pulso', tr: 'Nabız', pt: 'Pulso' },
         desc: { en: '+30% max HP for 10 minutes', uk: '+30% макс. здоров\'я на 10 хвилин', es: '+30% de HP máx. durante 10 minutos', tr: '10 dakika boyunca +%30 maksimum HP', pt: '+30% do HP máximo por 10 minutos' } },
  },
  assassin: {
    Q: { name: { en: 'Deadliness', uk: 'Смертоносність', es: 'Letalidad', tr: 'Ölümcüllük', pt: 'Mortalidade' },
         desc: { en: '×3 damage strike, ignoring 50% of the target\'s defense', uk: 'Удар ×3 урону, ігноруючи 50% захисту цілі', es: 'Golpe ×3 daño, ignorando 50% de la defensa del objetivo', tr: 'Hedefin savunmasının %50\'sini yok sayan ×3 hasarlı vuruş', pt: 'Golpe ×3 de dano, ignorando 50% da defesa do alvo' } },
    W: { name: { en: 'Scream', uk: 'Крик', es: 'Grito', tr: 'Çığlık', pt: 'Grito' },
         desc: { en: 'AOE ×3 damage, radius 250; strips 20% defense from targets hit for 5s', uk: 'АОЕ ×3 урону, радіус 250; знімає 20% захисту з уражених на 5 с', es: 'Daño en área ×3, radio 250; quita un 20% de defensa a los alcanzados durante 5 s', tr: 'Alan hasarı ×3, yarıçap 250; vurulanların savunmasını 5 sn boyunca %20 düşürür', pt: 'Dano em área ×3, raio 250; tira 20% da defesa dos atingidos por 5 s' } },
    E: { name: { en: 'Killer', uk: 'Вбивця', es: 'Asesino', tr: 'Katil', pt: 'Assassino' },
         desc: { en: '+50% crit chance and +50% crit power for 5s', uk: '+50% шансу криту та +50% сили криту на 5 сек', es: '+50% de probabilidad crítica y +50% de poder crítico durante 5s', tr: '5sn boyunca +%50 kritik şansı ve +%50 kritik gücü', pt: '+50% de chance crítica e +50% de poder crítico por 5s' } },
    R: { name: { en: 'Backstab', uk: 'Удар у спину', es: 'Puñalada Trasera', tr: 'Sırtından Vurma', pt: 'Ataque pelas Costas' },
         desc: { en: 'Leaps behind the enemy, ×2 damage + restores 30% HP and 10× as much CP', uk: 'Стрибок за спину ворогу, ×2 урону + відновлює 30% здоров\'я і в 10 разів більше ЦП', es: 'Salta detrás del enemigo, ×2 daño + restaura 30% de HP y 10 veces más CP', tr: 'Düşmanın arkasına sıçrar, ×2 hasar + %30 HP yeniler ve 10 kat CP', pt: 'Salta atrás do inimigo, ×2 de dano + restaura 30% do HP e 10 vezes mais CP' } },
  },
};

// key: passive id -> {name, desc}
const I18N_PASSIVES = {
  rfatk:    { name: { en: 'Rune Fury',         uk: 'Рунна лють',       es: 'Furia Rúnica',        tr: 'Rün Öfkesi',       pt: 'Fúria Rúnica' },
              desc: { en: '+3% attack per level', uk: '+3% атаки за рівень', es: '+3% de ataque por nivel', tr: 'Seviye başına +%3 saldırı', pt: '+3% de ataque por nível' } },
  rfdef:    { name: { en: 'Rune Skin',         uk: 'Рунна шкіра',      es: 'Piel Rúnica',         tr: 'Rün Derisi',       pt: 'Pele Rúnica' },
              desc: { en: '+3% defense per level', uk: '+3% захисту за рівень', es: '+3% de defensa por nivel', tr: 'Seviye başına +%3 savunma', pt: '+3% de defesa por nível' } },
  asatk:    { name: { en: 'Shadow Blade',      uk: 'Клинок у тіні',    es: 'Hoja en la Sombra',   tr: 'Gölge Bıçağı',     pt: 'Lâmina na Sombra' },
              desc: { en: '+3% attack per level', uk: '+3% атаки за рівень', es: '+3% de ataque por nivel', tr: 'Seviye başına +%3 saldırı', pt: '+3% de ataque por nível' } },
  asdef:    { name: { en: 'Evasiveness',       uk: 'Ухильність',       es: 'Evasión',             tr: 'Kaçamaklık',       pt: 'Evasão' },
              desc: { en: '+3% defense per level', uk: '+3% захисту за рівень', es: '+3% de defensa por nivel', tr: 'Seviye başına +%3 savunma', pt: '+3% de defesa por nível' } },
  tankatk:  { name: { en: 'Berserker Might',   uk: 'Міць берсерка',    es: 'Poder del Berserker', tr: 'Berserker Gücü',   pt: 'Poder do Berserker' },
              desc: { en: '+3% attack per level', uk: '+3% атаки за рівень', es: '+3% de ataque por nivel', tr: 'Seviye başına +%3 saldırı', pt: '+3% de ataque por nível' } },
  deftank:  { name: { en: 'Unbreakable',       uk: 'Незламність',      es: 'Inquebrantable',      tr: 'Yıkılmazlık',      pt: 'Inquebrável' },
              desc: { en: '+3% defense per level', uk: '+3% захисту за рівень', es: '+3% de defensa por nivel', tr: 'Seviye başına +%3 savunma', pt: '+3% de defesa por nível' } },
  dkatk:    { name: { en: 'Blood Pact',        uk: 'Кривавий пакт',    es: 'Pacto de Sangre',     tr: 'Kan Paktı',        pt: 'Pacto de Sangue' },
              desc: { en: '+3% attack per level', uk: '+3% атаки за рівень', es: '+3% de ataque por nivel', tr: 'Seviye başına +%3 saldırı', pt: '+3% de ataque por nível' } },
  dkdef:    { name: { en: 'Dark Carapace',     uk: 'Темний панцир',    es: 'Caparazón Oscuro',    tr: 'Karanlık Zırh',    pt: 'Carapaça Sombria' },
              desc: { en: '+3% defense per level', uk: '+3% захисту за рівень', es: '+3% de defensa por nivel', tr: 'Seviye başına +%3 savunma', pt: '+3% de defesa por nível' } },
  bowatk:   { name: { en: 'Keen Eye',          uk: 'Влучне око',       es: 'Ojo Certero',         tr: 'Keskin Göz',       pt: 'Olho Certeiro' },
              desc: { en: '+3% attack per level', uk: '+3% атаки за рівень', es: '+3% de ataque por nivel', tr: 'Seviye başına +%3 saldırı', pt: '+3% de ataque por nível' } },
  bowdef:   { name: { en: 'Tracker\'s Instinct', uk: 'Чуття слідопита', es: 'Instinto de Rastreador', tr: 'İzci İçgüdüsü', pt: 'Instinto de Rastreador' },
              desc: { en: '+3% defense per level', uk: '+3% захисту за рівень', es: '+3% de defensa por nivel', tr: 'Seviye başına +%3 savunma', pt: '+3% de defesa por nível' } },
  mageatk:  { name: { en: 'Mana Flow',         uk: 'Потік мани',       es: 'Flujo de Maná',       tr: 'Mana Akışı',       pt: 'Fluxo de Mana' },
              desc: { en: '+3% attack per level', uk: '+3% атаки за рівень', es: '+3% de ataque por nivel', tr: 'Seviye başına +%3 saldırı', pt: '+3% de ataque por nível' } },
  magedef:  { name: { en: 'Ice Shield',        uk: 'Крижаний щит',     es: 'Escudo de Hielo',     tr: 'Buz Kalkanı',      pt: 'Escudo de Gelo' },
              desc: { en: '+3% defense per level', uk: '+3% захисту за рівень', es: '+3% de defensa por nivel', tr: 'Seviye başına +%3 savunma', pt: '+3% de defesa por nível' } },
  healatk:  { name: { en: 'Dark Thirst',       uk: 'Темна спрага',     es: 'Sed Oscura',          tr: 'Karanlık Susuzluk',pt: 'Sede Sombria' },
              desc: { en: '+3% attack per level', uk: '+3% атаки за рівень', es: '+3% de ataque por nivel', tr: 'Seviye başına +%3 saldırı', pt: '+3% de ataque por nível' } },
  healdef:  { name: { en: 'Dark Ward',         uk: 'Оберіг тьми',      es: 'Amuleto Oscuro',      tr: 'Karanlık Muska',   pt: 'Amuleto Sombrio' },
              desc: { en: '+3% defense per level', uk: '+3% захисту за рівень', es: '+3% de defensa por nivel', tr: 'Seviye başına +%3 savunma', pt: '+3% de defesa por nível' } },
  allatkspeed: { name: { en: 'Swiftness',      uk: 'Стрімкість',       es: 'Celeridad',           tr: 'Çeviklik',         pt: 'Rapidez' },
              desc: { en: '+2% attack speed per level', uk: '+2% швидкості атаки за рівень', es: '+2% de velocidad de ataque por nivel', tr: 'Seviye başına +%2 saldırı hızı', pt: '+2% de velocidade de ataque por nível' } },
  allhp:    { name: { en: 'Vitality',          uk: 'Живучість',        es: 'Vitalidad',           tr: 'Dayanıklılık',     pt: 'Vitalidade' },
              desc: { en: '+3% max HP per level', uk: '+3% макс. здоров\'я за рівень', es: '+3% de HP máx. por nivel', tr: 'Seviye başına +%3 maksimum HP', pt: '+3% de HP máximo por nível' } },
  allcritdmg: { name: { en: 'Blood Frenzy',    uk: 'Кривава лють',     es: 'Frenesí Sangriento',  tr: 'Kan Çılgınlığı',   pt: 'Frenesi Sangrento' },
              desc: { en: '+4% crit power per level', uk: '+4% сили криту за рівень', es: '+4% de poder crítico por nivel', tr: 'Seviye başına +%4 kritik güç', pt: '+4% de poder crítico por nível' } },
  allspeed: { name: { en: 'Fleet Feet',        uk: 'Швидкі ноги',      es: 'Pies Ligeros',        tr: 'Hızlı Ayaklar',    pt: 'Pés Ligeiros' },
              desc: { en: '+2% movement speed per level', uk: '+2% швидкості руху за рівень', es: '+2% de velocidad de movimiento por nivel', tr: 'Seviye başına +%2 hareket hızı', pt: '+2% de velocidade de movimento por nível' } },
  allcdskill: { name: { en: 'Clear Mind',      uk: 'Ясний розум',      es: 'Mente Clara',         tr: 'Berrak Zihin',     pt: 'Mente Clara' },
              desc: { en: '-2% skill cooldown per level', uk: '-2% перезарядки навичок за рівень', es: '-2% de reutilización de habilidades por nivel', tr: 'Seviye başına -%2 yetenek bekleme süresi', pt: '-2% de recarga de habilidades por nível' } },
  allregen: { name: { en: 'Regeneration',      uk: 'Регенерація',      es: 'Regeneración',        tr: 'Yenilenme',        pt: 'Regeneração' },
              desc: { en: '+0.2 HP regen/sec per level', uk: '+0.2 реген. HP/сек за рівень', es: '+0.2 regen. HP/s por nivel', tr: 'Seviye başına +0.2 HP/sn yenilenme', pt: '+0.2 regen. HP/s por nível' } },
};

const I18N_NPCS = {
  merchant:  { name: { en: 'Merchant',  uk: 'Торговець', es: 'Comerciante', tr: 'Tüccar',   pt: 'Mercador' },
               desc: { en: 'Potions and consumables', uk: 'Зілля та витратні матеріали', es: 'Pociones y consumibles', tr: 'İksirler ve tüketim malzemeleri', pt: 'Poções e consumíveis' } },
  craftsman: { name: { en: 'Blacksmith', uk: 'Коваль',   es: 'Herrero',     tr: 'Demirci',  pt: 'Ferreiro' },
               desc: { en: 'Craft items', uk: 'Крафт предметів', es: 'Fabricar objetos', tr: 'Eşya üretimi', pt: 'Fabricação de itens' } },
  storage:   { name: { en: 'Storage',    uk: 'Сховище',  es: 'Almacén',     tr: 'Depo',     pt: 'Armazém' },
               desc: { en: 'Store items (200 slots)', uk: 'Зберігання предметів (200 комірок)', es: 'Guardar objetos (200 espacios)', tr: 'Eşya saklama (200 slot)', pt: 'Guardar itens (200 espaços)' } },
};

const I18N_RARITY = {
  common:    { en: 'Common',    uk: 'Звичайний',  es: 'Común',     tr: 'Sıradan',   pt: 'Comum' },
  uncommon:  { en: 'Uncommon',  uk: 'Незвичайний',es: 'Poco Común',tr: 'Nadir Değil', pt: 'Incomum' },
  rare:      { en: 'Rare',      uk: 'Рідкісний',  es: 'Raro',      tr: 'Nadir',     pt: 'Raro' },
  epic:      { en: 'Epic',      uk: 'Епічний',    es: 'Épico',     tr: 'Efsanevi Öncesi', pt: 'Épico' },
  legendary: { en: 'Legendary', uk: 'Легендарний',es: 'Legendario',tr: 'Efsanevi',  pt: 'Lendário' },
};

const I18N_SLOTS = {
  weapon:  { en: 'Weapon',   uk: 'Зброя',    es: 'Arma',        tr: 'Silah',     pt: 'Arma' },
  helmet:  { en: 'Helmet',   uk: 'Шолом',    es: 'Casco',       tr: 'Miğfer',    pt: 'Elmo' },
  body:    { en: 'Armor',    uk: 'Броня',    es: 'Armadura',    tr: 'Zırh',      pt: 'Armadura' },
  gloves:  { en: 'Gloves',   uk: 'Рукавиці', es: 'Guantes',     tr: 'Eldiven',   pt: 'Luvas' },
  boots:   { en: 'Boots',    uk: 'Чоботи',   es: 'Botas',       tr: 'Botlar',    pt: 'Botas' },
  ring:    { en: 'Ring',     uk: 'Каблучка', es: 'Anillo',      tr: 'Yüzük',     pt: 'Anel' },
  belt:    { en: 'Belt',     uk: 'Пояс',     es: 'Cinturón',    tr: 'Kemer',     pt: 'Cinto' },
  pet:     { en: 'Pet',      uk: 'Улюбленець', es: 'Mascota',   tr: 'Evcil Hayvan', pt: 'Mascote' },
  cloak:   { en: 'Cloak',    uk: 'Плащ',     es: 'Capa',        tr: 'Pelerin',   pt: 'Capa' },
  artifact:{ en: 'Artifact', uk: 'Артефакт', es: 'Artefacto',   tr: 'Eser',      pt: 'Artefato' },
  use:     { en: 'Consumable', uk: 'Витратний матеріал', es: 'Consumible', tr: 'Sarf Malzemesi', pt: 'Consumível' },
  material:{ en: 'Material', uk: 'Матеріал', es: 'Material',    tr: 'Malzeme',   pt: 'Material' },
  recipe:  { en: 'Recipe',   uk: 'Рецепт',   es: 'Receta',      tr: 'Tarif',     pt: 'Receita' },
  buff_potion: { en: 'Buff Potion', uk: 'Зілля посилення', es: 'Poción de Mejora', tr: 'Güçlendirme İksiri', pt: 'Poção de Bônus' },
  box:     { en: 'Box',      uk: 'Бокс',     es: 'Caja',        tr: 'Kutu',      pt: 'Caixa' },
};

// Equipment slot picker labels (js/definitions.js EQ_SLOTS) — same words as
// I18N_SLOTS above but a couple are deliberately shorter there (Russian
// "Перчи"/"Боты" are themselves abbreviations of "Перчатки"/"Ботинки") so
// this is kept as its own table rather than reusing I18N_SLOTS verbatim.
const I18N_EQ_SLOT_LABELS = {
  weapon:  { en: 'Weapon',  uk: 'Зброя',    es: 'Arma',     tr: 'Silah',   pt: 'Arma' },
  helmet:  { en: 'Helmet',  uk: 'Шолом',    es: 'Casco',    tr: 'Miğfer',  pt: 'Elmo' },
  body:    { en: 'Body',    uk: 'Тіло',     es: 'Cuerpo',   tr: 'Gövde',   pt: 'Corpo' },
  gloves:  { en: 'Gloves',  uk: 'Рукавиці', es: 'Guantes',  tr: 'Eldiven', pt: 'Luvas' },
  boots:   { en: 'Boots',   uk: 'Чоботи',   es: 'Botas',    tr: 'Botlar',  pt: 'Botas' },
  ring:    { en: 'Ring',    uk: 'Каблучка', es: 'Anillo',   tr: 'Yüzük',   pt: 'Anel' },
  belt:    { en: 'Belt',    uk: 'Пояс',     es: 'Cinturón', tr: 'Kemer',   pt: 'Cinto' },
  pet:     { en: 'Pet',     uk: 'Улюбленець', es: 'Mascota', tr: 'Evcil Hayvan', pt: 'Mascote' },
  cloak:   { en: 'Cloak',   uk: 'Плащ',     es: 'Capa',     tr: 'Pelerin', pt: 'Capa' },
  artifact:{ en: 'Artifact',uk: 'Артефакт', es: 'Artefacto',tr: 'Eser',    pt: 'Artefato' },
};

const I18N_UPGRADES = {
  atk:        { label: { en: 'Attack',       uk: 'Атака',           es: 'Ataque',           tr: 'Saldırı',          pt: 'Ataque' },
                desc:  { en: '+3 ATK', uk: '+3 АТК', es: '+3 ATQ', tr: '+3 SLD', pt: '+3 ATQ' } },
  def:        { label: { en: 'Defense',      uk: 'Захист',          es: 'Defensa',          tr: 'Savunma',          pt: 'Defesa' },
                desc:  { en: '+3 DEF', uk: '+3 ЗАХ', es: '+3 DEF', tr: '+3 SAV', pt: '+3 DEF' } },
  hp:         { label: { en: 'Health',       uk: 'Здоров\'я',       es: 'Salud',            tr: 'Can',              pt: 'Vida' },
                desc:  { en: '+30 MaxHP', uk: '+30 Макс.HP', es: '+30 HP Máx.', tr: '+30 Maks.HP', pt: '+30 HP Máx.' } },
  atkSpeed:   { label: { en: 'Attack Spd.',  uk: 'Швид. атаки',     es: 'Vel. Ataque',      tr: 'Sld. Hızı',        pt: 'Vel. Ataque' },
                desc:  { en: '+0.01 hits/s', uk: '+0.01 удар/с', es: '+0.01 golpes/s', tr: '+0.01 vuruş/s', pt: '+0.01 golpes/s' } },
  critChance: { label: { en: 'Crit Chance',  uk: 'Шанс криту',      es: 'Prob. Crítico',    tr: 'Kritik Şansı',     pt: 'Chance Crítico' },
                desc:  { en: '+0.3%', uk: '+0.3%', es: '+0.3%', tr: '+%0.3', pt: '+0.3%' } },
  critPower:  { label: { en: 'Crit Power',   uk: 'Сила криту',      es: 'Poder Crítico',    tr: 'Kritik Gücü',      pt: 'Poder Crítico' },
                desc:  { en: '+0.3%', uk: '+0.3%', es: '+0.3%', tr: '+%0.3', pt: '+0.3%' } },
  hpRegen:    { label: { en: 'HP Regen',     uk: 'Реген HP',        es: 'Regen. HP',        tr: 'HP Yenilenme',     pt: 'Regen. HP' },
                desc:  { en: '+1/sec', uk: '+1/сек', es: '+1/s', tr: '+1/sn', pt: '+1/s' } },
  cp:         { label: { en: 'CP',           uk: 'ЦП',              es: 'CP',               tr: 'CP',               pt: 'CP' },
                desc:  { en: '+200 CP', uk: '+200 CP', es: '+200 CP', tr: '+200 CP', pt: '+200 CP' } },
  xp:         { label: { en: 'XP Bonus',     uk: 'Бонус до досвіду', es: 'Bono de EXP',     tr: 'XP Bonusu',        pt: 'Bônus de XP' },
                desc:  { en: '+0.1%', uk: '+0.1%', es: '+0.1%', tr: '+%0.1', pt: '+0.1%' } },
  drop:       { label: { en: 'Drop Bonus',   uk: 'Бонус до дропу',  es: 'Bono de botín',    tr: 'Düşme Bonusu',     pt: 'Bônus de drop' },
                desc:  { en: '+0.1%', uk: '+0.1%', es: '+0.1%', tr: '+%0.1', pt: '+0.1%' } },
};

const I18N_CLAN_LEVELS = {
  1:  { en: 'Newly Formed', uk: 'Новоутворений', es: 'Recién Formado',   tr: 'Yeni Kurulmuş',   pt: 'Recém-formado' },
  2:  { en: 'Coordinated',  uk: 'Злагоджений',   es: 'Coordinado',       tr: 'Koordineli',      pt: 'Coordenado' },
  3:  { en: 'United',       uk: 'Згуртований',   es: 'Unido',            tr: 'Kenetlenmiş',     pt: 'Unido' },
  4:  { en: 'Experienced',  uk: 'Досвідчений',   es: 'Experimentado',    tr: 'Deneyimli',       pt: 'Experiente' },
  5:  { en: 'Renowned',     uk: 'Іменитий',      es: 'Renombrado',       tr: 'Ünlü',            pt: 'Renomado' },
  6:  { en: 'Famed',        uk: 'Прославлений',  es: 'Afamado',          tr: 'Meşhur',          pt: 'Afamado' },
  7:  { en: 'Legendary',    uk: 'Легендарний',   es: 'Legendario',       tr: 'Efsanevi',        pt: 'Lendário' },
  8:  { en: 'Great',        uk: 'Великий',       es: 'Grandioso',        tr: 'Büyük',           pt: 'Grandioso' },
  9:  { en: 'Invincible',   uk: 'Непереможний',  es: 'Invencible',       tr: 'Yenilmez',        pt: 'Invencível' },
  10: { en: 'Immortal',     uk: 'Безсмертний',   es: 'Inmortal',         tr: 'Ölümsüz',         pt: 'Imortal' },
};

// key: item id -> {en, uk, es, tr, pt}
const I18N_ITEMS = {
  sw1: { en: 'Rusty Sword',   uk: 'Іржавий меч',   es: 'Espada Oxidada',   tr: 'Paslı Kılıç',    pt: 'Espada Enferrujada' },
  sw2: { en: 'Steel Sword',   uk: 'Сталевий меч',  es: 'Espada de Acero',  tr: 'Çelik Kılıç',    pt: 'Espada de Aço' },
  sw3: { en: 'Dragon Sword',  uk: 'Меч дракона',   es: 'Espada de Dragón', tr: 'Ejderha Kılıcı', pt: 'Espada do Dragão' },
  sw4: { en: 'Shadow Sword',  uk: 'Меч тіней',     es: 'Espada de Sombras', tr: 'Gölge Kılıcı',  pt: 'Espada das Sombras' },
  sw5: { en: 'Hero\'s Sword', uk: 'Меч героя',     es: 'Espada del Héroe', tr: 'Kahraman Kılıcı',pt: 'Espada do Herói' },
  tw1: { en: 'Rusty Axe',     uk: 'Іржавий сокира',es: 'Hacha Oxidada',    tr: 'Paslı Balta',    pt: 'Machado Enferrujado' },
  tw2: { en: 'Steel Axe',     uk: 'Сталева сокира',es: 'Hacha de Acero',   tr: 'Çelik Balta',    pt: 'Machado de Aço' },
  tw3: { en: 'Dragon Axe',    uk: 'Сокира дракона',es: 'Hacha de Dragón',  tr: 'Ejderha Baltası',pt: 'Machado do Dragão' },
  tw4: { en: 'Shadow Axe',    uk: 'Сокира тіней',  es: 'Hacha de Sombras', tr: 'Gölge Baltası',  pt: 'Machado das Sombras' },
  tw5: { en: 'Hero\'s Axe',   uk: 'Сокира героя',  es: 'Hacha del Héroe',  tr: 'Kahraman Baltası',pt: 'Machado do Herói' },
  bw1: { en: 'Wooden Bow',    uk: 'Дерев\'яний лук', es: 'Arco de Madera', tr: 'Ahşap Yay',      pt: 'Arco de Madeira' },
  bw2: { en: 'Silver Bow',    uk: 'Срібний лук',   es: 'Arco de Plata',    tr: 'Gümüş Yay',      pt: 'Arco de Prata' },
  bw3: { en: 'Hunter\'s Bow', uk: 'Лук мисливця',  es: 'Arco del Cazador', tr: 'Avcı Yayı',      pt: 'Arco do Caçador' },
  bw4: { en: 'Moon Bow',      uk: 'Місячний лук',  es: 'Arco Lunar',       tr: 'Ay Yayı',        pt: 'Arco Lunar' },
  bw5: { en: 'Hero\'s Bow',   uk: 'Лук героя',     es: 'Arco del Héroe',   tr: 'Kahraman Yayı',  pt: 'Arco do Herói' },
  st1: { en: 'Novice Staff',  uk: 'Посох новачка', es: 'Bastón de Novato', tr: 'Acemi Asası',    pt: 'Cajado de Novato' },
  st2: { en: 'Fighter\'s Staff', uk: 'Посох бійця', es: 'Bastón del Luchador', tr: 'Savaşçı Asası', pt: 'Cajado do Lutador' },
  st3: { en: 'Hunter\'s Staff', uk: 'Посох мисливця', es: 'Bastón del Cazador', tr: 'Avcı Asası', pt: 'Cajado do Caçador' },
  st4: { en: 'Hero\'s Staff', uk: 'Посох Героя',   es: 'Bastón del Héroe', tr: 'Kahraman Asası', pt: 'Cajado do Herói' },
  st5: { en: 'Legend\'s Staff', uk: 'Посох Легенди', es: 'Bastón de la Leyenda', tr: 'Efsane Asası', pt: 'Cajado da Lenda' },
  hm1: { en: 'Leather Helmet', uk: 'Шкіряний шолом', es: 'Casco de Cuero', tr: 'Deri Miğfer',    pt: 'Elmo de Couro' },
  hm2: { en: 'Iron Helmet',    uk: 'Залізний шолом', es: 'Casco de Hierro', tr: 'Demir Miğfer',  pt: 'Elmo de Ferro' },
  hm3: { en: 'Platinum Helmet',uk: 'Платиновий шолом', es: 'Casco de Platino', tr: 'Platin Miğfer', pt: 'Elmo de Platina' },
  hm4: { en: 'Hero\'s Crown', uk: 'Корона героя',  es: 'Corona del Héroe', tr: 'Kahraman Tacı',  pt: 'Coroa do Herói' },
  hm5: { en: 'Legend\'s Helmet', uk: 'Шолом легенди', es: 'Casco de la Leyenda', tr: 'Efsane Miğferi', pt: 'Elmo da Lenda' },
  ar1: { en: 'Leather Armor',  uk: 'Шкіряна броня', es: 'Armadura de Cuero', tr: 'Deri Zırh',    pt: 'Armadura de Couro' },
  ar2: { en: 'Iron Armor',     uk: 'Залізна броня', es: 'Armadura de Hierro', tr: 'Demir Zırh',  pt: 'Armadura de Ferro' },
  ar3: { en: 'Platinum Armor', uk: 'Платинова броня', es: 'Armadura de Platino', tr: 'Platin Zırh', pt: 'Armadura de Platina' },
  ar4: { en: 'Hero\'s Armor', uk: 'Обладунок героя', es: 'Armadura del Héroe', tr: 'Kahraman Zırhı', pt: 'Armadura do Herói' },
  ar5: { en: 'Legend\'s Armor', uk: 'Обладунок легенди', es: 'Armadura de la Leyenda', tr: 'Efsane Zırhı', pt: 'Armadura da Lenda' },
  gl1: { en: 'Leather Gloves', uk: 'Шкіряні рукавиці', es: 'Guantes de Cuero', tr: 'Deri Eldiven', pt: 'Luvas de Couro' },
  gl2: { en: 'Iron Gloves',    uk: 'Залізні рукавиці', es: 'Guantes de Hierro', tr: 'Demir Eldiven', pt: 'Luvas de Ferro' },
  gl3: { en: 'Platinum Gloves', uk: 'Платинові рукавиці', es: 'Guantes de Platino', tr: 'Platin Eldiven', pt: 'Luvas de Platina' },
  gl4: { en: 'Hero\'s Gloves', uk: 'Рукавиці героя', es: 'Guantes del Héroe', tr: 'Kahraman Eldiveni', pt: 'Luvas do Herói' },
  gl5: { en: 'Legend\'s Gloves', uk: 'Рукавиці легенди', es: 'Guantes de la Leyenda', tr: 'Efsane Eldiveni', pt: 'Luvas da Lenda' },
  bt1: { en: 'Leather Boots', uk: 'Шкіряні чоботи', es: 'Botas de Cuero',  tr: 'Deri Botlar',    pt: 'Botas de Couro' },
  bt2: { en: 'Iron Boots',    uk: 'Залізні чоботи', es: 'Botas de Hierro', tr: 'Demir Botlar',   pt: 'Botas de Ferro' },
  bt3: { en: 'Platinum Boots', uk: 'Платинові чоботи', es: 'Botas de Platino', tr: 'Platin Botlar', pt: 'Botas de Platina' },
  bt4: { en: 'Hero\'s Boots', uk: 'Чоботи героя',   es: 'Botas del Héroe', tr: 'Kahraman Botları', pt: 'Botas do Herói' },
  bt5: { en: 'Legend\'s Boots', uk: 'Чоботи легенди', es: 'Botas de la Leyenda', tr: 'Efsane Botları', pt: 'Botas da Lenda' },
  rn1: { en: 'Ring of Power',  uk: 'Каблучка сили', es: 'Anillo de Poder', tr: 'Güç Yüzüğü',     pt: 'Anel de Poder' },
  rn2: { en: 'Ring of Protection', uk: 'Каблучка захисту', es: 'Anillo de Protección', tr: 'Koruma Yüzüğü', pt: 'Anel de Proteção' },
  rn3: { en: 'Ring of Blood',  uk: 'Каблучка крові', es: 'Anillo de Sangre', tr: 'Kan Yüzüğü',    pt: 'Anel de Sangue' },
  rn4: { en: 'Hero\'s Ring',   uk: 'Каблучка героя', es: 'Anillo del Héroe', tr: 'Kahraman Yüzüğü', pt: 'Anel do Herói' },
  rn5: { en: 'Legend\'s Ring', uk: 'Каблучка легенди', es: 'Anillo de la Leyenda', tr: 'Efsane Yüzüğü', pt: 'Anel da Lenda' },
  nd1: { en: 'Belt of Power',  uk: 'Пояс сили',     es: 'Cinturón de Poder', tr: 'Güç Kemeri',   pt: 'Cinto de Poder' },
  nd2: { en: 'Belt of Health', uk: 'Пояс здоров\'я', es: 'Cinturón de Salud', tr: 'Can Kemeri',   pt: 'Cinto de Vida' },
  nd3: { en: 'Belt of Darkness', uk: 'Пояс тьми',   es: 'Cinturón de Oscuridad', tr: 'Karanlık Kemeri', pt: 'Cinto das Trevas' },
  nd4: { en: 'Hero\'s Belt',   uk: 'Пояс героя',    es: 'Cinturón del Héroe', tr: 'Kahraman Kemeri', pt: 'Cinto do Herói' },
  nd5: { en: 'Legend\'s Belt', uk: 'Пояс легенди',  es: 'Cinturón de la Leyenda', tr: 'Efsane Kemeri', pt: 'Cinto da Lenda' },
  pt1: { en: 'Small Potion',   uk: 'Мале зілля',    es: 'Poción Pequeña',  tr: 'Küçük İksir',    pt: 'Poção Pequena' },
  pt2: { en: 'Large Potion',   uk: 'Велике зілля',  es: 'Poción Grande',   tr: 'Büyük İksir',    pt: 'Poção Grande' },
  bp_hp:       { en: 'HP Potion',          uk: 'Зілля здоров\'я', es: 'Poción de Salud',   tr: 'Can İksiri',      pt: 'Poção de Vida' },
  bp_exp:      { en: 'XP Potion',          uk: 'Зілля досвіду',   es: 'Poción de Experiencia', tr: 'Tecrübe İksiri', pt: 'Poção de Experiência' },
  bp_gold:     { en: 'Gold Potion',        uk: 'Зілля золота',    es: 'Poción de Oro',     tr: 'Altın İksiri',    pt: 'Poção de Ouro' },
  bp_regen:    { en: 'Regen Potion',       uk: 'Зілля регенерації', es: 'Poción de Regeneración', tr: 'Yenilenme İksiri', pt: 'Poção de Regeneração' },
  bp_atkspeed: { en: 'Speed Potion',       uk: 'Зілля швидкості', es: 'Poción de Velocidad', tr: 'Hız İksiri',    pt: 'Poção de Velocidade' },
  bp_atk:      { en: 'Attack Potion',      uk: 'Зілля атаки',     es: 'Poción de Ataque',  tr: 'Saldırı İksiri',  pt: 'Poção de Ataque' },
};

// key: material/recipe/book id -> {en, uk, es, tr, pt}
const I18N_MATS = {
  recu: { en: 'Uncommon Recipe',  uk: 'Незвичайний рецепт', es: 'Receta Poco Común', tr: 'Nadir Olmayan Tarif', pt: 'Receita Incomum' },
  recr: { en: 'Rare Recipe',      uk: 'Рідкісний рецепт',   es: 'Receta Rara',       tr: 'Nadir Tarif',        pt: 'Receita Rara' },
  rece: { en: 'Epic Recipe',      uk: 'Епічний рецепт',     es: 'Receta Épica',      tr: 'Efsanevi Tarif',     pt: 'Receita Épica' },
  recl: { en: 'Legendary Recipe', uk: 'Легендарний рецепт', es: 'Receta Legendaria', tr: 'Efsane Tarif',       pt: 'Receita Lendária' },
  norm_stone:   { en: 'Stone of Normal Enchant', uk: 'Камінь звичайного гартування', es: 'Piedra de Encantamiento Normal', tr: 'Normal Büyü Taşı', pt: 'Pedra de Encantamento Normal' },
  hero_stone:   { en: 'Stone of Heroic Enchant', uk: 'Камінь героїчного гартування', es: 'Piedra de Encantamiento Heroico', tr: 'Kahraman Büyü Taşı', pt: 'Pedra de Encantamento Heroico' },
  bless_stone:  { en: 'Stone of Safe Enchant',   uk: 'Камінь безпечного гартування', es: 'Piedra de Encantamiento Seguro', tr: 'Güvenli Büyü Taşı', pt: 'Pedra de Encantamento Seguro' },
  star_shard:   { en: 'Star Shard', uk: 'Зоряний уламок', es: 'Fragmento Estelar', tr: 'Yıldız Parçası', pt: 'Fragmento Estelar' },
  teleport_stone: { en: 'Teleport Stone', uk: 'Камінь телепортації', es: 'Piedra de Teletransporte', tr: 'Işınlanma Taşı', pt: 'Pedra de Teleporte' },
  key_uncommon: { en: 'Uncommon Key', uk: 'Незвичайний ключ', es: 'Llave Poco Común', tr: 'Nadir Olmayan Anahtar', pt: 'Chave Incomum' },
  key_rare:     { en: 'Rare Key',      uk: 'Рідкісний ключ',   es: 'Llave Rara',       tr: 'Nadir Anahtar',        pt: 'Chave Rara' },
  book_lev_Q: { en: 'Book: Frost Strike',  uk: 'Книга: Крижаний удар', es: 'Libro: Golpe Helado', tr: 'Kitap: Buz Darbesi', pt: 'Livro: Golpe Gélido' },
  book_lev_W: { en: 'Book: Blade Whirl',   uk: 'Книга: Вихор клинків', es: 'Libro: Torbellino de Hojas', tr: 'Kitap: Bıçak Kasırgası', pt: 'Livro: Redemoinho de Lâminas' },
  book_lev_E: { en: 'Book: Wrath of the Dead', uk: 'Книга: Гнів мерця', es: 'Libro: Ira del Muerto', tr: 'Kitap: Ölünün Gazabı', pt: 'Livro: Fúria do Morto' },
  book_lev_R: { en: 'Book: Dash of Light', uk: 'Книга: Ривок світла', es: 'Libro: Arremetida de Luz', tr: 'Kitap: Işık Atılımı', pt: 'Livro: Investida da Luz' },
  book_deathknight_Q: { en: 'Book: Vampirism',    uk: 'Книга: Вампіризм', es: 'Libro: Vampirismo', tr: 'Kitap: Vampirlik', pt: 'Livro: Vampirismo' },
  book_deathknight_W: { en: 'Book: Blade Vortex',  uk: 'Книга: Вихор клинка', es: 'Libro: Vórtice de Hoja', tr: 'Kitap: Bıçak Girdabı', pt: 'Livro: Vórtice de Lâmina' },
  book_deathknight_E: { en: 'Book: Rage',          uk: 'Книга: Лють', es: 'Libro: Furia', tr: 'Kitap: Öfke', pt: 'Livro: Fúria' },
  book_deathknight_R: { en: 'Book: Roll',          uk: 'Книга: Кувирок', es: 'Libro: Voltereta', tr: 'Kitap: Takla', pt: 'Livro: Rolamento' },
  book_ranger_Q: { en: 'Book: Multi-Shot',   uk: 'Книга: Мультипостріл', es: 'Libro: Disparo Múltiple', tr: 'Kitap: Çoklu Atış', pt: 'Livro: Tiro Múltiplo' },
  book_ranger_W: { en: 'Book: Combo Arrow',  uk: 'Книга: Комбо-стріла', es: 'Libro: Flecha Combo', tr: 'Kitap: Kombo Ok', pt: 'Livro: Flecha Combo' },
  book_ranger_E: { en: 'Book: Jump',         uk: 'Книга: Стрибок', es: 'Libro: Salto', tr: 'Kitap: Zıplama', pt: 'Livro: Salto' },
  book_ranger_R: { en: 'Book: Attack Speed', uk: 'Книга: Швидкість атаки', es: 'Libro: Velocidad de Ataque', tr: 'Kitap: Saldırı Hızı', pt: 'Livro: Velocidade de Ataque' },
  book_mage_Q: { en: 'Book: Frost Orb',  uk: 'Книга: Крижана куля', es: 'Libro: Orbe de Hielo', tr: 'Kitap: Buz Küresi', pt: 'Livro: Orbe de Gelo' },
  book_mage_W: { en: 'Book: Frost Nova', uk: 'Книга: Крижана нова', es: 'Libro: Nova de Hielo', tr: 'Kitap: Buz Nova', pt: 'Livro: Nova de Gelo' },
  book_mage_E: { en: 'Book: Barrier',    uk: 'Книга: Бар\'єр', es: 'Libro: Barrera', tr: 'Kitap: Bariyer', pt: 'Livro: Barreira' },
  book_mage_R: { en: 'Book: Teleport',   uk: 'Книга: Телепорт', es: 'Libro: Teletransporte', tr: 'Kitap: Işınlanma', pt: 'Livro: Teleporte' },
  book_warlock_Q: { en: 'Book: Dark Heal',   uk: 'Книга: Темне зцілення', es: 'Libro: Curación Oscura', tr: 'Kitap: Karanlık Şifa', pt: 'Livro: Cura Sombria' },
  book_warlock_W: { en: 'Book: Chains of Darkness', uk: 'Книга: Кайдани темряви', es: 'Libro: Cadenas de Oscuridad', tr: 'Kitap: Karanlık Zincirleri', pt: 'Livro: Correntes das Trevas' },
  book_warlock_E: { en: 'Book: Dark Shield', uk: 'Книга: Темний щит', es: 'Libro: Escudo Oscuro', tr: 'Kitap: Karanlık Kalkan', pt: 'Livro: Escudo Sombrio' },
  book_warlock_R: { en: 'Book: Dark Prayer', uk: 'Книга: Темна молитва', es: 'Libro: Oración Oscura', tr: 'Kitap: Karanlık Dua', pt: 'Livro: Oração Sombria' },
  book_pas_tankatk: { en: 'Book: Berserker Might', uk: 'Книга: Міць берсерка', es: 'Libro: Poder del Berserker', tr: 'Kitap: Berserker Gücü', pt: 'Livro: Poder do Berserker' },
  book_pas_deftank: { en: 'Book: Unbreakable',     uk: 'Книга: Незламність', es: 'Libro: Inquebrantable', tr: 'Kitap: Yıkılmazlık', pt: 'Livro: Inquebrável' },
  book_pas_dkatk:   { en: 'Book: Blood Pact',      uk: 'Книга: Кривавий пакт', es: 'Libro: Pacto de Sangre', tr: 'Kitap: Kan Paktı', pt: 'Livro: Pacto de Sangue' },
  book_pas_dkdef:   { en: 'Book: Dark Carapace',   uk: 'Книга: Темний панцир', es: 'Libro: Caparazón Oscuro', tr: 'Kitap: Karanlık Zırh', pt: 'Livro: Carapaça Sombria' },
  book_pas_bowatk:  { en: 'Book: Keen Eye',        uk: 'Книга: Влучне око', es: 'Libro: Ojo Certero', tr: 'Kitap: Keskin Göz', pt: 'Livro: Olho Certeiro' },
  book_pas_bowdef:  { en: 'Book: Tracker\'s Instinct', uk: 'Книга: Чуття слідопита', es: 'Libro: Instinto de Rastreador', tr: 'Kitap: İzci İçgüdüsü', pt: 'Livro: Instinto de Rastreador' },
  book_pas_mageatk: { en: 'Book: Mana Flow',       uk: 'Книга: Потік мани', es: 'Libro: Flujo de Maná', tr: 'Kitap: Mana Akışı', pt: 'Livro: Fluxo de Mana' },
  book_pas_magedef: { en: 'Book: Ice Shield',      uk: 'Книга: Крижаний щит', es: 'Libro: Escudo de Hielo', tr: 'Kitap: Buz Kalkanı', pt: 'Livro: Escudo de Gelo' },
  book_pas_healatk: { en: 'Book: Dark Thirst',     uk: 'Книга: Темна спрага', es: 'Libro: Sed Oscura', tr: 'Kitap: Karanlık Susuzluk', pt: 'Livro: Sede Sombria' },
  book_pas_healdef: { en: 'Book: Dark Ward',       uk: 'Книга: Оберіг тьми', es: 'Libro: Amuleto Oscuro', tr: 'Kitap: Karanlık Muska', pt: 'Livro: Amuleto Sombrio' },
  book_pas_rfatk:   { en: 'Book: Rune Fury',       uk: 'Книга: Рунна лють', es: 'Libro: Furia Rúnica', tr: 'Kitap: Rün Öfkesi', pt: 'Livro: Fúria Rúnica' },
  book_pas_rfdef:   { en: 'Book: Rune Skin',       uk: 'Книга: Рунна шкіра', es: 'Libro: Piel Rúnica', tr: 'Kitap: Rün Derisi', pt: 'Livro: Pele Rúnica' },
  book_pas_asatk:   { en: 'Book: Shadow Blade',    uk: 'Книга: Клинок у тіні', es: 'Libro: Hoja en la Sombra', tr: 'Kitap: Gölge Bıçağı', pt: 'Livro: Lâmina na Sombra' },
  book_pas_asdef:   { en: 'Book: Evasiveness',     uk: 'Книга: Ухильність', es: 'Libro: Evasión', tr: 'Kitap: Kaçamaklık', pt: 'Livro: Evasão' },
  book_pas_allatkspeed: { en: 'Book: Swiftness',   uk: 'Книга: Стрімкість', es: 'Libro: Celeridad', tr: 'Kitap: Çeviklik', pt: 'Livro: Rapidez' },
  book_pas_allhp:       { en: 'Book: Vitality',    uk: 'Книга: Живучість', es: 'Libro: Vitalidad', tr: 'Kitap: Dayanıklılık', pt: 'Livro: Vitalidade' },
  book_pas_allcritdmg:  { en: 'Book: Blood Frenzy',uk: 'Книга: Кривава лють', es: 'Libro: Frenesí Sangriento', tr: 'Kitap: Kan Çılgınlığı', pt: 'Livro: Frenesi Sangrento' },
  book_pas_allspeed:    { en: 'Book: Fleet Feet',  uk: 'Книга: Швидкі ноги', es: 'Libro: Pies Ligeros', tr: 'Kitap: Hızlı Ayaklar', pt: 'Livro: Pés Ligeiros' },
  book_pas_allcdskill:  { en: 'Book: Clear Mind',  uk: 'Книга: Ясний розум', es: 'Libro: Mente Clara', tr: 'Kitap: Berrak Zihin', pt: 'Livro: Mente Clara' },
  book_pas_allregen:    { en: 'Book: Regeneration',uk: 'Книга: Регенерація', es: 'Libro: Regeneración', tr: 'Kitap: Yenilenme', pt: 'Livro: Regeneração' },
};

const I18N_BOXES = {
  box_uncommon: { en: 'Uncommon Box', uk: 'Незвичайний бокс', es: 'Caja Poco Común', tr: 'Nadir Olmayan Kutu', pt: 'Caixa Incomum' },
  box_rare:     { en: 'Rare Box',     uk: 'Рідкісний бокс',   es: 'Caja Rara',       tr: 'Nadir Kutu',        pt: 'Caixa Rara' },
  liberty_bag:  { en: 'Liberty Bag',  uk: 'Мішок Ліберті',    es: 'Bolsa de Libertad', tr: 'Liberty Torbası', pt: 'Saco de Liberdade' },
};

// key: enemy eid -> {en, uk, es, tr, pt} — base species+rank name (e.g.
// "rat_guard" = "Крыса страж"). Used both if the target-frame follow-up ever
// lands, and right now to translate quest text that embeds these names.
const I18N_ENEMIES = {
  rat_guard:      { en: 'Rat Guard',       uk: 'Щур-вартовий',   es: 'Rata Guardiana',  tr: 'Fare Muhafız',   pt: 'Rato Guardião' },
  rat_warrior:    { en: 'Rat Warrior',     uk: 'Щур-воїн',       es: 'Rata Guerrera',   tr: 'Fare Savaşçı',   pt: 'Rato Guerreiro' },
  slime_guard:    { en: 'Slime Guard',     uk: 'Слиз-вартовий',  es: 'Limo Guardián',   tr: 'Slime Muhafız',  pt: 'Lodo Guardião' },
  slime_warrior:  { en: 'Slime Warrior',   uk: 'Слиз-воїн',      es: 'Limo Guerrero',   tr: 'Slime Savaşçı',  pt: 'Lodo Guerreiro' },
  imp_guard:      { en: 'Imp Guard',       uk: 'Біс-вартовий',   es: 'Diablillo Guardián', tr: 'İblis Muhafız', pt: 'Diabrete Guardião' },
  imp_warrior:    { en: 'Imp Warrior',     uk: 'Біс-воїн',       es: 'Diablillo Guerrero', tr: 'İblis Savaşçı', pt: 'Diabrete Guerreiro' },
  imp_boss:       { en: 'Imp Boss',        uk: 'Бос бісів',      es: 'Jefe Diablillo',  tr: 'İblis Patronu',  pt: 'Chefe Diabrete' },
  zombie_guard:   { en: 'Zombie Guard',    uk: 'Зомбі-вартовий', es: 'Zombi Guardián',  tr: 'Zombi Muhafız',  pt: 'Zumbi Guardião' },
  zombie_warrior: { en: 'Zombie Warrior',  uk: 'Зомбі-воїн',     es: 'Zombi Guerrero',  tr: 'Zombi Savaşçı',  pt: 'Zumbi Guerreiro' },
  lizardman_guard:   { en: 'Lizardman Guard',   uk: 'Ящір-вартовий', es: 'Hombre Lagarto Guardián', tr: 'Kertenkele Muhafız', pt: 'Homem-Lagarto Guardião' },
  lizardman_warrior: { en: 'Lizardman Warrior', uk: 'Ящір-воїн',    es: 'Hombre Lagarto Guerrero', tr: 'Kertenkele Savaşçı', pt: 'Homem-Lagarto Guerreiro' },
  orc_guard:      { en: 'Orc Guard',       uk: 'Орк-вартовий',   es: 'Orco Guardián',   tr: 'Ork Muhafız',    pt: 'Orc Guardião' },
  orc_warrior:    { en: 'Orc Warrior',     uk: 'Орк-воїн',       es: 'Orco Guerrero',   tr: 'Ork Savaşçı',    pt: 'Orc Guerreiro' },
  orc_boss:       { en: 'Orc Boss',        uk: 'Бос орків',      es: 'Jefe Orco',       tr: 'Ork Patronu',    pt: 'Chefe Orc' },
  plant_guard:    { en: 'Vine Guard',      uk: 'Лоза-вартовий',  es: 'Enredadera Guardiana', tr: 'Asma Muhafız', pt: 'Trepadeira Guardiã' },
  plant_warrior:  { en: 'Vine Warrior',    uk: 'Лоза-воїн',      es: 'Enredadera Guerrera', tr: 'Asma Savaşçı', pt: 'Trepadeira Guerreira' },
  vampire_guard:  { en: 'Vampire Guard',   uk: 'Вампір-вартовий', es: 'Vampiro Guardián', tr: 'Vampir Muhafız', pt: 'Vampiro Guardião' },
  vampire_warrior:{ en: 'Vampire Warrior', uk: 'Вампір-воїн',    es: 'Vampiro Guerrero', tr: 'Vampir Savaşçı', pt: 'Vampiro Guerreiro' },
  beholder_guard: { en: 'Beholder Guard',  uk: 'Глазир-вартовий', es: 'Observador Guardián', tr: 'Gözcü Muhafız', pt: 'Observador Guardião' },
  beholder_warrior: { en: 'Beholder Warrior', uk: 'Глазир-воїн', es: 'Observador Guerrero', tr: 'Gözcü Savaşçı', pt: 'Observador Guerreiro' },
  beholder_boss:  { en: 'Beholder Boss',   uk: 'Бос глазирів',   es: 'Jefe Observador', tr: 'Gözcü Patronu',  pt: 'Chefe Observador' },
  ent_guard:      { en: 'Ent Guard',       uk: 'Древень-вартовий', es: 'Ent Guardián',  tr: 'Ent Muhafız',    pt: 'Ent Guardião' },
  ent_warrior:    { en: 'Ent Warrior',     uk: 'Древень-воїн',   es: 'Ent Guerrero',    tr: 'Ent Savaşçı',    pt: 'Ent Guerreiro' },
  demon_guard:    { en: 'Demon Guard',     uk: 'Демон-вартовий', es: 'Demonio Guardián', tr: 'Şeytan Muhafız', pt: 'Demônio Guardião' },
  demon_warrior:  { en: 'Demon Warrior',   uk: 'Демон-воїн',     es: 'Demonio Guerrero', tr: 'Şeytan Savaşçı', pt: 'Demônio Guerreiro' },
  demon_boss:     { en: 'Demon Boss',      uk: 'Бос демонів',    es: 'Jefe Demonio',    tr: 'Şeytan Patronu', pt: 'Chefe Demônio' },
};
// Reverse index built lazily (RU base name -> eid) so quest desc translation
// can look up an enemy's localized name starting only from the RU string
// baked into QUEST_DEF.enemies[].
let _ruEnemyNameToEid = null;
function _enemyEidForRuName(ruName) {
  if (!_ruEnemyNameToEid) {
    // Must read the PRISTINE RU name (_i18nOrigName, set by _i18nSnapshot
    // before any mutation), not the live .name field — by the time this is
    // first called (from applyLocale, after ENEMY_DEF has already been
    // rewritten to the target language earlier in the same call), .name no
    // longer holds Russian text and this lookup would always miss.
    _ruEnemyNameToEid = {};
    (typeof ENEMY_DEF !== 'undefined' ? ENEMY_DEF : []).forEach(d => { _ruEnemyNameToEid[d._i18nOrigName || d.name] = d.eid; });
  }
  return _ruEnemyNameToEid[ruName] || null;
}
function _tEnemyBaseName(ruName, lang) {
  const eid = _enemyEidForRuName(ruName);
  const e = eid && I18N_ENEMIES[eid];
  return (e && e[lang]) || ruName;
}

// ── Quest titles (60) — key: quest id ──
const I18N_QUEST_TITLES = {
  f1q1:  { en: 'First Blood',        uk: 'Перша кров',        es: 'Primera Sangre',      tr: 'İlk Kan',           pt: 'Primeiro Sangue' },
  f1q2:  { en: 'The Guard Falls',    uk: 'Вартовий впаде',     es: 'Cae el Guardián',     tr: 'Muhafız Düşecek',  pt: 'O Guardião Cai' },
  f1q3:  { en: 'Clean-up', uk: 'Зачистка', es: 'Limpieza', tr: 'Temizlik', pt: 'Limpeza' },
  f1q4:  { en: 'Hunter',            uk: 'Мисливець',           es: 'Cazador',             tr: 'Avcı',              pt: 'Caçador' },
  f1q5:  { en: 'Punisher',          uk: 'Каратель',            es: 'Castigador',          tr: 'Cezalandırıcı',    pt: 'Punidor' },
  f1q6:  { en: 'Seasoned Fighter',  uk: 'Досвідчений боєць',   es: 'Luchador Experto',    tr: 'Deneyimli Savaşçı', pt: 'Lutador Experiente' },
  f1q7:  { en: 'Slime Hunter',      uk: 'Ловець слизу',        es: 'Cazador de Limo',     tr: 'Slime Avcısı',      pt: 'Caçador de Lodo' },
  f1q8:  { en: 'Scourge of Imps',   uk: 'Гроза бісів',         es: 'Azote de Diablillos', tr: 'İblis Belası',      pt: 'Flagelo dos Diabretes' },
  f1q10: { en: 'Veteran',          uk: 'Ветеран',             es: 'Veterano',            tr: 'Gazi',              pt: 'Veterano' },
  f1q11: { en: 'Conqueror',        uk: 'Підкорювач',          es: 'Conquistador',        tr: 'Fatih',             pt: 'Conquistador' },
  f1q12: { en: 'Butcher',          uk: 'М\'ясник',            es: 'Carnicero',           tr: 'Kasap',             pt: 'Açougueiro' },
  f1q13: { en: 'Berserker',        uk: 'Берсерк',             es: 'Berserker',           tr: 'Berserker',         pt: 'Berserker' },
  f1q14: { en: 'Tempering',        uk: 'Загартування',        es: 'Templanza',           tr: 'Pekişme',           pt: 'Têmpera' },
  f1q9:  { en: 'Imp Banisher',     uk: 'Виганяч бісів',       es: 'Expulsor de Diablillos', tr: 'İblis Kovucu',   pt: 'Banidor de Diabretes' },
  f1q15: { en: 'Exterminator', uk: 'Винищувач', es: 'Exterminador', tr: 'Yok Edici', pt: 'Exterminador' },

  f2q1:  { en: 'First Blood II',       uk: 'Перша кров II',       es: 'Primera Sangre II',     tr: 'İlk Kan II',          pt: 'Primeiro Sangue II' },
  f2q2:  { en: 'The Guard Falls II',   uk: 'Вартовий впаде II',   es: 'Cae el Guardián II',    tr: 'Muhafız Düşecek II', pt: 'O Guardião Cai II' },
  f2q3:  { en: 'Clean-up II', uk: 'Зачистка II', es: 'Limpieza II', tr: 'Temizlik II', pt: 'Limpeza II' },
  f2q4:  { en: 'Hunter II',            uk: 'Мисливець II',         es: 'Cazador II',            tr: 'Avcı II',             pt: 'Caçador II' },
  f2q5:  { en: 'Punisher II',          uk: 'Каратель II',          es: 'Castigador II',         tr: 'Cezalandırıcı II',   pt: 'Punidor II' },
  f2q6:  { en: 'Seasoned Fighter II',  uk: 'Досвідчений боєць II', es: 'Luchador Experto II',   tr: 'Deneyimli Savaşçı II', pt: 'Lutador Experiente II' },
  f2q7:  { en: 'Lizardman Hunter',     uk: 'Мисливець на ящерів',  es: 'Cazador de Hombres Lagarto', tr: 'Kertenkele Avcısı', pt: 'Caçador de Homens-Lagarto' },
  f2q8:  { en: 'Fury of the Orcs',     uk: 'Лють орків',           es: 'Furia de los Orcos',    tr: 'Ork Öfkesi',          pt: 'Fúria dos Orcs' },
  f2q10: { en: 'Veteran II',           uk: 'Ветеран II',           es: 'Veterano II',           tr: 'Gazi II',             pt: 'Veterano II' },
  f2q11: { en: 'Scaled Menace', uk: 'Луската загроза', es: 'Amenaza escamosa', tr: 'Pullu Tehdit', pt: 'Ameaça Escamosa' },
  f2q12: { en: 'Butcher II',           uk: 'М\'ясник II',          es: 'Carnicero II',          tr: 'Kasap II',            pt: 'Açougueiro II' },
  f2q13: { en: 'Berserker II',         uk: 'Берсерк II',           es: 'Berserker II',          tr: 'Berserker II',        pt: 'Berserker II' },
  f2q14: { en: 'The Dead Don\'t Sleep', uk: 'Мерці не сплять', es: 'Los muertos no duermen', tr: 'Ölüler Uyumaz', pt: 'Os Mortos Não Dormem' },
  f2q9:  { en: 'Bane of the Horde', uk: 'Гроза орди', es: 'Azote de la horda', tr: 'Ordunun Belası', pt: 'Flagelo da Horda' },
  f2q15: { en: 'Master of the Swamp', uk: 'Господар боліт', es: 'Señor del pantano', tr: 'Bataklığın Efendisi', pt: 'Senhor do Pântano' },

  f3q1:  { en: 'First Blood III',      uk: 'Перша кров III',       es: 'Primera Sangre III',    tr: 'İlk Kan III',         pt: 'Primeiro Sangue III' },
  f3q2:  { en: 'The Guard Falls III',  uk: 'Вартовий впаде III',   es: 'Cae el Guardián III',   tr: 'Muhafız Düşecek III', pt: 'O Guardião Cai III' },
  f3q3:  { en: 'Clean-up III', uk: 'Зачистка III', es: 'Limpieza III', tr: 'Temizlik III', pt: 'Limpeza III' },
  f3q4:  { en: 'Hunter III',           uk: 'Мисливець III',        es: 'Cazador III',           tr: 'Avcı III',            pt: 'Caçador III' },
  f3q5:  { en: 'Punisher III',         uk: 'Каратель III',         es: 'Castigador III',        tr: 'Cezalandırıcı III',   pt: 'Punidor III' },
  f3q6:  { en: 'Seasoned Fighter III', uk: 'Досвідчений боєць III',es: 'Luchador Experto III',  tr: 'Deneyimli Savaşçı III', pt: 'Lutador Experiente III' },
  f3q7:  { en: 'Vampire Hunter',       uk: 'Мисливець на вампірів',es: 'Cazador de Vampiros',   tr: 'Vampir Avcısı',       pt: 'Caçador de Vampiros' },
  f3q8:  { en: 'Gaze of the Abyss',    uk: 'Погляд безодні',       es: 'Mirada del Abismo',     tr: 'Uçurumun Bakışı',     pt: 'Olhar do Abismo' },
  f3q10: { en: 'Veteran III',          uk: 'Ветеран III',          es: 'Veterano III',          tr: 'Gazi III',            pt: 'Veterano III' },
  f3q11: { en: 'Conqueror III',        uk: 'Підкорювач III',       es: 'Conquistador III',      tr: 'Fatih III',           pt: 'Conquistador III' },
  f3q12: { en: 'Butcher III',          uk: 'М\'ясник III',         es: 'Carnicero III',         tr: 'Kasap III',           pt: 'Açougueiro III' },
  f3q13: { en: 'Berserker III',        uk: 'Берсерк III',          es: 'Berserker III',         tr: 'Berserker III',       pt: 'Berserker III' },
  f3q14: { en: 'Dawn', uk: 'Світанок', es: 'Amanecer', tr: 'Şafak', pt: 'Alvorada' },
  f3q9:  { en: 'Blinding Light', uk: 'Сліпуче світло', es: 'Luz cegadora', tr: 'Kör Edici Işık', pt: 'Luz Ofuscante' },
  f3q15: { en: 'End of Night', uk: 'Кінець ночі', es: 'Fin de la noche', tr: 'Gecenin Sonu', pt: 'Fim da Noite' },

  f4q1:  { en: 'First Blood IV',       uk: 'Перша кров IV',        es: 'Primera Sangre IV',     tr: 'İlk Kan IV',          pt: 'Primeiro Sangue IV' },
  f4q2:  { en: 'The Guard Falls IV',   uk: 'Вартовий впаде IV',    es: 'Cae el Guardián IV',    tr: 'Muhafız Düşecek IV',  pt: 'O Guardião Cai IV' },
  f4q3:  { en: 'Clean-up IV', uk: 'Зачистка IV', es: 'Limpieza IV', tr: 'Temizlik IV', pt: 'Limpeza IV' },
  f4q4:  { en: 'Hunter IV',            uk: 'Мисливець IV',         es: 'Cazador IV',            tr: 'Avcı IV',             pt: 'Caçador IV' },
  f4q5:  { en: 'Punisher IV',          uk: 'Каратель IV',          es: 'Castigador IV',         tr: 'Cezalandırıcı IV',    pt: 'Punidor IV' },
  f4q6:  { en: 'Seasoned Fighter IV',  uk: 'Досвідчений боєць IV', es: 'Luchador Experto IV',   tr: 'Deneyimli Savaşçı IV', pt: 'Lutador Experiente IV' },
  f4q7:  { en: 'Demon Banisher',       uk: 'Виганяч демонів',      es: 'Expulsor de Demonios',  tr: 'Şeytan Kovucu',       pt: 'Banidor de Demônios' },
  f4q8:  { en: 'Flame of the Abyss',   uk: 'Полум\'я безодні',     es: 'Llama del Abismo',      tr: 'Uçurumun Alevi',      pt: 'Chama do Abismo' },
  f4q10: { en: 'Veteran IV',           uk: 'Ветеран IV',           es: 'Veterano IV',           tr: 'Gazi IV',             pt: 'Veterano IV' },
  f4q11: { en: 'Conqueror IV',         uk: 'Підкорювач IV',        es: 'Conquistador IV',       tr: 'Fatih IV',            pt: 'Conquistador IV' },
  f4q12: { en: 'Butcher IV',           uk: 'М\'ясник IV',          es: 'Carnicero IV',          tr: 'Kasap IV',            pt: 'Açougueiro IV' },
  f4q13: { en: 'Berserker IV',         uk: 'Берсерк IV',           es: 'Berserker IV',          tr: 'Berserker IV',        pt: 'Berserker IV' },
  f4q14: { en: 'Woodcutter', uk: 'Лісоруб', es: 'Leñador', tr: 'Oduncu', pt: 'Lenhador' },
  f4q9:  { en: 'Flame Tamer', uk: 'Приборкувач полумʼя', es: 'Domador de llamas', tr: 'Alev Terbiyecisi', pt: 'Domador de Chamas' },
  f4q15: { en: 'Lord of the Dungeon',  uk: 'Володар підземелля',   es: 'Señor de la Mazmorra',  tr: 'Zindanın Efendisi',   pt: 'Senhor da Masmorra' },
};

// ── Quest description templates (data-driven, covers all 60 quests) ──
// uk values are genitive case ("до верхнього коридору") since every
// template below places them after "до" (to/toward), which in Ukrainian
// (like Russian) governs the genitive — nominative here would be a
// grammar error even though the other four languages don't decline nouns
// this way.
const _CORRIDOR_NAME = {
  2: { en: 'top corridor',    uk: 'верхнього коридору', es: 'corredor superior', tr: 'üst koridor',  pt: 'corredor superior' },
  3: { en: 'bottom corridor', uk: 'нижнього коридору',  es: 'corredor inferior', tr: 'alt koridor',  pt: 'corredor inferior' },
  4: { en: 'right corridor',  uk: 'правого коридору',   es: 'corredor derecho',  tr: 'sağ koridor',  pt: 'corredor direito' },
};
const I18N_QUEST_TPL = {
  en: {
    kill: (n, enemy) => `Kill ${n} ${enemy}`,
    buyPotion: (n) => `Buy ${n} potions`,
    level: (lvl) => `Reach level ${lvl}`,
    joinClan: () => 'Join a clan',
    promoteClan: () => 'Get promoted in your clan',
    gotoFloor: (floor) => `Reach the ${_CORRIDOR_NAME[floor].en}`,
    dungeonClear: (floor) => `Reach the end of the ${_CORRIDOR_NAME[floor].en}`,
    enterFarmZone: () => 'Enter the Farm Zone',
    enhance: (n) => `Enhance an item to +${n}`,
  },
  uk: {
    kill: (n, enemy) => `Вбий ${n} ${enemy}`,
    buyPotion: (n) => `Купи ${n} зіль`,
    level: (lvl) => `Досягни ${lvl} рівня`,
    joinClan: () => 'Вступи до клану',
    promoteClan: () => 'Підвищ ранг у клані',
    gotoFloor: (floor) => `Дійди до ${_CORRIDOR_NAME[floor].uk}`,
    dungeonClear: (floor) => `Дійди до кінця ${_CORRIDOR_NAME[floor].uk}`,
    enterFarmZone: () => 'Зайди у Ферм-зону',
    enhance: (n) => `Загостри предмет до +${n}`,
  },
  es: {
    kill: (n, enemy) => `Mata a ${n} ${enemy}`,
    buyPotion: (n) => `Compra ${n} pociones`,
    level: (lvl) => `Alcanza el nivel ${lvl}`,
    joinClan: () => 'Únete a un clan',
    promoteClan: () => 'Sube de rango en tu clan',
    gotoFloor: (floor) => `Llega al ${_CORRIDOR_NAME[floor].es}`,
    dungeonClear: (floor) => `Llega al final del ${_CORRIDOR_NAME[floor].es}`,
    enterFarmZone: () => 'Entra en la Zona de Farmeo',
    enhance: (n) => `Mejora un objeto hasta +${n}`,
  },
  tr: {
    kill: (n, enemy) => `${n} ${enemy} öldür`,
    buyPotion: (n) => `${n} iksir satın al`,
    level: (lvl) => `${lvl}. seviyeye ulaş`,
    joinClan: () => 'Bir klana katıl',
    promoteClan: () => 'Klanında rütbe atla',
    gotoFloor: (floor) => `${_CORRIDOR_NAME[floor].tr}'a ulaş`,
    dungeonClear: (floor) => `${_CORRIDOR_NAME[floor].tr}'un sonuna ulaş`,
    enterFarmZone: () => "Çiftlik Bölgesi'ne gir",
    enhance: (n) => `Bir eşyayı +${n} seviyesine yükselt`,
  },
  pt: {
    kill: (n, enemy) => `Mate ${n} ${enemy}`,
    buyPotion: (n) => `Compre ${n} poções`,
    level: (lvl) => `Alcance o nível ${lvl}`,
    joinClan: () => 'Entre em um clã',
    promoteClan: () => 'Suba de patente no seu clã',
    gotoFloor: (floor) => `Chegue ao ${_CORRIDOR_NAME[floor].pt}`,
    dungeonClear: (floor) => `Chegue ao fim do ${_CORRIDOR_NAME[floor].pt}`,
    enterFarmZone: () => 'Entre na Zona de Farm',
    enhance: (n) => `Aprimore um item até +${n}`,
  },
};
function _questDescFor(q, lang) {
  const tpl = I18N_QUEST_TPL[lang];
  if (!tpl) return q._i18nOrigDesc || q.desc;
  switch (q.type) {
    case 'kill': {
      const enemyRu = (q.enemies && q.enemies[0]) || '';
      return tpl.kill(q.count, _tEnemyBaseName(enemyRu, lang));
    }
    case 'buy_potion': return tpl.buyPotion(q.count);
    case 'level': return tpl.level(q.level);
    case 'join_guild': return (q._i18nOrigDesc || q.desc).indexOf('Вступи') === 0 ? tpl.joinClan() : tpl.promoteClan();
    case 'goto_floor': return tpl.gotoFloor(q.targetFloor);
    case 'dungeon_clear': return tpl.dungeonClear(q.floor);
    case 'enhance': return tpl.enhance(q.enhance);
    case 'enter_zone': return q.zone === 'farmZone' ? tpl.enterFarmZone() : (q._i18nOrigDesc || q.desc);
    default: return q._i18nOrigDesc || q.desc;
  }
}

// ═══════════════════════════════════════════════════════════════════════
//  Snapshot + apply
// ═══════════════════════════════════════════════════════════════════════
let _i18nSnapshotDone = false;
function _i18nSnapshot() {
  if (_i18nSnapshotDone) return;
  _i18nSnapshotDone = true;
  if (typeof ITEM_DEF !== 'undefined') ITEM_DEF.forEach(d => { d._i18nOrigName = d.name; });
  if (typeof CRAFT_MATS !== 'undefined') CRAFT_MATS.forEach(d => { d._i18nOrigName = d.name; });
  if (typeof BOX_DEF !== 'undefined') BOX_DEF.forEach(d => { d._i18nOrigName = d.name; });
  if (typeof ENEMY_DEF !== 'undefined') ENEMY_DEF.forEach(d => { d._i18nOrigName = d.name; });
  if (typeof QUEST_DEF !== 'undefined') QUEST_DEF.forEach(q => {
    q._i18nOrigTitle = q.title;
    q._i18nOrigDesc = q.desc;
    if (q.enemies) q._i18nOrigEnemies = [...q.enemies];
  });
  if (typeof CHAR_DEF !== 'undefined') Object.keys(CHAR_DEF).forEach(k => { CHAR_DEF[k]._i18nOrigName = CHAR_DEF[k].name; });
  if (typeof SKILL_DEF !== 'undefined') Object.keys(SKILL_DEF).forEach(cls => {
    SKILL_DEF[cls].forEach(s => { s._i18nOrigName = s.name; s._i18nOrigDesc = s.desc; });
  });
  if (typeof ADV_SKILL_DEF !== 'undefined') Object.keys(ADV_SKILL_DEF).forEach(cls => {
    ADV_SKILL_DEF[cls].forEach(s => { s._i18nOrigName = s.name; s._i18nOrigDesc = s.desc; });
  });
  if (typeof PASSIVE_CLASS_DEF !== 'undefined') Object.keys(PASSIVE_CLASS_DEF).forEach(cls => {
    PASSIVE_CLASS_DEF[cls].forEach(p => { p._i18nOrigName = p.name; p._i18nOrigDesc = p.desc; });
  });
  if (typeof PASSIVE_COMMON_DEF !== 'undefined') PASSIVE_COMMON_DEF.forEach(p => { p._i18nOrigName = p.name; p._i18nOrigDesc = p.desc; });
  if (typeof NPC_DEF !== 'undefined') NPC_DEF.forEach(n => { n._i18nOrigName = n.name; n._i18nOrigDesc = n.desc; });
  if (typeof MERCHANT_SHOP_UI !== 'undefined') MERCHANT_SHOP_UI.forEach(m => { m._i18nOrigName = m.name; });
  if (typeof EQ_SLOTS !== 'undefined') EQ_SLOTS.forEach(s => { s._i18nOrigLabel = s.label; });
  if (typeof UPGRADE_DEF !== 'undefined') Object.keys(UPGRADE_DEF).forEach(k => {
    UPGRADE_DEF[k]._i18nOrigLabel = UPGRADE_DEF[k].label; UPGRADE_DEF[k]._i18nOrigDesc = UPGRADE_DEF[k].desc;
  });
  if (typeof CLAN_LEVELS !== 'undefined') CLAN_LEVELS.forEach(l => { l._i18nOrigLabel = l.label; });
  if (typeof _RARITY_NAMES !== 'undefined') { window._i18nOrigRarityNames = { ..._RARITY_NAMES }; }
  if (typeof _SLOT_NAMES !== 'undefined') { window._i18nOrigSlotNames = { ..._SLOT_NAMES }; }
}

// Rewrites every data array's display fields in place for `lang` — every
// existing `.find(...).name`-style lookup across the whole app then just
// shows the right language automatically. Always derives from the pristine
// RU snapshot (_i18nSnapshot), never from whatever the fields currently
// hold, so switching languages back and forth is always correct.
function applyLocale(lang, opts) {
  _i18nSnapshot();
  currentLang = lang;
  const isRu = lang === 'ru';
  const pick = (dict, key, fallback) => (!isRu && dict[key] && dict[key][lang]) || fallback;
  const pickField = (dict, key, field, fallback) => (!isRu && dict[key] && dict[key][field] && dict[key][field][lang]) || fallback;

  if (typeof ITEM_DEF !== 'undefined') ITEM_DEF.forEach(d => { d.name = pick(I18N_ITEMS, d.id, d._i18nOrigName); });
  if (typeof CRAFT_MATS !== 'undefined') CRAFT_MATS.forEach(d => { d.name = pick(I18N_MATS, d.id, d._i18nOrigName); });
  if (typeof BOX_DEF !== 'undefined') BOX_DEF.forEach(d => { d.name = pick(I18N_BOXES, d.id, d._i18nOrigName); });
  if (typeof ENEMY_DEF !== 'undefined') ENEMY_DEF.forEach(d => { d.name = pick(I18N_ENEMIES, d.eid, d._i18nOrigName); });

  if (typeof QUEST_DEF !== 'undefined') QUEST_DEF.forEach(q => {
    q.title = pick(I18N_QUEST_TITLES, q.id, q._i18nOrigTitle);
    q.desc = isRu ? q._i18nOrigDesc : _questDescFor({ ...q, desc: q._i18nOrigDesc, enemies: q._i18nOrigEnemies || q.enemies }, lang);
    if (q._i18nOrigEnemies) {
      q.enemies = isRu ? [...q._i18nOrigEnemies] : q._i18nOrigEnemies.map(e => _tEnemyBaseName(e, lang));
    }
  });

  if (typeof CHAR_DEF !== 'undefined') Object.keys(CHAR_DEF).forEach(k => { CHAR_DEF[k].name = pick(I18N_CLASSES, k, CHAR_DEF[k]._i18nOrigName); });

  if (typeof SKILL_DEF !== 'undefined') Object.keys(SKILL_DEF).forEach(cls => {
    SKILL_DEF[cls].forEach(s => {
      const src = I18N_SKILLS[cls] && I18N_SKILLS[cls][s.key];
      s.name = pickField({ x: src }, 'x', 'name', s._i18nOrigName);
      s.desc = pickField({ x: src }, 'x', 'desc', s._i18nOrigDesc);
    });
  });
  if (typeof ADV_SKILL_DEF !== 'undefined') Object.keys(ADV_SKILL_DEF).forEach(cls => {
    ADV_SKILL_DEF[cls].forEach(s => {
      const src = I18N_ADV_SKILLS[cls] && I18N_ADV_SKILLS[cls][s.key];
      s.name = pickField({ x: src }, 'x', 'name', s._i18nOrigName);
      s.desc = pickField({ x: src }, 'x', 'desc', s._i18nOrigDesc);
    });
  });

  if (typeof PASSIVE_CLASS_DEF !== 'undefined') Object.keys(PASSIVE_CLASS_DEF).forEach(cls => {
    PASSIVE_CLASS_DEF[cls].forEach(p => {
      p.name = pickField(I18N_PASSIVES, p.id, 'name', p._i18nOrigName);
      p.desc = pickField(I18N_PASSIVES, p.id, 'desc', p._i18nOrigDesc);
    });
  });
  if (typeof PASSIVE_COMMON_DEF !== 'undefined') PASSIVE_COMMON_DEF.forEach(p => {
    p.name = pickField(I18N_PASSIVES, p.id, 'name', p._i18nOrigName);
    p.desc = pickField(I18N_PASSIVES, p.id, 'desc', p._i18nOrigDesc);
  });

  if (typeof NPC_DEF !== 'undefined') NPC_DEF.forEach(n => {
    n.name = pickField(I18N_NPCS, n.id, 'name', n._i18nOrigName);
    n.desc = pickField(I18N_NPCS, n.id, 'desc', n._i18nOrigDesc);
  });
  if (typeof MERCHANT_SHOP_UI !== 'undefined') MERCHANT_SHOP_UI.forEach(m => { m.name = pick(I18N_ITEMS, m.itemId, m._i18nOrigName); });

  if (typeof EQ_SLOTS !== 'undefined') EQ_SLOTS.forEach(s => { s.label = pick(I18N_EQ_SLOT_LABELS, s.slot, s._i18nOrigLabel); });
  if (typeof UPGRADE_DEF !== 'undefined') Object.keys(UPGRADE_DEF).forEach(k => {
    UPGRADE_DEF[k].label = pickField(I18N_UPGRADES, k, 'label', UPGRADE_DEF[k]._i18nOrigLabel);
    UPGRADE_DEF[k].desc = pickField(I18N_UPGRADES, k, 'desc', UPGRADE_DEF[k]._i18nOrigDesc);
  });
  if (typeof CLAN_LEVELS !== 'undefined') CLAN_LEVELS.forEach(l => { l.label = pick(I18N_CLAN_LEVELS, l.lvl, l._i18nOrigLabel); });

  if (typeof _RARITY_NAMES !== 'undefined' && window._i18nOrigRarityNames) {
    Object.keys(window._i18nOrigRarityNames).forEach(k => { _RARITY_NAMES[k] = pick(I18N_RARITY, k, window._i18nOrigRarityNames[k]); });
  }
  if (typeof _SLOT_NAMES !== 'undefined' && window._i18nOrigSlotNames) {
    Object.keys(window._i18nOrigSlotNames).forEach(k => { _SLOT_NAMES[k] = pick(I18N_SLOTS, k, window._i18nOrigSlotNames[k]); });
  }

  applyDomTranslations();
  // Called with skipRerender at page load — see initLocale for why the
  // re-render cannot run until the rest of the bundle has executed.
  if (opts && opts.skipRerender) return;
  // Re-render whatever's currently visible so the switch shows up immediately.
  // Wrapped in try/catch: applyLocale() runs once at page load (initLocale(),
  // called from the bottom of js/network.js) *before* later-loading bundle
  // files (js/quests.js, js/clans.js, js/game.js, js/npc.js — see
  // BUNDLE_FILES in server/index.js) have executed their own top-level
  // `let`/`const` declarations. Referencing one of those bindings here even
  // via `typeof` throws (TDZ — unlike a truly undeclared name, `typeof` does
  // NOT safely return 'undefined' for a `let`/`const` that exists later in
  // the same concatenated script but hasn't been reached yet), and an
  // uncaught throw here would abort every top-level statement after it in
  // network.js — including _initTelegramWidget(), i.e. the whole game would
  // never start. Hit exactly this with _activeQuestTab (js/quests.js).
  // Each call is guarded on its own rather than sharing one try/catch: the
  // _activeQuestTab TDZ throw described above aborted the whole block, so at
  // page load the two calls after it (the VIP panel and the language picker)
  // never ran either. Per-call isolation keeps one not-yet-initialised binding
  // from silently skipping unrelated re-renders.
  const _try = (label, fn) => {
    try { fn(); } catch (err) { console.error('[i18n] applyLocale: ' + label + ' skipped:', err); }
  };
  _try('inventory',  () => { if (typeof updateInvUI === 'function') updateInvUI(); });
  _try('profile',    () => { if (typeof updateProfileUI === 'function') updateProfileUI(); });
  _try('quests',     () => { if (typeof updateQuestUI === 'function') updateQuestUI(); });
  _try('specialQuests', () => {
    if (typeof updateSpecialQuestUI === 'function' && typeof _activeQuestTab !== 'undefined' && _activeQuestTab === 'special') updateSpecialQuestUI();
  });
  _try('vip',        () => { if (typeof renderVipPanel === 'function' && typeof window._vipData !== 'undefined') renderVipPanel(); });
  _try('langPicker', () => { if (typeof _renderLangPicker === 'function') _renderLangPicker(); });
}

// Persisted via localStorage immediately (works even before login) and
// mirrored into the server save blob (js/network.js's _buildSaveStats/
// restoreFromSave) so it follows the account across devices too.
function setLang(code) {
  if (!I18N_LANGS.some(l => l.code === code)) return;
  applyLocale(code);
  try { localStorage.setItem('lang', code); } catch (_) {}
  if (typeof netSaveProgress === 'function') netSaveProgress();
}

function _loadSavedLang() {
  try {
    const saved = localStorage.getItem('lang');
    if (saved && I18N_LANGS.some(l => l.code === saved)) return saved;
  } catch (_) {}
  return 'ru';
}

// Called once on startup (js/network.js) before the first UI render.
//
// The re-render half is deferred to the end of the current task rather than
// run inline. The bundle is 24 files in ONE script, and initLocale is called
// from network.js — which sits ahead of quests.js, clans.js, game.js and
// npc.js in the concat order, so their top-level `let`/`const` bindings do not
// exist yet. Touching one is a TDZ throw, which `typeof` does NOT make safe
// for a binding declared later in the same script, and applyLocale's re-render
// block touches several. It was caught per call and logged, so the damage was
// only that those panels silently kept their previous language — but the
// throw was real and it happened on every single page load.
//
// A microtask runs after the whole script has finished executing, so by then
// every file's declarations exist and there is nothing to trip over. The
// translation of the DATA still happens synchronously here: that is what the
// first render reads.
function initLocale() {
  const lang = _loadSavedLang();
  applyLocale(lang, { skipRerender: true });
  queueMicrotask(() => applyLocale(lang));
}
