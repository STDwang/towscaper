import * as THREE from 'three';

/**
 * S3 统一单批生灵物种编号（全物种合并于同一 InstancedMesh，净增 0 Draw Calls）。
 */
export const LIVING_SPECIES = {
  SPARROW: 0,
  EGRET: 1,
  ROOF_CAT: 2,
  DRIFTING_BOAT: 3,
  UMBRELLA_WALKER: 4,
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

  // 细脚（脚掌精准贴 y = 0）
  addBox(b, 0.008, 0.024, 0.008, -0.013, 0.012, 0.002, dark, S, 0);
  addBox(b, 0.008, 0.024, 0.008, 0.013, 0.012, 0.002, dark, S, 0);

  // 圆润雀身 + 奶白腹羽
  addBox(b, 0.048, 0.042, 0.072, 0, 0.042, 0.002, warmBack, S, 0);
  addBox(b, 0.044, 0.024, 0.062, 0, 0.032, 0.006, cream, S, 0);

  // 雀头 + 颊斑 + 尖喙
  addBox(b, 0.038, 0.034, 0.038, 0, 0.066, 0.038, chestnut, S, 0);
  addBox(b, 0.041, 0.014, 0.016, 0, 0.061, 0.039, cream, S, 0);
  addCone(b, 0.009, 0.024, 4, 0, 0.063, 0.066, beak, S, 0, Math.PI * 0.5);

  // 微翘短尾
  addBox(b, 0.026, 0.009, 0.048, 0, 0.055, -0.056, dark, S, 0, 0.24);

  // 左右翼（aPart = -1 / +1，绕肩轴旋转）
  const pivotL: [number, number, number] = [-0.024, 0.052, 0.006];
  const pivotR: [number, number, number] = [0.024, 0.052, 0.006];
  addBox(b, 0.052, 0.009, 0.042, -0.048, 0.052, 0.004, chestnut, S, -1, 0, 0.14, 0, pivotL);
  addBox(b, 0.044, 0.007, 0.028, -0.088, 0.052, -0.004, dark, S, -1, 0, 0.24, 0, pivotL);

  addBox(b, 0.052, 0.009, 0.042, 0.048, 0.052, 0.004, chestnut, S, 1, 0, -0.14, 0, pivotR);
  addBox(b, 0.044, 0.007, 0.028, 0.088, 0.052, -0.004, dark, S, 1, 0, -0.24, 0, pivotR);
}

/**
 * 物种 1：白鹭（还原 AI_C14_bridge：修长玄脚落于 y = 0，素白修颈长羽，飞时收脚展宽翼）
 */
function buildEgret(b: MergedPartBuilder): void {
  const S = LIVING_SPECIES.EGRET;
  const white = '#F5F2EA';
  const softIvory = '#E8E3D5';
  const darkLeg = '#2E3538';
  const beakGold = '#C89848';

  // 修长双腿（aPart = 6：立姿垂直落 y = 0；飞翔时向后平掠如水墨飞鹭）
  const legPivot: [number, number, number] = [0, 0.135, -0.01];
  addBox(b, 0.013, 0.138, 0.013, -0.016, 0.069, -0.01, darkLeg, S, 6, 0, 0, 0, legPivot);
  addBox(b, 0.013, 0.138, 0.013, 0.016, 0.069, -0.01, darkLeg, S, 6, 0, 0, 0, legPivot);
  // 爪尖平贴 y = 0
  addBox(b, 0.02, 0.007, 0.03, -0.016, 0.0035, 0.002, darkLeg, S, 6, 0, 0, 0, legPivot);
  addBox(b, 0.02, 0.007, 0.03, 0.016, 0.0035, 0.002, darkLeg, S, 6, 0, 0, 0, legPivot);

  // 优雅流线白羽躯干 + 尾部垂羽
  addBox(b, 0.068, 0.062, 0.155, 0, 0.156, 0.005, white, S, 0, -0.08);
  addBox(b, 0.052, 0.044, 0.095, 0, 0.146, -0.095, softIvory, S, 0, -0.18);

  // S 形修长白颈 + 头部 + 纤细冠羽 + 金褐长喙
  addBox(b, 0.026, 0.088, 0.028, 0, 0.214, 0.072, white, S, 0, 0.22);
  addBox(b, 0.024, 0.064, 0.026, 0, 0.268, 0.086, white, S, 0, -0.12);
  addBox(b, 0.036, 0.032, 0.048, 0, 0.296, 0.098, white, S, 0);
  addBox(b, 0.012, 0.01, 0.042, 0, 0.305, 0.064, softIvory, S, 0, 0.26);
  addCone(b, 0.01, 0.068, 4, 0, 0.293, 0.152, beakGold, S, 0, Math.PI * 0.5);

  // 宽展素白双翼（aPart = -1 / +1，停歇时折合贴身，起飞时舒展如画）
  const pivotL: [number, number, number] = [-0.034, 0.172, 0.012];
  const pivotR: [number, number, number] = [0.034, 0.172, 0.012];
  addBox(b, 0.125, 0.014, 0.084, -0.092, 0.172, 0.004, white, S, -1, 0, 0.1, 0, pivotL);
  addBox(b, 0.115, 0.01, 0.056, -0.198, 0.17, -0.014, softIvory, S, -1, 0, 0.22, 0, pivotL);

  addBox(b, 0.125, 0.014, 0.084, 0.092, 0.172, 0.004, white, S, 1, 0, -0.1, 0, pivotR);
  addBox(b, 0.115, 0.01, 0.056, 0.198, 0.17, -0.014, softIvory, S, 1, 0, -0.22, 0, pivotR);
}

/**
 * 物种 2：屋顶晒太阳猫（还原 AI_C12_roofs：橘白花猫蜷卧正脊，腹掌贴 y = 0，长尾缓摇）
 */
function buildRoofCat(b: MergedPartBuilder): void {
  const S = LIVING_SPECIES.ROOF_CAT;
  const ginger = '#D98C45';
  const deepGinger = '#B66C2D';
  const cream = '#F3EDE0';
  const dark = '#3A2C24';

  // 蜷卧圆润猫身（底面齐平 y = 0）
  addBox(b, 0.132, 0.088, 0.195, 0, 0.044, -0.01, ginger, S, 0);
  // 背脊斑纹微拱
  addBox(b, 0.105, 0.022, 0.135, 0, 0.092, -0.015, deepGinger, S, 0);
  // 素白胸脯与并拢前爪（精准贴 y = 0）
  addBox(b, 0.094, 0.046, 0.064, 0, 0.024, 0.092, cream, S, 0);
  addBox(b, 0.036, 0.022, 0.056, -0.032, 0.011, 0.118, cream, S, 0);
  addBox(b, 0.036, 0.022, 0.056, 0.032, 0.011, 0.118, cream, S, 0);

  // 圆润猫头 + 颊白 + 尖耳 + 小鼻
  addBox(b, 0.092, 0.078, 0.084, 0, 0.094, 0.096, ginger, S, 0, 0.12);
  addBox(b, 0.072, 0.032, 0.034, 0, 0.076, 0.128, cream, S, 0);
  addBox(b, 0.016, 0.012, 0.014, 0, 0.082, 0.144, dark, S, 0);
  addCone(b, 0.02, 0.038, 4, -0.03, 0.144, 0.092, deepGinger, S, 0, 0, 0, 0.18);
  addCone(b, 0.02, 0.038, 4, 0.03, 0.144, 0.092, deepGinger, S, 0, 0, 0, -0.18);

  // 优雅弯曲尾巴（aPart = 2，绕尾根轻轻左右摇摆）
  const tailPivot: [number, number, number] = [0, 0.038, -0.104];
  addBox(b, 0.028, 0.026, 0.095, 0.016, 0.044, -0.142, ginger, S, 2, 0.22, -0.25, 0, tailPivot);
  addBox(b, 0.024, 0.024, 0.082, 0.044, 0.068, -0.205, deepGinger, S, 2, 0.45, -0.52, 0, tailPivot);
  addBox(b, 0.02, 0.02, 0.042, 0.064, 0.094, -0.236, cream, S, 2, 0.65, -0.62, 0, tailPivot);
}

/**
 * 物种 3：慢漂乌篷船（还原 AI_C11_landing：深木船壳、拱形乌竹篷、船尾摇橹客与动态摆橹）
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

  // 船底与微翘船首尾（吃水线齐 y = 0）
  addBox(b, 0.25, 0.068, 0.56, 0, 0.026, 0, hullDark, S, 0);
  addBox(b, 0.19, 0.064, 0.22, 0, 0.042, 0.34, hullDark, S, 0, -0.16);
  addBox(b, 0.11, 0.052, 0.14, 0, 0.066, 0.46, gunwale, S, 0, -0.28);
  addBox(b, 0.19, 0.064, 0.22, 0, 0.042, -0.34, hullDark, S, 0, 0.16);
  addBox(b, 0.12, 0.052, 0.13, 0, 0.062, -0.45, gunwale, S, 0, 0.25);

  // 船舷压条与竹席甲板
  addBox(b, 0.21, 0.016, 0.58, 0, 0.064, 0, deck, S, 0);
  addBox(b, 0.022, 0.036, 0.62, -0.122, 0.074, 0, gunwale, S, 0);
  addBox(b, 0.022, 0.036, 0.62, 0.122, 0.074, 0, gunwale, S, 0);

  // 经典拱形乌篷（三节拱壳 + 竹肋）
  addBox(b, 0.255, 0.11, 0.36, 0, 0.128, 0.03, canopy, S, 0);
  addBox(b, 0.21, 0.052, 0.365, 0, 0.194, 0.03, canopy, S, 0);
  addBox(b, 0.14, 0.026, 0.368, 0, 0.224, 0.03, canopyRib, S, 0);
  // 篷边前后竹筋
  addBox(b, 0.264, 0.018, 0.02, 0, 0.175, 0.205, canopyRib, S, 0);
  addBox(b, 0.264, 0.018, 0.02, 0, 0.175, -0.145, canopyRib, S, 0);

  // 船尾摇橹船夫（剪影素雅 + 斗笠）
  addCyl(b, 0.034, 0.048, 0.15, 6, -0.015, 0.145, -0.26, robe, S, 0);
  addBox(b, 0.036, 0.036, 0.036, -0.015, 0.236, -0.26, '#DFCBB2', S, 0);
  addCone(b, 0.072, 0.036, 7, -0.015, 0.264, -0.26, hat, S, 0);

  // 船尾摇橹（aPart = 3，绕船尾支点左右划水）
  const oarPivot: [number, number, number] = [0.05, 0.095, -0.34];
  addBox(b, 0.016, 0.016, 0.42, 0.05, 0.072, -0.49, oarWood, S, 3, -0.22, 0, 0, oarPivot);
  addBox(b, 0.042, 0.01, 0.12, 0.05, 0.026, -0.68, hullDark, S, 3, -0.22, 0, 0, oarPivot);
}

/**
 * 物种 4：撑油纸伞行人（还原 AI_C14_bridge：脚底精确落于 y = 0，宋式长衫与暖黄竹骨油纸伞）
 */
function buildUmbrellaWalker(b: MergedPartBuilder): void {
  const S = LIVING_SPECIES.UMBRELLA_WALKER;
  const shoe = '#2B2B2E';
  const robe = '#557385';
  const robeTrim = '#DAE2E0';
  const skin = '#E7D5BE';
  const hair = '#26292C';
  const bamboo = '#6E4E34';
  const umbrellaTop = '#E8D1A0';
  const umbrellaRim = '#B88952';

  const bodyPivot: [number, number, number] = [0, 0, 0];
  const umbPivot: [number, number, number] = [0.022, 0.27, 0.03];

  // 鞋履贴地 y = 0
  addBox(b, 0.028, 0.024, 0.044, -0.022, 0.012, 0.006, shoe, S, 4, 0, 0, 0, bodyPivot);
  addBox(b, 0.028, 0.024, 0.044, 0.022, 0.012, -0.006, shoe, S, 4, 0, 0, 0, bodyPivot);

  // 宋式修长长袍 + 素襟领口
  addCyl(b, 0.044, 0.068, 0.255, 7, 0, 0.148, 0, robe, S, 4, 0, 0, 0, bodyPivot);
  addBox(b, 0.088, 0.072, 0.062, 0, 0.254, 0, robe, S, 4, 0, 0, 0, bodyPivot);
  addBox(b, 0.036, 0.06, 0.066, 0, 0.252, 0.004, robeTrim, S, 4, 0, 0, 0, bodyPivot);

  // 头部与玄发发髻
  addBox(b, 0.046, 0.052, 0.046, 0, 0.314, 0.002, skin, S, 4, 0, 0, 0, bodyPivot);
  addBox(b, 0.048, 0.028, 0.048, 0, 0.336, -0.004, hair, S, 4, 0, 0, 0, bodyPivot);
  addBox(b, 0.024, 0.022, 0.024, 0, 0.354, -0.014, hair, S, 4, 0, 0, 0, bodyPivot);

  // 竹伞柄 + 暖竹骨油纸伞（aPart = 5：随步履微倾轻晃，成为视觉点睛）
  addCyl(b, 0.007, 0.007, 0.22, 5, 0.024, 0.34, 0.022, bamboo, S, 5, 0.08, 0, -0.06, umbPivot);
  addCone(b, 0.195, 0.072, 9, 0.032, 0.436, 0.03, umbrellaTop, S, 5, 0.08, 0, -0.06, umbPivot);
  // 伞檐暖褐描边环（略向下包边，俯视斜视皆清晰）
  addCyl(b, 0.197, 0.197, 0.012, 9, 0.03, 0.402, 0.028, umbrellaRim, S, 5, 0.08, 0, -0.06, umbPivot);
  addCyl(b, 0.016, 0.022, 0.018, 6, 0.035, 0.474, 0.033, bamboo, S, 5, 0.08, 0, -0.06, umbPivot);
}

/**
 * S3 统一生灵合批实例网格（1 个 InstancedMesh = 1 Draw Call 承载全部 5 种生灵）。
 */
export function createInstancedLivingWorld(maxInstances: number): InstancedLivingWorld {
  const b = createBuilder();
  buildSparrow(b);
  buildEgret(b);
  buildRoofCat(b);
  buildDriftingBoat(b);
  buildUmbrellaWalker(b);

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
  const animArr = new Float32Array(maxInstances * 2);
  const tintArr = new Float32Array(maxInstances * 3);
  for (let i = 0; i < maxInstances; i++) {
    tintArr[i * 3] = 1;
    tintArr[i * 3 + 1] = 1;
    tintArr[i * 3 + 2] = 1;
  }

  const speciesAttr = new THREE.InstancedBufferAttribute(speciesArr, 1);
  speciesAttr.setUsage(THREE.DynamicDrawUsage);
  const animAttr = new THREE.InstancedBufferAttribute(animArr, 2);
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
      attribute vec2 aAnim;
      attribute vec3 aTint;

      varying vec3 vColor;
      varying vec3 vWorldNormal;
      varying vec3 vViewNormal;
      varying vec3 vViewPos;

      mat2 rot2(float a) {
        float c = cos(a);
        float s = sin(a);
        return mat2(c, -s, s, c);
      }

      void main() {
        // 非当前实例物种的顶点直接折叠至裁剪空间外，零像素开销
        if (abs(aSpecies - aInstanceSpecies) > 0.25) {
          vColor = vec3(0.0);
          vWorldNormal = vec3(0.0, 1.0, 0.0);
          vViewNormal = vec3(0.0, 0.0, 1.0);
          vViewPos = vec3(0.0, 0.0, 1.0);
          gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
          return;
        }

        vec3 p = position;
        vec3 n = normal;

        // 麻雀(0) 与 白鹭(1) 翅膀振翅/收拢（aPart = -1 左翼 / +1 右翼，aAnim.y = airborne 0..1）
        if (abs(aPart) > 0.5 && abs(aPart) < 1.5) {
          float spread = clamp(aAnim.y, 0.0, 1.0);
          float fold = 1.0 - spread;
          vec3 rel = p - aPivot;
          float span = abs(rel.x);
          // 停歇时双翼顺着体侧向后贴身收拢，起飞时丝滑舒展成满幅羽翼
          rel.x *= mix(0.14, 1.0, spread);
          rel.z -= span * 0.58 * fold;
          rel.y -= span * 0.12 * fold;
          float angle = aAnim.x * aPart * spread;
          rel.xy = rot2(angle) * rel.xy;
          p = aPivot + rel;
          n.xy = rot2(angle) * n.xy;
        }
        // 白鹭(1) 飞翔时收拢双腿平掠向后（aPart = 6, aAnim.y = airborne 0..1）
        else if (aPart > 5.5 && aPart < 6.5) {
          float tuck = aAnim.y * 1.48;
          vec3 rel = p - aPivot;
          rel.yz = rot2(-tuck) * rel.yz;
          p = aPivot + rel;
          n.yz = rot2(-tuck) * n.yz;
        }
        // 屋顶猫(2) 慢摇尾尖（aPart = 2）+ 呼吸轻伏（躯干）
        else if (aPart > 1.5 && aPart < 2.5) {
          float sway = sin(aAnim.x) * 0.26;
          vec3 rel = p - aPivot;
          rel.xz = rot2(sway) * rel.xz;
          p = aPivot + rel;
          n.xz = rot2(sway) * n.xz;
        }
        // 乌篷船(3) 船尾摇橹摆动（aPart = 3）
        else if (aPart > 2.5 && aPart < 3.5) {
          float sweep = sin(aAnim.x) * 0.34;
          vec3 rel = p - aPivot;
          rel.xz = rot2(sweep) * rel.xz;
          p = aPivot + rel;
          n.xz = rot2(sweep) * n.xz;
        }
        // 撑伞行人(4) 步履轻晃（aPart = 4）与油纸伞微倾（aPart = 5）
        else if (aPart > 3.5 && aPart < 4.5) {
          float bob = abs(sin(aAnim.x)) * 0.012 * aAnim.y;
          float sway = sin(aAnim.x) * 0.045 * aAnim.y;
          p.y += bob;
          p.xy = rot2(sway) * p.xy;
          n.xy = rot2(sway) * n.xy;
        } else if (aPart > 4.5 && aPart < 5.5) {
          float bob = abs(sin(aAnim.x)) * 0.014 * aAnim.y;
          float tilt = sin(aAnim.x * 0.5) * 0.065 * aAnim.y;
          vec3 rel = p - aPivot;
          rel.xy = rot2(tilt) * rel.xy;
          p = aPivot + rel;
          p.y += bob;
          n.xy = rot2(tilt) * n.xy;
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

      void main() {
        vec3 n = normalize(vWorldNormal);
        float ndl = max(dot(n, normalize(uSunDir)), 0.0);
        float hemi = n.y * 0.5 + 0.5;
        vec3 sunTint = mix(vec3(1.0), uSunColor, 0.35);
        vec3 dayShade = (0.64 + 0.38 * ndl) * sunTint * mix(0.88, 1.06, hemi);

        // 宋画工笔微墨边（轻度 Fresnel 轮廓加深，使白鹭/花猫/油纸伞在浅背景上依然轮廓分明）
        vec3 vn = normalize(vViewNormal);
        vec3 vd = normalize(vViewPos);
        float rim = pow(1.0 - clamp(abs(dot(vn, vd)), 0.0, 1.0), 2.4);
        vec3 inked = mix(vColor * dayShade, vec3(0.16, 0.19, 0.21), rim * 0.26);

        // 暮夜压暗融入江南夜景青蓝氛围（不发光、不刺眼）
        vec3 nightTint = mix(vec3(1.0), vec3(0.56, 0.66, 0.84), uNightFactor * 0.72);
        vec3 finalColor = inked * nightTint;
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
    ): void {
      if (index < 0 || index >= maxInstances) return;
      dummy.position.copy(position);
      dummy.rotation.copy(rotation);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
      speciesArr[index] = species;
      animArr[index * 2] = animX;
      animArr[index * 2 + 1] = animY;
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
