import * as THREE from 'three';
import {
  PALETTE_CATALOG,
  normalizePaletteId,
  type IrregularQuadGrid,
  type PaletteId,
  type QuadCell,
} from '../../../game/types';
import { PLINTH_HEIGHT, levelBottomY, levelTopY } from '../../../skeleton/constants';

function layerYRange(yLayer: number): [number, number] {
  if (yLayer === 0) return [0, PLINTH_HEIGHT];
  return [levelBottomY(yLayer), levelTopY(yLayer)];
}

/**
 * B6 悬停提示（docs/06 第 3.8 节、docs/05 第 6.2 节）：
 * - 搭建时：泥金线（#C79E4C）勾出轮廓 + 底面加宽泥金轮廓带（宽 0.036）+ 内部极淡铅白（#F4EFE2，18% 不透明度）；
 * - 删除时：朱砂线（#C2452F）勾出轮廓 + 底面朱砂轮廓带 + 内部淡朱砂泛红（28% 不透明度）；
 * - 在格子之间切换时做 0.06 秒平滑过渡，不闪跳（采样模式可传 instant=true 直接到位）。
 */
export interface HoverPreviewSystem {
  readonly group: THREE.Group;
  setTarget(quad: QuadCell, yLayer: number, isDemolish: boolean, instant?: boolean): void;
  hide(): void;
  update(dt: number): void;
  dispose(): void;
}

const GOLD_LINE_COLOR = new THREE.Color('#C79E4C');
const GOLD_BASE_COLOR = new THREE.Color('#D9B25F');
const LEAD_WHITE_FILL = new THREE.Color('#F4EFE2');
const VERMILION_COLOR = new THREE.Color('#C2452F');

export function createHoverPreview(): HoverPreviewSystem {
  const group = new THREE.Group();
  group.name = 'b6-hover-preview';
  group.visible = false;

  // 8 个角点（底面 4 点 0..3 + 顶面 4 点 4..7），用 Float32Array 存当前态与目标态做 0.06s 平滑插值
  const curCorners = new Float32Array(8 * 3);
  const tgtCorners = new Float32Array(8 * 3);
  let hasInitialized = false;
  let isActive = false;

  // 1. 12 条棱线轮廓（24 顶点）
  const linePos = new Float32Array(24 * 3);
  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.BufferAttribute(linePos, 3));
  const lineMat = new THREE.LineBasicMaterial({
    color: GOLD_LINE_COLOR.clone(),
    transparent: true,
    opacity: 0.92,
    depthTest: true,
    depthWrite: false,
  });
  const outlineMesh = new THREE.LineSegments(lineGeo, lineMat);
  outlineMesh.frustumCulled = false;
  outlineMesh.renderOrder = 8;
  group.add(outlineMesh);

  // 2. 半透明体块填充（8 顶点，12 三角形 = 36 索引）
  const fillPos = new Float32Array(8 * 3);
  const fillGeo = new THREE.BufferGeometry();
  fillGeo.setAttribute('position', new THREE.BufferAttribute(fillPos, 3));
  fillGeo.setIndex([
    // 底面
    0, 2, 1, 0, 3, 2,
    // 顶面
    4, 5, 6, 4, 6, 7,
    // 四侧面
    0, 1, 5, 0, 5, 4,
    1, 2, 6, 1, 6, 5,
    2, 3, 7, 2, 7, 6,
    3, 0, 4, 3, 4, 7,
  ]);
  const fillMat = new THREE.MeshBasicMaterial({
    color: LEAD_WHITE_FILL.clone(),
    transparent: true,
    opacity: 0.18,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const fillMesh = new THREE.Mesh(fillGeo, fillMat);
  fillMesh.frustumCulled = false;
  fillMesh.renderOrder = 7;
  group.add(fillMesh);

  // 3. 底面加宽泥金/朱砂发光轮廓扁带（4 条边 × 4 顶点 = 16 顶点，8 三角形）
  const ringPos = new Float32Array(16 * 3);
  const ringGeo = new THREE.BufferGeometry();
  ringGeo.setAttribute('position', new THREE.BufferAttribute(ringPos, 3));
  const ringIdx: number[] = [];
  for (let i = 0; i < 4; i++) {
    const b = i * 4;
    ringIdx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  ringGeo.setIndex(ringIdx);
  const ringMat = new THREE.MeshBasicMaterial({
    color: GOLD_BASE_COLOR.clone(),
    transparent: true,
    opacity: 0.88,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const baseRingMesh = new THREE.Mesh(ringGeo, ringMat);
  baseRingMesh.frustumCulled = false;
  baseRingMesh.renderOrder = 9;
  group.add(baseRingMesh);

  const syncBuffersFromCurrent = () => {
    // 1) 更新半透明体块顶点
    fillPos.set(curCorners);
    (fillGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    // 2) 更新 12 条棱线
    let lp = 0;
    const seg = (i0: number, i1: number) => {
      linePos[lp++] = curCorners[i0 * 3];
      linePos[lp++] = curCorners[i0 * 3 + 1];
      linePos[lp++] = curCorners[i0 * 3 + 2];
      linePos[lp++] = curCorners[i1 * 3];
      linePos[lp++] = curCorners[i1 * 3 + 1];
      linePos[lp++] = curCorners[i1 * 3 + 2];
    };
    for (let i = 0; i < 4; i++) {
      const next = (i + 1) % 4;
      seg(i, next); // 底环
      seg(i + 4, next + 4); // 顶环
      seg(i, i + 4); // 竖棱
    }
    (lineGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;

    // 3) 更新底面加宽轮廓扁带（宽 0.036，略抬 0.008 防 z-fighting）
    let cx = 0;
    let cz = 0;
    for (let i = 0; i < 4; i++) {
      cx += curCorners[i * 3];
      cz += curCorners[i * 3 + 2];
    }
    cx *= 0.25;
    cz *= 0.25;

    const halfW = 0.022;
    let rp = 0;
    for (let i = 0; i < 4; i++) {
      const next = (i + 1) % 4;
      const ax = curCorners[i * 3];
      const ay = curCorners[i * 3 + 1] + 0.008;
      const az = curCorners[i * 3 + 2];
      const bx = curCorners[next * 3];
      const by = curCorners[next * 3 + 1] + 0.008;
      const bz = curCorners[next * 3 + 2];

      const dx = bx - ax;
      const dz = bz - az;
      const len = Math.hypot(dx, dz) || 1;
      // 垂直于边指向外侧的单位向量
      let nx = -dz / len;
      let nz = dx / len;
      const mx = (ax + bx) * 0.5 - cx;
      const mz = (az + bz) * 0.5 - cz;
      if (nx * mx + nz * mz < 0) {
        nx = -nx;
        nz = -nz;
      }

      ringPos[rp++] = ax - nx * halfW;
      ringPos[rp++] = ay;
      ringPos[rp++] = az - nz * halfW;

      ringPos[rp++] = ax + nx * halfW;
      ringPos[rp++] = ay;
      ringPos[rp++] = az + nz * halfW;

      ringPos[rp++] = bx + nx * halfW;
      ringPos[rp++] = by;
      ringPos[rp++] = bz + nz * halfW;

      ringPos[rp++] = bx - nx * halfW;
      ringPos[rp++] = by;
      ringPos[rp++] = bz - nz * halfW;
    }
    (ringGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  };

  return {
    group,
    setTarget(quad: QuadCell, yLayer: number, isDemolish: boolean, instant = false) {
      const [rawY0, rawY1] = layerYRange(yLayer);
      const y0 = rawY0 + 0.015;
      const y1 = rawY1 + (isDemolish ? 0.02 : 0.0);
      const expand = isDemolish ? 1.018 : 1.0;

      for (let i = 0; i < 4; i++) {
        const vx = quad.center.x + (quad.verts[i].x - quad.center.x) * expand;
        const vz = quad.center.z + (quad.verts[i].z - quad.center.z) * expand;
        tgtCorners[i * 3] = vx;
        tgtCorners[i * 3 + 1] = y0;
        tgtCorners[i * 3 + 2] = vz;
        tgtCorners[(i + 4) * 3] = vx;
        tgtCorners[(i + 4) * 3 + 1] = y1;
        tgtCorners[(i + 4) * 3 + 2] = vz;
      }

      if (isDemolish) {
        lineMat.color.copy(VERMILION_COLOR);
        ringMat.color.copy(VERMILION_COLOR);
        fillMat.color.copy(VERMILION_COLOR);
        fillMat.opacity = 0.28;
      } else {
        lineMat.color.copy(GOLD_LINE_COLOR);
        ringMat.color.copy(GOLD_BASE_COLOR);
        fillMat.color.copy(LEAD_WHITE_FILL);
        fillMat.opacity = 0.18;
      }

      if (!hasInitialized || instant || !isActive) {
        curCorners.set(tgtCorners);
        hasInitialized = true;
        syncBuffersFromCurrent();
      }
      isActive = true;
      group.visible = true;
    },
    hide() {
      isActive = false;
      group.visible = false;
    },
    update(dt: number) {
      if (!isActive || !hasInitialized) return;
      // 0.06 秒平滑指数过渡，不闪跳
      const alpha = 1 - Math.exp(-dt / 0.022);
      let moved = false;
      for (let i = 0; i < curCorners.length; i++) {
        const d = tgtCorners[i] - curCorners[i];
        if (Math.abs(d) > 1e-4) {
          curCorners[i] += d * alpha;
          moved = true;
        } else {
          curCorners[i] = tgtCorners[i];
        }
      }
      if (moved) {
        syncBuffersFromCurrent();
      }
    },
    dispose() {
      lineGeo.dispose();
      lineMat.dispose();
      fillGeo.dispose();
      fillMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
    },
  };
}

/**
 * B6 水面淡墨格线（docs/06 第 3.8 节、docs/05 第 6.2 节）：
 * - 平时不显示；
 * - 指针悬停时在半径 2.5 的范围内淡显不规则四边网格线（淡墨色 #2A2218，中心不透明度 ~22%，越远越淡）。
 */
export interface WaterGridOverlay {
  readonly mesh: THREE.LineSegments;
  setCursor(x: number, z: number, active: boolean, instant?: boolean): void;
  update(dt: number): void;
  dispose(): void;
}

export function createWaterGridOverlay(quadGrid: IrregularQuadGrid): WaterGridOverlay {
  // 对不规则网格边去重后一次性构建 LineSegments
  const seen = new Set<string>();
  const coords: number[] = [];
  const y = 0.022;

  for (const q of quadGrid.quads) {
    for (let i = 0; i < 4; i++) {
      const a = q.verts[i];
      const b = q.verts[(i + 1) % 4];
      const k1 = `${Math.round(a.x * 100)},${Math.round(a.z * 100)}`;
      const k2 = `${Math.round(b.x * 100)},${Math.round(b.z * 100)}`;
      const edgeKey = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
      if (seen.has(edgeKey)) continue;
      seen.add(edgeKey);
      coords.push(a.x, y, a.z, b.x, y, b.z);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(coords, 3));

  const uniforms = {
    uCursorXZ: { value: new THREE.Vector2(0, 0) },
    uRadius: { value: 2.5 },
    uOpacity: { value: 0.0 },
    uColor: { value: new THREE.Color('#2A2218') },
  };

  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec2 uCursorXZ;
      uniform float uRadius;
      uniform float uOpacity;
      uniform vec3 uColor;
      varying vec3 vWorldPos;
      void main() {
        float d = length(vWorldPos.xz - uCursorXZ);
        if (d > uRadius) discard;
        float falloff = 1.0 - smoothstep(0.35, uRadius, d);
        float alpha = falloff * falloff * 0.26 * uOpacity;
        if (alpha < 0.004) discard;
        gl_FragColor = vec4(uColor, alpha);
      }
    `,
  });

  const mesh = new THREE.LineSegments(geo, mat);
  mesh.name = 'b6-water-ink-grid';
  mesh.renderOrder = 3;
  mesh.frustumCulled = false;

  let targetOpacity = 0;

  return {
    mesh,
    setCursor(x: number, z: number, active: boolean, instant = false) {
      uniforms.uCursorXZ.value.set(x, z);
      targetOpacity = active ? 1.0 : 0.0;
      if (instant) {
        uniforms.uOpacity.value = targetOpacity;
      }
    },
    update(dt: number) {
      const diff = targetOpacity - uniforms.uOpacity.value;
      if (Math.abs(diff) > 0.002) {
        uniforms.uOpacity.value += diff * Math.min(1, dt * 14);
      } else {
        uniforms.uOpacity.value = targetOpacity;
      }
      mesh.visible = uniforms.uOpacity.value > 0.004;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

/**
 * B6 删除淡墨痕系统（docs/06 第 3.8 节）：
 * - 颜色先褪（0.00..0.08s）
 * - 墨线轮廓随后淡去（0.08..0.18s）
 * - 原处留下一小片淡墨痕，0.60s 内缓缓晕开并消失
 */
interface ActiveDemolishEffect {
  group: THREE.Group;
  fillMat: THREE.MeshBasicMaterial;
  lineMat: THREE.LineBasicMaterial;
  stainMat: THREE.ShaderMaterial;
  stainMesh: THREE.Mesh;
  geometries: THREE.BufferGeometry[];
  elapsed: number;
  duration: number;
}

export interface DemolishInkSystem {
  readonly group: THREE.Group;
  spawn(quad: QuadCell, yLayer: number, palette: PaletteId): void;
  update(dt: number): void;
  clear(): void;
  dispose(): void;
}

export function createDemolishInkSystem(): DemolishInkSystem {
  const root = new THREE.Group();
  root.name = 'b6-demolish-ink-effects';
  const active: ActiveDemolishEffect[] = [];

  const stainGeoShared = new THREE.PlaneGeometry(1.15, 1.15);
  stainGeoShared.rotateX(-Math.PI / 2);

  const disposeEffect = (ef: ActiveDemolishEffect) => {
    root.remove(ef.group);
    ef.fillMat.dispose();
    ef.lineMat.dispose();
    ef.stainMat.dispose();
    for (const g of ef.geometries) g.dispose();
  };

  return {
    group: root,
    spawn(quad: QuadCell, yLayer: number, palette: PaletteId) {
      const [y0, y1] = layerYRange(yLayer);
      const spec = PALETTE_CATALOG[normalizePaletteId(palette)];
      const efGroup = new THREE.Group();
      const geometries: THREE.BufferGeometry[] = [];

      // 1) 褪色体块
      const pts: number[] = [];
      for (let i = 0; i < 4; i++) pts.push(quad.verts[i].x, y0, quad.verts[i].z);
      for (let i = 0; i < 4; i++) pts.push(quad.verts[i].x, y1, quad.verts[i].z);
      const fillGeo = new THREE.BufferGeometry();
      fillGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      fillGeo.setIndex([
        0, 2, 1, 0, 3, 2,
        4, 5, 6, 4, 6, 7,
        0, 1, 5, 0, 5, 4,
        1, 2, 6, 1, 6, 5,
        2, 3, 7, 2, 7, 6,
        3, 0, 4, 3, 4, 7,
      ]);
      geometries.push(fillGeo);

      const fillMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(yLayer === 0 ? '#A5ACAE' : spec.wall),
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const fillMesh = new THREE.Mesh(fillGeo, fillMat);
      fillMesh.renderOrder = 6;
      efGroup.add(fillMesh);

      // 2) 随后淡去的墨线轮廓
      const linePts: number[] = [];
      const pushSeg = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => {
        linePts.push(ax, ay, az, bx, by, bz);
      };
      for (let i = 0; i < 4; i++) {
        const a = quad.verts[i];
        const b = quad.verts[(i + 1) % 4];
        pushSeg(a.x, y0, a.z, b.x, y0, b.z);
        pushSeg(a.x, y1, a.z, b.x, y1, b.z);
        pushSeg(a.x, y0, a.z, a.x, y1, a.z);
      }
      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePts, 3));
      geometries.push(lineGeo);

      const lineMat = new THREE.LineBasicMaterial({
        color: '#23282B',
        transparent: true,
        opacity: 0.85,
        depthWrite: false,
      });
      const lineMesh = new THREE.LineSegments(lineGeo, lineMat);
      lineMesh.renderOrder = 7;
      efGroup.add(lineMesh);

      // 3) 原处淡墨晕痕（0.60s 缓缓扩散并消散）
      const stainMat = new THREE.ShaderMaterial({
        uniforms: {
          uOpacity: { value: 0.42 },
          uInkColor: { value: new THREE.Color('#2A3032') },
        },
        transparent: true,
        depthWrite: false,
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          void main() {
            vUv = uv;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          uniform float uOpacity;
          uniform vec3 uInkColor;
          varying vec2 vUv;
          void main() {
            vec2 p = vUv * 2.0 - 1.0;
            float r = length(p);
            float ang = atan(p.y, p.x);
            float wobble = 0.08 * sin(ang * 3.0 + 1.1) + 0.05 * cos(ang * 5.0 - 0.7);
            float edge = smoothstep(0.92, 0.25, r + wobble);
            // 淡墨水渍感：外缘略聚墨，中心微透
            float ring = smoothstep(0.2, 0.75, r + wobble) * 0.35 + 0.65;
            float alpha = edge * ring * uOpacity;
            if (alpha < 0.005) discard;
            gl_FragColor = vec4(uInkColor, alpha);
          }
        `,
      });
      const stainMesh = new THREE.Mesh(stainGeoShared, stainMat);
      stainMesh.position.set(quad.center.x, y0 + 0.025, quad.center.z);
      stainMesh.scale.setScalar(0.85);
      stainMesh.renderOrder = 5;
      efGroup.add(stainMesh);

      root.add(efGroup);
      active.push({
        group: efGroup,
        fillMat,
        lineMat,
        stainMat,
        stainMesh,
        geometries,
        elapsed: 0,
        duration: 0.6,
      });
    },
    update(dt: number) {
      for (let i = active.length - 1; i >= 0; i--) {
        const ef = active[i];
        ef.elapsed += dt;
        const t = ef.elapsed;

        // 0..0.08s 颜色先褪
        if (t <= 0.08) {
          ef.fillMat.opacity = 0.78 * (1 - t / 0.08);
        } else {
          ef.fillMat.opacity = 0;
        }

        // 0.08..0.18s 墨线随后淡去
        if (t <= 0.08) {
          ef.lineMat.opacity = 0.85;
        } else if (t <= 0.18) {
          ef.lineMat.opacity = 0.85 * (1 - (t - 0.08) / 0.1);
        } else {
          ef.lineMat.opacity = 0;
        }

        // 0..0.60s 原处淡墨痕缓缓晕开并消散
        const stainT = Math.min(1, t / ef.duration);
        const easeOut = 1 - Math.pow(1 - stainT, 2);
        ef.stainMesh.scale.setScalar(0.85 + easeOut * 0.45);
        ef.stainMat.uniforms.uOpacity.value = 0.42 * (1 - stainT * stainT);

        if (t >= ef.duration) {
          disposeEffect(ef);
          active.splice(i, 1);
        }
      }
    },
    clear() {
      for (const ef of active) disposeEffect(ef);
      active.length = 0;
    },
    dispose() {
      for (const ef of active) disposeEffect(ef);
      active.length = 0;
      stainGeoShared.dispose();
    },
  };
}
