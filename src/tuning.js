// Tuning maths: string stiffness, the stretch curve, and over-pull. No audio, no page code.
(function (root) {
  const LOW = 21, HIGH = 108, COUNT = 88, A4 = 48; // MIDI A0..C8; A4 is index 48
  const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const noteName = m => NAMES[m % 12] + (Math.floor(m / 12) - 1);
  const isBlack = m => [1, 3, 6, 8, 10].includes(m % 12);
  const cents = (f, ref) => 1200 * Math.log2(f / ref);
  const freqET = (m, a4 = 440) => a4 * Math.pow(2, (m - 69) / 12);

  // Cents that partial k sits above k times the fundamental, for a string of stiffness B:
  // f(k) = k * F * sqrt(1 + B k^2)
  const ih = (k, B) => 600 * Math.log2((1 + B * k * k) / (1 + B));

  // Typical stiffness across a piano: falls through the wound bass strings, then climbs to the top.
  // Shape and constants from Rigaud, David & Daudet, JASA 2013.
  const defaultB = m => Math.exp(-0.0847 * m - 5.82) + Math.exp(0.0926 * m - 13.64);

  // Whole-keyboard stiffness from a few measured notes: {midi: B}. How far the piano departs from the
  // typical one is carried smoothly between the measured notes.
  function modelB(measured = {}) {
    const pts = Object.keys(measured).map(Number).sort((a, b) => a - b)
      .map(m => [m, Math.log(measured[m] / defaultB(m))]);
    const out = new Float64Array(COUNT);
    for (let i = 0; i < COUNT; i++) {
      const m = LOW + i;
      let r = 0;
      if (pts.length) {
        const hi = pts.findIndex(p => p[0] >= m);
        if (hi === 0) r = pts[0][1];
        else if (hi < 0) r = pts[pts.length - 1][1];
        else {
          const [a, b] = [pts[hi - 1], pts[hi]];
          r = a[1] + (b[1] - a[1]) * (m - a[0]) / (b[0] - a[0]);
        }
      }
      out[i] = defaultB(m) * Math.exp(r);
    }
    return out;
  }

  // "8:4" means the lower note's 8th partial against the upper note's 4th.
  const INTERVALS = {
    '10:5': 12, '8:4': 12, '6:3': 12, '4:2': 12, '2:1': 12, // octaves
    '3:1': 19, '6:2': 19, // twelfths
    '4:1': 24, '8:2': 24  // double octaves
  };
  const parse = s => { const [p, q] = s.split(':').map(Number); return { p, q, d: INTERVALS[s] }; };

  // How wide of beatless an interval is, in cents, with lower note index i.
  function width(i, name, B, s) {
    const { p, q, d } = parse(name), u = i + d;
    if (u >= COUNT) return null;
    return (s[u] + ih(q, B[u]) + 100 * d - 1200 * Math.log2(p / q)) - (s[i] + ih(p, B[i]));
  }

  // The stretch curve: cents away from textbook pitch for each note's fundamental, A4 = 0.
  // Least squares over all 88 notes: the bass interval is beatless at the bottom, the middle one around
  // A3-A4, the treble one at the top, blending in between, with a light smoothness term.
  function solveCurve(B, { bass = '8:4', mid = '4:2', treble = '4:1' } = {}) {
    const n = COUNT, M = Array.from({ length: n }, () => new Float64Array(n)), y = new Float64Array(n);
    const row = (terms, rhs, w) => {
      for (const [a, ca] of terms) {
        y[a] += w * ca * rhs;
        for (const [b, cb] of terms) M[a][b] += w * ca * cb;
      }
    };
    const midLow = 36; // A3
    const add = (name, weight) => {
      const { p, q, d } = parse(name);
      for (let i = 0; i + d < n; i++) {
        const w = weight(i, i + d);
        if (w > 0) row([[i + d, 1], [i, -1]], ih(p, B[i]) - ih(q, B[i + d]) - 100 * d + 1200 * Math.log2(p / q), w);
      }
    };
    add(bass, i => Math.max(0, 1 - i / midLow) ** 2);
    add(mid, i => (i <= midLow ? i / midLow : Math.max(0, 1 - (i - midLow) / 36)) ** 2);
    add(treble, (i, u) => Math.max(0, (u - A4) / (n - 1 - A4)) ** 2);
    for (let i = 0; i + 3 < n; i++) row([[i, -1], [i + 1, 3], [i + 2, -3], [i + 3, 1]], 0, 20);
    row([[A4, 1]], 0, 1);
    // Gaussian elimination; the matrix is symmetric positive definite, so no pivoting is needed.
    for (let c = 0; c < n; c++) for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      if (!f) continue;
      for (let k = c; k < n; k++) M[r][k] -= f * M[c][k];
      y[r] -= f * y[c];
    }
    const s = new Float64Array(n);
    for (let r = n - 1; r >= 0; r--) {
      let v = y[r];
      for (let k = r + 1; k < n; k++) v -= M[r][k] * s[k];
      s[r] = v / M[r][r];
    }
    return s;
  }

  // Which partial to listen to: low notes by a high partial (the fundamental is too weak and slow), high by the first.
  // Same change-over points as TuneLab (E2/F2, E3/F3, G#4/A4), so the two show the same frequencies.
  const defaultPartial = m => m < 41 ? 6 : m < 53 ? 4 : m < 69 ? 2 : 1;

  // Stretch offset, in cents, of partial k of a note; and its target frequency.
  const stretch = (m, k, B, curve) => curve[m - LOW] + ih(k, B[m - LOW]);
  const target = (m, k, { B, curve, a4 = 440, offset = 0 }) =>
    k * freqET(m, a4) * Math.pow(2, (stretch(m, k, B, curve) + offset) / 1200);

  // Fit F and B to measured partials [{k, f}]. (f/k)^2 is a straight line in k^2, so it is a weighted line fit;
  // partials that sit off the line (a neighbouring string, a soundboard resonance) are dropped one at a time.
  function fitInharmonicity(peaks) {
    let use = peaks.slice();
    for (;;) {
      if (use.length < 2) return null;
      let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
      for (const { k, f } of use) {
        const w = k * k, x = k * k, v = (f / k) ** 2;
        sw += w; sx += w * x; sy += w * v; sxx += w * x * x; sxy += w * x * v;
      }
      const slope = (sw * sxy - sx * sy) / (sw * sxx - sx * sx), icept = (sy - slope * sx) / sw;
      const B = slope / icept, F = Math.sqrt(icept);
      const res = use.map(({ k, f }) => cents(f, k * F * Math.sqrt(Math.max(1e-9, 1 + B * k * k))));
      const rms = Math.sqrt(res.reduce((a, r) => a + r * r, 0) / use.length);
      let worst = 0;
      res.forEach((r, i) => { if (Math.abs(r) > Math.abs(res[worst])) worst = i; });
      if (use.length > 3 && Math.abs(res[worst]) > 1.5 && use.length > peaks.length * 0.6) { use.splice(worst, 1); continue; }
      return { f1: F * Math.sqrt(Math.max(1e-9, 1 + B)), B, rms, used: use.length };
    }
  }
  // Is a measured stiffness believable for this note?
  const plausibleB = (m, B) => B > 0 && B > defaultB(m) / 6 && B < defaultB(m) * 6;

  // Over-pull: how far past the target to aim so the note settles onto it, as the rest of the piano is pulled up.
  // pre = {midi: cents from target now}. Shares are the trade's rules of thumb: about 10% on wound bass strings, a
  // quarter in the middle, a third at the top. Never past the safety limits.
  function overpull(pre, { limit = 25, bassLimit = 10, wound = 47 } = {}) {
    const keys = Object.keys(pre).map(Number).sort((a, b) => a - b), out = new Float64Array(COUNT);
    if (!keys.length) return out;
    const at = m => {
      if (m <= keys[0]) return pre[keys[0]];
      for (let i = 1; i < keys.length; i++) if (m <= keys[i]) {
        const a = keys[i - 1], b = keys[i];
        return pre[a] + (pre[b] - pre[a]) * (m - a) / (b - a);
      }
      return pre[keys[keys.length - 1]];
    };
    for (let i = 0; i < COUNT; i++) {
      const m = LOW + i;
      let sum = 0, w = 0; // mostly the notes still to be tuned after this one
      for (let j = 0; j <= 12; j++) if (m + j <= HIGH) { const g = 1 - j / 14; sum += g * at(m + j); w += g; }
      const share = m <= wound ? 0.10 : 0.22 + 0.11 * (m - wound) / (HIGH - wound);
      const cap = m <= wound ? Math.min(bassLimit, limit) : limit;
      out[i] = Math.max(-cap, Math.min(cap, -share * sum / w));
    }
    return out;
  }

  const api = { LOW, HIGH, COUNT, INTERVALS, noteName, isBlack, cents, freqET, ih, defaultB, modelB, width, solveCurve,
    defaultPartial, stretch, target, fitInharmonicity, plausibleB, overpull };
  root.Tuning = api;
  if (typeof module !== 'undefined') module.exports = api;
})(globalThis);
