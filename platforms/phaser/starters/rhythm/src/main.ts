import Phaser from 'phaser';
import { CHARTS } from './charts.ts';
import { SFX_NAMES, measureSfx, measureSong, type SfxName, type SfxStats, type SongStats } from './game/audio.ts';
import { PlayScene, VIEW, currentScene } from './game/PlayScene.ts';
import { startPwa } from './pwa.ts';
import './style.css';

new Phaser.Game({
  type: Phaser.AUTO,
  title: 'Pulse Relay',
  parent: 'game',
  backgroundColor: '#07031a',
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
    width: VIEW.w,
    height: VIEW.h,
  },
  // The game owns its AudioContext (the song clock) and its input listeners (event timestamps).
  audio: { noAudio: true },
  input: { keyboard: false, mouse: false, touch: false, gamepad: false },
  scene: [PlayScene],
  // A frame may not take focus by itself (the browser logs a violation); the first click gives it.
  autoFocus: window.self === window.top,
});

function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object') {
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
    Object.freeze(v);
  }
  return v;
}

// Read-only observation for tests and tooling: a frozen copy of the game state on every read.
// There are deliberately no setters, cheats or ways to move the song clock from here.
Object.defineProperty(window, '__GAME_STATE__', {
  enumerable: true,
  get() {
    const scene = currentScene();
    return deepFreeze(scene ? JSON.parse(JSON.stringify(scene.observe())) : { ready: false });
  },
});
// Offline renders for silence/clipping/stuck-tone checks. Do not touch the game.
Object.defineProperty(window, '__GAME_AUDIO__', {
  enumerable: true,
  value: Object.freeze({
    names: SFX_NAMES,
    measure: (name: SfxName): Promise<SfxStats> => measureSfx(name),
    measureSong: (): Promise<SongStats> => measureSong(CHARTS[0]!),
  }),
});

// Installable build: service worker and update prompt where the browser allows them (src/pwa.ts).
startPwa();
