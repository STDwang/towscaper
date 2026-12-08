import * as THREE from 'three';
import { PALETTE_CATALOG, type LegacyPaletteId, type PaletteId } from '../../../game/types';
import type { ProceduralTextures } from './textures';

export interface PaletteMaterialSet {
  wall: THREE.MeshStandardMaterial;
  wallAo: THREE.MeshStandardMaterial;
  roofPrimary: THREE.MeshStandardMaterial;
  roofPrimaryAo: THREE.MeshStandardMaterial;
  roofSecondary: THREE.MeshStandardMaterial;
  wood: THREE.MeshStandardMaterial;
  stone: THREE.MeshStandardMaterial;
  stoneAo: THREE.MeshStandardMaterial;
}

export interface JiangnanMaterialLibrary {
  palettes: Record<LegacyPaletteId, PaletteMaterialSet>;
  stiltIron: THREE.MeshStandardMaterial;
  inkLine: THREE.LineBasicMaterial;
  stiltRipple: THREE.MeshBasicMaterial;
  lantern: THREE.MeshStandardMaterial;
  windowPaper: THREE.MeshStandardMaterial;
  edgeHighlight: THREE.MeshBasicMaterial;
  contactAo: THREE.MeshBasicMaterial;
  shoreFoam: THREE.MeshBasicMaterial;
  shoreRippleOuter: THREE.MeshBasicMaterial;
  bridgeStone: THREE.MeshStandardMaterial;
  bridgeStoneAo: THREE.MeshStandardMaterial;
  bridgeTrim: THREE.MeshStandardMaterial;
  brassFinial: THREE.MeshStandardMaterial;
  lotusLeaf: THREE.MeshStandardMaterial;
  lotusLeafDark: THREE.MeshStandardMaterial;
  lotusPetalOuter: THREE.MeshStandardMaterial;
  lotusPetalInner: THREE.MeshStandardMaterial;
  lotusCenter: THREE.MeshStandardMaterial;
  koiWhite: THREE.MeshStandardMaterial;
  koiRed: THREE.MeshStandardMaterial;
  boatWood: THREE.MeshStandardMaterial;
  boatAwning: THREE.MeshStandardMaterial;
  willowTrunk: THREE.MeshStandardMaterial;
  willowLeaf: THREE.MeshStandardMaterial;
  sparrowBody: THREE.MeshStandardMaterial;
  sparrowWing: THREE.MeshStandardMaterial;
  sparrowBelly: THREE.MeshStandardMaterial;
  sparrowBeak: THREE.MeshStandardMaterial;
  smokeWisp: THREE.MeshBasicMaterial;
  riverLantern: THREE.MeshBasicMaterial;
  cordDark: THREE.MeshBasicMaterial;
  updateAtmosphere: (nightFactor: number, elapsedTime: number) => void;
  /** 雨天湿润度 0..1：屋瓦与石面变深、更光滑，可映出天光 */
  setWetness: (wetness: number) => void;
  dispose: () => void;
}

const DAY_LANTERN_COLOR = new THREE.Color('#C84B31');
const NIGHT_LANTERN_COLOR = new THREE.Color('#E87B49');
const NIGHT_LANTERN_EMISSIVE = new THREE.Color('#FFB85C');

const DAY_WINDOW_COLOR = new THREE.Color('#DCE4E2');
const NIGHT_WINDOW_COLOR = new THREE.Color('#FFE2AC');
const NIGHT_WINDOW_EMISSIVE = new THREE.Color('#FFAA44');

// Rich painterly cool teal-slate shadows (day) -> velvet indigo shadows (night)
const DAY_SHADOW_TINT = new THREE.Color('#3B5E73');
const NIGHT_SHADOW_TINT = new THREE.Color('#0E1B32');
const DAY_FOAM_COLOR = new THREE.Color('#F0F7F6');
const NIGHT_FOAM_COLOR = new THREE.Color('#47657E');

export function createMaterialLibrary(textures: ProceduralTextures): JiangnanMaterialLibrary {
  const disposable: THREE.Material[] = [];
  const sharedUniforms = {
    uShadowTint: { value: DAY_SHADOW_TINT.clone() },
    uNightFactor: { value: 0 },
    uWetness: { value: 0 },
  };

  const track = <T extends THREE.Material>(m: T): T => {
    disposable.push(m);
    return m;
  };

  /**
   * PixelCore-inspired chromatic shadow & hand-painted ink-wash Light Operator:
   * Infuses shaded planes with luminous cool celadon-indigo (never flat muddy grey)
   * and gives sunlit highlights subtle warm watercolor crispness.
   */
  const applyStylizedInkShading = (mat: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial => {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uShadowTint = sharedUniforms.uShadowTint;
      shader.uniforms.uNightFactor = sharedUniforms.uNightFactor;
      shader.uniforms.uWetness = sharedUniforms.uWetness;
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform vec3 uShadowTint;
           uniform float uNightFactor;
           uniform float uWetness;`,
        )
        .replace(
          '#include <dithering_fragment>',
          `float lum = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
           float shadowWeight = (1.0 - smoothstep(0.06, 0.54, lum)) * mix(0.24, 0.28, uNightFactor);
           gl_FragColor.rgb = mix(gl_FragColor.rgb, gl_FragColor.rgb * 0.66 + uShadowTint * 0.38, shadowWeight);
           // 受光面淡淡的暖绢色高光，雨天整体略深并偏冷
           float sunWeight = smoothstep(0.58, 0.95, lum) * 0.1 * (1.0 - uWetness * 0.6);
           gl_FragColor.rgb = mix(gl_FragColor.rgb, gl_FragColor.rgb * vec3(1.05, 1.0, 0.9), sunWeight);
           gl_FragColor.rgb *= mix(vec3(1.0), vec3(0.9, 0.93, 0.95), uWetness);
           #include <dithering_fragment>`,
        );
    };
    return mat;
  };

  const makeMat = (
    params: THREE.MeshStandardMaterialParameters,
    stylized = true,
  ): THREE.MeshStandardMaterial => {
    const m = new THREE.MeshStandardMaterial(params);
    if (stylized) applyStylizedInkShading(m);
    return track(m);
  };

  const buildPalette = (id: PaletteId): PaletteMaterialSet => {
    const spec = PALETTE_CATALOG[id];
    const wallBase: THREE.MeshStandardMaterialParameters = {
      color: spec.wall,
      map: textures.wallAlbedo,
      bumpMap: textures.paperBump,
      bumpScale: 0.022,
      roughnessMap: textures.paperBump,
      roughness: 0.9,
      metalness: 0.01,
      side: THREE.DoubleSide,
    };
    const roofBase: THREE.MeshStandardMaterialParameters = {
      color: spec.roofPrimary,
      map: textures.roofAlbedo,
      bumpMap: textures.tileBump,
      bumpScale: 0.032,
      roughnessMap: textures.paperBump,
      roughness: 0.85,
      metalness: 0.03,
      side: THREE.DoubleSide,
    };
    const stoneBase: THREE.MeshStandardMaterialParameters = {
      color: spec.stone,
      map: textures.stoneAlbedo,
      bumpMap: textures.stoneBump,
      bumpScale: 0.03,
      roughnessMap: textures.paperBump,
      roughness: 0.91,
      metalness: 0.02,
      side: THREE.DoubleSide,
    };

    return {
      wall: makeMat(wallBase),
      wallAo: makeMat({ ...wallBase, vertexColors: true }),
      roofPrimary: makeMat(roofBase),
      roofPrimaryAo: makeMat({ ...roofBase, vertexColors: true }),
      roofSecondary: makeMat({
        color: spec.roofSecondary,
        map: textures.roofAlbedo,
        bumpMap: textures.tileBump,
        bumpScale: 0.024,
        roughnessMap: textures.paperBump,
        roughness: 0.88,
        metalness: 0.03,
        side: THREE.DoubleSide,
      }),
      wood: makeMat({
        color: spec.wood,
        map: textures.woodAlbedo,
        bumpMap: textures.paperBump,
        bumpScale: 0.018,
        roughnessMap: textures.paperBump,
        roughness: 0.84,
        metalness: 0.02,
        side: THREE.DoubleSide,
      }),
      stone: makeMat(stoneBase),
      stoneAo: makeMat({ ...stoneBase, vertexColors: true }),
    };
  };

  const palettes: Record<LegacyPaletteId, PaletteMaterialSet> = {
    ink: buildPalette('ink'),
    wood: buildPalette('wood'),
    slate: buildPalette('slate'),
  };

  // Dark forged-iron / charred-cedar structural timber for Jiangnan stilt towers & corbel brackets
  const stiltIron = makeMat({
    color: '#2E3940',
    map: textures.woodAlbedo,
    bumpMap: textures.paperBump,
    bumpScale: 0.02,
    roughness: 0.82,
    metalness: 0.14,
    side: THREE.DoubleSide,
  });

  // Hand-inked architectural pen outline material (钢笔淡彩勾线)
  const inkLine = track(
    new THREE.LineBasicMaterial({
      color: '#1A242C',
      transparent: true,
      opacity: 0.54,
    }),
  );

  // Concentric painterly foam collar around stilt legs plunging into water
  const stiltRipple = track(
    new THREE.MeshBasicMaterial({
      map: textures.stiltRipple,
      color: DAY_FOAM_COLOR.clone(),
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  const lantern = makeMat(
    {
      color: DAY_LANTERN_COLOR.clone(),
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0,
      bumpMap: textures.paperBump,
      bumpScale: 0.01,
      roughness: 0.68,
      metalness: 0.02,
      side: THREE.DoubleSide,
    },
    false,
  );

  const windowPaper = makeMat(
    {
      color: DAY_WINDOW_COLOR.clone(),
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0,
      roughness: 0.72,
      metalness: 0.04,
      side: THREE.DoubleSide,
    },
    false,
  );

  const edgeHighlight = track(
    new THREE.MeshBasicMaterial({
      color: '#FBF7EE',
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
    }),
  );

  const contactAo = track(
    new THREE.MeshBasicMaterial({
      map: textures.contactAo,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );

  const shoreFoam = track(
    new THREE.MeshBasicMaterial({
      color: DAY_FOAM_COLOR.clone(),
      transparent: true,
      opacity: 0.56,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  const shoreRippleOuter = track(
    new THREE.MeshBasicMaterial({
      color: DAY_FOAM_COLOR.clone(),
      transparent: true,
      opacity: 0.24,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  );

  const bridgeBase: THREE.MeshStandardMaterialParameters = {
    color: '#A5AEAC',
    map: textures.stoneAlbedo,
    bumpMap: textures.stoneBump,
    bumpScale: 0.026,
    roughnessMap: textures.paperBump,
    roughness: 0.89,
    metalness: 0.02,
    side: THREE.DoubleSide,
  };
  const bridgeStone = makeMat(bridgeBase);
  const bridgeStoneAo = makeMat({ ...bridgeBase, vertexColors: true });

  const bridgeTrim = makeMat({
    color: '#BEC6C3',
    map: textures.wallAlbedo,
    bumpMap: textures.paperBump,
    bumpScale: 0.016,
    roughnessMap: textures.paperBump,
    roughness: 0.86,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  const brassFinial = makeMat(
    {
      color: '#C2A36B',
      roughness: 0.34,
      metalness: 0.58,
      side: THREE.DoubleSide,
    },
    false,
  );

  const lotusLeaf = makeMat({
    color: '#4F7A61',
    bumpMap: textures.paperBump,
    bumpScale: 0.012,
    roughness: 0.78,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  const lotusLeafDark = makeMat({
    color: '#3B614B',
    bumpMap: textures.paperBump,
    bumpScale: 0.012,
    roughness: 0.82,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  const lotusPetalOuter = makeMat({
    color: '#ECC2CA',
    roughness: 0.7,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  const lotusPetalInner = makeMat({
    color: '#F8ECEF',
    roughness: 0.66,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  const lotusCenter = makeMat({
    color: '#DDB860',
    roughness: 0.75,
    metalness: 0.05,
  });

  const koiWhite = makeMat(
    {
      color: '#F5EFE6',
      roughness: 0.38,
      metalness: 0.04,
    },
    false,
  );

  const koiRed = makeMat(
    {
      color: '#D44D34',
      roughness: 0.4,
      metalness: 0.04,
    },
    false,
  );

  const boatWood = makeMat({
    color: '#563D2E',
    map: textures.woodAlbedo,
    bumpMap: textures.paperBump,
    bumpScale: 0.016,
    roughness: 0.84,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  const boatAwning = makeMat({
    color: '#383836',
    map: textures.roofAlbedo,
    bumpMap: textures.tileBump,
    bumpScale: 0.018,
    roughness: 0.87,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  const willowTrunk = makeMat({
    color: '#634D3C',
    map: textures.woodAlbedo,
    bumpMap: textures.paperBump,
    bumpScale: 0.018,
    roughness: 0.9,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  const willowLeaf = makeMat({
    color: '#648B6E',
    bumpMap: textures.paperBump,
    bumpScale: 0.01,
    roughness: 0.84,
    metalness: 0.02,
    transparent: true,
    opacity: 0.92,
    side: THREE.DoubleSide,
  });

  const sparrowBody = makeMat({
    color: '#8C684A',
    roughness: 0.88,
    metalness: 0.01,
    side: THREE.DoubleSide,
  }, false);

  const sparrowWing = makeMat({
    color: '#594438',
    roughness: 0.9,
    metalness: 0.01,
    side: THREE.DoubleSide,
  }, false);

  const sparrowBelly = makeMat({
    color: '#D6C19B',
    roughness: 0.92,
    metalness: 0,
    side: THREE.DoubleSide,
  }, false);

  const sparrowBeak = makeMat(
    {
      color: '#B47B3F',
      roughness: 0.72,
      metalness: 0,
      side: THREE.DoubleSide,
    },
    false,
  );

  const smokeWisp = track(
    new THREE.MeshBasicMaterial({
      color: '#EEF4F5',
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    }),
  );

  const riverLantern = track(
    new THREE.MeshBasicMaterial({
      color: '#FFCA78',
      transparent: true,
      opacity: 0,
    }),
  );

  const cordDark = track(
    new THREE.MeshBasicMaterial({
      color: '#20262B',
    }),
  );

  const updateAtmosphere = (nightFactor: number, elapsedTime: number) => {
    const t = THREE.MathUtils.clamp(nightFactor, 0, 1);

    sharedUniforms.uNightFactor.value = t;
    sharedUniforms.uShadowTint.value.copy(DAY_SHADOW_TINT).lerp(NIGHT_SHADOW_TINT, t);

    lantern.color.copy(DAY_LANTERN_COLOR).lerp(NIGHT_LANTERN_COLOR, t);
    lantern.emissive.copy(NIGHT_LANTERN_EMISSIVE);
    lantern.emissiveIntensity = 0.08 + t * 2.25;

    windowPaper.color.copy(DAY_WINDOW_COLOR).lerp(NIGHT_WINDOW_COLOR, t);
    windowPaper.emissive.copy(NIGHT_WINDOW_EMISSIVE);
    windowPaper.emissiveIntensity = t * 1.8;

    inkLine.opacity = THREE.MathUtils.lerp(0.54, 0.28, t);
    edgeHighlight.opacity = THREE.MathUtils.lerp(0.65, 0.22, t);
    contactAo.opacity = THREE.MathUtils.lerp(0.4, 0.24, t);

    // Gently breathing shoreline foam & stilt ripple collars
    const foamPulse = 0.86 + Math.sin(elapsedTime * 1.8) * 0.14;
    shoreFoam.color.copy(DAY_FOAM_COLOR).lerp(NIGHT_FOAM_COLOR, t);
    shoreFoam.opacity = THREE.MathUtils.lerp(0.56, 0.28, t) * foamPulse;

    shoreRippleOuter.color.copy(DAY_FOAM_COLOR).lerp(NIGHT_FOAM_COLOR, t);
    shoreRippleOuter.opacity = THREE.MathUtils.lerp(0.24, 0.12, t) * foamPulse;

    stiltRipple.color.copy(DAY_FOAM_COLOR).lerp(NIGHT_FOAM_COLOR, t);
    stiltRipple.opacity = THREE.MathUtils.lerp(0.84, 0.42, t) * foamPulse;

    smokeWisp.opacity = Math.max(0, (1 - t * 1.3) * 0.22);
    riverLantern.opacity = Math.max(0, (t - 0.12) / 0.88) * 0.96;
  };

  // 记录可被雨打湿表面的干燥粗糙度
  const wettable: Array<{ mat: THREE.MeshStandardMaterial; dry: number; wet: number }> = [];
  for (const set of Object.values(palettes)) {
    for (const m of [set.roofPrimary, set.roofPrimaryAo, set.roofSecondary]) {
      wettable.push({ mat: m, dry: m.roughness, wet: 0.42 });
    }
    for (const m of [set.stone, set.stoneAo]) wettable.push({ mat: m, dry: m.roughness, wet: 0.55 });
  }
  for (const m of [bridgeStone, bridgeStoneAo, boatAwning, boatWood]) {
    wettable.push({ mat: m, dry: m.roughness, wet: 0.5 });
  }
  let lastWetness = -1;
  const setWetness = (wetness: number) => {
    const w = THREE.MathUtils.clamp(wetness, 0, 1);
    if (Math.abs(w - lastWetness) < 0.002) return;
    lastWetness = w;
    sharedUniforms.uWetness.value = w;
    for (const entry of wettable) {
      entry.mat.roughness = THREE.MathUtils.lerp(entry.dry, entry.wet, w);
      entry.mat.envMapIntensity = 1 + w * 0.8;
    }
  };

  return {
    palettes,
    stiltIron,
    inkLine,
    stiltRipple,
    lantern,
    windowPaper,
    edgeHighlight,
    contactAo,
    shoreFoam,
    shoreRippleOuter,
    bridgeStone,
    bridgeStoneAo,
    bridgeTrim,
    brassFinial,
    lotusLeaf,
    lotusLeafDark,
    lotusPetalOuter,
    lotusPetalInner,
    lotusCenter,
    koiWhite,
    koiRed,
    boatWood,
    boatAwning,
    willowTrunk,
    willowLeaf,
    sparrowBody,
    sparrowWing,
    sparrowBelly,
    sparrowBeak,
    smokeWisp,
    riverLantern,
    cordDark,
    updateAtmosphere,
    setWetness,
    dispose: () => {
      for (const m of disposable) m.dispose();
    },
  };
}
