// Turns the text sprites and the level into Phaser textures at boot. No image files: everything is
// drawn here from original hand-authored grids and seeded procedural detail.

import Phaser from 'phaser';
import { Cell, TILE, cellAt, type LevelData } from '../logic/level.ts';
import { mulberry32 } from '../logic/rng.ts';
import { KINDLE, LANTERN, PALETTE, SPARK, type SpriteDef } from './sprites.ts';

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  ctx.imageSmoothingEnabled = false;
  return [c, ctx];
}

function paintGrid(ctx: CanvasRenderingContext2D, rows: string[], ox: number, oy: number): void {
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const color = PALETTE[row[x] ?? '.'];
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(ox + x, oy + y, 1, 1);
    }
  });
}

/** A horizontal sheet with one named frame per grid. */
function addSheet(scene: Phaser.Scene, key: string, def: SpriteDef): void {
  const names = Object.keys(def.frames);
  const [c, ctx] = canvas(def.w * names.length, def.h);
  names.forEach((n, i) => paintGrid(ctx, def.frames[n] ?? [], i * def.w, 0));
  const tex = scene.textures.addCanvas(key, c);
  if (!tex) throw new Error(`texture ${key} failed`);
  names.forEach((n, i) => tex.add(n, 0, i * def.w, 0, def.w, def.h));
}

export function makeTextures(scene: Phaser.Scene): void {
  if (scene.textures.exists('kindle')) return;
  addSheet(scene, 'kindle', KINDLE);
  addSheet(scene, 'spark', SPARK);
  addSheet(scene, 'lantern', LANTERN);
  // Particles: a 3x3 ember and a 2x2 ice chip.
  const [ec, ectx] = canvas(3, 3);
  ectx.fillStyle = '#ffb347';
  ectx.fillRect(0, 1, 3, 1);
  ectx.fillRect(1, 0, 1, 3);
  ectx.fillStyle = '#fff3c4';
  ectx.fillRect(1, 1, 1, 1);
  scene.textures.addCanvas('ember', ec);
  const [ic, ictx] = canvas(2, 2);
  ictx.fillStyle = '#cfe9ff';
  ictx.fillRect(0, 0, 2, 2);
  scene.textures.addCanvas('chip', ic);
  // Radial glow for the lantern and the player.
  const [gc, gctx] = canvas(128, 128);
  const grad = gctx.createRadialGradient(64, 64, 4, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,214,120,0.9)');
  grad.addColorStop(0.4, 'rgba(255,150,60,0.35)');
  grad.addColorStop(1, 'rgba(255,120,40,0)');
  gctx.fillStyle = grad;
  gctx.fillRect(0, 0, 128, 128);
  scene.textures.addCanvas('glow', gc);
}

const ROCK = { base: '#2b3157', light: '#353d6b', dark: '#232846', edgeL: '#3d4880', edgeR: '#1c2140', under: '#1a1e3a' };
const FROST = { top: '#d8efff', mid: '#8fb4e3', drip: '#6f93c8' };

/** Paint the level's rock and spikes into one texture. */
export function paintLevel(scene: Phaser.Scene, key: string, level: LevelData, seed: number): void {
  const rnd = mulberry32(seed ^ 0x51ed);
  const [c, ctx] = canvas(level.cols * TILE, level.rows * TILE);
  const rock = (col: number, row: number) => cellAt(level, col, row) === Cell.Rock;
  for (let row = 0; row < level.rows; row++) {
    for (let col = 0; col < level.cols; col++) {
      const x = col * TILE;
      const y = row * TILE;
      const cell = cellAt(level, col, row);
      if (cell === Cell.Rock) {
        ctx.fillStyle = ROCK.base;
        ctx.fillRect(x, y, TILE, TILE);
        for (let i = 0; i < 7; i++) {
          ctx.fillStyle = rnd() < 0.5 ? ROCK.light : ROCK.dark;
          const w = 1 + Math.floor(rnd() * 3);
          ctx.fillRect(x + Math.floor(rnd() * (TILE - w)), y + Math.floor(rnd() * TILE), w, 1);
        }
        if (!rock(col - 1, row)) {
          ctx.fillStyle = ROCK.edgeL;
          ctx.fillRect(x, y, 1, TILE);
        }
        if (!rock(col + 1, row)) {
          ctx.fillStyle = ROCK.edgeR;
          ctx.fillRect(x + TILE - 1, y, 1, TILE);
        }
        if (!rock(col, row + 1) && row + 1 < level.rows) {
          ctx.fillStyle = ROCK.under;
          ctx.fillRect(x, y + TILE - 2, TILE, 2);
          for (let i = 0; i < 2; i++) {
            if (rnd() < 0.55) {
              const ix = x + 2 + Math.floor(rnd() * (TILE - 4));
              const len = 2 + Math.floor(rnd() * 4);
              ctx.fillStyle = FROST.mid;
              ctx.fillRect(ix, y + TILE, 1, len);
              ctx.fillStyle = FROST.top;
              ctx.fillRect(ix, y + TILE, 1, 1);
            }
          }
        }
        if (!rock(col, row - 1) && row > 0) {
          ctx.fillStyle = FROST.top;
          ctx.fillRect(x, y, TILE, 1);
          ctx.fillStyle = FROST.mid;
          ctx.fillRect(x, y + 1, TILE, 2);
          for (let i = 0; i < 3; i++) {
            ctx.fillStyle = FROST.drip;
            ctx.fillRect(x + Math.floor(rnd() * TILE), y + 3, 1, 1 + Math.floor(rnd() * 2));
          }
        }
      } else if (cell === Cell.Spikes) {
        // Three ice shards, tallest in the middle.
        const shards: [number, number][] = [
          [3, 8],
          [8, 11],
          [13, 8],
        ];
        for (const [cx, h] of shards) {
          for (let k = 0; k < h; k++) {
            const half = Math.max(0, Math.floor(((h - k) * 2.4) / h));
            ctx.fillStyle = k > h - 3 ? FROST.top : k > h / 2 ? '#b5dcff' : '#7fb0e8';
            ctx.fillRect(x + cx - half, y + TILE - 1 - k, half * 2 + 1, 1);
          }
        }
      }
    }
  }
  if (scene.textures.exists(key)) scene.textures.remove(key);
  scene.textures.addCanvas(key, c);
}

/** Parallax cave scenery: layer 0 is the far wall, layer 1 the mid crystals. Seeded. */
export function paintBackdrop(scene: Phaser.Scene, key: string, w: number, h: number, seed: number, layer: 0 | 1): void {
  const rnd = mulberry32(seed * 31 + layer);
  const [c, ctx] = canvas(w, h);
  if (layer === 0) {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, '#070b1c');
    grad.addColorStop(1, '#151d44');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < w / 6; i++) {
      ctx.fillStyle = rnd() < 0.2 ? '#5866b8' : '#28336e';
      ctx.fillRect(Math.floor(rnd() * w), Math.floor(rnd() * h * 0.8), 1, 1);
    }
    ctx.fillStyle = '#0d1331';
    for (let x = 0; x < w; x += 6 + Math.floor(rnd() * 18)) {
      const len = 10 + Math.floor(rnd() * 60);
      const half = 3 + Math.floor(rnd() * 6);
      for (let k = 0; k < len; k++) {
        const wid = Math.max(1, Math.round(half * (1 - k / len)));
        ctx.fillRect(x - wid, k, wid * 2, 1);
      }
    }
  } else {
    for (let x = 0; x < w; x += 20 + Math.floor(rnd() * 50)) {
      const ht = 20 + Math.floor(rnd() * 70);
      const half = 3 + Math.floor(rnd() * 5);
      for (let k = 0; k < ht; k++) {
        const wid = Math.max(1, Math.round(half * Math.min(1, (ht - k) / (half * 2))));
        ctx.fillStyle = k > ht - 3 ? '#3a4f9a' : '#18214f';
        ctx.fillRect(x - wid, h - 1 - k, wid * 2, 1);
        ctx.fillStyle = '#26357a';
        ctx.fillRect(x - wid, h - 1 - k, 1, 1);
      }
    }
  }
  if (scene.textures.exists(key)) scene.textures.remove(key);
  scene.textures.addCanvas(key, c);
}
