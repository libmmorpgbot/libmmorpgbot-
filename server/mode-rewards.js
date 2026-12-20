'use strict';
// ── What an event mode pays, and to whom ────────────────────────────────────
//
// The six mode factories under server/game/ are kept verbatim from the old
// build, and they pay their winners by reaching into the winner's connection:
//
//   const paid = await s.data._race10GrantReward(won);
//   const reward = winnerSocket?.data?._grantCoopBossReward ? await … : null;
//
// Four such closures, and the rewrite assigned none of them. Every call is
// written defensively — `?.` or a `? :` guard — so nothing threw and nothing
// logged: the death battle ended, announced a winner, and paid them nothing.
// The 3v3 arena the same. The Кровавая Башня the same, for every entrant. The
// co-op boss the same.
//
// They live here rather than in app.js because each is a transaction over the
// same repos every other reward goes through — and going through money.js is
// the point: the old versions incremented a per-connection balance field and
// let the debounced save carry it, so a disconnect between the win and the
// save lost the prize.
//
// Two rules hold for all four:
//
//   ONE KEY PER CALL   and deliberately so. The ledger's idem_key exists to
//                make a RETRIED transaction safe; each of these is called
//                once from its mode's finish path, and payTx re-runs it only
//                after PostgreSQL rolled the attempt back (deadlock /
//                serialization), so no key from it survived. A key derived
//                from the day instead would
//                be worse than useless: the 3v3 arena allows three runs a day
//                and co-op two, so the second and third win would find their
//                own key already in the ledger and pay nothing at all. Same
//                reasoning as resetUpgrades, which spells it out: two resets
//                on purpose are two legitimate resets.
//
//   ITEMS MAY NOT FIT   a full inventory must not swallow the currency half of
//                the reward. Room is checked per item and what does not fit is
//                reported back rather than silently dropped, which is what the
//                mode's own "delivered" flag is for.

const { tx, txRetry } = require('./db');
const money = require('./db/repos/money');
const items = require('./db/repos/items');
const progression = require('./db/repos/progression');
const plog = require('./db/repos/playerlog');
const ops = require('./tg-ops');
const {
  race10Rewards, race10Liberty,
  bossLairReward, BOSS_LAIR_DAILY_KILLS, CRAFT_MATS,
  SEASON_EVENT_POINTS, SEASON_EVENT_WIN_POINTS, SEASON_TOURNAMENT_WIN_POINTS, SEASON_TOURNAMENT_FINAL_POINTS,
  BOX_DEF, CHAOS_PLACE_CHESTS, CHAOS_PART_NEXUM,
} = require('../shared/definitions');

// The co-op boss. Not in shared/definitions because nothing else refers to it
// — stated here, where it is paid.
// Каждому из двоих участников (server/game/coop.js, _coopBossTrackKill).
const COOP_BOSS_NEXUM = 50;
const COOP_BOSS_ITEM = 'bless_stone';

// `ref` names the mode, for the ledger's own audit trail.
//
// The key used to end in crypto.randomUUID() — a fresh value on every call,
// which means the ledger's UNIQUE constraint could never refuse anything and
// these four payouts had no idempotency whatsoever. The argument for it was
// that none of the four is ever retried. Three are genuinely single-fire; the
// co-op one deletes its run record only AFTER awaiting the payout, so its
// guard is still true for the whole payout window and the only thing stopping
// a second entry is attackEnemy refusing a hit on a corpse. Any future change
// to a finish path — a retry, a reconnect mid-finish, a second killed:true —
// would have paid twice, silently, and no reconcile could have caught it,
// because every key was unique.
//
// A ten-second bucket instead. A double-fire is milliseconds apart, so it
// collides and money.credit replays the first payment rather than making a
// second. What this does NOT do is dedupe two payouts more than ten seconds
// apart — it is a guard against re-entry, not a run identifier. No mode here
// can legitimately pay the same player twice inside ten seconds: every one of
// them runs for minutes.
const MODE_IDEM_BUCKET_MS = 10000;
async function credit(t, pid, currency, amount, ref) {
  if (!(amount > 0)) return null;
  const bucket = Math.floor(Date.now() / MODE_IDEM_BUCKET_MS);
  return money.credit(t, pid, currency, amount, {
    reason: 'mode_reward', refType: 'mode', refId: String(ref),
    idemKey: `mode:${pid}:${ref}:${bucket}`,
  });
}

// Каждая выплата здесь — строка игрока ПЕРВОЙ, потом деньги, потом вещи:
// тот же порядок, что у награды за убийство (consumables.grantKillReward) и
// что требует items.js. Награда за сотрудничество брала наоборот — сначала
// баланс Liberty, потом игрока, — и когда добивший босса получал её в ту же
// секунду, что и обычную награду за убийство (с Liberty в дропе), две
// транзакции ждали друг друга. PostgreSQL снимал одну, и это бывала именно
// награда: «Подземелье пройдено! Не удалось выдать награду». txRetry — на
// случай, если столкновение всё же случится с чем-то третьим: откат полный,
// повтор безопасен.
function payTx(playerId, fn) {
  return txRetry(async (t) => {
    await items.lockPlayer(t, playerId);
    return fn(t);
  });
}

// Grants a list of catalog-shaped items, reporting what did not fit. The list
// comes from shared/definitions (race10Rewards): each entry
// is a fully-formed item, so nothing here has to know what any of them are.
async function grantItems(t, pid, list) {
  // The lock items.js requires of anything that mutates items. Mode payouts
  // ran without it, so hasRoomFor -> add below could interleave with a kill
  // reward landing at the same moment and push the inventory past its cap.
  await items.lockPlayer(t, pid);
  // `missed` used to collapse two completely different outcomes into one list:
  // a full backpack, which is the player's problem and a normal thing to
  // happen; and items.add returning null, which is a BUG — the slot check just
  // passed, so the insert refusing means the cap moved underneath it or the
  // catalog lost the id. Told apart, because only one of them is worth waking
  // someone for.
  const given = [], missed = [], failed = [];
  for (const it of list) {
    const id = it && it.id;
    if (!id) continue;
    const qty = Math.max(1, Math.floor(Number(it.qty) || 1));
    // The WHOLE catalog entry comes back, not just the id: race10Result maps
    // each reward to { id, name, img, qty } for its result screen, and a list
    // of bare ids renders as a row of blanks.
    const entry = { ...it, id, qty };
    if (!await items.hasRoomFor(t, pid, id)) { missed.push(entry); continue; }
    if (await items.add(t, pid, id, { qty, source: 'mode', sourceRef: id }) === null) {
      failed.push(entry);
      continue;
    }
    given.push(entry);
  }
  // Kept on `missed` as well, so every existing caller's "did all of it fit"
  // test is unchanged — a failed insert did not arrive either.
  return { given, missed: missed.concat(failed), roomless: missed, failed };
}

// ── the payout leaves a trace ────────────────────────────────────────────
// These four are the only value grants in the build with no player_logs row of
// any kind: they run through tx() directly rather than through Session.act(),
// so WRITE_ACTIONS never sees them. A player who wins Кровавая Башня and loses
// the item half to a full backpack produced NOTHING — no console line, no log
// row, no alert. The only trace was a delivered:false on a result screen they
// could close.
function _recordPayout(playerId, mode, detail) {
  const missed = detail.missed || [];
  const failed = detail.failed || [];
  plog.log(playerId, 'modeReward', {
    mode,
    currency: detail.currency, amount: detail.amount,
    given: (detail.given || []).map(g => g.id),
    missed: missed.map(m => m.id),
  });
  // A full backpack is the player's business. An insert that refused after the
  // slot check passed is ours.
  if (failed.length) {
    ops.alertError('modeReward.failed.' + mode, 'Награда за событие не выдалась',
      new Error('items.add вернул null: ' + failed.map(f => f.id).join(', ')),
      { playerId, mode }).catch(() => {});
  } else if (missed.length) {
    ops.alert('modeReward.full.' + mode, 'Награда за событие не поместилась',
      mode + ': ' + missed.map(m => m.id).join(', '),
      { игрок: String(playerId), режим: mode }).catch(() => {});
  }
}

// Attaches the four closures to one connection. Called once per login, from
// the same place every other piece of per-connection state is set up.
function attach(socket, s) {
  // A mode resolves the winner's socket and then awaits this. By the time it
  // runs, the account may have reconnected on a different socket — the
  // PLAYER id is what the reward belongs to, and that does not change.
  // The account, not the connection: a mode resolves the winner's socket and
  // then awaits the payout, by which time they may have reconnected on a
  // different one. The player id does not change; the socket does.
  //
  // Returning null here used to drop the ENTIRE payout in silence — the winner
  // simply got nothing and nobody found out. It is a real state (a socket that
  // dropped between the last hit and the reward), so it is not an error, but it
  // owes an operator an explanation.
  const pid = () => {
    if (s.authed) return s.playerId;
    ops.alert('modeReward.noauth', 'Награду некому выдать',
      'сессия не авторизована в момент выплаты — победитель не получил ничего',
      { сокет: socket.id }).catch(() => {});
    return null;
  };
  attachBossLair(socket, s, pid);
  attachMirror(socket, s, pid);

  // ── season points for entering and for winning ───────────────────────────
  // The two closures arena3.js and death-battle.js call through
  // socket.data?.…?.() and that nothing has ever assigned. Both are
  // fire-and-forget by design: a season point is a nice-to-have on top of the
  // real reward, and it must never be able to fail the match that earned it.
  // Failures are reported rather than swallowed, through the same path the
  // four payouts already use.
  const _awardSeason = (points, ref) => async (mode) => {
    const id = pid();
    if (!id || !(points > 0)) return null;
    try {
      return await tx(async (t) => {
        const total = await progression.addSeasonPoints(t, id, points);
        // Null means the season is not running — not a failure, just nothing
        // to award. addSeasonPoints already decides that; this only avoids
        // telling the client about a change that did not happen.
        // 'seasonEventDone' rather than a new event name: the client already
        // listens for it and shows the banner (js/network.js), and the shop
        // path already uses it. Inventing a second name for the same thing is
        // how an emit ends up with no handler on the other side.
        if (total != null) {
          s.socket.emit('seasonEventDone', { task: ref + ':' + mode, points, total });
        }
        return total;
      });
    } catch (err) { return _report('season:' + ref, err, id); }
  };
  socket.data._seasonAwardEvent = _awardSeason(SEASON_EVENT_POINTS, 'event');
  socket.data._seasonAwardWin = _awardSeason(SEASON_EVENT_WIN_POINTS, 'win');
  // Tournament round wins — every round is one opponent beaten, grand final
  // included, so a single flat rate covers every call site in tournament.js.
  socket.data._seasonAwardTournamentWin = _awardSeason(SEASON_TOURNAMENT_WIN_POINTS, 'win');
  // Сезон 5: победа в гранд-финале — своя сумма (100), вместо обычной за бой.
  socket.data._seasonAwardTournamentFinal = _awardSeason(SEASON_TOURNAMENT_FINAL_POINTS, 'final');

  // Арена Хаоса: места 1-3 (с хотя бы одним убийством) — сундук в инвентарь
  // (CHAOS_PLACE_CHESTS), остальным — CHAOS_PART_NEXUM Liberty. Место для
  // сундука проверено при записи и при старте (handlers2/modes.js), а за бой
  // инвентарь не растёт — на арене ничего не падает. Если всё же не влез,
  // Liberty из сундука идёт сразу на баланс, а не пропадает.
  // Возвращает то, что видит экран итога: { chest, nexum }.
  socket.data._a3GrantPlace = async (place, kills) => {
    const id = pid();
    if (!id) return { chest: null, nexum: 0 };
    const chest = place >= 1 && place <= CHAOS_PLACE_CHESTS.length && kills >= 1
      ? CHAOS_PLACE_CHESTS[place - 1] : null;
    const ref = `arena_chaos:p${place}`;
    try {
      return await payTx(id, async (t) => {
        if (chest) {
          const rowId = await items.add(t, id, chest, { qty: 1, source: 'mode', sourceRef: ref });
          if (rowId !== null) {
            await s.pushItems(t);
            _recordPayout(id, ref, { item: chest });
            return { chest, nexum: 0 };
          }
          const def = BOX_DEF.find(b => b.id === chest);
          const nexum = (def && def.contents && def.contents.nexum) || CHAOS_PART_NEXUM;
          await credit(t, id, 'nexum', nexum, ref);
          await s.pushBalances(t);
          _recordPayout(id, ref, { currency: 'nexum', amount: nexum, chestNoRoom: chest });
          return { chest: null, nexum, chestNoRoom: chest };
        }
        await credit(t, id, 'nexum', CHAOS_PART_NEXUM, ref);
        await s.pushBalances(t);
        _recordPayout(id, ref, { currency: 'nexum', amount: CHAOS_PART_NEXUM });
        return { chest: null, nexum: CHAOS_PART_NEXUM };
      });
    } catch (err) { _report('arena_chaos', err, id); return { chest: null, nexum: 0 }; }
  };

  // Кровавая Башня: paid to EVERY entrant who landed a hit on the boss, not
  // only the winner — `won` picks the tier.
  socket.data._race10GrantReward = async (won) => {
    const id = pid();
    if (!id) return null;
    const ref = `race10:${won ? 'win' : 'part'}`;
    try {
      return await payTx(id, async (t) => {
        const nexum = race10Liberty(won);
        const bal = await credit(t, id, 'nexum', nexum, ref);
        const g = await grantItems(t, id, race10Rewards(won));
        const { given, missed } = g;
        await s.pushBalances(t);
        if (given.length) await s.pushItems(t);
        _recordPayout(id, ref, { currency: 'nexum', amount: nexum, ...g });
        return { nexum, balance: bal && bal.balance, items: given, missed, delivered: missed.length === 0 };
      });
    } catch (err) { return _report('race10', err, id); }
  };

  // Турнир: Liberty only, amount decided by the caller — a round win in the
  // upper bracket, a round win in the lower bracket and the grand final's
  // win/loss each pay a different amount (the TOURNAMENT_*_NEXUM constants
  // live in server/game/tournament.js itself, not here, since this closure
  // never needs to know them), unlike the other three closures here which
  // each pay one fixed amount. `ref` must be unique per round (server/game/
  // tournament.js includes the round index), the same way the arena's
  // 'arena3' ref relies on credit()'s own 10-second bucket rather than on
  // the ref string alone — two different rounds are always more than 10s
  // apart, but the SAME round for the SAME player must never be paid twice.
  socket.data._trGrantReward = async (amount, ref) => {
    const id = pid();
    if (!id || !(amount > 0)) return 0;
    try {
      await payTx(id, async (t) => {
        await credit(t, id, 'nexum', amount, ref);
        await s.pushBalances(t);
        _recordPayout(id, ref, { currency: 'nexum', amount });
      });
      return amount;
    } catch (err) { _report(ref, err, id); return 0; }
  };

  // Co-op boss: Liberty plus one safe-enhancement stone — each of the two
  // participants gets this, each in their own transaction.
  socket.data._grantCoopBossReward = async () => {
    const id = pid();
    if (!id) return null;
    try {
      return await payTx(id, async (t) => {
        const bal = await credit(t, id, 'nexum', COOP_BOSS_NEXUM, 'coop');
        const g = await grantItems(t, id, [{ id: COOP_BOSS_ITEM, qty: 1 }]);
        const { given, missed } = g;
        await s.pushBalances(t);
        if (given.length) await s.pushItems(t);
        _recordPayout(id, 'coop', { currency: 'nexum', amount: COOP_BOSS_NEXUM, ...g });
        return {
          nexum: COOP_BOSS_NEXUM, balance: bal && bal.balance,
          items: given, missed, delivered: missed.length === 0,
        };
      });
    } catch (err) { return _report('coop', err, id); }
  };
}

// Логово боссов: the day's kill and the reward in ONE transaction. The kill
// is counted first (progression.takeAttempt under the daily cap) — refused
// means the day's kill was already used, from this or another session, and
// nothing is paid; anything throwing after it rolls the count back too, so a
// failed payout never costs the player their kill for the day.
function attachBossLair(socket, s, pid) {
  socket.data._grantBossLairReward = async (level) => {
    const id = pid();
    if (!id) return null;
    try {
      return await payTx(id, async (t) => {
        const took = await progression.takeAttempt(t, id, 'bosslair', BOSS_LAIR_DAILY_KILLS);
        if (!took) return { counted: false, items: [], missed: [] };
        const list = bossLairReward(level).map(it => {
          const def = CRAFT_MATS.find(m => m.id === it.id);
          return { ...it, name: def ? def.name : it.id, img: def ? def.img : null };
        });
        const g = await grantItems(t, id, list);
        // The kill opens the next boss — in the same transaction as the count.
        const maxKilled = await progression.recordBossLairKill(t, id, level);
        if (g.given.length) await s.pushItems(t);
        _recordPayout(id, 'bosslair', { level, ...g });
        return { counted: true, items: g.given, missed: g.missed, killsLeft: took.left, maxKilled };
      });
    } catch (err) { return _report('bosslair', err, id); }
  };
}

// Зеркальный зал: награда раунда (MIRROR_ROUNDS[i].reward) — каждому живому
// в зале, когда пала последняя копия (server/game/mirror.js). Раунд — один
// раз за забег: runId+раунд в _paid, повторный вызов ничего не даст.
function attachMirror(socket, s, pid) {
  const _paid = new Set();
  socket.data._grantMirrorReward = async (roundIdx, runId) => {
    const id = pid();
    const { MIRROR_ROUNDS } = require('../shared/definitions');
    const row = MIRROR_ROUNDS[roundIdx];
    if (!id || !row) return null;
    const key = `${runId}:${roundIdx}`;
    if (_paid.has(key)) return null;
    _paid.add(key);
    try {
      return await payTx(id, async (t) => {
        const list = row.reward.map(it => {
          const def = CRAFT_MATS.find(m => m.id === it.id);
          return { ...it, name: def ? def.name : it.id, img: def ? def.img : null };
        });
        const g = await grantItems(t, id, list);
        if (g.given.length) await s.pushItems(t);
        _recordPayout(id, 'mirror', { round: roundIdx + 1, ...g });
        return { items: g.given, missed: g.missed };
      });
    } catch (err) { return _report('mirror', err, id); }
  };
}

function _report(mode, err, playerId) {
  console.error(`[mode-reward:${mode}]`, err);
  ops.alertError(`modeReward.${mode}`, `Не удалось выплатить награду (${mode})`, err, { playerId });
  return null;
}

module.exports = { attach, grantItems, COOP_BOSS_NEXUM, COOP_BOSS_ITEM };
