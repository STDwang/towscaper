import * as THREE from 'three';
import { ATMOSPHERE_GLSL, CLOUD_HEIGHT, type AtmosphereState } from '../../env/atmosphere';

export interface SilkWaterSystem {
  group: THREE.Group;
  update(elapsedTime: number, camera?: THREE.Camera): void;
  impact(x: number, z: number, elapsedTime: number, strength?: number): void;
  setIsland(centerX: number, centerZ: number, radius: number): void;
  setPalette(
    waterColor: string,
    waterLight: string,
    waterFar: string,
    inkColor: string,
    foamColor: string,
  ): void;
  setRippleEnabled(enabled: boolean): void;
  setVisible(visible: boolean): void;
  dispose(): void;
}

const IMPACT_COUNT = 12;
const SEA_SIZE = 640;

/**
 * 宋画淡染海面（F2 升级版）：
 * - 岛周浓石绿 #6E9C93 -> 中远三绿浅调 -> 远海融入地平雾色，整片海铺满画面；
 * - 马远《水图》鱼鳞网状墨线水纹随风漂移、轻微起伏，远处按像素密度自动淡出防摩尔纹；
 * - 与天穹共用云场：云影掠过海面、云与天色在掠射角倒映，日光碎银随云遮挡明灭；
 * - 雨滴落海的程序化同心涟漪（密度随雨量）、落块冲击波、按相机距离的雾化。
 */
export function createSilkWaterSystem(atmosphere: AtmosphereState): SilkWaterSystem {
  const group = new THREE.Group();
  group.name = 'silk-painting-water';

  const uniforms = {
    ...atmosphere.uniforms,
    uWaterColor: { value: new THREE.Color('#6E9C93') },
    uWaterLight: { value: new THREE.Color('#9CC3A5') },
    uWaterFar: { value: new THREE.Color('#A9C2B6') },
    uInkColor: { value: new THREE.Color('#23282B') },
    uFoamColor: { value: new THREE.Color('#F3F1E6') },
    uIsland: { value: new THREE.Vector3(0, 0, 3) },
    uRippleStrength: { value: 1.0 },
    uImpacts: {
      value: Array.from({ length: IMPACT_COUNT }, () => new THREE.Vector4(0, 0, -100, 0)),
    },
  };
  let impactCursor = 0;

  const geo = new THREE.PlaneGeometry(SEA_SIZE, SEA_SIZE, 1, 1);
  geo.rotateX(-Math.PI / 2);

  const mat = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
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
      uniform vec3 uWaterColor;
      uniform vec3 uWaterLight;
      uniform vec3 uWaterFar;
      uniform vec3 uInkColor;
      uniform vec3 uFoamColor;
      uniform vec3 uIsland;
      uniform float uRippleStrength;
      uniform vec4 uImpacts[${IMPACT_COUNT}];
      varying vec3 vWorldPos;

      // 鱼鳞网状弧线水纹（交叠细弧线，fwidth 抗锯齿）
      float fishScaleWave(vec2 uv) {
        vec2 g = uv;
        float row = floor(g.y);
        g.x += mod(row, 2.0) * 0.5;
        vec2 f = fract(g) - vec2(0.5, 0.0);
        float r = length(f * vec2(1.0, 1.35));
        float dist = abs(r - 0.56);
        float fw = max(fwidth(r), 0.004);
        float arcMask = smoothstep(0.0, 0.15, f.y);
        return (1.0 - smoothstep(0.0, fw * 1.15, dist)) * arcMask;
      }

      // S4 水面雨点涟漪：三层错位宋画水墨同心环（x = 绢白浅波脊，y = 青墨微阴影环）
      vec2 rainRipples(vec2 xz) {
        float silkAcc = 0.0;
        float inkAcc = 0.0;
        for (int L = 0; L < 3; L++) {
          float fl = float(L);
          float cellSize = L == 0 ? 1.08 : (L == 1 ? 0.74 : 0.52);
          vec2 p = xz / cellSize + vec2(fl * 7.31, fl * 3.97);
          vec2 cell = floor(p);
          vec2 f = fract(p);
          float h1 = atmoHash(cell + 3.1 + fl * 5.7);
          float h2 = atmoHash(cell + 11.7 + fl * 2.3);
          float h3 = atmoHash(cell * 1.37 + 23.9 + fl * 8.1);
          float density = L == 2 ? uRain * 0.65 : uRain * 0.88;
          float isOn = step(h3, density);
          vec2 c = vec2(0.24) + vec2(h1, h2) * 0.52;
          float period = (0.95 + h1 * 0.95) * (1.0 - uRain * 0.22);
          float age = fract(uTime / period + h2);
          float r = 0.03 + age * 0.34;
          float d = length(f - c);
          float fw = max(fwidth(d) * 1.25, 0.014);
          float outerCrest = 1.0 - smoothstep(0.0, fw, abs(d - r));
          float innerCrest = (1.0 - smoothstep(0.0, fw * 0.95, abs(d - r * 0.58))) * smoothstep(0.18, 0.45, age);
          float outerTrough = 1.0 - smoothstep(0.0, fw * 1.35, abs(d - (r + fw * 0.85)));
          float env = smoothstep(0.0, 0.09, age) * pow(1.0 - age, 1.75) * isOn;
          float layerWeight = L == 2 ? 0.55 : 0.78;
          silkAcc += (outerCrest + innerCrest * 0.52) * env * layerWeight;
          inkAcc += outerTrough * env * layerWeight * 0.55;
        }
        return vec2(clamp(silkAcc, 0.0, 1.0), clamp(inkAcc, 0.0, 1.0));
      }

      void main() {
        vec2 xz = vWorldPos.xz;
        vec3 toCam = cameraPosition - vWorldPos;
        float camDist = length(toCam);
        vec3 V = toCam / max(camDist, 0.0001);

        float distFromIsland = max(length(xz - uIsland.xy) - uIsland.z, 0.0);
        float n1 = atmoNoise(xz * 0.14 + vec2(1.7, -2.3));
        float n2 = atmoNoise(xz * 0.34 - vec2(4.1, 3.2));
        float organicR = distFromIsland + (n1 - 0.5) * 4.2 + (n2 - 0.5) * 1.6;

        float innerRich = 1.0 - smoothstep(1.0, 9.5, organicR);
        float farWash = smoothstep(6.0, 42.0, organicR);
        vec3 waterRgb = mix(uWaterLight, uWaterColor, 0.45 + 0.55 * innerRich);
        waterRgb = mix(waterRgb, uWaterFar, farWash * 0.7);

        // 大片水墨晕染与顺风推移的涌浪明暗带
        float wash = atmoFbm(xz * 0.045 + uWaveOffset * 0.08);
        waterRgb *= 0.93 + wash * 0.14;
        float along = dot(xz, uWindDir);
        float across = dot(xz, vec2(-uWindDir.y, uWindDir.x));
        float swell = sin(along * 0.85 - uTime * (0.7 + uRain * 0.4) + atmoNoise(vec2(across * 0.08, along * 0.05)) * 4.0);
        float swellMask = 1.0 - smoothstep(30.0, 90.0, camDist);
        waterRgb += vec3(0.03, 0.035, 0.03) * smoothstep(0.55, 1.0, swell) * swellMask;
        waterRgb -= vec3(0.02, 0.025, 0.02) * smoothstep(0.55, 1.0, -swell) * swellMask;

        // 鱼鳞墨线：随风漂移 + 轻微起伏摆动，近岛密、远海疏，按像素密度淡出
        vec2 drift = uWaveOffset * 0.9 + vec2(uTime * 0.03, -uTime * 0.02);
        vec2 bob = vec2(sin(uTime * 0.9 + xz.y * 0.35), cos(uTime * 0.7 + xz.x * 0.3)) * 0.06;
        vec2 uv1 = xz * 1.15 + drift + bob;
        vec2 uv2 = xz * 0.72 - drift * 0.7 + vec2(3.1, 1.7) - bob * 0.6;
        float lod1 = 1.0 - smoothstep(0.12, 0.42, length(fwidth(uv1)));
        float lod2 = 1.0 - smoothstep(0.12, 0.42, length(fwidth(uv2)));
        float w1 = fishScaleWave(uv1) * lod1;
        float w2 = fishScaleWave(uv2) * lod2;
        float waveDensity = mix(1.0, 0.42, smoothstep(3.5, 18.0, organicR));
        float waveMask = clamp((w1 * 0.65 + w2 * 0.55) * waveDensity, 0.0, 1.0);
        waterRgb = mix(waterRgb, uInkColor, waveMask * (0.26 - uRain * 0.08));

        // 云影：沿日光方向投到云层，同一张云场
        float sy = max(uSunDir.y, 0.2);
        float cloudShadow = cloudField(xz + uSunDir.xz / sy * ${CLOUD_HEIGHT.toFixed(1)}).x;
        waterRgb *= 1.0 - cloudShadow * 0.17 * min(uLight, 1.2);

        // 掠射角天光与云倒影
        vec3 R = reflect(-V, vec3(0.0, 1.0, 0.0));
        float fres = pow(1.0 - clamp(V.y, 0.0, 1.0), 4.0);
        vec3 skyRef = mix(uHorizonColor, uZenithColor, smoothstep(0.0, 0.6, R.y));
        float ry = max(R.y, 0.04);
        float cloudRef = cloudField(xz + R.xz / ry * ${CLOUD_HEIGHT.toFixed(1)}).x * smoothstep(0.04, 0.2, R.y);
        skyRef = mix(skyRef, uCloudLight, cloudRef * 0.75);
        waterRgb = mix(waterRgb, skyRef, fres * 0.6);

        // 日光碎银：只在反射方向附近、被云遮时熄灭、雨天减弱
        float sunAlign = max(dot(R, uSunDir), 0.0);
        float glint = pow(sunAlign, 90.0);
        float sparkleNoise = atmoNoise(xz * vec2(7.0, 2.6) + uWaveOffset * 3.0 + vec2(uTime * 0.8, -uTime * 0.5));
        float sparkle = smoothstep(0.66, 0.9, sparkleNoise);
        float sunVis = (1.0 - cloudShadow * 0.85) * (1.0 - uRain * 0.6) * min(uLight, 1.3);
        waterRgb += vec3(1.0, 0.95, 0.84) * (glint * sparkle * 1.1 + pow(sunAlign, 10.0) * 0.06) * sunVis;

        // S4 雨点涟漪：青墨细环 + 绢白轻脊，干晴归零，随距离柔和淡出
        float rainGate = smoothstep(0.015, 0.16, uRain) * uRippleStrength * (1.0 - smoothstep(14.0, 42.0, camDist));
        if (rainGate > 0.005) {
          vec2 rip = rainRipples(xz) * rainGate;
          waterRgb = mix(waterRgb, uInkColor, rip.y * 0.32);
          waterRgb = mix(waterRgb, mix(uWaterLight, uFoamColor, 0.65), rip.x * 0.42);
        }

        // 落块冲击：明暗交替的圆形波峰向外衰减
        float impactWave = 0.0;
        float impactRim = 0.0;
        for (int i = 0; i < ${IMPACT_COUNT}; i++) {
          vec4 impact = uImpacts[i];
          float age = uTime - impact.z;
          if (age >= 0.0 && age < 4.0 && impact.w > 0.001) {
            float radius = age * 2.7;
            float distanceToImpact = length(xz - impact.xy);
            float offset = distanceToImpact - radius;
            float envelope = exp(-age * 0.9) * exp(-abs(offset) * 2.8);
            float crest = sin(offset * 19.0) + sin(offset * 10.0) * 0.32;
            impactWave += crest * envelope * impact.w;
            impactRim += exp(-age * 0.78) * exp(-abs(offset) * 5.2) * impact.w;
          }
        }
        float crestLight = max(clamp(impactWave * 0.55, 0.0, 0.55), impactRim * 0.35);
        waterRgb = mix(waterRgb, uWaterLight, crestLight);
        waterRgb = mix(waterRgb, uInkColor, clamp(-impactWave * 0.34, 0.0, 0.34));

        // 雾化：距离雾 + 地平线融入天穹雾带
        float fogK = 0.0035 + uFog * 0.028;
        float fogAmt = 1.0 - exp(-camDist * fogK);
        float horizon = smoothstep(110.0, ${(SEA_SIZE * 0.47).toFixed(1)}, camDist);
        waterRgb = mix(waterRgb, uMistColor, clamp(fogAmt * 0.85 + horizon, 0.0, 1.0));

        // 近岛半透明露出倒影，其余海面不透明
        float alpha = mix(0.74, 1.0, smoothstep(1.5, 12.0, organicR));
        alpha = max(alpha, min(abs(impactWave) * 0.52 + impactRim * 0.44, 1.0));
        gl_FragColor = vec4(waterRgb, clamp(alpha, 0.0, 1.0));
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = 0.002;
  mesh.renderOrder = 2;
  mesh.frustumCulled = false;
  group.add(mesh);

  return {
    group,
    update(_elapsedTime: number, camera?: THREE.Camera) {
      if (camera) {
        mesh.position.x = camera.position.x;
        mesh.position.z = camera.position.z;
      }
    },
    impact(x: number, z: number, _elapsedTime: number, strength = 1) {
      const impact = uniforms.uImpacts.value[impactCursor];
      impact.set(x, z, uniforms.uTime.value, strength);
      impactCursor = (impactCursor + 1) % IMPACT_COUNT;
    },
    setIsland(centerX: number, centerZ: number, radius: number) {
      uniforms.uIsland.value.set(centerX, centerZ, Math.max(0, radius * 0.6));
    },
    setPalette(waterColor, waterLight, waterFar, inkColor, foamColor) {
      uniforms.uWaterColor.value.set(waterColor);
      uniforms.uWaterLight.value.set(waterLight);
      uniforms.uWaterFar.value.set(waterFar);
      uniforms.uInkColor.value.set(inkColor);
      uniforms.uFoamColor.value.set(foamColor);
    },
    setRippleEnabled(enabled: boolean) {
      uniforms.uRippleStrength.value = enabled ? 1.0 : 0.0;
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
