// The control panel is plain DOM: dense, readable at phone size, real buttons for real clicks
// and taps. Rows come from the economy, so adding a good or an ingredient in economy.json adds
// its controls. The panel only reports clicks; the scene decides what they do.

import type { Economy } from '../logic/economy.ts';
import type { Phase } from '../logic/sim.ts';
import type { Speed } from '../logic/time.ts';

export type UiAction =
  | { kind: 'buy'; id: string }
  | { kind: 'bake'; id: string }
  | { kind: 'price'; id: string; delta: number }
  | { kind: 'main' }
  | { kind: 'speed'; speed: Speed }
  | { kind: 'save' }
  | { kind: 'load' }
  | { kind: 'new' }
  | { kind: 'restart' }
  | { kind: 'mute' };

export interface PanelView {
  screen: 'title' | 'game';
  phase: Phase | null;
  day: number;
  days: number;
  clock: string;
  cash: number;
  rep: number;
  speed: Speed;
  stock: Record<string, number>;
  shelf: Record<string, number>;
  inOven: Record<string, number>;
  prices: Record<string, number>;
  canBuy: Record<string, boolean>;
  canBake: Record<string, boolean>;
  message: string;
  save: { day: number; phase: string } | null;
  muted: boolean;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export class Panel {
  private readonly root: HTMLElement;
  private readonly eco: Economy;
  private last = '';
  private readonly q = new Map<string, HTMLElement>();

  constructor(root: HTMLElement, eco: Economy, onAction: (a: UiAction) => void) {
    this.root = root;
    this.eco = eco;
    const uses = (u: Record<string, number>) =>
      Object.entries(u)
        .map(([k, n]) => `${n} ${esc(eco.ingredients.find((i) => i.id === k)?.name.toLowerCase() ?? k)}`)
        .join(' + ');
    root.innerHTML = `
      <section class="title-menu" data-show="title">
        <h1>${esc(eco.name)}</h1>
        <p>A tiny bakery. ${eco.days} days to make it pay.</p>
        <button type="button" class="big" data-act="new">New game</button>
        <button type="button" class="big" data-act="load" data-role="continue">Continue</button>
        <p class="hint">Buy flour in the morning, bake, set prices, open the shop.<br>Keys: Space pause · 1 / 2 speed · Enter next · S save</p>
      </section>
      <header class="stats" data-show="game">
        <div><span>Day</span><b data-v="day"></b></div>
        <div><span>Time</span><b data-v="clock"></b></div>
        <div><span>Cash</span><b data-v="cash"></b></div>
        <div><span>Rep</span><b data-v="rep"></b></div>
      </header>
      <div class="controls" data-show="game">
        <button type="button" data-act="speed" data-speed="0" title="Pause (Space)" aria-label="Pause">&#10074;&#10074;</button>
        <button type="button" data-act="speed" data-speed="1" title="Normal speed (1)">1x</button>
        <button type="button" data-act="speed" data-speed="2" title="Fast (2)">2x</button>
        <span class="gap"></span>
        <button type="button" data-act="save" title="Save to this browser (S)">Save</button>
        <button type="button" data-act="load" title="Load the saved game (L)">Load</button>
        <button type="button" data-act="restart" title="Start over">New</button>
        <button type="button" data-act="mute" title="Sound on/off (M)" data-v="mute">&#9835;</button>
      </div>
      <section class="block" data-show="game">
        <h2>Supplier <small>mornings only</small></h2>
        ${eco.ingredients
          .map(
            (i) => `<div class="row">
              <span class="name">${esc(i.name)}</span><b class="num" data-v="stock-${i.id}"></b>
              <button type="button" data-act="buy" data-id="${i.id}" title="Buy ${i.pack} ${esc(i.name.toLowerCase())} for ${i.packCost}¢">+${i.pack} · ${i.packCost}¢</button>
            </div>`,
          )
          .join('')}
      </section>
      <section class="block" data-show="game">
        <h2>Bake &amp; sell <small>shelf · oven · price</small></h2>
        ${eco.goods
          .map(
            (g) => `<div class="row good">
              <span class="name" title="${esc(g.name)}: ${uses(g.uses)}, ${g.bakeTicks} ticks">${esc(g.name)}</span>
              <b class="num" data-v="shelf-${g.id}" title="on the shelf"></b>
              <b class="num dim" data-v="oven-${g.id}" title="in or waiting for the oven"></b>
              <button type="button" data-act="bake" data-id="${g.id}" title="Bake one: ${uses(g.uses)}">Bake</button>
              <span class="price">
                <button type="button" data-act="price" data-id="${g.id}" data-delta="-1" aria-label="${esc(g.name)} price down">&minus;</button>
                <b data-v="price-${g.id}"></b>
                <button type="button" data-act="price" data-id="${g.id}" data-delta="1" aria-label="${esc(g.name)} price up">+</button>
              </span>
            </div>`,
          )
          .join('')}
      </section>
      <div class="msg" role="status" data-v="msg" data-show="game"></div>
      <button type="button" class="big main" data-act="main" data-show="game" data-v="main"></button>`;
    for (const el of Array.from(root.querySelectorAll<HTMLElement>('[data-v]'))) this.q.set(el.dataset.v!, el);
    root.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
      if (!b || b.disabled) return;
      const id = b.dataset.id ?? '';
      switch (b.dataset.act) {
        case 'buy':
          return onAction({ kind: 'buy', id });
        case 'bake':
          return onAction({ kind: 'bake', id });
        case 'price':
          return onAction({ kind: 'price', id, delta: Number(b.dataset.delta) });
        case 'speed':
          return onAction({ kind: 'speed', speed: Number(b.dataset.speed) as Speed });
        case 'main':
        case 'save':
        case 'load':
        case 'new':
        case 'restart':
        case 'mute':
          return onAction({ kind: b.dataset.act } as UiAction);
      }
    });
  }

  private set(key: string, text: string): void {
    const el = this.q.get(key);
    if (el && el.textContent !== text) el.textContent = text;
  }

  render(v: PanelView): void {
    const key = JSON.stringify(v);
    if (key === this.last) return;
    this.last = key;
    this.root.dataset.screen = v.screen;
    this.root.dataset.phase = v.phase ?? '';
    const cont = this.root.querySelector<HTMLButtonElement>('[data-role="continue"]')!;
    cont.hidden = v.save === null;
    if (v.save) cont.textContent = `Continue (day ${v.save.day}, ${v.save.phase})`;
    if (v.screen === 'title') return;
    this.set('day', `${v.day}/${v.days}`);
    this.set('clock', v.clock);
    this.set('cash', `${v.cash}¢`);
    this.set('rep', String(v.rep));
    this.set('mute', v.muted ? '\u{1F507}' : '\u266B');
    for (const i of this.eco.ingredients) this.set(`stock-${i.id}`, String(v.stock[i.id] ?? 0));
    for (const g of this.eco.goods) {
      this.set(`shelf-${g.id}`, String(v.shelf[g.id] ?? 0));
      this.set(`oven-${g.id}`, v.inOven[g.id] ? `+${v.inOven[g.id]}` : '');
      this.set(`price-${g.id}`, `${v.prices[g.id] ?? 0}¢`);
    }
    for (const b of Array.from(this.root.querySelectorAll<HTMLButtonElement>('button[data-act="buy"]'))) b.disabled = !v.canBuy[b.dataset.id!];
    for (const b of Array.from(this.root.querySelectorAll<HTMLButtonElement>('button[data-act="bake"]'))) b.disabled = !v.canBake[b.dataset.id!];
    for (const b of Array.from(this.root.querySelectorAll<HTMLButtonElement>('button[data-act="price"]'))) b.disabled = v.phase === 'ended' || v.phase === 'evening';
    for (const b of Array.from(this.root.querySelectorAll<HTMLButtonElement>('button[data-act="speed"]'))) {
      b.classList.toggle('on', Number(b.dataset.speed) === v.speed);
      b.disabled = v.phase !== 'open';
    }
    this.root.querySelector<HTMLButtonElement>('button[data-act="save"]')!.disabled = v.phase === 'ended';
    this.root.querySelector<HTMLButtonElement>('button[data-act="load"]:not([data-role])')!.disabled = v.save === null;
    const main = this.q.get('main') as HTMLButtonElement;
    const label = { morning: 'Open the shop \u25B6', open: 'Shop is open\u2026', evening: v.day >= v.days ? 'See rating \u25B6' : 'Next day \u25B6', ended: 'Play again \u21BB' }[v.phase ?? 'morning'];
    if (main.textContent !== label) main.textContent = label;
    main.disabled = v.phase === 'open';
    this.set('msg', v.message);
  }
}
