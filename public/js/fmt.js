// PMT — fmt.js — display formatting helpers (SPEC §5.3)
// Prices are probability floats 0–1 internally, displayed as cents 0–100.

export const px = p => (p == null || !isFinite(p)) ? '—' : (p * 100).toFixed(1);

export const chg = c => (c == null || !isFinite(c)) ? '—' : (c > 0 ? '+' : '') + (c * 100).toFixed(1);

export const pct = c => (c == null || !isFinite(c)) ? '—' : (c > 0 ? '+' : '') + (c * 100).toFixed(1) + '%';

const dp1 = x => {
  const s = x.toFixed(1);
  return s.endsWith('.0') ? s.slice(0, -2) : s;
};

// abbreviated volume: 1.2B / 45.3M / 921K / 412 (no decimals under 1K)
export const vol = n => {
  if (n == null || !isFinite(n)) return '—';
  if (n < 0) return '-' + vol(-n);
  if (n >= 999.95e6) return dp1(n / 1e9) + 'B'; // thresholds sit where the lower tier would round to 1000
  if (n >= 999.5e3) return dp1(n / 1e6) + 'M';
  if (n >= 999.5) return Math.round(n / 1e3) + 'K';
  return String(Math.round(n));
};

export const money = n => (n != null && isFinite(n) && n < 0) ? '-$' + vol(-n) : '$' + vol(n);

const p2 = n => String(n).padStart(2, '0');

// "HH:MM:SS" 24h local time
export const ts = ms => {
  if (ms == null || !isFinite(ms)) return '—';
  const d = new Date(ms);
  return p2(d.getHours()) + ':' + p2(d.getMinutes()) + ':' + p2(d.getSeconds());
};

// "MM/DD/YY"
export const dt = ms => {
  if (ms == null || !isFinite(ms)) return '—';
  const d = new Date(ms);
  return p2(d.getMonth() + 1) + '/' + p2(d.getDate()) + '/' + p2(d.getFullYear() % 100);
};

// "HH:MM" in an IANA timezone (formatters cached per tz — called every tick)
const clkFmt = Object.create(null);
export const clock = tz => {
  try {
    const f = clkFmt[tz] || (clkFmt[tz] = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }));
    return f.format(new Date());
  } catch (e) {
    return '--:--';
  }
};

export const trunc = (s, n) => {
  s = String(s == null ? '' : s);
  return s.length > n ? s.slice(0, Math.max(0, n - 1)) + '…' : s;
};

export const cls = c => c > 0 ? 'pos' : c < 0 ? 'neg' : 'flat';

// price-change flash: add .flash-up/.flash-dn, remove after the 600ms animation.
const flashTimers = new WeakMap();
export function flash(el, dir) {
  if (!el || !el.classList) return;
  const c = (dir === 'up' || dir > 0) ? 'flash-up' : 'flash-dn';
  const prev = flashTimers.get(el);
  if (prev) clearTimeout(prev);
  el.classList.remove('flash-up', 'flash-dn');
  void el.offsetWidth; // reflow so re-adding restarts the CSS animation
  el.classList.add(c);
  flashTimers.set(el, setTimeout(() => {
    el.classList.remove(c);
    flashTimers.delete(el);
  }, 600));
}
