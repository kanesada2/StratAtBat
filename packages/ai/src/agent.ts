import {
  CARD_TYPES,
  DIRS,
  comboPath,
  combosFromHand,
  comboId,
  ALL_COMBOS,
  type Action,
  type Combo,
  type Dir,
  type Game,
  type GameState,
  type Rng,
} from '@atbat/core';
import { poolCounts } from './belief';
import type { AiConfig } from './config';
import { comboValues, solveStart, type StartSolution } from './equilibrium';
import { BatterModel } from './model';
import { pitcherView, publicView, type PitcherView, type PublicView } from './view';

/** 価値の配列から softmax でサンプリング（温度 0 なら最大値） */
export function softmaxPick(rng: Rng, values: readonly number[], temperature: number): number {
  let best = 0;
  for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i;
  if (!(temperature > 0)) return best;
  const w = values.map((v) => Math.exp((v - values[best]) / temperature));
  return rng.weighted(w);
}

// ---------------- 解のキャッシュ（公開情報だけをキーにする） ----------------

const cache = new Map<string, StartSolution>();
function solutionKey(v: PublicView, cfg: AiConfig, s: number): string {
  return [
    v.batter.id,
    v.pitcher.id,
    poolCounts(v.pitcherSpec, v.discard).join('.'),
    v.balls,
    v.strikes,
    v.budget,
    v.bases.filter((b) => b >= 0).length,
    s,
    JSON.stringify(cfg.solver),
    JSON.stringify(cfg.runValues),
    JSON.stringify(cfg.batter.comboPrior),
  ].join('|');
}
function solve(v: PublicView, cfg: AiConfig, model: BatterModel, s: number): StartSolution {
  const key = solutionKey(v, cfg, s);
  let sol = cache.get(key);
  if (!sol) {
    sol = solveStart(model, s, cfg.solver);
    if (cache.size > 2000) cache.clear();
    cache.set(key, sol);
  }
  return sol;
}

// ---------------- 投手 ----------------

export function decideStamina(v: PitcherView, cfg: AiConfig): Action {
  if (cfg.pitcher.changeWhenExhausted && v.relievers.length > 0) {
    const best = v.relievers.reduce((a, b) => (b.player.pitcherScore > a.player.pitcherScore ? b : a));
    return { type: 'stamina', choice: 'change', player: best.index };
  }
  return { type: 'stamina', choice: 'continue' };
}

export interface PitchPlan {
  start: number;
  /** 投手から見た価値（= −打者側の期待価値） */
  value: number;
  /** この初期位置での、自分の手札で作れる組み合わせの混合戦略 */
  mix: { combo: Combo; p: number; batterValue: number }[];
}

/** 投手AI：初期位置ごとに読み合いを解き、自分の手札で作れる組み合わせの混合戦略と価値を求める */
export function planPitches(v: PitcherView, cfg: AiConfig, rng?: Rng): PitchPlan[] {
  const g = v.geo;
  const model = new BatterModel(v, cfg);
  const combos = combosFromHand(v.hand);
  let starts: number[] = [];
  for (let s = 0; s < g.cells; s++) if (combos.some((c) => comboPath(g, s, c))) starts.push(s);
  const K = cfg.pitcher.startSample;
  if (K > 0 && rng && starts.length > K) starts = rng.shuffle([...starts]).slice(0, K);
  const out: PitchPlan[] = [];
  for (const s of starts) {
    const sol = solve(v, cfg, model, s);
    const ev = comboValues(sol);
    const own = combos.filter((c) => comboPath(g, s, c));
    const ids = own.map(comboId);
    const vals = ids.map((i) => -ev[i]);
    const T = cfg.solver.pitcherTemp;
    const best = Math.max(...vals);
    const w = vals.map((x) => (T > 0 ? Math.exp((x - best) / T) : x === best ? 1 : 0));
    const sum = w.reduce((a, b) => a + b, 0);
    const mix = own.map((combo, k) => ({ combo, p: w[k] / sum, batterValue: ev[ids[k]] }));
    out.push({ start: s, value: mix.reduce((a, m) => a - m.p * m.batterValue, 0), mix });
  }
  return out;
}

export function decidePitch(v: PitcherView, cfg: AiConfig, rng: Rng): Action {
  const g = v.geo;
  if (cfg.pitcher.mode === 'random') {
    const all: { combo: Combo; start: number }[] = [];
    for (const combo of combosFromHand(v.hand))
      for (let s = 0; s < g.cells; s++) if (comboPath(g, s, combo)) all.push({ combo, start: s });
    const p = rng.pick(all);
    return { type: 'pitch', combo: p.combo, start: p.start };
  }
  const plans = planPitches(v, cfg, rng);
  const sp = plans[softmaxPick(rng, plans.map((p) => p.value), cfg.pitcher.startTemperature)];
  const m = sp.mix[rng.weighted(sp.mix.map((x) => x.p))];
  return { type: 'pitch', combo: m.combo, start: sp.start };
}

// ---------------- 打者 ----------------

export function decidePlace(s: GameState, cfg: AiConfig, rng: Rng, max: number): Action {
  const v = publicView(s);
  const p = v.pitch!;
  if (max <= 0) return { type: 'place', cells: [] };
  if (cfg.batter.mode === 'random') {
    const n = rng.int(max + 1);
    const near = [p.ball, ...DIRS.map((d) => v.geo.move[d][p.ball]).filter((c) => c >= 0)];
    return { type: 'place', cells: Array.from({ length: n }, () => rng.pick(near)) };
  }
  const model = new BatterModel(v, cfg);
  const T = cfg.batter.temperature;
  let zc = 0;
  zc = p.placed;
  const left = v.budget - p.placed;
  if (p.stage === 1) {
    const sol = solve(v, cfg, model, p.start);
    const plan = sol.plans[rng.weighted(Array.from(sol.beta))];
    return { type: 'place', cells: plan.cells.slice(0, max) };
  }
  if (p.stage === 2) {
    const d = p.revealed[0] as Dir;
    const sol = solve(v, cfg, model, p.start);
    const b1 = p.ball;
    const b2 = v.geo.move[d][b1];
    const q1 = b2 < 0 ? 1 : sol.q1[DIRS.indexOf(d)];
    const opts = model.stage2Options(zc, p.markers[b1], b2 >= 0 ? p.markers[b2] : 0, b1, b2, q1, max, left);
    const o = opts[softmaxPick(rng, opts.map((x) => x.v), T)];
    return { type: 'place', cells: [...Array(o.a).fill(b1), ...Array(o.c).fill(b2)] };
  }
  const opts = model.stage3Options(zc, p.markers[p.ball], p.ball, max);
  const o = opts[softmaxPick(rng, opts.map((x) => x.v), T)];
  return { type: 'place', cells: Array(o.k).fill(p.ball) };
}

export function decideSwing(s: GameState, cfg: AiConfig, rng: Rng): Action {
  const v = publicView(s);
  const p = v.pitch!;
  if (cfg.batter.mode === 'random') return { type: 'swing', swing: rng.next() < 0.5 };
  const model = new BatterModel(v, cfg);
  const power = p.revealed[0] === 'P' ? 2 : p.revealed[1] === 'P' ? 1 : 0;
  const sv = model.swingValue(p.markers[p.ball], p.ball, power);
  const tv = model.takeValue(p.ball);
  const i = softmaxPick(rng, [tv, sv], cfg.batter.swingTemperature);
  return { type: 'swing', swing: i === 1 };
}

/** 打者から見た、投手の球種の推定（UIのヒント表示などに使える） */
export function estimateCombos(s: GameState, cfg: AiConfig): { combo: Combo; p: number }[] {
  const v = publicView(s);
  if (!v.pitch) return [];
  const model = new BatterModel(v, cfg);
  const sol = solve(v, cfg, model, v.pitch.start);
  return ALL_COMBOS.map((combo, i) => ({ combo, p: sol.pi[i] })).filter((x) => x.p > 0);
}

// ---------------- まとめ ----------------

/** 現在の手番の行動を決める */
export function decide(game: Game, cfg: AiConfig, rng: Rng): Action {
  const s = game.s;
  const pend = game.pending();
  switch (pend.phase) {
    case 'stamina':
      return decideStamina(pitcherView(s), cfg);
    case 'pitch':
      return decidePitch(pitcherView(s), cfg, rng);
    case 'place':
      return decidePlace(s, cfg, rng, pend.max);
    case 'swing':
      return decideSwing(s, cfg, rng);
    case 'over':
      throw new Error('game over');
  }
}

export { CARD_TYPES };
