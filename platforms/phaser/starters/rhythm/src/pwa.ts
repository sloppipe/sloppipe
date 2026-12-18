// Installable web build, the browser side (shared by every phaser starter, byte for byte).
//
// Registers ./sw.js only where a service worker can work: a secure context (HTTPS, or localhost /
// 127.0.0.1) over http(s) with a real origin. Everywhere else it does nothing and says nothing:
// the Studio play frame (sandboxed, opaque origin, storage blocked), file://, plain http:// on a
// LAN address. Every failure is caught; the game never depends on any of this.
//
// Updates: a new build installs in the background and waits. A small "New version" bar offers a
// reload; nothing reloads until the player taps it. Saves live in localStorage, which updates
// never touch. Listen for `gametime:update` on window to save right before that reload.

export interface PwaStatus {
  /** 'off': not available here (see reason); 'registered': worker installed; 'controlled': this page runs from the cache. */
  state: 'off' | 'starting' | 'registered' | 'controlled';
  reason: '' | 'insecure' | 'protocol' | 'sandboxed' | 'unsupported' | 'failed';
  /** A newer build is installed and waiting for the player's reload. */
  update: boolean;
}

const status: PwaStatus = { state: 'off', reason: '', update: false };

/** Read-only copy for tests and tooling. */
export function pwaStatus(): PwaStatus {
  return { ...status };
}

function available(): PwaStatus['reason'] {
  try {
    if (location.protocol !== 'https:' && location.protocol !== 'http:') return 'protocol';
    if (!window.isSecureContext) return 'insecure';
    if (window.origin === 'null') return 'sandboxed';
    // Reading navigator.serviceWorker itself throws in some sandboxed frames.
    if (!('serviceWorker' in navigator) || !navigator.serviceWorker) return 'unsupported';
    return '';
  } catch {
    return 'sandboxed';
  }
}

const CSS = `
.gt-update{position:fixed;left:50%;top:calc(env(safe-area-inset-top,0px) + 8px);transform:translateX(-50%);z-index:2147483000;
display:flex;align-items:center;gap:4px;padding:4px 4px 4px 12px;border-radius:999px;font:500 13px/1 system-ui,sans-serif;
color:#fff;background:rgba(16,16,20,.88);box-shadow:0 2px 10px rgba(0,0,0,.35);white-space:nowrap}
.gt-update button{font:inherit;color:inherit;background:rgba(255,255,255,.14);border:0;border-radius:999px;min-height:36px;min-width:36px;padding:0 12px;cursor:pointer}
.gt-update button:focus-visible{outline:2px solid #fff;outline-offset:1px}
.gt-update button[data-pwa="later"]{padding:0;background:transparent}
`;

function showPrompt(reg: ServiceWorkerRegistration, onAccept: () => void): void {
  status.update = true;
  if (document.querySelector('[data-pwa="update"]')) return;
  const style = document.createElement('style');
  style.textContent = CSS;
  const bar = document.createElement('div');
  bar.className = 'gt-update';
  bar.dataset.pwa = 'update';
  bar.setAttribute('role', 'status');
  const label = document.createElement('span');
  label.textContent = 'New version';
  const reload = document.createElement('button');
  reload.type = 'button';
  reload.dataset.pwa = 'reload';
  reload.textContent = 'Reload';
  reload.title = 'Reload into the new version (progress is kept)';
  const later = document.createElement('button');
  later.type = 'button';
  later.dataset.pwa = 'later';
  later.textContent = '\u00d7';
  later.title = 'Later (the new version loads next time)';
  later.setAttribute('aria-label', 'Later');
  // Game key handlers must not see presses meant for these buttons.
  bar.addEventListener('keydown', (e) => e.stopPropagation());
  reload.addEventListener('click', () => {
    onAccept();
    window.dispatchEvent(new Event('gametime:update'));
    const waiting = reg.waiting;
    if (waiting) waiting.postMessage({ type: 'gametime-pwa:activate' });
    else location.reload();
  });
  later.addEventListener('click', () => {
    bar.remove();
    style.remove();
  });
  bar.append(label, reload, later);
  document.head.append(style);
  document.body.append(bar);
}

/** Call once at start-up. Safe everywhere; does nothing where it cannot work. */
export function startPwa(): void {
  // Read-only observation for tests and tooling, like __GAME_STATE__.
  Object.defineProperty(window, '__GAME_PWA__', { enumerable: true, get: pwaStatus });
  const why = available();
  if (why) {
    status.reason = why;
    return;
  }
  status.state = 'starting';
  try {
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.href = './manifest.webmanifest';
    document.head.append(link);
    const sw = navigator.serviceWorker;
    let accepted = false;
    let reloading = false;
    sw.addEventListener('controllerchange', () => {
      status.state = 'controlled';
      // Only the player's own choice reloads (the first install also changes the controller).
      if (accepted && !reloading) {
        reloading = true;
        location.reload();
      }
    });
    const register = () =>
      sw
        .register('./sw.js', { scope: './' })
        .then((reg) => {
          status.state = sw.controller ? 'controlled' : 'registered';
          const offer = () => showPrompt(reg, () => (accepted = true));
          const track = (w: ServiceWorker | null) =>
            w?.addEventListener('statechange', () => {
              if (w.state === 'installed' && sw.controller) offer();
            });
          if (reg.waiting && sw.controller) offer();
          track(reg.installing);
          reg.addEventListener('updatefound', () => track(reg.installing));
          // Look for a newer build now and whenever the game comes back to the foreground.
          const check = () => reg.update().catch(() => undefined);
          if (sw.controller) void check();
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') void check();
          });
        })
        .catch(() => {
          status.state = 'off';
          status.reason = 'failed';
        });
    if (document.readyState === 'complete') void register();
    else window.addEventListener('load', () => void register(), { once: true });
  } catch {
    status.state = 'off';
    status.reason = 'failed';
  }
}
