// The running game: PlayCanvas app, fixed-step loop, camera, HUD and sound. It renders the sim
// and feeds it input; it never changes game state on its own.

import * as pc from 'playcanvas';
import type { Island } from '../logic/island.ts';
import { clockSeconds, createState, forward, step, type GameEvent, type State } from '../logic/sim.ts';
import { TICK_HZ } from '../logic/tuning.ts';
import { Sound, type SfxName } from './audio.ts';
import { InputMixer, setupTouchVisibility } from './input.ts';
import { SKY, blobShadow, buildWorld, loadGlb, type WorldRefs } from './world.ts';

const TICK_MS = 1000 / TICK_HZ;
/** Most ticks simulated per rendered frame; slower renderers then run the game in slow motion. */
const MAX_CATCH_UP = 8;
/** Chase camera; portrait screens get a higher, steeper view so the island fills the tall frame. */
const CAM = { dist: 6.8, height: 3.4, look: 2.2, lookY: 0.8, stiffness: 4.5 };
const CAM_PORTRAIT = { dist: 7.4, height: 6.2, look: 2.6, lookY: -0.6, stiffness: 4.5 };

export interface ModelReport {
  loaded: boolean;
  /** Model bounds in the rover's own frame (metres): size and lowest point (0 = on the ground). */
  size: number[];
  minY: number;
  /** Distance (m) from the rendered model's origin to the sim's rover position this frame. */
  placementError: number;
  /** Model up axis . world up (1 = upright on the flat island). */
  upright: number;
  /** dot(headlights - rover, sim forward) on the ground plane: +1 = the model faces where it drives. */
  facing: number;
  materials: { name: string; diffuse: number[]; emissive: number[] }[];
  /** Rover centre on screen in CSS pixels, and whether it is inside the canvas. */
  screen: { x: number; y: number; visible: boolean };
}

export type Quality = 'high' | 'low';

const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

export class Game {
  readonly app: pc.AppBase;
  readonly state: State;
  readonly input: InputMixer;
  readonly sound = new Sound();
  private world!: WorldRefs;
  private rover = new pc.Entity('RoverRoot');
  private model: pc.Entity | null = null;
  private wheels: pc.GraphNode[] = [];
  private lamps: pc.GraphNode[] = [];
  private sprockets: pc.Entity[] = [];
  private camera = new pc.Entity('Camera');
  private camPos = new pc.Vec3();
  private camLook = new pc.Vec3();
  private acc = 0;
  private last = 0;
  private frames = 0;
  private fps = 0;
  private fpsT = 0;
  private fpsN = 0;
  private wheelSpin = 0;
  private dt = 1 / 60;
  private flash = 0;
  private toastUntil = 0;
  touch = false;
  modelInfo: ModelReport = { loaded: false, size: [], minY: 0, placementError: 0, upright: 0, facing: 0, materials: [], screen: { x: 0, y: 0, visible: false } };
  rendererName = '';

  private readonly island: Island;
  readonly quality: Quality;

  constructor(app: pc.AppBase, island: Island, canvas: HTMLCanvasElement, quality: Quality) {
    this.app = app;
    this.island = island;
    this.quality = quality;
    this.state = createState(island);
    this.input = new InputMixer(canvas);
    this.input.onGesture = () => this.sound.unlock();
    this.input.onMute = () => this.sound.toggleMute();
    setupTouchVisibility((v) => {
      this.touch = v;
      this.hud();
    });
  }

  async init(): Promise<void> {
    const app = this.app;
    app.scene.ambientLight = new pc.Color(0.42, 0.46, 0.55);
    // One directional light: the clustered (many-lights) path costs ~4x per pixel in software GL for nothing.
    app.scene.clusteredLightingEnabled = false;
    app.scene.fog.type = pc.FOG_LINEAR;
    app.scene.fog.color = SKY;
    app.scene.fog.start = 45;
    app.scene.fog.end = 140;
    this.world = buildWorld(app, this.island);

    const sun = new pc.Entity('Sun');
    sun.addComponent('light', {
      type: 'directional',
      color: new pc.Color(1, 0.96, 0.88),
      intensity: 1.15,
      castShadows: this.quality === 'high',
      shadowDistance: 45,
      shadowResolution: 2048,
      normalOffsetBias: 0.05,
      shadowBias: 0.2,
    });
    sun.setLocalEulerAngles(50, 35, 0);
    app.root.addChild(sun);

    this.camera.addComponent('camera', { clearColor: SKY, nearClip: 0.1, farClip: 300, fov: 55 });
    app.root.addChild(this.camera);

    const [roverAsset, sprocketAsset] = await Promise.all([
      loadGlb(app, 'rover', 'generated/rover.glb'),
      loadGlb(app, 'sprocket', 'generated/sprocket.glb'),
    ]);
    const model = (roverAsset.resource as pc.ContainerResource).instantiateRenderEntity({ castShadows: true, receiveShadows: true });
    this.model = model;
    this.rover.addChild(model);
    if (this.quality === 'low') this.rover.addChild(blobShadow(1.9, 2.1));
    app.root.addChild(this.rover);
    this.wheels = ['WheelFL', 'WheelFR', 'WheelRL', 'WheelRR'].map((n) => model.findByName(n)).filter((n): n is pc.GraphNode => !!n);
    this.lamps = ['HeadlightL', 'HeadlightR'].map((n) => model.findByName(n)).filter((n): n is pc.GraphNode => !!n);
    this.measureModel();
    this.sprockets = this.world.sprocketSpots.map((spot) => {
      const e = (sprocketAsset.resource as pc.ContainerResource).instantiateRenderEntity({ castShadows: true });
      spot.addChild(e);
      return e;
    });

    const gl = (app.graphicsDevice as pc.WebglGraphicsDevice).gl as WebGL2RenderingContext | undefined;
    if (gl) {
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      this.rendererName = `${app.graphicsDevice.deviceType}: ${dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : 'webgl'}`;
    } else this.rendererName = app.graphicsDevice.deviceType;

    this.place(true);
    this.last = performance.now();
    app.on('update', () => this.frame());
    window.addEventListener('resize', () => this.fitCamera());
    this.fitCamera();
    this.hud();
  }

  /** Bounds of the model in the rover's frame, measured once at heading 0 at the origin. */
  private measureModel(): void {
    if (!this.model) return;
    this.rover.setLocalPosition(0, 0, 0);
    this.rover.setLocalEulerAngles(0, 0, 0);
    const box = this.worldBox();
    const mats = new Map<string, pc.StandardMaterial>();
    for (const r of this.model.findComponents('render') as pc.RenderComponent[])
      for (const mi of r.meshInstances) if (mi.material) mats.set(mi.material.name, mi.material as pc.StandardMaterial);
    const c = (col: pc.Color) => [col.r, col.g, col.b].map((v) => Math.round(v * 1000) / 1000);
    this.modelInfo = {
      ...this.modelInfo,
      loaded: true,
      size: box ? [box.halfExtents.x * 2, box.halfExtents.y * 2, box.halfExtents.z * 2].map((v) => Math.round(v * 1000) / 1000) : [],
      minY: box ? Math.round(box.getMin().y * 1000) / 1000 : NaN,
      materials: [...mats.values()].map((m) => ({ name: m.name, diffuse: c(m.diffuse), emissive: c(m.emissive) })).sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  private worldBox(): pc.BoundingBox | null {
    if (!this.model) return null;
    let box: pc.BoundingBox | null = null;
    for (const r of this.model.findComponents('render') as pc.RenderComponent[])
      for (const mi of r.meshInstances) {
        if (!box) box = new pc.BoundingBox(mi.aabb.center.clone(), mi.aabb.halfExtents.clone());
        else box.add(mi.aabb);
      }
    return box;
  }

  private fitCamera(): void {
    const cam = this.camera.camera!;
    const portrait = window.innerHeight > window.innerWidth;
    // Keep a wide enough horizontal view on portrait phones.
    cam.horizontalFov = portrait;
    cam.fov = portrait ? 62 : 55;
  }

  private frame(): void {
    const now = performance.now();
    this.dt = Math.min(0.1, Math.max(0.001, (now - this.last) / 1000));
    this.acc += now - this.last;
    this.last = now;
    let n = 0;
    while (this.acc >= TICK_MS && n < MAX_CATCH_UP) {
      this.acc -= TICK_MS;
      n++;
      step(this.state, this.island, this.input.sample());
      for (const e of this.state.events) this.onEvent(e);
    }
    if (n === MAX_CATCH_UP) this.acc = 0;
    this.frames++;
    this.fpsN++;
    if (now - this.fpsT > 1000) {
      this.fps = Math.round((this.fpsN * 1000) / (now - this.fpsT));
      this.fpsT = now;
      this.fpsN = 0;
    }
    this.place(false);
    this.hud();
  }

  private onEvent(e: GameEvent): void {
    const sfx: Partial<Record<GameEvent, SfxName>> = {
      start: 'start', restart: 'start', collect: 'collect', bump: 'bump', fall: 'fall', splash: 'splash',
      zap: 'zap', respawn: 'respawn', finish: 'finish', pause: 'pause', resume: 'pause',
    };
    const name = sfx[e];
    if (name) this.sound.play(name);
    if (e === 'zap') this.flash = 1;
    if (e === 'fall') this.toast('Splash! Back to the dock');
    if (e === 'zap') this.toast('Zapped! Back to the dock');
    if (e === 'collect' && this.state.got < this.state.total) this.toast(`Sprocket ${this.state.got} of ${this.state.total}`);
    if (e === 'finish') document.getElementById('toast')?.classList.remove('show');
  }

  private toast(text: string): void {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = text;
    el.classList.add('show');
    this.toastUntil = performance.now() + 1400;
  }

  /** Move entities to match the sim; camera follow. Visual only. */
  private place(snap: boolean): void {
    const s = this.state;
    const r = s.rover;
    const t = performance.now() / 1000;
    const dt = this.dt;
    let shakeX = 0;
    if (r.status === 'zapped') shakeX = Math.sin(t * 70) * 0.06;
    this.rover.setLocalPosition(r.x + shakeX, r.y, r.z);
    // Falling: tip the nose down as it drops.
    const pitch = r.status === 'falling' ? Math.min(40, r.statusTicks * 1.5) : 0;
    this.rover.setLocalEulerAngles(pitch, (r.heading * 180) / Math.PI, 0);
    this.wheelSpin += (r.speed * dt) / 0.3;
    for (const w of this.wheels) w.setLocalEulerAngles((this.wheelSpin * 180) / Math.PI, 0, 0);
    // Sprockets spin and bob; collected ones shrink away.
    this.sprockets.forEach((e, i) => {
      const got = s.collected[i];
      const sc = got ? Math.max(0, e.getLocalScale().x - dt * 4) : 1;
      e.setLocalScale(sc, sc, sc);
      e.enabled = sc > 0.01;
      e.setLocalPosition(0, Math.sin(t * 2.2 + i) * 0.15 + (got ? (1 - sc) * 1.5 : 0), 0);
      e.setLocalEulerAngles(0, t * 90 + i * 40, 0);
    });
    this.world.arms.forEach((arm, i) => {
      const zp = this.island.zappers[i]!;
      const a = s.mode === 'title' ? zp.phase + (zp.speed * s.tick) / TICK_HZ : zp.phase + (zp.speed * s.runTicks) / TICK_HZ;
      arm.setLocalEulerAngles(0, (a * 180) / Math.PI, 0);
    });
    this.sound.engine(r.speed, s.mode === 'playing' && r.status === 'drive');

    // Camera: behind and above the rover on the title/finish screens it orbits slowly.
    const [fx, fz] = forward(r.heading);
    const want = new pc.Vec3();
    const look = new pc.Vec3();
    const portrait = window.innerHeight > window.innerWidth;
    const cam = portrait ? CAM_PORTRAIT : CAM;
    if (s.mode === 'title' || s.mode === 'finished') {
      const a = t * 0.35;
      want.set(r.x + Math.sin(a) * 6.5, portrait ? 4.6 : 2.6, r.z + Math.cos(a) * 6.5);
      look.set(r.x, portrait ? -0.4 : 0.7, r.z);
    } else if (r.status === 'falling') {
      want.copy(this.camPos);
      look.set(r.x, Math.max(r.y, -1), r.z);
    } else {
      want.set(r.x - fx * cam.dist, cam.height, r.z - fz * cam.dist);
      look.set(r.x + fx * cam.look, cam.lookY, r.z + fz * cam.look);
    }
    const k = snap ? 1 : 1 - Math.exp(-dt * cam.stiffness);
    this.camPos.lerp(this.camPos, want, k);
    this.camLook.lerp(this.camLook, look, snap ? 1 : 1 - Math.exp(-dt * 8));
    this.camera.setPosition(this.camPos);
    this.camera.lookAt(this.camLook);

    if (this.model && this.frames % 3 === 0) this.report();
    if (this.toastUntil && performance.now() > this.toastUntil) {
      document.getElementById('toast')?.classList.remove('show');
      this.toastUntil = 0;
    }
    this.flash = Math.max(0, this.flash - dt * 2.5);
    document.body.style.setProperty('--flash', this.flash.toFixed(3));
  }

  /** Read-only measurements of the rendered rover for the tests (orientation, ground contact, screen). */
  private report(): void {
    const r = this.state.rover;
    let facing = 0;
    if (this.lamps.length) {
      const p = new pc.Vec3();
      for (const l of this.lamps) p.add(l.getPosition());
      p.mulScalar(1 / this.lamps.length);
      const dx = p.x - this.rover.getPosition().x;
      const dz = p.z - this.rover.getPosition().z;
      const d = Math.hypot(dx, dz) || 1;
      const [fx, fz] = forward(r.heading);
      facing = Math.round(((dx * fx + dz * fz) / d) * 1000) / 1000;
    }
    const canvas = this.app.graphicsDevice.canvas as HTMLCanvasElement;
    const cw = canvas.clientWidth;
    const ch = canvas.clientHeight;
    const sp = this.camera.camera!.worldToScreen(new pc.Vec3(r.x, r.y + 0.5, r.z), new pc.Vec3(), cw, ch);
    this.modelInfo = {
      ...this.modelInfo,
      placementError: Math.round(this.model!.getPosition().distance(new pc.Vec3(r.x, r.y, r.z)) * 1000) / 1000,
      upright: Math.round(this.model!.up.dot(pc.Vec3.UP) * 1000) / 1000,
      facing,
      screen: { x: Math.round(sp.x), y: Math.round(sp.y), visible: sp.z > 0 && sp.x >= 0 && sp.y >= 0 && sp.x <= cw && sp.y <= ch },
    };
  }

  private hud(): void {
    const s = this.state;
    const set = (id: string, text: string) => {
      const el = document.getElementById(id);
      if (el && el.textContent !== text) el.textContent = text;
    };
    set('count', `${s.got}/${s.total}`);
    set('clock', fmt(clockSeconds(s)));
    document.body.dataset.mode = s.mode;
    const hint = this.touch ? 'Tap to start' : 'Press Enter to start';
    set('title-hint', hint);
    set('retry-hint', this.touch ? 'Tap to race again' : 'Enter to race again · R restarts any time');
    set('pause-hint', this.touch ? 'Tap II to resume' : 'P to resume · R to restart');
    set('controls', this.touch ? 'Left thumb: drive stick · II pause · ↻ restart' : 'Arrows / WASD drive · P pause · R restart · M mute');
    if (s.finish) {
      set('final-time', fmt(s.finish.seconds));
      set('rank', s.finish.rank);
      document.getElementById('rank')!.dataset.rank = s.finish.rank;
      set('final-detail', `${s.finish.resets} reset${s.finish.resets === 1 ? '' : 's'} · best ${fmt((s.best ?? s.finish.ticks) / TICK_HZ)}${s.finish.best ? ' · new best!' : ''}`);
    }
  }

  observe(): Record<string, unknown> {
    const s = this.state;
    const canvas = this.app.graphicsDevice.canvas as HTMLCanvasElement;
    return {
      ready: true,
      mode: s.mode,
      tick: s.tick,
      runTicks: s.runTicks,
      seconds: clockSeconds(s),
      attempt: s.attempt,
      rover: s.rover,
      collected: s.collected,
      got: s.got,
      total: s.total,
      resets: s.resets,
      falls: s.falls,
      zaps: s.zaps,
      bumps: s.bumps,
      finish: s.finish,
      best: s.best,
      counts: s.counts,
      island: this.island,
      touchControls: this.touch,
      audio: this.sound.info(),
      view: {
        renderer: this.rendererName,
        quality: this.quality,
        fps: this.fps,
        frames: this.frames,
        canvas: { width: canvas.width, height: canvas.height, cssWidth: canvas.clientWidth, cssHeight: canvas.clientHeight },
        camera: [this.camera.getPosition().x, this.camera.getPosition().y, this.camera.getPosition().z].map((v) => Math.round(v * 100) / 100),
        model: this.modelInfo,
        sprocketsVisible: this.sprockets.filter((e) => e.enabled).length,
      },
    };
  }
}
