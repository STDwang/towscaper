import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { coordKey, type VoxelGrid } from '../game/gridLogic';
import type { IrregularQuadGrid, PaletteId, QuadCell, Vec2 } from '../game/types';
import { evaluateSkeleton } from '../skeleton/evaluate';
import { createSeededRandom } from '../render/random';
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
  ready: Promise<void>;
  imagery: CineImagerySystem;
  gtaoIgnoreObjects: THREE.Object3D[];
  setFogCardsVisible(visible: boolean): void;
  applyCamera(camera: THREE.PerspectiveCamera, tSec: number): void;
  update(elapsedSec: number, cameraPos: THREE.Vector3): void;
  dispose(): void;
}

function createWaterMistTexture(seed: number): THREE.CanvasTexture {
  const rand = createSeededRandom(seed ^ 0x4f12a);
  const w = 256;
  const h = 128;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  // 用 18 团大小/明暗/偏移各异的柔和云雾斑块叠出自然不规则团块（根除平直雾墙感）
  for (let i = 0; i < 18; i++) {
    const cx = w * (0.2 + rand() * 0.6);
    const cy = h * (0.25 + rand() * 0.5);
    const r = Math.min(w, h) * (0.18 + rand() * 0.28);
    const alpha = 0.08 + rand() * 0.14;
    const tone = 132 + Math.floor(rand() * 28);
    const g = ctx.createRadialGradient(cx, cy, r * 0.08, cx, cy, r);
    g.addColorStop(0, `rgba(${tone}, ${tone + 34}, ${tone + 38}, ${alpha})`);
    g.addColorStop(0.55, `rgba(${tone - 8}, ${tone + 26}, ${tone + 30}, ${alpha * 0.45})`);
    g.addColorStop(1, `rgba(${tone - 12}, ${tone + 20}, ${tone + 24}, 0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // 外缘椭圆柔化遮罩确保零硬矩形边
  ctx.globalCompositeOperation = 'destination-in';
  const mask = ctx.createRadialGradient(w * 0.5, h * 0.5, 10, w * 0.5, h * 0.5, w * 0.48);
  mask.addColorStop(0, 'rgba(255,255,255,1)');
  mask.addColorStop(0.68, 'rgba(255,255,255,0.75)');
  mask.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = mask;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';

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

  // 2. 左侧岸石（优先异步加载 Poly Haven CC0 摄影测量扫描青苔石 GLTF，失败安全回退程序化岸石）+ 临水老梅
  const rocks: ShoreRocksProp = createShoreRocks(seed + 11);
  rocks.group.position.set(-2.35, 0.0, 0.85);
  rocks.group.scale.setScalar(1.25);
  group.add(rocks.group);

  const scannedRockGroup = new THREE.Group();
  scannedRockGroup.name = 'CC0_RockMossSet01';
  group.add(scannedRockGroup);

  const rockLoader = new GLTFLoader();
  const rockReady = new Promise<void>((resolve) => {
    rockLoader.load(
      '/assets/models/rock_moss_set_01/rock_moss_set_01_1k.gltf',
      (gltf) => {
        const rootModel = gltf.scene;
        rootModel.traverse((obj) => {
          if (obj instanceof THREE.Mesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
            const mat = obj.material;
            if (mat instanceof THREE.MeshStandardMaterial) {
              // 融入阴天雨湿青灰影调，压低粗糙度带出湿石微光
              mat.color.multiply(new THREE.Color('#7C9799'));
              mat.roughness = Math.min(mat.roughness, 0.56);
              mat.needsUpdate = true;
            }
          }
        });
        // 计算包围盒归一化缩放到合适岸石尺度，摆在左下梅树根部
        const box = new THREE.Box3().setFromObject(rootModel);
        const size = new THREE.Vector3();
        box.getSize(size);
        const maxDim = Math.max(size.x, size.y, size.z, 0.001);
        const targetSpan = 2.05;
        rootModel.scale.setScalar(targetSpan / maxDim);
        const box2 = new THREE.Box3().setFromObject(rootModel);
        const center2 = new THREE.Vector3();
        box2.getCenter(center2);
        rootModel.position.set(-2.22 - center2.x, -box2.min.y - 0.14, 0.92 - center2.z);
        scannedRockGroup.add(rootModel);
        rocks.group.visible = false;
        resolve();
      },
      undefined,
      () => {
        // 加载失败时保留程序化岸石回退，不阻断渲染
        resolve();
      },
    );
  });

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

  // 3. 中景水面敞口老木船（对标 r01 无棚木板小舟 + CC0 风化旧木 PBR，斜泊拉出修长倒影）
  const boat: WoodenBoatProp = createWoodenBoat(seed + 303, true);
  boat.group.position.set(-0.32, 0.015, -0.35);
  boat.group.rotation.y = 0.58;
  boat.group.scale.setScalar(0.84);
  group.add(boat.group);

  // 4. 右侧前景暗铜莲花雨链（贴画面右缘 10% 处垂直框景，对标 r01 右侧 & r04）
  const rainChain: RainChainProp = createRainChain(1.65, seed + 404);
  rainChain.group.position.set(0.92, 1.62, 2.65);
  group.add(rainChain.group);

  // 4.5 S1 贴水不规则流动雾团（高低错落、留出船身与近景倒影呼吸窗口，根除平直雾墙感）
  const mistGroup = new THREE.Group();
  mistGroup.name = 'S1_WaterMistCards';
  const mistTexA = createWaterMistTexture(seed + 71);
  const mistTexB = createWaterMistTexture(seed + 173);
  const mistConfigs = [
    { x: -1.85, y: 0.44, z: -1.55, sx: 4.1, sy: 1.55, op: 0.68, spd: 0.08, alt: false },
    { x: 0.55, y: 0.32, z: -1.95, sx: 4.6, sy: 1.35, op: 0.56, spd: 0.06, alt: true },
    { x: 2.05, y: 0.54, z: -1.35, sx: 4.4, sy: 1.85, op: 0.72, spd: 0.07, alt: false },
    { x: -1.15, y: 0.24, z: -0.65, sx: 3.1, sy: 0.95, op: 0.46, spd: 0.09, alt: true },
    { x: 1.15, y: 0.28, z: -0.45, sx: 3.3, sy: 1.12, op: 0.52, spd: 0.07, alt: false },
    { x: -2.25, y: 0.68, z: -0.15, sx: 3.0, sy: 1.45, op: 0.44, spd: 0.05, alt: true },
    { x: 0.05, y: 0.88, z: -2.45, sx: 5.2, sy: 1.9, op: 0.36, spd: 0.04, alt: false },
  ];
  const mistSprites: Array<{ sprite: THREE.Sprite; mat: THREE.SpriteMaterial; baseX: number; spd: number }> = [];
  for (const cfg of mistConfigs) {
    const mat = new THREE.SpriteMaterial({
      map: cfg.alt ? mistTexB : mistTexA,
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

  const ready = Promise.all([cineLook.materials.ready, rockReady]).then(() => undefined);

  return {
    group,
    ready,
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
      mistTexA.dispose();
      mistTexB.dispose();
      for (const m of mistSprites) m.mat.dispose();
    },
  };
}
