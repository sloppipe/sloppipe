// Player settings: stored with the storage helper, applied live.

export interface Settings {
  /** Master volume 0..1 (sound effects and music). */
  volume: number;
  /** Music volume 0..1 (relative to master). */
  music: number;
  /** No screen shake, no flashes, fewer particles, no slides. */
  reducedMotion: boolean;
  /** Intents, statuses and card types also shown by letter and shape, in a colour-blind-safe palette. */
  colourSafe: boolean;
}

export function defaultSettings(): Settings {
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  return { volume: 0.8, music: 0.6, reducedMotion: reduce, colourSafe: false };
}

export function readSettings(raw: unknown): Settings {
  const d = defaultSettings();
  const r = (raw ?? {}) as Partial<Settings>;
  const unit = (v: unknown, f: number) => (typeof v === 'number' && v >= 0 && v <= 1 ? v : f);
  return {
    volume: unit(r.volume, d.volume),
    music: unit(r.music, d.music),
    reducedMotion: typeof r.reducedMotion === 'boolean' ? r.reducedMotion : d.reducedMotion,
    colourSafe: typeof r.colourSafe === 'boolean' ? r.colourSafe : d.colourSafe,
  };
}
