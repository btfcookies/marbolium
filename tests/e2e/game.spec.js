const { test, expect, open, phase, advanceTo, truthOf, marbleOf, stroke, line, lineLen, playLevel, playGame, dayKey, DAY, DEV } = require('./helpers');

const NEXT_DAY = new Date(2026, 11, 16, 12);
// a point on the board well away from `m` (design units)
const farFrom = (m) => ({ x: m.x < 400 ? m.x + 300 : m.x - 300, y: m.y < 250 ? m.y + 150 : m.y - 150 });

test.describe('flow', () => {
  test('first visit shows the instructions once; Play starts the level', async ({ page }) => {
    await open(page, { seen: false });
    await expect(page.locator('#intro')).toHaveClass(/on/);
    expect(await phase(page)).toBe('intro');
    await page.locator('#play').click();
    await expect(page.locator('#intro')).not.toHaveClass(/on/);
    await advanceTo(page, 'draw');
    await page.reload();
    await expect(page.locator('#intro')).not.toHaveClass(/on/);   // not shown again
    await expect.poll(() => phase(page)).toBe('preview');
  });

  test('preview plays, then drawing opens; header shows level and tier', async ({ page }) => {
    await open(page);
    await expect(page.locator('#hint')).toHaveText(/watch/i);
    await expect(page.locator('#lname')).toHaveText('Level 1 \u00b7 Easy');
    await advanceTo(page, 'draw');
    await expect(page.locator('#roll')).toBeDisabled();
    await expect(page.locator('.dots i.cur')).toHaveCount(1);
  });

  test('Roll stays disabled for a short line, enables once it is long enough', async ({ page, touch }) => {
    await open(page);
    await advanceTo(page, 'draw');
    const m = await marbleOf(page);
    await stroke(page, [m, { x: m.x + 10, y: m.y }, { x: m.x + 20, y: m.y }], { touch });
    await expect(page.locator('#roll')).toBeDisabled();
    await stroke(page, [{ x: m.x + 20, y: m.y }, { x: m.x + 60, y: m.y }, { x: m.x + 100, y: m.y }], { touch });
    await expect(page.locator('#roll')).toBeEnabled();
  });

  test('pressing away from the marble does not start a line', async ({ page, touch }) => {
    await open(page);
    await advanceTo(page, 'draw');
    const m = await marbleOf(page);
    const far = farFrom(m);
    await stroke(page, [far, { x: far.x + 10, y: far.y + 20 }], { touch });
    expect(await lineLen(page)).toBe(0);
    await expect(page.locator('#hint')).toHaveText(/start at the marble/i);
  });

  test('lifting and pressing elsewhere continues the same line from its end', async ({ page, touch }) => {
    await open(page);
    await advanceTo(page, 'draw');
    const m = await marbleOf(page);
    await stroke(page, [m, { x: m.x + 30, y: m.y + 20 }, { x: m.x + 60, y: m.y + 40 }], { touch });
    const before = await line(page);
    const far = farFrom(m);
    await stroke(page, [far, { x: far.x + 10, y: far.y + 20 }], { touch });
    const after = await line(page);
    expect(after.length).toBeGreaterThan(before.length);
    expect(after.slice(0, before.length)).toEqual(before);
  });

  test('Clear and Replay reset the line; Replay re-runs the preview', async ({ page, touch }) => {
    await open(page);
    await advanceTo(page, 'draw');
    const truth = await truthOf(page);
    await stroke(page, truth.slice(0, 40), { touch });
    expect(await lineLen(page)).toBeGreaterThan(5);
    await page.locator('#clear').click();
    expect(await lineLen(page)).toBe(0);
    await expect(page.locator('#clear')).toBeDisabled();
    await stroke(page, truth.slice(0, 40), { touch });
    await page.locator('#replay').click();
    expect(await phase(page)).toBe('preview');
    expect(await lineLen(page)).toBe(0);
    await advanceTo(page, 'draw');
  });

  test('Erase rewinds the line from where the brush touches it', async ({ page, touch }) => {
    await open(page);
    await advanceTo(page, 'draw');
    const truth = await truthOf(page);
    await stroke(page, truth.slice(0, 60), { touch });
    const full = await lineLen(page);
    await page.locator('#erase').click();
    await expect(page.locator('#hint')).toHaveText(/erase/i);
    await stroke(page, [truth[59], truth[40]], { touch });
    const cut = await lineLen(page);
    expect(cut).toBeLessThan(full);
    expect(cut).toBeGreaterThan(0);
    // line is still one connected path from the marble
    const l = await line(page);
    expect(Math.hypot(l[0].x - truth[0].x, l[0].y - truth[0].y)).toBeLessThan(1);
    // brushing over the start leaves only the stub under the brush (Clear removes the rest)
    await stroke(page, [truth[40], truth[0]], { touch });
    expect(await lineLen(page)).toBeLessThan(cut);
    const stub = await line(page);
    for (const p of stub) expect(Math.hypot(p.x - truth[0].x, p.y - truth[0].y)).toBeLessThan(80);
    await page.locator('#clear').click();
    expect(await lineLen(page)).toBe(0);
    await expect(page.locator('#erase')).toBeDisabled();   // nothing left to erase: tool resets
    await expect(page.locator('#erase')).not.toHaveClass(/on/);
  });

  test('help button pauses the clock; Escape and "Got it" resume it', async ({ page }) => {
    await open(page);
    await page.clock.runFor(300);
    expect(await phase(page)).toBe('preview');
    await page.locator('#help').click();
    await expect(page.locator('#intro')).toHaveClass(/on/);
    await page.clock.runFor(10_000);
    expect(await phase(page)).toBe('preview');   // frozen under the card
    await page.keyboard.press('Escape');
    await expect(page.locator('#intro')).not.toHaveClass(/on/);
    await advanceTo(page, 'draw');
    await page.locator('#help').click();
    await expect(page.locator('#play')).toHaveText('Got it');
    await page.locator('#play').click();
    expect(await phase(page)).toBe('draw');   // closing help does not restart the level
  });

  test('help opened during the reveal does not skip it', async ({ page, touch }) => {
    await open(page);
    await advanceTo(page, 'draw');
    await stroke(page, (await truthOf(page)).slice(0, 80), { touch });
    await page.locator('#roll').click();
    await page.clock.runFor(500);
    await page.locator('#help').click();
    await page.clock.runFor(20_000);
    expect(await phase(page)).toBe('reveal');
    await page.locator('#play').click();
    await advanceTo(page, 'over');
  });

  test('sound toggle persists across reloads', async ({ page }) => {
    await open(page);
    await expect(page.locator('#mute')).toHaveText('Sound on');
    await page.locator('#mute').click();
    await expect(page.locator('#mute')).toHaveText('Sound off');
    await page.reload();
    await expect(page.locator('#mute')).toHaveText('Sound off');
  });
});

test.describe('scoring through real input', () => {
  test('tracing the true path scores high, a straight scribble scores low', async ({ page, touch }) => {
    await open(page);
    const good = await playLevel(page, touch);
    expect(good).toBeGreaterThan(0.85);
    await expect(page.locator('#hint')).toHaveText(Math.round(good * 100) + '%');
    await page.locator('#next').click();
    const bad = await playLevel(page, touch, { scribble: true });
    expect(bad).toBeLessThan(0.4);
  });

  test('a slightly wobbly trace is graded between the extremes', async ({ page, touch }) => {
    await open(page);
    const perfect = await playLevel(page, touch);
    await page.locator('#next').click();
    const wobbly = await playLevel(page, touch, { jitter: 14 });
    expect(wobbly).toBeLessThan(perfect + 0.01);
    expect(wobbly).toBeGreaterThan(0.25);
  });

  test('graded line only contains g/y/x tags and as many tags as points', async ({ page, touch }) => {
    await open(page);
    await playLevel(page, touch, { jitter: 10 });
    const r = await page.evaluate(() => window.__marbolium.results[0]);
    expect(r.tags).toHaveLength(r.pts.length);
    expect(r.tags.every((t) => 'gyx'.includes(t))).toBe(true);
  });
});

test.describe('full day', () => {
  test('five levels end in a results card; reload goes straight back to it', async ({ page, touch }) => {
    await open(page);
    const scores = await playGame(page, touch);
    await expect(page.locator('#results')).toHaveClass(/on/);
    await expect(page.locator('#rrows .row')).toHaveCount(5);
    await page.clock.runFor(4000);   // count-ups finish
    const avg = Math.round((scores.reduce((a, b) => a + b, 0) / 5) * 100);
    await expect(page.locator('#ravg')).toHaveText(avg + '%');
    for (let i = 0; i < 5; i++) await expect(page.locator('#rrows .pc').nth(i)).toHaveText(Math.round(scores[i] * 100) + '%');
    await expect(page.locator('#rank')).toHaveText(/\S/);

    const saved = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)), dayKey(DAY));
    expect(saved).toHaveLength(5);

    await page.reload();
    await expect(page.locator('#results')).toHaveClass(/on/);
    await expect(page.locator('#rrows .row')).toHaveCount(5);
    expect(await phase(page)).toBe('intro');   // no way back into a level
    await page.clock.runFor(4000);
    await expect(page.locator('#ravg')).toHaveText(avg + '%');
  });

  test('results rank matches the average, and a strong run paints the celebration layer', async ({ page, touch }) => {
    await open(page);
    const scores = await playGame(page, touch);
    const avg = Math.round((scores.reduce((a, b) => a + b, 0) / 5) * 100);
    await page.clock.runFor(2400);   // celebration starts after the count-up
    const want = avg >= 90 ? 'Perfect!' : avg >= 75 ? 'Great!' : avg >= 50 ? 'Nice!' : 'Good start';
    await expect(page.locator('#rank')).toHaveText(want);
    expect(avg, 'tracing the true path should be a strong run').toBeGreaterThanOrEqual(75);
    await page.clock.runFor(150);
    const ink = await page.evaluate(() => {
      const c = document.getElementById('fx');
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let n = 0;
      for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
      return n;
    });
    expect(ink).toBeGreaterThan(0);
  });

  test('the next day is a fresh game; yesterday stays saved', async ({ page, touch }) => {
    const fiveSaved = JSON.stringify(Array.from({ length: 5 }, () => ({ pts: [{ x: 1, y: 1 }, { x: 5, y: 5 }], tags: ['g', 'g'], score: 0.5 })));
    await open(page, { storage: { [dayKey(DAY)]: fiveSaved }, time: NEXT_DAY });
    await expect(page.locator('#results')).not.toHaveClass(/on/);
    await expect(page.locator('#lname')).toHaveText(/Level 1/);
    expect(await phase(page)).toBe('preview');
    expect(await page.evaluate((k) => localStorage.getItem(k), dayKey(DAY))).toBe(fiveSaved);
  });

  test('levels are the same for everyone on a given day and differ between days', async ({ page, browser }) => {
    await open(page);
    const a = await page.evaluate(() => window.__marbolium.D.map((d) => d.lv.name + ':' + d.truth.length + ':' + Math.round(d.truth[0].x)));
    const p2 = await (await browser.newContext()).newPage();
    await open(p2);
    const b = await p2.evaluate(() => window.__marbolium.D.map((d) => d.lv.name + ':' + d.truth.length + ':' + Math.round(d.truth[0].x)));
    const p3 = await (await browser.newContext()).newPage();
    await open(p3, { time: NEXT_DAY });
    const c = await p3.evaluate(() => window.__marbolium.D.map((d) => d.lv.name + ':' + d.truth.length + ':' + Math.round(d.truth[0].x)));
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    await p2.context().close(); await p3.context().close();
  });

  test('resumes at the first unplayed level after a mid-day reload', async ({ page, touch }) => {
    await open(page);
    await playLevel(page, touch);
    await page.locator('#next').click();
    await playLevel(page, touch);
    await page.reload();
    await expect(page.locator('#lname')).toHaveText(/Level 3/);
    await expect(page.locator('.dots i.done')).toHaveCount(2);
    await advanceTo(page, 'draw');
  });
});

test.describe('hostile storage', () => {
  for (const [name, raw] of [
    ['not json', '{{{nope'],
    ['wrong type', '{"a":1}'],
    ['null', 'null'],
    ['empty array', '[]'],
  ]) {
    test('saved results that are ' + name + ' do not break the game', async ({ page }) => {
      await open(page, { storage: { [dayKey(DAY)]: raw } });
      await expect(page.locator('#lname')).toHaveText(/Level 1/);
      await advanceTo(page, 'draw');
    });
  }

  test('saved entries with the wrong shape are discarded, not rendered', async ({ page }) => {
    await open(page, { storage: { [dayKey(DAY)]: JSON.stringify([{}, { score: 'x' }, { pts: 3, tags: 3, score: 1 }, null, 7]) } });
    await expect(page.locator('#lname')).toHaveText(/Level 1/);
    expect(await phase(page)).toBe('preview');
  });

  test('works with localStorage blocked (cookies off)', async ({ page, touch }) => {
    await open(page, { blockStorage: true });
    await expect(page.locator('#intro')).toHaveClass(/on/);   // cannot remember "seen"
    await page.locator('#play').click();
    await page.locator('#mute').click();
    await expect(page.locator('#mute')).toHaveText('Sound off');
    const s = await playLevel(page, touch);
    expect(s).toBeGreaterThan(0.8);
  });
});

test.describe('dev mode (localhost)', () => {
  test('results do not persist and a stored day is ignored', async ({ page }) => {
    await open(page, { dev: true, storage: { [dayKey(DAY)]: JSON.stringify(Array.from({ length: 5 }, () => ({ pts: [{ x: 1, y: 1 }, { x: 4, y: 4 }], tags: ['g', 'g'], score: 1 }))) } });
    await expect(page.locator('#results')).not.toHaveClass(/on/);
    expect(await phase(page)).toBe('preview');
  });
});

test.describe('share', () => {
  async function finish(page, touch) {
    await open(page);
    await playGame(page, touch, { jitter: 3 });
    await page.clock.runFor(3000);
  }

  test('downloads the image when clipboard and share are unavailable', async ({ page, touch }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { write: () => Promise.reject(new Error('denied')) }, configurable: true });
      Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
    });
    await finish(page, touch);
    const dl = page.waitForEvent('download');
    await page.locator('#share').click();
    const d = await dl;
    expect(d.suggestedFilename()).toBe('marbolium-results.png');
    await expect(page.locator('#share')).toHaveText('Saved image');
    const png = require('fs').readFileSync(await d.path());
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(png.readUInt32BE(16)).toBe(1080);
    expect(png.readUInt32BE(20)).toBe(1920);
  });
});
