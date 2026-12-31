// Every note, known pitch, several conditions. Prints error per note; used by engine.test.js.
const T = require('../src/tuning.js'), Engine = require('../src/engine.js'), Synth = require('../src/synth.js');
const B = T.modelB(), curve = T.solveCurve(B), model = { B, curve };
function setup(midi, fs = 48000, k = T.defaultPartial(midi)) {
  const e = new Engine(fs);
  e.select({ midi, B, partials: [{ k, hz: T.target(midi, k, model) }] });
  return e;
}
const f1of = (midi, cents) => T.target(midi, 1, model) * 2 ** (cents / 1200);
function play(e, x, seconds, each) { // feed like a browser does, in small chunks
  for (let i = 0; i < x.length && i < seconds * e.fs; i += 1024) { e.push(x.subarray(i, i + 1024)); if (each && (i / 1024) % 4 === 0) each(i / e.fs); }
}
function run({ micLow = 0, noiseDb = -60, seeds = [1, 2, 3], fs = 48000 }) {
  const rows = [];
  for (let midi = 21; midi <= 108; midi++) for (const seed of seeds) {
    const cents = Math.round((Synth.random(seed * 1000 + midi)() * 60 - 30) * 10) / 10;
    const e = setup(midi, fs), x = Synth.strike({ fs, midi, f1: f1of(midi, cents), B: B[midi - 21], seconds: 2, micLow, noiseDb, seed });
    play(e, x, 2.4, t => { if (t > 0.45) e.read(130, model); });
    const r = e.read(130, model), h = r.state === 'ok' ? r : e.held;
    rows.push({ midi, seed, cents, got: h ? h.cents : null, sigma: h ? h.sigma : null, err: h ? h.cents - cents : null });
  }
  return rows;
}
module.exports = { B, curve, model, setup, f1of, play, run };
if (require.main === module) {
  for (const [name, o] of [['quiet room', {}], ['phone mic, noisier', { micLow: 180, noiseDb: -45 }], ['44.1 kHz', { fs: 44100, seeds: [4] }]]) {
    const t0 = Date.now(), rows = run(o), bad = rows.filter(r => r.err === null || Math.abs(r.err) > 1);
    const sect = [['A0-B1', 21, 35], ['C2-B3', 36, 59], ['C4-B5', 60, 83], ['C6-B6', 84, 95], ['C7-C8', 96, 108]];
    console.log(`\n${name} (${rows.length} strikes, ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
    for (const [s, a, b] of sect) {
      const e = rows.filter(r => r.midi >= a && r.midi <= b && r.err !== null).map(r => Math.abs(r.err)).sort((x, y) => x - y);
      console.log(`  ${s}: typical ${e[e.length >> 1].toFixed(3)}  worst ${e[e.length - 1].toFixed(3)} cents`);
    }
    if (bad.length) console.log('  over 1 cent:', bad.map(r => `${T.noteName(r.midi)}/${r.seed} ${r.err === null ? 'none' : r.err.toFixed(2)} (s ${r.sigma?.toFixed(2)})`).join(', '));
    const z = rows.filter(r => r.err !== null).map(r => Math.abs(r.err) / r.sigma).sort((a, b) => a - b);
    console.log(`  error / stated uncertainty: median ${z[z.length >> 1].toFixed(2)}, 95% ${z[Math.floor(z.length * .95)].toFixed(2)}`);
  }
}
