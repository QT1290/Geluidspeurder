import { db, welch, medianDb, peak, bandDb, describe } from './analysis.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nl = (x, d = 1) => x.toFixed(d).replace('.', ',');
const store = {
  get(k, d) { try { const v = localStorage.getItem('gp.' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('gp.' + k, JSON.stringify(v)); } catch { /* privémodus */ } }
};
const COLORS = ['#f26a1b', '#1d8a99', '#7a5cc7', '#c23a5a', '#3a9a4a', '#b8860b', '#4466dd', '#888888'];

/* ---------- instellingen & bereik ---------- */
const settings = Object.assign({ fmin: 20, fmax: 400, mains: 50 }, store.get('settings', {}));
const range = () => ({ fmin: settings.fmin, fmax: settings.fmax });
function applyRange(save = true) {
  $('fmin').value = settings.fmin; $('fmax').value = settings.fmax; $('mains').value = settings.mains;
  for (const b of $('presets').children)
    b.setAttribute('aria-pressed', String(+b.dataset.min === settings.fmin && +b.dataset.max === settings.fmax));
  if (save) store.set('settings', settings);
  if (recs.length) renderRec();
}
$('presets').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  settings.fmin = +b.dataset.min; settings.fmax = +b.dataset.max; unlock(); applyRange();
});
for (const id of ['fmin', 'fmax']) $(id).addEventListener('change', () => {
  let a = Math.max(5, +$('fmin').value || 20), b = Math.min(24000, +$('fmax').value || 400);
  if (b <= a * 1.2) b = Math.round(a * 1.2);
  settings.fmin = a; settings.fmax = b; unlock(); applyRange();
});
$('mains').addEventListener('change', () => { settings.mains = +$('mains').value; applyRange(); });

/* ---------- tabs ---------- */
const tabs = ['live', 'rec', 'help'];
function showTab(name) {
  for (const t of tabs) {
    $(t).hidden = t !== name;
    $('tab-' + t).setAttribute('aria-selected', String(t === name));
  }
  if (location.hash !== '#' + name) history.replaceState(null, '', '#' + name);
  requestAnimationFrame(sizeAll);
}
for (const t of tabs) $('tab-' + t).addEventListener('click', () => showTab(t));
window.addEventListener('hashchange', () => tabs.includes(location.hash.slice(1)) && showTab(location.hash.slice(1)));

/* ---------- canvassen ---------- */
const canv = { spec: $('spec'), wf: $('wf'), rspec: $('rspec') };
function sizeCanvas(c) {
  const r = c.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(1, Math.round(r.width * dpr)), h = Math.max(1, Math.round(r.height * dpr));
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; return true; }
  return false;
}
function sizeAll() {
  sizeCanvas(canv.spec);
  if (sizeCanvas(canv.wf)) canv.wf.getContext('2d').clearRect(0, 0, canv.wf.width, canv.wf.height);
  sizeCanvas(canv.rspec); drawRec();
  if (!live) drawSpec(null);
}
const ro = new ResizeObserver(sizeAll);
Object.values(canv).forEach(c => ro.observe(c));

const probe = document.createElement('i'); probe.hidden = true; document.body.append(probe);
const css = v => { probe.style.color = `var(${v})`; return getComputedStyle(probe).color; }; // canvas kent light-dark() niet
const logX = (f, w, pl, pr, fmin, fmax) => pl + Math.log(f / fmin) / Math.log(fmax / fmin) * (w - pl - pr);
function ticksFor(fmin, fmax, narrow) {
  const all = [10, 20, 30, 50, 100, 200, 300, 500, 1000, 2000, 3000, 5000, 10000, 20000];
  let t = all.filter(f => f >= fmin && f <= fmax);
  if (narrow) t = t.filter((_, i) => i % 2 === 0);
  return t;
}
const fmtHz = f => f >= 1000 ? (f / 1000) + 'k' : String(f);
function axes(g, W, H, pl, pr, pt, pb, fmin, fmax) {
  g.strokeStyle = css('--line'); g.fillStyle = css('--mute'); g.lineWidth = 1;
  g.font = `${12 * Math.min(2, window.devicePixelRatio || 1)}px Inter,sans-serif`; g.textAlign = 'center';
  for (const f of ticksFor(fmin, fmax, W < 520 * (window.devicePixelRatio || 1))) {
    const x = logX(f, W, pl, pr, fmin, fmax);
    g.beginPath(); g.moveTo(x, pt); g.lineTo(x, H - pb); g.stroke();
    g.textAlign = x < 20 ? 'left' : x > W - 20 ? 'right' : 'center';
    g.fillText(fmtHz(f), x, H - pb / 3);
  }
}

/* ---------- LIVE ---------- */
let live = null; // {ctx, an, stream, buf, avg, df}
let lock = null; // {freq}
let level = null, hold = -Infinity, seen = { lo: Infinity, hi: -Infinity }, hist = [], wake = null, lastText = 0, frame = 0;

$('start').addEventListener('click', () => live ? stopLive() : startLive());

async function startLive() {
  if (!navigator.mediaDevices?.getUserMedia) { $('livemsg').textContent = 'Deze browser geeft geen toegang tot de microfoon. Open de app via https in Chrome, Safari of Firefox, of gebruik het tabblad Opnames.'; return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    await ctx.resume();
    const an = ctx.createAnalyser();
    an.fftSize = 32768; an.smoothingTimeConstant = 0; an.minDecibels = -140; an.maxDecibels = 0;
    ctx.createMediaStreamSource(stream).connect(an);
    live = { ctx, an, stream, buf: new Float32Array(an.frequencyBinCount), avg: new Float64Array(an.frequencyBinCount), df: ctx.sampleRate / an.fftSize, fresh: true };
    $('start').textContent = 'Stoppen'; $('start').classList.add('on');
    $('lock').disabled = false;
    $('livemsg').textContent = `Microfoon actief (${ctx.sampleRate / 1000} kHz, resolutie ${nl(live.df, 2)} Hz). Houd de telefoon even stil.`;
    try { wake = await navigator.wakeLock?.request('screen'); } catch { /* niet ondersteund */ }
    requestAnimationFrame(loop);
  } catch (err) {
    $('livemsg').textContent = err?.name === 'NotAllowedError'
      ? 'Geen toestemming voor de microfoon. Sta de microfoon toe in de browserinstellingen en probeer opnieuw.'
      : 'De microfoon kon niet starten: ' + (err?.message || err);
  }
}
function stopLive() {
  if (!live) return;
  live.stream.getTracks().forEach(t => t.stop()); live.ctx.close();
  live = null; wake?.release?.(); wake = null;
  $('start').textContent = 'Microfoon starten'; $('start').classList.remove('on');
  $('lock').disabled = true; setSaveEnabled(false);
  $('livemsg').textContent = 'Microfoon gestopt.';
}
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && live) { try { wake = await navigator.wakeLock?.request('screen'); } catch { } }
});

function unlock() {
  lock = null; hold = -Infinity; seen = { lo: Infinity, hi: -Infinity }; hist = [];
  $('lock').textContent = 'Volg deze toon'; $('lock').classList.remove('on');
  $('flbl').textContent = 'Sterkste toon'; $('lockinfo').textContent = '';
  setSaveEnabled(false); $('trend').textContent = ' '; $('trend').className = 'trend';
}
$('lock').addEventListener('click', () => {
  if (lock) return unlock();
  if (!live || !live.peak) return;
  lock = { freq: live.peak.freq };
  hold = -Infinity; seen = { lo: Infinity, hi: -Infinity }; hist = [];
  $('lock').textContent = 'Stop met volgen'; $('lock').classList.add('on');
  $('flbl').textContent = 'Gevolgde toon'; $('lockinfo').textContent = '(alleen deze toon)';
  setSaveEnabled(true);
});
function setSaveEnabled(on) { $('ptname').disabled = !on; $('savept').disabled = !on; }

function loop(t) {
  if (!live) return;
  const { an, buf, avg, df } = live;
  an.getFloatFrequencyData(buf);
  const a = live.fresh ? 1 : 0.18; live.fresh = false;
  for (let k = 0; k < buf.length; k++) avg[k] += a * (10 ** (buf[k] / 10) - avg[k]);
  const { fmin, fmax } = range();
  const avgDb = Float64Array.from(avg, db);
  live.avgDb = avgDb;
  live.peak = peak(avgDb, df, fmin, Math.min(fmax, live.ctx.sampleRate / 2 - df));

  if (lock) { // volg kleine drift (bijv. toerengeregelde motor)
    const w = Math.max(3 * df, lock.freq * 0.02);
    const p = peak(avgDb, df, lock.freq - w, lock.freq + w);
    lock.freq += 0.1 * (p.freq - lock.freq);
  }
  const f = lock ? lock.freq : live.peak.freq;
  const L = bandDb(avg, df, f, 2);
  level = level == null ? L : level + 0.25 * (L - level);
  if (lock) {
    hold = Math.max(hold, level); seen.lo = Math.min(seen.lo, level); seen.hi = Math.max(seen.hi, level);
    hist.push([t, level]); while (hist.length && t - hist[0][0] > 2500) hist.shift();
  }

  if (t - lastText > 200) { lastText = t; updateLiveText(f); }
  drawSpec(avgDb, f);
  if ((frame++ & 1) === 0) drawWaterfall(avgDb);
  requestAnimationFrame(loop);
}

function updateLiveText(f) {
  $('lfreq').textContent = nl(f, f < 1000 ? 1 : 0) + ' Hz';
  $('llevel').textContent = nl(level, 1) + ' dB';
  const med = medianDb(live.avg, live.df, range().fmin, range().fmax);
  const prom = live.peak.db - med;
  $('ldesc').textContent = prom < 8 && !lock
    ? 'Nog geen duidelijke toon boven het achtergrondgeluid. Ga dichter naar het geluid toe of kies een ander bereik.'
    : describe(f, settings.mains);
  // meter
  let lo, hi;
  if (lock && isFinite(seen.lo)) { lo = Math.min(seen.lo, hold - 20) - 2; hi = hold + 3; }
  else { lo = med - 5; hi = Math.max(med + 40, level + 3); }
  const pct = v => Math.max(0, Math.min(100, (v - lo) / (hi - lo) * 100));
  $('lbar').style.width = pct(level) + '%';
  $('lhold').style.left = lock && isFinite(hold) ? `calc(${pct(hold)}% - 2px)` : '-10px';
  // trend
  if (lock && hist.length > 10) {
    const now = hist.filter(([ts]) => ts > hist[hist.length - 1][0] - 500).map(h => h[1]);
    const before = hist.filter(([ts]) => ts < hist[hist.length - 1][0] - 1500).map(h => h[1]);
    if (before.length) {
      const d = mean(now) - mean(before), el = $('trend');
      if (d > 1.5) { el.textContent = 'Warmer ↑ je komt dichterbij'; el.className = 'trend warm'; }
      else if (d < -1.5) { el.textContent = 'Kouder ↓ je gaat ervandaan'; el.className = 'trend cold'; }
      else { el.textContent = `Gelijk · piek ${nl(hold, 1)} dB`; el.className = 'trend'; }
    }
  }
}
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;

function drawSpec(avgDb, f) {
  const c = canv.spec, g = c.getContext('2d'), W = c.width, H = c.height;
  const s = Math.min(2, window.devicePixelRatio || 1), pl = 6 * s, pr = 6 * s, pt = 8 * s, pb = 22 * s;
  const { fmin, fmax } = range();
  g.clearRect(0, 0, W, H);
  axes(g, W, H, pl, pr, pt, pb, fmin, fmax);
  if (!avgDb) {
    g.fillStyle = css('--mute'); g.font = `${15 * s}px Inter,sans-serif`; g.textAlign = 'center';
    g.fillText('Start de microfoon om het spectrum te zien', W / 2, H / 2); return;
  }
  const df = live.df, k0 = Math.max(1, Math.floor(fmin / df)), k1 = Math.min(avgDb.length - 1, Math.ceil(fmax / df));
  let hi = -200; for (let k = k0; k <= k1; k++) hi = Math.max(hi, avgDb[k]);
  hi += 3; const lo = hi - 70;
  const y = v => pt + (H - pt - pb) * (1 - (Math.max(lo, v) - lo) / (hi - lo));
  g.beginPath(); let started = false, lastX = -1, maxV = -Infinity;
  for (let k = k0; k <= k1; k++) {
    const x = Math.round(logX(Math.max(k * df, fmin), W, pl, pr, fmin, fmax));
    maxV = Math.max(maxV, avgDb[k]);
    if (x !== lastX) { started ? g.lineTo(x, y(maxV)) : g.moveTo(x, y(maxV)); started = true; lastX = x; maxV = -Infinity; }
  }
  g.strokeStyle = css('--ink'); g.lineWidth = 1.5 * s; g.stroke();
  const x = logX(f, W, pl, pr, fmin, fmax);
  g.strokeStyle = '#f26a1b'; g.lineWidth = 2 * s; g.setLineDash([4 * s, 4 * s]);
  g.beginPath(); g.moveTo(x, pt); g.lineTo(x, H - pb); g.stroke(); g.setLineDash([]);
}

function drawWaterfall(avgDb) {
  const c = canv.wf, g = c.getContext('2d'), W = c.width, H = c.height, s = Math.min(2, window.devicePixelRatio || 1);
  if (W < 2 || H < 2) return;
  const { fmin, fmax } = range(), df = live.df, row = Math.max(1, Math.round(s));
  g.drawImage(c, 0, 0, W, H - row, 0, row, W, H - row);
  const img = g.createImageData(W, row);
  const k0 = Math.max(1, Math.floor(fmin / df)), k1 = Math.min(avgDb.length - 1, Math.ceil(fmax / df));
  let hi = -200; const vals = [];
  for (let k = k0; k <= k1; k++) { hi = Math.max(hi, avgDb[k]); vals.push(avgDb[k]); }
  vals.sort((a, b) => a - b); const lo = vals[vals.length >> 1];
  const span = Math.max(20, hi - lo);
  for (let x = 0; x < W; x++) {
    const f = fmin * (fmax / fmin) ** (x / (W - 1));
    const kk = Math.min(k1, Math.max(k0, Math.round(f / df)));
    const v = Math.max(0, Math.min(1, (avgDb[kk] - lo) / span));
    const [r, gg, b] = heat(v);
    for (let yy = 0; yy < row; yy++) { const i = (yy * W + x) * 4; img.data[i] = r; img.data[i + 1] = gg; img.data[i + 2] = b; img.data[i + 3] = 255; }
  }
  g.putImageData(img, 0, 0);
}
function heat(v) { // donker petrol → turquoise → oranje → geel-wit
  if (!(v >= 0)) v = 0;
  const st = [[11, 20, 22], [15, 61, 68], [29, 138, 153], [242, 106, 27], [255, 236, 190]];
  const p = v * (st.length - 1), i = Math.min(st.length - 2, Math.floor(p)), t = p - i;
  return st[i].map((c, j) => Math.round(c + (st[i + 1][j] - c) * t));
}

/* ---------- meetpunten ---------- */
let points = store.get('points', []);
$('saveform').addEventListener('submit', e => {
  e.preventDefault();
  if (!lock || level == null) return;
  const name = $('ptname').value.trim() || `Punt ${points.length + 1}`;
  points.push({ id: Date.now(), name, freq: lock.freq, level, hold });
  $('ptname').value = ''; store.set('points', points); renderPoints();
});
function renderPoints() {
  $('clearpts').hidden = !points.length;
  if (!points.length) { $('points').innerHTML = '<div class="empty">Nog geen meetpunten. Volg een toon en sla op verschillende plekken een meetpunt op.</div>'; return; }
  const sorted = [...points].sort((a, b) => b.level - a.level);
  const hi = sorted[0].level, lo = Math.min(sorted[sorted.length - 1].level, hi - 10);
  $('points').innerHTML = sorted.map((p, i) => `<div class="prow">
    <input data-id="${p.id}" value="${esc(p.name)}" aria-label="Naam meetpunt">
    <span class="num ${i === 0 && points.length > 1 ? 'best' : ''}">${nl(p.level - hi)} dB<br><small>${nl(p.freq, p.freq < 1000 ? 1 : 0)} Hz</small></span>
    <button class="x" data-del="${p.id}" aria-label="Verwijder ${esc(p.name)}">×</button>
    <div class="bar"><i style="width:${Math.max(3, (p.level - lo) / (hi - lo || 1) * 100)}%;background:${i === 0 ? '#f26a1b' : '#1d8a99'}"></i></div></div>`).join('');
}
$('points').addEventListener('input', e => { const p = points.find(x => x.id == e.target.dataset.id); if (p) { p.name = e.target.value; store.set('points', points); } });
$('points').addEventListener('click', e => { const id = e.target.dataset?.del; if (id) { points = points.filter(p => p.id != id); store.set('points', points); renderPoints(); } });
$('clearpts').addEventListener('click', () => { points = []; store.set('points', points); renderPoints(); });

/* ---------- OPNAMES ---------- */
let recs = [], rctx = null, nid = 0, rhum = null;
$('files').addEventListener('change', async e => {
  const files = [...e.target.files]; e.target.value = '';
  try { rctx = rctx || new (window.AudioContext || window.webkitAudioContext)(); }
  catch { $('recmsg').textContent = 'Deze browser kan geen audio analyseren.'; return; }
  for (const file of files) {
    $('recmsg').textContent = `Bezig met ${file.name}…`;
    try {
      const ab = await file.arrayBuffer();
      const buf = await new Promise((ok, no) => { const p = rctx.decodeAudioData(ab, ok, no); p?.catch?.(no); });
      const r = welch(buf.getChannelData(0), buf.sampleRate, { n: 16384, fmax: buf.sampleRate / 2 });
      Object.assign(r, { id: ++nid, name: file.name.replace(/\.[^.]+$/, ''), color: COLORS[(nid - 1) % COLORS.length] });
      recs.push(r);
    } catch (err) {
      $('recmsg').textContent = `${file.name} kon niet worden gelezen (${err?.message || 'onbekend formaat'}).`;
      await new Promise(r => setTimeout(r, 1800));
    }
  }
  renderRec();
});
$('clearrec').addEventListener('click', () => { recs = []; renderRec(); });
$('rrows').addEventListener('input', e => { const r = recs.find(x => x.id == e.target.dataset.id); if (r) { r.name = e.target.value; renderLegend(); } });

function commonTone() {
  const { fmin, fmax } = range(), df = recs[0].df;
  const k0 = Math.max(1, Math.ceil(fmin / df)), k1 = Math.min(...recs.map(r => r.pow.length - 2), Math.floor(fmax / df));
  const score = new Float64Array(k1 + 2);
  for (const r of recs) { const m = medianDb(r.pow, df, fmin, fmax); for (let k = k0 - 1; k <= k1 + 1; k++) score[k] += db(r.pow[k]) - m; }
  return peak(score, df, fmin, fmax).freq;
}
function renderRec() {
  $('recmsg').textContent = recs.length ? `${recs.length} opname${recs.length > 1 ? 's' : ''} geanalyseerd.` : 'Nog geen opnames.';
  if (!recs.length) {
    rhum = null; $('rfreq').textContent = '– Hz'; $('rdesc').textContent = 'Upload minstens één opname.';
    $('rrows').innerHTML = '<div class="empty">Nog geen opnames.</div>'; $('rlegend').innerHTML = ''; drawRec(); return;
  }
  const { fmin, fmax } = range();
  rhum = commonTone();
  for (const r of recs) { r.lvl = bandDb(r.pow, r.df, rhum, 2); r.prom = r.lvl - medianDb(r.pow, r.df, fmin, fmax) - 7; }
  $('rfreq').textContent = nl(rhum, rhum < 1000 ? 1 : 0) + ' Hz';
  $('rdesc').textContent = recs.every(r => r.prom < 3)
    ? 'Er steekt geen duidelijke toon boven het achtergrondgeluid uit. Neem dichter bij de vermoedelijke bron op of kies een ander bereik.'
    : describe(rhum, settings.mains);
  const ref = Math.max(...recs.map(r => r.lvl));
  const sorted = [...recs].sort((a, b) => b.prom - a.prom), top = Math.max(1, sorted[0].prom);
  $('rrows').innerHTML = sorted.map((r, i) => `<div class="prow" style="grid-template-columns:minmax(0,1fr) auto">
    <input data-id="${r.id}" value="${esc(r.name)}" aria-label="Naam opname">
    <span class="num ${i === 0 && recs.length > 1 ? 'best' : ''}">${r.prom > 0 ? '+' : ''}${nl(r.prom)} dB<br><small>boven achtergrond · niveau ${nl(r.lvl - ref)} dB</small></span>
    <div class="bar"><i style="width:${Math.max(2, Math.min(100, r.prom / top * 100))}%;background:${r.color}"></i></div></div>`).join('');
  renderLegend(); drawRec();
}
function renderLegend() { $('rlegend').innerHTML = recs.map(r => `<span style="--c:${r.color}">${esc(r.name)}</span>`).join(''); }

function drawRec() {
  const c = canv.rspec; if (!c.width) return;
  const g = c.getContext('2d'), W = c.width, H = c.height, s = Math.min(2, window.devicePixelRatio || 1);
  const pl = 6 * s, pr = 6 * s, pt = 8 * s, pb = 22 * s, { fmin, fmax } = range();
  g.clearRect(0, 0, W, H); axes(g, W, H, pl, pr, pt, pb, fmin, fmax);
  if (!recs.length) { g.fillStyle = css('--mute'); g.font = `${15 * s}px Inter,sans-serif`; g.textAlign = 'center'; g.fillText('Hier verschijnt het spectrum', W / 2, H / 2); return; }
  let lo = Infinity, hi = -Infinity;
  const lines = recs.map(r => {
    const pts = [];
    for (let k = Math.max(1, Math.ceil(fmin / r.df)); k * r.df <= fmax && k < r.pow.length; k++) { const v = db(r.pow[k]); pts.push([k * r.df, v]); lo = Math.min(lo, v); hi = Math.max(hi, v); }
    return [r, pts];
  });
  lo = Math.max(lo, hi - 60);
  const y = v => pt + (H - pt - pb) * (1 - (Math.max(lo, v) - lo) / (hi - lo || 1));
  for (const [r, pts] of lines) {
    g.beginPath(); pts.forEach(([f, v], i) => { const x = logX(f, W, pl, pr, fmin, fmax); i ? g.lineTo(x, y(v)) : g.moveTo(x, y(v)); });
    g.strokeStyle = r.color; g.lineWidth = 1.5 * s; g.stroke();
  }
  if (rhum) {
    const x = logX(rhum, W, pl, pr, fmin, fmax);
    g.strokeStyle = '#f26a1b'; g.lineWidth = 2 * s; g.setLineDash([4 * s, 4 * s]);
    g.beginPath(); g.moveTo(x, pt); g.lineTo(x, H - pb); g.stroke(); g.setLineDash([]);
  }
}

/* ---------- start ---------- */
applyRange(false);
renderPoints();
showTab(tabs.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'live');
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
