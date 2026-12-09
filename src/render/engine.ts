import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { JiangnanAudio } from '../game/audio';
import { coordKey, evalSpringScale, type VoxelGrid } from '../game/gridLogic';
import { VoxelHistory } from '../game/history';
import {
  createV2DemoIsland,
  createV2Grid,
  createV2RandomIsland,
  V2_DEFAULT_SEED,
  V2_GRID_RINGS,
  V2_LEGACY_GRID_RINGS,
} from '../game/islands';
import {
  deserializeIsland,
  loadIslandFromStorage,
  remapLegacyIsland,
  saveIslandToStorage,
  serializeIsland,
} from '../game/persist';
import {
  ensureInfiniteGridAround,
  findQuadAtPoint,
  generateIrregularQuadGrid,
  getInfiniteGridChunkKeys,
} from '../game/quadGrid';
import {
  DEFAULT_PALETTE_ID,
  type ChimneySpot,
  type IrregularQuadGrid,
  type PaletteId,
  type QuadCell,
  type ToolMode,
  type VoxelData,
  type WonderId,
} from '../game/types';
import { PLINTH_HEIGHT, levelBottomY, levelTopY } from '../skeleton/constants';
import { SkeletonSession, type EditOp } from '../skeleton/incremental';
import { roofWorldYAt } from '../skeleton/roofField';
import type { Skeleton } from '../skeleton/types';
import {
  buildMiniatureLook,
  miniatureDetailUniforms,
  type CellAnimEntry,
  type MiniatureLookHandle,
} from './looks/miniature/buildMiniatureSkeleton';
import {
  createDemolishInkSystem,
  createHoverPreview,
  createWaterGridOverlay,
  type DemolishInkSystem,
  type HoverPreviewSystem,
  type WaterGridOverlay,
} from './looks/miniature/buildFeedback';
import { InkLinePass } from './looks/miniature/inkLinePass';
import { createSilkWaterSystem, type SilkWaterSystem } from './looks/miniature/silkWater';
import { createMaterialLibrary, type JiangnanMaterialLibrary } from './looks/miniature/materials';
import {
  buildSparrow,
  createSharedGeometries,
  type SharedGeometries,
} from './looks/miniature/quadBuilders';
import {
  createInkSkyDome,
  createRippledWaterSystem,
  type InkSkyDome,
  type RippledWaterSystem,
} from './env/skyAndWater';
import { createAtmosphere, createSongSkyDome, type AtmosphereState, type SongSkyDome } from './env/atmosphere';
import { createMistBanks, createRainSystem, type MistBankSystem, type RainSystem } from './env/weatherFx';
import { createProceduralTextures, type ProceduralTextures } from './looks/miniature/textures';
import { TiltShiftVignetteShader } from './post/tiltShiftVignette';
import {
  CAMERA_LIMITS,
  CameraResetAnimator,
  clampPanTargetHeight,
  computeIslandBounds,
  computeResetCameraPose,
  type IslandBounds,
} from './cameraController';
import { createSeededRandom, defaultRandom, type RandomSource } from './random';
import { attachCaptureBridge, isCaptureMode, type CaptureTelemetry } from '../capture/bridge';
import { getGalleryFixtureById } from '../skeleton/galleryFixtures';
import {
  DEFAULT_BUILD_ENVIRONMENT_SETTINGS,
  getTimeOfDayState,
  normalizeBuildEnvironmentSettings,
  type BuildEnvironmentSettings,
} from './environmentSettings';

interface VoxelCoord {
  quadId: number;
  y: number;
}

/** v2 支持第 0 层台基 + 6 层楼，共 7 层（y = 0..6） */
const V2_MAX_LAYERS = 7;

/** 移动距离严格 < 6px 算点击，>= 6px 算拖动旋转视角（docs/03 第 4 节） */
const CLICK_DRAG_THRESHOLD_PX = 6;

function voxelLayerYRange(yLayer: number): [number, number] {
  if (yLayer === 0) {
    return [0, PLINTH_HEIGHT];
  }
  return [levelBottomY(yLayer), levelTopY(yLayer)];
}

export interface EngineOptions {
  /** 可注入的确定性随机源（默认 Math.random） */
  rand?: RandomSource;
  /** 手动时钟模式：暂停自动 RAF 循环，由 stepFrame() 驱动（?capture=1 使用） */
  manualClock?: boolean;
}

export interface EngineStats {
  blockCount: number;
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
}

export interface EngineCallbacks {
  onStatsChange: (stats: EngineStats) => void;
}

interface PlacementPulse {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  geo: THREE.BufferGeometry;
  elapsed: number;
  duration: number;
}

interface WaterRipple {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  active: boolean;
  age: number;
  duration: number;
  maxScale: number;
}

interface SkyLantern {
  group: THREE.Group;
  halo: THREE.Sprite;
  x: number;
  y: number;
  z: number;
  speedY: number;
  driftPhase: number;
  driftAmp: number;
}

interface Sparrow {
  group: THREE.Group;
  wingL: THREE.Group;
  wingR: THREE.Group;
  radiusX: number;
  radiusZ: number;
  baseY: number;
  speed: number;
  phase: number;
  index: number;
  state: 'flying' | 'landing' | 'perched' | 'takeoff';
  stateTime: number;
  stateDuration: number;
  transitionStart: THREE.Vector3;
  transitionControlA: THREE.Vector3;
  transitionControlB: THREE.Vector3;
  transitionEnd: THREE.Vector3;
  orbitTarget: THREE.Vector3;
  perch: SparrowPerch | null;
}

interface SparrowPerch {
  key: string;
  roofId: number;
  position: THREE.Vector3;
  heading: number;
}

interface SmokePuff {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  origin: THREE.Vector3;
  age: number;
  life: number;
  driftX: number;
  driftZ: number;
}

// Reusable scratch colors outside render loop (zero GC)
const _tmpColor = new THREE.Color();
const _dayBg = new THREE.Color('#A9C2C6');
const _nightBg = new THREE.Color('#121C2B');
const _daySun = new THREE.Color('#FFF4DD');
const _warmSun = new THREE.Color('#FFCB92');
const _overcastSun = new THREE.Color('#E6ECEA');
const _nightMoon = new THREE.Color('#7AA2D4');
const _dayHemiSky = new THREE.Color(0xe5f0f4);
const _dayHemiGnd = new THREE.Color(0x46636d);
const _nightHemiSky = new THREE.Color(0x284066);
const _nightHemiGnd = new THREE.Color(0x0f1826);
const TIME_OF_DAY_PALETTE = [
  {
    horizon: new THREE.Color('#C7C7B5'),
    zenith: new THREE.Color('#A2BFC1'),
    mist: new THREE.Color('#CCD4CB'),
    cloudLight: new THREE.Color('#E5E5D8'),
    cloudShade: new THREE.Color('#9AA7A2'),
    sea: new THREE.Color('#477476'),
  },
  {
    horizon: new THREE.Color('#E3D8BD'),
    zenith: new THREE.Color('#9FBFC3'),
    mist: new THREE.Color('#ECE6D6'),
    cloudLight: new THREE.Color('#FBF7EC'),
    cloudShade: new THREE.Color('#A3ABA6'),
    sea: new THREE.Color('#4F7F7C'),
  },
  {
    horizon: new THREE.Color('#A18F87'),
    zenith: new THREE.Color('#566574'),
    mist: new THREE.Color('#7B8186'),
    cloudLight: new THREE.Color('#B1AAA0'),
    cloudShade: new THREE.Color('#6A7075'),
    sea: new THREE.Color('#315661'),
  },
  {
    horizon: new THREE.Color('#394B5A'),
    zenith: new THREE.Color('#182D42'),
    mist: new THREE.Color('#435766'),
    cloudLight: new THREE.Color('#82939B'),
    cloudShade: new THREE.Color('#354656'),
    sea: new THREE.Color('#183744'),
  },
] as const;
const _timePaletteHorizon = new THREE.Color();
const _timePaletteZenith = new THREE.Color();
const _timePaletteMist = new THREE.Color();
const _timePaletteCloudLight = new THREE.Color();
const _timePaletteCloudShade = new THREE.Color();
const _timePaletteSea = new THREE.Color();
const _hoverBuildColor = new THREE.Color('#FFFDF6');
const _hoverDemolishColor = new THREE.Color('#D95B43');

const DAY_FOG_DENSITY = 0.0085;
const NIGHT_FOG_DENSITY = 0.0155;

const RIPPLE_POOL_SIZE = 22;
const SKY_LANTERN_COUNT = 22;
const SPARROW_COUNT = 4;
const NIGHT_LIGHT_COUNT = 6;
const SMOKE_PUFFS_PER_CHIMNEY = 3;

export class JiangnanEngine {
  private container: HTMLElement;
  private callbacks: EngineCallbacks;
  private rand: RandomSource;
  private manualClock: boolean;
  private detachCaptureBridge: () => void = () => {};
  private lastFrameMs = 0;
  private audio = new JiangnanAudio();

  private isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private cameraResetAnim = new CameraResetAnimator();
  private islandBounds: IslandBounds = {
    minX: -4,
    maxX: 4,
    minZ: -4,
    maxZ: 4,
    maxY: 1.6,
    centerX: 0,
    centerZ: 0,
    radiusXZ: 4,
  };

  // GPU-only post-processing pipeline for the build view
  private composer: EffectComposer | null = null;
  private inkLinePass: InkLinePass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private tiltShiftPass: ShaderPass | null = null;
  private buildEnvTexture: THREE.Texture;
  private imageryFlags = {
    rain: true,
    ripples: true,
    petals: true,
    fogCards: true,
    smoke: true,
  };
  /** 外部资源（含 CC0 阴天 HDRI）加载完成 Promise */
  public readonly ready: Promise<void>;

  private textures: ProceduralTextures;
  private materials: JiangnanMaterialLibrary;
  private geos: SharedGeometries;

  // Lighting
  private keyLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private rimLight: THREE.DirectionalLight;
  private nightLights: THREE.PointLight[] = [];

  // Procedural sky and water effects for the build view
  private skyDome: InkSkyDome;
  private waterSystem: RippledWaterSystem;
  private silkWater: SilkWaterSystem;
  private fog: THREE.FogExp2;

  // Atmospheric Particles & Living Creatures
  private atmosphere: AtmosphereState;
  private songSky: SongSkyDome;
  private rain: RainSystem;
  private mistBanks: MistBankSystem;
  private raindropTimer = 0;
  private rainHitAccumulator = 0;
  private ambienceTimer = 0;
  private sunDir = new THREE.Vector3(0.5, 0.7, 0.5);
  private rainFocus = new THREE.Vector3();
  private islandCenter = new THREE.Vector3();
  private environmentSettings: BuildEnvironmentSettings = { ...DEFAULT_BUILD_ENVIRONMENT_SETTINGS };
  private activeNightLightCount = 0;

  private skyLanternRoot = new THREE.Group();
  private skyLanterns: SkyLantern[] = [];
  private skyLanternMat: THREE.MeshBasicMaterial;
  private skyLanternTrailMat: THREE.MeshBasicMaterial;

  private sparrowRoot = new THREE.Group();
  private sparrows: Sparrow[] = [];
  private sparrowPerches: SparrowPerch[] = [];

  private smokeRoot = new THREE.Group();
  private smokePuffs: SmokePuff[] = [];
  private smokeSphereGeo = new THREE.SphereGeometry(0.065, 7, 6);

  // Pooled Water Ripples
  private ripples: WaterRipple[] = [];
  private rippleCursor = 0;

  // Townscaper Irregular Quad World State (v2: 6 环 470 格 + 增量骨架 + 撤销栈)
  private quadGrid: IrregularQuadGrid;
  private grid: VoxelGrid = new Map();
  private islandSeed = V2_DEFAULT_SEED;
  private history = new VoxelHistory(256);
  private skeletonSession!: SkeletonSession;
  private miniatureLook: MiniatureLookHandle | null = null;
  private unlockedWonders = new Set<WonderId>();
  private palette: PaletteId = DEFAULT_PALETTE_ID;
  private toolMode: ToolMode = 'build';
  private nightFactor = 0;
  private photoMode = false;

  // Built Scene Graph Containers
  private waterGridOverlay: WaterGridOverlay | null = null;
  private worldGroup = new THREE.Group();
  private reflectionGroup = new THREE.Group();
  private proxyGroup = new THREE.Group();
  private waterPickPlane: THREE.Mesh | null = null;
  private hoverPreview: HoverPreviewSystem;
  private demolishInk: DemolishInkSystem;
  private cellAnims = new Map<string, CellAnimEntry>();

  private proxyDisposables: THREE.BufferGeometry[] = [];
  private proxyMat = new THREE.MeshBasicMaterial({ visible: false });

  private placementPulses: PlacementPulse[] = [];

  // Interaction
  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();
  private pointerDownPos = { x: 0, y: 0, button: 0 };
  private isPointerDown = false;
  private lastHoverRaycast = 0;

  // Lifecycle
  private frameId = 0;
  private disposed = false;
  private lastTime = performance.now();
  private elapsedTime = 0;
  private resizeObserver: ResizeObserver;
  private seedCounter = 1;

  constructor(container: HTMLElement, callbacks: EngineCallbacks, options?: EngineOptions) {
    this.container = container;
    this.callbacks = callbacks;
    const capture = isCaptureMode();
    this.rand = options?.rand ?? (capture ? createSeededRandom(20261206) : defaultRandom);
    this.manualClock = options?.manualClock ?? capture;

    this.isSoftwareGl = this.detectSoftwareGl();

    // 1. Renderer — Cinema-grade miniature pipeline
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Keep mineral pigments aligned with their palette colors.
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // Keep counters across the composer passes; reset once immediately before each frame render.
    this.renderer.info.autoReset = false;

    const w = Math.max(container.clientWidth, 1);
    const h = Math.max(container.clientHeight, 1);
    this.renderer.setSize(w, h);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    // 2. Scene, Fog & Studio PMREM Environment
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#D8CBAA');
    this.fog = new THREE.FogExp2(_dayBg.getHex(), DAY_FOG_DENSITY);
    this.scene.fog = null;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.buildEnvTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.buildEnvTexture;
    this.scene.environmentIntensity = 0.36;
    pmrem.dispose();

    this.ready = Promise.resolve();

    // Wide build canvas with no island-boundary pan clamp
    this.camera = new THREE.PerspectiveCamera(30, w / h, 0.5, 1000);
    this.camera.position.set(12.6, 10.2, 7.6);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0.0, 1.0, 0.0);
    // Left drag rotates, middle drag/two-finger drag pans, and wheel/pinch zooms.
    this.controls.enableDamping = !this.manualClock && !this.isSoftwareGl;
    this.controls.dampingFactor = CAMERA_LIMITS.dampingFactor;
    this.controls.minPolarAngle = CAMERA_LIMITS.minPolarRad;
    this.controls.maxPolarAngle = CAMERA_LIMITS.maxPolarRad;
    this.controls.minDistance = CAMERA_LIMITS.minDistance;
    this.controls.maxDistance = CAMERA_LIMITS.maxDistance;
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = true;
    this.controls.zoomToCursor = true;
    this.controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.PAN,
      RIGHT: null,
    };
    this.controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };
    this.controls.rotateSpeed = 0.78;
    this.controls.panSpeed = 0.85;
    this.controls.zoomSpeed = 0.9;
    this.controls.addEventListener('start', () => {
      this.cameraResetAnim.cancel();
    });
    this.controls.update();

    // 4. Procedural Textures, Materials & Shared Geometries
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.textures = createProceduralTextures(maxAniso);
    this.materials = createMaterialLibrary(this.textures);
    this.geos = createSharedGeometries();

    // 5. Three-Point Oriental Lighting Rig + Local Night PointLights
    this.keyLight = new THREE.DirectionalLight(_daySun, 2.05);
    this.keyLight.position.set(14, 22, 12);
    this.keyLight.castShadow = !this.isSoftwareGl;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 2;
    this.keyLight.shadow.camera.far = 64;
    const d = 14.0;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.02;
    this.keyLight.shadow.radius = 2.6;
    this.scene.add(this.keyLight);
    this.scene.add(this.keyLight.target);

    this.hemiLight = new THREE.HemisphereLight(0xe8f1f5, 0x5a737a, 0.72);
    this.hemiLight.position.set(0, 22, 0);
    this.scene.add(this.hemiLight);

    this.rimLight = new THREE.DirectionalLight(0xcfe0e6, 0.36);
    this.rimLight.position.set(-11, 8, -12);
    this.scene.add(this.rimLight);

    for (let i = 0; i < NIGHT_LIGHT_COUNT; i++) {
      const pl = new THREE.PointLight(0xffb452, 0, 8.2, 1.65);
      pl.position.set(0, 1.4, 0);
      this.scene.add(pl);
      this.nightLights.push(pl);
    }

    // 6. Jiangnan Ink-Wash Mountain Sky Dome & Translucent Rippled Water (Legacy) + Silk Painting Water (Build F2)
    this.skyDome = createInkSkyDome();
    this.skyDome.mesh.visible = false;
    this.scene.add(this.skyDome.mesh);

    this.waterSystem = createRippledWaterSystem();
    this.waterSystem.group.visible = false;
    this.scene.add(this.waterSystem.group);

    this.atmosphere = createAtmosphere();
    this.songSky = createSongSkyDome(this.atmosphere);
    this.scene.add(this.songSky.mesh);

    this.silkWater = createSilkWaterSystem(this.atmosphere);
    this.scene.add(this.silkWater.group);

    // 7. Generate the broad procedural build canvas.
    this.quadGrid = createV2Grid(V2_DEFAULT_SEED);
    this.islandSeed = V2_DEFAULT_SEED;
    this.rebuildSubtleWaterGrid();
    this.rebuildWaterPickPlane();

    // B6 泥金/朱砂悬停提示（含底面加宽轮廓带 + 铅白/朱砂半透明体块 + 0.06s 平滑过渡）与删除淡墨痕系统
    this.hoverPreview = createHoverPreview();
    this.scene.add(this.hoverPreview.group);
    this.demolishInk = createDemolishInkSystem();
    this.scene.add(this.demolishInk.group);

    // Planar Reflection Mirror Layer (y = -0.02, scale.y = -1, renders beneath translucent water!)
    this.reflectionGroup.position.y = -0.02;
    this.reflectionGroup.scale.set(1, -1, 1);
    this.scene.add(this.reflectionGroup);

    // Main World & Proxy containers
    this.scene.add(this.worldGroup);
    this.proxyGroup.visible = false;
    this.scene.add(this.proxyGroup);

    // 8. Pooled expanding water ripples.
    const rippleGeo = new THREE.RingGeometry(0.18, 0.196, 32);
    rippleGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < RIPPLE_POOL_SIZE; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#2B4243',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(rippleGeo, mat);
      mesh.visible = false;
      mesh.position.y = 0.024;
      mesh.renderOrder = 4;
      this.scene.add(mesh);
      this.ripples.push({ mesh, mat, active: false, age: 0, duration: 0.6, maxScale: 3.2 });
    }

    // 9. Slanted Rain Streaks (江南烟雨)
    this.rain = createRainSystem(this.rand);
    this.rain.setPixelRatio(this.renderer.getPixelRatio());
    this.scene.add(this.rain.lines);
    this.scene.add(this.rain.splashes);

    // 9b. 留白雾带（低贴水面随风横移的宣纸雾团）
    this.mistBanks = createMistBanks(this.rand);
    this.scene.add(this.mistBanks.group);

    // 10. Rising Sky Lanterns (海上灯市 · 孔明灯)
    this.skyLanternMat = new THREE.MeshBasicMaterial({
      color: '#FFC978',
      transparent: true,
      opacity: 0,
    });
    this.skyLanternTrailMat = new THREE.MeshBasicMaterial({
      color: '#FF9E44',
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.initSkyLanterns();
    this.scene.add(this.skyLanternRoot);

    // 11. Floating Night River Lanterns (河灯), sparrows and chimney smoke.
    this.initSparrows();
    this.scene.add(this.sparrowRoot);
    this.scene.add(this.smokeRoot);

    // 12. Load the local build or the starter island.
    let initialVoxels: VoxelGrid | null = null;
    let migratedLegacySave = false;
    if (!capture) {
      const saved = loadIslandFromStorage();
      if (saved) {
        migratedLegacySave = saved.version !== 4;
        this.islandSeed = saved.seed;
        this.quadGrid = createV2Grid(
          saved.seed,
          saved.version === 4 ? saved.chunks : undefined,
        );
        this.rebuildSubtleWaterGrid();
        this.rebuildWaterPickPlane();
        const filtered: VoxelGrid = new Map();
        const loadedVoxels =
          saved.version !== 4
            ? remapLegacyIsland(
                saved,
                generateIrregularQuadGrid(
                  saved.seed,
                  saved.version === 2 ? V2_LEGACY_GRID_RINGS : V2_GRID_RINGS,
                ),
                this.quadGrid,
              )
            : saved.voxels;
        for (const voxel of loadedVoxels.values()) {
          if (this.inV2Bounds(voxel.quadId, voxel.y)) {
            filtered.set(coordKey(voxel.quadId, voxel.y), voxel);
          }
        }
        initialVoxels = filtered;
      }
    }
    this.loadIsland(initialVoxels ?? createV2DemoIsland(this.quadGrid), false);
    if (migratedLegacySave) this.persistCurrentIsland();

    // 13. GPU-Only Post-Processing (UnrealBloomPass for Night + Tilt-Shift Vignette + OutputPass)
    if (!this.isSoftwareGl) {
      this.setupPostProcessing(w, h);
      this.renderer.compile(this.scene, this.camera);
    }

    // 14. Bind Pointer, Resize & Context Loss Events
    this.bindEvents();
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);

    // 15. Expose render params hash & attach deterministic capture bridge if ?capture=1
    if (typeof window !== 'undefined') {
      window.__JIANGNAN_RENDER_HASH__ = this.computeRenderParamsHash();
    }
    if (isCaptureMode()) {
      this.detachCaptureBridge = attachCaptureBridge(this);
      if (typeof window !== 'undefined' && window.__JIANGNAN_CAPTURE__) {
        window.__JIANGNAN_CAPTURE__.ready = this.ready;
        window.__JIANGNAN_CAPTURE__.setImagery = (flags) => this.setImagery(flags);
        window.__JIANGNAN_CAPTURE__.applyEdits = (edits) => this.applyCaptureEdits(edits);
      }
    }

    // 16. Start Render Loop (skip RAF in manualClock / ?capture=1 mode)
    this.lastTime = performance.now();
    if (this.manualClock) {
      this.stepFrame(0, 0);
    } else {
      this.tick();
    }
  }

  private detectSoftwareGl(): boolean {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  }

  private setupPostProcessing(w: number, h: number): void {
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));

    // Multi-pass ink outlines for the building view.
    this.inkLinePass = new InkLinePass(this.scene, this.camera, this.worldGroup, w, h);
    this.composer.addPass(this.inkLinePass);

    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.0, 0.52, 0.8);
    this.composer.addPass(this.bloomPass);

    this.tiltShiftPass = new ShaderPass(TiltShiftVignetteShader);
    this.tiltShiftPass.uniforms.uResolution.value.set(w, h);
    this.tiltShiftPass.enabled = false;
    this.composer.addPass(this.tiltShiftPass);

    this.composer.addPass(new OutputPass());
  }

  /**
   * Traces subtle handcrafted organic quad edges on the water surface so players feel
   * the curved Townscaper water-town layout without breaking the painterly aesthetic.
   */
  private rebuildSubtleWaterGrid(): void {
    if (this.waterGridOverlay) {
      this.scene.remove(this.waterGridOverlay.mesh);
      this.waterGridOverlay.dispose();
      this.waterGridOverlay = null;
    }
    this.waterGridOverlay = createWaterGridOverlay(this.quadGrid);
    this.scene.add(this.waterGridOverlay.mesh);
  }

  private initSkyLanterns(): void {
    const lanternGeo = new THREE.CylinderGeometry(0.11, 0.08, 0.22, 6);
    const trailGeo = new THREE.ConeGeometry(0.055, 0.42, 6);
    trailGeo.rotateX(Math.PI);
    trailGeo.translate(0, -0.32, 0);

    for (let i = 0; i < SKY_LANTERN_COUNT; i++) {
      const group = new THREE.Group();
      group.add(new THREE.Mesh(lanternGeo, this.skyLanternMat));
      group.add(new THREE.Mesh(trailGeo, this.skyLanternTrailMat));

      const haloMat = new THREE.SpriteMaterial({
        map: this.textures.glowHalo,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const halo = new THREE.Sprite(haloMat);
      halo.scale.set(0.95, 0.95, 1);
      group.add(halo);

      const angle = (i / SKY_LANTERN_COUNT) * Math.PI * 2 + this.rand() * 0.5;
      const radius = 3.0 + this.rand() * 8.2;
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      const y = 1.6 + this.rand() * 9.5;

      group.position.set(x, y, z);
      this.skyLanternRoot.add(group);
      this.skyLanterns.push({
        group,
        halo,
        x,
        y,
        z,
        speedY: 0.28 + this.rand() * 0.25,
        driftPhase: this.rand() * Math.PI * 2,
        driftAmp: 0.35 + this.rand() * 0.45,
      });
    }
  }

  private initSparrows(): void {
    for (let i = 0; i < SPARROW_COUNT; i++) {
      const { group, wingL, wingR } = buildSparrow(this.geos, this.materials);
      group.scale.setScalar(1.7);
      this.sparrowRoot.add(group);
      const sparrow: Sparrow = {
        group,
        wingL,
        wingR,
        radiusX: 3.4 + i * 0.26,
        radiusZ: 3.0 + i * 0.22,
        baseY: 4.0 + (i % 2) * 0.35,
        speed: 0.26 + this.rand() * 0.13,
        phase: this.rand() * Math.PI * 2,
        index: i,
        state: 'flying',
        stateTime: this.rand() * 3.2,
        stateDuration: 7 + this.rand() * 8,
        transitionStart: new THREE.Vector3(),
        transitionControlA: new THREE.Vector3(),
        transitionControlB: new THREE.Vector3(),
        transitionEnd: new THREE.Vector3(),
        orbitTarget: new THREE.Vector3(),
        perch: null,
      };
      this.sparrows.push(sparrow);
    }
  }

  private updateNightLightPositions(openWater: readonly number[]): void {
    const activeCount = Math.min(this.nightLights.length, openWater.length);
    this.activeNightLightCount = 0;
    for (let i = 0; i < this.nightLights.length; i++) {
      const waterIndex = activeCount > 0 ? Math.floor(((i + 0.5) * openWater.length) / activeCount) : -1;
      const quad = waterIndex >= 0 ? this.quadGrid.quads[openWater[waterIndex]] : undefined;
      if (!quad) {
        this.nightLights[i].intensity = 0;
        continue;
      }
      this.nightLights[i].position.set(quad.center.x, 0.2, quad.center.z);
      this.activeNightLightCount++;
    }
  }

  /**
   * Rebuilds rising chimney smoke wisps anchored to active chimney rooftops (Day Rain mode).
   */
  private rebuildSmokePuffs(chimneys: ChimneySpot[]): void {
    while (this.smokeRoot.children.length > 0) {
      this.smokeRoot.remove(this.smokeRoot.children[0]);
    }
    for (const p of this.smokePuffs) {
      p.mat.dispose();
    }
    this.smokePuffs = [];

    for (const ch of chimneys) {
      for (let k = 0; k < SMOKE_PUFFS_PER_CHIMNEY; k++) {
        const mat = this.materials.smokeWisp.clone();
        const mesh = new THREE.Mesh(this.smokeSphereGeo, mat);
        mesh.position.set(ch.x, ch.y, ch.z);
        this.smokeRoot.add(mesh);
        const life = 2.4 + (k % 3) * 0.45;
        this.smokePuffs.push({
          mesh,
          mat,
          origin: new THREE.Vector3(ch.x, ch.y, ch.z),
          age: (k / SMOKE_PUFFS_PER_CHIMNEY) * life,
          life,
          driftX: -0.18 - (k % 2) * 0.06,
          driftZ: -0.08 + (k % 3) * 0.05,
        });
      }
    }
  }

  private inV2Bounds(quadId: number, y: number): boolean {
    return (
      Number.isInteger(quadId) &&
      Number.isInteger(y) &&
      quadId >= 0 &&
      quadId < this.quadGrid.quads.length &&
      y >= 0 &&
      y < V2_MAX_LAYERS
    );
  }

  private rebuildWaterPickPlane(): void {
    if (this.waterPickPlane) {
      this.scene.remove(this.waterPickPlane);
      this.waterPickPlane.geometry.dispose();
      (this.waterPickPlane.material as THREE.Material).dispose();
      this.waterPickPlane = null;
    }
    const pickGeo = new THREE.CircleGeometry(this.quadGrid.radius + 2.2, 48);
    pickGeo.rotateX(-Math.PI / 2);
    this.waterPickPlane = new THREE.Mesh(
      pickGeo,
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    this.waterPickPlane.position.y = 0.002;
    this.scene.add(this.waterPickPlane);
  }

  private extendCanvasToCamera(): void {
    const target = this.controls.target;
    const distance = this.camera.position.distanceTo(target);
    if (
      !ensureInfiniteGridAround(
        this.quadGrid,
        target.x,
        target.z,
        Math.max(14, distance * 0.9 + 8),
      )
    ) {
      return;
    }

    this.rebuildSubtleWaterGrid();
    this.rebuildWaterPickPlane();
    this.loadIsland(this.grid, false);
  }

  private persistCurrentIsland(): void {
    if (isCaptureMode()) return;
    saveIslandToStorage(
      this.grid,
      this.islandSeed,
      undefined,
      undefined,
      getInfiniteGridChunkKeys(this.quadGrid),
    );
  }

  private emitStats(): void {
    this.callbacks.onStatsChange({
      blockCount: this.grid.size,
      canUndo: this.history.canUndo,
      canRedo: this.history.canRedo,
      undoCount: this.history.undoCount,
      redoCount: this.history.redoCount,
    });
  }

  /**
   * Builds an exact 6-face non-indexed convex prism BufferGeometry for raycasting an irregular quad voxel.
   * 高度严格对齐新版 v2 骨架尺度（y=0 为台基 [0, PLINTH_HEIGHT]，y>=1 为楼层 [levelBottomY(y), levelTopY(y)]）。
   * Face index mapping (exact regardless of quad skew):
   *  - 0, 1: Top (+Y) -> stack above (y + 1)
   *  - 2, 3: Bottom (-Y) -> place below (y - 1)
   *  - 4, 5: Edge 0 -> neighbor quad.edges[0].neighborId
   *  - 6, 7: Edge 1 -> neighbor quad.edges[1].neighborId
   *  - 8, 9: Edge 2 -> neighbor quad.edges[2].neighborId
   *  - 10, 11: Edge 3 -> neighbor quad.edges[3].neighborId
   */
  private createQuadPrismProxyGeo(quad: QuadCell, yLayer: number): THREE.BufferGeometry {
    const [y0, y1] = voxelLayerYRange(yLayer);
    const v = quad.verts;
    const pos: number[] = [];

    const pushQuad = (
      a: [number, number, number],
      b: [number, number, number],
      c: [number, number, number],
      d: [number, number, number],
    ) => {
      pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    };

    // 0, 1: Top face (+Y normal)
    pushQuad([v[0].x, y1, v[0].z], [v[1].x, y1, v[1].z], [v[2].x, y1, v[2].z], [v[3].x, y1, v[3].z]);
    // 2, 3: Bottom face (-Y normal)
    pushQuad([v[0].x, y0, v[0].z], [v[3].x, y0, v[3].z], [v[2].x, y0, v[2].z], [v[1].x, y0, v[1].z]);
    // 4..11: Side edges 0..3 (outward normal)
    for (let ei = 0; ei < 4; ei++) {
      const a = v[ei];
      const b = v[(ei + 1) % 4];
      pushQuad([a.x, y0, a.z], [b.x, y0, b.z], [b.x, y1, b.z], [a.x, y1, a.z]);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.computeVertexNormals();
    return geo;
  }

  private spawnPlacementPulse(quad: QuadCell, yLayer: number): void {
    const [y0, y1] = voxelLayerYRange(yLayer);
    const cy = (y0 + y1) * 0.5;
    const geo = this.createQuadPrismProxyGeo(quad, yLayer);
    geo.translate(-quad.center.x, -cy, -quad.center.z);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xf4efe6,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(quad.center.x, cy, quad.center.z);
    mesh.scale.setScalar(0.01);
    mesh.renderOrder = 5;
    this.scene.add(mesh);
    this.placementPulses.push({ mesh, mat, geo, elapsed: 0, duration: 0.25 });
  }

  /** B6：清理过期动画条目并登记新落块及 1 环邻居微弹 */
  private pruneCellAnims(): void {
    const now = this.elapsedTime;
    for (const [k, entry] of this.cellAnims) {
      const ttl = entry.mode === 1 ? 0.36 : 0.20;
      if (now - entry.birthTime > ttl) {
        this.cellAnims.delete(k);
      }
    }
  }

  private registerCellAnim(quadId: number, y: number, mode: 1 | 2): void {
    const quad = this.quadGrid.quads[quadId];
    if (!quad) return;
    const key = coordKey(quadId, y);
    const existing = this.cellAnims.get(key);
    // 不让邻居微弹覆盖仍在播放中的新块落墨
    if (mode === 2 && existing && existing.mode === 1 && this.elapsedTime - existing.birthTime < 0.28) {
      return;
    }
    const [y0] = voxelLayerYRange(y);
    this.cellAnims.set(key, {
      birthTime: this.elapsedTime,
      mode,
      anchor: { x: quad.center.x, y: y0, z: quad.center.z },
    });
  }

  private registerNeighborsAnim(quadId: number, y: number): void {
    const quad = this.quadGrid.quads[quadId];
    if (!quad) return;
    for (const edge of quad.edges) {
      const nbId = edge.neighborId;
      if (nbId === null || nbId < 0) continue;
      if (this.grid.has(coordKey(nbId, y))) {
        this.registerCellAnim(nbId, y, 2);
      }
    }
    if (y > 0 && this.grid.has(coordKey(quadId, y - 1))) {
      this.registerCellAnim(quadId, y - 1, 2);
    }
  }

  private spawnRipple(wx: number, wz: number, maxScale = 2.8, duration = 0.6): void {
    const r = this.ripples[this.rippleCursor];
    this.rippleCursor = (this.rippleCursor + 1) % RIPPLE_POOL_SIZE;
    r.active = true;
    r.age = 0;
    r.duration = duration;
    r.maxScale = maxScale;
    r.mat.color.set('#2B4243');
    r.mesh.position.set(wx, 0.024, wz);
    r.mesh.scale.setScalar(0.35);
    r.mat.opacity = 0.65;
    r.mesh.visible = true;
  }

  private spawnWaterImpact(wx: number, wz: number, strength = 1): void {
    this.silkWater.impact(wx, wz, this.elapsedTime, strength);
    this.spawnRipple(wx, wz, 6.2 * strength, 1.25);
  }

  private rebuildSparrowPerches(skeleton: Skeleton): void {
    this.sparrowPerches = [];
    for (const roof of skeleton.roofs) {
      if (roof.pClass === 'P4') continue;
      const eaves = roof.edges?.filter((edge) => edge.kind === 'eave') ?? [];
      for (let edgeIndex = 0; edgeIndex < eaves.length; edgeIndex++) {
        const edge = eaves[edgeIndex];
        const dx = edge.b.x - edge.a.x;
        const dz = edge.b.z - edge.a.z;
        if (Math.hypot(dx, dz) < 0.36) continue;
        for (const [slot, t] of [0.32, 0.68].entries()) {
          const x = edge.a.x + dx * t;
          const z = edge.a.z + dz * t;
          this.sparrowPerches.push({
            key: `${roof.id}:${edgeIndex}:${slot}`,
            roofId: roof.id,
            position: new THREE.Vector3(x, roofWorldYAt(roof, x, z) + 0.015, z),
            heading: Math.atan2(dx, dz),
          });
        }
      }
    }

    for (const sparrow of this.sparrows) {
      if (!sparrow.perch) continue;
      const updated = this.sparrowPerches.find((perch) => perch.key === sparrow.perch?.key);
      if (updated) sparrow.perch = updated;
      else this.beginSparrowTakeoff(sparrow);
    }
  }

  private chooseSparrowPerch(sparrow: Sparrow): SparrowPerch | null {
    if (this.sparrowPerches.length === 0) return null;
    const start = Math.floor(this.rand() * this.sparrowPerches.length);
    for (let offset = 0; offset < this.sparrowPerches.length; offset++) {
      const perch = this.sparrowPerches[(start + offset) % this.sparrowPerches.length];
      const occupied = this.sparrows.some((other) =>
        other !== sparrow &&
        other.perch !== null &&
        other.perch.position.distanceToSquared(perch.position) < 0.55 * 0.55,
      );
      if (!occupied) return perch;
    }
    return null;
  }

  private beginSparrowLanding(sparrow: Sparrow, perch: SparrowPerch): void {
    sparrow.state = 'landing';
    sparrow.stateTime = 0;
    sparrow.stateDuration = 0.72 + this.rand() * 0.42;
    sparrow.transitionStart.copy(sparrow.group.position);
    sparrow.transitionEnd.copy(perch.position);
    sparrow.transitionEnd.y += 0.085;

    const angle = this.elapsedTime * sparrow.speed + sparrow.phase;
    const vx = -Math.sin(angle) * sparrow.radiusX;
    const vz = Math.cos(angle) * sparrow.radiusZ;
    const speed = Math.hypot(vx, vz) || 1;
    sparrow.transitionControlA
      .copy(sparrow.transitionStart)
      .add(new THREE.Vector3((vx / speed) * 0.42, 0.28, (vz / speed) * 0.42));
    sparrow.transitionControlB
      .copy(sparrow.transitionEnd)
      .add(new THREE.Vector3((-vx / speed) * 0.16, 0.16, (-vz / speed) * 0.16));
    sparrow.perch = perch;
  }

  private beginSparrowTakeoff(sparrow: Sparrow): void {
    if (sparrow.state === 'flying' || sparrow.state === 'takeoff') return;
    sparrow.state = 'takeoff';
    sparrow.stateTime = 0;
    sparrow.stateDuration = 0.58 + this.rand() * 0.34;
    sparrow.transitionStart.copy(sparrow.group.position);
    this.getSparrowOrbitTarget(sparrow, sparrow.transitionEnd);
    sparrow.transitionEnd.y += 0.16;

    const heading = sparrow.perch?.heading ?? sparrow.group.rotation.y;
    const direction = this.rand() < 0.5 ? 1 : -1;
    const dx = Math.sin(heading) * direction;
    const dz = Math.cos(heading) * direction;
    sparrow.transitionControlA
      .copy(sparrow.transitionStart)
      .add(new THREE.Vector3(dx * 0.18, 0.34, dz * 0.18));
    sparrow.transitionControlB
      .copy(sparrow.transitionEnd)
      .add(new THREE.Vector3(-dx * 0.24, 0.22, -dz * 0.24));
    sparrow.perch = null;
  }

  private disturbSparrowsNearEdit(quadId: number, y: number): void {
    const quad = this.quadGrid.quads[quadId];
    if (!quad) return;
    const [floorY, roofY] = voxelLayerYRange(y);
    const editY = (floorY + roofY) * 0.5;
    for (const sparrow of this.sparrows) {
      if (!sparrow.perch || (sparrow.state !== 'perched' && sparrow.state !== 'landing')) continue;
      const dx = sparrow.perch.position.x - quad.center.x;
      const dz = sparrow.perch.position.z - quad.center.z;
      if (
        Math.hypot(dx, dz) <= 1.8 &&
        Math.abs(sparrow.perch.position.y - editY) <= 2.4
      ) {
        this.beginSparrowTakeoff(sparrow);
      }
    }
  }

  private getSparrowOrbitTarget(sparrow: Sparrow, target: THREE.Vector3): void {
    const radius = this.islandBounds.radiusXZ;
    sparrow.radiusX = Math.max(2.4, radius * 0.76) + sparrow.index * 0.18;
    sparrow.radiusZ = Math.max(2.2, radius * 0.72) + sparrow.index * 0.16;
    sparrow.baseY = Math.max(3.2, Math.min(this.islandBounds.maxY + 0.9, 6.0)) +
      (sparrow.index % 2) * 0.2;
    const angle = this.elapsedTime * sparrow.speed + sparrow.phase;
    target.set(
      this.islandBounds.centerX + Math.cos(angle) * sparrow.radiusX +
        Math.sin(angle * 1.7 + sparrow.phase) * 0.13,
      sparrow.baseY + Math.sin(angle * 2.1 + sparrow.phase) * 0.18,
      this.islandBounds.centerZ + Math.sin(angle) * sparrow.radiusZ +
        Math.cos(angle * 1.4 + sparrow.phase) * 0.12,
    );
  }

  private sampleSparrowTransition(sparrow: Sparrow, progress: number): void {
    const p0 = sparrow.transitionStart;
    const p1 = sparrow.transitionControlA;
    const p2 = sparrow.transitionControlB;
    const p3 = sparrow.transitionEnd;
    const u = 1 - progress;
    sparrow.group.position.set(
      u * u * u * p0.x + 3 * u * u * progress * p1.x +
        3 * u * progress * progress * p2.x + progress * progress * progress * p3.x,
      u * u * u * p0.y + 3 * u * u * progress * p1.y +
        3 * u * progress * progress * p2.y + progress * progress * progress * p3.y,
      u * u * u * p0.z + 3 * u * u * progress * p1.z +
        3 * u * progress * progress * p2.z + progress * progress * progress * p3.z,
    );
    sparrow.orbitTarget.set(
      3 * u * u * (p1.x - p0.x) + 6 * u * progress * (p2.x - p1.x) +
        3 * progress * progress * (p3.x - p2.x),
      3 * u * u * (p1.y - p0.y) + 6 * u * progress * (p2.y - p1.y) +
        3 * progress * progress * (p3.y - p2.y),
      3 * u * u * (p1.z - p0.z) + 6 * u * progress * (p2.z - p1.z) +
        3 * progress * progress * (p3.z - p2.z),
    );
    const velocity = sparrow.orbitTarget;
    sparrow.group.rotation.y = Math.atan2(velocity.x, velocity.z);
    sparrow.group.rotation.x = -Math.atan2(
      velocity.y,
      Math.hypot(velocity.x, velocity.z),
    );
    sparrow.group.rotation.z = Math.sin(progress * Math.PI) * 0.12;
  }

  private updateSparrows(dt: number): void {
    for (const sparrow of this.sparrows) {
      sparrow.stateTime += dt;
      this.getSparrowOrbitTarget(sparrow, sparrow.orbitTarget);

      if (sparrow.state === 'flying' && sparrow.stateTime >= sparrow.stateDuration) {
        const perch = this.chooseSparrowPerch(sparrow);
        if (perch) this.beginSparrowLanding(sparrow, perch);
        else {
          sparrow.stateTime = 0;
          sparrow.stateDuration = 2.5 + this.rand() * 4.5;
        }
      }

      let flapStrength = 1;
      if (sparrow.state === 'flying') {
        const angle = this.elapsedTime * sparrow.speed + sparrow.phase;
        sparrow.group.position.copy(sparrow.orbitTarget);
        const vx = -Math.sin(angle) * sparrow.radiusX;
        const vz = Math.cos(angle) * sparrow.radiusZ;
        sparrow.group.rotation.y = Math.atan2(vx, vz);
        sparrow.group.rotation.x = Math.sin(angle * 2 + sparrow.phase) * 0.05;
        sparrow.group.rotation.z = Math.sin(angle + sparrow.phase) * 0.12;
      } else if (sparrow.state === 'landing') {
        const progress = Math.min(1, sparrow.stateTime / sparrow.stateDuration);
        const eased = progress * progress * (3 - 2 * progress);
        this.sampleSparrowTransition(sparrow, eased);
        flapStrength = 0.3 + (1 - progress) * 0.7;
        if (progress >= 1) {
          sparrow.state = 'perched';
          sparrow.stateTime = 0;
          sparrow.stateDuration = 3.2 + this.rand() * 7.5;
          sparrow.group.rotation.set(0, sparrow.perch?.heading ?? 0, 0);
        }
      } else if (sparrow.state === 'perched' && sparrow.perch) {
        sparrow.group.position.copy(sparrow.perch.position);
        sparrow.group.position.y += 0.085 + Math.sin(this.elapsedTime * 2.4 + sparrow.phase) * 0.004;
        sparrow.group.rotation.set(
          Math.sin(this.elapsedTime * 1.7 + sparrow.phase) * 0.025,
          sparrow.perch.heading,
          0,
        );
        sparrow.wingL.rotation.z = 0.92;
        sparrow.wingR.rotation.z = -0.92;
        if (sparrow.stateTime >= sparrow.stateDuration) this.beginSparrowTakeoff(sparrow);
      } else if (sparrow.state === 'takeoff') {
        const progress = Math.min(1, sparrow.stateTime / sparrow.stateDuration);
        this.sampleSparrowTransition(sparrow, progress * progress * (3 - 2 * progress));
        if (progress >= 1) {
          sparrow.state = 'flying';
          sparrow.stateTime = 0;
          sparrow.stateDuration = 6.5 + this.rand() * 9.5;
        }
      }

      if (sparrow.state !== 'perched') {
        const flap = Math.sin(this.elapsedTime * 16.5 + sparrow.phase) * 0.48 * flapStrength;
        sparrow.wingL.rotation.z = flap;
        sparrow.wingR.rotation.z = -flap;
      }
    }
  }

  private extractWondersFromSkeleton(skeleton: Skeleton): Set<WonderId> {
    const active = new Set<WonderId>();
    if (skeleton.supports.some((s) => s.kind === 'arch_bridge')) {
      active.add('bridge');
    }
    if (skeleton.features.some((f) => f.kind === 'pond')) {
      active.add('courtyard');
    }
    if (skeleton.features.some((f) => f.kind === 'tower')) {
      active.add('pagoda');
    }
    if (skeleton.features.some((f) => f.kind === 'pavilion')) {
      active.add('pavilion');
    }
    return active;
  }

  /**
   * 由当前 SkeletonSession 的最新骨架重建素模外观、倒影镜像、射线拾取代理与氛围挂点。
   */
  private rebuildWorldFromSkeleton(announceNewWonders: boolean): void {
    const skeleton = this.skeletonSession.getSkeleton();

    // 1. 清理上一帧的素模外观与拾取代理
    while (this.worldGroup.children.length > 0) {
      this.worldGroup.remove(this.worldGroup.children[0]);
    }
    while (this.reflectionGroup.children.length > 0) {
      this.reflectionGroup.remove(this.reflectionGroup.children[0]);
    }
    while (this.proxyGroup.children.length > 0) {
      this.proxyGroup.remove(this.proxyGroup.children[0]);
    }
    if (this.miniatureLook) {
      this.miniatureLook.dispose();
      this.miniatureLook = null;
    }
    for (const g of this.proxyDisposables) g.dispose();
    this.proxyDisposables = [];

    // 2. 构建新版 v2 素模外观（按材质合并缓冲，携带 B6 逐块落墨/邻居微弹与 B8 确定性生活细节）
    this.islandBounds = computeIslandBounds(this.grid, this.quadGrid);
    this.rebuildSparrowPerches(skeleton);
    this.pruneCellAnims();
    this.updateNightLightPositions(skeleton.openWater);
    this.miniatureLook = buildMiniatureLook(skeleton, this.quadGrid, this.cellAnims, this.islandSeed);
    this.worldGroup.add(this.miniatureLook.group);

    // 3. 为每个体素保留透明点击代理网格供精准射线拾取（支持 y = 0..6）
    for (const voxel of this.grid.values()) {
      const quad = this.quadGrid.quads[voxel.quadId];
      if (!quad) continue;
      const proxyGeo = this.createQuadPrismProxyGeo(quad, voxel.y);
      this.proxyDisposables.push(proxyGeo);
      const proxy = new THREE.Mesh(proxyGeo, this.proxyMat);
      proxy.userData.coord = { quadId: voxel.quadId, y: voxel.y } as VoxelCoord;
      this.proxyGroup.add(proxy);
    }

    // 4. 构建水下平面倒影镜像
    const mirrorClone = this.miniatureLook.group.clone(true);
    mirrorClone.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.castShadow = false;
        obj.receiveShadow = false;
        obj.renderOrder = 1;
      }
    });
    this.reflectionGroup.add(mirrorClone);

    // 5. 从骨架挂点重建烟囱炊烟（R19）
    const chimneys: ChimneySpot[] = [];
    for (let i = 0; i < skeleton.anchors.length; i++) {
      const a = skeleton.anchors[i];
      if (a.kind === 'chimney') {
        chimneys.push({
          key: `chimney_${i}`,
          x: a.pos.x,
          y: a.pos.y,
          z: a.pos.z,
        });
      }
    }
    this.rebuildSmokePuffs(chimneys);

    // 7. 统计奇观解锁并通知 HUD
    const activeWonders = this.extractWondersFromSkeleton(skeleton);
    const newlyUnlocked: WonderId[] = [];
    for (const w of activeWonders) {
      if (!this.unlockedWonders.has(w)) {
        this.unlockedWonders.add(w);
        newlyUnlocked.push(w);
      }
    }

    this.emitStats();

    if (announceNewWonders && newlyUnlocked.length > 0) {
      this.audio.playWonderUnlock();
    }
  }

  public loadIsland(newGrid: VoxelGrid, animateAll = true): void {
    this.grid = newGrid;
    const nextRevision = this.skeletonSession ? this.skeletonSession.getSkeleton().revision + 1 : 0;
    this.skeletonSession = new SkeletonSession(
      this.quadGrid,
      this.grid,
      this.islandSeed,
      nextRevision,
    );
    this.rebuildWorldFromSkeleton(animateAll);
    if (animateAll) {
      this.spawnRipple(0, 0, 5.4, 1.15);
    }
  }

  public generateRandomIsland(): void {
    this.seedCounter += 1;
    const seed = (V2_DEFAULT_SEED + this.seedCounter * 9973) >>> 0;
    this.islandSeed = seed;
    this.audio.playUiTap();
    this.history.clear();
    this.quadGrid = createV2Grid(seed);
    this.rebuildSubtleWaterGrid();
    this.rebuildWaterPickPlane();
    this.loadIsland(createV2RandomIsland(this.quadGrid, seed), true);
    this.persistCurrentIsland();
  }

  public clearIsland(): void {
    if (this.grid.size === 0) return;
    this.audio.playDemolish();
    this.history.recordClear(this.grid);
    this.grid = new Map();
    const nextRevision = this.skeletonSession.getSkeleton().revision + 1;
    this.skeletonSession = new SkeletonSession(
      this.quadGrid,
      this.grid,
      this.islandSeed,
      nextRevision,
    );
    this.rebuildWorldFromSkeleton(false);
    this.persistCurrentIsland();
    this.spawnRipple(0, 0, 4.8, 1.0);
  }

  public undo(): boolean {
    const delta = this.history.undo(this.grid);
    if (!delta) return false;
    const ops: EditOp[] = [];
    for (const v of delta.removed) {
      this.disturbSparrowsNearEdit(v.quadId, v.y);
      ops.push({ type: 'remove', quadId: v.quadId, y: v.y });
    }
    for (const v of delta.added) {
      this.disturbSparrowsNearEdit(v.quadId, v.y);
      ops.push({
        type: 'add',
        quadId: v.quadId,
        y: v.y,
        palette: v.palette,
        placedAt: v.placedAt,
      });
    }
    this.skeletonSession.applyEdits(this.grid, ops);
    this.audio.playUiTap();
    this.rebuildWorldFromSkeleton(false);
    this.persistCurrentIsland();
    return true;
  }

  public redo(): boolean {
    const delta = this.history.redo(this.grid);
    if (!delta) return false;
    const ops: EditOp[] = [];
    for (const v of delta.removed) {
      this.disturbSparrowsNearEdit(v.quadId, v.y);
      ops.push({ type: 'remove', quadId: v.quadId, y: v.y });
    }
    for (const v of delta.added) {
      this.disturbSparrowsNearEdit(v.quadId, v.y);
      ops.push({
        type: 'add',
        quadId: v.quadId,
        y: v.y,
        palette: v.palette,
        placedAt: v.placedAt,
      });
    }
    this.skeletonSession.applyEdits(this.grid, ops);
    this.audio.playUiTap();
    this.rebuildWorldFromSkeleton(false);
    this.persistCurrentIsland();
    return true;
  }

  public getHistoryState(): {
    canUndo: boolean;
    canRedo: boolean;
    undoCount: number;
    redoCount: number;
  } {
    return {
      canUndo: this.history.canUndo,
      canRedo: this.history.canRedo,
      undoCount: this.history.undoCount,
      redoCount: this.history.redoCount,
    };
  }

  public exportIslandText(): string {
    return serializeIsland(this.grid, this.islandSeed, getInfiniteGridChunkKeys(this.quadGrid));
  }

  public importIslandText(text: string): boolean {
    const loaded = deserializeIsland(text);
    const nextQuadGrid = createV2Grid(
      loaded.seed,
      loaded.version === 4 ? loaded.chunks : undefined,
    );
    const loadedVoxels =
      loaded.version === 2
        ? remapLegacyIsland(
            loaded,
            generateIrregularQuadGrid(loaded.seed, V2_LEGACY_GRID_RINGS),
            nextQuadGrid,
          )
        : loaded.version === 3
          ? remapLegacyIsland(
              loaded,
              generateIrregularQuadGrid(loaded.seed, V2_GRID_RINGS),
              nextQuadGrid,
            )
          : loaded.voxels;
    const filtered: VoxelGrid = new Map();
    for (const voxel of loadedVoxels.values()) {
      if (
        Number.isInteger(voxel.quadId) &&
        voxel.quadId >= 0 &&
        voxel.quadId < nextQuadGrid.quads.length &&
        Number.isInteger(voxel.y) &&
        voxel.y >= 0 &&
        voxel.y < V2_MAX_LAYERS
      ) {
        filtered.set(coordKey(voxel.quadId, voxel.y), voxel);
      }
    }
    if (filtered.size !== loadedVoxels.size) {
      throw new Error('存档中包含超出有效画布范围的体素坐标，未加载。');
    }

    this.islandSeed = loaded.seed;
    this.quadGrid = nextQuadGrid;
    this.rebuildSubtleWaterGrid();
    this.rebuildWaterPickPlane();
    this.history.clear();
    this.loadIsland(filtered, false);
    this.persistCurrentIsland();
    return true;
  }

  public applyCaptureEdits(
    edits: Array<{ op: 'add' | 'remove'; quadId: number; y: number; palette?: PaletteId }>,
  ): void {
    const ops: EditOp[] = [];
    for (const e of edits) {
      const key = coordKey(e.quadId, e.y);
      if (e.op === 'add') {
        if (!this.inV2Bounds(e.quadId, e.y)) continue;
        this.disturbSparrowsNearEdit(e.quadId, e.y);
        const pal: PaletteId = e.palette ?? this.palette;
        const prev = this.grid.get(key);
        const voxel: VoxelData = {
          quadId: e.quadId,
          y: e.y,
          palette: pal,
          placedAt: this.elapsedTime,
        };
        this.grid.set(key, voxel);
        this.history.recordPlace(e.quadId, e.y, pal, this.elapsedTime, prev);
        ops.push({
          type: 'add',
          quadId: e.quadId,
          y: e.y,
          palette: pal,
          placedAt: this.elapsedTime,
        });
        this.registerCellAnim(e.quadId, e.y, 1);
        this.registerNeighborsAnim(e.quadId, e.y);
        const qAdd = this.quadGrid.quads[e.quadId];
        if (qAdd && e.y === 0) this.spawnWaterImpact(qAdd.center.x, qAdd.center.z);
      } else {
        const prev = this.grid.get(key);
        if (!prev) continue;
        this.disturbSparrowsNearEdit(e.quadId, e.y);
        this.grid.delete(key);
        this.history.recordRemove(prev);
        ops.push({ type: 'remove', quadId: e.quadId, y: e.y });
        const qRem = this.quadGrid.quads[e.quadId];
        if (qRem) {
          this.demolishInk.spawn(qRem, e.y, prev.palette);
          if (e.y === 0) this.spawnWaterImpact(qRem.center.x, qRem.center.z, 0.72);
        }
        this.registerNeighborsAnim(e.quadId, e.y);
      }
    }
    if (ops.length > 0) {
      this.skeletonSession.applyEdits(this.grid, ops);
      this.rebuildWorldFromSkeleton(false);
    }
  }

  /**
   * B7 相机复位：在 0.5 秒内平滑回到能完整看到整座岛的位置（双击空白水面或按 F 键触发）
   */
  public resetCameraView(durationSec: number = CAMERA_LIMITS.resetDurationSec): void {
    this.islandBounds = computeIslandBounds(this.grid, this.quadGrid);
    const goal = computeResetCameraPose(this.islandBounds, this.camera.fov, this.camera.aspect);
    this.cameraResetAnim.start(this.camera.position, this.controls.target, goal, durationSec);
  }

  public setPalette(palette: PaletteId): void {
    this.palette = palette;
    this.audio.playUiTap();
  }

  public setToolMode(mode: ToolMode): void {
    this.toolMode = mode;
    this.audio.playUiTap();
  }

  public setMuted(muted: boolean): void {
    this.audio.setMuted(muted);
  }

  public setAmbienceVolume(volume: number): void {
    this.audio.setAmbienceVolume(volume);
  }

  public setMusicEnabled(enabled: boolean): void {
    this.audio.setMusicEnabled(enabled);
  }

  public setPhotoMode(enabled: boolean): void {
    this.photoMode = enabled;
    if (enabled) {
      this.hoverPreview.hide();
      this.waterGridOverlay?.setCursor(0, 0, false, true);
    }
  }

  /**
   * Computes exact irregular-quad raycast target for building or demolishing.
   */
  private pickCell(
    clientX: number,
    clientY: number,
    action: ToolMode,
  ): { coord: VoxelCoord; isDemolish: boolean } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;

    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(this.pointerNdc, this.camera);

    // 1. Intersect occupied irregular-quad prism proxies
    const proxyHits = this.raycaster.intersectObjects(this.proxyGroup.children, false);
    if (proxyHits.length > 0) {
      const hit = proxyHits[0];
      const hitCoord = hit.object.userData.coord as VoxelCoord | undefined;
      if (!hitCoord) return null;

      if (action === 'demolish') {
        return { coord: hitCoord, isDemolish: true };
      }

      const fIdx = hit.faceIndex ?? 0;
      const quad = this.quadGrid.quads[hitCoord.quadId];
      if (!quad) return null;

      let nextQuadId: number | null = hitCoord.quadId;
      let nextY = hitCoord.y;

      if (fIdx <= 1) {
        // Top face (+Y) -> 往上加一层
        nextY = hitCoord.y + 1;
      } else if (fIdx <= 3) {
        // Bottom face (-Y) -> 往下加一层
        nextY = hitCoord.y - 1;
      } else {
        // Side face edge 0..3 -> 相邻格同层加一块
        const edgeIdx = Math.min(3, Math.floor((fIdx - 4) / 2));
        nextQuadId = quad.edges[edgeIdx].neighborId;
      }

      if (nextQuadId !== null && this.inV2Bounds(nextQuadId, nextY)) {
        return { coord: { quadId: nextQuadId, y: nextY }, isDemolish: false };
      }
      return null;
    }

    // 2. Build mode on water surface -> 点击水面加第 0 层台基
    if (action === 'build' && this.waterPickPlane) {
      const waterHits = this.raycaster.intersectObject(this.waterPickPlane, false);
      if (waterHits.length > 0) {
        const p = waterHits[0].point;
        const quad = findQuadAtPoint(this.quadGrid, p.x, p.z);
        if (quad) {
          return { coord: { quadId: quad.id, y: 0 }, isDemolish: false };
        }
      }
    }

    return null;
  }

  private performAction(clientX: number, clientY: number, action: ToolMode): void {
    const picked = this.pickCell(clientX, clientY, action);
    if (!picked) return;

    const { quadId, y } = picked.coord;
    const quad = this.quadGrid.quads[quadId];
    if (!quad) return;

    const key = coordKey(quadId, y);

    if (picked.isDemolish) {
      const prev = this.grid.get(key);
      if (prev) {
        this.disturbSparrowsNearEdit(quadId, y);
        this.grid.delete(key);
        this.history.recordRemove(prev);
        this.skeletonSession.applyEdit(this.grid, { type: 'remove', quadId, y });
        this.audio.playDemolish();
        this.demolishInk.spawn(quad, y, prev.palette);
        this.registerNeighborsAnim(quadId, y);
        if (y === 0) this.spawnWaterImpact(quad.center.x, quad.center.z, 0.72);
        this.rebuildWorldFromSkeleton(true);
        this.persistCurrentIsland();
      }
      return;
    }

    if (this.inV2Bounds(quadId, y) && !this.grid.has(key)) {
      this.disturbSparrowsNearEdit(quadId, y);
      const voxel: VoxelData = {
        quadId,
        y,
        palette: this.palette,
        placedAt: this.elapsedTime,
      };
      this.grid.set(key, voxel);
      this.history.recordPlace(quadId, y, this.palette, this.elapsedTime);
      this.skeletonSession.applyEdit(this.grid, {
        type: 'add',
        quadId,
        y,
        palette: this.palette,
        placedAt: this.elapsedTime,
      });
      this.audio.playPlace(y);
      this.registerCellAnim(quadId, y, 1);
      this.registerNeighborsAnim(quadId, y);
      if (y === 0) this.spawnWaterImpact(quad.center.x, quad.center.z);
      this.rebuildWorldFromSkeleton(true);
      this.persistCurrentIsland();
    }
  }

  private updateHover(clientX: number, clientY: number): void {
    if (this.photoMode) {
      this.hoverPreview.hide();
      this.waterGridOverlay?.setCursor(0, 0, false);
      this.renderer.domElement.style.cursor = 'default';
      return;
    }
    const now = performance.now();
    if (now - this.lastHoverRaycast < 24) return;
    this.lastHoverRaycast = now;

    const picked = this.pickCell(clientX, clientY, this.toolMode);
    if (!picked) {
      this.hoverPreview.hide();
      this.waterGridOverlay?.setCursor(0, 0, false);
      this.renderer.domElement.style.cursor = 'not-allowed';
      return;
    }

    const quad = this.quadGrid.quads[picked.coord.quadId];
    if (!quad || (!picked.isDemolish && !this.inV2Bounds(picked.coord.quadId, picked.coord.y))) {
      this.hoverPreview.hide();
      this.waterGridOverlay?.setCursor(0, 0, false);
      this.renderer.domElement.style.cursor = 'not-allowed';
      return;
    }

    this.renderer.domElement.style.cursor = 'default';
    this.hoverPreview.setTarget(quad, picked.coord.y, picked.isDemolish, false);
    this.waterGridOverlay?.setCursor(quad.center.x, quad.center.z, true, false);
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement;

    const onPointerDown = (e: PointerEvent) => {
      if (this.photoMode) return;
      this.audio.unlock();
      this.isPointerDown = true;
      this.pointerDownPos = { x: e.clientX, y: e.clientY, button: e.button };
    };

    const onPointerMove = (e: PointerEvent) => {
      if (this.photoMode) return;
      if (!this.isPointerDown) {
        this.updateHover(e.clientX, e.clientY);
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!this.isPointerDown || this.photoMode) return;
      this.isPointerDown = false;

      const dist = Math.hypot(e.clientX - this.pointerDownPos.x, e.clientY - this.pointerDownPos.y);
      if (dist < CLICK_DRAG_THRESHOLD_PX) {
        if (this.pointerDownPos.button === 2) {
          this.performAction(e.clientX, e.clientY, 'demolish');
        } else if (this.pointerDownPos.button === 0) {
          this.performAction(e.clientX, e.clientY, this.toolMode);
        }
        this.updateHover(e.clientX, e.clientY);
      }
    };

    const onDblClick = (e: MouseEvent) => {
      if (this.photoMode) return;
      const rect = dom.getBoundingClientRect();
      this.pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      this.raycaster.setFromCamera(this.pointerNdc, this.camera);
      // 仅当双击空白水面（未命中任何已有建筑/台基代理体）时触发 0.5 秒复位
      const hitVoxel = this.raycaster.intersectObjects(this.proxyGroup.children, false);
      if (hitVoxel.length === 0) {
        this.resetCameraView();
      }
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();
    const onPointerLeave = () => {
      this.isPointerDown = false;
      this.hoverPreview.hide();
      this.waterGridOverlay?.setCursor(0, 0, false);
      this.renderer.domElement.style.cursor = 'default';
    };
    const onContextLost = (e: Event) => e.preventDefault();

    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('dblclick', onDblClick);
    dom.addEventListener('pointerleave', onPointerLeave);
    dom.addEventListener('contextmenu', onContextMenu);
    dom.addEventListener('webglcontextlost', onContextLost);

    this.unbindEvents = () => {
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointermove', onPointerMove);
      dom.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('dblclick', onDblClick);
      dom.removeEventListener('pointerleave', onPointerLeave);
      dom.removeEventListener('contextmenu', onContextMenu);
      dom.removeEventListener('webglcontextlost', onContextLost);
    };
  }

  private unbindEvents: () => void = () => {};

  private handleResize(): void {
    if (this.disposed) return;
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.composer) {
      this.composer.setSize(w, h);
    }
    if (this.tiltShiftPass) {
      this.tiltShiftPass.uniforms.uResolution.value.set(w, h);
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (!gl || typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private updateAtmosphereBlend(dt: number): void {
    const env = this.environmentSettings;
    const timeOfDay = getTimeOfDayState(env.timeOfDay);
    this.nightFactor = timeOfDay.nightFactor;
    const azimuth = THREE.MathUtils.degToRad(env.sunAzimuthDeg);
    const elevation = THREE.MathUtils.degToRad(env.sunElevationDeg);
    this.sunDir.set(
      Math.cos(azimuth) * Math.cos(elevation),
      Math.sin(elevation),
      Math.sin(azimuth) * Math.cos(elevation),
    );
    this.islandCenter.set(this.islandBounds.centerX, 0, this.islandBounds.centerZ);
    this.atmosphere.update(dt, env, this.sunDir, this.islandCenter);
    const atmo = this.atmosphere;
    const au = atmo.uniforms;
    const paletteFrom = TIME_OF_DAY_PALETTE[timeOfDay.paletteFrom];
    const paletteTo = TIME_OF_DAY_PALETTE[timeOfDay.paletteTo];
    _timePaletteHorizon.copy(paletteFrom.horizon).lerp(paletteTo.horizon, timeOfDay.paletteBlend);
    _timePaletteZenith.copy(paletteFrom.zenith).lerp(paletteTo.zenith, timeOfDay.paletteBlend);
    _timePaletteMist.copy(paletteFrom.mist).lerp(paletteTo.mist, timeOfDay.paletteBlend);
    _timePaletteCloudLight.copy(paletteFrom.cloudLight).lerp(paletteTo.cloudLight, timeOfDay.paletteBlend);
    _timePaletteCloudShade.copy(paletteFrom.cloudShade).lerp(paletteTo.cloudShade, timeOfDay.paletteBlend);
    _timePaletteSea.copy(paletteFrom.sea).lerp(paletteTo.sea, timeOfDay.paletteBlend);
    const paletteMix = 0.32 + this.nightFactor * 0.5;
    au.uHorizonColor.value.lerp(_timePaletteHorizon, paletteMix);
    au.uZenithColor.value.lerp(_timePaletteZenith, paletteMix);
    au.uMistColor.value.lerp(_timePaletteMist, paletteMix);
    au.uCloudLight.value.lerp(_timePaletteCloudLight, paletteMix * 0.72);
    au.uCloudShade.value.lerp(_timePaletteCloudShade, paletteMix * 0.72);
    au.uSeaDeep.value.lerp(_timePaletteSea, paletteMix);
    miniatureDetailUniforms.uNightFactor.value = this.nightFactor;

    // 天穹与雾色：雾融入地平雾带，背景色作为无天穹时的兜底
    _tmpColor.copy(au.uMistColor.value);
    (this.scene.background as THREE.Color).copy(_tmpColor);
    this.fog.color.copy(au.uMistColor.value);
    this.fog.density = 0.004 + 0.03 * au.uFog.value + 0.004 * au.uRain.value;
    this.scene.fog = this.imageryFlags.fogCards ? this.fog : null;

    this.skyDome.mesh.visible = false;
    this.waterSystem.group.visible = false;
    this.silkWater.setVisible(true);
    this.silkWater.setIsland(this.islandBounds.centerX, this.islandBounds.centerZ, this.islandBounds.radiusXZ);
    this.silkWater.update(this.elapsedTime, this.camera);
    this.rain.setVisible(this.imageryFlags.rain && env.rainIntensity > 0.001);

    // 光影：低日偏暖；云量与掠过的云影压暗日光、柔化并减淡阴影，阴天天光略增
    const elevDeg = env.sunElevationDeg;
    const warmth = 1 - THREE.MathUtils.smoothstep(elevDeg, 14, 48);
    const cover = atmo.cloudCover;
    const occl = atmo.sunOcclusion;
    const sunDim = (1 - 0.5 * occl) * (1 - 0.22 * cover) * (1 - 0.18 * au.uRain.value);
    const daylight = 1 - this.nightFactor;
    this.keyLight.color.copy(_daySun).lerp(_warmSun, warmth * 0.75).lerp(_overcastSun, cover * 0.4);
    this.keyLight.intensity = 2.05 * env.lightIntensity * sunDim * (0.08 + daylight * 0.92);
    this.keyLight.shadow.radius = 2.4 + cover * 3.2 + occl * 2;
    this.keyLight.shadow.intensity = THREE.MathUtils.clamp(1 - 0.4 * occl - 0.2 * cover, 0.35, 1);
    this.hemiLight.color.copy(_dayHemiSky).lerp(au.uZenithColor.value, 0.35).lerp(_nightHemiSky, this.nightFactor);
    this.hemiLight.groundColor.copy(_dayHemiGnd).lerp(au.uSeaDeep.value, 0.4).lerp(_nightHemiGnd, this.nightFactor);
    this.hemiLight.intensity = 0.72 * (0.2 + 0.8 * env.lightIntensity) *
      (1 + 0.2 * cover + 0.15 * occl) * (1 - this.nightFactor * 0.72);
    this.rimLight.intensity = 0.36 * env.lightIntensity * (1 - 0.3 * cover) * (1 - this.nightFactor * 0.78);
    for (let i = 0; i < this.nightLights.length; i++) {
      this.nightLights[i].intensity = i < this.activeNightLightCount ? this.nightFactor * 0.34 : 0;
    }

    this.skyLanternRoot.visible = false;
    this.smokeRoot.visible = this.imageryFlags.smoke;
    this.materials.updateAtmosphere(this.nightFactor, this.elapsedTime);
    this.materials.setWetness(au.uRain.value);
    if (this.bloomPass) this.bloomPass.strength = 0;
    if (this.tiltShiftPass) {
      this.tiltShiftPass.enabled = !this.isSoftwareGl;
      const tu = this.tiltShiftPass.uniforms;
      tu.uRain.value = au.uRain.value;
      tu.uFog.value = au.uFog.value;
      tu.uCloud.value = cover;
      tu.uTime.value = this.elapsedTime;
      tu.uMist.value.copy(au.uMistColor.value);
    }

    // 环境声：每 0.25s 同步一次天气参数
    this.ambienceTimer -= dt;
    if (this.ambienceTimer <= 0) {
      this.ambienceTimer = 0.25;
      this.audio.updateWeather(env.rainIntensity, atmo.wind, atmo.gust, env.fogIntensity);
    }
  }

  private tick = (): void => {
    if (this.disposed || this.manualClock) return;

    const now = performance.now();
    const rawDt = (now - this.lastTime) / 1000;
    const dt = Math.min(rawDt, 0.05);
    const blendDt = Math.min(rawDt, 0.35);
    this.lastTime = now;

    this.stepFrame(dt, blendDt);

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  /**
   * 单步推进模拟时钟并渲染一帧（正常 RAF 与确定性采样桥共用同一路径）
   */
  public stepFrame(dt: number, blendDt = dt): void {
    if (this.disposed) return;
    this.elapsedTime += dt;
    miniatureDetailUniforms.uTime.value = this.elapsedTime;
    this.hoverPreview.update(dt);
    this.waterGridOverlay?.update(dt);
    this.demolishInk.update(dt);

    // 1. Smooth Day Rain <-> Night Lantern atmosphere transition
    this.updateAtmosphereBlend(blendDt);

    // 2. 落块 0.25s 弹性缩放脉冲提示（结束后立即释放几何与材质）
    for (let i = this.placementPulses.length - 1; i >= 0; i--) {
      const pulse = this.placementPulses[i];
      pulse.elapsed += dt;
      const s = evalSpringScale(pulse.elapsed, pulse.duration);
      pulse.mesh.scale.setScalar(s);
      const t = Math.min(1, pulse.elapsed / pulse.duration);
      pulse.mat.opacity = 0.42 * (1 - t);
      if (pulse.elapsed >= pulse.duration) {
        this.scene.remove(pulse.mesh);
        pulse.geo.dispose();
        pulse.mat.dispose();
        this.placementPulses.splice(i, 1);
      }
    }

    // 7. Independently circle, land along the eaves and startle into flight when disturbed.
    this.updateSparrows(dt);

    // 8. Animate Rising Chimney Smoke Wisps (Day Rain Mode)
    if (this.smokeRoot.visible) {
      const dayFade = Math.max(0, 1 - this.nightFactor * 1.4);
      for (let i = 0; i < this.smokePuffs.length; i++) {
        const p = this.smokePuffs[i];
        p.age += dt;
        if (p.age >= p.life) p.age -= p.life;
        const frac = p.age / p.life;
        p.mesh.position.set(
          p.origin.x + p.driftX * frac * 1.4 + Math.sin(this.elapsedTime * 1.4 + i) * 0.05,
          p.origin.y + frac * 1.15,
          p.origin.z + p.driftZ * frac * 1.4,
        );
        const s = 0.55 + frac * 1.75;
        p.mesh.scale.setScalar(s);
        p.mat.opacity = Math.sin(frac * Math.PI) * 0.22 * dayFade;
      }
    }

    // 9. Animate Slanted Rain Streaks & Raindrop Ripples
    const target = this.controls.target;
    const camDist = this.camera.position.distanceTo(target);
    if (this.rain.lines.visible) {
      const rain = this.environmentSettings.rainIntensity;
      this.rainFocus.set(target.x, 0, target.z);
      const hits = this.rain.update(dt, {
        intensity: rain,
        windDir: this.atmosphere.windDir,
        wind: this.atmosphere.wind,
        focus: this.rainFocus,
        spread: THREE.MathUtils.clamp(camDist * 0.6, 9, 30),
        color: this.atmosphere.uniforms.uCloudLight.value,
      });
      this.rainHitAccumulator += hits;

      this.raindropTimer -= dt;
      if (this.raindropTimer <= 0) {
        this.raindropTimer = 0.16 + this.rand() * 0.22 + (1 - rain) * 0.4;
        if (this.imageryFlags.ripples) {
          const spread = THREE.MathUtils.clamp(camDist * 0.45, 6, 18);
          const rx = target.x + (this.rand() - 0.5) * 2 * spread;
          const rz = target.z + (this.rand() - 0.5) * 2 * spread;
          this.spawnRipple(rx, rz, 1.1 + rain * 0.8, 0.6 + rain * 0.25);
        }
      }
      if (this.rainHitAccumulator > 0) {
        this.audio.notifyRainHits(this.rainHitAccumulator);
        this.rainHitAccumulator = 0;
      }
    }

    this.mistBanks.update(dt, {
      fog: this.imageryFlags.fogCards ? this.atmosphere.uniforms.uFog.value : 0,
      rain: this.atmosphere.uniforms.uRain.value,
      windDir: this.atmosphere.windDir,
      wind: this.atmosphere.wind,
      center: this.islandCenter,
      radius: this.islandBounds.radiusXZ,
      color: this.atmosphere.uniforms.uMistColor.value,
    });

    // 10. Animate Rising Sky Lanterns & Floating River Lanterns (Night Mode)
    if (this.skyLanternRoot.visible) {
      for (let i = 0; i < this.skyLanterns.length; i++) {
        const s = this.skyLanterns[i];
        s.y += s.speedY * dt;
        if (s.y > 12.4) s.y = 1.0 + this.rand() * 0.8;
        const swayX = Math.sin(this.elapsedTime * 0.65 + s.driftPhase) * s.driftAmp;
        const swayZ = Math.cos(this.elapsedTime * 0.52 + s.driftPhase) * s.driftAmp;
        s.group.position.set(s.x + swayX, s.y, s.z + swayZ);
        s.group.rotation.z = Math.sin(this.elapsedTime * 1.1 + s.driftPhase) * 0.08;
      }
    }

    // 11. Animate Expanding & Fading Water Ripples
    for (let i = 0; i < this.ripples.length; i++) {
      const r = this.ripples[i];
      if (!r.active) continue;
      r.age += dt;
      const p = r.age / r.duration;
      if (p >= 1) {
        r.active = false;
        r.mesh.visible = false;
      } else {
        const eased = 1 - Math.pow(1 - p, 2);
        r.mesh.scale.setScalar(0.35 + eased * r.maxScale);
        r.mat.opacity = (1 - p) * (1 - p) * 0.58;
      }
    }

    const resetting = this.cameraResetAnim.step(dt, this.camera.position, this.controls.target);
    if (resetting) {
      this.camera.lookAt(this.controls.target);
    } else {
      this.controls.update();
      clampPanTargetHeight(this.controls.target, this.camera.position, this.islandBounds);
    }
    this.updateKeyLightPosition();
    this.extendCanvasToCamera();
    this.songSky.update(this.camera);
    this.silkWater.update(this.elapsedTime, this.camera);

    const t0 = performance.now();
    this.renderer.info.reset();
    if (this.composer) {
      const camDist = this.camera.position.distanceTo(this.controls.target);
      miniatureDetailUniforms.uCameraDist.value = camDist;
      this.inkLinePass?.setTarget(this.controls.target);
      this.composer.render();
    } else {
      miniatureDetailUniforms.uCameraDist.value = this.camera.position.distanceTo(this.controls.target);
      this.renderer.render(this.scene, this.camera);
    }
    this.lastFrameMs = performance.now() - t0;
  }

  public loadIslandByKind(kind: 'demo' | 'random' | 'gallery', seed = V2_DEFAULT_SEED): void {
    this.history.clear();
    if (kind === 'random') {
      this.islandSeed = seed;
      this.quadGrid = createV2Grid(seed);
      this.rebuildSubtleWaterGrid();
      this.rebuildWaterPickPlane();
      this.loadIsland(createV2RandomIsland(this.quadGrid, seed), false);
      return;
    }
    this.islandSeed = V2_DEFAULT_SEED;
    this.quadGrid = createV2Grid(V2_DEFAULT_SEED);
    this.rebuildSubtleWaterGrid();
    this.rebuildWaterPickPlane();
    this.loadIsland(createV2DemoIsland(this.quadGrid), false);
  }

  /**
   * 采样桥专用：加载单个图鉴构型（C01–C14 / J01–J18）并以 45° 构图机位对准包围盒中心
   */
  public loadGalleryFixture(id: string): boolean {
    const fix = getGalleryFixtureById(id);
    if (!fix) return false;
    this.history.clear();
    this.islandSeed = fix.seed;
    this.quadGrid = fix.grid;
    this.rebuildSubtleWaterGrid();
    this.rebuildWaterPickPlane();
    this.loadIsland(fix.voxels, false);
    this.hoverPreview.hide();
    this.waterGridOverlay?.setCursor(0, 0, false, true);
    this.demolishInk.clear();
    this.cellAnims.clear();

    const box = new THREE.Box3().setFromObject(this.worldGroup);
    const center = new THREE.Vector3(0, 0.8, 0);
    const size = new THREE.Vector3(3, 2, 3);
    if (!box.isEmpty()) {
      box.getCenter(center);
      box.getSize(size);
    }
    const radius = Math.max(2.2, Math.hypot(size.x, size.y, size.z) * 0.55);
    const dist = radius * 2.55;
    // 45° 方位角 + ~32° 俯仰角清晰展示图鉴构型
    this.camera.fov = 30;
    this.camera.position.set(
      center.x + dist * 0.62,
      center.y + dist * 0.54,
      center.z + dist * 0.62,
    );
    this.controls.target.copy(center);
    this.camera.lookAt(center);
    this.camera.updateProjectionMatrix();
    this.controls.update();
    return true;
  }

  /**
   * 采样桥专用：切换搭建模式标准采样机位（默认 / 22°低视角 / 背面 / 远景）
   */
  public setBuildCameraPreset(preset: 'default' | 'low' | 'back' | 'far'): void {
    const target = new THREE.Vector3(0, 1.1, 0);
    this.camera.fov = 30;
    if (preset === 'low') {
      // 俯仰约 22 度低视角，暴露屋面与檐下破绽
      const r = 16.5;
      const elev = THREE.MathUtils.degToRad(22);
      const azim = THREE.MathUtils.degToRad(58);
      this.camera.position.set(
        Math.sin(azim) * Math.cos(elev) * r,
        target.y + Math.sin(elev) * r,
        Math.cos(azim) * Math.cos(elev) * r,
      );
    } else if (preset === 'back') {
      this.camera.position.set(-13.6, 10.8, -7.6);
    } else if (preset === 'far') {
      // 远景（距离约 36.7）：用于检验 F1 细节线最先淡出、结构线淡出、轮廓线始终保留
      this.camera.position.set(26.0, 21.0, 15.5);
    } else {
      this.camera.position.set(13.6, 10.8, 7.6);
    }
    this.controls.target.copy(target);
    this.camera.lookAt(target);
    this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  /**
   * 选出面向当前相机最靠前的代表性空位或顶层格（供 B4_hover / B3_place 确定性采帧）
   */
  private pickForegroundSampleCell(kind: 'build' | 'remove'): { quadId: number; y: number } | null {
    const camX = this.camera.position.x;
    const camZ = this.camera.position.z;

    if (kind === 'remove') {
      // 找最靠近相机、且顶上为空的可见屋宇格（y >= 1）
      let best: { quadId: number; y: number; distSq: number } | null = null;
      for (const v of this.grid.values()) {
        if (v.y < 1) continue;
        if (this.grid.has(coordKey(v.quadId, v.y + 1))) continue;
        const q = this.quadGrid.quads[v.quadId];
        if (!q) continue;
        const d2 = (q.center.x - camX) ** 2 + (q.center.z - camZ) ** 2;
        if (!best || d2 < best.distSq) {
          best = { quadId: v.quadId, y: v.y, distSq: d2 };
        }
      }
      return best ? { quadId: best.quadId, y: best.y } : null;
    }

    // build：优先找最靠近相机、紧邻已有台基的空水面格（y=0），或最靠近相机的空置台基顶面（y=1）
    let bestPlinthTop: { quadId: number; y: number; distSq: number } | null = null;
    for (const v of this.grid.values()) {
      if (v.y !== 0) continue;
      if (this.grid.has(coordKey(v.quadId, 1))) continue;
      const q = this.quadGrid.quads[v.quadId];
      if (!q) continue;
      const d2 = (q.center.x - camX) ** 2 + (q.center.z - camZ) ** 2;
      if (!bestPlinthTop || d2 < bestPlinthTop.distSq) {
        bestPlinthTop = { quadId: v.quadId, y: 1, distSq: d2 };
      }
    }
    if (bestPlinthTop) {
      return { quadId: bestPlinthTop.quadId, y: bestPlinthTop.y };
    }

    // 兜底：紧邻岛屿最靠近相机的空水面格（y=0）
    let bestWater: { quadId: number; y: number; distSq: number } | null = null;
    for (const v of this.grid.values()) {
      if (v.y !== 0) continue;
      const q = this.quadGrid.quads[v.quadId];
      if (!q) continue;
      for (const e of q.edges) {
        const nb = e.neighborId;
        if (nb === null || nb < 0 || this.grid.has(coordKey(nb, 0))) continue;
        const nq = this.quadGrid.quads[nb];
        if (!nq) continue;
        const d2 = (nq.center.x - camX) ** 2 + (nq.center.z - camZ) ** 2;
        if (!bestWater || d2 < bestWater.distSq) {
          bestWater = { quadId: nb, y: 0, distSq: d2 };
        }
      }
    }
    return bestWater ? { quadId: bestWater.quadId, y: bestWater.y } : null;
  }

  /**
   * 采样桥专用：在演示岛代表性前景位置显示建造/拆除悬停提示（含 B6 泥金/朱砂体块与水面淡墨格线）
   */
  public setHoverPreview(kind: 'build' | 'remove' | 'none'): void {
    if (kind === 'none') {
      this.hoverPreview.hide();
      this.waterGridOverlay?.setCursor(0, 0, false, true);
      this.renderer.domElement.style.cursor = 'default';
      return;
    }
    const target = this.pickForegroundSampleCell(kind);
    if (!target) {
      this.hoverPreview.hide();
      this.waterGridOverlay?.setCursor(0, 0, false, true);
      this.renderer.domElement.style.cursor = 'default';
      return;
    }
    const quad = this.quadGrid.quads[target.quadId];
    if (!quad) return;
    this.hoverPreview.setTarget(quad, target.y, kind === 'remove', true);
    this.waterGridOverlay?.setCursor(quad.center.x, quad.center.z, true, true);
  }

  /**
   * 采样桥专用：在当前岛最靠近相机的前景空位落下一块新体素（用于 B3_place 动画采帧）
   */
  public triggerDemoPlace(): boolean {
    const target = this.pickForegroundSampleCell('build');
    if (!target) return false;
    this.applyCaptureEdits([{ op: 'add', quadId: target.quadId, y: target.y, palette: this.palette }]);
    return true;
  }

  public setImagery(
    flags: Partial<Record<'rain' | 'ripples' | 'petals' | 'fogCards' | 'smoke', boolean>>,
  ): void {
    if (flags.rain !== undefined) this.imageryFlags.rain = flags.rain;
    if (flags.ripples !== undefined) this.imageryFlags.ripples = flags.ripples;
    if (flags.petals !== undefined) this.imageryFlags.petals = flags.petals;
    if (flags.fogCards !== undefined) this.imageryFlags.fogCards = flags.fogCards;
    if (flags.smoke !== undefined) this.imageryFlags.smoke = flags.smoke;
  }

  public setEnvironmentSettings(settings: BuildEnvironmentSettings): void {
    this.environmentSettings = normalizeBuildEnvironmentSettings(settings);
    this.updateKeyLightPosition();
  }

  private updateKeyLightPosition(): void {
    const azimuth = THREE.MathUtils.degToRad(this.environmentSettings.sunAzimuthDeg);
    const elevation = THREE.MathUtils.degToRad(this.environmentSettings.sunElevationDeg);
    const distance = Math.hypot(14, 22, 12);
    const horizontal = Math.cos(elevation) * distance;
    this.keyLight.target.position.set(
      this.controls.target.x,
      this.controls.target.y,
      this.controls.target.z,
    );
    this.keyLight.position.set(
      this.controls.target.x + Math.cos(azimuth) * horizontal,
      this.controls.target.y + Math.sin(elevation) * distance,
      this.controls.target.z + Math.sin(azimuth) * horizontal,
    );
  }

  private computeRenderParamsHash(): string {
    const payload = [
      this.renderer.toneMapping,
      this.renderer.toneMappingExposure.toFixed(4),
      this.renderer.shadowMap.type,
      this.renderer.getPixelRatio().toFixed(2),
      this.camera.fov.toFixed(2),
      this.fog.density.toFixed(5),
      this.composer ? 'composer' : 'direct',
      'build',
    ].join('|');
    let h = 2166136261;
    for (let i = 0; i < payload.length; i++) {
      h ^= payload.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  public getCaptureTelemetry(): CaptureTelemetry {
    const euler = new THREE.Euler().setFromQuaternion(this.camera.quaternion, 'YXZ');
    const info = this.renderer.info;
    return {
      mode: 'build',
      shot: null,
      camera: {
        pos: [
          Number(this.camera.position.x.toFixed(4)),
          Number(this.camera.position.y.toFixed(4)),
          Number(this.camera.position.z.toFixed(4)),
        ],
        fovDeg: Number(this.camera.fov.toFixed(2)),
        yawDeg: Number(THREE.MathUtils.radToDeg(euler.y).toFixed(2)),
        pitchDeg: Number(THREE.MathUtils.radToDeg(euler.x).toFixed(2)),
      },
      minClearance: 0,
      plannedShots: [],
      renderParamsHash: this.computeRenderParamsHash(),
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      textureBytes: info.memory.textures,
      frameMs: Number(this.lastFrameMs.toFixed(2)),
    };
  }

  public dispose(): void {
    this.disposed = true;
    this.detachCaptureBridge();
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.resizeObserver.disconnect();
    this.unbindEvents();
    this.controls.dispose();
    this.inkLinePass?.dispose();
    this.composer?.dispose();
    this.audio.dispose();
    this.buildEnvTexture.dispose();
    this.miniatureLook?.dispose();
    this.miniatureLook = null;
    for (const p of this.placementPulses) {
      this.scene.remove(p.mesh);
      p.geo.dispose();
      p.mat.dispose();
    }
    this.placementPulses = [];
    for (const g of this.proxyDisposables) g.dispose();
    this.proxyMat.dispose();
    if (this.waterPickPlane) {
      this.waterPickPlane.geometry.dispose();
      (this.waterPickPlane.material as THREE.Material).dispose();
    }
    this.smokeSphereGeo.dispose();
    for (const p of this.smokePuffs) p.mat.dispose();
    if (this.waterGridOverlay) {
      this.waterGridOverlay.dispose();
      this.waterGridOverlay = null;
    }
    this.hoverPreview.dispose();
    this.demolishInk.dispose();
    this.skyDome.dispose();
    this.waterSystem.dispose();
    this.silkWater.dispose();
    this.geos.dispose();
    this.materials.dispose();
    this.textures.dispose();
    this.rain.dispose();
    this.mistBanks.dispose();
    this.songSky.dispose();
    this.skyLanternMat.dispose();
    this.skyLanternTrailMat.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
