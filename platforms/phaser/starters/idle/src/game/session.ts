// One play session in the browser: the rules state, the clock, saving and loading, time away,
// settings and what the interface shows. It renders nothing; the scene, the DOM layer and the
// audio subscribe to its events. Every change to the game goes through `run(action)` (a player
// input) or `frame()` (time passing on the injected clock).

import type { Content } from '../logic/content.ts';
import { elapsed, type Clock } from '../logic/clock.ts';
import { act, advance, away, newState, type Action, type AwayReport, type BuyAmount, type Event, type State } from '../logic/rules.ts';
import { deserialize, exportText, importText, serialize } from '../logic/save.ts';
import { readSettings, type Settings } from './settings.ts';
import type { Store } from './storage.ts';

export type Tab = 'meadow' | 'upgrades' | 'stars' | 'goals';
export type Dialog = null | 'away' | 'settings' | 'release' | 'import' | 'restart' | 'finale';

export interface Listener {
  (events: Event[], source: 'player' | 'time' | 'load'): void;
}

/** Real milliseconds between autosaves. */
const AUTOSAVE_MS = 5000;
/** A gap longer than this (in game ms per unit of clock speed) between frames is time away
 * (a hidden tab, a sleeping phone), not live play. */
const LIVE_GAP_MS = 5000;

export class Session {
  readonly content: Content;
  readonly clock: Clock;
  readonly store: Store;
  state: State;
  settings: Settings;
  tab: Tab = 'meadow';
  buy: BuyAmount = 1;
  dialog: Dialog = null;
  /** The last time-away report (shown in the "while you were away" panel). */
  awayReport: AwayReport | null = null;
  /** A one-line notice (unreadable save, import result), dismissible. */
  notice: string | null = null;
  /** Number of player actions applied (tests wait on it). */
  actions = 0;
  saves = 0;
  savedAt = 0;
  /** Glow from the first tap of a brand-new game (the selftest's content-edit proof). */
  firstTap: number | null = null;
  private last: number;
  private lastSave = 0;
  private readonly listeners: Listener[] = [];

  constructor(content: Content, clock: Clock, store: Store) {
    this.content = content;
    this.clock = clock;
    this.store = store;
    this.settings = readSettings(store.get('settings', null));
    this.state = newState(content);
    this.last = clock.now();
  }

  on(l: Listener): void {
    this.listeners.push(l);
  }

  private emit(events: Event[], source: 'player' | 'time' | 'load'): void {
    for (const l of this.listeners) l(events, source);
  }

  /** Load the save (or start fresh) and credit the time away since it was written. */
  load(): void {
    const text = this.store.getText('save');
    const now = this.clock.now();
    this.last = now;
    if (text === null) return;
    const r = deserialize(this.content, text);
    if (!r.ok) {
      // Keep what was there, so nothing is lost for good, and start a new meadow.
      this.store.setText('save-unreadable', text);
      this.state = newState(this.content);
      this.notice = `Your saved meadow could not be loaded: ${r.reason}. A new one has started; the old text is kept in this browser.`;
      this.save();
      this.emit([], 'load');
      return;
    }
    this.state = r.state;
    if (r.migrated) this.notice = 'Your save was from an earlier version and has been brought up to date.';
    this.credit(elapsed(r.savedAt, now), 'load');
    this.save();
  }

  private credit(ms: number, source: 'time' | 'load'): void {
    if (ms <= 0) return;
    const before = this.state.goals;
    const rep = away(this.content, this.state, ms);
    if (rep.creditedMs >= this.content.rules.away.panelAfterSeconds * 1000 && rep.glow > 0) {
      this.awayReport = rep;
      if (this.dialog === null || this.dialog === 'away') this.dialog = 'away';
    }
    const goals: Event[] = [];
    for (let i = before; i < this.state.goals; i++) goals.push({ e: 'goal', id: this.content.goals[i]!.id, index: i });
    this.emit(goals, source);
  }

  /** Called every animation frame: advance by the clock, autosave. */
  frame(realNow: number): void {
    const now = this.clock.now();
    const dt = elapsed(this.last, now);
    // A clock that jumped backwards gives no time; we resync to it and carry on.
    this.last = now;
    if (dt > LIVE_GAP_MS * this.clock.speed) this.credit(dt, 'time');
    else if (dt > 0) {
      const ev = advance(this.content, this.state, dt);
      if (ev.length) this.emit(ev, 'time');
    }
    if (realNow - this.lastSave >= AUTOSAVE_MS) {
      this.lastSave = realNow;
      this.save();
    }
  }

  run(a: Action): Event[] {
    const tapsBefore = this.state.taps;
    const ev = act(this.content, this.state, a);
    if (a.t === 'tap' && tapsBefore === 0 && this.firstTap === null) {
      const t = ev.find((e) => e.e === 'tap');
      if (t && t.e === 'tap') this.firstTap = t.glow;
    }
    this.actions++;
    // Every action is saved at once (a small write), so closing the tab never loses a purchase.
    this.save();
    if (ev.some((e) => e.e === 'finale')) this.dialog = 'finale';
    this.emit(ev, 'player');
    return ev;
  }

  save(): boolean {
    this.savedAt = this.clock.now();
    this.saves++;
    return this.store.setText('save', serialize(this.state, this.savedAt));
  }

  exportSave(): string {
    return exportText(this.state, this.clock.now());
  }

  /** Replace the game with an imported save. Returns an error, or null on success. */
  importSave(text: string): string | null {
    const r = importText(this.content, text);
    if (!r.ok) return r.reason;
    this.state = r.state;
    this.awayReport = null;
    this.notice = 'Save imported.';
    this.actions++;
    this.save();
    this.emit([], 'load');
    return null;
  }

  restart(): void {
    this.state = newState(this.content);
    this.awayReport = null;
    this.notice = null;
    this.firstTap = null;
    this.actions++;
    this.save();
    this.emit([], 'load');
  }

  setSettings(s: Partial<Settings>): void {
    this.settings = readSettings({ ...this.settings, ...s });
    this.store.set('settings', this.settings);
  }
}
