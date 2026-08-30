// PMT chart.js — canvas chart renderer (detail-panels agent).
// DPR-aware crisp sizing; amber line + amber→transparent fill; green/red OHLC
// candles with volume bars; dotted #333 gridlines; dim right-axis cents labels
// + bottom time labels; crosshair (dotted lines + readout) via attachCrosshair.

const AMBER = '#ff9900';
const POS = '#00d060';
const NEG = '#ff4336';
const DIM = '#8a8a8a';
const GRID = '#333333';
const FONT = '10px Consolas, "Cascadia Mono", Menlo, monospace';
const FONT_RO = '11px Consolas, "Cascadia Mono", Menlo, monospace';
const STEPS = [0.1, 0.2, 0.25, 0.5, 1, 2, 2.5, 5, 10, 20, 25, 50];

const charts = new WeakMap(); // canvas -> { base: offscreen canvas, layout }

const p2 = n => String(n).padStart(2, '0');

function tLabel(t, span) {
  const d = new Date(t);
  if (span <= 30 * 3600e3) return p2(d.getHours()) + ':' + p2(d.getMinutes());
  if (span <= 240 * 86400e3) return p2(d.getMonth() + 1) + '/' + p2(d.getDate());
  return p2(d.getMonth() + 1) + '/' + p2(d.getDate()) + '/' + String(d.getFullYear()).slice(2);
}

function roTime(t) {
  const d = new Date(t);
  return p2(d.getMonth() + 1) + '/' + p2(d.getDate()) + ' ' +
    p2(d.getHours()) + ':' + p2(d.getMinutes());
}

function blit(canvas, st) {
  const ctx = canvas.getContext('2d');
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (st.base.width && st.base.height) ctx.drawImage(st.base, 0, 0);
}

// series: { points:[{t,p}], candles:[{t,o,h,l,c,v}]|null }
// opts:   { mode: 'line'|'candles' }
// Renders into `canvas` (sized to its CSS box × devicePixelRatio) and caches
// the base image + layout for crosshair blitting. Returns layout or null.
export function drawChart(canvas, series, opts = {}) {
  let st = charts.get(canvas);
  if (!st) { st = { base: document.createElement('canvas'), layout: null }; charts.set(canvas, st); }
  const rect = canvas.getBoundingClientRect();
  if (rect.width < 80 || rect.height < 40) { st.layout = null; return null; }
  const dpr = window.devicePixelRatio || 1;
  const w = Math.floor(rect.width), h = Math.floor(rect.height);
  const pw = Math.round(w * dpr), ph = Math.round(h * dpr);
  if (canvas.width !== pw) canvas.width = pw;
  if (canvas.height !== ph) canvas.height = ph;
  st.base.width = pw; st.base.height = ph;

  const candles = (series && series.candles) || null;
  const mode = opts.mode === 'candles' && candles && candles.length ? 'candles' : 'line';
  const data = (mode === 'candles'
    ? candles.map(k => ({ t: k.t, o: k.o, h: k.h, l: k.l, c: k.c, v: Number(k.v) || 0 }))
    : ((series && series.points) || []).map(q => ({ t: q.t, o: q.p, h: q.p, l: q.p, c: q.p, v: 0 }))
  ).filter(d => Number.isFinite(d.t) && Number.isFinite(d.o) && Number.isFinite(d.h) &&
    Number.isFinite(d.l) && Number.isFinite(d.c));
  const n = data.length;

  const ctx = st.base.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (!n) { st.layout = null; blit(canvas, st); return null; }

  // ---- geometry -------------------------------------------------------
  const x0 = 4, x1 = w - 46, y0 = 8, yB = h - 16;
  const hasVol = mode === 'candles' && data.some(d => d.v > 0);
  const volH = hasVol ? Math.min(42, Math.max(12, (yB - y0) * 0.16)) : 0;
  const y1 = yB - (hasVol ? volH + 4 : 0); // bottom of price plot

  // ---- y domain (prob 0–1) --------------------------------------------
  let lo = Infinity, hi = -Infinity;
  for (const d of data) { if (d.l < lo) lo = d.l; if (d.h > hi) hi = d.h; }
  let pad = (hi - lo) * 0.08;
  if (pad < 0.004) pad = 0.004;
  lo = Math.max(0, lo - pad); hi = Math.min(1, hi + pad);
  if (hi - lo < 1e-6) { lo = Math.max(0, lo - 0.01); hi = Math.min(1, hi + 0.01); }
  const pToY = p => y1 - ((p - lo) / (hi - lo)) * (y1 - y0);

  // ---- x positions ----------------------------------------------------
  const xs = new Array(n);
  if (mode === 'candles') {
    const sp = (x1 - x0) / n;
    for (let i = 0; i < n; i++) xs[i] = x0 + (i + 0.5) * sp;
  } else {
    const t0 = data[0].t, dt = (data[n - 1].t - data[0].t) || 1;
    for (let i = 0; i < n; i++) xs[i] = x0 + ((data[i].t - t0) / dt) * (x1 - x0);
    if (n === 1) xs[0] = (x0 + x1) / 2;
  }

  // ---- gridlines + axis labels ----------------------------------------
  ctx.font = FONT;
  ctx.setLineDash([1, 3]);
  ctx.strokeStyle = GRID;
  ctx.lineWidth = 1;
  ctx.fillStyle = DIM;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const maxLines = Math.max(2, Math.min(8, Math.floor((y1 - y0) / 26)));
  const rangeC = (hi - lo) * 100;
  let step = STEPS[STEPS.length - 1];
  for (const s of STEPS) { if (rangeC / s <= maxLines) { step = s; break; } }
  for (let c = Math.ceil((lo * 100) / step) * step; c <= hi * 100 + 1e-9; c += step) {
    const y = Math.round(pToY(c / 100)) + 0.5;
    ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
    ctx.fillText(step < 1 ? c.toFixed(1) : String(Math.round(c)), x1 + 5, y);
  }
  const span = data[n - 1].t - data[0].t;
  const nT = Math.max(2, Math.min(7, Math.floor((x1 - x0) / 80) || 2));
  const seen = new Set();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  for (let k = 0; k < nT; k++) {
    const i = n === 1 ? 0 : Math.round(k * (n - 1) / (nT - 1));
    if (seen.has(i)) continue;
    seen.add(i);
    const x = Math.round(xs[i]) + 0.5;
    ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, yB); ctx.stroke();
    ctx.fillText(tLabel(data[i].t, span), Math.min(Math.max(x, x0 + 20), x1 - 20), h - 4);
  }
  ctx.setLineDash([]);
  // plot frame: right axis + baseline
  ctx.strokeStyle = GRID;
  ctx.beginPath();
  ctx.moveTo(Math.round(x1) + 0.5, y0); ctx.lineTo(Math.round(x1) + 0.5, yB);
  ctx.moveTo(x0, Math.round(yB) + 0.5); ctx.lineTo(x1, Math.round(yB) + 0.5);
  ctx.stroke();

  // ---- series ----------------------------------------------------------
  if (mode === 'line') {
    // fill under the line: amber → transparent
    const g = ctx.createLinearGradient(0, y0, 0, y1);
    g.addColorStop(0, 'rgba(255,153,0,0.18)');
    g.addColorStop(1, 'rgba(255,153,0,0)');
    ctx.beginPath();
    ctx.moveTo(xs[0], pToY(data[0].c));
    for (let i = 1; i < n; i++) ctx.lineTo(xs[i], pToY(data[i].c));
    ctx.lineTo(xs[n - 1], y1);
    ctx.lineTo(xs[0], y1);
    ctx.closePath();
    ctx.fillStyle = g;
    ctx.fill();
    // the line itself
    ctx.beginPath();
    ctx.moveTo(xs[0], pToY(data[0].c));
    for (let i = 1; i < n; i++) ctx.lineTo(xs[i], pToY(data[i].c));
    if (n === 1) ctx.lineTo(xs[0] + 0.01, pToY(data[0].c));
    ctx.strokeStyle = AMBER;
    ctx.lineWidth = 1.5;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
  } else {
    const sp = (x1 - x0) / n;
    const bw = Math.max(1, Math.min(13, Math.floor(sp * 0.62)));
    let maxV = 0;
    for (const d of data) if (d.v > maxV) maxV = d.v;
    ctx.lineWidth = 1;
    for (let i = 0; i < n; i++) {
      const d = data[i], col = d.c >= d.o ? POS : NEG;
      const xc = Math.round(xs[i]) + 0.5;
      ctx.strokeStyle = col;
      ctx.beginPath();
      ctx.moveTo(xc, pToY(d.h));
      ctx.lineTo(xc, Math.max(pToY(d.l), pToY(d.h) + 1));
      ctx.stroke();
      if (bw >= 2) {
        const yA = pToY(Math.max(d.o, d.c));
        const yZ = pToY(Math.min(d.o, d.c));
        ctx.fillStyle = col;
        ctx.fillRect(xc - bw / 2, yA, bw, Math.max(1, yZ - yA));
      }
      if (hasVol && maxV > 0 && d.v > 0) {
        const bh = Math.max(1, (d.v / maxV) * volH);
        ctx.globalAlpha = 0.45;
        ctx.fillStyle = col;
        ctx.fillRect(xc - Math.max(1, bw) / 2, yB - bh, Math.max(1, bw), bh);
        ctx.globalAlpha = 1;
      }
    }
  }

  // ---- last-price marker ----------------------------------------------
  const lastP = data[n - 1].c;
  const ly = Math.round(pToY(lastP)) + 0.5;
  ctx.setLineDash([2, 3]);
  ctx.strokeStyle = 'rgba(255,153,0,0.4)';
  ctx.beginPath(); ctx.moveTo(x0, ly); ctx.lineTo(x1, ly); ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = '#0a0a0a';
  ctx.fillRect(x1 + 2, ly - 7, w - x1 - 2, 14);
  ctx.fillStyle = AMBER;
  ctx.font = FONT;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText((lastP * 100).toFixed(1), x1 + 5, ly);

  st.layout = { w, h, dpr, x0, x1, y0, y1, yB, xs, data, mode, lo, hi, pToY };
  blit(canvas, st);
  return st.layout;
}

function nearestIdx(xs, x) {
  let a = 0, b = xs.length - 1;
  while (b - a > 1) { const m = (a + b) >> 1; if (xs[m] < x) a = m; else b = m; }
  return (x - xs[a] <= xs[b] - x) ? a : b;
}

// Crosshair: dotted lines snapped to the nearest point + readout box
// "MM/DD HH:MM  45.5". Call once per canvas; returns a detach() fn.
export function attachCrosshair(canvas) {
  const prevCursor = canvas.style.cursor;
  canvas.style.cursor = 'crosshair';

  function move(ev) {
    const st = charts.get(canvas);
    if (!st) return;
    if (!st.layout) { blit(canvas, st); return; }
    const L = st.layout;
    const r = canvas.getBoundingClientRect();
    const mx = ev.clientX - r.left, my = ev.clientY - r.top;
    if (mx < L.x0 || mx > L.x1 || my < L.y0 || my > L.yB) { blit(canvas, st); return; }
    const i = nearestIdx(L.xs, mx);
    const d = L.data[i];
    const sx = L.xs[i], sy = L.pToY(d.c);
    blit(canvas, st);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(L.dpr, 0, 0, L.dpr, 0, 0);
    ctx.save();
    ctx.strokeStyle = '#888888';
    ctx.setLineDash([2, 3]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(Math.round(sx) + 0.5, L.y0); ctx.lineTo(Math.round(sx) + 0.5, L.yB);
    ctx.moveTo(L.x0, Math.round(sy) + 0.5); ctx.lineTo(L.x1, Math.round(sy) + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = AMBER;
    ctx.beginPath(); ctx.arc(sx, sy, 2.5, 0, Math.PI * 2); ctx.fill();
    // readout box
    ctx.font = FONT_RO;
    const s1 = roTime(d.t) + '  ';
    const s2 = (d.c * 100).toFixed(1);
    const w1 = ctx.measureText(s1).width, w2 = ctx.measureText(s2).width;
    const bw = w1 + w2 + 12, bh = 17;
    let bx = sx + 12;
    if (bx + bw > L.x1 - 2) bx = sx - 12 - bw;
    if (bx < L.x0) bx = L.x0 + 2;
    let by = sy - 24;
    if (by < L.y0 + 2) by = sy + 10;
    if (by + bh > L.y1) by = Math.max(L.y0 + 2, L.y1 - bh - 2);
    ctx.fillStyle = '#141414';
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = '#555555';
    ctx.strokeRect(Math.round(bx) + 0.5, Math.round(by) + 0.5, bw, bh);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = DIM;
    ctx.fillText(s1, bx + 6, by + bh / 2 + 0.5);
    ctx.fillStyle = AMBER;
    ctx.fillText(s2, bx + 6 + w1, by + bh / 2 + 0.5);
    ctx.restore();
  }

  function leave() {
    const st = charts.get(canvas);
    if (st) blit(canvas, st);
  }

  canvas.addEventListener('mousemove', move);
  canvas.addEventListener('mouseleave', leave);
  return () => {
    canvas.removeEventListener('mousemove', move);
    canvas.removeEventListener('mouseleave', leave);
    canvas.style.cursor = prevCursor;
  };
}
