// PMT — main.js — boot, panel manager, command routing (core agent)

import { bus, state } from './bus.js';
import { initCommandLine } from './commandline.js';
import * as api from './api.js';
import * as fmt from './fmt.js';

import help from './panels/help.js';
import most, { srch } from './panels/most.js';
import mov from './panels/mov.js';
import wei from './panels/wei.js';
import news from './panels/news.js';
import watch from './panels/watch.js';
import pos from './panels/pos.js';
import tkt from './panels/tkt.js';
import des from './panels/des.js';
import gp from './panels/gp.js';
import book from './panels/book.js';

const REGISTRY = {
  HELP: help, MOST: most, MOV: mov, WEI: wei, N: news, W: watch,
  POS: pos, TKT: tkt, DES: des, GP: gp, BK: book, SRCH: srch,
};

const FKEY_ROW = [
  ['F1', 'HELP'], ['F2', 'MOST'], ['F3', 'MOV'], ['F4', 'WEI'], ['F5', 'N'],
  ['F6', 'W'], ['F7', 'POS'], ['F8', 'TKT'], ['F9', 'DES'], ['F10', 'GP'],
  ['', 'BK'],
];
const FKEY_FN = {
  F1: 'HELP', F2: 'MOST', F3: 'MOV', F4: 'WEI', F5: 'N',
  F6: 'W', F7: 'POS', F8: 'TKT', F9: 'DES', F10: 'GP',
};

const PANEL_IDS = [1, 2, 3, 4];
const QUOTE_MS = 10000;
const TAPE_N = 30;

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const $ = (sel, root) => (root || document).querySelector(sel);

const panels = {};
let active = 1;
let booted = false;

// ---------------------------------------------------------------- security

function setGlobalSecurity(mkt) {
  if (!mkt) return;
  state.lastSecurity = mkt;
  const ctx = document.getElementById('ctx-security');
  if (ctx) ctx.textContent = mkt.id + '  PRED MKT';
  bus.emit('security', mkt);
}

async function resolveSecurity(tok) {
  if (!tok) return null;
  if (typeof tok === 'object') return tok;
  const t = String(tok).trim();
  if (!t) return null;
  let m = null;
  try { m = api.resolve(t); } catch { /* noop */ }
  if (!m && /^[KP]:.+/i.test(t)) {
    try { m = await api.getMarket(t.toUpperCase()); } catch { /* noop */ }
  }
  return m || null;
}

// ------------------------------------------------------------ panel manager

function initPanels() {
  for (const i of PANEL_IDS) {
    const el = document.getElementById('panel-' + i);
    panels[i] = {
      id: i, el, body: $('.panel-body', el),
      fn: null, args: [], security: null,
      cleanup: null, timers: [], keys: [], gen: 0,
    };
    el.addEventListener('click', () => setActive(i));
    const hdr = $('.panel-hdr', el);
    if (hdr) hdr.addEventListener('dblclick', () => toggleZoom(i));
  }
}

function unloadPanel(p) {
  if (p.cleanup) { try { p.cleanup(); } catch (err) { console.error('PMT CLEANUP', err); } }
  p.cleanup = null;
  for (const t of p.timers) clearInterval(t);
  p.timers = [];
  p.keys = [];
}

function mountError(p, err) {
  console.error('PMT PANEL', err);
  const d = document.createElement('div');
  d.className = 'panel-msg neg';
  d.textContent = String((err && err.message) || err || 'PANEL ERROR').toUpperCase();
  p.body.innerHTML = '';
  p.body.appendChild(d);
}

function makeView(p, gen) {
  const view = {
    el: p.body,
    panelId: p.id,
    args: p.args.slice(),
    security: p.security,
    setTitle(t) { if (gen === p.gen) $('.p-title', p.el).textContent = String(t == null ? '' : t); },
    setStatus(s) { if (gen === p.gen) $('.p-status', p.el).textContent = String(s == null ? '' : s); },
    setSecurity(mkt) {
      if (gen !== p.gen || !mkt) return;
      p.security = mkt;
      view.security = mkt;
      $('.p-sec', p.el).textContent = mkt.ticker || mkt.id || '';
      setGlobalSecurity(mkt);
    },
    openFn(fn, args) { if (gen === p.gen) loadFn(p.id, fn, args || [], p.security); },
    onKey(fn) { if (gen === p.gen && typeof fn === 'function') p.keys.push(fn); },
    timer(fn, ms) {
      if (gen !== p.gen) return 0;
      const t = setInterval(() => { try { fn(); } catch (err) { console.error('PMT TIMER', err); } }, ms);
      p.timers.push(t);
      return t;
    },
  };
  return view;
}

function loadFn(panelId, fnName, args, security) {
  const p = panels[panelId];
  if (!p) return;
  const mod = REGISTRY[fnName];
  if (!mod) { bus.emit('status', 'INVALID FUNCTION'); return; }
  unloadPanel(p);
  const gen = ++p.gen;
  p.fn = fnName;
  p.args = (args || []).slice();
  p.security = security || null;
  $('.p-fn', p.el).textContent = fnName;
  $('.p-title', p.el).textContent = mod.title || '';
  $('.p-sec', p.el).textContent = p.security ? (p.security.ticker || p.security.id || '') : '';
  $('.p-status', p.el).textContent = '';
  p.body.innerHTML = '';

  if (mod.needsSecurity && !p.security) {
    p.body.innerHTML = '<div class="panel-msg">SPECIFY A SECURITY, E.G. GP K:KXELONMARS-99</div>';
    updateFkeys();
    return;
  }

  const view = makeView(p, gen);
  try {
    const ret = mod.mount(view);
    if (typeof ret === 'function') {
      if (gen === p.gen) p.cleanup = ret;
    } else if (ret && typeof ret.then === 'function') {
      ret.then(
        c => { if (gen === p.gen && typeof c === 'function') p.cleanup = c; },
        err => { if (gen === p.gen) mountError(p, err); }
      );
    }
  } catch (err) {
    mountError(p, err);
  }
  updateFkeys();
}

function setActive(id) {
  if (!panels[id]) return;
  const zoomed = PANEL_IDS.find(i => panels[i].el.classList.contains('zoom'));
  if (zoomed && zoomed !== id) {
    for (const i of PANEL_IDS) panels[i].el.classList.remove('zoom'); // never activate a hidden panel
  }
  active = id;
  for (const i of PANEL_IDS) panels[i].el.classList.toggle('active', i === id);
  updateFkeys();
}

function toggleZoom(id) {
  const p = panels[id];
  if (!p) return;
  const on = !p.el.classList.contains('zoom');
  for (const i of PANEL_IDS) panels[i].el.classList.remove('zoom');
  if (on) { p.el.classList.add('zoom'); setActive(id); }
}

// ------------------------------------------------------------- key routing

function dispatchToPanel(e) {
  const p = panels[active];
  if (!p) return;
  let used = false;
  for (const fn of p.keys.slice()) {
    try { if (fn(e)) used = true; } catch (err) { console.error('PMT KEY', err); }
  }
  if (used && typeof e.preventDefault === 'function') e.preventDefault();
}

function initKeys() {
  // F1–F10 — capture phase, always preventDefault (skip devtools-ish modifier combos)
  window.addEventListener('keydown', e => {
    const fk = FKEY_FN[e.key];
    if (!fk) return;
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    route({ fn: fk, args: [] });
  }, true);

  document.addEventListener('keydown', e => {
    if (e.ctrlKey && !e.altKey && !e.metaKey) {
      if (e.key >= '1' && e.key <= '4') { e.preventDefault(); setActive(Number(e.key)); return; }
      if (e.key === 'm' || e.key === 'M') { e.preventDefault(); toggleZoom(active); return; }
      return;
    }
    if (/^F\d+$/.test(e.key)) return; // handled in capture listener
    const ae = document.activeElement;
    if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable)) return;
    dispatchToPanel(e);
  });
}

// ---------------------------------------------------------- command routing

async function route(cmd) {
  if (!cmd || !cmd.fn) return;

  if (cmd.fn === '#ROW') {
    dispatchToPanel({ key: '#ROW', n: Number(cmd.args && cmd.args[0]) || 0 });
    return;
  }

  const mod = REGISTRY[cmd.fn];
  if (!mod) { bus.emit('status', 'INVALID FUNCTION'); return; }

  let sec = await resolveSecurity(cmd.security);
  if (cmd.security && !sec) {
    bus.emit('status', 'SECURITY NOT FOUND: ' + String(cmd.security).toUpperCase());
    return;
  }
  let args = (cmd.args || []).slice();

  if (mod.needsSecurity) {
    if (!sec && args.length) {
      const m = await resolveSecurity(args[0]);
      if (m) { sec = m; args = args.slice(1); }
      else if (/^[KP]:/i.test(String(args[0]))) {
        bus.emit('status', 'SECURITY NOT FOUND: ' + String(args[0]).toUpperCase());
        return;
      }
    }
    if (!sec) sec = panels[active].security || state.lastSecurity || null; // §3 fallback chain
  }
  if (cmd.fn === 'N' && sec && !args.length) args = [sec.id]; // N <security> → targeted news
  if (sec && sec !== state.lastSecurity) setGlobalSecurity(sec);
  loadFn(active, cmd.fn, args, sec);
}

// ------------------------------------------------------------------- fkeys

function buildFkeys() {
  const nav = document.getElementById('fkeys');
  if (!nav) return;
  nav.innerHTML = FKEY_ROW.map(([k, fn]) =>
    '<button class="fkey" type="button" data-fn="' + fn + '">' +
    (k ? '<b>' + k + '</b> ' : '') + fn + '</button>'
  ).join('');
  nav.addEventListener('click', e => {
    const b = e.target.closest('.fkey');
    if (b) route({ fn: b.dataset.fn, args: [] });
  });
}

function updateFkeys() {
  const cur = panels[active] && panels[active].fn;
  document.querySelectorAll('#fkeys .fkey').forEach(b =>
    b.classList.toggle('active', !!cur && b.dataset.fn === cur));
}

// ------------------------------------------------------------------ clocks

function tickClocks() {
  try {
    const ny = document.getElementById('clk-ny');
    const lon = document.getElementById('clk-lon');
    const tok = document.getElementById('clk-tok');
    if (ny) ny.textContent = fmt.clock('America/New_York');
    if (lon) lon.textContent = fmt.clock('Europe/London');
    if (tok) tok.textContent = fmt.clock('Asia/Tokyo');
    const d = document.getElementById('st-date');
    const now = Date.now();
    if (d) d.textContent = fmt.dt(now) + ' ' + fmt.ts(now);
  } catch { /* fmt not ready — retry next tick */ }
}

// ---------------------------------------------------------------- statusbar

let stTimer = null;
function initStatus() {
  bus.on('status', msg => {
    const el = document.getElementById('st-msg');
    if (!el) return;
    el.textContent = String(msg == null ? '' : msg);
    clearTimeout(stTimer);
    stTimer = setTimeout(() => { el.textContent = ''; }, 5000);
  });
}

function connSeg(name, s) {
  const ok = !!(s && s.ok);
  const ms = s && s.ms != null && isFinite(s.ms) ? Math.round(s.ms) + 'MS' : '—';
  return name + ' <b class="' + (ok ? 'ok' : 'bad') + '">●</b> ' + ms;
}

function renderConn() {
  const el = document.getElementById('st-conn');
  if (!el) return;
  let v = {}, sample = false;
  try { v = api.venues() || {}; sample = !!api.sampleData(); } catch { /* noop */ }
  el.innerHTML = connSeg('KALSHI', v.kalshi) + ' &nbsp; ' + connSeg('POLY', v.poly) +
    (sample ? ' &nbsp; <b class="sample-chip">SAMPLE DATA</b>' : '');
}

// -------------------------------------------------------------------- tape

function buildTape(universe) {
  const track = document.getElementById('tape-track');
  if (!track || !Array.isArray(universe)) return;
  const ks = [], ps = [];
  for (const m of universe) (m.venue === 'KALSHI' ? ks : ps).push(m);
  const items = [];
  for (let i = 0; items.length < TAPE_N && (i < ks.length || i < ps.length); i++) {
    if (i < ks.length) items.push(ks[i]);
    if (i < ps.length && items.length < TAPE_N) items.push(ps[i]);
  }
  if (!items.length) return;
  const html = items.map(m => {
    const c = m.chg || 0;
    const cl = c > 0 ? 'pos' : c < 0 ? 'neg' : 'flat';
    const ar = c > 0 ? '▲' : c < 0 ? '▼' : '·';
    return '<span class="tape-item" style="display:inline-block;margin-right:26px">' +
      '<span class="yellow">' + esc(m.ticker) + '</span> ' +
      '<span class="white">' + fmt.px(m.yes) + '</span> ' +
      '<span class="' + cl + '">' + ar + fmt.chg(c) + '</span></span>';
  }).join('');
  track.innerHTML = html + html; // duplicate 2× for seamless marquee loop
}

// -------------------------------------------------------------- quote loop

async function refreshQuotes() {
  try {
    const u = await api.getUniverse(true);
    bus.emit('quotes', u);
    buildTape(u);
    if (!booted && Array.isArray(u) && u.length) {
      booted = true;
      if (!state.lastSecurity) setGlobalSecurity(u[0]);
      const p4 = panels[4];
      if (p4 && p4.fn === 'GP' && !p4.security) loadFn(4, 'GP', [], u[0]); // default P4: GP of top market
    }
  } catch (err) {
    console.error('PMT QUOTES', err); // venue dots go .bad via venues(); keep trying
  }
  renderConn();
}

// -------------------------------------------------------------------- boot

function primeGpPanel() {
  const p = panels[4];
  if (!p) return;
  p.fn = 'GP';
  $('.p-fn', p.el).textContent = 'GP';
  $('.p-title', p.el).textContent = (gp && gp.title) || 'PRICE GRAPH';
  $('.p-sec', p.el).textContent = '';
  p.body.innerHTML = '<div class="panel-msg blink">WAIT…</div>';
}

function boot() {
  initPanels();
  buildFkeys();
  initStatus();
  initKeys();
  initCommandLine({ onCommand: route });

  tickClocks();
  setInterval(tickClocks, 1000);

  // default layout: P1 MOST, P2 WEI, P3 N, P4 GP (waits for universe → top market)
  loadFn(1, 'MOST', [], null);
  loadFn(2, 'WEI', [], null);
  loadFn(3, 'N', [], null);
  primeGpPanel();
  setActive(1);

  refreshQuotes();
  setInterval(refreshQuotes, QUOTE_MS);

  window.PMT = { api, bus, state };
  bus.emit('status', 'PMT TERMINAL READY');
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
else boot();
