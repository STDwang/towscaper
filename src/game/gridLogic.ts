import type {
  CellRole,
  ChimneySpot,
  CourtyardSpot,
  EvaluatedCell,
  IrregularQuadGrid,
  LanternStringProp,
  PaletteId,
  TopologyResult,
  VoxelData,
  WillowProp,
  WonderId,
} from './types';
import { quadEdgeOutwardNormal } from './quadGrid';

export const GRID_Y = 6;
export const LAYER_HEIGHT = 0.88;

export type VoxelGrid = Map<string, VoxelData>;

export function coordKey(quadId: number, y: number): string {
  return `${quadId},${y}`;
}

export function inBounds(grid: IrregularQuadGrid, quadId: number, y: number): boolean {
  return (
    Number.isInteger(quadId) &&
    Number.isInteger(y) &&
    quadId >= 0 &&
    quadId < grid.quads.length &&
    y >= 0 &&
    y < GRID_Y
  );
}

export function hasVoxel(voxels: VoxelGrid, quadId: number | null, y: number): boolean {
  if (quadId === null || y < 0 || y >= GRID_Y) return false;
  return voxels.has(coordKey(quadId, y));
}

export function setVoxel(
  grid: IrregularQuadGrid,
  voxels: VoxelGrid,
  quadId: number,
  y: number,
  palette: PaletteId,
  placedAt = 0,
): boolean {
  if (!inBounds(grid, quadId, y)) return false;
  const key = coordKey(quadId, y);
  if (voxels.has(key)) return false;
  voxels.set(key, { quadId, y, palette, placedAt });
  return true;
}

export function removeVoxel(voxels: VoxelGrid, quadId: number, y: number): boolean {
  return voxels.delete(coordKey(quadId, y));
}

export function isContinuousColumn(voxels: VoxelGrid, quadId: number, topY: number): boolean {
  if (topY < 0) return false;
  for (let y = 0; y <= topY; y++) {
    if (!hasVoxel(voxels, quadId, y)) return false;
  }
  return true;
}

/**
 * Deterministic hash in [-1, 1] for subtle handcrafted ceramic/plaster tint variation per cell.
 */
function cellHash(quadId: number, y: number): number {
  const n = Math.sin(quadId * 127.1 + y * 311.7) * 43758.5453123;
  return (n - Math.floor(n)) * 2 - 1;
}

/**
 * Evaluates all occupied irregular-quad voxels, computing:
 * - Connected neighbor flags for seamless Townscaper auto-merged walls & curved roofs
 * - Soft topological vertex AO per corner (baked cleanly into geometry vertex colors)
 * - All 4 Topological Wonders (烟雨断桥 / 曲径通幽 / 摘星楼 / 湖心亭)
 * - Living micro-storytelling props (cross-canal lantern strings, waterfront willows, chimneys)
 */
export function evaluateTopology(grid: IrregularQuadGrid, voxels: VoxelGrid): TopologyResult {
  const cells: EvaluatedCell[] = [];
  const courtyards: CourtyardSpot[] = [];
  const lanternStrings: LanternStringProp[] = [];
  const willows: WillowProp[] = [];
  const chimneys: ChimneySpot[] = [];
  const activeWonders = new Set<WonderId>();

  // 1. Evaluate every occupied voxel
  for (const [key, voxel] of voxels.entries()) {
    const quad = grid.quads[voxel.quadId];
    if (!quad) continue;

    const { quadId, y } = voxel;
    const above = hasVoxel(voxels, quadId, y + 1);
    const below = y > 0 && hasVoxel(voxels, quadId, y - 1);

    const connected: [boolean, boolean, boolean, boolean] = [
      hasVoxel(voxels, quad.edges[0].neighborId, y),
      hasVoxel(voxels, quad.edges[1].neighborId, y),
      hasVoxel(voxels, quad.edges[2].neighborId, y),
      hasVoxel(voxels, quad.edges[3].neighborId, y),
    ];

    const upperConnected: [boolean, boolean, boolean, boolean] = [
      hasVoxel(voxels, quad.edges[0].neighborId, y + 1),
      hasVoxel(voxels, quad.edges[1].neighborId, y + 1),
      hasVoxel(voxels, quad.edges[2].neighborId, y + 1),
      hasVoxel(voxels, quad.edges[3].neighborId, y + 1),
    ];

    // Compute smooth corner AO from all quads sharing each corner vertex
    const bottomCornerAo: [number, number, number, number] = [1, 1, 1, 1];
    const topCornerAo: [number, number, number, number] = [1, 1, 1, 1];

    for (let ci = 0; ci < 4; ci++) {
      const vi = quad.vertIndices[ci];
      const touching = grid.vertexToQuads[vi] ?? [];
      let occSame = 0;
      let occAbove = 0;
      let occBelow = 0;

      for (const otherId of touching) {
        if (otherId === quadId) continue;
        if (hasVoxel(voxels, otherId, y)) occSame++;
        if (hasVoxel(voxels, otherId, y + 1)) occAbove++;
        if (y > 0 && hasVoxel(voxels, otherId, y - 1)) occBelow++;
      }

      // Concave inner corners & stacked seams softly darken (0.60..1.0)
      const botOccl = Math.min(1, occSame * 0.12 + occBelow * 0.06 + (y === 0 ? 0.14 : 0.1));
      const topOccl = Math.min(1, occAbove * 0.17 + occSame * 0.07);
      bottomCornerAo[ci] = Math.max(0.58, 1 - botOccl);
      topCornerAo[ci] = Math.max(0.6, 1 - topOccl);
    }

    let role: CellRole = 'residence';
    let bridgeSpanPair: 0 | 1 | undefined;
    let boatAnchor: { x: number; z: number; yaw: number } | undefined;

    // Wonder 1: 《烟雨断桥》
    // y === 1, empty water directly underneath, open sky above,
    // and opposite edges (0 & 2) OR (1 & 3) have solid abutments at y=1 or y=0.
    if (y === 1 && !below && !above) {
      const n0 = quad.edges[0].neighborId;
      const n1 = quad.edges[1].neighborId;
      const n2 = quad.edges[2].neighborId;
      const n3 = quad.edges[3].neighborId;

      const span02 =
        (hasVoxel(voxels, n0, 1) || hasVoxel(voxels, n0, 0)) &&
        (hasVoxel(voxels, n2, 1) || hasVoxel(voxels, n2, 0));
      const span13 =
        (hasVoxel(voxels, n1, 1) || hasVoxel(voxels, n1, 0)) &&
        (hasVoxel(voxels, n3, 1) || hasVoxel(voxels, n3, 0));

      if (span02 || span13) {
        role = 'bridge';
        if (span02 && span13) {
          const deck02 = hasVoxel(voxels, n0, 1) && hasVoxel(voxels, n2, 1);
          bridgeSpanPair = deck02 ? 0 : 1;
        } else {
          bridgeSpanPair = span02 ? 0 : 1;
        }
        activeWonders.add('bridge');
      }
    }

    // Wonder 3: 《摘星楼》
    // Same quad continuously stacked to 4th layer or above (y >= 3), topmost cell.
    if (role === 'residence' && y >= 3 && !above && isContinuousColumn(voxels, quadId, y)) {
      role = 'pagoda';
      activeWonders.add('pagoda');
    }

    // Wonder 4: 《湖心亭》
    // y === 0 and all 4 edge neighbors + cell above are empty.
    if (
      role === 'residence' &&
      y === 0 &&
      !above &&
      !connected[0] &&
      !connected[1] &&
      !connected[2] &&
      !connected[3]
    ) {
      role = 'pavilion';
      activeWonders.add('pavilion');

      // Find cleanest open neighbor water quad for mooring the black-awning boat
      let chosenEdge = 0;
      for (let ei = 0; ei < 4; ei++) {
        const nid = quad.edges[ei].neighborId;
        if (nid !== null && !hasVoxel(voxels, nid, 0)) {
          chosenEdge = ei;
          break;
        }
      }
      const n = quadEdgeOutwardNormal(quad, chosenEdge);
      const a = quad.verts[chosenEdge];
      const b = quad.verts[(chosenEdge + 1) % 4];
      const midX = (a.x + b.x) * 0.5;
      const midZ = (a.z + b.z) * 0.5;
      const edgeYaw = Math.atan2(-(b.z - a.z), b.x - a.x);
      boatAnchor = {
        x: midX + n.x * 0.42,
        z: midZ + n.z * 0.42,
        yaw: edgeYaw + 0.14,
      };
    }

    // Harmonize ridge pair with connected neighbors
    const pair02 = (connected[0] ? 1 : 0) + (connected[2] ? 1 : 0);
    const pair13 = (connected[1] ? 1 : 0) + (connected[3] ? 1 : 0);
    let ridgePair: 0 | 1 = 0;
    if (pair13 > pair02) ridgePair = 1;
    else if (pair02 > pair13) ridgePair = 0;
    else ridgePair = quadId % 2 === 0 ? 0 : 1;

    // Physical structural support evaluation (Townscaper stilts & corbel brackets — ZERO floating blocks!)
    const corbelEdges: [boolean, boolean, boolean, boolean] = [false, false, false, false];
    let supportMode: 'solid' | 'corbel' | 'stilt' = 'solid';
    let stiltDropLayers = 0;
    let stiltReachesWater = false;

    if (y > 0 && !below && role !== 'bridge') {
      // Check which adjacent edges have a lower-story wall at y - 1 to anchor diagonal corbel brackets
      let hasLowerWallNeighbor = false;
      for (let ei = 0; ei < 4; ei++) {
        const nid = quad.edges[ei].neighborId;
        if (hasVoxel(voxels, nid, y - 1)) {
          corbelEdges[ei] = true;
          hasLowerWallNeighbor = true;
        }
      }

      // Check how far down the vertical column is empty (down to next lower block or open water)
      let highestBelowY = -1;
      for (let scanY = y - 1; scanY >= 0; scanY--) {
        if (hasVoxel(voxels, quadId, scanY)) {
          highestBelowY = scanY;
          break;
        }
      }

      if (hasLowerWallNeighbor) {
        // Adjacent to a lower wall: brace with heavy dark timber/iron diagonal corbel brackets!
        supportMode = 'corbel';
      } else {
        // Cantilevered out over open air/water: drop tall Jiangnan stilt tower legs down to water/lower roof!
        supportMode = 'stilt';
        if (highestBelowY >= 0) {
          stiltDropLayers = y - (highestBelowY + 1);
          stiltReachesWater = false;
        } else {
          stiltDropLayers = y;
          stiltReachesWater = true;
        }
      }
    }

    const evaluated: EvaluatedCell = {
      key,
      voxel,
      quad,
      role,
      hasRoof: !above,
      isGround: y === 0,
      supportMode,
      corbelEdges,
      stiltDropLayers,
      stiltReachesWater,
      connected,
      upperConnected,
      bottomCornerAo,
      topCornerAo,
      tintJitter: cellHash(quadId, y),
      ridgePair,
      bridgeSpanPair,
      boatAnchor,
    };
    cells.push(evaluated);

    // Living prop: Chimney smoke wisps on select top roofs
    if (role === 'residence' && !above && (quadId + y) % 5 === 1 && chimneys.length < 6) {
      chimneys.push({
        key: `chimney_${key}`,
        x: quad.center.x,
        y: (y + 1) * LAYER_HEIGHT + 0.36,
        z: quad.center.z,
      });
    }

    // Living prop: Waterfront weeping willows on calm outer water-facing corners
    if (role === 'residence' && y === 0 && !above && willows.length < 5) {
      const openEdges: number[] = [];
      for (let ei = 0; ei < 4; ei++) {
        if (!connected[ei]) openEdges.push(ei);
      }
      if (openEdges.length >= 2 && (quadId * 7) % 5 === 0) {
        const ei = openEdges[0];
        const corner = quad.verts[ei];
        const out = quadEdgeOutwardNormal(quad, ei);
        willows.push({
          key: `willow_${quadId}`,
          x: corner.x * 0.86 + quad.center.x * 0.14 + out.x * 0.12,
          y: 0.14,
          z: corner.z * 0.86 + quad.center.z * 0.14 + out.z * 0.12,
          leanX: out.x,
          leanZ: out.z,
          seed: quadId * 1.37,
        });
      }
    }
  }

  // 2. Wonder 2: 《曲径通幽》 & Cross-Canal Lantern Strings
  const seenStrings = new Set<string>();
  for (const quad of grid.quads) {
    // Check empty water quad surrounded on ALL 4 edges by y=0 blocks
    if (!hasVoxel(voxels, quad.id, 0)) {
      const allSurrounded = quad.edges.every(
        (e) => e.neighborId !== null && hasVoxel(voxels, e.neighborId, 0),
      );
      if (allSurrounded) {
        courtyards.push({
          key: coordKey(quad.id, 0),
          quad,
        });
        activeWonders.add('courtyard');
      }

      // Check narrow canal lantern strings draped across empty water between two facing buildings
      if (lanternStrings.length < 7 && !hasVoxel(voxels, quad.id, 1)) {
        for (const [eA, eB] of [
          [0, 2],
          [1, 3],
        ] as const) {
          const nA = quad.edges[eA].neighborId;
          const nB = quad.edges[eB].neighborId;
          if (nA === null || nB === null) continue;
          // Drape lantern string if both opposite banks have buildings (at y=1 or y=0)
          const hA = hasVoxel(voxels, nA, 1) ? 1 : hasVoxel(voxels, nA, 0) ? 0 : -1;
          const hB = hasVoxel(voxels, nB, 1) ? 1 : hasVoxel(voxels, nB, 0) ? 0 : -1;
          if (hA >= 0 && hB >= 0 && (hA >= 1 || hB >= 1 || allSurrounded)) {
            const pairId = nA < nB ? `${nA}_${nB}` : `${nB}_${nA}`;
            if (!seenStrings.has(pairId) && (quad.id + eA) % 2 === 0) {
              seenStrings.add(pairId);
              const qA = grid.quads[nA];
              const qB = grid.quads[nB];
              const mA = {
                x: (quad.verts[eA].x + quad.verts[(eA + 1) % 4].x) * 0.5,
                z: (quad.verts[eA].z + quad.verts[(eA + 1) % 4].z) * 0.5,
              };
              const mB = {
                x: (quad.verts[eB].x + quad.verts[(eB + 1) % 4].x) * 0.5,
                z: (quad.verts[eB].z + quad.verts[(eB + 1) % 4].z) * 0.5,
              };
              const yA = (hA + 1) * LAYER_HEIGHT - 0.12;
              const yB = (hB + 1) * LAYER_HEIGHT - 0.12;
              lanternStrings.push({
                key: `str_${quad.id}_${eA}`,
                from: {
                  x: mA.x * 0.82 + qA.center.x * 0.18,
                  y: yA,
                  z: mA.z * 0.82 + qA.center.z * 0.18,
                },
                to: {
                  x: mB.x * 0.82 + qB.center.x * 0.18,
                  y: yB,
                  z: mB.z * 0.82 + qB.center.z * 0.18,
                },
              });
              break;
            }
          }
        }
      }
    }
  }

  return {
    cells,
    courtyards,
    lanternStrings,
    willows,
    chimneys,
    activeWonders,
  };
}

/**
 * Evaluates a pop-up book Spring Overshoot curve (0..1 -> 0..~1.09..1) over duration 0.28s.
 */
export function evalSpringScale(elapsedSec: number, durationSec = 0.28): number {
  if (elapsedSec <= 0) return 0.001;
  if (elapsedSec >= durationSec) return 1;
  const t = elapsedSec / durationSec;
  const decay = Math.exp(-6.2 * t);
  const osc = Math.cos(9.4 * t);
  const raw = 1 - decay * osc;
  const tailBlend = t > 0.85 ? (t - 0.85) / 0.15 : 0;
  return Math.max(0.001, raw * (1 - tailBlend) + tailBlend);
}

/**
 * Choreographs a museum-grade starter Jiangnan island on the irregular relaxed quad grid:
 * - Guaranteed 《曲径通幽》 courtyard pond near center with low front walls so lotus & koi shine in view
 * - Guaranteed unobstructed foreground 《烟雨断桥》 stone arch bridge facing the hero camera (+X, +Z)
 * - Tiered 2-3 story curved riverside skyline in back-left (-X, -Z) so 1 click on top unlocks 《摘星楼》
 * - Inviting open water basin on the front-right so 1 click unlocks 《湖心亭》 +乌篷小舟
 */
export function createDemoIsland(grid: IrregularQuadGrid, palette: PaletteId = 'ink'): VoxelGrid {
  const voxels: VoxelGrid = new Map();

  // 1. Pick an interior quad near center for the Lotus Courtyard (《曲径通幽》)
  const interiorQuads = grid.quads.filter((q) => q.edges.every((e) => e.neighborId !== null));
  interiorQuads.sort((a, b) => {
    const da = Math.hypot(a.center.x + 0.25, a.center.z + 0.15);
    const db = Math.hypot(b.center.x + 0.25, b.center.z + 0.15);
    return da - db;
  });
  const courtQuad = interiorQuads[0] ?? grid.quads[0];

  // Build the 4 enclosing ground-floor houses around the lotus courtyard
  const ringIds: number[] = [];
  for (const e of courtQuad.edges) {
    if (e.neighborId !== null) {
      setVoxel(grid, voxels, e.neighborId, 0, palette, 0);
      ringIds.push(e.neighborId);
    }
  }

  // Fill organic back-left village cluster (-X, -Z) to create a rich curved street skyline
  const clusterIds = new Set<number>(ringIds);
  for (const vi of courtQuad.vertIndices) {
    for (const qid of grid.vertexToQuads[vi]) {
      if (qid === courtQuad.id) continue;
      const q = grid.quads[qid];
      // Favor back-left (-X, -Z) so front-right (+X, +Z) stays open for lotus view & foreground arch bridge
      if (q.center.x + q.center.z < 0.65) {
        setVoxel(grid, voxels, qid, 0, palette, 0);
        clusterIds.add(qid);
      }
    }
  }

  // Strictly keep camera-facing (+X +Z) ring quads at y=0 so pink lotus & koi are clearly visible on frame 0!
  // Elevate only the back-left skyline houses to 2-3 stories (leaving 1-click 《摘星楼》 ready at back crest)
  const backSkyline = Array.from(clusterIds)
    .map((id) => grid.quads[id])
    .filter((q) => q.center.x + q.center.z < courtQuad.center.x + courtQuad.center.z - 0.08)
    .sort((a, b) => a.center.x + a.center.z - (b.center.x + b.center.z));

  backSkyline.forEach((q, idx) => {
    setVoxel(grid, voxels, q.id, 1, palette, 0);
    if (idx < 2) {
      setVoxel(grid, voxels, q.id, 2, palette, 0);
    }
  });

  // 2. Place an unobstructed foreground 《烟雨断桥》 stone arch bridge across a sunlit canal toward (+X, +Z)
  let bridgePlaced = false;
  const foregroundCandidates = grid.quads
    .filter((q) => q.id !== courtQuad.id && !hasVoxel(voxels, q.id, 0))
    .sort((a, b) => {
      // Sweet spot in front-right/front-center foreground facing hero camera (+X, +Z)
      const sa = Math.hypot(a.center.x - 1.25, a.center.z - 1.15);
      const sb = Math.hypot(b.center.x - 1.25, b.center.z - 1.15);
      return sa - sb;
    });

  for (const cand of foregroundCandidates) {
    for (const [eA, eB] of [
      [0, 2],
      [1, 3],
    ] as const) {
      const nA = cand.edges[eA].neighborId;
      const nB = cand.edges[eB].neighborId;
      if (nA === null || nB === null) continue;
      if (nA === courtQuad.id || nB === courtQuad.id) continue;

      const hasA = hasVoxel(voxels, nA, 0);
      const hasB = hasVoxel(voxels, nB, 0);
      if (hasA || hasB) {
        // Keep BOTH bridge abutments at low y=0 (1-story) so the curved stone arch & carved railings shine unobstructed!
        setVoxel(grid, voxels, nA, 0, palette, 0);
        setVoxel(grid, voxels, nB, 0, palette, 0);
        // Pair the far abutment with one low single-story riverside tea house (y=0) so it isn't isolated as a pavilion
        const farBank = hasA ? nB : nA;
        const farQuad = grid.quads[farBank];
        for (const fe of farQuad.edges) {
          if (
            fe.neighborId !== null &&
            fe.neighborId !== cand.id &&
            fe.neighborId !== courtQuad.id &&
            !hasVoxel(voxels, fe.neighborId, 0)
          ) {
            setVoxel(grid, voxels, fe.neighborId, 0, palette, 0);
            break;
          }
        }
        // Span the stone arch bridge at y=1 over the empty canal water
        setVoxel(grid, voxels, cand.id, 1, palette, 0);
        bridgePlaced = true;
        break;
      }
    }
    if (bridgePlaced) break;
  }

  // 3. Add a picturesque 2-block Jiangnan cantilevered sky-gallery (临水吊脚水阁: corbel + tall water stilt tower!)
  // jutting cleanly in side profile over open water off one of the 3-story back skyline mansions!
  let bestCantilever: { midId: number; tipId: number; score: number } | null = null;
  for (const tallOrigin of backSkyline.slice(0, 2)) {
    for (let ei = 0; ei < 4; ei++) {
      const midId = tallOrigin.edges[ei].neighborId;
      if (
        midId === null ||
        midId === courtQuad.id ||
        hasVoxel(voxels, midId, 0) ||
        hasVoxel(voxels, midId, 1) ||
        hasVoxel(voxels, midId, 2)
      ) {
        continue;
      }
      const midQuad = grid.quads[midId];
      const oppEdge = (tallOrigin.edges[ei].neighborEdgeIdx + 2) % 4;
      const tipId = midQuad.edges[oppEdge].neighborId;
      if (
        tipId !== null &&
        tipId !== courtQuad.id &&
        !hasVoxel(voxels, tipId, 0) &&
        !hasVoxel(voxels, tipId, 1) &&
        !hasVoxel(voxels, tipId, 2)
      ) {
        // Ensure tip has no adjacent y=1 walls so it guarantees a dramatic tall water-stilt tower!
        const tipQuad = grid.quads[tipId];
        const tipTouchesLowerWall = tipQuad.edges.some(
          (e) => e.neighborId !== null && hasVoxel(voxels, e.neighborId, 1),
        );
        if (tipTouchesLowerWall) continue;

        const dx = tipQuad.center.x - tallOrigin.center.x;
        const dz = tipQuad.center.z - tallOrigin.center.z;
        const len = Math.hypot(dx, dz) || 1;
        // Camera is at (+13.6, 10.8, +7.6) -> screen-right unit vector is approx (+0.49, -0.87)
        const rightAlign = (dx / len) * 0.49 + (dz / len) * -0.87;
        // Prefer screen-right profile (just like Townscaper!), fallback to screen-left profile
        const score = rightAlign > 0 ? 1.5 + rightAlign : Math.abs(rightAlign);
        if (!bestCantilever || score > bestCantilever.score) {
          bestCantilever = { midId, tipId, score };
        }
      }
    }
  }
  if (bestCantilever) {
    // y=2 sky-corridor: midId braces via diagonal corbels onto tallOrigin's wall; tipId drops tall ladder stilts into water!
    setVoxel(grid, voxels, bestCantilever.midId, 2, palette, 0);
    setVoxel(grid, voxels, bestCantilever.tipId, 2, palette, 0);
  }

  return voxels;
}

function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates a scenic randomized Jiangnan island on the irregular quad grid
 * with a lotus courtyard, curved canal + stone arch bridge, tiered rooftops, and optional water pavilion.
 */
export function createRandomIsland(
  grid: IrregularQuadGrid,
  palette: PaletteId = 'ink',
  seed = Date.now(),
): VoxelGrid {
  const rand = createRng(seed);
  const voxels: VoxelGrid = new Map();

  const interior = grid.quads.filter(
    (q) => q.distFromOrigin < grid.radius * 0.55 && q.edges.every((e) => e.neighborId !== null),
  );
  if (interior.length === 0) return voxels;

  const court = interior[Math.floor(rand() * interior.length)];

  // Enclose courtyard
  const cluster = new Set<number>();
  for (const e of court.edges) {
    if (e.neighborId !== null) {
      setVoxel(grid, voxels, e.neighborId, 0, palette, 0);
      cluster.add(e.neighborId);
    }
  }

  // Organic growth outward from courtyard ring
  const frontier = Array.from(cluster);
  for (let step = 0; step < 9 && frontier.length > 0; step++) {
    const baseId = frontier[Math.floor(rand() * frontier.length)];
    const base = grid.quads[baseId];
    const dirs = base.edges.filter(
      (e) => e.neighborId !== null && e.neighborId !== court.id && !cluster.has(e.neighborId),
    );
    if (dirs.length === 0) continue;
    const pick = dirs[Math.floor(rand() * dirs.length)].neighborId!;
    if (grid.quads[pick].distFromOrigin < grid.radius * 0.78) {
      setVoxel(grid, voxels, pick, 0, palette, 0);
      cluster.add(pick);
      frontier.push(pick);
    }
  }

  // Tiered upper stories (2-4 floors)
  for (const id of cluster) {
    const r = rand();
    if (r > 0.38) {
      setVoxel(grid, voxels, id, 1, palette, 0);
      if (r > 0.72) {
        setVoxel(grid, voxels, id, 2, palette, 0);
        if (r > 0.9) {
          setVoxel(grid, voxels, id, 3, palette, 0);
        }
      }
    }
  }

  // Add a stone arch bridge spanning off the island edge
  for (const id of cluster) {
    const q = grid.quads[id];
    let done = false;
    for (let ei = 0; ei < 4; ei++) {
      const canalId = q.edges[ei].neighborId;
      if (canalId === null || canalId === court.id || hasVoxel(voxels, canalId, 0)) continue;
      const canal = grid.quads[canalId];
      const oppEdge = (q.edges[ei].neighborEdgeIdx + 2) % 4;
      const bankId = canal.edges[oppEdge].neighborId;
      if (bankId !== null && bankId !== court.id) {
        setVoxel(grid, voxels, bankId, 0, palette, 0);
        if (rand() > 0.45) setVoxel(grid, voxels, bankId, 1, palette, 0);
        setVoxel(grid, voxels, canalId, 1, palette, 0);
        done = true;
        break;
      }
    }
    if (done) break;
  }

  // Optionally add an isolated water pavilion (湖心亭) on the outer water ring
  const outerWater = grid.quads.filter(
    (q) =>
      !hasVoxel(voxels, q.id, 0) &&
      !hasVoxel(voxels, q.id, 1) &&
      q.edges.every((e) => e.neighborId === null || !hasVoxel(voxels, e.neighborId, 0)),
  );
  if (outerWater.length > 0 && rand() > 0.3) {
    const pav = outerWater[Math.floor(rand() * outerWater.length)];
    setVoxel(grid, voxels, pav.id, 0, palette, 0);
  }

  return voxels;
}
