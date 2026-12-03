import { computeD, judgeDice, swingKind } from './batting';
import { buildDeck, combosFromHand, comboPath, comboPower, handHasCombo, isLegalCombo, removeCards } from './cards';
import type { RulesConfig } from './config';
import { geometry, type Geometry } from './grid';
import { Rng } from './rng';
import type { Card, Combo, DeckSpec, HitResult, PAResult, Player, Team } from './types';

export interface PitcherSlot {
  player: number;
  spec: DeckSpec;
  deck: Card[];
  hand: Card[];
  discard: Card[];
  /** 周回数（0 = 1周目）。疲労ボーナス = cycle × fatigueBonusPerCycle */
  cycle: number;
  pitchesThisCycle: number;
  pitches: number;
}

export interface TeamState {
  team: Team;
  orderIdx: number;
  pitcher: PitcherSlot;
  /** 登板済みの選手（再登板不可）。現在の投手も含む */
  used: number[];
}

export interface PitchState {
  /** 伏せられた2枚（非公開。AI/UIは revealed だけを見ること） */
  combo: Combo;
  start: number;
  ball: number;
  revealed: Card[];
  markers: number[];
  placed: number;
  stage: 1 | 2 | 3;
  power: number;
  fatigued: boolean;
}

export interface PARecord {
  inning: number;
  half: 0 | 1;
  batTeam: number;
  batter: number;
  pitTeam: number;
  pitcher: number;
  result: PAResult;
  pitches: number;
  fatiguedPitches: number;
  runs: number;
}

export interface CycleRecord {
  team: number;
  pitcher: number;
  pitches: number;
}

export type Phase = 'stamina' | 'pitch' | 'place' | 'swing' | 'over';

export interface GameState {
  rules: RulesConfig;
  geo: Geometry;
  teams: [TeamState, TeamState];
  inning: number;
  /** 0 = 表（team0 = 先攻が攻撃）, 1 = 裏 */
  half: 0 | 1;
  outs: number;
  balls: number;
  strikes: number;
  /** 一塁・二塁・三塁の走者（players インデックス、空は -1） */
  bases: [number, number, number];
  score: [number, number];
  line: [number[], number[]];
  phase: Phase;
  pitch: PitchState | null;
  paPitches: number;
  paFatigued: number;
  result: 'away' | 'home' | 'draw' | null;
  paLog: PARecord[];
  cycleLog: CycleRecord[];
  pitcherChanges: [number, number];
}

export type Action =
  | { type: 'stamina'; choice: 'continue' }
  | { type: 'stamina'; choice: 'change'; player: number }
  | { type: 'changePitcher'; player: number }
  | { type: 'pitch'; combo: Combo; start: number }
  | { type: 'place'; cells: number[] }
  | { type: 'swing'; swing: boolean };

export type GameEvent =
  | { type: 'halfStart'; inning: number; half: 0 | 1 }
  | { type: 'paStart'; team: number; batter: number }
  | { type: 'pitcherChange'; team: number; from: number; to: number }
  | { type: 'exhausted'; team: number; player: number }
  | { type: 'fatigue'; team: number; player: number; cycle: number }
  | { type: 'submit'; start: number }
  | { type: 'markers'; stage: 1 | 2 | 3; cells: number[] }
  | { type: 'reveal'; index: 0 | 1; card: Card; ball: number; moved: boolean }
  | { type: 'stop'; ball: number; power: number }
  | { type: 'forcedSwing' }
  | { type: 'noMarkerTake' }
  | { type: 'swing' }
  | { type: 'take' }
  | { type: 'whiff' }
  | { type: 'foul' }
  | { type: 'dice'; dice: number[]; result: HitResult | 'OUT'; d: number }
  | { type: 'call'; call: 'strike' | 'ball' }
  | { type: 'strikeout' }
  | { type: 'walk' }
  | { type: 'hit'; kind: HitResult }
  | { type: 'out' }
  | { type: 'runs'; team: number; runs: number }
  | { type: 'paEnd'; record: PARecord }
  | { type: 'halfEnd'; inning: number; half: 0 | 1 }
  | { type: 'gameOver'; result: 'away' | 'home' | 'draw'; walkoff: boolean };

export type Pending =
  | { phase: 'stamina'; team: number }
  | { phase: 'pitch'; team: number }
  | { phase: 'place'; team: number; stage: 1 | 2 | 3; max: number }
  | { phase: 'swing'; team: number }
  | { phase: 'over' };

export class RuleError extends Error {}

export function battingTeam(s: GameState): number {
  return s.half;
}
export function fieldingTeam(s: GameState): number {
  return 1 - s.half;
}
export function currentBatter(s: GameState): Player {
  const t = s.teams[s.half];
  return t.team.players[t.team.order[t.orderIdx]];
}
export function currentBatterIdx(s: GameState): number {
  const t = s.teams[s.half];
  return t.team.order[t.orderIdx];
}
export function currentPitcher(s: GameState): Player {
  const t = s.teams[1 - s.half];
  return t.team.players[t.pitcher.player];
}
/** 1球あたりのマーカー総数（疲労ボーナス込み） */
export function markerBudget(s: GameState): number {
  const p = s.teams[1 - s.half].pitcher;
  return currentBatter(s).batter.total + p.cycle * s.rules.fatigueBonusPerCycle;
}
export function placeMax(s: GameState): number {
  if (!s.pitch) return 0;
  const lim = currentBatter(s).batter.limits[s.pitch.stage - 1];
  return Math.max(0, Math.min(lim, markerBudget(s) - s.pitch.placed));
}
/** この球で盤上に置かれたマーカーの合計（強制スイングの判定に使う。ゾーンの内外は問わない） */
export function boardMarkers(s: GameState): number {
  return s.pitch ? s.pitch.placed : 0;
}
export function zoneMarkers(s: GameState): number {
  if (!s.pitch) return 0;
  let n = 0;
  for (const c of s.geo.zoneCells) n += s.pitch.markers[c];
  return n;
}
/** 交代可能な選手 */
export function availableRelievers(s: GameState, team: number): number[] {
  const t = s.teams[team];
  return t.team.players.map((_, i) => i).filter((i) => !t.used.includes(i));
}
export function isExhausted(slot: PitcherSlot): boolean {
  return slot.deck.length === 0 && combosFromHand(slot.hand).length === 0;
}

export class Game {
  s: GameState;
  rng: Rng;
  private readonly handSize: number;

  constructor(rules: RulesConfig, away: Team, home: Team, seed: number) {
    this.rng = new Rng(seed);
    this.handSize = rules.handSize;
    const geo = geometry(rules);
    const mk = (team: Team): TeamState => ({
      team,
      orderIdx: 0,
      pitcher: this.newSlot(team, team.starter),
      used: [team.starter],
    });
    this.s = {
      rules,
      geo,
      teams: [mk(away), mk(home)],
      inning: 1,
      half: 0,
      outs: 0,
      balls: 0,
      strikes: 0,
      bases: [-1, -1, -1],
      score: [0, 0],
      line: [[0], []],
      phase: 'pitch',
      pitch: null,
      paPitches: 0,
      paFatigued: 0,
      result: null,
      paLog: [],
      cycleLog: [],
      pitcherChanges: [0, 0],
    };
    this.startEvents = [
      { type: 'halfStart', inning: 1, half: 0 },
      { type: 'paStart', team: 0, batter: currentBatterIdx(this.s) },
    ];
    this.preparePitch(this.startEvents);
  }

  /** コンストラクタ時点で発生したイベント（UI 用） */
  startEvents: GameEvent[];

  private newSlot(team: Team, player: number): PitcherSlot {
    const spec = team.players[player].pitcher;
    const deck = this.rng.shuffle(buildDeck(spec));
    const slot: PitcherSlot = { player, spec, deck, hand: [], discard: [], cycle: 0, pitchesThisCycle: 0, pitches: 0 };
    this.draw(slot);
    return slot;
  }

  private draw(slot: PitcherSlot): void {
    while (slot.hand.length < this.handSize && slot.deck.length > 0) slot.hand.push(slot.deck.pop()!);
  }

  pending(): Pending {
    const s = this.s;
    switch (s.phase) {
      case 'over':
        return { phase: 'over' };
      case 'stamina':
      case 'pitch':
        return { phase: s.phase, team: fieldingTeam(s) };
      case 'place':
        return { phase: 'place', team: battingTeam(s), stage: s.pitch!.stage, max: placeMax(s) };
      case 'swing':
        return { phase: 'swing', team: battingTeam(s) };
    }
  }

  act(a: Action): GameEvent[] {
    const s = this.s;
    const ev: GameEvent[] = [];
    switch (s.phase) {
      case 'over':
        throw new RuleError('game is over');
      case 'stamina': {
        if (a.type !== 'stamina') throw new RuleError(`expected stamina, got ${a.type}`);
        if (a.choice === 'continue') this.reshuffle(ev);
        else this.changePitcher(a.player, ev);
        s.phase = 'pitch';
        this.preparePitch(ev);
        return ev;
      }
      case 'pitch': {
        if (a.type === 'changePitcher') {
          this.changePitcher(a.player, ev);
          this.preparePitch(ev);
          return ev;
        }
        if (a.type !== 'pitch') throw new RuleError(`expected pitch, got ${a.type}`);
        this.submitPitch(a.combo, a.start, ev);
        return ev;
      }
      case 'place': {
        if (a.type !== 'place') throw new RuleError(`expected place, got ${a.type}`);
        this.place(a.cells, ev);
        return ev;
      }
      case 'swing': {
        if (a.type !== 'swing') throw new RuleError(`expected swing, got ${a.type}`);
        this.resolve(a.swing, false, ev);
        return ev;
      }
    }
  }

  // ---- 投手 ----

  private changePitcher(player: number, ev: GameEvent[]): void {
    const s = this.s;
    const ti = fieldingTeam(s);
    const t = s.teams[ti];
    if (!availableRelievers(s, ti).includes(player)) throw new RuleError(`player ${player} cannot pitch`);
    const from = t.pitcher.player;
    t.pitcher = this.newSlot(t.team, player);
    t.used.push(player);
    s.pitcherChanges[ti]++;
    ev.push({ type: 'pitcherChange', team: ti, from, to: player });
  }

  private reshuffle(ev: GameEvent[]): void {
    const s = this.s;
    const ti = fieldingTeam(s);
    const slot = s.teams[ti].pitcher;
    slot.discard.push(...slot.hand);
    slot.hand = [];
    slot.deck = this.rng.shuffle(slot.discard);
    slot.discard = [];
    slot.cycle++;
    slot.pitchesThisCycle = 0;
    this.draw(slot);
    ev.push({ type: 'fatigue', team: ti, player: slot.player, cycle: slot.cycle });
  }

  /** 投球前：スタミナ切れの判定 */
  private preparePitch(ev: GameEvent[]): void {
    const s = this.s;
    if (s.phase === 'over') return;
    const ti = fieldingTeam(s);
    const slot = s.teams[ti].pitcher;
    if (isExhausted(slot)) {
      s.cycleLog.push({ team: ti, pitcher: slot.player, pitches: slot.pitchesThisCycle });
      ev.push({ type: 'exhausted', team: ti, player: slot.player });
      if (availableRelievers(s, ti).length === 0) {
        this.reshuffle(ev);
        s.phase = 'pitch';
      } else {
        s.phase = 'stamina';
        return;
      }
    }
    if (s.rules.handSize >= 6 && slot.hand.length >= 6 && combosFromHand(slot.hand).length === 0) {
      throw new Error('assertion: no legal pitch with a full hand');
    }
    s.phase = 'pitch';
  }

  private submitPitch(combo: Combo, start: number, ev: GameEvent[]): void {
    const s = this.s;
    const slot = s.teams[fieldingTeam(s)].pitcher;
    if (!isLegalCombo(combo)) throw new RuleError(`illegal combo ${combo.join(',')}`);
    if (!handHasCombo(slot.hand, combo)) throw new RuleError(`combo ${combo.join(',')} not in hand`);
    if (!Number.isInteger(start) || start < 0 || start >= s.geo.cells || !comboPath(s.geo, start, combo)) {
      throw new RuleError(`ball would leave the board (start ${start})`);
    }
    removeCards(slot.hand, combo);
    s.pitch = {
      combo: [combo[0], combo[1]],
      start,
      ball: start,
      revealed: [],
      markers: new Array(s.geo.cells).fill(0),
      placed: 0,
      stage: 1,
      power: 0,
      fatigued: slot.cycle > 0,
    };
    s.phase = 'place';
    ev.push({ type: 'submit', start });
  }

  // ---- 打者 ----

  private place(cells: number[], ev: GameEvent[]): void {
    const s = this.s;
    const p = s.pitch!;
    const max = placeMax(s);
    if (cells.length > max) throw new RuleError(`too many markers: ${cells.length} > ${max}`);
    for (const c of cells) {
      if (!Number.isInteger(c) || c < 0 || c >= s.geo.cells) throw new RuleError(`bad cell ${c}`);
    }
    for (const c of cells) p.markers[c]++;
    p.placed += cells.length;
    ev.push({ type: 'markers', stage: p.stage, cells: [...cells] });

    if (p.stage === 3) {
      this.toSwing(ev);
      return;
    }
    // めくる
    const idx = (p.stage - 1) as 0 | 1;
    const card = p.combo[idx];
    p.revealed.push(card);
    if (card === 'P') {
      p.power = comboPower(p.combo);
      ev.push({ type: 'reveal', index: idx, card, ball: p.ball, moved: false });
      ev.push({ type: 'stop', ball: p.ball, power: p.power });
      this.toSwing(ev);
      return;
    }
    p.ball = s.geo.move[card][p.ball];
    ev.push({ type: 'reveal', index: idx, card, ball: p.ball, moved: true });
    if (p.stage === 1) {
      p.stage = 2;
    } else {
      p.stage = 3;
      p.power = 0;
      ev.push({ type: 'stop', ball: p.ball, power: 0 });
    }
  }

  private toSwing(ev: GameEvent[]): void {
    const s = this.s;
    const T = currentBatter(s).batter.threshold;
    if (boardMarkers(s) >= T) {
      ev.push({ type: 'forcedSwing' });
      this.resolve(true, true, ev);
    } else if (s.pitch!.markers[s.pitch!.ball] === 0) {
      // 強制スイングでなく、ボールの最終位置にマーカーが1つもなければスイングできない（見逃し）
      ev.push({ type: 'noMarkerTake' });
      this.resolve(false, false, ev);
    } else {
      s.phase = 'swing';
    }
  }

  private resolve(swing: boolean, _forced: boolean, ev: GameEvent[]): void {
    const s = this.s;
    const p = s.pitch!;
    const inZone = s.geo.inZone[p.ball];
    const batter = currentBatter(s);
    let paResult: PAResult | null = null;
    if (swing) {
      ev.push({ type: 'swing' });
      const m = p.markers[p.ball];
      const d = computeD(m, inZone, p.power, s.rules.outsideZonePenalty);
      const k = swingKind(m, d, s.rules.foulAt);
      if (k === 'whiff') {
        ev.push({ type: 'whiff' });
        paResult = this.strike(ev);
      } else if (k === 'foul') {
        ev.push({ type: 'foul' });
        if (s.strikes < s.rules.strikesForOut - 1) paResult = this.strike(ev);
      } else {
        const dice: number[] = [];
        for (let i = 0; i < d; i++) dice.push(1 + this.rng.int(6));
        const r = judgeDice(dice, batter.batter.hitRules);
        ev.push({ type: 'dice', dice, result: r, d });
        if (r === 'OUT') {
          ev.push({ type: 'out' });
          paResult = 'OUT';
        } else {
          ev.push({ type: 'hit', kind: r });
          paResult = r;
        }
      }
    } else {
      ev.push({ type: 'take' });
      if (inZone) paResult = this.strike(ev);
      else {
        ev.push({ type: 'call', call: 'ball' });
        s.balls++;
        if (s.balls >= s.rules.ballsForWalk) {
          ev.push({ type: 'walk' });
          paResult = 'BB';
        }
      }
    }
    this.endPitch();
    if (paResult) this.endPA(paResult, ev);
    if (s.phase !== 'over') {
      s.phase = 'pitch';
      this.preparePitch(ev);
    }
  }

  private strike(ev: GameEvent[]): PAResult | null {
    const s = this.s;
    s.strikes++;
    ev.push({ type: 'call', call: 'strike' });
    if (s.strikes >= s.rules.strikesForOut) {
      ev.push({ type: 'strikeout' });
      return 'K';
    }
    return null;
  }

  private endPitch(): void {
    const s = this.s;
    const p = s.pitch!;
    const slot = s.teams[fieldingTeam(s)].pitcher;
    slot.discard.push(p.combo[0], p.combo[1]);
    this.draw(slot);
    slot.pitches++;
    slot.pitchesThisCycle++;
    s.paPitches++;
    if (p.fatigued) s.paFatigued++;
    s.pitch = null;
  }

  // ---- 打席・走者・イニング ----

  private endPA(result: PAResult, ev: GameEvent[]): void {
    const s = this.s;
    const bt = battingTeam(s);
    const batter = currentBatterIdx(s);
    let runs = 0;
    if (result === 'K' || result === 'OUT') {
      s.outs++;
    } else if (result === 'BB') {
      runs = this.walk(batter);
    } else {
      const n = result === '1B' ? 1 : result === '2B' ? 2 : 4;
      runs = this.advance(batter, n);
    }
    const record: PARecord = {
      inning: s.inning,
      half: s.half,
      batTeam: bt,
      batter,
      pitTeam: 1 - bt,
      pitcher: s.teams[1 - bt].pitcher.player,
      result,
      pitches: s.paPitches,
      fatiguedPitches: s.paFatigued,
      runs,
    };
    s.paLog.push(record);
    ev.push({ type: 'paEnd', record });
    if (runs > 0) {
      s.score[bt] += runs;
      s.line[bt][s.inning - 1] += runs;
      ev.push({ type: 'runs', team: bt, runs });
    }
    s.balls = 0;
    s.strikes = 0;
    s.paPitches = 0;
    s.paFatigued = 0;
    const t = s.teams[bt];
    t.orderIdx = (t.orderIdx + 1) % t.team.order.length;

    // サヨナラ
    if (s.half === 1 && s.inning >= s.rules.innings && s.score[1] > s.score[0]) {
      this.finish('home', true, ev);
      return;
    }
    if (s.outs >= s.rules.outsPerInning) {
      this.endHalf(ev);
      if (s.phase === 'over') return;
    }
    ev.push({ type: 'paStart', team: s.half, batter: currentBatterIdx(s) });
  }

  private advance(batter: number, n: number): number {
    const s = this.s;
    let runs = 0;
    const nb: [number, number, number] = [-1, -1, -1];
    for (let b = 2; b >= 0; b--) {
      if (s.bases[b] < 0) continue;
      const to = b + n;
      if (to >= 3) runs++;
      else nb[to] = s.bases[b];
    }
    if (n >= 4) runs++;
    else nb[n - 1] = batter;
    s.bases = nb;
    return runs;
  }

  private walk(batter: number): number {
    const s = this.s;
    const b = s.bases;
    let runs = 0;
    if (b[0] >= 0) {
      if (b[1] >= 0) {
        if (b[2] >= 0) runs = 1;
        b[2] = b[1];
      }
      b[1] = b[0];
    }
    b[0] = batter;
    return runs;
  }

  private endHalf(ev: GameEvent[]): void {
    const s = this.s;
    ev.push({ type: 'halfEnd', inning: s.inning, half: s.half });
    s.outs = 0;
    s.balls = 0;
    s.strikes = 0;
    s.bases = [-1, -1, -1];
    const last = s.inning >= s.rules.innings;
    if (s.half === 0) {
      if (last && s.score[1] > s.score[0]) {
        this.finish('home', false, ev);
        return;
      }
      s.half = 1;
      s.line[1][s.inning - 1] = 0;
    } else {
      if (last) {
        if (s.score[0] !== s.score[1]) {
          this.finish(s.score[0] > s.score[1] ? 'away' : 'home', false, ev);
          return;
        }
        if (s.inning >= s.rules.maxInnings) {
          this.finish('draw', false, ev);
          return;
        }
      }
      s.inning++;
      s.half = 0;
      s.line[0][s.inning - 1] = 0;
    }
    ev.push({ type: 'halfStart', inning: s.inning, half: s.half });
  }

  private finish(result: 'away' | 'home' | 'draw', walkoff: boolean, ev: GameEvent[]): void {
    this.s.result = result;
    this.s.phase = 'over';
    ev.push({ type: 'gameOver', result, walkoff });
  }
}
