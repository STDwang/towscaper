import * as THREE from 'three';
import { MIST_FOG_COLOR, MIST_FOG_DENSITY } from './fogLayers';

export interface CineWaterSystem {
  readonly mesh: THREE.Mesh;
  readonly setVisible: (visible: boolean) => void;
  readonly setRipplesEnabled: (enabled: boolean) => void;
  readonly isRipplesEnabled: () => boolean;
  readonly setFogDensity: (density: number) => void;
  /** 根据玩家已占用的水线建筑脚印中心点更新岸线深色湿痕距离场 */
  readonly updateShoreMask: (footprints: Array<{ x: number; z: number }>) => void;
  readonly update: (elapsedTime: number) => void;
  /** 每帧主渲染前调用：更新半分辨率平面反射贴图 */
  readonly renderReflection: (
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    extraHide?: THREE.Object3D[],
  ) => void;
  readonly setSize: (width: number, height: number) => void;
  readonly dispose: () => void;
}

const SHORE_TEX_SIZE = 128;
const SHORE_WORLD_HALF = 18.0; // 覆盖 [-18, 18] 世界坐标
const SHORE_MAX_DIST = 2.4; // 超过此距离视为开阔水面

/**
 * 构建 128×128 岸线距离场 DataTexture（R 通道 0=紧贴建筑岸线，255=开阔水面）
 */
function createShoreDistanceTexture(): {
  texture: THREE.DataTexture;
  data: Uint8Array;
  update: (footprints: Array<{ x: number; z: number }>) => void;
} {
  const data = new Uint8Array(SHORE_TEX_SIZE * SHORE_TEX_SIZE * 4);
  data.fill(255);
  const texture = new THREE.DataTexture(data, SHORE_TEX_SIZE, SHORE_TEX_SIZE, THREE.RGBAFormat);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;

  const update = (footprints: Array<{ x: number; z: number }>): void => {
    if (footprints.length === 0) {
      data.fill(255);
      texture.needsUpdate = true;
      return;
    }

    const step = (SHORE_WORLD_HALF * 2) / (SHORE_TEX_SIZE - 1);
    for (let j = 0; j < SHORE_TEX_SIZE; j++) {
      const wz = -SHORE_WORLD_HALF + j * step;
      for (let i = 0; i < SHORE_TEX_SIZE; i++) {
        const wx = -SHORE_WORLD_HALF + i * step;
        let minD2 = SHORE_MAX_DIST * SHORE_MAX_DIST;
        for (let k = 0; k < footprints.length; k++) {
          const dx = wx - footprints[k].x;
          const dz = wz - footprints[k].z;
          const d2 = dx * dx + dz * dz;
          if (d2 < minD2) minD2 = d2;
        }
        // 建筑单格半径约 0.52，减去该半径得到离驳岸边缘的近似距离
        const edgeDist = Math.max(0, Math.sqrt(minD2) - 0.52);
        const norm = Math.min(1, edgeDist / (SHORE_MAX_DIST - 0.52));
        const v = Math.round(norm * 255);
        const idx = (j * SHORE_TEX_SIZE + i) * 4;
        data[idx] = v;
        data[idx + 1] = v;
        data[idx + 2] = v;
        data[idx + 3] = 255;
      }
    }
    texture.needsUpdate = true;
  };

  return { texture, data, update };
}

/**
 * 创建 T1.3 游览模式平面反射水面系统：
 * - 半分辨率平面反射 RenderTarget + 斜投影近平面裁剪（替代旧版镜像模型）
 * - Schlick Fresnel 视角反射权重 + 5 点柔化倒影采样
 * - 解析导数多向微浪 + 雨滴瞬态涟漪法线扰动（支持 ripples 意象开关）
 * - fwidth / 视距像素足迹抗摩尔纹衰减（防远景闪噪）
 * - 岸线深色湿痕 + 远处无缝融进雾色 #86A9AC
 */
export function createCineWater(width: number, height: number): CineWaterSystem {
  const rw = Math.max(256, Math.floor(width * 0.5));
  const rh = Math.max(256, Math.floor(height * 0.5));

  const renderTarget = new THREE.WebGLRenderTarget(rw, rh, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    stencilBuffer: false,
  });

  const shore = createShoreDistanceTexture();
  const textureMatrix = new THREE.Matrix4();

  const uniforms = {
    tReflection: { value: renderTarget.texture },
    tShoreMap: { value: shore.texture },
    uTextureMatrix: { value: textureMatrix },
    uTime: { value: 0 },
    uRipplesEnabled: { value: 1.0 },
    uFogColor: { value: MIST_FOG_COLOR.clone() },
    uFogDensity: { value: MIST_FOG_DENSITY },
    uShallowColor: { value: new THREE.Color('#132B32') },
    uDeepColor: { value: new THREE.Color('#214048') },
    uWetShoreColor: { value: new THREE.Color('#0B181C') },
    uShoreHalfExtent: { value: SHORE_WORLD_HALF },
    uTexelSize: { value: new THREE.Vector2(1 / rw, 1 / rh) },
  };

  // 大圆盘水面（半径 92），配合远景雾色消融彻底消除水天硬切线
  const geo = new THREE.CircleGeometry(92, 96);
  geo.rotateX(-Math.PI / 2);

  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: true,
    fog: false,
    vertexShader: /* glsl */ `
      uniform mat4 uTextureMatrix;
      varying vec4 vReflectUv;
      varying vec3 vWorldPos;
      varying float vViewDepth;

      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vReflectUv = uTextureMatrix * vec4(position, 1.0);
        vec4 mv = viewMatrix * wp;
        vViewDepth = -mv.z;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D tReflection;
      uniform sampler2D tShoreMap;
      uniform float uTime;
      uniform float uRipplesEnabled;
      uniform vec3 uFogColor;
      uniform float uFogDensity;
      uniform vec3 uShallowColor;
      uniform vec3 uDeepColor;
      uniform vec3 uWetShoreColor;
      uniform float uShoreHalfExtent;
      uniform vec2 uTexelSize;

      varying vec4 vReflectUv;
      varying vec3 vWorldPos;
      varying float vViewDepth;

      float hash21(vec2 p) {
        p = fract(p * vec2(127.1, 311.7));
        p += dot(p, p + 19.19);
        return fract(p.x * p.y);
      }

      vec2 hash22(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.xx + p3.yz) * p3.zy);
      }

      // 4 组多向微浪解析偏导（dh/dx, dh/dz）
      vec2 analyticWaveGrad(vec2 p, float t) {
        vec2 g = vec2(0.0);
        vec2 d1 = normalize(vec2(0.82, 0.57));
        vec2 d2 = normalize(vec2(-0.64, 0.77));
        vec2 d3 = normalize(vec2(0.35, -0.94));
        vec2 d4 = normalize(vec2(-0.91, -0.41));

        g += d1 * cos(dot(p, d1) * 1.65 + t * 1.15) * (1.65 * 0.011);
        g += d2 * cos(dot(p, d2) * 2.45 - t * 1.42) * (2.45 * 0.008);
        g += d3 * cos(dot(p, d3) * 3.80 + t * 1.85) * (3.80 * 0.005);
        g += d4 * cos(dot(p, d4) * 5.20 - t * 2.10) * (5.20 * 0.0032);
        return g;
      }

      // 雨滴瞬态涟漪解析径向导数 + 波环高光强度（多尺度哈希网格）
      vec3 rainRippleLayer(vec2 p, float t, float cellSize, float speed) {
        vec2 gp = p / cellSize;
        vec2 cell = floor(gp);
        vec2 f = fract(gp);
        vec2 grad = vec2(0.0);
        float ringGlow = 0.0;

        for (int dy = -1; dy <= 1; dy++) {
          for (int dx = -1; dx <= 1; dx++) {
            vec2 nb = cell + vec2(float(dx), float(dy));
            vec2 rnd = hash22(nb);
            // 稀疏分布：不是每个网格都有雨滴，避免棋盘感
            if (rnd.x < 0.24) continue;
            float period = 1.15 + rnd.x * 0.85;
            float phase = fract(t * speed / period + rnd.y);
            // 仅在生命周期前 78% 扩散并衰减
            float life = smoothstep(0.0, 0.08, phase) * (1.0 - smoothstep(0.30, 0.78, phase));
            if (life <= 0.001) continue;

            vec2 center = vec2(float(dx), float(dy)) + 0.20 + rnd * 0.60;
            vec2 delta = f - center;
            float dist = length(delta);
            float radius = phase * 0.56;
            float diff = dist - radius;
            // 细腻同心涟漪（细雨点尺寸，保留清晰水波反光）
            float env = exp(-diff * diff * 92.0) * life;
            float wave = sin(diff * 36.0);
            float dWave = cos(diff * 36.0) * 36.0 * env;
            vec2 dir = delta / max(dist, 0.001);
            grad += dir * dWave * 0.0044;
            ringGlow += max(wave, 0.0) * env * 0.82;
          }
        }
        return vec3(grad, ringGlow);
      }

      void main() {
        vec2 wp = vWorldPos.xz;
        float worldDist = length(wp);
        vec3 viewVec = cameraPosition - vWorldPos;
        float camDist = length(viewVec);
        vec3 V = viewVec / max(camDist, 0.0001);

        // 1. fwidth + 视距像素足迹抗摩尔纹衰减（杜绝远景闪噪与条纹）
        float pxFootprint = length(fwidth(wp));
        float footprint = max(pxFootprint, camDist * 0.0032);
        float aaWave = 1.0 / (1.0 + footprint * 12.0);
        float aaRipple = 1.0 / (1.0 + footprint * 6.5);

        // 2. 解析多向微浪 + 雨滴瞬态涟漪法线
        vec2 grad = analyticWaveGrad(wp, uTime) * aaWave;
        float rippleHighlight = 0.0;
        if (uRipplesEnabled > 0.5) {
          vec3 r1 = rainRippleLayer(wp, uTime, 0.96, 1.15);
          vec3 r2 = rainRippleLayer(wp + vec2(4.7, -3.1), uTime + 0.43, 0.68, 1.38);
          grad += (r1.xy + r2.xy * 0.85) * aaRipple;
          rippleHighlight = clamp((r1.z + r2.z * 0.82) * aaRipple, 0.0, 1.0);
        }

        vec3 N = normalize(vec3(-grad.x, 1.0, -grad.y));

        // 3. 岸线距离场采样与深色湿痕
        vec2 shoreUv = wp / (uShoreHalfExtent * 2.0) + 0.5;
        float inShoreBounds = step(0.0, shoreUv.x) * step(shoreUv.x, 1.0)
                            * step(0.0, shoreUv.y) * step(shoreUv.y, 1.0);
        float shoreDist = mix(1.0, texture2D(tShoreMap, clamp(shoreUv, 0.0, 1.0)).r, inShoreBounds);
        float wetBand = 1.0 - smoothstep(0.02, 0.46, shoreDist);

        // 4. 半分辨率平面反射采样（法线微扰 + 5 点雾感柔化）
        vec2 baseReflUv = vReflectUv.xy / max(vReflectUv.w, 0.0001);
        float distortScale = mix(0.028, 0.012, clamp(camDist / 32.0, 0.0, 1.0));
        vec2 reflUv = clamp(baseReflUv + N.xz * distortScale, vec2(0.003), vec2(0.997));

        vec2 blurStep = uTexelSize * (1.35 + clamp(camDist * 0.06, 0.0, 1.8));
        vec3 reflCol = texture2D(tReflection, reflUv).rgb * 0.40;
        reflCol += texture2D(tReflection, clamp(reflUv + vec2(blurStep.x, 0.0), 0.002, 0.998)).rgb * 0.15;
        reflCol += texture2D(tReflection, clamp(reflUv - vec2(blurStep.x, 0.0), 0.002, 0.998)).rgb * 0.15;
        reflCol += texture2D(tReflection, clamp(reflUv + vec2(0.0, blurStep.y), 0.002, 0.998)).rgb * 0.15;
        reflCol += texture2D(tReflection, clamp(reflUv - vec2(0.0, blurStep.y), 0.002, 0.998)).rgb * 0.15;

        // 5. 深青绿水体底色 + Schlick Fresnel 视角反射权重
        float radial = smoothstep(2.5, 22.0, worldDist);
        vec3 waterBody = mix(uShallowColor, uDeepColor, radial);
        // 岸线一圈深色湿痕压暗，消除水与驳岸的硬切线
        waterBody = mix(waterBody, uWetShoreColor, wetBand * 0.72);

        float NoV = clamp(dot(N, V), 0.0, 1.0);
        float fresnel = 0.035 + 0.965 * pow(1.0 - NoV, 5.0);
        float reflWeight = mix(0.28, 0.80, fresnel) * (1.0 - wetBand * 0.30);

        // 柔和压暗倒影一档，贴合阴天深青暗水质感
        vec3 col = mix(waterBody, reflCol * 0.86, reflWeight);

        // 雨滴涟漪微弱天光水纹（冷青白，克制不荧光）
        vec3 rippleTint = mix(uFogColor * 1.02, vec3(0.66, 0.80, 0.82), 0.45);
        col = mix(col, rippleTint, rippleHighlight * 0.18 * (1.0 - smoothstep(16.0, 36.0, camDist)));

        // 6. 与 fogChunks.ts 同源的指数距离雾 + 贴水高度雾 + 远景无缝消融至 #86A9AC
        float dFog = 1.0 - exp(-uFogDensity * uFogDensity * vViewDepth * vViewDepth);
        float hFog = 1.0 - exp(-vViewDepth * uFogDensity * 2.2);
        float fogFactor = 1.0 - (1.0 - dFog) * (1.0 - hFog * 0.82);
        float horizonBlend = smoothstep(32.0, 74.0, worldDist);
        float finalFog = clamp(max(fogFactor, horizonBlend), 0.0, 1.0);
        col = mix(col, uFogColor, finalFog);

        float edgeAlpha = 1.0 - smoothstep(82.0, 92.0, worldDist);
        gl_FragColor = vec4(col, edgeAlpha);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'CinePlanarWater';
  mesh.position.y = 0;
  mesh.visible = false;
  mesh.renderOrder = 2;

  // 平面反射复用 scratch 对象（零 GC）
  const virtualCamera = new THREE.PerspectiveCamera();
  const reflectorWorldPosition = new THREE.Vector3();
  const cameraWorldPosition = new THREE.Vector3();
  const rotationMatrix = new THREE.Matrix4();
  const lookAtPosition = new THREE.Vector3();
  const clipPlane = new THREE.Plane();
  const view = new THREE.Vector3();
  const target = new THREE.Vector3();
  const q = new THREE.Vector4();
  const normal = new THREE.Vector3(0, 1, 0);
  const clipBias = 0.003;

  let ripplesEnabled = true;

  const renderReflection = (
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    extraHide?: THREE.Object3D[],
  ): void => {
    if (!mesh.visible) return;

    mesh.updateWorldMatrix(true, false);
    camera.updateMatrixWorld();

    reflectorWorldPosition.setFromMatrixPosition(mesh.matrixWorld);
    cameraWorldPosition.setFromMatrixPosition(camera.matrixWorld);

    // 相机在水下时不渲染反射
    if (cameraWorldPosition.y <= reflectorWorldPosition.y + 0.02) return;

    rotationMatrix.extractRotation(camera.matrixWorld);
    view.subVectors(reflectorWorldPosition, cameraWorldPosition);
    view.reflect(normal).negate();
    view.add(reflectorWorldPosition);

    lookAtPosition.set(0, 0, -1).applyMatrix4(rotationMatrix).add(cameraWorldPosition);
    target.subVectors(reflectorWorldPosition, lookAtPosition);
    target.reflect(normal).negate();
    target.add(reflectorWorldPosition);

    virtualCamera.position.copy(view);
    virtualCamera.up.set(0, 1, 0).applyMatrix4(rotationMatrix);
    virtualCamera.up.reflect(normal);
    virtualCamera.lookAt(target);
    virtualCamera.far = camera.far;
    virtualCamera.near = camera.near;
    virtualCamera.fov = camera.fov;
    virtualCamera.aspect = camera.aspect;
    virtualCamera.updateMatrixWorld();
    virtualCamera.projectionMatrix.copy(camera.projectionMatrix);

    // 更新纹理投影矩阵
    textureMatrix.set(
      0.5, 0.0, 0.0, 0.5,
      0.0, 0.5, 0.0, 0.5,
      0.0, 0.0, 0.5, 0.5,
      0.0, 0.0, 0.0, 1.0,
    );
    textureMatrix.multiply(virtualCamera.projectionMatrix);
    textureMatrix.multiply(virtualCamera.matrixWorldInverse);
    textureMatrix.multiply(mesh.matrixWorld);

    // 斜投影裁剪面（裁掉水面以下的几何体，防穿帮）
    clipPlane.setFromNormalAndCoplanarPoint(normal, reflectorWorldPosition);
    clipPlane.applyMatrix4(virtualCamera.matrixWorldInverse);
    const cp = new THREE.Vector4(
      clipPlane.normal.x,
      clipPlane.normal.y,
      clipPlane.normal.z,
      clipPlane.constant,
    );
    const proj = virtualCamera.projectionMatrix;
    q.x = (Math.sign(cp.x) + proj.elements[8]) / proj.elements[0];
    q.y = (Math.sign(cp.y) + proj.elements[9]) / proj.elements[5];
    q.z = -1.0;
    q.w = (1.0 + proj.elements[10]) / proj.elements[14];
    cp.multiplyScalar(2.0 / cp.dot(q));
    proj.elements[2] = cp.x;
    proj.elements[6] = cp.y;
    proj.elements[10] = cp.z + 1.0 - clipBias;
    proj.elements[14] = cp.w;

    // 临时隐藏水面自身与指定对象，关闭重复阴影更新
    const prevRenderTarget = renderer.getRenderTarget();
    const prevXr = renderer.xr.enabled;
    const prevShadowAuto = renderer.shadowMap.autoUpdate;

    mesh.visible = false;
    const hiddenStates: Array<{ obj: THREE.Object3D; prev: boolean }> = [];
    if (extraHide) {
      for (const obj of extraHide) {
        hiddenStates.push({ obj, prev: obj.visible });
        obj.visible = false;
      }
    }

    renderer.xr.enabled = false;
    renderer.shadowMap.autoUpdate = false;
    renderer.setRenderTarget(renderTarget);
    renderer.state.buffers.depth.setMask(true);
    renderer.clear();
    renderer.render(scene, virtualCamera);

    // 恢复渲染状态
    renderer.xr.enabled = prevXr;
    renderer.shadowMap.autoUpdate = prevShadowAuto;
    renderer.setRenderTarget(prevRenderTarget);
    mesh.visible = true;
    for (const h of hiddenStates) {
      h.obj.visible = h.prev;
    }
  };

  return {
    mesh,
    setVisible: (visible: boolean) => {
      mesh.visible = visible;
    },
    setRipplesEnabled: (enabled: boolean) => {
      ripplesEnabled = enabled;
      uniforms.uRipplesEnabled.value = enabled ? 1.0 : 0.0;
    },
    isRipplesEnabled: () => ripplesEnabled,
    setFogDensity: (density: number) => {
      uniforms.uFogDensity.value = density;
    },
    updateShoreMask: (footprints: Array<{ x: number; z: number }>) => {
      shore.update(footprints);
    },
    update: (elapsedTime: number) => {
      uniforms.uTime.value = elapsedTime;
    },
    renderReflection,
    setSize: (w: number, h: number) => {
      const nextW = Math.max(256, Math.floor(w * 0.5));
      const nextH = Math.max(256, Math.floor(h * 0.5));
      renderTarget.setSize(nextW, nextH);
      uniforms.uTexelSize.value.set(1 / nextW, 1 / nextH);
    },
    dispose: () => {
      renderTarget.dispose();
      shore.texture.dispose();
      geo.dispose();
      mat.dispose();
    },
  };
}
