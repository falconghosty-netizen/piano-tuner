# Piano tuner web app: design (approved 2026-12-31)

## Intent
A piano tuner that works the way TuneLab does, for tuning a real piano. "Accurate" is the whole point:
it must be measured, and it must say "not sure" when it cannot tell.

## Approaches
- **Web app (picked by the user):** one private page, any phone/tablet/laptop browser. Needs internet to load; mic
  unavailable inside the Claude mobile app; very old tablets may struggle.
- Android app: more mic control, offline; Android only, hard to test here. Not picked.

## What it does
- Tuning screen laid out like TuneLab: moving-block strip, big note name, spectrum graph with red target line and green
  +/-10 cent lines, mic level bar, target Hz, partial, offset. Added: plain "4.2 cents flat" readout, "not sure" state.
- Measure: 5-6 notes, inharmonicity per string, adjustable stretch curve (bass / middle / treble intervals).
- Several strings at once show as separate peaks.
- Hands-free note switching (up, down, both, all).
- Over-pull for very flat pianos: pre-measure, then aim slightly sharp, with a safety limit (25 cents default).
- Pitch lock, reference tone, saved pianos, dark mode, map of finished notes, multi-partial strip (up to 4).

## Not doing
Exam scoring, historical temperaments, Dropbox. No TuneLab artwork or name: own icons, own name.

## Constraints
- Published as a private claude.ai page: microphone capability declared; no downloads, no alert/confirm.
- Mic opened with echo cancellation, noise suppression and auto gain off.
- Reference A4 = 440 Hz by default, adjustable.

## Success
- Automated test of all 88 notes against generated tones (stiff-string partials, decay, noise, detuned unisons) with the
  error per note reported. Aim: within 1 cent across the middle of the keyboard.
- Browser run with a fake microphone fed by those tones.
- Real-piano check is the user's: compare a few notes with TuneLab's free trial.

## Look (user, 2026-12-31)
"Simple design, just like the app, nothing fancy." Flat grey screen, white strip with blue dashes, plain note box, white
graph with black trace, red centre line, green +/-10 lines, five square buttons. No gradients, shadows or animation
beyond the strip itself. Dark mode is the same layout on near-black.
