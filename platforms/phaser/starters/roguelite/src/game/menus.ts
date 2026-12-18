// Menus are plain DOM over the canvas: crisp text at any size, real buttons for clicks, taps and
// tests, keyboard and gamepad focus. They only report actions; the scene decides what happens.

import type { Content } from '../logic/content.ts';
import type { Profile } from '../logic/profile.ts';
import type { RunSummary } from '../logic/sim.ts';
import type { Settings } from './settings.ts';
import type { MenuKey } from './input.ts';

export type Screen = 'title' | 'roots' | 'settings' | 'pause' | 'choice' | 'summary' | 'none';

export type MenuAction =
  | { kind: 'start'; mode: string }
  | { kind: 'reroll' }
  | { kind: 'screen'; screen: Screen }
  | { kind: 'back' }
  | { kind: 'buy'; id: string }
  | { kind: 'resume' }
  | { kind: 'abandon' }
  | { kind: 'choose'; index: number }
  | { kind: 'again' }
  | { kind: 'title' }
  | { kind: 'settings'; settings: Settings }
  | { kind: 'copy-seed' };

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export class Menus {
  private readonly root: HTMLElement;
  private readonly content: Content;
  private readonly on: (a: MenuAction) => void;
  screen: Screen = 'title';
  private abandonArmed = false;
  private seedInput: HTMLInputElement;

  constructor(root: HTMLElement, content: Content, on: (a: MenuAction) => void) {
    this.root = root;
    this.content = content;
    this.on = on;
    root.innerHTML = `
      <section class="panel title" data-screen="title">
        <h1>${esc(content.title.toUpperCase())}</h1>
        <p class="tag">Descend through the roots. Fell the Blight Mother.</p>
        <div class="modes">
          ${content.modes.map((m, i) => `<button type="button" class="${i === 0 ? 'big primary' : 'big'}" data-act="start" data-mode="${m.id}" title="${esc(m.text)}">${esc(m.name)}<small>${esc(m.text)}</small></button>`).join('')}
        </div>
        <div class="seedrow">
          <label for="seed">Seed</label>
          <input id="seed" inputmode="numeric" autocomplete="off" spellcheck="false" maxlength="10" title="Same seed, same floors and foes">
          <button type="button" data-act="reroll" title="New random seed" aria-label="New random seed">&#x21bb;</button>
        </div>
        <div class="row">
          <button type="button" data-act="roots" data-v="roots-btn" title="Spend banked amber on lasting unlocks"></button>
          <button type="button" data-act="settings" title="Volume, motion, colour cues">Settings</button>
        </div>
        <p class="records" data-v="records"></p>
      </section>
      <section class="panel" data-screen="roots">
        <h2>Roots <small data-v="bank"></small></h2>
        <div class="unlocks">
          ${content.unlocks
            .map(
              (u) => `<div class="unlock" data-id="${u.id}"><div><b>${esc(u.name)}</b><span>${esc(u.text)}</span></div>
                <button type="button" data-act="buy" data-id="${u.id}">${u.cost}</button></div>`,
            )
            .join('')}
        </div>
        <button type="button" data-act="back">Back</button>
      </section>
      <section class="panel" data-screen="settings">
        <h2>Settings</h2>
        <label class="slider">Volume <input type="range" min="0" max="100" step="5" data-set="volume"></label>
        <label class="slider">Music <input type="range" min="0" max="100" step="5" data-set="music"></label>
        <label class="check"><input type="checkbox" data-set="reducedMotion"> Reduced motion <small>no shake, flashes or slides</small></label>
        <label class="check"><input type="checkbox" data-set="colourSafe"> Colour-safe cues <small>shapes and patterns on every warning</small></label>
        <table class="keys">
          <tr><th></th><th>Keyboard</th><th>Gamepad</th><th>Touch</th></tr>
          <tr><td>Move</td><td>WASD / arrows</td><td>Left stick / d-pad</td><td>Left thumb</td></tr>
          <tr><td>Throw</td><td>Space / J (hold)</td><td>A / RT</td><td>&#x2726;</td></tr>
          <tr><td>Dash</td><td>Shift / K</td><td>B / LT</td><td>&#x00bb;</td></tr>
          <tr><td>Pause</td><td>P / Esc</td><td>Start</td><td>II</td></tr>
        </table>
        <p class="note" data-v="storage"></p>
        <button type="button" data-act="back">Back</button>
      </section>
      <section class="panel" data-screen="pause">
        <h2>Paused</h2>
        <p class="note" data-v="pause-info"></p>
        <button type="button" class="big primary" data-act="resume">Resume</button>
        <button type="button" data-act="settings">Settings</button>
        <button type="button" data-act="abandon" data-v="abandon" title="Ends the run; amber found so far is kept">Abandon run</button>
      </section>
      <section class="panel choice" data-screen="choice">
        <h2 data-v="choice-title"></h2>
        <div class="cards" data-v="cards"></div>
      </section>
      <section class="panel summary" data-screen="summary">
        <h1 data-v="sum-title"></h1>
        <p class="tag" data-v="sum-sub"></p>
        <dl class="stats" data-v="sum-stats"></dl>
        <p class="ups" data-v="sum-ups"></p>
        <div class="seedrow"><span>Seed <b data-v="sum-seed"></b></span><button type="button" data-act="copy-seed" title="Copy seed" aria-label="Copy seed">Copy</button></div>
        <div class="row">
          <button type="button" class="big primary" data-act="again" title="Same seed, same floors">Again</button>
          <button type="button" class="big" data-act="title">Title</button>
        </div>
      </section>`;
    this.seedInput = root.querySelector<HTMLInputElement>('#seed')!;
    this.seedInput.addEventListener('input', () => {
      this.seedInput.value = this.seedInput.value.replace(/\D/g, '').slice(0, 10);
    });
    root.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button[data-act]');
      if (!b || b.disabled) return;
      const act = b.dataset.act!;
      if (act === 'start') return this.on({ kind: 'start', mode: b.dataset.mode! });
      if (act === 'buy') return this.on({ kind: 'buy', id: b.dataset.id! });
      if (act === 'choose') return this.on({ kind: 'choose', index: Number(b.dataset.index) });
      if (act === 'roots' || act === 'settings') return this.on({ kind: 'screen', screen: act });
      if (act === 'abandon') {
        if (!this.abandonArmed) {
          this.abandonArmed = true;
          b.textContent = 'Really abandon?';
          b.classList.add('danger');
          return;
        }
        return this.on({ kind: 'abandon' });
      }
      this.on({ kind: act } as MenuAction);
    });
    root.addEventListener('input', (e) => {
      const el = e.target as HTMLInputElement;
      if (!el.dataset.set) return;
      this.on({ kind: 'settings', settings: this.readSettings() });
    });
    window.addEventListener('keydown', (e) => {
      if (this.screen !== 'choice') return;
      const n = Number(e.key);
      if (n >= 1 && n <= 9) this.on({ kind: 'choose', index: n - 1 });
    });
  }

  private q<T extends HTMLElement = HTMLElement>(v: string): T {
    return this.root.querySelector<T>(`[data-v="${v}"]`)!;
  }

  seed(): number | null {
    const v = Number(this.seedInput.value);
    return this.seedInput.value !== '' && Number.isInteger(v) && v > 0 && v < 2 ** 32 ? v : null;
  }

  setSeed(seed: number): void {
    this.seedInput.value = String(seed);
  }

  private readSettings(): Settings {
    const val = (k: string) => this.root.querySelector<HTMLInputElement>(`[data-set="${k}"]`)!;
    return {
      volume: Number(val('volume').value) / 100,
      music: Number(val('music').value) / 100,
      reducedMotion: val('reducedMotion').checked,
      colourSafe: val('colourSafe').checked,
    };
  }

  show(screen: Screen): void {
    this.screen = screen;
    this.root.dataset.screen = screen;
    this.abandonArmed = false;
    const ab = this.q('abandon');
    ab.textContent = 'Abandon run';
    ab.classList.remove('danger');
    if (screen !== 'none' && !(document.activeElement instanceof HTMLInputElement) && mayFocus()) {
      const items = this.visibleButtons();
      const first = items.find((b) => b.classList.contains('primary')) ?? items[0];
      first?.focus({ preventScroll: true });
    }
  }

  private visibleButtons(): HTMLElement[] {
    const sec = this.root.querySelector<HTMLElement>(`section[data-screen="${this.screen}"]`);
    if (!sec) return [];
    return Array.from(sec.querySelectorAll<HTMLElement>('button:not([disabled]), input')).filter((b) => b.offsetParent !== null);
  }

  /** Keyboard arrows / gamepad: move focus, activate, go back. */
  nav(k: MenuKey): void {
    if (this.screen === 'none') return;
    const items = this.visibleButtons();
    if (items.length === 0) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (k === 'ok') {
      const el = items[Math.max(0, i)]!;
      if (el instanceof HTMLInputElement && el.type === 'checkbox') {
        el.checked = !el.checked;
        this.on({ kind: 'settings', settings: this.readSettings() });
      } else el.click();
      return;
    }
    if (k === 'back') {
      if (this.screen === 'pause') this.on({ kind: 'resume' });
      else if (this.screen === 'roots' || this.screen === 'settings') this.on({ kind: 'back' });
      return;
    }
    const el = items[i] as HTMLInputElement | undefined;
    if (el && el.type === 'range' && (k === 'left' || k === 'right')) {
      el.value = String(Number(el.value) + (k === 'right' ? 5 : -5));
      this.on({ kind: 'settings', settings: this.readSettings() });
      return;
    }
    const d = k === 'down' || k === 'right' ? 1 : -1;
    items[(i + d + items.length) % items.length]!.focus({ preventScroll: true });
  }

  renderTitle(p: Profile, persistent: boolean): void {
    this.q('roots-btn').textContent = `Roots \u00b7 ${p.amber} amber`;
    this.q('records').textContent = p.runs > 0 ? `Runs ${p.runs} \u00b7 Wins ${p.wins} \u00b7 Deepest floor ${p.bestFloor}` : '';
    this.q('bank').textContent = `${p.amber} amber banked`;
    for (const u of this.content.unlocks) {
      const row = this.root.querySelector<HTMLElement>(`.unlock[data-id="${u.id}"]`)!;
      const b = row.querySelector<HTMLButtonElement>('button')!;
      const owned = p.unlocked.includes(u.id);
      row.classList.toggle('owned', owned);
      b.textContent = owned ? 'Owned' : `${u.cost} amber`;
      b.disabled = owned || p.amber < u.cost;
    }
    this.q('storage').textContent = persistent ? 'Progress and settings are saved in this browser.' : 'Browser storage is blocked: progress lasts until this page closes.';
  }

  renderSettings(s: Settings): void {
    const val = (k: string) => this.root.querySelector<HTMLInputElement>(`[data-set="${k}"]`)!;
    val('volume').value = String(Math.round(s.volume * 100));
    val('music').value = String(Math.round(s.music * 100));
    val('reducedMotion').checked = s.reducedMotion;
    val('colourSafe').checked = s.colourSafe;
  }

  renderPause(info: string): void {
    this.q('pause-info').textContent = info;
  }

  renderChoice(title: string, offer: { id: string; name: string; text: string; stacks: number; max: number }[]): void {
    this.q('choice-title').textContent = title;
    this.q('cards').innerHTML = offer
      .map(
        (u, i) => `<button type="button" class="card" data-act="choose" data-index="${i}" data-id="${u.id}">
          <kbd>${i + 1}</kbd><b>${esc(u.name)}</b><span>${esc(u.text)}</span><small>${u.stacks > 0 ? `have ${u.stacks}/${u.max}` : `max ${u.max}`}</small></button>`,
      )
      .join('');
  }

  renderSummary(s: RunSummary, banked: number, total: number, modeName: string): void {
    this.q('sum-title').textContent = s.result === 'won' ? 'The Blight Mother falls' : 'Your sprig withers';
    this.q('sum-sub').textContent = s.result === 'won' ? `${modeName} cleared. The roots run clean again.` : `${modeName}, floor ${s.floorReached} (${s.floorName})${s.deathBy ? `: felled by ${s.deathBy}` : ''}.`;
    const rows: [string, string][] = [
      ['Time', `${s.minutes.toFixed(1)} min`],
      ['Floor', `${s.floorReached}`],
      ['Rooms cleared', `${s.roomsCleared}`],
      ['Foes felled', `${s.kills}`],
      ['Hearts lost', `${s.damageTaken}`],
      ['Amber banked', `+${banked} (now ${total})`],
    ];
    this.q('sum-stats').innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('');
    this.q('sum-ups').textContent = s.upgrades.length ? s.upgrades.map((u) => (u.stacks > 1 ? `${u.name} \u00d7${u.stacks}` : u.name)).join(' \u00b7 ') : 'No upgrades taken.';
    this.q('sum-seed').textContent = String(s.seed);
  }
}

/** A framed game (the Studio play frame) may not move focus before the player's first click;
 * the browser refuses and logs a violation. Top-level pages always may. */
function mayFocus(): boolean {
  return window.self === window.top || !!(navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive;
}
