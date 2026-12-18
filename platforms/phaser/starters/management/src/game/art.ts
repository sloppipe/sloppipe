// Every texture is drawn here at boot from code: no image files. The shop is painted once; goods
// get an icon each (known ids have hand-drawn shapes, new ids from the economy get a generic
// pastry in a colour derived from the id, so editing economy.json never breaks the art).

import Phaser from 'phaser';
import type { Economy } from '../logic/economy.ts';
import { fnv1a, mulberry32 } from '../logic/rng.ts';

export const W = 960;
export const H = 540;
export const WINDOW = { x: 360, y: 70, w: 240, h: 130 } as const;
export const OVEN = { x: 40, y: 170, w: 230, h: 260 } as const;
export const COUNTER = { x: 300, y: 330, w: 420, h: 110 } as const;
export const DOOR = { x: 800, y: 190, w: 110, h: 250 } as const;
export const FLOOR_Y = 440;

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return [c, ctx];
}

function add(scene: Phaser.Scene, key: string, c: HTMLCanvasElement): void {
  if (scene.textures.exists(key)) scene.textures.remove(key);
  if (!scene.textures.addCanvas(key, c)) throw new Error(`texture ${key} failed`);
}

function rr(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

export function makeTextures(scene: Phaser.Scene, eco: Economy, seed: number): void {
  const rnd = mulberry32(seed);
  // The room: striped wall with a window hole (the sky is drawn behind it), checker floor, door.
  {
    const [c, g] = canvas(W, H);
    g.fillStyle = '#f3dfc1';
    g.fillRect(0, 0, W, FLOOR_Y);
    for (let x = 0; x < W; x += 32) {
      g.fillStyle = x % 64 ? '#efd6b3' : '#f3dfc1';
      g.fillRect(x, 0, 32, FLOOR_Y);
    }
    g.fillStyle = '#c98b5b';
    g.fillRect(0, FLOOR_Y - 70, W, 8); // dado rail
    g.fillStyle = '#e2b98d';
    g.fillRect(0, FLOOR_Y - 62, W, 62);
    for (let y = FLOOR_Y; y < H; y += 25)
      for (let x = 0; x < W; x += 25) {
        g.fillStyle = ((x + y) / 25) % 2 ? '#7a4b33' : '#8f5a3c';
        g.fillRect(x, y, 25, 25);
      }
    // Window frame and the hole.
    g.fillStyle = '#7a4b33';
    rr(g, WINDOW.x - 12, WINDOW.y - 12, WINDOW.w + 24, WINDOW.h + 24, 10);
    g.fill();
    g.clearRect(WINDOW.x, WINDOW.y, WINDOW.w, WINDOW.h);
    g.fillStyle = '#7a4b33';
    g.fillRect(WINDOW.x + WINDOW.w / 2 - 4, WINDOW.y, 8, WINDOW.h);
    g.fillRect(WINDOW.x, WINDOW.y + WINDOW.h / 2 - 4, WINDOW.w, 8);
    g.fillStyle = '#5c3524';
    g.fillRect(WINDOW.x - 20, WINDOW.y + WINDOW.h + 10, WINDOW.w + 40, 10);
    // Door with a little glass pane and a bell.
    g.fillStyle = '#5c3524';
    rr(g, DOOR.x - 8, DOOR.y - 8, DOOR.w + 16, DOOR.h + 8, 8);
    g.fill();
    g.fillStyle = '#9c6644';
    g.fillRect(DOOR.x, DOOR.y, DOOR.w, DOOR.h);
    g.fillStyle = '#bfe3f2';
    rr(g, DOOR.x + 18, DOOR.y + 20, DOOR.w - 36, 70, 6);
    g.fill();
    g.fillStyle = '#e9c46a';
    g.beginPath();
    g.arc(DOOR.x + DOOR.w - 18, DOOR.y + 140, 6, 0, Math.PI * 2);
    g.fill();
    // Shelves behind the counter.
    for (let i = 0; i < 2; i++) {
      g.fillStyle = '#8f5a3c';
      g.fillRect(COUNTER.x + 10, 230 + i * 50, COUNTER.w - 20, 8);
    }
    // Hanging plants, seeded.
    for (let i = 0; i < 3; i++) {
      const x = 120 + i * 300 + Math.floor(rnd() * 40);
      g.strokeStyle = '#6b4a2a';
      g.beginPath();
      g.moveTo(x, 0);
      g.lineTo(x, 30);
      g.stroke();
      g.fillStyle = '#b5651d';
      rr(g, x - 14, 30, 28, 20, 5);
      g.fill();
      g.fillStyle = '#5f8f3e';
      for (let k = 0; k < 6; k++) {
        g.beginPath();
        g.ellipse(x - 16 + k * 6, 52 + (k % 2) * 8, 5, 10, 0.4 * (k - 3), 0, Math.PI * 2);
        g.fill();
      }
    }
    add(scene, 'room', c);
  }
  // Counter (drawn over customers' legs).
  {
    const [c, g] = canvas(COUNTER.w, COUNTER.h);
    g.fillStyle = '#6b3f2a';
    rr(g, 0, 0, COUNTER.w, COUNTER.h, 10);
    g.fill();
    g.fillStyle = '#a0643f';
    rr(g, 0, 0, COUNTER.w, 18, 8);
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.12)';
    for (let x = 20; x < COUNTER.w; x += 60) g.fillRect(x, 26, 30, COUNTER.h - 36);
    add(scene, 'counter', c);
  }
  // Oven: brick arch with two baking slots.
  {
    const [c, g] = canvas(OVEN.w, OVEN.h);
    g.fillStyle = '#7d3c2a';
    rr(g, 0, 20, OVEN.w, OVEN.h - 20, 16);
    g.fill();
    for (let y = 30; y < OVEN.h; y += 18)
      for (let x = ((y / 18) % 2) * 20; x < OVEN.w; x += 40) {
        g.fillStyle = (x + y) % 3 ? '#9a4b33' : '#8a4330';
        g.fillRect(x + 2, y + 2, 36, 14);
      }
    g.fillStyle = '#3b1d14';
    g.fillRect(OVEN.w / 2 - 30, 0, 60, 30); // chimney
    add(scene, 'oven', c);
  }
  // A slot's mouth.
  {
    const [c, g] = canvas(90, 70);
    const grad = g.createRadialGradient(45, 45, 4, 45, 40, 50);
    grad.addColorStop(0, '#ffb347');
    grad.addColorStop(0.6, '#d9480f');
    grad.addColorStop(1, '#2b0d05');
    g.fillStyle = '#2b0d05';
    g.beginPath();
    g.moveTo(0, 70);
    g.lineTo(0, 35);
    g.arc(45, 35, 45, Math.PI, 0);
    g.lineTo(90, 70);
    g.closePath();
    g.fill();
    g.fillStyle = grad;
    g.beginPath();
    g.moveTo(8, 70);
    g.lineTo(8, 38);
    g.arc(45, 38, 37, Math.PI, 0);
    g.lineTo(82, 70);
    g.closePath();
    g.fill();
    add(scene, 'slot', c);
  }
  // Goods icons (48x36).
  for (const good of eco.goods) {
    const [c, g] = canvas(48, 36);
    drawGood(g, good.id);
    add(scene, `good-${good.id}`, c);
  }
  // Particles and badges.
  {
    const [c, g] = canvas(10, 10);
    g.fillStyle = 'rgba(255,255,255,0.9)';
    g.beginPath();
    g.arc(5, 5, 5, 0, Math.PI * 2);
    g.fill();
    add(scene, 'puff', c);
  }
  {
    const [c, g] = canvas(20, 20);
    g.fillStyle = '#f4c430';
    g.beginPath();
    g.arc(10, 10, 9, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#c99a00';
    g.fillRect(8, 5, 4, 10);
    add(scene, 'coin', c);
  }
}

function drawGood(g: CanvasRenderingContext2D, id: string): void {
  if (id === 'loaf') {
    g.fillStyle = '#c47a2c';
    g.beginPath();
    g.ellipse(24, 20, 22, 14, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#e3a857';
    g.beginPath();
    g.ellipse(24, 16, 18, 9, 0, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = '#8a4b14';
    g.lineWidth = 2;
    for (let k = 0; k < 3; k++) {
      g.beginPath();
      g.moveTo(14 + k * 9, 11);
      g.lineTo(19 + k * 9, 21);
      g.stroke();
    }
    return;
  }
  if (id === 'bun') {
    g.fillStyle = '#d98f4e';
    g.beginPath();
    g.arc(24, 20, 15, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#f0b97a';
    g.beginPath();
    g.arc(22, 17, 10, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#ffffff';
    for (const [x, y] of [
      [18, 14],
      [25, 12],
      [29, 18],
      [21, 21],
      [15, 19],
    ])
      g.fillRect(x!, y!, 3, 3);
    return;
  }
  if (id === 'tart') {
    g.fillStyle = '#b5651d';
    g.beginPath();
    g.ellipse(24, 22, 21, 11, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#ffd166';
    g.beginPath();
    g.ellipse(24, 19, 16, 7, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#e76f51';
    g.beginPath();
    g.arc(24, 17, 4, 0, Math.PI * 2);
    g.fill();
    return;
  }
  // Generic pastry for goods added in economy.json: hue from the id.
  const hue = parseInt(fnv1a(id).slice(0, 2), 16) * 1.4;
  g.fillStyle = `hsl(${hue}, 55%, 45%)`;
  g.beginPath();
  g.ellipse(24, 20, 20, 13, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = `hsl(${hue}, 70%, 72%)`;
  g.beginPath();
  g.ellipse(24, 16, 14, 7, 0, 0, Math.PI * 2);
  g.fill();
  g.fillStyle = '#3b1d14';
  g.font = 'bold 14px sans-serif';
  g.textAlign = 'center';
  g.fillText(id.slice(0, 1).toUpperCase(), 24, 25);
}

/** Sky colour through the day (0 = opening, 1 = closing), and at night. */
export function skyColor(dayFrac: number | null): number {
  if (dayFrac === null) return 0x1b2a4a;
  const stops: [number, number, number, number][] = [
    [0, 0xff, 0xc4, 0x8c],
    [0.25, 0x8e, 0xd1, 0xfc],
    [0.7, 0x7c, 0xc2, 0xf2],
    [1, 0xf4, 0x8c, 0x5a],
  ];
  let i = 0;
  while (i < stops.length - 2 && dayFrac > stops[i + 1]![0]) i++;
  const a = stops[i]!;
  const b = stops[i + 1]!;
  const t = Math.min(1, Math.max(0, (dayFrac - a[0]) / (b[0] - a[0])));
  const mix = (k: 1 | 2 | 3) => Math.round(a[k] + (b[k] - a[k]) * t);
  return (mix(1) << 16) | (mix(2) << 8) | mix(3);
}
