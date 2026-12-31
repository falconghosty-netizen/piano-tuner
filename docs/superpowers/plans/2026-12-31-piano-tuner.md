# Piano Tuner Implementation Plan

> **For agentic workers:** executed inline in this session (superpowers:executing-plans); user said "Build the web app".

**Goal:** a private web page that tunes a piano the way TuneLab does, with its accuracy measured and reported.

**Architecture:** pure signal and tuning maths in plain scripts that run in both Node and the browser; an `Engine` turns a
stream of samples into readings; `app.js` only draws and handles input. Raw audio is mixed down around each watched
partial (heterodyne + FIR decimation); the strip shows that signal's phase, the graph its zoomed spectrum.

**Tech stack:** plain JS/CSS/HTML, Web Audio, Canvas 2D, `node --test`, Playwright. No runtime libraries.

**Spec:** docs/superpowers/specs/2026-12-31-piano-tuner-design.md

## Global constraints
- A4 = 440 Hz default. Notes A0-C8 = MIDI 21-108. Safety limit 25 cents default.
- No TuneLab name or artwork in the page. Flat design, no gradients.
- No alert/confirm/download. Mic: echoCancellation, noiseSuppression, autoGainControl all false.

## Review focus
1. Room noise / silence: shows "not sure", never a confident number. (Task 2)
2. Weak or missing bass fundamental (phone mic): bass notes still read and identified. (Task 2, 3)
3. Note far off pitch, so a neighbouring partial sits near the target: warn, don't read it as in tune. (Task 3)
4. A bad inharmonicity measurement (noise, wrong note played): rejected, curve not wrecked. (Task 1)
5. Mic refused / page inside the mobile app: plain message, page still usable. (Task 4)

## Tasks
### 1. `src/tuning.js` -> global `Tuning`
`freqET(m,a4)`, `ih(k,B)` cents, `defaultB(m)`, `modelB(measured)->Float64Array(88)`,
`solveCurve(B,{bass,mid,treble})->Float64Array(88)` cents of fundamental, `target(m,k,{B,curve,a4,offset})` Hz,
`fitInharmonicity(peaks)->{f1,B,rms,used}|null`, `overpull(pre,{limit,bassLimit,wound})->Float64Array(88)`.
Tests: chosen intervals beatless at the ends (<0.3 cent); A4 = 0; curve rises smoothly; fit recovers B within 3%; an
outlier partial is ignored; overpull never beyond the limit.
### 2. `src/dsp.js` -> global `Dsp`; `src/engine.js` -> `Engine`
`fft`, `Band(fs,f0)` with `push`, `spectrum`, `phase`; `Engine.push(samples)`, `Engine.read()` ->
`{state,cents,sigma,peaks,level,spectrum,phases,held}`. Tests: all 88 synthetic notes, detuned -30..+30, three seeds;
three-string unison peaks; noise only -> not sure; tracks a string being turned.
### 3. Note detection and inharmonicity capture in `Engine`
`detectNote(buf)` -> `{midi,score}|null`; `measureIH(buf,midi)`. Tests: 88 synthetic notes at -60..+40 cents, 30 real
recordings, high-passed bass.
### 4. `index.html`, `style.css`, `src/app.js`
Screens: tuning, curve, pianos, settings. Playwright run with a fake microphone; screenshots at phone, tablet, laptop.
### 5. Publish privately, declare microphone/db/user/ui, final report.
