import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import overcastHdriUrl from '../../../assets/hdri/overcast_soil_puresky_1k.hdr?url';

/** 锁定色板（对齐 docs/02 与 tools/art_gate/spec.json，雾色与天空底色严格同源 #86A9AC） */
export const OVERCAST_FOG_COLOR = new THREE.Color('#86A9AC');
export const OVERCAST_SKY_HORIZON = new THREE.Color('#86A9AC');
export const OVERCAST_SKY_ZENITH = new THREE.Color('#6C9094');
export const OVERCAST_FOG_DENSITY = 0.0125;

export interface OvercastLightingRig {
  /** 阴天光源与阴天天空穹顶容器（挂入 scene，仅 tour 模式可见） */
  readonly group: THREE.Group;
  /** CC0 HDRI 加载与 PMREM 预过滤完成的 Promise */
  readonly ready: Promise<void>;
  /** 获取当前已就绪的阴天 PMREM 环境贴图 */
  readonly getEnvironmentTexture: () => THREE.Texture;
  /** 是否有外部 CC0 HDRI 成功加载 */
  readonly isUsingExternalHdri: () => boolean;
  /** 切换进入 tour 阴天光照环境 */
  readonly enable: (scene: THREE.Scene) => void;
  /** 退出 tour 阴天光照环境（由调用方恢复 build 环境） */
  readonly disable: () => void;
  /** 释放 GPU 资源 */
  readonly dispose: () => void;
}

/**
 * 构建物理级程序化阴天天空场景并烘焙为 PMREM（作为 HDRI 加载前或离线时的确定性回退）
 */
function buildProceduralOvercastEnv(pmrem: THREE.PMREMGenerator): THREE.WebGLRenderTarget {
  const envScene = new THREE.Scene();
  const skyGeo = new THREE.SphereGeometry(20, 32, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vDir;
      void main() {
        float y = clamp(vDir.y, -1.0, 1.0);
        // 物理阴天亮度分布（CIE Overcast Sky 近似：天顶略亮，地平线柔和青灰，水面倒映偏深青）
        vec3 nadir = vec3(0.06, 0.13, 0.15);
        vec3 horizon = vec3(0.46, 0.62, 0.65);
        vec3 zenith = vec3(0.68, 0.80, 0.82);
        vec3 col = y >= 0.0
          ? mix(horizon, zenith, pow(y, 0.65))
          : mix(horizon * 0.65, nadir, smoothstep(0.0, -0.55, y));
        // 柔和的云层漫射高光带（无点状太阳、无暖色）
        float cloud = 0.06 * sin(vDir.x * 3.1 + 0.5) * cos(vDir.z * 2.7 - 0.3) * smoothstep(0.05, 0.7, y);
        col += vec3(cloud * 0.85, cloud, cloud * 1.02);
        gl_FragColor = vec4(max(col, vec3(0.01)), 1.0);
      }
    `,
  });
  const skyMesh = new THREE.Mesh(skyGeo, skyMat);
  envScene.add(skyMesh);
  const rt = pmrem.fromScene(envScene, 0.03);
  skyGeo.dispose();
  skyMat.dispose();
  return rt;
}

/**
 * 构建 tour 模式专用的无暖阳青灰阴天天空穹顶：
 * - 地平线严格绑定雾色，消除任何水天/天空球硬切线
 * - 远山与云层层次柔和压在青灰烟雨色板内，不出现纯白或暖阳晕
 */
function createOvercastSkyDome(): { mesh: THREE.Mesh; dispose: () => void } {
  const geo = new THREE.SphereGeometry(88, 36, 24);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uHorizon: { value: OVERCAST_SKY_HORIZON.clone() },
      uZenith: { value: OVERCAST_SKY_ZENITH.clone() },
      uFogColor: { value: OVERCAST_FOG_COLOR.clone() },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 uHorizon;
      uniform vec3 uZenith;
      uniform vec3 uFogColor;
      varying vec3 vDir;

      float ridge(float a, float seed, float amp, float baseH) {
        float h = sin(a * 3.0 + seed) * 0.45
                + sin(a * 7.0 - seed * 1.6) * 0.28
                + sin(a * 13.0 + seed * 2.2) * 0.14;
        return baseH + h * amp;
      }

      void main() {
        vec3 d = normalize(vDir);
        float elev = clamp(d.y, -0.25, 1.0);
        float azim = atan(d.z, d.x);

        // 阴天天穹渐变（青灰云幕，无暖阳、无纯白）
        float skyT = smoothstep(0.0, 0.68, max(elev, 0.0));
        vec3 col = mix(uHorizon, uZenith, skyT);

        // 柔和云层明暗起伏
        float cloud = sin(azim * 2.0 + elev * 5.0) * 0.5 + cos(azim * 5.0 - elev * 7.0) * 0.5;
        col += vec3(-0.015, 0.008, 0.012) * cloud * smoothstep(0.04, 0.45, elev);

        // 极淡的远山青灰剪影（被雾吸收，不抢主体）
        float mFar = ridge(azim, 1.4, 0.055, 0.085);
        float mNear = ridge(azim, 4.9, 0.035, 0.042);
        float baseFade = smoothstep(-0.01, 0.05, elev);
        float farMask = smoothstep(mFar + 0.012, mFar - 0.008, elev) * baseFade;
        float nearMask = smoothstep(mNear + 0.010, mNear - 0.006, elev) * baseFade;
        col = mix(col, uFogColor * 0.84, farMask * 0.42);
        col = mix(col, uFogColor * 0.74, nearMask * 0.36);

        // 地平线以下无缝融进雾色
        float below = smoothstep(0.02, -0.14, elev);
        col = mix(col, uFogColor * 0.88, below);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -10;
  return {
    mesh,
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}

/**
 * 创建 T1.1 白昼青灰烟雨阴天光照系统：
 * - 主光：Poly Haven CC0 阴天 HDRI（overcast_soil_puresky_1k.hdr）经 PMREM 预过滤的环境光
 * - 辅光：极柔弱冷青灰平行光，仅赋予屋面微妙方向感，禁止硬边阴影与任何暖色光源
 * - 漫射补光：青灰半球光，稳定暗部青冷基调
 */
export function createOvercastLightingRig(
  renderer: THREE.WebGLRenderer,
  isSoftwareGl: boolean,
): OvercastLightingRig {
  const group = new THREE.Group();
  group.name = 'OvercastLightingRig';
  group.visible = false;

  // 1. 极柔弱冷青灰平行辅光（无暖色、低对比、极软阴影）
  const fillDirLight = new THREE.DirectionalLight(0xc2d8dc, 0.48);
  fillDirLight.position.set(10, 19, 8);
  fillDirLight.castShadow = !isSoftwareGl;
  fillDirLight.shadow.mapSize.set(2048, 2048);
  fillDirLight.shadow.camera.near = 2;
  fillDirLight.shadow.camera.far = 48;
  const d = 10.5;
  fillDirLight.shadow.camera.left = -d;
  fillDirLight.shadow.camera.right = d;
  fillDirLight.shadow.camera.top = d;
  fillDirLight.shadow.camera.bottom = -d;
  fillDirLight.shadow.bias = -0.0006;
  fillDirLight.shadow.normalBias = 0.025;
  // 阴天软阴影半径拉大，消除硬边
  fillDirLight.shadow.radius = 6.0;
  group.add(fillDirLight);

  // 2. 柔和冷青灰半球漫射光（上天青灰、下水深青）
  const hemiLight = new THREE.HemisphereLight(0x98b7bc, 0x162a30, 0.36);
  hemiLight.position.set(0, 22, 0);
  group.add(hemiLight);

  // 3. 无暖阳阴天天空穹顶
  const skyDome = createOvercastSkyDome();
  group.add(skyDome.mesh);

  // 4. PMREM 环境贴图：先同步生成物理级阴天回退，再异步加载 Poly Haven CC0 HDRI 替换
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  let envRT: THREE.WebGLRenderTarget = buildProceduralOvercastEnv(pmrem);
  let usingExternalHdri = false;
  let activeScene: THREE.Scene | null = null;
  let disposed = false;

  const loader = new HDRLoader();
  const ready = new Promise<void>((resolve) => {
    loader.load(
      overcastHdriUrl,
      (hdrTex) => {
        if (disposed) {
          hdrTex.dispose();
          resolve();
          return;
        }
        hdrTex.mapping = THREE.EquirectangularReflectionMapping;
        const nextRT = pmrem.fromEquirectangular(hdrTex);
        hdrTex.dispose();

        const prevRT = envRT;
        envRT = nextRT;
        usingExternalHdri = true;
        prevRT.dispose();

        if (activeScene && group.visible) {
          activeScene.environment = envRT.texture;
        }
        resolve();
      },
      undefined,
      () => {
        // 加载失败时保留程序化物理阴天 PMREM，不抛未捕获错误
        resolve();
      },
    );
  });

  const enable = (scene: THREE.Scene): void => {
    activeScene = scene;
    group.visible = true;
    scene.environment = envRT.texture;
    scene.environmentIntensity = usingExternalHdri ? 0.48 : 0.58;
    if (scene.background instanceof THREE.Color) {
      scene.background.copy(OVERCAST_FOG_COLOR);
    } else {
      scene.background = OVERCAST_FOG_COLOR.clone();
    }
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.copy(OVERCAST_FOG_COLOR);
      scene.fog.density = OVERCAST_FOG_DENSITY;
    }
  };

  const disable = (): void => {
    group.visible = false;
    activeScene = null;
  };

  const dispose = (): void => {
    disposed = true;
    activeScene = null;
    envRT.dispose();
    pmrem.dispose();
    skyDome.dispose();
    fillDirLight.shadow.map?.dispose();
  };

  return {
    group,
    ready,
    getEnvironmentTexture: () => envRT.texture,
    isUsingExternalHdri: () => usingExternalHdri,
    enable,
    disable,
    dispose,
  };
}
