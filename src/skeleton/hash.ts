/**
 * 确定性哈希工具函数
 * 严禁使用 Math.random()，所有骨架随机分支均由 hash(quadId, level, seed, salt) 唯一决定。
 */

/**
 * 将 (quadId, level, seed, salt) 混合为确定性的无符号 32 位整数。
 * 采用 Murmur3 fmix32 风格位混淆，保证相邻格子与相邻楼层分布均匀、无明显条纹。
 */
export function hashU32(quadId: number, level: number, seed: number, salt = 0): number {
  let h = (seed | 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ ((quadId | 0) + 0x85ebca6b), 0x27d4eb2d);
  h = Math.imul(h ^ ((level | 0) + 0xc2b2ae35), 0x165667b1);
  h = Math.imul(h ^ ((salt | 0) + 0x27d4eb2f), 0x85ebca77);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * 返回区间 [0, 1) 内的确定性浮点数。
 */
export function hashFloat(quadId: number, level: number, seed: number, salt = 0): number {
  return hashU32(quadId, level, seed, salt) / 4294967296;
}

/**
 * 按指定概率返回确定性布尔值。
 */
export function hashChance(
  quadId: number,
  level: number,
  seed: number,
  probability: number,
  salt = 0,
): boolean {
  if (probability <= 0) return false;
  if (probability >= 1) return true;
  return hashFloat(quadId, level, seed, salt) < probability;
}

/**
 * 从非空数组中确定性地选取一项。
 */
export function hashPick<T>(
  quadId: number,
  level: number,
  seed: number,
  items: readonly T[],
  salt = 0,
): T {
  const idx = hashU32(quadId, level, seed, salt) % items.length;
  return items[idx];
}
