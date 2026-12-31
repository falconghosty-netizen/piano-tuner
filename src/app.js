// The page: takes sound in, draws the strip and graph, and runs the measure / lock / over-pull steps.
{
  const T = Tuning, $ = id => document.getElementById(id), KEY = 'piano-tuner-now';
  const SEQUENCE = [24, 36, 48, 60, 72, 84], PRE = [];
  for (let m = 24; m <= 108; m++) if ([0, 4, 7].includes(m % 12)) PRE.push(m);
  const fresh = () => ({ name: '', midi: 69, a4: 440, offset: 0, auto: 'all', autoSet: true, zoom: '130', multi: 1, partials: {}, stiff: {}, bass: '8:4', mid: '4:2', treble: '4:1', done: {}, pre: {}, over: false, limit: 25, wound: 47, stretch: 'none' });
  let S = fresh();
  const known = o => { const f = fresh(); if (o && typeof o === 'object') for (const k in f) if (o[k] !== undefined && typeof o[k] === typeof f[k]) f[k] = o[k]; f.midi = Math.max(21, Math.min(108, f.midi | 0)); if (o && !o.autoSet) f.auto = 'all'; if (o && o.stretch === undefined && Object.keys(f.stiff).length) f.stretch = 'on'; return f; };
  const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };

  // ---- targets ----
  let B, curve, likely, over, engine = null, reading = { state: 'off', peaks: [] };
  const mainPartial = m => S.partials[m] || T.defaultPartial(m);
  const model = () => ({ B, curve, a4: S.a4, offset: S.offset + pull() });
  const pull = (m = S.midi) => S.over && job?.kind !== 'pre' ? over[m - 21] : 0;
  const hz = (m, k) => T.target(m, k, { B, curve, a4: S.a4, offset: S.offset + pull(m) });
  function partialsOf(m) {
    const main = mainPartial(m), extra = m < 41 ? [4, 8, 3, 6] : m < 53 ? [2, 3, 6, 4] : m < 69 ? [1, 3, 4, 2] : [2, 1];
    return S.multi > 1 ? [main, ...extra.filter(k => k !== main)].slice(0, m < 69 ? 4 : 2) : [main];
  }
  function retune() {
    if (engine) engine.select({ midi: S.midi, B, partials: partialsOf(S.midi).map(k => ({ k, hz: hz(S.midi, k) })) });
  }
  function rebuild() { // after anything that moves the targets
    const mean = {};
    for (const m in S.stiff) mean[m] = Math.exp(S.stiff[m].reduce((a, b) => a + Math.log(b), 0) / S.stiff[m].length);
    B = T.modelB(mean);
    // With no stretch, every note's own tuning partial sits exactly on textbook pitch, as in TuneLab with no tuning loaded.
    likely = T.solveCurve(B, S); // where a real piano's notes lie, whatever the targets: used to tell which key was played
    curve = S.stretch === 'on' ? likely : Float64Array.from({ length: 88 }, (_, i) => -T.ih(mainPartial(21 + i), B[i]));
    over = T.overpull(S.pre, { limit: S.limit, bassLimit: Math.min(10, S.limit), wound: S.wound });
    retune(); info(); keep();
  }
  function choose(m, byHand = true) {
    S.midi = Math.max(21, Math.min(108, m)); steady = 0; shown = null;
    if (byHand) engine?.ignore();
    if (byHand && job?.kind === 'measure') { job.midi = S.midi; job.strikes = engine ? engine.strikes : 0; job.note = ''; }
    retune(); info(); drawKeys(); keep();
  }

  // ---- sound in ----
  let ctx = null, stream = null, practice = null;
  const TAP = `registerProcessor('tap',class extends AudioWorkletProcessor{constructor(){super();this.b=new Float32Array(1024);this.n=0}
    process(i){const c=i[0][0];if(c)for(let k=0;k<c.length;k++){this.b[this.n++]=c[k];if(this.n===1024){this.port.postMessage(this.b.slice());this.n=0}}return true}})`;
  const hear = x => { if (engine && !tone) engine.push(x); };
  async function listen() {
    stopPractice();
    $('mic-note').textContent = 'Waiting for the microphone…';
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
    } catch (e) {
      try { sessionStorage.setItem('asked', '1'); } catch {}
      $('mic-note').textContent = e?.name === 'NotFoundError' ? 'No microphone was found on this device.'
        : 'The microphone isn’t available. If you just allowed it, tap Start again. In the Claude phone app it can’t be used, so open this page in Chrome or Safari.';
      return;
    }
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    await ctx.resume();
    const source = ctx.createMediaStreamSource(stream), mute = ctx.createGain();
    mute.gain.value = 0; mute.connect(ctx.destination);
    engine = new Engine(ctx.sampleRate); retune();
    try {
      const url = URL.createObjectURL(new Blob([TAP], { type: 'text/javascript' }));
      await ctx.audioWorklet.addModule(url);
      const tap = new AudioWorkletNode(ctx, 'tap'); tap.port.onmessage = e => hear(e.data);
      source.connect(tap); tap.connect(mute);
    } catch { // older browsers
      const tap = ctx.createScriptProcessor(1024, 1, 1); tap.onaudioprocess = e => hear(new Float32Array(e.inputBuffer.getChannelData(0)));
      source.connect(tap); tap.connect(mute); listen.keep = tap;
    }
    stream.getAudioTracks()[0].onended = () => { engine = null; $('start').hidden = false; $('mic-note').textContent = 'The microphone stopped. Tap Start to carry on.'; };
    $('start').hidden = true;
    awake();
  }
  async function awake() { try { await navigator.wakeLock.request('screen'); } catch {} }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && ctx) { ctx.resume(); awake(); } });

  function startPractice() {
    engine = new Engine(24000); retune();
    practice = { string: new Synth.LiveString(24000), at: performance.now() };
    engine.push(new Float32Array(9600).map(() => 1e-4 * (Math.random() - 0.5)));
    $('start').hidden = true; $('pin').hidden = false; strike();
  }
  const strike = () => practice?.string.strike(S.midi, hz(S.midi, 1), B[S.midi - 21]);
  function stopPractice() { if (!practice) return; practice = null; engine = null; reading = { state: 'off', peaks: [] }; $('pin').hidden = true; $('start').hidden = false; }
  function feedPractice(now) {
    const n = Math.min(4800, Math.floor((now - practice.at) * 24)); if (n < 240) return;
    practice.at = now; engine.push(practice.string.pull(n, +$('turn').value));
  }

  // ---- tone ----
  let tone = null;
  async function toggleTone() {
    if (tone) { tone.stop(); tone = null; flags(); return; }
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)(); await ctx.resume();
    const g = ctx.createGain(); g.gain.value = 0.15; g.connect(ctx.destination);
    tone = ctx.createOscillator(); tone.frequency.value = hz(S.midi, mainPartial(S.midi)); tone.connect(g); tone.start(); flags();
  }

  // ---- jobs: measuring stiffness, checking flatness, locking ----
  let job = null, steady = 0, shown = null, lockAt = 0, okAt = -9999;
  function startMeasure() {
    if (job) { job = null; act(); flags(); return; }
    if (!engine) return say('Tap Start listening first.');
    const next = SEQUENCE.find(m => !S.stiff[m]) ?? S.midi;
    job = { kind: 'measure', midi: next, strikes: engine.strikes, note: '' }; choose(next, false); act(); flags();
  }
  function measureStep() {
    const need = job.midi < 48 ? 2.8 : job.midi < 72 ? 1.8 : job.midi < 90 ? 1.1 : 0.65, t = engine.since();
    if (engine.strikes === job.strikes) return;
    if (!job.heard && t > 0.45) job.heard = engine.detectNote(model());
    if (t < need) return;
    const name = T.noteName(job.midi), heard = job.heard; job.strikes = engine.strikes; job.heard = null;
    if (heard && heard.midi !== job.midi && heard.score > 0.25 && heard.margin > 1.4) { job.note = `That sounded like ${T.noteName(heard.midi)}.`; return; }
    const r = engine.measureStiffness(model());
    if (!r || !r.ok) { job.note = r?.why === 'few' ? `Not enough partials in ${name}. Try again, or pick a note next to it.` : `Didn’t get a clear reading of ${name}. Check only one string is sounding, then play it again.`; return; }
    S.stiff[job.midi] = [...(S.stiff[job.midi] || []), r.B].slice(-4); S.stretch = 'on';
    const next = SEQUENCE.find(m => m > job.midi && !S.stiff[m]) ?? SEQUENCE.find(m => !S.stiff[m]);
    if (next === undefined) { job = null; rebuild(); act(); flags(); flash(`${name} kept. The stretch now fits this piano, from ${Object.keys(S.stiff).length} notes.`); return; }
    job.midi = next; job.note = `${name} kept (${r.used} partials).`; S.midi = next; rebuild(); drawKeys();
  }
  function startPre() {
    show('tune');
    if (!engine) return flash('Tap Start listening, then start the flatness check again from Settings.');
    S.pre = {}; job = { kind: 'pre', at: 0, strikes: engine.strikes, note: '' }; S.midi = PRE[0]; rebuild(); act(); flags(); drawKeys();
  }
  function preStep(r) {
    if (engine.strikes === job.strikes || r.since < 0.9) return;
    job.strikes = engine.strikes;
    if (r.cents === undefined) { job.note = 'Not clear.'; return; }
    S.pre[S.midi] = r.cents; job.note = `${T.noteName(S.midi)} is ${words(r.cents)}.`; preNext();
  }
  function preNext() {
    job.at++; job.strikes = engine.strikes;
    if (job.at < PRE.length) { choose(PRE[job.at], false); return; }
    preEnd();
  }
  function preEnd() {
    const v = Object.values(S.pre); job = null; S.over = v.length > 0; S.midi = 21; rebuild(); act(); flags(); drawKeys();
    if (!v.length) return flash('Flatness check stopped.');
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    flash(mean < -100 ? `On average ${words(mean)}. That is a lot: strings can break and one pass won’t hold. Ask a technician first.` : `On average ${words(mean)}. Targets now allow for settling. Start at A0 and go up.`);
  }
  function lockStep(r) {
    const now = performance.now();
    if (r.state !== 'ok' || r.cents === undefined || r.sigma > 1 || now - lockAt < 350) return;
    if (r.strings?.length > 1 || r.farOff || !engine.coarse || engine.coarse.score < 0.2) return; // some other note, or strings that disagree
    lockAt = now; if (Math.abs(r.cents) < 0.03) return;
    S.offset = Math.round((S.offset + r.cents) * 100) / 100; retune(); info(); keep();
  }
  function autoStep() { // move to the note being played
    if (S.auto === 'off' || job || practice) return engine.ignore();
    const d = engine.follow({ ...model(), curve: likely }), step = d ? d.midi - S.midi : 0;
    if (!step) return;
    if (S.auto === 'all' || (Math.abs(step) <= 3 && (S.auto === 'both' || (S.auto === 'up') === step > 0))) choose(d.midi, false);
  }

  // ---- words ----
  const words = c => Math.abs(c) < 0.05 ? 'right on' : `${Math.abs(c).toFixed(1)} cents ${c < 0 ? 'flat' : 'sharp'}`;
  const signed = (c, d = 1) => (c < 0 ? '−' : '+') + Math.abs(c).toFixed(d);
  const near = m => m < 36 || m > 90 ? 2 : 1; // cents that count as in tune
  const ordinal = k => k === 1 ? 'Fundamental' : k + (k === 2 ? 'nd' : k === 3 ? 'rd' : 'th') + ' partial';
  let flashed = null;
  const flash = text => { flashed = { text, until: performance.now() + 9000 }; };
  let saidNow = '';
  const say = text => { if (text !== saidNow) { saidNow = text; $('say').textContent = text; } };
  function info() {
    const k = mainPartial(S.midi), put = (id, t) => { $(id).textContent = t; };
    put('i-name', S.name || (Object.keys(S.stiff).length ? 'Unsaved piano' : S.stretch === 'on' ? 'Typical piano' : 'Not measured yet')); put('i-partial', ordinal(k)); put('i-hz', hz(S.midi, k).toFixed(2) + ' Hz');
    put('i-offset', `A4 = ${S.a4} Hz` + (S.offset ? ', offset ' + signed(S.offset, 2) + '¢' : '')); put('i-curve', (S.stretch === 'on' ? 'Stretch ' + signed(T.stretch(S.midi, k, B, curve), 2) + '¢' : 'No stretch') + (pull() ? ', over-pull ' + signed(pull()) + '¢' : ''));
    put('i-auto', { off: 'Manual note', up: 'Auto up', down: 'Auto down', both: 'Auto nearby', all: 'Auto any' }[S.auto]);
    put('note', T.noteName(S.midi));
    if (tone) tone.frequency.value = hz(S.midi, k);
  }
  function flags() {
    $('b-measure').classList.toggle('on', job?.kind === 'measure'); $('b-lock').classList.toggle('on', job?.kind === 'lock'); $('b-tone').classList.toggle('on', !!tone);
    $('b-auto').classList.toggle('on', S.auto !== 'off'); for (const id of ['b-auto', 'b-measure', 'b-lock', 'b-tone']) $(id).setAttribute('aria-pressed', $(id).classList.contains('on'));
  }
  function act() { // buttons that belong to the running job
    const a = $('act'); a.replaceChildren(); a.hidden = !job || job.kind === 'lock';
    if (a.hidden) return;
    const b = (t, f) => { const e = document.createElement('button'); e.textContent = t; e.onclick = f; a.append(e); };
    if (job.kind === 'measure') b('Stop measuring', startMeasure);
    else { b('Skip this note', () => { job.note = ''; preNext(); }); b('Stop here', preEnd); }
  }
  const lately = r => r.state !== 'quiet' && r.since > 0.6 && performance.now() - okAt < 600; // a gap this short is still the same sound
  function report(r) {
    const box = $('read'), big = box.firstElementChild, small = box.lastElementChild, name = T.noteName(S.midi);
    if ((job?.kind === 'measure' || job?.kind === 'pre') && engine?.strikes === job.strikes) r = { state: 'listening' }; // the last note may still be ringing
    const several = r.strings?.length > 1, live = (r.state === 'ok' && r.cents !== undefined) || (r.held && lately(r));
    const c = r.cents ?? r.held?.cents, tight = near(S.midi);
    let b = '–', s = '', good = false, old = false;
    if (several) { b = r.strings.length + ' strings'; s = r.strings.map(v => signed(v)).join('  '); }
    else if (c !== undefined) { good = live && Math.abs(c) <= tight; old = !live; b = good ? 'In tune' : words(c).replace(' cents', '¢'); s = (good ? words(c) + ', ' : old ? 'last heard, ' : '') + '± ' + (r.sigma ?? r.held.sigma).toFixed(1); }
    else if (r.state === 'unsure') b = 'Not sure';
    big.textContent = b; small.textContent = s; box.className = good ? 'good' : old ? 'old' : '';
    if (flashed && performance.now() < flashed.until) return say(flashed.text);
    if (tone) return say(`Playing ${hz(S.midi, mainPartial(S.midi)).toFixed(1)} Hz. Not listening while the tone is on.`);
    if (!engine) return say('');
    if (job?.kind === 'measure') return say(`${job.note} ${engine.strikes !== job.strikes ? `Listening to ${name}. Let it ring.` : `Mute all but one string, play ${name} and let it ring.`}`.trim());
    if (job?.kind === 'pre') return say(`${job.note} Play ${name} once. (${job.at + 1} of ${PRE.length})`.trim());
    if (job?.kind === 'lock') return say('Locked on: the offset follows what it hears. Tap Lock again to stop.');
    if (r.farOff) return say(`This string is about ${Math.round(Math.abs(r.farOff))} cents ${r.farOff < 0 ? 'flat' : 'sharp'}. Check you are on the right string before turning.`);
    if (several) return say('The strings of this note don’t match. Mute all but one, or watch which peak moves.');
    if (r.state === 'unsure') return say(`Too weak or unclear to read. Play ${name} again, nearer the microphone.`);
    if (live && !good) return say(c < 0 ? 'Flat. Tighten a little.' : 'Sharp. Loosen a little.');
    if (good) return say('In tune. Check the strip is standing still.');
    say(`Play ${name}.` + (S.stretch === 'on' ? '' : ' Targets are textbook pitch. Tap Measure to fit them to your piano.'));
  }

  // ---- drawing ----
  let colours = {};
  const colour = () => { const c = getComputedStyle(document.documentElement); for (const n of ['field', 'ink', 'paper', 'trace', 'soft', 'dash', 'box', 'red', 'green', 'line', 'level', 'faint']) colours[n] = c.getPropertyValue('--' + n).trim(); };
  function pen(id) {
    const c = $(id), d = devicePixelRatio || 1, w = c.clientWidth, h = c.clientHeight;
    if (!w || !h) return null;
    if (c.width !== Math.round(w * d) || c.height !== Math.round(h * d)) { c.width = Math.round(w * d); c.height = Math.round(h * d); }
    const g = c.getContext('2d'); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, w, h); return { g, w, h };
  }
  function drawStrip() {
    const p = pen('strip'); if (!p) return;
    const { g, w, h } = p, edge = 7, rows = reading.phases || [], n = Math.max(1, rows.length), rh = (h - 2 * edge) / n;
    g.fillStyle = colours.dash;
    for (let x = 0; x < w; x += w / 13) { g.fillRect(x, 0, w / 26, edge - 2); g.fillRect(x, h - edge + 2, w / 26, edge - 2); }
    if (!engine || tone) return;
    const lively = reading.since < 14 && (reading.state === 'ok' || reading.state === 'listening');
    rows.sort((a, b) => a.k - b.k).forEach((r, i) => {
      const band = engine.bands.find(b => b.k === r.k); if (!band) return;
      const now = band.phase(), f = band.f0, slow = f > 1000 ? 1000 / f : 1, gap = w / 2, bw = w / 9, y = edge + i * rh;
      if (n > 1) { g.fillStyle = colours.soft; g.font = '13px Arial'; g.fillText(r.k, 4, y + rh / 2 + 5); }
      if (!lively || now.purity < 0.35) return;
      g.globalAlpha = Math.min(1, (now.purity - 0.3) * 2); g.fillStyle = colours.trace;
      const at = ((now.turns * slow) % 1 + 1) % 1 * gap;
      for (let x = at - gap; x < w; x += gap) g.fillRect(x, y + 1, bw, rh - 2);
      g.globalAlpha = 1;
    });
  }
  let picture = null; // the graph as it last stood while the note could be read
  function drawGraph() {
    const p = pen('graph'); if (!p) return;
    const { g, w, h } = p, dual = S.zoom === 'dual', R = dual ? 130 : +S.zoom, base = h - 20, right = w - 14;
    const X = c => { // cents to pixels
      if (!dual) return right * (0.5 + c / (2 * R));
      const a = Math.abs(c), s = Math.sign(c); return right * (0.5 + s * (a <= 10 ? a / 10 * 0.125 : 0.125 + (a - 10) / (R - 10) * 0.375));
    };
    g.font = '13px Arial'; g.textAlign = 'center';
    const marks = dual ? [-100, -50, -10, 10, 50, 100] : R === 50 ? [-40, -20, -10, 10, 20, 40] : R === 130 ? [-100, -50, 50, 100] : [-200, -100, 100, 200];
    for (const c of marks) { g.fillStyle = colours.faint; g.fillRect(X(c), 0, 1, base); g.fillStyle = colours.soft; g.fillText(signed(c, 0), X(c), h - 5); }
    g.fillStyle = colours.green; g.fillRect(X(-10), 0, 1.5, base); g.fillRect(X(10), 0, 1.5, base);
    g.fillStyle = colours.red; g.fillRect(X(0) - 1, 0, 2, base); g.fillText('0', X(0), h - 5);
    g.fillStyle = colours.line; g.fillRect(0, base, w, 1);
    const s = reading.spectrum;
    if (s && engine && !tone) {
      const inv = x => { // pixels to cents
        const u = x / right - 0.5; if (!dual) return u * 2 * R;
        const a = Math.abs(u); return Math.sign(u) * (a <= 0.125 ? a / 0.125 * 10 : 10 + (a - 0.125) / 0.375 * (R - 10));
      };
      let ys = [], top = 0, prev = Dsp.binAt(s, inv(0));
      for (let x = 0; x <= right; x += 1.5) {
        const b = Dsp.binAt(s, inv(x)); let v = 0;
        if (b - prev > 1) for (let i = Math.ceil(prev); i <= b; i++) v = Math.max(v, s.P[i] || 0);
        else { const i = Math.floor(b), t = b - i; v = (s.P[i] || 0) * (1 - t) + (s.P[i + 1] || 0) * t; }
        prev = b; v = Math.sqrt(v); ys.push(v); if (v > top) top = v;
      }
      // The tallest peak always fills the graph, however soft the note has become, so it stays put while the note rings.
      // Once the note has gone, its last picture stays in grey, like the last number, until something else is played.
      const key = [S.midi, reading.strikes, S.zoom, S.offset, w].join(), ringing = reading.state === 'ok', brief = !ringing && lately(reading);
      const old = !ringing && picture?.key === key;
      if (ringing) picture = { key, ys, top }; else if (old) ({ ys, top } = picture);
      const scale = Math.max(top, 3e-5);
      g.strokeStyle = old && !brief ? colours.line : colours.trace; g.lineWidth = 2; g.lineJoin = 'round'; g.beginPath();
      ys.forEach((v, i) => g.lineTo(i * 1.5, base - v / scale * (base - 22)));
      g.stroke();
      const marksAt = reading.strings?.length > 1 ? reading.strings : [];
      g.fillStyle = colours.ink; let lastX = -99;
      for (const c of marksAt) { const x = X(c); if (x - lastX > 30) g.fillText(signed(c), x, 14); lastX = x; }
    }
    const db = 20 * Math.log10((reading.level || 0) + 1e-9), lv = Math.max(0, Math.min(1, (db + 70) / 65));
    g.fillStyle = colours.level; g.fillRect(w - 11, base - lv * base, 11, lv * base);
  }
  const shape = () => S.stretch === 'on' ? curve : new Float64Array(88);
  const WHITES = []; for (let m = 21; m <= 108; m++) if (!T.isBlack(m)) WHITES.push(m);
  function drawKeys() {
    const p = pen('keys'); if (!p) return;
    const { g, w, h } = p, kw = w / 52, fill = (m, plain) => m === S.midi ? colours.dash : S.done[m] !== undefined ? colours.green : plain;
    WHITES.forEach((m, i) => { g.fillStyle = fill(m, '#fff'); g.fillRect(i * kw, 0, kw - 0.7, h); });
    WHITES.forEach((m, i) => { if (m < 108 && T.isBlack(m + 1)) { g.fillStyle = '#000'; g.fillRect((i + 0.66) * kw, 0, kw * 0.7, h * 0.6); const c = fill(m + 1, null); if (c) { g.fillStyle = c; g.fillRect((i + 0.66) * kw + 0.5, 0, kw * 0.7 - 1, h * 0.6 - 1); } } });
    $('keys').setAttribute('aria-label', `Map of finished notes: ${Object.keys(S.done).length} of 88 done`);
  }
  $('keys').onclick = e => {
    const r = $('keys').getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 52, i = Math.min(51, Math.floor(x)), up = (e.clientY - r.top) / r.height < 0.6, f = x - i;
    let m = WHITES[i]; if (up && f > 0.66 && m < 108 && T.isBlack(m + 1)) m++; else if (up && f < 0.36 && m > 21 && T.isBlack(m - 1)) m--;
    choose(m);
  };
  function drawPlot() {
    const curve = shape();
    const p = pen('plot'); if (!p) return;
    const { g, w, h } = p, lo = Math.min(-10, Math.floor(Math.min(...curve) / 10) * 10), hi = Math.max(20, Math.ceil(Math.max(...curve) / 10) * 10);
    const Y = c => 12 + (hi - c) / (hi - lo) * (h - 40), X = i => 40 + i / 87 * (w - 52);
    g.font = '13px Arial'; g.textAlign = 'right';
    for (let c = lo; c <= hi; c += 10) { g.fillStyle = c ? colours.faint : colours.line; g.fillRect(40, Y(c), w - 52, 1); g.fillStyle = colours.soft; g.fillText(c ? signed(c, 0) : '0', 34, Y(c) + 5); }
    g.textAlign = 'center'; for (let m = 24; m <= 108; m += 12) g.fillText(T.noteName(m), Math.min(w - 12, X(m - 21)), h - 6);
    g.strokeStyle = colours.trace; g.lineWidth = 2; g.beginPath(); curve.forEach((c, i) => g.lineTo(X(i), Y(c))); g.stroke();
    g.fillStyle = colours.dash; for (const m in S.stiff) { g.beginPath(); g.arc(X(m - 21), Y(curve[m - 21]), 5, 0, 7); g.fill(); }
  }

  // ---- main loop ----
  let readAt = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    if (practice) feedPractice(now);
    if (document.body.dataset.screen !== 'tune') return;
    if (now - readAt > 70) {
      readAt = now;
      if (engine && !tone) {
        const r = reading = engine.read(130, model()); if (r.state === 'ok') okAt = now;
        if (job?.kind === 'measure') measureStep(); else if (job?.kind === 'pre') preStep(r); else if (job?.kind === 'lock') lockStep(r);
        autoStep();
        const one = r.state === 'ok' && r.cents !== undefined && r.strings?.length === 1 && !r.farOff && !job && !practice; // mark finished notes
        if (one && Math.abs(r.cents) <= near(S.midi) && r.sigma < 1) { if (!steady) steady = now; else if (now - steady > 900 && S.done[S.midi] === undefined) { S.done[S.midi] = Math.round(r.cents * 100) / 100; drawKeys(); keep(); } }
        else { steady = 0; if (one && r.sigma < 1 && r.since > 0.9 && Math.abs(r.cents) > 3 && S.done[S.midi] !== undefined) { delete S.done[S.midi]; drawKeys(); keep(); } }
      }
      report(reading); drawGraph();
    }
    drawStrip();
  }

  // ---- other screens ----
  function show(name) {
    document.body.dataset.screen = name; scrollTo(0, 0);
    if (name === 'curve') curveScreen(); if (name === 'settings') settingsScreen(); if (name === 'pianos') pianosScreen(); if (name === 'pick') pickScreen(); if (name === 'tune') { info(); drawKeys(); }
  }
  let octave = 4;
  function pickScreen() {
    octave = Math.floor(S.midi / 12) - 1; const draw = () => {
      $('octs').replaceChildren(...[...Array(9).keys()].map(o => { const b = document.createElement('button'); b.textContent = o; b.className = o === octave ? 'on' : ''; b.onclick = () => { octave = o; draw(); }; return b; }));
      $('names').replaceChildren(...[...Array(12).keys()].map(n => (octave + 1) * 12 + n).filter(m => m >= 21 && m <= 108).map(m => { const b = document.createElement('button'); b.textContent = T.noteName(m); b.className = (T.isBlack(m) ? 'black' : '') + (m === S.midi ? ' on' : ''); b.onclick = () => { choose(m); show('tune'); }; return b; }));
    }; draw();
  }
  const KIND = { 12: 'octave', 19: 'twelfth', 24: 'double octave' };
  for (const [id, list] of [['bass', ['10:5', '8:4', '6:3', '4:2', '6:2']], ['mid', ['6:3', '4:2', '2:1', '3:1']], ['treble', ['4:2', '2:1', '3:1', '4:1', '8:2']]]) {
    $(id).append(...list.map(v => new Option(`${v} ${KIND[T.INTERVALS[v]]}`, v))); $(id).onchange = e => { S[id] = e.target.value; rebuild(); curveScreen(); };
  }
  $('stretch').onchange = e => { S.stretch = e.target.value; rebuild(); curveScreen(); };
  function curveScreen() {
    const n = Object.keys(S.stiff).length;
    $('stretch').options[1].text = n ? 'Fitted to this piano' : 'Typical piano'; $('stretch').value = S.stretch;
    $('curve-say').textContent = S.stretch !== 'on' ? 'Every note is aimed at textbook pitch. Most pianos sound better with some stretch: tap Measure on the main screen, or choose Typical piano here.'
      : (n ? `Fitted to ${n} measured ${n === 1 ? 'note' : 'notes'}${n < 4 ? '. Measure at least 4 for a good fit' : ''}. ` : 'This is a typical piano, not yours. Tap Measure on the main screen to fit it. ') + `Lowest note ${signed(curve[0])} cents, highest ${signed(curve[87])}.`;
    $('shape-fields').hidden = S.stretch !== 'on';
    for (const id of ['bass', 'mid', 'treble']) $(id).value = S[id];
    const list = Object.keys(S.stiff).map(m => { const b = document.createElement('button'); b.textContent = `${T.noteName(+m)}  ×`; b.setAttribute('aria-label', `Remove ${T.noteName(+m)}`); b.onclick = () => { delete S.stiff[m]; rebuild(); curveScreen(); }; return b; });
    $('measured').replaceChildren(...(list.length ? list : ['None yet.'])); drawPlot();
  }
  function settingsScreen() {
    for (const k of ['a4', 'auto', 'zoom', 'multi', 'limit', 'wound']) $(k).value = S[k];
    $('part-label').textContent = `${T.noteName(S.midi)} is tuned by: ${ordinal(mainPartial(S.midi)).toLowerCase()}`;
    $('offset-label').textContent = `Offset from Lock: ${signed(S.offset, 2)} cents`;
    const n = Object.keys(S.pre).length; $('over').hidden = !n; $('over').textContent = S.over ? 'Turn over-pull off' : 'Turn over-pull on';
    $('over-say').textContent = n ? `${n} notes checked, average ${words(Object.values(S.pre).reduce((a, b) => a + b, 0) / n)}. Over-pull is ${S.over ? 'on' : 'off'}.` : '';
  }
  for (let m = 36; m <= 56; m++) $('wound').append(new Option(T.noteName(m), m));
  const number = (id, lo, hi) => { $(id).onchange = e => { const v = parseFloat(e.target.value); if (v >= lo && v <= hi) { S[id] = v; rebuild(); } settingsScreen(); }; };
  number('a4', 400, 470); number('limit', 0, 40); number('wound', 36, 56);
  const setAuto = v => { S.auto = v; info(); flags(); keep(); };
  $('auto').onchange = e => setAuto(e.target.value); $('b-auto').onclick = () => setAuto(S.auto === 'off' ? 'all' : 'off');
  $('zoom').onchange = e => { S.zoom = e.target.value; keep(); };
  $('multi').onchange = e => { S.multi = +e.target.value; retune(); keep(); };
  const part = d => { const k = Math.max(1, Math.min(12, mainPartial(S.midi) + d)); if (hz(S.midi, k) < 9000) S.partials[S.midi] = k; rebuild(); settingsScreen(); };
  $('part-less').onclick = () => part(-1); $('part-more').onclick = () => part(1);
  $('offset-zero').onclick = () => { S.offset = 0; rebuild(); settingsScreen(); };
  $('over').onclick = () => { S.over = !S.over; rebuild(); settingsScreen(); };
  $('pre-start').onclick = startPre;
  twice($('clear'), 'Tap again to clear', () => { S.done = {}; keep(); });
  function twice(b, ask, go) { // a second tap confirms
    const label = b.textContent; let armed = 0;
    b.onclick = () => { if (armed) { clearTimeout(armed); armed = 0; b.textContent = label; go(); } else { b.textContent = ask; armed = setTimeout(() => { armed = 0; b.textContent = label; }, 4000); } };
  }

  // Saved pianos: in the account when signed in, otherwise in this browser.
  let shelf = null, saved = {}, mine = '';
  const LOCAL = 'piano-tuner-saved', local = () => { try { return JSON.parse(localStorage.getItem(LOCAL)) || {}; } catch { return {}; } };
  saved = local();
  (async () => {
    try {
      if (!window.claude?.use) return;
      const [db, user] = await Promise.all([claude.use('db'), claude.use('user')]); const id = user && await user.id(); if (!db || !id) return;
      shelf = db.collection('data/users/' + id);
      shelf.onSnapshot(s => { saved = { ...local() }; s.docs.forEach(d => { saved[d.id] = d.data(); }); if (document.body.dataset.screen === 'pianos') pianosScreen(); }, () => { shelf = null; });
    } catch { shelf = null; }
  })();
  async function savePiano() {
    const name = $('name').value.trim(); if (!name) { $('save-say').textContent = 'Give the piano a name first.'; $('name').focus(); return; }
    S.name = name; keep(); info();
    const id = Object.keys(saved).find(k => saved[k].name === name) || 'p' + Date.now().toString(36), doc = { ...JSON.parse(JSON.stringify(S)), saved: new Date().toLocaleDateString() };
    try { if (!shelf) throw 0; await shelf.doc(id).set(doc); $('save-say').textContent = `Saved ${name} to your account.`; }
    catch { try { const all = local(); all[id] = doc; localStorage.setItem(LOCAL, JSON.stringify(all)); saved = { ...saved, ...all }; $('save-say').textContent = `Saved ${name} in this browser only.`; } catch { $('save-say').textContent = 'Couldn’t save here.'; } }
    if (!shelf) saved[id] = doc; pianosScreen();
  }
  function pianosScreen() {
    if (document.activeElement !== $('name')) $('name').value = S.name;
    const items = Object.entries(saved).sort((a, b) => String(a[1].name).localeCompare(String(b[1].name))).map(([id, d]) => {
      const li = document.createElement('li'), a = document.createElement('button'), x = document.createElement('button'), sub = document.createElement('small');
      a.className = 'load'; a.textContent = d.name; sub.textContent = `${Object.keys(d.stiff || {}).length} notes measured, ${Object.keys(d.done || {}).length} of 88 done, saved ${d.saved}`; a.append(sub);
      a.onclick = () => { S = known(d); S.name = String(d.name); rebuild(); flags(); show('tune'); flash(`Loaded ${S.name}.`); };
      x.textContent = 'Delete'; twice(x, 'Tap again', async () => { try { if (shelf) await shelf.doc(id).delete(); } catch {} const all = local(); delete all[id]; try { localStorage.setItem(LOCAL, JSON.stringify(all)); } catch {} delete saved[id]; pianosScreen(); });
      li.append(a, x); return li;
    });
    $('list').replaceChildren(...(items.length ? items : ['Nothing saved yet.']));
  }
  $('save').onclick = savePiano; $('name').onkeydown = e => { if (e.key === 'Enter') savePiano(); };
  twice($('fresh'), 'Tap again to clear this one', () => { const { auto, zoom, multi } = S; S = { ...fresh(), auto, zoom, multi }; $('name').value = ''; rebuild(); show('tune'); flash('New piano. Tap Measure to fit the stretch to it.'); });

  // ---- buttons and keys ----
  $('listen').onclick = listen; $('practice').onclick = startPractice; $('strike').onclick = strike; $('end-practice').onclick = stopPractice;
  $('prev').onclick = () => choose(S.midi - 1); $('next').onclick = () => choose(S.midi + 1); $('note').onclick = () => show('pick');
  $('open-pianos').onclick = () => show('pianos'); $('open-help').onclick = () => show('help'); $('b-curve').onclick = () => show('curve'); $('b-settings').onclick = () => show('settings');
  $('b-measure').onclick = startMeasure; $('b-tone').onclick = toggleTone;
  $('b-lock').onclick = () => { if (!engine) return flash('Tap Start listening first.'); job = job?.kind === 'lock' ? null : { kind: 'lock' }; act(); flags(); };
  document.querySelectorAll('.back').forEach(b => { b.onclick = () => show('tune'); });
  addEventListener('keydown', e => {
    if (/INPUT|SELECT/.test(e.target.tagName)) return;
    if (e.key === 'Escape') return show('tune');
    if (document.body.dataset.screen !== 'tune') return;
    const d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: 12, ArrowDown: -12 }[e.key]; if (d) { e.preventDefault(); choose(S.midi + d); }
  });
  new MutationObserver(() => { colour(); drawKeys(); }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  matchMedia('(prefers-color-scheme:dark)').addEventListener('change', () => { colour(); drawKeys(); });
  addEventListener('resize', () => { drawKeys(); if (document.body.dataset.screen === 'curve') drawPlot(); });

  // ---- start ----
  try { S = known(JSON.parse(localStorage.getItem(KEY))); } catch {}
  const hot = window.claude?.hot; hot?.snapshot?.(() => S); if (hot?.data?.midi) S = known(hot.data);
  try { if (sessionStorage.getItem('asked')) { sessionStorage.removeItem('asked'); $('mic-note').textContent = 'If you allowed the microphone, tap Start listening.'; } } catch {}
  colour(); rebuild(); flags(); drawKeys(); requestAnimationFrame(frame);
  window.tuner = { get state() { return S; }, get reading() { return reading; }, get job() { return job; }, get engine() { return engine; } };
}
