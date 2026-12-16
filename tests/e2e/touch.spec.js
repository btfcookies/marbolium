const { test, expect, open, phase, advanceTo, truthOf, marbleOf, toClient, scaleOf, touch, stroke, line, lineLen, playLevel, playGame, DEV } = require('./helpers');

test.beforeEach(({ touch: isTouch }) => { test.skip(!isTouch, 'touch projects only'); });

const farFrom = (m) => ({ x: m.x < 400 ? m.x + 300 : m.x - 300, y: m.y < 250 ? m.y + 150 : m.y - 150 });
const bg = (page, sel) => page.locator(sel).evaluate((el) => getComputedStyle(el).backgroundColor);

test.describe('finger input', () => {
  test('a finger may start up to ~44px from the marble (it covers the marble)', async ({ page }) => {
    await open(page);
    await advanceTo(page, 'draw');
    const m = await marbleOf(page), s = await scaleOf(page);
    const off = 40 / s;   // 40 CSS px, in design units
    await stroke(page, [{ x: m.x + off * 0.6, y: m.y + off * 0.8 }, { x: m.x + off + 20, y: m.y + off * 0.8 + 20 }], { touch: true });
    expect(await lineLen(page)).toBeGreaterThan(1);
    const l = await line(page);
    expect(l[0]).toEqual({ x: m.x, y: m.y });   // the line is anchored on the marble, not the touch-down point
  });

  test('a finger more than ~60px away is still rejected', async ({ page }) => {
    await open(page);
    await advanceTo(page, 'draw');
    const m = await marbleOf(page), s = await scaleOf(page);
    const off = 70 / s;
    const dx = m.x + off < 790 ? off : -off;
    await stroke(page, [{ x: m.x + dx, y: m.y }, { x: m.x + dx + 20, y: m.y + 20 }], { touch: true });
    expect(await lineLen(page)).toBe(0);
  });

  test('the mouse keeps its precise grab radius while a finger gets the wider one', async ({ page }) => {
    await open(page);
    await advanceTo(page, 'draw');
    const m = await marbleOf(page), s = await scaleOf(page);
    const off = 80;   // beyond the 55-unit mouse radius; inside the finger radius only on small boards
    const wide = 44 / s > off;
    await stroke(page, [{ x: m.x + (m.x + off < 790 ? off : -off), y: m.y }, { x: m.x + 20, y: m.y + 20 }], { touch: true });
    expect(await lineLen(page) > 0).toBe(wide);
  });

  test('a stroke follows the finger: every drawn point is where the finger went', async ({ page }) => {
    await open(page);
    await advanceTo(page, 'draw');
    const truth = (await truthOf(page)).slice(0, 80);
    await stroke(page, truth, { touch: true });
    const l = await line(page);
    expect(l.length).toBeGreaterThan(10);
    // each drawn point lies on the finger's polyline (within a pixel or two of rounding)
    for (const p of l.slice(1)) {
      let best = Infinity;
      for (let i = 1; i < truth.length; i++) {
        const a = truth[i - 1], b = truth[i], ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey || 1;
        const u = Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / l2));
        best = Math.min(best, Math.hypot(p.x - (a.x + ex * u), p.y - (a.y + ey * u)));
      }
      expect(best).toBeLessThan(3);
    }
  });

  test('a second finger neither draws nor steers the first stroke', async ({ page }) => {
    await open(page);
    await advanceTo(page, 'draw');
    const truth = await truthOf(page);
    const pts = await toClient(page, truth.slice(0, 40));
    const other = (await toClient(page, [farFrom(truth[0])]))[0];
    await touch(page, 'touchStart', { 0: pts[0] });
    await touch(page, 'touchMove', { 0: pts[5] });
    const n = await lineLen(page);
    await touch(page, 'touchStart', { 0: pts[5], 1: other });
    for (let i = 1; i <= 10; i++) await touch(page, 'touchMove', { 0: pts[5], 1: { x: other.x + i * 5, y: other.y + i * 3 } });
    expect(await lineLen(page)).toBe(n);   // finger 2 moved a lot: nothing added
    for (const p of pts.slice(6, 12)) await touch(page, 'touchMove', { 0: p, 1: other });
    expect(await lineLen(page)).toBeGreaterThan(n);   // finger 1 still draws
    const l = await line(page);
    for (const p of l) expect(Math.hypot(p.x - truth[0].x, p.y - truth[0].y)).toBeLessThan(400);
    await touch(page, 'touchEnd', {});
  });

  test('Roll activated mid-stroke (keyboard / assistive tech): no ghost line during the reveal', async ({ page }) => {
    await open(page);
    await advanceTo(page, 'draw');
    const truth = await truthOf(page);
    const pts = await toClient(page, truth.slice(0, 90));
    await touch(page, 'touchStart', { 0: pts[0] });
    for (const p of pts.slice(1, 60)) await touch(page, 'touchMove', { 0: p });
    expect(await lineLen(page)).toBeGreaterThan(20);
    await page.locator('#roll').evaluate((b) => b.click());   // a phone sends no click for a second finger; a keyboard does
    expect(await phase(page)).toBe('reveal');
    // the first finger is still down and keeps moving
    for (const p of pts.slice(60)) await touch(page, 'touchMove', { 0: p });
    expect(await lineLen(page)).toBe(0);
    expect(await page.evaluate(() => window.__marbolium.S.drawing)).toBe(false);
    await touch(page, 'touchEnd', {});
    await advanceTo(page, 'over');
  });

  test('touch cancel (system gesture) ends the stroke and keeps the line', async ({ page }) => {
    await open(page);
    await advanceTo(page, 'draw');
    const pts = await toClient(page, (await truthOf(page)).slice(0, 40));
    await touch(page, 'touchStart', { 0: pts[0] });
    for (const p of pts.slice(1, 20)) await touch(page, 'touchMove', { 0: p });
    await page.waitForTimeout(100);   // touch moves are delivered once per real frame
    const n = await lineLen(page);
    await touch(page, 'touchCancel', {});
    expect(await page.evaluate(() => window.__marbolium.S.drawing)).toBe(false);
    expect(await lineLen(page)).toBe(n);
    // a fresh touch continues the line normally afterwards
    await stroke(page, (await truthOf(page)).slice(20, 40), { touch: true });
    expect(await lineLen(page)).toBeGreaterThan(n);
  });

  test('erasing with a finger uses a finger-sized brush', async ({ page }) => {
    await open(page);
    await advanceTo(page, 'draw');
    const truth = await truthOf(page);
    await stroke(page, truth.slice(0, 80), { touch: true });
    const full = await lineLen(page);
    await page.locator('#erase').tap();
    const s = await scaleOf(page);
    // touch down 20 CSS px beside the line (outside the 18-unit mouse brush on boards that are shrunk)
    const off = (20 / s);
    const t = truth[60];
    await stroke(page, [{ x: t.x + off * 0.7, y: t.y + off * 0.7 }, { x: truth[50].x + off * 0.7, y: truth[50].y + off * 0.7 }], { touch: true });
    expect(await lineLen(page)).toBeLessThan(full);
  });

  test('swiping on the board draws; it never scrolls or zooms the page', async ({ page }) => {
    await open(page);
    await advanceTo(page, 'draw');
    expect(await page.locator('#c').evaluate((el) => getComputedStyle(el).touchAction)).toBe('none');
    const truth = await truthOf(page);
    await stroke(page, [truth[0], { x: truth[0].x, y: truth[0].y + 120 }, { x: truth[0].x, y: truth[0].y + 240 }], { touch: true });
    expect(await page.evaluate(() => [scrollY, scrollX, visualViewport.scale])).toEqual([0, 0, 1]);
  });

  test('long-press on the board does not open a context menu or select anything', async ({ page }) => {
    await open(page);
    await advanceTo(page, 'draw');
    const prevented = await page.locator('#c').evaluate((el) => {
      const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      el.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    expect(prevented).toBe(true);
    expect(await page.evaluate(() => getComputedStyle(document.body).userSelect)).toBe('none');
  });
});

test.describe('buttons on touch', () => {
  test('a tapped button does not stay stuck in its hover colour', async ({ page }) => {
    await open(page);
    await advanceTo(page, 'draw');
    const rest = await bg(page, '#replay');
    await page.locator('#help').tap();
    await page.locator('#play').tap();
    await page.locator('#mute').tap();
    await page.locator('#mute').tap();
    await expect.poll(() => bg(page, '#mute')).toBe(rest);
    await expect.poll(() => bg(page, '#help')).toBe(rest);
    // Erase toggled on is deliberately inverted; toggled off it must go back
    await stroke(page, (await truthOf(page)).slice(0, 40), { touch: true });
    await page.locator('#erase').tap();
    await expect(page.locator('#erase')).toHaveClass(/on/);
    await page.locator('#erase').tap();
    await expect(page.locator('#erase')).not.toHaveClass(/on/);
    await expect.poll(() => bg(page, '#erase')).toBe(rest);   // after the colour transition
  });

  test('double-tapping a button does not zoom the page', async ({ page }) => {
    await open(page);
    await advanceTo(page, 'draw');
    expect(await page.locator('#mute').evaluate((el) => getComputedStyle(el).touchAction)).toBe('manipulation');
    await page.locator('#mute').tap(); await page.locator('#mute').tap();
    expect(await page.evaluate(() => visualViewport.scale)).toBe(1);
  });
});

test.describe('lifecycle', () => {
  test('rotating the phone mid-level keeps the line and the pointer mapping', async ({ page }) => {
    await open(page);
    await advanceTo(page, 'draw');
    const truth = await truthOf(page);
    await stroke(page, truth.slice(0, 40), { touch: true });
    const before = await line(page);
    const { width, height } = page.viewportSize();
    await page.setViewportSize({ width: height, height: width });
    await expect.poll(() => page.evaluate(() => { const c = document.getElementById('c'); return Math.abs(c.width - Math.round(c.getBoundingClientRect().width * Math.min(devicePixelRatio, 3))) <= 1; })).toBe(true);
    expect(await line(page)).toEqual(before);
    // the marble is still under the first drawn point after the relayout
    const [m] = await toClient(page, [truth[0]]);
    const px = await page.evaluate(([x, y]) => {
      const cv = document.getElementById('c'), r = cv.getBoundingClientRect();
      return cv.getContext('2d').getImageData(Math.round((x - r.left) * cv.width / r.width), Math.round((y - r.top) * cv.height / r.height), 1, 1).data[3];
    }, [m.x, m.y]);
    expect(px).toBeGreaterThan(0);
    await stroke(page, truth.slice(40, 60), { touch: true });
    expect(await lineLen(page)).toBeGreaterThan(before.length);
    await page.setViewportSize({ width, height });
    const finish = await page.evaluate(() => { const de = document.documentElement; return de.scrollWidth <= innerWidth; });
    expect(finish).toBe(true);
  });

  test('backgrounding the page mid-preview freezes the level and resumes it', async ({ page }) => {
    await open(page);
    await page.clock.runFor(400);
    expect(await phase(page)).toBe('preview');
    const t = () => page.evaluate(() => window.__marbolium.S.t0);
    const hide = (hidden) => page.evaluate((hidden) => {
      Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
    await hide(true);
    await page.clock.runFor(30_000);   // phone locked for 30 s
    expect(await phase(page)).toBe('preview');
    await hide(false);
    await page.clock.runFor(100);
    expect(await phase(page)).toBe('preview');   // still within its first second or so
    await advanceTo(page, 'draw');
    await expect(page.locator('#roll')).toBeDisabled();
  });

  test('backgrounding during the reveal replays it instead of skipping the score', async ({ page }) => {
    await open(page);
    await advanceTo(page, 'draw');
    await stroke(page, (await truthOf(page)).slice(0, 80), { touch: true });
    await page.locator('#roll').tap();
    await page.clock.runFor(600);
    const hide = (hidden) => page.evaluate((hidden) => {
      Object.defineProperty(document, 'hidden', { value: hidden, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
    await hide(true);
    await page.clock.runFor(60_000);
    expect(await phase(page)).toBe('reveal');
    await hide(false);
    await advanceTo(page, 'over');
    expect(await page.locator('#hint').innerText()).toMatch(/^\d+%$/);
  });

  test('opening the page in a background tab does not burn the preview', async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(document, 'hidden', { value: true, configurable: true }));
    await open(page);
    await page.clock.runFor(20_000);
    expect(await phase(page)).toBe('preview');
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: false, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.clock.runFor(200);
    expect(await phase(page)).toBe('preview');
  });
});

test.describe('share on a phone', () => {
  const stubShare = (mode) => async (page) => {
    await page.addInitScript((mode) => {
      window.__shared = null; window.__clip = 0;
      if (!window.ClipboardItem) window.ClipboardItem = class { constructor(o) { this.o = o; } };   // absent outside secure contexts
      Object.defineProperty(navigator, 'canShare', { value: (d) => mode !== 'unsupported' && !!d.files && d.files.length > 0, configurable: true });
      Object.defineProperty(navigator, 'share', {
        value: async (d) => {
          if (mode === 'abort') throw new DOMException('cancelled', 'AbortError');
          if (mode === 'fail') throw new DOMException('nope', 'NotAllowedError');
          window.__shared = { title: d.title, text: d.text, name: d.files[0].name, type: d.files[0].type, size: d.files[0].size };
        },
        configurable: true,
      });
      Object.defineProperty(navigator, 'clipboard', { value: { write: async () => { window.__clip++; } }, configurable: true });
    }, mode);
  };
  async function finish(page) {
    await open(page);
    await playGame(page, true, { jitter: 3 });
    await page.clock.runFor(3000);
  }

  test('opens the system share sheet with the results image', async ({ page }) => {
    await stubShare('ok')(page);
    await finish(page);
    await page.locator('#share').tap();
    await expect(page.locator('#share')).toHaveText('Shared');
    const s = await page.evaluate(() => window.__shared);
    expect(s.name).toBe('marbolium-results.png');
    expect(s.type).toBe('image/png');
    expect(s.size).toBeGreaterThan(5000);
    expect(s.text).toMatch(/\d+%/);
    expect(await page.evaluate(() => window.__clip)).toBe(0);
  });

  test('closing the sheet is silent: no clipboard write, no download, button unchanged', async ({ page }) => {
    await stubShare('abort')(page);
    await finish(page);
    let downloaded = false;
    page.on('download', () => { downloaded = true; });
    await page.locator('#share').tap();
    await page.clock.runFor(500);
    await expect(page.locator('#share')).toHaveText('Share');
    expect(await page.evaluate(() => window.__clip)).toBe(0);
    expect(downloaded).toBe(false);
  });

  test('a share failure falls back to the clipboard', async ({ page }) => {
    await stubShare('fail')(page);
    await finish(page);
    await page.locator('#share').tap();
    await expect(page.locator('#share')).toHaveText('Copied!');
    expect(await page.evaluate(() => window.__clip)).toBe(1);
  });

  test('when files cannot be shared the clipboard path is used', async ({ page }) => {
    await stubShare('unsupported')(page);
    await finish(page);
    await page.locator('#share').tap();
    await expect(page.locator('#share')).toHaveText('Copied!');
  });
});
