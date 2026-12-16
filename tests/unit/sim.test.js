// The daily levels are generated in every browser from the date alone; they must always exist, always end in the
// receptacle, and be bit-identical between runs (everyone shares the same five levels).
const test = require('node:test');
const assert = require('node:assert/strict');
const Sim = require('../../site/sim.js');

const NAMES = ['Easy', 'Medium', 'Hard', 'Expert', 'Insane'];
const PREVIEW = [1.5, 1.2, 1.0, 0.8, 0.6];
// local-calendar day strings the way game.js builds them (no zero padding), spanning month, year and leap boundaries
function days(from, n) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i);
    out.push(d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate());
  }
  return out;
}

test('every day in a three-month window yields five solvable, ordered levels', () => {
  for (const day of days(new Date(2026, 11, 1), 90)) {
    const levels = Sim.dailyLevels(day);
    assert.equal(levels.length, 5, day);
    levels.forEach((lv, i) => {
      assert.equal(lv.name, NAMES[i], day);
      assert.equal(lv.preview, PREVIEW[i], day);
      const tr = Sim.trace(lv);
      const last = tr[tr.length - 1];
      assert.ok(last.t < 30, day + ' L' + (i + 1) + ' trace must terminate');
      assert.ok(last.x >= lv.goal.x1 && last.x <= lv.goal.x2, day + ' L' + (i + 1) + ' ends inside the receptacle: x=' + last.x);
      assert.ok(last.y > 400 && last.y < Sim.H, day + ' L' + (i + 1) + ' ends at the bottom: y=' + last.y);
      assert.ok(tr.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y)), day + ' finite positions');
      assert.ok(tr.every((p) => p.x > -50 && p.x < Sim.W + 50), day + ' stays on the board');
      assert.ok(Math.round(lv.preview / Sim.DT) < tr.length - 10, day + ' something is left to guess after the preview');
    });
  }
});

test('the same day always produces the identical levels and trace', () => {
  for (const day of ['2026-12-15', '2027-1-1', '2028-2-29']) {
    const a = Sim.dailyLevels(day), b = Sim.dailyLevels(day);
    assert.deepEqual(a, b);
    assert.equal(JSON.stringify(a.map(Sim.trace)), JSON.stringify(b.map(Sim.trace)));
  }
});

test('different days produce different levels', () => {
  const seen = new Set(days(new Date(2026, 0, 1), 30).map((d) => JSON.stringify(Sim.dailyLevels(d)[0].segs)));
  assert.ok(seen.size >= 29, 'first levels of 30 days should (nearly) all differ, got ' + seen.size);
});

test('arbitrary day strings (unusual locales, empty) still generate levels', () => {
  for (const day of ['', '0-0-0', '9999-12-31', '\u0662\u0660\u0662\u0666-\u0661\u0662-\u0661\u0665']) {
    assert.equal(Sim.dailyLevels(day).length, 5, JSON.stringify(day));
  }
});
