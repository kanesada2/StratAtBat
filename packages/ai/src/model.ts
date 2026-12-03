import { DIRS, hitDistribution, startLegalMasks, type Geometry } from '@atbat/core';
import { maskDistribution, poolCounts } from './belief';
import type { AiConfig } from './config';
import type { PublicView } from './view';

const MAX_D = 16;
const legalMaskCache = new WeakMap<Geometry, number[]>();
export function legalMasks(g: Geometry): number[] {
  let m = legalMaskCache.get(g);
  if (!m) legalMaskCache.set(g, (m = startLegalMasks(g)));
  return m;
}

export function priorVector(cfg: AiConfig): number[] {
  const p = cfg.batter.comboPrior;
  return [p.straight, ...DIRS.map(() => p.break1), ...DIRS.map(() => p.break2)];
}

/**
 * 打者の評価モデル。公開情報だけから作られるので、
 * 打者AIは自分の判断に、投手AIは「打者がどう反応するか」の予測に使う。
 */
export class BatterModel {
  readonly g: Geometry;
  readonly T: number;
  readonly pen: number;
  readonly foulAt: number;
  readonly budget: number;
  readonly limits: readonly number[];
  readonly strikeV: number;
  readonly ballV: number;
  readonly foulV: number;
  readonly hitEV: number[];
  readonly dist: Map<number, number>;
  readonly prior: number[];

  constructor(v: PublicView, cfg: AiConfig) {
    const rv = cfg.runValues;
    const r = v.rules;
    this.g = v.geo;
    this.T = v.batter.batter.threshold;
    this.pen = r.outsideZonePenalty;
    this.foulAt = r.foulAt ?? 0;
    this.budget = v.budget;
    this.limits = v.batter.batter.limits;
    this.strikeV = v.strikes + 1 >= r.strikesForOut ? rv.K : rv.strike;
    this.ballV = v.balls + 1 >= r.ballsForWalk ? rv.BB : rv.ball;
    this.foulV = v.strikes < r.strikesForOut - 1 ? this.strikeV : 0;
    // 走者がいるほど安打の価値を少し上げる
    const onBase = v.bases.filter((b) => b >= 0).length;
    const hitScale = 1 + 0.25 * onBase;
    this.hitEV = [];
    for (let d = 0; d <= MAX_D; d++) {
      if (d === 0) {
        this.hitEV.push(0);
        continue;
      }
      const h = hitDistribution(v.batter.batter.hitRules, d);
      this.hitEV.push(h.OUT * rv.out + hitScale * (h['1B'] * rv['1B'] + h['2B'] * rv['2B'] + h.HR * rv.HR));
    }
    this.dist = maskDistribution(poolCounts(v.pitcherSpec, v.discard), r.handSize);
    this.prior = priorVector(cfg);
  }

  /** スイングした場合の価値（m = ボールのマスのマーカー数, w = 球威） */
  swingValue(m: number, f: number, w: number): number {
    const d = m - w - (this.g.inZone[f] ? 0 : this.pen);
    if (m <= 0 || d < this.foulAt) return this.strikeV;
    if (d === this.foulAt) return this.foulV;
    return this.hitEV[Math.min(d, MAX_D)];
  }
  takeValue(f: number): number {
    return this.g.inZone[f] ? this.strikeV : this.ballV;
  }
  /** 最終位置 f・球威 w が確定したときの結果の価値（盤上のマーカー合計 zc で強制スイング判定） */
  outcome(zc: number, m: number, f: number, w: number): number {
    // 強制スイングでなく、ボールのマスにマーカーがなければ必ず見逃し
    if (m <= 0 && zc < this.T) return this.takeValue(f);
    const sv = this.swingValue(m, f, w);
    if (zc >= this.T) return sv;
    const tv = this.takeValue(f);
    return sv > tv ? sv : tv;
  }
  /** 強制スイングの数に入るか（盤上ならどこでも1） */
  z(c: number): number {
    return c >= 0 ? 1 : 0;
  }

  /** 投入3：最終位置が確定している。f に k 個置く */
  stage3Options(zc: number, m: number, f: number, rem: number): { k: number; v: number }[] {
    const out = [];
    const zf = this.z(f);
    for (let k = 0; k <= rem; k++) out.push({ k, v: this.outcome(zc + k * zf, m + k, f, 0) });
    return out;
  }
  stage3(zc: number, m: number, f: number, rem: number): number {
    let best = -Infinity;
    const zf = this.z(f);
    for (let k = 0; k <= rem; k++) {
      const v = this.outcome(zc + k * zf, m + k, f, 0);
      if (v > best) best = v;
    }
    return best;
  }

  /** 投入2：ボールは b1。止まる（球威1, 確率 q1）か、b2 へもう1マス（球威0）。 */
  stage2Options(
    zc: number,
    m1: number,
    m2: number,
    b1: number,
    b2: number,
    q1: number,
    rem2: number,
    budgetLeft: number,
  ): { a: number; c: number; v: number }[] {
    const out = [];
    const z1 = this.z(b1);
    const z2 = this.z(b2);
    const L3 = this.limits[2];
    for (let a = 0; a <= rem2; a++) {
      const cMax = b2 >= 0 ? rem2 - a : 0;
      for (let c = 0; c <= cMax; c++) {
        const zc2 = zc + a * z1 + c * z2;
        let v = q1 > 0 ? q1 * this.outcome(zc2, m1 + a, b1, 1) : 0;
        if (q1 < 1 && b2 >= 0) {
          const rem3 = Math.max(0, Math.min(L3, budgetLeft - a - c));
          v += (1 - q1) * this.stage3(zc2, m2 + c, b2, rem3);
        }
        out.push({ a, c, v });
      }
    }
    return out;
  }
  /** stage2Options の最大値（割り当てなし）。選んだ a, c は bestA / bestC に入る */
  bestA = 0;
  bestC = 0;
  stage2Best(zc: number, m1: number, m2: number, b1: number, b2: number, q1: number, rem2: number, budgetLeft: number): number {
    const z1 = this.z(b1);
    const z2 = this.z(b2);
    const L3 = this.limits[2];
    let best = -Infinity;
    for (let a = 0; a <= rem2; a++) {
      const cMax = b2 >= 0 ? rem2 - a : 0;
      for (let c = 0; c <= cMax; c++) {
        const zc2 = zc + a * z1 + c * z2;
        let v = q1 > 0 ? q1 * this.outcome(zc2, m1 + a, b1, 1) : 0;
        if (q1 < 1 && b2 >= 0) {
          const rem3 = Math.max(0, Math.min(L3, budgetLeft - a - c));
          v += (1 - q1) * this.stage3(zc2, m2 + c, b2, rem3);
        }
        if (v > best) {
          best = v;
          this.bestA = a;
          this.bestC = c;
        }
      }
    }
    return best;
  }
  stage2(zc: number, m1: number, m2: number, b1: number, b2: number, q1: number, rem2: number, budgetLeft: number): number {
    let best = -Infinity;
    for (const o of this.stage2Options(zc, m1, m2, b1, b2, q1, rem2, budgetLeft)) if (o.v > best) best = o.v;
    return best;
  }
}
