// The one scene: owns the run, turns player input into reducer actions, draws the sea, the
// Tidewright and the foes, and plays sounds for what happened. All rules live in src/logic; the
// run only changes through act(). Animations are cosmetic and never hold up the rules.

import Phaser from 'phaser';
import { CONTENT } from '../content.ts';
import { DEBUFFS, STATUS_INFO } from '../logic/content.ts';
import { newRecords, readRecords, recordRun, type Records } from '../logic/records.ts';
import { fnv1a } from '../logic/rng.ts';
import { act, cardDef, createRun, incoming, intentOf, summary, type Action, type Intent, type Run, type RunEvent, type RunSummary } from '../logic/run.ts';
import { cardName, cardText } from '../logic/text.ts';
import { foeKey, makeTextures, paintBackdrop, PALETTES, SIZE } from './art.ts';
import { Music, playSfx, type SfxName } from './audio.ts';
import { foeSlots, PLAYER, VIEW } from './layout.ts';
import { defaultSettings, readSettings, type Settings } from './settings.ts';
import { createStore } from './storage.ts';
import { UI, type Device, type Pile, type Screen, type UiAction } from './ui.ts';

export { VIEW };

let active: PlayScene | null = null;
export function currentScene(): PlayScene | null {
  return active;
}

export interface Observation {
  ready: boolean;
  screen: Screen;
  seed: number;
  run: Run | null;
  actions: number;
  intents: ({ uid: number } & Intent)[];
  incoming: number;
  selected: number | null;
  target: number | null;
  prompt: string;
  summary: RunSummary | null;
  records: Records;
  settings: Settings;
  storagePersistent: boolean;
  device: Device;
  muted: boolean;
  renderer: string;
  fingerprint: string;
  audio: { context: string; sfxPlayed: number; lastSfx: string | null };
}

const content = CONTENT;

export class PlayScene extends Phaser.Scene {
  private ui!: UI;
  private store = createStore('tidewright');
  private records: Records = newRecords();
  private settings: Settings = defaultSettings();
  private run: Run | null = null;
  private seed = 0;
  private screen: Screen = 'title';
  private backTo: Screen = 'none';
  private pile: Pile = 'deck';
  private selected: number | null = null;
  private target: number | null = null;
  private note = '';
  private device: Device = 'mouse';
  private lastSummary: RunSummary | null = null;
  private actions = 0;
  private endTimer: Phaser.Time.TimerEvent | null = null;
  private backdrop!: Phaser.GameObjects.Image;
  private player!: Phaser.GameObjects.Image;
  private foes = new Map<number, Phaser.GameObjects.Image>();
  private waves!: Phaser.GameObjects.Graphics;
  private music: Music | null = null;
  private sfxPlayed = 0;
  private lastSfx: string | null = null;
  private paletteShown = -1;

  constructor() {
    super('play');
  }

  create(): void {
    active = this;
    this.records = readRecords(this.store.get('records', null));
    this.settings = readSettings(this.store.get('settings', null));
    const sizes = new Map<string, number>();
    for (const a of content.acts) {
      for (const pool of [a.easy, a.fights]) for (const enc of pool) for (const id of enc) sizes.set(id, Math.max(sizes.get(id) ?? 0, SIZE.fight));
      for (const enc of a.elites) for (const id of enc) sizes.set(id, Math.max(sizes.get(id) ?? 0, SIZE.elite));
      for (const id of a.boss) sizes.set(id, SIZE.boss);
    }
    makeTextures(this, [...sizes].map(([id, size]) => ({ id, size })));
    paintBackdrop(this, 'sea-0', 0, VIEW.w, VIEW.h);
    this.backdrop = this.add.image(0, 0, 'sea-0').setOrigin(0).setScale(0.5);
    this.waves = this.add.graphics();
    this.player = this.add.image(PLAYER.x, PLAYER.feet, 'player').setOrigin(0.5, 1).setScale(0.5);

    const sm = this.sound;
    if (sm instanceof Phaser.Sound.WebAudioSoundManager) this.music = new Music(sm.context, sm.masterVolumeNode);
    this.applySettings();

    this.ui = new UI(document.getElementById('app')!, document.getElementById('ui')!, content, (a) => this.onUi(a));
    const q = new URLSearchParams(location.search).get('seed');
    this.ui.setSeed(q && /^\d+$/.test(q) ? q : String(this.randomSeed()));
    window.addEventListener('keydown', (e) => this.onKey(e));
    window.addEventListener('pointerdown', (e) => {
      this.device = e.pointerType === 'touch' ? 'touch' : 'mouse';
    });
    document.body.classList.toggle('has-touch', matchMedia('(pointer: coarse)').matches);
    this.render();
  }

  private randomSeed(): number {
    return Math.floor(Math.random() * 999_999) + 1;
  }

  // ------------------------------------------------------------ settings and sound

  private applySettings(): void {
    this.sound.volume = this.settings.volume;
    this.music?.setVolume(this.settings.music);
    this.store.set('settings', this.settings);
  }

  private sfx(name: SfxName): void {
    const sm = this.sound;
    if (!(sm instanceof Phaser.Sound.WebAudioSoundManager) || sm.mute) return;
    playSfx(sm.context, sm.masterVolumeNode, name);
    this.sfxPlayed++;
    this.lastSfx = name;
  }

  // ------------------------------------------------------------ input

  private onKey(e: KeyboardEvent): void {
    if (e.repeat) return;
    this.device = 'keyboard';
    const inInput = e.target instanceof HTMLInputElement;
    const k = e.code;
    if (k === 'KeyM' && !inInput) {
      this.sound.mute = !this.sound.mute;
      return;
    }
    const r = this.run;
    const inBattle = this.screen === 'none' && r?.phase === 'battle';
    if (inBattle) {
      const b = r.battle!;
      const digit = /^Digit(\d)$/.exec(k)?.[1];
      if (digit) {
        const i = digit === '0' ? 9 : Number(digit) - 1;
        const c = b.hand[i];
        if (c) this.onUi(this.selected === c.uid ? { k: 'confirm' } : { k: 'select', uid: c.uid });
        e.preventDefault();
        return;
      }
      if (k === 'Tab' || k === 'ArrowLeft' || k === 'ArrowRight') {
        this.onUi({ k: 'cycle-target', d: k === 'ArrowLeft' || (k === 'Tab' && e.shiftKey) ? -1 : 1 });
        e.preventDefault();
        return;
      }
      if (k === 'Enter' || k === 'Space') {
        if (this.selected != null) this.onUi({ k: 'confirm' });
        e.preventDefault();
        return;
      }
      if (k === 'KeyE') return this.onUi({ k: 'game', action: { t: 'end' } });
      if (k === 'KeyD' || k === 'KeyS' || k === 'KeyX') return this.onUi({ k: 'piles', pile: k === 'KeyD' ? 'draw' : k === 'KeyS' ? 'discard' : 'exhaust' });
      if (k === 'Escape' && this.selected != null) return this.onUi({ k: 'select', uid: null });
    }
    if (k === 'KeyP' || (k === 'Escape' && !inInput)) {
      e.preventDefault();
      if (this.screen === 'pause') return this.onUi({ k: 'resume' });
      if (this.screen === 'settings' || this.screen === 'piles') return this.onUi({ k: 'back' });
      if (this.screen === 'none' && r && k === 'KeyP') return this.onUi({ k: 'pause' });
      if (this.screen === 'none' && r && k === 'Escape') return this.onUi({ k: 'pause' });
      return;
    }
    if (!inBattle && !inInput && (k === 'ArrowUp' || k === 'ArrowLeft' || k === 'ArrowDown' || k === 'ArrowRight')) {
      this.ui.moveFocus(k === 'ArrowUp' || k === 'ArrowLeft' ? -1 : 1);
      e.preventDefault();
    }
  }

  private onUi(a: UiAction): void {
    this.note = '';
    switch (a.k) {
      case 'start':
        return this.startRun(this.parseSeed(this.ui.seed()));
      case 'again':
        return this.startRun(this.seed);
      case 'reroll':
        this.ui.setSeed(String(this.randomSeed()));
        break;
      case 'settings':
        this.backTo = this.screen;
        this.screen = 'settings';
        break;
      case 'back':
        this.screen = this.screen === 'settings' ? this.backTo : 'none';
        if (this.screen === 'settings') this.screen = 'none';
        break;
      case 'pause':
        if (this.run && this.screen === 'none') this.screen = 'pause';
        break;
      case 'resume':
        this.screen = 'none';
        break;
      case 'abandon':
        if (this.run) this.endRun(true);
        return;
      case 'title':
        this.screen = 'title';
        this.run = null;
        this.clearFoes();
        break;
      case 'copy-seed':
        void navigator.clipboard?.writeText(String(this.seed)).catch(() => {});
        this.note = 'Seed copied.';
        break;
      case 'set':
        this.settings = a.settings;
        this.applySettings();
        break;
      case 'mute':
        this.sound.mute = !this.sound.mute;
        break;
      case 'piles':
        if (!this.run) return;
        this.pile = this.run.battle ? a.pile : 'deck';
        if (this.screen !== 'piles') this.backTo = this.screen;
        this.screen = 'piles';
        break;
      case 'select':
        this.select(a.uid);
        break;
      case 'target':
        this.pickTarget(a.uid);
        break;
      case 'cycle-target':
        this.cycleTarget(a.d);
        break;
      case 'confirm':
        this.confirm();
        break;
      case 'game':
        this.doGame(a.action);
        return;
    }
    if (a.k !== 'set') this.sfx('ui');
    this.render();
  }

  private parseSeed(text: string): number {
    if (/^\d+$/.test(text)) return Number(text) >>> 0 || 1;
    return parseInt(fnv1a(text || 'tide'), 16) % 999_999;
  }

  private startRun(seed: number): void {
    this.seed = seed;
    this.ui.setSeed(String(seed));
    this.run = createRunFor(seed, !this.records.tutorialDone);
    this.lastSummary = null;
    this.selected = null;
    this.target = null;
    this.screen = 'none';
    this.endTimer?.remove();
    this.endTimer = null;
    this.clearFoes();
    this.music?.setAct(seed, 0);
    this.sfx('sail');
    this.render();
  }

  private select(uid: number | null): void {
    const b = this.run?.battle;
    if (!b || uid === null) {
      this.selected = null;
      return;
    }
    const c = b.hand.find((x) => x.uid === uid);
    if (!c) return;
    const def = cardDef(content, c.id);
    const cost = (c.plus ? def.plus : def).cost;
    if (cost > b.energy) {
      this.note = `${cardName(def, c.plus)} costs ${cost}; you have ${b.energy} energy left.`;
      this.sfx('nope');
      this.selected = null;
      return;
    }
    this.selected = uid;
    if (def.target === 'foe' && !b.foes.some((f) => f.uid === this.target)) this.target = b.foes[0]?.uid ?? null;
  }

  private pickTarget(uid: number): void {
    const b = this.run?.battle;
    if (!b) return;
    this.target = uid;
    const c = b.hand.find((x) => x.uid === this.selected);
    if (c && cardDef(content, c.id).target === 'foe') this.doGame({ t: 'play', uid: c.uid, target: uid });
    else if (c) this.confirm();
    else {
      const f = b.foes.find((x) => x.uid === uid);
      if (f) {
        const it = intentOf(content, this.run!, f);
        this.note = `${f.name} intends ${it.move}. Pick a card first.`;
      }
    }
  }

  private cycleTarget(d: number): void {
    const b = this.run?.battle;
    if (!b || !b.foes.length) return;
    const i = b.foes.findIndex((f) => f.uid === this.target);
    this.target = b.foes[(i + d + b.foes.length) % b.foes.length]!.uid;
  }

  private confirm(): void {
    const b = this.run?.battle;
    const c = b?.hand.find((x) => x.uid === this.selected);
    if (!b || !c) return;
    const def = cardDef(content, c.id);
    if (def.target === 'foe') {
      if (!b.foes.some((f) => f.uid === this.target)) this.target = b.foes[0]?.uid ?? null;
      if (this.target === null) return;
      this.doGame({ t: 'play', uid: c.uid, target: this.target });
    } else this.doGame({ t: 'play', uid: c.uid });
  }

  // ------------------------------------------------------------ the game

  private doGame(a: Action): void {
    const r = this.run;
    if (!r || this.screen !== 'none') return;
    const before = r.act;
    const ev = act(content, r, a);
    const err = ev.find((e) => e.type === 'error');
    if (err && err.type === 'error') {
      this.note = err.reason[0]!.toUpperCase() + err.reason.slice(1) + '.';
      this.sfx('nope');
      this.render();
      return;
    }
    this.actions++;
    if (a.t === 'play' || a.t === 'end') this.selected = null;
    if (this.target !== null && !r.battle?.foes.some((f) => f.uid === this.target)) this.target = null;
    this.react(ev);
    if (r.act !== before) this.music?.setAct(this.seed, r.act);
    if ((r.phase === 'won' || r.phase === 'lost') && !this.endTimer)
      this.endTimer = this.time.delayedCall(r.phase === 'won' ? 1200 : 1000, () => this.endRun(false));
    this.render();
  }

  private endRun(abandoned: boolean): void {
    if (!this.run || this.lastSummary) return;
    let s = summary(content, this.run);
    if (abandoned) s = { ...s, result: 'lost', deathBy: 'giving up the voyage' };
    this.lastSummary = s;
    this.records = recordRun(this.records, s);
    this.store.set('records', this.records);
    this.screen = 'summary';
    this.selected = null;
    this.render();
  }

  // ------------------------------------------------------------ drawing

  private react(ev: RunEvent[]): void {
    const played = new Set<SfxName>();
    const sfx = (n: SfxName) => {
      if (played.has(n)) return;
      played.add(n);
      this.sfx(n);
    };
    const rm = this.settings.reducedMotion;
    let delay = 0;
    for (const e of ev) {
      switch (e.type) {
        case 'battle':
          this.spawnFoes();
          sfx(this.run?.battle?.kind === 'boss' ? 'boss' : 'sail');
          break;
        case 'play':
          sfx('card');
          break;
        case 'foeMove':
          delay += rm ? 0 : 160;
          break;
        case 'hit': {
          const at = this.where(e.target);
          if (!at) break;
          sfx(e.target === 'player' ? (e.amount > 0 ? 'hurt' : 'block') : 'hit');
          this.float(at.x, at.y, e.amount > 0 ? `-${e.amount}` : 'blocked', e.amount > 0 ? '#ff6b5e' : '#9ad1ff', delay);
          this.flash(e.target, delay);
          if (e.target === 'player' && e.amount > 0 && !rm) this.cameras.main.shake(120, 0.004);
          break;
        }
        case 'block': {
          const at = this.where(e.target);
          if (at) this.float(at.x, at.y - 18, `+${e.n} block`, '#9ad1ff', delay);
          sfx('block');
          break;
        }
        case 'status': {
          const at = this.where(e.target);
          const info = STATUS_INFO[e.status];
          if (at) this.float(at.x, at.y - 36, `${info.name} ${e.n}`, DEBUFFS.includes(e.status) ? '#e6a6ff' : '#ffe08a', delay);
          sfx(DEBUFFS.includes(e.status) ? 'debuff' : 'buff');
          break;
        }
        case 'brine': {
          const at = this.where(e.target);
          if (at) this.float(at.x, at.y, `-${e.amount} brine`, '#8df0b0', delay);
          sfx('brine');
          break;
        }
        case 'heal':
          this.float(PLAYER.x, PLAYER.feet - 150, `+${e.n} HP`, '#8df0b0', delay);
          sfx('rest');
          break;
        case 'shuffle':
          sfx('shuffle');
          break;
        case 'foeDies':
          this.killFoe(e.uid, delay);
          sfx('foeDies');
          break;
        case 'battleWon':
          sfx('battleWon');
          break;
        case 'gold':
          if (e.n > 0) sfx('gold');
          break;
        case 'card':
        case 'charm':
        case 'removed':
        case 'refitted':
          sfx('buy');
          break;
        case 'node':
          sfx(e.kind === 'boss' ? 'boss' : 'sail');
          break;
        case 'won':
          sfx('won');
          break;
        case 'lost':
          sfx('lost');
          break;
        default:
          break;
      }
    }
  }

  private where(who: number | 'player'): { x: number; y: number } | null {
    if (who === 'player') return { x: PLAYER.x, y: PLAYER.feet - 120 };
    const s = this.foes.get(who);
    return s ? { x: s.x, y: s.y - s.displayHeight * 0.7 } : null;
  }

  private float(x: number, y: number, text: string, color: string, delay: number): void {
    const t = this.add
      .text(x, y, text, { fontFamily: 'system-ui, sans-serif', fontSize: '22px', fontStyle: 'bold', color, stroke: '#0b1420', strokeThickness: 5 })
      .setOrigin(0.5)
      .setDepth(20)
      .setAlpha(0);
    this.tweens.add({ targets: t, alpha: 1, duration: 60, delay });
    this.tweens.add({ targets: t, y: y - (this.settings.reducedMotion ? 0 : 36), alpha: 0, duration: 650, delay: delay + 450, onComplete: () => t.destroy() });
  }

  private flash(who: number | 'player', delay: number): void {
    const s = who === 'player' ? this.player : this.foes.get(who);
    if (!s || this.settings.reducedMotion) return;
    this.time.delayedCall(delay, () => {
      s.setTint(0xffffff).setTintMode(Phaser.TintModes.FILL);
      this.time.delayedCall(90, () => s.clearTint());
    });
  }

  private spawnFoes(): void {
    this.clearFoes();
    const b = this.run?.battle;
    if (!b) return;
    const slots = foeSlots(b.encounter.length, b.kind);
    for (const f of b.foes) {
      const s = slots[f.slot]!;
      const img = this.add.image(s.x, s.feet, foeKey(f.id)).setOrigin(0.5, 1);
      img.setDisplaySize(s.size, s.size);
      if (!this.settings.reducedMotion) {
        img.setAlpha(0).setY(s.feet + 20);
        this.tweens.add({ targets: img, alpha: 1, y: s.feet, duration: 380, ease: 'Sine.Out' });
      }
      this.foes.set(f.uid, img);
    }
  }

  private killFoe(uid: number, delay: number): void {
    const s = this.foes.get(uid);
    if (!s) return;
    this.foes.delete(uid);
    this.tweens.add({ targets: s, alpha: 0, y: s.y + (this.settings.reducedMotion ? 0 : 30), duration: 420, delay, onComplete: () => s.destroy() });
  }

  private clearFoes(): void {
    for (const s of this.foes.values()) s.destroy();
    this.foes.clear();
  }

  override update(time: number): void {
    const r = this.run;
    const palette = r ? content.acts[r.act]!.palette : 0;
    if (palette !== this.paletteShown) {
      paintBackdrop(this, `sea-${palette}`, palette, VIEW.w, VIEW.h);
      this.backdrop.setTexture(`sea-${palette}`);
      this.paletteShown = palette;
    }
    if (!r?.battle && this.foes.size) this.clearFoes();
    const rm = this.settings.reducedMotion;
    const t = rm ? 0 : time / 1000;
    this.player.setY(PLAYER.feet + Math.sin(t * 1.6) * 3);
    for (const [uid, s] of this.foes) {
      const f = r?.battle?.foes.find((x) => x.uid === uid);
      if (!f || this.tweens.isTweening(s)) continue;
      const slot = foeSlots(r!.battle!.encounter.length, r!.battle!.kind)[f.slot]!;
      s.setY(slot.feet + Math.sin(t * 2 + f.slot) * 4);
    }
    const p = PALETTES[palette] ?? PALETTES[0];
    const g = this.waves.clear();
    g.lineStyle(3, Phaser.Display.Color.HexStringToColor(p.foam).color, 0.5);
    for (let row = 0; row < 3; row++) {
      const y = 300 + row * 30;
      g.beginPath();
      for (let x = -20; x <= VIEW.w + 20; x += 20) {
        const yy = y + Math.sin(x / 50 + t * (1 + row * 0.3) + row) * 4;
        if (x === -20) g.moveTo(x, yy);
        else g.lineTo(x, yy);
      }
      g.strokePath();
    }
    if (this.music && !this.sound.mute && r && r.phase !== 'lost' && this.screen !== 'title') this.music.pump();
  }

  // ------------------------------------------------------------ view and observation

  private prompt(): string {
    if (this.note) return this.note;
    const r = this.run;
    const b = r?.battle;
    if (!r || !b) return '';
    const tap = this.device === 'touch' ? 'Tap' : 'Click';
    const sel = b.hand.find((c) => c.uid === this.selected);
    if (r.tutorial === 'attack' && !sel)
      return this.device === 'keyboard' ? 'Press a card\u2019s number (1\u20135) to pick it, then Enter to hit the marked foe.' : `${tap} an attack card, like Oar Strike, then ${tap.toLowerCase()} a foe to hit it.`;
    if (r.tutorial === 'block' && !sel) {
      const n = incoming(content, r);
      return `The foes will hit you for ${n} next. Play a defence card like Brace: Block soaks up damage this turn.`;
    }
    if (r.tutorial === 'end' && !sel)
      return this.device === 'keyboard' ? 'Spent your energy? Press E to end the turn: foes act, then you draw a new hand.' : `Spent your energy? ${tap} End turn: foes act, then you draw a new hand.`;
    if (sel) {
      const def = cardDef(content, sel.id);
      const how =
        def.target === 'foe'
          ? this.device === 'keyboard'
            ? 'Tab to change target, Enter to play.'
            : `${tap} a foe.`
          : this.device === 'keyboard'
            ? 'Enter to play.'
            : `${tap} it again to play.`;
      return `${cardName(def, sel.plus)}: ${cardText(content, def, sel.plus)} ${how}`;
    }
    return 'Pick a card. Each foe shows above its head what it will do next.';
  }

  private render(): void {
    this.ui.render({
      screen: this.screen,
      run: this.run,
      selected: this.selected,
      target: this.target,
      prompt: this.prompt(),
      records: this.records,
      settings: this.settings,
      persistent: this.store.persistent,
      pile: this.pile,
      summary: this.lastSummary,
      device: this.device,
    });
  }

  observe(): Observation {
    const r = this.run;
    const sm = this.sound;
    return {
      ready: true,
      screen: this.screen,
      seed: this.seed,
      run: r,
      actions: this.actions,
      intents: r?.battle ? r.battle.foes.map((f) => ({ uid: f.uid, ...intentOf(content, r, f) })) : [],
      incoming: r ? incoming(content, r) : 0,
      selected: this.selected,
      target: this.target,
      prompt: this.prompt(),
      summary: this.lastSummary,
      records: this.records,
      settings: this.settings,
      storagePersistent: this.store.persistent,
      device: this.device,
      muted: this.sound.mute,
      renderer: this.game.renderer.type === Phaser.WEBGL ? 'webgl' : 'canvas',
      fingerprint: content.fingerprint,
      audio: { context: sm instanceof Phaser.Sound.WebAudioSoundManager ? sm.context.state : 'none', sfxPlayed: this.sfxPlayed, lastSfx: this.lastSfx },
    };
  }
}

function createRunFor(seed: number, tutorial: boolean): Run {
  return createRun(content, { seed, tutorial });
}
