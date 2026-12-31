const test = require('node:test'), assert = require('node:assert');
const T = require('../src/tuning.js');
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} got ${a}, want ${b} +/- ${tol}`);

test('note names and textbook pitch', () => {
  assert.equal(T.noteName(21), 'A0'); assert.equal(T.noteName(69), 'A4'); assert.equal(T.noteName(108), 'C8');
  near(T.freqET(47) * 4, 493.883, 0.01, 'B2 4th partial, as in the photo');
});

test('partials change over where TuneLab changes', () => {
  const at = n => T.defaultPartial([...Array(88).keys()].map(i => i + 21).find(m => T.noteName(m) === n));
  assert.deepEqual(['A0', 'E2', 'F2', 'B2', 'E3', 'F3', 'G#4', 'A4', 'A#5', 'D7'].map(at), [6, 6, 4, 4, 4, 2, 2, 1, 1, 1]);
});

test('with no stiffness, octave intervals give a flat curve', () => {
  const s = T.solveCurve(new Float64Array(88), { bass: '4:2', mid: '4:2', treble: '2:1' });
  s.forEach(v => near(v, 0, 1e-6));
});

test('typical piano: chosen intervals are beatless where they should be, A4 is 0, curve only rises', () => {
  const B = T.modelB(), bass = '8:4', mid = '4:2', treble = '4:1', s = T.solveCurve(B, { bass, mid, treble });
  near(s[48], 0, 1e-9, 'A4');
  near(T.width(0, bass, B, s), 0, 0.5, 'bass'); near(T.width(36, mid, B, s), 0, 0.5, 'A3-A4');
  near(T.width(63, treble, B, s), 0, 0.5, 'treble');
  for (let i = 1; i < 88; i++) assert.ok(s[i] > s[i - 1] - 0.05, `dips at ${T.noteName(21 + i)}`);
  assert.ok(s[0] < -3 && s[0] > -40 && s[87] > 15 && s[87] < 60, `ends ${s[0].toFixed(1)} / ${s[87].toFixed(1)}`);
});

test('every interval choice solves to something sane', () => {
  const B = T.modelB();
  for (const bass of ['4:2', '6:3', '8:4', '10:5', '6:2']) for (const mid of ['2:1', '4:2', '6:3', '3:1'])
    for (const treble of ['2:1', '4:2', '3:1', '4:1']) {
      const s = T.solveCurve(B, { bass, mid, treble });
      s.forEach(v => assert.ok(Number.isFinite(v) && Math.abs(v) < 90, `${bass} ${mid} ${treble}: ${v}`));
    }
});

test('stiffness fit recovers the string, and ignores a stray partial', () => {
  const F = 65.2, B = 2.4e-4, f = k => k * F * Math.sqrt(1 + B * k * k);
  const peaks = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(k => ({ k, f: f(k) * 2 ** ((k % 2 ? 0.1 : -0.1) / 1200) }));
  let r = T.fitInharmonicity(peaks); near(r.B / B, 1, 0.03);
  peaks[4].f *= 2 ** (12 / 1200);
  r = T.fitInharmonicity(peaks); near(r.B / B, 1, 0.03); assert.equal(r.used, 9);
  assert.equal(T.fitInharmonicity([{ k: 1, f: 100 }]), null);
});

test('stiffness model passes through the measured notes and one bad reading is refused', () => {
  const m = { 36: 3e-4, 60: 5e-4 }, B = T.modelB(m);
  near(B[15], 3e-4, 1e-9); near(B[39], 5e-4, 1e-9);
  assert.ok(T.plausibleB(60, 5e-4)); assert.ok(!T.plausibleB(60, 0.02)); assert.ok(!T.plausibleB(60, -1e-5));
});

test('over-pull aims sharp on a flat piano, and never passes the safety limit', () => {
  const o = T.overpull({ 24: -20, 60: -20, 96: -20 });
  near(o[3], 2, 0.01, 'bass'); assert.ok(o[39] > 4 && o[39] < 6); assert.ok(o[87] > 6 && o[87] < 7);
  const big = T.overpull({ 24: -200, 96: -200 });
  big.forEach((v, i) => assert.ok(v <= (21 + i <= 47 ? 10 : 25)));
  T.overpull({}).forEach(v => assert.equal(v, 0));
});
