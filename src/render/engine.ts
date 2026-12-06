import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { JiangnanAudio } from '../game/audio';
import {
  coordKey,
  createDemoIsland,
  createRandomIsland,
  evaluateTopology,
  evalSpringScale,
  inBounds,
  LAYER_HEIGHT,
  removeVoxel,
  setVoxel,
  type VoxelGrid,
} from '../game/gridLogic';
import { findQuadAtPoint, generateIrregularQuadGrid } from '../game/quadGrid';
import type {
  AtmosphereMode,
  ChimneySpot,
  IrregularQuadGrid,
  PaletteId,
  QuadCell,
  ToolMode,
  WonderId,
} from '../game/types';

interface VoxelCoord {
  quadId: number;
  y: number;
}
import { createMaterialLibrary, type JiangnanMaterialLibrary } from './looks/miniature/materials';
import {
  buildCellObject,
  buildCourtyardWonder,
  buildEgret,
  buildLanternString,
  buildWeepingWillow,
  createSharedGeometries,
  type AnimatedBoat,
  type AnimatedKoi,
  type AnimatedLantern,
  type AnimatedWillow,
  type SharedGeometries,
} from './looks/miniature/quadBuilders';
import {
  createInkSkyDome,
  createRippledWaterSystem,
  type InkSkyDome,
  type RippledWaterSystem,
} from './env/skyAndWater';
import { createProceduralTextures, type ProceduralTextures } from './looks/miniature/textures';
import { createCineWater, type CineWaterSystem } from './env/cineWater';
import { installHeightFog } from './env/fogChunks';
import { createFogLayers, type FogLayersSystem } from './env/fogLayers';
import { createOvercastLightingRig, type OvercastLightingRig } from './env/overcastLighting';
import { createCinePostPipeline, type CinePostPipeline } from './post/cinePost';
import { TiltShiftVignetteShader } from './post/tiltShiftVignette';
import { createSeededRandom, defaultRandom, type RandomSource } from './random';
import { attachCaptureBridge, isCaptureMode, type CaptureTelemetry } from '../capture/bridge';
import { createS1SliceScene, type S1SliceScene } from '../tour/s1SliceScene';

export interface EngineOptions {
  /** 可注入的确定性随机源（默认 Math.random） */
  rand?: RandomSource;
  /** 手动时钟模式：暂停自动 RAF 循环，由 stepFrame() 驱动（?capture=1 使用） */
  manualClock?: boolean;
}

export interface EngineCallbacks {
  onWonderUnlock: (wonder: WonderId, unlocked: WonderId[]) => void;
  onStatsChange: (stats: { blockCount: number; unlockedWonders: WonderId[] }) => void;
}

interface PopAnimation {
  bodyGroup: THREE.Group;
  roofGroup: THREE.Group;
  elapsed: number;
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

interface FloatingRiverLantern {
  group: THREE.Group;
  halo: THREE.Sprite;
  baseX: number;
  baseZ: number;
  phase: number;
  driftRadius: number;
}

interface SoaringEgret {
  group: THREE.Group;
  wingL: THREE.Mesh;
  wingR: THREE.Mesh;
  radiusX: number;
  radiusZ: number;
  baseY: number;
  speed: number;
  phase: number;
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
const _dayBg = new THREE.Color('#BDD3D6');
const _nightBg = new THREE.Color('#121C2B');
const _daySun = new THREE.Color('#FFF4DD');
const _nightMoon = new THREE.Color('#7AA2D4');
const _dayHemiSky = new THREE.Color(0xe5f0f4);
const _dayHemiGnd = new THREE.Color(0x46636d);
const _nightHemiSky = new THREE.Color(0x284066);
const _nightHemiGnd = new THREE.Color(0x0f1826);
const _hoverBuildColor = new THREE.Color('#FFFDF6');
const _hoverDemolishColor = new THREE.Color('#D95B43');

const DAY_FOG_DENSITY = 0.0085;
const NIGHT_FOG_DENSITY = 0.0155;

const RAIN_COUNT = 165;
const RIPPLE_POOL_SIZE = 22;
const SKY_LANTERN_COUNT = 22;
const RIVER_LANTERN_COUNT = 14;
const EGRET_COUNT = 5;
const NIGHT_LIGHT_COUNT = 6;
const SMOKE_PUFFS_PER_CHIMNEY = 3;

export class JiangnanEngine {
  private container: HTMLElement;
  private callbacks: EngineCallbacks;
  private rand: RandomSource;
  private manualClock: boolean;
  private detachCaptureBridge: () => void = () => {};
  private viewMode: 'build' | 'tour' = 'build';
  private activeShot: string | null = null;
  private s1Slice: S1SliceScene | null = null;
  private lastFrameMs = 0;
  private audio = new JiangnanAudio();

  private isSoftwareGl: boolean;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;

  // GPU-only Post-Processing Pipeline (Build) & Cinema Pipeline (Tour T1.1/T1.2/T1.3)
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private tiltShiftPass: ShaderPass | null = null;
  private cinePost: CinePostPipeline | null = null;
  private buildEnvTexture: THREE.Texture;
  private overcastLighting: OvercastLightingRig;
  private fogLayers: FogLayersSystem;
  private cineWater: CineWaterSystem;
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

  // Ink-Wash Sky Dome, Rippled Water & Fog
  private skyDome: InkSkyDome;
  private waterSystem: RippledWaterSystem;
  private fog: THREE.FogExp2;

  // Atmospheric Particles & Living Creatures
  private rainLines: THREE.LineSegments;
  private rainPositions: Float32Array;
  private rainMat: THREE.LineBasicMaterial;
  private raindropTimer = 0;

  private skyLanternRoot = new THREE.Group();
  private skyLanterns: SkyLantern[] = [];
  private skyLanternMat: THREE.MeshBasicMaterial;
  private skyLanternTrailMat: THREE.MeshBasicMaterial;

  private riverLanternRoot = new THREE.Group();
  private riverLanterns: FloatingRiverLantern[] = [];

  private egretRoot = new THREE.Group();
  private egrets: SoaringEgret[] = [];

  private smokeRoot = new THREE.Group();
  private smokePuffs: SmokePuff[] = [];
  private smokeSphereGeo = new THREE.SphereGeometry(0.065, 7, 6);

  // Pooled Water Ripples
  private ripples: WaterRipple[] = [];
  private rippleCursor = 0;

  // Townscaper Irregular Quad World State
  private quadGrid: IrregularQuadGrid;
  private grid: VoxelGrid = new Map();
  private unlockedWonders = new Set<WonderId>();
  private palette: PaletteId = 'ink';
  private toolMode: ToolMode = 'build';
  private atmosphere: AtmosphereMode = 'rain';
  private nightFactor = 0;
  private photoMode = false;

  // Built Scene Graph Containers
  private waterGridLines: THREE.LineSegments | null = null;
  private worldGroup = new THREE.Group();
  private reflectionGroup = new THREE.Group();
  private proxyGroup = new THREE.Group();
  private waterPickPlane: THREE.Mesh;
  private hoverFrame: THREE.LineSegments;
  private hoverMat: THREE.LineBasicMaterial;
  private hoverPositions: Float32Array;

  private worldDisposables: THREE.BufferGeometry[] = [];
  private proxyDisposables: THREE.BufferGeometry[] = [];
  private proxyMat = new THREE.MeshBasicMaterial({ visible: false });

  private popAnimations: PopAnimation[] = [];
  private animatedLanterns: AnimatedLantern[] = [];
  private animatedBoats: AnimatedBoat[] = [];
  private animatedKoi: AnimatedKoi[] = [];
  private animatedWillows: AnimatedWillow[] = [];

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

    // T1.2：在任何材质编译前安装全局贴水高度雾补丁（与 FogExp2 密度绑定）
    installHeightFog();

    // 1. Renderer — Cinema-grade miniature pipeline
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    const w = Math.max(container.clientWidth, 1);
    const h = Math.max(container.clientHeight, 1);
    this.renderer.setSize(w, h);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    // 2. Scene, Fog & Studio PMREM Environment
    this.scene = new THREE.Scene();
    this.scene.background = _dayBg.clone();
    this.fog = new THREE.FogExp2(_dayBg.getHex(), DAY_FOG_DENSITY);
    this.scene.fog = this.fog;

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.buildEnvTexture = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = this.buildEnvTexture;
    this.scene.environmentIntensity = 0.36;
    pmrem.dispose();

    // T1.1 Tour 模式阴天光照系统（Poly Haven CC0 阴天 HDRI + 极柔弱冷光）
    this.overcastLighting = createOvercastLightingRig(this.renderer, this.isSoftwareGl);
    this.scene.add(this.overcastLighting.group);
    this.ready = this.overcastLighting.ready;

    // T1.2 雾四层（距离雾 + 贴水高度雾 + 流动雾团 + 远景水墨剪影）与 T1.3 半分辨率平面反射水面
    this.fogLayers = createFogLayers();
    this.scene.add(this.fogLayers.group);
    this.cineWater = createCineWater(w, h);
    this.scene.add(this.cineWater.mesh);

    // 3. Telephoto Miniature Camera (FOV = 30, pitch ~38°, golden 3/4 postcard angle)
    this.camera = new THREE.PerspectiveCamera(30, w / h, 0.5, 190);
    this.camera.position.set(13.6, 10.8, 7.6);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(-0.25, 0.85, 0.15);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.06;
    this.controls.minPolarAngle = 0.28;
    this.controls.maxPolarAngle = Math.PI * 0.44;
    this.controls.minDistance = 10.2;
    this.controls.maxDistance = 32;
    this.controls.enablePan = false;
    this.controls.rotateSpeed = 0.75;
    this.controls.zoomSpeed = 0.85;
    if (this.activeShot === 'S1' && this.s1Slice) {
      this.s1Slice.update(this.elapsedTime, this.camera.position);
      this.s1Slice.applyCamera(this.camera, this.elapsedTime);
    } else {
      this.controls.update();
    }

    // 4. Procedural Textures, Materials & Shared Geometries
    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.textures = createProceduralTextures(maxAniso);
    this.materials = createMaterialLibrary(this.textures);
    this.geos = createSharedGeometries();

    // 5. Three-Point Oriental Lighting Rig + Local Night PointLights
    this.keyLight = new THREE.DirectionalLight(_daySun, 2.05);
    this.keyLight.position.set(12, 18, 10);
    this.keyLight.castShadow = !this.isSoftwareGl;
    this.keyLight.shadow.mapSize.set(2048, 2048);
    this.keyLight.shadow.camera.near = 2;
    this.keyLight.shadow.camera.far = 48;
    const d = 9.2;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.02;
    this.keyLight.shadow.radius = 2.6;
    this.scene.add(this.keyLight);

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

    // 6. Jiangnan Ink-Wash Mountain Sky Dome & Translucent Rippled Water
    this.skyDome = createInkSkyDome();
    this.scene.add(this.skyDome.mesh);

    this.waterSystem = createRippledWaterSystem();
    this.scene.add(this.waterSystem.group);

    // 7. Generate Deterministic Townscaper Irregular Relaxed Quad Grid
    this.quadGrid = generateIrregularQuadGrid(202605, 3, 1.04);
    this.rebuildSubtleWaterGrid();

    // Invisible circular water plane for y=0 quad raycasting
    const pickGeo = new THREE.CircleGeometry(this.quadGrid.radius + 2.2, 48);
    pickGeo.rotateX(-Math.PI / 2);
    this.waterPickPlane = new THREE.Mesh(
      pickGeo,
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    this.waterPickPlane.position.y = 0.002;
    this.scene.add(this.waterPickPlane);

    // Dynamic Irregular-Quad 3D Prism Hover Outline (12 edges = 24 vertices)
    this.hoverPositions = new Float32Array(24 * 3);
    const hoverGeo = new THREE.BufferGeometry();
    hoverGeo.setAttribute('position', new THREE.BufferAttribute(this.hoverPositions, 3));
    this.hoverMat = new THREE.LineBasicMaterial({
      color: _hoverBuildColor.clone(),
      transparent: true,
      opacity: 0.68,
    });
    this.hoverFrame = new THREE.LineSegments(hoverGeo, this.hoverMat);
    this.hoverFrame.visible = false;
    this.hoverFrame.frustumCulled = false;
    this.hoverFrame.renderOrder = 6;
    this.scene.add(this.hoverFrame);

    // Planar Reflection Mirror Layer (y = -0.02, scale.y = -1, renders beneath translucent water!)
    this.reflectionGroup.position.y = -0.02;
    this.reflectionGroup.scale.set(1, -1, 1);
    this.scene.add(this.reflectionGroup);

    // Main World & Proxy containers
    this.scene.add(this.worldGroup);
    this.proxyGroup.visible = false;
    this.scene.add(this.proxyGroup);

    // 8. Pooled Expanding Water Ripples
    const rippleGeo = new THREE.RingGeometry(0.18, 0.228, 28);
    rippleGeo.rotateX(-Math.PI / 2);
    for (let i = 0; i < RIPPLE_POOL_SIZE; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: '#F8F6F0',
        transparent: true,
        opacity: 0,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(rippleGeo, mat);
      mesh.visible = false;
      mesh.position.y = 0.024;
      mesh.renderOrder = 4;
      this.scene.add(mesh);
      this.ripples.push({ mesh, mat, active: false, age: 0, duration: 0.9, maxScale: 3.2 });
    }

    // 9. Slanted Rain Streaks (江南烟雨)
    this.rainPositions = new Float32Array(RAIN_COUNT * 2 * 3);
    const rainGeo = new THREE.BufferGeometry();
    for (let i = 0; i < RAIN_COUNT; i++) {
      this.resetRainDrop(i, true);
    }
    rainGeo.setAttribute('position', new THREE.BufferAttribute(this.rainPositions, 3));
    this.rainMat = new THREE.LineBasicMaterial({
      color: '#EEF5F7',
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });
    this.rainLines = new THREE.LineSegments(rainGeo, this.rainMat);
    this.rainLines.frustumCulled = false;
    this.scene.add(this.rainLines);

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

    // 11. Floating Night River Lanterns (河灯) & Soaring White Egrets (白鹭) & Chimney Smoke
    this.initEgrets();
    this.scene.add(this.egretRoot);
    this.scene.add(this.riverLanternRoot);
    this.scene.add(this.smokeRoot);

    // 12. Load Museum-Grade Pre-Built Starter Demo Island on Irregular Quad Grid
    this.loadIsland(createDemoIsland(this.quadGrid, this.palette), false);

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

    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w, h), 0.0, 0.52, 0.8);
    this.composer.addPass(this.bloomPass);

    this.tiltShiftPass = new ShaderPass(TiltShiftVignetteShader);
    this.tiltShiftPass.uniforms.uResolution.value.set(w, h);
    this.composer.addPass(this.tiltShiftPass);

    this.composer.addPass(new OutputPass());
  }

  /**
   * Traces subtle handcrafted organic quad edges on the water surface so players feel
   * the curved Townscaper water-town layout without breaking the painterly aesthetic.
   */
  private rebuildSubtleWaterGrid(): void {
    if (this.waterGridLines) {
      this.scene.remove(this.waterGridLines);
      this.waterGridLines.geometry.dispose();
      (this.waterGridLines.material as THREE.Material).dispose();
      this.waterGridLines = null;
    }

    const verts: number[] = [];
    const seen = new Set<string>();
    const y = 0.015;

    for (const q of this.quadGrid.quads) {
      for (let i = 0; i < 4; i++) {
        const e = q.edges[i];
        const key = e.vA < e.vB ? `${e.vA}_${e.vB}` : `${e.vB}_${e.vA}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const pA = q.verts[i];
        const pB = q.verts[(i + 1) % 4];
        verts.push(pA.x, y, pA.z, pB.x, y, pB.z);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    const mat = new THREE.LineBasicMaterial({
      color: '#F4EFE6',
      transparent: true,
      opacity: 0.16,
      depthWrite: false,
    });
    this.waterGridLines = new THREE.LineSegments(geo, mat);
    this.waterGridLines.renderOrder = 3;
    // Keep water pure & serene like Townscaper — only show crisp hover highlight on the active cell!
    this.waterGridLines.visible = false;
    this.scene.add(this.waterGridLines);
  }

  private resetRainDrop(index: number, randomY: boolean): void {
    const base = index * 6;
    const x = (this.rand() - 0.5) * 18;
    const z = (this.rand() - 0.5) * 18;
    const y = randomY ? this.rand() * 12.5 : 9.8 + this.rand() * 3.5;
    const len = 0.42 + this.rand() * 0.24;
    const slantX = -0.07;

    this.rainPositions[base] = x;
    this.rainPositions[base + 1] = y;
    this.rainPositions[base + 2] = z;
    this.rainPositions[base + 3] = x + slantX;
    this.rainPositions[base + 4] = y - len;
    this.rainPositions[base + 5] = z;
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

  private initEgrets(): void {
    for (let i = 0; i < EGRET_COUNT; i++) {
      const { group, wingL, wingR } = buildEgret(this.geos, this.materials);
      this.egretRoot.add(group);
      this.egrets.push({
        group,
        wingL,
        wingR,
        radiusX: 3.4 + i * 0.82,
        radiusZ: 2.9 + i * 0.74,
        baseY: 3.6 + (i % 3) * 0.72,
        speed: 0.22 + (i % 3) * 0.045,
        phase: i * 1.35,
      });
    }
  }

  /**
   * Populates gentle golden floating river lanterns (河灯) on unoccupied open-water quads for Night Mode.
   */
  private rebuildRiverLanterns(): void {
    while (this.riverLanternRoot.children.length > 0) {
      const child = this.riverLanternRoot.children[0];
      this.riverLanternRoot.remove(child);
    }
    for (const rl of this.riverLanterns) {
      (rl.halo.material as THREE.Material).dispose();
    }
    this.riverLanterns = [];

    const openWater = this.quadGrid.quads.filter(
      (q) => !this.grid.has(coordKey(q.id, 0)) && !this.grid.has(coordKey(q.id, 1)),
    );
    if (openWater.length === 0) return;

    const count = Math.min(RIVER_LANTERN_COUNT, openWater.length);
    const step = Math.max(1, Math.floor(openWater.length / count));

    for (let i = 0; i < count; i++) {
      const q = openWater[(i * step) % openWater.length];
      const group = new THREE.Group();

      // Tiny folded golden lotus paper lantern floating on water
      const base = new THREE.Mesh(this.geos.unitBox, this.materials.riverLantern);
      base.scale.set(0.095, 0.045, 0.095);
      base.position.y = 0.032;
      group.add(base);

      const core = new THREE.Mesh(this.geos.lanternBody, this.materials.riverLantern);
      core.scale.setScalar(0.55);
      core.position.y = 0.068;
      group.add(core);

      const haloMat = new THREE.SpriteMaterial({
        map: this.textures.glowHalo,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const halo = new THREE.Sprite(haloMat);
      halo.scale.set(0.58, 0.58, 1);
      halo.position.y = 0.07;
      group.add(halo);

      group.position.set(q.center.x, 0, q.center.z);
      group.renderOrder = 4;
      this.riverLanternRoot.add(group);
      this.riverLanterns.push({
        group,
        halo,
        baseX: q.center.x,
        baseZ: q.center.z,
        phase: i * 1.65 + q.id * 0.3,
        driftRadius: 0.14 + (i % 3) * 0.05,
      });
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

  /**
   * Builds an exact 6-face non-indexed convex prism BufferGeometry for raycasting an irregular quad voxel.
   * Face index mapping (exact regardless of quad skew):
   *  - 0, 1: Top (+Y) -> stack above (y + 1)
   *  - 2, 3: Bottom (-Y) -> place below (y - 1)
   *  - 4, 5: Edge 0 -> neighbor quad.edges[0].neighborId
   *  - 6, 7: Edge 1 -> neighbor quad.edges[1].neighborId
   *  - 8, 9: Edge 2 -> neighbor quad.edges[2].neighborId
   *  - 10, 11: Edge 3 -> neighbor quad.edges[3].neighborId
   */
  private createQuadPrismProxyGeo(quad: QuadCell, yLayer: number): THREE.BufferGeometry {
    const y0 = yLayer * LAYER_HEIGHT;
    const y1 = y0 + LAYER_HEIGHT;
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

  private spawnRipple(wx: number, wz: number, maxScale = 3.2, duration = 0.85): void {
    const r = this.ripples[this.rippleCursor];
    this.rippleCursor = (this.rippleCursor + 1) % RIPPLE_POOL_SIZE;
    r.active = true;
    r.age = 0;
    r.duration = duration;
    r.maxScale = maxScale;
    r.mesh.position.set(wx, 0.024, wz);
    r.mesh.scale.setScalar(0.35);
    r.mat.opacity = 0.62;
    r.mesh.visible = true;
  }

  /**
   * Rebuilds the 3D Jiangnan town, live planar reflection mirror, living props, and irregular raycast proxies.
   */
  private syncWorldFromGrid(animatedKeys: Set<string>, announceNewWonders: boolean): void {
    const topo = evaluateTopology(this.quadGrid, this.grid);

    // Clear previous built groups & dispose dynamic per-rebuild BufferGeometries cleanly
    while (this.worldGroup.children.length > 0) {
      this.worldGroup.remove(this.worldGroup.children[0]);
    }
    while (this.reflectionGroup.children.length > 0) {
      this.reflectionGroup.remove(this.reflectionGroup.children[0]);
    }
    while (this.proxyGroup.children.length > 0) {
      this.proxyGroup.remove(this.proxyGroup.children[0]);
    }
    for (const g of this.worldDisposables) g.dispose();
    for (const g of this.proxyDisposables) g.dispose();
    this.worldDisposables = [];
    this.proxyDisposables = [];

    this.popAnimations = [];
    this.animatedLanterns = [];
    this.animatedBoats = [];
    this.animatedKoi = [];
    this.animatedWillows = [];

    const lightAnchors: THREE.Vector3[] = [];

    // 1. Build all evaluated solid irregular-quad cells
    for (const cell of topo.cells) {
      const wx = cell.quad.center.x;
      const wy = cell.voxel.y * LAYER_HEIGHT;
      const wz = cell.quad.center.z;

      const built = buildCellObject(cell, this.geos, this.materials);
      built.root.position.set(wx, wy, wz);
      this.worldGroup.add(built.root);
      this.worldDisposables.push(...built.disposableGeos);

      if (built.lanternPivots.length > 0) {
        this.animatedLanterns.push(...built.lanternPivots);
      }
      if (built.boats.length > 0) {
        this.animatedBoats.push(...built.boats);
      }

      // Trigger staggered pop-up book spring animation (50ms roof stagger)
      if (animatedKeys.has(cell.key)) {
        built.bodyGroup.scale.setScalar(0.001);
        built.roofGroup.scale.setScalar(0.001);
        this.popAnimations.push({
          bodyGroup: built.bodyGroup,
          roofGroup: built.roofGroup,
          elapsed: 0,
        });
      }

      // Build exact irregular-quad prism proxy for raycasting
      const proxyGeo = this.createQuadPrismProxyGeo(cell.quad, cell.voxel.y);
      this.proxyDisposables.push(proxyGeo);
      const proxy = new THREE.Mesh(proxyGeo, this.proxyMat);
      proxy.userData.coord = { quadId: cell.voxel.quadId, y: cell.voxel.y } as VoxelCoord;
      this.proxyGroup.add(proxy);

      // Prioritize wonders & waterfront homes for warm golden night point lights
      if (cell.role === 'pagoda' || cell.role === 'bridge' || cell.role === 'pavilion') {
        lightAnchors.unshift(new THREE.Vector3(wx, wy + 1.18, wz));
      } else if (cell.hasRoof && lightAnchors.length < NIGHT_LIGHT_COUNT * 2) {
        lightAnchors.push(new THREE.Vector3(wx, wy + 0.88, wz));
      }
    }

    // 2. Build enclosed lotus & koi courtyards (《曲径通幽》)
    for (const spot of topo.courtyards) {
      const court = buildCourtyardWonder(spot, this.geos, this.materials);
      court.root.position.set(spot.quad.center.x, 0, spot.quad.center.z);
      this.worldGroup.add(court.root);
      this.animatedKoi.push(...court.koiList);
    }

    // 3. Living Micro-Storytelling Props: Cross-Canal Lantern Strings & Waterfront Weeping Willows
    for (const ls of topo.lanternStrings) {
      const built = buildLanternString(ls, this.geos, this.materials, this.worldDisposables);
      this.worldGroup.add(built.group);
      this.animatedLanterns.push(...built.lanterns);
    }

    for (const wProp of topo.willows) {
      const built = buildWeepingWillow(wProp, this.geos, this.materials);
      this.worldGroup.add(built.group);
      this.animatedWillows.push(built.anim);
    }

    // 4. Mirror the architectural world into the real-time planar reflection layer beneath the water!
    // (Skip foam/ripple decals & ink contour wireframes so underwater reflection reads as soft watercolor wash)
    const mirrorClone = this.worldGroup.clone(true);
    const toRemove: THREE.Object3D[] = [];
    mirrorClone.traverse((obj) => {
      if (obj instanceof THREE.LineSegments || obj instanceof THREE.Line) {
        toRemove.push(obj);
        return;
      }
      if (obj instanceof THREE.Mesh) {
        if (
          obj.material === this.materials.shoreFoam ||
          obj.material === this.materials.shoreRippleOuter ||
          obj.material === this.materials.stiltRipple ||
          obj.material === this.materials.contactAo
        ) {
          toRemove.push(obj);
          return;
        }
        obj.castShadow = false;
        obj.receiveShadow = false;
        obj.renderOrder = 1;
      }
    });
    for (const rem of toRemove) {
      rem.parent?.remove(rem);
    }
    this.reflectionGroup.add(mirrorClone);

    // 5. Rebuild dynamic chimney smoke & floating night river lanterns
    this.rebuildSmokePuffs(topo.chimneys);
    this.rebuildRiverLanterns();

    // T1.3 更新岸线深色湿痕距离场（取所有底层水线建筑中心）
    const shoreFootprints: Array<{ x: number; z: number }> = [];
    for (const cell of topo.cells) {
      if (cell.voxel.y === 0) {
        shoreFootprints.push({ x: cell.quad.center.x, z: cell.quad.center.z });
      }
    }
    this.cineWater.updateShoreMask(shoreFootprints);

    if (this.viewMode === 'tour') {
      this.setLanternMeshesVisible(false);
      this.riverLanternRoot.visible = false;
      this.skyLanternRoot.visible = false;
    }

    // 6. Position warm golden night PointLights over active island clusters
    for (let i = 0; i < this.nightLights.length; i++) {
      const pl = this.nightLights[i];
      if (i < lightAnchors.length) {
        pl.position.copy(lightAnchors[i]);
        pl.userData.active = true;
      } else {
        pl.userData.active = false;
      }
    }

    // 7. Track & announce newly discovered wonders
    const newlyUnlocked: WonderId[] = [];
    for (const w of topo.activeWonders) {
      if (!this.unlockedWonders.has(w)) {
        this.unlockedWonders.add(w);
        newlyUnlocked.push(w);
      }
    }

    const unlockedList = Array.from(this.unlockedWonders);
    this.callbacks.onStatsChange({
      blockCount: this.grid.size,
      unlockedWonders: unlockedList,
    });

    if (announceNewWonders && newlyUnlocked.length > 0) {
      this.audio.playWonderUnlock();
      this.callbacks.onWonderUnlock(newlyUnlocked[0], unlockedList);
    }
  }

  public loadIsland(newGrid: VoxelGrid, animateAll = true): void {
    this.grid = newGrid;
    const animKeys = new Set<string>();
    if (animateAll) {
      for (const k of this.grid.keys()) animKeys.add(k);
    }
    this.syncWorldFromGrid(animKeys, animateAll);
    if (animateAll) {
      this.spawnRipple(0, 0, 5.4, 1.15);
    }
  }

  public generateRandomIsland(): void {
    this.seedCounter += 1;
    const seed = Date.now() + this.seedCounter * 9973;
    this.audio.playUiTap();
    // Regenerate a fresh organic Townscaper irregular quad water basin every time!
    this.quadGrid = generateIrregularQuadGrid(seed, 3, 1.04);
    this.rebuildSubtleWaterGrid();
    this.loadIsland(createRandomIsland(this.quadGrid, this.palette, seed + 17), true);
  }

  public clearIsland(): void {
    this.audio.playDemolish();
    this.grid = new Map();
    this.syncWorldFromGrid(new Set(), false);
    this.spawnRipple(0, 0, 4.8, 1.0);
  }

  public setPalette(palette: PaletteId): void {
    this.palette = palette;
    this.audio.playUiTap();
  }

  public setToolMode(mode: ToolMode): void {
    this.toolMode = mode;
    this.hoverMat.color.copy(mode === 'build' ? _hoverBuildColor : _hoverDemolishColor);
    this.audio.playUiTap();
  }

  public setAtmosphere(mode: AtmosphereMode): void {
    this.atmosphere = mode;
    this.audio.playUiTap();
  }

  public setMuted(muted: boolean): void {
    this.audio.setMuted(muted);
  }

  public setPhotoMode(enabled: boolean): void {
    this.photoMode = enabled;
    if (enabled) {
      this.hoverFrame.visible = false;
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
        // Top face (+Y)
        nextY = hitCoord.y + 1;
      } else if (fIdx <= 3) {
        // Bottom face (-Y)
        nextY = hitCoord.y - 1;
      } else {
        // Side face edge 0..3
        const edgeIdx = Math.min(3, Math.floor((fIdx - 4) / 2));
        nextQuadId = quad.edges[edgeIdx].neighborId;
      }

      if (nextQuadId !== null && inBounds(this.quadGrid, nextQuadId, nextY)) {
        return { coord: { quadId: nextQuadId, y: nextY }, isDemolish: false };
      }
      return null;
    }

    // 2. Build mode on water surface -> find irregular quad containing hit point
    if (action === 'build') {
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

    if (picked.isDemolish) {
      if (removeVoxel(this.grid, quadId, y)) {
        this.audio.playDemolish();
        this.spawnRipple(quad.center.x, quad.center.z, 2.7, 0.72);
        this.syncWorldFromGrid(new Set(), true);
      }
      return;
    }

    if (setVoxel(this.quadGrid, this.grid, quadId, y, this.palette, this.elapsedTime)) {
      this.audio.playPlace(y);
      this.spawnRipple(quad.center.x, quad.center.z, 3.4, 0.88);
      const animKeys = new Set<string>([coordKey(quadId, y)]);
      this.syncWorldFromGrid(animKeys, true);
    }
  }

  /**
   * Updates the 12-edge 3D wireframe outline to hug the exact hovered irregular quad prism.
   */
  private updateHoverGeometry(quad: QuadCell, yLayer: number): void {
    const y0 = yLayer * LAYER_HEIGHT + 0.015;
    const y1 = (yLayer + 1) * LAYER_HEIGHT;
    const v = quad.verts;
    let ptr = 0;

    const seg = (x1: number, ay: number, z1: number, x2: number, by: number, z2: number) => {
      this.hoverPositions[ptr++] = x1;
      this.hoverPositions[ptr++] = ay;
      this.hoverPositions[ptr++] = z1;
      this.hoverPositions[ptr++] = x2;
      this.hoverPositions[ptr++] = by;
      this.hoverPositions[ptr++] = z2;
    };

    for (let i = 0; i < 4; i++) {
      const a = v[i];
      const b = v[(i + 1) % 4];
      seg(a.x, y0, a.z, b.x, y0, b.z); // Bottom ring
      seg(a.x, y1, a.z, b.x, y1, b.z); // Top ring
      seg(a.x, y0, a.z, a.x, y1, a.z); // Vertical corner post
    }

    (this.hoverFrame.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
  }

  private updateHover(clientX: number, clientY: number): void {
    if (this.photoMode) {
      this.hoverFrame.visible = false;
      return;
    }
    const now = performance.now();
    if (now - this.lastHoverRaycast < 30) return;
    this.lastHoverRaycast = now;

    const picked = this.pickCell(clientX, clientY, this.toolMode);
    if (!picked) {
      this.hoverFrame.visible = false;
      return;
    }

    const quad = this.quadGrid.quads[picked.coord.quadId];
    if (!quad) {
      this.hoverFrame.visible = false;
      return;
    }

    this.updateHoverGeometry(quad, picked.coord.y);
    this.hoverMat.color.copy(picked.isDemolish ? _hoverDemolishColor : _hoverBuildColor);
    this.hoverFrame.visible = true;
  }

  private bindEvents(): void {
    const dom = this.renderer.domElement;

    const onPointerDown = (e: PointerEvent) => {
      if (this.photoMode) return;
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
      if (dist < 8.5) {
        if (this.pointerDownPos.button === 2) {
          this.performAction(e.clientX, e.clientY, 'demolish');
        } else if (this.pointerDownPos.button === 0) {
          this.performAction(e.clientX, e.clientY, this.toolMode);
        }
        this.updateHover(e.clientX, e.clientY);
      }
    };

    const onContextMenu = (e: MouseEvent) => e.preventDefault();
    const onPointerLeave = () => {
      this.isPointerDown = false;
      this.hoverFrame.visible = false;
    };
    const onContextLost = (e: Event) => e.preventDefault();

    dom.addEventListener('pointerdown', onPointerDown);
    dom.addEventListener('pointermove', onPointerMove);
    dom.addEventListener('pointerup', onPointerUp);
    dom.addEventListener('pointerleave', onPointerLeave);
    dom.addEventListener('contextmenu', onContextMenu);
    dom.addEventListener('webglcontextlost', onContextLost);

    this.unbindEvents = () => {
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointermove', onPointerMove);
      dom.removeEventListener('pointerup', onPointerUp);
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
    if (this.cinePost) {
      this.cinePost.setSize(w, h);
    }
    this.cineWater.setSize(w, h);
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

  private updateAtmosphereBlend(blendDt: number): void {
    // T1.1/T1.2/T1.3 tour 模式锁定为白昼青灰烟雨，严禁旧版昼夜光照与暖色灯火覆盖
    if (this.viewMode === 'tour') {
      this.materials.updateAtmosphere(0, this.elapsedTime);
      this.materials.lantern.emissiveIntensity = 0;
      this.materials.windowPaper.emissiveIntensity = 0;
      for (let i = 0; i < this.nightLights.length; i++) {
        this.nightLights[i].intensity = 0;
      }
      this.rainLines.visible = this.imageryFlags.rain;
      this.rainMat.opacity = 0.24;
      this.smokeRoot.visible = this.imageryFlags.smoke;
      this.skyLanternRoot.visible = false;
      this.riverLanternRoot.visible = false;
      return;
    }

    const target = this.atmosphere === 'lantern' ? 1 : 0;
    const diff = target - this.nightFactor;
    if (Math.abs(diff) > 0.002) {
      const step = Math.min(Math.abs(diff), blendDt * 2.1);
      this.nightFactor += Math.sign(diff) * step;
    } else {
      this.nightFactor = target;
    }

    const t = this.nightFactor;

    // Background, Environment Intensity & FogExp2 transition
    _tmpColor.copy(_dayBg).lerp(_nightBg, t);
    (this.scene.background as THREE.Color).copy(_tmpColor);
    this.scene.environmentIntensity = THREE.MathUtils.lerp(0.36, 0.1, t);
    this.fog.color.copy(_tmpColor);
    this.fog.density = THREE.MathUtils.lerp(DAY_FOG_DENSITY, NIGHT_FOG_DENSITY, t);

    // Crisp sunlit gouache key sun -> cool moonlight
    this.keyLight.color.copy(_daySun).lerp(_nightMoon, t);
    this.keyLight.intensity = THREE.MathUtils.lerp(2.38, 0.68, t);

    // Hemisphere & Rim fill transition (restrained ambient so cool shadows pop richly)
    this.hemiLight.color.copy(_dayHemiSky).lerp(_nightHemiSky, t);
    this.hemiLight.groundColor.copy(_dayHemiGnd).lerp(_nightHemiGnd, t);
    this.hemiLight.intensity = THREE.MathUtils.lerp(0.56, 0.34, t);
    this.rimLight.intensity = THREE.MathUtils.lerp(0.28, 0.14, t);

    // Ink-wash sky dome, rippled water & stylized architectural materials
    this.skyDome.update(t, this.elapsedTime);
    this.waterSystem.update(t, this.elapsedTime);
    this.materials.updateAtmosphere(t, this.elapsedTime);

    // Post-processing bloom (night only) & tilt-shift tint
    if (this.bloomPass) {
      this.bloomPass.strength = t * 0.36;
    }
    if (this.tiltShiftPass) {
      this.tiltShiftPass.uniforms.uNight.value = t;
    }

    // Local golden night PointLights illuminating water & reflections
    for (let i = 0; i < this.nightLights.length; i++) {
      const pl = this.nightLights[i];
      if (pl.userData.active) {
        const flicker = 0.94 + Math.sin(this.elapsedTime * 3.1 + i * 1.9) * 0.06;
        pl.intensity = t * 3.9 * flicker;
      } else {
        pl.intensity = 0;
      }
    }

    // Rain visibility vs Sky Lanterns & River Lanterns visibility
    const rainAlpha = Math.max(0, 1 - t * 1.6);
    this.rainLines.visible = rainAlpha > 0.02;
    this.rainMat.opacity = 0.36 * rainAlpha;
    this.smokeRoot.visible = rainAlpha > 0.08;

    const lanternAlpha = Math.max(0, (t - 0.12) / 0.88);
    this.skyLanternRoot.visible = lanternAlpha > 0.02;
    this.skyLanternMat.opacity = lanternAlpha * 0.98;
    this.skyLanternTrailMat.opacity = lanternAlpha * 0.38;
    for (let i = 0; i < this.skyLanterns.length; i++) {
      (this.skyLanterns[i].halo.material as THREE.SpriteMaterial).opacity = lanternAlpha * 0.78;
    }

    this.riverLanternRoot.visible = lanternAlpha > 0.02;
    for (let i = 0; i < this.riverLanterns.length; i++) {
      (this.riverLanterns[i].halo.material as THREE.SpriteMaterial).opacity = lanternAlpha * 0.68;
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

    // 1. Smooth Day Rain <-> Night Lantern atmosphere transition
    this.updateAtmosphereBlend(blendDt);

    // 2. Staggered Pop-Up Book Spring Overshoot animations (0.28s body, +50ms roof)
    for (let i = this.popAnimations.length - 1; i >= 0; i--) {
      const anim = this.popAnimations[i];
      anim.elapsed += dt;
      const bodyScale = evalSpringScale(anim.elapsed, 0.28);
      const roofScale = evalSpringScale(anim.elapsed - 0.05, 0.28);
      anim.bodyGroup.scale.setScalar(bodyScale);
      anim.roofGroup.scale.setScalar(roofScale);
      if (anim.elapsed >= 0.35) {
        anim.bodyGroup.scale.setScalar(1);
        anim.roofGroup.scale.setScalar(1);
        this.popAnimations.splice(i, 1);
      }
    }

    // 3. Animate Swaying Lanterns (Pagoda corners, Pavilion center, Cross-Canal Strings)
    for (let i = 0; i < this.animatedLanterns.length; i++) {
      const l = this.animatedLanterns[i];
      l.pivot.rotation.z = Math.sin(this.elapsedTime * 1.9 + l.phase) * 0.095;
      l.pivot.rotation.x = Math.cos(this.elapsedTime * 1.45 + l.phase) * 0.06;
    }

    // 4. Animate Swaying Waterfront Weeping Willows
    for (let i = 0; i < this.animatedWillows.length; i++) {
      const w = this.animatedWillows[i];
      w.frondsGroup.rotation.z = Math.sin(this.elapsedTime * 1.25 + w.phase) * 0.065;
      w.frondsGroup.rotation.x = Math.cos(this.elapsedTime * 0.95 + w.phase) * 0.04;
    }

    // 5. Animate Moored Black-Awning Boats
    for (let i = 0; i < this.animatedBoats.length; i++) {
      const b = this.animatedBoats[i];
      b.group.position.y = b.baseY + Math.sin(this.elapsedTime * 1.7 + b.phase) * 0.016;
      b.group.rotation.z = Math.sin(this.elapsedTime * 1.35 + b.phase) * 0.045;
      b.group.rotation.x = Math.cos(this.elapsedTime * 1.15 + b.phase) * 0.03;
    }

    // 6. Animate Swimming Red-White Koi inside Lotus Courtyards
    for (let i = 0; i < this.animatedKoi.length; i++) {
      const koi = this.animatedKoi[i];
      const angle = this.elapsedTime * koi.speed * koi.dir + koi.phase;
      koi.group.position.x = Math.cos(angle) * koi.radius;
      koi.group.position.z = Math.sin(angle) * koi.radius;
      koi.group.rotation.y = Math.atan2(-Math.sin(angle) * koi.dir, Math.cos(angle) * koi.dir);
      koi.tail.rotation.y = Math.sin(this.elapsedTime * 7.5 + koi.phase) * 0.34;
    }

    // 7. Animate Soaring Articulated White Egrets (白鹭)
    for (let i = 0; i < this.egrets.length; i++) {
      const e = this.egrets[i];
      const a = this.elapsedTime * e.speed + e.phase;
      const x = Math.cos(a) * e.radiusX;
      const z = Math.sin(a) * e.radiusZ;
      const y = e.baseY + Math.sin(a * 2.0) * 0.28;
      e.group.position.set(x, y, z);
      // Tangent heading along ellipse
      const vx = -Math.sin(a) * e.radiusX;
      const vz = Math.cos(a) * e.radiusZ;
      e.group.rotation.y = Math.atan2(vx, vz);
      const flap = Math.sin(this.elapsedTime * 5.2 + e.phase * 2.1) * 0.42;
      e.wingL.rotation.z = flap;
      e.wingR.rotation.z = -flap;
    }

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
    if (this.rainLines.visible) {
      const fallSpeed = 12.5 * dt;
      const driftX = -1.75 * dt;
      for (let i = 0; i < RAIN_COUNT; i++) {
        const base = i * 6;
        this.rainPositions[base] += driftX;
        this.rainPositions[base + 1] -= fallSpeed;
        this.rainPositions[base + 3] += driftX;
        this.rainPositions[base + 4] -= fallSpeed;
        if (this.rainPositions[base + 1] < 0) {
          this.resetRainDrop(i, false);
        }
      }
      (this.rainLines.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;

      if (this.viewMode !== 'tour') {
        this.raindropTimer -= dt;
        if (this.raindropTimer <= 0) {
          this.raindropTimer = 0.22 + this.rand() * 0.28;
          const rx = (this.rand() - 0.5) * 12;
          const rz = (this.rand() - 0.5) * 12;
          this.spawnRipple(rx, rz, 1.45, 0.72);
        }
      }
    }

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

    if (this.riverLanternRoot.visible) {
      for (let i = 0; i < this.riverLanterns.length; i++) {
        const rl = this.riverLanterns[i];
        const a = this.elapsedTime * 0.35 + rl.phase;
        rl.group.position.set(
          rl.baseX + Math.cos(a) * rl.driftRadius,
          Math.sin(this.elapsedTime * 1.6 + rl.phase) * 0.01,
          rl.baseZ + Math.sin(a) * rl.driftRadius,
        );
        rl.group.rotation.y = a * 0.4;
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

    if (this.activeShot === 'S1' && this.s1Slice) {
      this.s1Slice.update(this.elapsedTime, this.camera.position);
      this.s1Slice.applyCamera(this.camera, this.elapsedTime);
    } else {
      this.controls.update();
    }

    const t0 = performance.now();
    if (this.viewMode === 'tour' && this.cinePost) {
      this.fogLayers.update(this.elapsedTime, this.camera);
      this.cineWater.update(this.elapsedTime);
      // 半分辨率平面反射（渲染前隐藏雾团面片，避免低空雾片切穿倒影）
      this.cineWater.renderReflection(this.renderer, this.scene, this.camera, [
        this.fogLayers.fogCards.group,
      ]);
      this.cinePost.render();
    } else if (this.composer) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
    this.lastFrameMs = performance.now() - t0;
  }

  public loadIslandByKind(kind: 'demo' | 'random' | 'gallery', seed = 20261206): void {
    if (kind === 'random') {
      this.loadIsland(createRandomIsland(this.quadGrid, this.palette, seed), false);
      return;
    }
    this.loadIsland(createDemoIsland(this.quadGrid, this.palette), false);
  }

  private setLanternMeshesVisible(visible: boolean): void {
    for (const l of this.animatedLanterns) {
      l.pivot.visible = visible;
    }
    const toggleGroup = (root: THREE.Group) => {
      root.traverse((obj) => {
        if (
          obj instanceof THREE.Mesh &&
          (obj.material === this.materials.lantern || obj.material === this.materials.riverLantern)
        ) {
          obj.visible = visible;
        }
      });
    };
    toggleGroup(this.worldGroup);
    toggleGroup(this.reflectionGroup);
  }

  public setViewMode(mode: 'build' | 'tour'): void {
    if (this.viewMode === mode && (mode === 'build' || this.cinePost !== null)) {
      return;
    }
    this.viewMode = mode;

    if (mode === 'tour') {
      // 延迟构建 T1.1 电影级后处理管线（4x MSAA + GTAO + Bloom + AgX + 分区调色 + SMAA）
      if (!this.cinePost) {
        const w = Math.max(this.container.clientWidth, 1);
        const h = Math.max(this.container.clientHeight, 1);
        this.cinePost = createCinePostPipeline(
          this.renderer,
          this.scene,
          this.camera,
          w,
          h,
          { isSoftwareGl: this.isSoftwareGl },
        );
        this.cinePost.setGtaoIgnoreObjects([
          this.fogLayers.group,
          this.rainLines,
          this.smokeRoot,
        ]);
      }

      // 切换 AgX 色调映射与阴天中低调曝光（锚定 r01~r09 lum_p50 ~ 0.30）
      this.renderer.toneMapping = THREE.AgXToneMapping;
      this.renderer.toneMappingExposure = 0.78;

      // 关闭旧版搭建光照、暖阳天空球、镜像模型水面与灯笼/暖光
      this.keyLight.visible = false;
      this.hemiLight.visible = false;
      this.rimLight.visible = false;
      this.skyDome.mesh.visible = false;
      this.waterSystem.group.visible = false;
      this.reflectionGroup.visible = false;
      for (const r of this.ripples) {
        r.active = false;
        r.mesh.visible = false;
      }
      this.hoverFrame.visible = false;
      this.skyLanternRoot.visible = false;
      this.riverLanternRoot.visible = false;
      for (const pl of this.nightLights) pl.intensity = 0;
      this.setLanternMeshesVisible(false);
      this.materials.lantern.emissiveIntensity = 0;
      this.materials.windowPaper.emissiveIntensity = 0;

      // 启用 T1.1 CC0 阴天光照 + T1.2 雾四层 + T1.3 半分辨率平面反射水面
      this.overcastLighting.enable(this.scene);
      this.fogLayers.enable(this.scene);
      this.cineWater.setVisible(true);
      this.cineWater.setRipplesEnabled(this.imageryFlags.ripples);
    } else {
      // 恢复 build 素模搭建光照、ACESFilmic 与旧版水面/后处理
      this.activeShot = null;
      if (this.s1Slice) this.s1Slice.group.visible = false;
      this.worldGroup.visible = true;
      this.egretRoot.visible = true;
      this.overcastLighting.disable();
      this.fogLayers.disable();
      this.cineWater.setVisible(false);
      this.waterSystem.group.visible = true;
      this.reflectionGroup.visible = true;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.12;
      this.scene.environment = this.buildEnvTexture;
      this.keyLight.visible = true;
      this.hemiLight.visible = true;
      this.rimLight.visible = true;
      this.skyDome.mesh.visible = true;
      this.setLanternMeshesVisible(true);
      this.updateAtmosphereBlend(0);
    }

    if (typeof window !== 'undefined') {
      window.__JIANGNAN_RENDER_HASH__ = this.computeRenderParamsHash();
    }
  }

  /**
   * 跳转到指定镜头原型（M1 竖切片先实现 S1，M4 扩展至 S1~S6）
   */
  public gotoShot(id: 'S1' | 'S2' | 'S3' | 'S4' | 'S5' | 'S6', tSec: number): boolean {
    if (id !== 'S1') return false;
    this.setViewMode('tour');
    if (!this.s1Slice) {
      this.s1Slice = createS1SliceScene(20261206);
      this.scene.add(this.s1Slice.group);
      if (typeof window !== 'undefined' && window.__JIANGNAN_CAPTURE__) {
        window.__JIANGNAN_CAPTURE__.ready = Promise.all([
          this.ready,
          this.s1Slice.ready,
        ]).then(() => undefined);
      }
    }
    this.activeShot = 'S1';
    this.s1Slice.group.visible = true;
    this.worldGroup.visible = false;
    this.egretRoot.visible = false;
    this.rainLines.visible = false;
    this.smokeRoot.visible = false;
    this.waterGridLines.visible = false;
    if (this.cinePost) {
      this.cinePost.setGtaoIgnoreObjects([
        this.fogLayers.group,
        this.rainLines,
        this.smokeRoot,
        ...this.s1Slice.gtaoIgnoreObjects,
      ]);
      // S1 镜头浅景深：焦点锁在中景木船（~4.8m），前景雨链与最近梅枝柔和虚化
      this.cinePost.setDepthOfField({
        enabled: true,
        focus: 4.85,
        aperture: 0.00055,
        maxblur: 0.009,
      });
    }
    this.elapsedTime = Math.max(0, tSec);
    this.s1Slice.applyCamera(this.camera, this.elapsedTime);
    this.s1Slice.imagery.setFlags({
      rain: this.imageryFlags.rain,
      petals: this.imageryFlags.petals,
      smoke: this.imageryFlags.smoke,
    });
    this.s1Slice.update(this.elapsedTime, this.camera.position);
    this.stepFrame(0, 0);
    return true;
  }

  /**
   * 意象逐项开关（供 G3 意象存在与动态断言调用，正常模式下全部开启）
   */
  public setImagery(
    flags: Partial<Record<'rain' | 'ripples' | 'petals' | 'fogCards' | 'smoke', boolean>>,
  ): void {
    if (flags.rain !== undefined) {
      this.imageryFlags.rain = flags.rain;
      if (this.activeShot === 'S1' && this.s1Slice) {
        this.s1Slice.imagery.setFlags({ rain: flags.rain });
      } else if (this.viewMode === 'tour') {
        this.rainLines.visible = flags.rain;
      }
    }
    if (flags.ripples !== undefined) {
      this.imageryFlags.ripples = flags.ripples;
      this.cineWater.setRipplesEnabled(flags.ripples);
    }
    if (flags.petals !== undefined) {
      this.imageryFlags.petals = flags.petals;
      if (this.s1Slice) this.s1Slice.imagery.setFlags({ petals: flags.petals });
    }
    if (flags.fogCards !== undefined) {
      this.imageryFlags.fogCards = flags.fogCards;
      this.fogLayers.fogCards.setVisible(flags.fogCards);
      if (this.s1Slice) this.s1Slice.setFogCardsVisible(flags.fogCards);
    }
    if (flags.smoke !== undefined) {
      this.imageryFlags.smoke = flags.smoke;
      if (this.activeShot === 'S1' && this.s1Slice) {
        this.s1Slice.imagery.setFlags({ smoke: flags.smoke });
      } else if (this.viewMode === 'tour') {
        this.smokeRoot.visible = flags.smoke;
      }
    }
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
      this.atmosphere,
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
      mode: this.viewMode,
      shot: this.activeShot,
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
    this.s1Slice?.dispose();
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.resizeObserver.disconnect();
    this.unbindEvents();
    this.controls.dispose();
    this.composer?.dispose();
    this.cinePost?.dispose();
    this.overcastLighting.dispose();
    this.fogLayers.dispose();
    this.cineWater.dispose();
    this.buildEnvTexture.dispose();
    for (const g of this.worldDisposables) g.dispose();
    for (const g of this.proxyDisposables) g.dispose();
    this.proxyMat.dispose();
    this.smokeSphereGeo.dispose();
    for (const p of this.smokePuffs) p.mat.dispose();
    for (const rl of this.riverLanterns) (rl.halo.material as THREE.Material).dispose();
    if (this.waterGridLines) {
      this.waterGridLines.geometry.dispose();
      (this.waterGridLines.material as THREE.Material).dispose();
    }
    this.skyDome.dispose();
    this.waterSystem.dispose();
    this.geos.dispose();
    this.materials.dispose();
    this.textures.dispose();
    this.rainMat.dispose();
    this.skyLanternMat.dispose();
    this.skyLanternTrailMat.dispose();
    this.hoverMat.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
