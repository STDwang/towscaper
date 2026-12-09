import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { miniatureDetailUniforms } from './buildMiniatureSkeleton';

/**
 * F1 界画三级墨线离屏 G-Buffer 着色器（docs/06 第 3.2 节）：
 * - RGB：视图空间法线编码 (n * 0.5 + 0.5)
 * - A  ：归一化物体类别 ID (uCategoryId / 16.0)，背景清屏为 0
 * - DepthTexture：硬件深度用于外轮廓与前后遮挡边界检测
 * - B6 同步：与矿物颜料着色器共用 uTime 与 aAnchor/aBirth 弹性落墨缩放，保证墨线与填色严丝合缝
 */
function createGBufferMaterial(categoryId: number, doubleSide: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uCategoryId: { value: categoryId / 16.0 },
      uTime: miniatureDetailUniforms.uTime,
      uWindStrength: miniatureDetailUniforms.uWindStrength,
      uWindDir: miniatureDetailUniforms.uWindDir,
      uRiverLanternGlow: miniatureDetailUniforms.uRiverLanternGlow,
    },
    vertexShader: /* glsl */ `
      attribute vec3 aAnchor;
      attribute vec2 aBirth;
      attribute float aEmission;
      attribute vec2 aMatInfo;
      uniform float uTime;
      uniform float uWindStrength;
      uniform vec2 uWindDir;
      uniform float uCategoryId;
      varying vec3 vViewNormal;
      varying float vCategoryId;
      varying float vEmission;
      varying float vSproutAlpha;

      float evalPlaceScale(float t) {
        if (t <= 0.0) return 0.85;
        if (t >= 0.28) return 1.0;
        if (t < 0.16) {
          float u = t / 0.16;
          float e = 1.0 - pow(1.0 - u, 2.2);
          return mix(0.85, 1.04, e);
        }
        float u = (t - 0.16) / 0.12;
        float e = u * u * (3.0 - 2.0 * u);
        return mix(1.04, 1.0, e);
      }

      float evalSproutScale(float t) {
        if (t <= 0.0) return 0.001;
        if (t >= 0.34) return 1.0;
        if (t < 0.20) {
          float u = t / 0.20;
          float e = 1.0 - pow(1.0 - u, 2.4);
          return mix(0.001, 1.08, e);
        }
        float u = (t - 0.20) / 0.14;
        float e = u * u * (3.0 - 2.0 * u);
        return mix(1.08, 1.0, e);
      }

      void main() {
        vec3 pos = position;
        vSproutAlpha = 1.0;
        if (aBirth.y > 3.5) {
          // S6 落块 0.5s 后生活小物破土长出（mode=4 刚性，mode=5 长出后接续微风摆动）
          float dt = uTime - aBirth.x;
          if (dt < 0.0) {
            pos = aAnchor;
            vSproutAlpha = 0.0;
          } else {
            float s = evalSproutScale(dt);
            vec3 rel = pos - aAnchor;
            pos = aAnchor + rel * s;
            vSproutAlpha = clamp(dt / 0.10, 0.0, 1.0);
            if (aBirth.y > 4.5 && dt > 0.24) {
              float swayMix = smoothstep(0.24, 0.42, dt);
              float hang = max(0.0, aAnchor.y - pos.y);
              float phase = aAnchor.x * 2.3 + aAnchor.z * 1.7;
              float amp = (0.042 + clamp(uWindStrength, 0.0, 1.4) * 0.085) * (hang / 0.22) * swayMix;
              float wave = sin(uTime * 2.15 + phase + pos.x * 1.9 + pos.z * 1.4)
                + 0.32 * sin(uTime * 3.8 + phase * 1.7 + hang * 9.0);
              float sway = wave * amp;
              pos.x += uWindDir.x * sway;
              pos.z += uWindDir.y * sway;
              pos.y += abs(sway) * 0.14;
            }
          }
        } else if (aBirth.y > 2.5) {
          float hang = max(0.0, aAnchor.y - pos.y);
          float phase = aBirth.x;
          float amp = (0.042 + clamp(uWindStrength, 0.0, 1.4) * 0.085) * (hang / 0.22);
          float wave = sin(uTime * 2.15 + phase + pos.x * 1.9 + pos.z * 1.4)
            + 0.32 * sin(uTime * 3.8 + phase * 1.7 + hang * 9.0);
          float sway = wave * amp;
          pos.x += uWindDir.x * sway;
          pos.z += uWindDir.y * sway;
          pos.y += abs(sway) * 0.14;
        } else if (aBirth.y > 1.5) {
          float dt = clamp(uTime - aBirth.x, 0.0, 0.15);
          float s = 1.0 - 0.04 * sin((dt / 0.15) * 3.14159265);
          pos = aAnchor + (pos - aAnchor) * s;
        } else if (aBirth.y > 0.5) {
          float dt = max(0.0, uTime - aBirth.x);
          float sH = evalPlaceScale(dt);
          float sV = evalPlaceScale(dt - 0.03);
          vec3 rel = pos - aAnchor;
          pos = aAnchor + vec3(rel.x * sH, rel.y * sV, rel.z * sH);
        }
        vViewNormal = normalize(normalMatrix * normal);
        vCategoryId = aMatInfo.y > 0.5 ? aMatInfo.y / 16.0 : uCategoryId;
        vEmission = aEmission;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uRiverLanternGlow;
      varying vec3 vViewNormal;
      varying float vCategoryId;
      varying float vEmission;
      varying float vSproutAlpha;
      void main() {
        if (vSproutAlpha < 0.02) discard;
        if (vCategoryId < 0.01) discard;
        if (vEmission > 0.93 && uRiverLanternGlow < 0.02) discard;
        vec3 n = normalize(vViewNormal);
        if (!gl_FrontFacing) n = -n;
        gl_FragColor = vec4(n * 0.5 + 0.5, vCategoryId);
      }
    `,
    side: doubleSide ? THREE.DoubleSide : THREE.FrontSide,
    depthTest: true,
    depthWrite: true,
  });
}

const InkCompositeShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    tGBuffer: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.DepthTexture | null },
    uResolution: { value: new THREE.Vector2(1920, 1080) },
    uGBufferResolution: { value: new THREE.Vector2(2880, 1620) },
    uCameraNear: { value: 0.5 },
    uCameraFar: { value: 220.0 },
    uCameraDist: { value: 18.0 },
    uInkColor: { value: new THREE.Color('#23282B') },
    uSilkColor: { value: new THREE.Color('#D8CBAA') },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D tGBuffer;
    uniform sampler2D tDepth;
    uniform vec2 uResolution;
    uniform vec2 uGBufferResolution;
    uniform float uCameraNear;
    uniform float uCameraFar;
    uniform float uCameraDist;
    uniform vec3 uInkColor;
    uniform vec3 uSilkColor;
    varying vec2 vUv;

    float linearizeDepth(float d) {
      float z = d * 2.0 - 1.0;
      return (2.0 * uCameraNear * uCameraFar) / (uCameraFar + uCameraNear - z * (uCameraFar - uCameraNear));
    }

    // 缓慢行笔浓淡起伏（±15%，不抖动不毛糙，保持界画直匀感）
    float brushVariation(vec2 uv) {
      vec2 p = uv * vec2(18.0, 11.0);
      float w = sin(p.x * 0.7 + sin(p.y * 0.6)) * 0.5 + cos(p.y * 0.85 - p.x * 0.35) * 0.5;
      return 1.0 + 0.15 * w;
    }

    // F2 绢本经纬纹理（固定在屏幕像素空间，不随相机移动，docs/06 第 3.5 节）
    vec3 sampleSilkPaper(vec2 uv) {
      vec2 px = uv * uResolution;
      float warp = sin(px.x * 1.55) * 0.5 + 0.5;
      float weft = sin(px.y * 1.48) * 0.5 + 0.5;
      float weave = (warp * 0.55 + weft * 0.45 - 0.5) * 0.032;
      // 极轻的古绢云母暖暗微起伏
      float aged = sin(uv.x * 7.3 + cos(uv.y * 5.9)) * 0.012;
      return uSilkColor * (1.0 + weave + aged);
    }

    void main() {
      vec4 baseColor = texture2D(tDiffuse, vUv);
      vec3 silkBg = sampleSilkPaper(vUv);

      // 按 1080p 基准缩放采样半径，使轮廓线约 1.6px、结构线约 1.0px，且在 1.5x G-Buffer 上做平滑抗锯齿
      float resScale = uResolution.y / 1080.0;
      vec2 texelOut = (vec2(1.0) / uResolution) * (0.8 * resScale);
      vec2 texelStr = (vec2(1.0) / uResolution) * (0.5 * resScale);
      vec2 texelPool = (vec2(1.0) / uResolution) * (2.2 * resScale);

      vec4 c0 = texture2D(tGBuffer, vUv);
      float id0 = c0.a;
      vec3 n0 = normalize(c0.rgb * 2.0 - 1.0);
      float z0 = linearizeDepth(texture2D(tDepth, vUv).r);

      vec2 offs[8];
      offs[0] = vec2( 1.0,  0.0);
      offs[1] = vec2(-1.0,  0.0);
      offs[2] = vec2( 0.0,  1.0);
      offs[3] = vec2( 0.0, -1.0);
      offs[4] = vec2( 0.707,  0.707);
      offs[5] = vec2(-0.707,  0.707);
      offs[6] = vec2( 0.707, -0.707);
      offs[7] = vec2(-0.707, -0.707);

      float silhouetteAcc = 0.0;
      float depthAcc = 0.0;
      float idAcc = 0.0;
      float normalAcc = 0.0;
      float poolAcc = 0.0;
      float anyObj = id0 > 0.01 ? 1.0 : 0.0;

      for (int i = 0; i < 8; i++) {
        vec2 uvO = vUv + offs[i] * texelOut;
        vec4 cO = texture2D(tGBuffer, uvO);
        float idO = cO.a;
        if (idO > 0.01) anyObj = 1.0;

        float bgDiff = abs(step(0.01, id0) - step(0.01, idO));
        silhouetteAcc += bgDiff;

        if (id0 > 0.01 && idO > 0.01) {
          float zO = linearizeDepth(texture2D(tDepth, uvO).r);
          float relZ = abs(z0 - zO) / max(z0, 1.0);
          depthAcc = max(depthAcc, smoothstep(0.014, 0.036, relZ));

          float idDiff = abs(id0 - idO);
          if (idDiff > 0.03) {
            idAcc += 1.0;
          }
        }

        if (id0 > 0.01) {
          vec2 uvS = vUv + offs[i] * texelStr;
          vec4 cS = texture2D(tGBuffer, uvS);
          if (cS.a > 0.01 && abs(cS.a - id0) <= 0.03) {
            vec3 nS = normalize(cS.rgb * 2.0 - 1.0);
            float nd = 1.0 - max(0.0, dot(n0, nS));
            normalAcc = max(normalAcc, smoothstep(0.20, 0.48, nd));
          }

          // F2 边缘积色检测（靠近墨线 2~3 像素内，docs/06 第 3.3 节）
          vec2 uvP = vUv + offs[i] * texelPool;
          vec4 cP = texture2D(tGBuffer, uvP);
          if (cP.a <= 0.01 || abs(cP.a - id0) > 0.03) {
            poolAcc += 1.0;
          }
        }
      }

      // F2 画面四周约 6% 纯绢底留白边（仅作用于非建筑水面区域，柔和有机水渍过渡）
      float edgeDist = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
      float marginJitter = sin(vUv.x * 19.0 + vUv.y * 13.0) * 0.012 + cos(vUv.y * 23.0 - vUv.x * 11.0) * 0.008;
      float borderMask = 1.0 - smoothstep(0.035, 0.095, edgeDist + marginJitter);

      vec3 rgb = baseColor.rgb;
      if (anyObj < 0.5) {
        // 水面与背景区域叠加极轻的固定屏幕绢纹，并在四周 8% 平滑褪回纯绢本底色
        vec3 tintedSilk = mix(rgb, rgb * (silkBg / max(uSilkColor, vec3(0.001))), 0.65);
        rgb = mix(tintedSilk, silkBg, borderMask);
        gl_FragColor = vec4(rgb, baseColor.a);
        return;
      }

      // 建筑色块边缘积色（靠近墨线 2~3px 加深 6%）与极轻绢本透底感
      if (id0 > 0.01) {
        float edgePool = smoothstep(0.5, 3.0, poolAcc);
        rgb *= (1.0 - edgePool * 0.06);
      }

      // 轮廓线（100% 不透明度，拉远始终保留）
      float silEdge = smoothstep(0.5, 2.5, silhouetteAcc);
      float idEdge = smoothstep(0.5, 2.5, idAcc) * 0.88;
      float outlineMask = max(silEdge, max(depthAcc, idEdge));

      // 结构线（70% 不透明度，相机拉远时在 20..36 之间平滑淡出）
      float structFade = 1.0 - smoothstep(20.0, 36.0, uCameraDist);
      float structMask = normalAcc * 0.70 * structFade;

      float inkAlpha = clamp(max(outlineMask, structMask) * brushVariation(vUv), 0.0, 0.96);
      vec3 finalRgb = mix(rgb, uInkColor, inkAlpha);
      gl_FragColor = vec4(finalRgb, baseColor.a);
    }
  `,
};

/**
 * Multi-pass ink outline renderer for the building view:
 * - 在 1.5x 分辨率离屏渲染建筑 worldGroup 的法线/类别/深度缓冲（不描水面与背景）；
 * - 合成 1.6px 轮廓线 + 1.0px 结构线（随相机距离淡出）+ 15% 行笔浓淡起伏。
 */
export class InkLinePass extends Pass {
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private worldGroup: THREE.Group;
  private gBufferTarget: THREE.WebGLRenderTarget;
  private gBufferMaterials = new Map<string, THREE.ShaderMaterial>();
  private fsQuad: FullScreenQuad;
  private compositeMaterial: THREE.ShaderMaterial;
  private clearColorSaved = new THREE.Color();
  private targetPos = new THREE.Vector3(0, 1, 0);

  constructor(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    worldGroup: THREE.Group,
    width: number,
    height: number,
  ) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.worldGroup = worldGroup;

    const gw = Math.max(1, Math.round(width * 1.5));
    const gh = Math.max(1, Math.round(height * 1.5));
    const depthTex = new THREE.DepthTexture(gw, gh);
    depthTex.type = THREE.UnsignedIntType;

    this.gBufferTarget = new THREE.WebGLRenderTarget(gw, gh, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthTexture: depthTex,
      depthBuffer: true,
      stencilBuffer: false,
    });

    this.compositeMaterial = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.clone(InkCompositeShader.uniforms),
      vertexShader: InkCompositeShader.vertexShader,
      fragmentShader: InkCompositeShader.fragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    this.compositeMaterial.uniforms.uResolution.value.set(width, height);
    this.compositeMaterial.uniforms.uGBufferResolution.value.set(gw, gh);
    this.fsQuad = new FullScreenQuad(this.compositeMaterial);
  }

  public setTarget(target: THREE.Vector3): void {
    this.targetPos.copy(target);
  }

  public override setSize(width: number, height: number): void {
    const gw = Math.max(1, Math.round(width * 1.5));
    const gh = Math.max(1, Math.round(height * 1.5));
    this.gBufferTarget.setSize(gw, gh);
    this.compositeMaterial.uniforms.uResolution.value.set(width, height);
    this.compositeMaterial.uniforms.uGBufferResolution.value.set(gw, gh);
  }

  private getGBufferMaterial(categoryId: number, doubleSide: boolean): THREE.ShaderMaterial {
    const key = `${categoryId}_${doubleSide ? 1 : 0}`;
    let mat = this.gBufferMaterials.get(key);
    if (!mat) {
      mat = createGBufferMaterial(categoryId, doubleSide);
      this.gBufferMaterials.set(key, mat);
    }
    return mat;
  }

  public override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    // 1. 临时隐藏场景中除 worldGroup 外的所有对象，并用 G-Buffer 材质离屏渲染 1.5x 缓冲
    const prevVisibility: Array<{ obj: THREE.Object3D; vis: boolean }> = [];
    for (let i = 0; i < this.scene.children.length; i++) {
      const child = this.scene.children[i];
      if (child === this.worldGroup) continue;
      if (child.visible) {
        prevVisibility.push({ obj: child, vis: true });
        child.visible = false;
      }
    }

    const prevBg = this.scene.background;
    const prevFog = this.scene.fog;
    this.scene.background = null;
    this.scene.fog = null;

    const swappedMeshes: Array<{ mesh: THREE.Mesh; mat: THREE.Material | THREE.Material[] }> = [];
    const hiddenSkipMeshes: THREE.Mesh[] = [];
    this.worldGroup.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.visible) return;
      if (obj.userData.inkSkipGBuffer) {
        hiddenSkipMeshes.push(obj);
        obj.visible = false;
        return;
      }
      const catId = typeof obj.userData.inkCategoryId === 'number' ? obj.userData.inkCategoryId : 1;
      const origMat = obj.material;
      const isDouble =
        !Array.isArray(origMat) && origMat instanceof THREE.Material && origMat.side === THREE.DoubleSide;
      swappedMeshes.push({ mesh: obj, mat: origMat });
      obj.material = this.getGBufferMaterial(catId, isDouble);
    });

    const prevTarget = renderer.getRenderTarget();
    renderer.getClearColor(this.clearColorSaved);
    const prevClearAlpha = renderer.getClearAlpha();

    renderer.setRenderTarget(this.gBufferTarget);
    renderer.setClearColor(0x000000, 0);
    renderer.clear(true, true, false);
    renderer.render(this.scene, this.camera);

    // 还原原材质与场景可见性
    for (let i = 0; i < swappedMeshes.length; i++) {
      swappedMeshes[i].mesh.material = swappedMeshes[i].mat;
    }
    for (let i = 0; i < hiddenSkipMeshes.length; i++) {
      hiddenSkipMeshes[i].visible = true;
    }
    for (let i = 0; i < prevVisibility.length; i++) {
      prevVisibility[i].obj.visible = prevVisibility[i].vis;
    }
    this.scene.background = prevBg;
    this.scene.fog = prevFog;
    renderer.setClearColor(this.clearColorSaved, prevClearAlpha);

    // 2. 合成三级墨线到主画面
    const u = this.compositeMaterial.uniforms;
    u.tDiffuse.value = readBuffer.texture;
    u.tGBuffer.value = this.gBufferTarget.texture;
    u.tDepth.value = this.gBufferTarget.depthTexture;
    u.uCameraNear.value = this.camera.near;
    u.uCameraFar.value = this.camera.far;
    u.uCameraDist.value = this.camera.position.distanceTo(this.targetPos);

    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
    } else {
      renderer.setRenderTarget(writeBuffer);
      if (this.clear) renderer.clear();
    }
    this.fsQuad.render(renderer);
    renderer.setRenderTarget(prevTarget);
  }

  public override dispose(): void {
    this.gBufferTarget.dispose();
    for (const mat of this.gBufferMaterials.values()) {
      mat.dispose();
    }
    this.gBufferMaterials.clear();
    this.compositeMaterial.dispose();
    this.fsQuad.dispose();
  }
}
