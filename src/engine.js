// Turns microphone samples into readings: pitch of the current note, separate strings, which note was played, stiffness.
(function (root) {
  const node = typeof module !== 'undefined';
  const T = node ? require('./tuning.js') : root.Tuning, D = node ? require('./dsp.js') : root.Dsp;
  const lerp = (m, lo, hi) => lo + (hi - lo) * Math.max(0, Math.min(1, (m - 21) / 87));
  const longest = m => m < 48 ? 2.2 : m < 72 ? 1.6 : lerp(m, 4.2, 0.5);

  class Engine {
    constructor(fs) {
      this.fs = fs; this.ring = new D.Ring(fs * 6);
      this.onset = -1; this.block = Math.round(fs * 0.01); this.acc = 0; this.count = 0;
      this.fast = 0; this.slow = 1e-9; this.level = 0; this.strikes = 0; this.quietest = 1e-9;
      this.hit = -1; this.hits = 0; this.x1 = 0; this.x2 = 0; this.edge = 0; this.edgeSlow = 1e-9; this.edgeQuiet = 1e-9;
      this.bands = []; this.recent = []; this.stopped = false; this.hush = 0; this.held = null; this.good = null; this.loudest = 0;
    }
    // midi: selected note. partials: [{k, hz}], the first is the one read out. detune(cents): coarse pitch helper.
    select({ midi, partials, B }) {
      const same = this.midi === midi, was = this.bands[0];
      const moved = same && was && was.k === partials[0].k ? 1200 * Math.log2(was.f0 / partials[0].hz) : null;
      this.midi = midi; this.B = B;
      this.bands = partials.map(p => {
        const old = this.bands.find(b => Math.abs(b.f0 - p.hz) < 1e-6);
        if (old) { old.k = p.k; return old; }
        const b = new D.Band(this.fs, p.hz, this.ring); b.k = p.k; return b;
      });
      if (!same) this.coarse = null;
      if (moved === null) { this.held = null; this.loudest = 0; this.good = null; this.stopped = false; }
      else { // same string, new target: what was heard still stands, measured from the new place
        if (this.held) this.held = { ...this.held, cents: this.held.cents + moved };
        if (this.good !== null) this.good += moved;
        if (this.coarse && moved) this.coarse = { ...this.coarse, cents: this.coarse.cents + moved };
      }
    }
    push(x) {
      this.ring.push(x);
      for (let i = 0; i < x.length; i++) {
        this.acc += x[i] * x[i];
        const d = x[i] - 2 * this.x1 + this.x2; this.x2 = this.x1; this.x1 = x[i]; this.edge += d * d; // brings out the highs
        if (++this.count === this.block) {
          const e = this.acc / this.block, h = this.edge / this.block; this.acc = 0; this.edge = 0; this.count = 0;
          this.level = Math.max(e, this.level * 0.93);
          if (this.ring.total < 0.25 * this.fs) { this.slow = Math.max(this.slow, e); this.quietest = this.slow; this.edgeSlow = this.edgeQuiet = Math.max(this.edgeSlow, h); continue; } // learn the room first
          this.fast = e;
          const at = this.ring.total - x.length + i + 1;
          // A strike: sudden rise over the recent level, and clearly above the quietest the room gets.
          if (e > this.slow * 5 && e > this.quietest * 12 && e > 1e-7 && at - this.onset > 0.12 * this.fs) {
            this.struck(at - this.block); this.slow = e;
            if (at - this.hit > 0.12 * this.fs) this.hits++;
            this.hit = this.onset;
          } else if (h > this.edgeSlow * 5 && h > this.edgeQuiet * 12 && h > 1e-9 && at - this.hit > 0.12 * this.fs) {
            // A soft high note under a louder low one shows only in the highs. It may be just a click, so the reading
            // carries on, and it becomes a strike only if follow() finds a note in it.
            this.hit = at - this.block; this.hits++;
          }
          this.edgeSlow += (h > this.edgeSlow ? 0.25 : 0.06) * (h - this.edgeSlow);
          this.edgeQuiet = Math.max(1e-11, h < this.edgeQuiet ? h : this.edgeQuiet * 1.002);
          this.slow += (e > this.slow ? 0.25 : 0.06) * (e - this.slow);
          this.recent.push(e); if (this.recent.length > 30) this.recent.shift();
          if (at - this.onset > 0.35 * this.fs && this.recent.length === 30) {
            let now = 0, then = 0; for (let j = 0; j < 5; j++) { then += this.recent[j]; now += this.recent[25 + j]; }
            if (now < then / 20) { this.hush = this.quiet = at; this.recent = []; }
          }
          this.quietest = Math.max(1e-10, e < this.quietest ? e : this.quietest * 1.002);
        }
      }
      for (const b of this.bands) b.run();
    }
    struck(at) { this.onset = at; this.strikes++; this.held = null; this.coarse = null; this.loudest = 0; this.good = null; this.stopped = false; this.hush = 0; this.recent = []; }
    since() { return this.onset < 0 ? Infinity : (this.ring.total - this.onset) / this.fs; }

    // Windowed spectrum of raw audio between two sample numbers. Returns magnitude per bin.
    slice(from, to, N) {
      const n = Math.min(to - from, N), re = new Float64Array(N), im = new Float64Array(N), p = this.ring.end(from);
      let sw = 0;
      for (let i = 0; i < n; i++) {
        const u = (i - (n - 1) / 2) / (n / 5.5), w = Math.exp(-0.5 * u * u);
        re[i] = this.ring.data[p + i < this.ring.size * 2 ? p + i : p + i - this.ring.size] * w; sw += w;
      }
      D.fft(re, im);
      const mag = new Float64Array(N / 2);
      for (let i = 0; i < N / 2; i++) mag[i] = Math.hypot(re[i], im[i]) / sw;
      return { mag, df: this.fs / N, res: this.fs / n * 1.75 };
    }
    // Sharp peaks of a slice above the local noise: [{f, a}], strongest first.
    static lines(s, lo, hi, db) {
      const { mag, df } = s, out = [], half = Math.max(12, Math.round(s.res * 6 / df)), hiBin = Math.min(mag.length - 2, Math.floor(hi / df));
      const step = Math.max(1, half >> 2), floors = [];
      for (let c = 0; c <= mag.length; c += step) {
        const part = Array.from(mag.subarray(Math.max(0, c - half), Math.min(mag.length, c + half))).sort((a, b) => a - b);
        floors.push(part[Math.floor(part.length * 0.35)] || 0);
        if (c > hiBin + step) break;
      }
      for (let i = Math.max(2, Math.ceil(lo / df)); i <= hiBin; i++) {
        const v = mag[i];
        if (!(v > mag[i - 1] && v >= mag[i + 1])) continue;
        if (v < floors[Math.round(i / step)] * Math.pow(10, db / 20)) continue;
        const a = Math.log(mag[i - 1] + 1e-12), b = Math.log(v + 1e-12), c = Math.log(mag[i + 1] + 1e-12);
        out.push({ f: (i + 0.5 * (a - c) / (a - 2 * b + c)) * df, a: v });
      }
      out.sort((x, y) => y.a - x.a);
      const top = out.length ? out[0].a : 0;
      return out.filter(p => p.a > top * 0.004).slice(0, 70);
    }

    // How well the heard lines fit note m sounding `c` cents off its place. Rewards explaining the sound and having
    // the partials that note should have, which is what separates octaves.
    static fit(lines, total, m, c, B, a4, curve, res) {
      const f1 = T.freqET(m, a4) * Math.pow(2, (curve[m - T.LOW] + c) / 1200), b = B[m - T.LOW];
      let got = 0, want = 0, seen = 0;
      const used = new Set();
      for (let k = 1; k <= 16; k++) {
        const f = f1 * k * Math.sqrt((1 + b * k * k) / (1 + b));
        if (f > 6000) break;
        const w = (f < 90 ? 0.15 : f < 200 ? 0.6 : 1) / Math.pow(k, 0.6);
        want += w;
        const tol = Math.max(f * (0.012 + 0.0012 * k), res * 0.5);
        let best = null;
        for (const l of lines) if (Math.abs(l.f - f) < tol && !used.has(l) && (!best || l.s > best.s)) best = l;
        if (best) { used.add(best); const close = 1 - 0.6 * Math.abs(best.f - f) / tol; got += best.s * close; seen += w * close; }
      }
      return (got / total) * (seen / want);
    }
    static weigh(lines) { let t = 0; for (const l of lines) { l.s = Math.sqrt(l.a) * (l.f < 90 ? 0.4 : 1); t += l.s; } return t; }

    // Every key scored against a set of lines, best first.
    static rank(lines, res, { B, curve, a4 = 440, offset = 0 }) {
      // Up high the thump of the key is as loud as the string, and it all lies below 200 Hz where those notes have nothing.
      const total = Engine.weigh(lines), high = lines.filter(l => l.f > 200), rest = high.reduce((a, l) => a + l.s, 0), all = [];
      for (let m = T.LOW; m <= T.HIGH; m++) {
        let best = { midi: m, cents: 0, score: 0 };
        const top = m >= 84, lo = m === T.LOW ? -96 : -48, hi = m === T.HIGH ? 96 : 48; // nothing lies beyond the end keys
        if (!top || high.length) for (let c = lo; c <= hi; c += 12) {
          const score = Engine.fit(top ? high : lines, top ? rest : total, m, c + offset, B, a4, curve, res);
          if (score > best.score) best = { midi: m, cents: c, score };
        }
        best.f1 = T.freqET(m, a4) * Math.pow(2, (curve[m - T.LOW] + best.cents + offset) / 1200);
        if (m >= 74) { // high notes are nearly all fundamental: if the octave above is the stronger line, it is that note
          const at = f => lines.reduce((v, l) => Math.abs(T.cents(l.f, f)) < 40 ? Math.max(v, l.a) : v, 0);
          if (at(2 * best.f1) > 3 * at(best.f1)) best.score *= 0.6;
        }
        all.push(best);
      }
      return all.sort((x, y) => y.score - x.score);
    }

    // Which of the 88 notes was struck, and roughly how far off it is.
    detectNote(model, start = this.onset) {
      const t = start < 0 ? Infinity : (this.ring.total - start) / this.fs;
      if (t < 0.16 || t > 4) return null;
      const from = start + Math.round(0.03 * this.fs), to = Math.min(this.ring.total, from + Math.round(0.6 * this.fs));
      const s = this.slice(from, to, 32768), full = [];
      // The wires of one note never match exactly, so one partial can show as several lines. Count those once.
      for (const l of Engine.lines(s, 26, 9000, 12)) if (!full.some(q => Math.abs(T.cents(l.f, q.f)) < 35)) full.push(l);
      // Leave out what was already sounding before this strike, such as another note still ringing.
      const early = Math.max(0, start - Math.round(0.3 * this.fs)), until = start - Math.round(0.02 * this.fs);
      const was = until - early > 0.1 * this.fs ? this.slice(early, until, 32768) : null;
      const before = f => { let v = 0; if (was) for (let i = Math.floor((f - 5) / was.df); i <= (f + 5) / was.df; i++) v = Math.max(v, was.mag[i] || 0); return v; };
      const lines = full.filter(l => l.a > 2 * before(l.f));
      if (!lines.length) return null;
      const all = Engine.rank(lines, s.res, model), won = all[0], now = all.find(q => q.midi === this.midi);
      if (now && now.midi !== won.midi) {
        // The same key played again can look like one of its own partials, because only some of them grew. If the winner
        // could be such a partial and the present note is sounding too, it is the present note.
        const k = Math.round(won.f1 / now.f1), own = k > 1 && Math.abs(T.cents(won.f1, now.f1 * k * Math.sqrt((1 + model.B[now.midi - T.LOW] * k * k) / (1 + model.B[now.midi - T.LOW])))) < 60;
        if (Math.abs(won.midi - now.midi) > 2 && now.score > 0.6 * won.score) return null;
        if (own) { const r = Engine.rank(full, s.res, model), of = m => r.find(q => q.midi === m).score; if (of(now.midi) > 0.5 * of(won.midi)) return null; }
      }
      const lead = lines.find(l => l.f > 200);
      return { ...won, margin: won.score / (all[1].score + 1e-9), lead: lead ? lead.f : 0 };
    }

    // Which note to move to, once per strike: two looks in a row must agree on the key and on the pitch, and what they
    // heard must behave like a string. Returns null until sure.
    follow(model) {
      if (this.hits !== this.followed) { this.followed = this.hits; this.looks = 0; this.look = null; }
      if (this.hit < 0 || this.looks > 4 || (this.ring.total - this.hit) / this.fs < [0.2, 0.33, 0.5, 0.75, 1.05][this.looks]) return null;
      const a = this.look, b = this.look = this.detectNote(model, this.hit); this.looks++;
      if (!a || !b || a.midi !== b.midi || Math.abs(a.cents - b.cents) > 12 || b.score < (b.midi < 84 ? 0.2 : 0.1) || b.margin < 1.08) return null;
      if (b.midi >= 84 && !(Math.abs(T.cents(b.lead, b.f1)) < 45)) return null; // up high the fundamental outshines everything else
      if (b.lead && !this.rings(b.lead)) return null;
      this.looks = 9;
      if (this.hit !== this.onset && b.midi !== this.midi) this.struck(this.hit);
      return b;
    }
    ignore() { this.followed = this.hits; this.looks = 9; } // whatever is sounding now, don't move for it
    // Does the tone at f go on like a string? A knock is gone within a tenth of a second, and a voice slides.
    rings(f) {
      const at = t => this.hit + Math.round(t * this.fs);
      const peak = (from, to) => {
        const s = this.slice(at(from), at(to), 16384), wide = Math.max(f * 0.035, 14);
        let i = Math.ceil((f - wide) / s.df); for (let j = i; j <= (f + wide) / s.df; j++) if (s.mag[j] > s.mag[i]) i = j;
        return i * s.df;
      };
      return this.energy(f, at(0.18), at(0.32)) > this.energy(f, at(0.04), at(0.16)) / 40 && Math.abs(peak(0.18, 0.32) - peak(0.04, 0.16)) < Math.max(4, f * 0.012);
    }
    // Average power within about 50 Hz of f. Adding it up over the whole stretch keeps beating wires from hiding a note.
    energy(f, from, to) {
      const n = Math.round(0.02 * this.fs), w = 2 * Math.PI * f / this.fs, { data, size } = this.ring, p = this.ring.end(from);
      let sum = 0, parts = 0;
      for (let a = 0; a + n <= to - from; a += n, parts++) {
        let re = 0, im = 0;
        for (let i = 0; i < n; i++) { const q = p + a + i, v = data[q < size * 2 ? q : q - size] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / n)); re += v * Math.cos(w * i); im += v * Math.sin(w * i); }
        sum += re * re + im * im;
      }
      return sum / parts;
    }

    // Rough pitch of the selected note, +/-250 cents, from all its partials together. Stops a neighbouring partial of a
    // badly flat bass string being mistaken for the right one.
    coarsePitch({ B, curve, a4 = 440, offset = 0 }) {
      const t = this.since();
      if (t < 0.25 || t > 6) return null;
      const from = this.onset + Math.round(0.04 * this.fs), to = Math.min(this.ring.total, from + Math.round(0.9 * this.fs));
      const s = this.slice(from, to, 65536), lines = Engine.lines(s, 26, 6000, 12);
      if (!lines.length) return null;
      const total = Engine.weigh(lines);
      let best = { score: 0, cents: 0 };
      for (let c = -250; c <= 250; c += 5) {
        const score = Engine.fit(lines, total, this.midi, c + offset, B, a4, curve, s.res) * (1 - Math.abs(c) / 1500);
        if (score > best.score) best = { score, cents: c };
      }
      return best;
    }

    // The reading. state: 'quiet' | 'listening' | 'unsure' | 'ok'. cents is against the main partial's target.
    read(range = 130, model = null) {
      const band = this.bands[0], since = this.since();
      const out = { state: 'quiet', level: Math.sqrt(this.level), strikes: this.strikes, since, peaks: [], held: this.held };
      if (!band) return out;
      out.phases = this.bands.map(b => ({ k: b.k, ...b.phase() }));
      const max = longest(this.midi), room = Math.min(max, since - 0.03 - band.delay * 1.2);
      out.spectrum = band.spectrum(Math.min(max, Math.max(room, 0.25)), 4);
      if (since > 14) return out;
      out.state = 'listening';
      if (this.midi < 80 && this.damped(band)) return out; // higher notes die away about as fast as a damper stops them
      const shortest = Math.max(0.12, 40 / band.rate);
      if (room < shortest) return out;
      if (model && since > 0.3 && (!this.coarse || (this.coarse.at < 0.8 && since > 0.95))) {
        const c = this.coarsePitch(model); if (c) this.coarse = { ...c, at: since };
      }
      const span = Math.max(range, 250), guide = this.coarse && this.coarse.score > 0.2 ? this.coarse.cents : null;
      // Look over a short, medium and long stretch; use the longest that agrees with the shorter ones, so the number is
      // steady while a note rings and still follows while the pin is being turned.
      let pick = null;
      for (const T0 of [Math.max(shortest, max / 5), max / 2.2, max]) {
        const len = Math.min(T0, room), s = band.spectrum(len);
        if (!s) break;
        const ps = D.peaks(s, span).filter(p => p.snr > 20 && p.sigma < 8);
        if (ps.length) {
          let c = ps[0];
          if (guide !== null && Math.abs(c.cents - guide) > 60) c = ps.find(p => Math.abs(p.cents - guide) <= 60) || c;
          const near = pick && ps.find(p => Math.abs(p.cents - pick.cents) < 3 * Math.hypot(p.sigma, pick.sigma) + 0.35);
          if (!pick) pick = { ...c, len }; else if (near) pick = { ...near, len };
          // Two strings briefly cancelling out leave a faint moment with a false pitch. The longer listen is the true one.
          else if (pick.power < ps[0].power / 6 && Math.abs(ps[0].cents - pick.cents) < 8) pick = { ...ps[0], len };
          else break;
        } else if (pick) break;
        if (room <= T0) break;
      }
      if (!pick || pick.sigma > 4) { out.state = this.held || since < 0.6 ? 'listening' : 'unsure'; return out; }
      pick.sigma = Math.max(0.05, pick.sigma);
      this.loudest = Math.max(this.loudest, pick.power);
      if (pick.power < this.loudest / (this.midi < 84 ? 3e4 : 1e3) && this.held) return out; // nearly died away: keep the good reading
      this.blur = 0;
      const strings = this.strings(band, room, pick.cents);
      if (this.blur) { pick.cents = strings[0]; pick.sigma = Math.hypot(pick.sigma, this.blur); }
      // A string never jumps in pitch as it fades. If a much weaker sound turns up somewhere else, the note was damped and
      // this is only what it left behind.
      if (strings.length < 2 && this.good !== null && this.held && pick.power < this.loudest / 50 && Math.abs(pick.cents - this.good) > 8) return out;
      this.good = pick.cents; out.strings = strings;
      out.state = 'ok'; out.cents = pick.cents; out.sigma = pick.sigma;
      if (out.strings.length > 1) { // name the string nearest the short-term reading, and never call this "in tune"
        out.cents = out.strings.reduce((a, b) => Math.abs(b - pick.cents) < Math.abs(a - pick.cents) ? b : a);
        this.held = null; out.held = null; return out;
      }
      out.farOff = guide !== null && Math.abs(guide) > 100 ? guide : null;
      if (!this.held || pick.sigma <= this.held.sigma * 1.5) this.held = { cents: pick.cents, sigma: pick.sigma };
      out.held = this.held;
      return out;
    }

    // Has the note been stopped, by letting go of the key? Then the whole sound drops at once, and the part around this
    // partial with it. Strings beating against each other only dip a partial at a time, and a voice nearby stopping
    // leaves the note itself alone. Whatever hums on afterwards is not this note.
    damped(band) {
      if (this.hush && !this.stopped) {
        const ago = (this.ring.total - this.hush) / this.fs;
        if (ago > 0.08 + band.delay) { this.stopped = band.loudness(0.06) < band.loudness(0.1, ago + 0.25) / 4; this.hush = 0; }
      } else if (this.stopped && this.good !== null) {
        // Some notes only drop fast and then ring on. If what is left still has the note's own pitch, it is the note.
        const long = (this.ring.total - this.quiet) / this.fs - band.delay, s = long > 0.25 && band.spectrum(Math.min(long, 0.6)), p = s && D.peaks(s, 250)[0];
        if (p && p.snr > 20 && Math.abs(p.cents - this.good) < 3) this.stopped = false;
      }
      return this.stopped;
    }

    // Strings of one note sounding together show as separate peaks over a long listen. A pin being turned also smears the
    // long spectrum, so a peak only counts if it is there in both the older and the newer half.
    strings(band, room, about) {
      const s = band.spectrum(room, 6);
      if (!s || room < 0.3) return [about];
      const close = D.peaks(s, 250, 16).filter(p => p.snr > 20 && Math.abs(p.cents - about) < 60).slice(0, 3);
      if (close.length < 2) return [about];
      const at = (q, c) => q.P[Math.max(0, Math.min(q.N - 1, Math.round(D.binAt(q, c))))] + 1e-30;
      const older = band.spectrum(room / 2, 6, room / 2), newer = band.spectrum(room / 2, 6);
      if (!older || !newer) return [about];
      const change = close.map(p => 10 * Math.log10(at(newer, p.cents) / at(older, p.cents)));
      if (Math.max(...change) - Math.min(...change) > 9) return [about];
      // One string whose loudness wobbles also splits into two peaks, about as close as this length of sound can separate.
      // Those are one string, and its pitch is the middle of them.
      const out = [];
      for (const p of close.sort((a, b) => a.cents - b.cents)) {
        const q = out[out.length - 1];
        if (q && (p.cents - q.top) * band.f0 / 1731 < 2.5 / s.T) { q.cents = (q.cents * q.power + p.cents * p.power) / (q.power + p.power); q.power += p.power; q.top = p.cents; }
        else out.push({ cents: p.cents, power: p.power, low: p.cents, top: p.cents });
      }
      if (out.length === 1) this.blur = (out[0].top - out[0].low) / 4;
      return out.map(q => q.cents);
    }

    // Stiffness of the string just struck. Walks up the partials, refining the prediction as it goes.
    measureStiffness({ B, curve, a4 = 440, offset = 0 }) {
      const m = this.midi, want = m < 48 ? 2.6 : m < 72 ? 1.6 : m < 90 ? 0.9 : 0.5;
      const from = this.onset + Math.round(0.05 * this.fs), to = Math.min(this.ring.total, from + Math.round(want * this.fs));
      if ((to - from) / this.fs < want * 0.75) return null;
      const s = this.slice(from, to, m < 48 ? 262144 : 131072), lines = Engine.lines(s, 26, 12000, 15), rough = this.coarsePitch({ B, curve, a4, offset });
      if (!rough || rough.score < 0.15) return { ok: false, why: 'unclear' };
      let f1 = T.freqET(m, a4) * Math.pow(2, (curve[m - T.LOW] + rough.cents + offset) / 1200), b = B[m - T.LOW], fit = null, misses = 0;
      const got = [];
      for (let k = 1; k <= (m < 40 ? 18 : 14); k++) {
        const f = f1 * k * Math.sqrt((1 + b * k * k) / (1 + b));
        if (f > 12000) break;
        const tol = got.length < 3 ? 14 : 7 + 0.4 * k;
        const near = lines.filter(l => Math.abs(T.cents(l.f, f)) < tol).sort((x, y) => y.a - x.a)[0];
        if (!near) { if (f > 200 && ++misses > 4) break; continue; }
        got.push({ k, f: near.f });
        if (got.length >= 3) {
          const r = T.fitInharmonicity(got);
          if (r && r.B > 0 && r.rms < 4) { fit = r; if (got.length >= 4 && T.plausibleB(m, r.B)) { f1 = r.f1; b = r.B; } else f1 = near.f / k / Math.sqrt((1 + b * k * k) / (1 + b)); }
        }
      }
      fit = T.fitInharmonicity(got);
      if (!fit) return { ok: false, why: 'few' };
      if (!T.plausibleB(m, fit.B)) return { ok: false, why: 'odd', ...fit };
      if (fit.used < 3 && m < 84) return { ok: false, why: 'few', ...fit };
      if (fit.rms > 3) return { ok: false, why: 'unclear', ...fit };
      return { ok: true, ...fit };
    }
  }
  root.Engine = Engine;
  if (node) module.exports = Engine;
})(globalThis);
