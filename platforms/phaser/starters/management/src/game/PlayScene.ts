// The only Phaser scene: owns the simulation, applies the panel's actions, steps shop time at the
// chosen speed (from performance.now(), not Phaser's clamped delta) and draws the shop. Rendering
// reads the sim and its events; it never changes game state by itself.

import Phaser from 'phaser';
import { ECONOMY } from '../economy.ts';
import { SAVE_KEY, deserialize, serialize } from '../logic/save.ts';
import { act, createSim, inProgress, tick, type Action, type DayReport, type Sim, type SimEvent } from '../logic/sim.ts';
import { ticksDue, type Speed } from '../logic/time.ts';
import { COUNTER, DOOR, FLOOR_Y, H, OVEN, W, WINDOW, makeTextures, skyColor } from './art.ts';
import { Music, playSfx, type SfxName } from './audio.ts';
import { Panel, type UiAction } from './ui.ts';

export const VIEW = { w: W, h: H } as const;
const FONT = '"DejaVu Sans", system-ui, sans-serif';
const eco = ECONOMY;

export interface Observation {
  ready: boolean;
  screen: 'title' | 'game';
  phase: Sim['phase'] | null;
  speed: Speed;
  seed: number;
  day: number;
  days: number;
  tick: number;
  openTicks: number;
  clock: string;
  cash: number;
  rep: number;
  stock: Record<string, number>;
  shelf: Record<string, number>;
  inOven: Record<string, number>;
  prices: Record<string, number>;
  line: number;
  today: DayReport | null;
  history: DayReport[];
  ledger: Sim['ledger'] | null;
  flows: Sim['flows'] | null;
  result: Sim['result'];
  /** Total ticks stepped and frames drawn since load (progress markers for tests). */
  ticks: number;
  frames: number;
  save: { day: number; phase: string; tick: number; cash: number } | null;
  message: string;
  lastRefusal: string | null;
  economy: { name: string; startCash: number; rentPerDay: number; days: number; fingerprint: string };
  renderer: 'webgl' | 'canvas';
  touchControls: boolean;
  muted: boolean;
  audio: { context: string; sfxPlayed: number; lastSfx: string | null };
}

interface Visitor {
  id: number;
  c: Phaser.GameObjects.Container;
  leaving: boolean;
}

function clockText(tick: number, openTicks: number, phase: string | null): string {
  if (phase === 'morning') return '07:30';
  if (phase === 'evening' || phase === 'ended') return '17:30';
  const mins = 8 * 60 + Math.floor((tick / openTicks) * 9 * 60);
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
}

export class PlayScene extends Phaser.Scene {
  private sim: Sim | null = null;
  private screen: 'title' | 'game' = 'title';
  private speed: Speed = 1;
  private seed = 1;
  private fixedSeed = false;
  private acc = 0;
  private lastNow = 0;
  private ticks = 0;
  private frames = 0;
  private message = '';
  private lastRefusal: string | null = null;
  private panel!: Panel;
  private music: Music | null = null;
  private sfxPlayed = 0;
  private lastSfx: string | null = null;
  private touch = false;
  private saveMeta: Observation['save'] = null;

  private sky!: Phaser.GameObjects.Rectangle;
  private sun!: Phaser.GameObjects.Arc;
  private slotItems: Phaser.GameObjects.Image[] = [];
  private slotBars: Phaser.GameObjects.Rectangle[] = [];
  private slotGlow: Phaser.GameObjects.Image[] = [];
  private queueText!: Phaser.GameObjects.Text;
  private shelfIcons = new Map<string, Phaser.GameObjects.Image[]>();
  private shelfCounts = new Map<string, Phaser.GameObjects.Text>();
  private priceTags = new Map<string, Phaser.GameObjects.Text>();
  private clockFace!: Phaser.GameObjects.Text;
  private hand!: Phaser.GameObjects.Rectangle;
  private steam!: Phaser.GameObjects.Particles.ParticleEmitter;
  private visitors = new Map<number, Visitor>();
  private overlay!: Phaser.GameObjects.Container;
  private ovTitle!: Phaser.GameObjects.Text;
  private ovBody!: Phaser.GameObjects.Text;
  private ovStars!: Phaser.GameObjects.Text;
  private shownKey = '';

  constructor() {
    super('play');
  }

  create(): void {
    const qs = new URLSearchParams(location.search);
    this.fixedSeed = qs.has('seed');
    this.seed = Number(qs.get('seed') ?? '0') || newSeed();
    makeTextures(this, eco, 7);

    this.sky = this.add.rectangle(WINDOW.x, WINDOW.y, WINDOW.w, WINDOW.h, 0x8ed1fc).setOrigin(0);
    this.sun = this.add.circle(WINDOW.x + 40, WINDOW.y + 100, 16, 0xffe08a);
    this.add.image(0, 0, 'room').setOrigin(0);
    this.add
      .text(155, 120, eco.name.toUpperCase(), { fontFamily: FONT, fontSize: '22px', fontStyle: 'bold', color: '#fff3d6', backgroundColor: '#7a4b33', padding: { x: 12, y: 6 } })
      .setOrigin(0.5);
    // Wall clock by the door.
    this.add.circle(740, 110, 30, 0xfff8ec).setStrokeStyle(5, 0x7a4b33);
    this.hand = this.add.rectangle(740, 110, 3, 24, 0x3b1d14).setOrigin(0.5, 1);
    this.clockFace = this.add.text(740, 150, '', { fontFamily: FONT, fontSize: '16px', fontStyle: 'bold', color: '#5c3524' }).setOrigin(0.5, 0);

    this.add.image(OVEN.x, OVEN.y, 'oven').setOrigin(0);
    for (let i = 0; i < eco.ovenSlots; i++) {
      const sx = OVEN.x + 25 + (i % 2) * 95 + 45;
      const sy = OVEN.y + 80 + Math.floor(i / 2) * 90;
      this.slotGlow.push(this.add.image(sx, sy, 'slot').setOrigin(0.5, 0));
      this.slotItems.push(this.add.image(sx, sy + 46, `good-${eco.goods[0]!.id}`).setVisible(false));
      this.add.rectangle(sx - 35, sy + 78, 70, 7, 0x2b0d05).setOrigin(0, 0.5);
      this.slotBars.push(this.add.rectangle(sx - 35, sy + 78, 70, 7, 0xffd166).setOrigin(0, 0.5).setScale(0, 1));
    }
    this.queueText = this.add.text(OVEN.x + OVEN.w / 2, OVEN.y + OVEN.h - 22, '', { fontFamily: FONT, fontSize: '16px', color: '#fff3d6' }).setOrigin(0.5);
    this.steam = this.add.particles(OVEN.x + OVEN.w / 2, OVEN.y, 'puff', {
      emitting: false,
      lifespan: 1400,
      speedY: { min: -40, max: -25 },
      speedX: { min: -8, max: 8 },
      scale: { start: 0.8, end: 2.4 },
      alpha: { start: 0.5, end: 0 },
      frequency: 220,
    });

    // Shelf stock behind the counter, then the counter with price tags.
    const colW = (COUNTER.w - 20) / eco.goods.length;
    eco.goods.forEach((g, i) => {
      const x0 = COUNTER.x + 10 + i * colW;
      const icons: Phaser.GameObjects.Image[] = [];
      for (let k = 0; k < 8; k++) {
        const row = Math.floor(k / 4);
        icons.push(this.add.image(x0 + 26 + (k % 4) * 24, 222 + row * 50, `good-${g.id}`).setScale(0.62).setVisible(false));
      }
      this.shelfIcons.set(g.id, icons);
    });
    this.add.image(COUNTER.x, COUNTER.y, 'counter').setOrigin(0);
    eco.goods.forEach((g, i) => {
      const cx = COUNTER.x + 10 + i * colW + colW / 2;
      this.add.image(cx - 30, COUNTER.y + 52, `good-${g.id}`).setScale(0.9);
      this.shelfCounts.set(g.id, this.add.text(cx + 4, COUNTER.y + 40, '', { fontFamily: FONT, fontSize: '22px', fontStyle: 'bold', color: '#fff3d6' }));
      this.priceTags.set(
        g.id,
        this.add.text(cx, COUNTER.y + 84, '', { fontFamily: FONT, fontSize: '16px', color: '#3b1d14', backgroundColor: '#fff3d6', padding: { x: 6, y: 2 } }).setOrigin(0.5),
      );
    });

    const panel = this.add.rectangle(W / 2, H / 2, W, H, 0x2b160c, 0.72);
    this.ovTitle = this.add.text(W / 2, 170, '', { fontFamily: FONT, fontSize: '64px', fontStyle: 'bold', color: '#ffd166', stroke: '#3b1d14', strokeThickness: 10, align: 'center' }).setOrigin(0.5);
    this.ovStars = this.add.text(W / 2, 260, '', { fontFamily: FONT, fontSize: '64px', color: '#ffd166', stroke: '#3b1d14', strokeThickness: 8 }).setOrigin(0.5);
    this.ovBody = this.add.text(W / 2, 360, '', { fontFamily: FONT, fontSize: '32px', fontStyle: 'bold', color: '#fff3d6', stroke: '#2b160c', strokeThickness: 6, align: 'center', lineSpacing: 6 }).setOrigin(0.5);
    this.overlay = this.add.container(0, 0, [panel, this.ovTitle, this.ovStars, this.ovBody]).setDepth(100);

    this.panel = new Panel(document.getElementById('panel')!, eco, (a) => this.onUi(a));
    const onKey = (e: KeyboardEvent) => this.onKey(e);
    window.addEventListener('keydown', onKey);
    const onHidden = () => {
      if (this.sim?.phase === 'open' && this.speed !== 0) this.setSpeed(0);
    };
    this.game.events.on(Phaser.Core.Events.HIDDEN, onHidden);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      window.removeEventListener('keydown', onKey);
      this.game.events.off(Phaser.Core.Events.HIDDEN, onHidden);
    });
    const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    this.touch = navigator.maxTouchPoints > 0 || coarse;
    const sm = this.sound;
    if (sm instanceof Phaser.Sound.WebAudioSoundManager) {
      sm.pauseOnBlur = false;
      this.music = new Music(sm.context, sm.masterVolumeNode, this.seed);
    }
    this.refreshSaveMeta();
    current = this;
  }

  // ------------------------------------------------------------------ actions

  private sfx(name: SfxName): void {
    const sm = this.sound;
    if (!(sm instanceof Phaser.Sound.WebAudioSoundManager) || sm.mute) return;
    if (sm.context.state === 'suspended') void sm.context.resume();
    playSfx(sm.context, sm.masterVolumeNode, name);
    this.sfxPlayed++;
    this.lastSfx = name;
  }

  private newGame(): void {
    if (!this.fixedSeed && this.sim) this.seed = newSeed();
    this.sim = createSim(eco, this.seed);
    this.screen = 'game';
    this.speed = 1;
    this.acc = 0;
    this.clearVisitors();
    this.message = `Day 1. Buy flour, bake, then open the shop.`;
    this.lastRefusal = null;
    this.sfx('bell');
  }

  private readSave(): { ok: true; sim: Sim } | { ok: false; reason: string } | null {
    let text: string | null = null;
    try {
      text = localStorage.getItem(SAVE_KEY);
    } catch {
      return null;
    }
    return text === null ? null : deserialize(text, eco);
  }

  private saveGame(): void {
    if (!this.sim || this.sim.phase === 'ended') return;
    try {
      localStorage.setItem(SAVE_KEY, serialize(this.sim, eco));
      this.refreshSaveMeta();
      this.message = `Saved: day ${this.sim.day}, ${this.sim.phase}.`;
      this.sfx('save');
    } catch {
      this.message = 'Could not save (browser storage is off).';
      this.sfx('refuse');
    }
  }

  private loadGame(): void {
    const r = this.readSave();
    if (!r) {
      this.message = 'No saved game.';
      return;
    }
    if (!r.ok) {
      this.message = `Can't load: ${r.reason}.`;
      this.sfx('refuse');
      return;
    }
    this.sim = r.sim;
    this.seed = r.sim.seed;
    this.screen = 'game';
    this.speed = r.sim.phase === 'open' ? 0 : 1;
    this.acc = 0;
    this.clearVisitors();
    for (const w of r.sim.line) this.addVisitor(w.id, w.want, true);
    this.message = `Loaded day ${r.sim.day} (${r.sim.phase})${this.speed === 0 ? ', paused' : ''}.`;
    this.lastRefusal = null;
    this.sfx('save');
  }

  private apply(a: Action): void {
    if (!this.sim) return;
    this.onEvents(act(this.sim, eco, a));
  }

  private setSpeed(s: Speed): void {
    this.speed = s;
    this.acc = 0;
    this.sfx('click');
  }

  private onUi(a: UiAction): void {
    switch (a.kind) {
      case 'new':
      case 'restart':
        return this.newGame();
      case 'load':
        return this.loadGame();
      case 'save':
        return this.saveGame();
      case 'mute':
        this.sound.mute = !this.sound.mute;
        return;
      case 'speed':
        if (this.sim?.phase === 'open') this.setSpeed(a.speed);
        return;
      case 'buy':
        return this.apply({ type: 'buy', ingredient: a.id });
      case 'bake':
        return this.apply({ type: 'bake', good: a.id });
      case 'price':
        if (this.sim) this.apply({ type: 'price', good: a.id, price: (this.sim.prices[a.id] ?? 0) + a.delta });
        return;
      case 'main': {
        const p = this.sim?.phase;
        if (p === 'morning') this.apply({ type: 'open' });
        else if (p === 'evening') this.apply({ type: 'next' });
        else if (p === 'ended') this.newGame();
        return;
      }
    }
  }

  private onKey(e: KeyboardEvent): void {
    if (e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
    const map: Record<string, UiAction> = {
      Digit1: { kind: 'speed', speed: 1 },
      Digit2: { kind: 'speed', speed: 2 },
      Enter: this.screen === 'title' ? { kind: 'new' } : { kind: 'main' },
      KeyS: { kind: 'save' },
      KeyL: { kind: 'load' },
      KeyM: { kind: 'mute' },
    };
    if (e.code === 'Space') {
      e.preventDefault();
      if (this.sim?.phase === 'open') this.setSpeed(this.speed === 0 ? 1 : 0);
      return;
    }
    const a = map[e.code];
    if (a) {
      e.preventDefault();
      this.onUi(a);
    }
  }

  private onEvents(events: SimEvent[]): void {
    for (const e of events) {
      switch (e.type) {
        case 'refused':
          this.lastRefusal = e.reason;
          this.message = `Can't: ${e.reason}.`;
          this.sfx('refuse');
          break;
        case 'buy':
          this.lastRefusal = null;
          this.message = `Bought ${e.units} ${e.ingredient} for ${e.cost}¢.`;
          this.sfx('buy');
          break;
        case 'bake':
          this.lastRefusal = null;
          this.sfx('click');
          break;
        case 'price':
          this.sfx('click');
          break;
        case 'open':
          this.message = `Open! ${e.customers} customers expected today.`;
          this.sfx('open');
          break;
        case 'baked': {
          this.sfx('ding');
          const it = this.slotItems[e.slot];
          if (it) this.tweens.add({ targets: it, y: it.y - 16, alpha: 0, duration: 260, onComplete: () => it.setAlpha(1).setY(OVEN.y + 80 + Math.floor(e.slot / 2) * 90 + 46) });
          break;
        }
        case 'arrive':
          this.addVisitor(e.id, this.sim?.schedule.find((c) => c.id === e.id)?.want ?? e.want, false);
          this.sfx('bell');
          break;
        case 'sale': {
          const v = this.visitors.get(e.id);
          this.sfx('coin');
          if (v) {
            this.popup(`+${e.price}¢`, v.c.x, v.c.y - 120, '#2f7d32');
            this.leave(v, e.good, true);
          }
          break;
        }
        case 'leave': {
          const v = this.visitors.get(e.id);
          if (e.reason !== 'closing') this.sfx('sad');
          if (v) {
            if (e.reason !== 'closing') this.popup(e.reason === 'pricey' ? 'too pricey!' : 'sold out\u2026', v.c.x, v.c.y - 120, '#b23a48');
            this.leave(v, null, false);
          }
          break;
        }
        case 'close':
          this.sfx('close');
          this.message = `Day ${e.day} closed.`;
          break;
        case 'morning':
          this.message = `Day ${e.day}. Check stock and prices, then open.`;
          this.clearVisitors();
          break;
        case 'end':
          this.sfx(e.won ? 'win' : 'lose');
          this.message = `${e.bankrupt ? 'Out of money: the shop closes.' : `Final: ${e.title}.`} ${'\u2605'.repeat(e.stars)}${'\u2606'.repeat(Math.max(0, 3 - e.stars))} Profit ${e.profit >= 0 ? '+' : ''}${e.profit}\u00A2.`;
          break;
        default:
          break;
      }
    }
  }

  // ------------------------------------------------------------------ visitors

  private addVisitor(id: number, want: string, inLine: boolean): void {
    const hue = (id * 67) % 360;
    const body = this.add.rectangle(0, -38, 38, 50, Phaser.Display.Color.HSLToColor(hue / 360, 0.5, 0.5).color).setOrigin(0.5);
    const head = this.add.circle(0, -78, 15, [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac][id % 5]!);
    const hair = this.add.rectangle(0, -90, 30, 8, Phaser.Display.Color.HSLToColor(((hue + 180) % 360) / 360, 0.4, 0.3).color);
    const eyes = [this.add.circle(-5, -78, 2, 0x222222), this.add.circle(5, -78, 2, 0x222222)];
    const bubble = this.add.rectangle(28, -118, 44, 34, 0xffffff).setStrokeStyle(2, 0x5c3524);
    const icon = this.add.image(28, -118, `good-${want}`).setScale(0.6);
    const c = this.add.container(DOOR.x + DOOR.w / 2, H - 6, [body, head, hair, ...eyes, bubble, icon]).setDepth(20).setScale(1.4);
    if (inLine) c.x = COUNTER.x + 90;
    this.visitors.set(id, { id, c, leaving: false });
  }

  private leave(v: Visitor, got: string | null, happy: boolean): void {
    v.leaving = true;
    const [, , , , , bubble, icon] = v.c.list as Phaser.GameObjects.GameObject[];
    if (got && icon instanceof Phaser.GameObjects.Image) icon.setTexture(`good-${got}`);
    if (!happy && bubble instanceof Phaser.GameObjects.Rectangle) bubble.setFillStyle(0xd9d9d9);
    this.tweens.add({
      targets: v.c,
      x: DOOR.x + DOOR.w / 2,
      alpha: { from: 1, to: 0 },
      delay: 250,
      duration: 900,
      onComplete: () => {
        v.c.destroy();
        this.visitors.delete(v.id);
      },
    });
  }

  private clearVisitors(): void {
    for (const v of this.visitors.values()) v.c.destroy();
    this.visitors.clear();
  }

  private popup(text: string, x: number, y: number, color: string): void {
    const t = this.add.text(x, y, text, { fontFamily: FONT, fontSize: '22px', fontStyle: 'bold', color, stroke: '#fff8ec', strokeThickness: 5 }).setOrigin(0.5).setDepth(50);
    this.tweens.add({ targets: t, y: y - 40, alpha: 0, duration: 1000, onComplete: () => t.destroy() });
  }

  // ------------------------------------------------------------------ frame

  override update(): void {
    const now = performance.now();
    const dt = this.lastNow === 0 ? 0 : now - this.lastNow;
    this.lastNow = now;
    this.frames++;
    const sim = this.sim;
    if (sim && this.screen === 'game' && sim.phase === 'open') {
      this.acc += Math.min(dt, 250);
      const [n, rest] = ticksDue(this.acc, this.speed, eco.ticksPerSecond);
      this.acc = rest;
      for (let i = 0; i < n && sim.phase === 'open'; i++) {
        this.ticks++;
        this.onEvents(tick(sim, eco));
      }
      if (!this.sound.mute) this.music?.pump(this.speed);
    } else this.acc = 0;
    this.draw();
  }

  private draw(): void {
    const sim = this.sim;
    const open = sim?.phase === 'open';
    const frac = sim && open ? sim.tick / eco.openTicks : sim?.phase === 'morning' ? 0 : null;
    this.sky.setFillStyle(skyColor(this.screen === 'title' ? 0.15 : frac));
    const sf = frac ?? 1.2;
    this.sun.setPosition(WINDOW.x + 20 + sf * (WINDOW.w - 40), WINDOW.y + 110 - Math.sin(Math.min(1, sf) * Math.PI) * 80).setVisible(frac !== null || this.screen === 'title');
    const ct = clockText(sim?.tick ?? 0, eco.openTicks, sim?.phase ?? 'morning');
    this.clockFace.setText(ct);
    const [hh, mm] = ct.split(':').map(Number) as [number, number];
    this.hand.setRotation((((hh % 12) * 60 + mm) / 720) * Math.PI * 2);

    // Oven slots
    const held = sim ? inProgress(sim) : {};
    sim?.oven.forEach((slot, i) => {
      const item = this.slotItems[i]!;
      const bar = this.slotBars[i]!;
      if (slot) {
        const g = eco.goods.find((x) => x.id === slot.good)!;
        item.setTexture(`good-${slot.good}`).setVisible(true);
        bar.setScale(1 - slot.left / g.bakeTicks, 1);
        this.slotGlow[i]!.setAlpha(0.85 + 0.15 * Math.sin(this.time.now / 120 + i));
      } else {
        item.setVisible(false);
        bar.setScale(0, 1);
        this.slotGlow[i]!.setAlpha(0.55);
      }
    });
    const queued = sim?.queue.length ?? 0;
    this.queueText.setText(queued ? `${queued} waiting for the oven` : '');
    this.steam.emitting = !!sim?.oven.some(Boolean) && open;

    for (const g of eco.goods) {
      const n = sim?.shelf[g.id] ?? 0;
      this.shelfIcons.get(g.id)!.forEach((img, k) => img.setVisible(k < n));
      this.shelfCounts.get(g.id)!.setText(`\u00D7${n}`);
      this.priceTags.get(g.id)!.setText(`${g.name} ${sim?.prices[g.id] ?? g.startPrice}\u00A2`);
    }

    // Customers walk to their place in line; leavers are tweened out.
    if (sim) {
      sim.line.forEach((w, i) => {
        const v = this.visitors.get(w.id);
        if (!v || v.leaving) return;
        const tx = COUNTER.x + 90 + i * 70;
        v.c.x += (Math.min(tx, DOOR.x) - v.c.x) * 0.12;
      });
    }
    this.showOverlay(held);
    this.panel.render({
      screen: this.screen,
      phase: sim?.phase ?? null,
      day: sim?.day ?? 1,
      days: eco.days,
      clock: ct,
      cash: sim?.cash ?? eco.startCash,
      rep: sim?.rep ?? eco.reputation.start,
      speed: this.speed,
      stock: sim?.stock ?? {},
      shelf: sim?.shelf ?? {},
      inOven: held,
      prices: sim?.prices ?? {},
      canBuy: Object.fromEntries(eco.ingredients.map((i) => [i.id, !!sim && sim.phase === 'morning' && sim.cash >= i.packCost])),
      canBake: Object.fromEntries(
        eco.goods.map((g) => [g.id, !!sim && (sim.phase === 'morning' || sim.phase === 'open') && Object.entries(g.uses).every(([k, n]) => (sim.stock[k] ?? 0) >= n)]),
      ),
      message: this.message,
      save: this.saveInfo(),
      muted: this.sound.mute,
    });
  }

  private refreshSaveMeta(): void {
    const r = this.readSave();
    this.saveMeta = r && r.ok ? { day: r.sim.day, phase: r.sim.phase, tick: r.sim.tick, cash: r.sim.cash } : null;
  }

  private saveInfo(): Observation['save'] {
    return this.saveMeta;
  }

  private showOverlay(_held: Record<string, number>): void {
    const sim = this.sim;
    const key = `${this.screen}:${sim?.phase}:${sim?.day}`;
    if (key === this.shownKey) return;
    this.shownKey = key;
    if (this.screen === 'title') {
      this.overlay.setVisible(true);
      this.ovTitle.setText(eco.name.toUpperCase()).setY(190);
      this.ovStars.setText('\u{1F950}').setVisible(false);
      this.ovBody.setText(`A tiny bakery. ${eco.days} days to make it pay.\nStart a new game in the panel.`).setY(300);
      return;
    }
    if (!sim || sim.phase === 'morning' || sim.phase === 'open') {
      this.overlay.setVisible(false);
      return;
    }
    // Evening: today's numbers. Final screen: the whole run's.
    const days = sim.phase === 'ended' ? sim.days : sim.days.slice(-1);
    const sum = (k: keyof DayReport) => days.reduce((a, d) => a + d[k], 0);
    const summary = days.length
      ? `Sold ${sum('served')}   Lost ${sum('lostPricey') + sum('lostStockout')}   Wasted ${sum('wasted')}\nTook ${sum('revenue')}\u00A2   Spent ${sum('purchases')}\u00A2   Rent ${sum('rent')}\u00A2`
      : '';
    this.overlay.setVisible(true);
    if (sim.phase === 'evening') {
      this.ovTitle.setText(`DAY ${sim.day} CLOSED`).setY(150);
      this.ovStars.setVisible(false);
      this.ovBody.setText(`${summary}\nCash ${sim.cash}\u00A2   Reputation ${sim.rep}\n\nNext day in the panel`).setY(310);
    } else if (sim.result) {
      const r = sim.result;
      this.ovTitle.setText(r.title.toUpperCase()).setY(130);
      this.ovStars.setVisible(true).setText('\u2605'.repeat(r.stars) + '\u2606'.repeat(Math.max(0, 3 - r.stars)));
      this.ovBody
        .setText(`${r.bankrupt ? 'Out of money on day ' + sim.day : `${eco.days} days done`}\nProfit ${r.profit >= 0 ? '+' : ''}${r.profit}\u00A2   Reputation ${sim.rep}\n${summary}`)
        .setY(380);
    }
  }

  observe(): Observation {
    const sim = this.sim;
    const sm = this.sound;
    const ct = clockText(sim?.tick ?? 0, eco.openTicks, sim?.phase ?? 'morning');
    return {
      ready: true,
      screen: this.screen,
      phase: sim?.phase ?? null,
      speed: this.speed,
      seed: this.seed,
      day: sim?.day ?? 0,
      days: eco.days,
      tick: sim?.tick ?? 0,
      openTicks: eco.openTicks,
      clock: ct,
      cash: sim?.cash ?? eco.startCash,
      rep: sim?.rep ?? eco.reputation.start,
      stock: { ...(sim?.stock ?? {}) },
      shelf: { ...(sim?.shelf ?? {}) },
      inOven: sim ? inProgress(sim) : {},
      prices: { ...(sim?.prices ?? {}) },
      line: sim?.line.length ?? 0,
      today: sim ? { ...sim.today } : null,
      history: sim ? sim.days.map((d) => ({ ...d })) : [],
      ledger: sim ? { ...sim.ledger } : null,
      flows: sim ? JSON.parse(JSON.stringify(sim.flows)) : null,
      result: sim?.result ? { ...sim.result } : null,
      ticks: this.ticks,
      frames: this.frames,
      save: this.saveInfo(),
      message: this.message,
      lastRefusal: this.lastRefusal,
      economy: { name: eco.name, startCash: eco.startCash, rentPerDay: eco.rentPerDay, days: eco.days, fingerprint: eco.fingerprint },
      renderer: this.game.renderer.type === Phaser.WEBGL ? 'webgl' : 'canvas',
      touchControls: this.touch,
      muted: sm.mute,
      audio: {
        context: sm instanceof Phaser.Sound.WebAudioSoundManager ? sm.context.state : 'none',
        sfxPlayed: this.sfxPlayed,
        lastSfx: this.lastSfx,
      },
    };
  }
}

function newSeed(): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return (a[0]! % 1_000_000) + 1;
}

let current: PlayScene | null = null;
export function currentScene(): PlayScene | null {
  return current;
}
