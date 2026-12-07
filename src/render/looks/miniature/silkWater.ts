import * as THREE from 'three';

export interface SilkWaterSystem {
  group: THREE.Group;
  update(elapsedTime: number): void;
  setVisible(visible: boolean): void;
  dispose(): void;
}

/**
 * F2 搭建模式专属「宋画淡染水面」（docs/06 第 3.5 节）：
 * - 岛周围淡染石绿 #6E9C93，向外通过有机水渍柔边平滑褪成透明，露出底层绢本 #D8CBAA；
 * - 叠画马远《水图》风格鱼鳞网状墨线水纹（不透明度 25%，岛近密远疏，缓慢漂移）；
 * - 建筑倒影透过半透明水层以约 22% 淡色晕染显现，被水纹自然打断。
 */
export function createSilkWaterSystem(): SilkWaterSystem {
  const group = new THREE.Group();
  group.name = 'silk-painting-water';

  const uniforms = {
    uTime: { value: 0 },
    uWaterColor: { value: new THREE.Color('#6E9C93') },
    uWaterLight: { value: new THREE.Color('#9CC3A5') },
    uInkColor: { value: new THREE.Color('#23282B') },
  };

  const geo = new THREE.PlaneGeometry(180, 180, 1, 1);
  geo.rotateX(-Math.PI / 2);

  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uWaterColor;
      uniform vec3 uWaterLight;
      uniform vec3 uInkColor;
      varying vec3 vWorldPos;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
      }

      // 鱼鳞网状弧线水纹（交叠细弧线，fwidth 抗锯齿）
      float fishScaleWave(vec2 uv) {
        vec2 g = uv;
        float row = floor(g.y);
        g.x += mod(row, 2.0) * 0.5;
        vec2 f = fract(g) - vec2(0.5, 0.0);
        float r = length(f * vec2(1.0, 1.35));
        float dist = abs(r - 0.56);
        float fw = max(fwidth(r), 0.004);
        // 仅保留上半圆弧段，形成连绵鳞波
        float arcMask = smoothstep(0.0, 0.15, f.y);
        return (1.0 - smoothstep(0.0, fw * 1.15, dist)) * arcMask;
      }

      void main() {
        vec2 xz = vWorldPos.xz;
        float distFromIsland = length(xz);

        // 两层有机水渍噪声，让石绿染色的边界像宣纸/绢本上的自然水渍柔边
        float n1 = noise2(xz * 0.14 + vec2(1.7, -2.3));
        float n2 = noise2(xz * 0.34 - vec2(4.1, 3.2));
        float organicR = distFromIsland + (n1 - 0.5) * 4.2 + (n2 - 0.5) * 1.6;

        // 岛周浓石绿 -> 中远渐淡 -> 远处完全褪回绢底
        float washAlpha = 1.0 - smoothstep(4.5, 16.5, organicR);
        float innerRich = 1.0 - smoothstep(2.5, 10.0, organicR);

        // 颜色由近岛石绿 #6E9C93 向外微偏三绿浅调 #9CC3A5
        vec3 waterRgb = mix(uWaterLight, uWaterColor, 0.45 + 0.55 * innerRich);

        // 网状水纹：岛附近较密，向外稀疏淡出，缓慢漂移
        vec2 drift = vec2(uTime * 0.06, -uTime * 0.035);
        float w1 = fishScaleWave(xz * 1.15 + drift);
        float w2 = fishScaleWave(xz * 0.72 - drift * 0.7 + vec2(3.1, 1.7));
        float waveDensity = (1.0 - smoothstep(3.5, 13.5, organicR));
        float waveMask = clamp((w1 * 0.65 + w2 * 0.55) * waveDensity, 0.0, 1.0);

        // 水纹为 25% 不透明度淡墨细线
        vec3 finalRgb = mix(waterRgb, uInkColor, waveMask * 0.28);
        float finalAlpha = clamp(washAlpha * 0.76 + waveMask * 0.14, 0.0, 0.84);

        if (finalAlpha < 0.005) discard;
        gl_FragColor = vec4(finalRgb, finalAlpha);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = 0.002;
  mesh.renderOrder = 2;
  group.add(mesh);

  return {
    group,
    update(elapsedTime: number) {
      uniforms.uTime.value = elapsedTime;
    },
    setVisible(visible: boolean) {
      group.visible = visible;
    },
    dispose() {
      geo.dispose();
      mat.dispose();
    },
  };
}
