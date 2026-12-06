import * as THREE from 'three';

import woodDiffUrl from '../../../assets/textures/cine/weathered_brown_planks_diff_1k.jpg?url';
import woodNorUrl from '../../../assets/textures/cine/weathered_brown_planks_nor_gl_1k.jpg?url';
import woodRoughUrl from '../../../assets/textures/cine/weathered_brown_planks_rough_1k.jpg?url';

import stoneDiffUrl from '../../../assets/textures/cine/cobblestone_05_diff_1k.jpg?url';
import stoneNorUrl from '../../../assets/textures/cine/cobblestone_05_nor_gl_1k.jpg?url';
import stoneRoughUrl from '../../../assets/textures/cine/cobblestone_05_rough_1k.jpg?url';

/**
 * 确定性伪随机数（严禁使用 Math.random()，确保 ?capture=1 重复采样完全一致）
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

function loadRepeatingTex(url: string, isColor: boolean, rx: number, ry: number): THREE.Texture {
  const loader = new THREE.TextureLoader();
  const tex = loader.load(url);
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(rx, ry);
  return tex;
}

export interface WoodenBoatProp {
  readonly group: THREE.Group;
  /** 船头、船舱积水与船尾预留的落花积落局部坐标锚点 */
  readonly petalAnchors: THREE.Vector3[];
  readonly dispose: () => void;
}

export interface RainChainProp {
  readonly group: THREE.Group;
  /** 每个莲花铜杯中心的局部坐标（供水滴挂接） */
  readonly cupPositions: THREE.Vector3[];
  /** 雨链最底端落水挂点局部坐标 */
  readonly tipPos: THREE.Vector3;
  readonly dispose: () => void;
}

export interface ShoreRocksProp {
  readonly group: THREE.Group;
  /** 石顶与石缝预留的落花积落局部坐标锚点 */
  readonly petalAnchors: THREE.Vector3[];
  readonly dispose: () => void;
}

/**
 * T1.6 置景小品 1：江南乌篷木船
 * - 弯曲木板船体（CC0 旧木板贴图，吸水深褐）+ 肋骨横梁
 * - 弧形黑竹编乌篷 + 竹拱肋
 * - 舱内深色湿润积水层（低粗糙度反光）
 * - 预留船头/舱内/船尾 14 个落花积落锚点
 */
export function createWoodenBoat(seed = 2026, openBoat = false): WoodenBoatProp {
  const rand = mulberry32(seed ^ 0x51a7b3);
  const group = new THREE.Group();
  group.name = 'PropWoodenBoat';

  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(res: T): T => {
    disposables.push(res);
    return res;
  };

  const woodDiff = track(loadRepeatingTex(woodDiffUrl, true, 2.0, 1.0));
  const woodNor = track(loadRepeatingTex(woodNorUrl, false, 2.0, 1.0));
  const woodRough = track(loadRepeatingTex(woodRoughUrl, false, 2.0, 1.0));

  const hullMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#635648'),
      map: woodDiff,
      normalMap: woodNor,
      normalScale: new THREE.Vector2(1.25, 1.25),
      roughnessMap: woodRough,
      roughness: 0.58, // 雨天湿木微反光
      metalness: 0.03,
      side: THREE.DoubleSide,
    }),
  );

  const awningMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#1A2326'),
      roughness: 0.56,
      metalness: 0.05,
      side: THREE.DoubleSide,
    }),
  );

  const puddleMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#101F24'),
      roughness: 0.09,
      metalness: 0.14,
      transparent: true,
      opacity: 0.92,
    }),
  );

  // 1. 分段放样木船壳（长 2.15 世界单位，宽 0.64，首尾微微上翘）
  const segs = 12;
  const boatLen = 2.15;
  const halfLen = boatLen * 0.5;
  const hullPos: number[] = [];
  const hullUvs: number[] = [];
  const hullIdx: number[] = [];

  // 横截面 5 点：左舷顶 -> 左舱底 -> 船底中线 -> 右舱底 -> 右舷顶
  const profileStride = 5;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs; // 0=船尾, 1=船头
    const z = (t - 0.5) * boatLen;
    const widthProfile = Math.sin(t * Math.PI);
    const halfW = 0.04 + Math.pow(widthProfile, 0.72) * 0.30;
    const bottomW = halfW * 0.62;
    const sheer = Math.pow(Math.abs(t - 0.5) * 2, 2.4) * 0.16; // 首尾起翘
    const baseY = -0.04 + sheer * 0.55;
    const gunwaleY = 0.18 + sheer;

    const ring: Array<[number, number, number]> = [
      [-halfW, gunwaleY, z],
      [-bottomW, baseY, z],
      [0, baseY - 0.02, z],
      [bottomW, baseY, z],
      [halfW, gunwaleY, z],
    ];
    for (let j = 0; j < profileStride; j++) {
      hullPos.push(ring[j][0], ring[j][1], ring[j][2]);
      hullUvs.push(t * 2.2, j / (profileStride - 1));
    }
  }

  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < profileStride - 1; j++) {
      const a = i * profileStride + j;
      const b = a + 1;
      const c = (i + 1) * profileStride + j;
      const d = c + 1;
      hullIdx.push(a, c, b, b, c, d);
    }
  }

  const hullGeo = track(new THREE.BufferGeometry());
  hullGeo.setAttribute('position', new THREE.Float32BufferAttribute(hullPos, 3));
  hullGeo.setAttribute('uv', new THREE.Float32BufferAttribute(hullUvs, 2));
  hullGeo.setIndex(hullIdx);
  hullGeo.computeVertexNormals();

  const hullMesh = new THREE.Mesh(hullGeo, hullMat);
  hullMesh.castShadow = true;
  hullMesh.receiveShadow = true;
  group.add(hullMesh);

  // 2. 船舱横梁与船头甲板条（增加近景木构细节）
  const beamGeo = track(new THREE.BoxGeometry(1, 0.03, 0.09));
  for (const bz of [-0.62, -0.25, 0.25, 0.62]) {
    const t = bz / boatLen + 0.5;
    const w = (0.04 + Math.pow(Math.sin(t * Math.PI), 0.72) * 0.30) * 1.92;
    const beam = new THREE.Mesh(beamGeo, hullMat);
    beam.scale.x = w;
    beam.position.set(0, 0.145, bz);
    beam.castShadow = true;
    beam.receiveShadow = true;
    group.add(beam);
  }

  // 船头小踏板
  const bowDeckGeo = track(new THREE.BoxGeometry(0.32, 0.025, 0.34));
  const bowDeck = new THREE.Mesh(bowDeckGeo, hullMat);
  bowDeck.position.set(0, 0.17, halfLen * 0.68);
  bowDeck.rotation.x = -0.10;
  bowDeck.castShadow = true;
  bowDeck.receiveShadow = true;
  group.add(bowDeck);

  // 3. 舱内深色湿润积水层
  const puddleGeo = track(new THREE.PlaneGeometry(0.38, 1.18));
  puddleGeo.rotateX(-Math.PI / 2);
  const puddle = new THREE.Mesh(puddleGeo, puddleMat);
  puddle.position.set(0, 0.012, 0.0);
  puddle.receiveShadow = true;
  group.add(puddle);

  // 4. 经典江南黑乌篷（弧形拱棚 + 4 道竹拱肋；openBoat=true 时隐藏以对标 r01 敞口木舟）
  if (!openBoat) {
    const awningGeo = track(
      new THREE.CylinderGeometry(0.34, 0.34, 0.92, 16, 1, true, -Math.PI * 0.44, Math.PI * 0.88),
    );
    awningGeo.rotateZ(Math.PI / 2);
    awningGeo.rotateY(Math.PI / 2);
    const awning = new THREE.Mesh(awningGeo, awningMat);
    awning.position.set(0, 0.15, -0.06);
    awning.castShadow = true;
    awning.receiveShadow = true;
    group.add(awning);

    const ribGeo = track(new THREE.TorusGeometry(0.346, 0.012, 6, 16, Math.PI * 0.88));
    for (let ri = 0; ri < 4; ri++) {
      const rib = new THREE.Mesh(ribGeo, hullMat);
      rib.position.set(0, 0.15, -0.48 + ri * 0.28);
      rib.rotation.z = Math.PI * 0.06;
      group.add(rib);
    }
  }

  // 5. 斜搁在船帮上的老木桨
  const oarPoleGeo = track(new THREE.CylinderGeometry(0.014, 0.018, 1.38, 8));
  oarPoleGeo.rotateX(Math.PI / 2);
  const oarPole = new THREE.Mesh(oarPoleGeo, hullMat);
  oarPole.position.set(0.24, 0.20, 0.26);
  oarPole.rotation.y = 0.12;
  oarPole.rotation.x = 0.06;
  group.add(oarPole);

  const bladeGeo = track(new THREE.BoxGeometry(0.09, 0.016, 0.36));
  const blade = new THREE.Mesh(bladeGeo, hullMat);
  blade.position.set(0.32, 0.155, 0.96);
  blade.rotation.y = 0.12;
  group.add(blade);

  // 6. 预留落花积落锚点（船头、舱内积水、乌篷顶、船尾）
  const petalAnchors: THREE.Vector3[] = [];
  for (let i = 0; i < 6; i++) {
    petalAnchors.push(
      new THREE.Vector3((rand() - 0.5) * 0.24, 0.02, -0.45 + rand() * 0.92),
    );
  }
  for (let i = 0; i < 4; i++) {
    petalAnchors.push(
      new THREE.Vector3((rand() - 0.5) * 0.22, 0.19, halfLen * 0.56 + rand() * 0.26),
    );
  }
  for (let i = 0; i < 4; i++) {
    const a = (rand() - 0.5) * 0.7;
    petalAnchors.push(
      new THREE.Vector3(Math.sin(a) * 0.35, 0.15 + Math.cos(a) * 0.35, -0.42 + rand() * 0.72),
    );
  }

  return {
    group,
    petalAnchors,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

/**
 * T1.6 置景小品 2：深暗铜莲花杯串雨链（对标 docs/refs/r04_rain_chain_fog.jpg）
 * - 使用 LatheGeometry 旋转体建模每个莲花形铜杯（敞口花瓣沿 + 收腰杯身 + 底漏水口）
 * - 串联挂环与底部坠水环，返回每个铜杯与底端挂点供雨滴/檐滴系统联动
 */
export function createRainChain(length = 1.65, seed = 2026): RainChainProp {
  const rand = mulberry32(seed ^ 0x9e3779b9);
  const group = new THREE.Group();
  group.name = 'PropRainChain';

  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(res: T): T => {
    disposables.push(res);
    return res;
  };

  // 深氧化暗铜材质（湿润雨天带轻微暗金属反光，绝不高亮塑料感）
  const bronzeMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#352E28'),
      roughness: 0.38,
      metalness: 0.74,
      side: THREE.DoubleSide,
    }),
  );

  const patinaMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#2B3F3B'),
      roughness: 0.52,
      metalness: 0.55,
      side: THREE.DoubleSide,
    }),
  );

  // 莲花铜杯旋转体轮廓（从底口到顶敞口，总高约 0.105，口宽约 0.095）
  const cupProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.011, 0.0),
    new THREE.Vector2(0.016, 0.014),
    new THREE.Vector2(0.032, 0.038),
    new THREE.Vector2(0.044, 0.072),
    new THREE.Vector2(0.052, 0.096),
    new THREE.Vector2(0.048, 0.104),
    new THREE.Vector2(0.040, 0.088),
    new THREE.Vector2(0.026, 0.046),
    new THREE.Vector2(0.013, 0.012),
  ];
  const cupGeo = track(new THREE.LatheGeometry(cupProfile, 14));
  const linkGeo = track(new THREE.TorusGeometry(0.016, 0.0032, 6, 12));
  const stemGeo = track(new THREE.CylinderGeometry(0.0032, 0.0032, 0.068, 6));

  const spacing = 0.155;
  const cupCount = Math.max(4, Math.floor(length / spacing));
  const cupPositions: THREE.Vector3[] = [];

  for (let i = 0; i < cupCount; i++) {
    const y = -i * spacing - 0.09;
    const cupMesh = new THREE.Mesh(cupGeo, i % 4 === 2 ? patinaMat : bronzeMat);
    cupMesh.position.set(0, y, 0);
    // 极微小的自然偏转（手工挂串的真实感）
    cupMesh.rotation.y = rand() * Math.PI * 2;
    cupMesh.rotation.z = (rand() - 0.5) * 0.05;
    cupMesh.castShadow = true;
    cupMesh.receiveShadow = true;
    group.add(cupMesh);

    cupPositions.push(new THREE.Vector3(0, y + 0.04, 0));

    // 连接上下的铜杆与小环
    const stem = new THREE.Mesh(stemGeo, bronzeMat);
    stem.position.set(0, y + 0.115, 0);
    group.add(stem);

    const link = new THREE.Mesh(linkGeo, bronzeMat);
    link.position.set(0, y + 0.148, 0);
    link.rotation.y = (i % 2) * (Math.PI * 0.5);
    group.add(link);
  }

  // 底部坠水铜环
  const tipY = -cupCount * spacing - 0.05;
  const endRingGeo = track(new THREE.TorusGeometry(0.026, 0.0045, 8, 16));
  const endRing = new THREE.Mesh(endRingGeo, bronzeMat);
  endRing.position.set(0, tipY, 0);
  group.add(endRing);

  return {
    group,
    cupPositions,
    tipPos: new THREE.Vector3(0, tipY - 0.03, 0),
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}

/**
 * T1.6 置景小品 3：太湖石 / 驳岸湿石簇 + 青苔斑
 * - 用确定性 3D 三角谐波噪声雕琢多面体，形成皱瘦凹刻与棱角分明的江南湖石剪影
 * - 水线湿润发暗 + 顶面青苔斑块，并预留落花积落锚点
 */
export function createShoreRocks(seed = 2026): ShoreRocksProp {
  const rand = mulberry32(seed ^ 0x3c6ef372);
  const group = new THREE.Group();
  group.name = 'PropShoreRocks';

  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(res: T): T => {
    disposables.push(res);
    return res;
  };

  const stoneDiff = track(loadRepeatingTex(stoneDiffUrl, true, 1.5, 1.5));
  const stoneNor = track(loadRepeatingTex(stoneNorUrl, false, 1.5, 1.5));
  const stoneRough = track(loadRepeatingTex(stoneRoughUrl, false, 1.5, 1.5));

  const rockMat = track(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#47585B'),
      map: stoneDiff,
      normalMap: stoneNor,
      normalScale: new THREE.Vector2(1.2, 1.2),
      roughnessMap: stoneRough,
      roughness: 0.48, // 临水湿石反光
      metalness: 0.04,
      vertexColors: true,
    }),
  );

  const rockSpecs = [
    { x: 0.0, y: 0.14, z: 0.0, rx: 0.44, ry: 0.34, rz: 0.38 },
    { x: 0.38, y: 0.08, z: 0.16, rx: 0.28, ry: 0.20, rz: 0.26 },
    { x: -0.34, y: 0.07, z: -0.12, rx: 0.26, ry: 0.18, rz: 0.24 },
    { x: 0.12, y: 0.05, z: -0.32, rx: 0.22, ry: 0.14, rz: 0.20 },
  ];

  const petalAnchors: THREE.Vector3[] = [];

  for (let ri = 0; ri < rockSpecs.length; ri++) {
    const sp = rockSpecs[ri];
    const phase = rand() * 20.0;
    const geo = track(new THREE.IcosahedronGeometry(1.0, 3));
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);

    for (let i = 0; i < pos.count; i++) {
      const vx = pos.getX(i);
      const vy = pos.getY(i);
      const vz = pos.getZ(i);

      // 湖石皱瘦蚀刻变形（多频谐波叠加 + 局部凹窝）
      const n1 =
        Math.sin(vx * 3.1 + phase) * Math.cos(vy * 2.7 - phase * 0.5) * Math.sin(vz * 3.3 + phase * 0.7);
      const n2 = Math.sin(vx * 6.4 - vz * 5.2 + phase) * Math.cos(vy * 5.8 + phase);
      const cavity = Math.max(0, n1 - 0.35) * 0.45;
      const disp = 1.0 + n1 * 0.24 + n2 * 0.09 - cavity;

      let px = vx * sp.rx * disp;
      let py = vy * sp.ry * disp;
      let pz = vz * sp.rz * disp;
      // 压平底面稳坐水岸
      if (py < -sp.ry * 0.55) py = -sp.ry * 0.55;

      pos.setXYZ(i, px, py, pz);

      // 顶点色：底面水线深青湿痕，顶面朝上部分长青苔（#2A4338）
      const worldY = py + sp.y;
      const wetFactor = 1.0 - THREE.MathUtils.clamp((worldY + 0.05) / 0.28, 0, 1);
      const mossFactor = THREE.MathUtils.smoothstep(vy + n2 * 0.35, 0.38, 0.85);

      let cr = 0.76 * (1 - wetFactor * 0.52);
      let cg = 0.82 * (1 - wetFactor * 0.46);
      let cb = 0.83 * (1 - wetFactor * 0.44);

      cr = THREE.MathUtils.lerp(cr, 0.28, mossFactor * 0.72);
      cg = THREE.MathUtils.lerp(cg, 0.46, mossFactor * 0.72);
      cb = THREE.MathUtils.lerp(cb, 0.36, mossFactor * 0.72);

      colors[i * 3] = cr;
      colors[i * 3 + 1] = cg;
      colors[i * 3 + 2] = cb;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();

    const mesh = new THREE.Mesh(geo, rockMat);
    mesh.position.set(sp.x, sp.y, sp.z);
    mesh.rotation.y = rand() * Math.PI * 2;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);

    // 在每块石头顶部平缓处留 2 个落花锚点
    for (let k = 0; k < 2; k++) {
      petalAnchors.push(
        new THREE.Vector3(
          sp.x + (rand() - 0.5) * sp.rx * 0.7,
          sp.y + sp.ry * 0.86,
          sp.z + (rand() - 0.5) * sp.rz * 0.7,
        ),
      );
    }
  }

  return {
    group,
    petalAnchors,
    dispose: () => {
      for (const d of disposables) d.dispose();
    },
  };
}
