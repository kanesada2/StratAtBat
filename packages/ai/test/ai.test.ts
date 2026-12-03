import { describe, expect, it } from 'vitest';
import { Game, Rng, defaultGen, defaultRules, generateTeam, legalPitches, type Combo } from '@atbat/core';
import { aiConfig, decide, decidePlace, maskDistribution, comboProbs, legalMasks } from '../src';

function newGame(seed: number) {
  const r = new Rng(seed);
  return new Game(defaultRules, generateTeam(defaultRules, defaultGen, r, 'A'), generateTeam(defaultRules, defaultGen, r, 'B'), seed);
}

function playOut(game: Game, preset: string, seed: number) {
  const cfg = aiConfig(preset);
  const rng = new Rng(seed);
  let n = 0;
  while (game.s.phase !== 'over') {
    game.act(decide(game, cfg, rng));
    if (++n > 100000) throw new Error('no termination');
  }
  return game;
}

describe('NPC', () => {
  it('ランダムAI・モデルAIで試合が最後まで進む', () => {
    for (let i = 0; i < 5; i++) {
      const g = playOut(newGame(i), 'random', i);
      expect(g.s.result).not.toBeNull();
    }
    const g = playOut(newGame(99), 'fast', 99);
    expect(g.s.result).not.toBeNull();
  }, 60000);

  it('同じシードなら同じ試合になる', () => {
    const a = playOut(newGame(7), 'fast', 7);
    const b = playOut(newGame(7), 'fast', 7);
    expect(a.s.paLog).toEqual(b.s.paLog);
  }, 60000);

  it('打者AIは伏せカードを見ない（伏せカードだけ違っても判断が同じ）', () => {
    const cfg = aiConfig('normal');
    const results: string[] = [];
    for (const combo of [
      ['P', 'P'],
      ['D', 'D'],
    ] as Combo[]) {
      const g = newGame(3);
      const slot = g.s.teams[1].pitcher;
      slot.hand = ['P', 'P', 'D', 'D', 'P', 'D'];
      slot.discard = [];
      g.act({ type: 'pitch', combo, start: 7 });
      const pend = g.pending();
      if (pend.phase !== 'place') throw new Error('expected place');
      results.push(JSON.stringify(decidePlace(g.s, cfg, new Rng(5), pend.max)));
    }
    expect(results[0]).toBe(results[1]);
  });

  it('手札推定：確率の合計は1、盤外に出る球種は0', () => {
    const g = newGame(1);
    const dist = maskDistribution([30, 15, 0, 0, 0, 15], 6);
    let tot = 0;
    for (const p of dist.values()) tot += p;
    expect(tot).toBeCloseTo(1, 9);
    const prior = new Array(11).fill(1);
    // 左端の列では「左」への変化は不可能
    const probs = comboProbs(dist, legalMasks(g.s.geo)[10], prior);
    expect(probs.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
    expect(probs[1]).toBe(0);
    expect(probs[6]).toBe(0);
  });

  it('投手AIは合法手だけを選ぶ', () => {
    const g = newGame(11);
    const cfg = aiConfig('fast');
    const rng = new Rng(1);
    for (let i = 0; i < 30 && g.s.phase !== 'over'; i++) {
      if (g.pending().phase === 'pitch') {
        const a = decide(g, cfg, rng);
        if (a.type === 'pitch') {
          const legal = legalPitches(g.s.geo, g.s.teams[1 - g.s.half].pitcher.hand);
          expect(legal.some((l) => l.start === a.start && l.combo[0] === a.combo[0] && l.combo[1] === a.combo[1])).toBe(true);
        }
        g.act(a);
      } else g.act(decide(g, cfg, rng));
    }
  });
});
