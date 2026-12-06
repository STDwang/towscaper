import * as THREE from 'three';
import { installHeightFog } from './fogChunks';
import { OVERCAST_FOG_COLOR, OVERCAST_FOG_DENSITY } from './overcastLighting';
import { createFogCards, type FogCardsSystem } from '../imagery/fogCards';

/** T1.2 雾四层同源雾色（与天空底色、水面远景消融色完全一致） */
export const MIST_FOG_COLOR = OVERCAST_FOG_COLOR;
export const MIST_FOG_DENSITY = OVERCAST_FOG_DENSITY;

export interface FogLayersSystem {
  /** 包含远景剪影与流动雾团的容器（挂入 scene，仅 tour 模式可见） */
  readonly group: THREE.Group;
  /** 第三层：流动雾团（支持 G3 开关断言） */
  readonly fogCards: FogCardsSystem;
  /** 第四层：远景水墨剪影容器 */
  readonly silhouettesGroup: THREE.Group;
  /** 启用 tour 模式四层雾（绑定雾色 #86A9AC 与密度） */
  readonly enable: (scene: THREE.Scene, density?: number) => void;
  /** 退出 tour 模式时隐藏雾团与远景剪影 */
  readonly disable: () => void;
  /** 单独设置雾浓度（供不同镜头原型配置） */
  readonly setDensity: (scene: THREE.Scene, density: number) => void;
  /** 每帧更新流动雾团 */
  readonly update: (elapsedTime: number, camera: THREE.Camera) => void;
  /** 释放全部 GPU 资源 */
  readonly dispose: () => void;
}

/**
 * 构建第四层雾：远景江南水墨剪影（扁平连排屋脊 + 马头墙 + 远树影）
 * - 自动环绕玩家骨架外圈分布（两层半径），颜色仅比雾色 #86A9AC 略深；
 * - 底部在 y=0 处平滑融进雾色，彻底消除水天/天空球边界硬切线。
 */
function createDistantInkSilhouettes(fogColor: THREE.Color): {
  group: THREE.Group;
  dispose: () => void;
} {
  const group = new THREE.Group();
  group.name = 'DistantInkSilhouettes';

  const disposables: Array<{ dispose: () => void }> = [];

  const createRing = (
    radius: number,
    height: number,
    tintScale: number,
    opacity: number,
    seed: number,
    renderOrder: number,
  ): THREE.Mesh => {
    const geo = new THREE.CylinderGeometry(radius, radius, height, 96, 1, true);
    geo.translate(0, height * 0.5 - 0.15, 0);

    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      fog: false,
      uniforms: {
        uFogColor: { value: fogColor.clone() },
        uTintScale: { value: tintScale },
        uOpacity: { value: opacity },
        uSeed: { value: seed },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uFogColor;
        uniform float uTintScale;
        uniform float uOpacity;
        uniform float uSeed;
        varying vec2 vUv;

        float hash1(float x) {
          return fract(sin(x * 127.1 + uSeed * 31.7) * 43758.5453);
        }

        // 程序化江南连排屋脊 + 马头墙 + 远树树冠剪影高度（0..1）
        float silhouetteHeight(float u) {
          float cells = 28.0;
          float idx = floor(u * cells);
          float f = fract(u * cells);
          float rnd = hash1(idx);

          // 基础低矮远山起伏
          float baseHill = 0.14
            + 0.06 * sin(u * 6.28318 * 3.0 + uSeed)
            + 0.04 * cos(u * 6.28318 * 7.0 - uSeed * 1.4);

          if (rnd < 0.36) {
            // 远树群（柔和圆拱树冠）
            float tree1 = exp(-pow((f - 0.35) * 4.2, 2.0)) * (0.24 + hash1(idx + 3.1) * 0.18);
            float tree2 = exp(-pow((f - 0.72) * 5.0, 2.0)) * (0.18 + hash1(idx + 7.4) * 0.16);
            return baseHill + max(tree1, tree2);
          } else if (rnd < 0.78) {
            // 江南歇山/硬山屋脊与马头墙阶梯剪影
            float roofH = 0.20 + hash1(idx + 11.2) * 0.20;
            float ridge = roofH + (1.0 - abs(f - 0.5) * 2.0) * 0.11;
            // 两侧微翘飞檐
            float eave = smoothstep(0.08, 0.16, f) * (1.0 - smoothstep(0.84, 0.92, f));
            float gableStep = step(0.12, f) * step(f, 0.24) * 0.06;
            return max(baseHill, (ridge + gableStep) * eave);
          } else {
            // 留白水口（低矮苇岸）
            return baseHill * 0.85;
          }
        }

        void main() {
          float h = silhouetteHeight(vUv.x);
          // 柔和轮廓抗锯齿过渡
          float mask = smoothstep(h + 0.025, h - 0.015, vUv.y);
          // 底部贴水雾淡出（消除水线硬切）
          float bottomFade = smoothstep(0.0, 0.16, vUv.y);
          float alpha = mask * bottomFade * uOpacity;
          if (alpha < 0.005) discard;

          // 颜色仅比雾色略深，且越靠近顶部越淡，融进烟雨
          vec3 silCol = mix(uFogColor * uTintScale, uFogColor * mix(uTintScale, 0.96, 0.5), smoothstep(0.08, 0.55, vUv.y));
          gl_FragColor = vec4(silCol, alpha);
        }
      `,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = renderOrder;
    disposables.push(geo, mat);
    return mesh;
  };

  // 近圈远景剪影（略深一点的青灰建筑与树影）
  group.add(createRing(32, 8.8, 0.78, 0.52, 1.7, -4));
  // 远圈远景剪影（更淡更飘渺的远屋与远山）
  group.add(createRing(54, 13.5, 0.87, 0.42, 4.3, -5));

  return {
    group,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

/**
 * 创建 T1.2 雾四层系统：
 * 1) 全局指数距离雾 + 2) 贴水高度雾（复用 fogChunks.ts，雾色与天空底色 #86A9AC 同源）
 * 3) 流动雾团（fogCards.ts，支持 setVisible 意象开关断言）
 * 4) 远景水墨剪影（玩家骨架外圈自动生成屋脊与树影，消除硬切线）
 */
export function createFogLayers(): FogLayersSystem {
  installHeightFog();

  const group = new THREE.Group();
  group.name = 'TourFogLayers';
  group.visible = false;

  const fogCards = createFogCards(MIST_FOG_COLOR);
  const silhouettes = createDistantInkSilhouettes(MIST_FOG_COLOR);

  group.add(silhouettes.group);
  group.add(fogCards.group);

  const applyFog = (scene: THREE.Scene, density: number): void => {
    if (scene.background instanceof THREE.Color) {
      scene.background.copy(MIST_FOG_COLOR);
    } else {
      scene.background = MIST_FOG_COLOR.clone();
    }
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.copy(MIST_FOG_COLOR);
      scene.fog.density = density;
    } else {
      scene.fog = new THREE.FogExp2(MIST_FOG_COLOR.getHex(), density);
    }
  };

  return {
    group,
    fogCards,
    silhouettesGroup: silhouettes.group,
    enable: (scene: THREE.Scene, density = MIST_FOG_DENSITY) => {
      group.visible = true;
      fogCards.group.visible = fogCards.isVisible();
      applyFog(scene, density);
    },
    disable: () => {
      group.visible = false;
      fogCards.group.visible = false;
    },
    setDensity: (scene: THREE.Scene, density: number) => {
      applyFog(scene, density);
    },
    update: (elapsedTime: number, camera: THREE.Camera) => {
      if (!group.visible) return;
      fogCards.update(elapsedTime, camera);
    },
    dispose: () => {
      fogCards.dispose();
      silhouettes.dispose();
    },
  };
}
