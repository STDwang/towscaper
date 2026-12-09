/**
 * Jiangnan soundscape (S5):
 * - CC0-friendly guzheng/dizi BGM routed through Web Audio (with repaired pentatonic fallback);
 * - Unified 7-layer wooden-fish (木鱼) + guqin harmonic (古琴泛音) pentatonic scale for BOTH build & demolish;
 * - Camera-relative 3D spatialization (stereo pan, distance gain, air-absorption lowpass);
 * - Anti-fatigue sparse time-of-day ambient events anchored to real scene entities (晨鸡、早雀、午间巷梆、暮色橹声、归鸟、夜虫、檐滴);
 * - Deterministic PRNG only (zero Math.random()).
 */

import bgmUrl from '../assets/audio/jiangnan-bgm.mp3';
import { createSeededRandom, type RandomSource } from '../render/random';
import {
  PENTATONIC_7_HZ,
  computeAmbientEventWeights,
  computeScaleNote,
  selectAmbientEvent,
  type AmbientEventKind,
  type CameraBasis,
  type SoundscapeAnchors,
  type SpatialAudioParams,
} from './soundscape';

export type UiTapVariant = 'default' | 'preset' | 'photo' | 'save' | 'reset';

export interface SoundscapeFrameInput {
  timeOfDay: number;
  rain: number;
  wind: number;
  gust: number;
  fog: number;
  camera: CameraBasis;
  anchors: SoundscapeAnchors;
}

export interface AudioDiagnostics {
  muted: boolean;
  musicEnabled: boolean;
  ambienceVolume: number;
  lastPlaceNoteIdx: number;
  lastDemolishNoteIdx: number;
  lastSpatialPan: number;
  lastSpatialGain: number;
  lastAmbientEvent: AmbientEventKind | null;
  ambientEventCount: number;
  flutterCount: number;
  uiTapCount: number;
}

interface AmbienceNodes {
  seaGain: GainNode;
  washGain: GainNode;
  rainGain: GainNode;
  rainLowGain: GainNode;
  windGain: GainNode;
}

/** 确定性循环噪声底：pink 用于雨/风/浪花/羽翼，brown 用于水涌低频 */
function createNoiseBuffer(
  ctx: AudioContext,
  kind: 'pink' | 'brown',
  seconds: number,
  rand: RandomSource,
): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = rand() * 2 - 1;
      if (kind === 'pink') {
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.969 * b2 + white * 0.153852;
        b3 = 0.8665 * b3 + white * 0.3104856;
        b4 = 0.55 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.016898;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
        b6 = white * 0.115926;
      } else {
        last = (last + 0.02 * white) / 1.02;
        data[i] = last * 3.5;
      }
    }
    const fade = Math.floor(ctx.sampleRate * 0.05);
    for (let i = 0; i < fade; i++) {
      const t = i / fade;
      data[i] = data[i] * t + data[length - fade + i] * (1 - t);
    }
  }
  return buffer;
}

export class JiangnanAudio {
  private readonly rand: RandomSource;
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private muted = false;
  private musicEnabled = true;
  private musicTimer: ReturnType<typeof setTimeout> | null = null;
  private musicStep = 0;
  private bgm: HTMLAudioElement | null = null;
  private bgmSource: MediaElementAudioSourceNode | null = null;
  private bgmReady = false;
  private bgmFailed = false;
  private ambienceGain: GainNode | null = null;
  private ambience: AmbienceNodes | null = null;
  private pinkNoiseBuf: AudioBuffer | null = null;
  private ambienceVolume = 0.8;
  private weather = { rain: 0.28, wind: 0.32, gust: 1, fog: 0.22 };
  private dropBudget = 0;

  private lastPlaceTime = -1;
  private lastPlaceNoteIdx = -1;
  private lastDemolishTime = -1;
  private lastDemolishNoteIdx = -1;
  private lastFlutterTime = -1;

  // S5 稀疏环境声事件防疲劳调度状态
  private nextAmbientEventSec = 3.2;
  private lastAmbientKind: AmbientEventKind | null = null;
  private ambientEventCount = 0;
  private flutterCount = 0;
  private uiTapCount = 0;
  private lastSpatialPan = 0;
  private lastSpatialGain = 1;

  constructor(seed = 20261209) {
    this.rand = createSeededRandom(seed);
  }

  public getDiagnostics(): AudioDiagnostics {
    return {
      muted: this.muted,
      musicEnabled: this.musicEnabled,
      ambienceVolume: this.ambienceVolume,
      lastPlaceNoteIdx: this.lastPlaceNoteIdx,
      lastDemolishNoteIdx: this.lastDemolishNoteIdx,
      lastSpatialPan: this.lastSpatialPan,
      lastSpatialGain: this.lastSpatialGain,
      lastAmbientEvent: this.lastAmbientKind,
      ambientEventCount: this.ambientEventCount,
      flutterCount: this.flutterCount,
      uiTapCount: this.uiTapCount,
    };
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.cancelMusicTimer();
      this.pauseBgm();
      this.masterGain?.gain.setTargetAtTime(0, this.ctx?.currentTime ?? 0, 0.025);
      return;
    }

    const ctx = this.ensureContext();
    this.masterGain?.gain.setTargetAtTime(0.82, ctx?.currentTime ?? 0, 0.025);
    if (this.musicEnabled && ctx) {
      if (this.bgmFailed) this.scheduleMusicStep();
      else this.playBgm();
    }
  }

  public setMusicEnabled(enabled: boolean): void {
    this.musicEnabled = enabled;
    if (!enabled) {
      this.cancelMusicTimer();
      this.pauseBgm();
      this.musicGain?.gain.setTargetAtTime(0, this.ctx?.currentTime ?? 0, 0.08);
      return;
    }

    const ctx = this.ensureContext();
    if (ctx) {
      this.musicGain?.gain.setTargetAtTime(0.62, ctx.currentTime, 0.12);
      if (this.bgmFailed) this.scheduleMusicStep();
      else this.playBgm();
    }
  }

  public dispose(): void {
    this.cancelMusicTimer();
    if (this.bgm) {
      this.bgm.pause();
      this.bgm.removeAttribute('src');
      this.bgm.load();
      this.bgm = null;
    }
    this.bgmSource?.disconnect();
    this.bgmSource = null;
    this.bgmReady = false;
    this.bgmFailed = false;
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close();
    }
    this.ctx = null;
    this.masterGain = null;
    this.musicGain = null;
    this.ambienceGain = null;
    this.ambience = null;
    this.pinkNoiseBuf = null;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  /** 首次指针按下时解锁音频上下文，环境声随之淡入 */
  public unlock(): void {
    this.ensureContext();
  }

  public setAmbienceVolume(volume: number): void {
    this.ambienceVolume = Math.min(1, Math.max(0, volume));
    if (this.ctx && this.ambienceGain) {
      this.ambienceGain.gain.setTargetAtTime(this.ambienceVolume, this.ctx.currentTime, 0.15);
    }
  }

  /** 同步基础天气噪声底（雨幕、水涌、拍岸与微风），随镜头距岛远近柔和缩放 */
  public updateWeather(
    rain: number,
    wind: number,
    gust: number,
    fog: number,
    cameraDistanceFactor = 1,
  ): void {
    this.weather = { rain, wind, gust, fog };
    const ctx = this.ctx;
    const a = this.ambience;
    if (!ctx || !a) return;
    const t = ctx.currentTime;
    const near = Math.min(1, Math.max(0.35, cameraDistanceFactor));
    a.rainGain.gain.setTargetAtTime(0.28 * Math.pow(rain, 0.8) * near, t, 0.6);
    a.rainLowGain.gain.setTargetAtTime(0.15 * Math.pow(rain, 1.6) * near, t, 0.8);
    a.seaGain.gain.setTargetAtTime((0.18 + 0.14 * wind + 0.04 * rain) * (0.6 + 0.4 * near), t, 1.2);
    a.washGain.gain.setTargetAtTime((0.045 + 0.075 * wind) * near, t, 1.2);
    a.windGain.gain.setTargetAtTime(
      (0.01 + 0.12 * wind * wind) * gust * (1 + fog * 0.18),
      t,
      0.5,
    );
  }

  /**
   * S5 时辰空间环境声推进（由引擎按 0.25s 节拍调用，零每帧分配）：
   * - 同步连续雨风水底与镜头远近衰减；
   * - 按防疲劳稀疏间隔（5.2–13.5 秒）在真实世界挂点触发对应时辰的江南天籁。
   */
  public updateSoundscape(dtSec: number, input: SoundscapeFrameInput): void {
    const dx = input.anchors.islandCenter.x - input.camera.position.x;
    const dy = input.anchors.islandCenter.y - input.camera.position.y;
    const dz = input.anchors.islandCenter.z - input.camera.position.z;
    const camDist = Math.hypot(dx, dy, dz);
    const distanceFactor = Math.min(1, Math.max(0.42, 1.25 - camDist / 48));

    this.updateWeather(input.rain, input.wind, input.gust, input.fog, distanceFactor);

    if (this.muted || this.ambienceVolume <= 0.01) return;

    this.nextAmbientEventSec -= Math.max(0, dtSec);
    if (this.nextAmbientEventSec > 0) return;

    const profile = computeAmbientEventWeights(
      input.timeOfDay,
      input.rain,
      input.fog,
      input.wind,
      input.anchors,
    );
    this.nextAmbientEventSec =
      profile.minIntervalSec + this.rand() * (profile.maxIntervalSec - profile.minIntervalSec);

    const event = selectAmbientEvent(
      profile,
      input.anchors,
      input.camera,
      this.lastAmbientKind,
      this.rand,
    );
    if (!event) return;

    this.lastAmbientKind = event.kind;
    this.ambientEventCount++;
    this.lastSpatialPan = event.spatial.pan;
    this.lastSpatialGain = event.spatial.gain;

    const ctx = this.ctx;
    const out = this.ambienceGain;
    if (!ctx || !out || ctx.state !== 'running') return;

    const start = ctx.currentTime + 0.04;
    switch (event.kind) {
      case 'rooster':
        this.playDistantRooster(ctx, out, start, event.spatial);
        break;
      case 'morning_bird':
        this.playBirdCall(ctx, out, start, event.spatial, false);
        break;
      case 'returning_bird':
        this.playBirdCall(ctx, out, start, event.spatial, true);
        break;
      case 'street_vendor':
        this.playStreetClapper(ctx, out, start, event.spatial);
        break;
      case 'oar_splash':
        this.playOarStroke(ctx, out, start, event.spatial);
        break;
      case 'night_cricket':
        this.playNightCricket(ctx, out, start, event.spatial);
        break;
      case 'eave_drip':
        this.playEaveDripInternal(ctx, out, start, event.spatial, event.position.y <= 0.05);
        break;
    }
  }

  /** 雨滴落海：按命中数节制触发清脆的水滴「叮咚」（上限防疲劳） */
  public notifyRainHits(hits: number, spatial?: SpatialAudioParams): void {
    const ctx = this.ctx;
    const out = this.ambienceGain;
    if (!ctx || !out || this.muted || ctx.state !== 'running') return;
    this.dropBudget = Math.min(2.5, this.dropBudget + hits * 0.025);
    while (this.dropBudget >= 1) {
      this.dropBudget -= 1;
      const dropSpatial: SpatialAudioParams = spatial ?? {
        pan: this.rand() * 1.5 - 0.75,
        gain: 0.65 + this.rand() * 0.3,
        lowpassHz: 5200,
        distance: 14,
      };
      this.playEaveDripInternal(ctx, out, ctx.currentTime + this.rand() * 0.14, dropSpatial, true);
    }
  }

  /** 构建空间路由终点（空气吸收低通 -> 距离衰减 -> 立体声声像 -> 输出母线） */
  private createSpatialSink(
    ctx: AudioContext,
    out: AudioNode,
    spatial?: SpatialAudioParams,
  ): AudioNode {
    if (!spatial) return out;
    this.lastSpatialPan = spatial.pan;
    this.lastSpatialGain = spatial.gain;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = Math.max(1200, Math.min(8000, spatial.lowpassHz));
    lp.Q.value = 0.55;

    const distGain = ctx.createGain();
    distGain.gain.value = Math.max(0.06, Math.min(1, spatial.gain));
    lp.connect(distGain);

    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-0.85, Math.min(0.85, spatial.pan));
      distGain.connect(panner);
      panner.connect(out);
    } else {
      distGain.connect(out);
    }
    return lp;
  }

  private playEaveDripInternal(
    ctx: AudioContext,
    out: AudioNode,
    start: number,
    spatial: SpatialAudioParams,
    onWater: boolean,
  ): void {
    const sink = this.createSpatialSink(ctx, out, spatial);
    const f0 = (onWater ? 660 : 920) + this.rand() * 680;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f0, start);
    osc.frequency.exponentialRampToValueAtTime(
      f0 * (onWater ? 1.65 + this.rand() * 0.45 : 0.76),
      start + 0.042,
    );
    const peak = (0.014 + this.rand() * 0.022) * (0.55 + this.weather.rain * 0.5);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(peak, start + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + (onWater ? 0.085 : 0.055));
    osc.connect(gain);
    gain.connect(sink);
    osc.start(start);
    osc.stop(start + 0.11);
  }

  /** 远村晨鸡：隔雾轻啼，柔和不刺耳 */
  private playDistantRooster(
    ctx: AudioContext,
    out: AudioNode,
    start: number,
    spatial: SpatialAudioParams,
  ): void {
    const sink = this.createSpatialSink(ctx, out, {
      ...spatial,
      gain: spatial.gain * 0.65,
      lowpassHz: Math.min(spatial.lowpassHz, 2600),
    });
    const osc = ctx.createOscillator();
    const formant = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'sawtooth';
    formant.type = 'bandpass';
    formant.frequency.value = 1150;
    formant.Q.value = 3.2;

    // 4 段自然扬抑啼鸣轮廓（喔—喔—喔——）
    osc.frequency.setValueAtTime(520, start);
    osc.frequency.exponentialRampToValueAtTime(680, start + 0.11);
    osc.frequency.setValueAtTime(620, start + 0.16);
    osc.frequency.exponentialRampToValueAtTime(860, start + 0.30);
    osc.frequency.setValueAtTime(820, start + 0.38);
    osc.frequency.exponentialRampToValueAtTime(1040, start + 0.56);
    osc.frequency.exponentialRampToValueAtTime(640, start + 1.05);

    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(0.032, start + 0.06);
    gain.gain.setValueAtTime(0.018, start + 0.14);
    gain.gain.linearRampToValueAtTime(0.036, start + 0.24);
    gain.gain.linearRampToValueAtTime(0.042, start + 0.52);
    gain.gain.exponentialRampToValueAtTime(0.0004, start + 1.12);

    osc.connect(formant);
    formant.connect(gain);
    gain.connect(sink);
    osc.start(start);
    osc.stop(start + 1.16);
  }

  /** 檐雀/归鸟清鸣：晨间轻扬、暮色缓降 */
  private playBirdCall(
    ctx: AudioContext,
    out: AudioNode,
    start: number,
    spatial: SpatialAudioParams,
    returning: boolean,
  ): void {
    const sink = this.createSpatialSink(ctx, out, spatial);
    const notes = returning ? 2 : 2 + (this.rand() < 0.45 ? 1 : 0);
    const base = returning ? 1850 + this.rand() * 320 : 2300 + this.rand() * 520;

    for (let i = 0; i < notes; i++) {
      const t0 = start + i * (returning ? 0.22 : 0.14);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      const fStart = base * (1 - i * 0.07);
      const fEnd = returning ? fStart * 0.78 : fStart * (i === notes - 1 ? 1.16 : 1.08);
      osc.frequency.setValueAtTime(fStart, t0);
      osc.frequency.exponentialRampToValueAtTime(fEnd, t0 + 0.095);

      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(returning ? 0.024 : 0.03, t0 + 0.014);
      gain.gain.exponentialRampToValueAtTime(0.0003, t0 + 0.115);

      osc.connect(gain);
      gain.connect(sink);
      osc.start(t0);
      osc.stop(t0 + 0.13);
    }
  }

  /** 午间水巷远梆/竹板轻唤：极克制的江南市井远声（双竹梆 + 远茶楼轻铃） */
  private playStreetClapper(
    ctx: AudioContext,
    out: AudioNode,
    start: number,
    spatial: SpatialAudioParams,
  ): void {
    const sink = this.createSpatialSink(ctx, out, {
      ...spatial,
      gain: spatial.gain * 0.78,
      lowpassHz: Math.min(spatial.lowpassHz, 3400),
    });
    const strikes = [
      { dt: 0, hz: 880, peak: 0.042 },
      { dt: 0.23, hz: 1120, peak: 0.034 },
    ];
    for (const s of strikes) {
      const t0 = start + s.dt;
      const osc = ctx.createOscillator();
      const bp = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(s.hz * 1.08, t0);
      osc.frequency.exponentialRampToValueAtTime(s.hz, t0 + 0.015);
      bp.type = 'bandpass';
      bp.frequency.value = s.hz * 1.15;
      bp.Q.value = 3.6;

      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(s.peak, t0 + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0004, t0 + 0.085);

      osc.connect(bp);
      bp.connect(gain);
      gain.connect(sink);
      osc.start(t0);
      osc.stop(t0 + 0.1);
    }
  }

  /** 乌篷船摇橹声：木轴轻咿呀 + 船桨入水柔荡 */
  private playOarStroke(
    ctx: AudioContext,
    out: AudioNode,
    start: number,
    spatial: SpatialAudioParams,
  ): void {
    const sink = this.createSpatialSink(ctx, out, spatial);

    // 1. 极轻木橹轴咿呀
    const creak = ctx.createOscillator();
    const creakBp = ctx.createBiquadFilter();
    const creakGain = ctx.createGain();
    creak.type = 'sawtooth';
    creak.frequency.setValueAtTime(240 + this.rand() * 45, start);
    creak.frequency.exponentialRampToValueAtTime(305 + this.rand() * 35, start + 0.18);
    creakBp.type = 'bandpass';
    creakBp.frequency.value = 580;
    creakBp.Q.value = 4.5;
    creakGain.gain.setValueAtTime(0.0001, start);
    creakGain.gain.linearRampToValueAtTime(0.015, start + 0.06);
    creakGain.gain.exponentialRampToValueAtTime(0.0003, start + 0.24);
    creak.connect(creakBp);
    creakBp.connect(creakGain);
    creakGain.connect(sink);
    creak.start(start);
    creak.stop(start + 0.26);

    // 2. 桨叶拨水声（扫频带通粉噪声）
    if (this.pinkNoiseBuf) {
      const tSplash = start + 0.14;
      const src = ctx.createBufferSource();
      src.buffer = this.pinkNoiseBuf;
      const bp = ctx.createBiquadFilter();
      const gain = ctx.createGain();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(640, tSplash);
      bp.frequency.exponentialRampToValueAtTime(240, tSplash + 0.44);
      bp.Q.value = 1.6;
      gain.gain.setValueAtTime(0.0001, tSplash);
      gain.gain.linearRampToValueAtTime(0.055, tSplash + 0.09);
      gain.gain.exponentialRampToValueAtTime(0.0005, tSplash + 0.52);
      src.connect(bp);
      bp.connect(gain);
      gain.connect(sink);
      src.start(tSplash, this.rand() * Math.max(0.5, this.pinkNoiseBuf.duration - 0.8), 0.56);
    }
  }

  /** 夜阑稀疏虫鸣：3 声轻脆短振，留白悠长不吵耳 */
  private playNightCricket(
    ctx: AudioContext,
    out: AudioNode,
    start: number,
    spatial: SpatialAudioParams,
  ): void {
    const sink = this.createSpatialSink(ctx, out, spatial);
    const freq = 3950 + this.rand() * 420;
    const pulses = 3;
    for (let i = 0; i < pulses; i++) {
      const t0 = start + i * 0.088;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.linearRampToValueAtTime(0.018, t0 + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0003, t0 + 0.052);
      osc.connect(gain);
      gain.connect(sink);
      osc.start(t0);
      osc.stop(t0 + 0.06);
    }
  }

  /** 惊鸟振翅声（S3/S5 联动）：邻近落块或拆块惊飞屋脊麻雀/栏杆白鹭时按实位发声 */
  public playBirdFlutter(spatial?: SpatialAudioParams, isEgret = false): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    if (now - this.lastFlutterTime < 0.35) return;
    this.lastFlutterTime = now;
    this.flutterCount++;

    const sink = this.createSpatialSink(ctx, this.masterGain, spatial);

    // 1. 轻柔羽翼扑腾（2-3 下带通粉噪声脉冲）
    if (this.pinkNoiseBuf) {
      const flaps = isEgret ? 2 : 3;
      for (let i = 0; i < flaps; i++) {
        const t0 = now + i * (isEgret ? 0.11 : 0.065);
        const src = ctx.createBufferSource();
        src.buffer = this.pinkNoiseBuf;
        const bp = ctx.createBiquadFilter();
        const gain = ctx.createGain();
        bp.type = 'bandpass';
        bp.frequency.value = isEgret ? 560 + i * 70 : 1120 + i * 140;
        bp.Q.value = 1.9;
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.linearRampToValueAtTime(isEgret ? 0.065 : 0.048, t0 + 0.016);
        gain.gain.exponentialRampToValueAtTime(0.0005, t0 + (isEgret ? 0.095 : 0.055));
        src.connect(bp);
        bp.connect(gain);
        gain.connect(sink);
        src.start(t0, this.rand() * Math.max(0.5, this.pinkNoiseBuf.duration - 0.3), 0.11);
      }
    }

    // 2. 一声短促惊鸣
    const chirp = ctx.createOscillator();
    const chirpGain = ctx.createGain();
    chirp.type = 'sine';
    const f0 = isEgret ? 760 + this.rand() * 90 : 2150 + this.rand() * 320;
    chirp.frequency.setValueAtTime(f0, now + 0.02);
    chirp.frequency.exponentialRampToValueAtTime(f0 * (isEgret ? 1.24 : 1.32), now + 0.09);
    chirpGain.gain.setValueAtTime(0.0001, now + 0.02);
    chirpGain.gain.linearRampToValueAtTime(isEgret ? 0.028 : 0.024, now + 0.032);
    chirpGain.gain.exponentialRampToValueAtTime(0.0003, now + 0.11);
    chirp.connect(chirpGain);
    chirpGain.connect(sink);
    chirp.start(now + 0.02);
    chirp.stop(now + 0.12);
  }

  private startAmbience(ctx: AudioContext, out: GainNode): void {
    const pink = createNoiseBuffer(ctx, 'pink', 5, this.rand);
    const brown = createNoiseBuffer(ctx, 'brown', 7, this.rand);
    this.pinkNoiseBuf = pink;
    const loop = (buffer: AudioBuffer): AudioBufferSourceNode => {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.start(0, this.rand() * buffer.duration);
      return src;
    };
    const lfo = (hz: number, depth: number, target: AudioParam): void => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.frequency.value = hz;
      g.gain.value = depth;
      osc.connect(g);
      g.connect(target);
      osc.start();
    };
    const gainNode = (value: number): GainNode => {
      const g = ctx.createGain();
      g.gain.value = value;
      return g;
    };
    const filter = (type: BiquadFilterType, freq: number, q = 0.7): BiquadFilterNode => {
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      return f;
    };

    // 水涌：低频棕噪声 + 慢速起伏（约 12 秒一涌）
    const seaGain = gainNode(0);
    const seaLp = filter('lowpass', 360, 0.5);
    const swell = gainNode(0.58);
    loop(brown).connect(seaLp);
    seaLp.connect(swell);
    swell.connect(seaGain);
    seaGain.connect(out);
    lfo(0.083, 0.36, swell.gain);
    lfo(0.031, 150, seaLp.frequency);

    // 轻波拍岸：带通粉噪声，节奏与水涌错开
    const washGain = gainNode(0);
    const washBp = filter('bandpass', 1050, 0.7);
    const washSwell = gainNode(0.48);
    loop(pink).connect(washBp);
    washBp.connect(washSwell);
    washSwell.connect(washGain);
    washGain.connect(out);
    lfo(0.127, 0.45, washSwell.gain);

    // 雨幕：高通粉噪声 + 大雨时的低频轰鸣
    const rainGain = gainNode(0);
    const rainHp = filter('highpass', 820);
    const rainLp = filter('lowpass', 6600);
    loop(pink).connect(rainHp);
    rainHp.connect(rainLp);
    rainLp.connect(rainGain);
    rainGain.connect(out);
    const rainLowGain = gainNode(0);
    const rainLowLp = filter('lowpass', 250);
    loop(brown).connect(rainLowLp);
    rainLowLp.connect(rainLowGain);
    rainLowGain.connect(out);

    // 微风：窄带粉噪声，中心频率缓慢游移
    const windGain = gainNode(0);
    const windBp = filter('bandpass', 410, 1.6);
    loop(pink).connect(windBp);
    windBp.connect(windGain);
    windGain.connect(out);
    lfo(0.071, 210, windBp.frequency);

    this.ambience = { seaGain, washGain, rainGain, rainLowGain, windGain };
    const w = this.weather;
    this.updateWeather(w.rain, w.wind, w.gust, w.fog);
  }

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    if (typeof window === 'undefined') return null;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.82;
      this.masterGain.connect(this.ctx.destination);
      this.musicGain = this.ctx.createGain();
      this.musicGain.gain.value = this.musicEnabled ? 0.62 : 0;
      this.musicGain.connect(this.masterGain);
      this.ambienceGain = this.ctx.createGain();
      this.ambienceGain.gain.value = this.ambienceVolume;
      this.ambienceGain.connect(this.masterGain);
      this.startAmbience(this.ctx, this.ambienceGain);
      this.setupBgm(this.ctx);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {
        // Ignore resume failure prior to user gesture
      });
    }
    if (this.musicEnabled && !this.muted) {
      if (this.bgmFailed || !this.bgm) this.scheduleMusicStep();
      else this.playBgm();
    }
    return this.ctx;
  }

  /** Route the licensed BGM through musicGain; keep the procedural melody as a fallback. */
  private setupBgm(ctx: AudioContext): void {
    if (this.bgm || !this.musicGain || typeof Audio === 'undefined') return;
    const audio = new Audio();
    audio.src = bgmUrl;
    audio.loop = true;
    audio.preload = 'auto';
    audio.addEventListener('error', () => {
      this.bgmFailed = true;
      this.bgmReady = false;
      this.cancelMusicTimer();
      if (this.musicEnabled && !this.muted) this.scheduleMusicStep();
    });
    audio.addEventListener('canplay', () => {
      if (this.bgmFailed) return;
      this.bgmReady = true;
      this.cancelMusicTimer();
      if (this.musicEnabled && !this.muted) this.playBgm();
    });
    try {
      const source = ctx.createMediaElementSource(audio);
      source.connect(this.musicGain);
      this.bgmSource = source;
      this.bgm = audio;
    } catch {
      this.bgmFailed = true;
    }
  }

  private playBgm(): void {
    if (this.bgmFailed || !this.bgm || !this.musicEnabled || this.muted) return;
    const attempt = this.bgm.play();
    if (attempt && typeof attempt.catch === 'function') {
      void attempt.catch(() => {
        // Autoplay policy: playback resumes on the next user gesture.
      });
    }
  }

  private pauseBgm(): void {
    this.bgm?.pause();
  }

  private cancelMusicTimer(): void {
    if (this.musicTimer !== null) {
      clearTimeout(this.musicTimer);
      this.musicTimer = null;
    }
  }

  private scheduleMusicStep(): void {
    // 修复旧版逻辑：仅在 BGM 未就绪且（加载失败或无 Audio 元素）时启用五声兜底曲
    if (
      this.musicTimer !== null ||
      this.bgmReady ||
      (!this.bgmFailed && this.bgm !== null) ||
      !this.musicEnabled ||
      this.muted ||
      !this.ctx ||
      !this.musicGain
    ) {
      return;
    }

    const ctx = this.ctx;
    const beat = this.musicStep % 8;
    const melody = [0, 2, 4, 2, 1, 3, 5, 3];
    const note = PENTATONIC_7_HZ[melody[beat]];
    const start = ctx.currentTime + 0.06;

    const pluck = ctx.createOscillator();
    const pluckGain = ctx.createGain();
    pluck.type = 'triangle';
    pluck.frequency.setValueAtTime(note * 0.5, start);
    pluckGain.gain.setValueAtTime(0.0001, start);
    pluckGain.gain.linearRampToValueAtTime(0.24, start + 0.012);
    pluckGain.gain.exponentialRampToValueAtTime(0.0005, start + 0.76);
    pluck.connect(pluckGain);
    pluckGain.connect(this.musicGain);
    pluck.start(start);
    pluck.stop(start + 0.78);

    if (beat === 0 || beat === 4) {
      const flute = ctx.createOscillator();
      const fluteGain = ctx.createGain();
      const fluteFilter = ctx.createBiquadFilter();
      flute.type = 'sine';
      flute.frequency.setValueAtTime(note, start);
      fluteFilter.type = 'lowpass';
      fluteFilter.frequency.setValueAtTime(1500, start);
      fluteGain.gain.setValueAtTime(0.0001, start);
      fluteGain.gain.linearRampToValueAtTime(0.052, start + 0.16);
      fluteGain.gain.exponentialRampToValueAtTime(0.0005, start + 1.38);
      flute.connect(fluteFilter);
      fluteFilter.connect(fluteGain);
      fluteGain.connect(this.musicGain);
      flute.start(start);
      flute.stop(start + 1.4);
    }

    this.musicStep++;
    this.musicTimer = setTimeout(() => {
      this.musicTimer = null;
      this.scheduleMusicStep();
    }, 680);
  }

  /**
   * 落块音效（S5）：木鱼温润中空敲击 + 清越古琴泛音，严格按高度 y (0..6) 走五声音阶，
   * 并按落块 3D 位置做立体声声像与远近衰减。
   */
  public playPlace(y: number, spatial?: SpatialAudioParams): void {
    const ctx = this.ensureContext();
    const now = ctx ? ctx.currentTime : this.lastPlaceTime + 0.5;
    const note = computeScaleNote(
      y,
      'place',
      this.lastPlaceNoteIdx,
      this.lastPlaceTime >= 0 ? now - this.lastPlaceTime : 99,
      this.rand,
    );
    this.lastPlaceTime = now;
    this.lastPlaceNoteIdx = note.noteIndex;
    if (spatial) {
      this.lastSpatialPan = spatial.pan;
      this.lastSpatialGain = spatial.gain;
    }
    if (!ctx || !this.masterGain) return;

    const sink = this.createSpatialSink(ctx, this.masterGain, spatial);

    // 1. 木鱼中空敲击体（温润木腔，短促上扬击头 + 饱满共鸣）
    const wood = ctx.createOscillator();
    const woodBp = ctx.createBiquadFilter();
    const woodGain = ctx.createGain();
    wood.type = 'triangle';
    wood.frequency.setValueAtTime(note.woodblockHz * 1.14, now);
    wood.frequency.exponentialRampToValueAtTime(note.woodblockHz, now + 0.018);
    woodBp.type = 'bandpass';
    woodBp.frequency.setValueAtTime(note.woodblockHz * 1.35, now);
    woodBp.Q.value = 3.2;

    woodGain.gain.setValueAtTime(0.0001, now);
    woodGain.gain.linearRampToValueAtTime(0.24, now + 0.005);
    woodGain.gain.exponentialRampToValueAtTime(0.0006, now + 0.14);

    wood.connect(woodBp);
    woodBp.connect(woodGain);
    woodGain.connect(sink);
    wood.start(now);
    wood.stop(now + 0.16);

    // 2. 古琴泛音（通透晶莹的正弦基音 + 极轻二倍泛音余韵）
    const qin = ctx.createOscillator();
    const qinGain = ctx.createGain();
    qin.type = 'sine';
    qin.frequency.setValueAtTime(note.harmonicHz, now + 0.004);
    qinGain.gain.setValueAtTime(0.0001, now + 0.004);
    qinGain.gain.linearRampToValueAtTime(0.145, now + 0.016);
    qinGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.54);
    qin.connect(qinGain);
    qinGain.connect(sink);
    qin.start(now + 0.004);
    qin.stop(now + 0.56);

    const overtone = ctx.createOscillator();
    const overGain = ctx.createGain();
    overtone.type = 'sine';
    overtone.frequency.setValueAtTime(note.harmonicHz * 2.0, now + 0.004);
    overGain.gain.setValueAtTime(0.0001, now + 0.004);
    overGain.gain.linearRampToValueAtTime(0.032, now + 0.012);
    overGain.gain.exponentialRampToValueAtTime(0.0003, now + 0.24);
    overtone.connect(overGain);
    overGain.connect(sink);
    overtone.start(now + 0.004);
    overtone.stop(now + 0.26);

    // 3. 第 0 层台基落水时的轻盈水珠「啵」
    if (y <= 0) {
      const drop = ctx.createOscillator();
      const dropGain = ctx.createGain();
      drop.type = 'sine';
      drop.frequency.setValueAtTime(note.woodblockHz * 0.92, now + 0.008);
      drop.frequency.exponentialRampToValueAtTime(note.harmonicHz * 0.96, now + 0.056);
      dropGain.gain.setValueAtTime(0.0001, now + 0.008);
      dropGain.gain.linearRampToValueAtTime(0.068, now + 0.016);
      dropGain.gain.exponentialRampToValueAtTime(0.0004, now + 0.088);
      drop.connect(dropGain);
      dropGain.connect(sink);
      drop.start(now + 0.008);
      drop.stop(now + 0.1);
    }
  }

  /**
   * 拆块音效（S5）：与落块共用同一五声音阶（按高度 y 变音高），
   * 以低沉空木鱼轻叩 + 回落古琴散音表达收撤，并支持 3D 空间化。
   */
  public playDemolish(y = 0, spatial?: SpatialAudioParams): void {
    const ctx = this.ensureContext();
    const now = ctx ? ctx.currentTime : this.lastDemolishTime + 0.5;
    const note = computeScaleNote(
      y,
      'demolish',
      this.lastDemolishNoteIdx,
      this.lastDemolishTime >= 0 ? now - this.lastDemolishTime : 99,
      this.rand,
    );
    this.lastDemolishTime = now;
    this.lastDemolishNoteIdx = note.noteIndex;
    if (spatial) {
      this.lastSpatialPan = spatial.pan;
      this.lastSpatialGain = spatial.gain;
    }
    if (!ctx || !this.masterGain) return;

    const sink = this.createSpatialSink(ctx, this.masterGain, spatial);

    // 1. 低沉木鱼反敲（微微下行）
    const wood = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    const woodGain = ctx.createGain();
    wood.type = 'sine';
    wood.frequency.setValueAtTime(note.woodblockHz * 1.06, now);
    wood.frequency.exponentialRampToValueAtTime(note.woodblockHz * 0.72, now + 0.12);
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(note.woodblockHz * 2.4, now);
    woodGain.gain.setValueAtTime(0.0001, now);
    woodGain.gain.linearRampToValueAtTime(0.15, now + 0.008);
    woodGain.gain.exponentialRampToValueAtTime(0.0006, now + 0.17);
    wood.connect(lp);
    lp.connect(woodGain);
    woodGain.connect(sink);
    wood.start(now);
    wood.stop(now + 0.19);

    // 2. 柔落古琴余音（按高度变音高，轻缓回落）
    const qin = ctx.createOscillator();
    const qinGain = ctx.createGain();
    qin.type = 'triangle';
    qin.frequency.setValueAtTime(note.harmonicHz, now + 0.005);
    qin.frequency.exponentialRampToValueAtTime(note.harmonicHz * 0.94, now + 0.24);
    qinGain.gain.setValueAtTime(0.0001, now + 0.005);
    qinGain.gain.linearRampToValueAtTime(0.072, now + 0.015);
    qinGain.gain.exponentialRampToValueAtTime(0.0004, now + 0.28);
    qin.connect(qinGain);
    qinGain.connect(sink);
    qin.start(now + 0.005);
    qin.stop(now + 0.3);
  }

  /**
   * Crisp Guzheng (古筝) pentatonic ascending arpeggio on first wonder unlock.
   */
  public playWonderUnlock(): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5, 1174.66, 1318.51];

    notes.forEach((freq, i) => {
      const start = now + i * 0.072;
      const osc = ctx.createOscillator();
      const over = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      over.type = 'sawtooth';
      over.frequency.setValueAtTime(freq * 2.002, start);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(freq * 5.5, start);
      filter.frequency.exponentialRampToValueAtTime(freq * 1.4, start + 0.55);

      const overGain = ctx.createGain();
      overGain.gain.setValueAtTime(0.16, start);
      overGain.gain.exponentialRampToValueAtTime(0.001, start + 0.25);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.11, start + 0.009);
      gain.gain.exponentialRampToValueAtTime(0.0006, start + 0.92);

      osc.connect(filter);
      over.connect(overGain);
      overGain.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain!);

      osc.start(start);
      over.start(start);
      osc.stop(start + 0.96);
      over.stop(start + 0.3);
    });
  }

  /**
   * 细腻木质交互轻音（覆盖色板、模式、撤销重做、时辰/天气预设、留影、存档与镜头复位）。
   */
  public playUiTap(variant: UiTapVariant = 'default'): void {
    this.uiTapCount++;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    const now = ctx.currentTime;
    if (variant === 'preset' || variant === 'save') {
      const pair = variant === 'save' ? [523.25, 783.99] : [587.33, 659.25];
      pair.forEach((hz, idx) => {
        const t0 = now + idx * 0.05;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(hz, t0);
        gain.gain.setValueAtTime(0.0001, t0);
        gain.gain.linearRampToValueAtTime(0.045, t0 + 0.006);
        gain.gain.exponentialRampToValueAtTime(0.0004, t0 + 0.14);
        osc.connect(gain);
        gain.connect(this.masterGain!);
        osc.start(t0);
        osc.stop(t0 + 0.15);
      });
      return;
    }

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = variant === 'photo' ? 'sine' : 'triangle';

    if (variant === 'photo') {
      osc.frequency.setValueAtTime(760, now);
      osc.frequency.exponentialRampToValueAtTime(340, now + 0.036);
    } else if (variant === 'reset') {
      osc.frequency.setValueAtTime(330, now);
      osc.frequency.exponentialRampToValueAtTime(523.25, now + 0.08);
    } else {
      osc.frequency.setValueAtTime(420, now);
      osc.frequency.exponentialRampToValueAtTime(290, now + 0.045);
    }

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(variant === 'photo' ? 0.05 : 0.058, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0005, now + (variant === 'reset' ? 0.1 : 0.055));

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.11);
  }
}
