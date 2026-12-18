import Phaser from 'phaser';
import { SFX_NAMES, measureSfx, type SfxName, type SfxStats } from './game/audio.ts';
import { PlayScene, VIEW, currentScene } from './game/PlayScene.ts';
import { startPwa } from './pwa.ts';
import './style.css';

new Phaser.Game({
  type: Phaser.AUTO,
  title: 'Crumbworks',
  parent: 'game',
  backgroundColor: '#2b160c',
  scale: {
    mode: Phaser.Scale.FIT,
    autoCenter: Phaser.Scale.CENTER_BOTH,
    width: VIEW.w,
    height: VIEW.h,
  },
  // Controls are DOM buttons (src/game/ui.ts) and a window key listener; Phaser input is not used.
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
// There are deliberately no setters, cheats or ways to step the game from here.
Object.defineProperty(window, '__GAME_STATE__', {
  enumerable: true,
  get() {
    const scene = currentScene();
    return deepFreeze(scene ? JSON.parse(JSON.stringify(scene.observe())) : { ready: false });
  },
});
// Offline render of a sound effect, for silence/clipping checks. Does not touch the game.
Object.defineProperty(window, '__GAME_AUDIO__', {
  enumerable: true,
  value: Object.freeze({
    names: SFX_NAMES,
    measure: (name: SfxName): Promise<SfxStats> => measureSfx(name),
  }),
});

// Installable build: service worker and update prompt where the browser allows them (src/pwa.ts).
startPwa();
