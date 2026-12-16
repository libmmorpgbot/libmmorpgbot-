'use strict';
// ── Скины и гача ────────────────────────────────────────────────────────────
// skinsSync — коллекция, надетый скин и гарант (окно «Скины»).
// gachaRoll — крутка баннера ×1/×10 (repos/skins.js), после неё свежие
//             балансы, а если поднялась звезда надетого скина — и статы.
// skinEquip — надеть скин из коллекции или снять (skinId = null).
const skins = require('../db/repos/skins');
const progression = require('../db/repos/progression');
const { skinById, wskinById, GACHA_BANNERS } = require('../../shared/definitions');

const fail = (msg, code) => { throw Object.assign(new Error(code || msg), { userMessage: msg, code }); };

module.exports = function registerSkins(s, safeOn, deps) {
  safeOn('skinsSync', () => s.act('skinsSync', 'skinError', async (t, pid) => {
    s.socket.emit('skinsState', await skins.stateOf(t, pid));
  }));

  safeOn('gachaRoll', ({ banner, count } = {}) => s.act('gachaRoll', 'skinError', async (t, pid) => {
    if (typeof banner !== 'string') fail('Не выбран призыв', 'bad_banner');
    const res = await skins.roll(t, pid, banner, Number(count) === 10 ? 10 : 1);
    // «Мороз»: ежедневные «купить скин за Liberty / GRAM» и недельные 10 за GRAM.
    // По валюте баннера, а не по id: оружейный призыв за GRAM (armory) — тоже GRAM.
    const ft = require('../db/repos/frosttasks');
    const ready = [];
    const isGram = (GACHA_BANNERS[res.banner] || {}).currency === 'gram';
    const buyTask = isGram ? 'buy_gram' : 'buy_lib';
    if (await ft.mark(t, pid, buyTask)) ready.push(buyTask);
    if (isGram && await ft.mark(t, pid, 'gram10', Date.now(), res.count)) ready.push('gram10');
    for (const taskId of ready) s.socket.emit('frostTaskReady', { taskId });
    await s.pushBalances(t);
    await s.pushItems(t);
    s.socket.emit('gachaResult', { ...res, state: await skins.stateOf(t, pid) });
    // GRAM-крутка двигает VIP — панель читает уровень из 'vipUpdate'.
    if (res.vip) {
      const v = await progression.vipOf(t, pid);
      s.socket.emit('vipUpdate', { level: v.level, deposited: v.deposited, pending: v.pending });
    }
    // Легендарка — на весь сервер, как GRAM с элитного монстра.
    const legend = res.results.find(r => r.rarity === 'legendary');
    if (legend && deps.io) {
      const sk = skinById(legend.skinId) || wskinById(legend.skinId);
      deps.io.emit('chatMsg', {
        username: 'СОБЫТИЕ',
        text: `🌟 ${s.username || '?'} получил легендарный ${legend.wskin ? 'скин оружия' : 'скин'} «${sk ? sk.name : legend.skinId}»!`,
        time: new Date().toISOString(),
      });
    }
    return res;
  }, r => r && { banner: r.banner, count: r.count, cost: r.cost, refund: r.refund,
    got: r.results.map(x => x.skinId + (x.isNew ? '*' : '') + ':' + x.rarity).join(',') }));

  // Активировать скин из сумки: в коллекцию (новый / +звезда / Liberty).
  safeOn('skinActivate', ({ skinId, qty } = {}) => s.act('skinActivate', 'skinError', async (t, pid) => {
    if (typeof skinId !== 'string') fail('Неизвестный скин', 'bad_skin');
    const res = await skins.activate(t, pid, skinId, qty);
    await s.pushItems(t); await s.pushBalances(t); await s.pushStats(t);
    s.socket.emit('skinActivated', { ...res, state: await skins.stateOf(t, pid) });
    return res;
  }, r => r && { skinId: r.skinId, stars: r.stars, isNew: r.isNew, refund: r.refund, count: r.count }));

  safeOn('skinEquip', ({ skinId } = {}) => s.act('skinEquip', 'skinError', async (t, pid) => {
    if (skinId != null && typeof skinId !== 'string') fail('Неизвестный скин', 'bad_skin');
    const res = await skins.equip(t, pid, skinId || null);
    await s.pushStats(t);
    s.socket.emit('skinsState', await skins.stateOf(t, pid));
    return res;
  }, r => r && { active: r.active }));

  // ── скины оружия ─────────────────────────────────────────────────────────
  // Активировать из сумки: в коллекцию, повтор — звезда, сверх — Liberty.
  safeOn('wskinActivate', ({ wskinId, qty } = {}) => s.act('wskinActivate', 'skinError', async (t, pid) => {
    if (typeof wskinId !== 'string') fail('Неизвестный скин оружия', 'bad_skin');
    const res = await skins.wActivate(t, pid, wskinId, qty);
    await s.pushItems(t); await s.pushBalances(t); await s.pushStats(t);
    s.socket.emit('skinActivated', { ...res, state: await skins.stateOf(t, pid) });
    return res;
  }, r => r && { wskinId: r.wskinId, isNew: r.isNew, stars: r.stars, refund: r.refund, count: r.count }));

  // Надеть / снять модель или эффект (kind: 'model' | 'fx'). pushStats
  // заново собирает облик — и рассылает его этажу (Session.syncSkin).
  safeOn('wskinEquip', ({ kind, wskinId } = {}) => s.act('wskinEquip', 'skinError', async (t, pid) => {
    if (wskinId != null && typeof wskinId !== 'string') fail('Неизвестный скин оружия', 'bad_skin');
    const res = await skins.wEquip(t, pid, kind, wskinId || null);
    await s.pushStats(t);
    s.socket.emit('skinsState', await skins.stateOf(t, pid));
    return res;
  }, r => r && { model: r.model, fx: r.fx }));

  // Облик (трансмог): slot 's' | 'm' | 'f', id — свой скин, '-' — без него,
  // null — как у надетого. Статы не трогает; pushStats рассылает облик этажу.
  safeOn('skinLook', ({ slot, id } = {}) => s.act('skinLook', 'skinError', async (t, pid) => {
    if (typeof slot !== 'string') fail('Неизвестный слот', 'bad_kind');
    if (id != null && typeof id !== 'string') fail('Неизвестный скин', 'bad_skin');
    const res = await skins.setLook(t, pid, slot, id || null);
    await s.pushStats(t);
    s.socket.emit('skinsState', await skins.stateOf(t, pid));
    return res;
  }, r => r && { s: r.s, m: r.m, f: r.f }));
};
