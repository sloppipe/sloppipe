// Keyboard + on-screen touch joystick/buttons -> one sim Input per tick. A press shorter than a
// tick is latched so it is never lost; the sim derives edges from held state.

import type { Input } from '../logic/sim.ts';

type Button = 'start' | 'pause' | 'restart';
type Axis = 'up' | 'down' | 'left' | 'right';

const KEYS: Record<string, Axis | Button | 'mute'> = {
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  Enter: 'start',
  Space: 'start',
  KeyP: 'pause',
  Escape: 'pause',
  KeyR: 'restart',
  KeyM: 'mute',
};

export class InputMixer {
  private readonly held = new Set<string>();
  private readonly latched = new Set<Button | Axis>();
  /** Joystick vector, x right, y forward, each -1..1 (0 when released). */
  stick = { x: 0, y: 0, active: false };
  onMute: () => void = () => {};
  onGesture: () => void = () => {};

  constructor(canvas: HTMLElement) {
    window.addEventListener('keydown', (e) => {
      const k = KEYS[e.code];
      if (!k) return;
      e.preventDefault();
      this.onGesture();
      if (k === 'mute') {
        if (!e.repeat) this.onMute();
        return;
      }
      this.held.add(e.code);
      this.latched.add(k);
    });
    window.addEventListener('keyup', (e) => this.held.delete(e.code));
    window.addEventListener('blur', () => this.held.clear());
    // Tap or click on the game = start (title and finish screens).
    canvas.addEventListener('pointerdown', () => {
      this.onGesture();
      this.latched.add('start');
    });
    this.bindButtons();
    this.bindStick();
  }

  private bindButtons(): void {
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('#touch [data-k]'))) {
      const b = el.dataset.k as Button;
      const pointers = new Set<number>();
      const sync = () => {
        if (pointers.size) this.held.add(`touch:${b}`);
        else this.held.delete(`touch:${b}`);
        el.classList.toggle('down', pointers.size > 0);
      };
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.onGesture();
        pointers.add(e.pointerId);
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          /* synthetic pointers may not be capturable */
        }
        this.latched.add(b);
        sync();
      });
      const up = (e: PointerEvent) => {
        pointers.delete(e.pointerId);
        sync();
      };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('lostpointercapture', up);
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    }
  }

  /** Floating joystick: the base sits where the thumb lands inside the stick zone. */
  private bindStick(): void {
    const zone = document.getElementById('stick-zone');
    const base = document.getElementById('stick');
    const knob = document.getElementById('knob');
    if (!zone || !base || !knob) return;
    let id: number | null = null;
    let cx = 0;
    let cy = 0;
    const radius = () => base.getBoundingClientRect().width / 2;
    const place = (x: number, y: number) => {
      const r = radius();
      let dx = x - cx;
      let dy = y - cy;
      const d = Math.hypot(dx, dy);
      if (d > r) {
        dx *= r / d;
        dy *= r / d;
      }
      knob.style.transform = `translate(${dx}px, ${dy}px)`;
      const dead = 0.18;
      const nx = dx / r;
      const ny = -dy / r;
      const mag = Math.hypot(nx, ny);
      const k = mag < dead ? 0 : (mag - dead) / (1 - dead) / mag;
      this.stick = { x: nx * k, y: ny * k, active: true };
    };
    zone.addEventListener('pointerdown', (e) => {
      if (id !== null) return;
      e.preventDefault();
      e.stopPropagation();
      this.onGesture();
      id = e.pointerId;
      try {
        zone.setPointerCapture(e.pointerId);
      } catch {
        /* synthetic pointers may not be capturable */
      }
      const zr = zone.getBoundingClientRect();
      const r = radius();
      // Keep the whole base inside the zone.
      cx = Math.min(zr.right - r, Math.max(zr.left + r, e.clientX));
      cy = Math.min(zr.bottom - r, Math.max(zr.top + r, e.clientY));
      base.style.left = `${cx - zr.left - r}px`;
      base.style.top = `${cy - zr.top - r}px`;
      base.classList.add('active');
      place(e.clientX, e.clientY);
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId === id) place(e.clientX, e.clientY);
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = null;
      knob.style.transform = '';
      base.classList.remove('active');
      this.stick = { x: 0, y: 0, active: false };
    };
    zone.addEventListener('pointerup', end);
    zone.addEventListener('pointercancel', end);
    zone.addEventListener('lostpointercapture', end);
  }

  private axis(a: Axis): boolean {
    for (const [code, k] of Object.entries(KEYS)) if (k === a && this.held.has(code)) return true;
    return this.latched.has(a);
  }

  private button(b: Button): boolean {
    for (const [code, k] of Object.entries(KEYS)) if (k === b && this.held.has(code)) return true;
    return this.held.has(`touch:${b}`) || this.latched.has(b);
  }

  /** Held-or-latched state for this tick; clears the latches. */
  sample(): Input {
    const kx = (this.axis('right') ? 1 : 0) - (this.axis('left') ? 1 : 0);
    const ky = (this.axis('up') ? 1 : 0) - (this.axis('down') ? 1 : 0);
    const out: Input = {
      throttle: ky !== 0 ? ky : this.stick.y,
      steer: kx !== 0 ? kx : this.stick.x,
      start: this.button('start'),
      pause: this.button('pause'),
      restart: this.button('restart'),
    };
    this.latched.clear();
    return out;
  }
}

/** Touch controls show on devices that report touch, or after the first touch. */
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
