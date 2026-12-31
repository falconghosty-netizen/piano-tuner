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
