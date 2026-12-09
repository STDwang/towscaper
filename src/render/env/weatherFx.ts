import * as THREE from 'three';
import type { RandomSource } from '../random';

export interface EaveDripAnchor {
  x: number;
  y: number;
  z: number;
  /** 滴落终点高度（石台基面或水面 0） */
  targetY: number;
}

export interface FloraAnchor {
  x: number;
  y: number;
  z: number;
}

export interface RainFrameParams {
  intensity: number;
  windDir: THREE.Vector2;
  wind: number;
  focus: THREE.Vector3;
  spread: number;
  color: THREE.Color;
  /** S4：檐下滴水强度 0..1 */
  eaveDripIntensity?: number;
  /** S4：落梅密度 0..1 */
  plumPetalDensity?: number;
  /** S4：柳絮密度 0..1 */
  willowCatkinDensity?: number;
  /** S4：是否开启落梅/柳絮意象（默认 true） */
  petalsEnabled?: boolean;
  /** S4：暮夜压暗系数 0..1 */
  nightFactor?: number;
}

export interface RainSystem {
  /** 单批雨丝 + 檐下滴水线（1 Draw Call） */
  lines: THREE.LineSegments;
  /** 单批雨溅水珠 + 落梅花瓣 + 柳絮飘飞 + 檐滴水珠（1 Draw Call） */
  splashes: THREE.Points;
  /** 绑定骨架檐角/雨链挂点供檐下滴水实时生成 */
  setEaveDripAnchors(anchors: readonly EaveDripAnchor[]): void;
  /** 绑定盆梅/庭院树挂点供落梅飘落 */
  setFloraAnchors(anchors: readonly FloraAnchor[]): void;
  /** 推进一帧，返回本帧落入海面的雨滴与水檐滴数（供涟漪与声音使用） */
  update(dt: number, params: RainFrameParams): number;
  /** 可独立控制雨丝与颗粒（晴日隐藏雨丝但保留落梅/柳絮） */
  setVisible(linesVisible: boolean, particlesVisible?: boolean): void;
  setPixelRatio(ratio: number): void;
  dispose(): void;
}

const RAIN_MAX = 560;
const EAVE_DRIP_MAX = 96;
const TOTAL_LINE_SEGMENTS = RAIN_MAX + EAVE_DRIP_MAX;

const SPLASH_POOL = 540;
const PETAL_POOL = 72;
const CATKIN_POOL = 64;
const DRIP_BEAD_POOL = 48;
const TOTAL_PARTICLES = SPLASH_POOL + PETAL_POOL + CATKIN_POOL + DRIP_BEAD_POOL;

const PETAL_OFFSET = SPLASH_POOL;
const CATKIN_OFFSET = PETAL_OFFSET + PETAL_POOL;
const DRIP_BEAD_OFFSET = CATKIN_OFFSET + CATKIN_POOL;

const SPLASH_LIFE = 0.4;
const FALL_SPEED = 12.5;
const DRIP_GRAVITY = 8.4;

interface EaveDripDrop {
  anchorIdx: number;
  x: number;
  y: number;
  z: number;
  startY: number;
  targetY: number;
  vy: number;
  hangTimer: number;
  hangDuration: number;
  falling: boolean;
}

interface AmbientFloret {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  phase: number;
  size: number;
  swayAmp: number;
  active: boolean;
}

/**
 * S4 江南烟雨与风物意象系统（严格保持 2 Draw Calls，0 额外批次数）：
 * - `lines`（1 DC）：斜风细雨 + 骨架檐角/雨链实时垂落的檐下滴水线；
 * - `splashes`（1 DC）：雨溅水珠（kind 0）+ 盆梅/庭院落梅花瓣（kind 1）+ 轻盈柳絮（kind 2）+ 檐尖凝珠（kind 3）。
 */
export function createRainSystem(rand: RandomSource): RainSystem {
  // 1) 雨丝 + 檐下滴水统一 LineSegments（1 Draw Call）
  const pos = new Float32Array(RAIN_MAX * 3);
  const speed = new Float32Array(RAIN_MAX);
  const len = new Float32Array(RAIN_MAX);
  const linePositions = new Float32Array(TOTAL_LINE_SEGMENTS * 2 * 3);
  const lineColors = new Float32Array(TOTAL_LINE_SEGMENTS * 2 * 4);

  for (let i = 0; i < RAIN_MAX; i++) {
    pos[i * 3] = (rand() - 0.5) * 36;
    pos[i * 3 + 1] = rand() * 14;
    pos[i * 3 + 2] = (rand() - 0.5) * 36;
    speed[i] = 0.82 + rand() * 0.36;
    len[i] = 0.42 + rand() * 0.34;
    const c = i * 8;
    lineColors.set([1, 1, 1, 0, 1, 1, 1, 0.92], c);
  }
  for (let d = 0; d < EAVE_DRIP_MAX; d++) {
    const c = (RAIN_MAX + d) * 8;
    // 檐下滴水略带清润青白光泽，底部水滴更清晰
    lineColors.set([0.88, 0.95, 0.94, 0.0, 0.94, 0.98, 0.97, 0.96], c);
  }

  const lineGeo = new THREE.BufferGeometry();
  const linePosAttr = new THREE.BufferAttribute(linePositions, 3);
  linePosAttr.setUsage(THREE.DynamicDrawUsage);
  lineGeo.setAttribute('position', linePosAttr);
  lineGeo.setAttribute('color', new THREE.BufferAttribute(lineColors, 4));
  const lineMat = new THREE.LineBasicMaterial({
    color: '#EEF5F7',
    vertexColors: true,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
    fog: false,
  });
  const lines = new THREE.LineSegments(lineGeo, lineMat);
  lines.name = 'weather-rain-and-eave-drips';
  lines.frustumCulled = false;
  lines.renderOrder = 6;

  // 2) 统一天气颗粒池（雨溅水珠 + 落梅 + 柳絮 + 檐滴凝珠，合批为单个 Points = 1 Draw Call）
  const pOrigin = new Float32Array(TOTAL_PARTICLES * 3);
  const pVel = new Float32Array(TOTAL_PARTICLES * 3);
  const pBirth = new Float32Array(TOTAL_PARTICLES).fill(-100);
  const pKind = new Float32Array(TOTAL_PARTICLES);
  const pPhase = new Float32Array(TOTAL_PARTICLES);
  const pSize = new Float32Array(TOTAL_PARTICLES).fill(1);

  for (let i = 0; i < SPLASH_POOL; i++) {
    pKind[i] = 0;
    pPhase[i] = rand() * Math.PI * 2;
    pSize[i] = 0.85 + rand() * 0.35;
  }
  for (let i = 0; i < PETAL_POOL; i++) {
    pKind[PETAL_OFFSET + i] = 1;
    pPhase[PETAL_OFFSET + i] = rand() * Math.PI * 2;
    pSize[PETAL_OFFSET + i] = 0.88 + rand() * 0.42;
  }
  for (let i = 0; i < CATKIN_POOL; i++) {
    pKind[CATKIN_OFFSET + i] = 2;
    pPhase[CATKIN_OFFSET + i] = rand() * Math.PI * 2;
    pSize[CATKIN_OFFSET + i] = 0.85 + rand() * 0.5;
  }
  for (let i = 0; i < DRIP_BEAD_POOL; i++) {
    pKind[DRIP_BEAD_OFFSET + i] = 3;
    pPhase[DRIP_BEAD_OFFSET + i] = rand() * Math.PI * 2;
    pSize[DRIP_BEAD_OFFSET + i] = 0.85 + rand() * 0.25;
  }

  const splashGeo = new THREE.BufferGeometry();
  const originAttr = new THREE.BufferAttribute(pOrigin, 3);
  const velAttr = new THREE.BufferAttribute(pVel, 3);
  const birthAttr = new THREE.BufferAttribute(pBirth, 1);
  const kindAttr = new THREE.BufferAttribute(pKind, 1);
  const phaseAttr = new THREE.BufferAttribute(pPhase, 1);
  const sizeAttr = new THREE.BufferAttribute(pSize, 1);
  originAttr.setUsage(THREE.DynamicDrawUsage);
  velAttr.setUsage(THREE.DynamicDrawUsage);
  birthAttr.setUsage(THREE.DynamicDrawUsage);
  splashGeo.setAttribute('position', originAttr);
  splashGeo.setAttribute('aVel', velAttr);
  splashGeo.setAttribute('aBirth', birthAttr);
  splashGeo.setAttribute('aKind', kindAttr);
  splashGeo.setAttribute('aPhase', phaseAttr);
  splashGeo.setAttribute('aSize', sizeAttr);

  const splashUniforms = {
    uTime: { value: 0 },
    uPixelRatio: { value: 1 },
    uOpacity: { value: 0.8 },
    uNightFactor: { value: 0 },
    uColor: { value: new THREE.Color('#F4F7F2') },
  };
  const splashMat = new THREE.ShaderMaterial({
    uniforms: splashUniforms,
    transparent: true,
    depthWrite: false,
    fog: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      uniform float uPixelRatio;
      attribute vec3 aVel;
      attribute float aBirth;
      attribute float aKind;
      attribute float aPhase;
      attribute float aSize;
      varying float vLife;
      varying float vKind;
      varying float vPhase;
      void main() {
        vKind = aKind;
        vPhase = aPhase;
        vec3 p = position;
        float pointPx = 0.0;

        if (aKind < 0.5) {
          // kind 0: 雨溅水珠（抛物溅落）
          float age = uTime - aBirth;
          vLife = clamp(1.0 - age / ${SPLASH_LIFE.toFixed(2)}, 0.0, 1.0);
          p = position + aVel * age + vec3(0.0, -7.8 * age * age, 0.0);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float alive = step(0.0, age) * step(age, ${SPLASH_LIFE.toFixed(2)}) * step(-0.01, p.y);
          pointPx = alive * uPixelRatio * (0.55 + 0.45 * vLife) * (50.0 / max(-mv.z, 1.0)) * aSize;
        } else {
          // kind 1 (落梅) / kind 2 (柳絮) / kind 3 (檐滴凝珠)：CPU 精确推进世界坐标，aBirth 存 alpha/可见度 0..1
          vLife = clamp(aBirth, 0.0, 1.0);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * mv;
          float baseScale = aKind < 1.5 ? 128.0 : (aKind < 2.5 ? 86.0 : 78.0);
          float visible = step(0.01, vLife);
          pointPx = visible * uPixelRatio * (baseScale / max(-mv.z, 1.2)) * aSize;
        }
        gl_PointSize = clamp(pointPx, 0.0, 22.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      uniform float uNightFactor;
      uniform vec3 uColor;
      varying float vLife;
      varying float vKind;
      varying float vPhase;

      void main() {
        vec2 uv = gl_PointCoord - 0.5;
        vec3 nightMul = mix(vec3(1.0), vec3(0.58, 0.68, 0.84), uNightFactor * 0.70);

        if (vKind < 0.5) {
          // 雨溅水珠
          float d = length(uv);
          float a = smoothstep(0.5, 0.14, d) * vLife * uOpacity;
          if (a < 0.01) discard;
          gl_FragColor = vec4(uColor * nightMul, a);
          return;
        }

        if (vKind < 1.5) {
          // kind 1: 落梅花瓣（宋画胭脂淡红微翘瓣形）
          float c = cos(vPhase);
          float s = sin(vPhase);
          vec2 ruv = vec2(uv.x * c - uv.y * s, uv.x * s + uv.y * c);
          float d = length(vec2(ruv.x * 1.38, (ruv.y + 0.03) * 0.92));
          float petalMask = smoothstep(0.46, 0.24, d);
          float a = petalMask * vLife * 0.94;
          if (a < 0.02) discard;
          vec3 plumCore = vec3(0.88, 0.47, 0.56);
          vec3 plumRim = vec3(0.98, 0.79, 0.83);
          vec3 col = mix(plumCore, plumRim, smoothstep(0.08, 0.42, d)) * nightMul;
          gl_FragColor = vec4(col, a);
          return;
        }

        if (vKind < 2.5) {
          // kind 2: 柳絮（古绢暖白绒芯 + 轻雾羽毛边）
          float d = length(uv);
          float core = smoothstep(0.22, 0.04, d);
          float fluff = smoothstep(0.49, 0.10, d) * 0.52;
          float a = clamp(core * 0.85 + fluff, 0.0, 1.0) * vLife * 0.72;
          if (a < 0.02) discard;
          vec3 catkinCol = mix(vec3(0.95, 0.93, 0.86), vec3(0.99, 0.98, 0.93), core) * nightMul;
          gl_FragColor = vec4(catkinCol, a);
          return;
        }

        // kind 3: 檐尖凝珠（垂滴水滴形）
        vec2 duv = vec2(uv.x * 1.28, uv.y * 0.90 + 0.06);
        float d = length(duv);
        float a = smoothstep(0.45, 0.14, d) * vLife * 0.90;
        if (a < 0.02) discard;
        vec3 dripCol = vec3(0.85, 0.95, 0.94) * nightMul;
        gl_FragColor = vec4(dripCol, a);
      }
    `,
  });
  const splashes = new THREE.Points(splashGeo, splashMat);
  splashes.name = 'weather-particles-unified';
  splashes.frustumCulled = false;
  splashes.renderOrder = 6;

  let splashCursor = 0;
  let particlesDirty = false;
  let time = 0;

  let eaveAnchors: EaveDripAnchor[] = [];
  let floraAnchors: FloraAnchor[] = [];
  const eaveDrops: EaveDripDrop[] = [];
  for (let i = 0; i < EAVE_DRIP_MAX; i++) {
    eaveDrops.push({
      anchorIdx: i,
      x: 0,
      y: -10,
      z: 0,
      startY: 1,
      targetY: 0,
      vy: 0,
      hangTimer: rand() * 1.4,
      hangDuration: 0.35 + rand() * 1.15,
      falling: false,
    });
  }

  const petals: AmbientFloret[] = [];
  for (let i = 0; i < PETAL_POOL; i++) {
    petals.push({
      x: 0,
      y: -10,
      z: 0,
      vx: 0,
      vy: -0.35,
      vz: 0,
      age: rand() * 8,
      life: 6.5 + rand() * 4.5,
      phase: rand() * Math.PI * 2,
      size: 0.9 + rand() * 0.35,
      swayAmp: 0.25 + rand() * 0.35,
      active: false,
    });
  }

  const catkins: AmbientFloret[] = [];
  for (let i = 0; i < CATKIN_POOL; i++) {
    catkins.push({
      x: 0,
      y: -10,
      z: 0,
      vx: 0,
      vy: -0.04,
      vz: 0,
      age: rand() * 10,
      life: 9 + rand() * 6,
      phase: rand() * Math.PI * 2,
      size: 0.85 + rand() * 0.45,
      swayAmp: 0.22 + rand() * 0.32,
      active: false,
    });
  }

  const spawnSplash = (x: number, y: number, z: number, strength: number) => {
    const count = 2 + Math.floor(rand() * 2.5 * strength);
    for (let k = 0; k < count; k++) {
      const i = splashCursor;
      splashCursor = (splashCursor + 1) % SPLASH_POOL;
      const a = rand() * Math.PI * 2;
      const out = 0.22 + rand() * 0.42;
      pOrigin[i * 3] = x;
      pOrigin[i * 3 + 1] = y + 0.01;
      pOrigin[i * 3 + 2] = z;
      pVel[i * 3] = Math.cos(a) * out;
      pVel[i * 3 + 1] = 0.78 + rand() * 0.95;
      pVel[i * 3 + 2] = Math.sin(a) * out;
      pBirth[i] = time + rand() * 0.02;
    }
    particlesDirty = true;
  };

  const respawnRain = (
    i: number,
    focus: THREE.Vector3,
    spread: number,
    windOffX: number,
    windOffZ: number,
    randomY: boolean,
  ) => {
    pos[i * 3] = focus.x + (rand() - 0.5) * 2 * spread - windOffX;
    pos[i * 3 + 1] = randomY ? rand() * 14 : 9.5 + rand() * 4.5;
    pos[i * 3 + 2] = focus.z + (rand() - 0.5) * 2 * spread - windOffZ;
  };

  const resetDrip = (drop: EaveDripDrop, idx: number, intensity: number) => {
    if (eaveAnchors.length === 0) return;
    const anchor = eaveAnchors[idx % eaveAnchors.length];
    drop.anchorIdx = idx % eaveAnchors.length;
    drop.x = anchor.x + (rand() - 0.5) * 0.04;
    drop.z = anchor.z + (rand() - 0.5) * 0.04;
    drop.startY = anchor.y - 0.03;
    drop.y = drop.startY;
    drop.targetY = anchor.targetY;
    drop.vy = 0;
    drop.hangTimer = 0;
    const cadence = Math.max(0.22, 1.35 - intensity * 0.92);
    drop.hangDuration = cadence * (0.45 + rand() * 1.1);
    drop.falling = false;
  };

  const respawnPetal = (
    floret: AmbientFloret,
    focus: THREE.Vector3,
    spread: number,
    windDir: THREE.Vector2,
    wind: number,
    initial: boolean,
  ) => {
    if (floraAnchors.length > 0 && rand() < 0.74) {
      const a = floraAnchors[Math.floor(rand() * floraAnchors.length)];
      floret.x = a.x + (rand() - 0.5) * 1.1;
      floret.y = a.y + 0.45 + rand() * 2.1;
      floret.z = a.z + (rand() - 0.5) * 1.1;
    } else {
      const r = Math.min(spread * 0.56, 6.4);
      floret.x = focus.x + (rand() - 0.5) * 2 * r - windDir.x * 1.2;
      floret.y = 1.6 + rand() * 3.6;
      floret.z = focus.z + (rand() - 0.5) * 2 * r - windDir.y * 1.2;
    }
    const breeze = 0.28 + wind * 0.85;
    floret.vx = windDir.x * breeze * (0.7 + rand() * 0.6);
    floret.vz = windDir.y * breeze * (0.7 + rand() * 0.6);
    floret.vy = -(0.20 + rand() * 0.20);
    floret.life = 5.5 + rand() * 4.5;
    floret.age = initial ? rand() * floret.life * 0.85 : 0;
    if (initial) {
      const preT = floret.age * 0.42;
      floret.x += floret.vx * preT;
      floret.z += floret.vz * preT;
      floret.y = Math.max(0.18, floret.y + floret.vy * preT);
    }
    floret.phase = rand() * Math.PI * 2;
    floret.active = true;
  };

  const respawnCatkin = (
    floret: AmbientFloret,
    focus: THREE.Vector3,
    spread: number,
    windDir: THREE.Vector2,
    wind: number,
    initial: boolean,
  ) => {
    const r = Math.min(spread * 0.75, 9.5);
    floret.x = focus.x + (rand() - 0.5) * 2 * r - windDir.x * 2.4;
    floret.y = 0.55 + rand() * 4.2;
    floret.z = focus.z + (rand() - 0.5) * 2 * r - windDir.y * 2.4;
    const breeze = 0.24 + wind * 0.72;
    floret.vx = windDir.x * breeze * (0.75 + rand() * 0.55);
    floret.vz = windDir.y * breeze * (0.75 + rand() * 0.55);
    floret.vy = (rand() - 0.55) * 0.08;
    floret.life = 8.0 + rand() * 6.0;
    floret.age = initial ? rand() * floret.life : 0;
    floret.phase = rand() * Math.PI * 2;
    floret.active = true;
  };

  let lastFocusX = Number.NaN;
  let lastFocusZ = Number.NaN;
  let ambientInit = false;

  return {
    lines,
    splashes,
    setEaveDripAnchors(anchors) {
      eaveAnchors = anchors.slice(0, EAVE_DRIP_MAX);
      for (let i = 0; i < EAVE_DRIP_MAX; i++) {
        if (i < eaveAnchors.length) {
          resetDrip(eaveDrops[i], i, 0.5);
          eaveDrops[i].hangTimer = rand() * eaveDrops[i].hangDuration;
        } else {
          eaveDrops[i].falling = false;
        }
      }
    },
    setFloraAnchors(anchors) {
      floraAnchors = anchors.slice(0, 64);
    },
    update(dt, p) {
      time += dt;
      splashUniforms.uTime.value = time;
      splashUniforms.uNightFactor.value = p.nightFactor ?? 0;

      const intensity = Math.min(1, Math.max(0, p.intensity));
      const eaveDripIntensity = Math.min(1, Math.max(0, p.eaveDripIntensity ?? (intensity > 0.02 ? intensity : 0)));
      const petalsEnabled = p.petalsEnabled !== false;
      const petalDensity = petalsEnabled ? Math.min(1, Math.max(0, p.plumPetalDensity ?? 0)) : 0;
      const catkinDensity = petalsEnabled ? Math.min(1, Math.max(0, p.willowCatkinDensity ?? 0)) : 0;

      const activeRain = Math.round(RAIN_MAX * Math.pow(intensity, 0.85));
      const activeDrips =
        eaveAnchors.length > 0 && eaveDripIntensity > 0.01
          ? Math.min(eaveAnchors.length, Math.max(4, Math.round(EAVE_DRIP_MAX * eaveDripIntensity)))
          : 0;

      lineMat.color.copy(p.color);
      lineMat.opacity = Math.max(0.18 + 0.3 * intensity, eaveDripIntensity * 0.36);
      splashUniforms.uOpacity.value = 0.45 + 0.4 * intensity;
      splashUniforms.uColor.value.copy(p.color);

      const lateral = 1.0 + p.wind * 5.2;
      const vx = p.windDir.x * lateral;
      const vz = p.windDir.y * lateral;
      const fallTime = 12 / FALL_SPEED;
      const windOffX = vx * fallTime * 0.6;
      const windOffZ = vz * fallTime * 0.6;

      // 焦点大幅跳变（复位/远距平移）时重新铺满雨区与飘花区
      const jumped =
        Number.isNaN(lastFocusX) || Math.hypot(p.focus.x - lastFocusX, p.focus.z - lastFocusZ) > p.spread;
      lastFocusX = p.focus.x;
      lastFocusZ = p.focus.z;

      let hits = 0;

      // A) 斜风细雨线段（0..RAIN_MAX-1）
      for (let i = 0; i < RAIN_MAX; i++) {
        const o = i * 6;
        if (i >= activeRain) {
          linePositions[o] = 0;
          linePositions[o + 1] = -200;
          linePositions[o + 2] = 0;
          linePositions[o + 3] = 0;
          linePositions[o + 4] = -200;
          linePositions[o + 5] = 0;
          continue;
        }
        if (jumped) respawnRain(i, p.focus, p.spread, windOffX, windOffZ, true);
        const s = speed[i];
        const b = i * 3;
        pos[b] += vx * s * dt;
        pos[b + 1] -= FALL_SPEED * s * dt;
        pos[b + 2] += vz * s * dt;
        if (pos[b + 1] <= 0) {
          const dx = pos[b] - p.focus.x;
          const dz = pos[b + 2] - p.focus.z;
          if (Math.abs(dx) < p.spread * 0.9 && Math.abs(dz) < p.spread * 0.9) {
            spawnSplash(pos[b], 0, pos[b + 2], intensity);
            hits++;
          }
          respawnRain(i, p.focus, p.spread, windOffX, windOffZ, false);
        }

        const inv = 1 / Math.hypot(vx * s, FALL_SPEED * s, vz * s);
        const l = len[i] * (0.8 + intensity * 0.5);
        linePositions[o] = pos[b] - vx * s * inv * l;
        linePositions[o + 1] = pos[b + 1] + FALL_SPEED * s * inv * l;
        linePositions[o + 2] = pos[b + 2] - vz * s * inv * l;
        linePositions[o + 3] = pos[b];
        linePositions[o + 4] = pos[b + 1];
        linePositions[o + 5] = pos[b + 2];
      }

      // B) 檐下滴水线（RAIN_MAX..TOTAL_LINE_SEGMENTS-1）+ 檐尖凝珠（DRIP_BEAD_OFFSET）
      for (let d = 0; d < EAVE_DRIP_MAX; d++) {
        const segIdx = RAIN_MAX + d;
        const o = segIdx * 6;
        const beadSlot = d < DRIP_BEAD_POOL ? DRIP_BEAD_OFFSET + d : -1;

        if (d >= activeDrips) {
          linePositions[o] = 0;
          linePositions[o + 1] = -200;
          linePositions[o + 2] = 0;
          linePositions[o + 3] = 0;
          linePositions[o + 4] = -200;
          linePositions[o + 5] = 0;
          if (beadSlot >= 0) pBirth[beadSlot] = 0;
          continue;
        }

        const drop = eaveDrops[d];
        if (!drop.falling) {
          drop.hangTimer += dt;
          const swell = Math.min(1, drop.hangTimer / Math.max(0.08, drop.hangDuration));
          if (beadSlot >= 0) {
            pOrigin[beadSlot * 3] = drop.x;
            pOrigin[beadSlot * 3 + 1] = drop.startY - swell * 0.025;
            pOrigin[beadSlot * 3 + 2] = drop.z;
            pBirth[beadSlot] = swell * eaveDripIntensity;
          }
          // 悬挂阶段隐藏下落水线
          linePositions[o] = drop.x;
          linePositions[o + 1] = drop.startY;
          linePositions[o + 2] = drop.z;
          linePositions[o + 3] = drop.x;
          linePositions[o + 4] = drop.startY - 0.02 * swell;
          linePositions[o + 5] = drop.z;

          if (drop.hangTimer >= drop.hangDuration) {
            drop.falling = true;
            drop.vy = 0.65;
          }
        } else {
          drop.vy += DRIP_GRAVITY * dt;
          drop.y -= drop.vy * dt;
          // 微弱顺风偏移，使檐滴自然贴合微风
          drop.x += p.windDir.x * p.wind * 0.25 * dt;
          drop.z += p.windDir.y * p.wind * 0.25 * dt;

          const streakLen = Math.min(0.36, 0.11 + drop.vy * 0.045);
          linePositions[o] = drop.x;
          linePositions[o + 1] = Math.min(drop.startY, drop.y + streakLen);
          linePositions[o + 2] = drop.z;
          linePositions[o + 3] = drop.x;
          linePositions[o + 4] = Math.max(drop.targetY, drop.y);
          linePositions[o + 5] = drop.z;

          if (beadSlot >= 0) {
            pOrigin[beadSlot * 3] = drop.x;
            pOrigin[beadSlot * 3 + 1] = Math.max(drop.targetY, drop.y);
            pOrigin[beadSlot * 3 + 2] = drop.z;
            pBirth[beadSlot] = 0.96 * eaveDripIntensity;
          }

          if (drop.y <= drop.targetY) {
            spawnSplash(drop.x, drop.targetY, drop.z, 0.55 + eaveDripIntensity * 0.45);
            if (drop.targetY <= 0.02) hits++;
            resetDrip(drop, d, eaveDripIntensity);
          }
        }
      }

      const drawSegCount = activeDrips > 0 ? RAIN_MAX + activeDrips : activeRain;
      lineGeo.setDrawRange(0, drawSegCount * 2);
      linePosAttr.needsUpdate = true;

      // C) 落梅花瓣（kind 1：自盆梅与庭院树飘落，随风旋舞）
      const activePetals = Math.round(PETAL_POOL * petalDensity);
      for (let i = 0; i < PETAL_POOL; i++) {
        const slot = PETAL_OFFSET + i;
        const f = petals[i];
        if (i >= activePetals) {
          pBirth[slot] = 0;
          continue;
        }
        if (!ambientInit || !f.active || jumped) {
          respawnPetal(f, p.focus, p.spread, p.windDir, p.wind, !ambientInit);
        }
        f.age += dt;
        const flutterX = Math.sin(time * 2.4 + f.phase) * f.swayAmp;
        const flutterZ = Math.cos(time * 1.9 + f.phase * 1.3) * f.swayAmp;
        f.x += (f.vx + flutterX * 0.45) * dt;
        f.y += (f.vy + Math.sin(time * 2.9 + f.phase) * 0.07) * dt;
        f.z += (f.vz + flutterZ * 0.45) * dt;

        if (f.age >= f.life || f.y <= 0.03) {
          respawnPetal(f, p.focus, p.spread, p.windDir, p.wind, false);
        }

        const tNorm = Math.min(1, Math.max(0, f.age / Math.max(0.1, f.life)));
        const envAlpha = Math.sin(tNorm * Math.PI);
        pOrigin[slot * 3] = f.x;
        pOrigin[slot * 3 + 1] = f.y;
        pOrigin[slot * 3 + 2] = f.z;
        pPhase[slot] = f.phase + time * 1.65;
        pBirth[slot] = envAlpha * (0.55 + petalDensity * 0.45);
      }

      // D) 柳絮（kind 2：晴/薄雾微风下如雪轻浮横移）
      const activeCatkins = Math.round(CATKIN_POOL * catkinDensity);
      for (let i = 0; i < CATKIN_POOL; i++) {
        const slot = CATKIN_OFFSET + i;
        const f = catkins[i];
        if (i >= activeCatkins) {
          pBirth[slot] = 0;
          continue;
        }
        if (!ambientInit || !f.active || jumped) {
          respawnCatkin(f, p.focus, p.spread, p.windDir, p.wind, !ambientInit);
        }
        f.age += dt;
        const eddyY = Math.sin(time * 1.15 + f.phase) * 0.16;
        const eddyLat = Math.cos(time * 0.85 + f.phase * 1.4) * f.swayAmp;
        f.x += (f.vx - p.windDir.y * eddyLat * 0.35) * dt;
        f.y += (f.vy + eddyY) * dt;
        f.z += (f.vz + p.windDir.x * eddyLat * 0.35) * dt;

        if (f.age >= f.life || f.y <= 0.08 || f.y > 6.5) {
          respawnCatkin(f, p.focus, p.spread, p.windDir, p.wind, false);
        }

        const tNorm = Math.min(1, Math.max(0, f.age / Math.max(0.1, f.life)));
        const envAlpha = Math.sin(tNorm * Math.PI);
        pOrigin[slot * 3] = f.x;
        pOrigin[slot * 3 + 1] = f.y;
        pOrigin[slot * 3 + 2] = f.z;
        pBirth[slot] = envAlpha * (0.45 + catkinDensity * 0.55);
      }

      ambientInit = true;
      particlesDirty = true;
      if (particlesDirty) {
        originAttr.needsUpdate = true;
        velAttr.needsUpdate = true;
        birthAttr.needsUpdate = true;
        phaseAttr.needsUpdate = true;
        particlesDirty = false;
      }
      return hits;
    },
    setVisible(linesVisible, particlesVisible) {
      lines.visible = linesVisible;
      splashes.visible = particlesVisible ?? linesVisible;
    },
    setPixelRatio(ratio) {
      splashUniforms.uPixelRatio.value = ratio;
    },
    dispose() {
      lineGeo.dispose();
      lineMat.dispose();
      splashGeo.dispose();
      splashMat.dispose();
    },
  };
}

export interface MistBankParams {
  fog: number;
  rain: number;
  windDir: THREE.Vector2;
  wind: number;
  center: THREE.Vector3;
  radius: number;
  color: THREE.Color;
}

export interface MistBankSystem {
  group: THREE.Group;
  update(dt: number, params: MistBankParams): void;
  dispose(): void;
}

const MIST_CARD_COUNT = 18;

interface MistCard {
  x: number;
  y: number;
  z: number;
  sx: number;
  sy: number;
  rotation: number;
  age: number;
  life: number;
  baseOpacity: number;
  phase: number;
  spin: number;
  speed: number;
}

/** 生成一张柔边、絮状的宣纸雾团贴图（确定性 LCG，避免每次启动雾形不同） */
function createMistTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const data = new Uint8Array([255, 255, 255, 255]);
    const fallback = new THREE.DataTexture(data, 1, 1, THREE.RGBAFormat);
    fallback.needsUpdate = true;
    return fallback;
  }
  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  let seed = 1337;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  ctx.clearRect(0, 0, w, h);
  for (let i = 0; i < 46; i++) {
    const t = rnd();
    const x = w * (0.16 + 0.68 * t);
    const y = h * (0.5 + (rnd() - 0.5) * 0.28 * Math.sin(t * Math.PI));
    const r = h * (0.16 + rnd() * 0.24) * (0.55 + 0.45 * Math.sin(t * Math.PI));
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(255,255,255,0.16)');
    g.addColorStop(0.55, 'rgba(255,255,255,0.08)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // 卷边：横向柔化两端
  ctx.globalCompositeOperation = 'destination-in';
  const edge = ctx.createLinearGradient(0, 0, w, 0);
  edge.addColorStop(0, 'rgba(0,0,0,0)');
  edge.addColorStop(0.2, 'rgba(0,0,0,1)');
  edge.addColorStop(0.8, 'rgba(0,0,0,1)');
  edge.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, w, h);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * 留白雾带：低贴水面、随风横移并缓慢聚散的宣纸雾团，模拟宋画中以留白分隔远近的烟岚。
 * 全 18 张雾片合批为单个面向相机的 InstancedMesh（1 Draw Call）。
 */
export function createMistBanks(rand: RandomSource): MistBankSystem {
  const group = new THREE.Group();
  group.name = 'mist-banks';
  const texture = createMistTexture();
  const cards: MistCard[] = [];
  let initialised = false;

  const baseGeo = new THREE.PlaneGeometry(1, 1);
  const centers = new Float32Array(MIST_CARD_COUNT * 3);
  const params = new Float32Array(MIST_CARD_COUNT * 4);
  const centerAttr = new THREE.InstancedBufferAttribute(centers, 3);
  const paramsAttr = new THREE.InstancedBufferAttribute(params, 4);
  centerAttr.setUsage(THREE.DynamicDrawUsage);
  paramsAttr.setUsage(THREE.DynamicDrawUsage);
  baseGeo.setAttribute('aCenter', centerAttr);
  baseGeo.setAttribute('aParams', paramsAttr);

  const uniforms = {
    uMap: { value: texture },
    uColor: { value: new THREE.Color('#D8CBAA') },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    fog: false,
    vertexShader: /* glsl */ `
      attribute vec3 aCenter;
      attribute vec4 aParams;
      varying vec2 vUv;
      varying float vOpacity;
      void main() {
        vUv = uv;
        vOpacity = aParams.w;
        vec4 mvPos = modelViewMatrix * vec4(aCenter, 1.0);
        float c = cos(aParams.z);
        float s = sin(aParams.z);
        vec2 scaled = position.xy * aParams.xy;
        vec2 rotated = vec2(scaled.x * c - scaled.y * s, scaled.x * s + scaled.y * c);
        mvPos.xy += rotated;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform vec3 uColor;
      varying vec2 vUv;
      varying float vOpacity;
      void main() {
        if (vOpacity < 0.004) discard;
        vec4 tex = texture2D(uMap, vUv);
        float a = tex.a * vOpacity;
        if (a < 0.004) discard;
        gl_FragColor = vec4(tex.rgb * uColor, a);
      }
    `,
  });

  const mesh = new THREE.InstancedMesh(baseGeo, mat, MIST_CARD_COUNT);
  mesh.name = 'mist-banks-instanced';
  mesh.frustumCulled = false;
  mesh.renderOrder = 7;
  group.add(mesh);

  const place = (
    card: MistCard,
    center: THREE.Vector3,
    radius: number,
    anywhere: boolean,
    windDir?: THREE.Vector2,
  ) => {
    const r = radius * (0.35 + rand() * 0.9) + 2;
    let a = rand() * Math.PI * 2;
    if (!anywhere && windDir) {
      // 从上风处重新生出
      a = Math.atan2(-windDir.y, -windDir.x) + (rand() - 0.5) * 1.8;
    }
    const height = rand() < 0.7 ? 0.15 + rand() * 0.9 : 1.2 + rand() * 1.8;
    card.x = center.x + Math.cos(a) * r;
    card.y = height;
    card.z = center.z + Math.sin(a) * r;
    const sx = 6 + rand() * 9;
    card.sx = sx;
    card.sy = sx * (0.22 + rand() * 0.12);
    card.rotation = 0;
    card.age = anywhere ? rand() * 30 : 0;
    card.life = 26 + rand() * 24;
    card.baseOpacity = 0.35 + rand() * 0.45;
    card.phase = rand() * Math.PI * 2;
    card.spin = (rand() - 0.5) * 0.012;
    card.speed = 0.6 + rand() * 0.8;
  };

  for (let i = 0; i < MIST_CARD_COUNT; i++) {
    cards.push({
      x: 0,
      y: 0,
      z: 0,
      sx: 8,
      sy: 2.2,
      rotation: 0,
      age: 0,
      life: 30,
      baseOpacity: 0.5,
      phase: 0,
      spin: 0,
      speed: 1,
    });
  }

  return {
    group,
    update(dt, p) {
      if (!initialised) {
        for (const card of cards) place(card, p.center, p.radius, true);
        initialised = true;
      }
      const strength = Math.pow(Math.min(1, Math.max(0, p.fog)), 0.85) * (1 + p.rain * 0.25);
      group.visible = strength > 0.01;
      if (!group.visible) return;
      uniforms.uColor.value.copy(p.color);
      const drift = 0.25 + p.wind * 1.4;
      const limit = p.radius * 1.4 + 10;
      for (let i = 0; i < MIST_CARD_COUNT; i++) {
        const card = cards[i];
        card.age += dt;
        card.x += p.windDir.x * drift * card.speed * dt;
        card.z += p.windDir.y * drift * card.speed * dt;
        const far = Math.hypot(card.x - p.center.x, card.z - p.center.z) > limit;
        if (card.age >= card.life || far) {
          place(card, p.center, p.radius, false, p.windDir);
        }
        const lifeT = card.age / card.life;
        const lifeFade = Math.sin(Math.min(1, Math.max(0, lifeT)) * Math.PI);
        const breathe = 0.78 + 0.22 * Math.sin(card.age * 0.4 + card.phase);
        const opacity = Math.min(0.85, strength * card.baseOpacity * lifeFade * breathe);
        card.rotation += card.spin * dt;

        const c3 = i * 3;
        centers[c3] = card.x;
        centers[c3 + 1] = card.y;
        centers[c3 + 2] = card.z;
        const p4 = i * 4;
        params[p4] = card.sx;
        params[p4 + 1] = card.sy;
        params[p4 + 2] = card.rotation;
        params[p4 + 3] = opacity;
      }
      centerAttr.needsUpdate = true;
      paramsAttr.needsUpdate = true;
    },
    dispose() {
      texture.dispose();
      baseGeo.dispose();
      mat.dispose();
    },
  };
}
