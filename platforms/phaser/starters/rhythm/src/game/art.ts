// Every texture is drawn here at boot from code: no image files. Edit colours and shapes freely.

import Phaser from 'phaser';
import { mulberry32 } from '../logic/rng.ts';

export const W = 720;
export const H = 960;
export const LANE_COLORS = ['#36e2ff', '#ff4fd8', '#ffd23f', '#7dff6b'] as const;
export const LANE_TINTS = [0x36e2ff, 0xff4fd8, 0xffd23f, 0x7dff6b] as const;
export const LANE_W = 104;
export const HIGHWAY_X = W / 2 - 2 * LANE_W;
export const laneX = (lane: number) => HIGHWAY_X + LANE_W * lane + LANE_W / 2;
export const HIT_Y = 790;

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  return [c, ctx];
}

function add(scene: Phaser.Scene, key: string, c: HTMLCanvasElement): void {
  if (!scene.textures.addCanvas(key, c)) throw new Error(`texture ${key} failed`);
}

export function makeTextures(scene: Phaser.Scene, seed: number): void {
  if (scene.textures.exists('bg')) return;
  // Backdrop: deep gradient, a faint circuit grid and seeded "stars".
  {
    const [c, g] = canvas(W, H);
    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, '#0a0420');
    grad.addColorStop(0.55, '#140a3a');
    grad.addColorStop(1, '#050212');
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
    const rnd = mulberry32(seed);
    g.strokeStyle = 'rgba(120, 90, 255, 0.10)';
    g.lineWidth = 2;
    for (let i = 0; i < 26; i++) {
      // Circuit traces: right-angle wires with a pad at the end.
      let x = Math.floor(rnd() * W);
      let y = Math.floor(rnd() * H);
      g.beginPath();
      g.moveTo(x, y);
      for (let k = 0; k < 3; k++) {
        if (k % 2 === 0) x += (rnd() - 0.5) * 220;
        else y += (rnd() - 0.5) * 220;
        g.lineTo(x, y);
      }
      g.stroke();
      g.fillStyle = 'rgba(160, 120, 255, 0.18)';
      g.fillRect(x - 4, y - 4, 8, 8);
    }
    for (let i = 0; i < 90; i++) {
      g.fillStyle = `rgba(255,255,255,${0.15 + rnd() * 0.5})`;
      const s = rnd() < 0.85 ? 1 : 2;
      g.fillRect(Math.floor(rnd() * W), Math.floor(rnd() * H * 0.7), s, s);
    }
    add(scene, 'bg', c);
  }
  // Highway: four lanes with glowing dividers, fading in from the top.
  {
    const [c, g] = canvas(LANE_W * 4, H);
    const fade = g.createLinearGradient(0, 0, 0, H);
    fade.addColorStop(0, 'rgba(10, 6, 30, 0)');
    fade.addColorStop(0.25, 'rgba(14, 10, 46, 0.85)');
    fade.addColorStop(1, 'rgba(14, 10, 46, 0.95)');
    g.fillStyle = fade;
    g.fillRect(0, 0, LANE_W * 4, H);
    for (let l = 0; l < 4; l++) {
      const lg = g.createLinearGradient(0, 0, 0, H);
      lg.addColorStop(0, 'rgba(0,0,0,0)');
      lg.addColorStop(1, hexA(LANE_COLORS[l]!, 0.12));
      g.fillStyle = lg;
      g.fillRect(l * LANE_W + 4, 0, LANE_W - 8, H);
    }
    for (let l = 0; l <= 4; l++) {
      const lg = g.createLinearGradient(0, 0, 0, H);
      lg.addColorStop(0, 'rgba(180,160,255,0)');
      lg.addColorStop(1, 'rgba(180,160,255,0.45)');
      g.fillStyle = lg;
      g.fillRect(l * LANE_W - (l === 0 ? 0 : l === 4 ? 2 : 1), 0, 2, H);
    }
    add(scene, 'highway', c);
  }
  // Notes: a glowing capsule per lane colour.
  LANE_COLORS.forEach((col, l) => {
    const w = 92;
    const h = 30;
    const [c, g] = canvas(w + 24, h + 24);
    g.shadowColor = col;
    g.shadowBlur = 12;
    g.fillStyle = col;
    roundRect(g, 12, 12, w, h, h / 2);
    g.fill();
    g.shadowBlur = 0;
    g.fillStyle = 'rgba(255,255,255,0.85)';
    roundRect(g, 24, 18, w - 24, 8, 4);
    g.fill();
    add(scene, `note${l}`, c);
  });
  // Receptor ring per lane.
  LANE_COLORS.forEach((col, l) => {
    const s = 100;
    const [c, g] = canvas(s, s);
    g.strokeStyle = col;
    g.lineWidth = 5;
    g.shadowColor = col;
    g.shadowBlur = 10;
    g.beginPath();
    g.arc(s / 2, s / 2, 36, 0, Math.PI * 2);
    g.stroke();
    g.lineWidth = 2;
    g.globalAlpha = 0.5;
    g.beginPath();
    g.arc(s / 2, s / 2, 26, 0, Math.PI * 2);
    g.stroke();
    add(scene, `ring${l}`, c);
  });
  // Soft glow and a spark for particles.
  {
    const [c, g] = canvas(128, 128);
    const grad = g.createRadialGradient(64, 64, 2, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,255,255,0.95)');
    grad.addColorStop(0.3, 'rgba(255,255,255,0.35)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    add(scene, 'glow', c);
  }
  {
    const [c, g] = canvas(8, 8);
    g.fillStyle = '#ffffff';
    g.fillRect(3, 0, 2, 8);
    g.fillRect(0, 3, 8, 2);
    add(scene, 'spark', c);
  }
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function hexA(hex: string, a: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
