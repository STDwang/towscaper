import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { JiangnanAudio, type AudioDiagnostics, type UiTapVariant } from '../game/audio';
import {
  computeSpatialAudioParams,
  type CameraBasis,
  type SpatialAudioParams,
  type Vec3Like,
} from '../game/soundscape';
import { coordKey, evalSpringScale, type VoxelGrid } from '../game/gridLogic';
import { VoxelHistory } from '../game/history';
import {
  MAX_ACTIVE_CELL_ANIMS,
  MAX_ACTIVE_PULSES,
  PlacementChainController,
  type PlacementChainDiagnostics,
} from '../game/placementChain';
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
import { evaluateLifeProps, type LifeProp } from '../skeleton/props';
import type { Skeleton } from '../skeleton/types';
import {
  MAX_LIVING_INSTANCES,
  WILDLIFE_CAPS,
  evaluateWildlifePlan,
  sampleBoatRoute,
  type WildlifePerch,
  type WildlifePlan,
} from '../skeleton/wildlife';
import {
  buildShareUrl,
  decodeIslandShareCode,
  encodeIslandShareCode,
  extractShareCodeFromHash,
} from '../game/shareCodec';
import { TownLibraryManager, type SavedTownEntry } from '../game/townLibrary';
import { ALMANAC_ENTRIES, AlmanacCollector, type AlmanacEntry } from '../game/almanac';
import { TownGrowthPlayer, orderVoxelsForGrowth } from '../game/townGrowth';
import { clampBrushLength, planVoxelRun, type BrushGrowthMode } from '../game/brushRun';
import { GestureStateMachine, type GestureEvent } from '../game/gestureMachine';
import {
  WalkerCrowdSimulator,
  evaluateHomeOccupancy,
  type HomeOccupancySnapshot,
} from '../game/walkerCrowd';
import {
  MAX_ANIMATED_DOORS,
  MAX_TOWN_RESIDENTS,
  TownLifeSimulator,
  type ResidentRole,
} from '../game/townLife';
import {
  BoatTrafficSimulator,
  MAX_CANAL_BOATS,
  MAX_SAILBOATS,
} from '../game/boatTraffic';
import {
  JiangnanEcologySimulator,
  MAX_ALLEY_CATS,
  MAX_DUCKS,
  MAX_KOI,
  MAX_SWALLOWS,
  computeBirdOrbitPose,
  startSmoothBirdLanding,
  startSmoothBirdTakeoff,
  stepBirdFlight,
  type BirdFlightMotion,
} from '../game/wildlifeEcology';
import {
  applyFlyLookDelta,
  buildFlySolidMap,
  computeFlyEntryPose,
  computeFlyFov,
  getFlyBasis,
  stepFlyPose,
  type FlyInputState,
  type FlyPose,
  type FlySolidMap,
} from './flyCamera';
import {
  QualityGovernor,
  detectInitialQualityIndex,
  type QualityTier,
} from './qualityGovernor';
import {
  buildMiniatureLook,
  miniatureDetailUniforms,
  type CellAnimEntry,
  type MiniatureLookHandle,
} from './looks/miniature/buildMiniatureSkeleton';
import {
  LIVING_SPECIES,
  createInstancedLivingWorld,
  type InstancedLivingWorld,
} from './dressing/livingWorld';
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
import {
  createMistBanks,
  createRainSystem,
  type EaveDripAnchor,
  type FloraAnchor,
  type MistBankSystem,
  type RainSystem,
} from './env/weatherFx';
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
import {
  attachCaptureBridge,
  isCaptureMode,
  type CaptureTelemetry,
  type LifeTraceSummary,
} from '../capture/bridge';
import { getGalleryFixtureById } from '../skeleton/galleryFixtures';
import {
  DEFAULT_BUILD_ENVIRONMENT_SETTINGS,
  applyEnvironmentUpdate,
  applyTimeOfDayDefaults,
  computeWeatherImageryState,
  getEffectiveLightElevationDeg,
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
  almanacUnlockedCount?: number;
  occupiedHomes?: number;
  totalHomes?: number;
  qualityTier?: QualityTier['id'];
}

export interface GrowthStateSnapshot {
  active: boolean;
  progress: number;
  remaining: number;
  total: number;
}

export interface EngineCallbacks {
  onStatsChange: (stats: EngineStats) => void;
  onEnvironmentSync?: (settings: BuildEnvironmentSettings) => void;
  onAlmanacChange?: (unlockedIds: string[], newlyUnlocked: AlmanacEntry[]) => void;
  onFlyModeChange?: (active: boolean) => void;
  onGrowthStateChange?: (state: GrowthStateSnapshot) => void;
  onLibraryChange?: (entries: SavedTownEntry[], currentId: string | null) => void;
  onBrushChange?: (brush: { length: number; mode: BrushGrowthMode }) => void;
}

interface PlacementPulse {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  geo: THREE.BufferGeometry;
  elapsed: number;
  duration: number;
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

interface BirdAgent {
  species: 'sparrow' | 'egret';
  slotIndex: number;
  position: THREE.Vector3;
  rotation: THREE.Euler;
  flapAngle: number;
  index: number;
  state: 'flying' | 'landing' | 'perched' | 'takeoff';
  stateTime: number;
  stateDuration: number;
  perch: WildlifePerch | null;
  motion: BirdFlightMotion;
}

interface SmokePuff {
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
const _timePaletteHorizon = new THREE.Color();
const _timePaletteZenith = new THREE.Color();
const _timePaletteMist = new THREE.Color();
const _timePaletteCloudLight = new THREE.Color();
const _timePaletteCloudShade = new THREE.Color();
const _timePaletteSea = new THREE.Color();
const _timeSunColor = new THREE.Color();
const _hoverBuildColor = new THREE.Color('#FFFDF6');
const _hoverDemolishColor = new THREE.Color('#D95B43');

const DAY_FOG_DENSITY = 0.0085;
const NIGHT_FOG_DENSITY = 0.0155;

const SKY_LANTERN_COUNT = 22;
const SPARROW_COUNT = WILDLIFE_CAPS.sparrows;
const EGRET_COUNT = WILDLIFE_CAPS.egrets;
const TOTAL_LIVING_SLOTS =
  SPARROW_COUNT +
  EGRET_COUNT +
  WILDLIFE_CAPS.roofCats +
  MAX_CANAL_BOATS +
  MAX_SAILBOATS +
  MAX_TOWN_RESIDENTS +
  MAX_ANIMATED_DOORS +
  MAX_DUCKS +
  MAX_ALLEY_CATS +
  MAX_KOI +
  MAX_SWALLOWS;
const NIGHT_LIGHT_COUNT = 6;
const SMOKE_PUFFS_PER_CHIMNEY = 9;
const MAX_SMOKE_PUFFS = 72;
const _smokeDummy = new THREE.Object3D();
const _livingPos = new THREE.Vector3();
const _livingRot = new THREE.Euler();
const _livingTintDefault = new THREE.Color('#FFFFFF');
const _livingTintCatAlt = new THREE.Color('#D9D3CC');
const _livingTintBoatAlt = new THREE.Color('#E8E2D4');
const _livingTintWalkerAlt = new THREE.Color('#EAF4EF');
const _livingTintDuckMandarin = new THREE.Color('#E8C7A4');
const _livingTintKoiGold = new THREE.Color('#F5CF86');
const _livingTintDoorWarm = new THREE.Color('#EFE3D2');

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
  private livingWorld!: InstancedLivingWorld;
  private birds: BirdAgent[] = [];
  private wildlifePlan: WildlifePlan = {
    sparrowPerches: [],
    egretPerches: [],
    roofCats: [],
    driftingBoats: [],
    umbrellaWalkers: [],
  };
  private wildlifeHasIsland = false;
  private boatWakeTimers: number[] = [0.6, 1.4];

  private smokeRoot = new THREE.Group();
  private smokePuffs: SmokePuff[] = [];
  private smokeSphereGeo = new THREE.SphereGeometry(0.065, 7, 6);
  private smokeOpacityArray = new Float32Array(MAX_SMOKE_PUFFS);
  private smokeOpacityAttr!: THREE.InstancedBufferAttribute;
  private smokeMat!: THREE.ShaderMaterial;
  private smokeMesh!: THREE.InstancedMesh;

  // Townscaper Irregular Quad World State (v2: 6 环 470 格 + 增量骨架 + 撤销栈)
  private quadGrid: IrregularQuadGrid;
  private grid: VoxelGrid = new Map();
  private islandSeed = V2_DEFAULT_SEED;
  private history = new VoxelHistory(256);
  private skeletonSession!: SkeletonSession;
  private miniatureLook: MiniatureLookHandle | null = null;
  private placementChain = new PlacementChainController();
  private lastLifeProps: LifeProp[] = [];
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

  // S5 空间声景挂点（由真实骨架、舟船与飞鸟实时供给）
  private soundEaves: Vec3Like[] = [];
  private soundTrees: Vec3Like[] = [];
  private soundStreets: Vec3Like[] = [];
  private soundBoats: Vec3Like[] = [];
  private soundBirds: Vec3Like[] = [];
  private camRightScratch = new THREE.Vector3();
  private camForwardScratch = new THREE.Vector3();

  // Interaction & Gestures
  private raycaster = new THREE.Raycaster();
  private pointerNdc = new THREE.Vector2();
  private lastHoverRaycast = 0;
  private gestureMachine = new GestureStateMachine();
  private brushLength = 1;
  private brushMode: BrushGrowthMode = 'line';
  private paintStrokeActive = false;
  private paintStrokeBefore: VoxelData[] = [];
  private paintStrokeAfter: VoxelData[] = [];
  private paintStrokeVisited = new Set<string>();
  private raisePending: {
    quadId: number;
    startTopY: number;
    camPos: THREE.Vector3;
    camTarget: THREE.Vector3;
  } | null = null;
  private raiseActive: {
    quadId: number;
    baseTopY: number;
    currentTopY: number;
    before: Map<string, VoxelData>;
  } | null = null;
  private lastCursorRippleMs = 0;
  private lastCursorRipplePos = new THREE.Vector2(Number.NaN, Number.NaN);
  private lastCursorBirdMs = 0;

  // 9 Ported Systems: Quality, Almanac, Town Library, Growth Player, Fly Mode, Walker Crowd
  private gpuRendererLabel = '';
  private qualityGovernor!: QualityGovernor;
  private almanac!: AlmanacCollector;
  private townLibrary!: TownLibraryManager;
  private growthPlayer = new TownGrowthPlayer();
  private lastGrowthDressCostMs = 0;
  private walkerCrowd = new WalkerCrowdSimulator();
  private townLife = new TownLifeSimulator();
  private boatTraffic = new BoatTrafficSimulator();
  private ecology = new JiangnanEcologySimulator();
  private lastHomeOccupancy: HomeOccupancySnapshot = {
    totalHomes: 0,
    occupiedHomes: 0,
    residentsIndoors: 0,
    litMassIds: [],
  };

  // Street-Level Fly Mode ("入画漫游")
  private flyMode = false;
  private flyPose: FlyPose | null = null;
  private flySolids: FlySolidMap | null = null;
  private flyInput: FlyInputState = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    up: false,
    down: false,
    fast: false,
  };
  private flyLookPointerId: number | null = null;
  private flyLookLast = { x: 0, y: 0 };
  private flySavedOrbit: { pos: THREE.Vector3; target: THREE.Vector3; fov: number } | null = null;
  private flyTransition: {
    mode: 'enter' | 'exit';
    elapsed: number;
    duration: number;
    fromPos: THREE.Vector3;
    toPos: THREE.Vector3;
    fromLook: THREE.Vector3;
    toLook: THREE.Vector3;
    fromFov: number;
    toFov: number;
  } | null = null;
  private flyLookTargetScratch = new THREE.Vector3();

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
    const initialTierIndex = detectInitialQualityIndex({
      gpuRenderer: this.gpuRendererLabel,
      isSoftwareGl: this.isSoftwareGl,
      deviceMemoryGb:
        typeof navigator !== 'undefined' && 'deviceMemory' in navigator
          ? Number((navigator as Navigator & { deviceMemory?: number }).deviceMemory)
          : undefined,
    });
    this.qualityGovernor = new QualityGovernor(initialTierIndex, {
      locked: capture || this.isSoftwareGl,
      nowMs: performance.now(),
    });
    this.almanac = new AlmanacCollector(capture ? null : undefined);
    this.townLibrary = new TownLibraryManager({ storage: capture ? null : undefined });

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

    // 8. Expanding water ripples are handled directly inside silkWater's uImpacts shader (0 extra Draw Calls).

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

    // 11. Single-batch instanced sparrows and chimney smoke.
    this.initSparrows();
    this.initSmokeBatch();
    this.scene.add(this.sparrowRoot);
    this.scene.add(this.smokeRoot);

    // 12. Load shared URL hash (#town=...) > local storage > starter demo island.
    let initialVoxels: VoxelGrid | null = null;
    let migratedLegacySave = false;
    let loadedFromShareHash = false;
    if (!capture && typeof window !== 'undefined') {
      const shareCode = extractShareCodeFromHash(window.location.hash);
      if (shareCode) {
        try {
          const decoded = decodeIslandShareCode(shareCode);
          this.islandSeed = decoded.seed;
          this.quadGrid = createV2Grid(decoded.seed, decoded.chunks);
          this.rebuildSubtleWaterGrid();
          this.rebuildWaterPickPlane();
          const filtered: VoxelGrid = new Map();
          for (const voxel of decoded.voxels.values()) {
            if (this.inV2Bounds(voxel.quadId, voxel.y)) {
              filtered.set(coordKey(voxel.quadId, voxel.y), voxel);
            }
          }
          if (filtered.size > 0) {
            initialVoxels = filtered;
            loadedFromShareHash = true;
            if (decoded.timeOfDay > 0) {
              this.environmentSettings = applyTimeOfDayDefaults(
                this.environmentSettings,
                decoded.timeOfDay,
              );
              this.updateKeyLightPosition();
            }
          }
        } catch {
          // 忽略损坏的分享链接，自动回退至本地存档或默认水乡
        }
      }
    }
    if (!capture && !loadedFromShareHash) {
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
        if (saved.timeOfDay > 0) {
          this.environmentSettings = applyTimeOfDayDefaults(
            this.environmentSettings,
            saved.timeOfDay,
          );
          this.updateKeyLightPosition();
        }
      }
    }
    if (typeof document !== 'undefined') {
      document.body.dataset.timeOfDay = getTimeOfDayState(this.environmentSettings.timeOfDay).key;
      document.body.dataset.flyMode = 'false';
    }
    this.callbacks.onEnvironmentSync?.(this.environmentSettings);
    this.loadIsland(initialVoxels ?? createV2DemoIsland(this.quadGrid), false);
    if (!capture) {
      // 开场即按当前屏幕比例完整框住整座岛（竖屏手机不再只看到半座房子）
      const startPose = computeResetCameraPose(this.islandBounds, this.camera.fov, this.camera.aspect);
      this.camera.position.copy(startPose.position);
      this.controls.target.copy(startPose.target);
      this.controls.update();
      if (migratedLegacySave || loadedFromShareHash) {
        this.persistCurrentIsland();
      }
      if (this.townLibrary.list().length === 0 && this.grid.size > 0) {
        this.townLibrary.saveCurrent(
          this.grid,
          this.islandSeed,
          getInfiniteGridChunkKeys(this.quadGrid),
          this.environmentSettings.timeOfDay,
          { name: loadedFromShareHash ? '受赠江南卷' : '初见江南' },
        );
      }
    }
    this.emitAlmanacState([]);
    this.emitLibraryState();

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
    if (!gl) {
      this.gpuRendererLabel = 'software';
      return true;
    }
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    this.gpuRendererLabel = gpu;
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  }

  private setupPostProcessing(w: number, h: number): void {
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));

    // Multi-pass ink outlines for the building view.
    this.inkLinePass = new InkLinePass(this.scene, this.camera, this.worldGroup, w, h);
    this.inkLinePass.setInkScale(this.qualityGovernor.getTier().inkScale);
    this.composer.addPass(this.inkLinePass);

    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.0, 0.52, 0.8);
    this.composer.addPass(this.bloomPass);

    this.tiltShiftPass = new ShaderPass(TiltShiftVignetteShader);
    this.tiltShiftPass.uniforms.uResolution.value.set(w, h);
    this.tiltShiftPass.enabled = true;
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
    this.livingWorld = createInstancedLivingWorld(TOTAL_LIVING_SLOTS);
    this.sparrowRoot.add(this.livingWorld.mesh);
    this.birds = [];

    const makeBird = (species: 'sparrow' | 'egret', slotIndex: number, index: number): BirdAgent => {
      const isEgret = species === 'egret';
      const phase = this.rand() * Math.PI * 2;
      const motion: BirdFlightMotion = {
        species,
        state: 'flying',
        x: 0,
        y: isEgret ? 3.9 : 3.4,
        z: 0,
        pitch: 0,
        yaw: 0,
        roll: 0,
        stateTime: this.rand() * 2.5,
        stateDuration: (isEgret ? 6.5 : 5.5) + this.rand() * 5.5,
        phase,
        index,
        orbitSpeed: isEgret ? 0.24 : 0.36,
        orbitAngle: phase,
        radiusX: (isEgret ? 4.2 : 3.2) + index * 0.3,
        radiusZ: (isEgret ? 3.8 : 2.9) + index * 0.25,
        baseY: (isEgret ? 3.9 : 3.5) + (index % 2) * 0.3,
        flapPhase: phase,
        wingSpread: 1,
        legTuck: 1,
        perch: null,
        p0: { x: 0, y: 3.5, z: 0 },
        p1: { x: 0, y: 3.5, z: 0 },
        p2: { x: 0, y: 3.5, z: 0 },
        p3: { x: 0, y: 3.5, z: 0 },
        startYaw: 0,
        targetYaw: 0,
      };
      return {
        species,
        slotIndex,
        position: new THREE.Vector3(),
        rotation: new THREE.Euler(0, 0, 0, 'YXZ'),
        flapAngle: 0,
        index,
        state: 'flying',
        stateTime: motion.stateTime,
        stateDuration: motion.stateDuration,
        perch: null,
        motion,
      };
    };

    for (let i = 0; i < SPARROW_COUNT; i++) {
      this.birds.push(makeBird('sparrow', i, i));
    }
    for (let j = 0; j < EGRET_COUNT; j++) {
      this.birds.push(makeBird('egret', SPARROW_COUNT + j, j));
    }
  }

  private initSmokeBatch(): void {
    this.smokeOpacityAttr = new THREE.InstancedBufferAttribute(this.smokeOpacityArray, 1);
    this.smokeOpacityAttr.setUsage(THREE.DynamicDrawUsage);
    this.smokeSphereGeo.setAttribute('aOpacity', this.smokeOpacityAttr);
    this.smokeMat = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color('#F2F4F0') },
      },
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute float aOpacity;
        varying float vOpacity;
        varying vec3 vViewNormal;
        varying vec3 vViewPos;
        void main() {
          vOpacity = aOpacity;
          vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
          vViewPos = -mvPos.xyz;
          vViewNormal = normalize(normalMatrix * mat3(instanceMatrix) * normal);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying float vOpacity;
        varying vec3 vViewNormal;
        varying vec3 vViewPos;
        void main() {
          if (vOpacity < 0.004) discard;
          float ndv = clamp(abs(dot(normalize(vViewNormal), normalize(vViewPos))), 0.0, 1.0);
          float softEdge = pow(ndv, 1.85);
          float alpha = vOpacity * softEdge;
          if (alpha < 0.004) discard;
          gl_FragColor = vec4(uColor, alpha);
        }
      `,
    });
    this.smokeMesh = new THREE.InstancedMesh(this.smokeSphereGeo, this.smokeMat, MAX_SMOKE_PUFFS);
    this.smokeMesh.name = 'chimney-smoke-instanced';
    this.smokeMesh.count = 0;
    this.smokeMesh.visible = false;
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.renderOrder = 5;
    this.smokeRoot.add(this.smokeMesh);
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
   * Rebuilds rising chimney smoke wisps anchored to active chimney rooftops (single InstancedMesh).
   */
  private rebuildSmokePuffs(chimneys: ChimneySpot[]): void {
    this.smokePuffs = [];
    for (const ch of chimneys) {
      for (let k = 0; k < SMOKE_PUFFS_PER_CHIMNEY; k++) {
        if (this.smokePuffs.length >= MAX_SMOKE_PUFFS) break;
        const life = 2.4 + (k % 3) * 0.45;
        this.smokePuffs.push({
          origin: new THREE.Vector3(ch.x, ch.y, ch.z),
          age: (k / SMOKE_PUFFS_PER_CHIMNEY) * life,
          life,
          driftX: -0.18 - (k % 2) * 0.06,
          driftZ: -0.08 + (k % 3) * 0.05,
        });
      }
      if (this.smokePuffs.length >= MAX_SMOKE_PUFFS) break;
    }
    this.smokeMesh.count = this.smokePuffs.length;
    this.smokeMesh.visible = this.smokePuffs.length > 0 && this.imageryFlags.smoke;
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
    const chunks = getInfiniteGridChunkKeys(this.quadGrid);
    saveIslandToStorage(
      this.grid,
      this.islandSeed,
      undefined,
      undefined,
      chunks,
      this.environmentSettings.timeOfDay,
    );
    if (this.grid.size > 0 && !this.growthPlayer.active) {
      const activeId = this.townLibrary.getCurrentId();
      const activeEntry = activeId ? this.townLibrary.list().find((e) => e.id === activeId) : null;
      const thumb = activeEntry && activeEntry.thumbnail ? undefined : this.captureThumbnailDataUrl();
      this.townLibrary.saveCurrent(
        this.grid,
        this.islandSeed,
        chunks,
        this.environmentSettings.timeOfDay,
        thumb !== undefined ? { thumbnail: thumb } : undefined,
      );
      this.emitLibraryState();
    }
  }

  private emitStats(): void {
    this.callbacks.onStatsChange({
      blockCount: this.grid.size,
      canUndo: this.history.canUndo,
      canRedo: this.history.canRedo,
      undoCount: this.history.undoCount,
      redoCount: this.history.redoCount,
      almanacUnlockedCount: this.almanac.getUnlockedIds().length,
      occupiedHomes: this.lastHomeOccupancy.occupiedHomes,
      totalHomes: this.lastHomeOccupancy.totalHomes,
      qualityTier: this.qualityGovernor.getTier().id,
    });
  }

  private emitAlmanacState(newlyUnlocked: AlmanacEntry[]): void {
    this.callbacks.onAlmanacChange?.(this.almanac.getUnlockedIds(), newlyUnlocked);
  }

  private emitLibraryState(): void {
    this.callbacks.onLibraryChange?.(this.townLibrary.list(), this.townLibrary.getCurrentId());
  }

  private emitGrowthState(): void {
    this.callbacks.onGrowthStateChange?.({
      active: this.growthPlayer.active,
      progress: this.growthPlayer.progress,
      remaining: this.growthPlayer.remaining,
      total: this.growthPlayer.total,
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
    // S6 快速连点防堆积：封顶脉冲数，超限时立即释放最早一条
    while (this.placementPulses.length >= MAX_ACTIVE_PULSES) {
      const oldest = this.placementPulses.shift();
      if (!oldest) break;
      this.scene.remove(oldest.mesh);
      oldest.geo.dispose();
      oldest.mat.dispose();
    }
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
    // S6 快速连点防堆积：封顶活跃逐块动画数，超限时淘汰最早条目
    if (!existing) {
      while (this.cellAnims.size >= MAX_ACTIVE_CELL_ANIMS) {
        const oldestKey = this.cellAnims.keys().next().value;
        if (oldestKey === undefined) break;
        this.cellAnims.delete(oldestKey);
      }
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

  private spawnRipple(wx: number, wz: number, maxScale = 2.8, _duration = 0.6): void {
    if (!this.imageryFlags.ripples) return;
    const strength = THREE.MathUtils.clamp(maxScale / 4.2, 0.25, 1.35);
    this.silkWater.impact(wx, wz, this.elapsedTime, strength);
  }

  private spawnWaterImpact(wx: number, wz: number, strength = 1): void {
    if (!this.imageryFlags.ripples) return;
    this.silkWater.impact(wx, wz, this.elapsedTime, strength);
  }

  private getPerchPoolForBird(bird: BirdAgent): WildlifePerch[] {
    if (bird.species === 'egret') {
      return this.wildlifePlan.egretPerches.length > 0
        ? this.wildlifePlan.egretPerches
        : this.wildlifePlan.sparrowPerches;
    }
    return this.wildlifePlan.sparrowPerches;
  }

  private rebuildWildlife(skeleton: Skeleton, lifeProps: readonly LifeProp[], seedInitialPerches: boolean): void {
    this.wildlifeHasIsland = skeleton.plinths.length > 0 || skeleton.roofs.length > 0;
    this.wildlifePlan = evaluateWildlifePlan(skeleton, lifeProps, this.islandSeed);
    this.walkerCrowd.setRoutes(this.wildlifePlan.umbrellaWalkers);
    this.townLife.rebuild(skeleton);
    this.boatTraffic.rebuild(skeleton);
    this.ecology.rebuild(skeleton, this.islandBounds);

    for (const bird of this.birds) {
      if (!bird.perch) continue;
      const pool = this.getPerchPoolForBird(bird);
      const updated = pool.find((p) => p.key === bird.perch?.key);
      if (updated) {
        bird.perch = updated;
        bird.motion.perch = updated;
      } else {
        this.beginBirdTakeoff(bird);
      }
    }

    if (seedInitialPerches && this.wildlifeHasIsland) {
      let seededSparrows = 0;
      let seededEgrets = 0;
      for (const bird of this.birds) {
        const wantSeed =
          (bird.species === 'sparrow' && seededSparrows < 2) ||
          (bird.species === 'egret' && seededEgrets < 2);
        if (!wantSeed) continue;
        const pool = this.getPerchPoolForBird(bird);
        if (pool.length === 0) continue;
        const preferred = pool.filter((p) =>
          bird.species === 'sparrow' ? p.surface === 'roof_ridge' : p.surface === 'railing',
        );
        const searchList = preferred.length > 0 ? preferred : pool;
        const picked = this.findFreePerchFromList(bird, searchList, bird.index * 3);
        if (!picked) continue;
        bird.perch = picked;
        bird.state = 'perched';
        bird.stateTime = 0;
        bird.stateDuration = 5.5 + this.rand() * 6.5;
        bird.motion.perch = picked;
        bird.motion.state = 'perched';
        bird.motion.stateTime = 0;
        bird.motion.stateDuration = bird.stateDuration;
        bird.motion.x = picked.pos.x;
        bird.motion.y = picked.supportY;
        bird.motion.z = picked.pos.z;
        bird.motion.yaw = picked.heading;
        bird.motion.pitch = 0;
        bird.motion.roll = 0;
        bird.motion.wingSpread = 0;
        bird.motion.legTuck = 0;
        bird.position.set(picked.pos.x, picked.supportY, picked.pos.z);
        bird.rotation.set(0, picked.heading, 0, 'YXZ');
        if (bird.species === 'sparrow') seededSparrows++;
        else seededEgrets++;
      }
    }
  }

  private findFreePerchFromList(
    bird: BirdAgent,
    pool: readonly WildlifePerch[],
    startOffset: number,
  ): WildlifePerch | null {
    if (pool.length === 0) return null;
    const minSepSq = bird.species === 'egret' ? 0.65 * 0.65 : 0.55 * 0.55;
    for (let offset = 0; offset < pool.length; offset++) {
      const perch = pool[(startOffset + offset) % pool.length];
      const occupied = this.birds.some(
        (other) =>
          other !== bird &&
          other.perch !== null &&
          (other.perch.pos.x - perch.pos.x) ** 2 +
            (other.perch.pos.y - perch.pos.y) ** 2 +
            (other.perch.pos.z - perch.pos.z) ** 2 <
            minSepSq,
      );
      if (!occupied) return perch;
    }
    return null;
  }

  private chooseBirdPerch(bird: BirdAgent): WildlifePerch | null {
    const pool = this.getPerchPoolForBird(bird);
    if (pool.length === 0) return null;
    const start = Math.floor(this.rand() * pool.length);
    return this.findFreePerchFromList(bird, pool, start);
  }

  private beginBirdLanding(bird: BirdAgent, perch: WildlifePerch): void {
    startSmoothBirdLanding(bird.motion, perch, this.islandBounds);
    bird.state = 'landing';
    bird.stateTime = 0;
    bird.stateDuration = bird.motion.stateDuration;
    bird.perch = perch;
  }

  private beginBirdTakeoff(bird: BirdAgent, startled = false): void {
    if (bird.state === 'flying' || bird.state === 'takeoff') return;
    startSmoothBirdTakeoff(bird.motion, this.islandBounds, startled);
    bird.state = 'takeoff';
    bird.stateTime = 0;
    bird.stateDuration = bird.motion.stateDuration;
    bird.perch = null;
  }

  private disturbSparrowsNearEdit(quadId: number, y: number): number {
    const quad = this.quadGrid.quads[quadId];
    if (!quad) return 0;
    const [floorY, roofY] = voxelLayerYRange(y);
    const editY = (floorY + roofY) * 0.5;
    let startledBird: BirdAgent | null = null;
    let startledCount = 0;
    let nearestBackup: { bird: BirdAgent; dist: number } | null = null;
    for (const bird of this.birds) {
      if (!bird.perch || (bird.state !== 'perched' && bird.state !== 'landing')) continue;
      const dx = bird.perch.pos.x - quad.center.x;
      const dz = bird.perch.pos.z - quad.center.z;
      const dist = Math.hypot(dx, dz);
      const radius = bird.species === 'egret' ? 4.2 : 3.6;
      if (dist <= radius && Math.abs(bird.perch.pos.y - editY) <= 3.4) {
        if (!startledBird) startledBird = bird;
        this.beginBirdTakeoff(bird, true);
        startledCount++;
      } else if (dist <= 5.8 && (!nearestBackup || dist < nearestBackup.dist)) {
        nearestBackup = { bird, dist };
      }
    }
    // S6：若更近范围内无停歇鸟，但 5.8 格内有邻近栖息鸟，则轻惊最近一只（不惊动全岛）
    if (startledCount === 0 && nearestBackup) {
      startledBird = nearestBackup.bird;
      this.beginBirdTakeoff(nearestBackup.bird, true);
      startledCount = 1;
    }
    if (startledBird) {
      this.audio.playBirdFlutter(
        this.computeSpatialAt(
          startledBird.position.x,
          startledBird.position.y,
          startledBird.position.z,
        ),
        startledBird.species === 'egret',
      );
    }
    return startledCount;
  }

  /** S6：同步 4 槽邻窗轻亮 uniform 到 GPU（零每帧分配） */
  private syncWindowFlashUniforms(): void {
    const samples = this.placementChain.sampleWindowFlashUniforms(this.elapsedTime);
    const arr = miniatureDetailUniforms.uWindowFlash.value;
    for (let i = 0; i < arr.length; i++) {
      const s = samples[i];
      if (s) arr[i].set(s.x, s.y, s.z, s.intensity);
      else arr[i].set(0, -999, 0, 0);
    }
  }

  private roleToSpeciesCode(role: ResidentRole): (typeof LIVING_SPECIES)[keyof typeof LIVING_SPECIES] {
    switch (role) {
      case 'vendor':
        return LIVING_SPECIES.VENDOR_WALKER;
      case 'washer':
        return LIVING_SPECIES.WASHER_WALKER;
      case 'lantern_keeper':
        return LIVING_SPECIES.LANTERN_WALKER;
      case 'scholar':
      default:
        return LIVING_SPECIES.UMBRELLA_WALKER;
    }
  }

  private updateSparrows(dt: number): void {
    this.livingWorld.setAtmosphere(this.nightFactor, this.sunDir, this.keyLight.color);

    if (!this.wildlifeHasIsland) {
      for (let i = 0; i < TOTAL_LIVING_SLOTS; i++) {
        this.livingWorld.hideInstance(i);
      }
      this.livingWorld.commit();
      return;
    }

    const env = this.environmentSettings;

    // 1) 麻雀（0..3）与 白鹭（4..6）：距离标定巡航 + 三段式起飞展翼 + 气动拉起减速缓冲降落
    for (let i = 0; i < this.birds.length; i++) {
      const bird = this.birds[i]!;
      const isEgret = bird.species === 'egret';
      const { sample, reachedEnd } = stepBirdFlight(
        bird.motion,
        dt,
        this.elapsedTime,
        this.islandBounds,
      );

      if (reachedEnd) {
        if (bird.motion.state === 'flying') {
          const perch = this.chooseBirdPerch(bird);
          if (perch) {
            this.beginBirdLanding(bird, perch);
          } else {
            bird.motion.stateTime = 0;
            bird.motion.stateDuration = 4.2 + this.rand() * 4.8;
          }
        } else if (bird.motion.state === 'perched') {
          if (bird.state === 'landing') {
            bird.motion.stateDuration = 5.2 + this.rand() * 7.5;
          } else {
            this.beginBirdTakeoff(bird, false);
          }
        } else if (bird.motion.state === 'takeoff') {
          bird.motion.stateDuration = 5.0 + this.rand() * 5.2;
        }
      }

      bird.state = bird.motion.state;
      bird.stateTime = bird.motion.stateTime;
      bird.stateDuration = bird.motion.stateDuration;
      bird.flapAngle = sample.flapAngle;
      bird.position.set(sample.x, sample.y, sample.z);
      bird.rotation.set(sample.pitch, sample.yaw, sample.roll, 'YXZ');

      this.livingWorld.setInstance(
        bird.slotIndex,
        isEgret ? LIVING_SPECIES.EGRET : LIVING_SPECIES.SPARROW,
        bird.position,
        bird.rotation,
        isEgret ? 1.08 : 1.38,
        sample.flapAngle,
        sample.wingSpread,
        _livingTintDefault,
        sample.legTuck,
      );
    }

    // 2) 屋顶晒太阳猫
    let slotCursor = SPARROW_COUNT + EGRET_COUNT;
    for (let i = 0; i < WILDLIFE_CAPS.roofCats; i++) {
      const cat = this.wildlifePlan.roofCats[i];
      const slot = slotCursor + i;
      if (!cat) {
        this.livingWorld.hideInstance(slot);
        continue;
      }
      _livingPos.set(cat.pos.x, cat.supportY, cat.pos.z);
      _livingRot.set(0, cat.heading, 0, 'YXZ');
      this.livingWorld.setInstance(
        slot,
        LIVING_SPECIES.ROOF_CAT,
        _livingPos,
        _livingRot,
        cat.scale,
        this.elapsedTime * 1.45 + cat.phase,
        this.elapsedTime * 1.9 + cat.phase,
        cat.variant === 1 ? _livingTintCatAlt : _livingTintDefault,
      );
    }
    slotCursor += WILDLIFE_CAPS.roofCats;

    // 3) 内河乌篷船（完整 驶来 -> 减速靠泊河埠 -> 上下客停泊 -> 撑篙驶离 生命周期）
    this.boatTraffic.step(dt, env.windStrength);
    const canalBoats = this.boatTraffic.getCanalBoats();
    const allBoatPositions: Array<{ x: number; y: number; z: number }> = [];
    for (let i = 0; i < MAX_CANAL_BOATS; i++) {
      const b = canalBoats[i];
      const slot = slotCursor + i;
      if (!b) {
        this.livingWorld.hideInstance(slot);
        continue;
      }
      allBoatPositions.push({ x: b.x, y: b.y, z: b.z });
      _livingPos.set(b.x, b.y, b.z);
      _livingRot.set(0, b.yaw, b.roll, 'YXZ');
      this.livingWorld.setInstance(
        slot,
        LIVING_SPECIES.DRIFTING_BOAT,
        _livingPos,
        _livingRot,
        b.scale,
        b.oarPhase,
        b.oarActive,
        b.tintVariant > 0.5 ? _livingTintBoatAlt : _livingTintDefault,
      );
    }
    slotCursor += MAX_CANAL_BOATS;

    // 4) 外水江南小白帆沙船（受风鼓帆、严守外围净空）
    const sailboats = this.boatTraffic.getSailboats();
    for (let i = 0; i < MAX_SAILBOATS; i++) {
      const s = sailboats[i];
      const slot = slotCursor + i;
      if (!s) {
        this.livingWorld.hideInstance(slot);
        continue;
      }
      allBoatPositions.push({ x: s.x, y: s.y, z: s.z });
      _livingPos.set(s.x, s.y, s.z);
      _livingRot.set(0, s.yaw, s.roll, 'YXZ');
      this.livingWorld.setInstance(
        slot,
        LIVING_SPECIES.SAILBOAT,
        _livingPos,
        _livingRot,
        s.scale,
        s.sailBillow,
        0,
        s.tintVariant > 0.5 ? _livingTintBoatAlt : _livingTintDefault,
      );
    }
    slotCursor += MAX_SAILBOATS;

    for (const wake of this.boatTraffic.drainWakeEvents()) {
      if (this.imageryFlags.ripples) {
        this.spawnRipple(wake.x, wake.z, 1.35);
      }
    }

    // 5) 江南多身份居民（书生、货郎、浣衣人、提灯夜行人：推门进出建筑 + 河埠/铺面/桥亭活动 + 迎面揖手交谈）
    this.townLife.setDockedDocks(this.boatTraffic.getDockedDockIds());
    this.townLife.step(dt, env.timeOfDay, env.rainIntensity);
    const residents = this.townLife.getResidents();
    const visibleResidentPositions: Array<{ x: number; y: number; z: number }> = [];
    for (let i = 0; i < MAX_TOWN_RESIDENTS; i++) {
      const r = residents[i];
      const slot = slotCursor + i;
      if (!r || !r.visible) {
        this.livingWorld.hideInstance(slot);
        continue;
      }
      visibleResidentPositions.push({ x: r.x, y: r.y, z: r.z });
      _livingPos.set(r.x, r.y, r.z);
      const gazePitch = r.gazeTimer > 0 ? -0.14 : 0;
      _livingRot.set(gazePitch, r.yaw, 0, 'YXZ');
      const speciesCode = this.roleToSpeciesCode(r.role);
      const animZ = r.role === 'washer' ? r.crouchWeight : r.umbrellaOpen;
      this.livingWorld.setInstance(
        slot,
        speciesCode,
        _livingPos,
        _livingRot,
        r.scale,
        r.stridePhase,
        r.walkWeight,
        r.tintVariant > 0.5 ? _livingTintWalkerAlt : _livingTintDefault,
        animZ,
      );
    }
    slotCursor += MAX_TOWN_RESIDENTS;

    // 处理居民事件：河埠浣衣水波 & 归家进屋触发对应民居窗灯暖亮
    for (const ev of this.townLife.drainEvents()) {
      if (ev.type === 'dock_ripple' && this.imageryFlags.ripples) {
        this.spawnRipple(ev.pos.x, ev.pos.z, 0.85);
      } else if (ev.type === 'enter_home' && this.nightFactor > 0.2) {
        const arr = miniatureDetailUniforms.uWindowFlash.value;
        arr[0].set(ev.pos.x, ev.pos.y + 0.55, ev.pos.z, 0.95);
      }
    }

    // 6) 动态可开合江南木门扇（合批进同一 InstancedMesh，净增 0 Draw Calls）
    const doors = this.townLife.getDoors();
    for (let i = 0; i < MAX_ANIMATED_DOORS; i++) {
      const d = doors[i];
      const slot = slotCursor + i;
      if (!d) {
        this.livingWorld.hideInstance(slot);
        continue;
      }
      _livingPos.set(d.hingePos.x, d.hingePos.y, d.hingePos.z);
      // 门板本地 +X 沿墙面 right 方向，+Z 沿 outward 法线
      _livingRot.set(0, Math.atan2(d.outward.x, d.outward.z), 0, 'YXZ');
      this.livingWorld.setInstance(
        slot,
        LIVING_SPECIES.DOOR_LEAF,
        _livingPos,
        _livingRot,
        1.0,
        d.openAngle * d.swingSign,
        d.width,
        d.opening === 'shopfront' ? _livingTintDoorWarm : _livingTintDefault,
        d.height,
      );
    }
    slotCursor += MAX_ANIMATED_DOORS;

    // 7) 第三期生态：游水白鸭/鸳鸯群、巷口地面花猫、池/桥下锦鲤、细雨低飞雨燕
    this.ecology.step(
      dt,
      this.elapsedTime,
      env.rainIntensity,
      allBoatPositions,
      visibleResidentPositions,
    );
    for (const rip of this.ecology.drainRipples()) {
      if (this.imageryFlags.ripples) {
        this.spawnRipple(rip.x, rip.z, 0.72);
      }
    }

    const ducks = this.ecology.getDucks();
    for (let i = 0; i < MAX_DUCKS; i++) {
      const duck = ducks[i];
      const slot = slotCursor + i;
      if (!duck) {
        this.livingWorld.hideInstance(slot);
        continue;
      }
      _livingPos.set(duck.x, duck.y, duck.z);
      _livingRot.set(0, duck.yaw, 0, 'YXZ');
      this.livingWorld.setInstance(
        slot,
        LIVING_SPECIES.DUCK,
        _livingPos,
        _livingRot,
        duck.scale,
        duck.swimPhase,
        0,
        duck.tintVariant > 0.6 ? _livingTintDuckMandarin : _livingTintDefault,
        duck.dipWeight,
      );
    }
    slotCursor += MAX_DUCKS;

    const alleyCats = this.ecology.getAlleyCats();
    for (let i = 0; i < MAX_ALLEY_CATS; i++) {
      const cat = alleyCats[i];
      const slot = slotCursor + i;
      if (!cat) {
        this.livingWorld.hideInstance(slot);
        continue;
      }
      _livingPos.set(cat.x, cat.y, cat.z);
      _livingRot.set(0, cat.yaw, 0, 'YXZ');
      this.livingWorld.setInstance(
        slot,
        LIVING_SPECIES.ALLEY_CAT,
        _livingPos,
        _livingRot,
        cat.scale,
        cat.state === 'walking' ? cat.stridePhase : cat.tailPhase,
        cat.walkWeight,
        cat.tintVariant > 0.5 ? _livingTintCatAlt : _livingTintDefault,
      );
    }
    slotCursor += MAX_ALLEY_CATS;

    const koiList = this.ecology.getKoi();
    for (let i = 0; i < MAX_KOI; i++) {
      const koi = koiList[i];
      const slot = slotCursor + i;
      if (!koi) {
        this.livingWorld.hideInstance(slot);
        continue;
      }
      _livingPos.set(koi.x, koi.y, koi.z);
      _livingRot.set(0, koi.yaw, 0, 'YXZ');
      this.livingWorld.setInstance(
        slot,
        LIVING_SPECIES.KOI,
        _livingPos,
        _livingRot,
        koi.scale,
        koi.swimPhase,
        0,
        koi.tintVariant > 0.55 ? _livingTintKoiGold : _livingTintDefault,
      );
    }
    slotCursor += MAX_KOI;

    const swallows = this.ecology.getSwallows();
    for (let i = 0; i < MAX_SWALLOWS; i++) {
      const sw = swallows[i];
      const slot = slotCursor + i;
      if (!sw || !sw.visible) {
        this.livingWorld.hideInstance(slot);
        continue;
      }
      _livingPos.set(sw.x, sw.y, sw.z);
      _livingRot.set(sw.pitch, sw.yaw, sw.roll, 'YXZ');
      this.livingWorld.setInstance(
        slot,
        LIVING_SPECIES.SWALLOW,
        _livingPos,
        _livingRot,
        sw.scale,
        Math.sin(sw.flapPhase) * 0.78,
        1.0,
        _livingTintDefault,
        1.0,
      );
    }

    this.livingWorld.commit();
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
  private rebuildWorldFromSkeleton(
    announceNewWonders: boolean,
    placementContext?: { quadId: number; y: number; startledBirdsCount: number },
  ): void {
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

    // 2. 构建新版 v2 素模外观（全岛建筑合批至 FrontSide + DoubleSide + Shore 三批次）
    this.islandBounds = computeIslandBounds(this.grid, this.quadGrid);
    const prevLifeProps = this.lastLifeProps;
    const lifeProps = evaluateLifeProps(skeleton, this.islandSeed);
    this.lastLifeProps = lifeProps;

    // S6 落块反馈链：记录新落块触发的邻窗轻亮与 +0.50s 延迟萌发生活小物
    if (placementContext) {
      const placedQuad = this.quadGrid.quads[placementContext.quadId];
      if (placedQuad) {
        const [y0, y1] = voxelLayerYRange(placementContext.y);
        this.placementChain.recordPlacement({
          now: this.elapsedTime,
          placedCenter: { x: placedQuad.center.x, y: (y0 + y1) * 0.5, z: placedQuad.center.z },
          placedQuadId: placementContext.quadId,
          skeleton,
          prevProps: prevLifeProps,
          nextProps: lifeProps,
          startledBirdsCount: placementContext.startledBirdsCount,
        });
        this.syncWindowFlashUniforms();
      }
    }

    const hasPerchedBirds = this.birds.some((b) => b.perch !== null);
    this.rebuildWildlife(skeleton, lifeProps, !hasPerchedBirds);
    this.pruneCellAnims();
    this.updateNightLightPositions(skeleton.openWater);
    this.miniatureLook = buildMiniatureLook(skeleton, this.quadGrid, this.cellAnims, this.islandSeed, {
      batched: true,
      lifeProps,
      propSprouts: this.placementChain.getActivePropSproutMap(this.elapsedTime),
      voxels: this.grid,
    });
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

    // 4. 构建单批次水下平面倒影镜像（1 Draw Call）
    if (this.miniatureLook.reflectionMesh) {
      this.reflectionGroup.add(this.miniatureLook.reflectionMesh);
    }

    // 5. 从骨架挂点重建烟囱炊烟（R19：严格绑定有烟囱的屋顶，自砖烟囱瓦帽口袅袅升起）
    const chimneys: ChimneySpot[] = [];
    for (let i = 0; i < skeleton.anchors.length; i++) {
      const a = skeleton.anchors[i];
      if (a.kind === 'chimney') {
        chimneys.push({
          key: `chimney_${i}`,
          x: a.pos.x,
          y: a.pos.y + 0.21,
          z: a.pos.z,
        });
      }
    }
    this.rebuildSmokePuffs(chimneys);

    // 6. S4 天气意象挂点：从真实骨架檐角/雨链/檐口提取檐下滴水点，从盆梅/庭院树提取落梅点
    const plinthQuadIds = new Set<number>();
    for (let i = 0; i < skeleton.plinths.length; i++) {
      plinthQuadIds.add(skeleton.plinths[i].quadId);
    }
    const resolveDripTargetY = (x: number, z: number): number => {
      const hitQuad = findQuadAtPoint(this.quadGrid, x, z);
      return hitQuad !== null && plinthQuadIds.has(hitQuad.id) ? PLINTH_HEIGHT : 0;
    };

    const eaveDripAnchors: EaveDripAnchor[] = [];
    const eaveDedup = new Set<string>();
    const pushEaveAnchor = (x: number, y: number, z: number) => {
      if (eaveDripAnchors.length >= 64) return;
      const key = `${Math.round(x * 4)}_${Math.round(y * 4)}_${Math.round(z * 4)}`;
      if (eaveDedup.has(key)) return;
      eaveDedup.add(key);
      const targetY = resolveDripTargetY(x, z);
      if (y - targetY < 0.35) return;
      eaveDripAnchors.push({ x, y, z, targetY });
    };

    for (let i = 0; i < skeleton.anchors.length; i++) {
      const a = skeleton.anchors[i];
      if (a.kind === 'eave_corner' || a.kind === 'rain_chain') {
        const pushOut = a.kind === 'eave_corner' ? 0.14 : 0.08;
        pushEaveAnchor(
          a.pos.x + a.dir.x * pushOut,
          a.pos.y - 0.02,
          a.pos.z + a.dir.z * pushOut,
        );
      }
    }
    for (let i = 0; i < skeleton.roofs.length; i++) {
      const roof = skeleton.roofs[i];
      if (!roof.edges) continue;
      for (let j = 0; j < roof.edges.length; j++) {
        const edge = roof.edges[j];
        if (edge.kind !== 'eave') continue;
        const mx = (edge.a.x + edge.b.x) * 0.5 + edge.outward.x * 0.16;
        const my = (edge.a.y + edge.b.y) * 0.5 - 0.03;
        const mz = (edge.a.z + edge.b.z) * 0.5 + edge.outward.z * 0.16;
        pushEaveAnchor(mx, my, mz);
      }
    }
    this.rain.setEaveDripAnchors(eaveDripAnchors);

    const floraAnchors: FloraAnchor[] = [];
    for (let i = 0; i < lifeProps.length; i++) {
      const p = lifeProps[i];
      if (p.kind === 'potted_plum' || p.kind === 'courtyard_tree') {
        floraAnchors.push({
          x: p.pos.x,
          y: p.pos.y + (p.kind === 'courtyard_tree' ? 0.95 : 0.45),
          z: p.pos.z,
        });
      }
    }
    for (let i = 0; i < skeleton.anchors.length; i++) {
      const a = skeleton.anchors[i];
      if (a.kind === 'tree_spot') {
        floraAnchors.push({
          x: a.pos.x,
          y: a.pos.y + 0.9,
          z: a.pos.z,
        });
      }
    }
    this.rain.setFloraAnchors(floraAnchors);

    // 6b. S5 空间声景挂点：真实檐口、草木庭院与临街巷口
    this.soundEaves = eaveDripAnchors.map((a) => ({ x: a.x, y: a.targetY, z: a.z }));
    this.soundTrees = floraAnchors.map((a) => ({ x: a.x, y: a.y, z: a.z }));
    const streetAnchors: Vec3Like[] = [];
    for (let i = 0; i < skeleton.walls.length && streetAnchors.length < 24; i++) {
      const w = skeleton.walls[i];
      if (w.facing === 'street' || w.opening === 'shopfront') {
        streetAnchors.push({
          x: (w.a.x + w.b.x) * 0.5,
          y: (w.a.y + w.b.y) * 0.5 + w.height * 0.4,
          z: (w.a.z + w.b.z) * 0.5,
        });
      }
    }
    this.soundStreets = streetAnchors;

    // 7. 统计奇观解锁、营造图鉴解锁、飞行碰撞盒与归家在室状态
    this.flySolids = buildFlySolidMap(
      this.quadGrid,
      this.grid,
      this.islandBounds.centerX,
      this.islandBounds.centerZ,
      this.islandBounds.radiusXZ,
    );
    this.lastHomeOccupancy = evaluateHomeOccupancy(
      skeleton,
      this.environmentSettings.timeOfDay,
      this.walkerCrowd.getAgents().length,
    );

    const activeWonders = this.extractWondersFromSkeleton(skeleton);
    const newlyUnlocked: WonderId[] = [];
    for (const w of activeWonders) {
      if (!this.unlockedWonders.has(w)) {
        this.unlockedWonders.add(w);
        newlyUnlocked.push(w);
      }
    }

    const newlyUnlockedAlmanac = this.almanac.observeSkeleton(skeleton);
    if (newlyUnlockedAlmanac.length > 0) {
      this.emitAlmanacState(newlyUnlockedAlmanac);
    }

    this.emitStats();

    if (announceNewWonders && (newlyUnlocked.length > 0 || newlyUnlockedAlmanac.length > 0)) {
      this.audio.playWonderUnlock();
    }
  }

  public loadIsland(newGrid: VoxelGrid, animateAll = true): void {
    this.grid = newGrid;
    for (const bird of this.birds) {
      bird.perch = null;
      bird.state = 'flying';
      bird.stateTime = 0;
      bird.motion.perch = null;
      bird.motion.state = 'flying';
      bird.motion.stateTime = 0;
      bird.motion.wingSpread = 1;
      bird.motion.legTuck = 1;
      const orbit = computeBirdOrbitPose(bird.motion, this.islandBounds, bird.motion.orbitAngle);
      bird.motion.x = orbit.pos.x;
      bird.motion.y = orbit.pos.y;
      bird.motion.z = orbit.pos.z;
    }
    this.placementChain.clear();
    this.lastLifeProps = [];
    this.syncWindowFlashUniforms();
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

  public generateRandomIsland(animateGrowth = true): void {
    this.stopGrowth();
    if (this.grid.size > 0 && !isCaptureMode()) {
      this.townLibrary.backupAndDetach(
        this.grid,
        this.islandSeed,
        getInfiniteGridChunkKeys(this.quadGrid),
        this.environmentSettings.timeOfDay,
        this.captureThumbnailDataUrl(),
      );
      this.emitLibraryState();
    }
    this.seedCounter += 1;
    const seed = (V2_DEFAULT_SEED + this.seedCounter * 9973) >>> 0;
    this.islandSeed = seed;
    this.audio.playUiTap();
    this.history.clear();
    this.quadGrid = createV2Grid(seed);
    this.rebuildSubtleWaterGrid();
    this.rebuildWaterPickPlane();
    const generated = createV2RandomIsland(this.quadGrid, seed);

    const targetBounds = computeIslandBounds(generated, this.quadGrid);
    if (animateGrowth && !this.manualClock && generated.size > 0) {
      this.loadIsland(new Map(), false);
      this.frameCameraToBounds(targetBounds, 0);
      const ordered = orderVoxelsForGrowth(this.quadGrid, generated);
      this.growthPlayer.start(ordered);
      this.emitGrowthState();
      this.spawnRipple(targetBounds.centerX, targetBounds.centerZ, 5.4, 1.15);
      return;
    }

    this.loadIsland(generated, true);
    this.frameCameraToBounds(targetBounds, 0.45);
    this.persistCurrentIsland();
  }

  public skipGrowth(): void {
    if (!this.growthPlayer.active) return;
    const rest = this.growthPlayer.skip();
    if (rest.length > 0) {
      const ops: EditOp[] = [];
      for (const v of rest) {
        const key = coordKey(v.quadId, v.y);
        if (!this.inV2Bounds(v.quadId, v.y) || this.grid.has(key)) continue;
        const voxel: VoxelData = { ...v, placedAt: this.elapsedTime };
        this.grid.set(key, voxel);
        ops.push({
          type: 'add',
          quadId: voxel.quadId,
          y: voxel.y,
          palette: voxel.palette,
          placedAt: voxel.placedAt,
        });
      }
      if (ops.length > 0) {
        this.skeletonSession.applyEdits(this.grid, ops);
        this.rebuildWorldFromSkeleton(false);
      }
    }
    this.audio.playUiTap('preset');
    this.persistCurrentIsland();
    this.emitGrowthState();
  }

  public stopGrowth(): void {
    if (!this.growthPlayer.active) return;
    this.growthPlayer.stop();
    this.emitGrowthState();
  }

  private stepGrowthAnimation(): void {
    if (!this.growthPlayer.active) return;
    const nowMs = performance.now();
    const ops: EditOp[] = [];
    let lastSoundQuad: QuadCell | null = null;
    let lastSoundY = 0;

    const result = this.growthPlayer.tick(
      nowMs,
      (v) => {
        const key = coordKey(v.quadId, v.y);
        if (!this.inV2Bounds(v.quadId, v.y) || this.grid.has(key)) return;
        const voxel: VoxelData = { ...v, placedAt: this.elapsedTime };
        this.grid.set(key, voxel);
        ops.push({
          type: 'add',
          quadId: voxel.quadId,
          y: voxel.y,
          palette: voxel.palette,
          placedAt: voxel.placedAt,
        });
        this.registerCellAnim(voxel.quadId, voxel.y, 1);
        const q = this.quadGrid.quads[voxel.quadId];
        if (q) {
          lastSoundQuad = q;
          lastSoundY = voxel.y;
          if (voxel.y === 0) this.spawnWaterImpact(q.center.x, q.center.z, 0.55);
        }
      },
      this.lastGrowthDressCostMs,
    );

    if (ops.length > 0) {
      this.skeletonSession.applyEdits(this.grid, ops);
      if (lastSoundQuad) {
        const sq: QuadCell = lastSoundQuad;
        this.audio.playPlace(lastSoundY, this.computeSpatialAt(sq.center.x, lastSoundY, sq.center.z));
      }
    }

    if (result.dressNow || result.done) {
      const rebuildStart = performance.now();
      this.rebuildWorldFromSkeleton(false);
      this.lastGrowthDressCostMs = performance.now() - rebuildStart;
    }

    if (result.done) {
      this.persistCurrentIsland();
    }
    this.emitGrowthState();
  }

  public clearIsland(): void {
    this.stopGrowth();
    if (this.grid.size === 0) return;
    if (!isCaptureMode()) {
      this.townLibrary.backupAndDetach(
        this.grid,
        this.islandSeed,
        getInfiniteGridChunkKeys(this.quadGrid),
        this.environmentSettings.timeOfDay,
        this.captureThumbnailDataUrl(),
      );
      this.emitLibraryState();
    }
    this.audio.playDemolish(0, this.computeSpatialAt(this.islandBounds.centerX, 0, this.islandBounds.centerZ));
    this.history.recordClear(this.grid);
    this.grid = new Map();
    this.placementChain.clear();
    this.lastLifeProps = [];
    this.syncWindowFlashUniforms();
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
    return serializeIsland(
      this.grid,
      this.islandSeed,
      getInfiniteGridChunkKeys(this.quadGrid),
      this.environmentSettings.timeOfDay,
    );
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

    this.stopGrowth();
    if (this.grid.size > 0 && !isCaptureMode()) {
      this.townLibrary.backupAndDetach(
        this.grid,
        this.islandSeed,
        getInfiniteGridChunkKeys(this.quadGrid),
        this.environmentSettings.timeOfDay,
        this.captureThumbnailDataUrl(),
      );
      this.emitLibraryState();
    }
    this.islandSeed = loaded.seed;
    this.quadGrid = nextQuadGrid;
    this.environmentSettings = applyTimeOfDayDefaults(this.environmentSettings, loaded.timeOfDay);
    this.updateKeyLightPosition();
    if (typeof document !== 'undefined') {
      document.body.dataset.timeOfDay = getTimeOfDayState(this.environmentSettings.timeOfDay).key;
    }
    this.callbacks.onEnvironmentSync?.(this.environmentSettings);
    this.rebuildSubtleWaterGrid();
    this.rebuildWaterPickPlane();
    this.history.clear();
    this.loadIsland(filtered, false);
    this.frameCameraToBounds(this.islandBounds, 0.45);
    this.persistCurrentIsland();
    this.audio.playUiTap('save');
    return true;
  }

  public applyCaptureEdits(
    edits: Array<{ op: 'add' | 'remove'; quadId: number; y: number; palette?: PaletteId }>,
  ): void {
    const ops: EditOp[] = [];
    let lastAddContext: { quadId: number; y: number; startledBirdsCount: number } | undefined;
    for (const e of edits) {
      const key = coordKey(e.quadId, e.y);
      if (e.op === 'add') {
        if (!this.inV2Bounds(e.quadId, e.y)) continue;
        const startled = this.disturbSparrowsNearEdit(e.quadId, e.y);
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
        if (qAdd) {
          this.audio.playPlace(e.y, this.computeSpatialAt(qAdd.center.x, e.y, qAdd.center.z));
          if (e.y === 0) this.spawnWaterImpact(qAdd.center.x, qAdd.center.z);
        }
        lastAddContext = { quadId: e.quadId, y: e.y, startledBirdsCount: startled };
      } else {
        const prev = this.grid.get(key);
        if (!prev) continue;
        this.disturbSparrowsNearEdit(e.quadId, e.y);
        this.grid.delete(key);
        this.history.recordRemove(prev);
        ops.push({ type: 'remove', quadId: e.quadId, y: e.y });
        const qRem = this.quadGrid.quads[e.quadId];
        if (qRem) {
          this.audio.playDemolish(e.y, this.computeSpatialAt(qRem.center.x, e.y, qRem.center.z));
          this.demolishInk.spawn(qRem, e.y, prev.palette);
          if (e.y === 0) this.spawnWaterImpact(qRem.center.x, qRem.center.z, 0.72);
        }
        this.registerNeighborsAnim(e.quadId, e.y);
      }
    }
    if (ops.length > 0) {
      this.skeletonSession.applyEdits(this.grid, ops);
      this.rebuildWorldFromSkeleton(false, lastAddContext);
    }
  }

  /**
   * B7 相机复位：在 0.5 秒内平滑回到能完整看到整座岛的位置（双击空白水面或按 F 键触发）
   */
  private frameCameraToBounds(
    bounds: ReturnType<typeof computeIslandBounds>,
    durationSec: number = CAMERA_LIMITS.resetDurationSec,
  ): void {
    const goal = computeResetCameraPose(bounds, this.camera.fov, this.camera.aspect);
    this.cameraResetAnim.start(this.camera.position, this.controls.target, goal, durationSec);
  }

  public resetCameraView(durationSec: number = CAMERA_LIMITS.resetDurationSec): void {
    this.islandBounds = computeIslandBounds(this.grid, this.quadGrid);
    this.frameCameraToBounds(this.islandBounds, durationSec);
    this.audio.playUiTap('reset');
  }

  public setPalette(palette: PaletteId, silent = false): void {
    this.palette = palette;
    if (!silent) this.audio.playUiTap();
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

  /** 任意首次用户手势（含点 HUD 按钮）即解锁音频上下文，环境声与雅乐随之淡入 */
  public unlockAudio(): void {
    this.audio.unlock();
  }

  public playUiTap(variant: UiTapVariant = 'default'): void {
    this.audio.playUiTap(variant);
  }

  public getAudioDiagnostics(): AudioDiagnostics {
    return this.audio.getDiagnostics();
  }

  public getPlacementChainDiagnostics(): PlacementChainDiagnostics {
    return this.placementChain.getDiagnostics(this.elapsedTime);
  }

  public getLifeTraceSummary(): LifeTraceSummary {
    const kinds = Array.from(new Set(this.lastLifeProps.map((p) => p.kind))).sort();
    const skeleton = this.skeletonSession.getSkeleton();
    let chimneyCount = 0;
    for (let i = 0; i < skeleton.anchors.length; i++) {
      if (skeleton.anchors[i].kind === 'chimney') chimneyCount++;
    }
    const wildlifeTotal =
      (this.wildlifeHasIsland ? this.birds.length : 0) +
      this.wildlifePlan.roofCats.length +
      this.wildlifePlan.driftingBoats.length +
      this.wildlifePlan.umbrellaWalkers.length;
    const flyingBirds = this.birds.filter((b) => b.state === 'takeoff' || b.state === 'flying').length;
    return {
      blockCount: this.grid.size,
      lifePropKinds: kinds,
      lifePropCount: this.lastLifeProps.length,
      chimneyCount,
      wildlifeTotal,
      activeBirdPerches:
        this.wildlifePlan.sparrowPerches.length + this.wildlifePlan.egretPerches.length,
      flyingBirds,
    };
  }

  public setPhotoMode(enabled: boolean): void {
    this.photoMode = enabled;
    this.audio.playUiTap('photo');
    if (enabled) {
      this.hoverPreview.hide();
      this.waterGridOverlay?.setCursor(0, 0, false, true);
    }
  }

  // =========================================================================
  // 1) 超短 URL 分享与「我的画卷」多岛画廊
  // =========================================================================

  public getShareCode(): string {
    return encodeIslandShareCode(
      this.grid,
      this.islandSeed,
      getInfiniteGridChunkKeys(this.quadGrid),
      this.environmentSettings.timeOfDay,
    );
  }

  public getShareUrl(): string {
    const base = typeof window !== 'undefined' ? window.location.href : 'https://pocket-jiangnan.app/';
    return buildShareUrl(base, this.getShareCode());
  }

  public loadFromShareCode(code: string): boolean {
    const decoded = decodeIslandShareCode(code);
    const nextQuadGrid = createV2Grid(decoded.seed, decoded.chunks);
    const filtered: VoxelGrid = new Map();
    for (const voxel of decoded.voxels.values()) {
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
    this.stopGrowth();
    if (this.grid.size > 0 && !isCaptureMode()) {
      this.townLibrary.backupAndDetach(
        this.grid,
        this.islandSeed,
        getInfiniteGridChunkKeys(this.quadGrid),
        this.environmentSettings.timeOfDay,
        this.captureThumbnailDataUrl(),
      );
    }
    this.islandSeed = decoded.seed;
    this.quadGrid = nextQuadGrid;
    this.environmentSettings = applyTimeOfDayDefaults(this.environmentSettings, decoded.timeOfDay);
    this.updateKeyLightPosition();
    if (typeof document !== 'undefined') {
      document.body.dataset.timeOfDay = getTimeOfDayState(this.environmentSettings.timeOfDay).key;
    }
    this.callbacks.onEnvironmentSync?.(this.environmentSettings);
    this.rebuildSubtleWaterGrid();
    this.rebuildWaterPickPlane();
    this.history.clear();
    this.loadIsland(filtered, false);
    this.frameCameraToBounds(this.islandBounds, 0.45);
    this.persistCurrentIsland();
    this.emitLibraryState();
    this.audio.playUiTap('save');
    return true;
  }

  public captureThumbnailDataUrl(): string | null {
    if (typeof document === 'undefined' || this.disposed) return null;
    try {
      // 在同一帧立即渲染后抓取缩略图，无需开启 preserveDrawingBuffer 损耗性能
      if (this.composer) {
        this.composer.render();
      } else {
        this.renderer.render(this.scene, this.camera);
      }
      const thumb = document.createElement('canvas');
      thumb.width = 240;
      thumb.height = 140;
      const ctx = thumb.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(this.renderer.domElement, 0, 0, thumb.width, thumb.height);
      return thumb.toDataURL('image/jpeg', 0.72);
    } catch {
      return null;
    }
  }

  public getTownLibrary(): { entries: SavedTownEntry[]; currentId: string | null } {
    return {
      entries: this.townLibrary.list(),
      currentId: this.townLibrary.getCurrentId(),
    };
  }

  public saveTownAsNew(name?: string): SavedTownEntry | null {
    if (this.grid.size === 0) return null;
    const saved = this.townLibrary.saveCurrent(
      this.grid,
      this.islandSeed,
      getInfiniteGridChunkKeys(this.quadGrid),
      this.environmentSettings.timeOfDay,
      {
        name,
        thumbnail: this.captureThumbnailDataUrl(),
        forceNew: true,
      },
    );
    if (saved) {
      this.audio.playUiTap('save');
      this.emitLibraryState();
    }
    return saved;
  }

  public openLibraryTown(id: string): boolean {
    if (this.grid.size > 0 && id !== this.townLibrary.getCurrentId() && !isCaptureMode()) {
      this.townLibrary.saveCurrent(
        this.grid,
        this.islandSeed,
        getInfiniteGridChunkKeys(this.quadGrid),
        this.environmentSettings.timeOfDay,
        { thumbnail: this.captureThumbnailDataUrl() },
      );
    }
    const opened = this.townLibrary.open(id);
    if (!opened) return false;
    this.stopGrowth();
    const { payload } = opened;
    const nextQuadGrid = createV2Grid(payload.seed, payload.chunks);
    const filtered: VoxelGrid = new Map();
    for (const voxel of payload.voxels.values()) {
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
    this.islandSeed = payload.seed;
    this.quadGrid = nextQuadGrid;
    this.environmentSettings = applyTimeOfDayDefaults(this.environmentSettings, payload.timeOfDay);
    this.updateKeyLightPosition();
    if (typeof document !== 'undefined') {
      document.body.dataset.timeOfDay = getTimeOfDayState(this.environmentSettings.timeOfDay).key;
    }
    this.callbacks.onEnvironmentSync?.(this.environmentSettings);
    this.rebuildSubtleWaterGrid();
    this.rebuildWaterPickPlane();
    this.history.clear();
    this.loadIsland(filtered, false);
    this.persistCurrentIsland();
    this.resetCameraView(0.45);
    this.emitLibraryState();
    this.audio.playUiTap('preset');
    return true;
  }

  public renameLibraryTown(id: string, name: string): boolean {
    const ok = this.townLibrary.rename(id, name);
    if (ok) this.emitLibraryState();
    return ok;
  }

  public deleteLibraryTown(id: string): boolean {
    const ok = this.townLibrary.remove(id);
    if (ok) {
      this.audio.playUiTap();
      this.emitLibraryState();
    }
    return ok;
  }

  // =========================================================================
  // 2) 江南营造「图鉴与范例试搭」
  // =========================================================================

  public getAlmanacUnlockedIds(): string[] {
    return this.almanac.getUnlockedIds();
  }

  public loadAlmanacRecipe(entryId: string): boolean {
    const entry = ALMANAC_ENTRIES.find((item) => item.id === entryId);
    if (!entry) return false;
    this.stopGrowth();
    if (this.grid.size > 0 && !isCaptureMode()) {
      this.townLibrary.backupAndDetach(
        this.grid,
        this.islandSeed,
        getInfiniteGridChunkKeys(this.quadGrid),
        this.environmentSettings.timeOfDay,
        this.captureThumbnailDataUrl(),
      );
      this.emitLibraryState();
    }
    this.islandSeed = V2_DEFAULT_SEED;
    this.quadGrid = createV2Grid(V2_DEFAULT_SEED);
    this.rebuildSubtleWaterGrid();
    this.rebuildWaterPickPlane();
    this.history.clear();
    const recipeVoxels = entry.buildRecipe(this.quadGrid);
    this.loadIsland(recipeVoxels, true);
    this.resetCameraView(0.45);
    this.persistCurrentIsland();
    this.audio.playUiTap('preset');
    return true;
  }

  // =========================================================================
  // 3) 连续笔刷长度 (1..6) 与模式
  // =========================================================================

  public setBrushLength(length: number): void {
    const next = clampBrushLength(length);
    if (next === this.brushLength) return;
    this.brushLength = next;
    this.audio.playUiTap();
    this.callbacks.onBrushChange?.({ length: this.brushLength, mode: this.brushMode });
  }

  public setBrushMode(mode: BrushGrowthMode): void {
    if (mode === this.brushMode) return;
    this.brushMode = mode;
    this.audio.playUiTap();
    this.callbacks.onBrushChange?.({ length: this.brushLength, mode: this.brushMode });
  }

  public getBrushState(): { length: number; mode: BrushGrowthMode } {
    return { length: this.brushLength, mode: this.brushMode };
  }

  // =========================================================================
  // 4) 「入画漫游」街巷飞行视角（Dolly-Zoom 进退 + 建筑/水面碰撞）
  // =========================================================================

  public isFlyMode(): boolean {
    return this.flyMode;
  }

  public enterFlyMode(): void {
    if (this.flyMode) return;
    this.cameraResetAnim.cancel();
    this.hoverPreview.hide();
    this.waterGridOverlay?.setCursor(0, 0, false, true);

    if (!this.flySolids) {
      this.flySolids = buildFlySolidMap(
        this.quadGrid,
        this.grid,
        this.islandBounds.centerX,
        this.islandBounds.centerZ,
        this.islandBounds.radiusXZ,
      );
    }

    this.flySavedOrbit = {
      pos: this.camera.position.clone(),
      target: this.controls.target.clone(),
      fov: this.camera.fov,
    };

    const entry = computeFlyEntryPose(
      this.camera.position,
      this.controls.target,
      this.flySolids,
      this.camera.aspect,
    );
    const basis = getFlyBasis(entry);
    const toLook = new THREE.Vector3(
      entry.x + basis.forward[0] * 6,
      entry.y + basis.forward[1] * 6,
      entry.z + basis.forward[2] * 6,
    );

    this.flyMode = true;
    this.flyPose = entry;
    this.controls.enabled = false;
    this.flyTransition = {
      mode: 'enter',
      elapsed: 0,
      duration: 0.55,
      fromPos: this.camera.position.clone(),
      toPos: new THREE.Vector3(entry.x, entry.y, entry.z),
      fromLook: this.controls.target.clone(),
      toLook,
      fromFov: this.camera.fov,
      toFov: entry.fov,
    };

    if (typeof document !== 'undefined') {
      document.body.dataset.flyMode = 'true';
    }
    this.audio.playUiTap('photo');
    this.callbacks.onFlyModeChange?.(true);
  }

  public exitFlyMode(): void {
    if (!this.flyMode) return;
    this.flyMode = false;
    this.flyLookPointerId = null;
    this.flyInput = {
      forward: false,
      backward: false,
      left: false,
      right: false,
      up: false,
      down: false,
      fast: false,
    };

    const currentLook = new THREE.Vector3();
    this.camera.getWorldDirection(currentLook);
    currentLook.multiplyScalar(6).add(this.camera.position);

    const fallbackPose = computeResetCameraPose(this.islandBounds, 30, this.camera.aspect);
    const toPos = this.flySavedOrbit
      ? this.flySavedOrbit.pos.clone()
      : new THREE.Vector3(fallbackPose.position.x, fallbackPose.position.y, fallbackPose.position.z);
    const toLook = this.flySavedOrbit
      ? this.flySavedOrbit.target.clone()
      : new THREE.Vector3(fallbackPose.target.x, fallbackPose.target.y, fallbackPose.target.z);
    const toFov = this.flySavedOrbit?.fov ?? 30;

    this.controls.target.copy(toLook);
    this.flyTransition = {
      mode: 'exit',
      elapsed: 0,
      duration: 0.45,
      fromPos: this.camera.position.clone(),
      toPos,
      fromLook: currentLook,
      toLook,
      fromFov: this.camera.fov,
      toFov,
    };

    if (typeof document !== 'undefined') {
      document.body.dataset.flyMode = 'false';
    }
    this.audio.playUiTap('reset');
    this.callbacks.onFlyModeChange?.(false);
  }

  public toggleFlyMode(): void {
    if (this.flyMode) {
      this.exitFlyMode();
    } else {
      this.enterFlyMode();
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

      if (action === 'decorate') {
        return { coord: hitCoord, isDemolish: false };
      }

      if (action === 'garden' || action === 'path') {
        if (hitCoord.y === 0 && !this.grid.has(coordKey(hitCoord.quadId, 1))) {
          return { coord: hitCoord, isDemolish: false };
        }
        return null;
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

    // 2. Build / Garden / Path mode on water surface -> 点击水面加第 0 层台基（荷塘或青石栈道）
    if ((action === 'build' || action === 'garden' || action === 'path') && this.waterPickPlane) {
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

  /**
   * 检测指针是否按在已有建筑/台基的顶面（+Y），返回该列当前最高层 y，供「拖拽拔高/降层」手势使用。
   */
  private pickTopColumn(
    clientX: number,
    clientY: number,
  ): { quadId: number; topY: number } | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    this.pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const proxyHits = this.raycaster.intersectObjects(this.proxyGroup.children, false);
    if (proxyHits.length === 0) return null;
    const hit = proxyHits[0]!;
    if ((hit.faceIndex ?? 99) > 1) return null;
    const hitCoord = hit.object.userData.coord as VoxelCoord | undefined;
    if (!hitCoord) return null;
    let topY = hitCoord.y;
    while (topY + 1 < V2_MAX_LAYERS && this.grid.has(coordKey(hitCoord.quadId, topY + 1))) {
      topY++;
    }
    return { quadId: hitCoord.quadId, topY };
  }

  private applyDragRaiseTarget(desiredTopY: number): void {
    const active = this.raiseActive;
    if (!active) return;
    const clamped = Math.max(0, Math.min(V2_MAX_LAYERS - 1, desiredTopY));
    if (clamped === active.currentTopY) return;
    const quad = this.quadGrid.quads[active.quadId];
    if (!quad) return;

    this.almanac.hand(() => {
      if (clamped > active.currentTopY) {
        const ops: EditOp[] = [];
        let lastY = active.currentTopY;
        let startled = 0;
        for (let y = active.currentTopY + 1; y <= clamped; y++) {
          const k = coordKey(active.quadId, y);
          if (!this.inV2Bounds(active.quadId, y) || this.grid.has(k)) continue;
          startled += this.disturbSparrowsNearEdit(active.quadId, y);
          const voxel: VoxelData = {
            quadId: active.quadId,
            y,
            palette: this.palette,
            placedAt: this.elapsedTime,
          };
          this.grid.set(k, voxel);
          ops.push({
            type: 'add',
            quadId: voxel.quadId,
            y: voxel.y,
            palette: voxel.palette,
            placedAt: voxel.placedAt,
          });
          this.registerCellAnim(voxel.quadId, voxel.y, 1);
          this.registerNeighborsAnim(voxel.quadId, voxel.y);
          lastY = y;
        }
        active.currentTopY = clamped;
        if (ops.length > 0) {
          this.skeletonSession.applyEdits(this.grid, ops);
          this.audio.playPlace(lastY, this.computeSpatialAt(quad.center.x, lastY, quad.center.z));
          this.rebuildWorldFromSkeleton(true, {
            quadId: active.quadId,
            y: lastY,
            startledBirdsCount: startled,
          });
        }
      } else {
        const ops: EditOp[] = [];
        let lastRemovedY = active.currentTopY;
        for (let y = active.currentTopY; y > clamped; y--) {
          const k = coordKey(active.quadId, y);
          const prev = this.grid.get(k);
          if (!prev) continue;
          this.disturbSparrowsNearEdit(active.quadId, y);
          this.grid.delete(k);
          ops.push({ type: 'remove', quadId: active.quadId, y });
          this.demolishInk.spawn(quad, y, prev.palette);
          this.registerNeighborsAnim(active.quadId, y);
          lastRemovedY = y;
        }
        active.currentTopY = clamped;
        if (ops.length > 0) {
          this.skeletonSession.applyEdits(this.grid, ops);
          this.audio.playDemolish(
            lastRemovedY,
            this.computeSpatialAt(quad.center.x, lastRemovedY, quad.center.z),
          );
          this.rebuildWorldFromSkeleton(true);
        }
      }
    });
  }

  private performAction(
    clientX: number,
    clientY: number,
    action: ToolMode,
    options?: { stroke?: boolean },
  ): void {
    if (this.flyMode) return;
    if (this.growthPlayer.active) {
      this.skipGrowth();
    }
    const picked = this.pickCell(clientX, clientY, action);
    if (!picked) return;

    const { quadId, y } = picked.coord;
    const quad = this.quadGrid.quads[quadId];
    if (!quad) return;

    const key = coordKey(quadId, y);
    if (options?.stroke) {
      if (this.paintStrokeVisited.has(key)) return;
      this.paintStrokeVisited.add(key);
    }

    if (picked.isDemolish) {
      const prev = this.grid.get(key);
      if (prev) {
        this.almanac.hand(() => {
          this.disturbSparrowsNearEdit(quadId, y);
          this.grid.delete(key);
          if (options?.stroke) {
            this.paintStrokeBefore.push({ ...prev });
          } else {
            this.history.recordRemove(prev);
          }
          this.skeletonSession.applyEdit(this.grid, { type: 'remove', quadId, y });
          this.audio.playDemolish(y, this.computeSpatialAt(quad.center.x, y, quad.center.z));
          this.demolishInk.spawn(quad, y, prev.palette);
          this.registerNeighborsAnim(quadId, y);
          if (y === 0) this.spawnWaterImpact(quad.center.x, quad.center.z, 0.72);
          this.rebuildWorldFromSkeleton(true);
          this.persistCurrentIsland();
        });
      }
      return;
    }

    if (action === 'garden' || action === 'path' || action === 'decorate') {
      const existing = this.grid.get(key);
      if (action === 'decorate') {
        if (!existing) return;
        const prev = { ...existing };
        const nextVar = ((existing.variant ?? 0) + 1) % 4;
        const updated: VoxelData = { ...existing };
        if (nextVar === 0) delete updated.variant;
        else updated.variant = nextVar;
        this.grid.set(key, updated);
        if (options?.stroke) {
          this.paintStrokeBefore.push(prev);
          this.paintStrokeAfter.push({ ...updated });
        } else {
          this.history.push({ label: 'decorate', before: [prev], after: [updated] });
        }
        this.registerCellAnim(quadId, y, 2);
        this.audio.playPlace(Math.min(y + 1, 6), this.computeSpatialAt(quad.center.x, y, quad.center.z));
        this.rebuildWorldFromSkeleton(true);
        this.persistCurrentIsland();
        return;
      }

      if (y !== 0 || this.grid.has(coordKey(quadId, 1))) return;

      if (action === 'garden') {
        if (existing) {
          const prev = { ...existing };
          const updated: VoxelData = { ...existing };
          if (options?.stroke) {
            if (existing.garden) return;
            updated.garden = 'bamboo';
          } else {
            const cycle: Array<VoxelData['garden']> = [undefined, 'bamboo', 'flowerbed', 'lotus'];
            const idx = cycle.indexOf(existing.garden);
            const nextGarden = cycle[(idx + 1) % cycle.length];
            if (nextGarden) updated.garden = nextGarden;
            else delete updated.garden;
          }
          if (updated.garden) delete updated.path;
          this.grid.set(key, updated);
          if (options?.stroke) {
            this.paintStrokeBefore.push(prev);
            this.paintStrokeAfter.push({ ...updated });
          } else {
            this.history.push({ label: 'garden', before: [prev], after: [updated] });
          }
          this.registerCellAnim(quadId, 0, 2);
          this.audio.playPlace(1, this.computeSpatialAt(quad.center.x, 0, quad.center.z));
          this.rebuildWorldFromSkeleton(true);
          this.persistCurrentIsland();
          return;
        }
        // 点空水面：建带方塘荷池的青石台基
        if (!this.inV2Bounds(quadId, 0)) return;
        const voxel: VoxelData = {
          quadId,
          y: 0,
          palette: this.palette,
          placedAt: this.elapsedTime,
          garden: 'lotus',
        };
        this.grid.set(key, voxel);
        if (options?.stroke) {
          this.paintStrokeAfter.push({ ...voxel });
        } else {
          this.history.push({ label: 'garden', before: [], after: [voxel] });
        }
        this.skeletonSession.applyEdit(this.grid, {
          type: 'add',
          quadId,
          y: 0,
          palette: voxel.palette,
          placedAt: voxel.placedAt,
        });
        this.registerCellAnim(quadId, 0, 1);
        this.spawnWaterImpact(quad.center.x, quad.center.z);
        this.audio.playPlace(0, this.computeSpatialAt(quad.center.x, 0, quad.center.z));
        this.rebuildWorldFromSkeleton(true);
        this.persistCurrentIsland();
        return;
      }

      // action === 'path'
      if (existing) {
        const prev = { ...existing };
        const updated: VoxelData = { ...existing };
        const nextPath = options?.stroke ? true : !existing.path;
        if (nextPath === Boolean(existing.path)) return;
        if (nextPath) {
          updated.path = true;
          delete updated.garden;
        } else {
          delete updated.path;
        }
        this.grid.set(key, updated);
        if (options?.stroke) {
          this.paintStrokeBefore.push(prev);
          this.paintStrokeAfter.push({ ...updated });
        } else {
          this.history.push({ label: 'path', before: [prev], after: [updated] });
        }
        this.registerCellAnim(quadId, 0, 2);
        this.audio.playPlace(0, this.computeSpatialAt(quad.center.x, 0, quad.center.z));
        this.rebuildWorldFromSkeleton(true);
        this.persistCurrentIsland();
        return;
      }
      // 点空水面：铺设带青石小径的临水台基
      if (!this.inV2Bounds(quadId, 0)) return;
      const voxel: VoxelData = {
        quadId,
        y: 0,
        palette: this.palette,
        placedAt: this.elapsedTime,
        path: true,
      };
      this.grid.set(key, voxel);
      if (options?.stroke) {
        this.paintStrokeAfter.push({ ...voxel });
      } else {
        this.history.push({ label: 'path', before: [], after: [voxel] });
      }
      this.skeletonSession.applyEdit(this.grid, {
        type: 'add',
        quadId,
        y: 0,
        palette: voxel.palette,
        placedAt: voxel.placedAt,
      });
      this.registerCellAnim(quadId, 0, 1);
      this.spawnWaterImpact(quad.center.x, quad.center.z);
      this.audio.playPlace(0, this.computeSpatialAt(quad.center.x, 0, quad.center.z));
      this.rebuildWorldFromSkeleton(true);
      this.persistCurrentIsland();
      return;
    }

    const useLength = options?.stroke ? 1 : this.brushLength;
    const basis = this.getCameraBasis();
    const targets =
      useLength > 1
        ? planVoxelRun(
            this.quadGrid,
            this.grid,
            { quadId, y },
            useLength,
            this.brushMode,
            { x: basis.forward.x, z: basis.forward.z },
          )
        : this.inV2Bounds(quadId, y) && !this.grid.has(key)
          ? [{ quadId, y }]
          : [];

    if (targets.length === 0) return;

    this.almanac.hand(() => {
      const added: VoxelData[] = [];
      const ops: EditOp[] = [];
      let totalStartled = 0;

      for (const target of targets) {
        const tk = coordKey(target.quadId, target.y);
        if (!this.inV2Bounds(target.quadId, target.y) || this.grid.has(tk)) continue;
        totalStartled += this.disturbSparrowsNearEdit(target.quadId, target.y);
        const voxel: VoxelData = {
          quadId: target.quadId,
          y: target.y,
          palette: this.palette,
          placedAt: this.elapsedTime,
        };
        this.grid.set(tk, voxel);
        added.push(voxel);
        ops.push({
          type: 'add',
          quadId: voxel.quadId,
          y: voxel.y,
          palette: voxel.palette,
          placedAt: voxel.placedAt,
        });
        this.registerCellAnim(voxel.quadId, voxel.y, 1);
        this.registerNeighborsAnim(voxel.quadId, voxel.y);
        const tq = this.quadGrid.quads[voxel.quadId];
        if (tq && voxel.y === 0) {
          this.spawnWaterImpact(tq.center.x, tq.center.z);
        }
      }

      if (added.length === 0) return;

      if (options?.stroke) {
        this.paintStrokeAfter.push(...added);
      } else if (added.length === 1) {
        const first = added[0]!;
        this.history.recordPlace(first.quadId, first.y, first.palette, first.placedAt);
      } else {
        this.history.push({
          label: 'brush_run',
          before: [],
          after: added,
        });
      }

      this.skeletonSession.applyEdits(this.grid, ops);
      const last = added[added.length - 1]!;
      const lastQuad = this.quadGrid.quads[last.quadId] ?? quad;
      this.audio.playPlace(last.y, this.computeSpatialAt(lastQuad.center.x, last.y, lastQuad.center.z));
      const placedPos = {
        x: lastQuad.center.x,
        y: last.y === 0 ? PLINTH_HEIGHT : levelBottomY(last.y),
        z: lastQuad.center.z,
      };
      this.walkerCrowd.notifyPlacement(placedPos);
      this.townLife.notifyPlacement(placedPos);
      this.ecology.notifyDisturbance(placedPos.x, placedPos.z);
      this.rebuildWorldFromSkeleton(true, {
        quadId: last.quadId,
        y: last.y,
        startledBirdsCount: totalStartled,
      });
      this.persistCurrentIsland();
    });
  }

  private handleGestureEvents(events: readonly GestureEvent[]): void {
    for (const ev of events) {
      if (ev.type === 'tap_build') {
        this.performAction(ev.x, ev.y, this.toolMode);
        this.updateHover(ev.x, ev.y);
      } else if (ev.type === 'tap_demolish') {
        this.performAction(ev.x, ev.y, 'demolish');
        this.updateHover(ev.x, ev.y);
      } else if (ev.type === 'paint_start') {
        this.paintStrokeActive = true;
        this.paintStrokeBefore = [];
        this.paintStrokeAfter = [];
        this.paintStrokeVisited.clear();
        this.controls.enabled = false;
        this.performAction(ev.x, ev.y, this.toolMode, { stroke: true });
      } else if (ev.type === 'paint_move') {
        if (this.paintStrokeActive) {
          this.performAction(ev.x, ev.y, this.toolMode, { stroke: true });
        }
      } else if (ev.type === 'paint_end') {
        if (this.paintStrokeActive) {
          this.paintStrokeActive = false;
          this.controls.enabled = !this.flyMode;
          if (this.paintStrokeBefore.length > 0 || this.paintStrokeAfter.length > 0) {
            this.history.push({
              label: 'paint_stroke',
              before: this.paintStrokeBefore,
              after: this.paintStrokeAfter,
            });
            this.emitStats();
          }
          this.paintStrokeBefore = [];
          this.paintStrokeAfter = [];
          this.paintStrokeVisited.clear();
        }
      } else if (ev.type === 'raise_start') {
        if (this.raisePending) {
          const { quadId, startTopY, camPos, camTarget } = this.raisePending;
          this.controls.enabled = false;
          this.camera.position.copy(camPos);
          this.controls.target.copy(camTarget);
          this.controls.update();
          const before = new Map<string, VoxelData>();
          for (let y = 0; y < V2_MAX_LAYERS; y++) {
            const k = coordKey(quadId, y);
            const v = this.grid.get(k);
            if (v) before.set(k, { ...v });
          }
          this.raiseActive = {
            quadId,
            baseTopY: startTopY,
            currentTopY: startTopY,
            before,
          };
          this.hoverPreview.hide();
          this.renderer.domElement.style.cursor = 'ns-resize';
        }
      } else if (ev.type === 'raise_move') {
        if (this.raiseActive) {
          const steps = Math.round(-ev.totalDy / 34);
          this.applyDragRaiseTarget(this.raiseActive.baseTopY + steps);
        }
      } else if (ev.type === 'raise_end') {
        if (this.raiseActive) {
          const { quadId, before } = this.raiseActive;
          this.raiseActive = null;
          this.raisePending = null;
          this.controls.enabled = !this.flyMode;
          this.renderer.domElement.style.cursor = 'default';
          const beforeList: VoxelData[] = [];
          const afterList: VoxelData[] = [];
          for (let y = 0; y < V2_MAX_LAYERS; y++) {
            const k = coordKey(quadId, y);
            const prev = before.get(k);
            const curr = this.grid.get(k);
            if (prev && !curr) {
              beforeList.push(prev);
            } else if (!prev && curr) {
              afterList.push({ ...curr });
            }
          }
          if (beforeList.length > 0 || afterList.length > 0) {
            this.history.push({
              label: 'drag_raise',
              before: beforeList,
              after: afterList,
            });
            this.emitStats();
            this.persistCurrentIsland();
          }
        } else {
          this.raisePending = null;
        }
      }
    }
  }

  private updateHover(clientX: number, clientY: number): void {
    if (this.photoMode || this.flyMode) {
      this.hoverPreview.hide();
      this.waterGridOverlay?.setCursor(0, 0, false);
      this.renderer.domElement.style.cursor = this.flyMode ? 'grab' : 'default';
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

    // 光标拨弄互动（对标 Tiny Glade）：划过水面生淡墨涟漪、靠近栖息飞鸟轻惊起飞
    const isEmptyWater =
      picked.coord.y === 0 && !picked.isDemolish && !this.grid.has(coordKey(picked.coord.quadId, 0));
    if (isEmptyWater && now - this.lastCursorRippleMs >= 160) {
      const prev = this.lastCursorRipplePos;
      const moved = Number.isNaN(prev.x)
        ? Infinity
        : Math.hypot(quad.center.x - prev.x, quad.center.z - prev.y);
      if (moved >= 0.55) {
        this.lastCursorRippleMs = now;
        this.lastCursorRipplePos.set(quad.center.x, quad.center.z);
        this.spawnWaterImpact(quad.center.x, quad.center.z, 0.34);
      }
    }
    if (now - this.lastCursorBirdMs >= 320) {
      const [yLo, yHi] = voxelLayerYRange(picked.coord.y);
      const hoverY = (yLo + yHi) * 0.5;
      for (const bird of this.birds) {
        if (!bird.perch || bird.state !== 'perched') continue;
        const distXZ = Math.hypot(bird.perch.pos.x - quad.center.x, bird.perch.pos.z - quad.center.z);
        if (distXZ <= 1.25 && Math.abs(bird.perch.pos.y - hoverY) <= 1.4) {
          this.lastCursorBirdMs = now;
          this.beginBirdTakeoff(bird, true);
          this.audio.playBirdFlutter(
            this.computeSpatialAt(bird.position.x, bird.position.y, bird.position.z),
            bird.species === 'egret',
          );
          break;
        }
      }
    }
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement;

    const onPointerDown = (e: PointerEvent) => {
      if (this.photoMode) return;
      this.audio.unlock();
      if (this.flyMode) {
        this.flyLookPointerId = e.pointerId;
        this.flyLookLast = { x: e.clientX, y: e.clientY };
        dom.style.cursor = 'grabbing';
        return;
      }
      this.raisePending = null;
      let canRaise = false;
      if (e.button === 0 && !e.shiftKey && this.toolMode === 'build') {
        const col = this.pickTopColumn(e.clientX, e.clientY);
        if (col) {
          canRaise = true;
          this.raisePending = {
            quadId: col.quadId,
            startTopY: col.topY,
            camPos: this.camera.position.clone(),
            camTarget: this.controls.target.clone(),
          };
        }
      }
      const events = this.gestureMachine.onPointerDown({
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        button: e.button,
        shiftKey: e.shiftKey,
        pointerType: e.pointerType,
        nowMs: performance.now(),
        canRaise,
      });
      this.handleGestureEvents(events);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (this.photoMode) return;
      if (this.flyMode) {
        if (this.flyLookPointerId === e.pointerId && this.flyPose && !this.flyTransition) {
          const dx = e.clientX - this.flyLookLast.x;
          const dy = e.clientY - this.flyLookLast.y;
          this.flyLookLast = { x: e.clientX, y: e.clientY };
          this.flyPose = applyFlyLookDelta(this.flyPose, dx, dy);
        }
        return;
      }
      if (this.gestureMachine.getPointerCount() === 0) {
        this.updateHover(e.clientX, e.clientY);
        return;
      }
      const events = this.gestureMachine.onPointerMove({
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
      });
      this.handleGestureEvents(events);
    };

    const onPointerUp = (e: PointerEvent) => {
      if (this.photoMode) return;
      if (this.flyMode) {
        if (this.flyLookPointerId === e.pointerId) {
          this.flyLookPointerId = null;
          dom.style.cursor = 'grab';
        }
        return;
      }
      const events = this.gestureMachine.onPointerUp({
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
      });
      this.handleGestureEvents(events);
    };

    const onWheel = (e: WheelEvent) => {
      if (this.photoMode || this.flyMode) return;
      if (e.shiftKey) {
        e.preventDefault();
        const step = e.deltaY < 0 ? 1 : -1;
        this.setBrushLength(this.brushLength + step);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!this.flyMode) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      switch (e.code) {
        case 'KeyW':
        case 'ArrowUp':
          this.flyInput.forward = true;
          e.preventDefault();
          break;
        case 'KeyS':
        case 'ArrowDown':
          this.flyInput.backward = true;
          e.preventDefault();
          break;
        case 'KeyA':
        case 'ArrowLeft':
          this.flyInput.left = true;
          e.preventDefault();
          break;
        case 'KeyD':
        case 'ArrowRight':
          this.flyInput.right = true;
          e.preventDefault();
          break;
        case 'KeyE':
        case 'Space':
          this.flyInput.up = true;
          e.preventDefault();
          break;
        case 'KeyQ':
          this.flyInput.down = true;
          e.preventDefault();
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
          this.flyInput.fast = true;
          break;
        case 'Escape':
          this.exitFlyMode();
          e.preventDefault();
          break;
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      switch (e.code) {
        case 'KeyW':
        case 'ArrowUp':
          this.flyInput.forward = false;
          break;
        case 'KeyS':
        case 'ArrowDown':
          this.flyInput.backward = false;
          break;
        case 'KeyA':
        case 'ArrowLeft':
          this.flyInput.left = false;
          break;
        case 'KeyD':
        case 'ArrowRight':
          this.flyInput.right = false;
          break;
        case 'KeyE':
        case 'Space':
          this.flyInput.up = false;
          break;
        case 'KeyQ':
          this.flyInput.down = false;
          break;
        case 'ShiftLeft':
        case 'ShiftRight':
          this.flyInput.fast = false;
          break;
      }
    };

    const onDblClick = (e: MouseEvent) => {
      if (this.photoMode || this.flyMode) return;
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
      if (this.paintStrokeActive) {
        this.handleGestureEvents([{ type: 'paint_end' }]);
      }
      this.gestureMachine.reset();
      this.flyLookPointerId = null;
      this.hoverPreview.hide();
      this.waterGridOverlay?.setCursor(0, 0, false);
      this.renderer.domElement.style.cursor = this.flyMode ? 'grab' : 'default';
    };
    const onContextLost = (e: Event) => e.preventDefault();

    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('pointercancel', onPointerLeave);
    dom.addEventListener('wheel', onWheel, { passive: false });
    dom.addEventListener('dblclick', onDblClick);
    dom.addEventListener('pointerleave', onPointerLeave);
    dom.addEventListener('contextmenu', onContextMenu);
    dom.addEventListener('webglcontextlost', onContextLost);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);

    this.unbindEvents = () => {
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointermove', onPointerMove);
      dom.removeEventListener('pointerup', onPointerUp);
      dom.removeEventListener('pointercancel', onPointerLeave);
      dom.removeEventListener('wheel', onWheel);
      dom.removeEventListener('dblclick', onDblClick);
      dom.removeEventListener('pointerleave', onPointerLeave);
      dom.removeEventListener('contextmenu', onContextMenu);
      dom.removeEventListener('webglcontextlost', onContextLost);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }

  private unbindEvents: () => void = () => {};

  private handleResize(): void {
    if (this.disposed) return;
    const w = Math.max(this.container.clientWidth, 1);
    const h = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = w / h;
    if (this.flyMode && this.flyPose && !this.flyTransition) {
      this.flyPose.fov = computeFlyFov(this.camera.aspect);
      this.camera.fov = this.flyPose.fov;
    }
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
    const elevation = THREE.MathUtils.degToRad(
      getEffectiveLightElevationDeg(env.sunElevationDeg, timeOfDay.nightFactor),
    );
    this.sunDir.set(
      Math.cos(azimuth) * Math.cos(elevation),
      Math.sin(elevation),
      Math.sin(azimuth) * Math.cos(elevation),
    );
    this.islandCenter.set(this.islandBounds.centerX, 0, this.islandBounds.centerZ);
    this.atmosphere.update(dt, env, this.sunDir, this.islandCenter);
    const atmo = this.atmosphere;
    const au = atmo.uniforms;
    const colors = timeOfDay.colors;
    _timePaletteHorizon.set(colors.horizon);
    _timePaletteZenith.set(colors.zenith);
    _timePaletteMist.set(colors.mist);
    _timePaletteCloudLight.set(colors.cloudLight);
    _timePaletteCloudShade.set(colors.cloudShade);
    _timePaletteSea.set(colors.seaDeep);
    // 晴/薄雾以四时色盘为主（贴合概念图），暴雨时向灰青微拉但不冲淡暮/夜基调
    const paletteMix = Math.max(0.88 - au.uRain.value * 0.16, 0.72 + this.nightFactor * 0.22);
    au.uHorizonColor.value.lerp(_timePaletteHorizon, paletteMix);
    au.uZenithColor.value.lerp(_timePaletteZenith, paletteMix);
    au.uMistColor.value.lerp(_timePaletteMist, paletteMix);
    au.uCloudLight.value.lerp(_timePaletteCloudLight, paletteMix * 0.85);
    au.uCloudShade.value.lerp(_timePaletteCloudShade, paletteMix * 0.85);
    au.uSeaDeep.value.lerp(_timePaletteSea, paletteMix);

    // 天穹与雾色：雾融入地平雾带，背景色作为无天穹时的兜底
    _tmpColor.copy(au.uMistColor.value);
    (this.scene.background as THREE.Color).copy(_tmpColor);
    this.fog.color.copy(au.uMistColor.value);
    this.fog.density = 0.004 + 0.03 * au.uFog.value + 0.004 * au.uRain.value;
    this.scene.fog = this.imageryFlags.fogCards ? this.fog : null;

    this.skyDome.mesh.visible = false;
    this.waterSystem.group.visible = false;
    const weatherImagery = computeWeatherImageryState(env);
    this.silkWater.setVisible(true);
    this.silkWater.setRippleEnabled(this.imageryFlags.ripples);
    this.silkWater.setPalette(
      colors.waterColor,
      colors.waterLight,
      colors.waterFar,
      colors.waterInk,
      colors.waterFoam,
    );
    this.silkWater.setIsland(this.islandBounds.centerX, this.islandBounds.centerZ, this.islandBounds.radiusXZ);
    this.silkWater.update(this.elapsedTime, this.camera);
    const showRainLines =
      this.imageryFlags.rain &&
      (weatherImagery.rainStreakIntensity > 0.001 || weatherImagery.eaveDripIntensity > 0.01);
    const showWeatherParticles =
      showRainLines ||
      (this.imageryFlags.petals &&
        (weatherImagery.plumPetalDensity > 0.01 || weatherImagery.willowCatkinDensity > 0.01));
    this.rain.setVisible(showRainLines, showWeatherParticles);

    // 光影：四时色盘驱动主光方向、色温与强度，同时尊重手动调节与云雨遮挡
    const cover = atmo.cloudCover;
    const occl = atmo.sunOcclusion;
    const sunDim = (1 - 0.42 * occl) * (1 - 0.18 * cover) * (1 - 0.15 * au.uRain.value);
    const daylight = 1 - this.nightFactor;
    _timeSunColor.set(colors.sunColor);
    this.keyLight.color.copy(_timeSunColor).lerp(_overcastSun, cover * 0.28 * daylight);
    this.keyLight.intensity = 2.05 * env.lightIntensity * sunDim * (0.14 + daylight * 0.86);
    this.keyLight.shadow.radius = 2.4 + cover * 3.2 + occl * 2;
    this.keyLight.shadow.intensity = THREE.MathUtils.clamp(1 - 0.4 * occl - 0.2 * cover, 0.35, 1);
    this.hemiLight.color.copy(_dayHemiSky).lerp(au.uZenithColor.value, 0.45).lerp(_nightHemiSky, this.nightFactor);
    this.hemiLight.groundColor.copy(_dayHemiGnd).lerp(au.uSeaDeep.value, 0.45).lerp(_nightHemiGnd, this.nightFactor);
    this.hemiLight.intensity = 0.72 * (0.2 + 0.8 * env.lightIntensity) *
      (1 + 0.18 * cover + 0.12 * occl) * (1 - this.nightFactor * 0.68);
    this.rimLight.intensity = 0.36 * env.lightIntensity * (1 - 0.3 * cover) * (1 - this.nightFactor * 0.72);
    // C1 规范：夜灯与窗光全部在合批材质内完成（零 PointLight）
    for (let i = 0; i < this.nightLights.length; i++) {
      this.nightLights[i].intensity = 0;
    }

    miniatureDetailUniforms.uTimeOfDay.value = env.timeOfDay;
    miniatureDetailUniforms.uNightFactor.value = this.nightFactor;
    miniatureDetailUniforms.uWindowGlow.value = timeOfDay.windowGlow;
    miniatureDetailUniforms.uLanternGlow.value = timeOfDay.lanternGlow;
    miniatureDetailUniforms.uRiverLanternGlow.value = timeOfDay.riverLanternGlow;
    miniatureDetailUniforms.uSunDir.value.copy(this.sunDir);
    miniatureDetailUniforms.uSunColor.value.copy(this.keyLight.color);
    miniatureDetailUniforms.uSunIntensity.value = env.lightIntensity * sunDim;
    miniatureDetailUniforms.uSkyFillTop.value.set(colors.skyFillTop);
    miniatureDetailUniforms.uSkyFillBottom.value.set(colors.skyFillBottom);
    miniatureDetailUniforms.uShoreWhite.value.set(colors.shoreWhite);
    miniatureDetailUniforms.uWindStrength.value = Math.max(0.28, atmo.wind + atmo.gust * 0.45);
    miniatureDetailUniforms.uWindDir.value.copy(atmo.windDir);
    miniatureDetailUniforms.uWetness.value = weatherImagery.surfaceWetness;

    this.skyLanternRoot.visible = false;
    this.smokeRoot.visible = this.imageryFlags.smoke;
    this.materials.updateAtmosphere(this.nightFactor, this.elapsedTime);
    this.materials.setWetness(weatherImagery.surfaceWetness);
    if (this.bloomPass) this.bloomPass.strength = 0;
    if (this.tiltShiftPass) {
      this.tiltShiftPass.enabled = !this.isSoftwareGl;
      const tu = this.tiltShiftPass.uniforms;
      tu.uNight.value = this.nightFactor;
      tu.uRain.value = au.uRain.value;
      tu.uFog.value = au.uFog.value;
      tu.uCloud.value = cover;
      tu.uTime.value = this.elapsedTime;
      tu.uMist.value.copy(au.uMistColor.value);
    }

    // S5 空间声景：每 0.25s 同步天气底噪与四时稀疏空间环境事件
    this.ambienceTimer -= dt;
    if (this.ambienceTimer <= 0) {
      const stepSec = Math.max(0.25, 0.25 - this.ambienceTimer);
      this.ambienceTimer = 0.25;
      this.soundBoats.length = 0;
      for (const b of this.boatTraffic.getCanalBoats()) {
        this.soundBoats.push({ x: b.x, y: b.y, z: b.z });
      }
      for (const s of this.boatTraffic.getSailboats()) {
        this.soundBoats.push({ x: s.x, y: s.y, z: s.z });
      }
      this.soundBirds.length = 0;
      for (let i = 0; i < this.birds.length; i++) {
        const b = this.birds[i]!;
        this.soundBirds.push({ x: b.position.x, y: b.position.y, z: b.position.z });
      }
      this.audio.updateSoundscape(stepSec, {
        timeOfDay: env.timeOfDay,
        rain: env.rainIntensity,
        wind: atmo.wind,
        gust: atmo.gust,
        fog: env.fogIntensity,
        camera: this.getCameraBasis(),
        anchors: {
          islandCenter: { x: this.islandBounds.centerX, y: 0.5, z: this.islandBounds.centerZ },
          blockCount: this.grid.size,
          boats: this.soundBoats,
          birds: this.soundBirds,
          eaves: this.soundEaves,
          streets: this.soundStreets,
          trees: this.soundTrees,
        },
      });
    }
  }

  private getCameraBasis(): CameraBasis {
    this.camera.updateMatrixWorld();
    this.camRightScratch.setFromMatrixColumn(this.camera.matrixWorld, 0).normalize();
    this.camForwardScratch.setFromMatrixColumn(this.camera.matrixWorld, 2).multiplyScalar(-1).normalize();
    return {
      position: { x: this.camera.position.x, y: this.camera.position.y, z: this.camera.position.z },
      right: { x: this.camRightScratch.x, y: this.camRightScratch.y, z: this.camRightScratch.z },
      forward: { x: this.camForwardScratch.x, y: this.camForwardScratch.y, z: this.camForwardScratch.z },
    };
  }

  private computeSpatialAt(x: number, y: number, z: number): SpatialAudioParams {
    return computeSpatialAudioParams({ x, y, z }, this.getCameraBasis());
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
    this.syncWindowFlashUniforms();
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

    // 8. Animate Rising Chimney Smoke Wisps (single InstancedMesh; density tracks time-of-day hearth rhythm)
    const smokeDensity = getTimeOfDayState(this.environmentSettings.timeOfDay).smokeDensity;
    const smokeVisible = this.imageryFlags.smoke && this.smokePuffs.length > 0 && smokeDensity > 0.01;
    this.smokeMesh.visible = smokeVisible;
    if (smokeVisible) {
      this.smokeMesh.count = this.smokePuffs.length;
      const windX = this.atmosphere.windDir.x * (0.28 + this.atmosphere.wind * 0.42);
      const windZ = this.atmosphere.windDir.y * (0.28 + this.atmosphere.wind * 0.42);
      for (let i = 0; i < this.smokePuffs.length; i++) {
        const p = this.smokePuffs[i];
        p.age += dt;
        if (p.age >= p.life) p.age -= p.life;
        const frac = p.age / p.life;
        const curl = Math.sin(this.elapsedTime * 1.35 + frac * 5.2 + i * 0.7) * (0.04 + frac * 0.08);
        _smokeDummy.position.set(
          p.origin.x + (windX + p.driftX * 0.3) * frac * 1.45 + curl,
          p.origin.y + frac * 1.28,
          p.origin.z + (windZ + p.driftZ * 0.3) * frac * 1.45 + curl * 0.6,
        );
        _smokeDummy.rotation.set(0, 0, 0);
        const rad = 0.44 + frac * 1.45;
        _smokeDummy.scale.set(rad * 0.92, rad * 1.18, rad * 0.92);
        _smokeDummy.updateMatrix();
        this.smokeMesh.setMatrixAt(i, _smokeDummy.matrix);
        const fadeIn = Math.min(1, frac / 0.16);
        const fadeOut = Math.pow(1 - frac, 1.35);
        this.smokeOpacityArray[i] = fadeIn * fadeOut * 0.36 * smokeDensity;
      }
      this.smokeMesh.instanceMatrix.needsUpdate = true;
      this.smokeOpacityAttr.needsUpdate = true;
    }

    // 9. S4 天气意象：细雨斜丝、檐下滴水、落梅、柳絮与水面雨点涟漪（复用原有 2 Draw Calls）
    const target = this.controls.target;
    const camDist = this.camera.position.distanceTo(target);
    const weatherImagery = computeWeatherImageryState(this.environmentSettings);
    if (this.rain.lines.visible || this.rain.splashes.visible) {
      const rain = weatherImagery.rainStreakIntensity;
      this.rainFocus.set(target.x, 0, target.z);
      const hits = this.rain.update(dt, {
        intensity: this.imageryFlags.rain ? rain : 0,
        eaveDripIntensity: this.imageryFlags.rain ? weatherImagery.eaveDripIntensity : 0,
        plumPetalDensity: weatherImagery.plumPetalDensity,
        willowCatkinDensity: weatherImagery.willowCatkinDensity,
        petalsEnabled: this.imageryFlags.petals,
        nightFactor: this.nightFactor,
        windDir: this.atmosphere.windDir,
        wind: this.atmosphere.wind,
        focus: this.rainFocus,
        spread: THREE.MathUtils.clamp(camDist * 0.6, 9, 30),
        color: this.atmosphere.uniforms.uCloudLight.value,
      });
      this.rainHitAccumulator += hits;

      if (this.imageryFlags.rain && (rain > 0.02 || weatherImagery.eaveDripIntensity > 0.05)) {
        this.raindropTimer -= dt;
        if (this.raindropTimer <= 0) {
          const dropRate = Math.max(rain, weatherImagery.eaveDripIntensity * 0.45);
          this.raindropTimer = 0.16 + this.rand() * 0.22 + (1 - dropRate) * 0.42;
          if (this.imageryFlags.ripples) {
            const spread = THREE.MathUtils.clamp(camDist * 0.45, 6, 18);
            const rx = target.x + (this.rand() - 0.5) * 2 * spread;
            const rz = target.z + (this.rand() - 0.5) * 2 * spread;
            this.spawnRipple(rx, rz, 1.05 + dropRate * 0.75, 0.55 + dropRate * 0.25);
          }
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

    // 11. 分帧生长动画与触屏长按手势推进
    this.stepGrowthAnimation();
    const lpEvents = this.gestureMachine.checkLongPress(performance.now());
    if (lpEvents.length > 0) this.handleGestureEvents(lpEvents);

    // 12. 相机更新：入画漫游过渡 / 街巷飞行 / 常规轨道相机
    let activeTarget = this.controls.target;
    if (this.flyTransition) {
      const tr = this.flyTransition;
      tr.elapsed = Math.min(tr.duration, tr.elapsed + Math.max(dt, 0.016));
      const rawT = tr.duration > 0 ? tr.elapsed / tr.duration : 1;
      const ease = 1 - Math.pow(1 - rawT, 3);
      this.camera.position.lerpVectors(tr.fromPos, tr.toPos, ease);
      this.flyLookTargetScratch.lerpVectors(tr.fromLook, tr.toLook, ease);
      this.camera.fov = THREE.MathUtils.lerp(tr.fromFov, tr.toFov, ease);
      this.camera.updateProjectionMatrix();
      this.camera.lookAt(this.flyLookTargetScratch);
      activeTarget = this.flyLookTargetScratch;
      if (rawT >= 1) {
        const finishedMode = tr.mode;
        this.flyTransition = null;
        if (finishedMode === 'exit') {
          this.controls.enabled = true;
          this.controls.update();
        }
      }
    } else if (this.flyMode && this.flyPose && this.flySolids) {
      this.flyPose = stepFlyPose(this.flyPose, this.flyInput, dt, this.flySolids);
      const basis = getFlyBasis(this.flyPose);
      this.camera.position.set(this.flyPose.x, this.flyPose.y, this.flyPose.z);
      this.flyLookTargetScratch.set(
        this.flyPose.x + basis.forward[0] * 6,
        this.flyPose.y + basis.forward[1] * 6,
        this.flyPose.z + basis.forward[2] * 6,
      );
      this.camera.lookAt(this.flyLookTargetScratch);
      activeTarget = this.flyLookTargetScratch;
    } else {
      const resetting = this.cameraResetAnim.step(dt, this.camera.position, this.controls.target);
      if (resetting) {
        this.camera.lookAt(this.controls.target);
      } else {
        this.controls.update();
        clampPanTargetHeight(this.controls.target, this.camera.position, this.islandBounds);
      }
    }

    this.updateKeyLightPosition();
    this.extendCanvasToCamera();
    this.songSky.update(this.camera);
    this.silkWater.update(this.elapsedTime, this.camera);

    const t0 = performance.now();
    this.renderer.info.reset();
    if (this.composer) {
      const camDist = this.camera.position.distanceTo(activeTarget);
      miniatureDetailUniforms.uCameraDist.value = camDist;
      this.inkLinePass?.setTarget(activeTarget);
      this.composer.render();
    } else {
      miniatureDetailUniforms.uCameraDist.value = this.camera.position.distanceTo(activeTarget);
      this.renderer.render(this.scene, this.camera);
    }
    this.lastFrameMs = performance.now() - t0;

    // 13. 自适应画质调度器（2 秒滑动窗口动态升降像素比、墨线倍率与阴影）
    const nextTier = this.qualityGovernor.recordFrame(this.lastFrameMs, performance.now());
    if (nextTier) {
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, nextTier.maxPixelRatio));
      this.inkLinePass?.setInkScale(nextTier.inkScale);
      this.keyLight.castShadow = nextTier.shadowEnabled && !this.isSoftwareGl;
      this.handleResize();
      this.emitStats();
    }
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

  public setTimeOfDay(timeOfDay: number): void {
    const next = applyTimeOfDayDefaults(this.environmentSettings, timeOfDay);
    this.setEnvironmentSettings(next);
    this.callbacks.onEnvironmentSync?.(this.environmentSettings);
    this.updateAtmosphereBlend(0);
  }

  public patchEnvironmentSettings(update: Partial<BuildEnvironmentSettings>): void {
    const next = applyEnvironmentUpdate(this.environmentSettings, update);
    this.setEnvironmentSettings(next);
    this.callbacks.onEnvironmentSync?.(this.environmentSettings);
    this.updateAtmosphereBlend(0);
  }

  public setEnvironmentSettings(settings: BuildEnvironmentSettings): void {
    const prevTimeOfDay = this.environmentSettings.timeOfDay;
    this.environmentSettings = normalizeBuildEnvironmentSettings(settings);
    this.updateKeyLightPosition();
    if (typeof document !== 'undefined') {
      document.body.dataset.timeOfDay = getTimeOfDayState(this.environmentSettings.timeOfDay).key;
    }
    if (Math.abs(prevTimeOfDay - this.environmentSettings.timeOfDay) > 0.0005) {
      this.persistCurrentIsland();
    }
  }

  private updateKeyLightPosition(): void {
    const timeOfDay = getTimeOfDayState(this.environmentSettings.timeOfDay);
    const azimuth = THREE.MathUtils.degToRad(this.environmentSettings.sunAzimuthDeg);
    const elevation = THREE.MathUtils.degToRad(
      getEffectiveLightElevationDeg(this.environmentSettings.sunElevationDeg, timeOfDay.nightFactor),
    );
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
    this.livingWorld.dispose();
    this.smokeSphereGeo.dispose();
    this.smokeMat.dispose();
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
