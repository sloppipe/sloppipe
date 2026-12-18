// Every image is drawn here at boot with the 2D canvas API: no image files. Textures are drawn at
// twice their display size so they stay crisp. Each foe is a small drawing function keyed by its
// content id; a foe without one gets a generic sea blob tinted from its id, so new foes in
// content/enemies.json show up before anyone draws them.

import Phaser from 'phaser';
import { fnv1a } from '../logic/rng.ts';

export const D = 2;

type Ctx = CanvasRenderingContext2D;

function add(scene: Phaser.Scene, key: string, w: number, h: number, draw: (ctx: Ctx) => void): void {
  if (scene.textures.exists(key)) return;
  const c = document.createElement('canvas');
  c.width = w * D;
  c.height = h * D;
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('2D canvas unavailable');
  ctx.scale(D, D);
  draw(ctx);
  scene.textures.addCanvas(key, c);
}

function circle(ctx: Ctx, x: number, y: number, r: number, fill: string): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}
function ellipse(ctx: Ctx, x: number, y: number, rx: number, ry: number, fill: string, rot = 0): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, rot, 0, Math.PI * 2);
  ctx.fill();
}
function eyes(ctx: Ctx, x: number, y: number, gap: number, r: number, white = '#fff4d6', pupil = '#14121c'): void {
  circle(ctx, x - gap, y, r, white);
  circle(ctx, x + gap, y, r, white);
  circle(ctx, x - gap - r * 0.25, y + r * 0.15, r * 0.5, pupil);
  circle(ctx, x + gap - r * 0.25, y + r * 0.15, r * 0.5, pupil);
}
function poly(ctx: Ctx, pts: number[], fill: string): void {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.moveTo(pts[0]!, pts[1]!);
  for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i]!, pts[i + 1]!);
  ctx.closePath();
  ctx.fill();
}
function stroke(ctx: Ctx, color: string, width: number, path: (ctx: Ctx) => void): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.beginPath();
  path(ctx);
  ctx.stroke();
}
function tentacles(ctx: Ctx, x: number, y: number, n: number, spread: number, len: number, color: string, width: number): void {
  for (let i = 0; i < n; i++) {
    const dx = (i / (n - 1) - 0.5) * spread;
    stroke(ctx, color, width, (c) => {
      c.moveTo(x + dx, y);
      c.bezierCurveTo(x + dx * 1.3 - 6, y + len * 0.4, x + dx * 1.5 + 6, y + len * 0.7, x + dx * 1.6, y + len);
    });
  }
}

/** Display size of each foe sprite, by role. */
export const SIZE = { fight: 100, elite: 132, boss: 160 } as const;

const FOES: Record<string, (ctx: Ctx, s: number) => void> = {
  'rust-crab': (c, s) => {
    const k = s / 96;
    c.scale(k, k);
    stroke(c, '#8f3b22', 5, (p) => {
      for (const side of [-1, 1])
        for (let i = 0; i < 3; i++) {
          p.moveTo(48 + side * 20, 64 + i * 4);
          p.lineTo(48 + side * 38, 76 + i * 6);
        }
    });
    ellipse(c, 48, 60, 30, 20, '#c4552e');
    ellipse(c, 48, 54, 24, 11, '#e07a45');
    for (const side of [-1, 1]) {
      ellipse(c, 48 + side * 34, 36, 12, 9, '#c4552e', side * 0.5);
      poly(c, [48 + side * 34, 30, 48 + side * 46, 24, 48 + side * 40, 36], '#7a2b17');
    }
    stroke(c, '#c4552e', 3, (p) => {
      p.moveTo(40, 46);
      p.lineTo(38, 34);
      p.moveTo(56, 46);
      p.lineTo(58, 34);
    });
    eyes(c, 48, 33, 10, 5);
    for (let i = 0; i < 6; i++) circle(c, 34 + i * 6, 64 + (i % 2) * 3, 1.6, '#8a6a3a');
  },
  'gale-gull': (c, s) => {
    const k = s / 96;
    c.scale(k, k);
    poly(c, [48, 44, 6, 26, 20, 46], '#dfe6ee');
    poly(c, [48, 44, 90, 26, 76, 46], '#dfe6ee');
    poly(c, [8, 26, 18, 30, 14, 36], '#5d6470');
    poly(c, [88, 26, 78, 30, 82, 36], '#5d6470');
    ellipse(c, 48, 52, 16, 13, '#f4f6f8');
    circle(c, 48, 36, 10, '#f4f6f8');
    poly(c, [44, 40, 52, 40, 48, 52], '#f0b23a');
    eyes(c, 48, 34, 5, 3);
    poly(c, [40, 64, 48, 74, 56, 64], '#d1d7de');
  },
  'spiny-urchin': (c, s) => {
    const k = s / 96;
    c.scale(k, k);
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2;
      stroke(c, '#3a1f4e', 3, (p) => {
        p.moveTo(48 + Math.cos(a) * 18, 54 + Math.sin(a) * 18);
        p.lineTo(48 + Math.cos(a) * 40, 54 + Math.sin(a) * 36);
      });
    }
    circle(c, 48, 54, 24, '#5a3175');
    circle(c, 44, 48, 12, '#7a4c96');
    eyes(c, 48, 52, 8, 5);
  },
  'moon-jelly': (c, s) => {
    const k = s / 96;
    c.scale(k, k);
    tentacles(c, 48, 50, 5, 34, 40, 'rgba(190,220,255,0.7)', 2.5);
    c.globalAlpha = 0.85;
    ellipse(c, 48, 42, 28, 20, '#a9d3ff');
    c.globalAlpha = 1;
    ellipse(c, 48, 36, 18, 9, '#e2f1ff');
    for (const dx of [-10, 0, 10]) circle(c, 48 + dx, 44, 3.5, '#f6c2ff');
    eyes(c, 48, 40, 7, 3);
  },
  'lantern-eel': (c, s) => {
    const k = s / 96;
    c.scale(k, k);
    stroke(c, '#1f4a52', 16, (p) => {
      p.moveTo(12, 84);
      p.bezierCurveTo(30, 40, 70, 90, 66, 42);
    });
    stroke(c, '#2f6f78', 8, (p) => {
      p.moveTo(14, 82);
      p.bezierCurveTo(30, 42, 70, 88, 66, 44);
    });
    ellipse(c, 68, 36, 16, 12, '#2f6f78', -0.4);
    poly(c, [76, 40, 92, 46, 76, 48], '#1f4a52');
    stroke(c, '#2f6f78', 2, (p) => {
      p.moveTo(64, 26);
      p.quadraticCurveTo(70, 8, 82, 12);
    });
    circle(c, 82, 12, 7, 'rgba(255,240,140,0.35)');
    circle(c, 82, 12, 4, '#fff08a');
    eyes(c, 68, 32, 5, 3.5, '#d7fff0');
  },
  'wreck-warden': (c, s) => {
    const k = s / 96;
    c.scale(k, k);
    poly(c, [20, 90, 26, 40, 48, 26, 70, 40, 76, 90], '#4a3b30');
    poly(c, [26, 90, 30, 46, 48, 34, 66, 46, 70, 90], '#6b5644');
    for (let i = 0; i < 4; i++) c.fillRect(30, 52 + i * 9, 36, 2);
    stroke(c, '#7d8a8c', 4, (p) => {
      p.moveTo(76, 50);
      p.lineTo(88, 74);
    });
    poly(c, [80, 70, 94, 76, 86, 88], '#7d8a8c');
    stroke(c, '#7d8a8c', 3, (p) => {
      p.moveTo(20, 50);
      p.lineTo(8, 62);
    });
    for (const [x, y] of [[32, 60], [62, 70], [40, 80], [58, 50]]) circle(c, x!, y!, 3, '#c9bfa6');
    circle(c, 48, 22, 13, '#6b5644');
    circle(c, 44, 20, 4, '#ffb347');
    circle(c, 53, 20, 4, '#ffb347');
  },
  'kelp-wraith': (c, s) => {
    const k = s / 96;
    c.scale(k, k);
    for (let i = 0; i < 7; i++)
      stroke(c, i % 2 ? '#3f7a3a' : '#2c5a2a', 6, (p) => {
        p.moveTo(30 + i * 6, 92);
        p.bezierCurveTo(20 + i * 8, 60, 40 + i * 3, 40, 34 + i * 5, 18);
      });
    ellipse(c, 48, 30, 14, 16, '#24461f');
    eyes(c, 48, 30, 6, 3.5, '#d6ff8a');
  },
  'siren-shell': (c, s) => {
    const k = s / 96;
    c.scale(k, k);
    ellipse(c, 48, 66, 36, 18, '#e9b8c8');
    for (let i = 0; i < 7; i++)
      stroke(c, '#c98aa0', 2, (p) => {
        p.moveTo(48, 80);
        p.lineTo(16 + i * 11, 52);
      });
    ellipse(c, 48, 42, 30, 12, '#f2cbd7');
    circle(c, 48, 56, 9, '#fff6e8');
    eyes(c, 48, 50, 14, 4);
    ctxNotes(c);
  },
  'barnacle-brute': (c, s) => {
    const k = s / 96;
    c.scale(k, k);
    ellipse(c, 48, 58, 36, 30, '#5b6670');
    for (const [x, y, r] of [[28, 44, 7], [60, 38, 8], [70, 62, 6], [36, 70, 7], [52, 74, 5], [44, 52, 5]]) {
      circle(c, x!, y!, r!, '#c9c3b2');
      circle(c, x!, y!, r! * 0.45, '#3a3f45');
    }
    ellipse(c, 14, 70, 10, 14, '#5b6670');
    ellipse(c, 82, 70, 10, 14, '#5b6670');
    eyes(c, 48, 36, 9, 4, '#ffd27a');
  },
  'ink-squid': (c, s) => {
    const k = s / 96;
    c.scale(k, k);
    tentacles(c, 48, 56, 6, 40, 34, '#7b3e8c', 4);
    poly(c, [48, 6, 30, 46, 66, 46], '#9a52ad');
    ellipse(c, 48, 52, 20, 12, '#9a52ad');
    eyes(c, 48, 46, 8, 5);
  },
  'ink-matron': (c, s) => {
    const k = s / 96;
    c.scale(k, k);
    tentacles(c, 48, 58, 8, 70, 36, '#4f2470', 5);
    ellipse(c, 48, 38, 30, 26, '#6a2f91');
    ellipse(c, 48, 30, 22, 12, '#8441b0');
    for (const dx of [-14, 0, 14]) circle(c, 48 + dx, 14, 4, '#e8c2ff');
    eyes(c, 48, 42, 12, 6, '#ffe39a');
  },
  'drowned-admiral': (c, s) => {
    const k = s / 96;
    c.scale(k, k);
    c.globalAlpha = 0.9;
    poly(c, [22, 94, 30, 40, 66, 40, 74, 94], '#25415a');
    c.globalAlpha = 1;
    for (let i = 0; i < 3; i++) c.fillRect(42, 50 + i * 10, 12, 3);
    poly(c, [30, 40, 22, 46, 30, 52], '#c9a646');
    poly(c, [66, 40, 74, 46, 66, 52], '#c9a646');
    circle(c, 48, 30, 13, '#a8d4cc');
    poly(c, [26, 22, 48, 6, 70, 22, 48, 18], '#1a2433');
    circle(c, 48, 12, 3, '#c9a646');
    circle(c, 43, 30, 3, '#203040');
    circle(c, 53, 30, 3, '#203040');
    stroke(c, '#203040', 1.5, (p) => {
      p.moveTo(42, 38);
      p.lineTo(54, 38);
    });
  },
  'storm-ray': (c, s) => {
    const k = s / 96;
    c.scale(k, k);
    poly(c, [48, 26, 92, 50, 48, 70, 4, 50], '#3c5a86');
    poly(c, [48, 32, 80, 50, 48, 62, 16, 50], '#5677aa');
    stroke(c, '#3c5a86', 3, (p) => {
      p.moveTo(48, 68);
      p.lineTo(48, 92);
    });
    poly(c, [56, 30, 50, 46, 58, 46, 50, 62, 64, 40, 56, 40], '#ffe46b');
    eyes(c, 48, 44, 9, 3);
  },
  'brine-hag': (c, s) => {
    const k = s / 96;
    c.scale(k, k);
    poly(c, [24, 94, 34, 36, 62, 36, 72, 94], '#3e5a4a');
    circle(c, 48, 30, 14, '#7fa58a');
    poly(c, [30, 24, 48, 8, 66, 24], '#2c3f33');
    poly(c, [48, 30, 44, 40, 52, 40], '#5c8068');
    eyes(c, 48, 27, 6, 3, '#e8ffb0');
    stroke(c, '#7fa58a', 3, (p) => {
      p.moveTo(66, 52);
      p.lineTo(84, 40);
    });
    circle(c, 86, 38, 6, 'rgba(160,255,200,0.6)');
  },
  'ghost-crew': (c, s) => {
    const k = s / 96;
    c.scale(k, k);
    c.globalAlpha = 0.8;
    poly(c, [30, 90, 34, 40, 62, 40, 66, 90, 58, 82, 48, 92, 38, 82], '#bfe3e0');
    circle(c, 48, 34, 14, '#d8f2ef');
    c.globalAlpha = 1;
    c.fillStyle = '#b33a3a';
    c.fillRect(34, 24, 28, 6);
    circle(c, 43, 35, 3.5, '#2a3a40');
    circle(c, 53, 35, 3.5, '#2a3a40');
    stroke(c, '#c7c7c7', 3, (p) => {
      p.moveTo(66, 56);
      p.lineTo(86, 40);
    });
  },
  'whirl-imp': (c, s) => {
    const k = s / 96;
    c.scale(k, k);
    for (let i = 0; i < 4; i++)
      stroke(c, `rgba(140,210,230,${0.3 + i * 0.15})`, 4, (p) => {
        p.ellipse(48, 70 - i * 10, 30 - i * 6, 8, 0, 0, Math.PI * 2);
      });
    circle(c, 48, 30, 14, '#6fc2d8');
    poly(c, [36, 22, 30, 8, 42, 18], '#4a9ab0');
    poly(c, [60, 22, 66, 8, 54, 18], '#4a9ab0');
    eyes(c, 48, 30, 6, 4);
  },
  'thunder-turtle': (c, s) => {
    const k = s / 96;
    c.scale(k, k);
    ellipse(c, 48, 60, 40, 24, '#3d5a3a');
    for (let i = 0; i < 5; i++) poly(c, [16 + i * 14, 58, 24 + i * 14, 40, 32 + i * 14, 58], '#57804f');
    ellipse(c, 88, 64, 9, 7, '#6f8a5e');
    eyes(c, 90, 62, 0.1, 2.5, '#fff6c0');
    for (const x of [24, 40, 58, 72]) ellipse(c, x, 82, 6, 8, '#6f8a5e');
    poly(c, [44, 14, 38, 30, 46, 30, 40, 44, 54, 24, 46, 24], '#ffe46b');
  },
  'maelstrom-heart': (c, s) => {
    const k = s / 96;
    c.scale(k, k);
    for (let i = 0; i < 6; i++)
      stroke(c, i % 2 ? '#1d4f6e' : '#2d7096', 5, (p) => {
        p.ellipse(48, 50, 44 - i * 6, 36 - i * 5, i * 0.3, 0.2, Math.PI * 1.7);
      });
    circle(c, 48, 50, 14, '#0c1a26');
    circle(c, 48, 50, 9, '#c94a4a');
    circle(c, 46, 48, 3, '#ffd0d0');
  },
};

/** A little drawn music note (the siren sings). */
function ctxNotes(c: Ctx): void {
  ellipse(c, 76, 30, 4, 3, '#ffe0ec', -0.4);
  stroke(c, '#ffe0ec', 1.6, (p) => {
    p.moveTo(79.5, 29);
    p.lineTo(79.5, 16);
    p.lineTo(86, 19);
  });
}

function blob(c: Ctx, s: number, id: string): void {
  const h = parseInt(fnv1a(id).slice(0, 6), 16);
  const hue = h % 360;
  ellipse(c, s / 2, s * 0.58, s * 0.36, s * 0.3, `hsl(${hue} 45% 45%)`);
  ellipse(c, s / 2, s * 0.5, s * 0.24, s * 0.14, `hsl(${hue} 55% 62%)`);
  eyes(c, s / 2, s * 0.52, s * 0.09, s * 0.05);
}

export function foeKey(id: string): string {
  return `foe-${id}`;
}

/** Draw every foe in content (and a blob for any without a drawing). */
export function makeTextures(scene: Phaser.Scene, foes: { id: string; size: number }[]): void {
  for (const f of foes)
    add(scene, foeKey(f.id), f.size, f.size, (c) => {
      const draw = FOES[f.id];
      if (draw) draw(c, f.size);
      else blob(c, f.size, f.id);
    });

  // The Tidewright: a hooded sea-witch with a lantern staff, standing in her skiff.
  add(scene, 'player', 120, 140, (c) => {
    poly(c, [8, 112, 112, 112, 100, 132, 20, 132], '#6b4a2e');
    c.fillStyle = '#4e341f';
    c.fillRect(14, 112, 92, 4);
    poly(c, [44, 112, 50, 54, 74, 54, 82, 112], '#1f5a6e');
    poly(c, [50, 112, 54, 64, 70, 64, 76, 112], '#2a7790');
    circle(c, 62, 46, 13, '#1f5a6e');
    circle(c, 63, 48, 8, '#f1d2b0');
    circle(c, 60, 47, 1.6, '#1c1a24');
    circle(c, 66, 47, 1.6, '#1c1a24');
    poly(c, [49, 44, 62, 22, 75, 44], '#1f5a6e');
    stroke(c, '#8a6038', 3, (p) => {
      p.moveTo(86, 112);
      p.lineTo(92, 28);
    });
    circle(c, 92, 24, 10, 'rgba(140,255,230,0.25)');
    circle(c, 92, 24, 5, '#9ff7e0');
    stroke(c, '#f1d2b0', 4, (p) => {
      p.moveTo(74, 70);
      p.lineTo(88, 66);
    });
  });
  add(scene, 'spray', 8, 8, (c) => circle(c, 4, 4, 3.5, '#ffffff'));
}

/** Sky, sea and light per act (0..2). */
export const PALETTES = [
  { skyTop: '#2a5d86', skyLow: '#f3b77a', sea: '#1d6f86', seaDeep: '#0f3f57', foam: '#cdeff2', sun: '#ffe2a0' },
  { skyTop: '#123c3a', skyLow: '#4f8a6a', sea: '#1a4f45', seaDeep: '#0b2a26', foam: '#a9e2c4', sun: '#d9ffb8' },
  { skyTop: '#16132a', skyLow: '#55406e', sea: '#22284a', seaDeep: '#0d0f22', foam: '#c6c3ff', sun: '#f6e9ff' },
] as const;

/** A full backdrop texture for an act: sky gradient, sun, clouds, sea bands. Seeded detail. */
export function paintBackdrop(scene: Phaser.Scene, key: string, palette: number, w: number, h: number): void {
  if (scene.textures.exists(key)) scene.textures.remove(key);
  const p = PALETTES[palette] ?? PALETTES[0];
  add(scene, key, w, h, (c) => {
    const g = c.createLinearGradient(0, 0, 0, h * 0.46);
    g.addColorStop(0, p.skyTop);
    g.addColorStop(1, p.skyLow);
    c.fillStyle = g;
    c.fillRect(0, 0, w, h * 0.46);
    circle(c, w * 0.72, h * 0.17, 40, p.sun);
    c.globalAlpha = 0.25;
    circle(c, w * 0.72, h * 0.17, 62, p.sun);
    c.globalAlpha = 0.5;
    for (let i = 0; i < 6; i++) ellipse(c, (i * 197 + 80) % w, 50 + ((i * 53) % 80), 60 + (i % 3) * 20, 10, '#ffffff');
    c.globalAlpha = 1;
    const s = c.createLinearGradient(0, h * 0.46, 0, h);
    s.addColorStop(0, p.sea);
    s.addColorStop(1, p.seaDeep);
    c.fillStyle = s;
    c.fillRect(0, h * 0.46, w, h * 0.54);
    c.globalAlpha = 0.35;
    for (let r = 0; r < 9; r++)
      stroke(c, p.foam, 2, (q) => {
        const y = h * 0.48 + r * r * 3.6;
        for (let x = (r * 37) % 60; x < w; x += 60 + r * 6) {
          q.moveTo(x, y);
          q.quadraticCurveTo(x + 12, y - 4, x + 24, y);
        }
      });
    c.globalAlpha = 1;
  });
}
