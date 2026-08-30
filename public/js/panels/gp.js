// PMT panels/gp.js — GP: PRICE GRAPH (detail-panels agent).
// Range btnbar 1D/1W/1M/ALL (keys 1/W/M/A), LINE/CNDL toggle (key C, only when
// candles exist), stats line, crosshair, 60s refresh, resize-safe.

import * as api from '../api.js';
import * as fmt from '../fmt.js';
import { drawChart, attachCrosshair } from '../chart.js';

const RANGES = ['1D', '1W', '1M', 'ALL'];
const RANGE_KEYS = { '1': '1D', W: '1W', M: '1M', A: 'ALL' };

const esc = s => String(s == null ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export default {
  fn: 'GP',
  title: 'PRICE GRAPH',
  needsSecurity: true,
  mount(view) {
    const mkt = typeof view.security === 'string' ? api.resolve(view.security) : view.security;
    if (!mkt) {
      view.el.innerHTML = '<div class="panel-msg">SPECIFY A SECURITY, E.G. GP K:KXELONMARS-99</div>';
      return;
    }

    view.el.innerHTML =
      '<div style="display:flex;flex-direction:column;height:100%;min-height:0;">' +
        '<div data-gp="stats" style="flex:none;padding:3px 6px;font-size:12px;white-space:nowrap;overflow:hidden;"></div>' +
        '<div data-gp="bar" class="btnbar" style="flex:none;padding:0 6px 3px;"></div>' +
        '<div style="flex:1 1 auto;min-height:0;position:relative;">' +
          '<canvas data-gp="cv" style="position:absolute;left:0;top:0;width:100%;height:100%;display:block;"></canvas>' +
          '<div data-gp="msg" style="position:absolute;left:0;top:0;right:0;bottom:0;display:none;align-items:center;justify-content:center;"></div>' +
        '</div>' +
      '</div>';
    const q = s => view.el.querySelector('[data-gp="' + s + '"]');
    const statsEl = q('stats'), barEl = q('bar'), cv = q('cv'), msgEl = q('msg');

    const a0 = String((view.args && view.args[0]) || '').toUpperCase();
    let range = RANGES.includes(a0) ? a0 : '1D';
    let mode = 'line';
    let data = null, candlesExist = false, seq = 0;

    function msg(html, cls) {
      msgEl.innerHTML = '<div class="panel-msg' + (cls ? ' ' + cls : '') + '">' + html + '</div>';
      msgEl.style.display = 'flex';
      cv.style.display = 'none';
    }
    function clearMsg() {
      msgEl.style.display = 'none';
      cv.style.display = 'block';
    }

    function seriesFor() {
      if (!data) return null;
      const pts = (data.points && data.points.length) ? data.points
        : (data.candles ? data.candles.map(k => ({ t: k.t, p: k.c })) : []);
      return { points: pts, candles: data.candles || null };
    }

    function ohlc() {
      if (data && data.candles && data.candles.length) {
        const cs = data.candles;
        let h = -Infinity, l = Infinity;
        for (const k of cs) { if (k.h > h) h = k.h; if (k.l < l) l = k.l; }
        return { o: cs[0].o, h, l, c: cs[cs.length - 1].c, n: cs.length, bars: true };
      }
      const pts = (data && data.points) || [];
      if (!pts.length) return null;
      let h = -Infinity, l = Infinity;
      for (const p of pts) { if (p.p > h) h = p.p; if (p.p < l) l = p.p; }
      return { o: pts[0].p, h, l, c: pts[pts.length - 1].p, n: pts.length, bars: false };
    }

    function renderStats() {
      const s = ohlc();
      let htm = '<span class="yellow">' + esc(mkt.ticker) + '</span>';
      if (s) {
        const ch = s.c - s.o;
        htm += '&nbsp; <span class="white">LAST ' + fmt.px(s.c) + '</span>' +
          ' <span class="' + fmt.cls(ch) + '">' + fmt.chg(ch) + '</span>' +
          '&nbsp; <span class="dim">' + range +
          '&nbsp; O ' + fmt.px(s.o) + '&nbsp; H ' + fmt.px(s.h) +
          '&nbsp; L ' + fmt.px(s.l) + '&nbsp; C ' + fmt.px(s.c) +
          '&nbsp;· ' + s.n + (s.bars ? ' BARS' : ' PTS') + '</span>';
      } else {
        htm += '&nbsp; <span class="dim">' + range + '</span>';
      }
      statsEl.innerHTML = htm;
    }

    function renderBar() {
      let htm = RANGES.map(r =>
        '<button class="btn' + (r === range ? ' active' : '') + '" data-r="' + r + '">' + r + '</button>'
      ).join('');
      if (candlesExist) {
        htm += '<span style="display:inline-block;width:10px;"></span>' +
          '<button class="btn' + (mode === 'line' ? ' active' : '') + '" data-m="line">LINE</button>' +
          '<button class="btn' + (mode === 'candles' ? ' active' : '') + '" data-m="candles">CNDL</button>';
      }
      barEl.innerHTML = htm;
    }

    function draw() {
      const s = seriesFor();
      if (!s) return;
      if (!(s.points.length || (s.candles && s.candles.length))) { msg('NO HISTORY DATA'); return; }
      clearMsg();
      drawChart(cv, s, { mode });
    }

    function setRange(r) {
      if (!RANGES.includes(r) || r === range) return;
      range = r;
      data = null;
      renderBar();
      renderStats();
      load(true);
    }

    function setMode(m) {
      if (m === mode || (m === 'candles' && !candlesExist)) return;
      mode = m;
      renderBar();
      renderStats();
      draw();
    }

    async function load(wait) {
      const my = ++seq;
      if (wait || !data) msg('WAIT…', 'blink');
      try {
        const h = await api.getHistory(mkt, range);
        if (my !== seq) return;
        data = h || { points: [], candles: null };
        candlesExist = !!(data.candles && data.candles.length);
        if (!candlesExist && mode === 'candles') mode = 'line';
        renderBar();
        renderStats();
        draw();
        view.setStatus('');
      } catch (e) {
        if (my !== seq) return;
        if (!data) msg('DATA UNAVAILABLE — RETRYING', 'neg');
        else view.setStatus('RETRYING');
      }
    }

    barEl.addEventListener('click', ev => {
      const b = ev.target.closest('button');
      if (!b) return;
      if (b.dataset.r) setRange(b.dataset.r);
      else if (b.dataset.m) setMode(b.dataset.m);
    });

    view.onKey(ev => {
      const k = ev && ev.key;
      if (k == null) return false;
      const K = String(k).toUpperCase();
      if (RANGE_KEYS[K]) { setRange(RANGE_KEYS[K]); return true; }
      if (K === 'C' && candlesExist) { setMode(mode === 'line' ? 'candles' : 'line'); return true; }
      return false;
    });

    const detach = attachCrosshair(cv);
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(draw);
    });
    ro.observe(view.el);

    view.timer(() => load(false), 60000);
    renderBar();
    renderStats();
    load(true);

    return () => {
      seq++;
      ro.disconnect();
      cancelAnimationFrame(raf);
      detach();
    };
  }
};
