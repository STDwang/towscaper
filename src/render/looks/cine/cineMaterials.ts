import * as THREE from 'three';
import type { LegacyPaletteId } from '../../../game/types';

import plasterDiffUrl from '../../../../assets/textures/cine/plaster_grey_04_diff_1k.jpg?url';
import plasterNorUrl from '../../../../assets/textures/cine/plaster_grey_04_nor_gl_1k.jpg?url';
import plasterRoughUrl from '../../../../assets/textures/cine/plaster_grey_04_rough_1k.jpg?url';

import woodDiffUrl from '../../../../assets/textures/cine/weathered_brown_planks_diff_1k.jpg?url';
import woodNorUrl from '../../../../assets/textures/cine/weathered_brown_planks_nor_gl_1k.jpg?url';
import woodRoughUrl from '../../../../assets/textures/cine/weathered_brown_planks_rough_1k.jpg?url';

import stoneDiffUrl from '../../../../assets/textures/cine/cobblestone_05_diff_1k.jpg?url';
import stoneNorUrl from '../../../../assets/textures/cine/cobblestone_05_nor_gl_1k.jpg?url';
import stoneRoughUrl from '../../../../assets/textures/cine/cobblestone_05_rough_1k.jpg?url';

export interface CineMaterialLibrary {
  /** 默认粉墙（等价于 wallByPalette.ink，向后兼容） */
  readonly wall: THREE.MeshStandardMaterial;
  /** 三色板粉墙变体（ink / wood / slate，严格压在白昼青灰烟雨锁定色板内） */
  readonly wallByPalette: Record<LegacyPaletteId, THREE.MeshStandardMaterial>;
  /** 小青瓦（暗青灰湿润微光 + 瓦面苔色变化） */
  readonly roofTile: THREE.MeshStandardMaterial;
  /** 默认旧木（等价于 woodByPalette.ink，向后兼容） */
  readonly oldWood: THREE.MeshStandardMaterial;
  /** 三色板旧木变体（ink / wood / slate，吸水变深，低饱和克制） */
  readonly woodByPalette: Record<LegacyPaletteId, THREE.MeshStandardMaterial>;
  /** 石驳岸与石台基（CC0 青灰石块 + 水线深色湿痕与青苔） */
  readonly stone: THREE.MeshStandardMaterial;
  /** 阴天室内暗窗/窗纸（深青灰微反光，绝不发光） */
  readonly windowDark: THREE.MeshStandardMaterial;
  /** 冬末残荷枯叶与细梗（暗青褐低饱和，绝不放盛开荷花） */
  readonly witheredLotus: THREE.MeshStandardMaterial;
  /** 全部 CC0 贴图加载就绪的 Promise */
  readonly ready: Promise<void>;
  /** 动态调节全材质湿度（0=干燥，1=大雨湿透），同步压暗基础色并降低粗糙度 */
  readonly setWetness: (wetness: number) => void;
  /** 释放材质与贴图 GPU 资源 */
  readonly dispose: () => void;
}

interface TextureTriplet {
  diff: THREE.Texture;
  nor: THREE.Texture;
  rough: THREE.Texture;
  ready: Promise<void>;
}

/**
 * 锁定白昼青灰烟雨色域内的三色板实景微调参数：
 * - ink（白墙黛瓦）：标准冷青灰粉墙 #C9D3D0 + 老栗壳旧木 #6D6056
 * - wood（暖木朱廊）：极克制陈年灰米白粉墙 #CCCBC2 + 褪色暗朱褐旧木 #6B534B
 * - slate（青砖灰瓦）：微深青灰水磨粉墙 #B5C3C4 + 风化冷灰老杉木 #585A56
 */
export const CINE_PALETTE_COLORS: Record<
  LegacyPaletteId,
  { wall: string; wood: string }
> = {
  ink: { wall: '#C9D3D0', wood: '#6D6056' },
  wood: { wall: '#CCCBC2', wood: '#6B534B' },
  slate: { wall: '#B5C3C4', wood: '#585A56' },
};

function loadPbrTriplet(
  loader: THREE.TextureLoader,
  diffUrl: string,
  norUrl: string,
  roughUrl: string,
  repeatX: number,
  repeatY: number,
  maxAnisotropy: number,
): TextureTriplet {
  const pending: Array<Promise<void>> = [];

  const loadOne = (url: string, isColor: boolean): THREE.Texture => {
    let resolveFn!: () => void;
    pending.push(new Promise<void>((res) => (resolveFn = res)));
    const tex = loader.load(
      url,
      () => resolveFn(),
      undefined,
      () => resolveFn(),
    );
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = Math.min(8, maxAnisotropy);
    return tex;
  };

  const diff = loadOne(diffUrl, true);
  const nor = loadOne(norUrl, false);
  const rough = loadOne(roughUrl, false);

  return {
    diff,
    nor,
    rough,
    ready: Promise.all(pending).then(() => undefined),
  };
}

/**
 * 创建复用四尺度 Triplanar 做旧粉墙 Shader 的材质实例。
 * 顶点色通道语义：R=墙根潮湿(touchesGround)，G=檐下雨痕(underEave)，B=确定性墙段种子。
 */
function createPlasterWallMaterial(
  colorHex: string,
  plaster: TextureTriplet,
  wetnessUniform: { value: number },
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(colorHex),
    map: plaster.diff,
    normalMap: plaster.nor,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap: plaster.rough,
    roughness: 0.92,
    metalness: 0.02,
    vertexColors: true,
    side: THREE.DoubleSide,
  });

  mat.customProgramCacheKey = () => 'cine-plaster-wall-v2';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWetness = wetnessUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vCineWorldPos;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
         vCineWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uWetness;
         varying vec3 vCineWorldPos;

         float cineHash21(vec2 p) {
           p = fract(p * vec2(127.1, 311.7));
           p += dot(p, p + 34.53);
           return fract(p.x * p.y);
         }

         float cineNoise(vec2 p) {
           vec2 i = floor(p);
           vec2 f = fract(p);
           vec2 u = f * f * (3.0 - 2.0 * f);
           return mix(
             mix(cineHash21(i), cineHash21(i + vec2(1.0, 0.0)), u.x),
             mix(cineHash21(i + vec2(0.0, 1.0)), cineHash21(i + vec2(1.0, 1.0)), u.x),
             u.y
           );
         }

         float cineFbm(vec2 p) {
           float s = 0.0;
           float a = 0.5;
           for (int i = 0; i < 4; i++) {
             s += a * cineNoise(p);
             p = p * 2.04 + vec2(17.1, 31.7);
             a *= 0.5;
           }
           return s;
         }`,
      )
      .replace(
        '#include <color_fragment>',
        `// 拦截默认 vertexColors 直接乘到反照率，改由三通道 + 世界空间多尺度 Triplanar 做旧驱动
         vec3 maskRGB = vec3(0.0, 0.0, 0.5);
         #if defined( USE_COLOR_ALPHA )
           maskRGB = vColor.rgb;
         #elif defined( USE_COLOR )
           maskRGB = vColor.rgb;
         #endif

         float wallSeed = maskRGB.b * 17.3;
         vec2 wallCoord = vec2(vCineWorldPos.x + vCineWorldPos.z, vCineWorldPos.y);

         // 尺度 1：大尺度墙体潮湿起伏与檐下垂流雨渍
         float macroFbm = cineFbm(wallCoord * vec2(0.85, 0.65) + wallSeed);
         float streakLow = cineFbm(vec2(wallCoord.x * 5.2 + wallSeed, wallCoord.y * 0.85));
         float streakHigh = cineNoise(vec2(wallCoord.x * 19.0 - wallSeed, wallCoord.y * 1.9));
         float rainStreak = clamp(maskRGB.g * 0.85 + 0.25, 0.0, 1.0) * smoothstep(0.42, 0.82, streakLow * 0.65 + streakHigh * 0.35);

         // 尺度 2：墙根与水线向上潮湿发黑 + 贴水青苔
         float rootNoise = cineFbm(wallCoord * vec2(2.6, 2.8) + wallSeed);
         float heightDamp = 1.0 - smoothstep(0.15, 1.15, vCineWorldPos.y);
         float rootDamp = clamp(max(maskRGB.r, heightDamp * 0.85) * (0.68 + rootNoise * 0.62), 0.0, 1.0);
         float rootMoss = smoothstep(0.50, 0.84, rootDamp * (0.55 + rootNoise * 0.78));

         // 尺度 3：灰泥剥落露深灰青砖底色 + 尖锐微裂纹网络
         float peelField = cineFbm(wallCoord * 2.3 + vec2(wallSeed, -wallSeed * 0.6));
         float peelEdge = cineFbm(wallCoord * 7.8 + wallSeed * 1.7);
         float peelMask = smoothstep(0.58, 0.78, peelField * 0.68 + peelEdge * 0.32);
         float crackRaw = abs(cineFbm(wallCoord * 5.6 + vec2(3.1, 7.4)) * 2.0 - 1.0);
         float crackLine = 1.0 - smoothstep(0.0, 0.075, crackRaw);

         // 尺度 4：近景高频细沙砾微斑
         float microGrain = cineNoise(wallCoord * 36.0 + wallSeed);

         // 叠加四尺度做旧到粉墙基础色（严格压在青灰烟雨色域内）
         vec3 dampCol = vec3(0.20, 0.28, 0.30);
         vec3 mossCol = vec3(0.12, 0.24, 0.20);
         vec3 streakCol = vec3(0.30, 0.39, 0.41);
         vec3 brickUnderCol = vec3(0.26, 0.33, 0.35);

         diffuseColor.rgb *= mix(0.86, 1.08, macroFbm);
         diffuseColor.rgb = mix(diffuseColor.rgb, brickUnderCol, peelMask * 0.56);
         diffuseColor.rgb = mix(diffuseColor.rgb, dampCol, rootDamp * (0.52 + uWetness * 0.24));
         diffuseColor.rgb = mix(diffuseColor.rgb, mossCol, rootMoss * 0.74);
         diffuseColor.rgb = mix(diffuseColor.rgb, streakCol, rainStreak * (0.42 + uWetness * 0.22));
         diffuseColor.rgb *= (1.0 - crackLine * 0.28);
         diffuseColor.rgb *= mix(0.95, 1.04, microGrain);
         diffuseColor.rgb *= mix(1.0, 0.85, uWetness);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         // 潮湿墙根、雨渍与剥落处呈现真实粗糙度对比（湿痕低粗糙微反光，干粉墙高粗糙哑光）
         float wetSpot = clamp(rootDamp * 0.8 + rainStreak * 0.55, 0.0, 1.0);
         roughnessFactor = clamp(roughnessFactor * mix(0.98, 0.42, wetSpot * uWetness) + peelMask * 0.12, 0.20, 0.96);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
         // 屏幕空间微分把剥落边缘、裂纹与潮湿起伏转成实时微法线凹凸（零额外贴图开销）
         float wallHeightSig = -peelMask * 0.45 - crackLine * 0.35 + rootMoss * 0.28 + microGrain * 0.08;
         vec3 dPosX = dFdx(vCineWorldPos);
         vec3 dPosY = dFdy(vCineWorldPos);
         float dHx = dFdx(wallHeightSig);
         float dHy = dFdy(wallHeightSig);
         vec3 bumpPerturb = normalize(normal - (dPosX * dHx + dPosY * dHy) * 1.35);
         normal = normalize(mix(normal, bumpPerturb, 0.55));`,
      );
  };

  return mat;
}

/**
 * 创建受湿度驱动的旧木 PBR 材质（吸水变深、降低粗糙度）。
 */
function createOldWoodMaterial(
  colorHex: string,
  wood: TextureTriplet,
  wetnessUniform: { value: number },
): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(colorHex),
    map: wood.diff,
    normalMap: wood.nor,
    normalScale: new THREE.Vector2(0.9, 0.9),
    roughnessMap: wood.rough,
    roughness: 0.84,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  mat.customProgramCacheKey = () => 'cine-old-wood-v2';

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uWetness = wetnessUniform;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uWetness;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         diffuseColor.rgb *= mix(1.0, 0.68, uWetness);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         roughnessFactor = clamp(roughnessFactor * mix(1.0, 0.58, uWetness), 0.28, 0.92);`,
      );
  };

  return mat;
}

/**
 * 构建 M3 实景外观受「湿度」驱动的 PBR 材质库：
 * - 复用 Poly Haven CC0 1K 灰泥、旧木板、青石贴图（全部登记于 assets/LICENSES.md）
 * - 为 ink / wood / slate 三种 PaletteId 提供微妙克制的粉墙与旧木变体，严格保持白昼青灰烟雨锁定色板
 * - 粉墙通过顶点色 (R=墙根潮湿, G=檐下雨痕, B=随机种子) 驱动四尺度 Triplanar 做旧遮罩
 * - 小青瓦与石驳岸通过世界坐标程序化叠加水线湿痕与青苔变化
 * - 严禁任何发光窗、暖色高光或高饱和塑料色块
 */
export function createCineMaterialLibrary(
  initialWetness = 0.78,
  maxAnisotropy = 4,
): CineMaterialLibrary {
  const loader = new THREE.TextureLoader();
  const wetnessUniform = { value: THREE.MathUtils.clamp(initialWetness, 0, 1) };

  const plaster = loadPbrTriplet(loader, plasterDiffUrl, plasterNorUrl, plasterRoughUrl, 1.0, 1.0, maxAnisotropy);
  const wood = loadPbrTriplet(loader, woodDiffUrl, woodNorUrl, woodRoughUrl, 1.2, 1.2, maxAnisotropy);
  const stoneTex = loadPbrTriplet(loader, stoneDiffUrl, stoneNorUrl, stoneRoughUrl, 1.2, 1.2, maxAnisotropy);

  // 1. 三色板粉墙（共享 CC0 灰泥贴图与四尺度做旧 Shader）
  const wallByPalette: Record<LegacyPaletteId, THREE.MeshStandardMaterial> = {
    ink: createPlasterWallMaterial(CINE_PALETTE_COLORS.ink.wall, plaster, wetnessUniform),
    wood: createPlasterWallMaterial(CINE_PALETTE_COLORS.wood.wall, plaster, wetnessUniform),
    slate: createPlasterWallMaterial(CINE_PALETTE_COLORS.slate.wall, plaster, wetnessUniform),
  };

  // 2. 小青瓦：暗青灰 #2E434A，湿润反光 + 瓦面苔色与瓦片微色差
  const roofTile = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#2E434A'),
    normalMap: stoneTex.nor,
    normalScale: new THREE.Vector2(0.42, 0.42),
    roughnessMap: stoneTex.rough,
    roughness: 0.68,
    metalness: 0.06,
    side: THREE.DoubleSide,
  });

  roofTile.customProgramCacheKey = () => 'cine-roof-tile-v2';

  roofTile.onBeforeCompile = (shader) => {
    shader.uniforms.uWetness = wetnessUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vTileWorldPos;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
         vTileWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uWetness;
         varying vec3 vTileWorldPos;

         float tileHash(vec2 p) {
           p = fract(p * vec2(127.1, 311.7));
           p += dot(p, p + 23.14);
           return fract(p.x * p.y);
         }

         float tileNoise(vec2 p) {
           vec2 i = floor(p);
           vec2 f = fract(p);
           vec2 u = f * f * (3.0 - 2.0 * f);
           return mix(
             mix(tileHash(i), tileHash(i + vec2(1.0, 0.0)), u.x),
             mix(tileHash(i + vec2(0.0, 1.0)), tileHash(i + vec2(1.0, 1.0)), u.x),
             u.y
           );
         }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         float nTile = tileNoise(vTileWorldPos.xz * 4.5);
         float nMoss = tileNoise(vTileWorldPos.xz * 2.1 + vec2(7.3, 4.1));
         // 单片小青瓦之间的明暗色差
         diffuseColor.rgb *= mix(0.82, 1.14, nTile);
         // 瓦缝与阴面苔色微变
         float mossAmt = smoothstep(0.62, 0.90, nMoss) * 0.42;
         diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.14, 0.24, 0.21), mossAmt);
         // 湿度吸水变深
         diffuseColor.rgb *= mix(1.0, 0.76, uWetness);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         // 雨天湿瓦表面低粗糙度微反光（0.24~0.52），呈现阴天湿润质感
         roughnessFactor = clamp(roughnessFactor * mix(0.95, 0.44, uWetness), 0.24, 0.85);`,
      );
  };

  // 3. 三色板旧木（共享 CC0 旧木板贴图与湿度 Shader）
  const woodByPalette: Record<LegacyPaletteId, THREE.MeshStandardMaterial> = {
    ink: createOldWoodMaterial(CINE_PALETTE_COLORS.ink.wood, wood, wetnessUniform),
    wood: createOldWoodMaterial(CINE_PALETTE_COLORS.wood.wood, wood, wetnessUniform),
    slate: createOldWoodMaterial(CINE_PALETTE_COLORS.slate.wood, wood, wetnessUniform),
  };

  // 4. 石驳岸与石台基：CC0 青灰石块 + 水线深色湿痕与青苔
  const stone = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#6A7B7E'),
    map: stoneTex.diff,
    normalMap: stoneTex.nor,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughnessMap: stoneTex.rough,
    roughness: 0.88,
    metalness: 0.03,
    side: THREE.DoubleSide,
  });

  stone.customProgramCacheKey = () => 'cine-stone-v2';

  stone.onBeforeCompile = (shader) => {
    shader.uniforms.uWetness = wetnessUniform;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         varying vec3 vStoneWorldPos;`,
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
         vStoneWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uWetness;
         varying vec3 vStoneWorldPos;

         float stoneHash(vec2 p) {
           p = fract(p * vec2(127.1, 311.7));
           p += dot(p, p + 19.19);
           return fract(p.x * p.y);
         }
         float stoneNoise(vec2 p) {
           vec2 i = floor(p);
           vec2 f = fract(p);
           vec2 u = f * f * (3.0 - 2.0 * f);
           return mix(
             mix(stoneHash(i), stoneHash(i + vec2(1.0, 0.0)), u.x),
             mix(stoneHash(i + vec2(0.0, 1.0)), stoneHash(i + vec2(1.0, 1.0)), u.x),
             u.y
           );
         }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         float waterline = 1.0 - smoothstep(-0.02, 0.34, vStoneWorldPos.y);
         float mossBand = smoothstep(0.06, 0.24, vStoneWorldPos.y) * (1.0 - smoothstep(0.24, 0.44, vStoneWorldPos.y));
         float mn = stoneNoise(vStoneWorldPos.xz * 3.4 + vStoneWorldPos.y * 2.0);
         // 水线深色水渍
         diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.08, 0.14, 0.16), waterline * 0.72);
         // 潮湿带青苔
         diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.14, 0.26, 0.21), mossBand * smoothstep(0.38, 0.78, mn) * 0.65);
         diffuseColor.rgb *= mix(1.0, 0.78, uWetness);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         float wlRough = 1.0 - smoothstep(-0.02, 0.32, vStoneWorldPos.y);
         roughnessFactor = clamp(roughnessFactor * mix(1.0, 0.56, uWetness) * mix(1.0, 0.42, wlRough), 0.18, 0.92);`,
      );
  };

  // 5. 阴天暗窗（无暖光，纯暗青灰玻璃与窗内阴影）
  const windowDark = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#18282D'),
    roughness: 0.22,
    metalness: 0.12,
    side: THREE.DoubleSide,
  });

  // 6. 冬末残荷（R17 封闭小池：暗青褐湿枯荷叶与细梗，无盛开荷花）
  const witheredLotus = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#3B4742'),
    roughness: 0.54,
    metalness: 0.03,
    side: THREE.DoubleSide,
  });

  witheredLotus.customProgramCacheKey = () => 'cine-withered-lotus-v2';

  witheredLotus.onBeforeCompile = (shader) => {
    shader.uniforms.uWetness = wetnessUniform;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uWetness;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         diffuseColor.rgb *= mix(1.0, 0.74, uWetness);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
         roughnessFactor = clamp(roughnessFactor * mix(1.0, 0.52, uWetness), 0.22, 0.88);`,
      );
  };

  const ready = Promise.all([plaster.ready, wood.ready, stoneTex.ready]).then(() => undefined);

  return {
    wall: wallByPalette.ink,
    wallByPalette,
    roofTile,
    oldWood: woodByPalette.ink,
    woodByPalette,
    stone,
    windowDark,
    witheredLotus,
    ready,
    setWetness: (wetness: number) => {
      wetnessUniform.value = THREE.MathUtils.clamp(wetness, 0, 1);
    },
    dispose: () => {
      plaster.diff.dispose();
      plaster.nor.dispose();
      plaster.rough.dispose();
      wood.diff.dispose();
      wood.nor.dispose();
      wood.rough.dispose();
      stoneTex.diff.dispose();
      stoneTex.nor.dispose();
      stoneTex.rough.dispose();
      wallByPalette.ink.dispose();
      wallByPalette.wood.dispose();
      wallByPalette.slate.dispose();
      woodByPalette.ink.dispose();
      woodByPalette.wood.dispose();
      woodByPalette.slate.dispose();
      roofTile.dispose();
      stone.dispose();
      windowDark.dispose();
      witheredLotus.dispose();
    },
  };
}
