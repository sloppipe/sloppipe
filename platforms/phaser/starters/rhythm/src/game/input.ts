// Keyboard, touch pads and menu buttons. Lane presses are handled the moment the browser delivers
// the event, with the event's own timeStamp (performance.now() clock), so judging never waits for
// a frame. Phaser's own input plugins are off: this file is the only input path.

export type Action = 'confirm' | 'back' | 'pause' | 'retry' | 'calibrate' | 'nudgeDown' | 'nudgeUp' | 'mute' | 'quit';

export interface InputHandlers {
  lane(lane: number, timeStamp: number): void;
  laneUp(lane: number): void;
  action(a: Action): void;
}

/** KeyboardEvent.code -> lane. Two layouts: D F J K, and the arrow keys. */
export const LANE_KEYS: Readonly<Record<string, number>> = {
  KeyD: 0,
  KeyF: 1,
  KeyJ: 2,
  KeyK: 3,
  ArrowLeft: 0,
  ArrowDown: 1,
  ArrowUp: 2,
  ArrowRight: 3,
};

const ACTION_KEYS: Readonly<Record<string, Action>> = {
  Enter: 'confirm',
  Space: 'confirm',
  Escape: 'back',
  KeyP: 'pause',
  KeyR: 'retry',
  KeyC: 'calibrate',
  BracketLeft: 'nudgeDown',
  Minus: 'nudgeDown',
  BracketRight: 'nudgeUp',
  Equal: 'nudgeUp',
  KeyM: 'mute',
  KeyQ: 'quit',
};

export function bindInput(h: InputHandlers): () => void {
  const off: (() => void)[] = [];
  const on = <K extends keyof WindowEventMap>(target: Window | HTMLElement, type: K, fn: (e: WindowEventMap[K]) => void, opts?: AddEventListenerOptions) => {
    target.addEventListener(type, fn as EventListener, opts);
    off.push(() => target.removeEventListener(type, fn as EventListener, opts));
  };

  on(window, 'keydown', (e) => {
    const lane = LANE_KEYS[e.code];
    if (lane !== undefined) {
      e.preventDefault();
      if (!e.repeat) h.lane(lane, e.timeStamp);
      return;
    }
    const a = ACTION_KEYS[e.code];
    if (a) {
      e.preventDefault();
      if (!e.repeat) h.action(a);
    }
  });
  on(window, 'keyup', (e) => {
    const lane = LANE_KEYS[e.code];
    if (lane !== undefined) h.laneUp(lane);
  });

  // Touch pads: one per lane. pointerdown carries the touch's own timestamp.
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('#pads [data-lane]'))) {
    const lane = Number(el.dataset.lane);
    on(el, 'pointerdown', (e) => {
      e.preventDefault();
      el.classList.add('down');
      h.lane(lane, e.timeStamp);
    });
    const up = () => {
      el.classList.remove('down');
      h.laneUp(lane);
    };
    on(el, 'pointerup', up);
    on(el, 'pointercancel', up);
    on(el, 'pointerleave', up);
    on(el, 'contextmenu', (e) => e.preventDefault());
  }
  // Menu buttons (shown per mode by CSS) and a tap on the game itself = confirm.
  for (const el of Array.from(document.querySelectorAll<HTMLElement>('#menu [data-act]'))) {
    on(el, 'click', (e) => {
      e.preventDefault();
      h.action(el.dataset.act as Action);
    });
  }
  const game = document.getElementById('game');
  if (game) on(game, 'pointerdown', () => h.action('confirm'));
  return () => off.forEach((f) => f());
}

/** Touch pads show on devices that report touch, or after the first touch. */
export function setupTouchVisibility(onChange: (visible: boolean) => void): void {
  const show = () => {
    document.body.classList.add('has-touch');
    onChange(true);
  };
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  if (navigator.maxTouchPoints > 0 || coarse) show();
  else window.addEventListener('touchstart', show, { once: true, passive: true });
}
