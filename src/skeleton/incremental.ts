import { coordKey, type VoxelGrid } from '../game/gridLogic';
import { quadEdgeOutwardNormal } from '../game/quadGrid';
import type { IrregularQuadGrid, PaletteId, VoxelData } from '../game/types';
import { PLINTH_HEIGHT, RIDGE_HEIGHT, levelBottomY, levelTopY } from './constants';
import { hashU32 } from './hash';
import { buildVertexQuadRings, evaluateCorners } from './rules/corners';
import { isTowerMass } from './rules/features';
import { evaluateOpenings } from './rules/openings';
import { evaluateRoofs } from './rules/roofs';
import { evaluateSupports } from './rules/supports';
import { evaluateWalls } from './rules/walls';
import type {
  Anchor,
  Feature,
  Mass,
  Plinth,
  RoofPatch,
  Skeleton,
  Support,
  Vec3,
  WallSegment,
} from './types';

export type EditOp =
  | { type: 'add'; quadId: number; y: number; palette: PaletteId; placedAt?: number }
  | { type: 'remove'; quadId: number; y: number };

interface QuadLocalCache {
  plinth: Plinth | null;
  dockFeatures: Feature[];
  dockAnchors: Anchor[];
  pondFeature: Feature | null;
  yardFeature: Feature | null;
  yardTreeAnchor: Anchor | null;
  plinthTreeAnchor: Anchor | null;
  boatSpotAnchor: Anchor | null;
}

interface MassCache {
  /** 内部唯一临时编号，用于与相邻未变动体块区分归属 */
  tempId: number;
  /** 分量内按 (quadId, y) 最小的起点，决定与全量求值一致的体块顺序 */
  minQuadId: number;
  minYAtMinQuad: number;
  mass: Mass;
  walls: WallSegment[];
  roofs: RoofPatch[];
  supports: Support[];
  roofFeatures: Feature[];
  balconyFeatures: Feature[];
  towerFeatures: Feature[];
  roofAnchors: Anchor[];
  chimneyAnchors: Anchor[];
}

function compareMassCache(a: MassCache, b: MassCache): number {
  return a.minQuadId !== b.minQuadId
    ? a.minQuadId - b.minQuadId
    : a.minYAtMinQuad - b.minYAtMinQuad;
}

/**
 * 骨架增量求值会话：
 * - 按格子缓存局域状态（台基、河埠头、池、天井院、种树点、泊船点）；
 * - 按体块缓存建筑状态（体块几何、墙段、屋面、支撑、亭/阁/美人靠、檐角/雨链/烟囱挂点）；
 * - 单次编辑仅重算受影响格子（最多 5 格）及其接触的体块，再做轻量 ID 归一化组装，
 *   保证输出与全量 evaluateSkeleton 严格深度相等。
 */
export class SkeletonSession {
  readonly grid: IrregularQuadGrid;
  readonly seed: number;

  private revision: number;
  private quadCaches: QuadLocalCache[];
  private massCaches: MassCache[] = [];
  /** `"quadId,y" -> MassCache.tempId` */
  private cellTempMassMap = new Map<string, number>();
  /** `quadId -> 当前该格存在的 y >= 1 房屋体素数量` */
  private buildingCountByQuad: Int32Array;
  private vertexRings: Map<number, number[]>;
  private nextTempMassId = 1;
  private currentSkeleton: Skeleton;

  constructor(grid: IrregularQuadGrid, initialVoxels: VoxelGrid, seed: number, revision = 0) {
    this.grid = grid;
    this.seed = seed;
    this.revision = revision;
    this.buildingCountByQuad = new Int32Array(grid.quads.length);
    this.vertexRings = buildVertexQuadRings(grid);
    this.quadCaches = new Array<QuadLocalCache>(grid.quads.length);
    this.rebuildAll(initialVoxels);
    this.currentSkeleton = this.assemble(initialVoxels);
  }

  getSkeleton(): Skeleton {
    return this.currentSkeleton;
  }

  /**
   * 应用单次编辑后的 voxels 状态进行增量求值（调用方已将 edit 写入/移出 voxels）。
   */
  applyEdit(voxels: VoxelGrid, edit: EditOp): Skeleton {
    this.revision += 1;
    const dirtyQuads = this.collectDirtyQuads(edit.quadId);

    // 1. 仅重算受影响格子的房屋层数计数
    for (const qid of dirtyQuads) {
      this.recountBuildingsAtQuad(voxels, qid);
    }

    // 2. 重算受影响 2 环格子的局域台基（R2 河埠头需查前方 2 格）、池、天井院与环境挂点
    const localDirtyQuads = this.collectLocalDirtyQuads2Ring(edit.quadId);
    for (const qid of localDirtyQuads) {
      this.quadCaches[qid] = this.computeQuadLocal(voxels, qid);
    }

    // 3. 找出所有与 dirtyQuads 相交的旧体块，未相交的体块完整保留缓存
    const dirtyTempIds = new Set<number>();
    const dirtyQuadSet = new Set<number>(dirtyQuads);
    for (const mc of this.massCaches) {
      for (const cell of mc.mass.cells) {
        if (dirtyQuadSet.has(cell.quadId)) {
          dirtyTempIds.add(mc.tempId);
          break;
        }
      }
    }

    const cleanMasses: MassCache[] = [];
    const candidateVoxels = new Map<string, VoxelData>();

    for (const mc of this.massCaches) {
      if (!dirtyTempIds.has(mc.tempId)) {
        cleanMasses.push(mc);
      } else {
        for (const cell of mc.mass.cells) {
          const key = coordKey(cell.quadId, cell.y);
          this.cellTempMassMap.delete(key);
          const v = voxels.get(key);
          if (v && v.y >= 1) {
            candidateVoxels.set(key, v);
          }
        }
      }
    }

    // 补充 dirtyQuads 内新增或当前存在但尚未归属 cleanMass 的房屋体素
    for (const v of voxels.values()) {
      if (v.y >= 1 && dirtyQuadSet.has(v.quadId)) {
        const key = coordKey(v.quadId, v.y);
        if (!this.cellTempMassMap.has(key)) {
          candidateVoxels.set(key, v);
        }
      }
    }

    // 4. 仅对受影响的体素集合执行局部体块合并与规则求值
    const rebuiltMasses = this.buildMassCachesForSubset(voxels, Array.from(candidateVoxels.values()));

    this.massCaches = [...cleanMasses, ...rebuiltMasses].sort(compareMassCache);
    this.currentSkeleton = this.assemble(voxels);
    return this.currentSkeleton;
  }

  /**
   * 批量编辑后同步（若编辑步数较多直接全量重建，否则逐个增量合并）。
   */
  applyEdits(voxels: VoxelGrid, edits: readonly EditOp[]): Skeleton {
    if (edits.length === 0) return this.currentSkeleton;
    if (edits.length > 16) {
      this.revision += edits.length;
      this.rebuildAll(voxels);
      this.currentSkeleton = this.assemble(voxels);
      return this.currentSkeleton;
    }
    for (const edit of edits) {
      this.applyEdit(voxels, edit);
    }
    return this.currentSkeleton;
  }

  /**
   * 收集受影响的格子：中心格 + 共享顶点的全部邻格（含对角格，覆盖 J3 V5 墙角后退联动）。
   */
  private collectDirtyQuads(centerQuadId: number): number[] {
    if (centerQuadId < 0 || centerQuadId >= this.grid.quads.length) return [];
    const visited = new Set<number>([centerQuadId]);
    const quad = this.grid.quads[centerQuadId];
    for (let i = 0; i < 4; i++) {
      const vid = quad.vertIndices[i];
      const ring = this.vertexRings.get(vid);
      if (ring) {
        for (const qid of ring) visited.add(qid);
      }
    }
    return Array.from(visited);
  }

  private collectLocalDirtyQuads2Ring(centerQuadId: number): number[] {
    const visited = new Set<number>();
    if (centerQuadId < 0 || centerQuadId >= this.grid.quads.length) return [];
    visited.add(centerQuadId);
    const ring1: number[] = [];
    const cQuad = this.grid.quads[centerQuadId];
    for (let ei = 0; ei < 4; ei++) {
      const nid = cQuad.edges[ei].neighborId;
      if (nid !== null && !visited.has(nid)) {
        visited.add(nid);
        ring1.push(nid);
      }
    }
    for (const q1 of ring1) {
      const q = this.grid.quads[q1];
      for (let ei = 0; ei < 4; ei++) {
        const n2 = q.edges[ei].neighborId;
        if (n2 !== null) visited.add(n2);
      }
    }
    return Array.from(visited);
  }

  private recountBuildingsAtQuad(voxels: VoxelGrid, quadId: number): void {
    let count = 0;
    // 扫描常见楼层 1..15；体素数量极小时几乎瞬时完成
    for (let y = 1; y <= 15; y++) {
      if (voxels.has(coordKey(quadId, y))) count++;
    }
    this.buildingCountByQuad[quadId] = count;
  }

  private rebuildAll(voxels: VoxelGrid): void {
    this.buildingCountByQuad.fill(0);
    const allBuildings: VoxelData[] = [];
    for (const v of voxels.values()) {
      if (v.y >= 1 && v.quadId >= 0 && v.quadId < this.grid.quads.length) {
        this.buildingCountByQuad[v.quadId]++;
        allBuildings.push(v);
      }
    }

    for (let qid = 0; qid < this.grid.quads.length; qid++) {
      this.quadCaches[qid] = this.computeQuadLocal(voxels, qid);
    }

    this.cellTempMassMap.clear();
    this.massCaches = this.buildMassCachesForSubset(voxels, allBuildings).sort(compareMassCache);
  }

  private computeQuadLocal(voxels: VoxelGrid, quadId: number): QuadLocalCache {
    const quad = this.grid.quads[quadId];
    const hasPlinth = voxels.has(coordKey(quadId, 0));
    const hasHouse = this.buildingCountByQuad[quadId] > 0;

    let plinth: Plinth | null = null;
    const dockFeatures: Feature[] = [];
    const dockAnchors: Anchor[] = [];
    let pondFeature: Feature | null = null;
    let yardFeature: Feature | null = null;
    let yardTreeAnchor: Anchor | null = null;
    let plinthTreeAnchor: Anchor | null = null;
    let boatSpotAnchor: Anchor | null = null;

    if (hasPlinth) {
      const corners: Vec3[] = quad.verts.map((v) => ({
        x: v.x,
        y: PLINTH_HEIGHT,
        z: v.z,
      }));
      const waterEdges: Plinth['waterEdges'] = [];

      for (let edgeIdx = 0; edgeIdx < 4; edgeIdx++) {
        const edge = quad.edges[edgeIdx];
        const neighborHasPlinth =
          edge.neighborId !== null && voxels.has(coordKey(edge.neighborId, 0));
        if (neighborHasPlinth) continue;

        const vA = quad.verts[edgeIdx];
        const vB = quad.verts[(edgeIdx + 1) % 4];
        const n = quadEdgeOutwardNormal(quad, edgeIdx);
        const a: Vec3 = { x: vA.x, y: PLINTH_HEIGHT, z: vA.z };
        const b: Vec3 = { x: vB.x, y: PLINTH_HEIGHT, z: vB.z };
        const outward: Vec3 = { x: n.x, y: 0, z: n.z };
        // R2 合法性门禁：前方一格必须为空水面（无台基也无上层建筑），且外侧再往外一格非建筑
        let dockAllowed = true;
        const n1 = edge.neighborId;
        if (n1 !== null) {
          if (voxels.has(coordKey(n1, 0)) || this.buildingCountByQuad[n1] > 0) {
            dockAllowed = false;
          } else {
            const n1Quad = this.grid.quads[n1];
            const oppEdge = (edge.neighborEdgeIdx + 2) % 4;
            const n2 = n1Quad.edges[oppEdge]?.neighborId;
            if (n2 !== null && n2 !== undefined && this.buildingCountByQuad[n2] > 0) {
              dockAllowed = false;
            }
          }
        }
        const hasDock = dockAllowed && hashU32(quadId, 0, this.seed, 100 + edgeIdx) % 5 === 0;

        waterEdges.push({ edgeIdx, a, b, outward, hasDock });

        if (hasDock) {
          const midPos: Vec3 = {
            x: (vA.x + vB.x) * 0.5,
            y: PLINTH_HEIGHT * 0.5,
            z: (vA.z + vB.z) * 0.5,
          };
          dockFeatures.push({
            id: 0,
            kind: 'dock',
            quadId,
            massId: null,
            pos: midPos,
            dir: outward,
          });
          dockAnchors.push({
            kind: 'dock',
            pos: midPos,
            dir: outward,
            massId: null,
          });
        }
      }

      plinth = {
        quadId,
        corners,
        height: PLINTH_HEIGHT,
        waterEdges,
      };

      // R18 天井院 / 临水空台基 tree_spot
      if (!hasHouse) {
        const allHouses = quad.edges.every(
          (e) => e.neighborId !== null && this.buildingCountByQuad[e.neighborId] > 0,
        );
        if (allHouses) {
          const pos = { x: quad.center.x, y: PLINTH_HEIGHT, z: quad.center.z };
          yardFeature = {
            id: 0,
            kind: 'courtyard_yard',
            quadId,
            massId: null,
            pos,
            dir: { x: 0, y: 1, z: 0 },
          };
          yardTreeAnchor = {
            kind: 'tree_spot',
            pos,
            dir: { x: 0, y: 1, z: 0 },
            massId: null,
          };
        } else if (waterEdges.length > 0) {
          plinthTreeAnchor = {
            kind: 'tree_spot',
            pos: { x: quad.center.x, y: PLINTH_HEIGHT, z: quad.center.z },
            dir: { ...waterEdges[0].outward },
            massId: null,
          };
        }
      }
    } else if (!hasHouse) {
      // R17 封闭水池 / 临水空水面 boat_spot
      const allSurrounded = quad.edges.every(
        (e) =>
          e.neighborId !== null &&
          (voxels.has(coordKey(e.neighborId, 0)) || this.buildingCountByQuad[e.neighborId] > 0),
      );
      if (allSurrounded) {
        pondFeature = {
          id: 0,
          kind: 'pond',
          quadId,
          massId: null,
          pos: { x: quad.center.x, y: 0, z: quad.center.z },
          dir: { x: 0, y: 1, z: 0 },
        };
      } else {
        let bankEdgeIdx = -1;
        for (let ei = 0; ei < 4; ei++) {
          const nid = quad.edges[ei].neighborId;
          if (
            nid !== null &&
            (voxels.has(coordKey(nid, 0)) || this.buildingCountByQuad[nid] > 0)
          ) {
            bankEdgeIdx = ei;
            break;
          }
        }
        if (bankEdgeIdx >= 0) {
          const vA = quad.verts[bankEdgeIdx];
          const vB = quad.verts[(bankEdgeIdx + 1) % 4];
          const dx = vB.x - vA.x;
          const dz = vB.z - vA.z;
          const len = Math.hypot(dx, dz) || 1;
          boatSpotAnchor = {
            kind: 'boat_spot',
            pos: { x: quad.center.x, y: 0, z: quad.center.z },
            dir: { x: dx / len, y: 0, z: dz / len },
            massId: null,
          };
        }
      }
    }

    return {
      plinth,
      dockFeatures,
      dockAnchors,
      pondFeature,
      yardFeature,
      yardTreeAnchor,
      plinthTreeAnchor,
      boatSpotAnchor,
    };
  }

  private buildMassCachesForSubset(voxels: VoxelGrid, subset: VoxelData[]): MassCache[] {
    if (subset.length === 0) return [];

    // 确定性排序：先按 quadId，再按 y
    subset.sort((a, b) => (a.quadId !== b.quadId ? a.quadId - b.quadId : a.y - b.y));

    const subsetKeys = new Set<string>(subset.map((v) => coordKey(v.quadId, v.y)));
    const visited = new Set<string>();
    const newMasses: Array<{ tempId: number; minQuadId: number; minYAtMinQuad: number; mass: Mass }> =
      [];

    for (const start of subset) {
      const startKey = coordKey(start.quadId, start.y);
      if (visited.has(startKey)) continue;

      const tempId = this.nextTempMassId++;
      const palette = start.palette;
      const queue: VoxelData[] = [start];
      visited.add(startKey);

      const cells: Array<{ quadId: number; y: number }> = [];
      let minX = Infinity;
      let minY = Infinity;
      let minZ = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let maxZ = -Infinity;
      let lastEditedAt = start.placedAt;

      let head = 0;
      while (head < queue.length) {
        const cur = queue[head++];
        const curKey = coordKey(cur.quadId, cur.y);
        this.cellTempMassMap.set(curKey, tempId);
        cells.push({ quadId: cur.quadId, y: cur.y });
        if (cur.placedAt > lastEditedAt) lastEditedAt = cur.placedAt;

        const quad = this.grid.quads[cur.quadId];
        const yBot = levelBottomY(cur.y);
        const yTop = levelTopY(cur.y);
        if (yBot < minY) minY = yBot;
        if (yTop > maxY) maxY = yTop;
        for (let i = 0; i < 4; i++) {
          const v = quad.verts[i];
          if (v.x < minX) minX = v.x;
          if (v.x > maxX) maxX = v.x;
          if (v.z < minZ) minZ = v.z;
          if (v.z > maxZ) maxZ = v.z;
        }

        // 同层共边邻格
        for (let ei = 0; ei < 4; ei++) {
          const nid = quad.edges[ei].neighborId;
          if (nid === null) continue;
          const nKey = coordKey(nid, cur.y);
          if (visited.has(nKey) || !subsetKeys.has(nKey)) continue;
          const nVoxel = voxels.get(nKey);
          if (nVoxel && nVoxel.palette === palette) {
            visited.add(nKey);
            queue.push(nVoxel);
          }
        }

        // 上下相叠邻格
        for (const dy of [-1, 1]) {
          const ny = cur.y + dy;
          if (ny < 1) continue;
          const nKey = coordKey(cur.quadId, ny);
          if (visited.has(nKey) || !subsetKeys.has(nKey)) continue;
          const nVoxel = voxels.get(nKey);
          if (nVoxel && nVoxel.palette === palette) {
            visited.add(nKey);
            queue.push(nVoxel);
          }
        }
      }

      cells.sort((a, b) => (a.y !== b.y ? a.y - b.y : a.quadId - b.quadId));

      const mass: Mass = {
        id: tempId,
        palette,
        cells,
        bounds: {
          min: { x: minX, y: minY, z: minZ },
          max: { x: maxX, y: maxY, z: maxZ },
        },
        lastEditedAt,
      };

      newMasses.push({
        tempId,
        minQuadId: start.quadId,
        minYAtMinQuad: start.y,
        mass,
      });
    }

    // 逐体块局部求值（墙、屋面、开洞、支撑、阁、烟囱）
    const caches: MassCache[] = [];
    let dummyFeatureId = 1;
    const nextDummyFeatureId = () => dummyFeatureId++;

    for (const item of newMasses) {
      const singleMassArr = [item.mass];
      const { walls, records, recordByKey } = evaluateWalls(
        this.grid,
        voxels,
        singleMassArr,
        this.cellTempMassMap,
        this.vertexRings,
      );
      const { roofs, roofFeatures, roofAnchors, terraceDoorWallKeys } = evaluateRoofs(
        this.grid,
        voxels,
        singleMassArr,
        recordByKey,
        nextDummyFeatureId,
      );
      const { balconyFeatures } = evaluateOpenings(
        voxels,
        records,
        this.cellTempMassMap,
        this.seed,
        nextDummyFeatureId,
        terraceDoorWallKeys,
      );
      const supports = evaluateSupports(this.grid, voxels, singleMassArr, this.cellTempMassMap);

      const towerFeatures: Feature[] = [];
      if (isTowerMass(item.mass)) {
        const quadId = item.mass.cells[0].quadId;
        const topLevel = item.mass.cells[item.mass.cells.length - 1].y;
        const quad = this.grid.quads[quadId];
        towerFeatures.push({
          id: 0,
          kind: 'tower',
          quadId,
          massId: item.tempId,
          pos: { x: quad.center.x, y: levelTopY(topLevel), z: quad.center.z },
          dir: { x: 0, y: 1, z: 0 },
        });
      }

      // R19 烟囱（纯局域哈希，不依赖全局 massId）
      const chimneyAnchors: Anchor[] = [];
      const roofCells: Array<{ quadId: number; level: number }> = [];
      for (const roof of roofs) {
        if (roof.kind === 'spire') continue;
        for (const qid of roof.cellIds) {
          roofCells.push({ quadId: qid, level: roof.level });
        }
      }
      if (roofCells.length >= 6) {
        const chimneyCount = Math.floor(roofCells.length / 6);
        roofCells.sort((a, b) => {
          const ha = hashU32(a.quadId, a.level, this.seed, 500);
          const hb = hashU32(b.quadId, b.level, this.seed, 500);
          if (ha !== hb) return ha - hb;
          return a.quadId !== b.quadId ? a.quadId - b.quadId : a.level - b.level;
        });
        for (let i = 0; i < chimneyCount; i++) {
          const pick = roofCells[i];
          const quad = this.grid.quads[pick.quadId];
          chimneyAnchors.push({
            kind: 'chimney',
            pos: {
              x: quad.center.x,
              y: levelTopY(pick.level) + RIDGE_HEIGHT * 0.72,
              z: quad.center.z,
            },
            dir: { x: 0, y: 1, z: 0 },
            massId: item.tempId,
          });
        }
      }

      caches.push({
        tempId: item.tempId,
        minQuadId: item.minQuadId,
        minYAtMinQuad: item.minYAtMinQuad,
        mass: item.mass,
        walls,
        roofs,
        supports,
        roofFeatures,
        balconyFeatures,
        towerFeatures,
        roofAnchors,
        chimneyAnchors,
      });
    }

    return caches;
  }

  /**
   * 按与全量 evaluateSkeleton 严格一致的顺序合并缓存并重排连续 ID。
   */
  private assemble(voxels: VoxelGrid): Skeleton {
    const plinths: Plinth[] = [];
    const openWater: number[] = [];
    const dockFeatures: Feature[] = [];
    const dockAnchors: Anchor[] = [];
    const spatialQuadFeatures: Feature[] = [];
    const yardTreeAnchors: Anchor[] = [];
    const plinthTreeAnchors: Anchor[] = [];
    const boatSpotAnchors: Anchor[] = [];

    for (let qid = 0; qid < this.quadCaches.length; qid++) {
      const qc = this.quadCaches[qid];
      if (qc.plinth) {
        plinths.push(qc.plinth);
      } else {
        openWater.push(qid);
      }
      for (const f of qc.dockFeatures) dockFeatures.push(f);
      for (const a of qc.dockAnchors) dockAnchors.push(a);
      if (qc.pondFeature) spatialQuadFeatures.push(qc.pondFeature);
      if (qc.yardFeature) spatialQuadFeatures.push(qc.yardFeature);
      if (qc.yardTreeAnchor) yardTreeAnchors.push(qc.yardTreeAnchor);
      if (qc.plinthTreeAnchor) plinthTreeAnchors.push(qc.plinthTreeAnchor);
      if (qc.boatSpotAnchor) boatSpotAnchors.push(qc.boatSpotAnchor);
    }

    const masses: Mass[] = [];
    const walls: WallSegment[] = [];
    const roofs: RoofPatch[] = [];
    const supports: Support[] = [];
    const roofFeatures: Feature[] = [];
    const balconyFeatures: Feature[] = [];
    const towerFeatures: Feature[] = [];
    const roofAnchors: Anchor[] = [];
    const chimneyAnchors: Anchor[] = [];

    let wallSeq = 1;
    let roofSeq = 1;
    let supportSeq = 1;
    const seenStiltCorner = new Set<string>();

    for (let i = 0; i < this.massCaches.length; i++) {
      const mc = this.massCaches[i];
      const finalMassId = i + 1;

      masses.push({
        id: finalMassId,
        palette: mc.mass.palette,
        cells: mc.mass.cells,
        bounds: mc.mass.bounds,
        lastEditedAt: mc.mass.lastEditedAt,
      });

      for (const w of mc.walls) {
        walls.push({ ...w, id: wallSeq++, massId: finalMassId });
      }
      for (const r of mc.roofs) {
        roofs.push({ ...r, id: roofSeq++, massId: finalMassId });
      }
      for (const s of mc.supports) {
        if (s.kind === 'stilt' && s.cornerVertexId !== undefined) {
          const ck = `${s.cornerVertexId}_${s.level}`;
          if (seenStiltCorner.has(ck)) continue;
          seenStiltCorner.add(ck);
        }
        supports.push({ ...s, id: supportSeq++, massId: finalMassId });
      }
      for (const f of mc.roofFeatures) {
        roofFeatures.push({ ...f, massId: finalMassId });
      }
      for (const f of mc.balconyFeatures) {
        balconyFeatures.push({ ...f, massId: finalMassId });
      }
      for (const f of mc.towerFeatures) {
        towerFeatures.push({ ...f, massId: finalMassId });
      }
      for (const a of mc.roofAnchors) {
        roofAnchors.push({ ...a, massId: finalMassId });
      }
      for (const a of mc.chimneyAnchors) {
        chimneyAnchors.push({ ...a, massId: finalMassId });
      }
    }

    let featureSeq = 1;
    const features: Feature[] = [];
    for (const f of dockFeatures) features.push({ ...f, id: featureSeq++ });
    for (const f of roofFeatures) features.push({ ...f, id: featureSeq++ });
    for (const f of balconyFeatures) features.push({ ...f, id: featureSeq++ });
    for (const f of towerFeatures) features.push({ ...f, id: featureSeq++ });
    for (const f of spatialQuadFeatures) features.push({ ...f, id: featureSeq++ });

    const anchors: Anchor[] = [
      ...dockAnchors,
      ...roofAnchors,
      ...yardTreeAnchors,
      ...chimneyAnchors,
      ...plinthTreeAnchors,
      ...boatSpotAnchors,
    ];

    const finalCellMassMap = new Map<string, number>();
    for (const m of masses) {
      for (const cell of m.cells) {
        finalCellMassMap.set(coordKey(cell.quadId, cell.y), m.id);
      }
    }
    const corners = evaluateCorners(this.grid, voxels, finalCellMassMap, this.vertexRings);

    return {
      revision: this.revision,
      seed: this.seed,
      masses,
      plinths,
      walls,
      roofs,
      supports,
      features,
      anchors,
      openWater,
      corners,
    };
  }
}

const sessionRegistry = new WeakMap<Skeleton, SkeletonSession>();

/**
 * 函数式增量求值入口：
 * 若 prevSkeleton 由本模块产出且 grid/seed 匹配，直接复用其内部 SkeletonSession 做真增量更新；
 * 否则基于当前 voxels 建立新会话并推进 revision。
 */
export function applyEditIncremental(
  prevSkeleton: Skeleton | null,
  grid: IrregularQuadGrid,
  voxels: VoxelGrid,
  edit: EditOp,
  seed: number,
): Skeleton {
  if (prevSkeleton) {
    const existing = sessionRegistry.get(prevSkeleton);
    if (existing && existing.grid === grid && existing.seed === seed) {
      const next = existing.applyEdit(voxels, edit);
      sessionRegistry.set(next, existing);
      return next;
    }
  }

  const nextRevision = prevSkeleton ? prevSkeleton.revision + 1 : 1;
  const session = new SkeletonSession(grid, voxels, seed, nextRevision);
  const sk = session.getSkeleton();
  sessionRegistry.set(sk, session);
  return sk;
}
