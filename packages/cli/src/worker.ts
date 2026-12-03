import { parentPort, workerData } from 'node:worker_threads';
import type { AiConfig } from '@atbat/ai';
import type { RulesConfig } from '@atbat/core';
import { playGame, type GameJob } from './sim';

const { rules, ai } = workerData as { rules: RulesConfig; ai: [AiConfig, AiConfig] };
parentPort!.on('message', (job: GameJob | null) => {
  if (!job) {
    process.exit(0);
  }
  const g = playGame(rules, job.teams[0], job.teams[1], job.seed, ai);
  parentPort!.postMessage({ index: job.index, summary: g });
});
