// W and H start at the window's own size, NOT undefined.
//
// They used to be declared bare, and every camera assignment in the client is
// `player.x - W / (2 * ZOOM)` — undefined arithmetic, so NaN. Anything that set
// the camera before the first resize() (which needs #app to have a layout size,
// and on a phone in Telegram's WebView that can be later than the first
// gameStart) produced camera NaN,NaN with a perfectly good player position.
//
// From there it never healed: updateCamera decays the camera→target OFFSET,
// and `NaN - tx` is NaN, `Math.abs(NaN) < px` is false, so the NaN carried
// itself frame after frame. The tile pass derives its chunk range from the
// camera, Math.floor(NaN) is NaN, and `for (cx = NaN; cx <= NaN; ...)` never
// iterates — zero chunks, black world, on a live renderer with a live socket.
// That is the report from 27 Aug: "камера NaN,NaN · игрок 1770,1588 · чанки 0/0".
//
// innerWidth/innerHeight are the wrong numbers by a few pixels — #app is not
// the whole window — but they are FINITE, which is the only property that
// matters here. The first resize() corrects them a frame later.
let canvas, ctx, DPR = 1;
let W = (typeof window !== 'undefined' && window.innerWidth) || 360;
let H = (typeof window !== 'undefined' && window.innerHeight) || 640;
let state = 'select';
let player = null, dungeon = null;
let projs = [], otherProjs = [], drops = [], particles = [], dmgNums = [], aoeRings = [];
// Event-boss ground loot, shared by everyone: id -> {id, x, y, item}. The
// server owns it (see pickupWorldDrop in server/index.js) — this map only
// mirrors what's currently on the floor so it can be drawn and walked over.
let worldDrops = new Map();
// Pickup requests already sent and not yet answered, so walking over a pile
// doesn't spam one emit per frame while the round trip is in flight.
let _worldDropPending = new Map();
// Set when the server refuses a pickup because the backpack is full, cleared
// the moment the inventory changes or the floor does. The per-drop 2s dedupe
// above is the right shape for a CONTESTED pile — the answer to "who got it"
// arrives and settles the question. It is the wrong shape for a full bag,
// because retrying cannot change the answer: 185 refusals in a week from two
// players, each one a transaction on the server and a toast on the screen,
// every two seconds, for as long as they stood on the loot.
let _worldDropBagFull = false;
let camera = { x: 0, y: 0 };
let dungeonLvl = 1;
let frameCount = 0;
let activeTab = 0;
// Нажатые клавиши, по e.code — по ФИЗИЧЕСКОЙ клавише, а не по букве, которую
// она печатает. Раньше здесь лежал e.key, и с кириллической раскладкой WASD
// не работал вовсе: W печатает «ц», A — «ф», и ни одна проверка на 'a'/'d' не
// срабатывала. Клавиша под пальцем от раскладки не зависит — и код, который
// её называет, тоже не должен.
let keys = {};
let joy = { active: false, id: null, sx: 0, sy: 0, dx: 0, dy: 0 };
let swingAngle = 0, swingTimer = 0;
let transTimer = 0;

// Multiplayer state
let socket = null;
let otherPlayers = new Map();   // socketId → { x, y, type, facing, hp, maxHp, username }
// socketId → equipped pet id, kept OUTSIDE otherPlayers on purpose: that map
// is rebuilt from scratch on gameStart, which would drop pet ids the server
// only sends on join and on change. Fed by the 'playerPets'/'playerPet'
// events (js/network.js).
let otherPets = new Map();

// ── «Оптимизация» (Профиль → Звук) ──────────────────────────────────────────
// On a crowded floor (Кровавая Башня, an event boss, guild war) drawing every
// other player's sprite, HP bar and name tag costs more of a frame than
// everything else combined, and a player fighting one target has no use for
// seeing the other forty. This caps how many get drawn to the nearest few —
// the server still sends the full roster, only rendering is cut.
//
// In localStorage, not on the server: same reasoning as joyAlpha below —
// it's a property of THIS SCREEN (an old phone needs it, a desktop doesn't),
// and syncing it across devices would be the wrong thing to sync.
const PERF_MODE_MAX_PLAYERS = 5;
let _perfMode = null;
function perfModeOn() {
  if (_perfMode === null) {
    let v;
    try { v = localStorage.getItem('liberty.perfMode'); } catch (e) { v = null; }
    _perfMode = v === '1';
  }
  return _perfMode;
}
function setPerfMode(v) {
  _perfMode = !!v;
  try { localStorage.setItem('liberty.perfMode', _perfMode ? '1' : '0'); } catch (e) { /* приватный режим */ }
}

// Качество графики (Профиль → Звук → «Качество графики»): свойство экрана,
// как perfMode выше. 'low' — мир в 1×, для слабых телефонов; 'mid' — как было
// всегда (мир до 1.5×, HUD до 1.5× на телефоне и 2× на ПК); 'high' — плотность
// экрана целиком, до 3× — чётче спрайты, текст и края, но больше работы GPU.
let _gfxQ = null;
function gfxQuality() {
  if (_gfxQ === null) {
    let v;
    try { v = localStorage.getItem('liberty.gfxQ'); } catch (e) { v = null; }
    _gfxQ = (v === 'low' || v === 'high') ? v : 'mid';
  }
  return _gfxQ;
}
function setGfxQuality(v) {
  _gfxQ = (v === 'low' || v === 'high') ? v : 'mid';
  try { localStorage.setItem('liberty.gfxQ', _gfxQ); } catch (e) { /* приватный режим */ }
}
// Разрешение мира (WebGL) и HUD-холста для текущего качества.
function gfxWorldRes(mobile) {
  const d = window.devicePixelRatio || 1, q = gfxQuality();
  if (q === 'low') return 1;
  if (q === 'high') return Math.min(d, 3);
  return Math.min(d, 1.5);
}
function gfxHudDpr(mobile) {
  const d = window.devicePixelRatio || 1, q = gfxQuality();
  if (q === 'low') return Math.min(d, 1.5);
  if (q === 'high') return Math.min(d, 3);
  return Math.min(d, mobile ? 1.5 : 2);
}

// Which other players get drawn this frame — null means "everyone" (mode
// off, or already at/under the cap), which both callers below treat as "no
// filter". Kept as one function so the sprite pass (pixi-world.js
// _updateOtherPlayers) and the name-tag overlay (game.js
// _drawOtherPlayerNamesOnUI) always agree on who's visible — otherwise a
// name would float over a sprite that got skipped, or vice versa.
function visibleOtherPlayerIds() {
  if (!perfModeOn() || otherPlayers.size <= PERF_MODE_MAX_PLAYERS) return null;
  const px = player ? player.x : 0, py = player ? player.y : 0;
  const ranked = [];
  otherPlayers.forEach((op, id) => {
    if (op.x == null) return;
    const dx = op.x - px, dy = op.y - py;
    ranked.push([dx * dx + dy * dy, id]);
  });
  ranked.sort((a, b) => a[0] - b[0]);
  const ids = new Set();
  for (let i = 0; i < Math.min(PERF_MODE_MAX_PLAYERS, ranked.length); i++) ids.add(ranked[i][1]);
  return ids;
}

// Same idea as visibleOtherPlayerIds() above, for enemies. Кровавая Башня
// packs up to 120 monsters into one corridor (RACE10_MOB_SPACING, server/
// game/dungeon.js) — far more than any hub ever puts within a player's own
// AOI — and until now "Оптимизация" gave a slow device no relief there at
// all: it only ever capped OTHER PLAYERS' sprites, never enemies, so a
// crowded corridor or a boss pull cost just as much with the setting on as
// off. Bosses are excluded from the cap (and from the ranking below) the
// same way the server already treats them as always-visible
// (_collectEnemiesFor, server/game/Room.js) — there's only ever one or two,
// and losing sight of it is worse than the frames it costs.
//
// serverEnemies itself is untouched: barrier checks (_raceLaneTierAlive,
// js/game.js) and combat need the full authoritative list regardless of what
// gets drawn. null means "everyone" (mode off, or already at/under the cap),
// same no-filter convention _updateEnemies (pixi-world.js) already follows
// for its on-screen check.
const PERF_MODE_MAX_ENEMIES = 20;
function visibleEnemyIds() {
  if (!perfModeOn() || serverEnemies.length <= PERF_MODE_MAX_ENEMIES) return null;
  const px = player ? player.x : 0, py = player ? player.y : 0;
  const ranked = [];
  for (let i = 0; i < serverEnemies.length; i++) {
    const e = serverEnemies[i];
    if (e.isBoss) continue;
    const dx = e.x - px, dy = e.y - py;
    ranked.push([dx * dx + dy * dy, e.id]);
  }
  ranked.sort((a, b) => a[0] - b[0]);
  const ids = new Set();
  for (let i = 0; i < Math.min(PERF_MODE_MAX_ENEMIES, ranked.length); i++) ids.add(ranked[i][1]);
  return ids;
}

let serverEnemies = [];     // authoritative enemy list (server-driven, near the player only)
// Flat Int16 [tileX, tileY, ...] of every alive non-boss enemy in the world,
// for the КАРТА panel — which draws a whole arm, well past the radius
// serverEnemies now covers. Pushed at 1Hz and only while that panel is open
// (see 'mapView'/'mapBlips', js/network.js). null = nothing received yet.
let _mapBlips = null;
let serverEnemiesMap = new Map(); // id → enemy for O(1) lookup
let netUsername = null;

// NPCs in current floor
let npcs = [];
let nearNpc = null;

// Skill state
let skillFlash = null; // { key, timer }
let barrierTimer = 0;
let battleCryTimer = 0;
let dodgeTimer = 0;
let atkSpeedTimer = 0;
let faithShieldTimer = 0;
let butterfliesDefTimer = 0; // «Бабочки» (adv warlock Q) — +30% DEF, BUTTERFLIES_DEF_SEC
let invisTimer = 0;
let guardTimer = 0;      // Танк (lev) E — +80% DEF buff
let vampirismTimer = 0;  // Рыцарь Смерти (deathknight) Q — % lifesteal buff
// VAMPIRISM_PCT и ADV_VAMPIRISM_PCT переехали в shared/definitions.js: возврат
// здоровья считается от НАНЕСЁННОГО урона, а урон применяет сервер, и держать
// проценты там, куда сервер не смотрит, — это ровно то, из-за чего лечение
// откатывалось. Файл идёт в бандле раньше этого, так что имена здесь видны.

// ── Advanced skills ("вторая профессия") ────────────────────────────────
// Extra buff timers not covered by the base-skill ones above — several
// advanced skills reuse the same slot as their base but at a different
// magnitude/mechanic (bigger %, longer/shorter duration, or an outright new
// effect), so they can't just share the existing timer. See recompute() and
// useSkill() (js/player.js) for how each is actually applied.
let advDkQAtkTimer = 0;      // DK Q adv "Истощение" — +20% atk, 10s (alongside vampirismTimer's own bigger heal %)
let critDmgBuffTimer = 0;    // DK W adv "Жадность" — +5% crit power, 20 min
let madnessTimer = 0;        // DK E adv "Безумие" — +25% atk + basic attacks splash AOE, 5s
let critChanceBuffTimer = 0; // Ranger E adv "Баф Крит" — +5% crit chance, 20 min
let levShieldAtkTimer = 0;   // Lev E adv "Щит" — +10% atk, 10s (alongside guardTimer's own unchanged def)
let butterfliesTimer = 0;    // Warlock Q adv "Бабочки" — periodic self-heal, 10s
let _butterfliesTickAcc = 0; // 1s tick accumulator for the above
let rfRegenTimer = 0;        // Rune Fighter E base "Регенерация" — periodic self-heal, 10s (icon only — server ticks the heal, Room._regenTick)
let pulseTimer = 0;          // Rune Fighter R adv "Пульс" — +30% maxHP, 10 min
let pierceTimer = 0;         // Assassin E base "Пронзание" — +50% crit chance, 5s
let killerTimer = 0;         // Assassin E adv "Убийца" — +50% crit chance + 50% crit power, 5s
let sprintTimer = 0;         // Assassin R base "Бегство" — ×2 run speed, 5s

// ── навык питомца ───────────────────────────────────────────────────────────
// Его никто не нажимает: питомец применяет навык сам раз в 30 секунд, а
// сервер присылает 'petSkill' (см. Room._petSkillTick). Таймер здесь нужен
// ровно для двух вещей — значок среди бафов и та же прибавка в панели, по
// которой сервер уже считает бой. petSkillId помнит, ЧЕЙ это навык: иконка и
// множители берутся из PET_SKILLS по нему, а не угадываются по надетому
// питомцу (его можно снять, пока баф ещё идёт).
let petSkillTimer = 0;
let petSkillId = null;
// Когда питомец применит навык в следующий раз (метка времени, не остаток).
// Остаток пересчитывается на кадре — так кружок в углу переживает и паузу
// приложения, и любой пропущенный кадр, чего накопитель не пережил бы.
// 0 — «фаза неизвестна»: до первого 'petSkillCd'/'petSkill' с сервера.
let petSkillNextAt = 0;

// Target & PK mode
let targetId = null;
let targetIsPlayer = false;
let pvpMode = false;
// Карма за ПК в локациях (server/karma.js): > 0 — ПК не выключить,
// телепорты закрыты. Приходит событием karmaSync.
let playerKarma = 0;
// Когда ПК снова можно выключить (мс). Включил — PVP_OFF_COOLDOWN_MS держится.
let pvpOffAt = 0;
// Войны кланов (server/db/repos/clanwars.js): список для окна клана и имена
// кланов-врагов (в нижнем регистре) — над их игроками красные мечи.
let clanWarData = { ready: false, wars: [], enemies: [], myClanId: null };
let clanWarEnemies = new Set();
// Игрок из клана, с которым идёт война: его можно бить и без ПК.
function isWarEnemy(op) {
  return !!(op && op.clanName && clanWarEnemies.size && clanWarEnemies.has(String(op.clanName).toLowerCase()));
}
function isWarEnemyId(id) { return typeof otherPlayers !== 'undefined' && isWarEnemy(otherPlayers.get(id)); }
// True only when the attack button was actually pressed on the current
// target — tapping/cycling a target to look at it must not by itself make
// the character run at it.
let _chaseArmed = false;

// Per-corridor boss status, keyed by arm name: { left: {alive,respawnAt}, ... }
let bossStatus = {};

// Party — array of { id, name } for all OTHER members
let partyMembers = [];

// Incoming invite popup { fromId, fromName, timer }
let partyInvitePending = null;

// Attack mode — manual by default; player switches to auto explicitly
let autoAttackMode = false;

// Clan state (null = not in a clan)
let clanData = null;
// Хранилище клана — pushed by the server on every change (see 'clanStorage',
// js/network.js). null = not fetched yet, or not in a clan. Everything in it
// is server-owned; nothing here is computed locally.
let _clanStorage = null;
// Активность клана — кто сколько Осколков задонатил, pushed by the server on
// every deposit (see 'clanActivity', js/network.js). null = not fetched yet,
// or not in a clan.
let _clanActivity = null;

// 3v3 arena. _a3Team is 'A' or 'B' while in a match, and _a3Mates holds the
// socket ids of everyone in it by side, so nameplates can colour allies and
// opponents differently — the server already refuses friendly fire, this is
// just so players can tell who is who.
// attemptsLeft is only refreshed by an explicit sync (opening the panel, a
// registration, a match ending) — the frequent queue-count pushes leave it
// alone, so it starts as null meaning "not known yet" rather than 0.
let _a3State = { phase: 'idle', nextAt: 0, queued: 0, needed: 4, max: 20, gatherAt: 0, liveCount: 0, live: false, minLevel: 15, reward: 10, attemptsLeft: null, maxAttempts: 3 };
let _a3Registered = false;
let _a3InMatch = false;
let _a3Team = null;
let _a3Mates = { A: [], B: [] };
// Wall-clock time the current round ends, or 0 outside a live fight — drives
// the on-screen match countdown (see showArena3Timer, js/ui.js).
let _a3RoundEndAt = 0;
// While set and still in the future, this client is standing in the arena
// waiting out the pre-fight countdown: movement and attacks are blocked here
// as well as on the server. Общая для арены 3×3, турнира и Кровавой Башни
// (имя осталось от удалённой «Битвы на смерть»).
let _dbFightAt = 0;

// Турнир (32-player double elimination) — see js/network.js's
// _initTournamentHandlers and server/game/tournament.js. round/totalRounds
// let the panel show "Раунд N из 10"; opponent is just a name for display,
// the server is the only one deciding who can actually hit whom.
// bracket: real per-round matchups once the tournament is live — see
// server/game/tournament.js's _tr.bracketHistory and the "Сетка" tab
// (_tournamentBracketBodyHTML, js/ui.js). Empty before a tournament starts.
let _trState = { phase: 'idle', nextAt: 0, registered: 0, needed: 32, live: false, minLevel: 15, round: 0, totalRounds: 10, bracket: [], gapEndAt: 0 };
let _trRegistered = false;
let _trInMatch = false;
// True from a successful registration all the way through to elimination or
// the tournament ending for this player — covers the gap between rounds
// (see server/game/tournament.js's file header) when _trInMatch is false but
// this player is still very much in the bracket, just waiting to be deployed
// for the next one.
let _trAlive = false;
let _trOpponent = null;
// Reuses the same freeze/round-timer overlay arena3 does (_dbFightAt,
// showDeathBattleFreeze/showArena3Timer, js/ui.js) rather than a third copy
// of the same countdown UI — see _initTournamentHandlers.
let _trRoundEndAt = 0;

// 10-player corridor race (Забег) — queue-driven like the 3v3 arena, but a
// free-for-all against one shared boss instead of a team match: everyone who
// makes it to the boss room fights the SAME boss, and whoever dealt it the
// most cumulative damage wins. myDamage is this client's own running total,
// pushed by the server (see js/network.js's race10Score handler) so the HUD
// can show it live.
let _race10State = { phase: 'idle', nextAt: 0, startAt: 0, queued: 0, needed: 10, live: false, minLevel: 10, reward: 10, winReward: 30, attemptsLeft: null, maxAttempts: 1 };
let _race10Registered = false;
let _race10InMatch = false;
let _race10Lane = null;
let _race10MyDamage = 0;
// Портал к боссу в Кровавой Башне — сервер сообщает его, только когда игрок
// сам зашёл в нужную комнату (race10Portal, js/network.js). Иначе null.
let _race10Portal = null;

// Война гильдий (Guild War) — daily 22:00-22:15 MSK zone with four towers;
// the killing blow takes a tower for your clan, and the clan holding all four
// for 5 minutes wins the castle (server/game/guildwar.js). `towers` and
// `holdUntil` drive the in-zone panel (updateGuildWarHpBar, js/ui.js).
// Pushed by js/network.js's guildWarState handler and by gameStart.
//
// No towerHp field here, though the server sends one: the tower is an
// ordinary enemy in the world snapshot, so updateGuildWarHpBar (js/ui.js)
// reads each tower's hp straight off serverEnemies (eid 'guildwar_tower')
// — live, every tick. A towerHp: 300000 default used to
// sit in this initializer with nothing reading it, and the only thing it
// could do was invite someone to point the bar at a number that moves only
// when a whole guildWarState packet happens to arrive.
let _gwState = { phase: 'closed', nextAt: 0, sides: {}, ownerClanId: null, ownerClanName: null, ownerClanIcon: null, capturedAt: 0, towers: [], holdClanName: null, holdUntil: 0 };

// Страх (Fear) — on-demand, solo wave-survival instance: no registration
// queue and no scheduled window, unlike the arena/race above — entering IS
// starting (see js/network.js's netFearEnter/fearStarted). wave/maxWave
// track progress through the current run, pushed by fearWave/fearStarted.
let _fearState = { attemptsLeft: null, maxAttempts: 2, maxWave: 59, minLevel: 10 };
// Wall-clock time the SERVER last placed this player explicitly — every
// instanced deploy and every return home goes through _teleportTo (js/game.js),
// which stamps this. Read by _applyGameStart (js/network.js) to tell a
// gameStart that is still describing where the player WAS from one that is
// current.
//
// It exists because gameStart is not always applied when it arrives: on the
// first visit to a floor its handler defers behind the world-map HTTP fetch.
// The Bloody Tower made that visible — the join that builds gameStart happens
// before raceDeploy assigns a lane, so gameStart said "boss room" (that floor's
// default spawn), race10Started said "your corridor" moments later, and the
// deferred gameStart landed last and put every entrant on the boss.
let _serverPlacedAt = 0;

let _fearInRun = false;
let _fearWave = 0;

// Логово боссов — Fear's hall with one chosen boss in it (js/network.js's
// _initBossLairHandlers). killsLeft is null until the server has said.
let _bossLairState = { levels: [10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75], minLevel: 10, maxKills: 1, killsLeft: null, maxKilled: 0 };
let _bossLairInRun = false;
let _bossLairLevel = 0;     // the boss being fought, 0 when not in a run
let _bossLairUp = false;    // false during the entry countdown
let _bossLairPick = 0;      // the boss card the Events page has open, 0 — the ladder

// Сотрудничество (Coop) — 2-player-only instance entered through a
// leader-run group rather than solo/random matchmaking (see js/network.js's
// netCoopGroup*/coopStarted). stageNo/maxStage track progress through the
// current run, pushed by coopStage/coopStarted. _coopGroup mirrors the
// server's coopGroupState: null while idle, otherwise
// { isLeader, leaderId, leaderName, memberId, memberName }. _coopOpenGroups
// is the joinable lobby list (coopGroupList) — groups still missing a
// member, from every player, not just this one.
let _coopState = { attemptsLeft: null, maxAttempts: 1, maxStage: 8, minLevel: 10 };
let _coopInRun = false;
let _coopStageNo = 0;
let _coopGroup = null;
let _coopOpenGroups = [];

// Элитная фарм-зона — a FARM2_PARTY_SIZE-only instance entered through a
// leader-run group, same shape as Coop's above (see js/network.js's
// netFarm2Group*/farm2Started). No stages — this is a free-roam farm zone,
// not a wave/boss run — so there is only inRun and the daily minutes cap.
// _farm2Group mirrors the server's farm2GroupState: null while idle,
// otherwise { isLeader, leaderId, leaderName, members, maxMembers }.
// _farm2OpenGroups is the joinable lobby list (farm2GroupList) — groups
// still short a member, from every player, not just this one.
let _farm2State = { entryLevel: 30, partySize: 3, dailyMinutes: 120, minutesLeft: null };
let _farm2InRun = false;
let _farm2Group = null;
let _farm2OpenGroups = [];
// Подземелье опыта (server/game/xpdungeon.js): то же лобби, что у Элитной
// зоны, группа из 5; в забеге — до какого момента (endsAt, часы сервера).
let _xpdState = { entryLevel: 45, partySize: 5, durationS: 600, xpPerKill: 5000, mobLevel: 45, mobs: 100, respawnS: 4, maxAttempts: 1, attemptsLeft: null };
let _xpdInRun = false;
let _xpdEndsAt = 0;
let _xpdSkew = 0;
let _xpdGroup = null;
let _xpdOpenGroups = [];
// Зеркальный зал (server/game/mirror.js) — mirrorState/mirrorRound/…
let _mirState = { entryLevel: 40, partySize: 5, maxAttempts: 2, attemptsLeft: null, timeLimitS: 360, rounds: [] };
let _mirGroup = null;
let _mirOpenGroups = [];
let _mirInRun = false;
let _mirRound = 0;
let _mirMaxRound = 3;
let _mirEndsAt = 0;
let _mirSkew = 0;
let _mirFighting = false;

// Сезон 3 — points race with a fixed end date. Everything here is pushed by
// the server (points are server-owned, see the seasonSync handler in
// server/handlers2/progression.js); nothing is computed locally. The point
// VALUES below are just a reasonable default for the first paint before
// seasonState arrives — the server's own numbers (shared/definitions.js)
// always win.
//
// The rating threshold is NOT mirrored here on purpose — it's read as
// _seasonRating.minPoints by _seasonRatingHTML (js/ui.js), a different
// payload that arrives on its own, so a second copy here would just be a
// number nobody consults.
let _seasonState = { endAt: 0, active: false, points: 0, prizes: [],
                     enhancePoints: 3,
                     advBookPoints: 300,
                     burn: { common: 1, uncommon: 5 }, bookBurnPoints: 60,
                     ref: { points: 200, level: 20 },
                     empowerPoints: 500, shopPointsPerGram: 100,
                     marketBuyPointsPerGram: 50, marketSellPointsPerGram: 10,
                     tournamentWinPoints: 2,
                     farm:  { target: 5000, points: 10, progress: 0 },
                     farm2: { target: 5000, points: 15, progress: 0 } };
let _seasonRating = null;   // null = not fetched yet
let _seasonWinners = null;  // "Итоги" screen data — null = not fetched yet
// Whether THIS account owns the season ticket (server-authoritative — set
// from authOk on login, and again the moment a purchase confirms; see
// onGramShopResult, js/ui.js). Drives its chip in the buff strip
// (drawBuffStrip) and its "already owned" state in the GRAM shop card.
let _seasonTicketActive = false;
// Есть ли что забрать по кнопке «Билет» (seasonBonusState, js/network.js).
let _seasonBonusAvail = false;
// Есть ли что забрать по кнопке «Награда» — награда за технические работы
// (techBonusState, js/network.js; TECH_BONUS).
let _techBonusAvail = false;
