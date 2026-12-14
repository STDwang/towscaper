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
      // 微缩移轴景深：中心对焦带保持墨线锐利，上下远近景柔和虚化（9-tap 圆盘采样）
      float distFocus = abs(vUv.y - 0.49);
      float blurAmt = smoothstep(0.22, 0.56, distFocus) * 3.0;
      vec2 texel = vec2(1.0) / max(uResolution, vec2(1.0));
      vec4 col = texture2D(tDiffuse, vUv);
      if (blurAmt > 0.02) {
        vec2 o = texel * blurAmt;
        vec2 d = o * 0.7071;
        vec4 b = col * 0.24;
        b += texture2D(tDiffuse, vUv + vec2(0.0, o.y)) * 0.11;
        b += texture2D(tDiffuse, vUv - vec2(0.0, o.y)) * 0.11;
        b += texture2D(tDiffuse, vUv + vec2(o.x, 0.0)) * 0.11;
        b += texture2D(tDiffuse, vUv - vec2(o.x, 0.0)) * 0.11;
        b += texture2D(tDiffuse, vUv + vec2(d.x, d.y)) * 0.08;
        b += texture2D(tDiffuse, vUv + vec2(-d.x, d.y)) * 0.08;
        b += texture2D(tDiffuse, vUv + vec2(d.x, -d.y)) * 0.08;
        b += texture2D(tDiffuse, vUv + vec2(-d.x, -d.y)) * 0.08;
        col = b;
      }

      vec3 c = col.rgb;
      float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));

      // 天气与暖绢色彩分级（对标 Tiny Glade 柔和暖光与微缩胶片质感）
      float grey = clamp(uRain * 0.65 + uCloud * 0.22, 0.0, 1.0);
      c = mix(c, vec3(lum), grey * 0.18);
      vec3 warmGrade = c * vec3(1.045, 1.01, 0.935) + vec3(0.008, 0.004, -0.004) * (1.0 - uNight);
      vec3 coolGrade = c * vec3(0.97, 0.995, 1.025);
      c = mix(warmGrade, coolGrade, grey * 0.85);
      // 高光微染暖金绢光（昼/暮），暗部柔和不死黑
      float hiMask = smoothstep(0.45, 0.95, lum) * (1.0 - uNight * 0.65);
      c = mix(c, c + vec3(0.025, 0.016, 0.0), hiMask * (1.0 - grey * 0.5));
      // 柔和 S 曲线 + 雾天暗部抬升
      c = mix(c, c * c * (3.0 - 2.0 * c), 0.16 * (1.0 - uFog * 0.6));
      c = mix(c, uMist, (1.0 - smoothstep(0.0, 0.55, lum)) * uFog * 0.18);

      // 绢纸：横竖经纬纤维 + 细颗粒
      vec2 px = floor(gl_FragCoord.xy);
      float grain = hash12(px) - 0.5;
      float weave = sin(gl_FragCoord.x * 1.9) * sin(gl_FragCoord.y * 2.1);
      float fibre = hash12(floor(gl_FragCoord.xy / vec2(7.0, 1.0))) - 0.5;
      c += grain * 0.015 + weave * 0.004 + fibre * 0.007;

      // 绢色暗角：晴天淡赭边，雾雨天化作留白雾边
      float vig = length((vUv - 0.5) * vec2(1.15, 1.02));
      float vigMask = smoothstep(0.55, 1.05, vig);
      vec3 silkEdge = vec3(0.62, 0.55, 0.42);
      vec3 vigTint = mix(silkEdge, uMist, clamp(uFog * 0.9 + uRain * 0.4, 0.0, 1.0));
      c = mix(c, vigTint, vigMask * mix(0.08, 0.16, uFog));

      gl_FragColor = vec4(c, col.a);
    }
  `,
};
