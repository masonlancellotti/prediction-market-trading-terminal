// N — NEWS: Google News headlines via local proxy (list-panels agent)
import * as api from '../api.js';
import * as fmt from '../fmt.js';
import { bus } from '../bus.js';

const DEFAULT_Q = 'prediction markets OR kalshi OR polymarket';

const STOP = new Set(('will the a an of to in on at by be is are was were for or and nor but if then than as vs '
  + 'from with without this that these those it its into during before after above below over under how many '
  + 'much what who when which where why up down out off any all more most other some such only own same so '
  + 'too very can could would should may might must do does did not no yes').split(' '));

// first 6 meaningful words of a market title, minus stopwords
function keywords(title) {
  return String(title || '')
    .split(/[^A-Za-z0-9$.%-]+/)
    .filter(w => w.length > 1 && !STOP.has(w.toLowerCase()))
    .slice(0, 6)
    .join(' ');
}

function timeCell(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  return d.toDateString() === new Date().toDateString()
    ? fmt.ts(ts).slice(0, 5)   // HH:MM today
    : fmt.dt(ts).slice(0, 5);  // MM/DD otherwise
}

function mount(view) {
  const S = { items: [], sel: 0, dead: false, loaded: false, retry: 0, q: '', custom: false, tbody: null };
  const root = view.el;

  async function resolveQuery() {
    const args = (view.args || []).map(String).filter(Boolean);
    if (!args.length && view.security) {
      S.custom = true;
      return keywords(view.security.title) || DEFAULT_Q;
    }
    if (args.length) {
      S.custom = true;
      if (args.length === 1) {
        try { await api.getUniverse(); } catch (e) { /* resolve may still hit cache */ }
        let m = null;
        try { m = api.resolve(args[0]); } catch (e) { m = null; }
        if (m) return keywords(m.title) || args[0];
      }
      return args.join(' ');
    }
    return DEFAULT_Q;
  }

  function msg(text, neg, blink) {
    root.textContent = '';
    S.tbody = null;
    const d = document.createElement('div');
    d.className = 'panel-msg' + (neg ? ' neg' : '') + (blink ? ' blink' : '');
    d.textContent = text;
    root.appendChild(d);
  }

  function open(item) {
    if (item && item.link) window.open(item.link, '_blank', 'noopener');
  }

  function select(i, scroll = true) {
    if (!S.items.length || !S.tbody) return;
    i = Math.max(0, Math.min(S.items.length - 1, i));
    const cur = S.tbody.children[S.sel];
    if (cur) cur.classList.remove('sel');
    S.sel = i;
    const tr = S.tbody.children[i];
    if (tr) {
      tr.classList.add('sel');
      if (scroll) tr.scrollIntoView({ block: 'nearest' });
    }
  }

  function render() {
    const st = root.scrollTop;
    root.textContent = '';
    const sub = document.createElement('div');
    sub.className = 'dim';
    sub.textContent = 'Q: ' + S.q.toUpperCase() + '  ·  ' + S.items.length + ' ITEMS  ·  AS OF ' + fmt.ts(Date.now());
    root.appendChild(sub);
    if (!S.items.length) {
      const d = document.createElement('div');
      d.className = 'panel-msg';
      d.textContent = 'NO HEADLINES FOR "' + S.q.toUpperCase() + '"';
      root.appendChild(d);
      S.tbody = null;
      return;
    }
    const tbl = document.createElement('table');
    tbl.className = 'tbl';
    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    [['TIME', '8ch'], ['SOURCE', '15ch'], ['HEADLINE', null]].forEach(([h, w]) => {
      const th = document.createElement('th');
      th.textContent = h;
      if (w) th.style.width = w;
      hr.appendChild(th);
    });
    thead.appendChild(hr);
    tbl.appendChild(thead);
    const tb = document.createElement('tbody');
    S.items.forEach((it, i) => {
      const tr = document.createElement('tr');
      tr.className = 'headline' + (i === S.sel ? ' sel' : '');
      const td1 = document.createElement('td');
      td1.className = 'dim';
      td1.textContent = timeCell(it.ts);
      const td2 = document.createElement('td');
      td2.className = 'cyan';
      td2.textContent = fmt.trunc(it.source || '—', 13);
      const td3 = document.createElement('td');
      td3.className = 'white';
      td3.textContent = fmt.trunc(it.title || '', 110); // headlines keep natural case
      tr.appendChild(td1); tr.appendChild(td2); tr.appendChild(td3);
      tr.addEventListener('click', () => { select(i, false); open(it); });
      tb.appendChild(tr);
    });
    tbl.appendChild(tb);
    root.appendChild(tbl);
    S.tbody = tb;
    root.scrollTop = st;
  }

  async function load(initial) {
    if (S.dead) return;
    if (initial) msg('WAIT…', false, true);
    try {
      if (!S.q) {
        S.q = await resolveQuery();
        if (S.custom) view.setTitle('NEWS — ' + fmt.trunc(S.q.toUpperCase(), 26));
      }
      const items = await api.getNews(S.q);
      if (S.dead) return;
      S.items = (items || []).slice().sort((a, b) => (b.ts || 0) - (a.ts || 0));
      if (S.sel >= S.items.length) S.sel = Math.max(0, S.items.length - 1);
      S.loaded = true;
      render();
      if (view.setStatus) view.setStatus(fmt.ts(Date.now()));
    } catch (e) {
      if (S.dead) return;
      if (!S.loaded) {
        msg('DATA UNAVAILABLE — RETRYING', true);
        clearTimeout(S.retry);
        S.retry = setTimeout(() => load(true), 15000);
      } else if (view.setStatus) view.setStatus('STALE');
    }
  }

  view.onKey(e => {
    const k = e.key;
    if (k === '#ROW') {
      const n = parseInt(e.n, 10);
      if (n >= 1 && n <= S.items.length) select(n - 1);
      else bus.emit('status', 'NO ROW ' + e.n);
      return true;
    }
    if (k === 'ArrowDown' || k === 'ArrowUp') {
      select(S.sel + (k === 'ArrowDown' ? 1 : -1));
      return true;
    }
    if (k === 'Home') { select(0); return true; }
    if (k === 'End') { select(S.items.length - 1); return true; }
    if (k === 'Enter') { open(S.items[S.sel]); return true; }
    return false;
  });

  load(true);
  view.timer(() => load(false), 120000);
  return () => { S.dead = true; clearTimeout(S.retry); };
}

export default { fn: 'N', title: 'NEWS', needsSecurity: false, mount };
