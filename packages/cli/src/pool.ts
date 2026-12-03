import { Worker } from 'node:worker_threads';
import { playGame, type GameJob, type GameSummary, type SimOptions } from './sim';

/** 試合を並列実行し、試合番号の順に onResult を呼ぶ */
export async function runParallel(
  o: SimOptions,
  jobs: GameJob[],
  workers: number,
  onResult: (g: GameSummary) => void,
  onProgress?: (done: number) => void,
): Promise<void> {
  if (workers <= 1) {
    jobs.forEach((j, i) => {
      onResult(playGame(o.rules, j.teams[0], j.teams[1], j.seed, o.ai));
      onProgress?.(i + 1);
    });
    return;
  }
  const results = new Map<number, GameSummary>();
  let nextEmit = 0;
  let nextJob = 0;
  let done = 0;
  await new Promise<void>((resolve, reject) => {
    const pool: Worker[] = [];
    const feed = (w: Worker) => {
      if (nextJob < jobs.length) w.postMessage(jobs[nextJob++]);
      else w.postMessage(null);
    };
    for (let i = 0; i < Math.min(workers, jobs.length); i++) {
      const w = new Worker(new URL('./worker-boot.mjs', import.meta.url), {
        workerData: { rules: o.rules, ai: o.ai },
      });
      w.on('message', (m: { index: number; summary: GameSummary }) => {
        results.set(m.index, m.summary);
        done++;
        onProgress?.(done);
        while (results.has(nextEmit)) {
          onResult(results.get(nextEmit)!);
          results.delete(nextEmit);
          nextEmit++;
        }
        if (done === jobs.length) {
          pool.forEach((x) => x.postMessage(null));
          resolve();
        } else feed(w);
      });
      w.on('error', reject);
      pool.push(w);
      feed(w);
    }
    if (jobs.length === 0) resolve();
  });
}
