import aiJson from '../../../config/ai.json';
import { deepMerge } from '@atbat/core';

export interface RunValues {
  out: number;
  '1B': number;
  '2B': number;
  HR: number;
  BB: number;
  K: number;
  ball: number;
  strike: number;
}

export interface AiConfig {
  runValues: RunValues;
  solver: { iterations: number; passes: number; batterTemp: number; pitcherTemp: number };
  batter: {
    mode?: 'model' | 'random';
    /** 投入2・3の選択の温度 */
    temperature: number;
    swingTemperature: number;
    comboPrior: { straight: number; break1: number; break2: number };
  };
  pitcher: {
    mode: 'model' | 'random';
    /** 初期位置の選択の温度 */
    startTemperature: number;
    /** 評価する初期位置の数（0 = 全部）。少ないほど速い */
    startSample: number;
    changeWhenExhausted: boolean;
  };
}

type AiJson = AiConfig & { presets: Record<string, unknown> };
const json = aiJson as unknown as AiJson;

export const AI_PRESETS = Object.keys(json.presets);

export function aiConfig(preset = 'normal', override?: unknown): AiConfig {
  const { presets, ...base } = json;
  let cfg = deepMerge<AiConfig>(base as AiConfig, presets[preset] ?? {});
  if (override) cfg = deepMerge(cfg, override);
  return cfg;
}
