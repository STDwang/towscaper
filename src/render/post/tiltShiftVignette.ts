import * as THREE from 'three';

/**
 * 搭建模式移轴虚化 + 宣纸颗粒 + 柔和暗角后处理 Shader（原样自 JiangnanEngine.ts 拆出）
 */
export const TiltShiftVignetteShader = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uNight: { value: 0 },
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
    varying vec2 vUv;

    void main() {
      // Gentle miniature tilt-shift vertical focus band around center (y ~ 0.48)
      float distFocus = abs(vUv.y - 0.48);
      float blurAmt = smoothstep(0.24, 0.56, distFocus) * 1.45;
      vec2 texel = vec2(1.0) / max(uResolution, vec2(1.0));

      vec4 col = texture2D(tDiffuse, vUv) * 0.40;
      col += texture2D(tDiffuse, vUv + vec2(0.0, texel.y * blurAmt)) * 0.15;
      col += texture2D(tDiffuse, vUv - vec2(0.0, texel.y * blurAmt)) * 0.15;
      col += texture2D(tDiffuse, vUv + vec2(texel.x * blurAmt, 0.0)) * 0.15;
      col += texture2D(tDiffuse, vUv - vec2(texel.x * blurAmt, 0.0)) * 0.15;

      // Subtle handmade Xuan-paper watercolor granulation grain
      float grain = fract(sin(dot(floor(gl_FragCoord.xy), vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
      col.rgb += grain * mix(0.018, 0.012, uNight);

      // Subtle poetic corner vignette (soft cool-jade mist in day, deep indigo frame at night)
      float vig = length((vUv - 0.5) * vec2(1.18, 1.05));
      float vigMask = smoothstep(0.46, 0.94, vig) * mix(0.14, 0.26, uNight);
      vec3 vigTint = mix(vec3(0.42, 0.58, 0.61), vec3(0.03, 0.05, 0.10), uNight);
      col.rgb = mix(col.rgb, vigTint, vigMask);

      gl_FragColor = col;
    }
  `,
};
