import { coordKey, type VoxelGrid } from '../../game/gridLogic';
import { quadEdgeOutwardNormal } from '../../game/quadGrid';
import type { IrregularQuadGrid, Vec2 } from '../../game/types';
import {
  EAVE_CORNER_LIFT,
  EAVE_DROP,
  EAVE_OVERHANG,
  RIDGE_HEIGHT,
  levelTopY,
} from '../constants';
import type { Anchor, Feature, Mass, RoofCellQuad, RoofEdge, RoofPatch, Vec3 } from '../types';
import { isTowerMass } from './features';
import { wallEdgeKey, type WallRecord } from './walls';

export interface RoofEvaluationResult {
  roofs: RoofPatch[];
  roofFeatures: Feature[];
  roofAnchors: Anchor[];
}

interface BoundaryHalfEdge {
  quadId: number;
  edgeIdx: number;
  vA: number;
  vB: number;
  pA: Vec2;
  pB: Vec2;
  outward: Vec2;
  againstHighWall: boolean;
  overWater: boolean;
}

function normalize2D(x: number, z: number): Vec2 {
  const len = Math.hypot(x, z);
  if (len < 1e-8) return { x: 1, z: 0 };
  return { x: x / len, z: z / len };
}

function signedAreaXZ(pts: Vec2[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.z - b.x * a.z;
  }
  return sum * 0.5;
}

/**
 * 从外边界半边集合追踪出封闭多边形环，并返回面积最大的外环（CCW-from-+Y）。
 */
function traceOuterLoop(edges: BoundaryHalfEdge[]): BoundaryHalfEdge[] {
  if (edges.length === 0) return [];

  const outgoing = new Map<number, number[]>();
  edges.forEach((e, idx) => {
    const arr = outgoing.get(e.vA);
    if (arr) arr.push(idx);
    else outgoing.set(e.vA, [idx]);
  });

  const used = new Array<boolean>(edges.length).fill(false);
  const loops: BoundaryHalfEdge[][] = [];

  for (let startIdx = 0; startIdx < edges.length; startIdx++) {
    if (used[startIdx]) continue;

    const loop: BoundaryHalfEdge[] = [];
    let curIdx = startIdx;

    while (!used[curIdx]) {
      used[curIdx] = true;
      const cur = edges[curIdx];
      loop.push(cur);

      const candidates = (outgoing.get(cur.vB) ?? []).filter((i) => !used[i]);
      if (candidates.length === 0) break;

      if (candidates.length === 1) {
        curIdx = candidates[0];
      } else {
        // 非流形顶点处优先选择外轮廓转角最靠外（在 CCW-from-+Y 中 cross 最小）的出边
        const inDir = normalize2D(cur.pB.x - cur.pA.x, cur.pB.z - cur.pA.z);
        let bestIdx = candidates[0];
        let bestScore = Infinity;
        for (const candIdx of candidates) {
          const cand = edges[candIdx];
          const outDir = normalize2D(cand.pB.x - cand.pA.x, cand.pB.z - cand.pA.z);
          const cross = inDir.x * outDir.z - inDir.z * outDir.x;
          const dot = inDir.x * outDir.x + inDir.z * outDir.z;
          const angle = Math.atan2(cross, dot);
          if (angle < bestScore) {
            bestScore = angle;
            bestIdx = candIdx;
          }
        }
        curIdx = bestIdx;
      }
    }

    if (loop.length >= 3) {
      loops.push(loop);
    }
  }

  if (loops.length === 0) return edges;

  let outer = loops[0];
  let bestArea = Math.abs(signedAreaXZ(outer.map((e) => e.pA)));
  for (let i = 1; i < loops.length; i++) {
    const area = Math.abs(signedAreaXZ(loops[i].map((e) => e.pA)));
    if (area > bestArea) {
      bestArea = area;
      outer = loops[i];
    }
  }

  // 保证 CCW-from-+Y（在 XZ 平面中 signedAreaXZ < 0）
  if (signedAreaXZ(outer.map((e) => e.pA)) > 0) {
    outer.reverse();
  }
  return outer;
}

/**
 * 计算一组二维点的主成分（PCA）单位主轴方向与质心。
 */
function computePrincipalAxis(
  grid: IrregularQuadGrid,
  cellIds: number[],
): { mean: Vec2; axis: Vec2 } {
  let mx = 0;
  let mz = 0;
  for (const qid of cellIds) {
    mx += grid.quads[qid].center.x;
    mz += grid.quads[qid].center.z;
  }
  mx /= cellIds.length;
  mz /= cellIds.length;

  if (cellIds.length === 1) {
    const q = grid.quads[cellIds[0]];
    const e0x = q.verts[1].x - q.verts[0].x;
    const e0z = q.verts[1].z - q.verts[0].z;
    const e1x = q.verts[2].x - q.verts[1].x;
    const e1z = q.verts[2].z - q.verts[1].z;
    const axis =
      Math.hypot(e0x, e0z) >= Math.hypot(e1x, e1z)
        ? normalize2D(e0x, e0z)
        : normalize2D(e1x, e1z);
    return { mean: { x: mx, z: mz }, axis };
  }

  let cxx = 0;
  let czz = 0;
  let cxz = 0;
  for (const qid of cellIds) {
    const dx = grid.quads[qid].center.x - mx;
    const dz = grid.quads[qid].center.z - mz;
    cxx += dx * dx;
    czz += dz * dz;
    cxz += dx * dz;
  }

  // 若协方差近似各向同性（如 2x2 / 3x3 正方形），退回到首格第一条边方向
  if (Math.hypot(cxx - czz, 2 * cxz) < 1e-6) {
    const q = grid.quads[cellIds[0]];
    const axis = normalize2D(q.verts[1].x - q.verts[0].x, q.verts[1].z - q.verts[0].z);
    return { mean: { x: mx, z: mz }, axis };
  }

  const theta = 0.5 * Math.atan2(2 * cxz, cxx - czz);
  return {
    mean: { x: mx, z: mz },
    axis: { x: Math.cos(theta), z: Math.sin(theta) },
  };
}

/**
 * 规则 R9、R10、R11（含 C03 对应的 R15 攒尖亭）：
 * - R9：同一体块同层上方为空的格子按共边分组为屋面片；求 PCA 主方向起屋脊，
 *       双坡出檐，贴高墙侧改为 lean_to 单坡披檐并贴墙收口，生成连续檐口轮廓与起翘檐角。
 * - R10：屋面片的短边外墙（外法线平行于屋脊）标记为 kind = 'gable' 山墙，分户墙按 R5 不覆盖。
 * - R11：屋面片宽度达到 3 格（存在四邻均在片内的内部格）标记为 kind = 'courtyard' 内坡天井。
 * - R15：单格单层独立体块标记为 kind = 'spire'（ridge = null）并产出 pavilion Feature。
 */
export function evaluateRoofs(
  grid: IrregularQuadGrid,
  voxels: VoxelGrid,
  masses: Mass[],
  wallRecordByKey: Map<string, WallRecord>,
  nextFeatureId: () => number,
): RoofEvaluationResult {
  const roofs: RoofPatch[] = [];
  const roofFeatures: Feature[] = [];
  const roofAnchors: Anchor[] = [];

  let nextRoofId = 1;

  for (const mass of masses) {
    // 按楼层收集本 mass 上方为空的屋面格
    const roofCellsByLevel = new Map<number, number[]>();
    for (const cell of mass.cells) {
      if (!voxels.has(coordKey(cell.quadId, cell.y + 1))) {
        const list = roofCellsByLevel.get(cell.y);
        if (list) list.push(cell.quadId);
        else roofCellsByLevel.set(cell.y, [cell.quadId]);
      }
    }

    const levels = Array.from(roofCellsByLevel.keys()).sort((a, b) => a - b);

    for (const level of levels) {
      const levelCells = roofCellsByLevel.get(level)!.sort((a, b) => a - b);
      const levelSet = new Set<number>(levelCells);
      const visited = new Set<number>();

      // R9 第 1 步：同体块同层共边分组
      for (const startQuadId of levelCells) {
        if (visited.has(startQuadId)) continue;

        const patchCells: number[] = [];
        const queue: number[] = [startQuadId];
        visited.add(startQuadId);

        let head = 0;
        while (head < queue.length) {
          const curId = queue[head++];
          patchCells.push(curId);
          const q = grid.quads[curId];
          for (let ei = 0; ei < 4; ei++) {
            const nid = q.edges[ei].neighborId;
            if (nid !== null && levelSet.has(nid) && !visited.has(nid)) {
              visited.add(nid);
              queue.push(nid);
            }
          }
        }

        patchCells.sort((a, b) => a - b);
        const patchSet = new Set<number>(patchCells);

        // 收集外边界半边并检测贴高墙边
        const boundaryEdges: BoundaryHalfEdge[] = [];
        const highWallEdges: BoundaryHalfEdge[] = [];

        for (const qid of patchCells) {
          const q = grid.quads[qid];
          for (let ei = 0; ei < 4; ei++) {
            const edge = q.edges[ei];
            if (edge.neighborId !== null && patchSet.has(edge.neighborId)) {
              continue;
            }
            const againstHighWall =
              edge.neighborId !== null && voxels.has(coordKey(edge.neighborId, level + 1));

            let neighborHasSolid = false;
            if (edge.neighborId !== null) {
              if (voxels.has(coordKey(edge.neighborId, 0))) {
                neighborHasSolid = true;
              } else {
                for (let ly = level + 1; ly >= 1; ly--) {
                  if (voxels.has(coordKey(edge.neighborId, ly))) {
                    neighborHasSolid = true;
                    break;
                  }
                }
              }
            }

            const he: BoundaryHalfEdge = {
              quadId: qid,
              edgeIdx: ei,
              vA: edge.vA,
              vB: edge.vB,
              pA: q.verts[ei],
              pB: q.verts[(ei + 1) % 4],
              outward: quadEdgeOutwardNormal(q, ei),
              againstHighWall,
              overWater: !neighborHasSolid,
            };
            boundaryEdges.push(he);
            if (againstHighWall) {
              highWallEdges.push(he);
            }
          }
        }

        // R11 检测：是否存在四邻均在当前屋面片内的内部格（即宽度达到 3 格）
        const hasInteriorCell = patchCells.some((qid) =>
          grid.quads[qid].edges.every(
            (e) => e.neighborId !== null && patchSet.has(e.neighborId),
          ),
        );

        // R15 检测：单格单层独立体块 -> 攒尖亭（C03）
        const isPavilionSpire = mass.cells.length === 1 && level === 1;
        // R16 检测：单格达 4 层独立体块顶层 -> 阁攒尖顶（C12）
        const isTowerTopSpire =
          isTowerMass(mass) && level === mass.cells[mass.cells.length - 1].y;

        let kind: RoofPatch['kind'] = 'gable';
        if (isPavilionSpire || isTowerTopSpire) {
          kind = 'spire';
        } else if (hasInteriorCell) {
          kind = 'courtyard';
        } else if (highWallEdges.length > 0) {
          kind = 'lean_to';
        }

        // 追踪连续外檐口环并向外生成出檐轮廓与起翘檐角
        const outerLoop = traceOuterLoop(boundaryEdges);
        const eaveY = levelTopY(level) - EAVE_DROP;
        const ridgeY = levelTopY(level) + RIDGE_HEIGHT;

        const outline: Vec3[] = [];
        const eaveCorners: Vec3[] = [];

        for (let i = 0; i < outerLoop.length; i++) {
          const prevEdge = outerLoop[(i + outerLoop.length - 1) % outerLoop.length];
          const curEdge = outerLoop[i];
          const v = curEdge.pA;

          let offX = 0;
          let offZ = 0;

          if (prevEdge.againstHighWall && curEdge.againstHighWall) {
            // 两侧均贴高墙，直接收口
            offX = 0;
            offZ = 0;
          } else if (prevEdge.againstHighWall) {
            // 前边贴高墙：仅沿当前边外法线做切向收口，不穿透高墙
            const wallDir = normalize2D(
              prevEdge.pB.x - prevEdge.pA.x,
              prevEdge.pB.z - prevEdge.pA.z,
            );
            const dot = curEdge.outward.x * wallDir.x + curEdge.outward.z * wallDir.z;
            offX = wallDir.x * dot * EAVE_OVERHANG;
            offZ = wallDir.z * dot * EAVE_OVERHANG;
          } else if (curEdge.againstHighWall) {
            const wallDir = normalize2D(
              curEdge.pB.x - curEdge.pA.x,
              curEdge.pB.z - curEdge.pA.z,
            );
            const dot = prevEdge.outward.x * wallDir.x + prevEdge.outward.z * wallDir.z;
            offX = wallDir.x * dot * EAVE_OVERHANG;
            offZ = wallDir.z * dot * EAVE_OVERHANG;
          } else {
            // 双侧均自由出檐：斜接外扩并限制尖角过冲
            const miter = normalize2D(
              prevEdge.outward.x + curEdge.outward.x,
              prevEdge.outward.z + curEdge.outward.z,
            );
            const denom = Math.max(
              0.55,
              miter.x * curEdge.outward.x + miter.z * curEdge.outward.z,
            );
            const scale = Math.min(EAVE_OVERHANG * 1.45, EAVE_OVERHANG / denom);
            offX = miter.x * scale;
            offZ = miter.z * scale;
          }

          const pt: Vec3 = {
            x: v.x + offX,
            y: eaveY,
            z: v.z + offZ,
          };
          outline.push(pt);

          // 检测外凸起翘檐角（非贴高墙顶点，且 CCW 左转角显著）
          if (!prevEdge.againstHighWall && !curEdge.againstHighWall) {
            const dPrev = normalize2D(prevEdge.pB.x - prevEdge.pA.x, prevEdge.pB.z - prevEdge.pA.z);
            const dNext = normalize2D(curEdge.pB.x - curEdge.pA.x, curEdge.pB.z - curEdge.pA.z);
            const cross = dPrev.x * dNext.z - dPrev.z * dNext.x;
            if (cross < -0.35) {
              const cornerPos: Vec3 = {
                x: pt.x,
                y: eaveY + EAVE_CORNER_LIFT,
                z: pt.z,
              };
              eaveCorners.push(cornerPos);
              const outDir = normalize2D(
                prevEdge.outward.x + curEdge.outward.x,
                prevEdge.outward.z + curEdge.outward.z,
              );
              roofAnchors.push({
                kind: 'eave_corner',
                pos: cornerPos,
                dir: { x: outDir.x, y: 0, z: outDir.z },
                massId: mass.id,
              });
              // 临水檐角生成雨链挂点（rain_chain）
              if (prevEdge.overWater || curEdge.overWater) {
                roofAnchors.push({
                  kind: 'rain_chain',
                  pos: cornerPos,
                  dir: { x: 0, y: -1, z: 0 },
                  massId: mass.id,
                });
              }
            }
          }
        }

        // 计算屋脊 ridge
        let ridge: [Vec3, Vec3] | null = null;
        let ridgeDir: Vec2 | null = null;

        if (kind === 'spire') {
          ridge = null;
          if (isPavilionSpire) {
            const q = grid.quads[patchCells[0]];
            roofFeatures.push({
              id: nextFeatureId(),
              kind: 'pavilion',
              quadId: q.id,
              massId: mass.id,
              pos: { x: q.center.x, y: levelTopY(level), z: q.center.z },
              dir: { x: 0, y: 1, z: 0 },
            });
          }
        } else if (kind === 'lean_to') {
          // 单坡披檐：屋脊紧贴高墙侧，沿高墙边界方向展开
          let sumDx = 0;
          let sumDz = 0;
          let hmx = 0;
          let hmz = 0;
          const hwPts: Vec2[] = [];
          for (const he of highWallEdges) {
            const dx = he.pB.x - he.pA.x;
            const dz = he.pB.z - he.pA.z;
            sumDx += dx;
            sumDz += dz;
            hwPts.push(he.pA, he.pB);
            hmx += (he.pA.x + he.pB.x) * 0.5;
            hmz += (he.pA.z + he.pB.z) * 0.5;
          }
          hmx /= highWallEdges.length;
          hmz /= highWallEdges.length;

          const axis =
            Math.hypot(sumDx, sumDz) > 1e-6
              ? normalize2D(sumDx, sumDz)
              : computePrincipalAxis(grid, patchCells).axis;
          ridgeDir = axis;

          let minProj = Infinity;
          let maxProj = -Infinity;
          for (const p of hwPts) {
            const proj = (p.x - hmx) * axis.x + (p.z - hmz) * axis.z;
            if (proj < minProj) minProj = proj;
            if (proj > maxProj) maxProj = proj;
          }
          if (maxProj - minProj < 0.35) {
            const mid = (minProj + maxProj) * 0.5;
            minProj = mid - 0.25;
            maxProj = mid + 0.25;
          }

          ridge = [
            { x: hmx + axis.x * minProj, y: ridgeY, z: hmz + axis.z * minProj },
            { x: hmx + axis.x * maxProj, y: ridgeY, z: hmz + axis.z * maxProj },
          ];
        } else {
          // gable 与 courtyard：按格子中心 PCA 求主方向，沿长轴拉通一条屋脊
          const { mean, axis } = computePrincipalAxis(grid, patchCells);
          ridgeDir = axis;

          let minProj = Infinity;
          let maxProj = -Infinity;
          for (const qid of patchCells) {
            const q = grid.quads[qid];
            for (let vi = 0; vi < 4; vi++) {
              const v = q.verts[vi];
              const proj = (v.x - mean.x) * axis.x + (v.z - mean.z) * axis.z;
              if (proj < minProj) minProj = proj;
              if (proj > maxProj) maxProj = proj;
            }
          }

          // 屋脊两端略收于轮廓端面之内，与山墙顶自然衔接
          const shrink = Math.min(0.12, (maxProj - minProj) * 0.12);
          const pMin = minProj + shrink;
          const pMax = maxProj - shrink;

          ridge = [
            { x: mean.x + axis.x * pMin, y: ridgeY, z: mean.z + axis.z * pMin },
            { x: mean.x + axis.x * pMax, y: ridgeY, z: mean.z + axis.z * pMax },
          ];
        }

        // R10：屋面片的短边外墙标记为 gable 山墙（分户墙 party 按 R5 保留）
        if ((kind === 'gable' || kind === 'lean_to') && ridgeDir !== null) {
          for (const qid of patchCells) {
            for (let ei = 0; ei < 4; ei++) {
              const rec = wallRecordByKey.get(wallEdgeKey(qid, level, ei));
              if (!rec || rec.segment.kind !== 'exterior') continue;
              const align = Math.abs(
                rec.segment.outward.x * ridgeDir.x + rec.segment.outward.z * ridgeDir.z,
              );
              if (align >= Math.SQRT1_2) {
                rec.segment.kind = 'gable';
              }
            }
          }
        }

        // B1：按 docs/05 第 4.2 节生成高度场边界分类 edges（eave / gable / abut）与每格四角 cellQuads
        const baseY = levelTopY(level);
        const cos35 = Math.cos((35 * Math.PI) / 180);
        const roofEdges: RoofEdge[] = [];
        for (const he of boundaryEdges) {
          const rec = wallRecordByKey.get(wallEdgeKey(he.quadId, level, he.edgeIdx));
          let eKind: RoofEdge['kind'] = 'eave';
          if (he.againstHighWall) {
            eKind = 'abut';
          } else if (rec && rec.segment.kind === 'party') {
            eKind = 'gable';
          } else if (
            (kind === 'gable' || kind === 'lean_to') &&
            patchCells.length > 1 &&
            !hasInteriorCell &&
            ridgeDir !== null
          ) {
            const align = Math.abs(he.outward.x * ridgeDir.x + he.outward.z * ridgeDir.z);
            if (align >= cos35) {
              eKind = 'gable';
            }
          }
          roofEdges.push({
            a: { x: he.pA.x, y: baseY, z: he.pA.z },
            b: { x: he.pB.x, y: baseY, z: he.pB.z },
            outward: { x: he.outward.x, y: 0, z: he.outward.z },
            kind: eKind,
          });
        }

        // R11 合院天井：若存在四邻都在屋面片内的内部格，挖空该内部格并将其四边作为内环 eave 边
        const interiorCellSet = new Set<number>();
        if (kind === 'courtyard') {
          for (const qid of patchCells) {
            const q = grid.quads[qid];
            if (q.edges.every((e) => e.neighborId !== null && patchSet.has(e.neighborId))) {
              interiorCellSet.add(qid);
              for (let ei = 0; ei < 4; ei++) {
                const pA = q.verts[ei];
                const pB = q.verts[(ei + 1) % 4];
                const nOut = quadEdgeOutwardNormal(q, ei);
                // 内环面向天井中心，法线指向内部格中心
                roofEdges.push({
                  a: { x: pB.x, y: baseY, z: pB.z },
                  b: { x: pA.x, y: baseY, z: pA.z },
                  outward: { x: -nOut.x, y: 0, z: -nOut.z },
                  kind: 'eave',
                });
              }
            }
          }
        }

        const cellQuads: RoofCellQuad[] = patchCells
          .filter((qid) => !interiorCellSet.has(qid))
          .map((qid) => {
            const q = grid.quads[qid];
            return {
              quadId: qid,
              corners: [
                { x: q.verts[0].x, y: baseY, z: q.verts[0].z },
                { x: q.verts[1].x, y: baseY, z: q.verts[1].z },
                { x: q.verts[2].x, y: baseY, z: q.verts[2].z },
                { x: q.verts[3].x, y: baseY, z: q.verts[3].z },
              ],
            };
          });

        roofs.push({
          id: nextRoofId++,
          massId: mass.id,
          level,
          baseY,
          outline,
          ridge,
          kind,
          eaveCorners,
          cellIds: patchCells,
          edges: roofEdges,
          cellQuads,
        });
      }
    }
  }

  return {
    roofs,
    roofFeatures,
    roofAnchors,
  };
}
