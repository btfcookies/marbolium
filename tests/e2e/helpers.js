const { test: base, expect } = require('@playwright/test');

const PROD = 'http://marbolium.test:4173/';   // see playwright.config.js: any non-localhost host is "production"
const DEV = 'http://localhost:4173/';
const DAY = new Date(2026, 11, 15, 12, 0, 0);
const dayKey = (d) => 'marbolium:daily:' + d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();

const test = base.extend({
  // Every test fails on any uncaught exception or console error.
  errors: [async ({ page }, use) => {
    const errs = [];
    page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
    await use(errs);
    expect(errs).toEqual([]);
  }, { auto: true }],
  touch: async ({}, use, testInfo) => { await use(!!testInfo.project.use.hasTouch); },
});

// Opens the game with a manually driven clock (Date, timers, requestAnimationFrame, performance.now),
// so a five-level game plays in milliseconds and every run sees the same daily levels.
//   seen: instructions already shown on an earlier visit   storage: {key: value} written before the page runs
//   blockStorage: localStorage throws, as with cookies blocked   dev: serve from localhost (nothing persists)
async function open(page, { seen = true, storage = {}, blockStorage = false, dev = false, time = DAY } = {}) {
  await page.clock.install({ time });
  await page.addInitScript(({ seen, storage, blockStorage }) => {
    if (blockStorage) {
      Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('denied', 'SecurityError'); } });
      return;
    }
    if (seen) localStorage.setItem('marbolium:seen', '1');
    for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v);
  }, { seen, storage, blockStorage });
  await page.goto(dev ? DEV : PROD);
}

const phase = (page) => page.evaluate(() => window.__marbolium.S.phase);

async function advanceTo(page, want, max = 30_000) {
  for (let t = 0; t <= max; t += 100) {
    if ((await phase(page)) === want) return;
    await page.clock.runFor(100);
  }
  throw new Error('never reached phase ' + want + ', stuck in ' + (await phase(page)));
}

// Index of the level on screen, and its true path (design units) from the marble onwards.
const levelIndex = (page) => page.evaluate(() => window.__marbolium.results.length);
const truthOf = (page) => page.evaluate(() => {
  const m = window.__marbolium;
  return m.D[m.results.length].truth.map((p) => ({ x: p.x, y: p.y }));
});
const marbleOf = async (page) => (await truthOf(page))[0];

// Design units (800x500 board) to viewport pixels.
async function toClient(page, pts) {
  return page.evaluate((pts) => {
    const r = document.getElementById('c').getBoundingClientRect();
    return pts.map((p) => ({ x: r.left + (p.x * r.width) / 800, y: r.top + (p.y * r.height) / 500 }));
  }, pts);
}
const scaleOf = (page) => page.evaluate(() => document.getElementById('c').getBoundingClientRect().width / 800);

const cdps = new WeakMap();
async function cdp(page) {
  if (!cdps.has(page)) cdps.set(page, await page.context().newCDPSession(page));
  return cdps.get(page);
}
// Real touch input (pointerType "touch") through the DevTools protocol. `fingers` = ids currently down.
const touchPts = (fingers) => Object.entries(fingers).map(([id, p]) => ({ x: p.x, y: p.y, id: Number(id) }));
async function touch(page, type, fingers) {
  await (await cdp(page)).send('Input.dispatchTouchEvent', { type, touchPoints: touchPts(fingers) });
}

// Thin a polyline so consecutive points are at least `gap` pixels apart (keeps the last point).
function thin(pts, gap) {
  const out = [pts[0]];
  for (const p of pts.slice(1, -1)) if (Math.hypot(p.x - out[out.length - 1].x, p.y - out[out.length - 1].y) >= gap) out.push(p);
  out.push(pts[pts.length - 1]);
  return out;
}

// Press at pts[0], drag through the rest, release. Uses touch on touch projects, the mouse otherwise.
async function stroke(page, units, { touch: useTouch, release = true, id = 0 } = {}) {
  const pts = thin(await toClient(page, units), 4);
  if (useTouch) {
    await touch(page, 'touchStart', { [id]: pts[0] });
    for (const p of pts.slice(1)) await touch(page, 'touchMove', { [id]: p });
    if (release) await touch(page, 'touchEnd', {});
  } else {
    await page.mouse.move(pts[0].x, pts[0].y);
    await page.mouse.down();
    for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y);
    if (release) await page.mouse.up();
  }
}

const line = (page) => page.evaluate(() => window.__marbolium.S.cur.map((p) => ({ x: p.x, y: p.y })));
const lineLen = async (page) => (await line(page)).length;

// Draws along the true path with `jitter` units of noise (0 = perfect), then rolls and runs to the end of the level.
async function playLevel(page, useTouch, { jitter = 0, scribble = false } = {}) {
  await advanceTo(page, 'draw');
  const truth = await truthOf(page);
  let pts = truth;
  if (scribble) pts = [truth[0], { x: truth[0].x + 150, y: truth[0].y }, { x: truth[0].x + 300, y: truth[0].y - 20 }];
  else if (jitter) pts = truth.map((p, i) => ({ x: p.x + Math.sin(i) * jitter, y: p.y + Math.cos(i * 1.3) * jitter }));
  await stroke(page, pts, { touch: useTouch });
  await page.locator('#roll').click();
  await advanceTo(page, 'over');
  return page.evaluate(() => window.__marbolium.results[window.__marbolium.results.length - 1].score);
}

async function playGame(page, useTouch, opts) {
  const scores = [];
  for (let i = 0; i < 5; i++) {
    scores.push(await playLevel(page, useTouch, opts));
    if (i < 4) await page.locator('#next').click();
  }
  await page.clock.runFor(1000);   // the results card opens by itself shortly after the last level
  return scores;
}

module.exports = {
  test, expect, open, phase, advanceTo, levelIndex, truthOf, marbleOf, toClient, scaleOf, touch, stroke, line, lineLen,
  playLevel, playGame, dayKey, DAY, PROD, DEV, thin,
};
