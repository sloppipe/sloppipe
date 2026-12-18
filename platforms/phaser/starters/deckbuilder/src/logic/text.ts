// Card text is written from a card's effects, so what a card says is always what it does.

import { DEBUFFS, STATUS_INFO, type CardDef, type CardFace, type CardOp, type Content, type FoeOp } from './content.ts';

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function opText(content: Content, o: CardOp, all: boolean): string {
  const every = all ? ' to every foe' : '';
  switch (o.op) {
    case 'damage':
      return `Deal ${o.n} damage${every}${o.times && o.times > 1 ? ` ${o.times} times` : ''}.`;
    case 'damageBlock':
      return `Deal damage equal to your Block${every}.`;
    case 'block':
      return `Gain ${o.n} Block.`;
    case 'apply': {
      const s = STATUS_INFO[o.status];
      if (DEBUFFS.includes(o.status)) return `Apply ${o.n} ${s.name}${every}.`;
      if (o.status === 'moored') return 'Keep your Block next turn.';
      return `Gain ${o.n} ${s.name}.`;
    }
    case 'double':
      return `Double ${all ? 'every foe\u2019s' : 'the foe\u2019s'} ${STATUS_INFO[o.status].name}.`;
    case 'draw':
      return `Draw ${plural(o.n, 'card')}.`;
    case 'energy':
      return `Gain ${o.n} energy.`;
    case 'heal':
      return `Heal ${o.n} HP.`;
    case 'lose':
      return `Lose ${o.n} HP.`;
    case 'addCard': {
      const c = content.cards.find((x) => x.id === o.card);
      return `Add ${o.n} ${c?.name ?? o.card}${o.n > 1 ? 's' : ''} to your hand.`;
    }
  }
}

export function face(card: CardDef, plus: boolean): CardFace {
  return plus ? card.plus : card;
}

export function cardText(content: Content, card: CardDef, plus = false): string {
  const f = face(card, plus);
  const parts = f.effects.map((o) => opText(content, o, card.target === 'all'));
  if (f.exhaust) parts.push('Exhaust.');
  return parts.join(' ');
}

export function cardName(card: CardDef, plus = false): string {
  return plus ? `${card.name}+` : card.name;
}

export function moveSummary(effects: FoeOp[]): string {
  return effects
    .map((o) => {
      if (o.op === 'damage') return `hit for ${o.n}${o.times && o.times > 1 ? ` \u00d7${o.times}` : ''}`;
      if (o.op === 'block') return `block ${o.n}`;
      if (o.op === 'heal') return `heal ${o.n}`;
      const s = STATUS_INFO[o.status].name;
      return DEBUFFS.includes(o.status) ? `apply ${o.n} ${s} to you` : `gain ${o.n} ${s}${o.allies ? ' (all foes)' : ''}`;
    })
    .join(', ');
}
