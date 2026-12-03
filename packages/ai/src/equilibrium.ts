import { DIRS } from '@atbat/core';
import { legalMasks, type BatterModel } from './model';

/**
 * 1球の「初期位置 s が公開された後」の読み合いを、
 *   打者：投入1の配置（plan）  vs  投手：伏せた組み合わせ（combo id）
 * の行列ゲームとして近似し、平滑化した仮想プレイ（smooth fictitious play）で混合戦略を求める。
 * 投入2・3は、推定した投手の混合戦略から得た条件付き確率に対する最善応答として U に織り込む。
 *
 * 参照するのは公開情報（モデル）だけなので、打者AI・投手AIのどちらが使ってもズルにはならない。
 */
const MEMO = new Float64Array(5 * 16 * 16 * 16 * 16 * 2);
const MEMO_STAMP = new Int32Array(5 * 16 * 16 * 16 * 16);
let stamp = 0;

export interface Plan {
  cells: number[];
  /** [cell, n] の組 */
  parts: [number, number][];
}

export interface StartSolution {
  s: number;
  plans: Plan[];
  /** 合法な combo id */
  combos: number[];
  /** U[plan * 11 + combo] = 打者側の価値 */
  U: Float64Array;
  /** 打者の混合戦略（plans 上） */
  beta: Float64Array;
  /** マスク別の投手の混合戦略 */
  masks: { mask: number; p: number; sigma: Float64Array }[];
  /** 投手の組み合わせの周辺確率（公開情報からの推定） */
  pi: Float64Array;
  /** 変化方向ごとの「1マスで止まる」確率 */
  q1: Float64Array;
}

export interface SolveOptions {
  batterTemp: number;
  pitcherTemp: number;
  iterations: number;
  passes: number;
}

function buildPlans(model: BatterModel, s: number, legal: number): Plan[] {
  const g = model.g;
  const L1 = Math.min(model.limits[0], model.budget);
  const plans: Plan[] = [{ cells: [], parts: [] }];
  const cells = new Set<number>([s]);
  const pairs: [number, number][] = [];
  DIRS.forEach((d, i) => {
    const can1 = legal & (1 << (1 + i));
    const can2 = legal & (1 << (6 + i));
    if (!can1 && !can2) return;
    const b1 = g.move[d][s];
    cells.add(b1);
    pairs.push([s, b1]);
    if (can2) {
      const b2 = g.move[d][b1];
      cells.add(b2);
      pairs.push([b1, b2], [s, b2]);
    }
  });
  const mk = (parts: [number, number][]): Plan => ({
    parts,
    cells: parts.flatMap(([c, n]) => Array(n).fill(c)),
  });
  for (const c of cells) for (let n = 1; n <= L1; n++) plans.push(mk([[c, n]]));
  for (const [a, b] of pairs)
    for (let n1 = 1; n1 < L1; n1++) for (let n2 = 1; n1 + n2 <= L1; n2++) plans.push(mk([[a, n1], [b, n2]]));
  return plans;
}

export function solveStart(model: BatterModel, s: number, opt: SolveOptions): StartSolution {
  const g = model.g;
  const legal = legalMasks(g)[s];
  const combos: number[] = [];
  for (let i = 0; i < 11; i++) if (legal & (1 << i)) combos.push(i);
  const nC = combos.length;
  const allPlans = buildPlans(model, s, legal);

  // マスク（初期位置で使えるものに制限）
  const mm = new Map<number, number>();
  for (const [mask, p] of model.dist) {
    const m = mask & legal;
    if (m) mm.set(m, (mm.get(m) ?? 0) + p);
  }
  let tot = 0;
  for (const p of mm.values()) tot += p;
  // マスクを combos 上のローカル添字で持つ
  const masks = [...mm.entries()].map(([mask, p]) => {
    const idx: number[] = [];
    for (let k = 0; k < nC; k++) if (mask & (1 << combos[k])) idx.push(k);
    const sigma = new Float64Array(nC);
    let w = 0;
    for (const k of idx) w += model.prior[combos[k]];
    for (const k of idx) sigma[k] = model.prior[combos[k]] / w;
    return { mask, p: p / tot, sigma, idx };
  });

  const pi = new Float64Array(nC);
  const q1 = new Float64Array(5);
  const computePi = () => {
    pi.fill(0);
    for (const m of masks) for (const k of m.idx) pi[k] += m.p * m.sigma[k];
    for (let i = 0; i < 5; i++) {
      const k1 = combos.indexOf(1 + i);
      const k2 = combos.indexOf(6 + i);
      const a = k1 >= 0 ? pi[k1] : 0;
      const b = k2 >= 0 ? pi[k2] : 0;
      q1[i] = k2 < 0 ? 1 : a + b > 0 ? a / (a + b) : 0.5;
    }
  };
  computePi();

  // 各プランの要約（盤上のマーカー数、関係するマスのマーカー数）
  const L2 = model.limits[1];
  const L3 = model.limits[2];
  const NP = allPlans.length;
  const pzc = new Int32Array(NP);
  const pleft = new Int32Array(NP);
  const pm = new Int32Array(NP * g.cells);
  for (let p = 0; p < NP; p++) {
    let zc = 0;
    let n = 0;
    for (const [c, k] of allPlans[p].parts) {
      zc += k * model.z(c);
      n += k;
      pm[p * g.cells + c] += k;
    }
    pzc[p] = zc;
    pleft[p] = model.budget - n;
  }
  const dirB1 = new Int32Array(5);
  const dirB2 = new Int32Array(5);
  for (let i = 0; i < 5; i++) {
    const b1 = g.move[DIRS[i]][s];
    dirB1[i] = b1;
    dirB2[i] = b1 >= 0 ? g.move[DIRS[i]][b1] : -1;
  }
  const ck = new Int32Array(11).fill(-1);
  combos.forEach((c, k) => (ck[c] = k));

  const fillRows = (rows: Float64Array) => {
    stamp++;
    for (let p = 0; p < NP; p++) {
      const zc = pzc[p];
      const left = pleft[p];
      const base = p * g.cells;
      const rem2 = Math.max(0, Math.min(L2, left));
      const row = p * nC;
      if (ck[0] >= 0) rows[row + ck[0]] = model.outcome(zc, pm[base + s], s, 2);
      for (let i = 0; i < 5; i++) {
        const k1 = ck[1 + i];
        if (k1 < 0) continue;
        const b1 = dirB1[i];
        const b2 = dirB2[i];
        const m1 = pm[base + b1];
        const m2 = b2 >= 0 ? pm[base + b2] : 0;
        const key = (((i * 16 + Math.min(zc, 15)) * 16 + Math.min(m1, 15)) * 16 + Math.min(m2, 15)) * 16 + Math.min(left, 15);
        let v1: number, v2: number;
        if (MEMO_STAMP[key] === stamp) {
          v1 = MEMO[key * 2];
          v2 = MEMO[key * 2 + 1];
        } else {
          model.stage2Best(zc, m1, m2, b1, b2, q1[i], rem2, left);
          const oa = model.bestA;
          const oc = model.bestC;
          const zc2 = zc + oa * model.z(b1) + oc * model.z(b2);
          v1 = model.outcome(zc2, m1 + oa, b1, 1);
          v2 = b2 >= 0 ? model.stage3(zc2, m2 + oc, b2, Math.max(0, Math.min(L3, left - oa - oc))) : 0;
          MEMO_STAMP[key] = stamp;
          MEMO[key * 2] = v1;
          MEMO[key * 2 + 1] = v2;
        }
        rows[row + k1] = v1;
        const k2 = ck[6 + i];
        if (k2 >= 0) rows[row + k2] = v2;
      }
    }
  };

  const P = NP;
  const plans = allPlans;
  const U = new Float64Array(P * nC);
  fillRows(U);

  const beta = new Float64Array(P).fill(1 / P);
  const eu = new Float64Array(P);
  const ev = new Float64Array(nC);
  const br = new Float64Array(P);
  const sr = new Float64Array(nC);
  const bT = opt.batterTemp;
  const pT = opt.pitcherTemp;
  let t = 0;
  for (let pass = 0; pass < opt.passes; pass++) {
    if (pass > 0) fillRows(U);
    for (let it = 0; it < opt.iterations; it++) {
      t++;
      const a = 1 / (t + 1);
      // 打者の応答
      computePi();
      let best = -Infinity;
      for (let p = 0; p < P; p++) {
        let v = 0;
        const row = p * nC;
        for (let k = 0; k < nC; k++) v += pi[k] * U[row + k];
        eu[p] = v;
        if (v > best) best = v;
      }
      let sum = 0;
      for (let p = 0; p < P; p++) {
        const w = bT > 0 ? Math.exp((eu[p] - best) / bT) : eu[p] === best ? 1 : 0;
        br[p] = w;
        sum += w;
      }
      for (let p = 0; p < P; p++) beta[p] += (br[p] / sum - beta[p]) * a;
      // 投手の応答（マスクごと）
      ev.fill(0);
      for (let p = 0; p < P; p++) {
        const b = beta[p];
        if (b < 1e-7) continue;
        const row = p * nC;
        for (let k = 0; k < nC; k++) ev[k] -= b * U[row + k];
      }
      for (const m of masks) {
        if (m.p < 1e-6) continue;
        let mb = -Infinity;
        for (const k of m.idx) if (ev[k] > mb) mb = ev[k];
        let ms = 0;
        for (const k of m.idx) {
          const w = pT > 0 ? Math.exp((ev[k] - mb) / pT) : ev[k] === mb ? 1 : 0;
          sr[k] = w;
          ms += w;
        }
        for (const k of m.idx) m.sigma[k] += (sr[k] / ms - m.sigma[k]) * a;
      }
    }
    computePi();
  }

  // 11 種の添字に戻す
  const U11 = new Float64Array(P * 11);
  for (let p = 0; p < P; p++) for (let k = 0; k < nC; k++) U11[p * 11 + combos[k]] = U[p * nC + k];
  const pi11 = new Float64Array(11);
  for (let k = 0; k < nC; k++) pi11[combos[k]] = pi[k];
  return {
    s,
    plans,
    combos,
    U: U11,
    beta,
    masks: masks.map(({ mask, p, sigma }) => {
      const s11 = new Float64Array(11);
      for (let k = 0; k < nC; k++) s11[combos[k]] = sigma[k];
      return { mask, p, sigma: s11 };
    }),
    pi: pi11,
    q1,
  };
}

/** 打者の混合戦略に対する、各組み合わせの打者側の期待価値 */
export function comboValues(sol: StartSolution): Float64Array {
  const ev = new Float64Array(11);
  for (let p = 0; p < sol.plans.length; p++) {
    const b = sol.beta[p];
    if (b < 1e-9) continue;
    for (const c of sol.combos) ev[c] += b * sol.U[p * 11 + c];
  }
  return ev;
}
