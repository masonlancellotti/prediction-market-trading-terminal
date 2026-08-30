// MOST — MOST ACTIVE panel + shared market-list engine + SRCH module (list-panels agent)
import * as api from '../api.js';
import * as fmt from '../fmt.js';
import { bus, state } from '../bus.js';

export const CATEGORIES = ['POLITICS', 'ECONOMICS', 'FINANCIALS', 'CRYPTO', 'SPORTS',
  'ENTERTAINMENT', 'SCI/TECH', 'WORLD', 'COMPANIES', 'CLIMATE', 'HEALTH', 'OTHER'];

// canonical category from user text; exact > prefix > substring, null when no match
export function matchCategory(txt) {
  if (!txt) return null;
  const t = String(txt).toUpperCase().replace(/[^A-Z/&]/g, '');
  if (!t) return null;
  return CATEGORIES.find(c => c === t)
    || CATEGORIES.find(c => c.startsWith(t))
    || CATEGORIES.find(c => c.includes(t))
    || null;
}

export function badge(venue) {
  const s = document.createElement('span');
  const k = venue === 'KALSHI';
  s.className = k ? 'badge-k' : 'badge-p';
  s.textContent = k ? 'K' : 'P';
  return s;
}

// display title: question, plus outcome subtitle when it adds information
export function titleOf(m) {
  let t = m.title || '';
  if (m.subtitle && m.subtitle !== t && !t.includes(m.subtitle)) t += ' · ' + m.subtitle;
  return t;
}

// ---- reusable column factories -------------------------------------------
export const C = {
  idx: () => ({ h: '#', w: '4ch', cls: 'num', get: (m, i) => ({ t: String(i + 1), c: 'dim' }) }),
  venue: (pick) => ({ h: 'V', w: '3ch', get: m => ({ el: badge((pick ? pick(m) : m).venue) }) }),
  ticker: (w) => ({ h: 'TICKER', w: w ? w + 'ch' : null, get: m => ({ t: fmt.trunc(m.ticker || '', w ? w - 1 : 26), c: 'yellow' }) }),
  title: (n) => ({ h: 'TITLE', get: m => ({ t: fmt.trunc(titleOf(m), n || 48), c: 'white' }) }),
  last: () => ({ h: 'LAST', w: '7ch', cls: 'num', flash: true, get: m => ({ t: fmt.px(m.yes), c: 'white' }) }),
  chg: () => ({ h: 'CHG', w: '7ch', cls: 'num', get: m => ({ t: fmt.chg(m.chg || 0), c: fmt.cls(m.chg || 0) }) }),
  chgPct: () => ({
    h: 'CHG%', w: '8ch', cls: 'num',
    get: m => ({ t: m.prev != null && m.prev > 0.001 ? fmt.pct((m.chg || 0) / m.prev) : '—', c: fmt.cls(m.chg || 0) })
  }),
  bid: () => ({ h: 'BID', w: '7ch', cls: 'num', get: m => ({ t: fmt.px(m.bid), c: 'white' }) }),
  ask: () => ({ h: 'ASK', w: '7ch', cls: 'num', get: m => ({ t: fmt.px(m.ask), c: 'white' }) }),
  vol24: () => ({ h: 'VOL24H', w: '8ch', cls: 'num', get: m => ({ t: fmt.vol(m.vol24 || 0), c: 'white' }) }),
};

// ---- shared list engine ---------------------------------------------------
// cfg: { load()->rows, cols, footer?(rows), empty?, keys?{K:fn(row)}, onEnter?(row),
//        rowId?(r), rowPx?(r), rowMkt?(r), live?=true }
// Renders a selectable .tbl in view.el, re-renders on 'quotes' with fmt.flash on
// changed prices (prev-price map by id), keyboard nav per SPEC §8, retry on error.
// Returns { refresh, select, cleanup } — panel mounts return .cleanup.
export function mountList(view, cfg) {
  const S = { rows: [], sel: 0, prev: new Map(), seq: 0, dead: false, retry: 0, loaded: false, tbody: null };
  const rid = cfg.rowId || (r => r.id);
  const rpx = cfg.rowPx || (r => r.yes);
  const mktOf = cfg.rowMkt || (r => r);

  const wrap = document.createElement('div');
  view.el.appendChild(wrap);

  function msg(text, neg, blink) {
    wrap.textContent = '';
    const d = document.createElement('div');
    d.className = 'panel-msg' + (neg ? ' neg' : '') + (blink ? ' blink' : '');
    d.textContent = text;
    wrap.appendChild(d);
  }

  function applyCell(td, v) {
    if (v == null) { td.textContent = '—'; return; }
    if (typeof v === 'object') {
      if (v.el) td.appendChild(v.el); else td.textContent = v.t == null ? '—' : v.t;
      if (v.c) td.classList.add(v.c);
    } else td.textContent = String(v);
  }

  function render() {
    const scroller = view.el;
    const st = scroller.scrollTop;
    if (!S.rows.length) { S.tbody = null; msg(cfg.empty || 'NO DATA'); return; }
    const tbl = document.createElement('table');
    tbl.className = 'tbl';
    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    for (const c of cfg.cols) {
      const th = document.createElement('th');
      th.textContent = c.h;
      if (c.w) th.style.width = c.w;
      if (c.cls) th.className = c.cls;
      hr.appendChild(th);
    }
    thead.appendChild(hr);
    tbl.appendChild(thead);
    const tb = document.createElement('tbody');
    S.rows.forEach((r, i) => {
      const tr = document.createElement('tr');
      if (i === S.sel) tr.classList.add('sel');
      for (const c of cfg.cols) {
        const td = document.createElement('td');
        if (c.cls) td.className = c.cls;
        applyCell(td, c.get(r, i));
        if (c.flash) td.dataset.fl = '1';
        tr.appendChild(td);
      }
      tr.addEventListener('click', () => select(i, false));
      tr.addEventListener('dblclick', () => openRow(r));
      tb.appendChild(tr);
    });
    tbl.appendChild(tb);
    wrap.textContent = '';
    wrap.appendChild(tbl);
    if (cfg.footer) {
      const f = document.createElement('div');
      f.className = 'dim';
      f.textContent = cfg.footer(S.rows);
      wrap.appendChild(f);
    }
    // price flashes vs previous snapshot (keyed by row id)
    const prev = S.prev, next = new Map();
    S.rows.forEach((r, i) => {
      const id = rid(r), p = rpx(r);
      if (id == null) return;
      next.set(id, p);
      if (p == null) return;
      const old = prev.get(id);
      if (prev.size && old != null && old !== p) {
        const td = tb.children[i].querySelector('[data-fl]');
        if (td) fmt.flash(td, p > old ? 'up' : 'dn');
      }
    });
    S.prev = next;
    S.tbody = tb;
    scroller.scrollTop = st;
  }

  function select(i, scroll = true) {
    if (!S.rows.length) return;
    i = Math.max(0, Math.min(S.rows.length - 1, i));
    if (S.tbody) {
      const cur = S.tbody.children[S.sel];
      if (cur) cur.classList.remove('sel');
    }
    S.sel = i;
    if (S.tbody) {
      const tr = S.tbody.children[i];
      if (tr) {
        tr.classList.add('sel');
        if (scroll) tr.scrollIntoView({ block: 'nearest' });
      }
    }
  }

  function openRow(r) {
    if (!r) return;
    if (cfg.onEnter) return cfg.onEnter(r);
    const m = mktOf(r);
    if (!m || m._stub || !m.id) { bus.emit('status', 'MARKET UNAVAILABLE'); return; }
    view.setSecurity(m);
    view.openFn('DES');
  }

  function addRow(r) {
    if (!r) return;
    const m = mktOf(r);
    if (!m || m._stub || !m.id) return;
    if (state.isWatched(m.id)) { bus.emit('status', 'ALREADY IN W: ' + m.ticker); return; }
    state.addWatch(m.id);
    bus.emit('status', 'ADDED TO W: ' + m.ticker);
  }

  async function refresh(initial) {
    const q = ++S.seq;
    if (initial) msg('WAIT…', false, true);
    const selId = S.rows[S.sel] ? rid(S.rows[S.sel]) : null;
    try {
      const rows = await cfg.load();
      if (S.dead || q !== S.seq) return;
      clearTimeout(S.retry);
      S.rows = rows || [];
      let ni = selId != null ? S.rows.findIndex(r => rid(r) === selId) : -1;
      if (ni < 0) ni = Math.max(0, Math.min(S.sel, S.rows.length - 1));
      S.sel = ni;
      S.loaded = true;
      render();
      if (view.setStatus) view.setStatus(fmt.ts(Date.now()));
    } catch (e) {
      if (S.dead || q !== S.seq) return;
      if (!S.loaded) {
        msg('DATA UNAVAILABLE — RETRYING', true);
        clearTimeout(S.retry);
        S.retry = setTimeout(() => refresh(true), 5000);
      } else if (view.setStatus) view.setStatus('STALE');
    }
  }

  view.onKey(e => {
    const k = e.key;
    if (k === '#ROW') {
      const n = parseInt(e.n, 10);
      if (n >= 1 && n <= S.rows.length) select(n - 1);
      else bus.emit('status', 'NO ROW ' + e.n);
      return true;
    }
    if (k === 'ArrowDown' || k === 'ArrowUp') {
      select(S.sel + (k === 'ArrowDown' ? 1 : -1));
      return true;
    }
    if (k === 'PageDown' || k === 'PageUp') {
      select(S.sel + (k === 'PageDown' ? 15 : -15));
      return true;
    }
    if (k === 'Home') { select(0); return true; }
    if (k === 'End') { select(S.rows.length - 1); return true; }
    if (k === 'Enter') { openRow(S.rows[S.sel]); return true; }
    if (typeof k === 'string' && k.length === 1) {
      const K = k.toUpperCase();
      if (cfg.keys && cfg.keys[K]) { cfg.keys[K](S.rows[S.sel]); return true; }
      if (K === 'A') { addRow(S.rows[S.sel]); return true; }
    }
    return false;
  });

  const onQ = () => refresh(false);
  if (cfg.live !== false) bus.on('quotes', onQ);
  refresh(true);

  return {
    refresh: () => refresh(false),
    select,
    cleanup: () => {
      S.dead = true;
      clearTimeout(S.retry);
      if (cfg.live !== false) bus.off('quotes', onQ);
    },
  };
}

// ---- MOST panel ------------------------------------------------------------
function mostMount(view) {
  const args = view.args || [];
  let cat = null;
  if (args.length) {
    cat = matchCategory(args[0]);
    if (!cat) {
      const d = document.createElement('div');
      d.className = 'panel-msg neg';
      d.textContent = 'UNKNOWN CATEGORY: ' + String(args[0]).toUpperCase();
      const l = document.createElement('div');
      l.className = 'panel-msg';
      l.textContent = CATEGORIES.join(' · ');
      view.el.appendChild(d);
      view.el.appendChild(l);
      return;
    }
    view.setTitle('MOST ACTIVE — ' + cat);
  }
  const ctl = mountList(view, {
    load: async () => {
      const u = await api.getUniverse();
      return (cat ? u.filter(m => m.category === cat) : u).slice(0, 40);
    },
    cols: [C.idx(), C.venue(), C.ticker(14), C.title(48), C.last(), C.chg(), C.vol24()],
    footer: rows => rows.length + ' MKTS  VOL24 ' + fmt.money(rows.reduce((s, m) => s + (m.vol24 || 0), 0)),
    empty: cat ? 'NO ACTIVE MARKETS IN ' + cat : 'NO ACTIVE MARKETS',
  });
  return ctl.cleanup;
}

export default { fn: 'MOST', title: 'MOST ACTIVE', needsSecurity: false, mount: mostMount };

// ---- SRCH panel (shares the table renderer) --------------------------------
function srchMount(view) {
  const q = (view.args || []).join(' ').trim();
  if (!q) {
    const d = document.createElement('div');
    d.className = 'panel-msg';
    d.textContent = 'ENTER SEARCH TEXT — E.G. SRCH BITCOIN';
    view.el.appendChild(d);
    return;
  }
  const sub = document.createElement('div');
  sub.className = 'dim';
  sub.textContent = 'QUERY: ' + q.toUpperCase();
  view.el.appendChild(sub);

  let cache = null; // search once; on quotes just re-mark prices from universe
  const ctl = mountList(view, {
    load: async () => {
      if (!cache) cache = (await api.search(q)) || [];
      else cache = cache.map(m => api.resolve(m.id) || m);
      return cache.slice(0, 30);
    },
    cols: [C.idx(), C.venue(), C.ticker(14), C.title(48), C.last(), C.chg(), C.vol24()],
    footer: rows => rows.length + ' RESULTS',
    empty: 'NO MATCHES FOR "' + q.toUpperCase() + '"',
  });
  return ctl.cleanup;
}

export const srch = { fn: 'SRCH', title: 'SEARCH RESULTS', needsSecurity: false, mount: srchMount };
