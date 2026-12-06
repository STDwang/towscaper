import * as THREE from 'three';
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';

/**
 * T1.1 电影级青灰烟雨分区调色 + 梅红色相保护 + 轻暗角 + 细胶片颗粒 Shader（运行于 OutputPass sRGB 空间）
 */
export const CineGradeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uResolution: { value: new THREE.Vector2(1920, 1080) },
    uVignetteStrength: { value: 0.14 },
    uGrainStrength: { value: 0.016 },
    uShadowCoolBoost: { value: 0.12 },
    uMidDesat: { value: 0.08 },
    uTealGradeStrength: { value: 0.14 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uVignetteStrength;
    uniform float uGrainStrength;
    uniform float uShadowCoolBoost;
    uniform float uMidDesat;
    uniform float uTealGradeStrength;
    varying vec2 vUv;

    vec3 rgb2hsv(vec3 c) {
      vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
      vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
      vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
      float d = q.x - min(q.w, q.y);
      float e = 1.0e-5;
      return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
    }

    vec3 hsv2rgb(vec3 c) {
      vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
      vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
      return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
    }

    // 确定性蓝噪近似细胶片颗粒（基于像素坐标，保证确定性采样可复现）
    float filmGrain(vec2 px) {
      vec3 p3 = fract(vec3(px.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z) - 0.5;
    }

    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 col = clamp(tex.rgb, 0.0, 1.0);

      // 1. 计算亮度与梅红色相保护遮罩（保护 320°~20° 区间红梅，不压灰、不偏青）
      float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
      vec3 hsv = rgb2hsv(col);
      float hueDeg = hsv.x * 360.0;
      float plumDist = min(abs(hueDeg - 352.0), min(abs(hueDeg + 8.0), abs(hueDeg - 368.0)));
      float plumMask = (1.0 - smoothstep(14.0, 32.0, plumDist))
                     * smoothstep(0.16, 0.34, hsv.y)
                     * smoothstep(0.12, 0.28, hsv.z);

      // 2. 抑制意外暖橙杂色（白昼烟雨无灯火：压低 22°~55° 暖黄橙饱和度，避开梅红）
      float warmDist = abs(hueDeg - 38.0);
      float warmMask = (1.0 - smoothstep(12.0, 24.0, warmDist)) * (1.0 - plumMask);

      // 3. 分区权重：暗部 / 中间调 / 亮雾高光
      float shadowW = 1.0 - smoothstep(0.04, 0.42, lum);
      float midW = smoothstep(0.08, 0.34, lum) * (1.0 - smoothstep(0.55, 0.88, lum));
      float highW = smoothstep(0.58, 0.96, lum);

      // 4. 青灰烟雨三段式定调（对照锁定色板 #10181B / #1F3237 / #35525A / #557A80 / #86A9AC / #B7CFCF）
      // 阴天胶片轻对比压实中暗部，避免整屏发灰发飘
      vec3 baseCol = pow(max(col, vec3(0.0001)), vec3(1.14));

      // 暗部适度推青冷（抬升 G/B、微压 R，避免发棕发脏，控制 shadow_cool 落在 0.012~0.10）
      vec3 shadowTeal = vec3(0.055, 0.082, 0.090);
      vec3 graded = mix(baseCol, baseCol * vec3(0.95, 1.00, 1.02) + shadowTeal * 0.03, shadowW * uShadowCoolBoost * (1.0 - plumMask * 0.85));

      // 中间调：克制偏青与微减饱和，使整体青色调明确而不脏、不灰平
      vec3 midTealTarget = vec3(0.26, 0.36, 0.38);
      vec3 midColor = mix(graded, mix(graded, midTealTarget, 0.12) * vec3(0.96, 1.005, 1.015), midW * uTealGradeStrength * (1.0 - plumMask));
      float midLum = dot(midColor, vec3(0.2126, 0.7152, 0.0722));
      graded = mix(midColor, vec3(midLum), midW * uMidDesat * (1.0 - plumMask));

      // 亮雾高光柔和压缩至亮雾青灰（#B7CFCF 上限，杜绝纯白过曝）
      vec3 brightMist = vec3(0.71, 0.80, 0.81);
      graded = mix(graded, min(graded, brightMist) * 0.96 + brightMist * 0.04, highW * 0.40 * (1.0 - plumMask * 0.7));

      // 压制非梅红暖橙色偏
      if (warmMask > 0.001) {
        vec3 wHsv = rgb2hsv(graded);
        wHsv.y *= mix(1.0, 0.45, warmMask);
        graded = hsv2rgb(wHsv);
      }

      // 5. 整体青绿饱和度微调与荧光上限安全阀（绝不产生 neon_pct）
      vec3 finalHsv = rgb2hsv(clamp(graded, 0.0, 1.0));
      // 针对低饱和灰白区域轻轻注入青灰水汽色相，保留梅红原色
      float cyanSatBoost = (1.0 - plumMask) * smoothstep(0.02, 0.18, finalHsv.z) * (1.0 - smoothstep(0.26, 0.42, finalHsv.y));
      finalHsv.y = clamp(finalHsv.y + cyanSatBoost * 0.05, 0.0, 0.74);
      if (finalHsv.y > 0.74 && finalHsv.z > 0.78) {
        finalHsv.y = 0.74;
      }
      graded = hsv2rgb(finalHsv);

      // 暗部黑位保护：抬高最暗处至 #10181B 青墨底，避免 crush_pct 死黑
      graded = max(graded, vec3(0.026, 0.042, 0.048));

      // 6. 轻暗角（四角亮度下降 <= 0.18，柔和青灰框景）
      vec2 centered = (vUv - 0.5) * vec2(1.12, 1.04);
      float vig = smoothstep(0.45, 0.98, length(centered));
      graded *= 1.0 - vig * uVignetteStrength;

      // 7. 细胶片颗粒（中间调略明显、暗部和亮部衰减）
      float g = filmGrain(gl_FragCoord.xy);
      float grainEnv = smoothstep(0.04, 0.25, lum) * (1.0 - smoothstep(0.75, 0.96, lum));
      graded += g * uGrainStrength * (0.45 + 0.55 * grainEnv);

      gl_FragColor = vec4(clamp(graded, 0.0, 1.0), tex.a);
    }
  `,
};

export interface CinePostPipeline {
  readonly composer: EffectComposer;
  readonly gtaoPass: GTAOPass;
  readonly bokehPass: BokehPass;
  readonly bloomPass: UnrealBloomPass;
  readonly gradePass: ShaderPass;
  readonly smaaPass: SMAAPass;
  /** 指定不参与 GTAO/Bokeh 深度 GBuffer 计算的透明大气对象（防止雾片/雨丝产生阴影或深度误虚化） */
  readonly setGtaoIgnoreObjects: (objects: THREE.Object3D[]) => void;
  readonly setDepthOfField: (params: {
    enabled: boolean;
    focus?: number;
    aperture?: number;
    maxblur?: number;
  }) => void;
  readonly render: () => void;
  readonly setSize: (width: number, height: number) => void;
  readonly dispose: () => void;
}

export interface CinePostOptions {
  /** 是否为软件 WebGL（软件渲染自动降级 MSAA 采样数并降低 GTAO 采样以避免 WebGL 警告） */
  isSoftwareGl?: boolean;
}

/**
 * 创建 T1.1 游览模式电影级后处理管线（Three.js 0.187 兼容）：
 * 4x MSAA HalfFloat RenderTarget -> RenderPass -> GTAOPass（接触阴影）
 * -> UnrealBloomPass（高阈值低强度天光柔晕）-> OutputPass（AgX ToneMapping + sRGB）
 * -> CineGradePass（青灰烟雨分区调色/梅红保护/轻暗角/细胶片颗粒）-> SMAAPass（抗锯齿）
 */
export function createCinePostPipeline(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  options?: CinePostOptions,
): CinePostPipeline {
  const isSoftwareGl = options?.isSoftwareGl ?? false;
  const maxSamples = renderer.capabilities.maxSamples ?? 0;
  const samples = isSoftwareGl ? 0 : Math.min(4, maxSamples);

  const renderTarget = new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    samples,
  });

  const composer = new EffectComposer(renderer, renderTarget);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(width, height);

  // 1. 场景主渲染 Pass（线性 HDR + 4x MSAA）
  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  // 2. 接触阴影 GTAOPass（檐下、墙根、枝杈交接处）
  const gtaoPass = new GTAOPass(scene, camera, width, height);
  gtaoPass.output = GTAOPass.OUTPUT.Default;
  gtaoPass.blendIntensity = 0.72;
  gtaoPass.updateGtaoMaterial({
    radius: 0.42,
    distanceExponent: 1.5,
    thickness: 0.9,
    distanceFallOff: 1.0,
    scale: 1.0,
    samples: isSoftwareGl ? 8 : 16,
  });
  gtaoPass.updatePdMaterial({
    lumaPhi: 10,
    depthPhi: 2,
    normalPhi: 3,
    radius: 4,
    radiusExponent: 1,
    rings: 2,
    samples: isSoftwareGl ? 8 : 16,
  });

  // 包装 GTAOPass.render：在渲染 GBuffer 时临时隐藏透明大气层（雾片、远景剪影、雨丝），避免空气中出现矩形 AO 阴影
  let gtaoIgnoreList: THREE.Object3D[] = [];
  const origGtaoRender = gtaoPass.render.bind(gtaoPass);
  gtaoPass.render = (ren, writeBuffer, readBuffer, deltaTime, maskActive) => {
    const saved: Array<{ obj: THREE.Object3D; vis: boolean }> = [];
    for (let i = 0; i < gtaoIgnoreList.length; i++) {
      const obj = gtaoIgnoreList[i];
      saved.push({ obj, vis: obj.visible });
      obj.visible = false;
    }
    try {
      origGtaoRender(ren, writeBuffer, readBuffer, deltaTime, maskActive);
    } finally {
      for (let i = 0; i < saved.length; i++) {
        saved[i].obj.visible = saved[i].vis;
      }
    }
  };
  composer.addPass(gtaoPass);

  // 2.5 物理浅景深 BokehPass（默认关闭，按镜头原型开启；同样隔离透明雾片/雨丝防止污染深度）
  const bokehPass = new BokehPass(scene, camera, {
    focus: 4.9,
    aperture: 0.0005,
    maxblur: 0.0085,
  });
  bokehPass.enabled = false;
  const origBokehRender = bokehPass.render.bind(bokehPass);
  bokehPass.render = (ren, writeBuffer, readBuffer, deltaTime, maskActive) => {
    const saved: Array<{ obj: THREE.Object3D; vis: boolean }> = [];
    for (let i = 0; i < gtaoIgnoreList.length; i++) {
      const obj = gtaoIgnoreList[i];
      saved.push({ obj, vis: obj.visible });
      obj.visible = false;
    }
    try {
      origBokehRender(ren, writeBuffer, readBuffer, deltaTime, maskActive);
    } finally {
      for (let i = 0; i < saved.length; i++) {
        saved[i].obj.visible = saved[i].vis;
      }
    }
  };
  composer.addPass(bokehPass);

  // 3. 高阈值低强度天光柔晕 Bloom（不让墙面发光）
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.12, 0.65, 0.92);
  composer.addPass(bloomPass);

  // 4. AgX ToneMapping + Linear->sRGB 输出
  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  // 5. 青灰烟雨分区调色 + 梅红色相保护 + 轻暗角 + 细胶片颗粒
  const gradePass = new ShaderPass(CineGradeShader);
  gradePass.uniforms.uResolution.value.set(width, height);
  composer.addPass(gradePass);

  // 6. 末端 SMAA 抗锯齿（保住细梅枝与瓦垄线条）
  const smaaPass = new SMAAPass();
  composer.addPass(smaaPass);

  return {
    composer,
    gtaoPass,
    bokehPass,
    bloomPass,
    gradePass,
    smaaPass,
    setGtaoIgnoreObjects: (objects: THREE.Object3D[]) => {
      gtaoIgnoreList = objects;
    },
    setDepthOfField: (params) => {
      bokehPass.enabled = params.enabled && !isSoftwareGl;
      const u = bokehPass.uniforms as Record<string, { value: number }>;
      if (params.focus !== undefined && u.focus) u.focus.value = params.focus;
      if (params.aperture !== undefined && u.aperture) u.aperture.value = params.aperture;
      if (params.maxblur !== undefined && u.maxblur) u.maxblur.value = params.maxblur;
    },
    render: () => {
      composer.render();
    },
    setSize: (w: number, h: number) => {
      composer.setSize(w, h);
      gradePass.uniforms.uResolution.value.set(w, h);
    },
    dispose: () => {
      gtaoPass.dispose();
      bokehPass.dispose();
      bloomPass.dispose();
      gradePass.dispose();
      smaaPass.dispose();
      outputPass.dispose();
      composer.dispose();
      renderTarget.dispose();
    },
  };
}
