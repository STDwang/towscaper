import * as THREE from 'three';
import { LAYER_HEIGHT } from '../../../game/gridLogic';
import { evalQuadUV } from '../../../game/quadGrid';
import type {
  CourtyardSpot,
  EvaluatedCell,
  LanternStringProp,
  QuadCell,
  Vec2,
  WillowProp,
} from '../../../game/types';
import type { JiangnanMaterialLibrary } from './materials';

export interface AnimatedKoi {
  group: THREE.Group;
  tail: THREE.Mesh;
  phase: number;
  radius: number;
  speed: number;
  dir: number;
}

export interface AnimatedBoat {
  group: THREE.Group;
  phase: number;
  baseY: number;
}

export interface AnimatedLantern {
  pivot: THREE.Group;
  phase: number;
}

export interface AnimatedWillow {
  frondsGroup: THREE.Group;
  phase: number;
}

export interface BuiltCellObject {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  roofGroup: THREE.Group;
  lanternPivots: AnimatedLantern[];
  boats: AnimatedBoat[];
  disposableGeos: THREE.BufferGeometry[];
}

export interface BuiltCourtyardObject {
  root: THREE.Group;
  koiList: AnimatedKoi[];
}

export interface SharedGeometries {
  unitBox: THREE.BoxGeometry;
  lanternBody: THREE.SphereGeometry;
  lanternCap: THREE.CylinderGeometry;
  pillar: THREE.BoxGeometry;
  lotusPad: THREE.ShapeGeometry;
  lotusPetal: THREE.ConeGeometry;
  boatHull: THREE.ExtrudeGeometry;
  boatCanopy: THREE.CylinderGeometry;
  koiBody: THREE.SphereGeometry;
  koiSpot: THREE.SphereGeometry;
  koiTail: THREE.ConeGeometry;
  finialSphere: THREE.SphereGeometry;
  spireCone: THREE.ConeGeometry;
  dispose: () => void;
}

export function createSharedGeometries(): SharedGeometries {
  const unitBox = new THREE.BoxGeometry(1, 1, 1);

  const lanternBody = new THREE.SphereGeometry(0.056, 10, 8);
  lanternBody.scale(0.86, 1.24, 0.86);

  const lanternCap = new THREE.CylinderGeometry(0.026, 0.03, 0.016, 8);
  const pillar = new THREE.BoxGeometry(0.056, 1, 0.056);

  const padShape = new THREE.Shape();
  const r = 0.165;
  const notch = 0.32;
  padShape.moveTo(0, 0);
  padShape.absarc(0, 0, r, notch, Math.PI * 2 - notch, false);
  padShape.lineTo(0, 0);
  const lotusPad = new THREE.ShapeGeometry(padShape, 18);
  lotusPad.rotateX(-Math.PI / 2);

  const lotusPetal = new THREE.ConeGeometry(0.026, 0.088, 5);
  lotusPetal.translate(0, 0.044, 0);

  // Slender Jiangnan black-awning boat hull (乌篷小舟)
  const hullShape = new THREE.Shape();
  hullShape.moveTo(-0.37, 0.058);
  hullShape.quadraticCurveTo(-0.24, -0.045, 0, -0.052);
  hullShape.quadraticCurveTo(0.24, -0.045, 0.37, 0.058);
  hullShape.quadraticCurveTo(0.22, 0.018, 0, 0.016);
  hullShape.quadraticCurveTo(-0.22, 0.018, -0.37, 0.058);

  const boatHull = new THREE.ExtrudeGeometry(hullShape, {
    depth: 0.2,
    bevelEnabled: true,
    bevelSegments: 2,
    steps: 1,
    bevelSize: 0.012,
    bevelThickness: 0.012,
  });
  boatHull.translate(0, 0, -0.1);

  const boatCanopy = new THREE.CylinderGeometry(0.12, 0.12, 0.32, 14, 1, true, 0, Math.PI);
  boatCanopy.rotateZ(Math.PI / 2);

  const koiBody = new THREE.SphereGeometry(0.042, 10, 8);
  koiBody.scale(0.75, 0.65, 2.35);
  const koiSpot = new THREE.SphereGeometry(0.03, 8, 6);
  const koiTail = new THREE.ConeGeometry(0.028, 0.088, 4);
  koiTail.rotateX(-Math.PI / 2);
  koiTail.scale(0.45, 1.0, 1.0);

  const finialSphere = new THREE.SphereGeometry(0.048, 10, 8);
  finialSphere.scale(0.85, 1.35, 0.85);
  const spireCone = new THREE.ConeGeometry(0.034, 0.26, 8);

  return {
    unitBox,
    lanternBody,
    lanternCap,
    pillar,
    lotusPad,
    lotusPetal,
    boatHull,
    boatCanopy,
    koiBody,
    koiSpot,
    koiTail,
    finialSphere,
    spireCone,
    dispose: () => {
      unitBox.dispose();
      lanternBody.dispose();
      lanternCap.dispose();
      pillar.dispose();
      lotusPad.dispose();
      lotusPetal.dispose();
      boatHull.dispose();
      boatCanopy.dispose();
      koiBody.dispose();
      koiSpot.dispose();
      koiTail.dispose();
      finialSphere.dispose();
      spireCone.dispose();
    },
  };
}

/**
 * Helper to accumulate vertex-colored, UV-mapped triangles into a single BufferGeometry.
 */
class MeshBuilder {
  private positions: number[] = [];
  private uvs: number[] = [];
  private colors: number[] = [];

  public addQuad(
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
    uvA: [number, number],
    uvB: [number, number],
    uvC: [number, number],
    uvD: [number, number],
    colA: [number, number, number],
    colB: [number, number, number],
    colC: [number, number, number],
    colD: [number, number, number],
  ): void {
    // Tri 1: a, b, c
    this.positions.push(...a, ...b, ...c);
    this.uvs.push(...uvA, ...uvB, ...uvC);
    this.colors.push(...colA, ...colB, ...colC);
    // Tri 2: a, c, d
    this.positions.push(...a, ...c, ...d);
    this.uvs.push(...uvA, ...uvC, ...uvD);
    this.colors.push(...colA, ...colC, ...colD);
  }

  public isEmpty(): boolean {
    return this.positions.length === 0;
  }

  public build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geo.computeVertexNormals();
    return geo;
  }
}

function makeTint(ao: number, jitter: number, warmBias = 0): [number, number, number] {
  const r = Math.min(1.06, Math.max(0.35, ao * (1 + jitter * 0.025 + warmBias)));
  const g = Math.min(1.06, Math.max(0.35, ao * (1 + jitter * 0.012)));
  const b = Math.min(1.06, Math.max(0.35, ao * (1 - jitter * 0.022 - warmBias * 0.4)));
  return [r, g, b];
}

function localUV(quad: QuadCell, u: number, v: number): Vec2 {
  const p = evalQuadUV(quad, u, v);
  return { x: p.x - quad.center.x, z: p.z - quad.center.z };
}

function bilinearScalar(c: [number, number, number, number], u: number, v: number): number {
  const uC = Math.max(0, Math.min(1, u));
  const vC = Math.max(0, Math.min(1, v));
  return (
    c[0] * (1 - uC) * (1 - vC) +
    c[1] * uC * (1 - vC) +
    c[2] * uC * vC +
    c[3] * (1 - uC) * vC
  );
}

function makeBox(
  geo: THREE.BoxGeometry,
  mat: THREE.Material,
  sx: number,
  sy: number,
  sz: number,
  x: number,
  y: number,
  z: number,
  castShadow = true,
  receiveShadow = true,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.scale.set(sx, sy, sz);
  m.position.set(x, y, z);
  m.castShadow = castShadow;
  m.receiveShadow = receiveShadow;
  return m;
}

/**
 * Adds crisp hand-inked architectural pen outlines (钢笔淡彩勾线) around major geometry creases.
 */
function addInkOutline(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  inkMat: THREE.LineBasicMaterial,
  disposableGeos: THREE.BufferGeometry[],
  thresholdAngle = 28,
): void {
  const edgesGeo = new THREE.EdgesGeometry(geo, thresholdAngle);
  disposableGeos.push(edgesGeo);
  const lines = new THREE.LineSegments(edgesGeo, inkMat);
  lines.renderOrder = 2;
  parent.add(lines);
}

/**
 * Adds Townscaper-inspired physical structural engineering beneath EVERY elevated unsupported block:
 * - Solid dark charred-timber / forged-iron under-floor soffit slab & edge perimeter girders
 * - `corbel`: Diagonal 45° timber/iron cantilever brackets (挑梁牛腿) anchored cleanly into adjacent lower walls
 * - `stilt`: Tall multi-bay Jiangnan Stilt Trestle Tower (吊脚楼高脚木铁架) dropping all the way down to water/lower roof
 *   with ladder cross-bracing beams, corner knee-braces, and circular white waterline foam ripple collars!
 */
function addStructuralSupport(
  cell: EvaluatedCell,
  bodyGroup: THREE.Group,
  wCorners: Vec2[],
  geos: SharedGeometries,
  mats: JiangnanMaterialLibrary,
  disposableGeos: THREE.BufferGeometry[],
): void {
  if (cell.supportMode === 'solid') return;

  const quad = cell.quad;
  const iron = mats.stiltIron;

  // 1. Solid dark timber/iron under-floor soffit plate (y = -0.055 .. 0.0) so bottom never looks hollow
  const soffitBuilder = new MeshBuilder();
  const sCol: [number, number, number] = [0.72, 0.74, 0.78];
  soffitBuilder.addQuad(
    [wCorners[0].x, -0.055, wCorners[0].z],
    [wCorners[3].x, -0.055, wCorners[3].z],
    [wCorners[2].x, -0.055, wCorners[2].z],
    [wCorners[1].x, -0.055, wCorners[1].z],
    [0, 0],
    [0, 1],
    [1, 1],
    [1, 0],
    sCol,
    sCol,
    sCol,
    sCol,
  );
  // Perimeter fascia rim around underside slab
  for (let ei = 0; ei < 4; ei++) {
    const a = wCorners[ei];
    const b = wCorners[(ei + 1) % 4];
    soffitBuilder.addQuad(
      [a.x, -0.055, a.z],
      [b.x, -0.055, b.z],
      [b.x, 0.005, b.z],
      [a.x, 0.005, a.z],
      [0, 0],
      [1, 0],
      [1, 0.2],
      [0, 0.2],
      sCol,
      sCol,
      sCol,
      sCol,
    );
  }
  const soffitGeo = soffitBuilder.build();
  disposableGeos.push(soffitGeo);
  const soffitMesh = new THREE.Mesh(soffitGeo, iron);
  soffitMesh.castShadow = true;
  soffitMesh.receiveShadow = true;
  bodyGroup.add(soffitMesh);
  addInkOutline(bodyGroup, soffitGeo, mats.inkLine, disposableGeos, 32);

  // Helper to place a dark forged-iron / timber structural beam between any two 3D points
  const addBeam = (p1: THREE.Vector3, p2: THREE.Vector3, thickness: number) => {
    const len = p1.distanceTo(p2);
    if (len < 0.04) return;
    const beam = makeBox(geos.unitBox, iron, thickness, thickness, len, 0, 0, 0, true, true);
    beam.position.copy(p1).add(p2).multiplyScalar(0.5);
    beam.lookAt(p2);
    bodyGroup.add(beam);
  };

  // 2. Corbel Mode: Heavy diagonal cantilever brackets anchoring into adjacent lower-story walls (y - 1)
  if (cell.supportMode === 'corbel') {
    for (let ei = 0; ei < 4; ei++) {
      if (!cell.corbelEdges[ei]) continue;
      // Edge `ei` touches a solid wall at y-1. Anchor two sturdy diagonal struts from the opposite corners back to this wall!
      const wallA = wCorners[ei];
      const wallB = wCorners[(ei + 1) % 4];
      const farB = wCorners[(ei + 2) % 4];
      const farA = wCorners[(ei + 3) % 4];

      // Longitudinal bottom girder beams running out from the supporting wall
      const pWallA = new THREE.Vector3(wallA.x, -0.04, wallA.z);
      const pWallB = new THREE.Vector3(wallB.x, -0.04, wallB.z);
      const pFarA = new THREE.Vector3(farA.x * 0.88 + wallA.x * 0.12, -0.04, farA.z * 0.88 + wallA.z * 0.12);
      const pFarB = new THREE.Vector3(farB.x * 0.88 + wallB.x * 0.12, -0.04, farB.z * 0.88 + wallB.z * 0.12);

      // Lower anchor points braced against the supporting neighbor's lower wall
      const anchorA = new THREE.Vector3(wallA.x, -0.58, wallA.z);
      const anchorB = new THREE.Vector3(wallB.x, -0.58, wallB.z);

      // Vertical wall mounting posts + heavy diagonal knee braces (挑梁牛腿)
      addBeam(pWallA, anchorA, 0.072);
      addBeam(pWallB, anchorB, 0.072);
      addBeam(anchorA, pFarA, 0.068);
      addBeam(anchorB, pFarB, 0.068);
      addBeam(pWallA, pFarA, 0.065);
      addBeam(pWallB, pFarB, 0.065);

      // Horizontal tie bar between the two diagonal corbels for architectural polish
      const midA = anchorA.clone().lerp(pFarA, 0.45);
      const midB = anchorB.clone().lerp(pFarB, 0.45);
      addBeam(midA, midB, 0.048);
    }
    return;
  }

  // 3. Stilt Mode: Tall multi-bay Jiangnan Stilt Trestle Tower (吊脚楼高脚架) plunging down into water/roof!
  const dropDist = cell.stiltDropLayers * LAYER_HEIGHT + (cell.stiltReachesWater ? 0.24 : 0.02);
  const footY = -dropDist;
  const stiltCorners = [
    localUV(quad, 0.11, 0.11),
    localUV(quad, 0.89, 0.11),
    localUV(quad, 0.89, 0.89),
    localUV(quad, 0.11, 0.89),
  ];

  // Determine which corner legs to drop (drop all 4 corners if standalone tip, or at least exposed outer legs)
  const postRadius = 0.064;
  const activeCorner: boolean[] = [true, true, true, true];
  // If connected on 2 adjacent edges, skip only the innermost shared corner to keep trestles airy & crisp
  for (let ci = 0; ci < 4; ci++) {
    const prevE = (ci + 3) % 4;
    if (cell.connected[ci] && cell.connected[prevE]) {
      activeCorner[ci] = false;
    }
  }
  // Safety guarantee: always drop at least 2 legs
  if (activeCorner.filter(Boolean).length < 2) {
    activeCorner[0] = true;
    activeCorner[1] = true;
    activeCorner[2] = true;
    activeCorner[3] = true;
  }

  // Vertical tall tapered posts + waterline circular white foam ripple collars!
  const waterLocalY = -cell.voxel.y * LAYER_HEIGHT + 0.02;
  const ripplePlaneGeo = new THREE.PlaneGeometry(0.42, 0.42);
  ripplePlaneGeo.rotateX(-Math.PI / 2);
  let rippleUsed = false;

  for (let ci = 0; ci < 4; ci++) {
    if (!activeCorner[ci]) continue;
    const c = stiltCorners[ci];
    const topP = new THREE.Vector3(c.x, -0.02, c.z);
    const botP = new THREE.Vector3(c.x, footY, c.z);
    addBeam(topP, botP, postRadius);

    // Subtle forged-iron footing collar at the waterline + concentric white foam ripple ring!
    if (cell.stiltReachesWater) {
      const collar = makeBox(geos.unitBox, iron, 0.095, 0.08, 0.095, c.x, waterLocalY + 0.01, c.z, false, false);
      bodyGroup.add(collar);

      const ripple = new THREE.Mesh(ripplePlaneGeo, mats.stiltRipple);
      ripple.position.set(c.x, waterLocalY, c.z);
      ripple.renderOrder = 3;
      bodyGroup.add(ripple);
      rippleUsed = true;
    }
  }
  if (rippleUsed) {
    disposableGeos.push(ripplePlaneGeo);
  } else {
    ripplePlaneGeo.dispose();
  }

  // Horizontal ladder cross-bracing rungs (横梁穿枋) every LAYER_HEIGHT down the stilt tower!
  const rungCount = Math.max(1, cell.stiltDropLayers);
  for (let ei = 0; ei < 4; ei++) {
    const iA = ei;
    const iB = (ei + 1) % 4;
    if (!activeCorner[iA] || !activeCorner[iB]) continue;
    // Only brace outer exposed faces (or all 4 if standalone stilt tower) so ladder silhouette stays crisp
    const isExposedFace = !cell.connected[ei];
    if (!isExposedFace && cell.connected.filter(Boolean).length > 1) continue;

    const a = stiltCorners[iA];
    const b = stiltCorners[iB];

    // Upper diagonal arched knee-braces (雀替斜撑) right under the cantilevered floor!
    const topMid = new THREE.Vector3((a.x + b.x) * 0.5, -0.04, (a.z + b.z) * 0.5);
    const kneeA = new THREE.Vector3(a.x, -0.34, a.z);
    const kneeB = new THREE.Vector3(b.x, -0.34, b.z);
    addBeam(kneeA, topMid, 0.046);
    addBeam(kneeB, topMid, 0.046);

    // Ladder cross-beams spaced cleanly at each story interval down to just above the water
    for (let r = 1; r <= rungCount; r++) {
      const ry = -r * LAYER_HEIGHT + 0.16;
      if (ry <= footY + 0.18) continue;
      addBeam(new THREE.Vector3(a.x, ry, a.z), new THREE.Vector3(b.x, ry, b.z), 0.052);
    }
  }
}

function createHangingLantern(
  geos: SharedGeometries,
  mats: JiangnanMaterialLibrary,
  cordLen = 0.085,
  scale = 1,
): THREE.Group {
  const pivot = new THREE.Group();
  pivot.add(makeBox(geos.unitBox, mats.cordDark, 0.009, cordLen, 0.009, 0, -cordLen / 2, 0, false, false));

  const body = new THREE.Mesh(geos.lanternBody, mats.lantern);
  body.scale.multiplyScalar(scale);
  body.position.set(0, -cordLen - 0.056 * scale, 0);
  pivot.add(body);

  const topCap = new THREE.Mesh(geos.lanternCap, mats.cordDark);
  topCap.scale.setScalar(scale);
  topCap.position.set(0, -cordLen - 0.006, 0);
  pivot.add(topCap);

  const botCap = new THREE.Mesh(geos.lanternCap, mats.cordDark);
  botCap.scale.setScalar(scale * 0.9);
  botCap.position.set(0, -cordLen - 0.112 * scale, 0);
  pivot.add(botCap);

  return pivot;
}

/**
 * Adds a recessed wooden lattice window + optional hanging lantern oriented flush to an irregular quad edge.
 */
function addEdgeWindow(
  parent: THREE.Group,
  geos: SharedGeometries,
  mats: JiangnanMaterialLibrary,
  woodMat: THREE.Material,
  pA: Vec2,
  pB: Vec2,
  centerY: number,
  withLantern: boolean,
): void {
  const dx = pB.x - pA.x;
  const dz = pB.z - pA.z;
  const edgeLen = Math.hypot(dx, dz);
  if (edgeLen < 0.45) return;

  const midX = (pA.x + pB.x) * 0.5;
  const midZ = (pA.z + pB.z) * 0.5;
  // Outward normal for CCW-from-+Y edge A->B is (-dz, dx)
  const nx = -dz / edgeLen;
  const nz = dx / edgeLen;
  const yaw = Math.atan2(nx, nz);

  const winGroup = new THREE.Group();
  winGroup.position.set(midX + nx * 0.008, centerY, midZ + nz * 0.008);
  winGroup.rotation.y = yaw;

  const w = Math.min(0.42, edgeLen * 0.44);
  const h = 0.34;
  const frameT = 0.025;
  const depth = 0.032;

  winGroup.add(makeBox(geos.unitBox, mats.windowPaper, w - 0.028, h - 0.028, 0.014, 0, 0, 0.004, false, false));
  winGroup.add(makeBox(geos.unitBox, woodMat, w, frameT, depth, 0, h / 2, 0.012, true, true));
  winGroup.add(makeBox(geos.unitBox, woodMat, w + 0.03, frameT * 1.15, depth * 1.25, 0, -h / 2, 0.014, true, true));
  winGroup.add(makeBox(geos.unitBox, woodMat, frameT, h, depth, -w / 2, 0, 0.012, true, true));
  winGroup.add(makeBox(geos.unitBox, woodMat, frameT, h, depth, w / 2, 0, 0.012, true, true));

  // Fine Jiangnan lattice muntin grid
  winGroup.add(makeBox(geos.unitBox, woodMat, 0.014, h - 0.03, 0.02, -w * 0.17, 0, 0.013, false, false));
  winGroup.add(makeBox(geos.unitBox, woodMat, 0.014, h - 0.03, 0.02, w * 0.17, 0, 0.013, false, false));
  winGroup.add(makeBox(geos.unitBox, woodMat, w - 0.03, 0.014, 0.02, 0, h * 0.16, 0.013, false, false));
  winGroup.add(makeBox(geos.unitBox, woodMat, w - 0.03, 0.014, 0.02, 0, -h * 0.16, 0.013, false, false));

  if (withLantern && edgeLen > 0.65) {
    const lx = Math.min(w * 0.64, edgeLen * 0.34);
    winGroup.add(makeBox(geos.unitBox, woodMat, 0.022, 0.022, 0.13, lx, h * 0.68, 0.06, false, false));
    const lantern = createHangingLantern(geos, mats, 0.04, 0.92);
    lantern.position.set(lx, h * 0.68, 0.115);
    winGroup.add(lantern);
  }

  parent.add(winGroup);
}

function addEdgeDoor(
  parent: THREE.Group,
  geos: SharedGeometries,
  woodMat: THREE.Material,
  pA: Vec2,
  pB: Vec2,
  bottomY: number,
): void {
  const dx = pB.x - pA.x;
  const dz = pB.z - pA.z;
  const edgeLen = Math.hypot(dx, dz);
  if (edgeLen < 0.62) return;

  const nx = -dz / edgeLen;
  const nz = dx / edgeLen;
  const door = new THREE.Group();
  door.position.set((pA.x + pB.x) * 0.5 + nx * 0.014, bottomY + 0.29, (pA.z + pB.z) * 0.5 + nz * 0.014);
  door.rotation.y = Math.atan2(nx, nz);

  const width = Math.min(0.28, edgeLen * 0.32);
  const height = 0.58;
  door.add(makeBox(geos.unitBox, woodMat, width, height, 0.026, 0, 0, 0));
  door.add(makeBox(geos.unitBox, woodMat, width + 0.055, 0.035, 0.045, 0, height / 2, 0.006));
  door.add(makeBox(geos.unitBox, woodMat, 0.025, height + 0.025, 0.04, -width / 2, 0, 0.008));
  door.add(makeBox(geos.unitBox, woodMat, 0.025, height + 0.025, 0.04, width / 2, 0, 0.008));
  door.add(makeBox(geos.unitBox, woodMat, 0.025, height - 0.045, 0.032, 0, 0, 0.018, false, false));
  door.add(makeBox(geos.unitBox, woodMat, width + 0.12, 0.045, 0.09, 0, -height / 2 - 0.04, 0.025));
  parent.add(door);
}

/**
 * Adds a stepped Jiangnan horse-head wall (阶梯状马头墙) oriented flush along an irregular exposed edge.
 */
function addEdgeHorseHeadWall(
  parent: THREE.Group,
  geos: SharedGeometries,
  mats: JiangnanMaterialLibrary,
  wallMat: THREE.Material,
  tileMat: THREE.Material,
  pA: Vec2,
  pB: Vec2,
  baseY: number,
): void {
  const dx = pB.x - pA.x;
  const dz = pB.z - pA.z;
  const edgeLen = Math.hypot(dx, dz);
  if (edgeLen < 0.5) return;

  const midX = (pA.x + pB.x) * 0.5;
  const midZ = (pA.z + pB.z) * 0.5;
  const nx = -dz / edgeLen;
  const nz = dx / edgeLen;
  const yaw = Math.atan2(nx, nz);

  const g = new THREE.Group();
  g.position.set(midX - nx * 0.025, baseY, midZ - nz * 0.025);
  g.rotation.y = yaw;

  const thickness = 0.068;
  const tiers = [
    { w: edgeLen * 0.94, h: 0.14, y: 0.07 },
    { w: edgeLen * 0.64, h: 0.18, y: 0.19 },
    { w: edgeLen * 0.34, h: 0.15, y: 0.32 },
  ];

  for (const t of tiers) {
    g.add(makeBox(geos.unitBox, wallMat, t.w, t.h, thickness, 0, t.y, 0, true, true));
    const capY = t.y + t.h / 2 + 0.015;
    g.add(makeBox(geos.unitBox, tileMat, t.w + 0.045, 0.03, thickness + 0.045, 0, capY, 0, true, true));
    g.add(
      makeBox(geos.unitBox, mats.edgeHighlight, t.w + 0.05, 0.008, thickness + 0.048, 0, capY + 0.018, 0, false, false),
    );
  }
  parent.add(g);
}

/**
 * Generates a curved concave Chinese sweeping roof (江南反宇飞檐) directly in bilinear quad (u, v) space
 * that seamlessly merges with connected neighbor roofs along connected edges and sweeps into upturned eaves on exposed edges!
 */
function buildConnectedCurvedRoof(
  cell: EvaluatedCell,
  baseY: number,
  mats: JiangnanMaterialLibrary,
  geos: SharedGeometries,
  disposableGeos: THREE.BufferGeometry[],
): THREE.Group {
  const roofGroup = new THREE.Group();
  const quad = cell.quad;
  const pal = mats.palettes[cell.voxel.palette];
  const roofStyle = pal.roofStyle ?? 'swept';
  const [c0, c1, c2, c3] = cell.connected;

  // Overhang outward (+0.16) on exposed edges, flush (0.0) on connected edges so roofs fuse seamlessly!
  const uMin = c3 ? 0.0 : -0.16;
  const uMax = c1 ? 1.0 : 1.16;
  const vMin = c0 ? 0.0 : -0.16;
  const vMax = c2 ? 1.0 : 1.16;

  const ridgeH = roofStyle === 'awning' ? 0.25 : roofStyle === 'hip' ? 0.31 : 0.36;
  const eaveDrop = roofStyle === 'awning' ? 0.012 : -0.025;

  // Determine whether this cell reads as a crisp Jiangnan gable-roof wing (with stepped horse-head walls)
  // vs. a continuous merged courtyard/hall hip roof!
  const connectedCount = (c0 ? 1 : 0) + (c1 ? 1 : 0) + (c2 ? 1 : 0) + (c3 ? 1 : 0);
  const isRidgeAlongU = cell.ridgePair === 0;
  // Gable ends are edges perpendicular to the ridge (edges 1 & 3 if ridge along U; edges 0 & 2 if ridge along V)
  const gableEdgeA = isRidgeAlongU ? 1 : 0;
  const gableEdgeB = isRidgeAlongU ? 3 : 2;
  const eaveEdgeA = isRidgeAlongU ? 0 : 1;
  const eaveEdgeB = isRidgeAlongU ? 2 : 3;
  // Use pure gable profile with horse-head walls on standalone houses or linear wings (where eave sides are open)
  const useGableProfile =
    roofStyle === 'gable' ||
    (roofStyle !== 'hip' &&
      (connectedCount === 0 || (!cell.connected[eaveEdgeA] && !cell.connected[eaveEdgeB])));

  // Evaluates curved Jiangnan roof height h(u, v) with concave catenary sag & upturned flying corners!
  const evalRoofY = (u: number, v: number): { y: number; ao: number } => {
    const distFromV0 = c0 ? 1.0 : Math.max(0, Math.min(1, (v - vMin) / (0.5 - vMin)));
    const distFromV1 = c2 ? 1.0 : Math.max(0, Math.min(1, (vMax - v) / (vMax - 0.5)));
    const distFromU0 = c3 ? 1.0 : Math.max(0, Math.min(1, (u - uMin) / (0.5 - uMin)));
    const distFromU1 = c1 ? 1.0 : Math.max(0, Math.min(1, (uMax - u) / (uMax - 0.5)));

    const tV = Math.min(distFromV0, distFromV1);
    const tU = Math.min(distFromU0, distFromU1);

    let ridgeProfile: number;
    if (useGableProfile) {
      // Crisp Jiangnan double-slope gable roof meeting stepped horse-head walls cleanly at both ends!
      ridgeProfile = isRidgeAlongU ? tV : tU;
    } else {
      // Multi-wing connected courtyard/hall: smooth sweeping hipped/valley roof fusion
      ridgeProfile = Math.min(tU, tV);
      const spine = Math.max(tU, tV) * 0.24;
      ridgeProfile = Math.min(1, ridgeProfile * 0.88 + spine);
    }

    // Concave Chinese catenary roof curve (反宇曲线)
    const exponent =
      roofStyle === 'awning' ? 1.0 : roofStyle === 'gable' ? 0.92 : roofStyle === 'hip' ? 1.68 : 1.42;
    const curved = Math.pow(Math.max(0, ridgeProfile), exponent);
    let y = baseY + eaveDrop + (ridgeH - eaveDrop) * curved;

    // Flying upturned eaves (飞檐翘角) at exposed outer corners
    const uOut = (!c3 && u < 0.08 ? (0.08 - u) / 0.24 : 0) + (!c1 && u > 0.92 ? (u - 0.92) / 0.24 : 0);
    const vOut = (!c0 && v < 0.08 ? (0.08 - v) / 0.24 : 0) + (!c2 && v > 0.92 ? (v - 0.92) / 0.24 : 0);
    const cornerKick = Math.min(1, uOut * vOut) * 0.068;
    y += cornerKick;

    const ao = 0.78 + curved * 0.24 + cornerKick * 0.8;
    return { y, ao };
  };

  const segs = 4;
  const builder = new MeshBuilder();
  const topGrid: Array<Array<{ x: number; y: number; z: number; u: number; v: number; ao: number }>> = [];

  for (let iu = 0; iu <= segs; iu++) {
    const row: Array<{ x: number; y: number; z: number; u: number; v: number; ao: number }> = [];
    const u = uMin + ((uMax - uMin) * iu) / segs;
    for (let iv = 0; iv <= segs; iv++) {
      const v = vMin + ((vMax - vMin) * iv) / segs;
      const pt = localUV(quad, u, v);
      const { y, ao } = evalRoofY(u, v);
      row.push({ x: pt.x, y, z: pt.z, u, v, ao });
    }
    topGrid.push(row);
  }

  for (let iu = 0; iu < segs; iu++) {
    for (let iv = 0; iv < segs; iv++) {
      const p00 = topGrid[iu][iv];
      const p10 = topGrid[iu + 1][iv];
      const p11 = topGrid[iu + 1][iv + 1];
      const p01 = topGrid[iu][iv + 1];

      builder.addQuad(
        [p00.x, p00.y, p00.z],
        [p10.x, p10.y, p10.z],
        [p11.x, p11.y, p11.z],
        [p01.x, p01.y, p01.z],
        [p00.u * 1.4, p00.v * 1.4],
        [p10.u * 1.4, p10.v * 1.4],
        [p11.u * 1.4, p11.v * 1.4],
        [p01.u * 1.4, p01.v * 1.4],
        makeTint(p00.ao, cell.tintJitter),
        makeTint(p10.ao, cell.tintJitter),
        makeTint(p11.ao, cell.tintJitter),
        makeTint(p01.ao, cell.tintJitter),
      );
    }
  }

  const lipH = 0.044;
  const addEdgeLip = (pts: Array<{ x: number; y: number; z: number }>) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const dark: [number, number, number] = [0.62, 0.64, 0.68];
      builder.addQuad(
        [a.x, a.y - lipH, a.z],
        [b.x, b.y - lipH, b.z],
        [b.x, b.y, b.z],
        [a.x, a.y, a.z],
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
        dark,
        dark,
        dark,
        dark,
      );
    }
  };
  if (!c0) addEdgeLip(topGrid.map((r) => r[0]));
  if (!c1) addEdgeLip(topGrid[segs]);
  if (!c2) addEdgeLip([...topGrid].reverse().map((r) => r[segs]));
  if (!c3) addEdgeLip([...topGrid[0]].reverse());

  const roofGeo = builder.build();
  disposableGeos.push(roofGeo);
  const roofMesh = new THREE.Mesh(roofGeo, pal.roofPrimaryAo);
  roofMesh.castShadow = true;
  roofMesh.receiveShadow = true;
  roofGroup.add(roofMesh);
  addInkOutline(roofGroup, roofGeo, mats.inkLine, disposableGeos, 24);

  // Add crisp central main ridge beam (正脊) + 1px warm-white highlight crest
  const midU = segs / 2;
  const midV = segs / 2;
  const ridgePts = isRidgeAlongU
    ? [topGrid[0][midV], topGrid[midU][midV], topGrid[segs][midV]]
    : [topGrid[midU][0], topGrid[midU][midV], topGrid[midU][segs]];

  for (let i = 0; i < ridgePts.length - 1; i++) {
    const a = ridgePts[i];
    const b = ridgePts[i + 1];
    const segLen = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    if (segLen < 0.08) continue;
    const beam = makeBox(geos.unitBox, pal.roofSecondary, 0.058, 0.044, segLen, 0, 0, 0, true, true);
    beam.position.set((a.x + b.x) * 0.5, (a.y + b.y) * 0.5 + 0.015, (a.z + b.z) * 0.5);
    beam.lookAt(b.x, b.y + 0.015, b.z);
    roofGroup.add(beam);

    const hi = makeBox(geos.unitBox, mats.edgeHighlight, 0.024, 0.01, segLen + 0.01, 0, 0, 0, false, false);
    hi.position.set((a.x + b.x) * 0.5, (a.y + b.y) * 0.5 + 0.04, (a.z + b.z) * 0.5);
    hi.lookAt(b.x, b.y + 0.04, b.z);
    roofGroup.add(hi);
  }

  // Add authentic stepped Jiangnan horse-head walls (阶梯状马头墙) ONLY on true exposed gable ends!
  if (useGableProfile) {
    const localCorners = [0, 1, 2, 3].map((i) => ({
      x: quad.verts[i].x - quad.center.x,
      z: quad.verts[i].z - quad.center.z,
    }));
    for (const ei of [gableEdgeA, gableEdgeB]) {
      if (!cell.connected[ei]) {
        const pA = localCorners[ei];
        const pB = localCorners[(ei + 1) % 4];
        addEdgeHorseHeadWall(roofGroup, geos, mats, pal.wall, pal.roofSecondary, pA, pB, baseY - 0.01);
      }
    }
  }

  return roofGroup;
}

/**
 * Builds a seamlessly connected Jiangnan residence on an irregular quad cell,
 * featuring wet-stone waterline plinth, animated shoreline foam, AO-baked walls,
 * wooden lattice windows, hanging lanterns, and merged curved sweeping roofs.
 */
export function buildResidenceCell(
  cell: EvaluatedCell,
  geos: SharedGeometries,
  mats: JiangnanMaterialLibrary,
): BuiltCellObject {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  const roofGroup = new THREE.Group();
  root.add(bodyGroup);
  root.add(roofGroup);

  const disposableGeos: THREE.BufferGeometry[] = [];
  const quad = cell.quad;
  const pal = mats.palettes[cell.voxel.palette];
  const [c0, c1, c2, c3] = cell.connected;

  // Wall footprint: flush (0..1) on connected edges, softly inset (0.04) on exposed edges for stepped foundation reveal
  const u0 = c3 ? 0.0 : 0.04;
  const u1 = c1 ? 1.0 : 0.96;
  const v0 = c0 ? 0.0 : 0.04;
  const v1 = c2 ? 1.0 : 0.96;

  const wCorners = [
    localUV(quad, u0, v0),
    localUV(quad, u1, v0),
    localUV(quad, u1, v1),
    localUV(quad, u0, v1),
  ];

  // 1. Ground Plinth (青石台基) with Wet Waterline Darkening + Dynamic Shoreline Foam Ribbon
  const wallBottom = cell.isGround ? 0.16 : 0.0;
  if (cell.isGround) {
    const pU0 = c3 ? 0.0 : -0.025;
    const pU1 = c1 ? 1.0 : 1.025;
    const pV0 = c0 ? 0.0 : -0.025;
    const pV1 = c2 ? 1.0 : 1.025;
    const pCorners = [
      localUV(quad, pU0, pV0),
      localUV(quad, pU1, pV0),
      localUV(quad, pU1, pV1),
      localUV(quad, pU0, pV1),
    ];

    const stoneBuilder = new MeshBuilder();
    const foamBuilder = new MeshBuilder();
    const outerRippleBuilder = new MeshBuilder();

    // Top stone terrace cap
    stoneBuilder.addQuad(
      [pCorners[0].x, wallBottom, pCorners[0].z],
      [pCorners[1].x, wallBottom, pCorners[1].z],
      [pCorners[2].x, wallBottom, pCorners[2].z],
      [pCorners[3].x, wallBottom, pCorners[3].z],
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      makeTint(cell.bottomCornerAo[0] * 0.96, cell.tintJitter),
      makeTint(cell.bottomCornerAo[1] * 0.96, cell.tintJitter),
      makeTint(cell.bottomCornerAo[2] * 0.96, cell.tintJitter),
      makeTint(cell.bottomCornerAo[3] * 0.96, cell.tintJitter),
    );

    // Exposed bluestone embankments dipping below water with damp waterline gradient
    for (let ei = 0; ei < 4; ei++) {
      if (cell.connected[ei]) continue;
      const a = pCorners[ei];
      const b = pCorners[(ei + 1) % 4];
      const wetColA = makeTint(cell.bottomCornerAo[ei] * 0.62, 0, -0.04);
      const wetColB = makeTint(cell.bottomCornerAo[(ei + 1) % 4] * 0.62, 0, -0.04);
      const dryColA = makeTint(cell.bottomCornerAo[ei] * 0.98, cell.tintJitter);
      const dryColB = makeTint(cell.bottomCornerAo[(ei + 1) % 4] * 0.98, cell.tintJitter);

      // Single continuous UV 0..1 stone masonry wall dipping below water so ashlar courses & bottom moss align cleanly
      stoneBuilder.addQuad(
        [a.x, -0.22, a.z],
        [b.x, -0.22, b.z],
        [b.x, wallBottom, b.z],
        [a.x, wallBottom, a.z],
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
        wetColA,
        wetColB,
        dryColB,
        dryColA,
      );

      // Double-ring painterly shoreline foam + soft outer ripple wave hugging the seawall (like Townscaper!)
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz) || 1;
      const nx = -dz / len;
      const nz = dx / len;
      const fw = 0.088;
      const fy = 0.018;
      foamBuilder.addQuad(
        [a.x, fy, a.z],
        [b.x, fy, b.z],
        [b.x + nx * fw, fy, b.z + nz * fw],
        [a.x + nx * fw, fy, a.z + nz * fw],
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
        [1, 1, 1],
        [1, 1, 1],
        [1, 1, 1],
        [1, 1, 1],
      );
      const rIn = 0.14;
      const rOut = 0.21;
      outerRippleBuilder.addQuad(
        [a.x + nx * rIn, fy - 0.002, a.z + nz * rIn],
        [b.x + nx * rIn, fy - 0.002, b.z + nz * rIn],
        [b.x + nx * rOut, fy - 0.002, b.z + nz * rOut],
        [a.x + nx * rOut, fy - 0.002, a.z + nz * rOut],
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
        [1, 1, 1],
        [1, 1, 1],
        [1, 1, 1],
        [1, 1, 1],
      );
    }

    const stoneGeo = stoneBuilder.build();
    disposableGeos.push(stoneGeo);
    const stoneMesh = new THREE.Mesh(stoneGeo, pal.stoneAo);
    stoneMesh.castShadow = true;
    stoneMesh.receiveShadow = true;
    bodyGroup.add(stoneMesh);
    addInkOutline(bodyGroup, stoneGeo, mats.inkLine, disposableGeos, 30);

    if (!foamBuilder.isEmpty()) {
      const foamGeo = foamBuilder.build();
      disposableGeos.push(foamGeo);
      const foamMesh = new THREE.Mesh(foamGeo, mats.shoreFoam);
      foamMesh.renderOrder = 3;
      bodyGroup.add(foamMesh);
    }
    if (!outerRippleBuilder.isEmpty()) {
      const outerGeo = outerRippleBuilder.build();
      disposableGeos.push(outerGeo);
      const outerMesh = new THREE.Mesh(outerGeo, mats.shoreRippleOuter);
      outerMesh.renderOrder = 3;
      bodyGroup.add(outerMesh);
    }
  } else if (cell.supportMode !== 'solid') {
    // Elevated cantilevered / sky-gallery cell -> attach physical corbel brackets or tall water stilt tower!
    addStructuralSupport(cell, bodyGroup, wCorners, geos, mats, disposableGeos);
  }

  // 2. Seamless Connected Xuan-Paper Walls (only on exposed faces!) + Baked Topological Corner AO
  const wallBuilder = new MeshBuilder();
  const wallTop = LAYER_HEIGHT;
  const wallHeight = wallTop - wallBottom;
  const wallMidY = wallBottom + wallHeight * 0.5;
  let lanternPlaced = false;
  const exposedEdges = cell.connected.reduce<number[]>((edges, connected, index) => {
    if (!connected) edges.push(index);
    return edges;
  }, []);
  const doorEdge =
    cell.voxel.y === 1 && cell.voxel.quadId % 5 === 0 && exposedEdges.length > 0
      ? exposedEdges[cell.voxel.quadId % exposedEdges.length]
      : -1;

  for (let ei = 0; ei < 4; ei++) {
    if (cell.connected[ei]) continue;
    const iA = ei;
    const iB = (ei + 1) % 4;
    const a = wCorners[iA];
    const b = wCorners[iB];

    // Bake soft eave-under-shadow + corner AO into wall vertices
    const eaveAoFactor = cell.hasRoof ? 0.78 : 0.86;
    const cBotA = makeTint(cell.bottomCornerAo[iA] * 0.94, cell.tintJitter, 0.01);
    const cBotB = makeTint(cell.bottomCornerAo[iB] * 0.94, cell.tintJitter, 0.01);
    const cTopA = makeTint(cell.topCornerAo[iA] * eaveAoFactor, cell.tintJitter, 0.01);
    const cTopB = makeTint(cell.topCornerAo[iB] * eaveAoFactor, cell.tintJitter, 0.01);

    wallBuilder.addQuad(
      [a.x, wallBottom, a.z],
      [b.x, wallBottom, b.z],
      [b.x, wallTop, b.z],
      [a.x, wallTop, a.z],
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      cBotA,
      cBotB,
      cTopB,
      cTopA,
    );

    // Warm horizontal timber lintel beam along exposed eave line
    const segLen = Math.hypot(b.x - a.x, b.z - a.z);
    const lintel = makeBox(geos.unitBox, pal.wood, 0.042, 0.046, segLen + 0.03, 0, 0, 0, true, true);
    lintel.position.set((a.x + b.x) * 0.5, wallTop - 0.025, (a.z + b.z) * 0.5);
    lintel.lookAt(b.x, wallTop - 0.025, b.z);
    bodyGroup.add(lintel);

    // Recessed wooden lattice window + hanging vermilion lantern
    const wantLantern =
      ei !== doorEdge &&
      !lanternPlaced &&
      (ei === 0 || ei === 1 || cell.voxel.quadId % 2 === 0);
    if (ei === doorEdge) {
      addEdgeDoor(bodyGroup, geos, pal.wood, a, b, wallBottom);
    } else {
      addEdgeWindow(bodyGroup, geos, mats, pal.wood, a, b, wallMidY + 0.01, wantLantern);
    }
    if (wantLantern) lanternPlaced = true;
  }

  // Exposed wooden corner columns (only at outer corners where at least one adjacent edge is exposed)
  for (let ci = 0; ci < 4; ci++) {
    const prevEdge = (ci + 3) % 4;
    if (cell.connected[ci] && cell.connected[prevEdge]) continue;
    const col = new THREE.Mesh(geos.pillar, pal.wood);
    col.scale.set(1, wallHeight, 1);
    col.position.set(wCorners[ci].x, wallMidY, wCorners[ci].z);
    col.castShadow = true;
    col.receiveShadow = true;
    bodyGroup.add(col);
  }

  // Top ceiling closure plate if mid-story (prevents seeing inside from above)
  if (!cell.hasRoof) {
    wallBuilder.addQuad(
      [wCorners[0].x, wallTop, wCorners[0].z],
      [wCorners[1].x, wallTop, wCorners[1].z],
      [wCorners[2].x, wallTop, wCorners[2].z],
      [wCorners[3].x, wallTop, wCorners[3].z],
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      [0.8, 0.8, 0.8],
      [0.8, 0.8, 0.8],
      [0.8, 0.8, 0.8],
      [0.8, 0.8, 0.8],
    );
  }

  if (!wallBuilder.isEmpty()) {
    const wallGeo = wallBuilder.build();
    disposableGeos.push(wallGeo);
    const wallMesh = new THREE.Mesh(wallGeo, pal.wallAo);
    wallMesh.castShadow = true;
    wallMesh.receiveShadow = true;
    bodyGroup.add(wallMesh);
    addInkOutline(bodyGroup, wallGeo, mats.inkLine, disposableGeos, 32);
  }

  // 3. Connected Sweeping Curved Roof OR Mid-Story Cantilevered Waist Eave (腰檐)
  if (cell.hasRoof) {
    const curvedRoof = buildConnectedCurvedRoof(cell, wallTop, mats, geos, disposableGeos);
    roofGroup.add(curvedRoof);
  } else {
    // Cantilevered dark-tile waist eave on exposed mid-story edges
    for (let ei = 0; ei < 4; ei++) {
      if (cell.connected[ei]) continue;
      const a = wCorners[ei];
      const b = wCorners[(ei + 1) % 4];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz) || 1;
      const nx = -dz / len;
      const nz = dx / len;
      const eave = makeBox(geos.unitBox, pal.roofSecondary, 0.12, 0.038, len + 0.1, 0, 0, 0, true, true);
      eave.position.set((a.x + b.x) * 0.5 + nx * 0.045, wallTop - 0.015, (a.z + b.z) * 0.5 + nz * 0.045);
      eave.lookAt(b.x + nx * 0.045, wallTop - 0.015, b.z + nz * 0.045);
      roofGroup.add(eave);

      const trim = makeBox(geos.unitBox, mats.edgeHighlight, 0.02, 0.008, len + 0.1, 0, 0, 0, false, false);
      trim.position.set((a.x + b.x) * 0.5 + nx * 0.095, wallTop + 0.006, (a.z + b.z) * 0.5 + nz * 0.095);
      trim.lookAt(b.x + nx * 0.095, wallTop + 0.006, b.z + nz * 0.095);
      roofGroup.add(trim);
    }
  }

  return { root, bodyGroup, roofGroup, lanternPivots: [], boats: [], disposableGeos };
}

/**
 * Wonder 1: 《烟雨断桥》 — Organic bilinear-mapped bluestone semicircular arch bridge
 * + openwork carved stone balustrades + bridge-crown lanterns docking flush onto irregular quad banks!
 */
export function buildBridgeCell(
  cell: EvaluatedCell,
  geos: SharedGeometries,
  mats: JiangnanMaterialLibrary,
): BuiltCellObject {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  const roofGroup = new THREE.Group();
  root.add(bodyGroup);
  root.add(roofGroup);

  const disposableGeos: THREE.BufferGeometry[] = [];
  const quad = cell.quad;
  const spanPair = cell.bridgeSpanPair ?? 0;

  // Map (s in [0,1] along bridge span, w in [0,1] across bridge width) to quad (u, v)
  const evalSpan = (s: number, w: number): Vec2 => {
    const ww = 0.14 + w * 0.72; // Bridge deck occupies central 72% width for graceful slender look
    const ss = -0.05 + s * 1.1; // Slight tuck into abutment banks so zero seam gaps
    return spanPair === 0 ? localUV(quad, ww, ss) : localUV(quad, ss, ww);
  };

  // Arch profile functions (relative to y = 1 layer origin, where water is at y = -LAYER_HEIGHT)
  const deckY = (s: number) => 0.04 + Math.sin(s * Math.PI) * 0.2;
  const archUnderY = (s: number) => {
    const t = Math.abs(s - 0.5) * 2; // 0 at center crown, 1 at bank piers
    if (t >= 0.74) return -LAYER_HEIGHT - 0.16; // Submerged stone pier feet
    const u = t / 0.74;
    const archCurve = Math.sqrt(Math.max(0, 1 - u * u));
    return -LAYER_HEIGHT + 0.04 + archCurve * 0.72;
  };

  const stoneBuilder = new MeshBuilder();
  const segs = 10;

  for (let i = 0; i < segs; i++) {
    const s0 = i / segs;
    const s1 = (i + 1) / segs;
    const top0 = deckY(s0);
    const top1 = deckY(s1);
    const bot0 = archUnderY(s0);
    const bot1 = archUnderY(s1);

    const L0 = evalSpan(s0, 0);
    const R0 = evalSpan(s0, 1);
    const L1 = evalSpan(s1, 0);
    const R1 = evalSpan(s1, 1);

    const topCol: [number, number, number] = [0.98, 0.98, 0.97];
    const botCol0: [number, number, number] = bot0 < -LAYER_HEIGHT + 0.08 ? [0.54, 0.57, 0.59] : [0.72, 0.75, 0.78];
    const botCol1: [number, number, number] = bot1 < -LAYER_HEIGHT + 0.08 ? [0.54, 0.57, 0.59] : [0.72, 0.75, 0.78];

    // Top deck surface (oriented upward)
    stoneBuilder.addQuad(
      [L0.x, top0, L0.z],
      [R0.x, top0, R0.z],
      [R1.x, top1, R1.z],
      [L1.x, top1, L1.z],
      [0, s0],
      [1, s0],
      [1, s1],
      [0, s1],
      topCol,
      topCol,
      topCol,
      topCol,
    );

    // Curved arch underside vault
    stoneBuilder.addQuad(
      [L0.x, bot0, L0.z],
      [L1.x, bot1, L1.z],
      [R1.x, bot1, R1.z],
      [R0.x, bot0, R0.z],
      [0, s0],
      [0, s1],
      [1, s1],
      [1, s0],
      botCol0,
      botCol1,
      botCol1,
      botCol0,
    );

    // Both carved stone side arch spandrels (L and R flanks)
    stoneBuilder.addQuad(
      [L0.x, bot0, L0.z],
      [L0.x, top0, L0.z],
      [L1.x, top1, L1.z],
      [L1.x, bot1, L1.z],
      [s0, 0],
      [s0, 1],
      [s1, 1],
      [s1, 0],
      botCol0,
      topCol,
      topCol,
      botCol1,
    );
    stoneBuilder.addQuad(
      [R0.x, bot0, R0.z],
      [R1.x, bot1, R1.z],
      [R1.x, top1, R1.z],
      [R0.x, top0, R0.z],
      [s0, 0],
      [s1, 0],
      [s1, 1],
      [s0, 1],
      botCol0,
      botCol1,
      topCol,
      topCol,
    );
  }

  const archGeo = stoneBuilder.build();
  disposableGeos.push(archGeo);
  const archMesh = new THREE.Mesh(archGeo, mats.bridgeStoneAo);
  archMesh.castShadow = true;
  archMesh.receiveShadow = true;
  bodyGroup.add(archMesh);
  addInkOutline(bodyGroup, archGeo, mats.inkLine, disposableGeos, 26);

  // Openwork carved stone balustrades (镂空石栏杆) on both flanks (w = 0.04 & w = 0.96)
  const postS = [0.06, 0.28, 0.5, 0.72, 0.94];
  for (const wSide of [0.04, 0.96]) {
    const pts = postS.map((s) => {
      const p = evalSpan(s, wSide);
      return { x: p.x, y: deckY(s), z: p.z, s };
    });

    for (const p of pts) {
      // Carved stone post + lotus finial cap
      roofGroup.add(makeBox(geos.unitBox, mats.bridgeTrim, 0.052, 0.22, 0.052, p.x, p.y + 0.11, p.z, true, true));
      roofGroup.add(makeBox(geos.unitBox, mats.bridgeTrim, 0.068, 0.026, 0.068, p.x, p.y + 0.225, p.z, true, true));
      roofGroup.add(makeBox(geos.unitBox, mats.edgeHighlight, 0.036, 0.018, 0.036, p.x, p.y + 0.246, p.z, false, false));
    }

    // Sloped handrails & openwork center mullions
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
      const mx = (a.x + b.x) * 0.5;
      const my = (a.y + b.y) * 0.5;
      const mz = (a.z + b.z) * 0.5;

      const rail = makeBox(geos.unitBox, mats.bridgeTrim, 0.042, 0.032, len, mx, my + 0.175, mz, true, true);
      rail.lookAt(b.x, b.y + 0.175, b.z);
      roofGroup.add(rail);

      const hi = makeBox(geos.unitBox, mats.edgeHighlight, 0.028, 0.008, len, mx, my + 0.195, mz, false, false);
      hi.lookAt(b.x, b.y + 0.195, b.z);
      roofGroup.add(hi);

      const sill = makeBox(geos.unitBox, mats.bridgeStone, 0.038, 0.024, len, mx, my + 0.042, mz, true, true);
      sill.lookAt(b.x, b.y + 0.042, b.z);
      roofGroup.add(sill);

      roofGroup.add(makeBox(geos.unitBox, mats.bridgeTrim, 0.024, 0.11, 0.024, mx, my + 0.105, mz, true, false));
    }

    // Warm miniature bridge-crown lantern glowing softly at night
    const crown = pts[2];
    const bLantern = new THREE.Mesh(geos.lanternBody, mats.lantern);
    bLantern.scale.setScalar(0.58);
    bLantern.position.set(crown.x, crown.y + 0.27, crown.z);
    roofGroup.add(bLantern);
  }

  return { root, bodyGroup, roofGroup, lanternPivots: [], boats: [], disposableGeos };
}

/**
 * Helper: builds a graceful concave upturned pyramidal Chinese spire roof directly over a quad!
 */
function buildCurvedSpireRoof(
  quad: QuadCell,
  pal: JiangnanMaterialLibrary['palettes'][keyof JiangnanMaterialLibrary['palettes']],
  mats: JiangnanMaterialLibrary,
  geos: SharedGeometries,
  baseY: number,
  overhang: number,
  height: number,
  topInset: number,
  disposableGeos: THREE.BufferGeometry[],
): { group: THREE.Group; cornerTips: Array<{ x: number; y: number; z: number }> } {
  const group = new THREE.Group();
  const builder = new MeshBuilder();
  const segs = 4;
  const uMin = -overhang;
  const uMax = 1 + overhang;

  const evalPt = (u: number, v: number) => {
    const pt = localUV(quad, u, v);
    const dEdge = Math.min(u - uMin, uMax - u, v - uMin, uMax - v) / (0.5 - uMin);
    const clamped = Math.max(0, Math.min(1, dEdge));
    // Concave catenary pyramidal spire profile
    const t = topInset > 0 ? Math.min(1, clamped / (1 - topInset)) : clamped;
    const curved = Math.pow(t, 1.38);

    // Sweeping upturned flying corner eaves
    const uOut = Math.max(0, (0.08 - u) / (0.08 - uMin), (u - 0.92) / (uMax - 0.92));
    const vOut = Math.max(0, (0.08 - v) / (0.08 - uMin), (v - 0.92) / (uMax - 0.92));
    const cornerLift = Math.min(1, uOut * vOut) * 0.085;

    return {
      x: pt.x,
      y: baseY + curved * height + cornerLift,
      z: pt.z,
      u,
      v,
      ao: 0.78 + curved * 0.24 + cornerLift * 0.9,
    };
  };

  const gridPts: Array<Array<ReturnType<typeof evalPt>>> = [];
  for (let iu = 0; iu <= segs; iu++) {
    const row: Array<ReturnType<typeof evalPt>> = [];
    const u = uMin + ((uMax - uMin) * iu) / segs;
    for (let iv = 0; iv <= segs; iv++) {
      const v = uMin + ((uMax - uMin) * iv) / segs;
      row.push(evalPt(u, v));
    }
    gridPts.push(row);
  }

  for (let iu = 0; iu < segs; iu++) {
    for (let iv = 0; iv < segs; iv++) {
      const p00 = gridPts[iu][iv];
      const p10 = gridPts[iu + 1][iv];
      const p11 = gridPts[iu + 1][iv + 1];
      const p01 = gridPts[iu][iv + 1];
      builder.addQuad(
        [p00.x, p00.y, p00.z],
        [p10.x, p10.y, p10.z],
        [p11.x, p11.y, p11.z],
        [p01.x, p01.y, p01.z],
        [p00.u * 1.4, p00.v * 1.4],
        [p10.u * 1.4, p10.v * 1.4],
        [p11.u * 1.4, p11.v * 1.4],
        [p01.u * 1.4, p01.v * 1.4],
        makeTint(p00.ao, 0),
        makeTint(p10.ao, 0),
        makeTint(p11.ao, 0),
        makeTint(p01.ao, 0),
      );
    }
  }

  const geo = builder.build();
  disposableGeos.push(geo);
  const mesh = new THREE.Mesh(geo, pal.roofPrimaryAo);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  addInkOutline(group, geo, mats.inkLine, disposableGeos, 24);

  // Crisp 1px warm-white hip highlight ridges running from the 4 upturned corners to apex
  const apex = gridPts[segs / 2][segs / 2];
  const corners = [gridPts[0][0], gridPts[segs][0], gridPts[segs][segs], gridPts[0][segs]];
  for (const c of corners) {
    const len = Math.hypot(apex.x - c.x, apex.y - c.y, apex.z - c.z);
    const hip = makeBox(geos.unitBox, mats.edgeHighlight, 0.016, 0.012, len, 0, 0, 0, false, false);
    hip.position.set((c.x + apex.x) * 0.5, (c.y + apex.y) * 0.5 + 0.012, (c.z + apex.z) * 0.5);
    hip.lookAt(apex.x, apex.y + 0.012, apex.z);
    group.add(hip);
  }

  return { group, cornerTips: corners };
}

/**
 * Wonder 3: 《摘星楼》 — Multi-eaved curved upturned pagoda crown + 4 swaying hanging vermilion lanterns.
 */
export function buildPagodaCell(
  cell: EvaluatedCell,
  geos: SharedGeometries,
  mats: JiangnanMaterialLibrary,
): BuiltCellObject {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  const roofGroup = new THREE.Group();
  root.add(bodyGroup);
  root.add(roofGroup);

  const disposableGeos: THREE.BufferGeometry[] = [];
  const lanternPivots: AnimatedLantern[] = [];
  const quad = cell.quad;
  const pal = mats.palettes[cell.voxel.palette];

  // Veranda platform in quad space
  const deckCorners = [
    localUV(quad, 0.03, 0.03),
    localUV(quad, 0.97, 0.03),
    localUV(quad, 0.97, 0.97),
    localUV(quad, 0.03, 0.97),
  ];
  const deckBuilder = new MeshBuilder();
  deckBuilder.addQuad(
    [deckCorners[0].x, 0.07, deckCorners[0].z],
    [deckCorners[1].x, 0.07, deckCorners[1].z],
    [deckCorners[2].x, 0.07, deckCorners[2].z],
    [deckCorners[3].x, 0.07, deckCorners[3].z],
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
    [0.9, 0.9, 0.9],
    [0.9, 0.9, 0.9],
    [0.9, 0.9, 0.9],
    [0.9, 0.9, 0.9],
  );
  const deckGeo = deckBuilder.build();
  disposableGeos.push(deckGeo);
  const deckMesh = new THREE.Mesh(deckGeo, pal.stoneAo);
  deckMesh.castShadow = true;
  deckMesh.receiveShadow = true;
  bodyGroup.add(deckMesh);

  // Vermilion perimeter veranda railings
  for (let ei = 0; ei < 4; ei++) {
    const a = deckCorners[ei];
    const b = deckCorners[(ei + 1) % 4];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const rail = makeBox(geos.unitBox, mats.lantern, 0.025, 0.025, len, (a.x + b.x) * 0.5, 0.22, (a.z + b.z) * 0.5, true, false);
    rail.lookAt(b.x, 0.22, b.z);
    bodyGroup.add(rail);
  }

  // Recessed pavilion core chamber with glowing lattice windows on all 4 irregular faces
  const coreCorners = [
    localUV(quad, 0.16, 0.16),
    localUV(quad, 0.84, 0.16),
    localUV(quad, 0.84, 0.84),
    localUV(quad, 0.16, 0.84),
  ];
  const coreBuilder = new MeshBuilder();
  for (let ei = 0; ei < 4; ei++) {
    const a = coreCorners[ei];
    const b = coreCorners[(ei + 1) % 4];
    coreBuilder.addQuad(
      [a.x, 0.07, a.z],
      [b.x, 0.07, b.z],
      [b.x, 0.64, b.z],
      [a.x, 0.64, a.z],
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      [0.95, 0.95, 0.95],
      [0.95, 0.95, 0.95],
      [0.78, 0.78, 0.82],
      [0.78, 0.78, 0.82],
    );
    addEdgeWindow(bodyGroup, geos, mats, pal.wood, a, b, 0.38, false);
  }
  const coreGeo = coreBuilder.build();
  disposableGeos.push(coreGeo);
  const coreMesh = new THREE.Mesh(coreGeo, pal.wallAo);
  coreMesh.castShadow = true;
  coreMesh.receiveShadow = true;
  bodyGroup.add(coreMesh);

  // Tier 1: Broad sweeping curved pagoda skirt roof (下层重檐)
  const tier1 = buildCurvedSpireRoof(quad, pal, mats, geos, 0.61, 0.22, 0.34, 0.35, disposableGeos);
  roofGroup.add(tier1.group);

  // Upper clerestory lantern chamber (二层楼阁)
  const upperH = 0.28;
  roofGroup.add(makeBox(geos.unitBox, pal.wall, 0.44, upperH, 0.44, 0, 1.02, 0, true, true));
  roofGroup.add(makeBox(geos.unitBox, mats.windowPaper, 0.46, 0.15, 0.28, 0, 1.02, 0, false, false));
  roofGroup.add(makeBox(geos.unitBox, mats.windowPaper, 0.28, 0.15, 0.46, 0, 1.02, 0, false, false));

  // Tier 2: Upper curved sweeping spire roof (上层重檐)
  const tier2 = buildCurvedSpireRoof(quad, pal, mats, geos, 1.15, 0.02, 0.36, 0, disposableGeos);
  roofGroup.add(tier2.group);

  // Brass spire finial (宝刹)
  roofGroup.add(makeBox(geos.unitBox, mats.brassFinial, 0.075, 0.06, 0.075, 0, 1.54, 0, true, false));
  const spire = new THREE.Mesh(geos.spireCone, mats.brassFinial);
  spire.position.set(0, 1.69, 0);
  spire.castShadow = true;
  roofGroup.add(spire);

  // Four gently swaying hanging red lanterns suspended from Tier 1's four upturned corners!
  tier1.cornerTips.forEach((tip, i) => {
    const pivot = createHangingLantern(geos, mats, 0.09, 0.94);
    pivot.position.set(tip.x, tip.y - 0.015, tip.z);
    roofGroup.add(pivot);
    lanternPivots.push({ pivot, phase: i * 1.45 + cell.voxel.quadId * 0.7 });
  });

  return { root, bodyGroup, roofGroup, lanternPivots, boats: [], disposableGeos };
}

/**
 * Wonder 4: 《湖心亭》 — Curved four-corner pyramidal spire blue-tile waterside pavilion
 * + shoreline foam + moored swaying black-awning boat (乌篷小舟).
 */
export function buildPavilionCell(
  cell: EvaluatedCell,
  geos: SharedGeometries,
  mats: JiangnanMaterialLibrary,
): BuiltCellObject {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  const roofGroup = new THREE.Group();
  root.add(bodyGroup);
  root.add(roofGroup);

  const disposableGeos: THREE.BufferGeometry[] = [];
  const lanternPivots: AnimatedLantern[] = [];
  const boats: AnimatedBoat[] = [];
  const quad = cell.quad;
  const pal = mats.palettes[cell.voxel.palette];

  // Beveled irregular bluestone terrace island with wet waterline & shoreline foam
  const pCorners = [
    localUV(quad, 0.02, 0.02),
    localUV(quad, 0.98, 0.02),
    localUV(quad, 0.98, 0.98),
    localUV(quad, 0.02, 0.98),
  ];
  const stoneBuilder = new MeshBuilder();
  const foamBuilder = new MeshBuilder();

  stoneBuilder.addQuad(
    [pCorners[0].x, 0.16, pCorners[0].z],
    [pCorners[1].x, 0.16, pCorners[1].z],
    [pCorners[2].x, 0.16, pCorners[2].z],
    [pCorners[3].x, 0.16, pCorners[3].z],
    [0, 0],
    [1, 0],
    [1, 1],
    [0, 1],
    [0.95, 0.95, 0.95],
    [0.95, 0.95, 0.95],
    [0.95, 0.95, 0.95],
    [0.95, 0.95, 0.95],
  );
  for (let ei = 0; ei < 4; ei++) {
    const a = pCorners[ei];
    const b = pCorners[(ei + 1) % 4];
    const wet: [number, number, number] = [0.54, 0.57, 0.59];
    const dry: [number, number, number] = [0.95, 0.95, 0.95];
    stoneBuilder.addQuad(
      [a.x, -0.22, a.z],
      [b.x, -0.22, b.z],
      [b.x, 0.16, b.z],
      [a.x, 0.16, a.z],
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      wet,
      wet,
      dry,
      dry,
    );

    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len;
    const nz = dx / len;
    foamBuilder.addQuad(
      [a.x, 0.018, a.z],
      [b.x, 0.018, b.z],
      [b.x + nx * 0.095, 0.018, b.z + nz * 0.095],
      [a.x + nx * 0.095, 0.018, a.z + nz * 0.095],
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      [1, 1, 1],
      [1, 1, 1],
      [1, 1, 1],
      [1, 1, 1],
    );
  }
  const stoneGeo = stoneBuilder.build();
  disposableGeos.push(stoneGeo);
  const stoneMesh = new THREE.Mesh(stoneGeo, pal.stoneAo);
  stoneMesh.castShadow = true;
  stoneMesh.receiveShadow = true;
  bodyGroup.add(stoneMesh);

  const foamGeo = foamBuilder.build();
  disposableGeos.push(foamGeo);
  const foamMesh = new THREE.Mesh(foamGeo, mats.shoreFoam);
  foamMesh.renderOrder = 3;
  bodyGroup.add(foamMesh);

  // 4 slender warm wooden pavilion pillars + leaning benches (美人靠)
  const pilCorners = [
    localUV(quad, 0.16, 0.16),
    localUV(quad, 0.84, 0.16),
    localUV(quad, 0.84, 0.84),
    localUV(quad, 0.16, 0.84),
  ];
  for (const p of pilCorners) {
    const col = new THREE.Mesh(geos.pillar, pal.wood);
    col.scale.set(0.95, 0.64, 0.95);
    col.position.set(p.x, 0.48, p.z);
    col.castShadow = true;
    col.receiveShadow = true;
    bodyGroup.add(col);
  }

  for (let ei = 0; ei < 4; ei++) {
    const a = pilCorners[ei];
    const b = pilCorners[(ei + 1) % 4];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const beam = makeBox(geos.unitBox, pal.wood, 0.052, 0.055, len + 0.05, (a.x + b.x) * 0.5, 0.79, (a.z + b.z) * 0.5, true, true);
    beam.lookAt(b.x, 0.79, b.z);
    bodyGroup.add(beam);

    // Leave side 0 open for boat landing; add Jiangnan bench railings on sides 1,2,3
    if (ei > 0) {
      const bench = makeBox(geos.unitBox, pal.wood, 0.1, 0.036, len * 0.92, (a.x + b.x) * 0.5, 0.27, (a.z + b.z) * 0.5, true, true);
      bench.lookAt(b.x, 0.27, b.z);
      bodyGroup.add(bench);
      const backRail = makeBox(geos.unitBox, pal.wood, 0.028, 0.026, len * 0.94, (a.x + b.x) * 0.5, 0.39, (a.z + b.z) * 0.5, true, false);
      backRail.lookAt(b.x, 0.39, b.z);
      bodyGroup.add(backRail);
    }
  }

  // Central hanging pavilion lantern
  const centerLantern = createHangingLantern(geos, mats, 0.08, 0.92);
  centerLantern.position.set(0, 0.78, 0);
  roofGroup.add(centerLantern);
  lanternPivots.push({ pivot: centerLantern, phase: cell.voxel.quadId * 1.1 });

  // Graceful curved four-corner pyramidal spire blue-tile roof (四角攒尖飞檐凉亭)
  const spireRoof = buildCurvedSpireRoof(quad, pal, mats, geos, 0.8, 0.18, 0.44, 0, disposableGeos);
  roofGroup.add(spireRoof.group);

  const finial = new THREE.Mesh(geos.finialSphere, mats.brassFinial);
  finial.position.set(0, 1.28, 0);
  finial.castShadow = true;
  roofGroup.add(finial);

  // Moored Black-Awning Jiangnan Boat (乌篷小舟) gently rocking on the adjacent water!
  const boatAnchor = cell.boatAnchor ?? { x: quad.center.x + 0.85, z: quad.center.z, yaw: 0.2 };
  const boatGroup = new THREE.Group();
  boatGroup.position.set(boatAnchor.x - quad.center.x, 0.03, boatAnchor.z - quad.center.z);
  boatGroup.rotation.y = boatAnchor.yaw;

  const hull = new THREE.Mesh(geos.boatHull, mats.boatWood);
  hull.castShadow = true;
  hull.receiveShadow = true;
  boatGroup.add(hull);

  const canopy = new THREE.Mesh(geos.boatCanopy, mats.boatAwning);
  canopy.position.set(-0.02, 0.025, 0);
  canopy.castShadow = true;
  canopy.receiveShadow = true;
  boatGroup.add(canopy);

  boatGroup.add(makeBox(geos.unitBox, mats.edgeHighlight, 0.32, 0.009, 0.014, -0.02, 0.148, 0, false, false));

  // Sculling oar
  const oar = makeBox(geos.unitBox, pal.wood, 0.44, 0.014, 0.022, -0.26, 0.055, 0.09, false, false);
  oar.rotation.y = -0.35;
  oar.rotation.z = 0.12;
  boatGroup.add(oar);

  // Glowing miniature boat prow fishing lantern
  boatGroup.add(makeBox(geos.unitBox, mats.boatWood, 0.014, 0.12, 0.014, 0.29, 0.09, 0, false, false));
  const prowLantern = new THREE.Mesh(geos.lanternBody, mats.lantern);
  prowLantern.scale.setScalar(0.54);
  prowLantern.position.set(0.29, 0.155, 0);
  boatGroup.add(prowLantern);

  bodyGroup.add(boatGroup);
  boats.push({ group: boatGroup, phase: cell.voxel.quadId * 1.7, baseY: 0.03 });

  return { root, bodyGroup, roofGroup, lanternPivots, boats, disposableGeos };
}

/**
 * Wonder 2: 《曲径通幽》 — Layered floating lotus leaves, pink-white lotus blooms,
 * and 2 red-white koi swimming gracefully inside the organic irregular courtyard pond.
 */
export function buildCourtyardWonder(
  spot: CourtyardSpot,
  geos: SharedGeometries,
  mats: JiangnanMaterialLibrary,
): BuiltCourtyardObject {
  const root = new THREE.Group();
  const koiList: AnimatedKoi[] = [];
  const quad = spot.quad;
  const seed = (quad.id * 7) % 13;

  const padUVs = [
    { u: 0.28, v: 0.3, s: 1.05, y: 0.026, rot: 0.4, dark: false },
    { u: 0.72, v: 0.34, s: 0.9, y: 0.03, rot: 2.1, dark: true },
    { u: 0.32, v: 0.72, s: 0.94, y: 0.028, rot: 4.0, dark: true },
    { u: 0.68, v: 0.7, s: 1.08, y: 0.034, rot: 5.2, dark: false },
    { u: 0.5, v: 0.24, s: 0.74, y: 0.024, rot: 1.2, dark: false },
    { u: 0.24, v: 0.52, s: 0.74, y: 0.032, rot: 3.1, dark: false },
    { u: 0.55, v: 0.54, s: 0.68, y: 0.042, rot: 0.9, dark: true },
  ];

  padUVs.forEach((p, idx) => {
    const pos = localUV(quad, p.u, p.v);
    const pad = new THREE.Mesh(geos.lotusPad, p.dark ? mats.lotusLeafDark : mats.lotusLeaf);
    pad.scale.setScalar(p.s);
    pad.position.set(pos.x, p.y, pos.z);
    pad.rotation.y = p.rot + seed * 0.3;
    pad.rotation.x = Math.sin(idx * 1.7) * 0.05;
    pad.receiveShadow = true;
    root.add(pad);
  });

  const buildLotus = (u: number, v: number, fy: number, scale: number) => {
    const pos = localUV(quad, u, v);
    const flower = new THREE.Group();
    flower.position.set(pos.x, fy, pos.z);
    flower.scale.setScalar(scale);

    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const petal = new THREE.Mesh(geos.lotusPetal, mats.lotusPetalOuter);
      petal.rotation.order = 'YXZ';
      petal.rotation.y = a;
      petal.rotation.x = 0.88;
      flower.add(petal);
    }
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + 0.32;
      const petal = new THREE.Mesh(geos.lotusPetal, mats.lotusPetalInner);
      petal.scale.setScalar(0.82);
      petal.rotation.order = 'YXZ';
      petal.rotation.y = a;
      petal.rotation.x = 0.45;
      flower.add(petal);
    }
    const center = new THREE.Mesh(geos.koiSpot, mats.lotusCenter);
    center.scale.setScalar(0.85);
    center.position.y = 0.025;
    flower.add(center);

    root.add(flower);
  };

  buildLotus(0.3, 0.32, 0.046, 1.32);
  buildLotus(0.68, 0.68, 0.048, 1.15);

  const buildKoi = (phase: number, radius: number, speed: number, dir: number) => {
    const koiGroup = new THREE.Group();
    koiGroup.add(new THREE.Mesh(geos.koiBody, mats.koiWhite));

    const headSpot = new THREE.Mesh(geos.koiSpot, mats.koiRed);
    headSpot.scale.set(0.84, 0.64, 1.2);
    headSpot.position.set(0, 0.011, 0.034);
    koiGroup.add(headSpot);

    const backSpot = new THREE.Mesh(geos.koiSpot, mats.koiRed);
    backSpot.scale.set(0.78, 0.6, 1.0);
    backSpot.position.set(0, 0.011, -0.028);
    koiGroup.add(backSpot);

    const tail = new THREE.Mesh(geos.koiTail, mats.koiWhite);
    tail.position.set(0, 0, -0.105);
    koiGroup.add(tail);

    koiGroup.position.y = 0.012;
    root.add(koiGroup);
    koiList.push({ group: koiGroup, tail, phase, radius, speed, dir });
  };

  buildKoi(seed, 0.21, 0.62, 1);
  buildKoi(Math.PI + seed, 0.14, 0.78, -1);

  return { root, koiList };
}

/**
 * Living Prop 1: Draped catenary silk cord with glowing vermilion lanterns across a narrow canal!
 */
export function buildLanternString(
  prop: LanternStringProp,
  geos: SharedGeometries,
  mats: JiangnanMaterialLibrary,
  disposableGeos: THREE.BufferGeometry[],
): { group: THREE.Group; lanterns: AnimatedLantern[] } {
  const group = new THREE.Group();
  const lanterns: AnimatedLantern[] = [];

  const a = new THREE.Vector3(prop.from.x, prop.from.y, prop.from.z);
  const b = new THREE.Vector3(prop.to.x, prop.to.y, prop.to.z);
  const mid = a.clone().lerp(b, 0.5);
  mid.y -= 0.18;

  const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
  const pts = curve.getPoints(10);
  const lineGeo = new THREE.BufferGeometry().setFromPoints(pts);
  disposableGeos.push(lineGeo);
  group.add(new THREE.Line(lineGeo, mats.cordDark));

  // Hang 3 warm vermilion lanterns evenly along the catenary arc
  [0.26, 0.5, 0.74].forEach((t, idx) => {
    const p = curve.getPoint(t);
    const pivot = createHangingLantern(geos, mats, 0.045, 0.72);
    pivot.position.copy(p);
    group.add(pivot);
    lanterns.push({ pivot, phase: t * 5.0 + idx * 1.3 });
  });

  return { group, lanterns };
}

/**
 * Living Prop 2: Delicate miniature Jiangnan waterfront weeping willow (临水垂柳) gently swaying over water!
 */
export function buildWeepingWillow(
  prop: WillowProp,
  geos: SharedGeometries,
  mats: JiangnanMaterialLibrary,
): { group: THREE.Group; anim: AnimatedWillow } {
  const group = new THREE.Group();
  group.position.set(prop.x, prop.y, prop.z);

  const yaw = Math.atan2(prop.leanX, prop.leanZ);
  group.rotation.y = yaw;

  // Gently curving slender willow trunk leaning out toward the water
  const trunk1 = makeBox(geos.unitBox, mats.willowTrunk, 0.06, 0.44, 0.06, 0, 0.21, 0.04, true, true);
  trunk1.rotation.x = 0.22;
  group.add(trunk1);

  const trunk2 = makeBox(geos.unitBox, mats.willowTrunk, 0.042, 0.36, 0.042, 0, 0.54, 0.14, true, true);
  trunk2.rotation.x = 0.38;
  group.add(trunk2);

  // Swaying willow crown & hanging sage-green fronds (垂柳枝条)
  const frondsGroup = new THREE.Group();
  frondsGroup.position.set(0, 0.72, 0.22);

  const frondSpecs = [
    { x: 0, z: 0.04, r: 0.22, h: 0.42 },
    { x: -0.14, z: 0.02, r: 0.16, h: 0.36 },
    { x: 0.14, z: 0.01, r: 0.16, h: 0.34 },
    { x: 0.04, z: 0.16, r: 0.14, h: 0.46 },
    { x: -0.08, z: -0.1, r: 0.15, h: 0.3 },
  ];

  frondSpecs.forEach((f, idx) => {
    const crown = new THREE.Mesh(geos.finialSphere, mats.willowLeaf);
    crown.scale.set(f.r * 22, f.r * 14, f.r * 22);
    crown.position.set(f.x, 0.02 - idx * 0.015, f.z);
    crown.castShadow = true;
    frondsGroup.add(crown);

    // Delicate hanging willow tendrils dipping toward the water
    for (let k = 0; k < 3; k++) {
      const a = (k / 3) * Math.PI * 2 + idx;
      const tendril = makeBox(
        geos.unitBox,
        mats.willowLeaf,
        0.022,
        f.h,
        0.014,
        f.x + Math.cos(a) * f.r * 0.65,
        -f.h * 0.48,
        f.z + Math.sin(a) * f.r * 0.65,
        false,
        false,
      );
      frondsGroup.add(tendril);
    }
  });

  group.add(frondsGroup);
  return { group, anim: { frondsGroup, phase: prop.seed } };
}

/**
 * Articulated low-poly house sparrow used by the roof patrol and perching animation.
 */
export function buildSparrow(
  geos: SharedGeometries,
  mats: JiangnanMaterialLibrary,
): { group: THREE.Group; wingL: THREE.Group; wingR: THREE.Group } {
  const group = new THREE.Group();

  const body = makeBox(geos.unitBox, mats.sparrowBody, 0.062, 0.05, 0.12, 0, 0, 0, false, false);
  group.add(body);
  const breast = makeBox(geos.unitBox, mats.sparrowBelly, 0.046, 0.035, 0.072, 0, -0.006, 0.026, false, false);
  group.add(breast);
  const head = makeBox(geos.unitBox, mats.sparrowBody, 0.044, 0.04, 0.045, 0, 0.033, 0.093, false, false);
  group.add(head);
  const crown = makeBox(geos.unitBox, mats.sparrowWing, 0.038, 0.012, 0.032, 0, 0.052, 0.087, false, false);
  const bib = makeBox(geos.unitBox, mats.sparrowWing, 0.018, 0.018, 0.018, 0, 0.012, 0.075, false, false);
  const beak = makeBox(geos.unitBox, mats.sparrowBeak, 0.014, 0.012, 0.028, 0, 0.026, 0.126, false, false);
  group.add(beak);
  group.add(crown);
  group.add(bib);

  for (const side of [-1, 1]) {
    const eye = makeBox(
      geos.unitBox,
      mats.cordDark,
      0.006,
      0.006,
      0.006,
      side * 0.02,
      0.037,
      0.108,
      false,
      false,
    );
    const leg = makeBox(
      geos.unitBox,
      mats.sparrowBeak,
      0.006,
      0.028,
      0.006,
      side * 0.018,
      -0.036,
      -0.012,
      false,
      false,
    );
    const toe = makeBox(
      geos.unitBox,
      mats.sparrowBeak,
      0.006,
      0.005,
      0.02,
      side * 0.018,
      -0.05,
      0.001,
      false,
      false,
    );
    group.add(eye);
    group.add(leg);
    group.add(toe);
  }

  const wingL = new THREE.Group();
  wingL.position.set(-0.028, 0.018, -0.005);
  wingL.add(makeBox(geos.unitBox, mats.sparrowWing, 0.078, 0.014, 0.078, -0.036, 0, -0.005, false, false));
  wingL.add(makeBox(geos.unitBox, mats.sparrowBody, 0.052, 0.01, 0.025, -0.068, -0.001, -0.026, false, false));

  const wingR = new THREE.Group();
  wingR.position.set(0.028, 0.018, -0.005);
  wingR.add(makeBox(geos.unitBox, mats.sparrowWing, 0.078, 0.014, 0.078, 0.036, 0, -0.005, false, false));
  wingR.add(makeBox(geos.unitBox, mats.sparrowBody, 0.052, 0.01, 0.025, 0.068, -0.001, -0.026, false, false));

  group.add(wingL);
  group.add(wingR);
  for (const side of [-1, 0, 1]) {
    const tail = makeBox(
      geos.unitBox,
      mats.sparrowWing,
      0.018,
      0.012,
      0.07,
      side * 0.014,
      0.002,
      -0.088,
      false,
      false,
    );
    group.add(tail);
  }

  return { group, wingL, wingR };
}

export interface InstancedSparrowFlock {
  readonly mesh: THREE.InstancedMesh;
  setBird(
    index: number,
    position: THREE.Vector3,
    rotation: THREE.Euler,
    scale: number,
    flapRad: number,
  ): void;
  setNightFactor(nightFactor: number): void;
  commit(): void;
  dispose(): void;
}

const _sparrowDummy = new THREE.Object3D();
const _sparrowColor = new THREE.Color();

/**
 * Single-draw-call articulated sparrow flock (`THREE.InstancedMesh`):
 * Merges all 19 silhouette boxes of the house sparrow with per-vertex pigment colors and
 * a `aWingSide` attribute (-1 left wing, 0 body, +1 right wing), animating wing flaps in
 * the vertex shader via per-instance `aFlap` so all sparrows render in 1 Draw Call.
 */
export function createInstancedSparrowFlock(count: number): InstancedSparrowFlock {
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const srcPos = unitBox.getAttribute('position');
  const srcNorm = unitBox.getAttribute('normal');
  const srcIdx = unitBox.getIndex()!;

  interface SparrowPart {
    sx: number;
    sy: number;
    sz: number;
    px: number;
    py: number;
    pz: number;
    hex: string;
    wingSide: number;
  }

  const BODY = '#8C684A';
  const WING = '#594438';
  const BELLY = '#D6C19B';
  const BEAK = '#B47B3F';
  const EYE = '#20262B';

  const parts: SparrowPart[] = [
    { sx: 0.062, sy: 0.05, sz: 0.12, px: 0, py: 0, pz: 0, hex: BODY, wingSide: 0 },
    { sx: 0.046, sy: 0.035, sz: 0.072, px: 0, py: -0.006, pz: 0.026, hex: BELLY, wingSide: 0 },
    { sx: 0.044, sy: 0.04, sz: 0.045, px: 0, py: 0.033, pz: 0.093, hex: BODY, wingSide: 0 },
    { sx: 0.038, sy: 0.012, sz: 0.032, px: 0, py: 0.052, pz: 0.087, hex: WING, wingSide: 0 },
    { sx: 0.018, sy: 0.018, sz: 0.018, px: 0, py: 0.012, pz: 0.075, hex: WING, wingSide: 0 },
    { sx: 0.014, sy: 0.012, sz: 0.028, px: 0, py: 0.026, pz: 0.126, hex: BEAK, wingSide: 0 },
    // Left wing (pivot at -0.028, 0.018, -0.005)
    { sx: 0.078, sy: 0.014, sz: 0.078, px: -0.028 - 0.036, py: 0.018, pz: -0.01, hex: WING, wingSide: -1 },
    { sx: 0.052, sy: 0.01, sz: 0.025, px: -0.028 - 0.068, py: 0.017, pz: -0.031, hex: BODY, wingSide: -1 },
    // Right wing (pivot at +0.028, 0.018, -0.005)
    { sx: 0.078, sy: 0.014, sz: 0.078, px: 0.028 + 0.036, py: 0.018, pz: -0.01, hex: WING, wingSide: 1 },
    { sx: 0.052, sy: 0.01, sz: 0.025, px: 0.028 + 0.068, py: 0.017, pz: -0.031, hex: BODY, wingSide: 1 },
  ];
  for (const side of [-1, 1]) {
    parts.push(
      { sx: 0.006, sy: 0.006, sz: 0.006, px: side * 0.02, py: 0.037, pz: 0.108, hex: EYE, wingSide: 0 },
      { sx: 0.006, sy: 0.028, sz: 0.006, px: side * 0.018, py: -0.036, pz: -0.012, hex: BEAK, wingSide: 0 },
      { sx: 0.006, sy: 0.005, sz: 0.02, px: side * 0.018, py: -0.05, pz: 0.001, hex: BEAK, wingSide: 0 },
    );
  }
  for (const side of [-1, 0, 1]) {
    parts.push({ sx: 0.018, sy: 0.012, sz: 0.07, px: side * 0.014, py: 0.002, pz: -0.088, hex: WING, wingSide: 0 });
  }

  const vertsPerBox = srcPos.count;
  const idxPerBox = srcIdx.count;
  const totalVerts = parts.length * vertsPerBox;
  const totalIndices = parts.length * idxPerBox;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const colors = new Float32Array(totalVerts * 3);
  const wingSides = new Float32Array(totalVerts);
  const indices = new Uint16Array(totalIndices);

  for (let p = 0; p < parts.length; p++) {
    const part = parts[p];
    _sparrowColor.set(part.hex);
    const vBase = p * vertsPerBox;
    for (let v = 0; v < vertsPerBox; v++) {
      const dst = vBase + v;
      const o3 = dst * 3;
      positions[o3] = srcPos.getX(v) * part.sx + part.px;
      positions[o3 + 1] = srcPos.getY(v) * part.sy + part.py;
      positions[o3 + 2] = srcPos.getZ(v) * part.sz + part.pz;
      normals[o3] = srcNorm.getX(v);
      normals[o3 + 1] = srcNorm.getY(v);
      normals[o3 + 2] = srcNorm.getZ(v);
      colors[o3] = _sparrowColor.r;
      colors[o3 + 1] = _sparrowColor.g;
      colors[o3 + 2] = _sparrowColor.b;
      wingSides[dst] = part.wingSide;
    }
    const iBase = p * idxPerBox;
    for (let i = 0; i < idxPerBox; i++) {
      indices[iBase + i] = srcIdx.getX(i) + vBase;
    }
  }
  unitBox.dispose();

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('aWingSide', new THREE.BufferAttribute(wingSides, 1));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));

  const flapArray = new Float32Array(count);
  const flapAttr = new THREE.InstancedBufferAttribute(flapArray, 1);
  flapAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aFlap', flapAttr);

  const uniforms = {
    uNightFactor: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aWingSide;
      attribute float aFlap;
      varying vec3 vColor;
      varying vec3 vWorldNormal;
      void main() {
        vec3 pos = position;
        vec3 nrm = normal;
        if (abs(aWingSide) > 0.5) {
          vec3 pivot = vec3(aWingSide * 0.028, 0.018, -0.005);
          float angle = aWingSide < 0.0 ? aFlap : -aFlap;
          float c = cos(angle);
          float s = sin(angle);
          vec3 rel = pos - pivot;
          pos = pivot + vec3(rel.x * c - rel.y * s, rel.x * s + rel.y * c, rel.z);
          nrm = vec3(nrm.x * c - nrm.y * s, nrm.x * s + nrm.y * c, nrm.z);
        }
        mat4 instMat = modelMatrix * instanceMatrix;
        vWorldNormal = normalize(mat3(instMat) * nrm);
        vColor = aColor;
        gl_Position = projectionMatrix * viewMatrix * instMat * vec4(pos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uNightFactor;
      varying vec3 vColor;
      varying vec3 vWorldNormal;
      void main() {
        vec3 N = normalize(vWorldNormal);
        if (!gl_FrontFacing) N = -N;
        vec3 L = normalize(vec3(0.52, 0.78, 0.35));
        float ndl = max(dot(N, L), 0.0);
        float hemi = smoothstep(-0.7, 0.8, N.y);
        vec3 fill = mix(vec3(0.42, 0.48, 0.54), vec3(0.72, 0.76, 0.78), hemi);
        vec3 sun = vec3(1.0, 0.88, 0.72) * ndl * 0.78;
        vec3 col = vColor * (fill + sun) * mix(1.0, 0.42, uNightFactor);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.name = 'sparrow-flock-instanced';
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;

  return {
    mesh,
    setBird(index, position, rotation, scale, flapRad) {
      if (index < 0 || index >= count) return;
      _sparrowDummy.position.copy(position);
      _sparrowDummy.rotation.copy(rotation);
      _sparrowDummy.scale.setScalar(scale);
      _sparrowDummy.updateMatrix();
      mesh.setMatrixAt(index, _sparrowDummy.matrix);
      flapArray[index] = flapRad;
    },
    setNightFactor(nightFactor) {
      uniforms.uNightFactor.value = nightFactor;
    },
    commit() {
      mesh.instanceMatrix.needsUpdate = true;
      flapAttr.needsUpdate = true;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}

/**
 * Dispatcher building the appropriate 3D architecture group for an evaluated quad cell.
 */
export function buildCellObject(
  cell: EvaluatedCell,
  geos: SharedGeometries,
  mats: JiangnanMaterialLibrary,
): BuiltCellObject {
  switch (cell.role) {
    case 'bridge':
      return buildBridgeCell(cell, geos, mats);
    case 'pagoda':
      return buildPagodaCell(cell, geos, mats);
    case 'pavilion':
      return buildPavilionCell(cell, geos, mats);
    case 'residence':
    default:
      return buildResidenceCell(cell, geos, mats);
  }
}
