(function () {
  const { W, H, R, DT } = Sim;
  // Same five levels for everyone on a given local calendar day, easiest first.
  const today = new Date();
  const DAY = today.getFullYear() + '-' + (today.getMonth() + 1) + '-' + today.getDate();
  const LEVELS = Sim.dailyLevels(DAY);
  const TOL = 9, NEAR = 28, STEP = 5, ERASE_R = 18, START_R = 55;
  const REVEAL_DELAY = 150, REVEAL_MS = 1800, REVEAL_HOLD = 450;
  // Blueprint palette: blue ink on pale drafting paper; only the graded line uses signal colours.
  const INK = '#173a73', MUTE = '#5d7ba6', LINE = '#b9cde6', BG = '#fbfdff';
  const ACCENT = '#2563d9';
  const TAG = { g: '#14915a', y: '#e0a000', x: '#d6403f' };
  const FONT = '"Architects Daughter", "Bradley Hand", "Segoe Print", cursive';
  const dprNow = () => Math.min(window.devicePixelRatio || 1, 3);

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
  // Storage is user-editable and survives code changes: only well-formed entries are trusted, and since a level
  // cannot be skipped, restoring stops at the first bad one.
  const wellFormed = (g) => !!g && Array.isArray(g.pts) && Array.isArray(g.tags) && g.pts.length > 1 && g.pts.length === g.tags.length &&
    typeof g.score === 'number' && g.score >= 0 && g.score <= 1 &&
    g.pts.every((p) => !!p && Number.isFinite(p.x) && Number.isFinite(p.y)) && g.tags.every((t) => typeof TAG[t] === 'string');
  function restoreResults() {
    if (DEV) return;
    try {
      const saved = JSON.parse(localStorage.getItem(DAY_KEY) || '[]');
      if (!Array.isArray(saved)) return;
      for (const g of saved.slice(0, LEVELS.length)) {
        if (!wellFormed(g)) break;
        results.push({ pts: g.pts, tags: g.tags, score: g.score });
      }
    } catch (e) {}
  }
  restoreResults();

  const S = {
    phase: 'intro',      // intro | preview | draw | reveal | replay | over
    t0: 0,
    cur: [],
    drawing: false,
    ptype: 'mouse',      // pointerType of the latest pointer: touch/pen get larger grab areas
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
    const cssW = cv.getBoundingClientRect().width;
    if (!cssW) return;
    cv.width = Math.round(cssW * dprNow()); cv.height = Math.round(cssW * dprNow() * H / W);
    scale = cssW / W;
    ctx.setTransform(cv.width / W, 0, 0, cv.width / W, 0, 0);
  }
  addEventListener('resize', fit);
  // The canvas also changes size without a window resize (rotation settling, browser chrome sliding away, layout swaps).
  if (window.ResizeObserver) new ResizeObserver(fit).observe(cv);

  // ---------- state ----------
  const marbleAt = (i) => trace[Math.min(i, trace.length - 1)];
  // play impact sounds for trace steps in (from, to]
  function bumps(from, to) {
    for (let k = from + 1; k <= Math.min(to, trace.length - 1); k++) {
      if (trace[k].h > 90) Sfx.bounce(trace[k].h, trace[k].k);
    }
  }
  // Rolling hush: speed (px/s) of the marble at step i, weighted by how much of the last few steps it spent touching a surface.
  function rollSpeed(i) {
    const j = Math.max(0, i - 4);
    if (i <= j) return 0;
    let c = 0;
    for (let k = Math.max(1, i - 7); k <= i; k++) c += trace[k].c;
    const a = trace[j], b = trace[i];
    return (c / 8) * Math.hypot(b.x - a.x, b.y - a.y) / ((i - j) * DT);
  }
  let lastI = 0, lastTick = 0, lastTickAt = 0;
  function setPhase(p) {
    S.phase = p; S.t0 = performance.now(); lastI = 0; lastTick = 0; lastTickAt = 0;
    S.drawing = false; activeId = null;   // a finger still down (e.g. while another taps Roll) no longer draws
    S.popped = false; $('hint').classList.remove('pop');
    ui();
  }

  const dots = [...document.querySelectorAll('.dots i')];
  function load(i) {
    li = i;
    ({ lv, trace, iPrev, truth } = D[i]);
    S.guess = null; S.cur = []; S.drawing = false; activeId = null;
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
    else if (p === 'draw') hint.textContent = S.tool === 'erase' ? 'Drag along your line to erase': 'Draw your prediction';
    else if (p === 'reveal') hint.textContent = '0%';   // frame() counts it up
    else if (done) hint.textContent = pct(S.guess.score) + '%';
    else hint.textContent = '';
  }

  // ---------- input ----------
  function pos(e) {
    const r = cv.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  }
  // Fingers are fatter than cursors and the board shrinks on a phone, so the grab areas are floored in screen pixels.
  let activeId = null;   // the one pointer (finger, pen or mouse) currently drawing; any other is ignored
  const fingered = () => S.ptype !== 'mouse';
  const eraseR = () => (fingered() ? Math.max(ERASE_R, 24 / scale) : ERASE_R);
  const startR = () => (fingered() ? Math.max(START_R, 44 / scale) : START_R);
  // Eraser rewinds the line: it drops everything after the last point under the brush,
  // so the remainder is always one connected path from the marble.
  function erase(p) {
    for (let i = S.cur.length - 1; i >= 0; i--) {
      if (Math.hypot(p.x - S.cur[i].x, p.y - S.cur[i].y) <= eraseR()) {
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
    if (S.phase !== 'draw' || activeId !== null) return;
    S.ptype = e.pointerType;
    const p = pos(e);
    S.hover = p;
    const grab = (mode) => {
      try { cv.setPointerCapture(e.pointerId); } catch (err) {}
      activeId = e.pointerId; S.drawing = mode;
    };
    if (S.tool === 'erase') { grab('erase'); erase(p); return; }
    if (S.cur.length > 1) {
      // Lift-and-continue: wherever you press, the stroke links on from the end of the existing line.
      grab(true); extend(p);
      return;
    }
    const m = marbleAt(iPrev);
    if (Math.hypot(p.x - m.x, p.y - m.y) > startR()) { $('hint').textContent = 'Start at the marble'; return; }
    grab(true);
    S.cur = [{ x: m.x, y: m.y }, p];
    ui();
  });
  cv.addEventListener('pointermove', (e) => {
    if (S.drawing && e.pointerId !== activeId) return;   // a second finger must not steer the stroke
    S.ptype = e.pointerType;
    S.hover = pos(e);
    if (!S.drawing || S.phase !== 'draw') return;
    // Fast swipes arrive as one event per frame; the coalesced ones fill in the samples in between.
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    for (const ev of evs.length ? evs : [e]) {
      const p = pos(ev);
      if (S.drawing === 'erase') erase(p); else extend(p);
    }
  });
  const up = (e) => {
    if (e.pointerId !== activeId) return;
    activeId = null; S.drawing = false;
    if (e.pointerType !== 'mouse') S.hover = null;
  };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); cv.addEventListener('lostpointercapture', up);
  cv.addEventListener('pointerleave', () => { if (!S.drawing) S.hover = null; });
  cv.addEventListener('contextmenu', (e) => e.preventDefault());   // long-press on a phone must not open a menu mid-stroke

  function start() { S.autoResults = false; load(results.length); setPhase('preview'); }

  // The game clock stops while the help card is open or the page is hidden (phone locked, app switched):
  // the frame loop reads the frozen time, and releasing the last hold shifts the phase clocks by the time lost.
  const holds = new Set();
  let heldAt = 0;
  function hold(why) { if (!holds.size) heldAt = performance.now(); holds.add(why); }
  function release(why) {
    if (!holds.delete(why) || holds.size) return;
    const dt = performance.now() - heldAt;
    S.t0 += dt; if (S.guess) S.guess.t0 += dt;
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) hold('hidden'); else release('hidden'); });
  if (document.hidden) hold('hidden');

  // Instructions open automatically on the very first visit only; the "?" button reopens them any time.
  const SEEN_KEY = 'marbolium:seen';
  const intro = $('intro'), play = $('play');
  function openHelp() {
    if (intro.classList.contains('on')) return;
    hold('help'); play.textContent = 'Got it'; intro.classList.add('on'); play.focus();
  }
  function closeHelp() { intro.classList.remove('on'); release('help'); }
  play.onclick = () => {
    Sfx.unlock(); Sfx.click();
    if (holds.has('help')) { closeHelp(); return; }
    intro.classList.remove('on'); start();
  };
  $('help').onclick = () => { Sfx.click(); openHelp(); };
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && holds.has('help')) closeHelp(); });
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
    Sfx.launch();
    const g = grade(S.cur);
    g.t0 = performance.now();
    S.guess = results[li] = g; S.cur = [];
    saveResults();
    setPhase('reveal');
    $('roll').disabled = $('clear').disabled = $('erase').disabled = $('replay').disabled = true;
  };

  // ---------- drawing ----------
  // All helpers take the context so the same art renders on the stage, thumbnails and share image.
  // Paths are smoothed: quadratic curves through the midpoints of consecutive samples.
  function trail(c, pts) {
    c.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length - 1; i++) {
      c.quadraticCurveTo(pts[i].x, pts[i].y, (pts[i].x + pts[i + 1].x) / 2, (pts[i].y + pts[i + 1].y) / 2);
    }
    const l = pts[pts.length - 1];
    c.lineTo(l.x, l.y);
  }
  // ---------- pencil ----------
  // Strokes use a grainy pattern (a tile of speckled alpha in the pencil's colour) so they read as graphite or
  // coloured pencil on paper rather than flat vector lines.
  const penCache = {};
  function pen(c, color) {
    let p = penCache[color];
    if (!p) {
      const N = 96, t = document.createElement('canvas'); t.width = t.height = N;
      const x = t.getContext('2d'), im = x.createImageData(N, N), rgb = parseInt(color.slice(1), 16);
      for (let i = 0; i < im.data.length; i += 4) {
        im.data[i] = rgb >> 16; im.data[i + 1] = (rgb >> 8) & 255; im.data[i + 2] = rgb & 255;
        im.data[i + 3] = Math.random() < 0.16 ? 0 : 140 + Math.random() * 115;   // paper tooth: speckles the pencil skipped
      }
      x.putImageData(im, 0, 0);
      p = penCache[color] = c.createPattern(t, 'repeat');
    }
    return p;
  }
  const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
  const circ = (x, y, r, n) => {
    const a = [];
    for (let i = 0; i <= n; i++) { const t = i / n * 2 * Math.PI; a.push(x + r * Math.cos(t), y + r * Math.sin(t)); }
    return a;
  };
  // A hand-drawn stroke through the flat polyline `a`: resampled about every 16 units, each sample nudged by stable
  // seeded noise (so it never shimmers between frames), and traced twice, a firm pass and a thinner lighter one.
  // The caller sets strokeStyle. `closed`: the last point rejoins the first.
  function sketch(c, a, w, seed, closed) {
    const amp = 0.4 + w * 0.14, step = 16 * Math.max(1, w / 6);
    c.lineCap = c.lineJoin = 'round';
    for (let pass = 0; pass < 2; pass++) {
      c.lineWidth = pass ? Math.max(1, w * 0.45) : w;
      c.globalAlpha = K * (pass ? 0.6 : 0.92);
      let k = seed + pass * 977;
      const jit = () => (hash(k++) - 0.5) * 2 * amp;
      const fx = a[0] + jit(), fy = a[1] + jit();
      c.beginPath(); c.moveTo(fx, fy);
      for (let i = 0; i + 3 < a.length; i += 2) {
        const x0 = a[i], y0 = a[i + 1], x1 = a[i + 2], y1 = a[i + 3];
        const n = Math.max(1, Math.round(Math.hypot(x1 - x0, y1 - y0) / step));
        for (let s = 1; s <= n; s++) {
          if (closed && i + 4 >= a.length && s === n) c.lineTo(fx, fy);
          else c.lineTo(x0 + (x1 - x0) * s / n + jit(), y0 + (y1 - y0) * s / n + jit());
        }
      }
      c.stroke();
    }
  }
  // Parallel diagonal strokes covering the box: '/' for dir > 0, '\' otherwise. Caller strokes the path.
  function hatchLines(c, x0, y0, x1, y1, gap, dir) {
    const h = y1 - y0;
    c.beginPath();
    for (let d = x0 - h; d < x1; d += gap) {
      if (dir > 0) { c.moveTo(d, y1); c.lineTo(d + h, y0); } else { c.moveTo(d, y0); c.lineTo(d + h, y1); }
    }
  }
  const GRAPH = '#22262d';
  function line(c, pts, color, w, alpha, dash) {
    if (pts.length < 2) return;
    const a = alpha == null ? 1 : alpha;
    c.strokeStyle = pen(c, color); c.lineCap = c.lineJoin = 'round';
    if (dash) c.setLineDash(dash);
    c.globalAlpha = a; c.lineWidth = w;
    c.beginPath(); trail(c, pts); c.stroke();
    // a thinner, lighter second pass nudged aside, like going over the line twice
    c.save(); c.translate(w * 0.12 + 0.4, w * 0.1 + 0.3);
    c.globalAlpha = a * 0.55; c.lineWidth = Math.max(1, w * 0.45);
    c.beginPath(); trail(c, pts); c.stroke();
    c.restore();
    c.globalAlpha = 1;
    if (dash) c.setLineDash([]);
  }
  // The player's line, one smooth stroke per run of equally graded points.
  function tagged(c, g, upto, alpha, w) {
    const n = Math.min(g.pts.length, upto);
    for (let i = 1; i < n;) {
      const t = g.tags[i];
      let j = i;
      while (j + 1 < n && g.tags[j + 1] === t) j++;
      line(c, g.pts.slice(i - 1, j + 1), TAG[t], w || 6, alpha);
      i = j + 1;
    }
  }
  function marble(c, p, ring, r) {
    r = r || R;
    if (ring) {
      const k = (performance.now() % 1400) / 1400;
      c.strokeStyle = ACCENT; c.globalAlpha = 1 - k; c.lineWidth = 3;
      c.beginPath(); c.arc(p.x, p.y, R + 4 + k * 22, 0, 7); c.stroke(); c.globalAlpha = 1;
    }
    // A pencil sphere: paper-white disc, dense cross-hatching, a lifted highlight, and a sketched outline.
    const poly = circ(p.x, p.y, r, 20);
    c.save(); outline(c, poly); c.clip();
    c.fillStyle = '#f8fbff'; c.fill();
    // The hatching and three curled blue vanes turn with the marble (p.a, radians clockwise); the highlight stays put with the light.
    c.save(); c.translate(p.x, p.y); c.rotate(p.a || 0);
    c.strokeStyle = pen(c, GRAPH); c.lineCap = 'butt'; c.lineWidth = Math.max(1, r / 9);
    c.globalAlpha = 0.85; hatchLines(c, -r, -r, r, r, r * 0.32, 1); c.stroke();
    c.globalAlpha = 0.7; hatchLines(c, -r, -r, r, r, r * 0.32, -1); c.stroke();
    c.strokeStyle = pen(c, ACCENT); c.lineCap = 'round'; c.lineWidth = r * 0.3; c.globalAlpha = 0.9;
    for (let k = 0; k < 3; k++) {
      c.rotate(2 * Math.PI / 3);
      c.beginPath(); c.moveTo(r * 0.08, 0); c.bezierCurveTo(r * 0.4, -r * 0.55, r * 0.9, -r * 0.4, r * 1.1, 0); c.stroke();
    }
    c.restore();
    const g = c.createRadialGradient(p.x - r * 0.35, p.y - r * 0.4, 0, p.x - r * 0.35, p.y - r * 0.4, r * 0.55);
    g.addColorStop(0, 'rgba(251,253,255,1)'); g.addColorStop(1, 'rgba(251,253,255,0)');
    c.globalAlpha = 1; c.fillStyle = g; c.fillRect(p.x - r, p.y - r, 2 * r, 2 * r);
    c.restore();
    const k0 = K; K = 1;
    c.strokeStyle = pen(c, GRAPH); sketch(c, poly, Math.max(1.5, r / 6), 7, true);
    K = k0; c.globalAlpha = 1;
  }
  // ---------- obstacles ----------
  // Everything the marble touches except the marble itself: ramps, props and the receptacle. Each is a flat shape in its
  // own colour: a soft tinted body and a solid outline exactly where the marble collides.
  // Props are drawn at their anchor (bottom centre), mirrored when f = -1.
  let K = 1;   // opacity of the whole layer; thumbnails are a touch dimmer
  const outline = (c, a) => { c.beginPath(); c.moveTo(a[0], a[1]); for (let i = 2; i < a.length; i += 2) c.lineTo(a[i], a[i + 1]); };
  // Pencil shading: diagonal hatching clipped to the closed polygon `poly` (f scales it with the stroke width).
  function shade(c, poly, col, f, cross) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let i = 0; i < poly.length; i += 2) {
      x0 = Math.min(x0, poly[i]); x1 = Math.max(x1, poly[i]); y0 = Math.min(y0, poly[i + 1]); y1 = Math.max(y1, poly[i + 1]);
    }
    c.save(); outline(c, poly); c.clip();
    c.strokeStyle = pen(c, col); c.lineCap = 'butt'; c.lineWidth = 1.2 * f; c.globalAlpha = K * 0.75;
    hatchLines(c, x0, y0, x1, y1, 5 * f, 1); c.stroke();
    if (cross) { hatchLines(c, x0, y0, x1, y1, 5 * f, -1); c.stroke(); }
    c.restore();
  }

  const B1 = '#22262d', B2 = '#3d434d', B3 = '#5b6370', B4 = '#8a919d';   // graphite grades, dark to light
  // Colour per polyline (index into Sim.PROPS[k].lines, last one repeats) and per ball.
  const STYLE = {
    apple:   { balls: [B3] },
    tennis:  { balls: [B3] },
    golf:    { balls: [B4] },
    cherry:  { balls: [B2] },
    duck:    { lines: [B2], balls: [B4] },
    can:     { lines: [B2] },
    books:   { lines: [B1, B2, B3] },
    cheese:  { lines: [B2] },
    toaster: { lines: [B2, B3, B3, B1], balls: [B4] },
    bench:   { lines: [B2, B2, B1, B1] },
  };

  function drawProp(c, p, w) {
    const P = Sim.PROPS[p.k], S = STYLE[p.k];
    c.save(); c.translate(p.x, p.y); c.scale(p.f, 1);
    const f = Math.max(1, w / 6), seed = Math.round(p.x * 7 + p.y * 13);
    (P.lines || []).forEach((l, i) => {
      const col = S.lines[Math.min(i, S.lines.length - 1)];
      shade(c, l, col, f);
      c.strokeStyle = pen(c, col); sketch(c, l, w, seed + i * 53);
    });
    (P.balls || []).forEach(([x, y, r], i) => {
      const col = S.balls[Math.min(i, S.balls.length - 1)], poly = circ(x, y, r, 18);
      shade(c, poly, col, f * 0.7, true);
      c.strokeStyle = pen(c, col); sketch(c, poly, w * 0.6, seed + 400 + i * 53, true);
    });
    c.restore();
  }

  // A ramp is a soft pill hanging 16 units under the rolling surface, topped by the solid surface line.
  const RAMP = { ruler: B1, plank: B2 };
  function drawRamp(c, kind, seg, w) {
    const [x1, y1, x2, y2] = seg, col = RAMP[kind];
    c.save(); c.lineCap = c.lineJoin = 'round';
    if (w <= 8) {
      const L = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / L, uy = (y2 - y1) / L, s = ux >= 0 ? 1 : -1;
      const ox = -uy * s * 8, oy = ux * s * 8;   // half the body width, pointing down
      c.strokeStyle = pen(c, col); c.globalAlpha = K * 0.2; c.lineWidth = 16;   // pencil smudge under the surface
      c.beginPath(); c.moveTo(x1 + ox, y1 + oy); c.lineTo(x2 + ox, y2 + oy); c.stroke();
    }
    c.strokeStyle = pen(c, col);
    sketch(c, seg, w, Math.round(x1 * 3 + y1 * 5));
    c.restore();
  }

  // The receptacle at the bottom: a cereal bowl, a mug with a handle, or a flowerpot.
  const GOAL = { bowl: ACCENT, mug: ACCENT, pot: ACCENT };
  function drawGoal(c, g, segs, w) {
    const col = GOAL[g.kind], cx = (g.x1 + g.x2) / 2, hw = (g.x2 - g.x1) / 2;
    c.save(); c.lineCap = c.lineJoin = 'round';
    const poly = [segs[0][0], segs[0][1], segs[0][2], segs[0][3], segs[1][2], segs[1][3], segs[2][2], segs[2][3]];
    shade(c, poly, col, Math.max(1, w / 6));
    c.strokeStyle = pen(c, col);
    sketch(c, poly, w, Math.round(g.x1 * 3));
    if (g.kind === 'mug' && w <= 8) {
      const a0 = g.f > 0 ? -Math.PI / 2 : Math.PI / 2;
      c.globalAlpha = K * 0.9; c.lineWidth = 6; c.beginPath(); c.arc(cx + g.f * (hw + 3), 456, 14, a0, a0 + Math.PI); c.stroke();
    }
    c.restore();
  }

  // Thick strokes (thumbnails, share image) drop the soft ramp bodies and the mug handle.
  function track(c, level, w, alpha) {
    K = alpha;
    level.skin.forEach((s, i) => drawRamp(c, s, level.segs[i], w));
    for (const p of level.props) drawProp(c, p, w);
    drawGoal(c, level.goal, level.segs.slice(-3), w);
    c.globalAlpha = 1;
  }
  const thin = (arr) => arr.filter((_, k) => k % 6 === 0);
  const DASH = [8, 6];   // the true path is drawn dashed, like a hidden edge on a drawing

  function frame(now) {
    if (holds.size) now = heldAt;
    ctx.clearRect(0, 0, W, H);
    track(ctx, lv, 6, 1);
    const m15 = marbleAt(iPrev);

    if (S.phase === 'intro') {
      marble(ctx, trace[0]);
    } else if (S.phase === 'preview') {
      const i = Math.max(0, Math.min(iPrev, Math.floor((now - S.t0) / 1000 / DT)));
      bumps(lastI, i); lastI = i;
      Sfx.rolling(holds.size ? 0 : rollSpeed(i));
      line(ctx, thin(trace.slice(0, i + 1)), INK, 2, 0.45, DASH);
      marble(ctx, marbleAt(i));
      if (i >= iPrev) setPhase('draw');
    } else if (S.phase === 'draw' || S.phase === 'reveal') {
      Sfx.hush();
      line(ctx, thin(trace.slice(0, iPrev + 1)), INK, 2, 0.45, DASH);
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
      line(ctx, S.cur, ACCENT, 6, 1);
      marble(ctx, m15, S.phase === 'draw' && S.cur.length < 2);
      if (S.phase === 'draw' && S.tool === 'erase' && S.hover) {
        ctx.strokeStyle = INK; ctx.globalAlpha = 0.5; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(S.hover.x, S.hover.y, eraseR(), 0, 7); ctx.stroke(); ctx.globalAlpha = 1;
      }
    } else {
      const over = S.phase === 'over';
      const i = over ? trace.length - 1 : Math.max(0, Math.min(trace.length - 1, Math.floor((now - S.t0) / 1000 / DT)));
      if (!over) { bumps(lastI, i); lastI = i; }
      if (over) Sfx.hush(); else Sfx.rolling(holds.size ? 0 : rollSpeed(i));
      tagged(ctx, S.guess, 1e9, 0.45);
      line(ctx, thin(trace.slice(0, i + 1)).concat(over ? [trace[i]] : []), INK, 3, 0.75, DASH);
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

  // Graph-paper grid: faint cells with a stronger line every fifth.
  function grid(c, w, h, step) {
    c.save(); c.lineWidth = 1;
    for (let pass = 0; pass < 2; pass++) {
      c.strokeStyle = pass ? 'rgba(37,99,217,.2)' : 'rgba(37,99,217,.09)';
      c.beginPath();
      for (let x = 0, n = 0; x <= w; x += step, n++) if ((n % 5 === 0) === !!pass) { c.moveTo(x, 0); c.lineTo(x, h); }
      for (let y = 0, n = 0; y <= h; y += step, n++) if ((n % 5 === 0) === !!pass) { c.moveTo(0, y); c.lineTo(w, y); }
      c.stroke();
    }
    c.restore();
  }

  // Finished level i: board, true path, and the player's tagged line.
  function drawThumb(c, i, k) {
    const d = D[i], g = results[i];
    c.save();
    c.beginPath(); c.rect(0, 0, W, H); c.clip();
    c.fillStyle = BG; c.fillRect(0, 0, W, H);
    grid(c, W, H, 25);
    track(c, d.lv, 6 * k, 0.85);
    tagged(c, g, 1e9, 0.5, 3.5 * k);
    line(c, thin(d.trace).concat([d.trace[d.trace.length - 1]]), INK, 1.8 * k, 0.9, [DASH[0] * k, DASH[1] * k]);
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
  const FX_COLORS = ['#2563d9', '#d6403f', '#14915a', '#e0a000', '#173a73'];
  const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rnd = (a, b) => a + Math.random() * (b - a);

  // Particle layer over the results overlay. One shared list and loop; the loop ends
  // once every particle has faded. A new run (runId bump) abandons it.
  const fxParts = [];
  let fxLoop = 0;
  function emit(run, spawn) {
    const cv = $('fx'), c = cv.getContext('2d'), dpr = dprNow();
    if (!fxLoop) { cv.width = Math.round(innerWidth * dpr); cv.height = Math.round(innerHeight * dpr); c.setTransform(dpr, 0, 0, dpr, 0, 0); }
    spawn(fxParts);
    if (fxLoop) return;
    fxLoop = run;
    let last = performance.now();
    (function step(now) {
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      c.clearRect(0, 0, innerWidth, innerHeight);
      if (run !== runId) { fxParts.length = 0; fxLoop = 0; return; }
      for (let i = fxParts.length - 1; i >= 0; i--) {
        const p = fxParts[i];
        p.life -= dt;
        if (p.life <= 0 || p.y > innerHeight + 20) { fxParts.splice(i, 1); continue; }
        const drag = Math.exp(-p.drag * dt);
        p.vx *= drag; p.vy = p.vy * drag + p.g * dt;
        p.x += p.vx * dt; p.y += p.vy * dt; p.ph += p.spin * dt;
        c.globalAlpha = Math.min(1, p.life / 0.3);
        c.fillStyle = p.color;
        c.beginPath();
        if (p.flip) c.ellipse(p.x, p.y, Math.max(1, p.s * 0.55 * Math.abs(Math.cos(p.ph))), p.s * 0.55, 0, 0, 7);
        else c.arc(p.x, p.y, p.s / 2, 0, 7);
        c.fill();
      }
      c.globalAlpha = 1;
      if (fxParts.length) requestAnimationFrame(step); else fxLoop = 0;
    })(last);
  }

  const particle = (x, y, ang, sp, o) => Object.assign({
    x, y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, g: 300, drag: 1.5, life: rnd(0.7, 1.1),
    s: rnd(4, 10), color: FX_COLORS[(Math.random() * FX_COLORS.length) | 0], ph: rnd(0, 6), spin: 0, flip: false,
  }, o);

  function sparkles(parts, x, y, n) {
    for (let i = 0; i < n; i++) parts.push(particle(x, y, rnd(0, Math.PI * 2), rnd(120, 420)));
  }

  function confetti(parts, n) {
    const w = innerWidth, h = innerHeight;
    for (let i = 0; i < n; i++) {
      const left = i % 2 === 0, ang = left ? rnd(-1.45, -0.8) : rnd(-Math.PI + 0.8, -Math.PI + 1.45);
      parts.push(particle(left ? 0 : w, h, ang, rnd(h * 0.9, h * 1.5), {
        g: 1300, drag: 1.1, life: rnd(1.6, 2.6), s: rnd(8, 14), spin: rnd(6, 14), flip: true,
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
      c.width = Math.round(112 * dprNow()); c.height = Math.round(70 * dprNow());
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
  function roundRect(c, x, y, w, h, r) {
    c.beginPath(); c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }
  function renderShare() {
    const cw = 1080, ch = 1920, pad = 64;
    const out = document.createElement('canvas');
    out.width = cw; out.height = ch;
    const c = out.getContext('2d');
    c.fillStyle = '#f4f8fd'; c.fillRect(0, 0, cw, ch);
    grid(c, cw, ch, 60);
    c.strokeStyle = INK; c.lineWidth = 4; c.strokeRect(24, 24, cw - 48, ch - 48);
    c.lineWidth = 1.5; c.strokeRect(36, 36, cw - 72, ch - 72);

    c.textBaseline = 'alphabetic';
    c.textAlign = 'left'; c.fillStyle = INK; c.font = '400 52px ' + FONT;
    c.fillText('Marbolium', pad + 24 + 44, 124);
    marble(c, { x: pad + 24 + 16, y: 106 }, false, 16);
    c.textAlign = 'right'; c.fillStyle = MUTE; c.font = '400 40px ' + FONT;
    c.fillText(new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }), cw - pad - 24, 122);

    const total = pct(avg()) + '%';
    c.textAlign = 'center'; c.fillStyle = INK; c.font = '400 200px ' + FONT;
    c.fillText(total, cw / 2, 400);
    c.fillStyle = MUTE; c.font = '400 44px ' + FONT;
    c.fillText('Average accuracy', cw / 2, 468);

    roundRect(c, pad + 24, 504, cw - (pad + 24) * 2, 4, 2); c.fillStyle = LINE; c.fill();

    const tw = 360, th = 225, gap = 25, x0 = pad + 24;
    results.forEach((g, i) => {
      const y = 536 + i * (th + gap);
      c.save(); roundRect(c, x0, y, tw, th, 0); c.clip();
      c.translate(x0, y); c.scale(tw / W, tw / W); drawThumb(c, i, 2.8); c.restore();
      roundRect(c, x0, y, tw, th, 0); c.strokeStyle = INK; c.lineWidth = 3; c.stroke();
      c.textAlign = 'left';
      c.fillStyle = MUTE; c.font = '400 38px ' + FONT; c.fillText('Level ' + (i + 1), 488 + 24, y + 50);
      c.fillStyle = INK; c.font = '400 48px ' + FONT; c.fillText(LEVELS[i].name, 488 + 24, y + 112);
      c.fillStyle = TAG.g; c.font = '400 80px ' + FONT; c.fillText(pct(g.score) + '%', 488 + 24, y + 200);
    });

    c.textAlign = 'center'; c.fillStyle = MUTE; c.font = '400 44px ' + FONT;
    c.fillText('Can you beat it?', cw / 2, ch - 72);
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
    const blob = new Promise((res) => renderShare().toBlob(res, 'image/png'));
    // Phones: hand the image to the system share sheet (messages, socials, save to photos).
    if (matchMedia('(pointer:coarse)').matches && navigator.share && navigator.canShare) {
      try {
        const file = new File([await blob], 'marbolium-results.png', { type: 'image/png' });
        if (navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: 'Marbolium', text: 'I scored ' + pct(avg()) + '% on today\u2019s Marbolium. Can you beat it?' });
          flash(btn, 'Shared');
          return;
        }
      } catch (err) {
        if (err && err.name === 'AbortError') return;   // the player closed the sheet: not a failure, no fallback
      }
    }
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
  const mset = () => { mute.textContent = Sfx.on ? 'Sound on' : 'Sound off'; mute.classList.toggle('off', !Sfx.on); };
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
