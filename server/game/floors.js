const {
  generateHub, generateOpenArm, generateWinterArm, generateGuildWar, generateFarmZone, generateFarmSeason, generateFarmHighSeason, generateFarmHigh, generateWorld, generateFarmZone2, generateArena, generatePvpArena,
  generateRace10, generateFear, generateCoop, generateTournamentPit, generateTrial, generateDungeonHub, generateDungeonZone, generateThrone,
} = require('./dungeon');
const { FEAR_FLOOR_ID, TOP_SPOTS, TOP_SPOT_MULT, TILE, WALL, FLOOR, WORLD_T, SPOT_GATE_FLOORS, SPOT_GATE_SLACK, SPOT_GATE_PAD_TILES } = require('../../shared/definitions');

// Every location the player can stand in is its own floor id + its own
// generator, replacing the single generateOpenWorld() mega-grid. The hub,
// the 4 leveling arms and every special zone (Guild War, Фарм-зона, the boss
// arena/Death Battle venue, the 3v3 arena, Кровавая Башня, Страх,
// Сотрудничество, Фарм зона 2 and Элитная фарм-зона) are each their own
// floor now.
const FLOOR_IDS = {
  hub: 1, left: 2, top: 3, bottom: 4, right: 5,
  guildWar: 6, farmZone: 7, arena: 8, pvpArena: 9, race10: 10, fear: FEAR_FLOOR_ID, coop: 12,
  // Private per-run instance, same shape as fear/coop — see
  // server/index.js's _createFarm2Room. Registered here purely so
  // generateFarmZone2's geometry template exists and FLOOR_IDS.farmZone2
  // resolves; the boot-time shared Room _initFloorRooms creates for it is
  // never actually reachable — _doEnterLocation explicitly denies a direct,
  // non-force enterLocation onto this floor (see its own comment).
  farmZone2: 13,
  // Фарм зона 2 — обычный общий этаж, как farmZone: на него можно просто
  // войти с пада в хабе. Имя `farmHigh`, а не `farmZone2`, потому что то имя
  // занято Элитной зоной строкой выше — см. блок FARM_HIGH_* в
  // shared/definitions.js.
  farmHigh: 14,
  // Сезонное крыло Фарм-зоны — 8 комнат, вход только с сезонным билетом
  // (TICKET_ONLY, server/world.js). Свой этаж, потому что дверь в него должен
  // сторожить сервер, а барьеры внутри этажа здесь клиентские — разбор в
  // generateFarmSeason, server/game/dungeon.js.
  farmSeason: 15,
  // Турнир (32-player double elimination) — a private 1v1 pit per match, same
  // instanced-Room shape as fear/coop/farmZone2 below. See server/game/
  // dungeon.js's generateTournamentPit and server/game/tournament.js's
  // _createTournamentPitRoom for the bracket engine that deploys into it.
  tournament: 16,
  // "Опробовать персонажа" — a private, never-directly-standable sandbox
  // (same shape as farmZone2 above: registered here purely so this floor id
  // resolves and its geometry template exists; the shared Room booted for it
  // is never actually entered — trialEnter, server/handlers2/trial.js,
  // always builds its own private Room instead, exactly like Fear/coop do).
  trial: 17,
  // Подземелье — a new endgame teleport hall (see generateDungeonHub,
  // server/game/dungeon.js): an empty room with 7 pads, one per class, each
  // its own floor beyond it (dungeon<Class> below — generateDungeonZone).
  // Not to be confused with race10's "Кровавая Башня" above (FLOOR_IDS.
  // race10) — a different, older mode that just happens to share the
  // Russian word "Башня" in its own (unrelated) name.
  dungeon: 18,
  dungeonLev: 19, dungeonDeathknight: 20, dungeonRanger: 21, dungeonMage: 22,
  dungeonWarlock: 23, dungeonRunefighter: 24, dungeonAssassin: 25,
  // Сезонное крыло Фарм зоны 2 — то же, что farmSeason, только за Фарм зоной 2
  // (generateFarmHighSeason, server/game/dungeon.js).
  farmHighSeason: 26,
  // Мир — открытая локация со спотами и боссом (generateWorld, server/game/
  // dungeon.js). Обычный общий этаж, как farmHigh: вход с телепорта хаба.
  openWorld: 27,
  // Бездна — та же открытая карта, что у Мира, монстры 60 уровня ×2
  // (generateWorld({ abyss: true }), блок ABYSS_* в shared/definitions.js).
  abyss: 28,
  // Трон LIBERTY🗽 (generateThrone) — заменил коридор 60 уровня (right),
  // Мир (openWorld) и Бездну (abyss). Их id остаются занятыми: этажи
  // больше не создаются, но старые номера ни за кем другим не числятся.
  throne: 30,
  // Сезонная элитная фарм-зона 2 — общий этаж за сезонным билетом
  // (generateFarmZone2({ season: true }), блок FARM2_SEASON_*).
  farmEliteSeason: 29,
};

// armIdx (1-4) is the enemy-level/species-curve identity FLOOR_ENEMIES/
// ARM_OFFSETS already index by (shared/definitions.js) — kept distinct from
// the floor id so nothing there needs to change.
const FLOOR_REGISTRY = [
  { id: FLOOR_IDS.hub,      key: 'hub',      generate: () => generateHub() },
  { id: FLOOR_IDS.left,     key: 'left',     generate: () => generateOpenArm('left', 1) },
  { id: FLOOR_IDS.top,      key: 'top',      generate: () => generateOpenArm('top', 2) },
  { id: FLOOR_IDS.bottom,   key: 'bottom',   generate: () => generateWinterArm() },
  { id: FLOOR_IDS.guildWar, key: 'guildWar', generate: () => generateGuildWar() },
  { id: FLOOR_IDS.farmZone, key: 'farmZone', generate: () => generateFarmZone() },
  { id: FLOOR_IDS.arena,    key: 'arena',    generate: () => generateArena() },
  { id: FLOOR_IDS.pvpArena, key: 'pvpArena', generate: () => generatePvpArena() },
  { id: FLOOR_IDS.race10,   key: 'race10',   generate: () => generateRace10() },
  { id: FLOOR_IDS.fear,     key: 'fear',     generate: () => generateFear() },
  { id: FLOOR_IDS.coop,     key: 'coop',     generate: () => generateCoop() },
  { id: FLOOR_IDS.farmZone2, key: 'farmZone2', generate: () => generateFarmZone2() },
  { id: FLOOR_IDS.farmHigh, key: 'farmHigh', generate: () => generateFarmHigh() },
  { id: FLOOR_IDS.farmSeason, key: 'farmSeason', generate: () => generateFarmSeason() },
  { id: FLOOR_IDS.farmHighSeason, key: 'farmHighSeason', generate: () => generateFarmHighSeason() },
  { id: FLOOR_IDS.farmEliteSeason, key: 'farmEliteSeason', generate: () => generateFarmZone2({ season: true }) },
  { id: FLOOR_IDS.tournament, key: 'tournament', generate: () => generateTournamentPit() },
  { id: FLOOR_IDS.trial,     key: 'trial',     generate: () => generateTrial() },
  { id: FLOOR_IDS.throne,              key: 'throne',              generate: () => generateThrone() },
  { id: FLOOR_IDS.dungeon,             key: 'dungeon',             generate: () => generateDungeonHub() },
  { id: FLOOR_IDS.dungeonLev,          key: 'dungeonLev',          generate: () => generateDungeonZone('lev', 0) },
  { id: FLOOR_IDS.dungeonDeathknight,  key: 'dungeonDeathknight',  generate: () => generateDungeonZone('deathknight', 1) },
  { id: FLOOR_IDS.dungeonRanger,       key: 'dungeonRanger',       generate: () => generateDungeonZone('ranger', 2) },
  { id: FLOOR_IDS.dungeonMage,         key: 'dungeonMage',         generate: () => generateDungeonZone('mage', 3) },
  { id: FLOOR_IDS.dungeonWarlock,      key: 'dungeonWarlock',      generate: () => generateDungeonZone('warlock', 4) },
  { id: FLOOR_IDS.dungeonRunefighter,  key: 'dungeonRunefighter',  generate: () => generateDungeonZone('runefighter', 5) },
  { id: FLOOR_IDS.dungeonAssassin,     key: 'dungeonAssassin',     generate: () => generateDungeonZone('assassin', 6) },
];

// Оформление событий в биомах «Пепельного края» (js/ashen.js). Геометрия
// событий не меняется — только то, чем клиент рисует пол и стены.
const AE_EVENT_BIOME = {
  arena: 'lair', pvpArena: 'pit', race10: 'abyss', fear: 'lava', coop: 'forest',
  farmZone2: 'swamp', farmEliteSeason: 'grave', guildWar: 'fortress', trial: 'forest',
};
for (const f of FLOOR_REGISTRY) {
  const biome = AE_EVENT_BIOME[f.key];
  if (!biome) continue;
  const gen = f.generate;
  f.generate = () => Object.assign(gen(), { aeEvent: biome });
}

// Топ-споты (TOP_SPOTS): спот на карте получает top/topPct (подпись и
// красные огни на клиенте), его монстры — topSpot (опыт и дроп ×TOP_SPOT_MULT,
// handlers2/world.js). Монстр спота — по метке spot, а у фарм-зон, где метки
// нет, — по месту появления внутри круга спота.
function markTopSpots(map, ids) {
  const spots = (map.aeMap && map.aeMap.spots) || [];
  const tops = spots.filter(s => ids.includes(s.id) && !s.boss);
  for (const s of tops) { s.top = true; s.topPct = Math.round((TOP_SPOT_MULT - 1) * 100); }
  for (const e of (map.enemies || [])) {
    if (e.isBoss) continue;
    const x = e.spawnX ?? e.x, y = e.spawnY ?? e.y;
    if (tops.some(s => e.spot ? e.spot === s.id : (x - s.x) ** 2 + (y - s.y) ** 2 <= (s.r + TILE) ** 2)) e.topSpot = true;
  }
  return map;
}
for (const f of FLOOR_REGISTRY) {
  const ids = TOP_SPOTS[f.key];
  if (!ids) continue;
  const gen = f.generate;
  f.generate = () => markTopSpots(gen(), ids);
}

// Пороги по уровню на споты (SPOT_GATE_FLOORS): req — с какого уровня можно
// войти, gateR — радиус замка в пикселях. Боссы — без порога.
//
// Закрытый спот — «пещера»: вокруг него каменное кольцо SPOT_WALL_IN..
// SPOT_WALL_OUT клеток от края спота, проход — только там, где кольцо режет
// дорога к споту (дорогу не замуровываем). Стены — в сетке столкновений
// (grid), а не в местности (terrain): местность — ключ заранее отрисованной
// карты (LOC_BAKE), и картинка осталась бы прежней. Клиент рисует камни по
// списку aeMap.walls (индексы клеток ty * w + tx) — js/ashen.js.
const SPOT_WALL_IN = 0.7, SPOT_WALL_OUT = 2.7;
// Трон и так высечен в скале: споты — залы, к ним — коридоры. Кольцо там
// резало коридоры к соседним залам, поэтому у Трона только замок на входе.
const SPOT_WALL_FLOORS = ['left', 'top', 'bottom'];
function _decodeRle(rle, n) {
  const flat = new Uint8Array(n);
  let i = 0;
  for (const run of rle.split('.')) {
    if (!run) continue;
    const v = run.charCodeAt(0) - 48, k = parseInt(run.slice(1), 36);
    flat.fill(v, i, Math.min(n, i + k));
    i += k;
  }
  return flat;
}
function markSpotGates(map, walled) {
  const spots = (map.aeMap && map.aeMap.spots) || [];
  const gated = [];
  for (const sp of spots) {
    if (sp.boss || !sp.lvl) continue;
    const req = sp.lvl[0] - SPOT_GATE_SLACK;
    if (req <= 1) continue;
    sp.req = req;
    sp.gateR = sp.r + SPOT_GATE_PAD_TILES * TILE;
    gated.push(sp);
  }
  if (!walled || !gated.length || !map.grid || !map.aeMap.terrain) return map;
  const W = map.w, H = map.h;
  const terr = _decodeRle(map.aeMap.terrain, W * H);
  const isRoad = (tx, ty) => terr[ty * W + tx] === WORLD_T.ROAD || terr[ty * W + tx] === WORLD_T.BRIDGE;
  // Точки, которые замуровывать нельзя: вход, возврат, пады, споты целиком.
  const keep = [map.spawn, map.returnPad, map.seasonPad].filter(Boolean)
    .map(p => ({ x: (p.x - TILE / 2) / TILE, y: (p.y - TILE / 2) / TILE, r: 3 }));
  for (const sp of spots) keep.push({ x: (sp.x - TILE / 2) / TILE, y: (sp.y - TILE / 2) / TILE, r: sp.r / TILE + 0.5 });
  const kept = (tx, ty) => keep.some(k => (tx - k.x) ** 2 + (ty - k.y) ** 2 <= k.r * k.r);
  const walls = [];
  for (const sp of gated) {
    const cx = (sp.x - TILE / 2) / TILE, cy = (sp.y - TILE / 2) / TILE, r = sp.r / TILE;
    const r0 = r + SPOT_WALL_IN, r1 = r + SPOT_WALL_OUT;
    for (let ty = Math.floor(cy - r1); ty <= Math.ceil(cy + r1); ty++) for (let tx = Math.floor(cx - r1); tx <= Math.ceil(cx + r1); tx++) {
      if (tx < 1 || ty < 1 || tx >= W - 1 || ty >= H - 1) continue;
      const d = Math.hypot(tx - cx, ty - cy);
      if (d < r0 || d > r1) continue;
      if (map.grid[ty][tx] !== FLOOR || isRoad(tx, ty) || kept(tx, ty)) continue;
      map.grid[ty][tx] = WALL;
      walls.push(ty * W + tx);
    }
  }
  map.aeMap.walls = walls;
  return map;
}
for (const f of FLOOR_REGISTRY) {
  if (!SPOT_GATE_FLOORS.includes(f.key)) continue;
  const gen = f.generate;
  const walled = SPOT_WALL_FLOORS.includes(f.key);
  f.generate = () => markSpotGates(gen(), walled);
}

const _byId = new Map(FLOOR_REGISTRY.map(f => [f.id, f]));

function floorEntry(floorId) { return _byId.get(floorId); }

module.exports = { FLOOR_IDS, FLOOR_REGISTRY, floorEntry };
