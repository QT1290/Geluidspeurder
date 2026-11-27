import assert from 'node:assert/strict';
import { welch, peak, bandDb, medianDb, describe, db } from '../analysis.js';
const sr = 48000;
const tone = (f, amp, sec = 5) => { const d = new Float32Array(sr * sec); for (let i = 0; i < d.length; i++) d[i] = amp * Math.sin(2 * Math.PI * f * i / sr) + 0.02 * (Math.random() - .5); return d; };
for (const f of [50, 100, 73.3, 3150]) {
  const r = welch(tone(f, 0.05), sr, { fmax: 20000 });
  const p = peak(Array.from(r.pow, db), r.df, 20, 8000);
  assert.ok(Math.abs(p.freq - f) < 0.5, `piek ${p.freq} ≠ ${f}`);
}
const near = welch(tone(100, 0.05), sr), far = welch(tone(100, 0.005), sr);
const dn = bandDb(near.pow, near.df, 100) - bandDb(far.pow, far.df, 100);
assert.ok(Math.abs(dn - 20) < 1, `10× amplitude moet ~20 dB zijn, kreeg ${dn}`);
assert.ok(bandDb(near.pow, near.df, 100) - medianDb(near.pow, near.df, 20, 400) > 20);
assert.match(describe(100), /trafobrom/);
assert.match(describe(67), /toerengeregelde/);
assert.match(describe(6000), /oplader/);
assert.match(describe(120, 60), /2× de netfrequentie/);
console.log('alle analysetests geslaagd');
