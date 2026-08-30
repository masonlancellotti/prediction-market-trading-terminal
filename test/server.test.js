// PMT smoke tests — spawn the real server in offline mode, hit it over HTTP.
// Deterministic: no network, no keys. Run with `npm test` (node --test).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 18787;
const BASE = `http://localhost:${PORT}`;
let proc;

function waitForListen(p) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('server did not start')), 10000);
    p.stdout.on('data', d => {
      if (String(d).includes('http://localhost')) { clearTimeout(t); resolve(); }
    });
    p.on('exit', c => { clearTimeout(t); reject(new Error('server exited: ' + c)); });
  });
}

before(async () => {
  proc = spawn(process.execPath, [path.join(ROOT, 'server.js'), '--offline'],
    { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
  await waitForListen(proc);
});
after(() => proc && proc.kill());

test('serves the frontend at /', async () => {
  const r = await fetch(BASE + '/');
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /js\/main\.js/);
});

test('serves static assets with correct MIME', async () => {
  const r = await fetch(BASE + '/css/terminal.css');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/css/);
});

test('offline: kalshi events come from the recorded sample', async () => {
  const r = await fetch(BASE + '/api/kalshi/events?status=open&with_nested_markets=true&limit=200');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('x-data-source'), 'sample');
  const j = await r.json();
  assert.ok(Array.isArray(j.events) && j.events.length > 0);
  assert.ok(j.events[0].markets?.length > 0, 'events carry nested markets');
});

test('offline: single-market lookup answers from the sample universe', async () => {
  const list = await (await fetch(BASE + '/api/kalshi/markets?limit=200')).json();
  const ticker = list.markets[0].ticker;
  const r = await fetch(BASE + '/api/kalshi/markets/' + ticker);
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.market.ticker, ticker, 'upstream single-market shape {market:{...}}');
});

test('offline: polymarket events, search, book, history all answer', async () => {
  for (const p of ['/api/poly/gamma/events?limit=100&offset=0',
                   '/api/poly/gamma/public-search?q=fed',
                   '/api/poly/clob/book?token_id=x',
                   '/api/poly/clob/prices-history?market=x']) {
    const r = await fetch(BASE + p);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers.get('x-data-source'), 'sample', p);
  }
});

test('offline: news answers from the recorded sample', async () => {
  const r = await fetch(BASE + '/api/news?q=fed');
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.ok(Array.isArray(j.items) && j.items.length > 0);
  assert.ok(j.items[0].title && j.items[0].link);
});

test('unknown API path is refused', async () => {
  const r = await fetch(BASE + '/api/kalshi/portfolio');
  assert.equal(r.status, 404);
});

test('path traversal is refused', async () => {
  const r = await fetch(BASE + '/..%2fserver.js');
  assert.equal(r.status, 403);
});

test('non-GET is refused', async () => {
  const r = await fetch(BASE + '/api/news', { method: 'POST' });
  assert.equal(r.status, 405);
});
