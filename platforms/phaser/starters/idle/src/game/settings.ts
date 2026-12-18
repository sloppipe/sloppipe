// Player settings: stored with the storage helper, applied live.

export interface Settings {
  /** Sound effects on. */
  sound: boolean;
  /** Music on. */
  music: boolean;
  /** No drifting creatures, sparks, flashes or comets; numbers still update. */
  reducedMotion: boolean;
}

export function defaultSettings(): Settings {
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  return { sound: true, music: true, reducedMotion: reduce };
}

export function readSettings(raw: unknown): Settings {
  const d = defaultSettings();
  const r = (raw ?? {}) as Partial<Settings>;
  const b = (v: unknown, f: boolean) => (typeof v === 'boolean' ? v : f);
  return { sound: b(r.sound, d.sound), music: b(r.music, d.music), reducedMotion: b(r.reducedMotion, d.reducedMotion) };
}
