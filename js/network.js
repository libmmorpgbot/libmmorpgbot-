// ── Network module ───────────────────────────────────────────
const SERVER_URL = (() => {
  const h = window.location.hostname;
  // Same-origin in production — the server serves both the static site and
  // the Socket.IO endpoint from one process (server/index.js), so this
  // always points at wherever the page itself was loaded from. Avoids
  // hardcoding a specific deploy domain that breaks the moment it changes
  // (as a hardcoded Railway URL did here).
  // Always the page's own origin, including on localhost. It used to pin
  // localhost to port 3000, which is right only when the dev server happens to
  // be on that port — anything else (a second instance, the test harness) had
  // the client dial 3000 and fail to connect while the page itself loaded fine.
  return (h === '') ? 'http://localhost:3000' : window.location.origin;
})();

let _savedData = null;
// True only between a received 'authOk' and the next 'disconnect' — a fresh
// socket.io reconnect (e.g. switching away to Tonkeeper to approve a TON
// Connect transaction/connection and back — the mini app's WebView routinely
// drops the socket while backgrounded) reconnects the *transport* first;
// the server doesn't treat this connection as authed until the client's
// re-sent loginTelegramWebApp round-trips. socket.connected alone can't
// tell the two apart, which used to let a GRAM deposit/withdraw fired right
// after such a reconnect reach the server before authed was set there — the
// handler's `if (!authed) return;` guard then silently dropped it with no
// error shown. See _emitWhenAuthed below.
let _authOkReceived = false;
// Set by the authOk reconnect-guard, consumed by the gameStart handler —
// see comment there for why a reconnect must not reposition/restore.
let _isReconnectRejoin = false;
// Set right when this client asks the server for a floor transition
// (netEnterLocation below), consumed by the next gameStart the same way
// _isReconnectRejoin is — a floor change reuses the exact same 'gameStart'
// event as first login/reconnect (see server/index.js's enterLocation
// handler, which builds the payload with the same _buildGameStartPayload),
// so this is what tells _applyGameStart which of the three it's handling.
let _pendingFloorChange = false;
// True only once gameStart's non-reconnect branch has actually run
// restoreFromSave() (or made the deliberate "no data yet, start fresh" call
// for a genuinely new account) at least once this session. The authOk
// reconnect-guard below used to key off `player` merely being non-null, but
// `player` is already assigned (blank, via makePlayer() in selectChar())
// the instant the FIRST authOk's char-select flow starts — well before its
// matching gameStart/restoreFromSave has round-tripped. A slow/flaky
// connection that drops and reconnects in that window made a second authOk
// arrive while player was still that blank object, which the old check
// couldn't tell apart from a legitimate live reconnect: it took the
// reconnect branch, sent the blank stats to the server as "current", and the
// very next autosave persisted them — wiping progress (see the '_lastStats'
// guard added in server/index.js's selectChar handler for the matching
// server-side half of this fix). Until this flag is true, every authOk is
// treated as the original fresh login, however many reconnects happen first.
let _playerRestored = false;
// Last-ditch backstop for the same class of bug as _playerRestored, covering
// any path (present or future) that reaches state==='playing' without real
// data behind it. _accountIsNew comes straight from authOk's isNewAccount —
// the server's own "this telegramId had no record" answer, the only reliable
// way to tell "this character legitimately has nothing yet" apart from "the
// character has progress but this session failed to load it." _sessionHasRealData
// records whether the restore that actually ran carried anything. Together
// they let _emitSaveProgress refuse to write a blank save to the DB for an
// account the server says already exists — the write that turned the
// load-time race below into permanent data loss.
let _accountIsNew = false;
let _sessionHasRealData = false;

// ── Network clock ───────────────────────────────────────────────────────────
// Every snapshot carries `t`, the server's Date.now() at the moment it was
// cast. Comparing that to the moment it arrives here gives
//
//     t - arrival  =  (serverClock - localClock) - oneWayDelay
//
// so no single sample is the clock offset: every one of them is the offset
// minus however long that particular packet spent in flight. Since the delay
// term is always positive, the sample from the FASTEST packet is the closest
// to the truth, i.e. the offset is the *maximum* of that expression, not its
// average.
//
// Averaging it (the EMA this replaces) tracked "offset minus MEAN delay"
// instead, which is the bug that made other players stutter at a perfectly
// good ping: mean delay moves with congestion, so when the link got busier the
// estimate slid, the render clock below slid back with it, the interpolation
// buffer effectively shrank, and playback hit the end of the buffer — freeze,
// then jump when the next packet landed. A burst of late packets dragged it
// for about a second (the EMA's time constant) and then it drifted back, which
// is the slow rubber-banding on top.
//
// The max is taken over a sliding window of one-second buckets rather than
// over all time, so a genuinely fast sample can age out and the estimate can
// still follow real clock drift between the two machines.
const _CLK_BUCKET_MS = 1000;
const _CLK_BUCKETS   = 8;             // 8s of history
const _clkBuckets    = new Float64Array(_CLK_BUCKETS).fill(-Infinity);
let _clkBucketAt     = 0;             // start time of the bucket being filled
let _clkBucketIdx    = 0;
// Best estimate of (serverClock - performance.now()), or null before the first
// packet. performance.now() and not Date.now(): the render clock has to be
// monotonic, and Date.now() is wall time — NTP steps it, and a phone waking
// from sleep steps it hard.
let _clkOffset = null;
// The smoothed clock actually used for playback, and the real time it was last
// advanced at. This is what never jumps: see netClockNow().
let _clkNow = null, _clkNowAt = 0;
// Beyond this the link is not jittering, something discontinuous happened (a
// reconnect, the server's own clock stepping, the tab resuming) — ride the
// rate limiter over that and playback would crawl for minutes.
const _CLK_STEP_MS = 1000;

// Server time as playback should see it: monotonic, and never stepped. When
// the estimate moves, the clock's RATE is nudged by at most ±5% until it has
// caught up, so a correction is spread over hundreds of milliseconds instead
// of landing in one frame. Rate stays strictly positive, so this can never
// run backwards — and running backwards is what interpolation cannot survive.
function netClockNow() {
  if (_clkOffset === null) return 0;
  const perf = performance.now();
  const target = perf + _clkOffset;
  if (_clkNow === null) { _clkNow = target; _clkNowAt = perf; return _clkNow; }
  const err = target - _clkNow;
  if (Math.abs(err) > _CLK_STEP_MS) { _clkNow = target; _clkNowAt = perf; return _clkNow; }
  const realDt = Math.max(0, perf - _clkNowAt);
  _clkNowAt = perf;
  // err/1000 → a 50ms error is corrected at 5%, i.e. over ~1s; anything
  // smaller, proportionally gentler.
  const rate = 1 + Math.max(-0.05, Math.min(0.05, err / 1000));
  _clkNow += realDt * rate;
  return _clkNow;
}

// Drops everything measured about the previous link. _clkNow deliberately
// survives: it is the monotonic playback clock, and the first sample after
// this re-seeds _clkOffset, which netClockNow() then converges to by rate.
function _netClockReset() {
  _clkBuckets.fill(-Infinity);
  _clkBucketAt = 0;
  _clkBucketIdx = 0;
  _clkOffset = null;
  _jitIdx = 0; _jitCount = 0;
  // The peak describes the old route's buffer needs, not the new one's.
  // Dropped rather than kept: holding a wide buffer earned on a dying
  // cellular link would follow the player back onto wifi for the next TAU.
  // _interpMs itself is left where it is and re-converges by the same slow
  // release as always, so the reconnect costs no hitch.
  _neededPeak = _INTERP_MIN - _INTERP_FLOOR; _neededAt = 0;
  _netLastSnapT = -Infinity; _netLastPktAt = -Infinity;
}

// Called with every snapshot's server timestamp.
function _netClockSample(t) {
  const perf = performance.now();
  const sample = t - perf;
  if (_clkBucketAt === 0) _clkBucketAt = perf;
  // Roll forward however many buckets have elapsed, clearing each one we pass
  // so stale maxima can't survive a quiet stretch.
  while (perf - _clkBucketAt >= _CLK_BUCKET_MS) {
    _clkBucketAt += _CLK_BUCKET_MS;
    _clkBucketIdx = (_clkBucketIdx + 1) % _CLK_BUCKETS;
    _clkBuckets[_clkBucketIdx] = -Infinity;
  }
  if (sample > _clkBuckets[_clkBucketIdx]) _clkBuckets[_clkBucketIdx] = sample;
  let best = -Infinity;
  for (let i = 0; i < _CLK_BUCKETS; i++) if (_clkBuckets[i] > best) best = _clkBuckets[i];
  if (best > -Infinity) _clkOffset = best;
  // How much longer than the best-case this packet took — zero on the fast
  // path, the size of the spike for a late one. Diagnostics only.
  _netJitterSample(Math.max(0, _clkOffset - sample));
  // The front edge playback is chasing. Snapshots are ordered (socket.io runs
  // over TCP), but guarded anyway rather than assumed.
  if (t > _netLastSnapT) _netLastSnapT = t;
  _netLastPktAt = perf;
}

// ── Adaptive interpolation delay ────────────────────────────────────────────
// Other players are rendered this far in the past. A single fixed value (110ms,
// what this used to be) is wrong in both directions: too small to stop the
// stutter on the links that actually suffer from it, and needlessly far in the
// past for everyone else.
//
// Sized from neededInterp = clkNow - _netLastSnapT: the delay that would be
// EXACTLY enough, right now, with nothing to spare, for playback to not have
// run past the newest snapshot. Computed every rendered frame (not just on
// packet arrival — see the note below) from _clkNow and _netLastSnapT alone,
// which is what makes it safe to feed into a peak/decay filter: neither of
// those depends on the CURRENT interpolation delay, so a value recorded a
// moment ago means exactly the same thing now as it did then. (An earlier
// version of this stored raw MARGIN — literally "newest snapshot minus
// current playback time" — which bakes in whatever the delay happened to be
// at sample time. As the delay grew in response to one bad moment, old
// samples recorded before it grew kept comparing as "still not enough" for as
// long as they sat in history, which is what caused the runaway growth this
// replaces.)
//
// Sampled EVERY FRAME, not on packet arrival. Arrival is when the equivalent
// "how far ahead did this land" quantity is at its best — it only gets worse
// between packets — so sampling only there measures the best case and misses
// the whole failure mode where the stream itself is uneven rather than late.
// That is not hypothetical: Room.js skips a cast entirely when it has nothing
// to say to a player and drops to a 1Hz idle heartbeat, and the stream is
// volatile, so casts are dropped on a busy link by design.
//
// Gated on at least one remote player actually MOVING (and on the stream
// still flowing — see _INTERP_STALE_MS below). Without the moving gate, the
// idle heartbeat alone would drive neededInterp up by a full second between
// packets — meaningless when the reason the server sent nothing is that
// nothing moved, and disastrous fed into a peak detector that can't tell "no
// data because nothing happened" from "no data because the link died."
const _INTERP_MIN = 70;    // one packet interval + a little
const _INTERP_MAX = 320;   // past this the link is broken, not jittery
// Safety margin added on top of whatever the peak detector below says is
// strictly required, covering frame-scheduling noise (rAF jitter, a
// main-thread hiccup) that isn't a network signal at all and so isn't part of
// neededInterp itself.
const _INTERP_FLOOR = 15;
// How long a single bad moment keeps costing buffer. neededInterp jumps the
// peak up INSTANTLY on a new worse sample (an under-sized buffer is a visible
// stall — there's nothing to gain by phasing that in), then relaxes back down
// toward whatever is currently being observed with this time constant. A
// pattern that recurs faster than TAU (a bad episode every few seconds) keeps
// re-triggering the peak before it has decayed, so the buffer stays sized for
// it; a single isolated blip decays away within a couple of TAU and stops
// costing anything.
//
// This replaces two earlier designs that both tracked "the worst value over a
// fixed window" and both failed for reasons a window structurally cannot
// avoid. A hard minimum is dominated by a single outlier for that outlier's
// ENTIRE window lifetime: one 150ms hiccup on an otherwise perfect link pinned
// the buffer at its 320ms ceiling for over 20 seconds, because the min stayed
// poisoned by that one sample for as long as it remained anywhere in the 4s
// window, re-triggering a fresh widen on every one of the ~40 bucket-rolls it
// was visible for. A percentile fixed THAT (a lone sample can't move a
// percentile), but then needed the real pattern it was sized against to be
// wide enough, in bucket-count terms, to cross the percentile threshold — a
// genuine 300ms burst inside a 4-second/40-bucket window needed 5+ bad
// buckets to register at p90 and simply went undetected, so a link with real
// periodic trouble (180ms spikes every 4s) still starved. A continuous decay
// has neither failure mode: there is no "in window / out of window" edge for
// any one sample to land on the wrong side of.
const _INTERP_TAU_MS = 2000;
// Nothing for this long means the stream has stopped rather than fallen
// behind. Generously past the server's own 1Hz idle heartbeat, because the
// heartbeat is the floor on how often ANYTHING arrives, and a player with
// company gets 20 casts a second. A stream that has genuinely stopped is not
// a buffer that's too small — widening cannot help a link with nothing coming
// down it at all — so those moments are excluded rather than read as an
// infinite deficit.
const _INTERP_STALE_MS = 400;

// Peak-hold state: the current (decaying) worst neededInterp, and when it was
// last updated.
let _neededPeak = _INTERP_MIN - _INTERP_FLOOR;
let _neededAt = 0;
// Newest server timestamp seen on any snapshot — the front edge playback is
// chasing — and when the last packet actually landed, for the staleness guard
// above.
let _netLastSnapT = -Infinity;
let _netLastPktAt = -Infinity;
// Current (smoothed) and desired interpolation delay.
let _interpMs = 110, _interpTarget = 110;
let _interpAt = 0;

// Diagnostics only (perf overlay): how much later than best-case packets are
// arriving. Not what the buffer is sized from — see above — but the single
// most useful number for telling a bad link from a bad server tick.
const _JIT_N = 100;
const _jitBuf = new Float32Array(_JIT_N);
let _jitIdx = 0, _jitCount = 0;

function _netJitterSample(ms) {
  _jitBuf[_jitIdx] = ms;
  _jitIdx = (_jitIdx + 1) % _JIT_N;
  if (_jitCount < _JIT_N) _jitCount++;
}

// Called once per rendered frame from the interpolation loop (js/game.js).
// `anyMoving`: whether any remote player was actually being interpolated in
// motion this frame — see the gate note above for why an idle world must not
// feed this.
function netMarginTick(anyMoving) {
  if (_clkNow === null || _netLastSnapT === -Infinity) return;
  const perf = performance.now();
  if (_neededAt === 0) _neededAt = perf;
  const dt = Math.max(0, perf - _neededAt);
  _neededAt = perf;

  const flowing = (perf - _netLastPktAt) <= _INTERP_STALE_MS;
  if (anyMoving && flowing) {
    const needed = _clkNow - _netLastSnapT;
    if (needed > _neededPeak) {
      _neededPeak = needed;   // instant attack
    } else {
      // Exponential relax toward the current sample — old peaks fade
      // continuously rather than falling off a window's edge.
      const decay = Math.exp(-dt / _INTERP_TAU_MS);
      _neededPeak = needed + (_neededPeak - needed) * decay;
    }
  }
  // Recomputed every call (not only when the peak actually moved) so the
  // target stays in lockstep with the peak with no separate "did it change"
  // bookkeeping — this is cheap, it's one clamp.
  _interpTarget = Math.max(_INTERP_MIN, Math.min(_INTERP_MAX, _neededPeak + _INTERP_FLOOR));
}

// Read-only views for the perf overlay (js/game.js): the measured jitter the
// buffer is sized from, and the buffer itself. Separate from netInterpMs()
// below because that one ADVANCES the smoothing — the overlay must be able to
// display the value without also driving it.
function netInterpCurrent() { return _interpMs; }
// ── the one place a disconnected player is told anything ────────────────────
// Built as DOM rather than drawn on a canvas: when this is needed the page is
// either about to be replaced or the world has stopped ticking, and the
// canvases may be mid-frame or not up at all.
//
// It carries TWO states, because for months it only carried one and the other
// one had nowhere to go:
//
//   'blocking'  — a deploy landed, the page reloads in 900ms. Full screen,
//                 opaque, and latched: nothing may take it down, because the
//                 document behind it is already dead.
//
//   'banner'    — the socket is down and we are trying to get it back. A strip
//                 across the top, pointer-events:none, removed the moment
//                 'connect' fires. Deliberately NOT full screen: the link may
//                 come back in 300ms, and blacking out a game that is about to
//                 resume is its own bug.
//
// The second state exists because showAuthError() — the only thing every
// connect_error path called — writes into #auth-error, which lives inside
// #login-screen (index.html), which is display:none 420ms after login. So an
// in-game player got the correct string, in all six languages, written into a
// hidden element. What they actually saw during a deploy was: the world
// freezes, four seconds later every monster and every other player vanishes
// and the chat and teleport buttons disappear (_scheduleWorldWipe), then two
// to ten seconds standing alone on an empty map with NO TEXT ANYWHERE, then
// the reload banner. Indistinguishable from the game being broken, and the
// reason "игра сломалась" arrives after every restart.
const _NET_NOTICE_ID = 'build-reload';   // id kept: it is the reload overlay's
let _netNoticeLatched = false;           // set by the reload state, never unset

function _netNotice(text, blocking) {
  if (_netNoticeLatched) return;
  let d = document.getElementById(_NET_NOTICE_ID);
  if (!d) {
    d = document.createElement('div');
    d.id = _NET_NOTICE_ID;
    document.body.appendChild(d);
  }
  d.style.cssText = blocking
    ? 'position:fixed;inset:0;z-index:99999;display:flex;align-items:center;'
      + 'justify-content:center;background:rgba(12,8,13,.92);color:#edc174;'
      + 'font:600 15px system-ui,Arial;text-align:center;padding:24px;'
    // pointer-events:none is not cosmetic. This element is put up by a timer
    // and taken down by a socket event, and if those two ever fail to pair up
    // a full-width bar that ate taps would lock the player out of the game
    // entirely. It can be wrong and still be harmless.
    : 'position:fixed;left:0;right:0;top:0;z-index:99998;pointer-events:none;'
      + 'display:flex;align-items:center;justify-content:center;'
      + 'background:rgba(12,8,13,.92);color:#edc174;'
      + 'font:600 13px system-ui,Arial;text-align:center;'
      + 'padding:calc(6px + env(safe-area-inset-top)) 14px 6px;';
  d.textContent = text;
  if (blocking) _netNoticeLatched = true;
}

function _hideNetNotice() {
  if (_netNoticeLatched) return;
  const d = document.getElementById(_NET_NOTICE_ID);
  if (d) d.remove();
}

// A second of "обновление" instead of a silent freeze.
function _showReloadNotice() {
  _netNotice(typeof t === 'function' ? t('updateReloading') : 'Обновление — перезаходим...', true);
}

// ── when the banner goes up ─────────────────────────────────────────────────
// Not immediately. A socket that drops and is back inside a second is the
// single most common event in this client — mobile backgrounding alone does it
// several times an hour — and flashing a bar for it would be its own kind of
// broken. socket.io's reconnect backoff starts at ~1s, so anything that
// recovers cleanly recovers before this fires.
//
// The ceiling is set by _WORLD_WIPE_AFTER_MS (4000): the player MUST have been
// told before the world empties under them, because an empty map with no text
// is precisely the frame this whole change exists to delete.
const _NET_NOTICE_AFTER_MS = 1500;
let _netNoticeTimer = null;

function _scheduleNetNotice() {
  // A kicked session is over by the server's decision and the 'kicked' handler
  // has already put the splash back up with its own explanation
  // (loggedInElsewhere). Telling that player there is "no connection to the
  // server" would be both wrong and the last thing they read.
  if (_kicked || _netNoticeTimer || _netNoticeLatched) return;
  _netNoticeTimer = setTimeout(() => {
    _netNoticeTimer = null;
    if (_kicked || (socket && socket.connected)) return;
    _netNotice(typeof t === 'function' ? t('noServerConn') : 'Нет соединения с сервером', false);
  }, _NET_NOTICE_AFTER_MS);
}

function _cancelNetNotice() {
  if (_netNoticeTimer) { clearTimeout(_netNoticeTimer); _netNoticeTimer = null; }
  _hideNetNotice();
}
// Enemy deltas this session had to throw away because the full record they
// belong to never arrived (the world cast is volatile — it drops rather than
// queues). A healthy link is 0; anything else is monsters that stood still or
// never appeared. Shown in the perf overlay.
let _netLostHandles = 0;
function netLostHandles() { return _netLostHandles; }
// Ask the server to re-send every enemy in range in full, forgetting what it
// believes this client already holds. Used when the client has reason to think
// its picture is stale rather than merely incomplete — coming back from the
// background is the case that matters, because the cast is volatile and a
// hidden page received none of it. Rate-limited on the server as well.
function netResyncWorld() {
  if (socket && socket.connected) socket.emit('enemyResyncAll');
}
// Оффлайн-фарм: список локаций и запуск (server/handlers2/offline.js).
function netOfflineFarmInfo() {
  if (socket && socket.connected) socket.emit('offlineFarmInfo');
}
function netOfflineFarmStart(loc) {
  if (socket && socket.connected) socket.emit('offlineFarmStart', { loc });
}
// Computed on read rather than per packet — only the overlay ever asks, and
// only while it is on screen.
function netJitterP95() {
  if (!_jitCount) return 0;
  const tmp = Array.prototype.slice.call(_jitBuf, 0, _jitCount);
  tmp.sort((a, b) => a - b);
  return tmp[Math.min(tmp.length - 1, Math.floor(tmp.length * 0.95))] || 0;
}

// The delay itself has to move gently, and NOT symmetrically. Playback time is
// (clock - delay), so GROWING the delay pushes playback back toward the past:
// change it in one step and every other player visibly stalls for exactly
// that many ms. Capped at up to 1ms of delay per ms of real time — i.e.
// growth can fully absorb a deficit that is itself growing in real time,
// which matters because the peak detector above can raise its target within a
// single ~200-300ms burst, and if the smoothing here can't keep pace with
// THAT, the buffer is sized correctly on paper but still starves during every
// occurrence (measured: at the old single shared rate of 0.15, a recurring
// 180ms-spike link still starved ~9-13% of frames despite the peak detector
// correctly flagging the need; at up to 1.0 that drops to under 1%, with
// overshoot bounded to single-digit ms — comfortably inside what the
// extrapolation in js/game.js already covers on its own).
//
// Shrinking stays at the old slow rate: it is optimisation, never urgent, and
// a symmetric (fast/fast) controller was measurably worse for the same reason
// found in the earlier window-based design — a link that spikes every few
// seconds re-widened and re-narrowed in step with the spikes, and that
// oscillation is itself a playback-rate wobble.
function netInterpMs() {
  const perf = performance.now();
  if (!_interpAt) { _interpAt = perf; return _interpMs; }
  const dt = Math.max(0, perf - _interpAt);
  _interpAt = perf;
  const err = _interpTarget - _interpMs;
  const rate = err > 0 ? 1.0 : 0.15;
  const step = Math.min(Math.abs(err), dt * rate);
  _interpMs += Math.sign(err) * step;
  return _interpMs;
}

const _SNAP_MAX   = 10;   // ~250ms of buffer
// Staggers the out-of-range enemy sweep in the gameState handler — once a
// second is plenty for something the server already stopped sending.
let _aoiPruneTick = 0;

// RTT ping measurement — updated every _PING_EVERY_MS, read by perf overlay
let _pingMs = -1;
let _pingTimer = null;
const _PING_EVERY_MS = 2000;
// Watchdog state — see the ping loop in netConnect. Four unanswered probes is
// eight seconds: long enough that a brief stall or a GC pause on either side
// can't trip it, short enough that a player is back in the game in seconds
// instead of the two minutes the protocol timeout allows.
//
// Counted in probes, NOT as "now - lastPongAt", because that wall-clock form
// could not tell a dead link from a frozen client, and killed healthy sockets
// for the second reason constantly. Everything that stops this timer from
// running on schedule — a hidden tab (browsers throttle background timers to
// as little as once a minute), the Telegram WebView suspended while the player
// answers a message, a long main-thread stall on a weak phone — makes the next
// tick read many seconds of "silence" that the link had nothing to do with.
// The old check reconnected on the spot: the world was wiped and re-fetched,
// the server kicked and re-seated the session, and to the player it looked
// like the game randomly reconnects itself on a perfectly good connection.
// A counter can be forgiven instead (see _pingTick), so only silence actually
// observed by a running client counts against the link.
let _pongMissed = 0;
const _PONG_MISS_LIMIT = 4;
// Set once this session has been kicked in favour of another login (see the
// 'kicked' handler). Every automatic path back onto the wire checks it: this
// session is over by the server's decision, and re-establishing it would just
// kick the session that replaced it.
let _kicked = false;
// Wall-clock time the watchdog tick last ran, to detect that it did not.
let _lastPingTickAt = 0;
// How late a tick may be before we treat it as the timer having been frozen
// rather than as elapsed time we can hold the link responsible for. Ordinary
// jitter is tens of milliseconds; a throttled or suspended timer overshoots by
// seconds, so anything past one extra interval is the latter.
const _TICK_LATE_MS = _PING_EVERY_MS * 2;

// Give the link a fresh, full silence budget. Called whenever we learn that
// the previous budget was spent on something other than the link being quiet:
// a new connection, or the client coming back from being frozen.
function _resetPingWatchdog() {
  _pongMissed = 0;
  _lastPingTickAt = Date.now();
}

// Watchdog + latency probe, one tick every _PING_EVERY_MS.
//
// engine.io only gives up after pingInterval + pingTimeout, and a link that
// black-holes (Wi-Fi to LTE handover, a sleeping radio, a WebView suspended in
// the background) does not close the TCP connection — it just goes quiet.
// Until the protocol timeout fires the client believes it is online and shows
// a frozen world without even trying to reconnect. We already round-trip every
// two seconds for the latency readout, so unanswered probes are a far faster
// signal: reconnect after four of them instead of waiting out the protocol.
function _pingTick() {
  const now = Date.now();
  const sinceTick = _lastPingTickAt ? now - _lastPingTickAt : 0;
  _lastPingTickAt = now;
  if (_kicked) return;
  if (!socket?.connected) return;

  // This tick fired far later than it was scheduled to, so the timer itself
  // was stopped — the tab was hidden and throttled, the WebView suspended, or
  // the main thread blocked. Probes that were never sent cannot have gone
  // unanswered, and the gap says nothing about the link, so start the budget
  // over rather than spending it on time we spent frozen. The link still gets
  // checked, just from here: if it really did die while we were away, the next
  // four probes go unanswered and the reconnect happens ~8s from now.
  if (sinceTick > _TICK_LATE_MS) _pongMissed = 0;
  // Same reasoning, ahead of time: a hidden page is exactly where the timer is
  // least trustworthy, and nobody is looking at the world anyway. Keep probing
  // (the readout stays warm and engine.io still has its own timeout), but do
  // not tear down a session on evidence gathered in that state.
  else if (_pongMissed >= _PONG_MISS_LIMIT && !_isPageHidden()) {
    _resetPingWatchdog(); // don't re-fire every tick while it reconnects
    _pingMs = -1;
    socket.disconnect();
    socket.connect();
    return;
  }

  _pongMissed++;
  // Deliberately not volatile: socket.io drops a volatile packet whenever the
  // transport is not writable at that instant, and a probe that was silently
  // discarded before it left is indistinguishable here from one the server
  // never answered. Four such drops in a row used to disconnect a healthy
  // session. It is one tiny packet every two seconds — send it for real.
  socket.emit('_ping', now);
}

function _isPageHidden() {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

// Coming back to the foreground after the tab/WebView was hidden: the timer
// above was throttled or stopped for the whole time away, so whatever the
// watchdog has counted up is about us, not about the link. Clear it and probe
// straight away — a link that really did die while we were backgrounded is
// then caught by the normal budget, instead of every single return to the app
// tearing down a working session.
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    _resetPingWatchdog();
    if (socket?.connected) socket.emit('_ping', Date.now());
  });
}

// ── which CLIENT this connection belongs to ─────────────────────────────────
// The server allows one live session per account and closes the previous one
// when a second appears. The hard part there is not closing it — it is telling
// a SECOND DEVICE apart from this same client coming back after a dropped
// tunnel, because both arrive as "a new socket id for an account that already
// has one", and treating a reconnect as a second device logs people out for a
// blip. This tag is what makes them distinguishable: the server compares it
// against the tag of the connection it is about to replace (see _claimSlot,
// server/session.js).
//
// sessionStorage, not localStorage: it is per-TAB, which is exactly the line
// that has to be drawn. A reload keeps the tag — same window, same player,
// a reclaim. A second tab gets its own, and so does the Mini App next to a
// desktop browser — a real second client, and a real takeover.
//
// In the handshake rather than in the login payload because the Login Widget's
// payload (the Android wrapper's path) is HMAC'd over every field it carries,
// and one extra key there fails the check. Private mode can refuse to store
// it; the in-memory value then lasts as long as the page, which is as long as
// it is needed. A tag that cannot be produced at all is not fatal — the server
// falls back to assuming a second device, which closes the other session
// either way and only changes whether it is told why.
let _clientTag = null;
function _netClientTag() {
  if (_clientTag) return _clientTag;
  try { _clientTag = sessionStorage.getItem('_libClientTag') || null; } catch (_) { /* private mode */ }
  if (!_clientTag) {
    _clientTag = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
    try { sessionStorage.setItem('_libClientTag', _clientTag); } catch (_) { /* private mode */ }
  }
  return _clientTag;
}

// ── не логиниться в сервер, с которого мы всё равно сейчас уйдём ────────────
// Каждый деплой каждый игрок логинился ДВАЖДЫ, и вот почему.
//
// 'connect' вызывал onReady() безусловно — то есть socket.emit('loginTelegram
// WebApp'). Сразу за этим приходил 'serverBuild', обнаруживал, что хеш бандла
// на странице устарел, и через 900мс делал location.reload(). Логин при этом
// никто не отменял: он уже ушёл на сервер и был выполнен целиком.
//
// Один логин — это около 15 последовательных обращений к базе (s.login() →
// _claimSlot, refreshVip, refreshClan, шесть чтений fullState(), затем
// savedView, vipOf, clanOf, dataView, canMessage, tonAddressOf в finishLogin).
// Значит каждый игрок делал ~30 вместо ~15 — против пула на 12 соединений, в
// ту самую секунду, когда переподключаются все сразу. Первые 15 из них не
// нужны никому: страница перезагрузится и всё это повторит заново.
//
// Порядок здесь важнее самого флага. 'serverBuild' отправляется сервером в
// начале обработчика connection (server/app.js), то есть ПОСЛЕ пакета CONNECT,
// на который клиент поднимает событие 'connect'. Одного флага «мы уже знаем
// про несовпадение» мало: на первом же переподключении к новой сборке флага
// ещё нет, и лишний логин снова уходит. Поэтому логин не отменяется, а
// ЗАДЕРЖИВАЕТСЯ до ответа на вопрос «та ли это сборка» — и оба порядка событий
// становятся одинаково правильными.
//
// Цена задержки в норме нулевая: 'serverBuild' летит тем же TCP-потоком сразу
// за CONNECT, снимает гейт в том же круге событий и логин уходит немедленно.
// Таймер ниже — только страховка на случай, если пакет не дошёл вовсе; без
// него потерянный 'serverBuild' означал бы игрока, навсегда застрявшего на
// сплеше, что куда хуже лишнего логина.
const _LOGIN_GATE_MS = 1000;
let _buildMismatch = false;   // сборка сервера не наша — идём на reload, не на логин
let _pendingLogin = null;     // onReady, который ещё не выполнен
let _loginGateTimer = null;

function _gateLogin(onReady) {
  if (!onReady) return;
  if (_buildMismatch) return;
  _pendingLogin = onReady;
  if (_loginGateTimer) clearTimeout(_loginGateTimer);
  _loginGateTimer = setTimeout(_releaseLogin, _LOGIN_GATE_MS);
}

// Вызывается из обработчика 'serverBuild' — на совпадении сборок и на ветке
// «перезагрузка не помогла». Вторая важна не меньше первой: там мы сознательно
// НЕ перезагружаемся, и если бы гейт не снимался, игрок со старым бандлом
// остался бы на сплеше навсегда вместо того, чтобы просто войти в игру.
function _releaseLogin() {
  if (_loginGateTimer) { clearTimeout(_loginGateTimer); _loginGateTimer = null; }
  const fn = _pendingLogin;
  _pendingLogin = null;
  if (!fn || _buildMismatch) return;
  fn();
}

// ── Socket setup ──────────────────────────────────────────────
// Радиус удара монстра — тот же, что у сервера (Room.js _tick: e.atkRange,
// иначе size + 20). atkRange на клиент не приходит, поэтому берём его из
// тех же определений, откуда его берёт сервер: личи Подземелья и Владыка.
function _enemyAtkReach(eid, id, size) {
  if ((id === 'dungeon_boss' || id === 'throne_epic') && typeof DUNGEON_BOSS_ATK_RANGE !== 'undefined') return DUNGEON_BOSS_ATK_RANGE;
  if (typeof eid === 'string' && typeof DUNGEON_LICH !== 'undefined') {
    for (const k in DUNGEON_LICH) if (DUNGEON_LICH[k].eid === eid) return DUNGEON_LICH[k].atkRange || 210;
  }
  return (size || 20) + 20;
}

function netConnect(onReady) {
  // Уже подключены — сборка на этом соединении давно проверена, гейт бы только
  // добавил секунду ожидания на ровном месте. Флаг всё равно проверяется:
  // reload уже назначен, логин отсюда был бы ровно тем лишним логином, ради
  // которого всё это написано.
  if (socket && socket.connected) { if (onReady && !_buildMismatch) onReady(); return; }
  if (socket) { socket.disconnect(); socket = null; }
  socket = io(SERVER_URL, {
    transports: ['websocket'],  // skip polling — polling adds 200-400ms per packet
    upgrade: false,
    // Re-sent by socket.io on every reconnect, so the tag is on the handshake
    // of every socket this page ever opens — which is what lets the server see
    // a reconnect as one.
    auth: { client: _netClientTag() },
  });

  socket.on('connect', () => {
    // Соединение есть — плашка «нет связи» больше не описывает реальность, и
    // снимается до всего остального, чтобы она не пережила даже те несколько
    // миллисекунд, что занимает восстановление сессии ниже.
    _cancelNetNotice();
    // Не onReady() напрямую: логин ждёт 'serverBuild'. См. _gateLogin.
    _gateLogin(onReady);
    // A fresh socket knows nothing about what we last told the server —
    // force the next netSendMove to send rather than compare against a
    // position the old connection reported.
    _lastSentX = null;
    // The clock estimate is about THIS link. A reconnect can land on a
    // different route (wifi → cellular is the common one) with a different
    // baseline delay, and the old window's maxima would hold the estimate at
    // the previous route's value for the next 8 seconds. The jitter history
    // is dropped for the same reason. Playback rides on _clkNow meanwhile,
    // which is left alone — it is monotonic and re-converges by rate, so the
    // reconnect costs no visible hitch.
    _netClockReset();
    _resetPingWatchdog();
    // Start RTT ping loop
    if (_pingTimer) clearInterval(_pingTimer);
    _pingTimer = setInterval(_pingTick, _PING_EVERY_MS);
  });

  _initGramHandlers(socket);
  _initMarketHandlers(socket);
  _initPetCraftHandlers(socket);
  _initEventBossHandlers(socket);
  _initPrefsErrorHandler(socket);

  socket.on('_pong', t0 => { _pingMs = Date.now() - t0; _pongMissed = 0; });

  // ── every refusal the player sees, that they SHOULDN'T ────────────────────
  // Not every '*Error' event is worth an alert: "Недостаточно золота" is the
  // game working. Two kinds are worth one, and both are invisible today.
  //
  //   * a generic server error — that is act()'s answer when a handler threw
  //     something with no message for the player. The server alerts on those
  //     already, but only the client knows WHICH SCREEN the player was on.
  //
  //   * an error event with no message at all — the client shows nothing, so
  //     from the player's side the button simply did not work. That is the
  //     shape of report we have been getting and could never trace.
  //
  // Ordinary refusals are recorded server-side in player_logs (session.act),
  // so they are answerable without being announced.
  socket.onAny((ev, data) => {
    if (!/Error$/.test(ev)) return;
    const msg = (data && data.msg) || '';
    if (msg && !/Ошибка сервера/.test(msg)) return;
    if (typeof window.__reportClientError === 'function') {
      window.__reportClientError('socket:' + ev, msg || '(без текста)');
    }
  });

  socket.on('connect_error', (err) => {
    // Обе половины, и обе нужны. showAuthError пишет в #auth-error внутри
    // #login-screen — это правильный адрес РОВНО до логина, пока сплеш ещё на
    // экране, и мёртвый адрес через 420мс после него. Плашка ниже — то же
    // самое сообщение там, где его увидит игрок, который уже в игре.
    showAuthError(typeof t === 'function' ? t('noServerConn') : 'Нет соединения с сервером');
    _scheduleNetNotice();
    // Not while the page is hidden: a backgrounded tab loses its socket as a
    // matter of course, and every app switch would be an alert about a player
    // who is simply not looking at the game right now.
    if (!document.hidden && typeof window.__reportClientError === 'function') {
      window.__reportClientError('connect', (err && err.message) || 'connect_error');
    }
  });

  socket.on('authOk', ({ username, savedData, isNewAccount, clanInfo, gramBalance, gramWallet, refLink, vipData, nexumBalance, topPlayer, vipAuras, seasonTicketActive, canMessage, linkedWallet, walletEverLinked }) => {
    _authOkReceived = true;
    netUsername = username;
    _seasonTicketActive = !!seasonTicketActive;
    // Rating leader, for the aura in pixi-world.js. Carried on authOk so a
    // client that joins between two 'topPlayer' broadcasts still knows.
    window._topPlayer = topPlayer || null;
    // The server had no record for this telegramId — either a genuine first
    // login, or an account that existed before but was deleted from the DB
    // (e.g. by an admin). Either way there's nothing to resume: clear the
    // remembered class so _showCharSelect's fallback doesn't resurrect the
    // old (deleted) character's class from this device's local cache.
    if (isNewAccount) {
      try { localStorage.removeItem(_lastCharTypeKey()); } catch (_) {}
    }
    // Only ever widens (never resets to false on a later authOk): once the
    // server has told us this account is brand new, a reconnect's authOk
    // reporting otherwise must not retroactively lock this session out of
    // saving its first, still-empty state. See _emitSaveProgress.
    if (isNewAccount) _accountIsNew = true;
    if (clanInfo && typeof onClanData === 'function') onClanData(clanInfo);
    // Store GRAM info globally
    window._gramBalance   = gramBalance   || 0;
    // Normalised on arrival like every other address (see _gramFriendly). It
    // is the same GRAM_WALLET the deposit intent carries, nothing reads it
    // today, and that is precisely why it is converted here: a raw address
    // parked on window is one render away from a player's screen.
    window._gramWallet    = _gramFriendly(gramWallet || '');
    // ── the PLAYER's own wallet, which is a DIFFERENT address ──────────
    // _gramWallet above is GRAM_WALLET: where everybody DEPOSITS TO. This one
    // is the wallet this account has linked, and it is what the withdrawal
    // form pre-fills and what the wallet card calls «привязан».
    //
    // It arrives from the server, so it is on every device — which is the whole
    // bug: it used to live only in tcAddress(), and tcAddress() is TON Connect
    // restoring a session out of THIS browser's localStorage. The phone
    // remembered and the desktop had never heard of it.
    //
    // Normalised on arrival like every other address, even though the column
    // can only hold the friendly form: the rule is that an address is converted
    // at the boundary it enters this client through, not at each render site.
    window._linkedWallet  = linkedWallet ? _gramFriendly(linkedWallet) : null;
    // Whether the ACCOUNT has ever linked one — the bit that separates "never
    // linked" from "unlinked on purpose". _onTonConnectChange reads it to decide
    // whether a wallet session this browser merely RESTORED may be published to
    // the account. Without it, unlinking on one device is undone by opening
    // another.
    window._walletEverLinked = !!walletEverLinked;
    window._refLink       = refLink       || '';
    window._vipData       = vipData       || { level: 0, deposited: 0, pending: [] };
    window._nexumBalance  = nexumBalance  || 0;
    // Usernames of online VIP players who get an aura (js/pixi-world.js).
    // Sent as a whole roster, both here and via the 'vipAuras' broadcast
    // below, so it self-heals rather than drifting on a missed delta.
    window._vipAuraUsers = new Set(vipAuras || []);

    // netConnect()'s 'connect' handler re-sends the login on EVERY socket.io
    // reconnect, not just the first — mobile network drops/backgrounding
    // trigger this routinely mid-session. authOk always fires in response,
    // so without this guard every reconnect re-ran the char-select flow,
    // which calls selectChar() -> player = makePlayer(type), silently
    // discarding whatever progress happened since the last save. If we
    // already have a live player, this is a reconnect, not a fresh login:
    // just re-establish the server-side room/floor with our current
    // in-memory stats and leave the local player untouched.
    if (typeof player !== 'undefined' && player && _playerRestored) {
      _isReconnectRejoin = true;
      netSelectChar(player.type, _buildSaveStats());
      return;
    }

    _savedData = savedData || null;
    const _ls = document.getElementById('login-screen');
    if (_ls) {
      _ls.classList.add('splash-out');
      setTimeout(() => { _ls.style.display = 'none'; }, 420);
    }
    // The write-access gate, if this player needs one — see _waShouldGate for
    // the four ways of not needing one. It stands BEFORE the character select
    // rather than replacing it: refusing means never reaching the roster, and
    // allowing hands over to exactly the flow that was here before, so none of
    // csStartLoading's own two-gate latching (_csGateSprites / _csGateServer,
    // js/charselect.js) has started yet and there is nothing for this to fight
    // with. The callback reads _savedData at CALL time on purpose: a reconnect
    // while the gate is up replaces it, and the player must land on the newest.
    //
    // Язык — ещё раньше, первым экраном после заставки: новичок читает
    // и экран разрешения, и выбор героя уже на своём языке (см. _needsFirstLang).
    _firstLangThen(_savedData, () => _waGateIfNeeded(canMessage, () => _showCharSelect(_savedData)));
  });

  // `msg`, not `message`. Every error channel on this connection is
  // `{ msg, code }` (session.act, server/session.js) and authError always was
  // — this handler asked for a field the server has never sent, so a banned
  // account and a failed Telegram check both showed an empty error box.
  socket.on('authError', ({ msg, code, until, now } = {}) => { showAuthError(msg, code, { until, now }); });

  // "Опробовать персонажа" (server/handlers2/trial.js). trialError only ever
  // fires for a malformed class name, which the button never sends — this is
  // a defensive log, not a UI a player should reach.
  socket.on('trialError', ({ msg } = {}) => { console.error('[trial]', msg); });
  // The server has torn the private trial room down and put the session back
  // in its pre-selectChar state — show the carousel again, exactly like the
  // very first login does (#char-select is a full-screen overlay, z-index
  // 100, so this alone covers the HUD underneath; see leaveTrial, js/game.js,
  // for the button that sends this).
  socket.on('trialLeft', () => { if (typeof csShow === 'function') csShow(_savedData); });

  // The server allows one live session per account: a second login kicks the
  // first (see loginTelegramWebApp, server/index.js). This is that message.
  //
  // It must NOT reconnect on its own. Reloading here re-runs the login, which
  // kicks whichever session is now the live one, which reloads and kicks this
  // one back — two clients on one account (a phone plus Telegram Desktop, two
  // browser tabs) ping-ponged forever, each reloading every couple of seconds
  // and paying for a full login round trip every time. From inside either one
  // that is indistinguishable from a server that keeps restarting.
  //
  // So: stop the transport for good — socket.io would otherwise reconnect on
  // its own the moment anything nudged it — and let the player decide when to
  // come back. Telegram still closes the Mini App, which is that platform's
  // own "you're done here" and does not re-enter the loop.
  socket.on('kicked', ({ reason, code, until, now } = {}) => {
    // The server sends BOTH a code and a Russian reason. The reason exists for
    // a bundle older than the code; where we understand the code we say it in
    // the player's own language instead, because this string already exists in
    // all six (loggedInElsewhere, js/i18n.js) and the hardcoded reason was
    // overriding every one of them.
    const fallback = typeof t === 'function' ? t('loggedInElsewhere') : 'Вы вошли с другого устройства';
    const msg = (code === 'another_device' ? fallback : reason) || fallback;
    showAuthError(msg, code, { until, now });
    _kicked = true;
    // Сплеш сейчас вернётся на экран со своим текстом, а socket.disconnect()
    // ниже поднимет 'disconnect'. Плашка «нет соединения с сервером» и не
    // нужна, и неверна: соединения нет потому, что мы вошли с другого
    // устройства, и это игроку уже сказано. _kicked закрывает её и на будущее.
    _cancelNetNotice();
    if (_pingTimer) { clearInterval(_pingTimer); _pingTimer = null; }
    if (socket.io) socket.io.reconnection(false);
    socket.disconnect();
    const _ls = document.getElementById('login-screen');
    if (_ls) { _ls.style.display = ''; _ls.classList.remove('splash-out'); }
    setTimeout(() => {
      if (window.Telegram?.WebApp?.close) window.Telegram.WebApp.close();
    }, 2000);
  });

  // ── оффлайн-фарм ─────────────────────────────────────────────────────────
  // Список локаций с темпом для этого игрока — в окно выбора (js/ui.js).
  socket.on('offlineFarmInfo', (data) => {
    if (typeof renderOfflineFarmPanel === 'function') renderOfflineFarmPanel(data);
  });
  socket.on('offlineFarmError', ({ msg } = {}) => {
    if (typeof offlineFarmShowError === 'function') offlineFarmShowError(msg);
    else if (msg && player) dmgNum(player.x, player.y - 30, msg, '#f17e8b');
  });
  // Фарм запущен, и сервер сейчас закроет соединение. Ровно как 'kicked':
  // сессия окончена решением сервера, переподключаться нельзя — новый вход
  // тут же забрал бы фарм, не дав ему пройти и минуты.
  socket.on('offlineFarmStarted', ({ maxHours, maxText } = {}) => {
    _kicked = true;
    _cancelNetNotice();
    if (_pingTimer) { clearInterval(_pingTimer); _pingTimer = null; }
    if (socket.io) socket.io.reconnection(false);
    if (typeof closeOfflineFarmPanel === 'function') closeOfflineFarmPanel();
    showAuthError(`Оффлайн-фарм запущен. Засчитывается до ${maxText || ((maxHours || 1) + ' ч')} — зайдите в игру позже, награда придёт при входе.`, 'offline_farm');
    const _ls = document.getElementById('login-screen');
    if (_ls) { _ls.style.display = ''; _ls.classList.remove('splash-out'); }
    setTimeout(() => {
      if (window.Telegram?.WebApp?.close) window.Telegram.WebApp.close();
    }, 4000);
  });
  // Итог: что принёс фарм. Приходит сразу за authOk — балансы и сумка в нём
  // уже учтены, это только окно «пока вас не было».
  socket.on('offlineFarmResult', (data) => {
    if (typeof offlineFarmSetPending === 'function') offlineFarmSetPending(data);
  });

  socket.on('playerJoined', ({ id, username }) => {
    if (!otherPlayers.has(id)) otherPlayers.set(id, { animFrame: 0, animTimer: 0, moving: false });
    otherPlayers.get(id).username = username;
  });

  socket.on('playerLeft', ({ id }) => {
    otherPlayers.delete(id);
    if (window._otherSkins) window._otherSkins.delete(id);
    otherPets.delete(id);
    if (typeof pixiRemoveOtherPlayer === 'function') pixiRemoveOtherPlayer(id);
  });

  socket.on('playerChar', ({ id, type }) => {
    if (!otherPlayers.has(id)) otherPlayers.set(id, { animFrame: 0, animTimer: 0, moving: false });
    otherPlayers.get(id).type = type;
    // Sheets load when first drawn — see loadSpriteSheet (js/sprites.js).
  });

  // Equipped pets of everyone already on the floor, sent as we join. A full
  // roster, so it replaces the map outright and prunes anyone who has left.
  // ── скины других игроков ─────────────────────────────────────────────────
  // Хранятся отдельно от записи игрока: снимок приходит при входе на этаж,
  // иногда раньше, чем сами игроки (их записи создаёт поток позиций), — и
  // переносятся в запись, как только она появится (см. players.forEach ниже).
  // Облик приходит одной строкой со скинами оружия («sk_x+wm_y|wf_z»,
  // skinVisual) — в записи игрока раскладывается на skin / wskinModel / wskinFx.
  socket.on('playerSkins', ({ skins } = {}) => {
    window._otherSkins = new Map();
    (skins || []).forEach(({ id, skin }) => { if (skin) window._otherSkins.set(id, skin); });
    otherPlayers.forEach((op, id) => _applyOtherVisual(op, window._otherSkins.get(id) || null));
  });
  socket.on('playerSkin', ({ id, skin } = {}) => {
    if (!window._otherSkins) window._otherSkins = new Map();
    if (skin) window._otherSkins.set(id, skin); else window._otherSkins.delete(id);
    const op = otherPlayers.get(id);
    if (op) _applyOtherVisual(op, skin || null);
  });
  socket.on('selfSkin', ({ skin, skinStars, skinBonus, wskinModel, wskinFx, wskinPassives, lookSkin, lookModel, lookFx } = {}) => {
    _applySelfWskin(lookModel !== undefined ? lookModel : wskinModel, lookFx !== undefined ? lookFx : wskinFx, wskinPassives);
    _applySelfSkin(skin, skinStars, skinBonus, lookSkin !== undefined ? lookSkin : skin);
  });
  socket.on('itemStarResult', res => { if (typeof onItemStarResult === 'function') onItemStarResult(res); });
  socket.on('itemStarError', ({ msg } = {}) => { if (typeof onItemStarError === 'function') onItemStarError(msg); });
  socket.on('skinsState', st => { if (typeof onSkinsState === 'function') onSkinsState(st); });
  socket.on('skinActivated', res => { if (typeof onSkinActivated === 'function') onSkinActivated(res); });
  socket.on('gachaResult', res => { if (typeof onGachaResult === 'function') onGachaResult(res); });
  socket.on('skinError', ({ msg } = {}) => { if (typeof _skinActBusy !== 'undefined') _skinActBusy = false; if (typeof onSkinError === 'function') onSkinError(msg); });

  socket.on('playerPets', ({ pets } = {}) => {
    otherPets = new Map();
    (pets || []).forEach(({ id, petId }) => {
      if (!petId) return;
      // Sheets load when first drawn — see loadPetSheet (js/sprites.js).
      otherPets.set(id, petId);
    });
  });

  // One player equipped/unequipped a pet.
  socket.on('playerPet', ({ id, petId } = {}) => {
    if (petId) {
      otherPets.set(id, petId);
    } else {
      otherPets.delete(id);
    }
  });

  // ── World map ──────────────────────────────────────────────────────────────
  // gameStart no longer carries the map (~132KB); it names a version and the
  // map comes from /api/world-map, which is immutable and cached by the
  // browser. That matters most on reconnect: selectChar re-runs on every
  // socket.io reconnect, so a phone that changes network used to re-download
  // and re-parse the whole world every time.
  //
  // Held in memory across reconnects (and floor changes) too, so the common
  // case doesn't even reach the HTTP cache. Each location is now its own
  // floor with its own grid bytes (server/game/floors.js), so the cache is
  // keyed by floor — a stale entry from a different floor sharing the same
  // version string would otherwise serve the wrong map.
  const _mapCache = new Map(); // floor -> { version, data }
  function _decodeWorldMap(buf) {
    const u8 = new Uint8Array(buf);
    const dv = new DataView(buf);
    const jsonLen = dv.getUint32(0, true);
    const meta = JSON.parse(new TextDecoder().decode(u8.subarray(4, 4 + jsonLen)));
    meta.gridPacked = u8.subarray(4 + jsonLen);
    return meta;
  }
  async function _loadWorldMap(floor, version) {
    const cached = _mapCache.get(floor);
    if (cached && cached.version === version) return cached.data;
    try {
      const res = await fetch(`/api/world-map/${floor}/${encodeURIComponent(version)}`);
      if (!res.ok) throw new Error(`map ${res.status}`);
      const data = _decodeWorldMap(await res.arrayBuffer());
      _mapCache.set(floor, { version, data });
      return data;
    } catch (err) {
      // Proxy ate it, cache handed back a 404, offline for a moment — fall
      // back to the socket, which is by definition still working since this
      // code only runs in response to a gameStart that arrived on it. The
      // socket fallback resolves the map for whatever floor the server
      // currently has this socket on, so no floor param is needed here.
      console.warn('[map] HTTP fetch failed, falling back to socket:', err);
      const data = await new Promise((resolve, reject) => {
        const to = setTimeout(() => reject(new Error('map timeout')), 15000);
        socket.once('worldMap', buf => { clearTimeout(to); resolve(_decodeWorldMap(
          buf instanceof ArrayBuffer ? buf : buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength))); });
        socket.emit('worldMapInline');
      });
      _mapCache.set(floor, { version, data });
      return data;
    }
  }

  // ── a deploy landed while this page was open ─────────────────────────────
  // The bundle is content-addressed, so a different hash means genuinely
  // different code, not just a restart. Reloading is the only honest response:
  // the alternative is a client speaking a protocol the server has moved on
  // from, which is worse than a second of black screen.
  //
  // index.html is served no-cache (server/static.js), so a plain reload really
  // does fetch the new page. Guarded against looping: if the mismatch survives
  // a reload, something else is wrong — say so once and stop rather than
  // spinning.
  //
  // Этот обработчик — единственное место, которое отвечает на вопрос «та ли
  // это сборка», а значит и единственное, которое снимает гейт логина
  // (_gateLogin). Каждый выход отсюда обязан либо отпустить логин, либо
  // осознанно его отменить — иначе игрок остаётся на сплеше до таймаута гейта.
  // Сервер уходит на обновление и говорит об этом сам, не дожидаясь, пока мы
  // заметим обрыв. Смысл тот же, что у 'serverBuild' ниже, но без круга
  // «обрыв → переподключение → сверка хешей», который на телефоне в фоне
  // занимает минуты, а на свёрнутой вкладке не случается совсем.
  socket.on('forceReload', ({ after } = {}) => {
    if (_buildMismatch) return;             // уже идём на перезагрузку
    // Тот же флаг, что у сверки сборок: логиниться по дороге не нужно ни на
    // этом соединении, ни на тех, которые socket.io успеет открыть, пока мы
    // ждём сервер. Это ~15 запросов к базе на игрока в момент, когда она и так
    // разгребает возвращение всех сразу.
    _buildMismatch = true;
    _pendingLogin = null;
    if (_loginGateTimer) { clearTimeout(_loginGateTimer); _loginGateTimer = null; }
    _showReloadNotice();

    // Перезагружаться сразу нельзя: сервер в эту секунду закрывается, а
    // index.html отдаётся с no-cache — значит браузер пойдёт за ним на порт,
    // которого уже нет, и покажет ошибку вместо игры. Поэтому ждём, пока
    // /health снова ответит.
    //
    // Разброс — чтобы все, кто был онлайн, не вернулись одной секундой.
    const base = Number.isFinite(after) ? Math.min(15000, Math.max(0, after)) : 2500;
    const giveUpAt = Date.now() + 120000;
    const _reload = () => { try { location.reload(); } catch (e) { /* уже ничего */ } };
    const _whenUp = () => {
      if (Date.now() > giveUpAt) return _reload();   // дольше двух минут — не наш случай
      fetch('/health', { cache: 'no-store' })
        .then(r => (r.ok ? _reload() : setTimeout(_whenUp, 1000)))
        .catch(() => setTimeout(_whenUp, 1000));
    };
    setTimeout(_whenUp, base + Math.random() * 2500);
  });

  socket.on('serverBuild', ({ build } = {}) => {
    const mine = window.__BUILD__ || '';
    // Сборки совпали (или сервер/страница не назвали свою — тогда судить не о
    // чем): проверка пройдена, логин уходит немедленно, без ожидания таймера.
    if (!build || !mine || build === mine) return _releaseLogin();
    let already = null;
    try { already = sessionStorage.getItem('__buildReload'); } catch (e) { /* private mode */ }
    if (already === build) {
      if (typeof window.__reportClientError === 'function') {
        window.__reportClientError('stale-bundle',
          'перезагрузка не помогла: страница всё ещё ' + mine + ', сервер ' + build);
      }
      // Перезагружаться второй раз мы отказались, значит играть придётся на
      // этом бандле — и логин нужен. Раньше он уже был отправлен из 'connect',
      // и эта ветка ничего не была должна; теперь он ждёт нас.
      return _releaseLogin();
    }
    try { sessionStorage.setItem('__buildReload', build); } catch (e) { /* ignore */ }
    // Отсюда и до перезагрузки логиниться нельзя ни на этом соединении, ни на
    // тех, которые socket.io успеет открыть за следующие 900мс: это ~15
    // обращений к базе на игрока, выброшенных в момент, когда база и так
    // разгребает переподключение всех сразу.
    _buildMismatch = true;
    _pendingLogin = null;
    if (_loginGateTimer) { clearTimeout(_loginGateTimer); _loginGateTimer = null; }
    _showReloadNotice();
    setTimeout(() => { try { location.reload(); } catch (e) { /* nothing left to try */ } }, 900);
  });

  let _gameStartSeq = 0;
  socket.on('gameStart', payload => {
    // Вход прошёл — техработы кончились, заставка обновления больше не нужна.
    { const ms = document.getElementById('maint-screen'); if (ms) ms.style.display = 'none'; }
    // When this payload ARRIVED, not when it is applied — the two differ by a
    // whole HTTP fetch on a first visit to a floor (see below), and anything
    // the server told us after this instant is newer than what it carries.
    const rxAt = Date.now();
    // Fast path kept strictly synchronous: once this session has the map (i.e.
    // every reconnect, which is when gameStart actually matters for stability)
    // the handler runs start to finish in the same task, exactly as it did
    // when the map travelled inline. Only a genuinely first-time (or new-floor)
    // load defers.
    // ── применяется только ПОСЛЕДНИЙ переход ─────────────────────────────
    // Карту нового этажа клиент при первом визите качает (ниже), а уже
    // знакомую применяет сразу. Два перехода подряд — «город, а следом
    // коридор» — и коридор (карта в кэше) применялся мгновенно, а город
    // докачивался ПОЗЖЕ и затирал его: сервер держал игрока в коридоре, а
    // клиент рисовал город, и монстры коридора ходили по городу. Каждый
    // gameStart получает номер; докачавшаяся карта применяется, только если
    // после неё не пришло ничего новее.
    const seq = ++_gameStartSeq;
    const cachedEntry = _mapCache.get(payload.floor);
    const cached = (cachedEntry && cachedEntry.version === payload.mapVersion) ? cachedEntry.data : null;
    if (cached) return _applyGameStart(payload, cached, rxAt);
    _loadWorldMap(payload.floor, payload.mapVersion)
      .then(d => { if (seq === _gameStartSeq) _applyGameStart(payload, d, rxAt); })
      .catch(err => {
        console.error('[map] could not load world map:', err);
        showAuthError(typeof t === 'function' ? t('noServerConn') : 'Нет соединения с сервером');
      });
  });

  function _applyGameStart(payload, d, rxAt) {
    const { floor, spawn: srvSpawn, enemies: initialEnemies, bossStatus: bs, eventBoss: evb,
            race10: r10s, arena3: a3s, fear: fs, guildWar: gws, coop: cs, farm2: f2, bossLair: bls } = payload;
    // A world is arriving, so the post-disconnect teardown has nothing left to
    // do — see _scheduleWorldWipe.
    _cancelWorldWipe();
    // Any teleport-stone cast ends the moment a real floor transition lands
    // (its own recall included) — defensive cleanup so the blue swirl can
    // never keep drawing past the jump it was announcing.
    _teleportCastUntil = 0;
    // Did the server place this player AFTER it sent this payload? Then the
    // position in here is stale and must not be applied. gameStart carries
    // wherever the player stood at the moment it was built, and for an
    // instanced deploy that is the floor's default spawn — the join that
    // builds gameStart runs before the deploy that assigns a lane/slot. The
    // matching *Started event with the real spot follows immediately and is
    // applied at once, while THIS handler defers behind the world-map fetch on
    // a first visit to the floor. Without this guard the stale position wins
    // by arriving last. See _serverPlacedAt (js/state.js).
    const _placementIsStale = rxAt != null && _serverPlacedAt > rxAt;
    // Is this a reconnect that landed back on the floor we are already
    // rendering? Then the map, its gates, its NPCs and the tile raster are all
    // still correct, and rebuilding them is the visible half of "the game
    // reloaded itself": unpacking a 240x338 grid and re-rasterising every tile
    // is the most expensive thing this function does, and it made a half-second
    // network blip look exactly like an hour offline. Only the things that are
    // genuinely per-attachment get redone below.
    //
    // Deliberately narrow: it requires the reconnect flag AND a dungeon that is
    // already built AND the same floor. A real floor change (_pendingFloorChange)
    // or a first join never takes this path, and neither does a reconnect the
    // server answered with a different floor.
    const _resumeSameFloor = _isReconnectRejoin && !!dungeon && dungeonLvl === floor;
    dungeonLvl = floor;
    // A fresh room attachment: whatever this session last told the server
    // about its position belongs to the old one.
    _lastSentX = null;
    if (!_resumeSameFloor) {
      dungeon = { ...d, grid: unpackGrid(d.gridPacked, d.w, d.h), enemies: [], safeZone: d.safeZone || null };
      if (typeof _buildArmGates === 'function') _buildArmGates();
      // Every location is its own floor now — NPCs (hub only) need rebuilding
      // on every floor load, not just the very first one.
      if (typeof initNpcs === 'function') initNpcs();
      // Трон LIBERTY 🗽 — короткий ролик с Императором (js/ui.js playThroneIntro),
      // когда заставка загрузки уже сошла.
      if (dungeon.throne && typeof playThroneIntro === 'function') setTimeout(() => playThroneIntro(), 900);
    }
    if (typeof combatReset === 'function') combatReset();
    serverEnemies = (initialEnemies || []).map(e => ({ ...e, targetX: e.x, targetY: e.y }));
    // Атласы «Пограничья» для всех видов этого этажа — сразу, а не когда
    // монстр окажется рядом: пока атлас не пришёл, монстра не видно.
    if (typeof pmPreload === 'function') new Set(serverEnemies.map(e => pmKey(e))).forEach(eid => pmPreload(eid));
    serverEnemiesMap = new Map(serverEnemies.map(e => [e.id, e]));
    otherPlayers = new Map();
    bossStatus = {};
    for (const k in (bs || {})) bossStatus[k] = _localBossStatus(bs[k]);
    resetNetCodecMaps(); // binary handle→id maps are scoped to the room
    // ── и сервер должен узнать, что мы всё забыли ─────────────────────────
    // Карта нового этажа едет по сети, и эта пересборка происходит через
    // СЕКУНДЫ после того, как сервер отправил gameStart. Всё, что он дослал
    // за это время, только что затёрлось строкой выше — а он считает, что мы
    // это знаем, и дальше пришлёт только дельты по дескрипторам, которых у
    // нас уже нет. Декодер такие дельты молча пропускает, и комната остаётся
    // пустой: «моя комната первая была пуста».
    //
    // Один пакет на смену этажа. На сервере он ограничен тремя секундами.
    if (socket?.connected) socket.emit('enemyResyncAll');
    // Где сейчас снеговик — для кнопки «Мороз» (её таймер иначе пуст до
    // первого появления или смерти).
    if (socket?.connected) socket.emit('snowmanStatus');
    // «Снеговики» (ежедневное событие) — идёт ли сейчас и когда следующее.
    if (socket?.connected) socket.emit('snowRushStatus');
    // The tile raster is a pure function of the grid, so it only needs
    // rebuilding when the grid did (see _resumeSameFloor above).
    if (!_resumeSameFloor) buildTileCanvas();
    if (typeof pixiBossSlamsClear === 'function') pixiBossSlamsClear();
    projs = []; otherProjs = []; drops = []; particles = []; dmgNums = []; aoeRings = []; if (typeof fxParts !== 'undefined') { fxParts = []; fxEmitters = []; }
    _stickerFx.forEach(s => s.el && s.el.remove()); _stickerFx = [];
    // Event-boss ground loot and the map panel's dot cache are both scoped to
    // whatever floor they were fetched/claimed on — stale entries from the
    // floor just left would otherwise survive the switch.
    _worldDropPending.clear();
    _worldDropBagFull = false;
    _mapBlips = null;
    // Event boss: restore the countdown banner and any loot already lying on
    // the floor, so joining mid-event shows the same state as everyone else.
    worldDrops = new Map((evb && evb.drops || []).map(d => [d.id, d]));
    _evtBossAlive = !!(evb && evb.alive);
    _evtBossState = {
      spawnAt: (evb && evb.spawnAt) || 0,
      alive:   _evtBossAlive,
      nextAt:  (evb && evb.nextAt) || 0,
    };
    if (typeof setEventBossCountdown === 'function') setEventBossCountdown(evb && evb.spawnAt || 0);
    // Кровавая Башня: same idea — joining before/during the 20:30 MSK,
    // 5-minute window shows the live phase and countdown instead of "not
    // known yet".
    if (r10s) {
      _race10State = {
        queued: r10s.queued || 0, needed: r10s.needed || 10, live: !!r10s.live,
        minLevel: r10s.minLevel || 10, reward: r10s.reward || 10, winReward: r10s.winReward || 30,
        maxAttempts: r10s.maxAttempts || 1, attemptsLeft: null,
        phase: r10s.phase || 'idle', nextAt: r10s.nextAt || 0, startAt: r10s.startAt || 0,
      };
      _race10Registered = !!r10s.registered;
      if (typeof onRace10State === 'function') onRace10State();
    }
    // 3v3 arena: same idea — joining before/during the 15:00–15:05 MSK sign-up
    // shows the live phase and countdown instead of "not known yet".
    if (a3s) {
      _a3State = {
        queued: a3s.queued || 0, needed: a3s.needed || 4, max: a3s.max || 20, live: !!a3s.live,
        minLevel: a3s.minLevel || 15, reward: a3s.reward || 10,
        gatherAt: a3s.gatherAt || 0, liveCount: a3s.liveCount || 0,
        maxAttempts: a3s.maxAttempts || 3, attemptsLeft: null,
        phase: a3s.phase || 'idle', nextAt: a3s.nextAt || 0,
      };
      _a3Registered = !!a3s.registered;
      if (typeof onArena3State === 'function') onArena3State();
    }
    // Война гильдий: unlike race10/a3 above there's no queue/registration to
    // restore — just the live phase/countdown and whoever currently owns the
    // tower, sent unconditionally (never gated on a live run for this socket,
    // unlike Fear below) since ownership persists whether or not anyone is
    // even in the zone.
    if (gws) {
      _gwState = { ..._gwState, ...gws };
      _gwPhase = _gwState.phase;
      if (typeof onGuildWarState === 'function') onGuildWarState();
    }
    // Страх: fs is only sent at all when a run is live for this socket (see
    // the server-side comment) — the common case is a reconnect that landed
    // back in a held hall (fearGrace), where the run and its monsters
    // resumed server-side but this client's own wave HUD/"in run" flag never
    // got told. The else branch matters just as much: netConnect's 'connect'
    // handler re-sends the login (and so re-runs this whole function) on
    // EVERY socket.io reconnect, not just a hard page refresh — a mobile
    // network drop mid-run is exactly as common. If the reconnect's grace
    // window had already lapsed (or the reclaim otherwise failed), the
    // server correctly sends no fear field at all — meaning this player is
    // NOT in a run any more, in the hub, with none of that lane's monsters —
    // but _fearInRun is ordinary page-level JS state that survives a mere
    // socket reconnect untouched. Left alone, it would still read "in run"
    // from before the drop: the wave HUD and Events panel keep showing a
    // fight that's already over server-side, with no monsters left to end
    // it, reading exactly like "stuck".
    if (fs && fs.inRun) {
      _fearInRun = true;
      _fearWave = fs.wave || 0;
      if (fs.maxWave) _fearState = { ..._fearState, maxWave: fs.maxWave };
      if (typeof onFearState === 'function') onFearState();
    } else if (_fearInRun) {
      _fearInRun = false;
      _fearWave = 0;
      if (typeof onFearState === 'function') onFearState();
    }
    // Логово боссов: same reconnect reasoning as Fear just above.
    if (bls && bls.inRun) {
      _bossLairInRun = true;
      _bossLairLevel = bls.level || 0;
      _bossLairUp = !!bls.up;
      if (typeof onBossLairState === 'function') onBossLairState();
    } else if (_bossLairInRun) {
      _bossLairInRun = false; _bossLairLevel = 0; _bossLairUp = false;
      if (typeof onBossLairState === 'function') onBossLairState();
    }
    // Сотрудничество: same reconnect-resume reasoning as Fear just above.
    if (cs && cs.inRun) {
      _coopInRun = true;
      _coopStageNo = cs.stage || 0;
      if (cs.maxStage) _coopState = { ..._coopState, maxStage: cs.maxStage };
      if (typeof onCoopState === 'function') onCoopState();
    } else if (_coopInRun) {
      _coopInRun = false;
      _coopStageNo = 0;
      if (typeof onCoopState === 'function') onCoopState();
    }
    // Подземелье опыта: после перезахода игрок в городе — забега больше нет.
    if (_xpdInRun && floor !== 31) {
      _xpdInRun = false; _xpdEndsAt = 0;
      if (typeof onXpdState === 'function') onXpdState();
    }
    // Элитная фарм-зона: same reconnect-resume reasoning as Fear/Coop above.
    if (f2 && f2.inRun) {
      _farm2InRun = true;
      if (typeof onFarm2State === 'function') onFarm2State();
    } else if (_farm2InRun) {
      _farm2InRun = false;
      if (typeof onFarm2State === 'function') onFarm2State();
    }
    // Preload only the corridors this character can actually be in: arm 1,
    // which everyone passes through, plus whichever arm their level puts them
    // in. All four used to be fetched here — 104 sprite sheets, 2.1 MB, on
    // every cold start, most of it for zones a new player cannot reach for
    // hours. Whatever is skipped still loads the moment an enemy from it is
    // first drawn (see _updateOneEnemy in js/pixi-world.js), so this changes
    // only WHEN the bytes are spent, not whether the sprites appear.
    if (typeof FLOOR_ENEMIES !== 'undefined') {
      const _lvl = (typeof player !== 'undefined' && player && player.lvl) || 1;
      const _arm = typeof armIndexForLevel === 'function' ? armIndexForLevel(_lvl) : 1;
      new Set([1, _arm]).forEach(i => {
        const fe = FLOOR_ENEMIES[i];
        if (fe) (fe.species || []).flatMap(sp => [sp + '_guard', sp + '_warrior']).concat([fe.boss]).filter(Boolean).forEach(eid => loadEnemySprites(eid));
      });
    }
    // The event boss is one more sheet set that almost never gets used: it is
    // only on the map during an event, and the announce gives five minutes'
    // warning — far more than the sheets need to arrive.
    if (evb && (evb.alive || evb.spawnAt)) loadEnemySprites('demon_event_boss');
    if (_isReconnectRejoin) {
      // Resuming after a socket.io reconnect (see authOk guard above) — the
      // dungeon/enemy resync above is still needed since this is a fresh
      // server-side room attachment, but the player already has live,
      // current stats and a real position: don't teleport back to spawn and
      // don't run restoreFromSave, which would stomp them with whatever
      // (possibly stale) savedData this reconnect's authOk carried.
      _isReconnectRejoin = false;
      // "Already has a real position" only holds while the server put us back
      // on the floor we were rendering. It does not always: the restore
      // (_restoreFloorFor, server/index.js) re-checks every gate and sends
      // anyone it can no longer place onto the hub instead — a run in
      // Сотрудничество/Элитная фарм-зона/Страх (private instances there is
      // nothing to rejoin), a Guild War window that shut, a world boss that
      // died, a level that no longer clears an arm's gate. `dungeon` above has
      // already been rebuilt to that new floor, and keeping our old
      // coordinates on it is not a cosmetic mismatch: they belong to a grid
      // that no longer exists. Off the new grid entirely (a farm-zone y of
      // 3100px on the hub's 2720px map) canMoveX and canMoveY BOTH refuse
      // every direction — tileAt reads out of bounds as WALL — so the player
      // is frozen where they stand, inside what looks like solid wall, while
      // everyone else sees them standing on the hub spawn. That is the
      // "выкинуло в зал / застрял в стене" pair, and it is one missing
      // reposition.
      //
      // _resumeSameFloor is exactly "the floor did not change", so this only
      // ever fires on a real floor swap and the ordinary same-floor reconnect
      // still keeps its position, which is the whole point of this branch.
      if (!_resumeSameFloor && player && !_placementIsStale) {
        const sp = srvSpawn || d.spawn;
        player.x = sp.x; player.y = sp.y;
        camera.x = player.x - W / (2 * ZOOM); camera.y = player.y - _visH() / 2;
        clampCamera();
      }
      csOnServerReady();
      // The 'disconnect' handler below force-hides chat-btn (display:none)
      // on any drop, same as the whole-state wipe it also does — but only
      // _finishOnlineStart() (the FIRST-join path) ever sets it back to
      // visible, and a reconnect skips straight to this branch instead of
      // going through that. Without this, a reconnect (background tab
      // suspended mid-session, brief network drop — routine on mobile)
      // leaves the chat button and its last-message preview permanently
      // hidden, reading as if the whole client had reset.
      const _chatBtn = document.getElementById('chat-btn');
      if (_chatBtn) { _chatBtn.dataset.shown = '1'; _chatBtn.style.display = (typeof activeTab === 'undefined' || activeTab === 0) ? 'flex' : 'none'; }
      const _teleBtn = document.getElementById('teleport-btn');
      if (_teleBtn) { _teleBtn.dataset.shown = '1'; _teleBtn.style.display = (typeof activeTab === 'undefined' || activeTab === 0) ? 'flex' : 'none'; }
      const _stkBtn = document.getElementById('sticker-btn');
      if (_stkBtn) { _stkBtn.dataset.shown = '1'; _stkBtn.style.display = (typeof activeTab === 'undefined' || activeTab === 0) ? 'flex' : 'none'; }
      if (typeof _refreshChatPreview === 'function') _refreshChatPreview();
      // A reconnect (background tab suspended mid-session, brief network
      // drop, etc.) re-joins as a fresh server-side room entry — if the
      // player's own last-known hp was already 0 when that happened, the
      // death screen never got a chance to show (or got lost along with the
      // dropped connection). Without this, the room resumes them as if nothing
      // happened: no modal, and — since the server now has no record they'd
      // died — no penalty either. Re-run the same death handling a live
      // 'playerHurt' would have triggered.
      if (player && player.hp <= 0 && state !== 'dead') playerDie();
      return;
    }
    if (_pendingFloorChange) {
      // A real floor transition (netEnterLocation) — this player's stats/
      // inventory/etc are already loaded and live; only reposition them onto
      // the new floor's spawn, same as the first-login branch below does,
      // but skip restoreFromSave (there is nothing new to restore, and
      // running it would stomp live progress with the account's DB blob —
      // same reasoning as the reconnect branch above).
      _pendingFloorChange = false;
      if (player && !_placementIsStale) {
        const sp = srvSpawn || d.spawn;
        player.x = sp.x; player.y = sp.y;
        camera.x = player.x - W / (2 * ZOOM); camera.y = player.y - _visH() / 2;
        clampCamera();
      }
      csOnServerReady();
      return;
    }
    if (player && !_placementIsStale) {
      // srvSpawn is this socket's actual server-side position — the reclaimed
      // Fear hall when a run was restored (see the matching comment on the
      // server's gameStart emit), the map's ordinary spawn otherwise. Falling
      // back to the map's static d.spawn only covers an old/cached payload
      // that never carried the field; the normal case always has it.
      const sp = srvSpawn || d.spawn;
      player.x = sp.x; player.y = sp.y;
      camera.x = player.x - W / (2 * ZOOM); camera.y = player.y - _visH() / 2;
      clampCamera();
    }
    // A trial gameStart (server/handlers2/trial.js, "Опробовать персонажа")
    // is not the account's real character arriving — skip BOTH of these for
    // one. Consuming _savedData here would mean the real character's own
    // first gameStart (whenever it actually happens) finds it already null
    // and silently loses gold/potions/buffs/classChanges — everything
    // restoreFromSave (js/player.js) applies from it, only ever meant to run
    // once per login. And setting _playerRestored here would make the
    // reconnect branch above (`if (player && _playerRestored)`) fire with
    // `player.type` still the TRIAL's class on the very next reconnect — for
    // an account that has never picked a real class, that calls
    // netSelectChar(trialType, ...) on a socket blip, and the server's own
    // selectChar handler writes the first class it is ever asked for
    // permanently (`AND char_class IS NULL`). A trial must never be able to
    // reach that write.
    if (!payload.trial) {
      // See matching comment in selectChar() (game.js) — one savedData blob per
      // account, not per-type, so don't gate restoration on a .type match.
      const restore = _savedData || null;
      if (restore) { restoreFromSave(restore); _savedData = null; }
      // Did the data we just restored actually carry progress? Recorded before
      // anything can save, so _emitSaveProgress can tell "this character really
      // is empty" from "this session never managed to load the character".
      if (restore && !_looksBlankSave(restore)) _sessionHasRealData = true;
      // Either real data just got restored above, or there genuinely was none
      // (brand-new account) — either way the fresh-login decision has now been
      // made for real, so any authOk from here on is a genuine reconnect. See
      // _playerRestored's declaration for the race this closes.
      _playerRestored = true;
    } else if (player) {
      // A trial's own skill state — never reaches player.skillLevels through
      // restoreFromSave (skipped above, on purpose), so it has to land here
      // instead. Same four fields, same shape trialEnter builds them in
      // (server/handlers2/trial.js) and restoreFromSave itself reads them in
      // (js/player.js) — just applied directly rather than through the
      // one-time-per-login _savedData machinery a trial must stay out of.
      player.skillLevels = { Q: 0, W: 0, E: 0, R: 0, ...(payload.skillLevels || {}) };
      player.passiveLevels = { ...(payload.passiveLevels || {}) };
      player.talents = { ...(payload.talents || {}) };
      player.advSkillLearned = { Q: false, W: false, E: false, R: false, ...(payload.advSkillLearned || {}) };
      player.advSkillActive = { Q: false, W: false, E: false, R: false, ...(payload.advSkillActive || {}) };
      player.advSkillLevels = { ...(payload.advSkillLevels || {}) };
      // Reset rather than left stale: this reuses the same `player` object a
      // real session may already have set foreignSkill on, and a trial
      // build has no fifth-slot ability of its own.
      player.foreignSkill = payload.foreignSkill || null;
      if (!player.skillCooldowns) player.skillCooldowns = { Q: 0, W: 0, E: 0, R: 0 };
      player.skillCooldowns[FOREIGN_SKILL_KEY] = 0;
      player.skillCooldowns[SKIN_SKILL_KEY] = 0;
    }
    csOnServerReady();
  }

  // Enemies we've been told about but have no record of. Batched into one
  // request per _ENEMY_RESYNC_MS so a burst (e.g. a whole corridor coming
  // into view at once) is a single round trip, and each id is asked for once
  // per window so a reply that is still in flight isn't re-requested every
  // tick. Bounded to what the server will answer at once.
  const _ENEMY_RESYNC_MS = 500;
  const _ENEMY_RESYNC_MAX = 40;
  const _enemyResyncQueue = new Set();
  let _enemyResyncTimer = null;

  // Deltas that named an enemy handle the decoder has no full record for.
  // Those entries never become enemies, so the by-id repair below can never be
  // triggered for them — nothing in the client knows their ids. The only thing
  // that can put it right is asking the server to forget what it thinks this
  // client holds and re-send everything in range in full.
  //
  // Rate-limited hard on both ends: one request makes the server encode a full
  // record for every enemy in the player's radius, and a client on a link bad
  // enough to keep losing packets must not turn that into a second stream.
  let _lostIdxAt = 0;
  const _LOST_IDX_MS = 3000;
  function _repairLostHandles(n) {
    _netLostHandles += n;
    const now = Date.now();
    if (now - _lostIdxAt < _LOST_IDX_MS) return;
    _lostIdxAt = now;
    if (socket?.connected) socket.emit('enemyResyncAll');
  }
  function _queueEnemyResync(id) {
    if (id === undefined || _enemyResyncQueue.has(id)) return;
    if (_enemyResyncQueue.size >= _ENEMY_RESYNC_MAX) return;
    _enemyResyncQueue.add(id);
    if (_enemyResyncTimer) return;
    _enemyResyncTimer = setTimeout(() => {
      _enemyResyncTimer = null;
      const ids = [..._enemyResyncQueue];
      _enemyResyncQueue.clear();
      if (ids.length && socket?.connected) socket.emit('enemyResync', { ids });
    }, _ENEMY_RESYNC_MS);
  }

  socket.on('gameState', (data) => {
    const _gs0 = performance.now();
    // Binary packet (ArrayBuffer / typed view) — decode via shared codec;
    // plain-object fallback kept for a server running older code
    const _st = (data instanceof ArrayBuffer || ArrayBuffer.isView(data))
      ? decodeGameState(data) : data;
    const players = _st.players, enemies = _st.enemies, t = _st.t;
    const myId = socket.id;

    // Feeds the clock offset estimate and the jitter measurement the
    // interpolation buffer is sized from — see netClockNow/netInterpMs above.
    _netClockSample(t);

    // Players arrive only every other tick (20Hz) — packets without a
    // players field must not touch (or prune) the player map.
    // Entries come in two shapes: full (first sight / profile change) with
    // username/type/maxHp/pvpMode, or slim {id,x,y,facing,hp,atkSeq}.
    if (players) {
      players.forEach(p => {
        if (p.id === myId) return;
        if (!otherPlayers.has(p.id)) {
          otherPlayers.set(p.id, { ...p, skin: null,
            targetX: p.x, targetY: p.y,
            _buf: [{ x: p.x, y: p.y, t }],
            animFrame: 0, animTimer: 0, moving: !!p.moving });
          _applyOtherVisual(otherPlayers.get(p.id), (window._otherSkins && window._otherSkins.get(p.id)) || null);
          // Sheets load when first drawn — see loadSpriteSheet (js/sprites.js).
          // Loading the whole class here (25 sheets) for everyone who walked
          // into view, drawn or not, is what filled the memory in crowds.
        } else {
          const op = otherPlayers.get(p.id);
          if (p.type && op.type !== p.type) op.type = p.type;
          if (p.username !== undefined) op.username = p.username;
          if (p.clanName !== undefined && op.clanName !== p.clanName) { op.clanName = p.clanName; op._clanTagCanvas = null; }
          if (p.clanIcon !== undefined && op.clanIcon !== p.clanIcon) { op.clanIcon = p.clanIcon; op._clanTagCanvas = null; }
          if (p.maxHp    !== undefined) op.maxHp    = p.maxHp;
          if (p.pvpMode  !== undefined) op.pvpMode  = p.pvpMode || false;
          if (p.pvpMode  !== undefined) op.pk = !!p.pk;
          op.hp = p.hp; op.facing = p.facing;
          // Authoritative — straight from the sender's own input state (see
          // netSendMove). No hold/debounce needed: unlike a value re-derived
          // from position deltas every frame, this only changes when a new
          // packet actually says so, so a dropped or late packet just leaves
          // the last known value in place instead of flickering it.
          op.moving = !!p.moving;
          if (op.x === undefined) { op.x = p.x; op.y = p.y; }

          // Snapshot ring buffer
          if (!op._buf) op._buf = [];
          op._buf.push({ x: p.x, y: p.y, t });
          if (op._buf.length > _SNAP_MAX) op._buf.shift();
          op.targetX = p.x; op.targetY = p.y;

          if (p.atkSeq !== undefined && p.atkSeq !== (op.atkSeq || 0)) {
            op.atkSeq = p.atkSeq;
            // Урон навыка тоже двигает atkSeq — анимацию навыка (castAnim
            // ниже) он не перебивает.
            if (!(op._skillAnim && (op.atkAnimTimer || 0) > 0)) {
              op._skillAnim = null; op._atkAlt = !op._atkAlt;
              op.atkAnimTimer = 0.55 / ATTACK_ANIM_SPEEDUP; op.castDuration = op.atkAnimTimer;
              if (typeof fxAttack === 'function' && op.type) fxAttack(op.type, op, op._atkAlt);
              op.animFrame = 0; op.animTimer = 0;
            }
          }
        }
      });

      // Кровавая Башня lane hints (shared/netcodec.js's own trailing
      // section, not part of the player entry itself — see its format note).
      // Only present for a racer whose entry this packet was full, same
      // "keep the last known value otherwise" rule slim updates already
      // follow for clanName/pvpMode/etc — see _raceUnselectable, js/input.js.
      if (_st.raceLaneById && _st.raceLaneById.size) {
        _st.raceLaneById.forEach((lane, id) => {
          const op = otherPlayers.get(id);
          if (op) op.raceLane = lane;
        });
      }

      // Remove players that left AOI or disconnected
      const pids = new Set();
      for (let i = 0; i < players.length; i++) pids.add(players[i].id);
      otherPlayers.forEach((_, id) => {
        if (!pids.has(id)) {
          otherPlayers.delete(id);
          if (typeof pixiRemoveOtherPlayer === 'function') pixiRemoveOtherPlayer(id);
        }
      });
    }

    // Enemies outside ENEMY_AOI_R aren't streamed at all any more, so the ones
    // we already hold out there would otherwise sit frozen forever as ghosts —
    // drawn on the minimap, and worse, offered up by tap/cycle targeting at
    // positions they left long ago. Dropping them on distance needs no extra
    // traffic and matches exactly what the server stopped sending (the margin
    // covers a player walking outward between sweeps). Bosses are exempt on
    // both sides: they're streamed from anywhere, and the boss HP bar and the
    // map's skull markers look them up by id.
    if (player && (++_aoiPruneTick % 40) === 0) {
      const cull = ENEMY_AOI_R + 600, cull2 = cull * cull;
      for (let i = serverEnemies.length - 1; i >= 0; i--) {
        const e = serverEnemies[i];
        // Вышки Войны гильдий сервер, как и боссов, шлёт с любого расстояния.
        // И снеговика: он один на этаж и тоже приходит с любого расстояния.
        if (e.isBoss || e.eid === 'guildwar_tower' || e.eid === 'snowman') continue;
        const dx = e.x - player.x, dy = e.y - player.y;
        if (dx * dx + dy * dy <= cull2) continue;
        serverEnemies.splice(i, 1);
        serverEnemiesMap.delete(e.id);
        if (typeof pixiRemoveEnemy === 'function') pixiRemoveEnemy(e.id);
      }
    }

    // Delta update: only changed enemies arrive — add or update, never remove
    // (removal happens via enemyKilled, by the distance prune above, or when
    // the server stops including them; respawn via re-add when hp > 0)
    enemies.forEach(se => {
      const ex = serverEnemiesMap.get(se.id);
      if (ex) {
        ex._st = t; // last tick this enemy actually heard from the server — see playerHurt's atkId resync
        // Не трогать hp, пока его держит экран: предсказанная смерть ждёт
        // подтверждения, а ответ сервера ждёт попадания своей стрелы
        // (js/combat.js). Тик, ушедший с сервера до нашего удара, иначе
        // поднимал бы труп, а полоска падала бы раньше, чем долетела стрела.
        if (!combatHoldsHp(ex)) ex.hp = se.hp;
        if (se.maxHp !== undefined) ex.maxHp = se.maxHp;
        // Полная запись знакомого монстра: монстр спота мог возродиться
        // элитным (или снова обычным) — флаг (красная аура), имя и размер
        // приходят заново (server/game/Room.js _rollSpotElite).
        if (se.elite !== undefined) ex.elite = !!se.elite;
        if (se.name !== undefined) ex.name = se.name;
        if (se.size !== undefined) ex.size = se.size;
        // Compute facing + move signal from server position delta (not client lerp)
        const sdx = se.x - (ex.targetX ?? ex.x);
        const sdy = se.y - (ex.targetY ?? ex.y);
        const sdist = Math.abs(sdx) + Math.abs(sdy);
        if (sdist > 0.3) {
          ex._moveTimer = 0.35;
          // "The server is actually walking this one right now." The local
          // chase prediction in js/game.js is gated on this, so it can only
          // ever smooth out movement the server is already doing — never
          // invent movement of its own. See the comment there for why.
          ex._srvMoving = 0.4;
          // Facing with axis hysteresis: on diagonal paths |dx|≈|dy|, so a
          // plain >= comparison flip-flops left/down every tick — keep the
          // current axis unless the other is clearly (1.4x) dominant
          const ax = Math.abs(sdx), ay = Math.abs(sdy);
          let useX;
          if (ax > ay * 1.4)      useX = true;
          else if (ay > ax * 1.4) useX = false;
          else useX = ex._facing === 'left' || ex._facing === 'right';
          if (useX) ex._facing = sdx > 0 ? 'right' : 'left';
          else      ex._facing = sdy > 0 ? 'down'  : 'up';
        }
        ex.targetX = se.x; ex.targetY = se.y;
        ex.aggro = se.aggro;
        if (se.aggroR) ex.aggroR = se.aggroR;
        if (se.spd)    ex.spd    = se.spd;
        // (hurtTimer arrives via the enemyHurt event, not gameState)
        if (se.atkAnimTimer > 0) {
          ex.atkAnimTimer = se.atkAnimTimer;
          ex._atkDone = false;
          // Face the victim — the server always strikes the closest player,
          // so reconstruct that choice client-side (self + visible others)
          let tx, ty, best = Infinity;
          if (player && player.hp > 0) {
            best = (player.x - se.x) ** 2 + (player.y - se.y) ** 2;
            tx = player.x; ty = player.y;
          }
          otherPlayers.forEach(op => {
            if (op.x == null || (op.hp || 0) <= 0) return;
            const d2 = (op.x - se.x) ** 2 + (op.y - se.y) ** 2;
            if (d2 < best) { best = d2; tx = op.x; ty = op.y; }
          });
          // Сервер бьёт ближайшего, но только в радиусе удара. Если ближайший
          // из тех, кого видим мы, дальше этого радиуса — монстр бьёт кого-то,
          // кого у нас на экране нет (или его позиция у нас устарела). Тогда
          // ни разворота, ни снаряда: иначе молния лича из-за края экрана
          // летела в своего героя, хотя урона не было.
          const _reach = _enemyAtkReach(ex.eid || se.eid, se.id, ex.size || se.size);
          if (tx !== undefined && best > (_reach + 70) ** 2) { tx = undefined; ty = undefined; }
          ex._atkTx = tx; ex._atkTy = ty;
          if (tx !== undefined) {
            const fdx = tx - se.x, fdy = ty - se.y;
            if (Math.abs(fdx) >= Math.abs(fdy)) ex._facing = fdx > 0 ? 'right' : 'left';
            else                                ex._facing = fdy > 0 ? 'down'  : 'up';
            // Подземелье's Lich guards fire a white sphere on every swing
            // (owner's own ask) — purely cosmetic, same as every other
            // projectile drawn from otherProjs (js/pixi-world.js's
            // _pixiDrawProj, default projType): damage already landed
            // instantly server-side above (playerHurt), this is only the
            // travel animation. eid is checked on the merged local record
            // (ex), not the incoming slim delta (se), since a restate tick
            // can omit eid once the enemy's full entry has already synced.
            const _eid = ex.eid || se.eid;
            if (typeof _eid === 'string' && _eid.indexOf('dungeon_lich_') === 0) {
              // Личи бьют молнией: мгновенный ломаный разряд от лича к цели,
              // гаснет за ~0,3 с (_pixiDrawProj, projType 'lightning'), и
              // искры в точке удара.
              otherProjs.push({ x: (se.x + tx) / 2, y: (se.y + ty) / 2, sx: se.x, sy: se.y - 10, tx, ty,
                vx: 0, vy: 0, color: '#9fd4ff', size: 4, life: 0.3, maxLife: 0.3, projType: 'lightning', fromEnemy: true });
              if (typeof spawnBurst === 'function') spawnBurst(tx, ty, '#cfe9ff', 8);
            } else if (se.id === 'dungeon_boss' || se.id === 'throne_epic') {
              // Владыка Подземелья бьёт издалека — крупный фиолетовый шар.
              // life — ровно на дистанцию до цели, чтобы шар не улетал за неё.
              const dlen = Math.hypot(tx - se.x, ty - se.y) || 1;
              const v = 450;
              otherProjs.push({ x: se.x, y: se.y, vx: (tx - se.x) / dlen * v, vy: (ty - se.y) / dlen * v,
                color: '#c060ff', size: 12, life: Math.min(1.2, dlen / v), projType: 'ball', fromEnemy: true });
            }
          }
        }
      } else {
        // Slim entry for an enemy we have no record of. The server no longer
        // re-broadcasts the whole world on a timer (that was ~97% of this
        // client's download), so ask for this one specifically instead of
        // waiting for a sweep that isn't coming.
        if (se.eid === undefined) { _queueEnemyResync(se.id); return; }
        const newE = { ...se, targetX: se.x, targetY: se.y, _st: t };
        serverEnemies.push(newE);
        serverEnemiesMap.set(se.id, newE);
      }
    });
    // Other players' projectiles and AOE rings, carried by the same packet
    // (see shared/netcodec.js). The decoder has already advanced each one by
    // however long it waited for this cast, so they start where they should be
    // rather than at the muzzle.
    // Anything the decoder had to discard for want of a full record — see
    // netCodecLostIdx (shared/netcodec.js). Checked after the merge so a
    // packet that was partly usable still gets used.
    const _lost = typeof netCodecLostIdx === 'function' ? netCodecLostIdx() : 0;
    if (_lost > 0) _repairLostHandles(_lost);

    const _sp = _st.projs;
    if (_sp && _sp.length) for (let i = 0; i < _sp.length; i++) otherProjs.push(_sp[i]);
    const _sa = _st.aoes;
    if (_sa && _sa.length) for (let i = 0; i < _sa.length; i++) {
      const sa = _sa[i];
      spawnAOE(sa.x, sa.y, sa.r || 80, sa.style, sa.color, sa.color2);
    }

    _profSocketEvts++;
    _profSocketMs += performance.now() - _gs0;
  });

  socket.on('mapBlips', (buf) => {
    _mapBlips = new Int16Array(buf);
    // Arrives once a second while the panel is open — redraw so the dots
    // actually move instead of freezing at whatever was there on open.
    if (activeTab === 2 && typeof drawMapPanel === 'function') drawMapPanel();
    // Same cadence covers the bestiary list below the map — it's scoped to
    // whichever corridor the player is currently in, so it has to notice a
    // location change too, not just redraw dots.
    if (activeTab === 2 && typeof _refreshFloorUIIfLocationChanged === 'function') _refreshFloorUIIfLocationChanged();
  });

  socket.on('playerHurt', ({ id, hp, dmg, atkId }) => {
    if (player && id === socket.id) {
      // A hit just landed from atkId, so the server had it in melee range —
      // if our copy of that enemy is missing or hasn't heard from the
      // gameState stream in a while, our position for it is stale (that
      // stream is volatile and can silently drop on a bad connection, see
      // the comment on this emit in Room.js). Left alone it reads as "the
      // monster is standing still/far away but still hitting me" for up to
      // ENEMY_REFRESH_CASTS ticks; resync it now instead of waiting. 400ms
      // is well above the ~50ms an aggro'd enemy is normally resent at, so
      // this only fires on an actual drop, not ordinary jitter.
      if (atkId !== undefined) {
        const _atkEx = serverEnemiesMap.get(atkId);
        if (!_atkEx || netClockNow() - (_atkEx._st || 0) > 400) _queueEnemyResync(atkId);
      }
      // No safe-zone check here on purpose. The server decides who can be
      // hit and has ALREADY applied this damage to its own copy of our hp
      // (see the enemy attack in Room.js's tick loop); regular monsters skip
      // safe-zone players there every tick, and the world boss is
      // deliberately exempt so it can be fought in the hub. Dropping the
      // packet because we believe we're standing somewhere safe therefore
      // can't prevent the damage — it only desyncs us, and once the server's
      // copy hits 0 it stops accepting our movement and hp entirely, so
      // everyone else sees a frozen corpse while we walk around.
      //
      // ── ЧИСЛО СЕРВЕРА, а не своё минус урон ────────────────────────────
      // Здесь стояло `player.hp - dmg`: урон вычитался из СВОЕГО здоровья, а
      // присланное сервером использовалось только когда оно ноль. Смысл был в
      // том, чтобы лечение, о котором сервер ещё не сказал, не откатывалось
      // одним ударом — но лечений, которые клиент придумывает сам, больше не
      // существует: зелье, навык, вампиризм, «Бабочки», уровень — всё это
      // считает сервер и присылает готовым.
      //
      // А цена осталась. Своё число НЕ СХОДИТСЯ обратно: разойдясь однажды —
      // пропущенным пакетом лечения, вампиризмом при полном здоровье, — оно
      // так и вычитает урон из заниженного, пока не дойдёт до нуля. Клиент
      // показывает экран смерти, сервер держит игрока живым на половине
      // здоровья, возрождение отказывают («вы живы»), и это ровно тот цикл,
      // который описан в handlers2/world.js над отказом respawn — там лечили
      // симптом, здесь причина.
      //
      // Урон по-прежнему приезжает и по-прежнему нужен: по нему рисуется
      // цифра и вспышка. Здоровьем он больше не распоряжается.
      const _was = player.hp;
      player.hp = hp != null ? Math.max(0, hp)
                : (dmg != null) ? Math.max(0, player.hp - dmg) : player.hp;
      // Вспышка — только когда HP УБАВИЛОСЬ. Этим же событием приходит всё
      // серверное лечение (setPlayerHp шлёт hp без dmg), и мигать красным на
      // выпитое зелье оно не должно.
      // Толчок камеры по силе удара: мелкие тычки — не трясут.
      const _frac = (_was - player.hp) / Math.max(1, player.maxHp || 1);
      if (_frac >= 0.05 && typeof camShake === 'function') camShake(Math.min(7, 2 + _frac * 25), 0.18);
      if (player.hp < _was) player.hurtTimer = 0.1;
      else if (player.hp > _was) {
        // И цифра. Клиент больше не прибавляет HP сам — значит, показать, на
        // сколько полечило, может только эта разность: она между двумя
        // серверными числами, а не между серверным и своим выдуманным, и
        // потому впервые настоящая.
        const _got = Math.round(player.hp - _was);
        if (_got > 0) dmgNum(player.x, player.y - 26, '+' + _got + '♥', '#8ef06a');
      }
      if (player.hp <= 0) { player.hp = 0; playerDie(); }
    } else {
      const op = otherPlayers.get(id);
      if (op) {
        // Вспышка — только на убавление. Этим же событием приходит чужое
        // ЛЕЧЕНИЕ (healPlayer/setPlayerHp шлют его всем в комнате), и мигать
        // красным на выпитое соседом зелье оно не должно — то же правило, что
        // выше для собственного здоровья.
        if (hp != null && hp < op.hp) op.hurtTimer = 0.1;
        if (hp != null) op.hp = hp;
        if (hp <= 0 && id === targetId && targetIsPlayer) { targetId = null; targetIsPlayer = false; _chaseArmed = false; }
      }
    }
  });

  // Регенерацию теперь считает сервер (Room._regenTick) и раз в секунду
  // присылает своё число. Клиент предсказывает ту же кривую теми же
  // коэффициентами, поэтому это поправка на дрейф, а не источник HP —
  // и полоса не дёргается.
  //
  // Не playerHurt: тот ставит hurtTimer и красную вспышку, а это не удар.
  // Тянет и ВНИЗ тоже: HP принадлежит серверу, и если его число меньше —
  // право за ним. Именно это расхождение и убивало игроков «с полным HP».
  socket.on('hpSync', ({ hp } = {}) => {
    if (!player || state !== 'playing') return;
    if (!Number.isFinite(hp)) return;
    // Экран смерти снимает respawn, а не это. Регенерация мёртвым не идёт, так
    // что сюда попасть можно только пакетом, разошедшимся с playerDie.
    if (player.hp <= 0) return;
    const want = Math.max(0, Math.min(player.maxHp, hp));
    // ── мёртвая зона ──────────────────────────────────────────────────────
    // Клиент предсказывает ту же кривую теми же коэффициентами, но не теми же
    // шагами: у него кадры, у сервера тик в 25 мс. Между двумя поправками
    // накапливается доля единицы — невидимая на полосе и ничего не значащая.
    //
    // Присваивать её всё равно значит раз в секунду дёргать полосу назад: с
    // 120.9 на 120.4 — на экране это «120 → 121 → 120», ровно то, на что
    // жаловались в хабе. Настоящее расхождение (пропущенный удар, лечение,
    // которого клиент не видел) больше единицы и проходит.
    if (Math.abs(want - player.hp) < 1) return;
    player.hp = want;
  });

  // ── лечащий навык ─────────────────────────────────────────────────────────
  // Сумму считает сервер (skillSelfHealOf, shared/definitions.js) — клиент
  // прислал одну букву. Само HP приезжает отдельно, через 'playerHurt' от
  // setPlayerHp; здесь только цифра над головой.
  socket.on('skillHealDone', ({ self, reached } = {}) => {
    if (!player) return;
    if (self > 0) {
      dmgNum(player.x, player.y - 30, '+' + self + '♥', '#8ef06a');
      spawnBurst(player.x, player.y, '#8ef06a', 8);
    }
    if (reached > 0 && typeof tVars === 'function') {
      dmgNum(player.x, player.y - 46, tVars('partyCountToast', { n: reached }), '#8ef06a');
    }
  });

  // Тики окон: «Бабочки» раз в секунду и вампиризм с каждого удара. Оба живут
  // на сервере (Room._regenTick / Room._vampGain) — он один знает и настоящее
  // HP, и настоящий нанесённый урон.
  socket.on('skillHealTick', ({ amount, kind } = {}) => {
    if (!player || !(amount > 0)) return;
    dmgNum(player.x, player.y - 30, '+' + amount + '♥',
      kind === 'vampirism' ? '#e0708a' : '#c9a0ff');
  });

  // ── навык питомца ─────────────────────────────────────────────────────────
  // Приходит сам, без нажатия: питомца тикает комната (Room._petSkillTick), и
  // она же решает, когда навык срабатывает. Клиенту остаётся показать —
  // значок среди бафов, всплывающее имя и те же множители в панели.
  //
  // Длительность берётся ИЗ ПАКЕТА, а не из PET_SKILLS: сервер уже знает,
  // сколько держит окно, и два независимых представления о длительности —
  // это ровно та трещина, через которую значок переживает баф.
  socket.on('petSkill', ({ petId, sec, healed } = {}) => {
    if (!player) return;
    const sk = typeof petSkillOf === 'function' ? petSkillOf(petId) : null;
    if (!sk) return;
    petSkillId = petId;
    // sec = 0 у разового навыка (лечение Нёрба): держать нечего, значок
    // висит ровно столько, чтобы его успели заметить.
    petSkillTimer = sec > 0 ? sec : (typeof PET_SKILL_FLASH_SEC !== 'undefined' ? PET_SKILL_FLASH_SEC : 3);
    // Следующее применение — ровно период спустя: сервер отсчитывает его от
    // этого же мгновения (Room._petSkillTick ставит часы в момент выстрела).
    petSkillNextAt = Date.now() + (typeof PET_SKILL_PERIOD_MS !== 'undefined' ? PET_SKILL_PERIOD_MS : 30000);
    if (typeof recompute === 'function') recompute();
    // Цифру лечения рисует 'skillHealTick' — здесь только имя навыка, иначе
    // над головой встали бы две надписи об одном и том же.
    if (!(healed > 0)) dmgNum(player.x, player.y - 44, '✦ ' + sk.name, sk.color);
    spawnBurst(player.x, player.y, sk.color, 6);
  });

  // Фаза отсчёта при входе, переподключении и надевании питомца — сам клиент
  // её знать не может (часы ведёт комната), а кружок в углу без неё пуст.
  socket.on('petSkillCd', ({ nextIn } = {}) => {
    if (!(nextIn > 0)) { petSkillNextAt = 0; return; }
    petSkillNextAt = Date.now() + nextIn;
  });

  socket.on('faithShieldBuff', ({ duration }) => {
    if (!player) return;
    faithShieldTimer = duration;
    if (typeof recompute === 'function') recompute();
    dmgNum(player.x, player.y - 40, typeof t === 'function' ? t('faithShieldToast') : '🛡 Щит веры!', '#ff4');
    spawnBurst(player.x, player.y, '#ff4', 8);
  });

  socket.on('pvpDamage', ({ dmg, hp, cp, maxCp }) => {
    if (!player || state !== 'playing') return;
    // Удар игрока сперва снимает CP, остаток — HP (Room._pvpHurt); оба числа
    // серверные.
    if (cp != null) player.cp = Math.max(0, cp);
    if (maxCp != null) player.maxCp = maxCp;
    // hp is the server's own authoritative post-hit value (Room.js applies
    // PvP damage server-side now) — trust it directly instead of computing
    // and self-reporting a damage number back.
    const actual = Math.max(1, Math.floor(dmg || 0));
    player.hp = hp != null ? Math.max(0, hp) : Math.max(0, player.hp - actual);
    player.hurtTimer = 0.1;
    if (typeof camShake === 'function') camShake(Math.min(7, 2 + actual / Math.max(1, player.maxHp || 1) * 25), 0.18);
    dmgNum(player.x, player.y - 24, actual, '#ff5a5a');
    spawnBurst(player.x, player.y, '#f44', 5);
    if (player.hp <= 0 && state === 'playing') { player.hp = 0; playerDie(); }
  });

  // CP своего игрока: восстановление и полный запас после смерти/входа в
  // режим считает комната (Room._cpTick) и присылает раз в секунду.
  socket.on('cpSync', ({ cp, maxCp } = {}) => {
    if (!player) return;
    if (cp != null) player.cp = Math.max(0, cp);
    if (maxCp != null) player.maxCp = maxCp;
  });

  // Стикер другого игрока рядом (свой клиент рисует сам, см. _stickerSend).
  // Кто-то рядом кастует навык — у его персонажа своя анимация на навык
  // (castAnimKey, js/sprites.js). Длительность та же, что у своего каста.
  socket.on('castAnim', ({ sid, k } = {}) => {
    if (!sid || sid === socket.id || !/^[qwer]$/.test(k || '')) return;
    const op = otherPlayers.get(sid);
    if (!op || (op.hp ?? 1) <= 0) return;
    op._skillAnim = 'skill' + k;
    if (typeof skillFx === 'function' && op.type) skillFx(op.type, k.toUpperCase(), false, op);
    op.atkAnimTimer = SKILL_CAST_TIME; op.castDuration = SKILL_CAST_TIME; op.animFrame = 0; op.animTimer = 0;
  });

  socket.on('sticker', ({ sid, id } = {}) => {
    if (!sid || sid === socket.id) return;
    _stickerSpawn(sid, id, false);
  });

  socket.on('pvpHit', ({ x, y, dmg, targetId: hitTargetId, cp, maxCp }) => {
    if (dmg) {
      dmgNum(x, y - 24, dmg, '#f88');
      if (typeof _applyVampirism === 'function') _applyVampirism(dmg);
    }
    spawnBurst(x, y, '#f44', 4);
    const _hitOp = hitTargetId ? otherPlayers.get(hitTargetId) : null;
    if (_hitOp) {
      _hitOp.hurtTimer = 0.1;
      // CP чужого игрока в потоке состояния нет — только то, что вернул наш
      // же удар. Рамка цели показывает его, пока оно свежее (drawTargetFrame).
      if (cp != null && maxCp) { _hitOp.cp = cp; _hitOp.maxCp = maxCp; _hitOp._cpAt = Date.now(); }
    }
  });

  // Массовый удар босса (Владыка Подземелья, Room.js _bossSlamTick).
  socket.on('bossSlam', d => { if (typeof pixiBossSlam === 'function') pixiBossSlam(d); });
  socket.on('bossSlamHit', d => { if (typeof pixiBossSlamHit === 'function') pixiBossSlamHit(d); });

  socket.on('enemyCC', ({ enemyId, enemyIds, type, duration }) => {
    function _applyCC(id) {
      const e = serverEnemiesMap.get(id);
      if (!e) return;
      if (type === 'stun') e.stunTimer = duration;
      else if (type === 'slow') e.slowTimer = duration;
      else if (type === 'defDown') e.defDownTimer = duration;
    }
    if (enemyId) _applyCC(enemyId);
    if (enemyIds) enemyIds.forEach(_applyCC);
  });

  socket.on('pvpPlayerCC', (cc) => {
    const { targetId, type, duration } = cc || {};
    // pct есть только у 'slowPct' (удары Танка/Рыцаря Смерти, Room.pvpAttack).
    const pct = cc && cc.pct;
    if (targetId === socket.id) {
      if (!player || state !== 'playing') return;
      if (type === 'slowPct') {
        // Удары Танка/Рыцаря Смерти: складное замедление, процент — с сервера.
        player.atkSlowPct = Number(pct) || 0;
        player.atkSlowTimer = duration;
        dmgNum(player.x, player.y - 40, `-${Math.round(player.atkSlowPct * 100)}%`, '#ffcf6b');
      } else if (type === 'stun') {
        player.stunTimer = Math.max(player.stunTimer || 0, duration);
        // Микростан Рыцаря Смерти (0.3 с) — без крупной надписи на каждый раз.
        if (duration >= 1) dmgNum(player.x, player.y - 40, typeof t === 'function' ? t('stunToast') : 'СТАН!', '#ff8');
        spawnBurst(player.x, player.y, '#ff8', duration >= 1 ? 6 : 3);
      } else if (type === 'slow') {
        player.slowTimer = Math.max(player.slowTimer || 0, duration);
        dmgNum(player.x, player.y - 40, typeof t === 'function' ? t('slowToast') : 'ЗАМЕДЛЕНИЕ!', '#ffcf6b');
        spawnBurst(player.x, player.y, '#ffcf6b', 4);
      }
      return;
    }
    const op = otherPlayers.get(targetId);
    if (op) {
      if (type === 'stun') op.stunTimer = duration;
      else if (type === 'slow') op.slowTimer = duration;
    }
  });

  // ── результат удара: три пакета, три функции ───────────────────────────
  // enemyHurt — попадание без смерти, enemyKilled — смерть (тело, вспышка,
  // звук), killReward — награда за убийство (сервер шлёт её отдельно, когда
  // транзакция закоммичена — см. onKill в server/handlers2/world.js).
  //
  // Сокет их не применяет сам, а отдаёт в combatResult (js/combat.js): если
  // к этому монстру летит своя стрела, результат придерживается до её
  // попадания — удар уходит на сервер при выстреле, и ответ обычно
  // возвращается раньше, чем стрела долетает. Иначе он применяется сразу.
  function _applyEnemyHurt({ id, hp, dmg, isCrit }) {
    const e = serverEnemiesMap.get(id);
    if (!e) return;
    // Предсказанная смерть, которую сервер не подтвердил, — откат.
    if (typeof combatPredictRollback === 'function' && hp > 0) combatPredictRollback(id);
    e.hp = hp;
    e.hurtTimer = 0.3;
    // Вздрагивает — отлетает от игрока на пару пикселей и возвращается
    // (только вид, _updateEnemyObj в js/pixi-world.js); крит по своей цели
    // ещё и толкает камеру.
    if (player) {
      const _dx = e.x - player.x, _dy = e.y - player.y, _l = Math.hypot(_dx, _dy) || 1;
      // Отброс сильнее, как в «Пепельном крае»: монстр заметно отлетает.
      e._flinchT = isCrit ? 0.24 : 0.16; e._flinchMax = e._flinchT;
      e._flinchX = _dx / _l; e._flinchY = _dy / _l; e._flinchPx = isCrit ? 20 : 10;
    }
    if (typeof aeOnEnemyHurt === 'function' && player) {
      const _mine = (id === targetId && !targetIsPlayer)
        || ((player.atkAnimTimer || 0) > 0 && Math.hypot(e.x - player.x, e.y - player.y) < 450);
      aeOnEnemyHurt(e, dmg, !!isCrit, _mine);
    }
    if (isCrit && id === targetId && !targetIsPlayer && typeof camShake === 'function') camShake(3, 0.14);
    if (dmg && typeof fxHit === 'function') fxHit(e.x, e.y, !!isCrit, (typeof FX_PAL !== 'undefined' && player && FX_PAL[player.type] && id === targetId) ? FX_PAL[player.type].c3 : null);
    if (dmg) {
      // enemyHurt приходит только ударившему (resolveHit), так что это свой
      // урон — по нему combat.js учится, сколько мы бьём этого монстра.
      if (typeof combatSampleDmg === 'function') combatSampleDmg(id, e.eid, dmg, !!isCrit);
      if (isCrit) dmgNum(e.x, e.y - e.size - 4, `⚡ ${dmg}`, '#ff8c8c', 19);
      else dmgNum(e.x, e.y - e.size - 4, dmg, '#ff5a5a');
      if (typeof _applyVampirism === 'function') _applyVampirism(dmg);
      // No Sound.hit() here: the player's own hit sound fires client-side
      // the instant their own swing/shot lands — see the pendingAttack
      // branch in js/game.js.
    }
  }

  // Смерть. Без награды: она придёт пакетом killReward.
  function _applyEnemyKilled({ id, dmg, isCrit, ex, ey, color }) {
    if (id === targetId && !targetIsPlayer) { targetId = null; targetIsPlayer = false; _chaseArmed = false; }
    const e = serverEnemiesMap.get(id);
    const px = ex ?? (e ? e.x : player?.x ?? 0);
    const py = ey ?? (e ? e.y : player?.y ?? 0);
    if (dmg) {
      // Добивающий удар — тоже образец урона: сервер шлёт его полным, не
      // урезанным до остатка hp. Без этого монстры, которых бьют с одного
      // удара, никогда не набирали бы образцов для предсказания.
      if (e && typeof combatSampleDmg === 'function') combatSampleDmg(id, e.eid, dmg, !!isCrit);
      if (isCrit) dmgNum(px, py - 20, `⚡ ${dmg}`, '#ff8c8c', 19); else dmgNum(px, py - 20, dmg, '#ff5a5a');
      if (typeof _applyVampirism === 'function') _applyVampirism(dmg);
    }
    // Смерть уже показана предсказанием (combatPredictKill) — вспышка, звук
    // и анимация отыграны, повторять их значило бы убить монстра дважды.
    const _predicted = typeof combatPredictConfirm === 'function' && combatPredictConfirm(id);
    if (!_predicted) {
      spawnBurst(px, py, color || '#f80', 8);
      if (typeof fxKill === 'function') fxKill(px, py, color || '#ff8a4a');
      // Убийство своё — если по нему пришёл урон (dmg), то есть добил этот
      // клиент: сервер шлёт dmg только добившему.
      if (typeof aeOnEnemyKilled === 'function') aeOnEnemyKilled(px, py, e || {}, !!dmg);
      const _seen = typeof _isPosVisible !== 'function' || _isPosVisible(px, py);
      if (typeof Sound !== 'undefined' && _seen) Sound.death();
    }
    const pmDie = e && typeof PM_MONSTER !== 'undefined' && PM_MONSTER[pmKey(e)];
    if (e && pmDie && !(_predicted && e._deathTimer !== undefined && e._deathTimer <= 0)) {
      // Keep the corpse just long enough to play the death animation;
      // game.js removes it when _deathTimer expires. All targeting/collision
      // loops skip hp <= 0, so the corpse is inert. Предсказанную смерть не
      // перезапускаем — анимация уже идёт.
      e.hp = 0;
      e.atkAnimTimer = 0; e.hurtTimer = 0; e._moveTimer = 0;
      if (!_predicted || e._deathTimer === undefined) e._deathTimer = 1.6;
    } else {
      serverEnemiesMap.delete(id);
      if (typeof pixiRemoveEnemy === 'function') pixiRemoveEnemy(id);
      let j = 0;
      for (let i = 0; i < serverEnemies.length; i++) {
        if (serverEnemies[i].id !== id) serverEnemies[j++] = serverEnemies[i];
      }
      serverEnemies.length = j;
    }
  }

  // Floating-text feedback only — the server has already rolled AND granted
  // every one of these (mob loot table, and on a boss kill the box/enchant-
  // stone drops below) via socket.data._grantKillLoot before this event was
  // even sent; inventorySync (the plain socket.on above) landed first on
  // this same socket and already applied them to player.inventory.
  function _showStoneLoot(stoneId, qty, px, py) {
    const label = typeof t === 'function' ? (stoneId === 'bless_stone' ? t('safeStoneLbl') : t('enchantStoneLbl')) : (stoneId === 'bless_stone' ? 'Безоп. камень' : 'Камень заточки');
    dmgNum(px, py - 52, `+${qty}× ${label}`, stoneId === 'bless_stone' ? '#ded0ff' : '#fa8');
  }

  function _showBoxLoot(boxId, qty, px, py) {
    const def = BOX_DEF.find(b => b.id === boxId);
    if (!def) return;
    dmgNum(px, py - 52, `+${qty}× ${def.name}`, boxId === 'box_rare' ? '#ffe0a8' : '#98e456');
  }

  // Награда за убийство — только надписи и состояние; тело убрал
  // _applyEnemyKilled. Координаты — где монстр умер (ex/ey с сервера).
  function _applyKillReward({ xp, gold, goldTotal, level, ex, ey, items, eid, rlvl, boxUncommon, boxRare, normStone, blessStone, nexum, gram, bagFull }) {
    if (typeof psOnReward === 'function') psOnReward({ xp, gold, items, boxUncommon, boxRare, normStone, blessStone, nexum, gram });
    const px = ex ?? player?.x ?? 0;
    const py = ey ?? player?.y ?? 0;
    const _seen = typeof _isPosVisible !== 'function' || _isPosVisible(px, py);
    // `xp` is what this kill actually paid THIS player — clan bonus, potion and
    // death penalty already applied server-side — and `level` is the state it
    // produced. The client used to apply those multipliers and run the level
    // curve itself, which is why the server had to audit the result.
    if (xp && player) player.kills++;
    if (player && level) applyLevelState(level);
    if (eid && player && typeof onEnemyKill === 'function') {
      const _eDef = ENEMY_DEF.find(d => d.eid === eid);
      if (_eDef) onEnemyKill(_eDef.name);
    }
    if (rlvl && player && typeof onEnterArm === 'function') onEnterArm(rlvl);
    if (items && items.length && player) {
      items.forEach(it => {
        const label = (it.qty && it.qty > 1 ? `+${it.qty}× ` : '+ ') + it.name;
        dmgNum(px, py - 70, label, RARITY_COLOR[it.rarity] || '#c4a276');
      });
      if (typeof Sound !== 'undefined' && _seen) Sound.loot();
    }
    // Сумка переполнена — не влезшее не выпало вовсе (сервер его не выдал и
    // на пол не положил). Надпись над трупом и над игроком.
    if (bagFull && player) {
      const _bfMsg = typeof t === 'function' ? t('bagOverflow') : 'Сумка переполнена';
      dmgNum(px, py - 84, '🎒 ' + _bfMsg, '#ff5a5a', 16);
      dmgNum(player.x, player.y - 60, _bfMsg, '#ff5a5a', 16);
    }
    if (boxUncommon) _showBoxLoot('box_uncommon', boxUncommon, px, py);
    if (boxRare)     _showBoxLoot('box_rare',      boxRare,     px, py - 16);
    if (normStone)  _showStoneLoot('norm_stone',  normStone,  px, py - 32);
    if (blessStone) _showStoneLoot('bless_stone', blessStone, px, py - 48);
    // `gold` is what this kill actually paid THIS player, clan bonus and potion
    // already applied server-side; goldTotal is the balance it produced. The
    // client used to apply those multipliers itself and add the result to its
    // own total, which is exactly why the server could not know what anyone's
    // balance should be.
    if (gold && player) dmgNum(px, py - 36, '+' + gold + 'g', '#ffd23f');
    if (player && Number.isFinite(goldTotal)) player.gold = goldTotal;
    // ── ТОЛЬКО надпись над трупом, без арифметики ────────────────────────
    // Баланс уже пришёл ЦЕЛИКОМ: pushBalances шлёт 'nexumBalanceUpdate' и
    // 'gramBalanceUpdate' с числом из базы прямо перед этим пакетом, и оба
    // обработчика кладут его как есть. Прибавляя здесь ещё раз, экран
    // показывал +2 за одну выпавшую Liberty, а следующее убийство «отнимало»
    // лишнюю единицу: «падает 2 и при следующем убийстве отнимает 1».
    //
    // Ту же поломку в этом файле уже убрали дважды — из arena3Result и
    // race10Result. Здесь она дожила до сих пор.
    if (nexum && player) dmgNum(px, py - 52, '+' + nexum + ' Liberty', '#ffe9a8');
    if (gram && player) dmgNum(px, py - 68, '+' + gram.toFixed(7) + ' GRAM', '#4fd67a');
  }

  // Монстра на сервере нет (или он мёртв, или он из чужой дорожки): сервер
  // так отвечает на удар, который отклонил по этой причине (_sayGone,
  // server/handlers2/world.js). Предсказанная смерть этим подтверждается,
  // труп доигрывает анимацию, а живой с виду монстр — призрак, у которого
  // смерть не дошла, — убирается без вспышки и звука.
  function _dropEnemyIds(ids) {
    const idSet = new Set(ids);
    idSet.forEach(id => {
      if (id === targetId && !targetIsPlayer) { targetId = null; targetIsPlayer = false; _chaseArmed = false; }
      serverEnemiesMap.delete(id);
      if (typeof pixiRemoveEnemy === 'function') pixiRemoveEnemy(id);
    });
    let j = 0;
    for (let i = 0; i < serverEnemies.length; i++) {
      if (!idSet.has(serverEnemies[i].id)) serverEnemies[j++] = serverEnemies[i];
    }
    serverEnemies.length = j;
  }
  function _applyEnemyGone({ id }) {
    const e = serverEnemiesMap.get(id);
    if (!e) return;
    if (typeof combatPredictConfirm === 'function' && combatPredictConfirm(id)) return;
    if (e._deathTimer !== undefined) return;   // уже труп — уйдёт сам
    _dropEnemyIds([id]);
  }

  _combatApply = { hurt: _applyEnemyHurt, kill: _applyEnemyKilled, reward: _applyKillReward, gone: _applyEnemyGone };
  socket.on('enemyGone',   d => { if (d && d.id != null) combatResult('gone', d); });
  socket.on('enemyHurt',   d => { if (d) combatResult('hurt', d); });
  socket.on('enemyKilled', d => { if (d) combatResult('kill', d); });
  socket.on('killReward',  d => { if (d) combatResult('reward', d); });

  // Enemies that left the room without dying on screen — currently only
  // Room.js's fearReleaseLane, for whatever a Fear wave hadn't killed yet
  // when the run ended (death cut it short). No animation/rewards, just a
  // silent drop — otherwise these would sit as unremovable ghosts (still
  // selectable/targetable) until the client's own distance prune caught up.
  socket.on('enemiesRemoved', ({ ids } = {}) => {
    if (!Array.isArray(ids) || !ids.length) return;
    _dropEnemyIds(ids);
  });

  // Новая волна «Страха» приходит со списком всех живых монстров зала. Всё
  // остальное из «Страха», что у нас стоит живым, — призраки прошлых волн:
  // сервер их давно убрал, а маленький зал не даёт сработать чистке по
  // расстоянию. Трупы и предсказанные смерти не трогаем — они уходят сами.
  //
  // С выдержкой в 1.5 с: 'fearWave' сервер шлёт ДО 'enemyKilled' последнего
  // монстра прошлой волны (тот же удар), и без паузы его тело пропадало бы
  // без анимации смерти. За полторы секунды оно либо уже труп, либо убрано.
  let _fearPruneTimer = null;
  socket.on('fearWave', ({ ids } = {}) => {
    if (!Array.isArray(ids)) return;
    const alive = new Set(ids);
    const floorAt = dungeonLvl;
    clearTimeout(_fearPruneTimer);
    _fearPruneTimer = setTimeout(() => {
      _fearPruneTimer = null;
      if (dungeonLvl !== floorAt) return;
      const ghosts = [];
      for (const e of serverEnemies) {
        if (!(typeof e.id === 'string' && e.id.indexOf('fear_') === 0)) continue;
        if (alive.has(e.id) || e._deathTimer !== undefined || e._predDead || !(e.hp > 0)) continue;
        ghosts.push(e.id);
      }
      if (ghosts.length) _dropEnemyIds(ghosts);
    }, 1500);
  });

  // Rating leader changed — whoever this is now wears the aura (pixi-world.js).
  // Sent to everyone, so the glow moves the moment the top spot does.
  socket.on('topPlayer', ({ username } = {}) => {
    window._topPlayer = username || null;
  });

  socket.on('vipAuras', ({ usernames } = {}) => {
    window._vipAuraUsers = new Set(usernames || []);
  });

  // One boss per corridor — bossStatus is a map keyed by arm name
  // ({ left: {alive,...}, top: {...}, ... }). This push updates just the
  // arm that changed; 'gameStart' below sets the initial full map.
  socket.on('bossStatus', ({ arm, alive, respawnAt, respawnIn }) => {
    if (!bossStatus) bossStatus = {};
    if (arm) bossStatus[arm] = _localBossStatus({ alive, respawnAt, respawnIn });
  });

  // spawnProj/spawnAoe as their own events are gone — other players' arrows
  // and rings now arrive inside the world cast (see the gameState handler and
  // the format note in shared/netcodec.js). Kept as a receiver only for the
  // window right after a deploy, when a client that has not reloaded may still
  // be talking to a server that emits them.
  socket.on('spawnProj', data => { otherProjs.push({ ...data }); });
  socket.on('spawnAoe', ({ x, y, r }) => { spawnAOE(x, y, r || 80); });

  socket.on('partyInviteReceived', ({ fromId, fromName }) => {
    if (partyMembers.length > 0) return; // already in party
    partyInvitePending = { fromId, fromName, timer: 15 };
  });

  // Server sends full updated member list (excluding self) on every party change
  socket.on('partyUpdated', ({ members }) => {
    partyMembers = members; // [{ id, name }]
    partyInvitePending = null;
    if (player && partyMembers.length > 0)
      dmgNum(player.x, player.y - 30, typeof tVars === 'function' ? tVars('partyCountToast', { n: partyMembers.length }) : 'Пати: ' + partyMembers.length + ' чел.', '#3ef07a');
  });

  socket.on('partyLeft', ({ leftName }) => {
    if (leftName && player)
      dmgNum(player.x, player.y - 30, typeof tVars === 'function' ? tVars('leftPartyToast', { name: leftName }) : leftName + ' покинул пати', '#fa0');
    // partyUpdated (or disconnect) will clear the member list; don't wipe here
  });

  // partyDecline (server/index.js) used to be a pure no-op — the inviter
  // never found out their invite was refused, and just had no way to tell
  // that apart from "still pending" or "their client silently ate it".
  // Арена Хаоса и Турнир — без групп (server/party.js, NO_PARTY_FLOORS).
  socket.on('partyInviteBlocked', () => {
    partyInvitePending = null;
    if (typeof _marketToast === 'function') _marketToast(t('partyBlockedHereMsg'), 'err');
  });
  socket.on('partyInviteDeclined', ({ byName }) => {
    if (player) dmgNum(player.x, player.y - 30, typeof tVars === 'function' ? tVars('partyDeclinedToast', { name: byName || '?' }) : (byName || '?') + ' отклонил(а) приглашение', '#fa0');
  });

  // Answer to the Инфо button next to Пати+ (getPartyInfoBtnPos, js/input.js
  // / drawPartyButton, js/ui.js) — the server answers it from the database
  // (requestPlayerProfile, server/handlers2/social.js), so unlike an earlier
  // version this never depends on the target's own client being around to
  // answer. profile is only ever null if they disconnected in the instant
  // between being targeted and the tap landing — too rare and too late to
  // usefully react to, so there's nothing to show for it.
  socket.on('playerProfileResult', ({ fromName, profile }) => {
    // The server sends each equipped piece as identity only — id, enhance,
    // qty — because everything else is a catalog fact this client already
    // holds. The card draws `it.name` and `_itemIcon(it)`, so without the
    // catalog entry every slot read "undefined" under a grey arrow, which is
    // what the profile looked like for everyone.
    //
    // Rebuilt exactly as the inventory is, so a sword in somebody's profile
    // looks like the same sword in your own bag.
    if (profile && profile.equipment && typeof _rebuildFromCatalog === 'function') {
      const eq = {};
      for (const [slot, it] of Object.entries(profile.equipment)) {
        eq[slot] = it ? (_rebuildFromCatalog(it) || it) : it;
      }
      profile = { ...profile, equipment: eq };
    }
    if (profile && typeof showPeerProfileModal === 'function') showPeerProfileModal(fromName, profile);
  });

  // Both requestPlayerProfile and getPvpHistory answer their refusals here,
  // and nothing listened — so the Инфо button and the PvP-history tab each had
  // a failure mode that looked exactly like a tap that never registered. The
  // history one was not hypothetical: that handler selects a column that is
  // absent on one of the two live schemas, throws, and refused on a channel
  // with no listener (see getPvpHistory, server/handlers2/world.js).
  socket.on('profileError', ({ msg } = {}) => {
    if (typeof _marketToast === 'function') _marketToast(msg || t('profileErrorToast'), 'err');
  });

  socket.on('healPartyMember', ({ amount }) => {
    if (!player || state !== 'playing') return;
    player.hp = Math.min(player.maxHp, player.hp + amount);
    dmgNum(player.x, player.y - 38, '+' + amount + '♥ ' + (typeof t === 'function' ? t('allyPrayerToast') : 'Молитва союзника!'), '#ff4');
    spawnBurst(player.x, player.y, '#ff4', 6);
  });

  socket.on('chatMsg', ({ username, text, role, item }) => {
    // Бан в чате: общий канал не показывается вовсе, кроме объявлений
    // модерации — из них игрок и узнаёт, что бан снят.
    if (_chatBanned() && role !== 'system') return;
    _addChatMsg(username, text, role, item);
  });

  // Мут/бан в общем чате: { type: 'mute'|'ban', until } или null.
  socket.on('chatSanction', (st) => {
    const was = _chatSanction;
    _chatSanction = (st && st.type && st.until) ? { type: st.type, until: Number(st.until) } : null;
    if (_chatSanction) {
      const left = Math.max(1, Math.round((_chatSanction.until - Date.now()) / 60000));
      const what = _chatSanction.type === 'ban' ? 'Вы забанены в чате' : 'У вас мут в чате';
      _chatChannelError(`${what} (${left} мин)`);
      if (_chatSanction.type === 'ban') _setChannelHistory('global', _chatMsgs, _GLOBAL_CHAT_CAP, []);
    } else if (was && was.type === 'ban') {
      socket.emit('chatHistory');
    }
  });

  // ── кто вообще ПРОСИТ историю ────────────────────────────────────────────
  // Никто не просил. Обработчик на сервере есть (handlers2/social.js, последние
  // 50 строк), приёмник здесь есть — а запроса между ними не было, поэтому
  // после каждого перезахода чат открывался пустым: «чат после релога
  // очищается».
  //
  // Просится один раз за подключение, на gameStart: раньше него нет ни
  // playerId, ни сессии, которой сервер мог бы ответить.
  // Пуш-уведомления Android-приложения: токен устройства — серверу
  // (server/push.js). На каждый gameStart: вход, переподключение, смена аккаунта.
  socket.on('gameStart', () => _pushRegister());
  socket.on('gameStart', () => {
    if (_chatHistoryAsked) return;
    _chatHistoryAsked = true;
    socket.emit('chatHistory');
  });

  socket.on('chatHistory', (msgs) => {
    if (!Array.isArray(msgs)) return;
    _setChannelHistory('global', _chatMsgs, _GLOBAL_CHAT_CAP, msgs);
  });

  // ── Clan chat ─────────────────────────────────────────────
  socket.on('clanChatMsg', ({ username, text, item }) => {
    _pushChatMsg('clan', _clanChatMsgs, 30, username, text, _nowHHMM(), undefined, item);
  });
  socket.on('clanChatHistory', ({ messages }) => {
    _setChannelHistory('clan', _clanChatMsgs, 30, messages);
  });

  // ── Private messages (Беседа) ─────────────────────────────
  // withUsername is always "the other party in this conversation" — the
  // server sends it that way for both the sender's own echo and the
  // recipient's live copy, so this client always knows which conversation a
  // message belongs to regardless of which side originated it. Each partner
  // gets their own persistent entry (_dmConvos) — receiving from someone new
  // never discards whatever conversation you already have open.
  socket.on('privMsg', ({ withUsername, username, text, item }) => {
    if (!withUsername) return;
    _recordDmMessage(withUsername, username, text, _nowHHMM(), item);
    // Nothing open yet at all → default to showing this one as a convenience.
    // Otherwise leave whatever conversation the user is already viewing alone.
    if (!_currentDmUser() && typeof _setActiveDmUser === 'function') _setActiveDmUser(withUsername);
  });
  socket.on('privMsgHistory', ({ withUsername, messages }) => {
    _setDmConvoHistory(withUsername, messages);
    if (typeof _setActiveDmUser === 'function') _setActiveDmUser(withUsername);
  });
  // Отказ по умению — сервер его шлёт (server/handlers2/social.js: skillBuff,
  // skillHaste), а слушать было некому: игрок жал кнопку, ничего не
  // происходило и никто не говорил почему. Отказ, которого не видно, — это
  // то же самое, что поломка.
  socket.on('skillError', ({ msg } = {}) => {
    if (typeof _marketToast === 'function') _marketToast(msg || 'Умение недоступно', 'err');
  });
  socket.on('privMsgError', ({ msg }) => _chatChannelError(msg));
  socket.on('chatError', ({ msg }) => _chatChannelError(msg));

  // "Translate" button on a chat bubble — reqId (set in _chatTranslateRow,
  // js/network.js below) maps the reply back to the row that asked for it,
  // since several translate clicks can be in flight across different rows.
  socket.on('translateChatResult', ({ reqId, text, error, reason }) => _onChatTranslateResult(reqId, text, error, reason));

  // ── Clan listeners ────────────────────────────────────────
  // ── гильдийский босс ────────────────────────────────────────────────────
  socket.on('guildBossState', st => { if (typeof onGuildBossState === 'function') onGuildBossState(st); });
  socket.on('guildBossError', ({ msg } = {}) => {
    if (typeof _marketToast === 'function') _marketToast(msg || t('genericErrorLbl'), 'err');
  });
  socket.on('guildBossSummoned', ({ level, name, by } = {}) => {
    if (typeof showEventBossBanner === 'function') showEventBossBanner(`Клан вызвал босса: ${name} (${level} ур.)!`, '#e5484d');
    if (typeof _marketToast === 'function') _marketToast(`${by || 'Лидер'} вызвал гильдийского босса — вкладка «Босс» в клане`, 'ok');
    netGuildBossSync();
  });
  socket.on('guildBossEntered', ({ x, y, hp, level, name } = {}) => {
    if (!player) return;
    if (hp) player.hp = hp;
    if (typeof _teleportTo === 'function') _teleportTo(x, y, 'Гильдийский босс');
    else { player.x = x; player.y = y; }
    if (typeof setTab === 'function') setTab(0);
    if (typeof _gbInside !== 'undefined') _gbInside = true;
    if (typeof showEventBossBanner === 'function') showEventBossBanner(`${name || 'Босс'} · ${level} ур.`, '#e5484d');
    if (typeof Sound !== 'undefined' && Sound.bossSpawn) Sound.bossSpawn();
  });
  socket.on('guildBossKilled', ({ level, drop } = {}) => {
    if (typeof _gbInside !== 'undefined') _gbInside = false;
    if (typeof showGuildBossResult === 'function') showGuildBossResult(level, drop);
    netGuildBossSync();
  });
  socket.on('guildBossOut', ({ reason, x, y } = {}) => {
    if (player && Number.isFinite(x) && Number.isFinite(y) && typeof _teleportTo === 'function') _teleportTo(x, y);
    if (typeof _gbInside !== 'undefined') _gbInside = false;
    const msg = reason === 'dead' ? 'Вы пали в бою с гильдийским боссом' : reason === 'expired' ? 'Время вызова вышло — босс ушёл' : 'Вы вышли из зала босса';
    if (typeof _marketToast === 'function') _marketToast(msg, reason === 'dead' ? 'err' : 'ok');
    netGuildBossSync();
  });
  socket.on('clanData', data => {
    if (typeof onClanData === 'function') onClanData(data);
    // Вступил, вышел, сменился клан — списки войн тоже другие.
    netClanWarSync();
  });
  // ── войны кланов ──────────────────────────────────────────
  socket.on('clanWarState', (st) => {
    clanWarData = st || { ready: false, wars: [], enemies: [] };
    clanWarEnemies = new Set((clanWarData.enemies || []).map(n => String(n).toLowerCase()));
    if (typeof onClanWarState === 'function') onClanWarState();
  });
  socket.on('clanWarNotice', ({ text } = {}) => { if (typeof _marketToast === 'function' && text) _marketToast(text, 'ok'); });
  socket.on('clanWarError', ({ msg } = {}) => {
    if (typeof _marketToast === 'function') _marketToast(msg || t('genericErrorLbl'), 'err');
    if (typeof onClanWarState === 'function') onClanWarState();
  });
  socket.on('clanError', ({ msg }) => {
    if (typeof onClanError === 'function') onClanError(msg);
  });
  socket.on('clanSearchResults', results => {
    if (typeof onClanSearchResults === 'function') onClanSearchResults(results);
  });

  // ── Хранилище клана ───────────────────────────────────────
  // Pushed to every online member on any change, so a leader handing shards
  // out and a member depositing see each other's effect without reopening.
  socket.on('clanStorage', data => {
    _clanStorage = data || null;
    if (typeof onClanStorage === 'function') onClanStorage();
  });
  socket.on('clanStorageError', ({ msg } = {}) => {
    if (typeof _marketToast === 'function') _marketToast(msg || t('genericErrorLbl'), 'err');
  });
  // ── Активность клана ────────────────────────────────────────
  socket.on('clanActivity', data => {
    _clanActivity = data || null;
    if (typeof onClanActivity === 'function') onClanActivity();
  });
  socket.on('clanStorageOk', ({ msg } = {}) => {
    if (typeof _marketToast === 'function' && msg) _marketToast(msg, 'ok');
  });
  // The unlock was charged server-side. newGold is an absolute, not a delta.
  //
  // The flush is immediate (netSaveProgressNow), not the usual debounced one,
  // and it runs before any UI call so nothing can throw ahead of it. Both
  // matter: a debounced save leaves up to two seconds in which a save composed
  // BEFORE the purchase can land and hand the gold back, and the same call is
  // what rewrites this device's localStorage backup — which the next load
  // compares against the server copy by savedAt, and would otherwise restore
  // at the pre-purchase figure.
  socket.on('clanStorageUnlocked', ({ newGold, cost } = {}) => {
    if (typeof _marketToast === 'function') _marketToast(t('clanStorageUnlockedToast'), 'ok');
  });

  // The server changed this account's gold on its own authority (a spend it
  // charged, or a correction to a save that predated one). Absolute, not a
  // delta. Flushed immediately rather than on the usual 2s debounce so the
  // figure reaches both the server and this device's localStorage backup
  // before anything else can save the old one over it.
  socket.on('goldSync', ({ gold } = {}) => {
    if (!player || !Number.isFinite(gold)) return;
    if (player.gold === gold) return;
    player.gold = gold;
    // The merchant panel prints the balance and gates its buttons on it.
    if (typeof refreshNpcPanel === 'function') refreshNpcPanel();
    if (typeof netSaveProgressNow === 'function') netSaveProgressNow();
    if (typeof updateInvUI === 'function') updateInvUI();
    if (typeof updateClanUI === 'function') updateClanUI();
  });
  // The server capped a level/XP claim to what it has actually granted this
  // session (see _allowXp, server/index.js). Without applying it the client
  // keeps the rejected figures and resends them in every later save, so each
  // one trips the same check and the correction never converges.
  // recompute() is what turns the corrected level into the stats this side
  // uses — baseAtk/baseDef/baseMaxHp all track it.
  // The authoritative level state. Sent on join and whenever the server has
  // corrected or recomputed it. The base stats travel with the level rather
  // than being re-derived here: the server owns the curve now, and two places
  // computing the same three numbers is how they come to disagree.
  socket.on('xpSync', (st = {}) => {
    if (!player || !Number.isFinite(st.lvl)) return;
    applyLevelState(st);
    // 'in', not truthy: legitimately null (no legendary weapon rune with a
    // bonusSkill roll equipped) — a truthy guard would apply a real null
    // only sometimes and silently keep a stale non-null value the rest of
    // the time. See the same split server-side, Room.js's setPlayerStats.
    // Рисуется облик (lookSkin/lookModel/lookFx, трансмог), статы и навыки —
    // от надетого (skin, wskinPassives).
    if ('wskinModel' in st || 'wskinFx' in st) _applySelfWskin('lookModel' in st ? st.lookModel : st.wskinModel, 'lookFx' in st ? st.lookFx : st.wskinFx, st.wskinPassives);
    if ('skin' in st) _applySelfSkin(st.skin, st.skinStars, st.skinBonus, 'lookSkin' in st ? st.lookSkin : st.skin);
    if ('codexRankPct' in st) {
      const _crp = Number(st.codexRankPct) || 0;
      if (_crp !== (player.codexRankPct || 0)) {
        player.codexRankPct = _crp;
        if (typeof recompute === 'function') recompute();
      }
    }
    if ('foreignSkill' in st) {
      player.foreignSkill = st.foreignSkill;
      if (typeof updateSkillsUI === 'function') updateSkillsUI();
    }
    if (player.hp > player.maxHp) player.hp = player.maxHp;
    if (typeof updateProfileUI === 'function') updateProfileUI();
  });
  // The shards are already in the inventory via the inventorySync that
  // preceded this; this only reports what arrived.
  socket.on('clanStorageClaimed', ({ items } = {}) => {
    const n = (items || []).reduce((s, i) => s + (i.qty || 0), 0);
    if (typeof _marketToast === 'function') _marketToast(tVars('clanStorageClaimedToast', { n }), 'ok');
    if (typeof updateInvUI === 'function') updateInvUI();
  });
  socket.on('clanApplySent', ({ clanId }) => {
    if (typeof onClanApplySent === 'function') onClanApplySent(clanId);
  });

  socket.on('specialQuestDone', ({ questId, reward, alreadyDone }) => {
    if (typeof onSpecialQuestDone === 'function') onSpecialQuestDone(questId, reward, alreadyDone);
  });

  socket.on('specialQuestError', ({ questId, reason }) => {
    // Re-enable the quest button so the player can retry
    if (typeof _specialQuestUnlock === 'function') _specialQuestUnlock(questId);
  });

  socket.on('adminGive', ({ gold, nexum, gram, newGold, newBonusSP }) => {
    if (!player) return;
    // Gold/nexum/gram all arrive as a total via their own sync events
    // (goldSync/gramBalanceUpdate/etc.), which already refresh their own
    // displays — this only shows the toast. The mass "give to all" admin
    // route (server/index.js's /admin/give-all) is the one caller that also
    // carries newGold/newBonusSP directly, since a bulk grant has no
    // per-account goldSync round trip to ride along on.
    let _changed = false;
    if (Number.isFinite(newGold) && player.gold !== newGold) { player.gold = newGold; _changed = true; }
    if (Number.isFinite(newBonusSP) && player.bonusSP !== newBonusSP) { player.bonusSP = newBonusSP; _changed = true; }
    if (_changed) {
      // Same refresh set goldSync uses just above; the skill-point screen
      // isn't among them because it (like goldSync's own bonusSP-adjacent
      // empowerDone handler) reads player.bonusSP fresh whenever it's opened
      // rather than needing a push.
      if (typeof refreshNpcPanel === 'function') refreshNpcPanel();
      if (typeof netSaveProgressNow === 'function') netSaveProgressNow();
      if (typeof updateInvUI === 'function') updateInvUI();
      if (typeof updateClanUI === 'function') updateClanUI();
    }
    if (typeof dmgNum === 'function' && player) dmgNum(player.x, player.y - 40, typeof t === 'function' ? t('adminGiftToast') : '🎁 Подарок от админа!', '#fd0');
  });

  // The authoritative item set. Every change to it happens server-side —
  // loot, sale, craft, enhance, box, market, VIP, admin, and equip/unequip/
  // storage moves too — and this is how the change reaches the screen. The
  // client no longer holds an item set of its own to reconcile against; it
  // renders this one.
  socket.on('inventorySync', ({ inventory, equipment, storage } = {}) => {
    if (!player) return;
    _worldDropBagFull = false;
    if (Array.isArray(inventory) && typeof _migrateInventory === 'function') {
      player.inventory = _migrateInventory(inventory);
    }
    // Only present when the server rolled an inventory <-> storage move back
    // (the stale-rev and forged-census branches of saveProgress). Applying
    // just the inventory half of that rollback is what left the local copy
    // holding the item in BOTH places — which the next save then reported as
    // a duplicate and got the whole item set rejected for. An ordinary grant
    // omits the field entirely, and this is a no-op for it.
    if (Array.isArray(storage) && typeof _migrateInventory === 'function') {
      player.storage = _migrateInventory(storage);
    }
    if (equipment && typeof equipment === 'object' && typeof _rebuildFromCatalog === 'function') {
      // Same blank-template merge restoreFromSave uses — every slot key has to
      // exist (equipItem/recompute index into them by name), and only the
      // filled ones come from the payload.
      const blank = { weapon:null, helmet:null, body:null, gloves:null, boots:null, ring:null, belt:null, pet:null, cloak:null, artifact:null, helper:null };
      const rebuilt = {};
      Object.keys(equipment).forEach(sl => { if (equipment[sl]) rebuilt[sl] = _rebuildFromCatalog(equipment[sl]); });
      player.equipment = { ...blank, ...rebuilt };
    }
    if (typeof recompute === 'function') recompute();
    if (typeof updateInvUI === 'function') updateInvUI();
    if (typeof updateDisassembleUI === 'function') updateDisassembleUI();
    // The storage NPC panel indexes straight into the arrays just replaced —
    // see refreshStorageNpc (js/npc.js). No-op when it isn't open.
    if (typeof refreshStorageNpc === 'function') refreshStorageNpc();
    // Any inventory change can turn a codex slot "ready" (a matching item
    // just arrived) or un-ready (it got sold/used/equipped away) — refresh
    // the highlight live rather than only on the next codex-specific event.
    // No-op when the panel isn't open.
    if (typeof _refreshCodexPanelIfOpen === 'function') _refreshCodexPanelIfOpen();
    // Открытая карточка руны — отдельный оверлей, до которого updateInvUI()
    // не доходит. После перебора цвета руна в базе уже другая, а на экране
    // оставался прежний текст, и «поменялось ли что-нибудь» можно было
    // узнать только закрыв и открыв карточку заново. No-op, если не открыта.
    if (typeof _refreshOpenRuneModal === 'function') _refreshOpenRuneModal();
  });

  // Merchant sale confirmed — the item is already gone via the
  // inventorySync that precedes this; only the balance is left to apply,
  // and it comes as the server's authoritative total rather than a delta.
  socket.on('itemSold', ({ gold, newGold } = {}) => {
    if (!player) return;
    if (Number.isFinite(newGold)) player.gold = newGold;
    if (gold && typeof dmgNum === 'function') {
      dmgNum(player.x, player.y - 36, '+' + gold + 'g', '#ffd23f');
    }
    if (typeof updateInvUI === 'function') updateInvUI();
  });

  // Item removal and the disassemble tab's own refresh already arrived via
  // the inventorySync that preceded this (see the handler above); the new
  // Liberty balance arrives separately via 'nexumBalanceUpdate' (pushBalances)
  // — this event only carries what to show for the disassembly that just
  // happened.
  socket.on('itemDisassembled', ({ liberty, count } = {}) => {
    if (!player) return;
    if (liberty && typeof dmgNum === 'function') {
      dmgNum(player.x, player.y - 36, '+' + liberty, '#7ee0c0');
    }
    if (count > 1 && typeof _marketToast === 'function') {
      _marketToast(tVars('disassembleDoneFmt', { n: count, liberty }), 'ok');
    }
  });

  socket.on('sellItemError', ({ msg } = {}) => {
    if (typeof _marketToast === 'function') _marketToast(msg || t('genericErrorLbl'), 'err');
  });

  // Story quest reward — items already arrived via inventorySync, this
  // carries the gold/xp/questIdx the server actually recorded.
  socket.on('questClaimed', (data) => {
    if (typeof onQuestClaimed === 'function') onQuestClaimed(data || {});
    netSaveProgress();
  });

  socket.on('questClaimError', ({ msg } = {}) => {
    if (typeof onQuestClaimError === 'function') onQuestClaimError(msg);
  });

  // The server's authoritative quest counter, pushed whenever it sees ours
  // has drifted — see onQuestSync (js/quests.js).
  socket.on('questSync', (data) => {
    if (typeof onQuestSync === 'function') onQuestSync(data || {});
  });

  // ── a portal the server refused ─────────────────────────────────────────
  // enterLocation answers a refusal on TWO channels, and until now neither had
  // a handler here. That was not "a button that does nothing": _requestEnterLocation
  // (js/game.js) raises the full-screen floor-loading overlay first, and that
  // overlay only comes down when a gameStart arrives. A refused portal sends
  // no gameStart — so the player was left staring at "Ожидание сервера..."
  // with the game behind it, permanently, and the only way out was reloading.
  //
  // 'enterLocationDenied' carries the reason as a code (the gate), and the
  // act() refusal that follows on 'locationError' carries the server's own
  // Russian text (that one also covers everything the gate does not: an
  // unknown floor key, a failed transaction). Both are handled, because
  // handling only the first leaves every other refusal stuck, and handling
  // only the second loses the reason.
  // Сезонная элитная фарм-зона 2: остаток минут на сегодня и «время вышло».
  socket.on('farm2sState', (st) => {
    window._farm2sState = st || null;
    if (typeof _eventsPanelOpen === 'function' && _eventsPanelOpen() && typeof _renderEventsBody === 'function') _renderEventsBody();
  });
  socket.on('farm2sStarted', () => { if (typeof closeEventsPanel === 'function') closeEventsPanel(); });
  socket.on('farm2sError', ({ msg } = {}) => { if (typeof _marketToast === 'function') _marketToast(msg || t('genericErrorLbl'), 'err'); });
  socket.on('farm2sTimeUp', ({ dailyMinutes } = {}) => {
    if (typeof _marketToast === 'function') _marketToast(tVars('farm2sTimeUpFmt', { n: dailyMinutes || 60 }), 'err');
  });
  // Админ: флаг и невидимка (server/handlers2/world.js, server/admin-invis.js).
  socket.on('adminState', ({ admin, invis } = {}) => {
    _adminState = { admin: !!admin, invis: !!invis };
    if (typeof drawAdminInvisButton === 'function') drawAdminInvisButton();
  });
  socket.on('enterLocationDenied', ({ reason, need, have } = {}) => {
    _locationDeniedAt = Date.now();
    _abortFloorChange(
      reason === 'closed' ? t('locationClosedToast')
      : reason === 'codex' ? tVars('lockedNeedCodex', { n: need || 150, have: have || 0 })
      // Отказ по билету называется своим именем: игроку 40-го уровня перед
      // сезонными комнатами «недостаточный уровень» — загадка, а не подсказка.
      : reason === 'ticket' ? t('locationTicketToast')
      // Сезонная элитная фарм-зона 2 — только группой.
      : reason === 'time' ? tVars('farm2sTimeUpFmt', { n: (typeof FARM2_SEASON_DAILY_MINUTES !== 'undefined' ? FARM2_SEASON_DAILY_MINUTES : 60) })
      : reason === 'group' ? t('farm2sViaEventsMsg')
      : reason === 'party' ? tVars('locationPartyToast', { n: (typeof FARM2_SEASON_PARTY_MIN !== 'undefined' ? FARM2_SEASON_PARTY_MIN : 2) })
      : t('locationLevelToast'));
  });
  socket.on('locationError', ({ msg } = {}) => {
    // The gate emits its event and then throws, so the pair arrives in the
    // same tick and is ONE refusal said twice. The overlay still has to come
    // down; only the message is suppressed.
    const dup = Date.now() - _locationDeniedAt < 1000;
    _abortFloorChange(dup ? null : (msg || t('locationDeniedToast')));
  });

  // The server refused a move as impossibly fast and is telling us where it
  // still has us (see _checkMoveBudget, server/game/Room.js). Only ever sent
  // in enforce mode. Applied rather than argued with: the server's copy is
  // what every other player, every monster and every hit test already uses, so
  // a client that ignores this is playing somewhere nobody else can see.
  // Портал к боссу (Подземелье, Трон): сервер уже поставил игрока к площади.
  socket.on('bossPortalDone', ({ x, y } = {}) => {
    if (!player || typeof _teleportTo !== 'function') return;
    _teleportTo(x, y, typeof t === 'function' ? t('bossPortalLbl') : 'К боссу');
  });

  socket.on('posCorrect', ({ x, y } = {}) => {
    if (!player || !Number.isFinite(x) || !Number.isFinite(y)) return;
    // Small corrections are walked off over ~150ms rather than applied in one
    // frame; big ones still snap. Either way the server's position is what we
    // end up at — see netApplyPosCorrection (js/game.js) for why the two cases
    // cannot be treated the same.
    const snapped = netApplyPosCorrection(x, y);
    // The camera follows the player every frame anyway, but snapping it here
    // too keeps the correction from being rendered as one frame of the world
    // sliding — and clampCamera is what stops it leaving the map bounds. Only
    // for the snap case: when the position is being eased, the camera easing
    // with it is the whole point.
    if (snapped && typeof camera !== 'undefined' && camera) {
      camera.x = player.x - W / (2 * ZOOM);
      camera.y = player.y - _visH() / 2;
      if (typeof clampCamera === 'function') clampCamera();
    }
    // The next netSendMove compares against the last position we told the
    // server; leaving that stale would make it skip the packet that confirms
    // we accepted the correction.
    _lastSentX = null;
  });

  // The server refused this save because a server-side item op was holding
  // the inventory when it arrived (_itemOpBusy, server/index.js). Nothing is
  // wrong with the blob — it just has to come again once that op finishes.
  // netSaveProgress rebuilds it from the live player and rate-limits itself to
  // one emit per 2s, so this is a re-arm rather than a resend, and a session
  // where the op somehow never clears settles into ordinary autosave traffic
  // instead of quietly persisting nothing at all.
  socket.on('saveDeferred', () => {
    if (typeof netSaveProgress === 'function') setTimeout(netSaveProgress, 1200);
  });

  // The authoritative studied levels. The client no longer writes these at all
  // — studySkill/upgradePassive/... are requests (js/ui.js) and this is the
  // answer — so it is applied verbatim rather than merged: there is no newer
  // local version left to protect, and merging would make a legitimate
  // correction (an admin edit, a rolled-back forgery) impossible to deliver.
  socket.on('progressSync', (data) => {
    if (!player || !data || typeof data !== 'object') return;
    if (data.upgrades)        player.upgrades        = { ...data.upgrades };
    // The point counters travel with the upgrades map: the panel's figure is
    // budget + bonusSP - spend with keptSP taken off both sides
    // (availableSkillPoints, shared/definitions.js), so applying one without
    // the others would show a number the server does not agree with.
    if (Number.isFinite(data.bonusSP))  player.bonusSP  = data.bonusSP;
    if (Number.isFinite(data.keptSP))   player.keptSP   = data.keptSP;
    if (Number.isFinite(data.empowers)) player.empowers = data.empowers;
    if (data.skillLevels)     player.skillLevels     = { Q:0, W:0, E:0, R:0, ...data.skillLevels };
    if (data.passiveLevels)   player.passiveLevels   = { ...data.passiveLevels };
    if (data.talents && typeof data.talents === 'object') player.talents = { ...data.talents };
    if (data.advSkillLearned) player.advSkillLearned = { Q:false, W:false, E:false, R:false, ...data.advSkillLearned };
    if (data.advSkillActive)  player.advSkillActive  = { Q:false, W:false, E:false, R:false, ...data.advSkillActive };
    if (data.advSkillLevels)  player.advSkillLevels  = { ...data.advSkillLevels };
    // foreignSkill is NOT read here — it isn't a player_skills field at all
    // (it lives on the equipped weapon's legendary rune), so it never rides
    // progressSync. See xpSync's handler below, and pushStats, server/
    // session.js, for why that event carries it instead.
    // passiveLevels feed the stat bonuses (passiveBonusTotal,
    // shared/definitions.js), so a new level has to reach the live stats and
    // not just the panel.
    if (typeof recompute === 'function') recompute();
    if (typeof updateSkillsUI === 'function') updateSkillsUI();
    if (typeof updatePassiveSkillsUI === 'function') updatePassiveSkillsUI();
    if (typeof updateTalentUI === 'function') updateTalentUI();
    if (typeof _refreshProfessionPanelIfOpen === 'function') _refreshProfessionPanelIfOpen();
    if (typeof updateInvUI === 'function') updateInvUI();
    if (typeof updateUpgradeUI === 'function') updateUpgradeUI();
    if (typeof updateProfileUI === 'function') updateProfileUI();
  });

  // The authoritative codex progress — same "applied verbatim, not merged"
  // reasoning as progressSync above: registerCodexSetItem is the only path
  // that ever changes it, so there is never a newer local version to protect.
  socket.on('codexSync', ({ codex, bonus } = {}) => {
    if (!player) return;
    if (codex && typeof codex === 'object' && !Array.isArray(codex)) player.codex = { ...codex };
    player.codexBonus = bonus && typeof bonus === 'object' ? bonus : { atk: 0, def: 0, hp: 0 };
    if (typeof recompute === 'function') recompute();
    if (typeof _refreshCodexPanelIfOpen === 'function') _refreshCodexPanelIfOpen();
    if (typeof updateInvUI === 'function') updateInvUI();
  });

  // The outcome of one upgrade attempt. The level itself arrives in the
  // progressSync above; this is only what the player sees happen.
  socket.on('upgradeRolled', ({ kind, ok, level } = {}) => {
    if (!player) return;
    if (ok) {
      if (typeof spawnBurst === 'function') spawnBurst(player.x, player.y, '#e69419', 10);
      const msg = kind === 'passive'
        ? tVars('passiveLevelUpToast', { n: level })
        : tVars('skillLevelUpToast', { n: level });
      dmgNum(player.x, player.y - 42, msg, '#e69419');
    } else {
      dmgNum(player.x, player.y - 36, t('failToast'), '#eb4e61');
    }
  });

  // A learn/upgrade request the server refused — wrong class, not studied yet,
  // books gone between the click and the packet. The client's own pre-checks
  // catch these first in normal play, so this is the case where the two copies
  // had drifted; showing it beats a button that silently does nothing.
  // A move the server refused — a full container, a class-locked item, or an
  // index that no longer points at what the client thought it did.
  // The server refused a gold spend — not enough, or the potion bag is full.
  socket.on('goldError', ({ msg } = {}) => {
    if (typeof _shopMsg === 'function') _shopMsg(msg || '');
    else if (player && msg) dmgNum(player.x, player.y - 30, msg, '#f17e8b');
  });

  // The authoritative potion bag, after a purchase or a use.
  // Бонус сезонного билета: есть ли что забрать (кнопка «Билет»), итог
  // «Забрать» и отказ (нет мест, уже получен).
  // Кнопку «Билет» (бонус билета: осколки, Liberty, зелья) убрали с экрана по
  // просьбе владельца — состояние с сервера больше не включает её.
  socket.on('seasonBonusState', () => { _seasonBonusAvail = false; });
  socket.on('seasonBonus', ({ nexum, shards, buffPotions, cpPotions } = {}) => {
    _seasonBonusAvail = false;
    const ov = document.getElementById('season-bonus-ov');
    if (ov) ov.remove();
    if (typeof _marketToast === 'function') {
      _marketToast(`Получено: +${shards} звёздных осколков, +${nexum} Liberty, по ${buffPotions} банок каждого бафа, ${cpPotions} банок ЦП`);
    }
  });
  socket.on('seasonBonusError', ({ msg } = {}) => {
    const b = document.getElementById('season-bonus-claim');
    if (b) { b.disabled = false; b.textContent = 'Забрать'; }
    if (typeof _marketToast === 'function') _marketToast(msg || t('genericErrorLbl'), 'err');
  });

  // Награда за технические работы (кнопка «Награда»): есть ли что забрать,
  // итог «Забрать» и отказ (нет мест, уже получена).
  socket.on('techBonusState', ({ available } = {}) => { _techBonusAvail = !!available; });
  socket.on('techBonus', ({ buffPotions, snowflakes, mats } = {}) => {
    _techBonusAvail = false;
    const ov = document.getElementById('tech-bonus-ov');
    if (ov) ov.remove();
    if (typeof _marketToast === 'function') {
      const parts = [];
      if (buffPotions > 0) parts.push(tVars('techBonusGotFmt', { b: buffPotions, s: snowflakes || 0 }));
      for (const [id, qty] of Object.entries(mats || {})) {
        const def = typeof _anyItemDef === 'function' ? _anyItemDef(id) : null;
        parts.push(`${(def && def.name) || id} ×${qty}`);
      }
      _marketToast(t('techBonusGotLbl') + (parts.length ? ': ' + parts.join(', ') : ''));
    }
  });
  socket.on('techBonusError', ({ msg } = {}) => {
    if (/получена/i.test(msg || '')) { _techBonusAvail = false; const ov = document.getElementById('tech-bonus-ov'); if (ov) ov.remove(); }
    const b = document.getElementById('tech-bonus-claim');
    if (b) { b.disabled = false; b.textContent = t('claimBtn'); }
    if (typeof _marketToast === 'function') _marketToast(msg || t('genericErrorLbl'), 'err');
  });

  socket.on('potionBag', ({ potionBag, bought } = {}) => {
    if (!player || !potionBag) return;
    player.potionBag = { ...potionBag };
    // The merchant panel reads the counts and the gold straight off `player`,
    // so it has to be told to redraw — the purchase is a request now and this
    // reply is the only thing that knows it landed.
    if (typeof refreshNpcPanel === 'function') refreshNpcPanel();
    if (typeof onBuyPotion === 'function') onBuyPotion();
    if (typeof updateInvUI === 'function') updateInvUI();
    // The "✓ Куплено" line the shop used to print itself, before the purchase
    // became a request and the confirmation moved to the reply.
    if (bought && typeof _shopMsgOk === 'function') {
      const def = (typeof CP_POTION !== 'undefined' && bought.id === CP_POTION.id) ? CP_POTION
        : typeof ITEM_DEF !== 'undefined' ? ITEM_DEF.find(d => d.id === bought.id) : null;
      _shopMsgOk((typeof t === 'function' ? t('npcBoughtPrefix') : '✓ Куплено: ') +
        ((def && def.name) || bought.id) + (bought.n > 1 ? ' ×' + bought.n : ''));
    }
  });

  // ── штраф за смерть: срок называет сервер ────────────────────────────────
  // Клиент ставит себе пять минут в момент смерти, чтобы значок появился без
  // задержки. Это оценка; настоящий срок пишет обработчик respawn, и он же
  // присылает его сюда. Разойтись они могут на дорогу пакета — но правым
  // должен быть тот, кто на самом деле уменьшает опыт.
  socket.on('deathPenalty', ({ until } = {}) => {
    if (!player) return;
    const left = Math.ceil((Number(until) - Date.now()) / 1000);
    (player.buffs || (player.buffs = {})).deathPenalty = left > 0 ? left : 0;
  });

  // The authoritative buff timers. The client keeps counting them down for its
  // own HUD; this is what starts one, and what a reconnect resumes from.
  socket.on('buffSync', ({ buffs } = {}) => {
    if (!player || !buffs) return;
    // The server's map is authoritative for everything the server knows about,
    // and deathPenalty is not one of those: it is set on death by the client
    // (js/game.js) and the server has never heard of the key. Replacing the
    // map wholesale therefore cleared the death penalty every time a buff
    // potion was drunk. Carried across by name rather than merged blindly, so
    // a server-side buff still wins over a stale client copy of itself.
    const _penalty = (player.buffs || {}).deathPenalty;
    player.buffs = { ...buffs };
    // Штраф за смерть у сервера называется xpPenalty, у значка на экране —
    // deathPenalty. Переименование здесь же, где и при входе (js/player.js):
    // иначе выпитое зелье стирало бы значок, хотя штраф продолжает считаться.
    const _xpLeft = Number(buffs.xpPenalty || 0);
    delete player.buffs.xpPenalty;
    if (_xpLeft > 0) player.buffs.deathPenalty = _xpLeft;
    else if (_penalty > 0 && buffs.xpPenalty === undefined) player.buffs.deathPenalty = _penalty;
    // Whatever the answer was, the question is no longer outstanding.
    if (typeof _buffClearPending === 'function') _buffClearPending();
    if (typeof recompute === 'function') recompute();
    if (player.hp > player.maxHp) player.hp = player.maxHp;
    if (typeof updateInvUI === 'function') updateInvUI();
    if (typeof spawnBurst === 'function') spawnBurst(player.x, player.y, '#f0c040', 6);
  });

  socket.on('itemError', ({ msg } = {}) => {
    if (!player || !msg) return;
    if (typeof _invMsg === 'function') _invMsg(msg);
    else dmgNum(player.x, player.y - 30, msg, '#f17e8b');
  });

  socket.on('talentLearned', ({ node, rank } = {}) => {
    if (!player || typeof node !== 'string') return;
    player.talents = { ...(player.talents || {}), [node]: rank };
    if (typeof recompute === 'function') recompute();
    if (typeof updateTalentUI === 'function') updateTalentUI();
    dmgNum(player.x, player.y - 30, t('talentLearnedToast'), '#8fe08f');
  });
  socket.on('talentResetDone', ({ refunded } = {}) => {
    if (!player) return;
    if (typeof updateTalentUI === 'function') updateTalentUI();
    dmgNum(player.x, player.y - 30, tVars('talentResetToastFmt', { n: refunded || 0 }), '#e3c56d');
  });

  socket.on('progressError', ({ msg } = {}) => {
    if (!player || !msg) return;
    dmgNum(player.x, player.y - 30, msg, '#f17e8b');
  });

  socket.on('seasonState', (st) => {
    if (!st) return;
    _seasonState = { ..._seasonState, ...st };
    // Значок билета в ленте бафов требует ДВУХ величин: _seasonTicketActive
    // (приезжал в authOk) и _seasonState.active (приезжал здесь). Пока они
    // ехали разными событиями, потеря любого из них выглядела как «сезонний
    // білет після перезаходу не відображається» — и лечилась открытием панели
    // сезона, потому что та запрашивает оба заново.
    //
    // Присваивается ТОЛЬКО когда поле действительно булево: сервер прежней
    // сборки его не шлёт, и undefined не должен гасить то, что уже сказал
    // authOk.
    if (typeof st.ticket === 'boolean') _seasonTicketActive = st.ticket;
    if (typeof onSeasonState === 'function') onSeasonState();
  });

  socket.on('seasonRatingData', (data) => {
    _seasonRating = data || { list: [], me: null };
    if (typeof onSeasonRating === 'function') onSeasonRating();
  });

  socket.on('seasonWinnersData', (data) => {
    _seasonWinners = data || { list: [] };
    if (typeof onSeasonWinners === 'function') onSeasonWinners();
  });

  socket.on('seasonPrizeClaimed', ({ gram } = {}) => {
    if (typeof _marketToast === 'function') _marketToast(tVars('seasonPrizeClaimedToast', { n: gram || 0 }), 'ok');
  });

  // Магазин сезона: вещи уже приехали inventorySync'ом, полный seasonState —
  // следом. Здесь только тост.
  socket.on('seasonShopBought', ({ offerId, cost, total } = {}) => {
    if (Number.isFinite(total)) _seasonState = { ..._seasonState, points: total };
    if (typeof _marketToast === 'function') {
      _marketToast(tVars('seasonShopBoughtToast', { name: t('seasonShop_' + offerId), n: cost || 0 }), 'ok');
    }
  });

  // Items are already gone via the inventorySync that preceded this.
  socket.on('seasonBurned', ({ burned, points, total } = {}) => {
    if (Number.isFinite(total)) _seasonState = { ..._seasonState, points: total };
    if (typeof _marketToast === 'function') {
      _marketToast(tVars('seasonBurnedToast', { n: burned || 0, p: points || 0 }), 'ok');
    }
    if (typeof updateInvUI === 'function') updateInvUI();
    if (typeof onSeasonState === 'function') onSeasonState();
  });

  // A repeatable event task paid out (3v3 / death battle / world boss).
  // Сезон 4: задание выполнено — очки уже начислены. Состояние вкладки
  // перечитываем с сервера, чтобы задание отметилось выполненным.
  socket.on('seasonTaskDone', ({ task, points, total } = {}) => {
    if (Number.isFinite(total)) _seasonState = { ..._seasonState, points: total };
    if (typeof _marketToast === 'function' && points) {
      _marketToast(tVars('seasonTaskDoneToast', { name: t('seasonTask_' + task), n: points }), 'ok');
    }
    if (typeof netSeasonSync === 'function') netSeasonSync();
  });

  socket.on('seasonEventDone', ({ points, total } = {}) => {
    if (Number.isFinite(total)) _seasonState = { ..._seasonState, points: total };
    if (typeof showEventBossBanner === 'function' && points) {
      showEventBossBanner(tVars('seasonEventDoneMsg', { n: points }), '#50af95');
    }
    if (typeof onSeasonState === 'function') onSeasonState();
  });

  // The farm-zone kill quests' claim button. `total` here is the full
  // seasonState the server already re-read (same as every other season
  // event above), so the panel's progress bar resets to whatever remained
  // after this claim without a second round trip.
  socket.on('seasonFarmClaimed', ({ points, total } = {}) => {
    if (Number.isFinite(total)) _seasonState = { ..._seasonState, points: total };
    if (typeof _marketToast === 'function' && points) {
      _marketToast(tVars('seasonEventDoneMsg', { n: points }), 'ok');
    }
    if (typeof onSeasonState === 'function') onSeasonState();
  });

  socket.on('seasonBurnError', ({ msg } = {}) => {
    if (typeof _marketToast === 'function') _marketToast(msg || t('genericErrorLbl'), 'err');
  });

  // Разбор легендарных книг — что выпало (server progression.disassembleBooks).
  socket.on('bookDisassembled', ({ disassembled, got } = {}) => {
    if (!player || !Array.isArray(got)) return;
    const list = got.map(g => `${g.name}${g.qty > 1 ? ' ×' + g.qty : ''}`).join(', ');
    if (typeof _marketToast === 'function') _marketToast(tVars('disBookDoneFmt', { n: disassembled || 1, list }), 'ok');
  });

  socket.on('itemDisassembleError', ({ msg } = {}) => {
    if (typeof _marketToast === 'function') _marketToast(msg || t('genericErrorLbl'), 'err');
  });

  // Refused band switch (below the level it needs) and anything else the
  // season panel can be told "no" about.
  // ── достижения ──────────────────────────────────────────────────────────
  socket.on('achState', (st) => { if (typeof onAchState === 'function') onAchState(st); });
  // ── помощники ───────────────────────────────────────────────────────────
  socket.on('helperCrafted', (res) => { if (typeof showHelperCrafted === 'function') showHelperCrafted(res); });
  socket.on('helperFed', (res) => { if (typeof onHelperFed === 'function') onHelperFed(res); });
  socket.on('helperError', ({ msg } = {}) => {
    if (typeof _marketToast === 'function') _marketToast(msg || t('genericErrorLbl'), 'err');
    if (typeof onHelperError === 'function') onHelperError();
  });
  // Счётчик дошёл до цели — сказать сразу. Числа и точку на кнопке
  // обновляет свежий achState: локально ничего не досчитывается. Событие
  // редкое (одно на цель за всю жизнь аккаунта), так что запрос дешёвый.
  socket.on('achReady', ({ ids } = {}) => {
    const list = (Array.isArray(ids) ? ids : []).map(achievementById).filter(Boolean);
    if (!list.length) return;
    if (typeof _marketToast === 'function') {
      _marketToast(tVars('achReadyToast', { name: list.map(_achName).join(', ') }), 'ok');
    }
    netAchSync();
  });
  socket.on('achClaimed', ({ id, granted } = {}) => {
    if (typeof showAchClaimed === 'function') showAchClaimed(id, granted);
  });
  socket.on('achError', ({ msg } = {}) => {
    if (typeof _marketToast === 'function') _marketToast(msg || t('genericErrorLbl'), 'err');
    if (typeof onAchError === 'function') onAchError();
  });

  socket.on('seasonError', ({ msg } = {}) => {
    if (typeof _marketToast === 'function') _marketToast(msg || t('genericErrorLbl'), 'err');
    // Отказ «Забрать» — вернуть кнопку, которую нажатие выключило.
    if (typeof onSeasonWinners === 'function') onSeasonWinners();
  });

  // An admin moved this account's season points by hand. The session's own
  // copy is authoritative for the panel, so it has to be told rather than left
  // showing a stale figure until the next reconnect.
  socket.on('seasonRefresh', ({ total } = {}) => {
    if (Number.isFinite(total)) _seasonState = { ..._seasonState, points: total };
    if (typeof onSeasonState === 'function') onSeasonState();
  });

  // An invited friend reached the level that pays the referrer. This arrives
  // on the REFERRER's socket, triggered by somebody else's session, so the
  // total comes with it rather than being derived from anything local.
  socket.on('seasonRefBonus', ({ points, friend, total } = {}) => {
    if (Number.isFinite(total)) _seasonState = { ..._seasonState, points: total };
    if (typeof showEventBossBanner === 'function' && points) {
      showEventBossBanner(tVars('seasonRefBonusMsg', { n: points, name: friend || '' }), '#50af95');
    }
    if (typeof Sound !== 'undefined') Sound.loot?.();
    if (typeof onSeasonState === 'function') onSeasonState();
  });

  socket.on('disconnect', () => {
    // Историю спрашиваем заново после переподключения: пока связи не было, в
    // общий чат могли написать, и клиент об этом не знает.
    _chatHistoryAsked = false;
    _authOkReceived = false;
    // A marketList request may be in flight right now (item already spliced
    // out of the local inventory optimistically, see _confirmMarketList in
    // js/ui.js). The only rollback path, marketListError, comes over this
    // same socket, so once it's dead that response is never coming — restore
    // the item locally instead of leaving it stranded forever.
    if (typeof onMarketConnectionLost === 'function') onMarketConnectionLost();
    // NOT socket = null: this is the same Socket.IO client instance that
    // will auto-reconnect (default behavior) and re-fire 'connect' on itself
    // — nulling the module-level reference here left every socket?.emit(...)
    // call across the app silently no-op-ing (or the 'connect' handler's own
    // onReady() throwing on a null socket) forever after, even once the
    // underlying transport successfully reconnected. socket.connected already
    // reads false while down and true again once back, which is exactly what
    // every call site here guards on.
    // The world used to be emptied right here — enemies, other players, the
    // Pixi pools, the party list, the chat button. That is the flash players
    // describe as the game reloading, and it fired for a half-second blip
    // exactly as hard as for a real outage: on mobile the socket drops every
    // time the app is backgrounded past engine.io's 40s of silence, so this
    // was the most-seen frame in the game.
    //
    // Deferred instead of removed. A reconnect that lands inside
    // _WORLD_WIPE_AFTER_MS cancels it and resyncs in place (see
    // _applyGameStart's _resumeSameFloor), so a short drop now shows a world
    // that pauses for a moment rather than one that disappears. A drop that
    // really is over still clears down to the same state it always did, just
    // a few seconds later, so nothing downstream sees a shape it didn't
    // before.
    _scheduleWorldWipe();
    // …and the player is told, which until now they were not. The banner is
    // scheduled on a shorter fuse than the wipe on purpose: there must never
    // again be a frame in which the world has been emptied and nothing on
    // screen says why. See _scheduleNetNotice.
    _scheduleNetNotice();
  });
}

// How long a dropped connection may keep showing its last frame before the
// world is cleared for real. Comfortably longer than a socket.io reconnect
// (its own backoff starts at ~1s) and well short of the client watchdog's own
// 8s budget, so an ordinary mobile blip is covered end to end and a genuine
// outage does not sit on a stale world.
const _WORLD_WIPE_AFTER_MS = 4000;
let _worldWipeTimer = null;

function _scheduleWorldWipe() {
  if (_worldWipeTimer) return;
  _worldWipeTimer = setTimeout(() => {
    _worldWipeTimer = null;
    if (typeof combatReset === 'function') combatReset();
    serverEnemies = [];
    serverEnemiesMap.clear();
    otherPlayers = new Map();
    if (typeof pixiClearEntityPools === 'function') pixiClearEntityPools();
    otherProjs = [];
    partyMembers = [];
    partyInvitePending = null;
    clanData = null;
    const chatBtn = document.getElementById('chat-btn');
    if (chatBtn) chatBtn.style.display = 'none';
    // _chatClose, а не только снять 'open': он ещё возвращает нижнюю
    // навигацию, которую прячет открытый чат.
    if (typeof _chatClose === 'function') _chatClose();
    else { const chatPanel = document.getElementById('chat-panel'); if (chatPanel) chatPanel.classList.remove('open'); }
    const chatPreview = document.getElementById('chat-preview');
    if (chatPreview) chatPreview.style.display = 'none';
    const teleBtn = document.getElementById('teleport-btn');
    if (teleBtn) teleBtn.style.display = 'none';
    const stkBtn = document.getElementById('sticker-btn');
    if (stkBtn) stkBtn.style.display = 'none';
    _stickerTogglePicker(false);
    _teleportCastUntil = 0;
  }, _WORLD_WIPE_AFTER_MS);
}

// The reconnect beat it: whatever gameStart is about to install replaces all
// of the above anyway, so the pending teardown would only be able to destroy
// state that is once again current.
function _cancelWorldWipe() {
  if (!_worldWipeTimer) return;
  clearTimeout(_worldWipeTimer);
  _worldWipeTimer = null;
}

// ── Party helpers ─────────────────────────────────────────
// Requests a real floor transition — replaces the old client-only
// _teleportTo trick (js/game.js) for the hub's arm pads, and for the special
// zones being split off the hub the same way (see server/game/floors.js).
// `target` is an arm key ('left'/'top'/'bottom'/'right'), a special-zone key
// ('guildWar', …), or 'hub'. The server answers
// with a fresh 'gameStart' for the new floor, same shape as first login —
// _pendingFloorChange tells _applyGameStart to treat it as a floor change
// (reposition, but don't restoreFromSave/csOnServerReady's login path).
function netEnterLocation(target) {
  if (!socket?.connected) return;
  _pendingFloorChange = true;
  socket.emit('enterLocation', { target });
}

// When the gate last spoke, so its refusal and the act() refusal that follows
// it are shown once rather than twice — see the two handlers above.
let _locationDeniedAt = 0;

// Everything a refused transition has to undo. _pendingFloorChange is this
// file's own latch (it tells _applyGameStart to treat the next gameStart as a
// floor change); csCancelFloorLoading takes down the loading overlay AND runs
// the gate callback that clears _floorChangePending in js/game.js, which is
// what lets the pad be stepped on again.
function _abortFloorChange(msg) {
  _pendingFloorChange = false;
  // Пад, с которого пришёл отказ, молчит, пока игрок не сойдёт (js/game.js).
  if (typeof padsHoldAfterRefusal === 'function') padsHoldAfterRefusal();
  if (typeof csCancelFloorLoading === 'function') csCancelFloorLoading();
  if (msg && typeof _marketToast === 'function') _marketToast(msg, 'err');
}

function netPartyInvite(targetId) {
  if (socket?.connected) socket.emit('partyInvite', { targetId });
}
function netPartyAccept(fromId) {
  if (socket?.connected) socket.emit('partyAccept', { fromId });
  partyInvitePending = null;
}
function netPartyDecline(fromId) {
  if (socket?.connected) socket.emit('partyDecline', { fromId });
  partyInvitePending = null;
}
function netPartyLeave() {
  if (socket?.connected) socket.emit('partyLeave');
  partyMembers = [];
}

// The server answers this from the database (requestPlayerProfile,
// server/handlers2/social.js) — see playerProfileResult above.
function netRequestPlayerProfile(targetId) {
  if (socket?.connected) socket.emit('requestPlayerProfile', { targetId });
}

// Tells the server whether the КАРТА panel is on screen, so it only streams
// the world-wide dot list (mapBlips) while someone is actually looking at it.
let _mapViewSent = false;
function netSetMapView(open) {
  if (!socket?.connected || open === _mapViewSent) return;
  _mapViewSent = open;
  socket.emit('mapView', { open });
  if (!open) _mapBlips = null;
}

// ── Special Quests ────────────────────────────────────────
function netCompleteSpecialQuest(questId) {
  if (socket?.connected) socket.emit('completeSpecialQuest', { questId });
}

async function fetchSpecialQuests() {
  try {
    const r = await fetch('/api/special-quests');
    if (!r.ok) return [];
    const { quests } = await r.json();
    return quests || [];
  } catch { return []; }
}

// ── Clan helpers ──────────────────────────────────────────────
function netClanCreate(name, icon) {
  if (socket?.connected) socket.emit('clanCreate', { name, icon });
}
function netClanApply(clanId) {
  if (socket?.connected) socket.emit('clanApply', { clanId });
}
function netClanApprove(telegramId) {
  if (socket?.connected) socket.emit('clanApprove', { telegramId });
}
function netClanDecline(telegramId) {
  if (socket?.connected) socket.emit('clanDecline', { telegramId });
}
function netClanKick(telegramId) {
  if (socket?.connected) socket.emit('clanKick', { telegramId });
}
function netClanTransferLeader(telegramId) {
  if (socket?.connected) socket.emit('clanTransferLeader', { telegramId });
}
function netClanSetDescription(description) {
  if (socket?.connected) socket.emit('clanSetDescription', { description });
}
function netClanLeave() {
  if (socket?.connected) socket.emit('clanLeave');
  clanData = null;
  updateClanUI();
}
function netClanDisband() {
  if (socket?.connected) socket.emit('clanDisband');
  clanData = null;
  updateClanUI();
}
function netClanSearch(query) {
  if (socket?.connected) socket.emit('clanSearch', { query: (query || '').slice(0, 20) });
}
// Pull fresh clan state (XP bar, member list, applications) when the panel is
// opened. The server used to push this on every monster kill to keep it live,
// which cost a clan read and a full packet per kill, server-wide.
function netClanRequest() {
  if (socket?.connected && clanData) socket.emit('clanRequest');
}

// ── Хранилище клана ───────────────────────────────────────────
function netClanStorageSync() {
  if (socket?.connected && clanData) socket.emit('clanStorageSync');
}
function netClanStorageGive(telegramId, id, qty) {
  if (socket?.connected) socket.emit('clanStorageGive', { telegramId, id, qty });
}
function netGuildBossSync()   { if (socket?.connected) socket.emit('guildBossSync'); }
function netGuildBossSummon(level) { if (socket?.connected) socket.emit('guildBossSummon', { level }); }
function netGuildBossEnter()  { if (socket?.connected) socket.emit('guildBossEnter'); }
function netGuildBossLeave()  { if (socket?.connected) socket.emit('guildBossLeave'); }
function netClanDonate(kind) {
  if (socket?.connected) socket.emit('clanDonate', { kind });
}
function netClanTreasuryGive(telegramId, amount) {
  if (socket?.connected) socket.emit('clanTreasuryGive', { telegramId, amount });
}
function netClanStorageCancel(telegramId, id) {
  if (socket?.connected) socket.emit('clanStorageCancel', { telegramId, id });
}
function netClanStorageClaim() {
  if (socket?.connected) socket.emit('clanStorageClaim');
}
function netClanStorageUnlock() {
  if (socket?.connected) socket.emit('clanStorageUnlock');
}

// ── Активность клана ─────────────────────────────────────────
function netClanActivitySync() {
  if (socket?.connected && clanData) socket.emit('clanActivitySync');
}

// ── Auth ──────────────────────────────────────────────────────
// ── ориентир конца техработ ──────────────────────────────────────────────────
// Сервер присылает until (когда работы примерно закончатся, задаёт админ) и
// now — свои часы, чтобы пересчитать срок на часы устройства. Обновляется раз
// в 30 секунд, пока заставка на экране.
let _maintEtaAt = 0, _maintEtaTimer = null;
function _maintFmtDur(ms) {
  const m = Math.max(1, Math.round(ms / 60000));
  const h = Math.floor(m / 60), mm = m % 60;
  return h ? `${h}${t('psH')}${mm ? ` ${mm}${t('psM')}` : ''}` : `${mm}${t('psM')}`;
}
function _maintEtaPaint() {
  const el = document.getElementById('maint-eta');
  const ms = document.getElementById('maint-screen');
  if (!el) return;
  const box = document.getElementById('maint-info');
  if (box) box.classList.toggle('has-eta', !!_maintEtaAt);
  if (!_maintEtaAt || !ms || ms.style.display === 'none') {
    el.innerHTML = '';
    if (_maintEtaTimer) { clearInterval(_maintEtaTimer); _maintEtaTimer = null; }
    return;
  }
  const left = _maintEtaAt - Date.now();
  if (left <= 60000) { el.innerHTML = t('maintEtaSoon'); return; }
  const hm = new Date(_maintEtaAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  el.innerHTML = tVars('maintEtaUntil', { time: `<b>${hm}</b>` })
    + `<small>${tVars('maintEtaLeft', { dur: _maintFmtDur(left) })}</small>`;
}
function _maintEtaSet(until, now) {
  const u = Number(until) || 0;
  const skew = Number(now) ? Number(now) - Date.now() : 0;
  _maintEtaAt = u ? u - skew : 0;
  _maintEtaPaint();
  if (_maintEtaAt && !_maintEtaTimer) _maintEtaTimer = setInterval(_maintEtaPaint, 30000);
}

function showAuthError(msg, code, extra) {
  const el = document.getElementById('auth-error');
  if (el) el.textContent = msg;
  // The chat link only makes sense while the game itself is the thing
  // refusing — maintenance. Every other authError/kicked reason (banned,
  // logged in elsewhere) has its own resolution and shouldn't point players
  // at a chat that can't help with it.
  const link = document.getElementById('auth-chat-link');
  if (link) link.style.display = code === 'maintenance' ? '' : 'none';
  // Техработы — своя заставка «Идёт обновление» с кнопкой в чат поверх всего.
  const ms = document.getElementById('maint-screen');
  if (ms) {
    if (code === 'maintenance') {
      const img = document.getElementById('maint-img');
      if (img && !img.getAttribute('src')) img.src = '/images/loading-liberty-s6.jpg';
      ms.style.display = 'flex';
      _maintEtaSet(extra && extra.until, extra && extra.now);
    } else if (code) {
      // Другая названная причина отказа (бан, вход с другого устройства) —
      // заставка не про неё. «Нет соединения» без кода её не снимает: во
      // время обновления сервер перезапускается, и это ожидаемо.
      ms.style.display = 'none';
    }
  }
}

// ── what the write-access gate tells the server ─────────────────────────────
// One event, three states of one question — see the handler in server/app.js.
// Neither of these blocks anything: an emit into a dropped socket is lost
// silently, and the gate carries on regardless. Losing the report costs a log
// row and a tally; making the door depend on the network would cost the player
// the game.
function netWriteAccessShown() {
  if (socket?.connected) socket.emit('writeAccess', { shown: true });
}
// The grant is what the server has to REMEMBER (migration 013): Telegram bakes
// allows_write_to_pm into initData at launch and does not revise it mid-session,
// so without this line the next launch asks the same player again. The refusal
// is sent for the opposite reason — nothing else would ever record it, and
// "how many people does this door turn away" is the number that decides
// whether the door stays.
function netWriteAccess(granted) {
  if (socket?.connected) socket.emit('writeAccess', { granted: !!granted });
}



// See the button's comment in index.html: only the Android app (detected by
// its WebView user-agent token) ever needs a way to log out of the Telegram
// account the Login Widget auto-authenticated, so the button stays hidden
// for the real Mini App. Clearing cookies is done natively (see
// android/.../MainActivity.kt AndroidBridge) because the widget's session
// lives in a cross-origin oauth.telegram.org cookie this page cannot touch
// with document.cookie.
async function _switchTelegramAccount() {
  if (!await gameConfirm('Выйти из текущего аккаунта Telegram и войти под другим?')) return;
  if (window.AndroidLiberty?.switchAccount) {
    window.AndroidLiberty.switchAccount();
  } else {
    location.reload();
  }
}

function _initTelegramWidget() {
  const twa = window.Telegram?.WebApp;

  if (twa && twa.initData) {
    // Full Telegram Mini App setup
    // THE ONLY PLACE this is set. The write-access gate keys off it, and the
    // two paths below — the dev stand-in, which fabricates initData onto an
    // object with no requestWriteAccess, and the Android wrapper, which has no
    // WebApp at all — must never reach a prompt they cannot answer. See
    // _waShouldGate.
    _waIsMiniApp = true;
    twa.ready();
    twa.expand();
    twa.disableVerticalSwipes?.();
    twa.setHeaderColor?.('#000000');
    twa.setBackgroundColor?.('#000000');
    twa.lockOrientation?.();

    const photoUrl = twa.initDataUnsafe?.user?.photo_url;
    if (photoUrl && typeof setTelegramAvatar === 'function') setTelegramAvatar(photoUrl);

    netConnect(() => socket.emit('loginTelegramWebApp', { initData: twa.initData }));
    return;
  }

  // Local dev (dev/local.js): opened in a desktop browser against the local
  // server, so there is no Telegram and no initData. That server — and only
  // that server, it's behind DEV_LOCAL — will sign one for the account named
  // in ?dev=<name>, which then logs in through the same path as above. On any
  // other host the route doesn't exist and this falls through to the splash.
  if (['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
    fetch('/dev/init-data' + location.search)
      .then(r => r.ok ? r.json() : Promise.reject())
      .then(({ initData, user }) => {
        // Stand-in for the SDK object: initData for the login, initDataUnsafe
        // because the per-account localStorage save backup is keyed off the
        // user id (see _tgUserId), so two dev accounts don't share one.
        window.Telegram = { ...window.Telegram, WebApp: { initData, initDataUnsafe: { user } } };
        netConnect(() => socket.emit('loginTelegramWebApp', { initData }));
      })
      .catch(() => _showTelegramOnlySplash());
    return;
  }

  // Standalone Android wrapper (see android/ — its WebView appends this UA
  // token): no Telegram WebApp context to read initData from, so it logs in
  // through Telegram's own Login Widget instead. The server verifies that
  // with a separate HMAC scheme (verifyTelegramAuth / socket event
  // 'loginTelegram'), distinct from the Mini App one used above.
  if (/LibertyAndroidApp/.test(navigator.userAgent)) {
    _showTelegramLoginWidget();
    return;
  }

  _showTelegramOnlySplash();
}

// Renders the Telegram Login Widget button on the splash screen and wires
// its callback to the 'loginTelegram' path (see _initTelegramWidget above).
function _showTelegramLoginWidget() {
  const loginScreen = document.getElementById('login-screen');
  if (!loginScreen) return;
  fetch('/tg-botname')
    .then(r => r.json())
    .then(({ username }) => {
      if (!username) return _showTelegramOnlySplash();
      const splashContent = loginScreen.querySelector('.splash-content');
      if (!splashContent) return;
      const dots = document.getElementById('splash-dots');
      if (dots) dots.style.display = 'none';
      window.onTelegramAuth = (user) => {
        // Фото для карточки аккаунта в профиле (_renderAccountCard, js/ui.js).
        if (user && /^https:\/\//.test(user.photo_url || '')) window._tgPhotoUrl = user.photo_url;
        netConnect(() => socket.emit('loginTelegram', user));
      };
      const box = document.createElement('div');
      box.id = 'tg-login-widget';
      box.style.marginTop = '28px';
      splashContent.appendChild(box);
      const script = document.createElement('script');
      script.async = true;
      script.src = 'https://telegram.org/js/telegram-widget.js?22';
      script.setAttribute('data-telegram-login', username);
      script.setAttribute('data-size', 'large');
      script.setAttribute('data-radius', '12');
      script.setAttribute('data-onauth', 'onTelegramAuth(user)');
      script.setAttribute('data-request-access', 'write');
      box.appendChild(script);
    })
    .catch(() => _showTelegramOnlySplash());
}

// The "Доступно только в Telegram" screen shown when the game is opened
// anywhere other than inside the Mini App.
function _showTelegramOnlySplash() {
  const loginScreen = document.getElementById('login-screen');
  if (!loginScreen) return;
  fetch('/tg-botname')
    .then(r => r.json())
    .then(({ username }) => {
      const link = username ? `https://t.me/${username}` : 'https://t.me';
      const splashContent = loginScreen.querySelector('.splash-content');
      if (splashContent) {
        splashContent.innerHTML = `
          <!-- Логотип LIBERTY нарисован на самой заставке — эмблема и надпись
               поверх него закрывали его. -->
          <div style="font-size:14px;font-weight:700;color:#dce6ff;line-height:1.6;text-align:center;text-shadow:0 2px 8px rgba(0,0,0,.9);">Доступно только в Telegram</div>
          <a href="${link}" style="margin-top:20px;display:inline-flex;align-items:center;gap:9px;background:#229ED9;color:#fff;padding:13px 26px;border-radius:14px;font-size:15px;font-weight:600;text-decoration:none;pointer-events:auto;">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M12 0C5.373 0 0 5.373 0 12s5.373 12 12 12 12-5.373 12-12S18.627 0 12 0zm5.894 8.221-1.97 9.28c-.145.658-.537.818-1.084.508l-3-2.21-1.447 1.394c-.16.16-.295.295-.605.295l.213-3.053 5.56-5.023c.242-.213-.054-.333-.373-.12L7.737 13.33l-2.963-.924c-.643-.204-.657-.643.136-.953l11.57-4.461c.537-.194 1.006.131.834.949z"/></svg>
            Открыть в Telegram
          </a>
        `;
      }
    })
    .catch(() => { /* keep the splash as-is */ });
}

// ── "разреши боту писать тебе" ──────────────────────────────────────────────
// The owner's rule: a player who will not let the bot DM them does not get in.
// This is that door, and it sits between authOk and the character select —
// before a character exists, because refusing means there is no point creating
// one, and after authOk because the SERVER's remembered answer is what stops
// this being asked on every single launch (see below).
//
// ── who is NEVER shown this ────────────────────────────────────────────────
// Three login paths reach loginTelegramWebApp/loginTelegram (see
// _initTelegramWidget above) and only ONE of them can even ask the question:
//
//   the real Mini App        window.Telegram.WebApp with real initData. The
//                            only path where requestWriteAccess exists and
//                            means anything. _waIsMiniApp is set THERE and
//                            nowhere else.
//   the local dev stand-in   fabricates initData and a fake WebApp object with
//                            no requestWriteAccess on it
//   no WebApp at all         a desktop browser, or the Android wrapper in
//                            android/ logging in through the Login Widget
//
// And within the Mini App, a client too old to carry requestWriteAccess is let
// straight through as well. Every one of those is a "no gate" answer, and they
// are separate checks rather than one clever condition because each is a
// different way to be locked out of your own game and none of them may be lost
// to a refactor. A gate that guesses wrong here does not degrade — it turns
// the game off for whoever it guessed wrong about.
let _waIsMiniApp = false;
// The gate's own DOM, while it is up. Also the re-entry guard: socket.io
// reconnects routinely mid-launch (the WebView drops the transport when the
// app is backgrounded) and every reconnect produces a second authOk. Without
// this a reconnect while the player is reading the gate would rebuild it
// underneath them and throw away the tap they were in the middle of.
let _waGateEl = null;
// A grant already given THIS session. authOk's reconnect guard only short
// -circuits once a character is live, and at gate time there is none — so
// without this a reconnect between "Allow" and the character select would ask
// the same player the same question again, seconds apart. A refusal is
// deliberately NOT remembered: they are still outside, and asking again is the
// only way back in.
let _waGranted = false;

function _waTwa() {
  try { return window.Telegram?.WebApp || null; } catch (_) { return null; }
}
// Telegram's own answer, frozen into initData at launch. True here means the
// account already allows DMs and there is nothing to ask.
function _waAllowsWriteToPm() {
  try { return _waTwa()?.initDataUnsafe?.user?.allows_write_to_pm === true; }
  catch (_) { return false; }
}
// Whether this Telegram client can ask at all. Added in Bot API 6.9; anything
// older has no such method, and a gate it cannot answer is a locked door.
function _waCanAsk() {
  try { return typeof _waTwa()?.requestWriteAccess === 'function'; }
  catch (_) { return false; }
}

// Some Telegram clients accept requestWriteAccess and never invoke the
// callback — no error, no rejection, nothing. A promise wrapped around it
// would then never settle, and the gate would sit on screen with a disabled
// button for the rest of the session: the black-screen failure this app has
// shipped twice already, wearing a different hat. So the promise ALWAYS
// settles, and a silence past this point counts as "no".
const WA_TIMEOUT_MS = 30000;

function _waRequest() {
  const twa = _waTwa();
  const fn = twa && twa.requestWriteAccess;
  if (!twa || typeof fn !== 'function') return Promise.resolve(false);
  return new Promise(resolve => {
    let done = false;
    const finish = granted => { if (done) return; done = true; resolve(!!granted); };
    try {
      fn.call(twa, granted => finish(granted));
    } catch (_) {
      return finish(false);
    }
    setTimeout(() => finish(false), WA_TIMEOUT_MS);
  });
}

// The whole decision, in one readable place rather than spread through the
// authOk handler. `canMessage` is what the SERVER remembers (migration 013);
// allows_write_to_pm is what THIS launch's initData claims. Either one saying
// yes is enough — the server's answer covers the launch right after a grant,
// when Telegram has not refreshed the payload yet.
function _waShouldGate(canMessage) {
  if (!_waIsMiniApp) return false;       // not the Mini App — nothing to ask with
  if (_waGranted) return false;          // already said yes on this connection
  if (canMessage === true) return false; // the server remembers a grant
  if (_waAllowsWriteToPm()) return false;// Telegram says this launch already may
  return _waCanAsk();                    // too old to ask ⇒ straight in
}

function _waGateIfNeeded(canMessage, onPass) {
  if (!_waShouldGate(canMessage)) return onPass();
  if (_waGateEl) return;                 // already up; its own onPass will run
  _waShowGate(onPass);
}

function _waCloseGate() {
  if (_waGateEl && _waGateEl.parentNode) _waGateEl.parentNode.removeChild(_waGateEl);
  _waGateEl = null;
}

// Built here rather than in index.html because every other full-screen
// splash-state in this file is (see _showTelegramOnlySplash above), and because
// a node that only exists while the gate is up cannot be left behind by a code
// path that forgot to hide it. Nothing interpolated below comes from a player
// or from the server — every string is t(), out of the bundle — so there is no
// escaping question here (dev/xss-check.js).
function _waShowGate(onPass) {
  const T = k => (typeof t === 'function' ? t(k) : k);
  const el = document.createElement('div');
  el.id = 'write-access-gate';
  // position:fixed, so this does not depend on an ancestor being positioned,
  // and above #char-select (100) and #login-screen (200) — the splash spends
  // 420ms fading out underneath it.
  el.style.cssText = 'position:fixed;inset:0;z-index:210;display:flex;padding:28px;'
    + 'background:radial-gradient(ellipse at 50% 20%,#241b0c 0%,#100c04 100%);'
    + 'color:#d1ccc5;text-align:center;overflow-y:auto;';
  // margin:auto on the child, not align/justify-center on the parent. Centring
  // a flex container that also scrolls pins the overflow to the TOP, out of
  // reach — on a short screen the title and the sub-line would be above the
  // scroll origin and simply gone, which on this particular screen means a
  // player staring at a button with no idea what it agrees to.
  el.innerHTML = `
    <div style="margin:auto;display:flex;flex-direction:column;align-items:center;max-width:360px;width:100%;">
      <div style="font-size:64px;line-height:1;margin-bottom:18px;">🤖</div>
      <div id="wa-title" style="font-size:21px;font-weight:700;color:#fff;line-height:1.25;"></div>
      <div id="wa-body" style="margin-top:12px;font-size:14px;line-height:1.5;color:#a89f92;"></div>
      <div style="margin-top:22px;width:100%;background:rgba(255,255,255,.05);border-radius:14px;padding:14px 16px;text-align:left;">
        <div id="wa-reason" style="font-size:13px;line-height:1.45;color:#d1ccc5;"></div>
        <div id="wa-only" style="margin-top:10px;font-size:12px;line-height:1.45;color:#8b8378;"></div>
      </div>
      <div id="wa-err" style="margin-top:14px;font-size:12.5px;line-height:1.4;color:#ee6676;min-height:16px;"></div>
      <button id="wa-btn" style="margin-top:18px;width:100%;padding:15px 20px;border:0;border-radius:14px;
        background:#7c3aed;color:#fff;font-size:15px;font-weight:600;cursor:pointer;"></button>
    </div>`;
  (document.getElementById('app') || document.body).appendChild(el);
  _waGateEl = el;

  el.querySelector('#wa-title').textContent = T('waGateTitle');
  el.querySelector('#wa-body').textContent = T('waGateBody');
  el.querySelector('#wa-reason').textContent = '💎 ' + T('waGateReason');
  el.querySelector('#wa-only').textContent = T('waGateOnly');
  const btn = el.querySelector('#wa-btn');
  const err = el.querySelector('#wa-err');
  btn.textContent = T('waGateAllow');

  // Counted server-side, and it is the number that says how many people this
  // door is turning away rather than only how many refused out loud: somebody
  // who closes the app on this screen answers nothing at all. See _waGate in
  // server/app.js.
  netWriteAccessShown();

  let busy = false;
  btn.onclick = async () => {
    if (busy) return;
    busy = true;
    btn.disabled = true;
    btn.style.opacity = '0.6';
    // Not a spinner over a dead button: the label says what is being waited
    // for, because the honest worst case here is thirty seconds of a Telegram
    // client that never calls back.
    btn.textContent = T('waGateWaiting');
    err.textContent = '';

    let granted;
    try {
      granted = await _waRequest();
    } catch (_) {
      granted = false;
    }

    busy = false;
    btn.disabled = false;
    btn.style.opacity = '1';

    netWriteAccess(granted);

    if (granted) {
      _waGranted = true;
      _waShowThanks(el, onPass);
      return;
    }
    // A refusal leaves a screen with a WORKING BUTTON, not a dead end. This is
    // the whole difference between a gate and the "Ожидание сервера..." screen
    // that had to be fixed hours ago: the player can always try again, and the
    // only way out of the game is closing it themselves.
    err.textContent = T('waGateRefused');
    btn.textContent = T('waGateRetry');
  };
}

function _waShowThanks(el, onPass) {
  const T = k => (typeof t === 'function' ? t(k) : k);
  el.innerHTML = `
    <div style="margin:auto;display:flex;flex-direction:column;align-items:center;max-width:360px;width:100%;">
      <div style="font-size:64px;line-height:1;margin-bottom:18px;">✅</div>
      <div id="wa-title" style="font-size:22px;font-weight:700;color:#fff;"></div>
      <div id="wa-body" style="margin-top:12px;font-size:14px;line-height:1.5;color:#a89f92;"></div>
      <button id="wa-btn" style="margin-top:26px;width:100%;padding:15px 20px;border:0;border-radius:14px;
        background:#7c3aed;color:#fff;font-size:15px;font-weight:600;cursor:pointer;"></button>
    </div>`;
  el.querySelector('#wa-title').textContent = T('waGateThanks');
  el.querySelector('#wa-body').textContent = T('waGateThanksBody');
  const go = el.querySelector('#wa-btn');
  go.textContent = T('waGateEnter');
  go.onclick = () => { _waCloseGate(); onPass(); };
}

function _showCharSelect(savedData) {
  // ── the server's answer first, and it is the only one that travels ───────
  // savedData.type is char_class, projected in savedView (server/session.js).
  // The localStorage fallback stays BELOW it and stays narrow: it is
  // per-device, so leaning on it is what made "the same account asks me to
  // choose a character on the PC" — the phone that created the character had
  // the class cached and the desktop had nothing. It is still worth keeping
  // for the fast refresh it was added for, but it can no longer be the only
  // source, because a device that has never seen this account has no cache to
  // be right.
  const remembered = savedData?.type || (() => {
    try { return localStorage.getItem(_lastCharTypeKey()); } catch (_) { return null; }
  })();
  // A class that no longer exists must not be auto-resumed. Retired classes
  // are still in the data (csShow, js/charselect.js, falls back to 'lev' for
  // exactly that reason) and selectChar → makePlayer → CHAR_DEF[type] has
  // nothing to fall back to — it would be a black screen instead of a roster.
  // Cheap to check, and the wrong side of it is the game not starting at all.
  const type = (remembered && typeof CHAR_DEF !== 'undefined' && CHAR_DEF[remembered])
    ? remembered : null;
  if (type) {
    const el = document.getElementById('char-select');
    if (el) {
      el.style.display = 'flex';
      Array.from(el.children).forEach(child => {
        if (child.id !== 'cs-loading') child.style.display = 'none';
      });
    }
    selectChar(type);
  } else {
    // Язык к этому моменту уже спрошен — _firstLangThen в обработчике authOk,
    // до экрана разрешения.
    csShow(savedData);
  }
}

// ── выбор языка при первом входе ────────────────────────────────────────────
// Спрашиваем у каждого, у кого ещё нет героя, — до экрана разрешения и до
// выбора класса, чтобы всё дальнейшее новичок читал уже на своём языке.
//
// Раньше спрашивали только на устройстве, где localStorage 'lang' пуст, — и
// только после экрана разрешения. Любой, кто хоть раз открывал игру на этом
// телефоне (другой аккаунт, старый заход), язык не выбирал вовсе и начинал на
// русском. savedData.lang ответить не может: колонка по умолчанию 'ru'
// (001_core.sql) у всех, выбирал он её или нет. Поэтому помним «уже
// спросили» отдельно для каждого аккаунта: закрыл игру на выборе героя —
// второй раз не спросим.
//
// У кого герой есть, язык приходит с аккаунта (restoreFromSave) — не спрашиваем.
function _langAskedKey() {
  const id = _tgUserId();
  return id ? `langAsked_${id}` : 'langAsked';
}
function _needsFirstLang(savedData) {
  if (savedData && savedData.type) return false;
  try {
    if (!localStorage.getItem('lang')) return true;
    return !localStorage.getItem(_langAskedKey());
  } catch (_) { return false; }
}
function _firstLangThen(savedData, next) {
  if (!_needsFirstLang(savedData) || typeof _showFirstLangPicker !== 'function') return next();
  _showFirstLangPicker(() => {
    try { localStorage.setItem(_langAskedKey(), '1'); } catch (_) {}
    next();
  });
}


function _buildSaveStats() {
  if (!player) return null;
  return {
    type: player.type,
    floor: dungeonLvl || 1,
    hp: player.hp, maxHp: player.maxHp,
    kills: player.kills,
    hudPotion: player.hudPotion || 'pt1',
    autoHpPct: player.autoHpPct != null ? player.autoHpPct : 0,
    autoBuffTypes: player.autoBuffTypes || {},
    autoSkillsOn: player.autoSkillsOn !== false,
    autoSkillOff: player.autoSkillOff || {},
    ...(player.autoRadius != null ? { autoRadius: player.autoRadius } : {}),
    lang: (typeof currentLang !== 'undefined' && currentLang) || 'ru',
    savedAt: Date.now(),
  };
}

// No local save backup any more — a hand-edited localStorage blob had no way
// to be told apart from a real one once _pickFreshestSave decided it was
// "newer" and the gameStart restore pushed it straight back to the server as
// the new saveProgress. The server's own anti-forgery checks (item census,
// gold growth cap — see server/index.js) are what actually have to hold the
// line regardless of what a client claims, so this was pure client-side
// upside (recovering the last couple of unsaved seconds on an unclean tab
// close) bought at the cost of trusting arbitrary local storage content.
// Keyed per Telegram user id so a shared device never mixes accounts up.
function _tgUserId() {
  try { return String(window.Telegram?.WebApp?.initDataUnsafe?.user?.id || ''); }
  catch (_) { return ''; }
}
// '_lastCharType' used to be one flat key shared by every Telegram account
// that ever opened the game on a given device/browser. An account with a DB
// record but no savedData.type yet (e.g. they connected once and closed the
// app mid char-select, so isNewAccount is false on their next login and the
// localStorage-remembered-class clear in the authOk handler never fires for
// them) fell through _showCharSelect's fallback and inherited whatever class
// the PREVIOUS account on that device had picked — auto-creating that same
// character without ever showing them the selection screen.
function _lastCharTypeKey() {
  const id = _tgUserId();
  return id ? `_lastCharType_${id}` : '_lastCharType';
}
// Whether a save/restore blob has no real progress behind it. Used to tell
// "this character legitimately has nothing yet" apart from "this session
// failed to load real data" (_sessionHasRealData below) and to stop
// _emitSaveProgress from persisting a blank state over an existing account's
// real one.
// NB: counts only FILLED equipment slots, not keys. The client's live
// player.equipment always carries all EQ_SLOTS keys with null values (see
// makePlayer in js/player.js), so a plain Object.keys().length — which is
// what the server's copy of this check can safely use, since
// _sanitizeSavedStats drops the nulls before it ever sees the object —
// reads EQ_SLOTS.length here even for a brand-new blank character and would
// silently never fire.
function _looksBlankSave(s) {
  if (!s) return true;
  const equipped = Object.values(s.equipment || {}).filter(Boolean).length;
  return (s.lvl || 1) <= 1 && (s.gold || 0) === 0 &&
    (s.inventory || []).length === 0 && equipped === 0;
}

// ── what still needs saving, and what does not ──────────────────────────────
// This used to serialise the whole player — inventory, equipment, level, gold
// — into a `saveProgress` blob every two seconds and on every kill. The server
// stopped listening to that event during the PostgreSQL rewrite, deliberately
// and correctly: the database owns all of it now, and a client that can post
// its own gold is a client that can post any gold. `statsUpdate` went the same
// way for the same reason (`socket.emit('statsUpdate', { atk: 1e6 })`).
//
// The client never stopped SENDING them. Every two seconds, mid-combat, on the
// phone, it walked the inventory, built the object and pushed it down a socket
// to a server that dropped it on the floor — which is exactly the frame-spike
// cost its own comment below was written about.
//
// One thing in that blob genuinely did need to reach the database: the
// SETTINGS. Auto-potion threshold, auto-skills, which potion is on the HUD,
// auto-buff types, language. The server has had a complete `savePrefs` handler
// the whole time — validated field by field, guarded against prototype
// pollution — and nothing has ever called it. So those six settings have been
// read at login and never written: every one of them reset on every reload,
// and nobody could see why.
//
// So this path now sends the settings, and only when they have actually
// changed. Every existing caller — a settings toggle, a floor change, page
// unload, going to background — keeps working and costs a comparison instead
// of a serialised inventory.
function _buildPrefs() {
  if (!player) return null;
  return {
    lang: (typeof currentLang !== 'undefined' && currentLang) || 'ru',
    hudPotion: player.hudPotion || 'pt1',
    autoHpPct: player.autoHpPct != null ? player.autoHpPct : 0,
    autoSkillsOn: player.autoSkillsOn !== false,
    autoSkillOff: player.autoSkillOff || {},
    ...(player.autoRadius != null ? { autoRadius: player.autoRadius } : {}),
    autoBuffTypes: player.autoBuffTypes || {},
  };
}

let _lastPrefsSent = null;
function _emitSaveProgress() {
  if (!player || state !== 'playing') return;
  if (!socket?.connected) return;
  const prefs = _buildPrefs();
  if (!prefs) return;
  // Unchanged settings are not worth a round trip. netSaveProgress is called
  // from combat, so without this the debounce would still fire every two
  // seconds for the whole session.
  const sig = JSON.stringify(prefs);
  if (sig === _lastPrefsSent) return;
  _lastPrefsSent = sig;
  socket.emit('savePrefs', { prefs });
}

// ── the settings write that failed ──────────────────────────────────────────
// savePrefs refuses on 'prefsError' and nobody was listening, which put the
// player back in exactly the bug savePrefs was written to fix: language,
// auto-potion threshold and auto-skill toggles silently not surviving a
// reload, with no way to tell a failed write from a setting that never took.
//
// Throttled hard, and both halves of the throttle matter. The report is once a
// minute because netSaveProgress is driven from combat on a 2s debounce, so an
// endpoint that is failing for real would otherwise put a toast on screen every
// two seconds. Clearing _lastPrefsSent is the retry — it is stamped BEFORE the
// emit, so without this a refused save is never sent again and the setting is
// lost until something else about it changes — and it is inside the same
// throttle so the retry is once a minute too, not once every debounce.
let _prefsErrAt = 0;
function _initPrefsErrorHandler(s) {
  s.on('prefsError', ({ msg } = {}) => {
    const now = Date.now();
    if (now - _prefsErrAt < 60000) return;
    _prefsErrAt = now;
    _lastPrefsSent = null;
    if (typeof _marketToast === 'function') _marketToast(msg || t('prefsErrorToast'), 'err');
  });
}

// Debounced — coalesce into at most one emit per 2s (trailing edge);
// netSaveProgressNow() flushes immediately for floor changes and page unload.
let _saveTimer = null, _lastSaveMs = 0;
function netSaveProgress() {
  if (!player || state !== 'playing') return;
  const now = Date.now();
  if (now - _lastSaveMs >= 2000) { _lastSaveMs = now; _emitSaveProgress(); return; }
  if (_saveTimer) return;
  _saveTimer = setTimeout(() => {
    _saveTimer = null;
    _lastSaveMs = Date.now();
    _emitSaveProgress();
  }, 2000 - (now - _lastSaveMs));
}

function netSaveProgressNow() {
  if (_saveTimer) { clearTimeout(_saveTimer); _saveTimer = null; }
  _lastSaveMs = Date.now();
  _emitSaveProgress();
}

// Клиент сообщает ТОЛЬКО клавишу. Сколько это лечит — считает сервер по общей
// таблице (skillSelfHealOf, shared/definitions.js) из класса, изученного
// уровня и признака продвинутой версии, то есть из того, что уже лежит в базе.
//
// Прежняя форма отправляла сумму. Сервер её, положим, не читал — но ровно так
// же выглядел 'statsUpdate', который из этого протокола уже убирали.
// Каст из «чужого» слота (руна X, скин Y) идёт через диспетчер класса,
// который зовёт net* с голой клавишей Q/W/E/R — сервер же ждёт клавишу
// слота, иначе посчитал бы навык по собственному Q/W/E/R игрока.
// _cooldownKeyFor (js/player.js) знает, идёт ли сейчас такой каст.
function _wireSkillKey(key) {
  return (typeof _cooldownKeyFor === 'function') ? _cooldownKeyFor(key) : key;
}
function netSkillHeal(key) {
  if (!socket?.connected) return;
  key = _wireSkillKey(key);
  socket.emit('skillHeal', { key: String(key || '') });
}

// То же и по той же причине: порог между принятыми ударами сервер считает от
// скорости атаки игрока, а навычное ускорение до этого расчёта не доходило —
// оно жило в кадре клиента. Без этой строки половина ударов под «Ускорением»
// отклонялась бы молча, ровно как раньше отклонялись удары быстрых сборок.
function netSkillHaste(key) {
  if (!socket?.connected) return;
  key = _wireSkillKey(key);
  socket.emit('skillHaste', { key: String(key || '') });
}

// Боевой баф — атака, защита, крит. Причина та же, что у лечения и ускорения:
// урон считает сервер, а множители жили только в recompute() на клиенте, то
// есть меняли цифру в панели и больше ничего. Клиент присылает клавишу;
// сколько это даёт — решает общая таблица.
function netSkillBuff(key) {
  if (!socket?.connected) return;
  key = _wireSkillKey(key);
  socket.emit('skillBuff', { key: String(key || '') });
}
// Прибавка к атаке за уровни баф-навыка — сервер сам решает, сколько и на
// сколько (skillBuffAtkOf); клиент шлёт только клавишу.
function netSkillAtkBuff(key) {
  if (!socket?.connected) return;
  key = _wireSkillKey(key);
  socket.emit('skillAtkBuff', { key: String(key || '') });
}
// `key` is the skill slot that was cast (Q/W/E/R). The server derives the
// damage multiplier from it — see skillDamageMult, shared/definitions.js — so
// this no longer sends a number for the server to trust. `multiplier` is still
// computed locally for the client's own prediction (projectile damage,
// floating text) and is deliberately NOT sent: a value on the wire is a value
// somebody edits.
function netSkillAttack(enemyId, multiplier, key) {
  if (!socket?.connected) return;
  socket.emit('skillAttack', { enemyId, key: _wireSkillKey(key) });
  if (typeof combatNoteSent === 'function') combatNoteSent(enemyId, 'skill');
}
// ── Learning and upgrading ──────────────────────────────────────────────────
// Requests, not results. The server counts the books, rolls the upgrade chance
// and applies the level; what comes back is progressSync (authoritative maps),
// inventorySync (the books it spent) and upgradeRolled (so the success/failure
// text still plays). See the handlers in server/index.js.
function netLearnSkill(key)      { if (socket?.connected) socket.emit('learnSkill', { key }); }
function netUpgradeSkill(key)    { if (socket?.connected) socket.emit('upgradeSkill', { key }); }
// The fifth, independent slot never gets a netLearnForeignSkill: nothing the
// player picks, only the legendary-rune-reroll jackpot puts an ability there
// (RUNE_REROLL_BONUS_SKILL_CHANCE, shared/definitions.js) — the server finds
// it by looking at the equipped weapon's rune, so there is no `key` param
// here either.
function netUpgradeForeignSkill() { if (socket?.connected) socket.emit('upgradeForeignSkill', {}); }
function netLearnPassive(id)     { if (socket?.connected) socket.emit('learnPassive', { id }); }
function netUpgradePassive(id)   { if (socket?.connected) socket.emit('upgradePassive', { id }); }
function netTalentLearn(node)    { if (socket?.connected) socket.emit('talentLearn', { node }); }
function netTalentReset()        { if (socket?.connected) socket.emit('talentReset'); }
function netLearnAdvSkill(key)   { if (socket?.connected) socket.emit('learnAdvSkill', { key }); }
function netUpgradeAdvSkill(key) { if (socket?.connected) socket.emit('upgradeAdvSkill', { key }); }
function netToggleAdvSkill(key)  { if (socket?.connected) socket.emit('toggleAdvSkill', { key }); }

// Consumes an inventory item into one slot of one codex set. A request, not
// a result — the server checks the item/enchant match and slot availability,
// deletes the item and answers with codexSync (authoritative progress +
// bonus) or itemError.
function netRegisterCodexSetItem(setId, slotIdx, idx, item) {
  if (!socket?.connected) return;
  const it = item || {};
  // rowId is the item; idx and identity are the fallbacks if it has gone stale.
  socket.emit('registerCodexSetItem', {
    setId, slotIdx, idx,
    rowId: it.rowId || null, id: it.id || null,
    enhance: it.enhance != null ? it.enhance : null,
  });
}
// Сдать qty самоцветов одного вида в Кодекс самоцветов. Ответ — codexSync
// (счётчики и бонус) или itemError.
function netRegisterCodexGem(id, qty) {
  if (socket?.connected) socket.emit('registerCodexGem', { id, qty });
}
function netSpendUpgrade(key)    { if (socket?.connected) socket.emit('spendUpgrade', { key }); }

// ── Item placement ──────────────────────────────────────────────────────────
// Moving an item between the inventory, an equipment slot and the storage
// chest is the server's job now; the answer comes back as inventorySync.
function netEquipItem(idx)       { if (socket?.connected) socket.emit('equipItem', { idx }); }
function netUnequipItem(slot)    { if (socket?.connected) socket.emit('unequipItem', { slot }); }
// idx is a position in the list the player saw — only a hint once the panel
// is sorted differently from the server's order, so the row id and identity
// travel with it (see resolveRow, server/db/repos/items.js). qty: how many
// from a stack (the storage quantity modal); null means the whole row.
// Written out as literals rather than built by a helper so
// dev/request-shape-check.js can still read what these events carry.
function netStorageDeposit(idx, qty) {
  if (!socket?.connected) return;
  const it = (player && player.inventory[idx]) || {};
  socket.emit('storageDeposit', {
    idx, rowId: it.rowId || null, id: it.id || null,
    enhance: it.enhance != null ? it.enhance : null, qty: qty != null ? qty : null,
  });
}
function netStorageWithdraw(idx, qty) {
  if (!socket?.connected) return;
  const it = (player && player.storage[idx]) || {};
  socket.emit('storageWithdraw', {
    idx, rowId: it.rowId || null, id: it.id || null,
    enhance: it.enhance != null ? it.enhance : null, qty: qty != null ? qty : null,
  });
}
// The merchant is the only shop priced in gold, so it is the only purchase
// that had to move here for gold to become server-owned.
function netBuyPotion(idx, qty)  { if (socket?.connected) socket.emit('buyPotion', { idx, qty }); }
function netUseBuffPotion(id)    { if (socket?.connected) socket.emit('useBuffPotion', { id }); }

function netSkillStun(enemyId, duration) {
  if (!socket?.connected || !enemyId) return;
  socket.emit('skillEffect', { enemyId, type: 'stun', duration });
}
function netSkillSlow(enemyIds, duration) {
  if (!socket?.connected || !enemyIds || !enemyIds.length) return;
  socket.emit('skillEffect', { enemyIds, type: 'slow', duration });
}
// "Охота" (advanced deathknight R, js/player.js) — Room.js's applySkillEffect
// clamps duration to 6s server-side same as stun/slow, regardless of what's
// requested here.
function netSkillDefDown(enemyId, duration) {
  if (!socket?.connected || !enemyId) return;
  socket.emit('skillEffect', { enemyId, type: 'defDown', duration });
}
// Админ — сервер присылает только админам (TG_ADMIN_IDS). Кнопка «Невидимка»
// на панели (drawAdminInvisButton, js/ui.js); решает всё равно сервер.
var _adminState = { admin: false, invis: false };
// ── пуш-уведомления (Android-приложение 1.2.0+) ─────────────────────────────
// Токен FCM живёт в приложении (AndroidLiberty.pushToken). Сразу после
// установки его может ещё не быть — спрашиваем ещё дважды; новый токен
// приложение отдаёт само через window.__libertyPushToken.
let _pushSentToken = '', _pushSentAt = 0;
function _pushSend(token) {
  if (!token || !socket?.connected) return;
  if (token === _pushSentToken && _pushSentAt && Date.now() - _pushSentAt < 60000) return;
  _pushSentToken = token; _pushSentAt = Date.now();
  let appVer = '';
  try { appVer = window.AndroidLiberty.appVersion(); } catch (_) {}
  socket.emit('pushToken', { token, platform: 'android', appVer });
}
function _pushRegister() {
  const A = window.AndroidLiberty;
  if (!A || typeof A.pushToken !== 'function') return;
  const tryOnce = () => { try { _pushSend(A.pushToken()); } catch (_) {} };
  tryOnce(); setTimeout(tryOnce, 5000); setTimeout(tryOnce, 30000);
}
window.__libertyPushToken = (token) => _pushSend(token);

function netAdminInvis(on) {
  if (socket?.connected && _adminState.admin) socket.emit('adminInvis', { on: !!on });
}
function netPlayerInvis(invis) {
  if (socket?.connected) socket.emit('playerInvis', { invis: !!invis });
}
function netFaithShield(duration) {
  if (socket?.connected) socket.emit('faithShield', { duration });
}

// itemRow — id строки своего предмета (player_items.id), который игрок
// показывает в сообщении. Сам предмет сервер читает из базы.
function _chatPayload(text, itemRow) {
  const out = { text: String(text || '').trim().slice(0, 100) };
  if (itemRow != null) out.itemRow = itemRow;
  return out;
}
function netChat(text, itemRow) {
  if ((!text || !text.trim()) && itemRow == null) return;
  if (!socket?.connected) return;
  socket.emit('chat', _chatPayload(text, itemRow));
}
function netClanChat(text, itemRow) {
  if ((!text || !text.trim()) && itemRow == null) return;
  if (!socket?.connected) return;
  socket.emit('clanChat', _chatPayload(text, itemRow));
}
function netPrivMsg(toUsername, text, itemRow) {
  if (!toUsername || ((!text || !text.trim()) && itemRow == null) || !socket?.connected) return;
  socket.emit('privMsg', { toUsername, ..._chatPayload(text, itemRow) });
}
function netRequestClanChatHistory() {
  if (socket?.connected) socket.emit('clanChatHistory', {});
}
function netRequestDmHistory(withUsername) {
  if (withUsername && socket?.connected) socket.emit('privMsgHistory', { withUsername });
}

// ── Multi-channel chat (Общий / Клан / Беседа) ────────────────────────────
// _chatTab ('global'|'clan'|'dm') and _activeDmUser are owned by the
// chat-panel script in index.html (co-located with _chatOpen/_chatSend/tab
// switching); referenced here via typeof guards, the same cross-file
// pattern already used throughout this file (e.g. _refreshChatPreview).
// Keep in sync with CHAT_HISTORY_MAX in server/index.js — the server both
// stores and replays this many global messages, so a smaller cap here would
// silently throw away part of the restored history on arrival.
const _GLOBAL_CHAT_CAP = 50;
// Один запрос истории на подключение. Сбрасывается на disconnect, потому что
// после переподключения история нужна снова — сообщения могли прийти, пока
// связи не было.
let _chatHistoryAsked = false;
let _chatSanction = null;   // { type, until } — см. chatSanction выше
function _chatBanned() {
  return !!(_chatSanction && _chatSanction.type === 'ban' && _chatSanction.until > Date.now());
}
const _chatMsgs = [];
const _clanChatMsgs = [];
// Беседа keeps one entry PER partner (not a single overwritten thread) so
// writing to a new person never discards a conversation you already had
// open — that was the bug this replaced. Keyed by lowercased username;
// index.html's _renderDmConvoList/_openDmConvo/_closeDmConvo build the
// "which conversation" chip row on top of this.
const _dmConvos = new Map(); // lowercased username -> { username, messages: [], unread }

function _nowHHMM() {
  return _hhmm(new Date());
}

// ── время строки чата ────────────────────────────────────────────────────
// Живые сообщения приходят с уже готовым «22:07», а история — с тем, что
// лежит в базе: created_at, то есть 2026-08-28T22:07:42.381Z. Клиент писал
// это как есть, и после каждого перезахода в чате стояли не часы, а полные
// метки времени с миллисекундами.
//
// Приводится ЗДЕСЬ, а не на сервере: время показывается в часовом поясе
// того, кто смотрит, и сервер этого пояса не знает. Уже готовое «22:07»
// проходит насквозь — по нему и отличается одно от другого.
// ── отказ сервера на языке игрока ────────────────────────────────────────
// Сервер отвечает { msg, code }. `msg` написан на языке того, кто писал
// код, а игра — на шести языках, и владелец справедливо указал: «є моменти
// що тільки українська».
//
// Переводится по КОДУ, а не по тексту: код — это то, что сервер обещает
// не менять, а формулировку правят когда угодно. Что кода здесь нет —
// нормально: тогда показывается серверная строка, ровно как раньше. Это
// список того, что УЖЕ переведено, и он растёт по мере надобности, а не
// стена из ста семнадцати ключей, половина которых никому не покажется.
const _SRV_MSG = {
  own_lot: 'marketOwnLotToast',
};
function _srvMsg(code, fallback) {
  const key = code && _SRV_MSG[code];
  if (key && typeof t === 'function') {
    const s = t(key);
    if (s && s !== key) return s;
  }
  return fallback;
}

function _hhmm(v) {
  if (v == null) return '';
  if (typeof v === 'string' && /^\d{1,2}:\d{2}$/.test(v)) return v;
  const d = (v instanceof Date) ? v : new Date(v);
  if (isNaN(d.getTime())) return '';
  return d.getHours().toString().padStart(2, '0') + ':'
       + d.getMinutes().toString().padStart(2, '0');
}

function _currentChatTab() { return (typeof _chatTab !== 'undefined' && _chatTab) || 'global'; }
function _currentDmUser() { return (typeof _activeDmUser !== 'undefined' && _activeDmUser) || null; }

function _dmConvo(username, createIfMissing) {
  const key = String(username || '').toLowerCase();
  if (!key) return null;
  let c = _dmConvos.get(key);
  if (!c && createIfMissing) { c = { username, messages: [], unread: false }; _dmConvos.set(key, c); }
  return c;
}
function _dmConvoList() { return [..._dmConvos.values()]; }
function _removeDmConvoData(username) { _dmConvos.delete(String(username || '').toLowerCase()); }

function _chatListFor(tabKey) {
  if (tabKey === 'clan') return _clanChatMsgs;
  if (tabKey === 'dm') { const c = _dmConvo(_currentDmUser(), false); return c ? c.messages : []; }
  return _chatMsgs;
}

// ── прокрутка, которая не выдёргивает из чтения ──────────────────────────
// «Коли нове повідомлення приходить, тебе в самий низ кидає». Так и было:
// каждая пришедшая строка безусловно ставила scrollTop в конец, поэтому
// прочитать что-то выше в живом чате было нельзя — на любом новом сообщении
// экран уезжал вниз.
//
// Теперь вниз уезжает только тот, кто и так внизу. Порог в 60 px, а не
// точное равенство: у строк дробная высота, у мобильных браузеров —
// инерционная прокрутка, и «ровно в конце» там не наступает почти никогда.
//
// Ничего не показываем тому, кто читает выше: владелец сказал прямо —
// «візуально нічо сказати немає». Непрочитанное и так считает значок на
// кнопке чата (_bumpChatUnread).
const _CHAT_BOTTOM_SLACK = 60;
function _chatAtBottom(el) {
  return el.scrollHeight - el.scrollTop - el.clientHeight <= _CHAT_BOTTOM_SLACK;
}
function _chatScrollIfAtBottom(el, wasAtBottom) {
  if (wasAtBottom) el.scrollTop = el.scrollHeight;
}

// Приписка роли рядом с ником: admin — красным.
// Роль ставит сервер (server/chat-mod.js); ник её подделать не может, потому
// что это отдельное поле, а не часть текста.
function _chatRoleTag(role) {
  if (role === 'admin') return '<span class="chat-role chat-role-admin">admin</span>';
  return '';
}

// ── предмет в сообщении ──────────────────────────────────────────────────
// Снимок предмета приходит от сервера (items.chatItemOf); в тексте на его
// месте стоит [Имя]. Это место и становится кликабельной плашкой цвета
// редкости. Снимки хранятся по номеру, а не в атрибуте: в нём руны и статы,
// тащить JSON через HTML незачем.
const _chatItems = new Map();   // ref -> собранный предмет
let _chatItemSeq = 0;
const _CHAT_ITEMS_CAP = 400;
function _chatItemText(text, item) {
  const esc = _escHtml(text);
  if (!item || typeof item !== 'object' || !item.id) return esc;
  const full = (() => {
    try { return typeof _chatItemFull === 'function' ? _chatItemFull(item) : null; } catch { return null; }
  })();
  if (!full) return esc;
  const ref = ++_chatItemSeq;
  _chatItems.set(ref, full);
  if (_chatItems.size > _CHAT_ITEMS_CAP) _chatItems.delete(_chatItems.keys().next().value);
  const color = (typeof RARITY_COLOR !== 'undefined' && RARITY_COLOR[full.rarity]) || '#ddd';
  const name = item.name || full.name || '?';
  const enh = full.enhance ? ` +${full.enhance}` : '';
  const chip = `<span class="chat-item" data-chat-item="${ref}" style="color:${color};border-color:${color}">${_escHtml(`[${name}]`)}${enh}</span>`;
  const tag = _escHtml(`[${name}]`);
  const at = esc.lastIndexOf(tag);
  return at >= 0 ? esc.slice(0, at) + chip + esc.slice(at + tag.length) : `${esc} ${chip}`;
}
function _chatItemAt(ref) {
  return _chatItems.get(Number(ref)) || null;
}

function _renderChatRow(el, username, text, time, role, item) {
  time = _hhmm(time);
  const myName = (typeof netUsername !== 'undefined' && netUsername) || '';
  const isMe = myName && username === myName;
  const row = document.createElement('div');
  row.className = 'chat-row';
  row.dataset.origText = text;
  // Own name isn't clickable — replying to yourself makes no sense, so it
  // skips the data-user attribute the delegated click handler below reads.
  const nameAttr = isMe ? '' : ` data-user="${_escAttr(username)}"`;
  row.innerHTML = `<div class="chat-row-hdr">
      <span class="chat-name${isMe ? ' is-me' : ' chat-name-clickable'}"${nameAttr}>${_escHtml(username)}</span>${_chatRoleTag(role)}
      <span class="chat-time">${time}</span>
      <button class="chat-translate-btn" onclick="_chatTranslateRow(this)" title="Перевести">
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="12" height="12" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>
      </button>
    </div>
    <div class="chat-text">${_chatItemText(text, item)}</div>
    <div class="chat-translation" style="display:none"></div>`;
  el.appendChild(row);
}

// ── Chat translation ("🌐" button on each bubble) ──────────────────────────
// Translates to whichever language is currently selected in the app (i18n.js
// currentLang), via a server-side proxy to Google Translate's free endpoint
// (server has no way to know which channel a row's message came from, nor
// does it need to — same request shape for global/clan/DM).
let _chatTranslateSeq = 0;
const _chatTranslatePending = new Map(); // reqId -> { row, timer }
// A reply that never comes must not leave the bubble on "…" forever: the
// server can be waiting on Google's own timeout, or the socket can have
// dropped the answer entirely. Comfortably longer than the server's own
// worst case (two endpoints × two attempts at a 5s deadline each).
const CHAT_TRANSLATE_TIMEOUT_MS = 25000;

function _chatTranslateRow(btn) {
  const row = btn.closest('.chat-row');
  if (!row) return;
  const box = row.querySelector('.chat-translation');
  if (!box) return;

  // Already fetched once — clicking again just toggles it back into view,
  // no need to hit the network (or the server's rate limit) a second time.
  if (row.dataset.translated) {
    box.style.display = box.style.display === 'none' ? 'block' : 'none';
    return;
  }
  if (row.dataset.translating) return;
  row.dataset.translating = '1';
  box.style.display = 'block';
  box.textContent = '…';

  const reqId = String(++_chatTranslateSeq);
  const timer = setTimeout(() => _onChatTranslateResult(reqId, null, true, 'unavailable'), CHAT_TRANSLATE_TIMEOUT_MS);
  _chatTranslatePending.set(reqId, { row, timer });
  const target = (typeof currentLang !== 'undefined' && currentLang) || 'en';
  socket?.emit('translateChat', { text: row.dataset.origText, target, reqId });
}

// `reason` says what to tell the player: 'rate' is their own clicking (one
// translate per second per connection), 'unavailable' is Google refusing us —
// almost always its per-IP throttle on the free endpoint, which every player
// shares through this server. Neither marks the row as translated, so the
// button still retries on the next click.
function _onChatTranslateResult(reqId, text, error, reason) {
  const pending = _chatTranslatePending.get(reqId);
  if (!pending) return;
  _chatTranslatePending.delete(reqId);
  clearTimeout(pending.timer);
  const row = pending.row;
  delete row.dataset.translating;
  const box = row.querySelector('.chat-translation');
  if (!box) return;
  if (error || typeof text !== 'string' || !text) {
    const key = reason === 'rate' ? 'chatTranslateBusy'
      : reason === 'unavailable' ? 'chatTranslateUnavailable'
      : 'chatTranslateError';
    box.textContent = typeof t === 'function' ? t(key) : 'Не удалось перевести';
    return;
  }
  row.dataset.translated = '1';
  box.textContent = text;
}

// Re-renders #chat-msgs from scratch using whichever channel/conversation
// matches the currently active tab — called on tab switch, conversation
// switch (index.html) and whenever a history payload lands for what's
// currently on screen.
function _renderActiveChatList() {
  const el = document.getElementById('chat-msgs');
  if (!el) return;
  el.innerHTML = '';
  _chatListFor(_currentChatTab()).forEach(m => _renderChatRow(el, m.username, m.text, m.time, m.role, m.item));
  el.scrollTop = el.scrollHeight;
}

// Bumps the shared unread badge (one combined counter across every channel/
// conversation) — used whenever a message lands somewhere other than what's
// currently on screen.
function _bumpChatUnread() {
  if (typeof _chatUnread !== 'undefined') _chatUnread++;
  const badge = document.getElementById('chat-badge');
  if (badge) {
    badge.textContent = (_chatUnread || 0) > 9 ? '9+' : String(_chatUnread || 1);
    badge.style.display = 'flex';
  }
}

// Pushes one live message into a channel's array (global/clan only — see
// _recordDmMessage for Беседа, which has to pick a specific conversation
// rather than one shared array). If that channel is the one currently on
// screen it's appended immediately; otherwise just bumps the unread badge.
function _pushChatMsg(tabKey, list, cap, username, text, time, role, item) {
  list.push({ username, text, time, role, item });
  if (list.length > cap) list.shift();

  const activeTabKey = _currentChatTab();
  const panel = document.getElementById('chat-panel');
  const visible = panel && panel.classList.contains('open') && activeTabKey === tabKey;
  if (activeTabKey === tabKey) {
    const el = document.getElementById('chat-msgs');
    if (el) {
      // Замеряется ДО вставки: после неё scrollHeight уже вырос, и «был ли
      // игрок внизу» ответить нечем.
      const atBottom = _chatAtBottom(el);
      _renderChatRow(el, username, text, time, role, item);
      while (el.children.length > cap) el.removeChild(el.firstChild);
      _chatScrollIfAtBottom(el, atBottom);
    }
  }
  if (!visible) _bumpChatUnread();
  if (tabKey === 'global') _refreshChatPreview();
}

// Records one message into a specific DM partner's conversation (creating it
// if this is a brand-new conversation). Renders live only if that exact
// conversation is the one currently open; otherwise flags it unread in the
// chip list (see index.html's _renderDmConvoList) without touching whatever
// conversation IS currently open.
function _recordDmMessage(otherUsername, senderUsername, text, time, item) {
  const convo = _dmConvo(otherUsername, true);
  convo.username = otherUsername; // keep the canonical casing fresh
  convo.messages.push({ username: senderUsername, text, time, item });
  if (convo.messages.length > 50) convo.messages.shift();

  const isActive = _currentChatTab() === 'dm' && _currentDmUser() && _currentDmUser().toLowerCase() === otherUsername.toLowerCase();
  const panel = document.getElementById('chat-panel');
  const visible = panel && panel.classList.contains('open') && isActive;
  if (isActive) {
    const el = document.getElementById('chat-msgs');
    if (el) {
      const atBottom = _chatAtBottom(el);
      _renderChatRow(el, senderUsername, text, time, undefined, item);
      while (el.children.length > 50) el.removeChild(el.firstChild);
      _chatScrollIfAtBottom(el, atBottom);
    }
  } else {
    convo.unread = true;
  }
  if (typeof _renderDmConvoList === 'function' && _currentChatTab() === 'dm') _renderDmConvoList();
  if (!visible) _bumpChatUnread();
}

// Replaces a channel's whole history (initial load / tab switch fetch).
function _setChannelHistory(tabKey, list, cap, messages) {
  list.length = 0;
  (messages || []).forEach(m => list.push(m));
  if (list.length > cap) list.splice(0, list.length - cap);
  if (_currentChatTab() === tabKey) _renderActiveChatList();
  if (tabKey === 'global') _refreshChatPreview();
}

// Replaces one DM conversation's whole history (privMsgHistory response).
function _setDmConvoHistory(username, messages) {
  const convo = _dmConvo(username, true);
  convo.username = username;
  convo.messages = (messages || []).slice(-50);
  convo.unread = false;
  if (_currentChatTab() === 'dm' && _currentDmUser() && _currentDmUser().toLowerCase() === username.toLowerCase()) {
    _renderActiveChatList();
  }
  if (typeof _renderDmConvoList === 'function') _renderDmConvoList();
}

function _chatChannelError(msg) {
  if (typeof _marketToast === 'function') _marketToast(msg, 'err');
}

function _addChatMsg(username, text, role, item) {
  _pushChatMsg('global', _chatMsgs, _GLOBAL_CHAT_CAP, username, text, _nowHHMM(), role, item);
}

// Shows the most recent chat line in the floating bubble above the chat
// button (see #chat-preview, index.html) — hidden while the chat panel is
// already open (redundant there), the chat button itself isn't shown (not
// on the Игра tab / not logged in yet), or there's no message at all.
// Called from _addChatMsg/chatHistory below, _chatOpen/_chatClose
// (index.html), _finishOnlineStart below, and _syncGameOnlyBtns (js/ui.js)
// so every place that can change any of those conditions keeps it in sync.
function _refreshChatPreview() {
  const preview = document.getElementById('chat-preview');
  if (!preview) return;
  const last = _chatMsgs[_chatMsgs.length - 1];
  const panel = document.getElementById('chat-panel');
  const chatBtn = document.getElementById('chat-btn');
  const panelOpen = panel && panel.classList.contains('open');
  const btnVisible = chatBtn && chatBtn.dataset.shown === '1' && (typeof activeTab === 'undefined' || activeTab === 0);
  if (!last || panelOpen || !btnVisible) { preview.style.display = 'none'; return; }

  const myName = (typeof netUsername !== 'undefined' && netUsername) || '';
  const isMe = myName && last.username === myName;
  const nameEl = document.getElementById('chat-preview-name');
  const textEl = document.getElementById('chat-preview-text');
  if (nameEl) { nameEl.textContent = last.username + ':'; nameEl.classList.toggle('is-me', !!isMe); }
  if (textEl) textEl.textContent = last.text;
  preview.style.display = 'flex';
}

function _escHtml(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}
// For embedding untrusted text (e.g. a Telegram display name with no @handle
// set, which falls back to first_name and so isn't restricted to safe
// characters) inside a double-quoted HTML attribute — _escHtml alone doesn't
// escape quotes, which would let it break out of the attribute.
function _escAttr(s) {
  return _escHtml(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function _finishOnlineStart() {
  csHide();
  // Hidden unconditionally here and shown back on by startTrial's own
  // callback (js/game.js) — a real selectChar always runs this function too,
  // and this is the one place both paths converge, so it is where a stale
  // "still in a trial" button from an earlier session state gets cleared.
  const _tlb = document.getElementById('trial-leave-btn');
  if (_tlb) _tlb.style.display = 'none';
  document.getElementById('bottom-nav').style.display = 'block';
  document.querySelectorAll('.bpanel').forEach(p => p.style.display = 'block');
  const chatBtn = document.getElementById('chat-btn');
  if (chatBtn) { chatBtn.dataset.shown = '1'; chatBtn.style.display = (activeTab === 0) ? 'flex' : 'none'; }
  const teleBtn = document.getElementById('teleport-btn');
  if (teleBtn) { teleBtn.dataset.shown = '1'; teleBtn.style.display = (activeTab === 0) ? 'flex' : 'none'; }
  const stkBtn = document.getElementById('sticker-btn');
  if (stkBtn) { stkBtn.dataset.shown = '1'; stkBtn.style.display = (activeTab === 0) ? 'flex' : 'none'; }
  if (typeof _refreshTeleportBadge === 'function') _refreshTeleportBadge();
  _refreshChatPreview();
  if (typeof showTournamentHudBtn === 'function') showTournamentHudBtn();
  if (typeof showHudMenuBtn === 'function') showHudMenuBtn();
  if (typeof showRatingBtn === 'function') showRatingBtn();
  if (typeof showVipBtn === 'function') showVipBtn();
  if (typeof showMarketBtn === 'function') showMarketBtn();
  if (typeof showGramShopBtn === 'function') showGramShopBtn();
  if (typeof showEventsBtn === 'function') showEventsBtn();
  if (typeof showSeasonBtn === 'function') showSeasonBtn();
  if (typeof showCodexBtn === 'function') showCodexBtn();
  // Паки до конца сезона — окно на каждом входе в игру (showShopPacksModal,
  // js/ui.js). С задержкой: пусть сначала встанет HUD и мир под окном.
  if (typeof showShopPacksModal === 'function') setTimeout(showShopPacksModal, 800);
  // Достижения: кнопка и — сразу — счётчики, чтобы точка «есть что забрать»
  // горела, не дожидаясь, пока окно откроют.
  if (typeof showAchBtn === 'function') showAchBtn();
  if (typeof showSkinsBtn === 'function') showSkinsBtn();
  netAchSync();
  netClanWarSync();
  // Итог оффлайн-фарма пришёл сразу после authOk, когда показывать его было
  // некуда, — показывается здесь, как только игрок в мире.
  if (typeof offlineFarmShowPending === 'function') offlineFarmShowPending();

  // ── АВТО включается само у тех, кому оно доступно ────────────────────────
  // Кнопка AUTO открыта с VIP 2 (AUTO_ATTACK_VIP_MIN, js/input.js), но
  // включать её приходилось руками при каждом заходе: autoAttackMode — это
  // переменная сессии (js/state.js), и начинается она с false у всех, включая
  // тех, кто за неё заплатил.
  //
  // Только здесь, а НЕ в _applyGameStart: эта функция — путь первого входа, и
  // ни переподключение, ни переход между этажами сюда не заходят (см. ветку в
  // обработчике gameStart выше). В _applyGameStart то же самое включало бы
  // АВТО обратно на каждом шаге через портал — то есть отменяло бы выключение,
  // сделанное руками, движением по карте.
  if ((window._vipData?.level || 0) >= AUTO_ATTACK_VIP_MIN) {
    autoAttackMode = true;
  }

  state = 'playing';
  setTab(0);
  // Immediately save so a page refresh always finds the character type
  _emitSaveProgress();

  // Last in this function, so the announcement lands on a finished HUD
  // instead of racing the char-select overlay csHide() just dropped. This is
  // also the only first-join path — a reconnect takes the branch in the
  // gameStart handler above and never reaches here — which is exactly the
  // once-per-player moment the modal is for.
  //
  // This call went missing and nothing caught it, because everything around
  // it still looked right: the modal, its .whatsnew-* CSS, its four i18n
  // strings, and three separate comments (js/ui.js's, js/i18n.js's, and
  // dev/harness.js's, which dismisses the overlay before pressing the AUTO
  // button) all describe a notice that had not been shown in a long time.
  // The tell was closeWhatsNewModal writing 'whatsNewSeen' to localStorage
  // that nothing ever read back — a gate with nothing behind it. The read
  // below is what makes it a gate, so it has to stay paired with
  // WHATS_NEW_VERSION: bumping that constant (js/ui.js) is the whole
  // mechanism for showing the notice again after a deploy.
  let seenWhatsNew = false;
  try { seenWhatsNew = localStorage.getItem('whatsNewSeen') === WHATS_NEW_VERSION; } catch (_) {}
  if (!seenWhatsNew && typeof openWhatsNewModal === 'function') openWhatsNewModal();

  // Обучение новичка (js/tutorial.js) — тот же единственный путь первого
  // входа; у кого оно пройдено или кто уже не новичок, это no-op.
  if (typeof tutorialStart === 'function') tutorialStart();
}

// ── Move throttle ─────────────────────────────────────────────
let _lastMoveSend = 0;
let _lastSentX = null, _lastSentY = null, _lastSentFacing = null, _lastSentHp = null, _lastSentMoving = null;
// Has to stay comfortably ABOVE the server's 20Hz cast rate, not equal to it.
//
// This was briefly set to 50ms on the reasoning that the world is broadcast
// every other tick, so a position sent faster could not reach anyone sooner.
// That misses two things. First, netSendMove is called from the frame loop, so
// the threshold is quantised to frame boundaries: at 60fps a 50ms limit
// actually sends every 66.7ms — about 15Hz, BELOW the cast rate. Second, when
// the sender is slower than the caster, some casts have no new position to
// report and repeat the previous one; the receiver's interpolation then has
// nothing to advance towards for that 50ms window, so the other player stands
// still for a frame and jumps on the next — and because the animation key
// flips run->idle->run, their run cycle restarts from frame 0 each time, which
// reads on screen as the character twitching or turning on the spot.
//
// Measured with dev/snapshot-check.js, share of snapshots that repeated the
// previous position while running: 15Hz -> 20.9%, 20Hz -> 1.5%, 30Hz -> 0%.
// At 25ms both 30fps and 60fps devices land on 30Hz.
const _MOVE_SEND_MS = 25;
// Even a perfectly still player re-states their position this often. Two
// reasons: the packet below is volatile (dropped rather than queued on a
// stalled link), so the one that says "I stopped here" can be lost, and the
// server has no other way to notice it is holding a stale position.
const _MOVE_KEEPALIVE_MS = 1000;
function netSendMove() {
  if (!socket?.connected || !player) return;
  const now = Date.now();
  if (now - _lastMoveSend < _MOVE_SEND_MS) return;
  // Authoritative moving state — the same read the local animation itself
  // uses (getSpriteAnimKey, js/sprites.js), not something a receiver has to
  // infer later from position deltas. Deltas are noisy by the time they've
  // gone through the network and the interpolation buffer (a dropped packet,
  // a late one, the render clock sitting an interpolation delay in the past all zero one
  // out for a frame), which used to flip the run/idle animation key on and
  // off and reset the run cycle — the "twitching" other players stuttered.
  // Sending the true value directly means a stop is exact and immediate for
  // everyone watching, not eventually true once their render catches up.
  const moving = (typeof inputDir === 'function' && inputDir().len > 0.05) || !!player._chasing;
  // Standing still — in a menu, at a vendor, reading chat — used to cost 40
  // packets a second forever, and receiving them was measured at 18.5% of a
  // CPU core with 150 players online. Nothing in them ever differed from the
  // packet before. Send on actual change instead, with a keepalive so a
  // dropped "I stopped" still gets corrected.
  const moved = _lastSentX === null ||
    Math.abs(player.x - _lastSentX) > 0.5 || Math.abs(player.y - _lastSentY) > 0.5 ||
    player.facing !== _lastSentFacing || player.hp !== _lastSentHp || moving !== _lastSentMoving;
  if (!moved && now - _lastMoveSend < _MOVE_KEEPALIVE_MS) return;
  _lastMoveSend = now;
  _lastSentX = player.x; _lastSentY = player.y;
  _lastSentFacing = player.facing; _lastSentHp = player.hp; _lastSentMoving = moving;
  // Volatile: on a link that has stalled (backgrounded WebView, radio asleep,
  // tunnel hiccup) a plain emit queues, and the queue is then delivered as one
  // burst of stale positions — which the server applies in order, so the
  // character visibly re-walks the path they took while frozen. Dropping them
  // is correct here: the next packet is a truthful 50ms away, and the
  // keepalive above guarantees one is coming even if the player never moves.
  // Compact form. The old shape —
  //   42["playerMove",{"x":1380.4321,"y":13380.1234,"facing":"front","hp":200}]
  // — was 73 bytes, 20 times a second, and 83% of everything a player uploads.
  // Almost all of it was packaging: the event name, the field names, a facing
  // spelled out in full, and four decimal places on a coordinate the wire
  // format rounds to a half pixel anyway. As a positional array of integers in
  // half-pixel units it is ~26 bytes and still a single frame — a binary
  // payload would have been smaller but socket.io puts binary in a SECOND
  // frame behind a ~46-byte JSON envelope, which costs more than it saves at
  // this size.
  socket.volatile.emit('mv', [
    Math.round(player.x * 2), Math.round(player.y * 2),
    Math.max(0, NC_FACING.indexOf(player.facing)), Math.round(player.hp),
    moving ? 1 : 0,
  ]);
}

// `id` is what the server actually spends and heals from (it looks the amount
// up in the catalog itself now — see the usePotion handler); `amount` is kept
// only so a server that hasn't been redeployed yet still heals the right
// number. Callers must pass the potion they drank, not just its size.
function netUsePotion(id) {
  if (socket?.connected) socket.emit('usePotion', { id });
}
function netBuyCpPotion(qty) {
  if (socket?.connected) socket.emit('buyCpPotion', { qty });
}
function netSeasonBonusClaim() {
  if (socket?.connected) socket.emit('seasonBonusClaim');
}
function netTechBonusClaim() {
  if (socket?.connected) socket.emit('techBonusClaim');
}
// Банка ЦП: сервер спишет из сумки и восстановит 5% ЦП в комнате (cpSync).
function netUseCpPotion() {
  if (socket?.connected) socket.emit('useCpPotion');
}

// Kept as a no-op rather than deleted, because js/player.js calls it from
// recompute() and a missing global there is a ReferenceError on every stat
// change. The event itself is gone: the server computes stats from the
// database and pushes them down, and it deleted this handler on purpose —
// `socket.emit('statsUpdate', { atk: 1e6, maxHp: 1e9 })` used to park the
// sender at a million attack (see the comment in server/game/Room.js).
function netStatsUpdate() { /* server-owned — see above */ }

// `splash`: this hit is "Безумие"'s (advanced deathknight E) AOE side effect
// of a primary attack, not a primary attack itself — the server always
// scales it to exactly 50% damage and rate-limits it off the attacker's last
// real hit rather than its own clock (see attackEnemy's comment, server/
// game/Room.js), so a modified client sending splash:true on every packet
// gains nothing over just attacking normally.
function netAttack(enemyId, splash) {
  if (!socket?.connected) return;
  // В безопасной зоне не бьём — кроме снеговика: он стоит в городе, а город
  // почти весь безопасная зона (server/game/snowman.js). Сервер удар по
  // монстру в безопасной зоне и так принимает.
  const _te = typeof serverEnemiesMap !== 'undefined' ? serverEnemiesMap.get(enemyId) : null;
  const _snow = !!(_te && _te.eid === 'snowman');
  if (!_snow && typeof inSafeZone === 'function' && player && inSafeZone(player.x, player.y)) return;
  if (invisTimer > 0) { invisTimer = 0; socket.emit('playerInvis', { invis: false }); }
  socket.emit('attack', splash ? { enemyId, splash: true } : { enemyId });
  if (typeof combatNoteSent === 'function') combatNoteSent(enemyId, splash ? 'splash' : 'basic');
}

function netCastAnim(key) {
  if (socket?.connected) socket.emit('castAnim', { k: String(key || '').toLowerCase() });
}

function netSendSticker(id) {
  if (socket?.connected) socket.emit('sticker', { id });
}

function netSelectChar(type, savedStats) {
  if (socket?.connected) socket.emit('selectChar', { type, savedStats: savedStats || null });
}

// "Опробовать персонажа" — see server/handlers2/trial.js. Neither call
// touches the account's real class/level/skills; the server answers
// trialEnter with a normal 'gameStart' (handled generically, same as
// selectChar's) and trialLeave with 'trialLeft', which js/ui.js's handler
// below turns back into the character-select carousel.
function netTrialEnter(type) {
  if (socket?.connected) socket.emit('trialEnter', { type });
}
function netTrialLeave() {
  if (socket?.connected) socket.emit('trialLeave');
}

function netPvpAttack(targetSocketId) {
  if (!socket?.connected) return;
  if (typeof inSafeZone === 'function' && player && inSafeZone(player.x, player.y)) return;
  socket.emit('pvpAttack', { targetId: targetSocketId });
}

// Same as netSkillAttack above: the slot travels, the number does not.
function netPvpSkillAttack(targetId, multiplier, key) {
  if (!socket?.connected) return;
  if (typeof inSafeZone === 'function' && player && inSafeZone(player.x, player.y)) return;
  socket.emit('pvpSkillAttack', { targetId, key: _wireSkillKey(key) });
}

function netPvpSkillCC(targetId, type, duration) {
  if (!socket?.connected) return;
  if (typeof inSafeZone === 'function' && player && inSafeZone(player.x, player.y)) return;
  socket.emit('pvpSkillCC', { targetId, type, duration });
}

// Кадры этого клиента — раз в минуту, одним числом. Сервер держит из них
// гистограмму: без неё «лагает» невозможно ни подтвердить, ни опровергнуть, а
// серверный тик и поток к игроку уже померены и оба с запасом.
function netPerfReport(fps, worstMs, tier) {
  if (!socket?.connected) return;
  socket.emit('perfReport', { fps, worstMs, tier });
}

function netSetPvpMode(mode) {
  if (socket?.connected) socket.emit('setPvpMode', { pvpMode: mode });
}

function netSpawnProj(proj) {
  if (socket?.connected) socket.emit('spawnProj', proj);
}

function netSpawnAoe(x, y, r, style, color, color2) {
  if (socket?.connected) socket.emit('spawnAoe', { x, y, r, style, color, color2 });
}

// ── GRAM wallet ───────────────────────────────────────────────────────────────
// Waits (briefly, polling) for both the transport AND the server-side authed
// handshake before emitting — see the _authOkReceived comment up top. A
// TON Connect deposit routinely calls this right as the app returns from
// backgrounding to approve a transaction, exactly the reconnect window this
// guards against. Gives up after ~6s and surfaces an error instead of
// silently doing nothing.
function _emitWhenAuthed(event, payload, triesLeft = 30) {
  if (socket?.connected && _authOkReceived) { socket.emit(event, payload); return; }
  if (triesLeft <= 0) {
    if (typeof _gramMsg === 'function') _gramMsg(typeof t === 'function' ? t('noServerConn') : 'Нет соединения с сервером', 'err');
    return;
  }
  setTimeout(() => _emitWhenAuthed(event, payload, triesLeft - 1), 300);
}
// True only when the socket is up AND the server has re-authed this
// connection — the same condition _emitWhenAuthed waits for. Callers that
// mutate local state optimistically (the market sell flow) must check this
// first, since an emit into a dead or not-yet-authed socket is dropped
// silently and no error ever comes back to roll that mutation back.
function netIsLive() {
  return !!(socket?.connected && _authOkReceived);
}
// ── asking for a deposit code ───────────────────────────────────────────────
// NO ARGUMENTS, and that is the point. This was netGramDeposit(amount, memo)
// and it sent both: an amount the server has never read (the figure comes off
// the chain) and a memo the CLIENT invented — the player's own username, which
// is printed above their head in the world. The server mints its own
// unguessable code and always has; the one the player was shown and pasted
// into their wallet was the other one, so every real transfer arrived carrying
// a comment nothing could match.
//
// A parameterless signature is what stops that coming back: there is no longer
// anywhere for a caller to put a memo. The answer arrives on
// 'gramDepositIntent', a refusal on 'gramError'.
function netGramDepositIntent() {
  _emitWhenAuthed('gramDepositRequest', {});
}
function netUsdtInfo() { _emitWhenAuthed('usdtInfo', {}); }
function netUsdtDepositRequest(amount) { _emitWhenAuthed('usdtDepositRequest', { amount }); }
function netUsdtDepositClaim(txHash) { _emitWhenAuthed('usdtDepositClaim', { txHash }); }
function netGramWithdraw(amount, address) {
  _emitWhenAuthed('gramWithdrawRequest', { amount, address });
}
// ── this wallet belongs to this ACCOUNT ─────────────────────────────────────
// Reported by the client because nothing else can report it: TON Connect hands
// the wallet to the page and offers no server-side callback. What a lying
// client would gain by asserting an address it does not own is worked out in
// full in server/db/repos/players.js (setTonAddress) and the answer is nothing
// — the withdrawal form already accepts any address typed into it, and a
// deposit is credited by its memo and never by its sender.
//
// Through _emitWhenAuthed rather than a bare emit: a wallet connects at exactly
// the moment the app comes back from the wallet application, which is the
// reconnect window that helper exists for.
function netWalletLink(address) {
  _emitWhenAuthed('walletLink', { address });
}
// Unlinks the ACCOUNT. The browser drops its own TON Connect session separately
// (js/ui.js _gramUnlinkWallet) — that part no server can do.
function netWalletUnlink() {
  _emitWhenAuthed('walletUnlink', {});
}
function netGramShopBuy(pkgId, petId) {
  if (socket?.connected) socket.emit('gramShopBuy', { pkgId, petId });
}
// Сезонная элитная фарм-зона 2 — соло, своя копия зоны (server/handlers2/farm2season.js).
function netFarm2sEnter() { if (socket?.connected) socket.emit('farm2sEnter'); }
function netGramShopLimits() {
  if (socket?.connected) socket.emit('gramShopLimits');
}
function netGramHistory() {
  if (socket?.connected) socket.emit('gramGetHistory');
}

function netGetReferrals() {
  if (socket?.connected) socket.emit('getReferrals');
}

function netGetPvpHistory() {
  if (socket?.connected) socket.emit('getPvpHistory');
}

// ── Market ──────────────────────────────────────────────────────────────────
function netMarketBrowse() {
  if (socket?.connected) socket.emit('marketBrowse');
}
function netMarketMyListings() {
  if (socket?.connected) socket.emit('marketMyListings');
}
function netMarketHistory() {
  if (socket?.connected) socket.emit('marketHistory');
}
function netMarketVolume() {
  if (socket?.connected) socket.emit('marketVolume');
}
function netMarketList(item, price) {
  if (socket?.connected) socket.emit('marketList', { item, price });
}
function netMarketShare(listingId) {
  if (socket?.connected) socket.emit('marketShare', { listingId });
}
function netMarketShareLeft() {
  if (socket?.connected) socket.emit('marketShareLeft');
}
function netMarketCancel(listingId) {
  if (socket?.connected) socket.emit('marketCancel', { listingId });
}
function netMarketBuy(listingId) {
  if (socket?.connected) socket.emit('marketBuy', { listingId });
}

function netCraftPet(rarity) {
  if (socket?.connected) socket.emit('craftPet', { rarity });
}

function netCraftBuffPotion(itemId) {
  if (socket?.connected) socket.emit('craftBuffPotion', { itemId });
}

// ── руны ────────────────────────────────────────────────────────────────────
// Всё четыре запроса называют СТРОКИ (rowId), а не предметы: две руны одной
// редкости внешне одинаковы, а внутри разные, и «вставь такую-то руну» не
// имеет однозначного ответа.
function netCraftRune(kind, rarity) {
  if (socket?.connected) socket.emit('craftRune', { kind, rarity });
}
function netRuneSocket(hostRowId, runeRowId, socketIdx) {
  if (socket?.connected) socket.emit('runeSocket', { hostRowId, runeRowId, socketIdx });
}
function netRuneUnsocket(runeRowId) {
  if (socket?.connected) socket.emit('runeUnsocket', { runeRowId });
}
// Одиночный перебор одной строки. С уходом кнопки перед характеристикой
// (js/ui.js, по просьбе владельца) у этой функции в клиенте не осталось
// вызывающих — общая кнопка карточки делает то же самое через
// netRuneRerollAll. Протокол ('runeReroll', server/handlers2/items.js)
// не трогали: убрать его значило бы менять больше, чем просили.
function netRuneReroll(runeRowId, statIdx) {
  if (socket?.connected) socket.emit('runeReroll', { runeRowId, statIdx });
}
// Общий перебор. `locked` — номера строк под замочком; цену по ним считает
// сервер по общей таблице (runeRerollAllPrice), клиент ту же цену только
// рисует. Присылать сюда саму цену было бы приглашением её подделать.
function netRuneRerollAll(runeRowId, locked) {
  if (socket?.connected) socket.emit('runeRerollAll', { runeRowId, locked: locked || [] });
}

function netBuyTeleportStone(qty) {
  if (socket?.connected) socket.emit('buyTeleportStone', { qty });
}
function netUseTeleportStone() {
  if (socket?.connected) socket.emit('useTeleportStone');
}

function netCraftStone(matId) {
  if (socket?.connected) socket.emit('craftStone', { matId });
}

function netCraftGear(itemId) {
  if (socket?.connected) socket.emit('craftGear', { itemId });
}

// boost — шаги звёздными осколками к шансу безопасной заточки (0 — без них).
// Свой скин: облик меняется только когда его листы готовы — иначе персонаж
// на миг пропал бы с экрана. Бонус скина (recompute) — сразу.
function _applyOtherVisual(op, visual) {
  const v = typeof parseSkinVisual === 'function' ? parseSkinVisual(visual) : { skin: visual, model: null, fx: null };
  op.skin = v.skin;
  op.wskinModel = v.model;
  op.wskinFx = v.fx;
}
// Пассивки надетых скинов оружия приходят списком { id, level, from } от
// сервера (stats.compute) — recompute() складывает их со своими, вкладка
// пассивок показывает. Порядок вызова — до _applySelfSkin: тот делает recompute.
function _applySelfWskin(model, fx, passives) {
  if (!player) return;
  player.wskinModel = model || null;
  player.wskinFx = fx || null;
  if (Array.isArray(passives)) {
    const prev = JSON.stringify(player.wskinPassives || []);
    player.wskinPassives = passives.map(p => {
      const def = typeof anyPassiveDefById === 'function' ? anyPassiveDefById(p && p.id) : null;
      return def ? { id: def.id, level: Math.max(0, Math.min(PASSIVE_MAX_LEVEL, Number(p.level) || 0)), from: p.from || null, def } : null;
    }).filter(Boolean);
    if (prev !== JSON.stringify(player.wskinPassives)) {
      if (typeof recompute === 'function') recompute();
      if (typeof updatePassiveSkillsUI === 'function') updatePassiveSkillsUI();
    }
  }
}
// look — облик (что рисовать); skin — надетый (навык, пассивка, бонус).
function _applySelfSkin(skin, stars, bonus, look) {
  if (!player) return;
  const sk = skin || null;
  const lk = look === undefined ? sk : (look || null);
  player.skinStars = Number(stars) || 0;
  // Сумма бонусов всех скинов (надетый + чужие из коллекции) — сервер.
  player.skinBonus = bonus || null;
  player._skinWanted = sk;
  // Навык (эпик/легендарка) и пассивка (легендарка) надетого скина — из той же
  // общей таблицы, что у сервера (skinSkillOf/skinPassiveOf).
  const _prevSkSkill = player.skinSkill;
  player.skinSkill = (sk && typeof skinSkillOf === 'function') ? skinSkillOf(sk, player.skinStars) : null;
  player.skinPassive = (sk && typeof skinPassiveOf === 'function') ? skinPassiveOf(sk, player.skinStars) : null;
  if (player.skillCooldowns && player.skillCooldowns[SKIN_SKILL_KEY] == null) player.skillCooldowns[SKIN_SKILL_KEY] = 0;
  if (JSON.stringify(_prevSkSkill || null) !== JSON.stringify(player.skinSkill)) {
    if (typeof updateSkillsUI === 'function') updateSkillsUI();
    if (typeof updatePassiveSkillsUI === 'function') updatePassiveSkillsUI();
  }
  player._lookWanted = lk;
  if (!lk) player.skin = null;
  else if (player.skin !== lk && typeof loadSprites === 'function' && SPRITE_DEF[lk]) {
    loadSprites(lk, () => { if (player && player._lookWanted === lk) player.skin = lk; });
  }
  if (typeof recompute === 'function') recompute();
}
function netItemStarUp(rowId, matRowId) { if (socket?.connected) socket.emit('itemStarUp', { rowId, matRowId }); }
function netSkinActivate(skinId, qty) { if (socket?.connected) socket.emit('skinActivate', { skinId, qty }); }
function netSkinsSync() { if (socket?.connected) socket.emit('skinsSync'); }
function netGachaRoll(banner, count) { if (socket?.connected) socket.emit('gachaRoll', { banner, count }); }
function netSkinEquip(skinId) { if (socket?.connected) socket.emit('skinEquip', { skinId: skinId || null }); }
function netWskinActivate(wskinId, qty) { if (socket?.connected) socket.emit('wskinActivate', { wskinId, qty }); }
function netSkinLook(slot, id) { if (socket?.connected) socket.emit('skinLook', { slot, id: id || null }); }
function netWskinEquip(kind, wskinId) { if (socket?.connected) socket.emit('wskinEquip', { kind, wskinId: wskinId || null }); }

function netEnhanceItem(id, enhance, stoneType, slot, rowId, boost) {
  if (socket?.connected) {
    // id/enhance still travel: they are the fallback when a rowId has gone
    // stale (the item was sold or burned on another connection), and the
    // server checks them against the row it resolves.
    socket.emit('enhanceItem', { id, enhance, stoneType, slot: slot || null, rowId: rowId || null, boost: boost || 0 });
  }
}

function netCraftBox(boxId) {
  if (socket?.connected) socket.emit('craftBox', { boxId });
}

function netCraftMatUpgrade(from, qty) {
  if (socket?.connected) socket.emit('craftMatUpgrade', { from, qty });
}

function netCraftAdvSkillBook(give) {
  if (socket?.connected) socket.emit('craftAdvSkillBook', { give });
}
function netBookExchange(give, target) {
  if (socket?.connected) socket.emit('bookExchange', { give, target });
}

function netOpenLootBox(id) {
  if (socket?.connected) socket.emit('openLootBox', { id });
}

function netCraftClassGear(slot, rarity) {
  if (socket?.connected) socket.emit('craftClassGear', { slot, rarity });
}

// Смена класса. Платная, поэтому целиком серверная: клиент только просит, а
// что стало с классом, снаряжением и балансом — узнаёт из ответа.
function netChangeClass(type, pay) {
  if (socket?.connected) socket.emit('changeClass', { type, pay });
}

// Charged in Liberty, so the server does the whole thing and answers with
// 'upgradesReset' — see the handler above.
function netResetUpgrades() {
  if (socket?.connected) socket.emit('resetUpgrades');
}

// Item cost only (EMPOWER_COST, shared/definitions.js) — the server checks it,
// removes it, grants the skill points and answers with 'empowerDone' (see the
// handler below). Nothing is reset: the level, the experience and the upgrade
// map are not part of this exchange at all.
function netEmpower() {
  if (socket?.connected) socket.emit('empower');
}

// "Набор новичка" — the free one-per-account kit behind the HUD's Бонус
// button. Nothing is applied locally: the server answers with inventorySync +
// potionBag for what it granted, and starterBonusDone for the claim flag
// itself (see the handlers below and starterBonusClaim, server/handlers/
// gram.js).
function netStarterBonusClaim() {
  if (socket?.connected) socket.emit('starterBonusClaim');
}

// «Письмо» — вторая бесплатная награда, и какая именно, решает сервер по
// сезонному билету из своей базы. Локально не применяется ничего: инвентарь
// приезжает своим inventorySync, а mailBonusDone несёт только флаг и то, по
// какой ветке награда ушла.
// «Дружба» и «Комбо дня» (server/db/repos/friendship.js).
function netFriendEventSync() {
  if (socket?.connected) socket.emit('friendEventSync');
}
function netFriendEventClaim(count, petId) {
  if (socket?.connected) socket.emit('friendEventClaim', { count, petId: petId || null });
}
function netDailyComboGuess(picks) {
  if (socket?.connected) socket.emit('dailyComboGuess', { picks });
}
function netMailBonusClaim() {
  if (socket?.connected) socket.emit('mailBonusClaim');
}
function netApkBonusClaim() {
  if (!socket?.connected) return false;
  socket.emit('apkBonusClaim');
  return true;
}

function netGetRating(tab) {
  if (socket?.connected) socket.emit('getRating', { tab });
}
function netEliteRating() {
  if (socket?.connected) socket.emit('eliteRating');
}
// «Мороз»: снеговик, льдинки и рейтинг мороза (openFrostPanel, js/ui.js).
function netFrostRating() {
  if (socket?.connected) socket.emit('frostRating');
}
// Задания «Мороза»: забрать награду ежедневного, прислать ссылку еженедельного.
function netFrostTaskClaim(id) {
  if (!socket?.connected) return false;
  socket.emit('frostTaskClaim', { id });
  return true;
}
function netFrostTaskLink(id, url, image) {
  if (!socket?.connected) return false;
  socket.emit('frostTaskLink', { id, url, image });
  return true;
}
// Магазин снежинок: купить qty штук товара (у крутки — 1 или 10).
function netFrostShopBuy(id, qty) {
  if (socket?.connected) socket.emit('frostShopBuy', { id, qty });
}

// ── Event boss + world drops ────────────────────────────────────────────────
// worldDrops is the shared ground-loot pool (id -> {id,x,y,item}); the server
// arbitrates every pickup, so this map is display-only — an entry disappearing
// means someone else got there first.
function _initEventBossHandlers(s) {
  s.on('eventBossAnnounce', ({ spawnAt }) => {
    _evtBossState = { ..._evtBossState, spawnAt: spawnAt || 0 };
    // Fetch its sheets now rather than at gameStart — the countdown is minutes
    // long, so they are always in place before it appears.
    if (typeof loadEnemySprites === 'function') loadEnemySprites('demon_event_boss');
    // No explicit re-render — the Events panel's own 1s ticker picks this up.
    if (typeof setEventBossCountdown === 'function') setEventBossCountdown(spawnAt);
  });
  s.on('eventBossSpawned', ({ x, y } = {}) => {
    _evtBossAlive = true;
    _evtBossState = { ..._evtBossState, spawnAt: 0, alive: true };
    if (typeof setEventBossCountdown === 'function') setEventBossCountdown(0);
    if (typeof showEventBossBanner === 'function') showEventBossBanner(t('evtBossArrived'), '#ff5a4a');
    if (typeof Sound !== 'undefined' && (typeof _isPosVisible !== 'function' || x === undefined || _isPosVisible(x, y))) Sound.bossSpawn();
  });
  s.on('eventBossDefeated', () => {
    _evtBossAlive = false;
    _evtBossState = { ..._evtBossState, alive: false };
    if (typeof showEventBossBanner === 'function') showEventBossBanner(t('evtBossDefeated'), '#90d653');
  });
  s.on('worldDropsSpawned', ({ drops: ds }) => {
    (ds || []).forEach(d => worldDrops.set(d.id, d));
  });
  s.on('worldDropTaken', ({ id }) => { worldDrops.delete(id); _worldDropPending.delete(id); });
  s.on('worldDropsExpired', ({ ids }) => { (ids || []).forEach(id => { worldDrops.delete(id); _worldDropPending.delete(id); }); });
  s.on('worldDropPicked', ({ id, item, delivered }) => {
    worldDrops.delete(id);
    _worldDropPending.delete(id);
    if (!player || !item) return;
    // The server owns the grant and pushes it down via inventorySync, which
    // arrives before this event. delivered:false means it could not hand the
    // pile over at all — adding it here would be forging an item the server
    // refused, which the save path now rejects.
    if (!delivered) {
      if (typeof _marketToast === 'function') _marketToast(t('invFull'), 'err');
      return;
    }
    if (typeof updateInvUI === 'function') updateInvUI();
    if (typeof dmgNum === 'function') dmgNum(player.x, player.y - 40, '+ ' + item.name, (typeof RARITY_COLOR !== 'undefined' && RARITY_COLOR[item.rarity]) || '#c4a276');
    if (typeof Sound !== 'undefined') Sound.loot();
    netSaveProgress();
  });
  s.on('worldDropError', ({ msg, code }) => {
    // A full backpack is not a race that will resolve itself, so asking again
    // in two seconds is asking the same question with the same answer. The
    // player is told once, and the loop stops until the inventory actually
    // changes — see _worldDropBagFull in js/state.js.
    if (code === 'no_room') _worldDropBagFull = true;
    if (typeof _marketToast === 'function') _marketToast(msg, 'err');
  });
  _initReturnHandler(s);
  _initArena3Handlers(s);
  _initTournamentHandlers(s);
  _initRace10Handlers(s);
  _initFearHandlers(s);
  _initBossLairHandlers(s);
  _initCoopHandlers(s);
  _initFarm2Handlers(s);
  _initXpdHandlers(s);
  _initMirrorHandlers(s);
  _initGuildWarHandlers(s);
}

// ── возврат в город после события ──────────────────────────────────────────
// Арена 3×3, Кровавая Башня, Страх, Сотрудничество и Элитная фарм-зона шлют
// одно и то же событие, когда сервер уже вернул игрока в город: здесь только
// догоняет картинка. Имя события осталось от «Битвы на смерть», которая его
// когда-то завела; самой битвы больше нет.
function _initReturnHandler(s) {
  s.on('deathBattleReturned', ({ x, y }) => {
    if (!player) return;
    if (typeof _teleportTo === 'function') _teleportTo(x, y, t('centralHall'));
    else { player.x = x; player.y = y; }
  });
}

// «Выйти» с этажа события — server/handlers2/modes.js 'eventLeave'.
function netEventLeave() { if (socket?.connected) socket.emit('eventLeave'); }

function netArena3Register()   { if (socket?.connected) socket.emit('arena3Register'); }
function netArena3Unregister() { if (socket?.connected) socket.emit('arena3Unregister'); }
function netArena3Sync()       { if (socket?.connected) socket.emit('arena3Sync'); }
// Sent once the result modal is closed — see closeArena3Result (js/ui.js).
function netArena3Return()     { if (socket?.connected) socket.emit('arena3Return'); }

// ── Арена Хаоса (бывшая 3х3) ─────────────────────────────────────────────────
// Бой — на обычном этаже (pvpArena, лабиринт). Обработчики ниже только
// ведут состояние и показ (js/chaos.js).
function _initArena3Handlers(s) {
  s.on('arena3State', (st) => {
    _a3State = {
      queued: st.queued || 0, needed: st.needed || 4, max: st.max || 20, live: !!st.live,
      minLevel: st.minLevel || 15, reward: st.reward || 10,
      gatherAt: st.gatherAt || 0, liveCount: st.liveCount || 0,
      maxAttempts: st.maxAttempts || _a3State.maxAttempts || 3,
      // Absent on the frequent queue pushes — keep whatever the last sync
      // told us rather than resetting the counter to "unknown" every time
      // somebody else joins the queue.
      attemptsLeft: st.attemptsLeft !== undefined ? st.attemptsLeft : _a3State.attemptsLeft,
      // 'idle' outside the 21:00–22:00 MSK window, 'reg' while it's open —
      // nextAt is the next window's open time, used for the countdown.
      phase: st.phase || 'idle', nextAt: st.nextAt || 0,
    };
    if (st.registered !== undefined) _a3Registered = !!st.registered;
    if (st.inMatch !== undefined) _a3InMatch = !!st.inMatch;
    if (typeof onArena3State === 'function') onArena3State();
  });

  s.on('arena3Registered', ({ registered, attemptsLeft }) => {
    _a3Registered = !!registered;
    if (attemptsLeft !== undefined) _a3State = { ..._a3State, attemptsLeft };
    if (typeof onArena3State === 'function') onArena3State();
  });

  s.on('arena3Error', ({ msg }) => {
    if (typeof _marketToast === 'function') _marketToast(msg || t('genericErrorLbl'), 'err');
  });

  // Арена Хаоса: в лабиринт, у всех равные статы (d.eq). Повторно приходит
  // после реконнекта (resumed) — тогда без заморозки, если бой уже идёт.
  s.on('arena3Started', (d = {}) => {
    if (!player) return;
    _a3InMatch = true;
    _a3Registered = false;
    _a3Team = null;
    _a3Mates = { A: [], B: [] };
    pvpMode = true;
    if (typeof chaosOnStarted === 'function') chaosOnStarted(d);
    const frozen = d.fightAt && d.fightAt > Date.now();
    _dbFightAt = frozen ? d.fightAt : 0;
    _a3RoundEndAt = frozen ? 0 : (d.roundEndAt || 0);
    if (typeof _teleportTo === 'function') _teleportTo(d.x, d.y, t('a3ArenaLbl'));
    else { player.x = d.x; player.y = d.y; }
    if (!d.resumed && typeof showEventBossBanner === 'function') showEventBossBanner(t('a3StartedMsg'), '#e8574f');
    if (!d.resumed && typeof Sound !== 'undefined') Sound.bossSpawn();
    if (frozen && typeof showDeathBattleFreeze === 'function') showDeathBattleFreeze(_dbFightAt);
    if (!frozen && _a3RoundEndAt && typeof showArena3Timer === 'function') showArena3Timer(_a3RoundEndAt);
    if (typeof onArena3State === 'function') onArena3State();
  });

  s.on('arena3Fight', ({ roundEndAt } = {}) => {
    _dbFightAt = 0;
    _a3RoundEndAt = roundEndAt || 0;
    if (typeof hideDeathBattleFreeze === 'function') hideDeathBattleFreeze();
    if (typeof showEventBossBanner === 'function') showEventBossBanner(t('dbFightMsg'), '#e8574f');
    if (typeof showArena3Timer === 'function') showArena3Timer(_a3RoundEndAt);
    if (typeof Sound !== 'undefined') Sound.bossSpawn();
  });

  s.on('arena3Score', (d) => {
    if (typeof chaosOnScore === 'function') chaosOnScore(d);
    if (typeof onArena3State === 'function') onArena3State();
  });
  // Лента убийств: «X убил Y» у всех участников.
  s.on('arena3Kill', (d) => { if (typeof chaosOnKill === 'function') chaosOnKill(d); });
  s.on('arena3Dead', (d) => { if (typeof chaosOnDead === 'function') chaosOnDead(d); });
  s.on('arena3Respawn', (d) => { if (typeof chaosOnRespawn === 'function') chaosOnRespawn(d); });
  s.on('arena3Bonuses', (d) => { if (typeof chaosOnBonuses === 'function') chaosOnBonuses(d); });
  s.on('arena3BonusTaken', (d) => { if (typeof chaosOnBonusTaken === 'function') chaosOnBonusTaken(d); });

  // Ушёл из боя сам (камень телепорта, переход) — сервер уже уводит.
  s.on('arena3Eliminated', ({ x, y } = {}) => {
    _dbFightAt = 0;
    _a3RoundEndAt = 0;
    _a3InMatch = false;
    if (typeof hideDeathBattleFreeze === 'function') hideDeathBattleFreeze();
    if (typeof hideArena3Timer === 'function') hideArena3Timer();
    if (typeof chaosReset === 'function') chaosReset();
    pvpMode = false;
    if (player && x != null && y != null) {
      if (typeof _teleportTo === 'function') _teleportTo(x, y, t('centralHall'));
      else { player.x = x; player.y = y; }
    }
    if (typeof showEventBossBanner === 'function') showEventBossBanner(t('a3Eliminated'), '#f07886');
    if (typeof onArena3State === 'function') onArena3State();
  });

  s.on('arena3Result', (d = {}) => {
    _a3InMatch = false;
    _a3Team = null;
    _a3Mates = { A: [], B: [] };
    _a3RoundEndAt = 0;
    _dbFightAt = 0;
    if (typeof hideDeathBattleFreeze === 'function') hideDeathBattleFreeze();
    if (typeof hideArena3Timer === 'function') hideArena3Timer();
    if (typeof chaosReset === 'function') chaosReset();
    pvpMode = false;
    // Баланс Liberty сервер присылает сам (nexumBalanceUpdate) — здесь не
    // прибавлять, иначе показало бы вдвое.
    if (typeof chaosShowResult === 'function') chaosShowResult(d);
    if (typeof netArena3Sync === 'function') netArena3Sync();
    if (typeof onArena3State === 'function') onArena3State();
  });

  s.on('nexumBalanceUpdate', ({ balance }) => {
    if (balance == null) return;
    window._nexumBalance = balance;
    if (player) player.nexumBalance = balance;
  });
}

function netTournamentRegister()   { if (socket?.connected) socket.emit('tournamentRegister'); }
function netTournamentUnregister() { if (socket?.connected) socket.emit('tournamentUnregister'); }
function netTournamentSync()       { if (socket?.connected) socket.emit('tournamentSync'); }
// Champions leaderboard for the standalone Турнир panel's "Рейтинг" tab —
// separate request from tournamentSync (that one's just phase/registration).
function netGetTournamentRating()  { if (socket?.connected) socket.emit('getTournamentRating'); }

// ── Турнир (32-player double elimination) ────────────────────────────────────
// Reuses the death-battle/arena3 freeze overlay (showDeathBattleFreeze) and
// arena3's own round-clock display (showArena3Timer) for the countdown and
// fight timer rather than a third copy of the same UI — see js/state.js's
// _trRoundEndAt comment.
function _initTournamentHandlers(s) {
  s.on('tournamentState', (st) => {
    _trState = {
      phase: st.phase || 'idle', nextAt: st.nextAt || 0,
      // `queued` is the head count (always a number); `registered` on this
      // same payload is a boolean the server overlays ONLY for sockets that
      // are themselves registered (see _trBroadcast, server/game/
      // tournament.js) — two different fields, never read as if they were one.
      queued: st.queued || 0, needed: st.needed || 32,
      live: !!st.live, minLevel: st.minLevel || 15,
      round: st.round || 0, totalRounds: st.totalRounds || 10,
      bracket: Array.isArray(st.bracket) ? st.bracket : [],
      gapEndAt: st.gapEndAt || 0,
    };
    if (st.registered !== undefined) _trRegistered = !!st.registered;
    if (st.inMatch !== undefined) _trInMatch = !!st.inMatch;
    // Only on a per-socket sync (tournamentSync, or the server's own push
    // after a reload — _trResumeOnLogin): a fresh page starts with _trAlive
    // false, and without this the between-round timer and the panel's
    // "you're in the bracket" never came back after a reload.
    if (st.inBracket !== undefined) _trAlive = !!st.inBracket || !!st.registered;
    // Between-round countdown: still alive in the bracket, not fighting right
    // now, and the server has a real gap end time — reuses the same on-screen
    // widget the live fight clock does (showArena3Timer/hideArena3Timer).
    // Never touched while _trInMatch is true so this can't stomp the fight
    // clock a tournamentState broadcast happens to land during — that one's
    // owned entirely by tournamentFight/tournamentMatchResult below.
    if (!_trInMatch) {
      if (_trAlive && _trState.gapEndAt > Date.now()) {
        if (typeof showArena3Timer === 'function') showArena3Timer(_trState.gapEndAt);
      } else if (typeof hideArena3Timer === 'function') {
        hideArena3Timer();
      }
    }
    if (typeof onTournamentState === 'function') onTournamentState();
  });

  s.on('tournamentRegistered', ({ registered }) => {
    _trRegistered = !!registered;
    _trAlive = !!registered;
    if (typeof onTournamentState === 'function') onTournamentState();
  });

  s.on('tournamentError', ({ msg }) => {
    if (typeof _marketToast === 'function') _marketToast(msg, 'err');
  });

  // The bracket has deployed this player's next match — mirrors
  // deathBattleStarted/arena3Started: the server has already moved this
  // connection onto the ring, healed it and switched PvP on.
  s.on('tournamentMatchStarted', ({ x, y, hp, opponent, fightAt, roundEndAt, round, totalRounds }) => {
    if (!player) return;
    _trInMatch = true;
    _trAlive = true;
    _trRegistered = false;
    _trOpponent = opponent || null;
    _trState = { ..._trState, round: round || _trState.round, totalRounds: totalRounds || _trState.totalRounds };
    _trRoundEndAt = 0; // countdown only starts once the freeze ends — see tournamentFight below
    if (hp) player.hp = hp;
    pvpMode = true;
    _dbFightAt = fightAt || 0;
    if (typeof _teleportTo === 'function') _teleportTo(x, y, t('trArenaLbl'));
    else { player.x = x; player.y = y; }
    if (typeof showEventBossBanner === 'function') showEventBossBanner(tVars('trRoundFmt', { n: round, total: totalRounds }), '#ffb020');
    if (typeof Sound !== 'undefined') Sound.bossSpawn();
    if (typeof showDeathBattleFreeze === 'function') showDeathBattleFreeze(_dbFightAt);
    if (typeof onTournamentState === 'function') onTournamentState();
  });

  s.on('tournamentFight', ({ roundEndAt } = {}) => {
    _dbFightAt = 0;
    _trRoundEndAt = roundEndAt || 0;
    if (typeof hideDeathBattleFreeze === 'function') hideDeathBattleFreeze();
    if (typeof showEventBossBanner === 'function') showEventBossBanner(t('dbFightMsg'), '#ffb020');
    if (typeof showArena3Timer === 'function') showArena3Timer(_trRoundEndAt);
    if (typeof Sound !== 'undefined') Sound.bossSpawn();
  });

  // This one match is over — win or lose, the bracket itself may still have
  // this player in it (a win drops to the next round, and even a loss in the
  // upper bracket only drops to the lower one) — tournamentEliminated/
  // tournamentChampion are the two events that actually end the run.
  s.on('tournamentMatchResult', ({ won, x, y }) => {
    _trInMatch = false;
    _trOpponent = null;
    _trRoundEndAt = 0;
    _dbFightAt = 0;
    if (typeof hideDeathBattleFreeze === 'function') hideDeathBattleFreeze();
    if (typeof hideArena3Timer === 'function') hideArena3Timer();
    pvpMode = false;
    if (player && x != null && y != null) {
      if (typeof _teleportTo === 'function') _teleportTo(x, y, t('centralHall'));
      else { player.x = x; player.y = y; }
    }
    if (typeof showEventBossBanner === 'function') {
      showEventBossBanner(won ? t('trWonRoundMsg') : t('dbFightMsg'), won ? '#8fc95c' : '#f07886');
    }
    if (typeof onTournamentState === 'function') onTournamentState();
  });

  s.on('tournamentEliminated', () => {
    _trAlive = false;
    _trInMatch = false;
    if (typeof showEventBossBanner === 'function') showEventBossBanner(t('trEliminatedMsg'), '#f07886');
    if (typeof onTournamentState === 'function') onTournamentState();
  });

  s.on('tournamentChampion', ({ champion }) => {
    _trAlive = false;
    _trInMatch = false;
    if (typeof showEventBossBanner === 'function') {
      showEventBossBanner(champion ? t('trChampionMsg') : t('trRunnerUpMsg'), champion ? '#ffd700' : '#f07886');
    }
    if (typeof onTournamentState === 'function') onTournamentState();
  });

  // Champions leaderboard — see netGetTournamentRating and the "Рейтинг" tab
  // of the standalone Турнир panel (js/ui.js).
  s.on('tournamentRatingData', (data) => {
    if (typeof onTournamentRatingData === 'function') onTournamentRatingData(data);
  });
  s.on('tournamentRatingError', ({ msg }) => {
    if (typeof onTournamentRatingError === 'function') onTournamentRatingError(msg);
  });
}

function netRace10Register()   { if (socket?.connected) socket.emit('race10Register'); }
function netRace10Unregister() { if (socket?.connected) socket.emit('race10Unregister'); }
function netRace10Sync()       { if (socket?.connected) socket.emit('race10Sync'); }
// Sent once the result modal is closed — see closeRace10Result (js/ui.js).
function netRace10Return()     { if (socket?.connected) socket.emit('race10Return'); }

// ── 10-Player Corridor Race (Забег) ──────────────────────────────────────────
// Same shape as the 3v3 handlers above, minus the team bookkeeping: everyone
// fights the same shared boss, so all that matters here is this client's own
// lane, its own damage tally, and whether it's still in the race.
function _initRace10Handlers(s) {
  s.on('race10State', (st) => {
    _race10State = {
      queued: st.queued || 0, needed: st.needed || 10, live: !!st.live,
      minLevel: st.minLevel || 10, reward: st.reward || 10, winReward: st.winReward || 30,
      maxAttempts: st.maxAttempts || _race10State.maxAttempts || 1,
      attemptsLeft: st.attemptsLeft !== undefined ? st.attemptsLeft : _race10State.attemptsLeft,
      // 'idle' outside the 20:30 MSK, 5-minute window, 'reg' while it's open —
      // nextAt is the next window's open time; startAt is when registration
      // closes and the run itself starts, used for the countdown while
      // phase is 'reg' (see _race10Model, js/ui.js).
      phase: st.phase || 'idle', nextAt: st.nextAt || 0, startAt: st.startAt || 0,
    };
    if (st.registered !== undefined) _race10Registered = !!st.registered;
    if (st.inMatch !== undefined) _race10InMatch = !!st.inMatch;
    if (typeof onRace10State === 'function') onRace10State();
  });

  s.on('race10Registered', ({ registered, attemptsLeft }) => {
    _race10Registered = !!registered;
    if (attemptsLeft !== undefined) _race10State = { ..._race10State, attemptsLeft };
    if (typeof onRace10State === 'function') onRace10State();
  });

  s.on('race10Error', ({ msg }) => {
    if (typeof _marketToast === 'function') _marketToast(msg || t('genericErrorLbl'), 'err');
  });

  s.on('race10Started', ({ x, y, hp, lane, fightAt }) => {
    if (!player) return;
    _race10InMatch = true;
    _race10Registered = false;
    _race10Lane = lane;
    _race10MyDamage = 0;
    _race10Portal = null;
    if (hp) player.hp = hp;
    _dbFightAt = fightAt || 0;   // same freeze overlay the death battle/3v3 use
    if (typeof _teleportTo === 'function') _teleportTo(x, y, t('race10ArenaLbl'));
    else { player.x = x; player.y = y; }
    if (typeof showEventBossBanner === 'function') showEventBossBanner(t('race10StartedMsg'), '#e8574f');
    if (typeof Sound !== 'undefined') Sound.bossSpawn();
    if (typeof showDeathBattleFreeze === 'function') showDeathBattleFreeze(_dbFightAt);
    // The boss shares the world event boss's look but needs its own sprite
    // entry (js/sprites.js race10_boss) — see the eid comment in
    // spawnRaceBoss (server/game/Room.js). Nothing else preloads it.
    if (typeof loadEnemySprites === 'function') loadEnemySprites('race10_boss');
    if (typeof onRace10State === 'function') onRace10State();
  });

  // Игрок зашёл в комнату, где открылся портал к боссу (_race10Sweep,
  // server/game/race10.js). Шаг в него — и сервер перенесёт к боссу.
  s.on('race10Portal', ({ x, y }) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    _race10Portal = { x, y };
    if (typeof showEventBossBanner === 'function') showEventBossBanner(t('race10PortalFoundMsg'), '#e8574f');
  });

  // Шагнул в портал — сервер перенёс в комнату босса (_race10ReachBoss,
  // server/game/race10.js).
  s.on('race10ReachedBoss', ({ x, y }) => {
    if (!player) return;
    _race10Portal = null;
    if (typeof _teleportTo === 'function') _teleportTo(x, y, t('race10ArenaLbl'));
    else { player.x = x; player.y = y; }
    if (typeof showEventBossBanner === 'function') showEventBossBanner(t('race10ReachedBossMsg'), '#e8574f');
  });

  s.on('race10Fight', () => {
    _dbFightAt = 0;
    if (typeof hideDeathBattleFreeze === 'function') hideDeathBattleFreeze();
    if (typeof showEventBossBanner === 'function') showEventBossBanner(t('dbFightMsg'), '#e8574f');
    if (typeof Sound !== 'undefined') Sound.bossSpawn();
  });

  // Live feedback while fighting the shared boss — this client's own tally
  // and rank among however many are still hitting it.
  s.on('race10Score', ({ myDamage, rank, total }) => {
    _race10MyDamage = myDamage || 0;
    if (typeof onRace10Score === 'function') onRace10Score(rank || 0, total || 0);
  });

  // Knocked out (died anywhere in the lane): the generic death/respawn flow
  // already moved the player back to the hub — this is purely the "you're
  // out of the race" notice.
  s.on('race10Eliminated', () => {
    _race10InMatch = false;
    _race10Portal = null;
    if (typeof showEventBossBanner === 'function') showEventBossBanner(t('race10Eliminated'), '#f07886');
    if (typeof onRace10State === 'function') onRace10State();
  });

  s.on('race10Result', ({ won, winnerName, myDamage, timedOut, reward, items }) => {
    _race10InMatch = false;
    _race10Lane = null;
    _race10Portal = null;
    _dbFightAt = 0;
    if (typeof hideDeathBattleFreeze === 'function') hideDeathBattleFreeze();
    // No local balance bump here — same reasoning as arena3Result above: the
    // server's _race10GrantWin already sent an authoritative
    // 'nexumBalanceUpdate' for this reward, so adding it again double-counted
    // the win client-side.
    if (typeof showRace10Result === 'function') showRace10Result(!!won, winnerName, myDamage || 0, !!timedOut, reward || 0, items || []);
    if (typeof netRace10Sync === 'function') netRace10Sync();
    if (typeof onRace10State === 'function') onRace10State();
  });
}

// ── Война гильдий (Guild War) ────────────────────────────────────────────────
// No queue/registration like race10/arena3 above — the zone is an open walk-in
// (see js/game.js's _gwPad), so the only live pushes are the phase/ownership
// state itself, a capture announcement, and a generic action-refused error
// (no clan, or trying to hit your own tower).
function _initGuildWarHandlers(s) {
  s.on('guildWarState', (st) => {
    _gwState = { ..._gwState, ...st };
    _gwPhase = _gwState.phase;
    if (typeof onGuildWarState === 'function') onGuildWarState();
  });

  s.on('guildWarCaptured', ({ tower, newOwnerClanName, newOwnerClanIcon, prevOwnerClanName, dmgTop }) => {
    if (typeof showGuildWarCapturedBanner === 'function') {
      showGuildWarCapturedBanner(newOwnerClanName, newOwnerClanIcon, prevOwnerClanName, tower, dmgTop);
    }
  });

  // Бои гильдий на равных: сервер выставил статы 30 000 БМ (Room tick).
  s.on('gwEq', ({ eq, hp } = {}) => {
    if (typeof gwOnEq === 'function') gwOnEq(eq, hp);
  });

  s.on('guildWarVictory', ({ clanName } = {}) => {
    if (typeof showGuildWarVictoryBanner === 'function') showGuildWarVictoryBanner(clanName);
  });

  s.on('guildWarError', ({ msg }) => {
    if (typeof _marketToast === 'function') _marketToast(msg || t('genericErrorLbl'), 'err');
  });

  // Guild War drives pvpMode off live position server-side (Room.js's tick
  // loop) the instant a player crosses the zone bounds, in either direction —
  // no toggle press, no deploy event, nothing else client-side ever sets it
  // for this zone. Mirror it here so combat actually works the moment
  // everyone lands, instead of only for whoever happened to already have
  // pvpMode on from a manual toggle before walking in.
  s.on('pvpModeSync', ({ pvpMode: mode, offAt }) => {
    pvpMode = !!mode;
    if (offAt) pvpOffAt = Number(offAt) || 0;
    if (!pvpMode && targetIsPlayer) { targetId = null; targetIsPlayer = false; }
  });
  // Карма (server/karma.js): число над кнопкой ПК и запрет её выключить.
  s.on('karmaSync', ({ karma } = {}) => {
    const was = playerKarma;
    playerKarma = Math.max(0, Number(karma) || 0);
    if (playerKarma > 0) pvpMode = true;
    if (was > 0 && playerKarma === 0 && player && typeof dmgNum === 'function' && state === 'playing') {
      dmgNum(player.x, player.y - 50, 'Карма смыта — ПК можно выключить', '#7ee0c0');
    }
    if (was === 0 && playerKarma > 0 && typeof _marketToast === 'function') {
      _marketToast(`Карма ${playerKarma}: ПК не выключить, телепорты и выход из локации закрыты, монстры не дают опыта и дропа, пока она не смоется (−1 за каждого монстра)`, 'err');
    }
  });
  // Выпавший с кармического игрока предмет — обоим.
  s.on('pkDrop', ({ lost, name, by, from } = {}) => {
    if (typeof _marketToast !== 'function') return;
    _marketToast(lost ? `С вас выпало: ${name}${by ? ' — забрал ' + by : ''}` : `Вы забрали ${name}${from ? ' у ' + from : ''}`, lost ? 'err' : 'ok');
  });
}

function netFearEnter()  { if (socket?.connected) socket.emit('fearEnter'); }
function netFearSync()   { if (socket?.connected) socket.emit('fearSync'); }
// Sent once the result banner has been shown for a cleared run — see the
// fearFinished handler below. Same round-trip race10Return/arena3Return use:
// the server already moved this player back to the hub when the run ended,
// this just makes the client catch up visually.
function netFearReturn() { if (socket?.connected) socket.emit('fearReturn'); }

// ── Страх (Fear) ─────────────────────────────────────────────────────────────
// On-demand, solo wave-survival instance: entering IS starting (fearStarted),
// so unlike arena3/race10 above there is no separate register/queue step.
function _initFearHandlers(s) {
  s.on('fearState', (st) => {
    _fearState = {
      maxAttempts: st.maxAttempts || _fearState.maxAttempts || 2,
      maxWave: st.maxWave || _fearState.maxWave || 59,
      minLevel: st.minLevel || _fearState.minLevel || 10,
      attemptsLeft: st.attemptsLeft !== undefined ? st.attemptsLeft : _fearState.attemptsLeft,
    };
    _fearInRun = !!st.inRun;
    _fearWave = st.wave || 0;
    if (typeof onFearState === 'function') onFearState();
  });

  s.on('fearError', ({ msg }) => {
    if (typeof _marketToast === 'function') _marketToast(msg || t('genericErrorLbl'), 'err');
  });

  s.on('fearStarted', ({ x, y, hp, maxWave, attemptsLeft, readyAt }) => {
    if (!player) return;
    _fearInRun = true;
    // Wave 1 doesn't actually spawn until readyAt (FEAR_START_DELAY_MS after
    // entry — see server's fearEnter); wave stays 0 until the fearWave event
    // below confirms it's really up.
    _fearWave = 0;
    if (maxWave) _fearState = { ..._fearState, maxWave };
    if (attemptsLeft !== undefined) _fearState = { ..._fearState, attemptsLeft };
    if (hp) player.hp = hp;
    if (typeof _teleportTo === 'function') _teleportTo(x, y, t('fearLbl'));
    else { player.x = x; player.y = y; }
    // Unlike deathBattle/race10/arena3 — which all sit behind a registration
    // window, giving the player time to close this panel themselves before
    // anything actually happens — clicking "Войти" here teleports the
    // player into Fear right away. Left open, the near-opaque #events-panel
    // (97% alpha, z-index 120) would still cover the whole screen for the
    // readyAt grace window, so close it up front and show the same
    // freeze-countdown overlay Death Battle uses instead — wave 1 (and its
    // banner/sound) only fires for real once the fearWave event below
    // arrives.
    if (typeof closeEventsPanel === 'function') closeEventsPanel();
    if (readyAt && typeof showFearCountdown === 'function') showFearCountdown(readyAt);
    if (typeof onFearState === 'function') onFearState();
  });

  // The previous wave fell and the next one just spawned in the same lane —
  // a HUD update only, no teleport: the player stays exactly where they are.
  // Also fires for wave 1 itself once the post-entry grace window elapses
  // (see fearStarted above), which is why the countdown overlay is hidden
  // and the spawn banner/sound played here rather than at fearStarted.
  s.on('fearWave', ({ wave, maxWave }) => {
    _fearWave = wave || 0;
    if (maxWave) _fearState = { ..._fearState, maxWave };
    if (typeof hideFearCountdown === 'function') hideFearCountdown();
    if (typeof showEventBossBanner === 'function') showEventBossBanner(tVars('fearWaveMsg', { wave: _fearWave, max: _fearState.maxWave }), '#8a3ffc');
    if (typeof Sound !== 'undefined') Sound.bossSpawn();
    if (typeof onFearState === 'function') onFearState();
  });

  // Run over — either died mid-wave (cleared: false) or beat FEAR_MAX_WAVE
  // (cleared: true). A death already sends the player home through the
  // generic death/respawn flow (js/game.js's respawnPlayer), so only the
  // "cleared" case still needs an explicit return trip.
  s.on('fearFinished', ({ cleared, wave }) => {
    _fearInRun = false;
    _fearWave = 0;
    if (typeof hideFearCountdown === 'function') hideFearCountdown();
    const msg = cleared ? t('fearClearedMsg') : tVars('fearDiedMsg', { wave: wave || 0, max: _fearState.maxWave });
    if (typeof showEventBossBanner === 'function') showEventBossBanner(msg, cleared ? '#ffd18a' : '#f07886');
    if (cleared && typeof netFearReturn === 'function') netFearReturn();
    if (typeof netFearSync === 'function') netFearSync();
    if (typeof onFearState === 'function') onFearState();
  });
}

// ── Логово боссов ────────────────────────────────────────────────────────────
// Fear's private hall with one chosen boss in it. Entering and dying are free;
// only a kill is limited (one a day), and the reward comes with
// bossLairFinished. The way home after a kill is the same fearReturn.
function netBossLairSync()       { if (socket?.connected) socket.emit('bossLairSync'); }
function netBossLairEnter(level) { if (socket?.connected) socket.emit('bossLairEnter', { level }); }

function _initBossLairHandlers(s) {
  s.on('bossLairState', (st) => {
    _bossLairState = {
      levels: Array.isArray(st.levels) && st.levels.length ? st.levels : _bossLairState.levels,
      minLevel: st.minLevel || _bossLairState.minLevel,
      maxKills: st.maxKills || _bossLairState.maxKills,
      killsLeft: st.killsLeft !== undefined ? st.killsLeft : _bossLairState.killsLeft,
      maxKilled: st.maxKilled !== undefined ? st.maxKilled : (_bossLairState.maxKilled || 0),
    };
    _bossLairInRun = !!st.inRun;
    _bossLairLevel = st.level || 0;
    if (!_bossLairInRun) _bossLairUp = false;
    if (typeof onBossLairState === 'function') onBossLairState();
  });

  s.on('bossLairError', ({ msg }) => {
    if (typeof _marketToast === 'function') _marketToast(msg || t('genericErrorLbl'), 'err');
  });

  // In the hall; the boss appears after readyAt (same countdown as Fear).
  s.on('bossLairStarted', ({ x, y, hp, level, readyAt }) => {
    if (!player) return;
    _bossLairInRun = true;
    _bossLairLevel = level || 0;
    _bossLairUp = false;
    if (hp) player.hp = hp;
    if (typeof _teleportTo === 'function') _teleportTo(x, y, t('bossLairTab'));
    else { player.x = x; player.y = y; }
    if (typeof closeEventsPanel === 'function') closeEventsPanel();
    if (readyAt && typeof showFreezeCountdown === 'function') showFreezeCountdown(readyAt, t('bossLairFreezeLbl'));
    if (typeof onBossLairState === 'function') onBossLairState();
  });

  s.on('bossLairBoss', ({ level }) => {
    _bossLairUp = true;
    if (level) _bossLairLevel = level;
    if (typeof hideFreezeCountdown === 'function') hideFreezeCountdown();
    if (typeof showEventBossBanner === 'function') showEventBossBanner(tVars('bossLairBossMsg', { n: _bossLairLevel }), '#e5484d');
    if (typeof Sound !== 'undefined') Sound.bossSpawn();
    if (typeof onBossLairState === 'function') onBossLairState();
  });

  // Fight over: killed it (cleared, with the reward the server actually paid)
  // or died / left. A death goes home through the generic respawn flow, so
  // only a kill needs the explicit trip back.
  s.on('bossLairFinished', ({ cleared, level, reward }) => {
    _bossLairInRun = false; _bossLairUp = false;
    const lvl = level || _bossLairLevel;
    _bossLairLevel = 0;
    if (typeof hideFreezeCountdown === 'function') hideFreezeCountdown();
    if (cleared && typeof showBossLairResult === 'function') showBossLairResult(lvl, reward);
    else if (typeof showEventBossBanner === 'function') showEventBossBanner(tVars('bossLairDiedMsg', { n: lvl }), '#f07886');
    if (cleared && typeof netFearReturn === 'function') netFearReturn();
    netBossLairSync();
    if (typeof onBossLairState === 'function') onBossLairState();
  });
}

function netCoopSync()   { if (socket?.connected) socket.emit('coopSync'); }
// Same round-trip fearReturn uses — the server already moved this player
// back to the hub when the run ended, this just makes the client catch up
// visually.
function netCoopReturn() { if (socket?.connected) socket.emit('coopReturn'); }

// ── Сотрудничество (Coop) group lobby ────────────────────────────────────────
// Create a group (becoming its leader), join someone else's open one, the
// leader kicking the current member back out, either side leaving on their
// own, and — leader only — actually launching the run. No random pairing.
function netCoopGroupCreate() { if (socket?.connected) socket.emit('coopGroupCreate'); }
function netCoopGroupJoin(leaderId) { if (socket?.connected) socket.emit('coopGroupJoin', { leaderId }); }
function netCoopGroupKick()   { if (socket?.connected) socket.emit('coopGroupKick'); }
function netCoopGroupLeave()  { if (socket?.connected) socket.emit('coopGroupLeave'); }
function netCoopGroupStart()  { if (socket?.connected) socket.emit('coopGroupStart'); }

// Итог награды за босса — см. coopBossReward ниже. _coopReward — то же самое
// целиком, для окна итога (showCoopResult, js/ui.js).
let _coopRewardMsg = '';
let _coopReward = null;
function _initCoopHandlers(s) {
  s.on('coopState', (st) => {
    _coopState = {
      maxAttempts: st.maxAttempts || _coopState.maxAttempts || 1,
      maxStage: st.maxStage || _coopState.maxStage || 8,
      minLevel: st.minLevel != null ? st.minLevel : (_coopState.minLevel || 10),
      attemptsLeft: st.attemptsLeft !== undefined ? st.attemptsLeft : _coopState.attemptsLeft,
    };
    _coopInRun = !!st.inRun;
    _coopStageNo = st.stage || 0;
    if (typeof onCoopState === 'function') onCoopState();
  });

  s.on('coopError', ({ msg }) => {
    if (typeof _marketToast === 'function') _marketToast(msg || t('genericErrorLbl'), 'err');
  });

  // Full snapshot of THIS account's group membership — sent after every
  // create/join/kick/leave, and once on coopSync. reason is only present
  // when the recipient didn't trigger the change themselves (kicked, or the
  // leader dissolved the group), so a toast can explain what happened.
  s.on('coopGroupState', (st) => {
    _coopGroup = st && st.inGroup ? st : null;
    if (st && st.reason && typeof _marketToast === 'function') {
      const msg = st.reason === 'kicked' ? t('coopGroupKickedMsg') : t('coopGroupDissolvedMsg');
      _marketToast(msg, 'err');
    }
    if (typeof onCoopState === 'function') onCoopState();
  });

  // The joinable lobby list — every open group, not just this account's own.
  s.on('coopGroupList', ({ groups }) => {
    _coopOpenGroups = groups || [];
    if (typeof onCoopState === 'function') onCoopState();
  });

  s.on('coopStarted', ({ x, y, hp, maxStage, attemptsLeft, readyAt }) => {
    if (!player) return;
    _coopInRun = true;
    _coopGroup = null;
    // Stage 1 doesn't actually spawn until readyAt (COOP_START_DELAY_MS
    // after both entered) — stage stays 0 until the coopStage event below
    // confirms it's really up.
    _coopStageNo = 0;
    if (maxStage) _coopState = { ..._coopState, maxStage };
    if (attemptsLeft !== undefined) _coopState = { ..._coopState, attemptsLeft };
    if (hp) player.hp = hp;
    if (typeof _teleportTo === 'function') _teleportTo(x, y, t('coopLbl'));
    else { player.x = x; player.y = y; }
    // Same reasoning as fearStarted above — close the events panel and show
    // the freeze-countdown overlay for the entry grace window.
    if (typeof closeEventsPanel === 'function') closeEventsPanel();
    if (readyAt && typeof showCoopCountdown === 'function') showCoopCountdown(readyAt);
    if (typeof onCoopState === 'function') onCoopState();
  });

  // A stage just spawned in both lanes at once (stage 1, or the next one
  // after both partners cleared the last) — a HUD update only, no teleport:
  // the player stays exactly where they are, same as fearWave.
  s.on('coopStage', ({ stage, maxStage }) => {
    _coopStageNo = stage || 0;
    if (maxStage) _coopState = { ..._coopState, maxStage };
    if (typeof hideCoopCountdown === 'function') hideCoopCountdown();
    if (typeof showEventBossBanner === 'function') showEventBossBanner(tVars('coopStageMsg', { stage: _coopStageNo, max: _coopState.maxStage }), '#8fd6ff');
    if (typeof Sound !== 'undefined') Sound.bossSpawn();
    if (typeof onCoopState === 'function') onCoopState();
  });

  // This lane cleared its current stage first — waiting on the partner's
  // own lane before the next one opens.
  s.on('coopWaitingPartner', () => {
    if (typeof showEventBossBanner === 'function') showEventBossBanner(t('coopWaitingPartnerMsg'), '#8fd6ff');
  });

  // Both lanes cleared the last stage — the shared boss is up. No further
  // coopStage event follows this (there's no stage 9), so bump _coopStageNo
  // past the last stage here directly — it's what _isCoopBarrierBlocked
  // (js/game.js) reads to drop the barrier guarding the boss room's entrance.
  s.on('coopBossSpawned', () => {
    _coopStageNo = (_coopState.maxStage || 8) + 1;
    if (typeof showEventBossBanner === 'function') showEventBossBanner(t('coopBossSpawnedMsg'), '#ffd18a');
    if (typeof Sound !== 'undefined') Sound.bossSpawn();
  });

  // The boss fell — one of the two participants (winnerId) won the fixed
  // reward. coopFinished (below) follows right behind this for both.
  //
  // Баннер здесь больше не показывается: coopFinished приходит следом и
  // затирал его раньше, чем его успевали прочитать, — победитель не видел, что
  // выиграл, проигравший — почему остался без награды. Итог запоминается и
  // показывается баннером coopFinished, а то, что не влезло, — отдельным
  // уведомлением.
  s.on('coopBossReward', ({ winnerId, winnerName, nexum, items, missed, failed } = {}) => {
    const won = winnerId === socket.id;
    const nameOf = (id) => {
      const def = typeof _anyItemDef === 'function' ? _anyItemDef(id) : null;
      return (def && def.name) || id;
    };
    const list = (arr) => (arr || []).map(it => nameOf(it.id) + ((it.qty || 1) > 1 ? ' ×' + it.qty : '')).join(', ');
    if (!won) {
      _coopRewardMsg = winnerName
        ? tVars('coopBossLostNamedMsg', { name: winnerName })
        : t('coopBossLostMsg');
    } else if (failed) {
      _coopRewardMsg = t('coopBossRewardFailedMsg');
    } else {
      const got = [nexum ? '+' + nexum + ' Liberty' : '', list(items)].filter(Boolean).join(', ');
      _coopRewardMsg = got ? tVars('coopBossWonListMsg', { list: got }) : t('coopBossWonMsg');
    }
    _coopReward = { won, winnerName, nexum, items: items || [], missed: missed || [], failed: !!failed };
  });

  // Run over — either died mid-stage (cleared: false) or beat the boss
  // (cleared: true). A death already sends the player home through the
  // generic death/respawn flow (js/game.js's respawnPlayer), so only the
  // "cleared" case still needs an explicit return trip.
  // Напарник потерял связь — место держится 45 с (server/game/coop.js,
  // _coopHoldOnDisconnect); вернулся — забег идёт дальше.
  s.on('coopPartnerAway', ({ sec } = {}) => {
    if (typeof showEventBossBanner === 'function') showEventBossBanner(tVars('coopPartnerAwayMsg', { sec: sec || 45 }), '#ffcf6b');
  });
  s.on('coopPartnerBack', () => {
    if (typeof showEventBossBanner === 'function') showEventBossBanner(t('coopPartnerBackMsg'), '#8ff0c0');
  });

  s.on('coopFinished', ({ cleared, reason, refunded }) => {
    _coopInRun = false;
    _coopStageNo = 0;
    if (typeof hideCoopCountdown === 'function') hideCoopCountdown();
    const msg = cleared
      ? (_coopRewardMsg ? t('coopClearedMsg') + ' ' + _coopRewardMsg : t('coopClearedMsg'))
      : (reason === 'left' ? t('coopPartnerLeftMsg') : t('coopDiedMsg'))
        + (refunded ? ' ' + t('coopRefundedMsg') : '');
    _coopRewardMsg = '';
    // Победа с известным итогом — окном (кто получил и что именно); всё
    // остальное — баннером, как и было.
    if (cleared && _coopReward && typeof showCoopResult === 'function') showCoopResult(_coopReward);
    else if (typeof showEventBossBanner === 'function') showEventBossBanner(msg, cleared ? '#ffd18a' : '#f07886');
    _coopReward = null;
    if (cleared && typeof netCoopReturn === 'function') netCoopReturn();
    if (typeof netCoopSync === 'function') netCoopSync();
    if (typeof onCoopState === 'function') onCoopState();
  });
}

function netFarm2Sync()   { if (socket?.connected) socket.emit('farm2Sync'); }
// Same round-trip coopReturn uses — the server already moved this player
// back to the hub when the run ended, this just makes the client catch up
// visually.
function netFarm2Return() { if (socket?.connected) socket.emit('farm2Return'); }

// ── Элитная фарм-зона group lobby ────────────────────────────────────────────
// Same shape as Coop's own group lobby above, just FARM2_PARTY_SIZE seats
// (leader + up to 2 members) instead of 2, and farm2GroupKick takes WHICH
// member to boot since there can be more than one.
function netFarm2GroupCreate() { if (socket?.connected) socket.emit('farm2GroupCreate'); }
function netFarm2GroupJoin(leaderId) { if (socket?.connected) socket.emit('farm2GroupJoin', { leaderId }); }
function netFarm2GroupKick(memberId) { if (socket?.connected) socket.emit('farm2GroupKick', { memberId }); }
function netFarm2GroupLeave()  { if (socket?.connected) socket.emit('farm2GroupLeave'); }
function netFarm2GroupStart()  { if (socket?.connected) socket.emit('farm2GroupStart'); }

// ── Подземелье опыта (server/handlers2/xpdungeon.js) ─────────────────────────
function netXpdSync()        { if (socket?.connected) socket.emit('xpdSync'); }
function netXpdReturn()      { if (socket?.connected) socket.emit('xpdReturn'); }
function netMirrorSync()     { if (socket?.connected) socket.emit('mirrorSync'); }
function netMirrorGroupCreate()      { if (socket?.connected) socket.emit('mirrorGroupCreate'); }
function netMirrorGroupJoin(leaderId) { if (socket?.connected) socket.emit('mirrorGroupJoin', { leaderId }); }
function netMirrorGroupKick(memberId) { if (socket?.connected) socket.emit('mirrorGroupKick', { memberId }); }
function netMirrorGroupLeave()       { if (socket?.connected) socket.emit('mirrorGroupLeave'); }
function netMirrorGroupStart()       { if (socket?.connected) socket.emit('mirrorGroupStart'); }
function netMirrorLeave()    { if (socket?.connected) socket.emit('mirrorLeave'); }

// ── Зеркальный зал ───────────────────────────────────────────────────────
function _mirApplyRun(st) {
  if (!st) return;
  if (st.round != null) _mirRound = Math.max(0, st.round);
  if (st.maxRound) _mirMaxRound = st.maxRound;
  if (st.endsAt) _mirEndsAt = st.endsAt;
  if (Number.isFinite(st.now)) _mirSkew = st.now - Date.now();
  if (st.fighting != null) _mirFighting = !!st.fighting;
}
function _mirItemsText(items) {
  return (items || []).map(it => `${it.name || it.id} ×${it.qty}`).join(', ');
}
function _initMirrorHandlers(s) {
  s.on('mirrorState', (st = {}) => {
    _mirState = { ..._mirState, ...st };
    _mirInRun = !!st.inRun;
    if (st.inRun) _mirApplyRun(st);
    if (typeof onMirrorState === 'function') onMirrorState();
  });
  s.on('mirrorGroupState', (st) => {
    _mirGroup = st && st.inGroup ? st : null;
    if (st && st.reason && typeof _marketToast === 'function') {
      _marketToast(st.reason === 'kicked' ? t('farm2GroupKickedMsg') : t('farm2GroupDissolvedMsg'), 'err');
    }
    if (typeof onMirrorState === 'function') onMirrorState();
  });
  s.on('mirrorGroupList', ({ groups } = {}) => {
    _mirOpenGroups = groups || [];
    if (typeof onMirrorState === 'function') onMirrorState();
  });
  s.on('mirrorError', ({ msg } = {}) => {
    if (typeof _marketToast === 'function') _marketToast(msg || t('genericErrorLbl'), 'err');
  });
  s.on('mirrorStarted', (st = {}) => {
    if (!player) return;
    _mirInRun = true;
    _mirGroup = null;
    _mirApplyRun(st);
    _mirRound = 0;
    _mirFighting = false;
    if (st.attemptsLeft != null) _mirState = { ..._mirState, attemptsLeft: st.attemptsLeft };
    if (st.hp) player.hp = st.hp;
    if (typeof _teleportTo === 'function') _teleportTo(st.x, st.y, t('mirrorTab'));
    else { player.x = st.x; player.y = st.y; }
    if (typeof closeEventsPanel === 'function') closeEventsPanel();
    if (typeof showEventBossBanner === 'function') showEventBossBanner(t('mirrorStartMsg'), '#b9c7ff');
    if (typeof onMirrorState === 'function') onMirrorState();
  });
  s.on('mirrorRound', (st = {}) => {
    _mirApplyRun(st);
    _mirFighting = true;
    if (typeof showEventBossBanner === 'function') {
      showEventBossBanner(tVars('mirrorRoundFmt', { n: st.round, max: st.maxRound }), '#b9c7ff');
    }
    if (typeof Sound !== 'undefined' && Sound.bossSpawn) Sound.bossSpawn();
  });
  s.on('mirrorCleared', ({ round, maxRound, last } = {}) => {
    _mirFighting = false;
    if (typeof showEventBossBanner === 'function') {
      showEventBossBanner(last ? t('mirrorAllClearedMsg') : tVars('mirrorClearedFmt', { n: round, max: maxRound }), '#9be37a');
    }
  });
  s.on('mirrorReward', ({ items, missed } = {}) => {
    if (items && items.length && typeof _marketToast === 'function') _marketToast(`${t('mirrorRewardLbl')}: ${_mirItemsText(items)}`, 'ok');
    if (missed && missed.length && typeof _marketToast === 'function') _marketToast(t('mirrorBagFullMsg'), 'err');
  });
  s.on('mirrorFinished', ({ reason, cleared, maxRound, rewards, x, y } = {}) => {
    _mirInRun = false;
    _mirFighting = false;
    _mirEndsAt = 0;
    if (player && Number.isFinite(x) && Number.isFinite(y) && typeof _teleportTo === 'function') _teleportTo(x, y);
    const key = reason === 'cleared' ? 'mirrorEndCleared' : reason === 'time' ? 'mirrorEndTime'
      : reason === 'dead' ? 'mirrorEndDead' : reason === 'wiped' ? 'mirrorEndWiped' : 'mirrorEndLeft';
    const got = rewards && rewards.length ? ` · ${_mirItemsText(rewards)}` : '';
    if (typeof _marketToast === 'function') {
      _marketToast(`${tVars(key, { n: cleared || 0, max: maxRound || _mirMaxRound })}${got}`, reason === 'cleared' ? 'ok' : 'err');
    }
    netMirrorSync();
  });
}
function netXpdGroupCreate() { if (socket?.connected) socket.emit('xpdGroupCreate'); }
function netXpdGroupJoin(leaderId) { if (socket?.connected) socket.emit('xpdGroupJoin', { leaderId }); }
function netXpdGroupKick(memberId) { if (socket?.connected) socket.emit('xpdGroupKick', { memberId }); }
function netXpdGroupLeave()  { if (socket?.connected) socket.emit('xpdGroupLeave'); }
function netXpdGroupStart()  { if (socket?.connected) socket.emit('xpdGroupStart'); }

function _initXpdHandlers(s) {
  s.on('xpdState', (st = {}) => {
    _xpdState = { ..._xpdState, ...Object.fromEntries(Object.entries(st).filter(([k, v]) =>
      ['entryLevel', 'partySize', 'durationS', 'xpPerKill', 'mobLevel', 'mobs', 'respawnS', 'maxAttempts', 'attemptsLeft'].includes(k) && v != null)) };
    _xpdInRun = !!st.inRun;
    if (st.inRun && st.endsAt) {
      _xpdEndsAt = st.endsAt;
      if (Number.isFinite(st.now)) _xpdSkew = st.now - Date.now();
    }
    if (typeof onXpdState === 'function') onXpdState();
  });
  s.on('xpdError', ({ msg } = {}) => {
    if (typeof _marketToast === 'function') _marketToast(msg || t('genericErrorLbl'), 'err');
  });
  s.on('xpdGroupState', (st) => {
    _xpdGroup = st && st.inGroup ? st : null;
    if (st && st.reason && typeof _marketToast === 'function') {
      _marketToast(st.reason === 'kicked' ? t('farm2GroupKickedMsg') : t('farm2GroupDissolvedMsg'), 'err');
    }
    if (typeof onXpdState === 'function') onXpdState();
  });
  s.on('xpdGroupList', ({ groups } = {}) => {
    _xpdOpenGroups = groups || [];
    if (typeof onXpdState === 'function') onXpdState();
  });
  s.on('xpdStarted', ({ x, y, hp, endsAt, now, attemptsLeft } = {}) => {
    if (!player) return;
    if (attemptsLeft != null) _xpdState = { ..._xpdState, attemptsLeft };
    _xpdInRun = true;
    _xpdGroup = null;
    _xpdEndsAt = endsAt || 0;
    if (Number.isFinite(now)) _xpdSkew = now - Date.now();
    if (hp) player.hp = hp;
    if (typeof _teleportTo === 'function') _teleportTo(x, y, t('xpdTab'));
    else { player.x = x; player.y = y; }
    if (typeof closeEventsPanel === 'function') closeEventsPanel();
    if (typeof showEventBossBanner === 'function') showEventBossBanner(t('xpdStartMsg'), '#9be37a');
    if (typeof onXpdState === 'function') onXpdState();
  });
  s.on('xpdFinished', ({ reason } = {}) => {
    _xpdInRun = false;
    _xpdEndsAt = 0;
    if (reason === 'time' && typeof showEventBossBanner === 'function') showEventBossBanner(t('xpdTimeUpMsg'), '#9be37a');
    netXpdReturn();
    netXpdSync();
    if (typeof onXpdState === 'function') onXpdState();
  });
}

function _initFarm2Handlers(s) {
  s.on('farm2State', (st) => {
    _farm2State = {
      entryLevel: st.entryLevel != null ? st.entryLevel : (_farm2State.entryLevel || 30),
      partySize: st.partySize || _farm2State.partySize || 3,
      dailyMinutes: st.dailyMinutes || _farm2State.dailyMinutes || 120,
      minutesLeft: st.minutesLeft !== undefined ? st.minutesLeft : _farm2State.minutesLeft,
    };
    _farm2InRun = !!st.inRun;
    if (typeof onFarm2State === 'function') onFarm2State();
  });

  s.on('farm2Error', ({ msg }) => {
    if (typeof _marketToast === 'function') _marketToast(msg || t('genericErrorLbl'), 'err');
  });

  // Full snapshot of THIS account's group membership — sent after every
  // create/join/kick/leave, and once on farm2Sync. reason is only present
  // when the recipient didn't trigger the change themselves (kicked, or the
  // leader dissolved the group), so a toast can explain what happened.
  s.on('farm2GroupState', (st) => {
    _farm2Group = st && st.inGroup ? st : null;
    if (st && st.reason && typeof _marketToast === 'function') {
      const msg = st.reason === 'kicked' ? t('farm2GroupKickedMsg') : t('farm2GroupDissolvedMsg');
      _marketToast(msg, 'err');
    }
    if (typeof onFarm2State === 'function') onFarm2State();
  });

  // The joinable lobby list — every open group, not just this account's own.
  s.on('farm2GroupList', ({ groups }) => {
    _farm2OpenGroups = groups || [];
    if (typeof onFarm2State === 'function') onFarm2State();
  });

  s.on('farm2Started', ({ x, y, hp, minutesLeft }) => {
    if (!player) return;
    _farm2InRun = true;
    _farm2Group = null;
    if (minutesLeft !== undefined) _farm2State = { ..._farm2State, minutesLeft };
    if (hp) player.hp = hp;
    if (typeof _teleportTo === 'function') _teleportTo(x, y, t('farm2Lbl'));
    else { player.x = x; player.y = y; }
    if (typeof closeEventsPanel === 'function') closeEventsPanel();
    if (typeof onFarm2State === 'function') onFarm2State();
  });

  // The run ended without this connection choosing to leave — either the
  // per-day time cap hit (reason:'timeCap') or the party dropped below
  // FARM2_PARTY_SIZE and everyone still in was pulled out with it
  // (reason:'partyBroken'). A voluntary exit (walking onto the return pad)
  // never reaches this: the client already knows why in that case.
  s.on('farm2Finished', ({ reason, who, why }) => {
    _farm2InRun = false;
    // Кто и почему развалил тройку — раньше было только «осталось меньше 3».
    const whyTxt = { disconnect: t('farm2WhyDisconnect'), leftZone: t('farm2WhyLeftZone'),
      leftParty: t('farm2WhyLeftParty'), timeCap: t('farm2WhyTimeCap') }[why];
    const msg = reason === 'timeCap' ? t('farm2TimeCapMsg')
      : reason === 'partyBroken' ? t('farm2PartyBrokenMsg') + (who ? ` (${who}${whyTxt ? ': ' + whyTxt : ''})` : '')
      : null;
    if (msg && typeof showEventBossBanner === 'function') showEventBossBanner(msg, '#f07886');
    if (typeof netFarm2Return === 'function') netFarm2Return();
    if (typeof netFarm2Sync === 'function') netFarm2Sync();
    if (typeof onFarm2State === 'function') onFarm2State();
  });
}


function netPickupWorldDrop(id) {
  if (socket?.connected) socket.emit('pickupWorldDrop', { id });
}

// Sell a common item to the merchant. The server removes it and credits the
// gold (see the sellItem handler) — nothing is applied locally, the result
// arrives as inventorySync + itemSold.
// id/enhance travel with the slot index so the server can verify it is about
// to destroy the item the player actually tapped — the two inventories are
// briefly renumbered differently after any server-side splice, and the index
// alone addressed whatever had slid into that slot. See _resolveInvIdx.
function netSellItem(idx, id, enhance) {
  if (socket?.connected) socket.emit('sellItem', { idx, id, enhance });
}

// Claim the current story quest's reward. `idx` names the quest so a save
// still in flight can't make the server grant the next one's reward.
function netClaimQuest(idx) {
  if (socket?.connected) socket.emit('claimQuest', { idx });
}

// ── Сезон ───────────────────────────────────────────────────────────────────
function netSeasonSync()    { if (socket?.connected) socket.emit('seasonSync'); }
function netAchSync()       { if (socket?.connected) socket.emit('achSync'); }
function netAchClaim(id)    { if (socket?.connected) socket.emit('achClaim', { id }); }
function netClanWarSync()        { if (socket?.connected) socket.emit('clanWarSync'); }
function netClanWarDeclare(name)  { if (socket?.connected) socket.emit('clanWarDeclare', { name }); }
function netClanWarAccept(warId)  { if (socket?.connected) socket.emit('clanWarAccept', { warId }); }
function netClanWarDecline(warId) { if (socket?.connected) socket.emit('clanWarDecline', { warId }); }
function netClanWarEnd(warId)     { if (socket?.connected) socket.emit('clanWarEnd', { warId }); }
function netHelperCraft(rarity) { if (socket?.connected) socket.emit('helperCraft', { rarity }); }
function netHelperFeed(rowId, times) { if (socket?.connected) socket.emit('helperFeed', { rowId, times }); }
function netSeasonRating()  { if (socket?.connected) socket.emit('seasonRating'); }
function netSeasonWinners() { if (socket?.connected) socket.emit('seasonWinners'); }
function netSeasonClaimPrize(season) { if (socket?.connected) socket.emit('seasonClaimPrize', { season }); }
// The farm-zone kill quests' claim button. `zone` is 'farm' or 'farm2' —
// the server maps it to the right jsonb key/target/rate itself.
function netSeasonClaimFarmKills(zone) {
  if (socket?.connected) socket.emit('seasonClaimFarmKills', { zone });
}
// Books are stackable, so they're addressed by id + how many to burn rather
// than by index/enhance identity.
function netSeasonBurnBook(id, qty) { if (socket?.connected) socket.emit('seasonBurnBook', { id, qty }); }
function netSeasonShopBuy(offerId) { if (socket?.connected) socket.emit('seasonShopBuy', { offerId }); }
// Disassembling destroys the item for Liberty (nexum) — the server owns both
// halves, nothing is applied locally.
// Same identity check as netSellItem: a stale index could destroy the wrong
// (possibly much more valuable) item.
function netItemDisassemble(idx, id, enhance) { if (socket?.connected) socket.emit('itemDisassemble', { idx, id, enhance }); }
function netItemDisassembleMany(rowIds) { if (socket?.connected) socket.emit('itemDisassembleMany', { rowIds }); }
function netBookDisassemble(id, qty) { if (socket?.connected) socket.emit('bookDisassemble', { id, qty }); }

// ── every address the server sends is normalised HERE ───────────────────────
// The rule for the whole wallet: an address is converted to the `UQ…`/`EQ…`
// form at the boundary it enters the client through, never at a render site.
// There are exactly two such boundaries — the wallet library (see
// js/tonconnect.js, onStatusChange) and this socket — so there are exactly two
// places to get it right, instead of one per panel that draws an address.
//
// A missing converter is reported rather than swallowed: it would mean the
// bundle lost js/tonconnect.js, and the visible symptom would be nothing worse
// than an ugly address, which is exactly the kind of failure that goes
// unnoticed for a month.
function _gramFriendly(addr) {
  if (typeof tcFriendlyAddress === 'function') return tcFriendlyAddress(addr);
  console.warn('[gram] tcFriendlyAddress missing — showing the raw address:', addr);
  return addr;
}

function _gramFriendlyTx(tx) {
  if (!tx || !tx.address) return tx;
  return Object.assign({}, tx, { address: _gramFriendly(tx.address) });
}

// Incoming GRAM events
function _initGramHandlers(s) {
  s.on('gramTxCreated', ({ tx, newBalance }) => {
    if (newBalance != null) window._gramBalance = newBalance;
    if (typeof onGramTxCreated === 'function') onGramTxCreated(tx);
  });
  s.on('gramTxUpdate', ({ id, status }) => {
    if (typeof onGramTxUpdate === 'function') onGramTxUpdate(id, status);
  });
  s.on('gramBalanceUpdate', ({ balance }) => {
    window._gramBalance = balance;
    if (player) player.gramBalance = balance;
    if (activeTab === 5 && window._profileTab === 'wallet') updateGramUI();
  });
  s.on('gramHistory', ({ txs }) => {
    // Same boundary rule as the intent below: gram_tx.address is whatever went
    // into the row — a withdrawal destination the player typed, which may well
    // have been the raw form this client used to auto-fill. Normalised once on
    // arrival so no row renderer, present or future, has to remember to.
    const rows = Array.isArray(txs) ? txs.map(_gramFriendlyTx) : txs;
    if (typeof onGramHistory === 'function') onGramHistory(rows);
  });
  // The server's own deposit code, and the ONLY place the deposit modal is
  // allowed to get one from. Everything the player needs to pay is in here —
  // where to send it, what comment to put on it, the minimum, and how long
  // this view of the code is good for.
  //
  // The address is converted on the way IN. GRAM_WALLET is configured by hand
  // and server/ton.js validAddress accepts the raw `0:…` form as readily as
  // `UQ…`, so the destination the player is told to pay can arrive raw — and a
  // deposit address nobody recognises is one nobody pastes.
  s.on('gramDepositIntent', ({ memo, address, minAmount, expiresAt }) => {
    if (typeof onGramDepositIntent === 'function') {
      onGramDepositIntent({ memo, address: _gramFriendly(address), minAmount, expiresAt });
    }
  });
  // The chain scanner matched a transfer to this player's intent and credited
  // it (server/db/repos/gram.js creditOnce). This is the ONLY signal the client
  // gets that the money moved — there is no polling and no "I paid" button any
  // more — so it is also the only chance to show it. It can arrive with the
  // deposit modal open, with the wallet tab open behind it, or with the player
  // in the dungeon three floors down; onGramDepositCredited handles all three.
  //
  // The balance is updated inside that handler rather than here, because it has
  // to move in the same frame the confirmation is drawn: a card that says
  // "+5 GRAM" over a balance that has not changed yet reads as a lie.
  s.on('gramDepositCredited', ({ amount, balance, memo, txHash, at } = {}) => {
    if (typeof onGramDepositCredited === 'function') {
      onGramDepositCredited({ amount, balance, memo, txHash, at });
    } else {
      // Nothing to draw it with — still keep the number honest, and leave a
      // trace, because a credit that lands with no handler is money the player
      // will never be told about.
      if (balance != null) window._gramBalance = Number(balance) || 0;
      console.warn('[gram] deposit credited with no UI handler:', amount, memo);
    }
  });
  // ── USDT TRC-20 (server/db/repos/usdt.js) ──
  s.on('usdtInfo', (info) => { if (typeof onUsdtInfo === 'function') onUsdtInfo(info); });
  s.on('usdtDepositIntent', (d) => { if (typeof onUsdtDepositIntent === 'function') onUsdtDepositIntent(d); });
  s.on('usdtDepositClaimed', (d) => { if (typeof onUsdtDepositClaimed === 'function') onUsdtDepositClaimed(d || {}); });
  s.on('usdtDepositDecided', (d) => { if (typeof onUsdtDepositDecided === 'function') onUsdtDepositDecided(d); });
  s.on('usdtError', (e) => { if (typeof onUsdtError === 'function') onUsdtError(e || {}); });
  s.on('gramError', ({ msg }) => {
    // A deposit modal waiting on its code has to hear about this, and the
    // wallet panel's own message strip is behind the modal's backdrop where
    // nobody can read it. Routed to the modal first, so a refusal that leaves
    // the code unissued shows up as "не удалось — повторить" instead of a
    // spinner that never stops.
    //
    // gramError is shared with the withdrawal and the history fetch, so the
    // modal can be flipped to its error state by a refusal that was not
    // strictly its own. That is the safe direction to be wrong in: the modal
    // offers a retry, and it never shows a memo that would not be matched.
    if (typeof _gramDepositFailed === 'function' && _gramDepositFailed(msg)) return;
    if (typeof _gramMsg === 'function') _gramMsg(msg, 'err');
  });
  // ── the account's linked wallet, as the SERVER holds it ─────────────────
  // The answer to walletLink and walletUnlink, and the only thing allowed to
  // move _linkedWallet after login. The client never assumes its own report
  // landed: a card that says «привязан» on the strength of a packet the database
  // dropped is the same lie as the desktop saying «подключить» about a wallet
  // that was linked — it just fails in the other direction.
  //
  // `stored:false` is the window between this code deploying and migration 015
  // being applied by hand. Nothing was written, so nothing is claimed, and
  // everLinked stays false — which leaves the client publishing a restored
  // session on the next launch, exactly as it must until the column exists.
  s.on('walletState', ({ address, everLinked, stored } = {}) => {
    const had = window._linkedWallet || null;
    window._linkedWallet = address ? _gramFriendly(address) : null;
    window._walletEverLinked = !!everLinked;
    // The unlink confirmation lives HERE, not on the local disconnect edge in
    // js/ui.js, because «Кошелёк отвязан» is a claim about the ACCOUNT and the
    // server is the only thing that can make it. Announcing it when the browser
    // dropped its own session would claim an unlink that had not happened.
    if (had && !window._linkedWallet && typeof _gramMsg === "function") {
      _gramMsg(typeof t === 'function' ? t('tcUnlinkConfirmToast') : 'Кошелёк отвязан', 'ok');
    }
    // A link the database did not keep is not an error the player can act on —
    // it is a migration the owner has not run — so it is reported to the console
    // and to player_logs rather than shown. Silence here is what would make the
    // pre-015 window indistinguishable from a working link.
    if (stored === false) {
      console.warn('[wallet] сервер не сохранил привязку — миграция 015 ещё не применена');
      if (typeof window.__reportClientError === 'function') {
        window.__reportClientError('walletState', 'linked wallet not stored — migration 015 pending');
      }
    }
    if (typeof _onWalletStateChange === 'function') _onWalletStateChange();
  });
  // A refused or throttled link/unlink. Its own channel, not gramError: that
  // one flips a deposit sheet waiting on its code into an error state, and a
  // wallet refusal has no business killing a payment in progress.
  s.on('walletError', ({ msg } = {}) => {
    const text = msg || (typeof t === 'function' ? t('tcLinkFailedMsg') : 'Не удалось сохранить кошелёк');
    console.warn('[wallet] отказ:', text);
    if (typeof _gramMsg === 'function') _gramMsg(text, 'err');
    // Re-drawn from what the SERVER still holds, so a card that was optimistically
    // showing the new wallet goes back to the old one instead of keeping a state
    // the account never reached.
    if (typeof _onWalletStateChange === 'function') _onWalletStateChange();
  });
  s.on('refData', (data) => {
    if (typeof onRefData === 'function') onRefData(data);
  });
  s.on('pvpHistoryResult', ({ history }) => {
    if (typeof onPvpHistoryResult === 'function') onPvpHistoryResult(history || []);
  });
  s.on('friendJoined', (data) => {
    if (typeof onFriendJoined === 'function') onFriendJoined(data);
  });
  s.on('refBonusReceived', (data) => {
    window._gramBalance = (window._gramBalance || 0) + data.bonus;
    if (typeof onRefBonusReceived === 'function') onRefBonusReceived(data);
  });
  s.on('eliteRatingData', (data) => {
    if (typeof onEliteRatingData === 'function') onEliteRatingData(data);
  });
  s.on('eliteStatus', (st) => {
    if (typeof onEliteStatus === 'function') onEliteStatus(st);
  });
  s.on('eliteRatingError', ({ msg } = {}) => {
    if (typeof onEliteRatingError === 'function') onEliteRatingError(msg);
  });
  // ── Мороз: снеговик и льдинки (server/game/snowman.js, repos/frost.js) ──
  s.on('snowmanStatus', (st) => {
    if (typeof onSnowmanStatus === 'function') onSnowmanStatus(st);
  });
  s.on('snowmanSpawned', (d) => {
    if (typeof onSnowmanSpawned === 'function') onSnowmanSpawned(d || {});
  });
  s.on('snowmanKilled', (d) => {
    if (typeof onSnowmanKilled === 'function') onSnowmanKilled(d || {});
  });
  s.on('frostReward', (d) => {
    if (typeof onFrostReward === 'function') onFrostReward(d || {});
  });
  s.on('frostRatingData', (data) => {
    if (typeof onFrostRatingData === 'function') onFrostRatingData(data);
  });
  s.on('frostRatingError', ({ msg } = {}) => {
    if (typeof onFrostRatingError === 'function') onFrostRatingError(msg);
  });
  s.on('maintenanceSoon', (d) => {
    if (typeof onMaintenanceSoon === 'function') onMaintenanceSoon(d || {});
  });
  // «Снеговики» и задание «ссылка на комментарий» (server/game/snowrush.js,
  // server/snow-proof-cards.js).
  s.on('snowRush', (st) => { if (typeof onSnowRush === 'function') onSnowRush(st || {}); });
  s.on('snowRushKill', (d) => { if (typeof onSnowRushKill === 'function') onSnowRushKill(d || {}); });
  s.on('frostTaskDone', (d) => { if (typeof onFrostTaskDone === 'function') onFrostTaskDone(d || {}); });
  s.on('frostTaskSent', (d) => { if (typeof onFrostTaskSent === 'function') onFrostTaskSent(d || {}); });
  s.on('frostTaskReady', (d) => { if (typeof onFrostTaskReady === 'function') onFrostTaskReady(d || {}); });
  s.on('frostTaskError', ({ msg } = {}) => { if (typeof onFrostTaskError === 'function') onFrostTaskError(msg); });
  s.on('snowProofDecided', (d) => { if (typeof onSnowProofDecided === 'function') onSnowProofDecided(d || {}); });
  s.on('frostShopResult', (d) => {
    if (typeof onFrostShopResult === 'function') onFrostShopResult(d || {});
  });
  s.on('frostShopError', ({ msg } = {}) => {
    if (typeof onFrostShopError === 'function') onFrostShopError(msg);
  });
  s.on('ratingData', ({ tab, rows }) => {
    if (typeof onRatingData === 'function') onRatingData(tab, rows);
  });
  // A refusal that REPEATS, which is why it gets a real body and not a toast.
  // _ratingData[tab] stays null when the query fails, so _renderRatingBody
  // keeps drawing the loading line — and the panel's own ticker re-asks every
  // five minutes for as long as it is open (js/ui.js). A spinner that never
  // resolves, over a request that never stops, with nothing said either way.
  s.on('ratingError', ({ msg } = {}) => {
    if (typeof onRatingError === 'function') onRatingError(msg);
  });
  s.on('vipUpdate', (data) => {
    window._vipData = data;
    if (typeof renderVipPanel === 'function') {
      const panel = document.getElementById('vip-panel');
      if (panel && panel.style.display !== 'none') renderVipPanel();
    }
  });
  s.on('vipRewardsClaimed', ({ newInventory, goldAdded, vipPending }) => {
    if (window._vipData) window._vipData.pending = vipPending || [];
    if (player && newInventory) player.inventory = newInventory;
    if (player && goldAdded > 0 && player.x !== undefined) {
      // The balance itself arrives as a total via goldSync.
      dmgNum(player.x, player.y - 40, '+' + goldAdded + 'g VIP', '#ffd700');
    }
    if (typeof renderVipPanel === 'function') renderVipPanel();
    netSaveProgressNow();
  });
  // Остатки редких товаров (штук на сервере, покупок за неделю).
  s.on('gramShopLimits', (data) => {
    window._shopLimits = data || null;
    if (typeof _renderGramShopPanel === 'function' && document.getElementById('gram-shop-panel')?.style.display === 'flex') _renderGramShopPanel();
  });
  s.on('gramShopResult', (data) => {
    if (typeof onGramShopResult === 'function') onGramShopResult(data);
    netSaveProgressNow();
  });
  s.on('gramShopError', ({ msg }) => {
    if (typeof onGramShopError === 'function') onGramShopError(msg);
  });
}

// Incoming pet-crafting events — Liberty (Nexum) is server-authoritative, so
// unlike every other craft in this game (all resolved instantly client-side)
// this one is a real round-trip: netCraftPet just asks, the actual pet and
// the new balance only ever come from here (see 'craftPet' in server/index.js).
function _initPetCraftHandlers(s) {
  s.on('petCrafted', ({ pet, newNexumBalance, delivered }) => {
    window._nexumBalance = newNexumBalance;
    if (typeof onPetCrafted === 'function') onPetCrafted(pet, delivered);
  });
  s.on('petCraftError', ({ msg }) => {
    if (typeof onPetCraftError === 'function') onPetCraftError(msg);
  });

  // ── руны ──────────────────────────────────────────────────────────────────
  // Сама руна приезжает обычным inventorySync — это вещь как вещь. Здесь
  // только то, чего в инвентаре не видно: удалась ли ковка (70% попыток не
  // дают ничего, и молчание в ответ читалось бы как поломка) и во что
  // обернулся перебор цвета.
  s.on('runeCrafted', ({ itemId, stats, delivered, newNexumBalance }) => {
    window._nexumBalance = newNexumBalance;
    if (typeof onRuneCrafted === 'function') onRuneCrafted(itemId, stats, delivered);
  });
  s.on('runeCraftError', ({ msg }) => {
    if (typeof onRuneCraftError === 'function') onRuneCraftError(msg);
  });
  s.on('runeRerolled', (res) => {
    if (typeof onRuneRerolled === 'function') onRuneRerolled(res);
  });
  s.on('runeRerolledAll', (res) => {
    if (typeof onRuneRerolledAll === 'function') onRuneRerolledAll(res);
  });
  s.on('runeError', ({ msg }) => {
    if (typeof onRuneError === 'function') onRuneError(msg);
  });

  // Buff potions — same Liberty-only round-trip shape as a pet craft: the
  // item is stackable and the qty is fixed by the recipe, so this only
  // carries which jar and how many landed plus the fresh balance.
  s.on('buffPotionCrafted', ({ itemId, qty, newNexumBalance }) => {
    window._nexumBalance = newNexumBalance;
    if (typeof onBuffPotionCrafted === 'function') onBuffPotionCrafted(itemId, qty);
  });
  s.on('craftBuffPotionError', ({ msg }) => {
    if (typeof onBuffPotionCraftError === 'function') onBuffPotionCraftError(msg);
  });

  // Teleport stones — bought from the merchant for Liberty (buyTeleportStone,
  // server/index.js), same round-trip reasoning as a pet craft: the balance
  // and the grant are both server-authoritative, so the button only ever
  // asks, and the actual stone/balance come back here.
  s.on('teleportStoneBought', ({ qty, newNexumBalance, delivered }) => {
    window._nexumBalance = newNexumBalance;
    if (player) player.nexumBalance = newNexumBalance;
    if (typeof onTeleportStoneBought === 'function') onTeleportStoneBought(qty, delivered);
  });
  s.on('teleportStoneError', ({ msg }) => {
    if (typeof onTeleportStoneError === 'function') onTeleportStoneError(msg);
  });

  // The server just started a teleport-stone cast (useTeleportStone,
  // server/index.js) — it, not this timer, is what actually holds the
  // player still for the duration (_teleportCastFrozen/_pvpFrozen). This is
  // only the client's own copy of when that window ends, for the blue swirl
  // (_buildDecals, js/game.js) and so the button ignores a second tap
  // mid-cast (_teleportCasting, js/ui.js). The real recall itself arrives
  // the normal way, as a 'gameStart' once the server-side timer fires.
  s.on('teleportCastStarted', ({ ms }) => {
    _teleportCastUntil = Date.now() + (Number(ms) || 0);
    if (typeof _refreshTeleportBadge === 'function') _refreshTeleportBadge();
  });

  // Enchant stones — the failure path only, deliberately. Nothing on the
  // server has emitted 'stoneCrafted' since stones stopped being forged
  // (dev/reply-shape-check.js carries it in its no-emitter list), so the
  // success twin that used to sit here was a handler waiting on an event
  // that never comes. It read as working code, and it kept onStoneCrafted
  // (js/npc.js) looking live along with it — which is how a dead feature
  // stays convincing enough that nobody deletes it. That one has since gone
  // too. craftStoneError is still genuinely reachable, so it stays.
  s.on('craftStoneError', ({ msg }) => {
    if (typeof onStoneCraftError === 'function') onStoneCraftError(msg);
  });

  // Epic/legendary gear (Liberty-priced tiers). New balance in, plus
  // `success`: unlike the other craft round trips this can genuinely roll a
  // failure — mats and Liberty are gone either way (inventorySync already
  // reflects that), only the item itself depends on the roll.
  s.on('gearCrafted', ({ itemId, success, newNexumBalance }) => {
    window._nexumBalance = newNexumBalance;
    if (player) player.nexumBalance = newNexumBalance;
    if (typeof onGearCrafted === 'function') onGearCrafted(itemId, success);
  });
  s.on('craftGearError', ({ msg }) => {
    if (typeof onGearCraftError === 'function') onGearCraftError(msg);
  });

  // Class cloaks/artifacts (salvage + Liberty). Same "delivered" shape as
  // petCrafted above: inventorySync (mats removed + item added) normally
  // lands before this event on the same socket, so `delivered` is mostly a
  // defensive fallback for the rare case the grant itself couldn't land.
  // `unequipped` здесь больше нет: поле осталось от версии, где экипировку
  // снимал сервер. Теперь снимает игрок сам — сервер отказывает, пока надето
  // хоть что-то, — и поле не отправляется. Клиент читал вечный undefined.
  s.on('classChanged', ({ from, to, newNexumBalance }) => {
    window._nexumBalance = newNexumBalance;
    if (player) {
      player.nexumBalance = newNexumBalance;
      player.type = to;
      // Навыки и улучшения ПЕРЕНОСЯТСЯ — сервер их не трогает, и клиент тоже
      // не должен. Прежняя версия их здесь обнуляла, потому что сервер их
      // стирал; оба поведения отменены по требованию владельца.
    }
    if (typeof onClassChanged === 'function') onClassChanged(from, to);
  });
  s.on('classChangeError', ({ msg } = {}) => {
    if (typeof _marketToast === 'function') _marketToast(msg || 'Не удалось сменить класс', 'err');
  });

  s.on('classGearCrafted', ({ item, newNexumBalance, delivered }) => {
    window._nexumBalance = newNexumBalance;
    if (player) player.nexumBalance = newNexumBalance;
    if (typeof onClassGearCrafted === 'function') onClassGearCrafted(item, delivered);
  });
  s.on('craftClassGearError', ({ msg }) => {
    if (typeof onClassGearCraftError === 'function') onClassGearCraftError(msg);
  });

  // Enhance / заточка. inventorySync (the plain socket.on above) always lands
  // first on this same socket and already applied the mutated inventory/
  // equipment; this only carries the user-facing outcome (see onEnhanceResult,
  // js/ui.js) so the modal can show the right toast and reopen at the item's
  // new state.
  s.on('enhanceResult', (data) => {
    if (typeof onEnhanceResult === 'function') onEnhanceResult(data);
  });
  s.on('enhanceError', ({ msg }) => {
    if (typeof onEnhanceError === 'function') onEnhanceError(msg);
  });

  // Box crafting (keys → box, 100% success) and material tier-up (recipe
  // scroll → next tier, can fail) — both server round trips now, same
  // "inventorySync already landed, this only carries the outcome" shape as
  // gearCrafted above.
  s.on('boxCrafted', ({ boxId }) => {
    if (typeof onBoxCrafted === 'function') onBoxCrafted(boxId);
  });
  s.on('craftBoxError', ({ msg }) => {
    if (typeof onBoxCraftError === 'function') onBoxCraftError(msg);
  });
  s.on('matUpgraded', ({ from, to, success, count, succeeded, newNexumBalance }) => {
    if (typeof newNexumBalance === 'number') window._nexumBalance = newNexumBalance;
    if (typeof onMatUpgraded === 'function') onMatUpgraded(from, to, success, count, succeeded);
  });
  s.on('craftMatUpgradeError', ({ msg }) => {
    if (typeof onMatUpgradeError === 'function') onMatUpgradeError(msg);
  });
  s.on('advSkillBookCrafted', ({ success, id }) => {
    if (typeof onAdvSkillBookCrafted === 'function') onAdvSkillBookCrafted(success, id);
  });
  s.on('craftAdvSkillBookError', ({ msg }) => {
    if (typeof onAdvSkillBookCraftError === 'function') onAdvSkillBookCraftError(msg);
  });
  s.on('bookExchanged', ({ id, qty }) => { if (typeof onBookExchanged === 'function') onBookExchanged(id, qty); });
  s.on('bookExchangeError', ({ msg }) => { if (typeof onBookExchangeError === 'function') onBookExchangeError(msg); });

  // Loot box opening — same "inventorySync already landed" shape as the
  // crafting events above; this only carries which item (if any) it won.
  s.on('boxOpened', (data) => {
    if (typeof onBoxOpened === 'function') onBoxOpened(data);
  });
  s.on('openBoxError', ({ msg }) => {
    if (typeof onOpenBoxError === 'function') onOpenBoxError(msg);
  });

  // Upgrade reset. The server has already charged the Liberty and cleared its
  // own copy of the upgrades; clearing ours here is what actually returns the
  // points, since "spent" is derived from this map rather than stored (see
  // getAvailableSkillPoints, js/player.js). Save straight away so an autosave
  // composed a moment earlier can't put the old upgrades back.
  s.on('upgradesReset', ({ pointsReturned, keptSP, newNexumBalance }) => {
    window._nexumBalance = newNexumBalance;
    if (!player) return;
    player.nexumBalance = newNexumBalance;
    player.upgrades = {};
    // Emptying the map ends the commitment Перерождение carried, so the points
    // that were covering it go with it — the server has already done exactly
    // this to its own copy (the resetUpgrades handler), and pointsReturned is
    // what actually became spendable rather than the raw old spend.
    player.keptSP = Number.isFinite(keptSP) ? keptSP : 0;
    if (typeof recompute === 'function') recompute();
    if (typeof netSaveProgress === 'function') netSaveProgress();
    if (typeof onUpgradesReset === 'function') onUpgradesReset(pointsReturned);
  });
  s.on('resetUpgradesError', ({ msg }) => {
    if (typeof onUpgradesResetError === 'function') onUpgradesResetError(msg);
  });

  // Усиление. Same "inventorySync already landed" shape as boxOpened above —
  // the server's own item push inside the empower handler already carried the
  // cost removal; this only carries what the empowerment itself changed.
  //
  // Три поля вместо десяти. Прежнее перерождение сбрасывало уровень, опыт,
  // кривую, три базовых стата и карту улучшений, и пакет пересобирал
  // персонажа целиком. Усиление не трогает ни одного из них: прислать их
  // значило бы предложить клиенту переписать себя тем, что он и так знает, а
  // любое расхождение в этих полях стало бы видимым откатом прогресса.
  s.on('empowerDone', ({ bonusSP, keptSP, empowers } = {}) => {
    if (!player) return;
    player.bonusSP = bonusSP || 0;
    // keptSP приходит и записывается, хотя усиление в него не пишет: его
    // несут записи тех, кто успел перерождаться, и молча обнулить его здесь
    // значило бы отнять у них потолок очков под уже вложенные улучшения.
    player.keptSP = keptSP || 0;
    player.empowers = empowers || 0;
    if (typeof recompute === 'function') recompute();
    if (typeof netSaveProgress === 'function') netSaveProgress();
    if (typeof onEmpowerDone === 'function') onEmpowerDone();
  });
  s.on('empowerError', ({ msg }) => {
    if (typeof onEmpowerError === 'function') onEmpowerError(msg);
  });

  // Набор новичка. Same "inventorySync already landed" shape as the crafting
  // events above — the gear and the buff potions arrived with it and the HP
  // potions with their own potionBag push, so this only carries the fact that
  // the account has now used its one claim, which is what takes the Бонус
  // button off the HUD.
  s.on('starterBonusDone', () => {
    if (player) player.starterBonus = true;
    if (typeof onStarterBonusDone === 'function') onStarterBonusDone();
  });
  s.on('starterBonusError', ({ msg }) => {
    // "Already claimed" is also the answer to a client whose flag somehow
    // never got set (an old tab, a lost event) — take the button away here
    // too, rather than leaving it offering something the server refuses.
    if (player && /получен/i.test(msg || '')) player.starterBonus = true;
    if (typeof onStarterBonusError === 'function') onStarterBonusError(msg);
  });

  // Письмо. seasonTicket в ответе — та ветка, по которой сервер ДЕЙСТВИТЕЛЬНО
  // выдал награду; панель показывает её, а не ту, что нарисовала по своему
  // флагу. Разойтись они могут в одном случае: билет купили в другой вкладке.
  s.on('mailBonusDone', ({ seasonTicket } = {}) => {
    if (player) player.mailBonus = true;
    if (typeof seasonTicket === 'boolean') _seasonTicketActive = seasonTicket;
    if (typeof onMailBonusDone === 'function') onMailBonusDone(!!seasonTicket);
  });
  s.on('mailBonusError', ({ msg }) => {
    if (player && /получен/i.test(msg || '')) player.mailBonus = true;
    if (typeof onMailBonusError === 'function') onMailBonusError(msg);
  });

  // Мешок за APK (кнопка «APK» под «Морозом»).
  s.on('apkBonusDone', () => {
    if (player) player.apkBonus = true;
    if (typeof onApkBonusDone === 'function') onApkBonusDone();
  });
  s.on('apkBonusError', ({ msg } = {}) => {
    if (player && /получен/i.test(msg || '')) player.apkBonus = true;
    if (typeof onApkBonusError === 'function') onApkBonusError(msg);
  });

  s.on('friendEventData', (data) => {
    if (typeof onFriendEventData === 'function') onFriendEventData(data || {});
  });
  s.on('friendEventRequested', (data) => {
    if (typeof onFriendEventRequested === 'function') onFriendEventRequested(data || {});
  });
  s.on('friendEventDecided', (data) => {
    if (typeof onFriendEventDecided === 'function') onFriendEventDecided(data || {});
  });
  s.on('dailyComboResult', (data) => {
    if (typeof onDailyComboResult === 'function') onDailyComboResult(data || {});
  });
  s.on('friendEventError', ({ msg } = {}) => {
    if (typeof onFriendEventError === 'function') onFriendEventError(msg);
  });

}

// Incoming Market events
function _initMarketHandlers(s) {
  s.on('marketBrowseData', ({ listings }) => {
    if (typeof onMarketBrowseData === 'function') onMarketBrowseData(listings || []);
  });
  s.on('marketMyListingsData', ({ listings }) => {
    if (typeof onMarketMyListingsData === 'function') onMarketMyListingsData(listings || []);
  });
  s.on('marketHistoryData', ({ entries }) => {
    if (typeof onMarketHistoryData === 'function') onMarketHistoryData(entries || []);
  });
  s.on('marketVolumeData', (data) => {
    if (typeof onMarketVolumeData === 'function') onMarketVolumeData(data || {});
  });
  s.on('marketListed', ({ listing }) => {
    if (typeof onMarketListed === 'function') onMarketListed(listing);
  });
  s.on('marketShared', ({ listingId, left }) => {
    if (typeof onMarketShared === 'function') onMarketShared(listingId, left);
  });
  s.on('marketShareLeftData', ({ left, max, vip }) => {
    if (typeof onMarketShareLeft === 'function') onMarketShareLeft(left, max, vip);
  });
  s.on('marketCancelled', ({ listingId, item, delivered }) => {
    if (typeof onMarketCancelled === 'function') onMarketCancelled(listingId, item, delivered);
  });
  s.on('marketBought', ({ listingId, item, newBalance, delivered, vipData }) => {
    window._gramBalance = newBalance;
    if (vipData) {
      window._vipData = vipData;
      if (typeof renderVipPanel === 'function') {
        const panel = document.getElementById('vip-panel');
        if (panel && panel.style.display !== 'none') renderVipPanel();
      }
    }
    if (typeof onMarketBought === 'function') onMarketBought(listingId, item, delivered);
  });
  s.on('marketSold', (data) => {
    if (typeof onMarketSold === 'function') onMarketSold(data);
  });
  s.on('marketError', ({ msg, code }) => {
    if (typeof onMarketError === 'function') onMarketError(_srvMsg(code, msg));
  });
  s.on('marketListError', ({ msg }) => {
    if (typeof onMarketListError === 'function') onMarketListError(msg);
  });
}

function netClaimVipRewards() {
  if (socket?.connected) socket.emit('claimVipRewards');
}

// Applies the saved (or default) language before anything renders — see
// js/i18n.js. Safe to call this early since it only mutates data arrays
// and DOM elements already present in the initial HTML.
if (typeof initLocale === 'function') initLocale();

// Init Telegram widget on page load (bundle runs at end of <body>)
_initTelegramWidget();

// respawnAt сервер ставит по СВОИМ часам; часы телефона с ними расходятся,
// и таймер босса врал ровно на эту разницу. respawnIn — сколько осталось
// на момент отправки — переводим в срок по местным часам.
function _localBossStatus(st) {
  if (!st) return st;
  const out = { alive: !!st.alive };
  if (!st.alive) {
    out.respawnAt = Number.isFinite(st.respawnIn) ? Date.now() + st.respawnIn : (st.respawnAt || 0);
  }
  return out;
}
