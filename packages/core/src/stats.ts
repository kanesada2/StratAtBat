import type { PARecord } from './engine';

export interface BatLine {
  PA: number;
  AB: number;
  H: number;
  B1: number;
  B2: number;
  HR: number;
  BB: number;
  K: number;
  OUT: number;
  TB: number;
  pitches: number;
  fatiguedPitches: number;
  runs: number;
}

export function emptyLine(): BatLine {
  return { PA: 0, AB: 0, H: 0, B1: 0, B2: 0, HR: 0, BB: 0, K: 0, OUT: 0, TB: 0, pitches: 0, fatiguedPitches: 0, runs: 0 };
}

export function addPA(l: BatLine, r: PARecord): void {
  l.PA++;
  l.pitches += r.pitches;
  l.fatiguedPitches += r.fatiguedPitches;
  l.runs += r.runs;
  switch (r.result) {
    case 'BB':
      l.BB++;
      return;
    case 'K':
      l.K++;
      l.AB++;
      return;
    case 'OUT':
      l.OUT++;
      l.AB++;
      return;
    case '1B':
      l.B1++;
      l.TB += 1;
      break;
    case '2B':
      l.B2++;
      l.TB += 2;
      break;
    case 'HR':
      l.HR++;
      l.TB += 4;
      break;
  }
  l.AB++;
  l.H++;
}

export function mergeLine(a: BatLine, b: BatLine): void {
  for (const k of Object.keys(a) as (keyof BatLine)[]) a[k] += b[k];
}

const div = (a: number, b: number) => (b > 0 ? a / b : 0);

export const avg = (l: BatLine) => div(l.H, l.AB);
export const obp = (l: BatLine) => div(l.H + l.BB, l.PA);
export const slg = (l: BatLine) => div(l.TB, l.AB);
export const ops = (l: BatLine) => obp(l) + slg(l);
export const babip = (l: BatLine) => div(l.H - l.HR, l.AB - l.K - l.HR);
/** RC = (安打＋四球) × 塁打 ÷ (打数＋四球) */
export const rc = (l: BatLine) => div((l.H + l.BB) * l.TB, l.AB + l.BB);
export const outsOf = (l: BatLine) => l.AB - l.H;
/** RC27 = RC ÷ アウト数 × 27 */
export const rc27 = (l: BatLine) => div(rc(l), outsOf(l)) * 27;
