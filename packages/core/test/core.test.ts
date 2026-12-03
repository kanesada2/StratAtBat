import { describe, expect, it } from 'vitest';
import {
  ALL_COMBOS,
  Game,
  Rng,
  RuleError,
  applyParts,
  combosFromHand,
  comboPath,
  computeD,
  defaultGen,
  defaultRules,
  deepMerge,
  generatePitcherSpec,
  generateTeam,
  geometry,
  hitDistribution,
  isLegalCombo,
  judgeDice,
  legalPitches,
  makeTeam,
  rc27,
  emptyLine,
  addPA,
  swingKind,
  deckSize,
  type Card,
  type Combo,
  type GameEvent,
  type Player,
  type RulesConfig,
  type Team,
  type DeckSpec,
} from '../src';

const rules = defaultRules;
const g = geometry(rules);
const cell = (x: number, y: number) => y * 5 + x;

function player(i: number, deck: DeckSpec = { power: 30, breaks: { L: 15, D: 15 } }, over: Partial<Player['batter']> = {}): Player {
  return {
    id: `p${i}`,
    name: `P${i}`,
    batter: { ...rules.baseBatter, ...over },
    batterParts: [],
    pitcher: deck,
    batterScore: 0,
    pitcherScore: 5 - i,
  };
}
function team(name: string, deck?: DeckSpec, over?: Partial<Player['batter']>): Team {
  return makeTeam(name, [0, 1, 2, 3, 4].map((i) => player(i, deck, over)));
}

function pitch(game: Game, combo: Combo, start: number, place: number[][] = [], swing?: boolean): GameEvent[] {
  const s = game.s;
  const t = s.teams[1 - s.half];
  t.pitcher.hand = [combo[0], combo[1], 'P', 'P', 'L', 'L'];
  const ev = [...game.act({ type: 'pitch', combo, start })];
  let i = 0;
  while (game.s.phase === 'place') ev.push(...game.act({ type: 'place', cells: place[i++] ?? [] }));
  if (game.s.phase === 'swing') ev.push(...game.act({ type: 'swing', swing: swing ?? false }));
  return ev;
}

describe('合法手', () => {
  it('[球威, 変化] は不可、変化2枚は同方向のみ', () => {
    expect(isLegalCombo(['P', 'L'])).toBe(false);
    expect(isLegalCombo(['L', 'R'])).toBe(false);
    expect(isLegalCombo(['L', 'L'])).toBe(true);
    expect(isLegalCombo(['L', 'P'])).toBe(true);
    expect(isLegalCombo(['P', 'P'])).toBe(true);
  });
  it('手札から組み合わせを列挙', () => {
    expect(combosFromHand(['P', 'L', 'R', 'D', 'DL', 'DR']).length).toBe(5);
    expect(combosFromHand(['L', 'R'])).toEqual([]);
    expect(combosFromHand(['L', 'L', 'P'])).toEqual([['L', 'P'], ['L', 'L']]);
    expect(combosFromHand(['P', 'P'])).toEqual([['P', 'P']]);
  });
  it('盤外への移動は不可', () => {
    expect(comboPath(g, cell(0, 2), ['L', 'P'])).toBeNull();
    expect(comboPath(g, cell(1, 2), ['L', 'L'])).toBeNull();
    expect(comboPath(g, cell(1, 2), ['L', 'P'])).toEqual([cell(0, 2), cell(0, 2)]);
    expect(comboPath(g, cell(2, 3), ['D', 'D'])).toBeNull();
    expect(comboPath(g, cell(2, 2), ['DR', 'DR'])).toEqual([cell(3, 3), cell(4, 4)]);
    const lp = legalPitches(g, ['L', 'L', 'P', 'P', 'P', 'P']);
    for (const p of lp) expect(comboPath(g, p.start, p.combo)).not.toBeNull();
    // 直球25 + 左1マス20 + 左2マス15
    expect(lp.length).toBe(25 + 20 + 15);
  });
  it('6枚の手札には必ず合法手がある（全列挙）', () => {
    const types: Card[] = ['P', 'L', 'R', 'DR', 'DL', 'D'];
    const rec = (hand: Card[], from: number): void => {
      if (hand.length === 6) {
        expect(combosFromHand(hand).length).toBeGreaterThan(0);
        return;
      }
      for (let i = from; i < types.length; i++) rec([...hand, types[i]], i);
    };
    rec([], 0);
  });
});

describe('ダイス判定', () => {
  const base = rules.baseBatter.hitRules;
  it('基準', () => {
    expect(judgeDice([6], base)).toBe('1B');
    expect(judgeDice([5, 4], base)).toBe('OUT');
    expect(judgeDice([6, 5], base)).toBe('2B');
    expect(judgeDice([6, 6], base)).toBe('HR');
    expect(judgeDice([6, 3, 1], base)).toBe('1B');
  });
  it('分布が仕様の表と一致', () => {
    const d2 = hitDistribution(base, 2);
    expect(d2['1B']).toBeCloseTo(8 / 36, 6);
    expect(d2['2B']).toBeCloseTo(2 / 36, 6);
    expect(d2.HR).toBeCloseTo(1 / 36, 6);
    const d4 = hitDistribution(base, 4);
    expect(d4.HR).toBeCloseTo(0.132, 3);
    expect(d4.OUT).toBeCloseTo(0.482, 3);
  });
  it('部品で条件が変わる', () => {
    const parts = defaultGen.batterParts;
    const get = (id: string) => parts.find((p) => p.id === id)!;
    const hrw = applyParts(rules.baseBatter, [get('HRwide')]);
    expect(judgeDice([6, 5], hrw.hitRules)).toBe('HR');
    expect(judgeDice([6, 4], hrw.hitRules)).toBe('1B');
    const w2 = applyParts(rules.baseBatter, [get('2Bwide')]);
    expect(judgeDice([6, 4], w2.hitRules)).toBe('2B');
    const h3 = applyParts(rules.baseBatter, [get('HR666')]);
    expect(judgeDice([6, 6], h3.hitRules)).toBe('2B');
    expect(judgeDice([6, 6, 6], h3.hitRules)).toBe('HR');
    const n2 = applyParts(rules.baseBatter, [get('no2B')]);
    expect(judgeDice([6, 5], n2.hitRules)).toBe('1B');
    const s55 = applyParts(rules.baseBatter, [get('55single')]);
    expect(judgeDice([5, 5], s55.hitRules)).toBe('1B');
    const t = applyParts(rules.baseBatter, [get('T+1'), get('total-1'), get('L1-1')]);
    expect(t.threshold).toBe(4);
    expect(t.total).toBe(rules.baseBatter.total - 1);
    expect(t.limits).toEqual([4, 3, 2]);
  });
});

describe('d の計算', () => {
  it('ゾーン外 −1、球威を引く', () => {
    expect(computeD(3, true, 2, 1)).toBe(1);
    expect(computeD(3, false, 2, 1)).toBe(0);
    expect(computeD(2, false, 2, 1)).toBe(-1);
    expect(swingKind(0, 0)).toBe('whiff');
    expect(swingKind(2, -1)).toBe('whiff');
    expect(swingKind(2, 0)).toBe('foul');
    expect(swingKind(3, 1)).toBe('roll');
    // foulAt=1：0以下は空振り、1でファウル、2以上でダイス
    expect(swingKind(2, 0, 1)).toBe('whiff');
    expect(swingKind(2, 1, 1)).toBe('foul');
    expect(swingKind(3, 2, 1)).toBe('roll');
  });
});

describe('1球の進行', () => {
  it('直球：投入は1回だけ、球威2', () => {
    const game = new Game(rules, team('A'), team('B'), 1);
    const s = game.s;
    s.teams[1].pitcher.hand = ['P', 'P', 'L', 'L', 'D', 'D'];
    game.act({ type: 'pitch', combo: ['P', 'P'], start: cell(2, 2) });
    expect(game.pending()).toMatchObject({ phase: 'place', stage: 1, max: 5 });
    const ev = game.act({ type: 'place', cells: [cell(2, 2)] });
    expect(ev.some((e) => e.type === 'stop' && e.power === 2)).toBe(true);
    expect(game.s.phase).toBe('swing');
  });
  it('1マス変化：投入2の後めくって停止、以降投入不可', () => {
    const game = new Game(rules, team('A'), team('B'), 1);
    game.s.teams[1].pitcher.hand = ['L', 'P', 'L', 'L', 'D', 'D'];
    game.act({ type: 'pitch', combo: ['L', 'P'], start: cell(2, 2) });
    game.act({ type: 'place', cells: [] });
    expect(game.s.pitch!.ball).toBe(cell(1, 2));
    expect(game.pending()).toMatchObject({ phase: 'place', stage: 2, max: 3 });
    expect(() => game.act({ type: 'place', cells: [1, 2, 3, 4] })).toThrow(RuleError);
    game.act({ type: 'place', cells: [cell(1, 2)] });
    expect(game.s.phase).toBe('swing');
    expect(game.s.pitch!.power).toBe(1);
  });
  it('2マス変化：投入3まで、球威0', () => {
    const game = new Game(rules, team('A'), team('B'), 1);
    game.s.teams[1].pitcher.hand = ['D', 'D', 'P', 'P', 'L', 'L'];
    game.act({ type: 'pitch', combo: ['D', 'D'], start: cell(2, 1) });
    game.act({ type: 'place', cells: [] });
    game.act({ type: 'place', cells: [] });
    expect(game.s.pitch!.ball).toBe(cell(2, 3));
    expect(game.pending()).toMatchObject({ phase: 'place', stage: 3, max: 2 });
    game.act({ type: 'place', cells: [cell(2, 3)] });
    expect(game.s.phase).toBe('swing');
    expect(game.s.pitch!.power).toBe(0);
  });
  it('総数を超えて置けない', () => {
    const game = new Game(rules, team('A', undefined, { total: 4 }), team('B'), 1);
    game.s.teams[1].pitcher.hand = ['D', 'D', 'P', 'P', 'L', 'L'];
    game.act({ type: 'pitch', combo: ['D', 'D'], start: cell(2, 1) });
    expect(game.pending()).toMatchObject({ max: 4 });
    game.act({ type: 'place', cells: [0, 0, 0] });
    expect(game.pending()).toMatchObject({ stage: 2, max: 1 });
  });
  it('不正な投球は拒否', () => {
    const game = new Game(rules, team('A'), team('B'), 1);
    game.s.teams[1].pitcher.hand = ['L', 'L', 'P', 'P', 'D', 'D'];
    expect(() => game.act({ type: 'pitch', combo: ['P', 'L'], start: 12 })).toThrow(RuleError);
    expect(() => game.act({ type: 'pitch', combo: ['L', 'L'], start: cell(1, 2) })).toThrow(RuleError);
    expect(() => game.act({ type: 'pitch', combo: ['R', 'P'], start: 12 })).toThrow(RuleError);
  });
  it('強制スイング：盤上のマーカー合計が閾値以上', () => {
    const game = new Game(rules, team('A'), team('B'), 1);
    const ev = pitch(game, ['P', 'P'], cell(0, 0), [[cell(2, 2), cell(1, 1), cell(0, 0)]]);
    expect(ev.some((e) => e.type === 'forcedSwing')).toBe(true);
    expect(ev.some((e) => e.type === 'whiff')).toBe(true);
    expect(game.s.strikes).toBe(1);
  });
  it('ゾーン外のマーカーも強制スイングの数に入る', () => {
    const game = new Game(rules, team('A'), team('B'), 1);
    const ev = pitch(game, ['P', 'P'], cell(2, 2), [[cell(0, 0), cell(4, 4), cell(2, 2)]]);
    expect(ev.some((e) => e.type === 'forcedSwing')).toBe(true);
  });
  it('ボールのマスにマーカーがなくても、盤上の合計が閾値以上なら強制スイング（空振り）', () => {
    const game = new Game(rules, team('A'), team('B'), 1);
    const ev = pitch(game, ['P', 'P'], cell(0, 0), [[cell(2, 2), cell(2, 2), cell(1, 1)]]);
    expect(ev.some((e) => e.type === 'forcedSwing')).toBe(true);
    expect(ev.some((e) => e.type === 'whiff')).toBe(true);
    expect(ev.some((e) => e.type === 'noMarkerTake')).toBe(false);
    expect(game.s.strikes).toBe(1);
  });
  it('閾値未満でボールのマスにマーカーがなければ見逃し', () => {
    const game = new Game(rules, team('A'), team('B'), 1);
    const ev = pitch(game, ['P', 'P'], cell(0, 0), [[cell(2, 2), cell(2, 2)]]);
    expect(ev.some((e) => e.type === 'noMarkerTake')).toBe(true);
    expect(game.s.balls).toBe(1);
  });
  it('閾値未満なら強制されない', () => {
    const game = new Game(rules, team('A'), team('B'), 1);
    game.s.teams[1].pitcher.hand = ['P', 'P', 'L', 'L', 'D', 'D'];
    game.act({ type: 'pitch', combo: ['P', 'P'], start: cell(0, 0) });
    game.act({ type: 'place', cells: [cell(2, 2), cell(0, 0)] });
    expect(game.s.phase).toBe('swing');
  });
});

describe('スイング結果とカウント', () => {
  it('ファウル：2ストライクではカウント不変', () => {
    const game = new Game(rules, team('A'), team('B'), 1);
    // 直球をボールゾーンに、マーカー5つ → d = 5 - 2 - 2 = 1（foulAt=1 でファウル）
    expect(rules.foulAt).toBe(1);
    pitch(game, ['P', 'P'], cell(0, 0), [[0, 0, 0, 0, 0]], true);
    expect(game.s.strikes).toBe(1);
    pitch(game, ['P', 'P'], cell(0, 0), [[0, 0, 0, 0, 0]], true);
    expect(game.s.strikes).toBe(2);
    pitch(game, ['P', 'P'], cell(0, 0), [[0, 0, 0, 0, 0]], true);
    expect(game.s.strikes).toBe(2);
  });
  it('ボールゾーンではダイスを2個除いて判定する', () => {
    expect(rules.outsideZonePenalty).toBe(2);
    // 直球をボールゾーンに、マーカー3つ → d = 3 - 2 - 2 = -1 → 空振り
    const game = new Game(rules, team('A'), team('B'), 1);
    const ev = pitch(game, ['P', 'P'], cell(0, 0), [[0, 0, 0]], true);
    expect(ev.some((e) => e.type === 'whiff')).toBe(true);
    // 2マス変化（球威0）でボールゾーン、マーカー4つ → d = 2 → ダイス2個
    const g2 = new Game(rules, team('A'), team('B'), 1);
    const ev2 = pitch(g2, ['D', 'D'], cell(0, 2), [[cell(0, 4), cell(0, 4)], [], [cell(0, 4), cell(0, 4)]], true);
    const dice = ev2.find((e) => e.type === 'dice');
    expect(dice && dice.type === 'dice' && dice.dice.length).toBe(2);
  });
  it('三振と四球', () => {
    const game = new Game(rules, team('A'), team('B'), 1);
    for (let i = 0; i < 3; i++) pitch(game, ['P', 'P'], cell(2, 2), [[]], false);
    expect(game.s.outs).toBe(1);
    expect(game.s.paLog[0].result).toBe('K');
    for (let i = 0; i < 4; i++) pitch(game, ['P', 'P'], cell(0, 0), [[]], false);
    expect(game.s.paLog[1].result).toBe('BB');
    expect(game.s.bases).toEqual([game.s.paLog[1].batter, -1, -1]);
  });
  it('マーカーなしならスイングの選択はなく見逃し（ゾーン内ならストライク）', () => {
    const game = new Game(rules, team('A'), team('B'), 1);
    const ev = pitch(game, ['P', 'P'], cell(2, 2), [[0]], true);
    expect(ev.some((e) => e.type === 'noMarkerTake')).toBe(true);
    expect(ev.some((e) => e.type === 'whiff')).toBe(false);
    expect(game.s.strikes).toBe(1);
  });
  it('d < 0 なら空振り', () => {
    const game = new Game(rules, team('A'), team('B'), 1);
    const ev = pitch(game, ['P', 'P'], cell(2, 2), [[12]], true);
    expect(ev.some((e) => e.type === 'whiff')).toBe(true);
  });
  it('d ≥ 1 でダイスを d 個振る', () => {
    const game = new Game(rules, team('A'), team('B'), 1);
    const ev = pitch(game, ['P', 'P'], cell(2, 2), [[12, 12, 12, 12, 12]], true);
    const dice = ev.find((e) => e.type === 'dice');
    expect(dice && dice.type === 'dice' && dice.dice.length).toBe(3);
  });
});

describe('走者', () => {
  function withBases(bases: [number, number, number]) {
    const game = new Game(rules, team('A'), team('B'), 1);
    game.s.bases = bases;
    return game;
  }
  it('安打は塁打数だけ進む', () => {
    const game = withBases([10, 11, 12]);
    // @ts-expect-error private
    const runs = game.advance(9, 1);
    expect(runs).toBe(1);
    expect(game.s.bases).toEqual([9, 10, 11]);
    const g2 = withBases([10, -1, 12]);
    // @ts-expect-error private
    expect(g2.advance(9, 2)).toBe(1);
    expect(g2.s.bases).toEqual([-1, 9, 10]);
    const g3 = withBases([10, 11, 12]);
    // @ts-expect-error private
    expect(g3.advance(9, 4)).toBe(4);
    expect(g3.s.bases).toEqual([-1, -1, -1]);
  });
  it('四球は押し出しのみ', () => {
    const g1 = withBases([-1, 11, 12]);
    // @ts-expect-error private
    expect(g1.walk(9)).toBe(0);
    expect(g1.s.bases).toEqual([9, 11, 12]);
    const g2 = withBases([10, -1, 12]);
    // @ts-expect-error private
    expect(g2.walk(9)).toBe(0);
    expect(g2.s.bases).toEqual([9, 10, 12]);
    const g3 = withBases([10, 11, 12]);
    // @ts-expect-error private
    expect(g3.walk(9)).toBe(1);
    expect(g3.s.bases).toEqual([9, 10, 11]);
  });
});

describe('スタミナと交代', () => {
  const small: DeckSpec = { power: 6, breaks: { L: 0 } };
  it('山札と手札を使い切ると選択、続投で疲労ボーナス', () => {
    const game = new Game(rules, team('A'), team('B', small), 1);
    expect(deckSize(small)).toBe(6);
    for (let i = 0; i < 3; i++) {
      game.act({ type: 'pitch', combo: ['P', 'P'], start: 0 });
      game.act({ type: 'place', cells: [] });
      if (game.s.phase === 'swing') game.act({ type: 'swing', swing: false });
    }
    expect(game.s.phase).toBe('stamina');
    const ev = game.act({ type: 'stamina', choice: 'continue' });
    expect(ev.some((e) => e.type === 'fatigue' && e.cycle === 1)).toBe(true);
    expect(game.s.teams[1].pitcher.hand.length).toBe(6);
    game.act({ type: 'pitch', combo: ['P', 'P'], start: 0 });
    expect(game.pending()).toMatchObject({ phase: 'place', max: 5 });
    expect(game.s.pitch!.fatigued).toBe(true);
  });
  it('2周目 +2、3周目 +4（総数の上限）', () => {
    const game = new Game(rules, team('A', undefined, { total: 5 }), team('B', small), 1);
    game.s.teams[1].pitcher.cycle = 2;
    game.s.teams[1].pitcher.hand = ['L', 'L', 'P', 'P', 'P', 'P'];
    game.act({ type: 'pitch', combo: ['L', 'L'], start: 12 });
    game.act({ type: 'place', cells: [0, 0, 0, 0, 0] });
    game.act({ type: 'place', cells: [0, 0, 0] });
    expect(game.pending()).toMatchObject({ stage: 3, max: 1 });
  });
  it('再登板は不可、打席途中の交代も可', () => {
    const game = new Game(rules, team('A'), team('B'), 1);
    const starter = game.s.teams[1].pitcher.player;
    pitch(game, ['P', 'P'], 0, [[]], false);
    const other = [0, 1, 2, 3, 4].find((i) => i !== starter)!;
    game.act({ type: 'changePitcher', player: other });
    expect(game.s.teams[1].pitcher.player).toBe(other);
    expect(game.s.balls).toBe(1);
    expect(() => game.act({ type: 'changePitcher', player: starter })).toThrow(RuleError);
  });
  it('控えがいなければ自動で続投', () => {
    const game = new Game(rules, team('A'), team('B', small), 1);
    game.s.teams[1].used = [0, 1, 2, 3, 4];
    for (let i = 0; i < 3; i++) {
      game.act({ type: 'pitch', combo: ['P', 'P'], start: 0 });
      game.act({ type: 'place', cells: [] });
      if (game.s.phase === 'swing') game.act({ type: 'swing', swing: false });
    }
    expect(game.s.phase).toBe('pitch');
    expect(game.s.teams[1].pitcher.cycle).toBe(1);
  });
});

describe('イニング・延長・引き分け・サヨナラ', () => {
  function strikeoutHalf(game: Game) {
    for (let k = 0; k < 3; k++) for (let i = 0; i < 3; i++) pitch(game, ['P', 'P'], 12, [[]], false);
  }
  function walk(game: Game) {
    for (let i = 0; i < 4; i++) pitch(game, ['P', 'P'], 0, [[]], false);
  }
  it('5回まで同点なら引き分け', () => {
    const game = new Game(rules, team('A'), team('B'), 1);
    for (let h = 0; h < 10; h++) strikeoutHalf(game);
    expect(game.s.result).toBe('draw');
    expect(game.s.inning).toBe(5);
  });
  it('後攻リードなら最終回裏は省略', () => {
    const game = new Game(rules, team('A'), team('B'), 1);
    strikeoutHalf(game); // 1表
    for (let i = 0; i < 4; i++) walk(game); // 押し出し1点
    strikeoutHalf(game); // 1裏
    for (let h = 0; h < 3; h++) strikeoutHalf(game); // 2表,2裏,3表
    expect(game.s.result).toBe('home');
    expect(game.s.half).toBe(0);
  });
  it('サヨナラで即終了', () => {
    const game = new Game(rules, team('A'), team('B'), 1);
    for (let h = 0; h < 5; h++) strikeoutHalf(game); // 3表まで
    expect(game.s.inning).toBe(3);
    expect(game.s.half).toBe(1);
    for (let i = 0; i < 3; i++) walk(game);
    expect(game.s.result).toBe(null);
    walk(game);
    expect(game.s.result).toBe('home');
    expect(game.s.score).toEqual([0, 1]);
  });
  it('延長：4回に入る', () => {
    const game = new Game(rules, team('A'), team('B'), 1);
    for (let h = 0; h < 6; h++) strikeoutHalf(game);
    expect(game.s.inning).toBe(4);
    expect(game.s.result).toBe(null);
  });
});

describe('生成と統計', () => {
  it('投手の山札は制約を満たす', () => {
    const rng = new Rng(5);
    for (let i = 0; i < 500; i++) {
      const spec = generatePitcherSpec(defaultGen, rng);
      const n = deckSize(spec);
      expect(n % 2).toBe(0);
      expect(n).toBeGreaterThanOrEqual(40);
      expect(n).toBeLessThanOrEqual(80);
      const counts = Object.values(spec.breaks);
      expect(counts.length).toBeGreaterThanOrEqual(1);
      expect(counts.length).toBeLessThanOrEqual(4);
      for (const c of counts) {
        expect(c).toBeGreaterThanOrEqual(5);
        expect(c).toBeLessThanOrEqual(25);
      }
    }
  });
  it('チーム生成は再現可能', () => {
    const a = generateTeam(rules, defaultGen, new Rng(42), 'A');
    const b = generateTeam(rules, defaultGen, new Rng(42), 'A');
    expect(a).toEqual(b);
    expect(a.players.length).toBe(5);
  });
  it('RC27', () => {
    const l = emptyLine();
    const rec = (result: any) => addPA(l, { result, pitches: 1, fatiguedPitches: 0, runs: 0 } as any);
    rec('1B');
    rec('HR');
    rec('OUT');
    rec('BB');
    // H=2 BB=1 TB=5 AB=3 → RC = 3*5/4 = 3.75, outs=1 → 101.25
    expect(rc27(l)).toBeCloseTo(101.25);
  });
  it('設定のマージ', () => {
    const r = deepMerge<RulesConfig>(rules, { innings: 9, baseBatter: { total: 7 } });
    expect(r.innings).toBe(9);
    expect(r.baseBatter.total).toBe(7);
    expect(r.baseBatter.limits).toEqual([5, 3, 2]);
  });
  it('ALL_COMBOS は全て合法', () => {
    for (const c of ALL_COMBOS) expect(isLegalCombo(c)).toBe(true);
  });
});
