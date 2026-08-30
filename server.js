// PMT — PREDICTION MARKET TERMINAL — local static + proxy server
// SPEC §4. Zero dependencies, Node 24, ES module. Port 8787.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = process.env.PORT || 8787;
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const SAMPLES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'samples');
const UA = 'Mozilla/5.0 (compatible; PMT/1.0; local prediction-market terminal)';
const TIMEOUT_MS = 15000;
// --offline / PMT_OFFLINE=1 → never touch the network; serve the recorded
// sample snapshot. Samples also serve automatically when an upstream fails.
const OFFLINE = process.env.PMT_OFFLINE === '1' || process.argv.includes('--offline');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css':  'text/css; charset=utf-8',
  '.js':   'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg':  'image/svg+xml',
  '.png':  'image/png',
  '.ico':  'image/x-icon',
};

const PROXIES = [
  { prefix: '/api/kalshi/',     base: 'https://api.elections.kalshi.com/trade-api/v2/', allow: ['markets', 'events', 'series/'] },
  { prefix: '/api/poly/gamma/', base: 'https://gamma-api.polymarket.com/',              allow: ['markets', 'events', 'public-search'] },
  { prefix: '/api/poly/clob/',  base: 'https://clob.polymarket.com/',                   allow: ['book', 'prices-history', 'midpoint', 'price'] },
];

// ── cache + in-flight dedupe ─────────────────────────────────────────────────
const cache = new Map();    // url -> { t, body, status }
const inflight = new Map(); // url -> Promise<{ t, body, status }>

function ttlFor(url) {
  if (url.includes('news.google.com')) return 300_000;
  const loc = url.split('?')[0]; // classify by path only — query text must not pick the bucket
  if (/candlesticks|prices-history/.test(loc)) return 60_000;
  if (/book|orderbook|midpoint|price/.test(loc)) return 5_000;
  if (/markets|events|public-search/.test(loc)) return 30_000;
  return 30_000;
}

function prune() {
  if (cache.size <= 500) return;
  const now = Date.now();
  for (const [k, v] of cache) if (now - v.t > ttlFor(k)) cache.delete(k);
}

// One fetch per distinct upstream URL at a time; results cached per TTL.
function upstream(url) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.t < ttlFor(url)) return Promise.resolve({ ...hit, hit: true });
  if (inflight.has(url)) return inflight.get(url);
  const p = (async () => {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, 'Accept': '*/*' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await res.text();
    const entry = { t: Date.now(), status: res.status, body };
    if (res.ok) cache.set(url, entry);
    else cache.set(url, { ...entry, t: Date.now() - ttlFor(url) + 3000 }); // errors: ~3s negative cache
    prune();
    return entry;
  })().finally(() => inflight.delete(url));
  inflight.set(url, p);
  return p;
}

// ── response helpers ─────────────────────────────────────────────────────────
function send(res, status, body, hit) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'X-Cache': hit ? 'HIT' : 'MISS',
  });
  res.end(body);
}
const sendJson = (res, status, obj, hit) => send(res, status, JSON.stringify(obj), hit);

// ── Google News RSS → JSON ───────────────────────────────────────────────────
const NAMED = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'" };
function decodeEnt(s) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#(x?[0-9a-fA-F]+);/g, (m, n) => {
      try { return String.fromCodePoint(n[0] === 'x' || n[0] === 'X' ? parseInt(n.slice(1), 16) : Number(n)); }
      catch { return m; }
    })
    .replace(/&(amp|lt|gt|quot|apos);/g, m => NAMED[m])
    .trim();
}

function parseRss(xml) {
  const items = [];
  const blocks = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
  for (const b of blocks) {
    const pick = tag => {
      const m = b.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`));
      return m ? decodeEnt(m[1]) : '';
    };
    const title = pick('title');
    const link = pick('link');
    const source = pick('source');
    const ts = Date.parse(pick('pubDate')) || Date.now();
    if (title && link) items.push({ title, link, source, ts });
    if (items.length >= 30) break;
  }
  return items;
}

// ── recorded sample fallback ─────────────────────────────────────────────────
// Real API responses recorded via this proxy (see README). First match wins.
const SAMPLES = [
  { re: /^\/api\/kalshi\/markets\/[^/]+\/orderbook/, file: 'kalshi-book.json' },
  { re: /^\/api\/kalshi\/markets\/(?<ticker>[^/?]+)$/, file: 'kalshi-markets.json', pickKalshi: true },
  { re: /^\/api\/kalshi\/series\/.+candlesticks/,    file: 'kalshi-candles.json' },
  { re: /^\/api\/kalshi\/events/,                    file: 'kalshi-events.json' },
  { re: /^\/api\/kalshi\/markets/,                   file: 'kalshi-markets.json' },
  { re: /^\/api\/poly\/gamma\/public-search/,        file: 'poly-search.json' },
  { re: /^\/api\/poly\/gamma\/events/,               file: 'poly-events.json' },
  { re: /^\/api\/poly\/gamma\/markets\/(?<id>[^/?]+)$/, file: 'poly-markets.json', pickPoly: true },
  { re: /^\/api\/poly\/gamma\/markets/,              file: 'poly-markets.json' },
  { re: /^\/api\/poly\/clob\/book/,                  file: 'poly-book.json' },
  { re: /^\/api\/poly\/clob\/prices-history/,        file: 'poly-history.json' },
  { re: /^\/api\/news/,                              file: 'news.json' },
];

async function sampleFor(pathname) {
  for (const s of SAMPLES) {
    const m = pathname.match(s.re);
    if (!m) continue;
    let body;
    try { body = await readFile(path.join(SAMPLES_DIR, s.file), 'utf8'); }
    catch { return null; }
    // Single-item lookups: answer from the recorded list in the upstream's shape.
    if (s.pickKalshi) {
      const hit = (JSON.parse(body).markets || []).find(x => x.ticker === m.groups.ticker);
      return hit ? JSON.stringify({ market: hit }) : null;
    }
    if (s.pickPoly) {
      const hit = JSON.parse(body).find?.(x => String(x.id) === m.groups.id);
      return hit ? JSON.stringify(hit) : null;
    }
    return body;
  }
  return null;
}

function sendSample(res, body) {
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'X-Data-Source': 'sample',
  });
  res.end(body);
}

// ── routes ───────────────────────────────────────────────────────────────────
async function handleApi(res, u) {
  if (OFFLINE) {
    const body = await sampleFor(u.pathname);
    if (body != null) return sendSample(res, body);
    return sendJson(res, 404, { error: 'NO SAMPLE FOR PATH (offline mode)' });
  }
  if (u.pathname === '/api/news') {
    const q = u.searchParams.get('q') || 'prediction markets OR kalshi OR polymarket';
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`;
    try {
      const r = await upstream(url);
      if (r.status !== 200) throw new Error(`NEWS UPSTREAM HTTP ${r.status}`);
      return sendJson(res, 200, { items: parseRss(r.body) }, r.hit);
    } catch (e) {
      const body = await sampleFor(u.pathname);
      if (body != null) return sendSample(res, body);
      return sendJson(res, 502, { error: `NEWS UPSTREAM FAILED: ${e.name === 'TimeoutError' ? 'TIMEOUT' : e.message}` });
    }
  }
  for (const p of PROXIES) {
    if (!u.pathname.startsWith(p.prefix)) continue;
    const rest = u.pathname.slice(p.prefix.length);
    if (!p.allow.some(a => rest.startsWith(a))) return sendJson(res, 403, { error: 'FORBIDDEN PATH' });
    try {
      const r = await upstream(p.base + rest + u.search);
      // 5xx from the venue → recorded sample; 4xx (bad ticker etc.) passes through.
      if (r.status >= 500) {
        const body = await sampleFor(u.pathname);
        if (body != null) return sendSample(res, body);
      }
      return send(res, r.status, r.body, r.hit);
    } catch (e) {
      const body = await sampleFor(u.pathname);
      if (body != null) return sendSample(res, body);
      return sendJson(res, 502, { error: `UPSTREAM FAILED: ${e.name === 'TimeoutError' ? 'TIMEOUT' : e.message}` });
    }
  }
  return sendJson(res, 404, { error: 'NOT FOUND' });
}

async function handleStatic(res, u) {
  let p;
  try { p = decodeURIComponent(u.pathname); } catch { p = u.pathname; }
  if (p.includes('..')) { res.writeHead(403, { 'Content-Type': 'text/plain' }); return res.end('FORBIDDEN'); }
  if (p === '/' || p === '') p = '/index.html';
  const mime = MIME[path.extname(p).toLowerCase()];
  if (mime) {
    try {
      const data = await readFile(path.join(ROOT, p));
      res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-cache' });
      return res.end(data);
    } catch { /* fall through to 404 */ }
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('404 NOT FOUND');
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, `http://localhost:${PORT}`);
    if (req.method !== 'GET') {
      res.writeHead(405, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      return res.end('{"error":"METHOD NOT ALLOWED"}');
    }
    if (u.pathname.startsWith('/api/')) return await handleApi(res, u);
    return await handleStatic(res, u);
  } catch (e) {
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: String(e && e.message || e) }));
  }
});

server.listen(PORT, () => {
  console.log('┌────────────────────────────────────────────────────────────┐');
  console.log('│  PMT — PREDICTION MARKET TERMINAL                          │');
  console.log(`│  http://localhost:${PORT}                                      │`);
  console.log('│  SIMULATED TRADING ONLY — PUBLIC DATA, DELAYED BY CACHE    │');
  if (OFFLINE)
    console.log('│  OFFLINE MODE — SERVING RECORDED SAMPLE SNAPSHOT           │');
  console.log('└────────────────────────────────────────────────────────────┘');
});
