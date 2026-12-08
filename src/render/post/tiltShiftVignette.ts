import * as THREE from 'three';

/**
 * 搭建模式绢本调色后处理：轻移轴虚化 + 绢纸纤维与颗粒 + 随天气变化的调色 + 绢色暗角。
 * - 晴：暖绢色调、轻微提亮中间调；
 * - 阴雨：降饱和、偏冷、对比柔和；
 * - 雾：暗部抬升并被雾色吞没，暗角改为留白雾边。
 */
export const TiltShiftVignetteShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uNight: { value: 0 },
    uRain: { value: 0 },
    uFog: { value: 0 },
    uCloud: { value: 0 },
    uTime: { value: 0 },
    uMist: { value: new THREE.Color('#E3DCC8') },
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
    uniform float uNight;
    uniform float uRain;
    uniform float uFog;
    uniform float uCloud;
    uniform float uTime;
    uniform vec3 uMist;
    varying vec2 vUv;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      // 画面上下缘的轻移轴（中心对焦带保持墨线锐利）
      float distFocus = abs(vUv.y - 0.5);
      float blurAmt = smoothstep(0.3, 0.6, distFocus) * 1.6;
      vec2 texel = vec2(1.0) / max(uResolution, vec2(1.0));
      vec4 col = texture2D(tDiffuse, vUv);
      if (blurAmt > 0.01) {
        vec4 b = col * 0.36;
        b += texture2D(tDiffuse, vUv + vec2(0.0, texel.y * blurAmt)) * 0.16;
        b += texture2D(tDiffuse, vUv - vec2(0.0, texel.y * blurAmt)) * 0.16;
        b += texture2D(tDiffuse, vUv + vec2(texel.x * blurAmt, 0.0)) * 0.16;
        b += texture2D(tDiffuse, vUv - vec2(texel.x * blurAmt, 0.0)) * 0.16;
        col = b;
      }

      vec3 c = col.rgb;
      float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));

      // 天气调色
      float grey = clamp(uRain * 0.7 + uCloud * 0.25, 0.0, 1.0);
      c = mix(c, vec3(lum), grey * 0.22);
      vec3 warmGrade = c * vec3(1.03, 1.0, 0.94);
      vec3 coolGrade = c * vec3(0.96, 0.99, 1.02);
      c = mix(warmGrade, coolGrade, grey);
      // 柔和 S 曲线 + 雾天暗部抬升
      c = mix(c, c * c * (3.0 - 2.0 * c), 0.18 * (1.0 - uFog * 0.6));
      c = mix(c, uMist, (1.0 - smoothstep(0.0, 0.55, lum)) * uFog * 0.18);

      // 绢纸：横竖经纬纤维 + 细颗粒
      vec2 px = floor(gl_FragCoord.xy);
      float grain = hash12(px) - 0.5;
      float weave = sin(gl_FragCoord.x * 1.9) * sin(gl_FragCoord.y * 2.1);
      float fibre = hash12(floor(gl_FragCoord.xy / vec2(7.0, 1.0))) - 0.5;
      c += grain * 0.016 + weave * 0.0045 + fibre * 0.008;

      // 绢色暗角：晴天淡赭边，雾雨天化作留白雾边
      float vig = length((vUv - 0.5) * vec2(1.15, 1.02));
      float vigMask = smoothstep(0.55, 1.05, vig);
      vec3 silkEdge = vec3(0.62, 0.55, 0.42);
      vec3 vigTint = mix(silkEdge, uMist, clamp(uFog * 0.9 + uRain * 0.4, 0.0, 1.0));
      c = mix(c, vigTint, vigMask * mix(0.07, 0.16, uFog));

      gl_FragColor = vec4(c, col.a);
    }
  `,
};
