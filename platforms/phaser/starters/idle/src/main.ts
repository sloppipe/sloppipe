import Phaser from 'phaser';
import { CONTENT } from './content.ts';
import { readSpeed, wallClock } from './logic/clock.ts';
import { finaleOpen, offeredUpgrades, pendingStars, production, visibleGens } from './logic/rules.ts';
import { Music, SFX_NAMES, measureSfx, playSfx, type SfxName, type SfxStats } from './game/audio.ts';
import { MeadowScene, VIEW } from './game/MeadowScene.ts';
import { Session } from './game/session.ts';
import { createStore } from './game/storage.ts';
import { Ui } from './game/ui.ts';
import { startPwa } from './pwa.ts';
import './style.css';

const store = createStore('lumenfold');
// `?speed=N` is for tests only: it makes the clock run N times faster (src/logic/clock.ts).
const session = new Session(CONTENT, wallClock(readSpeed(location.search)), store);

// ------------------------------------------------------------------ sound
let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let music: Music | null = null;
const audio = { sfxPlayed: 0, last: '' as string, musicOn: false, context: 'none' as string };
let tapNote = 0;

function ensureAudio(): void {
  if (ctx) return;
  try {
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = 0.8;
    master.connect(ctx.destination);
    music = new Music(ctx, master);
    music.enabled = session.settings.music;
  } catch {
    ctx = null;
  }
}
function sfx(name: SfxName, n = 0): void {
  ensureAudio();
  if (!ctx || !master || !session.settings.sound) return;
  if (ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
  playSfx(ctx, master, name, ctx.currentTime + 0.005, n);
  audio.sfxPlayed++;
  audio.last = name;
}
for (const ev of ['pointerdown', 'keydown'] as const)
  window.addEventListener(ev, () => {
    ensureAudio();
    if (ctx?.state === 'suspended') void ctx.resume().catch(() => undefined);
  });

session.on((events, source) => {
  for (const e of events) {
    if (e.e === 'tap') sfx('tap', tapNote++);
    else if (e.e === 'bought') sfx('buy');
    else if (e.e === 'upgrade') sfx('upgrade');
    else if (e.e === 'goal') sfx('goal');
    else if (e.e === 'release') sfx('release');
    else if (e.e === 'perk') sfx('perk');
    else if (e.e === 'finale') sfx('finale');
  }
  if (source !== 'player' && session.dialog === 'away' && session.awayReport) sfx('away');
});

const ui = new Ui(session, {
  sfx: (n) => sfx(n),
  settingsChanged: () => {
    if (music) music.enabled = session.settings.music;
  },
});
// Load the save (or start fresh) and credit the time away, now that everything listens.
session.load();

// ------------------------------------------------------------------ stage
const scene = new MeadowScene(session);
new Phaser.Game({
  type: Phaser.AUTO,
  title: 'Lumenfold',
  parent: 'game',
  backgroundColor: '#0b1033',
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH, width: VIEW.w, height: VIEW.h },
  // Input is the DOM layer's (src/game/ui.ts); Phaser only draws.
  input: { keyboard: false, mouse: false, touch: false, gamepad: false },
  // A frame may not take focus by itself (the browser logs a violation); the first click gives it.
  autoFocus: window.self === window.top,
  scene: [scene],
});

// The DOM refreshes ten times a second (and right after every input).
let lastUi = 0;
function loop(t: number): void {
  if (t - lastUi > 100) {
    lastUi = t;
    ui.refresh();
  }
  music?.pump();
  requestAnimationFrame(loop);
}
ui.refresh();
requestAnimationFrame(loop);

// Save when the page is hidden or closed, and right before an update reload.
const saveNow = () => void session.save();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') saveNow();
});
window.addEventListener('pagehide', saveNow);
window.addEventListener('gametime:update', saveNow);

// ------------------------------------------------------------------ observation
function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object') {
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
    Object.freeze(v);
  }
  return v;
}

function observe() {
  const s = session.state;
  const c = session.content;
  const p = production(c, s);
  return {
    ready: true,
    screen: 'play',
    dialog: session.dialog,
    tab: session.tab,
    buy: session.buy,
    game: s,
    rate: p.rate,
    tapValue: p.tap,
    pending: pendingStars(c, s),
    finaleOpen: finaleOpen(c, s),
    offered: offeredUpgrades(c, s).map((u) => u.id),
    visible: visibleGens(c, s).map((g) => g.id),
    goal: c.goals[s.goals]?.id ?? null,
    away: session.awayReport,
    notice: session.notice,
    tutorial: ui.tutorial,
    settings: session.settings,
    storagePersistent: store.persistent,
    clockSpeed: session.clock.speed,
    actions: session.actions,
    saves: session.saves,
    savedAt: session.savedAt,
    firstTap: session.firstTap,
    content: { fingerprint: c.fingerprint, generators: c.generators.length, upgrades: c.upgrades.length, perks: c.perks.length, goals: c.goals.length, tap: c.rules.tap },
    audio: { ...audio, musicOn: !!music && session.settings.music, context: ctx?.state ?? 'none' },
    renderer: scene.rendererName,
  };
}
export type Observation = ReturnType<typeof observe>;

// Read-only observation for tests and tooling: a frozen copy of the game state on every read.
// There are deliberately no setters, cheats or ways to step the game from here.
Object.defineProperty(window, '__GAME_STATE__', {
  enumerable: true,
  get: () => deepFreeze(JSON.parse(JSON.stringify(observe())) as Observation),
});
// Offline render of a sound effect, for silence/clipping checks. Does not touch the game.
Object.defineProperty(window, '__GAME_AUDIO__', {
  enumerable: true,
  value: Object.freeze({ names: SFX_NAMES, measure: (name: SfxName): Promise<SfxStats> => measureSfx(name) }),
});

// Installable build: service worker and update prompt where the browser allows them (src/pwa.ts).
startPwa();
