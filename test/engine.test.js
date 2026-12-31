const test = require('node:test'), assert = require('node:assert');
const T = require('../src/tuning.js'), S = require('../src/synth.js'), Engine = require('../src/engine.js'), A = require('./accuracy.js');
const { B, model } = A;
const last = (midi, x, range = 130) => { const e = A.setup(midi); let ok = null, any = null; A.play(e, x, 9, () => { any = e.read(range, model); if (any.state === 'ok' && any.cents !== undefined) ok = any; }); return { ok, any, e }; };

test('all 88 notes read true through a phone-like microphone', () => {
  for (const r of A.run({ micLow: 180, noiseDb: -45, seeds: [11] }))
    assert.ok(r.err !== null && Math.abs(r.err) < (r.midi < 96 ? 0.2 : 0.5), `${T.noteName(r.midi)} played ${r.cents}, read ${r.got}`);
});
test('three strings of one note are told apart, and never called one number', () => {
  for (const m of [40, 52, 60, 72, 84]) {
    const { ok } = last(m, S.strike({ midi: m, f1: A.f1of(m, 0), B: B[m - 21], strings: [-12, -4, 3], seconds: 2.4, seed: 3 }));
    assert.equal(ok.strings.length, 3); [-12, -4, 3].forEach((c, i) => assert.ok(Math.abs(ok.strings[i] - c) < 0.3, `${T.noteName(m)} ${ok.strings}`));
  }
});
test('noise, silence and mains hum never give a confident reading', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const r = S.random(seed), x = new Float32Array(48000 * 2.5), hum = seed % 3 === 0;
    for (let i = 0; i < x.length; i++) { x[i] = seed === 1 ? 0 : 0.003 * S.gauss(r) * (!hum && i > 48000 ? 6 : 1); if (hum) for (const f of [50, 100, 150, 200, 250, 350, 450]) x[i] += 0.01 * Math.sin(2 * Math.PI * f * i / 48000); }
    const { ok } = last(hum ? [36, 45, 47, 59][seed / 3 - 1] : 30 + seed * 5, x); assert.equal(ok, null, `seed ${seed}`);
  }
});
test('a badly flat bass string is not mistaken for in tune', () => {
  for (const m of [24, 33, 45]) for (const c of [-180, -120]) {
    const { ok } = last(m, S.strike({ midi: m, f1: A.f1of(m, c), B: B[m - 21], seconds: 2.4, seed: 5, micLow: 150, noiseDb: -50 }));
    assert.ok(Math.abs(ok.cents - c) < 1 && ok.farOff, `${T.noteName(m)} at ${c} read ${ok.cents}`);
  }
});
test('follows a string being turned, and settles on the new pitch', () => {
  for (const [m, a, b] of [[69, -14, 0], [48, 9, -1], [30, -8, 1]]) {
    const fs = 24000, e = new Engine(fs), k = T.defaultPartial(m), s = new S.LiveString(fs); e.select({ midi: m, B, partials: [{ k, hz: T.target(m, k, model) }] });
    e.push(new Float32Array(12000).map((_, i) => 1e-4 * Math.sin(i * i))); s.strike(m, T.target(m, 1, model), B[m - 21]);
    let r; for (let t = 0; t < 2.6; t += 0.05) { e.push(s.pull(1200, t < 1.5 ? a : b)); r = e.read(130, model); if (t > 2.1) assert.ok(Math.abs(r.cents - b) < 0.5, `${T.noteName(m)} at ${t.toFixed(2)} s read ${r.cents}`); }
  }
});
