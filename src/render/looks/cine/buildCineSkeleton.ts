import * as THREE from 'three';
import { toLegacyPaletteId, type PaletteId } from '../../../game/types';
import { LAYER_HEIGHT, RIDGE_HEIGHT } from '../../../skeleton/constants';
import type {
  Feature,
  Mass,
  Plinth,
  RoofPatch,
  Skeleton,
  Support,
  Vec3,
  WallSegment,
} from '../../../skeleton/types';
import { createCineMaterialLibrary, type CineMaterialLibrary } from './cineMaterials';

export interface CineLookStats {
  drawCalls: number;
  triangles: number;
  vertices: number;
  wallSegments: number;
  roofPatches: number;
  tileRibCount: number;
  masses: number;
  supports: number;
  features: number;
}

export interface CineLookResult {
  readonly group: THREE.Group;
  readonly materials: CineMaterialLibrary;
  readonly stats: CineLookStats;
  readonly dispose: () => void;
}

const UP: Vec3 = { x: 0, y: 1, z: 0 };
const X_AXIS: Vec3 = { x: 1, y: 0, z: 0 };
const Z_AXIS: Vec3 = { x: 0, y: 0, z: 1 };

/**
 * 轻量几何合批收集器（按 (massId, 材质) 合批为独立 BufferGeometry，
 * 既保持极低 Draw Call，又允许每个 Mesh 精确挂载 idCategory 与 massId 供 ID Buffer 统计）
 */
class GeometryBatch {
  public positions: number[] = [];
  public normals: number[] = [];
  public uvs: number[] = [];
  public colors: number[] = [];
  private readonly useColors: boolean;

  constructor(useColors = false) {
    this.useColors = useColors;
  }

  public addTri(
    a: Vec3,
    b: Vec3,
    c: Vec3,
    uvA: [number, number],
    uvB: [number, number],
    uvC: [number, number],
    cA: [number, number, number] = [0, 0, 0.5],
    cB: [number, number, number] = [0, 0, 0.5],
    cC: [number, number, number] = [0, 0, 0.5],
  ): void {
    const abx = b.x - a.x;
    const aby = b.y - a.y;
    const abz = b.z - a.z;
    const acx = c.x - a.x;
    const acy = c.y - a.y;
    const acz = c.z - a.z;
    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-8) return;
    nx /= len;
    ny /= len;
    nz /= len;

    this.positions.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    this.normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    this.uvs.push(uvA[0], uvA[1], uvB[0], uvB[1], uvC[0], uvC[1]);
    if (this.useColors) {
      this.colors.push(...cA, ...cB, ...cC);
    }
  }

  public addQuad(
    p0: Vec3,
    p1: Vec3,
    p2: Vec3,
    p3: Vec3,
    uv0: [number, number],
    uv1: [number, number],
    uv2: [number, number],
    uv3: [number, number],
    c0: [number, number, number] = [0, 0, 0.5],
    c1: [number, number, number] = [0, 0, 0.5],
    c2: [number, number, number] = [0, 0, 0.5],
    c3: [number, number, number] = [0, 0, 0.5],
  ): void {
    this.addTri(p0, p1, p2, uv0, uv1, uv2, c0, c1, c2);
    this.addTri(p0, p2, p3, uv0, uv2, uv3, c0, c2, c3);
  }

  /**
   * 添加沿局部坐标系 (center, right, up, forward) 的长方体（用于木柱、窗棂、马头墙、门框、石阶、拱石等）
   */
  public addOrientedBox(
    center: Vec3,
    right: Vec3,
    up: Vec3,
    forward: Vec3,
    hx: number,
    hy: number,
    hz: number,
    uvScale = 1.2,
    vColor: [number, number, number] = [0, 0, 0.5],
  ): void {
    const pt = (sx: number, sy: number, sz: number): Vec3 => ({
      x: center.x + right.x * sx * hx + up.x * sy * hy + forward.x * sz * hz,
      y: center.y + right.y * sx * hx + up.y * sy * hy + forward.y * sz * hz,
      z: center.z + right.z * sx * hx + up.z * sy * hy + forward.z * sz * hz,
    });

    const p000 = pt(-1, -1, -1);
    const p100 = pt(1, -1, -1);
    const p110 = pt(1, 1, -1);
    const p010 = pt(-1, 1, -1);
    const p001 = pt(-1, -1, 1);
    const p101 = pt(1, -1, 1);
    const p111 = pt(1, 1, 1);
    const p011 = pt(-1, 1, 1);

    const ux = hx * 2 * uvScale;
    const uy = hy * 2 * uvScale;
    const uz = hz * 2 * uvScale;

    // +Z 前面
    this.addQuad(p001, p101, p111, p011, [0, 0], [ux, 0], [ux, uy], [0, uy], vColor, vColor, vColor, vColor);
    // -Z 背面
    this.addQuad(p100, p000, p010, p110, [0, 0], [ux, 0], [ux, uy], [0, uy], vColor, vColor, vColor, vColor);
    // +X 右面
    this.addQuad(p101, p100, p110, p111, [0, 0], [uz, 0], [uz, uy], [0, uy], vColor, vColor, vColor, vColor);
    // -X 左面
    this.addQuad(p000, p001, p011, p010, [0, 0], [uz, 0], [uz, uy], [0, uy], vColor, vColor, vColor, vColor);
    // +Y 顶面
    this.addQuad(p011, p111, p110, p010, [0, 0], [ux, 0], [ux, uz], [0, uz], vColor, vColor, vColor, vColor);
    // -Y 底面
    this.addQuad(p000, p100, p101, p001, [0, 0], [ux, 0], [ux, uz], [0, uz], vColor, vColor, vColor, vColor);
  }

  /**
   * 添加从 start 到 end 的方形截面梁/柱/枯梗
   */
  public addBeam(
    start: Vec3,
    end: Vec3,
    thickness: number,
    uvScale = 1.4,
    vColor: [number, number, number] = [0, 0, 0.5],
  ): void {
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const dz = end.z - start.z;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-5) return;

    const up: Vec3 = { x: dx / len, y: dy / len, z: dz / len };
    const ref: Vec3 = Math.abs(up.y) > 0.9 ? X_AXIS : UP;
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
    this.addOrientedBox(center, right, up, forward, half, len * 0.5, half, uvScale, vColor);
  }

  public toGeometry(): THREE.BufferGeometry | null {
    if (this.positions.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    if (this.useColors) {
      geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    }
    geo.computeBoundingSphere();
    return geo;
  }

  public get vertexCount(): number {
    return this.positions.length / 3;
  }
}

interface MassBatchGroup {
  massId: number;
  palette: PaletteId;
  wall: GeometryBatch;
  roof: GeometryBatch;
  wood: GeometryBatch;
  window: GeometryBatch;
  stone: GeometryBatch;
}

function hash01(id: number, seed: number): number {
  let h = (id * 374761393 + seed * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    z: a.z + (b.z - a.z) * t,
  };
}

function addVec3(a: Vec3, b: Vec3, scale = 1): Vec3 {
  return {
    x: a.x + b.x * scale,
    y: a.y + b.y * scale,
    z: a.z + b.z * scale,
  };
}

function subVec3(a: Vec3, b: Vec3): Vec3 {
  return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
}

function normalizeVec3(v: Vec3): Vec3 {
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  return { x: v.x / l, y: v.y / l, z: v.z / l };
}

function distXZ(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/**
 * 1) 石台基与临水驳岸 + R2 河埠头下水石阶
 */
function buildPlinths(
  plinths: Plinth[],
  stoneBatch: GeometryBatch,
): Set<number> {
  const submergedY = -0.34;
  const renderedDockQuads = new Set<number>();

  for (const p of plinths) {
    if (p.corners.length < 4) continue;
    const c = p.corners;

    // 铺石顶面
    stoneBatch.addQuad(
      c[0],
      c[1],
      c[2],
      c[3],
      [c[0].x * 0.9, c[0].z * 0.9],
      [c[1].x * 0.9, c[1].z * 0.9],
      [c[2].x * 0.9, c[2].z * 0.9],
      [c[3].x * 0.9, c[3].z * 0.9],
    );

    // 临水石驳岸与压顶石条
    for (const we of p.waterEdges) {
      const len = distXZ(we.a, we.b);
      if (len < 1e-4) continue;
      const tan = normalizeVec3(subVec3(we.b, we.a));
      const aBot: Vec3 = { x: we.a.x, y: submergedY, z: we.a.z };
      const bBot: Vec3 = { x: we.b.x, y: submergedY, z: we.b.z };
      const hSpan = we.a.y - submergedY;

      // 驳岸垂面（向下延伸至水下防穿帮）
      stoneBatch.addQuad(
        aBot,
        bBot,
        we.b,
        we.a,
        [0, 0],
        [len * 1.1, 0],
        [len * 1.1, hSpan * 1.1],
        [0, hSpan * 1.1],
      );

      // 岸边青石压顶条（微突出 0.015）
      const midTop = lerpVec3(we.a, we.b, 0.5);
      stoneBatch.addOrientedBox(
        addVec3(addVec3(midTop, we.outward, 0.015), UP, -0.025),
        tan,
        UP,
        we.outward,
        len * 0.51,
        0.035,
        0.055,
        1.2,
      );

      // R2 河埠头：3 级探入水中的石台阶 + 两侧青石矮护墩
      if (we.hasDock) {
        renderedDockQuads.add(p.quadId);
        const dockWidth = Math.min(len * 0.58, 0.58);
        for (let s = 0; s < 3; s++) {
          const stepOut = 0.08 + s * 0.12;
          const stepY = we.a.y - 0.06 - s * 0.095;
          stoneBatch.addOrientedBox(
            {
              x: midTop.x + we.outward.x * stepOut,
              y: stepY,
              z: midTop.z + we.outward.z * stepOut,
            },
            tan,
            UP,
            we.outward,
            dockWidth * 0.5,
            0.046,
            0.078,
            1.2,
          );
        }
        // 河埠头两侧矮青石护沿
        for (const side of [-1, 1]) {
          stoneBatch.addOrientedBox(
            addVec3(
              {
                x: midTop.x + we.outward.x * 0.14,
                y: we.a.y - 0.05,
                z: midTop.z + we.outward.z * 0.14,
              },
              tan,
              side * (dockWidth * 0.5 + 0.03),
            ),
            tan,
            UP,
            we.outward,
            0.032,
            0.12,
            0.16,
            1.2,
          );
        }
      }
    }
  }

  return renderedDockQuads;
}

/**
 * 2) 粉墙主体（exterior / party / gable）+ 马头墙 + 全部 6 种开洞构件 + 临水开敞亭木构
 */
function buildWalls(
  walls: WallSegment[],
  seed: number,
  pavilionMassIds: Set<number>,
  getMassBatch: (massId: number) => MassBatchGroup,
): void {
  const wallThick = 0.085;
  const vSegs = 4;

  for (const w of walls) {
    const len = distXZ(w.a, w.b);
    if (len < 0.05) continue;

    const batch = getMassBatch(w.massId);
    const { wall: wallBatch, wood: woodBatch, window: windowBatch, roof: roofBatch, stone: stoneBatch } = batch;

    const tan = normalizeVec3(subVec3(w.b, w.a));
    const out = normalizeVec3({ x: w.outward.x, y: 0, z: w.outward.z });
    const seedNorm = hash01(w.id, seed);
    const mid = lerpVec3(w.a, w.b, 0.5);
    const midY = w.a.y + w.height * 0.5;

    // R15 临水开敞亭：四面通透木构（亭柱 + 额枋挂落 + 低矮美人靠坐槛），不生成实体封闭粉墙
    if (pavilionMassIds.has(w.massId) && w.kind === 'exterior') {
      // 端头老木亭柱
      woodBatch.addOrientedBox(
        { x: w.a.x + out.x * 0.01, y: midY, z: w.a.z + out.z * 0.01 },
        tan,
        UP,
        out,
        0.036,
        w.height * 0.5,
        0.036,
        1.5,
      );
      // 檐下木额枋与雕花挂落横条
      woodBatch.addOrientedBox(
        { x: mid.x, y: w.a.y + w.height - 0.055, z: mid.z },
        tan,
        UP,
        out,
        len * 0.5,
        0.038,
        0.032,
        1.5,
      );
      woodBatch.addOrientedBox(
        { x: mid.x, y: w.a.y + w.height - 0.145, z: mid.z },
        tan,
        UP,
        out,
        len * 0.46,
        0.018,
        0.022,
        1.5,
      );
      for (let gi = -2; gi <= 2; gi++) {
        woodBatch.addOrientedBox(
          addVec3({ x: mid.x, y: w.a.y + w.height - 0.10, z: mid.z }, tan, (gi / 2) * len * 0.36),
          tan,
          UP,
          out,
          0.012,
          0.044,
          0.018,
          1.5,
        );
      }
      // 低矮亭槛坐凳与扶手栏杆（留出中间通道口）
      if (seedNorm > 0.25) {
        woodBatch.addOrientedBox(
          { x: mid.x, y: w.a.y + 0.16, z: mid.z },
          tan,
          UP,
          out,
          len * 0.46,
          0.022,
          0.068,
          1.5,
        );
        woodBatch.addOrientedBox(
          { x: mid.x + out.x * 0.03, y: w.a.y + 0.34, z: mid.z + out.z * 0.03 },
          tan,
          UP,
          out,
          len * 0.47,
          0.018,
          0.022,
          1.5,
        );
        for (let bi = -2; bi <= 2; bi++) {
          woodBatch.addOrientedBox(
            addVec3({ x: mid.x + out.x * 0.02, y: w.a.y + 0.25, z: mid.z + out.z * 0.02 }, tan, (bi / 2) * len * 0.38),
            tan,
            UP,
            out,
            0.013,
            0.09,
            0.016,
            1.5,
          );
        }
      }
      continue;
    }

    // 墙体主面（外侧 + 内侧略缩进形成厚度），垂直分 4 段写入三层做旧顶点色
    for (let s = 0; s < vSegs; s++) {
      const t0 = s / vSegs;
      const t1 = (s + 1) / vSegs;
      const y0 = w.a.y + w.height * t0;
      const y1 = w.a.y + w.height * t1;

      const root0 = w.touchesGround ? Math.pow(1 - t0, 2.2) : 0;
      const root1 = w.touchesGround ? Math.pow(1 - t1, 2.2) : 0;
      const eave0 = w.underEave ? Math.pow(t0, 1.8) : 0;
      const eave1 = w.underEave ? Math.pow(t1, 1.8) : 0;

      const col0: [number, number, number] = [root0, eave0, seedNorm];
      const col1: [number, number, number] = [root1, eave1, seedNorm];

      const a0: Vec3 = { x: w.a.x, y: y0, z: w.a.z };
      const b0: Vec3 = { x: w.b.x, y: y0, z: w.b.z };
      const b1: Vec3 = { x: w.b.x, y: y1, z: w.b.z };
      const a1: Vec3 = { x: w.a.x, y: y1, z: w.a.z };

      // 外墙面
      wallBatch.addQuad(
        a0,
        b0,
        b1,
        a1,
        [0, t0 * w.height],
        [len, t0 * w.height],
        [len, t1 * w.height],
        [0, t1 * w.height],
        col0,
        col0,
        col1,
        col1,
      );

      // 内背墙面（防止双面薄片穿帮）
      const ai0 = addVec3(a0, out, -wallThick);
      const bi0 = addVec3(b0, out, -wallThick);
      const bi1 = addVec3(b1, out, -wallThick);
      const ai1 = addVec3(a1, out, -wallThick);
      wallBatch.addQuad(
        bi0,
        ai0,
        ai1,
        bi1,
        [0, t0 * w.height],
        [len, t0 * w.height],
        [len, t1 * w.height],
        [0, t1 * w.height],
        col0,
        col0,
        col1,
        col1,
      );
    }

    // R10 山墙：顶部补充带厚度的三角形山花封顶（衔接双坡/单坡屋脊，防止山墙上方漏空）
    if (w.kind === 'gable') {
      const topY = w.a.y + w.height;
      const peakY = topY + RIDGE_HEIGHT * 0.96;
      const aOut: Vec3 = { x: w.a.x, y: topY, z: w.a.z };
      const bOut: Vec3 = { x: w.b.x, y: topY, z: w.b.z };
      const pOut: Vec3 = { x: mid.x, y: peakY, z: mid.z };
      const aIn = addVec3(aOut, out, -wallThick);
      const bIn = addVec3(bOut, out, -wallThick);
      const pIn = addVec3(pOut, out, -wallThick);
      const gableColBase: [number, number, number] = [0, w.underEave ? 0.55 : 0.25, seedNorm];
      const gableColTop: [number, number, number] = [0, w.underEave ? 0.92 : 0.52, seedNorm];

      wallBatch.addTri(
        aOut,
        bOut,
        pOut,
        [0, 0],
        [len, 0],
        [len * 0.5, RIDGE_HEIGHT],
        gableColBase,
        gableColBase,
        gableColTop,
      );
      wallBatch.addTri(
        bIn,
        aIn,
        pIn,
        [len, 0],
        [0, 0],
        [len * 0.5, RIDGE_HEIGHT],
        gableColBase,
        gableColBase,
        gableColTop,
      );
      wallBatch.addQuad(
        aIn,
        aOut,
        pOut,
        pIn,
        [0, 0],
        [wallThick, 0],
        [wallThick, RIDGE_HEIGHT],
        [0, RIDGE_HEIGHT],
        gableColBase,
        gableColBase,
        gableColTop,
        gableColTop,
      );
      wallBatch.addQuad(
        bOut,
        bIn,
        pIn,
        pOut,
        [0, 0],
        [wallThick, 0],
        [wallThick, RIDGE_HEIGHT],
        [0, RIDGE_HEIGHT],
        gableColBase,
        gableColBase,
        gableColTop,
        gableColTop,
      );
    }

    // 外墙端头立柱（老木柱，强化江南木构骨架节奏）
    if (w.kind === 'exterior' || w.kind === 'gable') {
      woodBatch.addOrientedBox(
        { x: w.a.x + out.x * 0.015, y: midY, z: w.a.z + out.z * 0.015 },
        tan,
        UP,
        out,
        0.028,
        w.height * 0.5,
        0.028,
        1.5,
      );
    }

    // R5 马头墙：三叠阶梯封火粉墙（清晰高出 RIDGE_HEIGHT）+ 每级小青瓦压帽
    if (w.kind === 'party' && w.horseHeadTop) {
      const topY = w.a.y + w.height;
      const tiers = [
        { widthFrac: 0.98, h: RIDGE_HEIGHT * 0.66 },
        { widthFrac: 0.64, h: RIDGE_HEIGHT * 1.08 },
        { widthFrac: 0.34, h: RIDGE_HEIGHT * 1.44 },
      ];
      for (const tier of tiers) {
        const hw = len * 0.5 * tier.widthFrac;
        const center: Vec3 = {
          x: mid.x - out.x * (wallThick * 0.5),
          y: topY + tier.h * 0.5,
          z: mid.z - out.z * (wallThick * 0.5),
        };
        wallBatch.addOrientedBox(
          center,
          tan,
          UP,
          out,
          hw,
          tier.h * 0.5,
          wallThick * 0.68,
          1.0,
          [0, 0.45, seedNorm],
        );
        // 阶梯顶部小青瓦压帽檐
        roofBatch.addOrientedBox(
          { x: center.x, y: topY + tier.h + 0.024, z: center.z },
          tan,
          UP,
          out,
          hw + 0.04,
          0.026,
          wallThick * 1.12,
          1.4,
        );
      }
    }

    // 开洞木作构件（window / door / shopfront / backdoor / balcony）
    if (w.opening === 'none') continue;

    const frontPos = (yOff: number, depthOff: number): Vec3 => ({
      x: mid.x + out.x * depthOff,
      y: w.a.y + yOff,
      z: mid.z + out.z * depthOff,
    });

    if (w.opening === 'window') {
      const winW = Math.min(len * 0.52, 0.44);
      const winH = w.height * 0.44;
      const winY = w.height * 0.54;
      const frameT = 0.022;

      // 深色暗窗底（绝不发光）
      windowBatch.addOrientedBox(frontPos(winY, 0.008), tan, UP, out, winW * 0.46, winH * 0.46, 0.008, 1.0);
      // 四周立体旧木窗框
      woodBatch.addOrientedBox(frontPos(winY + winH * 0.5, 0.022), tan, UP, out, winW * 0.52, frameT, 0.026, 1.6);
      woodBatch.addOrientedBox(frontPos(winY - winH * 0.5, 0.024), tan, UP, out, winW * 0.55, frameT * 1.15, 0.032, 1.6);
      for (const s of [-1, 1]) {
        woodBatch.addOrientedBox(
          addVec3(frontPos(winY, 0.022), tan, s * winW * 0.5),
          tan,
          UP,
          out,
          frameT,
          winH * 0.5,
          0.026,
          1.6,
        );
      }
      // 江南雕花旧木窗棂（中竖棂 + 两侧细竖棂 + 两道横棂）
      for (const sx of [-0.24, 0, 0.24]) {
        woodBatch.addOrientedBox(
          addVec3(frontPos(winY, 0.024), tan, sx * winW),
          tan,
          UP,
          out,
          sx === 0 ? 0.012 : 0.008,
          winH * 0.48,
          0.015,
          1.6,
        );
      }
      woodBatch.addOrientedBox(frontPos(winY + winH * 0.18, 0.024), tan, UP, out, winW * 0.48, 0.010, 0.015, 1.6);
      woodBatch.addOrientedBox(frontPos(winY - winH * 0.18, 0.024), tan, UP, out, winW * 0.48, 0.010, 0.015, 1.6);
    } else if (w.opening === 'balcony') {
      // R8 挑出美人靠：落地长窗 + 向外挑出木廊底板 + 底部双斜托 + 鹅颈外倾靠背与坐凳
      const balW = Math.min(len * 0.76, 0.70);
      const winH = w.height * 0.64;
      const winY = 0.06 + winH * 0.5;
      const outDist = 0.19;

      // 落地长窗暗底与窗框格栅
      windowBatch.addOrientedBox(frontPos(winY, 0.008), tan, UP, out, balW * 0.44, winH * 0.46, 0.008, 1.0);
      woodBatch.addOrientedBox(frontPos(winY + winH * 0.48, 0.022), tan, UP, out, balW * 0.48, 0.022, 0.026, 1.6);
      for (const sx of [-0.46, 0, 0.46]) {
        woodBatch.addOrientedBox(
          addVec3(frontPos(winY, 0.022), tan, sx * balW),
          tan,
          UP,
          out,
          0.018,
          winH * 0.48,
          0.024,
          1.6,
        );
      }
      woodBatch.addOrientedBox(frontPos(winY + winH * 0.12, 0.022), tan, UP, out, balW * 0.46, 0.011, 0.016, 1.6);

      // 挑出木底板与坐凳
      woodBatch.addOrientedBox(frontPos(0.04, outDist * 0.5), tan, UP, out, balW * 0.5, 0.026, outDist * 0.52, 1.5);
      woodBatch.addOrientedBox(frontPos(0.16, outDist * 0.55), tan, UP, out, balW * 0.48, 0.018, outDist * 0.36, 1.5);
      // 外沿微倾扶手横梁
      woodBatch.addOrientedBox(frontPos(0.34, outDist + 0.03), tan, UP, out, balW * 0.52, 0.020, 0.024, 1.5);
      // 栏杆立柱（向外出挑倾斜感）
      for (const ratio of [-0.46, -0.16, 0.16, 0.46]) {
        woodBatch.addBeam(
          addVec3(frontPos(0.06, outDist * 0.85), tan, balW * ratio),
          addVec3(frontPos(0.34, outDist + 0.03), tan, balW * ratio),
          0.026,
          1.5,
        );
      }
      // 底部双木斜托撑
      for (const s of [-0.36, 0.36]) {
        woodBatch.addBeam(
          addVec3(frontPos(-0.14, 0.0), tan, balW * s),
          addVec3(frontPos(0.03, outDist * 0.92), tan, balW * s),
          0.034,
          1.5,
        );
      }
    } else if (w.opening === 'door' || w.opening === 'backdoor' || w.opening === 'shopfront') {
      const doorW = w.opening === 'shopfront' ? Math.min(len * 0.74, 0.68) : Math.min(len * 0.42, 0.36);
      const doorH = w.height * 0.70;
      const doorY = doorH * 0.5;

      // 暗门洞 + 立体木门框
      windowBatch.addOrientedBox(frontPos(doorY, 0.008), tan, UP, out, doorW * 0.46, doorH * 0.48, 0.008, 1.0);
      woodBatch.addOrientedBox(frontPos(doorH + 0.01, 0.026), tan, UP, out, doorW * 0.54, 0.028, 0.032, 1.5);
      for (const s of [-1, 1]) {
        woodBatch.addOrientedBox(
          addVec3(frontPos(doorY, 0.024), tan, s * doorW * 0.5),
          tan,
          UP,
          out,
          0.026,
          doorH * 0.5,
          0.028,
          1.5,
        );
      }

      if (w.opening === 'shopfront') {
        // 铺面竖向木排门板与铺面小青瓦挑檐
        const planks = 4;
        for (let pi = 0; pi < planks; pi++) {
          const frac = (pi + 0.5) / planks - 0.5;
          woodBatch.addOrientedBox(
            addVec3(frontPos(doorY, 0.016), tan, frac * doorW * 0.88),
            tan,
            UP,
            out,
            (doorW * 0.84) / (planks * 2) - 0.008,
            doorH * 0.46,
            0.014,
            1.6,
          );
        }
        roofBatch.addOrientedBox(frontPos(doorH + 0.065, 0.115), tan, UP, out, doorW * 0.62, 0.024, 0.115, 1.4);
      } else {
        // 普通木门 / 后门：双开木门板 + 底部青石门槛
        for (const s of [-0.23, 0.23]) {
          woodBatch.addOrientedBox(
            addVec3(frontPos(doorY, 0.016), tan, s * doorW),
            tan,
            UP,
            out,
            doorW * 0.21,
            doorH * 0.46,
            0.014,
            1.6,
          );
        }
        stoneBatch.addOrientedBox(frontPos(0.025, 0.03), tan, UP, out, doorW * 0.56, 0.025, 0.042, 1.2);
      }

      // R7 临水后门：门外 2 级探出的青石小石阶
      if (w.opening === 'backdoor') {
        for (let st = 0; st < 2; st++) {
          stoneBatch.addOrientedBox(
            frontPos(-0.04 - st * 0.075, 0.09 + st * 0.105),
            tan,
            UP,
            out,
            doorW * 0.62,
            0.036,
            0.06,
            1.2,
          );
        }
      }
    }
  }
}

/**
 * 沿任意坡面四边形 (r0->r1 为高边/屋脊边，e0->e1 为低边/檐口边) 生成：
 * 1. 屋面暗底板
 * 2. 真实 3D 弧面瓦垄（仰瓦/盖瓦交替起伏几何）
 * 3. 檐口滴水瓦与圆勾头瓦当
 */
function addTiledSlope(
  r0: Vec3,
  r1: Vec3,
  e0: Vec3,
  e1: Vec3,
  roofBatch: GeometryBatch,
): number {
  const eaveLen = distXZ(e0, e1);
  const ridgeLen = distXZ(r0, r1);
  const spanLen = Math.max(ridgeLen, eaveLen);
  const slopeLen = Math.max(distXZ(r0, e0), distXZ(r1, e1));
  if (spanLen < 0.03 || slopeLen < 0.03) return 0;

  // 基层封底屋面板（略微下沉 0.018 防漏光）
  const r0b = addVec3(r0, UP, -0.018);
  const r1b = addVec3(r1, UP, -0.018);
  const e0b = addVec3(e0, UP, -0.018);
  const e1b = addVec3(e1, UP, -0.018);
  if (ridgeLen < 0.02) {
    roofBatch.addTri(r0b, e0b, e1b, [spanLen, 0], [0, slopeLen * 2], [spanLen * 2, slopeLen * 2]);
  } else {
    roofBatch.addQuad(r0b, e0b, e1b, r1b, [0, 0], [0, slopeLen * 2], [spanLen * 2, slopeLen * 2], [spanLen * 2, 0]);
  }

  // 真实 3D 盖瓦瓦垄条（每 0.115 世界单位一垄，近景清晰可辨瓦垄弧面与接缝）
  const ribSpacing = 0.115;
  const ribCount = Math.max(2, Math.min(36, Math.round(eaveLen / ribSpacing)));
  const ribHalfW = 0.027;
  const ribHeight = 0.031;
  const spanAxis = normalizeVec3(eaveLen >= ridgeLen ? subVec3(e1, e0) : subVec3(r1, r0));
  const sideOffset = { x: spanAxis.x * ribHalfW, y: 0, z: spanAxis.z * ribHalfW };

  for (let i = 0; i <= ribCount; i++) {
    const u = i / ribCount;
    const topP = lerpVec3(r0, r1, u);
    const botP = lerpVec3(e0, e1, u);
    if (distXZ(topP, botP) < 0.03) continue;

    // 沿屋面微微下凹的江南举折曲线（中段轻微下垂 0.024）
    const midP = addVec3(lerpVec3(topP, botP, 0.5), UP, -0.024);
    const slopeDir = normalizeVec3(subVec3(botP, topP));

    // 分两段折线逼近举折弧面瓦垄（每段左坡面 + 右坡面形成拱脊截面）
    const segs: Array<[Vec3, Vec3]> = [
      [topP, midP],
      [midP, botP],
    ];
    for (const [pA, pB] of segs) {
      const aL = addVec3(pA, sideOffset, -1);
      const aC = addVec3(pA, UP, ribHeight);
      const aR = addVec3(pA, sideOffset, 1);
      const bL = addVec3(pB, sideOffset, -1);
      const bC = addVec3(pB, UP, ribHeight);
      const bR = addVec3(pB, sideOffset, 1);

      roofBatch.addQuad(aL, bL, bC, aC, [0, 0], [0, 1], [0.5, 1], [0.5, 0]);
      roofBatch.addQuad(aC, bC, bR, aR, [0.5, 0], [0.5, 1], [1, 1], [1, 0]);
    }

    // 檐口勾头瓦当与滴水瓦（在 botP 端面立起瓦当圆头）
    roofBatch.addOrientedBox(
      addVec3(addVec3(botP, slopeDir, 0.012), UP, 0.012),
      spanAxis,
      UP,
      slopeDir,
      ribHalfW * 0.92,
      0.026,
      0.014,
      1.8,
    );
  }

  return ribCount + 1;
}

/**
 * 3) 真实几何瓦垄屋面（完整覆盖 gable 双坡、lean_to 单坡披檐、courtyard 四面内坡天井、spire 攒尖顶 + eaveCorners 起翘飞檐）
 */
function buildRoofs(
  roofs: RoofPatch[],
  getMassBatch: (massId: number) => MassBatchGroup,
): number {
  let totalRibs = 0;
  const eaveThick = 0.048;

  for (const rf of roofs) {
    const n = rf.outline.length;
    if (n < 3) continue;

    const roofBatch = getMassBatch(rf.massId).roof;

    // 计算轮廓质心
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const p of rf.outline) {
      cx += p.x;
      cy += p.y;
      cz += p.z;
    }
    cx /= n;
    cy /= n;
    cz /= n;

    // 对匹配 eaveCorners 的轮廓点微微上挑（江南翼角起翘）
    const liftedOutline: Vec3[] = rf.outline.map((pt) => {
      const isCorner = rf.eaveCorners.some((ec) => distXZ(ec, pt) < 0.14);
      return isCorner ? { x: pt.x, y: pt.y + 0.072, z: pt.z } : pt;
    });

    // 檐口下缘厚封边（防止平视与仰视镜头看到单面屋顶穿帮）
    for (let i = 0; i < n; i++) {
      const pA = liftedOutline[i];
      const pB = liftedOutline[(i + 1) % n];
      const eLen = distXZ(pA, pB);
      const aLow: Vec3 = { x: pA.x, y: pA.y - eaveThick, z: pA.z };
      const bLow: Vec3 = { x: pB.x, y: pB.y - eaveThick, z: pB.z };
      roofBatch.addQuad(aLow, bLow, pB, pA, [0, 0], [eLen * 2, 0], [eLen * 2, 0.2], [0, 0.2]);
    }

    if (rf.kind === 'spire' || rf.ridge === null) {
      // R15 亭 / R16 阁：攒尖顶（真实 3D 瓦垄向中心宝顶汇聚 + 四角戗脊）
      const apex: Vec3 = { x: cx, y: cy + RIDGE_HEIGHT * 1.45, z: cz };

      for (let i = 0; i < n; i++) {
        const e0 = liftedOutline[i];
        const e1 = liftedOutline[(i + 1) % n];
        const top0 = lerpVec3(apex, e0, 0.04);
        const top1 = lerpVec3(apex, e1, 0.04);
        totalRibs += addTiledSlope(top0, top1, e0, e1, roofBatch);
        // 攒尖斜戗脊
        roofBatch.addBeam(addVec3(apex, UP, 0.02), addVec3(e0, UP, 0.02), 0.048, 1.5);
      }

      // 攒尖宝顶（青瓦叠座 + 尖刹）
      roofBatch.addOrientedBox(addVec3(apex, UP, 0.045), X_AXIS, UP, Z_AXIS, 0.072, 0.042, 0.072, 1.5);
      roofBatch.addOrientedBox(addVec3(apex, UP, 0.13), X_AXIS, UP, Z_AXIS, 0.034, 0.068, 0.034, 1.5);
    } else if (rf.kind === 'courtyard') {
      // R11 四水归堂内坡天井：外檐 -> 环形屋脊 -> 内天井檐口（内外双坡均生成真实几何瓦垄）
      const ridgeY = cy + RIDGE_HEIGHT * 0.92;
      const innerEaveY = cy + 0.06;
      const ridgeRing: Vec3[] = liftedOutline.map((p) => ({
        x: cx + (p.x - cx) * 0.62,
        y: ridgeY,
        z: cz + (p.z - cz) * 0.62,
      }));
      const innerRing: Vec3[] = liftedOutline.map((p) => ({
        x: cx + (p.x - cx) * 0.34,
        y: innerEaveY,
        z: cz + (p.z - cz) * 0.34,
      }));

      for (let i = 0; i < n; i++) {
        const next = (i + 1) % n;
        // 外坡（屋脊环向外交泻至外檐）
        totalRibs += addTiledSlope(ridgeRing[i], ridgeRing[next], liftedOutline[i], liftedOutline[next], roofBatch);
        // 内坡（屋脊环向内下泻至天井口）
        totalRibs += addTiledSlope(ridgeRing[next], ridgeRing[i], innerRing[next], innerRing[i], roofBatch);
        // 屋脊环正脊瓦条
        roofBatch.addBeam(addVec3(ridgeRing[i], UP, 0.032), addVec3(ridgeRing[next], UP, 0.032), 0.064, 1.5);
        // 内天井檐口下缘封边
        const inA = innerRing[i];
        const inB = innerRing[next];
        roofBatch.addQuad(
          { x: inB.x, y: inB.y - eaveThick, z: inB.z },
          { x: inA.x, y: inA.y - eaveThick, z: inA.z },
          inA,
          inB,
          [0, 0],
          [1, 0],
          [1, 0.2],
          [0, 0.2],
        );
      }
    } else {
      // gable 双坡长屋 / lean_to 单坡披檐：沿屋脊线段投影生成真实瓦垄坡面
      const [rA, rB] = rf.ridge;
      const rVec = subVec3(rB, rA);
      const rLen2 = Math.max(1e-6, rVec.x * rVec.x + rVec.z * rVec.z);

      const projectToRidge = (p: Vec3): Vec3 => {
        const t = THREE.MathUtils.clamp(
          ((p.x - rA.x) * rVec.x + (p.z - rA.z) * rVec.z) / rLen2,
          0,
          1,
        );
        return lerpVec3(rA, rB, t);
      };

      for (let i = 0; i < n; i++) {
        const e0 = liftedOutline[i];
        const e1 = liftedOutline[(i + 1) % n];
        const p0 = projectToRidge(e0);
        const p1 = projectToRidge(e1);
        totalRibs += addTiledSlope(p0, p1, e0, e1, roofBatch);
      }

      // 厚实青瓦正脊（单坡披檐为贴墙泛水收口脊，双坡为正脊加两端微翘吻兽）
      const ridgeDir = normalizeVec3(rVec);
      const ridgePerp: Vec3 = { x: -ridgeDir.z, y: 0, z: ridgeDir.x };
      const ridgeMid = lerpVec3(rA, rB, 0.5);
      const ridgeLen = Math.hypot(rVec.x, rVec.y, rVec.z);
      roofBatch.addOrientedBox(
        addVec3(ridgeMid, UP, 0.042),
        ridgeDir,
        UP,
        ridgePerp,
        ridgeLen * 0.52,
        rf.kind === 'lean_to' ? 0.036 : 0.046,
        0.042,
        1.5,
      );
      if (rf.kind === 'gable') {
        for (const endP of [rA, rB]) {
          roofBatch.addOrientedBox(
            addVec3(endP, UP, 0.095),
            ridgeDir,
            UP,
            ridgePerp,
            0.036,
            0.056,
            0.044,
            1.5,
          );
        }
      }
    }

    // 起翘檐角飞檐翼角瓦饰（强化江南飞檐剪影）
    for (const corner of rf.eaveCorners) {
      const dirX = corner.x - cx;
      const dirZ = corner.z - cz;
      const dLen = Math.hypot(dirX, dirZ) || 1;
      const outDir: Vec3 = { x: dirX / dLen, y: 0.24, z: dirZ / dLen };
      const outNorm = normalizeVec3(outDir);
      const right = normalizeVec3({ x: -outNorm.z, y: 0, z: outNorm.x });
      const localUp: Vec3 = {
        x: right.y * outNorm.z - right.z * outNorm.y,
        y: right.z * outNorm.x - right.x * outNorm.z,
        z: right.x * outNorm.y - right.y * outNorm.x,
      };
      roofBatch.addOrientedBox(
        { x: corner.x + outNorm.x * 0.04, y: corner.y + 0.015, z: corner.z + outNorm.z * 0.04 },
        right,
        localUp,
        outNorm,
        0.042,
        0.024,
        0.072,
        1.6,
      );
    }
  }

  return totalRibs;
}

/**
 * 4) 支撑结构（corbel 挑楼双斜撑 / stilt 落水落台木柱 / arch_bridge 石拱廊桥 / street_arch 过街楼石拱）
 */
function buildSupports(
  supports: Support[],
  getMassBatch: (massId: number) => MassBatchGroup,
): void {
  for (const sup of supports) {
    const batch = getMassBatch(sup.massId);
    const { wood: woodBatch, stone: stoneBatch } = batch;
    const { topPos, bottomPos } = sup;
    const dir = normalizeVec3(
      Math.hypot(sup.dir.x, sup.dir.z) > 1e-4 ? { x: sup.dir.x, y: 0, z: sup.dir.z } : X_AXIS,
    );
    const side: Vec3 = { x: -dir.z, y: 0, z: dir.x };

    if (sup.kind === 'corbel') {
      // R12 挑楼：对称双老木牛腿斜撑 + 底部托梁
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
        woodBatch.addBeam(start, end, 0.068, 1.5);
      }
      woodBatch.addOrientedBox(
        { x: topPos.x, y: topPos.y - 0.026, z: topPos.z },
        side,
        UP,
        dir,
        0.42,
        0.032,
        0.42,
        1.4,
      );
    } else if (sup.kind === 'stilt') {
      // R14 吊脚柱：四角 4 根垂落老木柱（落水直插水下防浮空）+ 中段双侧横拉枋
      const offsets: Array<[number, number]> = [
        [-0.32, -0.32],
        [0.32, -0.32],
        [0.32, 0.32],
        [-0.32, 0.32],
      ];
      const dropDepth = bottomPos.y <= 0.01 ? -0.26 : bottomPos.y;
      for (const [ox, oz] of offsets) {
        woodBatch.addBeam(
          { x: topPos.x + ox, y: dropDepth, z: topPos.z + oz },
          { x: topPos.x + ox, y: topPos.y + 0.02, z: topPos.z + oz },
          0.064,
          1.5,
        );
      }
      const midY = (topPos.y + Math.max(0.14, bottomPos.y)) * 0.5;
      woodBatch.addBeam(
        { x: topPos.x - 0.32, y: midY, z: topPos.z - 0.32 },
        { x: topPos.x + 0.32, y: midY, z: topPos.z - 0.32 },
        0.042,
        1.5,
      );
      woodBatch.addBeam(
        { x: topPos.x - 0.32, y: midY, z: topPos.z + 0.32 },
        { x: topPos.x + 0.32, y: midY, z: topPos.z + 0.32 },
        0.042,
        1.5,
      );
    } else {
      // R13 石拱廊桥 (arch_bridge) 与过街楼石拱 (street_arch)
      const spanDir = dir;
      const widthDir = side;
      const halfSpan = 0.50;
      const halfWidth = 0.45;
      const archRise = Math.max(0.28, topPos.y - bottomPos.y - 0.14);
      const segments = 8;

      // 桥底平托青石板
      stoneBatch.addOrientedBox(
        { x: topPos.x, y: topPos.y - 0.042, z: topPos.z },
        spanDir,
        UP,
        widthDir,
        halfSpan,
        0.046,
        halfWidth,
        1.2,
      );

      // 两侧青石桥墩脚（跨水石拱深入水下，过街楼落于石台基）
      const pierBottom = sup.kind === 'arch_bridge' ? -0.26 : bottomPos.y;
      const pierTop = bottomPos.y + archRise * 0.46;
      const pierH = Math.max(0.12, pierTop - pierBottom);
      for (const s of [-1, 1]) {
        stoneBatch.addOrientedBox(
          {
            x: topPos.x + spanDir.x * s * (halfSpan - 0.085),
            y: pierBottom + pierH * 0.5,
            z: topPos.z + spanDir.z * s * (halfSpan - 0.085),
          },
          spanDir,
          UP,
          widthDir,
          0.105,
          pierH * 0.5,
          halfWidth,
          1.2,
        );
      }

      // 8 段精细半圆青石发券拱石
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
        const normal: Vec3 = {
          x: spanDir.x * Math.cos(midA),
          y: Math.sin(midA),
          z: spanDir.z * Math.cos(midA),
        };

        stoneBatch.addOrientedBox(
          { x: px, y: py, z: pz },
          tangent,
          normal,
          widthDir,
          (Math.PI * rSpan) / (segments * 1.82),
          0.056,
          halfWidth * 0.96,
          1.2,
        );
      }

      // 拱桥两侧青石护沿条（仅 arch_bridge 临水侧增加石望柱压沿）
      if (sup.kind === 'arch_bridge') {
        for (const ws of [-1, 1]) {
          stoneBatch.addOrientedBox(
            {
              x: topPos.x + widthDir.x * ws * (halfWidth - 0.03),
              y: topPos.y + 0.025,
              z: topPos.z + widthDir.z * ws * (halfWidth - 0.03),
            },
            spanDir,
            UP,
            widthDir,
            halfSpan,
            0.04,
            0.035,
            1.2,
          );
        }
      }
    }
  }
}

/**
 * 5) 特征物（dock 兜底 / pavilion 亭础 / tower 多层阁楼挑檐 / pond 冬末残荷水池 / courtyard_yard 天井铺地）
 */
function buildFeatures(
  features: Feature[],
  massById: Map<number, Mass>,
  renderedDockQuads: Set<number>,
  getMassBatch: (massId: number) => MassBatchGroup,
  commonStoneBatch: GeometryBatch,
  commonLotusBatch: GeometryBatch,
): number {
  let extraRibs = 0;

  for (const feat of features) {
    const { pos } = feat;

    if (feat.kind === 'dock') {
      // 若该格河埠头尚未由 plinth.waterEdges.hasDock 绘制，则在此兜底绘制 3 级石阶
      if (renderedDockQuads.has(feat.quadId)) continue;
      const out = normalizeVec3(
        Math.hypot(feat.dir.x, feat.dir.z) > 1e-4 ? { x: feat.dir.x, y: 0, z: feat.dir.z } : Z_AXIS,
      );
      const tan: Vec3 = { x: -out.z, y: 0, z: out.x };
      for (let s = 0; s < 3; s++) {
        commonStoneBatch.addOrientedBox(
          {
            x: pos.x + out.x * (0.08 + s * 0.12),
            y: pos.y + 0.10 - s * 0.095,
            z: pos.z + out.z * (0.08 + s * 0.12),
          },
          tan,
          UP,
          out,
          0.28,
          0.045,
          0.075,
          1.2,
        );
      }
    } else if (feat.kind === 'pavilion' && feat.massId !== null) {
      // R15 临水开敞亭：四角青石柱础 + 老木细亭柱补强
      const batch = getMassBatch(feat.massId);
      const baseY = pos.y - LAYER_HEIGHT;
      for (const [ox, oz] of [
        [-0.36, -0.36],
        [0.36, -0.36],
        [0.36, 0.36],
        [-0.36, 0.36],
      ]) {
        batch.stone.addOrientedBox(
          { x: pos.x + ox, y: baseY + 0.035, z: pos.z + oz },
          X_AXIS,
          UP,
          Z_AXIS,
          0.06,
          0.035,
          0.06,
          1.2,
        );
        batch.wood.addBeam(
          { x: pos.x + ox, y: baseY + 0.06, z: pos.z + oz },
          { x: pos.x + ox, y: pos.y, z: pos.z + oz },
          0.048,
          1.5,
        );
      }
    } else if (feat.kind === 'tower' && feat.massId !== null) {
      // R16 多层阁楼：逐层四面出挑的真实斜坡小青瓦腰檐 + 四角起翘飞檐 + 檐下木托枋
      const mass = massById.get(feat.massId);
      if (!mass) continue;
      const batch = getMassBatch(feat.massId);
      const halfX = (mass.bounds.max.x - mass.bounds.min.x) * 0.5;
      const halfZ = (mass.bounds.max.z - mass.bounds.min.z) * 0.5;
      const outX = halfX + 0.24;
      const outZ = halfZ + 0.24;
      const inX = Math.max(0.18, halfX - 0.02);
      const inZ = Math.max(0.18, halfZ - 0.02);

      for (let i = 0; i < mass.cells.length - 1; i++) {
        const tierTopY = mass.bounds.min.y + (i + 1) * LAYER_HEIGHT + 0.06;
        const tierEaveY = tierTopY - 0.16;
        const cornerLift = 0.055;

        const innerRing: Vec3[] = [
          { x: pos.x - inX, y: tierTopY, z: pos.z - inZ },
          { x: pos.x - inX, y: tierTopY, z: pos.z + inZ },
          { x: pos.x + inX, y: tierTopY, z: pos.z + inZ },
          { x: pos.x + inX, y: tierTopY, z: pos.z - inZ },
        ];
        const outerRing: Vec3[] = [
          { x: pos.x - outX, y: tierEaveY + cornerLift, z: pos.z - outZ },
          { x: pos.x - outX, y: tierEaveY + cornerLift, z: pos.z + outZ },
          { x: pos.x + outX, y: tierEaveY + cornerLift, z: pos.z + outZ },
          { x: pos.x + outX, y: tierEaveY + cornerLift, z: pos.z - outZ },
        ];

        for (let si = 0; si < 4; si++) {
          const next = (si + 1) % 4;
          extraRibs += addTiledSlope(innerRing[si], innerRing[next], outerRing[si], outerRing[next], batch.roof);
          // 檐口下缘厚封边
          const eA = outerRing[si];
          const eB = outerRing[next];
          batch.roof.addQuad(
            { x: eA.x, y: eA.y - 0.04, z: eA.z },
            { x: eB.x, y: eB.y - 0.04, z: eB.z },
            eB,
            eA,
            [0, 0],
            [1, 0],
            [1, 0.2],
            [0, 0.2],
          );
          // 檐下木挑枋
          batch.wood.addBeam(
            { x: innerRing[si].x, y: tierEaveY - 0.04, z: innerRing[si].z },
            { x: outerRing[si].x, y: tierEaveY, z: outerRing[si].z },
            0.034,
            1.5,
          );
        }
      }
    } else if (feat.kind === 'pond') {
      // R17 冬末残荷水池：四周青石池沿 + 水面浮枯荷叶 + 弯折冬末残荷细梗（严禁盛开荷花）
      const rim = 0.44;
      for (const [ox, oz, hx, hz] of [
        [0, -rim, rim + 0.04, 0.042],
        [0, rim, rim + 0.04, 0.042],
        [-rim, 0, 0.042, rim],
        [rim, 0, 0.042, rim],
      ]) {
        commonStoneBatch.addOrientedBox(
          { x: pos.x + ox, y: 0.04, z: pos.z + oz },
          X_AXIS,
          UP,
          Z_AXIS,
          hx,
          0.048,
          hz,
          1.2,
        );
      }

      // 3 片深青褐湿枯浮荷叶（微倾贴水）
      const pads: Array<[number, number, number, number]> = [
        [-0.14, -0.10, 0.14, 0.3],
        [0.13, 0.09, 0.12, 1.1],
        [-0.04, 0.17, 0.10, 2.2],
      ];
      for (const [px, pz, rad, ang] of pads) {
        const right: Vec3 = { x: Math.cos(ang), y: 0, z: Math.sin(ang) };
        const fwd: Vec3 = { x: -Math.sin(ang), y: 0, z: Math.cos(ang) };
        commonLotusBatch.addOrientedBox(
          { x: pos.x + px, y: 0.014, z: pos.z + pz },
          right,
          UP,
          fwd,
          rad,
          0.008,
          rad * 0.86,
          1.0,
        );
      }

      // 4 根弯折冬末残荷枯梗（两段折线表现冬末垂折感）
      const stems: Array<[number, number, number, number, number]> = [
        [-0.12, -0.08, 0.23, 0.06, -0.04],
        [0.10, 0.06, 0.19, -0.05, 0.05],
        [0.04, -0.15, 0.16, 0.04, 0.04],
        [-0.16, 0.12, 0.14, 0.05, -0.03],
      ];
      for (const [sx, sz, h, bx, bz] of stems) {
        const base: Vec3 = { x: pos.x + sx, y: 0.005, z: pos.z + sz };
        const knee: Vec3 = { x: pos.x + sx + bx * 0.45, y: h, z: pos.z + sz + bz * 0.45 };
        const tip: Vec3 = { x: pos.x + sx + bx, y: h * 0.72, z: pos.z + sz + bz };
        commonLotusBatch.addBeam(base, knee, 0.015, 1.0);
        commonLotusBatch.addBeam(knee, tip, 0.012, 1.0);
      }
    } else if (feat.kind === 'courtyard_yard') {
      // R18 天井院：中庭精细青石方砖铺地 + 四周压边石条
      commonStoneBatch.addOrientedBox(
        { x: pos.x, y: pos.y + 0.018, z: pos.z },
        X_AXIS,
        UP,
        Z_AXIS,
        0.38,
        0.018,
        0.38,
        1.4,
      );
      const border = 0.40;
      for (const [ox, oz, hx, hz] of [
        [0, -border, border + 0.02, 0.032],
        [0, border, border + 0.02, 0.032],
        [-border, 0, 0.032, border],
        [border, 0, 0.032, border],
      ]) {
        commonStoneBatch.addOrientedBox(
          { x: pos.x + ox, y: pos.y + 0.028, z: pos.z + oz },
          X_AXIS,
          UP,
          Z_AXIS,
          hx,
          0.022,
          hz,
          1.2,
        );
      }
    }
    // feat.kind === 'balcony' 已由 wall.opening === 'balcony' 统一渲染，避免重复叠加
  }

  return extraRibs;
}

/**
 * M3-T3.1 & T3.2 实景外观全构型主入口：
 * - 完整覆盖 Skeleton 全部字段与 C01–C14 标准构型；
 * - 复用四尺度 Triplanar 做旧粉墙 Shader，为 ink / wood / slate 三色板提供低饱和实景变体；
 * - 所有生成的玩家建筑 Mesh 均挂载 userData.idCategory = 'player_building' 与 userData.massId。
 */
export function buildCineLook(
  skeleton: Skeleton,
  seed = skeleton.seed,
  sharedMaterials?: CineMaterialLibrary,
): CineLookResult {
  const ownsMaterials = !sharedMaterials;
  const materials = sharedMaterials ?? createCineMaterialLibrary(0.78, 4);

  const massById = new Map<number, Mass>();
  for (const m of skeleton.masses) {
    massById.set(m.id, m);
  }

  const pavilionMassIds = new Set<number>();
  for (const f of skeleton.features) {
    if (f.kind === 'pavilion' && f.massId !== null) {
      pavilionMassIds.add(f.massId);
    }
  }

  const massBatches = new Map<number, MassBatchGroup>();
  const getMassBatch = (massId: number): MassBatchGroup => {
    let existing = massBatches.get(massId);
    if (!existing) {
      const palette: PaletteId = massById.get(massId)?.palette ?? 'ink';
      existing = {
        massId,
        palette,
        wall: new GeometryBatch(true),
        roof: new GeometryBatch(false),
        wood: new GeometryBatch(false),
        window: new GeometryBatch(false),
        stone: new GeometryBatch(false),
      };
      massBatches.set(massId, existing);
    }
    return existing;
  };

  const commonStoneBatch = new GeometryBatch(false);
  const commonLotusBatch = new GeometryBatch(false);

  // 1. 台基、临水驳岸与 R2 河埠头
  const renderedDockQuads = buildPlinths(skeleton.plinths, commonStoneBatch);
  // 2. 墙段（exterior / party+马头墙 / gable 山墙）、全部 6 种开洞与 R15 开敞亭木构
  buildWalls(skeleton.walls, seed, pavilionMassIds, getMassBatch);
  // 3. 真实几何瓦垄屋面（gable / lean_to / courtyard / spire + eaveCorners）
  let tileRibCount = buildRoofs(skeleton.roofs, getMassBatch);
  // 4. 支撑结构（corbel / stilt / arch_bridge / street_arch）
  buildSupports(skeleton.supports, getMassBatch);
  // 5. 特征物（dock 兜底 / pavilion 柱础 / tower 逐层挑檐 / pond 冬末残荷 / courtyard_yard 天井铺地）
  tileRibCount += buildFeatures(
    skeleton.features,
    massById,
    renderedDockQuads,
    getMassBatch,
    commonStoneBatch,
    commonLotusBatch,
  );

  const group = new THREE.Group();
  group.name = `CineSkeletonLook_r${skeleton.revision}`;
  group.userData.idCategory = 'player_building';

  const geos: THREE.BufferGeometry[] = [];
  let drawCalls = 0;
  let vertices = 0;

  const mountBatch = (
    name: string,
    batch: GeometryBatch,
    mat: THREE.Material,
    castShadow: boolean,
    massId: number | null,
  ): void => {
    const geo = batch.toGeometry();
    if (!geo) return;
    geos.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    mesh.userData.idCategory = 'player_building';
    mesh.userData.massId = massId;
    group.add(mesh);
    drawCalls += 1;
    vertices += batch.vertexCount;
  };

  // 挂载公共台基/驳岸/天井/冬末残荷水池（massId = null）
  mountBatch('CineStonePlinths', commonStoneBatch, materials.stone, true, null);
  mountBatch('CineWitheredLotus', commonLotusBatch, materials.witheredLotus, false, null);

  // 按 massId 挂载各体块建筑 Mesh（确保三色板材质正确映射且每个 Mesh 携带精确 massId）
  const sortedMassIds = Array.from(massBatches.keys()).sort((a, b) => a - b);
  for (const massId of sortedMassIds) {
    const mb = massBatches.get(massId)!;
    const legacyPal = toLegacyPaletteId(mb.palette);
    const wallMat = materials.wallByPalette[legacyPal] ?? materials.wall;
    const woodMat = materials.woodByPalette[legacyPal] ?? materials.oldWood;

    mountBatch(`CinePlasterWalls_m${massId}_${mb.palette}`, mb.wall, wallMat, true, massId);
    mountBatch(`CineTiledRoofs_m${massId}`, mb.roof, materials.roofTile, true, massId);
    mountBatch(`CineOldWoodTrim_m${massId}_${mb.palette}`, mb.wood, woodMat, true, massId);
    mountBatch(`CineDarkWindows_m${massId}`, mb.window, materials.windowDark, false, massId);
    mountBatch(`CineMassStone_m${massId}`, mb.stone, materials.stone, true, massId);
  }

  return {
    group,
    materials,
    stats: {
      drawCalls,
      triangles: Math.floor(vertices / 3),
      vertices,
      wallSegments: skeleton.walls.length,
      roofPatches: skeleton.roofs.length,
      tileRibCount,
      masses: skeleton.masses.length,
      supports: skeleton.supports.length,
      features: skeleton.features.length,
    },
    dispose: () => {
      for (const g of geos) g.dispose();
      if (ownsMaterials) {
        materials.dispose();
      }
      group.clear();
    },
  };
}
