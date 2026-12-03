import type { BatterPartDef } from './config';
import type { BatterProfile, HitResult, HitRule } from './types';

const PRIORITY: HitResult[] = ['HR', '2B', '1B'];

function ruleMatches(rule: HitRule, sortedDesc: readonly number[]): boolean {
  for (let i = 0; i < rule.need.length; i++) if ((sortedDesc[i] ?? 0) < rule.need[i]) return false;
  return true;
}

/** 降順に並んだ出目に対する判定（汎用：打者の hitRules を評価） */
export function judgeSorted(sortedDesc: readonly number[], rules: readonly HitRule[]): HitResult | 'OUT' {
  for (const res of PRIORITY) {
    for (const r of rules) if (r.result === res && ruleMatches(r, sortedDesc)) return res;
  }
  return 'OUT';
}

export function judgeDice(dice: readonly number[], rules: readonly HitRule[]): HitResult | 'OUT' {
  return judgeSorted([...dice].sort((a, b) => b - a), rules);
}

export type HitDist = Record<HitResult | 'OUT', number>;
const distCache = new Map<string, HitDist>();

/** d 個のダイスでの結果分布（上位K個の出目の分布を DP で厳密計算） */
export function hitDistribution(rules: readonly HitRule[], d: number): HitDist {
  const key = JSON.stringify(rules) + '|' + d;
  const hit = distCache.get(key);
  if (hit) return hit;
  const K = Math.max(1, ...rules.map((r) => r.need.length));
  let states = new Map<string, { top: number[]; p: number }>();
  states.set('', { top: [], p: 1 });
  for (let i = 0; i < d; i++) {
    const next = new Map<string, { top: number[]; p: number }>();
    for (const { top, p } of states.values()) {
      for (let f = 1; f <= 6; f++) {
        const t = [...top, f].sort((a, b) => b - a).slice(0, K);
        const k = t.join(',');
        const e = next.get(k);
        if (e) e.p += p / 6;
        else next.set(k, { top: t, p: p / 6 });
      }
    }
    states = next;
  }
  const out: HitDist = { OUT: 0, '1B': 0, '2B': 0, HR: 0 };
  for (const { top, p } of states.values()) out[judgeSorted(top, rules)] += p;
  distCache.set(key, out);
  return out;
}

/** d = ボールのマスのマーカー数 − (ゾーン外なら penalty) − 球威 */
export function computeD(markersAtBall: number, inZone: boolean, power: number, outsidePenalty: number): number {
  return markersAtBall - (inZone ? 0 : outsidePenalty) - power;
}

export type SwingKind = 'whiff' | 'foul' | 'roll';
/** foulAt: ファウルになる d の値（これ未満は空振り、これより大きければ d 個のダイスを振る） */
export function swingKind(markersAtBall: number, d: number, foulAt = 0): SwingKind {
  if (markersAtBall <= 0 || d < foulAt) return 'whiff';
  if (d === foulAt) return 'foul';
  return 'roll';
}

/** 基準値に部品を適用して打者能力を作る */
export function applyParts(base: BatterProfile, parts: readonly BatterPartDef[]): BatterProfile {
  const p: BatterProfile = {
    total: base.total,
    limits: [...base.limits] as [number, number, number],
    threshold: base.threshold,
    hitRules: base.hitRules.map((r) => ({ result: r.result, need: [...r.need] })),
  };
  for (const part of parts) {
    const e = part.effect;
    p.total += e.total ?? 0;
    p.limits[0] += e.l1 ?? 0;
    p.limits[1] += e.l2 ?? 0;
    p.limits[2] += e.l3 ?? 0;
    p.threshold += e.threshold ?? 0;
    if (e.setRule) {
      p.hitRules = p.hitRules.filter((r) => r.result !== e.setRule!.result);
      p.hitRules.push({ result: e.setRule.result, need: [...e.setRule.need] });
    }
    if (e.addRule) p.hitRules.push({ result: e.addRule.result, need: [...e.addRule.need] });
    if (e.removeResult) p.hitRules = p.hitRules.filter((r) => r.result !== e.removeResult);
  }
  p.total = Math.max(1, p.total);
  p.limits = p.limits.map((l) => Math.max(0, l)) as [number, number, number];
  p.threshold = Math.max(1, p.threshold);
  return p;
}

export function describeHitRules(rules: readonly HitRule[]): string {
  const label: Record<HitResult, string> = { HR: '本', '2B': '二', '1B': '単' };
  return PRIORITY.flatMap((res) => rules.filter((r) => r.result === res).map((r) => `${label[res]}:${r.need.join('-')}`)).join(' ');
}
