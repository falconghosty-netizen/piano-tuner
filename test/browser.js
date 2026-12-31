// Runs the page in Chromium with a WAV file as the microphone, and compares what it says with what was played.
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const A = require('./accuracy.js'), T = require('../src/tuning.js'), Synth = require('../src/synth.js');
const root = path.join(__dirname, '..'), out = process.argv[2] || os.tmpdir(), fs0 = 48000;
const wav = (file, x) => { const b = Buffer.alloc(44 + x.length * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + x.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(fs0, 24); b.writeUInt32LE(fs0 * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(x.length * 2, 40); x.forEach((v, i) => b.writeInt16LE(Math.max(-1, Math.min(1, v)) * 32767 | 0, 44 + i * 2)); fs.writeFileSync(file, b); };
const NOTES = [[69, -7.4], [60, 3.2], [35, -18.6], [47, 0.4], [88, 5.5], [24, -3.3]];
const join = xs => { const o = new Float32Array(xs.reduce((a, x) => a + x.length, 0)); let p = 0; for (const x of xs) { o.set(x, p); p += x.length; } return o; };
(async () => {
  const server = http.createServer((q, r) => { const f = path.join(root, q.url === '/' ? 'index.html' : q.url.split('?')[0]); fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(f)] || 'text/plain' }); r.end(d); }); }).listen(0);
  const url = `http://localhost:${server.address().port}/`, file = path.join(out, 'mic.wav');
  wav(file, join(NOTES.map(([m, c], i) => Synth.strike({ midi: m, f1: A.f1of(m, c), B: A.B[m - 21], seconds: 3, lead: i ? 0.5 : 1.5, noiseDb: -55, micLow: 100, seed: m }))));
  const launch = f => chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${f}%noloop`, '--autoplay-policy=no-user-gesture-required'] });
  let failed = 0; const check = (ok, text) => { console.log(ok ? 'ok  ' : 'FAIL', text); if (!ok) failed++; };
  const start = async (p, stretch) => { await p.addInitScript(v => { if (!localStorage.getItem('piano-tuner-now')) localStorage.setItem('piano-tuner-now', JSON.stringify({ stretch: v })); }, stretch); await p.goto(url); };
  const hearing = async stretch => { // follow notes hands-free through the microphone
    const b = await launch(file), p = await b.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 }), errors = [];
    p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
    await start(p, stretch); await p.screenshot({ path: out + '/phone-start.png' });
    await p.click('#b-settings'); await p.selectOption('#auto', 'all'); await p.screenshot({ path: out + '/phone-settings.png', fullPage: true }); await p.click('#settings .back');
    await p.click('#listen'); const seen = {}; const t0 = Date.now(); let shot = 0;
    while (Date.now() - t0 < 23500) {
      const r = await p.evaluate(() => ({ m: tuner.state.midi, s: tuner.reading.state, c: tuner.reading.cents, t: tuner.reading.since }));
      if (r.s === 'ok' && r.t > 1 && r.t < 2.6) (seen[r.m] ||= []).push(r.c);
      if (!shot && r.s === 'ok' && r.t > 1.3) { shot = 1; await p.screenshot({ path: out + '/phone-tuning.png' }); }
      await p.waitForTimeout(60);
    }
    for (const [m, played] of NOTES) { const c = played + (stretch === 'on' ? 0 : T.stretch(m, T.defaultPartial(m), A.B, A.curve)), v = (seen[m] || []).sort((a, b) => a - b), mid = v[v.length >> 1]; check(mid !== undefined && Math.abs(mid - c) < 0.3, `${T.noteName(m)} ${c.toFixed(2)} from target (stretch ${stretch}), page said ${mid === undefined ? 'nothing' : mid.toFixed(2)} (${v.length} readings)`); }
    if (stretch === 'on') check(await p.evaluate(() => tuner.state.done[47] !== undefined && tuner.state.done[69] === undefined), 'only the in-tune note is marked finished');
    check(!errors.length, 'no page errors ' + errors.join(' | ')); await b.close();
  };
  const measuring = async () => { // six notes from a stiffer piano, hands-free
    const seq = [24, 36, 48, 60, 72, 84], f = path.join(out, 'measure.wav');
    wav(f, join(seq.map((m, i) => Synth.strike({ midi: m, f1: T.freqET(m) * 2 ** (-20 / 1200), B: A.B[m - 21] * 1.6, seconds: 3.2, lead: i ? 0.5 : 3, noiseDb: -55, seed: m }))));
    const b = await launch(f), p = await b.newPage({ viewport: { width: 1180, height: 740 } }); await p.goto(url); await p.click('#listen'); await p.waitForTimeout(500); await p.click('#b-measure');
    await p.waitForTimeout(4500); await p.screenshot({ path: out + '/tablet-measure.png' });
    await p.waitForFunction(() => Object.keys(tuner.state.stiff).length >= 6, null, { timeout: 25000 }).catch(() => {});
    const st = await p.evaluate(() => tuner.state.stiff);
    for (const m of seq) { const r = st[m] ? st[m][0] / (A.B[m - 21] * 1.6) : NaN; check(Math.abs(r - 1) < 0.05, `stiffness of ${T.noteName(m)}: ${(r * 100).toFixed(1)}% of true`); }
    await p.click('#b-curve'); await p.screenshot({ path: out + '/tablet-curve.png' }); await b.close();
  };
  const screens = async () => {
    const b = await launch(file);
    for (const [name, w, h, dark] of [['small', 360, 640, 0], ['tablet', 1024, 640, 0], ['laptop', 1366, 768, 1], ['sideways', 740, 360, 0], ['portrait-tablet', 768, 1024, 1]]) {
      const p = await b.newPage({ viewport: { width: w, height: h }, colorScheme: dark ? 'dark' : 'light' }); const errors = []; p.on('pageerror', e => errors.push(e.message)); await p.goto(url);
      await p.click('#practice'); await p.waitForTimeout(1700); await p.screenshot({ path: `${out}/${name}.png` });
      const r = await p.evaluate(() => ({ wide: document.documentElement.scrollWidth > innerWidth, c: tuner.reading.cents }));
      check(!r.wide && Math.abs(r.c + 14) < 0.3 && !errors.length, `${name} ${w}x${h}: practice string at -14 reads ${r.c?.toFixed(2)}${r.wide ? ', TOO WIDE' : ''} ${errors}`);
      await p.evaluate(() => { const t = document.getElementById('turn'); t.value = 0; }); await p.click('#strike'); await p.waitForTimeout(1500);
      check(Math.abs(await p.evaluate(() => tuner.reading.cents)) < 0.5, `${name}: turned to 0, reads in tune`);
      for (const s of ['pick', 'pianos', 'help', 'settings', 'curve']) { await p.evaluate(s => { document.body.dataset.screen = s; }, s); if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) check(false, `${name} ${s} too wide`); }
      await p.close();
    }
    const c = await b.newContext({ viewport: { width: 390, height: 844 } }), p = await c.newPage(); await p.goto(url); // saving, deleting, reloading
    await p.click('#open-pianos'); await p.fill('#name', '<b>Upright</b>'); await p.click('#save'); await p.waitForTimeout(200); await p.reload(); await p.click('#open-pianos');
    check((await p.textContent('#list .load')).startsWith('<b>Upright</b>'), 'saved piano survives a reload, name shown as plain text'); await p.screenshot({ path: out + '/pianos.png' });
    await p.click('#list button:last-child'); await p.click('#list button:last-child'); await p.waitForTimeout(100); check((await p.textContent('#list')) === 'Nothing saved yet.', 'delete needs two taps and works');
    await b.close();
  };
  const likeTheApp = async () => { // no stretch loaded: D6 and B2 are figures read off TuneLab, A4 and E3 are textbook pitch worked out by hand
    const b = await launch(file), p = await b.newPage({ viewport: { width: 390, height: 844 } }), errors = []; p.on('pageerror', e => errors.push(e.message)); await p.goto(url);
    const hz = () => p.textContent('#i-hz'), go = async (o, n) => { await p.click('#note'); await p.click(`#octs button:nth-child(${o + 1})`); await p.click(`#names button:text-is("${n}")`); };
    await p.click('#b-settings'); await p.fill('#a4', '439'); await p.press('#a4', 'Enter'); await p.click('#settings .back');
    for (const [o, n, want] of [[6, 'D6', '1171.99 Hz'], [2, 'B2', '492.76 Hz'], [4, 'A4', '439.00 Hz'], [3, 'E3', '657.76 Hz']]) { await go(o, n); const got = await hz(); check(got === want, `${n} at A4 = 439 shows ${got}, expected ${want}`); }
    await p.screenshot({ path: out + '/phone-439.png' }); await p.click('#b-curve'); await p.screenshot({ path: out + '/phone-curve-none.png' });
    await p.selectOption('#stretch', 'on'); await p.click('#curve .back'); await go(6, 'D6'); check((await hz()) === '1175.43 Hz', 'typical stretch still available: ' + await hz());
    await p.reload(); check((await hz()) === '1175.43 Hz' && /439/.test(await p.textContent('#i-offset')), 'choice survives a reload'); check(!errors.length, 'no page errors ' + errors); await b.close();
  };
  const refused = async () => { const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 390, height: 844 } }); await p.goto(url); await p.click('#listen'); await p.waitForTimeout(500); const t = await p.textContent('#mic-note'); check(/isn’t available|No microphone/.test(t), 'no microphone: ' + t); await p.click('#practice'); await p.waitForTimeout(1200); check(await p.evaluate(() => tuner.reading.state === 'ok'), 'page still works without it'); await b.close(); };
  const flatPiano = async () => { // flatness check on four notes, then over-pull; and Lock
    const f = path.join(out, 'flat.wav'), seq = [[24, -40], [28, -44], [31, -38], [36, -42]];
    wav(f, join([...seq.map(([m, c], i) => Synth.strike({ midi: m, f1: A.f1of(m, c), B: A.B[m - 21], seconds: 2.2, lead: i ? 0.4 : 3, noiseDb: -55, seed: m })), Synth.strike({ midi: 69, f1: A.f1of(69, 6), B: A.B[48], seconds: 3, lead: 2, noiseDb: -55 })]));
    const b = await launch(f), p = await b.newPage({ viewport: { width: 390, height: 844 } }), errors = []; p.on('pageerror', e => errors.push(e.message)); await start(p, 'on'); await p.click('#listen'); await p.waitForTimeout(400);
    await p.click('#b-settings'); await p.click('#pre-start'); await p.waitForFunction(() => tuner.job?.at === 1, null, { timeout: 8000 }); await p.waitForTimeout(150); check((await p.textContent('#read strong')) === '–', 'no leftover reading while waiting for the next note'); await p.screenshot({ path: out + '/phone-flat.png' });
    await p.waitForFunction(() => Object.keys(tuner.state.pre).length >= 4, null, { timeout: 15000 }).catch(() => {});
    const pre = await p.evaluate(() => tuner.state.pre); for (const [m, c] of seq) check(Math.abs(pre[m] - c) < 0.5, `flatness of ${T.noteName(m)}: ${pre[m]?.toFixed(2)}, true ${c}`);
    await p.click('#act button:last-child'); const st = await p.evaluate(() => ({ over: tuner.state.over, m: tuner.state.midi, info: document.getElementById('i-curve').textContent }));
    check(st.over && st.m === 21 && /over-pull \+4\.\d/.test(st.info), 'over-pull on, starts at A0: ' + st.info);
    await p.click('#b-settings'); await p.click('#over'); await p.click('#settings .back'); await p.evaluate(() => document.querySelector('#note').click()); await p.click('#octs button:nth-child(5)'); await p.click('#names button:nth-child(10)'); await p.click('#b-lock');
    await p.waitForFunction(() => Math.abs(tuner.state.offset - 6) < 0.2, null, { timeout: 8000 }).catch(() => {}); const o = await p.evaluate(() => tuner.state.offset); check(Math.abs(o - 6) < 0.2, `Lock on a note 6 cents sharp gives offset ${o}`); check(!errors.length, 'no page errors ' + errors); await b.close();
  };
  await Promise.all([hearing('on'), hearing('none'), measuring(), flatPiano(), likeTheApp(), screens(), refused()]);
  server.close(); console.log(failed ? failed + ' failed' : 'all passed'); process.exit(failed ? 1 : 0);
})();
