// The night meadow: a picture of the game state. It drives the session's clock every frame and
// draws what the player owns (fireflies, glowworms, moths, lilies, wisps, star ponds, aurora,
// comets), the lantern that answers taps, and the moon that rises at the end. All art is drawn
// here in code. It never changes the game; input comes from the DOM layer (ui.ts).

import Phaser from 'phaser';
import type { Event } from '../logic/rules.ts';
import { fmt } from '../logic/num.ts';
import type { Session } from './session.ts';

export const VIEW = { w: 800, h: 600 } as const;
const LANTERN = { x: 400, y: 380 } as const;
const HORIZON = 430;
const POND = { x: 600, y: 505, rx: 150, ry: 34 } as const;

let current: MeadowScene | null = null;
export const currentScene = (): MeadowScene | null => current;

interface Mote {
  img: Phaser.GameObjects.Image;
  x: number;
  y: number;
  phase: number;
  speed: number;
  range: number;
}

/** Deterministic scatter (so the meadow looks the same each load). */
function scatter(i: number, salt: number): number {
  const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

export class MeadowScene extends Phaser.Scene {
  private readonly session: Session;
  private kinds = new Map<string, Mote[]>();
  private lantern!: Phaser.GameObjects.Container;
  private halo!: Phaser.GameObjects.Image;
  private moon!: Phaser.GameObjects.Container;
  private aurora!: Phaser.GameObjects.Graphics;
  private pondGlow!: Phaser.GameObjects.Ellipse;
  private skyStars: Phaser.GameObjects.Image[] = [];
  private comets: { img: Phaser.GameObjects.Image; t: number; vx: number; vy: number }[] = [];
  private nextComet = 0;
  private taps = 0;
  private moonUp = false;
  rendererName = '';

  constructor(session: Session) {
    super('meadow');
    this.session = session;
  }

  private makeTextures(): void {
    const g = this.add.graphics();
    const soft = (key: string, r: number, colour: number) => {
      g.clear();
      for (let i = r; i > 0; i--) {
        const t = i / r;
        g.fillStyle(colour, 0.08 + (1 - t) * 0.5);
        g.fillCircle(r, r, i);
      }
      g.fillStyle(0xffffff, 0.9);
      g.fillCircle(r, r, Math.max(1, r * 0.18));
      g.generateTexture(key, r * 2, r * 2);
    };
    soft('glow', 16, 0xffffff);
    soft('halo', 64, 0xffd27a);
    g.clear();
    g.fillStyle(0xffffff, 1);
    g.fillCircle(2, 2, 2);
    g.generateTexture('star', 4, 4);
    // Moon moth: two pairs of wings and a body, pale violet.
    g.clear();
    g.fillStyle(0xe9e0ff, 0.95);
    g.fillEllipse(9, 9, 14, 12);
    g.fillEllipse(23, 9, 14, 12);
    g.fillStyle(0xc9b8ff, 0.9);
    g.fillEllipse(11, 18, 9, 9);
    g.fillEllipse(21, 18, 9, 9);
    g.fillStyle(0x5a4a80, 1);
    g.fillRect(15, 6, 2, 16);
    g.generateTexture('moth', 32, 26);
    // Lantern lily: petals around a lit centre.
    g.clear();
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      g.fillStyle(k % 2 ? 0xffb3d9 : 0xff8fc6, 0.95);
      g.fillEllipse(16 + Math.cos(a) * 8, 12 + Math.sin(a) * 4, 12, 8);
    }
    g.fillStyle(0xfff2b0, 1);
    g.fillCircle(16, 12, 4);
    g.generateTexture('lily', 32, 24);
    // Wisp: a teardrop of cold fire.
    g.clear();
    g.fillStyle(0x7fd6ff, 0.35);
    g.fillCircle(12, 16, 11);
    g.fillStyle(0xbfeaff, 0.9);
    g.fillTriangle(12, 0, 4, 16, 20, 16);
    g.fillCircle(12, 17, 8);
    g.fillStyle(0xffffff, 1);
    g.fillCircle(12, 18, 3);
    g.generateTexture('wisp', 24, 28);
    g.destroy();
  }

  create(): void {
    current = this;
    this.rendererName = this.game.renderer.type === Phaser.WEBGL ? 'webgl' : 'canvas';
    this.makeTextures();
    const sky = this.add.graphics();
    sky.fillGradientStyle(0x0b1033, 0x0b1033, 0x26205a, 0x26205a, 1);
    sky.fillRect(0, 0, VIEW.w, HORIZON + 40);
    for (let i = 0; i < 70; i++) {
      const st = this.add.image(scatter(i, 1) * VIEW.w, scatter(i, 2) * (HORIZON - 60), 'star').setAlpha(0.2 + scatter(i, 3) * 0.6);
      st.setScale(0.4 + scatter(i, 4) * 0.6);
      this.skyStars.push(st);
    }
    this.aurora = this.add.graphics();
    // Moon, below the hills until the end.
    const disc = this.add.circle(0, 0, 46, 0xfff6d8);
    const shade = this.add.circle(12, -8, 40, 0xf2e6c0, 0.6);
    const glow = this.add.image(0, 0, 'halo').setScale(2.2).setAlpha(0.35).setTint(0xfff1c8);
    this.moon = this.add.container(620, HORIZON + 80, [glow, disc, shade]);
    // Hills, far and near.
    const hills = this.add.graphics();
    hills.fillStyle(0x1a1840, 1);
    hills.beginPath();
    hills.moveTo(0, HORIZON - 10);
    for (let x = 0; x <= VIEW.w; x += 40) hills.lineTo(x, HORIZON - 30 - Math.sin(x / 120) * 26 - Math.sin(x / 47) * 8);
    hills.lineTo(VIEW.w, VIEW.h);
    hills.lineTo(0, VIEW.h);
    hills.closePath();
    hills.fillPath();
    hills.fillStyle(0x121a2e, 1);
    hills.beginPath();
    hills.moveTo(0, HORIZON + 10);
    for (let x = 0; x <= VIEW.w; x += 32) hills.lineTo(x, HORIZON + 4 - Math.sin(x / 90 + 1) * 14);
    hills.lineTo(VIEW.w, VIEW.h);
    hills.lineTo(0, VIEW.h);
    hills.closePath();
    hills.fillPath();
    // Grass tufts.
    for (let i = 0; i < 60; i++) {
      const x = scatter(i, 9) * VIEW.w;
      const y = HORIZON + 30 + scatter(i, 10) * 150;
      hills.lineStyle(2, 0x1f3a3a, 0.9);
      hills.lineBetween(x, y, x - 4, y - 12);
      hills.lineBetween(x, y, x + 3, y - 14);
    }
    this.add.ellipse(POND.x, POND.y, POND.rx * 2, POND.ry * 2, 0x0c1638, 1);
    this.pondGlow = this.add.ellipse(POND.x, POND.y, POND.rx * 2 - 16, POND.ry * 2 - 8, 0x6f9bff, 0);
    // The lantern on its post.
    const post = this.add.rectangle(0, 70, 8, 120, 0x2c2238);
    const cap = this.add.triangle(0, -38, -26, 0, 26, 0, 0, -22, 0x3a2e4a);
    const frame = this.add.rectangle(0, -6, 44, 56, 0x3a2e4a).setStrokeStyle(3, 0x5a4a70);
    const flame = this.add.ellipse(0, -4, 22, 32, 0xffd27a);
    const core = this.add.ellipse(0, 0, 10, 16, 0xfff6d8);
    this.halo = this.add.image(0, -4, 'halo').setAlpha(0.65);
    this.lantern = this.add.container(LANTERN.x, LANTERN.y, [this.halo, post, cap, frame, flame, core]).setScale(1.5);
    this.syncCreatures(true);
    this.session.on((ev) => this.onEvents(ev));
  }

  private add1(kind: string, tex: string, i: number, tint?: number): Mote {
    const area: Record<string, [number, number, number, number]> = {
      firefly: [20, 140, 760, 300],
      glowworm: [20, HORIZON + 40, 760, 140],
      moth: [80, 120, 640, 220],
      lily: [POND.x - POND.rx + 30, POND.y - 18, POND.rx * 2 - 60, 30],
      wisp: [40, 220, 300, 170],
      pond: [POND.x - POND.rx + 20, POND.y - 20, POND.rx * 2 - 40, 36],
    };
    const [ax, ay, aw, ah] = area[kind] ?? [0, 0, VIEW.w, VIEW.h];
    const x = ax + scatter(i, kind.length * 7 + 1) * aw;
    const y = ay + scatter(i, kind.length * 7 + 2) * ah;
    const img = this.add.image(x, y, tex);
    if (tint !== undefined) img.setTint(tint);
    if (kind === 'firefly') img.setScale(0.35);
    if (kind === 'glowworm') img.setScale(0.5, 0.22);
    if (kind === 'pond') img.setScale(0.25);
    return { img, x, y, phase: scatter(i, 5) * 6.28, speed: 0.4 + scatter(i, 6) * 0.8, range: 6 + scatter(i, 8) * 18 };
  }

  private syncCreatures(first = false): void {
    const caps: [string, string, number, number?][] = [
      ['firefly', 'glow', 40, 0xd8ff6a],
      ['glowworm', 'glow', 24, 0x7dffb0],
      ['moth', 'moth', 12],
      ['lily', 'lily', 9],
      ['wisp', 'wisp', 8],
      ['pond', 'star', 24, 0xbcd0ff],
    ];
    // A kind added in content without its own drawing shows as glowing dots in its colour.
    const drawn = new Set(['firefly', 'glowworm', 'moth', 'lily', 'wisp', 'pond', 'aurora', 'comet']);
    for (const g of this.session.content.generators) if (!drawn.has(g.id)) caps.push([g.id, 'glow', 16, parseInt(g.colour.slice(1), 16)]);
    const owned = this.session.state.owned;
    for (const [kind, tex, cap, tint] of caps) {
      const list = this.kinds.get(kind) ?? [];
      const want = Math.min(cap, kind === 'pond' ? (owned.pond ?? 0) * 3 : (owned[kind] ?? 0));
      while (list.length < want) {
        const m = this.add1(kind, tex, list.length, tint);
        if (!first && !this.session.settings.reducedMotion) {
          m.img.setAlpha(0);
          this.tweens.add({ targets: m.img, alpha: 1, duration: 500 });
        }
        list.push(m);
      }
      while (list.length > want) list.pop()!.img.destroy();
      this.kinds.set(kind, list);
    }
    this.pondGlow.setFillStyle(0x6f9bff, Math.min(0.35, (owned.pond ?? 0) * 0.04));
    this.lantern.setDepth(5);
  }

  private onEvents(ev: Event[]): void {
    const calm = this.session.settings.reducedMotion;
    for (const e of ev) {
      if (e.e === 'tap') {
        this.taps++;
        this.halo.setAlpha(1);
        if (!calm) {
          this.tweens.add({ targets: this.lantern, scale: { from: 1.62, to: 1.5 }, duration: 160 });
          for (let i = 0; i < 5; i++) {
            const a = (this.taps * 1.7 + i * 1.256) % 6.283;
            const sp = this.add.image(LANTERN.x, LANTERN.y - 6, 'glow').setScale(0.3).setTint(0xffe9a8).setDepth(6);
            this.tweens.add({ targets: sp, x: LANTERN.x + Math.cos(a) * 70, y: LANTERN.y - 6 + Math.sin(a) * 55, alpha: 0, duration: 520, onComplete: () => sp.destroy() });
          }
        }
        const txt = this.add
          .text(LANTERN.x + ((this.taps * 37) % 80) - 40, LANTERN.y - 70, `+${fmt(e.glow)}`, { fontFamily: 'system-ui, sans-serif', fontSize: '26px', fontStyle: '600', color: '#fff2c4' })
          .setOrigin(0.5)
          .setDepth(7)
          .setShadow(0, 2, '#000000', 4);
        this.tweens.add({ targets: txt, y: calm ? txt.y : txt.y - 60, alpha: 0, duration: calm ? 600 : 900, onComplete: () => txt.destroy() });
      } else if (e.e === 'bought' || e.e === 'release' || e.e === 'perk') {
        this.syncCreatures();
      }
    }
  }

  override update(time: number): void {
    this.session.frame(performance.now());
    const s = this.session.state;
    const calm = this.session.settings.reducedMotion;
    this.syncCreatures();
    const t = time / 1000;
    this.halo.setAlpha(Math.max(0.55 + 0.08 * Math.sin(t * 2), this.halo.alpha * 0.92));
    if (!calm) {
      for (const [kind, list] of this.kinds) {
        for (const m of list) {
          const p = m.phase + t * m.speed;
          if (kind === 'firefly') {
            m.img.setPosition(m.x + Math.sin(p) * m.range, m.y + Math.cos(p * 0.7) * m.range * 0.6);
            m.img.setAlpha(0.35 + 0.65 * Math.max(0, Math.sin(p * 2.3)));
          } else if (kind === 'moth') {
            m.img.setPosition(m.x + Math.sin(p * 0.6) * m.range * 3, m.y + Math.sin(p * 1.3) * m.range);
            m.img.setScale(0.6 + 0.4 * Math.abs(Math.sin(p * 6)), 0.9);
          } else if (kind === 'wisp') {
            m.img.setPosition(m.x + Math.sin(p * 0.5) * m.range * 2, m.y + Math.cos(p * 0.8) * m.range);
          } else if (kind === 'glowworm' || kind === 'pond') {
            m.img.setAlpha(0.5 + 0.5 * Math.sin(p * 1.5));
          } else if (kind === 'lily') {
            m.img.setY(m.y + Math.sin(p) * 1.5);
          }
        }
      }
      for (const st of this.skyStars) st.setAlpha(Math.max(0.15, st.alpha + (Math.sin(t * 3 + st.x) * 0.01)));
    }
    // Aurora ribbons grow with looms.
    const looms = s.owned.aurora ?? 0;
    this.aurora.clear();
    if (looms > 0) {
      const a = Math.min(0.45, 0.12 + looms * 0.02);
      for (let band = 0; band < Math.min(3, 1 + Math.floor(looms / 5)); band++) {
        this.aurora.fillStyle(band % 2 ? 0x8affd0 : 0x6fe0ff, a * (1 - band * 0.25));
        this.aurora.beginPath();
        const base = 90 + band * 40;
        this.aurora.moveTo(0, base);
        for (let x = 0; x <= VIEW.w; x += 20) this.aurora.lineTo(x, base + Math.sin(x / 90 + (calm ? 0 : t * 0.4) + band) * 24);
        for (let x = VIEW.w; x >= 0; x -= 20) this.aurora.lineTo(x, base + 30 + Math.sin(x / 70 + (calm ? 0 : t * 0.3) + band) * 18);
        this.aurora.closePath();
        this.aurora.fillPath();
      }
    }
    // Comets from the kilns, now and then.
    const kilns = s.owned.comet ?? 0;
    if (kilns > 0 && !calm && time > this.nextComet) {
      this.nextComet = time + Math.max(900, 6000 / kilns);
      const img = this.add.image(-20, 40 + ((time / 7) % 160), 'glow').setScale(0.6, 0.25).setTint(0xffd27a).setRotation(0.35);
      this.comets.push({ img, t: 0, vx: 9, vy: 3.2 });
    }
    this.comets = this.comets.filter((c) => {
      c.img.x += c.vx;
      c.img.y += c.vy;
      if (c.img.x > VIEW.w + 40) {
        c.img.destroy();
        return false;
      }
      return true;
    });
    // The moon rises at the end and stays up.
    if (s.finale && !this.moonUp) {
      this.moonUp = true;
      if (calm) this.moon.setY(150);
      else this.tweens.add({ targets: this.moon, y: 150, duration: 4000, ease: 'Sine.easeOut' });
    } else if (!s.finale && this.moonUp) {
      this.moonUp = false;
      this.moon.setY(HORIZON + 80);
    }
  }
}
