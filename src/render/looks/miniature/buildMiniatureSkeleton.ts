import * as THREE from 'three';
import {
  PALETTE_CATALOG,
  normalizePaletteId,
  type IrregularQuadGrid,
  type PaletteId,
  type VoxelData,
} from '../../../game/types';
import { lifePropKey } from '../../../game/placementChain';
import { findQuadAtPoint } from '../../../game/quadGrid';
import { LAYER_HEIGHT, PLINTH_HEIGHT, levelTopY } from '../../../skeleton/constants';
import { hashFloat } from '../../../skeleton/hash';
import { evaluateLifeProps, type LifeProp } from '../../../skeleton/props';
import {
  ROOF_EAVE_CORNER_LIFT,
  ROOF_EAVE_OVERHANG,
  ROOF_FLAT_HEIGHT,
  ROOF_EAVE_SLOPE,
  ROOF_THICKNESS,
  distPointToSegment2D,
  roofHeightAt,
} from '../../../skeleton/roofField';
import type {
  Feature,
  Mass,
  Plinth,
  RoofEdge,
  RoofPatch,
  Skeleton,
  Support,
  Vec3,
  WallSegment,
} from '../../../skeleton/types';

export interface MiniatureLookOptions {
  /**
   * 为实时渲染合并建筑与水面批：将全部不透明建筑归并为 FrontSide + DoubleSide 两批，
   * 岸线留白与深水岸带归并为 1 批，并额外提供单批次倒影 Mesh，确保全帧 Draw Calls <= 12。
   */
  batched?: boolean;
  /** 可选：复用调用方已求值的生活小物列表，避免重复求值 */
  lifeProps?: readonly LifeProp[];
  /** S6：待萌发生活小物表（lifePropKey -> sproutStartTime，落块 +0.50s 后破土长出） */
  propSprouts?: ReadonlyMap<string, number>;
  /** 第二期：可选体素表，用于渲染玩家手绘的造园（竹林/花圃/荷塘）、青石小径与点击换装饰 */
  voxels?: ReadonlyMap<string, VoxelData>;
}

export interface MiniatureLookHandle {
  group: THREE.Group;
  /** 单批次合并倒影网格（合并全部不透明建筑，供 reflectionGroup 以 1 Draw Call 渲染） */
  reflectionMesh: THREE.Mesh | null;
  dispose(): void;
}

/** B6 合并网格逐块动画条目（docs/06 第 3.8 节、docs/05 第 6.1 节） */
export interface CellAnimEntry {
  /** 动画起始时刻（engine.elapsedTime，单位秒） */
  birthTime: number;
  /** 1 = 新块落墨（0.10s 轮廓先显 + 0.18s 颜色染满 + 0.85→1.04→1.0 弹性缩放）；2 = 邻居微弹（0.15s 0.96→1.0） */
  mode: 1 | 2;
  /** 该格底面中心（缩放锚点） */
  anchor: Vec3;
}

/** F1/F2/B6/S1 共享相机距离、墨色、时辰光照与暖灯 uniform（由 engine.ts 每帧更新） */
export const miniatureDetailUniforms = {
  uCameraDist: { value: 18.0 },
  uInkColor: { value: new THREE.Color('#23282B') },
  uTime: { value: 0.0 },
  uTimeOfDay: { value: 0.0 },
  uNightFactor: { value: 0.0 },
  uWindowGlow: { value: 0.0 },
  uLanternGlow: { value: 0.0 },
  uRiverLanternGlow: { value: 0.0 },
  uSunDir: { value: new THREE.Vector3(0.52, 0.78, 0.35).normalize() },
  uSunColor: { value: new THREE.Color('#F3E8D0') },
  uSunIntensity: { value: 0.86 },
  uSkyFillTop: { value: new THREE.Color('#7B9AA2') },
  uSkyFillBottom: { value: new THREE.Color('#435864') },
  uShoreWhite: { value: new THREE.Color('#E6E1D2') },
  uWindStrength: { value: 0.35 },
  uWindDir: { value: new THREE.Vector2(0.86, 0.51) },
  uWetness: { value: 0.35 },
  /** S6 落块反馈链：4 槽邻窗轻亮 uniform（xyz = 邻窗世界坐标，w = 暖亮强度 0..1），0 额外 Draw Call / PointLight */
  uWindowFlash: {
    value: [
      new THREE.Vector4(0, -999, 0, 0),
      new THREE.Vector4(0, -999, 0, 0),
      new THREE.Vector4(0, -999, 0, 0),
      new THREE.Vector4(0, -999, 0, 0),
    ],
  },
};

/**
 * F2/S1 宋代工笔界画矿物颜料着色器：
 * - 逐顶点 aMatInfo.x 编码材质模式（0=木/窗/绿植, 1=瓦面, 2=台基, 3=粉墙, 4=青砖, 5=木楼墙, 6=泥金, 7=岸线留白/深水带），
 *   aMatInfo.y 编码 G-Buffer 类别 ID（供 InkLinePass 跨类别描线），支持全岛建筑合批至极少 Draw Calls；
 * - 晨/午/暮/夜连续时辰驱动主光方向、色温、天光冷暖补光与岸线明暗；
 * - 暮/夜按逐窗哈希阈值（编码在 aEmission 0.15..0.85）逐盏点亮窗灯，以 C1 墨线窗格+暖金晕染呈现，不新增 PointLight；
 * - 檐下灯笼（aEmission ≈ 0.90）与河灯（aEmission ≈ 0.96）合并进既有批次，0 额外 Draw Call。
 */
function createMineralPigmentMaterial(
  doubleSide = false,
  transparent = false,
): THREE.ShaderMaterial {
  const uniforms = THREE.UniformsUtils.merge([
    THREE.UniformsLib.lights,
    {
      uIndigoColor: { value: new THREE.Color('#2F4A62') },
      uInkColor: { value: miniatureDetailUniforms.uInkColor.value },
      uCameraDist: { value: miniatureDetailUniforms.uCameraDist.value },
      uTime: { value: miniatureDetailUniforms.uTime.value },
      uTimeOfDay: { value: miniatureDetailUniforms.uTimeOfDay.value },
      uNightFactor: { value: miniatureDetailUniforms.uNightFactor.value },
      uWindowGlow: { value: miniatureDetailUniforms.uWindowGlow.value },
      uLanternGlow: { value: miniatureDetailUniforms.uLanternGlow.value },
      uRiverLanternGlow: { value: miniatureDetailUniforms.uRiverLanternGlow.value },
      uSunDir: { value: miniatureDetailUniforms.uSunDir.value },
      uSunColor: { value: miniatureDetailUniforms.uSunColor.value },
      uSunIntensity: { value: miniatureDetailUniforms.uSunIntensity.value },
      uSkyFillTop: { value: miniatureDetailUniforms.uSkyFillTop.value },
      uSkyFillBottom: { value: miniatureDetailUniforms.uSkyFillBottom.value },
      uShoreWhite: { value: miniatureDetailUniforms.uShoreWhite.value },
      uWindStrength: { value: miniatureDetailUniforms.uWindStrength.value },
      uWindDir: { value: miniatureDetailUniforms.uWindDir.value },
      uWetness: { value: miniatureDetailUniforms.uWetness.value },
      uWindowFlash: { value: miniatureDetailUniforms.uWindowFlash.value },
      uPlinthHeight: { value: PLINTH_HEIGHT },
      uLayerHeight: { value: LAYER_HEIGHT },
    },
  ]);
  uniforms.uInkColor = miniatureDetailUniforms.uInkColor;
  uniforms.uCameraDist = miniatureDetailUniforms.uCameraDist;
  uniforms.uTime = miniatureDetailUniforms.uTime;
  uniforms.uTimeOfDay = miniatureDetailUniforms.uTimeOfDay;
  uniforms.uNightFactor = miniatureDetailUniforms.uNightFactor;
  uniforms.uWindowGlow = miniatureDetailUniforms.uWindowGlow;
  uniforms.uLanternGlow = miniatureDetailUniforms.uLanternGlow;
  uniforms.uRiverLanternGlow = miniatureDetailUniforms.uRiverLanternGlow;
  uniforms.uSunDir = miniatureDetailUniforms.uSunDir;
  uniforms.uSunColor = miniatureDetailUniforms.uSunColor;
  uniforms.uSunIntensity = miniatureDetailUniforms.uSunIntensity;
  uniforms.uSkyFillTop = miniatureDetailUniforms.uSkyFillTop;
  uniforms.uSkyFillBottom = miniatureDetailUniforms.uSkyFillBottom;
  uniforms.uShoreWhite = miniatureDetailUniforms.uShoreWhite;
  uniforms.uWindStrength = miniatureDetailUniforms.uWindStrength;
  uniforms.uWindDir = miniatureDetailUniforms.uWindDir;
  uniforms.uWetness = miniatureDetailUniforms.uWetness;
  uniforms.uWindowFlash = miniatureDetailUniforms.uWindowFlash;

  return new THREE.ShaderMaterial({
    uniforms,
    side: doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    lights: true,
    transparent,
    depthWrite: !transparent,
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute vec3 aAnchor;
      attribute vec2 aBirth;
      attribute float aEmission;
      attribute vec2 aMatInfo;
      uniform float uTime;
      uniform float uWindStrength;
      uniform vec2 uWindDir;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vVertColor;
      varying float vEmission;
      varying float vMode;
      varying float vInkProgress;
      varying float vAnimMode;
      varying float vSproutAlpha;
      varying vec3 vLocalOffset;
      #include <common>
      #include <shadowmap_pars_vertex>

      float evalPlaceScale(float t) {
        if (t <= 0.0) return 0.85;
        if (t >= 0.28) return 1.0;
        if (t < 0.16) {
          float u = t / 0.16;
          float e = 1.0 - pow(1.0 - u, 2.2);
          return mix(0.85, 1.04, e);
        }
        float u = (t - 0.16) / 0.12;
        float e = u * u * (3.0 - 2.0 * u);
        return mix(1.04, 1.0, e);
      }

      float evalSproutScale(float t) {
        if (t <= 0.0) return 0.001;
        if (t >= 0.34) return 1.0;
        if (t < 0.20) {
          float u = t / 0.20;
          float e = 1.0 - pow(1.0 - u, 2.4);
          return mix(0.001, 1.08, e);
        }
        float u = (t - 0.20) / 0.14;
        float e = u * u * (3.0 - 2.0 * u);
        return mix(1.08, 1.0, e);
      }

      void main() {
        vec3 pos = position;
        vAnimMode = aBirth.y;
        vInkProgress = 1.0;
        vSproutAlpha = 1.0;
        vLocalOffset = position - aAnchor;

        if (aBirth.y > 3.5) {
          // S6 落块 0.50s 后生活小物破土长出（mode=4 刚性小物，mode=5 长出后接续微风摆动）
          float dt = uTime - aBirth.x;
          if (dt < 0.0) {
            pos = aAnchor;
            vSproutAlpha = 0.0;
          } else {
            float s = evalSproutScale(dt);
            vec3 rel = pos - aAnchor;
            pos = aAnchor + rel * s;
            vSproutAlpha = clamp(dt / 0.10, 0.0, 1.0);
            vInkProgress = clamp(dt / 0.22, 0.0, 1.0);
            if (aBirth.y > 4.5 && dt > 0.24) {
              float swayMix = smoothstep(0.24, 0.42, dt);
              float hang = max(0.0, aAnchor.y - pos.y);
              float phase = aAnchor.x * 2.3 + aAnchor.z * 1.7;
              float amp = (0.042 + clamp(uWindStrength, 0.0, 1.4) * 0.085) * (hang / 0.22) * swayMix;
              float wave = sin(uTime * 2.15 + phase + pos.x * 1.9 + pos.z * 1.4)
                + 0.32 * sin(uTime * 3.8 + phase * 1.7 + hang * 9.0);
              float sway = wave * amp;
              pos.x += uWindDir.x * sway;
              pos.z += uWindDir.y * sway;
              pos.y += abs(sway) * 0.14;
            }
          }
        } else if (aBirth.y > 2.5) {
          // S2 晾衣微风轻摆：锚点在竹竿顶挂线，越靠近衣摆越柔和飘动，0 额外 Draw Call
          float hang = max(0.0, aAnchor.y - pos.y);
          float phase = aBirth.x;
          float amp = (0.042 + clamp(uWindStrength, 0.0, 1.4) * 0.085) * (hang / 0.22);
          float wave = sin(uTime * 2.15 + phase + pos.x * 1.9 + pos.z * 1.4)
            + 0.32 * sin(uTime * 3.8 + phase * 1.7 + hang * 9.0);
          float sway = wave * amp;
          pos.x += uWindDir.x * sway;
          pos.z += uWindDir.y * sway;
          pos.y += abs(sway) * 0.14;
        } else if (aBirth.y > 1.5) {
          // B6 邻居变形：0.15s 轻微挤压回弹（1.0 → 0.96 → 1.0）
          float dt = clamp(uTime - aBirth.x, 0.0, 0.15);
          float s = 1.0 - 0.04 * sin((dt / 0.15) * 3.14159265);
          pos = aAnchor + (pos - aAnchor) * s;
        } else if (aBirth.y > 0.5) {
          // B6 新块落墨：0.28s 弹性缩放（0.85 → 1.04 → 1.0），竖直滞后 0.03s
          float dt = max(0.0, uTime - aBirth.x);
          float sH = evalPlaceScale(dt);
          float sV = evalPlaceScale(dt - 0.03);
          vec3 rel = pos - aAnchor;
          pos = aAnchor + vec3(rel.x * sH, rel.y * sV, rel.z * sH);
          // 前 0.10s 线条先显（面内极淡绢白），随后 0.18s 由外向内染满本色
          vInkProgress = clamp((dt - 0.08) / 0.18, 0.0, 1.0);
        }

        vec4 wp = modelMatrix * vec4(pos, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
        vec4 shadowWorldPos = wp + vec4(vWorldNormal * directionalLightShadows[0].shadowNormalBias, 0.0);
        vDirectionalShadowCoord[0] = directionalShadowMatrix[0] * shadowWorldPos;
#endif
        vVertColor = aColor;
        vEmission = aEmission;
        vMode = aMatInfo.x;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uIndigoColor;
      uniform vec3 uInkColor;
      uniform float uCameraDist;
      uniform float uTimeOfDay;
      uniform float uNightFactor;
      uniform float uWindowGlow;
      uniform float uLanternGlow;
      uniform float uRiverLanternGlow;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;
      uniform float uSunIntensity;
      uniform vec3 uSkyFillTop;
      uniform vec3 uSkyFillBottom;
      uniform vec3 uShoreWhite;
      uniform float uWetness;
      uniform vec4 uWindowFlash[4];
      uniform float uPlinthHeight;
      uniform float uLayerHeight;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vVertColor;
      varying float vEmission;
      varying float vMode;
      varying float vInkProgress;
      varying float vAnimMode;
      varying float vSproutAlpha;
      varying vec3 vLocalOffset;
      #include <common>
      #include <shadowmap_pars_fragment>

      float hash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      // S4 平滑二维水晕噪点（用于青石板浅积水与润湿色差，无锯齿、无写实高光）
      float wetWashNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash31(vec3(i, 7.1));
        float b = hash31(vec3(i + vec2(1.0, 0.0), 7.1));
        float c = hash31(vec3(i + vec2(0.0, 1.0), 7.1));
        float d = hash31(vec3(i + vec2(1.0, 1.0), 7.1));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      vec3 linToSrgb(vec3 c) {
        return pow(max(c, 0.0), vec3(1.0 / 2.2));
      }

      void main() {
        if (vSproutAlpha < 0.02) discard;
        vec3 baseCol = vVertColor;
        // S1 / C1 界画暖金灯火：窗灯按逐窗哈希阈值在暮色渐亮；檐灯与河灯仅暮/夜点亮
        if (vEmission > 0.05) {
          if (vEmission > 0.93) {
            // 河灯：仅暮色后期与夜晚浮现，晨/午完全剔除
            if (uRiverLanternGlow < 0.02) discard;
            float glow = smoothstep(0.02, 0.85, uRiverLanternGlow);
            vec3 paper = mix(vec3(0.90, 0.58, 0.24), vec3(1.00, 0.88, 0.54), glow);
            vec3 Nl = normalize(vWorldNormal);
            vec3 Vl = normalize(cameraPosition - vWorldPos);
            float edge = 1.0 - abs(dot(Nl, Vl));
            paper = mix(paper, vec3(0.74, 0.38, 0.14), smoothstep(0.42, 0.90, edge) * 0.42);
            gl_FragColor = vec4(paper, 1.0);
            return;
          }
          if (vEmission > 0.86) {
            // 檐下灯笼：白昼为宋画素雅朱红灯衣（不受 opening 靛青叠色影响），暮/夜渐染暖金烛光
            vec3 Nl = normalize(vWorldNormal);
            if (!gl_FrontFacing) Nl = -Nl;
            vec3 Vl = normalize(cameraPosition - vWorldPos);
            float ndlL = max(dot(Nl, normalize(uSunDir)), 0.0);
            float core = clamp(abs(dot(Nl, Vl)), 0.0, 1.0);
            vec3 vermilionSilk = vec3(0.76, 0.25, 0.18) * (0.64 + 0.36 * ndlL) * mix(1.0, 0.45, uNightFactor);
            float lg = smoothstep(0.02, 0.88, uLanternGlow);
            vec3 warmBody = mix(vec3(0.90, 0.36, 0.16), vec3(1.00, 0.85, 0.48), 0.42 + core * 0.58);
            gl_FragColor = vec4(mix(vermilionSilk, warmBody, lg), 1.0);
            return;
          } else {
            // 窗/门/铺面内景窗纸：
            // vEmission ∈ [0.45, 0.83] 为暮/夜常亮窗；vEmission ≈ 0.20 为常暗窗（仅 S6 邻窗迎新亮一下）
            float winOn = 0.0;
            if (vEmission > 0.35) {
              winOn = smoothstep(vEmission - 0.05, vEmission + 0.07, uTimeOfDay) * smoothstep(0.01, 0.25, uWindowGlow);
            }
            float winFlash = 0.0;
            for (int i = 0; i < 4; i++) {
              vec4 wf = uWindowFlash[i];
              if (wf.w > 0.005) {
                float d = length(vWorldPos - wf.xyz);
                float mask = 1.0 - smoothstep(0.55, 1.35, d);
                winFlash = max(winFlash, wf.w * mask);
              }
            }
            float effectiveOn = max(winOn, winFlash * 0.94);
            if (effectiveOn < 0.01) discard;
            float paneGrad = fract(max(vWorldPos.y - uPlinthHeight, 0.0) / max(uLayerHeight, 0.1));
            vec3 goldCore = vec3(1.00, 0.87, 0.52);
            vec3 amberWarm = vec3(0.92, 0.62, 0.26);
            vec3 paneCol = mix(amberWarm, goldCore, smoothstep(0.14, 0.72, paneGrad));
            paneCol = mix(paneCol, vec3(1.00, 0.95, 0.72), winFlash * 0.38);
            float paperNoise = (hash31(floor(vWorldPos * 38.0)) - 0.5) * 0.05;
            paneCol *= (1.0 + paperNoise);
            vec3 darkGlass = vec3(0.10, 0.16, 0.21);
            gl_FragColor = vec4(mix(darkGlass, paneCol, effectiveOn), 1.0);
            return;
          }
        }

        // 岸线留白与深水岸带：随时辰明暗收放，夜晚转为淡青月色细线
        if (vMode > 6.5) {
          float isWhite = step(0.7, baseCol.r);
          vec3 shoreTint = linToSrgb(uShoreWhite);
          vec3 shoreCol = mix(baseCol * mix(1.0, 0.46, uNightFactor), shoreTint, isWhite);
          float alpha = isWhite > 0.5 ? mix(0.92, 0.62, uNightFactor) : mix(0.42, 0.50, uNightFactor);
          gl_FragColor = vec4(shoreCol, alpha);
          return;
        }

        vec3 N = normalize(vWorldNormal);
        if (!gl_FrontFacing) N = -N;
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);

        // Unified time-of-day directional light against cool/warm sky fill (perceptual sRGB space matching S0 baseline)
        float ndl = max(dot(N, L), 0.0);
#if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
        float shadowVisibility = getShadow(
          directionalShadowMap[0],
          directionalLightShadows[0].shadowMapSize,
          directionalLightShadows[0].shadowIntensity,
          directionalLightShadows[0].shadowBias,
          directionalLightShadows[0].shadowRadius,
          vDirectionalShadowCoord[0]
        );
#else
        float shadowVisibility = 1.0;
#endif
        vec3 skyTop = linToSrgb(uSkyFillTop);
        vec3 skyBot = linToSrgb(uSkyFillBottom);
        vec3 sunTint = linToSrgb(uSunColor);
        float hemi = smoothstep(-0.72, 0.82, N.y);
        vec3 skyFill = mix(skyBot, skyTop, hemi) * mix(0.68, 0.82, uNightFactor);
        vec3 groundBounce = vec3(0.16, 0.13, 0.10) * (1.0 - hemi) * 0.36 * mix(1.0, 0.28, uNightFactor);
        vec3 sunDirect = sunTint * ndl * (0.98 * uSunIntensity) * shadowVisibility;
        vec3 col = baseCol * (skyFill + groundBounce + sunDirect);
        // 夜景微抬黛瓦/灰墙暗部层次，保证月夜建筑形体可读不死黑
        if (uNightFactor > 0.05) {
          vec3 moonLift = vec3(0.055, 0.085, 0.115) * uNightFactor * (0.45 + 0.55 * hemi);
          col += moonLift * (vMode < 1.5 ? 1.15 : 0.72);
        }
        float lit = smoothstep(0.12, 0.72, ndl);
        vec3 halfVector = normalize(L + V);
        float roofSpecular = pow(max(dot(N, halfVector), 0.0), 30.0);
        // S4 / C1 约束：雨后发湿严禁写实塑料高光，湿润时进一步收敛高光而以矿物墨色晕染表达
        float drySpecGate = 1.0 - clamp(uWetness, 0.0, 1.0) * 0.88;
        col += sunTint * roofSpecular * shadowVisibility * uSunIntensity * drySpecGate * (vMode > 0.5 && vMode < 1.5 ? 0.13 : 0.025);

        // 2) 工笔晕染（06 第 3.3 / 3.6 节 + S4 雨后青石板 C1 发湿晕染）
        float wet = clamp(uWetness, 0.0, 1.0);
        if (vMode > 0.5 && vMode < 1.5) {
          // 屋面：屋脊处最深，向檐口渐浅 22%；雨润时黛瓦/青瓦吸水略显深沉润泽
          float localRoofY = fract((max(vWorldPos.y - uPlinthHeight, 0.0)) / uLayerHeight);
          float eaveLighten = smoothstep(0.55, 0.02, localRoofY) * 0.20;
          col = mix(col, col * 1.24 + vec3(0.03), eaveLighten);
          // 手作瓦色：逐垄逐片 ±7% 明度与微冷暖差，打破整片平涂的塑料感（Tiny Glade 式不规则）
          {
            vec2 sh = N.xz;
            float sl = length(sh);
            vec2 sd = sl > 0.05 ? sh / sl : vec2(0.0, 1.0);
            vec2 td = vec2(-sd.y, sd.x);
            float tileCol = floor(dot(vWorldPos.xz, td) / 0.17);
            float tileRow = floor(dot(vWorldPos.xz, sd) / 0.24);
            float tv = hash31(vec3(tileCol, tileRow, 3.7)) - 0.5;
            float patchy = wetWashNoise(vWorldPos.xz * 1.6 + vec2(11.0, 4.0)) - 0.5;
            col *= 1.0 + tv * 0.14 + patchy * 0.10;
            col = mix(col, col * vec3(1.04, 1.0, 0.92), max(tv, 0.0) * 0.5);
            // 檐口青苔：近檐口低处偶见苔痕（雨润时更显）
            float mossEdge = smoothstep(0.30, 0.05, localRoofY) * smoothstep(0.58, 0.80, patchy + 0.5 + tv * 0.3);
            col = mix(col, col * vec3(0.86, 1.02, 0.80), mossEdge * (0.35 + wet * 0.25));
          }
          if (wet > 0.01) {
            col = mix(col, col * vec3(0.84, 0.88, 0.92), wet * 0.52);
          }
        } else if (vMode > 1.5 && vMode < 2.5) {
          // 台基侧面：水线处花青加深 18%（雨天潮痕略上延）
          float isTop = smoothstep(0.6, 0.85, N.y);
          float isSide = 1.0 - isTop;
          float wetBand = (1.0 - smoothstep(0.0, 0.16 + wet * 0.06, vWorldPos.y)) * isSide;
          col = mix(col, uIndigoColor, wetBand * (0.20 + wet * 0.14));
          // 驳岸青苔：水线以上有机斑块状苔痕，向上渐稀（石缝里长出的绿意）
          {
            vec2 sidePos = abs(N.x) > abs(N.z) ? vWorldPos.zy : vWorldPos.xy;
            float mossN = wetWashNoise(sidePos * vec2(3.2, 5.5) + vec2(1.3, 7.7)) * 0.7
              + wetWashNoise(sidePos * vec2(9.0, 12.0)) * 0.3;
            float mossBand = smoothstep(0.42, 0.12, vWorldPos.y) * smoothstep(0.0, 0.05, vWorldPos.y);
            float moss = smoothstep(0.42, 0.66, mossN) * mossBand * isSide;
            col = mix(col, col * vec3(0.62, 0.86, 0.54) + vec3(0.0, 0.025, 0.0), moss * 0.75);
            // 台基顶面贴墙边缘与石缝的极淡青苔（只在侧面上沿一圈）
            float rimMoss = smoothstep(0.62, 0.80, mossN) * isTop * smoothstep(0.5, 0.95, wetWashNoise(vWorldPos.xz * 4.0));
            col = mix(col, col * vec3(0.80, 0.95, 0.74), rimMoss * 0.35);
          }

          // S4 / C1 雨后青石板发湿：逐块石板深浅吸墨 + 有机浅积水天光/暮灯淡染（绝无镜面高光）
          if (wet > 0.01 && isTop > 0.05) {
            float rowIdx = floor(vWorldPos.z / 0.36);
            float colIdx = floor((vWorldPos.x + mod(rowIdx, 2.0) * 0.18) / 0.36);
            float slabVar = hash31(vec3(colIdx, rowIdx, 19.3));
            float washA = wetWashNoise(vWorldPos.xz * 1.35 + vec2(3.1, -1.7));
            float washB = wetWashNoise(vWorldPos.xz * 2.9 - vec2(2.4, 5.2));
            float dampPatch = clamp(washA * 0.65 + washB * 0.35 + (slabVar - 0.5) * 0.28, 0.0, 1.0);
            float wetSlate = wet * isTop;
            // 1) 青石吸水沉色：向花青石黛深沉 22%..34%，形成一块一块干湿不均的手绘石板层次
            vec3 dampTone = col * mix(vec3(0.78, 0.83, 0.88), vec3(0.60, 0.68, 0.76), dampPatch);
            col = mix(col, dampTone, wetSlate * 0.78);
            // 2) 浅积水淡染：低洼处浮出柔和天青绢色水渍（暮夜微映克制暖金晕染，C1 画法）
            float puddle = smoothstep(0.54, 0.82, washA * 0.72 + washB * 0.28) * smoothstep(0.18, 0.85, wetSlate);
            vec3 daySkyWash = mix(skyTop, linToSrgb(uShoreWhite), 0.30) * 0.88;
            vec3 warmDampWash = vec3(0.78, 0.60, 0.36);
            vec3 puddleTint = mix(daySkyWash, warmDampWash, uLanternGlow * 0.34);
            col = mix(col, puddleTint, puddle * 0.38);
          }
        } else if (vMode > 2.5 && vMode < 5.5) {
          // 墙面：墙顶檐下 0.15 花青色带（14%），中段本色，墙根再略深（雨后墙根微潮）
          float relY = max(vWorldPos.y - uPlinthHeight, 0.0);
          float fY = fract(relY / uLayerHeight);
          float underEaveBand = smoothstep(0.80, 0.98, fY);
          float wallBaseBand = 1.0 - smoothstep(0.0, 0.14 + wet * 0.08, fY);
          col = mix(col, uIndigoColor, underEaveBand * 0.14);
          col = mix(col, uIndigoColor, wallBaseBand * (0.08 + wet * 0.10));

          // 江南白墙岁月痕：檐下雨水冲刷出的竖向淡墨水渍 + 地面层返潮青苔 + 墙根接触暗部
          vec2 wpos = abs(N.x) > abs(N.z) ? vWorldPos.zy : vWorldPos.xy;
          float streakCol = wetWashNoise(vec2(wpos.x * 7.5, 3.3));
          float streakLen = wetWashNoise(vec2(wpos.x * 2.2 + 5.0, wpos.y * 0.9));
          float streak = smoothstep(0.48, 0.80, streakCol) * smoothstep(0.25, 0.95, fY) * smoothstep(0.25, 0.70, streakLen);
          float streakAmt = (vMode < 3.5 ? 0.30 : 0.20) + wet * 0.14;
          col = mix(col, col * vec3(0.74, 0.75, 0.70), streak * streakAmt);
          // 地面层（首层）返潮：有机起伏的上缘 + 淡青苔
          float groundRel = vWorldPos.y - uPlinthHeight;
          float dampEdge = 0.10 + wetWashNoise(vec2(wpos.x * 3.1, 1.7)) * 0.16 + wet * 0.06;
          float rising = (1.0 - smoothstep(dampEdge - 0.05, dampEdge + 0.03, groundRel)) * step(-0.02, groundRel);
          float mossy = smoothstep(0.45, 0.75, wetWashNoise(wpos * vec2(6.0, 9.0) + 2.0));
          col = mix(col, col * mix(vec3(0.80, 0.80, 0.75), vec3(0.66, 0.82, 0.58), mossy), rising * 0.70);
          // 墙根接触暗部（伪 AO）：建筑「扎」进台基，而非摆在上面
          float contact = 1.0 - smoothstep(0.0, 0.16, groundRel);
          col *= 1.0 - contact * 0.30 * step(-0.02, groundRel);
        } else if (vMode > 5.5 && vMode < 6.5) {
          // 泥金（gold）：唯一带极轻视角流光（06 第 3.3 / 3.7 节）
          float rim = pow(1.0 - max(0.0, abs(dot(N, V))), 2.2);
          col = mix(col, vec3(0.95, 0.84, 0.52), rim * 0.35 + lit * 0.15);
        }

        // Fine hand-laid brickwork stays subtle on lime plaster and stronger on exposed masonry.
        if (vMode > 2.5 && vMode < 4.5) {
          vec2 wallPos = abs(N.x) > abs(N.z) ? vWorldPos.zy : vWorldPos.xy;
          float row = floor(wallPos.y / 0.12);
          float bx = (wallPos.x + mod(row, 2.0) * 0.12) / 0.24;
          float by = wallPos.y / 0.12;
          float seamWidthX = max(fwidth(bx), 0.001) * 0.9;
          float seamWidthY = max(fwidth(by), 0.001) * 0.9;
          float verticalJoint =
            1.0 - smoothstep(0.0, seamWidthX, abs(fract(bx + 0.5) - 0.5));
          float horizontalJoint =
            1.0 - smoothstep(0.0, seamWidthY, abs(fract(by + 0.5) - 0.5));
          float joint = max(verticalJoint, horizontalJoint);
          float brickTone = hash31(vec3(floor(wallPos.x / 0.24), row, vMode)) - 0.5;
          float masonryAmount = vMode > 3.5 ? 0.20 : 0.09;
          float brickRelief = (0.5 - fract(by)) * 0.10 + (0.5 - fract(bx)) * 0.025;
          col *= 1.0 + brickTone * masonryAmount + brickRelief;
          col = mix(col, col * vec3(0.68, 0.75, 0.82), joint * (vMode > 3.5 ? 0.26 : 0.16));
        }

        // 3) 矿物颜料颗粒（贴在物体世界坐标表面，±3% 微明度噪点）
        float grain = (hash31(floor(vWorldPos * 42.0)) - 0.5) * 0.06;
        col *= (1.0 + grain);

        // 4) 第三级细节线（fwidth 抗锯齿，宽 ~0.8px，不透明度 45%，拉远 14..23 最先淡出）
        float detailFade = 1.0 - smoothstep(14.0, 23.0, uCameraDist);
        if (detailFade > 0.005) {
          float detailMask = 0.0;
          if (vMode > 0.5 && vMode < 1.5) {
            // Clay tile ribs with staggered cross-courses.
            float upMask = smoothstep(0.25, 0.55, abs(N.y));
            vec2 slopeHoriz = N.xz;
            float sLen = length(slopeHoriz);
            vec2 tileDir = sLen > 0.05 ? vec2(-slopeHoriz.y, slopeHoriz.x) / sLen : vec2(1.0, 0.0);
            float coordA = dot(vWorldPos.xz, tileDir) / 0.085;
            float lineA = 1.0 - smoothstep(0.0, max(fwidth(coordA), 0.001) * 0.9, abs(fract(coordA - 0.5) - 0.5));
            vec2 slopeDir = sLen > 0.05 ? slopeHoriz / sLen : vec2(0.0, 1.0);
            float course = dot(vWorldPos.xz, slopeDir) / 0.24;
            float courseLine = 1.0 - smoothstep(
              0.0,
              max(fwidth(course), 0.001) * 0.85,
              abs(fract(course + 0.5) - 0.5)
            );
            float tileEnd = dot(vWorldPos.xz, tileDir) / 0.34 + mod(floor(course), 2.0) * 0.5;
            float endLine = 1.0 - smoothstep(
              0.0,
              max(fwidth(tileEnd), 0.001) * 0.85,
              abs(fract(tileEnd + 0.5) - 0.5)
            );
            detailMask = max(lineA * 0.62, max(courseLine * 0.72, endLine * 0.38)) * upMask;
          } else if (vMode > 1.5 && vMode < 2.5) {
            // 台基顶面错缝石板 + 侧面横向条石线（雨润时石缝润墨加深）
            float isTop = smoothstep(0.6, 0.85, N.y);
            float rowIdx = floor(vWorldPos.z / 0.36);
            float px = (vWorldPos.x + mod(rowIdx, 2.0) * 0.18) / 0.36;
            float pz = vWorldPos.z / 0.36;
            float seamGain = 0.85 + wet * 0.32;
            float lx = 1.0 - smoothstep(0.0, max(fwidth(px), 0.001) * seamGain, abs(fract(px - 0.5) - 0.5));
            float lz = 1.0 - smoothstep(0.0, max(fwidth(pz), 0.001) * seamGain, abs(fract(pz - 0.5) - 0.5));
            float sy = vWorldPos.y / 0.14;
            float sideLine = (1.0 - smoothstep(0.0, max(fwidth(sy), 0.001) * 0.85, abs(fract(sy - 0.5) - 0.5))) * (1.0 - isTop) * 0.7;
            detailMask = max(max(lx, lz) * isTop * (1.0 + wet * 0.28), sideLine);
          } else if (vMode > 2.5 && vMode < 3.5) {
            // 粉墙（fen）：平涂不画砖缝，只在墙根加两三道短促横向淡墨线
            float relY = max(vWorldPos.y - uPlinthHeight, 0.0);
            float fY = fract(relY / uLayerHeight);
            float baseZone = 1.0 - smoothstep(0.02, 0.13, fY);
            float ly = relY / 0.045;
            float hl = 1.0 - smoothstep(0.0, max(fwidth(ly), 0.001) * 0.9, abs(fract(ly - 0.5) - 0.5));
            detailMask = hl * baseZone * 0.55;
          } else if (vMode > 3.5 && vMode < 4.5) {
            detailMask = 0.0;
          } else if (vMode > 4.5 && vMode < 5.5) {
            // 木楼墙（mu）：竖向板缝线，间距 0.12
            float wx = (vWorldPos.x + vWorldPos.z) / 0.12;
            float lx = 1.0 - smoothstep(0.0, max(fwidth(wx), 0.001) * 0.85, abs(fract(wx - 0.5) - 0.5));
            detailMask = lx * 0.7;
          }
          col = mix(col, uInkColor, clamp(detailMask * 0.42 * detailFade, 0.0, 0.42));
        }

        // Keep the ink wash tied to the surface color so merged geometry never flashes white.
        if (vAnimMode > 0.5 && vAnimMode < 1.5 && vInkProgress < 0.999) {
          float edgeDist = clamp(length(vLocalOffset.xz) * 1.15 + abs(vLocalOffset.y - 0.5) * 0.45, 0.0, 1.0);
          float washMask = smoothstep(0.0, 0.35, vInkProgress * 1.25 - (1.0 - edgeDist) * 0.45);
          vec3 washTint = col * vec3(0.94, 0.95, 0.96);
          col = mix(washTint, col, washMask);
        }

        // 夜景极轻月色描金轮廓（仅深暮与夜在屋面/高墙掠射角呈现，克制不炫目）
        if (uNightFactor > 0.35 && vMode > 0.5 && vMode < 5.5) {
          float nightRim = pow(1.0 - max(0.0, abs(dot(N, V))), 3.2);
          float nightAmt = smoothstep(0.35, 1.0, uNightFactor);
          col += vec3(0.56, 0.58, 0.46) * nightRim * nightAmt * (vMode < 1.5 ? 0.16 : 0.09);
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/**
 * 零临时对象分配的 TypedArray 几何合并桶：
 * 直接将标量顶点、法线与索引写入可扩容 Float32Array / Uint32Array，
 * 避免大量小对象 GC 与中间数组拷贝，确保 400 体素岛素模重建 < 5 ms。
 */
const _scratchColor = new THREE.Color();

class GeometryBucket {
  private posBuf: Float32Array;
  private normBuf: Float32Array;
  private colorBuf: Float32Array;
  private emissionBuf: Float32Array;
  private anchorBuf: Float32Array;
  private birthBuf: Float32Array;
  private matInfoBuf: Float32Array;
  private idxBuf: Uint32Array;
  private vertexCount = 0;
  private indexCount = 0;
  private curR = 1;
  private curG = 1;
  private curB = 1;
  private curEmission = 0;
  private curMode = 0;
  private curCategoryId = 1;
  private curAx = 0;
  private curAy = 0;
  private curAz = 0;
  private curBirthTime = 0;
  private curAnimMode = 0;

  constructor(initialVerts = 2048, initialIndices = 3072) {
    this.posBuf = new Float32Array(initialVerts * 3);
    this.normBuf = new Float32Array(initialVerts * 3);
    this.colorBuf = new Float32Array(initialVerts * 3);
    this.emissionBuf = new Float32Array(initialVerts);
    this.anchorBuf = new Float32Array(initialVerts * 3);
    this.birthBuf = new Float32Array(initialVerts * 2);
    this.matInfoBuf = new Float32Array(initialVerts * 2);
    this.idxBuf = new Uint32Array(initialIndices);
  }

  setMaterialInfo(mode: number, categoryId: number): void {
    this.curMode = mode;
    this.curCategoryId = categoryId;
  }

  /** F3：设置当前写入顶点的颜料 RGB（线性空间），实现 12 套色单批次零开销着色 */
  setHexColor(hex: string): void {
    _scratchColor.set(hex);
    this.curR = _scratchColor.r;
    this.curG = _scratchColor.g;
    this.curB = _scratchColor.b;
  }

  addEmissiveQuad(
    a: Vec3,
    b: Vec3,
    c: Vec3,
    d: Vec3,
    normal: Vec3,
    baseColor: string,
    emissionValue = 0.6,
  ): void {
    const r = this.curR, g = this.curG, blue = this.curB, emission = this.curEmission;
    this.setHexColor(baseColor);
    this.curEmission = emissionValue;
    // 确保绕序严格朝向 normal（防止 FrontSide 外墙背面剔除导致窗光仅现于倒影）
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const abz = b.z - a.z;
    const acx = c.x - a.x;
    const acy = c.y - a.y;
    const acz = c.z - a.z;
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const dot = nx * normal.x + ny * normal.y + nz * normal.z;
    if (dot >= 0) {
      this.addQuad(a, b, c, d, normal);
    } else {
      this.addQuad(a, d, c, b, normal);
    }
    this.curR = r;
    this.curG = g;
    this.curB = blue;
    this.curEmission = emission;
  }

  addEmissiveBox(
    center: Vec3,
    right: Vec3,
    up: Vec3,
    forward: Vec3,
    halfW: number,
    halfH: number,
    halfD: number,
    baseColor: string,
    emissionValue = 0.96,
  ): void {
    const r = this.curR, g = this.curG, blue = this.curB, emission = this.curEmission;
    this.setHexColor(baseColor);
    this.curEmission = emissionValue;
    this.addOrientedBox(center, right, up, forward, halfW, halfH, halfD);
    this.curR = r;
    this.curG = g;
    this.curB = blue;
    this.curEmission = emission;
  }

  /** B6：设置当前写入顶点的逐块动画锚点与出生时间（0 = 无动画，1 = 新块落墨，2 = 邻居微弹） */
  setCellAnim(entry: CellAnimEntry | undefined): void {
    if (!entry) {
      this.curAx = 0;
      this.curAy = 0;
      this.curAz = 0;
      this.curBirthTime = 0;
      this.curAnimMode = 0;
      return;
    }
    this.curAx = entry.anchor.x;
    this.curAy = entry.anchor.y;
    this.curAz = entry.anchor.z;
    this.curBirthTime = entry.birthTime;
    this.curAnimMode = entry.mode;
  }

  /** S2：设置当前写入顶点的微风摆动挂点（mode = 3，aAnchor 为竿顶，aBirth.x 为相位） */
  setWindSway(anchor: Vec3, phase: number): void {
    this.curAx = anchor.x;
    this.curAy = anchor.y;
    this.curAz = anchor.z;
    this.curBirthTime = phase;
    this.curAnimMode = 3;
  }

  /** S6：设置当前写入顶点的 0.50s 延迟萌发挂点（mode = 4 刚性长出，mode = 5 长出后接续微风摆动） */
  setPropSprout(anchor: Vec3, sproutStartTime: number, swayAfter = false): void {
    this.curAx = anchor.x;
    this.curAy = anchor.y;
    this.curAz = anchor.z;
    this.curBirthTime = sproutStartTime;
    this.curAnimMode = swayAfter ? 5 : 4;
  }

  private writeAnimForRange(startVert: number, count: number): void {
    if (this.curAnimMode === 0) return;
    const anc = this.anchorBuf;
    const bir = this.birthBuf;
    const ax = this.curAx, ay = this.curAy, az = this.curAz;
    const bt = this.curBirthTime, am = this.curAnimMode;
    for (let i = 0; i < count; i++) {
      const v = startVert + i;
      const o3 = v * 3;
      anc[o3] = ax; anc[o3 + 1] = ay; anc[o3 + 2] = az;
      const o2 = v * 2;
      bir[o2] = bt; bir[o2 + 1] = am;
    }
  }

  private writeEmissionForRange(startVert: number, count: number): void {
    this.emissionBuf.fill(this.curEmission, startVert, startVert + count);
    const matInfo = this.matInfoBuf;
    const mode = this.curMode;
    const cat = this.curCategoryId;
    for (let i = 0; i < count; i++) {
      const o2 = (startVert + i) * 2;
      matInfo[o2] = mode;
      matInfo[o2 + 1] = cat;
    }
  }

  /** 将另一个桶的顶点与索引合并到当前桶，可选叠乘固定底色（零额外对象分配） */
  appendFrom(src: GeometryBucket, tintHex?: number): void {
    if (src.indexCount === 0) return;
    this.ensureVerts(src.vertexCount);
    this.ensureIndices(src.indexCount);
    const vBase = this.vertexCount;
    const vCount = src.vertexCount;
    this.posBuf.set(src.posBuf.subarray(0, vCount * 3), vBase * 3);
    this.normBuf.set(src.normBuf.subarray(0, vCount * 3), vBase * 3);
    this.emissionBuf.set(src.emissionBuf.subarray(0, vCount), vBase);
    this.anchorBuf.set(src.anchorBuf.subarray(0, vCount * 3), vBase * 3);
    this.birthBuf.set(src.birthBuf.subarray(0, vCount * 2), vBase * 2);
    this.matInfoBuf.set(src.matInfoBuf.subarray(0, vCount * 2), vBase * 2);

    if (tintHex !== undefined && tintHex !== 0xffffff) {
      _scratchColor.setHex(tintHex);
      const tr = _scratchColor.r;
      const tg = _scratchColor.g;
      const tb = _scratchColor.b;
      const dstCol = this.colorBuf;
      const srcCol = src.colorBuf;
      let d = vBase * 3;
      const end = vCount * 3;
      for (let s = 0; s < end; s += 3, d += 3) {
        dstCol[d] = srcCol[s] * tr;
        dstCol[d + 1] = srcCol[s + 1] * tg;
        dstCol[d + 2] = srcCol[s + 2] * tb;
      }
    } else {
      this.colorBuf.set(src.colorBuf.subarray(0, vCount * 3), vBase * 3);
    }

    const dstIdx = this.idxBuf;
    const srcIdx = src.idxBuf;
    const iBase = this.indexCount;
    const iCount = src.indexCount;
    for (let i = 0; i < iCount; i++) {
      dstIdx[iBase + i] = srcIdx[i] + vBase;
    }
    this.vertexCount += vCount;
    this.indexCount += iCount;
  }

  private ensureVerts(extra: number): void {
    const needed = this.vertexCount + extra;
    const cap = this.posBuf.length / 3;
    if (needed <= cap) return;
    let nextCap = cap * 2;
    while (nextCap < needed) nextCap *= 2;
    const nextPos = new Float32Array(nextCap * 3);
    nextPos.set(this.posBuf);
    this.posBuf = nextPos;
    const nextNorm = new Float32Array(nextCap * 3);
    nextNorm.set(this.normBuf);
    this.normBuf = nextNorm;
    const nextCol = new Float32Array(nextCap * 3);
    nextCol.set(this.colorBuf);
    this.colorBuf = nextCol;
    const nextEmission = new Float32Array(nextCap);
    nextEmission.set(this.emissionBuf);
    this.emissionBuf = nextEmission;
    const nextAnc = new Float32Array(nextCap * 3);
    nextAnc.set(this.anchorBuf);
    this.anchorBuf = nextAnc;
    const nextBir = new Float32Array(nextCap * 2);
    nextBir.set(this.birthBuf);
    this.birthBuf = nextBir;
    const nextMatInfo = new Float32Array(nextCap * 2);
    nextMatInfo.set(this.matInfoBuf);
    this.matInfoBuf = nextMatInfo;
  }

  private ensureIndices(extra: number): void {
    const needed = this.indexCount + extra;
    if (needed <= this.idxBuf.length) return;
    let nextCap = this.idxBuf.length * 2;
    while (nextCap < needed) nextCap *= 2;
    const nextIdx = new Uint32Array(nextCap);
    nextIdx.set(this.idxBuf);
    this.idxBuf = nextIdx;
  }

  private pushQuadFace(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    cx: number,
    cy: number,
    cz: number,
    dx: number,
    dy: number,
    dz: number,
    nx: number,
    ny: number,
    nz: number,
  ): void {
    this.ensureVerts(4);
    this.ensureIndices(6);
    const base = this.vertexCount;
    const p = this.posBuf;
    const n = this.normBuf;
    const col = this.colorBuf;
    const cr = this.curR, cg = this.curG, cb = this.curB;
    let o = base * 3;
    p[o] = ax; p[o + 1] = ay; p[o + 2] = az;
    n[o] = nx; n[o + 1] = ny; n[o + 2] = nz;
    col[o] = cr; col[o + 1] = cg; col[o + 2] = cb;
    o += 3;
    p[o] = bx; p[o + 1] = by; p[o + 2] = bz;
    n[o] = nx; n[o + 1] = ny; n[o + 2] = nz;
    col[o] = cr; col[o + 1] = cg; col[o + 2] = cb;
    o += 3;
    p[o] = cx; p[o + 1] = cy; p[o + 2] = cz;
    n[o] = nx; n[o + 1] = ny; n[o + 2] = nz;
    col[o] = cr; col[o + 1] = cg; col[o + 2] = cb;
    o += 3;
    p[o] = dx; p[o + 1] = dy; p[o + 2] = dz;
    n[o] = nx; n[o + 1] = ny; n[o + 2] = nz;
    col[o] = cr; col[o + 1] = cg; col[o + 2] = cb;
    this.writeAnimForRange(base, 4);
    this.writeEmissionForRange(base, 4);
    this.vertexCount += 4;

    const idx = this.idxBuf;
    const io = this.indexCount;
    idx[io] = base;
    idx[io + 1] = base + 1;
    idx[io + 2] = base + 2;
    idx[io + 3] = base;
    idx[io + 4] = base + 2;
    idx[io + 5] = base + 3;
    this.indexCount += 6;
  }

  addTri(a: Vec3, b: Vec3, c: Vec3, normalOverride?: Vec3): void {
    let nx: number;
    let ny: number;
    let nz: number;

    if (normalOverride) {
      nx = normalOverride.x;
      ny = normalOverride.y;
      nz = normalOverride.z;
    } else {
      const abx = b.x - a.x;
      const aby = b.y - a.y;
      const abz = b.z - a.z;
      const acx = c.x - a.x;
      const acy = c.y - a.y;
      const acz = c.z - a.z;
      nx = aby * acz - abz * acy;
      ny = abz * acx - abx * acz;
      nz = abx * acy - aby * acx;
      const len = Math.hypot(nx, ny, nz);
      if (len < 1e-8) return;
      nx /= len;
      ny /= len;
      nz /= len;
    }

    this.ensureVerts(3);
    this.ensureIndices(3);
    const base = this.vertexCount;
    const p = this.posBuf;
    const n = this.normBuf;
    const col = this.colorBuf;
    const cr = this.curR, cg = this.curG, cb = this.curB;
    let o = base * 3;
    p[o] = a.x; p[o + 1] = a.y; p[o + 2] = a.z;
    n[o] = nx; n[o + 1] = ny; n[o + 2] = nz;
    col[o] = cr; col[o + 1] = cg; col[o + 2] = cb;
    o += 3;
    p[o] = b.x; p[o + 1] = b.y; p[o + 2] = b.z;
    n[o] = nx; n[o + 1] = ny; n[o + 2] = nz;
    col[o] = cr; col[o + 1] = cg; col[o + 2] = cb;
    o += 3;
    p[o] = c.x; p[o + 1] = c.y; p[o + 2] = c.z;
    n[o] = nx; n[o + 1] = ny; n[o + 2] = nz;
    col[o] = cr; col[o + 1] = cg; col[o + 2] = cb;
    this.writeAnimForRange(base, 3);
    this.writeEmissionForRange(base, 3);
    this.vertexCount += 3;

    const idx = this.idxBuf;
    const io = this.indexCount;
    idx[io] = base;
    idx[io + 1] = base + 1;
    idx[io + 2] = base + 2;
    this.indexCount += 3;
  }

  /**
   * 零分配写入法线朝上 (ny >= 0) 的标量三角形，跳过面积 < 1e-6 的退化面。
   */
  addUpwardTriRaw(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
  ): void {
    const abx = bx - ax;
    const aby = by - ay;
    const abz = bz - az;
    const acx = cx - ax;
    const acy = cy - ay;
    const acz = cz - az;
    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
    if (len < 2e-6) return;

    this.ensureVerts(3);
    this.ensureIndices(3);
    const base = this.vertexCount;
    const p = this.posBuf;
    const n = this.normBuf;
    const col = this.colorBuf;
    const cr = this.curR, cg = this.curG, cb = this.curB;
    const inv = 1 / len;
    let o = base * 3;
    if (ny >= 0) {
      nx *= inv; ny *= inv; nz *= inv;
      p[o] = ax; p[o + 1] = ay; p[o + 2] = az;
      n[o] = nx; n[o + 1] = ny; n[o + 2] = nz;
      col[o] = cr; col[o + 1] = cg; col[o + 2] = cb;
      o += 3;
      p[o] = bx; p[o + 1] = by; p[o + 2] = bz;
      n[o] = nx; n[o + 1] = ny; n[o + 2] = nz;
      col[o] = cr; col[o + 1] = cg; col[o + 2] = cb;
      o += 3;
      p[o] = cx; p[o + 1] = cy; p[o + 2] = cz;
      n[o] = nx; n[o + 1] = ny; n[o + 2] = nz;
      col[o] = cr; col[o + 1] = cg; col[o + 2] = cb;
    } else {
      nx = -nx * inv; ny = -ny * inv; nz = -nz * inv;
      p[o] = ax; p[o + 1] = ay; p[o + 2] = az;
      n[o] = nx; n[o + 1] = ny; n[o + 2] = nz;
      col[o] = cr; col[o + 1] = cg; col[o + 2] = cb;
      o += 3;
      p[o] = cx; p[o + 1] = cy; p[o + 2] = cz;
      n[o] = nx; n[o + 1] = ny; n[o + 2] = nz;
      col[o] = cr; col[o + 1] = cg; col[o + 2] = cb;
      o += 3;
      p[o] = bx; p[o + 1] = by; p[o + 2] = bz;
      n[o] = nx; n[o + 1] = ny; n[o + 2] = nz;
      col[o] = cr; col[o + 1] = cg; col[o + 2] = cb;
    }
    this.writeAnimForRange(base, 3);
    this.writeEmissionForRange(base, 3);
    this.vertexCount += 3;
    const idx = this.idxBuf;
    const io = this.indexCount;
    idx[io] = base;
    idx[io + 1] = base + 1;
    idx[io + 2] = base + 2;
    this.indexCount += 3;
  }

  /** 添加平面四边形 (a, b, c, d)（按 CCW 顺序，正面法线由 (b-a)x(c-a) 决定） */
  addQuad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, normalOverride?: Vec3): void {
    let nx: number;
    let ny: number;
    let nz: number;
    if (normalOverride) {
      nx = normalOverride.x;
      ny = normalOverride.y;
      nz = normalOverride.z;
    } else {
      const abx = b.x - a.x;
      const aby = b.y - a.y;
      const abz = b.z - a.z;
      const acx = c.x - a.x;
      const acy = c.y - a.y;
      const acz = c.z - a.z;
      nx = aby * acz - abz * acy;
      ny = abz * acx - abx * acz;
      nz = abx * acy - aby * acx;
      const len = Math.hypot(nx, ny, nz);
      if (len < 1e-8) return;
      nx /= len;
      ny /= len;
      nz /= len;
    }
    this.pushQuadFace(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, d.x, d.y, d.z, nx, ny, nz);
  }

  /** 添加沿任意局部正交基底 (right, up, forward) 对齐的盒体（纯标量零分配） */
  addOrientedBox(
    center: Vec3,
    right: Vec3,
    up: Vec3,
    forward: Vec3,
    halfW: number,
    halfH: number,
    halfD: number,
  ): void {
    const rx = right.x * halfW;
    const ry = right.y * halfW;
    const rz = right.z * halfW;
    const ux = up.x * halfH;
    const uy = up.y * halfH;
    const uz = up.z * halfH;
    const fx = forward.x * halfD;
    const fy = forward.y * halfD;
    const fz = forward.z * halfD;
    const cx = center.x;
    const cy = center.y;
    const cz = center.z;

    const x000 = cx - rx - ux - fx, y000 = cy - ry - uy - fy, z000 = cz - rz - uz - fz;
    const x100 = cx + rx - ux - fx, y100 = cy + ry - uy - fy, z100 = cz + rz - uz - fz;
    const x110 = cx + rx + ux - fx, y110 = cy + ry + uy - fy, z110 = cz + rz + uz - fz;
    const x010 = cx - rx + ux - fx, y010 = cy - ry + uy - fy, z010 = cz - rz + uz - fz;
    const x001 = cx - rx - ux + fx, y001 = cy - ry - uy + fy, z001 = cz - rz - uz + fz;
    const x101 = cx + rx - ux + fx, y101 = cy + ry - uy + fy, z101 = cz + rz - uz + fz;
    const x111 = cx + rx + ux + fx, y111 = cy + ry + uy + fy, z111 = cz + rz + uz + fz;
    const x011 = cx - rx + ux + fx, y011 = cy - ry + uy + fy, z011 = cz - rz + uz + fz;

    // +forward / -forward
    this.pushQuadFace(x001, y001, z001, x101, y101, z101, x111, y111, z111, x011, y011, z011, forward.x, forward.y, forward.z);
    this.pushQuadFace(x100, y100, z100, x000, y000, z000, x010, y010, z010, x110, y110, z110, -forward.x, -forward.y, -forward.z);
    // +right / -right
    this.pushQuadFace(x101, y101, z101, x100, y100, z100, x110, y110, z110, x111, y111, z111, right.x, right.y, right.z);
    this.pushQuadFace(x000, y000, z000, x001, y001, z001, x011, y011, z011, x010, y010, z010, -right.x, -right.y, -right.z);
    // +up / -up
    this.pushQuadFace(x011, y011, z011, x111, y111, z111, x110, y110, z110, x010, y010, z010, up.x, up.y, up.z);
    this.pushQuadFace(x000, y000, z000, x100, y100, z100, x101, y101, z101, x001, y001, z001, -up.x, -up.y, -up.z);
  }

  /** 添加从 start 到 end 的方形截面梁/柱 */
  addBeam(start: Vec3, end: Vec3, thickness: number): void {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const dz = end.z - start.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-5) return;

    const up: Vec3 = { x: dx / len, y: dy / len, z: dz / len };
    const ref: Vec3 = Math.abs(up.y) > 0.9 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 1, z: 0 };
    let rx = up.y * ref.z - up.z * ref.y;
    let ry = up.z * ref.x - up.x * ref.z;
    let rz = up.x * ref.y - up.y * ref.x;
    const rLen = Math.hypot(rx, ry, rz) || 1;
    rx /= rLen;
    ry /= rLen;
    rz /= rLen;
    const right: Vec3 = { x: rx, y: ry, z: rz };
    const forward: Vec3 = {
      x: right.y * up.z - right.z * up.y,
      y: right.z * up.x - right.x * up.z,
      z: right.x * up.y - right.y * up.x,
    };

    const center: Vec3 = {
      x: (start.x + end.x) * 0.5,
      y: (start.y + end.y) * 0.5,
      z: (start.z + end.z) * 0.5,
    };
    const half = thickness * 0.5;
    this.addOrientedBox(center, right, up, forward, half, len * 0.5, half);
  }

  toBufferGeometry(): THREE.BufferGeometry | null {
    if (this.indexCount === 0) return null;
    const geom = new THREE.BufferGeometry();
    geom.setAttribute(
      'position',
      new THREE.BufferAttribute(this.posBuf.subarray(0, this.vertexCount * 3), 3),
    );
    geom.setAttribute(
      'normal',
      new THREE.BufferAttribute(this.normBuf.subarray(0, this.vertexCount * 3), 3),
    );
    geom.setAttribute(
      'aColor',
      new THREE.BufferAttribute(this.colorBuf.subarray(0, this.vertexCount * 3), 3),
    );
    geom.setAttribute(
      'aEmission',
      new THREE.BufferAttribute(this.emissionBuf.subarray(0, this.vertexCount), 1),
    );
    geom.setAttribute(
      'aAnchor',
      new THREE.BufferAttribute(this.anchorBuf.subarray(0, this.vertexCount * 3), 3),
    );
    geom.setAttribute(
      'aBirth',
      new THREE.BufferAttribute(this.birthBuf.subarray(0, this.vertexCount * 2), 2),
    );
    geom.setAttribute(
      'aMatInfo',
      new THREE.BufferAttribute(this.matInfoBuf.subarray(0, this.vertexCount * 2), 2),
    );
    geom.setIndex(new THREE.BufferAttribute(this.idxBuf.subarray(0, this.indexCount), 1));
    geom.computeBoundingSphere();
    return geom;
  }
}

const UP: Vec3 = { x: 0, y: 1, z: 0 };

function deterministicOpeningHash(wall: WallSegment, salt: number): number {
  let hash = Math.imul(wall.id + 1, 0x45d9f3b);
  hash ^= Math.imul(wall.massId + 17, 0x27d4eb2d);
  hash ^= Math.imul(wall.level + 3, 0x165667b1);
  hash ^= Math.imul(Math.round((wall.a.x + wall.b.z) * 100), 0x85ebca6b);
  hash ^= Math.round(salt * 1000);
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
  hash ^= hash >>> 16;
  return (hash >>> 0) / 0x100000000;
}

/**
 * S1 暮色逐窗点亮确定性阈值：
 * 约 72% 窗口在暮色区间 [0.45, 0.83] 内错峰逐盏亮起，其余 28% 保持暗窗，形成归家灯火层次。
 */
function windowLightThreshold(wall: WallSegment, offset: number): number | null {
  const h = deterministicOpeningHash(wall, offset);
  if (h >= 0.72) return null;
  const normalized = h / 0.72;
  return 0.45 + normalized * 0.38;
}

/** S2 檐角/凹角/门楣灯笼：自挂点 hangPos 向下自然垂悬，白昼朱红素衣，暮/夜渐染暖金 */
function addEaveLantern(
  hangPos: Vec3,
  right: Vec3,
  outward: Vec3,
  woodBucket: GeometryBucket,
  openingBucket: GeometryBucket,
  scale = 1,
): void {
  const s = scale;
  // 细漆木悬杆（上端轻抵檐底 hangPos.y + 0.015，向下垂悬灯身，绝不刺穿檐角）
  woodBucket.setHexColor('#2E2622');
  woodBucket.addOrientedBox(
    { x: hangPos.x, y: hangPos.y - 0.014 * s, z: hangPos.z },
    right,
    UP,
    outward,
    0.007 * s,
    0.03 * s,
    0.007 * s,
  );
  // 上下黑漆灯盖
  woodBucket.addOrientedBox(
    { x: hangPos.x, y: hangPos.y - 0.05 * s, z: hangPos.z },
    right,
    UP,
    outward,
    0.025 * s,
    0.007 * s,
    0.025 * s,
  );
  woodBucket.addOrientedBox(
    { x: hangPos.x, y: hangPos.y - 0.142 * s, z: hangPos.z },
    right,
    UP,
    outward,
    0.022 * s,
    0.007 * s,
    0.022 * s,
  );
  // 灯底细朱红流苏
  woodBucket.setHexColor('#9E3B2B');
  woodBucket.addOrientedBox(
    { x: hangPos.x, y: hangPos.y - 0.168 * s, z: hangPos.z },
    right,
    UP,
    outward,
    0.008 * s,
    0.02 * s,
    0.008 * s,
  );
  // 鼓腹江南灯笼衣（上下微收 + 中腰略宽，aEmission = 0.90 -> 暮/夜暖金点亮）
  const bodyY = hangPos.y - 0.096 * s;
  openingBucket.addEmissiveBox(
    { x: hangPos.x, y: bodyY, z: hangPos.z },
    right,
    UP,
    outward,
    0.032 * s,
    0.04 * s,
    0.032 * s,
    '#C44832',
    0.9,
  );
  openingBucket.addEmissiveBox(
    { x: hangPos.x, y: bodyY, z: hangPos.z },
    right,
    UP,
    outward,
    0.038 * s,
    0.024 * s,
    0.038 * s,
    '#CC5036',
    0.9,
  );
}

function projectPointToSegmentXZ(p: Vec3, a: Vec3, b: Vec3): Vec3 {
  const vx = b.x - a.x;
  const vz = b.z - a.z;
  const lenSq = vx * vx + vz * vz;
  if (lenSq < 1e-8) return { x: a.x, y: a.y, z: a.z };
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.z - a.z) * vz) / lenSq));
  return {
    x: a.x + vx * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + vz * t,
  };
}

/**
 * B2 实心台基几何（docs/05 第 4.3 节）：
 * - 未被房屋占据的台基格：顶面用严格朝 +Y 绕序的实心石板拼合（消除背面剔除造成的空心槽），
 *   外轮廓环加外挑 0.03、厚 0.05 的压顶石；
 * - 被房屋占据的台基格：不铺石板与压顶，沿临水边加墙根勒脚（高 0.09、外凸 0.015）；
 * - 侧面驳岸仅沿外轮廓环（waterEdges）生成，由顶面 0.36 下探至水面以下 -0.30；
 * - 每隔 3 段非河埠头临水侧面切出贯通台基的半圆拱洞；
 * - R2 河埠头石阶宽为边长 60% 居中，由台基顶面逐级下探至水面以下 -0.10。
 */
function addPlinthArchOpening(
  stoneBucket: GeometryBucket,
  openingBucket: GeometryBucket,
  a: Vec3,
  b: Vec3,
  topY: number,
  baseY: number,
  outward: Vec3,
  radius: number,
): void {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len = Math.hypot(dx, dz);
  if (len < 1e-4 || radius <= 0) return;

  const right: Vec3 = { x: dx / len, y: 0, z: dz / len };
  const crossDot = (-dz) * outward.x + dx * outward.z;
  const archBaseY = -0.03;
  const leftT = 0.5 - radius / len;
  const rightT = 0.5 + radius / len;
  const wallPoint = (t: number, y: number, inset = 0): Vec3 => ({
    x: a.x + dx * t - outward.x * inset,
    y,
    z: a.z + dz * t - outward.z * inset,
  });
  const addOutsideQuad = (p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3) => {
    if (crossDot >= 0) {
      stoneBucket.addQuad(p0, p1, p2, p3, outward);
    } else {
      stoneBucket.addQuad(p1, p0, p3, p2, outward);
    }
  };
  const inset = 0.12;
  const leftBottom = wallPoint(leftT, baseY);
  const rightBottom = wallPoint(rightT, baseY);
  const leftSpring = wallPoint(leftT, archBaseY);
  const rightSpring = wallPoint(rightT, archBaseY);
  const leftBottomInner = wallPoint(leftT, baseY, inset);
  const rightBottomInner = wallPoint(rightT, baseY, inset);
  const leftSpringInner = wallPoint(leftT, archBaseY, inset);
  const rightSpringInner = wallPoint(rightT, archBaseY, inset);

  addOutsideQuad(
    wallPoint(0, baseY),
    leftBottom,
    wallPoint(leftT, topY),
    wallPoint(0, topY),
  );
  addOutsideQuad(
    rightBottom,
    wallPoint(1, baseY),
    wallPoint(1, topY),
    wallPoint(rightT, topY),
  );

  openingBucket.addQuad(leftBottom, leftSpring, leftSpringInner, leftBottomInner, right);
  openingBucket.addQuad(
    rightBottom,
    rightSpring,
    rightSpringInner,
    rightBottomInner,
    { x: -right.x, y: 0, z: -right.z },
  );
  openingBucket.addQuad(
    leftBottom,
    rightBottom,
    rightBottomInner,
    leftBottomInner,
    UP,
  );

  const segments = 10;
  for (let i = 0; i < segments; i++) {
    const theta0 = Math.PI - (i / segments) * Math.PI;
    const theta1 = Math.PI - ((i + 1) / segments) * Math.PI;
    const t0 = 0.5 + Math.cos(theta0) * (radius / len);
    const t1 = 0.5 + Math.cos(theta1) * (radius / len);
    const p0 = wallPoint(t0, archBaseY + Math.sin(theta0) * radius);
    const p1 = wallPoint(t1, archBaseY + Math.sin(theta1) * radius);
    addOutsideQuad(p0, p1, wallPoint(t1, topY), wallPoint(t0, topY));

    const p0Inner = wallPoint(t0, p0.y, inset);
    const p1Inner = wallPoint(t1, p1.y, inset);
    const thetaMid = (theta0 + theta1) * 0.5;
    openingBucket.addQuad(
      p0,
      p1,
      p1Inner,
      p0Inner,
      {
        x: -Math.cos(thetaMid) * right.x,
        y: -Math.sin(thetaMid),
        z: -Math.cos(thetaMid) * right.z,
      },
    );
  }
}

function buildPlinthGeometry(
  plinth: Plinth,
  isOccupied: boolean,
  stoneBucket: GeometryBucket,
  openingBucket: GeometryBucket,
  shoreWhiteBucket: GeometryBucket,
  shoreDeepBucket: GeometryBucket,
): void {
  const c = plinth.corners;
  if (c.length < 4) return;
  const baseDepth = -0.3;

  // 1. 仅空台基格生成顶面实心石板（严格保证绕序法线朝 +Y，杜绝 FrontSide 背面剔除空心）
  if (!isOccupied) {
    stoneBucket.addUpwardTriRaw(
      c[0].x, c[0].y, c[0].z,
      c[1].x, c[1].y, c[1].z,
      c[2].x, c[2].y, c[2].z,
    );
    stoneBucket.addUpwardTriRaw(
      c[0].x, c[0].y, c[0].z,
      c[2].x, c[2].y, c[2].z,
      c[3].x, c[3].y, c[3].z,
    );
  }

  // 2. 仅沿外轮廓环（waterEdges）生成侧面驳岸、压顶/勒脚、水线暗拱与 R2 河埠头
  for (const we of plinth.waterEdges) {
    const dx = we.b.x - we.a.x;
    const dz = we.b.z - we.a.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) continue;

    const right: Vec3 = { x: dx / len, y: 0, z: dz / len };
    const outward = we.outward;
    const midX = (we.a.x + we.b.x) * 0.5;
    const midZ = (we.a.z + we.b.z) * 0.5;
    const hasArchOpening =
      !we.hasDock && len >= 0.7 && (plinth.quadId + we.edgeIdx) % 3 === 0;
    const archRadius = hasArchOpening ? Math.min(len * 0.23, 0.22) : 0;

    if (hasArchOpening) {
      addPlinthArchOpening(
        stoneBucket,
        openingBucket,
        we.a,
        we.b,
        plinth.height,
        baseDepth,
        outward,
        archRadius,
      );
    } else {
      // 外侧面驳岸（从 0.36 下探至 -0.30），按 outward 校验正面绕序
      const aTop: Vec3 = { x: we.a.x, y: plinth.height, z: we.a.z };
      const bTop: Vec3 = { x: we.b.x, y: plinth.height, z: we.b.z };
      const aBot: Vec3 = { x: we.a.x, y: baseDepth, z: we.a.z };
      const bBot: Vec3 = { x: we.b.x, y: baseDepth, z: we.b.z };
      // (bBot - aBot) x (bTop - aBot) = (dx, 0, dz) x (dx, h, dz) = (-dz*h, 0, dx*h)
      const crossDot = (-dz) * outward.x + dx * outward.z;
      if (crossDot >= 0) {
        stoneBucket.addQuad(aBot, bBot, bTop, aTop, outward);
      } else {
        stoneBucket.addQuad(bBot, aBot, aTop, bTop, outward);
      }
    }

    // F2 岸线留白（宽 0.055）+ 外侧略深水色带（宽 0.095，docs/06 第 3.5 节传统水岸画法，不进墨线缓冲）
    const yShore = 0.012;
    const addShoreBand = (t0: number, t1: number) => {
      const point = (t: number, offset: number) => ({
        x: we.a.x + dx * t + outward.x * offset,
        z: we.a.z + dz * t + outward.z * offset,
      });
      const a0 = point(t0, 0.005), b0 = point(t1, 0.005);
      const a1 = point(t0, 0.06), b1 = point(t1, 0.06);
      const a2 = point(t0, 0.16), b2 = point(t1, 0.16);
      shoreWhiteBucket.addUpwardTriRaw(a0.x, yShore, a0.z, a1.x, yShore, a1.z, b1.x, yShore, b1.z);
      shoreWhiteBucket.addUpwardTriRaw(a0.x, yShore, a0.z, b1.x, yShore, b1.z, b0.x, yShore, b0.z);
      shoreDeepBucket.addUpwardTriRaw(a1.x, yShore - 0.003, a1.z, a2.x, yShore - 0.003, a2.z, b2.x, yShore - 0.003, b2.z);
      shoreDeepBucket.addUpwardTriRaw(a1.x, yShore - 0.003, a1.z, b2.x, yShore - 0.003, b2.z, b1.x, yShore - 0.003, b1.z);
    };
    if (hasArchOpening) {
      const halfOpening = archRadius / len;
      addShoreBand(0, 0.5 - halfOpening);
      addShoreBand(0.5 + halfOpening, 1);
    } else {
      addShoreBand(0, 1);
    }

    if (!isOccupied) {
      // 空台基外轮廓压顶石：外挑 0.03、厚 0.05（内收 0.05 盖住边缘，总进深 0.08）
      const capDepth = 0.08;
      const capOutOffset = 0.03 - capDepth * 0.5; // -0.01，使外沿刚好外挑 +0.03
      stoneBucket.addOrientedBox(
        {
          x: midX + outward.x * capOutOffset,
          y: plinth.height,
          z: midZ + outward.z * capOutOffset,
        },
        right,
        UP,
        outward,
        len * 0.5 + 0.02,
        0.025,
        capDepth * 0.5,
      );
    }

    // 3. R2 河埠头：宽为边长 60% 居中，从台基顶面逐级下探至水面以下 -0.10
    if (we.hasDock) {
      const dockWidth = len * 0.6;
      const stepCount = 4;
      for (let step = 0; step < stepCount; step++) {
        const stepOut = 0.07 + step * 0.11;
        const stepTop = plinth.height - 0.09 - step * 0.11; // 0.27, 0.16, 0.05, -0.06
        const stepThick = 0.1; // 最底级底部达 -0.16 < -0.10
        stoneBucket.addOrientedBox(
          {
            x: midX + outward.x * stepOut,
            y: stepTop - stepThick * 0.5,
            z: midZ + outward.z * stepOut,
          },
          right,
          UP,
          outward,
          dockWidth * 0.5,
          stepThick * 0.5,
          0.06,
        );
      }
    }
  }
}

/**
 * 找出真正贴合指定墙段的同层屋面片：
 * - 优先按 quadId 命中屋面片 cells；
 * - 对分户墙（两侧分属不同 mass），额外按墙中点到屋面片边界边距离 < 0.08 匹配相邻屋面片。
 */
function findRoofsForWall(wall: WallSegment, levelRoofs: RoofPatch[]): RoofPatch[] {
  const matched: RoofPatch[] = [];
  const midX = (wall.a.x + wall.b.x) * 0.5;
  const midZ = (wall.a.z + wall.b.z) * 0.5;

  for (let i = 0; i < levelRoofs.length; i++) {
    const r = levelRoofs[i];
    if (wall.kind !== 'party' && r.massId !== wall.massId) continue;
    if (!r.edges) continue;
    let touches = false;
    for (let ei = 0; ei < r.edges.length; ei++) {
      const e = r.edges[ei];
      if (distPointToSegment2D(midX, midZ, e.a.x, e.a.z, e.b.x, e.b.z) < 0.08) {
        touches = true;
        break;
      }
    }
    if (touches) matched.push(r);
  }
  return matched;
}

function sampleRoofsMaxHeight(roofs: RoofPatch[], x: number, z: number): number {
  let best = 0;
  for (let i = 0; i < roofs.length; i++) {
    const h = roofHeightAt(roofs[i], x, z);
    if (h > best) best = h;
  }
  return best;
}

function buildWallGeometry(
  wall: WallSegment,
  wallBucket: GeometryBucket,
  roofBucket: GeometryBucket,
  woodBucket: GeometryBucket,
  openingBucket: GeometryBucket,
  stoneBucket: GeometryBucket,
  waterAccentBucket: GeometryBucket,
  levelRoofs: RoofPatch[],
): void {
  const dx = wall.b.x - wall.a.x;
  const dz = wall.b.z - wall.a.z;
  const len = Math.hypot(dx, dz);
  if (len < 1e-4) return;

  const right: Vec3 = { x: dx / len, y: 0, z: dz / len };
  const outward = wall.outward;
  const wallThick = 0.09;
  const midX = (wall.a.x + wall.b.x) * 0.5;
  const midZ = (wall.a.z + wall.b.z) * 0.5;
  const baseY = wall.a.y;
  const midY = baseY + wall.height * 0.5;

  // 主墙体（从墙脚线向内缩 wallThick）
  const wallCenter: Vec3 = {
    x: midX - outward.x * (wallThick * 0.5),
    y: midY,
    z: midZ - outward.z * (wallThick * 0.5),
  };
  wallBucket.addOrientedBox(
    wallCenter,
    right,
    UP,
    outward,
    len * 0.5,
    wall.height * 0.5,
    wallThick * 0.5,
  );

  // J2 W 组墙面水平缝（docs/06 第 4.4 节）：exterior 与 gable（外露山墙）均生成底部 W2/W3/W4/W8，确保腰檐/木枋/勒脚 360° 闭合
  if (wall.kind === 'exterior' || wall.kind === 'gable') {
    if (wall.wBottom === 'W2') {
      // W2 腰檐：异套色齐平叠层之间出一圈深 0.16 的短坡腰檐，两端微延闭合转角
      const depth = 0.16;
      const ext = 0.14;
      const eaveThick = 0.038;
      const axIn = wall.a.x - right.x * ext;
      const azIn = wall.a.z - right.z * ext;
      const bxIn = wall.b.x + right.x * ext;
      const bzIn = wall.b.z + right.z * ext;

      const axOut = axIn + outward.x * depth;
      const azOut = azIn + outward.z * depth;
      const bxOut = bxIn + outward.x * depth;
      const bzOut = bzIn + outward.z * depth;

      const yIn = baseY + 0.045;
      const yOut = baseY - 0.035;
      const pAIn: Vec3 = { x: axIn, y: yIn, z: azIn };
      const pBIn: Vec3 = { x: bxIn, y: yIn, z: bzIn };
      const pAOut: Vec3 = { x: axOut, y: yOut, z: azOut };
      const pBOut: Vec3 = { x: bxOut, y: yOut, z: bzOut };
      const pAOutLow: Vec3 = { x: axOut, y: yOut - eaveThick, z: azOut };
      const pBOutLow: Vec3 = { x: bxOut, y: yOut - eaveThick, z: bzOut };
      const pAInLow: Vec3 = { x: axIn, y: yIn - eaveThick, z: azIn };
      const pBInLow: Vec3 = { x: bxIn, y: yIn - eaveThick, z: bzIn };

      addUpwardTri(roofBucket, pAIn, pAOut, pBOut);
      addUpwardTri(roofBucket, pAIn, pBOut, pBIn);
      roofBucket.addQuad(pAOutLow, pBOutLow, pBOut, pAOut, outward);
      addDownwardTri(roofBucket, pAInLow, pBOutLow, pAOutLow);
      addDownwardTri(roofBucket, pAInLow, pBInLow, pBOutLow);
    } else if (wall.wBottom === 'W3') {
      // W3 悬挑木枋：底部一圈栗色木枋，高 0.07、外凸 0.02
      woodBucket.addOrientedBox(
        {
          x: midX + outward.x * 0.01,
          y: baseY + 0.035,
          z: midZ + outward.z * 0.01,
        },
        right,
        UP,
        outward,
        len * 0.5 + 0.02,
        0.035,
        0.02,
      );
    } else if (wall.wBottom === 'W4') {
      // W4 台基勒脚：青灰色，高 0.09、外凸 0.015
      stoneBucket.addOrientedBox(
        {
          x: midX + outward.x * 0.0075,
          y: baseY + 0.045,
          z: midZ + outward.z * 0.0075,
        },
        right,
        UP,
        outward,
        len * 0.5 + 0.015,
        0.045,
        0.015,
      );
    } else if (wall.wBottom === 'W8') {
      // W8 临水一层加高勒脚：高 0.14、外凸 0.018，底部水线处加深
      stoneBucket.addOrientedBox(
        {
          x: midX + outward.x * 0.009,
          y: baseY + 0.07,
          z: midZ + outward.z * 0.009,
        },
        right,
        UP,
        outward,
        len * 0.5 + 0.018,
        0.07,
        0.018,
      );
      waterAccentBucket.addOrientedBox(
        {
          x: midX + outward.x * 0.012,
          y: baseY + 0.022,
          z: midZ + outward.z * 0.012,
        },
        right,
        UP,
        outward,
        len * 0.5 + 0.018,
        0.022,
        0.014,
      );
    }

    if (wall.kind === 'exterior' && wall.wTop === 'W6') {
      // W6 檐下枋线：仅沿檐口外墙顶边，高 0.032、外凸 0.014，两端与墙端齐平防穿出山墙角
      woodBucket.addOrientedBox(
        {
          x: midX + outward.x * 0.007,
          y: baseY + wall.height - 0.016,
          z: midZ + outward.z * 0.007,
        },
        right,
        UP,
        outward,
        len * 0.5,
        0.016,
        0.014,
      );
    }
  }

  // R10 山墙：严格对归属屋面片的 roofHeightAt 采样 7 点封顶（docs/05 第 4.2 节，杜绝墙尖穿屋面）
  if (wall.kind === 'gable' && levelRoofs.length > 0) {
    const ownRoofs = findRoofsForWall(wall, levelRoofs);
    if (ownRoofs.length > 0) {
      const topY = baseY + wall.height;
      const samples = 7;
      const backNormal: Vec3 = { x: -outward.x, y: 0, z: -outward.z };
      const topPtsOut: Vec3[] = [];
      const topPtsIn: Vec3[] = [];
      const basePtsOut: Vec3[] = [];
      const basePtsIn: Vec3[] = [];

      for (let s = 0; s < samples; s++) {
        const t = s / (samples - 1);
        const px = wall.a.x + dx * t;
        const pz = wall.a.z + dz * t;
        const pxIn = px - outward.x * wallThick;
        const pzIn = pz - outward.z * wallThick;
        // 外侧与内侧分别在各自坐标处采样 roofHeightAt，并下压 0.012，配合屋面 +0.012 盖压杜绝共面露白
        const hOut = Math.max(0, sampleRoofsMaxHeight(ownRoofs, px, pz) - 0.012);
        const hIn = Math.max(0, sampleRoofsMaxHeight(ownRoofs, pxIn, pzIn) - 0.012);
        topPtsOut.push({ x: px, y: topY + hOut, z: pz });
        topPtsIn.push({ x: pxIn, y: topY + hIn, z: pzIn });
        basePtsOut.push({ x: px, y: topY, z: pz });
        basePtsIn.push({ x: pxIn, y: topY, z: pzIn });
      }

      for (let s = 0; s < samples - 1; s++) {
        const h0 = topPtsOut[s].y - topY;
        const h1 = topPtsOut[s + 1].y - topY;
        if (h0 <= 1e-4 && h1 <= 1e-4) continue;
        if (h0 <= 1e-4) {
          wallBucket.addTri(basePtsOut[s], basePtsOut[s + 1], topPtsOut[s + 1], outward);
          wallBucket.addTri(basePtsIn[s + 1], basePtsIn[s], topPtsIn[s + 1], backNormal);
        } else if (h1 <= 1e-4) {
          wallBucket.addTri(basePtsOut[s], basePtsOut[s + 1], topPtsOut[s], outward);
          wallBucket.addTri(basePtsIn[s + 1], basePtsIn[s], topPtsIn[s], backNormal);
        } else {
          wallBucket.addQuad(basePtsOut[s], basePtsOut[s + 1], topPtsOut[s + 1], topPtsOut[s], outward);
          wallBucket.addQuad(basePtsIn[s + 1], basePtsIn[s], topPtsIn[s], topPtsIn[s + 1], backNormal);
        }
        wallBucket.addQuad(topPtsIn[s], topPtsOut[s], topPtsOut[s + 1], topPtsIn[s + 1]);
      }
    }
  }

  // R5 马头墙：沿墙线对相邻屋面片采样 roofHeightAt 并抬升 0.18（严格不超 +0.19 门禁，带顶面小瓦帽）
  if (wall.kind === 'party' && wall.horseHeadTop) {
    const ownRoofs = findRoofsForWall(wall, levelRoofs);
    const topY = baseY + wall.height;
    const samples = 7;
    const halfT = 0.055;
    const capH = 0.025;
    const lift = 0.14; // lift + capH = 0.165，兼顾墙厚偏移下坡也严格 <= +0.19 门禁
    const backNormal: Vec3 = { x: -outward.x, y: 0, z: -outward.z };

    for (let s = 0; s < samples - 1; s++) {
      const t0 = s / (samples - 1);
      const t1 = (s + 1) / (samples - 1);
      const x0 = wall.a.x + dx * t0;
      const z0 = wall.a.z + dz * t0;
      const x1 = wall.a.x + dx * t1;
      const z1 = wall.a.z + dz * t1;
      const h0 = ownRoofs.length > 0 ? sampleRoofsMaxHeight(ownRoofs, x0, z0) : ROOF_FLAT_HEIGHT;
      const h1 = ownRoofs.length > 0 ? sampleRoofsMaxHeight(ownRoofs, x1, z1) : ROOF_FLAT_HEIGHT;
      // J1 T4：马头墙两端做一级跌落（首尾两段略低 0.055），呈典型江南阶梯剪影
      const stepDrop0 = s === 0 ? 0.055 : 0;
      const stepDrop1 = s === samples - 2 ? 0.055 : 0;
      const y0 = topY + h0 + lift - stepDrop0;
      const y1 = topY + h1 + lift - stepDrop1;

      const b0o: Vec3 = { x: x0 + outward.x * halfT, y: topY, z: z0 + outward.z * halfT };
      const b1o: Vec3 = { x: x1 + outward.x * halfT, y: topY, z: z1 + outward.z * halfT };
      const t0o: Vec3 = { x: x0 + outward.x * halfT, y: y0, z: z0 + outward.z * halfT };
      const t1o: Vec3 = { x: x1 + outward.x * halfT, y: y1, z: z1 + outward.z * halfT };

      const b0i: Vec3 = { x: x0 - outward.x * halfT, y: topY, z: z0 - outward.z * halfT };
      const b1i: Vec3 = { x: x1 - outward.x * halfT, y: topY, z: z1 - outward.z * halfT };
      const t0i: Vec3 = { x: x0 - outward.x * halfT, y: y0, z: z0 - outward.z * halfT };
      const t1i: Vec3 = { x: x1 - outward.x * halfT, y: y1, z: z1 - outward.z * halfT };

      wallBucket.addQuad(b0o, b1o, t1o, t0o, outward);
      wallBucket.addQuad(b1i, b0i, t0i, t1i, backNormal);

      // 顶面小青瓦压帽（总顶高 = topY + h + 0.18）
      const capT = halfT + 0.025;
      const c0o: Vec3 = { x: x0 + outward.x * capT, y: y0 + capH, z: z0 + outward.z * capT };
      const c1o: Vec3 = { x: x1 + outward.x * capT, y: y1 + capH, z: z1 + outward.z * capT };
      const c0i: Vec3 = { x: x0 - outward.x * capT, y: y0 + capH, z: z0 - outward.z * capT };
      const c1i: Vec3 = { x: x1 - outward.x * capT, y: y1 + capH, z: z1 - outward.z * capT };
      roofBucket.addQuad(c0i, c0o, c1o, c1i);
      roofBucket.addQuad(t0o, t1o, c1o, c0o, outward);
      roofBucket.addQuad(t1i, t0i, c0i, c1i, backNormal);
    }
  }

  // R6 / R7 / R8 外墙开洞构件（docs/05 第 4.5 节：固定尺寸、窄墙不开洞、宽墙等分两洞、上下对齐）
  if (wall.opening === 'none') return;
  if (len < 0.6) return;

  const surfX = midX + outward.x * 0.008;
  const surfZ = midZ + outward.z * 0.008;

  if (wall.opening === 'window') {
    // 70% 开窗密度且同一面墙上下层对齐
    if (wall.windowVisible === false) return;

    const winW = 0.26;
    const winH = 0.34;
    const sillH = 0.3;
    const winY = baseY + sillH + winH * 0.5;
    // 长度 0.6..1.4 开 1 个居中；> 1.4 等分 2 个；中心离端点 >= 0.22
    const offsets = len > 1.4 ? [-len * 0.22, len * 0.22] : [0];
    const frameT = 0.024;
    const frameDepth = 0.026; // 相对墙面凸出约 0.015

    for (const off of offsets) {
      if (len * 0.5 - Math.abs(off) < 0.22) continue;
      const cx = surfX + right.x * off;
      const cz = surfZ + right.z * off;

      // 深青色玻璃暗面
      openingBucket.addOrientedBox(
        { x: cx, y: winY, z: cz },
        right,
        UP,
        outward,
        winW * 0.5,
        winH * 0.5,
        0.014,
      );
      const lightThreshold = windowLightThreshold(wall, off) ?? 0.2;
      {
        const paneCenter: Vec3 = {
          x: cx + outward.x * 0.0165,
          y: winY,
          z: cz + outward.z * 0.0165,
        };
        const paneHalfW = winW * 0.5 - frameT * 0.8;
        const paneHalfH = winH * 0.5 - frameT * 0.8;
        const leftBottom: Vec3 = {
          x: paneCenter.x - right.x * paneHalfW,
          y: paneCenter.y - paneHalfH,
          z: paneCenter.z - right.z * paneHalfW,
        };
        const leftTop: Vec3 = {
          x: paneCenter.x - right.x * paneHalfW,
          y: paneCenter.y + paneHalfH,
          z: paneCenter.z - right.z * paneHalfW,
        };
        const rightTop: Vec3 = {
          x: paneCenter.x + right.x * paneHalfW,
          y: paneCenter.y + paneHalfH,
          z: paneCenter.z + right.z * paneHalfW,
        };
        const rightBottom: Vec3 = {
          x: paneCenter.x + right.x * paneHalfW,
          y: paneCenter.y - paneHalfH,
          z: paneCenter.z + right.z * paneHalfW,
        };
        openingBucket.addEmissiveQuad(
          leftBottom,
          leftTop,
          rightTop,
          rightBottom,
          outward,
          '#6B4A35',
          lightThreshold,
        );
      }
      // 四周窗框 + 十字窗棂（竖中棂 + 横中棂）
      const fx = cx + outward.x * 0.012;
      const fz = cz + outward.z * 0.012;
      woodBucket.addOrientedBox(
        { x: fx, y: winY + winH * 0.5, z: fz },
        right,
        UP,
        outward,
        winW * 0.5 + frameT * 0.5,
        frameT * 0.5,
        frameDepth * 0.5,
      );
      woodBucket.addOrientedBox(
        { x: fx, y: winY - winH * 0.5, z: fz },
        right,
        UP,
        outward,
        winW * 0.5 + frameT * 0.5,
        frameT * 0.5,
        frameDepth * 0.5,
      );
      // 横中棂
      woodBucket.addOrientedBox(
        { x: fx, y: winY, z: fz },
        right,
        UP,
        outward,
        winW * 0.5,
        frameT * 0.34,
        frameDepth * 0.45,
      );
      // 左右竖框 + 竖中棂
      for (const s of [-1, 0, 1]) {
        woodBucket.addOrientedBox(
          {
            x: fx + right.x * s * (winW * 0.5),
            y: winY,
            z: fz + right.z * s * (winW * 0.5),
          },
          right,
          UP,
          outward,
          s === 0 ? frameT * 0.34 : frameT * 0.45,
          winH * 0.5,
          frameDepth * 0.5,
        );
      }
    }
  } else if (wall.opening === 'door' || wall.opening === 'backdoor') {
    // 门固定尺寸：宽 0.30、高 0.58，居中，带门框与门下踏步
    const doorW = 0.3;
    const doorH = 0.58;
    const doorY = baseY + doorH * 0.5;
    openingBucket.addOrientedBox(
      { x: surfX, y: doorY, z: surfZ },
      right,
      UP,
      outward,
      doorW * 0.5,
      doorH * 0.5,
      0.016,
    );
    const doorLightThreshold = windowLightThreshold(wall, 7.1) ?? 0.2;
    {
      const pCx = surfX + outward.x * 0.017;
      const pCz = surfZ + outward.z * 0.017;
      const hw = doorW * 0.42;
      const hh = doorH * 0.44;
      openingBucket.addEmissiveQuad(
        { x: pCx - right.x * hw, y: doorY - hh, z: pCz - right.z * hw },
        { x: pCx - right.x * hw, y: doorY + hh, z: pCz - right.z * hw },
        { x: pCx + right.x * hw, y: doorY + hh, z: pCz + right.z * hw },
        { x: pCx + right.x * hw, y: doorY - hh, z: pCz + right.z * hw },
        outward,
        '#6B4A35',
        doorLightThreshold,
      );
    }
    // 门楣侧灯笼统一交由 evaluateLifeProps -> eave_lantern 管理（严格数量封顶与间距控制）
    // 门框上楣与两侧门柱
    woodBucket.addOrientedBox(
      { x: surfX + outward.x * 0.014, y: baseY + doorH, z: surfZ + outward.z * 0.014 },
      right,
      UP,
      outward,
      doorW * 0.5 + 0.028,
      0.024,
      0.026,
    );
    for (const s of [-1, 1]) {
      woodBucket.addOrientedBox(
        {
          x: surfX + outward.x * 0.014 + right.x * s * (doorW * 0.5),
          y: doorY,
          z: surfZ + outward.z * 0.014 + right.z * s * (doorW * 0.5),
        },
        right,
        UP,
        outward,
        0.02,
        doorH * 0.5,
        0.026,
      );
    }
    // 临水后门 2 级小石阶；普通门下 1 级踏步（docs/05 4.5）
    const stepCount = wall.opening === 'backdoor' ? 2 : 1;
    for (let st = 0; st < stepCount; st++) {
      stoneBucket.addOrientedBox(
        {
          x: midX + outward.x * (0.07 + st * 0.09),
          y: baseY - 0.03 - st * 0.065,
          z: midZ + outward.z * (0.07 + st * 0.09),
        },
        right,
        UP,
        outward,
        doorW * 0.62,
        0.032,
        0.052,
      );
    }
  } else if (wall.opening === 'shopfront') {
    const shopW = Math.min(len * 0.72, 0.68);
    const shopH = wall.height * 0.68;
    const shopY = baseY + shopH * 0.5;
    openingBucket.addOrientedBox(
      { x: surfX, y: shopY, z: surfZ },
      right,
      UP,
      outward,
      shopW * 0.5,
      shopH * 0.5,
      0.016,
    );
    const shopLightRaw = windowLightThreshold(wall, 11.3);
    const shopLightThreshold = shopLightRaw !== null ? Math.min(shopLightRaw, 0.68) : 0.2;
    {
      const pCx = surfX + outward.x * 0.017;
      const pCz = surfZ + outward.z * 0.017;
      const hw = shopW * 0.47;
      const hh = shopH * 0.45;
      openingBucket.addEmissiveQuad(
        { x: pCx - right.x * hw, y: shopY - hh, z: pCz - right.z * hw },
        { x: pCx - right.x * hw, y: shopY + hh, z: pCz - right.z * hw },
        { x: pCx + right.x * hw, y: shopY + hh, z: pCz + right.z * hw },
        { x: pCx + right.x * hw, y: shopY - hh, z: pCz + right.z * hw },
        outward,
        '#6B4A35',
        shopLightThreshold,
      );
    }
    // 铺面灯笼统一交由 evaluateLifeProps -> eave_lantern 管理（严格数量封顶与间距控制）
    // 铺面横楣与三根木格栅立柱
    woodBucket.addOrientedBox(
      { x: surfX + outward.x * 0.016, y: baseY + shopH, z: surfZ + outward.z * 0.016 },
      right,
      UP,
      outward,
      shopW * 0.5 + 0.03,
      0.028,
      0.03,
    );
    for (const ratio of [-0.5, -0.17, 0.17, 0.5]) {
      woodBucket.addOrientedBox(
        {
          x: surfX + outward.x * 0.016 + right.x * shopW * ratio,
          y: shopY,
          z: surfZ + outward.z * 0.016 + right.z * shopW * ratio,
        },
        right,
        UP,
        outward,
        0.018,
        shopH * 0.5,
        0.028,
      );
    }
  } else if (wall.opening === 'balcony') {
    // R8 美人靠：落地窗洞 + 向外挑出木廊台与栏杆 + 底部斜托
    const balW = Math.min(len * 0.76, 0.72);
    const winH = wall.height * 0.66;
    const balWinY = baseY + winH * 0.5 + 0.05;
    openingBucket.addOrientedBox(
      { x: surfX, y: balWinY, z: surfZ },
      right,
      UP,
      outward,
      balW * 0.44,
      winH * 0.46,
      0.015,
    );
    const balLightThreshold = windowLightThreshold(wall, 17.9);
    if (balLightThreshold !== null) {
      const pCx = surfX + outward.x * 0.016;
      const pCz = surfZ + outward.z * 0.016;
      const hw = balW * 0.41;
      const hh = winH * 0.42;
      openingBucket.addEmissiveQuad(
        { x: pCx - right.x * hw, y: balWinY - hh, z: pCz - right.z * hw },
        { x: pCx - right.x * hw, y: balWinY + hh, z: pCz - right.z * hw },
        { x: pCx + right.x * hw, y: balWinY + hh, z: pCz + right.z * hw },
        { x: pCx + right.x * hw, y: balWinY - hh, z: pCz + right.z * hw },
        outward,
        '#6B4A35',
        balLightThreshold,
      );
      // 美人靠落地窗竖横窗棂（确保 C1 墨线窗格清晰盖在暖金窗纸前）
      woodBucket.addOrientedBox(
        { x: surfX + outward.x * 0.018, y: balWinY, z: surfZ + outward.z * 0.018 },
        right,
        UP,
        outward,
        balW * 0.43,
        0.01,
        0.01,
      );
      woodBucket.addOrientedBox(
        { x: surfX + outward.x * 0.018, y: balWinY, z: surfZ + outward.z * 0.018 },
        right,
        UP,
        outward,
        0.01,
        winH * 0.45,
        0.01,
      );
    }
    const outDist = 0.18;
    // 挑出木底板
    woodBucket.addOrientedBox(
      { x: midX + outward.x * (outDist * 0.5), y: baseY + 0.03, z: midZ + outward.z * (outDist * 0.5) },
      right,
      UP,
      outward,
      balW * 0.5,
      0.028,
      outDist * 0.5,
    );
    // B8 补全江南美人靠内侧坐凳板（宽 0.11、高 0.13）与靠背中腰横档
    woodBucket.addOrientedBox(
      { x: midX + outward.x * 0.075, y: baseY + 0.13, z: midZ + outward.z * 0.075 },
      right,
      UP,
      outward,
      balW * 0.46,
      0.018,
      0.055,
    );
    woodBucket.addOrientedBox(
      { x: midX + outward.x * (outDist * 0.96), y: baseY + 0.19, z: midZ + outward.z * (outDist * 0.96) },
      right,
      UP,
      outward,
      balW * 0.48,
      0.014,
      0.014,
    );
    // 外沿扶手横梁
    woodBucket.addOrientedBox(
      { x: midX + outward.x * outDist, y: baseY + 0.27, z: midZ + outward.z * outDist },
      right,
      UP,
      outward,
      balW * 0.5,
      0.022,
      0.024,
    );
    // 栏杆立柱与底部小托撑
    for (const ratio of [-0.46, -0.15, 0.15, 0.46]) {
      woodBucket.addOrientedBox(
        {
          x: midX + outward.x * outDist + right.x * balW * ratio,
          y: baseY + 0.15,
          z: midZ + outward.z * outDist + right.z * balW * ratio,
        },
        right,
        UP,
        outward,
        0.016,
        0.12,
        0.018,
      );
    }
    for (const s of [-0.36, 0.36]) {
      woodBucket.addBeam(
        {
          x: midX + right.x * balW * s,
          y: baseY - 0.14,
          z: midZ + right.z * balW * s,
        },
        {
          x: midX + outward.x * (outDist * 0.9) + right.x * balW * s,
          y: baseY + 0.02,
          z: midZ + outward.z * (outDist * 0.9) + right.z * balW * s,
        },
        0.032,
      );
    }
  }
}

/**
 * 保证三角形 (a, b, c) 的法线朝上 (ny > 0) 后写入桶，并跳过面积 < 1e-6 的退化面。
 */
function addUpwardTri(bucket: GeometryBucket, a: Vec3, b: Vec3, c: Vec3): void {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const acx = c.x - a.x;
  const acy = c.y - a.y;
  const acz = c.z - a.z;
  const nx = aby * acz - abz * acy;
  const ny = abz * acx - abx * acz;
  const nz = abx * acy - aby * acx;
  const crossLen = Math.hypot(nx, ny, nz);
  if (crossLen < 2e-6) return;
  if (ny >= 0) {
    bucket.addTri(a, b, c);
  } else {
    bucket.addTri(a, c, b);
  }
}

/**
 * 保证三角形 (a, b, c) 的法线朝下 (ny < 0) 后写入桶（用于出檐底面封口）。
 */
function addDownwardTri(bucket: GeometryBucket, a: Vec3, b: Vec3, c: Vec3): void {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const acx = c.x - a.x;
  const acy = c.y - a.y;
  const acz = c.z - a.z;
  const nx = aby * acz - abz * acy;
  const ny = abz * acx - abx * acz;
  const nz = abx * acy - aby * acx;
  const crossLen = Math.hypot(nx, ny, nz);
  if (crossLen < 2e-6) return;
  if (ny <= 0) {
    bucket.addTri(a, b, c);
  } else {
    bucket.addTri(a, c, b);
  }
}

function quantKey2D(x: number, z: number): string {
  return `${Math.round(x * 10000)},${Math.round(z * 10000)}`;
}

/**
 * B1 高度场屋面网格生成（docs/05 第 4.2 节）：
 * - 每格 6×6 双线性细分，顶面高度严格取 baseY + roofHeightAt(roof, x, z)；
 * - 按高度差较小的对角线切分，消除 L/T/十字/合院内弯处塌陷交叉；
 * - 沿 eave 边外挑出檐 0.22，外凸檐角抬高 +0.05 起翘，外沿与山墙侧封边厚 0.05；
 * - 彻底删除旧版 eaveCorners 独立小方块占位几何。
 */
function buildRoofGeometry(
  roof: RoofPatch,
  roofBucket: GeometryBucket,
  stoneBucket: GeometryBucket,
  woodBucket: GeometryBucket,
  waterAccentBucket: GeometryBucket,
  goldBucket: GeometryBucket,
  wallBucketForPalette: (palette: PaletteId | undefined) => GeometryBucket,
): void {
  const cellQuads = roof.cellQuads;
  const edges = roof.edges;
  if (!cellQuads || cellQuads.length === 0) return;

  // 屋面基面比墙顶抬高 0.012，彻底盖压墙体顶面棱线，消除檐角共面露白与 z-fighting
  const baseY = (roof.baseY ?? levelTopY(roof.level)) + 0.012;

  // J1 P4 露台：平顶石板铺地 + T7 高 0.22 木栏杆（立柱在角点上）+ T8 墙根踢脚线 + 小盆栽
  if (roof.pClass === 'P4') {
    let cx = 0;
    let cz = 0;
    let count = 0;
    for (let qIdx = 0; qIdx < cellQuads.length; qIdx++) {
      const [c0, c1, c2, c3] = cellQuads[qIdx].corners;
      stoneBucket.addUpwardTriRaw(c0.x, baseY, c0.z, c1.x, baseY, c1.z, c2.x, baseY, c2.z);
      stoneBucket.addUpwardTriRaw(c0.x, baseY, c0.z, c2.x, baseY, c2.z, c3.x, baseY, c3.z);
      cx += c0.x + c1.x + c2.x + c3.x;
      cz += c0.z + c1.z + c2.z + c3.z;
      count += 4;
    }

    if (edges) {
      const railH = 0.22;
      const placedPost = new Set<string>();
      for (const e of edges) {
        const dx = e.b.x - e.a.x;
        const dz = e.b.z - e.a.z;
        const len = Math.hypot(dx, dz);
        if (len < 1e-4) continue;
        const right: Vec3 = { x: dx / len, y: 0, z: dz / len };
        const outward = e.outward;
        const midX = (e.a.x + e.b.x) * 0.5;
        const midZ = (e.a.z + e.b.z) * 0.5;

        if (e.tClass === 'T7') {
          // 露台敞开边：边缘石压顶厚 0.05 + 高 0.22 木栏杆与角点立柱
          stoneBucket.addOrientedBox(
            { x: midX - outward.x * 0.025, y: baseY - 0.015, z: midZ - outward.z * 0.025 },
            right,
            UP,
            outward,
            len * 0.5 + 0.01,
            0.025,
            0.04,
          );
          const inset = 0.035;
          const ax = e.a.x - outward.x * inset;
          const az = e.a.z - outward.z * inset;
          const bx = e.b.x - outward.x * inset;
          const bz = e.b.z - outward.z * inset;
          // 顶部扶手与中横栏
          woodBucket.addBeam({ x: ax, y: baseY + railH, z: az }, { x: bx, y: baseY + railH, z: bz }, 0.028);
          woodBucket.addBeam({ x: ax, y: baseY + railH * 0.5, z: az }, { x: bx, y: baseY + railH * 0.5, z: bz }, 0.018);
          // 角点立柱（去重）+ 边中立柱
          for (const pt of [
            { x: ax, z: az, key: quantKey2D(e.a.x, e.a.z) },
            { x: bx, z: bz, key: quantKey2D(e.b.x, e.b.z) },
          ]) {
            if (!placedPost.has(pt.key)) {
              placedPost.add(pt.key);
              woodBucket.addBeam(
                { x: pt.x, y: baseY, z: pt.z },
                { x: pt.x, y: baseY + railH + 0.02, z: pt.z },
                0.032,
              );
            }
          }
          woodBucket.addBeam(
            { x: (ax + bx) * 0.5, y: baseY, z: (az + bz) * 0.5 },
            { x: (ax + bx) * 0.5, y: baseY + railH, z: (az + bz) * 0.5 },
            0.02,
          );
        } else if (e.tClass === 'T8') {
          // 露台靠墙边：墙根踢脚线（高 0.05、厚 0.026）
          stoneBucket.addOrientedBox(
            { x: midX - outward.x * 0.013, y: baseY + 0.025, z: midZ - outward.z * 0.013 },
            right,
            UP,
            outward,
            len * 0.5,
            0.025,
            0.014,
          );
        }
      }
    }

    // 露台小盆栽点缀（石盆 + 简洁绿冠，不增加绘制批次）
    if (count > 0) {
      cx /= count;
      cz /= count;
      stoneBucket.addOrientedBox(
        { x: cx, y: baseY + 0.045, z: cz },
        { x: 1, y: 0, z: 0 },
        UP,
        { x: 0, y: 0, z: 1 },
        0.075,
        0.045,
        0.075,
      );
      waterAccentBucket.addOrientedBox(
        { x: cx, y: baseY + 0.145, z: cz },
        { x: 1, y: 0, z: 0 },
        UP,
        { x: 0, y: 0, z: 1 },
        0.095,
        0.075,
        0.095,
      );
    }
    return;
  }

  const N = 6;

  // 1. 每格 6×6 双线性细分高度场主屋面（复用标量缓冲区，零临时 Vec3 分配）
  const stride = N + 1;
  const gridBuf = new Float32Array(stride * stride * 3);
  for (let qIdx = 0; qIdx < cellQuads.length; qIdx++) {
    const [c0, c1, c2, c3] = cellQuads[qIdx].corners;
    const c0x = c0.x, c0z = c0.z;
    const c1x = c1.x, c1z = c1.z;
    const c2x = c2.x, c2z = c2.z;
    const c3x = c3.x, c3z = c3.z;

    for (let j = 0; j <= N; j++) {
      const v = j / N;
      const omv = 1 - v;
      const rowOff = j * stride;
      for (let i = 0; i <= N; i++) {
        const u = i / N;
        const omu = 1 - u;
        const w0 = omu * omv;
        const w1 = u * omv;
        const w2 = u * v;
        const w3 = omu * v;
        const x = w0 * c0x + w1 * c1x + w2 * c2x + w3 * c3x;
        const z = w0 * c0z + w1 * c1z + w2 * c2z + w3 * c3z;
        const y = baseY + roofHeightAt(roof, x, z);
        const o = (rowOff + i) * 3;
        gridBuf[o] = x;
        gridBuf[o + 1] = y;
        gridBuf[o + 2] = z;
      }
    }

    for (let j = 0; j < N; j++) {
      const row0 = j * stride;
      const row1 = (j + 1) * stride;
      for (let i = 0; i < N; i++) {
        const o00 = (row0 + i) * 3;
        const o10 = (row0 + i + 1) * 3;
        const o11 = (row1 + i + 1) * 3;
        const o01 = (row1 + i) * 3;

        const x00 = gridBuf[o00], y00 = gridBuf[o00 + 1], z00 = gridBuf[o00 + 2];
        const x10 = gridBuf[o10], y10 = gridBuf[o10 + 1], z10 = gridBuf[o10 + 2];
        const x11 = gridBuf[o11], y11 = gridBuf[o11 + 1], z11 = gridBuf[o11 + 2];
        const x01 = gridBuf[o01], y01 = gridBuf[o01 + 1], z01 = gridBuf[o01 + 2];

        // 沿高度差较小的对角线切分，使屋脊/屋谷折线更平滑清晰
        if (Math.abs(y00 - y11) <= Math.abs(y10 - y01)) {
          roofBucket.addUpwardTriRaw(x00, y00, z00, x10, y10, z10, x11, y11, z11);
          roofBucket.addUpwardTriRaw(x00, y00, z00, x11, y11, z11, x01, y01, z01);
        } else {
          roofBucket.addUpwardTriRaw(x00, y00, z00, x10, y10, z10, x01, y01, z01);
          roofBucket.addUpwardTriRaw(x10, y10, z10, x11, y11, z11, x01, y01, z01);
        }
      }
    }
  }

  // 2. 收集檐边端点斜接外挑向量与外凸角起翘量
  const eaveEdges: RoofEdge[] = [];
  if (edges) {
    for (let i = 0; i < edges.length; i++) {
      if (edges[i].kind === 'eave') eaveEdges.push(edges[i]);
    }
  }

  interface EaveCornerJoin {
    nIn: { x: number; z: number } | null;
    nOut: { x: number; z: number } | null;
  }
  const cornerJoins = new Map<string, EaveCornerJoin>();
  for (let i = 0; i < eaveEdges.length; i++) {
    const e = eaveEdges[i];
    const ka = quantKey2D(e.a.x, e.a.z);
    const kb = quantKey2D(e.b.x, e.b.z);
    let ja = cornerJoins.get(ka);
    if (!ja) {
      ja = { nIn: null, nOut: null };
      cornerJoins.set(ka, ja);
    }
    ja.nOut = e.outward;

    let jb = cornerJoins.get(kb);
    if (!jb) {
      jb = { nIn: null, nOut: null };
      cornerJoins.set(kb, jb);
    }
    jb.nIn = e.outward;
  }

  const computeCornerOverhang = (
    x: number,
    z: number,
    fallbackNormal: { x: number; z: number },
    overhangDist: number,
  ): { ox: number; oz: number; lift: number } => {
    const join = cornerJoins.get(quantKey2D(x, z));
    if (join && join.nIn && join.nOut) {
      const n1 = join.nIn;
      const n2 = join.nOut;
      const bx = n1.x + n2.x;
      const bz = n1.z + n2.z;
      const bLen = Math.hypot(bx, bz);
      if (bLen > 1e-4) {
        const ux = bx / bLen;
        const uz = bz / bLen;
        const dot = Math.max(0.6, ux * n1.x + uz * n1.z);
        const miterDist = Math.min(overhangDist / dot, overhangDist * 1.55);
        // 在 XZ 平面（CCW-from-+Y 外环，外法线在右侧），外凸角满足 n1.x * n2.z - n1.z * n2.x < 0
        const turnCross = n1.x * n2.z - n1.z * n2.x;
        const lift = turnCross < -0.25 ? ROOF_EAVE_CORNER_LIFT : 0;
        return { ox: ux * miterDist, oz: uz * miterDist, lift };
      }
    }
    return {
      ox: fallbackNormal.x * overhangDist,
      oz: fallbackNormal.z * overhangDist,
      lift: 0,
    };
  };

  // 3. 沿 eave 边生成出檐屋坡（T1=0.22 / T2=0.14 短檐防遮挡下层屋顶）、凸角 +0.05 起翘、0.05 檐口厚边与檐底封口
  for (let i = 0; i < eaveEdges.length; i++) {
    const e = eaveEdges[i];
    const edgeOverhang = e.tClass === 'T2' ? 0.14 : ROOF_EAVE_OVERHANG;
    // 反宇屋面：出檐沿檐口缓坡继续外伸并略收平（宇卑而吐水疾），配合凸角起翘形成飞檐
    const eaveDrop = edgeOverhang * ROOF_EAVE_SLOPE * 0.7;
    const overA = computeCornerOverhang(e.a.x, e.a.z, e.outward, edgeOverhang);
    const overB = computeCornerOverhang(e.b.x, e.b.z, e.outward, edgeOverhang);

    const inPts: Vec3[] = new Array(N + 1);
    const outPts: Vec3[] = new Array(N + 1);
    const outLowPts: Vec3[] = new Array(N + 1);
    const inLowPts: Vec3[] = new Array(N + 1);

    for (let s = 0; s <= N; s++) {
      const t = s / N;
      const ix = e.a.x + (e.b.x - e.a.x) * t;
      const iz = e.a.z + (e.b.z - e.a.z) * t;
      const iy = baseY + roofHeightAt(roof, ix, iz);

      const ox = ix + overA.ox + (overB.ox - overA.ox) * t;
      const oz = iz + overA.oz + (overB.oz - overA.oz) * t;
      // 两端凸角按二次缓动平滑起翘，形成柔和的江南翘角檐线
      const lift = overA.lift * (1 - t) * (1 - t) + overB.lift * t * t;
      const oy = iy - eaveDrop + lift;

      inPts[s] = { x: ix, y: iy, z: iz };
      outPts[s] = { x: ox, y: oy, z: oz };
      outLowPts[s] = { x: ox, y: oy - ROOF_THICKNESS, z: oz };
      inLowPts[s] = { x: ix, y: iy - ROOF_THICKNESS, z: iz };
    }

    for (let s = 0; s < N; s++) {
      // 出檐顶面（法线朝上）
      addUpwardTri(roofBucket, inPts[s], outPts[s], outPts[s + 1]);
      addUpwardTri(roofBucket, inPts[s], outPts[s + 1], inPts[s + 1]);
      // 檐口外沿垂直封边（厚 0.05）
      roofBucket.addQuad(outLowPts[s], outLowPts[s + 1], outPts[s + 1], outPts[s]);
      // 檐底封口（法线朝下，防低角仰视穿帮）
      addDownwardTri(roofBucket, inLowPts[s], outLowPts[s + 1], outLowPts[s]);
      addDownwardTri(roofBucket, inLowPts[s], inLowPts[s + 1], outLowPts[s + 1]);
    }
  }

  // 4. 沿 gable 山墙边（T6 悬山出挑 0.10 + 搏风板 / 硬山 0.05 瓦层厚边）与 T3/T5 泛水线脚
  if (edges) {
    const gableOverhang = roof.isOverhangingGable ? 0.1 : 0;
    for (let i = 0; i < edges.length; i++) {
      const e = edges[i];
      if (e.kind === 'gable') {
        const ox = e.tClass === 'T6' ? e.outward.x * gableOverhang : 0;
        const oz = e.tClass === 'T6' ? e.outward.z * gableOverhang : 0;
        for (let s = 0; s < N; s++) {
          const t0 = s / N;
          const t1 = (s + 1) / N;
          const x0 = e.a.x + (e.b.x - e.a.x) * t0;
          const z0 = e.a.z + (e.b.z - e.a.z) * t0;
          const y0 = baseY + roofHeightAt(roof, x0, z0);

          const x1 = e.a.x + (e.b.x - e.a.x) * t1;
          const z1 = e.a.z + (e.b.z - e.a.z) * t1;
          const y1 = baseY + roofHeightAt(roof, x1, z1);

          if (gableOverhang > 0 && e.tClass === 'T6') {
            const p0In: Vec3 = { x: x0, y: y0, z: z0 };
            const p1In: Vec3 = { x: x1, y: y1, z: z1 };
            const p0Out: Vec3 = { x: x0 + ox, y: y0, z: z0 + oz };
            const p1Out: Vec3 = { x: x1 + ox, y: y1, z: z1 + oz };
            const p0Low: Vec3 = { x: x0 + ox, y: y0 - ROOF_THICKNESS, z: z0 + oz };
            const p1Low: Vec3 = { x: x1 + ox, y: y1 - ROOF_THICKNESS, z: z1 + oz };
            addUpwardTri(roofBucket, p0In, p0Out, p1Out);
            addUpwardTri(roofBucket, p0In, p1Out, p1In);
            roofBucket.addQuad(p0Low, p1Low, p1Out, p0Out);
            addDownwardTri(roofBucket, { x: x0, y: y0 - ROOF_THICKNESS, z: z0 }, p1Low, p0Low);
            addDownwardTri(
              roofBucket,
              { x: x0, y: y0 - ROOF_THICKNESS, z: z0 },
              { x: x1, y: y1 - ROOF_THICKNESS, z: z1 },
              p1Low,
            );
          } else {
            roofBucket.addQuad(
              { x: x0, y: y0 - ROOF_THICKNESS, z: z0 },
              { x: x1, y: y1 - ROOF_THICKNESS, z: z1 },
              { x: x1, y: y1, z: z1 },
              { x: x0, y: y0, z: z0 },
            );
          }
        }
      } else if (e.tClass === 'T3' || e.tClass === 'T5') {
        // J1 T3 / T5：屋面贴高墙收口处泛水线脚（高 0.03、厚 0.024，沿墙贴着屋面坡线走）
        const flashBucket = e.tClass === 'T5' ? wallBucketForPalette(e.abutPalette) : wallBucketForPalette('ink');
        const flashH = 0.032;
        const flashT = 0.024;
        for (let s = 0; s < N; s++) {
          const t0 = s / N;
          const t1 = (s + 1) / N;
          const x0 = e.a.x + (e.b.x - e.a.x) * t0 - e.outward.x * (flashT * 0.5);
          const z0 = e.a.z + (e.b.z - e.a.z) * t0 - e.outward.z * (flashT * 0.5);
          const y0 = baseY + roofHeightAt(roof, x0, z0);

          const x1 = e.a.x + (e.b.x - e.a.x) * t1 - e.outward.x * (flashT * 0.5);
          const z1 = e.a.z + (e.b.z - e.a.z) * t1 - e.outward.z * (flashT * 0.5);
          const y1 = baseY + roofHeightAt(roof, x1, z1);

          flashBucket.addBeam(
            { x: x0, y: y0 + flashH * 0.5, z: z0 },
            { x: x1, y: y1 + flashH * 0.5, z: z1 },
            flashH,
          );
        }
      }
    }
  }

  // 5. F2 泥金点睛：P1 亭 / P2 阁攒尖顶部精致小宝顶（全画面泥金像素 < 1%）
  if (roof.kind === 'spire') {
    let cx = 0;
    let cz = 0;
    let count = 0;
    for (let qIdx = 0; qIdx < cellQuads.length; qIdx++) {
      const cs = cellQuads[qIdx].corners;
      for (let k = 0; k < 4; k++) {
        cx += cs[k].x;
        cz += cs[k].z;
        count++;
      }
    }
    if (count > 0) {
      cx /= count;
      cz /= count;
      const apexY = baseY + roofHeightAt(roof, cx, cz);
      const r = 0.044;
      const tip: Vec3 = { x: cx, y: apexY + 0.16, z: cz };
      const b0: Vec3 = { x: cx - r, y: apexY - 0.01, z: cz - r };
      const b1: Vec3 = { x: cx + r, y: apexY - 0.01, z: cz - r };
      const b2: Vec3 = { x: cx + r, y: apexY - 0.01, z: cz + r };
      const b3: Vec3 = { x: cx - r, y: apexY - 0.01, z: cz + r };
      addUpwardTri(goldBucket, b0, b1, tip);
      addUpwardTri(goldBucket, b1, b2, tip);
      addUpwardTri(goldBucket, b2, b3, tip);
      addUpwardTri(goldBucket, b3, b0, tip);
    }
  }
}

function buildSupportGeometry(
  sup: Support,
  woodBucket: GeometryBucket,
  stoneBucket: GeometryBucket,
  waterAccentBucket: GeometryBucket,
): void {
  const { topPos, bottomPos, dir } = sup;

  if (sup.kind === 'corbel') {
    // R12 挑楼斜撑：对称双 45 度斜梁撑在主体墙上 + 底板托梁
    const side: Vec3 = { x: -dir.z, y: 0, z: dir.x };
    for (const s of [-0.26, 0.26]) {
      const start: Vec3 = {
        x: bottomPos.x + side.x * s,
        y: bottomPos.y,
        z: bottomPos.z + side.z * s,
      };
      const end: Vec3 = {
        x: topPos.x - dir.x * 0.16 + side.x * s,
        y: topPos.y + 0.02,
        z: topPos.z - dir.z * 0.16 + side.z * s,
      };
      woodBucket.addBeam(start, end, 0.068);
    }
    // 挑楼底板托梁
    woodBucket.addOrientedBox(
      { x: topPos.x, y: topPos.y - 0.025, z: topPos.z },
      side,
      UP,
      dir,
      0.42,
      0.03,
      0.42,
    );
  } else if (sup.kind === 'stilt') {
    // R14 吊脚角点柱（docs/05 4.4）：每条 Support 为单根角点木柱，截面 0.07，落水柱脚下探至 -0.30
    const dropDepth = sup.touchesWater ? Math.min(-0.3, bottomPos.y) : bottomPos.y;
    woodBucket.addBeam(
      { x: topPos.x, y: dropDepth, z: topPos.z },
      { x: topPos.x, y: topPos.y + 0.02, z: topPos.z },
      0.07,
    );
    // 落水柱脚水面处一圈小泡沫/涟漪标记环
    if (sup.touchesWater) {
      const r = 0.085;
      const yRing = 0.016;
      const pts: Vec3[] = [
        { x: topPos.x - r, y: yRing, z: topPos.z - r },
        { x: topPos.x + r, y: yRing, z: topPos.z - r },
        { x: topPos.x + r, y: yRing, z: topPos.z + r },
        { x: topPos.x - r, y: yRing, z: topPos.z + r },
      ];
      for (let i = 0; i < 4; i++) {
        waterAccentBucket.addBeam(pts[i], pts[(i + 1) % 4], 0.018);
      }
    }
  } else {
    // R13 石拱廊桥 (arch_bridge) 与过街楼 (street_arch)：拱券厚 0.12，拱脚落台基或水下 -0.30
    const spanDir = dir;
    const widthDir: Vec3 = { x: -spanDir.z, y: 0, z: spanDir.x };
    const halfSpan = 0.5;
    const halfWidth = 0.44;
    const archRise = Math.max(0.28, topPos.y - bottomPos.y - 0.14);
    const segments = 6;

    // 桥底平托石板
    stoneBucket.addOrientedBox(
      { x: topPos.x, y: topPos.y - 0.04, z: topPos.z },
      spanDir,
      UP,
      widthDir,
      halfSpan,
      0.045,
      halfWidth,
    );

    // 两侧桥墩脚
    const pierBottom = sup.kind === 'arch_bridge' ? -0.3 : bottomPos.y;
    const pierTop = bottomPos.y + archRise * 0.45;
    const pierH = Math.max(0.12, pierTop - pierBottom);
    for (const s of [-1, 1]) {
      stoneBucket.addOrientedBox(
        {
          x: topPos.x + spanDir.x * s * (halfSpan - 0.08),
          y: pierBottom + pierH * 0.5,
          z: topPos.z + spanDir.z * s * (halfSpan - 0.08),
        },
        spanDir,
        UP,
        widthDir,
        0.1,
        pierH * 0.5,
        halfWidth,
      );
    }

    // 半圆石拱券（6 段拱石，拱券厚 0.12 -> 半厚 0.06）
    for (let i = 0; i < segments; i++) {
      const a0 = (i / segments) * Math.PI;
      const a1 = ((i + 1) / segments) * Math.PI;
      const midA = (a0 + a1) * 0.5;
      const rSpan = halfSpan - 0.06;
      const px = topPos.x + spanDir.x * Math.cos(midA) * rSpan;
      const pz = topPos.z + spanDir.z * Math.cos(midA) * rSpan;
      const py = bottomPos.y + Math.sin(midA) * archRise;

      const tX = -Math.sin(midA);
      const tY = Math.cos(midA);
      const tangent: Vec3 = { x: spanDir.x * tX, y: tY, z: spanDir.z * tX };
      const normal: Vec3 = { x: spanDir.x * Math.cos(midA), y: Math.sin(midA), z: spanDir.z * Math.cos(midA) };

      stoneBucket.addOrientedBox(
        { x: px, y: py, z: pz },
        tangent,
        normal,
        widthDir,
        (Math.PI * rSpan) / (segments * 1.85),
        0.06,
        halfWidth * 0.96,
      );
    }
  }
}

interface StiltColumn {
  massId: number;
  vertexId: number;
  x: number;
  z: number;
  bottomY: number;
  topY: number;
  levels: Set<number>;
  touchesWater: boolean;
}

const STILT_BRACE_CELL_INTERVAL = 3;

/**
 * Merge shared corner piles, tie them to floor girders, and brace only exposed bays.
 */
function buildStiltStructure(
  stilts: Support[],
  skeleton: Skeleton,
  grid: IrregularQuadGrid,
  woodBucket: GeometryBucket,
  waterAccentBucket: GeometryBucket,
): void {
  const columns = new Map<string, StiltColumn>();
  const supportedCells = new Map<string, Support>();

  for (const support of stilts) {
    if (support.cornerVertexId === undefined) continue;
    const key = `${support.massId}:${support.cornerVertexId}`;
    const column = columns.get(key);
    if (column) {
      column.bottomY = Math.min(column.bottomY, support.bottomPos.y);
      column.topY = Math.max(column.topY, support.topPos.y);
      column.levels.add(support.level);
      column.touchesWater ||= !!support.touchesWater;
    } else {
      columns.set(key, {
        massId: support.massId,
        vertexId: support.cornerVertexId,
        x: support.topPos.x,
        z: support.topPos.z,
        bottomY: support.bottomPos.y,
        topY: support.topPos.y,
        levels: new Set([support.level]),
        touchesWater: !!support.touchesWater,
      });
    }
    supportedCells.set(`${support.massId}:${support.level}:${support.quadId}`, support);
  }

  const columnAt = (massId: number, vertexId: number) => columns.get(`${massId}:${vertexId}`);
  for (const column of columns.values()) {
    woodBucket.addBeam(
      { x: column.x, y: column.bottomY, z: column.z },
      { x: column.x, y: column.topY + 0.025, z: column.z },
      0.095,
    );
    if (!column.touchesWater) continue;

    const radius = 0.085;
    const y = 0.016;
    const points: Vec3[] = [
      { x: column.x - radius, y, z: column.z - radius },
      { x: column.x + radius, y, z: column.z - radius },
      { x: column.x + radius, y, z: column.z + radius },
      { x: column.x - radius, y, z: column.z + radius },
    ];
    for (let i = 0; i < points.length; i++) {
      waterAccentBucket.addBeam(points[i], points[(i + 1) % points.length], 0.018);
    }
  }

  const girderKeys = new Set<string>();
  const braceKeys = new Set<string>();
  const levelCellsByMass = new Map<number, Map<number, Set<number>>>();
  for (const mass of skeleton.masses) {
    const cellsByLevel = new Map<number, Set<number>>();
    for (const cell of mass.cells) {
      let levelCells = cellsByLevel.get(cell.y);
      if (!levelCells) {
        levelCells = new Set();
        cellsByLevel.set(cell.y, levelCells);
      }
      levelCells.add(cell.quadId);
    }
    levelCellsByMass.set(mass.id, cellsByLevel);
  }

  for (const support of supportedCells.values()) {
    const quad = grid.quads[support.quadId];
    const levelCells = levelCellsByMass.get(support.massId)?.get(support.level);
    if (!quad || !levelCells) continue;

    for (let edgeIdx = 0; edgeIdx < 4; edgeIdx++) {
      const aId = quad.vertIndices[edgeIdx];
      const bId = quad.vertIndices[(edgeIdx + 1) % 4];
      const a = columnAt(support.massId, aId);
      const b = columnAt(support.massId, bId);
      if (!a || !b || !a.levels.has(support.level) || !b.levels.has(support.level)) continue;

      const lowId = Math.min(aId, bId);
      const highId = Math.max(aId, bId);
      const edgeKey = `${support.massId}:${support.level}:${lowId}:${highId}`;
      const topY = support.topPos.y - 0.035;
      const bottomY = Math.max(a.bottomY, b.bottomY, 0.06);
      const span = topY - bottomY;
      if (span < 0.25) continue;

      if (!girderKeys.has(edgeKey)) {
        girderKeys.add(edgeKey);
        woodBucket.addBeam(
          { x: a.x, y: topY, z: a.z },
          { x: b.x, y: topY, z: b.z },
          0.095,
        );
        const tieY = bottomY + span * 0.55;
        woodBucket.addBeam(
          { x: a.x, y: tieY, z: a.z },
          { x: b.x, y: tieY, z: b.z },
          0.055,
        );
      }

      const neighborId = quad.edges[edgeIdx].neighborId;
      if (neighborId !== null && levelCells.has(neighborId)) continue;
      if (
        span < 1.6 ||
        braceKeys.has(edgeKey) ||
        support.quadId % STILT_BRACE_CELL_INTERVAL !== 0
      ) continue;
      braceKeys.add(edgeKey);
      const lowY = bottomY + span * 0.28;
      const highY = topY - span * 0.08;
      woodBucket.addBeam(
        { x: a.x, y: lowY, z: a.z },
        { x: b.x, y: highY, z: b.z },
        0.045,
      );
      woodBucket.addBeam(
        { x: b.x, y: lowY, z: b.z },
        { x: a.x, y: highY, z: a.z },
        0.045,
      );
    }
  }
}

function buildFeatureGeometry(
  feature: Feature,
  massById: Map<number, Mass>,
  woodBucket: GeometryBucket,
  stoneBucket: GeometryBucket,
  roofBucket: GeometryBucket,
  waterAccentBucket: GeometryBucket,
): void {
  const { pos } = feature;

  if (feature.kind === 'pavilion') {
    // R15 亭：四角细木亭柱点缀
    for (const [ox, oz] of [
      [-0.34, -0.34],
      [0.34, -0.34],
      [0.34, 0.34],
      [-0.34, 0.34],
    ]) {
      woodBucket.addBeam(
        { x: pos.x + ox, y: pos.y - 0.88, z: pos.z + oz },
        { x: pos.x + ox, y: pos.y, z: pos.z + oz },
        0.048,
      );
    }
  } else if (feature.kind === 'tower' && feature.massId !== null) {
    // R16 阁：逐层出檐素模腰檐线
    const mass = massById.get(feature.massId);
    if (mass) {
      const spanX = (mass.bounds.max.x - mass.bounds.min.x) * 0.5 + 0.14;
      const spanZ = (mass.bounds.max.z - mass.bounds.min.z) * 0.5 + 0.14;
      for (let i = 0; i < mass.cells.length - 1; i++) {
        const y = mass.bounds.min.y + (i + 1) * 0.88 - 0.02;
        roofBucket.addOrientedBox(
          { x: pos.x, y, z: pos.z },
          { x: 1, y: 0, z: 0 },
          UP,
          { x: 0, y: 0, z: 1 },
          spanX,
          0.032,
          spanZ,
        );
      }
    }
  } else if (feature.kind === 'pond') {
    // R17 池：冬末残荷细梗（绝不放盛开荷花）与水面浮叶轮廓
    waterAccentBucket.addOrientedBox(
      { x: pos.x, y: 0.015, z: pos.z },
      { x: 1, y: 0, z: 0 },
      UP,
      { x: 0, y: 0, z: 1 },
      0.26,
      0.012,
      0.26,
    );
    for (const [ox, oz, h] of [
      [-0.14, -0.1, 0.24],
      [0.12, 0.08, 0.2],
      [0.04, -0.16, 0.17],
    ]) {
      waterAccentBucket.addBeam(
        { x: pos.x + ox, y: 0.01, z: pos.z + oz },
        { x: pos.x + ox * 1.15, y: h, z: pos.z + oz * 0.9 },
        0.018,
      );
    }
  } else if (feature.kind === 'courtyard_yard') {
    // R18 天井院：中庭铺地方砖饰面
    stoneBucket.addOrientedBox(
      { x: pos.x, y: pos.y + 0.018, z: pos.z },
      { x: 1, y: 0, z: 0 },
      UP,
      { x: 0, y: 0, z: 1 },
      0.34,
      0.018,
      0.34,
    );
  } else if (feature.kind === 'staircase' && feature.staircase) {
    const { lower, upper, width, stepCount } = feature.staircase;
    const dx = lower.x - upper.x;
    const dz = lower.z - upper.z;
    const run = Math.hypot(dx, dz);
    if (run < 1e-4 || width <= 0 || stepCount < 1) return;

    const forward: Vec3 = { x: dx / run, y: 0, z: dz / run };
    const right: Vec3 = { x: -forward.z, y: 0, z: forward.x };
    const treadDepth = run / stepCount;
    for (let step = 0; step < stepCount; step++) {
      const t = (step + 0.5) / stepCount;
      woodBucket.addOrientedBox(
        {
          x: lower.x + (upper.x - lower.x) * t,
          y: lower.y + (upper.y - lower.y) * t,
          z: lower.z + (upper.z - lower.z) * t,
        },
        right,
        UP,
        forward,
        width * 0.5,
        0.025,
        treadDepth * 0.58,
      );
    }

    for (const side of [-1, 1]) {
      const railOffset = side * width * 0.42;
      const lowerRail: Vec3 = {
        x: lower.x + right.x * railOffset,
        y: lower.y + 0.28,
        z: lower.z + right.z * railOffset,
      };
      const upperRail: Vec3 = {
        x: upper.x + right.x * railOffset,
        y: upper.y + 0.28,
        z: upper.z + right.z * railOffset,
      };
      woodBucket.addBeam(lowerRail, upperRail, 0.022);

      for (const t of [0, 0.5, 1]) {
        const base: Vec3 = {
          x: lower.x + (upper.x - lower.x) * t + right.x * railOffset,
          y: lower.y + (upper.y - lower.y) * t + 0.04,
          z: lower.z + (upper.z - lower.z) * t + right.z * railOffset,
        };
        woodBucket.addBeam(
          base,
          { x: base.x, y: base.y + 0.24, z: base.z },
          0.018,
        );
      }
    }
  }
}

/**
 * S2 屋顶烟囱几何（严格绑定 R19 Anchor(kind='chimney')，嵌入坡屋面杜绝悬空）：
 * 粉墙砖身 + 黛青砖腰线 + 双坡小瓦帽 + 烟道暗口，写入 woodBucket（mode=0 纯净矿物设色，0 额外 Draw Call）。
 */
function buildChimneyGeometry(
  skeleton: Skeleton,
  propBucket: GeometryBucket,
  openingBucket: GeometryBucket,
): void {
  const right: Vec3 = { x: 1, y: 0, z: 0 };
  const forward: Vec3 = { x: 0, y: 0, z: 1 };
  for (const a of skeleton.anchors) {
    if (a.kind !== 'chimney') continue;
    const x = a.pos.x;
    const y = a.pos.y;
    const z = a.pos.z;
    // 烟囱砖身自坡面内部向上升出至 y + 0.14，确保任意坡度均无缝扎根
    propBucket.setHexColor('#EAE2D3');
    propBucket.addOrientedBox(
      { x, y: y - 0.09, z },
      right,
      UP,
      forward,
      0.088,
      0.23,
      0.088,
    );
    // 顶部青砖线脚与小瓦檐帽
    propBucket.setHexColor('#42535D');
    propBucket.addOrientedBox(
      { x, y: y + 0.135, z },
      right,
      UP,
      forward,
      0.106,
      0.018,
      0.106,
    );
    propBucket.setHexColor('#32414A');
    propBucket.addOrientedBox(
      { x, y: y + 0.188, z },
      right,
      UP,
      forward,
      0.118,
      0.016,
      0.118,
    );
    // 两侧小瓦帽短支墩与烟道暗口
    for (const sx of [-0.072, 0.072]) {
      for (const sz of [-0.072, 0.072]) {
        propBucket.addOrientedBox(
          { x: x + sx, y: y + 0.162, z: z + sz },
          right,
          UP,
          forward,
          0.014,
          0.016,
          0.014,
        );
      }
    }
    openingBucket.setHexColor('#242A2E');
    openingBucket.addOrientedBox(
      { x, y: y + 0.158, z },
      right,
      UP,
      forward,
      0.052,
      0.012,
      0.052,
    );
  }
}

/**
 * 由骨架数据生成搭建模式的「素模外观」（docs/02 第 8 节）：
 * 浅灰白哑光墙体（按色板做低饱和微色偏）、深青灰哑光屋面、浅石灰台基与简洁旧木构件。
 * 采用按材质合并缓冲几何，单次重建控制在数毫秒内，调用 dispose() 释放全部自建资源。
 */
export function buildMiniatureLook(
  skeleton: Skeleton,
  grid: IrregularQuadGrid,
  cellAnims?: ReadonlyMap<string, CellAnimEntry>,
  seed = 20260417,
  options?: MiniatureLookOptions,
): MiniatureLookHandle {
  const group = new THREE.Group();
  group.name = `miniature-skeleton-rev-${skeleton.revision}`;

  const massById = new Map<number, Mass>();
  for (const m of skeleton.masses) {
    massById.set(m.id, m);
  }

  const buckets = {
    plinth: new GeometryBucket(),
    wall_ink: new GeometryBucket(),
    wall_wood: new GeometryBucket(),
    wall_slate: new GeometryBucket(),
    roof: new GeometryBucket(),
    wood: new GeometryBucket(),
    opening: new GeometryBucket(),
    water_accent: new GeometryBucket(),
    gold: new GeometryBucket(64, 96),
    shore_white: new GeometryBucket(256, 384),
    shore_deep: new GeometryBucket(256, 384),
  };
  buckets.plinth.setMaterialInfo(2, 1);
  buckets.wall_ink.setMaterialInfo(3, 2);
  buckets.wall_wood.setMaterialInfo(5, 3);
  buckets.wall_slate.setMaterialInfo(4, 4);
  buckets.roof.setMaterialInfo(1, 5);
  buckets.wood.setMaterialInfo(0, 6);
  buckets.opening.setMaterialInfo(0, 7);
  buckets.water_accent.setMaterialInfo(0, 8);
  buckets.gold.setMaterialInfo(6, 9);
  buckets.shore_white.setMaterialInfo(7, 0);
  buckets.shore_deep.setMaterialInfo(7, 0);
  buckets.water_accent.setHexColor('#5E9E8A');

  const allBuckets = Object.values(buckets);
  const setAllAnim = (entry: CellAnimEntry | undefined) => {
    for (let i = 0; i < allBuckets.length; i++) {
      allBuckets[i].setCellAnim(entry);
    }
  };

  const hasAnims = !!cellAnims && cellAnims.size > 0;
  // 按楼层分组活跃动画列表，供 wall 中点快速 O(k) 匹配（k <= 6）
  const animsByLevel = new Map<number, CellAnimEntry[]>();
  if (hasAnims && cellAnims) {
    for (const [key, entry] of cellAnims) {
      const sep = key.indexOf(',');
      const lv = sep >= 0 ? Number(key.slice(sep + 1)) : 0;
      const arr = animsByLevel.get(lv);
      if (arr) arr.push(entry);
      else animsByLevel.set(lv, [entry]);
    }
  }

  const findWallAnim = (wall: WallSegment): CellAnimEntry | undefined => {
    if (!hasAnims) return undefined;
    const list = animsByLevel.get(wall.level);
    if (!list) return undefined;
    const mx = (wall.a.x + wall.b.x) * 0.5;
    const mz = (wall.a.z + wall.b.z) * 0.5;
    let best: CellAnimEntry | undefined;
    let bestDistSq = 0.78 * 0.78;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      const dx = mx - e.anchor.x;
      const dz = mz - e.anchor.z;
      const d2 = dx * dx + dz * dz;
      // 优先命中新块（mode=1）
      if (d2 < bestDistSq || (best && best.mode === 2 && e.mode === 1 && d2 < 0.85 * 0.85)) {
        bestDistSq = d2;
        best = e;
      }
    }
    return best;
  };

  const findRoofAnim = (roof: RoofPatch): CellAnimEntry | undefined => {
    if (!hasAnims || !cellAnims) return undefined;
    if (roof.cellIds.length !== 1) return undefined;
    return cellAnims.get(`${roof.cellIds[0]},${roof.level}`);
  };

  const getPaletteSpec = (palette: PaletteId | undefined) =>
    PALETTE_CATALOG[normalizePaletteId(palette)];

  const wallBucketForPalette = (palette: PaletteId | undefined): GeometryBucket => {
    const spec = getPaletteSpec(palette);
    const b =
      spec.wallPattern === 'mu'
        ? buckets.wall_wood
        : spec.wallPattern === 'zhuan'
          ? buckets.wall_slate
          : buckets.wall_ink;
    b.setHexColor(spec.wall);
    return b;
  };

  // 1. 台基、河埠头与 F2 岸线留白带
  const occupiedPlinthQuads = new Set<number>();
  for (const m of skeleton.masses) {
    for (const cell of m.cells) {
      if (cell.y === 1) occupiedPlinthQuads.add(cell.quadId);
    }
  }
  for (const plinth of skeleton.plinths) {
    setAllAnim(hasAnims ? cellAnims!.get(`${plinth.quadId},0`) : undefined);
    buildPlinthGeometry(
      plinth,
      occupiedPlinthQuads.has(plinth.quadId),
      buckets.plinth,
      buckets.opening,
      buckets.shore_white,
      buckets.shore_deep,
    );
  }
  setAllAnim(undefined);

  // 按 (massId, level) 索引屋面片供山墙/马头墙统一采样 roofHeightAt
  const roofsByMassLevel = new Map<string, RoofPatch[]>();
  const roofsByLevel = new Map<number, RoofPatch[]>();
  for (const r of skeleton.roofs) {
    const mlKey = `${r.massId}:${r.level}`;
    const arr = roofsByMassLevel.get(mlKey);
    if (arr) arr.push(r);
    else roofsByMassLevel.set(mlKey, [r]);
    const lArr = roofsByLevel.get(r.level);
    if (lArr) lArr.push(r);
    else roofsByLevel.set(r.level, [r]);
  }

  // 2. 墙段、山墙、马头墙与门窗/美人靠（按 12 套色同步设置墙、瓦、木三色）
  for (const wall of skeleton.walls) {
    setAllAnim(findWallAnim(wall));
    const mass = massById.get(wall.massId);
    const spec = getPaletteSpec(mass?.palette);
    const wb = wallBucketForPalette(mass?.palette);
    buckets.roof.setHexColor(spec.roofPrimary);
    buckets.wood.setHexColor(spec.wood);
    const levelRoofs =
      wall.kind === 'party'
        ? (roofsByLevel.get(wall.level) ?? [])
        : (roofsByMassLevel.get(`${wall.massId}:${wall.level}`) ?? []);
    buildWallGeometry(
      wall,
      wb,
      buckets.roof,
      buckets.wood,
      buckets.opening,
      buckets.plinth,
      buckets.water_accent,
      levelRoofs,
    );
  }
  setAllAnim(undefined);

  // 3. 屋面片、P4 露台、T1–T8 檐口、泛水线脚与泥金宝顶（按所属体块套色设瓦色与木栏色）
  for (const roof of skeleton.roofs) {
    setAllAnim(findRoofAnim(roof));
    const mass = massById.get(roof.massId);
    const spec = getPaletteSpec(mass?.palette);
    buckets.roof.setHexColor(spec.roofPrimary);
    buckets.wood.setHexColor(spec.wood);
    buildRoofGeometry(
      roof,
      buckets.roof,
      buckets.plinth,
      buckets.wood,
      buckets.water_accent,
      buckets.gold,
      wallBucketForPalette,
    );
  }
  setAllAnim(undefined);

  // 4. 挑楼斜撑、吊脚角点柱（含柱间横枋/交叉斜撑）、石拱廊桥与过街楼
  const stilts: Support[] = [];
  for (const sup of skeleton.supports) {
    setAllAnim(hasAnims ? cellAnims!.get(`${sup.quadId},${sup.level}`) : undefined);
    buckets.wood.setHexColor('#514238');
    if (sup.kind === 'stilt') {
      stilts.push(sup);
    } else {
      buildSupportGeometry(sup, buckets.wood, buckets.plinth, buckets.water_accent);
    }
  }
  setAllAnim(undefined);
  buckets.wood.setHexColor('#5C4638');
  buildStiltStructure(stilts, skeleton, grid, buckets.wood, buckets.water_accent);

  // 5. 亭、阁、池、天井院特征补强
  for (const feature of skeleton.features) {
    const mass = feature.massId !== null ? massById.get(feature.massId) : undefined;
    const spec = getPaletteSpec(mass?.palette);
    buckets.wood.setHexColor(spec.wood);
    buckets.roof.setHexColor(spec.roofPrimary);
    buildFeatureGeometry(
      feature,
      massById,
      buckets.wood,
      buckets.plinth,
      buckets.roof,
      buckets.water_accent,
    );
  }

  // 6. J3 V 组竖向转角细节：一层凸角抱角石（V2）与凹角阴角线（V3）
  if (skeleton.corners) {
    for (const corner of skeleton.corners) {
      if (corner.level < 1) continue;
      if (corner.vClass === 'V2' && corner.level === 1) {
        // 一层凸角在勒脚高度做抱角石（高 0.14，截面 0.068）
        buckets.plinth.addOrientedBox(
          { x: corner.pos.x, y: corner.pos.y + 0.07, z: corner.pos.z },
          { x: 1, y: 0, z: 0 },
          UP,
          { x: 0, y: 0, z: 1 },
          0.036,
          0.07,
          0.036,
        );
      } else if (corner.vClass === 'V3') {
        // 凹角竖向细深色阴角线，强化立体转折层次
        buckets.opening.addBeam(
          { x: corner.pos.x, y: corner.pos.y, z: corner.pos.z },
          { x: corner.pos.x, y: corner.pos.y + LAYER_HEIGHT, z: corner.pos.z },
          0.024,
        );
      }
    }
  }

  // 7. B8/S2/S6 生活自生细节与屋顶烟囱（全部进入既有合并桶，0 新增 Draw Calls）
  buildChimneyGeometry(skeleton, buckets.wood, buckets.opening);
  const lifeProps = options?.lifeProps ? [...options.lifeProps] : evaluateLifeProps(skeleton, seed);
  buildLifePropsGeometry(
    lifeProps,
    buckets.plinth,
    buckets.wood,
    buckets.roof,
    buckets.wall_ink,
    buckets.opening,
    buckets.water_accent,
    options?.propSprouts,
  );
  if (options?.voxels && options.voxels.size > 0) {
    buildPlayerCraftedDetails(
      skeleton,
      grid,
      options.voxels,
      buckets.plinth,
      buckets.wood,
      buckets.wall_ink,
      buckets.opening,
      buckets.water_accent,
      seed,
    );
  }

  const createdGeometries: THREE.BufferGeometry[] = [];
  const createdMaterials: THREE.Material[] = [];

  const opaqueFrontMat = createMineralPigmentMaterial(false, false);
  const opaqueDoubleMat = createMineralPigmentMaterial(true, false);
  const shoreMat = createMineralPigmentMaterial(false, true);
  createdMaterials.push(opaqueFrontMat, opaqueDoubleMat, shoreMat);

  const addBucketMesh = (
    name: string,
    bucket: GeometryBucket,
    mat: THREE.Material,
    categoryId: number,
    skipGBuffer = false,
  ): THREE.Mesh | null => {
    const geom = bucket.toBufferGeometry();
    if (!geom) return null;
    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = name;
    mesh.userData.inkCategoryId = categoryId;
    if (skipGBuffer) {
      mesh.userData.inkSkipGBuffer = true;
      mesh.renderOrder = 3;
    }
    mesh.castShadow = !skipGBuffer;
    mesh.receiveShadow = !skipGBuffer;
    group.add(mesh);
    createdGeometries.push(geom);
    return mesh;
  };

  // 合并岸线留白 + 深水岸带为单个透明批次（0 墨线 G-Buffer，renderOrder = 3）
  const shoreMerged = new GeometryBucket(512, 768);
  shoreMerged.appendFrom(buckets.shore_white, 0xebe4d2);
  shoreMerged.appendFrom(buckets.shore_deep, 0x53847d);

  // 构建单批次倒影缓冲（合并全部不透明建筑，供 reflectionGroup 以 1 Draw Call 渲染）
  const reflectionMerged = new GeometryBucket(4096, 6144);

  if (options?.batched) {
    const opaqueFront = new GeometryBucket(4096, 6144);
    opaqueFront.appendFrom(buckets.plinth, 0xb8c0bc);
    opaqueFront.appendFrom(buckets.wall_ink);
    opaqueFront.appendFrom(buckets.wall_wood);
    opaqueFront.appendFrom(buckets.wall_slate);
    opaqueFront.appendFrom(buckets.wood);
    opaqueFront.appendFrom(buckets.opening, 0x2f4a62);
    opaqueFront.appendFrom(buckets.water_accent);

    const opaqueDouble = new GeometryBucket(2048, 3072);
    opaqueDouble.appendFrom(buckets.roof);
    opaqueDouble.appendFrom(buckets.gold, 0xc9a24b);

    addBucketMesh('miniature-opaque-front', opaqueFront, opaqueFrontMat, 1, false);
    addBucketMesh('miniature-opaque-double', opaqueDouble, opaqueDoubleMat, 5, false);
    addBucketMesh('miniature-shore', shoreMerged, shoreMat, 0, true);

    reflectionMerged.appendFrom(opaqueFront);
    reflectionMerged.appendFrom(opaqueDouble);
  } else {
    const plinthFinal = new GeometryBucket(1024, 1536);
    plinthFinal.appendFrom(buckets.plinth, 0xb8c0bc);

    const wallFinal = new GeometryBucket(2048, 3072);
    wallFinal.appendFrom(buckets.wall_ink);
    wallFinal.appendFrom(buckets.wall_wood);
    wallFinal.appendFrom(buckets.wall_slate);

    const woodFinal = new GeometryBucket(2048, 3072);
    woodFinal.appendFrom(buckets.wood);
    woodFinal.appendFrom(buckets.opening, 0x2f4a62);
    woodFinal.appendFrom(buckets.water_accent);
    woodFinal.appendFrom(buckets.gold, 0xc9a24b);

    addBucketMesh('miniature-plinth', plinthFinal, opaqueFrontMat, 1, false);
    addBucketMesh('miniature-wall', wallFinal, opaqueFrontMat, 2, false);
    addBucketMesh('miniature-roof', buckets.roof, opaqueDoubleMat, 5, false);
    addBucketMesh('miniature-wood', woodFinal, opaqueDoubleMat, 6, false);
    addBucketMesh('miniature-shore', shoreMerged, shoreMat, 0, true);

    reflectionMerged.appendFrom(plinthFinal);
    reflectionMerged.appendFrom(wallFinal);
    reflectionMerged.appendFrom(buckets.roof);
    reflectionMerged.appendFrom(woodFinal);
  }

  let reflectionMesh: THREE.Mesh | null = null;
  const reflectionGeom = reflectionMerged.toBufferGeometry();
  if (reflectionGeom) {
    reflectionMesh = new THREE.Mesh(reflectionGeom, opaqueDoubleMat);
    reflectionMesh.name = 'miniature-reflection';
    reflectionMesh.castShadow = false;
    reflectionMesh.receiveShadow = false;
    reflectionMesh.renderOrder = 1;
    createdGeometries.push(reflectionGeom);
  }

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const g of createdGeometries) {
      g.dispose();
    }
    for (const m of createdMaterials) {
      m.dispose();
    }
    group.clear();
  };

  return { group, reflectionMesh, dispose };
}

/**
 * B8 生活细节几何构造器（全部写入既有合并桶，0 新增 Draw Calls，宋代青绿界画设色）：
 * 石栏杆、盆栽、青绿小树、石灯、乌篷小船、青釉水缸、晾衣杆、江南木条凳。
 */
function buildLifePropsGeometry(
  props: LifeProp[],
  plinthBucket: GeometryBucket,
  woodBucket: GeometryBucket,
  roofBucket: GeometryBucket,
  wallBucket: GeometryBucket,
  openingBucket: GeometryBucket,
  foliageBucket: GeometryBucket,
  propSprouts?: ReadonlyMap<string, number>,
): void {
  const foliageTones = ['#5B967D', '#4A826A', '#71A68B'];
  const allPropBuckets = [
    plinthBucket,
    woodBucket,
    roofBucket,
    wallBucket,
    openingBucket,
    foliageBucket,
  ];

  for (const prop of props) {
    const s = prop.scale;
    const p = prop.pos;
    const fwd = prop.dir;
    const right: Vec3 = { x: -fwd.z, y: 0, z: fwd.x };
    const sproutStart = propSprouts?.get(lifePropKey(prop));
    const sproutAnchor: Vec3 = { x: p.x, y: prop.supportY, z: p.z };
    if (sproutStart !== undefined) {
      for (const b of allPropBuckets) b.setPropSprout(sproutAnchor, sproutStart, false);
    } else {
      for (const b of allPropBuckets) b.setCellAnim(undefined);
    }

    if (prop.kind === 'stone_railing' && prop.a && prop.b) {
      const ax = prop.a.x;
      const ay = prop.a.y;
      const az = prop.a.z;
      const bx = prop.b.x;
      const by = prop.b.y;
      const bz = prop.b.z;
      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz);
      if (len < 0.25) continue;
      const dirX = dx / len;
      const dirZ = dz / len;
      const segRight: Vec3 = { x: dirX, y: 0, z: dirZ };
      const segOut: Vec3 = { x: -dirZ, y: 0, z: dirX };

      plinthBucket.setHexColor('#F5F7F5');
      // 两端望柱（高 0.23）+ 柱头小莲瓣
      for (const t of [0.06, 0.94]) {
        const px = ax + dx * t;
        const pz = az + dz * t;
        plinthBucket.addOrientedBox(
          { x: px, y: ay + 0.115, z: pz },
          segRight,
          UP,
          segOut,
          0.026,
          0.115,
          0.026,
        );
        plinthBucket.addOrientedBox(
          { x: px, y: ay + 0.245, z: pz },
          segRight,
          UP,
          segOut,
          0.032,
          0.018,
          0.032,
        );
      }
      // 中间寻杖横梁与底部地栿
      const mx = (ax + bx) * 0.5;
      const mz = (az + bz) * 0.5;
      plinthBucket.addOrientedBox(
        { x: mx, y: ay + 0.195, z: mz },
        segRight,
        UP,
        segOut,
        len * 0.46,
        0.02,
        0.02,
      );
      plinthBucket.addOrientedBox(
        { x: mx, y: ay + 0.04, z: mz },
        segRight,
        UP,
        segOut,
        len * 0.46,
        0.022,
        0.022,
      );
      // 栏板短立柱
      const midCount = Math.max(1, Math.floor(len / 0.36));
      for (let k = 1; k <= midCount; k++) {
        const frac = k / (midCount + 1);
        plinthBucket.addOrientedBox(
          { x: ax + dx * frac, y: ay + 0.115, z: az + dz * frac },
          segRight,
          UP,
          segOut,
          0.015,
          0.075,
          0.015,
        );
      }
    } else if (prop.kind === 'potted_plant') {
      // 赭石陶盆（严落台基面）+ 两层石绿团簇枝叶
      woodBucket.setHexColor(prop.variant === 0 ? '#8C5338' : '#734B36');
      woodBucket.addOrientedBox(
        { x: p.x, y: p.y + 0.07 * s, z: p.z },
        right,
        UP,
        fwd,
        0.085 * s,
        0.07 * s,
        0.085 * s,
      );
      woodBucket.addOrientedBox(
        { x: p.x, y: p.y + 0.145 * s, z: p.z },
        right,
        UP,
        fwd,
        0.098 * s,
        0.014 * s,
        0.098 * s,
      );
      foliageBucket.setHexColor(foliageTones[prop.variant % foliageTones.length]);
      foliageBucket.addOrientedBox(
        { x: p.x, y: p.y + 0.24 * s, z: p.z },
        right,
        UP,
        fwd,
        0.115 * s,
        0.095 * s,
        0.115 * s,
      );
      foliageBucket.setHexColor(foliageTones[(prop.variant + 1) % foliageTones.length]);
      foliageBucket.addOrientedBox(
        { x: p.x + fwd.x * 0.025 * s, y: p.y + 0.34 * s, z: p.z + fwd.z * 0.025 * s },
        right,
        UP,
        fwd,
        0.075 * s,
        0.065 * s,
        0.075 * s,
      );
    } else if (prop.kind === 'courtyard_tree') {
      // 宋画青绿庭院小树：石圈树池 + 赭褐微曲主干 + 三层错落石绿团簇树冠
      plinthBucket.setHexColor('#AEB6B2');
      plinthBucket.addOrientedBox(
        { x: p.x, y: p.y + 0.03 * s, z: p.z },
        right,
        UP,
        fwd,
        0.14 * s,
        0.03 * s,
        0.14 * s,
      );
      woodBucket.setHexColor('#5D3E2D');
      woodBucket.addBeam(
        { x: p.x, y: p.y + 0.04 * s, z: p.z },
        { x: p.x + fwd.x * 0.04 * s, y: p.y + 0.42 * s, z: p.z + fwd.z * 0.04 * s },
        0.042 * s,
      );
      woodBucket.addBeam(
        { x: p.x + fwd.x * 0.03 * s, y: p.y + 0.32 * s, z: p.z + fwd.z * 0.03 * s },
        { x: p.x - right.x * 0.14 * s, y: p.y + 0.50 * s, z: p.z - right.z * 0.14 * s },
        0.026 * s,
      );
      // 底层浓石绿冠
      foliageBucket.setHexColor(foliageTones[1]);
      foliageBucket.addOrientedBox(
        { x: p.x - right.x * 0.08 * s, y: p.y + 0.52 * s, z: p.z - right.z * 0.08 * s },
        right,
        UP,
        fwd,
        0.22 * s,
        0.11 * s,
        0.19 * s,
      );
      // 中层主石绿冠
      foliageBucket.setHexColor(foliageTones[0]);
      foliageBucket.addOrientedBox(
        { x: p.x + fwd.x * 0.05 * s, y: p.y + 0.64 * s, z: p.z + fwd.z * 0.05 * s },
        right,
        UP,
        fwd,
        0.24 * s,
        0.13 * s,
        0.22 * s,
      );
      // 顶层亮石绿冠
      foliageBucket.setHexColor(foliageTones[2]);
      foliageBucket.addOrientedBox(
        { x: p.x + right.x * 0.06 * s, y: p.y + 0.78 * s, z: p.z + right.z * 0.06 * s },
        right,
        UP,
        fwd,
        0.15 * s,
        0.09 * s,
        0.15 * s,
      );
    } else if (prop.kind === 'stone_lantern') {
      // 江南河埠头石灯：方座 + 细柱 + 暖纸灯室 + 四角小石帽
      plinthBucket.setHexColor('#F0F2EE');
      plinthBucket.addOrientedBox(
        { x: p.x, y: p.y + 0.035 * s, z: p.z },
        right,
        UP,
        fwd,
        0.085 * s,
        0.035 * s,
        0.085 * s,
      );
      plinthBucket.addOrientedBox(
        { x: p.x, y: p.y + 0.19 * s, z: p.z },
        right,
        UP,
        fwd,
        0.035 * s,
        0.12 * s,
        0.035 * s,
      );
      wallBucket.setHexColor('#F4E5C0');
      wallBucket.addOrientedBox(
        { x: p.x, y: p.y + 0.36 * s, z: p.z },
        right,
        UP,
        fwd,
        0.058 * s,
        0.055 * s,
        0.058 * s,
      );
      plinthBucket.addOrientedBox(
        { x: p.x, y: p.y + 0.44 * s, z: p.z },
        right,
        UP,
        fwd,
        0.105 * s,
        0.025 * s,
        0.105 * s,
      );
      plinthBucket.addOrientedBox(
        { x: p.x, y: p.y + 0.48 * s, z: p.z },
        right,
        UP,
        fwd,
        0.045 * s,
        0.02 * s,
        0.045 * s,
      );
    } else if (prop.kind === 'boat') {
      // 江南乌篷小船（船底 y = -0.02..0.06 吃水贴水面，绝不悬空）
      woodBucket.setHexColor('#63432E');
      // 船身主段与微翘船头船尾
      woodBucket.addOrientedBox(
        { x: p.x, y: p.y + 0.035 * s, z: p.z },
        fwd,
        UP,
        right,
        0.42 * s,
        0.055 * s,
        0.145 * s,
      );
      woodBucket.addOrientedBox(
        { x: p.x + fwd.x * 0.46 * s, y: p.y + 0.065 * s, z: p.z + fwd.z * 0.46 * s },
        fwd,
        UP,
        right,
        0.11 * s,
        0.045 * s,
        0.085 * s,
      );
      woodBucket.addOrientedBox(
        { x: p.x - fwd.x * 0.46 * s, y: p.y + 0.065 * s, z: p.z - fwd.z * 0.46 * s },
        fwd,
        UP,
        right,
        0.11 * s,
        0.045 * s,
        0.085 * s,
      );
      // Interior floor, raised gunwales and cross-benches make the hull read as a boat, not a box.
      woodBucket.setHexColor('#493427');
      woodBucket.addOrientedBox(
        { x: p.x, y: p.y + 0.092 * s, z: p.z },
        fwd,
        UP,
        right,
        0.31 * s,
        0.012 * s,
        0.095 * s,
      );
      woodBucket.setHexColor('#79543A');
      for (const side of [-1, 1]) {
        woodBucket.addOrientedBox(
          {
            x: p.x + right.x * side * 0.132 * s,
            y: p.y + 0.105 * s,
            z: p.z + right.z * side * 0.132 * s,
          },
          fwd,
          UP,
          right,
          0.37 * s,
          0.018 * s,
          0.014 * s,
        );
      }
      for (const station of [-0.19, 0.19]) {
        woodBucket.addOrientedBox(
          {
            x: p.x + fwd.x * station * s,
            y: p.y + 0.12 * s,
            z: p.z + fwd.z * station * s,
          },
          right,
          UP,
          fwd,
          0.115 * s,
          0.014 * s,
          0.018 * s,
        );
      }
      // Narrow plank seams and a pair of oars give the shallow hull a hand-built finish.
      woodBucket.setHexColor('#3E3028');
      for (const side of [-0.055, 0, 0.055]) {
        const x = p.x + right.x * side * s;
        const z = p.z + right.z * side * s;
        woodBucket.addBeam(
          { x: x - fwd.x * 0.28 * s, y: p.y + 0.108 * s, z: z - fwd.z * 0.28 * s },
          { x: x + fwd.x * 0.28 * s, y: p.y + 0.108 * s, z: z + fwd.z * 0.28 * s },
          0.006 * s,
        );
      }
      woodBucket.setHexColor('#76533A');
      for (const side of [-1, 1]) {
        const handleStart = {
          x: p.x + right.x * side * 0.1 * s - fwd.x * 0.04 * s,
          y: p.y + 0.14 * s,
          z: p.z + right.z * side * 0.1 * s - fwd.z * 0.04 * s,
        };
        const handleEnd = {
          x: p.x + right.x * side * 0.28 * s + fwd.x * 0.13 * s,
          y: p.y + 0.09 * s,
          z: p.z + right.z * side * 0.28 * s + fwd.z * 0.13 * s,
        };
        woodBucket.addBeam(handleStart, handleEnd, 0.009 * s);
      }
      // 乌篷拱顶（两层错叠模拟竹篷弧度）
      roofBucket.setHexColor('#30414A');
      roofBucket.addOrientedBox(
        { x: p.x - fwd.x * 0.03 * s, y: p.y + 0.16 * s, z: p.z - fwd.z * 0.03 * s },
        fwd,
        UP,
        right,
        0.22 * s,
        0.085 * s,
        0.135 * s,
      );
      roofBucket.addOrientedBox(
        { x: p.x - fwd.x * 0.03 * s, y: p.y + 0.245 * s, z: p.z - fwd.z * 0.03 * s },
        fwd,
        UP,
        right,
        0.21 * s,
        0.025 * s,
        0.095 * s,
      );
      // Three segmented hoops form a faceted canopy silhouette with visible bamboo ribs.
      woodBucket.setHexColor('#684A35');
      for (const station of [-0.15, 0, 0.12]) {
        for (let segment = 0; segment < 4; segment++) {
          const sideA = -0.12 + segment * 0.06;
          const sideB = sideA + 0.06;
          const riseA = 0.225 + (0.12 - Math.abs(sideA)) * 0.42;
          const riseB = 0.225 + (0.12 - Math.abs(sideB)) * 0.42;
          woodBucket.addBeam(
            {
              x: p.x + fwd.x * station * s + right.x * sideA * s,
              y: p.y + riseA * s,
              z: p.z + fwd.z * station * s + right.z * sideA * s,
            },
            {
              x: p.x + fwd.x * station * s + right.x * sideB * s,
              y: p.y + riseB * s,
              z: p.z + fwd.z * station * s + right.z * sideB * s,
            },
            0.009 * s,
          );
        }
      }
      roofBucket.setHexColor('#283940');
      for (const side of [-1, 1]) {
        roofBucket.addOrientedBox(
          {
            x: p.x + right.x * side * 0.125 * s - fwd.x * 0.03 * s,
            y: p.y + 0.205 * s,
            z: p.z + right.z * side * 0.125 * s - fwd.z * 0.03 * s,
          },
          fwd,
          UP,
          right,
          0.19 * s,
          0.012 * s,
          0.012 * s,
        );
      }
    } else if (prop.kind === 'potted_plum') {
      // S2 青釉盆梅（对照 AI_C13_alley / AI_C20_props_sheet）：青釉陶盆 + 曲折墨梅干枝 + 浅粉/绢白梅朵
      foliageBucket.setHexColor(prop.variant === 1 ? '#5F8482' : '#6D938E');
      foliageBucket.addOrientedBox(
        { x: p.x, y: p.y + 0.065 * s, z: p.z },
        right,
        UP,
        fwd,
        0.095 * s,
        0.065 * s,
        0.095 * s,
      );
      foliageBucket.setHexColor('#84AAA4');
      foliageBucket.addOrientedBox(
        { x: p.x, y: p.y + 0.135 * s, z: p.z },
        right,
        UP,
        fwd,
        0.108 * s,
        0.015 * s,
        0.108 * s,
      );
      woodBucket.setHexColor('#4A392E');
      woodBucket.addOrientedBox(
        { x: p.x, y: p.y + 0.142 * s, z: p.z },
        right,
        UP,
        fwd,
        0.082 * s,
        0.009 * s,
        0.082 * s,
      );
      // 苍劲曲折墨褐梅干与斜逸花枝
      woodBucket.setHexColor('#382C25');
      const trunkMid: Vec3 = {
        x: p.x + right.x * 0.03 * s + fwd.x * 0.02 * s,
        y: p.y + 0.28 * s,
        z: p.z + right.z * 0.03 * s + fwd.z * 0.02 * s,
      };
      const trunkTop: Vec3 = {
        x: p.x - right.x * 0.045 * s + fwd.x * 0.035 * s,
        y: p.y + 0.42 * s,
        z: p.z - right.z * 0.045 * s + fwd.z * 0.035 * s,
      };
      const branchA: Vec3 = {
        x: p.x + right.x * 0.14 * s - fwd.x * 0.03 * s,
        y: p.y + 0.37 * s,
        z: p.z + right.z * 0.14 * s - fwd.z * 0.03 * s,
      };
      const branchB: Vec3 = {
        x: p.x - right.x * 0.13 * s + fwd.x * 0.06 * s,
        y: p.y + 0.47 * s,
        z: p.z - right.z * 0.13 * s + fwd.z * 0.06 * s,
      };
      const branchC: Vec3 = {
        x: p.x + right.x * 0.04 * s + fwd.x * 0.11 * s,
        y: p.y + 0.50 * s,
        z: p.z + right.z * 0.04 * s + fwd.z * 0.11 * s,
      };
      woodBucket.addBeam({ x: p.x, y: p.y + 0.14 * s, z: p.z }, trunkMid, 0.024 * s);
      woodBucket.addBeam(trunkMid, trunkTop, 0.018 * s);
      woodBucket.addBeam(trunkMid, branchA, 0.014 * s);
      woodBucket.addBeam(trunkTop, branchB, 0.012 * s);
      woodBucket.addBeam(trunkTop, branchC, 0.012 * s);

      // 淡粉/绯白梅花簇（贴枝梢错落点染）
      const blossomPalette =
        prop.variant === 2 ? ['#F5ECE8', '#E9C1C6', '#F8F2EE'] : ['#F2DCE0', '#E4ACB6', '#F6ECE9'];
      const blossomSpots: Array<{ pt: Vec3; r: number; col: string }> = [
        { pt: branchA, r: 0.048, col: blossomPalette[0] },
        { pt: branchB, r: 0.052, col: blossomPalette[1] },
        { pt: branchC, r: 0.045, col: blossomPalette[2] },
        {
          pt: {
            x: (trunkTop.x + branchB.x) * 0.5,
            y: trunkTop.y + 0.03 * s,
            z: (trunkTop.z + branchB.z) * 0.5,
          },
          r: 0.042,
          col: blossomPalette[0],
        },
        {
          pt: {
            x: (trunkMid.x + branchA.x) * 0.55,
            y: trunkMid.y + 0.06 * s,
            z: (trunkMid.z + branchA.z) * 0.55,
          },
          r: 0.036,
          col: blossomPalette[1],
        },
      ];
      for (const b of blossomSpots) {
        woodBucket.setHexColor(b.col);
        woodBucket.addOrientedBox(
          b.pt,
          right,
          UP,
          fwd,
          b.r * s,
          b.r * 0.78 * s,
          b.r * s,
        );
      }
    } else if (prop.kind === 'water_jar') {
      // S2 堆叠坛罐（对照 AI_C13_alley / AI_C20_props_sheet）：收底鼓腹陶缸/酱釉坛 + 扎口素布盖
      const addJar = (cx: number, cy: number, cz: number, rad: number, h: number, glaze: string) => {
        // 收口底座 + 鼓腹罐身 + 缩颈
        woodBucket.setHexColor(glaze);
        woodBucket.addOrientedBox(
          { x: cx, y: cy + h * 0.14, z: cz },
          right,
          UP,
          fwd,
          rad * 0.76,
          h * 0.14,
          rad * 0.76,
        );
        woodBucket.addOrientedBox(
          { x: cx, y: cy + h * 0.52, z: cz },
          right,
          UP,
          fwd,
          rad,
          h * 0.32,
          rad,
        );
        woodBucket.addOrientedBox(
          { x: cx, y: cy + h * 0.86, z: cz },
          right,
          UP,
          fwd,
          rad * 0.68,
          h * 0.09,
          rad * 0.68,
        );
        // 坛口深色麻绳圈与浅米白扎口布盖
        woodBucket.setHexColor('#4A3628');
        woodBucket.addOrientedBox(
          { x: cx, y: cy + h * 0.91, z: cz },
          right,
          UP,
          fwd,
          rad * 0.74,
          h * 0.035,
          rad * 0.74,
        );
        woodBucket.setHexColor('#E8E0CC');
        woodBucket.addOrientedBox(
          { x: cx, y: cy + h * 0.97, z: cz },
          right,
          UP,
          fwd,
          rad * 0.78,
          h * 0.045,
          rad * 0.78,
        );
      };
      const primaryGlaze = prop.variant === 0 ? '#81593E' : prop.variant === 1 ? '#5D807E' : '#73533D';
      const secondaryGlaze = prop.variant === 1 ? '#875F43' : '#587A7A';
      // 主大坛
      addJar(p.x - right.x * 0.055 * s, p.y, p.z - right.z * 0.055 * s, 0.092 * s, 0.24 * s, primaryGlaze);
      // 侧旁中坛
      addJar(
        p.x + right.x * 0.11 * s + fwd.x * 0.03 * s,
        p.y,
        p.z + right.z * 0.11 * s + fwd.z * 0.03 * s,
        0.072 * s,
        0.18 * s,
        secondaryGlaze,
      );
      // 变体 2 在主坛旁再叠放一小酱坛，丰富高低轮廓
      if (prop.variant !== 1) {
        addJar(
          p.x + right.x * 0.02 * s - fwd.x * 0.03 * s,
          p.y + 0.24 * s,
          p.z + right.z * 0.02 * s - fwd.z * 0.03 * s,
          0.056 * s,
          0.135 * s,
          '#91684A',
        );
      }
    } else if (prop.kind === 'bamboo_chair') {
      // S2 江南竹椅（对照 AI_C13_alley / AI_C20_props_sheet）：细竹四腿、横撑、竹条坐面、扶手与斜靠背
      const bambooMain = prop.variant === 0 ? '#B79864' : prop.variant === 1 ? '#A98A58' : '#C0A26E';
      const bambooDark = '#8E7144';
      const seatY = p.y + 0.165 * s;
      const hw = 0.135 * s;
      const hd = 0.125 * s;

      // 四根竹椅腿（后腿上延成靠背立柱）
      woodBucket.setHexColor(bambooMain);
      for (const sx of [-1, 1]) {
        // 前腿（延至扶手高 0.26）
        woodBucket.addOrientedBox(
          {
            x: p.x + right.x * sx * hw + fwd.x * hd,
            y: p.y + 0.13 * s,
            z: p.z + right.z * sx * hw + fwd.z * hd,
          },
          right,
          UP,
          fwd,
          0.013 * s,
          0.13 * s,
          0.013 * s,
        );
        // 后腿 + 微倾靠背主杆（底在 p.y，顶至 p.y + 0.40）
        woodBucket.addBeam(
          {
            x: p.x + right.x * sx * hw - fwd.x * hd,
            y: p.y,
            z: p.z + right.z * sx * hw - fwd.z * hd,
          },
          {
            x: p.x + right.x * sx * hw - fwd.x * (hd + 0.035 * s),
            y: p.y + 0.40 * s,
            z: p.z + right.z * sx * hw - fwd.z * (hd + 0.035 * s),
          },
          0.014 * s,
        );
        // 两侧扶手与下部侧撑
        woodBucket.addBeam(
          {
            x: p.x + right.x * sx * hw + fwd.x * hd,
            y: p.y + 0.255 * s,
            z: p.z + right.z * sx * hw + fwd.z * hd,
          },
          {
            x: p.x + right.x * sx * hw - fwd.x * (hd + 0.018 * s),
            y: p.y + 0.265 * s,
            z: p.z + right.z * sx * hw - fwd.z * (hd + 0.018 * s),
          },
          0.013 * s,
        );
        woodBucket.addOrientedBox(
          {
            x: p.x + right.x * sx * hw,
            y: p.y + 0.065 * s,
            z: p.z + right.z * sx * hw,
          },
          right,
          UP,
          fwd,
          0.01 * s,
          0.01 * s,
          hd,
        );
      }
      // 前后底横撑与靠背顶横梁
      woodBucket.setHexColor(bambooDark);
      woodBucket.addOrientedBox(
        { x: p.x + fwd.x * hd, y: p.y + 0.075 * s, z: p.z + fwd.z * hd },
        right,
        UP,
        fwd,
        hw,
        0.01 * s,
        0.01 * s,
      );
      woodBucket.addOrientedBox(
        { x: p.x - fwd.x * hd, y: p.y + 0.075 * s, z: p.z - fwd.z * hd },
        right,
        UP,
        fwd,
        hw,
        0.01 * s,
        0.01 * s,
      );
      // 竹条坐面（3 根并列细板）
      woodBucket.setHexColor(bambooMain);
      for (const sd of [-0.075, 0, 0.075]) {
        woodBucket.addOrientedBox(
          { x: p.x + fwd.x * sd * s, y: seatY, z: p.z + fwd.z * sd * s },
          right,
          UP,
          fwd,
          hw * 0.96,
          0.012 * s,
          0.026 * s,
        );
      }
      // 靠背两条横竹板
      for (const frac of [0.68, 0.92]) {
        const by = p.y + frac * 0.40 * s;
        const bBack = hd + frac * 0.035 * s;
        woodBucket.addOrientedBox(
          { x: p.x - fwd.x * bBack, y: by, z: p.z - fwd.z * bBack },
          right,
          UP,
          fwd,
          hw * 0.96,
          0.018 * s,
          0.01 * s,
        );
      }
    } else if (prop.kind === 'drying_rack') {
      // S2 微风晾衣（对照 AI_C13_alley / AI_C20_props_sheet）：
      // 1) window_pole：巷子窗外竹挑竿 + 蓝印花布/素白衣衫（顶点着色器微风轻摆）
      // 2) terrace / street_wall：露台或街边落地竹晾衣架 + 多幅错落微风衣布
      const phase = prop.phase ?? 0;
      const clothPalette = [
        ['#3B6684', '#EFE8D8', '#8FA99E'],
        ['#EFE8D8', '#446F8C', '#C7B69A'],
        ['#4A7490', '#D9DFD8', '#B87B5E'],
      ][prop.variant % 3];

      if (prop.placement === 'window_pole') {
        const poleOut = 0.28 * s;
        const poleCenter: Vec3 = {
          x: p.x + fwd.x * poleOut,
          y: p.y,
          z: p.z + fwd.z * poleOut,
        };
        // 窗台两侧外伸竹支架与水平挑竿
        woodBucket.setHexColor('#A48758');
        for (const side of [-0.21, 0.21]) {
          woodBucket.addBeam(
            { x: p.x + right.x * side * s, y: p.y - 0.05 * s, z: p.z + right.z * side * s },
            { x: poleCenter.x + right.x * side * s, y: p.y, z: poleCenter.z + right.z * side * s },
            0.012 * s,
          );
        }
        woodBucket.setHexColor('#B89A68');
        woodBucket.addOrientedBox(
          poleCenter,
          right,
          UP,
          fwd,
          0.31 * s,
          0.012 * s,
          0.012 * s,
        );

        // 垂挂蓝印花布与素白短衫（绑定微风摆动 mode = 3，锚点在竿高 p.y）
        const cloth1Anchor: Vec3 = {
          x: poleCenter.x - right.x * 0.09 * s,
          y: p.y,
          z: poleCenter.z - right.z * 0.09 * s,
        };
        if (sproutStart !== undefined) woodBucket.setPropSprout(cloth1Anchor, sproutStart, true);
        else woodBucket.setWindSway(cloth1Anchor, phase);
        woodBucket.setHexColor(clothPalette[0]);
        woodBucket.addOrientedBox(
          { x: cloth1Anchor.x, y: p.y - 0.145 * s, z: cloth1Anchor.z },
          right,
          UP,
          fwd,
          0.115 * s,
          0.14 * s,
          0.01 * s,
        );
        // 蓝印花布底端素白织带纹
        woodBucket.setHexColor('#EAE4D4');
        woodBucket.addOrientedBox(
          { x: cloth1Anchor.x, y: p.y - 0.235 * s, z: cloth1Anchor.z },
          right,
          UP,
          fwd,
          0.116 * s,
          0.022 * s,
          0.012 * s,
        );

        const cloth2Anchor: Vec3 = {
          x: poleCenter.x + right.x * 0.13 * s,
          y: p.y,
          z: poleCenter.z + right.z * 0.13 * s,
        };
        if (sproutStart !== undefined) woodBucket.setPropSprout(cloth2Anchor, sproutStart, true);
        else woodBucket.setWindSway(cloth2Anchor, phase + 1.45);
        woodBucket.setHexColor(clothPalette[1]);
        woodBucket.addOrientedBox(
          { x: cloth2Anchor.x, y: p.y - 0.115 * s, z: cloth2Anchor.z },
          right,
          UP,
          fwd,
          0.082 * s,
          0.11 * s,
          0.01 * s,
        );
        woodBucket.setCellAnim(undefined);
      } else {
        // 露台 / 临街落地竹晾衣架（双立柱 + 底座横木 + 顶部挑竹竿）
        const railY = p.y + 0.52 * s;
        woodBucket.setHexColor('#A48758');
        for (const side of [-0.25, 0.25]) {
          const sx = p.x + right.x * side * s;
          const sz = p.z + right.z * side * s;
          woodBucket.addOrientedBox(
            { x: sx, y: p.y + 0.265 * s, z: sz },
            right,
            UP,
            fwd,
            0.014 * s,
            0.265 * s,
            0.014 * s,
          );
          // 落地稳定横脚（紧贴承托面 p.y）
          woodBucket.addOrientedBox(
            { x: sx, y: p.y + 0.014 * s, z: sz },
            right,
            UP,
            fwd,
            0.016 * s,
            0.014 * s,
            0.105 * s,
          );
        }
        woodBucket.setHexColor('#BA9C69');
        woodBucket.addOrientedBox(
          { x: p.x, y: railY, z: p.z },
          right,
          UP,
          fwd,
          0.32 * s,
          0.013 * s,
          0.013 * s,
        );
        woodBucket.addOrientedBox(
          { x: p.x, y: p.y + 0.14 * s, z: p.z },
          right,
          UP,
          fwd,
          0.25 * s,
          0.01 * s,
          0.01 * s,
        );

        // 主蓝印花布幅（含顶部与下摆两段，弯曲感更柔和）
        const c1Anchor: Vec3 = {
          x: p.x - right.x * 0.105 * s,
          y: railY,
          z: p.z - right.z * 0.105 * s,
        };
        if (sproutStart !== undefined) woodBucket.setPropSprout(c1Anchor, sproutStart, true);
        else woodBucket.setWindSway(c1Anchor, phase);
        woodBucket.setHexColor(clothPalette[0]);
        woodBucket.addOrientedBox(
          { x: c1Anchor.x, y: railY - 0.155 * s, z: c1Anchor.z },
          right,
          UP,
          fwd,
          0.105 * s,
          0.15 * s,
          0.011 * s,
        );
        woodBucket.setHexColor('#EAE4D4');
        woodBucket.addOrientedBox(
          { x: c1Anchor.x, y: railY - 0.255 * s, z: c1Anchor.z },
          right,
          UP,
          fwd,
          0.106 * s,
          0.02 * s,
          0.012 * s,
        );

        // 旁侧素白布巾
        const c2Anchor: Vec3 = {
          x: p.x + right.x * 0.105 * s,
          y: railY,
          z: p.z + right.z * 0.105 * s,
        };
        if (sproutStart !== undefined) woodBucket.setPropSprout(c2Anchor, sproutStart, true);
        else woodBucket.setWindSway(c2Anchor, phase + 1.3);
        woodBucket.setHexColor(clothPalette[1]);
        woodBucket.addOrientedBox(
          { x: c2Anchor.x, y: railY - 0.125 * s, z: c2Anchor.z },
          right,
          UP,
          fwd,
          0.088 * s,
          0.12 * s,
          0.011 * s,
        );
        woodBucket.setCellAnim(undefined);
      }
    } else if (prop.kind === 'eave_lantern') {
      // S2 檐角/凹角/门楣灯笼（统一由此处渲染，白昼朱红，暮/夜暖金，0 PointLight）
      addEaveLantern(p, right, fwd, woodBucket, openingBucket, s);
    } else if (prop.kind === 'river_lantern') {
      // S2 荷花河灯（对照 AI_C20_props_sheet，全构件 aEmission = 0.96 -> 晨/午完全剔除，暮/夜浮现暖光）
      const diagA = normalizeXZ(right.x + fwd.x, right.z + fwd.z);
      const diagB: Vec3 = { x: -diagA.z, y: 0, z: diagA.x };
      // 浅莲叶托盘（紧贴 y = 0 水面）
      openingBucket.addEmissiveBox(
        { x: p.x, y: 0.018 * s, z: p.z },
        right,
        UP,
        fwd,
        0.082 * s,
        0.012 * s,
        0.082 * s,
        '#B67A3C',
        0.96,
      );
      // 交错旋转的荷瓣纸壳（45° 叠层形成八角莲花轮廓）
      openingBucket.addEmissiveBox(
        { x: p.x, y: 0.056 * s, z: p.z },
        right,
        UP,
        fwd,
        0.068 * s,
        0.032 * s,
        0.068 * s,
        '#EBA85C',
        0.96,
      );
      openingBucket.addEmissiveBox(
        { x: p.x, y: 0.062 * s, z: p.z },
        diagA,
        UP,
        diagB,
        0.062 * s,
        0.03 * s,
        0.062 * s,
        '#F2BA6C',
        0.96,
      );
      // 居中暖金灯芯纸罩
      openingBucket.addEmissiveBox(
        { x: p.x, y: 0.092 * s, z: p.z },
        right,
        UP,
        fwd,
        0.038 * s,
        0.036 * s,
        0.038 * s,
        '#FFE28E',
        0.96,
      );
    } else if (prop.kind === 'bench') {
      // 江南木条凳（坐板 + 两侧四腿，严落台基面）
      woodBucket.setHexColor('#6C4B35');
      woodBucket.addOrientedBox(
        { x: p.x, y: p.y + 0.145 * s, z: p.z },
        right,
        UP,
        fwd,
        0.22 * s,
        0.02 * s,
        0.075 * s,
      );
      for (const side of [-0.16, 0.16]) {
        woodBucket.addOrientedBox(
          { x: p.x + right.x * side * s, y: p.y + 0.068 * s, z: p.z + right.z * side * s },
          right,
          UP,
          fwd,
          0.022 * s,
          0.068 * s,
          0.062 * s,
        );
      }
    } else if (prop.kind === 'weeping_willow') {
      // 临水垂柳：石圈根座 + 向水面微倾曲干 + 分杈 + 多层柳冠 + 微风轻摆柳丝（0 新增 Draw Call）
      plinthBucket.setHexColor('#AEB4AD');
      plinthBucket.addOrientedBox(
        { x: p.x, y: p.y + 0.024 * s, z: p.z },
        right,
        UP,
        fwd,
        0.115 * s,
        0.024 * s,
        0.115 * s,
      );
      woodBucket.setHexColor('#5A4030');
      const midTrunk: Vec3 = {
        x: p.x + fwd.x * 0.09 * s + right.x * (prop.variant - 1) * 0.03 * s,
        y: p.y + 0.44 * s,
        z: p.z + fwd.z * 0.09 * s + right.z * (prop.variant - 1) * 0.03 * s,
      };
      const topTrunk: Vec3 = {
        x: midTrunk.x + fwd.x * 0.14 * s,
        y: p.y + 0.82 * s,
        z: midTrunk.z + fwd.z * 0.14 * s,
      };
      woodBucket.addBeam({ x: p.x, y: p.y + 0.02 * s, z: p.z }, midTrunk, 0.052 * s);
      woodBucket.addBeam(midTrunk, topTrunk, 0.038 * s);
      const boughL: Vec3 = {
        x: topTrunk.x - right.x * 0.22 * s + fwd.x * 0.08 * s,
        y: topTrunk.y + 0.12 * s,
        z: topTrunk.z - right.z * 0.22 * s + fwd.z * 0.08 * s,
      };
      const boughR: Vec3 = {
        x: topTrunk.x + right.x * 0.20 * s + fwd.x * 0.14 * s,
        y: topTrunk.y + 0.06 * s,
        z: topTrunk.z + right.z * 0.20 * s + fwd.z * 0.14 * s,
      };
      woodBucket.addBeam(midTrunk, boughL, 0.024 * s);
      woodBucket.addBeam(topTrunk, boughR, 0.024 * s);

      const willowTones = ['#6E9263', '#7FA171', '#5D8055'];
      // 柔和多层柳冠
      foliageBucket.setHexColor(willowTones[0]);
      foliageBucket.addOrientedBox(
        { x: topTrunk.x, y: topTrunk.y + 0.14 * s, z: topTrunk.z },
        right,
        UP,
        fwd,
        0.28 * s,
        0.12 * s,
        0.26 * s,
      );
      foliageBucket.setHexColor(willowTones[1]);
      foliageBucket.addOrientedBox(
        { x: boughL.x, y: boughL.y + 0.08 * s, z: boughL.z },
        right,
        UP,
        fwd,
        0.20 * s,
        0.095 * s,
        0.19 * s,
      );
      foliageBucket.setHexColor(willowTones[2]);
      foliageBucket.addOrientedBox(
        { x: boughR.x, y: boughR.y + 0.07 * s, z: boughR.z },
        right,
        UP,
        fwd,
        0.21 * s,
        0.095 * s,
        0.20 * s,
      );

      // 7 束下垂柳丝（挂点在枝冠处，利用 aBirth.y = 3/5 随微风柔摆）
      const frondOffsets: Array<[number, number, number, number]> = [
        [-0.24, 0.10, 0.14, 0.46],
        [-0.12, 0.16, 0.24, 0.54],
        [0.02, 0.14, 0.28, 0.58],
        [0.16, 0.10, 0.24, 0.50],
        [0.26, 0.06, 0.10, 0.42],
        [-0.18, 0.08, -0.06, 0.36],
        [0.12, 0.08, -0.08, 0.34],
      ];
      const basePhase = prop.phase ?? 0;
      for (let fi = 0; fi < frondOffsets.length; fi++) {
        const [rx, ry, fz, dropLen] = frondOffsets[fi];
        const fx = topTrunk.x + right.x * rx * s + fwd.x * fz * s;
        const fy = topTrunk.y + ry * s;
        const fzW = topTrunk.z + right.z * rx * s + fwd.z * fz * s;
        const hangAnchor: Vec3 = { x: fx, y: fy, z: fzW };
        if (sproutStart !== undefined) {
          foliageBucket.setPropSprout(hangAnchor, sproutStart, true);
        } else {
          foliageBucket.setWindSway(hangAnchor, basePhase + fi * 0.85);
        }
        foliageBucket.setHexColor(willowTones[fi % willowTones.length]);
        const hLen = dropLen * s;
        foliageBucket.addOrientedBox(
          { x: fx, y: fy - hLen * 0.5, z: fzW },
          right,
          UP,
          fwd,
          0.022 * s,
          hLen * 0.5,
          0.014 * s,
        );
      }
      foliageBucket.setCellAnim(undefined);
    } else if (prop.kind === 'lotus_cluster') {
      // 岸边荷叶荷花（贴水面 y = 0.015..0.022，0 新增 Draw Call）
      const diagA = normalizeXZ(right.x + fwd.x, right.z + fwd.z);
      const diagB = normalizeXZ(-right.x + fwd.x, -right.z + fwd.z);
      const padOffsets: Array<[number, number, number, string]> = [
        [0.0, 0.0, 0.135, '#597D56'],
        [0.17, 0.10, 0.115, '#688D62'],
        [-0.14, 0.13, 0.105, '#4F724E'],
        [0.04, -0.15, 0.095, '#64895E'],
      ];
      const padCount = prop.variant === 0 ? 4 : 3;
      for (let pi = 0; pi < padCount; pi++) {
        const [ox, oz, rad, colHex] = padOffsets[pi];
        const px = p.x + (right.x * ox + fwd.x * oz) * s;
        const pz = p.z + (right.z * ox + fwd.z * oz) * s;
        const py = 0.015 + pi * 0.0025;
        foliageBucket.setHexColor(colHex);
        // 双旋转扁方拼出八角圆润荷叶
        foliageBucket.addOrientedBox(
          { x: px, y: py, z: pz },
          right,
          UP,
          fwd,
          rad * s,
          0.007,
          rad * s,
        );
        foliageBucket.addOrientedBox(
          { x: px, y: py + 0.001, z: pz },
          diagA,
          UP,
          diagB,
          rad * 0.96 * s,
          0.007,
          rad * 0.96 * s,
        );
      }
      // 1-2 朵宋画淡粉/月白荷花苞
      const bloomCount = prop.variant === 2 ? 2 : 1;
      for (let bi = 0; bi < bloomCount; bi++) {
        const bx = p.x + (right.x * (bi === 0 ? 0.05 : -0.11) + fwd.x * (bi === 0 ? 0.04 : 0.09)) * s;
        const bz = p.z + (right.z * (bi === 0 ? 0.05 : -0.11) + fwd.z * (bi === 0 ? 0.04 : 0.09)) * s;
        const stemTop = (0.068 + bi * 0.018) * s;
        foliageBucket.setHexColor('#557750');
        foliageBucket.addBeam({ x: bx, y: 0.01, z: bz }, { x: bx, y: stemTop, z: bz }, 0.01 * s);
        wallBucket.setHexColor(bi === 0 ? '#E8B6BC' : '#F4EAE0');
        wallBucket.addOrientedBox(
          { x: bx, y: stemTop + 0.02 * s, z: bz },
          right,
          UP,
          fwd,
          0.036 * s,
          0.022 * s,
          0.036 * s,
        );
        wallBucket.addOrientedBox(
          { x: bx, y: stemTop + 0.032 * s, z: bz },
          diagA,
          UP,
          diagB,
          0.026 * s,
          0.026 * s,
          0.026 * s,
        );
      }
    } else if (prop.kind === 'grass_tuft') {
      // 墙根/石缝苔草簇：多向交错小草叶 + 偶见微小白花，柔化建筑与台基硬切缝
      const diagA = normalizeXZ(right.x + fwd.x, right.z + fwd.z);
      const diagB = normalizeXZ(-right.x + fwd.x, -right.z + fwd.z);
      const grassCols = ['#628356', '#749666', '#537349'];
      const blades: Array<[number, number, number, number, number]> = [
        [0.0, 0.0, 0.055, 0.062, 0],
        [0.048, 0.02, 0.045, 0.048, 1],
        [-0.046, 0.024, 0.042, 0.052, 2],
        [0.015, -0.032, 0.038, 0.042, 1],
      ];
      for (let bi = 0; bi < blades.length; bi++) {
        const [bx, bz, hw, hh, ci] = blades[bi];
        const rx = bi % 2 === 0 ? right : diagA;
        const fz = bi % 2 === 0 ? fwd : diagB;
        foliageBucket.setHexColor(grassCols[(ci + prop.variant) % grassCols.length]);
        foliageBucket.addOrientedBox(
          {
            x: p.x + (right.x * bx + fwd.x * bz) * s,
            y: p.y + hh * s * 0.85,
            z: p.z + (right.z * bx + fwd.z * bz) * s,
          },
          rx,
          UP,
          fz,
          hw * s,
          hh * s,
          hw * 0.65 * s,
        );
      }
      if (prop.variant === 2) {
        wallBucket.setHexColor('#EFE5CE');
        wallBucket.addOrientedBox(
          { x: p.x + right.x * 0.025 * s, y: p.y + 0.115 * s, z: p.z + right.z * 0.025 * s },
          right,
          UP,
          fwd,
          0.018 * s,
          0.015 * s,
          0.018 * s,
        );
      }
    }
    for (const b of allPropBuckets) b.setCellAnim(undefined);
  }
}

function buildPlayerCraftedDetails(
  skeleton: Skeleton,
  grid: IrregularQuadGrid,
  voxels: ReadonlyMap<string, VoxelData>,
  plinthBucket: GeometryBucket,
  woodBucket: GeometryBucket,
  wallBucket: GeometryBucket,
  openingBucket: GeometryBucket,
  foliageBucket: GeometryBucket,
  seed: number,
): void {
  const occupiedPlinthQuads = new Set<number>();
  for (const m of skeleton.masses) {
    for (const c of m.cells) {
      if (c.y === 1) occupiedPlinthQuads.add(c.quadId);
    }
  }

  const plinthByQuad = new Map<number, Plinth>();
  for (const pl of skeleton.plinths) {
    plinthByQuad.set(pl.quadId, pl);
  }

  // 1) 造园笔刷「植」（竹林 / 花圃 / 荷塘）、青石小径与空台基装饰变体
  for (const voxel of voxels.values()) {
    if (voxel.y !== 0) continue;
    const hasGarden = voxel.garden !== undefined;
    const hasPath = Boolean(voxel.path);
    const hasPlinthVar = (voxel.variant ?? 0) > 0;
    if (!hasGarden && !hasPath && !hasPlinthVar) continue;
    if (occupiedPlinthQuads.has(voxel.quadId)) continue;

    const quad = grid.quads[voxel.quadId];
    const plinth = plinthByQuad.get(voxel.quadId);
    if (!quad || !plinth) continue;

    const cx = quad.center.x;
    const cz = quad.center.z;
    const baseY = plinth.height;
    const e0 = normalizeXZ(
      quad.verts[1].x - quad.verts[0].x,
      quad.verts[1].z - quad.verts[0].z,
    );
    const right = e0;
    const fwd: Vec3 = { x: -right.z, y: 0, z: right.x };
    const diagA = normalizeXZ(right.x + fwd.x, right.z + fwd.z);
    const diagB = normalizeXZ(-right.x + fwd.x, -right.z + fwd.z);

    // 1a) 青石小径：台基暖青石板 + 自动衔接相邻小径/门前石板 + 临水石阶
    if (hasPath) {
      const slabTones = ['#D2CBB8', '#C6BFAE', '#DBD4C2'];
      const slabH = 0.016;
      const slabY = baseY + slabH * 0.5;
      // 中心主石板
      plinthBucket.setHexColor(slabTones[voxel.quadId % slabTones.length]);
      plinthBucket.addOrientedBox(
        { x: cx, y: slabY, z: cz },
        right,
        UP,
        fwd,
        0.22,
        slabH * 0.5,
        0.22,
      );

      // 与相邻小径或一层建筑门口自动衔接石板带
      for (let ei = 0; ei < 4; ei++) {
        const nbId = quad.edges[ei].neighborId;
        if (nbId === null) continue;
        const nbGround = voxels.get(`${nbId},0`);
        const nbHasPath = Boolean(nbGround?.path);
        const nbHasBldg = occupiedPlinthQuads.has(nbId);
        if (!nbHasPath && !nbHasBldg) continue;
        const nbQuad = grid.quads[nbId];
        if (!nbQuad) continue;
        const dir = normalizeXZ(nbQuad.center.x - cx, nbQuad.center.z - cz);
        const side: Vec3 = { x: -dir.z, y: 0, z: dir.x };
        const span = Math.hypot(nbQuad.center.x - cx, nbQuad.center.z - cz) * 0.52;
        plinthBucket.setHexColor(slabTones[(voxel.quadId + ei + 1) % slabTones.length]);
        plinthBucket.addOrientedBox(
          { x: cx + dir.x * span * 0.5, y: slabY - 0.001, z: cz + dir.z * span * 0.5 },
          side,
          UP,
          dir,
          0.16,
          slabH * 0.48,
          span * 0.52,
        );
      }

      // 临水无埠头边自动生出 2 级下水青石小阶
      for (const we of plinth.waterEdges) {
        if (we.hasDock) continue;
        const mx = (we.a.x + we.b.x) * 0.5;
        const mz = (we.a.z + we.b.z) * 0.5;
        const segRight = normalizeXZ(we.b.x - we.a.x, we.b.z - we.a.z);
        plinthBucket.setHexColor('#C4BCAE');
        plinthBucket.addOrientedBox(
          { x: mx + we.outward.x * 0.09, y: baseY - 0.08, z: mz + we.outward.z * 0.09 },
          segRight,
          UP,
          we.outward,
          0.22,
          0.06,
          0.08,
        );
        plinthBucket.addOrientedBox(
          { x: mx + we.outward.x * 0.21, y: baseY - 0.20, z: mz + we.outward.z * 0.21 },
          segRight,
          UP,
          we.outward,
          0.22,
          0.06,
          0.08,
        );
      }
    }

    // 1b) 造园笔刷「植」：竹林 / 花圃 / 荷塘
    if (voxel.garden === 'bamboo') {
      // 石圈竹圃 + 6 竿青翠江南修竹 + 微风摆动竹叶
      plinthBucket.setHexColor('#AEB5AE');
      plinthBucket.addOrientedBox(
        { x: cx, y: baseY + 0.022, z: cz },
        right,
        UP,
        fwd,
        0.30,
        0.022,
        0.30,
      );
      const bambooCols = ['#5A8054', '#6C9363', '#4B6E47'];
      const stalks: Array<[number, number, number, number]> = [
        [-0.14, -0.10, 0.96, 0],
        [0.02, -0.16, 1.14, 1],
        [0.15, -0.06, 0.84, 2],
        [-0.10, 0.12, 1.06, 1],
        [0.12, 0.14, 0.90, 0],
        [0.0, 0.02, 1.22, 2],
      ];
      for (let si = 0; si < stalks.length; si++) {
        const [ox, oz, h, ci] = stalks[si];
        const leanX = (hashFloat(voxel.quadId, si * 3 + 1, seed, 960) - 0.5) * 0.08;
        const leanZ = (hashFloat(voxel.quadId, si * 3 + 2, seed, 961) - 0.5) * 0.08;
        const bx = cx + right.x * ox + fwd.x * oz;
        const bz = cz + right.z * ox + fwd.z * oz;
        const tx = bx + leanX;
        const tz = bz + leanZ;
        foliageBucket.setHexColor(bambooCols[ci]);
        foliageBucket.addBeam(
          { x: bx, y: baseY + 0.03, z: bz },
          { x: tx, y: baseY + h, z: tz },
          0.022,
        );
        // 顶部两簇随风轻摆竹叶
        const swayAnchor: Vec3 = { x: tx, y: baseY + h, z: tz };
        const phase = hashFloat(voxel.quadId, si, seed, 962) * Math.PI * 2;
        foliageBucket.setWindSway(swayAnchor, phase);
        foliageBucket.setHexColor(bambooCols[(ci + 1) % bambooCols.length]);
        foliageBucket.addOrientedBox(
          { x: tx + right.x * 0.06, y: baseY + h - 0.05, z: tz + right.z * 0.06 },
          diagA,
          UP,
          diagB,
          0.11,
          0.04,
          0.07,
        );
        foliageBucket.addOrientedBox(
          { x: tx - fwd.x * 0.05, y: baseY + h - 0.14, z: tz - fwd.z * 0.05 },
          right,
          UP,
          fwd,
          0.09,
          0.035,
          0.08,
        );
        foliageBucket.setCellAnim(undefined);
      }
    } else if (voxel.garden === 'flowerbed') {
      // 宋画花圃：矮石花坛 + 丰盈绿篱 + 淡粉/月白/秋香花簇
      plinthBucket.setHexColor('#B4B9B1');
      plinthBucket.addOrientedBox(
        { x: cx, y: baseY + 0.045, z: cz },
        right,
        UP,
        fwd,
        0.34,
        0.045,
        0.34,
      );
      foliageBucket.setHexColor('#587B50');
      foliageBucket.addOrientedBox(
        { x: cx, y: baseY + 0.11, z: cz },
        right,
        UP,
        fwd,
        0.29,
        0.055,
        0.29,
      );
      foliageBucket.setHexColor('#6B8E60');
      foliageBucket.addOrientedBox(
        { x: cx + right.x * 0.04, y: baseY + 0.165, z: cz + right.z * 0.04 },
        diagA,
        UP,
        diagB,
        0.20,
        0.045,
        0.20,
      );
      const bloomPalette = ['#E4A6AE', '#EFE3C8', '#D8A26E', '#9BB7B8'];
      const spots: Array<[number, number, number]> = [
        [-0.14, -0.10, 0.175],
        [0.13, -0.11, 0.18],
        [-0.12, 0.13, 0.185],
        [0.14, 0.12, 0.17],
        [0.01, 0.02, 0.215],
        [-0.03, -0.16, 0.165],
      ];
      for (let bi = 0; bi < spots.length; bi++) {
        const [ox, oz, by] = spots[bi];
        wallBucket.setHexColor(bloomPalette[(voxel.quadId + bi) % bloomPalette.length]);
        wallBucket.addOrientedBox(
          { x: cx + right.x * ox + fwd.x * oz, y: baseY + by, z: cz + right.z * ox + fwd.z * oz },
          bi % 2 === 0 ? right : diagA,
          UP,
          bi % 2 === 0 ? fwd : diagB,
          0.042,
          0.028,
          0.042,
        );
      }
    } else if (voxel.garden === 'lotus') {
      // 庭院方塘荷池：四围石池沿 + 碧水池面 + 荷叶荷花 + 岸边芦苇
      plinthBucket.setHexColor('#B4BAB4');
      for (const [ox, oz, hw, hd] of [
        [0, 0.34, 0.38, 0.04],
        [0, -0.34, 0.38, 0.04],
        [0.34, 0, 0.04, 0.30],
        [-0.34, 0, 0.04, 0.30],
      ] as Array<[number, number, number, number]>) {
        plinthBucket.addOrientedBox(
          { x: cx + right.x * ox + fwd.x * oz, y: baseY + 0.045, z: cz + right.z * ox + fwd.z * oz },
          right,
          UP,
          fwd,
          hw,
          0.045,
          hd,
        );
      }
      foliageBucket.setHexColor('#4F7A74');
      foliageBucket.addOrientedBox(
        { x: cx, y: baseY + 0.028, z: cz },
        right,
        UP,
        fwd,
        0.30,
        0.015,
        0.30,
      );
      for (const [ox, oz, rad] of [
        [-0.12, -0.08, 0.10],
        [0.11, 0.09, 0.095],
        [-0.08, 0.14, 0.08],
        [0.14, -0.12, 0.085],
      ] as Array<[number, number, number]>) {
        const px = cx + right.x * ox + fwd.x * oz;
        const pz = cz + right.z * ox + fwd.z * oz;
        foliageBucket.setHexColor('#5D8458');
        foliageBucket.addOrientedBox({ x: px, y: baseY + 0.05, z: pz }, right, UP, fwd, rad, 0.008, rad);
        foliageBucket.addOrientedBox({ x: px, y: baseY + 0.051, z: pz }, diagA, UP, diagB, rad * 0.94, 0.008, rad * 0.94);
      }
      // 两朵荷花
      for (const [ox, oz, col] of [
        [-0.06, -0.04, '#E8B2BA'],
        [0.09, 0.06, '#F4EAE0'],
      ] as Array<[number, number, string]>) {
        const bx = cx + right.x * ox + fwd.x * oz;
        const bz = cz + right.z * ox + fwd.z * oz;
        wallBucket.setHexColor(col);
        wallBucket.addOrientedBox({ x: bx, y: baseY + 0.09, z: bz }, diagA, UP, diagB, 0.036, 0.028, 0.036);
      }
    } else if (!hasPath && hasPlinthVar) {
      // 空台基点击换装饰：1 = 石茶桌石凳，2 = 盆景几架，3 = 庭院高石灯
      const v = voxel.variant ?? 0;
      if (v === 1) {
        plinthBucket.setHexColor('#CFCBBF');
        plinthBucket.addOrientedBox({ x: cx, y: baseY + 0.10, z: cz }, right, UP, fwd, 0.07, 0.10, 0.07);
        plinthBucket.addOrientedBox({ x: cx, y: baseY + 0.22, z: cz }, diagA, UP, diagB, 0.17, 0.025, 0.17);
        for (const s of [-0.26, 0.26]) {
          plinthBucket.addOrientedBox(
            { x: cx + right.x * s, y: baseY + 0.075, z: cz + right.z * s },
            right,
            UP,
            fwd,
            0.065,
            0.075,
            0.065,
          );
        }
      } else if (v === 2) {
        woodBucket.setHexColor('#6B4A35');
        woodBucket.addOrientedBox({ x: cx, y: baseY + 0.13, z: cz }, right, UP, fwd, 0.16, 0.13, 0.12);
        foliageBucket.setHexColor('#5F8459');
        foliageBucket.addOrientedBox({ x: cx, y: baseY + 0.34, z: cz }, diagA, UP, diagB, 0.14, 0.10, 0.14);
        wallBucket.setHexColor('#E8B4BC');
        wallBucket.addOrientedBox({ x: cx + right.x * 0.05, y: baseY + 0.43, z: cz + right.z * 0.05 }, right, UP, fwd, 0.05, 0.04, 0.05);
      } else if (v === 3) {
        plinthBucket.setHexColor('#D8D5CA');
        plinthBucket.addOrientedBox({ x: cx, y: baseY + 0.04, z: cz }, right, UP, fwd, 0.11, 0.04, 0.11);
        plinthBucket.addOrientedBox({ x: cx, y: baseY + 0.24, z: cz }, right, UP, fwd, 0.04, 0.17, 0.04);
        openingBucket.addEmissiveBox({ x: cx, y: baseY + 0.44, z: cz }, right, UP, fwd, 0.06, 0.06, 0.06, '#F4D28A', 0.90);
        plinthBucket.addOrientedBox({ x: cx, y: baseY + 0.53, z: cz }, diagA, UP, diagB, 0.12, 0.03, 0.12);
      }
    }
  }

  // 2) 建筑外墙「点击换装饰」（voxel.variant = 1 花窗花箱 / 2 竹帘雨篷 / 3 朱红挂灯+牌匾）
  for (const wall of skeleton.walls) {
    if (wall.kind !== 'exterior') continue;
    const dx = wall.b.x - wall.a.x;
    const dz = wall.b.z - wall.a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.52) continue;
    const wallRight: Vec3 = { x: dx / len, y: 0, z: dz / len };
    const out = wall.outward;
    const mx = (wall.a.x + wall.b.x) * 0.5;
    const mz = (wall.a.z + wall.b.z) * 0.5;
    const ownerQuad = findQuadAtPoint(grid, mx - out.x * 0.25, mz - out.z * 0.25);
    if (!ownerQuad) continue;
    const voxel = voxels.get(`${ownerQuad.id},${wall.level}`);
    const v = voxel?.variant ?? 0;
    if (v <= 0) continue;
    const baseY = wall.a.y;

    if (v === 1) {
      // 窗下花箱 + 绿叶 + 淡粉/月白花簇
      const boxY = baseY + wall.height * 0.28;
      const bx = mx + out.x * 0.085;
      const bz = mz + out.z * 0.085;
      const hw = Math.min(len * 0.28, 0.22);
      woodBucket.setHexColor('#7D5339');
      woodBucket.addOrientedBox({ x: bx, y: boxY, z: bz }, wallRight, UP, out, hw, 0.045, 0.055);
      foliageBucket.setHexColor('#5F8658');
      foliageBucket.addOrientedBox({ x: bx, y: boxY + 0.06, z: bz }, wallRight, UP, out, hw * 0.92, 0.042, 0.048);
      wallBucket.setHexColor(wall.id % 2 === 0 ? '#E8B0B8' : '#F2E7CF');
      for (const s of [-0.55, 0, 0.55]) {
        wallBucket.addOrientedBox(
          { x: bx + wallRight.x * hw * s, y: boxY + 0.105, z: bz + wallRight.z * hw * s },
          wallRight,
          UP,
          out,
          0.028,
          0.022,
          0.028,
        );
      }
    } else if (v === 2) {
      // 江南竹帘雨篷（斜挑木框 + 暖竹帘面）
      const topY = baseY + wall.height * 0.78;
      const hw = Math.min(len * 0.34, 0.28);
      woodBucket.setHexColor('#6B4B36');
      woodBucket.addBeam(
        { x: mx - wallRight.x * hw + out.x * 0.02, y: topY, z: mz - wallRight.z * hw + out.z * 0.02 },
        { x: mx + wallRight.x * hw + out.x * 0.02, y: topY, z: mz + wallRight.z * hw + out.z * 0.02 },
        0.022,
      );
      woodBucket.setHexColor('#C8B182');
      woodBucket.addOrientedBox(
        { x: mx + out.x * 0.12, y: topY - 0.055, z: mz + out.z * 0.12 },
        wallRight,
        { x: out.x * 0.38, y: 0.92, z: out.z * 0.38 },
        { x: out.x * 0.92, y: -0.38, z: out.z * 0.92 },
        hw,
        0.014,
        0.13,
      );
    } else if (v === 3) {
      // 窗侧暖金朱红挂灯 + 墨漆小牌匾
      const hangY = baseY + wall.height * 0.72;
      const lx = mx + wallRight.x * Math.min(len * 0.28, 0.22) + out.x * 0.11;
      const lz = mz + wallRight.z * Math.min(len * 0.28, 0.22) + out.z * 0.11;
      woodBucket.setHexColor('#4A3629');
      woodBucket.addBeam({ x: lx - out.x * 0.09, y: hangY + 0.06, z: lz - out.z * 0.09 }, { x: lx, y: hangY + 0.06, z: lz }, 0.016);
      openingBucket.addEmissiveBox({ x: lx, y: hangY - 0.03, z: lz }, wallRight, UP, out, 0.045, 0.062, 0.045, '#F0B860', 0.90);
      woodBucket.setHexColor('#3B2C24');
      woodBucket.addOrientedBox(
        { x: mx - wallRight.x * Math.min(len * 0.20, 0.16) + out.x * 0.035, y: baseY + wall.height * 0.74, z: mz - wallRight.z * Math.min(len * 0.20, 0.16) + out.z * 0.035 },
        wallRight,
        UP,
        out,
        0.09,
        0.05,
        0.016,
      );
    }
  }
}

function normalizeXZ(x: number, z: number): Vec3 {
  const len = Math.hypot(x, z);
  if (len < 1e-6) return { x: 1, y: 0, z: 0 };
  return { x: x / len, y: 0, z: z / len };
}
