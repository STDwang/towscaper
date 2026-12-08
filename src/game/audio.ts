/**
 * Jiangnan soundscape: CC0-friendly guzheng/dizi BGM (Otomusu, "Teahouse in the
 * Moonlight") routed through Web Audio, plus procedural rain/water/wind ambience.
 * If the BGM asset fails to load, the original pentatonic melody is used instead.
 */

import bgmUrl from '../assets/audio/jiangnan-bgm.mp3';

// Chinese Pentatonic Scale ascending with height y (0..5): C5, D5, E5, G5, A5, C6
const PENTATONIC_HZ = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];

interface AmbienceNodes {
  seaGain: GainNode;
  washGain: GainNode;
  rainGain: GainNode;
  rainLowGain: GainNode;
  windGain: GainNode;
}

/** 循环噪声底：pink 用于雨/风/浪花，brown 用于海涌低频 */
function createNoiseBuffer(ctx: AudioContext, kind: 'pink' | 'brown', seconds: number): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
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
    // 首尾交叉淡化，循环无爆音
    const fade = Math.floor(ctx.sampleRate * 0.05);
    for (let i = 0; i < fade; i++) {
      const t = i / fade;
      data[i] = data[i] * t + data[length - fade + i] * (1 - t);
    }
  }
  return buffer;
}

export class JiangnanAudio {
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
  private ambienceVolume = 0.8;
  private weather = { rain: 0.28, wind: 0.32, gust: 1, fog: 0.22 };
  private dropBudget = 0;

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
    if (this.musicEnabled && ctx) this.playBgm();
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
      // Normalised master recording is quieter than the old oscillator melody.
      this.musicGain?.gain.setTargetAtTime(0.62, ctx.currentTime, 0.12);
      this.playBgm();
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

  /** 同步天气：雨声、海涌、浪花与风声的层级 */
  public updateWeather(rain: number, wind: number, gust: number, fog: number): void {
    this.weather = { rain, wind, gust, fog };
    const ctx = this.ctx;
    const a = this.ambience;
    if (!ctx || !a) return;
    const t = ctx.currentTime;
    a.rainGain.gain.setTargetAtTime(0.3 * Math.pow(rain, 0.8), t, 0.6);
    a.rainLowGain.gain.setTargetAtTime(0.16 * Math.pow(rain, 1.6), t, 0.8);
    a.seaGain.gain.setTargetAtTime(0.2 + 0.16 * wind + 0.05 * rain, t, 1.2);
    a.washGain.gain.setTargetAtTime(0.05 + 0.08 * wind, t, 1.2);
    a.windGain.gain.setTargetAtTime((0.012 + 0.13 * wind * wind) * gust * (1 + fog * 0.2), t, 0.5);
  }

  /** 雨滴落海：按命中数概率触发清脆的水滴「叮咚」 */
  public notifyRainHits(hits: number): void {
    const ctx = this.ctx;
    const out = this.ambienceGain;
    if (!ctx || !out || this.muted || ctx.state !== 'running') return;
    this.dropBudget = Math.min(4, this.dropBudget + hits * 0.035);
    while (this.dropBudget >= 1) {
      this.dropBudget -= 1;
      this.playWaterDrop(ctx, out, ctx.currentTime + Math.random() * 0.12);
    }
  }

  private playWaterDrop(ctx: AudioContext, out: AudioNode, start: number): void {
    const f0 = 620 + Math.random() * 1100;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f0, start);
    osc.frequency.exponentialRampToValueAtTime(f0 * (1.6 + Math.random() * 0.6), start + 0.045);
    const peak = (0.012 + Math.random() * 0.03) * (0.6 + this.weather.rain * 0.5);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(peak, start + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.07 + Math.random() * 0.04);
    osc.connect(gain);
    let tail: AudioNode = gain;
    if (typeof ctx.createStereoPanner === 'function') {
      const pan = ctx.createStereoPanner();
      pan.pan.value = Math.random() * 1.6 - 0.8;
      gain.connect(pan);
      tail = pan;
    }
    tail.connect(out);
    osc.start(start);
    osc.stop(start + 0.13);
  }

  private startAmbience(ctx: AudioContext, out: GainNode): void {
    const pink = createNoiseBuffer(ctx, 'pink', 5);
    const brown = createNoiseBuffer(ctx, 'brown', 7);
    const loop = (buffer: AudioBuffer): AudioBufferSourceNode => {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      src.start(0, Math.random() * buffer.duration);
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

    // 海涌：低频棕噪声 + 慢速起伏（约 12 秒一涌）
    const seaGain = gainNode(0);
    const seaLp = filter('lowpass', 380, 0.5);
    const swell = gainNode(0.6);
    loop(brown).connect(seaLp);
    seaLp.connect(swell);
    swell.connect(seaGain);
    seaGain.connect(out);
    lfo(0.083, 0.38, swell.gain);
    lfo(0.031, 160, seaLp.frequency);

    // 浪花拍岸：带通粉噪声，节奏与海涌错开
    const washGain = gainNode(0);
    const washBp = filter('bandpass', 1100, 0.7);
    const washSwell = gainNode(0.5);
    loop(pink).connect(washBp);
    washBp.connect(washSwell);
    washSwell.connect(washGain);
    washGain.connect(out);
    lfo(0.127, 0.48, washSwell.gain);

    // 雨幕：高通粉噪声 + 大雨时的低频轰鸣
    const rainGain = gainNode(0);
    const rainHp = filter('highpass', 800);
    const rainLp = filter('lowpass', 7000);
    loop(pink).connect(rainHp);
    rainHp.connect(rainLp);
    rainLp.connect(rainGain);
    rainGain.connect(out);
    const rainLowGain = gainNode(0);
    const rainLowLp = filter('lowpass', 260);
    loop(brown).connect(rainLowLp);
    rainLowLp.connect(rainLowGain);
    rainLowGain.connect(out);

    // 风：窄带粉噪声，中心频率缓慢游移成呼啸
    const windGain = gainNode(0);
    const windBp = filter('bandpass', 420, 1.6);
    loop(pink).connect(windBp);
    windBp.connect(windGain);
    windGain.connect(out);
    lfo(0.071, 220, windBp.frequency);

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
      // Restricted WebView without MediaElementSource support: use procedural melody.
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
    if (
      this.musicTimer !== null ||
      this.bgmReady ||
      this.bgmFailed ||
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
    const note = PENTATONIC_HZ[melody[beat]];
    const start = ctx.currentTime + 0.06;

    const pluck = ctx.createOscillator();
    const pluckGain = ctx.createGain();
    pluck.type = 'triangle';
    pluck.frequency.setValueAtTime(note * 0.5, start);
    pluck.frequency.exponentialRampToValueAtTime(note * 0.5, start + 0.12);
    pluckGain.gain.setValueAtTime(0.0001, start);
    pluckGain.gain.linearRampToValueAtTime(0.26, start + 0.012);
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
      fluteGain.gain.linearRampToValueAtTime(0.055, start + 0.16);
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

  private lastPlaceTime = -1;
  private lastNoteIdx = -1;

  /**
   * Warm wooden marimba + water-droplet "bo" tone pitched on pentatonic scale by height y.
   * B6：连续快速点击（< 0.45s）时在五声音阶相邻音随机游走，避免机械重复。
   */
  public playPlace(y: number): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    let idx = Math.max(0, Math.min(PENTATONIC_HZ.length - 1, Math.floor(y)));
    if (now - this.lastPlaceTime < 0.45 && idx === this.lastNoteIdx) {
      const step = Math.random() < 0.5 ? -1 : 1;
      idx = Math.max(0, Math.min(PENTATONIC_HZ.length - 1, idx + step));
    }
    this.lastPlaceTime = now;
    this.lastNoteIdx = idx;
    const freq = PENTATONIC_HZ[idx];

    // 1. Warm wooden marimba body (fundamental sine + soft 2nd harmonic)
    const osc = ctx.createOscillator();
    const harm = ctx.createOscillator();
    const gain = ctx.createGain();
    const harmGain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * 0.92, now);
    osc.frequency.exponentialRampToValueAtTime(freq, now + 0.022);

    harm.type = 'triangle';
    harm.frequency.setValueAtTime(freq * 2.0, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.18, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.34);

    harmGain.gain.setValueAtTime(0.0001, now);
    harmGain.gain.linearRampToValueAtTime(0.045, now + 0.006);
    harmGain.gain.exponentialRampToValueAtTime(0.0004, now + 0.14);

    osc.connect(gain);
    harm.connect(harmGain);
    gain.connect(this.masterGain!);
    harmGain.connect(this.masterGain!);

    osc.start(now);
    harm.start(now);
    osc.stop(now + 0.36);
    harm.stop(now + 0.16);

    // 2. Crisp water-drop "bo" transient (quick upward pitch bend)
    const drop = ctx.createOscillator();
    const dropGain = ctx.createGain();
    drop.type = 'sine';
    drop.frequency.setValueAtTime(freq * 0.58, now);
    drop.frequency.exponentialRampToValueAtTime(freq * 1.18, now + 0.048);

    dropGain.gain.setValueAtTime(0.0001, now);
    dropGain.gain.linearRampToValueAtTime(0.09, now + 0.01);
    dropGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.075);

    drop.connect(dropGain);
    dropGain.connect(this.masterGain!);
    drop.start(now);
    drop.stop(now + 0.08);
  }

  /**
   * Low soft water-bubble sound on demolition.
   */
  public playDemolish(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(260, now);
    osc.frequency.exponentialRampToValueAtTime(115, now + 0.14);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(520, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.16, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.18);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain!);

    osc.start(now);
    osc.stop(now + 0.2);
  }

  /**
   * Crisp Guzheng (古筝) pentatonic ascending arpeggio on first wonder unlock.
   */
  public playWonderUnlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5, 1174.66, 1318.51];

    notes.forEach((freq, i) => {
      const start = now + i * 0.072;
      const osc = ctx.createOscillator();
      const over = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      // Plucked string timbre via filtered triangle + sawtooth shimmer
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      // Slight vibrato shimmer on top notes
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
   * Subtle wooden tap for UI toggles.
   */
  public playUiTap(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(290, now + 0.045);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.06, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0005, now + 0.055);

    osc.connect(gain);
    gain.connect(this.masterGain!);
    osc.start(now);
    osc.stop(now + 0.06);
  }
}
