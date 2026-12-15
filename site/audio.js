// Tiny synthesized sound effects (WebAudio, no assets).
const Sfx = (function () {
  let ac, master, on = localStorage.getItem('marbolium-mute') !== '1', last = 0;
  function ctx() {
    if (!ac) {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      master = ac.createGain(); master.gain.value = 0.5; master.connect(ac.destination);
    }
    if (ac.state === 'suspended') ac.resume();
    return ac;
  }
  function tone(f0, f1, dur, vol, type, delay) {
    if (!on) return;
    const a = ctx(), t = a.currentTime + (delay || 0);
    const o = a.createOscillator(), g = a.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(master);
    o.start(t); o.stop(t + dur + 0.02);
  }
  const SCALE = [523, 587, 659, 784, 880, 1047];
  return {
    get on() { return on; },
    toggle() { on = !on; localStorage.setItem('marbolium-mute', on ? '0' : '1'); if (on) this.click(); return on; },
    unlock() { ctx(); },
    // marble impact: v = impact speed (px/s), peg = what was hit (1 ball, 2 prop outline, 0 track)
    bounce(v, peg) {
      if (!on) return;
      const now = performance.now();
      if (now - last < 45) return;
      last = now;
      const vol = Math.min(0.45, 0.08 + v / 1200);
      if (peg === 1) { tone(1100, 520, 0.09, vol, 'triangle'); tone(1650, 780, 0.06, vol * 0.5, 'sine'); }
      else if (peg === 2) tone(640 + v * 0.2, 220, 0.08, vol, 'triangle');
      else tone(420 + v * 0.25, 140, 0.11, vol, 'sine');
    },
    click() { tone(700, 1100, 0.05, 0.12, 'triangle'); },
    tick(q) { tone(q === 'g' ? 880 : q === 'y' ? 660 : 330, q === 'g' ? 1320 : q === 'y' ? 760 : 260, 0.05, 0.1, 'triangle'); },
    roll() { tone(220, 880, 0.2, 0.18, 'sine'); tone(440, 1320, 0.2, 0.08, 'triangle', 0.03); },
    // result celebration: lv 1 (two notes) .. 3 (full arpeggio + chord)
    cheer(lv) {
      if (lv < 1) return;
      const notes = [523, 659, 784, 1047].slice(0, lv + 1);
      notes.forEach((f, i) => tone(f, f * 1.005, 0.16, 0.18, 'triangle', i * 0.09));
      if (lv >= 3) {
        const t = notes.length * 0.09;
        tone(1047, 1047, 0.5, 0.12, 'square', t);
        tone(1319, 1319, 0.5, 0.1, 'triangle', t);
        tone(1568, 1568, 0.5, 0.08, 'triangle', t);
      }
    },
    score(s) {
      const n = Math.max(1, Math.round(s * SCALE.length));
      for (let i = 0; i < n; i++) tone(SCALE[i], SCALE[i] * 1.01, 0.18, 0.2, 'triangle', i * 0.075);
      if (s >= 0.85) tone(1568, 1568, 0.35, 0.15, 'sine', n * 0.075);
    },
  };
})();
