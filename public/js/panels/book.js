// PMT panels/book.js — BK: ORDER BOOK (detail-panels agent).
// MID + SPREAD header, two-sided 15-level depth (bids green / asks red) with
// cumulative depth bars, footer totals + timestamp, 5s refresh.
// api.getOrderbook already returns a clean yes-side {bids,asks,mid,spread}
// (Kalshi asks derived from no-bids upstream in api.js).

import * as api from '../api.js';
import * as fmt from '../fmt.js';

const LEVELS = 15;

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const badge = v => v === 'KALSHI'
  ? '<span class="badge-k">K</span>' : '<span class="badge-p">P</span>';

export default {
  fn: 'BK',
  title: 'ORDER BOOK',
  needsSecurity: true,
  mount(view) {
    const mkt = typeof view.security === 'string' ? api.resolve(view.security) : view.security;
    if (!mkt) {
      view.el.innerHTML = '<div class="panel-msg">SPECIFY A SECURITY, E.G. BK K:KXELONMARS-99</div>';
      return;
    }

    view.el.innerHTML =
      '<div style="display:flex;flex-direction:column;height:100%;min-height:0;">' +
        '<div data-bk="hdr" style="flex:none;padding:3px 6px;white-space:nowrap;overflow:hidden;"></div>' +
        '<div data-bk="body" style="flex:1 1 auto;min-height:0;overflow-y:auto;padding:0 4px;">' +
          '<div class="panel-msg blink">WAIT…</div>' +
        '</div>' +
        '<div data-bk="ftr" style="flex:none;display:flex;justify-content:space-between;gap:8px;padding:3px 6px;font-size:12px;border-top:1px solid #333;"></div>' +
      '</div>';
    const q = s => view.el.querySelector('[data-bk="' + s + '"]');
    const hdrEl = q('hdr'), bodyEl = q('body'), ftrEl = q('ftr');

    let book = null, lastMid = null, seq = 0;

    function renderHdr() {
      const mid = book ? book.mid : null;
      const spr = book ? book.spread : null;
      hdrEl.innerHTML =
        '<span class="dim">MID</span> <span class="mono-lg" data-bk="mid">' + fmt.px(mid) + '</span>' +
        '&nbsp; <span class="dim">SPREAD ' + (spr == null ? '—' : fmt.px(spr)) + '</span>' +
        '&nbsp; ' + badge(mkt.venue) + ' <span class="yellow">' + esc(mkt.ticker) + '</span>';
    }

    function sideRows(levels, cums, maxC, isBid) {
      if (!levels.length) {
        return '<div class="dim center" style="text-align:center;padding:6px 0;">NO ' +
          (isBid ? 'BIDS' : 'ASKS') + '</div>';
      }
      const barCss = isBid
        ? 'right:0;background:rgba(0,208,96,0.16);'
        : 'left:0;background:rgba(255,67,54,0.16);';
      const pxCls = isBid ? 'pos' : 'neg';
      let htm = '';
      for (let i = 0; i < levels.length; i++) {
        const p = Number(levels[i][0]);
        const s = Number(levels[i][1]) || 0;
        const wPct = ((cums[i] / maxC) * 100).toFixed(1);
        const cells = isBid
          ? '<span class="white" style="position:relative;">' + fmt.vol(s) + '</span>' +
            '<span class="' + pxCls + '" style="position:relative;">' + fmt.px(p) + '</span>'
          : '<span class="' + pxCls + '" style="position:relative;">' + fmt.px(p) + '</span>' +
            '<span class="white" style="position:relative;">' + fmt.vol(s) + '</span>';
        htm += '<div class="depth-row" style="position:relative;display:flex;justify-content:space-between;padding:1px 6px;font-size:12px;line-height:1.5;">' +
          '<div class="depth-bar" style="position:absolute;top:0;bottom:0;width:' + wPct + '%;' + barCss + '"></div>' +
          cells + '</div>';
      }
      return htm;
    }

    function render() {
      const bids = (book.bids || []).slice(0, LEVELS);
      const asks = (book.asks || []).slice(0, LEVELS);
      let cb = 0, ca = 0;
      const cumB = bids.map(l => (cb += Number(l[1]) || 0));
      const cumA = asks.map(l => (ca += Number(l[1]) || 0));
      const maxC = Math.max(cb, ca, 1);
      const colHdr = 'display:flex;justify-content:space-between;padding:1px 6px;font-size:11px;border-bottom:1px solid #333;';

      bodyEl.innerHTML =
        '<div style="display:flex;gap:2px;align-items:flex-start;">' +
          '<div style="flex:1;min-width:0;">' +
            '<div class="pos" style="text-align:center;font-weight:bold;">BIDS</div>' +
            '<div class="dim" style="' + colHdr + '"><span>SIZE</span><span>PX</span></div>' +
            sideRows(bids, cumB, maxC, true) +
          '</div>' +
          '<div style="flex:1;min-width:0;">' +
            '<div class="neg" style="text-align:center;font-weight:bold;">ASKS</div>' +
            '<div class="dim" style="' + colHdr + '"><span>PX</span><span>SIZE</span></div>' +
            sideRows(asks, cumA, maxC, false) +
          '</div>' +
        '</div>';

      ftrEl.innerHTML =
        '<span><span class="pos">BID TOT ' + fmt.vol(cb) + '</span>' +
        '<span class="dim"> · ' + bids.length + ' LVLS</span>' +
        '&nbsp;&nbsp;<span class="neg">ASK TOT ' + fmt.vol(ca) + '</span>' +
        '<span class="dim"> · ' + asks.length + ' LVLS</span></span>' +
        '<span class="dim">BOOK AS OF ' + fmt.ts(Date.now()) + '</span>';

      renderHdr();
      if (lastMid != null && book.mid != null && book.mid !== lastMid) {
        const el = hdrEl.querySelector('[data-bk="mid"]');
        if (el) fmt.flash(el, book.mid - lastMid);
      }
      lastMid = book.mid;
    }

    async function load() {
      const my = ++seq;
      try {
        const b = await api.getOrderbook(mkt);
        if (my !== seq) return;
        book = b || { bids: [], asks: [], mid: null, spread: null };
        view.setStatus('');
        render();
      } catch (e) {
        if (my !== seq) return;
        if (!book) bodyEl.innerHTML = '<div class="panel-msg neg">DATA UNAVAILABLE — RETRYING</div>';
        else view.setStatus('RETRYING');
      }
    }

    renderHdr();
    view.timer(load, 5000);
    load();

    return () => { seq++; };
  }
};
