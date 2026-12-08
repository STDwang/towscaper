/**
 * Procedural Jiangnan soundscape; no external audio assets are required.
 */

// Chinese Pentatonic Scale ascending with height y (0..5): C5, D5, E5, G5, A5, C6
const PENTATONIC_HZ = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];

export class JiangnanAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private muted = false;
  private musicEnabled = true;
  private musicTimer: ReturnType<typeof setTimeout> | null = null;
  private musicStep = 0;

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.cancelMusicTimer();
      this.masterGain?.gain.setTargetAtTime(0, this.ctx?.currentTime ?? 0, 0.025);
      return;
    }

    const ctx = this.ensureContext();
    this.masterGain?.gain.setTargetAtTime(0.82, ctx?.currentTime ?? 0, 0.025);
  }

  public setMusicEnabled(enabled: boolean): void {
    this.musicEnabled = enabled;
    if (!enabled) {
      this.cancelMusicTimer();
      this.musicGain?.gain.setTargetAtTime(0, this.ctx?.currentTime ?? 0, 0.08);
      return;
    }

    const ctx = this.ensureContext();
    if (ctx) {
      this.musicGain?.gain.setTargetAtTime(0.24, ctx.currentTime, 0.12);
      this.scheduleMusicStep();
    }
  }

  public dispose(): void {
    this.cancelMusicTimer();
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close();
    }
    this.ctx = null;
    this.masterGain = null;
    this.musicGain = null;
  }

  public isMuted(): boolean {
    return this.muted;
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
      this.musicGain.gain.value = this.musicEnabled ? 0.24 : 0;
      this.musicGain.connect(this.masterGain);
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {
        // Ignore resume failure prior to user gesture
      });
    }
    if (this.musicEnabled && !this.muted) this.scheduleMusicStep();
    return this.ctx;
  }

  private cancelMusicTimer(): void {
    if (this.musicTimer !== null) {
      clearTimeout(this.musicTimer);
      this.musicTimer = null;
    }
  }

  private scheduleMusicStep(): void {
    if (this.musicTimer !== null || !this.musicEnabled || this.muted || !this.ctx || !this.musicGain) {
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
