// panels/pos.js — POS · POSITIONS (paper blotter marked live, SPEC §9)
import { bus, state } from '../bus.js';
import * as api from '../api.js';
import * as paper from '../paper.js';
import { px as fpx, ts, flash } from '../fmt.js';

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const usd = n => (n < 0 ? '-$' : '$') +
  Math.abs(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const susd = n => (n >= 0 ? '+' : '') + usd(n);
const plc = n => n > 0 ? 'pos' : n < 0 ? 'neg' : 'flat';

export default {
  fn: 'POS',
  title: 'POSITIONS',
  needsSecurity: false,

  mount(view) {
    let dead = false;
    let uni = [];
    let rows = [];
    let sel = 0;
    let prevLast = new Map();

    view.el.innerHTML = '<div class="panel-msg blink">WAIT…</div>';

    function render() {
      if (dead) return;
      const selId = rows[sel] ? rows[sel].id : null; // anchor selection by id across re-sorts
      const mv = paper.markValue(uni);
      rows = mv.rows;
      const ni = selId != null ? rows.findIndex(r => r.id === selId) : -1;
      sel = ni >= 0 ? ni : Math.max(0, Math.min(sel, rows.length - 1));
      const totalVal = Math.round((mv.cash + mv.mktVal) * 100) / 100;

      let h =
        '<div class="kv c4">' +
        '<span class="dim">CASH</span><span class="white">' + usd(mv.cash) + '</span>' +
        '<span class="dim">MKT VAL</span><span class="white">' + usd(mv.mktVal) + '</span>' +
        '<span class="dim">TOTAL VAL</span><span class="yellow">' + usd(totalVal) + '</span>' +
        '<span class="dim">UNREAL P&amp;L</span><span class="' + plc(mv.totalPL) + '">' + susd(mv.totalPL) + '</span>' +
        '</div><div class="hline"></div>';

      if (!rows.length) {
        h += '<div class="panel-msg">NO POSITIONS — USE TKT TO TRADE</div>';
      } else {
        h += '<table class="tbl"><thead><tr>' +
          '<th>V</th><th>TICKER</th><th>SIDE</th><th class="num">QTY</th><th class="num">AVG</th>' +
          '<th class="num">LAST</th><th class="num">MKT VAL</th><th class="num">P&amp;L</th>' +
          '</tr></thead><tbody>';
        rows.forEach((r, i) => {
          const badge = r.venue === 'KALSHI' ? '<span class="badge-k">K</span>' : '<span class="badge-p">P</span>';
          const val = (r.last == null ? r.avgPx : r.last) * r.qty;
          h += '<tr data-i="' + i + '"' + (i === sel ? ' class="sel"' : '') + '>' +
            '<td>' + badge + '</td>' +
            '<td><span class="yellow">' + esc(r.ticker) + '</span></td>' +
            '<td class="' + (r.side === 'YES' ? 'cyan' : 'amber') + '">' + r.side + '</td>' +
            '<td class="num white">' + r.qty + '</td>' +
            '<td class="num">' + fpx(r.avgPx) + '</td>' +
            '<td class="num white t-last">' + fpx(r.last) + '</td>' +
            '<td class="num">' + usd(val) + '</td>' +
            '<td class="num t-pl ' + plc(r.upl) + '">' + (r.last == null ? '—' : susd(r.upl)) + '</td>' +
            '</tr>';
        });
        h += '</tbody></table>';
      }

      const fills = paper.portfolio().fills.slice(-15).reverse();
      if (fills.length) {
        h += '<div class="section-hdr">FILL HISTORY</div>' +
          fills.map(f =>
            '<div class="dim">' + ts(f.ts) + '  <span class="' + (f.action === 'BUY' ? 'pos' : 'neg') + '">' +
            f.action + '</span> ' + f.qty + ' ' + f.side + ' ' + esc(f.ticker) + ' @ ' + fpx(f.px) + '</div>'
          ).join('');
      }

      view.el.innerHTML = h;
      view.el.querySelectorAll('tbody tr').forEach(tr => {
        tr.addEventListener('click', () => { sel = Number(tr.dataset.i); markSel(); });
      });

      // flash P&L + LAST on changed marks
      const next = new Map();
      rows.forEach((r, i) => {
        next.set(r.id, r.last);
        const was = prevLast.get(r.id);
        if (was != null && r.last != null && r.last !== was) {
          const tr = view.el.querySelector('tr[data-i="' + i + '"]');
          if (tr) {
            const dir = r.last > was ? 'up' : 'dn';
            flash(tr.querySelector('.t-pl'), dir);
            flash(tr.querySelector('.t-last'), dir);
          }
        }
      });
      prevLast = next;
    }

    function markSel() {
      view.el.querySelectorAll('tbody tr').forEach(tr => {
        const on = Number(tr.dataset.i) === sel;
        tr.classList.toggle('sel', on);
        if (on) tr.scrollIntoView({ block: 'nearest' });
      });
    }

    async function resolveRow(r) {
      let m = api.resolve(r.id);
      if (!m) { try { m = await api.getMarket(r.id); } catch (e) { m = null; } }
      return m;
    }

    async function openSel() {
      const r = rows[sel];
      if (!r) return;
      const m = await resolveRow(r);
      if (!m) { view.setStatus('NO MARKET DATA'); return; }
      view.setSecurity(m);
      view.openFn('DES');
    }

    async function closeSel() {
      const r = rows[sel];
      if (!r) return;
      const m = await resolveRow(r);
      if (!m) { view.setStatus('NO MARKET DATA'); return; }
      // close at market: SELL full qty at the live bid, in ≤10,000-contract chunks
      let remaining = r.qty, res = null;
      while (remaining > 0) {
        const chunk = Math.min(remaining, 10000);
        res = await paper.execute({ mkt: m, side: r.side, action: 'SELL', qty: chunk, market: true });
        if (!res.ok) break;
        remaining -= chunk;
      }
      if (res && res.ok) {
        bus.emit('status', 'POSITION CLOSED ' + r.ticker + ' @ ' + fpx(res.fillPx));
        view.setStatus('POSITION CLOSED');
      } else {
        bus.emit('status', res ? res.reason : 'NO POSITION');
        view.setStatus(res ? res.reason : 'NO POSITION');
      }
    }

    view.onKey(e => {
      if (e.key === '#ROW') {
        if (e.n >= 1 && e.n <= rows.length) { sel = e.n - 1; markSel(); }
        return true;
      } else if (e.key === 'ArrowDown') {
        if (sel < rows.length - 1) { sel++; markSel(); }
        return true;
      } else if (e.key === 'ArrowUp') {
        if (sel > 0) { sel--; markSel(); }
        return true;
      } else if (e.key === 'Enter') {
        openSel();
        return true;
      } else if (e.key === 'c' || e.key === 'C') {
        closeSel();
        return true;
      } else if (e.key === 'a' || e.key === 'A') {
        const r = rows[sel];
        if (r) { state.addWatch(r.id); bus.emit('status', 'ADDED TO W: ' + r.ticker); }
        return true;
      }
      return false;
    });

    const onQuotes = () => {
      api.getUniverse().then(u => { uni = u || []; render(); }).catch(() => render());
    };
    const onPortfolio = () => render();
    bus.on('quotes', onQuotes);
    bus.on('portfolio', onPortfolio);

    api.getUniverse()
      .then(u => { uni = u || []; render(); })
      .catch(() => { uni = []; render(); view.setStatus('DATA UNAVAILABLE'); });

    return () => {
      dead = true;
      bus.off('quotes', onQuotes);
      bus.off('portfolio', onPortfolio);
    };
  },
};
