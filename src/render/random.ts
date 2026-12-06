/**
 * 可注入确定性随机源（Mulberry32）。
 * 正常交互默认使用 Math.random；确定性采样模式（?capture=1）注入固定种子，确保结果可复现。
 */
export type RandomSource = () => number;

export function createSeededRandom(seed: number): RandomSource {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const defaultRandom: RandomSource = () => Math.random();
