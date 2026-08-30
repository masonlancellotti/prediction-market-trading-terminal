// MOV — MOVERS: biggest 24h price moves, GAINERS/LOSERS toggle (list-panels agent)
import * as api from '../api.js';
import { mountList, C } from './most.js';

function mount(view) {
  let mode = 'G';
  let ctl = null;

  const bar = document.createElement('div');
  bar.className = 'btnbar';
  function mkBtn(label) {
    const b = document.createElement('button');
    b.className = 'btn';
    b.textContent = label;
    bar.appendChild(b);
    return b;
  }
  const bG = mkBtn('GAINERS');
  const bL = mkBtn('LOSERS');
  view.el.appendChild(bar);

  function paint() {
    bG.classList.toggle('active', mode === 'G');
    bL.classList.toggle('active', mode === 'L');
    view.setTitle('MOVERS — ' + (mode === 'G' ? 'GAINERS' : 'LOSERS'));
  }
  function setMode(m) {
    if (mode === m) return;
    mode = m;
    paint();
    if (ctl) ctl.refresh();
  }
  bG.addEventListener('click', () => setMode('G'));
  bL.addEventListener('click', () => setMode('L'));
  paint();

  ctl = mountList(view, {
    load: async () => {
      const u = await api.getUniverse();
      const f = u.filter(m => (m.vol24 || 0) > 500);
      f.sort((a, b) => mode === 'G' ? (b.chg || 0) - (a.chg || 0) : (a.chg || 0) - (b.chg || 0));
      return f.slice(0, 30);
    },
    cols: [C.idx(), C.venue(), C.ticker(), C.last(), C.chg(), C.chgPct(), C.vol24()],
    keys: { G: () => setMode('G'), L: () => setMode('L') },
    empty: 'NO MOVERS (VOL24H > 500)',
  });
  return ctl.cleanup;
}

export default { fn: 'MOV', title: 'MOVERS', needsSecurity: false, mount };
