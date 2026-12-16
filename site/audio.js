// Tiny synthesized sound effects (WebAudio, no assets).
const Sfx = (function () {
  // Storage can throw (blocked cookies, private modes); sound must still work then.
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} },
  };
  let ac, master, bus, noise, rn = null, on = store.get('marbolium-mute') !== '1', last = 0;
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  function ctx() {
    if (!ac) {
      ac = new (window.AudioContext || window.webkitAudioContext)();
      master = ac.createGain(); master.gain.value = 0.5; master.connect(ac.destination);
      // Marble sounds share one bus: a dry path plus a short, dark room tail so hits sound soft rather than clicky.
      bus = ac.createGain(); bus.connect(master);
      const verb = ac.createConvolver(), wet = ac.createGain(), n = Math.floor(ac.sampleRate * 0.45);
      const ir = ac.createBuffer(2, n, ac.sampleRate);
      for (let c = 0; c < 2; c++) {
        const d = ir.getChannelData(c);
        for (let i = 0, lp = 0; i < n; i++) { lp += 0.35 * ((Math.random() * 2 - 1) - lp); d[i] = lp * Math.pow(1 - i / n, 3); }
      }
      verb.buffer = ir; wet.gain.value = 0.35;
      bus.connect(verb); verb.connect(wet); wet.connect(master);
      // Two seconds of white noise, looped for the rolling hush and sliced for the contact transients.
      noise = ac.createBuffer(1, ac.sampleRate * 2, ac.sampleRate);
      const nd = noise.getChannelData(0);
      for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    }
    // iOS reports 'interrupted' after a call or lock; anything not running needs a resume
    if (ac.state !== 'running') ac.resume().catch(() => {});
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
  // Soft sine partial: 3ms fade-in (no click), exponential decay, small downward pitch bend for the "pop".
  function ping(dest, f, dur, vol, bend, t) {
    const a = ac, o = a.createOscillator(), g = a.createGain();
    o.frequency.setValueAtTime(f * bend, t);
    o.frequency.exponentialRampToValueAtTime(f, t + 0.025);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(g); g.connect(dest);
    o.start(t); o.stop(t + dur + 0.02);
  }
  const SCALE = [523, 587, 659, 784, 880, 1047];
  // Short band-limited noise tap: the "contact" of the hit.
  function tap(dest, freq, dur, vol, t) {
    const a = ac, s = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
    s.buffer = noise;
    f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 0.8;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    s.connect(f); f.connect(g); g.connect(dest);
    s.start(t, Math.random() * 1.5, dur + 0.02);
  }
  // Pentatonic notes keep any run of impacts consonant. Low: ramps, mid: props, high: marble on marble/fruit.
  const PENTA = { 0: [262, 294, 330, 392, 440], 2: [523, 587, 659, 784, 880], 1: [1047, 1175, 1319, 1568, 1760] };
  // Per surface: partial ratios/amps/decays (inharmonic ratios give glass or hollow-wood colour), pitch bend, tick pitch.
  const HIT = {
    1: { r: [1, 2.76, 5.4], amp: [1, 0.3, 0.1], dec: [0.18, 0.09, 0.04], bend: 1.1, tk: 3200, tv: 0.2 },
    2: { r: [1, 2.3, 4.1], amp: [1, 0.3, 0.1], dec: [0.13, 0.06, 0.03], bend: 1.12, tk: 1800, tv: 0.3 },
    0: { r: [1, 2.4], amp: [1, 0.25], dec: [0.1, 0.045], bend: 1.15, tk: 1200, tv: 0.4 },
  };
  const ROT = 1 / (2 * Math.PI * 11);   // marble radius is 11 units: rotations per unit of travel
  function rollStop(t, quick) {
    if (!rn) return;
    const r = rn; rn = null;
    r.rg.gain.setTargetAtTime(0, t, quick ? 0.02 : 0.06);
    r.src.stop(t + 0.4); r.lfo.stop(t + 0.4);
  }
  return {
    get on() { return on; },
    toggle() { on = !on; store.set('marbolium-mute', on ? '0' : '1'); if (on) this.click(); else if (ac) rollStop(ac.currentTime, true); return on; },
    unlock() { ctx(); },
    // marble impact: v = impact speed (px/s), peg = what was hit (1 ball, 2 prop outline, 0 track)
    bounce(v, peg) {
      if (!on) return;
      const now = performance.now();
      if (now - last < 45) return;
      last = now;
      const a = ctx(), t = a.currentTime, h = HIT[peg] || HIT[0];
      const x = clamp((v - 90) / 700, 0, 1), vol = 0.06 + 0.2 * Math.pow(x, 0.8);
      // harder hits are a little brighter and a little higher, never harsh
      const lp = a.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400 + x * 2200; lp.Q.value = 0.4;
      lp.connect(bus);
      const notes = PENTA[HIT[peg] ? peg : 0];
      const f = notes[clamp(Math.round(x * 3 + Math.random() * 1.6), 0, notes.length - 1)] * (1 + (Math.random() - 0.5) * 0.012);
      h.r.forEach((r, i) => ping(lp, f * r, h.dec[i], vol * h.amp[i], i ? 1 : h.bend, t));
      tap(lp, h.tk, 0.012, vol * h.tv, t);
    },
    // marble rolling on the track: speed in px/s while touching a surface, 0 when airborne or stopped.
    // A band of soft noise follows the speed, wobbling once per revolution.
    rolling(speed) {
      if (!on) return;
      const a = ctx(), t = a.currentTime;
      if (speed < 25) {
        if (rn && t - rn.live > 0.12) rollStop(t);
        else if (rn) rn.rg.gain.setTargetAtTime(0, t, 0.05);
        return;
      }
      if (!rn) {
        const src = a.createBufferSource(), bp = a.createBiquadFilter(), lp = a.createBiquadFilter();
        const wob = a.createGain(), rg = a.createGain(), lfo = a.createOscillator(), depth = a.createGain();
        src.buffer = noise; src.loop = true;
        bp.type = 'bandpass'; bp.Q.value = 0.9;
        lp.type = 'lowpass'; lp.frequency.value = 1800; lp.Q.value = 0.3;
        wob.gain.value = 0.7; depth.gain.value = 0.3;
        lfo.connect(depth); depth.connect(wob.gain);
        rg.gain.value = 0;
        src.connect(bp); bp.connect(lp); lp.connect(wob); wob.connect(rg); rg.connect(bus);
        src.start(t, Math.random()); lfo.start(t);
        rn = { src, bp, rg, lfo, live: t };
      }
      rn.live = t;
      rn.bp.frequency.setTargetAtTime(clamp(300 + speed * 1.1, 300, 1300), t, 0.05);
      rn.lfo.frequency.setTargetAtTime(clamp(speed * ROT, 2, 9), t, 0.05);
      rn.rg.gain.setTargetAtTime(clamp(Math.pow(speed / 500, 0.6) * 0.3, 0.04, 0.26), t, 0.05);
    },
    // end of rolling playback (phase change, pause)
    hush() { if (ac) rollStop(ac.currentTime); },
    click() { tone(700, 1100, 0.05, 0.12, 'triangle'); },
    tick(q) { tone(q === 'g' ? 880 : q === 'y' ? 660 : 330, q === 'g' ? 1320 : q === 'y' ? 760 : 260, 0.05, 0.1, 'triangle'); },
    // Roll button: a soft swell of noise and a small pop as the marble is let go
    launch() {
      if (!on) return;
      const a = ctx(), t = a.currentTime;
      const s = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain();
      s.buffer = noise; f.type = 'bandpass'; f.Q.value = 0.9;
      f.frequency.setValueAtTime(300, t); f.frequency.exponentialRampToValueAtTime(1100, t + 0.22);
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.14, t + 0.06); g.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
      s.connect(f); f.connect(g); g.connect(bus);
      s.start(t, Math.random() * 1.5, 0.3);
      ping(bus, 880, 0.2, 0.12, 1.1, t + 0.04);
    },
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
