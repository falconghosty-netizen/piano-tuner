// Signal building blocks: FFT, a rolling audio buffer, and a "band" that zooms in on one partial.
(function (root) {
  const TAU = 2 * Math.PI, twiddles = new Map();
  function fft(re, im) { // in place, power-of-two length
    const n = re.length;
    let tw = twiddles.get(n);
    if (!tw) {
      tw = [new Float64Array(n / 2), new Float64Array(n / 2)];
      for (let i = 0; i < n / 2; i++) { tw[0][i] = Math.cos(TAU * i / n); tw[1][i] = -Math.sin(TAU * i / n); }
      twiddles.set(n, tw);
    }
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const h = len >> 1, step = n / len;
      for (let i = 0; i < n; i += len) for (let k = 0, t = 0; k < h; k++, t += step) {
        const a = i + k, b = a + h, wr = tw[0][t], wi = tw[1][t];
        const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  }
  const pow2 = n => 2 ** Math.ceil(Math.log2(n));

  // Rolling buffer. Written twice so any recent stretch can be read as one piece.
  class Ring {
    constructor(size) { this.size = pow2(size); this.data = new Float32Array(this.size * 2); this.total = 0; }
    push(x) {
      for (let i = 0; i < x.length; i++) {
        const j = this.total++ & (this.size - 1);
        this.data[j] = this.data[j + this.size] = x[i];
      }
    }
    // Index such that data[index] is the sample numbered n, readable backwards for `size` samples.
    end(n) { return (n & (this.size - 1)) + this.size; }
  }

  // Zooms in on one partial: shifts f0 down to zero and keeps about +/-280 cents around it at a low sample rate.
  // The result's phase drives the moving strip, its spectrum the graph.
  class Band {
    constructor(fs, f0, ring, seconds = 3) {
      this.fs = fs; this.f0 = f0; this.ring = ring;
      const bw = Math.max(f0 * 0.175, 12);
      this.D = Math.max(1, Math.floor(fs / (4 * bw)));
      this.rate = fs / this.D;
      const L = this.L = 12 * this.D + 1, fc = 1.5 * bw / fs;
      this.delay = (L - 1) / 2 / fs;
      this.hr = new Float64Array(L); this.hi = new Float64Array(L);
      let sum = 0;
      for (let i = 0; i < L; i++) {
        const t = i - (L - 1) / 2, x = i / (L - 1);
        const h = (t ? Math.sin(TAU * fc * t) / (Math.PI * t) : 2 * fc) * (0.42 - 0.5 * Math.cos(TAU * x) + 0.08 * Math.cos(2 * TAU * x));
        this.hr[i] = h * Math.cos(TAU * f0 / fs * i); this.hi[i] = h * Math.sin(TAU * f0 / fs * i); sum += h;
      }
      for (let i = 0; i < L; i++) { this.hr[i] /= sum; this.hi[i] /= sum; }
      this.size = pow2(this.rate * seconds + 8);
      this.re = new Float64Array(this.size); this.im = new Float64Array(this.size);
      this.a = 1 - Math.exp(-1 / (0.012 * this.rate)); // smoothing for the strip
      this.sr = this.si = this.power = 0; this.turns = 0; this.last = null;
      this.next = Math.max(0, Math.floor((ring.total - Math.min(seconds * fs, ring.size - 2 * L)) / this.D)); // output index
      this.first = this.next;
      this.run();
    }
    run() {
      const { ring, D, L, hr, hi } = this, d = ring.data;
      for (; this.next * D < ring.total; this.next++) {
        const n = this.next * D;
        if (n < L) { this.first = this.next + 1; continue; }
        let p = ring.end(n), xr = 0, xi = 0;
        for (let j = 0; j < L; j++, p--) { const x = d[p]; xr += x * hr[j]; xi += x * hi[j]; }
        const c = this.f0 / this.fs * n, ph = -TAU * (c - Math.floor(c)), cs = Math.cos(ph), sn = Math.sin(ph);
        const zr = xr * cs - xi * sn, zi = xr * sn + xi * cs, i = this.next & (this.size - 1);
        this.re[i] = zr; this.im[i] = zi;
        this.sr += this.a * (zr - this.sr); this.si += this.a * (zi - this.si);
        this.power += this.a * (zr * zr + zi * zi - this.power);
        const now = Math.atan2(this.si, this.sr) / TAU;
        if (this.last !== null) { const step = now - this.last; this.turns += step - Math.round(step); }
        this.last = now;
      }
    }
    // Strip position in turns of phase (rises while the note is sharp), and 0..1 for how pure the signal is.
    phase() { return { turns: this.turns, purity: this.power > 0 ? (this.sr ** 2 + this.si ** 2) / this.power : 0 }; }

    // Average power around the partial over a moment that ended `ago` seconds back.
    loudness(seconds, ago = 0) {
      const end = this.next - Math.round(ago * this.rate), n = Math.max(3, Math.round(seconds * this.rate)); let p = 0;
      if (end - n < this.first) return 0;
      for (let i = 1; i <= n; i++) { const j = (end - i) & (this.size - 1); p += this.re[j] ** 2 + this.im[j] ** 2; }
      return p / n;
    }

    // Spectrum of the last `seconds`, bell-shaped window. Returns power per bin, centred on f0.
    // `ago` skips that many of the latest seconds.
    spectrum(seconds, pad = 6, ago = 0) {
      const end = this.next - Math.round(ago * this.rate);
      const M = Math.min(Math.floor(seconds * this.rate), this.size - (this.next - end), end - this.first);
      if (M < 12) return null;
      const N = pow2(M * pad), re = new Float64Array(N), im = new Float64Array(N);
      let sw = 0, sw2 = 0;
      for (let i = 0; i < M; i++) {
        const u = (i - (M - 1) / 2) / (M / 5.5), w = Math.exp(-0.5 * u * u), j = (end - M + i) & (this.size - 1);
        re[i] = this.re[j] * w; im[i] = this.im[j] * w; sw += w; sw2 += w * w;
      }
      fft(re, im);
      const P = new Float64Array(N), h = N / 2;
      for (let i = 0; i < N; i++) { const j = (i + h) & (N - 1); P[i] = (re[j] ** 2 + im[j] ** 2) / (sw * sw); }
      return { P, N, df: this.rate / N, f0: this.f0, T: M / this.rate, enbw: sw2 / (sw * sw) * M, pad: N / M };
    }
  }

  const binHz = (s, i) => s.f0 + (i - s.N / 2) * s.df;
  const binAt = (s, cents) => s.N / 2 + s.f0 * (Math.pow(2, cents / 1200) - 1) / s.df;

  // Peaks within +/-range cents, strongest first: [{cents, power, snr, sigma}]. The bell window makes each peak a
  // parabola in decibels, so three points give its top exactly.
  function peaks(s, range, floorDb = 24) {
    const lo = Math.max(1, Math.floor(binAt(s, -range))), hi = Math.min(s.N - 2, Math.ceil(binAt(s, range)));
    const P = s.P, sorted = Array.from(P.subarray(Math.max(0, Math.floor(binAt(s, -260))), Math.min(s.N, Math.ceil(binAt(s, 260))))).sort((a, b) => a - b);
    const noise = (sorted[Math.floor(sorted.length * 0.4)] || 0) / 0.51 + 1e-30, out = []; // 40th percentile of an exponential
    for (let i = lo; i <= hi; i++) {
      if (!(P[i] > P[i - 1] && P[i] >= P[i + 1])) continue;
      const a = Math.log(P[i - 1] + 1e-30), b = Math.log(P[i] + 1e-30), c = Math.log(P[i + 1] + 1e-30);
      const d = 0.5 * (a - c) / (a - 2 * b + c), f = binHz(s, i + d), snr = P[i] / noise;
      const sigma = Math.sqrt(6 / snr) / (TAU * s.T) * 1.9; // Hz, expected error
      out.push({ cents: 1200 * Math.log2(f / s.f0), power: P[i], snr, sigma: sigma * 1731 / s.f0 });
    }
    out.sort((x, y) => y.power - x.power);
    return out.filter(p => p.power > out[0].power * Math.pow(10, -floorDb / 10));
  }

  const api = { fft, pow2, Ring, Band, binHz, binAt, peaks, TAU };
  root.Dsp = api;
  if (typeof module !== 'undefined') module.exports = api;
})(globalThis);
