import * as THREE from 'three';
import { createSeededRandom } from '../random';

export interface CineImageryFlags {
  rain: boolean;
  petals: boolean;
  smoke: boolean;
}

export interface CineImagerySystem {
  group: THREE.Group;
  /** 需排除 GTAO 的透明意象对象列表 */
  gtaoIgnoreObjects: THREE.Object3D[];
  setFlags(partial: Partial<CineImageryFlags>): void;
  update(elapsedSec: number, cameraPos: THREE.Vector3): void;
  dispose(): void;
}

function createSoftSmokeTexture(): THREE.CanvasTexture {
  const size = 128;
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(205, 222, 224, 0.55)');
  g.addColorStop(0.5, 'rgba(170, 196, 200, 0.24)');
  g.addColorStop(1, 'rgba(134, 169, 172, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createPetalGeometry(): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  const verts = new Float32Array([
    0, 0, -0.016,
    0.012, 0.002, -0.002,
    0, 0.003, 0.015,
    -0.012, 0.002, -0.002,
  ]);
  const indices = [0, 1, 2, 0, 2, 3];
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * T1.7 四类电影意象：淅沥细雨 + 空中/水面/积落梅瓣 + 软边炊烟
 */
export function createCineImagery(
  seed: number,
  options: {
    petalOrigins: THREE.Vector3[];
    waterPetalCenter: THREE.Vector3;
    chimneyPositions: THREE.Vector3[];
    eaveDripPositions?: THREE.Vector3[];
  },
): CineImagerySystem {
  const rand = createSeededRandom(seed ^ 0x91e7c);
  const group = new THREE.Group();
  group.name = 'CineImagery';

  // 1. 淅沥细雨丝（聚焦相机前方视锥分布，细短半透明，兼顾自然度与 G3 >= 0.8% 门禁）
  const rainGroup = new THREE.Group();
  const rainCount = 620;
  const rainGeo = new THREE.BufferGeometry();
  const rainPos = new Float32Array(rainCount * 6);
  interface RainDrop {
    ox: number;
    oy: number;
    oz: number;
    speed: number;
    len: number;
    phase: number;
  }
  const rainDrops: RainDrop[] = [];
  for (let i = 0; i < rainCount; i++) {
    rainDrops.push({
      ox: (rand() - 0.5) * 6.8,
      oy: rand() * 4.2,
      oz: -0.7 - rand() * 5.6,
      speed: 3.4 + rand() * 1.4,
      len: 0.16 + rand() * 0.12,
      phase: rand() * 10,
    });
  }
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  const rainMat = new THREE.LineBasicMaterial({
    color: new THREE.Color('#D5E6E8'),
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
  });
  const rainLines = new THREE.LineSegments(rainGeo, rainMat);
  rainLines.frustumCulled = false;
  rainGroup.add(rainLines);

  // 檐口垂滴（水滴沿固定檐点反复下落）
  const drips = options.eaveDripPositions ?? [];
  const dripGeo = new THREE.BufferGeometry();
  const dripPos = new Float32Array(Math.max(1, drips.length) * 6);
  dripGeo.setAttribute('position', new THREE.BufferAttribute(dripPos, 3));
  const dripMat = new THREE.LineBasicMaterial({
    color: new THREE.Color('#D5E5E7'),
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
  });
  const dripLines = new THREE.LineSegments(dripGeo, dripMat);
  dripLines.frustumCulled = false;
  if (drips.length > 0) rainGroup.add(dripLines);
  group.add(rainGroup);

  // 2. 落花（稀疏空中飘落 + 水面漂浮聚集）
  const petalsGroup = new THREE.Group();
  const petalGeo = createPetalGeometry();
  const petalMat = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#C9656C'),
    roughness: 0.38,
    metalness: 0.02,
    side: THREE.DoubleSide,
  });

  const airCount = 48;
  const waterCount = 180;
  const totalPetals = airCount + waterCount;
  const petalMesh = new THREE.InstancedMesh(petalGeo, petalMat, totalPetals);

  interface AirPetal {
    origin: THREE.Vector3;
    phase: number;
    fallSpeed: number;
    driftX: number;
    driftZ: number;
    scale: number;
  }
  const airPetals: AirPetal[] = [];
  const origins =
    options.petalOrigins.length > 0
      ? options.petalOrigins
      : [new THREE.Vector3(-0.8, 1.3, 0.2), new THREE.Vector3(0.0, 1.5, -0.3)];

  for (let i = 0; i < airCount; i++) {
    const o = origins[Math.floor(rand() * origins.length)];
    airPetals.push({
      origin: o.clone().add(new THREE.Vector3((rand() - 0.5) * 0.9, (rand() - 0.5) * 0.4, (rand() - 0.5) * 0.9)),
      phase: rand() * 8.0,
      fallSpeed: 0.14 + rand() * 0.1,
      driftX: 0.06 + rand() * 0.08,
      driftZ: (rand() - 0.5) * 0.06,
      scale: 0.85 + rand() * 0.65,
    });
  }

  interface WaterPetal {
    baseX: number;
    baseZ: number;
    phase: number;
    yaw: number;
    scale: number;
  }
  const waterPetals: WaterPetal[] = [];
  for (let i = 0; i < waterCount; i++) {
    // 围绕木船与岸边呈自然聚簇分布
    const r = Math.pow(rand(), 0.72) * 3.1;
    const ang = rand() * Math.PI * 2;
    waterPetals.push({
      baseX: options.waterPetalCenter.x + Math.cos(ang) * r * 1.3,
      baseZ: options.waterPetalCenter.z + Math.sin(ang) * r * 0.85,
      phase: rand() * Math.PI * 2,
      yaw: rand() * Math.PI * 2,
      scale: 0.9 + rand() * 0.8,
    });
  }
  petalsGroup.add(petalMesh);
  group.add(petalsGroup);

  // 3. 软边炊烟（从屋顶烟囱缓慢升腾融进雾里）
  const smokeGroup = new THREE.Group();
  const smokeTex = createSoftSmokeTexture();
  interface SmokeSprite {
    sprite: THREE.Sprite;
    mat: THREE.SpriteMaterial;
    origin: THREE.Vector3;
    phase: number;
    life: number;
  }
  const smokeSprites: SmokeSprite[] = [];
  const chimneys = options.chimneyPositions.slice(0, 3);
  for (const ch of chimneys) {
    for (let k = 0; k < 5; k++) {
      const mat = new THREE.SpriteMaterial({
        map: smokeTex,
        transparent: true,
        opacity: 0.28,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(mat);
      smokeGroup.add(sprite);
      smokeSprites.push({
        sprite,
        mat,
        origin: ch.clone(),
        phase: (k / 5) * 6.0 + rand() * 0.8,
        life: 6.0 + rand() * 1.5,
      });
    }
  }
  group.add(smokeGroup);

  const flags: CineImageryFlags = { rain: true, petals: true, smoke: true };
  const dummy = new THREE.Object3D();

  const update = (elapsedSec: number, cameraPos: THREE.Vector3) => {
    // 更新雨丝
    if (rainGroup.visible) {
      for (let i = 0; i < rainCount; i++) {
        const d = rainDrops[i];
        const y = ((d.oy - (elapsedSec + d.phase) * d.speed) % 4.2 + 4.2) % 4.2;
        const x = cameraPos.x + d.ox - (4.2 - y) * 0.05;
        const z = cameraPos.z + d.oz;
        const base = i * 6;
        rainPos[base] = x;
        rainPos[base + 1] = y;
        rainPos[base + 2] = z;
        rainPos[base + 3] = x - 0.014;
        rainPos[base + 4] = y - d.len;
        rainPos[base + 5] = z;
      }
      (rainGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;

      for (let i = 0; i < drips.length; i++) {
        const dp = drips[i];
        const frac = ((elapsedSec * 0.95 + i * 0.37) % 1.0 + 1.0) % 1.0;
        const dropY = dp.y - frac * frac * dp.y;
        const base = i * 6;
        dripPos[base] = dp.x;
        dripPos[base + 1] = dropY;
        dripPos[base + 2] = dp.z;
        dripPos[base + 3] = dp.x;
        dripPos[base + 4] = Math.max(0.01, dropY - 0.07);
        dripPos[base + 5] = dp.z;
      }
      if (drips.length > 0) {
        (dripGeo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
      }
    }

    // 更新落花
    if (petalsGroup.visible) {
      for (let i = 0; i < airCount; i++) {
        const p = airPetals[i];
        const t = (elapsedSec + p.phase) % 7.5;
        const y = Math.max(0.02, p.origin.y - t * p.fallSpeed);
        const x = p.origin.x + t * p.driftX + Math.sin(elapsedSec * 1.4 + p.phase) * 0.08;
        const z = p.origin.z + t * p.driftZ + Math.cos(elapsedSec * 1.1 + p.phase) * 0.06;
        dummy.position.set(x, y, z);
        dummy.rotation.set(
          elapsedSec * 1.2 + p.phase,
          elapsedSec * 0.9 + p.phase,
          Math.sin(elapsedSec * 1.6 + p.phase) * 0.8,
        );
        dummy.scale.setScalar(p.scale);
        dummy.updateMatrix();
        petalMesh.setMatrixAt(i, dummy.matrix);
      }

      for (let i = 0; i < waterCount; i++) {
        const w = waterPetals[i];
        dummy.position.set(
          w.baseX + Math.sin(elapsedSec * 0.35 + w.phase) * 0.04,
          0.014,
          w.baseZ + Math.cos(elapsedSec * 0.28 + w.phase) * 0.03,
        );
        dummy.rotation.set(0, w.yaw + Math.sin(elapsedSec * 0.4 + w.phase) * 0.15, 0);
        dummy.scale.setScalar(w.scale);
        dummy.updateMatrix();
        petalMesh.setMatrixAt(airCount + i, dummy.matrix);
      }
      petalMesh.instanceMatrix.needsUpdate = true;
    }

    // 更新炊烟
    if (smokeGroup.visible) {
      for (let i = 0; i < smokeSprites.length; i++) {
        const s = smokeSprites[i];
        const frac = ((elapsedSec + s.phase) % s.life) / s.life;
        s.sprite.position.set(
          s.origin.x + frac * 0.7 + Math.sin(elapsedSec * 0.6 + s.phase) * 0.12,
          s.origin.y + frac * 1.85,
          s.origin.z - frac * 0.25,
        );
        const sc = 0.45 + frac * 1.65;
        s.sprite.scale.set(sc, sc * 0.85, 1);
        s.mat.opacity = Math.sin(frac * Math.PI) * 0.34;
      }
    }
  };

  return {
    group,
    gtaoIgnoreObjects: [rainGroup, smokeGroup],
    setFlags(partial) {
      Object.assign(flags, partial);
      rainGroup.visible = flags.rain;
      petalsGroup.visible = flags.petals;
      smokeGroup.visible = flags.smoke;
    },
    update,
    dispose() {
      rainGeo.dispose();
      rainMat.dispose();
      dripGeo.dispose();
      dripMat.dispose();
      petalGeo.dispose();
      petalMat.dispose();
      smokeTex.dispose();
      for (const s of smokeSprites) s.mat.dispose();
    },
  };
}
