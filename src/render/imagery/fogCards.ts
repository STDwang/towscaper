import * as THREE from 'three';

export interface FogCardsSystem {
  readonly group: THREE.Group;
  readonly setVisible: (visible: boolean) => void;
  readonly isVisible: () => boolean;
  readonly update: (elapsedTime: number, camera: THREE.Camera) => void;
  readonly dispose: () => void;
}

interface FogCardInstance {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  basePos: THREE.Vector3;
  driftSpeed: number;
  driftRange: number;
  phase: number;
  bobAmp: number;
}

/**
 * 确定性伪随机数（与主场景解耦，确保 ?capture=1 雾团布局完全可复现）
 */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 创建 T1.2 第三层雾：流动雾团（软边径向噪声大面片，明暗不均、缓慢横移）
 * - 数量少而大，错落分布于贴水与中景之间；
 * - 支持 setVisible(bool) 供 G3 意象开关断言；
 * - 颜色与雾色 #86A9AC 同源，叠加轻微明暗团块感避免死灰平板。
 */
export function createFogCards(fogColor: THREE.Color): FogCardsSystem {
  const group = new THREE.Group();
  group.name = 'TourFogCards';
  group.visible = false;

  const rand = mulberry32(20261212);
  const sharedGeo = new THREE.PlaneGeometry(1, 1);
  const cards: FogCardInstance[] = [];

  const vertexShader = /* glsl */ `
    varying vec2 vUv;
    varying float vWorldY;
    void main() {
      vUv = uv;
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldY = wp.y;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;

  const fragmentShader = /* glsl */ `
    uniform float uTime;
    uniform float uSeed;
    uniform float uOpacity;
    uniform float uFlowSpeed;
    uniform vec3 uFogColor;
    uniform vec3 uLightTint;
    uniform vec3 uDarkTint;
    varying vec2 vUv;
    varying float vWorldY;

    float hash21(vec2 p) {
      p = fract(p * vec2(127.1, 311.7));
      p += dot(p, p + 34.12);
      return fract(p.x * p.y);
    }

    float valueNoise(vec2 p) {
      vec2 i = floor(p);
      vec2 f = fract(p);
      vec2 u = f * f * (3.0 - 2.0 * f);
      float a = hash21(i);
      float b = hash21(i + vec2(1.0, 0.0));
      float c = hash21(i + vec2(0.0, 1.0));
      float d = hash21(i + vec2(1.0, 1.0));
      return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
    }

    float fbm(vec2 p) {
      float sum = 0.0;
      float amp = 0.54;
      for (int i = 0; i < 4; i++) {
        sum += amp * valueNoise(p);
        p = p * 2.03 + vec2(13.7, 7.3);
        amp *= 0.5;
      }
      return sum;
    }

    void main() {
      // 柔和椭圆径向遮罩（杜绝矩形边缘）
      vec2 d = (vUv - 0.5) * 2.0;
      float radial = 1.0 - smoothstep(0.06, 0.94, length(d * vec2(0.95, 1.08)));
      if (radial <= 0.001) discard;

      // 缓慢水平平流 + 微弱团块涡旋（0.5s 可测出细腻流动，视觉上慢而有呼吸感）
      vec2 flowUv = vUv * vec2(2.4, 1.6) + vec2(uTime * uFlowSpeed + uSeed * 7.13, uSeed * 3.71);
      float warp = fbm(flowUv * 0.75 + vec2(0.0, uTime * 0.06));
      float n1 = fbm(flowUv + vec2(warp * 0.72, -warp * 0.35));
      float n2 = fbm(flowUv * 1.65 - vec2(uTime * uFlowSpeed * 0.55, warp * 0.5));
      float cloud = smoothstep(0.20, 0.76, n1 * 0.68 + n2 * 0.32);

      // 贴水底边软化（避免雾片与水面相交产生硬折线）
      float waterSoft = smoothstep(-0.20, 0.65, vWorldY);
      float alpha = radial * cloud * waterSoft * uOpacity;
      if (alpha < 0.004) discard;

      // 雾团内部明暗不均（亮处偏亮雾，暗处偏深青灰，层次感来自团块本身）
      float tone = clamp(n2 * 0.72 + vUv.y * 0.32, 0.0, 1.0);
      vec3 mistCol = mix(uDarkTint, uLightTint, tone);
      mistCol = mix(uFogColor, mistCol, 0.78);

      gl_FragColor = vec4(mistCol, alpha);
    }
  `;

  // 16 张大雾团面片：内圈贴水低雾（6 张） + 中景环绕流雾（10 张）
  const specs: Array<{
    angle: number;
    radius: number;
    y: number;
    w: number;
    h: number;
    opacity: number;
    flow: number;
  }> = [];

  for (let i = 0; i < 6; i++) {
    const angle = (i / 6) * Math.PI * 2 + (rand() - 0.5) * 0.38;
    specs.push({
      angle,
      radius: 4.5 + rand() * 3.6,
      y: 1.05 + rand() * 0.95,
      w: 8.5 + rand() * 3.8,
      h: 3.2 + rand() * 1.5,
      opacity: 0.34 + rand() * 0.10,
      flow: (i % 2 === 0 ? 1 : -1) * (0.24 + rand() * 0.14),
    });
  }

  for (let i = 0; i < 10; i++) {
    const angle = (i / 10) * Math.PI * 2 + 0.25 + (rand() - 0.5) * 0.3;
    specs.push({
      angle,
      radius: 9.0 + rand() * 7.8,
      y: 1.7 + rand() * 2.5,
      w: 13.0 + rand() * 5.8,
      h: 4.8 + rand() * 2.2,
      opacity: 0.36 + rand() * 0.10,
      flow: (i % 2 === 0 ? 1 : -1) * (0.20 + rand() * 0.12),
    });
  }

  const lightTint = fogColor.clone().multiplyScalar(1.26);
  const darkTint = fogColor.clone().multiplyScalar(0.60);

  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSeed: { value: i * 1.37 + rand() },
        uOpacity: { value: s.opacity },
        uFlowSpeed: { value: s.flow },
        uFogColor: { value: fogColor.clone() },
        uLightTint: { value: lightTint.clone() },
        uDarkTint: { value: darkTint.clone() },
      },
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      fog: false,
      side: THREE.DoubleSide,
    });

    const mesh = new THREE.Mesh(sharedGeo, mat);
    const basePos = new THREE.Vector3(Math.cos(s.angle) * s.radius, s.y, Math.sin(s.angle) * s.radius);
    mesh.position.copy(basePos);
    mesh.scale.set(s.w, s.h, 1);
    mesh.renderOrder = 5;
    group.add(mesh);

    cards.push({
      mesh,
      mat,
      basePos,
      driftSpeed: 0.18 + rand() * 0.14,
      driftRange: 0.85 + rand() * 0.75,
      phase: rand() * Math.PI * 2,
      bobAmp: 0.08 + rand() * 0.08,
    });
  }

  let enabled = true;
  let active = false;

  const syncVisibility = (): void => {
    group.visible = active && enabled;
  };

  return {
    group,
    setVisible: (visible: boolean) => {
      enabled = visible;
      syncVisibility();
    },
    isVisible: () => enabled,
    update: (elapsedTime: number, camera: THREE.Camera) => {
      active = true;
      syncVisibility();
      if (!group.visible) return;

      const camPos = camera.position;
      for (let i = 0; i < cards.length; i++) {
        const c = cards[i];
        c.mat.uniforms.uTime.value = elapsedTime;

        // 沿切向缓慢横移 + 轻微垂直呼吸
        const sway = Math.sin(elapsedTime * c.driftSpeed + c.phase) * c.driftRange;
        const bob = Math.cos(elapsedTime * c.driftSpeed * 0.7 + c.phase) * c.bobAmp;
        const rLen = Math.hypot(c.basePos.x, c.basePos.z) || 1;
        const tx = -c.basePos.z / rLen;
        const tz = c.basePos.x / rLen;

        c.mesh.position.set(
          c.basePos.x + tx * sway,
          c.basePos.y + bob,
          c.basePos.z + tz * sway,
        );
        // 仅绕 Y 轴朝向相机（圆柱公告牌），保持贴水水平感
        c.mesh.lookAt(camPos.x, c.mesh.position.y, camPos.z);
      }
    },
    dispose: () => {
      sharedGeo.dispose();
      for (const c of cards) {
        c.mat.dispose();
      }
    },
  };
}
