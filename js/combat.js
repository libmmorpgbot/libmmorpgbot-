function tileAt(wx, wy) {
  const tx = Math.floor(wx / TILE), ty = Math.floor(wy / TILE);
  if (tx < 0 || ty < 0 || tx >= dungeon.w || ty >= dungeon.h) return WALL;
  return dungeon.grid[ty][tx];
}
function isWall(wx, wy) { return tileAt(wx, wy) === WALL; }

function canMoveX(ent, dx, r) {
  const nx = ent.x + dx;
  if (!dungeon || nx - r < 0 || nx + r > dungeon.w * TILE) return false;
  const hr = r * 0.82;
  return !isWall(nx + (dx > 0 ? r : -r), ent.y - hr) &&
         !isWall(nx + (dx > 0 ? r : -r), ent.y + hr);
}
function canMoveY(ent, dy, r) {
  const ny = ent.y + dy;
  if (!dungeon || ny - r < 0 || ny + r > dungeon.h * TILE) return false;
  const hr = r * 0.82;
  return !isWall(ent.x - hr, ny + (dy > 0 ? r : -r)) &&
         !isWall(ent.x + hr, ny + (dy > 0 ? r : -r));
}

function hasLOS(x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1) return true;
  const steps = Math.ceil(len / (TILE * 0.45));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (isWall(x1 + dx * t, y1 + dy * t)) return false;
  }
  return true;
}

function faceTowards(tx, ty) {
  const dx = tx - player.x, dy = ty - player.y;
  player.facing = facing8FromDelta(dx, dy, player.facing);
}

// Inverse of facing8FromDelta — a unit vector for the character's current
// facing. Used to aim a dash/jump at the direction the player is actually
// looking when there's no joystick input and no nearby target to aim at
// instead (those skills used to fall back to a fixed direction, or to a
// zero vector that meant standing still and pressing the button did nothing).
function _facingVec() {
  const idx = Math.max(0, FACING8_DIRS.indexOf(player.facing));
  const angle = idx * 45 * Math.PI / 180;
  return { dx: Math.cos(angle), dy: Math.sin(angle) };
}

function fireProj(tx, ty, enemyId, pvpTargetId) {
  const d = player.charDef, len = Math.hypot(tx - player.x, ty - player.y);
  if (len < 1) return null;
  const vx = (tx - player.x) / len * 360;
  const vy = (ty - player.y) / len * 360;
  const ang = Math.atan2(vy, vx);
  const isArcher = player.type === 'ranger';
  const proj = { x: player.x, y: player.y, vx, vy,
    color: d.projColor, dmg: player.atk, life: 1.8, size: isArcher ? 5 : 7,
    isPlayer: true, projType: isArcher ? 'arrow' : 'ball', angle: ang,
    enemyId: enemyId || null, pvpTargetId: pvpTargetId || null };
  projs.push(proj);
  netSpawnProj({ x: proj.x, y: proj.y, vx, vy, color: d.projColor,
    size: proj.size, projType: proj.projType, angle: ang, life: 1.8 });
  return proj;
}

function pickup(drop) {
  if (drop.type === 'gold') {
    // Currently unreachable: nothing pushes into `drops` any more, because
    // kill gold comes straight down the server's enemyKilled event instead of
    // being dropped on the floor to walk over. This branch is what USED to
    // apply the ×2 gold potion, and it going dead is exactly why that potion
    // stopped working — so it now defers to gainGold like every other reward
    // path, and can't drift out of sync again if ground gold ever returns.
    const amount = gainGold(drop.amount);
    dmgNum(drop.x, drop.y - 12, '+' + amount + '💰', '#e6ac19');
    return;
  }
  const it = drop.item;
  if (it.slot === 'use') {
    if (it.hp) { player.hp = Math.min(player.maxHp, player.hp + it.hp); dmgNum(player.x, player.y - 26, '+' + it.hp + '♥', '#98e456'); }
    return;
  }
  if (addToInventory(it)) {
    dmgNum(drop.x, drop.y - 12, it.name, RARITY_COLOR[it.rarity] || '#c4a276');
    netSaveProgress();
  }
}

// The mob-kill loot roll itself now lives server-side (_rollMobLoot,
// server/index.js) — it used to be entirely computed here (recipe/equipment/
// key/stone/book drops), reaching the server only via the next saveProgress
// blob, which is exactly the "items appearing out of nowhere" hole that
// closed. js/network.js's enemyKilled handler now just displays whatever the
// server's already-granted 'items' array says landed. The formulas this used
// to run are preserved server-side for anyone diffing behaviour; the drop
// preview in js/ui.js's _monsterDropBodyHtml (bestiary) still re-derives the
// same odds independently for display and is unaffected by this.

// ═════════════════════════════════════════════════════════════════════════════
//  РЕЗУЛЬТАТ УДАРА НА ЭКРАНЕ
// ═════════════════════════════════════════════════════════════════════════════
// Урон, смерть и награду решает сервер, и только он. Этот блок решает
// другое: КОГДА игрок их видит. Три правила.
//
// 1. Стрела. Удар уходит на сервер в момент выстрела, а не когда стрела
//    долетела (раньше было так: полёт ~0.5 с, потом ещё круг до сервера и
//    обратно — монстр «не умирал», хотя стрела уже попала). Ответ сервера
//    теперь обычно приходит раньше, чем стрела долетает, поэтому он
//    придерживается и показывается в миг попадания.
//
// 2. Предсказание. Если удар гарантированно добивает (оценка урона снизу,
//    выученная по своим прошлым ударам по этому виду монстров), смерть
//    показывается сразу, не дожидаясь сервера. Сервер подтверждает её
//    пакетом enemyKilled; если вместо этого пришло «жив» (enemyHurt с hp > 0)
//    или не пришло ничего (удар отклонён), монстр возвращается.
//
// 3. Награда (killReward) приходит отдельным пакетом после транзакции на
//    сервере; если смерть ещё придерживается у стрелы, награда ждёт вместе
//    с ней — иначе «+золото» всплыло бы над живым монстром.

// Обработчики сокета (js/network.js) регистрируют сюда функции, которые
// применяют результат: { hurt, kill, reward }.
let _combatApply = null;

// enemyId → свои стрелы к нему, ещё в полёте, в порядке выстрела. У каждой
// _res — результаты, приписанные к ней и ждущие её попадания.
const _arrowQ = new Map();

function _combatApplyNow(kind, d) {
  const fn = _combatApply && _combatApply[kind];
  if (fn) fn(d);
}

// ── страховка: стрела не держит результат дольше ARROW_HOLD_MAX_MS ─────────
// Удержание полагалось на то, что каждая стрела рано или поздно приземлится
// через combatArrowLanded. Одна ветка этого не делала — стрела, задевшая по
// пути игрока в PvP, удалялась молча, — и всё, что сервер присылал про этого
// монстра, копилось у стрелы, которой больше нет: урон не показывался,
// полоска hp замирала, смерть не наступала. Id спавна постоянный, поэтому
// монстр оставался «неубиваемым» до перезахода.
//
// Ветку починили (game.js), но держится теперь не на ней: стрела старше
// ARROW_HOLD_MAX_MS приземляется принудительно — по таймеру (combatTick) и
// перед каждым новым результатом по этому монстру (combatResult). Полёт до
// цели в пределах дальности атаки — до ~0.8 с; дольше держать нечего.
const ARROW_HOLD_MAX_MS = 900;
function _flushStaleArrows(id) {
  const q = _arrowQ.get(id);
  if (!q) return;
  const old = performance.now() - ARROW_HOLD_MAX_MS;
  for (const p of q.slice()) if (!(p._firedAt > old)) combatArrowLanded(p, false);
}

// Точка входа для enemyHurt / enemyKilled / killReward.
function combatResult(kind, d) {
  _flushStaleArrows(d.id);
  const q = _arrowQ.get(d.id);
  if (q && q.length) {
    // После смерти всё про этого монстра — к стреле со смертью. Награда без
    // придержанной смерти не ждёт ничего. Остальное: ответы сервера приходят
    // в порядке ударов, так что первая стрела без результата — та, чей это
    // ответ; если все уже с результатом (удар навыка между выстрелами), — к
    // последней.
    const k = q.find(p => p._hasKill);
    const host = k || (kind === 'reward' ? null
      : (q.find(p => p._res.length === 0) || q[q.length - 1]));
    if (host) {
      host._res.push([kind, d]);
      if (kind === 'kill') host._hasKill = true;
      const e = serverEnemiesMap.get(d.id);
      if (e) e._hpHeld = true;   // не давать gameState опустить полоску раньше стрелы
      return;
    }
  }
  _combatApplyNow(kind, d);
}

// Своя стрела выпущена, удар по enemyId уже отправлен.
function combatArrowFired(proj) {
  if (!proj || !proj.enemyId) return;
  proj._firedAt = performance.now();
  proj._res = [];
  proj._hasKill = false;
  let q = _arrowQ.get(proj.enemyId);
  if (!q) { q = []; _arrowQ.set(proj.enemyId, q); }
  q.push(proj);
}

// Стрела закончила полёт: попала (hit) или исчезла (стена, время жизни).
// Всё, что ждало её, применяется сейчас. Попавшая стрела без ответа
// сервера — повод для предсказания.
function combatArrowLanded(proj, hit) {
  if (!proj || !proj._res) return;
  // Удар этой стрелы уже ушёл на сервер при выстреле. Стрела, чей ответ
  // показан досрочно (_flushStaleArrows), продолжает лететь, и при попадании
  // game.js видел у неё пустой _res и слал netAttack ВТОРОЙ раз.
  proj._sent = true;
  const id = proj.enemyId;
  const q = _arrowQ.get(id);
  if (q) {
    const i = q.indexOf(proj);
    if (i >= 0) q.splice(i, 1);
    if (!q.length) _arrowQ.delete(id);
  }
  const res = proj._res;
  proj._res = null;
  if (!_arrowQ.has(id) || !_arrowQ.get(id).some(p => p._res && p._res.length)) {
    const e = serverEnemiesMap.get(id);
    if (e) e._hpHeld = false;
  }
  for (const [kind, d] of res) _combatApplyNow(kind, d);
  if (hit && !res.length) combatPredictKill(id);
}

// ── чему учиться: сколько мы на самом деле бьём ─────────────────────────────
// Урон сервера: max(1, атака − защита + случайное от −3 до +3), потом крит.
// Защиту монстра (с учётом элиток, бездны, подземелий) клиент точно не
// знает — поэтому не считает её, а учится: по каждому своему обычному
// некритическому удару по виду монстра запоминается, сколько вышло. Самый
// слабый возможный удар — увиденный минус 6 (разброс ±3). Образцы
// забываются, когда меняется своя атака, и через 30 секунд.
const _dmgSeen = new Map();        // вид монстра (_kindOf) → { min, atk, at }
// Вид — не просто eid: у элитных и усиленных вариантов (бездна, подземелья,
// сезонные зоны) eid бывает тот же, а защита выше. По одному eid оценка с
// обычного монстра переносилась на элитного, предсказание каждый удар
// показывало смерть, сервер её откатывал — монстр «умирал и воскресал».
// maxHp у вариантов разный, он и разводит их.
function _kindOf(e) { return e ? `${e.eid}|${e.maxHp || 0}|${e.elite ? 1 : 0}` : null; }
const _sentAt = new Map();         // enemyId → { basic, other } — когда что отправлено
const DMG_SAMPLE_TTL_MS = 30000;
const PRED_ROLLBACK_MS = 1200;     // столько ждём подтверждения смерти

// Что ушло на сервер. Навык и «Безумие» бьют иначе, чем обычный удар, —
// их ответы учить нельзя, поэтому их время запоминается отдельно.
function combatNoteSent(enemyId, kind) {
  let r = _sentAt.get(enemyId);
  if (!r) { r = { basic: -Infinity, other: -Infinity }; _sentAt.set(enemyId, r); }
  r[kind === 'basic' ? 'basic' : 'other'] = performance.now();
  if (_sentAt.size > 256) {           // не копить по всем монстрам за сессию
    const old = performance.now() - 5000;
    for (const [k, v] of _sentAt) if (v.basic < old && v.other < old) _sentAt.delete(k);
  }
}

function combatSampleDmg(enemyId, eid, dmg, isCrit) {
  const kind = _kindOf(serverEnemiesMap.get(enemyId));
  if (isCrit || !eid || !kind || !(dmg > 1) || !player) return;
  const r = _sentAt.get(enemyId);
  const now = performance.now();
  // Только ответ на обычный удар: недавно был обычный, и не было ничего другого.
  if (!r || now - r.basic > 1500 || now - r.other < 1500) return;
  const atk = player.atk || 0;
  const s = _dmgSeen.get(kind);
  if (!s || s.atk !== atk || now - s.at > DMG_SAMPLE_TTL_MS) {
    _dmgSeen.set(kind, { min: dmg, atk, at: now });
  } else {
    s.min = Math.min(s.min, dmg);
    s.at = now;
  }
}

// Самый слабый урон, который наш обычный удар гарантированно нанесёт этому
// монстру, или 0, если данных нет.
function _guaranteedDmg(e) {
  if (!e || !player) return 0;
  const s = _dmgSeen.get(_kindOf(e));
  if (!s || s.atk !== (player.atk || 0) || performance.now() - s.at > DMG_SAMPLE_TTL_MS) return 0;
  return Math.max(0, s.min - 6);
}

// ── предсказанная смерть ────────────────────────────────────────────────────
const _predKills = new Map();      // enemyId → { e, hp, at }
const _noPredUntil = new Map();    // eid → до какого времени не предсказывать (после отката)
const NO_PRED_AFTER_MISS_MS = 60000;

// Показать смерть сейчас, если наш удар по enemyId её гарантирует.
function combatPredictKill(enemyId) {
  const e = serverEnemiesMap.get(enemyId);
  if (!e || !(e.hp > 0) || e._predDead) return false;
  // Только если удар действительно ушёл: netAttack молча не шлёт его из
  // безопасной зоны и без соединения — предсказывать там нечего.
  const sent = _sentAt.get(enemyId);
  if (!sent || performance.now() - sent.basic > 1500) return false;
  // Боссы, вышки, особые цели — смерть у них событие, её не угадывают.
  if (e.isBoss || e.eid === 'guildwar_tower' || e.raceBoss) return false;
  if ((_noPredUntil.get(_kindOf(e)) || 0) > performance.now()) return false;
  const g = _guaranteedDmg(e);
  if (!(g > 0) || e.hp > g) return false;
  _predKills.set(enemyId, { e, hp: e.hp, at: performance.now() });
  e._predDead = true;
  e.hp = 0;
  e.atkAnimTimer = 0; e.hurtTimer = 0; e._moveTimer = 0;
  const dd = typeof ENEMY_SPRITE_DEF !== 'undefined' && ENEMY_SPRITE_DEF[e.eid]?.sheets?.death;
  const pmDie = typeof PM_MONSTER !== 'undefined' && PM_MONSTER[e.eid];
  e._deathTimer = pmDie ? 1.6 : dd ? dd.cols / dd.fps + 0.1 : 0.3;
  if (enemyId === targetId && !targetIsPlayer) { targetId = null; targetIsPlayer = false; }
  spawnBurst(e.x, e.y, e.color || '#f80', 8);
  if (typeof fxKill === 'function') fxKill(e.x, e.y, e.color || '#ff8a4a');
  if (typeof aeOnEnemyKilled === 'function') aeOnEnemyKilled(e.x, e.y, e, true);
  if (typeof Sound !== 'undefined') Sound.death();
  return true;
}

// Сервер подтвердил смерть. true — если она была предсказана (вспышка и
// звук уже отыграны).
function combatPredictConfirm(enemyId) {
  const p = _predKills.get(enemyId);
  if (!p) return false;
  _predKills.delete(enemyId);
  p.e._predDead = false;
  return true;
}

// Сервер сказал «жив» или промолчал — вернуть монстра.
function combatPredictRollback(enemyId, hp) {
  const p = _predKills.get(enemyId);
  if (!p) return;
  _predKills.delete(enemyId);
  const e = p.e;
  e._predDead = false;
  e.hp = hp > 0 ? hp : p.hp;
  // Оценка подвела (другой вариант монстра с тем же eid, отказ сервера) —
  // не предсказывать этот вид, пока не наберутся свежие образцы, иначе
  // монстр умирал бы и воскресал на каждом ударе.
  if (e.eid) { _dmgSeen.delete(_kindOf(e)); _noPredUntil.set(_kindOf(e), performance.now() + NO_PRED_AFTER_MISS_MS); }
  delete e._deathTimer;
  e._animKey = null; e._aeDie = 0;
  // Труп мог уже уйти из списков (game.js держит предсказанный, но на
  // случай ручной уборки) — вернуть.
  if (!serverEnemiesMap.has(enemyId)) {
    serverEnemiesMap.set(enemyId, e);
    serverEnemies.push(e);
  }
}

// Каждый кадр: неподтверждённые предсказания старше PRED_ROLLBACK_MS —
// откат (удар отклонён сервером: ответа на отклонённый удар нет).
function combatTick() {
  if (_arrowQ.size) for (const id of [..._arrowQ.keys()]) _flushStaleArrows(id);
  if (!_predKills.size) return;
  const now = performance.now();
  for (const [id, p] of _predKills) if (now - p.at > PRED_ROLLBACK_MS) combatPredictRollback(id);
}

// Держит ли экран hp этого монстра — спрашивает gameState перед тем, как
// записать hp с сервера. Флаги на монстре проверяются по самим очередям:
// флаг, за которым уже нет ни придержанного результата, ни ждущего
// предсказания, снимается здесь же — зависший флаг не может заморозить
// полоску hp навсегда.
function combatHoldsHp(e) {
  if (e._predDead && !_predKills.has(e.id)) e._predDead = false;
  if (e._hpHeld) {
    const q = _arrowQ.get(e.id);
    if (!q || !q.some(p => p._res && p._res.length)) e._hpHeld = false;
  }
  return !!(e._predDead || e._hpHeld);
}

// Мир заменён целиком (новый этаж, переподключение): монстров, к которым
// всё это относилось, больше нет. Награда — не про монстра, а про игрока,
// её применить; остальное забыть, предсказания не откатывать (списки уже
// новые).
function combatReset() {
  for (const q of _arrowQ.values()) {
    for (const p of q) {
      if (p._res) for (const [k, d] of p._res) if (k === 'reward') _combatApplyNow(k, d);
      p._res = null;
    }
  }
  _arrowQ.clear();
  _predKills.clear();
}
