// The only Phaser scene: owns the simulation, steps it at a fixed 60 Hz, and draws what it says.
// Rendering never changes game state; it only reads the sim and its per-tick events.

import Phaser from 'phaser';
import { LEVELS } from '../levels.ts';
import { TILE } from '../logic/level.ts';
import { createSim, requestPause, snapshot, step, type Sim, type SimEvent, type Snapshot } from '../logic/sim.ts';
import { PLAYER, TICK_HZ } from '../logic/tuning.ts';
import { makeTextures, paintBackdrop, paintLevel } from './art.ts';
import { Music, playSfx, type SfxName } from './audio.ts';
import { InputMixer, setupTouchVisibility } from './input.ts';

export const VIEW = { w: 960, h: 540, zoom: 3 } as const;
const STEP_MS = 1000 / TICK_HZ;
const FONT = '"DejaVu Sans Mono", ui-monospace, Menlo, Consolas, monospace';

export interface Observation extends Snapshot {
  ready: boolean;
  renderer: 'webgl' | 'canvas';
  touchControls: boolean;
  muted: boolean;
  audio: { context: string; sfxPlayed: number; lastSfx: string | null };
}

export class PlayScene extends Phaser.Scene {
  private sim!: Sim;
  private mixer!: InputMixer;
  private acc = 0;
  private lastNow = 0;
  private world!: Phaser.GameObjects.Layer;
  private ui!: Phaser.GameObjects.Layer;
  private player!: Phaser.GameObjects.Sprite;
  private playerGlow!: Phaser.GameObjects.Image;
  private sparks: Phaser.GameObjects.Sprite[] = [];
  private lantern!: Phaser.GameObjects.Sprite;
  private lanternGlow!: Phaser.GameObjects.Image;
  private back0!: Phaser.GameObjects.Image;
  private back1!: Phaser.GameObjects.Image;
  private trail!: Phaser.GameObjects.Particles.ParticleEmitter;
  private burst!: Phaser.GameObjects.Particles.ParticleEmitter;
  private chips!: Phaser.GameObjects.Particles.ParticleEmitter;
  private hud!: Phaser.GameObjects.Text;
  private overlay!: Phaser.GameObjects.Container;
  private overlayTitle!: Phaser.GameObjects.Text;
  private overlayBody!: Phaser.GameObjects.Text;
  private overlayPrompt!: Phaser.GameObjects.Text;
  private flash!: Phaser.GameObjects.Rectangle;
  private touch = false;
  private music: Music | null = null;
  private sfxPlayed = 0;
  private lastSfx: string | null = null;
  private shownMode = '';
  private clearShownAt = 0;

  constructor() {
    super('play');
  }

  create(): void {
    const level = LEVELS[0];
    if (!level) throw new Error('no levels');
    const seed = Number(new URLSearchParams(location.search).get('seed') ?? '1') || 1;
    this.sim = createSim(level, seed);
    makeTextures(this);

    const lw = level.cols * TILE;
    const lh = level.rows * TILE;
    const viewW = VIEW.w / VIEW.zoom;
    this.world = this.add.layer();
    this.ui = this.add.layer();

    paintBackdrop(this, 'back0', Math.ceil(viewW + (lw - viewW) * 0.3), lh, seed, 0);
    paintBackdrop(this, 'back1', Math.ceil(viewW + (lw - viewW) * 0.6), lh, seed, 1);
    paintLevel(this, 'level', level, seed);
    this.back0 = this.add.image(0, 0, 'back0').setOrigin(0);
    this.back1 = this.add.image(0, 0, 'back1').setOrigin(0).setAlpha(0.9);
    this.world.add([this.back0, this.back1, this.add.image(0, 0, 'level').setOrigin(0)]);

    this.lanternGlow = this.add.image(0, 0, 'glow').setBlendMode(Phaser.BlendModes.ADD).setAlpha(0.25).setScale(0.6);
    this.lantern = this.add.sprite(level.goal.col * TILE + TILE / 2, (level.goal.row + 1) * TILE, 'lantern', 'unlit').setOrigin(0.5, 1);
    this.lanternGlow.setPosition(this.lantern.x, this.lantern.y - 12);
    this.world.add([this.lanternGlow, this.lantern]);

    this.sparks = level.sparks.map((s) => this.add.sprite(s.col * TILE + 8, s.row * TILE + 8, 'spark', 'a'));
    this.world.add(this.sparks);

    this.trail = this.add.particles(0, 0, 'ember', {
      emitting: false,
      lifespan: { min: 250, max: 520 },
      speedY: { min: -30, max: -8 },
      speedX: { min: -10, max: 10 },
      alpha: { start: 0.9, end: 0 },
      scale: { start: 1, end: 0.3 },
      blendMode: Phaser.BlendModes.ADD,
    });
    this.burst = this.add.particles(0, 0, 'ember', {
      emitting: false,
      lifespan: { min: 300, max: 800 },
      speed: { min: 30, max: 120 },
      gravityY: 160,
      alpha: { start: 1, end: 0 },
      blendMode: Phaser.BlendModes.ADD,
    });
    this.chips = this.add.particles(0, 0, 'chip', {
      emitting: false,
      lifespan: { min: 400, max: 900 },
      speed: { min: 40, max: 150 },
      gravityY: 300,
      alpha: { start: 1, end: 0 },
    });
    this.playerGlow = this.add.image(0, 0, 'glow').setBlendMode(Phaser.BlendModes.ADD).setAlpha(0.45).setScale(0.55);
    this.player = this.add.sprite(0, 0, 'kindle', 'idle0').setOrigin(0.5, 1);
    this.world.add([this.trail, this.playerGlow, this.player, this.burst, this.chips]);

    const cam = this.cameras.main;
    cam.setZoom(VIEW.zoom).setBounds(0, 0, lw, lh).setBackgroundColor('#070b1c');
    cam.startFollow(this.player, false, 0.15, 0.15, 0, 24);
    const uiCam = this.cameras.add(0, 0, VIEW.w, VIEW.h, false, 'ui');
    cam.ignore(this.ui);
    uiCam.ignore(this.world);

    this.buildUi();
    this.mixer = new InputMixer(this);
    this.mixer.onMute = () => {
      this.sound.mute = !this.sound.mute;
    };
    setupTouchVisibility((v) => {
      this.touch = v;
      this.shownMode = '';
    });

    const onHidden = () => requestPause(this.sim);
    this.game.events.on(Phaser.Core.Events.HIDDEN, onHidden);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.game.events.off(Phaser.Core.Events.HIDDEN, onHidden);
      this.mixer.destroy();
    });

    const sm = this.sound;
    if (sm instanceof Phaser.Sound.WebAudioSoundManager) this.music = new Music(sm.context, sm.masterVolumeNode, seed);

    current = this;
    this.draw(0);
  }

  private buildUi(): void {
    this.hud = this.add.text(16, 10, '', { fontFamily: FONT, fontSize: '20px', color: '#ffe9b0', stroke: '#1a0f08', strokeThickness: 4 });
    this.flash = this.add.rectangle(0, 0, VIEW.w, VIEW.h, 0xff4020, 1).setOrigin(0).setAlpha(0);
    const panel = this.add.rectangle(VIEW.w / 2, VIEW.h / 2, VIEW.w, VIEW.h, 0x050814, 0.62);
    this.overlayTitle = this.add
      .text(VIEW.w / 2, 170, '', { fontFamily: FONT, fontSize: '72px', fontStyle: 'bold', color: '#ffb347', stroke: '#3a1206', strokeThickness: 10, align: 'center' })
      .setOrigin(0.5);
    this.overlayBody = this.add
      .text(VIEW.w / 2, 280, '', { fontFamily: FONT, fontSize: '22px', color: '#d8efff', align: 'center', lineSpacing: 8 })
      .setOrigin(0.5);
    this.overlayPrompt = this.add
      .text(VIEW.w / 2, 400, '', { fontFamily: FONT, fontSize: '24px', color: '#fff3c4', stroke: '#1a0f08', strokeThickness: 4, align: 'center' })
      .setOrigin(0.5);
    this.tweens.add({ targets: this.overlayPrompt, alpha: 0.35, duration: 650, yoyo: true, repeat: -1 });
    this.overlay = this.add.container(0, 0, [panel, this.overlayTitle, this.overlayBody, this.overlayPrompt]);
    this.ui.add([this.hud, this.flash, this.overlay]);
  }

  override update(): void {
    // Wall-clock time, not Phaser's delta: Phaser clamps its delta to one 60 Hz frame while the
    // window is unfocused, which would slow the game down instead of dropping frames.
    const now = performance.now();
    const delta = this.lastNow === 0 ? 0 : now - this.lastNow;
    this.lastNow = now;
    this.acc += Math.min(delta, 250);
    let steps = 0;
    while (this.acc >= STEP_MS && steps < 8) {
      this.acc -= STEP_MS;
      steps++;
      const events = step(this.sim, this.mixer.sample());
      for (const e of events) this.onEvent(e);
    }
    if (steps === 8) this.acc = 0;
    if (this.music && !this.sound.mute && (this.sim.mode === 'playing' || this.sim.mode === 'dying')) this.music.pump();
    this.draw(delta);
  }

  private sfx(name: SfxName): void {
    const sm = this.sound;
    if (!(sm instanceof Phaser.Sound.WebAudioSoundManager) || sm.mute) return;
    playSfx(sm.context, sm.masterVolumeNode, name);
    this.sfxPlayed++;
    this.lastSfx = name;
  }

  private onEvent(e: SimEvent): void {
    switch (e.type) {
      case 'start':
      case 'restart':
        this.sfx('start');
        this.sparks.forEach((s) => s.setVisible(true).setScale(1));
        this.lantern.setFrame('unlit');
        this.tweens.killTweensOf(this.lanternGlow);
        this.lanternGlow.setAlpha(0.25).setScale(0.6);
        this.player.setVisible(true).setAlpha(1);
        this.cameras.main.flash(200, 255, 200, 120);
        break;
      case 'jump':
        this.sfx('jump');
        this.burst.explode(5, e.x + PLAYER.w / 2, e.y + PLAYER.h);
        break;
      case 'land':
        this.sfx('land');
        this.chips.explode(3, e.x + PLAYER.w / 2, e.y + PLAYER.h);
        break;
      case 'spark': {
        this.sfx('spark');
        const s = this.sparks[e.index];
        if (s) this.tweens.add({ targets: s, scale: 2.2, alpha: 0, duration: 220, onComplete: () => s.setVisible(false).setAlpha(1) });
        this.burst.explode(12, e.x, e.y);
        this.popup('+100', e.x, e.y - 6, '#ffe066');
        break;
      }
      case 'die':
        this.sfx('die');
        this.player.setVisible(false);
        this.burst.explode(28, e.x, e.y);
        this.chips.explode(16, e.x, e.y);
        this.cameras.main.shake(260, 0.012);
        this.flash.setAlpha(0.45);
        this.tweens.add({ targets: this.flash, alpha: 0, duration: 380 });
        break;
      case 'respawn':
        this.player.setVisible(true);
        this.tweens.add({ targets: this.player, alpha: { from: 0.2, to: 1 }, duration: 90, repeat: 4, yoyo: true });
        break;
      case 'pause':
      case 'resume':
        this.sfx('pause');
        break;
      case 'clear':
        this.sfx('clear');
        this.lantern.setFrame('lit');
        this.tweens.add({ targets: this.lanternGlow, alpha: 0.95, scale: 2.4, duration: 700, ease: 'Cubic.easeOut' });
        for (let i = 0; i < 4; i++)
          this.time.delayedCall(i * 140, () => this.burst.explode(18, this.lantern.x, this.lantern.y - 14));
        this.clearShownAt = this.time.now;
        break;
    }
  }

  private popup(text: string, wx: number, wy: number, color: string): void {
    const view = this.cameras.main.worldView;
    const t = this.add
      .text((wx - view.x) * VIEW.zoom, (wy - view.y) * VIEW.zoom, text, { fontFamily: FONT, fontSize: '20px', color, stroke: '#1a0f08', strokeThickness: 4 })
      .setOrigin(0.5);
    this.ui.add(t);
    this.tweens.add({ targets: t, y: t.y - 36, alpha: 0, duration: 700, onComplete: () => t.destroy() });
  }

  private draw(delta: number): void {
    const sim = this.sim;
    const p = sim.player;
    const t = this.time.now;
    this.player.setPosition(p.x + PLAYER.w / 2, p.y + PLAYER.h);
    this.player.setFlipX(p.facing < 0);
    const flick = Math.floor(t / 140) % 2;
    let frame = flick ? 'idle1' : 'idle0';
    if (!p.grounded) frame = 'air';
    else if (Math.abs(p.vx) > 0.3) frame = Math.floor(t / 90) % 2 ? 'run1' : 'run0';
    this.player.setFrame(frame);
    this.playerGlow.setPosition(this.player.x, this.player.y - 8).setVisible(this.player.visible);
    this.playerGlow.setAlpha(0.38 + 0.08 * Math.sin(t / 90));
    if (sim.mode === 'playing' && delta > 0 && (Math.abs(p.vx) > 0.5 || !p.grounded))
      this.trail.emitParticleAt(this.player.x - p.facing * 3, this.player.y - 10, 1);

    sim.level.sparks.forEach((s, i) => {
      const spr = this.sparks[i];
      if (!spr || sim.collected[i]) return;
      const phase = (sim.sparkPhase[i] ?? 0) * 100;
      spr.setFrame(Math.floor((t + phase) / 180) % 3 === 0 ? 'b' : 'a');
      spr.y = s.row * TILE + 8 + Math.sin((t + phase) / 260) * 1.5;
    });
    if (sim.mode !== 'clear') this.lanternGlow.setAlpha(0.2 + 0.06 * Math.sin(t / 300));

    const view = this.cameras.main.worldView;
    this.back0.x = view.x * 0.7;
    this.back1.x = view.x * 0.4;

    const secs = (sim.tick / TICK_HZ).toFixed(1);
    const got = sim.collected.filter(Boolean).length;
    this.hud.setText(`SPARKS ${got}/${sim.collected.length}   SCORE ${sim.score}   TIME ${secs}s   FALLS ${sim.deaths}${this.sound.mute ? '   (muted)' : ''}`);
    this.hud.setVisible(sim.mode !== 'title');
    this.showOverlay();
  }

  private showOverlay(): void {
    const sim = this.sim;
    const key = `${sim.mode}:${this.touch}:${sim.mode === 'clear' && this.time.now - this.clearShownAt > 600}`;
    if (key === this.shownMode) return;
    this.shownMode = key;
    const touch = this.touch;
    switch (sim.mode) {
      case 'title':
        this.overlay.setVisible(true);
        this.overlayTitle.setText('KINDLE');
        this.overlayBody.setText(
          `Carry your little flame through the frozen cave\nand light the lantern. Grab sparks on the way.\n\n${
            touch ? 'Buttons: move  jump  pause  restart' : 'Arrows/WASD move   Space/Up jump   P pause   R restart   M mute'
          }`,
        );
        this.overlayPrompt.setText(touch ? 'Tap to start' : 'Press Enter or Space to start');
        break;
      case 'paused':
        this.overlay.setVisible(true);
        this.overlayTitle.setText('PAUSED');
        this.overlayBody.setText(touch ? 'Pause button to resume, restart to start over' : 'P or Esc to resume   R to restart');
        this.overlayPrompt.setText('');
        break;
      case 'clear': {
        const ready = this.time.now - this.clearShownAt > 600;
        this.overlay.setVisible(ready);
        const got = sim.collected.filter(Boolean).length;
        this.overlayTitle.setText('LANTERN LIT!');
        this.overlayBody.setText(
          `Sparks ${got}/${sim.collected.length}   Time ${((sim.clearTick ?? 0) / TICK_HZ).toFixed(1)}s   Falls ${sim.deaths}\nTime bonus ${sim.bonus}\n\nSCORE ${sim.score}`,
        );
        this.overlayPrompt.setText(touch ? 'Tap jump to play again' : 'Enter or Space to play again');
        break;
      }
      default:
        this.overlay.setVisible(false);
    }
  }

  observe(): Observation {
    const sm = this.sound;
    return {
      ...snapshot(this.sim),
      ready: true,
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

let current: PlayScene | null = null;
export function currentScene(): PlayScene | null {
  return current;
}
