// PMT — api.js — data layer (SPEC §5)
// Fetches KALSHI + POLY via the local /api proxy only, normalizes both venues
// into one Market model, caches the merged universe in-module for 30s.

const UNIVERSE_TTL = 30000;
const MAX_KALSHI_PAGES = 5;
const MAX_POLY_PAGES = 3;

// ---------- venue health ----------
const health = {
  kalshi: { ok: false, ms: 0 },
  poly: { ok: false, ms: 0 },
};

// {kalshi:{ok,ms}, poly:{ok,ms}} — last-fetch health for the status bar
export function venues() {
  return { kalshi: { ...health.kalshi }, poly: { ...health.poly } };
}

// True once any response came from the server's recorded sample snapshot
// (offline mode, or a live upstream failing over). Shown in the status bar.
let sampleSeen = false;
export function sampleData() {
  return sampleSeen;
}

// ---------- single fetch helper (records latency/health, throws on !ok) ----------
async function jget(url, venue) {
  const t0 = Date.now();
  let r;
  try {
    r = await fetch(url);
  } catch (e) {
    if (venue) health[venue] = { ok: false, ms: Date.now() - t0 };
    throw new Error('NETWORK ERROR: ' + url);
  }
  if (venue) health[venue] = { ok: r.ok, ms: Date.now() - t0 };
  if (r.headers.get('X-Data-Source') === 'sample') sampleSeen = true;
  if (!r.ok) throw new Error('HTTP ' + r.status + ': ' + url);
  try {
    return await r.json();
  } catch (e) {
    if (venue) health[venue] = { ok: false, ms: Date.now() - t0 };
    throw new Error('BAD JSON: ' + url);
  }
}

// ---------- small parsers ----------
const num = v => {
  if (v == null || v === '') return null;
  const n = typeof v === 'number' ? v : parseFloat(v);
  return isFinite(n) ? n : null;
};
const ems = s => {
  if (!s) return null;
  const t = Date.parse(s);
  return isFinite(t) ? t : null;
};
const round4 = x => Math.round(x * 1e4) / 1e4;

// ---------- canonical categories (SPEC §5.4) ----------
function mapCategory(label) {
  const s = String(label || '').toUpperCase();
  if (!s) return 'OTHER';
  if (/GEOPOLIT/.test(s)) return 'WORLD';
  if (/ELECTION|POLITIC/.test(s)) return 'POLITICS';
  if (/SPORT|SOCCER|FIFA|NFL|NBA|MLB|NHL|HOCKEY|TENNIS|GOLF|UFC|MMA|BOXING|OLYMPIC|NASCAR|CRICKET|RUGBY/.test(s)) return 'SPORTS';
  if (/CRYPTO|BITCOIN|ETHEREUM/.test(s)) return 'CRYPTO';
  if (/FINANC|STOCK/.test(s)) return 'FINANCIALS';
  if (/ECONOM|BUSINESS|INFLATION/.test(s)) return 'ECONOMICS';
  if (/ENTERTAIN|POP CULTURE|CULTURE|MOVIE|MUSIC|CELEBR|AWARD/.test(s)) return 'ENTERTAINMENT';
  if (/SCIENCE|TECH|\bAI\b|SPACE/.test(s)) return 'SCI/TECH';
  if (/COMPAN/.test(s)) return 'COMPANIES';
  if (/CLIMATE|WEATHER/.test(s)) return 'CLIMATE';
  if (/HEALTH|MEDIC|PANDEMIC/.test(s)) return 'HEALTH';
  if (/WORLD/.test(s)) return 'WORLD';
  return 'OTHER';
}

function polyCategory(tags) {
  for (const t of tags || []) {
    const c = mapCategory(t && t.label);
    if (c !== 'OTHER') return c;
  }
  return 'OTHER';
}

// ---------- normalizers (SPEC §5.1) ----------
function normKalshi(m, ev) {
  if (!m || !m.ticker) return null;
  const bid = num(m.yes_bid_dollars);
  const ask = num(m.yes_ask_dollars);
  let yes = num(m.last_price_dollars);
  if (yes == null && bid != null && ask != null) yes = round4((bid + ask) / 2);
  const prev = num(m.previous_price_dollars);
  return {
    id: 'K:' + m.ticker,
    venue: 'KALSHI',
    ticker: m.ticker,
    title: m.title || '',
    subtitle: m.yes_sub_title || '',
    category: mapCategory(ev && ev.category),
    yes,
    bid,
    ask,
    prev,
    chg: (yes != null && prev != null) ? round4(yes - prev) : 0,
    vol24: num(m.volume_24h_fp) || 0,
    vol: num(m.volume_fp) || 0,
    oi: num(m.open_interest_fp) || 0,
    liq: num(m.liquidity_dollars) || 0,
    close: ems(m.close_time),
    event: m.event_ticker || '',
    meta: {
      seriesTicker: String(m.event_ticker || m.ticker).split('-')[0],
      openTs: ems(m.open_time) || ems(m.created_time),
      rules: m.rules_primary || '',
    },
  };
}

function normPoly(m, ev) {
  if (!m || m.id == null || !m.question) return null;
  let prices = [];
  let clob = [];
  try { prices = JSON.parse(m.outcomePrices || '[]'); } catch (e) { /* keep [] */ }
  try { clob = JSON.parse(m.clobTokenIds || '[]'); } catch (e) { /* keep [] */ }
  let yes = prices.length ? num(prices[0]) : null;
  if (yes == null) yes = num(m.lastTradePrice);
  const d1 = num(m.oneDayPriceChange);
  const mEv = !ev && m.events && m.events[0] ? m.events[0] : null;
  return {
    id: 'P:' + m.id,
    venue: 'POLY',
    ticker: String(m.slug || m.id).toUpperCase(),
    title: m.question,
    subtitle: m.groupItemTitle || '',
    category: ev ? polyCategory(ev.tags) : 'OTHER',
    yes,
    bid: num(m.bestBid),
    ask: num(m.bestAsk),
    prev: (yes != null && d1 != null) ? round4(yes - d1) : null,
    chg: (yes != null && d1 != null) ? d1 : 0,
    vol24: num(m.volume24hr) || 0,
    vol: num(m.volumeNum) || 0,
    oi: 0,
    liq: num(m.liquidityNum) || 0,
    close: ems(m.endDate),
    event: ev ? (ev.title || ev.slug || '') : (mEv ? (mEv.title || mEv.slug || '') : ''),
    meta: {
      clobYes: clob[0] || null,
      clobNo: clob[1] || null,
      conditionId: m.conditionId || null,
      rules: m.description || '',
    },
  };
}

const polyTradeable = m => m && m.enableOrderBook !== false && m.closed !== true;

// ---------- universe (SPEC §5.2 getUniverse) ----------
let cache = { t: 0, list: [], byId: new Map(), byTicker: new Map() };
let inflight = null;

function indexMarket(m) {
  cache.byId.set(m.id, m);
  cache.byTicker.set(String(m.ticker).toUpperCase(), m);
  return m;
}

async function fetchKalshi() {
  const out = [];
  let cursor = '';
  for (let page = 0; page < MAX_KALSHI_PAGES; page++) {
    const url = '/api/kalshi/events?status=open&with_nested_markets=true&limit=200'
      + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '');
    const j = await jget(url, 'kalshi');
    const evs = j.events || [];
    for (const ev of evs) {
      for (const m of ev.markets || []) {
        if (!m || !m.ticker || m.ticker.startsWith('KXMVE')) continue; // drop multivariate combos
        const n = normKalshi(m, ev);
        if (!n || (n.vol24 === 0 && n.vol === 0)) continue;            // drop dead markets
        out.push(n);
      }
    }
    cursor = j.cursor || '';
    if (!cursor || !evs.length) break;
  }
  return out;
}

async function fetchPoly() {
  const out = [];
  for (let page = 0; page < MAX_POLY_PAGES; page++) {
    const url = '/api/poly/gamma/events?closed=false&active=true&order=volume24hr&ascending=false&limit=100&offset='
      + (page * 100);
    const j = await jget(url, 'poly');
    const evs = Array.isArray(j) ? j : (j.events || j.data || []);
    for (const ev of evs) {
      for (const m of ev.markets || []) {
        if (!polyTradeable(m)) continue;
        const n = normPoly(m, ev);
        if (!n || !(n.vol24 > 0)) continue;
        out.push(n);
      }
    }
    if (evs.length < 100) break;
  }
  return out;
}

async function buildUniverse() {
  const [k, p] = await Promise.allSettled([fetchKalshi(), fetchPoly()]);
  if (k.status === 'rejected' && p.status === 'rejected') {
    if (cache.list.length) return cache.list; // degrade: stale data beats a blank screen
    throw new Error('DATA UNAVAILABLE — BOTH VENUES DOWN');
  }
  const byId = new Map();
  // a venue whose fetch failed keeps its previous (stale) entries
  if (k.status === 'rejected') for (const m of cache.list) { if (m.venue === 'KALSHI') byId.set(m.id, m); }
  if (p.status === 'rejected') for (const m of cache.list) { if (m.venue === 'POLY') byId.set(m.id, m); }
  if (k.status === 'fulfilled') for (const m of k.value) byId.set(m.id, m);
  if (p.status === 'fulfilled') for (const m of p.value) byId.set(m.id, m);
  const list = [...byId.values()].sort((a, b) => b.vol24 - a.vol24);
  const byTicker = new Map();
  for (const m of list) byTicker.set(String(m.ticker).toUpperCase(), m);
  cache = { t: Date.now(), list, byId, byTicker };
  return list;
}

// Merged normalized markets, sorted vol24 desc, cached in-module 30s (force bypasses).
export async function getUniverse(force = false) {
  if (!force && cache.list.length && Date.now() - cache.t < UNIVERSE_TTL) return cache.list;
  if (inflight) return inflight;
  inflight = buildUniverse().finally(() => { inflight = null; });
  return inflight;
}

// ---------- resolve (sync, against last-built indexes) ----------
// id ("K:..."/"P:..."), bare kalshi ticker, or poly slug → market | null
export function resolve(text) {
  if (!text) return null;
  const t = String(text).trim().toUpperCase();
  if (!t) return null;
  return cache.byId.get(t) || cache.byTicker.get(t) || null;
}

// ---------- getMarket ----------
// From universe; if stale/missing, refetch the single market from its venue.
export async function getMarket(id) {
  if (!id) return null;
  const key = String(id).trim().toUpperCase();
  await getUniverse().catch(() => { /* fall through to single fetch */ });
  const hit = cache.byId.get(key) || cache.byTicker.get(key);
  if (hit) return hit;
  try {
    if (key.startsWith('K:')) {
      const j = await jget('/api/kalshi/markets/' + encodeURIComponent(key.slice(2)), 'kalshi');
      const n = normKalshi(j.market || (j.markets && j.markets[0]), null);
      return n ? indexMarket(n) : null;
    }
    if (key.startsWith('P:')) {
      const j = await jget('/api/poly/gamma/markets/' + encodeURIComponent(key.slice(2)), 'poly');
      const n = normPoly(Array.isArray(j) ? j[0] : j, null); // direct request: no universe filters
      return n ? indexMarket(n) : null;
    }
  } catch (e) {
    return null;
  }
  return null;
}

// ---------- order book (SPEC §5.2 getOrderbook) ----------
const levels = a => (a || [])
  .map(l => [num(l[0]), num(l[1])])
  .filter(l => l[0] != null && l[1] != null && l[1] > 0);

export async function getOrderbook(mkt) {
  if (!mkt || !mkt.venue) throw new Error('NO SECURITY');
  let bids = [];
  let asks = [];
  if (mkt.venue === 'KALSHI') {
    const j = await jget('/api/kalshi/markets/' + encodeURIComponent(mkt.ticker) + '/orderbook', 'kalshi');
    const ob = j.orderbook_fp || j.orderbook || {};
    bids = levels(ob.yes_dollars);                                    // yes bids
    asks = levels(ob.no_dollars).map(l => [round4(1 - l[0]), l[1]]);  // no bids → derived yes asks
  } else {
    if (!mkt.meta || !mkt.meta.clobYes) throw new Error('NO CLOB TOKEN FOR ' + mkt.ticker);
    const j = await jget('/api/poly/clob/book?token_id=' + encodeURIComponent(mkt.meta.clobYes), 'poly');
    const side = a => (a || []).map(o => [num(o.price), num(o.size)]).filter(l => l[0] != null && l[1] != null && l[1] > 0);
    bids = side(j.bids);
    asks = side(j.asks);
  }
  bids.sort((a, b) => b[0] - a[0]); // best (highest) bid first
  asks.sort((a, b) => a[0] - b[0]); // best (lowest) ask first
  const bb = bids.length ? bids[0][0] : null;
  const ba = asks.length ? asks[0][0] : null;
  const mid = (bb != null && ba != null) ? round4((bb + ba) / 2) : (bb != null ? bb : ba);
  const spread = (bb != null && ba != null) ? round4(ba - bb) : null;
  return { bids, asks, mid, spread };
}

// ---------- price history (SPEC §5.2 getHistory) ----------
const RANGE_SEC = { '1D': 86400, '1W': 604800, '1M': 2592000, 'ALL': 31536000 };
const K_INTERVAL = { '1D': 60, '1W': 60, '1M': 1440, 'ALL': 1440 };   // minutes
const P_INTERVAL = { '1D': '1d', '1W': '1w', '1M': '1m', 'ALL': 'max' };
const P_FIDELITY = { '1D': 10, '1W': 60, '1M': 180, 'ALL': 720 };

export async function getHistory(mkt, range) {
  if (!mkt || !mkt.venue) throw new Error('NO SECURITY');
  const r = RANGE_SEC[range] ? range : '1D';

  if (mkt.venue === 'KALSHI') {
    const iv = K_INTERVAL[r];
    const end = Math.floor(Date.now() / 1000);
    let start = end - RANGE_SEC[r];
    if (r === 'ALL' && mkt.meta && mkt.meta.openTs) start = Math.floor(mkt.meta.openTs / 1000);
    start = Math.max(start, end - iv * 60 * 4900); // stay under the API candle cap
    const series = (mkt.meta && mkt.meta.seriesTicker) || String(mkt.ticker).split('-')[0];
    const url = '/api/kalshi/series/' + encodeURIComponent(series)
      + '/markets/' + encodeURIComponent(mkt.ticker)
      + '/candlesticks?start_ts=' + start + '&end_ts=' + end + '&period_interval=' + iv;
    const j = await jget(url, 'kalshi');
    const candles = [];
    for (const c of j.candlesticks || []) {
      const pr = c.price || {};
      const cl = num(pr.close_dollars);
      if (cl == null) continue; // empty-price candle (no trades)
      const o = num(pr.open_dollars);
      const h = num(pr.high_dollars);
      const l = num(pr.low_dollars);
      candles.push({
        t: c.end_period_ts * 1000,
        o: o != null ? o : cl,
        h: h != null ? h : cl,
        l: l != null ? l : cl,
        c: cl,
        v: num(c.volume_fp) || 0,
      });
    }
    return { points: candles.map(c => ({ t: c.t, p: c.c })), candles };
  }

  if (!mkt.meta || !mkt.meta.clobYes) throw new Error('NO CLOB TOKEN FOR ' + mkt.ticker);
  const url = '/api/poly/clob/prices-history?market=' + encodeURIComponent(mkt.meta.clobYes)
    + '&interval=' + P_INTERVAL[r] + '&fidelity=' + P_FIDELITY[r];
  const j = await jget(url, 'poly');
  const points = (j.history || [])
    .map(h => ({ t: h.t * 1000, p: num(h.p) }))
    .filter(pt => pt.p != null && isFinite(pt.t));
  return { points, candles: null };
}

// ---------- news ----------
export async function getNews(query) {
  const q = (query && String(query).trim()) || 'prediction markets OR kalshi OR polymarket';
  const j = await jget('/api/news?q=' + encodeURIComponent(q), null);
  return (j.items || []).map(it => ({
    title: it.title || '',
    link: it.link || '',
    source: it.source || '',
    ts: it.ts || 0,
  }));
}

// ---------- search (SPEC §5.2 search) ----------
export async function search(q) {
  const raw = String(q == null ? '' : q).trim();
  if (!raw) return [];
  const universe = await getUniverse().catch(() => cache.list);
  const Q = raw.toUpperCase();

  // local universe substring match — rank: ticker hit > title > event
  const scored = [];
  for (const m of universe) {
    let s = 0;
    if (String(m.ticker).toUpperCase().includes(Q)) s = 3;
    else if (String(m.title || '').toUpperCase().includes(Q)) s = 2;
    else if (String(m.event || '').toUpperCase().includes(Q)
      || String(m.subtitle || '').toUpperCase().includes(Q)) s = 1;
    if (s) scored.push([s, m]);
  }
  scored.sort((a, b) => b[0] - a[0] || b[1].vol24 - a[1].vol24);

  const out = [];
  const seen = new Set();
  for (const [, m] of scored) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    out.push(m);
    if (out.length >= 30) break;
  }

  // merge remote gamma public-search results
  try {
    const j = await jget('/api/poly/gamma/public-search?q=' + encodeURIComponent(raw), 'poly');
    const pairs = [];
    if (j && Array.isArray(j.markets)) for (const m of j.markets) pairs.push([m, null]);
    for (const ev of (j && j.events) || []) for (const m of ev.markets || []) pairs.push([m, ev]);
    for (const [m, ev] of pairs) {
      if (out.length >= 30) break;
      if (!polyTradeable(m)) continue;
      const n = normPoly(m, ev);
      if (!n || seen.has(n.id)) continue;
      seen.add(n.id);
      out.push(cache.byId.get(n.id) || indexMarket(n)); // prefer richer universe copy
    }
  } catch (e) { /* remote search is best-effort */ }

  return out.slice(0, 30);
}
