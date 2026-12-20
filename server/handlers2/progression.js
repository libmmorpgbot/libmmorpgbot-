'use strict';
// ── Skills, quests, season, VIP, empower ────────────────────────────────────
// Everything a player accumulates that is not an item or a balance. The shape
// is the same as everywhere else in handlers2: the client asks, the server
// decides, the answer is pushed back from the database.
//
// One thing recurs here more than anywhere: a REQUEST is not a RESULT. The old
// handlers took the outcome from the client in several places — which skill
// level was reached, which quest was complete, which VIP tier was earned — and
// checked it afterwards. Here the client sends "I want to study Q" and the
// server counts the books, rolls the chance and applies the level. There is no
// outcome to send.

const players = require('../db/repos/players');
const progression = require('../db/repos/progression');
const items = require('../db/repos/items');
const runes = require('../db/repos/runes');
const shopRepo = require('../db/repos/shop');
const friendship = require('../db/repos/friendship');
const friendCards = require('../friend-cards');
const consumables = require('../db/repos/consumables');
const {
  SKILL_MAX_LEVEL, PASSIVE_MAX_LEVEL, EMPOWER_LEVEL, EMPOWER_BONUS_SP,
  EMPOWER_MAX, empowerCostFor, UPGRADE_RESET_COST, SKILL_UPGRADE_CHANCE,
  SEASON_EMPOWER_POINTS, seasonActive,
  SKILL_STUDY_COST, SKILL_UPGRADE_COST, ADV_SKILL_STUDY_COST, ADV_SKILL_UPGRADE_COST, ADV_SKILL_UPGRADE_CHANCE,
  skillBookId, advSkillBookId, passiveBookId, _vipLevelItems,
  FOREIGN_SKILL_KEY,
  SEASON_RATING_MIN_POINTS, PAST_SEASON, prizeSeasonShown, prizeSeasonClaimable,
  SEASON_FARM_KILL_TARGET, SEASON_FARM_KILL_POINTS,
  SEASON_FARM2_KILL_TARGET, SEASON_FARM2_KILL_POINTS,
  SEASON_FARM_HIGH_KILL_TARGET, SEASON_FARM_HIGH_KILL_POINTS, DISASSEMBLE_BATCH_MAX,
  FROST_TASK_URL_MAX, FROST_TASK_PHOTO_MAX,
} = require('../../shared/definitions');
const shop = require('../shop');
const ach = require('../achievements');

const SLOTS = new Set(['Q', 'W', 'E', 'R']);
// ── why the guards below fail instead of returning ──────────────────────────
// act() writes the success row when the handler does not throw, so every bare
// `return;` in this file recorded a skill studied, a quest claimed, a package
// bought — none of which happened. Books and GRAM are the two things players
// ask about most often, and the log answered both with a row that says the
// transaction went through.
const fail = (msg, code) => { throw Object.assign(new Error(msg), { userMessage: msg, code }); };

module.exports = function registerProgression(s, safeOn) {
  const pushAfterStat = async (t) => { await s.pushProgress(t); await s.pushStats(t); };

  // ── studying ─────────────────────────────────────────────────────────────
  // The book is consumed and the level applied in ONE transaction. The old
  // version's "my passive rolled back" reports came from these being two
  // steps: the book was spent, the level was written into a client-owned map,
  // and a save arriving from a stale client wrote the old map back over it.
  // ── the price is in shared/definitions.js, and both sides must read it ───
  // The client greys the button out until you hold SKILL_STUDY_COST (1),
  // SKILL_UPGRADE_COST (2) or ADV_SKILL_STUDY_COST (5) copies of the book, and
  // then shows the count going down by that many. Every handler here charged
  // exactly one, so an advanced skill cost five books on screen and one in the
  // database — the panel and the bag disagreed from the moment of the click,
  // which is what "я активировал, а книги на месте / навыка нет" describes
  // from either side of the discrepancy.
  // chance === null means "always succeeds" (learnSkill, learnAdvSkill).
  // Passives roll it like upgradeSkill does: the book is spent either way,
  // the level only advances on success.
  async function study(t, pid, kind, key, bookId, max, cost = SKILL_STUDY_COST, chance = null) {
    const current = (await players.skillsOf(t, pid));
    const map = kind === 'passive' ? current.passiveLevels : current.skillLevels;
    if ((map[key] || 0) >= max) fail('Уже максимальный уровень', 'maxed');

    await items.lockPlayer(t, pid);
    if (!await items.removeQty(t, pid, bookId, cost)) {
      fail(`Нужно книг: ${cost}`, 'no_book');
    }

    if (chance !== null) {
      // crypto, not Math.random: this decides whether a book is consumed for
      // nothing, and a book is a tradeable item.
      const success = require('crypto').randomInt(1e6) / 1e6 < chance;
      if (!success) return { changed: false, level: null };
    }

    const res = await players.bumpSkill(t, pid, kind, key);
    if (!res.changed) fail('Уже максимальный уровень', 'maxed');
    return res;
  }

  safeOn('learnSkill', ({ key } = {}) => s.act('learnSkill', 'progressError', async (t, pid) => {
    if (!SLOTS.has(key)) fail('Неизвестный навык', 'bad_slot');
    const prog = await players.progressOf(t, pid);
    if (!prog.charClass) fail('Сначала выберите класс', 'no_class');
    await study(t, pid, 'skill', key, skillBookId(prog.charClass, key), SKILL_MAX_LEVEL);
    await s.pushItems(t); await pushAfterStat(t);
  }));

  // Upgrading rolls a chance. The roll is the server's — the old client sent
  // whether it succeeded.
  safeOn('upgradeSkill', ({ key } = {}) => s.act('upgradeSkill', 'progressError', async (t, pid) => {
    if (!SLOTS.has(key)) fail('Неизвестный навык', 'bad_slot');
    const prog = await players.progressOf(t, pid);
    if (!prog.charClass) fail('Сначала выберите класс', 'no_class');

    await items.lockPlayer(t, pid);
    const bookId = skillBookId(prog.charClass, key);
    if (!await items.removeQty(t, pid, bookId, SKILL_UPGRADE_COST)) {
      fail(`Нужно книг: ${SKILL_UPGRADE_COST}`, 'no_book');
    }

    // crypto, not Math.random: this decides whether a book is consumed for
    // nothing, and a book is a tradeable item.
    const chance = typeof SKILL_UPGRADE_CHANCE === 'number' ? SKILL_UPGRADE_CHANCE : 0.5;
    const success = require('crypto').randomInt(1e6) / 1e6 < chance;

    let level = null;
    if (success) {
      const r = await players.bumpSkill(t, pid, 'skill', key);
      level = r.level;
    }
    await s.pushItems(t); await pushAfterStat(t);
    // The book is spent either way — that is the cost of the attempt, and
    // saying so explicitly is what stops "it ate my book" being a bug report.
    s.socket.emit('upgradeRolled', { kind: key, ok: success, level });
  }));

  // ── пятый слот: заимствованная способность ──────────────────────────────
  // Нет learnForeignSkill — способность никогда не выбор игрока: её кладёт
  // ТОЛЬКО джекпот переработки легендарной оружейной руны (repos/runes.js's
  // _rollBonusSkill, RUNE_REROLL_BONUS_SKILL_CHANCE, shared/definitions.js),
  // и живёт она в самой руне, не здесь. Апгрейд — тот же book/chance путь,
  // что и у upgradeSkill выше, только адресат (repos/runes.js's
  // upgradeBonusSkill находит сам, по надетому оружию) не приходит от
  // клиента: спрашивать «чей слот» бессмысленно, слот всегда один.
  safeOn('upgradeForeignSkill', () => s.act('upgradeForeignSkill', 'progressError', async (t, pid) => {
    const res = await runes.upgradeBonusSkill(t, pid);
    await s.pushItems(t); await pushAfterStat(t);
    s.socket.emit('upgradeRolled', { kind: FOREIGN_SKILL_KEY, ok: res.ok, level: res.level });
  }));

  safeOn('learnPassive', ({ id } = {}) => s.act('learnPassive', 'progressError', async (t, pid) => {
    if (typeof id !== 'string' || !id) fail('Не выбран пассивный навык', 'bad_passive');
    await study(t, pid, 'passive', id, passiveBookId(id), PASSIVE_MAX_LEVEL);
    await s.pushItems(t); await pushAfterStat(t);
  }));

  // Studying a passive costs one book and always succeeds, same as
  // learnSkill; raising it costs two and rolls SKILL_UPGRADE_CHANCE, same as
  // upgradeSkill — the book is spent on the attempt, not the outcome.
  safeOn('upgradePassive', ({ id } = {}) => s.act('upgradePassive', 'progressError', async (t, pid) => {
    if (typeof id !== 'string' || !id) fail('Не выбран пассивный навык', 'bad_passive');
    const res = await study(t, pid, 'passive', id, passiveBookId(id), PASSIVE_MAX_LEVEL,
      SKILL_UPGRADE_COST, SKILL_UPGRADE_CHANCE);
    await s.pushItems(t); await pushAfterStat(t);
    s.socket.emit('upgradeRolled', { kind: 'passive', ok: res.changed, level: res.level });
  }));

  // ── таланты (shared/definitions.js TALENT_TREES, repos/talents.js) ──────
  // Очко таланта — предмет, тратится на узел; свиток забвения сбрасывает
  // дерево текущего класса и возвращает очки предметами.
  const talentsRepo = require('../db/repos/talents');
  safeOn('talentLearn', ({ node } = {}) => s.act('talentLearn', 'progressError', async (t, pid) => {
    if (typeof node !== 'string' || !node || node.length > 64) fail('Не выбран талант', 'bad_node');
    const r = await talentsRepo.learn(t, pid, node);
    await s.pushItems(t); await pushAfterStat(t);
    s.socket.emit('talentLearned', { node: r.node, rank: r.rank });
  }));
  safeOn('talentReset', () => s.act('talentReset', 'progressError', async (t, pid) => {
    const r = await talentsRepo.reset(t, pid);
    await s.pushItems(t); await pushAfterStat(t);
    s.socket.emit('talentResetDone', { refunded: r.refunded });
  }));

  safeOn('learnAdvSkill', ({ key } = {}) => s.act('learnAdvSkill', 'progressError', async (t, pid) => {
    if (!SLOTS.has(key)) fail('Неизвестный навык', 'bad_slot');
    const prog = await players.progressOf(t, pid);
    if (!prog.charClass) fail('Сначала выберите класс', 'no_class');
    await items.lockPlayer(t, pid);
    if (!await items.removeQty(t, pid, advSkillBookId(prog.charClass, key), ADV_SKILL_STUDY_COST)) {
      fail(`Нужно книг продвинутого навыка: ${ADV_SKILL_STUDY_COST}`, 'no_book');
    }
    await players.setSkillLevel(t, pid, 'adv_learned', key, 1);
    await s.pushItems(t); await pushAfterStat(t);
  }));

  // Улучшение продвинутого навыка: 1-10, как обычный. Книга продвинутого
  // навыка тратится на попытку; уровень растёт при удаче (ADV_SKILL_UPGRADE_
  // CHANCE). Ответ — тот же 'upgradeRolled', что у обычного навыка.
  safeOn('upgradeAdvSkill', ({ key } = {}) => s.act('upgradeAdvSkill', 'progressError', async (t, pid) => {
    if (!SLOTS.has(key)) fail('Неизвестный навык', 'bad_slot');
    const prog = await players.progressOf(t, pid);
    if (!prog.charClass) fail('Сначала выберите класс', 'no_class');
    const cur = await players.skillsOf(t, pid);
    if (!cur.advSkillLearned[key]) fail('Продвинутый навык не изучен', 'not_learned');
    if ((cur.advSkillLevels[key] || 1) >= SKILL_MAX_LEVEL) fail('Уже максимальный уровень', 'maxed');
    await items.lockPlayer(t, pid);
    if (!await items.removeQty(t, pid, advSkillBookId(prog.charClass, key), ADV_SKILL_UPGRADE_COST)) {
      fail(`Нужно книг продвинутого навыка: ${ADV_SKILL_UPGRADE_COST}`, 'no_book');
    }
    const success = require('crypto').randomInt(1e6) / 1e6 < ADV_SKILL_UPGRADE_CHANCE;
    let level = null;
    if (success) level = (await players.bumpSkill(t, pid, 'adv_learned', key)).level;
    await s.pushItems(t); await pushAfterStat(t);
    s.socket.emit('upgradeRolled', { kind: 'adv:' + key, ok: success, level });
  }));

  // Which variant is active decides which damage multiplier the server applies
  // in combat, so it is stored rather than trusted per-cast.
  safeOn('toggleAdvSkill', ({ key } = {}) => s.act('toggleAdvSkill', 'progressError', async (t, pid) => {
    if (!SLOTS.has(key)) return;
    const cur = await players.skillsOf(t, pid);
    if (!cur.advSkillLearned[key]) fail('Продвинутый навык не изучен', 'not_learned');
    await players.setSkillLevel(t, pid, 'adv_active', key, cur.advSkillActive[key] ? 0 : 1);
    await pushAfterStat(t);
  }));

  // ── quests ───────────────────────────────────────────────────────────────
  // The counters are server-written from events the server already sees. The
  // client used to hold them, so it could report the whole 60-quest chain
  // complete in one packet.
  safeOn('claimQuest', ({ idx } = {}) => s.act('claimQuest', 'questClaimError', async (t, pid) => {
    const i = Math.floor(Number(idx));
    if (!Number.isSafeInteger(i) || i < 0) fail('Задание не найдено', 'bad_quest');
    // Same rule as every other item-granting transaction in this file (see
    // :52, :77, :119, :252) — this one was the exception, and the reward loop
    // below inserts.
    await items.lockPlayer(t, pid);
    const res = await progression.claimQuest(t, pid, i);

    const r = res.reward || {};
    if (r.gold > 0) {
      await require('../db/repos/money').credit(t, pid, 'gold', r.gold,
        { reason: 'quest', refType: 'quest', refId: String(i), idemKey: `quest:${pid}:${i}:gold` });
    }
    if (r.xp > 0) await players.grantXp(t, pid, r.xp);
    for (const itemId of (r.items || [])) {
      if (await items.hasRoomFor(t, pid, itemId)) {
        await items.add(t, pid, itemId, { source: 'quest', sourceRef: 'q' + i });
      }
    }
    await s.pushItems(t); await s.pushBalances(t); await pushAfterStat(t);
    s.socket.emit('questClaimed', { idx: i, nextIdx: res.nextIdx, reward: r });
  }));

  // ── special quests ───────────────────────────────────────────────────────
  // The failure here needs its own event, not the shared error toast: the
  // client DISABLES the quest button on click and only ever re-enables it from
  // 'specialQuestError', keyed by questId. A generic toast leaves the button
  // dead for the rest of the session.
  safeOn('completeSpecialQuest', ({ questId } = {}) =>
    s.act('completeSpecialQuest', 'questClaimError', async (t, pid) => {
      const id = Math.floor(Number(questId));
      if (!Number.isSafeInteger(id) || id <= 0) {
        // The button-specific event first, because that is what re-enables it,
        // and THEN a throw — returning here left act() believing the quest had
        // been completed and paid, which is the one thing that must not be in
        // the log for a reward that was never granted. Same order as the catch
        // at the bottom of this handler.
        s.socket.emit('specialQuestError', { questId: String(questId || ''), reason: 'not_found' });
        fail('Задание не найдено', 'not_found');
      }
      try {
        // The account lock first, as claimQuest above already does. grantXp
        // now rewrites players.bm on a level-up, so this transaction ends by
        // touching the players row after player_progress — the reverse of the
        // order the kill path takes them in, and a lock cycle is the one thing
        // lockPlayer's "FIRST statement" rule exists to rule out.
        await items.lockPlayer(t, pid);
        const res = await progression.claimSpecialQuest(t, pid, id);
        if (res.xp > 0) await players.grantXp(t, pid, res.xp);
        await s.pushBalances(t); await pushAfterStat(t);
        // `reward` is the shape onSpecialQuestDone reads (js/quests.js): it
        // adds reward.nexum to the displayed Liberty balance. Spreading the
        // repo's flat {gold, xp, nexum} left it undefined.
        s.socket.emit('specialQuestDone', {
          questId: id, reward: { gold: res.gold, xp: res.xp, nexum: res.nexum },
          alreadyDone: false, ...res,
        });
      } catch (err) {
        s.socket.emit('specialQuestError', { questId: String(id), reason: err.code || 'server_error' });
        throw err;   // act() still reports it and rolls the transaction back
      }
    }));

  // ── VIP ──────────────────────────────────────────────────────────────────
  // The tiers are cleared and the items granted in one statement + one
  // transaction. The old version read the pending array, awaited, then cleared
  // it, and the gap between handed out the whole set twice.
  safeOn('claimVipRewards', () => s.act('claimVipRewards', 'gramShopError', async (t, pid) => {
    const prog = await players.progressOf(t, pid);
    const cls = prog.charClass || 'lev';
    const res = await progression.claimVip(t, pid, tier => shop._vipLevelItems(tier, cls));
    // Nothing pending is a refusal, not a claim. Logged as one, so a second
    // press of a stale button cannot be mistaken later for a second payout.
    if (!res.tiers.length) fail('Нечего получать — все награды VIP уже забраны', 'nothing_pending');

    // Gold rides along with the tiers, keyed so a retry cannot pay twice.
    let gold = 0;
    for (const tier of res.tiers) gold += shop._vipGoldReward(tier) || 0;
    if (gold > 0) {
      await require('../db/repos/money').credit(t, pid, 'gold', gold, {
        reason: 'vip_claim', refType: 'vip', refId: res.tiers.join(','),
        idemKey: `vip_claim:${pid}:${res.tiers.join('-')}`,
      });
    }
    await s.refreshVip(t);
    await s.pushItems(t); await s.pushBalances(t); await pushAfterStat(t);
    const inv = await require('../db/repos/items').inventoryOf(t, pid);
    s.socket.emit('vipRewardsClaimed', {
      newInventory: inv.inventory, goldAdded: gold, vipPending: [],
    });
  }));

  // Остатки ограниченных товаров магазина (штук на сервере, покупок за
  // неделю) — витрина спрашивает при открытии и после каждой покупки.
  safeOn('gramShopLimits', () => s.act('gramShopLimits', 'gramShopError', async (t, pid) => {
    s.socket.emit('gramShopLimits', await shopRepo.limitsOf(t, pid));
  }));

  safeOn('vipSync', () => s.act('vipSync', 'gramShopError', async (t, pid) => {
    const v = await progression.vipOf(t, pid);
    s.socket.emit('vipUpdate', { level: v.level, deposited: v.deposited, pending: v.pending });
  }));

  // ── season ───────────────────────────────────────────────────────────────
  // Indexed by (season, points DESC) WHERE points > 0, so this is an index
  // scan. The Mongo version sorted the whole collection in memory on every
  // call — from a handler any client may fire.
  safeOn('seasonRating', () => s.act('seasonRating', 'seasonError', async (t, pid) => {
    // `list`, not `board`. The renderer reads `r.list` (_seasonRatingHTML,
    // js/ui.js) and its own fallback shape is `{ list: [], me: null }` — so
    // the season table drew an empty list for everybody, and the "нет игроков"
    // line under a threshold nobody could see themselves against.
    //
    // The client takes this payload WHOLE (`_seasonRating = data`), which is
    // why dev/reply-shape-check.js could not see the mismatch: it compares
    // destructured keys, and there are none to compare. That blind spot is
    // now checked separately — see the same file.
    const list = await progression.seasonBoard(t, {
      // Season 3: top 20, matching SEASON_PRIZES' own length — every row the
      // leaderboard can show is a row someone is owed a prize for.
      limit: 20,
      // The board must agree with the threshold printed above it. It defaulted
      // to 1, so the panel said "нужно 5000 очков" and then listed players
      // with one.
      minPoints: SEASON_RATING_MIN_POINTS,
    });
    const mine = await progression.seasonOf(t, pid);
    // seasonOf doesn't carry char_class either (same reasoning as username
    // below) — the class icon next to a nickname needs it too (owner's own
    // ask: round class icons in the rating), so it's read the same way any
    // other class-gated action already does (server/handlers2/items.js).
    const myProg = await players.progressOf(t, pid);
    s.socket.emit('seasonRatingData', {
      list,
      // seasonOf returns the player's season row and knows nothing about
      // names, so `me.username` was undefined: the player's own line rendered
      // blank, and "am I already in the list" compared undefined against every
      // row. The session is the only thing here that knows who this is.
      me: { ...mine, username: s.username, charClass: myProg && myProg.charClass },
      // Printed by the panel. It had a hardcoded 5000 as a fallback, which was
      // right by luck; changing the constant would have made the panel lie.
      minPoints: SEASON_RATING_MIN_POINTS,
    });
  }));

  // ── season ───────────────────────────────────────────────────────────────
  // "Итоги" screen the ended Сезон tab links to — top 20 (cash places 1-10
  // plus the VIP places 11-20), with whatever distributeSeasonPrizes already
  // credited riding along on each cash row. Fetched on demand like
  // seasonRating above, for the same reason: it is a database query, not
  // something worth pushing to everyone on every tick.
  safeOn('seasonWinners', () => s.act('seasonWinners', 'seasonError', async (t, pid) => {
    const season = prizeSeasonShown();
    const list = await progression.seasonWinners(t, season, pid);
    s.socket.emit('seasonWinnersData', { list, season });
  }));

  // Победитель прошлого сезона забирает свою награду в GRAM. После — список
  // приходит заново, и кнопки в его строке больше нет.
  safeOn('seasonClaimPrize', ({ season } = {}) => s.act('seasonClaimPrize', 'seasonError', async (t, pid) => {
    // Сезон — тот, чей список у игрока на экране; сервер сам решает, можно ли.
    const want = Number(season) || prizeSeasonShown();
    if (!prizeSeasonClaimable(want)) fail('Награды этого сезона пока недоступны', 'not_ended');
    const res = await progression.claimSeasonPrize(t, pid, want);
    await s.pushBalances(t);
    s.socket.emit('seasonPrizeClaimed', res);
    const shown = prizeSeasonShown();
    const list = await progression.seasonWinners(t, shown, pid);
    s.socket.emit('seasonWinnersData', { list, season: shown });
  }));

  // ── достижения ───────────────────────────────────────────────────────────
  // Окно читает счётчики и забранные награды целиком; что из этого готово к
  // выдаче, клиент решает по тем же ACHIEVEMENTS (shared/definitions.js), а
  // сервер — заново при нажатии (achievements.claim).
  safeOn('achSync', () => s.act('achSync', 'achError', async (t, pid) => {
    s.socket.emit('achState', await ach.stateOf(t, pid));
  }));

  safeOn('achClaim', ({ id } = {}) => s.act('achClaim', 'achError', async (t, pid) => {
    if (typeof id !== 'string' || !id) fail('Не выбрано достижение', 'bad_ach');
    const res = await ach.claim(t, pid, id);
    await s.pushItems(t); await s.pushBalances(t);
    s.socket.emit('achClaimed', { id: res.id, granted: res.granted });
    s.socket.emit('achState', await ach.stateOf(t, pid));
    return res;
  }, r => r && { id: r.id, granted: r.granted.length }));

  // ── season ───────────────────────────────────────────────────────────────
  // Burning destroys gear for points — no gold back, no materials. The old
  // handler could not make the destruction and the award one write, so it
  // chose the lesser of two bad outcomes and documented the choice: award
  // first, because points for a burn that did not happen can be redone, while
  // a burn with no points cannot. Inside a transaction there is no choice.
  safeOn('seasonSync', () => s.act('seasonSync', 'seasonError', async (t, pid) => {
    s.socket.emit('seasonState', await progression.seasonState(t, pid));
  }));

  // ── season ───────────────────────────────────────────────────────────────
  // The farm-zone kill quests' claim button. Kills only ever bump a counter
  // (world.js's onKill); this is the one place they become season points,
  // converting every complete 5000-kill cycle the counter currently covers
  // (each zone's own target/points below) and leaving any partial progress
  // toward the next one — see claimFarmKillPoints's own comment for why it
  // can pay more than one cycle in a single press.
  //
  // Three zones, and the `zone` query key each maps to is NOT the same as
  // its in-game name — see the "ВНИМАНИЕ ПРО ИМЕНА" comment in
  // shared/definitions.js: 'farm2' here is the Элитная фарм-зона, and the
  // player-facing "Фарм зона 2" is 'farmHigh'. Its own branch (and
  // world.js's onKill check for result.farmHigh) didn't exist before this
  // zone was wired in — Room.js already returned the flag on every kill,
  // nothing ever read it, so every kill there paid zero season points.
  const _FARM_ZONES = {
    farm:     { key: 'farmKills',     target: SEASON_FARM_KILL_TARGET,      points: SEASON_FARM_KILL_POINTS },
    farm2:    { key: 'farm2Kills',    target: SEASON_FARM2_KILL_TARGET,     points: SEASON_FARM2_KILL_POINTS },
    farmHigh: { key: 'farmHighKills', target: SEASON_FARM_HIGH_KILL_TARGET, points: SEASON_FARM_HIGH_KILL_POINTS },
  };
  safeOn('seasonClaimFarmKills', ({ zone } = {}) =>
    s.act('seasonClaimFarmKills', 'seasonError', async (t, pid) => {
      const z = Object.hasOwn(_FARM_ZONES, zone) ? _FARM_ZONES[zone] : null;
      if (!z) fail('Неизвестная зона', 'bad_zone');
      const res = await progression.claimFarmKillPoints(t, pid, z.key, z.target, z.points);
      s.socket.emit('seasonFarmClaimed', { zone, cycles: res.cycles, points: res.points, total: res.total });
      s.socket.emit('seasonState', await progression.seasonState(t, pid));
    }));

  // ── Сезон 4: магазин за очки ────────────────────────────────────────────
  // Цена, лимит, наличие очков и место в сумке решает buySeasonShop — внутри
  // той же транзакции, что и списание.
  safeOn('seasonShopBuy', ({ offerId } = {}) => s.act('seasonShopBuy', 'seasonError', async (t, pid) => {
    const res = await progression.buySeasonShop(t, pid, offerId);
    await s.pushItems(t);
    await s.pushProgress(t);
    s.socket.emit('seasonShopBought', res);
    s.socket.emit('seasonState', await progression.seasonState(t, pid));
    return res;
  }, r => r && { offerId: r.offerId, cost: r.cost, bought: r.bought, total: r.total }));

  async function afterBurn(t, pid, res) {
    await s.pushItems(t);
    await s.pushStats(t);
    s.socket.emit('seasonBurned', { burned: res.burned, points: res.points, total: res.total });
    s.socket.emit('seasonState', await progression.seasonState(t, pid));
  }

  safeOn('seasonBurnBook', ({ id, qty } = {}) => s.act('seasonBurnBook', 'seasonBurnError', async (t, pid) => {
    if (typeof id !== 'string' || !id) fail('Не выбрана книга', 'bad_book');
    await afterBurn(t, pid, await progression.burnBooks(t, pid, id, qty));
  }));

  // ── разбор снаряжения ────────────────────────────────────────────────────
  // By identity, resolved against the DATABASE's list — the same guard the old
  // burn-for-points handler used, and for the same reason: disassembling is
  // irreversible, so addressing the wrong slot destroys the wrong item.
  safeOn('itemDisassemble', ({ idx, id, enhance } = {}) => s.act('itemDisassemble', 'itemDisassembleError', async (t, pid) => {
    await items.lockPlayer(t, pid);
    const row = await items.resolveRow(t, pid, { idx, id, enhance }, 'inventory');
    if (!row) fail('Предмет не найден — список обновлён', 'not_found');
    const res = await progression.disassembleItem(t, pid, row);
    await s.pushItems(t);
    await s.pushBalances(t);
    await s.pushStats(t);
    s.socket.emit('itemDisassembled', { liberty: res.liberty, itemId: res.itemId, rarity: res.rarity });
  }));

  // Пачкой — по id строк (rowId из inventorySync). Чужая, надетая или
  // вставленная в гнездо строка через resolveRow не пройдёт и просто
  // пропустится в disassembleMany.
  safeOn('itemDisassembleMany', ({ rowIds } = {}) => s.act('itemDisassembleMany', 'itemDisassembleError', async (t, pid) => {
    if (!Array.isArray(rowIds) || !rowIds.length) fail('Ничего не выбрано', 'empty');
    const uniq = [...new Set(rowIds.map(x => Math.floor(Number(x))).filter(x => Number.isSafeInteger(x) && x > 0))]
      .slice(0, DISASSEMBLE_BATCH_MAX);
    await items.lockPlayer(t, pid);
    const rows = [];
    for (const id of uniq) {
      const row = await items.resolveRow(t, pid, { rowId: id }, 'inventory');
      if (row === id) rows.push(row);
    }
    if (!rows.length) fail('Предметы не найдены — список обновлён', 'not_found');
    const res = await progression.disassembleMany(t, pid, rows);
    await s.pushItems(t);
    await s.pushBalances(t);
    await s.pushStats(t);
    s.socket.emit('itemDisassembled', { liberty: res.liberty, count: res.disassembled, skipped: res.skipped });
    return res;
  }, r => r && { count: r.disassembled, liberty: r.liberty }));

  // Легендарные книги -> по BOOK_DISASSEMBLE_OUT случайных обычных
  // (progression.disassembleBooks). Стопка — по id и количеству.
  safeOn('bookDisassemble', ({ id, qty } = {}) => s.act('bookDisassemble', 'itemDisassembleError', async (t, pid) => {
    if (typeof id !== 'string' || !id) fail('Не выбрана книга', 'bad_book');
    const res = await progression.disassembleBooks(t, pid, id, qty);
    await s.pushItems(t);
    s.socket.emit('bookDisassembled', res);
    return res;
  }, r => r && { count: r.disassembled }));

  // ── the GRAM shop ────────────────────────────────────────────────────────
  safeOn('gramShopBuy', ({ pkgId, petId } = {}) => s.act('gramShopBuy', 'gramShopError', async (t, pid) => {
    if (typeof pkgId !== 'string' || !pkgId) fail('Набор не выбран', 'bad_package');
    const res = await shopRepo.buyPackage(t, pid, pkgId, petId);
    await s.refreshVip(t);       // the package may have moved a VIP tier or bought the ticket
    await s.pushItems(t); await s.pushBalances(t); await s.pushProgress(t); await s.pushStats(t);
    // Купил билет — у него появилась кнопка «Забрать» бонус сезонного билета.
    if (res.seasonTicket) await s.pushSeasonBonusState(t);
    if (pkgId && /^shop_/.test(pkgId)) s.socket.emit('gramShopLimits', await shopRepo.limitsOf(t, pid));
    s.socket.emit('gramShopResult', {
      pkgId: res.pkgId, price: res.price, gold: res.gold, nexum: res.nexum,
      bonusSP: res.bonusSP, seasonTicket: res.seasonTicket,
      items: res.granted.map(g => ({ id: g.itemId, qty: g.qty, enhance: g.enhance })),
      newBalance: res.gramLeft, delivered: true,
    });
    if (res.vip) {
      s.socket.emit('vipUpdate', {
        level: res.vip.level, deposited: res.vip.deposited, pending: res.vip.pending,
      });
    }
    if (res.seasonPoints > 0) {
      const st = await progression.seasonOf(t, pid);
      s.socket.emit('seasonEventDone', { task: 'shop_buy', points: res.seasonPoints, total: st.points });
    }
    return res;
    // ── the only row that is about real money ─────────────────────────────
    // A package is bought with GRAM, and GRAM is bought with TON. "Я купил
    // набор и ничего не пришло" is a payment dispute, and until now the log's
    // answer to it was the word 'gramShopBuy'. Which package, at what price,
    // and what the balance was afterwards are all already in hand here.
  }, r => r && {
    pkgId: r.pkgId, price: r.price, gramLeft: r.gramLeft,
    gold: r.gold, nexum: r.nexum, seasonTicket: r.seasonTicket,
    items: (r.granted || []).map(g => g.itemId),
  }));

  // ── the starter kit ──────────────────────────────────────────────────────
  safeOn('starterBonusClaim', () => s.act('starterBonusClaim', 'starterBonusError', async (t, pid) => {
    await shopRepo.claimStarterBonus(t, pid);
    await s.pushItems(t); await s.pushStats(t);
    s.socket.emit('potionBag', { potionBag: await consumables.potionBagOf(t, pid) });
    // «Награда новичка» — the buff claimStarterBonus just wrote straight into
    // buffs, same as useBuffPotion's own buffSync (server/handlers2/items.js):
    // without it the HUD chip and the client's own recompute() would not see
    // the buff until some unrelated action pushed stats again.
    const prog = await players.progressOf(t, pid);
    s.socket.emit('buffSync', { buffs: consumables.buffsRemaining(prog.buffs) });
    s.socket.emit('starterBonusDone', {});
  }));

  // ── мешок за APK (кнопка «APK» под «Морозом», server/apk.js) ─────────────
  // Пока APK не загружен на сервер, награду не выдаём: «скачать» было бы
  // нечего, а мешок уже ушёл бы.
  safeOn('apkBonusClaim', () => s.act('apkBonusClaim', 'apkBonusError', async (t, pid) => {
    if (!require('../apk').available()) {
      throw Object.assign(new Error('no_apk'), { userMessage: 'APK скоро будет доступен', code: 'no_apk' });
    }
    const r = await shopRepo.claimApkBonus(t, pid);
    await s.pushItems(t);
    s.socket.emit('apkBonusDone', {});
    return r;
  }, r => r && { предметы: (r.granted || []).map(g => g.itemId) }));

  // ── письмо ───────────────────────────────────────────────────────────────
  // Награду выбирает claimMailBonus по сезонному билету из базы; сюда
  // приходит только то, что она выдала. `seasonTicket` в ответе — чтобы
  // клиент показал ту же награду, что легла в инвентарь, а не ту, которую он
  // нарисовал по своему флагу: если билет купили в другой вкладке, эти два
  // мнения расходятся, и правым остаётся сервер.
  // Бонус сезонного билета — по кнопке. Кто может и что дать, решает
  // repos/shop.js (claimSeasonBonus); клиент присылает только просьбу.
  safeOn('seasonBonusClaim', () => s.act('seasonBonusClaim', 'seasonBonusError', async (t, pid) => {
    const res = await shopRepo.claimSeasonBonus(t, pid);
    await s.pushItems(t); await s.pushBalances(t);
    const potionBag = await require('../db/repos/consumables').potionBagOf(t, pid);
    s._sendState(() => {
      s._emitRaw('potionBag', { potionBag });
      s._emitRaw('seasonBonus', { nexum: res.nexum, shards: res.shards, buffPotions: res.buffPotions, cpPotions: res.cpPotions });
      s._emitRaw('seasonBonusState', { available: false });
    });
    return res;
  }, r => r && { liberty: r.nexum, осколки: r.shards, банкиЦП: r.cpPotions }));

  // Награда за технические работы (TECH_BONUS) — по кнопке, один раз на
  // аккаунт; что и кому — repos/shop.js claimTechBonus.
  safeOn('techBonusClaim', () => s.act('techBonusClaim', 'techBonusError', async (t, pid) => {
    const res = await shopRepo.claimTechBonus(t, pid);
    await s.pushItems(t);
    // socket.emit внутри act уходит только после коммита (outbox, session.js).
    s.socket.emit('techBonus', { buffPotions: res.buffPotions, snowflakes: res.snowflakes, mats: res.mats });
    s.socket.emit('techBonusState', { available: false });
    return res;
  }, r => r && { банкиБафов: r.buffPotions, снежинки: r.snowflakes, ...r.mats }));

  safeOn('mailBonusClaim', () => s.act('mailBonusClaim', 'mailBonusError', async (t, pid) => {
    const res = await shopRepo.claimMailBonus(t, pid);
    await s.pushItems(t); await s.pushStats(t);
    s.socket.emit('mailBonusDone', { seasonTicket: res.seasonTicket });
    return res;
  }, r => r && { seasonTicket: r.seasonTicket, items: (r.granted || []).map(g => g.itemId) }));

  // ── «Дружба» и «Комбо дня» ───────────────────────────────────────────────
  // Счётчик друзей, тиры и комбинация — только на сервере
  // (server/db/repos/friendship.js); клиент присылает номер тира, выбранного
  // питомца и свои три догадки, и больше ничего.
  safeOn('friendEventSync', () => s.act('friendEventSync', 'friendEventError', async (t, pid) => {
    s.socket.emit('friendEventData', {
      ...await friendship.friendStatus(t, pid),
      combo: await friendship.comboStatus(t, pid),
    });
  }));

  // «Забрать» — это заявка: награду выдаёт админ кнопкой в карточке
  // (server/friend-cards.js), как заявку на вывод.
  safeOn('friendEventClaim', ({ count, petId } = {}) => s.act('friendEventClaim', 'friendEventError', async (t, pid) => {
    const req = await friendship.requestFriendTier(t, pid, Number(count), typeof petId === 'string' ? petId : null);
    s.socket.emit('friendEventRequested', { count: req.count, status: await friendship.friendStatus(t, pid) });
    // После ответа: карточка уходит админам, когда транзакция уже записана.
    setImmediate(() => { friendCards.postRequest(req).catch(() => {}); });
    return req;
  }, r => r && { тир: r.count, друзей: r.friends, предметы: r.items, liberty: r.nexum, gram: r.gram }));

  safeOn('dailyComboGuess', ({ picks } = {}) => s.act('dailyComboGuess', 'friendEventError', async (t, pid) => {
    const res = await friendship.comboGuess(t, pid, picks);
    if (res.won) { await s.pushItems(t); await s.pushBalances(t); }
    s.socket.emit('dailyComboResult', { ...res, combo: await friendship.comboStatus(t, pid) });
    return res;
  }, r => r && { день: r.day, выбор: r.picks, итог: r.result, выигрыш: r.won }));

  // ── referrals ────────────────────────────────────────────────────────────
  safeOn('getReferrals', () => s.act('getReferrals', 'gramError', async (t, pid) => {
    s.socket.emit('refData', await shopRepo.referralsOf(t, pid));
  }));

  // ── empower (Усиление) and reset ─────────────────────────────────────────
  // Усиление заменило Перерождение. Сбрасывать нечего: уровень, опыт, статы и
  // вложенные улучшения остаются как были, начисляются только EMPOWER_BONUS_SP
  // нераспределённых очков. Цена растёт по тирам от номера усиления, потолок —
  // EMPOWER_MAX; и то, и другое проверяется внутри транзакции репозитория, а не
  // здесь: прочитанный тут счётчик к моменту списания уже может устареть.
  safeOn('empower', () => s.act('empower', 'empowerError', async (t, pid) => {
    // The hub-only rule is geometry, so it stays with the room rather than the
    // repository — but it is checked before anything is consumed.
    if (s.floor !== 1) fail('Усиление доступно только в Зале', 'wrong_floor');
    const prog = await players.progressOf(t, pid);
    const res = await players.empower(t, pid, empowerCostFor(prog.empowers), {
      minLevel: EMPOWER_LEVEL, bonusSp: EMPOWER_BONUS_SP, maxCount: EMPOWER_MAX,
    });
    await s.pushItems(t); await pushAfterStat(t);
    // Только то, что усиление действительно изменило: счётчик и очки. Прежний
    // ответ пересобирал персонажа целиком, потому что перерождение сбрасывало
    // уровень, опыт, кривую и все базовые статы — теперь ни одно из этих полей
    // не двигается, и присылать их значило бы предлагать клиенту переписать
    // себя тем, что он и так знает.
    s.socket.emit('empowerDone', {
      bonusSP: res.bonusSP, keptSP: res.keptSP, empowers: res.empowers,
    });

    // Сезонные очки за усиление. Правила сезона обещают их (панель печатает
    // SEASON_EMPOWER_POINTS отдельной строкой), но начислять их было некому:
    // прежний обработчик перерождения константу не трогал вовсе, и строка в
    // правилах была обещанием, за которым ничего не стояло.
    //
    // В ТОЙ ЖЕ транзакции, что списала материалы и выдала очки навыка: сезон
    // тут — часть той же покупки, и «усиление прошло, а очки не начислились»
    // было бы расхождением ровно того рода, из-за которого весь этот обмен и
    // собран одной транзакцией.
    if (seasonActive()) {
      const total = await progression.addSeasonPoints(t, pid, SEASON_EMPOWER_POINTS);
      if (total != null) {
        s.socket.emit('seasonEventDone',
          { task: 'empower', points: SEASON_EMPOWER_POINTS, total });
      }
    }
  }));

  safeOn('resetUpgrades', () => s.act('resetUpgrades', 'resetUpgradesError', async (t, pid) => {
    const res = await players.resetUpgrades(t, pid, UPGRADE_RESET_COST);
    await s.pushBalances(t); await pushAfterStat(t);
    s.socket.emit('upgradesReset', res);
  }));

  // ── ratings ──────────────────────────────────────────────────────────────
  // bm is a stored column, recomputed whenever stats change, so the board is
  // an index scan rather than thirty numbers derived per row.
  // Контракт этих строк задаёт _renderRatingBody (js/ui.js), и порт разошёлся
  // с ним по КАЖДОМУ полю, кроме имени:
  //
  //   игроки   отдавалось `lvl`, читается `r.level` — «Ур. ${r.level || 1}»,
  //            то есть у всех в таблице стоял 1 уровень;
  //   кланы    отдавалось `members` и `xp`, читается `r.memberCount` и
  //            `r.totalBm` — «undefined участников» и 0 БМ у всех;
  //   своя     строка игрока вне первой полусотни (rank/isSelf/gap) не
  //   строка   отправлялась вовсе, хотя панель её рисует.
  //
  // Имена полей взяты из прежней сборки (server/handlers/questseason.js), а не
  // придуманы заново: панель писалась под неё и не менялась.
  safeOn('getRating', ({ tab } = {}) => s.act('getRating', 'ratingError', async (t, pid) => {
    const { query } = require('../db');
    if (tab === 'codex') {
      // Рейтинг кодекса: по числу закрытых наборов, при равенстве — кто
      // раньше дошёл. Первые десять получают бонус (CODEX_RANK_BONUS).
      const codexRank = require('../codex-rank');
      if (!await codexRank.ready()) return s.socket.emit('ratingData', { tab: 'codex', rows: [] });
      const top = await codexRank.topRows(t, 50);
      const rows = top.map(({ playerId: _pid, ...r }) => r);
      if (!top.some(r => r.playerId === Number(pid))) {
        const me = await codexRank.rankOf(t, pid);
        if (me) rows.push({ ...me, isSelf: true, gap: true });
      }
      return s.socket.emit('ratingData', { tab: 'codex', rows });
    }
    if (tab === 'clans') {
      // По СУММЕ БМ участников, как было раньше. Порт сортировал по clans.xp —
      // счётчику убийств клана, который не говорит о его силе ничего.
      //
      // JOIN, а не LEFT JOIN: клан без участников в таблицу не попадал и в
      // прежней сборке (`if (!clan.members?.length) continue`).
      const { rows } = await query(t, `
        SELECT c.name, c.icon,
               count(m.player_id)::int        AS "memberCount",
               COALESCE(sum(p.bm), 0)::bigint AS "totalBm"
          FROM clans c
          JOIN clan_members m ON m.clan_id = c.id
          JOIN players p      ON p.id = m.player_id AND ${players.realPlayerSql('p')}
         GROUP BY c.id, c.name, c.icon
         ORDER BY "totalBm" DESC, c.id
         LIMIT 50`);
      // sum() по bigint приходит из pg СТРОКОЙ, а панель зовёт .toLocaleString()
      // — на строке он вернёт её как есть, без разделителей разрядов.
      return s.socket.emit('ratingData', {
        tab: 'clans',
        rows: rows.map(r => ({ ...r, totalBm: Number(r.totalBm) })),
      });
    }
    const { rows } = await query(t, `
      SELECT p.username, p.bm, pr.lvl AS level, pr.char_class AS "charClass"
        FROM players p JOIN player_progress pr ON pr.player_id = p.id
       WHERE ${players.realPlayerSql('p')} AND p.bm > 0
       ORDER BY p.bm DESC, p.id LIMIT 50`);
    // Своя строка, если игрока нет в полусотне: место считается запросом, а не
    // берётся из кэша таблицы — это единственное число в панели, за которым
    // человек следит, и оно должно быть сегодняшним.
    if (!rows.some(r => r.username === s.username)) {
      const { rows: me } = await query(t, `
        SELECT p.username, p.bm, pr.lvl AS level, pr.char_class AS "charClass",
               (SELECT count(*) FROM players q
                 WHERE ${players.realPlayerSql('q')} AND q.bm > p.bm)::int + 1 AS rank
          FROM players p JOIN player_progress pr ON pr.player_id = p.id
         WHERE p.id = $1`, [pid]);
      if (me.length) rows.push({ ...me[0], isSelf: true, gap: true });
    }
    s.socket.emit('ratingData', { tab: 'players', rows });
  }));

  // Вкладка «Элитный» в HUD: кто сколько элитных монстров убил. Полсотни
  // лучших и своя строка отдельно — как у основного рейтинга выше.
  safeOn('eliteRating', () => s.act('eliteRating', 'eliteRatingError', async (t, pid) => {
    const { query } = require('../db');
    const { rows } = await query(t, `
      SELECT p.username, ek.kills, pr.lvl AS level, pr.char_class AS "charClass"
        FROM elite_kills ek
        JOIN players p          ON p.id = ek.player_id
        JOIN player_progress pr ON pr.player_id = p.id
       WHERE ek.kills > 0
       ORDER BY ek.kills DESC, ek.last_kill_at, p.id
       LIMIT 50`);
    const { rows: me } = await query(t, `
      SELECT ek.kills,
             (SELECT count(*) FROM elite_kills q
               WHERE q.kills > ek.kills
                  OR (q.kills = ek.kills AND q.last_kill_at < ek.last_kill_at))::int + 1 AS rank
        FROM elite_kills ek
       WHERE ek.player_id = $1`, [pid]);
    // Состояние события для таймера и строки «где сейчас»: на каком этаже
    // жив монстр (ключ этажа) и когда появится следующий.
    s.socket.emit('eliteRatingData', {
      status: require('../game/elite').publicStatus(),
      rows: rows.map(r => ({ ...r, kills: Number(r.kills) })),
      me: me.length ? { kills: Number(me[0].kills), rank: me[0].rank } : { kills: 0, rank: null },
    });
  }));

  // «Мороз»: где снеговик и когда следующий, место игрока и рейтинг мороза
  // (repos/frost.js) — одним пакетом для окна «Мороз». Заодно доставляет
  // снежинки, не влезшие в рюкзак раньше (frost.deliverPending).
  safeOn('frostRating', () => s.act('frostRating', 'frostRatingError', async (t, pid) => {
    const frost = require('../db/repos/frost');
    const got = await frost.deliverPending(t, pid);
    if (got.delivered > 0) await s.pushItems(t);
    const res = await frost.top(t, pid);
    s.socket.emit('frostRatingData', { ...res, delivered: got.delivered,
      status: require('../game/snowman').publicStatus(), shop: await frost.shopState(t, pid),
      rush: require('../game/snowrush').publicStatus(),
      tasks: await require('../db/repos/frosttasks').state(t, pid) });
  }));
  safeOn('snowRushStatus', () => {
    s.socket.emit('snowRush', require('../game/snowrush').publicStatus());
  });
  // Задания «Мороза» (repos/frosttasks.js). Ежедневные выполняются сами
  // (чат LIBERTY 🗽 — server/routes/tg-webhook.js, стикер и вещь в чате — свои
  // обработчики), здесь только «забрать». Еженедельные — ссылка на комментарий,
  // её проверяет админ в Telegram (server/snow-proof-cards.js).
  safeOn('frostTaskClaim', ({ id } = {}) => s.act('frostTaskClaim', 'frostTaskError', async (t, pid) => {
    const ft = require('../db/repos/frosttasks');
    const res = await ft.claim(t, pid, String(id || ''));
    if (res.delivered > 0 || res.skin) await s.pushItems(t);
    s.socket.emit('frostTaskDone', { taskId: res.taskId, qty: res.qty, pending: res.pending || 0, skin: res.skin, tasks: await ft.state(t, pid) });
    return res;
  }, r => r && { задание: r.taskId, снежинки: r.qty }));
  // Еженедельное: ссылка на комментарий + его фото (скриншот). Фото — data URL
  // JPEG (клиент сжимает); в базе только заявка со ссылкой, фото уходит
  // админам в Telegram (server/snow-proof-cards.js), где его и проверяют.
  safeOn('frostTaskLink', ({ id, url, image } = {}) => s.act('frostTaskLink', 'frostTaskError', async (t, pid) => {
    const link = typeof url === 'string' ? url.trim() : '';
    if (link.length > FROST_TASK_URL_MAX) {
      throw Object.assign(new Error('bad_url'), { userMessage: 'Слишком длинная ссылка', code: 'bad_url' });
    }
    const m = typeof image === 'string' && /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(image);
    if (!m) throw Object.assign(new Error('no_photo'), { userMessage: 'Прикрепите фото (скриншот) комментария', code: 'no_photo' });
    const buf = Buffer.from(m[2], 'base64');
    if (buf.length < 2000) throw Object.assign(new Error('small'), { userMessage: 'Фото слишком маленькое', code: 'bad_image' });
    if (buf.length > FROST_TASK_PHOTO_MAX) throw Object.assign(new Error('big'), { userMessage: 'Фото слишком большое', code: 'bad_image' });
    const ft = require('../db/repos/frosttasks');
    const res = await ft.submit(t, pid, String(id || ''), link);
    s.socket.emit('frostTaskSent', { taskId: res.taskId, tasks: await ft.state(t, pid) });
    const r = { playerId: pid, username: s.username, telegramId: s.telegramId, url: res.url, taskId: res.taskId, period: res.period };
    setImmediate(() => { require('../snow-proof-cards').postProof(r, buf).catch(() => {}); });
    return { ...res, bytes: buf.length };
  }, r => r && { задание: r.taskId, ссылка: r.url, фото: r.bytes }));
  // Магазин снежинок (repos/frost.js buy). Снежинки и товар — свежим рюкзаком,
  // очки навыков — свежими статами; крутка — тем же gachaResult, что баннер.
  safeOn('frostShopBuy', ({ id, qty } = {}) => s.act('frostShopBuy', 'frostShopError', async (t, pid) => {
    if (typeof id !== 'string') throw Object.assign(new Error('bad_offer'), { userMessage: 'Товар не выбран', code: 'bad_offer' });
    const res = await require('../db/repos/frost').buy(t, pid, id, qty);
    await s.pushItems(t);
    if (res.bonusSP) { await s.pushProgress(t); await s.pushStats(t); }
    if (res.gacha) {
      // «Мороз»: ежедневное «купить скин за снежинки» — как покупки за Liberty / GRAM.
      if (await require('../db/repos/frosttasks').mark(t, pid, 'buy_snow')) s.socket.emit('frostTaskReady', { taskId: 'buy_snow' });
      await s.pushBalances(t);
      s.socket.emit('gachaResult', { ...res.gacha, state: await require('../db/repos/skins').stateOf(t, pid) });
    }
    s.socket.emit('frostShopResult', { offerId: res.offerId, qty: res.qty, spent: res.spent,
      item: res.item || null, itemQty: res.itemQty || 0, bonusSP: res.bonusSP || 0, gacha: !!res.gacha, shop: res.shop });
    return res;
  }, r => r && { offer: r.offerId, qty: r.qty, spent: r.spent }));
  // Только состояние снеговика — для кнопки в HUD при входе.
  safeOn('snowmanStatus', () => {
    s.socket.emit('snowmanStatus', require('../game/snowman').publicStatus());
  });

  // Рейтинг турнира — каждый, кто играл в сетке: +1 за любую победу в матче,
  // +5 за победу в турнире (repos/tournament.js). Вместе с таблицей — место
  // самого игрока, даже если он ниже первой сотни.
  safeOn('getTournamentRating', () => s.act('getTournamentRating', 'tournamentRatingError', async (t, pid) => {
    const res = await require('../db/repos/tournament').top(t, pid);
    s.socket.emit('tournamentRatingData', res);
  }));
};
