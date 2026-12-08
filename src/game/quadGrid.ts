import type { IrregularQuadGrid, QuadCell, QuadEdge, Vec2 } from './types';

/**
 * Deterministic mulberry32 PRNG so every irregular quad grid is reproducible.
 */
function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}_${b}` : `${b}_${a}`;
}

/**
 * Signed 2D cross product (a -> b x a -> c) in XZ plane.
 * Note: In Three.js right-handed XZ (X right, Z down/toward viewer),
 * positive signed area corresponds to CW in standard math XY, CCW viewed from +Y!
 * Specifically: cross2D = (bx - ax)*(cz - az) - (bz - az)*(cx - ax).
 * For triangle (0,0) -> (0,1) -> (1,0): (0)*(0) - (1)*(1) = -1.
 * Viewed from +Y looking down (-Y): +X is right, +Z is down.
 * Standard CCW viewed from +Y: (0,0) -> (0,1) -> (1,1) -> (1,0) has cross2D < 0.
 */
function polySignedAreaXZ(verts: Vec2[], indices: number[]): number {
  let sum = 0;
  for (let i = 0; i < indices.length; i++) {
    const p = verts[indices[i]];
    const q = verts[indices[(i + 1) % indices.length]];
    sum += p.x * q.z - q.x * p.z;
  }
  return sum * 0.5;
}

/**
 * Generates an organic Townscaper-style Irregular Relaxed Quad Grid:
 * 1. Hexagonal equilateral triangle lattice (radius R rings).
 * 2. Random greedy pairing of adjacent triangles into rhombuses.
 * 3. Catmull-Clark midpoint subdivision converting every triangle (3 quads) and rhombus (4 quads) into 100% pure quads.
 * 4. Iterative Laplacian + spring-edge relaxation producing smooth, gentle, non-orthogonal curved water-town quads.
 */
export function generateIrregularQuadGrid(seed = 202605, hexRings = 3, targetEdge = 1.04): IrregularQuadGrid {
  const rand = createRng(seed);

  // 1. Build hex-ring axial lattice points
  const hexVerts: Vec2[] = [];
  const axialToIndex = new Map<string, number>();
  const spacing = targetEdge * 1.84;

  for (let q = -hexRings; q <= hexRings; q++) {
    const rMin = Math.max(-hexRings, -q - hexRings);
    const rMax = Math.min(hexRings, -q + hexRings);
    for (let r = rMin; r <= rMax; r++) {
      const x = spacing * (q + r * 0.5);
      const z = spacing * (r * Math.sqrt(3) * 0.5);
      const idx = hexVerts.length;
      hexVerts.push({ x, z });
      axialToIndex.set(`${q},${r}`, idx);
    }
  }

  // Extract equilateral triangles inside a smooth circular water basin (~78-92 final quads)
  const basinLimit = spacing * (hexRings - 0.35);
  const triangles: Array<[number, number, number]> = [];
  const pushTriIfInside = (a: number, b: number, c: number) => {
    const cx = (hexVerts[a].x + hexVerts[b].x + hexVerts[c].x) / 3;
    const cz = (hexVerts[a].z + hexVerts[b].z + hexVerts[c].z) / 3;
    if (Math.hypot(cx, cz) <= basinLimit) {
      triangles.push([a, b, c]);
    }
  };
  for (let q = -hexRings; q <= hexRings; q++) {
    const rMin = Math.max(-hexRings, -q - hexRings);
    const rMax = Math.min(hexRings, -q + hexRings);
    for (let r = rMin; r <= rMax; r++) {
      const i0 = axialToIndex.get(`${q},${r}`);
      const i1 = axialToIndex.get(`${q + 1},${r}`);
      const i2 = axialToIndex.get(`${q},${r + 1}`);
      const i3 = axialToIndex.get(`${q + 1},${r - 1}`);
      if (i0 !== undefined && i1 !== undefined && i2 !== undefined) {
        pushTriIfInside(i0, i2, i1);
      }
      if (i0 !== undefined && i3 !== undefined && i1 !== undefined) {
        pushTriIfInside(i0, i1, i3);
      }
    }
  }

  // 2. Pair adjacent triangles randomly into quads (Townscaper irregularity engine)
  const edgeToTris = new Map<string, number[]>();
  triangles.forEach((tri, tIdx) => {
    for (let e = 0; e < 3; e++) {
      const k = edgeKey(tri[e], tri[(e + 1) % 3]);
      const arr = edgeToTris.get(k);
      if (arr) arr.push(tIdx);
      else edgeToTris.set(k, [tIdx]);
    }
  });

  const triUsed = new Array<boolean>(triangles.length).fill(false);
  const shuffledTris = triangles.map((_, i) => i);
  for (let i = shuffledTris.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = shuffledTris[i];
    shuffledTris[i] = shuffledTris[j];
    shuffledTris[j] = tmp;
  }

  const coarsePolys: number[][] = [];

  for (const tIdx of shuffledTris) {
    if (triUsed[tIdx]) continue;
    const tri = triangles[tIdx];

    // Collect available adjacent triangles
    const candidates: Array<{ neighbor: number; sharedA: number; sharedB: number }> = [];
    for (let e = 0; e < 3; e++) {
      const a = tri[e];
      const b = tri[(e + 1) % 3];
      const adj = edgeToTris.get(edgeKey(a, b)) ?? [];
      for (const other of adj) {
        if (other !== tIdx && !triUsed[other]) {
          candidates.push({ neighbor: other, sharedA: a, sharedB: b });
        }
      }
    }

    if (candidates.length > 0 && rand() > 0.14) {
      const pick = candidates[Math.floor(rand() * candidates.length)];
      triUsed[tIdx] = true;
      triUsed[pick.neighbor] = true;

      const otherTri = triangles[pick.neighbor];
      const opp1 = tri.find((v) => v !== pick.sharedA && v !== pick.sharedB)!;
      const opp2 = otherTri.find((v) => v !== pick.sharedA && v !== pick.sharedB)!;
      // Ordered quad around perimeter
      const quad = [opp1, pick.sharedA, opp2, pick.sharedB];
      // Normalize winding (CCW viewed from +Y => negative signedAreaXZ)
      if (polySignedAreaXZ(hexVerts, quad) > 0) quad.reverse();
      coarsePolys.push(quad);
    } else {
      triUsed[tIdx] = true;
      const t = [...tri];
      if (polySignedAreaXZ(hexVerts, t) > 0) t.reverse();
      coarsePolys.push(t);
    }
  }

  // 3. Subdivide every coarse triangle (3 quads) & coarse quad (4 quads) into 100% pure quads
  const vertices: Vec2[] = hexVerts.map((v) => ({ x: v.x, z: v.z }));
  const edgeMidCache = new Map<string, number>();

  const getEdgeMid = (a: number, b: number): number => {
    const k = edgeKey(a, b);
    const existing = edgeMidCache.get(k);
    if (existing !== undefined) return existing;
    const va = vertices[a];
    const vb = vertices[b];
    const idx = vertices.length;
    vertices.push({ x: (va.x + vb.x) * 0.5, z: (va.z + vb.z) * 0.5 });
    edgeMidCache.set(k, idx);
    return idx;
  };

  const rawQuads: Array<[number, number, number, number]> = [];

  for (const poly of coarsePolys) {
    const n = poly.length;
    let cx = 0;
    let cz = 0;
    for (const vi of poly) {
      cx += vertices[vi].x;
      cz += vertices[vi].z;
    }
    const centerIdx = vertices.length;
    vertices.push({ x: cx / n, z: cz / n });

    const mids: number[] = [];
    for (let i = 0; i < n; i++) {
      mids.push(getEdgeMid(poly[i], poly[(i + 1) % n]));
    }

    for (let i = 0; i < n; i++) {
      const prevMid = mids[(i + n - 1) % n];
      const corner = poly[i];
      const nextMid = mids[i];
      const q: [number, number, number, number] = [corner, nextMid, centerIdx, prevMid];
      if (polySignedAreaXZ(vertices, q) > 0) {
        q.reverse();
      }
      rawQuads.push(q);
    }
  }

  // 4. Identify boundary vertices & build edge adjacency for relaxation
  const edgeCount = new Map<string, number>();
  const vertNeighbors = Array.from({ length: vertices.length }, () => new Set<number>());

  for (const q of rawQuads) {
    for (let i = 0; i < 4; i++) {
      const a = q[i];
      const b = q[(i + 1) % 4];
      const k = edgeKey(a, b);
      edgeCount.set(k, (edgeCount.get(k) ?? 0) + 1);
      vertNeighbors[a].add(b);
      vertNeighbors[b].add(a);
    }
  }

  const isBoundary = new Array<boolean>(vertices.length).fill(false);
  for (const q of rawQuads) {
    for (let i = 0; i < 4; i++) {
      const a = q[i];
      const b = q[(i + 1) % 4];
      if ((edgeCount.get(edgeKey(a, b)) ?? 0) === 1) {
        isBoundary[a] = true;
        isBoundary[b] = true;
      }
    }
  }

  // Gentle organic relaxation: combines Laplacian smoothing + quad squareness pull
  const maxRadius = hexRings * spacing * 0.94;
  for (let iter = 0; iter < 42; iter++) {
    const forceX = new Float64Array(vertices.length);
    const forceZ = new Float64Array(vertices.length);

    // Quad squareness force (pushes each quad gently toward well-proportioned angles & edge lengths)
    for (const q of rawQuads) {
      let cx = 0;
      let cz = 0;
      for (let i = 0; i < 4; i++) {
        cx += vertices[q[i]].x;
        cz += vertices[q[i]].z;
      }
      cx *= 0.25;
      cz *= 0.25;

      // Compute best-fit rotated square orientation for this quad
      let dirX = 0;
      let dirZ = 0;
      for (let i = 0; i < 4; i++) {
        const dx = vertices[q[i]].x - cx;
        const dz = vertices[q[i]].z - cz;
        // Rotate each corner by -i * 90 deg (in CCW-from-+Y XZ space: +90 deg is (z, -x))
        let rx = dx;
        let rz = dz;
        if (i === 1) {
          rx = -dz;
          rz = dx;
        } else if (i === 2) {
          rx = -dx;
          rz = -dz;
        } else if (i === 3) {
          rx = dz;
          rz = -dx;
        }
        dirX += rx;
        dirZ += rz;
      }
      const len = Math.hypot(dirX, dirZ) || 1;
      const idealR = targetEdge * Math.SQRT1_2;
      dirX = (dirX / len) * idealR;
      dirZ = (dirZ / len) * idealR;

      for (let i = 0; i < 4; i++) {
        let tx = dirX;
        let tz = dirZ;
        if (i === 1) {
          tx = dirZ;
          tz = -dirX;
        } else if (i === 2) {
          tx = -dirX;
          tz = -dirZ;
        } else if (i === 3) {
          tx = -dirZ;
          tz = dirX;
        }
        const vi = q[i];
        forceX[vi] += (cx + tx - vertices[vi].x) * 0.14;
        forceZ[vi] += (cz + tz - vertices[vi].z) * 0.14;
      }
    }

    // Laplacian neighbor averaging for organic flow
    for (let vi = 0; vi < vertices.length; vi++) {
      const nbrs = vertNeighbors[vi];
      if (nbrs.size === 0) continue;
      let ax = 0;
      let az = 0;
      for (const n of nbrs) {
        ax += vertices[n].x;
        az += vertices[n].z;
      }
      ax /= nbrs.size;
      az /= nbrs.size;

      if (!isBoundary[vi]) {
        vertices[vi].x += (ax - vertices[vi].x) * 0.24 + forceX[vi];
        vertices[vi].z += (az - vertices[vi].z) * 0.24 + forceZ[vi];
      } else {
        // Gently round the outer basin contour while preserving natural irregularity
        const vx = vertices[vi].x + forceX[vi] * 0.35;
        const vz = vertices[vi].z + forceZ[vi] * 0.35;
        const curR = Math.hypot(vx, vz) || 1;
        const blendR = curR * 0.92 + maxRadius * 0.08;
        vertices[vi].x = (vx / curR) * blendR;
        vertices[vi].z = (vz / curR) * blendR;
      }
    }
  }

  // 5. Build final QuadCell structures with full edge adjacency & vertex-to-quad lookup
  const halfEdgeLookup = new Map<string, { quadId: number; edgeIdx: number }>();
  const vertexToQuads: number[][] = Array.from({ length: vertices.length }, () => []);

  rawQuads.forEach((q, quadId) => {
    for (let i = 0; i < 4; i++) {
      const a = q[i];
      const b = q[(i + 1) % 4];
      halfEdgeLookup.set(`${a}->${b}`, { quadId, edgeIdx: i });
      vertexToQuads[a].push(quadId);
    }
  });

  const quads: QuadCell[] = rawQuads.map((q, quadId) => {
    const verts: [Vec2, Vec2, Vec2, Vec2] = [
      { ...vertices[q[0]] },
      { ...vertices[q[1]] },
      { ...vertices[q[2]] },
      { ...vertices[q[3]] },
    ];
    const center: Vec2 = {
      x: (verts[0].x + verts[1].x + verts[2].x + verts[3].x) * 0.25,
      z: (verts[0].z + verts[1].z + verts[2].z + verts[3].z) * 0.25,
    };
    const area = Math.abs(polySignedAreaXZ(vertices, q));
    const edges = [0, 1, 2, 3].map((i): QuadEdge => {
      const vA = q[i];
      const vB = q[(i + 1) % 4];
      const rev = halfEdgeLookup.get(`${vB}->${vA}`);
      return {
        neighborId: rev ? rev.quadId : null,
        neighborEdgeIdx: rev ? rev.edgeIdx : -1,
        vA,
        vB,
      };
    }) as [QuadEdge, QuadEdge, QuadEdge, QuadEdge];

    return {
      id: quadId,
      vertIndices: q,
      verts,
      edges,
      center,
      distFromOrigin: Math.hypot(center.x, center.z),
      area,
    };
  });

  return {
    vertices,
    quads,
    vertexToQuads,
    radius: maxRadius,
  };
}

const INFINITE_CELL_SIZE = 1.04;
const INFINITE_CHUNK_CELLS = 16;
export const DEFAULT_INFINITE_GRID_CHUNKS = [
  '-1,-1', '-1,0', '-1,1',
  '0,-1', '0,0', '0,1',
  '1,-1', '1,0', '1,1',
] as const;
const infiniteGridStates = new WeakMap<
  IrregularQuadGrid,
  {
    seed: number;
    chunkKeys: string[];
    chunkSet: Set<string>;
    cells: Map<string, number>;
    vertices: Map<string, number>;
  }
>();

function deterministicJitter(seed: number, x: number, z: number, salt: number): number {
  let value = (seed ^ Math.imul(x, 0x9e3779b1) ^ Math.imul(z, 0x85ebca6b) ^ salt) | 0;
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  value ^= value >>> 16;
  return (value >>> 0) / 4294967296;
}

function cellCoordKey(x: number, z: number): string {
  return `${x},${z}`;
}

function addInfiniteChunk(
  grid: IrregularQuadGrid,
  state: NonNullable<ReturnType<typeof getInfiniteGridState>>,
  chunkX: number,
  chunkZ: number,
): boolean {
  const chunkKey = cellCoordKey(chunkX, chunkZ);
  if (state.chunkSet.has(chunkKey)) return false;

  const getVertex = (x: number, z: number): number => {
    const key = cellCoordKey(x, z);
    const existing = state.vertices.get(key);
    if (existing !== undefined) return existing;

    const jitter = INFINITE_CELL_SIZE * 0.075;
    const vertexId = grid.vertices.length;
    grid.vertices.push({
      x: x * INFINITE_CELL_SIZE + (deterministicJitter(state.seed, x, z, 0x68bc21eb) - 0.5) * jitter,
      z: z * INFINITE_CELL_SIZE + (deterministicJitter(state.seed, x, z, 0x02e5be93) - 0.5) * jitter,
    });
    grid.vertexToQuads.push([]);
    state.vertices.set(key, vertexId);
    return vertexId;
  };

  const startX = chunkX * INFINITE_CHUNK_CELLS;
  const startZ = chunkZ * INFINITE_CHUNK_CELLS;
  const newIds: number[] = [];

  for (let x = startX; x < startX + INFINITE_CHUNK_CELLS; x++) {
    for (let z = startZ; z < startZ + INFINITE_CHUNK_CELLS; z++) {
      const key = cellCoordKey(x, z);
      if (state.cells.has(key)) continue;

      const vertIndices: [number, number, number, number] = [
        getVertex(x, z),
        getVertex(x, z + 1),
        getVertex(x + 1, z + 1),
        getVertex(x + 1, z),
      ];
      const verts = vertIndices.map((index) => ({ ...grid.vertices[index] })) as QuadCell['verts'];
      const center = {
        x: verts.reduce((sum, vertex) => sum + vertex.x, 0) * 0.25,
        z: verts.reduce((sum, vertex) => sum + vertex.z, 0) * 0.25,
      };
      const area = Math.abs(polySignedAreaXZ(grid.vertices, vertIndices));
      const id = grid.quads.length;
      const edges: [QuadEdge, QuadEdge, QuadEdge, QuadEdge] = [0, 1, 2, 3].map((edge) => ({
        neighborId: null,
        neighborEdgeIdx: -1,
        vA: vertIndices[edge],
        vB: vertIndices[(edge + 1) % 4],
      })) as [QuadEdge, QuadEdge, QuadEdge, QuadEdge];

      grid.quads.push({
        id,
        vertIndices,
        verts,
        edges,
        center,
        distFromOrigin: Math.hypot(center.x, center.z),
        area,
      });
      state.cells.set(key, id);
      newIds.push(id);
      for (const vertexId of vertIndices) grid.vertexToQuads[vertexId].push(id);
      grid.radius = Math.max(grid.radius, Math.hypot(center.x, center.z) + INFINITE_CELL_SIZE);
    }
  }

  const neighborOffsets: ReadonlyArray<[number, number, number]> = [
    [-1, 0, 2],
    [0, 1, 3],
    [1, 0, 0],
    [0, -1, 1],
  ];
  for (const id of newIds) {
    const quad = grid.quads[id];
    const [cellX, cellZ] = quadCoordFromCenter(quad.center);
    for (let edgeIdx = 0; edgeIdx < 4; edgeIdx++) {
      const [dx, dz, reverseEdge] = neighborOffsets[edgeIdx];
      const neighborId = state.cells.get(cellCoordKey(cellX + dx, cellZ + dz));
      if (neighborId === undefined) continue;
      quad.edges[edgeIdx].neighborId = neighborId;
      quad.edges[edgeIdx].neighborEdgeIdx = reverseEdge;
      const neighborEdge = grid.quads[neighborId].edges[reverseEdge];
      neighborEdge.neighborId = id;
      neighborEdge.neighborEdgeIdx = edgeIdx;
    }
  }

  state.chunkKeys.push(chunkKey);
  state.chunkSet.add(chunkKey);
  quadSpatialBuckets.delete(grid);
  return true;
}

function quadCoordFromCenter(center: Vec2): [number, number] {
  return [
    Math.floor(center.x / INFINITE_CELL_SIZE),
    Math.floor(center.z / INFINITE_CELL_SIZE),
  ];
}

function getInfiniteGridState(grid: IrregularQuadGrid) {
  return infiniteGridStates.get(grid);
}

export function createInfiniteQuadGrid(
  seed: number,
  chunkKeys?: readonly string[],
): IrregularQuadGrid {
  const grid: IrregularQuadGrid = {
    vertices: [],
    quads: [],
    vertexToQuads: [],
    radius: 0,
  };
  const state = {
    seed,
    chunkKeys: [] as string[],
    chunkSet: new Set<string>(),
    cells: new Map<string, number>(),
    vertices: new Map<string, number>(),
  };
  infiniteGridStates.set(grid, state);

  const chunks = chunkKeys ?? DEFAULT_INFINITE_GRID_CHUNKS;
  for (const key of chunks) {
    const [x, z] = key.split(',').map(Number);
    if (!Number.isInteger(x) || !Number.isInteger(z)) continue;
    addInfiniteChunk(grid, state, x, z);
  }
  return grid;
}

export function ensureInfiniteGridAround(
  grid: IrregularQuadGrid,
  worldX: number,
  worldZ: number,
  radius: number,
): boolean {
  const state = getInfiniteGridState(grid);
  if (!state) return false;

  const chunkWorldSize = INFINITE_CELL_SIZE * INFINITE_CHUNK_CELLS;
  const minChunkX = Math.floor((worldX - radius) / chunkWorldSize);
  const maxChunkX = Math.floor((worldX + radius) / chunkWorldSize);
  const minChunkZ = Math.floor((worldZ - radius) / chunkWorldSize);
  const maxChunkZ = Math.floor((worldZ + radius) / chunkWorldSize);
  let changed = false;
  for (let x = minChunkX; x <= maxChunkX; x++) {
    for (let z = minChunkZ; z <= maxChunkZ; z++) {
      changed = addInfiniteChunk(grid, state, x, z) || changed;
    }
  }
  return changed;
}

export function getInfiniteGridChunkKeys(grid: IrregularQuadGrid): string[] {
  return [...(getInfiniteGridState(grid)?.chunkKeys ?? [])];
}

/**
 * Evaluates a bilinear point inside an irregular quad for (u, v) in [0, 1] x [0, 1] (or slightly extrapolated for overhanging eaves!).
 * Corner mapping:
 *  (0,0) -> verts[0], (1,0) -> verts[1], (1,1) -> verts[2], (0,1) -> verts[3]
 *  Edge 0: v=0 (v0 -> v1), Edge 1: u=1 (v1 -> v2), Edge 2: v=1 (v2 -> v3), Edge 3: u=0 (v3 -> v0)
 */
export function evalQuadUV(quad: QuadCell, u: number, v: number): Vec2 {
  const [p0, p1, p2, p3] = quad.verts;
  const w0 = (1 - u) * (1 - v);
  const w1 = u * (1 - v);
  const w2 = u * v;
  const w3 = (1 - u) * v;
  return {
    x: p0.x * w0 + p1.x * w1 + p2.x * w2 + p3.x * w3,
    z: p0.z * w0 + p1.z * w1 + p2.z * w2 + p3.z * w3,
  };
}

/**
 * Tests whether 2D point (px, pz) lies inside convex CCW-from-+Y quad.
 */
export function pointInQuad(quad: QuadCell, px: number, pz: number): boolean {
  const v = quad.verts;
  // Since quad is CCW viewed from +Y, cross((b-a), (p-a)) <= 0 for all 4 edges
  for (let i = 0; i < 4; i++) {
    const a = v[i];
    const b = v[(i + 1) % 4];
    const cross = (b.x - a.x) * (pz - a.z) - (b.z - a.z) * (px - a.x);
    if (cross > 1e-6) return false;
  }
  return true;
}

const QUAD_BUCKET_SIZE = 1.5;
const quadSpatialBuckets = new WeakMap<IrregularQuadGrid, Map<string, QuadCell[]>>();

/**
 * Finds the irregular quad containing a world point using a spatial hash.
 */
export function findQuadAtPoint(grid: IrregularQuadGrid, px: number, pz: number): QuadCell | null {
  let buckets = quadSpatialBuckets.get(grid);
  if (!buckets) {
    buckets = new Map<string, QuadCell[]>();
    for (const quad of grid.quads) {
      const minX = Math.floor(Math.min(...quad.verts.map((v) => v.x)) / QUAD_BUCKET_SIZE);
      const maxX = Math.floor(Math.max(...quad.verts.map((v) => v.x)) / QUAD_BUCKET_SIZE);
      const minZ = Math.floor(Math.min(...quad.verts.map((v) => v.z)) / QUAD_BUCKET_SIZE);
      const maxZ = Math.floor(Math.max(...quad.verts.map((v) => v.z)) / QUAD_BUCKET_SIZE);
      for (let x = minX; x <= maxX; x++) {
        for (let z = minZ; z <= maxZ; z++) {
          const key = `${x},${z}`;
          const candidates = buckets.get(key);
          if (candidates) candidates.push(quad);
          else buckets.set(key, [quad]);
        }
      }
    }
    quadSpatialBuckets.set(grid, buckets);
  }

  const candidates = buckets.get(
    `${Math.floor(px / QUAD_BUCKET_SIZE)},${Math.floor(pz / QUAD_BUCKET_SIZE)}`,
  );
  if (!candidates) return null;
  for (const q of candidates) {
    if (pointInQuad(q, px, pz)) return q;
  }
  return null;
}

/**
 * Returns the outward 2D unit normal of edge `edgeIdx` (0..3) of a CCW-from-+Y quad.
 */
export function quadEdgeOutwardNormal(quad: QuadCell, edgeIdx: number): Vec2 {
  const a = quad.verts[edgeIdx];
  const b = quad.verts[(edgeIdx + 1) % 4];
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const len = Math.hypot(dx, dz) || 1;
  // For CCW viewed from +Y, interior is to the left in (+X right, +Z down) => outward is (-dz, dx) or (dz, -dx)?
  // Verify with (0,0)->(0,1)->(1,1)->(1,0): edge 0 is (0,0)->(0,1), dx=0, dz=1. Interior is +X (1,0.5). Outward is -X (-1, 0) = (-dz, dx)!
  return { x: -dz / len, z: dx / len };
}
