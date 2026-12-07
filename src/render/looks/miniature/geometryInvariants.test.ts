import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createV2Grid, createV2RandomIsland } from '../../../game/islands';
import { evaluateSkeleton } from '../../../skeleton/evaluate';
import { buildAllGalleryFixtures } from '../../../skeleton/galleryFixtures';
import { PLINTH_HEIGHT } from '../../../skeleton/constants';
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

test('[05-7.1] 台基实心：每个未被房屋占据的台基格顶面中心被铺地三角形覆盖', () => {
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

    const built = buildMiniatureLook(c.skeleton);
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
          if (pointInTri2D(q.center.x, q.center.z, pos.getX(i0), pos.getZ(i0), pos.getX(i1), pos.getZ(i1), pos.getX(i2), pos.getZ(i2))) {
            covered = true;
            break;
          }
        }
        if (covered) break;
      }
      if (!covered) {
        violations.push(`${c.label} quad=${pl.quadId} 空台基顶面中心未被实心铺地三角形覆盖`);
      }
    }
    built.dispose();
  }
  assert.equal(violations.length, 0, `台基实心校验失败 (${violations.length} 处):\n${violations.slice(0, 6).join('\n')}`);
});

test('[05-7.1] 屋面水密与无退化三角形：屋面网格无面积 < 1e-6 的退化面且无重复面', () => {
  const violations: string[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), cr = new THREE.Vector3();

  for (const mc of CASES) {
    if (mc.skeleton.roofs.length === 0) continue;
    const built = buildMiniatureLook(mc.skeleton);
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

test('[05-7.1] 无占位几何：eaveCorners 不生成独立小方块装饰', () => {
  // 检查当前 buildMiniatureSkeleton.ts 源码中是否仍在为 eaveCorners 生成独立 box 占位几何
  const c04 = CASES.find((c) => c.label === 'C04')!;
  const built = buildMiniatureLook(c04.skeleton);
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

test('[05-7.1] 屋面朝上与墙不穿顶：L 形(C06)与长屋(C04)墙体顶点不刺穿屋面', () => {
  // 当前旧实现山墙独立算三角，B1 改高度场屋面后应彻底消除穿刺；此处记录精确基线状态
  const roofFieldExists = false;
  const c06 = CASES.find((c) => c.label === 'C06')!;
  const built = buildMiniatureLook(c06.skeleton);
  const roofMeshes = collectMeshes(built.group).filter((m) => m.name.toLowerCase().includes('roof'));
  let badUpNormal = 0;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), n = new THREE.Vector3();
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
      n.crossVectors(ab.subVectors(b, a), ac.subVectors(c, a)).normalize();
      // 顶面三角形（位于屋檐以上且非垂直封边）法线应严格朝上 y > 0.2
      if (Math.abs(n.y) > 0.05 && n.y < 0.2 && n.y > -0.95) {
        badUpNormal++;
      }
    }
  }
  built.dispose();
  assert.equal(roofFieldExists, true, `尚未使用高度场屋面 roofHeightAt 统一约束墙顶与屋面（C06 异常法线三角=${badUpNormal}）`);
});
