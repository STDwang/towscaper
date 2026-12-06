import * as THREE from 'three';

export interface ProceduralTextures {
  wallAlbedo: THREE.CanvasTexture;
  paperBump: THREE.CanvasTexture;
  roofAlbedo: THREE.CanvasTexture;
  tileBump: THREE.CanvasTexture;
  stoneAlbedo: THREE.CanvasTexture;
  stoneBump: THREE.CanvasTexture;
  woodAlbedo: THREE.CanvasTexture;
  contactAo: THREE.CanvasTexture;
  stiltRipple: THREE.CanvasTexture;
  glowHalo: THREE.CanvasTexture;
  dispose: () => void;
}

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 512x512 Hand-Painted Weathered Jiangnan Lime-Plaster Wall Albedo (江南做旧白墙肌理):
 * - Warm Xuan-paper limewash base with painterly watercolor granulation & trowel brushstrokes
 * - Soft vertical rainwater runoff streaks descending from the top eave line (v=1 -> canvas y=0)
 * - Rising humid moss & slate patina near the wall base (v=0 -> canvas y=512)
 * - Subtle patches of exposed aged grey-brick masonry peeking through worn plaster
 * - Hairline craquelure & handmade mulberry fibers
 */
function createWeatheredWallAlbedo(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = seededRand(90211);

  // 1. Bright warm-ivory base (high luminance so palette color tint stays clean & luminous)
  ctx.fillStyle = '#F7F4EC';
  ctx.fillRect(0, 0, size, size);

  // 2. Painterly watercolor pigment blooms & hand-troweled limewash mottling
  for (let i = 0; i < 165; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rx = 24 + rand() * 76;
    const ry = 18 + rand() * 58;
    const warm = rand() > 0.45;
    const r = warm ? 214 : 186;
    const g = warm ? 200 : 194;
    const b = warm ? 174 : 188;
    const grad = ctx.createRadialGradient(x, y, 2, x, y, rx);
    grad.addColorStop(0, `rgba(${r},${g},${b},${0.24 + rand() * 0.18})`);
    grad.addColorStop(0.65, `rgba(${r},${g},${b},0.09)`);
    grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(1, ry / rx);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 3. Exposed aged grey-brick patches showing through peeling limewash (粉墙剥落露青砖)
  const brickPatches = [
    { cx: 88, cy: 365, w: 82, h: 52 },
    { cx: 392, cy: 175, w: 72, h: 44 },
    { cx: 256, cy: 422, w: 92, h: 42 },
  ];
  for (const patch of brickPatches) {
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(patch.cx, patch.cy, patch.w * 0.56, patch.h * 0.54, (rand() - 0.5) * 0.28, 0, Math.PI * 2);
    ctx.clip();

    // Recessed dark mortar bed under peeled plaster
    ctx.fillStyle = 'rgba(104, 102, 94, 0.68)';
    ctx.fillRect(patch.cx - patch.w, patch.cy - patch.h, patch.w * 2, patch.h * 2);

    const bw = 24;
    const bh = 11;
    for (let row = -4; row <= 4; row++) {
      const y = patch.cy + row * (bh + 2.2);
      const offset = (row & 1) ? bw * 0.5 : 0;
      for (let col = -4; col <= 4; col++) {
        const x = patch.cx + col * (bw + 2.2) + offset;
        const shade = 126 + Math.floor(rand() * 38);
        ctx.fillStyle = `rgba(${shade - 4}, ${shade + 1}, ${shade + 5}, 0.76)`;
        ctx.fillRect(x, y, bw, bh);
        ctx.strokeStyle = 'rgba(58, 64, 68, 0.52)';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(x, y, bw, bh);
      }
    }
    ctx.restore();

    // Crisp plaster peel edge shadow
    ctx.strokeStyle = 'rgba(98, 92, 82, 0.42)';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.ellipse(patch.cx, patch.cy, patch.w * 0.56, patch.h * 0.54, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 4. Vertical rainwater runoff streaks dripping gently from under the top eaves (y = 0)
  for (let i = 0; i < 54; i++) {
    const x = rand() * size;
    const len = 80 + rand() * 190;
    const w = 4 + rand() * 11;
    const grad = ctx.createLinearGradient(x, 0, x, len);
    grad.addColorStop(0, `rgba(90, 102, 104, ${0.24 + rand() * 0.18})`);
    grad.addColorStop(0.55, `rgba(114, 120, 112, ${0.1 + rand() * 0.08})`);
    grad.addColorStop(1, 'rgba(114, 120, 112, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(x - w * 0.5, 0, w, len);
  }

  // 5. Crisp horizontal eave shadow wash at very top + humid mossy damp patina at very bottom
  const topGrad = ctx.createLinearGradient(0, 0, 0, 74);
  topGrad.addColorStop(0, 'rgba(64, 80, 90, 0.36)');
  topGrad.addColorStop(0.55, 'rgba(82, 96, 104, 0.14)');
  topGrad.addColorStop(1, 'rgba(82, 96, 104, 0)');
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, size, 74);

  const botGrad = ctx.createLinearGradient(0, size - 110, 0, size);
  botGrad.addColorStop(0, 'rgba(84, 102, 88, 0)');
  botGrad.addColorStop(0.55, 'rgba(84, 102, 88, 0.22)');
  botGrad.addColorStop(1, 'rgba(66, 86, 76, 0.44)');
  ctx.fillStyle = botGrad;
  ctx.fillRect(0, size - 110, size, 110);

  // 6. Delicate hand-brushed gouache dry-brush strokes & fine plaster craquelure
  ctx.lineCap = 'round';
  for (let i = 0; i < 420; i++) {
    const x0 = rand() * size;
    const y0 = rand() * size;
    const len = 18 + rand() * 42;
    const ang = (rand() - 0.5) * 0.32;
    const dark = rand() > 0.5;
    ctx.strokeStyle = dark
      ? `rgba(128, 120, 106, ${0.11 + rand() * 0.11})`
      : `rgba(255, 253, 248, ${0.2 + rand() * 0.16})`;
    ctx.lineWidth = 1.6 + rand() * 2.6;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x0 + Math.cos(ang) * len, y0 + Math.sin(ang) * len);
    ctx.stroke();
  }

  // Hairline ink-wash plaster cracks
  ctx.strokeStyle = 'rgba(82, 78, 72, 0.36)';
  ctx.lineWidth = 1.1;
  for (let i = 0; i < 16; i++) {
    let cx = rand() * size;
    let cy = rand() * size;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    for (let s = 0; s < 5; s++) {
      cx += (rand() - 0.5) * 26;
      cy += 8 + rand() * 20;
      ctx.lineTo(cx, cy);
    }
    ctx.stroke();
  }

  // Subtle Xuan-paper fine speckles
  for (let i = 0; i < 1800; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const dark = rand() > 0.45;
    ctx.fillStyle = dark ? 'rgba(116, 110, 98, 0.18)' : 'rgba(255, 255, 250, 0.24)';
    ctx.fillRect(x, y, 1.5, 1.5);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 256x256 tileable Xuan-paper / handmade lime plaster fiber grayscale bump & roughness map.
 */
function createPaperPlasterBump(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = seededRand(88013);

  const img = ctx.createImageData(size, size);
  const data = img.data;
  for (let i = 0; i < size * size; i++) {
    const grain = (rand() - 0.5) * 38;
    const fine = (rand() - 0.5) * 18;
    const val = Math.max(142, Math.min(250, Math.round(212 + grain + fine)));
    const idx = i * 4;
    data[idx] = val;
    data[idx + 1] = val;
    data[idx + 2] = val;
    data[idx + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);

  for (let i = 0; i < 72; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 10 + rand() * 26;
    const shade = rand() > 0.5 ? 240 : 176;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${shade},${shade},${shade},0.2)`);
    g.addColorStop(1, `rgba(${shade},${shade},${shade},0)`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.lineCap = 'round';
  for (let i = 0; i < 240; i++) {
    const x0 = rand() * size;
    const y0 = rand() * size;
    const len = 8 + rand() * 22;
    const angle = rand() * Math.PI * 2;
    const cx = x0 + Math.cos(angle + 0.35) * len * 0.5;
    const cy = y0 + Math.sin(angle + 0.35) * len * 0.5;
    const x1 = x0 + Math.cos(angle) * len;
    const y1 = y0 + Math.sin(angle) * len;
    const tone = rand() > 0.45 ? 246 : 162;
    ctx.strokeStyle = `rgba(${tone},${tone},${tone},${0.2 + rand() * 0.16})`;
    ctx.lineWidth = 0.7 + rand() * 0.9;

    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        ctx.beginPath();
        ctx.moveTo(x0 + ox, y0 + oy);
        ctx.quadraticCurveTo(cx + ox, cy + oy, x1 + ox, y1 + oy);
        ctx.stroke();
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 512x512 Hand-Painted Jiangnan Clay Roof Tiles Albedo (手绘黛青小青瓦鳞次做旧肌理):
 * - Individual hand-painted curved tile courses with per-tile hue/value variation
 * - Crisp hand-inked dark trough lines & overlapping horizontal lip shadows
 * - Chalky sun-bleached weathering highlights & subtle mossy patina nestled in seams
 */
function createWeatheredRoofAlbedo(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = seededRand(55109);

  // Neutral high-value canvas base so palette color (#3B4A54 etc.) multiplies cleanly!
  ctx.fillStyle = '#D6DCE0';
  ctx.fillRect(0, 0, size, size);

  const cols = 14;
  const rows = 10;
  const colW = size / cols;
  const rowH = size / rows;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * colW;
      const y = r * rowH;

      // Per-tile hand-painted pigment variation (cool slate, weathered chalk-blue, faint warm ash, mossy hint)
      const jitter = (rand() - 0.5) * 44;
      const warm = rand() > 0.78 ? 14 : 0;
      const moss = rand() > 0.86 ? 16 : 0;
      const baseR = Math.max(145, Math.min(246, Math.round(205 + jitter + warm - moss * 0.4)));
      const baseG = Math.max(150, Math.min(248, Math.round(212 + jitter + moss)));
      const baseB = Math.max(155, Math.min(252, Math.round(218 + jitter - warm * 0.6 - moss * 0.5)));

      // Curved semi-cylindrical tile shading across each tile width
      const grad = ctx.createLinearGradient(x, y, x + colW, y);
      grad.addColorStop(0.0, `rgb(${Math.round(baseR * 0.64)},${Math.round(baseG * 0.66)},${Math.round(baseB * 0.69)})`);
      grad.addColorStop(0.28, `rgb(${Math.min(255, Math.round(baseR * 1.06))},${Math.min(255, Math.round(baseG * 1.06))},${Math.min(255, Math.round(baseB * 1.06))})`);
      grad.addColorStop(0.58, `rgb(${Math.min(255, Math.round(baseR * 1.12))},${Math.min(255, Math.round(baseG * 1.12))},${Math.min(255, Math.round(baseB * 1.12))})`);
      grad.addColorStop(0.86, `rgb(${Math.round(baseR * 0.84)},${Math.round(baseG * 0.85)},${Math.round(baseB * 0.88)})`);
      grad.addColorStop(1.0, `rgb(${Math.round(baseR * 0.56)},${Math.round(baseG * 0.58)},${Math.round(baseB * 0.62)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, colW + 0.5, rowH + 0.5);

      // Subtle vertical watercolor wash down each tile
      const vGrad = ctx.createLinearGradient(x, y, x, y + rowH);
      vGrad.addColorStop(0, 'rgba(32, 42, 50, 0.24)');
      vGrad.addColorStop(0.22, 'rgba(255, 255, 255, 0.08)');
      vGrad.addColorStop(0.88, 'rgba(255, 255, 255, 0.04)');
      vGrad.addColorStop(1, 'rgba(24, 34, 42, 0.36)');
      ctx.fillStyle = vGrad;
      ctx.fillRect(x, y, colW, rowH);

      // Hand-inked crisp tile overlap lip + subtle sun-bleached chalk rim
      ctx.fillStyle = 'rgba(28, 36, 44, 0.58)';
      ctx.fillRect(x, y + rowH - 2.6, colW, 2.6);
      ctx.fillStyle = 'rgba(248, 250, 248, 0.28)';
      ctx.fillRect(x + 2, y + 1.5, colW - 4, 1.8);

      // Hand-inked dark trough seam between adjacent tile columns
      ctx.fillStyle = 'rgba(24, 32, 40, 0.44)';
      ctx.fillRect(x, y, 1.8, rowH);
    }
  }

  // Painterly weathered moss streaks & sun-washed chalky patina speckles
  for (let i = 0; i < 95; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 6 + rand() * 18;
    const isMoss = rand() > 0.55;
    const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
    if (isMoss) {
      grad.addColorStop(0, 'rgba(148, 176, 138, 0.26)');
      grad.addColorStop(1, 'rgba(148, 176, 138, 0)');
    } else {
      grad.addColorStop(0, 'rgba(242, 244, 240, 0.20)');
      grad.addColorStop(1, 'rgba(242, 244, 240, 0)');
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 256x256 Jiangnan clay roof tile bump map aligned with roofAlbedo courses.
 */
function createTileRoofBump(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = seededRand(44201);

  ctx.fillStyle = '#c8c8c8';
  ctx.fillRect(0, 0, size, size);

  const cols = 14;
  const colW = size / cols;
  for (let c = 0; c < cols; c++) {
    const x = c * colW;
    const grad = ctx.createLinearGradient(x, 0, x + colW, 0);
    grad.addColorStop(0.0, '#727272');
    grad.addColorStop(0.28, '#e2e2e2');
    grad.addColorStop(0.55, '#f2f2f2');
    grad.addColorStop(0.85, '#b6b6b6');
    grad.addColorStop(1.0, '#6c6c6c');
    ctx.fillStyle = grad;
    ctx.fillRect(x, 0, colW + 0.5, size);
  }

  const rows = 10;
  const rowH = size / rows;
  for (let r = 0; r < rows; r++) {
    const y = r * rowH;
    ctx.fillStyle = 'rgba(48, 48, 48, 0.55)';
    ctx.fillRect(0, y, size, 2.6);
    ctx.fillStyle = 'rgba(250, 250, 250, 0.30)';
    ctx.fillRect(0, y + 2.6, size, 1.8);
  }

  for (let i = 0; i < 650; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const v = rand() > 0.5 ? 238 : 148;
    ctx.fillStyle = `rgba(${v},${v},${v},0.18)`;
    ctx.fillRect(x, y, 1.5, 1.5);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 512x512 Weathered Bluestone Ashlar Masonry (Townscaper-inspired 手绘青石驳岸砌块):
 * - Irregular staggered stone courses with varied blue-grey, warm taupe & mossy tones
 * - Dark hand-inked mortar joints, subtle chisel hatch marks, and damp waterline moss band
 */
function createWeatheredStoneTextures(maxAnisotropy: number): {
  albedo: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
} {
  const size = 512;
  const colCanvas = document.createElement('canvas');
  colCanvas.width = size;
  colCanvas.height = size;
  const cCtx = colCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;

  const rand = seededRand(61234);

  // Dark recessed mortar bed
  cCtx.fillStyle = '#4B565A';
  cCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#585858';
  bCtx.fillRect(0, 0, size, size);

  const courses = 8;
  const rowH = size / courses;

  for (let r = 0; r < courses; r++) {
    const y = r * rowH;
    let x = -Math.floor(rand() * 48);
    while (x < size) {
      const w = 52 + Math.floor(rand() * 58);
      const pad = 2.6;

      // Individual hand-painted stone hue variation (cool blue-grey, warm limestone, damp sage)
      const tone = (rand() - 0.5) * 42;
      const warm = rand() > 0.62 ? 12 : -6;
      const moss = r >= courses - 3 && rand() > 0.4 ? 18 : 0;
      const sr = Math.max(132, Math.min(242, Math.round(196 + tone + warm - moss * 0.5)));
      const sg = Math.max(138, Math.min(245, Math.round(204 + tone + moss * 0.8)));
      const sb = Math.max(140, Math.min(248, Math.round(208 + tone - warm * 0.7 - moss * 0.6)));

      const drawBlock = (ox: number) => {
        const bx = x + ox + pad;
        const by = y + pad;
        const bw = Math.max(8, w - pad * 2);
        const bh = Math.max(8, rowH - pad * 2);

        // Stone bevel gradient (sunlit top edge -> cool shaded bottom edge)
        const g = cCtx.createLinearGradient(bx, by, bx, by + bh);
        g.addColorStop(0, `rgb(${Math.min(255, sr + 16)},${Math.min(255, sg + 16)},${Math.min(255, sb + 14)})`);
        g.addColorStop(0.55, `rgb(${sr},${sg},${sb})`);
        g.addColorStop(1, `rgb(${Math.max(80, sr - 22)},${Math.max(80, sg - 20)},${Math.max(80, sb - 18)})`);
        cCtx.fillStyle = g;
        cCtx.fillRect(bx, by, bw, bh);

        // Delicate chisel brush marks across stone face
        cCtx.strokeStyle = 'rgba(72, 82, 88, 0.16)';
        cCtx.lineWidth = 1;
        for (let k = 0; k < 3; k++) {
          const ly = by + (k + 0.5) * (bh / 3.2);
          cCtx.beginPath();
          cCtx.moveTo(bx + 4, ly);
          cCtx.lineTo(bx + bw - 4, ly + (rand() - 0.5) * 3);
          cCtx.stroke();
        }

        // Crisp hand-inked dark outline around stone block
        cCtx.strokeStyle = 'rgba(42, 52, 58, 0.52)';
        cCtx.lineWidth = 1.4;
        cCtx.strokeRect(bx, by, bw, bh);

        // Corresponding bump height block
        const bVal = Math.round(188 + (rand() - 0.5) * 44);
        bCtx.fillStyle = `rgb(${bVal},${bVal},${bVal})`;
        bCtx.fillRect(bx, by, bw, bh);
      };

      drawBlock(0);
      if (x + w > size) drawBlock(-size);
      if (x < 0) drawBlock(size);

      x += w;
    }
  }

  // Wet mossy dark-green patina near bottom waterline (v=0 -> canvas bottom)
  const wetGrad = cCtx.createLinearGradient(0, size * 0.65, 0, size);
  wetGrad.addColorStop(0, 'rgba(54, 78, 66, 0)');
  wetGrad.addColorStop(0.65, 'rgba(48, 72, 62, 0.28)');
  wetGrad.addColorStop(1, 'rgba(34, 56, 52, 0.52)');
  cCtx.fillStyle = wetGrad;
  cCtx.fillRect(0, size * 0.65, size, size * 0.35);

  const albedo = new THREE.CanvasTexture(colCanvas);
  albedo.wrapS = THREE.RepeatWrapping;
  albedo.wrapT = THREE.ClampToEdgeWrapping;
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.anisotropy = maxAnisotropy;
  albedo.needsUpdate = true;

  const bump = new THREE.CanvasTexture(bumpCanvas);
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.ClampToEdgeWrapping;
  bump.colorSpace = THREE.NoColorSpace;
  bump.anisotropy = maxAnisotropy;
  bump.needsUpdate = true;

  return { albedo, bump };
}

/**
 * 256x256 Hand-Brushed Aged Cedar Timber Albedo (老杉木手绘木纹):
 */
function createWeatheredWoodAlbedo(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const rand = seededRand(33107);

  ctx.fillStyle = '#DFD6CC';
  ctx.fillRect(0, 0, size, size);

  // Longitudinal aged timber grain streaks
  for (let i = 0; i < 180; i++) {
    const x = rand() * size;
    const w = 1 + rand() * 3.2;
    const dark = rand() > 0.42;
    ctx.fillStyle = dark
      ? `rgba(88, 66, 52, ${0.14 + rand() * 0.16})`
      : `rgba(252, 244, 232, ${0.14 + rand() * 0.12})`;
    ctx.fillRect(x, 0, w, size);
  }

  // Subtle horizontal ink weathering near beam ends
  const endGrad1 = ctx.createLinearGradient(0, 0, 0, 36);
  endGrad1.addColorStop(0, 'rgba(42, 30, 24, 0.32)');
  endGrad1.addColorStop(1, 'rgba(42, 30, 24, 0)');
  ctx.fillStyle = endGrad1;
  ctx.fillRect(0, 0, size, 36);

  const endGrad2 = ctx.createLinearGradient(0, size - 36, 0, size);
  endGrad2.addColorStop(0, 'rgba(42, 30, 24, 0)');
  endGrad2.addColorStop(1, 'rgba(42, 30, 24, 0.34)');
  ctx.fillStyle = endGrad2;
  ctx.fillRect(0, size - 36, size, 36);

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 128x128 Painterly Concentric White Water Ripple Collar for Stilt Posts piercing the water!
 */
function createStiltRippleTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const c = size / 2;

  ctx.clearRect(0, 0, size, size);

  // Soft white foam collar hugging the post base
  const inner = ctx.createRadialGradient(c, c, 4, c, c, 30);
  inner.addColorStop(0.0, 'rgba(245, 250, 248, 0.92)');
  inner.addColorStop(0.55, 'rgba(232, 244, 242, 0.58)');
  inner.addColorStop(1.0, 'rgba(232, 244, 242, 0.0)');
  ctx.fillStyle = inner;
  ctx.beginPath();
  ctx.arc(c, c, 30, 0, Math.PI * 2);
  ctx.fill();

  // Crisp painterly outer concentric ripple ring
  ctx.strokeStyle = 'rgba(238, 248, 246, 0.55)';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.arc(c, c, 42, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = 'rgba(225, 240, 240, 0.28)';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(c, c, 54, 0, Math.PI * 2);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createContactAoTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, size, size);
  const cx = size / 2;
  const cy = size / 2;
  const grad = ctx.createRadialGradient(cx, cy, size * 0.16, cx, cy, size * 0.49);
  grad.addColorStop(0.0, 'rgba(18, 28, 36, 0.62)');
  grad.addColorStop(0.58, 'rgba(18, 28, 36, 0.34)');
  grad.addColorStop(0.84, 'rgba(18, 28, 36, 0.10)');
  grad.addColorStop(1.0, 'rgba(18, 28, 36, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createGlowHaloTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const cx = size / 2;
  const grad = ctx.createRadialGradient(cx, cx, 2, cx, cx, cx);
  grad.addColorStop(0.0, 'rgba(255, 224, 150, 0.92)');
  grad.addColorStop(0.32, 'rgba(255, 174, 72, 0.42)');
  grad.addColorStop(0.7, 'rgba(255, 138, 48, 0.12)');
  grad.addColorStop(1.0, 'rgba(255, 120, 30, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createProceduralTextures(maxAnisotropy: number): ProceduralTextures {
  const wallAlbedo = createWeatheredWallAlbedo(maxAnisotropy);
  const paperBump = createPaperPlasterBump(maxAnisotropy);
  const roofAlbedo = createWeatheredRoofAlbedo(maxAnisotropy);
  const tileBump = createTileRoofBump(maxAnisotropy);
  const stone = createWeatheredStoneTextures(maxAnisotropy);
  const woodAlbedo = createWeatheredWoodAlbedo(maxAnisotropy);
  const contactAo = createContactAoTexture();
  const stiltRipple = createStiltRippleTexture();
  const glowHalo = createGlowHaloTexture();

  return {
    wallAlbedo,
    paperBump,
    roofAlbedo,
    tileBump,
    stoneAlbedo: stone.albedo,
    stoneBump: stone.bump,
    woodAlbedo,
    contactAo,
    stiltRipple,
    glowHalo,
    dispose: () => {
      wallAlbedo.dispose();
      paperBump.dispose();
      roofAlbedo.dispose();
      tileBump.dispose();
      stone.albedo.dispose();
      stone.bump.dispose();
      woodAlbedo.dispose();
      contactAo.dispose();
      stiltRipple.dispose();
      glowHalo.dispose();
    },
  };
}
