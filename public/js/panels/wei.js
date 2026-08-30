// WEI — MARKET OVERVIEW: per-category aggregates, like a world indices screen (list-panels agent)
import * as api from '../api.js';
import * as fmt from '../fmt.js';
import { mountList, badge } from './most.js';

function topCell(m) {
  const s = document.createElement('span');
  s.appendChild(badge(m.venue));
  const t = document.createElement('span');
  t.className = 'yellow';
  t.textContent = ' ' + fmt.trunc(m.ticker || '', 20);
  s.appendChild(t);
  return s;
}

function mount(view) {
  const ctl = mountList(view, {
    load: async () => {
      const u = await api.getUniverse();
      const g = new Map();
      for (const m of u) {
        const cat = m.category || 'OTHER';
        let r = g.get(cat);
        if (!r) { r = { cat, n: 0, vol: 0, wchg: 0, top: m }; g.set(cat, r); }
        r.n++;
        r.vol += m.vol24 || 0;
        r.wchg += (m.vol24 || 0) * Math.abs(m.chg || 0);
        if ((m.vol24 || 0) > (r.top.vol24 || 0)) r.top = m;
      }
      return [...g.values()].sort((a, b) => b.vol - a.vol);
    },
    rowId: r => r.top.id,
    rowPx: r => r.top.yes,
    rowMkt: r => r.top,
    onEnter: r => view.openFn('MOST', [r.cat]),
    cols: [
      { h: 'CATEGORY', w: '14ch', get: r => ({ t: r.cat, c: 'amber' }) },
      { h: 'MKTS', w: '7ch', cls: 'num', get: r => ({ t: String(r.n), c: 'dim' }) },
      { h: 'VOL24H', w: '8ch', cls: 'num', get: r => ({ t: fmt.vol(r.vol), c: 'white' }) },
      { h: 'ΔAVG', w: '6ch', cls: 'num', get: r => ({ t: r.vol > 0 ? ((r.wchg / r.vol) * 100).toFixed(1) : '—', c: 'cyan' }) },
      { h: 'TOP MKT', get: r => ({ el: topCell(r.top) }) },
      { h: 'LAST', w: '7ch', cls: 'num', flash: true, get: r => ({ t: fmt.px(r.top.yes), c: 'white' }) },
      { h: 'CHG', w: '7ch', cls: 'num', get: r => ({ t: fmt.chg(r.top.chg || 0), c: fmt.cls(r.top.chg || 0) }) },
    ],
    footer: rows => rows.reduce((s, r) => s + r.n, 0) + ' MKTS  VOL24 ' + fmt.money(rows.reduce((s, r) => s + r.vol, 0)),
    empty: 'NO DATA',
  });
  return ctl.cleanup;
}

export default { fn: 'WEI', title: 'MARKET OVERVIEW', needsSecurity: false, mount };
