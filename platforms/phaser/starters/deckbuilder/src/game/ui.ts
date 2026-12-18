// The DOM layer: every screen, the battle HUD, the hand, foe plates and the map. It renders from
// the run and reports what the player asked for; the scene decides what happens. Buttons carry
// data-act attributes so mouse, touch, keyboard and the browser tests all press the same things.

import { DEBUFFS, STATUS_INFO, type CardDef, type Content, type StatusId } from '../logic/content.ts';
import type { Records } from '../logic/records.ts';
import { cardCost, cardDef, choices, intentOf, optionAllowed, passive, type Action, type CardInst, type Foe, type Run, type RunSummary } from '../logic/run.ts';
import { cardName, cardText } from '../logic/text.ts';
import { foeSlots, PLAYER, VIEW } from './layout.ts';
import type { Settings } from './settings.ts';

export type Screen = 'title' | 'settings' | 'pause' | 'piles' | 'summary' | 'none';
export type Pile = 'draw' | 'discard' | 'exhaust' | 'deck';
export type Device = 'mouse' | 'touch' | 'keyboard';

export type UiAction =
  | { k: 'start' }
  | { k: 'reroll' }
  | { k: 'settings' }
  | { k: 'back' }
  | { k: 'pause' }
  | { k: 'resume' }
  | { k: 'abandon' }
  | { k: 'title' }
  | { k: 'again' }
  | { k: 'copy-seed' }
  | { k: 'set'; settings: Settings }
  | { k: 'select'; uid: number | null }
  | { k: 'target'; uid: number }
  | { k: 'cycle-target'; d: number }
  | { k: 'confirm' }
  | { k: 'piles'; pile: Pile }
  | { k: 'mute' }
  | { k: 'game'; action: Action };

export interface View {
  screen: Screen;
  run: Run | null;
  selected: number | null;
  target: number | null;
  prompt: string;
  records: Records;
  settings: Settings;
  persistent: boolean;
  pile: Pile;
  summary: RunSummary | null;
  device: Device;
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const pct = (v: number, of: number) => `${((v / of) * 100).toFixed(3)}%`;
const KIND_LETTER: Record<string, string> = { fight: 'F', elite: 'E', rest: 'R', shop: '$', event: '?', boss: 'B' };
const KIND_NAME: Record<string, string> = { fight: 'Fight', elite: 'Elite', rest: 'Rest', shop: 'Shop', event: 'Event', boss: 'Boss' };
const TYPE_LETTER: Record<string, string> = { attack: 'A', defence: 'D', status: 'S', utility: 'U' };

const ICON = {
  attack: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 14 L11 5 L12 2 L15 1 L14 4 L11 5 M3 10 L6 13" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round"/></svg>',
  defend: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1 L14 3 V8 C14 12 8 15 8 15 C8 15 2 12 2 8 V3 Z" fill="currentColor"/></svg>',
  buff: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1 L14 8 H10 V15 H6 V8 H2 Z" fill="currentColor"/></svg>',
  debuff: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 15 L2 8 H6 V1 H10 V8 H14 Z" fill="currentColor"/></svg>',
  heal: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 2 H10 V6 H14 V10 H10 V14 H6 V10 H2 V6 H6 Z" fill="currentColor"/></svg>',
  heart: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 14 C2 10 1 7 1 5 C1 3 3 1 5 1 C6.5 1 7.5 2 8 3 C8.5 2 9.5 1 11 1 C13 1 15 3 15 5 C15 7 14 10 8 14 Z" fill="currentColor"/></svg>',
  coin: '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="currentColor"/><circle cx="8" cy="8" r="3.5" fill="none" stroke="rgba(0,0,0,.35)" stroke-width="1.5"/></svg>',
};

export class UI {
  private view: View | null = null;
  private abandonArmed = false;
  private seedValue = '';
  private lastFocus = '';

  private readonly app: HTMLElement;
  private readonly overlay: HTMLElement;
  private readonly content: Content;
  private readonly emit: (a: UiAction) => void;

  constructor(app: HTMLElement, overlay: HTMLElement, content: Content, emit: (a: UiAction) => void) {
    this.app = app;
    this.overlay = overlay;
    this.content = content;
    this.emit = emit;
    for (const el of [app, overlay]) el.addEventListener('click', (e) => this.onClick(e));
    overlay.addEventListener('input', (e) => this.onInput(e));
    overlay.addEventListener('change', (e) => this.onInput(e));
  }

  get stagebox(): HTMLElement {
    return this.app.querySelector('#stagebox')!;
  }

  seed(): string {
    const input = this.overlay.querySelector<HTMLInputElement>('#seed');
    return (input?.value ?? this.seedValue).trim();
  }
  setSeed(s: string): void {
    this.seedValue = s;
    const input = this.overlay.querySelector<HTMLInputElement>('#seed');
    if (input) input.value = s;
  }

  // ------------------------------------------------------------ events

  private onClick(e: Event): void {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!el || (el as HTMLButtonElement).disabled) {
      // A tap on empty stage drops the selected card.
      if ((e.target as HTMLElement).closest('#stage') && this.view?.selected != null) this.emit({ k: 'select', uid: null });
      return;
    }
    const d = el.dataset;
    const n = (k: string) => Number(d[k]);
    switch (d.act) {
      case 'card': {
        const uid = n('uid');
        if (this.view?.selected === uid) this.emit({ k: 'confirm' });
        else this.emit({ k: 'select', uid });
        return;
      }
      case 'foe':
        return this.emit({ k: 'target', uid: n('uid') });
      case 'end':
        return this.emit({ k: 'game', action: { t: 'end' } });
      case 'node':
        return this.emit({ k: 'game', action: { t: 'go', node: n('node') } });
      case 'take-card':
        return this.emit({ k: 'game', action: { t: 'takeCard', index: n('index') } });
      case 'skip-cards':
        return this.emit({ k: 'game', action: { t: 'skipCards' } });
      case 'take-charm':
        return this.emit({ k: 'game', action: { t: 'takeCharm', index: n('index') } });
      case 'continue':
        return this.emit({ k: 'game', action: { t: 'continue' } });
      case 'rest':
        return this.emit({ k: 'game', action: { t: 'rest' } });
      case 'refit':
        return this.emit({ k: 'game', action: { t: 'refit' } });
      case 'buy':
        return this.emit({ k: 'game', action: { t: 'buy', kind: d.kind as 'card' | 'charm', index: n('index') } });
      case 'remove':
        return this.emit({ k: 'game', action: { t: 'remove' } });
      case 'leave':
        return this.emit({ k: 'game', action: { t: 'leave' } });
      case 'option':
        return this.emit({ k: 'game', action: { t: 'option', index: n('index') } });
      case 'pick':
        return this.emit({ k: 'game', action: { t: 'pick', uid: n('uid') } });
      case 'cancel':
        return this.emit({ k: 'game', action: { t: 'cancel' } });
      case 'piles':
        return this.emit({ k: 'piles', pile: d.pile as Pile });
      case 'abandon':
        if (!this.abandonArmed) {
          this.abandonArmed = true;
          el.textContent = 'Really abandon? It counts as a loss';
          el.classList.add('danger');
          return;
        }
        return this.emit({ k: 'abandon' });
      case 'charm':
        return this.emit({ k: 'select', uid: null });
      default:
        return this.emit({ k: d.act as 'start' });
    }
  }

  private onInput(e: Event): void {
    const t = e.target as HTMLInputElement;
    if (t.id === 'seed') {
      this.seedValue = t.value;
      return;
    }
    const key = t.dataset.set as keyof Settings | undefined;
    if (!key || !this.view) return;
    const s = { ...this.view.settings };
    if (key === 'volume' || key === 'music') s[key] = Number(t.value) / 100;
    else s[key] = t.checked;
    this.emit({ k: 'set', settings: s });
  }

  /** Keyboard focus movement over the visible buttons (menus, map, rewards). */
  moveFocus(d: number): void {
    const items = this.focusables();
    if (!items.length) return;
    const i = items.indexOf(document.activeElement as HTMLElement);
    items[(i + d + items.length) % items.length]!.focus({ preventScroll: false });
  }
  private focusables(): HTMLElement[] {
    const v = this.view;
    const root = v && (v.screen !== 'none' || (v.run && v.run.phase !== 'battle')) ? this.overlay : this.app;
    return [...root.querySelectorAll<HTMLElement>('button:not([disabled]), input')].filter((b) => b.offsetParent !== null && !b.closest('#hand') && !b.closest('#stage'));
  }

  // ------------------------------------------------------------ render

  render(v: View): void {
    this.view = v;
    document.body.dataset.screen = v.screen;
    document.body.dataset.phase = v.run?.phase ?? 'none';
    document.body.classList.toggle('colour-safe', v.settings.colourSafe);
    document.body.classList.toggle('reduced-motion', v.settings.reducedMotion);
    const active = document.activeElement as HTMLElement | null;
    this.lastFocus = active?.dataset?.focusKey ?? '';
    this.renderTop(v);
    this.renderStage(v);
    this.renderBar(v);
    this.renderHand(v);
    this.renderOverlay(v);
    // Keep keyboard focus on the same control when possible, else the first one.
    if ((v.screen !== 'none' || (v.run && v.run.phase !== 'battle')) && mayFocus()) {
      const again = this.lastFocus ? this.overlay.querySelector<HTMLElement>(`[data-focus-key="${this.lastFocus}"]`) : null;
      if (again && !(again as HTMLButtonElement).disabled) again.focus({ preventScroll: true });
      else if (!(document.activeElement instanceof HTMLInputElement)) {
        const items = this.focusables();
        (items.find((b) => b.classList.contains('primary') || b.classList.contains('open')) ?? items[0])?.focus({ preventScroll: true });
      }
    }
  }

  private renderTop(v: View): void {
    const top = this.app.querySelector('#top')!;
    const r = v.run;
    if (!r) {
      top.innerHTML = '';
      return;
    }
    const act = this.content.acts[r.act]!;
    const row = r.at === null ? 0 : r.map.nodes[r.at]!.row + 1;
    const charms = r.charms
      .map((id) => {
        const c = this.content.charms.find((x) => x.id === id)!;
        const init = c.name.replace(/[^A-Za-z ]/g, '').split(' ').map((w) => w[0]).join('').slice(0, 2);
        return `<button type="button" class="charm" data-act="charm" title="${esc(`${c.name}: ${c.text}`)}" aria-label="${esc(`${c.name}: ${c.text}`)}">${esc(init)}</button>`;
      })
      .join('');
    top.innerHTML = `
      <span class="stat hp" title="Health">${ICON.heart}<b data-v="hp">${r.hp}</b>/<span>${r.maxHp}</span></span>
      <span class="stat gold" title="Gold">${ICON.coin}<b data-v="gold">${r.gold}</b></span>
      <span class="where" title="Act and depth">${esc(act.name)} <small>${r.act + 1}/${this.content.acts.length} &middot; ${row}/${r.map.rows + 1}</small></span>
      <span class="charms">${charms}</span>
      <span class="grow"></span>
      <button type="button" data-act="piles" data-pile="deck" title="Your deck">Deck ${r.deck.length}</button>
      <button type="button" data-act="pause" title="Pause (P or Esc)" aria-label="Pause">II</button>`;
  }

  private statusBadges(status: Record<StatusId, number>): string {
    return (Object.keys(status) as StatusId[])
      .filter((s) => status[s] > 0)
      .map((s) => {
        const info = STATUS_INFO[s];
        const cls = DEBUFFS.includes(s) ? 'debuff' : 'buff';
        return `<span class="st ${cls} st-${s}" title="${esc(`${info.name} ${status[s]}: ${info.text}`)}">${info.letter}<b>${status[s]}</b></span>`;
      })
      .join('');
  }

  private renderStage(v: View): void {
    const stage = this.app.querySelector<HTMLElement>('#stage')!;
    const r = v.run;
    const b = r?.battle;
    if (!r || !b || r.phase !== 'battle') {
      stage.innerHTML = '';
      return;
    }
    const slots = foeSlots(b.encounter.length, b.kind);
    const selDef = v.selected != null ? this.selectedDef(r, v.selected) : null;
    const targeting = selDef?.target === 'foe';
    const foes = b.foes
      .map((f: Foe) => {
        const s = slots[f.slot]!;
        const it = intentOf(this.content, r, f);
        const parts: string[] = [];
        if (it.kinds.includes('attack')) parts.push(`<span class="ik attack">${ICON.attack}<b>${it.damage}${it.times > 1 ? `\u00d7${it.times}` : ''}</b></span>`);
        if (it.block) parts.push(`<span class="ik defend">${ICON.defend}<b>${it.block}</b></span>`);
        for (const st of it.statuses) parts.push(`<span class="ik ${DEBUFFS.includes(st.status) ? 'debuff' : 'buff'}">${DEBUFFS.includes(st.status) ? ICON.debuff : ICON.buff}<b>${STATUS_INFO[st.status].letter}${st.n}</b></span>`);
        if (it.kinds.includes('heal')) parts.push(`<span class="ik heal">${ICON.heal}</span>`);
        const top = s.feet - s.size - 34;
        const hpPct = Math.round((f.hp / f.maxHp) * 100);
        const isTarget = targeting && v.target === f.uid;
        return `<button type="button" class="foe${targeting ? ' targetable' : ''}${isTarget ? ' is-target' : ''}" data-act="foe" data-uid="${f.uid}" data-foe="${f.uid}"
            style="left:${pct(s.x - Math.max(s.size, 120) / 2, VIEW.w)};top:${pct(top, VIEW.h)};width:${pct(Math.max(s.size, 120), VIEW.w)};height:${pct(s.size + 34 + 62, VIEW.h)}"
            aria-label="${esc(`${f.name}, ${f.hp} of ${f.maxHp} health, intends ${it.move}`)}">
          <span class="intent" title="${esc(`${f.name} intends: ${it.move}`)}">${parts.join('')}</span>
          <span class="spacer"></span>
          <span class="plate">
            <span class="name">${esc(f.name)}</span>
            <span class="bar"><span class="fill" style="width:${hpPct}%"></span><span class="txt">${f.hp}/${f.maxHp}</span>${f.block ? `<span class="blk">${ICON.defend}${f.block}</span>` : ''}</span>
            <span class="sts">${this.statusBadges(f.status)}</span>
          </span>
        </button>`;
      })
      .join('');
    const p = b.player;
    const hpPct = Math.round((r.hp / r.maxHp) * 100);
    stage.innerHTML = `${foes}
      <div class="you" style="left:${pct(PLAYER.x - 70, VIEW.w)};top:${pct(PLAYER.feet + 4, VIEW.h)};width:${pct(140, VIEW.w)}">
        <span class="bar you-bar"><span class="fill" style="width:${hpPct}%"></span><span class="txt">${r.hp}/${r.maxHp}</span>${p.block ? `<span class="blk" data-v="block">${ICON.defend}${p.block}</span>` : ''}</span>
        <span class="sts">${this.statusBadges(p.status)}</span>
      </div>`;
  }

  private selectedDef(r: Run, uid: number): CardDef | null {
    const c = r.battle?.hand.find((x) => x.uid === uid);
    return c ? cardDef(this.content, c.id) : null;
  }

  private renderBar(v: View): void {
    const bar = this.app.querySelector('#battlebar')!;
    const r = v.run;
    const b = r?.battle;
    if (!r || !b || r.phase !== 'battle') {
      bar.innerHTML = '';
      return;
    }
    const maxE = this.content.player.energy + passive(this.content, r, 'energyPerTurn');
    bar.innerHTML = `
      <span class="energy" title="Energy: cards cost this much to play" data-v="energy"><b>${b.energy}</b><small>/${maxE}</small></span>
      <span class="hint${r.tutorial !== 'done' ? ' tutorial' : ''}" data-v="prompt" aria-live="polite">${esc(v.prompt)}</span>
      <span class="piles">
        <button type="button" data-act="piles" data-pile="draw" title="Draw pile (D)">Draw <b>${b.draw.length}</b></button>
        <button type="button" data-act="piles" data-pile="discard" title="Discard pile (S)">Discard <b>${b.discard.length}</b></button>
        <button type="button" data-act="piles" data-pile="exhaust" title="Exhausted: gone for this battle (X)">Exhaust <b>${b.exhaust.length}</b></button>
      </span>
      <button type="button" class="end${r.tutorial === 'end' ? ' pulse' : ''}" data-act="end" title="End your turn (E)">End turn</button>`;
  }

  cardHtml(c: { id: string; plus: boolean }, extra = '', attrs = '', cost?: number, showPlus = false): string {
    const def = cardDef(this.content, c.id);
    const plus = c.plus || showPlus;
    const face = plus ? def.plus : def;
    const shownCost = cost ?? face.cost;
    return `<button type="button" class="card t-${def.type} r-${def.rarity}${plus ? ' plus' : ''} ${extra}" ${attrs} title="${esc(`${cardName(def, plus)}: ${cardText(this.content, def, plus)}`)}">
      <span class="cost">${shownCost}</span>
      <span class="cname">${esc(cardName(def, plus))}</span>
      <span class="ctype"><i>${TYPE_LETTER[def.type]}</i>${def.type}</span>
      <span class="ctext">${esc(cardText(this.content, def, plus))}</span>
    </button>`;
  }

  private renderHand(v: View): void {
    const hand = this.app.querySelector<HTMLElement>('#hand')!;
    const r = v.run;
    const b = r?.battle;
    if (!r || !b || r.phase !== 'battle') {
      hand.innerHTML = '';
      return;
    }
    hand.innerHTML = b.hand
      .map((c: CardInst, i) => {
        const cost = cardCost(this.content, c);
        const def = cardDef(this.content, c.id);
        const cls = [cost > b.energy ? 'unplayable' : '', v.selected === c.uid ? 'selected' : '', r.tutorial === 'attack' && def.type === 'attack' ? 'pulse' : '', r.tutorial === 'block' && def.type === 'defence' ? 'pulse' : ''].join(' ');
        return this.cardHtml(c, cls, `data-act="card" data-uid="${c.uid}" data-key="${i + 1}" aria-pressed="${v.selected === c.uid}"`, cost);
      })
      .join('');
    hand.dataset.count = String(b.hand.length);
  }

  private renderOverlay(v: View): void {
    const o = this.overlay;
    let html = '';
    if (v.screen === 'title') html = this.titleHtml(v);
    else if (v.screen === 'settings') html = this.settingsHtml(v);
    else if (v.screen === 'pause') html = this.pauseHtml();
    else if (v.screen === 'piles') html = this.pilesHtml(v);
    else if (v.screen === 'summary') html = this.summaryHtml(v);
    else if (v.run) html = this.phaseHtml(v, v.run);
    o.dataset.screen = v.screen === 'none' ? (v.run?.phase === 'battle' ? 'none' : (v.run?.phase ?? 'none')) : v.screen;
    o.innerHTML = html;
    if (v.screen !== 'pause') this.abandonArmed = false;
  }

  private titleHtml(v: View): string {
    const rec = v.records;
    const recLine = rec.runs ? `Runs ${rec.runs} &middot; Wins ${rec.wins} &middot; Furthest: act ${rec.bestAct}${rec.fastestWinTurns ? ` &middot; Fastest win: ${rec.fastestWinTurns} turns` : ''}` : 'Your first voyage.';
    return `<section class="panel title">
      <h1>${esc(this.content.title)}</h1>
      <p class="tag">${esc(this.content.tagline)}</p>
      <button type="button" class="big primary" data-act="start" data-focus-key="start">Set sail</button>
      <div class="seedrow"><label for="seed">Seed</label><input id="seed" inputmode="numeric" autocomplete="off" value="${esc(this.seedValue)}" /><button type="button" data-act="reroll" title="New random seed">New</button></div>
      <button type="button" data-act="settings" data-focus-key="settings">Settings</button>
      <p class="records" data-v="records">${recLine}</p>
    </section>`;
  }

  private settingsHtml(v: View): string {
    const s = v.settings;
    return `<section class="panel settings">
      <h2>Settings</h2>
      <label>Volume <input type="range" min="0" max="100" data-set="volume" value="${Math.round(s.volume * 100)}" /></label>
      <label>Music <input type="range" min="0" max="100" data-set="music" value="${Math.round(s.music * 100)}" /></label>
      <label class="check"><input type="checkbox" data-set="reducedMotion" ${s.reducedMotion ? 'checked' : ''} /> Reduced motion <small>no shaking, sliding or flashing</small></label>
      <label class="check"><input type="checkbox" data-set="colourSafe" ${s.colourSafe ? 'checked' : ''} /> Colour-safe cues <small>colour-blind-safe palette; letters and shapes on every cue</small></label>
      <table class="controls">
        <tr><th>Pick a card</th><td>tap or click it; keys 1&ndash;9</td></tr>
        <tr><th>Play it</th><td>tap a foe, or tap the card again; Enter</td></tr>
        <tr><th>Change target</th><td>Tab or &larr; &rarr;</td></tr>
        <tr><th>End turn</th><td>End turn button; E</td></tr>
        <tr><th>Piles</th><td>D draw, S discard, X exhaust</td></tr>
        <tr><th>Pause / mute</th><td>P or Esc / M</td></tr>
      </table>
      <p class="note" data-v="storage">${v.persistent ? 'Settings and records are saved in this browser.' : 'Storage is blocked here: settings and records last until you close the page.'}</p>
      <button type="button" class="big" data-act="back" data-focus-key="back">Back</button>
    </section>`;
  }

  private pauseHtml(): string {
    return `<section class="panel pause">
      <h2>Paused</h2>
      <button type="button" class="big primary" data-act="resume" data-focus-key="resume">Resume</button>
      <button type="button" data-act="settings" data-focus-key="p-settings">Settings</button>
      <button type="button" data-act="abandon" data-focus-key="abandon">Abandon run</button>
    </section>`;
  }

  private pilesHtml(v: View): string {
    const r = v.run;
    if (!r) return '';
    const b = r.battle;
    const pile = v.pile;
    let cards: CardInst[] = [];
    let note = '';
    if (pile === 'deck' || !b) cards = r.deck;
    else if (pile === 'draw') {
      cards = [...b.draw].sort((x, y) => x.id.localeCompare(y.id));
      note = 'Shown in no particular order: the draw order stays hidden.';
    } else cards = pile === 'discard' ? b.discard : b.exhaust;
    if (pile === 'exhaust') note = 'Exhausted cards are gone until this battle ends.';
    const tabs = (b ? (['draw', 'discard', 'exhaust', 'deck'] as const) : (['deck'] as const))
      .map((p) => `<button type="button" class="tab${p === pile ? ' on' : ''}" data-act="piles" data-pile="${p}" data-focus-key="tab-${p}">${p[0]!.toUpperCase() + p.slice(1)}</button>`)
      .join('');
    return `<section class="panel piles">
      <div class="tabs">${tabs}</div>
      <p class="note">${cards.length} card${cards.length === 1 ? '' : 's'}. ${note}</p>
      <div class="grid">${cards.map((c) => this.cardHtml(c, 'static', 'tabindex="-1"')).join('') || '<p class="empty">Empty.</p>'}</div>
      <button type="button" class="big" data-act="back" data-focus-key="back">Close</button>
    </section>`;
  }

  private summaryHtml(v: View): string {
    const s = v.summary;
    const r = v.run;
    if (!s || !r) return '';
    const won = s.result === 'won';
    const st = s.stats;
    const charms = s.charms.map((id) => this.content.charms.find((c) => c.id === id)!.name).join(', ');
    return `<section class="panel summary ${won ? 'won' : 'lost'}">
      <h1 data-v="sum-title">${won ? 'The Maelstrom is quiet' : 'Lost at sea'}</h1>
      <p>${won ? 'Three seas crossed, three tyrants of the deep sent back down.' : `Act ${s.act} (${esc(s.actName)}): sunk by ${esc(s.deathBy ?? 'the sea')}.`}</p>
      <table class="stats">
        <tr><th>Turns</th><td>${st.turns}</td><th>Cards played</th><td>${st.cardsPlayed}</td></tr>
        <tr><th>Damage dealt</th><td>${st.damageDealt}</td><th>Damage taken</th><td>${st.damageTaken}</td></tr>
        <tr><th>Biggest hit</th><td>${st.biggestHit}</td><th>Block gained</th><td>${st.blockGained}</td></tr>
        <tr><th>Fights</th><td>${st.fights}</td><th>Elites / bosses</th><td>${st.elites} / ${st.bosses}</td></tr>
        <tr><th>Gold earned</th><td>${st.goldEarned}</td><th>Deck</th><td>${s.deckSize} cards (+${st.cardsAdded} &minus;${st.cardsRemoved}, ${st.refits} refit)</td></tr>
      </table>
      <p class="charms-line">${charms ? `Charms: ${esc(charms)}` : ''}</p>
      <div class="seedrow"><span>Seed <b data-v="sum-seed">${s.seed}</b></span><button type="button" data-act="copy-seed" title="Copy the seed">Copy</button></div>
      <div class="row">
        <button type="button" class="big primary" data-act="again" data-focus-key="again" title="Same seed, same seas">Again</button>
        <button type="button" class="big" data-act="title" data-focus-key="title">Title</button>
      </div>
    </section>`;
  }

  private phaseHtml(v: View, r: Run): string {
    switch (r.phase) {
      case 'map':
        return this.mapHtml(r);
      case 'reward':
        return this.rewardHtml(r);
      case 'rest': {
        const heal = Math.floor((r.maxHp * this.content.rest.healPercent) / 100);
        return `<section class="panel room rest" id="panel">
          <h2>A quiet cove</h2>
          <p>Drop anchor for a while. Rest, or refit one card into its better version.</p>
          <button type="button" class="big primary" data-act="rest" data-focus-key="rest">Rest: heal ${Math.min(heal, r.maxHp - r.hp)} HP</button>
          <button type="button" class="big" data-act="refit" data-focus-key="refit" ${r.deck.some((c) => !c.plus) ? '' : 'disabled'}>Refit a card</button>
        </section>`;
      }
      case 'shop':
        return this.shopHtml(r);
      case 'event': {
        const e = this.content.events.find((x) => x.id === r.event)!;
        return `<section class="panel room event" id="panel">
          <h2>${esc(e.title)}</h2>
          <p>${esc(e.text)}</p>
          ${e.options.map((o, i) => `<button type="button" class="big${i === 0 ? ' primary' : ''}" data-act="option" data-index="${i}" data-focus-key="opt-${i}" ${optionAllowed(this.content, r, i) ? '' : 'disabled'}>${esc(o.label)}</button>`).join('')}
        </section>`;
      }
      case 'pick': {
        const p = r.pick!;
        const refit = p.purpose === 'refit';
        const pool = refit ? r.deck.filter((c) => !c.plus) : r.deck;
        return `<section class="panel room pick" id="panel">
          <h2>${refit ? 'Refit a card' : 'Remove a card'}</h2>
          <p class="note">${refit ? 'Cards are shown refitted: pick the one to keep that way.' : 'It leaves your deck for the rest of the run.'}</p>
          <div class="grid">${pool.map((c) => this.cardHtml(c, '', `data-act="pick" data-uid="${c.uid}" data-focus-key="pick-${c.uid}"`, undefined, refit)).join('')}</div>
          ${p.from === 'event' && !refit ? '' : '<button type="button" class="big" data-act="cancel" data-focus-key="cancel">Never mind</button>'}
        </section>`;
      }
      default:
        return '';
    }
  }

  private mapHtml(r: Run): string {
    const m = r.map;
    const open = new Set(choices(r));
    const rowH = 64;
    const h = (m.rows + 1) * rowH + 24;
    const y = (row: number) => h - 32 - row * rowH;
    const x = (col: number, boss: boolean) => (boss ? 50 : ((col + 0.5) / m.columns) * 100);
    const lines = m.nodes
      .flatMap((n) => n.next.map((t) => [n, m.nodes[t]!] as const))
      .map(([a, b]) => {
        const walked = r.path.includes(a.id) && r.path.includes(b.id);
        return `<line x1="${x(a.col, false)}%" y1="${y(a.row)}" x2="${x(b.col, b.kind === 'boss')}%" y2="${y(b.row)}" class="${walked ? 'walked' : ''}"/>`;
      })
      .join('');
    const nodes = m.nodes
      .map((n) => {
        const can = open.has(n.id);
        const been = r.path.includes(n.id);
        return `<button type="button" class="node k-${n.kind}${can ? ' open' : ''}${been ? ' been' : ''}${r.at === n.id ? ' here' : ''}" data-act="node" data-node="${n.id}" data-focus-key="node-${n.id}"
          style="left:${x(n.col, n.kind === 'boss')}%;top:${y(n.row)}px" ${can ? '' : 'disabled'} title="${KIND_NAME[n.kind]}" aria-label="${KIND_NAME[n.kind]}${can ? ', you can sail here' : ''}">${KIND_LETTER[n.kind]}</button>`;
      })
      .join('');
    const act = this.content.acts[r.act]!;
    const legend = Object.keys(KIND_LETTER)
      .map((k) => `<span class="lg"><span class="node mini k-${k}">${KIND_LETTER[k]}</span>${KIND_NAME[k]}</span>`)
      .join('');
    return `<section class="panel map" id="panel">
      <h2>${esc(act.name)} <small>Act ${r.act + 1}</small></h2>
      <p class="note">Choose where to sail next. The boss waits at the top.</p>
      <div class="legend">${legend}</div>
      <div class="chart" style="height:${h}px"><svg width="100%" height="${h}">${lines}</svg>${nodes}</div>
    </section>`;
  }

  private rewardHtml(r: Run): string {
    const w = r.reward!;
    const charmName = (id: string) => this.content.charms.find((c) => c.id === id)!;
    const cards = w.cardsDone
      ? `<p class="note">${w.cardTaken ? `Added ${esc(cardDef(this.content, w.cardTaken).name)} to your deck.` : 'You left the cards.'}</p>`
      : `<p class="note">Add one card to your deck, or skip.</p>
         <div class="grid">${w.cards.map((id, i) => this.cardHtml({ id, plus: false }, '', `data-act="take-card" data-index="${i}" data-focus-key="rc-${i}"`)).join('')}</div>
         <button type="button" data-act="skip-cards" data-focus-key="skip">Skip cards</button>`;
    const charm = w.charm ? `<p class="got">Charm: <b>${esc(charmName(w.charm).name)}</b> &mdash; ${esc(charmName(w.charm).text)}</p>` : '';
    const boss = w.charmChoices.length
      ? `<p class="note">${w.charmTaken ? `Took ${esc(charmName(w.charmTaken).name)}.` : 'The boss leaves something behind. Take one charm:'}</p>
         <div class="charm-choices">${w.charmChoices
           .map((id, i) => `<button type="button" class="charm-card${w.charmTaken === id ? ' taken' : ''}" data-act="take-charm" data-index="${i}" data-focus-key="ch-${i}" ${w.charmTaken ? 'disabled' : ''}><b>${esc(charmName(id).name)}</b><span>${esc(charmName(id).text)}</span></button>`)
           .join('')}</div>`
      : '';
    const canGo = !(w.charmChoices.length && !w.charmTaken);
    const next = w.kind === 'boss' ? 'Sail to the next sea' : 'Back to the map';
    return `<section class="panel room reward" id="panel">
      <h2>${w.kind === 'boss' ? 'The deep falls quiet' : 'Victory'}</h2>
      <p class="got">${ICON.coin} <b>+${w.gold}</b> gold</p>
      ${charm}${boss}${cards}
      <button type="button" class="big primary" data-act="continue" data-focus-key="continue" ${canGo ? '' : 'disabled'}>${next}</button>
    </section>`;
  }

  private shopHtml(r: Run): string {
    const s = r.shop!;
    const cards = s.cards
      .map((it, i) => `<div class="ware">${this.cardHtml({ id: it.id, plus: false }, it.sold ? 'sold' : '', `data-act="buy" data-kind="card" data-index="${i}" data-focus-key="bc-${i}" ${it.sold || r.gold < it.price ? 'disabled' : ''}`)}<span class="price">${it.sold ? 'sold' : `${it.price} gold`}</span></div>`)
      .join('');
    const charms = s.charms
      .map((it, i) => {
        const c = this.content.charms.find((x) => x.id === it.id)!;
        return `<button type="button" class="charm-card" data-act="buy" data-kind="charm" data-index="${i}" data-focus-key="bh-${i}" ${it.sold || r.gold < it.price ? 'disabled' : ''}><b>${esc(c.name)}</b><span>${esc(c.text)}</span><span class="price">${it.sold ? 'sold' : `${it.price} gold`}</span></button>`;
      })
      .join('');
    return `<section class="panel room shop" id="panel">
      <h2>The Floating Market</h2>
      <p class="note">You have <b>${r.gold}</b> gold.</p>
      <div class="grid">${cards}</div>
      <div class="charm-choices">${charms}</div>
      <div class="row">
        <button type="button" data-act="remove" data-focus-key="remove" ${s.removed || r.gold < s.removePrice || r.deck.length <= 1 ? 'disabled' : ''}>Remove a card (${s.removePrice} gold)</button>
        <button type="button" class="primary" data-act="leave" data-focus-key="leave">Leave</button>
      </div>
    </section>`;
  }
}

/** A framed game (the Studio play frame) may not move focus before the player's first click;
 * the browser refuses and logs a violation. Top-level pages always may. */
function mayFocus(): boolean {
  return window.self === window.top || !!(navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation?.hasBeenActive;
}
