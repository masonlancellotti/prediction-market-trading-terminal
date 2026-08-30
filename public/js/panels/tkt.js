// panels/tkt.js — TKT · ORDER TICKET (paper order entry, SPEC §9)
import { bus } from '../bus.js';
import * as api from '../api.js';
import * as paper from '../paper.js';
import { px as fpx, ts, trunc } from '../fmt.js';

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const usd = n => (n < 0 ? '-$' : '$') +
  Math.abs(n).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const mirror = p => p == null ? null : Math.round((1 - p) * 10000) / 10000;

export default {
  fn: 'TKT',
  title: 'ORDER TICKET',
  needsSecurity: true,

  mount(view) {
    const mkt = view.security;
    if (!mkt) {
      view.el.innerHTML = '<div class="panel-msg">SPECIFY A SECURITY, E.G. TKT K:KXELONMARS-99</div>';
      return;
    }
    let cur = mkt;                                        // freshest quote object
    let bk = { bid: mkt.bid != null ? mkt.bid : null, ask: mkt.ask != null ? mkt.ask : null }; // yes-side top of book
    let busy = false;
    const badge = mkt.venue === 'KALSHI' ? '<span class="badge-k">K</span>' : '<span class="badge-p">P</span>';

    view.el.innerHTML =
      '<div class="fld"><label>SECURITY</label><span>' + badge +
        ' <span class="yellow">' + esc(mkt.ticker) + '</span> <span class="dim">' + esc(trunc(mkt.title, 46)) + '</span></span></div>' +
      '<div class="fld"><label>SIDE</label><select name="side"><option>YES</option><option>NO</option></select>' +
        ' <span class="t-sidepx dim"></span></div>' +
      '<div class="fld"><label>ACTION</label><select name="action"><option>BUY</option><option>SELL</option></select></div>' +
      '<div class="fld"><label>QTY</label><input name="qty" type="number" min="1" max="10000" step="1" value="100"></div>' +
      '<div class="fld"><label>LIMIT PX</label><input name="px" inputmode="decimal" autocomplete="off"> <span class="dim">¢</span></div>' +
      '<div class="fld"><label>MKT</label><span class="t-quote dim">…</span></div>' +
      '<div class="fld"><label class="t-costlbl">EST COST</label><span class="t-cost white"></span></div>' +
      '<div class="btnbar"><button class="btn buy t-submit">SUBMIT &lt;GO&gt;</button>' +
        '<button class="btn t-cancel">CANCEL</button></div>' +
      '<div class="t-result"></div>' +
      '<div class="hline"></div>' +
      '<div class="section-hdr">LAST FILLS — ' + esc(mkt.ticker) + '</div>' +
      '<div class="t-fills"></div>';

    const q = s => view.el.querySelector(s);
    const selSide = q('select[name=side]');
    const selAct = q('select[name=action]');
    const inQty = q('input[name=qty]');
    const inPx = q('input[name=px]');
    const btnSub = q('.t-submit');
    const btnCan = q('.t-cancel');
    const elQuote = q('.t-quote');
    const elSidePx = q('.t-sidepx');
    const elCost = q('.t-cost');
    const elCostLbl = q('.t-costlbl');
    const elResult = q('.t-result');
    const elFills = q('.t-fills');

    // top-of-book for the selected side (NO mirrors YES book)
    function sideBook() {
      const no = selSide.value === 'NO';
      return { bid: no ? mirror(bk.ask) : bk.bid, ask: no ? mirror(bk.bid) : bk.ask };
    }
    function renderQuote() {
      const sb = sideBook();
      elQuote.innerHTML = selSide.value + ' BID <span class="pos">' + fpx(sb.bid) +
        '</span> / ASK <span class="neg">' + fpx(sb.ask) + '</span>';
      const y = cur.yes;
      elSidePx.textContent = y == null ? '' : 'YES ' + fpx(y) + ' · NO ' + fpx(mirror(y));
    }
    function setDefaultPx() {                              // ask for BUY / bid for SELL, in side terms
      const sb = sideBook();
      const d = selAct.value === 'BUY' ? sb.ask : sb.bid;
      inPx.value = d == null ? '' : (d * 100).toFixed(1);
    }
    function renderCost() {
      const qty = parseInt(inQty.value, 10);
      const prob = parseFloat(inPx.value) / 100;
      elCostLbl.textContent = selAct.value === 'BUY' ? 'EST COST' : 'EST PROCEEDS';
      elCost.textContent = (!qty || qty < 1 || !isFinite(prob) || prob <= 0) ? '—' : usd(qty * prob);
    }
    function renderAction() {
      btnSub.classList.toggle('buy', selAct.value === 'BUY');
      btnSub.classList.toggle('sell', selAct.value === 'SELL');
    }
    function renderFills() {
      const fills = paper.portfolio().fills.filter(f => f.id === mkt.id).slice(-5).reverse();
      elFills.innerHTML = fills.length
        ? fills.map(f =>
            '<div class="dim">' + ts(f.ts) + '  <span class="' + (f.action === 'BUY' ? 'pos' : 'neg') + '">' +
            f.action + '</span> ' + f.qty + ' ' + f.side + ' @ <span class="white">' + fpx(f.px) + '</span></div>'
          ).join('')
        : '<div class="dim">NO FILLS</div>';
    }
    function result(msg, ok) {
      elResult.innerHTML = '<span class="' + (ok ? 'pos' : 'neg') + '">' + esc(msg) + '</span>';
      view.setStatus(msg);
    }

    async function refreshBook() {
      try {
        const b = await api.getOrderbook(mkt);
        bk = {
          bid: b.bids && b.bids.length ? Number(b.bids[0][0]) : null,
          ask: b.asks && b.asks.length ? Number(b.asks[0][0]) : null,
        };
        if (!inPx.value) setDefaultPx();
        renderQuote();
        renderCost();
      } catch (e) {
        elQuote.innerHTML = '<span class="neg">BOOK UNAVAILABLE — RETRYING</span>';
      }
    }

    async function submit() {
      if (busy) return;
      busy = true;
      elResult.innerHTML = '<span class="dim blink">WAIT…</span>';
      try {
        const qty = parseInt(inQty.value, 10);
        const px = parseFloat(inPx.value) / 100;
        const r = await paper.execute({ mkt, side: selSide.value, action: selAct.value, qty, px });
        if (r.ok) {
          const msg = 'FILLED ' + qty + ' @ ' + fpx(r.fillPx);
          result(msg, true);
          bus.emit('status', msg + ' · ' + mkt.ticker);
        } else {
          result(r.reason, false);
        }
      } catch (e) {
        result('ORDER FAILED — ' + (e && e.message ? e.message : 'ERROR'), false);
      }
      busy = false;
    }

    function reset() {
      selSide.value = 'YES';
      selAct.value = 'BUY';
      inQty.value = '100';
      setDefaultPx();
      renderAction();
      renderQuote();
      renderCost();
      elResult.innerHTML = '';
    }

    selSide.addEventListener('change', () => { setDefaultPx(); renderQuote(); renderCost(); });
    selAct.addEventListener('change', () => { setDefaultPx(); renderAction(); renderCost(); });
    inQty.addEventListener('input', renderCost);
    inPx.addEventListener('input', renderCost);
    btnSub.addEventListener('click', submit);
    btnCan.addEventListener('click', reset);
    const onElKey = e => {
      if (e.key === 'Enter' && !e.__pmtTkt) { e.__pmtTkt = true; e.preventDefault(); submit(); }
    };
    view.el.addEventListener('keydown', onElKey);
    view.onKey(e => {
      if (e.key === 'Enter' && !e.__pmtTkt) { e.__pmtTkt = true; submit(); return true; }
      return false;
    });

    const onPortfolio = () => renderFills();
    const onQuotes = () => { const m = api.resolve(mkt.id); if (m) { cur = m; renderQuote(); } };
    bus.on('portfolio', onPortfolio);
    bus.on('quotes', onQuotes);
    view.timer(refreshBook, 5000);

    setDefaultPx();
    renderAction();
    renderQuote();
    renderCost();
    renderFills();
    refreshBook();
    inQty.focus();
    inQty.select();

    return () => {
      bus.off('portfolio', onPortfolio);
      bus.off('quotes', onQuotes);
      view.el.removeEventListener('keydown', onElKey);
    };
  },
};
