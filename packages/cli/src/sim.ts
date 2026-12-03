import {
  Game,
  Rng,
  generateTeam,
  type GenConfig,
  type PARecord,
  type Player,
  type RulesConfig,
  type Team,
  type CycleRecord,
} from '@atbat/core';
import { decide, type AiConfig } from '@atbat/ai';

export interface GameSummary {
  seed: number;
  teams: [Team, Team];
  score: [number, number];
  innings: number;
  result: 'away' | 'home' | 'draw';
  paLog: PARecord[];
  cycleLog: CycleRecord[];
  pitcherChanges: [number, number];
  pitches: number;
  /** 各チームの登板投手（players インデックス）ごとの投球数 */
  pitcherPitches: [Map<number, number>, Map<number, number>];
}

export function playGame(
  rules: RulesConfig,
  away: Team,
  home: Team,
  seed: number,
  ai: [AiConfig, AiConfig],
): GameSummary {
  const game = new Game(rules, away, home, seed);
  const aiRng = [new Rng(seed ^ 0x9e3779b9), new Rng(seed ^ 0x85ebca6b)];
  const pp: [Map<number, number>, Map<number, number>] = [new Map(), new Map()];
  let pitches = 0;
  let guard = 0;
  while (game.s.phase !== 'over') {
    const pend = game.pending();
    if (pend.phase === 'over') break;
    const team = pend.team;
    const action = decide(game, ai[team], aiRng[team]);
    if (action.type === 'pitch') {
      pitches++;
      const slot = game.s.teams[team].pitcher;
      pp[team].set(slot.player, (pp[team].get(slot.player) ?? 0) + 1);
    }
    game.act(action);
    if (++guard > 200000) throw new Error('game did not terminate');
  }
  const s = game.s;
  return {
    seed,
    teams: [away, home],
    score: [s.score[0], s.score[1]],
    innings: s.inning,
    result: s.result!,
    paLog: s.paLog,
    cycleLog: s.cycleLog,
    pitcherChanges: s.pitcherChanges,
    pitches,
    pitcherPitches: pp,
  };
}

export interface SimOptions {
  games: number;
  seed: number;
  rules: RulesConfig;
  gen: GenConfig;
  ai: [AiConfig, AiConfig];
  /** 同じチームの組で何試合するか（選手単位の統計を安定させる） */
  reuseTeams: number;
}

export interface GameJob {
  index: number;
  teams: [Team, Team];
  seed: number;
}

/** 試合ごとのチームとシードを決める（ワーカー数に依らず再現可能） */
export function makeJobs(o: SimOptions): GameJob[] {
  const master = new Rng(o.seed);
  const jobs: GameJob[] = [];
  let teams: [Team, Team] | null = null;
  const reuse = Math.max(1, o.reuseTeams);
  for (let i = 0; i < o.games; i++) {
    if (!teams || i % reuse === 0) {
      const tr = master.fork();
      const k = Math.floor(i / reuse);
      teams = [generateTeam(o.rules, o.gen, tr, '先攻', `g${k}a`), generateTeam(o.rules, o.gen, tr, '後攻', `g${k}h`)];
    }
    jobs.push({ index: i, teams, seed: Math.floor(master.next() * 2 ** 31) });
  }
  return jobs;
}

export type { Player };
