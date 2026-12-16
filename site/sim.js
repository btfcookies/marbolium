// Deterministic marble physics and the daily level generator.
(function (root) {
  const W = 800, H = 500, R = 11, G = 800, DT = 1 / 240;

  // ---------- props ----------
  // Everyday objects used as obstacles, drawn side-on. Scale: 1 unit is about 1.5 mm, so the marble is a jumbo
  // 33 mm one, an apple (75 mm) is 50 units across and a two-slice toaster (280 mm) is 187 units wide.
  // The park bench is the one cheat: a real one is ~800 mm tall, so it is shrunk to a third of that (legs and back
  // especially) to fit between the ramps on a 500-unit stage.
  // Anchor = bottom centre; x is mirrored when an instance has f = -1. `lines` are polylines (solid outlines),
  // `balls` are [x, y, radius, bounciness]. Coordinates are static tables, so no trig runs in the simulation.
  const rect = (x0, y0, x1, y1) => [x0, y0, x0, y1, x1, y1, x1, y0, x0, y0];
  const PROPS = {
    apple:   { hw: 25, h: 50, balls: [[0, -25, 25, 0.40]] },
    tennis:  { hw: 22, h: 44, balls: [[0, -22, 22, 0.78]] },
    golf:    { hw: 14, h: 28, balls: [[0, -14, 14, 0.70]] },
    cherry:  { hw: 9,  h: 18, balls: [[0, -9, 9, 0.50]] },
    duck:    { hw: 46, h: 77, balls: [[0, -26, 26, 0.55], [18, -62, 15, 0.55], [-24, -38, 9, 0.55]], lines: [[30, -64, 46, -58, 30, -53, 30, -64]] },
    can:     { hw: 22, h: 81, lines: [rect(-22, 0, 22, -81)] },
    books:   { hw: 75, h: 64, lines: [rect(-75, 0, 75, -22), rect(-62, -22, 68, -40), rect(-50, -40, 56, -64)] },
    cheese:  { hw: 60, h: 45, lines: [[-60, 0, 60, 0, 60, -45, -60, 0]] },
    toaster: {
      hw: 115, h: 156, balls: [[110, -80, 5, 0.5]],
      lines: [
        [-93, 0, -93, -106, -83, -120, 83, -120, 93, -106, 93, 0, -93, 0],                                                   // body
        [-50, -120, -50, -136, -54, -142, -52, -150, -44, -156, -34, -155, -28, -153, -22, -155, -12, -156, -4, -150, -2, -142, -6, -136, -6, -120],   // toast
        [50, -120, 50, -136, 54, -142, 52, -150, 44, -156, 34, -155, 28, -153, 22, -155, 12, -156, 4, -150, 2, -142, 6, -136, 6, -120],
        [93, -80, 106, -80],                                                                                                  // lever
      ],
    },
    bench: {
      hw: 112, h: 165,
      lines: [rect(-95, -42, 95, -54), [78, -54, 100, -165, 112, -165, 90, -54], [-82, -42, -87, 0], [86, -42, 95, 0]],
    },
  };

  function geom(k, x, y, f) {
    const P = PROPS[k], segs = [], pegs = [];
    for (const l of P.lines || []) {
      for (let i = 2; i < l.length; i += 2) segs.push([x + f * l[i - 2], y + l[i - 1], x + f * l[i], y + l[i + 1], 1]);
    }
    for (const [bx, by, r, e] of P.balls || []) pegs.push({ x: x + f * bx, y: y + by, r, e });
    return { segs, pegs };
  }

  // Receptacles the marble ends in. All have the same opening width as the tier's `hw`.
  const GOALS = ['bowl', 'mug', 'pot'];
  function goalSegs(kind, cx, hw) {
    if (kind === 'mug') return [[cx - hw, 428, cx - hw, 488], [cx - hw, 488, cx + hw, 488], [cx + hw, 488, cx + hw, 428]];
    if (kind === 'pot') return [[cx - hw - 14, 440, cx - hw, 488], [cx - hw, 488, cx + hw, 488], [cx + hw, 488, cx + hw + 14, 440]];
    return [[cx - hw - 25, 450, cx - hw, 488], [cx - hw, 488, cx + hw, 488], [cx + hw, 488, cx + hw + 25, 450]];
  }
  const SKINS = ['ruler', 'plank'];   // what a ramp is dressed as; looks only

  // Distance helpers for placing props without overlap (centre lines; the 3-unit track half-width is added in fits).
  function ptSeg(px, py, s) {
    const ex = s[2] - s[0], ey = s[3] - s[1];
    let u = ((px - s[0]) * ex + (py - s[1]) * ey) / (ex * ex + ey * ey);
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const dx = px - (s[0] + ex * u), dy = py - (s[1] + ey * u);
    return Math.sqrt(dx * dx + dy * dy);
  }
  function segSeg(a, b) {
    const d1x = a[2] - a[0], d1y = a[3] - a[1], d2x = b[2] - b[0], d2y = b[3] - b[1], den = d1x * d2y - d1y * d2x;
    if (den !== 0) {
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const t = (dx * d2y - dy * d2x) / den, s = (dx * d1y - dy * d1x) / den;
      if (t >= 0 && t <= 1 && s >= 0 && s <= 1) return 0;
    }
    return Math.min(ptSeg(a[0], a[1], b), ptSeg(a[2], a[3], b), ptSeg(b[0], b[1], a), ptSeg(b[2], b[3], a));
  }
  // Is every surface of g at least `gap` away from every surface of o?
  function fits(g, o, gap) {
    for (const s of g.segs) {
      for (const t of o.segs) if (segSeg(s, t) - 6 < gap) return false;
      for (const q of o.pegs) if (ptSeg(q.x, q.y, s) - q.r - 3 < gap) return false;
    }
    for (const p of g.pegs) {
      for (const t of o.segs) if (ptSeg(p.x, p.y, t) - p.r - 3 < gap) return false;
      for (const q of o.pegs) {
        const dx = p.x - q.x, dy = p.y - q.y;
        if (Math.sqrt(dx * dx + dy * dy) - p.r - q.r < gap) return false;
      }
    }
    return true;
  }
  // Props stay clear of the walls, the start and the receptacle at the bottom.
  function inside(g) {
    for (const s of g.segs) {
      for (let i = 0; i < 4; i += 2) if (s[i] < 24 || s[i] > 776 || s[i + 1] < 50 || s[i + 1] > 415) return false;
    }
    for (const p of g.pegs) if (p.x - p.r < 24 || p.x + p.r > 776 || p.y - p.r < 50 || p.y + p.r > 415) return false;
    return true;
  }

  // Difficulty tiers. `preview` = seconds the player gets to watch; `exit` = where the first ramp ends;
  // `slope` = ramp steepness range; `peg` says where obstacles go (a list means one is picked per level):
  //   'path'    one prop from `set` placed where the marble falls after the last ramp,
  //   'landing' one prop from `set` hanging over the last ramp's landing (the ramps spread out to make room),
  //   'field'   either `n` fruit scattered between the ramps (from `balls`, at least `clear` apart, across `fw` units),
  //             when `set` gives 'fruit', or one big prop from `set` plus `extra` small ones.
  // A level's prop is drawn from `set` first and the generator then retries until it works, so awkward props
  // (the tall ones need lots of room) still turn up as often as the easy ones.
  const BALLS = ['apple', 'apple', 'tennis', 'tennis', 'golf', 'golf', 'cherry', 'cherry', 'duck'];
  const BIG = ['fruit', 'fruit', 'toaster', 'can', 'books', 'duck', 'cheese'];
  const TIERS = [
    { name: 'Easy',   preview: 1.5, vx: 40, ramps: 2, peg: ['path', 'landing'], set: ['apple', 'tennis', 'duck', 'can', 'books', 'cheese', 'toaster', 'bench'], hw: 30, exit: [330, 430], slope: [0.18, 0.26], minT: 3.0, minHits: 0 },
    { name: 'Medium', preview: 1.2, vx: 40, ramps: 3, peg: 'landing', set: ['apple', 'tennis', 'golf', 'duck', 'can', 'books', 'cheese'],         hw: 45, exit: [250, 350], slope: [0.18, 0.28], minT: 4.0, minHits: 1 },
    { name: 'Hard',   preview: 1.0, vx: 60, ramps: 2, peg: 'field',   balls: BALLS, set: BIG, n: 5, clear: 28, fw: 260, extra: 2, hw: 30, exit: [210, 290], slope: [0.14, 0.24], minT: 4.5, minHits: 3 },
    { name: 'Expert', preview: 0.8, vx: 60, ramps: 2, peg: 'field',   balls: BALLS, set: BIG, n: 6, clear: 26, fw: 300, extra: 2, hw: 26, exit: [190, 270], slope: [0.12, 0.22], minT: 5.0, minHits: 4 },
    { name: 'Insane', preview: 0.6, vx: 80, ramps: 2, peg: 'field',   balls: BALLS, set: BIG, n: 7, clear: 24, fw: 340, extra: 3, hw: 22, exit: [170, 250], slope: [0.10, 0.20], minT: 5.5, minHits: 5 },
  ];

  // The marble is a solid sphere (moment of inertia 2/5 m R^2) with spin `w` (rad/s, clockwise on screen) and angle `rot`.
  // Contacts apply Coulomb friction at the touching point, so it spins up on landing, rolls without slipping on a ramp
  // (accelerating at 5/7 of what a frictionless slide would) and kicks off props with the spin it carries.
  const MU = 0.4;

  function create(level) {
    const s = level.start;
    // It rolls in from the edge, so it already spins at the matching rate.
    return { x: s.x, y: s.y, vx: s.vx, vy: s.vy, w: s.vx / R, t: 0, rot: 0, rest: 0, hit: 0, peg: 0, touch: 0, done: false };   // peg: what the last hit was (0 track, 1 ball, 2 prop outline)
  }

  // Resolve a contact whose surface normal (nx, ny) points at the marble. A hit faster than `thr` rebounds with factor `k0`.
  function contact(b, nx, ny, k0, thr, kind) {
    const vn = b.vx * nx + b.vy * ny;
    if (vn >= 0) return;
    if (-vn > b.hit) { b.hit = -vn; b.peg = kind; }
    const jn = -(-vn < thr ? 1 : k0) * vn;       // normal impulse per unit mass
    b.vx += jn * nx; b.vy += jn * ny;
    // Friction opposes the slip of the contact point (centre velocity minus the surface speed of the spin) along the tangent.
    const tx = -ny, ty = nx, cap = MU * jn;
    const slip = b.vx * tx + b.vy * ty - b.w * R;
    const jt = Math.max(-cap, Math.min(cap, -slip * (2 / 7)));   // 2/7 stops the slip exactly: 1/m + R^2/I = 7/(2m)
    b.vx += jt * tx; b.vy += jt * ty;
    b.w -= (2.5 * jt) / R;
  }

  function collide(b, cx, cy, rad, e) {
    // marble vs circle of radius rad centred on (cx,cy)
    const dx = b.x - cx, dy = b.y - cy, min = R + rad, d2 = dx * dx + dy * dy;
    if (d2 >= min * min) return;
    const d = Math.sqrt(d2) || 1e-6, nx = dx / d, ny = dy / d;
    b.x = cx + nx * min; b.y = cy + ny * min;
    contact(b, nx, ny, 1 + e, 40, 1);
  }

  function step(b, level) {
    if (b.done) return;
    b.hit = 0; b.touch = 0;
    b.vy += G * DT;
    b.x += b.vx * DT; b.y += b.vy * DT;
    for (let i = 0; i < 2; i++) {
      for (const [x1, y1, x2, y2, solid] of level.segs) {
        const ex = x2 - x1, ey = y2 - y1, l2 = ex * ex + ey * ey;
        let u = ((b.x - x1) * ex + (b.y - y1) * ey) / l2;
        u = Math.max(0, Math.min(1, u));
        const px = x1 + ex * u, py = y1 + ey * u;
        const dx = b.x - px, dy = b.y - py, d2 = dx * dx + dy * dy;
        const min = R + 3;
        if (d2 >= min * min) continue;
        b.touch = 1;   // touching a ramp or prop outline this step (drives the rolling sound)
        const d = Math.sqrt(d2) || 1e-6, nx = dx / d, ny = dy / d;
        b.x = px + nx * min; b.y = py + ny * min;
        contact(b, nx, ny, 1.4, 60, solid ? 2 : 0);
        // rolling resistance
        const f = 1 - 0.5 * DT;
        b.vx *= f; b.vy *= f; b.w *= f;
      }
      for (const p of level.pegs) collide(b, p.x, p.y, p.r, p.e);
    }
    b.rot += b.w * DT;
    b.t += DT;
    const sp = Math.sqrt(b.vx * b.vx + b.vy * b.vy);
    b.rest = sp < 14 ? b.rest + DT : 0;
    const g = level.goal;
    if (b.y > g.y && b.x > g.x1 && b.x < g.x2) b.done = true;
    if (b.y > H + R || b.x < -R || b.x > W + R || b.rest > 0.5 || b.t > 12) b.done = true;
  }

  // Full trace: [{t,x,y}] sampled every step.
  function trace(level) {
    const b = create(level), pts = [{ t: 0, x: b.x, y: b.y, a: 0, h: 0, k: 0, c: 0 }];
    while (!b.done) { step(b, level); pts.push({ t: b.t, x: b.x, y: b.y, a: b.rot, h: b.hit, k: b.peg, c: b.touch }); }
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
      segs: l.segs.map(([a, b, c, d, s]) => [W - a, b, W - c, d, s]),
      goal: { x1: W - l.goal.x2, x2: W - l.goal.x1, y: l.goal.y, kind: l.goal.kind, f: -l.goal.f },
      pegs: l.pegs.map((p) => ({ x: W - p.x, y: p.y, r: p.r, e: p.e })),
      props: l.props.map((p) => ({ k: p.k, x: W - p.x, y: p.y, f: -p.f })),
      skin: l.skin,
    };
  }

  function candidate(rnd, T, want) {
    const u = (a, b) => a + (b - a) * rnd();
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    const ramps = { segs: [], pegs: [] }, solid = { segs: [], pegs: [] }, props = [], skin = [];
    const start = { x: u(50, 110), y: 40, vx: T.vx, vy: 0 };

    // Stand a prop on (x, y) if it fits: `cr` clear of the ramps, `cp` clear of the other props.
    const put = (k, x, y, f, cr, cp) => {
      const g = geom(k, x, y, f);
      if (!inside(g) || !fits(g, ramps, cr) || !fits(g, solid, cp)) return false;
      // fits() only measures surface to surface, so also keep clear of the footprint of any prop with a closed outline
      // (a ball must not end up inside the toaster).
      const P = PROPS[k];
      for (const q of props) {
        const Q = PROPS[q.k];
        if ((P.lines || Q.lines) && Math.abs(x - q.x) < P.hw + Q.hw && y - P.h < q.y && q.y - Q.h < y) return false;
      }
      solid.segs.push(...g.segs); solid.pegs.push(...g.pegs); props.push({ k, x, y, f });
      return true;
    };
    const flip = () => (rnd() < 0.5 ? 1 : -1);
    const mode = Array.isArray(T.peg) ? (PROPS[want].h > 100 ? 'landing' : pick(T.peg)) : T.peg;

    // Ramp 1 runs down to the right from the left wall. A tall prop under it needs the room, so ramp 1 stays short and shallow.
    const landK = mode === 'landing' ? want : null;
    const tall = landK !== null && PROPS[landK].h > 100;
    const ex = tall ? u(T.exit[0], T.exit[0] + 30) : u(T.exit[0], T.exit[1]), hy = u(105, 130);
    let ey = hy + (ex - 20) * (tall ? u(T.slope[0], T.slope[0] + 0.02) : u(T.slope[0], T.slope[1]));
    ramps.segs.push([20, hy, ex, ey]); skin.push(pick(SKINS));
    let dir = 1, edge = ex, lowY = ey, plan = null;

    for (let i = 1; i < T.ramps; i++) {
      const land = edge + dir * 65;             // roughly where the marble comes down
      let fall = u(50, 90);
      if (mode === 'field' && i === 1) {
        if (want !== 'fruit') {
          fall = PROPS[want].h + u(50, 75);
          plan = { k: want, land, lowY, fall };
        } else {
          fall = u(185, 215);
          plan = { field: true, land, lowY };
        }
      }
      if (mode === 'landing' && i === T.ramps - 1) {
        const k = landK;
        fall = Math.max(fall, PROPS[k].h + u(tall ? 36 : 42, tall ? 48 : 62));
        plan = { k, land, lowY, fall };
      }
      const nd = rnd() < 0.5 ? 1 : -1;
      const exitX = clamp(land + nd * u(15, 120), 40, 760);
      const farX = clamp(exitX - nd * u(170, 330), 20, 780);
      const slope = u(T.slope[0], T.slope[1]);
      ey = lowY + fall + slope * Math.abs(land - exitX);
      ramps.segs.push([farX, ey - slope * Math.abs(farX - exitX), exitX, ey]); skin.push(pick(SKINS));
      dir = nd; edge = exitX; lowY = ey;
    }
    if (ey > 400) return null;

    // Obstacles go in once the ramps are fixed, so each is checked against the finished ramps.
    if (mode === 'path') {
      // Roll the bare ramps and drop one prop onto the marble's path below the last one.
      const t0 = trace({ start, segs: ramps.segs, pegs: [], goal: { x1: -1, x2: -1, y: 9999 } });
      const way = t0.filter((p) => p.y > lowY + 40 && p.y < 340);
      if (!way.length) return null;
      const p = pick(way), P = PROPS[want];
      if (!put(want, p.x + u(-0.6, 0.6) * P.hw, p.y + u(10, 35) + P.h, flip(), 12, 12)) return null;
    } else if (plan && plan.field) {
      const x0 = clamp(plan.land - T.fw / 2, 70, 730 - T.fw), y0 = plan.lowY + 25;
      let n = 0;
      for (let tries = 0; n < T.n && tries < 300; tries++) {
        const k = pick(T.balls), r = PROPS[k].hw;
        if (put(k, u(x0, x0 + T.fw), u(y0, y0 + 150) + r, flip(), 14, T.clear)) n++;
      }
      if (n < T.n) return null;
    } else if (plan) {
      let ok = false;
      for (let n = 0; n < 40 && !ok; n++) ok = put(plan.k, plan.land + u(-60, 60), plan.lowY + plan.fall - u(28, 60), flip(), 12, 12);
      if (!ok) return null;
      // A few small ones around the big prop (field tiers only).
      for (let n = 0, want = T.extra || 0; n < 80 && want > 0; n++) {
        const k = pick(T.balls), r = PROPS[k].hw;
        if (put(k, plan.land + u(-150, 150), u(plan.lowY + 25, plan.lowY + plan.fall - 30) + r, flip(), 14, T.clear)) want--;
      }
    }

    // Roll without a receptacle to see where the marble comes down, then put one there.
    const open = { start, segs: ramps.segs.concat(solid.segs), pegs: solid.pegs, goal: { x1: -1, x2: -1, y: 9999 } };
    const t0 = trace(open);
    const at = t0.find((p) => p.y >= 440);
    if (!at || at.x < 90 || at.x > 710) return null;
    const cx = at.x, hw = T.hw, kind = pick(GOALS);
    // Mirroring rounds coordinates, which a bounce chain can amplify, so judge the level actually served.
    let level = {
      name: T.name, preview: T.preview, start, segs: open.segs.concat(goalSegs(kind, cx, hw)), pegs: solid.pegs, props, skin,
      goal: { x1: cx - hw, x2: cx + hw, y: 466, kind, f: flip() },
    };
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
    if (tr.filter((p) => p.k > 0 && p.h > 30).length < T.minHits) return null;
    // the props are there to be hit
    if (!tr.some((p) => p.k > 0 && p.h > 20)) return null;
    return level;
  }

  // `day` is any string, normally the local date as YYYY-MM-DD.
  function dailyLevels(day) {
    return TIERS.map((T, i) => {
      const rnd = rng(day + '/' + i), want = T.set[Math.floor(rnd() * T.set.length)];
      for (let n = 0; n < 5000; n++) {
        const l = candidate(rnd, T, want);
        if (l) return l;
      }
      throw new Error('no level found for ' + day + ' tier ' + i);
    });
  }

  const api = { W, H, R, DT, PROPS, create, step, trace, dailyLevels };
  if (typeof module !== 'undefined') module.exports = api; else root.Sim = api;
})(this);
