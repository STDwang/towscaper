import * as THREE from 'three';

export interface InkSkyDome {
  mesh: THREE.Mesh;
  update: (nightFactor: number, elapsedTime: number) => void;
  dispose: () => void;
}

export interface RippledWaterSystem {
  group: THREE.Group;
  waterMesh: THREE.Mesh;
  reflectionVeilMat: THREE.MeshBasicMaterial;
  update: (nightFactor: number, elapsedTime: number) => void;
  dispose: () => void;
}

/**
 * Procedural Jiangnan Ink-Wash Sky Dome with layered misty mountain silhouettes (远山淡影),
 * warm daytime sun mist halo, and deep indigo night sky with moon glow & gentle twinkling stars.
 */
export function createInkSkyDome(): InkSkyDome {
  const uniforms = {
    uNight: { value: 0 },
    uTime: { value: 0 },
  };

  const geo = new THREE.SphereGeometry(88, 36, 24);
  const mat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform float uNight;
      uniform float uTime;
      varying vec3 vWorldDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      // Smooth multi-harmonic Jiangnan ink mountain ridge
      float mountainRidge(float angle, float seed, float amp, float baseH) {
        float h = sin(angle * 3.0 + seed) * 0.45
                + sin(angle * 7.0 - seed * 1.7) * 0.28
                + sin(angle * 13.0 + seed * 2.3) * 0.14
                + cos(angle * 21.0 - seed * 0.9) * 0.06;
        return baseH + h * amp;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float elev = clamp(dir.y, -0.2, 1.0);
        float azim = atan(dir.z, dir.x);

        // Day vs Night sky gradients (strictly low-saturation Song celadon & velvet indigo)
        vec3 dayHorizon = vec3(0.855, 0.898, 0.902); // #DAE5E6
        vec3 dayZenith  = vec3(0.735, 0.822, 0.848); // #BBD2D8
        vec3 dayWater   = vec3(0.76, 0.835, 0.845);

        vec3 nightHorizon = vec3(0.085, 0.135, 0.215); // #162237
        vec3 nightZenith  = vec3(0.038, 0.062, 0.115); // #0A101D
        vec3 nightWater   = vec3(0.055, 0.095, 0.155);

        float upGrad = smoothstep(0.0, 0.55, max(elev, 0.0));
        vec3 daySky = mix(dayHorizon, dayZenith, upGrad);
        vec3 nightSky = mix(nightHorizon, nightZenith, upGrad);

        // Below horizon blends softly into misty water tone
        float below = smoothstep(0.0, -0.18, elev);
        daySky = mix(daySky, dayWater, below);
        nightSky = mix(nightSky, nightWater, below);

        vec3 sky = mix(daySky, nightSky, uNight);

        // Subtle warm daytime mist sun glow / cool silver night moon glow
        vec3 sunDir = normalize(vec3(0.55, 0.42, 0.45));
        float sunDot = max(dot(dir, sunDir), 0.0);
        sky += vec3(1.0, 0.95, 0.84) * pow(sunDot, 10.0) * 0.14 * (1.0 - uNight);

        vec3 moonDir = normalize(vec3(-0.45, 0.48, -0.58));
        float moonDot = max(dot(dir, moonDir), 0.0);
        sky += vec3(0.62, 0.78, 0.98) * pow(moonDot, 16.0) * 0.24 * uNight;
        sky += vec3(0.88, 0.94, 1.0) * smoothstep(0.9975, 0.9992, moonDot) * 0.65 * uNight;

        // Delicate twinkling stars in Night Mode above mountains
        if (uNight > 0.05 && elev > 0.14) {
          vec2 starUv = vec2(azim * 26.0, elev * 46.0);
          vec2 cell = floor(starUv);
          vec2 f = fract(starUv) - 0.5;
          float rnd = hash21(cell);
          if (rnd > 0.962) {
            float d = length(f);
            float twinkle = 0.65 + 0.35 * sin(uTime * (1.5 + rnd * 3.0) + rnd * 40.0);
            float star = smoothstep(0.16, 0.02, d) * twinkle * smoothstep(0.14, 0.28, elev);
            sky += vec3(0.85, 0.91, 1.0) * star * uNight * 0.7;
          }
        }

        // Three layered Jiangnan ink-wash mountain silhouettes (远山淡影)
        float mFar  = mountainRidge(azim, 1.2, 0.068, 0.095);
        float mMid  = mountainRidge(azim, 3.8, 0.048, 0.058);
        float mNear = mountainRidge(azim, 6.1, 0.032, 0.028);

        vec3 farCol  = mix(vec3(0.74, 0.815, 0.83), vec3(0.068, 0.11, 0.175), uNight);
        vec3 midCol  = mix(vec3(0.66, 0.755, 0.778), vec3(0.052, 0.088, 0.145), uNight);
        vec3 nearCol = mix(vec3(0.60, 0.705, 0.73), vec3(0.042, 0.072, 0.12), uNight);

        // Soft mist fades mountain base back into horizon haze
        float baseMist = smoothstep(-0.01, 0.055, elev);
        float farMask  = smoothstep(mFar + 0.008, mFar - 0.006, elev) * baseMist;
        float midMask  = smoothstep(mMid + 0.007, mMid - 0.005, elev) * baseMist;
        float nearMask = smoothstep(mNear + 0.006, mNear - 0.004, elev) * baseMist;

        sky = mix(sky, farCol, farMask * 0.55);
        sky = mix(sky, midCol, midMask * 0.65);
        sky = mix(sky, nearCol, nearMask * 0.52);

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = -10;

  return {
    mesh,
    update: (nightFactor: number, elapsedTime: number) => {
      uniforms.uNight.value = nightFactor;
      uniforms.uTime.value = elapsedTime;
    },
    dispose: () => {
      geo.dispose();
      mat.dispose();
    },
  };
}

/**
 * Translucent rippled Jiangnan water surface designed to work in harmony with the
 * live inverted planar reflection layer beneath y = 0:
 * - Sinusoidal vertex & normal waves with grazing Fresnel sky reflections
 * - Shallow celadon-jade near the town -> deeper atmospheric misty teal at horizon
 * - Soft depth-absorption veil beneath water so deep architectural reflections fade naturally
 */
export function createRippledWaterSystem(): RippledWaterSystem {
  const group = new THREE.Group();

  const uniforms = {
    uTime: { value: 0 },
    uNight: { value: 0 },
    uShallowColor: { value: new THREE.Color('#5A9094') },
    uDeepColor: { value: new THREE.Color('#3B6D75') },
    uHorizonGlow: { value: new THREE.Color('#B7D4D6') },
  };

  const dayShallow = new THREE.Color('#5A9094');
  const nightShallow = new THREE.Color('#14283D');
  const dayDeep = new THREE.Color('#3B6D75');
  const nightDeep = new THREE.Color('#091322');
  const dayGlow = new THREE.Color('#B7D4D6');
  const nightGlow = new THREE.Color('#182C44');
  const dayBed = new THREE.Color('#2B525A');
  const nightBed = new THREE.Color('#060D18');

  // Deep underwater circular pond bed (zero square horizon corners at any camera tilt)
  const bedGeo = new THREE.CircleGeometry(94, 64);
  bedGeo.rotateX(-Math.PI / 2);
  const bedMat = new THREE.MeshBasicMaterial({
    color: dayBed.clone(),
  });
  const bedMesh = new THREE.Mesh(bedGeo, bedMat);
  bedMesh.position.y = -3.8;
  group.add(bedMesh);

  // Mid-depth semi-transparent water veil softening distant deep parts of the planar reflection
  const veilGeo = new THREE.CircleGeometry(90, 64);
  veilGeo.rotateX(-Math.PI / 2);
  const reflectionVeilMat = new THREE.MeshBasicMaterial({
    color: dayDeep.clone(),
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
  });
  const veilMesh = new THREE.Mesh(veilGeo, reflectionVeilMat);
  veilMesh.position.y = -1.45;
  group.add(veilMesh);

  // Main translucent rippled water plane at y = 0 (expansive circular fade into horizon mist)
  const waterGeo = new THREE.PlaneGeometry(190, 190, 64, 64);
  waterGeo.rotateX(-Math.PI / 2);

  const waterMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    transparent: true,
    opacity: 0.68,
    roughness: 0.82,
    metalness: 0.02,
    envMapIntensity: 0.14,
    depthWrite: false,
  });

  waterMat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uNight = uniforms.uNight;
    shader.uniforms.uShallowColor = uniforms.uShallowColor;
    shader.uniforms.uDeepColor = uniforms.uDeepColor;
    shader.uniforms.uHorizonGlow = uniforms.uHorizonGlow;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uTime;
         varying vec3 vWaterWorldPos;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
         // Gentle ultra-broad swell (zero high-frequency vertex-grid aliasing dots!)
         float swell = sin(position.x * 0.14 + uTime * 0.65) * 0.006
                     + cos(position.z * 0.12 - uTime * 0.52) * 0.005;
         transformed.y += swell;
         vWaterWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
         uniform float uTime;
         uniform float uNight;
         uniform vec3 uShallowColor;
         uniform vec3 uDeepColor;
         uniform vec3 uHorizonGlow;
         varying vec3 vWaterWorldPos;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         float dist = length(vWaterWorldPos.xz);
         float radial = smoothstep(2.4, 18.0, dist);
         vec3 baseWater = mix(uShallowColor, uDeepColor, radial);

         // Silky smooth per-pixel watercolor wash currents (domain-warped, zero repeating dots)
         vec2 wp = vWaterWorldPos.xz;
         float warp = sin(wp.x * 0.21 + wp.y * 0.17 + uTime * 0.26) * 1.4
                    + cos(wp.x * 0.13 - wp.y * 0.25 - uTime * 0.19) * 0.9;
         float stream = sin((wp.y * 1.25 - wp.x * 0.55) + warp + uTime * 0.45);
         float silk = smoothstep(0.62, 0.99, stream) * (1.0 - radial * 0.78);
         baseWater += mix(vec3(0.026, 0.036, 0.036), vec3(0.02, 0.034, 0.056), uNight) * silk;

         // Grazing Fresnel & smooth circular far-horizon mist fade (zero hard water border!)
         vec3 viewV = normalize(cameraPosition - vWaterWorldPos);
         float fresnel = pow(1.0 - clamp(viewV.y, 0.0, 1.0), 3.0);
         float horizonBlend = smoothstep(38.0, 82.0, dist);
         diffuseColor.rgb = mix(baseWater, uHorizonGlow, clamp(fresnel * 0.36 + horizonBlend * 0.86, 0.0, 1.0));
         diffuseColor.a = mix(0.56, 0.92, radial * 0.75 + fresnel * 0.25) * (1.0 - smoothstep(82.0, 94.0, dist));`,
      );
  };

  const waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.y = 0;
  waterMesh.receiveShadow = true;
  waterMesh.renderOrder = 2;
  group.add(waterMesh);

  return {
    group,
    waterMesh,
    reflectionVeilMat,
    update: (nightFactor: number, elapsedTime: number) => {
      const t = THREE.MathUtils.clamp(nightFactor, 0, 1);
      uniforms.uTime.value = elapsedTime;
      uniforms.uNight.value = t;
      uniforms.uShallowColor.value.copy(dayShallow).lerp(nightShallow, t);
      uniforms.uDeepColor.value.copy(dayDeep).lerp(nightDeep, t);
      uniforms.uHorizonGlow.value.copy(dayGlow).lerp(nightGlow, t);
      waterMat.envMapIntensity = THREE.MathUtils.lerp(0.62, 0.24, t);
      bedMat.color.copy(dayBed).lerp(nightBed, t);
      reflectionVeilMat.color.copy(dayDeep).lerp(nightDeep, t);
    },
    dispose: () => {
      bedGeo.dispose();
      bedMat.dispose();
      veilGeo.dispose();
      reflectionVeilMat.dispose();
      waterGeo.dispose();
      waterMat.dispose();
    },
  };
}
