export type Dir = 'L' | 'R' | 'DR' | 'DL' | 'D';
/** 投手視点の方向。x は右が正、y は下が正。 */
export const DIRS: readonly Dir[] = ['L', 'R', 'DR', 'DL', 'D'];
export const DIR_VEC: Record<Dir, readonly [number, number]> = {
  L: [-1, 0],
  R: [1, 0],
  DR: [1, 1],
  DL: [-1, 1],
  D: [0, 1],
};
export const DIR_LABEL: Record<Dir, string> = { L: '左', R: '右', DR: '右下', DL: '左下', D: '下' };

/** 'P' = 球威カード、それ以外は変化カード（方向）。 */
export type Card = 'P' | Dir;
export const CARD_TYPES: readonly Card[] = ['P', ...DIRS];

export type Combo = readonly [Card, Card];
export type HitResult = '1B' | '2B' | 'HR';
export type PAResult = HitResult | 'BB' | 'K' | 'OUT';

/** need: 出目を降順に並べたとき、i 番目が need[i] 以上なら成立。 */
export interface HitRule {
  result: HitResult;
  need: number[];
}

export interface BatterProfile {
  total: number;
  limits: [number, number, number];
  threshold: number;
  hitRules: HitRule[];
}

export interface DeckSpec {
  power: number;
  breaks: Partial<Record<Dir, number>>;
}

export interface Player {
  id: string;
  name: string;
  batter: BatterProfile;
  batterParts: string[];
  pitcher: DeckSpec;
  batterScore: number;
  pitcherScore: number;
}

export interface Team {
  name: string;
  players: Player[];
  /** 打順（players のインデックス） */
  order: number[];
  /** 先発投手（players のインデックス） */
  starter: number;
}
