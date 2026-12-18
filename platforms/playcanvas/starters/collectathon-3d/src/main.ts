import * as pc from 'playcanvas';
import island from '../levels/island.json?island';
import { SFX_NAMES, measureSfx, type SfxName, type SfxStats } from './game/audio.ts';
import { Game, type Quality } from './game/view.ts';
import './style.css';

function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object') {
    for (const k of Object.keys(v)) deepFreeze((v as Record<string, unknown>)[k]);
    Object.freeze(v);
  }
  return v;
}

let game: Game | null = null;

// Read-only observation for tests and tooling: a frozen copy of the game state on every read.
// There are deliberately no setters, cheats or ways to step the game from here.
Object.defineProperty(window, '__GAME_STATE__', {
  enumerable: true,
  get() {
    return deepFreeze(game ? JSON.parse(JSON.stringify(game.observe())) : { ready: false });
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

/** Name of the WebGL2 renderer, from a throwaway context (before the real one picks antialiasing). */
function rendererName(): string {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return '';
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  const name = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return name;
}

/**
 * Graphics tier. `high`: shadows, MSAA, up to 2x pixel ratio. `low`: none of those, for software
 * renderers (SwiftShader, llvmpipe), where `high` runs at a few frames per second.
 * `?quality=high|low` overrides the automatic choice.
 */
function pickQuality(): Quality {
  const q = new URLSearchParams(location.search).get('quality');
  if (q === 'high' || q === 'low') return q;
  return /swiftshader|llvmpipe|softpipe|software/i.test(rendererName()) ? 'low' : 'high';
}

async function boot(): Promise<void> {
  const canvas = document.getElementById('game') as HTMLCanvasElement;
  const quality = pickQuality();
  const device = await pc.createGraphicsDevice(canvas, { deviceTypes: [pc.DEVICETYPE_WEBGL2], antialias: quality === 'high' });
  device.maxPixelRatio = quality === 'high' ? Math.min(window.devicePixelRatio, 2) : 1;
  const opts = new pc.AppOptions();
  opts.graphicsDevice = device;
  opts.componentSystems = [pc.RenderComponentSystem, pc.CameraComponentSystem, pc.LightComponentSystem];
  opts.resourceHandlers = [pc.ContainerHandler, pc.TextureHandler];
  const app = new pc.AppBase(canvas);
  app.init(opts);
  app.setCanvasFillMode(pc.FILLMODE_FILL_WINDOW);
  app.setCanvasResolution(pc.RESOLUTION_AUTO);
  window.addEventListener('resize', () => app.resizeCanvas());
  const g = new Game(app, island, canvas, quality);
  await g.init();
  app.start();
  game = g;
}

boot().catch((err: unknown) => {
  const el = document.getElementById('fatal');
  if (el) {
    el.hidden = false;
    el.textContent = `This game needs WebGL2. ${err instanceof Error ? err.message : String(err)}`;
  }
  console.error(err);
});
