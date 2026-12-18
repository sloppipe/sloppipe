// Big numbers that stay readable: 0..999 as plain digits, then three significant digits with a
// suffix (K, M, B, T, Qa, Qi, Sx, Sp, Oc, No, Dc), then scientific (1.23e36).
//
// Balances round DOWN and prices round UP, so a balance shown as at least a price is always
// really enough (the button state is the truth either way).

const SUFFIX = ['', 'K', 'M', 'B', 'T', 'Qa', 'Qi', 'Sx', 'Sp', 'Oc', 'No', 'Dc'];

/** Largest value any counter may hold; everything is clamped below it (no Infinity). */
export const MAX = 1e300;

/** Finite, non-negative, at most MAX. NaN becomes 0. */
export function safe(n: number): number {
  if (!(n > 0)) return 0;
  return n > MAX ? MAX : n;
}

type Mode = 'down' | 'up' | 'near';

function round(x: number, decimals: number, mode: Mode): number {
  const f = 10 ** decimals;
  // The tiny nudge keeps 1.15 * 100 = 114.99999999999999 from flooring to 114.
  const v = x * f;
  const r = mode === 'down' ? Math.floor(v * (1 + 1e-12)) : mode === 'up' ? Math.ceil(v * (1 - 1e-12)) : Math.round(v);
  return r / f;
}

/** Format n. `mode` 'down' for balances, 'up' for prices, 'near' for rates. */
export function fmt(n: number, mode: Mode = 'down'): string {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n < 1000) {
    // Small rates keep one decimal (0.4/s); everything else is whole.
    if (mode === 'near' && n < 100 && !Number.isInteger(n)) {
      const r = round(n, 1, 'near');
      return r >= 100 ? '100' : String(r);
    }
    const r = round(n, 0, mode);
    if (r < 1000) return String(r);
    n = r;
  }
  let exp = Math.floor(Math.log10(n));
  for (let pass = 0; pass < 2; pass++) {
    const group = Math.floor(exp / 3);
    if (group >= SUFFIX.length) {
      const m = round(n / 10 ** exp, 2, mode);
      if (m >= 10) {
        exp++;
        continue;
      }
      return `${m.toFixed(2)}e${exp}`;
    }
    const scaled = n / 10 ** (group * 3);
    const decimals = 2 - Math.floor(Math.log10(scaled) + 1e-12);
    const r = round(scaled, Math.max(0, decimals), mode);
    if (r >= 1000) {
      exp = (group + 1) * 3;
      n = Math.max(n, 10 ** exp);
      continue;
    }
    return `${r.toFixed(Math.max(0, 2 - Math.floor(Math.log10(r) + 1e-12)))}${SUFFIX[group]}`;
  }
  return `${round(n / 10 ** exp, 2, mode).toFixed(2)}e${exp}`;
}

/** "2h 05m", "14m 03s", "42s". */
export function duration(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m ${String(sec).padStart(2, '0')}s`;
  return `${sec}s`;
}
