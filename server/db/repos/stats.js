'use strict';
// ── Combat stats, computed by the server from the database ──────────────────
// This file is the single fix for an entire class of exploit, so it is worth
// being precise about what that class is.
//
// THE HOLE. The client computes its own stats in recompute() (js/player.js)
// and pushes the result:
//
//     socket.on('statsUpdate', ({ atk, def, maxHp, critChance, critPower }) =>
//       currentRoom.updatePlayerStats(socket.id, { ... }))
//
// The server does not accept it blindly — it recomputes a "true base" and
// clamps the client's number to a headroom multiplier above it (×1.5 ATK,
// ×2.85 DEF, ×1.15 HP) to leave room for temporary buffs it cannot see. So the
// attack is not "set ATK to a million". It is quieter: write any catalog item
// into player.equipment in the console (every id is in bundle.js), let
// recompute() produce a huge number, push it, and keep ×1.5 ATK permanently
// with no buff running and nothing to expire.
//
// THE SHAPE OF THE MISTAKE. The clamp is a guess standing in for knowledge, and
// it fails in BOTH directions at once:
//
//   too loose — a cheater gets the whole headroom for free, forever;
//   too tight — the codex bonus is not in the server's own computeStats
//               (Room.js) at all, so an honest player with a completed set has
//               part of a bonus they legitimately earned eaten by the clamp.
//
// That combination is the signature of a defence that does not know the answer.
//
// THE FIX. The server stops asking. Every permanent input — class, level,
// upgrades, equipment with its enhancement, passives, codex, clan — is already
// in the database, and so are the temporary ones (buffs live in
// player_progress.buffs, written by usePotion). So the whole number can be
// computed here, and 'statsUpdate' can be DELETED rather than validated.
//
// A rule for anyone changing this: it must stay step-for-step identical to
// recompute() (js/player.js), including the ORDER of the multiplications.
// Floor() after each one means the order is not commutative — moving the clan
// bonus above the passives changes the result by a point or two, and the client
// and server disagreeing about a damage number is immediately visible in play.

const { query, hasColumn } = require('../index');
const {
  CHAR_DEF, enhanceBonus, passiveBonusTotal, codexTotalBonus,
  clanAtkBonusPct, clanBonusOf, xpToNext, runeBonusTotals, NEWBIE_BUFF, uniqueSetBonusFor, gearSetBonusFor, UPGRADE_STEP, upgLvlCapped,
  helperBonusAt, skinBonusFor, skinTotalBonus, skinById, itemStarMult, wskinById, wskinBonusFor, WSKIN_KIND_OF_CLS, SKIN_OTHER_CLASS_PCT,
  skinSkillOf, skinPassiveBonus, wskinPassiveBonus, wskinPassivesOf,
} = require('../../../shared/definitions');

// Everything the computation needs, in ONE round trip. Three queries would be
// three chances for the level to change between reading it and reading the
// items it scales against.
const LOAD_SQL = `
  SELECT
    pr.char_class, pr.lvl, pr.xp, pr.hp, pr.codex, pr.buffs,
    pr.upg_atk, pr.upg_def, pr.upg_hp, pr.upg_atk_speed,
    pr.upg_crit_chance, pr.upg_crit_power, pr.upg_hp_regen,
    pr.upg_cp, pr.upg_xp, pr.upg_drop,
    COALESCE((
      SELECT json_agg(json_build_object(
               'id', i.item_id, 'slot', i.slot, 'enhance', i.enhance,
               -- Руны, стоящие в этой вещи. Подзапросом здесь, а не вторым
               -- round trip: между чтением снаряжения и чтением его рун
               -- игрок успевает вынуть руну, и характеристики посчитались бы
               -- по набору, которого уже нет.
               'runes', COALESCE((
                  SELECT json_agg(json_build_object('itemId', r.item_id, 'stats', r.rune->'stats')
                                  ORDER BY r.socket_idx)
                    FROM player_items r WHERE r.socket_of = i.id), '[]'::json)))
        FROM player_items i
       WHERE i.player_id = pr.player_id AND i.container = 'equipment'
    ), '[]'::json) AS equipped,
    COALESCE((
      SELECT json_object_agg(s.key, s.level)
        FROM player_skills s
       WHERE s.player_id = pr.player_id AND s.kind = 'passive' AND s.level > 0
    ), '{}'::json) AS passives,
    -- The three the COMBAT path needs. Read here rather than separately so
    -- they travel with the stats to Room.setPlayerStats — see the note above
    -- _skillMultFor in server/game/Room.js for what happened when they did not
    -- travel at all.
    COALESCE((
      SELECT json_object_agg(s.key, s.level)
        FROM player_skills s
       WHERE s.player_id = pr.player_id AND s.kind = 'skill' AND s.level > 0
    ), '{}'::json) AS skill_levels,
    COALESCE((
      SELECT json_object_agg(s.key, true)
        FROM player_skills s
       WHERE s.player_id = pr.player_id AND s.kind = 'adv_learned' AND s.level > 0
    ), '{}'::json) AS adv_learned,
    COALESCE((
      SELECT json_object_agg(s.key, s.level)
        FROM player_skills s
       WHERE s.player_id = pr.player_id AND s.kind = 'adv_learned' AND s.level > 0
    ), '{}'::json) AS adv_levels,
    COALESCE((
      SELECT json_object_agg(s.key, true)
        FROM player_skills s
       WHERE s.player_id = pr.player_id AND s.kind = 'adv_active' AND s.level > 0
    ), '{}'::json) AS adv_active,
    COALESCE((
      SELECT c.level FROM clan_members m JOIN clans c ON c.id = m.clan_id
       WHERE m.player_id = pr.player_id
    ), 0) AS clan_level
  FROM player_progress pr
 WHERE pr.player_id = $1`;

// The catalog is the source of an item's stats — the row stores only id and
// enhancement, exactly like _canonSavedItem did, so a forged stat block has
// nowhere to live.
const { ITEM_DEF, CRAFT_MATS, BOX_DEF, talentBonusTotal } = require('../../../shared/definitions');
const _byId = new Map([...ITEM_DEF, ...CRAFT_MATS, ...BOX_DEF].map(d => [d.id, d]));

// ── пятый слот: заимствованная способность ──────────────────────────────────
// Живёт ВНУТРИ руны (rune.bonusSkill — repos/runes.js's _rollBonusSkill/
// upgradeBonusSkill), не в player_skills: она belongs to whichever legendary
// weapon rune is CURRENTLY EQUIPPED (container='equipment', slot='weapon'),
// so unsocketing that rune, or just equipping a different weapon, empties
// the fifth slot without erasing anything — the data stays with the rune.
// Rides in the SAME migration (029, socket_of/rune) as the runes-array
// fragment above, so it only needs that one flag below, not a second one.
const _FOREIGN_SKILL_FRAGMENT = `
    (
      SELECT json_build_object(
               'key', (r.rune->'bonusSkill')->>'key',
               'level', ((r.rune->'bonusSkill')->>'level')::int,
               'cls', (r.rune->'bonusSkill')->>'cls'
             )
        FROM player_items i
        JOIN player_items r ON r.socket_of = i.id
       WHERE i.player_id = pr.player_id AND i.container = 'equipment' AND i.slot = 'weapon'
         AND r.rune ? 'bonusSkill'
       LIMIT 1
    ) AS foreign_skill,`;
const LOAD_SQL_WITH_RUNES = LOAD_SQL.replace(
  `), '{}'::json) AS adv_active,`, `), '{}'::json) AS adv_active,${_FOREIGN_SKILL_FRAGMENT}`);

// ── запрос без рун ──────────────────────────────────────────────────────────
// Порядок выкатки: код уезжает на сервер раньше, чем применяется миграция —
// так устроен деплой (dev/server-deploy.sh перезапускает сервис, миграции
// гоняются отдельно). Запрос, который спрашивает колонку socket_of до
// миграции 029, падает — а падает он на ЗАГРУЗКЕ ХАРАКТЕРИСТИК, то есть у
// каждого входящего игрока. Поэтому колонка спрашивается у схемы один раз за
// процесс, ровно как это делает _hasSourceCols в repos/items.js, и до
// миграции работает прежний запрос без рун (и без пятого слота — он тоже
// живёт в этих самых колонках).
const LOAD_SQL_NO_RUNES = LOAD_SQL.replace(
  /,\n               -- Руны[\s\S]*?'\[\]'::json\)\)\)/,
  '))');

// Спрашивается ОБЩЕЙ функцией (db/index.js hasColumn), а не своей копией.
// Копия здесь и стояла — и запоминала «нет» навсегда, из-за чего процесс,
// переживший применение миграции 029 без перезапуска, до конца своей жизни
// грузил характеристики запросом без рун: руны стояли в гнёздах и не давали
// ничего. Общая функция запоминает только «да» и переспрашивает «нет».
// То же самое для улучшений «ЦП», «опыт», «дроп» (миграция 034): до неё
// колонок нет, и запрос, который их спрашивает, ронял вход каждому игроку —
// игра висела на загрузке. До миграции эти три читаются как нули.
const _UPG_NEW_COLS = 'pr.upg_cp, pr.upg_xp, pr.upg_drop,';
const _UPG_NEW_ZERO = '0 AS upg_cp, 0 AS upg_xp, 0 AS upg_drop,';
// ── помощник ────────────────────────────────────────────────────────────────
// Надетый в слот 'helper' предмет (миграция 049) — id и уровень строки; что
// он даёт, решает helperBonusAt (shared/definitions.js). Тем же приёмом, что
// руны выше: до миграции колонки hl_level нет, и запрос, который её
// спрашивает, ронял бы загрузку характеристик каждому входящему.
const _HELPER_FRAGMENT = `
    (
      SELECT json_build_object('id', h.item_id, 'level', h.hl_level)
        FROM player_items h
       WHERE h.player_id = pr.player_id AND h.container = 'equipment'
         AND h.slot = 'helper' AND h.hl_level IS NOT NULL
       LIMIT 1
    ) AS helper,`;
async function load(db, playerId) {
  const runesOk = await hasColumn('player_items', 'socket_of');
  const upgOk = await hasColumn('player_progress', 'upg_cp');
  const helpersOk = await hasColumn('player_items', 'hl_level');
  const skinsOk = await hasColumn('player_progress', 'skin_active');
  const starsOk = await hasColumn('player_items', 'stars');
  const talentsOk = await hasColumn('player_progress', 'talents');
  let sql = runesOk ? LOAD_SQL_WITH_RUNES : LOAD_SQL_NO_RUNES;
  if (!upgOk) sql = sql.replace(_UPG_NEW_COLS, _UPG_NEW_ZERO);
  if (helpersOk) sql = sql.replace('    COALESCE((\n      SELECT c.level FROM clan_members', _HELPER_FRAGMENT + '\n    COALESCE((\n      SELECT c.level FROM clan_members');
  // Надетый скин и его звёзды (миграция 056) — тем же приёмом, что руны:
  // до миграции колонки нет, и запрос, который её спрашивает, ронял бы вход.
  // Звёзды надетых вещей (миграция 057) — тем же приёмом.
  if (starsOk) sql = sql.replace(`'id', i.item_id, 'slot', i.slot, 'enhance', i.enhance,`,
    `'id', i.item_id, 'slot', i.slot, 'enhance', i.enhance, 'stars', i.stars,`);
  if (skinsOk) sql = sql.replace('pr.codex, pr.buffs,', `pr.codex, pr.buffs, pr.skin_active, pr.gacha_pity,
    (SELECT ps.stars FROM player_skins ps
      WHERE ps.player_id = pr.player_id AND ps.skin_id = pr.skin_active) AS skin_stars,
    COALESCE((SELECT json_object_agg(ps.skin_id, ps.stars) FROM player_skins ps
      WHERE ps.player_id = pr.player_id), '{}'::json) AS skins_owned,`);
  // Таланты (миграция 070) — тем же приёмом.
  if (talentsOk) sql = sql.replace('pr.char_class, pr.lvl,', 'pr.char_class, pr.talents, pr.lvl,');
  const { rows } = await query(db, sql, [playerId]);
  if (!rows.length) return null;
  // Бонус за место в рейтинге кодекса — из первой десятки в памяти
  // (server/codex-rank.js), а не запросом: это самый частый путь.
  rows[0].codex_rank_pct = require('../../codex-rank').pctOf(playerId);
  return rows[0];
}

// Pure, given the loaded row — so it can be tested against recompute() without
// a database.
function compute(row) {
  // Object.hasOwn, not `CHAR_DEF[row.char_class] || CHAR_DEF.lev`. The `||`
  // reads like a safe fallback and is not one: CHAR_DEF is a plain object
  // literal (shared/definitions.js:36), so it inherits from Object.prototype
  // and 'constructor', '__proto__', 'toString', 'valueOf' and 'hasOwnProperty'
  // are all TRUTHY — the fallback is skipped for exactly the values that need
  // it. `Object.hasOwn(CHAR_DEF, 'constructor')` is false, which is the
  // question actually being asked. Same rule as PREF_FIELDS and UPG_COL in
  // players.js (:513, :617); UPG_COL's comment names 'constructor' too.
  //
  // What got through was not a crash. cd.baseHP on the Object constructor is
  // undefined, so baseAtk/baseDef/baseMaxHp below come out NaN and so does
  // every number derived from them — atk, def, maxHp. Those go to
  // Room.setPlayerStats, and NaN is absorbing: `Math.max(0, hp - dmg)` stays
  // NaN and `NaN <= 0` is FALSE, so the player never dies, while their NaN atk
  // writes NaN into the hp of the first enemy they hit and makes it unkillable
  // by everyone. One stored char_class of 'constructor' is a denial of the
  // world boss and the guild-war tower for the whole server.
  //
  // char_class reaching this function is a stored column, so this alone does
  // not stop a bad value being WRITTEN — the selectChar/setClass gates own
  // that. It stops a bad value that is already in the table from turning into
  // an immortal character, which is the part this file can answer for.
  //
  // The resolved KEY is kept, not just the definition it points at, because
  // it is needed a second time below (passiveBonusTotal takes a class name).
  // Handing that the raw column instead is the same bug wearing a different
  // hat: passivesForClass does `PASSIVE_CLASS_DEF[cls] || []` and spreads the
  // result, so 'constructor' gets it the Object constructor and throws
  // "is not iterable" out of a stats load — which is at least loud, but it is
  // still one packet taking a player's every stat refresh down.
  const known = Object.hasOwn(CHAR_DEF, row.char_class);
  const charClass = known ? row.char_class : 'lev';
  const cd = CHAR_DEF[charClass];
  // NULL is the ordinary case — char_class is "NULL until the player picks
  // one" (001_core.sql:75) and every fresh account loads stats before ever
  // choosing — so it is not worth a line. A non-null value that is not a class
  // is: char_class_t is a Postgres ENUM of the five real classes, so the
  // column cannot hold one, and if this ever fires it means the row did not
  // come from that column and the fallback is quietly changing somebody's
  // combat numbers. Logged rather than swallowed, so that shows up as
  // something an operator can read instead of as "персонаж сломался".
  if (!known && row.char_class != null) {
    console.warn(`[stats] unknown char_class ${JSON.stringify(row.char_class)} — using 'lev'`);
  }
  const level = row.lvl;
  const lvl = level - 1;                        // recompute() uses level-1 throughout

  // Derived, never stored: baseAtk/baseDef/baseMaxHp are a pure function of
  // class and level, and storing them is what let a crafted save hand itself
  // combat power with no relationship to the level that earned it.
  // The class's own figures plus level scaling, and NOTHING else — no
  // upgrades, no equipment, no codex. This is what the client calls baseAtk,
  // and its recompute() adds the upgrades and the gear on top. Handing it the
  // final number instead would have it count the sword twice.
  const baseAtk = cd.baseAtk + lvl;
  const baseDef = cd.baseDef + lvl;
  const baseMaxHp = cd.baseHP + lvl * 20;

  let a = baseAtk + row.upg_atk * UPGRADE_STEP.atk;
  let d = baseDef + row.upg_def * UPGRADE_STEP.def;
  let h = baseMaxHp + row.upg_hp * UPGRADE_STEP.hp;

  // Codex — flat, right after upgrades, exactly where recompute() puts it.
  // Absent from the server's old computeStats entirely, which is half of why
  // the clamp misbehaved.
  const cx = codexTotalBonus(row.codex || {});
  a += cx.atk || 0; d += cx.def || 0; h += cx.hp || 0;
  // Скины (skinTotalBonus): надетый скин СВОЕГО класса — целиком, скины
  // чужих классов из коллекции — по SKIN_OTHER_CLASS_PCT. Надетый скин
  // чужого класса (надели до разделения по классам) не носится вовсе — ни
  // облика, ни полного бонуса, только как чужой из коллекции.
  const _skAct = skinById(row.skin_active);
  const skinId = row.skin_active && row.skin_stars && _skAct && _skAct.cls === charClass ? row.skin_active : null;
  const sk = skinTotalBonus(row.skins_owned || {}, skinId, charClass);
  // Скины оружия (WSKIN_STATS): надетые модель своего вида и эффект — к той
  // же сумме skinBonus, по звёздам из коллекции. Облик — только поверх скина,
  // статы — всегда.
  const _we = require('./skins').wskinEquipOf(row.gacha_pity || {});
  const _wm = wskinById(_we.model);
  const wskinModel = _wm && _wm.kind === WSKIN_KIND_OF_CLS[charClass] ? _we.model : null;
  // Облик (трансмог, repos/skins.js setLook): что видно, отдельно от
  // надетого. Чужой класс / вид оружия или скин не из коллекции — облик как
  // у надетого.
  const _lk = require('./skins').lookOf(row.gacha_pity || {});
  const _NONE = require('./skins').LOOK_NONE;
  const _ownd = row.skins_owned || {};
  const _lkOk = (v, ok) => v === _NONE ? null : (v && _ownd[v] && ok(v) ? v : undefined);
  const _ls = _lkOk(_lk.s, v => { const k = skinById(v); return k && k.cls === charClass; });
  const _lm = _lkOk(_lk.m, v => { const w = wskinById(v); return w && w.type === 'model' && w.kind === WSKIN_KIND_OF_CLS[charClass]; });
  const _lf = _lkOk(_lk.f, v => { const w = wskinById(v); return w && w.type === 'fx'; });
  const _addWsk = (id, st, m) => {
    const b = wskinBonusFor(id, st);
    for (const k of Object.keys(sk)) {
      sk[k] = (k === 'atk' || k === 'def' || k === 'hp') ? sk[k] + Math.floor(b[k] * m) : Math.round((sk[k] + b[k] * m) * 1000) / 1000;
    }
  };
  for (const id of [wskinModel, _we.fx]) {
    const st = id && (row.skins_owned || {})[id];
    if (!st) continue;
    _addWsk(id, st, 1);
  }
  // Все НЕнадетые скины оружия из коллекции (модели любого вида, в т.ч.
  // чужого — лук у мечника, и эффекты) дают SKIN_OTHER_CLASS_PCT своих
  // статов, как скины чужих классов. Пассивок не дают — те только у надетых.
  const _wOn = new Set([wskinModel, _we.fx].filter(Boolean));
  for (const id of Object.keys(row.skins_owned || {})) {
    if (_wOn.has(id) || !wskinById(id)) continue;
    _addWsk(id, row.skins_owned[id], SKIN_OTHER_CLASS_PCT);
  }
  a += sk.atk; d += sk.def; h += sk.hp;

  let extraCrit = 0, extraAS = 0, hpPct = 0, skillPct = 0;
  // Кодекс за число наборов (CODEX_MILESTONES): скорость атаки — доля от
  // базовой скорости класса, сила крита — прибавкой, как у рун.
  extraAS += (cd.atkSpeed || 0) * (cx.atkSpeedPct || 0);
  // ── три поля, которых раньше не было ──────────────────────────────────────
  // atkPct множит атаку (эпический питомец Вилорд: «Атака 30%»), speedPct —
  // скорость бега (крылья), critPowerAdd — силу крита (Грут). Складываются
  // как проценты и применяются ПОСЛЕ всех плоских прибавок, иначе порядок
  // слагаемых решал бы, сколько получится.
  let atkPct = sk.atkPct, speedPct = 0, critPowerAdd = (cx.critPowerPct || 0) + sk.critPower;
  // Не сила, а добыча: в атаку и защиту не идут, но считаются здесь — иначе
  // путь награды лез бы в инвентарь заново на каждое убийство.
  let xpPct = sk.xpPct, dropPct = sk.dropPct;
  // PvP-бонусы (эпические плащи/артефакты): к атаке по игрокам и к защите от
  // них. В обычные atk/def не входят — их читает только Room в PvP-ударе.
  let pvpAtkPct = 0, pvpDefPct = 0;
  // Уникальные сеты — сколько предметов сета сейчас надето. Один персонаж
  // всегда одного класса, так что считать по id сета незачем: достаточно
  // плоского счётчика штук с меткой `uniqueSet` (см. UNIQUE_SET_ITEMS,
  // shared/definitions.js).
  let uniqueSetCount = 0;
  // Заточенный сет — каталожная редкость и заточка по слотам (gearSetBonusFor).
  const gearSetBySlot = {};
  for (const it of (row.equipped || [])) {
    const base = _byId.get(it.id);
    if (!base) continue;                        // retired id — contributes nothing
    // Вещь целиком с её заточкой — ровно то, что передаёт клиент (recompute).
    gearSetBySlot[it.slot] = { ...base, enhance: it.enhance || 0 };
    const eb = enhanceBonus(base, it.enhance || 0);
    // Звёзды: +20% за каждую к атаке/защите/HP вместе с заточкой и к
    // процентам. Скорость бега и плоская скорость атаки не множатся
    // (ITEM_STAR_PCT_FIELDS, shared/definitions.js). recompute() — шаг в шаг.
    const sm = itemStarMult(it.stars);
    a += Math.floor(((base.atk || 0) + (eb.atk || 0)) * sm);
    d += Math.floor(((base.def || 0) + (eb.def || 0)) * sm);
    h += Math.floor(((base.hp  || 0) + (eb.hp  || 0)) * sm);
    if (base.critChance) extraCrit += base.critChance * sm;
    if (base.atkSpeed)   extraAS   += base.atkSpeed;
    if (base.hpPct)      hpPct     += base.hpPct * sm;
    if (base.skillPct)   skillPct  += base.skillPct * sm;
    if (base.atkPct)     atkPct    += base.atkPct * sm;
    if (base.speedPct)   speedPct  += base.speedPct;
    if (base.critPower)  critPowerAdd += base.critPower * sm;
    if (base.xpPct)      xpPct     += base.xpPct * sm;
    if (base.dropPct)    dropPct   += base.dropPct * sm;
    if (base.pvpAtkPct)  pvpAtkPct += base.pvpAtkPct;
    if (base.pvpDefPct)  pvpDefPct += base.pvpDefPct;
    if (base.uniqueSet)  uniqueSetCount++;
  }
  // Помощник — те же поля, что у снаряжения, и туда же: плоские к плоским,
  // проценты к процентам, до того как проценты применены. recompute()
  // (js/player.js) складывает его на том же месте.
  const hb = row.helper ? helperBonusAt(row.helper.id, row.helper.level) : null;
  if (hb) {
    a += hb.atk || 0; d += hb.def || 0; h += hb.hp || 0;
    extraCrit    += hb.critChance || 0;
    extraAS      += hb.atkSpeed   || 0;
    hpPct        += hb.hpPct      || 0;
    atkPct       += hb.atkPct     || 0;
    speedPct     += hb.speedPct   || 0;
    critPowerAdd += hb.critPower  || 0;
    xpPct        += hb.xpPct      || 0;
    dropPct      += hb.dropPct    || 0;
  }
  // Бонус за ношение сета (2/3/4/5 штук) — тем же процентам, что и всё
  // остальное здесь, сразу после того, как штуки посчитаны. uniqueSetBonusFor
  // сама решает, какие пороги уже пройдены (shared/definitions.js).
  const usb = uniqueSetBonusFor(uniqueSetCount);
  atkPct += usb.atkPct; hpPct += usb.hpPct; critPowerAdd += usb.critPowerPct;
  extraAS += (cd.atkSpeed || 0) * usb.atkSpeedPct;
  // Заточенный сет (редкий/эпический/легендарный, все шесть вещей) — та же
  // доля от базовой скорости класса.
  extraAS += (cd.atkSpeed || 0) * gearSetBonusFor(gearSetBySlot).atkSpeedPct;

  // ── руны ────────────────────────────────────────────────────────────────
  // Складываются со СВОИМИ же полями снаряжения, а не отдельным множителем:
  // руна на +10% здоровья и вещь на +10% здоровья — это одна и та же
  // характеристика из двух источников, и считать их по отдельности значило
  // бы давать 1.1×1.1 там, где обещано +20%.
  //
  // Таблица процентов одна на клиент и сервер (runeBonusTotals,
  // shared/definitions.js) и отдаёт ПРОЦЕНТЫ — здесь они делятся на сто ровно
  // один раз, на входе, чтобы дальше по функции всё считалось в долях, как и
  // всё остальное.
  const runeTot = runeBonusTotals(
    [].concat(...(row.equipped || []).map(it => it.runes || [])));
  const rune = k => (runeTot[k] || 0) / 100;
  hpPct        += rune('hpPct');
  speedPct     += rune('speedPct');
  critPowerAdd += rune('critPowerPct');
  xpPct        += rune('xpPct');
  dropPct      += rune('dropPct');
  // Улучшения «Бонус к опыту» и «Бонус к дропу» — в долях, как и всё здесь.
  xpPct        += (row.upg_xp   || 0) * UPGRADE_STEP.xp;
  dropPct      += (row.upg_drop || 0) * UPGRADE_STEP.drop;
  // Рейтинг кодекса: топ-10 по закрытым наборам — +15/10/5/2% к опыту и к
  // дропу (и к атаке ниже, отдельным множителем). Тем же путём, что руны и
  // улучшения: gearXpPct/gearDropPct уезжают в награду за убийство.
  const codexRankPct = Number(row.codex_rank_pct) || 0;
  xpPct        += codexRankPct / 100;
  dropPct      += codexRankPct / 100;
  atkPct       += rune('atkPct');
  extraCrit    += rune('critChancePct');
  // Скорость атаки — доля от БАЗОВОЙ скорости класса, как у пассивок и у
  // зелья скорости ниже. Плоская прибавка (поле atkSpeed у предметов) значит
  // другое, и смешивать их в одном слагаемом нельзя: +10% у мага и у егеря —
  // это разные числа ударов, и в этом весь смысл процента.
  extraAS      += (cd.atkSpeed || 0) * rune('atkSpeedPct');
  // Защита процентом — первый такой источник среди вещей: у предметов есть
  // только плоская def. Множитель применяется вместе с пассивным, ниже.
  const runeDefPct = rune('defPct');
  // Шанс выпадения Liberty. В силу не идёт вовсе — уезжает в путь награды
  // (handlers2/world.js) рядом с gearXpPct/gearDropPct.
  const runeNexumPct = rune('nexumPct');

  // Проценты — после всех плоских прибавок и после кодекса.
  if (atkPct) a = Math.floor(a * (1 + atkPct));

  // The RESOLVED class, not the raw column — see the note at the top of this
  // function. passivesForClass spreads `PASSIVE_CLASS_DEF[cls] || []`, and a
  // prototype key makes that the Object constructor, which is truthy and not
  // iterable. Passing the same key the base stats above were taken from also
  // means the passives can never describe a different class from them.
  const pt = passiveBonusTotal(row.passives || {}, charClass);
  // Пассивка надетого легендарного скина (skinPassiveBonus) — поверх своих,
  // поле к полю. skinId уже только надетый скин своего класса.
  const spb = skinPassiveBonus(skinId, row.skin_stars);
  for (const k of Object.keys(pt)) pt[k] += spb[k] || 0;
  // Пассивки надетых скинов оружия (эпик — одна, легендарка — две): те же
  // модель своего вида и эффект, что дают статы выше, по их звёздам.
  const wskinPassives = [];
  for (const id of [wskinModel, _we.fx]) {
    const st = id && (row.skins_owned || {})[id];
    if (!st) continue;
    const wb = wskinPassiveBonus(id, st);
    for (const k of Object.keys(pt)) pt[k] += wb[k] || 0;
    for (const p of wskinPassivesOf(id, st)) wskinPassives.push({ id: p.id, level: p.level, from: id });
  }
  // Таланты дерева текущего класса (talentBonusTotal) — в тот же pt, поле
  // к полю. Клиент делает то же в recompute() (js/player.js).
  const tb = talentBonusTotal(row.talents || {}, charClass);
  for (const k of Object.keys(pt)) pt[k] += tb[k] || 0;
  // Остальные поля дерева — туда же, куда их кладут вещи и руны.
  extraCrit += tb.critChance; skillPct += tb.skillPct;
  xpPct += tb.xpPct; dropPct += tb.dropPct;
  pvpAtkPct += tb.pvpAtkPct; pvpDefPct += tb.pvpDefPct;
  hpPct += pt.hpPct;
  h = Math.floor(h * (1 + hpPct));

  // Temporary buffs. The server owns these too (player_progress.buffs, written
  // by usePotion), which is what removes the last reason the clamp existed:
  // there is no longer anything about a player's power the server cannot see.
  // `> 0` was true for every buff ever drunk, because the column held seconds
  // remaining and nothing decremented them. It holds the millisecond a buff
  // ENDS now, so the question is whether that moment is still ahead.
  const buffs = row.buffs || {};
  const now = Date.now();
  const buffOn = t => Number(buffs[t] || 0) > now;
  if (buffOn('hp'))       h = Math.floor(h * 1.10);
  if (buffOn('atk'))      a = Math.floor(a * 1.20);
  if (buffOn('atkspeed')) extraAS += (cd.atkSpeed || 0) * 0.20;
  // «Награда новичка» — activated by claimStarterBonus straight into buffs,
  // no potion involved (shared/definitions.js's NEWBIE_BUFF comment). Same
  // buff block as the potions above, so it stacks with 'atk' rather than
  // replacing it, exactly like a player who both drank the potion and holds
  // this buff would expect.
  if (buffOn(NEWBIE_BUFF.type)) {
    a = Math.floor(a * NEWBIE_BUFF.atkMult);
    d = Math.floor(d * NEWBIE_BUFF.defMult);
  }
  // Three of the six buff potions were written and never read: exp, gold and
  // regen. exp and gold are applied where a kill pays out (handlers2/world.js);
  // regen belongs here, with every other stat, and is the flat +2 HP/sec the
  // item's own text promises.
  const regenBuff = buffOn('regen') ? 2 : 0;

  a = Math.floor(a * (1 + pt.atkPct));
  d = Math.floor(d * (1 + pt.defPct + runeDefPct));
  extraAS += (cd.atkSpeed || 0) * pt.atkSpeedPct;

  const clanPct = clanAtkBonusPct(row.clan_level || 0);
  // Уровни клана 11–15: скорость атаки — доля от базовой скорости класса,
  // сила крита — прибавкой. Тем же шагом, что в recompute() (js/player.js).
  const clanB = clanBonusOf(row.clan_level || 0);
  extraAS += (cd.atkSpeed || 0) * (clanB.aspd / 100);
  critPowerAdd += clanB.crit / 100;
  if (clanPct > 0) a = Math.floor(a * (1 + clanPct / 100));
  // Атака за место в рейтинге кодекса — последним множителем, как клан выше
  // (recompute() в js/player.js делает то же в том же месте).
  if (codexRankPct > 0) a = Math.floor(a * (1 + codexRankPct / 100));

  return {
    level, xp: Number(row.xp), xpNext: xpToNext(level),
    charClass: row.char_class,
    baseAtk, baseDef, baseMaxHp,
    atk: a,
    def: d,
    maxHp: h,
    // Capped at 0.80 like recompute(): without it, enough crit gear makes every
    // hit a crit and the stat stops meaning anything.
    critChance: Math.min(0.80, 0.05 + lvl * 0.004 + upgLvlCapped('critChance', row.upg_crit_chance) * UPGRADE_STEP.critChance + extraCrit),
    critPower:  1.5 + lvl * 0.015 + upgLvlCapped('critPower', row.upg_crit_power) * UPGRADE_STEP.critPower + pt.critPowerFlat + critPowerAdd,
    atkSpeed:   (cd.atkSpeed || 0) * (1 + lvl * 0.015) + upgLvlCapped('atkSpeed', row.upg_atk_speed) * UPGRADE_STEP.atkSpeed + extraAS,
    hpRegen:    lvl * 0.02 + row.upg_hp_regen * UPGRADE_STEP.hpRegen + pt.hpRegenFlat + regenBuff,
    // Прибавка к запасу CP от улучшения «ЦП» (Room._maxCpOf).
    cpFlat:     (row.upg_cp || 0) * UPGRADE_STEP.cp,
    // Крылья — единственный слот, который двигает скорость бега. Считается
    // здесь, потому что от неё зависит, догонит ли игрока моб: это знание
    // комнаты, а не украшение в панели.
    moveSpeed:  (cd.speed || 0) * (1 + pt.moveSpeedPct + speedPct),
    skillPct,
    // Проценты добычи — в процентах, как VIP и клан рядом с ними в пути
    // награды: 0.20 здесь становится 20 там, и складывается с прочими.
    // До десятых процента, а не до целого: улучшения дают по +0.1% за очко,
    // и округление до целого съедало бы их целиком.
    gearXpPct:   Math.round(xpPct * 1000) / 10,
    gearDropPct: Math.round(dropPct * 1000) / 10,
    // Проценты к шансу Liberty — только с рун (оружейная строка «Шанс
    // Liberty»). В процентах, как два поля выше, и складывается там же, где
    // с ними: путь награды за убийство.
    gearNexumPct: Math.round(runeNexumPct * 100),
    // Not stats — but they ride with them, because everything that refreshes a
    // player's numbers is also the moment their skills should reach the Room.
    skillLevels: row.skill_levels || {},
    advSkillLearned: row.adv_learned || {},
    advSkillLevels: row.adv_levels || {},
    advSkillActive: row.adv_active || {},
    // The fifth, independent slot — null unless the currently-equipped
    // weapon carries a legendary rune with a bonusSkill roll. { key, level,
    // cls } names which class's Q/W/E/R it actually is.
    foreignSkill: row.foreign_skill || null,
    // Шестой слот — активный навык надетого эпического/легендарного скина
    // (skinSkillOf): { cls, key, level, skinId } или null.
    skinSkill: skinSkillOf(skinId, row.skin_stars),
    hp: Math.min(row.hp, h),
    clanAtkPct: clanPct,
    codexRankPct,
    pvpAtkPct: Math.round(pvpAtkPct * 1000) / 1000,
    pvpDefPct: Math.round(pvpDefPct * 1000) / 1000,
    // Надетый скин — облик для комнаты/других игроков и звёзды для панели.
    skin: skinId,
    // Надетые скины оружия (видны только поверх скина): модель — лишь
    // своего вида оружия, после смены класса чужая просто не показывается.
    wskinModel,
    wskinFx: _we.fx,
    // Облик: его видят все (Session.syncSkin) и рисует свой клиент.
    lookSkin:  _ls === undefined ? skinId : _ls,
    lookModel: _lm === undefined ? wskinModel : _lm,
    lookFx:    _lf === undefined ? _we.fx : _lf,
    // Пассивки надетых скинов оружия — клиент кладёт их в recompute() и
    // показывает на вкладке пассивок: [{ id, level, from }].
    wskinPassives,
    skinStars: skinId ? Number(row.skin_stars) : 0,
    // Сумма бонусов скинов — клиент кладёт её в recompute() как есть.
    skinBonus: sk,
  };
}

async function of(db, playerId) {
  const row = await load(db, playerId);
  return row ? compute(row) : null;
}

// Battle Power, from the same numbers. Kept here rather than in anticheat.js so
// the figure the leaderboard sorts by and the figure combat uses can never come
// from two different computations.
function battlePower(st, upgrades) {
  const u = upgrades || {};
  const extras = ((u.critChance || 0) + (u.critPower || 0) +
                  (u.hpRegen || 0) + (u.atkSpeed || 0) + (u.cp || 0) + (u.xp || 0) + (u.drop || 0)) * 8;
  return Math.round(st.level * 50 + st.atk * 5 + st.def * 3 + st.maxHp * 0.5 + extras);
}

// Recomputes and stores bm, so the leaderboard reads a column instead of
// deriving thirty numbers per row.
async function refreshBm(db, playerId, { onlyIfChanged = false } = {}) {
  const row = await load(db, playerId);
  if (!row) return null;
  // PERMANENT stats only. compute() applies whatever potion is running on top
  // (×1.20 ATK, ×1.10 HP — see the buff block above), and for COMBAT that is
  // exactly right: the buff is real while it lasts. For a RATING it is not.
  // The board would sort on who happened to be nine minutes into a potion, a
  // player's number would drop by itself when it wore off with nothing having
  // changed, and two identical characters would compare differently depending
  // on what was in their bag.
  //
  // It is also what the figure has always meant. Room.js's computeStats — the
  // other place this formula lives — documents itself as permanent-only, and
  // it is what the retired build's calcBM fed off.
  //
  // This became worth writing down when the number stopped being refreshed
  // only on a level-up: nine paths now write it, so a buffed value no longer
  // gets quietly corrected by the next kill.
  // Бонус за место в рейтинге кодекса — тоже временный (пока держится
  // место), и по той же причине, что зелья, в БМ не входит.
  const st = compute({ ...row, buffs: {}, codex_rank_pct: 0 });
  const bm = battlePower(st, {
    critChance: row.upg_crit_chance, critPower: row.upg_crit_power,
    hpRegen: row.upg_hp_regen, atkSpeed: row.upg_atk_speed,
    cp: row.upg_cp || 0, xp: row.upg_xp || 0, drop: row.upg_drop || 0,
  });
  // onlyIfChanged — для фоновой сверки (syncAllBm): строка, где число уже
  // верное, не трогается, и updated_at у игрока не сдвигается зря.
  await query(db, onlyIfChanged
    ? 'UPDATE players SET bm = $2, updated_at = now() WHERE id = $1 AND bm IS DISTINCT FROM $2'
    : 'UPDATE players SET bm = $2, updated_at = now() WHERE id = $1', [playerId, bm]);
  return { bm, stats: st };
}

// ── сверка рейтинга целиком ─────────────────────────────────────────────────
// players.bm переписывается только там, где двигается что-то из его входов.
// Всё, что поменялось В ФОРМУЛЕ (новые улучшения ЦП/опыт/дроп, кодекс, руны,
// сеты) или во входе, у которого своего refreshBm не было (уровень клана),
// оставляло в рейтинге старое число у каждого, кто с тех пор ничего не
// надевал и не качал. Пересчёт всех по очереди, по одному запросу на игрока,
// с паузой — чтобы не занимать пул на старте.
async function syncAllBm({ pauseMs = 5 } = {}) {
  const { rows } = await query(null, 'SELECT player_id FROM player_progress ORDER BY player_id');
  let changed = 0;
  for (const r of rows) {
    try {
      const before = await query(null, 'SELECT bm FROM players WHERE id = $1', [r.player_id]);
      const res = await refreshBm(null, r.player_id, { onlyIfChanged: true });
      if (res && before.rows.length && Number(before.rows[0].bm) !== res.bm) changed++;
    } catch (err) {
      console.error(`[stats] syncAllBm ${r.player_id}:`, err.message);
    }
    if (pauseMs) await new Promise(ok => setTimeout(ok, pauseMs));
  }
  return { total: rows.length, changed };
}

module.exports = { load, compute, of, battlePower, refreshBm, syncAllBm };
