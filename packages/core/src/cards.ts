import type { Geometry } from './grid';
import { CARD_TYPES, DIRS, type Card, type Combo, type DeckSpec, type Dir } from './types';

export function deckSize(spec: DeckSpec): number {
  let n = spec.power;
  for (const d of DIRS) n += spec.breaks[d] ?? 0;
  return n;
}

export function deckCounts(spec: DeckSpec): Record<Card, number> {
  const c = { P: spec.power } as Record<Card, number>;
  for (const d of DIRS) c[d] = spec.breaks[d] ?? 0;
  return c;
}

export function buildDeck(spec: DeckSpec): Card[] {
  const deck: Card[] = [];
  for (let i = 0; i < spec.power; i++) deck.push('P');
  for (const d of DIRS) for (let i = 0; i < (spec.breaks[d] ?? 0); i++) deck.push(d);
  return deck;
}

export function countCards(cards: readonly Card[]): Record<Card, number> {
  const c = { P: 0, L: 0, R: 0, DR: 0, DL: 0, D: 0 } as Record<Card, number>;
  for (const x of cards) c[x]++;
  return c;
}

/** 全11種の組み合わせ。id 0 = 直球, 1..5 = 変化X+球威, 6..10 = 変化X+変化X */
export const ALL_COMBOS: readonly Combo[] = [
  ['P', 'P'],
  ...DIRS.map((d) => [d, 'P'] as const),
  ...DIRS.map((d) => [d, d] as const),
];

export function comboId(c: Combo): number {
  if (c[0] === 'P') return 0;
  const i = DIRS.indexOf(c[0] as Dir);
  return c[1] === 'P' ? 1 + i : 6 + i;
}

export function isLegalCombo(c: Combo): boolean {
  if (c[0] === 'P') return c[1] === 'P';
  return c[1] === 'P' || c[1] === c[0];
}

/** 球威の枚数（0..2） */
export function comboPower(c: Combo): number {
  return (c[0] === 'P' ? 1 : 0) + (c[1] === 'P' ? 1 : 0);
}

export type PitchKind = 'straight' | 'break1' | 'break2';
export function comboKind(c: Combo): PitchKind {
  if (c[0] === 'P') return 'straight';
  return c[1] === 'P' ? 'break1' : 'break2';
}

export function comboDir(c: Combo): Dir | null {
  return c[0] === 'P' ? null : (c[0] as Dir);
}

/** 手札から作れる合法な組み合わせ（重複なし） */
export function combosFromHand(hand: readonly Card[]): Combo[] {
  const c = countCards(hand);
  const out: Combo[] = [];
  if (c.P >= 2) out.push(ALL_COMBOS[0]);
  DIRS.forEach((d, i) => {
    if (c[d] >= 1 && c.P >= 1) out.push(ALL_COMBOS[1 + i]);
  });
  DIRS.forEach((d, i) => {
    if (c[d] >= 2) out.push(ALL_COMBOS[6 + i]);
  });
  return out;
}

export function handHasCombo(hand: readonly Card[], combo: Combo): boolean {
  if (!isLegalCombo(combo)) return false;
  const c = countCards(hand);
  if (combo[0] === combo[1]) return c[combo[0]] >= 2;
  return c[combo[0]] >= 1 && c[combo[1]] >= 1;
}

/** ボールの軌跡：[1枚目めくり後, 2枚目めくり後] の位置。盤外に出るなら null */
export function comboPath(g: Geometry, start: number, combo: Combo): [number, number] | null {
  let pos = start;
  const out: number[] = [];
  for (const card of combo) {
    if (card !== 'P') {
      pos = g.move[card][pos];
      if (pos < 0) return null;
    }
    out.push(pos);
  }
  return out as [number, number];
}

export function finalPos(g: Geometry, start: number, combo: Combo): number {
  const p = comboPath(g, start, combo);
  return p ? p[1] : -1;
}

export function startLegal(g: Geometry, combo: Combo, start: number): boolean {
  return start >= 0 && start < g.cells && isLegalCombo(combo) && comboPath(g, start, combo) !== null;
}

export interface PitchChoice {
  combo: Combo;
  start: number;
}

export function legalPitches(g: Geometry, hand: readonly Card[]): PitchChoice[] {
  const out: PitchChoice[] = [];
  for (const combo of combosFromHand(hand)) {
    for (let s = 0; s < g.cells; s++) if (comboPath(g, s, combo)) out.push({ combo, start: s });
  }
  return out;
}

/** startLegalMask[start] = その初期位置で盤内に収まる combo id のビットマスク */
export function startLegalMasks(g: Geometry): number[] {
  const masks: number[] = [];
  for (let s = 0; s < g.cells; s++) {
    let m = 0;
    ALL_COMBOS.forEach((c, i) => {
      if (comboPath(g, s, c)) m |= 1 << i;
    });
    masks.push(m);
  }
  return masks;
}

export function removeCards(hand: Card[], cards: readonly Card[]): void {
  for (const c of cards) {
    const i = hand.indexOf(c);
    if (i < 0) throw new Error(`card ${c} not in hand`);
    hand.splice(i, 1);
  }
}

export { CARD_TYPES };
