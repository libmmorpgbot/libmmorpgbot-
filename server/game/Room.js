const crypto = require('crypto');
const adminInvis = require('../admin-invis');
const { TILE, WALL } = require('./dungeon');
const { floorEntry, FLOOR_IDS } = require('./floors');
const { calcGoldDrop, CHAR_DEF, ARM_NAMES, EVENT_BOSS, EVENT_BOSS_DROP_LIFE_MS, rollEventBossDrops,
        ENEMY_AOI_R, enhanceBonus, passiveBonusTotal, skillCooldownFloorMs, skillMaxHitsPerTarget, pvpDamageMult,
        PVP_CP_MULT, lowCpHasteMult, CP_REGEN_DELAY_MS, CP_REGEN_PCT_PER_SEC,
        ENEMY_DEF, FLOOR_ENEMIES, bandForLocalLevel, monsterStatsAtLevel, monsterNameAtLevel,
        monsterColorAtLevel, xpAtLevel, goldAtLevel, armIndexForLevel, ARM_OFFSETS, roomsInArm,
        GUILD_WAR_TOWER_HP, PASSIVE_MAX_LEVEL, PASSIVE_COMMON_DEF, ITEM_DEF,
        skillDamageMult, skillDefIgnoreOf, FOREIGN_SKILL_KEY, SKIN_SKILL_KEY, SKINS, SKIN_STAR_MAX, skinPassiveBonus, WSKIN_MODELS, WSKIN_FX, wskinPassiveBonus, SKILL_SPEED_MAX_PCT, COOP_STAGE_LEVELS, CHAOS_BONUSES, COOP_BOSS_LEVEL,
        bossLairScaling, bossLairBoss, guildBossScaling,
        SAFE_ZONE_REGEN_PER_SEC, BUTTERFLIES_TICK_PCT, BUTTERFLIES_TICK_PCT_PVP,
        petSkillOf, PET_SKILL_PERIOD_MS, PET_SKILL_DUR_MS, UPGRADE_STEP,
        ATK_SLOW_CLASSES, ATK_SLOW_SEC, atkSlowStack, upgLvlCapped, skillDefDownOf,
        DK_MICROSTUN_CHANCE, DK_MICROSTUN_SEC, ELITE_MOB_HP, ELITE_MOB_SIZE_MULT, SNOWMAN_HP, SNOW_RUSH_HP,
        ELITE_MOB_LVL_MIN, ELITE_MOB_LVL_MAX, PVP_OFF_COOLDOWN_MS,
        SPOT_RESPAWN_S, SPOT_ELITE_CHANCE, SPOT_ELITE_HP_MULT, SPOT_ELITE_XP_MULT, SPOT_ELITE_SIZE_MULT,
  dungeonBossNextSpawnAt, DUNGEON_BOSS_MELEE_DEF_MULT, TALENT_MOVE_SPEED_MAX_PCT, MIRROR_SKILL_EVERY_MS, MIRROR_SKILL_MULT, throneEpicNextSpawnAt,
  spotGateLockedAt,
} = require('../../shared/definitions');
const _ATK_SLOW_CLS = new Set(ATK_SLOW_CLASSES);

// ── Movement guard ──────────────────────────────────────────────────────────
// The fastest a player can legitimately move: the quickest class, with the
// move-speed passive maxed — И САМЫЙ БЫСТРЫЙ ПРЕДМЕТ.
//
// Третий множитель появился вместе с крыльями. Прежний комментарий прямо
// говорил «предметы и бафы скорость не трогают», и это было правдой ровно до
// того дня: легендарные крылья дают +70%, то есть игрок в них бежит намного
// выше старого потолка — и мера, которая ищет читера, нашла бы ЕГО.
//
// Выводится из каталога, а не вписывается числом: следующие крылья или пояс
// со скоростью поднимут потолок сами. Ровно та же причина, по которой список
// надеваемых слотов и строки карточки предмета тоже выводятся, а не пишутся.
const _MOVE_SPEED_ITEM_MAX = Math.max(0, ...ITEM_DEF.map(d => d.speedPct || 0));
// «Бегство» (assassin R base, js/player.js) is the first SKILL to move this
// ceiling: it doubles run speed for 5s and, unlike every other skill window,
// carries no server-side accounting at all — movement is client-reported
// either way, so there is nothing to check but the same physically-possible
// cap everything else already leans on. Fold its own fraction in exactly like
// the item term above, or the legitimate burst it produces trips the guard
// below the moment MOVE_GUARD is 'enforce' (the deploy default).
const _MOVE_SPEED_MAX = Math.max(...Object.values(CHAR_DEF).map(c => c.speed || 0)) *
  (1 + PASSIVE_MAX_LEVEL * ((PASSIVE_COMMON_DEF.find(p => p.stat === 'moveSpeedPct') || {}).perLevel || 0)
     + _MOVE_SPEED_ITEM_MAX + SKILL_SPEED_MAX_PCT
     // Ветка талантов с бегом (TALENT_TREES), вложенная целиком.
     + TALENT_MOVE_SPEED_MAX_PCT
     // Бонус «Скорость» Арены Хаоса (CHAOS_BONUSES.haste) — кладётся поверх.
     + ((CHAOS_BONUSES.haste && CHAOS_BONUSES.haste.speedPct) || 0)
     // Пассивка легендарного скина («Быстрые ноги» поверх своих) на ★max.
     + Math.max(0, ...SKINS.map(s => skinPassiveBonus(s.id, SKIN_STAR_MAX).moveSpeedPct || 0))
     // Пассивки скинов оружия («Быстрые ноги») — модель и эффект надеваются
     // вместе, так что лучшие из каждой половины складываются.
     + Math.max(0, ...WSKIN_MODELS.map(w => wskinPassiveBonus(w.id, SKIN_STAR_MAX).moveSpeedPct || 0))
     + Math.max(0, ...WSKIN_FX.map(w => wskinPassiveBonus(w.id, SKIN_STAR_MAX).moveSpeedPct || 0)));
// ...and the rate the bucket below actually refills at, which is deliberately
// a little faster than that.
//
// The number above is a fact about the GAME. This is a fact about the
// MEASUREMENT, and they are not the same number. The client moves for its own
// elapsed frame time and sends at 30Hz; the server can only time packet
// ARRIVALS. Any millisecond of one-way delay a packet saves relative to the
// one before it is a millisecond of refill the bucket never gets, for travel
// the client really did make. Over a long run that averages out — but the
// bucket is clamped to zero on an overdraft, so whatever surplus had
// accumulated is thrown away each time one lands, and a player at EXACTLY the
// cap (Егерь at 175 with "Быстрые ноги" maxed) has no surplus to accumulate in
// the first place. Charged against the bare cap, that player would overdraw on
// roughly every packet that happened to arrive early once anything drained the
// bucket — a teleport pad, a respawn, a floor change — which is five strikes
// inside a second and, in enforce mode, a permanent rubber-band on somebody
// playing the game correctly. That is the one false positive this design can
// actually produce, and it comes from charging a measured quantity against an
// exact one rather than from the rule being wrong.
//
// 20% is far below the smallest speedhack anyone bothers to write (the ones
// that get reported are 2x and up, and they drain a full bucket in seconds at
// either figure) and comfortably above the arrival jitter a mobile link
// produces at 30Hz.
const _MOVE_JITTER_TOLERANCE = 1.20;
const _MOVE_SPEED_CAP = _MOVE_SPEED_MAX * _MOVE_JITTER_TOLERANCE;
// How much unspent travel the bucket below may hold, in seconds of movement at
// that cap. This is the whole tolerance budget: a teleport, a respawn, a floor
// change or a lag spike that coalesces several seconds of running into one
// packet all get absorbed by it.
const _MOVE_BUCKET_S = 6;
// One overdraft is not evidence of anything — that is exactly what a teleport
// pad looks like, and players use those constantly. What separates a hack from
// a teleport is that a teleport happens ONCE and then the bucket refills,
// while sustained speeding overdraws on packet after packet. So nothing is
// reported or refused until _MOVE_STRIKES overdrafts land inside
// _MOVE_STRIKE_WINDOW_MS of each other. At 30 move packets a second a client
// running at even 1.5x speed reaches that in well under a second; five
// teleports inside three seconds is not something normal play produces (the
// pads are far apart and trigger within 26px).
// (This said "20 move packets a second". It was never 20: netSendMove's
// _MOVE_SEND_MS is 25ms and its own comment records the measurement — "at 25ms
// both 30fps and 60fps devices land on 30Hz". The conclusion is unchanged and
// the margin is bigger than it claimed, but a stale number in a comment about
// timing is exactly the kind that gets reasoned from later.)
const _MOVE_STRIKES = 5;
const _MOVE_STRIKE_WINDOW_MS = 3000;
// off      — no accounting at all.
// log      — accounts and reports, never refuses a move.
// enforce  — also refuses moves once the bucket is empty, and corrects the
//            client back to the last position the server accepted (default).
//
// The default was 'log', for a staged rollout — and staying in the first stage
// is all it ever did. Nothing in this repository sets MOVE_GUARD and neither
// does the droplet's /srv/liberty/env, so every deploy since has shipped a
// guard that measures a teleport, writes one line every thirty seconds and
// then applies the move anyway. Teleporting to anywhere on the current floor
// — onto the guild-war tower, onto the world boss, out of the arena, past a
// corridor gate — and sustained speedhacking both worked in production for the
// whole of that rollout.
//
// Flipping the default is what the rollout was for. 'log' is still one
// environment variable and a restart away, so a bad afternoon does not need a
// deploy to undo. What makes it safe to flip is _MOVE_JITTER_TOLERANCE above:
// the single false positive this design can produce was a maxed-speed Егерь
// being charged a measured distance against an exact speed, and that is now
// paid for explicitly rather than out of the player's bucket.
const _MOVE_GUARD = ['off', 'log', 'enforce'].includes(process.env.MOVE_GUARD)
  ? process.env.MOVE_GUARD : 'enforce';
// Per-player, so one player flooding the log can't hide everyone else.
const _MOVE_LOG_EVERY_MS = 30000;
const { encodeGameState, packGrid } = require('../../shared/netcodec');

// ── CHAR_DEF, looked up by a string that came off the wire ──────────────────
// Object.hasOwn, not `CHAR_DEF[type]`. This is the same class of mistake
// PREF_FIELDS and UPG_COL already spell out (server/db/repos/players.js:513
// and :617): CHAR_DEF is a plain object literal (shared/definitions.js), so it
// inherits from Object.prototype, and 'constructor', '__proto__', 'toString',
// 'valueOf' and 'hasOwnProperty' every one of them return something TRUTHY
// that is not a class definition. `Object.hasOwn(CHAR_DEF, 'constructor')` is
// false; `CHAR_DEF['constructor']` is the Object constructor. JSON.parse
// produces '__proto__' as an own key, so a client can send exactly this.
//
// Where PREF_FIELDS crashed, this went quiet, which is worse. cd.baseHP on a
// function is undefined, so maxHp/atk/def came out NaN — and NaN is
// ABSORBING and never throws. Every damage path is `Math.max(0, hp - dmg)`,
// which stays NaN, and `NaN <= 0` is FALSE, so the player simply never dies.
// Their atk is NaN too, so the first enemy they hit gets `enemy.hp = NaN` and
// becomes permanently unkillable by EVERYONE — one packet takes the world
// boss, or the guild-war tower, out of the game for the entire server.
function _charDef(type) {
  return Object.hasOwn(CHAR_DEF, type) ? CHAR_DEF[type] : null;
}

// ── the last gate before computed stats enter a live player record ──────────
// _charDef above closes the route that produced NaN. This refuses the RESULT,
// because the property that made that bug so expensive is not specific to it:
// a non-finite stat does not throw, does not log, and compares false against
// everything it is ever tested against — including the `hp <= 0` that decides
// whether a player is dead. So it is invisible until somebody reports being
// unable to die, and by then it has spread to every enemy they touched.
//
// One finite check at the point stats are ASSIGNED makes the whole class of
// bug unrepresentable, whatever future route produces it: a retired class left
// in an old save, a nullable column a migration forgot, an arithmetic change
// upstream. Refusing is logged rather than swallowed — a stat write that
// silently does nothing is the same kind of invisible.
const _STAT_KEYS = ['atk', 'def', 'maxHp', 'critChance', 'critPower'];
function _statsFinite(s, who, where) {
  for (const k of _STAT_KEYS) {
    if (!Number.isFinite(s[k])) {
      console.warn(`[stats] ${where}: refusing ${k}=${s[k]} for ${who} — a non-finite stat ` +
        'is absorbing (NaN hp never satisfies hp<=0), so this would make the player ' +
        'immortal and every enemy they hit unkillable');
      return false;
    }
  }
  return true;
}

// Replicates client recompute() formula — single source of truth for server
// stats. Must stay step-for-step identical to recompute() (js/player.js) for
// every PERMANENT stat source: base + upgrades + equipment (including its
// enhancement) + passive skills. Temporary buffs (potions, skill buffs) are
// deliberately left out — those are exactly what the *_BUFF_HEADROOM ceilings
// below leave room for on top of this value.
//
// The per-point upgrade values are the ones UPGRADE_DEF advertises in the
// upgrade UI (js/definitions.js): +1 ATK, +1 DEF, +10 MaxHP, +1% crit chance,
// +3% crit power. This function used to carry its own, much larger numbers
// (×3 ATK, ×2 DEF, ×25 HP, +2.5%/+15% crit) and to ignore both item
// enhancement and passives entirely, so the server's idea of a player never
// matched the character sheet the player was looking at. For atk/def/maxHp
// that only skewed the anti-cheat ceiling, but updatePlayerStats() ASSIGNS
// crit from here rather than capping it, so the wrong crit numbers were the
// ones actually rolled in combat — a crit landed for a different multiplier
// than the sheet showed, and "Кровавая ярость" (+4% crit power per level) did
// nothing at all because passives never reached the server.
// clanAtkBonusPct is the caller's clan's current % atk bonus (shared/
// definitions.js's clanAtkBonusPct(level), already resolved by server/
// index.js since Room.js has no access to clan state) — recompute()
// (js/player.js) applies the identical multiplier, and it was missing here
// entirely until now: setPlayerChar and updatePlayerStats both
// route through this function, so every one of them silently dropped a
// clan's attack bonus, and setPlayerChar in particular re-runs on every
// selectChar — including the one a reconnect (background tab, brief network
// drop) sends automatically — resetting a clan member's combat atk back
// down until their own client happened to recompute() again for an
// unrelated reason. That's what made the same hit against the same monster
// swing between two different numbers depending on whether a reconnect had
// just clobbered it.
function computeStats(sd, cd, type, clanAtkBonusPct) {
  const u = sd.upgrades || {};
  let a = (sd.baseAtk   ?? cd.baseAtk) + (u.atk || 0) * UPGRADE_STEP.atk;
  let d = (sd.baseDef   ?? cd.baseDef) + (u.def || 0) * UPGRADE_STEP.def;
  let h = (sd.baseMaxHp ?? cd.baseHP)  + (u.hp  || 0) * UPGRADE_STEP.hp;
  let hpPct = 0, extraCrit = 0, extraAS = 0;
  Object.values(sd.equipment || {}).forEach(it => {
    if (!it) return;
    // Enhancement (+N) is part of an item's real stats — see _canonSavedItem
    // (server/index.js), which validates and preserves `enhance` on the way in.
    const eb = enhanceBonus(it, it.enhance || 0);
    a     += (it.atk || 0) + (eb.atk || 0);
    d     += (it.def || 0) + (eb.def || 0);
    h     += (it.hp  || 0) + (eb.hp  || 0);
    hpPct += it.hpPct || 0;
    if (it.critChance) extraCrit += it.critChance;
    if (it.atkSpeed)   extraAS   += it.atkSpeed;
  });
  // Passive skills (shared/definitions.js). passiveBonusTotal clamps every
  // level to PASSIVE_MAX_LEVEL and only reads known passive ids, so a client
  // can't inflate these by sending junk in savedData.passiveLevels.
  const pt = passiveBonusTotal(sd.passiveLevels, type || sd.type);
  hpPct += pt.hpPct;
  h = Math.floor(h * (1 + hpPct));
  a = Math.floor(a * (1 + pt.atkPct));
  d = Math.floor(d * (1 + pt.defPct));
  // Same multiplier recompute() applies via getClanBonus() — after passives,
  // like there.
  if (clanAtkBonusPct > 0) a = Math.floor(a * (1 + clanAtkBonusPct / 100));
  extraAS += (cd.atkSpeed || 0) * pt.atkSpeedPct;
  const lvl = (sd.lvl || 1) - 1;
  return {
    atk: a,
    def: d,
    maxHp: h,
    critChance: Math.min(0.80, 0.05 + lvl * 0.004 + upgLvlCapped('critChance', u.critChance) * UPGRADE_STEP.critChance + extraCrit),
    critPower:  1.5 + lvl * 0.015 + upgLvlCapped('critPower', u.critPower) * UPGRADE_STEP.critPower + pt.critPowerFlat,
    // Permanent-only — mirrors recompute() (js/player.js) minus its buff/skill
    // timer terms, same as every other field here (see the file header note).
    atkSpeed: (cd.atkSpeed || 0) * (1 + lvl * 0.015) + upgLvlCapped('atkSpeed', u.atkSpeed) * UPGRADE_STEP.atkSpeed + extraAS,
    hpRegen:  lvl * 0.02 + (u.hpRegen || 0) * UPGRADE_STEP.hpRegen + pt.hpRegenFlat,
    // Прибавка к запасу CP от улучшения «ЦП» — см. _maxCpOf.
    cpFlat:   (u.cp || 0) * UPGRADE_STEP.cp,
  };
}

// ── урон игрока по игроку ──────────────────────────────────────────────────
// PvP считал урон так же, как по мобам: атака минус защита. У мобов защита
// растёт медленно (monsterDEFAtLevel) и вычитание работает, а у игроков
// защита того же порядка, что и атака, — и разность уходила в ноль: танк под
// своим щитом (DEF ×1.8) получал от обычного удара ровно 1, и всё решали
// бафы защиты, а не бой.
//
// Здесь защита — доля, а не вычитаемое: удар режется в atk/(atk+def) раз.
// Без защиты — полный урон, при защите, равной атаке, — половина, и никакая
// защита не доводит удар до нуля. Формула не зависит от масштаба, поэтому
// одинаково ведёт себя на 20-м и на 120-м уровне. Множитель навыка
// применяется к удару, а в долю входит «голая» атака — иначе навык ×3 ещё и
// пробивал бы защиту втрое лучше.
//
// lvlMult — pvpDamageMult (shared/definitions.js): держит длину дуэли
// примерно одинаковой на всех уровнях.
function _pvpBase(atk, def, mult, lvlMult = 1) {
  atk = Math.max(0, Number(atk) || 0);
  def = Math.max(0, Number(def) || 0);
  const share = atk + def > 0 ? atk / (atk + def) : 1;
  return Math.max(1, Math.round(atk * (mult || 1) * share * lvlMult) + Math.floor(Math.random() * 7) - 3);
}

function _critDmg(base, critChance, critPower) {
  const isCrit = Math.random() < (critChance || 0);
  // ── единственная воронка урона, и единственное место, где его округляют ──
  // Критическая ветка округляла и раньше, обычная возвращала base как есть — а
  // base ДРОБНЫЙ: _atkOf/_defOf множат целые atk/def на дробные множители
  // бафов. Отсюда «401.5999999999997» над мобом.
  //
  // Здесь, а не у клиента: это же число вычитается из hp моба, кормит
  // вампиризм и копится в тотале Кровавой Башни. Округлить на показе значило
  // бы оставить дробным всё остальное.
  //
  // Не меньше единицы: полностью поглощённый бронёй удар — это «промах без
  // промаха», которого в игре нет.
  const dmg = isCrit ? Math.floor(base * (critPower || 1.5)) : Math.floor(base);
  return { dmg: Math.max(1, dmg), isCrit };
}

// How far above the server's own computed "true" stats (from validated
// equipment/upgrades/level, see computeStats) a statsUpdate push is allowed
// to land. Everything permanent — items, upgrades, level, passives, the clan
// ATK perk — is already inside trueBase, so these only have to cover the
// TEMPORARY buffs the server cannot see, and each one is a ceiling a forged
// packet gets to sit at for free. So they are derived per stat from what can
// actually stack in recompute() (js/player.js) rather than shared:
//
//   ATK  ×1.20 buff potion  ×1.20 battleCry/Гнев мертвеца        = 1.44
//   DEF  ×1.80 guard (Танк) ×1.50 faithShield from a party mate  = 2.70
//        (Барьер is ×1.50 too but belongs to another class, so it stacks
//         with faithShield, not with guard — 2.25, under the same bound)
//   HP   ×1.10 buff potion                                        = 1.10
//
// One blanket ×3 / ×1.5 covered all of that, which meant a single console
// `socket.emit('statsUpdate', { atk: 1e6, maxHp: 1e9 })` parked the sender at
// triple ATK and +50% HP permanently, with no buff running and nothing to
// expire — the clamp was doing its job and the job was too generous. The
// margins below are ~5% over the real maxima, enough to absorb the client's
// own Math.floor rounding at each step without leaving room worth forging.
//
// (The earlier bug this replaced was worse still: the cap ratcheted off the
// client's OWN prior value, so repeated calls walked it up to 9999.)
// The three ceilings that used to stand here are gone along with the message
// they bounded. 'statsUpdate' was DELETED rather than validated — the server
// computes every stat itself now (repos/stats.js, and computeStats below), so
// there is no client-sent atk/def/maxHp left to cap. A clamp on an event that
// cannot be sent is not a defence; it is a comment that fails lint.
//
// Written down rather than dropped in silence because the only thing still
// reading those three names was a legacy detector that lifted their VALUES out
// of this file as text — so it went on passing while the protection it
// described did nothing at all. If a client-authored stat ever returns, the
// margins were about 5% over the real buff maxima listed above.
// Здесь стоял MAX_HP_REGEN_PER_SEC — потолок, с которым syncPlayerHp принимал
// прибавку здоровья ОТ КЛИЕНТА. Ни функции, ни её вызова больше нет: здоровье
// считает сервер целиком (_regenTick, _vampGain, healPlayer, setPlayerHp), и
// принимать чужое число, пусть и с ограничением скорости, ему незачем.
// Как часто комната поправляет собственное HP игрока у него на экране. Клиент
// предсказывает ту же кривую теми же коэффициентами (js/player.js recompute →
// js/game.js), так что это поправка на дрейф, а не источник HP: раз в секунду
// хватает, чтобы расхождение не успевало вырасти до заметного, и это один
// маленький пакет в секунду на игрока — и только пока он ранен.
const HP_SYNC_EVERY_MS = 1000;

// Недобитые CP уходящего игрока — по telegramId, на весь процесс (переход на
// другой этаж — это другая комната). Без этого выход и вход посреди боя
// возвращал полный запас. Запись живёт, пока запас не восстановился бы сам.
const _cpCarry = new Map();
const CP_CARRY_TTL_MS = CP_REGEN_DELAY_MS + Math.ceil(1000 / CP_REGEN_PCT_PER_SEC);
// См. Room._attackAllowed.
//
// Сколько ударов может накопиться за паузу. Это ЕДИНСТВЕННОЕ послабление, и
// оно про доставку, а не про скорость: длинная пробежка или свёрнутая на
// секунду вкладка не должны стоить игроку урона, а долгосрочный темп ведро
// держит ровно на скорости атаки.
const ATTACK_BURST_MAX = 3;
// Пока setPlayerStats не отработал, скорость атаки неизвестна — берётся
// медленнейший класс, чтобы окно не оказалось шире реального.
const ATTACK_RATE_FALLBACK = 1.2;
// Как долго после нажатия «Возродиться» сервер не переобъявляет смерть — см.
// _respawnAt в updatePlayerPos. Длиннее, чем транзакция обработчика respawn
// (несколько обращений к базе плюс gameStart), и короче, чем терпение игрока,
// чей клиент смерть проспал: не дождавшись возрождения, объявление вернётся.
const RESPAWN_ANNOUNCE_GRACE_MS = 3000;
// SKILL_CD_MS (one 400ms floor shared by every slot) and SKILL_BURST_MS (a
// 150ms "same cast" window) used to sit here. Both are replaced by the
// per-slot _skillCastGate: the real cooldown of the slot, and a cast window
// long enough for multi-hit chains and projectiles in flight. An AOE cast
// still lands on every target it touches — each target is counted apart.
// How long after a cast's first hit its remaining hits may still land: the
// runefighter's 3-5 hit chain (120ms apart) and projectiles in flight (life
// 1.5-2s). A hit inside the window, on a target this cast has not yet hit
// its allowed number of times, belongs to the same cast; anything else is a
// new cast and is judged against the slot's own cooldown (_skillCastGate).
const SKILL_CAST_WINDOW_MS = 2000;
// Upper bound on how many enemies one crowd-control packet may name (see
// applySkillEffectMany).
const MAX_CC_TARGETS = 64;
// How many enemies ONE primary swing's "Безумие" splash may reach (see
// attackEnemy). The skill fires one splash packet per enemy standing within
// 90px of the enemy the swing itself hit (the melee branch of js/player.js),
// so the honest ceiling is "how many monster bodies fit inside a 90px circle"
// — a handful, even in Элитная фарм-зона where they spawn in packs of four.
// 16 is far above anything the radius can actually hold and still bounds what
// a single swing is worth. It is a bound on DISTINCT enemies: attackEnemy also
// refuses a second splash on an enemy this swing already splashed, so 16 can
// never become 16 half-hits stacked on one monster.
const MAX_SPLASH_PER_SWING = 16;
// How far a crowd-control effect may reach. A little more generous than the
// 350 a basic hit gets, because several skills are area effects centred away
// from the caster — but bounded, which it was not at all.
const CC_REACH = 460;
// skillAttackEnemy/pvpSkillAttack checked a flat 600 for every skill,
// regardless of class — a melee class (real atkRange 56-58) could skill-hit
// something over 10x further away than its actual reach. Slack beyond
// CHAR_DEF[cls].atkRange for the true single-target skills (see
// _isRangedSingleTargetSkill below): covers the few frames of travel
// between the client picking nearestEnemy() and this packet landing, same
// purpose as the +enemy.size term attackEnemy's own floor already adds.
const SKILL_RANGE_SLACK = 60;
// Which (class, slot) pairs are "true" single-target-at-range skills: the
// caster stays put and hits whatever nearestEnemy()/the locked PvP target
// resolved to (js/player.js useSkill) — exactly the "attack from any
// distance" case, since nothing bounded it to the caster's own attack range
// the way a basic hit is (loosely) bounded by ATTACK_RATE_FALLBACK's 350.
// Every other skill is either untargeted (a self buff/heal), already
// self-bounded by its own AOE/cone radius that js/player.js checks before
// ever emitting a hit (_skillAOEMult/_skillDirMult — see the SKILL_BURST_MS
// comment above, both radii well under 600), or a dash/leap that is
// SUPPOSED to reach past melee range — that is the entire point of a gap
// closer, and capping the target pick at atkRange would make it uncastable
// on anything not already in melee reach. advActive is read off the
// player's own server-tracked skill state (_advSlotActive), never trusted
// from the packet, so a class can't lie its way into the looser branch.
function _isRangedSingleTargetSkill(cls, key, advActive) {
  if (key === 'Q' && (cls === 'lev' || cls === 'runefighter' || cls === 'assassin')) return true;
  // Warlock base W ("Оковы тьмы") never calls netSkillAttack for PvE at all
  // (see useSkill) — a 'W' skillAttack from a warlock is always the adv
  // variant ("Колючие оковы"), so this doesn't even need the advActive check.
  if (key === 'W' && cls === 'warlock') return true;
  // Ranger base W ("Комбо-выстрел") is the directional 3-arrow cone
  // instead (_skillDirMult, radius 240) — only the adv variant ("Остриё")
  // is the plain single-target hit this branch is meant for.
  if (key === 'W' && cls === 'ranger' && advActive) return true;
  return false;
}

const TICK_MS   = 25;              // 40 ticks/sec — halves avg broadcast wait vs 50ms
const LEASH_R2  = 420 * 420;      // max distance from spawn before leash triggers
// Бродят у спавна и возвращаются домой пешком (_roams) — монстры коридоров.
const ROAM_ARMS = new Set(['left', 'top', 'bottom', 'right']);
const WANDER_R = 70;
// Насколько далеко видно других игроков.
//
// Здесь стояло 600 с комментарием «экран примерно 700px шириной, 600 покрывает
// с запасом». Это верно для узкого телефона и неверно для всего остального:
// ZOOM = 0.75 (js/constants.js), значит в кадр помещается W/0.75 пикселей мира
// — на широком экране в 900 точек это 1200px, то есть ±600 по горизонтали от
// центра. Игрок у края экрана оказывался ровно НА границе радиуса и мигал,
// появляясь и пропадая от каждого шага: «герои то пропадали, то появлялись».
//
// 900 — столько же, сколько у мобов (ENEMY_AOI_R), и это покрывает половину
// диагонали самого широкого разумного кадра с запасом. Площадь растёт в 2.25
// раза, но считать больше не стало: PLAYER_CAP (100) ограничивает, сколько
// уедет в пакете, дельта-кодирование делает неподвижного дальнего игрока
// почти бесплатным, а у тика пятикратный запас (4.3мс из 25 при 70 онлайн).
const PLAYER_AOI_R2 = 900 * 900;
// Party rewards (shared XP/gold, the healer's party heal) only reach members
// who are actually there for the fight. Set a little wider than PLAYER_AOI_R2
// so someone right at the edge of the screen — visible, but whose exact
// position the client and server may disagree on by a few frames of movement
// — still counts, instead of flickering in and out of the share.
// Equipped pet id out of a save blob, or null. Pets live in the normal
// equipment map (slot 'pet'), so this is just a guarded lookup.
function _petIdOf(sd) {
  return (sd && sd.equipment && sd.equipment.pet && sd.equipment.pet.id) || null;
}

const PARTY_SHARE_R = 700;
const PARTY_SHARE_R2 = PARTY_SHARE_R * PARTY_SHARE_R;
// At most this many other players per packet. Bounds the N² blowup when
// hundreds of players stack in one spot.
//
// Raised from 20: a 600px AOI in a busy hub holds far more than 20, and the
// ones past the cap were not merely "not drawn" — they dropped out of the
// stream entirely, and the nearest-20 set churned as people milled about, so
// a player near the boundary flickered in and out. Every time they came back
// their snapshot buffer was stale, which the client can only render as a jump.
// That is a stutter no amount of client-side smoothing can fix, because the
// data genuinely is not being sent.
//
// The cost is real, and it was measured rather than estimated — dev/roombench
// with 200 players stacked in the hub, which is the worst case this bound
// exists for at all:
//
//     cap    tick p50   tick p99   per player
//      20      2.5ms      4.4ms      8 KB/s
//      40      4.2ms      7.1ms     15 KB/s
//      60      5.5ms      8.4ms     22 KB/s
//     100      8.2ms     11.1ms     37 KB/s
//
// CPU is the lesser half: 11ms p99 still fits the 25ms tick budget, though the
// headroom drops from ~5.6x to ~2.2x. Bandwidth is the half to watch — 37 KB/s
// of player positions on a phone is both a data-plan cost and, on a weak link,
// a cause of the very jitter the client-side work here is fixing.
//
// It is an UPPER bound, not a typical case: the AOI test runs first, so
// ordinary play (a handful of people in a corridor) is completely unaffected
// and pays none of this. Only a genuine crowd in one spot reaches it. If the
// hub does turn out to sustain crowds this size, 40-60 is where the curve is
// still cheap — the numbers above are the whole basis for that call.
const PLAYER_CAP = 100;
// Every N casts, a player's nearby-player SET is rediscovered by walking the
// grid cells around them; every cast in between reuses whatever it found
// last time (still re-checking death/instance/distance live — see the scan
// site's own comment for why that keeps it safe). That grid walk, not the
// capped-and-bounded insertion after it, is what profiling measured as the
// dominant cost of a crowded tick (see PLAYER_CAP's own comment) — it is
// O(how many other players are within range), so a genuine crowd on one
// spot (a popular boss, Кровавая Башня's shared boss room once several
// dozen have converged) makes every one of them pay it every cast, which is
// O(n²) in local density. Staggering by PLAYER_CAND_REFRESH_CASTS cuts that
// by roughly this factor at the cost of a newcomer taking up to this many
// casts (~this × 50ms) longer to appear to someone already nearby — the
// same order of staleness EKNOWN_FORGET_CASTS already tolerates on the way
// OUT of range, just applied to the way in.
const PLAYER_CAND_REFRESH_CASTS = 4;
// Радиус видимости игроков на этаже гильдийской войны — см. _playerAoiR2.
const GW_PLAYER_AOI_R2 = 1400 * 1400;
// Every N casts a PLAYER entry goes out full even if the recipient "knows"
// it — self-heals any client/server known-state divergence within ~2s.
// Players are AOI-limited and capped at PLAYER_CAP, so this stays cheap.
const FULL_REFRESH_TICKS = 80;
// Cap on one resync request, so a malformed or hostile client can't ask the
// server to encode the whole world on demand.
const ENEMY_RESYNC_MAX = 40;

// Radius for purely visual combat fan-out (projectiles, AOE rings, the CC
// flash on a monster) — see nearbyPlayerIds and its callers in server/index.js.
// Wider than PLAYER_AOI_R2 because a projectile outlives the frame it was
// fired in: the fastest one travels ~400px/s for 1.8s, so a shot aimed away
// from the shooter can end up well past the radius the shooter themselves is
// streamed within. Everything beyond this is unreachable on screen anyway —
// the client is never told the shooter exists, so a projectile arriving from
// there would be a bolt out of empty space.
const VISUAL_FANOUT_R = 1000;
const VISUAL_FANOUT_R2 = VISUAL_FANOUT_R * VISUAL_FANOUT_R;
// Upper bound on recipients of one visual, for the case the radius can't
// bound on its own: a hundred players standing on the same hub tile are all
// legitimately "in range" of each other. See nearbyPlayerIds.
const VISUAL_FANOUT_CAP = 24;

// Ceiling on one player's pending combat visuals between two casts. Only
// reachable when their casts are being dropped for backpressure while a fight
// rages next to them — in which case the oldest few are the ones worth having.
const VISUAL_QUEUE_MAX = 48;

// A player receiving nothing at all still gets one packet this often, purely
// so their clock offset (js/network.js's netClockNow estimate) keeps tracking
// the server. At 20 casts/s this is once a second.
const IDLE_HEARTBEAT_CASTS = 20;

// ── Страх (Fear) tuning ──────────────────────────────────────────────────────
// FEAR_MAX_WAVE (the last wave's level) is shared with server/index.js for the
// UI's wave counter (shared/definitions.js); these two are only ever read
// inside fearSpawnWave below, so they stay local.
const FEAR_WAVE_MOBS = 20;  // monsters per wave
const FEAR_XP_MULT   = 10;  // XP multiplier for every Fear-event kill
// How long a disconnected entrant's hall is held open before it's actually
// released — see _fearGraceStart/_fearGraceClaim below and the matching
// FEAR_RECONNECT_GRACE_MS in server/index.js (kept in sync by comment, not by
// import, since Room.js has no reason to depend on that file).
//
// This used to say "comfortably past js/network.js's own ~2s reconnect
// watchdog" at 15000ms — that watchdog (_PONG_SILENCE_MS) is 8000ms now, and
// a real reconnect still has to re-handshake the transport and round-trip
// loginTelegramWebApp through the DB on top of that wait, on the same flaky
// link that dropped in the first place. 15s left as little as ~7s for all of
// that, so ordinary reconnects — not just the same-tick socket-id swap —
// missed the window more often than not: the hall released for real, its
// monsters purged, and the returning player's next enemy snapshot came back
// empty. Raised well past the watchdog's own 8s floor; a genuinely abandoned
// hall still frees itself, just a bit later.
const FEAR_RECONNECT_GRACE_MS = 45000;
// A wave spawns in a ring this far from the entry point (px) — see
// fearSpawnWave. Kept well inside _closestTargetFor's own search radius
// (max(aggroR*2.2, 300), aggroR tops out at 230 so that's ~506px) so every
// monster in the wave is guaranteed to find the player on its first AI tick,
// and inside the FEAR_ROOM=12 room's own walls (dungeon.js) with a tile of
// margin to spare (half-width 240px, minus the 1-tile border ≈ 200px).
//
// The floor (140) matters as much as the ceiling: the tick loop only ever
// moves an aggro'd enemy while closestD > e.size + 14 (~30-46px depending on
// species/level) — spawning any closer than that leaves it already standing
// in melee range on frame one, with nothing to visibly walk across, which is
// exactly what read as "they're just standing there" once the room shrank.
// Starting the whole ring past that threshold means every monster in the
// wave visibly closes real distance before the first swing lands.
const FEAR_SPAWN_RING_MIN = 140;
const FEAR_SPAWN_RING_MAX = 190;
// Aggro radius for a Fear wave — see the comment at the spawn site. Sized so
// aggroR * 2.2 (the de-aggro/leash and target-search threshold) clears the
// room's own diagonal (12 tiles ≈ 679px) with room to spare.
const FEAR_AGGRO_R = 500;
// Species/stat lookup by eid, built once — same table server/game/dungeon.js
// builds locally for the open world's own spawns (`_enemyByEid` there), needed
// here too since Fear's waves are spawned at runtime instead of at world-gen.
const _FEAR_ENEMY_BY_EID = new Map(ENEMY_DEF.map(e => [e.eid, e]));

// ── "Опробовать персонажа" (character trial) tuning ────────────────────────
// A fixed, static batch — no waves, no escalation — so a player can sit in
// one spot and try every skill in a kit without the pack thinning out from
// under them the way a Fear wave would. TRIAL_MOB_LEVEL is the level named
// in the feature request; TRIAL_HP_MULT keeps a monster standing through a
// full rotation of skills instead of dying to the first hit, since the point
// is repeated testing, not a kill.
const TRIAL_MOB_LEVEL = 1;
const TRIAL_MOB_COUNT = 10;
const TRIAL_HP_MULT = 15;
const TRIAL_SPAWN_RING_MIN = 120;
const TRIAL_SPAWN_RING_MAX = 320;

// ── Сотрудничество (Coop) tuning ────────────────────────────────────────────
// COOP_STAGE_LEVELS/COOP_BOSS_LEVEL live in shared/definitions.js — the
// client needs the level list too (for its own stage preview), same reason
// FARM_SPECIES etc. live there rather than here. COOP_STAGE_LEVELS.length is
// the number of stages (8) — read wherever the stage count matters instead
// of a separate constant, so the two can never drift apart. Monsters use
// the SAME standard aggro rule the open world and Кровавая Башня's own
// corridors do (aggro:false, normal aggroR) rather than Fear's pre-aggroed
// wide-leash wave — "не стоят в ряд ... монстры в разброс" only asked for a
// spatial change (scattered across a wider room instead of packed single-
// file), not a behavioural one.
const COOP_MOBS_PER_STAGE = 40;

// Enemy interest management. ENEMY_AOI_R (shared/definitions.js — the client
// prunes against the same number) is the radius each player is streamed
// enemies within; the grid cell is sized to match it so the per-player query
// only ever touches a 2x2..3x3 block of cells.
const ENEMY_AOI_R2 = ENEMY_AOI_R * ENEMY_AOI_R;
// Насколько далеко клиент ЕЩЁ держит моба у себя (см. прополку в
// js/network.js: ENEMY_AOI_R + 600). Всё, что внутри этого круга, обязано
// узнать о смерти — сколько бы сервер ни успел «забыть».
const CORPSE_FANOUT_R2 = (ENEMY_AOI_R + 600) * (ENEMY_AOI_R + 600);

// ── насколько «не у замка» и «не в лицо» ───────────────────────────────────
// Случайная точка входа в замок гильдий держится подальше от трёх вещей:
// самого замка (иначе смысл случайности теряется), уже стоящего игрока
// («один тіп крисить і вбиває» — вот про это) и пада возврата, который
// срабатывает вблизи и утащил бы вошедшего обратно в хаб.
const RETURN_PAD_CLEAR      = 4 * TILE;   // 160px

// Сколько держится предохранитель входа и насколько далеко от точки
// постановки клиенту позволено объявиться, пока он держится. Полкилометра
// — это заведомо больше любого честного шага и заведомо меньше расстояния
// до чужой комнаты.
const ENTRY_GUARD_MS = 8000;
const ENTRY_DRIFT_R2 = 500 * 500;
// Сколько отказов подряд предохранитель делает, прежде чем сдаться. Пять —
// это примерно одна шестая секунды при клиентских тридцати пакетах: столько
// нужно, чтобы отсечь пакеты с прежнего этажа, и мало, чтобы это заметил
// человек. Держать дольше значит спорить с клиентом, а спор на экране
// выглядит как фриз.
const ENTRY_MAX_DROPS = 5;

// Сколько тело убитого игрока остаётся в потоке. Ровно на анимацию падения:
// раньше труп не убирался вовсе и стоял на чужих экранах до перерождения.
const PLAYER_CORPSE_MS = 1500;
const ENEMY_GRID_CELL = ENEMY_AOI_R;
// Players get the same treatment as enemies, and for two callers: the AOI
// candidate scan (which was a nested players.forEach, O(N²) per cast) and the
// enemy AI's closest-target search (which scanned every player, per enemy).
// Bucketing into PLAYER_AOI_R-sized cells means each query only looks at the
// block of cells that can possibly contain someone in range.
//
// Sized to PLAYER_AOI_R so the broadcast query walks exactly 3x3 cells. The AI
// search uses a per-enemy radius and walks however many cells that covers.
const PLAYER_GRID_CELL = 600;
// Shared by both spatial grids. Cell keys are Math.floor(coord / cell) which
// can go negative near the world origin, so the multiplier has to be big
// enough that no two distinct (cx, cy) pairs collide — the world is ~1000
// tiles across, so ±50000 of headroom on each axis is ample.
const GRID_KEY_STRIDE = 100000;
function _gridKey(cx, cy) { return cx * GRID_KEY_STRIDE + cy; }
// How long (in casts, which run every other tick — so ~150ms) an enemy may be
// out of a player's range before the server forgets having told them about
// it. Small on purpose: see the ordering requirement in _collectEnemiesFor.
const EKNOWN_FORGET_CASTS = 6;
// Map-panel dot refresh, in ticks (40/s) — 1Hz. Only sent to players with the
// panel open; see _broadcastMapBlips.
const MAP_BLIP_EVERY = 40;
// Every N casts an enemy is re-sent in full even if this player's copy looks
// current, staggered per enemy so it costs a handful of entries per cast
// rather than a world-wide sweep. Purely a self-heal: it puts an authoritative
// position, hp and aggro flag back in front of a client whose own copy has
// drifted for any reason. Dropping it (when enemies moved to per-player
// streaming) is what let a client-invented aggro survive indefinitely instead
// of correcting itself within a minute.
const ENEMY_REFRESH_CASTS = 1200; // 20 casts/s -> once a minute
// ── how long a lost packet may go unnoticed ────────────────────────────────
// _eKnown is written at ENCODE time (see _pushEnemyEntry) and the cast goes
// out with volatile.emit, which drops rather than queues when a socket is
// backed up. So the server can believe a player has state they never received
// — and then the suppression test below, which is otherwise exactly right,
// keeps quiet about it.
//
// Everything that changes continuously repairs itself: the next position
// delta carries it. What does not is a ONE-SHOT transition — an enemy losing
// aggro, teleporting back to its spawn on the leash, respawning. Each of
// those produces exactly one packet, and if that packet is the one that got
// dropped, the client keeps a ghost standing where the fight was, with aggro
// stuck on, unhittable (the server measures range from the real position) —
// until ENEMY_REFRESH_CASTS came round. Sixty seconds.
//
// So an enemy nobody has SENT anything about for this long gets a slim delta
// regardless of whether anything changed. In raw castId units, which advance
// two per cast. ~2s, staggered by handle so they do not all land together.
// Costs about half an entry per cast: a slim delta is eight bytes.
const ENEMY_RESTATE_TICKS = 80;

// The complete record for one enemy — every field the client needs to render
// and fight it. Shared by the tick's periodic refresh and the on-demand
// resync so the two can never describe an enemy differently.
function _fullEnemyEntry(e) {
  return {
    id: e.id, idx: e._idx, eid: e.eid, x: e.x, y: e.y, hp: e.hp, maxHp: e.maxHp,
    name: e.name, color: e.color, size: e.size, isBoss: e.isBoss, elite: !!(e.elite || e.snowman || e.spotElite), aggro: e.aggro,
    aggroR: e.aggroR, spd: e.spd, rlvl: e.rlvl || 0,
    atkAnimTimer: e._atkPulse ? e.atkAnimTimer : 0,
  };
}
// Each enemy only re-runs its full closest-eligible-player scan (O(players))
// once every this many ticks (staggered by enemy index, see _tick()) instead
// of every tick — O(enemies × players) exceeded the 25ms tick budget at
// ~200 concurrent players once enemy count doubled (ROOM_CHAIN_LEN 3->6).
// Movement/attack still use a freshly recomputed distance to the (possibly
// cached) target every tick, so this only throttles how often "who's
// closest" is re-decided — at 4 ticks (~10Hz) that's a ≤75ms-stale target
// choice, imperceptible in play.
const AI_TARGET_SEARCH_EVERY = 4;

// Per-arm boss respawn: random 1-2h, not a flat 3600s — otherwise every
// boss on the map ticks back in at exactly the same offset from whatever
// moment killed/reset them, which reads as suspiciously mechanical over a
// full day of restarts/kills.
const BOSS_RESPAWN_MIN_S = 60 * 60;
const BOSS_RESPAWN_MAX_S = 2 * 60 * 60;
function _bossRespawnSecs() {
  return BOSS_RESPAWN_MIN_S + Math.random() * (BOSS_RESPAWN_MAX_S - BOSS_RESPAWN_MIN_S);
}
// Срок возрождения конкретного босса, абсолютный (мс). Владыка Подземелья
// (dungeonBoss, generateDungeonHub) — раз в сутки в случайное время
// (dungeonBossNextSpawnAt, shared/definitions.js); остальные — через 1-2 часа.
function _bossRespawnAtFor(e, now = Date.now()) {
  if (e && e.dungeonBoss) return dungeonBossNextSpawnAt(now);
  // Император LIBERTY (Трон, generateThrone) — раз в неделю.
  if (e && e.epicBoss) return throneEpicNextSpawnAt(now);
  return now + _bossRespawnSecs() * 1000;
}

class Room {
  // bossState: { [arm]: respawnAtMs } — this floor's persisted per-arm boss
  // deadlines (server/index.js loads BossState from Mongo before creating
  // any Room). onBossDeath(arm, respawnAtMs) is called every time a per-arm
  // boss actually dies, so index.js can persist the new deadline the same
  // way — see attackEnemy/skillAttackEnemy below, the only two places a
  // per-arm boss's hp reaches 0.
  constructor(floor, io, bossState = {}, onBossDeath = null) {
    this.floor = floor;
    this.io = io;
    this._onBossDeath = onBossDeath;
    this.players = new Map();
    const entry = floorEntry(floor);
    if (!entry) throw new Error(`No floor registry entry for floor ${floor}`);
    this._dungeon = entry.generate();
    this._gridPacked = packGrid(this._dungeon.grid, this._dungeon.w, this._dungeon.h);
    // Which arms currently have >=1 player, recomputed once per tick (see
    // _tick's players.forEach) — lets the enemy AI and grid-rebuild loops
    // skip regular arm enemies nobody is there to see, same idea as the
    // existing race10-idle skip below. armBounds no longer exists on any
    // floor's dungeon now that each arm is its own floor/Room — see the
    // guarded callers below — kept only so this doesn't need ripping out yet.
    this._armBounds = this._dungeon.armBounds;
    this._armPresent = new Set();
    // The single arm this floor's regular enemies belong to (or null, e.g.
    // on the hub floor) — see _broadcastMapBlips, which used to derive this
    // per-player from a Y-band lookup across all 4 arms sharing one grid.
    this._soleArm = ARM_NAMES.find(a => this._dungeon.enemies.some(e => e.arm === a))
      || (this._dungeon.enemies.find(e => e.arm && !e.isBoss) || {}).arm
      || null;
    const _now = Date.now();
    this.enemies = this._dungeon.enemies.map(e => {
      if (!e.isBoss) {
        return { ...e, hp: e.maxHp, aggro: false, atkTimer: 1 + Math.random(),
          hurtTimer: 0, atkAnimTimer: 0, _sx: e.x, _sy: e.y, _shp: e.maxHp };
      }
      const savedAt = bossState[e.arm];
      // Three cases for a per-arm boss at startup:
      //  - a persisted deadline still in the future: stay dead, and resume
      //    the real remaining cooldown rather than losing it to the restart.
      //  - a deadline already in the past: the cooldown ran out while the
      //    server was down, so it's alive again now.
      //  - no record at all: this boss has never been killed, so it's alive.
      //    (Before deadlines were persisted, this case had to assume the
      //    worst and start every boss dead on a fresh timer, or a restart
      //    would respawn one that had just been killed. Now that a kill
      //    always leaves a record, a missing one is unambiguous — and
      //    assuming death here was killing bosses nobody had touched, every
      //    restart, for up to two hours at a time.)
      const dead = savedAt != null && savedAt > _now;
      const hp = dead ? 0 : e.maxHp;
      const respawnTimer = dead ? (savedAt - _now) / 1000 : undefined;
      return {
        ...e, hp, aggro: false, atkTimer: 1 + Math.random(), hurtTimer: 0, atkAnimTimer: 0,
        _sx: e.x, _sy: e.y, _shp: hp,
        ...(respawnTimer !== undefined ? { respawnTimer, _respawnAt: savedAt } : {}),
      };
    });
    // Элитные на спотах — бросок для каждого монстра спота при старте.
    this.enemies.forEach(e => { if (e.hp > 0) this._rollSpotElite(e); });
    // O(1) enemy lookup for attack handler
    this._enemyMap = new Map(this.enemies.map(e => [e.id, e]));
    // Reusable buffers — avoids array allocation every tick
    this._nearPlayersBuf = [];
    this._nearEnemiesBuf = [];
    this._candBuf = [];
    // Spatial index over alive non-boss enemies, rebuilt every tick, so the
    // per-player interest query in _collectEnemiesFor doesn't have to walk
    // the whole enemy list. Bosses sit in _bossBuf instead — they're sent to
    // everyone regardless of distance.
    this._enemyGrid = new Map();
    this._bossBuf = [];
    // Which race10 lanes still have a racer who could still fight through
    // them — see raceDeploy/raceReleaseLane and the race10 skip in _tick().
    // A lane an entrant was eliminated out of keeps every un-killed monster
    // in it "alive" for the rest of the race (up to RACE10_MAX_MS — 15
    // minutes) with nobody left who could ever reach them again; ticking
    // their AI for that whole stretch is pure waste, and at up to 50 lanes ×
    // 120 monsters each it is not a small one.
    this._raceActiveLanes = new Set();
    // Same idea for players — see PLAYER_GRID_CELL. Rebuilt every tick (the
    // AI reads it too), not just on the casts that broadcast.
    this._playerGrid = new Map();
    // Pool of reusable {op, d2} slots for the capped nearest-N selection, so a
    // busy hub doesn't allocate PLAYER_CAP objects per player per cast (at 200
    // players that was ~80k short-lived objects a second, all of it GC work).
    this._candPool = [];
    // Reusable buffer for "who can currently see this enemy" fan-outs
    // (enemyHurt/enemyKilled) — see viewersOfEnemy.
    this._viewerBuf = [];
    // Свой буфер: viewersOfEnemy и nearbyPlayerIds делили один, а теперь
    // отвечают на разные вопросы и ходят по разным радиусам.
    this._corpseBuf = [];
    // Second buffer plus a rotating offset, for the capped visual fan-out —
    // see nearbyPlayerIds.
    this._fanoutWin = [];
    this._fanoutRot = 0;
    this._tickNo = 0;
    this._pSeq = 0;
    // Tick timing, exposed via stats() and the /health endpoint. A tick that
    // regularly overruns TICK_MS is the direct cause of the whole room feeling
    // sluggish, and until now nothing recorded it.
    this._tickMsMax = 0;
    this._tickMsSum = 0;
    this._tickSamples = 0;
    this._tickOverruns = 0;
    // Исходящий поток gameState — см. комментарий у emit ниже.
    this._txBytes = 0;
    this._txPackets = 0;
    this._txSince = Date.now();
    this.enemies.forEach((e, i) => { e._idx = i; });
    // ── Enemy network handles (_idx) ────────────────────────────────────────
    // _idx is NOT an array position — it is the u16 handle the wire protocol
    // identifies an enemy by (shared/netcodec.js), and every client keeps a
    // persistent idx -> id map that slim delta entries are resolved through.
    // So an _idx must stay pinned to one enemy for as long as that enemy
    // exists, and may only be reused once it's gone (the first packet naming
    // a reused handle is always a FULL entry, which repairs the map).
    //
    // Renumbering the array after a removal — which is what every despawn
    // path here used to do — silently repointed EVERY client's map at the
    // wrong enemy, world-wide: positions landed on the wrong monster and the
    // real one stopped updating, i.e. monsters that "vanish" or "stand
    // frozen" for players nowhere near whatever was actually removed.
    // Handing new spawns `this.enemies.length` had the same effect from the
    // other end, colliding with a live enemy's handle after any removal.
    this._idxNext = this.enemies.length;
    this._idxFree = [];
    this._lastTick = Date.now();
    this._interval = null;
    // Counts _tick() calls, purely to stagger the closest-target re-search
    // below (a separate counter from _tickNo, which is actually a cast-id
    // sequence, not a tick counter, despite the name).
    this._aiTickNo = 0;
    // Still used by resendEnemies (below), which builds one throwaway list
    // for a single recipient and wants encodeGameState's byte cache bypassed.
    this._nearEnemiesGen = 0;
    // ── World drops (event-boss loot lying on the floor) ───────────────────
    // id -> { id, x, y, item, expiresAt }. Not per-player: one shared pool
    // everyone can see, claimed atomically by claimWorldDrop() so exactly one
    // player can ever take a given pile ("кто успел, тот забрал").
    this.worldDrops = new Map();
    this._dropSeq = 0;
    this._eventBossId = null;
    // ── Страх (Fear) lane bookkeeping ───────────────────────────────────────
    // lane index -> socketId currently occupying it (fearDeploy/
    // fearReleaseLane), and lane index -> monsters still alive in that lane's
    // CURRENT wave (fearSpawnWave/fearRegisterKill) — server/index.js reads
    // the latter indirectly via fearRegisterKill's return value to decide
    // whether to advance to the next wave.
    this._fearOwner = new Map();
    this._fearAlive = new Map();
    // lane index -> { telegramId, timer, x, y, hp } for a hall whose owner
    // just disconnected — see _fearGraceStart/_fearGraceClaim.
    this._fearGrace = new Map();
    // ── Сотрудничество (Coop) lane bookkeeping ──────────────────────────────
    // Same shape as Fear's just above, but for exactly 2 lanes sharing one
    // room: lane -> socketId (coopDeploy/coopReleaseLane), lane -> monsters
    // still alive in that lane's CURRENT stage (coopSpawnStage/
    // coopRegisterKill), and lane -> whether that lane has already cleared
    // the current stage and is waiting on its partner — coopRegisterKill
    // only advances BOTH lanes once every lane's flag is true.
    this._coopOwner = new Map();
    this._coopAlive = new Map();
    this._coopClearedLane = new Map();
    // 0 = not started yet; 1..COOP_STAGE_LEVELS.length while a stage is
    // live; past the end once the boss is up. Room-level (not per-lane) —
    // by construction both lanes are always on the same stage.
    this._coopStage = 0;
  }

  // ── Event boss ────────────────────────────────────────────────────────────
  // Spawns EVENT_BOSS at the centre of the dedicated arena (server/game/
  // dungeon.js), a sealed square room reachable only via the event teleport
  // pad that appears in the hub while the event is running. Keeping it out of
  // the hub means the safe zone stays genuinely safe for anyone who doesn't
  // opt in by stepping on the pad.
  spawnEventBoss() {
    if (this.isEventBossAlive()) return null;
    const ar = this._dungeon.arena;
    const x = ar.cx, y = ar.cy;
    const e = {
      id: `evtboss_${Date.now()}`,
      ...EVENT_BOSS,
      arm: 'hub',
      rlvl: 0,
      maxHp: EVENT_BOSS.hp,
      hp: EVENT_BOSS.hp,
      x, y, spawnX: x, spawnY: y,
      atkTimer: 1, hurtTimer: 0, atkAnimTimer: 0,
      aggro: false,
      // Wide enough to cover the arena — the default 175 would leave a boss
      // this size idle unless someone walked right into it.
      aggroR: 900,
      _sx: x, _sy: y, _shp: EVENT_BOSS.hp,
      _idx: this._allocIdx(),
    };
    this.enemies.push(e);
    this._enemyMap.set(e.id, e);
    this._eventBossId = e.id;
    return e;
  }

  // ── Элитный монстр ───────────────────────────────────────────────────────
  // Один на весь сервер — это правило держит планировщик (server/game/
  // elite.js), а комната только ставит монстра и говорит, когда он умер.
  // Вид и уровень берутся у обычного монстра этого же этажа, поэтому у
  // элитного та же таблица дропа зоны (arm/farmZone/farmHigh копируются) —
  // только с шансом x ELITE_MOB_DROP_MULT, см. rollLoot в server/handlers2/
  // world.js. Здоровье фиксированное, размер x3.
  // Обычные монстры этого этажа, на месте которых может встать элитный:
  // живые и мёртвые (вид и точка от смерти не меняются), не боссы и только
  // заданной полосы уровней.
  eliteCandidates(minLvl = ELITE_MOB_LVL_MIN, maxLvl = ELITE_MOB_LVL_MAX) {
    return this.enemies.filter(e => !e.elite && !e.snowman && !e.isBoss && !e.ignoresSafeZone && !e.guildWar
      && (e.rlvl || 0) >= minLvl && (e.rlvl || 0) <= maxLvl);
  }

  spawnEliteMonster(onDeath, { minLvl = ELITE_MOB_LVL_MIN, maxLvl = ELITE_MOB_LVL_MAX } = {}) {
    if (this.isEliteAlive()) return null;
    const pool = this.eliteCandidates(minLvl, maxLvl);
    if (!pool.length) return null;
    // Случайный обычный монстр полосы: элитный берёт его вид, уровень и
    // место — встаёт рядом с его точкой появления, в его же комнате.
    const tpl = pool[Math.floor(Math.random() * pool.length)];
    const topLvl = tpl.rlvl || 0;
    let x = tpl.spawnX, y = tpl.spawnY;
    const at = this._nearestWalkable(x, y);
    if (at) { x = at.x; y = at.y; }
    const e = {
      id: `elite_${this.floor}_${Date.now()}`,
      eid: tpl.eid, eType: tpl.eType, fem: tpl.fem,
      name: `Элитный ${tpl.name}`,
      color: tpl.color,
      elite: true, isBoss: false,
      arm: tpl.arm, farmZone: !!tpl.farmZone, farmHigh: !!tpl.farmHigh,
      rlvl: topLvl,
      size: Math.min(255, Math.round((tpl.size || 16) * ELITE_MOB_SIZE_MULT)),
      maxHp: ELITE_MOB_HP, hp: ELITE_MOB_HP,
      // У обычных монстров атака урезана вдвое (они ходят стаями);
      // элитному она возвращается полностью.
      atk: (tpl.atk || 0) * 2, def: tpl.def, spd: tpl.spd,
      xp: tpl.xp, gold: tpl.gold,
      x, y, spawnX: x, spawnY: y,
      atkTimer: 1, hurtTimer: 0, atkAnimTimer: 0,
      aggro: false, aggroR: 260,
      _sx: x, _sy: y, _shp: ELITE_MOB_HP,
      _idx: this._allocIdx(),
    };
    this.enemies.push(e);
    this._enemyMap.set(e.id, e);
    this._eliteId = e.id;
    this._onEliteDeath = onDeath || null;
    return e;
  }

  // ── Элитный монстр на споте (SPOT_ELITE_*) ─────────────────────────────
  // Каждый раз, когда обычный монстр спота появляется (старт комнаты) или
  // возрождается, он с шансом SPOT_ELITE_CHANCE становится элитным: здоровье
  // ×SPOT_ELITE_HP_MULT, опыт ×SPOT_ELITE_XP_MULT, крупнее; иначе — снова
  // обычный. Исходные числа хранятся на монстре (_base*), так что множители
  // не копятся. _rev растёт при смене — клиенту уходит полная запись
  // (_pushEnemyEntry), иначе он не узнал бы новое здоровье и имя.
  _rollSpotElite(e) {
    if (!e.spot || e.isBoss || e.elite || e.snowman || e.snowRush || e.guildWar || e.ignoresSafeZone) return;
    if (e._baseHp == null) { e._baseHp = e.maxHp; e._baseXp = e.xp; e._baseName = e.name; e._baseSize = e.size; }
    const on = Math.random() < SPOT_ELITE_CHANCE;
    if (on === !!e.spotElite) return;
    e.spotElite = on;
    e.maxHp = on ? e._baseHp * SPOT_ELITE_HP_MULT : e._baseHp;
    e.xp = on ? Math.round((e._baseXp || 0) * SPOT_ELITE_XP_MULT) : e._baseXp;
    e.name = on ? `Элитный ${e._baseName}` : e._baseName;
    e.size = on ? Math.min(255, Math.round((e._baseSize || 16) * SPOT_ELITE_SIZE_MULT)) : e._baseSize;
    if (e.hp > 0) e.hp = e.maxHp;
    e._shp = -1;
    e._rev = (e._rev || 0) + 1;
  }

  // Конец события: живой элитный монстр убирается без награды и без вызова
  // onDeath (это не смерть — планировщику нового ставить не надо). Тело
  // убирается у всех на этаже тем же пакетом, что и при убийстве.
  despawnElite() {
    const e = this._eliteId ? this._enemyMap.get(this._eliteId) : null;
    this._eliteId = null;
    this._onEliteDeath = null;
    if (!e) return false;
    e.hp = 0;
    e._evtRemove = true;
    this._evtPurge = true;
    this.io.to(`floor_${this.floor}`).emit('enemyKilled', { id: e.id, ex: e.x, ey: e.y, color: e.color });
    return true;
  }

  isEliteAlive() {
    const e = this._eliteId ? this._enemyMap.get(this._eliteId) : null;
    return !!(e && e.hp > 0);
  }

  // ── Снеговик (событие «Мороз») ─────────────────────────────────────────
  // Один на весь сервер — когда и куда, решает server/game/snowman.js, комната
  // только ставит его и сообщает о смерти (onDeath, из тика — как у элитного).
  // Стоит на месте и не бьёт; любой удар по нему — 1 урона (_hitSnowman), и
  // комната запоминает всех, кто ударил: им — льдинки (handlers2/world.js).
  // Случайная точка на дороге этажа-«хребта» (aeMap.spine, _aeCaveSpine в
  // server/game/dungeon.js) или null. Снеговики событий встают здесь, а не у
  // монстров: споты там — пещеры с порогом по уровню, и снеговик в закрытой
  // пещере был бы недоступен половине этажа.
  _spinePoint() {
    const sp = this._dungeon && this._dungeon.aeMap && this._dungeon.aeMap.spine;
    if (!sp) return null;
    return { x: sp.x + (Math.random() - 0.5) * TILE * 2, y: sp.y0 + Math.random() * (sp.y1 - sp.y0) };
  }

  spawnSnowman(onDeath) {
    if (this.isSnowmanAlive()) return null;
    const pool = this.eliteCandidates(1, 9999);
    const tpl = pool.length ? pool[Math.floor(Math.random() * pool.length)] : null;
    const sp0 = this._spinePoint();
    let x, y;
    if (sp0) { x = sp0.x; y = sp0.y; } else if (tpl) { x = tpl.spawnX; y = tpl.spawnY; } else {
      // Город (хаб): монстров нет — случайная точка в 4-9 клетках от точки
      // появления, чтобы не стоял прямо на ней.
      const s0 = this._dungeon && this._dungeon.spawn;
      if (!s0) return null;
      const a = Math.random() * Math.PI * 2, r = TILE * (4 + Math.random() * 5);
      x = s0.x + Math.cos(a) * r; y = s0.y + Math.sin(a) * r;
    }
    const at = this._nearestWalkable(x, y);
    if (at) { x = at.x; y = at.y; }
    const e = {
      id: `snowman_${this.floor}_${Date.now()}`,
      eid: 'snowman', name: 'Снеговик', color: '#dff3ff',
      snowman: true, isBoss: false, arm: tpl ? tpl.arm : 'hub', rlvl: 0,
      size: 30, maxHp: SNOWMAN_HP, hp: SNOWMAN_HP,
      atk: 0, def: 0, spd: 0, xp: 0, gold: 0,
      x, y, spawnX: x, spawnY: y,
      atkTimer: 1, hurtTimer: 0, atkAnimTimer: 0,
      aggro: false, aggroR: 0, ccImmune: true,
      _sx: x, _sy: y, _shp: SNOWMAN_HP,
      _hitters: new Map(),
      _idx: this._allocIdx(),
    };
    this.enemies.push(e);
    this._enemyMap.set(e.id, e);
    this._snowmanId = e.id;
    this._onSnowmanDeath = onDeath || null;
    return e;
  }

  // ── Снеговики (ежедневное событие, server/game/snowrush.js) ──────────────
  // SNOW_RUSH_COUNT маленьких снеговиков по всей карте; удар — 1 урона, как
  // по большому (_hitSnowman), но живут SNOW_RUSH_HP ударов и в зачёт идёт
  // только добивание. Убитого заменяет новый в другом месте (onGone →
  // планировщик), пока событие идёт, — на карте всё время ~SNOW_RUSH_COUNT.
  spawnSnowRush(n, onGone) {
    const pool = this.enemies.filter(e => !e.elite && !e.snowman && !e.isBoss && !e.guildWar && e.spawnX != null);
    const out = [];
    for (let i = 0; i < n; i++) {
      let x, y;
      const sp0 = this._spinePoint();
      if (sp0) { x = sp0.x; y = sp0.y; } else if (pool.length) {
        const tpl = pool[Math.floor(Math.random() * pool.length)];
        x = tpl.spawnX + (Math.random() - 0.5) * TILE * 6; y = tpl.spawnY + (Math.random() - 0.5) * TILE * 6;
      } else if (this._dungeon && this._dungeon.spawn) {
        x = this._dungeon.spawn.x + (Math.random() - 0.5) * TILE * 20; y = this._dungeon.spawn.y + (Math.random() - 0.5) * TILE * 20;
      } else continue;
      const at = this._nearestWalkable(x, y);
      if (!at) continue;
      x = at.x; y = at.y;
      const id = `srush_${this.floor}_${Date.now()}_${this._srushSeq = (this._srushSeq || 0) + 1}`;
      const e = {
        id, eid: 'snowman', name: 'Снеговик', color: '#dff3ff',
        snowman: true, snowRush: true, isBoss: false, arm: 'snowRush', rlvl: 0,
        size: 22, maxHp: SNOW_RUSH_HP, hp: SNOW_RUSH_HP,
        atk: 0, def: 0, spd: 0, xp: 0, gold: 0,
        x, y, spawnX: x, spawnY: y,
        atkTimer: 1, hurtTimer: 0, atkAnimTimer: 0,
        aggro: false, aggroR: 0, ccImmune: true,
        _sx: x, _sy: y, _shp: SNOW_RUSH_HP,
        _hitters: new Map(), _onRushGone: onGone || null,
        _idx: this._allocIdx(),
      };
      this.enemies.push(e);
      this._enemyMap.set(e.id, e);
      out.push(e);
    }
    return out;
  }

  // Конец события: оставшиеся снеговики убираются у всех, без зачёта.
  clearSnowRush() {
    let n = 0;
    for (const e of this.enemies) {
      if (!e.snowRush || e._evtRemove) continue;
      e.hp = 0; e._evtRemove = true; e._onRushGone = null; n++;
      this.io.to(`floor_${this.floor}`).emit('enemyKilled', { id: e.id, ex: e.x, ey: e.y, color: e.color });
    }
    if (n) this._evtPurge = true;
    return n;
  }

  snowRushAlive() { return this.enemies.filter(e => e.snowRush && e.hp > 0 && !e._evtRemove).length; }

  isSnowmanAlive() {
    const e = this._snowmanId ? this._enemyMap.get(this._snowmanId) : null;
    return !!(e && e.hp > 0);
  }

  snowmanInfo() {
    const e = this._snowmanId ? this._enemyMap.get(this._snowmanId) : null;
    return e && e.hp > 0 ? { hp: e.hp, maxHp: e.maxHp, hitters: e._hitters.size } : null;
  }

  // Удар по снеговику: ровно 1 урона, без крита, вампиризма и эффектов.
  // Возвращает то же, что attackEnemy: { hp, dmg } или результат смерти с
  // теми, кто бил (telegram id — по нему выдаются снежинки, repos/frost.js).
  _hitSnowman(attacker, enemy) {
    attacker.lastAtkSeq = (attacker.lastAtkSeq || 0) + 1;
    enemy.hp = Math.max(0, enemy.hp - 1);
    if (attacker.telegramId) enemy._hitters.set(String(attacker.telegramId), attacker.username || '');
    if (enemy.hp > 0) return { hp: enemy.hp, dmg: 1, isCrit: false };
    return {
      killed: true, snowman: true, at: Date.now(), dmg: 1, isCrit: false,
      ex: enemy.x, ey: enemy.y, color: enemy.color, eid: enemy.eid, arm: enemy.arm,
      snowmanId: enemy.id, killerTg: attacker.telegramId ? String(attacker.telegramId) : null,
      hitters: [...enemy._hitters.keys()],
      snowRush: !!enemy.snowRush,
    };
  }

  isEventBossAlive() {
    const e = this._eventBossId ? this._enemyMap.get(this._eventBossId) : null;
    return !!(e && e.hp > 0);
  }

  // ── Страх (Fear) ─────────────────────────────────────────────────────────
  // A private wave-survival instance, one lane per concurrent entrant
  // (server/game/dungeon.js's `fear.lanes`, sealed rooms with no baked-in
  // monsters). Isolation from the rest of the world — and between lanes —
  // reuses the exact same machinery race10 lanes rely on (_raceVisible,
  // nearbyPlayerIds, mapBlips), keyed off p._fearLane instead of p._raceLane;
  // see those for the actual filtering.

  // Reclaims halls whose owner is no longer actually in one — a socket that
  // went away without any exit path running, or a record left behind by a
  // reconnect. Every individual leak this covers is separately fixed at its
  // source (removePlayer, _fearFinish), but a hall stuck occupied is
  // invisible to players and permanently costs everyone a slot, so the claim
  // path re-derives the truth from live state rather than trusting the
  // bookkeeping it has been keeping.
  //
  // A lane on hold in _fearGrace is deliberately left alone here: its player
  // record is gone (removePlayer already ran), which is exactly the "owner
  // is gone" case above, but the whole point of the grace window is that
  // "gone" isn't final yet. Reconciling it away the moment anyone else calls
  // fearDeploy (i.e. within milliseconds, every time someone else enters)
  // would silently undo the hold.
  _fearReconcile() {
    if (!this._fearOwner.size) return;
    for (const [lane, sid] of [...this._fearOwner]) {
      if (this._fearGrace.has(lane)) continue;
      const owner = this.players.get(sid);
      if (owner && owner._fearLane === lane) continue;
      // The owner is gone, or has already been moved out of this hall by
      // some other path — either way nobody is running it any more.
      if (owner) owner._fearLane = null;
      this.fearReleaseLane(lane);
    }
  }

  // Holds a disconnecting entrant's hall open instead of releasing it on the
  // spot — called from removePlayer whenever the departing player still owns
  // a lane. The monsters and _fearOwner/_fearAlive bookkeeping are left
  // exactly as they were (nothing here touches this.enemies), so a reconnect
  // within the window comes back to the exact wave it left. Runs the real
  // release once the window elapses with no reconnect. No telegramId (should
  // be unreachable for a real login) means there's no account to reconnect
  // against, so release immediately rather than hold a lane nobody can ever
  // reclaim.
  _fearGraceStart(p) {
    const lane = p._fearLane;
    if (lane == null) return;
    if (!p.telegramId) { this.fearReleaseLane(lane); return; }
    // Guarded for the same reason server/index.js's safeTimeout exists: a
    // timer callback runs on an empty stack, so a throw here reaches process
    // scope, where uncaughtException exits the process and drops every player
    // online. The tick loop below has had this protection all along; this one
    // is the only other timer Room owns.
    const timer = setTimeout(() => {
      try {
        this._fearGrace.delete(lane);
        this.fearReleaseLane(lane);
      } catch (err) {
        console.error(`[Room ${this.floor} fearGrace]`, err);
      }
    }, FEAR_RECONNECT_GRACE_MS);
    this._fearGrace.set(lane, { telegramId: p.telegramId, timer, x: p.x, y: p.y, hp: p.hp });
  }

  // Reclaims a held hall for a reconnecting account — called from addPlayer.
  // Covers both a same-tick race (the stale entry's removePlayer just started
  // the grace a moment earlier in this exact call) and a genuine disconnect-
  // then-reconnect within FEAR_RECONNECT_GRACE_MS. Returns the spot to resume
  // at, or null if this account has no lane on hold.
  _fearGraceClaim(telegramId, newSocketId) {
    for (const [lane, g] of this._fearGrace) {
      if (g.telegramId !== telegramId) continue;
      clearTimeout(g.timer);
      this._fearGrace.delete(lane);
      this._fearOwner.set(lane, newSocketId);
      return { lane, x: g.x, y: g.y, hp: g.hp };
    }
    return null;
  }

  fearLaneCount() { return this._dungeon.fear.lanes.length; }

  // Claims the first unoccupied lane and places the player at its entry
  // point, full HP, in one step — the single-entrant sibling of raceDeploy.
  // Deliberately not split into a separate "find a free lane" + "deploy into
  // it" pair: with no reservation in between, two calls racing between those
  // steps could both pick the same lane. Returns null if every lane is
  // currently in use. Wave 1 is spawned separately (fearSpawnWave) right
  // after this, by the caller.
  fearDeploy(socketId) {
    const p = this.players.get(socketId);
    if (!p) return null;
    const lanes = this._dungeon.fear.lanes;
    this._fearReconcile();
    // Occupancy is asserted from TWO independent sources, not just the
    // ownership table: a hall counts as taken if _fearOwner claims it OR if
    // any live player is physically standing in it. Either one going stale on
    // its own is what would put a second player inside somebody else's run,
    // and that is the one failure this must never allow.
    const occupied = new Set(this._fearOwner.keys());
    this.players.forEach(op => { if (op._fearLane != null) occupied.add(op._fearLane); });
    let lane = -1;
    for (let i = 0; i < lanes.length; i++) if (!occupied.has(i)) { lane = i; break; }
    if (lane === -1) return null;
    const spot = lanes[lane];
    p.x = spot.entryX; p.y = spot.entryY;
    p.hp = p.maxHp;
    p.cp = this._maxCpOf(p);
    p._fearLane = lane;
    p._raceLane = null;
    p._profileRev++;
    this._fearOwner.set(lane, socketId);
    return { x: p.x, y: p.y, lane };
  }

  // Spawns FEAR_WAVE_MOBS monsters at global level `lvl`, scattered inside
  // lane `lane`'s room — same random-floor-tile placement buildArm's
  // spawnRoomEnemies uses (server/game/dungeon.js), just done at runtime
  // since a private instance's monsters can't be pre-baked into the shared
  // world map the way race10's corridors are. Reuses the same global-level
  // species/name/color/stat functions the open world's own rooms use, so a
  // Fear wave at level 12 looks and hits exactly like an open-world level-12
  // room would.
  fearSpawnWave(lane, lvl) {
    // Clear out the wave that just fell before laying down the next one.
    // Fear monsters are exempt from the tick loop's 12s respawn (they must
    // stay dead for fearRegisterKill's count to ever reach zero), so without
    // this every corpse of the run stayed in this.enemies until the lane was
    // released — 1180 dead objects per full 59-wave run, times however many
    // halls are busy, walked by the AI loop and the enemy-grid rebuild forty
    // times a second on top of the ~7000 the world already has. That is a
    // cost paid by every player on the server, not just the one in here.
    // Their handles go back to the pool at the same time.
    this._fearPurgeDead(lane);
    const room = this._dungeon.fear.lanes[lane];
    if (!room) return;
    const armIdx = armIndexForLevel(lvl);
    const fe = FLOOR_ENEMIES[armIdx];
    const localLvl = lvl - ARM_OFFSETS[armIdx - 1];
    const maxLocalLvl = roomsInArm(armIdx) - 1;
    let spawned = 0;
    for (let n = 0; n < FEAR_WAVE_MOBS; n++) {
      const pool = bandForLocalLevel(fe, localLvl).pool;
      const d = _FEAR_ENEMY_BY_EID.get(pool[Math.floor(Math.random() * pool.length)]);
      if (!d) continue;
      // In a ring around the entry point (not scattered across the whole
      // room the way buildArm's open-world spawnRoomEnemies does) — a wave
      // is supposed to swarm the player the instant it appears, not sit in a
      // far corner waiting to be walked into. FEAR_SPAWN_RING_MAX is well
      // inside _closestTargetFor's own search radius (aggroR*2.2, ~500px),
      // so every monster in the wave is guaranteed to actually find the
      // player on its very first AI tick.
      let ex = room.entryX, ey = room.entryY;
      for (let attempt = 0; attempt < 40; attempt++) {
        const ang = Math.random() * Math.PI * 2;
        const ring = FEAR_SPAWN_RING_MIN + Math.random() * (FEAR_SPAWN_RING_MAX - FEAR_SPAWN_RING_MIN);
        const tx = room.entryX + Math.cos(ang) * ring, ty = room.entryY + Math.sin(ang) * ring;
        if (!this._isWall(tx, ty)) { ex = tx; ey = ty; break; }
      }
      const stats = monsterStatsAtLevel(lvl, d.eType);
      // Same halving buildArm's spawnRoomEnemies applies to every regular
      // room's monster pack — a fresh-level-1 player facing 20 full-strength
      // level-1 monsters at once is a much rougher fight than the same
      // player would ever meet in a 5-10-monster open-world room.
      const weakMult = 0.5;
      const e = {
        id: `fear_${lane}_${this._fearSeq = (this._fearSeq || 0) + 1}`,
        ...d, isBoss: false, arm: 'fear', lane, rlvl: lvl,
        name: monsterNameAtLevel(d.name, localLvl, false, d.fem, maxLocalLvl),
        color: monsterColorAtLevel(d.color, d.endColor, localLvl, false, maxLocalLvl),
        maxHp: Math.floor(stats.hp * weakMult), hp: Math.floor(stats.hp * weakMult),
        atk: Math.floor(stats.atk * weakMult), def: stats.def, spd: d.spd,
        xp: xpAtLevel(lvl) * FEAR_XP_MULT, gold: goldAtLevel(lvl),
        x: ex, y: ey, spawnX: ex, spawnY: ey,
        // Pre-aggroed straight out of the spawn (unlike every other monster
        // in the game, which only wakes up once a player crosses its aggroR)
        // — waves are meant to charge in immediately, not wait to be pulled.
        //
        // aggroR is deliberately far wider than the open world's 175-230, and
        // it is what keeps the wave working AS a wave. Two separate rules key
        // off aggroR * 2.2: the AI de-aggros and teleports an enemy back to
        // its spawn past that distance, and _closestTargetFor won't even look
        // for a target beyond it. At the open-world value that threshold
        // (385-506px) is SHORTER than this room's own diagonal (~679px), so a
        // player simply walking to the far corner made every monster spawned
        // on the opposite side snap home and stand there — the leash exists to
        // stop players dragging monsters across a corridor, and there is
        // nowhere to drag anything in a sealed 12-tile room. FEAR_AGGRO_R puts
        // that threshold (1100px) well outside the room, so the whole wave
        // stays on the player wherever they go. The client runs the identical
        // rule off this same field (js/game.js), so both sides agree.
        atkTimer: 1 + Math.random(), aggro: true, aggroR: FEAR_AGGRO_R,
        // Every other runtime spawn (spawnEventBoss, spawnRaceBoss) sets
        // this at push time — without it, every
        // monster in the wave shared the same `undefined` _idx, which drives
        // BOTH the AI target-recheck stagger (_closestTargetFor's caller) AND
        // the network stream's per-enemy refresh cadence (_pushEnemyEntry).
        // With all 20 sharing one value they moved in synchronized lockstep
        // instead of independently — this is what read as "frozen, then all
        // jump together."
        _idx: this._allocIdx(),
      };
      this.enemies.push(e);
      this._enemyMap.set(e.id, e);
      spawned++;
    }
    this._fearAlive.set(lane, spawned);
  }

  // Логово боссов: one boss of level `lvl` in lane `lane`'s hall instead of a
  // wave — that rung's own boss (BOSS_LAIR_BOSSES: its sprite, name, size), on
  // monsterStatsAtLevel's 'boss' curve times bossLairScaling (×30 HP, ×3 atk,
  // plus the per-rung extra), so every rung up the ladder hits harder, has
  // more HP, runs and swings faster.
  //
  // Tagged arm 'fear' on purpose: the whole hall machinery — lane isolation,
  // no 12s respawn, purge on release, the reconnect hold — keys off that arm,
  // and this IS a Fear hall. `bossLair` is what tells the kill path apart:
  // no loot-table roll and no floor-wide bossStatus (handlers2/world.js,
  // server/modes.js); its fixed reward is paid by server/game/fear.js.
  fearSpawnBoss(lane, lvl, opts = {}) {
    this._fearPurgeDead(lane);
    const room = this._dungeon.fear.lanes[lane];
    if (!room) return null;
    const row = bossLairBoss(lvl);
    const d = row && _FEAR_ENEMY_BY_EID.get(row.base);
    if (!d) return null;
    const stats = monsterStatsAtLevel(lvl, 'boss');
    // Гильдийский босс — тот же босс Логова в усиленном виде
    // (guildBossScaling: здоровье ×20, атака и защита ×3).
    const k = opts.guildBoss ? guildBossScaling(lvl) : bossLairScaling(lvl);
    // Across the hall from the entry, so the fight opens with it walking in.
    let ex = room.entryX, ey = room.entryY - FEAR_SPAWN_RING_MAX;
    if (this._isWall(ex, ey)) ey = room.entryY - FEAR_SPAWN_RING_MIN;
    const hp = Math.floor(stats.hp * k.hpMult);
    const e = {
      id: `lair_${lane}_${this._fearSeq = (this._fearSeq || 0) + 1}`,
      ...d, eid: row.eid, eType: 'boss', isBoss: true, arm: 'fear', lane, rlvl: lvl, bossLair: true,
      guildBoss: opts.guildBoss || null,
      name: row.name, color: row.color, size: row.size,
      maxHp: hp, hp,
      atk: Math.floor(stats.atk * k.atkMult), def: Math.floor(stats.def * (k.defMult || 1)),
      spd: k.spd, atkCdMult: k.atkCdMult,
      xp: xpAtLevel(lvl) * FEAR_XP_MULT * 5, gold: 0,
      x: ex, y: ey, spawnX: ex, spawnY: ey,
      // Same wide leash as a Fear wave (see fearSpawnWave): the hall is sealed,
      // so the boss must never snap home when the player kites to a corner.
      atkTimer: 1.5, aggro: true, aggroR: FEAR_AGGRO_R,
      _idx: this._allocIdx(),
    };
    this.enemies.push(e);
    this._enemyMap.set(e.id, e);
    this._fearAlive.set(lane, 1);
    return e;
  }

  // ── Гильдийский босс ─────────────────────────────────────────────────────
  // Тот же зал Логова, но на весь клан: каждый вошедший встаёт в дорожку 0
  // БЕЗ владения ею (_fearOwner не трогается) — владелец у зала один только в
  // одиночном Логове. Видят друг друга и босса все, у кого _fearLane = 0
  // (_raceVisible/_playerLaneKey). p._guildBoss — id клана: по нему
  // removePlayer не держит зал за отключившимся, а сервер находит, кому
  // платить дроп (server/game/guildboss.js).
  // Другая геометрия для только что созданной, ещё пустой комнаты — так
  // Зеркальный зал берёт свой колизей (generateMirrorArena) вместо комнаты
  // этажа Страха. Сетку читают _isWall и dungeonData — обе прямо из
  // _dungeon, кэшей поверх неё нет; врагов и игроков ещё нет.
  reshapeDungeon(d) {
    if (this.players.size || this.enemies.length) return false;
    this._dungeon = d;
    this._gridPacked = packGrid(d.grid, d.w, d.h);
    return true;
  }

  guildBossJoin(socketId, clanId) {
    const p = this.players.get(socketId);
    const spot = this._dungeon.fear.lanes[0];
    if (!p || !spot) return null;
    const a = Math.random() * Math.PI * 2, r = 20 + Math.random() * 40;
    let x = spot.entryX + Math.cos(a) * r, y = spot.entryY + Math.sin(a) * r * 0.5;
    if (this._isWall(x, y)) { x = spot.entryX; y = spot.entryY; }
    p.x = x; p.y = y;
    p.hp = p.maxHp;
    p.cp = this._maxCpOf(p);
    p._fearLane = 0;
    p._raceLane = null;
    p._guildBoss = clanId;
    p._profileRev++;
    return { x: p.x, y: p.y };
  }

  // ── Зеркальный зал ───────────────────────────────────────────────────────
  // Копия игрока в дорожке 0 зала (тот же зал, что у гильдийского босса —
  // участники входят через guildBossJoin). Класс — в eid ('mirror_<класс>'):
  // по нему клиент рисует копию спрайтом этого класса. Характеристики —
  // снимок оригинала на момент раунда, умноженный на k (MIRROR_ROUNDS).
  // e.mirror — id забега: по нему убийство уходит в server/game/mirror.js, а
  // не в Страх; e.mirrorPvp — удар по формуле PvP (см. тик монстров).
  mirrorSpawn(src, k, runId) {
    const spot = this._dungeon.fear.lanes[0];
    if (!src || !spot) return null;
    const cd = _charDef(src.type) || {};
    const a = Math.random() * Math.PI * 2;
    // Колизей (generateMirrorArena) — отражения выходят с северной стороны,
    // напротив группы; в комнате Страха — кольцом над входом, как было.
    const mx = spot.mirrorX != null ? spot.mirrorX : spot.entryX;
    const my = spot.mirrorY != null ? spot.mirrorY : spot.entryY - FEAR_SPAWN_RING_MIN;
    let ex = mx + Math.cos(a) * 140, ey = my + Math.sin(a) * 40;
    if (this._isWall(ex, ey)) { ex = mx; ey = my; }
    const hp = Math.max(100, Math.floor((this._maxHpOf(src) || src.maxHp || 100) * k.hp));
    const as = Math.max(0.3, Number(src.atkSpeed) || cd.atkSpeed || 1);
    const e = {
      id: `mirror_${runId}_${this._mirSeq = (this._mirSeq || 0) + 1}`,
      eid: `mirror_${src.type || 'lev'}`, eType: 'boss', isBoss: false, elite: true,
      arm: 'fear', lane: 0, rlvl: src.lvl || 1,
      mirror: runId, mirrorPvp: true, mirrorOf: src.socketId,
      name: `Отражение ${src.username || ''}`.trim(), color: cd.color || '#9aa3ab', size: 18,
      maxHp: hp, hp,
      atk: Math.max(1, Math.round(this._atkOf(src) * k.atk)),
      def: Math.max(0, Math.round(this._defOf(src) * k.def)),
      critChance: Math.min(0.5, this._critChanceOf(src) || 0), critPower: this._critPowerOf(src) || 1.5,
      spd: Math.round((cd.speed || 150) * 0.85),
      atkRange: cd.atkType === 'ranged' ? cd.atkRange : 0,
      // Пауза между ударами монстра — (1.4..2.0 с) × atkCdMult; у игрока
      // atkSpeed ударов в секунду. 1/(as·1.7) — та же частота.
      atkCdMult: Math.min(1.5, Math.max(0.25, 1 / (as * 1.7))),
      xp: 0, gold: 0,
      x: ex, y: ey, spawnX: ex, spawnY: ey,
      atkTimer: 1.2, aggro: true, aggroR: FEAR_AGGRO_R, ccImmune: false,
      _idx: this._allocIdx(),
    };
    this.enemies.push(e);
    this._enemyMap.set(e.id, e);
    return e;
  }

  // Живые копии забега.
  mirrorAlive(runId) {
    let n = 0;
    for (const e of this.enemies) if (e.mirror === runId && e.hp > 0) n++;
    return n;
  }

  // Убрать копии забега (трупы между раундами, всё — в конце).
  mirrorPurge(runId, deadOnly) {
    const removed = [];
    this.enemies = this.enemies.filter(e => {
      if (e.mirror !== runId || (deadOnly && e.hp > 0)) return true;
      this._enemyMap.delete(e.id);
      this._forgetEnemy(e.id);
      this._releaseIdx(e);
      removed.push(e.id);
      return false;
    });
    return removed;
  }

  // Живые участники клана в зале — кому платить дроп.
  guildBossParticipants(clanId) {
    const out = [];
    this.players.forEach((p, sid) => { if (p._guildBoss === clanId && p.hp > 0) out.push(sid); });
    return out;
  }

  // Spawns TRIAL_MOB_COUNT harmless monsters at TRIAL_MOB_LEVEL, scattered in
  // a ring around the room's single entry point — for "Опробовать персонажа"
  // (server/handlers2/trial.js), the same species-lookup machinery
  // fearSpawnWave above uses, just one static batch with no lanes/waves.
  // `trialHarmless` is what actually keeps them from ever fighting back — see
  // the AI tick loop below, where it gates the self-aggro trigger AND the
  // whole chase/attack block, regardless of how `aggro` got set. `atk: 0`
  // here is belt and suspenders, not the real guard: the tick loop's damage
  // formula floors at 1 no matter what atk is (Math.max(1, ...)), which is
  // exactly why a flag that skips the block entirely is the one that matters.
  trialSpawnMonsters() {
    const spawn = this._dungeon && this._dungeon.spawn;
    if (!spawn) return;
    const lvl = TRIAL_MOB_LEVEL;
    const armIdx = armIndexForLevel(lvl);
    const fe = FLOOR_ENEMIES[armIdx];
    const localLvl = lvl - ARM_OFFSETS[armIdx - 1];
    const maxLocalLvl = roomsInArm(armIdx) - 1;
    for (let n = 0; n < TRIAL_MOB_COUNT; n++) {
      const pool = bandForLocalLevel(fe, localLvl).pool;
      const d = _FEAR_ENEMY_BY_EID.get(pool[Math.floor(Math.random() * pool.length)]);
      if (!d) continue;
      let ex = spawn.x, ey = spawn.y;
      for (let attempt = 0; attempt < 40; attempt++) {
        const ang = Math.random() * Math.PI * 2;
        const ring = TRIAL_SPAWN_RING_MIN + Math.random() * (TRIAL_SPAWN_RING_MAX - TRIAL_SPAWN_RING_MIN);
        const tx = spawn.x + Math.cos(ang) * ring, ty = spawn.y + Math.sin(ang) * ring;
        if (!this._isWall(tx, ty)) { ex = tx; ey = ty; break; }
      }
      const stats = monsterStatsAtLevel(lvl, d.eType);
      const e = {
        id: `trial_${this._trialSeq = (this._trialSeq || 0) + 1}`,
        ...d, isBoss: false, arm: 'trial', rlvl: lvl,
        name: monsterNameAtLevel(d.name, localLvl, false, d.fem, maxLocalLvl),
        color: monsterColorAtLevel(d.color, d.endColor, localLvl, false, maxLocalLvl),
        maxHp: Math.floor(stats.hp * TRIAL_HP_MULT), hp: Math.floor(stats.hp * TRIAL_HP_MULT),
        atk: 0, def: stats.def, spd: d.spd,
        xp: 0, gold: 0,
        x: ex, y: ey, spawnX: ex, spawnY: ey,
        atkTimer: 1, aggro: false, aggroR: FEAR_AGGRO_R,
        trialHarmless: true,
        _idx: this._allocIdx(),
      };
      this.enemies.push(e);
      this._enemyMap.set(e.id, e);
    }
  }

  // Who currently owns this hall, or null. Lets server/index.js confirm that
  // a run record still refers to the hall it thinks it does before acting on
  // it — several unrelated handlers (race10Return, arena3Return, the death
  // battle's own return) call deathBattleReturn unconditionally, and that
  // releases a Fear hall as a side effect. Without this check a run record
  // left behind by one of those could purge, or count kills against, whatever
  // player had since been given that hall.
  fearOwnerOf(lane) {
    return this._fearOwner.get(lane) ?? null;
  }

  // The hall a player is currently inside, or null.
  fearLaneOf(socketId) {
    const p = this.players.get(socketId);
    return p ? (p._fearLane ?? null) : null;
  }

  // Drops the corpses of a lane's finished wave. Split out from
  // fearReleaseLane because that one also hands the hall back; this is the
  // between-waves sweep. The client has already removed these itself off
  // their enemyKilled events, so nothing needs to be told about it.
  _fearPurgeDead(lane) {
    let found = false;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.arm === 'fear' && e.lane === lane && e.hp <= 0) { found = true; break; }
    }
    if (!found) return;
    this.enemies = this.enemies.filter(e => {
      if (e.arm !== 'fear' || e.lane !== lane || e.hp > 0) return true;
      this._enemyMap.delete(e.id);
      this._forgetEnemy(e.id);
      this._releaseIdx(e);
      return false;
    });
  }

  // Called by server/index.js right after a kill lands on a `fear`-tagged
  // enemy. Returns the lane's remaining alive count (0 means the wave is
  // clear and the caller should spawn the next one, or finish the run if the
  // wave that just fell was FEAR_MAX_WAVE).
  // Живые монстры дорожки — их id уходят клиенту вместе с 'fearWave', чтобы
  // он выбросил всё, чего в этом списке нет (см. _fearStartWave,
  // server/game/fear.js).
  fearLaneAliveIds(lane) {
    const out = [];
    for (const e of this.enemies) if (e.arm === 'fear' && e.lane === lane && e.hp > 0) out.push(e.id);
    return out;
  }

  // Есть ли у этого игрока на экране право видеть монстра живым. false —
  // монстра нет, он мёртв или он из чужой дорожки: держать его у себя
  // клиенту незачем (см. 'enemyGone' в resolveHit, handlers2/world.js).
  enemyGoneFor(socketId, enemyId) {
    const e = this._enemyMap.get(enemyId);
    if (!e || !(e.hp > 0)) return true;
    const p = this.players.get(socketId);
    return !!(p && !this._raceVisible(p, e));
  }

  fearRegisterKill(lane) {
    const left = Math.max(0, (this._fearAlive.get(lane) || 0) - 1);
    this._fearAlive.set(lane, left);
    return left;
  }

  // Frees a lane and clears out whatever is left of its current wave (dead or
  // still standing) — called on every exit path: death, clearing wave
  // FEAR_MAX_WAVE, or a disconnect mid-run. Idempotent: safe to call on a
  // lane that's already been released.
  //
  // Also clears the owner's own _fearLane, which is what makes it safe to
  // call from any path rather than only from deathBattleReturn. Leaving that
  // set on a player whose hall no longer exists was its own quiet disaster:
  // _raceVisible keys isolation off it, so the player stayed sealed into a
  // hall that wasn't there — every world monster and every other player
  // silently invisible to them for the rest of the session, and the hall
  // itself still counted against the 8.
  fearReleaseLane(lane) {
    if (lane == null || !this._fearOwner.has(lane)) return;
    const ownerSid = this._fearOwner.get(lane);
    const owner = this.players.get(ownerSid);
    if (owner && owner._fearLane === lane) owner._fearLane = null;
    this._fearOwner.delete(lane);
    this._fearAlive.delete(lane);
    const removedIds = [];
    this.enemies = this.enemies.filter(e => {
      if (e.arm !== 'fear' || e.lane !== lane) return true;
      this._enemyMap.delete(e.id);
      this._forgetEnemy(e.id);
      this._releaseIdx(e);
      removedIds.push(e.id);
      return false;
    });
    // _forgetEnemy only clears the SERVER's per-player _eKnown — it never
    // tells the client anything. A run interrupted by death (wave not fully
    // cleared) purges monsters that were still alive a moment ago, and
    // without this the owner's client would keep them as unremovable ghosts
    // — still selectable/targetable — until its own distance-based prune
    // eventually caught up (js/network.js's _aoiPruneTick).
    if (ownerSid && removedIds.length) this.io.to(ownerSid).emit('enemiesRemoved', { ids: removedIds });
  }

  // ── Сотрудничество (Coop) ────────────────────────────────────────────────
  // Claims the first unoccupied lane (0 or 1) and places the player at its
  // entry point, full HP — the 2-player sibling of fearDeploy. Called twice,
  // once per participant, by server/index.js's coopGroupStart once both
  // halves of the pair are ready. Stage 1 is spawned separately (coopStartFirstStage)
  // after the same kind of pre-fight grace window Fear uses.
  // `wantLane` — полоса, которую вызывающий уже назвал при входе на этаж.
  // Без неё «первая свободная» и «та, в которую вошёл» могут разойтись, и
  // тогда пакет входа и пакет старта забега говорят разное.
  coopDeploy(socketId, wantLane = null) {
    const p = this.players.get(socketId);
    if (!p) return null;
    const lanes = this._dungeon.coop.lanes;
    const occupied = new Set(this._coopOwner.keys());
    this.players.forEach(op => { if (op._coopLane != null) occupied.add(op._coopLane); });
    let lane = -1;
    if (wantLane != null && lanes[wantLane] && !occupied.has(wantLane)) lane = wantLane;
    else for (let i = 0; i < lanes.length; i++) if (!occupied.has(i)) { lane = i; break; }
    if (lane === -1) return null;
    if (wantLane != null && lane !== wantLane) {
      console.warn(`[Room ${this.floor}] полоса ${wantLane} занята — выдана ${lane}`);
    }
    const spot = lanes[lane];
    p.x = spot.entryX; p.y = spot.entryY;
    p.hp = p.maxHp;
    p.cp = this._maxCpOf(p);
    p._coopLane = lane;
    p._raceLane = null;
    p._fearLane = null;
    p._profileRev++;
    this._coopOwner.set(lane, socketId);
    this._markPlaced(p);
    return { x: p.x, y: p.y, lane };
  }

  // Spawns COOP_MOBS_PER_STAGE monsters at COOP_STAGE_LEVELS[stage-1],
  // scattered at random points across lane `lane`'s stage-`stage` room —
  // deliberately NOT a ring around one centre the way fearSpawnWave spawns
  // a wave: "не стоят в ряд ... монстры в разброс" wants them spread across
  // the whole room, not converging from one point. Reuses the same global-
  // level species/name/color/stat functions the open world's own rooms use.
  coopSpawnStage(lane, stage) {
    this._coopPurgeDead(lane);
    const laneData = this._dungeon.coop.lanes[lane];
    const room = laneData && laneData.stages[stage - 1];
    if (!room) return;
    const lvl = COOP_STAGE_LEVELS[stage - 1];
    const armIdx = armIndexForLevel(lvl);
    const fe = FLOOR_ENEMIES[armIdx];
    const localLvl = lvl - ARM_OFFSETS[armIdx - 1];
    const maxLocalLvl = roomsInArm(armIdx) - 1;
    let spawned = 0;
    for (let n = 0; n < COOP_MOBS_PER_STAGE; n++) {
      const pool = bandForLocalLevel(fe, localLvl).pool;
      const d = _FEAR_ENEMY_BY_EID.get(pool[Math.floor(Math.random() * pool.length)]);
      if (!d) continue;
      let ex = room.cx, ey = room.cy;
      for (let attempt = 0; attempt < 40; attempt++) {
        const tx = room.x0 + 1 + Math.floor(Math.random() * Math.max(1, room.x1 - room.x0 - 1));
        const ty = room.y0 + 1 + Math.floor(Math.random() * Math.max(1, room.y1 - room.y0 - 1));
        const px = tx * TILE + TILE / 2, py = ty * TILE + TILE / 2;
        if (!this._isWall(px, py)) { ex = px; ey = py; break; }
      }
      const stats = monsterStatsAtLevel(lvl, d.eType);
      // Same halving every other packed room applies — 40 in a 16x16 room is
      // denser than the usual 5-10, so this matters here too.
      const weakMult = 0.5;
      const e = {
        id: `coop_${lane}_${this._coopSeq = (this._coopSeq || 0) + 1}`,
        ...d, isBoss: false, arm: 'coop', lane, rlvl: lvl,
        name: monsterNameAtLevel(d.name, localLvl, false, d.fem, maxLocalLvl),
        color: monsterColorAtLevel(d.color, d.endColor, localLvl, false, maxLocalLvl),
        maxHp: Math.floor(stats.hp * weakMult), hp: Math.floor(stats.hp * weakMult),
        atk: Math.floor(stats.atk * weakMult), def: stats.def, spd: d.spd,
        // No gold at all — see calcGoldDrop's `arm === 'coop'` branch
        // (shared/definitions.js). Coop's only per-kill reward is the flat
        // COOP_LIBERTY_CHANCE Liberty roll (server/index.js's attack/
        // skillAttack handlers).
        xp: xpAtLevel(lvl), gold: 0,
        x: ex, y: ey, spawnX: ex, spawnY: ey,
        // Standard aggro — see this file's "Сотрудничество tuning" comment.
        atkTimer: 1 + Math.random(), aggro: false, aggroR: 175 + Math.random() * 55,
        // MUST be set individually — see fearSpawnWave's identical comment on
        // why a shared/undefined _idx reads as the whole stage being frozen
        // and then jumping in lockstep.
        _idx: this._allocIdx(),
      };
      this.enemies.push(e);
      this._enemyMap.set(e.id, e);
      spawned++;
    }
    this._coopAlive.set(lane, spawned);
  }

  // Sets stage 1 live in both lanes and marks the room "started" — called
  // once by server/index.js's coopGroupStart once the post-entry grace window
  // elapses, mirroring _fearStartWave's role for Fear's wave 1.
  coopStartFirstStage() {
    this._coopStage = 1;
    this._coopClearedLane.set(0, false);
    this._coopClearedLane.set(1, false);
    for (let l = 0; l < 2; l++) if (this._coopOwner.has(l)) this.coopSpawnStage(l, 1);
  }

  // Spawns the shared level-COOP_BOSS_LEVEL boss in the room both lanes'
  // corridors converge into — a normal levelled boss (monsterStatsAtLevel's
  // 'boss' curve), not the fixed world-boss identity spawnRaceBoss reuses,
  // since the ask here was specifically "a level-40 boss", not a scaled-up
  // world event. Standing (not stationary): unlike race10's shared room this
  // one only ever holds the exact 2 players who earned it, so there's no
  // "drags the fight down whichever corridor it picks" concern to guard
  // against — it can chase like any other boss.
  coopSpawnBoss() {
    const coop = this._dungeon.coop;
    if (!coop || !coop.boss) return null;
    const lvl = COOP_BOSS_LEVEL;
    const armIdx = armIndexForLevel(lvl);
    const fe = FLOOR_ENEMIES[armIdx];
    const localLvl = lvl - ARM_OFFSETS[armIdx - 1];
    const maxLocalLvl = roomsInArm(armIdx) - 1;
    const d = _FEAR_ENEMY_BY_EID.get(fe.boss);
    if (!d) return null;
    const stats = monsterStatsAtLevel(lvl, 'boss');
    const { x, y } = coop.boss;
    const e = {
      id: `coop_boss_${this._coopSeq = (this._coopSeq || 0) + 1}`,
      ...d, isBoss: true, arm: 'coop', coopBoss: true, rlvl: lvl,
      name: monsterNameAtLevel(d.name, localLvl, true, d.fem, maxLocalLvl),
      color: monsterColorAtLevel(d.color, d.endColor, localLvl, true, maxLocalLvl),
      maxHp: stats.hp, hp: stats.hp, atk: stats.atk, def: stats.def, spd: d.spd,
      // No xp/gold table role either — its own fixed reward (1 bless_stone
      // + 100 Liberty, to one random participant) is granted directly by
      // server/index.js's _coopBossTrackKill, not through the normal
      // kill-reward path.
      xp: 0, gold: 0,
      x, y, spawnX: x, spawnY: y,
      atkTimer: 1, aggro: false, aggroR: 250,
      _idx: this._allocIdx(),
    };
    this.enemies.push(e);
    this._enemyMap.set(e.id, e);
    return e.id;
  }

  // Who currently owns lane `lane`, or null.
  coopOwnerOf(lane) { return this._coopOwner.get(lane) ?? null; }

  // Переподключение в забег (server/game/coop.js, _coopResumeOnLogin):
  // дорожка переходит на новый сокет, игрок — уже на этаже (forceFloor) —
  // встаёт в неё обратно, без сброса здоровья, как сделал бы coopDeploy.
  coopRebind(lane, socketId) {
    const p = this.players.get(socketId);
    if (!p || lane == null || !this._dungeon.coop || !this._dungeon.coop.lanes[lane]) return false;
    this._coopOwner.set(lane, socketId);
    p._coopLane = lane;
    p._raceLane = null;
    p._fearLane = null;
    p._profileRev++;
    this._markPlaced(p);
    return true;
  }

  // Current stage number (0 = not started, 1..COOP_STAGE_LEVELS.length while
  // live, past the end once the boss is up) — read by server/index.js's
  // coopSync so a panel reopened mid-run shows the real stage.
  coopStage() { return this._coopStage; }

  // The lane a player is currently inside, or null.
  coopLaneOf(socketId) {
    const p = this.players.get(socketId);
    return p ? (p._coopLane ?? null) : null;
  }

  // Drops the corpses of a lane's just-cleared stage — the between-stages
  // sweep, same role _fearPurgeDead plays, called right before the next
  // stage's monsters are laid down.
  _coopPurgeDead(lane) {
    let found = false;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.arm === 'coop' && e.lane === lane && e.hp <= 0) { found = true; break; }
    }
    if (!found) return;
    this.enemies = this.enemies.filter(e => {
      if (e.arm !== 'coop' || e.lane !== lane || e.hp > 0) return true;
      this._enemyMap.delete(e.id);
      this._forgetEnemy(e.id);
      this._releaseIdx(e);
      return false;
    });
  }

  // Called by server/index.js right after a kill lands on a `coop`-tagged,
  // non-boss enemy. This is the whole synchronization mechanism: a lane that
  // empties out marks itself cleared and waits; only once BOTH lanes are
  // cleared for the SAME stage does either one actually advance — spawning
  // stage+1 in both lanes at once, or (past the last stage) the shared boss.
  // Returns what happened so the caller knows what to tell each player:
  // { left } while monsters remain, { left:0, waiting:true } for a lane that
  // finished first and is waiting on its partner, or { left:0, stage } /
  // { left:0, bossSpawned:true } once both clear and something new spawns.
  coopRegisterKill(lane) {
    const left = Math.max(0, (this._coopAlive.get(lane) || 0) - 1);
    this._coopAlive.set(lane, left);
    if (left > 0) return { left };
    this._coopClearedLane.set(lane, true);
    const otherLane = lane === 0 ? 1 : 0;
    if (!this._coopClearedLane.get(otherLane)) return { left: 0, waiting: true };
    // Both lanes cleared the current stage — advance.
    this._coopClearedLane.set(0, false);
    this._coopClearedLane.set(1, false);
    this._coopStage++;
    if (this._coopStage > COOP_STAGE_LEVELS.length) {
      // coopSpawnStage purges the PREVIOUS stage's corpses on its own way
      // in (see its own comment) — the boss has no such call, so the last
      // stage's 80 dead have to be swept here or they'd sit in this.enemies,
      // walked by the AI tick loop and the enemy-grid rebuild 40 times a
      // second, for the rest of the boss fight.
      this._coopPurgeDead(0);
      this._coopPurgeDead(1);
      this.coopSpawnBoss();
      return { left: 0, bossSpawned: true };
    }
    for (let l = 0; l < 2; l++) if (this._coopOwner.has(l)) this.coopSpawnStage(l, this._coopStage);
    return { left: 0, stage: this._coopStage };
  }

  // Releases lane `lane` and clears out whatever is left of its current
  // stage (dead or still standing) — what _coopReleaseRun and
  // _coopEjectOnDisconnect (server/game/coop.js) call whenever a single
  // participant's own half of a run ends. Idempotent. Also clears
  // the owner's own p._coopLane, for the identical reason fearReleaseLane
  // does — _raceVisible keys isolation off it.
  coopReleaseLane(lane) {
    if (lane == null || !this._coopOwner.has(lane)) return;
    const ownerSid = this._coopOwner.get(lane);
    const owner = this.players.get(ownerSid);
    if (owner && owner._coopLane === lane) owner._coopLane = null;
    this._coopOwner.delete(lane);
    this._coopAlive.delete(lane);
    this._coopClearedLane.delete(lane);
    const removedIds = [];
    this.enemies = this.enemies.filter(e => {
      if (e.arm !== 'coop' || e.lane !== lane) return true;
      this._enemyMap.delete(e.id);
      this._forgetEnemy(e.id);
      this._releaseIdx(e);
      removedIds.push(e.id);
      return false;
    });
    if (ownerSid && removedIds.length) this.io.to(ownerSid).emit('enemiesRemoved', { ids: removedIds });
  }


  // ── Элитная фарм-зона (Elite Farm Zone 2) ──────────────────────────────
  // Unlike Coop's per-player lanes, all FARM2_PARTY_SIZE participants share
  // this one instance and its baked-in monsters (generateFarmZone2, server/
  // game/dungeon.js) — so deploy only needs to place the player at the
  // zone's shared entrance and record them as a current member. The
  // threshold-eject cascade itself (_farm2CascadeCheck, server/game/farm2.js)
  // tracks its own participant list and does not read this one.
  farm2Deploy(socketId) {
    const p = this.players.get(socketId);
    if (!p) return null;
    const spot = this._dungeon.spawn;
    p.x = spot.x; p.y = spot.y;
    p.hp = p.maxHp;
    p.cp = this._maxCpOf(p);
    p._profileRev++;
    if (!this._farm2Members) this._farm2Members = new Set();
    this._farm2Members.add(socketId);
    return { x: p.x, y: p.y };
  }

  // Called on every exit path (finished, disconnected, left the party) —
  // idempotent, safe on a socket that was never a member.
  farm2Release(socketId) {
    if (this._farm2Members) this._farm2Members.delete(socketId);
  }

  // Scatters `items` on the floor around (cx, cy) as individually claimable
  // piles and tells everyone about them. Positions are rejected if they'd
  // land in a wall so nothing spawns unreachable.
  spawnWorldDrops(items, cx, cy) {
    const now = Date.now();
    const spawned = [];
    items.forEach((item, i) => {
      // Rings of increasing radius — 62 piles in one tight cluster would
      // overlap into an unreadable heap and all get vacuumed by one player
      // standing still (pickup radius is 30px, see js/game.js).
      let x = cx, y = cy;
      for (let attempt = 0; attempt < 24; attempt++) {
        const ring = 70 + Math.floor(i / 10) * 55 + Math.random() * 45;
        const ang = Math.random() * Math.PI * 2;
        const tx = cx + Math.cos(ang) * ring, ty = cy + Math.sin(ang) * ring;
        if (!this._isWall(tx, ty)) { x = tx; y = ty; break; }
      }
      const d = { id: `wd_${++this._dropSeq}`, x, y, item, expiresAt: now + EVENT_BOSS_DROP_LIFE_MS };
      this.worldDrops.set(d.id, d);
      spawned.push(d);
    });
    if (spawned.length) this.io.to(`floor_${this.floor}`).emit('worldDropsSpawned', { drops: spawned });
    return spawned;
  }

  // Atomic claim — the Map delete is the arbitration point, so two players
  // walking over the same pile in the same tick can't both get it.
  claimWorldDrop(dropId, px, py) {
    const d = this.worldDrops.get(dropId);
    if (!d) return null;
    if (d.expiresAt <= Date.now()) { this.worldDrops.delete(dropId); return null; }
    // Server-side range check so a modified client can't hoover the map from
    // across the hub. Generous vs the client's own 30px pickup radius to
    // allow for movement latency.
    const dx = d.x - px, dy = d.y - py;
    if (dx * dx + dy * dy > 120 * 120) return null;
    this.worldDrops.delete(dropId);
    this.io.to(`floor_${this.floor}`).emit('worldDropTaken', { id: dropId });
    return d;
  }

  // Answers a client that received position deltas for enemies it has no
  // record of. Replaces what the 2s world-wide refresh used to do by accident,
  // at a fraction of the cost: one small packet to one player, only for the
  // enemies actually missing. Encoded as an ordinary gameState (players: null)
  // so the client's existing merge path handles it with no new format.
  // Drop this player's "they already have it" bookkeeping, so the next cast
  // sends every enemy in their radius as a full record. Asked for by a client
  // whose decoder lost the record behind a handle (see enemyResyncAll) — it
  // cannot name the enemy, only the fact that it can no longer follow the
  // stream.
  forgetKnownEnemies(socketId) {
    const p = this.players.get(socketId);
    if (!p) return;
    const now = Date.now();
    // One reset makes the next cast carry a full record per enemy in range —
    // the single largest packet this connection ever sends. A link bad enough
    // to keep asking must not be able to turn that into a second stream.
    if (now - (p._eResetAt || 0) < 3000) return;
    p._eResetAt = now;
    p._eKnown.clear();
    this._eResets = (this._eResets || 0) + 1;
  }

  resendEnemies(socketId, ids) {
    const p = this.players.get(socketId);
    if (!p || !Array.isArray(ids) || !ids.length) return;
    const out = [];
    const known = p._eKnown;
    for (const id of ids) {
      if (out.length >= ENEMY_RESYNC_MAX) break;
      const e = this._enemyMap.get(id);
      if (!e || e.hp <= 0) continue;
      // Same two-way rule every other enemy-list path enforces (see
      // _raceVisible) — without it, a client that somehow ended up holding an
      // id from another race10/Fear lane (e.g. a stale reference) could just
      // ask for it back and get a straight answer, bypassing every other
      // isolation check in the room.
      if (!this._raceVisible(p, e)) continue;
      out.push(_fullEnemyEntry(e));
      // Record it as sent, or the next tick would spend another full entry on
      // the same enemy before any slim delta could be used for it.
      if (known) known.set(e.id, { x: e.x, y: e.y, hp: e.hp, aggro: e.aggro, seen: this._tickNo, sent: this._tickNo, full: true });
    }
    if (!out.length) return;
    // A fresh generation number every time — the gen is an encoder cache key,
    // and reusing a tick's would serve that tick's bytes instead of these.
    this._nearEnemiesGen++;
    this.io.to(socketId).emit('gameState',
      encodeGameState(null, out, Date.now(), this._nearEnemiesGen));
  }

  worldDropSnapshot() {
    const now = Date.now();
    return [...this.worldDrops.values()].filter(d => d.expiresAt > now);
  }

  _startLoop() {
    if (this._interval) return;
    this._lastTick = Date.now();
    this._interval = setInterval(() => {
      const t0 = Date.now();
      try { this._tick(); } catch (err) { console.error(`[Room ${this.floor} tick]`, err); }
      const ms = Date.now() - t0;
      this._tickMsSum += ms;
      this._tickSamples++;
      if (ms > this._tickMsMax) this._tickMsMax = ms;
      if (ms > TICK_MS) this._tickOverruns++;
    }, TICK_MS);
  }

  _stopLoop() {
    if (!this._interval) return;
    clearInterval(this._interval);
    this._interval = null;
  }

  // Snapshot of how the loop is actually keeping up, for /health. Reading it
  // resets the window so each poll describes the interval since the last one
  // rather than an ever-flattening lifetime average.
  stats() {
    const s = {
      floor: this.floor,
      players: this.players.size,
      enemies: this.enemies.length,
      tickMsAvg: this._tickSamples ? +(this._tickMsSum / this._tickSamples).toFixed(2) : 0,
      tickMsMax: this._tickMsMax,
      tickOverruns: this._tickOverruns,
      // Поток к игрокам. txKbsTotal — весь исходящий этой комнаты, txKbsEach —
      // сколько приходится на одного: именно это число чувствует телефон.
      txKbsTotal: +(this._txBytes / 1024 / Math.max(1, (Date.now() - this._txSince) / 1000)).toFixed(1),
      txKbsEach: +(this._txBytes / 1024 / Math.max(1, (Date.now() - this._txSince) / 1000)
        / Math.max(1, this.players.size)).toFixed(2),
      txPackets: this._txPackets,
      tickSamples: this._tickSamples,
      tickBudgetMs: TICK_MS,
      // Crowd-control the room refused: out of range, no line of sight, wrong
      // instance, dead caster. handlers2/world.js increments this and its
      // comment says "see ccRefused on /health" — which was not true, because
      // nothing here reported it. A steady non-zero is either a client
      // reaching for what it cannot touch, or a range that is too tight.
      ccRefused: this.ccRefused || 0,
    };
    this.ccRefused = 0;
    this._tickMsMax = 0; this._tickMsSum = 0; this._tickSamples = 0; this._tickOverruns = 0;
    return s;
  }

  // The map as one self-contained buffer, plus a content hash naming it.
  //
  // The world is generated from a FIXED seed (see generateOpenWorld in
  // server/game/dungeon.js), so every process builds a byte-identical map:
  // the hash is stable across restarts and redeploys, which is what makes it
  // safe to serve this over HTTP with an immutable, effectively permanent
  // cache. Before this, the whole thing — 52KB of packed grid plus ~79KB of
  // room JSON — was serialized into gameStart for every single join, and a
  // join happens on every socket.io reconnect, not just at login. A restart
  // reconnects everyone at once, and 150 simultaneous joins stretched a 25ms
  // tick to 125ms.
  //
  // Layout: u32 JSON byte length, the JSON (everything except the grid), then
  // the raw packed grid. Decoded by _decodeWorldMap in js/network.js.
  get mapPayload() {
    if (this._mapPayload) return this._mapPayload;
    const d = this.dungeonData;
    const meta = { ...d, gridPacked: undefined };
    delete meta.gridPacked;
    const json = Buffer.from(JSON.stringify(meta), 'utf8');
    const head = Buffer.alloc(4);
    head.writeUInt32LE(json.length, 0);
    this._mapPayload = Buffer.concat([head, json, d.gridPacked]);
    this._mapVersion = crypto.createHash('sha1').update(this._mapPayload).digest('hex').slice(0, 12);
    return this._mapPayload;
  }

  get mapVersion() {
    if (!this._mapVersion) this.mapPayload; // builds both
    return this._mapVersion;
  }

  get dungeonData() {
    const d = this._dungeon;
    // guildWar/farmZone/arena/race10 are now only ever present on that
    // zone's own floor's own Room — each carries whatever geometry/tinting
    // bounds that floor's own dungeonData needs (see generateGuildWar/
    // generateFarmZone/generateArena/generateRace10, server/game/dungeon.js);
    // race10.bounds in particular is what lets the client tint that whole
    // floor to look like "Кровавая Башня" (_buildChunk, js/game.js). The hub
    // no longer has any of these fields at all, since its outbound pads
    // (_gwPad/_evtPad and the single _portalPad covering the arms +
    // Фарм-зона, js/game.js) only need the hub's own spawn point plus a
    // fixed offset (and, for the portal's level-gated destinations,
    // farmZoneEntry.req) — not the zone's own geometry, and pvpArena/race10
    // have no walk-in pad at all (matchmade/scheduled deploys only). this._
    // dungeon.arena/pvpArena themselves still exist on their own floor's own
    // Room internally (spawnEventBoss/deathBattleDeploy/pvpArenaDeploy read
    // them directly), just no longer part of what gets sent here.
    // returnPad exists on every "own floor, one entrance" zone (arms, Guild
    // War, Фарм-зона, arena, …) — the pad that requests a transition back to
    // the hub; armEntries/farmZoneEntry only on the hub (the outbound pads,
    // now just {req} or {dir,req} — no target x/y, each zone is its own floor).
    // coop only ever carries `bounds` here (see generateCoop's own comment)
    // — `lanes`/`boss`/`bossRoomX0` are per-run geometry Room.js reads
    // directly off this._dungeon.coop, never meant for the wire.
    return { gridPacked: this._gridPacked, rooms: d.rooms, spawn: d.spawn, w: d.w, h: d.h, safeZone: d.safeZone, armEntries: d.armEntries, farmZoneEntry: d.farmZoneEntry, farmHighEntry: d.farmHighEntry, worldEntry: d.worldEntry, abyssEntry: d.abyssEntry, dungeonEntry: d.dungeonEntry, throneEntry: d.throneEntry, throne: d.throne, returnPad: d.returnPad, bossPortal: d.bossPortal, seasonPad: d.seasonPad, corridorGates: d.corridorGates, race10: d.race10, guildWar: d.guildWar, farmZone: d.farmZone, farmHigh: d.farmHigh, farmZone2: d.farmZone2, openWorld: d.openWorld, aeMap: d.aeMap, aeEvent: d.aeEvent, classPads: d.classPads, dungeonZone: d.dungeonZone, tournamentArena: d.tournamentArena, coop: d.coop ? { bounds: d.coop.bounds, barriers: d.coop.barriers } : undefined };
  }

  _inSafeZone(x, y) {
    const sz = this._dungeon.safeZone;
    if (sz && x >= sz.x1 && x <= sz.x2 && y >= sz.y1 && y <= sz.y2) return true;
    // Война гильдий: входные комнаты, куда ставят после телепорта на этаж
    // (dungeon.js: guildWar.safeZones). PvP-режим там остаётся включённым
    // (правило этажа), но pvpAttack/pvpSkillAttack/pvpSkillCC отказывают по
    // этой же проверке.
    const gz = this._dungeon.guildWar && this._dungeon.guildWar.safeZones;
    if (gz) {
      for (let i = 0; i < gz.length; i++) {
        const z = gz[i];
        if (x >= z.x1 && x <= z.x2 && y >= z.y1 && y <= z.y2) return true;
      }
    }
    return false; // arm floors have no hub-style safe zone
  }

  isPlayerInSafeZone(socketId) {
    const p = this.players.get(socketId);
    return p ? this._inSafeZone(p.x, p.y) : false;
  }

  // The client's starting enemy list. Scoped to what's near that player for
  // the same reason the live stream is (see _collectEnemiesFor): unscoped
  // this was ~960KB of JSON on every single login, essentially all of it
  // describing enemies on the far side of the world that the very next tick
  // would prune again. Bosses are always included, wherever they are —
  // except an instance's own boss (race10) to everyone NOT in it, and vice
  // versa, same as the live stream.
  //
  // ── _eKnown means TWO things, and they are not the same ─────────────────
  // This map answers two questions, and conflating them cost a minute of
  // frozen monsters on every arrival:
  //
  //   "does this player know this enemy exists?"  — viewersOfEnemy asks this,
  //      to decide who is told the corpse fell. A player who has the enemy on
  //      screen must be told, or it stands there dead.
  //
  //   "can this player's DECODER resolve this enemy's handle?" — the delta
  //      stream asks this. The stream is binary and names enemies by a small
  //      numeric handle, and the handle→id mapping is established ONLY by a
  //      full entry in that stream (shared/netcodec.js). The client clears the
  //      mapping on every gameStart, correctly: handles belong to the room it
  //      just left.
  //
  // This snapshot rides on gameStart as JSON. It answers the first question
  // and not the second. Marking these entries plainly "known" therefore told
  // _collectEnemiesFor to send handle-only deltas for handles the client could
  // not resolve, and the decoder's answer to an unknown handle is to skip the
  // entry — silently. The monsters stayed painted wherever the snapshot left
  // them, took no damage on screen and reacted to nothing, until
  // ENEMY_REFRESH_CASTS came round: 1200 casts, once a minute, staggered per
  // enemy. Then each popped to where it had really been, one at a time.
  //
  // The client's own repair could not help either: _queueEnemyResync fires
  // only for an enemy it has no record of, and it had one — from here.
  // Nothing was missing. Only undecodable.
  //
  // So the entry is written with `full: false`: known for the first question,
  // not yet established for the second. _pushEnemyEntry sends a full record
  // the first time it sees that, and a delta from then on.
  enemySnapshot(socketId) {
    const p = socketId != null ? this.players.get(socketId) : null;
    // Клиент при gameStart сбрасывает таблицу дескрипторов целиком
    // (resetNetCodecMaps, js/network.js), поэтому всё, чего нет в снимке
    // ниже, он забудет. Раньше здесь только ДОБАВЛЯЛИ, и записи про врагов,
    // не попавших в снимок, оставались с full: true — сервер продолжал слать
    // по ним дельты с дескрипторами, которых у клиента уже нет, а декодер их
    // молча пропускает.
    //
    // Молча — потому что дельта неизвестного дескриптора отбрасывается, и
    // клиентская починка (_repairLostHandles) заводится именно от неё. Монстр,
    // который стоит на месте и никем не тронут, дельт не порождает — и не
    // чинится никогда.
    if (p) p._eKnown.clear();
    const out = [];
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.hp <= 0) continue;
      // _collectEnemiesFor (the live per-cast stream) gates every enemy on
      // this same check; without it here too, a player's very first enemy
      // list on join/reconnect — sent before the live stream's own AOI grid
      // has had a chance to run — could include a neighbouring race10/Fear
      // lane's monsters within plain AOI distance (lanes sit well inside
      // ENEMY_AOI_R apart), which is exactly what let a player standing in
      // one Fear lane target/assist into the one next door.
      if (p && !this._raceVisible(p, e)) continue;
      if (p && !e.isBoss) {
        const dx = e.x - p.x, dy = e.y - p.y;
        if (dx * dx + dy * dy > ENEMY_AOI_R2) continue;
      }
      out.push({
        id: e.id, eid: e.eid, x: e.x, y: e.y, hp: e.hp, maxHp: e.maxHp,
        name: e.name, color: e.color, size: e.size, isBoss: e.isBoss, elite: !!(e.elite || e.snowman || e.spotElite), aggro: e.aggro,
        aggroR: e.aggroR, spd: e.spd, rlvl: e.rlvl || 0,
      });
      // Known — but `full: false`. See the two meanings of _eKnown above.
      if (p) {
        p._eKnown.set(e.id, {
          x: e.x, y: e.y, hp: e.hp, aggro: e.aggro, seen: this._tickNo, full: false,
        });
      }
    }
    return out;
  }

  // Босс возрождается по абсолютному сроку (_respawnAt), а не по счётчику
  // respawnTimer: _tick() не идёт, пока на этаже никого нет (и dt в нём
  // обрезан до 0.1 с), так что счётчик отставал от настоящего времени —
  // таймер у игроков показывал одно, а босс появлялся совсем в другое время
  // (или висел на «1 мин», пока кто-нибудь не зайдёт). Возвращает true, если
  // босс только что ожил.
  _reviveBossIfDue(e) {
    if (!e || !e.isBoss || e.hp > 0 || !e._respawnAt || Date.now() < e._respawnAt) return false;
    e.hp = e.maxHp;
    e.x = e.spawnX; e.y = e.spawnY;
    e.aggro = false; e.atkTimer = 1 + Math.random(); e.hurtTimer = 0;
    e.stunTimer = 0; e.slowTimer = 0; e.defDownTimer = 0; e._atkSlowUntil = 0;
    e._slamAt = 0; e._slamNext = 0;
    e._shp = -1;
    delete e.respawnTimer;
    delete e._respawnAt;
    this.io.to(`floor_${this.floor}`).emit('bossStatus', { arm: e.arm, alive: true });
    return true;
  }

  // Админка: поднять босса этого arm прямо сейчас (Владыка Подземелья —
  // arm 'dungeon'). Живой — не трогаем. Срок «сейчас» уходит и в boss_state,
  // иначе после перезапуска сервер восстановил бы старый срок и босс снова
  // оказался бы мёртвым.
  forceReviveBoss(arm) {
    const boss = this.enemies.find(e => e.isBoss && e.arm === arm);
    if (!boss) return { error: 'Босса на этом этаже нет' };
    if (boss.hp > 0) return { alreadyAlive: true };
    const now = Date.now();
    boss._respawnAt = now;
    this._reviveBossIfDue(boss);
    if (this._onBossDeath) this._onBossDeath(arm, now);
    return { revived: true };
  }

  // ── Массовый удар босса (e.slam, DUNGEON_BOSS_SLAM) ────────────────────
  // Раз в everyMin-everyMax мс под боссом появляется круг радиуса r: всем на
  // этаже уходит 'bossSlam' (где и сколько наполняется), клиенты рисуют
  // наполняющийся красный круг. Через windupMs — удар: каждый живой игрок,
  // стоящий в круге, теряет minPct-maxPct максимального здоровья (ближний
  // бой — meleeMinPct-meleeMaxPct; мимо
  // защиты: от такого удара не закрыться, только отойти), и всем — 'bossSlamHit'.
  // Возвращает true, пока круг наполняется: в это время босс стоит.
  _bossSlamTick(e, now) {
    const S = e.slam;
    const nextIn = () => S.everyMinMs + Math.random() * (S.everyMaxMs - S.everyMinMs);
    // Круг, который начался давно и не разрешился (босс отвлёкся, ушёл
    // домой, умер), не бьёт задним числом.
    if (e._slamAt && now > e._slamAt + 1000) e._slamAt = 0;
    if (!e._slamNext) { e._slamNext = now + nextIn(); return false; }
    const floorIo = this.io.to(`floor_${this.floor}`);
    if (!e._slamAt) {
      if (now < e._slamNext) return false;
      e._slamAt = now + S.windupMs;
      e._slamX = e.x; e._slamY = e.y;
      floorIo.emit('bossSlam', { id: e.id, x: e._slamX, y: e._slamY, r: S.r, ms: S.windupMs });
      return true;
    }
    if (now < e._slamAt) return true;
    const r2 = S.r * S.r;
    for (const p of this.players.values()) {
      if (!(p.hp > 0)) continue;
      const dx = p.x - e._slamX, dy = p.y - e._slamY;
      if (dx * dx + dy * dy > r2) continue;
      const max = this._maxHpOf(p) || p.maxHp || 0;
      // Ближний бой стоит вплотную — ему свой, меньший процент.
      const melee = _charDef(p.type)?.atkType === 'melee' && S.meleeMinPct != null;
      const lo = melee ? S.meleeMinPct : S.minPct, hi = melee ? S.meleeMaxPct : S.maxPct;
      const dmg = Math.max(1, Math.round(max * (lo + Math.random() * (hi - lo))));
      p.hp = Math.max(0, p.hp - dmg);
      const sock = this._socketFor(p);
      if (sock) sock.emit('playerHurt', { id: p.socketId, hp: p.hp, dmg, atkId: e.id });
    }
    floorIo.emit('bossSlamHit', { id: e.id, x: e._slamX, y: e._slamY, r: S.r });
    e._slamAt = 0;
    e._slamNext = now + nextIn();
    return false;
  }

  // One boss per corridor (arm) — alive or, once dead, the timestamp it
  // respawns at. respawnTimer is undefined for the single tick right after
  // death (the AI loop hasn't assigned it its full duration yet), so fall
  // back to the same constant used to seed it.
  getBossStatus() {
    const status = {};
    // 'openWorld' — Владыка Мира (generateWorld), тот же механизм таймера;
    // 'dungeon' — Владыка Подземелья (generateDungeonHub), раз в сутки.
    [...ARM_NAMES, 'openWorld', 'abyss', 'throne', 'dungeon'].forEach(arm => {
      const boss = this.enemies.find(e => e.isBoss && e.arm === arm);
      if (!boss) return;
      // Срок истёк, пока комната спала без игроков, — босс жив уже сейчас.
      this._reviveBossIfDue(boss);
      if (boss.hp > 0) { status[arm] = { alive: true }; return; }
      if (!boss._respawnAt) {
        boss._respawnAt = boss.respawnTimer !== undefined
          ? Date.now() + Math.max(0, boss.respawnTimer) * 1000 : _bossRespawnAtFor(boss);
        boss.respawnTimer = Math.max(0, boss._respawnAt - Date.now()) / 1000;
      }
      const respawnIn = Math.max(0, boss._respawnAt - Date.now());
      status[arm] = { alive: false, respawnAt: boss._respawnAt, respawnIn };
    });
    return status;
  }

  // ── Поведение монстров «Пепельного края» ────────────────────────────────
  // Только обычные монстры четырёх коридоров прокачки. Боссы, событийные
  // режимы (Страх, Сотрудничество, Башня, Война гильдий), фарм-зоны с их
  // пачками и всё, что стоит намеренно (stationary, trialHarmless), живут по
  // старым правилам.
  _roams(e) {
    return !e.isBoss && !e.stationary && !e.guildWar && !e.ignoresSafeZone && !e.trialHarmless
      && !e.farmZone && !e.farmHigh && !e.farmZone2 && ROAM_ARMS.has(e.arm);
  }

  // Вместо телепорта на спавн — пешком домой. Для тех, кто не бродит, —
  // прежний мгновенный возврат (heal: с полным здоровьем, как у поводка).
  _sendHome(e, heal) {
    e.aggro = false;
    e._targetId = null;
    e._cachedTarget = null;
    if (this._roams(e)) {
      if (!e._returning) { e._returning = true; e._retT = 0; e._retBest = Infinity; e._retStuck = 0; }
      return;
    }
    e.x = e.spawnX; e.y = e.spawnY;
    if (heal) e.hp = e.maxHp;
    e._shp = -1;
  }

  // Шаг к точке со скольжением вдоль стен; true — сдвинулся.
  _stepTo(e, tx, ty, spd, dt) {
    const dx = tx - e.x, dy = ty - e.y, d = Math.hypot(dx, dy);
    if (d < 1) return false;
    const st = Math.min(d, spd * dt);
    const vx = dx / d * st, vy = dy / d * st;
    const x0 = e.x, y0 = e.y;
    if (!this._isWall(e.x + vx, e.y)) e.x += vx;
    if (!this._isWall(e.x, e.y + vy)) e.y += vy;
    return e.x !== x0 || e.y !== y0;
  }

  // Возврат домой: со своей скоростью, по 30% здоровья в секунду. Упёрся в
  // стену и не приближается — тогда, как раньше, на спавн мгновенно, но
  // только когда рядом никого: путей монстры не ищут, а прыжок на глазах у
  // игрока — ровно то, на что жаловались (dev/aggro-check.js).
  _returnHome(e, dt, watched) {
    e._retT += dt;
    if (e.hp < e.maxHp) e.hp = Math.min(e.maxHp, e.hp + e.maxHp * 0.3 * dt);
    const d = Math.hypot(e.spawnX - e.x, e.spawnY - e.y);
    if (d < e._retBest - 1) { e._retBest = d; e._retStuck = 0; } else e._retStuck += dt;
    if (d < 1) { this._homeArrived(e); return; }
    if ((e._retStuck > 1.5 || e._retT > 8) && !watched) {
      e.x = e.spawnX; e.y = e.spawnY;
      this._homeArrived(e);
      return;
    }
    this._stepTo(e, e.spawnX, e.spawnY, e.spd, dt);
  }
  _homeArrived(e) {
    e.hp = e.maxHp;
    e._returning = false; e._wt = 1 + Math.random() * 2; e._wx = null;
    e._shp = -1;
  }

  // Покой: раз в 2–5 с — новая точка в 70 px от спавна, к ней шагом на
  // трети скорости. Точка в стене не выбирается.
  _wander(e, dt) {
    e._wt = (e._wt == null ? Math.random() * 3 : e._wt) - dt;
    if (e._wt <= 0) {
      e._wt = 2 + Math.random() * 3;
      const wx = e.spawnX + (Math.random() * 2 - 1) * WANDER_R, wy = e.spawnY + (Math.random() * 2 - 1) * WANDER_R;
      if (!this._isWall(wx, wy)) { e._wx = wx; e._wy = wy; }
    }
    if (e._wx == null) return;
    if (Math.hypot(e._wx - e.x, e._wy - e.y) > 8) {
      if (!this._stepTo(e, e._wx, e._wy, e.spd * 0.35, dt)) { e._wx = e.x; e._wy = e.y; }
    }
  }

  _isWall(x, y) {
    const d = this._dungeon;
    const tx = Math.floor(x / TILE), ty = Math.floor(y / TILE);
    if (tx < 0 || ty < 0 || tx >= d.w || ty >= d.h) return true;
    return d.grid[ty][tx] === WALL;
  }

  // Public form of _isWall, for the reconnect path in server/index.js: a
  // stored position is only worth restoring if it is still somewhere this
  // floor can be stood on. The map is generated from a fixed seed and so does
  // not change between deploys, but a position saved on one floor must never
  // be applied on another (an arm's coordinates are far outside the hub's
  // 68x68 grid), and a restore that drops someone inside geometry is worse
  // than one that puts them on the spawn.
  // Восстановление сохранённой позиции при входе. На открытых этажах
  // «Пепельного края» (aeMap) координаты, сохранённые на старой раскладке
  // коридоров, указывают в случайное место новой карты — и могут поставить
  // героя прямо в кучку монстров не по уровню. Туда — только если ни один
  // спот рядом не сильнее героя больше чем на 3 уровня; иначе — вход.
  canRestoreAt(x, y, lvl) {
    if (!this.canStandAt(x, y)) return false;
    const m = this._dungeon.aeMap;
    if (!m || !m.spots) return true;
    const L = Number(lvl) || 1;
    if (spotGateLockedAt(m.spots, x, y, L)) return false;   // закрытый по уровню спот
    return !m.spots.some(sp => sp.lvl[0] > L + 3 && Math.hypot(sp.x - x, sp.y - y) < sp.r + 6 * TILE);
  }

  // Закрытый для этого уровня спот в точке (x, y) или null (spotGateLockedAt).
  _spotGateAt(x, y, lvl) {
    const m = this._dungeon && this._dungeon.aeMap;
    return m && m.spots ? spotGateLockedAt(m.spots, x, y, lvl) : null;
  }
  // Монстр в закрытом спот-круге, а игрок снаружи: бить нельзя (лучник не
  // фармит закрытый спот из-за черты). Монстр, вышедший из круга за игроком, —
  // уже снаружи, и отбиться от него можно.
  _spotGateBlocksHit(p, enemy) {
    return !!this._spotGateAt(enemy.x, enemy.y, p.lvl) && !this._spotGateAt(p.x, p.y, p.lvl);
  }

  canStandAt(x, y) {
    return Number.isFinite(x) && Number.isFinite(y) && !this._isWall(x, y);
  }

  // Same sampling algorithm as the client's hasLOS() (combat.js) — kept in
  // lockstep so a shot the client thinks is clear doesn't get rejected here.
  // ── Кровавая Башня: lane isolation ────────────────────────────────────────
  // Lanes sit RACE10_LANE_PITCH (5 tiles = 200px) apart and monsters aggro out
  // to 230px, so on distance alone a monster reaches two rows either side —
  // straight through a solid wall. The line-of-sight test only gates the FIRST
  // aggro, and losing sight never drops it (a deliberate rule everywhere else
  // in the world), so a monster pulled by its own runner would then chase
  // whoever was nearest afterwards, wall or no wall, and stand there grinding
  // into it. The same radius on the client's side is what let a player's
  // auto-target lock a monster in the next corridor and run at it.
  //
  // Distance can't separate corridors, so identity does: every corridor
  // monster carries the lane it was generated in, every entrant carries the
  // lane they were deployed into, and the two only interact when those match.
  // Both the AI's target search and the per-player enemy stream go through
  // these, so a monster in another lane is not merely unreachable — the client
  // is never told it exists, and therefore cannot target it.
  //
  // The boss is deliberately laneless: it stands in the one shared room every
  // corridor opens into, and every entrant must be able to see and fight it.
  // Also covers Страх (Fear) and Сотрудничество (Coop): their lanes are
  // isolated by the same rule, just keyed off p._fearLane/e.arm === 'fear'
  // and p._coopLane/e.arm === 'coop' instead of the tower's own fields — a
  // player can only ever be in at most one of the three instance types at
  // once, so the checks never overlap. Coop's own boss is laneless for the
  // identical reason the tower's is: both participants converge on it.
  _raceVisible(p, e) {
    if (e.arm === 'race10') return p._raceLane != null && (e.lane == null || e.lane === p._raceLane);
    if (e.arm === 'fear') return p._fearLane != null && (e.lane == null || e.lane === p._fearLane);
    if (e.arm === 'coop') return p._coopLane != null && (e.lane == null || e.lane === p._coopLane);
    return p._raceLane == null && p._fearLane == null && p._coopLane == null;
  }

  // The composite lane identity used to scope visual fan-out (nearbyPlayerIds/
  // queueProjectile/queueAoe/laneOf) — distinguishes "not in any instance",
  // "tower lane N" and "Fear lane N" with one comparable value, since a raw
  // _raceLane number and a raw _fearLane number would otherwise collide (lane
  // 0 of one instance type must never see lane 0 of the other).
  //
  // A race10 racer past bossRoomX0 shares one key with every other racer
  // there, regardless of which lane they ran — same "laneless" treatment the
  // boss itself already gets (_raceVisible's `e.lane == null` clause). Without
  // this every entrant kept their own per-lane key for the whole race,
  // including inside the one room every lane opens into, so racers never saw
  // each other even standing shoulder to shoulder on the same boss — every
  // corridor still isolates its own lane from the one next door, this only
  // stops isolating players from each other once they've actually converged.
  _playerLaneKey(p) {
    if (p._raceLane != null) {
      const race = this._dungeon.race10;
      if (race && p.x >= race.bossRoomX0) return 'race10boss';
      return 'r' + p._raceLane;
    }
    if (p._fearLane != null) return 'f' + p._fearLane;
    // Same convergence treatment as race10: once a Coop participant reaches
    // the shared boss room both lanes open into, they share one key with
    // their partner regardless of which lane they each ran — the whole
    // point of a co-op finish is fighting the boss together, visibly.
    if (p._coopLane != null) {
      const coop = this._dungeon.coop;
      if (coop && p.x >= coop.bossRoomX0) return 'coopboss';
      return 'c' + p._coopLane;
    }
    return null;
  }

  // Authoritative check backing the client-side _raceUnselectable (js/
  // input.js) — partyInvite/requestPlayerProfile (server/index.js) go
  // through this rather than trusting a client to only ever ask about
  // someone it was actually offered as a target, since race10 racers are now
  // streamed to each other across lanes (see the pIsRacer exception above)
  // purely to be visible, not to be interacted with. Same lane, not racing
  // at all, or both already converged on the shared boss room are all fine;
  // two different corridors still isn't, same rule _playerLaneKey applies.
  racePairAllowed(aSocketId, bSocketId) {
    const a = this.players.get(aSocketId), b = this.players.get(bSocketId);
    if (!a || !b) return false;
    if (a._raceLane == null || b._raceLane == null || a._raceLane === b._raceLane) return true;
    const race = this._dungeon.race10;
    return !!race && a.x >= race.bossRoomX0 && b.x >= race.bossRoomX0;
  }

  // Nearest standable point to (x, y), searched outward in rings of whole
  // tiles. Used by every path that PLACES a player rather than moving them —
  // spawn, respawn, teleport, arena deploy — so a destination that happens to
  // fall on geometry becomes the nearest valid spot instead of a player stuck
  // inside a wall.
  //
  // Bounded at 8 tiles: past that the destination is wrong in a way nudging
  // cannot fix, and the caller should be told rather than have the player
  // silently relocated across the map.
  _nearestWalkable(x, y, maxRings = 8) {
    if (!this._isWall(x, y)) return { x, y, moved: false };
    for (let r = 1; r <= maxRings; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          // Ring only — the interior was covered by a smaller r.
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const nx = x + dx * TILE, ny = y + dy * TILE;
          if (!this._isWall(nx, ny)) return { x: nx, y: ny, moved: true };
        }
      }
    }
    return null;
  }

  _hasLOS(x1, y1, x2, y2) {
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    if (len < 1) return true;
    const steps = Math.ceil(len / (TILE * 0.45));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      if (this._isWall(x1 + dx * t, y1 + dy * t)) return false;
    }
    return true;
  }

  _tick() {
    const now = Date.now();
    const dt = Math.min((now - this._lastTick) / 1000, 0.1);
    this._lastTick = now;
    if (this.players.size === 0) return;

    const nearPlayers = this._nearPlayersBuf;
    const nearEnemies = this._nearEnemiesBuf;
    // Built every tick, not just on cast ticks: the enemy AI's closest-target
    // search queries it too, and that runs at the full 40Hz. It replaces the
    // flat alive-players array the AI used to scan end-to-end per enemy, so
    // that array is no longer built at all.
    this._rebuildPlayerGrid();

    // Detect players entering the safe zone — reset only enemies chasing them.
    // Collect the transitions first and make at most ONE pass over the enemy
    // list for the whole set: this used to run a full enemies.forEach per
    // entering player, so a group of ten stepping into the hub on the same
    // tick cost ten sweeps of ~4500 enemies inside a 25ms budget.
    let entered = null;
    const armPresent = this._armPresent;
    armPresent.clear();
    const gw = this._dungeon.guildWar;
    this.players.forEach(p => {
      // Раньше регенерации намеренно: лечение Нёрба помечает _hpDirty, а
      // отправляет полосу здоровья именно _regenTick — в обратном порядке
      // синхронизация уехала бы тиком позже.
      this._petSkillTick(p, now);
      this._regenTick(p, dt, now);
      this._cpTick(p, dt, now);
      const nowIn = this._inSafeZone(p.x, p.y);
      if (nowIn && !p._wasInSafeZone) (entered || (entered = new Set())).add(p.socketId);
      p._wasInSafeZone = nowIn;
      // Arms are stacked by Y with no overlap (see dungeon.js's armBounds
      // comment) — at most one of these can match, so break on the first hit.
      // armBounds no longer exists on any floor's dungeon now that each arm
      // is its own floor/Room (a floor's enemies already belong to just that
      // one arm, or to none) — this whole presence-culling optimization is
      // dead weight post-split, kept only as a no-op guard for now rather
      // than ripping out its two callers below in the same pass.
      if (this._armBounds) {
        for (let i = 0; i < ARM_NAMES.length; i++) {
          const b = this._armBounds[ARM_NAMES[i]];
          if (p.y >= b.y0 && p.y < b.y1) { armPresent.add(ARM_NAMES[i]); break; }
        }
      }
      // Guild War: pvpMode is driven continuously off live position, for as
      // long as a player is physically inside the zone bounds — unlike every
      // other zone's pvpMode flip (duel toggle, arena deploy, hub eviction),
      // all of which are one-shot events. Leaving turns it back off; nobody
      // can walk in already mid-duel, so this can never clobber a real one.
      // Трон LIBERTY🗽 — ПК на всём этаже, всегда (правило места, как в
      // зоне войны гильдий): включается сам и не выключается.
      if (this._dungeon.throne && (!p._pvpZone || !p.pvpMode)) {
        p._pvpZone = true;
        p.pvpMode = true;
        p._profileRev++;
        this.io.to(p.socketId).emit('pvpModeSync', { pvpMode: true });
      }
      // Бои гильдий на равных (отзыв: «может стоит сделать их по аналогии с
      // 30к бм»): пока окно открыто, у каждого на этаже статы Арены Хаоса
      // (chaosStatsFor, server/game/arena3.js) — один раз на запись в
      // комнате; _eqLock не даёт сессии вернуть настоящие. Выход/смерть
      // уводят с этажа, и новая запись снова со своими статами.
      if (gw && p.type && !p._eqLock && this._gwEqStats && this._gwIsOpen && this._gwIsOpen()) {
        const st = this._gwEqStats(p.type);
        if (st && this.setChaosStats(p.socketId, st)) {
          const maxHp = this._maxHpOf(p);
          this.setPlayerHp(p.socketId, maxHp);
          this.io.to(p.socketId).emit('gwEq', { eq: { level: st.level, atk: st.atk, def: st.def, maxHp,
            critChance: st.critChance, critPower: st.critPower, atkSpeed: st.atkSpeed, bm: 30000 }, hp: maxHp });
        }
      }
      if (gw) {
        const nowInGw = p.x >= gw.bounds.x0 * TILE && p.x < gw.bounds.x1 * TILE
                      && p.y >= gw.bounds.y0 * TILE && p.y < gw.bounds.y1 * TILE;
        // Сравнение по ДВУМ величинам, а не по одной. Раньше здесь стояло
        // только `nowInGw !== p._guildWarZone`, то есть флаг чинился ровно на
        // переходе через границу — а внутри зоны его мог сбросить кто угодно:
        // ручной переключатель ПК, автоматическое выключение в безопасной зоне
        // на другом этаже, старый пакет setPvpMode. После этого игрок стоял в
        // замке без ПК до тех пор, пока не выйдет и не зайдёт снова: «ПК то
        // врубалось, то вырубалось».
        //
        // Внутри зоны PvP — правило места, а не выбор игрока, поэтому оно
        // подтверждается каждый тик, пока не совпадёт.
        if (nowInGw !== !!p._guildWarZone || p.pvpMode !== nowInGw) {
          p._guildWarZone = nowInGw;
          p.pvpMode = nowInGw;
          p._profileRev++;
          // gameState never carries a player's own entry back to their own
          // socket (js/network.js's handler returns early on p.id === myId,
          // since every other field there is echoed from elsewhere) — so
          // this flip needs its own explicit push, or the local client never
          // finds out its own pvpMode changed and can neither attack nor be
          // attacked despite the server already treating it as live PvP.
          this.io.to(p.socketId).emit('pvpModeSync', { pvpMode: nowInGw });
        }
      }
    });
    if (entered) {
      for (let i = 0; i < this.enemies.length; i++) {
        const e = this.enemies[i];
        if (e.hp <= 0 || e.ignoresSafeZone) continue; // event boss chases into the hub
        if (!e._targetId || !entered.has(e._targetId)) continue;
        this._sendHome(e, false);
      }
    }

    // Enemy AI + respawn
    this._aiTickNo++;
    this.enemies.forEach(e => {
      if (e.hp <= 0) {
        // Guild War tower: same reasoning — the capture branch in
        // attackEnemy/skillAttackEnemy resets its hp to maxHp in the same
        // tick it would otherwise hit 0, so this is a defensive no-op in
        // practice, not a real path.
        if (e.guildWar) return;
        // Race10 boss: same reasoning — server/index.js ends the race and
        // calls despawnRaceBoss() in the same tick it dies (no loot table,
        // the reward is a Liberty payout to whoever dealt it the most damage).
        if (e.raceBoss) return;
        // Race10 corridor monsters: stay dead until resetRaceMonsters() revives
        // the whole lane for the next race — a 12s auto-respawn (the normal
        // rule below) would let an early kill come back mid-run and the
        // client's "all dead" barrier check (js/game.js) would never pass.
        if (e.arm === 'race10') return;
        // Fear wave monsters: same reasoning — stay dead until the wave
        // clears and fearReleaseLane purges them (or fearSpawnWave replaces
        // them with the next wave's fresh batch). A 12s auto-respawn here
        // would let an early kill silently come back and never let
        // fearRegisterKill's count reach zero.
        if (e.arm === 'fear') return;
        // Coop boss: same reasoning as the race10 boss — server/index.js
        // grants its fixed reward and ends the run for both participants in
        // the same tick it dies, no loot table needed here.
        if (e.coopBoss) return;
        // Coop stage monsters: same reasoning as Fear's wave monsters — stay
        // dead until both lanes clear the stage (coopRegisterKill) and
        // coopSpawnStage lays down the next batch, or the lane is released.
        if (e.arm === 'coop') return;
        // Элитный монстр сезонного крыла: не воскресает на месте. Его убирают
        // с этажа, а следующего — через 60-70 минут и, возможно, в другом
        // крыле — заводит общий на весь сервер планировщик (server/game/
        // elite.js), которому здесь и сообщается о смерти.
        // Снеговик: убирается, о смерти узнаёт планировщик (server/game/snowman.js).
        if (e.snowRush) {
          if (!e._evtRemove) {
            e._evtRemove = true;
            this._evtPurge = true;
            const cb = e._onRushGone; e._onRushGone = null;
            if (cb) { try { cb(this.floor, e); } catch (err) { console.error('[snowrush] onGone:', err.message); } }
          }
          return;
        }
        if (e.snowman) {
          if (!e._evtRemove) {
            e._evtRemove = true;
            this._evtPurge = true;
            if (this._snowmanId === e.id) this._snowmanId = null;
            const cb = this._onSnowmanDeath;
            this._onSnowmanDeath = null;
            if (cb) { try { cb(this.floor, e); } catch (err) { console.error('[snowman] onDeath:', err.message); } }
          }
          return;
        }
        if (e.elite) {
          if (!e._evtRemove) {
            e._evtRemove = true;
            this._evtPurge = true;
            if (this._eliteId === e.id) this._eliteId = null;
            const cb = this._onEliteDeath;
            this._onEliteDeath = null;
            if (cb) { try { cb(this.floor, e); } catch (err) { console.error('[elite] onDeath:', err.message); } }
          }
          return;
        }
        // Event boss: drop its whole loot table on the floor for everyone and
        // remove it for good. Unlike the per-arm bosses it never respawns on
        // a timer — only another admin summon brings it back. _evtLooted
        // guards against the drop firing twice before the removal below runs.
        if (e.ignoresSafeZone) {
          if (!e._evtLooted) {
            e._evtLooted = true;
            this.spawnWorldDrops(rollEventBossDrops(), e.x, e.y);
            this.io.to(`floor_${this.floor}`).emit('eventBossDefeated', {});
            e._evtRemove = true; // purged after this forEach, see below
            this._evtPurge = true;
          }
          return;
        }
        // Defensive fallback only — attackEnemy/skillAttackEnemy already
        // assign a per-arm boss's respawnTimer (and persist it) the instant
        // it dies, so this branch only ever fires for regular enemies' 12s
        // timer, or for a boss killed through some other path.
        if (e.respawnTimer === undefined) {
          // respawnS — свой срок у монстра (Подземелье опыта: XPD_RESPAWN_S);
          // монстр спота — вдвое быстрее прежних 12 с (SPOT_RESPAWN_S).
          e.respawnTimer = e.respawnS || (e.spot ? SPOT_RESPAWN_S : 12);
          if (e.isBoss) {
            e._respawnAt = _bossRespawnAtFor(e);
            e.respawnTimer = Math.max(0, e._respawnAt - Date.now()) / 1000;
            if (this._onBossDeath) this._onBossDeath(e.arm, e._respawnAt);
          }
          return;
        }
        if (e.isBoss && e._respawnAt) { this._reviveBossIfDue(e); return; }
        e.respawnTimer -= dt;
        if (e.respawnTimer <= 0) {
          this._rollSpotElite(e);
          e.hp = e.maxHp;
          e.x = e.spawnX; e.y = e.spawnY;
          e.aggro = false; e.atkTimer = 1 + Math.random(); e.hurtTimer = 0;
          e.stunTimer = 0; e.slowTimer = 0; e.defDownTimer = 0; e._atkSlowUntil = 0;
          e._returning = false; e._wx = null;
          e._shp = -1;
          delete e.respawnTimer;
          if (e.isBoss) this.io.to(`floor_${this.floor}`).emit('bossStatus', { arm: e.arm, alive: true });
        }
        return;
      }

      // Guild War tower: stationary for the Room's entire lifetime — no
      // targeting, no movement, no attack, no leash. Damage/capture applies
      // via attackEnemy/skillAttackEnemy, which don't go through this loop.
      // Снеговик — так же: стоит, не бьёт, не возвращается домой.
      if (e.guildWar || e.snowman) return;

      // Corridor monsters while no race is running: there is nobody inside the
      // tower to see, so the target search below can only ever come back empty.
      // Skipping them outright is what makes a large number of pre-generated
      // lanes free — with RACE10_LANES lanes at 120 monsters each they are a
      // sizeable share of the world's enemies, and every one of them was being
      // walked 40 times a second to answer "is anyone near?" with "no".
      if (e.arm === 'race10' && !e.raceBoss && (!this._raceActive || !this._raceActiveLanes.has(e.lane))) return;

      // Same idea, applied to the 4 open-world arms: a regular (non-boss)
      // enemy whose arm currently has zero players can't have anyone to
      // aggro onto or be seen by (armPresent is recomputed every tick above,
      // from live player positions) — skip its target search/movement/attack
      // entirely. Bosses are excluded: there are only 4 of them, so the cost
      // is negligible, and skipping would also skip their leash/respawn-
      // adjacent state below in ways not worth reasoning about here.
      if (!e.isBoss && this._armBounds && this._armBounds[e.arm] && !armPresent.has(e.arm)) return;

      // Tick CC timers
      if ((e.stunTimer || 0) > 0) { e.stunTimer -= dt; return; }
      if ((e.slowTimer || 0) > 0) e.slowTimer -= dt;
      if ((e.defDownTimer || 0) > 0) e.defDownTimer -= dt;

      // Find closest alive player not in safe zone, not invisible — but only
      // actually re-scan every AI_TARGET_SEARCH_EVERY ticks (see its comment
      // above); otherwise reuse the cached target as long as it's still
      // eligible, so a stale reference never keeps an enemy chasing someone
      // who died/vanished/hid for multiple ticks.
      // The event boss (shared/definitions.js EVENT_BOSS) is summoned INTO the
      // hub, which is the safe zone — the normal rules would leave it with no
      // eligible target forever. It alone may target players standing there;
      // every other enemy still skips them, so the hub stays safe from
      // everything except this one deliberate world event.
      const _sz = !e.ignoresSafeZone;
      const cached = e._cachedTarget;
      const cachedStillValid = cached && cached.hp > 0 && this.players.get(cached.socketId) === cached &&
        !(_sz && this._inSafeZone(cached.x, cached.y)) && !cached._invis && !adminInvis.isOn(cached.telegramId);
      const dueForSearch = (e._idx % AI_TARGET_SEARCH_EVERY) === (this._aiTickNo % AI_TARGET_SEARCH_EVERY);
      let closest = cachedStillValid ? cached : null;
      if (dueForSearch || !cachedStillValid) {
        closest = this._closestTargetFor(e, _sz);
        e._cachedTarget = closest;
      }
      const closestD2 = closest ? (closest.x - e.x) * (closest.x - e.x) + (closest.y - e.y) * (closest.y - e.y) : Infinity;
      // No eligible target anywhere in the room (e.g. a solo player just
      // died, or everyone left/entered a safe zone) — snap straight back to
      // spawn instead of freezing mid-chase wherever it happened to be. The
      // enemy only ever moves while aggro is true, so this is the only place
      // that state needs resetting; without it an enemy could sit stalled
      // off its spawn point indefinitely, only recovering once some other
      // player later wanders close enough to re-target it.
      if (!closest) {
        e._targetId = null;
        if (e.aggro && !e.ignoresSafeZone) this._sendHome(e, false);
        if (e.ignoresSafeZone) e.aggro = false;
        if (e._returning) this._returnHome(e, dt, false);
        else if (this._roams(e)) this._wander(e, dt);
        return;
      }
      e._targetId = closest.socketId;

      const closestD = Math.sqrt(closestD2);

      // Only trigger aggro with a clear line of sight — an enemy on the
      // other side of a wall within radius shouldn't wake up and start
      // charging at a player it can't actually see. Losing LOS after
      // aggro doesn't cancel it (still purely distance-gated below) so a
      // player briefly ducking behind a corner mid-chase doesn't flicker
      // the enemy off and on.
      // `!e.aggro` first: losing LOS never cancels aggro (see above), so once
      // an enemy is awake the sampled wall-walk in _hasLOS can only ever
      // re-confirm what's already true. Skipping it there takes the single
      // most expensive call in this loop off every already-chasing enemy,
      // every tick — which in a busy arm is most of them.
      //
      // farmZone/farmZone2 are excluded from this self-pull trigger (farmHigh —
      // «Фарм зона 2» у игроков — больше нет: она агрессивная)
      // explicitly rather than via aggroR:0 — zeroing aggroR used to also
      // zero the de-aggro leash below (aggroR * 2.2), which reset aggro back
      // to false the very next tick after attackEnemy/skillAttackEnemy set
      // it, so a farm-zone monster could set its own hp/target but could
      // never actually swing back. It keeps a normal aggroR purely for that
      // leash distance. farmZone2's own monsters stand in packs
      // (packMateIds, generateFarmZone2) that wake together on a hit
      // instead — see _wakePack — but never wake on proximity alone.
      // `passive` — лоу-споты Мира (generateWorld): та же логика, пачка
      // просыпается только от удара.
      // Удар по монстру (attackEnemy ставит aggro) прерывает возврат домой;
      // сам по себе идущий домой не оглядывается, как в «Пепельном крае».
      if (e.aggro && e._returning) e._returning = false;
      // Фарм зона 2 (farmHigh, вместе с её сезонным крылом) — агрессивная:
      // монстр сам бросается на подошедшего, как в открытом мире.
      if (!e.aggro && !e._returning && !e.farmZone && !e.farmZone2 && !e.passive && !e.trialHarmless && closestD < e.aggroR && this._hasLOS(e.x, e.y, closest.x, closest.y)) e.aggro = true;
      // Same immediate-teleport-home as above: the closest remaining player
      // isn't necessarily near THIS enemy (they could be dead here and the
      // "closest" is someone else across the floor) — de-aggroing shouldn't
      // leave the enemy stranded wherever the chase ended.
      if (closestD > e.aggroR * 2.2 && e.aggro && !e.ignoresSafeZone) this._sendHome(e, false);
      if (!e.aggro) {
        if (e._returning) this._returnHome(e, dt, closestD < ENEMY_AOI_R);
        else if (this._roams(e)) this._wander(e, dt);
      }

      // trialHarmless gates the WHOLE block, not just the self-aggro trigger
      // above: attackEnemy/skillAttackEnemy set `enemy.aggro = true`
      // unconditionally on any hit, so a trial monster the player swings at
      // would otherwise wake up anyway. Skipping the block here is what
      // actually keeps it standing still and harmless no matter how aggro got
      // set — see trialSpawnMonsters' own comment for why atk:0 alone isn't
      // enough.
      if (e.aggro && !e.trialHarmless) {
        // Массовый удар (Владыка Подземелья): пока круг наполняется, босс
        // стоит и не бьёт обычными ударами.
        if (e.slam && this._bossSlamTick(e, now)) return;
        // `stationary` holds an enemy on its spawn point while leaving the
        // rest of its behaviour alone — it still aggros, still swings at
        // anyone who steps into reach. Used by the tower's boss (see
        // spawnRaceBoss); everything else moves as before.
        // e.atkRange (Подземелье's Lich guards — "дальность как у лучника",
        // shared/definitions.js's DUNGEON_LICH) makes this a RANGED monster: it
        // stops closing once it's within striking distance instead of
        // walking all the way up to melee, and that same distance (not
        // e.size + 20 below) is what lets it actually swing from there.
        // e.atkCdMult (also DUNGEON_LICH's own — "скорость атаки в 2 раза
        // быстрее обычных монстров") scales the cooldown every monster's
        // swing rolls, so it stays generic rather than a Подземелье-only branch.
        const atkReach = e.atkRange || (e.size + 20);
        const chaseStopD = e.atkRange ? Math.max(e.atkRange - 20, e.size + 14) : e.size + 14;
        if (!e.stationary && closestD > chaseStopD) {
          // Замедление навыка (×0.35) и складное от ударов Танка/РС — берётся
          // сильнейшее.
          let spdMult = (e.slowTimer || 0) > 0 ? 0.35 : 1;
          if ((e._atkSlowUntil || 0) > now) spdMult = Math.min(spdMult, 1 - (e._atkSlowPct || 0));
          const nx = (closest.x - e.x) / closestD;
          const ny = (closest.y - e.y) / closestD;
          const evx = nx * e.spd * spdMult * dt, evy = ny * e.spd * spdMult * dt;
          if (!this._isWall(e.x + evx, e.y)) e.x += evx;
          if (!this._isWall(e.x, e.y + evy)) e.y += evy;
        }
        if (e.atkAnimTimer > 0) e.atkAnimTimer -= dt;
        e.atkTimer -= dt;
        if (closestD < atkReach && e.atkTimer <= 0) {
          e.atkTimer = (1.4 + Math.random() * 0.6) * (e.atkCdMult || 1);
          e.atkAnimTimer = 0.9;
          e._atkPulse = true;
          // Через _defOf, а не напрямую: щиты и барьеры существуют только в
          // окне на сервере, и это единственное место, где они могут
          // подействовать на входящий урон.
          // Округляется по той же причине, что и урон игрока: _defOf множит
          // целую защиту на дробный множитель бафа, и без этого дробным
          // становилось здоровье игрока — а оно уезжает в базу в целую колонку.
          // Владыка Подземелья: ближнему бою защита ×DUNGEON_BOSS_MELEE_DEF_MULT.
          let _vDef = this._defOf(closest);
          if ((e.dungeonBoss || e.epicBoss) && _charDef(closest.type)?.atkType === 'melee') _vDef *= DUNGEON_BOSS_MELEE_DEF_MULT;
          let dmg;
          if (e.mirrorPvp) {
            // Отражение бьёт как игрок: доля защиты и крит, раз в
            // MIRROR_SKILL_EVERY_MS — удар навыком.
            let mult = 1;
            if (!e._mirSkillAt) e._mirSkillAt = now + MIRROR_SKILL_EVERY_MS * (0.5 + Math.random() * 0.5);
            else if (now >= e._mirSkillAt) { mult = MIRROR_SKILL_MULT; e._mirSkillAt = now + MIRROR_SKILL_EVERY_MS; }
            const base = _pvpBase(e.atk, this._pvpDefOf(closest), mult, pvpDamageMult(e.rlvl, closest.lvl));
            dmg = _critDmg(base, e.critChance, e.critPower).dmg;
          } else dmg = Math.max(1, Math.round(e.atk - _vDef));
          closest.hp = Math.max(0, closest.hp - dmg);
          // Straight down the victim's own socket, not io.to(id): the room
          // form builds a BroadcastOperator plus a rooms Set on every call,
          // and this runs inside the 40Hz AI loop on every monster swing —
          // the same reasoning the gameState emit below already follows.
          const vsock = this._socketFor(closest);
          // atkId: lets the victim's client resync this specific enemy's
          // position (see _queueEnemyResync in js/network.js) the instant a
          // hit lands from one it either doesn't know or hasn't heard from
          // recently — the gameState position stream is volatile (Room.js's
          // per-cast emit above) and can silently drop on a bad connection
          // while this reliable emit still gets through, which otherwise
          // reads as "the monster is standing still/far away but still
          // hitting me" until the next periodic full refresh (up to
          // ENEMY_REFRESH_CASTS ticks away).
          if (vsock) vsock.emit('playerHurt', { id: closest.socketId, hp: closest.hp, dmg, atkId: e.id });
          // Смерть в Сотрудничестве заканчивает забег у обоих — это решает
          // server/game/coop.js (onCoopDeath ставит _createCoopRoom). Без
          // этого напарник ждал на «Дождитесь напарника», пока погибший не
          // нажмёт «Возродиться», а не нажать он мог сколько угодно.
          if (closest.hp <= 0 && closest._coopLane != null && this.onCoopDeath) this.onCoopDeath(closest.socketId);
        }
      }

      // Leash: too far from spawn → full HP reset back to spawn. Skipped for
      // the event boss: LEASH_R2 is only 420px and the hub is 48 tiles across,
      // so players circling it would repeatedly reset its 100k HP to full.
      //
      // Also skipped for Fear (arm === 'fear'): this is a separate mechanism
      // from the aggroR*2.2 de-aggro/target-search radius above, which is the
      // one FEAR_AGGRO_R (500) was widened for — that fix left this flat,
      // aggro-independent 420px check untouched. A Fear hall's own diagonal
      // is ~679px (12 tiles) and monsters spawn up to ~190px off-centre
      // (FEAR_SPAWN_RING_MAX), so simply fighting across the room — completely
      // ordinary play against a 20-monster swarm in a sealed 12-tile room —
      // routinely exceeds 420px from a monster's spawn point. It would then
      // snap back to its spawn tile at full HP mid-fight: damage already
      // dealt undone and the monster gone from wherever the player was just
      // fighting it, which is exactly the "monsters disappear" symptom. Same
      // "nowhere to drag anything in a sealed room" reasoning as the aggroR
      // widening — the hall has walls, so there's nothing left for a leash to
      // protect against here.
      // Also skipped for Coop (arm === 'coop'): its stage rooms (16 tiles,
      // ~906px diagonal) are themselves bigger than this flat 420px radius,
      // so ordinary play chasing a scattered monster across one room would
      // trip the exact same "snaps back mid-fight" symptom Fear's own
      // exemption above describes.
      // And for both farm zones, for exactly that reason — they were simply
      // missed when Fear and Coop got theirs. Фарм-зона's rooms are 16 tiles
      // (640px), the same size as Coop's; Элитная фарм-зона's are 30 tiles
      // (1200px), nearly three times this radius, and its monsters move at
      // FARM2_SPD_MULT (2x) in packs of 4 that wake together. Fighting one
      // pack across its own room is ordinary play there and routinely ends up
      // more than 420px from where the pack spawned — at which point every
      // monster in it healed to full and teleported back to its spawn tile
      // mid-fight, which from the player's side is the damage they had just
      // done being undone and the pack vanishing out of the fight. Both zones
      // are sealed floors with nowhere to drag anything to, so the de-aggro
      // leash above (aggroR * 2.2, which still applies) is the only leash
      // either one needs — same reasoning as Fear's and Coop's exemptions.
      const ldx = e.x - e.spawnX, ldy = e.y - e.spawnY;
      if (!e.ignoresSafeZone && e.arm !== 'fear' && e.arm !== 'coop' &&
          !e.farmZone && !e.farmHigh && !e.farmZone2 && !e._returning && ldx * ldx + ldy * ldy > LEASH_R2) {
        this._sendHome(e, true);
      }
    });

    // Drop a defeated event boss out of the world for good. Deferred to here
    // because splicing this.enemies inside the forEach above would skip an
    // element.
    if (this._evtPurge) {
      this._evtPurge = false;
      this.enemies = this.enemies.filter(e => {
        if (!e._evtRemove) return true;
        this._enemyMap.delete(e.id);
        this._forgetEnemy(e.id);
        this._releaseIdx(e);
        return false;
      });
    }

    // Expire ground loot nobody picked up in time.
    if (this.worldDrops.size) {
      const expired = [];
      this.worldDrops.forEach(d => { if (d.expiresAt <= now) expired.push(d.id); });
      if (expired.length) {
        expired.forEach(id => this.worldDrops.delete(id));
        this.io.to(`floor_${this.floor}`).emit('worldDropsExpired', { ids: expired });
      }
    }

    // Per-player emit: AOI filter + delta (reuse buffers — emit serializes synchronously).
    // Bandwidth protocol:
    //  - players are broadcast every OTHER tick (20Hz; client interpolates)
    //  - static fields (username/type/maxHp/pvpMode) go out only on first
    //    sight, on profile change (_profileRev), or on periodic refresh;
    //    otherwise a slim {id,x,y,facing,hp,atkSeq} entry is sent
    //  - at most PLAYER_CAP nearest players per packet
    //  - enemies ride the same every-other-tick cast as players, as a
    //    change-delta within ENEMY_AOI_R; static fields (name/color/size/…)
    //    go only on that player's first sight of them
    const castId = ++this._tickNo;
    const castPlayers = (castId & 1) === 0;
    const cand = this._candBuf;

    // Nothing to send on the off ticks — the AI above still runs at the full
    // 40Hz, this just halves how often the result is cast out. Clients
    // interpolate enemy positions toward the last one received (see the
    // exponential pull in js/game.js), and the feedback that has to feel
    // instant — your own hits — rides its own enemyHurt event rather than
    // this stream, so 20Hz here is indistinguishable in play while halving
    // both the packet count and the per-player collect/encode cost.
    if (!castPlayers) return;

    // Bucket every alive enemy into the spatial grid once per cast, so the
    // per-player interest query below only walks the handful of cells around
    // that player instead of all ~4500 enemies (which at 200 players would be
    // ~900k distance checks every 25ms).
    this._rebuildEnemyGrid();
    // The player grid was already rebuilt at the top of this tick for the AI
    // target search, and nothing has moved players since — reuse it.

    this.players.forEach(p => {
      nearPlayers.length = 0;
      cand.length = 0;
      // Same 3x3-cell interest query the enemies use, for the same reason —
      // see PLAYER_GRID_CELL.
      //
      // Only the PLAYER_CAP nearest survive, and they are selected as we go
      // rather than collected and sorted afterwards. The old version pushed
      // every candidate into an array and ran Array.sort on the lot: in a
      // crowded hub a single 600px radius holds well over a hundred other
      // players, so that was a ~150-element comparator sort per player per
      // cast. Profiling a 300-player room measured it at 58% of the entire
      // tick — comfortably the largest single cost in the whole loop, larger
      // than the enemy AI and the packet encoding put together.
      //
      // Bounded insertion instead: `cand` is kept sorted ascending by d2 and
      // never grows past the cap, so once it is full the common case is a
      // single compare against the current worst and a skip. Slots come from a
      // pool, so this allocates nothing at all.
      // The instance a player is standing in, if any — everyone streamed to
      // them has to be in the same one. Distance cannot separate instances
      // on its own: Fear halls sit one lane pitch (800px) apart and are
      // 480px wide, so two players hugging opposite sides of the same shared
      // wall are only ~320px from each other, well inside PLAYER_AOI_R.
      // Without this they rendered through the wall and — the actual
      // complaint — the target/assist button happily cycled onto whoever was
      // running the hall next door. Same two-way rule _raceVisible applies
      // to enemies.
      //
      // race10 racers are the one deliberate exception: they're allowed to
      // see every other racer regardless of which lane either is in — it's a
      // 10-player race, and running it in total isolation from the other 9
      // read as broken rather than intentional. What still isn't allowed is
      // *acting* on a racer in another lane (party invite, profile lookup —
      // see partyInvite/requestPlayerProfile, server/index.js), which enforce
      // exact lane equality themselves. Fear keeps the strict same-key rule:
      // every hall is a private, single-occupant room, so there's never
      // anyone legitimate on the other side of one to see in the first place.
      const pLane = this._playerLaneKey(p);
      const pIsRacer = p._raceLane != null;
      let nCand = 0;
      // See PLAYER_CAND_REFRESH_CASTS: the grid walk below only runs every
      // Nth cast per player (staggered by _seq); every cast in between
      // reuses the candidate SET it found last time (p._candCache) instead
      // of re-walking the grid, and the else-branch after it re-validates
      // every one of those live — death, instance, distance — every single
      // cast regardless, so a stale cache can only ever shrink the result,
      // never show someone who has actually died, changed instance, or
      // walked out of range.
      const doScan = !p._candCache ||
        ((castId >> 1) + (p._seq || 0)) % PLAYER_CAND_REFRESH_CASTS === 0;
      if (doScan) {
        // Same 3x3-cell interest query the enemies use, for the same reason
        // — see PLAYER_GRID_CELL.
        //
        // Only the PLAYER_CAP nearest survive, and they are selected as we go
        // rather than collected and sorted afterwards. The old version pushed
        // every candidate into an array and ran Array.sort on the lot: in a
        // crowded hub a single 600px radius holds well over a hundred other
        // players, so that was a ~150-element comparator sort per player per
        // cast. Profiling a 300-player room measured it at 58% of the entire
        // tick — comfortably the largest single cost in the whole loop, larger
        // than the enemy AI and the packet encoding put together.
        //
        // Bounded insertion instead: `cand` is kept sorted ascending by d2 and
        // never grows past the cap, so once it is full the common case is a
        // single compare against the current worst and a skip. Slots come from a
        // pool, so this allocates nothing at all.
        const pgrid = this._playerGrid;
        const pcx0 = Math.floor((p.x - PLAYER_GRID_CELL) / PLAYER_GRID_CELL);
        const pcx1 = Math.floor((p.x + PLAYER_GRID_CELL) / PLAYER_GRID_CELL);
        const pcy0 = Math.floor((p.y - PLAYER_GRID_CELL) / PLAYER_GRID_CELL);
        const pcy1 = Math.floor((p.y + PLAYER_GRID_CELL) / PLAYER_GRID_CELL);
        for (let pcx = pcx0; pcx <= pcx1; pcx++) {
          for (let pcy = pcy0; pcy <= pcy1; pcy++) {
            const cell = pgrid.get(_gridKey(pcx, pcy));
            if (!cell) continue;
            for (let ci = 0; ci < cell.length; ci++) {
              const op = cell[ci];
              if (op.socketId === p.socketId) continue;
              // ── мёртвый пропадает ──────────────────────────────────────────
              // Труп игрока оставался в потоке навсегда: чужие экраны рисовали
              // его стоящим с нулём здоровья, пока он не переродится. «Коли
              // хтось помирає, він має пропадати.»
              //
              // Не сразу: пока идёт анимация падения, тело нужно — иначе игрок
              // не умирает, а мгновенно исчезает, и никто не понимает, что
              // произошло. После неё запись уходит из каста, и клиент убирает
              // игрока сам (он удаляет всех, кого в касте нет).
              if (op.hp <= 0 && op._diedAt && Date.now() - op._diedAt > PLAYER_CORPSE_MS) continue;
              // Невидимка админа (server/admin-invis.js) — другим его не шлём.
              if (adminInvis.isOn(op.telegramId)) continue;
              if (!(pIsRacer && op._raceLane != null) && this._playerLaneKey(op) !== pLane) continue;
              const dx = op.x - p.x, dy = op.y - p.y;
              const d2 = dx * dx + dy * dy;
              if (d2 > this._playerAoiR2()) continue;
              // Full, and no closer than the furthest one we're keeping — the
              // branch that takes almost every candidate in a busy hub.
              if (nCand === PLAYER_CAP && d2 >= cand[PLAYER_CAP - 1].d2) continue;
              let slot;
              if (nCand < PLAYER_CAP) {
                // Pool slots are claimed by index 0..nCand-1, so this index has
                // not been handed out yet in this player's pass, wherever the
                // insertion below ends up moving the earlier ones to.
                slot = this._candPool[nCand];
                if (!slot) { slot = { op: null, d2: 0 }; this._candPool[nCand] = slot; }
                cand[nCand] = slot;
                nCand++;
              } else {
                slot = cand[PLAYER_CAP - 1]; // evict the current worst, reuse its slot
              }
              slot.op = op; slot.d2 = d2;
              let j = nCand - 1;
              while (j > 0 && cand[j - 1].d2 > d2) { cand[j] = cand[j - 1]; j--; }
              cand[j] = slot;
            }
          }
        }
        cand.length = nCand;
        // Persist the discovered set (just the refs — d2 is recomputed fresh
        // every cast either way) so skip casts have something to reuse.
        if (!p._candCache) p._candCache = [];
        p._candCache.length = nCand;
        for (let i = 0; i < nCand; i++) p._candCache[i] = cand[i].op;
      } else {
        // Reuse last scan's candidates — no grid walk this cast — but every
        // one of them is re-checked live (death, instance, distance) exactly
        // as the scan above would, so this can only omit someone who is
        // still genuinely valid, never include someone who is not.
        const cache = p._candCache;
        for (let i = 0; i < cache.length; i++) {
          const op = cache[i];
          if (!this.players.has(op.socketId)) continue; // left the room entirely
          if (op.hp <= 0 && op._diedAt && Date.now() - op._diedAt > PLAYER_CORPSE_MS) continue;
          if (adminInvis.isOn(op.telegramId)) continue;
          if (!(pIsRacer && op._raceLane != null) && this._playerLaneKey(op) !== pLane) continue;
          const dx = op.x - p.x, dy = op.y - p.y;
          const d2 = dx * dx + dy * dy;
          if (d2 > this._playerAoiR2()) continue;
          let slot = this._candPool[nCand];
          if (!slot) { slot = { op: null, d2: 0 }; this._candPool[nCand] = slot; }
          slot.op = op; slot.d2 = d2;
          cand[nCand] = slot;
          nCand++;
        }
        cand.length = nCand;
        // Shrink the persisted cache to match: anyone who just failed a check
        // above (died, changed instance, walked out of range) must not
        // silently pass it again on the NEXT skip cast before the next real
        // scan has a chance to drop or re-admit them properly.
        cache.length = nCand;
        for (let i = 0; i < nCand; i++) cache[i] = cand[i].op;
      }
      for (let i = 0; i < cand.length; i++) {
        const op = cand[i].op;
        const k = p._known.get(op.socketId);
        const full = !k || k.rev !== op._profileRev || k.seen !== castId - 2 ||
          ((castId >> 1) + op._seq) % FULL_REFRESH_TICKS === 0;
        if (full) {
          nearPlayers.push({
            id: op.socketId, seq: op._seq, username: op.username, type: op.type,
            x: op.x, y: op.y, facing: op.facing, hp: op.hp, maxHp: op.maxHp,
            pvpMode: op.pvpMode || false, pk: op.karma > 0, atkSeq: op.lastAtkSeq || 0, moving: !!op.moving,
            clanName: op.clanName || null, clanIcon: op.clanIcon || null,
            // For the client's own target/assist filtering — see the pIsRacer
            // exception above. null for anyone not currently racing; _raceLane
            // itself already bumps _profileRev on change (raceDeploy/
            // deathBattleReturn), so `full` picks up a lane change immediately
            // rather than waiting for the periodic refresh.
            raceLane: op._raceLane != null ? op._raceLane : null,
          });
        } else {
          nearPlayers.push({
            id: op.socketId, seq: op._seq, x: op.x, y: op.y, facing: op.facing,
            hp: op.hp, atkSeq: op.lastAtkSeq || 0, moving: !!op.moving,
          });
        }
        if (k) { k.rev = op._profileRev; k.seen = castId; }
        else p._known.set(op.socketId, { rev: op._profileRev, seen: castId });
      }
      const playersOut = nearPlayers;

      // Enemies are now picked per player (only what's near them), so unlike
      // the players segment there's nothing shared to reuse between
      // recipients — hence the undefined gen, which tells encodeGameState to
      // skip its cross-recipient byte cache. That cache existed because this
      // list used to be identical for everyone and re-encoding ~1300 entries
      // per player blew the tick budget; the AOI list is ~6x smaller, so
      // encoding it per player is cheaper than the old shared encode was.
      this._collectEnemiesFor(p, nearEnemies, castId);

      // t: server tick timestamp — the client uses real tick spacing (setInterval
      // drifts 45-60ms) to time snapshot playback at true velocity.
      // Payload is a binary ArrayBuffer — see shared/netcodec.js
      //
      // Sent straight down the socket rather than via io.to(id): the room
      // form builds a BroadcastOperator plus a rooms Set and goes through the
      // adapter on every call, which at 20 casts/s × every player is pure
      // overhead for what is always a single known recipient.
      //
      // ...and *volatile*, which is the fix for the stalls this stream causes
      // on a flaky mobile link. A plain emit to a socket whose send buffer is
      // backed up (radio asleep, tunnel hiccup, the Telegram WebView
      // backgrounded) queues the packet; at 20 packets/s a few seconds of
      // that is a queue the client then receives as one flood of stale world
      // states, which is exactly what "иногда тупит" looks like from the
      // inside. Volatile drops those instead, and dropping is safe here
      // precisely because this stream is self-healing: enemies a client ends
      // up missing are re-sent in full by ENEMY_REFRESH_CASTS or pulled back
      // on demand by its own enemyResync, and players by FULL_REFRESH_TICKS.
      // Nothing to say to this player: nobody in range, no enemy moved or
      // changed inside their radius. That is the steady state for anyone
      // playing alone in a corridor, standing in the hub with the market
      // open, or idling in a menu — and it used to cost a packet anyway, 20
      // times a second, forever. Each one is TWO WebSocket frames (socket.io
      // sends a JSON envelope plus the binary attachment) of which ~79% of
      // the bytes are the envelope, and one writev syscall — measured as the
      // single largest entry in the server's CPU profile.
      //
      // One empty packet still has to go out after a non-empty one: the
      // client prunes players it stops hearing about (see the gameState
      // handler in js/network.js), so going silent immediately would freeze
      // whoever just walked out of range on their screen. After that, silence
      // until something happens — with a heartbeat every IDLE_HEARTBEAT_CASTS
      // so the clock-offset EMA keeps tracking.
      const projQ = p._projQ, aoeQ = p._aoeQ;
      const empty = playersOut.length === 0 && nearEnemies.length === 0 &&
        projQ.length === 0 && aoeQ.length === 0;
      if (empty && p._lastSentEmpty && (castId - p._lastSentAt) < IDLE_HEARTBEAT_CASTS * 2) return;
      p._lastSentEmpty = empty;
      p._lastSentAt = castId;
      // Age is stamped now, not when queued, so it measures the real wait.
      // Written in place: every recipient's cast runs inside this same tick,
      // so the value is identical for all of them and the entry can stay one
      // shared object rather than a copy per player.
      for (let i = 0; i < projQ.length; i++) projQ[i].ageMs = now - projQ[i].at;
      const sock = this._socketFor(p);
      if (sock) {
        const _b = encodeGameState(playersOut, nearEnemies, now, undefined, projQ, aoeQ);
        // ── сколько байт реально уезжает ──────────────────────────────────
        // Меряется здесь, а не оценивается снаружи: «оптимизируй, чтобы не
        // лагало» без числа — это спор об ощущениях. Серверный тик мы померили
        // и он оказался ни при чём (3.2мс из 25 при 68 онлайн); поток к игроку
        // не мерил никто.
        //
        // Два счётчика на комнату, отдаются в /health как КБ/с. Стоят
        // сложение и присваивание на пакет.
        this._txBytes += _b.byteLength;
        this._txPackets++;
        sock.volatile.emit('gameState', _b);
      }
      projQ.length = 0;
      aoeQ.length = 0;
    });

    // Coarse dot feed for the full-map panel (the КАРТА tab), which draws the
    // player's whole current arm — far more than the AOI stream above covers.
    // Only goes to players who actually have that panel open, and only at
    // MAP_BLIP_EVERY, because it's the one thing here that is still
    // proportional to the whole world's enemy count.
    if (castId % MAP_BLIP_EVERY === 0) this._broadcastMapBlips();

    // Update delta markers after all per-player emits
    this.enemies.forEach(e => {
      if (e.hp > 0) { e._sx = e.x; e._sy = e.y; e._shp = e.hp; e._atkPulse = false; }
    });
  }

  // Buckets alive non-boss enemies by ENEMY_GRID_CELL-sized cell. Cell arrays
  // are emptied and refilled rather than reallocated — this runs 40x a second
  // over several thousand enemies, and churning that many arrays showed up as
  // GC pressure. Bosses are collected separately: they're never AOI-culled,
  // so they don't belong in a spatial lookup at all.
  _rebuildEnemyGrid() {
    const grid = this._enemyGrid;
    grid.forEach(arr => { arr.length = 0; });
    this._bossBuf.length = 0;
    const armPresent = this._armPresent;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.hp <= 0) continue;
      // Замок гильдий — сюда же, хотя он и не isBoss. _bossBuf это «то, что
      // видно на всём этаже независимо от расстояния», а замок именно такой:
      // он один, он в центре, он размером 60, и вся битва идёт вокруг него.
      // Как обычный монстр он резался по ENEMY_AOI_R2 — и «моргал», появляясь
      // и пропадая, стоило отойти к краю круга.
      // Снеговик — туда же: его ищет весь этаж, и он один.
      if (e.isBoss || e.guildWar || e.snowman) { this._bossBuf.push(e); continue; }
      // Same empty-arm skip as the AI loop above: nobody in that arm could
      // possibly have it inside their AOI query, so indexing it here would
      // be pure waste.
      if (this._armBounds && this._armBounds[e.arm] && !armPresent.has(e.arm)) continue;
      const key = _gridKey(Math.floor(e.x / ENEMY_GRID_CELL), Math.floor(e.y / ENEMY_GRID_CELL));
      let cell = grid.get(key);
      if (!cell) { cell = []; grid.set(key, cell); }
      cell.push(e);
    }
  }

  // The closest player this enemy is allowed to chase, or null if there isn't
  // one worth considering. `sz` is false only for the event boss, which alone
  // may target players standing in the hub.
  //
  // This was a linear scan of every alive player, run per enemy — and with
  // AI_TARGET_SEARCH_EVERY = 4 at 40 ticks/s that is ten full player sweeps
  // per enemy per second. Across ~4500 enemies and a few hundred players it
  // works out to eight figures of distance checks a second, and it was by far
  // the largest single cost in the loop: profiling a 300-player room put the
  // AI at ~15ms of a 25ms budget, essentially all of it here, and it grew
  // strictly linearly with the player count. It is also the only part of the
  // tick that got slower purely because the game got more popular.
  //
  // Bounding the search is behaviour-preserving, not an approximation. A
  // target further than aggroR * 2.2 is already discarded by the de-aggro
  // rule immediately below the call site, which takes the same branch as
  // "no target at all" — so anything outside that radius could never have
  // survived the search anyway, and refusing to look at it costs nothing.
  _closestTargetFor(e, sz) {
    // The de-aggro threshold, plus a cell of slack. The floor matters for
    // enemies with a tiny (or zero) aggro radius, which would otherwise never
    // see anyone even standing on top of them.
    const R = Math.max((e.aggroR || 0) * 2.2, 300);
    const R2 = R * R;
    const grid = this._playerGrid;
    const cx0 = Math.floor((e.x - R) / PLAYER_GRID_CELL);
    const cx1 = Math.floor((e.x + R) / PLAYER_GRID_CELL);
    const cy0 = Math.floor((e.y - R) / PLAYER_GRID_CELL);
    const cy1 = Math.floor((e.y + R) / PLAYER_GRID_CELL);
    let closest = null, bestD2 = R2;
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        const cell = grid.get(_gridKey(cx, cy));
        if (!cell) continue;
        for (let i = 0; i < cell.length; i++) {
          const p = cell[i];
          // The grid holds every player in the room, so the alive/eligible
          // filtering the old alivePlayers scan did up front happens here.
          if (p.hp <= 0 || !p.type) continue;
          if (sz && this._inSafeZone(p.x, p.y)) continue;
          if (p._invis) continue;
          if (adminInvis.isOn(p.telegramId)) continue;
          // Corridor monsters only ever see their own runner; world monsters
          // never see anyone inside the tower — see _raceVisible.
          if (!this._raceVisible(p, e)) continue;
          const dx = p.x - e.x, dy = p.y - e.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < bestD2) { bestD2 = d2; closest = p; }
        }
      }
    }
    return closest;
  }

  // Элитная фарм-зона: packs of FARM2_PACK_SIZE monsters standing together
  // (see generateFarmZone2, server/game/dungeon.js) never self-pull — hitting
  // ANY one of them wakes the whole pack, not just the one actually hit.
  // packMateIds is the pack's OTHER members' ids, baked in at spawn time, so
  // this is a handful of direct _enemyMap lookups rather than a scan of
  // every enemy on the floor. Called right after the hit enemy's own
  // `aggro = true` (attackEnemy/skillAttackEnemy) — a pack-mate simply
  // getting `aggro = true` here is enough on its own: the tick loop's own
  // target search (_closestTargetFor) picks up the attacker the very next
  // tick since a freshly-aggroed enemy has no cached target yet.
  _wakePack(enemy) {
    if (!enemy.packMateIds || !enemy.packMateIds.length) return;
    for (const id of enemy.packMateIds) {
      const mate = this._enemyMap.get(id);
      if (mate && mate.hp > 0) mate.aggro = true;
    }
  }

  // Player equivalent of _rebuildEnemyGrid — same empty-and-refill discipline
  // so a busy hub doesn't churn one array per occupied cell per cast.
  _rebuildPlayerGrid() {
    const grid = this._playerGrid;
    grid.forEach(arr => { arr.length = 0; });
    this.players.forEach(p => {
      const key = _gridKey(Math.floor(p.x / PLAYER_GRID_CELL), Math.floor(p.y / PLAYER_GRID_CELL));
      let cell = grid.get(key);
      if (!cell) { cell = []; grid.set(key, cell); }
      cell.push(p);
    });
  }

  // The live Socket for a player, memoised on the player record. Looked up
  // lazily rather than stored at addPlayer time so a socket that reconnects
  // under the same entry can't leave a dead reference behind, and dropped
  // again the moment it stops being connected.
  _socketFor(p) {
    const s = p._socket;
    if (s && s.connected) return s;
    const fresh = this.io.sockets.sockets.get(p.socketId) || null;
    p._socket = fresh;
    return fresh;
  }

  // ── «всем в ЭТОЙ комнате» ────────────────────────────────────────────────
  // Не io.to(`floor_N`), и это не оптимизация, а единственный работающий
  // способ на половине этажей.
  //
  // Страх, кооператив и Элитная фарм-зона — ИНСТАНСЫ: у каждого запуска своя
  // Room, но floor у них общий (11, 12, 13), и именно поэтому их участники
  // намеренно НЕ входят в группу `floor_N` (см. INSTANCED_FLOORS,
  // server/session.js) — иначе один запуск получал бы события другого.
  //
  // А рассылка по группе осталась. То есть в этих трёх режимах `io.to(
  // 'floor_13')` уходит В НИКУДА: подписчиков нет ни одного. Через неё идёт
  // setPlayerHp — то есть КАЖДОЕ серверное изменение здоровья, кроме урона от
  // монстра (у того свой прямой сокет): зелье, лечащий навык, лечение за
  // уровень. Сервер лечил, клиент об этом не узнавал, полоса оставалась там,
  // где была, и дальше расходилась только вниз.
  //
  // Перебор по своим игрокам верен и на обычном этаже, и в инстансе, и заодно
  // не может задеть чужой запуск.
  _emitRoom(event, payload) {
    this.players.forEach(p => {
      const sock = this._socketFor(p);
      if (sock) sock.emit(event, payload);
    });
  }

  // socketIds of everyone close enough to (x, y) to actually see something
  // happen there, minus `exceptSocketId`. For visual-only combat fan-out:
  // projectiles, AOE rings and the crowd-control flash used to go to the whole
  // floor, and the world is a single floor — so one archer's auto-attack cost
  // one packet per player online, and the total cost of the feature grew as
  // the square of the population. Measured at 150 players firing twice a
  // second it was 37% of a CPU core on its own, more than the entire world
  // simulation. The same spatial index the broadcast already maintains answers
  // "who could possibly see this" in a couple of cell lookups.
  //
  // `lane` is the caster's _playerLaneKey(): corridors in the tower sit 200px
  // apart, well inside the radius, so without it a runner would see arrows
  // flying through the wall from the next lane over (Fear lanes are isolated
  // the same way, just via _fearLane instead). Same two-way rule as
  // everything else — see _raceVisible.
  //
  // The result buffer is reused, so callers must consume it before calling
  // again.
  nearbyPlayerIds(x, y, exceptSocketId, lane) {
    const out = this._viewerBuf;
    out.length = 0;
    const grid = this._playerGrid;
    // Cell range from the RADIUS, not the cell size: the fan-out radius is
    // wider than one cell, so a ±1 cell walk would silently miss everyone in
    // the outer ring.
    const R = VISUAL_FANOUT_R;
    const cx0 = Math.floor((x - R) / PLAYER_GRID_CELL);
    const cx1 = Math.floor((x + R) / PLAYER_GRID_CELL);
    const cy0 = Math.floor((y - R) / PLAYER_GRID_CELL);
    const cy1 = Math.floor((y + R) / PLAYER_GRID_CELL);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        const cell = grid.get(_gridKey(cx, cy));
        if (!cell) continue;
        for (let i = 0; i < cell.length; i++) {
          const p = cell[i];
          if (p.socketId === exceptSocketId) continue;
          if (this._playerLaneKey(p) !== (lane ?? null)) continue;
          const dx = p.x - x, dy = p.y - y;
          if (dx * dx + dy * dy > VISUAL_FANOUT_R2) continue;
          out.push(p.socketId);
        }
      }
    }
    // A packed hub puts everyone inside the radius, which is precisely the
    // situation the radius was meant to bound — so cap the fan-out as well.
    // The cap is above PLAYER_CAP: a client is only ever streamed its 20
    // nearest players, so a projectile from someone outside that set already
    // has no visible owner on their screen. Which slice is dropped rotates per
    // call, so the same players aren't systematically the ones missing out.
    if (out.length > VISUAL_FANOUT_CAP) {
      const win = this._fanoutWin;
      win.length = 0;
      const start = this._fanoutRot++ % out.length;
      for (let i = 0; i < VISUAL_FANOUT_CAP; i++) win.push(out[(start + i) % out.length]);
      return win;
    }
    return out;
  }

  // The lane a player is currently deployed into, or null — lets server/
  // index.js scope a visual fan-out without reaching into player records.
  laneOf(socketId) {
    const p = this.players.get(socketId);
    return p ? this._playerLaneKey(p) : null;
  }

  // ── Combat visuals ────────────────────────────────────────────────────────
  // A projectile or AOE ring is dropped into the queue of every player near
  // enough to see it, and rides out with their next world cast (at most 50ms
  // later, and the entry carries its own age so the receiver can catch it up).
  //
  // This replaces a socket.io event per recipient per shot. The packet was the
  // expensive part, not the data: ~133 bytes of JSON in its own frame, 40 of
  // them a second for a player standing in a fight, which came to 28% of
  // everything they downloaded. In the cast it is 19 bytes and no packet at
  // all.
  queueProjectile(fromSocketId, proj) {
    const from = this.players.get(fromSocketId);
    if (!from) return;
    const ids = this.nearbyPlayerIds(proj.x, proj.y, fromSocketId, this._playerLaneKey(from));
    if (!ids.length) return;
    const entry = { ...proj, at: Date.now() };
    for (let i = 0; i < ids.length; i++) {
      const p = this.players.get(ids[i]);
      if (!p) continue;
      // Bounded: a cast drains the queue every 50ms, so this only ever holds
      // one interval's worth. The cap is there for the case a client's casts
      // are being dropped (volatile) while shots keep arriving.
      if (p._projQ.length >= VISUAL_QUEUE_MAX) continue;
      p._projQ.push(entry);
    }
  }

  queueAoe(fromSocketId, aoe) {
    const from = this.players.get(fromSocketId);
    if (!from) return;
    const ids = this.nearbyPlayerIds(aoe.x, aoe.y, fromSocketId, this._playerLaneKey(from));
    for (let i = 0; i < ids.length; i++) {
      const p = this.players.get(ids[i]);
      if (!p || p._aoeQ.length >= VISUAL_QUEUE_MAX) continue;
      p._aoeQ.push(aoe);
    }
  }

  // socketIds of everyone who currently has this enemy streamed to them, i.e.
  // everyone who can actually see it on screen. Combat events (enemyHurt /
  // enemyKilled) used to go to the whole floor on every single swing, so the
  // cost of one player hitting one monster scaled with the total number of
  // players online — hundreds of packets describing an enemy almost none of
  // the recipients had ever been told about. The result buffer is reused, so
  // callers must consume it before the next call.
  // ── кому обязаны сказать, что тело упало ───────────────────────────────
  // Это НЕ тот же вопрос, что «кому можно слать дельту» — см. «_eKnown значит
  // ДВЕ разные вещи» выше. Цена ошибки разная: потерянная дельта стоит одной
  // лишней полной записи на следующем такте, потерянная смерть — трупа
  // навсегда. Мёртвый моб не попадает ни в поток, ни в снимок, ни в ответ на
  // пересылку, и чинить будет нечем.
  //
  // Память сервера о том, что он рассказывал, живёт ~150 мс после выхода моба
  // из радиуса видимости, а клиент выбрасывает моба только за 2000 px. В
  // полосе между этими двумя числами клиент моба ДЕРЖИТ, а сервер уже считает,
  // что не рассказывал, — и смерть до него не доезжает.
  //
  // Поэтому к «сервер помнит» добавлено «моб всё ещё внутри того круга, из
  // которого клиент сам его не выбрасывает». Правило изоляции забегов — то же,
  // что и везде.
  viewersOfEnemy(enemyId, exceptSocketId) {
    const out = this._corpseBuf;
    out.length = 0;
    const e = this._enemyMap.get(enemyId);
    this.players.forEach(p => {
      if (p.socketId === exceptSocketId) return;
      if (!p._eKnown.has(enemyId)) {
        if (!e || !this._raceVisible(p, e)) return;
        const dx = e.x - p.x, dy = e.y - p.y;
        if (dx * dx + dy * dy > CORPSE_FANOUT_R2) return;
      }
      out.push(p.socketId);
    });
    return out;
  }

  // Fills `out` with what this one player needs to hear about this tick:
  // every boss, plus non-boss enemies within ENEMY_AOI_R. Each entry is
  // either a full record (first time THIS player is being told about it) or
  // a slim positional delta.
  //
  // The "have they already got this" bookkeeping is per player (p._eKnown)
  // rather than the room-wide tracker this used to share, because with an
  // interest radius two players no longer receive the same thing: an enemy
  // that's been streaming to someone standing next to it is brand new to
  // someone who just walked into range, and must be sent in full or their
  // client has no id/name/sprite to attach the delta to.
  // ── насколько далеко видно других игроков ─────────────────────────────────
  // Обычно 600px: в открытом мире это ровно столько, сколько нужно, и дальше
  // передавать чужие координаты незачем.
  //
  // На этаже гильдийской войны — иначе. Это одна арена, все сходятся к одному
  // замку, и круг в 600px режет ровно тех, с кем идёт бой: «при приближении к
  // замку герои то пропадали, то появлялись». Расширено до 1400 — это покрывает
  // площадку целиком; PLAYER_CAP (100) по-прежнему ограничивает, сколько их
  // уедет в пакете, так что размер кадра этим не взрывается.
  _playerAoiR2() {
    return this._dungeon.guildWar ? GW_PLAYER_AOI_R2 : PLAYER_AOI_R2;
  }

  _collectEnemiesFor(p, out, castId) {
    out.length = 0;
    const known = p._eKnown;

    // Bosses go to everyone regardless of distance, which needs the same
    // two-way filter as everything else: the tower's boss only to its
    // entrants, and the world's arm bosses to everyone EXCEPT them — someone
    // running a corridor has no use for a boss on the far side of the map, and
    // it only clutters their target list.
    for (let i = 0; i < this._bossBuf.length; i++) {
      const b = this._bossBuf[i];
      if (!this._raceVisible(p, b)) continue;
      this._pushEnemyEntry(b, known, out, castId);
    }

    const grid = this._enemyGrid;
    const cx0 = Math.floor((p.x - ENEMY_AOI_R) / ENEMY_GRID_CELL);
    const cx1 = Math.floor((p.x + ENEMY_AOI_R) / ENEMY_GRID_CELL);
    const cy0 = Math.floor((p.y - ENEMY_AOI_R) / ENEMY_GRID_CELL);
    const cy1 = Math.floor((p.y + ENEMY_AOI_R) / ENEMY_GRID_CELL);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        const cell = grid.get(_gridKey(cx, cy));
        if (!cell) continue;
        for (let i = 0; i < cell.length; i++) {
          const e = cell[i];
          const dx = e.x - p.x, dy = e.y - p.y;
          if (dx * dx + dy * dy > ENEMY_AOI_R2) continue;
          // The corridor next door is well inside the AOI radius. Filtering
          // here is what stops the client ever seeing — and so auto-targeting
          // — a monster it cannot reach.
          if (!this._raceVisible(p, e)) continue;
          this._pushEnemyEntry(e, known, out, castId);
        }
      }
    }

    // Forget enemies this player has walked away from. Everything still in
    // range had its `seen` refreshed by the loops above, so anything left
    // behind is out of range; EKNOWN_FORGET_CASTS of slack keeps an enemy
    // hovering right on the boundary from being dropped and re-sent in full
    // every other cast.
    //
    // This has to stay strictly *quicker* to forget than the client is to
    // prune (ENEMY_AOI_R + 600, js/network.js): the server forgetting early
    // only costs one redundant full record, whereas the reverse — the server
    // still believing a player has an enemy their client already dropped —
    // sends a positional delta for something they can't apply it to, and the
    // enemy silently goes missing for them.
    known.forEach((k, id) => { if (castId - k.seen >= EKNOWN_FORGET_CASTS) known.delete(id); });
  }

  _pushEnemyEntry(e, known, out, castId) {
    const k = known.get(e.id);
    // castId advances two per cast (casts run every other tick), so halve it
    // before the stagger — on the raw value an enemy with an odd _idx would
    // never satisfy the modulo and would never be refreshed at all.
    const stale = ((castId >> 1) + (e._idx || 0)) % ENEMY_REFRESH_CASTS === 0;
    // `!k.full` is the arrival case: the player has this enemy from the JSON
    // snapshot but their decoder has never seen its handle. A delta now would
    // be dropped on the floor. See enemySnapshot.
    if (!k || !k.full || stale || (k.rev || 0) !== (e._rev || 0)) {
      out.push(_fullEnemyEntry(e));
      known.set(e.id, { x: e.x, y: e.y, hp: e.hp, aggro: e.aggro, seen: castId, sent: castId, full: true, rev: e._rev || 0 });
      return;
    }
    k.seen = castId;
    // An aggro'd enemy is re-sent every cast even when it hasn't actually
    // moved. That looks wasteful, but the client runs its own copy of the
    // chase AI between packets (js/game.js) and its aggro test is a plain
    // distance check with no line-of-sight and no safe-zone rule — so it
    // will happily push an enemy the server is deliberately holding still.
    // The stream of authoritative positions is what keeps that prediction
    // reconciled; without it the client walks the enemy forward, the
    // correction snaps it back, and it jogs on the spot with its run
    // animation stuck on. Only enemies actually chasing someone within this
    // player's radius pay for it, which is a small fraction of the world.
    //
    // Everything else is compared against what was last sent to THIS player,
    // which also covers the cases the old code needed an explicit _shp = -1
    // poke for (leash teleport, respawn): those move the enemy or change its
    // hp, so they fall out of this same check.
    // ...unless nothing has actually been SENT about this enemy for a while.
    // See ENEMY_RESTATE_TICKS: what this guards is the one-shot transition
    // whose only packet was dropped.
    const mute = castId - (k.sent || 0) < ENEMY_RESTATE_TICKS + ((e._idx || 0) % 20) * 2;
    if (mute && !e.aggro && !e._atkPulse && e.hp === k.hp && e.aggro === k.aggro &&
        Math.abs(e.x - k.x) <= 0.5 && Math.abs(e.y - k.y) <= 0.5) return;
    out.push({
      id: e.id, idx: e._idx, x: e.x, y: e.y, hp: e.hp, aggro: e.aggro,
      atkAnimTimer: e._atkPulse ? e.atkAnimTimer : 0,
    });
    k.x = e.x; k.y = e.y; k.hp = e.hp; k.aggro = e.aggro; k.sent = castId;
  }

  // Every alive non-boss enemy as a flat Int16 tile-coordinate pair list.
  // ~4500 enemies is ~18KB, which is why only players with the map panel
  // actually open get it, at MAP_BLIP_EVERY. Bosses are left out: they're in
  // the normal stream from anywhere, so the panel's skull markers already
  // have them.
  _broadcastMapBlips() {
    let any = false;
    this.players.forEach(p => { if (p._mapOpen) any = true; });
    if (!any) return;
    // Built per arm, and only for the arms someone is actually looking at.
    // The panel draws the viewer's own arm, so the other three were never
    // going to be rendered — and the tower's 3600 corridor monsters were
    // being sent to everyone even though _raceVisible forbids showing them
    // outside a race. That was ~7100 dots (14KB) a second per viewer where
    // ~900 (3.6KB) is the whole truth.
    // Keyed by arm, and inside the tower by lane as well: a runner may only
    // ever see their own corridor (see _raceVisible), so sending them all
    // RACE10_LANES corridors at once would be both wrong and the single
    // biggest packet in the game.
    const cache = new Map();
    const _laned = arm => arm === 'race10' || arm === 'fear' || arm === 'coop';
    const bufFor = (arm, lane) => {
      const key = _laned(arm) ? `${arm}#${lane}` : arm;
      let b = cache.get(key);
      if (b !== undefined) return b;
      const want = e => e.hp > 0 && !e.isBoss && e.arm === arm &&
        (!_laned(arm) || e.lane == null || e.lane === lane);
      let n = 0;
      for (let i = 0; i < this.enemies.length; i++) if (want(this.enemies[i])) n++;
      const buf = new Int16Array(n * 2);
      let o = 0;
      for (let i = 0; i < this.enemies.length; i++) {
        const e = this.enemies[i];
        if (!want(e)) continue;
        buf[o++] = Math.round(e.x / TILE);
        buf[o++] = Math.round(e.y / TILE);
      }
      cache.set(key, buf.buffer);
      return buf.buffer;
    };
    this.players.forEach(p => {
      if (!p._mapOpen) return;
      // A floor's regular (non-race10/fear) enemies all belong to the same
      // single arm now that each arm is its own floor/Room (or to none, on
      // the hub floor) — no more Y-band lookup needed to tell which arm a
      // viewer is standing in, see this._soleArm in the constructor.
      const arm = p._raceLane != null ? 'race10' : (p._fearLane != null ? 'fear' : (p._coopLane != null ? 'coop' : this._soleArm));
      // In the hub (or anywhere outside an arm) there are no regular monsters
      // to plot, so there is nothing to send at all.
      if (!arm) return;
      // Volatile for the same reason gameState is: a dot dump is the last
      // thing that should be queuing up behind a stalled client, and the next
      // one is a second away regardless.
      const sock = this._socketFor(p);
      const lane = arm === 'fear' ? p._fearLane : arm === 'coop' ? p._coopLane : p._raceLane;
      if (sock) sock.volatile.emit('mapBlips', bufFor(arm, lane));
    });
  }

  // Called when an enemy leaves the world for good (event boss looted, arena
  // guards despawned). Its per-player entries would be swept a second later
  // anyway once they stopped being refreshed, but dropping them here keeps
  // "known" meaning strictly "exists and I've told them about it".
  _forgetEnemy(id) {
    this.players.forEach(p => p._eKnown.delete(id));
  }

  // A free network handle for a newly spawned enemy — see the _idxNext/
  // _idxFree comment in the constructor. Reused handles are safe because a
  // spawn is always new to every player, so the first entry naming it is a
  // FULL one (_pushEnemyEntry), which re-points their idx -> id map.
  //
  // The wire field is u16, so the counter must not run past 65535; the
  // free-list is what keeps a long-lived room (Fear waves alone are 20
  // monsters per wave, 59 waves per run) from ever getting there.
  _allocIdx() {
    if (this._idxFree.length) return this._idxFree.pop();
    return this._idxNext++;
  }

  // Returns a removed enemy's handle to the pool. MUST be paired with every
  // permanent removal from this.enemies — never with a mere death, since a
  // corpse still owns its handle until it respawns or is purged.
  _releaseIdx(e) {
    if (e && e._idx != null && e._idx < 0xffff) this._idxFree.push(e._idx);
  }

  addPlayer(socketId, username, clanName, clanIcon, clanAtkBonus, telegramId, clanId) {
    // A reconnect (network blip, backgrounded tab) can occasionally leave the
    // old socket's entry in this room a moment longer than its own disconnect
    // cleanup takes to land — the new connection would then render as a
    // second, ghost copy of the same player until the stale entry's eventual
    // disconnect fires. Since every reconnect re-authenticates with the same
    // telegramId, proactively drop any existing entry for that account here
    // rather than relying solely on the old socket's own cleanup timing.
    // Returns the removed stale socketId (if any) so the caller can also
    // tell other clients to drop it immediately, instead of waiting for its
    // disconnect event.
    //
    // A stale entry still holding a Fear (Страх) lane is a special case:
    // dropping it the normal way (removePlayer releasing the hall on the
    // spot) would end the run and purge its monsters as a side effect of
    // nothing more than a network blip (Wi-Fi/LTE handover, a suspended
    // WebView — see the pingTimeout comment in server/index.js), which the
    // reconnecting player never asked for and isn't told about: their next
    // enemy snapshot just comes back empty, reading as monsters that
    // vanished mid-fight. removePlayer below doesn't release a Fear lane
    // immediately any more — it holds it open for FEAR_RECONNECT_GRACE_MS
    // (see _fearGraceStart) — and _fearGraceClaim here picks it back up for
    // this socket, whether the stale entry above was still live a moment ago
    // (same-tick race) or the real disconnect ran first and this is a
    // genuine reconnect within the window. Fear is a private, single-owner
    // room with no cross-player bookkeeping, so it's safe to simply hand the
    // same lane to the new socket.
    //
    // Кровавая Башня (race10) needs the exact same same-tick carry, for the
    // exact same reason — «жалуются... пустая без монстров»: without this, a
    // network blip mid-race dropped the stale entry through the PLAIN
    // removePlayer path below (no _race10Eliminate, since that only runs
    // from the socket 'disconnect' handler, which the reconnecting socket
    // never reaches here), and the new connection landed at this floor's
    // default spawn — the shared boss room, generateRace10 — with
    // _raceLane cleared: no corridor, no monsters, and still silently
    // counted as "alive" in race10.js's own _race10.alive (nobody told it
    // the socket id changed), so the run could never even finish for
    // everyone else either. Unlike Fear this needs no timed grace window —
    // the reconnecting socket is arriving THIS SAME CALL, not some seconds
    // later — so it's just carried straight across, no hold-and-claim pair
    // needed. _raceActive (cleared by despawnRaceBoss, server/game/Room.js,
    // on every ending) guards against reviving a lane from a race that
    // finished in the gap between the stale entry dying and this reconnect.
    let staleSocketId = null;
    let raceCarry = null;
    if (telegramId) {
      for (const [sid, p] of this.players) {
        if (sid !== socketId && p.telegramId === telegramId) { staleSocketId = sid; break; }
      }
      if (staleSocketId) {
        const staleP = this.players.get(staleSocketId);
        if (this._raceActive && staleP && staleP._raceLane != null) {
          raceCarry = { lane: staleP._raceLane, x: staleP.x, y: staleP.y, hp: staleP.hp };
        }
        this.removePlayer(staleSocketId);
      }
    }
    const fearCarry = telegramId ? this._fearGraceClaim(telegramId, socketId) : null;
    const spawn = this.spawnPointFor();
    const carry = fearCarry || raceCarry;
    let cpCarry = telegramId ? _cpCarry.get(telegramId) : null;
    if (cpCarry) { _cpCarry.delete(telegramId); if (Date.now() - cpCarry.hitAt >= CP_CARRY_TTL_MS) cpCarry = null; }
    this.players.set(socketId, {
      socketId, username, type: null, telegramId: telegramId || null,
      clanName: clanName || null, clanIcon: clanIcon || null, clanAtkBonus: clanAtkBonus || 0,
      clanId: clanId || null,
      x: carry ? carry.x : spawn.x, y: carry ? carry.y : spawn.y, facing: 'front', moving: false,
      hp: carry ? carry.hp : 200, maxHp: 200, atk: 5, def: 5,
      pvpMode: false, lastAtkSeq: 0,
      // undefined — полный запас на первом же тике (_cpTick).
      cp: cpCarry ? cpCarry.cp : undefined, _cpHitAt: cpCarry ? cpCarry.hitAt : 0,
      _raceLane: raceCarry ? raceCarry.lane : null,
      _fearLane: fearCarry ? fearCarry.lane : null,
      // Coop has no reconnect carry — a disconnect ends the run for both
      // participants on the spot (see _coopEjectOnDisconnect, server/
      // index.js), so there's never a held lane to reclaim here. Set for
      // real by coopDeploy right after this player is placed.
      _coopLane: null,
      _known: new Map(),
      // Last scan's nearby-player candidates — null until the first cast
      // scans for real. See PLAYER_CAND_REFRESH_CASTS/the _tick scan site.
      _candCache: null,
      // Enemies already streamed to this player: id -> last {x,y,hp,aggro}
      // sent, plus the cast it was last in range for. See _collectEnemiesFor.
      _eKnown: new Map(),
      _mapOpen: false,
      // Idle-stream bookkeeping — see the `empty` check in _tick. Starting
      // "not empty" guarantees the first cast after joining is always sent.
      _lastSentEmpty: false,
      _lastSentAt: 0,
      // Combat visuals waiting for this player's next cast — see
      // queueProjectile/queueAoe.
      _projQ: [],
      _aoeQ: [],
      // Memoised live Socket — see _socketFor.
      _socket: null,
      _profileRev: 1, _seq: ++this._pSeq,
    });
    if (this.players.size === 1) this._startLoop();
    return { spawn, staleSocketId, fearCarry };
  }

  setPlayerClan(socketId, clanName, clanIcon, clanAtkBonus, clanId) {
    const p = this.players.get(socketId);
    if (!p) return;
    p.clanName = clanName || null;
    p.clanIcon = clanIcon || null;
    p.clanAtkBonus = clanAtkBonus || 0;
    p.clanId = clanId || null;
    p._profileRev++;
  }

  setPlayerPvpMode(socketId, mode) {
    const p = this.players.get(socketId);
    if (!p) return;
    // В зоне гильдийской войны выключить ПК нельзя: это правило места. Раньше
    // клиент мог его снять — и снимал, — а тик возвращал обратно только при
    // следующем пересечении границы, которого внутри зоны не случается.
    if (!mode && (p._guildWarZone || p._pvpZone)) return;
    // Карма (server/karma.js): пока она не смыта, ПК не выключается.
    if (!mode && p.karma > 0) return;
    // Включённый ПК держится PVP_OFF_COOLDOWN_MS: «включил, ударил, сразу
    // выключил» не проходит. Клиенту — его правда, чтобы кнопка не врала.
    if (!mode && p.pvpMode && p._pvpOnAt && Date.now() - p._pvpOnAt < PVP_OFF_COOLDOWN_MS) {
      this.io.to(socketId).emit('pvpModeSync', { pvpMode: true, offAt: p._pvpOnAt + PVP_OFF_COOLDOWN_MS });
      return;
    }
    if (mode && !p.pvpMode) p._pvpOnAt = Date.now();
    // Первая локация (левый рукав, уровни 1-20) — стартовая зона: новичков
    // нельзя пускать под удар, пока они качаются с нуля, так что ПК там
    // включить нельзя вовсе (выключить, если он всё же был включён, можно).
    if (mode && this.floor === FLOOR_IDS.left) return;
    if (p.pvpMode !== !!mode) { p.pvpMode = !!mode; p._profileRev++; }
  }

  // ── CP ─────────────────────────────────────────────────────────────────────
  // Запас на PvP: PVP_CP_MULT от максимального здоровья (shared/definitions.js).
  // p.maxHp, а не _maxHpOf: бафф «Пульса» не должен раздувать и CP.
  // Запас CP: доля от здоровья плюс плоская прибавка улучшения «ЦП».
  // Арена Хаоса (p._eqLock): щита ЦП нет — см. CHAOS_EQUAL_* в shared/definitions.js.
  _maxCpOf(p) { return p._eqLock ? 0 : Math.floor((p.maxHp || 0) * PVP_CP_MULT) + (p.cpFlat || 0); }

  // Лечащие навыки восстанавливают и CP — тем же числом, что и здоровье.
  // Не ждёт CP_REGEN_DELAY_MS: это навык, а не пассивное восстановление.
  // CP не число — значит запас ещё не тронут и полон (см. _cpTick).
  // urgent — разовое лечение: полоса уезжает клиенту следующим же тиком,
  // а не через HP_SYNC_EVERY_MS. Тики («Бабочки», вампиризм) идут общим
  // потоком _cpTick.
  _gainCp(p, amount, urgent) {
    if (!p || !p.type || p.hp <= 0 || !(amount > 0)) return 0;
    const max = this._maxCpOf(p);
    if (!Number.isFinite(p.cp) || p.cp >= max) return 0;
    const before = p.cp;
    // ЦП восстанавливается в PVP_CP_MULT (10) раз больше, чем здоровье: запас
    // ЦП во столько же раз больше запаса здоровья.
    p.cp = Math.min(max, p.cp + amount * PVP_CP_MULT);
    if (urgent) p._cpSyncAt = 0;
    return p.cp - before;
  }

  restoreCp(socketId, amount) {
    return this._gainCp(this.players.get(socketId), amount, true);
  }

  // Банка ЦП (consumables.useCpPotion): доля ЗАПАСА ЦП, а не здоровья —
  // поэтому мимо _gainCp с его PVP_CP_MULT. Возвращает, сколько добавилось.
  restoreCpPct(socketId, pct) {
    const p = this.players.get(socketId);
    if (!p || !p.type || p.hp <= 0 || !(pct > 0)) return 0;
    const max = this._maxCpOf(p);
    if (!Number.isFinite(p.cp) || p.cp >= max) return 0;
    const before = p.cp;
    p.cp = Math.min(max, p.cp + max * pct);
    p._cpSyncAt = 0;
    return p.cp - before;
  }

  // Удар игрока по игроку: сперва CP, остаток — по здоровью.
  // Атака и защита В PvP: обычные плюс проценты эпических плащей/артефактов
  // (pvpAtkPct/pvpDefPct, setPlayerStats). По монстрам не действуют.
  // «Ярость» Арены Хаоса — +atkPct к урону по игрокам, пока не истекла.
  _pvpAtkOf(p) {
    const rage = (p._chaosRageUntil || 0) > Date.now() ? (CHAOS_BONUSES.rage.atkPct || 0) : 0;
    return this._atkOf(p) * (1 + (p.pvpAtkPct || 0)) * (1 + rage);
  }
  _pvpDefOf(p) { return this._defOf(p) * (1 + (p.pvpDefPct || 0)); }

  _pvpHurt(target, dmg) {
    // Арена Хаоса: только что вставший неуязвим, «Щит» режет входящий урон.
    const now = Date.now();
    if ((target._chaosProtectUntil || 0) > now) return;
    if ((target._chaosShieldUntil || 0) > now) dmg = Math.max(1, Math.round(dmg * (1 - (CHAOS_BONUSES.shield.dmgCut || 0))));
    const max = this._maxCpOf(target);
    const cp = Number.isFinite(target.cp) ? Math.min(target.cp, max) : max;
    const toCp = Math.min(cp, dmg);
    target.cp = cp - toCp;
    target._cpHitAt = Date.now();
    // Последний бой с игроком — по нему отключившийся «остаётся в мире»
    // (server/karma.js, PVP_LINGER_MS): закрыть игру посреди драки не спасает.
    target._pvpAt = target._cpHitAt;
    if (dmg > toCp) target.hp = Math.max(0, target.hp - (dmg - toCp));
  }

  // Восстановление CP — зовётся из _tick рядом с _regenTick. Мёртвому — сразу
  // полный запас: следующая жизнь начинается с полными CP. Живому — после
  // CP_REGEN_DELAY_MS без PvP-попаданий, CP_REGEN_PCT_PER_SEC в секунду.
  // Полоса уезжает клиенту раз в HP_SYNC_EVERY_MS и в момент заполнения.
  _cpTick(p, dt, now) {
    // До setPlayerChar maxHp — заглушка 200: не обрезать по ней унесённые CP.
    if (!p.type) return;
    const max = this._maxCpOf(p);
    const before = p.cp;
    if (!Number.isFinite(p.cp) || p.cp > max || p.hp <= 0) p.cp = max;
    else if (p.cp < max && now - (p._cpHitAt || 0) >= CP_REGEN_DELAY_MS) {
      p.cp = Math.min(max, p.cp + max * CP_REGEN_PCT_PER_SEC * dt);
    }
    const cp = Math.round(p.cp);
    if (cp === p._cpSent && max === p._cpSentMax) return;
    const filled = p.cp >= max && before < max;
    if (!filled && max === p._cpSentMax && now - (p._cpSyncAt || 0) < HP_SYNC_EVERY_MS) return;
    p._cpSyncAt = now; p._cpSent = cp; p._cpSentMax = max;
    this.io.to(p.socketId).emit('cpSync', { cp, maxCp: max });
  }

  // Враги по войне кланов бьют друг друга и без ПК (server/db/repos/clanwars.js).
  _warFoes(a, b) {
    return !!(a && b && a.clanId && b.clanId && require('../db/repos/clanwars').atWarCached(a.clanId, b.clanId));
  }

  pvpAttack(attackerSocketId, targetSocketId) {
    const attacker = this.players.get(attackerSocketId);
    const target = this.players.get(targetSocketId);
    if (!attacker || !target) return null;
    if (!attacker.pvpMode && !this._warFoes(attacker, target)) return null;
    // setPlayerPvpMode already refuses to turn PK on here — this is belt and
    // suspenders against pvpMode having been true before the player ever
    // walked into the first location's no-PK zone.
    if (this.floor === FLOOR_IDS.left) return null;
    if (attacker.hp <= 0) return null;
    if (target.hp <= 0) return null;
    if (this._inSafeZone(attacker.x, attacker.y)) return null;
    if (this._inSafeZone(target.x, target.y)) return null;
    const dx = attacker.x - target.x, dy = attacker.y - target.y;
    if (dx * dx + dy * dy > 500 * 500) return null;
    const base = _pvpBase(this._pvpAtkOf(attacker), this._pvpDefOf(target), 1, pvpDamageMult(attacker.lvl, target.lvl));
    const { dmg, isCrit } = _critDmg(base, this._critChanceOf(attacker), this._critPowerOf(attacker));
    attacker.lastAtkSeq = (attacker.lastAtkSeq || 0) + 1;
    // Apply the damage to the authoritative server-side HP right here — the
    // target's client used to self-report "actual damage taken" afterwards
    // (pvpDamageTaken), which a modified client could always report as 0 to
    // become unkillable in PvP while still dealing full damage to others.
    this._pvpHurt(target, dmg);
    attacker._pvpAt = Date.now();
    this._vampGain(attacker, dmg);
    // Обычный удар Танка и Рыцаря Смерти замедляет и игрока: +10% на 10 с.
    // Двигается игрок сам, поэтому сервер присылает ему итоговый процент.
    if (_ATK_SLOW_CLS.has(attacker.type)) {
      const _t = Date.now();
      target._atkSlowPct = atkSlowStack(target._atkSlowPct, target._atkSlowUntil, _t);
      target._atkSlowUntil = _t + ATK_SLOW_SEC * 1000;
      this._emitRoom('pvpPlayerCC', { targetId: targetSocketId, type: 'slowPct', pct: target._atkSlowPct, duration: ATK_SLOW_SEC });
    }
    // Рыцарь Смерти: микростан и в PvP — стан ставит себе клиент цели.
    if (attacker.type === 'deathknight' && Math.random() < DK_MICROSTUN_CHANCE) {
      this._emitRoom('pvpPlayerCC', { targetId: targetSocketId, type: 'stun', duration: DK_MICROSTUN_SEC });
    }
    return { dmg, isCrit, x: target.x, y: target.y, hp: target.hp, cp: Math.round(target.cp), maxCp: this._maxCpOf(target) };
  }

  // The multiplier for a cast by this player in slot `key`, derived from what
  // the server already knows about them: class, that slot's studied level, and
  // whether its advanced variant is switched on. The cast used to carry the
  // number itself and all the server could do was clamp it (x10) — a bound
  // roughly twice the best a legitimate cast can reach (x4.95), so a modified
  // client simply asked for the ceiling every time.
  //
  // p._sd is the same sanitized save the stats come from (computeStats), so
  // skillLevels/advSkillActive here are the ones the anti-cheat has already
  // bounded, and skillPct is read off the equipment rather than claimed.
  // The fifth, independent slot — never Q/W/E/R, so it can never collide
  // with or overwrite one of the player's real four. { key, level, cls } is
  // what stats.of() computed (the equipped weapon's legendary rune, repos/
  // runes.js) and setPlayerStats filled into p._foreignSkill, exactly like
  // p._skillLevels for the real slots — never anything the packet itself
  // claims.
  _foreignSkillOf(p) {
    const sd = p._sd || {};
    return p._foreignSkill || sd.foreignSkill || null;
  }
  // Шестой слот — навык надетого эпического/легендарного скина (skinSkillOf,
  // stats.of()). Устроен как пятый: свой (класс, клавиша, уровень), не Q/W/E/R.
  // _extraSkillOf отвечает за оба «чужих» слота разом: X — руна, Y — скин.
  _skinSkillOf(p) {
    const sd = p._sd || {};
    return p._skinSkill || sd.skinSkill || null;
  }
  _extraSkillOf(p, key) {
    if (key === FOREIGN_SKILL_KEY) return this._foreignSkillOf(p);
    if (key === SKIN_SKILL_KEY) return this._skinSkillOf(p);
    return null;
  }

  // Which (class, key) pair actually answers for a cast in `key` — the
  // player's own class and that same key for any real slot, or the fifth
  // slot's borrowed class and ITS OWN key (Q/W/E/R within that class) when
  // `key` is the foreign slot. Every lookup into the shared per-(class,key)
  // tables (skillDamageMult, skillDefIgnoreOf, _isRangedSingleTargetSkill)
  // goes through this so the foreign slot's real ability answers for itself
  // instead of silently matching nothing under the literal key 'X'.
  _slotClassKey(p, key) {
    if (key === FOREIGN_SKILL_KEY || key === SKIN_SKILL_KEY) {
      const fs = this._extraSkillOf(p, key);
      return fs ? [fs.cls, fs.key] : [null, null];
    }
    const sd = p._sd || {};
    return [p.type || sd.type, key];
  }

  _skillMultFor(p, key) {
    const sd = p._sd || {};
    // skillPct comes off the computed stats now (setPlayerStats), where the
    // equipment that grants it has already been read out of player_items. The
    // sd.equipment walk below it is the old path and is kept only as the
    // fallback for the retired build, whose setPlayerChar does fill _sd.
    let skillPct = Number(p.skillPct) || 0;
    if (!skillPct) Object.values(sd.equipment || {}).forEach(it => { if (it && it.skillPct) skillPct += it.skillPct; });
    // The fifth slot keeps its own level, entirely separate from the real
    // four — see _foreignSkillOf. It never has an advanced variant (the
    // reroll jackpot only ever rolls base skill books).
    if (key === FOREIGN_SKILL_KEY || key === SKIN_SKILL_KEY) {
      const fs = this._extraSkillOf(p, key);
      const flvl = fs ? Math.max(0, Math.floor(Number(fs.level)) || 0) : 0;
      if (!fs || flvl <= 0) return 0;
      return skillDamageMult(fs.cls, fs.key, false, flvl, skillPct);
    }
    // Unstudied slots cast for nothing. The client refuses this outright
    // ("Навык не изучен", useSkill in js/player.js) but the server never
    // checked it at all, so a modified client had all four slots from level
    // one without spending a single book. studySkill writes level 1, so zero
    // means unstudied and nothing else.
    const levels = p._skillLevels || sd.skillLevels || {};
    if (!((Math.floor(Number(levels[key])) || 0) > 0)) return 0;
    // Продвинутый вариант — от СВОЕГО уровня (slotSkillLevel).
    const adv = this._advSlotActive(p, key);
    const lvl = adv ? Math.max(1, Math.floor(Number((p._advLevels || sd.advSkillLevels || {})[key])) || 1)
                    : Math.floor(Number(levels[key])) || 0;
    return skillDamageMult(p.type || sd.type, key, adv, lvl, skillPct);
  }

  // Is this slot's advanced ("вторая профессия") variant the one that would
  // cast — same learned+active pair _skillMultFor already read inline, split
  // out so skillAttackEnemy/pvpSkillAttack can ask the same question for
  // skillDefIgnoreOf without a second copy of the learned/active lookup.
  // The fifth slot never has one — see _skillMultFor above.
  _advSlotActive(p, key) {
    if (key === FOREIGN_SKILL_KEY || key === SKIN_SKILL_KEY) return false;
    const sd = p._sd || {};
    const learned = p._advLearned || sd.advSkillLearned || {};
    const active = p._advActive || sd.advSkillActive || {};
    return !!(learned[key] && active[key]);
  }

  // May this player's basic hits splash at all?
  //
  // "Безумие" is the ADVANCED variant of the deathknight's E slot — a class,
  // a studied slot and a book, all three bought. Nothing asked for any of
  // them: the 'attack' handler read `splash: true` off the wire and the only
  // thing between a level-one mage and it was the 200ms window in
  // attackEnemy. `socket.emit('attack', { enemyId, splash: true })` was a
  // free half-damage hit for every class in the game, and — with no count
  // bound either — as many of them per swing as the socket limiter allowed.
  //
  // This cannot go through _skillMultFor: E's row in SKILL_DMG_MULT is
  // { base: null, adv: null } (both variants are ATK buffs, they deal no
  // direct damage of their own), so that function correctly returns 0 for it
  // and 0 means "refuse" everywhere else. The three sources are the same ones
  // it reads, though — the levels and flags repos/stats.js pushed down through
  // setPlayerStats, never anything the packet claims.
  //
  // What is deliberately NOT checked is whether the 5-second buff is actually
  // RUNNING. madnessTimer lives only in the client (js/state.js) and no cast
  // event for it reaches the server at all, so the server has no way to know.
  // The residue is that a deathknight who has genuinely bought and switched on
  // the skill can splash while it is off cooldown-but-not-active; that is one
  // extra half-damage hit per swing for one class, a different order of thing
  // from the ~22x multiplier any class could take before.
  _canSplash(p) {
    const sd = p._sd || {};
    if ((p.type || sd.type) !== 'deathknight') return false;
    // studySkill writes level 1, so zero means unstudied and nothing else —
    // same reading as _skillMultFor above.
    const levels = p._skillLevels || sd.skillLevels || {};
    if ((Math.floor(Number(levels.E)) || 0) <= 0) return false;
    // Learned is the one-time book spend, active is the free toggle on top of
    // it — both, exactly like _advActive() in js/player.js, so a stale toggle
    // on an unlearned slot can't stand in for the book.
    const learned = p._advLearned || sd.advSkillLearned || {};
    const active = p._advActive || sd.advSkillActive || {};
    return !!(learned.E && active.E);
  }

  // ── перезарядка навыка на сервере ─────────────────────────────────────────
  // Заменяет общий порог SKILL_CD_MS/SKILL_BURST_MS для урона навыками. Тот
  // был один на все слоты и ловил не то: пускал любой навык раз в 0.4 с (а
  // настоящие перезарядки — 5-30 с), и при этом резал честные серии —
  // третий удар «Сильного удара» (240 мс после первого) и третья стрела
  // «Комбо-выстрела» (160 мс) приходили за окном в 150 мс и отбрасывались.
  //
  // Теперь каст — это запись на слот: когда начался и по кому сколько раз
  // уже попал. Попадание в окне SKILL_CAST_WINDOW_MS, пока по этой цели не
  // исчерпан skillMaxHitsPerTarget, — тот же каст. Иначе — новый, и он
  // пускается только после skillCooldownFloorMs (настоящая перезарядка слота
  // за вычетом максимального сокращения и запаса на сеть).
  // targetKey — id моба или сокет игрока; у них разные пространства имён.
  _skillCastGate(p, key, targetKey) {
    const now = Date.now();
    const casts = p._skillCasts || (p._skillCasts = {});
    const c = casts[key];
    const adv = this._advSlotActive(p, key);
    const [cls, slotKey] = this._slotClassKey(p, key);
    if (c && now - c.at <= SKILL_CAST_WINDOW_MS) {
      const n = c.hits.get(targetKey) || 0;
      if (n < skillMaxHitsPerTarget(cls, slotKey, adv)) { c.hits.set(targetKey, n + 1); return true; }
    }
    if (c && now - c.at < this._skillCdFloor(p, key, cls, slotKey, adv)) return false;
    casts[key] = { at: now, hits: new Map([[targetKey, 1]]) };
    return true;
  }

  _skillCdFloor(p, key, cls, slotKey, adv) {
    let lvl;
    if (key === FOREIGN_SKILL_KEY || key === SKIN_SKILL_KEY) {
      const fs = this._extraSkillOf(p, key);
      lvl = fs ? fs.level : 0;
    } else {
      const levels = p._skillLevels || (p._sd && p._sd.skillLevels) || {};
      // Продвинутый вариант — его собственный уровень (перезарядка «Бабочек»
      // падает с ним, SKILL_CD_ADV_LEVEL_FLOOR_SEC).
      lvl = adv ? Math.max(1, Math.floor(Number((p._advLevels || (p._sd && p._sd.advSkillLevels) || {})[key])) || 1)
                : levels[key];
    }
    return skillCooldownFloorMs(cls, slotKey, adv, lvl);
  }

  // Когда этот слот последний раз действительно попал (по мобу или игроку).
  // Читает skillHeal: «Прыжок за спину» лечит только при попадании.
  slotHitAt(socketId, key) {
    const p = this.players.get(socketId);
    return (p && p._slotHitAt && p._slotHitAt[key]) || 0;
  }

  pvpSkillAttack(attackerSocketId, targetSocketId, key) {
    const attacker = this.players.get(attackerSocketId);
    const target = this.players.get(targetSocketId);
    if (!attacker || !target) return null;
    if (!attacker.pvpMode && !this._warFoes(attacker, target)) return null;
    // Same belt-and-suspenders as pvpAttack: PK can never actually be on here,
    // but refuse the damage outright too.
    if (this.floor === FLOOR_IDS.left) return null;
    if (attacker.hp <= 0) return null;
    if (target.hp <= 0) return null;
    if (this._inSafeZone(attacker.x, attacker.y)) return null;
    if (this._inSafeZone(target.x, target.y)) return null;
    const dx = attacker.x - target.x, dy = attacker.y - target.y;
    // Same per-skill range as skillAttackEnemy — see _isRangedSingleTargetSkill.
    // _slotClassKey resolves the fifth slot to its borrowed (class, key)
    // instead of the literal 'X' — see its own comment.
    const _advActivePvp = this._advSlotActive(attacker, key);
    const [_slotCls, _slotKey] = this._slotClassKey(attacker, key);
    const _rangeLimitPvp = _isRangedSingleTargetSkill(_slotCls, _slotKey, _advActivePvp)
      ? ((_charDef(attacker.type)?.atkRange || 210) + SKILL_RANGE_SLACK)
      : 600;
    if (dx * dx + dy * dy > _rangeLimitPvp * _rangeLimitPvp) return null;
    // 0 means the slot's active variant deals no direct damage — a buff, a
    // heal or a pure stun. A client claiming a hit from one of those is
    // refused outright rather than falling back to a default.
    const mult = this._skillMultFor(attacker, key);
    if (!(mult > 0)) return null;
    // The slot's own cooldown, judged server-side — see _skillCastGate.
    if (!this._skillCastGate(attacker, key, 'p:' + targetSocketId)) return null;
    // Same defense-ignore as skillAttackEnemy — see SKILL_DEF_IGNORE.
    const _defIgnore2 = skillDefIgnoreOf(_slotCls, _slotKey, _advActivePvp);
    const _targetDef = _defIgnore2 > 0 ? Math.round(this._pvpDefOf(target) * (1 - _defIgnore2)) : this._pvpDefOf(target);
    const base = _pvpBase(this._pvpAtkOf(attacker), _targetDef, mult, pvpDamageMult(attacker.lvl, target.lvl));
    const { dmg, isCrit } = _critDmg(base, this._critChanceOf(attacker), this._critPowerOf(attacker));
    attacker.lastAtkSeq = (attacker.lastAtkSeq || 0) + 1;
    (attacker._slotHitAt || (attacker._slotHitAt = {}))[key] = Date.now();
    this._pvpHurt(target, dmg);
    attacker._pvpAt = Date.now();
    // «Разряд»: −20% защиты и игроку (Room._defOf), продлевается попаданием.
    const _defDownP = skillDefDownOf(_slotCls, _slotKey, _advActivePvp);
    if (_defDownP) {
      target._defDownUntil = Math.max(target._defDownUntil || 0, Date.now() + _defDownP.sec * 1000);
      target._defDownPct = _defDownP.pct;
    }
    this._vampGain(attacker, dmg);
    return { dmg, isCrit, x: target.x, y: target.y, hp: target.hp, cp: Math.round(target.cp), maxCp: this._maxCpOf(target) };
  }

  removePlayer(socketId) {
    // Hold a Fear hall open before the player record goes, rather than
    // releasing it on the spot — every other exit path (death, clearing the
    // last wave) releases it through deathBattleReturn, but a player who
    // simply vanishes — a disconnect, or the stale entry addPlayer drops on
    // a reconnect — never reaches one. Un-held, that left the hall owned by
    // a socket that no longer exists with nothing left to reclaim it (the
    // eventual disconnect handler had already run this same function), so
    // halls leaked one at a time until all 8 looked occupied and nobody
    // could enter at all. See _fearGraceStart/_fearGraceClaim: a reconnect
    // within the window gets the exact hall and wave back, and only a
    // window that elapses with no reconnect turns into a real release.
    const p = this.players.get(socketId);
    // С Трона ПК уходит вместе с игроком: на новом этаже запись комнаты
    // свежая (pvpMode false), клиент должен узнать то же (карма, если
    // есть, включит его обратно — karma.apply после входа).
    if (p && p._pvpZone) this.io.to(socketId).emit('pvpModeSync', { pvpMode: false });
    if (p && p._fearLane != null && !p._guildBoss) this._fearGraceStart(p);
    if (p && p.telegramId && Number.isFinite(p.cp) && p.hp > 0 && p.cp < this._maxCpOf(p)) {
      const now = Date.now();
      if (_cpCarry.size > 5000) for (const [k, v] of _cpCarry) if (now - v.hitAt >= CP_CARRY_TTL_MS) _cpCarry.delete(k);
      _cpCarry.set(p.telegramId, { cp: p.cp, hitAt: p._cpHitAt || 0 });
    }
    // Coop has no equivalent hold — a disconnect ends the run for both
    // participants immediately (_coopEjectOnDisconnect, server/index.js),
    // which releases this player's lane (and clears p._coopLane) before
    // removePlayer is ever called, so there's nothing left here to hold.
    this.players.delete(socketId);
    this.players.forEach(p2 => p2._known.delete(socketId));
    if (this.players.size === 0) this._stopLoop();
  }

  setPlayerChar(socketId, type, savedStats = null) {
    const p = this.players.get(socketId);
    if (!p) return;
    // See _charDef: `CHAR_DEF[type]` was truthy for 'constructor', '__proto__'
    // and every other Object.prototype key, and the NaN stats that came back
    // made the sender immortal and everything they hit unkillable.
    const cd = _charDef(type);
    if (!cd) return;
    // Computed BEFORE anything is written. computeStats reads baseAtk/baseDef/
    // baseMaxHp, upgrades and equipment straight out of the save blob, so it
    // has its own routes to a non-finite result that have nothing to do with
    // the class lookup above — and a half-applied class (type switched, stats
    // refused) would be a worse state to leave a player in than either.
    const s = savedStats ? computeStats(savedStats, cd, type, p.clanAtkBonus) : null;
    if (s && !_statsFinite(s, p.username || socketId, `setPlayerChar(${type})`)) return;
    p.type = type;
    p.pvpMode = false;
    p._profileRev++;
    if (s) {
      p.atk        = s.atk;
      p.def        = s.def;
      p.maxHp      = s.maxHp;
      p.critChance = s.critChance;
      p.critPower  = s.critPower;
      p.cpFlat     = s.cpFlat || 0;
      // hp === 0 is meaningful (the player died) and must not be confused with
      // "no hp in this save" — a truthy check treated 0 as missing data and
      // handed back a full heal, so anyone who reconnected (a backgrounded
      // tab getting suspended mid-session, a network blip) while dead, or
      // logged back in having quit during the death screen, resumed at full
      // HP with no death ever recorded.
      //
      // isFinite rather than `!= null` for the OTHER half of that: 0 still
      // passes (it is a number, and the paragraph above is why that matters),
      // but a NaN in the saved hp used to survive Math.min/Math.max untouched
      // and land in the record as the player's current health — immortality by
      // the same absorbing-NaN route _statsFinite exists to close, arriving
      // through the save blob instead of through the class table.
      p.hp    = Number.isFinite(savedStats.hp) ? Math.max(0, Math.min(savedStats.hp, p.maxHp)) : p.maxHp;
      p.lvl   = savedStats.lvl || 1;
      // The basis for statsUpdate's true-base recomputation, so it can
      // re-derive from stored equipment/upgrades instead of trusting the
      // client's own numbers. Written here, on every (re)selection; the
      // authoritative per-change path is setPlayerStats/setPlayerPet.
      p._sd = savedStats;
      p.petId = _petIdOf(savedStats);
    } else {
      p.hp = p.maxHp = cd.baseHP;
      p.atk = cd.baseAtk;
      p.def = cd.baseDef;
      p._sd = {};
      p.petId = null;
    }
  }

  // The pet, set directly rather than derived from a save blob. The blob is
  // gone: equipment is a set of rows now, and the session already knows which
  // one is in the 'pet' slot. Returns whether it changed, so the caller knows
  // whether the floor needs telling.
  setPlayerPet(socketId, petId) {
    const p = this.players.get(socketId);
    if (!p) return false;
    const id = petId || null;
    if (p.petId === id) return false;
    // Баф снятого питомца уходит вместе с ним. Иначе десять секунд после
    // снятия игрок держал бы прибавку от того, кого на нём уже нет — а
    // снять и надеть можно в любой момент.
    //
    // Только если питомец БЫЛ. Новая запись на другом этаже рождается без
    // питомца (null), и его выставляют уже после того, как туда перенесены
    // окна бафов (restoreSkillWindows). Сброс на null → питомец стирал
    // перенесённый баф питомца на каждой смене локации.
    if (p.petId) p._petBuffUntil = 0;
    p.petId = id;
    return true;
  }

  // Скин (облик) — как питомец: хранится в записи, рассылает сессия
  // (Session.syncSkin). Возвращает, поменялся ли он.
  setPlayerSkin(socketId, skinId) {
    const p = this.players.get(socketId);
    if (!p) return false;
    const id = skinId || null;
    if ((p.skin || null) === id) return false;
    p.skin = id;
    return true;
  }
  skinSnapshot() {
    const out = [];
    this.players.forEach(p => { if (p.skin) out.push({ id: p.socketId, skin: p.skin }); });
    return out;
  }

  // socketId -> equipped pet id, for everyone in the room who has one. Sent
  // to a player as they join so they see the pets that are already out,
  // instead of only ones equipped after they arrived.
  petSnapshot() {
    const out = [];
    this.players.forEach(p => { if (p.petId) out.push({ id: p.socketId, petId: p.petId }); });
    return out;
  }

  updatePlayerPos(socketId, x, y, facing, moving) {
    const p = this.players.get(socketId);
    if (!p) return;
    // ── первый пакет после того, как игрока поставил СЕРВЕР ────────────────
    // На новом этаже клиент несколько секунд живёт на СТАРОЙ карте — она едет
    // по сети — и всё это время шлёт прежнюю позицию раз в секунду. Если она
    // случайно попадает на пол новой карты, прежняя проверка («стена или
    // нет») её принимала и уже никогда не исправляла.
    //
    // Замерено: координаты спавна хаба — это пол и в Сотрудничестве (чужая
    // полоса, комната следующего этапа), и в Элитной зоне (внутри комнаты, в
    // сотне пикселей от пачки). Отсюда «спавнишся не в тій кімнаті» и «кидало
    // не с места, где портал».
    //
    // Окно короткое и отсчитывается от НОВОЙ серверной точки, поэтому
    // телепорты им не ломаются: они двигают игрока на сервере.
    // ── первые пакеты после того, как игрока поставил СЕРВЕР ───────────────
    // Клиент на новом этаже ещё несколько мгновений живёт на СТАРОЙ карте —
    // она едет по сети — и всё это время шлёт прежнюю позицию. Если она
    // случайно попадает на пол новой карты, прежняя проверка (только «стена
    // или нет») её принимала и уже никогда не исправляла: игрок оказывался в
    // чужой комнате навсегда.
    //
    // ── и почему это НЕ спор с клиентом ────────────────────────────────────
    // Первый заход отказывал все восемь секунд подряд. Клиент при этом
    // продолжал бежать, серверная позиция стояла на месте — и расстояние
    // росло с каждым пакетом: 881, 888, 895, 902. Тысяча двести восемьдесят
    // шесть отказов за двенадцать часов, и каждый — рывок на экране живого
    // человека. Это и есть «біжиш і є фрізи».
    //
    // Предохранитель существует ради ПЕРВЫХ пакетов, а не ради спора. Поэтому
    // он снимается сам, как только выполнено любое из двух:
    //
    //   клиент прислал honest-пакет  значит он уже на новой карте;
    //   отказов набралось ENTRY_MAX  значит договориться не вышло, и держать
    //                                игрока дальше вреднее, чем отпустить.
    //
    // Худший случай — пять пакетов, примерно одна шестая секунды. Незаметно.
    if (p._entryGuardUntil && Date.now() < p._entryGuardUntil) {
      const gdx = x - p.x, gdy = y - p.y;
      if (gdx * gdx + gdy * gdy > ENTRY_DRIFT_R2) {
        p._entryDrops = (p._entryDrops || 0) + 1;
        if (p._entryDrops >= ENTRY_MAX_DROPS) {
          // Договориться не вышло. Отпускаем и говорим об этом один раз: если
          // это повторяется часто, дело не в клиенте.
          p._entryGuardUntil = 0;
          console.warn(`[Room ${this.floor}] вход: ${p._entryDrops} отказов подряд `
            + `(последний ${Math.round(Math.hypot(gdx, gdy))}px) — снимаю предохранитель `
            + `для ${p.username || socketId}`);
        }
        return { refused: 'entry', x: p.x, y: p.y };
      }
      // Пакет честный — клиент на новой карте, предохранитель больше не нужен.
      p._entryGuardUntil = 0;
    }
    // A dead player's own client can keep sending playerMove (e.g. its "you
    // died" flow never ran because the tab was backgrounded for the fatal
    // hit) — without this, the server kept applying it, so the player could
    // walk and fight normally while every other client correctly rendered
    // them as dead (hp stuck at 0, since nothing ever prompted a respawn).
    //
    // Refusing the move alone left that split permanent, though: hp<=0 also
    // makes syncPlayerHp/healPlayer no-ops, and only a client-sent 'respawn'
    // clears it — which a client that never noticed it died will never send.
    // The player kept playing while everyone else saw a frozen corpse until
    // they happened to reconnect. So re-announce the death (throttled, it
    // arrives once per second at most) until their client acts on it.
    //
    // ── «после смерти несколько раз появляется окно возродиться» ────────────
    // Но НЕ тому клиенту, который уже нажал «Возродиться» и ждёт ответа. Его
    // обработчик (safeOn('respawn'), handlers2/world.js) асинхронный: пока он
    // идёт по своей транзакции — stats.of, setHp, запись штрафа, gameStart —
    // сокет продолжает принимать события, а p.hp здесь всё ещё 0.
    //
    // И первый же пакет в этом окне приходит гарантированно: respawnPlayer
    // (js/game.js) ставит себе 10% HP и переносит на точку спавна, а
    // netSendMove шлёт позицию именно при изменении координат или hp. То есть
    // playerMove отправляется в том же кадре, что и 'respawn', попадает сюда
    // раньше, чем транзакция успевает дойти до setPlayerHp, — и переобъявление
    // смерти прилетает клиенту, который только что закрыл окно. Клиент честно
    // обнуляет себе HP и показывает окно снова. Нажимает ещё раз — и гонка
    // повторяется, пока транзакция наконец не обгонит очередной playerMove.
    if (p.hp <= 0) {
      const now = Date.now();
      const awaitingRespawn = now - (p._respawnAt || 0) < RESPAWN_ANNOUNCE_GRACE_MS;
      if (!awaitingRespawn && now - (p._deathResendAt || 0) >= 1000) {
        p._deathResendAt = now;
        this.io.to(socketId).emit('playerHurt', { id: socketId, hp: 0 });
      }
      return;
    }
    // Non-finite values are refused: Math.floor(NaN) is NaN, which drops the
    // player out of the spatial grid entirely (invisible to everyone,
    // untargetable by enemy AI) and poisons every distance comparison. This is
    // not a movement rule — it's the guard that stops one malformed packet
    // corrupting room state.
    //
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    // Movement guard. There used to be no check here at all, on purpose: a
    // per-packet distance cap is what took this down in production, because
    // the world's own teleport pads move a player tens of thousands of pixels
    // through this very function (_updateTeleportPads, js/game.js) — and so do
    // respawn, floor changes, and the arena/guild-war/farm entrances. Any
    // per-jump rule has to enumerate every one of them, and mis-fires on real
    // players the day a new one is added.
    //
    // Distance over TIME needs no such list, which is the whole reason this
    // shape is safe where that one wasn't. A teleport is one enormous jump and
    // then nothing; a speedhack is continuous. So the budget is a token
    // bucket: it refills at the fastest speed the game can legitimately
    // produce and holds at most _MOVE_BUCKET_S seconds of it. A teleport —
    // or a lag spike that coalesces several seconds of running into a single
    // packet — drains it and it refills while the player carries on, costing
    // them nothing. Only sustained travel faster than the cap drains it faster
    // than it refills, and that is the only thing this can ever flag.
    if (_MOVE_GUARD !== 'off' && !this._checkMoveBudget(socketId, p, x, y)) return;
    // ── Walkability ─────────────────────────────────────────────────────────
    // Until now the server accepted ANY finite coordinate that fit the speed
    // budget and never asked whether a player could stand there. That is the
    // "кинуло в стену" report: the client's own collision is a per-axis check
    // against the destination with no swept test, so one oversized step — a
    // lag spike, a teleport pad, a respawn landing on geometry — puts the
    // character inside a wall, and the server writes it down as fact. From
    // then on every other client renders them in the wall too, and the enemy
    // AI happily walks up to them through it.
    //
    // The grid is right here (_isWall is already used for line of sight), so
    // the check costs one array lookup. What it must NOT do is trap anyone:
    //
    //   • a player ALREADY inside a wall is allowed to move anywhere, because
    //     refusing would pin them there permanently — the exact bug, made
    //     worse. Any move out is an improvement, and the next one lands on
    //     the normal rule again.
    //   • only the centre point is tested, not the body radius. A stricter
    //     test rejects legitimate movement along a corridor wall, and a
    //     refused step that looks legal is a worse experience than the rare
    //     clipped corner it would prevent.
    //
    // Returns the last good position so the caller can correct the client
    // rather than letting the two silently disagree about where the player is.
    if (this._isWall(x, y) && !this._isWall(p.x, p.y)) {
      p._wallRefusals = (p._wallRefusals || 0) + 1;
      return { refused: 'wall', x: p.x, y: p.y };
    }
    // Спот с порогом по уровню (SPOT_GATE_FLOORS): войти ниже порога нельзя,
    // выйти — всегда (кто уже внутри, тот не заперт).
    if (this._spotGateAt(x, y, p.lvl) && !this._spotGateAt(p.x, p.y, p.lvl)) {
      return { refused: 'spot_gate', x: p.x, y: p.y };
    }
    // Подземелье's own class zones need no check here: each is its own
    // floor (server/game/floors.js), entered only from a pad gated by class
    // at the door (resolveFloor, server/world.js) — there's no shared floor
    // with another class's zone on it for a walking player to ever reach,
    // unlike the old Башня's single floor with 7 corridors on it, which is
    // what the classGate bounds-rectangle check that used to live here
    // (this._dungeon.tower.gates) existed to guard.
    // undefined means a client still running the pre-authoritative-flag
    // bundle (mid-rollout, tab open since before the deploy) — its 'mv'
    // packet has no 5th element at all. Leaving p.moving untouched in that
    // case sticks it at whatever it was when the connection started (false,
    // set at spawn) for as long as that tab stays open: position keeps
    // updating normally, but every other client reads a permanent 'idle'
    // for a player who is plainly running. Fall back to inferring it from
    // the position change since the last packet instead — the same idea the
    // client used to do, but on two known-good, un-buffered points 25ms
    // apart rather than through the render-side interpolation lag.
    if (moving === undefined) {
      const ddx = x - p.x, ddy = y - p.y;
      moving = (ddx * ddx + ddy * ddy) > 0.1;
    }
    p.x = x; p.y = y; p.facing = facing; p.moving = moving;
  }

  // Returns false only when the move must be refused (enforce mode, bucket
  // empty). Always does the accounting first, so 'log' mode measures exactly
  // what 'enforce' would have acted on — the point of running it in log mode
  // for a while before switching is that the two cannot disagree.
  _checkMoveBudget(socketId, p, x, y) {
    const now = Date.now();
    if (p._mvAt === undefined) {
      // First packet of the session: no elapsed time to earn budget over, so
      // start full rather than empty. Otherwise the spawn-to-first-step move
      // would be judged against a bucket that has never refilled.
      p._mvAt = now;
      p._mvBudget = _MOVE_SPEED_CAP * _MOVE_BUCKET_S;
      return true;
    }
    const elapsed = Math.max(0, (now - p._mvAt) / 1000);
    p._mvAt = now;
    p._mvBudget = Math.min(_MOVE_SPEED_CAP * _MOVE_BUCKET_S,
      (p._mvBudget || 0) + elapsed * _MOVE_SPEED_CAP);
    const dx = x - p.x, dy = y - p.y;
    const travelled = Math.sqrt(dx * dx + dy * dy);
    if (travelled <= p._mvBudget) { p._mvBudget -= travelled; return true; }
    // Overdrawn. The bucket goes to zero rather than negative: a single
    // teleport must cost one bucket, not put the player in debt for the
    // minutes it would take to pay off a 30,000px jump.
    p._mvBudget = 0;
    // Strikes decay by falling out of the window rather than being counted
    // down, so a player who overdraws once an hour never accumulates any.
    p._mvStrikes = (now - (p._mvStrikeAt || 0) <= _MOVE_STRIKE_WINDOW_MS) ? (p._mvStrikes || 0) + 1 : 1;
    p._mvStrikeAt = now;
    if (p._mvStrikes < _MOVE_STRIKES) return true;   // a teleport, or a lag burst
    const refusing = _MOVE_GUARD === 'enforce';
    // Counted BEFORE the log throttle, so the one line that does get printed
    // says how many refusals it stands for. Now that enforce is the default,
    // a refusal is the server pulling a real player backwards, and the
    // throttle means twenty-nine seconds out of every thirty of that leave no
    // trace at all — which would make the only evidence of a false positive
    // the player complaining about it. _wallRefusals, the other refusal on
    // this path, is counted the same way.
    if (refusing) p._mvRefused = (p._mvRefused || 0) + 1;
    if (now - (p._mvWarnAt || 0) >= _MOVE_LOG_EVERY_MS) {
      p._mvWarnAt = now;
      console.warn(`[move] ${p.username || socketId}: ${p._mvStrikes} overdrafts in ` +
        `${_MOVE_STRIKE_WINDOW_MS}ms, last ${Math.round(travelled)}px in ${Math.round(elapsed * 1000)}ms ` +
        `(cap ${Math.round(_MOVE_SPEED_CAP)}px/s) — ` +
        `${refusing ? `refusing (${p._mvRefused} this session)` : 'allowed, MOVE_GUARD=log'}`);
    }
    if (!refusing) return true;
    // Refusing alone would leave the client believing it is somewhere the
    // server will never agree with — it renders its own position locally and
    // gameState only carries OTHER players — so it has to be told where it
    // actually is, or a false positive strands it permanently.
    //
    // Throttled: refusals arrive at the client's own send rate (30/s — this
    // said 20/s, from the same stale figure corrected at _MOVE_STRIKES above;
    // netSendMove's own measurement is 30Hz), and answering every one of them
    // would put a steady 30 packets a second on the wire for as long as the
    // player keeps trying. Four a second re-anchors them just as fast as they
    // can act on it.
    if (now - (p._mvCorrectAt || 0) >= 250) {
      p._mvCorrectAt = now;
      this.io.to(socketId).emit('posCorrect', { x: p.x, y: p.y });
    }
    return false;
  }

  // ── пассивная регенерация HP ───────────────────────────────────────────────
  // Её не было. Совсем: hpRegen считался (compute() в repos/stats.js, строка
  // выше в этом файле), клался в p.hpRegen — и не читался больше нигде. А
  // клиент своё HP регенерировал каждый кадр (js/game.js: `player.hp +=
  // player.hpRegen * dt`).
  //
  // Значит два числа расходились ровно на всё, что игрок за сессию залечил, и
  // расходились БЕЗ ГРАНИЦЫ — час фарма 30-го уровня это несколько тысяч HP.
  // Комната — власть над уроном и над смертью, поэтому убивало по ЕЁ числу,
  // пока на экране стояло своё:
  //
  //   «многие с фулл хп падают, сервер и клиент будто неправильные цифры»
  //   «бился с 28 лвл монстрами, в один момент тупо убивают, а у него ещё
  //    оставалось 985 hp»
  //
  // Тем же самым объясняется и вторая жалоба: Session.savePosition пишет в базу
  // hp ИЗ КОМНАТЫ, поэтому вылеченное значение туда не попадало никогда —
  // «здоровье восстанавливается, затем перезаходишь и возвращается к
  // первичному показателю».
  //
  // Считает СЕРВЕР, а не принимает от клиента. Ровно для приёма был когда-то
  // написан syncPlayerHp — и удалён, не получив за всё время ни одного
  // вызова: клиент, который сообщает своё HP, это клиент, который может
  // сообщать maxHp вечно. Формула здесь одна и та же с той, которой клиент
  // предсказывает, так что предсказание и правда совпадают по построению, а
  // синхронизация ниже правит только дрейф.
  //
  // ── что сюда добавилось после первых суток ────────────────────────────────
  // Пассивной регенерацией дело не ограничилось. Клиент лечил себя ещё тремя
  // способами, о которых сервер не знал:
  //
  //   безопасная зона  +1 HP/сек в хабе (js/game.js). Полоса дёргалась
  //                    120 → 121 → 120: клиент прибавлял, сервер не знал,
  //                    поправка возвращала обратно. Позицию сервер видит —
  //                    значит, и правило его;
  //   «Бабочки»        5% maxHp в секунду десять секунд (продвинутый Q
  //                    чернокнижника) — таймер жил только в кадре клиента;
  //   вампиризм        доля нанесённого урона (Q Рыцаря Смерти). Урон
  //                    применяет сервер, так что считать возврат может только
  //                    он — см. _vampGain ниже.
  //
  // Все они теперь здесь. Клиент предсказывает ровно две непрерывные —
  // пассивную и зону, — потому что только у них есть общая формула на каждый
  // кадр. Разовых лечений он больше не выдумывает вовсе.
  _regenTick(p, dt, now) {
    // ── мёртвый не лечится и не копит тики ────────────────────────────────
    if (p.hp <= 0) { p._butterAt = 0; return; }

    // ── а вот ПОЛНОЕ здоровье больше не выходит отсюда сразу ──────────────
    // Раньше выходило — и это стоило двух разных поломок.
    //
    // Первая: часы «Бабочек». Накопитель _butterAt стоит на месте, пока эта
    // функция до него не доходит, а цикл ниже отматывает ВСЕ пропущенные
    // секунды разом. Полное здоровье десять секунд, потом удар — и следующий
    // же тик выдавал десять тиков лечения подряд. Навык обещает один в
    // секунду.
    //
    // Вторая: вампиризм. Он лечит не здесь, а в _vampGain, с каждого
    // нанесённого удара, и своего пакета у него нет — HP до полосы доезжает
    // ровно этой синхронизацией. Дохилившись вампиризмом до потолка, игрок
    // переставал её получать вовсе: сервер знает полное здоровье, а на экране
    // остаётся то, каким оно было до боя. Дальше хуже — клиент вычитает урон
    // из СВОЕГО числа, так что расхождение уже не сходится само.
    //
    // Поэтому дальше идёт весь тик, а от лечения при полном здоровье
    // защищают Math.min и условия внутри.
    const cap = this._maxHpOf(p);
    const full = p.hp >= cap;
    let rate = p.hpRegen;
    // Проверяется, а не предполагается: p.hpRegen заполняет setPlayerStats, и
    // между входом в комнату и первым его вызовом игрок уже здесь. `undefined
    // * dt` даёт NaN, а NaN в hp поглощающий — все последующие `hp <= 0`
    // ложны, и один такой тик сделал бы игрока не «нелечащимся», а бессмертным.
    // То же правило, что healPlayer записал у себя ниже.
    if (!Number.isFinite(rate) || rate < 0) rate = 0;

    // Безопасная зона. Прибавка непрерывная, как и пассивная, поэтому клиент
    // может предсказывать её тем же выражением — и предсказывает.
    if (this._inSafeZone(p.x, p.y)) rate += SAFE_ZONE_REGEN_PER_SEC;
    // «Регенерация» (Rune Fighter E base) — flat HP/sec while the window is
    // open, folded straight into the continuous rate rather than its own
    // discrete tick (unlike «Бабочки» below): a flat per-second rate needs no
    // tick-catch-up bookkeeping the way a PERCENTAGE tick does.
    if (p._regenHotUntil > now) rate += (p._regenHotRate || 0);

    const before = p.hp;
    if (rate > 0 && !full) p.hp = Math.min(cap, p.hp + rate * dt);
    if (p._regenHotUntil > now) this._gainCp(p, (p._regenHotRate || 0) * dt);

    // «Бабочки» — не ставка в секунду, а тик РАЗ в секунду, и накопитель нужен
    // именно поэтому: комната тикает сорок раз в секунду, и размазать 5% по
    // сорока тикам значило бы лечить не то, что обещает описание навыка.
    // Граница ВКЛЮЧИТЕЛЬНАЯ. Окно ставится как cast + 10000, а тики идут на
    // +1000, +2000 ... +10000 — и последний приходится ровно на конец окна.
    // Со строгим `>` он не наступал никогда: навык, обещающий десять тиков,
    // давал девять.
    if (p._butterfliesUntil >= now) {
      // Отсчёт по ЧАСАМ, а не накоплением dt. Сорок раз в секунду прибавлять
      // 0.025 — это сорок операций с плавающей точкой, и сумма выходит
      // 0.9999999999999999: условие `>= 1` не срабатывает, и за каждые десять
      // секунд навык терял по тику. Ровно это и показала проверка — три
      // ожидаемых тика превратились в два.
      if (!p._butterAt) p._butterAt = now;
      // Условие полноты проверяется ВНУТРИ цикла, а не сторожит его снаружи:
      // час отматывается в любом случае, а лечит тик только когда есть что
      // лечить. Это и есть разница между «пропустил тик» и «отложил десять».
      while (now - p._butterAt >= 1000) {
        p._butterAt += 1000;
        // С включённым ПК — BUTTERFLIES_TICK_PCT_PVP: окно 10 с + уровень при
        // перезарядке 8 с держится непрерывно, и 5% в секунду перекрывали
        // входящий урон почти любого класса — целитель в PvP не умирал.
        const tickPct = p.pvpMode ? BUTTERFLIES_TICK_PCT_PVP : BUTTERFLIES_TICK_PCT;
        const tick = Math.max(1, Math.round(p.maxHp * tickPct));
        // CP — тем же тиком, даже при полном здоровье.
        this._gainCp(p, tick);
        if (p.hp >= p.maxHp) continue;
        p.hp = Math.min(p.maxHp, p.hp + tick);
        this.io.to(p.socketId).emit('skillHealTick', { amount: tick, kind: 'butterflies' });
      }
    } else if (p._butterAt) {
      p._butterAt = 0;
    }

    // ── что вообще требует синхронизации ──────────────────────────────────
    // Изменение здесь — или отметка _hpDirty, которую ставит лечение, идущее
    // МИМО этой функции (_vampGain). Без второго условия вампиризм не имел
    // способа доехать до полосы: при полном здоровье p.hp тут не меняется, и
    // синхронизация не отправлялась никогда.
    const dirty = !!p._hpDirty;
    if (p.hp === before && !dirty) return;
    // Раз в секунду — и ещё раз в тот момент, когда полоса заполнилась. Без
    // второго условия стороны замирали бы в паре очков друг от друга навсегда:
    // полное HP больше не порождает синхронизаций.
    const filled = p.hp >= p.maxHp && before < p.maxHp;
    if (!filled && now - (p._hpSyncAt || 0) < HP_SYNC_EVERY_MS) return;
    p._hpSyncAt = now;
    p._hpDirty = false;
    // ТОЧНОЕ значение, а не Math.floor. Пол здесь и был причиной дёрганья
    // 120 → 121 → 120: клиент держал 120.9, сервер присылал 120, клиент
    // прыгал вниз, за секунду дорастал до 121.4 — и обратно. Дробная часть на
    // полосе не видна, но именно она отличает поправку от рывка.
    this.io.to(p.socketId).emit('hpSync', { hp: Math.round(p.hp * 100) / 100 });
  }

  // ── вампиризм ──────────────────────────────────────────────────────────────
  // Возврат здоровья долей НАНЕСЁННОГО урона. Клиент считал его сам
  // (_applyVampirism, js/player.js) — при том, что урон применяет комната, то
  // есть единственный, кто знает настоящее число, лечения не делал.
  //
  // Окно ставит обработчик навыка (skillHeal), а не клиент: тот сообщает
  // только КАКОЙ навык нажат, и только после проверки класса и изученности.
  _vampGain(attacker, dmg) {
    if (!attacker || attacker.hp <= 0 || !(dmg > 0)) return;
    if (!(attacker._vampUntil > Date.now())) return;
    const heal = Math.max(1, Math.round(dmg * (attacker._vampPct || 0)));
    this._gainCp(attacker, heal);
    const before = attacker.hp;
    attacker.hp = Math.min(attacker.maxHp, attacker.hp + heal);
    const got = Math.round(attacker.hp - before);
    if (got <= 0) return;
    this.io.to(attacker.socketId).emit('skillHealTick', { amount: got, kind: 'vampirism' });
    // ── и САМО здоровье, а не только цифра над головой ────────────────────
    // 'skillHealTick' рисует «+37♥» и не трогает player.hp у клиента — это
    // одна анимация. Здоровье вампиризма доезжало только попутной
    // синхронизацией из _regenTick, то есть в лучшем случае через секунду, а
    // при полном здоровье не доезжало вообще (см. разбор там же).
    //
    // Своего пакета на удар здесь нет намеренно: вампиризм срабатывает на
    // КАЖДОМ попадании, а веерный навык — на каждой цели сразу, и пакет на
    // попадание был бы худшим обменом, чем задержка, которую он лечит.
    // Отметка попадает в тот же поток раз в секунду, что и регенерация.
    attacker._hpDirty = true;
  }

  // ── навыки эпических питомцев ──────────────────────────────────────────────
  // Единственный навык в игре, который никто не нажимает: питомец применяет
  // его сам раз в PET_SKILL_PERIOD_MS. Поэтому и живёт он здесь, в тике
  // комнаты, а не в обработчике — нажатия, которое можно было бы проверить,
  // просто нет.
  //
  // Окно у него СВОЁ (_petBuff*), а не общее с навыками игрока (_buff*), и
  // это не дублирование: общее окно одно на игрока и перезаписывается
  // целиком (см. setSkillWindow). Питомец, срабатывающий каждые тридцать
  // секунд, затирал бы им чужой баф — игрок нажал «Щит», а через мгновение
  // от щита осталась запись питомца. Два окна складываются, как и должны
  // складываться два разных источника.
  //
  // Часы отсчитываются от ПОЯВЛЕНИЯ записи, а не от нуля: иначе первый же
  // тик после входа в комнату выдал бы навык сразу, и дверь туда-обратно
  // стала бы способом применять его без ожидания.
  _petSkillTick(p, now) {
    const sk = petSkillOf(p.petId);
    // Питомца нет или он не эпический — часы сбрасываются, чтобы следующий
    // надетый начинал отсчёт заново, а не доедал чужой.
    if (!sk) { p._petSkillAt = 0; return; }
    if (p.hp <= 0) return;                       // мёртвый питомца не зовёт
    if (!p._petSkillAt) {
      p._petSkillAt = now;
      // Часы завелись — клиенту сообщается, через сколько ждать первое
      // применение. Без этого кружок в углу первые тридцать секунд после
      // входа (и после каждого переподключения) показывал бы пустоту: сам
      // он фазу знать не может, а следующий раз узнал бы только с выстрелом.
      this.io.to(p.socketId).emit('petSkillCd', { petId: p.petId, nextIn: PET_SKILL_PERIOD_MS });
      return;
    }
    if (now - p._petSkillAt < PET_SKILL_PERIOD_MS) return;
    p._petSkillAt = now;

    // Разовое лечение (Нёрб). Доля от максимума С УЧЁТОМ бафов — _maxHpOf, а
    // не p.maxHp: под «Пульсом» потолок выше, и лечение процентом должно
    // считаться от того же числа, к которому потом прижимается.
    let healed = 0;
    if (sk.healPct) {
      const cap = this._maxHpOf(p);
      if (p.hp < cap) {
        const before = p.hp;
        p.hp = Math.min(cap, p.hp + Math.max(1, Math.round(cap * sk.healPct)));
        healed = Math.round(p.hp - before);
        // Полосу отправит _regenTick следующей же строкой цикла — своего
        // пакета на здоровье здесь нет по той же причине, что и у
        // вампиризма (см. _vampGain).
        p._hpDirty = true;
        this.io.to(p.socketId).emit('skillHealTick', { amount: healed, kind: 'pet' });
      }
    }

    // Боевое окно (Грут, Вилорд). Пустое у лечащего навыка — открывать окно
    // с единичными множителями значило бы рисовать баф там, где его нет.
    const buffs = !!(sk.atk || sk.def || sk.critPower || sk.haste);
    if (buffs) {
      p._petBuffUntil = now + PET_SKILL_DUR_MS;
      p._petBuffAtk = sk.atk || 1;
      p._petBuffDef = sk.def || 1;
      p._petBuffCritPower = sk.critPower || 0;
      p._petBuffHaste = sk.haste || 1;
    }

    // Клиенту — чтобы значок встал среди бафов и панель показала те же
    // числа, по которым уже считается бой. sec = 0 у разового навыка: клиент
    // по нему и понимает, что держать нечего.
    this.io.to(p.socketId).emit('petSkill', {
      petId: p.petId,
      sec: buffs ? PET_SKILL_DUR_MS / 1000 : 0,
      healed,
    });
  }

  // Окно вампиризма, «Бабочек» и ускорения. Ставится из обработчика навыка
  // ПОСЛЕ того, как сервер проверил класс, изученность и уровень — здесь
  // только запись.
  setSkillWindow(socketId, kind, ms, pct) {
    const p = this.players.get(socketId);
    if (!p) return false;
    const until = Date.now() + Math.max(0, ms);
    if (kind === 'vampirism') { p._vampUntil = until; p._vampPct = pct; return true; }
    if (kind === 'butterflies') { p._butterfliesUntil = until; p._butterAt = Date.now(); return true; }
    if (kind === 'haste') { p._hasteUntil = until; p._hasteMult = pct; return true; }
    // «Регенерация» (Rune Fighter E base) — flat HP/sec, own window because
    // the rate is a flat number (5+level) rather than a percentage of maxHp
    // like «Бабочки» above; see _regenTick.
    if (kind === 'regen') { p._regenHotUntil = until; p._regenHotRate = Number(pct) || 0; return true; }
    // Боевой баф: множители атаки и защиты плюс прибавки к криту и (со
    // «Пульса», Rune Fighter R adv) максимуму здоровья. Приходит объектом,
    // потому что один навык может давать несколько сразу (у Танка
    // продвинутый E — и защита, и атака).
    //
    // Окно — НА СЛОТ (pct.slot), а не одно на игрока. Одно общее окно
    // затиралось любым следующим бафом: «Жадность» рыцаря смерти (+5% силы
    // крита на 20 минут) пропадала от первого же нажатия E или Q, потому что
    // их пятисекундный баф вставал на её место и через пять секунд кончался.
    // Повторный каст того же слота по-прежнему заменяет свой баф.
    if (kind === 'buff') {
      const slot = String((pct && pct.slot) || '_');
      (p._buffs || (p._buffs = {}))[slot] = {
        until,
        atk: Number(pct && pct.atk) || 1,
        def: Number(pct && pct.def) || 1,
        critChance: Number(pct && pct.critChance) || 0,
        critPower: Number(pct && pct.critPower) || 0,
        hp: Number(pct && pct.hp) || 1,
      };
      return true;
    }
    return false;
  }

  // ── окна навыков переживают смену этажа ───────────────────────────────────
  // Каждый этаж — своя Room со своим списком игроков, и переход это
  // removePlayer + addPlayer: запись создаётся ЗАНОВО, с чистыми полями. Все
  // четыре окна — вампиризм, «Бабочки», ускорение и боевой баф — жили только
  // в этой записи и молча пропадали на пороге.
  //
  // Видно это было ровно как «иногда не работает»: включил вампиризм, прошёл
  // в дверь — и он больше не лечит, хотя в HUD клиента таймер идёт своим
  // ходом (js/state.js крутит его у себя). Ни отказа, ни сообщения — просто
  // навык, который перестал делать то, что делал секунду назад.
  //
  // Переносятся АБСОЛЮТНЫЕ сроки, а не остатки: окно кончается в тот же
  // момент времени, в который кончилось бы без перехода. Дорога через дверь
  // не продлевает баф и не съедает его.
  skillWindowsOf(socketId) {
    const p = this.players.get(socketId);
    if (!p) return null;
    const now = Date.now();
    // Истёкшие не переносятся вовсе: перенести их значило бы записать в новую
    // комнату прошлое, которое ей всё равно нечего делать.
    const live = (until) => (until > now ? until : 0);
    const w = {
      vampUntil: live(p._vampUntil || 0), vampPct: p._vampPct || 0,
      butterfliesUntil: live(p._butterfliesUntil || 0), butterAt: p._butterAt || 0,
      hasteUntil: live(p._hasteUntil || 0), hasteMult: p._hasteMult || 1,
      regenHotUntil: live(p._regenHotUntil || 0), regenHotRate: p._regenHotRate || 0,
      buffs: Object.fromEntries(Object.entries(p._buffs || {}).filter(([, b]) => live(b.until))),
      // Питомец переносит ДВЕ вещи: своё окно и свои часы. Без вторых дверь
      // стала бы сбросом отсчёта — а этажи здесь переходят постоянно, и
      // навык «раз в тридцать секунд» у ходока не срабатывал бы вовсе.
      petBuffUntil: live(p._petBuffUntil || 0),
      petBuffAtk: p._petBuffAtk || 1, petBuffDef: p._petBuffDef || 1,
      petBuffCritPower: p._petBuffCritPower || 0, petBuffHaste: p._petBuffHaste || 1,
      petSkillAt: p._petSkillAt || 0,
    };
    return (w.vampUntil || w.butterfliesUntil || w.hasteUntil || w.regenHotUntil || Object.keys(w.buffs).length ||
            w.petBuffUntil || w.petSkillAt) ? w : null;
  }

  restoreSkillWindows(socketId, w) {
    const p = this.players.get(socketId);
    if (!p || !w) return;
    if (w.vampUntil) { p._vampUntil = w.vampUntil; p._vampPct = w.vampPct; }
    if (w.regenHotUntil) { p._regenHotUntil = w.regenHotUntil; p._regenHotRate = w.regenHotRate; }
    if (w.butterfliesUntil) {
      p._butterfliesUntil = w.butterfliesUntil;
      // Часы тика переносятся вместе с окном, иначе первый же тик на новом
      // этаже пришёл бы не по расписанию — см. _regenTick.
      p._butterAt = w.butterAt || Date.now();
    }
    if (w.hasteUntil) { p._hasteUntil = w.hasteUntil; p._hasteMult = w.hasteMult; }
    if (w.buffs && Object.keys(w.buffs).length) p._buffs = { ...w.buffs };
    if (w.petBuffUntil) {
      p._petBuffUntil = w.petBuffUntil;
      p._petBuffAtk = w.petBuffAtk; p._petBuffDef = w.petBuffDef;
      p._petBuffCritPower = w.petBuffCritPower; p._petBuffHaste = w.petBuffHaste;
    }
    if (w.petSkillAt) p._petSkillAt = w.petSkillAt;
  }

  // ── атака и защита С УЧЁТОМ бафов ─────────────────────────────────────────
  // p.atk и p.def приходят из repos/stats.js: класс, уровень, снаряжение,
  // пассивки, зелья. Всё это постоянное. А боевые бафы навыков — «+80% DEF»,
  // «+20% ATK», «Безумие» — жили ТОЛЬКО в js/player.js, в функции, которая
  // пересобирает эти числа для ОТРИСОВКИ.
  //
  // Урон же считает сервер, всеми пятью формулами ниже. Поэтому баф менял
  // цифру в панели и не менял ничего больше. Игрок измерил это точнее любого
  // лога: защита 319, моб с атакой 381 бьёт по 62; включает «+80% DEF», в
  // панели 574 — моб бьёт те же 62.
  //
  // Окно ставит обработчик навыка ПОСЛЕ проверки класса и изученности; клиент
  // присылает только клавишу. Множители — из общей таблицы (SKILL_BUFFS), той
  // же, по которой рисует клиент, так что разойтись им негде.
  // Все живые бафы игрока одним набором: множители (атака, защита, здоровье)
  // перемножаются, прибавки к криту складываются — как в recompute() у
  // клиента, где у каждого навыка свой таймер.
  _buffAgg(p) {
    const agg = { on: false, atk: 1, def: 1, hp: 1, critChance: 0, critPower: 0 };
    const now = Date.now();
    for (const b of Object.values((p && p._buffs) || {})) {
      if (!(b.until > now)) continue;
      agg.on = true;
      agg.atk *= b.atk; agg.def *= b.def; agg.hp *= b.hp;
      agg.critChance += b.critChance; agg.critPower += b.critPower;
    }
    return agg;
  }
  _buffOn(p) { return this._buffAgg(p).on; }
  // Окно питомца — отдельное от навычного (см. _petSkillTick), поэтому и
  // читается отдельно, и МНОЖИТСЯ поверх: это два разных источника, а не две
  // записи одного.
  _petBuffOn(p) { return !!(p && p._petBuffUntil > Date.now()); }
  _atkOf(p) {
    let a = (p.atk || 0) * this._buffAgg(p).atk;
    if (this._petBuffOn(p)) a *= (p._petBuffAtk || 1);
    return a;
  }
  _defOf(p) {
    let d = (p.def || 0) * this._buffAgg(p).def;
    if (this._petBuffOn(p)) d *= (p._petBuffDef || 1);
    if ((p._defDownUntil || 0) > Date.now()) d *= 1 - (p._defDownPct || 0);
    return d;
  }
  // «Пульс» (Rune Fighter R adv) — the one skill buffing maxHP. p.maxHp
  // itself is never touched: it's rebuilt wholesale by setPlayerStats on
  // every level-up/gear-change/floor-transition (repos/stats.js), the same
  // way p.atk/p.def are, and multiplying it in place here would go stale the
  // instant any of those ran mid-buff. Read on demand instead, exactly like
  // _atkOf/_defOf — the two places that gate healing (setPlayerHp's clamp,
  // _regenTick's "already full" check) call this rather than p.maxHp.
  _maxHpOf(p) { return Math.floor((p.maxHp || 0) * this._buffAgg(p).hp); }
  _critChanceOf(p) {
    const c = (p && p.critChance) || 0;
    // Тот же потолок 0.80, что и в repos/stats.js: иначе баф крита в связке с
    // экипировкой делает критом каждый удар, и характеристика перестаёт что-то
    // значить.
    return Math.min(0.80, c + this._buffAgg(p).critChance);
  }
  _critPowerOf(p) {
    let c = (p && p.critPower) || 1.5;
    c += this._buffAgg(p).critPower;
    if (this._petBuffOn(p)) c += (p._petBuffCritPower || 0);
    return c;
  }

  // Ударов в секунду, на которые этот игрок имеет право. Считает сервер, из
  // класса, уровня, снаряжения и пассивок (repos/stats.js) — подделать клиент
  // не может. Навычное ускорение — окно, открытое сервером после проверки
  // навыка, а не число из пакета.
  _attackRate(p) {
    let as = Number(p && p.atkSpeed);
    if (!Number.isFinite(as) || as <= 0) as = ATTACK_RATE_FALLBACK;
    const now = Date.now();
    if (p._hasteUntil > now && p._hasteMult > 1) as *= p._hasteMult;
    // Ускорение питомца (Вилорд) — своим окном и своим множителем, поверх
    // навычного: два источника ускорения складываются, как и два источника
    // атаки выше.
    if (p._petBuffUntil > now && p._petBuffHaste > 1) as *= p._petBuffHaste;
    // Танк и Рыцарь Смерти: ЦП ниже половины — удары вдвое чаще.
    as *= lowCpHasteMult(p.type, p.cp, this._maxCpOf(p));
    return as;
  }

  // ── ведро вместо порога ────────────────────────────────────────────────────
  // Сначала здесь стоял простой порог: удар принимается, если с предыдущего
  // прошло не меньше 1/atkSpeed (с допуском 15% на дрожание). В проде он тут же
  // показал, чего не показывали замеры: 25% ударов отклонялось с причиной
  // too_soon у КАЖДОГО активно бьющего игрока.
  //
  // Клиент при этом не бьёт быстрее, чем умеет — он планирует замах ровно на
  // 1/atkSpeed и, из-за квантования по кадрам, скорее чуть медленнее. Раньше
  // приходят ПАКЕТЫ: TCP склеивает два подряд после короткой заминки, и сервер
  // видит их в одну миллисекунду. Порог по последнему принятому удару такой
  // сдвоенности не переживает никак — второй пакет всегда «слишком рано», —
  // и никакой допуск этого не чинит, потому что дело не в величине зазора, а
  // в том, что зазор мерится не от того.
  //
  // Ведро мерит ПОТОК. За паузу накапливается право на удар, склеенная пара
  // тратит накопленное и проходит целиком, а долгосрочный темп остаётся ровно
  // равен скорости атаки — то есть потолок стал ТОЧНЫМ, допуск больше не нужен
  // и не раздаёт лишних процентов.
  //
  // Пустое ведро — это уже не дрожание, а поток быстрее, чем персонаж умеет
  // бить: ровно то, что и должно отклоняться.
  _attackAllowed(attacker, now) {
    const perMs = this._attackRate(attacker) / 1000;
    const last = attacker._atkBudgetAt;
    // Первый удар в сессии — с полным ведром: игрок, только вошедший в мир, не
    // должен ждать, и накапливать ему было негде.
    let budget = (last == null) ? ATTACK_BURST_MAX
      : Math.min(ATTACK_BURST_MAX, (attacker._atkBudget || 0) + (now - last) * perMs);
    attacker._atkBudgetAt = now;
    if (budget < 1) { attacker._atkBudget = budget; return false; }
    attacker._atkBudget = budget - 1;
    return true;
  }

  // ── здесь стоял syncPlayerHp ──────────────────────────────────────────────
  // Он принимал HP ОТ КЛИЕНТА и пропускал прибавки со скоростью
  // MAX_HP_REGEN_PER_SEC. Вызова у него не было ни одного: здоровье в этой
  // сборке считает только сервер, и принимать его число обратно означало бы
  // открыть ровно ту дверь, которую всё остальное здесь закрывает.
  //
  // Удалён, а не оставлен «на всякий случай»: мёртвая функция с таким именем —
  // это приглашение позвать её, а комментарии выше по файлу ссылались на неё
  // как на работающую защиту, которой она никогда не была.

  // ── ПРИБАВИТЬ здоровье, а не назначить его ────────────────────────────────
  // Разница не косметическая, и зелье — тот случай, где она видна.
  //
  // Обработчик зелья читал HP из комнаты, уходил в базу и возвращался с
  // ГОТОВЫМ числом «стало столько-то», которое ставилось поверх. Всё, что
  // случилось за круговой путь, стиралось: удар, пришедший в эти
  // десятки миллисекунд, отменялся зельем — оно возвращало здоровье, каким
  // оно было ДО удара, плюс своё. В обратную сторону так же: натикавшая
  // регенерация пропадала.
  //
  // Прибавка такой дыры не имеет: сколько зелье лечит — решает каталог,
  // а от чего — живое число комнаты в момент применения.
  //
  // NaN отвергается здесь, потому что записанный в hp он поглощающий: все
  // последующие сравнения, включая проверку смерти `hp <= 0`, становятся
  // ложными, и игрок остаётся живым и неубиваемым навсегда.
  healPlayer(socketId, amount) {
    const p = this.players.get(socketId);
    if (!p || p.hp <= 0) return 0;
    if (!Number.isFinite(amount) || amount <= 0) return 0;
    const before = p.hp;
    p.hp = Math.min(p.maxHp, p.hp + amount);
    const got = Math.round(p.hp - before);
    if (got <= 0) return 0;
    // Тем же событием, что и всякое другое серверное изменение здоровья:
    // клиент рисует по нему и полосу, и зелёную цифру (см. 'playerHurt',
    // js/network.js). Без него лечение оставалось бы на сервере.
    this._emitRoom('playerHurt', { id: socketId, hp: p.hp });
    return got;
  }

  respawnPlayer(socketId) {
    const p = this.players.get(socketId);
    if (!p) return;
    p.hp = p.maxHp;
    p.cp = this._maxCpOf(p);
    p.x = this._dungeon.spawn.x;
    p.y = this._dungeon.spawn.y;
  }

  // Places a 3v3 match: one side per base, one player per lane, full HP and
  // PvP on. Returns what was actually placed so the caller only counts players
  // who really made it in. Falls back to the arena centre if a lane spawn ever
  // lands on a wall, so a map tweak can't strand someone inside geometry.
  // The base slots a match can actually put people in, per side. Validated
  // rather than assumed, for the same reason raceUsableLanes is: the deploy
  // used to fall back to the arena's CENTRE when a slot came out inside
  // geometry, which is both the middle of the lane the two teams fight over
  // and the exact silent misplacement that made everyone appear in the middle
  // of the map for real. A slot that cannot be honoured is dropped, so a side
  // with fewer usable slots simply reuses the ones it has (the modulo below)
  // instead of quietly teleporting someone into the crossfire.
  //
  // Also what server/index.js reads to join each entrant AT the slot it is
  // about to be given — dungeonData deliberately does not carry pvpArena
  // (the client needs no arena geometry), so this is the way in.
  pvpArenaSlots() {
    const ar = this._dungeon.pvpArena;
    if (!ar) return { teamA: [], teamB: [] };
    const ok = spots => (spots || []).filter(s => this.canStandAt(s.x, s.y));
    return { teamA: ok(ar.teamA), teamB: ok(ar.teamB) };
  }

  // Арена Хаоса: каждого — в свой зал (spots — середины залов лабиринта,
  // generatePvpArena), по кругу, если людей больше, чем залов.
  pvpArenaDeploy(ids) {
    const ar = this._dungeon.pvpArena;
    if (!ar) return [];
    const spots = this.pvpArenaSlots().teamA;
    if (!spots.length) return [];
    const order = spots.map((_, i) => i).sort(() => Math.random() - 0.5);
    const placed = [];
    ids.forEach((sid, i) => {
      const p = this.players.get(sid);
      if (!p) return;
      const spot = spots[order[i % order.length]];
      p.x = spot.x; p.y = spot.y;
      p.hp = this._maxHpOf(p);
      p.cp = this._maxCpOf(p);
      p.pvpMode = true;
      // См. прежний комментарий: деплой не должен уносить игрока из зала
      // Страха, не отпустив его.
      if (p._fearLane != null) { this.fearReleaseLane(p._fearLane); p._fearLane = null; }
      p._profileRev++;
      placed.push({ socketId: sid, x: p.x, y: p.y, hp: p.hp, maxHp: this._maxHpOf(p) });
    });
    return placed;
  }

  // Равные условия Арены Хаоса (chaosEqualStats, shared/definitions.js): статы
  // ставятся мимо лока, а потом лок закрывается. Бафы навыков, питомец и его
  // баф снимаются — с ними «на равных» не было бы.
  setChaosStats(socketId, st) {
    const p = this.players.get(socketId);
    if (!p || !st) return false;
    this._eqApplying = true;
    try { this.setPlayerStats(socketId, st); } finally { this._eqApplying = false; }
    p._eqLock = true;
    p._buffs = {};
    if (p.petId) this.setPlayerPet(socketId, null);
    p._petBuffUntil = 0;
    p._chaosRageUntil = 0; p._chaosShieldUntil = 0; p._chaosHasteUntil = 0;
    p.cp = 0;
    p._profileRev++;
    return true;
  }

  // Самый дальний от живых соперников зал — туда встаёт убитый.
  chaosRespawnSpot(socketId) {
    const spots = this.pvpArenaSlots().teamA;
    if (!spots.length) return null;
    const others = [...this.players.values()].filter(o => o.socketId !== socketId && o.hp > 0);
    let best = null, bestD = -1;
    for (const sp of spots) {
      let d = Infinity;
      for (const o of others) d = Math.min(d, (o.x - sp.x) ** 2 + (o.y - sp.y) ** 2);
      // Немного случайности, чтобы не вставать всегда в один и тот же угол.
      d = (d === Infinity ? 1e12 : d) * (0.75 + Math.random() * 0.5);
      if (d > bestD) { bestD = d; best = sp; }
    }
    return best;
  }

  chaosRespawn(socketId, protectMs) {
    const p = this.players.get(socketId);
    if (!p) return null;
    const sp = this.chaosRespawnSpot(socketId);
    if (!sp) return null;
    p.x = sp.x; p.y = sp.y;
    p._chaosRageUntil = 0; p._chaosShieldUntil = 0; p._chaosHasteUntil = 0;
    p._chaosProtectUntil = Date.now() + (protectMs || 0);
    // Возрождение — с чистого листа: полные HP и CP, без дебаффов (замедление
    // атаки, снижение защиты). Стан/замедление движения живут на клиенте —
    // их снимает chaosOnRespawn (js/chaos.js).
    p._atkSlowPct = 0; p._atkSlowUntil = 0; p._defDownUntil = 0; p._defDownPct = 0;
    p.pvpMode = true;
    p._profileRev++;
    this.setPlayerHp(socketId, this._maxHpOf(p));
    p.cp = this._maxCpOf(p);
    return { x: p.x, y: p.y, hp: p.hp, maxHp: this._maxHpOf(p), cp: p.cp, maxCp: p.cp };
  }

  // The one pit a private tournament Room was generated with (see
  // generateTournamentPit, server/game/dungeon.js, and
  // _createTournamentPitRoom, server/game/tournament.js), or null if the map
  // tweak that dropped it landed on a wall — same validated-not-assumed
  // reasoning pvpArenaSlots always used, just for one pit instead of a shared
  // grid of 16: every match gets its own freshly-built Room now, so there is
  // no grid left to pick a slot out of.
  tournamentSlot() {
    const tr = this._dungeon.tournament;
    if (!tr || !tr.pit) return null;
    const { a, b } = tr.pit;
    return (this.canStandAt(a.x, a.y) && this.canStandAt(b.x, b.y)) ? { a, b } : null;
  }

  // Places the one 1v1 pair this private Room exists for, full HP and PvP on.
  // Returns null if the pit geometry is unusable or either side's record
  // isn't here yet (the caller's own forceFloor into this room failed) —
  // reported as unplaced entirely rather than seating a lone survivor with no
  // opponent to fight and no way for the round to ever end.
  tournamentDeploy(sidA, sidB) {
    const slot = this.tournamentSlot();
    if (!slot) return null;
    if (!this.players.has(sidA) || !this.players.has(sidB)) return null;
    const a = this.tournamentSeat(sidA, 'a'), b = this.tournamentSeat(sidB, 'b');
    return (a && b) ? { a, b } : null;
  }

  // One side of the pit — what tournamentDeploy does for each of the pair,
  // and on its own for the cases where the pair isn't seated together: one
  // side mid-reconnect at the deal (their slot waits), and that side coming
  // back (_trResumeOnLogin, server/game/tournament.js). `pos` defaults to
  // the side's own slot; `hp` to full — a resume mid-fight passes the hp it
  // left with, so a reload is not a free heal.
  tournamentSeat(sid, side, { pos = null, hp = null } = {}) {
    const slot = this.tournamentSlot();
    const p = this.players.get(sid);
    if (!slot || !p) return null;
    const at = (pos && this.canStandAt(pos.x, pos.y)) ? pos : slot[side];
    if (!at) return null;
    p.x = at.x; p.y = at.y;
    p.hp = (hp != null && hp > 0) ? Math.min(hp, p.maxHp) : p.maxHp;
    p.cp = this._maxCpOf(p);
    p.pvpMode = true;
    // Same belt-and-suspenders as pvpArenaDeploy: a pair drawn from
    // whoever is currently online never checked which private Fear hall
    // they might still be occupying.
    if (p._fearLane != null) { this.fearReleaseLane(p._fearLane); p._fearLane = null; }
    p._profileRev++;
    return { socketId: sid, x: p.x, y: p.y, hp: p.hp };
  }

  // Places a race10 entrant into their own lane's spawn point (array index =
  // lane number), full HP, normal PvE combat (no pvpMode — this event has no
  // player-vs-player component at all). Falls back to the shared boss room if
  // a lane spawn ever lands on a wall.
  // The corridors an entrant can actually be put into, each carrying the
  // MAP's own lane index rather than a position in this list. That index is
  // the lane's identity everywhere else — every corridor monster carries
  // `lane` and _raceVisible compares against it — so an unusable corridor has
  // to be skipped, never compacted away, or entrant N would be sealed to lane
  // N while standing in lane N+1's corridor.
  //
  // Validated rather than assumed. raceDeploy used to fall back to the boss
  // room when a lane spot came out inside geometry, which is the exact silent
  // failure that put every entrant on the boss once before (see
  // _race10Deploy, server/index.js): a placement that cannot be honoured must
  // reduce capacity and refuse someone plainly, not quietly move them
  // somewhere they did not ask to be.
  raceUsableLanes() {
    const race = this._dungeon.race10;
    if (!race) return [];
    const out = [];
    race.lanes.forEach((spot, lane) => {
      if (this.canStandAt(spot.x, spot.y)) out.push({ lane, x: spot.x, y: spot.y });
    });
    return out;
  }

  // One lane's own spawn point, validated the same way raceUsableLanes()
  // validates all of them. Used by the reconnect grace
  // (_resumeHeldRace10Run, server/handlers2/world.js) to put a racer back in
  // THEIR OWN corridor when the disconnect happened too abruptly for
  // _race10HoldOnDisconnect to capture an exact x/y: forceFloor's own
  // fallback for a missing pos is this floor's default spawn, which is the
  // shared boss room (generateRace10), not this racer's lane — so without
  // this a racer whose position was lost came back logically in lane N
  // (_raceLane is restored separately) but physically in the boss room,
  // nowhere near their own monsters, and possibly standing next to whoever
  // else was legitimately there. «появился не на своей линии».
  raceLaneSpot(lane) {
    const race = this._dungeon.race10;
    const spot = race && race.lanes && race.lanes[lane];
    return spot && this.canStandAt(spot.x, spot.y) ? spot : null;
  }

  // Комната лабиринта, в которой на этот забег открывается портал к боссу —
  // случайная из всех (generateRace10, server/game/dungeon.js).
  racePickPortal() {
    const race = this._dungeon.race10;
    const rooms = (race && race.rooms) || [];
    if (!rooms.length) return null;
    const i = Math.floor(Math.random() * rooms.length);
    const r = rooms[i];
    return { room: i, x: r.cx, y: r.cy, r: race.portalR || 48 };
  }

  // Номер комнаты лабиринта, в которой стоит точка (x, y), или -1.
  raceRoomAt(x, y) {
    const race = this._dungeon.race10;
    const rooms = (race && race.rooms) || [];
    for (let i = 0; i < rooms.length; i++) {
      const r = rooms[i];
      if (x >= r.x0 && x < r.x1 && y >= r.y0 && y < r.y1) return i;
    }
    return -1;
  }

  raceDeploy(socketIds) {
    const race = this._dungeon.race10;
    if (!race) return [];
    const placed = [];
    const usable = this.raceUsableLanes();
    // One lane per entrant, never shared: two players in the same corridor
    // would fight the same monsters and re-create exactly the cross-lane mess
    // the isolation above removes. The caller caps the list at
    // raceUsableLanes().length and hands them over in the same order, so slot
    // n here is the corridor entrant n was already joined at.
    socketIds.slice(0, usable.length).forEach((sid, i) => {
      const p = this.players.get(sid);
      if (!p) return;
      const spot = usable[i];
      const x = spot.x, y = spot.y;
      p.x = x; p.y = y;
      p.hp = p.maxHp;
      p.cp = this._maxCpOf(p);
      // Their lane for as long as the run lasts — read by _raceVisible on both
      // the targeting and the streaming side. Cleared when they leave, in
      // deathBattleReturn (every exit path goes through it) and removePlayer.
      p._raceLane = spot.lane;
      // Defensive: fearEnter's own registration-time check is what's meant to
      // keep these two from ever overlapping (register for the Tower, then
      // start a Fear run while waiting for it to open), but landing here with
      // a Fear lane still set would otherwise leak that hall forever — nothing
      // downstream releases it — while its monsters silently drop off this
      // player's screen the moment they're moved here (out of AOI range),
      // reading as "the monsters disappeared". Belt and suspenders against any
      // other path in.
      if (p._fearLane != null) { this.fearReleaseLane(p._fearLane); p._fearLane = null; }
      p._profileRev++;
      placed.push({ socketId: sid, x, y, hp: p.hp, lane: spot.lane });
    });
    this._raceActive = placed.length > 0;
    this._raceActiveLanes.clear();
    placed.forEach(p => this._raceActiveLanes.add(p.lane));
    return placed;
  }

  // Called once a lane's racer can never come back to it — eliminated
  // (_race10Eliminate) or walked out on the run (_race10ReleaseRun), both in
  // server/game/race10.js — never on reaching the boss, since that already
  // requires the lane to be fully cleared (raceLaneClear) and its monsters
  // dead already cost nothing further (see the hp<=0 branch in _tick).
  // One lane is exclusively one racer's for the run (raceDeploy above), so
  // once this fires nobody else can ever stand in it again this race — its
  // remaining monsters have no possible target for however much of
  // RACE10_MAX_MS is left, and the _tick race10 skip stops paying for them.
  raceReleaseLane(lane) {
    this._raceActiveLanes.delete(lane);
  }

  // True once every non-boss race10 monster in this lane is dead — the
  // signal _race10ReachBoss (server/game/race10.js) waits for before
  // teleporting that racer into the shared boss room. Checked on the kill
  // that could be the lane's last one, not every tick: a per-tick scan of
  // every lane for every racer would cost far more than checking on the
  // (comparatively rare) event that could actually flip this to true.
  raceLaneClear(lane) {
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.arm === 'race10' && !e.raceBoss && e.lane === lane && e.hp > 0) return false;
    }
    return true;
  }

  // Every lane that still has a live corridor monster, in ONE pass over the
  // enemy list. raceLaneClear answers the same question for a single lane and
  // is the right call on a kill; the periodic sweep in race10.js asks it about
  // every racer at once, and 50 racers × 3600 monsters per sweep is a cost the
  // tick loop should not be paying to learn something one pass already knows.
  raceLanesAlive() {
    const out = new Set();
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (e.arm === 'race10' && !e.raceBoss && e.hp > 0 && e.lane != null) out.add(e.lane);
    }
    return out;
  }

  // The small ring of arrival points around the shared boss (see
  // generateRace10), validated the same way every other slot getter here is
  // — a map tweak that dropped one onto a wall shrinks the ring instead of
  // stranding an arrival on unwalkable ground.
  raceBossSpots() {
    const race = this._dungeon.race10;
    if (!race) return [];
    return (race.bossArrivalSpots || []).filter(s => this.canStandAt(s.x, s.y));
  }

  // Teleports one racer straight into the boss room the instant their lane
  // clears (_race10ReachBoss) instead of making them walk a corridor's worth
  // of empty room to get there. `i` picks which ring spot (mod the usable
  // count), so simultaneous arrivals spread around it instead of stacking on
  // one tile. Falls back to the boss's own spot if the whole ring is
  // somehow unusable, rather than stranding the racer in their now-empty lane.
  raceMoveToBoss(socketId, i) {
    const race = this._dungeon.race10;
    const p = this.players.get(socketId);
    if (!race || !p) return null;
    const spots = this.raceBossSpots();
    const spot = spots.length ? spots[i % spots.length] : race.boss;
    if (!spot) return null;
    p.x = spot.x; p.y = spot.y;
    p._profileRev++;
    return { x: spot.x, y: spot.y };
  }

  // Spawns the single shared race10 boss — same identity/stats as the world
  // EVENT_BOSS (full HP, normal aggro/attack AI included — unlike the 3v3
  // guard boss this one actually fights back). ignoresSafeZone carries over
  // from the spread for the same reason the real one needs it: the shared
  // room is big enough that players kiting it would otherwise trip the
  // 420px leash and reset its HP mid-race. raceBoss marks it so the tick
  // loop's hp<=0 branch skips the event-boss loot-drop-and-purge behavior
  // below (see that guard) — server/index.js ends the race and despawns it
  // itself the moment the kill lands.
  spawnRaceBoss() {
    const race = this._dungeon.race10;
    if (!race || !race.boss) return null;
    const { x, y } = race.boss;
    const e = {
      id: `race10boss_${Date.now()}`,
      ...EVENT_BOSS,
      eid: 'race10_boss',
      maxHp: EVENT_BOSS.hp, hp: EVENT_BOSS.hp,
      arm: 'race10', rlvl: 0,
      x, y, spawnX: x, spawnY: y,
      atkTimer: 1, hurtTimer: 0, atkAnimTimer: 0,
      aggro: false, aggroR: 900,
      raceBoss: true,
      // Holds its ground in the middle of the shared room instead of chasing,
      // but is otherwise a live boss: it still aggros and still hits whoever
      // comes into reach — see the stationary branch in _tick. Chasing made it drag the fight back down whichever
      // corridor it happened to pick, which is neither fair to that runner nor
      // to the ones it walked away from.
      stationary: true,
      _sx: x, _sy: y, _shp: EVENT_BOSS.hp,
      _idx: this._allocIdx(),
    };
    this.enemies.push(e);
    this._enemyMap.set(e.id, e);
    this._raceBossId = e.id;
    return e.id;
  }

  // Removes the race10 boss (dead or still standing) once the race ends.
  despawnRaceBoss() {
    // Also the end of the race as far as the tick loop is concerned: corridor
    // monsters go back to being skipped entirely (see the race10 branch in
    // _tick). Called from _race10Finish on every ending — win, timeout or
    // nobody left standing.
    this._raceActive = false;
    this._raceActiveLanes.clear();
    if (!this._raceBossId) return;
    const id = this._raceBossId;
    this.enemies = this.enemies.filter(e => {
      if (e.id !== id) return true;
      this._enemyMap.delete(e.id);
      this._forgetEnemy(e.id);
      this._releaseIdx(e);
      return false;
    });
    this._raceBossId = null;
  }

  // Revives every race10 corridor monster to full HP at its spawn point.
  // Called once per race, right before deploying entrants (server/index.js
  // _race10Deploy) — race10 monsters never respawn on their own (see the
  // tick loop's hp<=0 branch below), so without this the second race of the
  // day would find every lane already cleared out by the first one.
  resetRaceMonsters() {
    this.enemies.forEach(e => {
      if (e.arm !== 'race10') return;
      e.hp = e.maxHp;
      e.x = e.spawnX; e.y = e.spawnY;
      e.aggro = false; e.atkTimer = 1 + Math.random(); e.hurtTimer = 0;
      e.stunTimer = 0; e.slowTimer = 0; e.defDownTimer = 0; e._atkSlowUntil = 0;
      e._shp = -1;
      delete e.respawnTimer;
    });
  }

  // Война гильдий (Guild War): spawns the one stationary tower/castle at the
  // zone's centre, called once at Room construction (owner: this Room's
  // slice of server/index.js's persisted _gw state, { ownerClanId,
  // ownerClanName, ownerClanIcon }). Unlike every other stationary boss in
  // this file, this enemy is NEVER despawned/respawned for the Room's entire
  // lifetime — attackEnemy/skillAttackEnemy's capture branch (below) resets
  // its hp and reassigns ownership in place, on the exact same object, so
  // its id/_idx (the wire-protocol handle) never changes. Renumbering it
  // across a capture would silently repoint every connected client's handle
  // map at the wrong enemy, the same class of bug the _idx comment in the
  // constructor above documents in detail.
  //
  // isBoss is deliberately false: `isBoss: true` also opts an enemy out of
  // AOI culling entirely (see _rebuildEnemyGrid's _bossBuf, which is streamed
  // to EVERY connected player every tick, not just nearby ones) — that's
  // right for the one-of-a-kind world/arm bosses, but it meant this tower's
  // HP bar sat pinned on every player's screen everywhere in the world,
  // forever, even for players nowhere near the Guild War zone. Regular
  // (non-boss) enemies size at 6.75x instead of a boss's 4.5x
  // (js/pixi-world.js), so `size` is scaled down from 90 to 60 to keep the
  // exact same on-screen footprint.
  // Четыре вышки Войны гильдий — по одной в каждой угловой комнате
  // (dungeon.guildWar.towers). Стоят всё время жизни комнаты и никогда не
  // пересоздаются: захват сбрасывает здоровье и меняет владельца на месте
  // (attackEnemy/skillAttackEnemy), а в начале каждого окна все четыре снова
  // становятся ничьими (resetGuildWarTowers). Порядок в массиве — номер
  // вышки, его же видит клиент (id gw_tower_N).
  spawnGuildWarTowers() {
    const gw = this._dungeon.guildWar;
    if (!gw || !gw.towers) return [];
    this._gwTowerIds = gw.towers.map((t, i) => {
      const e = {
        id: `gw_tower_${i}`, eid: 'guildwar_tower',
        name: `Вышка ${i + 1}`, color: '#9fb6ff', size: 40,
        maxHp: GUILD_WAR_TOWER_HP, hp: GUILD_WAR_TOWER_HP,
        atk: 0, def: 0, spd: 0, xp: 0, gold: 0,
        isBoss: false,
        x: t.x, y: t.y, spawnX: t.x, spawnY: t.y,
        atkTimer: 1, hurtTimer: 0, atkAnimTimer: 0,
        aggro: false, aggroR: 0,
        guildWar: true, gwIndex: i,
        ownerClanId: null, ownerClanName: null, ownerClanIcon: null,
        _sx: t.x, _sy: t.y, _shp: GUILD_WAR_TOWER_HP,
        _idx: this._allocIdx(),
      };
      this.enemies.push(e);
      this._enemyMap.set(e.id, e);
      return e.id;
    });
    return this.guildWarTowers();
  }

  guildWarTowers() {
    return (this._gwTowerIds || []).map(id => this._enemyMap.get(id)).filter(Boolean);
  }

  // Новое окно — все вышки ничьи и целые.
  resetGuildWarTowers() {
    for (const e of this.guildWarTowers()) {
      e.hp = e.maxHp; e._shp = -1;
      e.ownerClanId = null; e.ownerClanName = null; e.ownerClanIcon = null;
      e._gwDmg = null;
    }
  }

  // ── вышка: захват по урону, а не по последнему удару ────────────────────
  // Отзыв: «захват вышек не по ласт удару, а по урону». Урон по вышке
  // копится по кланам с прошлого захвата; когда здоровье кончилось, вышку
  // берёт клан, нанёсший больше всех (при равенстве — клан добившего).
  // Игроки без клана вышку не бьют (immune 'no_clan' выше), так что в счёт
  // идут только кланы.
  _gwTally(enemy, attacker, dmg) {
    if (!attacker.clanName || !(dmg > 0)) return;
    const m = enemy._gwDmg || (enemy._gwDmg = new Map());
    const key = attacker.clanName;
    const r = m.get(key) || { dmg: 0, id: attacker.clanId || null, name: attacker.clanName, icon: attacker.clanIcon || null };
    r.dmg += dmg;
    m.set(key, r);
  }

  _gwCapture(enemy, attacker, dmg, isCrit) {
    const prevOwnerClanName = enemy.ownerClanName;
    let best = null;
    for (const r of (enemy._gwDmg || new Map()).values()) {
      if (!best || r.dmg > best.dmg || (r.dmg === best.dmg && r.name === attacker.clanName)) best = r;
    }
    const top = [...(enemy._gwDmg || new Map()).values()].sort((a, b) => b.dmg - a.dmg).slice(0, 3)
      .map(r => ({ name: r.name, pct: Math.round(100 * r.dmg / Math.max(1, enemy.maxHp)) }));
    enemy.hp = enemy.maxHp;
    enemy._gwDmg = null;
    enemy.ownerClanId = best ? best.id : (attacker.clanId || null);
    enemy.ownerClanName = best ? best.name : (attacker.clanName || null);
    enemy.ownerClanIcon = best ? best.icon : (attacker.clanIcon || null);
    return {
      killed: true, captured: true, dmg, isCrit, ex: enemy.x, ey: enemy.y, color: enemy.color,
      newOwnerClanId: enemy.ownerClanId, newOwnerClanName: enemy.ownerClanName,
      newOwnerClanIcon: enemy.ownerClanIcon, prevOwnerClanName, dmgTop: top,
    };
  }


  // Guild War entry placement: spreads a fresh entrant across the zone's own
  // spawn ring (dungeon.js's guildWar.spawns) instead of landing everyone on
  // the same tile — called from _doEnterLocation (server/index.js) on a walk
  // in. No longer used for death — dying inside the zone now ejects to the
  // hub like every other instanced mode (server/index.js's 'respawn'
  // handler), instead of respawning back inside the same fight. Deliberately
  // leaves p._guildWarZone/p.pvpMode untouched — the per-tick bounds check in
  // _tick re-confirms both next frame regardless (see the guild-war block
  // there), and clearing them here would just be a one-frame flicker.
  guildWarRespawn(socketId) {
    const p = this.players.get(socketId);
    if (!p) return null;
    const gw = this._dungeon.guildWar;
    if (!gw || !gw.spawns || !gw.spawns.length) { this.respawnPlayer(socketId); return p ? { x: p.x, y: p.y } : null; }
    const spot = gw.spawns[Math.floor(Math.random() * gw.spawns.length)];
    p.hp = p.maxHp;
    p.cp = this._maxCpOf(p);
    p.x = spot.x; p.y = spot.y;
    p._profileRev++;
    return { x: p.x, y: p.y };
  }

  // ── setPlayerStats ────────────────────────────────────────────────────────
  // Replaces updatePlayerStats, which existed to receive numbers the CLIENT
  // computed and clamp them to a headroom multiplier above what the server
  // could independently derive (x1.5 ATK, x2.85 DEF).
  //
  // That clamp was a guess standing in for knowledge, and it failed in both
  // directions at once. Too loose: writing any catalog item into
  // player.equipment in the console let recompute() produce a large number,
  // and the sender kept the entire headroom permanently with no buff running.
  // Too tight: the codex bonus was absent from the server's own computeStats,
  // so an honest player with completed sets had part of an earned bonus eaten
  // by the same clamp.
  //
  // Nothing is clamped here because nothing is guessed. The numbers come from
  // repos/stats.js, which reads class, level, upgrades, equipped ROWS with
  // their enhancement, passives, codex, clan and the active buffs — all of
  // which the server owns. 'statsUpdate' is deleted rather than validated.
  setPlayerStats(socketId, st) {
    const p = this.players.get(socketId);
    if (!p || !st) return;
    // Nothing is clamped, but everything is required to be a NUMBER. This is
    // the other door computed stats come through (setPlayerChar is the first),
    // and both of its callers derive `st` from a class table looked up by a
    // stored char_class — repos/stats.js's compute(), and Session.moveRoom
    // copying a record that came from it. A row whose class does not resolve
    // used to hand back NaN here, and a NaN atk/def is not a small stat: it
    // makes the player unkillable and poisons the hp of every enemy they hit,
    // for everyone, permanently. See _statsFinite. Refusing the whole block is
    // right rather than fixing up fields: a partially-NaN stat set means the
    // computation upstream is wrong, and the player's previous, known-good
    // numbers are a better answer than half of a broken one.
    if (!_statsFinite(st, p.username || socketId, 'setPlayerStats')) return;
    // Арена Хаоса: на время боя статы уравнены (setChaosStats ниже) — пересчёт
    // из базы (смена снаряжения, pushStats) их не перебивает. Запись в этой
    // комнате живёт до выхода с этажа, и новая на другом этаже лока не несёт.
    if (p._eqLock && !this._eqApplying) return;
    // The level rides along because the room is where anything synchronous
    // asks for it — the event modes gate entry on it, and reading it from the
    // database inside a "may I register" check would make the check async for
    // no gain. It is the server's own number either way.
    if (st.level > 0) p.lvl = st.level;
    p.atk = st.atk;
    p.def = st.def;
    p.critChance = st.critChance;
    p.critPower = st.critPower;
    p.atkSpeed = st.atkSpeed;
    p.hpRegen = st.hpRegen;
    p.skillPct = st.skillPct || 0;
    // Только если пришло: Session.moveRoom передаёт неполный набор полей.
    if (Number.isFinite(st.cpFlat)) p.cpFlat = st.cpFlat;
    // PvP-бонусы эпических плащей/артефактов (repos/stats.js).
    if (Number.isFinite(st.pvpAtkPct)) p.pvpAtkPct = st.pvpAtkPct;
    if (Number.isFinite(st.pvpDefPct)) p.pvpDefPct = st.pvpDefPct;
    // Skill levels and the advanced-skill flags, which decide whether a cast
    // does ANY damage at all (_skillMultFor). They used to be read off the
    // client-authored save blob, which this build stopped filling — see the
    // note there. Only overwritten when the payload actually carries them, so
    // the one caller that hand-builds a partial stats object for a floor move
    // (Session.moveRoom) cannot blank them.
    if (st.skillLevels) p._skillLevels = st.skillLevels;
    if (st.advSkillLearned) p._advLearned = st.advSkillLearned;
    if (st.advSkillLevels) p._advLevels = st.advSkillLevels;
    if (st.advSkillActive) p._advActive = st.advSkillActive;
    // 'in', not truthy: unlike the three above, this field is legitimately
    // null (no fifth slot learned) — a truthy guard would apply a REAL null
    // from stats.of() only sometimes and silently keep a stale non-null
    // value the rest of the time. Absent entirely (trial.js's hand-built
    // preset stats) still means "leave it alone", same as the others.
    if ('foreignSkill' in st) p._foreignSkill = st.foreignSkill;
    // Навык надетого скина — так же: null законен (скин снят/не эпик).
    if ('skinSkill' in st) p._skinSkill = st.skinSkill;
    if (st.maxHp > 0 && p.maxHp !== st.maxHp) {
      p.maxHp = st.maxHp;
      // Other clients render this player's health bar from maxHp, so a change
      // has to reach them — that is what _profileRev is for.
      p._profileRev++;
    }
    // Never raises current HP: a stat recomputation is not a heal. Equipping
    // +HP gear must not top the bar up, and taking it off must not leave the
    // player above their new maximum. _maxHpOf, not p.maxHp: a stat
    // recompute (gear change, level-up, floor move) is common enough mid-cast
    // that clamping to the UNBUFFED max here would strip «Пульс»'s extra HP
    // on the very next unrelated action.
    if (p.hp > this._maxHpOf(p)) p.hp = this._maxHpOf(p);
  }

  // Authoritative HP, from the server's own healing and damage paths.
  // Separate from setPlayerStats because HP changes far more often and must
  // not drag a full stat write with it.
  setPlayerHp(socketId, hp) {
    const p = this.players.get(socketId);
    if (!p) return;
    const v = Math.max(0, Math.min(this._maxHpOf(p), Math.floor(Number(hp) || 0)));
    if (p.hp === v) return;
    // Момент смерти. Нужен потоку: тело показывается ровно столько, сколько
    // идёт анимация падения, и после этого игрок пропадает с чужих экранов.
    if (v <= 0 && p.hp > 0) p._diedAt = Date.now();
    else if (v > 0) p._diedAt = 0;
    p.hp = v;
    this._emitRoom('playerHurt', { id: socketId, hp: v });
  }

  // ── claimDrop / returnDrop ────────────────────────────────────────────────
  // Claiming REMOVES the drop from the floor and hands it to the caller, who
  // then has to deliver it to a database. If that delivery fails — a full
  // inventory, a rolled-back transaction — the drop must go BACK, or a refusal
  // destroys the item.
  //
  // The old flow could not express that: the drop was removed and the grant
  // was a separate write that could fail on its own.
  claimDrop(socketId, dropId) {
    const p = this.players.get(socketId);
    if (!p) return null;
    return this.claimWorldDrop(dropId, p.x, p.y);
  }

  returnDrop(drop) {
    if (!drop || !drop.id) return false;
    this.worldDrops.set(drop.id, drop);
    // 'worldDropsSpawned' with a list, which is the event the client renders
    // drops from. A singular 'worldDropSpawned' reached nobody, so a drop
    // returned after a refused pickup vanished from every screen while still
    // sitting on the floor server-side.
    this.io.to(`floor_${this.floor}`).emit('worldDropsSpawned', {
      drops: [{ id: drop.id, x: drop.x, y: drop.y, item: drop.item || drop }],
    });
    return true;
  }


  // Отказ, который называет себя. Причина кладётся на игрока, а не
  // возвращается наружу: attackEnemy отдаёт null в семи местах, и менять её
  // форму ради диагностики значило бы трогать каждого вызывающего.
  //
  // Заведено потому, что счётчик отказов в handlers2/world.js показал 25% и не
  // смог сказать, о чём это: «замах по мобу, которого добил сосед» и «клиент
  // бьёт слишком часто» выглядели одинаково, а лечатся по-разному.
  _refuse(attacker, why) {
    if (attacker) attacker._refuseWhy = why;
    return null;
  }

  attackEnemy(socketId, enemyId, { splash = false } = {}) {
    const attacker = this.players.get(socketId);
    // Same reasoning as updatePlayerPos above — a dead attacker's client can
    // keep firing attack events; the server must independently refuse them.
    if (!attacker || attacker.hp <= 0) return this._refuse(attacker, 'dead_self');
    const now = Date.now();
    if (splash) {
      // "Безумие" (advanced deathknight E) — every basic melee hit also
      // splashes onto nearby enemies, several of them landing in the very
      // same instant as the primary swing that triggered them. The flat
      // 150ms-per-attacker floor below exists to pace independent swings,
      // and rejected every one of these (they arrive milliseconds apart,
      // all sharing attacker._lastAtk) — that's the "AOE иногда не
      // работает" bug: only whichever splash hit happened to land more than
      // 150ms after the primary survived, at random depending on network
      // jitter. A splash hit is only ever a side effect of a primary swing
      // that just landed, never a substitute for one, so it's allowed
      // within a short window after the last REAL (non-splash) hit instead
      // — bounded by how often those land (still floored at 150ms below),
      // not by its own independent clock a modified client could hammer on
      // its own to bypass that floor.
      //
      // The window is the whole of WHEN a splash hit may land, and it was
      // also, wrongly, the whole of the check. Two things it never asked are
      // asked now: WHO may splash (right below — the flag was open to every
      // class at every level) and HOW MANY (past the enemy lookup — the
      // window is not a count, and unbounded hits fit inside it).
      if (now - (attacker._lastAtk || 0) > 200) return this._refuse(attacker, 'splash_window');
      if (!this._canSplash(attacker)) return this._refuse(attacker, 'splash_denied');
    } else {
      // ── сколько ждать между ударами ──────────────────────────────────────
      // Здесь стоял плоский порог: «не чаще одного удара в 150 мс», один и тот
      // же для всех. Он был неверен в ОБЕ стороны сразу.
      //
      // Снизу: 150 мс — это 6.67 удара в секунду, а прокачанный персонаж
      // законно бьёт быстрее. В живой базе есть чернокнижник 38-го уровня со
      // 120 очками в скорость атаки — 7.87 удара в секунду, то есть 127 мс.
      // Сервер отклонял каждый такой удар, МОЛЧА (см. resolveHit,
      // handlers2/world.js), и отклонённый удар не сдвигал окно — поэтому чем
      // быстрее человек бил, тем меньше попадал: замеры на живом сервере дали
      // 5.87 попадания в секунду на 150 мс против 3.15 на 140 мс. Это и есть
      // «авто бой с мобами останавливается»: любой баф скорости перетаскивал
      // обычную сборку за край, и урон проваливался вдвое на время бафа.
      //
      // Сверху: тот же порог РАЗРЕШАЛ 6.67 удара в секунду и персонажу с
      // базовой скоростью 1.2 — то есть модифицированному клиенту он дарил
      // пятикратный урон. Плоское число не может быть одновременно потолком
      // для быстрых и потолком для медленных.
      //
      // Теперь порог считается от скорости атаки САМОГО игрока — а её считает
      // сервер (repos/stats.js) из класса, уровня, снаряжения и пассивок, так
      // что подделать её клиент не может. Быстрым это возвращает их скорость,
      // медленным — закрывает дыру.
      if (!this._attackAllowed(attacker, now)) return this._refuse(attacker, 'too_soon');
      attacker._lastAtk = now;
      // A real swing opens a fresh splash budget for the window it starts —
      // see the block under the enemy lookup for what that budget is and why.
      // The set is cleared rather than reallocated: this runs up to 6.7 times
      // a second for every attacking player in the room.
      if (attacker._splashHit) attacker._splashHit.clear();
      else attacker._splashHit = new Set();
      attacker._splashN = 0;
    }
    const enemy = this._enemyMap.get(enemyId); // O(1) Map lookup
    if (!enemy || enemy.hp <= 0) return this._refuse(attacker, 'target_gone');
    if (this._spotGateBlocksHit(attacker, enemy)) return this._refuse(attacker, 'spot_gate');
    // ── how many splash hits one swing is worth ──────────────────────────────
    // A splash hit never touched attacker._lastAtk, so nothing re-armed after
    // one: EVERY splash packet sent inside the 200ms after a real swing was
    // accepted, against the same monster, as fast as the socket would carry
    // them. 'attack' sits in the FAST rate-limit bucket (1500 per 5s, see
    // server/app.js), and a splash lands at 50% damage — ~150 full-hit-
    // equivalents a second against one enemy where the 150ms floor above
    // allows 6.7. Every kill pays through consumables.grantKillReward, so that
    // was a ~22x multiplier on gold, xp, loot rolls, Liberty and GRAM drops,
    // and it won every contested kill there is: the guild-war tower, the
    // race10 boss, the world boss.
    //
    // The real skill's own shape is the bound. It deals ONE half-damage hit
    // per NEARBY enemy per swing, and never to the enemy the swing itself hit
    // — js/player.js skips `e.id === pa.id` — so the swing carries the set of
    // enemies it has already paid out to, seeded with its own primary target.
    // A splash naming an enemy already in that set is refused, and so is one
    // arriving after MAX_SPLASH_PER_SWING distinct enemies have been reached.
    // Single-target damage is therefore exactly one swing's worth again, and
    // the legitimate case is untouched: the enemies in a real splash burst are
    // distinct by construction, and there are never sixteen of them.
    //
    // Keyed on enemy.id, not on the raw packet field: _enemyMap answers only
    // for its own exact key, so this is the id the room itself uses and a
    // client cannot buy a second slot for the same monster by sending '5'
    // where it already spent 5.
    const swing = attacker._splashHit || (attacker._splashHit = new Set());
    if (splash) {
      if ((attacker._splashN || 0) >= MAX_SPLASH_PER_SWING) return this._refuse(attacker, 'splash_cap');
      if (swing.has(enemy.id)) return this._refuse(attacker, 'splash_dup');
      attacker._splashN = (attacker._splashN || 0) + 1;
    }
    swing.add(enemy.id);
    // Instance isolation, as a RULE rather than as a consequence of the map.
    // A corridor monster belongs to exactly one Tower lane (and a Fear
    // monster to one hall), and until now nothing said so on the damage path
    // — cross-lane hits were stopped only by the walls between corridors and
    // the line-of-sight check below. That holds for the geometry as drawn,
    // but it is the wrong thing to be relying on: a client that names an
    // enemy id directly is not constrained by what it can see, and the one
    // thing standing between it and somebody else's monsters would be a
    // sampling test over a wall. _raceVisible is the same predicate the
    // streaming and targeting sides already use, so this makes "you may only
    // touch your own instance" one rule with one implementation.
    if (!this._raceVisible(attacker, enemy)) return this._refuse(attacker, 'not_visible');
    // Range check: must be within 350px of the enemy's BODY (generous for AoE
    // skills). enemy.size is added because this is measured to its centre —
    // without it a large enemy shrinks the usable window by its own radius,
    // which rejected hits on the size-165 event boss.
    const rdx = attacker.x - enemy.x, rdy = attacker.y - enemy.y;
    const _reach = 350 + (enemy.size || 0);
    if (rdx * rdx + rdy * rdy > _reach * _reach) return this._refuse(attacker, 'out_of_range');
    if (!this._hasLOS(attacker.x, attacker.y, enemy.x, enemy.y)) return this._refuse(attacker, 'no_los');
    if (enemy.snowman) return this._hitSnowman(attacker, enemy);
    // Guild War tower: only a clanned attacker from a DIFFERENT clan than the
    // current owner may damage it — checked here, inside Room.js rather than
    // in the handler, since this needs to run before damage is computed.
    if (enemy.guildWar) {
      // THE WINDOW FIRST. There was no check for it at all: the castle could be
      // brought down and captured at four in the afternoon, with the zone
      // closed and the event not running — "война гильдий не активна, но я
      // заламал замок". Ownership pays hourly income to the holding clan, so
      // capturing it outside the window is capturing the whole reward with
      // nobody able to contest it.
      //
      // The predicate is handed in from boot rather than read here: a Room
      // knows about geometry and combat and deliberately nothing about what
      // time it is.
      if (this._gwIsOpen && !this._gwIsOpen()) return { immune: true, reason: 'closed' };
      if (!attacker.clanName) return { immune: true, reason: 'no_clan' };
      if (attacker.clanName === enemy.ownerClanName) return { immune: true, reason: 'own_tower' };
    }
    // "Охота" (advanced deathknight R) — 20% off this enemy's def while
    // defDownTimer is running (see applySkillEffect's 'defDown' branch).
    const _effDef = (enemy.defDownTimer || 0) > 0 ? Math.round(enemy.def * 0.8) : enemy.def;
    const base = Math.max(1, this._atkOf(attacker) - _effDef + Math.floor(Math.random() * 7) - 3);
    const { dmg: _rawDmg, isCrit } = _critDmg(base, this._critChanceOf(attacker), this._critPowerOf(attacker));
    // Обычный удар Танка и Рыцаря Смерти: +10% замедления на 10 с (до 50%).
    if (_ATK_SLOW_CLS.has(attacker.type) && !enemy.ccImmune) {
      const _t = Date.now();
      enemy._atkSlowPct = atkSlowStack(enemy._atkSlowPct, enemy._atkSlowUntil, _t);
      enemy._atkSlowUntil = _t + ATK_SLOW_SEC * 1000;
    }
    // Рыцарь Смерти: микростан 0.3 с с шансом 20% на каждый обычный удар.
    if (attacker.type === 'deathknight' && !enemy.ccImmune && Math.random() < DK_MICROSTUN_CHANCE) {
      enemy.stunTimer = Math.max(enemy.stunTimer || 0, DK_MICROSTUN_SEC);
    }
    // Splash always lands at exactly 50% of what the same hit would have
    // dealt directly — flat, not reduced further by anything above.
    const dmg = splash ? Math.max(1, Math.round(_rawDmg * 0.5)) : _rawDmg;
    attacker.lastAtkSeq = (attacker.lastAtkSeq || 0) + 1;
    enemy.hp = Math.max(0, enemy.hp - dmg);
    // Здесь, а не у клиента: dmg — уже посчитанное сервером число, с критом и
    // защитой цели, и никакого другого честного не существует.
    this._vampGain(attacker, dmg);
    enemy.aggro = true;
    this._wakePack(enemy);
    if (enemy.guildWar) this._gwTally(enemy, attacker, dmg);
    if (enemy.hp <= 0) {
      // Guild War tower: never actually "dies" — capture resets its hp to
      // maxHp in place, on the exact same enemy object, and hands ownership
      // to the clan with the most damage since the last capture (_gwCapture).
      // See spawnGuildWarTower's comment for why
      // this must never despawn/recreate the enemy instead.
      if (enemy.guildWar) return this._gwCapture(enemy, attacker, dmg, isCrit);
      // Race10 boss: no xp/gold/loot either — server/index.js tallies dmg per
      // attacker across every hit (not just this killing one) to decide the
      // race's winner, so raceBoss has to come back on non-kills too (below).
      if (enemy.raceBoss) return { killed: true, dmg, isCrit, raceBoss: true, ex: enemy.x, ey: enemy.y, color: enemy.color };
      const g = calcGoldDrop(enemy);
      // Assigned right here rather than left for the AI tick loop to notice
      // next frame — that gap is what forced an earlier version to guess an
      // independent random ETA for the immediate bossStatus broadcast
      // (server/index.js), which could disagree with what the tick loop
      // then actually assigned.
      let respawnAt;
      if (enemy.isBoss) {
        respawnAt = _bossRespawnAtFor(enemy);
        enemy.respawnTimer = Math.max(0, respawnAt - Date.now()) / 1000;
        enemy._respawnAt = respawnAt;
        if (this._onBossDeath) this._onBossDeath(enemy.arm, respawnAt);
      }
      // `at` stamps THIS death. An enemy id is stable across respawns — the rat
      // at e_left_0 carries the same id tomorrow — so anything keyed on the id
      // alone reads every later kill of that spawn as a repeat of the first.
      // The reward path keys its idempotency on it, and without this a player
      // farming one spawn was paid exactly once, ever.
      return { killed: true, at: now, xp: enemy.xp, gold: g, dmg, isCrit, ex: enemy.x, ey: enemy.y, color: enemy.color, isBoss: !!enemy.isBoss, bossLair: !!enemy.bossLair, guildBoss: enemy.guildBoss || null, mirror: enemy.mirror || null, eid: enemy.eid, rlvl: enemy.rlvl || 0, arm: enemy.arm, lane: enemy.lane, respawnAt, farmZone: !!enemy.farmZone, farmHigh: !!enemy.farmHigh, farmZone2: !!enemy.farmZone2, xpDungeon: !!enemy.xpDungeon, eliteSeason: !!enemy.eliteSeason, openWorld: !!enemy.openWorld, abyss: !!enemy.abyss, spot: enemy.spot, dungeon: !!enemy.dungeon, dungeonBoss: !!enemy.dungeonBoss, epicBoss: !!enemy.epicBoss, dungeonClass: enemy.dungeonClass, elite: !!enemy.elite, spotElite: !!enemy.spotElite, throne: !!(this._dungeon && this._dungeon.throne) };
    }
    if (enemy.raceBoss) return { killed: false, hp: enemy.hp, dmg, isCrit, raceBoss: true };
    return { killed: false, hp: enemy.hp, dmg, isCrit };
  }

  skillAttackEnemy(socketId, enemyId, key) {
    const attacker = this.players.get(socketId);
    if (!attacker) return null;
    // Dead attackers can't cast — attackEnemy has refused this for basic hits
    // for the same reason (a client that never noticed it died keeps firing).
    if (attacker.hp <= 0) return null;
    // Cooldown: judged per slot by _skillCastGate below, after the target
    // checks — a refused target must not use up the cast.
    const now = Date.now();
    const enemy = this._enemyMap.get(enemyId);
    if (!enemy || enemy.hp <= 0) return null;
    // Same instance-isolation rule attackEnemy applies — see its comment.
    if (!this._raceVisible(attacker, enemy)) return null;
    if (this._spotGateBlocksHit(attacker, enemy)) return null;
    const rdx = attacker.x - enemy.x, rdy = attacker.y - enemy.y;
    const _advActiveNow = this._advSlotActive(attacker, key);
    // _slotClassKey resolves the fifth slot to its borrowed (class, key)
    // instead of the literal 'X' — see the same split in pvpSkillAttack.
    const [_slotCls, _slotKey] = this._slotClassKey(attacker, key);
    const _rangeLimit = _isRangedSingleTargetSkill(_slotCls, _slotKey, _advActiveNow)
      ? ((_charDef(attacker.type)?.atkRange || 210) + SKILL_RANGE_SLACK + (enemy.size || 0))
      : 600;
    if (rdx * rdx + rdy * rdy > _rangeLimit * _rangeLimit) return null;
    if (!this._hasLOS(attacker.x, attacker.y, enemy.x, enemy.y)) return null;
    if (enemy.guildWar) {
      // THE WINDOW FIRST. There was no check for it at all: the castle could be
      // brought down and captured at four in the afternoon, with the zone
      // closed and the event not running — "война гильдий не активна, но я
      // заламал замок". Ownership pays hourly income to the holding clan, so
      // capturing it outside the window is capturing the whole reward with
      // nobody able to contest it.
      //
      // The predicate is handed in from boot rather than read here: a Room
      // knows about geometry and combat and deliberately nothing about what
      // time it is.
      if (this._gwIsOpen && !this._gwIsOpen()) return { immune: true, reason: 'closed' };
      if (!attacker.clanName) return { immune: true, reason: 'no_clan' };
      if (attacker.clanName === enemy.ownerClanName) return { immune: true, reason: 'own_tower' };
    }
    // See _skillMultFor — derived from this player's own progression, not
    // taken from the packet. 0 = the active variant does no damage.
    const mult = this._skillMultFor(attacker, key);
    if (!(mult > 0)) return null;
    if (!this._skillCastGate(attacker, key, 'e:' + enemyId)) return null;
    if (enemy.snowman) return this._hitSnowman(attacker, enemy);
    // Same defDown discount as attackEnemy above.
    let _effDef2 = (enemy.defDownTimer || 0) > 0 ? Math.round(enemy.def * 0.8) : enemy.def;
    // «Смертоносность» (adv assassin Q) — ignores 50% of THIS hit's effective
    // defense. Unlike defDown above, this is a property of the cast, not a
    // debuff left on the enemy for anyone else's next hit — see SKILL_DEF_IGNORE.
    const _defIgnore = skillDefIgnoreOf(_slotCls, _slotKey, _advActiveNow);
    if (_defIgnore > 0) _effDef2 = Math.round(_effDef2 * (1 - _defIgnore));
    const base = Math.max(1, Math.floor((this._atkOf(attacker) - _effDef2 + Math.floor(Math.random() * 7) - 3) * mult));
    const { dmg, isCrit } = _critDmg(base, this._critChanceOf(attacker), this._critPowerOf(attacker));
    // Missing here (unlike attackEnemy/pvpAttack/pvpSkillAttack, which all
    // bump this) meant every skill cast against a monster that doesn't also
    // fire its own netSpawnProj/netSpawnAoe — Пинок, Кувырок, Оковы тьмы —
    // was completely invisible to other nearby players: no swing, no effect,
    // just the monster's hp dropping. The generic swing this drives isn't a
    // perfect match for every skill, but it beats showing nothing at all,
    // and matches what pvpSkillAttack already does for the exact same case.
    attacker.lastAtkSeq = (attacker.lastAtkSeq || 0) + 1;
    enemy.hp = Math.max(0, enemy.hp - dmg);
    // Здесь, а не у клиента: dmg — уже посчитанное сервером число, с критом и
    // защитой цели, и никакого другого честного не существует.
    (attacker._slotHitAt || (attacker._slotHitAt = {}))[key] = Date.now();
    // «Разряд»: −20% защиты попавшему на SKILL_DEF_DOWN.sec (продлевается).
    const _defDown = skillDefDownOf(_slotCls, _slotKey, _advActiveNow);
    if (_defDown && !enemy.ccImmune) enemy.defDownTimer = Math.max(enemy.defDownTimer || 0, _defDown.sec);
    this._vampGain(attacker, dmg);
    enemy.aggro = true;
    this._wakePack(enemy);
    if (enemy.guildWar) this._gwTally(enemy, attacker, dmg);
    if (enemy.hp <= 0) {
      if (enemy.guildWar) return this._gwCapture(enemy, attacker, dmg, isCrit);
      if (enemy.raceBoss) return { killed: true, dmg, isCrit, raceBoss: true, ex: enemy.x, ey: enemy.y, color: enemy.color };
      const g = calcGoldDrop(enemy);
      // Assigned right here rather than left for the AI tick loop to notice
      // next frame — that gap is what forced an earlier version to guess an
      // independent random ETA for the immediate bossStatus broadcast
      // (server/index.js), which could disagree with what the tick loop
      // then actually assigned.
      let respawnAt;
      if (enemy.isBoss) {
        respawnAt = _bossRespawnAtFor(enemy);
        enemy.respawnTimer = Math.max(0, respawnAt - Date.now()) / 1000;
        enemy._respawnAt = respawnAt;
        if (this._onBossDeath) this._onBossDeath(enemy.arm, respawnAt);
      }
      // `at` stamps THIS death. An enemy id is stable across respawns — the rat
      // at e_left_0 carries the same id tomorrow — so anything keyed on the id
      // alone reads every later kill of that spawn as a repeat of the first.
      // The reward path keys its idempotency on it, and without this a player
      // farming one spawn was paid exactly once, ever.
      return { killed: true, at: now, xp: enemy.xp, gold: g, dmg, isCrit, ex: enemy.x, ey: enemy.y, color: enemy.color, isBoss: !!enemy.isBoss, bossLair: !!enemy.bossLair, guildBoss: enemy.guildBoss || null, mirror: enemy.mirror || null, eid: enemy.eid, rlvl: enemy.rlvl || 0, arm: enemy.arm, lane: enemy.lane, respawnAt, farmZone: !!enemy.farmZone, farmHigh: !!enemy.farmHigh, farmZone2: !!enemy.farmZone2, xpDungeon: !!enemy.xpDungeon, eliteSeason: !!enemy.eliteSeason, openWorld: !!enemy.openWorld, abyss: !!enemy.abyss, spot: enemy.spot, dungeon: !!enemy.dungeon, dungeonBoss: !!enemy.dungeonBoss, epicBoss: !!enemy.epicBoss, dungeonClass: enemy.dungeonClass, elite: !!enemy.elite, spotElite: !!enemy.spotElite, throne: !!(this._dungeon && this._dungeon.throne) };
    }
    if (enemy.raceBoss) return { killed: false, hp: enemy.hp, dmg, isCrit, raceBoss: true };
    return { killed: false, hp: enemy.hp, dmg, isCrit };
  }

  // Crowd control on a monster.
  //
  // This took the enemy id straight from the client and applied the effect —
  // no caster, no range, no line of sight, no instance check, nothing. Every
  // one of those is enforced on attackEnemy a few hundred lines up; none of
  // them was enforced here. Reading enemy ids off the world stream and sending
  // skillEffect{enemyIds:[…40], type:'stun'} once a second kept every monster
  // and every boss on the floor permanently stunned, from anywhere, and turned
  // boss farming into a chore with no risk. The duration cap was the only
  // thing standing in the way, and a cap on how long is not a rule about what.
  //
  // Same predicate set as a hit, and for the same reason: naming an id is not
  // the same as being able to reach it.
  //
  // What this still does NOT model is the skill's own cooldown — the server
  // has no copy of the skill table — so a modified client can still re-apply
  // to something it is genuinely standing next to and can see. That is a much
  // smaller advantage than the one removed here, and closing it properly means
  // moving skill definitions server-side.
  applySkillEffect(socketId, enemyId, type, duration) {
    const caster = this.players.get(socketId);
    if (!caster || caster.hp <= 0) return false;
    const enemy = this._enemyMap.get(enemyId);
    if (!enemy || enemy.hp <= 0) return false;
    // The same "you may only touch your own instance" rule the damage path and
    // the streaming path both use.
    if (!this._raceVisible(caster, enemy)) return false;
    const dx = caster.x - enemy.x, dy = caster.y - enemy.y;
    const reach = CC_REACH + (enemy.size || 0);
    if (dx * dx + dy * dy > reach * reach) return false;
    if (!this._hasLOS(caster.x, caster.y, enemy.x, enemy.y)) return false;
    // Невосприимчив к контролю (Владыка Подземелья, ccImmune) — эффект не
    // ложится, и в ответ «не попал»: клиентам нечего рисовать.
    if (enemy.ccImmune) return false;
    if (type === 'stun') enemy.stunTimer = Math.min(duration, 6);
    else if (type === 'slow') enemy.slowTimer = Math.min(duration, 6);
    // "Охота" (advanced deathknight R, js/player.js) — same 6s cap as
    // stun/slow above, applied in attackEnemy/skillAttackEnemy's own damage
    // calc (defDownTimer > 0 → 20% off this enemy's def for that hit).
    else if (type === 'defDown') enemy.defDownTimer = Math.min(duration, 6);
    else return false;
    return true;
  }

  // Capped: the id list comes straight from a client packet (up to the 512 KB
  // socket.io message limit) and this loop runs on the same thread as the world
  // tick, so an oversized array is a direct way to stall the whole room. No
  // real AoE touches anywhere near this many enemies.
  //
  // Returns the ids that ACTUALLY took the effect, so the visual echoed to
  // everyone nearby describes what happened rather than what was asked for.
  applySkillEffectMany(socketId, enemyIds, type, duration) {
    if (!Array.isArray(enemyIds)) return [];
    const n = Math.min(enemyIds.length, MAX_CC_TARGETS);
    const hit = [];
    for (let i = 0; i < n; i++) {
      if (this.applySkillEffect(socketId, enemyIds[i], type, duration)) hit.push(enemyIds[i]);
    }
    return hit;
  }

  // Are these two players close enough to share party rewards/heals? Both
  // must actually be in this room. Used by the kill-reward split and the
  // party heal in server/index.js — the world is a single shared floor, so
  // "same floor" was never a real proximity check and a party member parked
  // anywhere on the map still collected a full share.
  //
  // Distance alone isn't enough once private instances exist: adjacent
  // race10/Fear lanes sit only PARTY_SHARE_R-ish apart in world space (walls
  // between them are what keeps a player from actually reaching their
  // neighbour, not distance), so two party members in neighbouring — but
  // otherwise fully isolated — lanes could still "share" kills through the
  // wall. _playerLaneKey is the same identity _raceVisible/nearbyPlayerIds
  // already gate visibility on; requiring it to match here closes that gap.
  // ── куда встаёт игрок, попавший на этаж ──────────────────────────────────
  // Обычно — в точку входа карты. На этаже гильдийской войны точек ЦЕЛОЕ
  // КОЛЬЦО (dungeon.js: guildWar.spawns), и заходить всем в одну из них
  // неправильно: «при входе в замок персонаж появляется в одной спавн точке, а
  // должно в рандомном месте». Возрождение внутри зоны уже так и делает
  // (guildWarRespawn) — вход просто не делал.
  //
  // Читается ОДИН раз и возвращает один объект. Соблазн сделать это геттером
  // на самой карте был и оказался ошибкой: вызывающие берут .x и .y двумя
  // обращениями, и каждое выбрало бы свою точку — игрок попал бы по иксу от
  // одной, по игреку от другой, в том числе в стену.
  // Точка входа. Читается ОДИН раз и отдаётся целиком — геттер на карте
  // когда-то отдавал x одной точки и y другой.
  //
  // В замке гильдий это случайная проходимая плитка ПО ВСЕЙ КАРТЕ, а не одна
  // из восьми точек кольца: восемь точек — это 0.22% этажа, их запоминают и у
  // них стоят. Кольцо осталось запасным вариантом, если выборка не нашла
  // места.
  spawnPointFor() {
    const gw = this._dungeon.guildWar;
    if (!gw) return this._dungeon.spawn;
    // Вход — в ту из четырёх входных комнат, где сейчас меньше всего живых
    // игроков (при равенстве — случайную), в случайную точку внутри неё.
    // «Один тип крысит и убивает» — жалоба на того, кто караулит точку
    // появления; так он не знает, в какую из четырёх комнат войдут.
    const rects = gw.entryRects || [];
    if (!rects.length) return gw.spawns && gw.spawns[0] || this._dungeon.spawn;
    const pad = 3 * TILE;
    const busy = rects.map(r => {
      let n = 0;
      this.players.forEach(op => {
        if (op.hp > 0 && op.x >= r.x0 - pad && op.x <= r.x1 + pad && op.y >= r.y0 - pad && op.y <= r.y1 + pad) n++;
      });
      return n;
    });
    const least = Math.min(...busy);
    const pick = rects.filter((r, i) => busy[i] === least);
    return this.randomStandPoint({
      within: [pick[Math.floor(Math.random() * pick.length)]],
      fallback: (gw.spawns && gw.spawns.length)
        ? gw.spawns[Math.floor(Math.random() * gw.spawns.length)] : this._dungeon.spawn,
    });
  }

  // Этаж сам решает, куда встаёт вошедший, — значит хранёную позицию
  // восстанавливать нельзя. Иначе «вышел у замка → зашёл у замка» обходит всю
  // случайность одним движением.
  get randomEntry() { return !!this._dungeon.guildWar; }

  // Случайная точка, на которой МОЖНО стоять, по всей сетке этажа.
  // canStandAt — та же проверка геометрии, которой судится обычное движение,
  // так что в стену попасть нельзя по построению. Исчерпание попыток пишется
  // в журнал, а не проглатывается: молчаливый откат к одной точке — это ровно
  // та поломка, которую здесь чинят.
  // `within` — список прямоугольников {x0,y0,x1,y1} в пикселях: точка
  // выбирается только внутри одного из них (входные комнаты Войны гильдий).
  randomStandPoint({ avoid = [], within = null, awayFromPlayers = 0, tries = 80, fallback = null } = {}) {
    const d = this._dungeon;
    const zones = avoid.slice();
    // Пад возврата — тоже запретная зона: клиент срабатывает на нём с
    // расстояния в несколько десятков пикселей, и появиться рядом значит
    // мгновенно уехать в хаб.
    if (d.returnPad) zones.push({ x: d.returnPad.x, y: d.returnPad.y, r: RETURN_PAD_CLEAR });
    if (d.bossPortal) zones.push({ x: d.bossPortal.x, y: d.bossPortal.y, r: RETURN_PAD_CLEAR });
    for (let i = 0; i < tries; i++) {
      let x, y;
      if (within && within.length) {
        const r = within[Math.floor(Math.random() * within.length)];
        x = Math.floor((r.x0 + Math.random() * (r.x1 - r.x0)) / TILE) * TILE + TILE / 2;
        y = Math.floor((r.y0 + Math.random() * (r.y1 - r.y0)) / TILE) * TILE + TILE / 2;
      } else {
        x = Math.floor(Math.random() * d.w) * TILE + TILE / 2;
        y = Math.floor(Math.random() * d.h) * TILE + TILE / 2;
      }
      if (!this.canStandAt(x, y)) continue;
      if (zones.some(z => (x - z.x) ** 2 + (y - z.y) ** 2 < z.r * z.r)) continue;
      if (awayFromPlayers > 0) {
        let near = false;
        this.players.forEach(op => {
          if (op.hp > 0 && (x - op.x) ** 2 + (y - op.y) ** 2 < awayFromPlayers * awayFromPlayers) near = true;
        });
        if (near) continue;
      }
      return { x, y };
    }
    console.warn(`[Room ${this.floor}] случайная точка: ${tries} попыток без результата, `
      + `игроков ${this.players.size} — отдаю запасную`);
    return fallback || d.spawn;
  }

  // Отметить, откуда игрока поставил СЕРВЕР. Окно ровно на загрузку карты
  // этажа; после него движение судится обычными правилами.
  _markPlaced(p, ms = ENTRY_GUARD_MS) {
    if (!p) return;
    p._entryX = p.x; p._entryY = p.y; p._entryGuardUntil = Date.now() + ms;
  }

  // ── точки входа режимов ──────────────────────────────────────────────────
  // Нужны ВЫЗЫВАЮЩЕМУ до развёртывания: игрок должен входить на этаж сразу
  // туда, где он будет стоять. Иначе он сперва встаёт на статический спавн
  // этажа — а это вход чужой полосы, — и всё, что успевает прочитать позицию
  // в этом промежутке, называет чужую комнату.
  coopLaneEntry(lane) {
    const l = this._dungeon.coop && this._dungeon.coop.lanes[lane];
    return l ? { x: l.entryX, y: l.entryY } : null;
  }
  fearLaneEntry(lane) {
    const l = this._dungeon.fear && this._dungeon.fear.lanes[lane];
    return l ? { x: l.entryX, y: l.entryY } : null;
  }
  farm2Entry() {
    const sp = this._dungeon.spawn;
    return sp ? { x: sp.x, y: sp.y } : null;
  }

  arePlayersNear(socketIdA, socketIdB) {
    const a = this.players.get(socketIdA);
    const b = this.players.get(socketIdB);
    if (!a || !b) return false;
    if (this._playerLaneKey(a) !== this._playerLaneKey(b)) return false;
    const dx = a.x - b.x, dy = a.y - b.y;
    return dx * dx + dy * dy <= PARTY_SHARE_R2;
  }

  stop() { clearInterval(this._interval); }
}

module.exports = Room;
// Also reachable as Room.computeStats — server/index.js's calcBM (rating/BM
// display) needs the exact same authoritative atk/def/maxHp this class
// already trusts for combat and the statsUpdate anti-cheat ceiling, rather
// than duplicating (and inevitably drifting from) its own copy.
module.exports.computeStats = computeStats;
