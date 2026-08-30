# Prediction Market Trading Terminal

A Bloomberg Terminal-style workstation for prediction markets, wired to **live public data** from
**Kalshi** and **Polymarket**. Amber-on-black, command-line driven, four-panel workspace, ticker
tape, function keys — plus a fully local **paper-trading** blotter.

> Educational project. Not affiliated with Bloomberg L.P., Kalshi, or Polymarket.
> All trading is simulated locally; no orders ever leave your machine.

![Four-panel workspace](screenshots/01-workspace.png)

## Run

```
node server.js
```

Open **http://localhost:8787** (Node 18+ required; no dependencies, no build step).
The local server proxies and caches the public Kalshi / Polymarket / Google News APIs.

### Offline / demo mode

```
node server.js --offline        # or: npm run start:offline
```

Serves a **recorded snapshot** of real API responses from `samples/` and never touches the
network — the full terminal works on a plane. The status bar shows an amber `SAMPLE DATA`
chip whenever canned data is on screen. The same snapshot also serves **automatically,
per request, as a fallback** when a live upstream times out or 5xxs, so a venue outage
degrades to stale data instead of an empty panel.

![Offline mode — full workspace from the recorded snapshot, SAMPLE DATA chip in the status bar](screenshots/08-offline-mode.png)

## Using the terminal

Type a command in the top command line and press **Enter** (`<GO>`). Commands load into the
**active panel** (click a panel or press `Ctrl+1..4`; `Ctrl+M` zooms it).

| Command | Key | What it does |
|---|---|---|
| `HELP` | F1 | Function guide + keyboard map |
| `MOST` | F2 | Most active markets (both venues). `MOST POLITICS` filters by category |
| `MOV` | F3 | Biggest 24h movers — G/L toggles gainers/losers |
| `WEI` | F4 | Market overview by category |
| `N` | F5 | News. `N fed` searches; `N` on a security uses its topic |
| `W` | F6 | Watchlist (press **A** on any list row to add, **X** to remove) |
| `POS` | F7 | Paper positions, live P&L. **C** closes a position |
| `TKT` | F8 | Order ticket (simulated fills against the live book) |
| `DES` | F9 | Market description, rules, related markets |
| `GP` | F10 | Price chart — ranges 1D/1W/1M/ALL, candles on Kalshi (**C**) |
| `BK` | — | Live order book depth |
| free text | — | Searches both venues |

Bloomberg-style forms both work: `GP K:KXELONMARS-99` and `K:KXELONMARS-99 GP`.
Securities are prefixed `K:` (Kalshi ticker) or `P:` (Polymarket id); bare tickers resolve too.
Arrow keys navigate lists; **Enter** drills into a market; typing anywhere focuses the command line.

Paper account starts with **$10,000** (stored in `localStorage` — clear site data to reset).

| Market description | Chart + candles | Order book | Ticket + positions |
|---|---|---|---|
| ![DES](screenshots/02-des.png) | ![GP](screenshots/03-gp-candles.png) | ![BK](screenshots/04-book.png) | ![TKT](screenshots/05-ticket-pos.png) |

## Tests

```
npm test
```

Hermetic smoke suite (`node --test`, no framework): boots the real server in offline mode
and exercises the frontend route, static MIME types, every sample-backed API path, the
single-market lookup shape, the proxy allowlist, path-traversal rejection, and the
GET-only policy. No network, no keys.

## Layout

- `server.js` — zero-dependency Node server: static files + caching API proxy + news RSS→JSON
  + recorded-sample fallback
- `public/` — vanilla ES-module frontend (no framework)
  - `js/api.js` — normalizes both venues into one market model
  - `js/main.js`, `commandline.js`, `bus.js` — workspace, command grammar, event bus
  - `js/panels/*` — one module per terminal function
  - `js/paper.js` — simulated execution engine
- `samples/` — recorded public API responses (the offline snapshot; re-record by running
  the server online and saving the proxied responses)
- `test/` — hermetic smoke tests
- `SPEC.md` — full architecture/contract spec the terminal was built against
- `Prediction-Market-Terminal-User-Guide.pdf` — illustrated user guide

## License

MIT
