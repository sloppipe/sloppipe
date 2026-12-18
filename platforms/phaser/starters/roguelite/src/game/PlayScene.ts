// The only Phaser scene: owns the run, steps it at a fixed 60 Hz from performance.now() (not
// Phaser's clamped delta), draws it, and routes menu actions. Rendering never changes game
// state; it reads the sim and its per-tick events.

import Phaser from 'phaser';
import { CONTENT } from '../content.ts';
import { bankRun, buyUnlock, newProfile, readProfile, type Profile } from '../logic/profile.ts';
import { COLS, ROOM_PX, ROWS, TICK_HZ, TILE, choose, createRun, enemyDef, orbitLeaves, step, summary, type RunSummary, type Sim, type SimEvent } from '../logic/sim.ts';
import { D, PALETTES, makeTextures, paintRoom } from './art.ts';
import { Music, playSfx, type SfxName } from './audio.ts';
import { Controls, setupTouchVisibility } from './input.ts';
import { Menus, type MenuAction, type Screen } from './menus.ts';
import { readSettings, type Settings } from './settings.ts';
import { createStore, type Store } from './storage.ts';

export const VIEW = { w: 960, h: 540 } as const;
const STEP_MS = 1000 / TICK_HZ;
const ROOM_AT = { x: 16, y: 52 } as const; // screen position of the room (2x zoom)
const FONT = '"DejaVu Sans", system-ui, sans-serif';
const content = CONTENT;

export interface Observation {
  ready: boolean;
  screen: Screen;
  seed: number;
  mode: string;
  sim: Sim | null;
  summary: RunSummary | null;
  profile: Profile;
  storagePersistent: boolean;
  settings: Settings;
  device: string;
  prompt: string;
  /** Ticks stepped and frames drawn since load (progress markers for tests). */
  ticks: number;
  frames: number;
  renderer: 'webgl' | 'canvas';
  touchControls: boolean;
  muted: boolean;
  audio: { context: string; sfxPlayed: number; lastSfx: string | null };
}

function randomSeed(): number {
  return (Math.floor(Math.random() * 999_999_999) + 1) >>> 0;
}

export class PlayScene extends Phaser.Scene {
  private sim: Sim | null = null;
  private seed = 1;
  private mode = '';
  private store!: Store;
  private profile: Profile = newProfile();
  private settings!: Settings;
  private controls!: Controls;
  private menus!: Menus;
  private music: Music | null = null;
  private acc = 0;
  private lastNow = 0;
  private ticks = 0;
  private frames = 0;
  private sfxPlayed = 0;
  private lastSfx: string | null = null;
  private touch = false;
  private lastSummary: RunSummary | null = null;
  private endAt = 0;
  private pausedFrom: Screen = 'none';
  private settingsFrom: Screen = 'title';
  private paintedRoom = '';

  private world!: Phaser.GameObjects.Layer;
  private ui!: Phaser.GameObjects.Layer;
  private roomImg!: Phaser.GameObjects.Image;
  private fx!: Phaser.GameObjects.Graphics;
  private player!: Phaser.GameObjects.Image;
  private glow!: Phaser.GameObjects.Image;
  private altar!: Phaser.GameObjects.Image;
  private stairs!: Phaser.GameObjects.Image;
  private sprites = new Map<number, Phaser.GameObjects.Image>();
  private leaves: Phaser.GameObjects.Image[] = [];
  private sparks!: Phaser.GameObjects.Particles.ParticleEmitter;
  private hearts: Phaser.GameObjects.Image[] = [];
  private amberText!: Phaser.GameObjects.Text;
  private floorText!: Phaser.GameObjects.Text;
  private upsText!: Phaser.GameObjects.Text;
  private promptText!: Phaser.GameObjects.Text;
  private bossBar!: Phaser.GameObjects.Graphics;
  private bossName!: Phaser.GameObjects.Text;
  private map!: Phaser.GameObjects.Graphics;
  private hud!: Phaser.GameObjects.Graphics;
  private banner!: Phaser.GameObjects.Text;
  private flash!: Phaser.GameObjects.Rectangle;
  private backdrop!: Phaser.GameObjects.Graphics;

  constructor() {
    super('play');
  }

  create(): void {
    const qs = new URLSearchParams(location.search);
    this.store = createStore('rootdeep');
    this.profile = readProfile(this.store.get('profile', null), content);
    this.settings = readSettings(this.store.get('settings', null));
    this.seed = Number(qs.get('seed')) > 0 ? Number(qs.get('seed')) >>> 0 : randomSeed();
    makeTextures(this);

    this.world = this.add.layer();
    this.ui = this.add.layer();
    this.backdrop = this.add.graphics();
    this.drawBackdrop(0);
    this.roomImg = this.add.image(0, 0, '__WHITE').setOrigin(0).setScale(1 / D).setVisible(false);
    this.altar = this.add.image(0, 0, 'altar').setScale(1 / D).setVisible(false);
    this.stairs = this.add.image(0, 0, 'stairs').setScale(1 / D).setVisible(false);
    this.fx = this.add.graphics();
    this.glow = this.add.image(0, 0, 'glow').setBlendMode(Phaser.BlendModes.ADD).setAlpha(0.35).setScale(1.1);
    this.player = this.add.image(0, 0, 'sprig').setScale(1 / D);
    this.sparks = this.add.particles(0, 0, 'mote', {
      emitting: false,
      lifespan: { min: 200, max: 500 },
      speed: { min: 20, max: 90 },
      scale: { start: 0.5, end: 0 },
      alpha: { start: 1, end: 0 },
    });
    this.world.add([this.roomImg, this.altar, this.stairs, this.fx, this.glow, this.player, this.sparks]);

    const cam = this.cameras.main;
    cam.setViewport(ROOM_AT.x, ROOM_AT.y, ROOM_PX.w * 2, ROOM_PX.h * 2).setZoom(2).centerOn(ROOM_PX.w / 2, ROOM_PX.h / 2);
    const uiCam = this.cameras.add(0, 0, VIEW.w, VIEW.h, false, 'ui');
    cam.ignore([this.ui, this.backdrop]);
    uiCam.ignore(this.world);
    // The backdrop is drawn by the UI camera behind everything.
    this.ui.add(this.backdrop);
    this.buildHud();

    this.controls = new Controls();
    this.controls.onPause = () => this.togglePause();
    this.controls.onMute = () => {
      this.sound.mute = !this.sound.mute;
    };
    this.controls.onMenu = (k) => this.menus.nav(k);
    this.menus = new Menus(document.getElementById('ui')!, content, (a) => this.onMenu(a));
    this.menus.setSeed(this.seed);
    this.menus.renderSettings(this.settings);
    this.menus.renderTitle(this.profile, this.store.persistent);
    this.showScreen('title');
    setupTouchVisibility((v) => {
      this.touch = v;
    });

    const onHidden = () => {
      if (this.sim && this.menus.screen === 'none') this.togglePause();
    };
    this.game.events.on(Phaser.Core.Events.HIDDEN, onHidden);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.game.events.off(Phaser.Core.Events.HIDDEN, onHidden);
      this.controls.destroy();
    });
    const sm = this.sound;
    if (sm instanceof Phaser.Sound.WebAudioSoundManager) {
      sm.pauseOnBlur = false;
      this.music = new Music(sm.context, sm.masterVolumeNode);
    }
    this.applySettings();
    current = this;
  }

  // ------------------------------------------------------------------ HUD

  private buildHud(): void {
    this.hud = this.add.graphics();
    for (let i = 0; i < 12; i++) this.hearts.push(this.add.image(20 + i * 26, 22, 'hud-heart').setOrigin(0, 0.5).setVisible(false));
    this.amberText = this.add.text(0, 22, '', { fontFamily: FONT, fontSize: '18px', fontStyle: 'bold', color: '#ffd27a' }).setOrigin(0, 0.5);
    this.floorText = this.add.text(VIEW.w / 2, 14, '', { fontFamily: FONT, fontSize: '16px', fontStyle: 'bold', color: '#f3e7cf' }).setOrigin(0.5, 0.5);
    this.upsText = this.add.text(VIEW.w / 2, 34, '', { fontFamily: FONT, fontSize: '12px', color: '#bfae8f' }).setOrigin(0.5, 0.5);
    this.map = this.add.graphics();
    this.bossBar = this.add.graphics();
    this.bossName = this.add.text(VIEW.w / 2, 500, '', { fontFamily: FONT, fontSize: '15px', fontStyle: 'bold', color: '#ffd0d6', stroke: '#1a0508', strokeThickness: 4 }).setOrigin(0.5);
    this.promptText = this.add
      .text(VIEW.w / 2, 84, '', { fontFamily: FONT, fontSize: '22px', fontStyle: 'bold', color: '#fff3c4', stroke: '#120c06', strokeThickness: 6, align: 'center' })
      .setOrigin(0.5);
    this.banner = this.add.text(VIEW.w / 2, 260, '', { fontFamily: FONT, fontSize: '40px', fontStyle: 'bold', color: '#ffe3a0', stroke: '#1a0f08', strokeThickness: 8 }).setOrigin(0.5).setAlpha(0);
    this.flash = this.add.rectangle(0, 0, VIEW.w, VIEW.h, 0xff2030, 1).setOrigin(0).setAlpha(0);
    this.ui.add([this.hud, ...this.hearts, this.amberText, this.floorText, this.upsText, this.map, this.bossBar, this.bossName, this.promptText, this.banner, this.flash]);
  }

  private drawBackdrop(palette: number): void {
    const pal = PALETTES[palette] ?? PALETTES[0];
    const g = this.backdrop;
    g.clear();
    // Only the frame around the room: the UI camera draws over the world camera.
    const rw = ROOM_PX.w * 2;
    const rh = ROOM_PX.h * 2;
    g.fillStyle(Phaser.Display.Color.HexStringToColor(pal.wall).color, 1);
    g.fillRect(0, 0, VIEW.w, ROOM_AT.y);
    g.fillRect(0, ROOM_AT.y + rh, VIEW.w, VIEW.h - ROOM_AT.y - rh);
    g.fillRect(0, ROOM_AT.y, ROOM_AT.x, rh);
    g.fillRect(ROOM_AT.x + rw, ROOM_AT.y, VIEW.w - ROOM_AT.x - rw, rh);
    g.fillStyle(0x000000, 0.35);
    g.fillRect(0, 0, VIEW.w, 46);
  }

  // ------------------------------------------------------------------ screens and menus

  private showScreen(s: Screen): void {
    this.menus.show(s);
    this.controls.menuOpen = s !== 'none';
    if (s !== 'none') this.controls.release();
    document.body.dataset.screen = s;
  }

  private persist(): void {
    this.store.set('profile', this.profile);
  }

  private applySettings(): void {
    this.sound.volume = this.settings.volume;
    this.music?.setVolume(this.settings.music);
    this.store.set('settings', this.settings);
  }

  private onMenu(a: MenuAction): void {
    this.sfx('ui');
    switch (a.kind) {
      case 'start':
        this.startRun(a.mode, this.menus.seed() ?? this.seed);
        return;
      case 'reroll':
        this.seed = randomSeed();
        this.menus.setSeed(this.seed);
        return;
      case 'screen':
        if (a.screen === 'settings') this.settingsFrom = this.menus.screen;
        this.showScreen(a.screen);
        return;
      case 'back':
        this.showScreen(this.menus.screen === 'settings' ? this.settingsFrom : 'title');
        return;
      case 'buy': {
        const r = buyUnlock(this.profile, content, a.id);
        if (r.ok) {
          this.profile = r.profile;
          this.persist();
          this.sfx('pick');
        }
        this.menus.renderTitle(this.profile, this.store.persistent);
        return;
      }
      case 'resume':
        if (this.sim) this.togglePause();
        return;
      case 'abandon':
        if (this.sim) this.endRun(true);
        return;
      case 'choose':
        if (this.sim && this.sim.phase === 'choice') {
          for (const e of choose(content, this.sim, a.index)) this.onEvent(e);
          if ((this.sim.phase as string) === 'play') this.showScreen('none');
        }
        return;
      case 'again':
        this.startRun(this.mode, this.seed);
        return;
      case 'title':
        this.sim = null;
        this.menus.renderTitle(this.profile, this.store.persistent);
        this.showScreen('title');
        return;
      case 'settings':
        this.settings = a.settings;
        this.applySettings();
        return;
      case 'copy-seed':
        void navigator.clipboard?.writeText(String(this.seed)).catch(() => {});
        return;
    }
  }

  private togglePause(): void {
    if (!this.sim || this.sim.phase === 'dead' || this.sim.phase === 'won') return;
    if (this.menus.screen === 'pause' || this.menus.screen === 'settings') {
      this.showScreen(this.pausedFrom);
      this.sfx('ui');
      return;
    }
    if (this.menus.screen !== 'none' && this.menus.screen !== 'choice') return;
    this.pausedFrom = this.menus.screen;
    const s = this.sim;
    this.menus.renderPause(`Floor ${s.floorIndex + 1} \u00b7 ${s.run.kills} foes \u00b7 ${s.run.amber} amber \u00b7 seed ${s.seed}`);
    this.showScreen('pause');
    this.sfx('ui');
  }

  private startRun(mode: string, seed: number): void {
    this.seed = seed >>> 0;
    this.mode = mode;
    this.menus.setSeed(this.seed);
    this.sim = createRun(content, { seed: this.seed, mode, unlocks: this.profile.unlocked, tutorial: !this.profile.tutorialDone });
    this.lastSummary = null;
    this.endAt = 0;
    this.acc = 0;
    this.paintedRoom = '';
    this.clearSprites();
    this.music?.setFloor(this.seed, 0);
    this.showScreen('none');
    this.showBanner(this.sim.floorName);
    this.sfx('descend');
  }

  /** Bank the run into the profile (permadeath: the run itself is gone). */
  private endRun(abandoned: boolean): void {
    const sim = this.sim;
    if (!sim) return;
    const s = summary(content, sim);
    if (abandoned) s.result = 'dead';
    this.profile = bankRun(this.profile, s);
    this.persist();
    this.lastSummary = s;
    const modeName = content.modes.find((m) => m.id === sim.mode)?.name ?? sim.mode;
    this.menus.renderSummary(s, s.amber, this.profile.amber, modeName);
    this.menus.renderTitle(this.profile, this.store.persistent);
    this.showScreen('summary');
  }

  // ------------------------------------------------------------------ loop

  override update(): void {
    this.frames++;
    this.controls.pollGamepad();
    const now = performance.now();
    const delta = this.lastNow === 0 ? 0 : now - this.lastNow;
    this.lastNow = now;
    const sim = this.sim;
    if (sim && this.menus.screen === 'none' && sim.phase === 'play') {
      this.acc += Math.min(delta, 250);
      let steps = 0;
      while (this.acc >= STEP_MS && steps < 8 && sim.phase === 'play') {
        this.acc -= STEP_MS;
        steps++;
        this.ticks++;
        for (const e of step(content, sim, this.controls.sample())) this.onEvent(e);
      }
      if (steps === 8) this.acc = 0;
    } else this.acc = 0;
    if (sim && (sim.phase === 'dead' || sim.phase === 'won') && !this.lastSummary) {
      if (this.endAt === 0) this.endAt = now + 1400;
      else if (now >= this.endAt) this.endRun(false);
    }
    if (this.music && !this.sound.mute && sim && sim.phase !== 'dead') this.music.pump();
    this.draw();
  }

  private sfx(name: SfxName): void {
    const sm = this.sound;
    if (!(sm instanceof Phaser.Sound.WebAudioSoundManager) || sm.mute) return;
    playSfx(sm.context, sm.masterVolumeNode, name);
    this.sfxPlayed++;
    this.lastSfx = name;
  }

  private burst(x: number, y: number, n: number, tint: number): void {
    const count = this.settings.reducedMotion ? Math.ceil(n / 4) : n;
    this.sparks.setParticleTint(tint);
    this.sparks.explode(count, x, y);
  }

  private onEvent(e: SimEvent): void {
    const sim = this.sim!;
    switch (e.type) {
      case 'fire':
        this.sfx('throw');
        break;
      case 'hit':
        this.sfx('hit');
        this.burst(e.x, e.y, 4, 0xfff0b0);
        break;
      case 'kill':
        this.sfx('kill');
        this.burst(e.x, e.y, 14, 0xff7a5a);
        break;
      case 'hurt':
        this.sfx('hurt');
        if (!this.settings.reducedMotion) {
          this.cameras.main.shake(180, 0.006);
          this.flash.setAlpha(0.3);
          this.tweens.add({ targets: this.flash, alpha: 0, duration: 300 });
        }
        this.popText(`-${e.dmg}`, '#ff8090');
        break;
      case 'dash':
        this.sfx('dash');
        break;
      case 'pickup':
        this.sfx(e.kind === 'amber' ? 'amber' : 'heart');
        if (e.kind === 'heart') this.popText('+1', '#ff9aa8');
        break;
      case 'enter':
        this.clearSprites();
        if (!this.settings.reducedMotion) {
          this.roomImg.setAlpha(0.4);
          this.tweens.add({ targets: this.roomImg, alpha: 1, duration: 160 });
        }
        if (e.kind === 'boss') this.showBanner(enemyDef(content, sim.enemies[0]?.type ?? 'mother').name);
        break;
      case 'spawn':
        if (e.boss) this.sfx('boss');
        break;
      case 'clear':
        this.sfx('clear');
        break;
      case 'windup':
        this.sfx('windup');
        break;
      case 'spores':
        this.sfx('spores');
        break;
      case 'choice':
        this.sfx('choice');
        this.menus.renderChoice(
          e.from === 'shrine' ? 'Root shrine: take one' : e.from === 'stairs' ? 'Before you descend: take one' : 'Take one',
          e.offer.map((id) => {
            const u = content.upgrades.find((x) => x.id === id)!;
            return { id, name: u.name, text: u.text, stacks: sim.upgrades[id] ?? 0, max: u.max };
          }),
        );
        this.showScreen('choice');
        break;
      case 'pick':
        this.sfx('pick');
        this.burst(sim.player.x, sim.player.y, 20, 0xb9ffcf);
        break;
      case 'descend':
        this.sfx('descend');
        this.clearSprites();
        this.music?.setFloor(this.seed, e.floor);
        this.showBanner(`Floor ${e.floor + 1}: ${e.name}`);
        break;
      case 'thorncoat':
        this.burst(e.x, e.y, 18, 0xa8e05a);
        break;
      case 'revive':
        this.sfx('pick');
        this.showBanner('Second Bloom!');
        break;
      case 'tutorial':
        break;
      case 'dead':
        this.sfx('dead');
        this.showBanner('Withered');
        break;
      case 'won':
        this.sfx('won');
        this.showBanner('Victory');
        this.burst(sim.player.x, sim.player.y, 40, 0xffd27a);
        break;
    }
  }

  private showBanner(text: string): void {
    this.banner.setText(text).setAlpha(1);
    this.tweens.killTweensOf(this.banner);
    this.tweens.add({ targets: this.banner, alpha: 0, delay: 1100, duration: 500 });
  }

  private popText(text: string, color: string): void {
    const sim = this.sim;
    if (!sim) return;
    const t = this.add
      .text(ROOM_AT.x + sim.player.x * 2, ROOM_AT.y + sim.player.y * 2 - 24, text, { fontFamily: FONT, fontSize: '18px', fontStyle: 'bold', color, stroke: '#120c06', strokeThickness: 4 })
      .setOrigin(0.5);
    this.ui.add(t);
    this.tweens.add({ targets: t, y: t.y - (this.settings.reducedMotion ? 0 : 28), alpha: 0, duration: 650, onComplete: () => t.destroy() });
  }

  private clearSprites(): void {
    for (const s of this.sprites.values()) s.destroy();
    this.sprites.clear();
  }

  // ------------------------------------------------------------------ drawing

  private spriteFor(id: number, key: string): Phaser.GameObjects.Image {
    let s = this.sprites.get(id);
    if (!s || s.texture.key !== key) {
      s?.destroy();
      s = this.add.image(0, 0, key).setScale(1 / D);
      this.world.add(s);
      this.world.moveBelow(s, this.player);
      this.sprites.set(id, s);
    }
    return s;
  }

  private draw(): void {
    const sim = this.sim;
    const inRun = sim !== null && this.menus.screen !== 'title' && this.menus.screen !== 'roots' && !(this.menus.screen === 'settings' && this.settingsFrom === 'title');
    this.world.setVisible(inRun);
    for (const o of [this.hud, ...this.hearts, this.amberText, this.floorText, this.upsText, this.map, this.bossBar, this.bossName, this.promptText]) o.setVisible(inRun);
    if (!sim || !inRun) {
      this.drawBackdrop(0);
      return;
    }
    const t = this.time.now;
    const node = sim.floor.rooms[sim.room]!;
    const fd = content.floors.find((f) => f.id === sim.floor.floorId)!;
    const roomKey = `${sim.floorIndex}:${sim.room}:${sim.tiles.join('')}`;
    if (roomKey !== this.paintedRoom) {
      this.paintedRoom = roomKey;
      paintRoom(this, 'room', sim.tiles, fd.palette, sim.seed ^ (sim.floorIndex * 977 + sim.room * 131));
      this.roomImg.setTexture('room').setVisible(true);
      this.drawBackdrop(fd.palette);
    }
    const st = sim.roomStates[sim.room]!;
    const cx = (COLS / 2) * TILE;
    const cy = (ROWS / 2) * TILE;
    this.altar.setVisible(node.kind === 'shrine').setPosition(cx, cy).setAlpha(st.altarUsed ? 0.35 : 1);
    this.stairs.setVisible(node.kind === 'exit' && st.cleared).setPosition(cx, cy);
    const cs = this.settings.colourSafe;
    const rm = this.settings.reducedMotion;

    // Player.
    const p = sim.player;
    const blink = p.iframes > 0 && Math.floor(t / 70) % 2 === 0;
    this.player.setPosition(p.x, p.y + (rm ? 0 : Math.sin(t / 180) * 0.6)).setAlpha(blink ? 0.35 : 1).setFlipX(p.fx < 0);
    this.player.setAngle(p.dashT > 0 ? p.dx * 20 : 0);
    this.glow.setPosition(p.x, p.y);

    // Entities: create, move, remove.
    const live = new Set<number>();
    for (const e of sim.enemies) {
      live.add(e.id);
      const s = this.spriteFor(e.id, e.type);
      const sprout = e.state === 'sprout' ? 1 - e.t / Math.max(1, e.boss ? 90 : content.spawnGrace) : 1;
      let scale = (1 / D) * (0.3 + 0.7 * sprout);
      if (e.state === 'swell') scale *= 1 + (1 - e.t / 30) * 0.6;
      s.setPosition(e.x, e.y).setScale(scale).setAlpha(e.state === 'sprout' ? 0.55 : 1);
      if (e.flash > 0) s.setTint(0xffffff).setTintMode(Phaser.TintModes.FILL);
      else s.clearTint();
      if (!rm && e.state !== 'sprout') s.setAngle(Math.sin((t + e.id * 300) / 160) * 4);
    }
    for (const sh of sim.shots) {
      live.add(sh.id);
      this.spriteFor(sh.id, 'thorn').setPosition(sh.x, sh.y).setRotation(Math.atan2(sh.vy, sh.vx)).setScale((1 / D) * (1 + (sh.r - 2) * 0.25));
    }
    for (const sp of sim.spores) {
      live.add(sp.id);
      this.spriteFor(sp.id, cs ? 'spore-cs' : 'spore').setPosition(sp.x, sp.y);
    }
    for (const k of sim.pickups) {
      live.add(k.id);
      this.spriteFor(k.id, k.kind).setPosition(k.x, k.y + (rm ? 0 : Math.sin((t + k.id * 200) / 200) * 1.5));
    }
    for (const [id, s] of this.sprites)
      if (!live.has(id)) {
        s.destroy();
        this.sprites.delete(id);
      }
    const leaves = orbitLeaves(sim);
    while (this.leaves.length < leaves.length) {
      const l = this.add.image(0, 0, 'leaf').setScale(1 / D);
      this.world.add(l);
      this.leaves.push(l);
    }
    this.leaves.forEach((l, i) => {
      const lf = leaves[i];
      l.setVisible(!!lf);
      if (lf) l.setPosition(lf.x, lf.y).setRotation(Math.atan2(lf.y - p.y, lf.x - p.x) + Math.PI / 2);
    });

    // Telegraphs, locked doors, small health bars.
    const g = this.fx;
    g.clear();
    const warn = cs ? 0xffd400 : 0xff5a3c;
    for (const e of sim.enemies) {
      const def = enemyDef(content, e.type);
      if (e.state === 'windup' && (def.behaviour === 'charger' || def.behaviour === 'boss')) {
        const len = def.behaviour === 'boss' ? 260 : 150;
        const w = e.r * 2;
        const nx = -e.dy;
        const ny = e.dx;
        g.fillStyle(warn, cs ? 0.28 : 0.22);
        g.beginPath();
        g.moveTo(e.x + nx * w * 0.5, e.y + ny * w * 0.5);
        g.lineTo(e.x + e.dx * len + nx * w * 0.5, e.y + e.dy * len + ny * w * 0.5);
        g.lineTo(e.x + e.dx * len - nx * w * 0.5, e.y + e.dy * len - ny * w * 0.5);
        g.lineTo(e.x - nx * w * 0.5, e.y - ny * w * 0.5);
        g.closePath();
        g.fillPath();
        if (cs)
          for (let k = 10; k < len; k += 14) {
            g.lineStyle(2, 0x111111, 0.9);
            g.lineBetween(e.x + e.dx * k + nx * w * 0.5, e.y + e.dy * k + ny * w * 0.5, e.x + e.dx * (k + 7) - nx * w * 0.5, e.y + e.dy * (k + 7) - ny * w * 0.5);
          }
      }
      if (e.state === 'windup' && def.behaviour === 'shooter') {
        const k = e.t / Math.max(1, def.params.windup ?? 24);
        g.lineStyle(cs ? 2.5 : 1.5, warn, 0.9);
        g.strokeCircle(e.x, e.y, e.r + 2 + k * 10);
      }
      if (e.state === 'ring') {
        const k = e.t / Math.max(1, def.params.ringWindup ?? 36);
        g.lineStyle(cs ? 3 : 2, warn, 0.85);
        g.strokeCircle(e.x, e.y, e.r + 6 + (1 - k) * 30);
      }
      if (e.state === 'swell') {
        const k = 1 - e.t / Math.max(1, def.params.swell ?? 30);
        g.fillStyle(warn, 0.15 + k * 0.2);
        g.fillCircle(e.x, e.y, e.r + k * 16);
      }
      if (cs && (e.state === 'windup' || e.state === 'ring' || e.state === 'swell')) {
        // Shape cue: a "!" diamond above the foe.
        g.fillStyle(0xffffff, 1);
        g.fillTriangle(e.x, e.y - e.r - 14, e.x - 5, e.y - e.r - 8, e.x + 5, e.y - e.r - 8);
        g.fillTriangle(e.x, e.y - e.r - 2, e.x - 5, e.y - e.r - 8, e.x + 5, e.y - e.r - 8);
        g.fillStyle(0x000000, 1);
        g.fillRect(e.x - 0.8, e.y - e.r - 12, 1.6, 4);
        g.fillRect(e.x - 0.8, e.y - e.r - 6.5, 1.6, 1.6);
      }
      if (!e.boss && e.hp < e.maxHp && e.hp > 0) {
        g.fillStyle(0x000000, 0.6);
        g.fillRect(e.x - 8, e.y - e.r - 5, 16, 2.5);
        g.fillStyle(0xff6b6b, 1);
        g.fillRect(e.x - 8, e.y - e.r - 5, (16 * e.hp) / e.maxHp, 2.5);
      }
    }
    if (!st.cleared) {
      // Locked doors: roots grown across the doorway.
      for (const side of Object.keys(node.doors)) {
        const horiz = side === 'n' || side === 's';
        const x = side === 'w' ? 0 : side === 'e' ? (COLS - 1) * TILE : 13 * TILE;
        const y = side === 'n' ? 0 : side === 's' ? (ROWS - 1) * TILE : 6 * TILE;
        g.fillStyle(0x6b4a2a, 1);
        for (let k = 0; k < 4; k++) {
          if (horiz) g.fillRect(x + 2 + k * 12, y + 3, 4, TILE - 6);
          else g.fillRect(x + 3, y + 2 + k * 12, TILE - 6, 4);
        }
      }
    }

    // HUD.
    const hp = Math.max(0, p.hp);
    this.hearts.forEach((h, i) => h.setVisible(i < sim.stats.maxHp).setTexture(i < hp ? 'hud-heart' : 'hud-heart-empty'));
    const ax = 24 + sim.stats.maxHp * 26 + 10;
    this.hud.clear();
    this.hud.fillStyle(0x000000, 0);
    this.amberText.setPosition(ax + 18, 22).setText(`${sim.run.amber}`);
    this.hud.fillStyle(0xf0a020, 1);
    this.hud.fillTriangle(ax + 6, 12, ax, 24, ax + 12, 24);
    this.hud.fillCircle(ax + 6, 25, 6);
    if (p.revive > 0) {
      this.hud.fillStyle(0xb9ffcf, 1);
      this.hud.fillCircle(ax + 70, 22, 5);
    }
    this.floorText.setText(`Floor ${sim.floorIndex + 1} \u00b7 ${sim.floorName}`);
    this.upsText.setText(
      Object.entries(sim.upgrades)
        .map(([id, n]) => `${content.upgrades.find((u) => u.id === id)?.name ?? id}${n > 1 ? ` \u00d7${n}` : ''}`)
        .join('  \u00b7  '),
    );
    this.drawMap(sim);
    const boss = sim.enemies.find((e) => e.boss);
    this.bossBar.clear();
    if (boss && boss.state !== 'sprout') {
      const w = 420;
      this.bossBar.fillStyle(0x000000, 0.7);
      this.bossBar.fillRect(VIEW.w / 2 - w / 2 - 3, 512, w + 6, 16);
      this.bossBar.fillStyle(0xd94a63, 1);
      this.bossBar.fillRect(VIEW.w / 2 - w / 2, 515, (w * Math.max(0, boss.hp)) / boss.maxHp, 10);
      this.bossName.setText(enemyDef(content, boss.type).name).setPosition(VIEW.w / 2, 498).setVisible(true);
    } else this.bossName.setVisible(false);
    this.promptText.setText(this.prompt()).setVisible(true);
  }

  private prompt(): string {
    const sim = this.sim;
    if (!sim || sim.phase !== 'play') return '';
    const dev = this.controls.device === 'touch' || (this.touch && this.controls.device !== 'gamepad') ? 'touch' : this.controls.device;
    const keys = {
      move: { keyboard: 'WASD or arrows to move', gamepad: 'Left stick to move', touch: 'Drag on the left to move' },
      throw: { keyboard: 'Hold Space or J to throw thorns', gamepad: 'Hold A to throw thorns', touch: 'Hold \u2726 to throw thorns' },
      dash: { keyboard: 'Shift or K to dash through danger', gamepad: 'B to dash through danger', touch: '\u00bb to dash through danger' },
    } as const;
    if (sim.tutorial === 'move' || sim.tutorial === 'throw' || sim.tutorial === 'dash') return keys[sim.tutorial][dev as 'keyboard'];
    const node = sim.floor.rooms[sim.room]!;
    const st = sim.roomStates[sim.room]!;
    if (node.kind === 'shrine' && !st.altarUsed && sim.floorIndex === 0) return 'Touch the shrine';
    if (node.kind === 'exit' && st.cleared && sim.floorIndex === 0) return 'Step into the hole to descend';
    return '';
  }

  private drawMap(sim: Sim): void {
    const g = this.map;
    g.clear();
    const known = new Set<number>();
    sim.roomStates.forEach((r, i) => {
      if (!r.visited) return;
      known.add(i);
      for (const n of Object.values(sim.floor.rooms[i]!.doors)) known.add(n);
    });
    const s = 9;
    const ox = VIEW.w - 16 - 9 * s;
    const oy = 4;
    for (const i of known) {
      const r = sim.floor.rooms[i]!;
      const st = sim.roomStates[i]!;
      const x = ox + r.gx * s;
      const y = oy + r.gy * (s - 4);
      const color = i === sim.room ? 0xfff3c4 : st.visited ? (st.cleared ? 0x8a7a5a : 0xb0603a) : 0x3a3024;
      g.fillStyle(color, 1);
      g.fillRect(x, y, s - 2, s - 6);
      if (r.kind === 'shrine' && (st.visited || known.has(i))) {
        g.fillStyle(0x9cf0c8, 1);
        g.fillRect(x + 2, y, s - 6, s - 6);
      }
      if ((r.kind === 'exit' || r.kind === 'boss') && known.has(i)) {
        g.fillStyle(r.kind === 'boss' ? 0xff5a6e : 0xffcf6b, 1);
        g.fillRect(x + 2, y, s - 6, s - 6);
      }
    }
  }

  observe(): Observation {
    const sm = this.sound;
    return {
      ready: true,
      screen: this.menus.screen,
      seed: this.seed,
      mode: this.mode,
      sim: this.sim,
      summary: this.lastSummary,
      profile: this.profile,
      storagePersistent: this.store.persistent,
      settings: this.settings,
      device: this.controls.device,
      prompt: this.prompt(),
      ticks: this.ticks,
      frames: this.frames,
      renderer: this.game.renderer.type === Phaser.WEBGL ? 'webgl' : 'canvas',
      touchControls: this.touch,
      muted: sm.mute,
      audio: { context: sm instanceof Phaser.Sound.WebAudioSoundManager ? sm.context.state : 'none', sfxPlayed: this.sfxPlayed, lastSfx: this.lastSfx },
    };
  }
}

let current: PlayScene | null = null;
export function currentScene(): PlayScene | null {
  return current;
}
