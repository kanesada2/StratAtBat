import {
  availableRelievers,
  currentBatter,
  currentPitcher,
  fieldingTeam,
  markerBudget,
  type Card,
  type DeckSpec,
  type GameState,
  type Geometry,
  type Player,
  type RulesConfig,
} from '@atbat/core';

/** NPC が参照してよい公開情報だけをまとめたもの（伏せカードは含まない） */
export interface PublicView {
  rules: RulesConfig;
  geo: Geometry;
  inning: number;
  half: 0 | 1;
  outs: number;
  balls: number;
  strikes: number;
  bases: readonly number[];
  score: readonly number[];
  batter: Player;
  pitcher: Player;
  pitcherSpec: DeckSpec;
  discard: readonly Card[];
  deckLeft: number;
  handCount: number;
  cycle: number;
  budget: number;
  pitch: null | {
    start: number;
    ball: number;
    revealed: readonly Card[];
    markers: readonly number[];
    placed: number;
    stage: 1 | 2 | 3;
  };
}

export interface PitcherView extends PublicView {
  hand: readonly Card[];
  relievers: { index: number; player: Player }[];
}

export function publicView(s: GameState): PublicView {
  const slot = s.teams[fieldingTeam(s)].pitcher;
  const p = s.pitch;
  return {
    rules: s.rules,
    geo: s.geo,
    inning: s.inning,
    half: s.half,
    outs: s.outs,
    balls: s.balls,
    strikes: s.strikes,
    bases: s.bases,
    score: s.score,
    batter: currentBatter(s),
    pitcher: currentPitcher(s),
    pitcherSpec: slot.spec,
    discard: slot.discard,
    deckLeft: slot.deck.length,
    handCount: slot.hand.length,
    cycle: slot.cycle,
    budget: markerBudget(s),
    pitch: p
      ? { start: p.start, ball: p.ball, revealed: p.revealed, markers: p.markers, placed: p.placed, stage: p.stage }
      : null,
  };
}

export function pitcherView(s: GameState): PitcherView {
  const ti = fieldingTeam(s);
  const t = s.teams[ti];
  return {
    ...publicView(s),
    hand: t.pitcher.hand,
    relievers: availableRelievers(s, ti).map((index) => ({ index, player: t.team.players[index] })),
  };
}
