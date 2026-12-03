import { applyParts } from './batting';
import { deckSize } from './cards';
import type { BatterPartDef, GenConfig, RulesConfig } from './config';
import type { Rng } from './rng';
import { DIRS, type DeckSpec, type Dir, type Player, type Team } from './types';

export function pitcherFeatures(spec: DeckSpec): { deck: number; powerRatio: number; dirs: number } {
  const n = deckSize(spec);
  return { deck: n, powerRatio: spec.power / n, dirs: DIRS.filter((d) => (spec.breaks[d] ?? 0) > 0).length };
}

export function pitcherScore(spec: DeckSpec, gen: GenConfig): number {
  const f = pitcherFeatures(spec);
  const w = gen.pitcherScore;
  return (
    w.perDeckCard * (f.deck - w.deckCenter) +
    w.perPowerPct * (f.powerRatio - w.powerCenter) * 100 +
    w.perDir * (f.dirs - w.dirCenter)
  );
}

export function generatePitcherSpec(gen: GenConfig, rng: Rng): DeckSpec {
  const g = gen.pitcher;
  let deck = Math.round((g.deckMean + rng.normal() * g.deckSd) / 2) * 2;
  deck = Math.max(g.deckMin, Math.min(g.deckMax, deck));
  const k = 1 + rng.weighted(g.dirCountWeights);
  const ratio = g.powerRatioMin + rng.next() * (g.powerRatioMax - g.powerRatioMin);
  let breaks = Math.round(deck * (1 - ratio));
  breaks = Math.max(k * g.perDirMin, Math.min(k * g.perDirMax, breaks));
  breaks = Math.min(breaks, deck);
  const dirs = rng.shuffle([...DIRS]).slice(0, k);
  const counts = dirs.map(() => g.perDirMin);
  let rest = breaks - k * g.perDirMin;
  while (rest > 0) {
    const open = counts.map((c, i) => (c < g.perDirMax ? i : -1)).filter((i) => i >= 0);
    counts[rng.pick(open)]++;
    rest--;
  }
  const spec: DeckSpec = { power: deck - breaks, breaks: {} };
  dirs.forEach((d, i) => (spec.breaks[d as Dir] = counts[i]));
  return spec;
}

function partsValid(parts: BatterPartDef[], gen: GenConfig): boolean {
  const ids = new Set(parts.map((p) => p.id));
  for (const group of gen.exclusive) if (group.filter((id) => ids.has(id)).length > 1) return false;
  if (parts.some((p) => p.requiresWeak) && !parts.some((p) => p.kind === 'weak')) return false;
  return true;
}

export function batterScoreOf(parts: readonly BatterPartDef[]): number {
  return parts.reduce((a, p) => a + p.score, 0);
}

/** 目標点数に近い部品の組み合わせを選ぶ */
export function generateBatterParts(gen: GenConfig, rng: Rng, target: number): BatterPartDef[] {
  let best: BatterPartDef[] = [];
  let bestErr = Math.abs(target);
  for (let i = 0; i < gen.batterCandidates; i++) {
    const n = rng.int(gen.batterMaxParts + 1);
    const parts = rng.shuffle([...gen.batterParts]).slice(0, n);
    if (!partsValid(parts, gen)) continue;
    const err = Math.abs(batterScoreOf(parts) - target) + rng.next() * 0.01;
    if (err < bestErr) {
      best = parts;
      bestErr = err;
    }
  }
  return best;
}

export function generatePlayer(rules: RulesConfig, gen: GenConfig, rng: Rng, id: string, name: string): Player {
  const pitcher = generatePitcherSpec(gen, rng);
  const pScore = pitcherScore(pitcher, gen);
  const target = gen.balance.totalTarget - pScore + rng.normal() * gen.balance.noiseSd;
  const parts = generateBatterParts(gen, rng, target);
  return {
    id,
    name,
    batter: applyParts(rules.baseBatter, parts),
    batterParts: parts.map((p) => p.id),
    pitcher,
    batterScore: batterScoreOf(parts),
    pitcherScore: pScore,
  };
}

export function makeTeam(name: string, players: Player[]): Team {
  const idx = players.map((_, i) => i);
  const order = [...idx].sort((a, b) => players[b].batterScore - players[a].batterScore);
  const starter = idx.reduce((b, i) => (players[i].pitcherScore > players[b].pitcherScore ? i : b), 0);
  return { name, players, order, starter };
}

export function generateTeam(rules: RulesConfig, gen: GenConfig, rng: Rng, name: string, idPrefix = name): Team {
  const names = rng.shuffle([...gen.names]);
  const players: Player[] = [];
  for (let i = 0; i < gen.teamSize; i++) {
    players.push(generatePlayer(rules, gen, rng, `${idPrefix}-${i}`, names[i % names.length]));
  }
  return makeTeam(name, players);
}

/** 打者像の簡易ラベル（表示用） */
export function batterLabel(parts: readonly string[]): string {
  const has = (id: string) => parts.includes(id);
  if (has('HRwide')) return '長距離砲';
  if (has('2Bwide')) return '中距離打者';
  if (has('55single')) return '巧打者';
  if (has('T+1')) return '選球眼型';
  if (has('T-1') && has('total+1')) return '早打ち強打者';
  if (has('L3+1') || has('L2+1')) return '変化球待ち';
  if (has('L2-1') && has('L3-1')) return '直球狙い';
  if (has('total+1')) return '強打者';
  if (has('total-1')) return '非力';
  return '平均的';
}
