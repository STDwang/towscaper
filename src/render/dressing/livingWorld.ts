import * as THREE from 'three';

/**
 * 统一单批生灵与可动木门物种编号（全部 14 类合批于同一 InstancedMesh，净增 0 Draw Calls）。
 */
export const LIVING_SPECIES = {
  SPARROW: 0,
  EGRET: 1,
  ROOF_CAT: 2,
  DRIFTING_BOAT: 3,
  UMBRELLA_WALKER: 4,
  DOOR_LEAF: 5,
  VENDOR_WALKER: 6,
  WASHER_WALKER: 7,
  LANTERN_WALKER: 8,
  SAILBOAT: 9,
  DUCK: 10,
  ALLEY_CAT: 11,
  KOI: 12,
  SWALLOW: 13,
} as const;

export type LivingSpeciesCode = (typeof LIVING_SPECIES)[keyof typeof LIVING_SPECIES];

export interface InstancedLivingWorld {
  mesh: THREE.InstancedMesh;
  setInstance(
    index: number,
    species: LivingSpeciesCode,
    position: THREE.Vector3,
    rotation: THREE.Euler,
    scale: number,
    animX: number,
    animY?: number,
    tint?: THREE.Color,
    animZ?: number,
  ): void;
  hideInstance(index: number): void;
  setAtmosphere(nightFactor: number, sunDir: THREE.Vector3, sunColor: THREE.Color): void;
  commit(): void;
  dispose(): void;
}

interface MergedPartBuilder {
  positions: number[];
  normals: number[];
  colors: number[];
  species: number[];
  parts: number[];
  pivots: number[];
  indices: number[];
  vertexCount: number;
}

function createBuilder(): MergedPartBuilder {
  return {
    positions: [],
    normals: [],
    colors: [],
    species: [],
    parts: [],
    pivots: [],
    indices: [],
    vertexCount: 0,
  };
}

function appendGeo(
  b: MergedPartBuilder,
  geo: THREE.BufferGeometry,
  colorHex: string,
  speciesId: LivingSpeciesCode,
  partId: number,
  pivot: readonly [number, number, number] = [0, 0, 0],
): void {
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute;
  const normAttr = geo.getAttribute('normal') as THREE.BufferAttribute;
  const idxAttr = geo.getIndex();
  const c = new THREE.Color(colorHex);
  const base = b.vertexCount;

  for (let i = 0; i < posAttr.count; i++) {
    b.positions.push(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
    b.normals.push(normAttr.getX(i), normAttr.getY(i), normAttr.getZ(i));
    b.colors.push(c.r, c.g, c.b);
    b.species.push(speciesId);
    b.parts.push(partId);
    b.pivots.push(pivot[0], pivot[1], pivot[2]);
  }

  if (idxAttr) {
    for (let i = 0; i < idxAttr.count; i++) {
      b.indices.push(base + idxAttr.getX(i));
    }
  } else {
    for (let i = 0; i < posAttr.count; i++) {
      b.indices.push(base + i);
    }
  }

  b.vertexCount += posAttr.count;
  geo.dispose();
}

function addBox(
  b: MergedPartBuilder,
  sx: number,
  sy: number,
  sz: number,
  px: number,
  py: number,
  pz: number,
  colorHex: string,
  speciesId: LivingSpeciesCode,
  partId = 0,
  rx = 0,
  ry = 0,
  rz = 0,
  pivot: readonly [number, number, number] = [0, 0, 0],
): void {
  const geo = new THREE.BoxGeometry(sx, sy, sz);
  if (rx !== 0) geo.rotateX(rx);
  if (ry !== 0) geo.rotateY(ry);
  if (rz !== 0) geo.rotateZ(rz);
  geo.translate(px, py, pz);
  appendGeo(b, geo, colorHex, speciesId, partId, pivot);
}

function addCone(
  b: MergedPartBuilder,
  radius: number,
  height: number,
  radialSegments: number,
  px: number,
  py: number,
  pz: number,
  colorHex: string,
  speciesId: LivingSpeciesCode,
  partId = 0,
  rx = 0,
  ry = 0,
  rz = 0,
  pivot: readonly [number, number, number] = [0, 0, 0],
): void {
  const geo = new THREE.ConeGeometry(radius, height, radialSegments);
  if (rx !== 0) geo.rotateX(rx);
  if (ry !== 0) geo.rotateY(ry);
  if (rz !== 0) geo.rotateZ(rz);
  geo.translate(px, py, pz);
  appendGeo(b, geo, colorHex, speciesId, partId, pivot);
}

function addCyl(
  b: MergedPartBuilder,
  rTop: number,
  rBot: number,
  height: number,
  radialSegments: number,
  px: number,
  py: number,
  pz: number,
  colorHex: string,
  speciesId: LivingSpeciesCode,
  partId = 0,
  rx = 0,
  ry = 0,
  rz = 0,
  pivot: readonly [number, number, number] = [0, 0, 0],
): void {
  const geo = new THREE.CylinderGeometry(rTop, rBot, height, radialSegments);
  if (rx !== 0) geo.rotateX(rx);
  if (ry !== 0) geo.rotateY(ry);
  if (rz !== 0) geo.rotateZ(rz);
  geo.translate(px, py, pz);
  appendGeo(b, geo, colorHex, speciesId, partId, pivot);
}

/**
 * 物种 0：麻雀（脚底精确落于 y = 0，振翅枢纽位于肩部）
 */
function buildSparrow(b: MergedPartBuilder): void {
  const S = LIVING_SPECIES.SPARROW;
  const dark = '#362922';
  const chestnut = '#7B5238';
  const warmBack = '#8D6143';
  const cream = '#ECE2CE';
  const beak = '#42352C';

  // 细脚（aPart = 6：停歇立稳，起飞后轻收）
  const legPivot: [number, number, number] = [0, 0.028, 0.002];
  addBox(b, 0.008, 0.024, 0.008, -0.013, 0.012, 0.002, dark, S, 6, 0, 0, 0, legPivot);
  addBox(b, 0.008, 0.024, 0.008, 0.013, 0.012, 0.002, dark, S, 6, 0, 0, 0, legPivot);

  addBox(b, 0.048, 0.042, 0.072, 0, 0.042, 0.002, warmBack, S, 0);
  addBox(b, 0.044, 0.024, 0.062, 0, 0.032, 0.006, cream, S, 0);

  addBox(b, 0.038, 0.034, 0.038, 0, 0.066, 0.038, chestnut, S, 0);
  addBox(b, 0.041, 0.014, 0.016, 0, 0.061, 0.039, cream, S, 0);
  addCone(b, 0.009, 0.024, 4, 0, 0.063, 0.066, beak, S, 0, Math.PI * 0.5);

  addBox(b, 0.026, 0.009, 0.048, 0, 0.055, -0.056, dark, S, 0, 0.24);

  const pivotL: [number, number, number] = [-0.024, 0.052, 0.006];
  const pivotR: [number, number, number] = [0.024, 0.052, 0.006];
  addBox(b, 0.052, 0.009, 0.042, -0.048, 0.052, 0.004, chestnut, S, -1, 0, 0.14, 0, pivotL);
  addBox(b, 0.044, 0.007, 0.028, -0.088, 0.052, -0.004, dark, S, -1, 0, 0.24, 0, pivotL);

  addBox(b, 0.052, 0.009, 0.042, 0.048, 0.052, 0.004, chestnut, S, 1, 0, -0.14, 0, pivotR);
  addBox(b, 0.044, 0.007, 0.028, 0.088, 0.052, -0.004, dark, S, 1, 0, -0.24, 0, pivotR);
}

/**
 * 物种 1：白鹭（修长玄脚落于 y = 0，起飞收腿、降落提前放脚探爪）
 */
function buildEgret(b: MergedPartBuilder): void {
  const S = LIVING_SPECIES.EGRET;
  const white = '#F5F2EA';
  const softIvory = '#E8E3D5';
  const darkLeg = '#2E3538';
  const beakGold = '#C89848';

  const legPivot: [number, number, number] = [0, 0.135, -0.01];
  addBox(b, 0.013, 0.138, 0.013, -0.016, 0.069, -0.01, darkLeg, S, 6, 0, 0, 0, legPivot);
  addBox(b, 0.013, 0.138, 0.013, 0.016, 0.069, -0.01, darkLeg, S, 6, 0, 0, 0, legPivot);
  addBox(b, 0.02, 0.007, 0.03, -0.016, 0.0035, 0.002, darkLeg, S, 6, 0, 0, 0, legPivot);
  addBox(b, 0.02, 0.007, 0.03, 0.016, 0.0035, 0.002, darkLeg, S, 6, 0, 0, 0, legPivot);

  addBox(b, 0.068, 0.062, 0.155, 0, 0.156, 0.005, white, S, 0, -0.08);
  addBox(b, 0.052, 0.044, 0.095, 0, 0.146, -0.095, softIvory, S, 0, -0.18);

  addBox(b, 0.026, 0.088, 0.028, 0, 0.214, 0.072, white, S, 0, 0.22);
  addBox(b, 0.024, 0.064, 0.026, 0, 0.268, 0.086, white, S, 0, -0.12);
  addBox(b, 0.036, 0.032, 0.048, 0, 0.296, 0.098, white, S, 0);
  addBox(b, 0.012, 0.01, 0.042, 0, 0.305, 0.064, softIvory, S, 0, 0.26);
  addCone(b, 0.01, 0.068, 4, 0, 0.293, 0.152, beakGold, S, 0, Math.PI * 0.5);

  const pivotL: [number, number, number] = [-0.034, 0.172, 0.012];
  const pivotR: [number, number, number] = [0.034, 0.172, 0.012];
  addBox(b, 0.125, 0.014, 0.084, -0.092, 0.172, 0.004, white, S, -1, 0, 0.1, 0, pivotL);
  addBox(b, 0.115, 0.01, 0.056, -0.198, 0.17, -0.014, softIvory, S, -1, 0, 0.22, 0, pivotL);

  addBox(b, 0.125, 0.014, 0.084, 0.092, 0.172, 0.004, white, S, 1, 0, -0.1, 0, pivotR);
  addBox(b, 0.115, 0.01, 0.056, 0.198, 0.17, -0.014, softIvory, S, 1, 0, -0.22, 0, pivotR);
}

/**
 * 物种 2：屋顶晒太阳猫（橘白花猫蜷卧正脊，腹掌贴 y = 0，长尾缓摇）
 */
function buildRoofCat(b: MergedPartBuilder): void {
  const S = LIVING_SPECIES.ROOF_CAT;
  const ginger = '#D98C45';
  const deepGinger = '#B66C2D';
  const cream = '#F3EDE0';
  const dark = '#3A2C24';

  addBox(b, 0.132, 0.088, 0.195, 0, 0.044, -0.01, ginger, S, 0);
  addBox(b, 0.105, 0.022, 0.135, 0, 0.092, -0.015, deepGinger, S, 0);
  addBox(b, 0.094, 0.046, 0.064, 0, 0.024, 0.092, cream, S, 0);
  addBox(b, 0.036, 0.022, 0.056, -0.032, 0.011, 0.118, cream, S, 0);
  addBox(b, 0.036, 0.022, 0.056, 0.032, 0.011, 0.118, cream, S, 0);

  addBox(b, 0.092, 0.078, 0.084, 0, 0.094, 0.096, ginger, S, 0, 0.12);
  addBox(b, 0.072, 0.032, 0.034, 0, 0.076, 0.128, cream, S, 0);
  addBox(b, 0.016, 0.012, 0.014, 0, 0.082, 0.144, dark, S, 0);
  addCone(b, 0.02, 0.038, 4, -0.03, 0.144, 0.092, deepGinger, S, 0, 0, 0, 0.18);
  addCone(b, 0.02, 0.038, 4, 0.03, 0.144, 0.092, deepGinger, S, 0, 0, 0, -0.18);

  const tailPivot: [number, number, number] = [0, 0.038, -0.104];
  addBox(b, 0.028, 0.026, 0.095, 0.016, 0.044, -0.142, ginger, S, 2, 0.22, -0.25, 0, tailPivot);
  addBox(b, 0.024, 0.024, 0.082, 0.044, 0.068, -0.205, deepGinger, S, 2, 0.45, -0.52, 0, tailPivot);
  addBox(b, 0.02, 0.02, 0.042, 0.064, 0.094, -0.236, cream, S, 2, 0.65, -0.62, 0, tailPivot);
}

/**
 * 物种 3：乌篷船（深木船壳、拱形乌竹篷、船尾摇橹客与动态摆橹）
 */
function buildDriftingBoat(b: MergedPartBuilder): void {
  const S = LIVING_SPECIES.DRIFTING_BOAT;
  const hullDark = '#4B3629';
  const gunwale = '#6F543E';
  const deck = '#C4B395';
  const canopy = '#33464E';
  const canopyRib = '#243238';
  const robe = '#465F6C';
  const hat = '#D5BF8F';
  const oarWood = '#7D5C40';

  addBox(b, 0.25, 0.068, 0.56, 0, 0.026, 0, hullDark, S, 0);
  addBox(b, 0.19, 0.064, 0.22, 0, 0.042, 0.34, hullDark, S, 0, -0.16);
  addBox(b, 0.11, 0.052, 0.14, 0, 0.066, 0.46, gunwale, S, 0, -0.28);
  addBox(b, 0.19, 0.064, 0.22, 0, 0.042, -0.34, hullDark, S, 0, 0.16);
  addBox(b, 0.12, 0.052, 0.13, 0, 0.062, -0.45, gunwale, S, 0, 0.25);

  addBox(b, 0.21, 0.016, 0.58, 0, 0.064, 0, deck, S, 0);
  addBox(b, 0.022, 0.036, 0.62, -0.122, 0.074, 0, gunwale, S, 0);
  addBox(b, 0.022, 0.036, 0.62, 0.122, 0.074, 0, gunwale, S, 0);

  addBox(b, 0.255, 0.11, 0.36, 0, 0.128, 0.03, canopy, S, 0);
  addBox(b, 0.21, 0.052, 0.365, 0, 0.194, 0.03, canopy, S, 0);
  addBox(b, 0.14, 0.026, 0.368, 0, 0.224, 0.03, canopyRib, S, 0);
  addBox(b, 0.264, 0.018, 0.02, 0, 0.175, 0.205, canopyRib, S, 0);
  addBox(b, 0.264, 0.018, 0.02, 0, 0.175, -0.145, canopyRib, S, 0);

  addCyl(b, 0.034, 0.048, 0.15, 6, -0.015, 0.145, -0.26, robe, S, 0);
  addBox(b, 0.036, 0.036, 0.036, -0.015, 0.236, -0.26, '#DFCBB2', S, 0);
  addCone(b, 0.072, 0.036, 7, -0.015, 0.264, -0.26, hat, S, 0);

  const oarPivot: [number, number, number] = [0.05, 0.095, -0.34];
  addBox(b, 0.016, 0.016, 0.42, 0.05, 0.072, -0.49, oarWood, S, 3, -0.22, 0, 0, oarPivot);
  addBox(b, 0.042, 0.01, 0.12, 0.05, 0.026, -0.68, hullDark, S, 3, -0.22, 0, 0, oarPivot);
}

/** 共享宋式江南人形基底 */
function addBaseVillagerBody(
  b: MergedPartBuilder,
  S: LivingSpeciesCode,
  robeHex: string,
  trimHex: string,
): void {
  const shoe = '#2B2B2E';
  const skin = '#E7D5BE';
  const hair = '#26292C';
  const bodyPivot: [number, number, number] = [0, 0, 0];

  addBox(b, 0.028, 0.024, 0.044, -0.022, 0.012, 0.006, shoe, S, 4, 0, 0, 0, bodyPivot);
  addBox(b, 0.028, 0.024, 0.044, 0.022, 0.012, -0.006, shoe, S, 4, 0, 0, 0, bodyPivot);

  addCyl(b, 0.044, 0.068, 0.255, 7, 0, 0.148, 0, robeHex, S, 4, 0, 0, 0, bodyPivot);
  addBox(b, 0.088, 0.072, 0.062, 0, 0.254, 0, robeHex, S, 4, 0, 0, 0, bodyPivot);
  addBox(b, 0.036, 0.06, 0.066, 0, 0.252, 0.004, trimHex, S, 4, 0, 0, 0, bodyPivot);

  addBox(b, 0.046, 0.052, 0.046, 0, 0.314, 0.002, skin, S, 4, 0, 0, 0, bodyPivot);
  addBox(b, 0.048, 0.028, 0.048, 0, 0.336, -0.004, hair, S, 4, 0, 0, 0, bodyPivot);
  addBox(b, 0.024, 0.022, 0.024, 0, 0.354, -0.014, hair, S, 4, 0, 0, 0, bodyPivot);
}

/**
 * 物种 4：撑油纸伞书生/游人（aAnim.z 控制伞开合：雨天撑开，晴天可收拢或撑阳伞）
 */
function buildUmbrellaWalker(b: MergedPartBuilder): void {
  const S = LIVING_SPECIES.UMBRELLA_WALKER;
  addBaseVillagerBody(b, S, '#557385', '#DAE2E0');

  const bamboo = '#6E4E34';
  const umbrellaTop = '#E8D1A0';
  const umbrellaRim = '#B88952';
  const umbPivot: [number, number, number] = [0.022, 0.27, 0.03];

  addCyl(b, 0.007, 0.007, 0.22, 5, 0.024, 0.34, 0.022, bamboo, S, 5, 0.08, 0, -0.06, umbPivot);
  addCone(b, 0.195, 0.072, 9, 0.032, 0.436, 0.03, umbrellaTop, S, 5, 0.08, 0, -0.06, umbPivot);
  addCyl(b, 0.197, 0.197, 0.012, 9, 0.03, 0.402, 0.028, umbrellaRim, S, 5, 0.08, 0, -0.06, umbPivot);
  addCyl(b, 0.016, 0.022, 0.018, 6, 0.035, 0.474, 0.033, bamboo, S, 5, 0.08, 0, -0.06, umbPivot);
}

/**
 * 物种 5：江南可开合木门扇（门轴精准落于局部 x = 0，y ∈ [0, 1]，x ∈ [0, 1]，由 aAnim.y/z 缩放到门宽/门高，aAnim.x 控制推门旋转角）
 */
function buildDoorLeaf(b: MergedPartBuilder): void {
  const S = LIVING_SPECIES.DOOR_LEAF;
  const wood = '#5A3D2B';
  const rail = '#432B1E';
  const lattice = '#765239';
  const brass = '#C69D53';

  // 主门板（aPart = 7，绕 x=0 门轴旋转）
  addBox(b, 0.98, 0.98, 0.032, 0.5, 0.5, 0, wood, S, 7);
  // 上下横枋与中腰板
  addBox(b, 1.0, 0.08, 0.042, 0.5, 0.94, 0, rail, S, 7);
  addBox(b, 1.0, 0.1, 0.042, 0.5, 0.44, 0, rail, S, 7);
  addBox(b, 1.0, 0.09, 0.042, 0.5, 0.05, 0, rail, S, 7);
  // 上部江南花格棂条
  addBox(b, 0.06, 0.42, 0.038, 0.34, 0.7, 0, lattice, S, 7);
  addBox(b, 0.06, 0.42, 0.038, 0.66, 0.7, 0, lattice, S, 7);
  addBox(b, 0.84, 0.05, 0.038, 0.5, 0.7, 0, lattice, S, 7);
  // 铜门环（远离门轴一侧）
  addBox(b, 0.09, 0.08, 0.052, 0.82, 0.48, 0.012, brass, S, 7);
}

/**
 * 物种 6：挑担货郎 / 茶铺伙计（斗笠 + 扁担 + 前后双竹筐，随步伐轻晃）
 */
function buildVendorWalker(b: MergedPartBuilder): void {
  const S = LIVING_SPECIES.VENDOR_WALKER;
  addBaseVillagerBody(b, S, '#7B634B', '#E5D8BF');

  const hat = '#D6BD8A';
  const pole = '#7A5838';
  const basket = '#B8915C';
  const teaPack = '#5C7C5D';
  const propPivot: [number, number, number] = [0, 0.27, 0];

  // 斗笠
  addCone(b, 0.095, 0.04, 8, 0, 0.356, 0, hat, S, 4);
  // 扁担与前后吊筐（aPart = 8：随步履轻微前后摇荡）
  addBox(b, 0.016, 0.016, 0.38, 0.052, 0.275, 0, pole, S, 8, 0, 0, 0, propPivot);
  addCyl(b, 0.048, 0.036, 0.072, 7, 0.052, 0.175, 0.165, basket, S, 8, 0, 0, 0, propPivot);
  addCyl(b, 0.048, 0.036, 0.072, 7, 0.052, 0.175, -0.165, basket, S, 8, 0, 0, 0, propPivot);
  // 筐内青茶/鲜果剪影
  addBox(b, 0.054, 0.032, 0.054, 0.052, 0.215, 0.165, teaPack, S, 8, 0, 0, 0, propPivot);
  addBox(b, 0.054, 0.032, 0.054, 0.052, 0.215, -0.165, '#C76D4B', S, 8, 0, 0, 0, propPivot);
}

/**
 * 物种 7：提篮阿婆 / 河埠浣衣人（蓝布裙衫 + 手提竹篮，到达河埠支持蹲身浣衣动作）
 */
function buildWasherWalker(b: MergedPartBuilder): void {
  const S = LIVING_SPECIES.WASHER_WALKER;
  addBaseVillagerBody(b, S, '#4B6378', '#E9E2D4');

  const basket = '#C29B64';
  const cloth = '#D7C4A8';
  const bodyPivot: [number, number, number] = [0, 0, 0];

  // 手提竹篮（置于身前微侧，蹲身浣衣时同步前倾贴近水面）
  addCyl(b, 0.044, 0.034, 0.062, 7, 0.058, 0.155, 0.052, basket, S, 4, 0, 0, 0, bodyPivot);
  addBox(b, 0.056, 0.026, 0.046, 0.058, 0.192, 0.052, cloth, S, 4, 0, 0, 0, bodyPivot);
}

/**
 * 物种 8：提灯夜行人（暮夜执暖光红纸灯笼，aPart = 9 片段着色器自发光，0 PointLights）
 */
function buildLanternWalker(b: MergedPartBuilder): void {
  const S = LIVING_SPECIES.LANTERN_WALKER;
  addBaseVillagerBody(b, S, '#3E4B5B', '#D5C9B4');

  const pole = '#5B402D';
  const lanternGlow = '#FFBE68';
  const lanternCap = '#9E311E';
  const lanternPivot: [number, number, number] = [0.055, 0.24, 0.08];

  addBox(b, 0.01, 0.01, 0.16, 0.055, 0.245, 0.08, pole, S, 8, -0.18, 0, 0, lanternPivot);
  addCyl(b, 0.036, 0.032, 0.068, 7, 0.055, 0.185, 0.145, lanternGlow, S, 9, 0, 0, 0, lanternPivot);
  addBox(b, 0.044, 0.012, 0.044, 0.055, 0.222, 0.145, lanternCap, S, 8, 0, 0, 0, lanternPivot);
  addBox(b, 0.044, 0.012, 0.044, 0.055, 0.148, 0.145, lanternCap, S, 8, 0, 0, 0, lanternPivot);
}

/**
 * 物种 9：江南小白帆沙船（外水航线专用：修长木壳 + 桅杆 + 带竹骨硬帆，受风鼓张）
 */
function buildSailboat(b: MergedPartBuilder): void {
  const S = LIVING_SPECIES.SAILBOAT;
  const hull = '#563D2C';
  const deck = '#CEBA97';
  const mast = '#4C3625';
  const sail = '#F2EAD9';
  const batten = '#A9916E';
  const pennant = '#B8402B';

  // 优雅修长木船身
  addBox(b, 0.3, 0.085, 0.72, 0, 0.035, 0, hull, S, 0);
  addBox(b, 0.21, 0.075, 0.26, 0, 0.055, 0.45, hull, S, 0, -0.18);
  addBox(b, 0.11, 0.06, 0.16, 0, 0.082, 0.6, hull, S, 0, -0.32);
  addBox(b, 0.22, 0.078, 0.24, 0, 0.055, -0.44, hull, S, 0, 0.16);
  addBox(b, 0.24, 0.018, 0.74, 0, 0.08, 0, deck, S, 0);
  // 船尾小篷舱
  addBox(b, 0.22, 0.11, 0.24, 0, 0.14, -0.22, '#3D4C52', S, 0);
  // 主桅杆
  addCyl(b, 0.014, 0.02, 0.92, 6, 0, 0.54, 0.08, mast, S, 0);
  // 桅顶朱砂小风幡
  addBox(b, 0.01, 0.045, 0.12, 0, 0.99, 0.01, pennant, S, 10, 0, 0, 0, [0, 0.99, 0.08]);

  // 江南竹骨硬帆（aPart = 10：受风力 aAnim.x 沿侧向微鼓）
  const sailPivot: [number, number, number] = [0, 0.52, 0.08];
  addBox(b, 0.018, 0.66, 0.44, 0.02, 0.56, 0.05, sail, S, 10, 0, 0, 0, sailPivot);
  addBox(b, 0.026, 0.014, 0.45, 0.02, 0.84, 0.05, batten, S, 10, 0, 0, 0, sailPivot);
  addBox(b, 0.026, 0.014, 0.45, 0.02, 0.66, 0.05, batten, S, 10, 0, 0, 0, sailPivot);
  addBox(b, 0.026, 0.014, 0.45, 0.02, 0.48, 0.05, batten, S, 10, 0, 0, 0, sailPivot);
  addBox(b, 0.026, 0.014, 0.45, 0.02, 0.28, 0.05, batten, S, 10, 0, 0, 0, sailPivot);
}

/**
 * 物种 10：游水白鸭 / 鸳鸯（浮于水面 y = 0，aAnim.z 控制扎水觅食低头）
 */
function buildDuck(b: MergedPartBuilder): void {
  const S = LIVING_SPECIES.DUCK;
  const white = '#F4EFE4';
  const wingSoft = '#E3DAC8';
  const beak = '#D68938';
  const eye = '#252528';
  const dipPivot: [number, number, number] = [0, 0.02, 0.02];

  // 浮水圆润鸭身（aPart = 11：支持扎水前倾）
  addBox(b, 0.072, 0.054, 0.115, 0, 0.028, 0, white, S, 11, 0, 0, 0, dipPivot);
  addBox(b, 0.08, 0.036, 0.086, 0, 0.034, -0.008, wingSoft, S, 11, 0, 0, 0, dipPivot);
  // 翘尾
  addCone(b, 0.024, 0.044, 4, 0, 0.052, -0.068, white, S, 11, -0.85, 0, 0, dipPivot);
  // 优雅短颈 + 圆头 + 橙扁嘴
  addBox(b, 0.032, 0.052, 0.032, 0, 0.066, 0.046, white, S, 11, 0.16, 0, 0, dipPivot);
  addBox(b, 0.042, 0.038, 0.046, 0, 0.096, 0.056, white, S, 11, 0, 0, 0, dipPivot);
  addBox(b, 0.024, 0.014, 0.034, 0, 0.088, 0.092, beak, S, 11, 0, 0, 0, dipPivot);
  addBox(b, 0.045, 0.008, 0.008, 0, 0.102, 0.064, eye, S, 11, 0, 0, 0, dipPivot);
}

/**
 * 物种 11：青石巷漫步花猫（四足贴 y = 0，行进时迈步轻伏 + 高翘摇尾）
 */
function buildAlleyCat(b: MergedPartBuilder): void {
  const S = LIVING_SPECIES.ALLEY_CAT;
  const fur = '#C78A4F';
  const stripe = '#7A502E';
  const belly = '#F2EBE0';
  const bodyPivot: [number, number, number] = [0, 0, 0];

  // 四足（aPart = 4：行走轻微起伏）
  addBox(b, 0.022, 0.056, 0.022, -0.026, 0.028, 0.052, belly, S, 4, 0, 0, 0, bodyPivot);
  addBox(b, 0.022, 0.056, 0.022, 0.026, 0.028, 0.052, belly, S, 4, 0, 0, 0, bodyPivot);
  addBox(b, 0.022, 0.056, 0.022, -0.026, 0.028, -0.052, fur, S, 4, 0, 0, 0, bodyPivot);
  addBox(b, 0.022, 0.056, 0.022, 0.026, 0.028, -0.052, fur, S, 4, 0, 0, 0, bodyPivot);

  // 修长猫躯 + 斑纹
  addBox(b, 0.074, 0.062, 0.155, 0, 0.076, 0, fur, S, 4, 0, 0, 0, bodyPivot);
  addBox(b, 0.064, 0.018, 0.095, 0, 0.108, -0.006, stripe, S, 4, 0, 0, 0, bodyPivot);
  // 猫头 + 双耳
  addBox(b, 0.068, 0.058, 0.062, 0, 0.114, 0.088, fur, S, 4, 0, 0, 0, bodyPivot);
  addBox(b, 0.052, 0.024, 0.024, 0, 0.1, 0.114, belly, S, 4, 0, 0, 0, bodyPivot);
  addCone(b, 0.015, 0.03, 4, -0.022, 0.152, 0.084, stripe, S, 4, 0, 0, 0.18, bodyPivot);
  addCone(b, 0.015, 0.03, 4, 0.022, 0.152, 0.084, stripe, S, 4, 0, 0, -0.18, bodyPivot);

  // 高翘长尾（aPart = 2：绕尾根缓摇）
  const tailPivot: [number, number, number] = [0, 0.092, -0.078];
  addBox(b, 0.018, 0.088, 0.018, 0, 0.132, -0.092, stripe, S, 2, -0.35, 0, 0, tailPivot);
  addBox(b, 0.016, 0.048, 0.016, 0, 0.182, -0.104, belly, S, 2, 0.15, 0, 0, tailPivot);
}

/**
 * 物种 12：池中 / 桥下锦鲤（朱红素白双色，aPart = 12 鱼尾游动摆尾）
 */
function buildKoi(b: MergedPartBuilder): void {
  const S = LIVING_SPECIES.KOI;
  const vermilion = '#D65231';
  const ivory = '#F4EFE4';
  const tailPivot: [number, number, number] = [0, 0, -0.02];

  addBox(b, 0.032, 0.024, 0.082, 0, 0, 0.022, ivory, S, 0);
  addBox(b, 0.034, 0.026, 0.042, 0, 0.002, 0.036, vermilion, S, 0);
  // 鱼尾（绕腰部摆动）
  addBox(b, 0.02, 0.018, 0.052, 0, 0, -0.042, vermilion, S, 12, 0, 0, 0, tailPivot);
  addCone(b, 0.024, 0.042, 4, 0, 0, -0.078, ivory, S, 12, -Math.PI * 0.5, 0, 0, tailPivot);
}

/**
 * 物种 13：细雨低飞雨燕（墨黑窄长弯翼 + 素白肚腹 + 剪刀叉尾）
 */
function buildSwallow(b: MergedPartBuilder): void {
  const S = LIVING_SPECIES.SWALLOW;
  const ink = '#242A32';
  const white = '#EFECE4';

  addBox(b, 0.034, 0.028, 0.088, 0, 0.024, 0, ink, S, 0);
  addBox(b, 0.028, 0.014, 0.068, 0, 0.014, 0.004, white, S, 0);
  addBox(b, 0.026, 0.024, 0.03, 0, 0.032, 0.048, ink, S, 0);
  // 剪刀叉尾
  addBox(b, 0.009, 0.005, 0.065, -0.014, 0.026, -0.068, ink, S, 0, 0, 0.24);
  addBox(b, 0.009, 0.005, 0.065, 0.014, 0.026, -0.068, ink, S, 0, 0, -0.24);

  const pivotL: [number, number, number] = [-0.018, 0.03, 0.01];
  const pivotR: [number, number, number] = [0.018, 0.03, 0.01];
  addBox(b, 0.088, 0.006, 0.032, -0.056, 0.03, 0.002, ink, S, -1, 0, 0.22, 0, pivotL);
  addBox(b, 0.065, 0.005, 0.018, -0.118, 0.03, -0.016, ink, S, -1, 0, 0.36, 0, pivotL);
  addBox(b, 0.088, 0.006, 0.032, 0.056, 0.03, 0.002, ink, S, 1, 0, -0.22, 0, pivotR);
  addBox(b, 0.065, 0.005, 0.018, 0.118, 0.03, -0.016, ink, S, 1, 0, -0.36, 0, pivotR);
}

/**
 * 统一生灵与可动木门合批实例网格（1 个 InstancedMesh = 1 Draw Call 承载全部 14 种生灵与门扇）。
 */
export function createInstancedLivingWorld(maxInstances: number): InstancedLivingWorld {
  const b = createBuilder();
  buildSparrow(b);
  buildEgret(b);
  buildRoofCat(b);
  buildDriftingBoat(b);
  buildUmbrellaWalker(b);
  buildDoorLeaf(b);
  buildVendorWalker(b);
  buildWasherWalker(b);
  buildLanternWalker(b);
  buildSailboat(b);
  buildDuck(b);
  buildAlleyCat(b);
  buildKoi(b);
  buildSwallow(b);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(b.positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(b.normals, 3));
  geometry.setAttribute('aColor', new THREE.Float32BufferAttribute(b.colors, 3));
  geometry.setAttribute('aSpecies', new THREE.Float32BufferAttribute(b.species, 1));
  geometry.setAttribute('aPart', new THREE.Float32BufferAttribute(b.parts, 1));
  geometry.setAttribute('aPivot', new THREE.Float32BufferAttribute(b.pivots, 3));
  geometry.setIndex(b.indices);

  const speciesArr = new Float32Array(maxInstances);
  speciesArr.fill(-1);
  const animArr = new Float32Array(maxInstances * 3);
  const tintArr = new Float32Array(maxInstances * 3);
  for (let i = 0; i < maxInstances; i++) {
    tintArr[i * 3] = 1;
    tintArr[i * 3 + 1] = 1;
    tintArr[i * 3 + 2] = 1;
  }

  const speciesAttr = new THREE.InstancedBufferAttribute(speciesArr, 1);
  speciesAttr.setUsage(THREE.DynamicDrawUsage);
  const animAttr = new THREE.InstancedBufferAttribute(animArr, 3);
  animAttr.setUsage(THREE.DynamicDrawUsage);
  const tintAttr = new THREE.InstancedBufferAttribute(tintArr, 3);
  tintAttr.setUsage(THREE.DynamicDrawUsage);

  geometry.setAttribute('aInstanceSpecies', speciesAttr);
  geometry.setAttribute('aAnim', animAttr);
  geometry.setAttribute('aTint', tintAttr);

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uNightFactor: { value: 0 },
      uSunDir: { value: new THREE.Vector3(0.52, 0.78, 0.35).normalize() },
      uSunColor: { value: new THREE.Color('#FFF4DD') },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSpecies;
      attribute float aPart;
      attribute vec3 aPivot;
      attribute float aInstanceSpecies;
      attribute vec3 aAnim;
      attribute vec3 aTint;

      varying vec3 vColor;
      varying vec3 vWorldNormal;
      varying vec3 vViewNormal;
      varying vec3 vViewPos;
      varying float vEmissive;

      mat2 rot2(float a) {
        float c = cos(a);
        float s = sin(a);
        return mat2(c, -s, s, c);
      }

      void main() {
        if (abs(aSpecies - aInstanceSpecies) > 0.25) {
          vColor = vec3(0.0);
          vWorldNormal = vec3(0.0, 1.0, 0.0);
          vViewNormal = vec3(0.0, 0.0, 1.0);
          vViewPos = vec3(0.0, 0.0, 1.0);
          vEmissive = 0.0;
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }

        vec3 p = position;
        vec3 n = normal;
        vEmissive = 0.0;

        // 1) 飞鸟翅膀（麻雀 0 / 白鹭 1 / 雨燕 13）：aPart = -1/+1，aAnim.x = flapAngle，aAnim.y = wingSpread
        if (abs(aPart) > 0.5 && abs(aPart) < 1.5) {
          float spread = clamp(aAnim.y, 0.0, 1.0);
          float fold = 1.0 - spread;
          vec3 rel = p - aPivot;
          float span = abs(rel.x);
          rel.x *= mix(0.14, 1.0, spread);
          rel.z -= span * 0.58 * fold;
          rel.y -= span * 0.12 * fold;
          float angle = aAnim.x * aPart * spread;
          rel.xy = rot2(angle) * rel.xy;
          p = aPivot + rel;
          n.xy = rot2(angle) * n.xy;
        }
        // 2) 飞鸟双腿（aPart = 6）：由独立通道 aAnim.z（若为 0 则兼容回退 aAnim.y）控制起飞收腿、降落提前放脚
        else if (aPart > 5.5 && aPart < 6.5) {
          float legTuck = aAnim.z > 0.001 ? clamp(aAnim.z, 0.0, 1.0) : clamp(aAnim.y, 0.0, 1.0);
          float tuck = legTuck * 1.48;
          vec3 rel = p - aPivot;
          rel.yz = rot2(-tuck) * rel.yz;
          p = aPivot + rel;
          n.yz = rot2(-tuck) * n.yz;
        }
        // 3) 屋顶猫(2) & 巷口花猫(11) 慢摇尾尖（aPart = 2）
        else if (aPart > 1.5 && aPart < 2.5) {
          float sway = sin(aAnim.x) * 0.28;
          vec3 rel = p - aPivot;
          rel.xz = rot2(sway) * rel.xz;
          p = aPivot + rel;
          n.xz = rot2(sway) * n.xz;
        }
        // 4) 乌篷船(3) 船尾摇橹摆动（aPart = 3，aAnim.y = oarActive 0..1）
        else if (aPart > 2.5 && aPart < 3.5) {
          float oarAmp = aAnim.y > 0.001 ? clamp(aAnim.y, 0.0, 1.0) : 1.0;
          float sweep = sin(aAnim.x) * 0.34 * oarAmp;
          vec3 rel = p - aPivot;
          rel.xz = rot2(sweep) * rel.xz;
          p = aPivot + rel;
          n.xz = rot2(sweep) * n.xz;
        }
        // 5) 人物躯干与巷口花猫迈步（aPart = 4）：aAnim.x = stridePhase, aAnim.y = walkWeight, aAnim.z = crouchWeight
        else if (aPart > 3.5 && aPart < 4.5) {
          float bob = abs(sin(aAnim.x)) * 0.013 * aAnim.y;
          float sway = sin(aAnim.x) * 0.045 * aAnim.y;
          p.y += bob;
          p.xy = rot2(sway) * p.xy;
          n.xy = rot2(sway) * n.xy;
          // 河埠浣衣蹲身动作（仅 WASHER_WALKER = 7 时使用 aAnim.z）
          if (aSpecies > 6.5 && aSpecies < 7.5 && aAnim.z > 0.01) {
            float crouch = clamp(aAnim.z, 0.0, 1.0);
            float washBob = sin(aAnim.x * 2.0 + 1.2) * 0.012 * crouch;
            p.y = p.y * mix(1.0, 0.68, crouch) + washBob;
            p.yz = rot2(0.38 * crouch) * p.yz;
            n.yz = rot2(0.38 * crouch) * n.yz;
          }
        }
        // 6) 油纸伞（aPart = 5）：随步履微倾；aAnim.z = umbrellaOpen（0 晴天收伞折叠，1 撑开）
        else if (aPart > 4.5 && aPart < 5.5) {
          float openW = aAnim.z >= 0.0 ? clamp(aAnim.z, 0.0, 1.0) : 1.0;
          float bob = abs(sin(aAnim.x)) * 0.014 * aAnim.y;
          float tilt = sin(aAnim.x * 0.5) * 0.065 * aAnim.y;
          vec3 rel = p - aPivot;
          // 收伞时将伞冠竖直收窄贴柄，宛如执收拢的竹伞漫步
          rel.xz *= mix(0.14, 1.0, openW);
          rel.y *= mix(0.82, 1.0, openW);
          rel.xy = rot2(tilt) * rel.xy;
          p = aPivot + rel;
          p.y += bob - (1.0 - openW) * 0.06;
          n.xy = rot2(tilt) * n.xy;
        }
        // 7) 可开合木门扇（aPart = 7）：aAnim.y = 门宽, aAnim.z = 门高, aAnim.x = 门扇旋转角（绕门轴 x=0 推开）
        else if (aPart > 6.5 && aPart < 7.5) {
          float wScale = aAnim.y > 0.01 ? aAnim.y : 0.3;
          float hScale = aAnim.z > 0.01 ? aAnim.z : 0.58;
          p.x *= wScale;
          p.y *= hScale;
          p.xz = rot2(aAnim.x) * p.xz;
          n.xz = rot2(aAnim.x) * n.xz;
        }
        // 8) 扁担货筐 & 提灯杆（aPart = 8 / 9）：随步履前后轻轻晃动，aPart = 9 兼做暖光灯笼自发光
        else if (aPart > 7.5 && aPart < 9.5) {
          float sway = sin(aAnim.x) * 0.08 * aAnim.y;
          float bob = abs(sin(aAnim.x)) * 0.012 * aAnim.y;
          vec3 rel = p - aPivot;
          rel.yz = rot2(sway) * rel.yz;
          p = aPivot + rel;
          p.y += bob;
          n.yz = rot2(sway) * n.yz;
          if (aPart > 8.5) {
            vEmissive = 1.0;
          }
        }
        // 9) 江南小白帆（aPart = 10）：受风鼓张（aAnim.x = billow 0..1）
        else if (aPart > 9.5 && aPart < 10.5) {
          float billow = clamp(aAnim.x, 0.0, 1.0);
          float hNorm = clamp((p.y - 0.25) / 0.65, 0.0, 1.0);
          float curve = sin(hNorm * 3.14159) * (0.04 + 0.09 * billow);
          p.x += curve;
        }
        // 10) 游水白鸭/鸳鸯（aPart = 11）：aAnim.z = 扎水低头权重
        else if (aPart > 10.5 && aPart < 11.5) {
          float dip = clamp(aAnim.z, 0.0, 1.0);
          float paddle = sin(aAnim.x) * 0.04;
          vec3 rel = p - aPivot;
          rel.yz = rot2(dip * 0.72 + paddle) * rel.yz;
          p = aPivot + rel;
          n.yz = rot2(dip * 0.72 + paddle) * n.yz;
        }
        // 11) 锦鲤游尾（aPart = 12）：正弦摆尾游动
        else if (aPart > 11.5 && aPart < 12.5) {
          float wag = sin(aAnim.x) * 0.36;
          vec3 rel = p - aPivot;
          rel.xz = rot2(wag) * rel.xz;
          p = aPivot + rel;
          n.xz = rot2(wag) * n.xz;
        }

        // 屋顶猫躯干极柔和呼吸起伏
        if (aSpecies > 1.5 && aSpecies < 2.5 && aPart < 0.5) {
          p.y *= 1.0 + sin(aAnim.y) * 0.032;
        }

        vec4 worldPos = modelMatrix * instanceMatrix * vec4(p, 1.0);
        mat3 worldMat = mat3(modelMatrix) * mat3(instanceMatrix);
        vWorldNormal = normalize(worldMat * n);
        vec4 mvPos = viewMatrix * worldPos;
        vViewPos = -mvPos.xyz;
        vViewNormal = normalize(mat3(viewMatrix) * vWorldNormal);
        vColor = aColor * aTint;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uNightFactor;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;

      varying vec3 vColor;
      varying vec3 vWorldNormal;
      varying vec3 vViewNormal;
      varying vec3 vViewPos;
      varying float vEmissive;

      void main() {
        vec3 n = normalize(vWorldNormal);
        float ndl = max(dot(n, normalize(uSunDir)), 0.0);
        float hemi = n.y * 0.5 + 0.5;
        vec3 sunTint = mix(vec3(1.0), uSunColor, 0.35);
        vec3 dayShade = (0.64 + 0.38 * ndl) * sunTint * mix(0.88, 1.06, hemi);

        vec3 vn = normalize(vViewNormal);
        vec3 vd = normalize(vViewPos);
        float rim = pow(1.0 - clamp(abs(dot(vn, vd)), 0.0, 1.0), 2.4);
        vec3 inked = mix(vColor * dayShade, vec3(0.16, 0.19, 0.21), rim * 0.26);

        vec3 nightTint = mix(vec3(1.0), vec3(0.56, 0.66, 0.84), uNightFactor * 0.72);
        vec3 finalColor = inked * nightTint;

        // 提灯夜行人的手提纸灯笼：黄昏/夜晚自发光暖橙微光（0 PointLights）
        if (vEmissive > 0.5) {
          vec3 lanternWarm = vec3(1.0, 0.76, 0.38);
          finalColor = mix(finalColor, lanternWarm, 0.45 + 0.55 * uNightFactor);
        }

        gl_FragColor = vec4(finalColor, 1.0);
      }
    `,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.InstancedMesh(geometry, material, maxInstances);
  mesh.name = 'living-world-instanced';
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;

  const dummy = new THREE.Object3D();
  const defaultTint = new THREE.Color(1, 1, 1);

  for (let i = 0; i < maxInstances; i++) {
    dummy.position.set(0, -100, 0);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.setScalar(0.0001);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;

  return {
    mesh,
    setInstance(
      index: number,
      species: LivingSpeciesCode,
      position: THREE.Vector3,
      rotation: THREE.Euler,
      scale: number,
      animX: number,
      animY = 0,
      tint = defaultTint,
      animZ = 0,
    ): void {
      if (index < 0 || index >= maxInstances) return;
      dummy.position.copy(position);
      dummy.rotation.copy(rotation);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
      speciesArr[index] = species;
      animArr[index * 3] = animX;
      animArr[index * 3 + 1] = animY;
      animArr[index * 3 + 2] = animZ;
      tintArr[index * 3] = tint.r;
      tintArr[index * 3 + 1] = tint.g;
      tintArr[index * 3 + 2] = tint.b;
    },
    hideInstance(index: number): void {
      if (index < 0 || index >= maxInstances) return;
      speciesArr[index] = -1;
      dummy.position.set(0, -100, 0);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(0.0001);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
    },
    setAtmosphere(nightFactor: number, sunDir: THREE.Vector3, sunColor: THREE.Color): void {
      material.uniforms.uNightFactor.value = nightFactor;
      material.uniforms.uSunDir.value.copy(sunDir).normalize();
      material.uniforms.uSunColor.value.copy(sunColor);
    },
    commit(): void {
      mesh.instanceMatrix.needsUpdate = true;
      speciesAttr.needsUpdate = true;
      animAttr.needsUpdate = true;
      tintAttr.needsUpdate = true;
    },
    dispose(): void {
      geometry.dispose();
      material.dispose();
    },
  };
}
