/*
 * ON-Lounge 버섯 점프 (mush.js)
 *
 * 울창한 버섯 숲에서 버섯 위를 폴짝폴짝 건너 골인 버섯까지 가는 점프 게임.
 * 스페이스(폰은 점프 버튼)를 꾹 누르고 있다가 놓으면 그만큼 멀리 날아가요.
 *   · 처음 3번은 어디에 내릴지 점선과 동그라미로 보여 줘요. 4번째부터는 감으로만!
 *   · 떨어지면 끝(부활 없음). 화면(= 맨 앞사람을 따라가는 카메라)에서 뒤처져도 탈락.
 *   · 앞사람 머리 위에 내리면 밟힌 사람은 2초 동안 납작해져서 움직일 수 없어요.
 *   · 골인 버섯에 먼저 닿으면 그 판의 1등(1점). 마지막 한 명만 남아도 1등. 마지막 둘이 동시에 떨어지면 무효.
 *   · 방장이 목표 점수(3·5·7)를 고르고, 먼저 채운 사람이 이겨요.
 *   · 혼자 시작하면 끝없이 이어지는 기록 도전 (갈수록 버섯이 작아져요). 기록은 서버 기록판(scores, game='mushjump').
 *
 * Three parts, like race.js:
 *   1. CORE – the course (seeded, so every player builds the same one), the landing maths and the Sim, the
 *      referee that runs on the table's host. No DOM, so a test script can load it in node.
 *   2. GAME – drawing, input, the lobby and the network (only in the browser).
 *
 * Network: a player sends one small message per jump ("mj": which jump, how long held). The host works out where
 * it lands (stomps, falls, the camera line, the goal) and tells everybody ("mv" at take-off, "ms" snapshot after
 * anything that matters). Everyone animates the flight on their own; the landing is the same maths everywhere.
 * Everything here (art, sounds) is drawn in code; nothing is copied from any game.
 */
(function (root) {
  'use strict';
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const lerp = (a, b, t) => a + (b - a) * t;
  function seeded(seed) { let s = seed >>> 0 || 1; return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function hash2(x, y) { let h = (x * 374761393 + y * 668265263) | 0; h = (h ^ (h >>> 13)) * 1274126177 | 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }

  // ================================================================================================
  //  CORE
  // ================================================================================================
  const HMAX = 1300;                 // ms of holding for the longest jump
  const DMIN = 12, DMAX = 150;       // shortest and longest jump (ground units)
  const FLY_MS = 520, FLAT_MS = 2000, HEAD_R = 9, AIM_JUMPS = 3, COUNT_MS = 3200, REND_MS = 3600, SIM_WIN = 350;
  const jumpDist = h => DMIN + (DMAX - DMIN) * clamp(h / HMAX, 0, 1);
  const holdFor = d => clamp((d - DMIN) / (DMAX - DMIN), 0, 1) * HMAX;
  // the ground is shown from a tilted camera: x runs up-right, y runs down-right
  const VW = 320, VH = 180, K = 0.55, SCALE = 1.25, TH = -28 * Math.PI / 180, CT = Math.cos(TH), ST = Math.sin(TH);
  const proj = (x, y) => [(x * CT - y * ST) * SCALE, (x * ST + y * CT) * K * SCALE];
  // where the leader sits on the screen, and how far off the screen a straggler may be before the forest takes them
  const LEAD_X = 0.4 * VW, LEAD_Y = 0.55 * VH, OUT_L = -142, OUT_T = -113, OUT_B = 95, OUT_R = 206;

  class Course {
    constructor(seed, n, solo) {
      this.seed = seed; this.n = solo ? Infinity : n; this.solo = !!solo; this.rng = seeded(seed ^ 0x5bd1e995); this.a = 0; this.S = 0;
      this.p = [{ x: 0, y: 0, r: 30, h: 18, a: 0, S: 0, col: 0, i: 0, goal: false }];
    }
    ensure(i) { const top = Math.min(i, this.n); while (this.p.length <= top) this.next(); return this; }
    next() {
      const i = this.p.length, R = this.rng, prev = this.p[i - 1], fin = i === this.n;
      let r, g, a = this.a, x = 0, y = 0;
      for (let tries = 0; tries < 8; tries++) {
        const t = this.solo ? 0 : i / Math.max(1, this.n);
        if (fin) { r = 32; g = 56 + R() * 14; }
        else {
          // versus: small from the start, a little smaller towards the finish. solo: starts friendly, then shrinks for as long as you last
          const rMax = this.solo ? Math.max(11, 24 - i * 0.45) : lerp(23, 17, t), rMin = this.solo ? Math.max(7, 15 - i * 0.4) : lerp(14, 10.5, t);
          const easy = i <= 2;
          r = easy ? 20 + R() * 5 : lerp(rMin, Math.max(rMin, rMax), R());
          const gMin = easy ? 34 : 36 + (this.solo ? Math.min(i, 24) * 0.7 : t * 14), gMax = easy ? 60 : this.solo ? Math.min(108, 60 + i * 1.8) : 96;
          g = lerp(gMin, Math.max(gMin + 6, gMax), R());
          r = Math.max(10, Math.min(32, 2 * Math.round(r / 2)));   // the baked mushroom pictures come in even sizes 10..32
        }
        g = Math.min(g, DMAX - 8 - prev.r);
        let da = 0;
        if (!fin && i >= 3 && R() < 0.3 + (tries ? 0.15 : 0)) { da = (20 + R() * 22) * (R() < 0.5 ? -1 : 1) * Math.PI / 180; if (Math.abs(a + da) > 72 * Math.PI / 180) da = -da; }
        const na = tries >= 6 ? 0 : a + da;
        x = prev.x + g * Math.cos(na); y = prev.y + g * Math.sin(na); a = na;
        let ok = true;
        for (let j = 0; j < i - 1; j++) { const q = this.p[j]; if (Math.hypot(x - q.x, y - q.y) < r + q.r + 10) { ok = false; break; } }
        if (ok) break; a = this.a;
      }
      this.a = a; this.S += Math.hypot(x - prev.x, y - prev.y);
      this.p.push({ x, y, r, h: fin ? 30 : 15 + Math.floor(R() * 15), a, S: this.S, col: Math.floor(R() * 6), i, goal: fin });
    }
  }
  const matchN = seed => 10 + Math.floor(seeded(seed ^ 0x9e3779b1)() * 6);   // 10 to 15 jumps to the finish

  // where a jump from `pos` (standing on platform p) held for h ms comes down: always aimed at the next mushroom's middle
  function landing(course, p, pos, h) {
    course.ensure(p + 5);
    const c = course.p[p + 1] || course.p[p], dx = c.x - pos.x, dy = c.y - pos.y, L = Math.hypot(dx, dy) || 1;
    const d = jumpDist(h), lx = pos.x + dx / L * d, ly = pos.y + dy / L * d;
    let best = -1, bs = 1e9;
    for (let j = Math.max(0, p); j <= p + 5 && j < course.p.length; j++) {
      const q = course.p[j], dd = Math.hypot(lx - q.x, ly - q.y);
      if (dd <= q.r && dd / q.r < bs) { bs = dd / q.r; best = j; }
    }
    return { x: lx, y: ly, j: best, d, ux: dx / L, uy: dy / L };
  }
  const progress = (course, s) => { const q = course.p[s.p]; return q.S + (s.x - q.x) * Math.cos(q.a) + (s.y - q.y) * Math.sin(q.a); };
  // the camera follows whoever is furthest along (and still in the game)
  function leaderOf(course, st, players) {
    let best = null, bp = -1e9;
    for (const id of players) { const s = st[id]; if (!s || s.s === 'o') continue; const v = progress(course, s); if (v > bp) { bp = v; best = id; } }
    return best;
  }
  const startSpot = (k, n) => n <= 1 ? { x: 0, y: 0 } : { x: Math.cos(k / n * TAU + 0.6) * 15, y: Math.sin(k / n * TAU + 0.6) * 15 };

  /** the referee: runs on the table's host. Times are in ms on the host's own clock. */
  class Sim {
    constructor(rand) { this.rand = rand || Math.random; this.G = null; this.H = {}; this.course = null; this.seq = 0; }
    newMatch(o, t) {
      this.G = { kind: 'mush', rid: String(Math.floor(this.rand() * 1e9)), solo: !!o.solo, goal: o.goal || 7, round: 0, players: o.players.slice(), names: o.names || {}, score: {}, phase: 'x', win: null, void: false, champ: null, st: {} };
      for (const id of o.players) this.G.score[id] = 0;
      this.nextRound(t, false);
    }
    nextRound(t, replay) {
      const G = this.G; G.round = replay ? G.round : G.round + 1; G.seed = 1 + Math.floor(this.rand() * 2147483000);
      G.n = G.solo ? 0 : matchN(G.seed); G.win = null; G.void = false; G.phase = 'count'; G.best = 0;
      this.course = new Course(G.seed, G.n, G.solo); this.course.ensure(6);
      G.st = {}; this.H = { goAt: t + COUNT_MS, land: {}, flatEnd: {}, endAt: null, nextAt: 0, final: false };
      G.players.forEach((id, k) => { const sp = startSpot(k, G.players.length); G.st[id] = { p: 0, x: sp.x, y: sp.y, s: 's', jn: 0, fl: null, top: 0 }; });
    }
    alive() { return this.G.players.filter(id => this.G.st[id].s !== 'o'); }
    // a player asks to jump. Returns the take-off notice for everybody, or null if it is not allowed.
    jump(id, i, h, t) {
      const G = this.G; if (!G || G.phase !== 'play') return null;
      const s = G.st[id]; if (!s || s.s !== 's' || s.jn !== (i | 0)) return null;
      h = clamp(+h || 0, 0, HMAX);
      const L = landing(this.course, s.p, s, h);
      s.fl = { x0: s.x, y0: s.y, x: L.x, y: L.y, j: L.j }; s.s = 'f'; s.jn++; this.H.land[id] = t + FLY_MS;
      return { id, i: s.jn - 1, h: Math.round(h), x: L.x, y: L.y, j: L.j };
    }
    drop(id, t) {
      const G = this.G; if (!G || !G.players.includes(id)) return;
      if (G.solo) { const s = G.st[id]; if (s && s.s !== 'o') { s.s = 'o'; s.fl = null; this.out(id, t); } return; }
      G.players = G.players.filter(x => x !== id); delete G.st[id]; delete this.H.land[id]; delete this.H.flatEnd[id];
      // nobody left to play against: the match is over
      if (G.players.length < 2 && G.phase !== 'end') { G.phase = 'end'; G.champ = G.players[0] || null; G.win = G.champ; }
    }
    out(id, t) { this.H.outAt = t; if (this.G.solo && this.G.phase === 'play') this.endSolo(t); }
    endSolo(t) { const G = this.G; G.phase = 'over'; G.win = null; G.best = G.st[G.players[0]].top; }
    endRound(winner, isVoid, t) {
      const G = this.G; G.phase = 'rend'; G.win = winner; G.void = !!isVoid; this.H.nextAt = t + REND_MS;
      if (winner) { G.score[winner]++; if (G.score[winner] >= G.goal) { G.champ = winner; this.H.final = true; } }
    }
    tick(t) {
      const G = this.G, H = this.H, ev = []; if (!G) return ev;
      if (G.phase === 'count' && t >= H.goAt) { G.phase = 'play'; ev.push({ e: 'go' }); }
      if (G.phase === 'play') {
        for (const id of G.players) {
          const s = G.st[id];
          if (s.s === 'f' && t >= H.land[id]) { this.land(id, t, ev); if (G.phase !== 'play') break; }
          else if (s.s === 'x' && t >= H.flatEnd[id]) { s.s = 's'; ev.push({ e: 'unflat', id }); }
        }
        if (G.phase === 'play' && !G.solo) this.camera(t, ev);
        if (G.phase === 'play' && !G.solo) this.watch(t, ev);
      } else if (G.phase === 'rend' && t >= H.nextAt) {
        if (H.final) { G.phase = 'end'; ev.push({ e: 'end' }); } else { this.nextRound(t, G.void); ev.push({ e: 'round' }); }
      }
      return ev;
    }
    land(id, t, ev) {
      const G = this.G, s = G.st[id], fl = s.fl; s.fl = null; s.x = fl.x; s.y = fl.y;
      if (fl.j < 0) { s.s = 'o'; ev.push({ e: 'fall', id }); this.out(id, t); return; }
      s.p = fl.j; s.s = 's'; s.top = Math.max(s.top, fl.j); ev.push({ e: 'land', id, j: fl.j });
      if (G.solo) { G.best = s.top; this.course.ensure(s.p + 8); return; }
      if (this.course.p[fl.j].goal) { ev.push({ e: 'goal', id }); this.endRound(id, false, t); return; }
      for (const o of G.players) {
        if (o === id) continue; const q = G.st[o];
        if (q.s === 's' && q.p === fl.j && Math.hypot(q.x - s.x, q.y - s.y) <= HEAD_R) { q.s = 'x'; this.H.flatEnd[o] = t + FLAT_MS; ev.push({ e: 'stomp', id, victim: o }); }
      }
    }
    // outside the camera: the one in front is the leader, the screen follows them, anyone off its edge is gone
    camera(t, ev) {
      const G = this.G, lead = leaderOf(this.course, G.st, G.players); if (!lead) return;
      const [lx, ly] = proj(G.st[lead].x, G.st[lead].y);
      for (const id of G.players) {
        const s = G.st[id]; if (id === lead || s.s === 'o' || s.s === 'f') continue;
        const [sx, sy] = proj(s.x, s.y), dx = sx - lx, dy = sy - ly;
        if (dx < OUT_L || dx > OUT_R || dy < OUT_T || dy > OUT_B) { s.s = 'o'; ev.push({ e: 'cam', id }); this.out(id, t); }
      }
    }
    // the last one standing wins; the last two falling together makes the round void
    watch(t, ev) {
      const G = this.G, H = this.H, al = this.alive();
      if (al.length > 1) { H.endAt = null; return; }
      if (H.endAt == null) { const fl = al.length ? H.land[al[0]] : 0; H.endAt = Math.max(t + SIM_WIN, G.st[al[0]] && G.st[al[0]].s === 'f' ? fl + 150 : 0); }
      if (t < H.endAt) return;
      H.endAt = null;
      if (al.length === 1) { ev.push({ e: 'last', id: al[0] }); this.endRound(al[0], false, t); } else { ev.push({ e: 'void' }); this.endRound(null, true, t); }
    }
    snap(t) {
      const G = this.G, H = this.H, st = {};
      for (const id of G.players) {
        const s = G.st[id];
        st[id] = { p: s.p, x: Math.round(s.x * 10) / 10, y: Math.round(s.y * 10) / 10, s: s.s, jn: s.jn, top: s.top };
        if (s.s === 'x') st[id].fr = Math.max(0, Math.round(H.flatEnd[id] - t));
        if (s.s === 'f') st[id].fl = { x0: s.fl.x0, y0: s.fl.y0, x: Math.round(s.fl.x * 10) / 10, y: Math.round(s.fl.y * 10) / 10, j: s.fl.j, rem: Math.max(0, Math.round(H.land[id] - t)) };
      }
      return { kind: 'mush', seq: ++this.seq, rid: G.rid, seed: G.seed, n: G.n, solo: G.solo, goal: G.goal, round: G.round, players: G.players, names: G.names, score: G.score,
        phase: G.phase, cd: G.phase === 'count' ? Math.max(0, Math.round(H.goAt - t)) : 0, nx: G.phase === 'rend' ? Math.max(0, Math.round(H.nextAt - t)) : 0, st, win: G.win, void: G.void, champ: G.champ, best: G.best };
    }
    // a new host takes over from the last snapshot it saw
    adopt(g, t) {
      this.G = { kind: 'mush', rid: g.rid, solo: g.solo, goal: g.goal, round: g.round, players: g.players.slice(), names: g.names, score: Object.assign({}, g.score), phase: g.phase, win: g.win, void: g.void, champ: g.champ, seed: g.seed, n: g.n, best: g.best, st: {} };
      this.course = new Course(g.seed, g.n, g.solo); this.course.ensure(6); this.seq = g.seq || 0;
      this.H = { goAt: t + (g.cd || 0), land: {}, flatEnd: {}, endAt: null, nextAt: t + (g.nx || 0), final: !!g.champ };
      for (const id of g.players) {
        const s = g.st[id]; this.G.st[id] = { p: s.p, x: s.x, y: s.y, s: s.s, jn: s.jn, top: s.top || 0, fl: null };
        if (s.s === 'x') this.H.flatEnd[id] = t + (s.fr || 0);
        if (s.s === 'f' && s.fl) { this.G.st[id].fl = { x0: s.fl.x0, y0: s.fl.y0, x: s.fl.x, y: s.fl.y, j: s.fl.j }; this.H.land[id] = t + (s.fl.rem || 0); }
      }
    }
  }
  const CORE = { Course, Sim, landing, jumpDist, holdFor, proj, progress, leaderOf, matchN, seeded, hash2, HMAX, DMIN, DMAX, FLY_MS, FLAT_MS, HEAD_R, AIM_JUMPS, COUNT_MS, REND_MS, VW, VH, K, SCALE, LEAD_X, LEAD_Y, OUT_L, OUT_T, OUT_B, OUT_R, startSpot };
  if (typeof module !== 'undefined' && module.exports) { module.exports = CORE; return; }
  root.ONL_MUSH_CORE = CORE;
  if (typeof document === 'undefined') return;

  // ================================================================================================
  //  GAME (browser only)
  // ================================================================================================
  function boot() {
    if (!root.ONL || !root.ONL_TG) return setTimeout(boot, 150);
    init(root.ONL_TG, root.ONL);
  }
  boot();

  function init(TG, O) {
    const el = O.el, toast = O.toast;
    const now = () => performance.now();
    const me = () => O.uid();
    const isTouch = () => { try { return matchMedia('(hover: none) and (pointer: coarse)').matches; } catch (e) { return false; } };
    const LS = { get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} } };
    const SBOARD = 'mushjump';

    // ---------------- state ----------------
    let G = null;                 // the last snapshot (host: made by the referee)
    let sim = null;               // the referee, on the host only
    let lastPush = 0;
    const L = {
      dom: null, raf: 0, last: 0, rid: '', course: null, pl: {}, cam: { x: 0, y: 0, ok: false }, hold: 0, holding: false, keyDown: false, fx: [], banner: null, shake: 0,
      pop: {}, avc: {}, goAt: 0, nextAt: 0, over: null, soloSent: '', board: null, boardAt: 0, endShown: '', t0: 0, tipFade: 0
    };

    // ---------------- sound (tiny, made here) ----------------
    const SND = { ctx: null, mute: LS.get('onl_mush_mute', false) };
    function audio() {
      if (SND.mute) return null;
      if (!SND.ctx) { try { const AC = root.AudioContext || root.webkitAudioContext; if (!AC) return null; SND.ctx = new AC(); } catch (e) { return null; } }
      if (SND.ctx.state === 'suspended') SND.ctx.resume().catch(() => {});
      return SND.ctx;
    }
    function beep(f, dur, type, vol, slide) {
      const ctx = audio(); if (!ctx) return;
      const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime;
      o.type = type || 'sine'; o.frequency.setValueAtTime(f, t); if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
      g.gain.setValueAtTime(vol || 0.07, t); g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
      o.connect(g); g.connect(ctx.destination); o.start(t); o.stop(t + dur + 0.02);
    }
    const sJump = () => beep(260, 0.16, 'triangle', 0.07, 560);
    const sLand = (far) => beep(far ? 210 : 330, 0.1, 'sine', far ? 0.05 : 0.08, far ? 150 : 220);
    const sStomp = () => { beep(150, 0.22, 'square', 0.07, 70); beep(520, 0.12, 'triangle', 0.05, 260); };
    const sFall = () => beep(520, 0.5, 'sine', 0.07, 90);
    const sTick = go => beep(go ? 880 : 520, go ? 0.3 : 0.12, 'square', 0.05);
    const sWin = () => [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => beep(f, 0.18, 'triangle', 0.07), i * 110));
    const vibrate = ms => { try { if (navigator.vibrate && isTouch()) navigator.vibrate(ms); } catch (e) {} };

    // ---------------- the course and the players, as this screen sees them ----------------
    // cap palettes: c = top, hi = lit part, sh = glint, lo = shade/lip, sp = spots, ol = outline
    const MUSH = [
      { c: '#d8383a', hi: '#f0605a', sh: '#ffa79a', lo: '#9a2230', sp: '#fff3e6', ol: '#3d1220' },
      { c: '#9a50c8', hi: '#b86fe0', sh: '#e3b8ff', lo: '#6a2f93', sp: '#f6e8ff', ol: '#2c1442' },
      { c: '#d9568a', hi: '#f07ca8', sh: '#ffc0d8', lo: '#a03363', sp: '#fff0f5', ol: '#3d1230' },
      { c: '#e0743a', hi: '#f59a58', sh: '#ffd0a0', lo: '#a8481f', sp: '#fff1dc', ol: '#40200f' },
      { c: '#9a50c8', hi: '#b86fe0', sh: '#e3b8ff', lo: '#6a2f93', sp: '#f6e8ff', ol: '#2c1442', moss: true },
      { c: '#d8383a', hi: '#f0605a', sh: '#ffa79a', lo: '#9a2230', sp: '#fff3e6', ol: '#3d1220', moss: true }
    ];
    const GOLDM = { c: '#f2b705', hi: '#ffd84a', sh: '#fff6b0', lo: '#b27a05', sp: '#fff1a8', ol: '#4a3008' };
    const PCOL = ['#ff6b6b', '#4dabf7', '#ffd43b', '#69db7c', '#da77f2', '#ffa94d'];
    function setupRound(g) {
      L.rid = g.rid + ':' + g.round + ':' + g.seed; L.course = new Course(g.seed, g.n, g.solo); L.course.ensure(8); L.pl = {}; L.pop = {}; L.fx = []; L.cam.ok = false;
      L.hold = 0; L.holding = false; L.banner = null; L.over = null; L.t0 = now(); if (L.dom) L.dom.end.hidden = true;
      for (const id of g.players) L.pl[id] = { p: 0, x: 0, y: 0, s: 's', jn: 0, top: 0, fl: null, flatT: 0, fallT: 0, hop: 0 };
    }
    // the road is made as far as anybody has got (+ a few ahead), on every screen, whether or not that screen is jumping
    function ensureCourse() {
      if (!L.course || !G) return;
      let m = 0; for (const id of G.players) { const p = L.pl[id]; if (p) m = Math.max(m, p.p, p.fl && p.fl.j > 0 ? p.fl.j : 0); }
      L.course.ensure(m + 8);
    }
    // take a snapshot from the host: keep the animation going if nothing changed under it
    function adopt(g) {
      const t = now(), fresh = !L.course || !L.rid.startsWith(g.rid + ':' + g.round + ':' + g.seed);
      if (fresh) setupRound(g);
      G = g; TG.G = g;
      L.goAt = t + (g.cd || 0); L.nextAt = t + (g.nx || 0);
      for (const id of g.players) {
        const s = g.st[id], p = L.pl[id] || (L.pl[id] = { p: 0, x: 0, y: 0, s: 's', jn: 0, top: 0, fl: null, flatT: 0, fallT: 0, hop: 0 }), was = p.s;
        if (s.s === 'f' && s.fl) {
          if (!(p.s === 'f' && p.fl && p.fl.j === s.fl.j && Math.abs(p.fl.x - s.fl.x) < 0.5)) p.fl = { x0: s.fl.x0, y0: s.fl.y0, x: s.fl.x, y: s.fl.y, j: s.fl.j, t0: t - (FLY_MS - s.fl.rem), from: s.p };
          p.p = s.p;
          if (p.s !== 'f') { p.x = s.fl.x0; p.y = s.fl.y0; }
        } else { p.x = s.x; p.y = s.y; p.p = s.p; p.fl = null; }
        if (s.s === 'x') { p.flatT = t + (s.fr || 0); if (was !== 'x') { sStomp(); if (id === me()) vibrate(80); } }
        if (s.s === 'o' && was !== 'o') { p.fallT = t; if (p.fl === null && was !== 'f') p.fallT = t; }
        p.s = s.s; p.jn = s.jn; p.top = s.top || 0;
      }
      ensureCourse();
      if (g.phase === 'rend' && L.endShown !== L.rid + 'r') { L.endShown = L.rid + 'r'; roundBanner(g); }
      if (g.phase === 'over') overShow(g);
      if (L.dom) hudSync();
    }
    function roundBanner(g) {
      if (g.champ) { sWin(); return; }
      if (g.win) { if (g.win === me()) sWin(); }
    }
    // a jump started (mine or somebody else's)
    function startFlight(id, m) {
      const p = L.pl[id]; if (!p || p.s === 'o') return;
      if (p.s === 'f' && p.fl && p.fl.j === m.j && Math.abs(p.fl.x - m.x) < 0.5) return;       // the one I already started for myself
      p.fl = { x0: p.x, y0: p.y, x: m.x, y: m.y, j: m.j, t0: now(), from: p.p }; p.s = 'f'; p.jn = m.i + 1;
      if (id !== me()) sLand(true);
    }
    // landing as this screen sees it (the host's snapshot corrects anything that matters)
    function landLocal(id, p) {
      const fl = p.fl; p.fl = null; p.x = fl.x; p.y = fl.y;
      if (fl.j < 0) { p.s = 'o'; p.fallT = now(); sFall(); if (id === me()) vibrate(120); puff(p.x, p.y, 0, 6, '#8a6a3a'); return; }
      p.p = fl.j; p.s = 's'; p.top = Math.max(p.top, fl.j); p.hop = now(); sLand(); puff(p.x, p.y, L.course.p[fl.j].h, 7, '#fff3c0');
      if (id === me()) vibrate(15);
    }
    function puff(x, y, h, n, col) { for (let i = 0; i < n; i++) L.fx.push({ x, y, h, vx: (Math.random() - 0.5) * 40, vy: (Math.random() - 0.5) * 40, vz: 10 + Math.random() * 30, z: 0, t: 0, life: 0.5 + Math.random() * 0.3, col }); if (L.fx.length > 120) L.fx.splice(0, 40); }

    // ---------------- host: run the referee ----------------
    function hostStart() {
      const T = TG.T, ids = T.members.filter(m => !m.bot && O.here(m.id)).map(m => m.id).slice(0, INFO.max);
      const names = {}; for (const m of T.members) names[m.id] = String(m.name || '친구').slice(0, 12);
      sim = new Sim(); sim.newMatch({ players: ids, names, goal: [3, 5, 7].includes(T.goal) ? T.goal : 7, solo: ids.length <= 1 }, now());
      G = sim.snap(now()); TG.G = G; adopt(G);
    }
    function push(to) {
      if (!sim || !TG.isHost()) return;
      G = sim.snap(now()); TG.G = G; lastPush = now();
      const p = { t: 'ms', g: G }; if (to) p.to = to; TG.send(p);
      adopt(G);
    }
    function hostTick() {
      if (!sim || !TG.isHost()) return;
      const ev = sim.tick(now()); if (!ev.length) return;
      push();
    }
    let lastRej = 0;
    function hostJump(id, i, h) {
      if (!sim || !TG.isHost()) return;
      const ev = sim.tick(now()); if (ev.length) push();        // a landing that is due comes first, so a quick re-jump is not turned away
      const m = sim.jump(id, i, h, now());
      if (!m) { if (now() - lastRej > 300) { lastRej = now(); push(); } return; }   // refused: tell everybody where things really stand
      startFlight(id, m);
    }
    // somebody else's jump, as heard: everyone works out the same landing, the host's snapshot has the last word
    function heardJump(from, i, h) {
      if (!G || !L.course || G.phase !== 'play') return;
      const p = L.pl[from]; if (!p || p.s !== 's' || p.jn !== (i | 0)) return;
      const lm = landing(L.course, p.p, p, clamp(+h || 0, 0, HMAX));
      startFlight(from, { i: p.jn, h, x: lm.x, y: lm.y, j: lm.j });
    }
    function ensureHost() {   // I just became the host (the old one left): carry on from the last snapshot
      if (!TG.isHost() || (sim && G && sim.G && sim.G.rid === G.rid)) return;
      if (!G || G.kind !== 'mush') return;
      sim = new Sim(); sim.adopt(G, now()); push();
    }

    // ---------------- input ----------------
    function typing(ev) { const t = ev.target; return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable); }
    function canJump() { const p = L.pl[me()]; return !!(G && G.phase === 'play' && p && p.s === 's' && L.course); }
    function holdStart() { if (L.holding || !canJump()) return; L.holding = true; L.hold = now(); audio(); }
    function holdEnd() {
      if (!L.holding) return; L.holding = false;
      const p = L.pl[me()], h = Math.min(HMAX, now() - L.hold); if (!p || !canJump()) return;
      const lm = landing(L.course, p.p, p, h);
      const m = { i: p.jn, h: Math.round(h), x: lm.x, y: lm.y, j: lm.j };
      sJump(); vibrate(10);
      TG.send({ t: 'mj', r: G.rid, i: m.i, h: m.h });
      if (TG.isHost()) hostJump(me(), p.jn, h); else startFlight(me(), m);
    }
    function onKey(ev) {
      if (!L.dom || typing(ev) || ev.code !== 'Space') return;
      ev.preventDefault(); ev.stopPropagation();
      if (ev.type === 'keydown') { if (!ev.repeat && !L.keyDown) { L.keyDown = true; holdStart(); } } else { L.keyDown = false; holdEnd(); }
    }
    function releaseAll() { L.keyDown = false; if (L.holding) { L.holding = false; } }

    // ---------------- drawing ----------------
    const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
    function avatarFor(id, dir) {
      const key = id + dir + JSON.stringify(O.lookOf(id) || 0);
      return L.avc[key] || (L.avc[key] = O.avatar(O.lookOf(id), dir));
    }
    const ellipse = (g, x, y, rx, ry, col) => { g.fillStyle = col; g.beginPath(); g.ellipse(Math.round(x), Math.round(y), Math.max(0.5, rx), Math.max(0.5, ry), 0, 0, TAU); g.fill(); };
    function shade(hex, k) { const n = parseInt(hex.slice(1), 16), c = v => clamp(Math.round(v * k), 0, 255); return `rgb(${c(n >> 16)},${c((n >> 8) & 255)},${c(n & 255)})`; }

    // a tiny front-view mushroom for the forest floor
    function mini(g, x, y, pal, s) {
      x = Math.round(x); y = Math.round(y); const cw = Math.max(3, Math.round(4.2 * s)), ch = Math.max(3, Math.round(4 * s)), sh = Math.max(2, Math.round(3 * s));
      g.fillStyle = '#ead3ba'; g.fillRect(x - 1, y - sh, 2, sh); g.fillStyle = '#c8aa90'; g.fillRect(x, y - sh, 1, sh);
      const dome = r => Math.round(cw * Math.sqrt(Math.max(0, 1 - Math.pow((ch - r) / ch, 2.2))));
      for (let r = -1; r <= ch; r++) { const hw = dome(Math.max(0, r)) + 1; g.fillStyle = pal.ol; g.fillRect(x - hw, y - sh - ch + r, hw * 2 + 1, 1); }
      for (let r = 0; r < ch; r++) { const hw = dome(r), yy = y - sh - ch + r; g.fillStyle = r >= ch - 1 ? pal.lo : pal.c; g.fillRect(x - hw, yy, hw * 2 + 1, 1); if (r > 0 && r < ch - 1) { g.fillStyle = pal.hi; g.fillRect(x - hw + 1, yy, 1, 1); } }
      g.fillStyle = pal.sp; g.fillRect(x - 1, y - sh - ch + 2, 1, 1); g.fillRect(x + 2, y - sh - ch + 3, 1, 1);
      g.fillStyle = GRASS[1]; g.fillRect(x - 3, y - 1, 1, 2); g.fillRect(x + 3, y - 2, 1, 3);
    }
    // the forest floor and the far trees: everything is placed by the ground position, so it slides past as the camera moves
    function drawBackground(g, ox, oy, t) {
      const sky = g.createLinearGradient(0, 0, 0, VH); sky.addColorStop(0, '#0f2a2a'); sky.addColorStop(0.5, '#14403a'); sky.addColorStop(1, '#1d5a3c');
      g.fillStyle = sky; g.fillRect(0, 0, VW, VH);
      // light shafts
      g.fillStyle = 'rgba(255,240,170,.05)';
      for (let i = 0; i < 4; i++) { const x = ((i * 97 - ox * 0.15) % (VW + 100) + VW + 100) % (VW + 100) - 50; g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 26, 0); g.lineTo(x - 50, VH); g.lineTo(x - 90, VH); g.fill(); }
      // far giant mushrooms (parallax: they move at a quarter of the camera's speed)
      const fx0 = -ox * 0.25;
      for (let bx = Math.floor((fx0 - 40) / 90); bx <= Math.floor((fx0 + VW + 40) / 90); bx++) {
        const hx = hash2(bx, 7), px = bx * 90 + 30 + hx * 40 - fx0, top = 26 + hash2(bx, 3) * 40, w = 22 + hash2(bx, 5) * 22;
        const col = ['#17504a', '#1a5a46', '#164a52'][Math.floor(hash2(bx, 9) * 3)];
        g.fillStyle = col; g.fillRect(Math.round(px - 4), Math.round(top + 10), 8, VH); ellipse(g, px, top + 10, w, 11 + hx * 5, col); ellipse(g, px - 6, top + 6, w * 0.4, 3, 'rgba(255,255,255,.05)');
      }
      // the floor: dark moss with patches, laid out in ground space so it slides past with the camera
      g.fillStyle = '#1b4d33'; g.fillRect(0, VH * 0.34, VW, VH);
      const cs = 34, inv = (sx, sy) => { const u = (sx - ox) / SCALE, v = (sy - oy) / (K * SCALE); return [u * CT + v * ST, -u * ST + v * CT]; };
      const cr = [inv(0, 0), inv(VW, 0), inv(0, VH), inv(VW, VH)];
      const gx0 = Math.floor(Math.min(...cr.map(c => c[0])) / cs) - 1, gx1 = Math.floor(Math.max(...cr.map(c => c[0])) / cs) + 1;
      const gy0 = Math.floor(Math.min(...cr.map(c => c[1])) / cs) - 1, gy1 = Math.floor(Math.max(...cr.map(c => c[1])) / cs) + 1;
      for (let cy = gy0; cy <= gy1; cy++) for (let cx = gx0; cx <= gx1; cx++) {
        const hh = hash2(cx, cy * 7 + 1), [px, py] = proj(cx * cs + hh * cs, cy * cs + hash2(cy, cx) * cs), sxp = px + ox, syp = py + oy;
        if (syp < VH * 0.34 || syp > VH + 8 || sxp < -20 || sxp > VW + 20) continue;
        const kind = Math.floor(hh * 6);
        if (kind === 0) { ellipse(g, sxp, syp, 12, 4, '#245d3b'); ellipse(g, sxp - 3, syp - 1, 6, 2, '#2c6c44'); }
        else if (kind === 1) { g.fillStyle = '#33804d'; for (let k = 0; k < 4; k++) g.fillRect(Math.round(sxp + k * 2 - 4), Math.round(syp - 3 - (k % 2) * 2), 1, 4 + (k % 2)); }
        else if (kind === 2) { ellipse(g, sxp, syp, 4, 2, '#4b5b4a'); ellipse(g, sxp - 1, syp - 1, 2, 1, '#6d7e69'); }
        else if (kind === 3) { g.fillStyle = '#cfe9c2'; g.fillRect(Math.round(sxp), Math.round(syp - 4), 1, 4); ellipse(g, sxp, syp - 5, 3, 1.5, ['#ff9ec1', '#ffe08a', '#b7a6ff'][Math.floor(hh * 30) % 3]); }
        else if (kind === 4) { const c = MUSH[Math.floor(hh * 97) % 4]; mini(g, sxp, syp, c, 1 + Math.floor(hh * 13) % 2); }
        else if (kind === 5 && hh * 40 % 1 < 0.5) { ellipse(g, sxp, syp - 3, 9, 5, 'rgba(90,200,255,.10)'); mini(g, sxp, syp, { c: '#3f8fd6', hi: '#7cc4f5', lo: '#2a5f9a', sp: '#d7f6ff', ol: '#12243f' }, 1); mini(g, sxp + 5, syp + 1, { c: '#3f8fd6', hi: '#7cc4f5', lo: '#2a5f9a', sp: '#d7f6ff', ol: '#12243f' }, 0.7); }
      }
      // fireflies
      for (let i = 0; i < 16; i++) {
        const fx = (hash2(i, 1) * VW + Math.sin(t * 0.7 + i * 2.1) * 14 + ox * 0.5 + VW * 10) % VW, fy = (hash2(i, 2) * VH + Math.cos(t * 0.9 + i) * 10 + VH * 10) % VH, a = 0.35 + 0.35 * Math.sin(t * 2.2 + i * 3.7);
        g.fillStyle = `rgba(255,244,150,${a.toFixed(2)})`; g.fillRect(Math.round(fx), Math.round(fy), 1, 1); g.fillStyle = `rgba(255,244,150,${(a * 0.25).toFixed(2)})`; g.fillRect(Math.round(fx) - 1, Math.round(fy) - 1, 3, 3);
      }
    }
    // pixel-exact filled ellipse (no anti-aliasing, so it keeps the pixel-art look)
    const pel = (g, cx, cy, rx, ry, col) => {
      g.fillStyle = col; rx = Math.max(0.6, rx); ry = Math.max(0.6, ry);
      for (let y = -Math.floor(ry); y <= Math.floor(ry); y++) { const half = Math.round(rx * Math.sqrt(Math.max(0, 1 - (y * y) / (ry * ry + 0.5)))); g.fillRect(Math.round(cx - half), Math.round(cy + y), half * 2 + 1, 1); }
    };
    const GRASS = ['#2f8a3c', '#4fae4e', '#7bd069', '#256b33'];
    function tuft(g, x, y, n, spread, hmax, seed) {
      const R = seeded(seed);
      for (let i = 0; i < n; i++) { const bx = Math.round(x + (R() * 2 - 1) * spread), bh = 2 + Math.floor(R() * hmax); g.fillStyle = GRASS[Math.floor(R() * 4)]; g.fillRect(bx, Math.round(y) - bh, 1, bh + 1); if (R() < 0.45) g.fillRect(bx + (R() < 0.5 ? -1 : 1), Math.round(y) - bh - 1, 1, 2); }
    }
    // one mushroom, seen from above and a little in front: a round cap you stand on (rim, spots, a thick lip), the stem below it and grass at the foot.
    // Goal: a golden one with a chequered ring and a flag.
    function drawMushOld(g, q, ox, oy, scale) {
      const [sx0, sy0] = proj(q.x, q.y), sx = Math.round(sx0 + ox), sy = Math.round(sy0 + oy), rr = q.r * SCALE * scale, ry = rr * K, h = q.h * scale;
      if (sx < -80 || sx > VW + 80 || sy < -60 || sy > VH + 80) return;
      const pal = q.goal ? GOLDM : MUSH[q.col], cy = Math.round(sy - h), th = Math.max(3, Math.round(rr * 0.2));
      // shadow on the floor
      ellipse(g, sx + 5, sy + 2, rr * 0.95, ry * 0.75, 'rgba(0,0,0,.3)');
      tuft(g, sx, sy, 3 + Math.round(rr / 6), rr * 0.5 + 4, 3 + Math.round(rr / 12), q.i * 31 + 5);
      // stem (a little wider at the foot), lit on the left
      const sw = Math.max(4, rr * 0.46), foot = sw * 1.25;
      for (let y = cy + th; y <= sy; y++) {
        const t = (y - (cy + th)) / Math.max(1, sy - cy - th), hw = Math.round(sw + (foot - sw) * t * t);
        g.fillStyle = '#3a2a28'; g.fillRect(sx - hw - 1, y, 1, 1); g.fillRect(sx + hw, y, 1, 1);
        g.fillStyle = q.goal ? '#e9cf8f' : '#ead3ba'; g.fillRect(sx - hw, y, hw * 2, 1);
        g.fillStyle = q.goal ? '#f7e6b0' : '#f8ead8'; g.fillRect(sx - hw, y, Math.max(1, hw >> 1), 1);
        g.fillStyle = q.goal ? '#c4a35a' : '#c8aa90'; const c0 = sx + Math.round(hw * 0.25); g.fillRect(c0, y, sx + hw - c0, 1);
      }
      pel(g, sx, sy, foot + 1, (foot + 1) * K, '#3a2a28'); pel(g, sx, sy, foot, foot * K, q.goal ? '#c4a35a' : '#c8aa90');
      // cap underside and rim wall
      pel(g, sx, cy + th, rr + 1, ry + 1, pal.ol); g.fillStyle = pal.ol; g.fillRect(Math.round(sx - rr - 1), cy, Math.round(rr * 2 + 3), th);
      pel(g, sx, cy + th, rr, ry, '#ecd9bf');                       // the pale gills show along the bottom edge
      pel(g, sx, cy + th - 1.5, rr, ry, pal.lo); g.fillStyle = pal.lo; g.fillRect(Math.round(sx - rr), cy, Math.round(rr * 2 + 1), th - 1);
      // the top you stand on
      pel(g, sx, cy, rr + 1, ry + 1, pal.ol);
      pel(g, sx, cy, rr, ry, pal.lo);
      pel(g, sx - rr * 0.05, cy - ry * 0.08, rr * 0.94, ry * 0.9, pal.c);
      pel(g, sx - rr * 0.16, cy - ry * 0.2, rr * 0.64, ry * 0.58, pal.hi);
      pel(g, sx - rr * 0.3, cy - ry * 0.34, rr * 0.26, ry * 0.2, pal.sh);
      if (pal.moss) {   // a patch of moss on one side, and a drip down the lip
        const mg = ['#2f8a3c', '#4fae4e', '#7bd069'];
        pel(g, sx + rr * 0.32, cy - ry * 0.18, rr * 0.5, ry * 0.42, mg[0]); pel(g, sx + rr * 0.26, cy - ry * 0.26, rr * 0.4, ry * 0.3, mg[1]); pel(g, sx + rr * 0.18, cy - ry * 0.32, rr * 0.16, ry * 0.12, mg[2]);
        g.fillStyle = mg[0]; g.fillRect(Math.round(sx + rr * 0.55), cy + Math.round(ry * 0.55), 2, th + 2); g.fillRect(Math.round(sx + rr * 0.3), cy + Math.round(ry * 0.8), 2, th + 1);
      }
      const R = seeded(q.i * 7919 + 13), n = q.goal ? 0 : 4 + Math.floor(R() * 3);
      for (let k = 0; k < n; k++) {
        const a = R() * TAU, d = 0.18 + R() * 0.58, px = sx + Math.cos(a) * rr * d, py = cy + Math.sin(a) * ry * d, w = Math.max(1.6, rr * (0.1 + R() * 0.07)), hgt = Math.max(1.1, w * K * 1.15);
        pel(g, px, py + 1, w, hgt, pal.lo); pel(g, px, py, w, hgt, pal.sp);
      }
      if (q.goal) {
        for (let k = 0; k < 20; k++) { const a = k / 20 * TAU; g.fillStyle = k % 2 ? '#1a1410' : '#fff'; g.fillRect(Math.round(sx + Math.cos(a) * rr * 0.84), Math.round(cy + Math.sin(a) * ry * 0.84), 2, 2); }
        const fx = Math.round(sx + rr * 0.45), fy = cy - 4;
        g.fillStyle = '#4a3022'; g.fillRect(fx, fy - 26, 1, 26);
        for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) { g.fillStyle = (a + b) % 2 ? '#111' : '#fff'; g.fillRect(fx + 1 + a * 3, fy - 26 + b * 3, 3, 3); }
      }
      tuft(g, sx, sy + 1, 3 + Math.round(rr / 7), foot + 3, 2 + Math.round(rr / 14), q.i * 17 + 3);
    }
    // the baked mushrooms (pixelcore art): a cap you stand on, the stem under it, grass at the foot. k: 0..1 rises out of the ground
    function drawMush(g, q, ox, oy, k) {
      const A = window.MUSHART, M = A && A.ready && A.meta, si = M ? M.sizes.indexOf(q.r) : -1;
      if (si < 0) return drawMushOld(g, q, ox, oy, 1);
      const [sx0, sy0] = proj(q.x, q.y), sx = Math.round(sx0 + ox), sy = Math.round(sy0 + oy + (1 - k) * 7);
      if (sx < -60 || sx > VW + 60 || sy < -50 || sy > VH + 90) return;
      const col = q.goal ? 6 : q.col, row = M.rows[si], rr = M.rrs[si], ry = row[2], th = row[3], cy = sy - q.h, CW = M.cellw;
      const sk = q.goal ? 12 : si, st = M.stemw[sk], sxs = M.stemx[sk], hx = sx - (st >> 1);
      g.save(); g.imageSmoothingEnabled = false; if (k < 1) g.globalAlpha = Math.max(0.05, k);
      ellipse(g, sx + 5, sy + 2, rr * 0.95, ry * 0.8, 'rgba(0,0,0,.3)');
      const top = cy + th, bot = sy - 16;
      if (bot > top) g.drawImage(A.stem, sxs, 18, st, 1, hx, top, st, bot - top);
      g.drawImage(A.stem, sxs, 24, st, 20, hx, sy - 16, st, 20);
      g.drawImage(A.plat, col * CW, row[0], CW, row[1], sx - (CW >> 1), cy - (6 + ry), CW, row[1]);
      if (q.goal) {
        for (let n = 0; n < 20; n++) { const a = n / 20 * TAU; g.fillStyle = n % 2 ? '#1a1410' : '#fff'; g.fillRect(Math.round(sx + Math.cos(a) * rr * 0.8), Math.round(cy + Math.sin(a) * ry * 0.8), 2, 2); }
        const fx = Math.round(sx + rr * 0.45), fy = cy - 4;
        g.fillStyle = '#4a3022'; g.fillRect(fx, fy - 26, 1, 26);
        for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) { g.fillStyle = (a + b) % 2 ? '#111' : '#fff'; g.fillRect(fx + 1 + a * 3, fy - 26 + b * 3, 3, 3); }
      }
      g.restore();
    }
    const heightAt = (j) => (L.course && L.course.p[j]) ? L.course.p[j].h : 0;
    // a player's place on the screen (feet), and how high off the ground
    function playerPos(id, p, t) {
      if (p.s === 'f' && p.fl) {
        const k = clamp((t - p.fl.t0) / FLY_MS, 0, 1), e = k, x = lerp(p.fl.x0, p.fl.x, e), y = lerp(p.fl.y0, p.fl.y, e);
        const h0 = heightAt(p.fl.from != null ? p.fl.from : p.p), h1 = p.fl.j >= 0 ? heightAt(p.fl.j) : 0, d = Math.hypot(p.fl.x - p.fl.x0, p.fl.y - p.fl.y0);
        return { x, y, h: lerp(h0, h1, k) + Math.sin(k * Math.PI) * (12 + d * 0.28), air: true };
      }
      return { x: p.x, y: p.y, h: p.s === 'o' ? 0 : heightAt(p.p), air: false };
    }
    function drawPlayer(g, id, p, ox, oy, t, depthPass) {
      const pp = playerPos(id, p, t), [sx0, sy0] = proj(pp.x, pp.y), sx = sx0 + ox, sy = sy0 + oy - pp.h;
      const idx = Math.max(0, G.players.indexOf(id)), mine = id === me();
      let sc = 1, sqx = 1, sqy = 1, dir = 'right', alpha = 1, rot = 0;
      if (p.s === 'o') { const k = clamp((t - p.fallT) / 700, 0, 1); sc *= 1 - k * 0.85; alpha = 1 - k; rot = k * 5; if (k >= 1) return; }
      else if (p.s === 'x') { sqy = 0.28; sqx = 1.35; }
      else if (p.s === 's') {
        const hop = clamp((t - p.hop) / 220, 0, 1); if (hop < 1) { sqy = 1 - 0.28 * Math.sin(hop * Math.PI); sqx = 1 + 0.2 * Math.sin(hop * Math.PI); }
        if (mine && L.holding) { const k = Math.min(1, (t - L.hold) / 500); sqy = 1 - 0.25 * k; sqx = 1 + 0.12 * k; }
      } else if (p.s === 'f') { sqy = 1.1; sqx = 0.92; }
      const sp = avatarFor(id, dir), w = sp.width * sc, h = sp.height * sc, foot = 22 * sc;
      // ground shadow
      if (p.s !== 'o') { const [gx, gy] = proj(pp.x, pp.y); ellipse(g, gx + ox, gy + oy - (pp.air ? 0 : pp.h) + (pp.air ? 0 : 0), 6 * sc, 2.2 * sc, 'rgba(0,0,0,.25)'); }
      g.save(); g.globalAlpha = alpha; g.translate(Math.round(sx), Math.round(sy)); if (rot) g.rotate(rot); g.scale(sqx, sqy); g.imageSmoothingEnabled = false;
      g.drawImage(sp, Math.round(-w / 2), Math.round(-foot), Math.round(w), Math.round(h)); g.restore();
      if (p.s === 'x') { for (let k = 0; k < 3; k++) { const a = t / 200 + k * 2.1; g.fillStyle = '#ffe66d'; g.fillRect(Math.round(sx + Math.cos(a) * 8), Math.round(sy - 12 + Math.sin(a) * 3), 2, 2); } }
      // name tag (small coloured marker above the head; my own gets an arrow)
      if (p.s !== 'o' && G.players.length > 1) {
        const col = PCOL[idx % PCOL.length], ty = sy - foot - 4 * sc - (p.s === 'x' ? -9 : 4);
        g.fillStyle = col; g.fillRect(Math.round(sx - 6), Math.round(ty - 6), 12, 7); g.fillStyle = '#251c2c'; g.font = 'bold 7px sans-serif'; g.textAlign = 'center'; g.fillText('P' + (idx + 1), Math.round(sx), Math.round(ty - 0.2));
        if (mine) { g.fillStyle = col; g.beginPath(); g.moveTo(sx - 3, ty + 1); g.lineTo(sx + 3, ty + 1); g.lineTo(sx, ty + 4); g.fill(); }
      }
      void depthPass;
    }
    function drawAim(g, ox, oy, t) {
      const p = L.pl[me()]; if (!p || !L.holding || p.s !== 's' || p.jn >= AIM_JUMPS || !L.course) return;
      const h = Math.min(HMAX, t - L.hold), lm = landing(L.course, p.p, p, h);
      const [ax, ay] = proj(p.x, p.y), [bx, by] = proj(lm.x, lm.y), h0 = heightAt(p.p), h1 = lm.j >= 0 ? heightAt(lm.j) : 0;
      const x0 = ax + ox, y0 = ay + oy - h0, x1 = bx + ox, y1 = by + oy - h1;
      g.fillStyle = lm.j >= 0 ? '#fff6a8' : '#ff8f8f';
      for (let k = 1; k <= 8; k++) { const f = k / 9; g.fillRect(Math.round(lerp(x0, x1, f) - Math.sin(f * Math.PI) * 0), Math.round(lerp(y0, y1, f) - Math.sin(f * Math.PI) * (10 + lm.d * 0.2)), 2, 2); }
      ellipse(g, x1, y1, 7, 3, lm.j >= 0 ? 'rgba(255,246,168,.25)' : 'rgba(255,143,143,.25)');
      g.strokeStyle = lm.j >= 0 ? '#fff6a8' : '#ff8f8f'; g.lineWidth = 1; g.beginPath(); g.ellipse(Math.round(x1), Math.round(y1), 7, 3, 0, 0, TAU); g.stroke();
    }
    function drawFx(g, ox, oy, dt) {
      for (let i = L.fx.length - 1; i >= 0; i--) {
        const f = L.fx[i]; f.t += dt; if (f.t > f.life) { L.fx.splice(i, 1); continue; }
        f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt; f.vz -= 90 * dt; const [sx, sy] = proj(f.x, f.y);
        g.globalAlpha = 1 - f.t / f.life; g.fillStyle = f.col; g.fillRect(Math.round(sx + ox), Math.round(sy + oy - f.h - Math.max(0, f.z)), 2, 2); g.globalAlpha = 1;
      }
    }
    // my danger: the screen edge behind the leader is where the forest takes you
    function drawDanger(g, ox, oy, lead, t) {
      if (G.solo || !lead) return;
      const ls = L.pl[lead]; if (!ls) return;
      const [lx, ly] = proj(ls.x, ls.y);
      const warn = [];
      for (const id of G.players) {
        const p = L.pl[id]; if (!p || p.s === 'o' || p.s === 'f' || id === lead) continue;
        const [sx, sy] = proj(p.x, p.y), dx = sx - lx, dy = sy - ly, mx = Math.max(OUT_L > dx ? 1 : (OUT_L + 40 > dx ? (OUT_L + 40 - dx) / 40 : 0), dy < OUT_T + 36 ? (OUT_T + 36 - dy) / 36 : 0, dy > OUT_B - 36 ? (dy - (OUT_B - 36)) / 36 : 0);
        if (mx > 0) warn.push([id, clamp(mx, 0, 1)]);
      }
      if (!warn.length) return;
      const k = Math.max(...warn.map(w => w[1])), pulse = 0.5 + 0.5 * Math.sin(t * 9);
      const lg = g.createLinearGradient(0, 0, 70, 0); lg.addColorStop(0, `rgba(255,60,60,${(0.28 * k * (0.6 + 0.4 * pulse)).toFixed(3)})`); lg.addColorStop(1, 'rgba(255,60,60,0)');
      g.fillStyle = lg; g.fillRect(0, 0, 70, VH);
      void ox; void oy;
    }
    function frame(dt, t) {
      const D = L.dom; if (!D || !G || !L.course) return;
      const g = D.g, ts = t / 1000;
      ensureCourse();
      // camera: the leader, a bit left of the middle so the road ahead shows
      const lead = G.solo ? G.players[0] : leaderOf(L.course, L.pl, G.players) || (L.cam.last || G.players[0]);
      L.cam.last = lead;
      const lp = L.pl[lead];
      if (lp) {
        const pp = playerPos(lead, lp, t), [sx, sy0] = proj(pp.x, pp.y), sy = sy0 - pp.h * 0.15, tx = LEAD_X - sx, ty = LEAD_Y - sy;
        if (!L.cam.ok) { L.cam.x = tx; L.cam.y = ty; L.cam.ok = true; } else { const k = 1 - Math.exp(-dt * 3.6), ky = 1 - Math.exp(-dt * 2.6); L.cam.x += (tx - L.cam.x) * k; L.cam.y += (ty - L.cam.y) * ky; }
      }
      let ox = L.cam.x, oy = L.cam.y;
      if (L.shake > 0) { ox += (Math.random() - 0.5) * L.shake * 3; oy += (Math.random() - 0.5) * L.shake * 3; L.shake = Math.max(0, L.shake - dt * 3); }
      ox = Math.round(ox); oy = Math.round(oy);
      // time passes on this screen: flights land, flat players get up
      for (const id of G.players) {
        const p = L.pl[id]; if (!p) continue;
        if (p.s === 'f' && p.fl && t >= p.fl.t0 + FLY_MS) landLocal(id, p);
        if (p.s === 'x' && t >= p.flatT + 100) p.s = 's';
      }
      drawBackground(g, ox, oy, ts);
      // the mushrooms and the players, back to front
      const items = [];
      for (const q of L.course.p) {
        if (!L.pop[q.i]) { const [sx, sy] = proj(q.x, q.y); if (sx + ox < -80 || sx + ox > VW + 80) continue; L.pop[q.i] = t; }
        const [, sy] = proj(q.x, q.y); items.push({ y: sy, q });
      }
      for (const id of G.players) {
        const p = L.pl[id]; if (!p) continue; const pp = playerPos(id, p, t);
        // standing: drawn right after the mushroom they stand on; flying: by their own place, lifted a little so they clear what they pass over
        const base = p.s === 'f' || p.s === 'o' ? proj(pp.x, pp.y)[1] + (p.s === 'f' ? 12 : 0) : proj(L.course.p[p.p].x, L.course.p[p.p].y)[1] + 0.5;
        items.push({ y: base, id, p });
      }
      items.sort((a, b) => a.y - b.y);
      for (const it of items) {
        if (it.q) { drawMush(g, it.q, ox, oy, clamp((t - L.pop[it.q.i]) / 380, 0, 1)); }
        else drawPlayer(g, it.id, it.p, ox, oy, t);
      }
      drawAim(g, ox, oy, t); drawFx(g, ox, oy, dt); drawDanger(g, ox, oy, lead, ts);
      // vignette
      if (!L.vig) { const c = document.createElement('canvas'); c.width = VW; c.height = VH; const x = c.getContext('2d'); const vg = x.createRadialGradient(VW / 2, VH / 2, VH * 0.45, VW / 2, VH / 2, VW * 0.7); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,10,8,.5)'); x.fillStyle = vg; x.fillRect(0, 0, VW, VH); L.vig = c; }
      g.drawImage(L.vig, 0, 0);
      hudFrame(t);
    }

    // ---------------- the HUD (plain page elements on top of the picture) ----------------
    function mount(body) {
      body.innerHTML = '';
      const wrap = el('div', 'mu-wrap'), stage = el('div', 'mu-stage'), cv = el('canvas', 'mu-cv');
      cv.width = VW; cv.height = VH;
      const hud = el('div', 'mu-hud');
      const H = {};
      H.top = el('div', 'mu-top'); H.round = el('b', 'mu-round', ''); H.score = el('div', 'mu-score'); H.top.append(H.round, H.score);
      H.msg = el('div', 'mu-msg', ''); H.sub = el('div', 'mu-sub', '');
      H.tip = el('div', 'mu-tip', isTouch() ? '점프 버튼을 꾹 눌렀다 떼세요' : 'Space를 꾹 눌렀다가 놓으면 점프!');
      const br = el('div', 'mu-br'); const snd = el('button', 'mu-snd', SND.mute ? '🔇' : '🔊'); snd.type = 'button';
      snd.addEventListener('click', () => { SND.mute = !SND.mute; LS.set('onl_mush_mute', SND.mute); snd.textContent = SND.mute ? '🔇' : '🔊'; if (!SND.mute) audio(); });
      br.appendChild(snd);
      const end = el('div', 'mu-end'); end.hidden = true;
      hud.append(H.top, H.msg, H.sub, H.tip, br);
      stage.append(cv, hud, end); wrap.appendChild(stage);
      if (isTouch()) {
        const b = el('button', 'mu-jump', '꾹 눌러서 점프'); b.type = 'button';
        b.addEventListener('pointerdown', ev => { ev.preventDefault(); audio(); try { b.setPointerCapture(ev.pointerId); } catch (e) {} b.classList.add('on'); holdStart(); });
        const up = () => { b.classList.remove('on'); holdEnd(); };
        b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', () => b.classList.remove('on'));
        b.addEventListener('contextmenu', e => e.preventDefault());
        wrap.classList.add('mu-touch'); wrap.appendChild(b);
      }
      body.appendChild(wrap);
      L.dom = { wrap, stage, cv, g: cv.getContext('2d'), hud, H, end, key: '' }; L.dom.g.imageSmoothingEnabled = false;
      window.addEventListener('keydown', onKey, true); window.addEventListener('keyup', onKey, true);
      window.addEventListener('resize', fitView); window.addEventListener('blur', releaseAll); document.addEventListener('visibilitychange', releaseAll);
      fitView(); setTimeout(fitView, 60); setTimeout(fitView, 400);
      G = TG.G && TG.G.kind === 'mush' ? TG.G : null; if (G) { if (!L.course || !L.rid.startsWith(G.rid + ':' + G.round + ':' + G.seed)) setupRound(G); adopt(G); }
      cancelAnimationFrame(L.raf); L.last = now(); L.raf = requestAnimationFrame(loop);
    }
    function unmount() {
      cancelAnimationFrame(L.raf); L.raf = 0;
      window.removeEventListener('keydown', onKey, true); window.removeEventListener('keyup', onKey, true);
      window.removeEventListener('resize', fitView); window.removeEventListener('blur', releaseAll); document.removeEventListener('visibilitychange', releaseAll);
      releaseAll(); L.dom = null; L.rid = ''; L.course = null;
    }
    function fitView() {
      const D = L.dom; if (!D || !D.stage.isConnected) return;
      const r = D.stage.getBoundingClientRect(); if (!r.width || !r.height) return;
      const sc = Math.min(r.width / VW, r.height / VH), w = Math.floor(VW * sc), h = Math.floor(VH * sc);
      D.cv.style.width = w + 'px'; D.cv.style.height = h + 'px'; D.hud.style.width = w + 'px'; D.hud.style.height = h + 'px';
      D.hud.style.setProperty('--k', (h / 360).toFixed(3));
    }
    function loop(t) {
      const D = L.dom; if (!D) return;
      L.raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (t - L.last) / 1000); L.last = t;
      try { frame(dt, t); } catch (e) { console.error(e); }
    }
    function hudSync() { /* the frame loop keeps the HUD fresh; this is called when a snapshot arrives */ }
    let lastCd = -1;
    function hudFrame(t) {
      const D = L.dom, H = D.H; if (!G) return;
      const key = JSON.stringify([G.phase, G.round, G.score, G.players.length]);
      if (D.key !== key) {
        D.key = key; H.score.innerHTML = '';
        if (!G.solo) for (const id of G.players) {
          const i = G.players.indexOf(id), c = el('span', 'mu-sc' + (id === me() ? ' me' : '')); c.style.borderColor = PCOL[i % PCOL.length];
          c.append(el('i', '', 'P' + (i + 1)), el('b', '', (G.names[id] || '').slice(0, 6)), el('u', '', G.score[id] + (G.score[id] >= G.goal ? '👑' : ''))); H.score.appendChild(c);
        }
      }
      const me0 = L.pl[me()];
      H.round.textContent = G.solo ? `🍄 기록 도전 · ${G.best || (me0 ? me0.top : 0)}칸` : `${G.round}라운드 · 목표 ${G.goal}점`;
      // big message
      let msg = '', sub = '', cls = '';
      if (G.phase === 'count') {
        const left = Math.max(0, L.goAt - t), n = Math.ceil(left / 1000 - 0.2);
        msg = n > 0 ? String(Math.min(3, n)) : 'GO!'; cls = n > 0 ? 'count' : 'go';
        if (n !== lastCd) { lastCd = n; sTick(n <= 0); }
        sub = G.solo ? '끝없이 이어지는 버섯 길! 어디까지 갈 수 있을까요' : '골인 버섯까지 먼저 가세요';
      } else if (G.phase === 'play') {
        lastCd = -1;
        if (t - L.t0 < 6000 + 3200) { /* hint stays a few seconds */ }
        if (me0 && me0.s === 'x') { msg = '납작해졌어요!'; cls = 'hit'; }
        else if (me0 && me0.s === 'o') { msg = G.solo ? '' : '탈락! 구경하는 중…'; cls = 'out'; }
      } else if (G.phase === 'rend' || G.phase === 'end') {
        if (G.void) { msg = '무효!'; sub = '마지막 둘이 동시에 떨어졌어요. 다시 해요'; cls = 'out'; }
        else if (G.win) { const wn = G.names[G.win] || '친구'; msg = G.win === me() ? '🏁 내가 1등!' : `🏁 ${wn}님 1등`; sub = G.champ ? `${wn}님이 ${G.goal}점으로 우승!` : '다음 판을 준비해요'; cls = G.win === me() ? 'go' : 'hit'; }
      }
      if (H.msg.textContent !== msg || H.msg.className !== 'mu-msg ' + cls) { H.msg.textContent = msg; H.msg.className = 'mu-msg ' + cls; }
      if (H.sub.textContent !== sub) H.sub.textContent = sub;
      // the how-to line: only before the first few jumps, so it does not sit on the picture later
      const showTip = !!(me0 && G.phase === 'play' && me0.jn < AIM_JUMPS && me0.s === 's') || (G.phase === 'count');
      H.tip.hidden = !showTip;
      H.tip.textContent = G.phase === 'count' ? (isTouch() ? '점프 버튼을 꾹 눌렀다 떼면 그만큼 멀리 날아가요' : 'Space를 꾹 눌렀다 놓으면 그만큼 멀리 날아가요') : (me0 && me0.jn < AIM_JUMPS ? `조준선이 보여요 (${AIM_JUMPS - me0.jn}번 남음). 그 뒤엔 감으로!` : '');
      if (G.phase === 'end' && L.endShown !== L.rid + 'e') { L.endShown = L.rid + 'e'; setTimeout(showEnd, 1200); }
      if (G.phase === 'over' && !D.end.hidden) { /* already showing */ }
    }
    function nameOf(id) { return (G && G.names[id]) || O.nameOf(id) || '친구'; }
    function endButtons(box) {
      const row = el('div', 'tg-row mu-btns');
      if (TG.isHost()) {
        const again = el('button', 'btn btn-gold', G.solo ? '🔁 다시 도전' : '🔁 한 판 더 (같은 설정)'); again.type = 'button'; again.addEventListener('click', () => { L.dom && (L.dom.end.hidden = true); L.endShown = ''; L.soloSent = ''; hostStart(); push(); });
        const lob = el('button', 'btn', '← 자리로 돌아가기'); lob.type = 'button'; lob.addEventListener('click', () => TG.backToLobby());
        row.append(again, lob);
      } else row.appendChild(el('p', 'tg-empty', '방장이 다음을 정하기를 기다려요…'));
      box.appendChild(row);
    }
    function showEnd() {
      const D = L.dom; if (!D || !G || G.phase !== 'end') return;
      const box = D.end; box.hidden = false; box.innerHTML = '';
      const rank = G.players.slice().sort((a, b) => (G.score[b] - G.score[a]));
      box.appendChild(el('h3', '', G.champ ? `👑 ${nameOf(G.champ)}님 우승!` : '게임 끝'));
      rank.forEach((id, i) => { const r = el('div', 'mu-row' + (id === me() ? ' me' : '')); r.append(el('span', '', `${i + 1}.`), el('b', '', nameOf(id)), el('u', '', G.score[id] + '점')); box.appendChild(r); });
      endButtons(box);
    }
    function overShow(g) {
      const D = L.dom, id = me(), p = L.pl[id]; if (!D) return;
      const score = g.best || (p ? p.top : 0);
      if (L.soloSent !== L.rid) {
        L.soloSent = L.rid;
        sFall();
        if (g.players[0] !== id) { setTimeout(() => { if (L.dom && G && G.phase === 'over') overRender(score, true); }, 600); return; }   // watching: nothing to record
        (async () => { try { await O.submitScore(SBOARD, score); } catch (e) {} try { L.board = await O.topScores(SBOARD); } catch (e) { L.board = []; } if (L.dom && G && G.phase === 'over') overRender(score); })();
        setTimeout(() => { if (L.dom && G && G.phase === 'over') overRender(score); }, 900);
      }
    }
    function overRender(score, watching) {
      const D = L.dom; if (!D) return; const box = D.end; box.hidden = false; box.innerHTML = '';
      box.appendChild(el('h3', '', watching ? `🍄 ${nameOf(G.players[0])}님이 ${score}칸까지 갔어요` : `🍄 ${score}칸까지 갔어요!`));
      if (!watching && !O.live()) box.appendChild(el('p', 'tg-empty', '체험 모드에서는 기록이 저장되지 않아요.'));
      const board = L.board || [];
      if (board.length) { const list = el('div', 'mu-board'); board.slice(0, 5).forEach(r => { const row = el('div', 'mu-row' + (r.is_me ? ' me' : '')); row.append(el('span', '', r.rank + '.'), el('b', '', r.name), el('u', '', r.score + '칸')); list.appendChild(row); }); box.appendChild(list); }
      endButtons(box);
    }

    // ---------------- the waiting room ----------------
    function lobbyExtra(body) {
      const T = TG.T; if (!T) return;
      if (TG.isHost() && ![3, 5, 7].includes(T.goal)) T.goal = 7;
      const box = el('div', 'mu-lobby');
      box.appendChild(el('b', '', '🏆 목표 점수' + (TG.isHost() ? '' : ' (방장이 골라요)')));
      const row = el('div', 'rc-tabs');
      [3, 5, 7].forEach(n => {
        const b = el('button', 'btn gm-chip', n + '점'); b.type = 'button'; b.setAttribute('aria-pressed', String(T.goal === n)); b.disabled = !TG.isHost();
        b.addEventListener('click', () => { T.goal = n; TG.bump(); }); row.appendChild(b);
      });
      box.appendChild(row);
      box.appendChild(el('p', 'ct-tip', T.members.filter(m => !m.bot).length <= 1 ? '지금은 혼자예요. 이대로 시작하면 끝없는 기록 도전! 친구가 들어오면 대결이 돼요.' : '2명 이상이면 대결! 한 판 이기면 1점, 목표 점수를 먼저 채우면 우승이에요.'));
      const ctl = el('div', 'rc-ctl'); ctl.appendChild(el('b', '', '🎮 조작 방법'));
      ctl.appendChild(el('p', 'ct-tip', isTouch() ? '화면 아래 「꾹 눌러서 점프」 버튼을 누르고 있다가 떼면 점프! 오래 누를수록 멀리 가요.' : 'Space를 꾹 누르고 있다가 놓으면 점프! 오래 누를수록 멀리 가요.'));
      box.appendChild(ctl);
      const d = el('details', 'tg-help'); d.appendChild(el('summary', '', '어떻게 하나요?'));
      [
        '버섯에서 버섯으로 뛰어 골인 버섯(금색, 깃발)까지 가는 게임이에요. 버섯 크기와 거리는 판마다 달라요. 중간에 길이 꺾이기도 해요.',
        '처음 3번 점프는 어디에 내릴지 점선과 동그라미가 보여요. 4번째부터는 아무 표시 없이 감으로만 눌러야 해요.',
        '버섯 밖에 내리면 숲 바닥으로 떨어져 탈락! 부활은 없어요.',
        '맨 앞 사람을 화면이 따라가요. 화면 밖으로 뒤처지면 탈락! 왼쪽이 빨갛게 변하면 위험해요.',
        '앞사람 머리 위에 내리면 그 사람은 2초 동안 납작해져서 움직이지 못해요.',
        '골인 버섯에 먼저 닿으면 그 판 1등(1점). 마지막 한 명만 남아도 1등이에요. 마지막 둘이 동시에 떨어지면 무효!',
        '혼자 시작하면 끝없는 기록 도전이에요. 갈수록 버섯이 작아지고, 기록은 서버 기록판(라운지 버섯 숲 안내판)에 올라가요.'
      ].forEach(x => d.appendChild(el('p', '', '· ' + x)));
      box.appendChild(d);
      body.appendChild(box);
    }

    // ---------------- the table-game contract ----------------
    const INFO = { title: '버섯 점프', icon: '🍄', min: 1, max: 6, blurb: '버섯 숲에서 버섯을 밟고 골인까지! 꾹 눌렀다 놓아 점프 거리를 조절해요. 혼자면 끝없는 기록 도전, 2~6명이면 대결이에요.' };
    const GAME = {
      start() { L.endShown = ''; L.soloSent = ''; hostStart(); },
      push(to) { push(to); },
      fastTick() { hostTick(); },
      tick() { if (TG.isHost()) { ensureHost(); if (G && now() - lastPush > 2500) push(); } },
      clientTick() {},
      onMsg(p) {
        if (p.t === 'ms') { const T = TG.T; if (!p.g || !T || p.from !== T.host || p.g.kind !== 'mush') return; if (G && G.rid === p.g.rid && p.g.round === G.round && p.g.seed === G.seed && p.g.seq < G.seq) return; if (TG.isHost() && sim) return; const was = L.rid; adopt(p.g); if (!L.dom || was !== L.rid) TG.render(); if (L.dom) fitView(); return; }
        if (p.t === 'mj') {
          if (!G || p.r !== G.rid || p.from === me()) return;
          if (TG.isHost() && sim) hostJump(p.from, p.i, p.h); else heardJump(p.from, p.i, p.h);
          return;
        }
      },
      mount, unmount, update() { if (L.dom) hudSync(); },
      memberLeft(id, self) { if (self || !sim) return; sim.drop(id, now()); },
      memberGone(id) { TG.hostLeave(id); },
      handover() { ensureHost(); },
      lobbyExtra,
      myTurn() { return false; }
    };
    TG.register('mush', 'mushwood', INFO, GAME);
    root.ONL_MUSH = { board: () => O.topScores(SBOARD), mine: () => O.myScore(SBOARD) };
    if (/[?&]debug\b/.test(location.search)) root.__mush = { get G() { return G; }, get sim() { return sim; }, L, CORE, push, hostStart, adopt };
  }
})(typeof window !== 'undefined' ? window : globalThis);
