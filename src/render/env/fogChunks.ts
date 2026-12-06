import * as THREE from 'three';

/**
 * 全局高度雾补丁：在 Three.js 内置 FogExp2 的基础上叠加「贴水面的低空水汽」。
 * - 通过改写 ShaderChunk 让所有使用 fog 的材质（含 Sprite / Points / 自定义 ShaderMaterial）自动获得高度雾；
 * - 高度雾强度与 fogDensity 绑定，因此微缩搭建模式（低密度）只有淡淡水汽，入画游览（高密度）则烟雨朦胧；
 * - 必须在任何材质首次编译之前调用。
 */
let installed = false;

// 高度雾衰减（世界单位，1 层楼 ≈ 0.88）
const HF_FALLOFF = '1.05';
// 高度雾随视距累积的倍率
const HF_SCALE = '2.2';
// 高度雾最大不透明度
const HF_MAX = '0.82';

export function installHeightFog(): void {
  if (installed) return;
  installed = true;

  THREE.ShaderChunk.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
  varying float vFogDepth;
  varying float vFogWorldY;
#endif
`;

  // 由视空间位置反推世界高度：viewMatrix 为刚体变换，world = R^T * (view - t)
  THREE.ShaderChunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vFogWorldY = ( transpose( mat3( viewMatrix ) ) * ( mvPosition.xyz - viewMatrix[ 3 ].xyz ) ).y;
#endif
`;

  THREE.ShaderChunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  varying float vFogWorldY;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
#endif
`;

  THREE.ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
    float hFog = exp( - max( vFogWorldY, 0.0 ) * ${HF_FALLOFF} ) * ( 1.0 - exp( - vFogDepth * fogDensity * ${HF_SCALE} ) );
    fogFactor = 1.0 - ( 1.0 - fogFactor ) * ( 1.0 - hFog * ${HF_MAX} );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
#endif
`;
}
