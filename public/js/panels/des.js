// PMT panels/des.js — DES: DESCRIPTION (detail-panels agent).
// Header block, quote strip, stats, RULES (scroll), RELATED same-event markets
// (top 6 by vol24, Enter navigates), btnbar GP/BK/TKT/+W (keys G/B/T/A).
// Live refresh on 'quotes'.

import * as api from '../api.js';
import * as fmt from '../fmt.js';
import { bus, state } from '../bus.js';

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const badge = v => v === 'KALSHI'
  ? '<span class="badge-k">K</span>' : '<span class="badge-p">P</span>';

function rulesText(m) {
  if (!m) return '';
  const x = m.meta || {};
  const raw = m.raw || m.src || {};
  return m.rules || m.rules_primary || m.description ||
    x.rules || x.rulesPrimary || x.rules_primary || x.description ||
    raw.rules_primary || raw.description || '';
}

export default {
  fn: 'DES',
  title: 'DESCRIPTION',
  needsSecurity: true,
  mount(view) {
    let mkt = typeof view.security === 'string' ? api.resolve(view.security) : view.security;
    if (!mkt) {
      view.el.innerHTML = '<div class="panel-msg">SPECIFY A SECURITY, E.G. DES K:KXELONMARS-99</div>';
      return;
    }

    let related = [];
    let sel = 0;
    const yesSeen = {}; // id -> last seen yes (for flash on quotes)

    const rt = rulesText(mkt);
    view.el.innerHTML =
      '<div style="padding:4px 6px;">' +
        '<div class="white" style="font-size:15px;font-weight:bold;line-height:1.25;">' + esc(mkt.title) + '</div>' +
        (mkt.subtitle ? '<div class="dim" style="font-size:12px;">' + esc(mkt.subtitle) + '</div>' : '') +
        '<div style="margin:2px 0 4px;">' +
          '<span class="yellow">' + esc(mkt.ticker) + '</span> ' + badge(mkt.venue) +
          '&nbsp; <span class="amber">' + esc(mkt.category || 'OTHER') + '</span>' +
          '&nbsp; <span class="dim">CLOSES ' + (mkt.close ? fmt.dt(mkt.close) : '—') + '</span>' +
        '</div>' +
        '<div class="hline"></div>' +
        '<div style="display:flex;align-items:center;gap:12px;margin:5px 0;">' +
          '<span class="mono-lg" data-q="last">' + fmt.px(mkt.yes) + '</span>' +
          '<div class="kv c4" style="flex:1;">' +
            '<span class="dim">BID</span><span data-q="bid">' + fmt.px(mkt.bid) + '</span>' +
            '<span class="dim">ASK</span><span data-q="ask">' + fmt.px(mkt.ask) + '</span>' +
            '<span class="dim">PREV</span><span data-q="prev">' + fmt.px(mkt.prev) + '</span>' +
            '<span class="dim">CHG</span><span data-q="chg" class="' + fmt.cls(mkt.chg) + '">' + fmt.chg(mkt.chg || 0) + '</span>' +
          '</div>' +
        '</div>' +
        '<div class="kv c4" style="margin:2px 0 4px;">' +
          '<span class="dim">VOL24H</span><span data-q="vol24">' + fmt.vol(mkt.vol24 || 0) + '</span>' +
          '<span class="dim">VOL TOTAL</span><span data-q="vol">' + fmt.vol(mkt.vol || 0) + '</span>' +
          '<span class="dim">OPEN INT</span><span data-q="oi">' + fmt.vol(mkt.oi || 0) + '</span>' +
          '<span class="dim">LIQ</span><span data-q="liq">' + fmt.money(mkt.liq || 0) + '</span>' +
        '</div>' +
        '<div class="section-hdr">RULES</div>' +
        '<div class="dim" data-des="rules" style="max-height:132px;overflow-y:auto;white-space:pre-wrap;font-size:12px;line-height:1.35;">' +
          (rt ? esc(rt) : 'NO RULES TEXT AVAILABLE') +
        '</div>' +
        '<div class="section-hdr" style="margin-top:4px;">RELATED</div>' +
        '<div data-des="rel"><div class="dim blink" style="font-size:12px;">WAIT…</div></div>' +
        '<div class="btnbar" data-des="bar" style="margin-top:6px;">' +
          '<button class="btn" data-a="GP">GP</button>' +
          '<button class="btn" data-a="BK">BK</button>' +
          '<button class="btn" data-a="TKT">TKT</button>' +
          '<button class="btn" data-a="W">+W</button>' +
        '</div>' +
      '</div>';

    const relBox = view.el.querySelector('[data-des="rel"]');

    function setQ(f, v) {
      const el = view.el.querySelector('[data-q="' + f + '"]');
      if (el) el.textContent = v;
    }

    function act(a) {
      if (a === 'W') {
        if (state.isWatched && state.isWatched(mkt.id)) {
          bus.emit('status', 'ALREADY IN W: ' + mkt.ticker);
        } else {
          state.addWatch(mkt.id);
          bus.emit('status', 'ADDED TO W: ' + mkt.ticker);
        }
      } else {
        view.openFn(a); // GP | BK | TKT
      }
    }

    view.el.querySelector('[data-des="bar"]').addEventListener('click', ev => {
      const b = ev.target.closest('button');
      if (b) act(b.dataset.a);
    });

    relBox.addEventListener('click', ev => {
      const tr = ev.target.closest('tr[data-i]');
      if (!tr) return;
      sel = +tr.dataset.i;
      paintSel();
      openSel();
    });

    function paintSel() {
      relBox.querySelectorAll('tr[data-i]').forEach(tr =>
        tr.classList.toggle('sel', +tr.dataset.i === sel));
    }

    function openSel() {
      const m = related[sel];
      if (!m) return;
      view.setSecurity(m);
      view.openFn('DES');
    }

    function renderRelated(flashes) {
      if (!related.length) {
        relBox.innerHTML = '<div class="dim" style="font-size:12px;">NO RELATED MARKETS</div>';
        return;
      }
      let htm = '<table class="tbl"><thead><tr>' +
        '<th style="width:22px;">V</th>' +
        '<th style="width:118px;">TICKER</th>' +
        '<th>MARKET</th>' +
        '<th class="num" style="width:50px;">LAST</th>' +
        '<th class="num" style="width:50px;">CHG</th>' +
        '<th class="num" style="width:58px;">VOL24H</th>' +
        '</tr></thead><tbody>';
      related.forEach((m, i) => {
        htm += '<tr data-i="' + i + '"' + (i === sel ? ' class="sel"' : '') + '>' +
          '<td>' + badge(m.venue) + '</td>' +
          '<td class="yellow">' + esc(fmt.trunc(m.ticker, 16)) + '</td>' +
          '<td class="dim">' + esc(fmt.trunc(m.subtitle || m.title, 38)) + '</td>' +
          '<td class="num white" data-last="' + esc(m.id) + '">' + fmt.px(m.yes) + '</td>' +
          '<td class="num ' + fmt.cls(m.chg) + '">' + fmt.chg(m.chg || 0) + '</td>' +
          '<td class="num dim">' + fmt.vol(m.vol24 || 0) + '</td>' +
          '</tr>';
      });
      relBox.innerHTML = htm + '</tbody></table>';
      if (flashes) {
        for (const [id, dir] of flashes) {
          const td = relBox.querySelector('[data-last="' + id + '"]');
          if (td) fmt.flash(td, dir);
        }
      }
    }

    async function loadRelated() {
      try {
        const uni = await api.getUniverse();
        related = (uni || [])
          .filter(m => m.id !== mkt.id && m.event && mkt.event && m.event === mkt.event)
          .sort((a, b) => (b.vol24 || 0) - (a.vol24 || 0))
          .slice(0, 6);
        if (sel >= related.length) sel = Math.max(0, related.length - 1);
        for (const m of related) yesSeen[m.id] = m.yes;
        renderRelated();
      } catch (e) {
        relBox.innerHTML = '<div class="dim" style="font-size:12px;">RELATED UNAVAILABLE</div>';
      }
    }

    function onQuotes() {
      const fresh = api.resolve(mkt.id);
      if (fresh) {
        const prevYes = mkt.yes;
        mkt = fresh;
        setQ('last', fmt.px(mkt.yes));
        setQ('bid', fmt.px(mkt.bid));
        setQ('ask', fmt.px(mkt.ask));
        setQ('prev', fmt.px(mkt.prev));
        const chgEl = view.el.querySelector('[data-q="chg"]');
        if (chgEl) { chgEl.textContent = fmt.chg(mkt.chg || 0); chgEl.className = fmt.cls(mkt.chg); }
        setQ('vol24', fmt.vol(mkt.vol24 || 0));
        setQ('vol', fmt.vol(mkt.vol || 0));
        setQ('oi', fmt.vol(mkt.oi || 0));
        setQ('liq', fmt.money(mkt.liq || 0));
        if (prevYes != null && mkt.yes != null && mkt.yes !== prevYes) {
          const el = view.el.querySelector('[data-q="last"]');
          if (el) fmt.flash(el, mkt.yes - prevYes);
        }
      }
      if (related.length) {
        const flashes = [];
        related = related.map(m => {
          const f = api.resolve(m.id) || m;
          if (yesSeen[m.id] != null && f.yes != null && f.yes !== yesSeen[m.id]) {
            flashes.push([m.id, f.yes - yesSeen[m.id]]);
          }
          yesSeen[m.id] = f.yes;
          return f;
        });
        renderRelated(flashes);
      }
    }
    bus.on('quotes', onQuotes);

    view.onKey(ev => {
      const k = ev && ev.key;
      if (k == null) return false;
      if (k === '#ROW') {
        const n = (ev.n | 0) - 1;
        if (n >= 0 && n < related.length) { sel = n; paintSel(); }
        return true;
      }
      const K = String(k).toUpperCase();
      if (K === 'ARROWDOWN') { if (related.length) { sel = Math.min(sel + 1, related.length - 1); paintSel(); } return true; }
      if (K === 'ARROWUP') { if (related.length) { sel = Math.max(sel - 1, 0); paintSel(); } return true; }
      if (K === 'ENTER') { openSel(); return true; }
      if (K === 'G') { act('GP'); return true; }
      if (K === 'B') { act('BK'); return true; }
      if (K === 'T') { act('TKT'); return true; }
      if (K === 'A') { act('W'); return true; }
      return false;
    });

    // rules may be missing on the slim universe object — try a full refetch
    if (!rt) {
      api.getMarket(mkt.id).then(m => {
        const r = rulesText(m);
        if (r) {
          const el = view.el.querySelector('[data-des="rules"]');
          if (el) el.textContent = r;
        }
      }).catch(() => {});
    }

    loadRelated();

    return () => bus.off('quotes', onQuotes);
  }
};
