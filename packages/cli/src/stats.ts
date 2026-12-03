import {
  addPA,
  avg,
  babip,
  deckSize,
  emptyLine,
  obp,
  ops,
  outsOf,
  pitcherFeatures,
  rc27,
  slg,
  type BatLine,
  type GenConfig,
  type Player,
  type RulesConfig,
} from '@atbat/core';
import { ridge, weightedCorr } from './regression';
import type { GameSummary } from './sim';

export interface PlayerAgg {
  player: Player;
  bat: BatLine;
  pit: BatLine;
  pitches: number;
  cycles: number[];
  appearances: number;
}

export class Aggregator {
  games = 0;
  runs = 0;
  league = emptyLine();
  extra = 0;
  draws = 0;
  awayWins = 0;
  homeWins = 0;
  pitcherChanges = 0;
  scoreless = 0;
  shutoutsAny = 0;
  scoreHist = new Map<number, number>();
  players = new Map<string, PlayerAgg>();

  constructor(private rules: RulesConfig) {}

  private agg(p: Player): PlayerAgg {
    let a = this.players.get(p.id);
    if (!a) this.players.set(p.id, (a = { player: p, bat: emptyLine(), pit: emptyLine(), pitches: 0, cycles: [], appearances: 0 }));
    return a;
  }

  add(g: GameSummary): void {
    this.games++;
    this.runs += g.score[0] + g.score[1];
    if (g.innings > this.rules.innings) this.extra++;
    if (g.result === 'draw') this.draws++;
    else if (g.result === 'away') this.awayWins++;
    else this.homeWins++;
    if (g.score[0] === 0 && g.score[1] === 0) this.scoreless++;
    if (g.score[0] === 0 || g.score[1] === 0) this.shutoutsAny++;
    for (const sc of g.score) this.scoreHist.set(sc, (this.scoreHist.get(sc) ?? 0) + 1);
    this.pitcherChanges += g.pitcherChanges[0] + g.pitcherChanges[1];
    for (const r of g.paLog) {
      addPA(this.league, r);
      addPA(this.agg(g.teams[r.batTeam].players[r.batter]).bat, r);
      addPA(this.agg(g.teams[r.pitTeam].players[r.pitcher]).pit, r);
    }
    for (const c of g.cycleLog) this.agg(g.teams[c.team].players[c.pitcher]).cycles.push(c.pitches);
    g.pitcherPitches.forEach((m, ti) => {
      for (const [pi, n] of m) {
        const a = this.agg(g.teams[ti].players[pi]);
        a.pitches += n;
        a.appearances++;
      }
    });
  }

  leagueReport() {
    const L = this.league;
    const G = this.games;
    const r = (x: number, d = 3) => Number(x.toFixed(d));
    return {
      games: G,
      runsPerGame: r(this.runs / G),
      runsPerTeamGame: r(this.runs / G / 2),
      AVG: r(avg(L)),
      OBP: r(obp(L)),
      SLG: r(slg(L)),
      OPS: r(ops(L)),
      BABIP: r(babip(L)),
      Kpct: r(L.K / L.PA),
      BBpct: r(L.BB / L.PA),
      HRpct: r(L.HR / L.PA),
      singlesPerHR: L.HR > 0 ? r(L.B1 / L.HR, 2) : null,
      hitMix: { '1B': L.B1, '2B': L.B2, HR: L.HR },
      pitchesPerPA: r(L.pitches / L.PA),
      PAperGame: r(L.PA / G, 2),
      extraInningRate: r(this.extra / G),
      drawRate: r(this.draws / G),
      awayWinRate: r(this.awayWins / G),
      homeWinRate: r(this.homeWins / G),
      scorelessGameRate: r(this.scoreless / G),
      pitcherChangesPerGame: r(this.pitcherChanges / G),
      fatiguedPitchRate: r(L.fatiguedPitches / L.pitches),
      teamScoreDistribution: Object.fromEntries([...this.scoreHist.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => [k, r(v / G / 2)])),
    };
  }

  playerRows() {
    return [...this.players.values()].map((a) => {
      const f = pitcherFeatures(a.player.pitcher);
      const cyc = a.cycles.length ? a.cycles.reduce((x, y) => x + y, 0) / a.cycles.length : null;
      return {
        id: a.player.id,
        name: a.player.name,
        batterScore: a.player.batterScore,
        pitcherScore: Number(a.player.pitcherScore.toFixed(3)),
        parts: a.player.batterParts.join('|'),
        PA: a.bat.PA,
        AVG: Number(avg(a.bat).toFixed(3)),
        OPS: Number(ops(a.bat).toFixed(3)),
        outs: outsOf(a.bat),
        RC27: Number(rc27(a.bat).toFixed(3)),
        deck: f.deck,
        powerRatio: Number(f.powerRatio.toFixed(3)),
        dirs: f.dirs,
        pitches: a.pitches,
        BF: a.pit.PA,
        pitOuts: outsOf(a.pit),
        allowedRC27: Number(rc27(a.pit).toFixed(3)),
        nominalPitchesPerCycle: deckSize(a.player.pitcher) / 2,
        pitchesPerCycle: cyc === null ? null : Number(cyc.toFixed(2)),
      };
    });
  }

  /** 点数化の検証：相関と、部品ごとの補正値（回帰） */
  scoringReport(gen: GenConfig) {
    const all = [...this.players.values()];
    const bats = all.filter((a) => outsOf(a.bat) > 0);
    const bx = bats.map((a) => a.player.batterScore);
    const by = bats.map((a) => rc27(a.bat));
    const bw = bats.map((a) => outsOf(a.bat));
    const pits = all.filter((a) => outsOf(a.pit) > 0);
    const px = pits.map((a) => a.player.pitcherScore);
    const py = pits.map((a) => rc27(a.pit));
    const pw = pits.map((a) => outsOf(a.pit));

    // 打者：RC27 ~ 点数 の傾き（1点あたりの RC27）
    const slope = ridge(bx.map((x) => [x]), by, bw, 0);
    const beta = slope.coef[0];
    const ids = gen.batterParts.map((p) => p.id);
    const X = bats.map((a) => ids.map((id) => (a.player.batterParts.includes(id) ? 1 : 0)));
    const reg = ridge(X, by, bw, 1);
    const parts = gen.batterParts.map((p, i) => ({
      id: p.id,
      name: p.name,
      currentScore: p.score,
      count: X.filter((r) => r[i]).length,
      rc27Effect: Number(reg.coef[i].toFixed(3)),
      suggestedScore: beta > 0 ? Number((reg.coef[i] / beta).toFixed(2)) : null,
    }));

    // 投手：被RC27 ~ 特徴量（低いほど投手として強い）
    const w = gen.pitcherScore;
    const PX = pits.map((a) => {
      const f = pitcherFeatures(a.player.pitcher);
      return [f.deck - w.deckCenter, (f.powerRatio - w.powerCenter) * 100, f.dirs - w.dirCenter];
    });
    const preg = ridge(PX, py, pw, 1);
    const pslope = ridge(px.map((x) => [x]), py, pw, 0).coef[0];
    const names = ['perDeckCard', 'perPowerPct', 'perDir'] as const;
    const pitcher = names.map((n, i) => ({
      param: n,
      current: w[n],
      allowedRC27Effect: Number(preg.coef[i].toFixed(4)),
      // 打者と同じ単位（1点 = beta RC27）に揃えた推奨値。被RC27を下げるほどプラス。
      suggested: beta > 0 ? Number((-preg.coef[i] / beta).toFixed(4)) : null,
    }));
    return {
      batters: bats.length,
      pitchers: pits.length,
      batterCorr: Number(weightedCorr(bx, by, bw).toFixed(3)),
      batterRC27PerPoint: Number(beta.toFixed(3)),
      batterIntercept: Number(slope.intercept.toFixed(3)),
      pitcherCorr: Number(weightedCorr(px, py.map((y) => -y), pw).toFixed(3)),
      pitcherAllowedRC27PerPoint: Number(pslope.toFixed(3)),
      parts,
      pitcher,
    };
  }
}
