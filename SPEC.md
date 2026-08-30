# PMT — PREDICTION MARKET TERMINAL — Master Spec

A Bloomberg Terminal-style trading interface for prediction markets (Kalshi + Polymarket), running locally. Live public market data via a local proxy server; paper trading simulated locally. This is an original implementation that follows classic terminal visual conventions (amber-on-black, command line with mnemonics, function keys, multi-panel workspace, ticker tape). Not affiliated with Bloomberg, Kalshi, or Polymarket.

## 0. Ground rules for all build agents

- Project root: `C:\Users\mason\downloads\prediction-terminal`
- **Own ONLY the files assigned to you** (§2). Never create or edit other files.
- Read the sample API payloads in `samples/` before writing normalization or rendering code. They are real captured responses. You may also `curl` the live endpoints to check shapes.
- Stack: Node.js 24 (global `fetch` available), **zero npm dependencies**, vanilla browser JS with **ES modules** (no build step, no frameworks, no CDN imports — must work offline except for API data).
- `package.json` has `"type": "module"` — all `.js` files are ES modules. Verify your files parse: `node --check <file>`.
- Server port: **8787**. App URL: `http://localhost:8787`.
- Style: dense, ALL-CAPS terminal aesthetic per §10. Code style: plain, compact, no over-engineering.
- Prices displayed in **cents** (0–100, one decimal, e.g. `45.5`). Internally normalized as probability 0–1 floats.
- Everything must degrade gracefully: failed fetch → panel shows `DATA UNAVAILABLE — RETRYING` (class `panel-msg neg`), never a blank screen or uncaught exception.

## 1. File map

```
prediction-terminal/
  package.json            (server agent)
  server.js               (server agent)
  SPEC.md                 (this file)
  samples/*.json          (captured API samples, read-only)
  public/
    index.html            (shell agent)
    css/terminal.css      (shell agent)
    js/
      bus.js              (core agent)
      commandline.js      (core agent)
      main.js             (core agent)
      api.js              (data agent)
      fmt.js              (data agent)
      chart.js            (detail-panels agent)
      paper.js            (trading agent)
      panels/
        help.js  most.js  mov.js  wei.js  news.js  watch.js   (list-panels agent)
        des.js   gp.js    book.js                              (detail-panels agent)
        tkt.js   pos.js                                        (trading agent)
```

## 2. Agent ownership

| Agent | Files |
|---|---|
| server | `package.json`, `server.js` |
| data | `public/js/api.js`, `public/js/fmt.js` |
| shell | `public/index.html`, `public/css/terminal.css` |
| core | `public/js/bus.js`, `public/js/commandline.js`, `public/js/main.js` |
| list-panels | `public/js/panels/{help,most,mov,wei,news,watch}.js` |
| detail-panels | `public/js/chart.js`, `public/js/panels/{des,gp,book}.js` |
| trading | `public/js/paper.js`, `public/js/panels/{tkt,pos}.js` |

## 3. Functions (mnemonics)

| FN | Key | Title | Description |
|---|---|---|---|
| HELP | F1 | TERMINAL GUIDE | Function list, keyboard map, legal note |
| MOST | F2 | MOST ACTIVE | Top markets by 24h volume, both venues. Optional arg: category name to filter (e.g. `MOST POLITICS`) |
| MOV  | F3 | MOVERS | Biggest 24h price moves; GAINERS/LOSERS toggle |
| WEI  | F4 | MARKET OVERVIEW | Per-category aggregates (like world equity indices screen) |
| N    | F5 | NEWS | Headlines (Google News via proxy). `N <query>` or `N <security>` for targeted news |
| W    | F6 | WATCHLIST | User watchlist (localStorage) |
| POS  | F7 | POSITIONS | Paper-trading blotter, P&L marked live |
| TKT  | F8 | ORDER TICKET | Paper order entry for current security |
| DES  | F9 | DESCRIPTION | Full market description for current security |
| GP   | F10 | PRICE GRAPH | Price history chart for current security |
| BK   | —  | ORDER BOOK | Depth of book for current security (also answer to `ALLQ`) |
| SRCH | —  | SEARCH | Search both venues; free text that isn't a mnemonic routes here |

"Current security": each panel keeps its own last-loaded security; a global `lastSecurity` lives in bus state. A security-requiring FN with no arg uses `panel.security || state.lastSecurity`, else shows `panel-msg`: `SPECIFY A SECURITY, E.G. GP K:KXELONMARS-99`.

## 4. server.js (+ package.json)

`package.json`: `{ "name": "prediction-terminal", "private": true, "type": "module", "scripts": { "start": "node server.js" } }`

Plain `node:http` server, port `process.env.PORT || 8787`.

### Routes
1. **Static**: serve `public/` (default `index.html`). MIME: html, css, js (`text/javascript`), json, svg, png, ico. Reject paths containing `..`. 404 otherwise.
2. **`GET /api/kalshi/<rest>`** → proxy to `https://api.elections.kalshi.com/trade-api/v2/<rest>` (path + query passed through). Allowlist `<rest>` prefixes: `markets`, `events`, `series/`. Anything else → 403.
3. **`GET /api/poly/gamma/<rest>`** → `https://gamma-api.polymarket.com/<rest>`. Allowlist: `markets`, `events`, `public-search`.
4. **`GET /api/poly/clob/<rest>`** → `https://clob.polymarket.com/<rest>`. Allowlist: `book`, `prices-history`, `midpoint`, `price`.
5. **`GET /api/news?q=<query>`** → fetch `https://news.google.com/rss/search?q=<urlencoded>&hl=en-US&gl=US&ceid=US:en`, parse the RSS XML **with regex** (no deps): extract per `<item>`: `title`, `link`, `pubDate`, `<source>` text. Decode common entities (`&amp; &lt; &gt; &#39; &quot;`, strip CDATA). Respond `{ items: [{title, link, source, ts}] }` (`ts` = epoch ms), max 30 items.

### Behavior
- In-memory cache (Map url→{t, body, status}): TTL 5s for `book|orderbook|midpoint|price`, 30s for `markets|events|public-search`, 60s for `candlesticks|prices-history`, 300s for news. Add `X-Cache: HIT|MISS` response header.
- Upstream timeout 15s (AbortController). Upstream failure → `502 {"error":"..."}`. JSON responses get `Content-Type: application/json`.
- Set `Access-Control-Allow-Origin: *` on /api responses (harmless, same-origin anyway).
- On boot print a banner: name, URL, and `SIMULATED TRADING ONLY — PUBLIC DATA, DELAYED BY CACHE`.
- Concurrency guard: dedupe in-flight identical upstream requests (promise map) so a burst of clients doesn't stampede the upstream.

## 5. Data layer — api.js, fmt.js

### 5.1 Market model (normalized)

```js
{
  id: "K:KXELONMARS-99" | "P:2718907",   // venue prefix + (kalshi ticker | gamma market id)
  venue: "KALSHI" | "POLY",
  ticker,          // display: kalshi real ticker; poly: slug uppercased, e.g. "FIFWC-BEL-SEN-2026-07-01-BEL"
  title,           // market question
  subtitle,        // kalshi yes_sub_title / poly groupItemTitle (may be "")
  category,        // canonical, §5.4
  yes, bid, ask,   // 0–1 floats: last/mid yes price, best yes bid, best yes ask (null when absent)
  prev,            // previous price (kalshi previous_price_dollars; poly: yes - oneDayPriceChange)
  chg,             // yes - prev (0 when prev missing)
  vol24, vol, oi, liq,   // numbers (contracts / $ notional as provided)
  close,           // epoch ms close/end time
  event,           // kalshi event_ticker | poly event slug/title if known, else ""
  meta             // venue-specific extras: kalshi {seriesTicker}, poly {clobYes, clobNo, conditionId}
}
```

Kalshi mapping (see `samples/kalshi-markets.json`, `samples/kalshi-events.json`): dollar-string fields `last_price_dollars`, `yes_bid_dollars`, `yes_ask_dollars`, `previous_price_dollars` → parseFloat. Volumes: `volume_24h_fp`, `volume_fp`, `open_interest_fp`, `liquidity_dollars` → parseFloat. `seriesTicker` = `event_ticker.split('-')[0]`. **Filter out**: `ticker` starting `KXMVE` (multivariate combos), and markets with `vol24 === 0 && vol === 0`. Poly mapping (see `samples/poly-markets.json`): `outcomePrices` and `clobTokenIds` are **JSON-encoded strings** — `JSON.parse` them; `yes = Number(outcomePrices[0])`, `clobYes/clobNo = clobTokenIds[0]/[1]`; `bestBid`, `bestAsk`, `lastTradePrice`, `oneDayPriceChange`, `volume24hr`, `volumeNum`, `liquidityNum` are numeric fields when present. Filter: `enableOrderBook !== false`, vol24 > 0.

### 5.2 api.js exports

```js
export async function getUniverse(force=false)
// Merged normalized markets, sorted vol24 desc, cached in-module 30s (force bypasses).
// KALSHI: paginate GET /api/kalshi/events?status=open&with_nested_markets=true&limit=200
//   via cursor, up to 5 pages; flatten nested markets; event.category attaches to each.
// POLY: GET /api/poly/gamma/events?closed=false&active=true&order=volume24hr&ascending=false&limit=100
//   paginate with offset, up to 3 pages; flatten event.markets; category from event tags (§5.4);
//   event field = event title.
// Also builds an id→market and ticker→market index used by resolve().

export function resolve(text)      // id ("K:..."/"P:..."), bare kalshi ticker, or poly slug → market | null
export async function getMarket(id)          // from universe; if stale/missing, refetch single market
export async function getOrderbook(mkt)
// → { bids:[[price,size]...], asks:[[price,size]...], mid, spread }  (yes-side, price 0–1, sorted best-first)
// KALSHI GET /api/kalshi/markets/<ticker>/orderbook → orderbook_fp.yes_dollars = yes BIDS,
//   orderbook_fp.no_dollars = no BIDS; derive yes ASKS as [1 - noPrice, size] (see samples/kalshi-book.json).
// POLY GET /api/poly/clob/book?token_id=<clobYes> → bids/asks arrays of {price,size} strings.

export async function getHistory(mkt, range) // range '1D'|'1W'|'1M'|'ALL'
// → { points:[{t,p}], candles:[{t,o,h,l,c,v}]|null }   (t epoch ms, p 0–1)
// KALSHI: GET /api/kalshi/series/<seriesTicker>/markets/<ticker>/candlesticks?start_ts&end_ts&period_interval
//   period_interval minutes: 1D→60, 1W→60, 1M→1440, ALL→1440. Fields per samples/kalshi-candles.json
//   (price.open_dollars etc; skip empty-price candles). Points = closes; candles populated.
// POLY: GET /api/poly/clob/prices-history?market=<clobYes>&interval=<1d|1w|1m|max>&fidelity=<10|60|180|720>
//   → {history:[{t(sec),p}]}. candles: null.

export async function getNews(query)         // GET /api/news?q= → [{title, link, source, ts}]
export async function search(q)
// universe substring match on ticker+title+event (rank: ticker hit > title) merged with
// GET /api/poly/gamma/public-search?q= results (normalize its markets if any); max 30.
export function venues()                     // {kalshi:{ok,ms}, poly:{ok,ms}} last-fetch health for status bar
```

All fetches go through one helper that records per-venue latency/health for `venues()`, throws on !ok, and never rejects unhandled to the console.

### 5.3 fmt.js exports

```js
export const px    = p => p==null ? '—' : (p*100).toFixed(1)          // 0.455 → "45.5"
export const chg   = c => (c>0?'+':'') + (c*100).toFixed(1)           // signed cents
export const pct   = ...                                              // signed %, one decimal
export const vol   = n => abbreviated "1.2B / 45.3M / 921K / 412"     // no decimals under 1K
export const money = n => "$" + vol(n)
export const ts    = ms => "HH:MM:SS" 24h in local time
export const dt    = ms => "MM/DD/YY"
export const clock = tz => "HH:MM" in IANA tz (Intl.DateTimeFormat)
export const trunc = (s,n) => s longer than n → s.slice(0,n-1)+'…'
export const cls   = c => c>0?'pos':c<0?'neg':'flat'                  // change→css class
export function flash(el, dir)   // add .flash-up/.flash-dn, remove after animation (600ms)
```

### 5.4 Canonical categories

`POLITICS, ECONOMICS, FINANCIALS, CRYPTO, SPORTS, ENTERTAINMENT, SCI/TECH, WORLD, COMPANIES, CLIMATE, HEALTH, OTHER`.
Kalshi `event.category` values map by keyword (e.g. "Politics"→POLITICS, "Economics"→ECONOMICS, "Financials"→FINANCIALS, "Crypto"→CRYPTO, "Sports"→SPORTS, "Entertainment"→ENTERTAINMENT, "Science and Technology"→SCI/TECH, "World"→WORLD, "Companies"→COMPANIES, "Climate and Weather"→CLIMATE, "Health"→HEALTH, else OTHER). Poly event `tags[].label` keyword-mapped the same way (first tag that maps wins; "Elections"/"Politics"→POLITICS, "Sports"→SPORTS, "Crypto"→CRYPTO, "Business"/"Economy"→ECONOMICS, "Tech"/"Science"/"AI"→SCI/TECH, "Geopolitics"/"World"→WORLD, "Pop Culture"/"Culture"→ENTERTAINMENT, "Weather"/"Climate"→CLIMATE, else OTHER).

## 6. Shell — index.html + terminal.css

### 6.1 Layout regions (exact ids; core JS depends on them)

```
<body>
  <header id="topbar">
    <div id="ctx-security"></div>            <!-- yellow: current security "K:KXELONMARS-99  PRED MKT" -->
    <div id="cmd-wrap">
      <span id="cmd-prompt">&gt;</span>
      <input id="cmdline" autocomplete="off" spellcheck="false"
             placeholder="ENTER COMMAND, E.G. MOST &lt;GO&gt;">
      <span id="go-hint">&lt;GO&gt;</span>
      <div id="autocomplete" class="hidden"></div>   <!-- absolute dropdown -->
    </div>
    <div id="clocks">
      <span class="clk">NY <b id="clk-ny"></b></span>
      <span class="clk">LON <b id="clk-lon"></b></span>
      <span class="clk">TOK <b id="clk-tok"></b></span>
    </div>
  </header>
  <nav id="fkeys"></nav>                      <!-- core JS fills: <button class="fkey" data-fn="MOST"><b>F2</b> MOST</button> ... -->
  <main id="workspace">                       <!-- 2x2 grid -->
    <section class="panel" id="panel-1" data-panel="1">
      <div class="panel-hdr">
        <span class="p-num">1</span><span class="p-fn"></span><span class="p-title"></span>
        <span class="p-sec"></span><span class="p-status"></span>
      </div>
      <div class="panel-body"></div>
    </section>
    ... panels 2,3,4 identical ...
  </main>
  <div id="tape"><div id="tape-track"></div></div>
  <footer id="statusbar">
    <span id="st-conn"></span>                <!-- KALSHI ● 142MS   POLY ● 88MS -->
    <span id="st-msg"></span>                 <!-- transient messages -->
    <span id="st-legal">SIMULATED TRADING · DATA VIA PUBLIC APIS · NOT AFFILIATED WITH BLOOMBERG/KALSHI/POLYMARKET</span>
    <span id="st-date"></span>
  </footer>
  <script type="module" src="/js/main.js"></script>
```

`index.html` contains NO other scripts and no inline JS. All dynamic content is rendered by JS; the shell ships the skeleton only.

### 6.2 Visual identity (the whole point — be exacting)

- Page bg `#000`. Panel bg `#0a0a0a`, panel border `1px solid #333`; **active** panel border `#f90` with `.panel.active .p-num` shown white-on-amber.
- Font: `Consolas, "Cascadia Mono", Menlo, monospace`; base 13px; line-height 1.35; everything crisp, no border-radius anywhere, no box-shadows except autocomplete.
- Palette (CSS custom properties): `--amber:#ff9900; --yellow:#ffff66; --white:#e8e8e8; --dim:#8a8a8a; --pos:#00d060; --neg:#ff4336; --cyan:#4db8ff; --hdr-bg:#1a1a1a; --sel:#2a3d55;` Selected row bg `--sel` with white text. Column headers: `--dim` uppercase on `--hdr-bg`, bottom border `#333`.
- `#topbar`: bg `#111`, bottom border `2px solid #f90`. `#cmdline`: bg `#000`, `1px solid #444`, **white** text, caret amber; focus border `#f90`. `#go-hint` yellow. `#ctx-security` yellow bold.
- `#fkeys`: row of flat buttons, bg `#151515`, `.fkey b` (the F-number) amber, label white; hover bg `#222`; `.fkey.active` bg `#f90` color `#000`.
- `#tape`: height 22px, bg `#050505`, top border `#333`; `#tape-track` is a single long inline row, CSS `@keyframes` translateX marquee, ~60s loop, pauses on hover. Items: ticker (yellow) price (white) change (pos/neg arrow ▲▼).
- `#statusbar`: bg `#111`, top border `1px solid #333`, dim text; `#st-conn` dots: `.ok`→`--pos`, `.bad`→`--neg`.
- Scrollbars: thin, dark (`::-webkit-scrollbar` 8px, thumb `#333`).
- ALL-CAPS via `text-transform: uppercase` on headers/labels/buttons/table headers (NOT on news headlines, rules text, or input values).

### 6.3 Shared component classes (CSS must implement all; panels rely on them)

- `.tbl` (full-width table, fixed layout, 12px), `thead th` sticky; `tbody tr:hover` bg `#161616`; `tr.sel` bg `--sel`; numeric cells `.num` right-aligned.
- Text colors: `.amber .yellow .white .cyan .dim .pos .neg .flat`.
- `.flash-up` / `.flash-dn`: background flash animation (600ms, green/red 35% → transparent).
- `.panel-msg` (centered dim message block), `.panel-msg.neg` red.
- `.kv` grid (label `.dim` left / value right, 2- and 4-column variants `.kv.c4`), `.hline` (1px #333 divider), `.section-hdr` (amber bold uppercase w/ underline).
- `.btnbar` + `.btn` (flat bordered buttons, amber text; `.btn.active` amber bg black text; `.btn.buy` green border/text, `.btn.sell` red).
- `.fld` form rows: label dim 90px, `input/select` dark bg `#000` border `#444` white text, focus border amber.
- `.depth-row` with `.depth-bar` (absolutely-positioned % width translucent green/red bar behind text) for BK.
- `.headline` rows for N: time `.dim`, source `.cyan`, title `.white` (hover underline amber).
- `.spark` small inline canvas sizing (120×28).
- `.badge-k` / `.badge-p`: 1-char venue badges — K amber-on-dark, P cyan-on-dark.
- `.blink` (1s step opacity blink, for `WAIT…` loading), `.hidden`, `.right`, `.center`, `.mono-lg` (18px bold white for big quotes).
- Panel maximize: `.panel.zoom` → grid-area spans full workspace (others `display:none`).

### 6.4 Boot splash

Tiny CSS-only detail: before JS renders, each `.panel-body` contains `<div class="panel-msg blink">CONNECTING…</div>` in the HTML.

## 7. Core — bus.js, commandline.js, main.js

### 7.1 bus.js

```js
export const bus = { on(evt,fn), off(evt,fn), emit(evt,...args) }   // tiny pub/sub
export const state = {
  lastSecurity: null,            // market object
  watchlist: [...],              // ids; persisted localStorage 'pmt_watchlist'
  addWatch(id), delWatch(id), isWatched(id),
}
```
Events: `quotes` (universe refreshed), `security` (global selection changed), `portfolio` (paper trades changed), `status` (msg for #st-msg, auto-clear 5s).

### 7.2 commandline.js

Exports `initCommandLine({ onCommand })`. Owns `#cmdline`, `#autocomplete`, `#go-hint`.

- **Grammar** (input uppercased for matching; raw string preserved for search/news):
  `FN`, `FN <arg…>`, `<security> FN` (Bloomberg security-first order), bare security → `DES <sec>`, digits `1`–`99` → row-select in active panel (emit as `{fn:'#ROW', args:[n]}`), anything else → `SRCH <raw>`.
  Security token = `K:`/`P:`-prefixed id, or resolvable via `api.resolve`.
- **Autocomplete** dropdown while typing (≥1 char): top = matching functions (`.ac-fn` rows: mnemonic amber + title dim), below = up to 8 matching securities from universe (`.ac-sec` rows: badge, ticker yellow, title dim truncated). ↑/↓ navigate, Tab completes, Enter executes, Esc closes. Mouse click executes.
- **History**: last 50 commands (localStorage `pmt_cmdhist`), ↑/↓ at empty input navigates history.
- Global typing capture: printable keypress when focus isn't in an input/select → focus `#cmdline` and append.
- On execute: green flash of the input, call `onCommand(parsed)`, clear.

### 7.3 main.js

- Boot: `initCommandLine`, build `#fkeys` (per §3 table incl. BK button labeled `BK` without F-key), start clocks (`fmt.clock` NY/LON/TOK + `#st-date`), start tape, start quote loop, mount default layout:
  **P1 MOST, P2 WEI, P3 N, P4 GP** (P4 waits for universe then loads top market).
- **Panel manager**: registry `{HELP,MOST,MOV,WEI,N,W,POS,TKT,DES,GP,BK,SRCH}` imported statically from `./panels/*.js`. `loadFn(panelId, fn, args, security)`:
  clears body, runs previous cleanup + timers, sets `.p-fn`/`.p-title`/`.p-sec` (ticker yellow), calls `mod.mount(view)`.
  `view = { el, panelId, args, security, setTitle, setStatus, setSecurity, openFn(fn,args), onKey(fn), timer(fn,ms) }`
  — `timer` intervals auto-cleared on unload; `onKey` handlers only fire when panel is active; `setSecurity` updates panel security + `state.lastSecurity` + `#ctx-security` + emits `security`.
  Panel modules default-export `{ fn, title, needsSecurity, mount }`; `mount` may return a cleanup function.
- **Command routing**: from commandline → resolve security tokens via `api.resolve`; needsSecurity fallback chain (§3); `#ROW` → forward to active panel's onKey via synthetic `{key:'#ROW', n}`. Unknown FN → status msg `INVALID FUNCTION`.
- **Active panel**: click or Ctrl+1..4 sets `.active`; commands and F-keys load into active panel. Double-click `.panel-hdr` or Ctrl+M toggles `.zoom`.
- **F-keys**: keydown capture with `preventDefault()` for F1–F10 mapped per §3 (skip when devtools-ish combos with modifiers).
- **Quote loop**: every 10s `api.getUniverse(true)` → `bus.emit('quotes')`; update `#st-conn` from `api.venues()`; first successful load also emits. On failure mark venue dot `.bad` and keep trying.
- **Tape**: top 30 by vol24 (both venues interleaved), rebuilt on `quotes`; duplicate content 2× in `#tape-track` for seamless loop.
- Expose `window.PMT = {api, bus, state}` for debugging.

## 8. Panels

Common conventions: every list row shows `.badge-k/.badge-p`; selected row `.sel` navigable ↑/↓ via `view.onKey`; Enter on row → `view.openFn('DES')` with that security (and `view.setSecurity(mkt)`); key `A` adds selected to watchlist (status msg `ADDED TO W: <ticker>`); numeric `#ROW` key event selects that row. Table re-render on `quotes` event with price flash on changed `yes` (compare per id, `fmt.flash`).

- **help.js**: static. Sections: FUNCTIONS (table of §3), KEYBOARD (F-keys, Ctrl+1-4 panels, Ctrl+M zoom, ↑/↓ + Enter lists, A watch, arrows/Tab in command line), ABOUT (educational tool, simulated fills, data cached seconds, venue attribution).
- **most.js**: columns `# | V | TICKER | TITLE | LAST | CHG | VOL24H`. Optional `args[0]` category filter (match canonical names, prefix ok). Top 40. Footer line: totals (`N MKTS  VOL24 $X`).
- **mov.js**: btnbar `[GAINERS] [LOSERS]` (keys G/L). Universe filtered `vol24>500` sorted by chg desc/asc, top 30. Columns `# | V | TICKER | LAST | CHG | CHG% | VOL24H`.
- **wei.js**: one row per canonical category (skip empty): `CATEGORY | MKTS | VOL24H | ΔAVG | TOP MKT (ticker) | LAST | CHG`. ΔAVG = vol-weighted mean |chg|. Enter on row → `view.openFn('MOST', [category])`.
- **news.js**: query = `args.join(' ')` if given; if args resolve to a security use its title keywords (first 6 meaningful words, minus stopwords); default query `"prediction markets OR kalshi OR polymarket"`. Rows: `HH:MM  SOURCE  HEADLINE`. Enter/click opens link `window.open`. Auto-refresh via `view.timer` 120s. Show `WAIT…` blink while loading.
- **watch.js**: like MOST but rows = `state.watchlist` order, plus columns BID/ASK. Key `X` removes selected. Empty → `panel-msg`: `WATCHLIST EMPTY — PRESS A ON ANY LIST ROW`.
- **des.js**: header block: title (white, 15px), `ticker` yellow + venue badge + category amber + `CLOSES <dt>` dim. Quote strip (`.mono-lg`): LAST big, then kv c4: BID/ASK/PREV/CHG(colored). Stats kv c4: VOL24H, VOL TOTAL, OPEN INT, LIQ. `.section-hdr RULES`: scrollable dim text (kalshi `rules_primary`; poly `description`), max ~8 lines then scroll. `.section-hdr RELATED`: same-event markets mini-table (≤6, Enter navigates). Btnbar: `[GP] [BK] [TKT] [+W]` (keys G/B/T/A). Live refresh on `quotes`.
- **gp.js**: uses chart.js. Btnbar ranges `[1D][1W][1M][ALL]` (keys 1/7/3/0... use 1,W,M,A) + `[LINE][CNDL]` toggle when candles exist (key C). Stats header: ticker yellow, LAST/CHG, range O H L C dim. Chart fills panel body minus 60px chrome. Crosshair on mousemove with dotted lines + readout `MM/DD HH:MM  45.5`. Auto-refresh 60s.
- **book.js**: header: MID big + SPREAD dim + venue badge. Two-column depth (BIDS left green, ASKS right red), 15 levels: `SIZE PX | PX SIZE` with `.depth-bar` widths ∝ cumulative size. Footer: totals + `BOOK AS OF HH:MM:SS`. Refresh 5s. Kalshi: derived asks per §5.2 note.
- **SRCH** panel (registry key SRCH; file: implemented inside most.js? **No** — put in `watch.js`? No.) → **SRCH lives in list-panels agent as part of `most.js` module file? NO.** To keep ownership clean: `most.js` exports **two** modules: default (MOST) and named `srch` (SRCH panel sharing the same table renderer; title `SEARCH RESULTS`, data = `api.search(args.join(' '))`, subtitle line shows query). main.js imports `{ srch }` from most.js.

## 9. Paper trading — paper.js, tkt.js, pos.js

### paper.js
State in localStorage `pmt_portfolio`: `{ cash: 10000, positions: {id: {side:'YES'|'NO', qty, avgPx, ticker, title, venue}}, fills: [{ts, id, ticker, side, action, qty, px}] }` (start $10,000 on first run).

```js
export function portfolio()                       // current state (marked: needs universe for last px)
export async function execute({mkt, side, action, qty, px})
// action BUY/SELL. Validation: qty 1–10000 int; px 0.01–0.99.
// Marketability vs live top-of-book (api.getOrderbook): BUY YES fills at min(px, bestAsk) only if px >= bestAsk (else reject NO FILL — OFF MARKET);
// SELL YES needs px <= bestBid, fills at bestBid. NO side: book prices mirrored (bidNo = 1-askYes, askNo = 1-bidYes).
// BUY debits cash qty*fillPx (reject INSUFFICIENT FUNDS), SELL requires position qty (reject NO POSITION), realizes P&L to cash.
// Position averaging on adds; remove at qty 0. Push fill, persist, bus.emit('portfolio'), return {ok, fillPx} | {ok:false, reason}.
export function markValue(universe)               // {cash, mktVal, totalPL, rows:[{...pos, last, upl}]}
```

### tkt.js (needsSecurity)
Compact form (.fld rows): SECURITY (readonly ticker+title), SIDE select YES/NO (yes/no prices shown beside), ACTION select BUY/SELL, QTY input (default 100), LIMIT PX input in **cents** (default = current ask for BUY / bid for SELL, updates when side/action changes), Est. cost line. Buttons `[SUBMIT <GO>]` (`.btn.buy`/`.btn.sell` by action) + `[CANCEL]`. Enter submits. Result → `setStatus`: green `FILLED 100 @ 45.0` (also bus status) or red reject reason. Below form: last 5 fills for this market.

### pos.js
Header kv: `CASH | MKT VAL | TOTAL VAL | UNREAL P&L` (colored). Table: `V | TICKER | SIDE | QTY | AVG | LAST | MKT VAL | P&L` (P&L colored, flash on quotes). Key Enter → DES; key `C` on row → close position at market (execute opposite action full qty), confirm via status msg `POSITION CLOSED`. Below: FILL HISTORY (last 15, dim). Empty: `panel-msg`: `NO POSITIONS — USE TKT TO TRADE`. Live re-mark on `quotes` + `portfolio` events.

## 10. Terminal style rules (all agents)

- Never sentence-case labels: `VOL24H`, not `Vol 24h`. Data values keep natural case only for titles/headlines/rules.
- Numbers: prices via `fmt.px` (cents, 1dp); changes signed & colored; volumes abbreviated; times 24h.
- Density over whitespace: paddings 2–6px, 12–13px fonts, no empty decorative space.
- Every async panel shows `<div class="panel-msg blink">WAIT…</div>` while loading, and a red `.panel-msg` on error with the failure reason.
- No animations except: price flashes, tape marquee, `.blink`, autocomplete open. No border-radius. No gradients except depth bars.

## 11. Acceptance criteria

1. `node server.js` boots with banner; `http://localhost:8787` renders shell; zero console errors on load.
2. All 12 functions load real data in any panel; MOST/WEI/MOV/W update every 10s with visible flashes on changes.
3. Command line: `MOST <GO>`, `GP K:<ticker>`, `<ticker> DES`, bare search text, autocomplete, history all work; F-keys and Ctrl+1-4 work.
4. GP renders Kalshi candles and Poly line history for 4 ranges; BK shows sane two-sided books on both venues (asks ≥ bids).
5. Paper trade round-trip: TKT buy marketable → POS shows position with live P&L → close via C → cash updated.
6. Ticker tape scrolls continuously; clocks tick; venue health dots reflect reality.
7. `node --check` passes for every JS file; no fetch goes direct to venue domains from the browser (proxy only).
