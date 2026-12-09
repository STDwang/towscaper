import * as THREE from 'three';
import type { BuildEnvironmentSettings } from '../environmentSettings';

/** 云层所在的世界高度：天穹采样、海面云影与云倒影共用同一张云场，保证三者一致 */
export const CLOUD_HEIGHT = 46;
const CLOUD_SCALE = 0.018;
const CLOUD_OFFSET_WRAP = 4800;

/**
 * 天穹 / 海面 / 雾卡共用的 GLSL 片段：值噪声、FBM 与随风漂移、随时间演化的云场。
 * CPU 侧的 sampleCloud() 与此逐行对应，用于计算岛屿上空的遮日量。
 */
export const ATMOSPHERE_GLSL = /* glsl */ `
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec2 uWindDir;
  uniform vec2 uCloudOffset;
  uniform vec2 uWaveOffset;
  uniform float uCloudCover;
  uniform float uRain;
  uniform float uFog;
  uniform float uLight;
  uniform vec3 uHorizonColor;
  uniform vec3 uZenithColor;
  uniform vec3 uMistColor;
  uniform vec3 uCloudLight;
  uniform vec3 uCloudShade;
  uniform vec3 uSeaDeep;

  float atmoHash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float atmoNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = atmoHash(i);
    float b = atmoHash(i + vec2(1.0, 0.0));
    float c = atmoHash(i + vec2(0.0, 1.0));
    float d = atmoHash(i + vec2(1.0, 1.0));
    return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
  }

  float atmoFbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * atmoNoise(p);
      p = vec2(0.8 * p.x - 0.6 * p.y, 0.6 * p.x + 0.8 * p.y) * 2.03 + vec2(17.1, 9.3);
      a *= 0.5;
    }
    return v;
  }

  // x: 云密度 0..1；y: 原始噪声值减阈值（用于勾勒淡墨云边）
  vec2 cloudField(vec2 xz) {
    vec2 p = (xz + uCloudOffset) * ${CLOUD_SCALE.toFixed(4)};
    float warp = atmoNoise(p * 0.55 + vec2(uTime * 0.006, -uTime * 0.004));
    float n = atmoFbm(p + vec2(warp * 0.9, warp * 0.6) + vec2(0.0, uTime * 0.0025));
    float thr = mix(0.70, 0.34, uCloudCover);
    return vec2(smoothstep(thr, thr + 0.2, n), n - thr);
  }
`;

export interface AtmosphereUniforms {
  [key: string]: THREE.IUniform;
  uTime: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uWindDir: { value: THREE.Vector2 };
  uCloudOffset: { value: THREE.Vector2 };
  uWaveOffset: { value: THREE.Vector2 };
  uCloudCover: { value: number };
  uRain: { value: number };
  uFog: { value: number };
  uLight: { value: number };
  uHorizonColor: { value: THREE.Color };
  uZenithColor: { value: THREE.Color };
  uMistColor: { value: THREE.Color };
  uCloudLight: { value: THREE.Color };
  uCloudShade: { value: THREE.Color };
  uSeaDeep: { value: THREE.Color };
}

export interface AtmosphereState {
  uniforms: AtmosphereUniforms;
  /** 当前（含自然起伏的）云量 0..1 */
  cloudCover: number;
  /** 岛屿上空被云遮住的程度（平滑过渡）0..1 */
  sunOcclusion: number;
  /** 阵风系数，约 0.6..1.25 */
  gust: number;
  /** 当前有效风力 0..1 */
  wind: number;
  /** 风向（世界 xz 单位向量） */
  windDir: THREE.Vector2;
  update(dt: number, settings: BuildEnvironmentSettings, sunDir: THREE.Vector3, focus: THREE.Vector3): void;
}

const CLEAR_HORIZON = new THREE.Color('#E3D8BD');
const CLEAR_ZENITH = new THREE.Color('#9FBFC3');
const GREY_HORIZON = new THREE.Color('#D2D0C3');
const GREY_ZENITH = new THREE.Color('#9AA9A8');
const RAIN_HORIZON = new THREE.Color('#BFC3BB');
const RAIN_ZENITH = new THREE.Color('#8C9896');
const CLOUD_LIGHT = new THREE.Color('#FBF7EC');
const CLOUD_SHADE_CLEAR = new THREE.Color('#A3ABA6');
const CLOUD_SHADE_RAIN = new THREE.Color('#6E7977');
const MIST_TINT = new THREE.Color('#ECE6D6');
const SEA_DEEP = new THREE.Color('#4F7F7C');

function fract(x: number): number {
  return x - Math.floor(x);
}

function hash21(x: number, y: number): number {
  let px = fract(x * 123.34);
  let py = fract(y * 456.21);
  const d = px * (px + 45.32) + py * (py + 45.32);
  px += d;
  py += d;
  return fract(px * py);
}

function noise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let fx = x - ix;
  let fy = y - iy;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const a = hash21(ix, iy);
  const b = hash21(ix + 1, iy);
  const c = hash21(ix, iy + 1);
  const d = hash21(ix + 1, iy + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

function fbm(x: number, y: number): number {
  let v = 0;
  let a = 0.5;
  for (let i = 0; i < 4; i++) {
    v += a * noise2(x, y);
    const nx = (0.8 * x - 0.6 * y) * 2.03 + 17.1;
    const ny = (0.6 * x + 0.8 * y) * 2.03 + 9.3;
    x = nx;
    y = ny;
    a *= 0.5;
  }
  return v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

export function createAtmosphere(): AtmosphereState {
  const uniforms: AtmosphereUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.5, 0.7, 0.5).normalize() },
    uWindDir: { value: new THREE.Vector2(-0.82, 0.57) },
    uCloudOffset: { value: new THREE.Vector2(0, 0) },
    uWaveOffset: { value: new THREE.Vector2(0, 0) },
    uCloudCover: { value: 0.4 },
    uRain: { value: 0 },
    uFog: { value: 0 },
    uLight: { value: 1 },
    uHorizonColor: { value: CLEAR_HORIZON.clone() },
    uZenithColor: { value: CLEAR_ZENITH.clone() },
    uMistColor: { value: MIST_TINT.clone() },
    uCloudLight: { value: CLOUD_LIGHT.clone() },
    uCloudShade: { value: CLOUD_SHADE_CLEAR.clone() },
    uSeaDeep: { value: SEA_DEEP.clone() },
  };

  let time = 0;
  let initialised = false;
  const tmp = new THREE.Color();

  const sampleCloud = (x: number, z: number, cover: number): number => {
    const ox = uniforms.uCloudOffset.value.x;
    const oz = uniforms.uCloudOffset.value.y;
    const px = (x + ox) * CLOUD_SCALE;
    const py = (z + oz) * CLOUD_SCALE;
    const warp = noise2(px * 0.55 + time * 0.006, py * 0.55 - time * 0.004);
    const n = fbm(px + warp * 0.9, py + warp * 0.6 + time * 0.0025);
    const thr = 0.7 + (0.34 - 0.7) * cover;
    return smoothstep(thr, thr + 0.2, n);
  };

  const state: AtmosphereState = {
    uniforms,
    cloudCover: 0.4,
    sunOcclusion: 0,
    gust: 1,
    wind: 0.3,
    windDir: uniforms.uWindDir.value,
    update(dt, settings, sunDir, focus) {
      time += dt;
      const u = uniforms;
      u.uTime.value = time;
      u.uSunDir.value.copy(sunDir).normalize();

      // 风：风向缓慢摆动，风力叠加两组低频阵风
      const windAngle = 2.53 + Math.sin(time * 0.013) * 0.42 + Math.sin(time * 0.031 + 1.7) * 0.16;
      state.windDir.set(Math.cos(windAngle), Math.sin(windAngle));
      state.gust = 0.82 + 0.26 * Math.sin(time * 0.37) * Math.sin(time * 0.113 + 0.6) + 0.12 * Math.sin(time * 1.3);
      state.wind = Math.min(1, settings.windStrength * state.gust);

      const cloudSpeed = 1.1 + settings.windStrength * 5.5;
      u.uCloudOffset.value.addScaledVector(state.windDir, cloudSpeed * dt);
      if (Math.abs(u.uCloudOffset.value.x) > CLOUD_OFFSET_WRAP) u.uCloudOffset.value.x %= CLOUD_OFFSET_WRAP;
      if (Math.abs(u.uCloudOffset.value.y) > CLOUD_OFFSET_WRAP) u.uCloudOffset.value.y %= CLOUD_OFFSET_WRAP;
      u.uWaveOffset.value.addScaledVector(state.windDir, (0.12 + state.wind * 0.42) * dt);
      if (Math.abs(u.uWaveOffset.value.x) > 900) u.uWaveOffset.value.x %= 900;
      if (Math.abs(u.uWaveOffset.value.y) > 900) u.uWaveOffset.value.y %= 900;

      // 云量：随雨/雾抬升，并叠加数分钟周期的自然阴晴变化
      const rain = settings.rainIntensity;
      const fog = settings.fogIntensity;
      const naturalDrift = 0.13 * Math.sin(time * 0.019) + 0.07 * Math.sin(time * 0.047 + 1.3);
      const targetCover = Math.min(0.97, Math.max(0.06, 0.2 + rain * 0.62 + fog * 0.1 + naturalDrift));
      const coverK = initialised ? 1 - Math.exp(-dt * 0.6) : 1;
      state.cloudCover += (targetCover - state.cloudCover) * coverK;
      u.uCloudCover.value = state.cloudCover;
      u.uRain.value += (rain - u.uRain.value) * (initialised ? 1 - Math.exp(-dt * 2.5) : 1);
      u.uFog.value += (fog - u.uFog.value) * (initialised ? 1 - Math.exp(-dt * 2.5) : 1);
      u.uLight.value = settings.lightIntensity;

      // 天色：晴 -> 阴 -> 雨 三段混合
      const grey = smoothstep(0.25, 0.85, state.cloudCover);
      const wet = smoothstep(0.15, 0.9, u.uRain.value);
      u.uHorizonColor.value.copy(CLEAR_HORIZON).lerp(GREY_HORIZON, grey).lerp(RAIN_HORIZON, wet);
      u.uZenithColor.value.copy(CLEAR_ZENITH).lerp(GREY_ZENITH, grey).lerp(RAIN_ZENITH, wet);
      const dim = 0.72 + 0.28 * Math.min(1, settings.lightIntensity);
      u.uHorizonColor.value.multiplyScalar(dim + (1 - dim) * 0.5);
      u.uZenithColor.value.multiplyScalar(dim);
      u.uMistColor.value.copy(u.uHorizonColor.value).lerp(MIST_TINT, 0.45 + fog * 0.25);
      u.uCloudShade.value.copy(CLOUD_SHADE_CLEAR).lerp(CLOUD_SHADE_RAIN, wet);
      tmp.copy(CLOUD_LIGHT).multiplyScalar(0.86 + 0.14 * Math.min(1, settings.lightIntensity));
      u.uCloudLight.value.copy(tmp);
      u.uSeaDeep.value.copy(SEA_DEEP).lerp(RAIN_ZENITH, wet * 0.35);

      // 遮日：沿太阳方向把焦点投影到云层上采样
      const sy = Math.max(sunDir.y, 0.2);
      const occ = sampleCloud(
        focus.x + (sunDir.x / sy) * CLOUD_HEIGHT,
        focus.z + (sunDir.z / sy) * CLOUD_HEIGHT,
        state.cloudCover,
      );
      state.sunOcclusion += (occ - state.sunOcclusion) * (initialised ? 1 - Math.exp(-dt * 1.4) : 1);
      initialised = true;
    },
  };
  return state;
}

export interface SongSkyDome {
  mesh: THREE.Mesh;
  update(camera: THREE.Camera): void;
  dispose(): void;
}

/**
 * 宋画绢本天穹：暖绢地平 -> 淡青天顶、随风漂移并缓慢聚散的淡墨勾边云、
 * 云后日晕与银边、地平线远山淡影与雾带。
 */
export function createSongSkyDome(atmosphere: AtmosphereState): SongSkyDome {
  const geo = new THREE.SphereGeometry(480, 48, 24);
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...atmosphere.uniforms },
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${ATMOSPHERE_GLSL}
      varying vec3 vWorldPos;

      float ridge(float a, float seed, float amp, float baseH) {
        float h = sin(a * 3.0 + seed) * 0.45
                + sin(a * 7.0 - seed * 1.7) * 0.28
                + sin(a * 13.0 + seed * 2.3) * 0.14
                + cos(a * 21.0 - seed * 0.9) * 0.06;
        return baseH + h * amp;
      }

      void main() {
        vec3 dir = normalize(vWorldPos - cameraPosition);
        float elev = dir.y;
        float azim = atan(dir.z, dir.x);

        float up = smoothstep(0.0, 0.45, max(elev, 0.0));
        vec3 sky = mix(uHorizonColor, uZenithColor, up);

        float sd = max(dot(dir, uSunDir), 0.0);
        float clearSky = 1.0 - uCloudCover * 0.75;
        sky += vec3(1.0, 0.9, 0.7) * (pow(sd, 5.0) * 0.1 + pow(sd, 42.0) * 0.2) * clearSky * uLight;
        float disc = smoothstep(0.9988, 0.9994, sd);

        float cloudAmt = 0.0;
        if (elev > 0.004) {
          float t = (${CLOUD_HEIGHT.toFixed(1)} - cameraPosition.y) / elev;
          vec2 hit = cameraPosition.xz + dir.xz * t;
          vec2 c = cloudField(hit);
          vec2 cs = cloudField(hit + uSunDir.xz * 7.0);
          float fade = smoothstep(0.012, 0.16, elev);
          cloudAmt = c.x * fade;
          float belly = clamp(c.x * 0.55 + cs.x * 0.6, 0.0, 1.0) * (0.5 + uRain * 0.5);
          vec3 cloudCol = mix(uCloudLight, uCloudShade, belly);
          cloudCol += vec3(1.0, 0.93, 0.78) * pow(sd, 7.0) * (1.0 - cs.x) * 0.22 * uLight;
          sky = mix(sky, cloudCol, cloudAmt * 0.94);
          // 淡墨勾云：沿云边阈值描一道细线，远处随透视淡出
          float fw = fwidth(c.y) * 1.4 + 0.003;
          float edge = 1.0 - smoothstep(0.0, fw, abs(c.y - 0.035));
          sky = mix(sky, vec3(0.30, 0.34, 0.34), edge * fade * 0.34 * (1.0 - uRain * 0.4));
        }

        float sunMask = smoothstep(0.32, 0.62, uLight);
        sky = mix(sky, vec3(1.0, 0.94, 0.84), disc * clearSky * (1.0 - cloudAmt) * sunMask);

        // 远山三叠（远山淡影），随天色从晨青、暮紫到夜墨自然过渡
        float mFar = ridge(azim, 1.2, 0.05, 0.05);
        float mMid = ridge(azim, 3.8, 0.036, 0.03);
        float mNear = ridge(azim, 6.1, 0.026, 0.013);
        float baseMist = smoothstep(-0.01, 0.04, elev);
        float mountainVis = 1.0 - uFog * 0.6;
        vec3 mountainInk = mix(uZenithColor, uSeaDeep, 0.48) * 0.82;
        vec3 inkFar = mix(uHorizonColor, mountainInk, 0.42);
        vec3 inkMid = mix(uHorizonColor, mountainInk * 0.86, 0.56);
        vec3 inkNear = mix(uHorizonColor, mountainInk * 0.72, 0.66);
        sky = mix(sky, inkFar, smoothstep(mFar + 0.006, mFar - 0.004, elev) * baseMist * 0.5 * mountainVis);
        sky = mix(sky, inkMid, smoothstep(mMid + 0.005, mMid - 0.004, elev) * baseMist * 0.6 * mountainVis);
        sky = mix(sky, inkNear, smoothstep(mNear + 0.004, mNear - 0.003, elev) * baseMist * 0.58 * mountainVis);

        // 地平雾带与地平线下的远海
        float below = smoothstep(0.0, -0.08, elev);
        sky = mix(sky, mix(uMistColor, uSeaDeep, 0.35), below);
        float band = 1.0 - smoothstep(0.0, 0.022 + uFog * 0.12, abs(elev));
        sky = mix(sky, uMistColor, band * (0.4 + uFog * 0.5));

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'song-sky-dome';
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return {
    mesh,
    update(camera) {
      mesh.position.copy(camera.position);
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}
