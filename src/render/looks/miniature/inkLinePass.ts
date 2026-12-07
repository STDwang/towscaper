import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

/**
 * F1 界画三级墨线离屏 G-Buffer 着色器（docs/06 第 3.2 节）：
 * - RGB：视图空间法线编码 (n * 0.5 + 0.5)
 * - A  ：归一化物体类别 ID (uCategoryId / 16.0)，背景清屏为 0
 * - DepthTexture：硬件深度用于外轮廓与前后遮挡边界检测
 */
function createGBufferMaterial(categoryId: number, doubleSide: boolean): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uCategoryId: { value: categoryId / 16.0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vViewNormal;
      void main() {
        vViewNormal = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uCategoryId;
      varying vec3 vViewNormal;
      void main() {
        vec3 n = normalize(vViewNormal);
        if (!gl_FrontFacing) n = -n;
        gl_FragColor = vec4(n * 0.5 + 0.5, uCategoryId);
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

    void main() {
      vec4 baseColor = texture2D(tDiffuse, vUv);

      // 按 1080p 基准缩放采样半径，使轮廓线约 1.6px、结构线约 1.0px，且在 1.5x G-Buffer 上做平滑抗锯齿
      float resScale = uResolution.y / 1080.0;
      vec2 texelOut = (vec2(1.0) / uResolution) * (0.8 * resScale);
      vec2 texelStr = (vec2(1.0) / uResolution) * (0.5 * resScale);

      vec4 c0 = texture2D(tGBuffer, vUv);
      float id0 = c0.a;
      vec3 n0 = normalize(c0.rgb * 2.0 - 1.0);
      float z0 = linearizeDepth(texture2D(tDepth, vUv).r);

      // 8 邻域采样（轮廓线用 1.6px 直径，结构线用 1.0px 直径）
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
      float anyObj = id0 > 0.01 ? 1.0 : 0.0;

      for (int i = 0; i < 8; i++) {
        // 1) 轮廓线采样（背景分界 / 深度跳变 / 物体类别分界）
        vec2 uvO = vUv + offs[i] * texelOut;
        vec4 cO = texture2D(tGBuffer, uvO);
        float idO = cO.a;
        if (idO > 0.01) anyObj = 1.0;

        // 物体与水面/背景分界
        float bgDiff = abs(step(0.01, id0) - step(0.01, idO));
        silhouetteAcc += bgDiff;

        // 物体之间深度不连续（遮挡轮廓）
        if (id0 > 0.01 && idO > 0.01) {
          float zO = linearizeDepth(texture2D(tDepth, uvO).r);
          float relZ = abs(z0 - zO) / max(z0, 1.0);
          depthAcc = max(depthAcc, smoothstep(0.014, 0.036, relZ));

          // 不同类别物体交界（如屋面与白墙、木栏杆与白墙、台基与白墙）
          float idDiff = abs(id0 - idO);
          if (idDiff > 0.03) {
            idAcc += 1.0;
          }
        }

        // 2) 结构线采样（同物体上面与面的法线转折：墙角、屋脊、檐口、台基阶梯）
        if (id0 > 0.01) {
          vec2 uvS = vUv + offs[i] * texelStr;
          vec4 cS = texture2D(tGBuffer, uvS);
          if (cS.a > 0.01 && abs(cS.a - id0) <= 0.03) {
            vec3 nS = normalize(cS.rgb * 2.0 - 1.0);
            float nd = 1.0 - max(0.0, dot(n0, nS));
            // 阈值避开 6x6 屋面细分微坡差 (< 0.14)，精准拾取墙角/屋脊/檐口折线
            normalAcc = max(normalAcc, smoothstep(0.20, 0.48, nd));
          }
        }
      }

      if (anyObj < 0.5) {
        gl_FragColor = baseColor;
        return;
      }

      // 轮廓线（100% 不透明度，拉远始终保留）
      float silEdge = smoothstep(0.5, 2.5, silhouetteAcc);
      float idEdge = smoothstep(0.5, 2.5, idAcc) * 0.88;
      float outlineMask = max(silEdge, max(depthAcc, idEdge));

      // 结构线（70% 不透明度，相机拉远时在 20..36 之间平滑淡出）
      float structFade = 1.0 - smoothstep(20.0, 36.0, uCameraDist);
      float structMask = normalAcc * 0.70 * structFade;

      float inkAlpha = clamp(max(outlineMask, structMask) * brushVariation(vUv), 0.0, 0.96);
      vec3 finalRgb = mix(baseColor.rgb, uInkColor, inkAlpha);
      gl_FragColor = vec4(finalRgb, baseColor.a);
    }
  `,
};

/**
 * F1 搭建模式专属三级墨线后处理通道（入画模式不运行）：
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
    this.worldGroup.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.visible) return;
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
