(function () {
  const { W, H, R, DT } = Sim;
  // Same five levels for everyone on a given local calendar day, easiest first.
  const today = new Date();
  const DAY = today.getFullYear() + '-' + (today.getMonth() + 1) + '-' + today.getDate();
  const LEVELS = Sim.dailyLevels(DAY);
  const TOL = 9, NEAR = 28, STEP = 5, ERASE_R = 18;
  const REVEAL_DELAY = 150, REVEAL_MS = 1800, REVEAL_HOLD = 450;
  const INK = '#e6fbff', MUTE = '#6f8bb0', LINE = '#1d4a73', BG = '#06101f';
  const CYAN = '#3ef0ff', PINK = '#ff4fd8', MARBLE = '#ffffff';
  const TAG = { g: '#5dff9a', y: '#ffd23f', x: '#ff4f6d' };
  const PIXEL = '"Press Start 2P", monospace', TERM = '"VT323", monospace';
  const PX = 2;   // design units per canvas pixel; the stage renders at W/PX x H/PX and is upscaled unsmoothed

  const $ = (id) => document.getElementById(id);
  const cv = $('c'), ctx = cv.getContext('2d');
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  const pct = (s) => Math.round(s * 100);

  // Per-level constants, computed once: the full trace, preview cut-off, and the path to be guessed.
  const D = LEVELS.map((lv) => {
    const trace = Sim.trace(lv);
    const iPrev = Math.round(lv.preview / DT);
    return { lv, trace, iPrev, truth: resample(trace.slice(iPrev), STEP) };
  });
  let li = 0, lv, trace, iPrev, truth;
  const results = [];    // per level: {pts, tags, score}

  // One play per local calendar day: results persist per day and are restored on load.
  // On localhost nothing persists, so the game can be replayed endlessly while developing.
  const DEV = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const DAY_KEY = 'marbolium:daily:' + DAY;
  function saveResults() {
    if (DEV) return;
    try { localStorage.setItem(DAY_KEY, JSON.stringify(results.map((g) => ({ pts: g.pts, tags: g.tags, score: g.score })))); } catch (e) {}
  }
  function restoreResults() {
    if (DEV) return;
    try {
      const saved = JSON.parse(localStorage.getItem(DAY_KEY) || '[]');
      if (Array.isArray(saved)) results.push(...saved.slice(0, LEVELS.length));
    } catch (e) {}
  }
  restoreResults();

  const S = {
    phase: 'intro',      // intro | preview | draw | reveal | replay | over
    t0: 0,
    cur: [],
    drawing: false,
    tool: 'draw',        // draw | erase
    hover: null,         // pointer position for the eraser ring
    guess: null,         // {pts, tags, score, t0}
    popped: false,       // final percent "pop" played
    autoResults: false,  // results popup already auto-opened this run
  };

  // ---------- geometry ----------
  function resample(pts, d) {
    if (!pts.length) return [];
    const out = [{ x: pts[0].x, y: pts[0].y }];
    let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      let a = pts[i - 1], b = pts[i], seg = Math.hypot(b.x - a.x, b.y - a.y);
      while (acc + seg >= d) {
        const u = (d - acc) / seg;
        a = { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
        out.push(a);
        seg = Math.hypot(b.x - a.x, b.y - a.y); acc = 0;
      }
      acc += seg;
    }
    const l = pts[pts.length - 1], e = out[out.length - 1];
    if (Math.hypot(l.x - e.x, l.y - e.y) > 1) out.push({ x: l.x, y: l.y });
    return out;
  }
  function distPoly(p, poly) {
    let best = Infinity;
    for (let i = 1; i < poly.length; i++) {
      const a = poly[i - 1], b = poly[i], ex = b.x - a.x, ey = b.y - a.y;
      const l2 = ex * ex + ey * ey || 1;
      const u = Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / l2));
      const d = Math.hypot(p.x - (a.x + ex * u), p.y - (a.y + ey * u));
      if (d < best) best = d;
    }
    return best;
  }
  const pathLen = (p) => p.reduce((s, q, i) => (i ? s + Math.hypot(q.x - p[i - 1].x, q.y - p[i - 1].y) : 0), 0);

  // Per-point credit: full within TOL of the other path, fading linearly to none at NEAR.
  const credit = (d) => (d <= TOL ? 1 : d >= NEAR ? 0 : (NEAR - d) / (NEAR - TOL));

  // Score = mean of: how closely your line follows the real path,
  // and how closely your line covers the real path.
  function grade(raw) {
    const pts = resample(raw, STEP);
    const tags = pts.map((p) => { const d = distPoly(p, truth); return d <= TOL ? 'g' : d <= NEAR ? 'y' : 'x'; });
    const prec = pts.reduce((s, p) => s + credit(distPoly(p, truth)), 0) / pts.length;
    const cov = truth.reduce((s, p) => s + credit(distPoly(p, pts)), 0) / truth.length;
    return { pts, tags, score: (prec + cov) / 2 };
  }

  // ---------- layout ----------
  let scale = 1;   // CSS pixels per design unit (pointer mapping)
  function fit() {
    cv.width = Math.round(W / PX); cv.height = Math.round(H / PX);
    scale = cv.getBoundingClientRect().width / W;
    ctx.setTransform(cv.width / W, 0, 0, cv.width / W, 0, 0);
  }
  addEventListener('resize', fit);

  // ---------- state ----------
  const marbleAt = (i) => trace[Math.min(i, trace.length - 1)];
  // play impact sounds for trace steps in (from, to]
  function bumps(from, to) {
    for (let k = from + 1; k <= Math.min(to, trace.length - 1); k++) {
      if (trace[k].h > 90) Sfx.bounce(trace[k].h, trace[k].k);
    }
  }
  let lastI = 0, lastTick = 0, lastTickAt = 0;
  function setPhase(p) {
    S.phase = p; S.t0 = performance.now(); lastI = 0; lastTick = 0; lastTickAt = 0;
    S.popped = false; $('hint').classList.remove('pop');
    ui();
  }

  const dots = [...document.querySelectorAll('.dots i')];
  function load(i) {
    li = i;
    ({ lv, trace, iPrev, truth } = D[i]);
    S.guess = null; S.cur = [];
    $('lname').textContent = 'Level ' + (i + 1) + ' \u00b7 ' + lv.name;
    dots.forEach((d, k) => { d.className = k < i ? 'done' : k === i ? 'cur' : ''; });
  }

  function ui() {
    const p = S.phase, done = p === 'over' || p === 'replay';
    $('roll').disabled = !(p === 'draw' && pathLen(S.cur) > 40);
    const hasLine = p === 'draw' && S.cur.length > 1;
    if (!hasLine) S.tool = 'draw';
    $('clear').disabled = !hasLine;
    $('erase').disabled = !hasLine;
    $('erase').classList.toggle('on', S.tool === 'erase');
    $('replay').disabled = !(p === 'draw' || p === 'over');
    $('roll').style.display = $('clear').style.display = $('erase').style.display = done ? 'none' : '';
    $('next').style.display = p === 'over' ? '' : 'none';
    $('next').textContent = li < LEVELS.length - 1 ? 'Next level' : 'See results';
    const hint = $('hint');
    hint.classList.toggle('score', done || p === 'reveal');
    if (p === 'preview') hint.textContent = 'Watch\u2026';
    else if (p === 'draw') hint.textContent = S.tool === 'erase' ? 'Drag along your line to erase' : S.cur.length > 1 ? 'Keep drawing, or lift and continue' : 'Draw from the marble';
    else if (p === 'reveal') hint.textContent = '0%';   // frame() counts it up
    else if (done) hint.textContent = pct(S.guess.score) + '%';
    else hint.textContent = '';
  }

  // ---------- input ----------
  function pos(e) {
    const r = cv.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  }
  // Eraser rewinds the line: it drops everything after the last point under the brush,
  // so the remainder is always one connected path from the marble.
  function erase(p) {
    for (let i = S.cur.length - 1; i >= 0; i--) {
      if (Math.hypot(p.x - S.cur[i].x, p.y - S.cur[i].y) <= ERASE_R) {
        S.cur.length = i;
        if (S.cur.length < 2) S.cur = [];
        ui();
        return;
      }
    }
  }
  function extend(p) {
    const l = S.cur[S.cur.length - 1];
    if (Math.hypot(p.x - l.x, p.y - l.y) > 3) { S.cur.push(p); ui(); }
  }
  cv.addEventListener('pointerdown', (e) => {
    if (S.phase !== 'draw') return;
    const p = pos(e);
    S.hover = p;
    if (S.tool === 'erase') {
      cv.setPointerCapture(e.pointerId);
      S.drawing = 'erase'; erase(p);
      return;
    }
    if (S.cur.length > 1) {
      // Lift-and-continue: wherever you press, the stroke links on from the end of the existing line.
      cv.setPointerCapture(e.pointerId);
      S.drawing = true; extend(p);
      return;
    }
    const m = marbleAt(iPrev);
    if (Math.hypot(p.x - m.x, p.y - m.y) > 55) { $('hint').textContent = 'Start at the marble'; return; }
    cv.setPointerCapture(e.pointerId);
    S.cur = [{ x: m.x, y: m.y }, p];
    S.drawing = true; ui();
  });
  cv.addEventListener('pointermove', (e) => {
    const p = pos(e);
    S.hover = p;
    if (!S.drawing) return;
    if (S.drawing === 'erase') erase(p); else extend(p);
  });
  const up = (e) => { S.drawing = false; if (e.pointerType !== 'mouse') S.hover = null; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('pointerleave', () => { if (!S.drawing) S.hover = null; });

  function start() { S.autoResults = false; load(results.length); setPhase('preview'); }

  // Instructions open automatically on the very first visit only; the "?" button reopens them any time.
  const SEEN_KEY = 'marbolium:seen';
  const intro = $('intro'), play = $('play');
  let helpAt = 0;   // timestamp while the card is reopened mid-game (the game clock is paused meanwhile)
  function openHelp() {
    if (intro.classList.contains('on')) return;
    helpAt = performance.now(); play.textContent = 'Got it'; intro.classList.add('on'); play.focus();
  }
  function closeHelp() {
    const dt = performance.now() - helpAt;
    S.t0 += dt; if (S.guess) S.guess.t0 += dt;
    helpAt = 0; intro.classList.remove('on');
  }
  play.onclick = () => {
    Sfx.unlock(); Sfx.click();
    if (helpAt) { closeHelp(); return; }
    intro.classList.remove('on'); start();
  };
  $('help').onclick = () => { Sfx.click(); openHelp(); };
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && helpAt) closeHelp(); });
  $('replay').onclick = () => {
    Sfx.click();
    if (S.phase === 'over') { setPhase('replay'); return; }
    S.cur = [];
    setPhase('preview');
  };
  $('clear').onclick = () => { Sfx.click(); S.cur = []; ui(); };
  $('erase').onclick = () => { Sfx.click(); S.tool = S.tool === 'erase' ? 'draw' : 'erase'; ui(); };
  $('next').onclick = () => {
    Sfx.click();
    if (li < LEVELS.length - 1) { load(li + 1); setPhase('preview'); }
    else openResults();
  };
  $('roll').onclick = () => {
    Sfx.roll();
    const g = grade(S.cur);
    g.t0 = performance.now();
    S.guess = results[li] = g; S.cur = [];
    saveResults();
    setPhase('reveal');
    $('roll').disabled = $('clear').disabled = $('erase').disabled = $('replay').disabled = true;
  };

  // ---------- drawing ----------
  // All helpers take the context so the same art renders on the stage, thumbnails and share image.
  function line(c, pts, color, w, alpha) {
    if (pts.length < 2) return;
    c.globalAlpha = alpha == null ? 1 : alpha;
    c.strokeStyle = color; c.lineWidth = w; c.lineCap = c.lineJoin = 'round';
    c.beginPath(); c.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) c.lineTo(pts[i].x, pts[i].y);
    c.stroke(); c.globalAlpha = 1;
  }
  function tagged(c, g, upto, alpha, w) {
    for (let i = 1; i < Math.min(g.pts.length, upto); i++) {
      c.globalAlpha = alpha; c.strokeStyle = TAG[g.tags[i]]; c.lineWidth = w || 6; c.lineCap = 'round';
      c.beginPath(); c.moveTo(g.pts[i - 1].x, g.pts[i - 1].y); c.lineTo(g.pts[i].x, g.pts[i].y); c.stroke();
    }
    c.globalAlpha = 1;
  }
  function marble(c, p, ring, r) {
    if (ring) {
      const k = (performance.now() % 1400) / 1400;
      c.strokeStyle = CYAN; c.globalAlpha = 1 - k; c.lineWidth = 3;
      c.beginPath(); c.arc(p.x, p.y, R + 4 + k * 22, 0, 7); c.stroke(); c.globalAlpha = 1;
    }
    c.fillStyle = MARBLE; c.beginPath(); c.arc(p.x, p.y, r || R, 0, 7); c.fill();
  }
  // ---------- obstacles ----------
  // Everything the marble touches except the marble itself: ramps, props and the receptacle. Each is drawn in its own
  // colour: a tinted body, a solid outline where the marble collides, and (on the stage only) fine detail on top.
  // Props are drawn at their anchor (bottom centre), mirrored when f = -1.
  let K = 1;   // opacity of the whole layer; thumbnails are a touch dimmer
  const poly = (c, a) => { c.beginPath(); c.moveTo(a[0], a[1]); for (let i = 2; i < a.length; i += 2) c.lineTo(a[i], a[i + 1]); c.stroke(); };
  const arc = (c, x, y, r, a0, a1) => { c.beginPath(); c.arc(x, y, r, a0 == null ? 0 : a0, a1 == null ? 7 : a1); c.stroke(); };
  const dot = (c, x, y, r) => { c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); };
  const curve = (c, x0, y0, cx, cy, x1, y1) => { c.beginPath(); c.moveTo(x0, y0); c.quadraticCurveTo(cx, cy, x1, y1); c.stroke(); };
  const ink = (c, col, w, a) => { c.strokeStyle = c.fillStyle = col; c.lineWidth = w == null ? 2 : w; c.globalAlpha = K * (a == null ? 0.9 : a); };

  const WOOD = '#d9894b', METAL = '#8fa6c4', GREEN = '#5dff9a';
  // Outline colour per polyline (index into Sim.PROPS[k].lines, last one repeats) and per ball.
  const STYLE = {
    apple:   { balls: ['#ff4f6d'] },
    tennis:  { balls: ['#d4ff3a'] },
    golf:    { balls: ['#f2f7ff'] },
    cherry:  { balls: ['#ff2e63'] },
    duck:    { lines: ['#ff8a1f'], balls: ['#ffd23f'] },
    can:     { lines: ['#3ef0ff'] },
    books:   { lines: ['#ff4fd8', GREEN, '#ffb02e'] },
    cheese:  { lines: ['#ffd23f'] },
    toaster: { lines: ['#b8c7e0', '#ffb02e', '#ffb02e', METAL], balls: ['#ff4fd8'] },
    bench:   { lines: [WOOD, WOOD, METAL, METAL] },
  };
  const ART = {
    apple(c) {
      ink(c, '#c98a4b', 3, 1); curve(c, 0, -49, 1, -55, 6, -60);
      ink(c, GREEN, 3, 1); c.beginPath(); c.moveTo(3, -56); c.quadraticCurveTo(12, -68, 24, -60); c.quadraticCurveTo(14, -50, 3, -56); c.fill(); c.stroke();
      ink(c, '#ffd0d8', 2, 0.8); arc(c, 0, -25, 15, 3.4, 4.4);
    },
    tennis(c) {
      c.beginPath(); c.arc(0, -22, 18, 0, 7); c.clip();
      ink(c, '#f4ffd0', 2, 0.9); arc(c, -26, -22, 21, -1.2, 1.2); arc(c, 26, -22, 21, Math.PI - 1.2, Math.PI + 1.2);
    },
    golf(c) { ink(c, '#9fb4d0', 2, 1); for (const [x, y] of [[-4, -18], [3, -19], [-1, -11], [6, -12], [-7, -10]]) dot(c, x, y, 1.6); },
    cherry(c) {
      ink(c, GREEN, 2, 1); curve(c, 0, -17, 2, -28, 11, -34);
      c.beginPath(); c.moveTo(11, -34); c.quadraticCurveTo(16, -42, 24, -37); c.quadraticCurveTo(18, -31, 11, -34); c.fill(); c.stroke();
      ink(c, '#ffd0d8', 2, 0.9); dot(c, -3, -12, 1.5);
    },
    duck(c) { ink(c, '#06101f', 2, 1); dot(c, 23, -66, 2.2); ink(c, '#ff9f1f', 2, 1); arc(c, -4, -27, 13, 0.2, 2.2); },
    can(c) {
      ink(c, '#e6fbff', 2, 0.9); poly(c, [-22, -76, 22, -76]); poly(c, [-22, -62, 22, -62]); poly(c, [-22, -14, 22, -14]);
      ink(c, '#ff4fd8', 3, 1); curve(c, -14, -42, -7, -54, 0, -42); curve(c, 0, -42, 7, -30, 14, -42);
    },
    books(c) {
      ink(c, '#e6fbff', 2, 0.85);
      for (const l of Sim.PROPS.books.lines) {
        const xl = l[0], yb = l[1], yt = l[3], xr = l[4], ym = (yb + yt) / 2;
        poly(c, [xl + 5, yb - 3, xl + 5, yt + 3]); poly(c, [xl + 10, ym, xr, ym]);
      }
    },
    toaster(c) {
      ink(c, '#6f8bb0', 2, 1); poly(c, [-88, -12, 88, -12]); poly(c, [78, -100, 78, -64]);
      ink(c, '#ff4fd8', 2, 1); arc(c, -60, -62, 9); arc(c, -60, -62, 3);
      // the toast's inner crust: each slice outline shrunk toward its middle
      ink(c, '#c26a1a', 2, 1);
      [1, 2].forEach((i) => {
        const l = Sim.PROPS.toaster.lines[i], cx = i === 1 ? -28 : 28, a = [];
        for (let j = 0; j < l.length; j += 2) a.push(cx + (l[j] - cx) * 0.7, -134 + (l[j + 1] + 134) * 0.7);
        poly(c, a);
      });
    },
    bench(c) { ink(c, '#8a4f24', 2, 1); poly(c, [-90, -48, 90, -48]); poly(c, [84, -60, 106, -158]); },
    cheese(c) { ink(c, '#c98a1f', 2, 1); arc(c, 22, -12, 5); arc(c, -14, -6, 3); arc(c, 46, -24, 4); },
  };

  function drawProp(c, p, w, fine) {
    const P = Sim.PROPS[p.k], S = STYLE[p.k], lines = P.lines || [], balls = P.balls || [];
    c.save(); c.translate(p.x, p.y); c.scale(p.f, 1);
    c.lineCap = c.lineJoin = 'round';
    lines.forEach((l, i) => {
      const col = S.lines[Math.min(i, S.lines.length - 1)];
      c.beginPath(); c.moveTo(l[0], l[1]);
      for (let j = 2; j < l.length; j += 2) c.lineTo(l[j], l[j + 1]);
      ink(c, col, w, 0.4); c.fill();
      ink(c, col, w, 1); c.stroke();
    });
    balls.forEach(([x, y, r], i) => {
      const col = S.balls[Math.min(i, S.balls.length - 1)];
      if (fine) { ink(c, col, w, 0.45); dot(c, x, y, r); ink(c, col, w, 1); arc(c, x, y, r - w / 2); } else { ink(c, col, w, 1); dot(c, x, y, r); }
    });
    if (fine) ART[p.k](c);
    c.restore();
  }

  // A ramp dressed as a ruler (tick marks) or a plank (grain); the body hangs 16 units under the rolling surface.
  const RAMP = { ruler: '#ffd23f', plank: WOOD };
  function drawRamp(c, kind, i, seg, w, fine) {
    const [x1, y1, x2, y2] = seg, col = RAMP[kind];
    c.save(); c.lineCap = c.lineJoin = 'round';
    if (fine) {
      const L = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / L, uy = (y2 - y1) / L;
      const s = ux >= 0 ? 1 : -1, nx = -uy * s, ny = ux * s;
      const body = [x1, y1, x1 + nx * 16, y1 + ny * 16, x2 + nx * 16, y2 + ny * 16, x2, y2];
      c.beginPath(); c.moveTo(body[0], body[1]); for (let j = 2; j < 8; j += 2) c.lineTo(body[j], body[j + 1]);
      ink(c, col, 2, 0.22); c.fill();
      ink(c, col, 2, 0.7); poly(c, body);
      if (kind === 'ruler') {
        ink(c, col, 2, 0.9);
        for (let d = 10, k = 1; d < L - 6; d += 8, k++) {
          const bx = x1 + ux * d + nx * 3, by = y1 + uy * d + ny * 3, len = k % 5 === 0 ? 9 : 5;
          poly(c, [bx, by, bx + nx * len, by + ny * len]);
        }
      } else {
        ink(c, '#f0b27a', 2, 0.8);
        for (let d = 14 + ((i * 23) % 17); d < L - 30; d += 38) {
          poly(c, [x1 + ux * d + nx * 7, y1 + uy * d + ny * 7, x1 + ux * (d + 16) + nx * 7, y1 + uy * (d + 16) + ny * 7]);
          poly(c, [x1 + ux * (d + 12) + nx * 11, y1 + uy * (d + 12) + ny * 11, x1 + ux * (d + 24) + nx * 11, y1 + uy * (d + 24) + ny * 11]);
        }
      }
    }
    ink(c, col, w, 1); poly(c, seg);
    c.restore();
  }

  // The receptacle at the bottom: a cereal bowl, a mug with a handle, or a flowerpot.
  const GOAL = { bowl: ['#5dff9a', '#c8ffe0'], mug: ['#ff7a45', '#ffd9c4'], pot: ['#e0663f', '#ffc2a8'] };
  function drawGoal(c, g, segs, w, fine) {
    const [col, light] = GOAL[g.kind], cx = (g.x1 + g.x2) / 2, hw = (g.x2 - g.x1) / 2;
    c.save(); c.lineCap = c.lineJoin = 'round';
    c.beginPath(); c.moveTo(segs[0][0], segs[0][1]); c.lineTo(segs[0][2], segs[0][3]); c.lineTo(segs[1][2], segs[1][3]); c.lineTo(segs[2][2], segs[2][3]);
    ink(c, col, w, 0.22); c.fill();
    ink(c, col, w, 1); for (const s of segs) poly(c, s);
    if (fine) {
      if (g.kind === 'mug') {
        ink(c, light, 2, 0.8); poly(c, [cx - hw, 428, cx + hw, 428]); poly(c, [cx - hw, 470, cx + hw, 470]);
        const a0 = g.f > 0 ? -Math.PI / 2 : Math.PI / 2;
        ink(c, col, 6, 1); arc(c, cx + g.f * (hw + 3), 456, 14, a0, a0 + Math.PI);
      } else if (g.kind === 'pot') {
        ink(c, light, 2, 0.8);
        poly(c, [cx - hw - 19, 440, cx - hw - 19, 447, cx - hw - 12, 447]); poly(c, [cx + hw + 19, 440, cx + hw + 19, 447, cx + hw + 12, 447]);
        poly(c, [cx - hw - 11, 453, cx + hw + 11, 453]);
      } else {
        ink(c, light, 2, 0.8);
        poly(c, [cx - hw - 25, 450, cx + hw + 25, 450]); poly(c, [cx - hw + 6, 488, cx - hw + 6, 494, cx + hw - 6, 494, cx + hw - 6, 488]);
      }
    }
    c.restore();
  }

  // `fine` (stage-size strokes) adds detail; thick strokes (thumbnails, share image) stay solid shapes.
  function track(c, level, w, alpha) {
    const fine = w <= 8;
    K = alpha;
    level.skin.forEach((s, i) => drawRamp(c, s, i, level.segs[i], w, fine));
    for (const p of level.props) drawProp(c, p, w, fine);
    drawGoal(c, level.goal, level.segs.slice(-3), w, fine);
    c.globalAlpha = 1;
  }
  const thin = (arr) => arr.filter((_, k) => k % 6 === 0);

  function frame(now) {
    ctx.clearRect(0, 0, W, H);
    track(ctx, lv, 6, 1);
    const m15 = marbleAt(iPrev);

    if (S.phase === 'intro') {
      marble(ctx, trace[0]);
    } else if (S.phase === 'preview') {
      const i = Math.max(0, Math.min(iPrev, Math.floor((now - S.t0) / 1000 / DT)));
      bumps(lastI, i); lastI = i;
      line(ctx, thin(trace.slice(0, i + 1)), INK, 2, 0.3);
      marble(ctx, marbleAt(i));
      if (i >= iPrev) setPhase('draw');
    } else if (S.phase === 'draw' || S.phase === 'reveal') {
      line(ctx, thin(trace.slice(0, iPrev + 1)), INK, 2, 0.3);
      let upto = 1e9;
      if (S.phase === 'reveal') {
        // One eased progress value drives the drawn line, the percent and the ticks.
        const g = S.guess, el = now - g.t0 - REVEAL_DELAY, p = easeOut(clamp01(el / REVEAL_MS));
        upto = p >= 1 ? g.pts.length : 1 + Math.floor(p * (g.pts.length - 1));
        $('hint').textContent = pct(p * g.score) + '%';
        if (upto > lastTick && now - lastTickAt > 55) { Sfx.tick(g.tags[upto - 1]); lastTickAt = now; }
        lastTick = Math.max(lastTick, upto);
        if (el >= REVEAL_MS && !S.popped) { S.popped = true; $('hint').classList.add('pop'); }
        if (el >= REVEAL_MS + REVEAL_HOLD) setPhase('replay');
      }
      if (S.guess) tagged(ctx, S.guess, upto, 1);
      line(ctx, S.cur, PINK, 6, 1);
      marble(ctx, m15, S.phase === 'draw' && S.cur.length < 2);
      if (S.phase === 'draw' && S.tool === 'erase' && S.hover) {
        ctx.strokeStyle = INK; ctx.globalAlpha = 0.5; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(S.hover.x, S.hover.y, ERASE_R, 0, 7); ctx.stroke(); ctx.globalAlpha = 1;
      }
    } else {
      const over = S.phase === 'over';
      const i = over ? trace.length - 1 : Math.max(0, Math.min(trace.length - 1, Math.floor((now - S.t0) / 1000 / DT)));
      if (!over) { bumps(lastI, i); lastI = i; }
      tagged(ctx, S.guess, 1e9, 0.45);
      line(ctx, thin(trace.slice(0, i + 1)).concat(over ? [trace[i]] : []), INK, 3, 0.6);
      marble(ctx, marbleAt(i));
      if (!over && i >= trace.length - 1) {
        setPhase('over'); Sfx.score(S.guess.score);
        if (li === LEVELS.length - 1 && !S.autoResults) { S.autoResults = true; setTimeout(openResults, 900); }
      }
    }
    requestAnimationFrame(frame);
  }

  // ---------- results ----------
  const avg = () => results.reduce((s, g) => s + g.score, 0) / results.length;

  // Finished level i: board, true path, and the player's tagged line.
  function drawThumb(c, i, k) {
    const d = D[i], g = results[i];
    c.save();
    c.beginPath(); c.rect(0, 0, W, H); c.clip();
    c.fillStyle = BG; c.fillRect(0, 0, W, H);
    track(c, d.lv, 6 * k, 0.85);
    tagged(c, g, 1e9, 0.5, 3.5 * k);
    line(c, thin(d.trace).concat([d.trace[d.trace.length - 1]]), INK, 1.8 * k, 0.9);
    marble(c, d.trace[d.iPrev], false, R * Math.min(k, 2));
    c.restore();
  }

  // Celebration scales with the average: a plain label stamp (<50%) up to sparkles
  // (75%+) and confetti cannons with a glowing score (90%+).
  const TIERS = [
    { min: 90, lv: 3, name: 'Perfect!' },
    { min: 75, lv: 2, name: 'Great!' },
    { min: 50, lv: 1, name: 'Nice!' },
    { min: 0, lv: 0, name: 'Good start' },
  ];
  const FX_COLORS = ['#3ef0ff', '#ff4fd8', '#5dff9a', '#ffe14f', '#e6fbff'];
  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rnd = (a, b) => a + Math.random() * (b - a);

  // Particle layer over the results overlay. One shared list and loop; the loop ends
  // once every particle has faded. A new run (runId bump) abandons it.
  const fxParts = [];
  let fxLoop = 0;
  function emit(run, spawn) {
    const cv = $('fx'), c = cv.getContext('2d');
    if (!fxLoop) { cv.width = innerWidth; cv.height = innerHeight; }
    spawn(fxParts);
    if (fxLoop) return;
    fxLoop = run;
    let last = performance.now();
    (function step(now) {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      c.clearRect(0, 0, cv.width, cv.height);
      if (run !== runId) { fxParts.length = 0; fxLoop = 0; return; }
      for (let i = fxParts.length - 1; i >= 0; i--) {
        const p = fxParts[i];
        p.life -= dt;
        if (p.life <= 0 || p.y > cv.height + 20) { fxParts.splice(i, 1); continue; }
        const drag = Math.exp(-p.drag * dt);
        p.vx *= drag; p.vy = p.vy * drag + p.g * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.ph += p.spin * dt;
        c.globalAlpha = Math.min(1, p.life / 0.3);
        c.fillStyle = p.color;
        const w = p.flip ? Math.max(2, Math.round(p.s * Math.abs(Math.cos(p.ph)))) : p.s;
        c.fillRect(Math.round(p.x), Math.round(p.y), w, p.s);
      }
      c.globalAlpha = 1;
      if (fxParts.length) requestAnimationFrame(step); else fxLoop = 0;
    })(last);
  }

  const particle = (x, y, ang, sp, o) => Object.assign({
    x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, g: 300, drag: 1.5, life: rnd(0.7, 1.1),
    s: 4 * Math.round(rnd(1, 2.5)), color: FX_COLORS[(Math.random() * FX_COLORS.length) | 0], ph: rnd(0, 6), spin: 0, flip: false,
  }, o);

  function sparkles(parts, x, y, n) {
    for (let i = 0; i < n; i++) parts.push(particle(x, y, rnd(0, Math.PI * 2), rnd(120, 420)));
  }

  function confetti(parts, n) {
    const w = innerWidth, h = innerHeight;
    for (let i = 0; i < n; i++) {
      const left = i % 2 === 0, ang = left ? rnd(-1.45, -0.8) : rnd(-Math.PI + 0.8, -Math.PI + 1.45);
      parts.push(particle(left ? 0 : w, h, ang, rnd(h * 0.9, h * 1.5), {
        g: 1300, drag: 1.1, life: rnd(1.6, 2.6), s: 4 * Math.round(rnd(1.5, 3)), spin: rnd(6, 14), flip: true,
      }));
    }
  }

  function celebrate(run) {
    const a = pct(avg()), t = TIERS.find((x) => a >= x.min);
    const rank = $('rank'), el = $('ravg');
    rank.textContent = t.name;
    rank.classList.add('show');
    Sfx.cheer(t.lv);
    if (t.lv >= 1) el.classList.add('pop');
    if (reducedMotion()) return;
    if (t.lv >= 2) {
      const r = el.getBoundingClientRect();
      emit(run, (parts) => sparkles(parts, r.left + r.width / 2, r.top + r.height / 2, t.lv === 2 ? 36 : 56));
    }
    if (t.lv >= 3) {
      el.classList.add('glow');
      $('results').querySelector('.card').classList.add('flash');
      emit(run, (parts) => confetti(parts, 70));
      setTimeout(() => { if (run === runId) emit(run, (parts) => confetti(parts, 70)); }, 450);
    }
  }

  // Animate el's text (and an optional meter) from 0 to `to` with an eased count-up.
  let runId = 0;
  function countUp(run, el, to, delay, dur, meter) {
    const t0 = performance.now() + delay;
    (function tick(now) {
      if (run !== runId) return;
      const p = easeOut(clamp01((now - t0) / dur));
      el.textContent = pct(p * to) + '%';
      if (meter) meter.style.width = p * to * 100 + '%';
      if (p < 1) requestAnimationFrame(tick);
      else el.classList.add('done');
    })(performance.now());
  }

  function openResults() {
    const rows = $('rrows'), run = ++runId;
    rows.textContent = '';
    results.forEach((g, i) => {
      const row = document.createElement('div');
      row.className = 'row';
      row.innerHTML = '<canvas></canvas><div class="meta"><b>Level ' + (i + 1) + '</b><span>' + LEVELS[i].name +
        '</span><div class="meter"><i></i></div></div><div class="pc">0%</div>';
      rows.appendChild(row);
      const c = row.querySelector('canvas');
      c.width = 112; c.height = 70;
      const x = c.getContext('2d');
      x.setTransform(c.width / W, 0, 0, c.width / W, 0, 0);
      drawThumb(x, i, 3.5);
      countUp(run, row.querySelector('.pc'), g.score, 500 + i * 260, 1200, row.querySelector('.meter i'));
    });
    const ravg = $('ravg'), card = $('results').querySelector('.card');
    ravg.textContent = '0%';
    ravg.className = 'avg';
    card.classList.remove('flash');
    $('rank').classList.remove('show');
    countUp(run, ravg, avg(), 250, 2000);
    setTimeout(() => { if (run === runId) celebrate(run); }, 2350);
    $('share').textContent = 'Share';
    $('results').classList.add('on');
  }

  // ---------- share image ----------
  // Pixel fonts must be loaded before they can be drawn on a canvas.
  const fontsReady = () => Promise.all(['40px ' + PIXEL, '40px ' + TERM].map((f) => document.fonts.load(f)));
  function renderShare() {
    const cw = 1080, ch = 1920, pad = 64;
    const out = document.createElement('canvas');
    out.width = cw; out.height = ch;
    const c = out.getContext('2d');
    c.fillStyle = BG; c.fillRect(0, 0, cw, ch);
    c.strokeStyle = CYAN; c.lineWidth = 8; c.strokeRect(20, 20, cw - 40, ch - 40);

    c.textBaseline = 'alphabetic';
    c.textAlign = 'left'; c.fillStyle = PINK; c.font = '40px ' + PIXEL;
    c.fillText('MARBOLIUM', pad + 4, 124);
    c.fillStyle = CYAN; c.fillText('MARBOLIUM', pad, 120);
    c.textAlign = 'right'; c.fillStyle = MUTE; c.font = '44px ' + TERM;
    c.fillText(new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }), cw - pad, 118);

    const total = pct(avg()) + '%';
    c.textAlign = 'center'; c.font = '168px ' + PIXEL;
    c.fillStyle = PINK; c.fillText(total, cw / 2 + 8, 408);
    c.fillStyle = INK; c.fillText(total, cw / 2, 400);
    c.fillStyle = MUTE; c.font = '48px ' + TERM;
    c.fillText('AVERAGE ACCURACY', cw / 2, 472);

    c.fillStyle = LINE; c.fillRect(pad, 504, cw - pad * 2, 4);

    const tw = 360, th = 225, gap = 25;
    results.forEach((g, i) => {
      const y = 536 + i * (th + gap);
      c.save(); c.translate(pad, y); c.scale(tw / W, tw / W); drawThumb(c, i, 2.8); c.restore();
      c.strokeStyle = CYAN; c.lineWidth = 4; c.strokeRect(pad - 2, y - 2, tw + 4, th + 4);
      c.textAlign = 'left';
      c.fillStyle = MUTE; c.font = '44px ' + TERM; c.fillText('LEVEL ' + (i + 1), 488, y + 46);
      c.fillStyle = INK; c.font = '40px ' + PIXEL; c.fillText(LEVELS[i].name.toUpperCase(), 488, y + 108);
      c.fillStyle = TAG.g; c.font = '72px ' + PIXEL; c.fillText(pct(g.score) + '%', 488, y + 200);
    });

    c.textAlign = 'center'; c.fillStyle = MUTE; c.font = '44px ' + TERM;
    c.fillText('CAN YOU BEAT IT?', cw / 2, ch - 56);
    return out;
  }

  function flash(btn, text) {
    btn.textContent = text;
    setTimeout(() => { if (btn.textContent === text) btn.textContent = 'Share'; }, 2000);
  }
  if (DEV) {
    const again = document.createElement('button');
    again.textContent = 'Play again';
    again.onclick = () => {
      Sfx.click();
      runId++;
      results.length = 0;
      $('results').classList.remove('on');
      start();
    };
    $('share').parentNode.prepend(again);
  }

  // Copy the share image to the clipboard; if the browser refuses, download it instead.
  // The blob is passed as a promise so Safari accepts it inside the click gesture.
  $('share').onclick = async function () {
    Sfx.click();
    const btn = this;
    const blob = fontsReady().then(() => new Promise((res) => renderShare().toBlob(res, 'image/png')));
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      flash(btn, 'Copied!');
    } catch (err) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await blob);
      a.download = 'marbolium-results.png';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      flash(btn, 'Saved image');
    }
  };

  const mute = $('mute');
  const mset = () => { mute.textContent = Sfx.on ? 'SND ON' : 'SND OFF'; mute.classList.toggle('off', !Sfx.on); };
  mute.onclick = () => { Sfx.toggle(); mset(); };
  mset();

  if (results.length === LEVELS.length) {
    // Already played today: straight to the results, no way back into a level.
    load(LEVELS.length - 1); S.autoResults = true;
    fit(); ui(); openResults();
  } else {
    load(results.length); fit(); ui();
    let seen = false;
    try { seen = !!localStorage.getItem(SEEN_KEY); localStorage.setItem(SEEN_KEY, '1'); } catch (e) {}
    if (seen) {
      // No Play click to unlock audio, so do it on the first touch instead.
      addEventListener('pointerdown', () => Sfx.unlock(), { once: true });
      start();
    } else intro.classList.add('on');
  }
  requestAnimationFrame(frame);
  window.__marbolium = { S, results, D, grade, renderShare, openResults };
})();
