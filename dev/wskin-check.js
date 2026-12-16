#!/usr/bin/env node
'use strict';
// wskin-check — скины оружия: оружейный призыв, активация, надеть/снять.
//
//   DATABASE_URL=... node dev/wskin-check.js
//
// Что должно держаться:
//   1. «Оружейный призыв» выдаёт в сумку только скины оружия (WSKINS);
//   2. активация кладёт в коллекцию, повтор — возврат Liberty;
//   3. модель чужого вида оружия не надеть, своего — надевается; эффект —
//      любой; надетое приходит в skinsState и в xpSync (облик для комнаты);
//   4. крутка после надевания надетое не стирает (оба живут в gacha_pity),
//      а клиенту гарант уходит без служебного ключа;
//   5. у каждой модели и у родного оружия каждого скина есть листы слоя.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const io = require('socket.io-client');

const PORT = Number(process.env.WSKIN_CHECK_PORT || 3163);
process.env.PORT = String(PORT);
process.env.OPS_LIVE = '0';
process.env.NODE_ENV = 'test';
process.env.TG_BOT_TOKEN = process.env.TG_BOT_TOKEN || 'test:token';

const D = require('../shared/definitions');
const { GACHA_BANNERS, WSKINS, WSKIN_MODELS, WSKIN_FX, WSKIN_KIND_OF_CLS, WSKIN_DUP_REFUND, SKIN_WEAPON, SKINS,
  wskinById, skinVisual, parseSkinVisual, wskinBonusFor, WSKIN_STATS, SKIN_STATS, SKIN_STAR_MAX } = D;

let pass = 0, fail = 0; const failures = [];
function ok(c, name, detail) {
  if (c) { pass++; console.log(`  \x1b[32mPASS\x1b[0m  ${name}`); }
  else { fail++; failures.push(name); console.log(`  \x1b[31mFAIL\x1b[0m  ${name}${detail ? ` — ${detail}` : ''}`); }
}
const eq = (a, b, n) => ok(a === b, n, `ожидал ${JSON.stringify(b)}, получил ${JSON.stringify(a)}`);

// ── без базы: данные и листы ─────────────────────────────────────────────────
function pureChecks() {
  console.log('  ── данные и листы ──');
  ok(WSKIN_MODELS.length > 0 && WSKIN_FX.length > 0, `есть модели (${WSKIN_MODELS.length}) и эффекты (${WSKIN_FX.length})`);
  {   // акция на ×10 за GRAM
    const G = GACHA_BANNERS, sale = D.GACHA_SALES.find(x => x.currency === 'gram' && x.count === 10);
    const before = sale.until - 60000, after = sale.until;
    ok(D.gachaCost(G.armory, 10, before) === Math.ceil(G.armory.cost * 10 * (100 - sale.pct) / 100)
      && D.gachaCost(G.gram, 10, before) === D.gachaCost(G.armory, 10, before), 'скидка на ×10 за GRAM в оба GRAM-призыва');
    ok(D.gachaCost(G.armory, 10, after) === G.armory.cost * 10, 'после конца акции ×10 — полная цена');
    ok(D.gachaCost(G.armory, 1, before) === G.armory.cost && D.gachaCost(G.liberty, 10, before) === G.liberty.cost * 10
      && D.gachaCost(G.arsenal, 10, before) === G.arsenal.cost * 10, '×1 и призывы за Liberty — без скидки');
  }
  {   // пассивки: эпик — одна, легендарка — две разные, прочие — нет; без «Ясного разума»
    const bad = WSKINS.filter(w => {
      const ids = D.wskinPassiveIds(w), want = w.rarity === 'legendary' ? 2 : w.rarity === 'epic' ? 1 : 0;
      return ids.length !== want || new Set(ids).size !== ids.length || ids.some(id => !D.anyPassiveDefById(id) || D.anyPassiveDefById(id).stat === 'cdrPct');
    }).map(w => w.id);
    ok(!bad.length, 'эпик — 1 пассивка, легендарка — 2 разные, без «Ясного разума»', bad.slice(0, 5).join(', '));
    const lp = D.wskinPassivesOf(WSKINS.find(w => w.rarity === 'legendary').id, 1);
    ok(lp.length === 2 && lp.every(p => p.level === D.SKIN_GRANT_LEVEL_BY_STARS[1]), 'уровень пассивок — от звёзд, как у скинов');
    const inv = require('../server/inventory');
    const mp = inv._marketMinPrice || (inv.__test && inv.__test._marketMinPrice);
    if (typeof mp === 'function') {
      const diff = D.SKIN_RARITIES.filter(r => mp({ slot: 'wskin', rarity: r, qty: 1 }) !== mp({ slot: 'skin', rarity: r, qty: 1 }));
      ok(!diff.length, 'мин. цена на рынке у скина оружия = у скина той же редкости', diff.join(', '));
    }
    ok(D.WSKIN_DUP_REFUND === D.SKIN_DUP_REFUND, 'возврат за повтор — как у скинов');
  }
  const ids = WSKINS.map(w => w.id), names = WSKIN_MODELS.map(m => m.name);
  ok(new Set(ids).size === ids.length, 'id скинов оружия не повторяются', ids.filter((x, i) => ids.indexOf(x) !== i).join(', '));
  ok(new Set(names).size === names.length, 'названия моделей не повторяются', names.filter((x, i) => names.indexOf(x) !== i).join(', '));
  for (const k of ['blade', 'staff']) {
    const n = WSKIN_MODELS.filter(m => m.kind === k && m.layer.startsWith('X')).length;
    ok(n >= 10, `вид ${k}: новых форм (X*) не меньше 10 (${n})`);
  }
  const wb = Object.values(GACHA_BANNERS).filter(x => x.pool === 'wskin');
  ok(wb.some(x => x.currency === 'nexum') && wb.some(x => x.currency === 'gram'), 'оружейных призывов два: за Liberty и за GRAM');
  const kindsAll = [...new Set(Object.values(WSKIN_KIND_OF_CLS))];
  for (const b of wb) {
    const sum = Object.values(b.odds).reduce((s, x) => s + x, 0);
    ok(Math.abs(sum - 100) < 1e-9, `${b.id}: шансы в сумме 100 (${sum})`);
    // На каждой редкости баннера — модель каждого вида: иначе луку или посоху
    // на ней выпадала бы чужая модель.
    const gap = [];
    for (const r of Object.keys(b.odds)) for (const k of kindsAll) if (!WSKIN_MODELS.some(m => m.rarity === r && m.kind === k)) gap.push(k + ':' + r);
    ok(!gap.length, `${b.id}: на каждой редкости есть модели всех видов`, gap.join(', '));
  }
  // «Лучшие статы»: скин оружия каждой редкости сильнее скина персонажа.
  const weak = [];
  for (const type of ['model', 'fx']) for (const r of Object.keys(SKIN_STATS)) {
    const w = WSKIN_STATS[type][r], c = SKIN_STATS[r];
    if (w.atk + w.def + w.hp / 10 <= c.atk + c.def + c.hp / 10) weak.push(type + ':' + r);
  }
  ok(!weak.length, 'модель и эффект каждой редкости сильнее скина персонажа', weak.join(', '));
  const lm = WSKIN_MODELS.find(m => m.rarity === 'legendary');
  ok(wskinBonusFor(lm.id, SKIN_STAR_MAX).atk > wskinBonusFor(lm.id, 1).atk, 'звёзды растят статы скина оружия');
  ok(new Set(WSKINS.map(w => w.id)).size === WSKINS.length, 'id скинов оружия не повторяются');
  ok(WSKINS.every(w => D.CRAFT_MATS.some(m => m.id === w.id && m.slot === 'wskin')), 'каждый скин оружия — предмет wskin');
  const kinds = new Set(Object.values(WSKIN_KIND_OF_CLS));
  for (const k of kinds) ok(WSKIN_MODELS.some(m => m.kind === k), `есть модели вида ${k}`);
  const root = path.join(__dirname, '..', 'images', 'wskins');
  const facings = ['Front', 'Back', 'Left', 'Right', 'FrontLeft', 'FrontRight', 'BackLeft', 'BackRight'];
  // какие листы нужны слою — по классам, что его носят (как _wlAnims в js/sprites.js)
  const ANIMS_OF_CLS = { lev: ['Attack'], assassin: ['Attack'], deathknight: ['Attack', 'Cast'], runefighter: ['Attack', 'Cast'],
    ranger: ['Bow'], mage: ['Cast'], warlock: ['Cast'] };
  const need = new Map();   // layer → Set(anim)
  const add = (layer, cls) => {
    if (!need.has(layer)) need.set(layer, new Set(['Idle', 'Running']));
    for (const a of ANIMS_OF_CLS[cls]) need.get(layer).add(a);
  };
  for (const m of WSKIN_MODELS) for (const [cls, k] of Object.entries(WSKIN_KIND_OF_CLS)) if (k === m.kind) add(m.layer, cls);
  for (const s of SKINS) if (SKIN_WEAPON[s.id]) add(SKIN_WEAPON[s.id], s.cls);
  let missing = [];
  for (const [layer, anims] of need) {
    const files = ['Dying.png', 'tips.json', ...facings.flatMap(f => [...anims].map(a => `${f} - ${a}.png`))];
    if (WSKIN_MODELS.some(m => m.layer === layer)) files.push('icon.png');
    for (const f of files) if (!fs.existsSync(path.join(root, layer, f))) missing.push(`${layer}/${f}`);
  }
  ok(!missing.length, `у ${need.size} слоёв оружия все листы на месте`, missing.slice(0, 5).join(', '));
  const tinted = WSKIN_MODELS.filter(m => m.tint);
  ok(tinted.every(m => D.WSKIN_PALETTES[m.tint]), `у ${tinted.length} тематических моделей палитры на месте`,
    tinted.filter(m => !D.WSKIN_PALETTES[m.tint]).map(m => m.id).join(', '));
  missing = WSKINS.filter(w => !fs.existsSync(path.join(__dirname, '..', D.wskinIconPath(w)))).map(w => w.id);
  ok(!missing.length, 'у каждого скина оружия есть иконка', missing.slice(0, 5).join(', '));
  const px = new Uint8ClampedArray([200, 180, 160, 255, 10, 20, 30, 0]);
  D.wskinRecolorPx(px, 'dragon');
  ok(px[0] > px[2] && px[7] === 0 && px[4] === 10, 'перекраска меняет цвет и не трогает прозрачное');
  for (const k of kindsAll) {
    const n = WSKIN_MODELS.filter(m => m.kind === k).length;
    ok(n >= 20, `вид ${k}: моделей не меньше 20 (${n})`);
  }
  missing = WSKIN_FX.filter(f => !fs.existsSync(path.join(root, `fx_${f.id.slice(3)}.png`))).map(f => f.id);
  ok(!missing.length, 'у эффектов есть иконки', missing.join(', '));
  const noPortrait = SKINS.filter(s => !fs.existsSync(path.join(__dirname, '..', 'images/skins', s.id, 'portrait.png'))).map(s => s.id);
  ok(!noPortrait.length, `у каждого скина есть портрет (${SKINS.length})`, noPortrait.join(', '));
  const bad = SKINS.filter(s => SKIN_WEAPON[s.id] && !fs.existsSync(path.join(root, SKIN_WEAPON[s.id]))).map(s => s.id);
  ok(!bad.length, 'родное оружие скинов — известные слои', bad.join(', '));
  const v = skinVisual('sk_king', WSKIN_MODELS[0].id, WSKIN_FX[0].id);
  const p = parseSkinVisual(v);
  ok(p.skin === 'sk_king' && p.model === WSKIN_MODELS[0].id && p.fx === WSKIN_FX[0].id, 'облик со скинами оружия читается обратно');
  eq(skinVisual(null, WSKIN_MODELS[0].id, null), null, 'без скина облика нет');
  eq(parseSkinVisual('sk_king+bogus|wf_nope').model, null, 'чужой id в облике отбрасывается');
}

// ── с базой ─────────────────────────────────────────────────────────────────
const TAG = 'ws-' + String(process.pid).slice(-5);
const made = [];
let app, pool, close, money, skinsRepo, wipeItemsAll;

function initDataFor(id, username) {
  const user = JSON.stringify({ id, first_name: username, username });
  const p = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'AA', user });
  const check = [...p.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(process.env.TG_BOT_TOKEN).digest();
  p.set('hash', crypto.createHmac('sha256', secret).update(check).digest('hex'));
  return p.toString();
}
const once = (sock, ev, ms = 8000) => new Promise((res, rej) => {
  const to = setTimeout(() => rej(new Error(`таймаут '${ev}'`)), ms);
  sock.once(ev, d => { clearTimeout(to); res(d); });
});
const wait = ms => new Promise(r => setTimeout(r, ms));
// Ответ или ошибка — что придёт первым.
const reply = (sock, ev) => Promise.race([once(sock, ev).then(d => ({ ev, d })), once(sock, 'skinError').then(d => ({ ev: 'skinError', d }))])
  .catch(e => ({ ev: 'timeout', d: String(e.message) }));

async function connect(tgId, name) {
  const sock = io(`http://127.0.0.1:${PORT}`, { transports: ['websocket'], forceNew: true });
  await once(sock, 'connect');
  sock.emit('loginTelegramWebApp', { initData: initDataFor(tgId, name) });
  const auth = await once(sock, 'authOk', 10000);
  const { rows } = await pool().query('SELECT id FROM players WHERE telegram_id = $1', [String(tgId)]);
  return { sock, auth, pid: Number(rows[0].id) };
}
const bagQty = async (pid, id) => Number((await pool().query(
  `SELECT COALESCE(sum(qty), 0) AS n FROM player_items WHERE player_id = $1 AND item_id = $2 AND container = 'inventory'`, [pid, id])).rows[0].n);
const nexum = async pid => Number((await pool().query(
  `SELECT COALESCE(sum(amount), 0)::float8 AS n FROM balances WHERE player_id = $1 AND currency = 'nexum'`, [pid])).rows[0].n);

async function dbChecks() {
  ({ pool, close } = require('../server/db'));
  money = require('../server/db/repos/money');
  skinsRepo = require('../server/db/repos/skins');
  app = require('../server/app');
  ({ wipeItemsAll } = require('./fixtures'));
  await app.boot();
  const tgId = 930000000 + (process.pid % 100000);
  const a = await connect(tgId, `${TAG}_smith`);
  made.push(a.pid);
  await pool().query(`UPDATE player_progress SET char_class = 'lev' WHERE player_id = $1`, [a.pid]);

  console.log('  ── оружейный призыв ──');
  const b = GACHA_BANNERS.arsenal;
  await money.credit(null, a.pid, 'nexum', b.cost * 10, { reason: 'seed', idemKey: `${TAG}:n` });
  const r1 = reply(a.sock, 'gachaResult');
  a.sock.emit('gachaRoll', { banner: 'arsenal', count: 10 });
  const res = await r1;
  ok(res.ev === 'gachaResult' && res.d.results.length === 10, 'крутка ×10 прошла', JSON.stringify(res.d).slice(0, 160));
  const got = res.ev === 'gachaResult' ? res.d.results : [];
  ok(got.every(r => wskinById(r.skinId) && r.wskin), 'выпали только скины оружия');
  const rk = r => D.SKIN_RARITIES.indexOf(r);
  ok(got.some(r => rk(r.rarity) >= rk(b.tenGuarantee)), `в ×10 есть ${b.tenGuarantee} или выше`);
  ok(got.every(r => wskinById(r.skinId).type === 'fx' || ['blade', 'bow', 'staff'].includes(wskinById(r.skinId).kind)), 'модели — любого вида оружия');
  {
    const seen = new Set();
    for (let i = 0; i < 300; i++) { const w = skinsRepo._pickSkin('rare', 'wskin'); if (w && w.type === 'model') seen.add(w.kind); }
    ok(seen.size === 3, 'призыв даёт модели всех видов, не только своего класса', [...seen].join(','));
  }
  ok(got.every(r => b.odds[r.rarity] != null), 'редкости — только из шансов баннера');

  const g = GACHA_BANNERS.armory;
  await money.credit(null, a.pid, 'gram', g.cost, { reason: 'seed', idemKey: `${TAG}:g` });
  const rg = reply(a.sock, 'gachaResult');
  a.sock.emit('gachaRoll', { banner: 'armory', count: 1 });
  const resg = await rg;
  ok(resg.ev === 'gachaResult' && resg.d.results.length === 1 && rk(resg.d.results[0].rarity) >= rk('rare'),
    'GRAM-призыв: rare или выше', JSON.stringify(resg.d).slice(0, 160));
  // Акция ×10 за GRAM (GACHA_SALES): списывается цена со скидкой, ровно она.
  const c10 = D.gachaCost(g, 10);
  await money.credit(null, a.pid, 'gram', c10, { reason: 'seed', idemKey: `${TAG}:g10` });
  const rg10 = reply(a.sock, 'gachaResult');
  a.sock.emit('gachaRoll', { banner: 'armory', count: 10 });
  const resg10 = await rg10;
  const balG = await money.balancesOf(null, a.pid);
  ok(resg10.ev === 'gachaResult' && resg10.d.results.length === 10 && Number(balG.gram) === 0,
    `×10 за GRAM списал ${c10} (${D.gachaSaleOf(g, 10) ? 'акция' : 'без акции'})`, JSON.stringify(balG));
  const first = got[0] && got[0].skinId;
  ok(first && await bagQty(a.pid, first) >= 1, 'выпавшее лежит в сумке');

  console.log('  ── активация ──');
  const blade = WSKIN_MODELS.find(m => m.kind === 'blade' && m.rarity === 'legendary');
  const bow = WSKIN_MODELS.find(m => m.kind !== 'blade');
  const fx = WSKIN_FX[0];
  const { tx } = require('../server/db');
  const items = require('../server/db/repos/items');
  await tx(async t => {
    for (const id of [blade.id, blade.id, bow.id, fx.id]) await items.add(t, a.pid, id, { qty: 1, source: 'test', sourceRef: TAG });
  });
  let r = reply(a.sock, 'skinActivated');
  a.sock.emit('wskinActivate', { wskinId: blade.id, qty: 1 });
  let x = await r;
  ok(x.ev === 'skinActivated' && x.d.isNew && x.d.state.wowned[blade.id], 'первая — в коллекцию', JSON.stringify(x.d).slice(0, 160));
  r = reply(a.sock, 'skinActivated');
  a.sock.emit('wskinActivate', { wskinId: blade.id, qty: 1 });
  x = await r;
  ok(x.d && x.d.stars === 2 && !x.d.refund && x.d.state.wowned[blade.id].stars === 2, 'повтор — +1 звезда', JSON.stringify(x.d).slice(0, 120));
  // До максимума и сверх: лишняя копия — возврат Liberty.
  await tx(async t => { await items.add(t, a.pid, blade.id, { qty: SKIN_STAR_MAX - 1, source: 'test', sourceRef: TAG }); });
  const before = await nexum(a.pid);
  r = reply(a.sock, 'skinActivated');
  a.sock.emit('wskinActivate', { wskinId: blade.id, qty: SKIN_STAR_MAX - 1 });
  x = await r;
  eq(x.d && x.d.stars, SKIN_STAR_MAX, 'звёзды до максимума');
  eq(x.d && x.d.refund, WSKIN_DUP_REFUND[blade.rarity], 'сверх максимума — возврат Liberty');
  eq(await nexum(a.pid), before + WSKIN_DUP_REFUND[blade.rarity], 'возврат зачислен');
  for (const id of [bow.id, fx.id]) {
    r = reply(a.sock, 'skinActivated');
    a.sock.emit('wskinActivate', { wskinId: id, qty: 1 });
    await r;
  }
  eq(await bagQty(a.pid, blade.id), 0, 'активированные ушли из сумки');

  console.log('  ── надеть / снять ──');
  r = reply(a.sock, 'skinsState');
  a.sock.emit('wskinEquip', { kind: 'model', wskinId: bow.id });
  x = await r;
  eq(x.ev, 'skinError', 'модель чужого вида не надевается');
  r = reply(a.sock, 'skinsState');
  const xpP = once(a.sock, 'xpSync').catch(() => null);
  a.sock.emit('wskinEquip', { kind: 'model', wskinId: blade.id });
  x = await r;
  eq(x.d && x.d.wequip && x.d.wequip.model, blade.id, 'модель своего вида надета');
  const xp = await xpP;
  eq(xp && xp.wskinModel, blade.id, 'надетая модель пришла в xpSync');
  const want = wskinBonusFor(blade.id, SKIN_STAR_MAX);
  ok(xp && xp.skinBonus && xp.skinBonus.atk >= want.atk && xp.skinBonus.hp >= want.hp,
    'статы модели (5 ★) — в skinBonus', JSON.stringify(xp && xp.skinBonus));
  const wantP = D.wskinPassivesOf(blade.id, SKIN_STAR_MAX);
  ok(xp && Array.isArray(xp.wskinPassives) && xp.wskinPassives.length === 2
    && wantP.every(p => xp.wskinPassives.some(q => q.id === p.id && q.level === 10 && q.from === blade.id)),
    'две пассивки легендарной модели (5 ★, ур.10) пришли в xpSync', JSON.stringify(xp && xp.wskinPassives));
  {
    const st0 = await require('../server/db/repos/stats').of(null, a.pid);
    const pb = D.wskinPassiveBonus(blade.id, SKIN_STAR_MAX);
    ok(st0 && (pb.critPowerFlat ? st0.critPower >= 1.5 + pb.critPowerFlat : true)
      && (pb.moveSpeedPct ? st0.moveSpeed > 0 : true), 'пассивки модели вошли в статы', JSON.stringify({ cp: st0 && st0.critPower, pb }));
  }
  r = reply(a.sock, 'skinsState');
  a.sock.emit('wskinEquip', { kind: 'fx', wskinId: fx.id });
  x = await r;
  ok(x.d && x.d.wequip && x.d.wequip.fx === fx.id && x.d.wequip.model === blade.id, 'эффект надет, модель на месте');
  ok(x.d && !Object.keys(x.d.pity || {}).some(k => k[0] === '_'), 'в гаранте для клиента нет служебного ключа');
  r = reply(a.sock, 'skinsState');
  a.sock.emit('wskinEquip', { kind: 'fx', wskinId: WSKIN_FX[WSKIN_FX.length - 1].id });
  x = await r;
  eq(x.ev, 'skinError', 'эффект, которого нет в коллекции, не надевается');

  await money.credit(null, a.pid, 'nexum', b.cost, { reason: 'seed', idemKey: `${TAG}:n2` });
  r = reply(a.sock, 'gachaResult');
  a.sock.emit('gachaRoll', { banner: 'arsenal', count: 1 });
  x = await r;
  ok(x.ev === 'gachaResult' && x.d.state.wequip.model === blade.id && x.d.state.wequip.fx === fx.id, 'крутка надетое не стёрла');
  ok(Number.isFinite(Number(x.d.state.pity.arsenal)), 'гарант призыва на месте');

  console.log('  ── облик (трансмог) ──');
  {
    const blade2 = WSKIN_MODELS.find(m => m.kind === 'blade' && m.id !== blade.id);
    const mySkin = SKINS.find(k => k.cls === 'lev');
    for (const id of [blade2.id, mySkin.id]) {
      await pool().query('INSERT INTO player_skins (player_id, skin_id, stars, copies) VALUES ($1, $2, 1, 1) ON CONFLICT DO NOTHING', [a.pid, id]);
    }
    const look = async (slot, id) => {
      const rr = reply(a.sock, 'skinsState');
      const xs = once(a.sock, 'xpSync').catch(() => null);
      a.sock.emit('skinLook', { slot, id });
      const res = await rr;
      return { res, xp: res.ev === 'skinsState' ? await xs : null };
    };
    let L = await look('m', blade2.id);
    eq(L.res.d && L.res.d.look && L.res.d.look.m, blade2.id, 'облик модели сохранён в skinsState');
    eq(L.xp && L.xp.lookModel, blade2.id, 'в облике — другая модель');
    eq(L.xp && L.xp.wskinModel, blade.id, 'надета — прежняя модель');
    ok(L.xp && L.xp.wskinPassives.length === 2 && L.xp.wskinPassives.every(p => p.from === blade.id), 'пассивки — от надетой, не от облика');
    L = await look('m', bow.id);
    eq(L.res.ev, 'skinError', 'облик модели чужого вида оружия не ставится');
    L = await look('m', WSKIN_MODELS.filter(m => m.kind === 'blade').find(m => m.id !== blade.id && m.id !== blade2.id).id);
    eq(L.res.ev, 'skinError', 'облик скина не из коллекции не ставится');
    L = await look('f', '-');
    ok(L.xp && L.xp.lookFx === null && L.xp.wskinFx === fx.id, 'эффект скрыт в облике, но надет', JSON.stringify(L.xp && { l: L.xp.lookFx, w: L.xp.wskinFx }));
    L = await look('s', mySkin.id);
    ok(L.xp && L.xp.lookSkin === mySkin.id && !L.xp.skin, 'облик скина без надетого скина', JSON.stringify(L.xp && { l: L.xp.lookSkin, s: L.xp.skin }));
    L = await look('m', null);
    eq(L.xp && L.xp.lookModel, blade.id, 'сброс облика — снова как надетая');
    eq(L.res.d && L.res.d.look && L.res.d.look.m, null, 'сброс убран из хранилища');
    await look('f', null); await look('s', null);
  }

  r = reply(a.sock, 'skinsState');
  a.sock.emit('wskinEquip', { kind: 'model', wskinId: null });
  x = await r;
  ok(x.d && !x.d.wequip.model && x.d.wequip.fx === fx.id, 'модель снята, эффект остался');
  const st = await require('../server/db/repos/stats').of(null, a.pid);
  ok(st && st.skinBonus && st.skinBonus.atk < want.atk && st.skinBonus.atk >= wskinBonusFor(fx.id, 1).atk, 'без модели её статов нет, эффекта — есть', JSON.stringify(st.skinBonus));
  a.sock.disconnect();
  await wait(200);
}

async function cleanup() {
  if (!pool) return;
  const q = (s, p) => pool().query(s, p).catch(() => {});
  if (made.length) {
    await wipeItemsAll(made);
    for (const t of ['gacha_log', 'player_skins', 'player_skills', 'player_vip', 'player_prefs', 'player_daily',
                     'player_season', 'player_progress', 'ledger', 'balances']) {
      await q(`DELETE FROM ${t} WHERE player_id = ANY($1)`, [made]);
    }
    await q('DELETE FROM players WHERE id = ANY($1)', [made]);
  }
  try { await app.shutdown('test', { exit: false }); } catch { /* already down */ }
}

(async () => {
  console.log(`\nwskin-check  (${TAG})\n`);
  pureChecks();
  if (process.env.DATABASE_URL) await dbChecks();
  else console.log('  (без DATABASE_URL — только данные и листы)');
})()
  .catch(err => { fail++; failures.push('НЕОБРАБОТАННАЯ ОШИБКА'); console.error('\n', err); })
  .finally(async () => {
    await cleanup();
    if (close) await close().catch(() => {});
    console.log(`\n  ${pass} пройшло, ${fail} впало`);
    if (failures.length) console.log('  впали: ' + failures.join(' · '));
    process.exit(fail ? 1 : 0);
  });
