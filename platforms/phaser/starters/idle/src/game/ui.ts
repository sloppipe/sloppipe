// The DOM layer: everything you read and press. Real buttons (crisp, tappable, focusable, testable
// by selector) over and beside the Phaser stage. Every button maps to one session action; nothing
// here changes the game any other way.
//
// Phone portrait first: the stage on top, the goal under it, then tabs and a thumb-sized list.
// Wide screens put the list beside the stage. Buttons that cannot act yet stay focusable and
// say why with a "nope" sound, so keyboard focus never jumps.

import { goalText, unlockText, type Content } from '../logic/content.ts';
import { duration, fmt } from '../logic/num.ts';
import {
  finaleOpen,
  isUnlocked,
  marginalRate,
  offeredUpgrades,
  pendingStars,
  production,
  progress,
  quote,
  visibleGens,
  type Action,
  type BuyAmount,
} from '../logic/rules.ts';
import type { Session, Tab } from './session.ts';

const TABS: [Tab, string, string][] = [
  ['meadow', 'Meadow', 'Creatures that gather glow'],
  ['upgrades', 'Upgrades', 'Upgrades for this night'],
  ['stars', 'Stars', 'Release the light, spend stars'],
  ['goals', 'Goals', 'The goal chain'],
];
const AMOUNTS: BuyAmount[] = [1, 10, 'max'];
const STAR = '\u2605';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const GEAR =
  '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="M19.4 13a7.7 7.7 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7.4 7.4 0 0 0-1.7-1L15 3.5h-4l-.3 2.5a7.4 7.4 0 0 0-1.7 1l-2.4-1-2 3.4 2 1.6a7.7 7.7 0 0 0 0 2l-2 1.6 2 3.4 2.4-1a7.4 7.4 0 0 0 1.7 1l.3 2.5h4l.3-2.5a7.4 7.4 0 0 0 1.7-1l2.4 1 2-3.4zM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z" transform="translate(-1 0)"/></svg>';

export interface UiHooks {
  /** Play a sound for a UI moment that is not a game event. */
  sfx(name: 'ui' | 'nope'): void;
  /** Settings changed (sound, music, motion). */
  settingsChanged(): void;
}

export class Ui {
  private readonly s: Session;
  private readonly c: Content;
  private readonly hooks: UiHooks;
  private readonly root: HTMLElement;
  private readonly overlay: HTMLElement;
  private readonly panel: HTMLElement;
  private shape = '';
  private dialogShape = '';
  /** The tutorial's current target, for tests and the pulse. */
  tutorial: string | null = null;
  importError = '';

  constructor(session: Session, hooks: UiHooks) {
    this.s = session;
    this.c = session.content;
    this.hooks = hooks;
    this.root = document.getElementById('app')!;
    this.overlay = document.getElementById('overlay')!;
    this.panel = document.getElementById('panel')!;
    document.getElementById('top')!.innerHTML = `
      <div class="balance"><b data-f="glow">0</b><span>glow</span></div>
      <div class="rate" data-f="rate" title="Glow per second"></div>
      <div class="stars" data-f="stars" title="Stars (unspent)"></div>
      <button type="button" class="icon" data-act="settings" aria-label="Settings" title="Settings, saves">${GEAR}</button>`;
    document.getElementById('tabs')!.innerHTML = TABS.map(
      ([id, label, tip]) => `<button type="button" role="tab" data-act="tab" data-tab="${id}" title="${tip}">${label}<i data-f="badge-${id}"></i></button>`,
    ).join('');
    this.root.addEventListener('click', (e) => this.onClick(e));
    this.overlay.addEventListener('click', (e) => this.onClick(e));
    const gather = document.getElementById('gather')!;
    // Pointer taps gather on press (no click delay, several fingers at once); a keyboard "click"
    // on the focused button (detail 0) gathers too.
    gather.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.do({ t: 'tap' });
    });
    gather.addEventListener('click', (e) => {
      if ((e as MouseEvent).detail === 0) this.do({ t: 'tap' });
    });
    window.addEventListener('keydown', (e) => this.onKey(e));
  }

  private do(a: Action): void {
    const ev = this.s.run(a);
    if (ev.some((x) => x.e === 'nope')) this.hooks.sfx('nope');
    this.refresh();
  }

  private onKey(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const el = document.activeElement as HTMLElement | null;
    const typing = !!el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT');
    if (this.s.dialog) {
      if (e.key === 'Escape') {
        e.preventDefault();
        this.close();
      }
      return;
    }
    if (typing) return;
    const onButton = !!el && el.tagName === 'BUTTON' && el.id !== 'gather';
    if ((e.key === ' ' && !onButton) || e.key === 'g' || e.key === 'G') {
      e.preventDefault();
      if (!e.repeat) this.do({ t: 'tap' });
    } else if (/^[1-9]$/.test(e.key)) {
      const g = visibleGens(this.c, this.s.state)[Number(e.key) - 1];
      if (g) this.do({ t: 'buy', gen: g.id, n: this.s.buy });
    } else if (e.key === 'x' || e.key === 'X') {
      this.s.buy = AMOUNTS[(AMOUNTS.indexOf(this.s.buy) + 1) % AMOUNTS.length]!;
      this.hooks.sfx('ui');
      this.refresh();
    } else if (e.key === 'u' || e.key === 'U') {
      const u = offeredUpgrades(this.c, this.s.state).find((x) => x.cost <= this.s.state.glow);
      if (u) this.do({ t: 'upgrade', id: u.id });
      else this.hooks.sfx('nope');
    } else if (e.key === 'm' || e.key === 'M') {
      const on = !(this.s.settings.sound || this.s.settings.music);
      this.s.setSettings({ sound: on, music: on });
      this.hooks.settingsChanged();
      this.refresh();
    } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && el?.getAttribute('role') === 'tab') {
      e.preventDefault();
      const i = TABS.findIndex(([id]) => id === this.s.tab);
      const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length]![0];
      this.s.tab = next;
      this.refresh();
      (document.querySelector(`[data-act="tab"][data-tab="${next}"]`) as HTMLElement | null)?.focus();
    }
  }

  private close(): void {
    if (this.s.dialog === 'away') this.s.awayReport = null;
    this.s.dialog = null;
    this.importError = '';
    this.refresh();
    (document.getElementById('gather') as HTMLElement | null)?.focus({ preventScroll: true });
  }

  private onClick(e: Event): void {
    const b = (e.target as HTMLElement).closest('[data-act]') as HTMLElement | null;
    if (!b || b.id === 'gather') return;
    const d = b.dataset;
    const off = b.getAttribute('aria-disabled') === 'true';
    switch (d.act) {
      case 'tab':
        this.s.tab = d.tab as Tab;
        this.hooks.sfx('ui');
        break;
      case 'amount':
        this.s.buy = d.n === 'max' ? 'max' : (Number(d.n) as BuyAmount);
        this.hooks.sfx('ui');
        break;
      case 'buy':
        return this.do({ t: 'buy', gen: d.gen!, n: this.s.buy });
      case 'upgrade':
        return this.do({ t: 'upgrade', id: d.id! });
      case 'perk':
        return this.do({ t: 'perk', id: d.id! });
      case 'finale':
        return this.do({ t: 'finale' });
      case 'ask-release':
        if (off) return this.hooks.sfx('nope');
        this.s.dialog = 'release';
        this.hooks.sfx('ui');
        break;
      case 'release':
        this.s.dialog = null;
        return this.do({ t: 'release' });
      case 'settings':
        this.s.dialog = 'settings';
        this.hooks.sfx('ui');
        break;
      case 'toggle': {
        const k = d.k as 'sound' | 'music' | 'reducedMotion';
        this.s.setSettings({ [k]: !this.s.settings[k] });
        this.hooks.settingsChanged();
        this.hooks.sfx('ui');
        break;
      }
      case 'copy': {
        const t = (this.overlay.querySelector('[data-f="export"]') as HTMLTextAreaElement | null)?.value ?? '';
        void navigator.clipboard?.writeText(t).catch(() => undefined);
        b.textContent = 'Copied';
        return;
      }
      case 'ask-import':
        this.s.dialog = 'import';
        break;
      case 'import': {
        const t = (this.overlay.querySelector('[data-f="import"]') as HTMLTextAreaElement | null)?.value ?? '';
        const err = this.s.importSave(t);
        if (err) {
          this.importError = err;
          this.hooks.sfx('nope');
          this.dialogShape = '';
        } else {
          this.s.dialog = null;
          this.importError = '';
        }
        break;
      }
      case 'ask-restart':
        this.s.dialog = 'restart';
        break;
      case 'restart':
        this.s.restart();
        this.s.dialog = null;
        break;
      case 'close':
        return this.close();
      case 'dismiss':
        this.s.notice = null;
        break;
    }
    this.refresh();
  }

  // ---------------------------------------------------------------- rendering

  /** Rebuild what changed shape, then update every number. Cheap enough for every frame. */
  refresh(): void {
    const s = this.s.state;
    const c = this.c;
    const prod = production(c, s);
    const offered = offeredUpgrades(c, s);
    const gens = visibleGens(c, s);
    const pend = pendingStars(c, s);
    this.root.dataset.tab = this.s.tab;
    this.root.dataset.calm = String(this.s.settings.reducedMotion);
    for (const b of this.root.querySelectorAll<HTMLElement>('[data-act="tab"]')) b.setAttribute('aria-selected', String(b.dataset.tab === this.s.tab));

    // Tutorial: the first goals teach by doing; the target pulses.
    const goal = c.goals[s.goals];
    let tut: string | null = null;
    if (s.releases === 0 && goal) {
      if (goal.id === 'first-light') tut = '#gather';
      else if (goal.id === 'one-firefly' || goal.id === 'five-fireflies') tut = '[data-act="buy"][data-gen="firefly"]';
      else if (goal.id === 'one-glowworm') tut = '[data-act="buy"][data-gen="glowworm"]';
      else if (goal.id === 'first-upgrade' && offered.length) tut = this.s.tab === 'upgrades' ? '[data-act="upgrade"]' : '[data-act="tab"][data-tab="upgrades"]';
    }
    this.tutorial = tut;

    const shape = JSON.stringify([
      this.s.tab,
      this.s.buy,
      this.s.tab === 'meadow' ? [gens.map((g) => g.id), finaleOpen(c, s), s.finale] : 0,
      this.s.tab === 'upgrades' ? [offered.map((u) => u.id), s.upgrades.length] : 0,
      this.s.tab === 'stars' ? [s.perks, pend > 0, s.releases, s.starsEarned > 0] : 0,
      this.s.tab === 'goals' ? s.goals : 0,
    ]);
    if (shape !== this.shape) {
      const key = keyOf(document.activeElement);
      this.shape = shape;
      this.panel.innerHTML = this.panelHtml();
      if (key) (this.panel.querySelector(key) as HTMLElement | null)?.focus({ preventScroll: true });
    }
    this.renderDialog();

    // Numbers.
    const set = (sel: string, text: string, scope: ParentNode = document) => {
      for (const el of scope.querySelectorAll<HTMLElement>(`[data-f="${sel}"]`)) if (el.textContent !== text) el.textContent = text;
    };
    const able = (el: Element | null, ok: boolean) => {
      if (el && el.getAttribute('aria-disabled') !== String(!ok)) el.setAttribute('aria-disabled', String(!ok));
    };
    set('glow', fmt(s.glow));
    set('rate', `${fmt(prod.rate, 'near')}/s`);
    set('stars', s.starsEarned > 0 ? `${STAR} ${s.stars}` : '');
    const affordableUps = offered.filter((u) => u.cost <= s.glow).length;
    set('badge-upgrades', affordableUps ? String(affordableUps) : '');
    set('badge-stars', pend > 0 ? `+${pend}` : '');
    set('badge-meadow', '');
    set('badge-goals', '');
    if (goal) {
      const [have, want] = progress(c, s, goal.need);
      set('goal-text', goalText(c, goal.need, fmt));
      set('goal-num', 'finale' in goal.need ? '' : `${fmt(Math.min(have, want))} / ${fmt(want)}`);
      const bar = document.querySelector<HTMLElement>('[data-f="goal-bar"]');
      if (bar) bar.style.width = `${Math.min(100, (have / want) * 100).toFixed(1)}%`;
    } else {
      set('goal-text', 'Every goal is done. The meadow is yours.');
      set('goal-num', '');
      const bar = document.querySelector<HTMLElement>('[data-f="goal-bar"]');
      if (bar) bar.style.width = '100%';
    }
    set('goal-count', `${Math.min(s.goals + 1, c.goals.length)}/${c.goals.length}`);
    const notice = document.getElementById('notice')!;
    if ((this.s.notice ?? '') !== (notice.dataset.text ?? '')) {
      notice.dataset.text = this.s.notice ?? '';
      notice.innerHTML = this.s.notice ? `<span>${esc(this.s.notice)}</span><button type="button" data-act="dismiss" aria-label="Dismiss" title="Dismiss">\u00d7</button>` : '';
      notice.hidden = !this.s.notice;
    }

    if (this.s.tab === 'meadow') {
      const label = this.s.buy === 'max' ? 'Max' : `x${this.s.buy}`;
      for (const g of gens) {
        const row = this.panel.querySelector(`[data-row="${g.id}"]`);
        if (!row) continue;
        const q = quote(c, s, g.id, this.s.buy);
        const own = s.owned[g.id] ?? 0;
        const each = own > 0 ? prod.byGen[g.id]! / own : marginalRate(c, s, g.id);
        set('own', String(s.owned[g.id] ?? 0), row);
        set('each', `+${fmt(each, 'near')}/s each${prod.rate > 0 && prod.byGen[g.id]! > 0 ? ` \u00b7 ${Math.round((prod.byGen[g.id]! / prod.rate) * 100)}%` : ''}`, row);
        set('cnt', this.s.buy === 'max' ? `x${q.count}` : label, row);
        set('cost', fmt(q.cost, 'up'), row);
        able(row.querySelector('[data-act="buy"]'), q.cost <= s.glow);
      }
      const fin = this.panel.querySelector('[data-act="finale"]');
      if (fin) able(fin, s.glow >= c.rules.finale.cost);
      for (const b of this.panel.querySelectorAll<HTMLElement>('[data-act="amount"]')) b.setAttribute('aria-pressed', String(String(this.s.buy) === b.dataset.n));
    } else if (this.s.tab === 'upgrades') {
      for (const u of offered) able(this.panel.querySelector(`[data-act="upgrade"][data-id="${u.id}"]`), u.cost <= s.glow);
    } else if (this.s.tab === 'stars') {
      set('pending', String(pend));
      set('bonus', `+${Math.round(c.rules.release.bonusPerStar * s.starsEarned * 100)}%`);
      set('earned-night', fmt(s.earned));
      able(this.panel.querySelector('[data-act="ask-release"]'), pend >= 1);
      for (const p of c.perks) able(this.panel.querySelector(`[data-act="perk"][data-id="${p.id}"]`), p.cost <= s.stars);
      set('stars-left', String(s.stars));
    }
    for (const el of document.querySelectorAll('.pulse')) if (!tut || !el.matches(tut)) el.classList.remove('pulse');
    if (tut) document.querySelector(tut)?.classList.add('pulse');
  }

  private panelHtml(): string {
    const s = this.s.state;
    const c = this.c;
    if (this.s.tab === 'meadow') {
      const amt = AMOUNTS.map((n) => `<button type="button" data-act="amount" data-n="${n}" title="Buy ${n === 'max' ? 'as many as you can' : n} at a time (X)">${n === 'max' ? 'Max' : `x${n}`}</button>`).join('');
      let fin = '';
      if (s.finale) fin = `<div class="card done"><b>${esc(c.rules.finale.name)}</b><small>Open. The moon is up.</small></div>`;
      else if (finaleOpen(c, s))
        fin = `<div class="card finale"><div class="info"><b>${esc(c.rules.finale.name)}</b><small>${esc(c.rules.finale.text)}</small></div><button type="button" class="buy" data-act="finale"><b>${fmt(c.rules.finale.cost, 'up')}</b></button></div>`;
      const rows = visibleGens(c, s)
        .map(
          (g, i) => `<div class="row" data-row="${g.id}">
            <i class="sw" style="--c:${g.colour}" aria-hidden="true"></i>
            <div class="info"><b>${esc(g.name)} <span class="own" data-f="own"></span></b><small data-f="each"></small><small class="blurb">${esc(g.blurb)}</small></div>
            <button type="button" class="buy" data-act="buy" data-gen="${g.id}" title="Buy ${esc(g.name)} (${i + 1})"><span data-f="cnt"></span><b data-f="cost"></b></button>
          </div>`,
        )
        .join('');
      return `<div class="amounts" role="group" aria-label="Buy amount">${amt}</div>${fin}${rows}`;
    }
    if (this.s.tab === 'upgrades') {
      const offered = offeredUpgrades(c, s);
      const next = c.upgrades.find((u) => !s.upgrades.includes(u.id) && !isUnlocked(c, s, u.unlock));
      const rows = offered
        .map(
          (u) => `<div class="row up"><div class="info"><b>${esc(u.name)}</b><small>${esc(u.text)}</small></div>
          <button type="button" class="buy" data-act="upgrade" data-id="${u.id}" title="Buy ${esc(u.name)} (U buys the cheapest)"><b>${fmt(u.cost, 'up')}</b></button></div>`,
        )
        .join('');
      const empty = offered.length ? '' : '<p class="quiet">Nothing to buy yet.</p>';
      const hint = next ? `<p class="quiet">Next: ${esc(next.name)}, ${esc(unlockText(c, next.unlock, fmt))}.</p>` : '';
      return `${rows}${empty}${hint}<p class="quiet">Bought this night: ${s.upgrades.length}. Upgrades reset when you release the light.</p>`;
    }
    if (this.s.tab === 'stars') {
      const r = c.rules.release;
      const perks = c.perks
        .map((p) => {
          const have = s.perks.includes(p.id);
          return `<div class="row up${have ? ' have' : ''}"><div class="info"><b>${esc(p.name)}</b><small>${esc(p.text)}</small></div>${
            have ? '<span class="tag">Learned</span>' : `<button type="button" class="buy star" data-act="perk" data-id="${p.id}" title="Learn ${esc(p.name)}"><b>${STAR} ${p.cost}</b></button>`
          }</div>`;
        })
        .join('');
      return `<div class="card release">
          <div class="info"><b>Release the light</b><small>Let this night's glow rise and become stars: <b data-f="pending"></b> now. Creatures, upgrades and glow start again; stars, perks and goals stay. Each star ever earned adds ${Math.round(r.bonusPerStar * 100)}% glow (now <b data-f="bonus"></b>).</small>
          <small>Needs ${fmt(r.minEarned)} glow in one night (this night: <b data-f="earned-night"></b>).</small></div>
          <button type="button" class="buy star" data-act="ask-release" title="Release the light">Release</button>
        </div>
        <h3>Star perks <small>${STAR} <span data-f="stars-left"></span> to spend</small></h3>${perks}`;
    }
    return `<ol class="goals">${c.goals
      .map((g, i) => {
        const st = i < s.goals ? 'done' : i === s.goals ? 'now' : 'later';
        return `<li class="${st}"><span>${esc(goalText(c, g.need, fmt))}</span>${st === 'done' ? '<i aria-label="done">\u2713</i>' : ''}</li>`;
      })
      .join('')}</ol><p class="quiet">Each finished goal adds ${Math.round(c.rules.goalBonus * 100)}% glow for good.</p>`;
  }

  private renderDialog(): void {
    const d = this.s.dialog;
    const s = this.s.state;
    const shape = JSON.stringify([d, d === 'settings' ? this.s.settings : 0, d === 'away' ? this.s.awayReport : 0, this.importError]);
    if (shape === this.dialogShape) return;
    const focusKey = keyOf(document.activeElement);
    this.dialogShape = shape;
    this.overlay.hidden = d === null;
    this.overlay.dataset.dialog = d ?? '';
    if (d === null) {
      this.overlay.innerHTML = '';
      return;
    }
    let body = '';
    if (d === 'away') {
      const a = this.s.awayReport!;
      body = `<h2>While you were away</h2>
        <p class="big" data-f="away-glow">+${fmt(a.glow)} glow</p>
        <p data-f="away-time">${duration(a.awayMs)}${a.capped ? ` (counted up to ${this.c.rules.away.capHours}h)` : ''}</p>
        <p class="quiet">${Math.round(a.share * 100)}% of your ${fmt(a.rate / a.share, 'near')}/s while the meadow was left alone.</p>
        <div class="actions"><button type="button" class="primary" data-act="close">Collect</button></div>`;
    } else if (d === 'settings') {
      const t = (k: 'sound' | 'music' | 'reducedMotion', label: string) =>
        `<button type="button" class="toggle" data-act="toggle" data-k="${k}" aria-pressed="${this.s.settings[k]}">${label}<i>${this.s.settings[k] ? 'On' : 'Off'}</i></button>`;
      body = `<h2>Settings</h2>
        <div class="toggles">${t('sound', 'Sound')}${t('music', 'Music')}${t('reducedMotion', 'Reduced motion')}</div>
        <h3>Save</h3>
        <p class="quiet">Saved in this browser${this.s.store.persistent ? '' : ' for this visit only (storage is blocked here)'}. Copy this text to keep a backup or move to another device.</p>
        <textarea data-f="export" readonly rows="3" aria-label="Save text">${esc(this.s.exportSave())}</textarea>
        <div class="actions"><button type="button" data-act="copy" title="Copy the save text">Copy</button><button type="button" data-act="ask-import">Import a save</button><button type="button" class="danger" data-act="ask-restart">Start over</button></div>
        <div class="actions"><button type="button" class="primary" data-act="close">Done</button></div>`;
    } else if (d === 'import') {
      body = `<h2>Import a save</h2>
        <p>This replaces the current meadow, stars included.</p>
        <textarea data-f="import" rows="4" aria-label="Paste save text"></textarea>
        ${this.importError ? `<p class="error" role="alert">${esc(this.importError)}</p>` : ''}
        <div class="actions"><button type="button" data-act="close">Cancel</button><button type="button" class="danger" data-act="import">Replace with this save</button></div>`;
    } else if (d === 'restart') {
      body = `<h2>Start over?</h2><p>Everything goes: glow, creatures, stars, perks and goals.</p>
        <div class="actions"><button type="button" data-act="close">Cancel</button><button type="button" class="danger" data-act="restart">Start over</button></div>`;
    } else if (d === 'release') {
      const pend = pendingStars(this.c, s);
      body = `<h2>Release the light?</h2>
        <p>You gain <b>${STAR} ${pend}</b>. Glow, creatures and this night's upgrades start again. Stars, perks and goals stay.</p>
        <div class="actions"><button type="button" data-act="close">Not yet</button><button type="button" class="primary star" data-act="release">Release for ${STAR} ${pend}</button></div>`;
    } else if (d === 'finale') {
      body = `<h2>The moon rises over Lumenfold</h2>
        <p>The gate is open. ${duration(s.finaleAt ?? s.playMs)} of play, ${s.taps} taps, ${s.releases} release${s.releases === 1 ? '' : 's'}, ${s.starsEarned} stars.</p>
        <p class="quiet">The meadow keeps glowing; play on as long as you like.</p>
        <div class="actions"><button type="button" class="primary" data-act="close">Keep playing</button></div>`;
    }
    this.overlay.innerHTML = `<div class="dialog" role="dialog" aria-modal="true">${body}</div>`;
    const again = focusKey ? (this.overlay.querySelector(focusKey) as HTMLElement | null) : null;
    (again ?? this.overlay.querySelector<HTMLElement>('textarea[data-f="import"], .primary, button'))?.focus({ preventScroll: true });
  }
}

/** A selector that finds "the same" control after a rebuild. */
function keyOf(el: Element | null): string | null {
  if (!(el instanceof HTMLElement) || !el.dataset.act) return null;
  const d = el.dataset;
  let k = `[data-act="${d.act}"]`;
  for (const a of ['gen', 'id', 'tab', 'n', 'k'] as const) if (d[a] !== undefined) k += `[data-${a}="${d[a]}"]`;
  return k;
}
