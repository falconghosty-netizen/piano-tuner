const test = require('node:test'), assert = require('node:assert');
const T = require('../src/tuning.js'), S = require('../src/synth.js'), A = require('./accuracy.js');
test('names the right key for all 88 notes, 45 flat to 35 sharp, with and without bass', () => {
  for (const micLow of [0, 200]) for (let m = 21; m <= 108; m++) {
    const c = S.random(m + micLow)() * 80 - 45, e = A.setup(60);
    A.play(e, S.strike({ midi: m, f1: A.f1of(m, c), B: A.B[m - 21], seconds: 0.5, micLow, noiseDb: -50, seed: m }), 2);
    assert.equal(T.noteName(e.detectNote(A.model)?.midi ?? 0), T.noteName(m), `at ${c.toFixed(0)} cents`);
  }
});
test('measures stiffness within 5% on soft, typical and stiff pianos', () => {
  for (const scale of [0.5, 1, 2]) for (const m of [24, 36, 48, 60, 72, 84]) {
    const b = A.B[m - 21] * scale, e = A.setup(m); A.play(e, S.strike({ midi: m, f1: T.freqET(m) * 2 ** (-15 / 1200), B: b, seconds: 3, seed: m, noiseDb: -50, micLow: 120 }), 3.4);
    const r = e.measureStiffness(A.model); assert.ok(r.ok && Math.abs(r.B / b - 1) < 0.05, `${T.noteName(m)} x${scale}: ${JSON.stringify(r)}`);
  }
});
test('refuses to measure noise', () => { const e = A.setup(48), r = S.random(4); e.push(new Float32Array(24000).map(() => 0.001 * S.gauss(r))); e.push(new Float32Array(140000).map(() => 0.05 * S.gauss(r))); const m = e.measureStiffness(A.model); assert.ok(!m || !m.ok); });
// A real key also thumps the case, and up high that is as loud as the string, whose three wires also part company a little.
const thumped = (m, c, seed) => {
  const x = S.strike({ midi: m, f1: A.f1of(m, c), B: A.B[m - 21], strings: [-4, 0, 5], seconds: 1.2, noiseDb: -65, seed }), r = S.random(seed), top = x.reduce((a, v) => Math.max(a, Math.abs(v)), 0);
  for (const [f, a, d] of [[44, 0.5, 1.2], [84, 0.35, 0.7], [122, 0.8, 0.5], [142, 0.6, 0.15], [232, 0.3, 0.1], [325, 0.25, 0.12], [594, 0.15, 0.1], [1169, 0.1, 0.12]]) {
    const w = 2 * Math.PI * f * (1 + 0.04 * (r() - 0.5)), p = r() * 6; for (let i = Math.round(0.4 * 48000); i < x.length; i++) { const t = i / 48000 - 0.4; x[i] += 0.5 * top * a * Math.exp(-t / d) * Math.sin(w * t + p); }
  }
  return x;
};
test('names the top two octaves through the thump of the key', () => {
  const wrong = [];
  for (let m = 84; m <= 108; m++) for (const seed of [m, m + 200]) {
    const e = A.setup(69); let got = null;
    A.play(e, thumped(m, S.random(seed)() * 60 - 35, seed), 2, () => { got = got || e.follow(A.model); });
    if (got?.midi !== m) wrong.push(`${T.noteName(m)}: ${got ? T.noteName(got.midi) : 'stayed'}`);
  }
  assert.deepEqual(wrong, []);
});
test('knocks, talking and noise do not move the note', () => {
  const r = S.random(77), moved = [[], [], []], N = 40;
  for (let i = 0; i < 3 * N; i++) {
    const x = new Float32Array(48000 * 1.6).map(() => 1e-4 * S.gauss(r)), kind = i % 3, f0 = 100 + 200 * r(), modes = [...Array(6)].map(() => [80 + (i % 2 ? 900 : 3500) * r(), 0.02 + 0.05 * r(), r()]);
    let ph = 0; for (let j = 19200; j < x.length; j++) {
      const t = (j - 19200) / 48000;
      if (kind === 0) for (const [f, d, a] of modes) x[j] += 0.1 * a * Math.exp(-t / d) * Math.sin(6.2832 * f * t);
      if (kind === 1) { ph += 6.2832 * f0 * (1 + 0.12 * Math.sin(6 * t + i)) / 48000; for (let k = 1; k < 12; k++) x[j] += 0.04 / k * Math.sin(k * ph); }
      if (kind === 2) x[j] += 0.05 * S.gauss(r) * Math.exp(-t / 0.3);
    }
    const e = A.setup(69); let got = null; A.play(e, x, 1.6, () => { got = got || e.follow(A.model); }); if (got) moved[kind].push(T.noteName(got.midi));
  }
  assert.ok(moved[0].length <= 1 && moved[1].length <= 8 && moved[2].length <= 1, `of ${N} each: knocks ${moved[0]}; voices ${moved[1]}; hiss ${moved[2]}`);
});
test('moves to any of the 88 notes from A4 within half a second', () => {
  for (const micLow of [0, 200]) for (let m = 21; m <= 108; m++) {
    const e = A.setup(69); let got = null, at = 0;
    A.play(e, S.strike({ midi: m, f1: A.f1of(m, S.random(m + micLow)() * 80 - 45), B: A.B[m - 21], seconds: 1.3, micLow, noiseDb: -50, seed: m }), 2, () => { const d = e.follow(A.model); if (d) { got = d; at = e.since(); } });
    assert.equal(T.noteName(got?.midi ?? 0), T.noteName(m)); assert.ok(at < 0.62, `${T.noteName(m)} took ${at.toFixed(2)} s`);
  }
});
