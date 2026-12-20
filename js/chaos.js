// ── Арена Хаоса (каждый сам за себя) — клиент ───────────────────────────────
// Сервер: server/game/arena3.js. Здесь только показ: табло очков, лента
// убийств, экран возрождения, бонусы на полу и их подбор, итог матча.
// Сетевые события разбирает _initArena3Handlers (js/network.js) и зовёт
// функции отсюда. Внутренние имена прежние (_a3*, arena3*) — режим занял
// место арены 3х3.

let _chaosEq = null;                 // равные статы на время боя (с сервера)
const _chaosBonuses = new Map();     // id -> { id, type, x, y }
const _chaosPickPending = new Map(); // id -> ms, до которого не просить снова
let _chaosTable = [];                // [{ id, name, kills, deaths }] по местам
let _chaosRoster = new Set();        // socket id участников
let _chaosDeadUntil = 0;             // жду возрождения до этого момента
let _chaosRageUntil = 0, _chaosShieldUntil = 0, _chaosHasteUntil = 0, _chaosProtectUntil = 0;
let _chaosHudTick = null;

function _chaosIn() { return typeof _a3InMatch !== 'undefined' && _a3InMatch; }
function _chaosT(k, v) { return typeof tVars === 'function' && v ? tVars(k, v) : (typeof t === 'function' ? t(k) : k); }
function _chaosEsc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Бои гильдий на равных: статы с сервера ('gwEq'), пока игрок на этаже
// Войны гильдий. Ушёл с этажа — снова свои (dungeon.guildWar пропал).
let _gwEq = null;
function _gwEqOn() { return !!(_gwEq && typeof dungeon !== 'undefined' && dungeon && dungeon.guildWar); }
function gwOnEq(eq, hp) {
  if (!eq || !player) return;
  _gwEq = eq;
  _chaosRecompute();
  if (eq.maxHp) player.maxHp = eq.maxHp;
  player.hp = hp || player.maxHp;
  player.cp = 0; player.maxCp = 0;
}

// Из recompute (js/player.js): на панелях — те же числа, что бьют на сервере.
function _chaosApplyToPlayer(p) {
  if (!p) return;
  if (!_chaosIn()) {
    if (!_gwEqOn()) { _gwEq = null; return; }
  }
  const eq = _chaosIn() ? _chaosEq : _gwEq;
  if (eq) {
    p.atk = eq.atk; p.def = eq.def; p.maxHp = eq.maxHp;
    if (eq.critChance != null) p.critChance = eq.critChance;
    if (eq.critPower != null) p.critPower = eq.critPower;
    if (eq.atkSpeed) p.atkSpeed = eq.atkSpeed;
    if (p.hp > p.maxHp) p.hp = p.maxHp;
  }
  if (!_chaosIn()) return;
  if (_chaosHasteUntil > Date.now()) p.speed *= 1 + ((CHAOS_BONUSES.haste && CHAOS_BONUSES.haste.speedPct) || 0);
}

function _chaosRecompute() { if (typeof recompute === 'function' && player) recompute(); }

// ── DOM ─────────────────────────────────────────────────────────────────────
function _chaosEl(id, cls) {
  let el = document.getElementById(id);
  if (!el) {
    el = document.createElement('div');
    el.id = id;
    if (cls) el.className = cls;
    (document.getElementById('app') || document.body).appendChild(el);
  }
  return el;
}

function _chaosRenderHud() {
  const el = _chaosEl('chaos-hud');
  if (!_chaosIn()) { el.style.display = 'none'; return; }
  const myId = typeof socket !== 'undefined' && socket ? socket.id : null;
  const myIdx = _chaosTable.findIndex(r => r.id === myId);
  const me = myIdx >= 0 ? _chaosTable[myIdx] : { kills: 0, deaths: 0 };
  const top = _chaosTable.slice(0, 5).map((r, i) => `<div class="chaos-row${r.id === myId ? ' me' : ''}">
      <span class="chaos-pl">${i + 1}</span><span class="chaos-nm">${_chaosEsc(r.name)}</span><span class="chaos-k">${r.kills}</span>
    </div>`).join('');
  const now = Date.now();
  const buffs = [];
  if (_chaosRageUntil > now) buffs.push(['rage', _chaosRageUntil]);
  if (_chaosShieldUntil > now) buffs.push(['shield', _chaosShieldUntil]);
  if (_chaosHasteUntil > now) buffs.push(['haste', _chaosHasteUntil]);
  const buffHtml = buffs.map(([k, u]) => {
    const d = CHAOS_BONUSES[k] || {};
    return `<span class="chaos-buff" style="border-color:${d.color}">${d.icon || ''} ${Math.ceil((u - now) / 1000)}</span>`;
  }).join('');
  el.innerHTML = `<div class="chaos-hdr">⚔️ ${_chaosT('a3ScoreHdr')}</div>
    <div class="chaos-me">${_chaosT('a3MyScoreFmt', { k: me.kills, p: myIdx >= 0 ? myIdx + 1 : '–', n: _chaosTable.length || '–' })}</div>
    ${top}
    ${buffHtml ? `<div class="chaos-buffs">${buffHtml}</div>` : ''}`;
  el.style.display = 'block';
  _chaosPlaceFeed();
}

// Лента убийств висит справа под табло (#chaos-hud), а не посреди экрана:
// табло меняет высоту (бафы), так что место считаем от его низа.
function _chaosPlaceFeed() {
  const box = document.getElementById('chaos-feed');
  if (!box) return;
  const hud = document.getElementById('chaos-hud');
  const r = hud && hud.style.display !== 'none' ? hud.getBoundingClientRect() : null;
  box.style.top = (r && r.height ? Math.round(r.bottom + 4) : 156) + 'px';
}

function _chaosStartHudTick() {
  clearInterval(_chaosHudTick);
  _chaosHudTick = setInterval(() => {
    if (!_chaosIn()) { clearInterval(_chaosHudTick); _chaosHudTick = null; return; }
    _chaosRenderHud();
    _chaosRenderDead();
    if (_chaosHasteUntil && _chaosHasteUntil <= Date.now()) { _chaosHasteUntil = 0; _chaosRecompute(); }
  }, 500);
}

// Лента убийств: справа под табло, не больше CHAOS_FEED_MAX строк «убийца ⚔
// жертва», гаснут через 5 с. Своё убийство и так видно баннером.
const CHAOS_FEED_MAX = 2;
function _chaosFeed(html, cls) {
  const box = _chaosEl('chaos-feed');
  box.style.display = 'flex';
  _chaosPlaceFeed();
  const row = document.createElement('div');
  row.className = 'chaos-feed-row' + (cls ? ' ' + cls : '');
  row.innerHTML = html;
  box.prepend(row);
  while (box.children.length > CHAOS_FEED_MAX) box.lastChild.remove();
  setTimeout(() => row.classList.add('fade'), 4200);
  setTimeout(() => row.remove(), 5000);
}

function _chaosRenderDead() {
  const el = _chaosEl('chaos-dead');
  const left = _chaosDeadUntil - Date.now();
  if (!_chaosIn() || !_chaosDeadUntil) { el.style.display = 'none'; return; }
  el.querySelector('.chaos-dead-n') && (el.querySelector('.chaos-dead-n').textContent = Math.max(0, Math.ceil(left / 1000)));
  el.style.display = 'flex';
}

// ── события ─────────────────────────────────────────────────────────────────
function chaosOnStarted(d) {
  _chaosEq = d.eq || null;
  _chaosRoster = new Set((d.roster || []).map(r => r.id));
  _chaosBonuses.clear();
  (d.bonuses || []).forEach(b => _chaosBonuses.set(b.id, b));
  _chaosTable = (d.score && d.score.table) || [];
  _chaosDeadUntil = 0;
  _chaosRageUntil = _chaosShieldUntil = _chaosHasteUntil = 0;
  _chaosProtectUntil = 0;
  if (player) {
    _chaosRecompute();
    if (d.maxHp) player.maxHp = d.maxHp;
    if (d.hp) player.hp = d.hp;
    if (typeof state !== 'undefined' && state === 'dead') state = 'playing';
  }
  _chaosRenderHud();
  _chaosStartHudTick();
}

function chaosOnScore(d) {
  _chaosTable = (d && d.table) || [];
  _chaosRenderHud();
}

function chaosOnKill(d) {
  if (!d) return;
  const myId = typeof socket !== 'undefined' && socket ? socket.id : null;
  const a = `<b class="k">${_chaosEsc(d.killer)}</b>`;
  const b = `<b class="v">${_chaosEsc(d.victim)}</b>`;
  if (d.killer) _chaosFeed(`${a}<i>⚔</i>${b}`, d.killerId === myId ? 'mine' : (d.victimId === myId ? 'me-dead' : ''));
  else _chaosFeed(`<i>💀</i>${b}`, d.victimId === myId ? 'me-dead' : '');
  if (d.killerId === myId && typeof showEventBossBanner === 'function') {
    showEventBossBanner(_chaosT('a3YouKilledFmt', { b: d.victim || '?' }), '#ffd36b');
    if (typeof Sound !== 'undefined' && Sound.loot) Sound.loot();
  }
}

function chaosOnDead(d) {
  _chaosDeadUntil = (d && d.respawnAt) || (Date.now() + 3000);
  _chaosRageUntil = _chaosShieldUntil = _chaosHasteUntil = 0;
  if (typeof state !== 'undefined') state = 'dead';
  if (typeof targetId !== 'undefined') { targetId = null; targetIsPlayer = false; }
  const el = _chaosEl('chaos-dead');
  el.innerHTML = `<div class="chaos-dead-box">
      <div class="chaos-dead-t">${d && d.by ? _chaosT('a3KilledByFmt', { a: _chaosEsc(d.by) }) : '💀'}</div>
      <div class="chaos-dead-s">${_chaosT('a3RespawnIn')}</div>
      <div class="chaos-dead-n">3</div>
    </div>`;
  _chaosRenderDead();
}

function chaosOnRespawn(d) {
  _chaosDeadUntil = 0;
  _chaosRenderDead();
  if (!player || !d) return;
  _chaosProtectUntil = Date.now() + (d.protectMs || 0);
  if (d.eq) _chaosEq = d.eq;
  _chaosRecompute();
  if (d.maxHp) player.maxHp = d.maxHp;
  player.hp = d.hp || player.maxHp;
  if (d.maxCp != null) player.maxCp = d.maxCp;
  if (d.cp != null) player.cp = d.cp;
  player.hurtTimer = 0;
  // Без отрицательных эффектов: стан, замедления, заморозка с прошлой жизни
  // не переезжают в новую (серверные дебаффы снимает Room.chaosRespawn).
  player.stunTimer = 0; player.slowTimer = 0; player.freezeTimer = 0;
  player.atkSlowTimer = 0; player.atkSlowPct = 0;
  if (typeof state !== 'undefined') state = 'playing';
  if (typeof _teleportTo === 'function') _teleportTo(d.x, d.y, _chaosT('a3ArenaLbl'));
  else { player.x = d.x; player.y = d.y; }
}

function chaosOnBonuses(d) {
  if (!d) return;
  if (d.all) { _chaosBonuses.clear(); d.all.forEach(b => _chaosBonuses.set(b.id, b)); }
  else (d.add || []).forEach(b => _chaosBonuses.set(b.id, b));
  (d.remove || []).forEach(id => _chaosBonuses.delete(id));
  if (d.add && d.add.length && typeof showEventBossBanner === 'function') showEventBossBanner(_chaosT('a3BonusesSpawned'), '#7fe0ff');
}

const _CHAOS_BONUS_LBL = { heal: 'a3BonusHeal', rage: 'a3BonusRage', shield: 'a3BonusShield', haste: 'a3BonusHaste' };
function chaosOnBonusTaken(d) {
  if (!d || !player) return;
  const def = CHAOS_BONUSES[d.type] || {};
  if (d.type === 'rage') _chaosRageUntil = d.until;
  if (d.type === 'shield') _chaosShieldUntil = d.until;
  if (d.type === 'haste') { _chaosHasteUntil = d.until; _chaosRecompute(); }
  if (d.type === 'heal') player.hp = player.maxHp;
  if (typeof dmgNum === 'function') dmgNum(player.x, player.y - 40, (def.icon || '') + ' ' + _chaosT(_CHAOS_BONUS_LBL[d.type] || 'a3ArenaLbl'), def.color || '#fff');
  _chaosRenderHud();
}

// Конец матча или уход: всё снять, статы — свои.
function chaosReset() {
  _chaosEq = null;
  _chaosBonuses.clear();
  _chaosPickPending.clear();
  _chaosTable = [];
  _chaosRoster = new Set();
  _chaosDeadUntil = 0;
  _chaosRageUntil = _chaosShieldUntil = _chaosHasteUntil = _chaosProtectUntil = 0;
  clearInterval(_chaosHudTick); _chaosHudTick = null;
  ['chaos-hud', 'chaos-dead'].forEach(id => { const el = document.getElementById(id); if (el) el.style.display = 'none'; });
  const feed = document.getElementById('chaos-feed');
  if (feed) { feed.innerHTML = ''; feed.style.display = 'none'; }
  if (typeof state !== 'undefined' && state === 'dead' && player) state = 'playing';
  _chaosRecompute();
}

// ── каждый кадр (js/game.js update) ─────────────────────────────────────────
function chaosUpdate() {
  if (!_chaosIn() || !player || !_chaosBonuses.size || _chaosDeadUntil) return;
  const now = Date.now();
  const r = (typeof CHAOS_BONUS_PICK_R !== 'undefined' ? CHAOS_BONUS_PICK_R : 60);
  _chaosBonuses.forEach(b => {
    const dx = b.x - player.x, dy = b.y - player.y;
    if (dx * dx + dy * dy > r * r) return;
    if ((_chaosPickPending.get(b.id) || 0) > now) return;
    _chaosPickPending.set(b.id, now + 1500);
    if (typeof socket !== 'undefined' && socket && socket.connected) socket.emit('arena3Pickup', { id: b.id });
  });
}

// Значок и название бонуса над ним — поверх мира, на холсте интерфейса
// (там же, где имена игроков, js/game.js).
function chaosDrawBonusLabels(c) {
  if (!c || !_chaosIn() || !_chaosBonuses.size || typeof _lastCamX === 'undefined') return;
  const pulse = 0.75 + 0.25 * Math.sin(Date.now() * 0.006);
  c.save();
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  _chaosBonuses.forEach(b => {
    if (typeof _isOnScreen === 'function' && !_isOnScreen(b.x, b.y)) return;
    const def = CHAOS_BONUSES[b.type] || {};
    const sx = (b.x - _lastCamX) * ZOOM;
    const sy = (b.y - _lastCamY) * ZOOM + HEADER_H;
    c.globalAlpha = 1;
    c.fillStyle = 'rgba(10,6,8,0.78)';
    c.beginPath(); c.arc(sx, sy, 15, 0, Math.PI * 2); c.fill();
    c.lineWidth = 2.5; c.strokeStyle = def.color || '#fff';
    c.globalAlpha = pulse;
    c.beginPath(); c.arc(sx, sy, 15, 0, Math.PI * 2); c.stroke();
    c.globalAlpha = 1;
    c.fillStyle = def.color || '#fff';
    c.font = 'bold 17px sans-serif';
    c.fillText(def.icon || '?', sx, sy + 1);
    c.font = 'bold 10px sans-serif';
    c.lineWidth = 3; c.strokeStyle = 'rgba(0,0,0,0.85)';
    const lbl = _chaosT(_CHAOS_BONUS_LBL[b.type] || '').split(' ')[0];
    c.strokeText(lbl, sx, sy - 24);
    c.fillText(lbl, sx, sy - 24);
  });
  c.restore();
}

// Имя каждого участника — красным: союзников нет.
function chaosNameColor(id) {
  if (!_chaosIn()) return null;
  return _chaosRoster.has(id) ? '#ff6b6b' : null;
}

// ── итог ────────────────────────────────────────────────────────────────────
function chaosShowResult(d) {
  const modal = document.getElementById('a3-result-modal');
  if (!modal || !d) return;
  const place = d.place || 0;
  const icon = place === 1 ? '👑' : place === 2 ? '🥈' : place === 3 ? '🥉' : '⚔️';
  document.getElementById('a3-result-icon').textContent = icon;
  const title = document.getElementById('a3-result-title');
  title.textContent = place ? _chaosT('a3ResultPlaceFmt', { p: place, n: d.total || place }) : _chaosT('a3NoResult');
  title.style.color = place && place <= 3 ? '#ffd18a' : '#e8d8c0';
  document.getElementById('a3-result-sub').textContent = _chaosT('a3ResultStatsFmt', { k: d.kills || 0, d: d.deaths || 0 });
  const rw = d.reward || {};
  const rows = [];
  if (rw.chest) {
    const def = BOX_DEF.find(b => b.id === rw.chest);
    if (def) rows.push(`<div class="db-reward-row"><img src="${def.img}" alt=""><span>${_chaosEsc(def.name)}</span><span class="db-reward-qty">×1</span></div>`);
  }
  if (rw.nexum) rows.push(`<div class="db-reward-row"><img src="/images/nexum-coin_v2.png" alt=""><span>Liberty</span><span class="db-reward-qty">+${rw.nexum}</span></div>`);
  if (rw.chestNoRoom) rows.push(`<div class="chaos-note">${_chaosT('a3ChestNoRoom')}</div>`);
  const table = (d.table || []).map((r, i) => `<div class="chaos-row"><span class="chaos-pl">${i + 1}</span><span class="chaos-nm">${_chaosEsc(r.name)}</span><span class="chaos-k">${r.kills}</span></div>`).join('');
  document.getElementById('a3-result-rewards').innerHTML = rows.join('') + (table ? `<div class="chaos-res-table">${table}</div>` : '');
  modal.style.display = 'flex';
}

// Для панели событий: что лежит в сундуках за места.
function chaosRewardsHtml(partNexum) {
  const chests = typeof CHAOS_PLACE_CHESTS !== 'undefined' ? CHAOS_PLACE_CHESTS : [];
  const rows = chests.map((id, i) => {
    const b = BOX_DEF.find(x => x.id === id);
    if (!b) return '';
    const c = b.contents || {};
    return `<div class="db-reward-row chaos-reward-row">
        <span class="chaos-place">${i + 1}</span>
        <img src="${b.img}" alt=""><span>${_chaosEsc(b.name)}<small> — ${c.nexum} Liberty · ${_chaosT('chestBuffs')} ×${c.buffPotions} · ${_chaosT('chestShards')} ×${c.shards}</small></span>
      </div>`;
  }).join('');
  return `<div class="db-rewards">${rows}
      <div class="db-reward-row"><span class="chaos-place">4+</span><img src="/images/nexum-coin_v2.png" alt="">
        <span>${_chaosT('a3OthersLbl')}</span><span class="db-reward-qty">+${partNexum} Liberty</span></div>
    </div>`;
}
