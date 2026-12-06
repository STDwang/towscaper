import * as THREE from 'three';
import { coordKey, type VoxelGrid } from '../game/gridLogic';
import type { IrregularQuadGrid, PaletteId, QuadCell, Vec2 } from '../game/types';
import { evaluateSkeleton } from '../skeleton/evaluate';
import { createPlumTree, type PlumTreeInstance } from '../render/dressing/plumTree';
import {
  createRainChain,
  createShoreRocks,
  createWoodenBoat,
  type RainChainProp,
  type ShoreRocksProp,
  type WoodenBoatProp,
} from '../render/dressing/props';
import { createCineImagery, type CineImagerySystem } from '../render/imagery/cineImagery';
import { buildCineLook, type CineLookResult } from '../render/looks/cine/buildCineSkeleton';

export interface S1SliceScene {
  group: THREE.Group;
  imagery: CineImagerySystem;
  gtaoIgnoreObjects: THREE.Object3D[];
  setFogCardsVisible(visible: boolean): void;
  applyCamera(camera: THREE.PerspectiveCamera, tSec: number): void;
  update(elapsedSec: number, cameraPos: THREE.Vector3): void;
  dispose(): void;
}

function createWaterMistTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 128;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(w * 0.5, h * 0.55, 8, w * 0.5, h * 0.52, w * 0.48);
  g.addColorStop(0, 'rgba(148, 184, 188, 0.72)');
  g.addColorStop(0.45, 'rgba(134, 169, 172, 0.42)');
  g.addColorStop(0.8, 'rgba(120, 156, 160, 0.14)');
  g.addColorStop(1, 'rgba(120, 156, 160, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 构建规则 8x5 水岸格网，放置 C14 标准沿河街屋（台基 2 格宽 + 靠里 6 格 2 层房屋），
 * 供 M1 竖切片 S1 单镜头渲染（严格经由 evaluateSkeleton -> buildCineLook 管线）。
 */
function buildC14SliceGridAndVoxels(): { grid: IrregularQuadGrid; voxels: VoxelGrid } {
  const cols = 8;
  const rows = 4;
  const cellW = 1.08;
  const cellD = 1.08;
  const startX = -((cols - 1) * cellW) / 2;
  const startZ = -3.4;

  const vertices: Vec2[] = [];
  const vertexToQuads: number[][] = [];
  const vIndex = (vc: number, vr: number) => vr * (cols + 1) + vc;
  for (let vr = 0; vr <= rows; vr++) {
    for (let vc = 0; vc <= cols; vc++) {
      vertices.push({
        x: startX - cellW / 2 + vc * cellW,
        z: startZ - cellD / 2 + vr * cellD,
      });
      vertexToQuads.push([]);
    }
  }

  const quads: QuadCell[] = [];
  const idAt = (c: number, r: number) => r * cols + c;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const id = idAt(c, r);
      const cx = startX + c * cellW;
      const cz = startZ + r * cellD;
      const v0 = vIndex(c, r + 1);
      const v1 = vIndex(c + 1, r + 1);
      const v2 = vIndex(c + 1, r);
      const v3 = vIndex(c, r);
      const vertIndices: [number, number, number, number] = [v0, v1, v2, v3];
      for (const vi of vertIndices) vertexToQuads[vi].push(id);
      quads.push({
        id,
        vertIndices,
        verts: [vertices[v0], vertices[v1], vertices[v2], vertices[v3]],
        center: { x: cx, z: cz },
        distFromOrigin: Math.hypot(cx, cz),
        area: cellW * cellD,
        edges: [
          {
            neighborId: r + 1 < rows ? idAt(c, r + 1) : null,
            neighborEdgeIdx: 2,
            vA: v0,
            vB: v1,
          },
          {
            neighborId: c + 1 < cols ? idAt(c + 1, r) : null,
            neighborEdgeIdx: 3,
            vA: v1,
            vB: v2,
          },
          {
            neighborId: r - 1 >= 0 ? idAt(c, r - 1) : null,
            neighborEdgeIdx: 0,
            vA: v2,
            vB: v3,
          },
          {
            neighborId: c - 1 >= 0 ? idAt(c - 1, r) : null,
            neighborEdgeIdx: 1,
            vA: v3,
            vB: v0,
          },
        ],
      });
    }
  }

  const voxels: VoxelGrid = new Map();
  let placed = 1;
  const put = (c: number, r: number, y: number, palette: PaletteId) => {
    const qid = idAt(c, r);
    voxels.set(coordKey(qid, y), { quadId: qid, y, palette, placedAt: placed++ });
  };

  // 第 0 层台基：r=0,1 两排临水台基（r=2,3 保留为空水面）
  for (let c = 0; c < cols; c++) {
    put(c, 0, 0, 'ink');
    put(c, 1, 0, 'ink');
  }
  // 靠里一排 6 格 2 层江南街屋（c=1..6, r=0，分两组异色产生马头墙）
  for (let c = 1; c <= 6; c++) {
    const pal: PaletteId = c <= 4 ? 'ink' : 'wood';
    put(c, 0, 1, pal);
    put(c, 0, 2, pal);
  }
  // 临水长廊低屋（c=4..5, r=1, y=1）增加前后高低层次
  put(4, 1, 1, 'ink');
  put(5, 1, 1, 'ink');

  return {
    grid: { vertices, quads, vertexToQuads, radius: 5.5 },
    voxels,
  };
}

/**
 * M1 单镜头竖切片：S1「梅枝掩舟」（严格对标 docs/refs/r01_plum_boat_corridor.jpg）
 */
export function createS1SliceScene(seed = 20261206): S1SliceScene {
  const group = new THREE.Group();
  group.name = 'S1_Slice_Scene';

  // 1. 骨架求值 + T1.4 实景外观
  const { grid, voxels } = buildC14SliceGridAndVoxels();
  const skeleton = evaluateSkeleton(grid, voxels, seed, 1);
  const cineLook: CineLookResult = buildCineLook(skeleton, seed);
  group.add(cineLook.group);

  // 2. 左侧岸石 + 临水老梅（扎根左下暗石，繁密细枝与红梅向中上方横斜探出，对标 r01）
  const rocks: ShoreRocksProp = createShoreRocks(seed + 11);
  rocks.group.position.set(-2.35, 0.0, 0.85);
  rocks.group.scale.setScalar(1.25);
  group.add(rocks.group);

  const plumMain: PlumTreeInstance = createPlumTree(seed + 101, {
    scale: 1.28,
    leanDir: new THREE.Vector2(0.96, -0.26),
    leanStrength: 0.92,
    detailLevel: 'full',
  });
  plumMain.group.position.set(-2.25, 0.16, 0.82);
  group.add(plumMain.group);

  // 左上角补一簇细密高枝，避开正中央留出船与水廊视线
  const plumFg: PlumTreeInstance = createPlumTree(seed + 202, {
    scale: 0.96,
    leanDir: new THREE.Vector2(0.94, -0.34),
    leanStrength: 0.95,
    detailLevel: 'full',
    foregroundBough: true,
  });
  plumFg.group.position.set(-2.15, 1.52, 1.75);
  group.add(plumFg.group);

  // 3. 中景水面木船（小巧斜泊开阔水岸偏中下，拉出清晰水中倒影）
  const boat: WoodenBoatProp = createWoodenBoat(seed + 303);
  boat.group.position.set(-0.32, 0.015, -0.35);
  boat.group.rotation.y = 0.58;
  boat.group.scale.setScalar(0.76);
  group.add(boat.group);

  // 4. 右侧前景暗铜莲花雨链（贴画面右缘 10% 处垂直框景，对标 r01 右侧 & r04）
  const rainChain: RainChainProp = createRainChain(1.65, seed + 404);
  rainChain.group.position.set(0.92, 1.62, 2.65);
  group.add(rainChain.group);

  // 4.5 S1 贴水流动低雾团（横铺水面与白墙脚之间，揉出 r01 烟雨空气层次）
  const mistGroup = new THREE.Group();
  mistGroup.name = 'S1_WaterMistCards';
  const mistTex = createWaterMistTexture();
  const mistConfigs = [
    { x: -1.4, y: 0.42, z: -1.8, sx: 4.8, sy: 1.65, op: 0.58, spd: 0.08 },
    { x: 0.8, y: 0.48, z: -2.05, sx: 5.4, sy: 1.85, op: 0.62, spd: 0.06 },
    { x: 2.3, y: 0.56, z: -1.65, sx: 4.4, sy: 1.6, op: 0.52, spd: 0.07 },
    { x: -0.6, y: 0.34, z: -0.85, sx: 3.8, sy: 1.15, op: 0.38, spd: 0.09 },
    { x: 1.25, y: 0.36, z: -0.65, sx: 3.6, sy: 1.25, op: 0.42, spd: 0.07 },
    { x: -1.9, y: 0.52, z: -0.25, sx: 3.2, sy: 1.35, op: 0.36, spd: 0.05 },
  ];
  const mistSprites: Array<{ sprite: THREE.Sprite; mat: THREE.SpriteMaterial; baseX: number; spd: number }> = [];
  for (const cfg of mistConfigs) {
    const mat = new THREE.SpriteMaterial({
      map: mistTex,
      transparent: true,
      opacity: cfg.op,
      depthWrite: false,
      fog: false,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.set(cfg.x, cfg.y, cfg.z);
    sprite.scale.set(cfg.sx, cfg.sy, 1);
    mistGroup.add(sprite);
    mistSprites.push({ sprite, mat, baseX: cfg.x, spd: cfg.spd });
  }
  group.add(mistGroup);

  // 5. T1.7 四类意象（淅沥细雨、空中与水面漂浮梅瓣、屋顶软边炊烟）
  const petalOrigins: THREE.Vector3[] = [
    ...plumMain.blossomAnchors.slice(0, 28).map((p) => p.clone().add(plumMain.group.position)),
    ...plumFg.blossomAnchors.slice(0, 18).map((p) => p.clone().add(plumFg.group.position)),
  ];
  const chimneyPositions = skeleton.anchors
    .filter((a) => a.kind === 'chimney')
    .map((a) => new THREE.Vector3(a.pos.x, a.pos.y + 0.25, a.pos.z));
  const eaveDripPositions = [
    new THREE.Vector3(0.92, 1.38, 2.65),
    new THREE.Vector3(-0.9, 1.15, -1.65),
    new THREE.Vector3(1.1, 1.15, -1.65),
  ];

  const imagery = createCineImagery(seed + 505, {
    petalOrigins,
    waterPetalCenter: new THREE.Vector3(-0.15, 0, -0.2),
    chimneyPositions:
      chimneyPositions.length > 0 ? chimneyPositions : [new THREE.Vector3(0.6, 2.55, -3.4)],
    eaveDripPositions,
  });
  group.add(imagery.group);

  // S1 镜头原型参数：等效 ~50mm（垂直 FOV 34°），平视贴水，拉出开阔水面与雾廊纵深
  const applyCamera = (camera: THREE.PerspectiveCamera, tSec: number) => {
    const clampedT = Math.max(0, Math.min(9, tSec));
    const driftX = (clampedT - 4.0) * 0.055;
    camera.fov = 34;
    camera.near = 0.08;
    camera.far = 85;
    camera.position.set(0.14 + driftX, 0.88, 4.45);
    camera.lookAt(-0.18 + driftX * 0.35, 0.78, -2.4);
    camera.updateProjectionMatrix();
  };

  const update = (elapsedSec: number, cameraPos: THREE.Vector3) => {
    // 极轻船体水波微晃
    boat.group.position.y = 0.015 + Math.sin(elapsedSec * 1.1) * 0.008;
    boat.group.rotation.z = Math.sin(elapsedSec * 0.85) * 0.014;
    // 贴水雾团极缓慢横移
    for (let i = 0; i < mistSprites.length; i++) {
      const m = mistSprites[i];
      m.sprite.position.x = m.baseX + Math.sin(elapsedSec * m.spd + i * 1.3) * 0.35;
    }
    imagery.update(elapsedSec, cameraPos);
  };

  return {
    group,
    imagery,
    gtaoIgnoreObjects: [mistGroup, ...imagery.gtaoIgnoreObjects],
    setFogCardsVisible(visible: boolean) {
      mistGroup.visible = visible;
    },
    applyCamera,
    update,
    dispose() {
      cineLook.dispose();
      rocks.dispose();
      plumMain.dispose();
      plumFg.dispose();
      boat.dispose();
      rainChain.dispose();
      imagery.dispose();
      mistTex.dispose();
      for (const m of mistSprites) m.mat.dispose();
    },
  };
}
