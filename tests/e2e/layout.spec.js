const { test, expect, open, advanceTo, playLevel, toClient, marbleOf } = require('./helpers');

// Every project: nothing overflows, nothing is clipped, the board is usable at this viewport.
async function metrics(page) {
  return page.evaluate(() => {
    const vw = innerWidth, vh = innerHeight, de = document.documentElement;
    const vis = (el) => el.offsetParent !== null || getComputedStyle(el).position === 'fixed';
    const box = (sel) => [...document.querySelectorAll(sel)].filter(vis).map((el) => {
      const r = el.getBoundingClientRect();
      return { sel, id: el.id, l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height };
    });
    return { vw, vh, sw: de.scrollWidth, sh: de.scrollHeight, header: box('header')[0], stage: box('#stage')[0], hint: box('#hint')[0],
      bar: box('#bar')[0], buttons: box('header button, #bar button') };
  });
}

test.describe('layout', () => {
  test('board and controls fit the viewport in the draw phase', async ({ page }) => {
    await open(page);
    await advanceTo(page, 'draw');
    const m = await metrics(page);
    expect(m.sw, 'horizontal overflow').toBeLessThanOrEqual(m.vw);
    expect(m.sh, 'page needs vertical scroll').toBeLessThanOrEqual(m.vh + 1);
    // the stage has a 6.5px outer border drawn outside its box
    expect(m.stage.l).toBeGreaterThanOrEqual(7);
    expect(m.stage.r).toBeLessThanOrEqual(m.vw - 7);
    expect(m.stage.b).toBeLessThanOrEqual(m.vh);
    for (const b of m.buttons) {
      expect(b.l, b.id + ' left').toBeGreaterThanOrEqual(0);
      expect(b.r, b.id + ' right').toBeLessThanOrEqual(m.vw);
      expect(b.b, b.id + ' bottom').toBeLessThanOrEqual(m.vh);
    }
    expect(m.stage.w / m.stage.h).toBeCloseTo(1.6, 1);
  });

  test('canvas backing store matches its CSS size and the device pixel ratio', async ({ page }) => {
    await open(page);
    const c = await page.evaluate(() => {
      const cv = document.getElementById('c'), r = cv.getBoundingClientRect();
      return { w: cv.width, h: cv.height, cw: r.width, ch: r.height, dpr: Math.min(devicePixelRatio, 3) };
    });
    expect(Math.abs(c.w - Math.round(c.cw * c.dpr))).toBeLessThanOrEqual(1);
    expect(c.h / c.w).toBeCloseTo(0.625, 2);
  });

  test('the marble is drawn where the pointer mapping says it is', async ({ page }) => {
    await open(page);
    await advanceTo(page, 'draw');
    const m = (await toClient(page, [await marbleOf(page)]))[0];
    // sample the canvas around the marble: its paper-white disc must not be background-transparent
    const alpha = await page.evaluate(([x, y]) => {
      const cv = document.getElementById('c'), r = cv.getBoundingClientRect();
      const px = cv.getContext('2d').getImageData(Math.round((x - r.left) * cv.width / r.width), Math.round((y - r.top) * cv.height / r.height), 1, 1).data;
      return px[3];
    }, [m.x, m.y]);
    expect(alpha).toBeGreaterThan(200);
  });

  test('instructions card fits and its button is reachable on first visit', async ({ page }) => {
    await open(page, { seen: false });
    const m = await page.evaluate(() => {
      const c = document.querySelector('#intro .card').getBoundingClientRect(), b = document.getElementById('play').getBoundingClientRect();
      return { top: c.top, bottom: c.bottom, l: c.left, r: c.right, bt: b.top, bb: b.bottom, vw: innerWidth, vh: innerHeight, so: document.getElementById('intro').scrollHeight, co: document.getElementById('intro').clientHeight };
    });
    expect(m.top).toBeGreaterThanOrEqual(0);
    expect(m.l).toBeGreaterThanOrEqual(0);
    expect(m.r).toBeLessThanOrEqual(m.vw);
    await page.locator('#play').click();   // fails if covered or off screen and not scrollable
    await advanceTo(page, 'draw');
  });

  test('results card is fully reachable: top not clipped, Share clickable', async ({ page, touch }) => {
    await open(page);
    for (let i = 0; i < 5; i++) { await playLevel(page, touch, { jitter: 4 }); if (i < 4) await page.locator('#next').click(); }
    await page.clock.runFor(1000);
    await expect(page.locator('#results')).toHaveClass(/on/);
    const m = await page.evaluate(() => {
      const c = document.querySelector('#results .card').getBoundingClientRect(), o = document.getElementById('results');
      return { top: c.top, l: c.left, r: c.right, vw: innerWidth, scrolls: o.scrollHeight > o.clientHeight, sw: o.scrollWidth, cw: o.clientWidth };
    });
    expect(m.top).toBeGreaterThanOrEqual(0);
    expect(m.l).toBeGreaterThanOrEqual(0);
    expect(m.r).toBeLessThanOrEqual(m.vw);
    expect(m.sw).toBeLessThanOrEqual(m.cw);
    await page.locator('#share').scrollIntoViewIfNeeded();
    await expect(page.locator('#share')).toBeInViewport();
    const rows = await page.locator('#rrows .row').count();
    expect(rows).toBe(5);
  });

  test('after the roll the level result layout still fits', async ({ page, touch }) => {
    await open(page);
    await playLevel(page, touch);
    const m = await metrics(page);
    expect(m.sw).toBeLessThanOrEqual(m.vw);
    expect(m.sh).toBeLessThanOrEqual(m.vh + 1);
    await expect(page.locator('#next')).toBeInViewport();
  });

  test('safe-area insets push content inward (notch / home bar)', async ({ page }) => {
    await open(page);
    await page.evaluate(() => {
      const s = document.documentElement.style;
      s.setProperty('--sl', '40px'); s.setProperty('--sr', '36px'); s.setProperty('--sb', '30px');
    });
    const m = await page.evaluate(() => {
      const h = getComputedStyle(document.querySelector('header')), mn = getComputedStyle(document.querySelector('main'));
      return { hl: parseFloat(h.paddingLeft), hr: parseFloat(h.paddingRight), mb: parseFloat(mn.paddingBottom), ml: parseFloat(mn.paddingLeft) };
    });
    expect(m.hl).toBeGreaterThanOrEqual(40);
    expect(m.hr).toBeGreaterThanOrEqual(36);
    expect(m.ml).toBeGreaterThanOrEqual(40);
    expect(m.mb).toBeGreaterThanOrEqual(30);
  });

  test('buttons are fingertip-sized on touch screens', async ({ page, touch }) => {
    test.skip(!touch, 'coarse pointers only');
    await open(page);
    await advanceTo(page, 'draw');
    await page.locator('#bar button').first().waitFor();
    const m = await metrics(page);
    for (const b of m.buttons) {
      expect(b.h, b.id + ' height').toBeGreaterThanOrEqual(43.5);
      expect(b.w, b.id + ' width').toBeGreaterThanOrEqual(43.5);
    }
  });

  test('viewport does not block pinch-zoom (accessibility) and covers the notch', async ({ page }) => {
    await open(page);
    const v = await page.locator('meta[name=viewport]').getAttribute('content');
    expect(v).not.toMatch(/user-scalable\s*=\s*(no|0)/);
    expect(v).not.toMatch(/maximum-scale/);
    expect(v).toMatch(/viewport-fit=cover/);
  });
});

test.describe('landscape phone', () => {
  test('controls sit beside the board, not below it', async ({ page }) => {
    const vp = page.viewportSize();
    test.skip(!(vp.width > vp.height && vp.height <= 500), 'short landscape viewports only');
    await open(page);
    await advanceTo(page, 'draw');
    const m = await metrics(page);
    expect(m.bar.l).toBeGreaterThanOrEqual(m.stage.r);
    expect(m.hint.l).toBeGreaterThanOrEqual(m.stage.r);
    // the board uses most of the height
    expect(m.stage.h).toBeGreaterThan(m.vh * 0.6);
  });
});
