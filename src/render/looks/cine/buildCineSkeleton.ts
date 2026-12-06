import * as THREE from 'three';
import type { Plinth, RoofPatch, Skeleton, Support, Vec3, WallSegment } from '../../../skeleton/types';
import { createCineMaterialLibrary, type CineMaterialLibrary } from './cineMaterials';

export interface CineLookStats {
  drawCalls: number;
  triangles: number;
  vertices: number;
  wallSegments: number;
  roofPatches: number;
  tileRibCount: number;
}

export interface CineLookResult {
  readonly group: THREE.Group;
  readonly materials: CineMaterialLibrary;
  readonly stats: CineLookStats;
  readonly dispose: () => void;
}

/**
 * 轻量几何合批收集器（按材质将同类三角面合批为单一 BufferGeometry，将整座水乡建筑群压至 5 Draw Call）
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
    const len = Math.hypot(nx, ny, nz) || 1;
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
   * 添加沿局部坐标系 (origin, right, up, forward) 的长方体（用于木柱、窗棂、马头墙、门框、斜撑等）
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
function buildPlinths(plinths: Plinth[], stoneBatch: GeometryBatch): void {
  const up: Vec3 = { x: 0, y: 1, z: 0 };
  const submergedY = -0.34;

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

      // 岸边青石压顶条（微突出 0.035）
      const midTop = lerpVec3(we.a, we.b, 0.5);
      stoneBatch.addOrientedBox(
        addVec3(addVec3(midTop, we.outward, 0.015), up, -0.025),
        tan,
        up,
        we.outward,
        len * 0.51,
        0.035,
        0.055,
        1.2,
      );

      // R2 河埠头：3 级探入水中的石台阶
      if (we.hasDock) {
        const dockWidth = Math.min(len * 0.56, 0.58);
        for (let s = 0; s < 3; s++) {
          const stepOut = 0.08 + s * 0.11;
          const stepY = we.a.y - 0.06 - s * 0.095;
          stoneBatch.addOrientedBox(
            {
              x: midTop.x + we.outward.x * stepOut,
              y: stepY,
              z: midTop.z + we.outward.z * stepOut,
            },
            tan,
            up,
            we.outward,
            dockWidth * 0.5,
            0.045,
            0.075,
            1.2,
          );
        }
      }
    }
  }
}

/**
 * 2) 粉墙主体（4 段垂直细分以精确承载墙根潮湿与檐下雨痕渐变）+ 马头墙 + 立体木门窗/美人靠
 */
function buildWalls(
  walls: WallSegment[],
  seed: number,
  wallBatch: GeometryBatch,
  woodBatch: GeometryBatch,
  windowBatch: GeometryBatch,
  roofBatch: GeometryBatch,
): void {
  const up: Vec3 = { x: 0, y: 1, z: 0 };
  const wallThick = 0.08;
  const vSegs = 4;

  for (const w of walls) {
    const len = distXZ(w.a, w.b);
    if (len < 0.05) continue;

    const tan = normalizeVec3(subVec3(w.b, w.a));
    const out = normalizeVec3({ x: w.outward.x, y: 0, z: w.outward.z });
    const seedNorm = hash01(w.id, seed);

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

    // 两端立柱（老木柱，强化江南木构骨架节奏）
    const midY = w.a.y + w.height * 0.5;
    if (w.kind === 'exterior') {
      woodBatch.addOrientedBox(
        { x: w.a.x + out.x * 0.015, y: midY, z: w.a.z + out.z * 0.015 },
        tan,
        up,
        out,
        0.028,
        w.height * 0.5,
        0.028,
        1.5,
      );
    }

    // R5 马头墙：三叠阶梯粉墙 + 顶部小青瓦压顶
    if (w.horseHeadTop) {
      const midBase = lerpVec3(w.a, w.b, 0.5);
      const topY = w.a.y + w.height;
      const steps = [
        { widthFrac: 0.96, h: 0.18, yOff: 0.09 },
        { widthFrac: 0.62, h: 0.16, yOff: 0.25 },
        { widthFrac: 0.30, h: 0.14, yOff: 0.39 },
      ];
      for (const st of steps) {
        const hw = len * 0.5 * st.widthFrac;
        const center: Vec3 = {
          x: midBase.x - out.x * (wallThick * 0.5),
          y: topY + st.yOff,
          z: midBase.z - out.z * (wallThick * 0.5),
        };
        wallBatch.addOrientedBox(center, tan, up, out, hw, st.h * 0.5, wallThick * 0.58, 1.0, [0, 0.4, seedNorm]);
        // 每级马头墙顶的小青瓦压顶檐
        roofBatch.addOrientedBox(
          { x: center.x, y: center.y + st.h * 0.5 + 0.022, z: center.z },
          tan,
          up,
          out,
          hw + 0.035,
          0.024,
          wallThick * 0.95,
          1.4,
        );
      }
    }

    // 开洞木作构件（窗棂、木门、铺面、美人靠）
    const mid = lerpVec3(w.a, w.b, 0.5);
    const frontPos = (yOff: number, depthOff: number): Vec3 => ({
      x: mid.x + out.x * depthOff,
      y: w.a.y + yOff,
      z: mid.z + out.z * depthOff,
    });

    if (w.opening === 'window' || w.opening === 'balcony') {
      const winW = Math.min(len * 0.52, 0.44);
      const winH = w.height * 0.44;
      const winY = w.height * 0.54;
      const frameT = 0.022;

      // 深色暗窗底（绝不发光）
      windowBatch.addOrientedBox(frontPos(winY, 0.008), tan, up, out, winW * 0.46, winH * 0.46, 0.008, 1.0);
      // 上下左右旧木窗框
      woodBatch.addOrientedBox(frontPos(winY + winH * 0.5, 0.02), tan, up, out, winW * 0.52, frameT, 0.024, 1.6);
      woodBatch.addOrientedBox(frontPos(winY - winH * 0.5, 0.02), tan, up, out, winW * 0.54, frameT * 1.15, 0.030, 1.6);
      woodBatch.addOrientedBox(
        addVec3(frontPos(winY, 0.02), tan, -winW * 0.5),
        tan,
        up,
        out,
        frameT,
        winH * 0.5,
        0.024,
        1.6,
      );
      woodBatch.addOrientedBox(
        addVec3(frontPos(winY, 0.02), tan, winW * 0.5),
        tan,
        up,
        out,
        frameT,
        winH * 0.5,
        0.024,
        1.6,
      );
      // 十字格栅窗棂（中竖棂 + 两道横棂）
      woodBatch.addOrientedBox(frontPos(winY, 0.022), tan, up, out, 0.011, winH * 0.48, 0.014, 1.6);
      woodBatch.addOrientedBox(frontPos(winY + winH * 0.16, 0.022), tan, up, out, winW * 0.48, 0.010, 0.014, 1.6);
      woodBatch.addOrientedBox(frontPos(winY - winH * 0.16, 0.022), tan, up, out, winW * 0.48, 0.010, 0.014, 1.6);

      // 美人靠（临水低矮木坐凳与外倾靠背）
      if (w.opening === 'balcony') {
        const seatW = Math.min(len * 0.72, 0.64);
        woodBatch.addOrientedBox(frontPos(0.14, 0.085), tan, up, out, seatW * 0.5, 0.022, 0.075, 1.5);
        woodBatch.addOrientedBox(frontPos(0.32, 0.145), tan, up, out, seatW * 0.52, 0.020, 0.022, 1.5);
        for (let bi = -2; bi <= 2; bi++) {
          const bx = (bi / 2) * (seatW * 0.44);
          woodBatch.addOrientedBox(
            addVec3(frontPos(0.23, 0.125), tan, bx),
            tan,
            up,
            out,
            0.014,
            0.10,
            0.016,
            1.5,
          );
        }
      }
    } else if (w.opening === 'door' || w.opening === 'backdoor' || w.opening === 'shopfront') {
      const doorW = w.opening === 'shopfront' ? Math.min(len * 0.74, 0.66) : Math.min(len * 0.42, 0.36);
      const doorH = w.height * 0.72;
      const doorY = doorH * 0.5;
      // 暗门洞 + 木门板
      windowBatch.addOrientedBox(frontPos(doorY, 0.008), tan, up, out, doorW * 0.46, doorH * 0.48, 0.008, 1.0);
      woodBatch.addOrientedBox(frontPos(doorY + doorH * 0.5, 0.026), tan, up, out, doorW * 0.54, 0.028, 0.032, 1.5);
      woodBatch.addOrientedBox(
        addVec3(frontPos(doorY, 0.024), tan, -doorW * 0.5),
        tan,
        up,
        out,
        0.026,
        doorH * 0.5,
        0.028,
        1.5,
      );
      woodBatch.addOrientedBox(
        addVec3(frontPos(doorY, 0.024), tan, doorW * 0.5),
        tan,
        up,
        out,
        0.026,
        doorH * 0.5,
        0.028,
        1.5,
      );
      // 铺面竖向木排门板与小挑檐
      if (w.opening === 'shopfront') {
        const planks = 4;
        for (let pi = 0; pi < planks; pi++) {
          const frac = (pi + 0.5) / planks - 0.5;
          woodBatch.addOrientedBox(
            addVec3(frontPos(doorY, 0.016), tan, frac * doorW * 0.88),
            tan,
            up,
            out,
            (doorW * 0.84) / (planks * 2) - 0.008,
            doorH * 0.46,
            0.014,
            1.6,
          );
        }
        roofBatch.addOrientedBox(frontPos(doorH + 0.06, 0.11), tan, up, out, doorW * 0.62, 0.022, 0.11, 1.4);
      }
    }
  }
}

/**
 * 沿任意坡面四边形 (r0->r1 为屋脊边，e0->e1 为檐口边) 生成：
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
  const up: Vec3 = { x: 0, y: 1, z: 0 };
  // 基层封底屋面板（略微下沉 0.018 防漏光）
  const r0b = addVec3(r0, up, -0.018);
  const r1b = addVec3(r1, up, -0.018);
  const e0b = addVec3(e0, up, -0.018);
  const e1b = addVec3(e1, up, -0.018);
  const spanLen = Math.max(distXZ(r0, r1), distXZ(e0, e1));
  const slopeLen = Math.max(distXZ(r0, e0), distXZ(r1, e1));
  roofBatch.addQuad(r0b, e0b, e1b, r1b, [0, 0], [0, slopeLen * 2], [spanLen * 2, slopeLen * 2], [spanLen * 2, 0]);

  // 真实 3D 盖瓦瓦垄条（每 0.115 世界单位一垄，近景清晰可辨瓦垄弧面与接缝）
  const ribSpacing = 0.115;
  const ribCount = Math.max(3, Math.min(36, Math.round(spanLen / ribSpacing)));
  const ribHalfW = 0.028;
  const ribHeight = 0.032;

  for (let i = 0; i <= ribCount; i++) {
    const u = i / ribCount;
    const topP = lerpVec3(r0, r1, u);
    const botP = lerpVec3(e0, e1, u);
    // 沿屋面微微下凹的江南举折曲线（中段轻微下垂 0.025）
    const midP = addVec3(lerpVec3(topP, botP, 0.5), up, -0.024);

    const ridgeDir = normalizeVec3(subVec3(r1, r0));
    const slopeDir = normalizeVec3(subVec3(botP, topP));
    const sideOffset = { x: ridgeDir.x * ribHalfW, y: 0, z: ridgeDir.z * ribHalfW };

    // 分两段折线逼近举折弧面瓦垄（每段左坡面 + 右坡面形成拱脊截面）
    const segs: Array<[Vec3, Vec3]> = [
      [topP, midP],
      [midP, botP],
    ];
    for (const [pA, pB] of segs) {
      const aL = addVec3(pA, sideOffset, -1);
      const aC = addVec3(pA, up, ribHeight);
      const aR = addVec3(pA, sideOffset, 1);
      const bL = addVec3(pB, sideOffset, -1);
      const bC = addVec3(pB, up, ribHeight);
      const bR = addVec3(pB, sideOffset, 1);

      roofBatch.addQuad(aL, bL, bC, aC, [0, 0], [0, 1], [0.5, 1], [0.5, 0]);
      roofBatch.addQuad(aC, bC, bR, aR, [0.5, 0], [0.5, 1], [1, 1], [1, 0]);
    }

    // 檐口勾头瓦当与滴水瓦（在 botP 端面立起瓦当圆头）
    roofBatch.addOrientedBox(
      addVec3(addVec3(botP, slopeDir, 0.012), up, 0.012),
      ridgeDir,
      up,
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
 * 3) 真实几何瓦垄屋面（支持双坡 gable、单坡 lean_to、攒尖 spire、合院 courtyard + 飞檐起翘）
 */
function buildRoofs(roofs: RoofPatch[], roofBatch: GeometryBatch): number {
  const up: Vec3 = { x: 0, y: 1, z: 0 };
  let totalRibs = 0;

  for (const rf of roofs) {
    const n = rf.outline.length;
    if (n < 3) continue;

    // 收集起翘檐角坐标，对匹配轮廓点微微上挑（江南翼角起翘）
    const liftedOutline: Vec3[] = rf.outline.map((pt) => {
      const isCorner = rf.eaveCorners.some((ec) => distXZ(ec, pt) < 0.12);
      return isCorner ? { x: pt.x, y: pt.y + 0.065, z: pt.z } : pt;
    });

    if (rf.ridge) {
      // 双坡 / 单坡：以屋脊中点与屋脊线段为轴，将轮廓每条边向屋脊投影成真实瓦垄坡面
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

      // 厚实青瓦正脊 + 两端微翘吻兽
      const ridgeDir = normalizeVec3(rVec);
      const ridgePerp: Vec3 = { x: -ridgeDir.z, y: 0, z: ridgeDir.x };
      const ridgeMid = lerpVec3(rA, rB, 0.5);
      const ridgeLen = Math.hypot(rVec.x, rVec.y, rVec.z);
      roofBatch.addOrientedBox(
        addVec3(ridgeMid, up, 0.042),
        ridgeDir,
        up,
        ridgePerp,
        ridgeLen * 0.52,
        0.045,
        0.042,
        1.5,
      );
      // 正脊两端微翘脊吻
      for (const endP of [rA, rB]) {
        roofBatch.addOrientedBox(
          addVec3(endP, up, 0.095),
          ridgeDir,
          up,
          ridgePerp,
          0.036,
          0.055,
          0.044,
          1.5,
        );
      }
    } else {
      // 攒尖顶（spire）或合院（courtyard）：向中心顶点汇聚真实瓦垄
      let cx = 0;
      let cy = 0;
      let cz = 0;
      for (const p of liftedOutline) {
        cx += p.x;
        cy += p.y;
        cz += p.z;
      }
      const peakHeight = rf.kind === 'spire' ? 0.62 : 0.42;
      const apex: Vec3 = { x: cx / n, y: cy / n + peakHeight, z: cz / n };

      for (let i = 0; i < n; i++) {
        const e0 = liftedOutline[i];
        const e1 = liftedOutline[(i + 1) % n];
        const top0 = lerpVec3(apex, e0, 0.04);
        const top1 = lerpVec3(apex, e1, 0.04);
        totalRibs += addTiledSlope(top0, top1, e0, e1, roofBatch);
      }

      // 攒尖宝顶（青瓦叠座 + 尖刹）
      if (rf.kind === 'spire') {
        const xAxis: Vec3 = { x: 1, y: 0, z: 0 };
        const zAxis: Vec3 = { x: 0, y: 0, z: 1 };
        roofBatch.addOrientedBox(addVec3(apex, up, 0.04), xAxis, up, zAxis, 0.065, 0.04, 0.065, 1.5);
        roofBatch.addOrientedBox(addVec3(apex, up, 0.12), xAxis, up, zAxis, 0.032, 0.06, 0.032, 1.5);
      }
    }
  }

  return totalRibs;
}

/**
 * 4) 支撑结构（吊脚柱、挑楼斜撑、廊桥石拱）
 */
function buildSupports(
  supports: Support[],
  woodBatch: GeometryBatch,
  stoneBatch: GeometryBatch,
): void {
  const up: Vec3 = { x: 0, y: 1, z: 0 };

  for (const sup of supports) {
    const span = subVec3(sup.topPos, sup.bottomPos);
    const len = Math.hypot(span.x, span.y, span.z);
    if (len < 0.05) continue;

    const mid = lerpVec3(sup.bottomPos, sup.topPos, 0.5);
    const dir = normalizeVec3(sup.dir.x || sup.dir.z ? sup.dir : { x: 1, y: 0, z: 0 });
    const perp: Vec3 = { x: -dir.z, y: 0, z: dir.x };

    if (sup.kind === 'stilt') {
      // 老木吊脚柱（直插水下防浮空）
      woodBatch.addOrientedBox(
        { x: mid.x, y: mid.y - 0.14, z: mid.z },
        dir,
        up,
        perp,
        0.042,
        len * 0.5 + 0.14,
        0.042,
        1.5,
      );
    } else if (sup.kind === 'corbel') {
      // 挑楼木牛腿斜撑
      const axis = normalizeVec3(span);
      const side = normalizeVec3({ x: -axis.z, y: 0, z: axis.x });
      const ortho: Vec3 = {
        x: axis.y * side.z - axis.z * side.y,
        y: axis.z * side.x - axis.x * side.z,
        z: axis.x * side.y - axis.y * side.x,
      };
      woodBatch.addOrientedBox(mid, side, axis, ortho, 0.032, len * 0.5, 0.038, 1.5);
    } else {
      // 石拱桥 / 过街石拱（发券石拱肋）
      stoneBatch.addOrientedBox(mid, dir, up, perp, 0.42, 0.09, 0.42, 1.2);
      stoneBatch.addOrientedBox(addVec3(mid, dir, -0.34), dir, up, perp, 0.08, 0.24, 0.40, 1.2);
      stoneBatch.addOrientedBox(addVec3(mid, dir, 0.34), dir, up, perp, 0.08, 0.24, 0.40, 1.2);
    }
  }
}

/**
 * T1.4 实景外观最小集主入口：
 * 将纯语义 Skeleton 契约渲染为低 Draw Call（5 合批 Mesh）的江南实景建筑群。
 */
export function buildCineLook(
  skeleton: Skeleton,
  seed = skeleton.seed,
  sharedMaterials?: CineMaterialLibrary,
): CineLookResult {
  const ownsMaterials = !sharedMaterials;
  const materials = sharedMaterials ?? createCineMaterialLibrary(0.78, 4);

  const stoneBatch = new GeometryBatch(false);
  const wallBatch = new GeometryBatch(true);
  const roofBatch = new GeometryBatch(false);
  const woodBatch = new GeometryBatch(false);
  const windowBatch = new GeometryBatch(false);

  buildPlinths(skeleton.plinths, stoneBatch);
  buildWalls(skeleton.walls, seed, wallBatch, woodBatch, windowBatch, roofBatch);
  const tileRibCount = buildRoofs(skeleton.roofs, roofBatch);
  buildSupports(skeleton.supports, woodBatch, stoneBatch);

  const group = new THREE.Group();
  group.name = `CineSkeletonLook_r${skeleton.revision}`;

  const geos: THREE.BufferGeometry[] = [];
  let drawCalls = 0;
  let vertices = 0;

  const mountBatch = (
    name: string,
    batch: GeometryBatch,
    mat: THREE.Material,
    castShadow: boolean,
  ): void => {
    const geo = batch.toGeometry();
    if (!geo) return;
    geos.push(geo);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = true;
    group.add(mesh);
    drawCalls += 1;
    vertices += batch.vertexCount;
  };

  mountBatch('CineStonePlinths', stoneBatch, materials.stone, true);
  mountBatch('CinePlasterWalls', wallBatch, materials.wall, true);
  mountBatch('CineTiledRoofs', roofBatch, materials.roofTile, true);
  mountBatch('CineOldWoodTrim', woodBatch, materials.oldWood, true);
  mountBatch('CineDarkWindows', windowBatch, materials.windowDark, false);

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
    },
    dispose: () => {
      for (const g of geos) g.dispose();
      if (ownsMaterials) {
        materials.dispose();
      }
    },
  };
}
