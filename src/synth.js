// A stand-in piano string with exactly known pitch: stiff partials, two-stage decay, up to three strings, hammer thump,
// room noise. Used by the tests and by the page's practice string.
(function (root) {
  const T = typeof module !== 'undefined' ? require('./tuning.js') : root.Tuning;
  function random(seed) { // small repeatable generator
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  }
  const gauss = r => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());

  // f1: frequency of the first partial. strings: cents of each string from f1. micLow: phone-like bass roll-off in Hz.
  function strike({ fs = 48000, midi, f1, B, seconds = 3, lead = 0.4, strings = [0], noiseDb = -60, micLow = 0, seed = 1, level = 0.3 }) {
    const n = Math.round((seconds + lead) * fs), start = Math.round(lead * fs), out = new Float32Array(n), r = random(seed);
    const sustain = 9 * Math.pow(2, -(midi - 21) / 13); // seconds, shrinks up the keyboard
    const F = f1 / Math.sqrt(1 + B), partials = [];
    for (let k = 1; k <= 40; k++) {
      const f = k * F * Math.sqrt(1 + B * k * k);
      if (f > Math.min(fs * 0.45, 11000)) break;
      let amp = Math.pow(k, -0.9) * Math.exp(-f / 3500) * (0.55 + 0.9 * r());
      if (k % 8 === 0) amp *= 0.35; // hammer strikes near 1/8 of the length
      if (midi < 45) amp *= Math.min(1, f / 110); // small soundboards barely radiate the lowest tones
      if (micLow) amp *= 1 / (1 + (micLow / f) ** 4);
      partials.push([f, amp, sustain / (1 + 0.12 * (k - 1))]);
    }
    const norm = level / Math.sqrt(partials.reduce((a, p) => a + p[1] ** 2, 0));
    for (const [f, amp, tau] of partials) for (const c of strings) {
      const w = 2 * Math.PI * f * Math.pow(2, c / 1200) / fs, ph = 2 * Math.PI * r(), A = norm * amp / strings.length;
      const d1 = Math.exp(-1 / (tau * 0.35 * fs)), d2 = Math.exp(-1 / (tau * 1.6 * fs));
      let e1 = 0.7, e2 = 0.3, cr = Math.cos(ph), ci = Math.sin(ph);
      const wr = Math.cos(w), wi = Math.sin(w);
      for (let i = start; i < n; i++) {
        const attack = Math.min(1, (i - start) / (0.002 * fs));
        out[i] += A * attack * (e1 + e2) * cr;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; e1 *= d1; e2 *= d2;
      }
    }
    let lp = 0; // thump and noise
    const na = Math.pow(10, noiseDb / 20);
    for (let i = 0; i < n; i++) {
      const g = gauss(r);
      lp += 0.05 * (g - lp);
      out[i] += na * g * 0.5 + na * lp * 2.5;
      if (i >= start) out[i] += level * 0.35 * lp * Math.exp(-(i - start) / (0.025 * fs));
    }
    return out;
  }
  // A practice string whose pitch can be moved while it rings.
  class LiveString {
    constructor(fs) { this.fs = fs; this.parts = []; this.r = random(7); }
    strike(midi, f1, B) {
      const F = f1 / Math.sqrt(1 + B), sustain = 25 * Math.pow(2, -(midi - 21) / 16);
      this.parts = [];
      for (let k = 1; k <= 12; k++) {
        const f = k * F * Math.sqrt(1 + B * k * k);
        if (f < 9000) this.parts.push({ f, a: 0.12 * Math.pow(k, -0.8), p: this.r(), d: Math.exp(-1 / (Math.max(0.5, sustain) / (1 + 0.1 * k) * this.fs)) });
      }
    }
    pull(n, cents) {
      const x = new Float32Array(n), bend = Math.pow(2, cents / 1200) / this.fs;
      for (const q of this.parts) for (let i = 0; i < n; i++) { q.p += q.f * bend; x[i] += q.a * Math.sin(2 * Math.PI * q.p); q.a *= q.d; }
      for (let i = 0; i < n; i++) x[i] += 0.0001 * (this.r() - 0.5);
      for (const q of this.parts) q.p -= Math.floor(q.p);
      return x;
    }
  }
  const api = { strike, random, gauss, LiveString };
  root.Synth = api;
  if (typeof module !== 'undefined') module.exports = api;
})(globalThis);
