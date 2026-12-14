import { coordKey, inBounds, type VoxelGrid } from './gridLogic';
import { DEFAULT_INFINITE_GRID_CHUNKS } from './quadGrid';
import {
  CANONICAL_PALETTE_IDS,
  GARDEN_KINDS,
  normalizePaletteId,
  type GardenKind,
  type IrregularQuadGrid,
  type PaletteId,
  type VoxelData,
} from './types';

/**
 * 超短 URL 分享编解码（移植自 littlecity.io MIT 区间编码思路，适配《口袋江南》不规则四边形体素网格）：
 * - 魔数 "JN" + 版本号 1/2 + FNV-1a 32-bit 校验和 + 自适应二进制区间编码（Adaptive Binary Range Coder）
 * - 利用体素按 (quadId 增量, y, 邻格同色预测) 的空间相关性，将整座江南水乡压缩进可点击的 URL hash。
 */

export const SHARE_CODEC_MAGIC = [0x4a, 0x4e] as const; // "JN"
export const SHARE_CODEC_VERSION = 1 as const;
export const SHARE_CODEC_VERSION_V2 = 2 as const;
export const SHARE_HASH_PREFIX = '#town=';

const TOP = 0x1000000;
const PROB_BITS = 12;
const PROB_SCALE = 1 << PROB_BITS;
const PROB_HALF = PROB_SCALE >> 1;
const ADAPT_SHIFT = 5;

const MAX_DECODE_VOXELS = 4096;
const MAX_DECODE_CHUNKS = 256;
const MAX_DECODE_Y = 16;

interface Coder {
  bit(ctx: number, value: number): number;
}

class RangeEncoder implements Coder {
  private low = 0;
  private range = 0xffffffff;
  private cache = 0;
  private cacheSize = 1;
  private readonly out: number[] = [];
  private readonly probs: Uint16Array;

  constructor(numContexts: number) {
    this.probs = new Uint16Array(numContexts).fill(PROB_HALF);
  }

  private shiftLow(): void {
    const lowHi = Math.floor(this.low / 0x100000000);
    if (this.low < 0xff000000 || lowHi > 0) {
      let temp = this.cache;
      do {
        this.out.push((temp + lowHi) & 0xff);
        temp = 0xff;
      } while (--this.cacheSize > 0);
      this.cache = (this.low >>> 24) & 0xff;
    }
    this.cacheSize++;
    this.low = ((this.low & 0x00ffffff) * 256) >>> 0;
  }

  public bit(ctx: number, value: number): number {
    const p = this.probs[ctx]!;
    const bound = Math.floor((this.range * p) / PROB_SCALE);
    const v = value ? 1 : 0;
    if (v === 0) {
      this.range = bound;
      this.probs[ctx] = p + ((PROB_SCALE - p) >> ADAPT_SHIFT);
    } else {
      this.low += bound;
      this.range -= bound;
      this.probs[ctx] = p - (p >> ADAPT_SHIFT);
    }
    while (this.range < TOP) {
      this.range = (this.range * 256) >>> 0;
      this.shiftLow();
    }
    return v;
  }

  public finish(): Uint8Array {
    for (let i = 0; i < 5; i++) this.shiftLow();
    // 跳过首个占位字节（cache 初始值为 0）
    return Uint8Array.from(this.out.slice(1));
  }
}

class RangeDecoder implements Coder {
  private range = 0xffffffff;
  private code = 0;
  private pos = 0;
  private readonly data: Uint8Array;
  private readonly probs: Uint16Array;

  constructor(data: Uint8Array, numContexts: number) {
    this.data = data;
    this.probs = new Uint16Array(numContexts).fill(PROB_HALF);
    for (let i = 0; i < 4; i++) {
      this.code = (this.code * 256 + this.nextByte()) >>> 0;
    }
  }

  private nextByte(): number {
    return this.pos < this.data.length ? this.data[this.pos++]! : 0;
  }

  public bit(ctx: number): number {
    const p = this.probs[ctx]!;
    const bound = Math.floor((this.range * p) / PROB_SCALE);
    let v: number;
    if (this.code < bound) {
      this.range = bound;
      this.probs[ctx] = p + ((PROB_SCALE - p) >> ADAPT_SHIFT);
      v = 0;
    } else {
      this.code = (this.code - bound) >>> 0;
      this.range -= bound;
      this.probs[ctx] = p - (p >> ADAPT_SHIFT);
      v = 1;
    }
    while (this.range < TOP) {
      this.range = (this.range * 256) >>> 0;
      this.code = ((this.code * 256) + this.nextByte()) >>> 0;
    }
    return v;
  }
}

const UINT_CONTEXTS = 32;
const SINT_CONTEXTS = 33;

function codeUInt(coder: Coder, baseCtx: number, value: number): number {
  // Exponential-Golomb 风格自适应无符号整数编码：0 -> 1 bit，小整数极短
  let v = Math.max(0, Math.trunc(value));
  let isZero = coder.bit(baseCtx, v === 0 ? 0 : 1);
  if (isZero === 0) return 0;

  let len = 0;
  if (coder instanceof RangeEncoder) {
    let tmp = v;
    while (tmp > 1) {
      tmp = Math.floor(tmp / 2);
      len++;
    }
    for (let i = 0; i < len; i++) {
      coder.bit(baseCtx + 1 + Math.min(i, 14), 1);
    }
    coder.bit(baseCtx + 1 + Math.min(len, 14), 0);
    for (let i = len - 1; i >= 0; i--) {
      const bitVal = Math.floor(v / 2 ** i) & 1;
      coder.bit(baseCtx + 16 + Math.min(i, 15), bitVal);
    }
    return v;
  } else {
    while (len < 24 && coder.bit(baseCtx + 1 + Math.min(len, 14), 0) === 1) {
      len++;
    }
    let out = 1;
    for (let i = len - 1; i >= 0; i--) {
      out = out * 2 + coder.bit(baseCtx + 16 + Math.min(i, 15), 0);
    }
    return out;
  }
}

function codeSInt(coder: Coder, baseCtx: number, value: number): number {
  const neg = coder.bit(baseCtx, value < 0 ? 1 : 0);
  const mag = codeUInt(coder, baseCtx + 1, Math.abs(Math.trunc(value)));
  return neg === 1 ? -mag : mag;
}

function codeTreeSymbol(coder: Coder, baseCtx: number, bits: number, value: number): number {
  let node = 1;
  let result = 0;
  for (let i = bits - 1; i >= 0; i--) {
    const bitVal = (value >>> i) & 1;
    const outBit = coder.bit(baseCtx + node - 1, bitVal);
    result = (result << 1) | outBit;
    node = (node << 1) | outBit;
  }
  return result;
}

function fnv1a32(bytes: Uint8Array, offset = 0): number {
  let h = 2166136261;
  for (let i = offset; i < bytes.length; i++) {
    h ^= bytes[i]!;
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  const b64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(code: string): Uint8Array {
  const clean = code.trim().replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(clean) || clean.length === 0) {
    throw new Error('无效的分享码字符');
  }
  const padded = clean.padEnd(clean.length + ((4 - (clean.length % 4)) % 4), '=');
  if (typeof atob === 'function') {
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return Uint8Array.from(Buffer.from(padded, 'base64'));
}

// 概率上下文槽位布局
const CTX = (() => {
  let offset = 0;
  const alloc = (n: number) => {
    const at = offset;
    offset += n;
    return at;
  };
  return {
    seed: alloc(SINT_CONTEXTS),
    timeQuant: alloc(UINT_CONTEXTS),
    defaultChunks: alloc(1),
    chunkCount: alloc(UINT_CONTEXTS),
    chunkX: alloc(SINT_CONTEXTS),
    chunkZ: alloc(SINT_CONTEXTS),
    voxelCount: alloc(UINT_CONTEXTS),
    sameQuad: alloc(2),
    quadGap: alloc(UINT_CONTEXTS),
    nextY: alloc(2),
    yVal: alloc(15), // 4-bit binary tree (2^4 - 1)
    samePalette: alloc(2),
    paletteVal: alloc(15), // 4-bit binary tree (12 palettes)
    hasMeta: alloc(1),
    gardenVal: alloc(3), // 2-bit binary tree (0=none, 1=bamboo, 2=flowerbed, 3=lotus)
    pathFlag: alloc(1),
    variantVal: alloc(3), // 2-bit binary tree (0..3)
    total: offset,
  };
})();

const GARDEN_TO_CODE = new Map<GardenKind, number>(
  GARDEN_KINDS.map((g, idx) => [g, idx + 1]),
);
const CODE_TO_GARDEN: readonly (GardenKind | undefined)[] = [undefined, ...GARDEN_KINDS];

const PALETTE_INDEX = new Map<PaletteId, number>(
  CANONICAL_PALETTE_IDS.map((id, idx) => [id, idx]),
);

export interface ShareIslandPayload {
  seed: number;
  chunks: string[];
  timeOfDay: number;
  voxels: VoxelGrid;
}

function isDefaultChunks(chunks: readonly string[]): boolean {
  if (chunks.length !== DEFAULT_INFINITE_GRID_CHUNKS.length) return false;
  for (let i = 0; i < chunks.length; i++) {
    if (chunks[i] !== DEFAULT_INFINITE_GRID_CHUNKS[i]) return false;
  }
  return true;
}

function runCodecBody(
  coder: Coder,
  input: ShareIslandPayload | null,
  grid?: IrregularQuadGrid,
  version: number = SHARE_CODEC_VERSION,
): ShareIslandPayload {
  const seed = codeSInt(coder, CTX.seed, input ? Math.trunc(input.seed) : 0);
  const timeQ = codeUInt(
    coder,
    CTX.timeQuant,
    input ? Math.round(Math.min(1, Math.max(0, input.timeOfDay)) * 100) : 0,
  );
  if (timeQ > 100) throw new Error('分享码中的时辰值越界');

  const chunks: string[] = [];
  const useDefaultChunks = coder.bit(
    CTX.defaultChunks,
    input ? (isDefaultChunks(input.chunks) ? 1 : 0) : 0,
  );
  if (useDefaultChunks === 1) {
    chunks.push(...DEFAULT_INFINITE_GRID_CHUNKS);
  } else {
    const chunkCount = codeUInt(coder, CTX.chunkCount, input ? input.chunks.length : 0);
    if (chunkCount > MAX_DECODE_CHUNKS) throw new Error('分享码中的区块数量越界');
    for (let i = 0; i < chunkCount; i++) {
      let cx = 0;
      let cz = 0;
      if (input) {
        const parts = input.chunks[i]!.split(',');
        cx = Number.parseInt(parts[0] ?? '0', 10);
        cz = Number.parseInt(parts[1] ?? '0', 10);
      }
      const rx = codeSInt(coder, CTX.chunkX, cx);
      const rz = codeSInt(coder, CTX.chunkZ, cz);
      if (Math.abs(rx) > 64 || Math.abs(rz) > 64) throw new Error('分享码中的区块坐标越界');
      chunks.push(`${rx},${rz}`);
    }
  }

  const sorted = input
    ? Array.from(input.voxels.values()).sort((a, b) =>
        a.quadId !== b.quadId ? a.quadId - b.quadId : a.y - b.y,
      )
    : [];

  const voxelCount = codeUInt(coder, CTX.voxelCount, sorted.length);
  if (voxelCount > MAX_DECODE_VOXELS) throw new Error('分享码中的体素数量超出上限');

  const voxels: VoxelGrid = new Map();
  let prevQuad = 0;
  let prevY = -1;
  let prevSameQuad = 0;
  let prevNextY = 0;
  let prevPaletteIdx = 0;
  let prevSamePalette = 0;

  for (let i = 0; i < voxelCount; i++) {
    const item = sorted[i];
    const inSameQuad = i > 0 && item ? (item.quadId === prevQuad ? 1 : 0) : 0;
    const sameQuad = i === 0 ? 0 : coder.bit(CTX.sameQuad + prevSameQuad, inSameQuad);
    prevSameQuad = sameQuad;

    let quadId: number;
    if (sameQuad === 1) {
      quadId = prevQuad;
    } else {
      const gap = codeUInt(
        coder,
        CTX.quadGap,
        item ? (i === 0 ? item.quadId : item.quadId - prevQuad - 1) : 0,
      );
      quadId = i === 0 ? gap : prevQuad + 1 + gap;
    }
    if (quadId < 0 || quadId > 200_000) throw new Error('分享码中的格子编号越界');

    let y: number;
    if (sameQuad === 1) {
      const isNext = item ? (item.y === prevY + 1 ? 1 : 0) : 0;
      const nextBit = coder.bit(CTX.nextY + prevNextY, isNext);
      prevNextY = nextBit;
      y = nextBit === 1 ? prevY + 1 : codeTreeSymbol(coder, CTX.yVal, 4, item ? item.y : 0);
    } else {
      y = codeTreeSymbol(coder, CTX.yVal, 4, item ? item.y : 0);
    }
    if (y < 0 || y >= MAX_DECODE_Y) throw new Error('分享码中的楼层高度越界');

    const itemPalIdx = item ? (PALETTE_INDEX.get(normalizePaletteId(item.palette)) ?? 0) : 0;
    const isSamePal = i > 0 ? (itemPalIdx === prevPaletteIdx ? 1 : 0) : 0;
    const samePal = i === 0 ? 0 : coder.bit(CTX.samePalette + prevSamePalette, isSamePal);
    prevSamePalette = samePal;
    const palIdx = samePal === 1 ? prevPaletteIdx : codeTreeSymbol(coder, CTX.paletteVal, 4, itemPalIdx);
    if (palIdx >= CANONICAL_PALETTE_IDS.length) throw new Error('分享码中的色板编号越界');

    let garden: GardenKind | undefined;
    let path = false;
    let variant = 0;
    if (version >= SHARE_CODEC_VERSION_V2) {
      const itemGardenCode = item?.garden ? (GARDEN_TO_CODE.get(item.garden) ?? 0) : 0;
      const itemPathBit = item?.path ? 1 : 0;
      const itemVariant = item?.variant ? Math.trunc(item.variant) & 3 : 0;
      const itemHasMeta = itemGardenCode !== 0 || itemPathBit !== 0 || itemVariant !== 0 ? 1 : 0;
      const hasMeta = coder.bit(CTX.hasMeta, itemHasMeta);
      if (hasMeta === 1) {
        const gCode = codeTreeSymbol(coder, CTX.gardenVal, 2, itemGardenCode);
        garden = CODE_TO_GARDEN[gCode];
        path = coder.bit(CTX.pathFlag, itemPathBit) === 1;
        variant = codeTreeSymbol(coder, CTX.variantVal, 2, itemVariant);
      }
    }

    prevQuad = quadId;
    prevY = y;
    prevPaletteIdx = palIdx;

    if (!grid || inBounds(grid, quadId, y)) {
      const voxel: VoxelData = {
        quadId,
        y,
        palette: CANONICAL_PALETTE_IDS[palIdx]!,
        placedAt: 0,
      };
      if (garden) voxel.garden = garden;
      if (path) voxel.path = true;
      if (variant > 0) voxel.variant = variant;
      voxels.set(coordKey(quadId, y), voxel);
    }
  }

  return {
    seed,
    chunks,
    timeOfDay: Math.round(timeQ) / 100,
    voxels,
  };
}

/**
 * 将岛屿编码为紧凑 Base64URL 分享码（可直接拼入 `#town=` 链接）。
 */
export function encodeIslandShareCode(
  voxels: VoxelGrid,
  seed: number,
  chunks: readonly string[] = DEFAULT_INFINITE_GRID_CHUNKS,
  timeOfDay = 0,
): string {
  let needsV2 = false;
  for (const v of voxels.values()) {
    if (v.garden || v.path || (v.variant !== undefined && v.variant > 0)) {
      needsV2 = true;
      break;
    }
  }
  const version = needsV2 ? SHARE_CODEC_VERSION_V2 : SHARE_CODEC_VERSION;
  const encoder = new RangeEncoder(CTX.total);
  runCodecBody(encoder, { seed, chunks: [...chunks], timeOfDay, voxels }, undefined, version);
  const body = encoder.finish();

  const packet = new Uint8Array(7 + body.length);
  packet[0] = SHARE_CODEC_MAGIC[0];
  packet[1] = SHARE_CODEC_MAGIC[1];
  packet[2] = version;
  packet.set(body, 7);

  const checksum = fnv1a32(body, 0);
  packet[3] = checksum & 0xff;
  packet[4] = (checksum >>> 8) & 0xff;
  packet[5] = (checksum >>> 16) & 0xff;
  packet[6] = (checksum >>> 24) & 0xff;

  return toBase64Url(packet);
}

/**
 * 解码并校验 Base64URL 分享码，损坏或版本不兼容时抛出明确中文错误。
 */
export function decodeIslandShareCode(code: string, grid?: IrregularQuadGrid): ShareIslandPayload {
  const cleaned = code.startsWith(SHARE_HASH_PREFIX)
    ? code.slice(SHARE_HASH_PREFIX.length)
    : code.startsWith('town=')
      ? code.slice(5)
      : code;
  const packet = fromBase64Url(cleaned);
  if (packet.length < 8) {
    throw new Error('分享码过短或已损坏');
  }
  if (packet[0] !== SHARE_CODEC_MAGIC[0] || packet[1] !== SHARE_CODEC_MAGIC[1]) {
    throw new Error('不是有效的《口袋江南》分享码');
  }
  const version = packet[2]!;
  if (version !== SHARE_CODEC_VERSION && version !== SHARE_CODEC_VERSION_V2) {
    throw new Error(`不支持的分享码版本：${version}`);
  }
  const expectedChecksum =
    ((packet[3]!) | ((packet[4]!) << 8) | ((packet[5]!) << 16) | ((packet[6]!) << 24)) >>> 0;
  const body = packet.subarray(7);
  const actualChecksum = fnv1a32(body, 0);
  if (expectedChecksum !== actualChecksum) {
    throw new Error('分享码校验失败，链接可能已截断');
  }

  const decoder = new RangeDecoder(body, CTX.total);
  return runCodecBody(decoder, null, grid, version);
}

export function buildShareUrl(baseHref: string, shareCode: string): string {
  const hashIndex = baseHref.indexOf('#');
  const cleanBase = hashIndex >= 0 ? baseHref.slice(0, hashIndex) : baseHref;
  return `${cleanBase}${SHARE_HASH_PREFIX}${shareCode}`;
}

export function extractShareCodeFromHash(hash: string): string | null {
  if (!hash) return null;
  const normalized = hash.startsWith('#') ? hash : `#${hash}`;
  if (!normalized.startsWith(SHARE_HASH_PREFIX)) return null;
  const code = normalized.slice(SHARE_HASH_PREFIX.length).trim();
  return code.length > 0 ? code : null;
}
