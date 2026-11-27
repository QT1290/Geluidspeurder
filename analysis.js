// Gedeelde analysefuncties: FFT, spectrum (Welch), piekzoeker en duiding.
// Geen afhankelijkheden, werkt in browser en Node.

export const db = p => 10 * Math.log10(p + 1e-20);

/** In-place radix-2 FFT. re/im hebben lengte 2^n. */
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let b = n >> 1;
    for (; j & b; b >>= 1) j ^= b;
    j ^= b;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const p = i + k, q = p + len / 2;
        const tr = re[q] * cr - im[q] * ci, ti = re[q] * ci + im[q] * cr;
        re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

/**
 * Gemiddeld vermogensspectrum (Welch, Hann-venster, 50% overlap).
 * samples: Float32Array, sr: samplefrequentie, fmax: hoogste frequentie die bewaard wordt.
 */
export function welch(samples, sr, { n = 16384, fmax = 20000, maxSeconds = 30 } = {}) {
  const len = Math.min(samples.length, Math.floor(sr * maxSeconds));
  if (len < n) n = Math.max(1024, 1 << Math.floor(Math.log2(len)));
  if (len < n) throw new Error('opname te kort');
  const win = new Float64Array(n);
  for (let i = 0; i < n; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1));
  const kmax = Math.min(n / 2, Math.ceil(fmax * n / sr) + 3);
  const pow = new Float64Array(kmax);
  const re = new Float64Array(n), im = new Float64Array(n);
  let segs = 0;
  for (let s = 0; s + n <= len; s += n / 2) {
    for (let i = 0; i < n; i++) { re[i] = samples[s + i] * win[i]; im[i] = 0; }
    fft(re, im);
    for (let k = 0; k < kmax; k++) pow[k] += re[k] * re[k] + im[k] * im[k];
    segs++;
  }
  for (let k = 0; k < kmax; k++) pow[k] /= segs;
  return { sr, df: sr / n, pow, seconds: len / sr };
}

/** Mediaan in dB van een lineair vermogensspectrum tussen fmin en fmax. */
export function medianDb(pow, df, fmin, fmax) {
  const v = [];
  for (let k = Math.ceil(fmin / df); k <= Math.min(Math.floor(fmax / df), pow.length - 1); k++) v.push(db(pow[k]));
  v.sort((a, b) => a - b);
  return v.length ? v[v.length >> 1] : -200;
}

/** Hoogste piek in [fmin,fmax] met parabolische interpolatie. Geeft {freq, db}. */
export function peak(powDb, df, fmin, fmax) {
  const k0 = Math.max(1, Math.ceil(fmin / df)), k1 = Math.min(powDb.length - 2, Math.floor(fmax / df));
  let bk = k0, bv = -Infinity;
  for (let k = k0; k <= k1; k++) if (powDb[k] > bv) { bv = powDb[k]; bk = k; }
  const a = powDb[bk - 1], b = powDb[bk], c = powDb[bk + 1];
  const den = a - 2 * b + c;
  let d = den ? (a - c) / (2 * den) : 0;
  if (!isFinite(d)) d = 0;
  d = Math.max(-0.5, Math.min(0.5, d));
  return { freq: (bk + d) * df, db: b };
}

/** Vermogen (dB) in een smalle band rond f: ±bins bins. */
export function bandDb(pow, df, f, bins = 2) {
  const k = Math.round(f / df);
  let p = 0;
  for (let j = k - bins; j <= k + bins; j++) p += pow[j] || 0;
  return db(p);
}

/** Korte Nederlandse duiding van een gevonden toon. */
export function describe(f, mains = 50) {
  const h = Math.round(f / mains);
  const onMains = h >= 1 && h <= 8 && Math.abs(f - h * mains) <= 2.5;
  if (onMains) {
    const extra = h === 2 ? ` ${2 * mains} Hz is de klassieke "trafobrom".` : '';
    return `Dit is ${h === 1 ? 'precies' : `${h}×`} de netfrequentie (${mains} Hz). Zo'n toon komt bijna altijd van iets elektrisch: een transformator, voeding, motor of compressor die direct op het net draait.${extra}`;
  }
  if (f < 20) return 'Infrageluid: voel je het eerder dan dat je het hoort? Denk aan zware machines, wind of grote ventilatoren. Een telefoon meet dit slecht.';
  if (f < 48) return 'Een heel lage toon die niet op de netfrequentie zit. Denk aan een trillende motor of compressor (ook van een warmtepomp, ventilatie-unit of buren) of een vloer of paneel dat meetrilt.';
  if (f < 1000) return 'Deze toon zit niet op een veelvoud van de netfrequentie. Dat wijst eerder op een toerengeregelde motor: inverter-compressor, ventilator, cv-pomp, warmtepomp. Ook meeresonerende kastjes of leidingen zijn mogelijk.';
  if (f < 8000) return 'Een fluit- of piepgeluid. Vaak een oplader, voeding, LED-driver, inductiekookplaat in standby of een apparaat met een spoeltje.';
  return 'Een hoge fluittoon. Vaak schakelende elektronica (opladers, voedingen, schermen) of een apparaat met een ultrasone functie. Jongere mensen horen dit vaak beter dan ouderen.';
}
