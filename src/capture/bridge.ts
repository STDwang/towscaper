import type { PaletteId } from '../game/types';

export interface CaptureTelemetry {
  mode: string;
  shot: string | null;
  camera: {
    pos: [number, number, number];
    fovDeg: number;
    yawDeg: number;
    pitchDeg: number;
  };
  minClearance: number;
  plannedShots: string[];
  renderParamsHash: string;
  drawCalls: number;
  triangles: number;
  textureBytes: number;
  frameMs: number;
}

export interface CaptureBridge {
  ready: Promise<void>;
  loadIsland(kind: 'demo' | 'random' | 'gallery', seed?: number): void;
  loadGalleryFixture(id: string): boolean;
  setBuildCameraPreset(preset: 'default' | 'low' | 'back' | 'far'): void;
  setHoverPreview(kind: 'build' | 'remove' | 'none'): void;
  triggerDemoPlace(): boolean;
  applyEdits(
    edits: Array<{ op: 'add' | 'remove'; quadId: number; y: number; palette?: PaletteId }>,
  ): void;
  setMode(mode: 'build' | 'tour'): void;
  enterTour(): void;
  gotoShot(id: 'S1' | 'S2' | 'S3' | 'S4' | 'S5' | 'S6', tSec: number): boolean;
  setLook(yawDeg: number, pitchDeg: number): void;
  setImagery(
    flags: Partial<Record<'rain' | 'ripples' | 'petals' | 'fogCards' | 'smoke', boolean>>,
  ): void;
  step(dtSec: number): void;
  renderIdBuffer(): void;
  getTelemetry(): CaptureTelemetry;
}

export interface CaptureHost {
  ready?: Promise<void>;
  loadIslandByKind(kind: 'demo' | 'random' | 'gallery', seed?: number): void;
  loadGalleryFixture?(id: string): boolean;
  setBuildCameraPreset?(preset: 'default' | 'low' | 'back' | 'far'): void;
  setHoverPreview?(kind: 'build' | 'remove' | 'none'): void;
  triggerDemoPlace?(): boolean;
  setViewMode(mode: 'build' | 'tour'): void;
  gotoShot?(id: 'S1' | 'S2' | 'S3' | 'S4' | 'S5' | 'S6', tSec: number): boolean;
  setImagery?(
    flags: Partial<Record<'rain' | 'ripples' | 'petals' | 'fogCards' | 'smoke', boolean>>,
  ): void;
  stepFrame(dtSec: number, blendDt?: number): void;
  getCaptureTelemetry(): CaptureTelemetry;
}

declare global {
  interface Window {
    __JIANGNAN_CAPTURE__?: CaptureBridge;
    __JIANGNAN_RENDER_HASH__?: string;
  }
}

export function isCaptureMode(): boolean {
  if (typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('capture') === '1';
}

/**
 * 挂载确定性采样桥到 window.__JIANGNAN_CAPTURE__（仅 ?capture=1 生效）。
 * 严禁在采样模式下修改任何材质、光照、后处理或镜头参数。
 */
export function attachCaptureBridge(host: CaptureHost): () => void {
  if (typeof window === 'undefined') return () => {};

  const bridge: CaptureBridge = {
    ready: host.ready ?? Promise.resolve(),
    loadIsland(kind, seed) {
      host.loadIslandByKind(kind, seed);
    },
    loadGalleryFixture(id) {
      return host.loadGalleryFixture ? host.loadGalleryFixture(id) : false;
    },
    setBuildCameraPreset(preset) {
      host.setBuildCameraPreset?.(preset);
    },
    setHoverPreview(kind) {
      host.setHoverPreview?.(kind);
    },
    triggerDemoPlace() {
      return host.triggerDemoPlace ? host.triggerDemoPlace() : false;
    },
    applyEdits() {
      // M2 骨架重构接入后实现
    },
    setMode(mode) {
      host.setViewMode(mode);
    },
    enterTour() {
      host.setViewMode('tour');
    },
    gotoShot(id, tSec) {
      return host.gotoShot ? host.gotoShot(id, tSec) : false;
    },
    setLook() {
      // M4 镜头导演接入后实现
    },
    setImagery(flags) {
      host.setImagery?.(flags);
    },
    step(dtSec) {
      host.stepFrame(dtSec, dtSec);
    },
    renderIdBuffer() {
      // M3/M4 编号缓冲接入后实现
    },
    getTelemetry() {
      return host.getCaptureTelemetry();
    },
  };

  window.__JIANGNAN_CAPTURE__ = bridge;
  return () => {
    if (window.__JIANGNAN_CAPTURE__ === bridge) {
      delete window.__JIANGNAN_CAPTURE__;
    }
  };
}
