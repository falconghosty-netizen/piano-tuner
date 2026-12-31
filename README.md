# Piano tuner

A piano tuner that runs in a web browser and listens through the microphone. Plain JavaScript, no libraries, nothing to
build. Sound is processed on your device and never recorded or sent anywhere.

<img src="docs/screenshot.png" width="300" alt="The tuning screen: A4 is 7.4 cents flat, shown as a number, a moving strip and a peak left of the red line">

## What it does

- Shows how far off a note is in cents, with a moving strip for the last fine touch and a graph of the pitch.
- Moves to whichever note you play (Auto), or stays on the one you choose.
- Measures the stiffness of your piano's strings and works out a stretch curve to suit it.
- Shows the strings of one note as separate peaks when they don't match.
- Aims slightly sharp on a very flat piano, to allow for it settling, with a safety limit.
- Also: pitch lock, reference tone, saved pianos, a map of finished notes, and a dark mode.

## Run it

Browsers only allow the microphone on `https://` pages or on `localhost`, so opening the file directly won't work.

```bash
npm start
```

Then open <http://localhost:8000>. This needs Python 3; any other static file server works too.

To put it online, turn on GitHub Pages: **Settings > Pages > Deploy from a branch > main, / (root)**.

## Before you turn a pin

- Check the lever is on the pin of the string you are hearing. Turning the wrong one is how strings break.
- Move in very small amounts.
- If the piano is more than about 100 cents flat, or the strings are rusty, ask a technician first.

## How accurate is it?

| Test | Result |
| --- | --- |
| Generated notes, all 88 keys, quiet and noisy | typically within 0.003 cents, worst 0.025 |
| Naming the key from recordings of a grand piano | 30 of 30 |
| Knocks mistaken for a note | 0 of 70 |

Those are generated notes and recordings. **It has not yet been checked on a live piano against a professional tuning
device**, so compare a few notes with one you trust first. Known limits:

- With Auto on, a string more than about half a semitone out is taken for the next key. Turn Auto off and pick the note.
- A steady voice nearby can move the note.
- If you hold one key down and play a higher one, it may stay on the first.
- The over-pull amounts for very flat pianos are rules of thumb.

The recordings are not in this repository, so the tests here cover the generated notes only.

## Tests

Needs Node 22 or later.

```bash
npm test
```

There is also a test that runs the page in Chromium with a sound file as its microphone:

```bash
npm install
npx playwright install chromium
npm run test:browser
```

## The files

| File | What's in it |
| --- | --- |
| `src/tuning.js` | Pitches, string stiffness, the stretch curve and over-pull |
| `src/dsp.js` | FFT, the rolling sound buffer, and zooming in on one partial |
| `src/engine.js` | Turns sound into readings: pitch, separate strings, which key was played |
| `src/synth.js` | Generated piano strings, for the practice string and the tests |
| `src/app.js` | The page itself |

The layout is modelled on TuneLab. This project is not connected with TuneLab or its makers.
