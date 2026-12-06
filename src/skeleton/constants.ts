/**
 * 骨架世界尺度常量（对应 docs/03-搭建玩法与骨架设计.md 第 2 节）
 * 纯数值定义，严禁引入 three。
 */

/** 第 0 层石台基高度（世界单位，约 1.2 米青石驳岸） */
export const PLINTH_HEIGHT = 0.36;

/** 单层楼高（世界单位，约 3.0 米） */
export const LAYER_HEIGHT = 0.88;

/** 屋面檐口默认出挑距离（世界单位，0.20..0.26） */
export const EAVE_OVERHANG = 0.22;

/** 坡屋顶起脊高度（世界单位，江南小青瓦缓坡） */
export const RIDGE_HEIGHT = 0.46;

/** 屋面檐口相对于墙顶的下落包边量 */
export const EAVE_DROP = 0.04;

/** 檐角起翘抬升高度 */
export const EAVE_CORNER_LIFT = 0.08;

/**
 * 计算第 level 层（level >= 1）墙脚线的世界 Y 坐标。
 */
export function levelBottomY(level: number): number {
  return PLINTH_HEIGHT + (level - 1) * LAYER_HEIGHT;
}

/**
 * 计算第 level 层（level >= 1）墙顶（檐口基准）的世界 Y 坐标。
 */
export function levelTopY(level: number): number {
  return PLINTH_HEIGHT + level * LAYER_HEIGHT;
}
