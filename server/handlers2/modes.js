'use strict';
// ── PvP, and the four event modes ──────────────────────────────────────────
// Ported from server/handlers/pvpmodes.js with the bodies intact. The tuning
// in here — freeze windows, elimination order, which mode refuses which other
// mode — is the product of live play, and rewriting it would have thrown that
// away to gain nothing: none of it touched the database.
//
// What changed is the three things that did.
//
//   * A daily attempt is SPENT, transactionally, and the spend is awaited.
//     _lockDailyAttempt fired a Mongo update with `.catch(() => {})` — a
//     failed write meant a free run and no record of it.
//   * A reward is CREDITED through money.js, so it lands in the ledger with
//     everything else. The old modes wrote a session field and let the
//     debounced save carry it, which lost the prize on a disconnect.
//   * The level gate reads the room's own copy of the level rather than
//     s.lastStats, which was whatever blob the client last sent.

const plog = require('../db/repos/playerlog');
const { FLOOR_IDS } = require('../game/floors');

// ── socket ids currently between "deployed" and "charged" ──────────────────
// fearEnter awaits TWICE — attemptsLeft, then takeAttempt — and both awaits
// used to sit between the `_fear.has(socket.id)` guard at the top and the
// `_fear.set(...)` at the bottom. Two packets in the same tick therefore both
// passed the guard, both built a private Room, both deployed and both spent an
// attempt: 2 of 2 daily attempts gone for ONE playable run, because only the
// last `_fear.set` survives — the earlier Room is left abandoned with its hall
// held open by Room's own 45s grace timer (removePlayer → _fearGraceStart) on
// behalf of a run no record was ever written for.
//
// Same shape, same fix as _farm2Starting (server/game/farm2.js) — read its
// comment: a Set consulted next to the map guard and written BEFORE the first
// await, so a duplicate event has something to see while the first call is
// still in flight. A per-connection flag would do the same job here (both
// packets arrive on the one socket); it is a module-level Set keyed by socket
// id so that it reads and is maintained exactly like the _fear map it stands
// in front of, and like _farm2Starting next door.
const _fearStarting = new Set();

// ── which studied skills may crowd-control a player ────────────────────────
// pvpSkillCC accepted a stun from anybody. The server has never had a table of
// which skills actually apply one — SKILL_DMG_MULT (shared/definitions.js)
// covers DAMAGE only, and _skillMultFor returns 0 for a pure stun precisely
// because a stun deals none — so this is the one transcribed from the casts in
// js/player.js that call netPvpSkillCC:
//
//   ranger  W  advanced only  (Остриё — ×3 + 2s stun)
//   mage    Q  advanced only  (Молния — + 3s stun)
//   mage    W  both variants  (Ледяная нова / Разряд — 3s slow, AOE)
//   warlock W  both variants  (Оковы тьмы / Колючие оковы — 3s stun)
//   lev     Q  both variants  (Пинок / Молот гнева — 3s / 5s stun)
//   lev     R  advanced only  (Рывок — 10s slow on arrival)
//
// deathknight has no crowd control in any slot, so a deathknight sending this
// event is a modified client every time.
//
// SAID PLAINLY: this is a SECOND COPY of knowledge that lives in js/player.js,
// and a second copy is free to drift — a new CC skill added there and not here
// is a legitimate stun silently dropped. It is written here because the
// alternative was no check at all, and neither shared/definitions.js (where it
// belongs, beside SKILL_DMG_MULT) nor Room.js (where _skillMultFor would read
// it, the way pvpSkillAttack already reads the damage table) is this change's
// to edit. See the report accompanying this fix.
const CC_SKILLS = {
  deathknight: {},
  ranger:  { W: { base: null,   adv: 'stun' } },
  mage:    { Q: { base: null,   adv: 'stun' }, W: { base: 'slow', adv: 'slow' } },
  warlock: { W: { base: 'stun', adv: 'stun' } },
  lev:     { Q: { base: 'stun', adv: 'stun' }, R: { base: null,   adv: 'slow' } },
  // "Замедление" (Rune Fighter R base) slows on the leap itself — the
  // INVERSE of lev/deathknight's R, where the base variant is CC-less and
  // only the advanced dash adds one. Rune Fighter's own adv R ("Пульс") isn't
  // a dash at all, so it carries no CC.
  runefighter: { R: { base: 'slow', adv: null } },
  assassin: {},
};
// Exactly what the client's own 'pvpPlayerCC' handler acts on (js/network.js):
// anything else is rebroadcast to every nearby player as an unknown string and
// silently ignored by an honest client — which makes an unbounded `type` a free
// relay for arbitrary text into other people's clients rather than a game
// effect. Named here rather than derived from CC_SKILLS so adding a skill
// cannot quietly widen the wire protocol.
const CC_TYPES = new Set(['stun', 'slow']);
// Mirrors pvpSkillAttack's own 600px reach (server/game/Room.js) — a CC IS a
// skill cast, and the client can only ever pick a target inside its ~600px
// player AOI anyway, so this refuses nothing a legitimate cast can do.
const CC_RANGE = 600;
// Room.js's SKILL_CD_MS / SKILL_BURST_MS, kept as their own copies for the
// same reason FEAR_RECONNECT_GRACE_MS is: Room has no reason to depend on this
// file and neither constant is exported. If the two ever disagree it costs a
// slightly stricter or looser CC gate, never a wrong damage number.
const CC_CD_MS = 400;
const CC_BURST_MS = 150;

// ── стан в PvP: короче и не подряд ─────────────────────────────────────────
// Длительность стана растёт с уровнем навыка (3-5 с + уровень), и потолок 6 с
// был единственным ограничением. У «Урона молнии» (продвинутый Q мага)
// перезарядка 5 с — то есть 6-секундный стан, повторяемый каждые 5 секунд:
// цель не могла ни ходить, ни бить, ни нажать навык до самой смерти. Остриё
// егеря держало в стане 60% боя.
//
// Два правила, оба только для стана (замедление не отнимает управление):
//   * не дольше PVP_STUN_MAX_SEC;
//   * после стана цель PVP_STUN_IMMUNE_SEC неуязвима к новому — стан,
//     пришедший в это окно, молча не накладывается (это правило боя, а не
//     подделка клиента, поэтому и в журнал отказов не идёт).
// Итог: самый частый стан в игре занимает не больше 3/(3+4) ≈ 43% времени,
// а на практике — одну перезарядку из двух.
const PVP_STUN_MAX_SEC = 3;
const PVP_STUN_IMMUNE_SEC = 4;

// Has this player actually studied something that applies `type`? Reads the
// same three fields _skillMultFor does (server/game/Room.js) and in the same
// order — p._skillLevels / p._advLearned / p._advActive are stamped onto the
// room record by setPlayerStats, with p._sd (the sanitized save the stats were
// computed from) as the fallback for a record that predates one. studySkill
// writes level 1, so zero means unstudied and nothing else, exactly as the
// damage path already reads it.
function _ccStudied(p, type) {
  const sd = p._sd || {};
  const rows = CC_SKILLS[p.type || sd.type];
  if (!rows) return false;                   // unknown class: refuse, not assume
  const levels = p._skillLevels || sd.skillLevels || {};
  const learned = p._advLearned || sd.advSkillLearned || {};
  const active = p._advActive || sd.advSkillActive || {};
  for (const key of Object.keys(rows)) {
    if (!(Math.floor(Number(levels[key])) > 0)) continue;
    const row = rows[key];
    const effect = (learned[key] && active[key]) ? row.adv : row.base;
    if (effect === type) return true;
  }
  return false;
}

module.exports = function registerPvpModes(s, safeOn, deps) {
  const { io, modes } = deps;
  const {
    _a3, _a3Allies, _a3Broadcast, _a3Enemies, _a3PublicState, _a3TryStartSafe,
    _coop, _coopGroupOf, _createFearRoom, _farm2, _farm2GroupOf, _fear, _fearStartWave,
    _race10, _race10Broadcast, _race10PublicState,
    _tr, _trAllies, _trBroadcast, _trEnemies, _trTryStart, _trTrackDamage,
    _trRegister, _trUnregister, _trStateFor,
    ARENA3_MIN_LEVEL, FEAR_ATTEMPTS, FEAR_MIN_LEVEL, FEAR_START_DELAY_MS,
    RACE10_MIN_LEVEL,
  } = modes;
  // FEAR_MAX_WAVE/TOURNAMENT_MIN_LEVEL/TOURNAMENT_SIZE are not fear.js/
  // tournament.js's to own — Room.js and this file need them too, so all
  // three live in shared/definitions.
  const { FEAR_MAX_WAVE, TOURNAMENT_MIN_LEVEL, TOURNAMENT_SIZE,
    BOSS_LAIR_LEVELS, BOSS_LAIR_MIN_LEVEL, BOSS_LAIR_DAILY_KILLS, bossLairUnlocked, EVENT_EXIT_FLOORS } = require('../../shared/definitions');
  const progression = require('../db/repos/progression');
  const { playerParty, safeTimeout } = deps;
  const { _pvpEliminate, _pvpFrozen, _returnToHub } = modes;

  // The level the SERVER computed, carried on the room's player record by
  // setPlayerStats. The old gate read s.lastStats.lvl — a field the client
  // filled in — so "минимальный уровень 15" was advice, not a rule.
  const levelOf = () => {
    const p = s.room && s.room.players.get(s.socket.id);
    return (p && p.lvl) || 1;
  };
  const _atkAllowed = () => !!(s.authed && s.room);
  // The modes deploy players into floors they may not be able to walk into,
  // and fear/coop/farm2 into a Room created for that one run. forceFloor takes
  // both, and returns the record so the caller knows where the entrant landed.
  const _doEnterLocation = (target, opts = {}) =>
    !!s.forceFloor(target, { pos: opts.pos || null, room: opts.room || null });

  // ── a refusal that says nothing looks exactly like a handler that worked ──
  // Which is how five free teleports home sat in this file and its neighbour
  // unnoticed: nothing anywhere recorded that anyone had ever asked for one.
  // Every gate added below writes a player_logs row, so "кто-то телепортится
  // без камня" is a query and not a guess.
  //
  // Throttled per connection the same way clientError's own reporter is
  // (server/app.js): these events sit in the 1500-per-5s bucket, so a scripted
  // client could otherwise push everything else out of plog's 5000-row queue.
  // The suppressed rows are COUNTED and carried into the first row of the next
  // window as `skipped` — a window that closes in silence is the thing this is
  // trying not to build.
  const RF_WINDOW_MS = 60000;
  const RF_PER_WINDOW = 5;
  let _rfAt = 0, _rfN = 0, _rfHidden = 0;
  function _refuse(event, meta) {
    const now = Date.now();
    if (now - _rfAt > RF_WINDOW_MS) { _rfAt = now; _rfN = 0; }
    if (++_rfN > RF_PER_WINDOW) { _rfHidden++; return; }
    if (_rfHidden) { meta = { ...meta, skipped: _rfHidden }; _rfHidden = 0; }
    plog.log(s.playerId, 'refuse:' + event, meta);
  }

  // ── "finished, may go home" ───────────────────────────────────────────────
  // The five *Return handlers are the client answering a result modal, and
  // every one of them used to be three unguarded lines ending in
  // _returnToHub — a teleport home from anywhere on the map, in the loose
  // 1500-per-5s bucket, while the sanctioned way home (useTeleportStone)
  // destroys a bought item (TELEPORT_STONE_PRICE, shared/definitions.js) and
  // refuses outright if the caller is dead or already in the hub.
  //
  // What makes the gate cheap is that the modes already move the player
  // themselves: _fearFinish, _coopFinish, _farm2Finish, _a3Eliminate,
  // _a3Finish, _race10Eliminate and _race10Finish ALL call _returnToHub before
  // they emit the event the modal is built from. So by the time an honest
  // client answers, the caller is standing in the hub and this handler moves
  // nobody — forceFloor's `dest === this.room` branch hands the record straight
  // back (server/session.js). The legitimate call is a no-op that exists only
  // so the client can catch up visually, and that is exactly what stays
  // allowed.
  //
  // The second arm is the rescue case, and it is why this is not simply "must
  // already be in the hub": if a run ended but its own _returnToHub did not
  // land (forceFloor returns null for a connection with no character record),
  // the player is left standing on the mode's own floor with the run already
  // released — genuinely finished, genuinely not home. They still get home.
  //
  // Anything else — a live participant asking to leave a match that has not
  // ended, or somebody on floor 12 who was never in this mode at all — is
  // refused and logged.
  const _mayGoHome = (modeFloor, stillInRun) =>
    s.floor === FLOOR_IDS.hub || (s.floor === modeFloor && !stillInRun);


    // Returns true if attacker and target share a party or clan (PvP immune)
    function _isPvpImmune(attackerId, targetId) {
      // Guild War: while both players are physically inside the zone, ordinary
      // party/clan protection is suspended for anyone NOT sharing a clan — the
      // zone's whole point is open PvP between different clans ("PvE +
      // полноценный PvP"). Same-clan players inside the zone stay immune. This
      // has to run before every other check below because it's conditional on
      // live position, unlike the generic clan/party checks further down which
      // apply everywhere with no zone awareness.
      const gwA = s.room?.players.get(attackerId);
      const gwT = s.room?.players.get(targetId);
      // Трон LIBERTY🗽 — то же правило на всём этаже.
      if ((gwA?._guildWarZone && gwT?._guildWarZone) || (gwA?._pvpZone && gwT?._pvpZone)) {
        return !!gwA.clanName && gwA.clanName === gwT.clanName;
      }
      // In a 3v3 the teams are what matter, not who is whose friend: allies are
      // protected outright, and opponents can always be hit even if they happen
      // to share a party or a clan with the attacker.
      if (_a3Allies(attackerId, targetId)) return true;
      if (_a3Enemies(attackerId, targetId)) return false;
      // A tournament pit is the same shape as arena3's teams, just 1v1: only
      // your assigned opponent may ever hit you, and always can, even sharing
      // a party or clan with them. Each pit is its own private Room now (see
      // _createTournamentPitRoom, server/game/tournament.js), so s.room
      // itself already can't reach a target in a different match — this is
      // the party/clan override for the one opponent sharing your own room.
      if (_trAllies(attackerId, targetId)) return true;
      if (_trEnemies(attackerId, targetId)) return false;
      const aParty = playerParty.get(attackerId);
      const tParty = playerParty.get(targetId);
      if (aParty && aParty === tParty) return true;
      const aPlayer = s.room?.players.get(attackerId);
      const tPlayer = s.room?.players.get(targetId);
      if (aPlayer?.clanName && aPlayer.clanName === tPlayer?.clanName) return true;
      return false;
    }

    safeOn('pvpAttack', ({ targetId } = {}) => {
      if (!_atkAllowed()) return;
      if (!s.room) return;
      if (_pvpFrozen(s.socket.id) || _pvpFrozen(targetId)) return;
      if (_isPvpImmune(s.socket.id, targetId)) return;
      const result = s.room.pvpAttack(s.socket.id, targetId);
      if (!result) return;
      // Арена Хаоса: ударил — защита после возрождения снята.
      { const me = s.room.players.get(s.socket.id); if (me) me._chaosProtectUntil = 0; }
      // hp is now applied server-side inside pvpAttack itself — the target's
      // client used to self-report "actual damage taken" separately, which let
      // a modified client always report 0 and become unkillable.
      io.to(targetId).emit('pvpDamage', { dmg: result.dmg, hp: result.hp, cp: result.cp, maxCp: result.maxCp });
      s.socket.emit('pvpHit', { x: result.x, y: result.y, dmg: result.dmg, isCrit: result.isCrit, targetId, cp: result.cp, maxCp: result.maxCp });
      // Tallied unconditionally, not just on a kill — a tournament match the
      // clock decides needs every hit counted, not only a killing one.
      _trTrackDamage(s.socket.id, targetId, result.dmg);
      if (result.hp <= 0) { io.to(targetId).emit('playerHurt', { id: targetId, hp: 0 }); _pvpEliminate(targetId, s.socket.id, s.room); }
    });

    safeOn('pvpSkillAttack', ({ targetId, key } = {}) => {
      // Was the only combat handler outside the attack limiter, i.e. in the
      // 300 events/s bucket.
      if (!_atkAllowed()) return;
      if (!s.room) return;
      if (_pvpFrozen(s.socket.id) || _pvpFrozen(targetId)) return;
      if (_isPvpImmune(s.socket.id, targetId)) return;
      const result = s.room.pvpSkillAttack(s.socket.id, targetId, key);
      if (!result) return;
      // Арена Хаоса: ударил — защита после возрождения снята.
      { const me = s.room.players.get(s.socket.id); if (me) me._chaosProtectUntil = 0; }
      io.to(targetId).emit('pvpDamage', { dmg: result.dmg, hp: result.hp, cp: result.cp, maxCp: result.maxCp });
      s.socket.emit('pvpHit', { x: result.x, y: result.y, dmg: result.dmg, isCrit: result.isCrit, targetId, cp: result.cp, maxCp: result.maxCp });
      _trTrackDamage(s.socket.id, targetId, result.dmg);
      if (result.hp <= 0) { io.to(targetId).emit('playerHurt', { id: targetId, hp: 0 }); _pvpEliminate(targetId, s.socket.id, s.room); }
    });

    // ── the stun nobody had to be near, cast by a class that never learned it ─
    // `duration` was bounded (0..6) and nothing else was. Missing were the
    // three checks its two siblings above have had all along, and their absence
    // composed into a permanent stun-lock: emit this every ~5s at any player
    // ANYWHERE on the floor and they can neither move nor attack, because the
    // client re-applies with Math.max(stunTimer, duration). Decisive in
    // arena3 and in the guild war, and worse than it
    // sounds — the effect is applied ONLY by the victim's own client and is
    // modelled nowhere in Room state, so a modified client is immune to it
    // while every honest player is not.
    //
    //   * DISTANCE. pvpAttack requires 500px, pvpSkillAttack 600px
    //     (server/game/Room.js); this required nothing at all.
    //   * COOLDOWN. pvpSkillAttack is gated on SKILL_CD_MS; this handler is
    //     not behind the attack limiter either, so it sat in the loose
    //     1500-per-5s bucket with no per-cast floor whatsoever.
    //   * THE SKILL ITSELF. Nothing checked that the caster had ever studied a
    //     skill that can crowd-control — see CC_SKILLS above, and see the note
    //     there about where that table really belongs.
    //
    // `type` is validated for a fourth reason: it is rebroadcast VERBATIM to
    // every nearby client, so an unvalidated string is a relay into other
    // people's browsers rather than a game effect.
    let _lastCC = 0;
    safeOn('pvpSkillCC', ({ targetId, type, duration } = {}) => {
      if (!s.room) return;
      if (_pvpFrozen(s.socket.id) || _pvpFrozen(targetId)) return;
      if (_isPvpImmune(s.socket.id, targetId)) return;
      const attacker = s.room.players.get(s.socket.id);
      if (!attacker) return;
      const target = s.room.players.get(targetId);
      // Без ПК — только врага по войне кланов.
      if (!attacker.pvpMode && !s.room._warFoes(attacker, target)) return;
      if (attacker.hp <= 0) return;
      if (s.room.isPlayerInSafeZone(s.socket.id)) return;
      if (!target || target.hp <= 0) return;
      if (s.room.isPlayerInSafeZone(targetId)) return;
      // Refused before the cooldown is stamped, so a client spraying junk
      // types cannot lock its own legitimate casts out.
      if (!CC_TYPES.has(type)) {
        _refuse('pvpSkillCC', { code: 'type', type: String(type).slice(0, 32) });
        return;
      }
      const dx = attacker.x - target.x, dy = attacker.y - target.y;
      if (dx * dx + dy * dy > CC_RANGE * CC_RANGE) {
        _refuse('pvpSkillCC', { code: 'range', d: Math.round(Math.hypot(dx, dy)), target: targetId });
        return;
      }
      if (!_ccStudied(attacker, type)) {
        _refuse('pvpSkillCC', { code: 'unstudied', cls: attacker.type || null, type });
        return;
      }
      // A flat per-cast floor, not pvpSkillAttack's burst window: that window
      // exists because ONE AOE press fires one pvpSkillAttack per enemy caught
      // in the radius. The only AOE crowd control (mage W) does the same
      // through _pvpSkillSlow, so the window is kept — otherwise the first
      // player the nova touched would be slowed and nobody else, which is the
      // exact bug SKILL_BURST_MS was added to fix on the damage side.
      const now = Date.now();
      if (now - _lastCC > CC_BURST_MS) {
        if (now - _lastCC < CC_CD_MS) {
          _refuse('pvpSkillCC', { code: 'cooldown', sinceMs: now - _lastCC, type });
          return;
        }
        _lastCC = now;
      }
      let dur = Math.max(0, Math.min(Number(duration) || 0, 6));
      if (type === 'stun') {
        if ((target._stunImmuneUntil || 0) > now) return;
        dur = Math.min(dur, PVP_STUN_MAX_SEC);
        target._stunImmuneUntil = now + (dur + PVP_STUN_IMMUNE_SEC) * 1000;
      }
      // Anchored on the TARGET, and including the caster: the target's own
      // client is what applies the freeze/stun, so it must be in the recipient
      // set, and it always is — it sits at distance 0 from the anchor. Everyone
      // else nearby gets it for the visual. See _emitNearby for why this is no
      // longer a floor-wide broadcast.
      s.emitNearby(target.x, target.y, 'pvpPlayerCC', { targetId, type, duration: dur }, true);
    });

    // ── Арена Хаоса (бывшая 3х3) ──────────────────────────────────────────────
    safeOn('arena3Register', async () => {
      if (!s.authed) return;
      if (_a3.live && _a3.teams.has(s.socket.id)) return;
      if (_a3.phase !== 'reg') return s.socket.emit('arena3Error', { msg: 'Регистрация на Арену Хаоса — с 15:00 до 15:05 по Москве' });
      const cp = s.room?.players.get(s.socket.id);
      if (!cp) return s.socket.emit('arena3Error', { msg: 'Выберите персонажа' });
      // Кровавая Башня's 5-minute registration (20:30) and its own 15-minute
      // overrun grace period normally wrap up well before this window opens at
      // 21:00, but an admin can force-open either one off-schedule, so a race
      // can in principle still be live right as this one opens.
      //
      // Checked against the QUEUE too, not just live participation — the same
      // gap fearEnter's own cross-checks were added to close (see its
      // comment): without this, queuing here AND for race10 let both windows'
      // deploys fight over the same player, landing them in one match while
      // still holding a slot in the other.
      if (_race10.queue.has(s.socket.id) || _race10.alive.has(s.socket.id)) {
        return s.socket.emit('arena3Error', { msg: 'Вы сейчас в Кровавой Башне' });
      }
      if (_fear.has(s.socket.id)) {
        return s.socket.emit('arena3Error', { msg: 'Вы сейчас в Страхе' });
      }
      // Сотрудничество и Элитная фарм-зона идут на своих приватных комнатах:
      // без этой проверки запись отсюда терялась бы при старте молча.
      if (_coop.has(s.socket.id) || _coopGroupOf.has(s.socket.id)) {
        return s.socket.emit('arena3Error', { msg: 'Вы сейчас в Сотрудничестве' });
      }
      if (_farm2.has(s.socket.id) || _farm2GroupOf.has(s.socket.id)) {
        return s.socket.emit('arena3Error', { msg: 'Вы сейчас в Элитной фарм-зоне' });
      }
      const lvl = levelOf();
      if (lvl < ARENA3_MIN_LEVEL) {
        return s.socket.emit('arena3Error', { msg: `Нужен ${ARENA3_MIN_LEVEL} уровень` });
      }
      const left = await modes.attemptsLeft(s.socket.id, 'arena3');
      if (left <= 0) {
        return s.socket.emit('arena3Error', { msg: 'Попытки на арену на сегодня закончились' });
      }
      // Сундук за место кладётся в инвентарь — нужна хотя бы одна свободная
      // ячейка (без неё награда пришла бы Либерти, а не сундуком).
      try {
        const itemsRepo = require('../db/repos/items');
        if (await itemsRepo.usedSlots(null, s.playerId) >= itemsRepo.SERVER_INV_MAX) {
          return s.socket.emit('arena3Error', { msg: 'Освободите хотя бы одно место в инвентаре — туда придёт сундук' });
        }
      } catch (_) { /* база недоступна — запись не мешаем, награда уйдёт Либерти */ }
      _a3.queue.set(s.socket.id, { name: s.username, lvl, tid: s.telegramId });
      s.socket.emit('arena3Registered', { registered: true, attemptsLeft: left });
      _a3Broadcast();
      _a3TryStartSafe();
    });

    // Подбор бонуса с пола. Где лежит бонус и где стоит игрок — знает сервер.
    safeOn('arena3Pickup', ({ id } = {}) => {
      if (!s.authed) return;
      modes._a3Pickup(s.socket.id, id);
    });

    safeOn('arena3Unregister', () => {
      if (!_a3.queue.delete(s.socket.id)) return;
      s.socket.emit('arena3Registered', { registered: false });
      _a3Broadcast();
    });

    // The only place attemptsLeft is read from the DB — the periodic broadcasts
    // stay a pure in-memory push, so opening the panel costs one query rather
    // than every queue change costing one per waiting player.
    safeOn('arena3Sync', async () => {
      s.socket.emit('arena3State', {
        ..._a3PublicState(),
        registered: _a3.queue.has(s.socket.id),
        inMatch: _a3.teams.has(s.socket.id),
        attemptsLeft: await modes.attemptsLeft(s.socket.id, 'arena3'),
      });
    });

    // ── Турнир (32-player double elimination) ────────────────────────────────
    safeOn('tournamentRegister', () => {
      if (!s.authed) return;
      if (_tr.matches.has(s.socket.id)) return; // already mid-bracket
      if (_tr.phase !== 'reg') return s.socket.emit('tournamentError', { msg: 'Регистрация на турнир открыта по четвергам и воскресеньям в 12:00 и 23:00 по Москве' });
      // Exact cap, not "at least" like arena3/race10 — the whole bracket below
      // is a fixed shape built for exactly 32, not a variable N.
      // Своя же запись с прошлого соединения (вкладка, перезагрузка) — не
      // новое место: _trRegister переносит её на этот сокет.
      const ownSlot = _tr.reg.has(s.socket.id)
        || [..._tr.tids].some(([sid, tid]) => tid === String(s.telegramId) && _tr.reg.has(sid));
      if (_tr.reg.size >= TOURNAMENT_SIZE && !ownSlot) {
        return s.socket.emit('tournamentError', { msg: `Регистрация заполнена (${TOURNAMENT_SIZE}/${TOURNAMENT_SIZE})` });
      }
      const cp = s.room?.players.get(s.socket.id);
      if (!cp) return s.socket.emit('tournamentError', { msg: 'Выберите персонажа' });
      const lvl = levelOf();
      if (lvl < TOURNAMENT_MIN_LEVEL) {
        return s.socket.emit('tournamentError', { msg: `Нужен ${TOURNAMENT_MIN_LEVEL} уровень` });
      }
      // Same cross-mode checks every other queue applies — a bracket that
      // yanks someone out of another live event mid-fight (or the reverse)
      // is worse than refusing the sign-up outright.
      if (_a3.queue.has(s.socket.id) || (_a3.live && _a3.teams.has(s.socket.id))) {
        return s.socket.emit('tournamentError', { msg: 'Вы сейчас на Арене Хаоса' });
      }
      if (_race10.queue.has(s.socket.id) || (_race10.live && _race10.alive.has(s.socket.id))) {
        return s.socket.emit('tournamentError', { msg: 'Вы сейчас в Кровавой Башне' });
      }
      if (_fear.has(s.socket.id)) return s.socket.emit('tournamentError', { msg: 'Вы сейчас в Страхе' });
      if (_coop.has(s.socket.id) || _coopGroupOf.has(s.socket.id)) {
        return s.socket.emit('tournamentError', { msg: 'Вы сейчас в Сотрудничестве' });
      }
      if (_farm2.has(s.socket.id) || _farm2GroupOf.has(s.socket.id)) {
        return s.socket.emit('tournamentError', { msg: 'Вы сейчас в Элитной фарм-зоне' });
      }
      _trRegister(s.socket.id, s.username, s.telegramId);
      s.socket.emit('tournamentRegistered', { registered: true });
      _trBroadcast();
      _trTryStart();
    });

    safeOn('tournamentUnregister', () => {
      if (_tr.phase !== 'reg') return;
      if (!_trUnregister(s.socket.id)) return;
      s.socket.emit('tournamentRegistered', { registered: false });
      _trBroadcast();
    });

    safeOn('tournamentSync', () => {
      s.socket.emit('tournamentState', _trStateFor(s.socket.id));
    });

    // ── 10-Player Corridor Race ──────────────────────────────────────────────
    safeOn('race10Register', async () => {
      if (!s.authed) return;
      if (_race10.live && _race10.alive.has(s.socket.id)) return;
      if (_race10.phase !== 'reg') return s.socket.emit('race10Error', { msg: 'Кровавая Башня открыта в 20:30 по Москве, всего на 5 минут' });
      const cp = s.room?.players.get(s.socket.id);
      if (!cp) return s.socket.emit('race10Error', { msg: 'Выберите персонажа' });
      // Checked against the QUEUE too, not just live participation — mirrors
      // the check arena3Register now runs the other way (see its comment):
      // without this, queuing here AND for arena3 let both windows' deploys
      // fight over the same player.
      if (_a3.queue.has(s.socket.id) || (_a3.live && _a3.teams.has(s.socket.id))) {
        return s.socket.emit('race10Error', { msg: 'Вы сейчас на Арене Хаоса' });
      }
      if (_fear.has(s.socket.id)) {
        return s.socket.emit('race10Error', { msg: 'Вы сейчас в Страхе' });
      }
      // Сотрудничество и Элитная фарм-зона идут на своих приватных комнатах:
      // без этой проверки запись отсюда терялась бы при старте молча.
      if (_coop.has(s.socket.id) || _coopGroupOf.has(s.socket.id)) {
        return s.socket.emit('race10Error', { msg: 'Вы сейчас в Сотрудничестве' });
      }
      if (_farm2.has(s.socket.id) || _farm2GroupOf.has(s.socket.id)) {
        return s.socket.emit('race10Error', { msg: 'Вы сейчас в Элитной фарм-зоне' });
      }
      const lvl = levelOf();
      if (lvl < RACE10_MIN_LEVEL) {
        return s.socket.emit('race10Error', { msg: `Нужен ${RACE10_MIN_LEVEL} уровень` });
      }
      const left = await modes.attemptsLeft(s.socket.id, 'race10');
      if (left <= 0) {
        return s.socket.emit('race10Error', { msg: 'Попытки в Кровавую Башню на сегодня закончились' });
      }
      // Registering no longer risks starting the race — it begins on its own
      // timer with whoever is signed up by then.
      _race10.queue.set(s.socket.id, { name: s.username, lvl, tid: s.telegramId });
      s.socket.emit('race10Registered', { registered: true, attemptsLeft: left });
      _race10Broadcast();
    });

    safeOn('race10Unregister', () => {
      if (!_race10.queue.delete(s.socket.id)) return;
      s.socket.emit('race10Registered', { registered: false });
      _race10Broadcast();
    });

    safeOn('race10Sync', async () => {
      s.socket.emit('race10State', {
        ..._race10PublicState(),
        registered: _race10.queue.has(s.socket.id),
        inMatch: _race10.alive.has(s.socket.id),
        attemptsLeft: await modes.attemptsLeft(s.socket.id, 'race10'),
      });
    });

    // ── Страх (Fear) ──────────────────────────────────────────────────────────
    // On-demand: no registration queue, no scheduled window — entering IS
    // starting, so this single handler does everything arena3Register/
    // race10Register + their deploy step do together.
    safeOn('fearEnter', async () => {
      if (!s.authed) return;
      if (_fear.has(s.socket.id)) return; // already running — the client shouldn't offer the button
      // ...and not already halfway into starting one. See _fearStarting's own
      // comment: the two awaits below both sit between that guard and the
      // _fear.set that satisfies it, so without this a double-click spent BOTH
      // daily attempts on one playable run.
      if (_fearStarting.has(s.socket.id)) return;
      if (!s.room) return;
      const cp = s.room.players.get(s.socket.id);
      if (!cp) return s.socket.emit('fearError', { msg: 'Выберите персонажа' });
      // Checked against the QUEUE too, not just live participation: race10/
      // arena3 registration opens minutes before the match actually deploys
      // (race10Register/arena3Register), and neither of those two checked Fear
      // the other way around before this. A player could register, then start
      // a Fear run while waiting, and get yanked into the race/match the
      // moment it deployed — raceDeploy/arena3's own deploy only ever set
      // _raceLane, never checked or cleared an existing _fearLane, so the
      // player ended up with BOTH set at once. Their Fear hall was never
      // released (fearReleaseLane never ran) — a leaked, permanently-occupied
      // slot — while the AOI distance check silently dropped its monsters off
      // their screen the instant they were teleported to the race lane: from
      // their side that reads as "the monsters just disappeared". Death battle
      // registration already checked `.reg` (not just `.alive`) for exactly
      // this reason; race10/arena3 just never got the same treatment.
      if (_a3.queue.has(s.socket.id) || (_a3.live && _a3.teams.has(s.socket.id))) {
        return s.socket.emit('fearError', { msg: 'Вы сейчас на Арене Хаоса' });
      }
      if (_race10.queue.has(s.socket.id) || (_race10.live && _race10.alive.has(s.socket.id))) {
        return s.socket.emit('fearError', { msg: 'Вы сейчас в Кровавой Башне' });
      }
      const lvl = levelOf();
      if (lvl < FEAR_MIN_LEVEL) {
        return s.socket.emit('fearError', { msg: `Нужен ${FEAR_MIN_LEVEL} уровень` });
      }
      // Marks this connection mid-entry for the duration of the two awaits
      // below — see _fearStarting's own comment. Cleared in the finally block
      // covering every return path past this point, same as farm2GroupStart
      // does with _farm2Starting.
      _fearStarting.add(s.socket.id);
      try {
        const left = await modes.attemptsLeft(s.socket.id, 'fear');
        if (left <= 0) {
          return s.socket.emit('fearError', { msg: 'Попытки в Страх на сегодня закончились' });
        }
        // Fear is its own floor (server/game/floors.js), but unlike every other
        // one there is no shared Room to walk onto — this connection creates a
        // brand-new private instance right here and force-joins it via the
        // `room` override (_doEnterLocation), the same way it used to force-join
        // the old shared floor. Every real gate (level, attempts, the cross-
        // checks above) is already applied, so force:true is just skipping the
        // (nonexistent) reachability gate, not bypassing anything that still
        // needs checking.
        const fearRoom = _createFearRoom();
        // Сразу в зал, а не «на статический спавн, а fearDeploy потом
        // поправит»: то же правило, что у Кровавой Башни и арены 3х3.
        if (!_doEnterLocation('fear', { force: true, room: fearRoom, pos: fearRoom.fearLaneEntry(0) })) {
          return s.socket.emit('fearError', { msg: 'Не удалось войти — попробуйте ещё раз' });
        }
        // Always succeeds: fearRoom was just created for this connection alone,
        // so its one lane can only ever already belong to this same socket.
        // Kept as a real check (not assumed) rather than trusting that no future
        // change to fearDeploy's own logic could ever disagree.
        const spot = s.room.fearDeploy(s.socket.id);
        if (!spot) {
          _doEnterLocation('hub', { force: true });
          return s.socket.emit('fearError', { msg: 'Не удалось войти — попробуйте ещё раз' });
        }
        // ── the record goes in BEFORE the charge is awaited ─────────────────
        // It used to go in after, and the gap was not free. Between fearDeploy
        // above and _fear.set below the player is STANDING ON THE FEAR FLOOR
        // with no run record anywhere: fearSync answers inRun:false, the
        // disconnect fan-out finds nothing to hold (_fearHoldOnDisconnect
        // returns on `!run`) and nothing to release, and the attempt is
        // committed regardless — 1 of 2 daily attempts spent for zero waves,
        // and the only way off the floor is walking to a portal.
        //
        // Set first and the same disconnect lands on the grace path that
        // already exists and works. Nothing may `await` between fearDeploy and
        // this line.
        //
        // wave:0 first — see FEAR_START_DELAY_MS's own comment for why this has
        // to be a real _fear record (not just a bare setTimeout with nothing
        // backing it) rather than calling _fearStartWave immediately.
        const readyAt = Date.now() + FEAR_START_DELAY_MS;
        const entry = { room: fearRoom, lane: spot.lane, wave: 0 };
        _fear.set(s.socket.id, entry);

        // takeAttempt's ANSWER, not just its side effect. progression.
        // takeAttempt is a conditional upsert (`WHERE player_daily.used < $3`)
        // that returns null at the cap, which modes.takeAttempt coerces to
        // false — and this call site dropped it on the floor, so a run that
        // could not be paid for started anyway. That is the same defect the
        // top-of-file note says was fixed ("a run that could not be paid for
        // does not start"), left in place here.
        if (!await modes.takeAttempt(s.socket.id, 'fear')) {
          // Undone through the one path that already knows how: leaving the
          // fear floor runs modes.leaveInstanceFloor, which releases the lane,
          // drops the record and pushes a fearState saying inRun:false.
          //
          // The else branch is the disconnect that landed inside this very
          // await: _fearHoldOnDisconnect has already moved the record out of
          // _fear and into the 45s hold, and leaving it there would hand the
          // reconnect (handlers2/world.js) a fully resumable run that nobody
          // ever paid for. Claiming it back is what drops it; the hall itself
          // is released by Room's own grace timer either way.
          if (_fear.get(s.socket.id) === entry) _doEnterLocation('hub', { force: true });
          else modes._fearClaimOnReconnect(s.telegramId);
          _refuse('fearEnter', { code: 'charge_failed', left });
          return s.socket.emit('fearError', { msg: 'Попытки в Страх на сегодня закончились' });
        }
        s.socket.emit('fearStarted', { x: spot.x, y: spot.y, hp: cp.hp, maxWave: FEAR_MAX_WAVE, attemptsLeft: left - 1, readyAt });
        safeTimeout('fearWave1', () => {
          // Still exactly the run this timer was scheduled for? A disconnect
          // during the countdown deletes this socket's _fear entry (moved to
          // _fearDisconnectGrace instead — see _fearHoldOnDisconnect), so a
          // stale timer for a socket that's since gone quietly no-ops here
          // rather than double-spawning the wave once the reconnect path
          // starts it (see the fearCarry reclaim, further up this file).
          //
          // run.room !== fearRoom (identity, not just lane/wave) is the part
          // that matters now that every run gets its own fresh Room: lane is
          // always 0 and wave is always 0 at this point for ANY fresh entry, so
          // a player who died during this exact countdown (impossible today —
          // wave 0 has no monsters — but not a case worth trusting to stay that
          // way) and re-entered before this timer fired would have a NEW room
          // with the same lane/wave numbers as this stale closure's. Without the
          // identity check that coincidence would pass the old guard and spawn
          // wave 1 into the abandoned OLD room while stamping ITS reference back
          // over the new run's _fear entry — silently hijacking the active run.
          const run = _fear.get(s.socket.id);
          if (!run || run.room !== fearRoom || run.lane !== spot.lane || run.wave !== 0) return;
          _fearStartWave(fearRoom, s.socket.id, spot.lane, 1);
        }, FEAR_START_DELAY_MS);
      } finally {
        _fearStarting.delete(s.socket.id);
      }
    });

    safeOn('fearSync', async () => {
      const raw = _fear.get(s.socket.id);
      // A Boss Lair fight lives in the same record — it is not a Fear run.
      const run = raw && !raw.boss ? raw : null;
      s.socket.emit('fearState', {
        maxAttempts: FEAR_ATTEMPTS, maxWave: FEAR_MAX_WAVE, minLevel: FEAR_MIN_LEVEL,
        attemptsLeft: await modes.attemptsLeft(s.socket.id, 'fear'),
        inRun: !!run, wave: run?.wave || 0,
        // No freeLanes/totalLanes any more — every entrant gets their own
        // private Room now (_createFearRoom), so there is no shared pool that
        // can ever be "full".
      });
    });

    // ── Логово боссов ─────────────────────────────────────────────────────────
    // Fear's hall with one boss in it (server/game/fear.js _lairStartBoss).
    // Bosses open in order — the next once the previous has been killed
    // (bossLairUnlocked, player_progress.boss_lair_max). Entering is free and
    // so is dying: only a kill is limited, to
    // BOSS_LAIR_DAILY_KILLS a day across all bosses, and it is counted in the
    // same transaction that pays the reward (_grantBossLairReward). The check
    // here only stops someone whose kill is already used from walking in for
    // nothing.
    const _lairMax = async () => {
      try { return s.authed ? await progression.bossLairMax(null, s.playerId) : 0; }
      catch { return 0; }
    };
    const _lairState = async () => {
      const run = _fear.get(s.socket.id);
      return {
        levels: BOSS_LAIR_LEVELS, minLevel: BOSS_LAIR_MIN_LEVEL, maxKills: BOSS_LAIR_DAILY_KILLS,
        killsLeft: await modes.attemptsLeft(s.socket.id, 'bosslair'),
        maxKilled: await _lairMax(),
        inRun: !!(run && run.boss), level: (run && run.boss) || 0,
      };
    };
    safeOn('bossLairSync', async () => {
      s.socket.emit('bossLairState', await _lairState());
    });
    safeOn('bossLairEnter', async ({ level } = {}) => {
      if (!s.authed || !s.room) return;
      if (_fear.has(s.socket.id) || _fearStarting.has(s.socket.id)) return;
      const bossLvl = Math.floor(Number(level));
      if (!BOSS_LAIR_LEVELS.includes(bossLvl)) return s.socket.emit('bossLairError', { msg: 'Нет такого босса' });
      const cp = s.room.players.get(s.socket.id);
      if (!cp) return s.socket.emit('bossLairError', { msg: 'Выберите персонажа' });
      // Same cross-checks as fearEnter, for the same reason (see there).
      if (_a3.queue.has(s.socket.id) || (_a3.live && _a3.teams.has(s.socket.id))) {
        return s.socket.emit('bossLairError', { msg: 'Вы сейчас на Арене Хаоса' });
      }
      if (_race10.queue.has(s.socket.id) || (_race10.live && _race10.alive.has(s.socket.id))) {
        return s.socket.emit('bossLairError', { msg: 'Вы сейчас в Кровавой Башне' });
      }
      if (_coop.has(s.socket.id) || _farm2.has(s.socket.id)) {
        return s.socket.emit('bossLairError', { msg: 'Сначала завершите текущее событие' });
      }
      if (levelOf() < BOSS_LAIR_MIN_LEVEL) {
        return s.socket.emit('bossLairError', { msg: `Нужен ${BOSS_LAIR_MIN_LEVEL} уровень` });
      }
      _fearStarting.add(s.socket.id);
      try {
        if (!bossLairUnlocked(bossLvl, await _lairMax())) {
          const prev = BOSS_LAIR_LEVELS[BOSS_LAIR_LEVELS.indexOf(bossLvl) - 1];
          return s.socket.emit('bossLairError', { msg: `Сначала убейте босса ${prev} уровня` });
        }
        if (await modes.attemptsLeft(s.socket.id, 'bosslair') <= 0) {
          return s.socket.emit('bossLairError', { msg: 'Босс на сегодня уже убит — приходите завтра' });
        }
        const room = _createFearRoom();
        if (!_doEnterLocation('fear', { force: true, room, pos: room.fearLaneEntry(0) })) {
          return s.socket.emit('bossLairError', { msg: 'Не удалось войти — попробуйте ещё раз' });
        }
        const spot = s.room.fearDeploy(s.socket.id);
        if (!spot) {
          _doEnterLocation('hub', { force: true });
          return s.socket.emit('bossLairError', { msg: 'Не удалось войти — попробуйте ещё раз' });
        }
        // wave:0 — in the hall, boss not up yet. A real record from the first
        // moment, for the same reason fearEnter sets one before its countdown.
        const readyAt = Date.now() + FEAR_START_DELAY_MS;
        _fear.set(s.socket.id, { room, lane: spot.lane, wave: 0, boss: bossLvl });
        s.socket.emit('bossLairStarted', { x: spot.x, y: spot.y, hp: cp.hp, level: bossLvl, readyAt });
        safeTimeout('bossLairSpawn', () => {
          const run = _fear.get(s.socket.id);
          if (!run || run.room !== room || run.lane !== spot.lane || run.wave !== 0) return;
          modes._lairStartBoss(room, s.socket.id, spot.lane, bossLvl);
        }, FEAR_START_DELAY_MS);
      } finally {
        _fearStarting.delete(s.socket.id);
      }
    });

    // ── Гильдийские боссы ────────────────────────────────────────────────────
    // Лидер клана 11+ уровня вызывает (guildBossSummon), участники входят
    // (guildBossEnter) в общий зал — server/game/guildboss.js. Вкладка «Босс»
    // в окне клана читает guildBossState.
    const gbRepo = require('../db/repos/guildboss');
    const clansRepo = require('../db/repos/clans');
    const { GUILD_BOSS_LEVELS, GUILD_BOSS_SUMMON_COST, GUILD_BOSS_SUMMONS_PER_WEEK,
      GUILD_BOSS_MIN_CLAN_LEVEL, GUILD_BOSS_LIFETIME_MS } = require('../../shared/definitions');
    const _gbFail = (msg, code) => { throw Object.assign(new Error(code || msg), { userMessage: msg, code }); };
    const _gbView = async () => {
      if (!s.authed || !await gbRepo.ready()) return { ready: false };
      const m = await clansRepo.clanOf(null, s.playerId);
      if (!m) return { ready: true, inClan: false };
      const { rows } = await require('../db').query(null, 'SELECT xp FROM clans WHERE id = $1', [m.clanId]);
      const clanLevel = rows.length ? clansRepo.levelFor(Number(rows[0].xp)) : 1;
      return {
        ready: true, inClan: true, isLeader: m.role === 'leader', clanLevel,
        minClanLevel: GUILD_BOSS_MIN_CLAN_LEVEL, levels: GUILD_BOSS_LEVELS,
        cost: GUILD_BOSS_SUMMON_COST, perWeek: GUILD_BOSS_SUMMONS_PER_WEEK,
        lifetimeMs: GUILD_BOSS_LIFETIME_MS,
        usedThisWeek: await gbRepo.usedThisWeek(null, m.clanId),
        active: modes._gbPublic(m.clanId),
        deadThisFight: !!(modes._gbState(m.clanId) && modes._gbState(m.clanId).dead.has(s.playerId)),
        now: Date.now(),
      };
    };
    safeOn('guildBossSync', async () => {
      s.socket.emit('guildBossState', await _gbView());
    });
    safeOn('guildBossSummon', async ({ level } = {}) => {
      const res = await s.act('guildBossSummon', 'guildBossError', async (t, pid) => {
        const r = await gbRepo.summon(t, pid, level);
        await s.pushBalances(t);
        return r;
      }, r => r && { level: r.level, summonId: r.id });
      if (!res) return;
      if (!modes._gbStart({ summonId: res.id, clanId: res.clanId, level: res.level, at: res.at })) {
        await gbRepo.refundOne(res.id).catch(() => {});
        await s.pushBalances().catch(() => {});
        s.socket.emit('guildBossError', { msg: 'Не удалось вызвать босса — Liberty возвращена' });
        return;
      }
      // Клану в сети — сразу: босс стоит час, и узнать о нём из вкладки,
      // которую никто не открыл, значит не узнать.
      const view = await clansRepo.fullView(null, res.clanId).catch(() => null);
      const name = (require('../../shared/definitions').bossLairBoss(res.level) || {}).name || '';
      for (const mm of (view && view.members) || []) {
        const sock = deps.socketForPlayerId && deps.socketForPlayerId(mm.playerId);
        if (sock) sock.emit('guildBossSummoned', { level: res.level, name, by: s.username || '' });
      }
      s.socket.emit('guildBossState', await _gbView());
    });
    const _gbEntering = new Set();
    safeOn('guildBossEnter', async () => {
      const no = msg => s.socket.emit('guildBossError', { msg });
      if (!s.authed || !s.room || _gbEntering.has(s.socket.id)) return;
      const cp = s.room.players.get(s.socket.id);
      if (!cp) return no('Выберите персонажа');
      if (_fear.has(s.socket.id) || _fearStarting.has(s.socket.id)) return no('Сначала завершите текущее событие');
      if (_a3.queue.has(s.socket.id) || (_a3.live && _a3.teams.has(s.socket.id))) return no('Вы сейчас на Арене Хаоса');
      if (_race10.queue.has(s.socket.id) || (_race10.live && _race10.alive.has(s.socket.id))) return no('Вы сейчас в Кровавой Башне');
      if (_coop.has(s.socket.id) || _farm2.has(s.socket.id)) return no('Сначала завершите текущее событие');
      _gbEntering.add(s.socket.id);
      try {
        const m = await clansRepo.clanOf(null, s.playerId);
        if (!m) return no('Вы не состоите в клане');
        const why = modes._gbCanEnter(m.clanId, s.playerId);
        if (why) return no(why);
        const g = modes._gbState(m.clanId);
        if (g.room.players.has(s.socket.id)) return no('Вы уже в зале');
        if (!_doEnterLocation('fear', { force: true, room: g.room, pos: g.room.fearLaneEntry(0) })) {
          return no('Не удалось войти — попробуйте ещё раз');
        }
        const spot = g.room.guildBossJoin(s.socket.id, m.clanId);
        if (!spot) { _doEnterLocation('hub', { force: true }); return no('Не удалось войти — попробуйте ещё раз'); }
        plog.log(s.playerId, 'guildBossEnter', { level: g.level, summonId: g.summonId });
        s.socket.emit('guildBossEntered', { x: spot.x, y: spot.y, hp: cp.maxHp, level: g.level,
          name: (require('../../shared/definitions').bossLairBoss(g.level) || {}).name || '' });
      } finally {
        _gbEntering.delete(s.socket.id);
      }
    });
    // Выйти из зала самому (кнопка в HUD) — домой; вернуться можно, пока босс жив.
    safeOn('guildBossLeave', () => {
      const g = modes._gbRoomOf(s.socket.id);
      if (!g) return;
      const spot = _returnToHub(s.socket.id);
      s.socket.emit('guildBossOut', { reason: 'left', level: g.level, x: spot?.x, y: spot?.y });
    });

    // «Выйти» на этаже события (кнопка в HUD, drawEventExitButton, js/ui.js).
    // Только с этажей EVENT_EXIT_FLOORS — с любого другого это был бы
    // бесплатный камень телепорта (useTeleportStone стоит денег). Уход
    // посреди забега — не обход правил: returnToHub идёт через forceFloor →
    // modes.leaveInstanceFloor, ровно как камень телепорта, и снимает забег
    // (Башня/3х3 — выбыл, турнир — техническое поражение, Сотрудничество и
    // Элитная зона — напарников отпускают, попытка не возвращается).
    safeOn('eventLeave', () => {
      if (!s.authed || !s.room) return;
      if (!EVENT_EXIT_FLOORS.includes(s.floor)) {
        return _refuse('eventLeave', { floor: s.floor });
      }
      const spot = _returnToHub(s.socket.id);
      if (spot) s.socket.emit('deathBattleReturned', spot);
    });

    // Sent once the player closes the fear result modal — same reasoning as
    // race10Return/arena3Return: server-side position was already reset when
    // the run ended (_fearFinish), this just makes the client catch up
    // visually if it somehow missed the fearFinished payload's x/y.
    //
    // Gated, because _fearFinish having already moved them is what makes the
    // honest call a no-op and the dishonest one a free teleport — see
    // _mayGoHome. "Finished" here means no _fear record: _fearFinish releases
    // the run (_fearReleaseRun) before it sends the player home, so a caller
    // with a live record is mid-run and is asking to skip out of an attempt
    // they have already paid for. Walking out is still allowed — that goes
    // through a portal and modes.leaveInstanceFloor, not through here.
    safeOn('fearReturn', () => {
      if (!_mayGoHome(FLOOR_IDS.fear, _fear.has(s.socket.id))) {
        return _refuse('fearReturn', { floor: s.floor, inRun: _fear.has(s.socket.id) });
      }
      const spot = _returnToHub(s.socket.id);
      if (spot) s.socket.emit('deathBattleReturned', spot);
    });

    // Sent once the player closes the race10 result modal — same reasoning as
    // arena3Return above. Server-side position was already reset to the hub
    // floor by the time this fires either way (an eliminated racer via
    // _race10Eliminate, called from the 'respawn' handler; a survivor via
    // _race10Finish once the race ends) — this is just the visual catch-up,
    // and _returnToHub's own same-floor guard makes it a safe no-op if so.
    //
    // "Finished" is not being in _race10.alive: BOTH ways out of the race drop
    // that entry before moving the player (_race10Eliminate deletes it and
    // calls _returnToHub; _race10Finish sends every survivor home and then
    // clears the map). A caller still in it is a racer mid-race asking to be
    // teleported out of the corridor while their damage tally keeps standing.
    safeOn('race10Return', () => {
      if (!_mayGoHome(FLOOR_IDS.race10, _race10.alive.has(s.socket.id))) {
        return _refuse('race10Return', { floor: s.floor, inRun: _race10.alive.has(s.socket.id) });
      }
      const spot = _returnToHub(s.socket.id);
      if (spot) s.socket.emit('deathBattleReturned', spot);
    });

    // Sent once the player closes the arena3 result modal. Server-side position
    // was already reset to the hub floor when the match ended (eliminated
    // players get it immediately via arena3Eliminated; survivors get it inside
    // _a3Finish) — this just tells THIS client to catch up visually.
    //
    // The line that used to be here said this was "safe to call any time (not
    // gated on being mid-match)" because _returnToHub only ever re-lands the
    // caller on the hub. That was true and beside the point: re-landing someone
    // on the hub FROM FLOOR 12 is the free teleport home this event was being
    // used as, and it is what useTeleportStone charges a bought stone for
    // (TELEPORT_STONE_PRICE, shared/definitions.js). So the
    // claim has been removed rather than kept as a false comment. "Finished" is
    // not being in _a3.alive — _a3Eliminate deletes the entry before it sends
    // the loser home, and _a3Finish sends the survivors home before clearing
    // the map, so a caller still in it is asking to walk out of a live 3v3 and
    // leave their team a man down.
    safeOn('arena3Return', () => {
      if (!_mayGoHome(FLOOR_IDS.pvpArena, _a3.alive.has(s.socket.id))) {
        return _refuse('arena3Return', { floor: s.floor, inRun: _a3.alive.has(s.socket.id) });
      }
      const spot = _returnToHub(s.socket.id);
      if (spot) s.socket.emit('deathBattleReturned', spot);
    });

    // ── как играется у людей на самом деле ────────────────────────────────
    // Клиент раз в минуту присылает свой средний FPS. Здесь он складывается в
    // гистограмму и НИЧЕГО не пишет в журнал: одна строка на игрока в минуту —
    // это те же сто тысяч строк в сутки, от которых journal только что чистили.
    //
    // Числа клиентские и потому не доказательство, а указание: если половина
    // сидит ниже двадцати кадров, дальше искать надо там, а не в тике сервера
    // (3.2мс из 25) и не в потоке (3-5 КБ/с).
    safeOn('perfReport', ({ fps, worstMs, tier } = {}) => {
      const f = Number(fps);
      if (!Number.isFinite(f) || f < 0 || f > 240) return;
      const b = f < 15 ? 'lt15' : f < 25 ? 'lt25' : f < 40 ? 'lt40' : 'ok';
      deps.perf.buckets[b]++;
      deps.perf.n++;
      deps.perf.sum += f;
      if (Number(tier) > 0) deps.perf.lowQuality++;
      const w = Number(worstMs);
      if (Number.isFinite(w) && w > deps.perf.worstMs) deps.perf.worstMs = Math.round(w);
    });

    safeOn('setPvpMode', ({ pvpMode } = {}) => {
      if (!s.room) return;
      s.room.setPlayerPvpMode(s.socket.id, pvpMode);
      // Запомнить: перезаход, смена локации и телепорт не должны снимать ПК
      // и двухминутный запрет его выключать (server/karma.js).
      require('../karma').notePvp(s);
    });
};
