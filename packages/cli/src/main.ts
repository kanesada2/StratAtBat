import { readFileSync, writeFileSync } from 'node:fs';
import { defaultGen, defaultRules, deepMerge, type GenConfig, type RulesConfig } from '@atbat/core';
import { AI_PRESETS, aiConfig } from '@atbat/ai';
import { cpus } from 'node:os';
import { makeJobs } from './sim';
import { runParallel } from './pool';
import { Aggregator } from './stats';

const HELP = `使い方: npm run sim -- [オプション]
  --games N          試合数（既定 200）
  --seed S           シード（既定 1）
  --ai PRESET        両チームのAIプリセット (${AI_PRESETS.join('/')})（既定 normal）
  --away-ai PRESET   先攻のAIプリセット
  --home-ai PRESET   後攻のAIプリセット
  --ai-config FILE   AI設定の上書きJSON
  --rules FILE       ルール設定の上書きJSON
  --gen FILE         生成設定の上書きJSON
  --reuse-teams K    同じチーム同士で K 試合ずつ（既定 1）
  --format F         text / json / csv（csv は選手単位の表）（既定 text）
  --out FILE         出力先ファイル（既定は標準出力）
  --workers N        並列ワーカー数（既定 CPU数-1、1 で直列）
  --quiet            進捗を表示しない`;

function parseArgs(argv: string[]): Record<string, string | true> {
  const o: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const n = argv[i + 1];
    if (n === undefined || n.startsWith('--')) o[k] = true;
    else {
      o[k] = n;
      i++;
    }
  }
  return o;
}

const readJson = (f: string | true | undefined) => (typeof f === 'string' ? JSON.parse(readFileSync(f, 'utf8')) : undefined);

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args.h) {
    console.log(HELP);
    return;
  }
  const games = Number(args.games ?? 200);
  const seed = Number(args.seed ?? 1);
  const rules = deepMerge<RulesConfig>(defaultRules, readJson(args.rules));
  const gen = deepMerge<GenConfig>(defaultGen, readJson(args.gen));
  const over = readJson(args['ai-config']);
  const preset = typeof args.ai === 'string' ? args.ai : 'normal';
  const awayP = typeof args['away-ai'] === 'string' ? args['away-ai'] : preset;
  const homeP = typeof args['home-ai'] === 'string' ? args['home-ai'] : preset;
  const ai = [aiConfig(awayP, over), aiConfig(homeP, over)] as const;
  const format = (args.format as string) ?? 'text';
  const quiet = !!args.quiet || format !== 'text' && !args.out;

  const agg = new Aggregator(rules);
  const t0 = Date.now();
  const opts = { games, seed, rules, gen, ai: [ai[0], ai[1]] as [typeof ai[0], typeof ai[1]], reuseTeams: Number(args['reuse-teams'] ?? 1) };
  const workers = Number(args.workers ?? Math.max(1, cpus().length - 1));
  await runParallel(opts, makeJobs(opts), workers, (g) => agg.add(g), (d) => {
    if (!quiet && (d % 10 === 0 || d === games)) process.stderr.write(`\r${d}/${games} 試合 (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  });
  if (!quiet) process.stderr.write('\n');

  const league = agg.leagueReport();
  const scoring = agg.scoringReport(gen);
  const players = agg.playerRows();
  let out: string;
  if (format === 'json') {
    out = JSON.stringify({ options: { games, seed, ai: [awayP, homeP] }, league, scoring, players }, null, 2);
  } else if (format === 'csv') {
    const cols = Object.keys(players[0] ?? {});
    out = [cols.join(','), ...players.map((p) => cols.map((c) => JSON.stringify((p as Record<string, unknown>)[c] ?? '')).join(','))].join('\n');
  } else {
    out = textReport(league, scoring, players);
  }
  if (typeof args.out === 'string') writeFileSync(args.out, out);
  else console.log(out);
}

function textReport(
  L: ReturnType<Aggregator['leagueReport']>,
  S: ReturnType<Aggregator['scoringReport']>,
  P: ReturnType<Aggregator['playerRows']>,
): string {
  const pct = (x: number) => (x * 100).toFixed(1) + '%';
  const f3 = (x: number) => x.toFixed(3).replace(/^0/, '');
  const lines: string[] = [];
  lines.push(`=== リーグ全体（${L.games} 試合）===`);
  lines.push(`1試合の得点: ${L.runsPerGame}（1チーム ${L.runsPerTeamGame}）  0-0試合: ${pct(L.scorelessGameRate)}`);
  lines.push(`打率 ${f3(L.AVG)}  出塁率 ${f3(L.OBP)}  長打率 ${f3(L.SLG)}  OPS ${f3(L.OPS)}  BABIP ${f3(L.BABIP)}`);
  lines.push(`三振率 ${pct(L.Kpct)}  四球率 ${pct(L.BBpct)}  本塁打率 ${pct(L.HRpct)}  単打:本塁打 = ${L.singlesPerHR ?? '-'}:1`);
  lines.push(`安打内訳: 単 ${L.hitMix['1B']} / 二 ${L.hitMix['2B']} / 本 ${L.hitMix.HR}`);
  lines.push(`1打席の球数 ${L.pitchesPerPA}  1試合の打席 ${L.PAperGame}`);
  lines.push(`延長率 ${pct(L.extraInningRate)}  引き分け率 ${pct(L.drawRate)}  先攻勝率 ${pct(L.awayWinRate)}  後攻勝率 ${pct(L.homeWinRate)}`);
  lines.push(`1試合の投手交代 ${L.pitcherChangesPerGame}  疲労状態の投球 ${pct(L.fatiguedPitchRate)}`);
  lines.push(`1チームの得点分布: ${Object.entries(L.teamScoreDistribution).map(([k, v]) => `${k}点 ${pct(v)}`).join(' / ')}`);
  lines.push('');
  lines.push(`=== 点数化の検証 ===`);
  lines.push(`打者: n=${S.batters}  相関(打者点, RC27) = ${S.batterCorr}  1点あたり RC27 ${S.batterRC27PerPoint}（切片 ${S.batterIntercept}）`);
  lines.push(`投手: n=${S.pitchers}  相関(投手点, -被RC27) = ${S.pitcherCorr}  1点あたり 被RC27 ${S.pitcherAllowedRC27PerPoint}`);
  lines.push('部品            件数   現在点  RC27効果  推奨点');
  for (const p of S.parts) {
    lines.push(`${p.id.padEnd(14)} ${String(p.count).padStart(5)}  ${p.currentScore.toFixed(1).padStart(6)}  ${p.rc27Effect.toFixed(2).padStart(8)}  ${p.suggestedScore === null ? '   -' : p.suggestedScore.toFixed(2).padStart(6)}`);
  }
  lines.push('投手パラメータ   現在値   被RC27効果  推奨値');
  for (const p of S.pitcher) {
    lines.push(`${p.param.padEnd(14)} ${p.current.toFixed(3).padStart(7)}  ${p.allowedRC27Effect.toFixed(4).padStart(10)}  ${p.suggested === null ? '-' : p.suggested.toFixed(4).padStart(7)}`);
  }
  const withCycle = P.filter((p) => p.pitchesPerCycle !== null);
  if (withCycle.length) {
    const m = withCycle.reduce((a, p) => a + p.pitchesPerCycle!, 0) / withCycle.length;
    const nom = withCycle.reduce((a, p) => a + p.nominalPitchesPerCycle, 0) / withCycle.length;
    lines.push('');
    lines.push(`1周あたりの投球数（周回を終えた投手 ${withCycle.length} 人）: 平均 ${m.toFixed(1)}（山札/2 の平均 ${nom.toFixed(1)}）`);
  }
  return lines.join('\n');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
