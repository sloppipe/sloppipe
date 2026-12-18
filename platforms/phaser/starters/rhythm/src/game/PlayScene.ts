// The only Phaser scene. Song time comes from the audio clock (SongClock); the run logic in
// src/logic/run.ts judges presses. Rendering reads both and never changes game state itself.

import Phaser from 'phaser';
import { CHARTS } from '../charts.ts';
import type { ChartData } from '../logic/chart.ts';
import { accuracy, advance, clampOffset, createRun, press, resultString, suggestOffset, type Run, type RunEvent } from '../logic/run.ts';
import { HEALTH, OFFSET, SCROLL_PX_PER_MS, SONG, WINDOWS } from '../logic/tuning.ts';
import { H, HIGHWAY_X, HIT_Y, LANE_COLORS, LANE_TINTS, LANE_W, W, laneX, makeTextures } from './art.ts';
import { MASTER_GAIN, Metronome, MusicScheduler, keysound, playSfx, type SfxName } from './audio.ts';
import { SongClock, type ClockSource } from './clock.ts';
import { bindInput, setupTouchVisibility, type Action } from './input.ts';

export const VIEW = { w: W, h: H } as const;
const FONT = '"DejaVu Sans Mono", ui-monospace, Menlo, Consolas, monospace';
const OFFSET_KEY = 'pulse-relay.offsetMs';

export type Mode = 'title' | 'calibrate' | 'playing' | 'paused' | 'results';

export interface Observation {
  ready: boolean;
  mode: Mode;
  runId: number;
  /** Song time (ms) the player hears now, from the audio clock; null outside a run. */
  songMs: number | null;
  /** songMs minus the calibration offset: the time presses are judged against. */
  judgedMs: number | null;
  /** performance.now() at which songMs was read (maps song time to event timestamps). */
  songPerfMs: number | null;
  /** How long after its event timestamp the last lane press was handled (input delivery lag). */
  inputLagMs: number | null;
  offsetMs: number;
  clock: ClockSource;
  /** Clock reads per source since the page loaded. */
  clockSamples: Record<ClockSource, number>;
  outputLatencyMs: number;
  windows: { perfectMs: number; goodMs: number; missMs: number };
  chart: { id: string; title: string; bpm: number; division: number; bars: number; lengthMs: number; notes: [number, number][] };
  /** One char per note: '.' unplayed, 'P' perfect, 'G' good, 'M' miss. */
  results: string;
  counts: { perfect: number; good: number; miss: number };
  strays: number;
  combo: number;
  maxCombo: number;
  score: number;
  health: number;
  accuracy: number;
  outcome: 'cleared' | 'failed' | null;
  grade: string | null;
  lastHit: { index: number; lane: number; judgement: string; deltaMs: number } | null;
  /** Calibration screen: tap deltas so far, the suggestion, and where the metronome is (ms since
   * the last click as heard; null before the first click) so tests can tap in sync. */
  calibration: { deltas: number[]; suggestionMs: number | null; periodMs: number; sinceClickMs: number | null };
  renderer: 'webgl' | 'canvas';
  touchControls: boolean;
  muted: boolean;
  audio: { context: string; sfxPlayed: number; lastSfx: string | null };
}

function loadOffset(): number {
  try {
    const v = Number(localStorage.getItem(OFFSET_KEY));
    return Number.isFinite(v) ? clampOffset(v) : 0;
  } catch {
    return 0;
  }
}

function saveOffset(ms: number): void {
  try {
    localStorage.setItem(OFFSET_KEY, String(ms));
  } catch {
    /* storage unavailable: the offset lasts for this visit only */
  }
}

const sign = (n: number) => (n > 0 ? `+${n}` : `${n}`);

export class PlayScene extends Phaser.Scene {
  private chart!: ChartData;
  private run: Run | null = null;
  private runId = 0;
  private mode: Mode = 'title';
  private ctx!: AudioContext;
  private master!: GainNode;
  private clock!: SongClock;
  private music: MusicScheduler | null = null;
  private metronome: Metronome | null = null;
  private offsetMs = 0;
  private songMs = -Infinity;
  private songPerfMs = 0;
  private inputLagMs: number | null = null;
  private calDeltas: number[] = [];
  private touch = false;
  private muted = false;
  private sfxPlayed = 0;
  private lastSfx: string | null = null;
  private unbind: (() => void) | null = null;
  private notesStatic: [number, number][] = [];

  private bgGlow!: Phaser.GameObjects.Image;
  private highway!: Phaser.GameObjects.Image;
  private rings: Phaser.GameObjects.Image[] = [];
  private flashes: Phaser.GameObjects.Image[] = [];
  private keyLabels: Phaser.GameObjects.Text[] = [];
  private notes: Phaser.GameObjects.Image[] = [];
  private sparks!: Phaser.GameObjects.Particles.ParticleEmitter;
  private hitLine!: Phaser.GameObjects.Rectangle;
  private progress!: Phaser.GameObjects.Rectangle;
  private healthFill!: Phaser.GameObjects.Rectangle;
  private healthFrame!: Phaser.GameObjects.Rectangle;
  private healthLabel!: Phaser.GameObjects.Text;
  private scoreText!: Phaser.GameObjects.Text;
  private countsText!: Phaser.GameObjects.Text;
  private comboText!: Phaser.GameObjects.Text;
  private judgeText!: Phaser.GameObjects.Text;
  private countText!: Phaser.GameObjects.Text;
  private offsetText!: Phaser.GameObjects.Text;
  private overlay!: Phaser.GameObjects.Container;
  private ovTitle!: Phaser.GameObjects.Text;
  private ovBig!: Phaser.GameObjects.Text;
  private ovBody!: Phaser.GameObjects.Text;
  private ovPrompt!: Phaser.GameObjects.Text;
  private pulse!: Phaser.GameObjects.Image;
  private shownKey = '';

  constructor() {
    super('play');
  }

  create(): void {
    const chart = CHARTS[0];
    if (!chart) throw new Error('no charts');
    this.chart = chart;
    this.notesStatic = chart.notes.map((n) => [n.lane, Math.round(n.ms * 1000) / 1000]);
    const seed = Number(new URLSearchParams(location.search).get('seed') ?? '1') || 1;
    makeTextures(this, seed);
    this.offsetMs = loadOffset();

    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    this.master = this.ctx.createGain();
    this.master.gain.value = MASTER_GAIN;
    this.master.connect(this.ctx.destination);
    this.clock = new SongClock(this.ctx);

    this.add.image(0, 0, 'bg').setOrigin(0);
    this.bgGlow = this.add.image(W / 2, HIT_Y, 'glow').setScale(7, 3).setAlpha(0).setBlendMode(Phaser.BlendModes.ADD).setTint(0x8a5cff);
    this.highway = this.add.image(HIGHWAY_X, 0, 'highway').setOrigin(0);
    this.hitLine = this.add.rectangle(W / 2, HIT_Y, LANE_W * 4, 4, 0xe8e0ff, 0.7);
    for (let l = 0; l < 4; l++) {
      this.flashes.push(this.add.image(laneX(l), HIT_Y - 120, 'glow').setScale(0.8, 2.6).setAlpha(0).setTint(LANE_TINTS[l]!).setBlendMode(Phaser.BlendModes.ADD));
      this.rings.push(this.add.image(laneX(l), HIT_Y, `ring${l}`));
      this.keyLabels.push(
        this.add.text(laneX(l), HIT_Y + 72, 'DFJK'[l]!, { fontFamily: FONT, fontSize: '30px', fontStyle: 'bold', color: LANE_COLORS[l]! }).setOrigin(0.5).setAlpha(0.8),
      );
    }
    this.notes = chart.notes.map((n) => this.add.image(laneX(n.lane), -100, `note${n.lane}`).setVisible(false));
    this.sparks = this.add.particles(0, 0, 'spark', {
      emitting: false,
      lifespan: { min: 250, max: 600 },
      speed: { min: 120, max: 420 },
      angle: { min: 200, max: 340 },
      gravityY: 600,
      scale: { start: 1.4, end: 0.2 },
      alpha: { start: 1, end: 0 },
      blendMode: Phaser.BlendModes.ADD,
    });

    this.progress = this.add.rectangle(0, 0, W, 6, 0x8a5cff).setOrigin(0).setScale(0, 1);
    this.scoreText = this.add.text(24, 76, '', { fontFamily: FONT, fontSize: '30px', color: '#f4eeff', stroke: '#0a0420', strokeThickness: 6, lineSpacing: 2 });
    this.countsText = this.add.text(24, 170, '', { fontFamily: FONT, fontSize: '20px', color: '#b9aef0', lineSpacing: 6 });
    this.healthFrame = this.add.rectangle(W - 46, 230, 26, 470, 0x000000, 0.35).setOrigin(0.5, 0).setStrokeStyle(2, 0xb9aef0, 0.6);
    this.healthFill = this.add.rectangle(W - 46, 230 + 468, 20, 466, 0x7dff6b).setOrigin(0.5, 1);
    this.healthLabel = this.add.text(W - 46, 214, 'SIGNAL', { fontFamily: FONT, fontSize: '16px', color: '#b9aef0' }).setOrigin(0.5, 1);
    this.comboText = this.add.text(W / 2, 430, '', { fontFamily: FONT, fontSize: '64px', fontStyle: 'bold', color: '#ffffff', stroke: '#2a1160', strokeThickness: 10, align: 'center' }).setOrigin(0.5);
    this.judgeText = this.add.text(W / 2, 640, '', { fontFamily: FONT, fontSize: '48px', fontStyle: 'bold', color: '#ffffff', stroke: '#0a0420', strokeThickness: 8 }).setOrigin(0.5);
    this.countText = this.add.text(W / 2, 430, '', { fontFamily: FONT, fontSize: '120px', fontStyle: 'bold', color: '#ffd23f', stroke: '#2a1160', strokeThickness: 12 }).setOrigin(0.5);
    this.offsetText = this.add.text(24, H - 24, '', { fontFamily: FONT, fontSize: '18px', color: '#8f86c0' }).setOrigin(0, 1);
    this.buildOverlay();

    this.unbind = bindInput({
      lane: (lane, ts) => this.onLane(lane, ts),
      laneUp: (lane) => this.rings[lane]?.setScale(1),
      action: (a) => this.onAction(a),
    });
    setupTouchVisibility((v) => {
      this.touch = v;
      this.shownKey = '';
    });
    const onVis = () => {
      if (document.hidden && this.mode === 'playing') this.setPaused(true);
    };
    document.addEventListener('visibilitychange', onVis);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      document.removeEventListener('visibilitychange', onVis);
      this.unbind?.();
    });
    current = this;
    this.setMode('title');
  }

  private buildOverlay(): void {
    const panel = this.add.rectangle(W / 2, H / 2, W, H, 0x07031a, 0.72);
    this.pulse = this.add.image(W / 2, 470, 'glow').setScale(1.6).setAlpha(0).setBlendMode(Phaser.BlendModes.ADD).setTint(0xffd23f);
    this.ovTitle = this.add
      .text(W / 2, 250, '', { fontFamily: FONT, fontSize: '68px', fontStyle: 'bold', color: '#36e2ff', stroke: '#2a1160', strokeThickness: 12, align: 'center' })
      .setOrigin(0.5);
    this.ovBig = this.add
      .text(W / 2, 410, '', { fontFamily: FONT, fontSize: '170px', fontStyle: 'bold', color: '#ffd23f', stroke: '#2a1160', strokeThickness: 14 })
      .setOrigin(0.5);
    this.ovBody = this.add.text(W / 2, 600, '', { fontFamily: FONT, fontSize: '26px', color: '#e6defc', align: 'center', lineSpacing: 10 }).setOrigin(0.5);
    this.ovPrompt = this.add
      .text(W / 2, 820, '', { fontFamily: FONT, fontSize: '30px', color: '#fff3c4', stroke: '#0a0420', strokeThickness: 6, align: 'center' })
      .setOrigin(0.5);
    this.tweens.add({ targets: this.ovPrompt, alpha: 0.35, duration: 650, yoyo: true, repeat: -1 });
    this.overlay = this.add.container(0, 0, [panel, this.pulse, this.ovTitle, this.ovBig, this.ovBody, this.ovPrompt]).setDepth(10);
  }

  // ------------------------------------------------------------------ flow

  private setMode(m: Mode): void {
    this.mode = m;
    document.body.dataset.mode = m;
    this.shownKey = '';
  }

  private sfx(name: SfxName): void {
    if (this.muted) return;
    playSfx(this.ctx, this.master, name);
    this.sfxPlayed++;
    this.lastSfx = name;
  }

  private stopAudio(fade = 0.08): void {
    this.music?.stop(fade);
    this.music = null;
    this.metronome?.stop();
    this.metronome = null;
  }

  private startRun(): void {
    this.stopAudio();
    void this.ctx.resume();
    this.run = createRun(this.chart);
    this.runId++;
    const beatS = this.chart.beatMs / 1000;
    this.clock.startCtx = this.ctx.currentTime + SONG.startLeadMs / 1000 + SONG.countInBeats * beatS;
    this.music = new MusicScheduler(this.ctx, this.master, this.chart, this.clock.startCtx);
    this.songMs = -Infinity;
    this.notes.forEach((n) => n.setVisible(false).setAlpha(1).setScale(1));
    this.judgeText.setText('');
    this.sfx('start');
    this.setMode('playing');
  }

  private setPaused(p: boolean): void {
    if (p && this.mode === 'playing') {
      this.sfx('pause');
      void this.ctx.suspend();
      this.setMode('paused');
    } else if (!p && this.mode === 'paused') {
      void this.ctx.resume().then(() => this.sfx('pause'));
      this.setMode('playing');
    }
  }

  private toTitle(): void {
    this.stopAudio();
    void this.ctx.resume();
    this.run = null;
    this.setMode('title');
  }

  private nudge(d: number): void {
    this.offsetMs = clampOffset(this.offsetMs + d);
    saveOffset(this.offsetMs);
    this.sfx('nudge');
    this.shownKey = '';
  }

  private onAction(a: Action): void {
    if (a === 'mute') {
      this.muted = !this.muted;
      this.master.gain.value = this.muted ? 0 : MASTER_GAIN;
      return;
    }
    if (a === 'nudgeDown' || a === 'nudgeUp') {
      if (this.mode !== 'playing') this.nudge(a === 'nudgeUp' ? OFFSET.step : -OFFSET.step);
      return;
    }
    switch (this.mode) {
      case 'title':
        if (a === 'confirm') this.startRun();
        else if (a === 'calibrate') {
          void this.ctx.resume();
          this.calDeltas = [];
          this.metronome = new Metronome(this.ctx, this.master, OFFSET.calibrationBpm);
          this.setMode('calibrate');
        }
        break;
      case 'calibrate':
        if (a === 'confirm') {
          const s = suggestOffset(this.calDeltas);
          if (s !== null) {
            this.offsetMs = s;
            saveOffset(s);
          }
          this.toTitle();
        } else if (a === 'back') this.toTitle();
        break;
      case 'playing':
        if (a === 'pause' || a === 'back') this.setPaused(true);
        else if (a === 'retry') this.startRun();
        break;
      case 'paused':
        if (a === 'pause' || a === 'confirm' || a === 'back') this.setPaused(false);
        else if (a === 'retry') {
          void this.ctx.resume();
          this.startRun();
        } else if (a === 'quit') this.toTitle();
        break;
      case 'results':
        if (a === 'confirm' || a === 'retry') this.startRun();
        else if (a === 'back' || a === 'quit') this.toTitle();
        break;
    }
  }

  private onLane(lane: number, timeStamp: number): void {
    this.rings[lane]?.setScale(0.88);
    const f = this.flashes[lane];
    if (f) {
      this.tweens.killTweensOf(f);
      f.setAlpha(0.5);
      this.tweens.add({ targets: f, alpha: 0, duration: 160 });
    }
    if (this.mode === 'calibrate' && this.metronome) {
      const d = this.metronome.offsetFromClick(this.clock.audibleAt(timeStamp)) * 1000;
      this.calDeltas = [...this.calDeltas, Math.round(d * 10) / 10].slice(-OFFSET.calibrationTaps);
      this.shownKey = '';
      return;
    }
    if (this.mode !== 'playing' || !this.run) return;
    this.inputLagMs = Math.round((performance.now() - timeStamp) * 10) / 10;
    const at = this.clock.songMsAt(timeStamp) - this.offsetMs;
    this.onRunEvents(press(this.run, lane, at));
  }

  private onRunEvents(events: RunEvent[]): void {
    for (const e of events) {
      switch (e.type) {
        case 'hit': {
          const note = this.chart.notes[e.index]!;
          const sprite = this.notes[e.index];
          if (e.judgement === 'miss') {
            this.sfx('miss');
            this.showJudge('MISS', '#ff5a6e', e.deltaMs);
            sprite?.setAlpha(0.3);
            this.cameras.main.shake(120, 0.004);
          } else {
            if (!this.muted) {
              keysound(this.ctx, this.master, this.ctx.currentTime, note.bar - 1, e.lane, e.judgement === 'perfect');
              this.sfxPlayed++;
              this.lastSfx = e.judgement;
            }
            sprite?.setVisible(false);
            this.sparks.setParticleTint(LANE_TINTS[e.lane]!);
            this.sparks.explode(e.judgement === 'perfect' ? 18 : 9, laneX(e.lane), HIT_Y);
            this.showJudge(e.judgement === 'perfect' ? 'PERFECT' : 'GOOD', e.judgement === 'perfect' ? '#7dff6b' : '#36e2ff', e.deltaMs);
            if (e.combo > 0 && e.combo % 25 === 0) this.cameras.main.flash(160, 120, 80, 255);
          }
          break;
        }
        case 'expire':
          this.sfx('miss');
          this.showJudge('MISS', '#ff5a6e', null);
          break;
        case 'stray':
          break;
        case 'end':
          if (e.outcome === 'failed') {
            this.stopAudio(0.05);
            this.sfx('fail');
            this.cameras.main.shake(400, 0.01);
          } else {
            this.stopAudio(0.4);
            this.sfx('clear');
            this.cameras.main.flash(300, 255, 230, 140);
          }
          this.setMode('results');
          break;
      }
    }
  }

  private showJudge(text: string, color: string, deltaMs: number | null): void {
    const t = this.judgeText;
    const late = deltaMs === null || text === 'PERFECT' ? '' : deltaMs < 0 ? '\nearly' : '\nlate';
    t.setText(text + late).setColor(color).setFontSize(text === 'PERFECT' ? 52 : 44).setAlpha(1).setScale(1.25);
    this.tweens.killTweensOf(t);
    this.tweens.add({ targets: t, scale: 1, duration: 120, ease: 'Back.easeOut' });
    this.tweens.add({ targets: t, alpha: 0, delay: 380, duration: 260 });
  }

  // ------------------------------------------------------------------ frame

  override update(): void {
    const now = performance.now();
    if (this.mode === 'playing' && this.run) {
      const sm = this.clock.songMsAt(now);
      if (sm >= this.songMs) {
        this.songMs = sm;
        this.songPerfMs = now;
      }
      this.music?.pump();
      this.onRunEvents(advance(this.run, this.songMs - this.offsetMs));
    }
    if (this.mode === 'calibrate' && this.metronome) {
      this.metronome.pump();
      const t = this.clock.audibleAt(now);
      const ph = (((t - this.metronome.start) % this.metronome.period) + this.metronome.period) % this.metronome.period;
      this.pulse.setAlpha(t >= this.metronome.start ? Math.max(0, 1 - ph / 0.25) : 0).setScale(1.2 + 0.6 * Math.max(0, 1 - ph / 0.25));
    } else this.pulse.setAlpha(0);
    this.draw();
  }

  private draw(): void {
    const run = this.run;
    const inRun = (this.mode === 'playing' || this.mode === 'paused') && run !== null;
    const song = Number.isFinite(this.songMs) ? this.songMs : -1e9;
    const beat = this.chart.beatMs;
    // Notes fall on song time: y is where the note is now, measured on the audio clock.
    this.chart.notes.forEach((n, i) => {
      const s = this.notes[i]!;
      const r = run?.results[i] ?? null;
      if (!inRun || (r && r.judgement !== 'miss')) {
        s.setVisible(false);
        return;
      }
      const y = HIT_Y - (n.ms - song) * SCROLL_PX_PER_MS;
      s.setVisible(y > -40 && y < H + 40).setY(y);
      if (r) s.setAlpha(0.3);
    });
    // Beat pulse on the backdrop and the hit line, from song time.
    const phase = inRun && song > -SONG.countInBeats * beat ? (((song % beat) + beat) % beat) / beat : 1;
    const pulse = Math.max(0, 1 - phase * 3);
    this.bgGlow.setAlpha(this.mode === 'playing' ? 0.06 + 0.16 * pulse : 0.04);
    this.hitLine.setAlpha(0.45 + 0.5 * pulse);
    this.highway.setAlpha(this.mode === 'title' || this.mode === 'calibrate' ? 0.35 : 1);

    const counting = this.mode === 'playing' && song < 0;
    this.countText.setText(counting ? String(Math.min(SONG.countInBeats, Math.ceil(-song / beat))) : '');
    this.progress.setScale(inRun ? Math.min(1, Math.max(0, song / this.chart.lengthMs)) : 0, 1);
    const showHud = inRun;
    if (run) {
      this.scoreText.setText(`SCORE\n${String(run.score).padStart(7, '0')}`);
      this.countsText.setText(`PERFECT ${run.counts.perfect}\nGOOD    ${run.counts.good}\nMISS    ${run.counts.miss}\nBEST x${run.maxCombo}`);
      this.comboText.setText(run.combo >= 4 && this.mode === 'playing' ? `${run.combo}\nCOMBO` : '').setFontSize(run.combo >= 50 ? 72 : 60);
      const h = run.health / HEALTH.max;
      this.healthFill.setScale(1, Math.max(0.001, h)).setFillStyle(h > 0.5 ? 0x7dff6b : h > 0.25 ? 0xffd23f : 0xff5a6e);
    }
    for (const o of [this.scoreText, this.countsText, this.healthFill, this.healthFrame, this.healthLabel, this.comboText]) o.setVisible(showHud);
    this.offsetText.setText(`offset ${sign(this.offsetMs)} ms   ${this.muted ? '(muted)' : ''}`);
    this.showOverlay();
    const ov = this.overlay.visible;
    this.rings.forEach((r) => r.setAlpha(ov ? 0.18 : 1));
    this.keyLabels.forEach((k) => k.setVisible(!this.touch).setAlpha(ov ? 0.15 : 0.8));
    this.hitLine.setVisible(!ov);
  }

  private showOverlay(): void {
    const run = this.run;
    const key = `${this.mode}:${this.touch}:${this.offsetMs}:${this.calDeltas.length}:${run?.outcome}`;
    if (key === this.shownKey) return;
    this.shownKey = key;
    const touch = this.touch;
    const o = { title: '', big: '', body: '', prompt: '', titleColor: '#36e2ff', bigColor: '#ffd23f' };
    switch (this.mode) {
      case 'title':
        o.title = 'PULSE\nRELAY';
        o.body = `${this.chart.bpm} BPM · ${(this.chart.lengthMs / 1000).toFixed(0)} s · ${this.chart.notes.length} pulses\nCatch each pulse as it\ncrosses the relay line.\n\n${
          touch ? 'Tap the four lane pads' : 'D F J K  or  arrow keys\nP pause  R retry  M mute\nC calibrate  [ ] offset'
        }`;
        o.prompt = touch ? 'Tap to start' : 'Enter to start';
        break;
      case 'calibrate': {
        const s = suggestOffset(this.calDeltas);
        o.title = 'CALIBRATE';
        o.titleColor = '#ffd23f';
        o.body = `Tap any lane on every click.\n${touch ? '' : '[ ] nudge by hand.'}\ntaps: ${this.calDeltas.map((d) => sign(Math.round(d))).join(' ') || '-'}\nsuggested: ${
          s === null ? `${Math.max(0, 4 - this.calDeltas.length)} more taps` : `${sign(s)} ms`
        }\ncurrent offset: ${sign(this.offsetMs)} ms`;
        o.prompt = touch ? 'Done to apply' : 'Enter apply · Esc cancel';
        break;
      }
      case 'paused':
        o.title = 'PAUSED';
        o.titleColor = '#e6defc';
        o.body = touch ? 'Tap to resume' : 'P / Esc / Enter resume\nR retry   Q quit to title';
        break;
      case 'results': {
        if (!run) break;
        const cleared = run.outcome === 'cleared';
        o.title = cleared ? 'RELAY COMPLETE' : 'SIGNAL LOST';
        o.titleColor = cleared ? '#7dff6b' : '#ff5a6e';
        o.big = run.grade ?? '';
        o.bigColor = cleared ? '#ffd23f' : '#ff5a6e';
        const acc = (accuracy(run) * 100).toFixed(1);
        o.body = `SCORE ${run.score}\nPERFECT ${run.counts.perfect}  GOOD ${run.counts.good}  MISS ${run.counts.miss}\nMAX COMBO ${run.maxCombo}   ACCURACY ${acc}%`;
        o.prompt = touch ? 'Tap to retry' : 'Enter retry   Q title';
        break;
      }
      default:
        this.overlay.setVisible(false);
        return;
    }
    this.overlay.setVisible(true);
    this.ovTitle.setText(o.title).setColor(o.titleColor).setFontSize(o.title.length > 10 ? 58 : 76).setY(o.big ? 230 : this.mode === 'title' ? 230 : 250);
    this.ovBig.setText(o.big).setColor(o.bigColor);
    this.ovBody.setText(o.body).setY(this.mode === 'results' ? 610 : this.mode === 'calibrate' ? 540 : 560);
    this.ovPrompt.setText(o.prompt).setY(this.mode === 'results' ? 760 : 730);
  }

  private sinceClickMs(): number | null {
    const m = this.metronome;
    if (this.mode !== 'calibrate' || !m) return null;
    const t = this.clock.audibleAt(performance.now()) - m.start;
    if (t < 0) return null;
    return Math.round((t % m.period) * 10000) / 10;
  }

  observe(): Observation {
    const run = this.run;
    const inRun = run !== null && this.mode !== 'title' && this.mode !== 'calibrate';
    const song = inRun && Number.isFinite(this.songMs) ? Math.round(this.songMs * 10) / 10 : null;
    return {
      ready: true,
      mode: this.mode,
      runId: this.runId,
      songMs: song,
      judgedMs: song === null ? null : Math.round((song - this.offsetMs) * 10) / 10,
      songPerfMs: song === null ? null : Math.round(this.songPerfMs * 10) / 10,
      inputLagMs: this.inputLagMs,
      offsetMs: this.offsetMs,
      clock: this.clock.source,
      clockSamples: { ...this.clock.samples },
      outputLatencyMs: Math.round(this.clock.latencyS() * 10000) / 10,
      windows: { perfectMs: WINDOWS.perfectMs, goodMs: WINDOWS.goodMs, missMs: WINDOWS.missMs },
      chart: {
        id: this.chart.id,
        title: this.chart.title,
        bpm: this.chart.bpm,
        division: this.chart.division,
        bars: this.chart.bars,
        lengthMs: this.chart.lengthMs,
        notes: this.notesStatic,
      },
      results: run ? resultString(run) : '',
      counts: run ? { ...run.counts } : { perfect: 0, good: 0, miss: 0 },
      strays: run?.strays ?? 0,
      combo: run?.combo ?? 0,
      maxCombo: run?.maxCombo ?? 0,
      score: run?.score ?? 0,
      health: run?.health ?? HEALTH.start,
      accuracy: run ? Math.round(accuracy(run) * 10000) / 10000 : 0,
      outcome: run?.outcome ?? null,
      grade: run?.grade ?? null,
      lastHit: run?.lastHit ? { ...run.lastHit, deltaMs: Math.round(run.lastHit.deltaMs * 10) / 10 } : null,
      calibration: {
        deltas: [...this.calDeltas],
        suggestionMs: suggestOffset(this.calDeltas),
        periodMs: 60000 / OFFSET.calibrationBpm,
        sinceClickMs: this.sinceClickMs(),
      },
      renderer: this.game.renderer.type === Phaser.WEBGL ? 'webgl' : 'canvas',
      touchControls: this.touch,
      muted: this.muted,
      audio: { context: this.ctx.state, sfxPlayed: this.sfxPlayed, lastSfx: this.lastSfx },
    };
  }
}

let current: PlayScene | null = null;
export function currentScene(): PlayScene | null {
  return current;
}
