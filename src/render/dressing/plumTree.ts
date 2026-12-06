import * as THREE from 'three';
import { createSeededRandom, type RandomSource } from '../random';

export interface PlumTreeOptions {
  /** 树体整体缩放（默认 1.0，对应真实约 3.2~3.8m 临水老梅） */
  scale?: number;
  /** 向水面倾斜探出的水平方向（单位向量），默认沿 +X 探出 */
  leanDir?: THREE.Vector2;
  /** 倾斜强度（0~1，默认 0.55，模拟临水横斜老梅） */
  leanStrength?: number;
  /** 画质档：full（完整末梢与花簇）| reduced（末梢与花减半） */
  detailLevel?: 'full' | 'reduced';
  /** 是否为前景框景专用单主干横枝（用于 S1/S4 镜头边缘斜探） */
  foregroundBough?: boolean;
  /** 花朵缩放倍率（默认 0.72，贴近 r01 繁密细碎小花比例） */
  flowerScale?: number;
}

export interface PlumTreeInstance {
  group: THREE.Group;
  /** 花朵局部坐标锚点（供 T1.7 落花粒子系统发射） */
  blossomAnchors: THREE.Vector3[];
  /** 统计信息（供性能与验收报告使用） */
  stats: {
    branchCount: number;
    flowerCount: number;
    budCount: number;
    triangles: number;
    drawCalls: number;
  };
  dispose(): void;
}

interface TubeBuilder {
  positions: number[];
  normals: number[];
  uvs: number[];
  indices: number[];
}

function createTubeBuilder(): TubeBuilder {
  return { positions: [], normals: [], uvs: [], indices: [] };
}

/**
 * 沿 Catmull-Rom 样条生成连续变半径有机枝干管（带树节瘤结与椭率微变，根除圆柱拼接断口）
 */
function appendOrganicBranch(
  tb: TubeBuilder,
  points: THREE.Vector3[],
  rStart: number,
  rEnd: number,
  tubularSegments: number,
  radialSegments: number,
  rand: RandomSource,
  capTip: boolean,
): void {
  if (points.length < 2) return;
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal', 0.45);
  const frames = curve.computeFrenetFrames(tubularSegments, false);
  const baseVertex = tb.positions.length / 3;

  // 随机树节相位与轻度椭率，避免机械圆柱感
  const knotPhase = rand() * Math.PI * 2;
  const ovalAmt = 0.08 + rand() * 0.1;

  for (let i = 0; i <= tubularSegments; i++) {
    const t = i / tubularSegments;
    const center = curve.getPointAt(t);
    const N = frames.normals[i];
    const B = frames.binormals[i];

    // 根部微膨大 + 指数平滑收细 + 轻微老梅节疤隆起
    const rootFlare = t < 0.16 ? 1 + (1 - t / 0.16) * (1 - t / 0.16) * 0.32 : 1;
    const knotBump = 1 + Math.sin(t * Math.PI * 5 + knotPhase) * 0.065 * (1 - t * 0.5);
    const radius = Math.max(0.0025, THREE.MathUtils.lerp(rStart, rEnd, Math.pow(t, 0.85)) * rootFlare * knotBump);

    for (let j = 0; j <= radialSegments; j++) {
      const u = j / radialSegments;
      const theta = u * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const rx = radius * (1 + ovalAmt * Math.cos(theta * 2 + knotPhase));
      const ry = radius * (1 - ovalAmt * 0.5 * Math.cos(theta * 2 + knotPhase));

      const nx = cosT * N.x + sinT * B.x;
      const ny = cosT * N.y + sinT * B.y;
      const nz = cosT * N.z + sinT * B.z;

      const px = center.x + cosT * rx * N.x + sinT * ry * B.x;
      const py = center.y + cosT * rx * N.y + sinT * ry * B.y;
      const pz = center.z + cosT * rx * N.z + sinT * ry * B.z;

      tb.positions.push(px, py, pz);
      const nLen = Math.hypot(nx, ny, nz) || 1;
      tb.normals.push(nx / nLen, ny / nLen, nz / nLen);
      tb.uvs.push(u * 2, t * 4);
    }
  }

  const ringStride = radialSegments + 1;
  for (let i = 0; i < tubularSegments; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = baseVertex + i * ringStride + j;
      const b = baseVertex + (i + 1) * ringStride + j;
      const c = baseVertex + (i + 1) * ringStride + (j + 1);
      const d = baseVertex + i * ringStride + (j + 1);
      tb.indices.push(a, b, d, b, c, d);
    }
  }

  if (capTip) {
    const tipCenter = curve.getPointAt(1);
    const tipTangent = curve.getTangentAt(1).normalize();
    const tipIdx = tb.positions.length / 3;
    tb.positions.push(
      tipCenter.x + tipTangent.x * rEnd * 1.4,
      tipCenter.y + tipTangent.y * rEnd * 1.4,
      tipCenter.z + tipTangent.z * rEnd * 1.4,
    );
    tb.normals.push(tipTangent.x, tipTangent.y, tipTangent.z);
    tb.uvs.push(0.5, 4.2);
    const lastRing = baseVertex + tubularSegments * ringStride;
    for (let j = 0; j < radialSegments; j++) {
      tb.indices.push(lastRing + j, tipIdx, lastRing + j + 1);
    }
  }
}

/**
 * 程序化生成老梅暗墨湿润裂纹树皮纹理（带微弱青苔斑，对标 r03）
 */
function createBarkTextures(seed: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
} {
  const rand = createSeededRandom(seed ^ 0x51a7b3);
  const size = 256;
  const colCanvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colCanvas.width = bumpCanvas.width = roughCanvas.width = size;
  colCanvas.height = bumpCanvas.height = roughCanvas.height = size;

  const colCtx = colCanvas.getContext('2d')!;
  const bumpCtx = bumpCanvas.getContext('2d')!;
  const roughCtx = roughCanvas.getContext('2d')!;

  colCtx.fillStyle = '#182226';
  colCtx.fillRect(0, 0, size, size);
  bumpCtx.fillStyle = '#707070';
  bumpCtx.fillRect(0, 0, size, size);
  roughCtx.fillStyle = '#9a9a9a';
  roughCtx.fillRect(0, 0, size, size);

  // 纵向苍劲树皮裂纹
  for (let i = 0; i < 240; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const h = 18 + rand() * 68;
    const w = 1 + rand() * 3.2;
    const dark = rand() > 0.35;

    colCtx.fillStyle = dark ? 'rgba(10, 15, 18, 0.55)' : 'rgba(42, 56, 60, 0.32)';
    colCtx.fillRect(x, y, w, h);

    bumpCtx.fillStyle = dark ? 'rgba(25, 25, 25, 0.6)' : 'rgba(215, 215, 215, 0.45)';
    bumpCtx.fillRect(x, y, w, h);

    // 湿润裂纹处偏光滑，脊部略粗糙
    roughCtx.fillStyle = dark ? 'rgba(90, 90, 90, 0.5)' : 'rgba(195, 195, 195, 0.4)';
    roughCtx.fillRect(x, y, w, h);
  }

  // 极克制的潮湿青苔微斑
  for (let i = 0; i < 36; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 4 + rand() * 14;
    const g = colCtx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(38, 62, 58, 0.34)');
    g.addColorStop(1, 'rgba(38, 62, 58, 0)');
    colCtx.fillStyle = g;
    colCtx.beginPath();
    colCtx.arc(x, y, r, 0, Math.PI * 2);
    colCtx.fill();
  }

  const wrap = (c: HTMLCanvasElement, isColor: boolean) => {
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: wrap(colCanvas, true),
    bumpMap: wrap(bumpCanvas, false),
    roughnessMap: wrap(roughCanvas, false),
  };
}

/**
 * 真实 3D 五瓣碗状梅花几何体（含深红花萼与微凹 5 瓣，彻底规避十字贴片红线 X5）
 */
function createPlumFlowerGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];

  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    colA: [number, number, number],
    colB: [number, number, number],
    colC: [number, number, number],
  ) => {
    const base = positions.length / 3;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const nl = Math.hypot(nx, ny, nz) || 1;
    nx /= nl;
    ny /= nl;
    nz /= nl;

    positions.push(...a, ...b, ...c);
    normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
    colors.push(...colA, ...colB, ...colC);
    indices.push(base, base + 1, base + 2);
  };

  // 花萼（底部深绛红小碗）
  const calyxCol: [number, number, number] = [0.28, 0.11, 0.14];
  const centerBottom: [number, number, number] = [0, -0.012, 0];
  const calyxR = 0.012;
  for (let k = 0; k < 5; k++) {
    const a0 = (k / 5) * Math.PI * 2;
    const a1 = ((k + 1) / 5) * Math.PI * 2;
    pushTri(
      centerBottom,
      [Math.cos(a1) * calyxR, 0.002, Math.sin(a1) * calyxR],
      [Math.cos(a0) * calyxR, 0.002, Math.sin(a0) * calyxR],
      calyxCol,
      calyxCol,
      calyxCol,
    );
  }

  // 5 片圆润微凹碗状花瓣（中心偏深梅红，瓣缘柔和浅梅红）
  const baseCol: [number, number, number] = [0.52, 0.21, 0.26];
  const midCol: [number, number, number] = [0.74, 0.36, 0.41];
  const tipCol: [number, number, number] = [0.83, 0.47, 0.51];
  const petalLen = 0.036;
  const petalHalfW = 0.018;

  for (let k = 0; k < 5; k++) {
    const angle = (k / 5) * Math.PI * 2;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const tx = -sinA;
    const tz = cosA;

    const pt = (r: number, w: number, y: number): [number, number, number] => [
      cosA * r + tx * w,
      y,
      sinA * r + tz * w,
    ];

    const pRoot = pt(0.004, 0, 0.002);
    const pMidL = pt(petalLen * 0.56, -petalHalfW, 0.013);
    const pMidC = pt(petalLen * 0.58, 0, 0.009); // 中央略凹呈碗状
    const pMidR = pt(petalLen * 0.56, petalHalfW, 0.013);
    const pTipL = pt(petalLen * 0.92, -petalHalfW * 0.52, 0.018);
    const pTipC = pt(petalLen, 0, 0.019);
    const pTipR = pt(petalLen * 0.92, petalHalfW * 0.52, 0.018);

    pushTri(pRoot, pMidL, pMidC, baseCol, midCol, midCol);
    pushTri(pRoot, pMidC, pMidR, baseCol, midCol, midCol);
    pushTri(pMidL, pTipL, pMidC, midCol, tipCol, midCol);
    pushTri(pMidC, pTipL, pTipC, midCol, tipCol, tipCol);
    pushTri(pMidC, pTipC, pTipR, midCol, tipCol, tipCol);
    pushTri(pMidC, pTipR, pMidR, midCol, tipCol, midCol);
  }

  // 中心微小淡金花蕊点
  const stamenCol: [number, number, number] = [0.85, 0.72, 0.54];
  const sR = 0.006;
  pushTri([-sR, 0.012, -sR], [sR, 0.012, -sR], [0, 0.018, sR], stamenCol, stamenCol, stamenCol);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  return geo;
}

/**
 * 圆润含苞花蕾几何体
 */
function createPlumBudGeometry(): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.014, 7, 6);
  geo.scale(0.88, 1.28, 0.88);
  geo.translate(0, 0.012, 0);
  return geo;
}

/**
 * 生成冬末寒梅树（对标 docs/refs/r03_old_plum_fog.jpg & r06_plum_branch_closeup.jpg）
 */
export function createPlumTree(seed: number, options?: PlumTreeOptions): PlumTreeInstance {
  const rand = createSeededRandom(seed);
  const scale = options?.scale ?? 1.0;
  const leanDir = (options?.leanDir ?? new THREE.Vector2(1, 0.25)).clone().normalize();
  const leanStrength = options?.leanStrength ?? 0.55;
  const reduced = options?.detailLevel === 'reduced';
  const fgBough = options?.foregroundBough ?? false;
  const flowerScale = options?.flowerScale ?? 0.72;

  const group = new THREE.Group();
  group.name = `PlumTree_${seed}`;
  group.scale.setScalar(scale);

  const tb = createTubeBuilder();
  let branchCount = 0;

  interface BlossomSpot {
    pos: THREE.Vector3;
    dir: THREE.Vector3;
    isBud: boolean;
    scale: number;
  }
  const spots: BlossomSpot[] = [];

  // 递归生成老梅折线虬枝（level 0=主干, 1=粗主枝, 2=曲折中枝, 3=细密末梢）
  const growBranch = (
    origin: THREE.Vector3,
    initDir: THREE.Vector3,
    length: number,
    rStart: number,
    level: number,
  ) => {
    branchCount++;
    const segSteps = level === 0 ? 7 : level === 1 ? 6 : level === 2 ? 5 : 4;
    const stepLen = length / segSteps;
    const pts: THREE.Vector3[] = [origin.clone()];

    const cur = origin.clone();
    const dir = initDir.clone().normalize();
    const kinkStrength = level === 0 ? 0.42 : level === 1 ? 0.55 : level === 2 ? 0.62 : 0.48;

    for (let s = 1; s <= segSteps; s++) {
      const frac = s / segSteps;
      // 老梅典型折角扭曲 + 向水面横斜的趋势
      const yawJitter = (rand() - 0.5) * kinkStrength * Math.PI * 0.72;
      const pitchJitter = (rand() - 0.45) * kinkStrength * 0.65;
      dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), yawJitter);
      dir.y = THREE.MathUtils.clamp(dir.y + pitchJitter, -0.35, 0.88);
      if (level <= 1) {
        dir.x += leanDir.x * leanStrength * 0.24 * frac;
        dir.z += leanDir.y * leanStrength * 0.24 * frac;
      }
      dir.normalize();
      cur.addScaledVector(dir, stepLen * (0.82 + rand() * 0.36));
      pts.push(cur.clone());

      // 从中后段分出子枝
      const shouldSpawnChild =
        level < 3 &&
        ((level === 0 && s >= 3) ||
          (level === 1 && s >= 2) ||
          (level === 2 && s >= 2 && (!reduced || s % 2 === 0)));

      if (shouldSpawnChild) {
        const childCount =
          level === 0
            ? s === segSteps
              ? 3
              : 1
            : level === 1
              ? rand() > 0.32
                ? 2
                : 1
              : !reduced && rand() > 0.48
                ? 2
                : 1;
        for (let c = 0; c < childCount; c++) {
          const sideSign = (s + c) % 2 === 0 ? 1 : -1;
          const spreadAngle = sideSign * (0.55 + rand() * 0.75);
          const childDir = dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), spreadAngle);
          childDir.y = THREE.MathUtils.clamp(childDir.y + (rand() - 0.35) * 0.55, -0.25, 0.85);
          childDir.normalize();

          const childLen = length * (level === 0 ? 0.68 : level === 1 ? 0.66 : 0.62) * (0.78 + rand() * 0.44);
          const parentRAtS = THREE.MathUtils.lerp(rStart, rStart * 0.42, frac);
          growBranch(cur.clone(), childDir, childLen, parentRAtS * 0.68, level + 1);
        }
      }

      // 末梢细枝与二级/三级枝节点疏密不均附着细碎梅花与花苞（对标 r01 / r06）
      if (level >= 2 && s >= 1) {
        const clusterProb = level === 3 ? (reduced ? 0.6 : 0.92) : reduced ? 0.28 : 0.52;
        if (rand() < clusterProb) {
          const countInCluster = level === 3 ? 3 + Math.floor(rand() * 3) : 2 + Math.floor(rand() * 2);
          for (let f = 0; f < countInCluster; f++) {
            const along = (rand() - 0.5) * stepLen * 0.75;
            const radial = new THREE.Vector3(rand() - 0.5, rand() - 0.3, rand() - 0.5).normalize();
            const rOffset = Math.max(0.006, rStart * (1 - frac * 0.6)) + 0.003;
            const pos = cur.clone().addScaledVector(dir, along).addScaledVector(radial, rOffset);
            spots.push({
              pos,
              dir: radial,
              isBud: rand() < 0.44,
              scale: (0.72 + rand() * 0.48) * flowerScale,
            });
          }
        }
      }
    }

    const rEnd = level === 3 ? 0.0038 : rStart * (level === 0 ? 0.46 : 0.42);
    const tubSegs = level === 0 ? 22 : level === 1 ? 14 : level === 2 ? 9 : 6;
    const radSegs = level === 0 ? 9 : level === 1 ? 7 : level === 2 ? 5 : 4;
    appendOrganicBranch(tb, pts, rStart, rEnd, tubSegs, radSegs, rand, level >= 2);
  };

  if (fgBough) {
    // 前景斜探枝（S1/S4 镜头边缘框景专用）
    growBranch(
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(leanDir.x * 0.92, -0.18, leanDir.y * 0.92),
      1.65,
      0.038,
      1,
    );
  } else {
    // 完整临水老梅主干
    growBranch(
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(leanDir.x * leanStrength * 0.5, 0.86, leanDir.y * leanStrength * 0.5),
      1.35 + rand() * 0.25,
      0.115,
      0,
    );
  }

  // 构建合并枝干网格（1 Draw Call）
  const barkGeo = new THREE.BufferGeometry();
  barkGeo.setAttribute('position', new THREE.Float32BufferAttribute(tb.positions, 3));
  barkGeo.setAttribute('normal', new THREE.Float32BufferAttribute(tb.normals, 3));
  barkGeo.setAttribute('uv', new THREE.Float32BufferAttribute(tb.uvs, 2));
  barkGeo.setIndex(tb.indices);
  barkGeo.computeBoundingSphere();

  const barkTex = createBarkTextures(seed);
  const barkMat = new THREE.MeshStandardMaterial({
    map: barkTex.map,
    bumpMap: barkTex.bumpMap,
    bumpScale: 0.035,
    roughnessMap: barkTex.roughnessMap,
    roughness: 0.72, // 细雨微湿暗墨树皮
    metalness: 0.04,
  });

  const barkMesh = new THREE.Mesh(barkGeo, barkMat);
  barkMesh.castShadow = true;
  barkMesh.receiveShadow = true;
  group.add(barkMesh);

  // 构建盛开梅花与花苞 InstancedMesh（2 Draw Calls）
  const flowerSpots = spots.filter((s) => !s.isBud);
  const budSpots = spots.filter((s) => s.isBud);

  const flowerGeo = createPlumFlowerGeometry();
  const flowerMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.36, // 雨水湿润花瓣微光泽
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  const budGeo = createPlumBudGeometry();
  const budMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#9E3E4B'),
    roughness: 0.32,
    metalness: 0.02,
  });

  const dummy = new THREE.Object3D();
  const up = new THREE.Vector3(0, 1, 0);
  const quat = new THREE.Quaternion();
  const flowerColor = new THREE.Color();

  const flowerMesh = new THREE.InstancedMesh(flowerGeo, flowerMat, Math.max(1, flowerSpots.length));
  flowerMesh.count = flowerSpots.length;
  for (let i = 0; i < flowerSpots.length; i++) {
    const s = flowerSpots[i];
    dummy.position.copy(s.pos);
    quat.setFromUnitVectors(up, s.dir);
    dummy.quaternion.copy(quat);
    dummy.rotateY(rand() * Math.PI * 2);
    dummy.scale.setScalar(s.scale);
    dummy.updateMatrix();
    flowerMesh.setMatrixAt(i, dummy.matrix);
    // 微妙明暗冷暖变化（保持在 #8E3D48 ~ #C9656C 锁定色域内）
    const shade = 0.84 + rand() * 0.24;
    flowerColor.setRGB(shade, shade * (0.94 + rand() * 0.06), shade * (0.95 + rand() * 0.05));
    flowerMesh.setColorAt(i, flowerColor);
  }
  flowerMesh.instanceMatrix.needsUpdate = true;
  if (flowerMesh.instanceColor) flowerMesh.instanceColor.needsUpdate = true;
  group.add(flowerMesh);

  const budMesh = new THREE.InstancedMesh(budGeo, budMat, Math.max(1, budSpots.length));
  budMesh.count = budSpots.length;
  for (let i = 0; i < budSpots.length; i++) {
    const s = budSpots[i];
    dummy.position.copy(s.pos);
    quat.setFromUnitVectors(up, s.dir);
    dummy.quaternion.copy(quat);
    dummy.scale.setScalar(s.scale * 0.9);
    dummy.updateMatrix();
    budMesh.setMatrixAt(i, dummy.matrix);
  }
  budMesh.instanceMatrix.needsUpdate = true;
  group.add(budMesh);

  const blossomAnchors = spots.map((s) => s.pos.clone().multiplyScalar(scale));
  const barkTris = tb.indices.length / 3;
  const flowerTris = (flowerGeo.index!.count / 3) * flowerSpots.length;
  const budTris = (budGeo.index!.count / 3) * budSpots.length;

  return {
    group,
    blossomAnchors,
    stats: {
      branchCount,
      flowerCount: flowerSpots.length,
      budCount: budSpots.length,
      triangles: Math.round(barkTris + flowerTris + budTris),
      drawCalls: 3,
    },
    dispose() {
      barkGeo.dispose();
      barkTex.map.dispose();
      barkTex.bumpMap.dispose();
      barkTex.roughnessMap.dispose();
      barkMat.dispose();
      flowerGeo.dispose();
      flowerMat.dispose();
      budGeo.dispose();
      budMat.dispose();
    },
  };
}
