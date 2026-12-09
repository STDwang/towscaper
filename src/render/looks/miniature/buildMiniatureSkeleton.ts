import * as THREE from 'three';
import {
  PALETTE_CATALOG,
  normalizePaletteId,
  type IrregularQuadGrid,
  type PaletteId,
} from '../../../game/types';
import { LAYER_HEIGHT, PLINTH_HEIGHT, levelTopY } from '../../../skeleton/constants';
import { evaluateLifeProps, type LifeProp } from '../../../skeleton/props';
import {
  ROOF_EAVE_CORNER_LIFT,
  ROOF_EAVE_OVERHANG,
  ROOF_FLAT_HEIGHT,
  ROOF_SLOPE,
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

export interface MiniatureLookHandle {
  group: THREE.Group;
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

/** F1/F2/B6 共享相机距离、墨色与时间 uniform（由 engine.ts 每帧更新） */
export const miniatureDetailUniforms = {
  uCameraDist: { value: 18.0 },
  uInkColor: { value: new THREE.Color('#23282B') },
  uTime: { value: 0.0 },
  uNightFactor: { value: 0.0 },
};

type MineralKind =
  | 'plinth'
  | 'wall_ink'
  | 'wall_wood'
  | 'wall_slate'
  | 'roof'
  | 'wood'
  | 'opening'
  | 'water_accent'
  | 'gold'
  | 'shore_white'
  | 'shore_deep';

/**
 * F2 宋代工笔界画矿物颜料着色器（docs/06 第 3.3、3.4、3.6、3.7 节）：
 * - 暖色定向日光、冷色天光补光与柔和轮廓高光；
 * - 工笔晕染：屋面由屋脊向檐口渐浅、墙面檐下花青色带 + 墙根略深、台基水线加深；
 * - 表面颜料颗粒（±3% 明度微噪）+ fwidth 抗锯齿第三级细节线（拉远 14..23 最先淡出）；
 * - 仅泥金（gold）带极轻视角流光，其余表面保持哑光并接收柔和投影。
 */
function createMineralPigmentMaterial(
  kind: MineralKind,
  hexColor: number,
  doubleSide = false,
): THREE.ShaderMaterial {
  const modeCode =
    kind === 'roof'
      ? 1
      : kind === 'plinth'
        ? 2
        : kind === 'wall_ink'
          ? 3
          : kind === 'wall_slate'
            ? 4
            : kind === 'wall_wood'
              ? 5
              : kind === 'gold'
                ? 6
                : kind === 'shore_white' || kind === 'shore_deep'
                  ? 7
                  : 0;

  const uniforms = THREE.UniformsUtils.merge([
    THREE.UniformsLib.lights,
    {
      uBaseColor: { value: new THREE.Color(hexColor) },
      uIndigoColor: { value: new THREE.Color('#2F4A62') },
      uInkColor: { value: miniatureDetailUniforms.uInkColor.value },
      uCameraDist: { value: miniatureDetailUniforms.uCameraDist.value },
      uTime: { value: miniatureDetailUniforms.uTime.value },
      uNightFactor: { value: miniatureDetailUniforms.uNightFactor.value },
      uMode: { value: modeCode },
      uPlinthHeight: { value: PLINTH_HEIGHT },
      uLayerHeight: { value: LAYER_HEIGHT },
    },
  ]);
  uniforms.uInkColor = miniatureDetailUniforms.uInkColor;
  uniforms.uCameraDist = miniatureDetailUniforms.uCameraDist;
  uniforms.uTime = miniatureDetailUniforms.uTime;
  uniforms.uNightFactor = miniatureDetailUniforms.uNightFactor;

  return new THREE.ShaderMaterial({
    uniforms,
    side: doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    lights: true,
    transparent: kind === 'shore_deep',
    depthWrite: kind !== 'shore_deep',
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute vec3 aAnchor;
      attribute vec2 aBirth;
      attribute float aEmission;
      uniform float uTime;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vVertColor;
      varying float vEmission;
      varying float vInkProgress;
      varying float vAnimMode;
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

      void main() {
        vec3 pos = position;
        vAnimMode = aBirth.y;
        vInkProgress = 1.0;
        vLocalOffset = position - aAnchor;

        if (aBirth.y > 0.5 && aBirth.y < 1.5) {
          // B6 新块落墨：0.28s 弹性缩放（0.85 → 1.04 → 1.0），竖直滞后 0.03s
          float dt = max(0.0, uTime - aBirth.x);
          float sH = evalPlaceScale(dt);
          float sV = evalPlaceScale(dt - 0.03);
          vec3 rel = pos - aAnchor;
          pos = aAnchor + vec3(rel.x * sH, rel.y * sV, rel.z * sH);
          // 前 0.10s 线条先显（面内极淡绢白），随后 0.18s 由外向内染满本色
          vInkProgress = clamp((dt - 0.08) / 0.18, 0.0, 1.0);
        } else if (aBirth.y > 1.5) {
          // B6 邻居变形：0.15s 轻微挤压回弹（1.0 → 0.96 → 1.0）
          float dt = clamp(uTime - aBirth.x, 0.0, 0.15);
          float s = 1.0 - 0.04 * sin((dt / 0.15) * 3.14159265);
          pos = aAnchor + (pos - aAnchor) * s;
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
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uBaseColor;
      uniform vec3 uIndigoColor;
      uniform vec3 uInkColor;
      uniform float uCameraDist;
      uniform float uNightFactor;
      uniform float uMode;
      uniform float uPlinthHeight;
      uniform float uLayerHeight;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec3 vVertColor;
      varying float vEmission;
      varying float vInkProgress;
      varying float vAnimMode;
      varying vec3 vLocalOffset;
      #include <common>
      #include <shadowmap_pars_fragment>

      float hash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      void main() {
        if (vEmission > 0.5 && uNightFactor < 0.02) discard;
        vec3 baseCol = uBaseColor * vVertColor;
        // 岸线留白与深水岸带：直接平涂不吃光照，不破坏国画留白
        if (uMode > 6.5) {
          float alpha = baseCol.r > 0.7 ? 0.92 : 0.42;
          gl_FragColor = vec4(baseCol, alpha);
          return;
        }

        vec3 N = normalize(vWorldNormal);
        if (!gl_FrontFacing) N = -N;
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(vec3(0.52, 0.78, 0.35));

        // Warm directional sunlight against cool sky fill gives each face a clear light direction.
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
        float hemi = smoothstep(-0.72, 0.82, N.y);
        vec3 skyFill = mix(vec3(0.12, 0.19, 0.27), vec3(0.30, 0.38, 0.43), hemi);
        vec3 groundBounce = vec3(0.14, 0.11, 0.08) * (1.0 - hemi) * 0.36;
        vec3 warmSun = vec3(1.0, 0.78, 0.56);
        vec3 col = baseCol * (skyFill + groundBounce + warmSun * ndl * 0.92 * shadowVisibility);
        float lit = smoothstep(0.12, 0.72, ndl);
        vec3 halfVector = normalize(L + V);
        float roofSpecular = pow(max(dot(N, halfVector), 0.0), 30.0);
        col += warmSun * roofSpecular * shadowVisibility * (uMode > 0.5 && uMode < 1.5 ? 0.12 : 0.025);

        // 2) 工笔晕染（06 第 3.3 / 3.6 节）
        if (uMode > 0.5 && uMode < 1.5) {
          // 屋面：屋脊处最深，向檐口渐浅 22%
          float localRoofY = fract((max(vWorldPos.y - uPlinthHeight, 0.0)) / uLayerHeight);
          float eaveLighten = smoothstep(0.55, 0.02, localRoofY) * 0.20;
          col = mix(col, col * 1.24 + vec3(0.03), eaveLighten);
        } else if (uMode > 1.5 && uMode < 2.5) {
          // 台基侧面：水线处花青加深 18%
          float isSide = 1.0 - smoothstep(0.55, 0.85, N.y);
          float wetBand = (1.0 - smoothstep(0.0, 0.16, vWorldPos.y)) * isSide;
          col = mix(col, uIndigoColor, wetBand * 0.20);
        } else if (uMode > 2.5 && uMode < 5.5) {
          // 墙面：墙顶檐下 0.15 花青色带（14%），中段本色，墙根再略深 8%
          float relY = max(vWorldPos.y - uPlinthHeight, 0.0);
          float fY = fract(relY / uLayerHeight);
          float underEaveBand = smoothstep(0.80, 0.98, fY);
          float wallBaseBand = 1.0 - smoothstep(0.0, 0.14, fY);
          col = mix(col, uIndigoColor, underEaveBand * 0.14);
          col = mix(col, uIndigoColor, wallBaseBand * 0.08);
        } else if (uMode > 5.5 && uMode < 6.5) {
          // 泥金（gold）：唯一带极轻视角流光（06 第 3.3 / 3.7 节）
          float rim = pow(1.0 - max(0.0, abs(dot(N, V))), 2.2);
          col = mix(col, vec3(0.95, 0.84, 0.52), rim * 0.35 + lit * 0.15);
        }

        // Fine hand-laid brickwork stays subtle on lime plaster and stronger on exposed masonry.
        if (uMode > 2.5 && uMode < 4.5) {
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
          float brickTone = hash31(vec3(floor(wallPos.x / 0.24), row, uMode)) - 0.5;
          float masonryAmount = uMode > 3.5 ? 0.20 : 0.09;
          float brickRelief = (0.5 - fract(by)) * 0.10 + (0.5 - fract(bx)) * 0.025;
          col *= 1.0 + brickTone * masonryAmount + brickRelief;
          col = mix(col, col * vec3(0.68, 0.75, 0.82), joint * (uMode > 3.5 ? 0.26 : 0.16));
        }

        // 3) 矿物颜料颗粒（贴在物体世界坐标表面，±3% 微明度噪点）
        float grain = (hash31(floor(vWorldPos * 42.0)) - 0.5) * 0.06;
        col *= (1.0 + grain);

        // 4) 第三级细节线（fwidth 抗锯齿，宽 ~0.8px，不透明度 45%，拉远 14..23 最先淡出）
        float detailFade = 1.0 - smoothstep(14.0, 23.0, uCameraDist);
        if (detailFade > 0.005) {
          float detailMask = 0.0;
          if (uMode > 0.5 && uMode < 1.5) {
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
          } else if (uMode > 1.5 && uMode < 2.5) {
            // 台基顶面错缝石板 + 侧面横向条石线
            float isTop = smoothstep(0.6, 0.85, N.y);
            float rowIdx = floor(vWorldPos.z / 0.36);
            float px = (vWorldPos.x + mod(rowIdx, 2.0) * 0.18) / 0.36;
            float pz = vWorldPos.z / 0.36;
            float lx = 1.0 - smoothstep(0.0, max(fwidth(px), 0.001) * 0.85, abs(fract(px - 0.5) - 0.5));
            float lz = 1.0 - smoothstep(0.0, max(fwidth(pz), 0.001) * 0.85, abs(fract(pz - 0.5) - 0.5));
            float sy = vWorldPos.y / 0.14;
            float sideLine = (1.0 - smoothstep(0.0, max(fwidth(sy), 0.001) * 0.85, abs(fract(sy - 0.5) - 0.5))) * (1.0 - isTop) * 0.7;
            detailMask = max(max(lx, lz) * isTop, sideLine);
          } else if (uMode > 2.5 && uMode < 3.5) {
            // 粉墙（fen）：平涂不画砖缝，只在墙根加两三道短促横向淡墨线
            float relY = max(vWorldPos.y - uPlinthHeight, 0.0);
            float fY = fract(relY / uLayerHeight);
            float baseZone = 1.0 - smoothstep(0.02, 0.13, fY);
            float ly = relY / 0.045;
            float hl = 1.0 - smoothstep(0.0, max(fwidth(ly), 0.001) * 0.9, abs(fract(ly - 0.5) - 0.5));
            detailMask = hl * baseZone * 0.55;
          } else if (uMode > 3.5 && uMode < 4.5) {
            detailMask = 0.0;
          } else if (uMode > 4.5 && uMode < 5.5) {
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

        col += vec3(1.0, 0.42, 0.16) * vEmission * uNightFactor * 1.35;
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
  private idxBuf: Uint32Array;
  private vertexCount = 0;
  private indexCount = 0;
  private curR = 1;
  private curG = 1;
  private curB = 1;
  private curEmission = 0;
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
    this.idxBuf = new Uint32Array(initialIndices);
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
  ): void {
    const r = this.curR, g = this.curG, blue = this.curB, emission = this.curEmission;
    this.setHexColor(baseColor);
    this.curEmission = 1;
    this.addQuad(a, b, c, d, normal);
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
  ): void {
    const r = this.curR, g = this.curG, blue = this.curB, emission = this.curEmission;
    this.setHexColor(baseColor);
    this.curEmission = 1;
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
    geom.setIndex(new THREE.BufferAttribute(this.idxBuf.subarray(0, this.indexCount), 1));
    geom.computeBoundingSphere();
    return geom;
  }
}

const UP: Vec3 = { x: 0, y: 1, z: 0 };

function shouldLightWindow(wall: WallSegment, offset: number): boolean {
  let hash = Math.imul(wall.id + 1, 0x45d9f3b);
  hash ^= Math.round(offset * 1000);
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
  hash ^= hash >>> 16;
  return (hash >>> 0) / 0x100000000 < 0.42;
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
      if (shouldLightWindow(wall, off)) {
        const paneCenter: Vec3 = {
          x: cx + outward.x * 0.015,
          y: winY,
          z: cz + outward.z * 0.015,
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
    openingBucket.addOrientedBox(
      { x: surfX, y: baseY + winH * 0.5 + 0.05, z: surfZ },
      right,
      UP,
      outward,
      balW * 0.44,
      winH * 0.46,
      0.015,
    );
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
    const eaveDrop = edgeOverhang * ROOF_SLOPE * 0.62;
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

function buildRiverLanternGeometry(
  skeleton: Skeleton,
  grid: IrregularQuadGrid,
  openingBucket: GeometryBucket,
): void {
  if (!skeleton.walls.some((wall) => wall.opening === 'window') || skeleton.openWater.length === 0) {
    return;
  }

  const count = Math.min(4, skeleton.openWater.length);
  const right: Vec3 = { x: 1, y: 0, z: 0 };
  const forward: Vec3 = { x: 0, y: 0, z: 1 };
  for (let i = 0; i < count; i++) {
    const waterIndex = Math.floor(((i + 0.5) * skeleton.openWater.length) / count);
    const quad = grid.quads[skeleton.openWater[waterIndex]];
    if (!quad) continue;

    openingBucket.addEmissiveBox(
      { x: quad.center.x, y: 0.075, z: quad.center.z },
      right,
      UP,
      forward,
      0.055,
      0.038,
      0.055,
      '#6B4A35',
    );
    openingBucket.addEmissiveBox(
      { x: quad.center.x, y: 0.12, z: quad.center.z },
      right,
      UP,
      forward,
      0.07,
      0.012,
      0.07,
      '#6B4A35',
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

  // 7. B8 生活细节（docs/05 第 4.6 节，宋代青绿界画颜料着色，全部进入现有合并桶、0 新增 Draw Calls）
  const lifeProps = evaluateLifeProps(skeleton, seed);
  buildLifePropsGeometry(
    lifeProps,
    buckets.plinth,
    buckets.wood,
    buckets.roof,
    buckets.wall_ink,
    buckets.opening,
    buckets.water_accent,
  );
  buildRiverLanternGeometry(skeleton, grid, buckets.opening);

  // F2/F3 宋代工笔界画矿物颜料色板（wall/roof/wood 由逐顶点 aColor 驱动 12 套三色联动，其余为固定颜料色）
  const materialSpecs: Array<{
    key: keyof typeof buckets;
    categoryId: number;
    color: number;
    doubleSide?: boolean;
    skipGBuffer?: boolean;
  }> = [
    { key: 'plinth', categoryId: 1, color: 0xb8c0bc },
    { key: 'wall_ink', categoryId: 2, color: 0xffffff }, // 粉墙模式（逐顶点 12 套墙色）
    { key: 'wall_wood', categoryId: 3, color: 0xffffff }, // 木楼模式（逐顶点 12 套墙色）
    { key: 'wall_slate', categoryId: 4, color: 0xffffff }, // 青砖模式（逐顶点 12 套墙色）
    { key: 'roof', categoryId: 5, color: 0xffffff, doubleSide: true }, // 瓦面（逐顶点 12 套瓦色）
    { key: 'wood', categoryId: 6, color: 0xffffff }, // 木作（逐顶点 12 套木色）
    { key: 'opening', categoryId: 7, color: 0x2f4a62 }, // 花青暗面
    { key: 'water_accent', categoryId: 8, color: 0xffffff }, // 石绿盆栽与青绿小树（逐顶点三层次石绿）
    { key: 'gold', categoryId: 9, color: 0xc9a24b, doubleSide: true }, // 泥金宝顶
    { key: 'shore_white', categoryId: 0, color: 0xebe4d2, skipGBuffer: true }, // 岸线留白
    { key: 'shore_deep', categoryId: 0, color: 0x53847d, skipGBuffer: true }, // 岸外略深水色
  ];

  const createdGeometries: THREE.BufferGeometry[] = [];
  const createdMaterials: THREE.Material[] = [];

  for (const spec of materialSpecs) {
    const geom = buckets[spec.key].toBufferGeometry();
    if (!geom) continue;
    const mat = createMineralPigmentMaterial(spec.key, spec.color, Boolean(spec.doubleSide));
    const mesh = new THREE.Mesh(geom, mat);
    mesh.name = `miniature-${spec.key}`;
    mesh.userData.inkCategoryId = spec.categoryId;
    if (spec.skipGBuffer) {
      mesh.userData.inkSkipGBuffer = true;
      mesh.renderOrder = 3;
    }
    mesh.castShadow = !spec.skipGBuffer;
    mesh.receiveShadow = !spec.skipGBuffer;
    group.add(mesh);

    createdGeometries.push(geom);
    createdMaterials.push(mat);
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

  return { group, dispose };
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
): void {
  const foliageTones = ['#5B967D', '#4A826A', '#71A68B'];

  for (const prop of props) {
    const s = prop.scale;
    const p = prop.pos;
    const fwd = prop.dir;
    const right: Vec3 = { x: -fwd.z, y: 0, z: fwd.x };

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
    } else if (prop.kind === 'water_jar') {
      // 临街墙根青釉大水缸
      openingBucket.setHexColor('#FFFFFF');
      openingBucket.addOrientedBox(
        { x: p.x, y: p.y + 0.11 * s, z: p.z },
        right,
        UP,
        fwd,
        0.11 * s,
        0.11 * s,
        0.11 * s,
      );
      plinthBucket.setHexColor('#EEF2EE');
      plinthBucket.addOrientedBox(
        { x: p.x, y: p.y + 0.225 * s, z: p.z },
        right,
        UP,
        fwd,
        0.122 * s,
        0.018 * s,
        0.122 * s,
      );
    } else if (prop.kind === 'drying_rack') {
      // 临街墙根竹竿晾衣架 + 素布
      woodBucket.setHexColor('#7D6044');
      for (const side of [-0.22, 0.22]) {
        woodBucket.addOrientedBox(
          { x: p.x + right.x * side * s, y: p.y + 0.26 * s, z: p.z + right.z * side * s },
          right,
          UP,
          fwd,
          0.016 * s,
          0.26 * s,
          0.016 * s,
        );
      }
      woodBucket.addOrientedBox(
        { x: p.x, y: p.y + 0.50 * s, z: p.z },
        right,
        UP,
        fwd,
        0.28 * s,
        0.014 * s,
        0.014 * s,
      );
      wallBucket.setHexColor(prop.variant === 0 ? '#EFE8D8' : '#C3D3D8');
      wallBucket.addOrientedBox(
        { x: p.x - right.x * 0.04 * s, y: p.y + 0.36 * s, z: p.z - right.z * 0.04 * s },
        right,
        UP,
        fwd,
        0.12 * s,
        0.13 * s,
        0.012 * s,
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
    }
  }
}
