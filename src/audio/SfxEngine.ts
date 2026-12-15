/**
 * GRIPTAPE — SFX engine.
 *
 * Two halves:
 *  - One-shot physical cues (`playCue`) for every AudioCue name: wood, rubber,
 *    grip tape, urethane, steel, paper/tape UI ticks and short original jingles.
 *  - Persistent continuous layers created once at unlock and driven by the
 *    listener snapshot (`preUpdate`/`update`): wheel rolling per surface, wind
 *    rush, metal / dry grind loops and powerslide hiss. All continuous gains
 *    and filter frequencies are smoothed with setTargetAtTime (no clicks).
 */
import type { AudioCue, AudioListenerState, SurfaceKind } from '../contracts';
import {
  clamp,
  midiToFreq,
  playNoiseBurst,
  playTone,
  smoothParam,
  type NoiseBuffers,
  type NoiseColor,
} from './synth';

interface RollProfile {
  center: number;
  rate: number;
  q: number;
  gain: number;
  lp: number;
  lpRate: number;
  gritCenter: number;
  gritQ: number;
  gritGain: number;
}

const ROLL_PROFILES: Record<SurfaceKind, RollProfile> = {
  concrete: { center: 300, rate: 30, q: 0.85, gain: 0.28, lp: 2300, lpRate: 110, gritCenter: 1700, gritQ: 1.3, gritGain: 0.045 },
  asphalt: { center: 235, rate: 25, q: 0.72, gain: 0.34, lp: 1800, lpRate: 90, gritCenter: 1250, gritQ: 1.0, gritGain: 0.075 },
  marble: { center: 470, rate: 42, q: 1.35, gain: 0.21, lp: 3300, lpRate: 150, gritCenter: 2600, gritQ: 1.8, gritGain: 0.026 },
  wood: { center: 160, rate: 16, q: 2.3, gain: 0.33, lp: 1350, lpRate: 55, gritCenter: 760, gritQ: 2.2, gritGain: 0.065 },
  metal: { center: 520, rate: 46, q: 2.1, gain: 0.2, lp: 3600, lpRate: 150, gritCenter: 2300, gritQ: 2.4, gritGain: 0.032 },
  brick: { center: 260, rate: 26, q: 1.0, gain: 0.34, lp: 1700, lpRate: 80, gritCenter: 1100, gritQ: 1.1, gritGain: 0.08 },
  tile: { center: 420, rate: 38, q: 1.2, gain: 0.24, lp: 3000, lpRate: 130, gritCenter: 2300, gritQ: 1.4, gritGain: 0.038 },
  plastic: { center: 380, rate: 34, q: 0.95, gain: 0.24, lp: 2800, lpRate: 120, gritCenter: 1900, gritQ: 1.5, gritGain: 0.032 },
  dirt: { center: 150, rate: 15, q: 0.65, gain: 0.27, lp: 900, lpRate: 45, gritCenter: 520, gritQ: 0.9, gritGain: 0.06 },
  coping: { center: 580, rate: 48, q: 2.0, gain: 0.2, lp: 3800, lpRate: 150, gritCenter: 2600, gritQ: 2.2, gritGain: 0.038 },
};

/** MIDI references for the original cue jingles (all in D major). */
const NT = {
  A4: 69,
  D5: 74,
  E5: 76,
  Fs5: 78,
  A5: 81,
  B5: 83,
  Cs6: 85,
  D6: 86,
  Fs6: 90,
} as const;

interface ContinuousChain {
  rollSrc: AudioBufferSourceNode;
  rollBp: BiquadFilterNode;
  rollLp: BiquadFilterNode;
  rollGain: GainNode;
  gritSrc: AudioBufferSourceNode;
  gritBp: BiquadFilterNode;
  gritGain: GainNode;

  windSrc: AudioBufferSourceNode;
  windBp: BiquadFilterNode;
  windGain: GainNode;
  whistleSrc: AudioBufferSourceNode;
  whistleBp: BiquadFilterNode;
  whistleGain: GainNode;

  metalSrcA: AudioBufferSourceNode;
  metalBpA: BiquadFilterNode;
  metalSrcB: AudioBufferSourceNode;
  metalBpB: BiquadFilterNode;
  metalLpB: BiquadFilterNode;
  metalOsc: OscillatorNode;
  metalBpOsc: BiquadFilterNode;
  metalGain: GainNode;

  drySrc: AudioBufferSourceNode;
  dryBp: BiquadFilterNode;
  dryLp: BiquadFilterNode;
  dryLowSrc: AudioBufferSourceNode;
  dryLowBp: BiquadFilterNode;
  dryGain: GainNode;

  slideSrc: AudioBufferSourceNode;
  slideBp: BiquadFilterNode;
  slideLowSrc: AudioBufferSourceNode;
  slideLowBp: BiquadFilterNode;
  slideGain: GainNode;
}

export class SfxEngine {
  private readonly ctx: BaseAudioContext;
  private readonly dest: AudioNode;
  private readonly buffers: NoiseBuffers;
  private readonly rng: () => number;

  private chain: ContinuousChain | null = null;
  private sources: AudioScheduledSourceNode[] = [];
  private nodes: AudioNode[] = [];

  private listener: AudioListenerState | null = null;
  private paused = false;
  private accumulator = 0;
  private forceUpdate = true;
  private elapsed = 0;
  private disposed = false;
  private paramRng: () => number;

  constructor(ctx: BaseAudioContext, dest: AudioNode, buffers: NoiseBuffers, rng: () => number) {
    this.ctx = ctx;
    this.dest = dest;
    this.buffers = buffers;
    this.rng = rng;
    // Separate PRNG for deterministic but non-repeating continuous wobble.
    let seed = (0x9e3779b9 ^ Math.floor(rng() * 0xffffffff)) >>> 0;
    if (seed === 0) seed = 0x9e3779b9;
    this.paramRng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    this.buildContinuous();
  }

  // -------------------------------------------------------------------------
  // Continuous layer graph
  // -------------------------------------------------------------------------

  private loopSource(color: NoiseColor): AudioBufferSourceNode {
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers[color];
    src.loop = true;
    src.start(0);
    this.sources.push(src);
    return src;
  }

  private gain(value = 0): GainNode {
    const g = this.ctx.createGain();
    g.gain.value = value;
    this.nodes.push(g);
    return g;
  }

  private biquad(type: BiquadFilterType, freq: number, q: number): BiquadFilterNode {
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    this.nodes.push(f);
    return f;
  }

  private buildContinuous(): void {
    const ctx = this.ctx;
    const dest = this.dest;

    // --- Wheel rolling: pink body through band-pass + low-pass, plus grit layer.
    const rollSrc = this.loopSource('pink');
    const rollBp = this.biquad('bandpass', 320, 0.85);
    const rollLp = this.biquad('lowpass', 2300, 0.7);
    const rollGain = this.gain(0);
    rollSrc.connect(rollBp);
    rollBp.connect(rollLp);
    rollLp.connect(rollGain);
    rollGain.connect(dest);

    const gritSrc = this.loopSource('white');
    const gritBp = this.biquad('bandpass', 1700, 1.3);
    const gritGain = this.gain(0);
    gritSrc.connect(gritBp);
    gritBp.connect(gritGain);
    gritGain.connect(dest);

    // --- Wind rush + high-speed whistle.
    const windSrc = this.loopSource('pink');
    const windBp = this.biquad('bandpass', 360, 0.75);
    const windLp = this.biquad('lowpass', 2800, 0.6);
    const windGain = this.gain(0);
    windSrc.connect(windBp);
    windBp.connect(windLp);
    windLp.connect(windGain);
    windGain.connect(dest);

    const whistleSrc = this.loopSource('white');
    const whistleBp = this.biquad('bandpass', 1100, 5.5);
    const whistleGain = this.gain(0);
    whistleSrc.connect(whistleBp);
    whistleBp.connect(whistleGain);
    whistleGain.connect(dest);

    // --- Metal grind: two noise bands + sawtooth squeal through a tight band-pass.
    const metalGain = this.gain(0);
    metalGain.connect(dest);

    const metalSrcA = this.loopSource('white');
    const metalBpA = this.biquad('bandpass', 2700, 11);
    const metalGA = this.gain(0.55);
    metalSrcA.connect(metalBpA);
    metalBpA.connect(metalGA);
    metalGA.connect(metalGain);

    const metalSrcB = this.loopSource('pink');
    const metalBpB = this.biquad('bandpass', 700, 1.9);
    const metalLpB = this.biquad('lowpass', 4200, 0.7);
    const metalGB = this.gain(0.7);
    metalSrcB.connect(metalBpB);
    metalBpB.connect(metalLpB);
    metalLpB.connect(metalGB);
    metalGB.connect(metalGain);

    const metalOsc = ctx.createOscillator();
    metalOsc.type = 'sawtooth';
    metalOsc.frequency.value = 1300;
    metalOsc.start(0);
    this.sources.push(metalOsc);
    const metalBpOsc = this.biquad('bandpass', 1700, 7);
    const metalGOsc = this.gain(0.085);
    metalOsc.connect(metalBpOsc);
    metalBpOsc.connect(metalGOsc);
    metalGOsc.connect(metalGain);

    // --- Dry grind (concrete / marble / wood): gritty scrape + low body.
    const dryGain = this.gain(0);
    dryGain.connect(dest);
    const drySrc = this.loopSource('white');
    const dryBp = this.biquad('bandpass', 900, 1.15);
    const dryLp = this.biquad('lowpass', 3400, 0.7);
    const dryG = this.gain(0.85);
    drySrc.connect(dryBp);
    dryBp.connect(dryLp);
    dryLp.connect(dryG);
    dryG.connect(dryGain);
    const dryLowSrc = this.loopSource('pink');
    const dryLowBp = this.biquad('bandpass', 220, 1.8);
    const dryLowG = this.gain(0.5);
    dryLowSrc.connect(dryLowBp);
    dryLowBp.connect(dryLowG);
    dryLowG.connect(dryGain);

    // --- Powerslide hiss + urethane drag rumble.
    const slideGain = this.gain(0);
    slideGain.connect(dest);
    const slideSrc = this.loopSource('white');
    const slideHp = this.biquad('highpass', 950, 0.7);
    const slideBp = this.biquad('bandpass', 1900, 0.85);
    const slideG = this.gain(0.8);
    slideSrc.connect(slideHp);
    slideHp.connect(slideBp);
    slideBp.connect(slideG);
    slideG.connect(slideGain);
    const slideLowSrc = this.loopSource('pink');
    const slideLowBp = this.biquad('bandpass', 260, 0.9);
    const slideLowG = this.gain(0.45);
    slideLowSrc.connect(slideLowBp);
    slideLowBp.connect(slideLowG);
    slideLowG.connect(slideGain);

    this.chain = {
      rollSrc, rollBp, rollLp, rollGain, gritSrc, gritBp, gritGain,
      windSrc, windBp, windGain, whistleSrc, whistleBp, whistleGain,
      metalSrcA, metalBpA, metalSrcB, metalBpB, metalLpB, metalOsc, metalBpOsc, metalGain,
      drySrc, dryBp, dryLp, dryLowSrc, dryLowBp, dryGain,
      slideSrc, slideBp, slideLowSrc, slideLowBp, slideGain,
    };
  }

  // -------------------------------------------------------------------------
  // Listener state & per-frame update
  // -------------------------------------------------------------------------

  /**
   * Stores the listener snapshot. AudioSystem owns the object and updates its
   * fields in place before calling `update`, so no per-frame allocation occurs.
   * Only the first assignment forces an immediate layer refresh; later calls
   * simply swap the reference (the next 35 ms tick picks up changes).
   */
  setListenerState(state: AudioListenerState | null): void {
    const hadListener = this.listener !== null;
    this.listener = state;
    if (!hadListener && state !== null) this.forceUpdate = true;
  }

  /** While paused, movement layers duck to silence; ambience/music continue. */
  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    this.forceUpdate = true;
  }

  update(dt: number): void {
    if (this.disposed || !this.chain || !this.listener) return;
    const step = clamp(dt, 0, 0.25);
    this.elapsed += step;
    this.accumulator += step;
    if (!this.forceUpdate && this.accumulator < 0.035) return;
    this.accumulator = 0;
    this.forceUpdate = false;
    this.applyContinuous(this.listener);
  }

  private applyContinuous(s: AudioListenerState): void {
    const c = this.chain;
    if (!c) return;
    const now = this.ctx.currentTime;
    const moving = !this.paused && s.mode !== 'bail';
    const speed = Math.max(0, Number.isFinite(s.speed) ? s.speed : 0);
    const grounded = s.grounded && moving;
    const onGrind = s.grinding && moving;

    // ---------------- wheel rolling ----------------
    const canRoll = grounded && !onGrind && (s.mode === 'ground' || s.mode === 'manual');
    const speedRoll = Math.pow(clamp(speed / 11, 0, 1.15), 0.8);
    const rolling = canRoll && speed > 0.3 ? speedRoll : 0;
    const prof = ROLL_PROFILES[s.surface] ?? ROLL_PROFILES.concrete;
    const wob = 1 + 0.035 * Math.sin(this.elapsed * 17.3);
    smoothParam(c.rollGain.gain, rolling * prof.gain * wob, now, 0.07);
    smoothParam(c.gritGain.gain, rolling * prof.gritGain * wob, now, 0.07);
    smoothParam(c.rollBp.frequency, clamp(prof.center + speed * prof.rate, 60, 6000), now, 0.07);
    smoothParam(c.rollLp.frequency, clamp(prof.lp + speed * prof.lpRate, 300, 9000), now, 0.09);
    smoothParam(c.gritBp.frequency, clamp(prof.gritCenter + speed * prof.gritCenter * 0.9, 200, 8000), now, 0.07);
    if (Math.abs(c.rollBp.Q.value - prof.q) > 0.02) smoothParam(c.rollBp.Q, prof.q, now, 0.08);
    if (Math.abs(c.gritBp.Q.value - prof.gritQ) > 0.02) smoothParam(c.gritBp.Q, prof.gritQ, now, 0.08);

    // ---------------- wind ----------------
    const air = clamp(s.airTime * 1.1, 0, 1);
    const speedWind = Math.pow(clamp(speed / 20, 0, 1.1), 1.3);
    const windActive = moving;
    const windWobble = 1 + 0.08 * Math.sin(this.elapsed * 1.7 + speed * 0.3);
    const windTarget = windActive ? clamp(0.015 + speedWind * 0.26 + air * 0.2, 0, 0.45) * windWobble : 0;
    const whistleTarget = windActive ? clamp((speed - 9) / 12, 0, 1) * 0.07 + air * 0.025 : 0;
    smoothParam(c.windGain.gain, windTarget, now, 0.09);
    smoothParam(c.whistleGain.gain, whistleTarget, now, 0.1);
    smoothParam(c.windBp.frequency, clamp(320 + speedWind * 420 + air * 520, 120, 2600), now, 0.09);
    smoothParam(c.whistleBp.frequency, clamp(900 + speed * 40 + air * 200, 300, 5000), now, 0.09);

    // ---------------- grind ----------------
    let metalTarget = 0;
    let dryTarget = 0;
    let dryCenter = 860;
    let dryQ = 1.15;
    let dryLpFreq = 3400;
    let dryLowFreq = 220;
    if (onGrind) {
      const intensity = clamp(0.45 + speed / 14, 0.45, 1.15);
      const gs = s.grindSurface ?? s.surface;
      const flut = 1 + 0.08 * Math.sin(this.elapsed * 21.0);
      if (gs === 'metal' || gs === 'coping') {
        metalTarget = 0.34 * intensity * flut;
        const mb = 0.86 + 0.14 * Math.sin(this.elapsed * 31.0 + 0.8);
        smoothParam(c.metalBpA.frequency, clamp(2050 + speed * 75 + 90 * Math.sin(this.elapsed * 13.0), 900, 6500), now, 0.05);
        smoothParam(c.metalBpB.frequency, clamp(560 + speed * 18, 180, 1800), now, 0.06);
        smoothParam(c.metalBpOsc.frequency, clamp(1500 + speed * 48 + 70 * Math.sin(this.elapsed * 9.0), 500, 4200), now, 0.05);
        smoothParam(c.metalOsc.frequency, clamp((880 + speed * 70 + 38 * Math.sin(this.elapsed * 9.3)) * mb, 200, 3200), now, 0.04);
      } else {
        const shape = gs === 'wood' ? 0 : 1;
        dryTarget = 0.35 * intensity * (shape === 0 ? 0.85 : 1) * flut;
        if (gs === 'wood') {
          dryCenter = 430 + speed * 16;
          dryQ = 1.6;
          dryLpFreq = 2100;
          dryLowFreq = 150 + speed * 4;
        } else if (gs === 'marble' || gs === 'tile') {
          dryCenter = 960 + speed * 34;
          dryQ = 1.05;
          dryLpFreq = 3800;
          dryLowFreq = 240;
        } else if (gs === 'brick') {
          dryCenter = 700 + speed * 26;
          dryQ = 1.2;
          dryLpFreq = 3000;
          dryLowFreq = 200;
        } else {
          dryCenter = 840 + speed * 30;
          dryQ = 1.15;
          dryLpFreq = 3400;
          dryLowFreq = 220;
        }
      }
    }
    smoothParam(c.metalGain.gain, metalTarget, now, 0.045);
    smoothParam(c.dryGain.gain, dryTarget, now, 0.045);
    smoothParam(c.dryBp.frequency, clamp(dryCenter, 100, 6000), now, 0.06);
    smoothParam(c.dryBp.Q, dryQ, now, 0.08);
    smoothParam(c.dryLp.frequency, dryLpFreq, now, 0.07);
    smoothParam(c.dryLowBp.frequency, clamp(dryLowFreq, 60, 2000), now, 0.06);

    // ---------------- powerslide ----------------
    const sliding = s.sliding && grounded && !onGrind && speed > 1.2;
    const slideTarget = sliding ? 0.36 * clamp(0.4 + speed / 14, 0.4, 1.15) : 0;
    smoothParam(c.slideGain.gain, slideTarget, now, 0.055);
    smoothParam(c.slideBp.frequency, clamp(1400 + Math.min(speed, 22) * 46, 700, 4200), now, 0.07);
    smoothParam(c.slideLowBp.frequency, clamp(190 + Math.min(speed, 22) * 7, 80, 700), now, 0.07);
  }

  // -------------------------------------------------------------------------
  // One-shot cues
  // -------------------------------------------------------------------------

  private pluck(midi: number, at: number, gain: number, decay = 0.26, pan = 0): void {
    const freq = midiToFreq(midi);
    playTone(this.ctx, {
      dest: this.dest, type: 'triangle', freq, when: at, duration: decay,
      gain, attack: 0.003, decay, pan,
    });
    playTone(this.ctx, {
      dest: this.dest, type: 'sine', freq: freq * 2, when: at, duration: decay * 0.5,
      gain: gain * 0.3, attack: 0.002, decay: decay * 0.5, pan,
    });
  }

  private noise(
    when: number,
    duration: number,
    gain: number,
    color: NoiseColor,
    filters: Array<{ type: BiquadFilterType; freq: number; freqEnd?: number; q?: number; sweep?: number }>,
    opts: { attack?: number; hold?: number; pan?: number; panEnd?: number } = {},
  ): void {
    playNoiseBurst(this.ctx, this.buffers, {
      dest: this.dest,
      when,
      duration,
      gain,
      color,
      attack: opts.attack ?? 0.002,
      hold: opts.hold,
      pan: opts.pan,
      panEnd: opts.panEnd,
      filters,
      rng: this.paramRng,
    });
  }

  /** Plays any AudioCue one-shot. `intensity` is clamped to 0.05..1.5. */
  playCue(cue: AudioCue, intensity = 1): void {
    if (this.disposed) return;
    const t = this.ctx.currentTime + 0.004;
    const g = clamp(Number.isFinite(intensity) ? intensity : 1, 0.05, 1.5);
    switch (cue) {
      case 'ui_move':
        this.noise(t, 0.028, 0.1 * g, 'white', [{ type: 'bandpass', freq: 1750, q: 1.4 }], { attack: 0.001 });
        playTone(this.ctx, { dest: this.dest, type: 'sine', freq: 520, freqEnd: 370, glide: 0.028, when: t, duration: 0.04, gain: 0.07 * g, attack: 0.001, decay: 0.04 });
        break;
      case 'ui_select':
        this.noise(t, 0.04, 0.15 * g, 'white', [{ type: 'bandpass', freq: 1150, q: 1.1 }, { type: 'highpass', freq: 480 }], { attack: 0.001 });
        this.noise(t, 0.018, 0.05 * g, 'white', [{ type: 'highpass', freq: 2600 }], { attack: 0.001 });
        playTone(this.ctx, { dest: this.dest, type: 'triangle', freq: 268, freqEnd: 168, glide: 0.05, when: t, duration: 0.075, gain: 0.22 * g, attack: 0.0015, decay: 0.075 });
        break;
      case 'ui_back':
        this.noise(t, 0.045, 0.11 * g, 'white', [{ type: 'bandpass', freq: 680, q: 0.9 }], { attack: 0.001 });
        playTone(this.ctx, { dest: this.dest, type: 'sine', freq: 215, freqEnd: 118, glide: 0.06, when: t, duration: 0.09, gain: 0.2 * g, attack: 0.0015, decay: 0.09 });
        break;
      case 'ui_open':
        this.noise(t, 0.13, 0.1 * g, 'pink', [{ type: 'bandpass', freq: 520, freqEnd: 1700, q: 1.3, sweep: 0.85 }], { attack: 0.02 });
        playTone(this.ctx, { dest: this.dest, type: 'sine', freq: 165, freqEnd: 95, glide: 0.06, when: t + 0.085, duration: 0.08, gain: 0.13 * g, attack: 0.002, decay: 0.08 });
        break;
      case 'ui_close':
        this.noise(t, 0.11, 0.1 * g, 'pink', [{ type: 'bandpass', freq: 1500, freqEnd: 430, q: 1.2, sweep: 0.85 }], { attack: 0.008 });
        playTone(this.ctx, { dest: this.dest, type: 'sine', freq: 150, freqEnd: 90, glide: 0.05, when: t + 0.035, duration: 0.07, gain: 0.12 * g, attack: 0.002, decay: 0.07 });
        break;
      case 'push':
        this.push(t, g);
        break;
      case 'pop':
        this.pop(t, g);
        break;
      case 'land':
        this.playLand(g, 'concrete');
        break;
      case 'bail':
        this.bail(t, g);
        break;
      case 'flip':
        this.flip(t, g);
        break;
      case 'catch':
        this.noise(t, 0.035, 0.19 * g, 'white', [{ type: 'bandpass', freq: 1350, q: 1.1 }], { attack: 0.001 });
        playTone(this.ctx, { dest: this.dest, type: 'triangle', freq: 250, freqEnd: 145, glide: 0.03, when: t, duration: 0.055, gain: 0.25 * g, attack: 0.001, decay: 0.055 });
        playTone(this.ctx, { dest: this.dest, type: 'sine', freq: 520, freqEnd: 430, glide: 0.04, when: t + 0.004, duration: 0.045, gain: 0.065 * g, attack: 0.002, decay: 0.045 });
        break;
      case 'grind_start':
        this.playGrindStart(null, g);
        break;
      case 'grind_end':
        this.playGrindEnd(g);
        break;
      case 'slide':
        this.slideOnset(t, g);
        break;
      case 'manual_start':
        playTone(this.ctx, { dest: this.dest, type: 'sine', freq: 470, freqEnd: 610, glide: 0.05, when: t, duration: 0.075, gain: 0.085 * g, attack: 0.004, decay: 0.075 });
        this.noise(t, 0.055, 0.065 * g, 'white', [{ type: 'bandpass', freq: 1650, freqEnd: 2200, q: 1.6, sweep: 0.8 }], { attack: 0.006 });
        this.noise(t + 0.01, 0.09, 0.075 * g, 'pink', [{ type: 'bandpass', freq: 300, q: 1.5 }], { attack: 0.008 });
        playTone(this.ctx, { dest: this.dest, type: 'triangle', freq: 185, freqEnd: 110, glide: 0.03, when: t + 0.008, duration: 0.05, gain: 0.1 * g, attack: 0.001, decay: 0.05 });
        break;
      case 'marker_place':
        playTone(this.ctx, { dest: this.dest, type: 'sine', freq: 160, freqEnd: 78, glide: 0.06, when: t, duration: 0.11, gain: 0.3 * g, attack: 0.002, decay: 0.11 });
        this.noise(t, 0.085, 0.085 * g, 'white', [{ type: 'highpass', freq: 2400 }, { type: 'bandpass', freq: 3300, q: 0.9 }], { attack: 0.004 });
        this.pluck(NT.A5, t + 0.055, 0.095 * g, 0.22);
        this.pluck(NT.D6, t + 0.115, 0.08 * g, 0.28);
        break;
      case 'marker_return':
        this.noise(t, 0.16, 0.15 * g, 'white', [{ type: 'bandpass', freq: 520, freqEnd: 2100, q: 1.3, sweep: 0.55 }], { attack: 0.012, pan: 0.2, panEnd: -0.1 });
        this.noise(t + 0.11, 0.16, 0.11 * g, 'white', [{ type: 'bandpass', freq: 1900, freqEnd: 700, q: 1.3, sweep: 0.6 }], { attack: 0.012, pan: -0.1, panEnd: 0.15 });
        this.pluck(NT.E5, t + 0.2, 0.08 * g, 0.22);
        this.pluck(NT.A5, t + 0.265, 0.085 * g, 0.28);
        break;
      case 'combo_bank':
        this.comboBank(t, g);
        break;
      case 'combo_lost':
        playTone(this.ctx, {
          dest: this.dest, type: 'triangle', freq: 196, freqEnd: 165, glide: 0.16, when: t, duration: 0.26,
          gain: 0.16 * g, attack: 0.006, decay: 0.1, sustain: 0.6, release: 0.12,
          filter: { type: 'lowpass', freq: 1200, freqEnd: 520, q: 1.0 },
        });
        playTone(this.ctx, {
          dest: this.dest, type: 'triangle', freq: 147, freqEnd: 110, glide: 0.18, when: t + 0.14, duration: 0.28,
          gain: 0.13 * g, attack: 0.008, decay: 0.1, sustain: 0.55, release: 0.14,
          filter: { type: 'lowpass', freq: 1000, freqEnd: 400, q: 1.0 },
        });
        this.noise(t, 0.22, 0.11 * g, 'pink', [{ type: 'lowpass', freq: 700, freqEnd: 200, q: 0.8 }], { attack: 0.01 });
        break;
      case 'challenge_start':
        this.challengeStart(t, g);
        break;
      case 'challenge_complete':
        this.challengeComplete(t, g);
        break;
      case 'collectible':
        this.noise(t, 0.03, 0.07 * g, 'white', [{ type: 'bandpass', freq: 1500, q: 1.0 }], { attack: 0.001 });
        this.pluck(NT.E5, t, 0.085 * g, 0.18);
        this.pluck(NT.A5, t + 0.06, 0.09 * g, 0.2);
        this.pluck(NT.Cs6, t + 0.12, 0.09 * g, 0.28);
        this.noise(t + 0.12, 0.14, 0.035 * g, 'white', [{ type: 'highpass', freq: 4200 }], { attack: 0.01 });
        break;
      case 'checkpoint':
        this.noise(t, 0.03, 0.065 * g, 'white', [{ type: 'bandpass', freq: 1400, q: 1.0 }], { attack: 0.001 });
        this.pluck(NT.D5, t, 0.075 * g, 0.16);
        this.pluck(NT.A5, t + 0.06, 0.095 * g, 0.26);
        break;
      case 'trick_start':
        this.noise(t, 0.085, 0.085 * g, 'white', [{ type: 'bandpass', freq: 1300, freqEnd: 2300, q: 1.2, sweep: 0.8 }], { attack: 0.008 });
        playTone(this.ctx, { dest: this.dest, type: 'triangle', freq: 190, freqEnd: 140, glide: 0.03, when: t, duration: 0.045, gain: 0.075 * g, attack: 0.001, decay: 0.045 });
        break;
      case 'bump':
        playTone(this.ctx, { dest: this.dest, type: 'sine', freq: 88, freqEnd: 44, glide: 0.09, when: t, duration: 0.2, gain: 0.5 * g, attack: 0.002, decay: 0.2 });
        this.noise(t, 0.12, 0.25 * g, 'pink', [{ type: 'lowpass', freq: 620, freqEnd: 180, q: 0.8 }], { attack: 0.002 });
        playTone(this.ctx, { dest: this.dest, type: 'triangle', freq: 240, freqEnd: 150, glide: 0.03, when: t, duration: 0.045, gain: 0.11 * g, attack: 0.001, decay: 0.045 });
        break;
      default:
        break;
    }
  }

  private push(t: number, g: number): void {
    this.noise(t, 0.17, 0.21 * g, 'pink', [{ type: 'bandpass', freq: 420, freqEnd: 1500, q: 0.95, sweep: 0.7 }], { attack: 0.028, hold: 0.04, pan: 0.08 });
    this.noise(t + 0.005, 0.09, 0.055 * g, 'white', [{ type: 'bandpass', freq: 2300, q: 1.2 }], { attack: 0.02, pan: 0.08 });
    playTone(this.ctx, { dest: this.dest, type: 'sine', freq: 96, freqEnd: 50, glide: 0.1, when: t + 0.012, duration: 0.15, gain: 0.29 * g, attack: 0.004, decay: 0.15 });
  }

  private pop(t: number, g: number): void {
    this.noise(t, 0.05, 0.42 * g, 'white', [{ type: 'bandpass', freq: 1750, freqEnd: 950, q: 1.15, sweep: 0.7 }], { attack: 0.001 });
    this.noise(t, 0.022, 0.15 * g, 'white', [{ type: 'highpass', freq: 2800 }], { attack: 0.001 });
    playTone(this.ctx, { dest: this.dest, type: 'triangle', freq: 205, freqEnd: 86, glide: 0.06, when: t, duration: 0.085, gain: 0.38 * g, attack: 0.0015, decay: 0.085 });
    playTone(this.ctx, { dest: this.dest, type: 'sine', freq: 640, freqEnd: 410, glide: 0.03, when: t, duration: 0.035, gain: 0.12 * g, attack: 0.001, decay: 0.035 });
    playTone(this.ctx, { dest: this.dest, type: 'triangle', freq: 430, freqEnd: 255, glide: 0.05, when: t + 0.004, duration: 0.06, gain: 0.09 * g, attack: 0.002, decay: 0.06 });
  }

  private flip(t: number, g: number): void {
    this.noise(t, 0.15, 0.17 * g, 'pink', [{ type: 'bandpass', freq: 380, freqEnd: 1900, q: 1.2, sweep: 0.62 }], { attack: 0.015, pan: -0.2, panEnd: 0.2 });
    this.noise(t + 0.07, 0.18, 0.12 * g, 'pink', [{ type: 'bandpass', freq: 1700, freqEnd: 600, q: 1.5, sweep: 0.72 }], { attack: 0.012, pan: 0.2, panEnd: 0.05 });
    this.noise(t + 0.02, 0.15, 0.045 * g, 'white', [{ type: 'highpass', freq: 2300 }], { attack: 0.03 });
  }

  private slideOnset(t: number, g: number): void {
    this.noise(t, 0.42, 0.25 * g, 'white', [{ type: 'highpass', freq: 1100 }, { type: 'bandpass', freq: 2100, freqEnd: 1350, q: 0.8, sweep: 0.8 }], { attack: 0.02, hold: 0.05, pan: 0.1, panEnd: -0.15 });
    this.noise(t, 0.34, 0.15 * g, 'pink', [{ type: 'bandpass', freq: 360, q: 0.8 }], { attack: 0.025, hold: 0.03 });
    playTone(this.ctx, { dest: this.dest, type: 'triangle', freq: 640, freqEnd: 460, glide: 0.08, when: t, duration: 0.1, gain: 0.045 * g, attack: 0.004, decay: 0.1 });
  }

  private bail(t: number, g: number): void {
    const rng = this.paramRng;
    playTone(this.ctx, { dest: this.dest, type: 'sine', freq: 82, freqEnd: 40, glide: 0.18, when: t, duration: 0.3, gain: 0.48 * g, attack: 0.002, decay: 0.3 });
    this.noise(t, 0.3, 0.26 * g, 'pink', [{ type: 'lowpass', freq: 1400, freqEnd: 300, q: 0.6, sweep: 0.8 }], { attack: 0.003 });
    this.noise(t + 0.01, 0.28, 0.18 * g, 'white', [{ type: 'bandpass', freq: 2000, freqEnd: 600, q: 0.9, sweep: 0.8 }], { attack: 0.006 });

    // Board tumbling: a run of randomized wood knocks.
    let at = t + 0.05;
    for (let i = 0; i < 6; i++) {
      at += 0.055 + rng() * 0.07;
      const f0 = 150 + rng() * 270;
      const dur = 0.045 + rng() * 0.055;
      const pan = -0.45 + rng() * 0.9;
      const v = (0.3 - i * 0.032) * g;
      playTone(this.ctx, {
        dest: this.dest, type: 'triangle', freq: f0, freqEnd: f0 * 0.55, glide: 0.04, when: at,
        duration: dur, gain: v, attack: 0.0015, decay: dur, pan,
      });
      this.noise(at, 0.024, 0.1 * g, 'white', [{ type: 'bandpass', freq: f0 * 4.4, q: 2.2 }], { attack: 0.001, pan });
    }
    // Board scattering scrape and a final small wheel bounce.
    this.noise(t + 0.24, 0.38, 0.14 * g, 'white', [{ type: 'bandpass', freq: 1500, freqEnd: 480, q: 1.0, sweep: 0.85 }], { attack: 0.04, pan: -0.25, panEnd: 0.3 });
    playTone(this.ctx, { dest: this.dest, type: 'sine', freq: 280, freqEnd: 185, glide: 0.06, when: t + 0.44, duration: 0.09, gain: 0.11 * g, attack: 0.002, decay: 0.09, pan: 0.15 });
  }

  /** Landing thump with surface-specific flavour. Public: `playCue('land')` calls this with concrete. */
  playLand(intensity: number, surface: SurfaceKind = 'concrete'): void {
    if (this.disposed) return;
    const t = this.ctx.currentTime + 0.004;
    const g = clamp(Number.isFinite(intensity) ? intensity : 1, 0.12, 1.4);
    const isWood = surface === 'wood';
    const isMetal = surface === 'metal' || surface === 'coping';
    const isSoft = surface === 'dirt';
    const isHardTile = surface === 'tile' || surface === 'marble' || surface === 'plastic';

    const thumpDur = 0.24 + 0.08 * Math.min(1, g);
    playTone(this.ctx, {
      dest: this.dest, type: 'sine', freq: 92, freqEnd: 44, glide: 0.16, when: t,
      duration: thumpDur, gain: (isMetal ? 0.5 : 0.64) * g, attack: 0.002, decay: thumpDur,
    });
    this.noise(t, 0.17, (isSoft ? 0.2 : 0.3) * g, 'pink', [{ type: 'lowpass', freq: isSoft ? 700 : 1300, freqEnd: 280, q: 0.7, sweep: 0.85 }], { attack: 0.002 });
    const slapGain = (isSoft ? 0.4 : isWood ? 0.75 : isMetal ? 0.7 : 1) * 0.15 * g;
    this.noise(t, 0.06, slapGain, 'white', [{ type: 'bandpass', freq: 1900, freqEnd: 800, q: 0.9, sweep: 0.8 }], { attack: 0.0015 });

    if (isWood) {
      playTone(this.ctx, { dest: this.dest, type: 'triangle', freq: 215, freqEnd: 110, glide: 0.05, when: t, duration: 0.09, gain: 0.22 * g, attack: 0.0015, decay: 0.09 });
      playTone(this.ctx, { dest: this.dest, type: 'triangle', freq: 140, freqEnd: 86, glide: 0.07, when: t + 0.012, duration: 0.12, gain: 0.15 * g, attack: 0.002, decay: 0.12 });
    } else if (isMetal) {
      playTone(this.ctx, { dest: this.dest, type: 'triangle', freq: 880, when: t, duration: 0.16, gain: 0.06 * g, attack: 0.001, decay: 0.16 });
      playTone(this.ctx, { dest: this.dest, type: 'triangle', freq: 1320, when: t, duration: 0.12, gain: 0.04 * g, attack: 0.001, decay: 0.12 });
    } else if (isHardTile) {
      this.noise(t, 0.04, 0.11 * g, 'white', [{ type: 'highpass', freq: 2400 }], { attack: 0.001 });
      playTone(this.ctx, { dest: this.dest, type: 'sine', freq: 1600, freqEnd: 1400, glide: 0.03, when: t, duration: 0.05, gain: 0.04 * g, attack: 0.001, decay: 0.05 });
    } else if (isSoft) {
      this.noise(t + 0.01, 0.14, 0.11 * g, 'pink', [{ type: 'lowpass', freq: 520, q: 0.6 }], { attack: 0.004 });
    } else {
      // Concrete / asphalt / brick: little wood knock from the deck + trucks.
      playTone(this.ctx, { dest: this.dest, type: 'triangle', freq: 260, freqEnd: 150, glide: 0.03, when: t, duration: 0.045, gain: 0.1 * g, attack: 0.001, decay: 0.045 });
    }
  }

  playGrindStart(surface: SurfaceKind | null, intensity = 1, speed = 10): void {
    if (this.disposed) return;
    const t = this.ctx.currentTime + 0.004;
    const g = clamp(intensity, 0.1, 1.4);
    const sp = clamp(speed / 12, 0.4, 1.3);
    if (surface === null) {
      // Generic metallic scrape + clank for direct playCue('grind_start').
      this.noise(t, 0.15, 0.24 * g, 'white', [{ type: 'bandpass', freq: 2900, freqEnd: 2200, q: 3.2, sweep: 0.9 }], { attack: 0.004 });
      this.noise(t, 0.11, 0.14 * g, 'pink', [{ type: 'bandpass', freq: 720, q: 1.6 }], { attack: 0.004 });
      playTone(this.ctx, { dest: this.dest, type: 'triangle', freq: 1120, freqEnd: 860, glide: 0.07, when: t, duration: 0.085, gain: 0.12 * g, attack: 0.001, decay: 0.085 });
      playTone(this.ctx, { dest: this.dest, type: 'sine', freq: 170, freqEnd: 95, glide: 0.05, when: t, duration: 0.08, gain: 0.16 * g, attack: 0.002, decay: 0.08 });
      return;
    }
    if (surface === 'metal' || surface === 'coping') {
      this.noise(t, 0.16, 0.22 * g * sp, 'white', [{ type: 'bandpass', freq: 3300 + speed * 30, freqEnd: 2300, q: 4.0, sweep: 0.9 }], { attack: 0.003 });
      this.noise(t, 0.12, 0.12 * g, 'pink', [{ type: 'bandpass', freq: 700, q: 1.7 }], { attack: 0.004 });
      playTone(this.ctx, { dest: this.dest, type: 'triangle', freq: 1260, freqEnd: 980, glide: 0.07, when: t, duration: 0.095, gain: 0.14 * g, attack: 0.001, decay: 0.095 });
      playTone(this.ctx, { dest: this.dest, type: 'sine', freq: 1890, freqEnd: 1600, glide: 0.06, when: t, duration: 0.07, gain: 0.07 * g, attack: 0.001, decay: 0.07 });
    } else if (surface === 'wood') {
      this.noise(t, 0.13, 0.2 * g * sp, 'white', [{ type: 'bandpass', freq: 540, freqEnd: 420, q: 1.6, sweep: 0.9 }], { attack: 0.004 });
      playTone(this.ctx, { dest: this.dest, type: 'triangle', freq: 195, freqEnd: 112, glide: 0.05, when: t, duration: 0.09, gain: 0.18 * g, attack: 0.002, decay: 0.09 });
      this.noise(t, 0.09, 0.08 * g, 'pink', [{ type: 'bandpass', freq: 260, q: 1.4 }], { attack: 0.005 });
    } else {
      // Dry concrete / marble / tile / brick scrape.
      this.noise(t, 0.12, 0.25 * g * sp, 'white', [{ type: 'bandpass', freq: 1350, freqEnd: 900, q: 1.3, sweep: 0.9 }], { attack: 0.003 });
      this.noise(t, 0.1, 0.14 * g, 'pink', [{ type: 'bandpass', freq: 310, q: 1.4 }], { attack: 0.004 });
      playTone(this.ctx, { dest: this.dest, type: 'triangle', freq: 240, freqEnd: 150, glide: 0.04, when: t, duration: 0.055, gain: 0.1 * g, attack: 0.0015, decay: 0.055 });
    }
  }

  playGrindEnd(intensity = 1): void {
    if (this.disposed) return;
    const t = this.ctx.currentTime + 0.004;
    const g = clamp(intensity, 0.1, 1.4);
    this.noise(t, 0.14, 0.19 * g, 'white', [{ type: 'bandpass', freq: 2300, freqEnd: 750, q: 2.0, sweep: 0.78 }], { attack: 0.003 });
    this.noise(t, 0.12, 0.11 * g, 'pink', [{ type: 'lowpass', freq: 620, freqEnd: 240, q: 0.8, sweep: 0.9 }], { attack: 0.004 });
    playTone(this.ctx, { dest: this.dest, type: 'triangle', freq: 300, freqEnd: 160, glide: 0.05, when: t, duration: 0.07, gain: 0.12 * g, attack: 0.0015, decay: 0.07 });
  }

  private comboBank(t: number, g: number): void {
    this.pluck(NT.D5, t, 0.1 * g, 0.2);
    this.pluck(NT.Fs5, t + 0.07, 0.1 * g, 0.22);
    this.pluck(NT.A5, t + 0.14, 0.11 * g, 0.3);
    if (g >= 0.8) this.pluck(NT.D6, t + 0.21, 0.075 * g, 0.36);
    this.noise(t, 0.12, 0.085 * g, 'pink', [{ type: 'bandpass', freq: 900, freqEnd: 1600, q: 0.8, sweep: 0.7 }], { attack: 0.01 });
    playTone(this.ctx, { dest: this.dest, type: 'sine', freq: 110, freqEnd: 70, glide: 0.07, when: t, duration: 0.11, gain: 0.17 * g, attack: 0.003, decay: 0.11 });
  }

  private challengeStart(t: number, g: number): void {
    this.noise(t, 0.26, 0.1 * g, 'pink', [{ type: 'bandpass', freq: 400, freqEnd: 2200, q: 0.9, sweep: 0.85 }], { attack: 0.06 });
    this.pluck(NT.A4, t + 0.05, 0.095 * g, 0.22);
    this.pluck(NT.D5, t + 0.14, 0.095 * g, 0.24);
    this.pluck(NT.Fs5, t + 0.23, 0.1 * g, 0.28);
    this.pluck(NT.A5, t + 0.32, 0.115 * g, 0.4);
    playTone(this.ctx, { dest: this.dest, type: 'sine', freq: 147, freqEnd: 72, glide: 0.09, when: t + 0.05, duration: 0.14, gain: 0.2 * g, attack: 0.003, decay: 0.14 });
    this.noise(t + 0.32, 0.09, 0.09 * g, 'white', [{ type: 'bandpass', freq: 1800, q: 0.8 }], { attack: 0.002 });
  }

  private challengeComplete(t: number, g: number): void {
    this.pluck(NT.A5, t, 0.105 * g, 0.22);
    this.pluck(NT.B5, t + 0.09, 0.105 * g, 0.24);
    this.pluck(NT.D6, t + 0.18, 0.115 * g, 0.28);
    this.pluck(NT.Fs6, t + 0.29, 0.125 * g, 0.62);
    this.pluck(NT.D5, t + 0.29, 0.065 * g, 0.5);
    this.pluck(NT.A5, t + 0.29, 0.065 * g, 0.5);
    this.pluck(NT.D6, t + 0.46, 0.075 * g, 0.78);
    this.pluck(NT.A5, t + 0.46, 0.055 * g, 0.72);
    playTone(this.ctx, { dest: this.dest, type: 'sine', freq: 130, freqEnd: 62, glide: 0.1, when: t + 0.29, duration: 0.15, gain: 0.28 * g, attack: 0.003, decay: 0.15 });
    this.noise(t + 0.29, 0.12, 0.1 * g, 'white', [{ type: 'bandpass', freq: 1900, q: 0.8 }], { attack: 0.002 });
    this.noise(t + 0.29, 0.42, 0.04 * g, 'white', [{ type: 'highpass', freq: 5200 }], { attack: 0.02 });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const s of this.sources) {
      try {
        s.stop(0);
      } catch {
        /* not started / already stopped */
      }
      try {
        s.disconnect();
      } catch {
        /* ignore */
      }
    }
    for (const n of this.nodes) {
      try {
        n.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.sources = [];
    this.nodes = [];
    this.chain = null;
    this.listener = null;
  }
}
