// Small persistent key-value store over localStorage, with an in-memory fallback when storage is
// blocked (private mode, sandboxed iframes, disabled cookies, quota). The game keeps working
// either way; `persistent` says whether progress will survive a reload.

export interface Store {
  readonly persistent: boolean;
  /** Parsed JSON for `key`, or `fallback` when missing or unreadable. */
  get<T>(key: string, fallback: T): T;
  /** Save `value` as JSON. Returns false (and keeps it in memory) when storage refused. */
  set(key: string, value: unknown): boolean;
  /** The stored text as is (null when missing), for data that must be checked before parsing. */
  getText(key: string): string | null;
  /** Store text as is. Returns false (and keeps it in memory) when storage refused. */
  setText(key: string, text: string): boolean;
}

export function createStore(prefix: string): Store {
  const memory = new Map<string, string>();
  let ls: Storage | null = null;
  try {
    const probe = `${prefix}:probe`;
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    ls = window.localStorage;
  } catch {
    ls = null;
  }
  return {
    get persistent() {
      return ls !== null;
    },
    get<T>(key: string, fallback: T): T {
      let text: string | null | undefined = memory.get(key);
      if (text === undefined && ls) {
        try {
          text = ls.getItem(`${prefix}:${key}`);
        } catch {
          text = null;
        }
      }
      if (text === undefined || text === null) return fallback;
      try {
        return JSON.parse(text) as T;
      } catch {
        return fallback;
      }
    },
    set(key: string, value: unknown): boolean {
      return this.setText(key, JSON.stringify(value));
    },
    getText(key: string): string | null {
      const m = memory.get(key);
      if (m !== undefined) return m;
      if (!ls) return null;
      try {
        return ls.getItem(`${prefix}:${key}`);
      } catch {
        return null;
      }
    },
    setText(key: string, text: string): boolean {
      memory.set(key, text);
      if (!ls) return false;
      try {
        ls.setItem(`${prefix}:${key}`, text);
        return true;
      } catch {
        return false;
      }
    },
  };
}
