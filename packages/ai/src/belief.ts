import { CARD_TYPES, DIRS, countCards, deckCounts, type Card, type DeckSpec } from '@atbat/core';

const BINOM: number[][] = [];
for (let n = 0; n <= 200; n++) {
  BINOM[n] = [1];
  for (let k = 1; k <= n; k++) BINOM[n][k] = (BINOM[n - 1][k - 1] ?? 0) + (k < n ? BINOM[n - 1][k] : 0);
}
function binom(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  return n <= 200 ? BINOM[n][k] : Math.exp(lnC(n, k));
}
function lnC(n: number, k: number): number {
  let s = 0;
  for (let i = 0; i < k; i++) s += Math.log(n - i) - Math.log(i + 1);
  return s;
}

/** 未使用カード（山札＋手札）の構成 = 山札構成 − 捨て札。CARD_TYPES 順 */
export function poolCounts(spec: DeckSpec, discard: readonly Card[]): number[] {
  const all = deckCounts(spec);
  const used = countCards(discard);
  return CARD_TYPES.map((c) => Math.max(0, all[c] - used[c]));
}

/** 手札の構成から、作れる組み合わせ（combo id）のビットマスク */
function maskOf(c: number[]): number {
  let m = 0;
  const p = c[0];
  if (p >= 2) m |= 1;
  for (let i = 0; i < DIRS.length; i++) {
    if (c[1 + i] >= 1 && p >= 1) m |= 1 << (1 + i);
    if (c[1 + i] >= 2) m |= 1 << (6 + i);
  }
  return m;
}

/**
 * 手札（pool から h 枚の非復元抽出）の構成を全列挙し、
 * 「作れる組み合わせのマスク」ごとの確率を返す（多変量超幾何分布で厳密）。
 */
export function maskDistribution(pool: number[], handSize: number): Map<number, number> {
  const N = pool.reduce((a, b) => a + b, 0);
  const h = Math.min(handSize, N);
  const total = binom(N, h);
  const out = new Map<number, number>();
  const c = new Array(pool.length).fill(0);
  const rec = (i: number, left: number, w: number) => {
    if (i === pool.length - 1) {
      if (left > pool[i]) return;
      c[i] = left;
      const p = (w * binom(pool[i], left)) / total;
      if (p > 0) {
        const m = maskOf(c);
        out.set(m, (out.get(m) ?? 0) + p);
      }
      return;
    }
    for (let k = 0; k <= Math.min(left, pool[i]); k++) {
      c[i] = k;
      rec(i + 1, left - k, w * binom(pool[i], k));
    }
  };
  rec(0, h, 1);
  return out;
}

/**
 * 初期位置 start が見えたときの、各 combo id の確率。
 * 投手モデル：手札で作れて盤内に収まる組み合わせから prior に比例して選ぶ。
 */
export function comboProbs(
  dist: Map<number, number>,
  legalMask: number,
  prior: readonly number[],
): Float64Array {
  const out = new Float64Array(11);
  let total = 0;
  for (const [mask, p] of dist) {
    const m = mask & legalMask;
    if (!m) continue;
    let wsum = 0;
    for (let i = 0; i < 11; i++) if (m & (1 << i)) wsum += prior[i];
    if (wsum <= 0) continue;
    for (let i = 0; i < 11; i++) if (m & (1 << i)) out[i] += (p * prior[i]) / wsum;
    total += p;
  }
  if (total > 0) for (let i = 0; i < 11; i++) out[i] /= total;
  return out;
}
