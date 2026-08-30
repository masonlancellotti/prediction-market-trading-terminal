// HELP — TERMINAL GUIDE: functions, keyboard map, legal note (list-panels agent)

const FNS = [
  ['HELP', 'F1', 'TERMINAL GUIDE', 'FUNCTION LIST, KEYBOARD MAP, LEGAL NOTE'],
  ['MOST', 'F2', 'MOST ACTIVE', 'TOP MARKETS BY 24H VOLUME, BOTH VENUES. ARG: CATEGORY, E.G. MOST POLITICS'],
  ['MOV', 'F3', 'MOVERS', 'BIGGEST 24H PRICE MOVES — G/L TOGGLES GAINERS/LOSERS'],
  ['WEI', 'F4', 'MARKET OVERVIEW', 'PER-CATEGORY AGGREGATES — ENTER DRILLS INTO MOST'],
  ['N', 'F5', 'NEWS', 'HEADLINES. N <QUERY> OR N <SECURITY> FOR TARGETED NEWS'],
  ['W', 'F6', 'WATCHLIST', 'YOUR WATCHLIST — A ADDS FROM ANY LIST, X REMOVES'],
  ['POS', 'F7', 'POSITIONS', 'PAPER-TRADING BLOTTER, P&L MARKED LIVE'],
  ['TKT', 'F8', 'ORDER TICKET', 'PAPER ORDER ENTRY FOR CURRENT SECURITY'],
  ['DES', 'F9', 'DESCRIPTION', 'FULL MARKET DESCRIPTION FOR CURRENT SECURITY'],
  ['GP', 'F10', 'PRICE GRAPH', 'PRICE HISTORY CHART — RANGES 1D / 1W / 1M / ALL'],
  ['BK', '—', 'ORDER BOOK', 'DEPTH OF BOOK FOR CURRENT SECURITY (ALSO ANSWERS ALLQ)'],
  ['SRCH', '—', 'SEARCH', 'SEARCH BOTH VENUES — ANY FREE TEXT ROUTES HERE'],
];

const KEYS = [
  ['F1–F10', 'LOAD FUNCTION INTO ACTIVE PANEL (SEE LIST ABOVE)'],
  ['CTRL+1…4', 'SELECT PANEL 1–4'],
  ['CTRL+M / DBL-CLICK HDR', 'ZOOM ACTIVE PANEL FULL-SCREEN'],
  ['↑ / ↓', 'MOVE ROW SELECTION IN LISTS · COMMAND HISTORY AT EMPTY PROMPT'],
  ['ENTER', 'OPEN SELECTED ROW (DES) · EXECUTE COMMAND LINE'],
  ['1–99 <GO>', 'SELECT ROW N IN ACTIVE PANEL'],
  ['A', 'ADD SELECTED ROW TO WATCHLIST'],
  ['X', 'REMOVE SELECTED ROW (W PANEL)'],
  ['G / L', 'GAINERS / LOSERS TOGGLE (MOV)'],
  ['1 / W / M / A · C', 'CHART RANGE · LINE/CANDLE TOGGLE (GP)'],
  ['G / B / T / A', 'JUMP GP / BK / TKT / +WATCH (DES)'],
  ['TAB / ESC', 'COMPLETE / CLOSE AUTOCOMPLETE'],
  ['ANY TYPING', 'FOCUSES THE COMMAND LINE'],
];

const EXAMPLES = 'E.G.  MOST POLITICS · GP K:KXELONMARS-99 · KXELONMARS-99 DES · N BITCOIN · 12 <GO> SELECTS ROW 12';

const ABOUT = [
  'PMT is an educational paper-trading terminal for prediction markets. All fills are simulated locally against the live top of book — no real orders are ever placed and no funds are at risk. The paper account starts at $10,000 and persists in this browser (localStorage).',
  'Market data is sourced from the public Kalshi and Polymarket APIs through a local proxy and is cached for several seconds — quotes refresh roughly every 10 seconds and are NOT a real-time feed. Prices are displayed in cents: probability × 100, so 45.5 means a 45.5% implied chance.',
  'Nothing here is investment advice. PMT is not affiliated with, endorsed by, or connected to Bloomberg L.P., Kalshi, or Polymarket. Venue attribution: K = Kalshi, P = Polymarket.',
];

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

function sectionHdr(root, text) {
  root.appendChild(el('div', 'section-hdr', text));
}

function mount(view) {
  const root = view.el;

  // FUNCTIONS
  sectionHdr(root, 'FUNCTIONS');
  const tbl = el('table', 'tbl');
  const thead = el('thead');
  const hr = el('tr');
  [['FN', '7ch'], ['KEY', '5ch'], ['TITLE', '17ch'], ['DESCRIPTION', null]].forEach(([h, w]) => {
    const th = el('th', null, h);
    if (w) th.style.width = w;
    hr.appendChild(th);
  });
  thead.appendChild(hr);
  tbl.appendChild(thead);
  const tb = el('tbody');
  for (const [fn, key, title, desc] of FNS) {
    const tr = el('tr');
    tr.appendChild(el('td', 'amber', fn));
    tr.appendChild(el('td', 'yellow', key));
    tr.appendChild(el('td', 'white', title));
    tr.appendChild(el('td', 'dim', desc));
    tb.appendChild(tr);
  }
  tbl.appendChild(tb);
  root.appendChild(tbl);
  root.appendChild(el('div', 'dim', EXAMPLES));
  root.appendChild(el('div', 'hline'));

  // KEYBOARD
  sectionHdr(root, 'KEYBOARD');
  const kv = el('div', 'kv');
  for (const [k, v] of KEYS) {
    kv.appendChild(el('span', 'dim', k));
    kv.appendChild(el('span', 'white', v));
  }
  root.appendChild(kv);
  root.appendChild(el('div', 'hline'));

  // ABOUT
  sectionHdr(root, 'ABOUT');
  for (const p of ABOUT) root.appendChild(el('div', 'dim', p));
  root.appendChild(el('div', 'hline'));
  root.appendChild(el('div', 'dim', 'SIMULATED TRADING ONLY · PUBLIC DATA, DELAYED BY CACHE · PMT V1'));
}

export default { fn: 'HELP', title: 'TERMINAL GUIDE', needsSecurity: false, mount };
