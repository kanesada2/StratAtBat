import rulesJson from '../../../config/rules.json';
import genJson from '../../../config/generation.json';
import type { BatterProfile, HitRule } from './types';

export interface RulesConfig {
  gridSize: number;
  zoneMin: number;
  zoneMax: number;
  innings: number;
  maxInnings: number;
  outsPerInning: number;
  strikesForOut: number;
  ballsForWalk: number;
  handSize: number;
  fatigueBonusPerCycle: number;
  outsideZonePenalty: number;
  /** ファウルになる d の値（これ未満は空振り） */
  foulAt: number;
  baseBatter: BatterProfile;
}

export interface PartEffect {
  total?: number;
  l1?: number;
  l2?: number;
  l3?: number;
  threshold?: number;
  setRule?: HitRule;
  addRule?: HitRule;
  removeResult?: HitRule['result'];
}

export interface BatterPartDef {
  id: string;
  name: string;
  kind: 'strong' | 'weak';
  score: number;
  requiresWeak?: boolean;
  effect: PartEffect;
}

export interface GenConfig {
  batterParts: BatterPartDef[];
  exclusive: string[][];
  batterMaxParts: number;
  batterCandidates: number;
  pitcher: {
    deckMean: number;
    deckSd: number;
    deckMin: number;
    deckMax: number;
    powerRatioMin: number;
    powerRatioMax: number;
    dirCountWeights: number[];
    perDirMin: number;
    perDirMax: number;
  };
  pitcherScore: {
    perDeckCard: number;
    deckCenter: number;
    perPowerPct: number;
    powerCenter: number;
    perDir: number;
    dirCenter: number;
  };
  balance: { totalTarget: number; noiseSd: number };
  teamSize: number;
  names: string[];
}

export const defaultRules: RulesConfig = rulesJson as RulesConfig;
export const defaultGen: GenConfig = genJson as GenConfig;

/** 設定の上書き用ディープマージ（配列は置き換え）。 */
export function deepMerge<T>(base: T, over: unknown): T {
  if (over === undefined || over === null) return base;
  if (typeof base !== 'object' || base === null || Array.isArray(base) || typeof over !== 'object' || Array.isArray(over)) {
    return over as T;
  }
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(over as Record<string, unknown>)) {
    out[k] = k in out ? deepMerge(out[k], v) : v;
  }
  return out as T;
}
