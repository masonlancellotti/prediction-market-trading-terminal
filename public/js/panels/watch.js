// W — WATCHLIST: user watchlist (localStorage via bus.state), MOST layout + BID/ASK (list-panels agent)
import * as api from '../api.js';
import { bus, state } from '../bus.js';
import { mountList, C } from './most.js';

function stub(id) {
  return {
    _stub: true, id,
    venue: String(id).startsWith('P:') ? 'POLY' : 'KALSHI',
    ticker: String(id).replace(/^[KP]:/, ''),
    title: 'DATA UNAVAILABLE', subtitle: '',
    yes: null, bid: null, ask: null, prev: null, chg: 0, vol24: 0,
  };
}

function mount(view) {
  let ctl = null;
  ctl = mountList(view, {
    load: async () => {
      const ids = (state.watchlist || []).slice();
      if (!ids.length) return [];
      try { await api.getUniverse(); } catch (e) { /* fall through to per-id fetch */ }
      return Promise.all(ids.map(async id => {
        let m = null;
        try { m = api.resolve(id); } catch (e) { m = null; }
        if (!m) { try { m = await api.getMarket(id); } catch (e) { m = null; } }
        return m || stub(id);
      }));
    },
    cols: [C.idx(), C.venue(), C.ticker(13), C.title(40), C.last(), C.chg(), C.bid(), C.ask(), C.vol24()],
    keys: {
      X: r => {
        if (!r) return;
        state.delWatch(r.id);
        bus.emit('status', 'REMOVED FROM W: ' + (r.ticker || r.id));
        ctl.refresh();
      },
    },
    empty: 'WATCHLIST EMPTY — PRESS A ON ANY LIST ROW',
  });
  return ctl.cleanup;
}

export default { fn: 'W', title: 'WATCHLIST', needsSecurity: false, mount };
