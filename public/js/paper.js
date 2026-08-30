// paper.js — simulated portfolio + execution vs live top-of-book (SPEC §9)
import { bus } from './bus.js';
import * as api from './api.js';

const LS_KEY = 'pmt_portfolio';
const START_CASH = 100;
const MAX_FILLS = 200;
const EPS = 1e-9;

let pf = null;

function blank() { return { cash: START_CASH, positions: {}, fills: [] }; }

function load() {
  if (pf) return pf;
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (p && typeof p.cash === 'number' && isFinite(p.cash) && p.positions &&
          typeof p.positions === 'object' && Array.isArray(p.fills)) {
        pf = p;
        return pf;
      }
    }
  } catch (e) { /* corrupt store — reset */ }
  pf = blank();
  save();
  return pf;
}

function save() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(pf)); } catch (e) { /* quota — ignore */ }
}

const r2 = n => Math.round(n * 100) / 100;          // cash cents
const r4 = n => Math.round(n * 10000) / 10000;      // price ticks
const mirror = p => p == null ? null : r4(1 - p);   // yes px → no px

export function portfolio() { return load(); }

// action BUY/SELL, side YES/NO, qty int contracts, px 0–1 limit (in traded side's terms).
// Fills only when marketable vs live top-of-book; NO side sees the yes book mirrored:
// bidNo = 1 - askYes, askNo = 1 - bidYes.
// market:true (close-at-market) skips the limit-px checks and fills at the live bid.
export async function execute({ mkt, side, action, qty, px, market }) {
  const p = load();
  qty = Number(qty);
  px = Number(px);
  if (!mkt || !mkt.id) return { ok: false, reason: 'NO SECURITY' };
  if (side !== 'YES' && side !== 'NO') return { ok: false, reason: 'INVALID SIDE' };
  if (action !== 'BUY' && action !== 'SELL') return { ok: false, reason: 'INVALID ACTION' };
  if (!Number.isInteger(qty) || qty < 1 || qty > 10000) return { ok: false, reason: 'INVALID QTY — 1 TO 10000' };
  if (!market && (!isFinite(px) || px < 0.01 - EPS || px > 0.99 + EPS)) return { ok: false, reason: 'INVALID PX — 1.0 TO 99.0' };

  let book;
  try { book = await api.getOrderbook(mkt); } catch (e) {
    return { ok: false, reason: 'NO BOOK — DATA UNAVAILABLE' };
  }
  const bidYes = book && book.bids && book.bids.length ? Number(book.bids[0][0]) : null;
  const askYes = book && book.asks && book.asks.length ? Number(book.asks[0][0]) : null;
  const bid = side === 'YES' ? bidYes : mirror(askYes);   // best bid for traded side
  const ask = side === 'YES' ? askYes : mirror(bidYes);   // best ask for traded side

  if (action === 'BUY') {
    if (ask == null || px < ask - EPS) return { ok: false, reason: 'NO FILL — OFF MARKET' };
    const fillPx = r4(Math.min(px, ask));
    const cost = r2(qty * fillPx);
    if (cost > p.cash + EPS) return { ok: false, reason: 'INSUFFICIENT FUNDS' };
    const pos = p.positions[mkt.id];
    if (pos && pos.side !== side) return { ok: false, reason: 'HOLDING ' + pos.side + ' — CLOSE FIRST' };
    p.cash = r2(p.cash - cost);
    if (pos) {
      pos.avgPx = r4((pos.avgPx * pos.qty + fillPx * qty) / (pos.qty + qty));
      pos.qty += qty;
    } else {
      p.positions[mkt.id] = {
        side, qty, avgPx: fillPx,
        ticker: mkt.ticker || mkt.id, title: mkt.title || '', venue: mkt.venue || '',
      };
    }
    pushFill(p, mkt, side, 'BUY', qty, fillPx);
    save();
    bus.emit('portfolio');
    return { ok: true, fillPx };
  }

  // SELL — requires held position on same side; realizes P&L to cash
  const pos = p.positions[mkt.id];
  if (!pos || pos.side !== side || pos.qty < qty) return { ok: false, reason: 'NO POSITION' };
  if (bid == null || (!market && px > bid + EPS)) return { ok: false, reason: 'NO FILL — OFF MARKET' };
  const fillPx = r4(bid);
  p.cash = r2(p.cash + r2(qty * fillPx));
  pos.qty -= qty;
  if (pos.qty === 0) delete p.positions[mkt.id];
  pushFill(p, mkt, side, 'SELL', qty, fillPx);
  save();
  bus.emit('portfolio');
  return { ok: true, fillPx };
}

function pushFill(p, mkt, side, action, qty, px) {
  p.fills.push({ ts: Date.now(), id: mkt.id, ticker: mkt.ticker || mkt.id, side, action, qty, px });
  if (p.fills.length > MAX_FILLS) p.fills = p.fills.slice(-MAX_FILLS);
}

// Mark positions vs a universe (array of normalized markets).
// → { cash, mktVal, totalPL, rows:[{ id, ...pos, last, upl }] }  (last/upl in traded side's terms)
export function markValue(universe) {
  const p = load();
  const byId = new Map();
  for (const m of universe || []) byId.set(m.id, m);
  let mktVal = 0, totalPL = 0;
  const rows = [];
  for (const id of Object.keys(p.positions)) {
    const pos = p.positions[id];
    const m = byId.get(id);
    const yes = m && m.yes != null && isFinite(m.yes) ? m.yes : null;
    const last = yes == null ? null : (pos.side === 'YES' ? r4(yes) : mirror(yes));
    const val = (last == null ? pos.avgPx : last) * pos.qty;  // unmarked falls back to cost basis
    const upl = last == null ? 0 : (last - pos.avgPx) * pos.qty;
    mktVal += val;
    totalPL += upl;
    rows.push({ id, ...pos, last, upl: r2(upl) });
  }
  rows.sort((a, b) => ((b.last == null ? b.avgPx : b.last) * b.qty) - ((a.last == null ? a.avgPx : a.last) * a.qty));
  return { cash: p.cash, mktVal: r2(mktVal), totalPL: r2(totalPL), rows };
}
