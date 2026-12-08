import * as THREE from 'three';
import type { RandomSource } from '../random';

export interface RainFrameParams {
  intensity: number;
  windDir: THREE.Vector2;
  wind: number;
  focus: THREE.Vector3;
  spread: number;
  color: THREE.Color;
}

export interface RainSystem {
  lines: THREE.LineSegments;
  splashes: THREE.Points;
  /** 推进一帧，返回本帧落入海面的雨滴数量（供涟漪与声音使用） */
  update(dt: number, params: RainFrameParams): number;
  setVisible(visible: boolean): void;
  setPixelRatio(ratio: number): void;
  dispose(): void;
}

const RAIN_MAX = 560;
const SPLASH_POOL = 720;
const SPLASH_LIFE = 0.4;
const FALL_SPEED = 12.5;

/**
 * 江南烟雨：随相机焦点移动的斜风细雨（顶部渐隐的雨丝），落海时溅起细小水珠。
 */
export function createRainSystem(rand: RandomSource): RainSystem {
  const pos = new Float32Array(RAIN_MAX * 3);
  const speed = new Float32Array(RAIN_MAX);
  const len = new Float32Array(RAIN_MAX);
  const linePositions = new Float32Array(RAIN_MAX * 2 * 3);
  const lineColors = new Float32Array(RAIN_MAX * 2 * 4);
  for (let i = 0; i < RAIN_MAX; i++) {
    pos[i * 3] = (rand() - 0.5) * 36;
    pos[i * 3 + 1] = rand() * 14;
    pos[i * 3 + 2] = (rand() - 0.5) * 36;
    speed[i] = 0.82 + rand() * 0.36;
    len[i] = 0.42 + rand() * 0.34;
    const c = i * 8;
    lineColors.set([1, 1, 1, 0, 1, 1, 1, 0.95], c);
  }

  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.BufferAttribute(linePositions, 3));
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
  lines.frustumCulled = false;
  lines.renderOrder = 6;

  // 溅落水珠池
  const splashOrigin = new Float32Array(SPLASH_POOL * 3);
  const splashVel = new Float32Array(SPLASH_POOL * 3);
  const splashBirth = new Float32Array(SPLASH_POOL).fill(-100);
  const splashGeo = new THREE.BufferGeometry();
  const originAttr = new THREE.BufferAttribute(splashOrigin, 3);
  const velAttr = new THREE.BufferAttribute(splashVel, 3);
  const birthAttr = new THREE.BufferAttribute(splashBirth, 1);
  originAttr.setUsage(THREE.DynamicDrawUsage);
  velAttr.setUsage(THREE.DynamicDrawUsage);
  birthAttr.setUsage(THREE.DynamicDrawUsage);
  splashGeo.setAttribute('position', originAttr);
  splashGeo.setAttribute('aVel', velAttr);
  splashGeo.setAttribute('aBirth', birthAttr);
  const splashUniforms = {
    uTime: { value: 0 },
    uPixelRatio: { value: 1 },
    uOpacity: { value: 0.8 },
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
      varying float vLife;
      void main() {
        float age = uTime - aBirth;
        vLife = clamp(1.0 - age / ${SPLASH_LIFE.toFixed(2)}, 0.0, 1.0);
        vec3 p = position + aVel * age + vec3(0.0, -7.8 * age * age, 0.0);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float alive = step(0.0, age) * step(age, ${SPLASH_LIFE.toFixed(2)}) * step(-0.01, p.y);
        gl_PointSize = alive * uPixelRatio * (0.55 + 0.45 * vLife) * (52.0 / max(-mv.z, 1.0));
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      uniform vec3 uColor;
      varying float vLife;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        float a = smoothstep(0.5, 0.15, d) * vLife * uOpacity;
        if (a < 0.01) discard;
        gl_FragColor = vec4(uColor, a);
      }
    `,
  });
  const splashes = new THREE.Points(splashGeo, splashMat);
  splashes.frustumCulled = false;
  splashes.renderOrder = 6;
  let splashCursor = 0;
  let splashDirty = false;
  let time = 0;

  const spawnSplash = (x: number, z: number, strength: number) => {
    const count = 2 + Math.floor(rand() * 2.5 * strength);
    for (let k = 0; k < count; k++) {
      const i = splashCursor;
      splashCursor = (splashCursor + 1) % SPLASH_POOL;
      const a = rand() * Math.PI * 2;
      const out = 0.25 + rand() * 0.45;
      splashOrigin[i * 3] = x;
      splashOrigin[i * 3 + 1] = 0.01;
      splashOrigin[i * 3 + 2] = z;
      splashVel[i * 3] = Math.cos(a) * out;
      splashVel[i * 3 + 1] = 0.9 + rand() * 1.1;
      splashVel[i * 3 + 2] = Math.sin(a) * out;
      splashBirth[i] = time + rand() * 0.02;
    }
    splashDirty = true;
  };

  const respawn = (i: number, focus: THREE.Vector3, spread: number, windOffX: number, windOffZ: number, randomY: boolean) => {
    pos[i * 3] = focus.x + (rand() - 0.5) * 2 * spread - windOffX;
    pos[i * 3 + 1] = randomY ? rand() * 14 : 9.5 + rand() * 4.5;
    pos[i * 3 + 2] = focus.z + (rand() - 0.5) * 2 * spread - windOffZ;
  };

  let lastFocusX = Number.NaN;
  let lastFocusZ = Number.NaN;

  return {
    lines,
    splashes,
    update(dt, p) {
      time += dt;
      splashUniforms.uTime.value = time;
      const intensity = Math.min(1, Math.max(0, p.intensity));
      const active = Math.round(RAIN_MAX * Math.pow(intensity, 0.85));
      lineGeo.setDrawRange(0, active * 2);
      lineMat.color.copy(p.color);
      lineMat.opacity = 0.2 + 0.3 * intensity;
      splashUniforms.uOpacity.value = 0.45 + 0.4 * intensity;

      const lateral = 1.0 + p.wind * 5.2;
      const vx = p.windDir.x * lateral;
      const vz = p.windDir.y * lateral;
      const fallTime = 12 / FALL_SPEED;
      const windOffX = vx * fallTime * 0.6;
      const windOffZ = vz * fallTime * 0.6;

      // 焦点大幅跳变（复位/远距平移）时重新铺满雨区
      const jumped =
        Number.isNaN(lastFocusX) || Math.hypot(p.focus.x - lastFocusX, p.focus.z - lastFocusZ) > p.spread;
      lastFocusX = p.focus.x;
      lastFocusZ = p.focus.z;

      let hits = 0;
      for (let i = 0; i < active; i++) {
        if (jumped) respawn(i, p.focus, p.spread, windOffX, windOffZ, true);
        const s = speed[i];
        const b = i * 3;
        pos[b] += vx * s * dt;
        pos[b + 1] -= FALL_SPEED * s * dt;
        pos[b + 2] += vz * s * dt;
        if (pos[b + 1] <= 0) {
          const dx = pos[b] - p.focus.x;
          const dz = pos[b + 2] - p.focus.z;
          if (Math.abs(dx) < p.spread * 0.9 && Math.abs(dz) < p.spread * 0.9) {
            spawnSplash(pos[b], pos[b + 2], intensity);
            hits++;
          }
          respawn(i, p.focus, p.spread, windOffX, windOffZ, false);
        }

        const inv = 1 / Math.hypot(vx * s, FALL_SPEED * s, vz * s);
        const l = len[i] * (0.8 + intensity * 0.5);
        const o = i * 6;
        linePositions[o] = pos[b] - vx * s * inv * l;
        linePositions[o + 1] = pos[b + 1] + FALL_SPEED * s * inv * l;
        linePositions[o + 2] = pos[b + 2] - vz * s * inv * l;
        linePositions[o + 3] = pos[b];
        linePositions[o + 4] = pos[b + 1];
        linePositions[o + 5] = pos[b + 2];
      }
      (lineGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      if (splashDirty) {
        originAttr.needsUpdate = true;
        velAttr.needsUpdate = true;
        birthAttr.needsUpdate = true;
        splashDirty = false;
      }
      return hits;
    },
    setVisible(visible) {
      lines.visible = visible;
      splashes.visible = visible;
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
  sprite: THREE.Sprite;
  mat: THREE.SpriteMaterial;
  age: number;
  life: number;
  baseOpacity: number;
  phase: number;
  spin: number;
  speed: number;
}

/** 生成一张柔边、絮状的宣纸雾团贴图（确定性 LCG，避免每次启动雾形不同） */
function createMistTexture(): THREE.CanvasTexture {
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
 */
export function createMistBanks(rand: RandomSource): MistBankSystem {
  const group = new THREE.Group();
  group.name = 'mist-banks';
  const texture = createMistTexture();
  const cards: MistCard[] = [];
  let initialised = false;

  const place = (card: MistCard, center: THREE.Vector3, radius: number, anywhere: boolean, windDir?: THREE.Vector2) => {
    const r = radius * (0.35 + rand() * 0.9) + 2;
    let a = rand() * Math.PI * 2;
    if (!anywhere && windDir) {
      // 从上风处重新生出
      a = Math.atan2(-windDir.y, -windDir.x) + (rand() - 0.5) * 1.8;
    }
    const height = rand() < 0.7 ? 0.15 + rand() * 0.9 : 1.2 + rand() * 1.8;
    card.sprite.position.set(center.x + Math.cos(a) * r, height, center.z + Math.sin(a) * r);
    const sx = 6 + rand() * 9;
    card.sprite.scale.set(sx, sx * (0.22 + rand() * 0.12), 1);
    card.age = anywhere ? rand() * 30 : 0;
    card.life = 26 + rand() * 24;
    card.baseOpacity = 0.35 + rand() * 0.45;
    card.phase = rand() * Math.PI * 2;
    card.spin = (rand() - 0.5) * 0.012;
    card.speed = 0.6 + rand() * 0.8;
  };

  for (let i = 0; i < MIST_CARD_COUNT; i++) {
    const mat = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      fog: false,
      opacity: 0,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.renderOrder = 7;
    group.add(sprite);
    cards.push({ sprite, mat, age: 0, life: 30, baseOpacity: 0.5, phase: 0, spin: 0, speed: 1 });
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
      const drift = 0.25 + p.wind * 1.4;
      const limit = p.radius * 1.4 + 10;
      for (const card of cards) {
        card.age += dt;
        const s = card.sprite.position;
        s.x += p.windDir.x * drift * card.speed * dt;
        s.z += p.windDir.y * drift * card.speed * dt;
        const far = Math.hypot(s.x - p.center.x, s.z - p.center.z) > limit;
        if (card.age >= card.life || far) {
          place(card, p.center, p.radius, false, p.windDir);
        }
        const lifeT = card.age / card.life;
        const lifeFade = Math.sin(Math.min(1, Math.max(0, lifeT)) * Math.PI);
        const breathe = 0.78 + 0.22 * Math.sin(card.age * 0.4 + card.phase);
        card.mat.opacity = Math.min(0.85, strength * card.baseOpacity * lifeFade * breathe);
        card.mat.rotation += card.spin * dt;
        card.mat.color.copy(p.color);
      }
    },
    dispose() {
      texture.dispose();
      for (const card of cards) card.mat.dispose();
    },
  };
}
