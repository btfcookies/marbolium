// Deterministic marble physics and the daily level generator.
(function (root) {
  const W = 800, H = 500, R = 11, G = 800, DT = 1 / 240;

  // Difficulty tiers. `preview` = seconds the player gets to watch; `exit` = where the first ramp ends;
  // `slope` = ramp steepness range; `peg` = 'landing' (one peg in the landing zone) or 'field' (a plinko field).
  // Fields default to n = 7 pegs, at least gap = 58 apart, spread over fw = 260 units.
  const TIERS = [
    { name: 'Easy',   preview: 1.5, vx: 40, ramps: 2, peg: null,      hw: 30, exit: [330, 430], slope: [0.18, 0.26], minT: 3.0, minHits: 0 },
    { name: 'Medium', preview: 1.2, vx: 40, ramps: 3, peg: 'landing', hw: 45, exit: [250, 350], slope: [0.18, 0.28], minT: 4.0, minHits: 1 },
    { name: 'Hard',   preview: 1.0, vx: 60, ramps: 2, peg: 'field',   hw: 30, exit: [210, 290], slope: [0.14, 0.24], minT: 5.0, minHits: 3 },
    { name: 'Expert', preview: 0.8, vx: 60, ramps: 2, peg: 'field',   hw: 26, exit: [190, 270], slope: [0.12, 0.22], minT: 6.0, minHits: 4, n: 9,  gap: 54, fw: 300 },
    { name: 'Insane', preview: 0.6, vx: 80, ramps: 2, peg: 'field',   hw: 22, exit: [170, 250], slope: [0.10, 0.20], minT: 7.0, minHits: 5, n: 11, gap: 50, fw: 340 },
  ];

  function create(level) {
    const s = level.start;
    return { x: s.x, y: s.y, vx: s.vx, vy: s.vy, t: 0, rot: 0, rest: 0, hit: 0, peg: 0, done: false };
  }

  function collide(b, cx, cy, rad, e) {
    // marble vs circle of radius rad centred on (cx,cy)
    const dx = b.x - cx, dy = b.y - cy, min = R + rad, d2 = dx * dx + dy * dy;
    if (d2 >= min * min) return;
    const d = Math.sqrt(d2) || 1e-6, nx = dx / d, ny = dy / d;
    b.x = cx + nx * min; b.y = cy + ny * min;
    const vn = b.vx * nx + b.vy * ny;
    if (vn < 0) {
      if (-vn > b.hit) { b.hit = -vn; b.peg = 1; }
      const k = Math.abs(vn) < 40 ? 1 : 1 + e;
      b.vx -= k * vn * nx; b.vy -= k * vn * ny;
    }
  }

  function step(b, level) {
    if (b.done) return;
    b.hit = 0;
    b.vy += G * DT;
    b.x += b.vx * DT; b.y += b.vy * DT;
    for (let i = 0; i < 2; i++) {
      for (const [x1, y1, x2, y2] of level.segs) {
        const ex = x2 - x1, ey = y2 - y1, l2 = ex * ex + ey * ey;
        let u = ((b.x - x1) * ex + (b.y - y1) * ey) / l2;
        u = Math.max(0, Math.min(1, u));
        const px = x1 + ex * u, py = y1 + ey * u;
        const dx = b.x - px, dy = b.y - py, d2 = dx * dx + dy * dy;
        const min = R + 3;
        if (d2 >= min * min) continue;
        const d = Math.sqrt(d2) || 1e-6, nx = dx / d, ny = dy / d;
        b.x = px + nx * min; b.y = py + ny * min;
        const vn = b.vx * nx + b.vy * ny;
        if (vn < 0) {
          if (-vn > b.hit) { b.hit = -vn; b.peg = 0; }
          const k = Math.abs(vn) < 60 ? 1 : 1.4;
          b.vx -= k * vn * nx; b.vy -= k * vn * ny;
        }
        // rolling resistance
        const f = 1 - 0.5 * DT;
        b.vx *= f; b.vy *= f;
      }
      for (const p of level.pegs) collide(b, p.x, p.y, p.r, 0.55);
    }
    b.rot += (b.vx * DT) / R;
    b.t += DT;
    const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
    b.rest = sp < 14 ? b.rest + DT : 0;
    const g = level.goal;
    if (b.y > g.y && b.x > g.x1 && b.x < g.x2) b.done = true;
    if (b.y > H + R || b.x < -R || b.x > W + R || b.rest > 0.5 || b.t > 12) b.done = true;
  }

  // Full trace: [{t,x,y}] sampled every step.
  function trace(level) {
    const b = create(level), pts = [{ t: 0, x: b.x, y: b.y, h: 0, k: 0 }];
    while (!b.done) { step(b, level); pts.push({ t: b.t, x: b.x, y: b.y, h: b.hit, k: b.peg }); }
    return pts;
  }

  // ---------- daily levels ----------
  // Levels are generated from the date, so everyone gets the same five levels on a given day.
  // A candidate is built from random ramps and pegs, rolled in the simulator to find where the marble
  // lands, given a bowl there, and kept only if the marble really ends in it and the roll is long enough
  // and bouncy enough for its tier. Everything below only uses exact float ops (+ - * / sqrt), so every
  // browser accepts the same candidate.
  function rng(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    let a = h >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

  function mirror(l) {
    return {
      name: l.name, preview: l.preview,
      start: { x: W - l.start.x, y: l.start.y, vx: -l.start.vx, vy: l.start.vy },
      segs: l.segs.map(([a, b, c, d]) => [W - a, b, W - c, d]),
      goal: { x1: W - l.goal.x2, x2: W - l.goal.x1, y: l.goal.y },
      pegs: l.pegs.map((p) => ({ x: W - p.x, y: p.y, r: p.r })),
    };
  }

  function candidate(rnd, T) {
    const u = (a, b) => a + (b - a) * rnd();
    const segs = [], pegs = [];
    const start = { x: u(50, 110), y: 40, vx: T.vx, vy: 0 };

    // Ramp 1 runs down to the right from the left wall.
    const ex = u(T.exit[0], T.exit[1]), hy = u(105, 130);
    let ey = hy + (ex - 20) * u(T.slope[0], T.slope[1]);
    segs.push([20, hy, ex, ey]);
    let dir = 1, edge = ex, lowY = ey;

    for (let i = 1; i < T.ramps; i++) {
      const land = edge + dir * 65;             // roughly where the marble comes down
      let fall = u(50, 90);
      if (T.peg === 'field' && i === 1) {
        fall = u(170, 200);
        const want = T.n || 7, gap = T.gap || 58, fw = T.fw || 260;
        const x0 = clamp(land - fw / 2, 70, 730 - fw), y0 = lowY + 25;
        for (let n = 0, tries = 0; n < want && tries < 400; tries++) {
          const p = { x: u(x0, x0 + fw), y: u(y0, y0 + 125), r: 12 };
          if (pegs.every((q) => (q.x - p.x) * (q.x - p.x) + (q.y - p.y) * (q.y - p.y) > gap * gap)) { pegs.push(p); n++; }
        }
        if (pegs.length < want) return null;
      }
      if (T.peg === 'landing' && i === T.ramps - 1) {
        pegs.push({ x: land + u(-35, 35), y: lowY + fall - u(30, 45), r: 11 });
      }
      const nd = rnd() < 0.5 ? 1 : -1;
      const exitX = clamp(land + nd * u(15, 120), 40, 760);
      const farX = clamp(exitX - nd * u(170, 330), 20, 780);
      const slope = u(T.slope[0], T.slope[1]);
      ey = lowY + fall + slope * Math.abs(land - exitX);
      segs.push([farX, ey - slope * Math.abs(farX - exitX), exitX, ey]);
      dir = nd; edge = exitX; lowY = ey;
    }
    if (ey > 400) return null;

    // Roll without a bowl to see where the marble comes down, then put the bowl there.
    const open = { start, segs, pegs, goal: { x1: -1, x2: -1, y: 9999 } };
    const t0 = trace(open);
    const at = t0.find((p) => p.y >= 440);
    if (!at || at.x < 90 || at.x > 710) return null;
    const cx = at.x, hw = T.hw;
    segs.push([cx - hw - 25, 450, cx - hw, 488], [cx - hw, 488, cx + hw, 488], [cx + hw, 488, cx + hw + 25, 450]);
    // Mirroring rounds coordinates, which a peg field can amplify, so judge the level actually served.
    let level = { name: T.name, preview: T.preview, start, segs, goal: { x1: cx - hw, x2: cx + hw, y: 466 }, pegs };
    if (rnd() < 0.5) level = mirror(level);

    const tr = trace(level), last = tr[tr.length - 1];
    if (!(last.y > 466 && last.x > level.goal.x1 && last.x < level.goal.x2)) return null;
    if (last.t < T.minT || last.t < T.preview + 1.5) return null;
    // every ramp must actually be used
    for (let i = 0; i < T.ramps; i++) {
      const [x1, y1, x2, y2] = level.segs[i], ex2 = x2 - x1, ey2 = y2 - y1, l2 = ex2 * ex2 + ey2 * ey2;
      const near = tr.some((p) => {
        const w = clamp(((p.x - x1) * ex2 + (p.y - y1) * ey2) / l2, 0, 1);
        const dx = p.x - (x1 + ex2 * w), dy = p.y - (y1 + ey2 * w);
        return dx * dx + dy * dy < (R + 5) * (R + 5);
      });
      if (!near) return null;
    }
    if (tr.filter((p) => p.k === 1 && p.h > 30).length < T.minHits) return null;
    return level;
  }

  // `day` is any string, normally the local date as YYYY-MM-DD.
  function dailyLevels(day) {
    return TIERS.map((T, i) => {
      const rnd = rng(day + '/' + i);
      for (let n = 0; n < 5000; n++) {
        const l = candidate(rnd, T);
        if (l) return l;
      }
      throw new Error('no level found for ' + day + ' tier ' + i);
    });
  }

  const api = { W, H, R, DT, create, step, trace, dailyLevels };
  if (typeof module !== 'undefined') module.exports = api; else root.Sim = api;
})(this);
