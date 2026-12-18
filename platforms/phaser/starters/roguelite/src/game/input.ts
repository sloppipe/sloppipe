// Keyboard, gamepad and touch -> one sim Input per tick, plus menu events. A press shorter than a
// tick is latched so it is never lost. Keys are read from window events (by `code`, so layouts
// do not matter); the gamepad is polled once per frame through the standard Gamepad API.

import type { Input } from '../logic/sim.ts';

export type Device = 'keyboard' | 'gamepad' | 'touch';
export type MenuKey = 'up' | 'down' | 'left' | 'right' | 'ok' | 'back';

const MOVE: Record<string, [number, number]> = {
  ArrowUp: [0, -1],
  KeyW: [0, -1],
  ArrowDown: [0, 1],
  KeyS: [0, 1],
  ArrowLeft: [-1, 0],
  KeyA: [-1, 0],
  ArrowRight: [1, 0],
  KeyD: [1, 0],
};
const FIRE = new Set(['Space', 'KeyJ', 'KeyZ']);
const DASH = new Set(['ShiftLeft', 'ShiftRight', 'KeyK', 'KeyX']);
const DEAD = 0.25;

export class Controls {
  device: Device = 'keyboard';
  onPause: () => void = () => {};
  onMute: () => void = () => {};
  onMenu: (k: MenuKey) => void = () => {};
  /** Set by the scene: true while a menu (not the run) has the input. */
  menuOpen = false;
  private readonly keys = new Set<string>();
  private readonly latched = new Set<'fire' | 'dash'>();
  private readonly stick = { x: 0, y: 0, id: -1, ox: 0, oy: 0 };
  private touchFire = false;
  private pad = { x: 0, y: 0, fire: false, dash: false };
  private padPrev = new Set<string>();
  private readonly cleanup: (() => void)[] = [];

  constructor() {
    const down = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      this.device = 'keyboard';
      if (e.repeat) return;
      this.keys.add(e.code);
      if (FIRE.has(e.code) && !this.menuOpen) this.latched.add('fire');
      if (DASH.has(e.code)) this.latched.add('dash');
      if (e.code === 'KeyP' || e.code === 'Escape') this.onPause();
      if (e.code === 'KeyM') this.onMute();
      if (this.menuOpen) {
        const k = ({ ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' } as Record<string, MenuKey>)[e.code];
        if (k) {
          e.preventDefault();
          this.onMenu(k);
        }
      } else if (MOVE[e.code] || FIRE.has(e.code)) e.preventDefault();
    };
    const up = (e: KeyboardEvent) => this.keys.delete(e.code);
    const blur = () => this.keys.clear();
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    window.addEventListener('blur', blur);
    this.cleanup.push(() => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', blur);
    });
    this.bindTouch();
  }

  private bindTouch(): void {
    const zone = document.getElementById('stick');
    const knob = document.getElementById('knob');
    if (zone && knob) {
      const R = 46;
      const move = (e: PointerEvent) => {
        if (e.pointerId !== this.stick.id) return;
        let dx = e.clientX - this.stick.ox;
        let dy = e.clientY - this.stick.oy;
        const l = Math.hypot(dx, dy);
        if (l > R) (dx = (dx / l) * R), (dy = (dy / l) * R);
        this.stick.x = dx / R;
        this.stick.y = dy / R;
        knob.style.transform = `translate(${dx}px, ${dy}px)`;
      };
      const start = (e: PointerEvent) => {
        e.preventDefault();
        this.device = 'touch';
        this.stick.id = e.pointerId;
        const r = zone.getBoundingClientRect();
        this.stick.ox = e.clientX;
        this.stick.oy = e.clientY;
        knob.parentElement!.style.left = `${e.clientX - r.left}px`;
        knob.parentElement!.style.top = `${e.clientY - r.top}px`;
        zone.classList.add('down');
        try {
          zone.setPointerCapture(e.pointerId);
        } catch {
          /* synthetic pointers may not be capturable */
        }
        move(e);
      };
      const end = (e: PointerEvent) => {
        if (e.pointerId !== this.stick.id) return;
        this.stick.id = -1;
        this.stick.x = 0;
        this.stick.y = 0;
        knob.style.transform = '';
        zone.classList.remove('down');
      };
      zone.addEventListener('pointerdown', start);
      zone.addEventListener('pointermove', move);
      zone.addEventListener('pointerup', end);
      zone.addEventListener('pointercancel', end);
      this.cleanup.push(() => {
        zone.removeEventListener('pointerdown', start);
        zone.removeEventListener('pointermove', move);
        zone.removeEventListener('pointerup', end);
        zone.removeEventListener('pointercancel', end);
      });
    }
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('#touch [data-k]'))) {
      const k = el.dataset.k;
      const pointers = new Set<number>();
      const sync = () => {
        el.classList.toggle('down', pointers.size > 0);
        if (k === 'fire') this.touchFire = pointers.size > 0;
      };
      const down = (e: PointerEvent) => {
        e.preventDefault();
        this.device = 'touch';
        pointers.add(e.pointerId);
        if (k === 'fire') this.latched.add('fire');
        if (k === 'dash') this.latched.add('dash');
        if (k === 'pause') this.onPause();
        sync();
      };
      const up = (e: PointerEvent) => {
        pointers.delete(e.pointerId);
        sync();
      };
      el.addEventListener('pointerdown', down);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
      el.addEventListener('pointerleave', up);
      el.addEventListener('contextmenu', (e) => e.preventDefault());
      this.cleanup.push(() => {
        el.removeEventListener('pointerdown', down);
        el.removeEventListener('pointerup', up);
        el.removeEventListener('pointercancel', up);
        el.removeEventListener('pointerleave', up);
      });
    }
  }

  /** Read the first connected gamepad (standard mapping). Call once per frame. */
  pollGamepad(): void {
    const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
    const gp = Array.from(pads ?? []).find((p) => p && p.connected);
    if (!gp) {
      this.pad = { x: 0, y: 0, fire: false, dash: false };
      return;
    }
    const b = (i: number) => gp.buttons[i]?.pressed === true;
    let x = gp.axes[0] ?? 0;
    let y = gp.axes[1] ?? 0;
    if (Math.hypot(x, y) < DEAD) (x = 0), (y = 0);
    if (b(14)) x = -1;
    if (b(15)) x = 1;
    if (b(12)) y = -1;
    if (b(13)) y = 1;
    const now = new Set<string>();
    const fire = b(0) || b(7) || b(5);
    const dash = b(1) || b(6) || b(4);
    if (fire) now.add('fire');
    if (dash) now.add('dash');
    if (b(9)) now.add('start');
    if (b(12) || y < -0.6) now.add('up');
    if (b(13) || y > 0.6) now.add('down');
    if (b(14) || x < -0.6) now.add('left');
    if (b(15) || x > 0.6) now.add('right');
    if (b(0)) now.add('ok');
    if (b(1)) now.add('back');
    const edge = (k: string) => now.has(k) && !this.padPrev.has(k);
    if (now.size > 0 || x !== 0 || y !== 0) this.device = 'gamepad';
    if (edge('start')) this.onPause();
    if (this.menuOpen) {
      for (const k of ['up', 'down', 'left', 'right', 'ok', 'back'] as const) if (edge(k)) this.onMenu(k);
    } else {
      if (edge('fire')) this.latched.add('fire');
      if (edge('dash')) this.latched.add('dash');
    }
    this.padPrev = now;
    this.pad = { x, y, fire: fire && !this.menuOpen, dash };
  }

  /** Held-or-latched input for this tick; clears the latches. */
  sample(): Input {
    let x = this.stick.x + this.pad.x;
    let y = this.stick.y + this.pad.y;
    for (const [code, [dx, dy]] of Object.entries(MOVE))
      if (this.keys.has(code)) {
        x += dx;
        y += dy;
      }
    const held = (set: Set<string>) => [...set].some((c) => this.keys.has(c));
    const out: Input = {
      x: Math.max(-1, Math.min(1, x)),
      y: Math.max(-1, Math.min(1, y)),
      fire: held(FIRE) || this.touchFire || this.pad.fire || this.latched.has('fire'),
      dash: held(DASH) || this.pad.dash || this.latched.has('dash'),
    };
    this.latched.clear();
    return out;
  }

  /** Forget held keys and latches (menus opening, the page hiding). */
  release(): void {
    this.keys.clear();
    this.latched.clear();
  }

  destroy(): void {
    for (const f of this.cleanup) f();
  }
}

/** Touch controls show on devices that report touch, or after the first touch. */
export function setupTouchVisibility(onChange: (visible: boolean) => void): void {
  const root = document.getElementById('touch');
  if (!root) return;
  const show = () => {
    document.body.classList.add('has-touch');
    onChange(true);
  };
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  if (navigator.maxTouchPoints > 0 || coarse) show();
  else window.addEventListener('touchstart', show, { once: true, passive: true });
}
