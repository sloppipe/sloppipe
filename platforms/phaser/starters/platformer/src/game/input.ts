// Keyboard + on-screen touch buttons -> one sim Input per tick. A press shorter than a tick is
// latched so it is never lost; the sim derives edges from held state.

import Phaser from 'phaser';
import type { Input } from '../logic/sim.ts';

type Button = keyof Input;
const BUTTONS: readonly Button[] = ['left', 'right', 'jump', 'start', 'pause', 'restart'];

const KEYMAP: Record<Button, string[]> = {
  left: ['LEFT', 'A'],
  right: ['RIGHT', 'D'],
  jump: ['SPACE', 'UP', 'W', 'Z', 'X'],
  start: ['ENTER'],
  pause: ['P', 'ESC'],
  restart: ['R'],
};

export class InputMixer {
  private readonly held = new Map<string, boolean>();
  private readonly latched = new Set<Button>();
  private readonly keys: Partial<Record<Button, Phaser.Input.Keyboard.Key[]>> = {};
  private readonly cleanup: (() => void)[] = [];
  onMute: () => void = () => {};

  constructor(scene: Phaser.Scene) {
    const kb = scene.input.keyboard;
    if (kb) {
      for (const b of BUTTONS) {
        this.keys[b] = KEYMAP[b].map((k) => {
          const key = kb.addKey(k);
          key.on(Phaser.Input.Keyboard.Events.DOWN, () => this.latched.add(b));
          return key;
        });
      }
      const m = kb.addKey('M');
      m.on(Phaser.Input.Keyboard.Events.DOWN, () => this.onMute());
    }
    // Tap/click on the game itself = start (title and clear screens).
    scene.input.on(Phaser.Input.Events.POINTER_DOWN, () => this.latched.add('start'));
    this.bindTouchButtons();
  }

  private bindTouchButtons(): void {
    const root = document.getElementById('touch');
    if (!root) return;
    for (const el of Array.from(root.querySelectorAll<HTMLElement>('[data-k]'))) {
      const b = el.dataset.k as Button;
      if (!BUTTONS.includes(b)) continue;
      const pointers = new Set<number>();
      const sync = () => {
        this.held.set(`touch:${b}`, pointers.size > 0);
        el.classList.toggle('down', pointers.size > 0);
      };
      const down = (e: PointerEvent) => {
        e.preventDefault();
        pointers.add(e.pointerId);
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          /* synthetic pointers may not be capturable */
        }
        this.latched.add(b);
        sync();
      };
      const up = (e: PointerEvent) => {
        pointers.delete(e.pointerId);
        sync();
      };
      el.addEventListener('pointerdown', down);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('lostpointercapture', up);
      el.addEventListener('contextmenu', (e) => e.preventDefault());
      this.cleanup.push(() => {
        el.removeEventListener('pointerdown', down);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        el.removeEventListener('lostpointercapture', up);
      });
    }
  }

  /** Held-or-latched state for this tick; clears the latches. */
  sample(): Input {
    const out = {} as Input;
    for (const b of BUTTONS) {
      const key = (this.keys[b] ?? []).some((k) => k.isDown);
      out[b] = key || this.held.get(`touch:${b}`) === true || this.latched.has(b);
    }
    this.latched.clear();
    return out;
  }

  destroy(): void {
    for (const f of this.cleanup) f();
  }
}

/** Touch buttons show on devices that report touch, or after the first touch. */
export function setupTouchVisibility(onChange: (visible: boolean) => void): void {
  const root = document.getElementById('touch');
  if (!root) return;
  const show = () => {
    root.hidden = false;
    document.body.classList.add('has-touch');
    onChange(true);
  };
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  if (navigator.maxTouchPoints > 0 || coarse) show();
  else window.addEventListener('touchstart', show, { once: true, passive: true });
}
