// PMT — bus.js — tiny pub/sub + global terminal state (core agent)
// Events: 'quotes' (universe refreshed), 'security' (global selection changed),
//         'portfolio' (paper trades changed), 'status' (msg for #st-msg, auto-clear 5s in main.js)

const handlers = Object.create(null);

export const bus = {
  on(evt, fn) {
    (handlers[evt] || (handlers[evt] = [])).push(fn);
    return fn;
  },
  off(evt, fn) {
    const a = handlers[evt];
    if (!a) return;
    const i = a.indexOf(fn);
    if (i >= 0) a.splice(i, 1);
  },
  emit(evt, ...args) {
    const a = handlers[evt];
    if (!a) return;
    for (const fn of a.slice()) {
      try { fn(...args); } catch (err) { console.error('PMT BUS [' + evt + ']', err); }
    }
  },
};

const WATCH_KEY = 'pmt_watchlist';

function loadWatch() {
  try {
    const a = JSON.parse(localStorage.getItem(WATCH_KEY) || '[]');
    return Array.isArray(a) ? a.filter(x => typeof x === 'string') : [];
  } catch { return []; }
}

function saveWatch(list) {
  try { localStorage.setItem(WATCH_KEY, JSON.stringify(list)); } catch { /* storage full/blocked — keep in-memory */ }
}

export const state = {
  lastSecurity: null,          // normalized market object (global "current security")
  watchlist: loadWatch(),      // array of market ids, persisted
  addWatch(id) {
    if (!id || typeof id !== 'string') return;
    if (!state.watchlist.includes(id)) {
      state.watchlist.push(id);
      saveWatch(state.watchlist);
    }
  },
  delWatch(id) {
    const i = state.watchlist.indexOf(id);
    if (i >= 0) {
      state.watchlist.splice(i, 1);
      saveWatch(state.watchlist);
    }
  },
  isWatched(id) {
    return state.watchlist.includes(id);
  },
};
