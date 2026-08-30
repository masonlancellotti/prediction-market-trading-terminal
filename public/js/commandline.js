// PMT — commandline.js — the command line (core agent)
// Grammar: FN | FN <arg…> | <security> FN | bare security → DES | 1–99 → #ROW | else → SRCH <raw>
// Owns #cmdline, #autocomplete, #go-hint. Autocomplete, history, global typing capture, GO flash.

import { bus } from './bus.js';
import * as api from './api.js';
import * as fmt from './fmt.js';

const FNS = [
  ['HELP', 'TERMINAL GUIDE'],
  ['MOST', 'MOST ACTIVE'],
  ['MOV',  'MOVERS'],
  ['WEI',  'MARKET OVERVIEW'],
  ['N',    'NEWS'],
  ['W',    'WATCHLIST'],
  ['POS',  'POSITIONS'],
  ['TKT',  'ORDER TICKET'],
  ['DES',  'DESCRIPTION'],
  ['GP',   'PRICE GRAPH'],
  ['BK',   'ORDER BOOK'],
  ['SRCH', 'SEARCH'],
];
const ALIAS = { ALLQ: 'BK' };          // §3: ALLQ answers to the order book
const RAW_ARG_FNS = { N: 1, SRCH: 1 }; // raw string preserved for search/news
const HIST_KEY = 'pmt_cmdhist';
const HIST_MAX = 50;
const SEC_MAX = 8;

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function fnOf(tok) {
  const t = ALIAS[tok] || tok;
  return FNS.some(f => f[0] === t) ? t : null;
}

function isSecurityToken(t) {
  if (/^[KP]:.+/.test(t)) return true;
  try { return !!api.resolve(t); } catch { return false; }
}

// Parse a raw command. Returns { fn, args, security (token string|null), raw }.
function parse(raw) {
  const trimmed = raw.trim();
  const rawToks = trimmed.split(/\s+/);
  const up = rawToks.map(t => t.toUpperCase());

  if (up.length === 1 && /^[1-9][0-9]?$/.test(up[0]))
    return { fn: '#ROW', args: [Number(up[0])], security: null, raw: trimmed };

  const fn0 = fnOf(up[0]);
  if (fn0) {
    const args = RAW_ARG_FNS[fn0] ? rawToks.slice(1) : up.slice(1);
    return { fn: fn0, args, security: null, raw: trimmed };
  }

  const fnL = up.length === 2 ? fnOf(up[1]) : null;   // <security> FN (Bloomberg order)
  if (fnL && isSecurityToken(up[0]))
    return { fn: fnL, args: [], security: up[0], raw: trimmed };

  if (up.length === 1 && isSecurityToken(up[0]))
    return { fn: 'DES', args: [], security: up[0], raw: trimmed };

  return { fn: 'SRCH', args: [trimmed], security: null, raw: trimmed };
}

export function initCommandLine({ onCommand }) {
  const input = document.getElementById('cmdline');
  const acEl = document.getElementById('autocomplete');
  const goEl = document.getElementById('go-hint');
  if (!input || !acEl) { console.error('PMT CMDLINE: missing #cmdline/#autocomplete'); return; }

  let universe = [];
  let hist = loadHist();
  let histIdx = null;   // null = not navigating history
  let acItems = [];
  let acSel = -1;       // -1 = free text (no row selected)

  bus.on('quotes', u => {
    if (Array.isArray(u)) { universe = u; return; }
    try { api.getUniverse().then(x => { if (Array.isArray(x)) universe = x; }).catch(() => {}); } catch { /* noop */ }
  });

  // ---- history ----
  function loadHist() {
    try {
      const a = JSON.parse(localStorage.getItem(HIST_KEY) || '[]');
      return Array.isArray(a) ? a.filter(x => typeof x === 'string').slice(-HIST_MAX) : [];
    } catch { return []; }
  }
  function pushHist(raw) {
    if (hist[hist.length - 1] === raw) return;
    hist.push(raw);
    if (hist.length > HIST_MAX) hist = hist.slice(-HIST_MAX);
    try { localStorage.setItem(HIST_KEY, JSON.stringify(hist)); } catch { /* noop */ }
  }
  function histNav(dir) {
    if (!hist.length) return;
    if (dir < 0) {
      histIdx = histIdx === null ? hist.length - 1 : Math.max(0, histIdx - 1);
    } else {
      if (histIdx === null) return;
      histIdx += 1;
      if (histIdx >= hist.length) { histIdx = null; input.value = ''; closeAC(); return; }
    }
    input.value = hist[histIdx];
    closeAC();
  }

  // ---- autocomplete ----
  function acCompute() {
    const raw = input.value;
    const trimmed = raw.trim();
    if (!trimmed) return [];
    const toks = trimmed.split(/\s+/);
    const up = toks.map(t => t.toUpperCase());
    const endsSpace = /\s$/.test(raw);
    const items = [];
    let secQ = '';

    if (up.length === 1 && !(endsSpace && fnOf(up[0]))) {
      for (const [fn, title] of FNS) if (fn.startsWith(up[0])) items.push({ type: 'fn', fn, title });
      secQ = up[0];
    } else if (fnOf(up[0])) {
      secQ = up.slice(1).join(' ');
    } else {
      secQ = up.join(' ');
    }

    if (secQ) {
      const starts = [], tkInc = [], tiInc = [];
      for (const m of universe) {
        const tk = String(m.ticker || '').toUpperCase();
        if (tk.startsWith(secQ)) { starts.push(m); if (starts.length >= SEC_MAX) break; continue; }
        if (tk.includes(secQ)) { if (tkInc.length < SEC_MAX) tkInc.push(m); continue; }
        if (tiInc.length < SEC_MAX && String(m.title || '').toUpperCase().includes(secQ)) tiInc.push(m);
      }
      for (const m of starts.concat(tkInc, tiInc).slice(0, SEC_MAX)) items.push({ type: 'sec', mkt: m });
    }
    return items;
  }

  function acRender() {
    if (!acItems.length) { closeAC(); return; }
    acEl.innerHTML = acItems.map((it, i) => {
      if (it.type === 'fn')
        return '<div class="ac-row ac-fn" data-i="' + i + '"><b class="amber">' + it.fn + '</b> <span class="dim">' + it.title + '</span></div>';
      const m = it.mkt;
      const badge = m.venue === 'KALSHI' ? '<span class="badge-k">K</span>' : '<span class="badge-p">P</span>';
      let title = String(m.title || '');
      try { title = fmt.trunc(title, 46); } catch { title = title.slice(0, 46); }
      return '<div class="ac-row ac-sec" data-i="' + i + '">' + badge +
        ' <span class="yellow">' + esc(m.ticker) + '</span> <span class="dim">' + esc(title) + '</span></div>';
    }).join('');
    acEl.classList.remove('hidden');
    acPaint();
  }
  function acPaint() {
    const rows = acEl.children;
    for (let i = 0; i < rows.length; i++) rows[i].classList.toggle('sel', i === acSel);
  }
  function refreshAC() {
    acItems = acCompute();
    acSel = -1;
    acRender();
  }
  function closeAC() {
    acItems = [];
    acSel = -1;
    acEl.classList.add('hidden');
    acEl.innerHTML = '';
  }
  const acOpen = () => !acEl.classList.contains('hidden') && acItems.length > 0;

  // Turn a selected autocomplete row into a full command string.
  function compose(it) {
    const toks = input.value.trim().split(/\s+/);
    if (it.type === 'fn') { toks[0] = it.fn; return toks.join(' '); }
    const fn0 = fnOf((toks[0] || '').toUpperCase());
    return fn0 ? fn0 + ' ' + it.mkt.id : it.mkt.id;
  }

  // ---- execute ----
  function execute(raw) {
    raw = String(raw || '').trim();
    if (!raw) return;
    pushHist(raw);
    histIdx = null;
    try { fmt.flash(input, 1); if (goEl) fmt.flash(goEl, 1); } catch { /* noop */ }   // <GO> green flash
    const parsed = parse(raw);
    input.value = '';
    closeAC();
    try {
      const r = onCommand(parsed);
      if (r && typeof r.catch === 'function') r.catch(err => console.error('PMT CMD', err));
    } catch (err) { console.error('PMT CMD', err); }
  }

  // ---- input events ----
  input.addEventListener('input', () => { histIdx = null; refreshAC(); });
  input.addEventListener('focus', () => { if (input.value.trim()) refreshAC(); });
  input.addEventListener('blur', () => closeAC());

  input.addEventListener('keydown', e => {
    const histOk = () => input.value.trim() === '' || histIdx !== null; // history nav at empty input only
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (acOpen()) { acSel = Math.min(acItems.length - 1, acSel + 1); acPaint(); }
      else if (histOk()) histNav(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (acOpen()) { acSel = acSel === -1 ? acItems.length - 1 : Math.max(-1, acSel - 1); acPaint(); }
      else if (histOk()) histNav(-1);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const it = acOpen() ? acItems[acSel >= 0 ? acSel : 0] : null;
      if (it) {
        input.value = compose(it) + (it.type === 'fn' ? ' ' : '');
        histIdx = null;
        refreshAC();
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const it = acOpen() && acSel >= 0 ? acItems[acSel] : null;
      execute(it ? compose(it) : input.value);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      if (acOpen()) closeAC();
      else { input.value = ''; histIdx = null; }
    }
  });

  // mousedown (not click) so the input never loses focus
  acEl.addEventListener('mousedown', e => {
    e.preventDefault();
    const row = e.target.closest('.ac-row');
    if (!row) return;
    const it = acItems[Number(row.dataset.i)];
    if (it) execute(compose(it));
  });

  if (goEl) goEl.addEventListener('click', () => execute(input.value));

  // ---- global typing capture ----
  // keypress fires only for printable keys and is cancelled when a panel key
  // handler preventDefault()s the preceding keydown — exactly the priority we want.
  document.addEventListener('keypress', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    if (!e.key || e.key.length !== 1) return;
    const ae = document.activeElement;
    if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable)) return;
    e.preventDefault();
    input.focus();
    input.value += e.key;
    histIdx = null;
    refreshAC();
  });

  input.focus();
}
