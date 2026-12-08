import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createV2Grid, createV2RandomIsland } from '../../../game/islands';
import { evaluateSkeleton } from '../../../skeleton/evaluate';
import { buildAllGalleryFixtures } from '../../../skeleton/galleryFixtures';
import { PLINTH_HEIGHT, levelTopY } from '../../../skeleton/constants';
import { ROOF_MAX_HEIGHT, distPointToSegment2D, roofHeightAt, roofWorldYAt } from '../../../skeleton/roofField';
import { buildMiniatureLook } from './buildMiniatureSkeleton';

const FIXTURES = buildAllGalleryFixtures();
const V2_GRID = createV2Grid(202605);
const RANDOM_SEEDS = [101, 202, 303, 404, 505, 606, 707, 808, 909, 1010];

interface MeshCase {
  label: string;
  skeleton: ReturnType<typeof evaluateSkeleton>;
  grid: typeof V2_GRID;
}

const CASES: MeshCase[] = [
  ...FIXTURES.map((f) => ({
    label: f.id,
    skeleton: evaluateSkeleton(f.grid, f.voxels, f.seed, 1),
    grid: f.grid,
  })),
  ...RANDOM_SEEDS.map((seed, i) => ({
    label: `Rand#${i + 1}`,
    skeleton: evaluateSkeleton(V2_GRID, createV2RandomIsland(V2_GRID, seed), seed, 1),
    grid: V2_GRID,
  })),
];

function pointInTri2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  cx: number,
  cz: number,
): boolean {
  const v0x = cx - ax, v0z = cz - az;
  const v1x = bx - ax, v1z = bz - az;
  const v2x = px - ax, v2z = pz - az;
  const dot00 = v0x * v0x + v0z * v0z;
  const dot01 = v0x * v1x + v0z * v1z;
  const dot02 = v0x * v2x + v0z * v2z;
  const dot11 = v1x * v1x + v1z * v1z;
  const dot12 = v1x * v2x + v1z * v2z;
  const denom = dot00 * dot11 - dot01 * dot01;
  if (Math.abs(denom) < 1e-10) return false;
  const inv = 1 / denom;
  const u = (dot11 * dot02 - dot01 * dot12) * inv;
  const v = (dot00 * dot12 - dot01 * dot02) * inv;
  return u >= -1e-4 && v >= -1e-4 && u + v <= 1 + 1e-4;
}

function collectMeshes(group: THREE.Group): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) out.push(obj);
  });
  return out;
}

test('[05-7.1] 台基实心：每个未被房屋占据的台基格顶面中心被法线朝 +Y（绕序正向）的铺地三角形覆盖', () => {
  const violations: string[] = [];
  for (const c of CASES) {
    const occupiedQuads = new Set<number>();
    for (const m of c.skeleton.masses) {
      for (const cell of m.cells) {
        if (cell.y === 1) occupiedQuads.add(cell.quadId);
      }
    }
    const openPlinths = c.skeleton.plinths.filter((p) => !occupiedQuads.has(p.quadId));
    if (openPlinths.length === 0) continue;

    const built = buildMiniatureLook(c.skeleton, c.grid);
    const meshes = collectMeshes(built.group);
    const plinthMesh = meshes.find((m) => m.name.toLowerCase().includes('plinth') || m.name.toLowerCase().includes('stone'));
    const candidateMeshes = plinthMesh ? [plinthMesh] : meshes;

    for (const pl of openPlinths) {
      const q = c.grid.quads[pl.quadId];
      let covered = false;
      for (const mesh of candidateMeshes) {
        const pos = mesh.geometry.getAttribute('position');
        const idx = mesh.geometry.getIndex();
        if (!pos) continue;
        const triCount = idx ? idx.count / 3 : pos.count / 3;
        for (let t = 0; t < triCount; t++) {
          const i0 = idx ? idx.getX(t * 3) : t * 3;
          const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
          const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
          const y0 = pos.getY(i0), y1 = pos.getY(i1), y2 = pos.getY(i2);
          // 顶面三角形应位于台基顶面高度附近（PLINTH_HEIGHT ≈ 0.36）
          if (Math.abs(y0 - PLINTH_HEIGHT) > 0.08 || Math.abs(y1 - PLINTH_HEIGHT) > 0.08 || Math.abs(y2 - PLINTH_HEIGHT) > 0.08) {
            continue;
          }
          // 严格检查三角形几何绕序法线朝 +Y（防止 FrontSide 背面剔除造成空心槽红线 Z4）
          const x0 = pos.getX(i0), z0 = pos.getZ(i0);
          const x1 = pos.getX(i1), z1 = pos.getZ(i1);
          const x2 = pos.getX(i2), z2 = pos.getZ(i2);
          const abx = x1 - x0, abz = z1 - z0;
          const acx = x2 - x0, acz = z2 - z0;
          const ny = abz * acx - abx * acz;
          if (ny <= 1e-6) continue;
          if (pointInTri2D(q.center.x, q.center.z, x0, z0, x1, z1, x2, z2)) {
            covered = true;
            break;
          }
        }
        if (covered) break;
      }
      if (!covered) {
        violations.push(`${c.label} quad=${pl.quadId} 空台基顶面中心未被法线朝 +Y 的实心铺地三角形覆盖`);
      }
    }
    built.dispose();
  }
  assert.equal(violations.length, 0, `台基实心校验失败 (${violations.length} 处):\n${violations.slice(0, 6).join('\n')}`);
});

test('[05-7.2] 临水台基拱洞：拱洞中心没有外墙三角形覆盖', () => {
  let candidate:
    | {
        meshCase: MeshCase;
        edge: (typeof CASES)[number]['skeleton']['plinths'][number]['waterEdges'][number];
      }
    | undefined;

  for (const meshCase of CASES) {
    for (const plinth of meshCase.skeleton.plinths) {
      for (const edge of plinth.waterEdges) {
        const len = Math.hypot(edge.b.x - edge.a.x, edge.b.z - edge.a.z);
        if (!edge.hasDock && len >= 0.7 && (plinth.quadId + edge.edgeIdx) % 3 === 0) {
          candidate = { meshCase, edge };
          break;
        }
      }
      if (candidate) break;
    }
    if (candidate) break;
  }
  assert.ok(candidate, '测试场景中没有可验证的临水拱洞');

  const { meshCase, edge } = candidate;
  const built = buildMiniatureLook(meshCase.skeleton, meshCase.grid);
  const plinthMesh = collectMeshes(built.group).find((mesh) => mesh.name === 'miniature-plinth');
  assert.ok(plinthMesh, '未找到台基几何');

  const dx = edge.b.x - edge.a.x;
  const dz = edge.b.z - edge.a.z;
  const len = Math.hypot(dx, dz);
  const radius = Math.min(len * 0.23, 0.22);
  const centerX = len * 0.5;
  const centerY = -0.01;
  const position = plinthMesh.geometry.getAttribute('position');
  const index = plinthMesh.geometry.getIndex();
  const triangleCount = index ? index.count / 3 : position.count / 3;
  let covered = false;

  for (let triangle = 0; triangle < triangleCount; triangle++) {
    const vertexIndices = [0, 1, 2].map((offset) =>
      index ? index.getX(triangle * 3 + offset) : triangle * 3 + offset,
    );
    const points = vertexIndices.map((vertex) => {
      const x = position.getX(vertex) - edge.a.x;
      const z = position.getZ(vertex) - edge.a.z;
      return {
        along: (x * dx + z * dz) / len,
        planeDistance: Math.abs(x * edge.outward.x + z * edge.outward.z),
        y: position.getY(vertex),
      };
    });
    if (points.some((point) => point.planeDistance > 0.003)) continue;
    if (
      pointInTri2D(
        centerX,
        centerY,
        points[0].along,
        points[0].y,
        points[1].along,
        points[1].y,
        points[2].along,
        points[2].y,
      )
    ) {
      covered = true;
      break;
    }
  }

  built.dispose();
  assert.ok(centerY < -0.03 + radius, '测试点必须位于拱洞内');
  assert.equal(covered, false, '拱洞中心仍被台基外墙三角形覆盖');
});

test('[05-7.1] 屋面水密与无退化三角形：屋面网格无面积 < 1e-6 的退化面且无重复面', () => {
  const violations: string[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), cr = new THREE.Vector3();

  for (const mc of CASES) {
    if (mc.skeleton.roofs.length === 0) continue;
    const built = buildMiniatureLook(mc.skeleton, mc.grid);
    const roofMeshes = collectMeshes(built.group).filter((m) => m.name.toLowerCase().includes('roof'));
    assert.ok(roofMeshes.length > 0, `${mc.label} 未找到屋面 Mesh`);

    for (const mesh of roofMeshes) {
      const pos = mesh.geometry.getAttribute('position');
      const idx = mesh.geometry.getIndex();
      if (!pos) continue;
      const triCount = idx ? idx.count / 3 : pos.count / 3;
      const seenFaces = new Set<string>();
      for (let t = 0; t < triCount; t++) {
        const i0 = idx ? idx.getX(t * 3) : t * 3;
        const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        a.fromBufferAttribute(pos, i0);
        b.fromBufferAttribute(pos, i1);
        c.fromBufferAttribute(pos, i2);
        ab.subVectors(b, a);
        ac.subVectors(c, a);
        const area = cr.crossVectors(ab, ac).length() * 0.5;
        if (area < 1e-6) {
          violations.push(`${mc.label} 屋面存在面积 < 1e-6 的退化三角形 (area=${area})`);
          break;
        }
        const key = [a, b, c]
          .map((v) => `${Math.round(v.x * 1000)},${Math.round(v.y * 1000)},${Math.round(v.z * 1000)}`)
          .sort()
          .join('|');
        if (seenFaces.has(key)) {
          violations.push(`${mc.label} 屋面存在重复三角形`);
          break;
        }
        seenFaces.add(key);
      }
    }
    built.dispose();
  }
  assert.equal(violations.length, 0, `屋面水密校验失败 (${violations.length} 处):\n${violations.slice(0, 6).join('\n')}`);
});

test('J16 层间楼梯合并进木作批次且不增加 Mesh 数量', () => {
  const fixture = FIXTURES.find((item) => item.id === 'J16');
  assert.ok(fixture, 'J16 楼梯构型必须存在');
  const skeleton = evaluateSkeleton(fixture.grid, fixture.voxels, fixture.seed, 1);
  const withoutStairs = {
    ...skeleton,
    features: skeleton.features.filter((feature) => feature.kind !== 'staircase'),
  };
  const builtWithStairs = buildMiniatureLook(skeleton, fixture.grid);
  const builtWithoutStairs = buildMiniatureLook(withoutStairs, fixture.grid);
  const meshesWithStairs = collectMeshes(builtWithStairs.group);
  const meshesWithoutStairs = collectMeshes(builtWithoutStairs.group);
  const woodWithStairs = meshesWithStairs.find((mesh) => mesh.name === 'miniature-wood');
  const woodWithoutStairs = meshesWithoutStairs.find((mesh) => mesh.name === 'miniature-wood');

  assert.ok(woodWithStairs, '楼梯应渲染在现有木作批次');
  assert.ok(woodWithoutStairs, '对照场景应包含木作批次');
  assert.ok(
    woodWithStairs.geometry.getAttribute('position').count >
      woodWithoutStairs.geometry.getAttribute('position').count,
    '楼梯应为木作批次增加几何顶点',
  );
  assert.equal(meshesWithStairs.length, meshesWithoutStairs.length);

  builtWithStairs.dispose();
  builtWithoutStairs.dispose();
});

test('[05-7.1] 无占位几何：eaveCorners 不生成独立小方块装饰', () => {
  // 检查当前 buildMiniatureSkeleton.ts 源码中是否仍在为 eaveCorners 生成独立 box 占位几何
  const c04 = CASES.find((c) => c.label === 'C04')!;
  const built = buildMiniatureLook(c04.skeleton, c04.grid);
  const roofMeshes = collectMeshes(built.group).filter((m) => m.name.toLowerCase().includes('roof'));
  let hasTinyBoxAtCorner = false;
  for (const corner of c04.skeleton.roofs[0]?.eaveCorners ?? []) {
    for (const mesh of roofMeshes) {
      const pos = mesh.geometry.getAttribute('position');
      if (!pos) continue;
      let nearVerts = 0;
      for (let i = 0; i < pos.count; i++) {
        const dx = pos.getX(i) - corner.x;
        const dz = pos.getZ(i) - corner.z;
        if (Math.hypot(dx, dz) < 0.16) nearVerts++;
      }
      // 独立 6 面小方块在单个角点附近会集中贡献 >= 24 个局部顶点
      if (nearVerts >= 24) hasTinyBoxAtCorner = true;
    }
  }
  built.dispose();
  assert.equal(hasTinyBoxAtCorner, false, 'C04 檐角仍存在独立小方块占位几何（诊断项 S3）');
});

test('[05-7.1] 屋面朝上与墙不穿顶：全 42 组屋面上表面法线 n.y > 0.2 且山墙/马头墙顶点不刺穿高度场屋面', () => {
  const violations: string[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), n = new THREE.Vector3();

  for (const mc of CASES) {
    if (mc.skeleton.roofs.length === 0) continue;
    const built = buildMiniatureLook(mc.skeleton, mc.grid);
    const meshes = collectMeshes(built.group);
    const roofMeshes = meshes.filter((m) => m.name.toLowerCase().includes('roof'));
    const wallMeshes = meshes.filter((m) => m.name.toLowerCase().includes('wall'));

    // 1) 屋面上表面法线 n.y > 0.2（排除垂直封边 |n.y| <= 0.05 与檐底封口 n.y < -0.2）
    for (const mesh of roofMeshes) {
      const pos = mesh.geometry.getAttribute('position');
      const idx = mesh.geometry.getIndex();
      if (!pos) continue;
      const triCount = idx ? idx.count / 3 : pos.count / 3;
      for (let t = 0; t < triCount; t++) {
        const i0 = idx ? idx.getX(t * 3) : t * 3;
        const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
        a.fromBufferAttribute(pos, i0);
        b.fromBufferAttribute(pos, i1);
        c.fromBufferAttribute(pos, i2);
        n.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a));
        const len = n.length();
        if (len < 1e-8) continue;
        n.divideScalar(len);
        if (n.y > 0.05 && n.y <= 0.2) {
          violations.push(`${mc.label} 屋面上表面法线偏斜 n.y=${n.y.toFixed(3)} <= 0.2`);
          break;
        }
      }
    }

    // 2) 墙不穿顶：收集每层屋面的山墙与马头墙线段，校验墙体 Mesh 顶点高度不超限
    const matouWallsByLevel = new Map<number, typeof mc.skeleton.walls>();
    for (const w of mc.skeleton.walls) {
      if (!(w.kind === 'party' && w.horseHeadTop)) continue;
      const list = matouWallsByLevel.get(w.level);
      if (list) list.push(w);
      else matouWallsByLevel.set(w.level, [w]);
    }

    for (const roof of mc.skeleton.roofs) {
      const baseY = roof.baseY ?? levelTopY(roof.level);
      const cellQuads = roof.cellQuads ?? [];
      const levelMatou = matouWallsByLevel.get(roof.level) ?? [];
      // 计算该屋面片在 XZ 的包围盒以快速过滤
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      for (const cq of cellQuads) {
        for (const p of cq.corners) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.z < minZ) minZ = p.z;
          if (p.z > maxZ) maxZ = p.z;
        }
      }
      // 若存在更高楼层的体块，跳过靠近更高楼层外墙处的顶点（属于上层楼墙，非本层屋面下的山墙）
      const upperWallQuads = new Set<number>();
      for (const m of mc.skeleton.masses) {
        for (const cell of m.cells) {
          if (cell.y > roof.level) upperWallQuads.add(cell.quadId);
        }
      }

      for (const mesh of wallMeshes) {
        const pos = mesh.geometry.getAttribute('position');
        if (!pos) continue;
        for (let i = 0; i < pos.count; i++) {
          const vx = pos.getX(i);
          const vy = pos.getY(i);
          const vz = pos.getZ(i);
          if (vy <= baseY + 0.02 || vy > baseY + ROOF_MAX_HEIGHT + 0.25) continue;
          if (vx < minX - 0.05 || vx > maxX + 0.05 || vz < minZ - 0.05 || vz > maxZ + 0.05) continue;

          // 判断点是否落在本屋面片的某个格内（或边界上）
          let insideRoof = false;
          let nearUpper = false;
          for (const cq of cellQuads) {
            const [c0, c1, c2, c3] = cq.corners;
            if (
              pointInTri2D(vx, vz, c0.x, c0.z, c1.x, c1.z, c2.x, c2.z) ||
              pointInTri2D(vx, vz, c0.x, c0.z, c2.x, c2.z, c3.x, c3.z)
            ) {
              insideRoof = true;
              break;
            }
          }
          if (!insideRoof) continue;

          // 若该顶点在更高一层体块的边界上（例如阶梯屋面相邻的高层墙），跳过
          for (const qid of upperWallQuads) {
            const uq = mc.grid.quads[qid];
            for (let ei = 0; ei < 4; ei++) {
              const p0 = uq.verts[ei];
              const p1 = uq.verts[(ei + 1) % 4];
              if (distPointToSegment2D(vx, vz, p0.x, p0.z, p1.x, p1.z) < 0.12) {
                nearUpper = true;
                break;
              }
            }
            if (nearUpper) break;
          }
          if (nearUpper) continue;

          const roofY = roofWorldYAt(roof, vx, vz);
          let isMatou = false;
          let matouMaxRoofY = roofY;
          for (const mw of levelMatou) {
            if (distPointToSegment2D(vx, vz, mw.a.x, mw.a.z, mw.b.x, mw.b.z) < 0.12) {
              isMatou = true;
              // 马头墙位于两片异色屋面之间，其顶高按两侧相邻同层屋面的最高值 + 0.18 生成
              const mwMidX = (mw.a.x + mw.b.x) * 0.5;
              const mwMidZ = (mw.a.z + mw.b.z) * 0.5;
              for (const other of mc.skeleton.roofs) {
                if (other.level !== roof.level || !other.edges) continue;
                let touches = false;
                for (const e of other.edges) {
                  if (distPointToSegment2D(mwMidX, mwMidZ, e.a.x, e.a.z, e.b.x, e.b.z) < 0.08) {
                    touches = true;
                    break;
                  }
                }
                if (touches) {
                  const oy = roofWorldYAt(other, vx, vz);
                  if (oy > matouMaxRoofY) matouMaxRoofY = oy;
                }
              }
              break;
            }
          }
          const limitY = isMatou ? matouMaxRoofY + 0.19 : roofY + 0.002;
          if (vy > limitY) {
            violations.push(
              `${mc.label} roof#${roof.id} 墙顶点 (${vx.toFixed(2)},${vy.toFixed(3)},${vz.toFixed(2)}) 刺穿屋面 (roofY=${roofY.toFixed(3)}, limit=${limitY.toFixed(3)})`,
            );
            break;
          }
        }
      }
    }

    built.dispose();
  }
  assert.equal(violations.length, 0, `屋面朝上与墙不穿顶校验失败 (${violations.length} 处):\n${violations.slice(0, 6).join('\n')}`);
});

test('[05-7.1] 屋面连续：相邻格公共边双线性细分采样高度完全一致', () => {
  const violations: string[] = [];
  const N = 6;

  for (const mc of CASES) {
    for (const roof of mc.skeleton.roofs) {
      const cellQuads = roof.cellQuads ?? [];
      if (cellQuads.length < 2) continue;

      // 用无向边键记录已见过的边及其 7 个采样高度
      const edgeSamples = new Map<string, number[]>();
      for (const cq of cellQuads) {
        const cs = cq.corners;
        for (let ei = 0; ei < 4; ei++) {
          const a = cs[ei];
          const b = cs[(ei + 1) % 4];
          const ka = `${Math.round(a.x * 10000)},${Math.round(a.z * 10000)}`;
          const kb = `${Math.round(b.x * 10000)},${Math.round(b.z * 10000)}`;
          const reversed = ka > kb;
          const p0 = reversed ? b : a;
          const p1 = reversed ? a : b;
          const key = reversed ? `${kb}|${ka}` : `${ka}|${kb}`;

          const hs: number[] = [];
          for (let s = 0; s <= N; s++) {
            const t = s / N;
            const x = p0.x + (p1.x - p0.x) * t;
            const z = p0.z + (p1.z - p0.z) * t;
            hs.push(roofHeightAt(roof, x, z));
          }

          const prev = edgeSamples.get(key);
          if (prev) {
            for (let s = 0; s <= N; s++) {
              if (Math.abs(prev[s] - hs[s]) > 1e-6) {
                violations.push(`${mc.label} roof#${roof.id} 公共边采样高度不一致 diff=${Math.abs(prev[s] - hs[s])}`);
                break;
              }
            }
          } else {
            edgeSamples.set(key, hs);
          }
        }
      }
    }
  }
  assert.equal(violations.length, 0, `屋面连续校验失败 (${violations.length} 处):\n${violations.slice(0, 6).join('\n')}`);
});
