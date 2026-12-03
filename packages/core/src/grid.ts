import type { RulesConfig } from './config';
import { DIRS, DIR_VEC, type Dir } from './types';

/** 盤面の幾何。マスは index = y * size + x（投手視点、左上が 0）。 */
export interface Geometry {
  size: number;
  cells: number;
  inZone: boolean[];
  zoneCells: number[];
  /** move[dir][cell] = 1マス移動後のマス。盤外なら -1 */
  move: Record<Dir, Int8Array>;
}

const cache = new Map<string, Geometry>();

export function geometry(rules: RulesConfig): Geometry {
  const key = `${rules.gridSize}:${rules.zoneMin}:${rules.zoneMax}`;
  let g = cache.get(key);
  if (g) return g;
  const size = rules.gridSize;
  const cells = size * size;
  const inZone: boolean[] = [];
  const zoneCells: number[] = [];
  for (let i = 0; i < cells; i++) {
    const x = i % size;
    const y = Math.floor(i / size);
    const z = x >= rules.zoneMin && x <= rules.zoneMax && y >= rules.zoneMin && y <= rules.zoneMax;
    inZone.push(z);
    if (z) zoneCells.push(i);
  }
  const move = {} as Record<Dir, Int8Array>;
  for (const d of DIRS) {
    const arr = new Int8Array(cells);
    const [dx, dy] = DIR_VEC[d];
    for (let i = 0; i < cells; i++) {
      const x = (i % size) + dx;
      const y = Math.floor(i / size) + dy;
      arr[i] = x >= 0 && x < size && y >= 0 && y < size ? y * size + x : -1;
    }
    move[d] = arr;
  }
  g = { size, cells, inZone, zoneCells, move };
  cache.set(key, g);
  return g;
}

export function cellXY(g: Geometry, c: number): [number, number] {
  return [c % g.size, Math.floor(c / g.size)];
}
