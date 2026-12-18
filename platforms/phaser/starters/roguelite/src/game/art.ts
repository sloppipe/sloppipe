// Every image is drawn here at boot with the 2D canvas API: no image files. World textures are
// drawn at twice their world size (sprites show at scale 0.5 under a 2x camera) so they stay
// crisp. Rooms are painted once per visit from their tiles with seeded detail.

import Phaser from 'phaser';
import { mulberry32 } from '../logic/rng.ts';
import { COLS, ROWS, TILE } from '../logic/sim.ts';

export const D = 2; // texture density

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return [c, ctx];
}

function add(scene: Phaser.Scene, key: string, w: number, h: number, draw: (ctx: CanvasRenderingContext2D) => void): void {
  if (scene.textures.exists(key)) return;
  const [c, ctx] = canvas(w, h);
  draw(ctx);
  scene.textures.addCanvas(key, c);
}

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function eyes(ctx: CanvasRenderingContext2D, x: number, y: number, gap: number, r: number, color = '#fff2c4'): void {
  circle(ctx, x - gap, y, r, color);
  circle(ctx, x + gap, y, r, color);
  circle(ctx, x - gap + r * 0.3, y + r * 0.2, r * 0.45, '#1a0d10');
  circle(ctx, x + gap + r * 0.3, y + r * 0.2, r * 0.45, '#1a0d10');
}

/** Floor palettes, top to bottom. */
export const PALETTES = [
  { floor: '#2a2118', speck: '#3a2e21', rock: '#5b4a36', rockHi: '#7d6849', rockLo: '#3b2f22', wall: '#17110c', root: '#4a3a24', door: '#ffcf6b' },
  { floor: '#18262a', speck: '#223539', rock: '#36585a', rockHi: '#4d7a7a', rockLo: '#203436', wall: '#0b1416', root: '#2d4a40', door: '#9cf0c8' },
  { floor: '#1d1a2c', speck: '#28243d', rock: '#463f6b', rockHi: '#615a92', rockLo: '#2b2645', wall: '#0e0c17', root: '#3a3058', door: '#c9b6ff' },
  { floor: '#2a1418', speck: '#3a1c21', rock: '#5e2b31', rockHi: '#84404a', rockLo: '#3d1b20', wall: '#140709', root: '#4f2027', door: '#ff9a7a' },
] as const;

export function makeTextures(scene: Phaser.Scene): void {
  // The player: Sprig, a glowing seed with a leaf.
  add(scene, 'sprig', 28 * D, 28 * D, (ctx) => {
    ctx.scale(D, D);
    const g = ctx.createRadialGradient(14, 15, 1, 14, 15, 13);
    g.addColorStop(0, 'rgba(255,220,120,0.55)');
    g.addColorStop(1, 'rgba(255,200,90,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 28, 28);
    ctx.fillStyle = '#e9b949';
    ctx.beginPath();
    ctx.ellipse(14, 16, 6, 7, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff0b0';
    ctx.beginPath();
    ctx.ellipse(12, 14, 2.5, 3.5, -0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#6fcf5b';
    ctx.beginPath();
    ctx.moveTo(14, 9);
    ctx.quadraticCurveTo(19, 2, 24, 5);
    ctx.quadraticCurveTo(20, 10, 14, 9);
    ctx.fill();
    circle(ctx, 12.5, 16, 1.1, '#3a2410');
    circle(ctx, 16, 16, 1.1, '#3a2410');
  });
  add(scene, 'mite', 16 * D, 16 * D, (ctx) => {
    ctx.scale(D, D);
    ctx.fillStyle = '#8f2d3a';
    ctx.beginPath();
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      const r = i % 2 ? 7.5 : 5.5;
      ctx.lineTo(8 + Math.cos(a) * r, 8 + Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.fill();
    circle(ctx, 8, 8, 4.5, '#b8414f');
    eyes(ctx, 8, 7.5, 2, 1.4);
  });
  add(scene, 'spitter', 18 * D, 18 * D, (ctx) => {
    ctx.scale(D, D);
    ctx.fillStyle = '#3e6b3a';
    for (const a of [-0.9, 0, 0.9]) {
      ctx.save();
      ctx.translate(9, 15);
      ctx.rotate(a);
      ctx.beginPath();
      ctx.ellipse(0, -2, 2.2, 5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    circle(ctx, 9, 8, 6.5, '#7d4a9e');
    circle(ctx, 9, 8, 4.8, '#a06bc4');
    circle(ctx, 9, 10, 2.3, '#2a1236');
    eyes(ctx, 9, 5.5, 2.6, 1.3, '#ffe6ff');
  });
  add(scene, 'beetle', 22 * D, 22 * D, (ctx) => {
    ctx.scale(D, D);
    ctx.strokeStyle = '#2b1a0e';
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.moveTo(5, 8 + i * 4);
      ctx.lineTo(1, 7 + i * 5);
      ctx.moveTo(17, 8 + i * 4);
      ctx.lineTo(21, 7 + i * 5);
      ctx.stroke();
    }
    ctx.fillStyle = '#6b4325';
    ctx.beginPath();
    ctx.ellipse(11, 12, 7.5, 8.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#8c5a31';
    ctx.beginPath();
    ctx.ellipse(11, 13, 6, 7, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#4a2c16';
    ctx.beginPath();
    ctx.moveTo(11, 6);
    ctx.lineTo(11, 20);
    ctx.stroke();
    ctx.fillStyle = '#d9c08a';
    ctx.beginPath();
    ctx.moveTo(8, 5);
    ctx.lineTo(6, 0.5);
    ctx.lineTo(10, 4);
    ctx.moveTo(14, 5);
    ctx.lineTo(16, 0.5);
    ctx.lineTo(12, 4);
    ctx.fill();
    eyes(ctx, 11, 6, 2.4, 1.2, '#ffd27a');
  });
  add(scene, 'bloater', 22 * D, 22 * D, (ctx) => {
    ctx.scale(D, D);
    ctx.fillStyle = '#d8cbb0';
    ctx.fillRect(8, 11, 6, 8);
    ctx.fillStyle = '#c45d8f';
    ctx.beginPath();
    ctx.ellipse(11, 10, 10, 7.5, 0, Math.PI, 0);
    ctx.ellipse(11, 10, 10, 3, 0, 0, Math.PI);
    ctx.fill();
    for (const [x, y, r] of [[6, 7, 1.6], [12, 5, 1.9], [16, 8, 1.4], [9, 10, 1.1]] as const) circle(ctx, x, y, r, '#f6d3e6');
    eyes(ctx, 11, 15, 1.8, 1.0, '#2a1020');
  });
  add(scene, 'mother', 48 * D, 48 * D, (ctx) => {
    ctx.scale(D, D);
    const g = ctx.createRadialGradient(24, 24, 4, 24, 24, 24);
    g.addColorStop(0, '#a33a4f');
    g.addColorStop(0.7, '#6a1f33');
    g.addColorStop(1, 'rgba(60,10,25,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 48, 48);
    ctx.strokeStyle = '#3d0f1d';
    ctx.lineWidth = 2;
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(24 + Math.cos(a) * 12, 24 + Math.sin(a) * 12);
      ctx.quadraticCurveTo(24 + Math.cos(a + 0.4) * 20, 24 + Math.sin(a + 0.4) * 20, 24 + Math.cos(a) * 23, 24 + Math.sin(a) * 23);
      ctx.stroke();
    }
    circle(ctx, 24, 24, 15, '#7a2438');
    circle(ctx, 24, 25, 12, '#9c3048');
    for (const [x, y, r] of [[17, 20, 3.2], [30, 19, 2.6], [24, 15, 2.2], [20, 29, 2], [29, 29, 2.6]] as const) {
      circle(ctx, x, y, r, '#ffe0a0');
      circle(ctx, x + 0.6, y + 0.5, r * 0.5, '#200810');
    }
  });
  add(scene, 'thorn', 12 * D, 6 * D, (ctx) => {
    ctx.scale(D, D);
    ctx.fillStyle = '#f3e3a1';
    ctx.beginPath();
    ctx.moveTo(12, 3);
    ctx.lineTo(2, 0.8);
    ctx.lineTo(0, 3);
    ctx.lineTo(2, 5.2);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#a8c95a';
    ctx.fillRect(0, 2.2, 4, 1.6);
  });
  // Spores: warm orange blobs; colour-safe variant is a blue ring with a hole (shape cue).
  add(scene, 'spore', 10 * D, 10 * D, (ctx) => {
    ctx.scale(D, D);
    circle(ctx, 5, 5, 4.6, 'rgba(255,140,70,0.35)');
    circle(ctx, 5, 5, 3.2, '#ff8c46');
    circle(ctx, 4, 4, 1.2, '#ffd2a8');
  });
  add(scene, 'spore-cs', 12 * D, 12 * D, (ctx) => {
    ctx.scale(D, D);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(6, 6, 4.4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#2f7bff';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(6, 6, 3, 0, Math.PI * 2);
    ctx.stroke();
  });
  add(scene, 'amber', 10 * D, 12 * D, (ctx) => {
    ctx.scale(D, D);
    ctx.fillStyle = '#f0a020';
    ctx.beginPath();
    ctx.moveTo(5, 0.5);
    ctx.quadraticCurveTo(10, 7, 5, 11.5);
    ctx.quadraticCurveTo(0, 7, 5, 0.5);
    ctx.fill();
    ctx.fillStyle = '#ffe08a';
    ctx.beginPath();
    ctx.ellipse(3.8, 6.5, 1.2, 2.2, 0.3, 0, Math.PI * 2);
    ctx.fill();
  });
  const heart = (ctx: CanvasRenderingContext2D, fill: string, s: number) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.moveTo(6 * s, 11 * s);
    ctx.bezierCurveTo(-1 * s, 6 * s, 1 * s, 0, 6 * s, 3.2 * s);
    ctx.bezierCurveTo(11 * s, 0, 13 * s, 6 * s, 6 * s, 11 * s);
    ctx.fill();
  };
  add(scene, 'heart', 12 * D, 12 * D, (ctx) => {
    heart(ctx, '#ff5a6e', D);
    circle(ctx, 3.8 * D, 3.8 * D, 1.1 * D, '#ffd0d6');
  });
  add(scene, 'hud-heart', 24, 24, (ctx) => {
    heart(ctx, '#ff5a6e', 2);
    circle(ctx, 7, 7, 2, '#ffd0d6');
  });
  add(scene, 'hud-heart-empty', 24, 24, (ctx) => {
    heart(ctx, '#3b2630', 2);
    ctx.strokeStyle = '#a0707c';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  });
  add(scene, 'hud-amber', 20, 24, (ctx) => {
    ctx.scale(2, 2);
    ctx.fillStyle = '#f0a020';
    ctx.beginPath();
    ctx.moveTo(5, 0.5);
    ctx.quadraticCurveTo(10, 7, 5, 11.5);
    ctx.quadraticCurveTo(0, 7, 5, 0.5);
    ctx.fill();
  });
  add(scene, 'leaf', 10 * D, 6 * D, (ctx) => {
    ctx.scale(D, D);
    ctx.fillStyle = '#7fe07a';
    ctx.beginPath();
    ctx.ellipse(5, 3, 4.8, 2.4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#2f7a35';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(0.5, 3);
    ctx.lineTo(9.5, 3);
    ctx.stroke();
  });
  add(scene, 'altar', 30 * D, 30 * D, (ctx) => {
    ctx.scale(D, D);
    const g = ctx.createRadialGradient(15, 15, 2, 15, 15, 15);
    g.addColorStop(0, 'rgba(160,255,200,0.6)');
    g.addColorStop(1, 'rgba(120,255,180,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 30, 30);
    ctx.fillStyle = '#5e7f6a';
    ctx.fillRect(8, 16, 14, 8);
    ctx.fillStyle = '#87b293';
    ctx.fillRect(9, 14, 12, 3);
    ctx.fillStyle = '#b9ffcf';
    ctx.beginPath();
    ctx.moveTo(15, 3);
    ctx.lineTo(19, 10);
    ctx.lineTo(15, 13);
    ctx.lineTo(11, 10);
    ctx.closePath();
    ctx.fill();
  });
  add(scene, 'stairs', 28 * D, 28 * D, (ctx) => {
    ctx.scale(D, D);
    circle(ctx, 14, 14, 12, '#0a0605');
    for (let i = 0; i < 4; i++) {
      ctx.fillStyle = ['#5a4632', '#463626', '#33271b', '#211810'][i]!;
      ctx.fillRect(6 + i * 2, 7 + i * 4, 16 - i * 4, 3);
    }
    ctx.strokeStyle = '#ffcf6b';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(14, 14, 12.5, 0, Math.PI * 2);
    ctx.stroke();
  });
  add(scene, 'mote', 6, 6, (ctx) => {
    circle(ctx, 3, 3, 3, '#ffffff');
  });
  add(scene, 'glow', 64, 64, (ctx) => {
    const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,230,160,0.9)');
    g.addColorStop(1, 'rgba(255,200,100,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  });
}

/** Paint one room's tiles; open doorways glow. (Locked doors are drawn over it by the scene.) */
export function paintRoom(scene: Phaser.Scene, key: string, tiles: string[], palette: number, seed: number): void {
  const pal = PALETTES[palette] ?? PALETTES[0];
  const rnd = mulberry32(seed);
  const T = TILE * D;
  const [c, ctx] = canvas(COLS * T, ROWS * T);
  ctx.fillStyle = pal.floor;
  ctx.fillRect(0, 0, c.width, c.height);
  for (let i = 0; i < 420; i++) {
    ctx.fillStyle = rnd() < 0.5 ? pal.speck : pal.rockLo;
    const s = 1 + Math.floor(rnd() * 3);
    ctx.fillRect(Math.floor(rnd() * c.width), Math.floor(rnd() * c.height), s, s);
  }
  // Faint roots across the floor.
  ctx.strokeStyle = pal.root;
  ctx.globalAlpha = 0.45;
  ctx.lineWidth = 2;
  for (let i = 0; i < 7; i++) {
    ctx.beginPath();
    let x = rnd() * c.width;
    let y = rnd() < 0.5 ? 0 : c.height;
    ctx.moveTo(x, y);
    for (let k = 0; k < 6; k++) {
      x += (rnd() - 0.5) * 120;
      y += (y < c.height / 2 ? 1 : -1) * rnd() * 60;
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  const solid = (x: number, y: number) => y < 0 || y >= ROWS || x < 0 || x >= COLS || tiles[y]![x] === '#';
  for (let y = 0; y < ROWS; y++)
    for (let x = 0; x < COLS; x++) {
      const px = x * T;
      const py = y * T;
      const edge = x === 0 || y === 0 || x === COLS - 1 || y === ROWS - 1;
      if (tiles[y]![x] === '#') {
        if (edge) {
          ctx.fillStyle = pal.wall;
          ctx.fillRect(px, py, T, T);
          ctx.fillStyle = pal.root;
          for (let k = 0; k < 3; k++) ctx.fillRect(px + Math.floor(rnd() * T), py + Math.floor(rnd() * T), 3, 6 + Math.floor(rnd() * 8));
        } else {
          ctx.fillStyle = pal.rockLo;
          ctx.fillRect(px, py, T, T);
          ctx.fillStyle = pal.rock;
          ctx.beginPath();
          ctx.roundRect(px + 2, py + 1, T - 4, T - 5, 6);
          ctx.fill();
          if (!solid(x, y - 1)) {
            ctx.fillStyle = pal.rockHi;
            ctx.fillRect(px + 4, py + 3, T - 8, 3);
          }
          ctx.fillStyle = pal.rockHi;
          ctx.fillRect(px + 6 + Math.floor(rnd() * 12), py + 9 + Math.floor(rnd() * 10), 3, 2);
        }
      } else if (edge) {
        // An open doorway: lit floor.
        ctx.fillStyle = pal.floor;
        ctx.fillRect(px, py, T, T);
        ctx.globalAlpha = 0.35;
        ctx.fillStyle = pal.door;
        ctx.fillRect(px, py, T, T);
        ctx.globalAlpha = 1;
      }
    }
  // Inner wall shadow.
  ctx.fillStyle = 'rgba(0,0,0,0.35)';
  ctx.fillRect(T, T, c.width - 2 * T, 6);
  ctx.fillRect(T, T, 6, c.height - 2 * T);
  if (scene.textures.exists(key)) scene.textures.remove(key);
  scene.textures.addCanvas(key, c);
}
