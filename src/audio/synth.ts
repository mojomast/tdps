/**
 * GRIPTAPE — procedural synthesis primitives (Web Audio API).
 *
 * Everything here is asset-free: noise buffers, envelopes, filter sweeps,
 * waveshaper curves and small one-shot voices. All functions take explicit
 * absolute AudioContext timestamps (`when`, in seconds) so they can be driven
 * both by one-shot SFX (now + offset) and by the music look-ahead scheduler.
 *
 * Nothing in this module touches `window` or `AudioContext` at import time.
 */

export type NoiseColor = 'white' | 'pink' | 'brown';

export interface NoiseBuffers {
  white: AudioBuffer;
  pink: AudioBuffer;
  brown: AudioBuffer;
}

/** Near-silent level used as the floor/target of exponential ramps (never 0). */
export const SILENCE = 0.0001;

export function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** MIDI note number → frequency in Hz (A4 = 69 = 440 Hz). */
export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** Converts scientific pitch names such as "C4", "F#3" or "Bb2" to MIDI. */
export function noteToMidi(name: string): number {
  const match = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(name.trim());
  if (!match) throw new Error(`Invalid note name: ${name}`);
  const base: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const letter = match[1].toUpperCase();
  const accidental = match[2];
  const octave = Number(match[3]);
  const semitone = base[letter] + (accidental === '#' ? 1 : accidental === 'b' ? -1 : 0);
  return (octave + 1) * 12 + semitone;
}

/** Small deterministic PRNG (mulberry32). Returns floats in [0, 1). */
export function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fill a Float32Array with white, pink (Paul Kellet filter) or brown noise. */
export function fillNoise(data: Float32Array, color: NoiseColor, rng: () => number): void {
  if (color === 'white') {
    for (let i = 0; i < data.length; i++) data[i] = rng() * 2 - 1;
    return;
  }
  if (color === 'pink') {
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < data.length; i++) {
      const w = rng() * 2 - 1;
      b0 = 0.99886 * b0 + w * 0.0555179;
      b1 = 0.99332 * b1 + w * 0.0750759;
      b2 = 0.969 * b2 + w * 0.153852;
      b3 = 0.8665 * b3 + w * 0.3104856;
      b4 = 0.55 * b4 + w * 0.5329522;
      b5 = -0.7616 * b5 - w * 0.016898;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
      b6 = w * 0.115926;
    }
    return;
  }
  // Brown / red noise: leaky integrator of white noise.
  let last = 0;
  for (let i = 0; i < data.length; i++) {
    const w = rng() * 2 - 1;
    last = (last + 0.02 * w) / 1.02;
    data[i] = clamp(last * 3.5, -1, 1);
  }
}

/** Allocates the shared looping noise buffers used by SFX, ambience and music. */
export function createNoiseBuffers(
  ctx: BaseAudioContext,
  rng: () => number = createRng(0x51f15e),
): NoiseBuffers {
  const sr = Math.max(8000, ctx.sampleRate || 44100);
  const make = (color: NoiseColor, seconds: number): AudioBuffer => {
    const length = Math.max(1, Math.floor(sr * seconds));
    const buffer = ctx.createBuffer(1, length, sr);
    const data = buffer.getChannelData(0);
    fillNoise(data, color, rng);
    return buffer;
  };
  return {
    white: make('white', 2),
    pink: make('pink', 2.5),
    brown: make('brown', 3),
  };
}

/**
 * Synthetic stereo impulse response for ConvolverNode: exponentially decaying
 * low-passed noise. Cheap, dark and "roomy" — no external IR asset required.
 */
export function createReverbBuffer(
  ctx: BaseAudioContext,
  seconds = 1.8,
  decay = 2.6,
  rng: () => number = createRng(0x1a2b3c),
): AudioBuffer {
  const sr = Math.max(8000, ctx.sampleRate || 44100);
  const length = Math.max(1, Math.floor(sr * seconds));
  const buffer = ctx.createBuffer(2, length, sr);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const env = Math.pow(1 - t, decay) * Math.min(1, i / (sr * 0.012));
      const w = (rng() * 2 - 1) * env;
      lp += 0.38 * (w - lp);
      data[i] = lp * 0.95;
    }
  }
  return buffer;
}

// ---------------------------------------------------------------------------
// Distortion curves (cached)
// ---------------------------------------------------------------------------

const curveCache = new Map<number, Float32Array<ArrayBuffer>>();

/** Normalised tanh-style soft clipping curve; input range [-1, 1]. */
export function getDistortionCurve(amount = 2, samples = 1024): Float32Array<ArrayBuffer> {
  const k = Math.round(clamp(amount, 0.1, 24) * 100) / 100;
  const key = k * 10000 + samples;
  const cached = curveCache.get(key);
  if (cached) return cached;
  const curve = new Float32Array(samples);
  const norm = Math.tanh(k);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(k * x) / norm;
  }
  curveCache.set(key, curve);
  return curve;
}

// ---------------------------------------------------------------------------
// Envelopes & param helpers
// ---------------------------------------------------------------------------

export interface AmpEnv {
  /** Seconds from note start to peak. */
  attack: number;
  /** Seconds from peak to sustain (or to silence when sustain = 0). */
  decay: number;
  /** Sustain level as a fraction of peak (0 = percussive one-shot). */
  sustain: number;
  /** Seconds from note-off to silence (only used when sustain > 0). */
  release: number;
}

/**
 * Schedules an AD-style envelope on `param`, starting at absolute time `when`.
 * `holdDur` is the active/ring duration (note-on length for sustained sounds,
 * total ring time for percussive sounds). Returns the absolute time at which
 * the envelope has fully faded out.
 */
export function applyAmpEnv(
  param: AudioParam,
  when: number,
  holdDur: number,
  peak: number,
  env: AmpEnv,
): number {
  const attack = clamp(env.attack, 0.001, 2);
  const decay = Math.max(0.001, env.decay);
  const release = Math.max(0.005, env.release);
  const peakLevel = Math.max(0.0003, peak);
  const t0 = Math.max(0, when);
  const attackEnd = t0 + attack;
  const noteOff = Math.max(t0 + Math.max(0, holdDur), attackEnd + 0.001);
  const sustained = env.sustain > 0.0005;
  const sustainLevel = sustained ? Math.max(0.0003, peakLevel * env.sustain) : SILENCE;

  // If the note ends before the decay finishes, shorten the decay so the
  // automation stays strictly chronological.
  let decayEnd = attackEnd + decay;
  if (noteOff < decayEnd) decayEnd = Math.max(attackEnd + 0.002, noteOff);

  param.setValueAtTime(SILENCE, t0);
  param.linearRampToValueAtTime(peakLevel, attackEnd);
  param.exponentialRampToValueAtTime(sustainLevel, decayEnd);

  let releaseEnd = decayEnd;
  if (sustained) {
    const releaseStart = Math.max(noteOff, decayEnd);
    if (releaseStart > decayEnd + 0.001) param.setValueAtTime(sustainLevel, releaseStart);
    releaseEnd = releaseStart + release;
    param.exponentialRampToValueAtTime(SILENCE, releaseEnd);
  }
  return releaseEnd;
}

/** Smoothly approaches `value` (exponential approach, click-free). */
export function smoothParam(param: AudioParam, value: number, now: number, timeConstant = 0.06): void {
  const v = Number.isFinite(value) ? value : 0;
  if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(now);
  param.setTargetAtTime(v, now, Math.max(0.005, timeConstant));
}

/** Holds the current automated value at `now`, then ramps linearly to `value`. */
export function fadeParam(param: AudioParam, value: number, now: number, seconds: number): void {
  const ramp = Math.max(0.01, seconds);
  if (typeof param.cancelAndHoldAtTime === 'function') {
    param.cancelAndHoldAtTime(now);
  } else {
    if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
  }
  param.linearRampToValueAtTime(value, now + ramp);
}

export function safeDisconnect(...nodes: Array<AudioNode | null | undefined>): void {
  for (const node of nodes) {
    if (!node) continue;
    try {
      node.disconnect();
    } catch {
      /* already disconnected */
    }
  }
}

// ---------------------------------------------------------------------------
// Filter / panner plumbing
// ---------------------------------------------------------------------------

export interface FilterSpec {
  type: BiquadFilterType;
  freq: number;
  /** Target frequency for an exponential sweep. */
  freqEnd?: number;
  q?: number;
  qEnd?: number;
  gain?: number;
  /** Sweep length as a fraction of the note duration (default 1). */
  sweep?: number;
}

/** Creates a biquad filter with an optional frequency/Q sweep and returns it. */
export function createFilter(
  ctx: BaseAudioContext,
  spec: FilterSpec,
  when: number,
  duration: number,
): BiquadFilterNode {
  const f = ctx.createBiquadFilter();
  f.type = spec.type;
  const t0 = Math.max(0, when);
  const dur = Math.max(0.01, duration);
  f.frequency.setValueAtTime(clamp(spec.freq, 10, 18000), t0);
  const sweepDur = Math.max(0.01, dur * clamp(spec.sweep ?? 1, 0.02, 4));
  if (spec.freqEnd !== undefined) {
    f.frequency.exponentialRampToValueAtTime(clamp(spec.freqEnd, 10, 18000), t0 + sweepDur);
  }
  f.Q.setValueAtTime(clamp(spec.q ?? 0.7, 0.0001, 30), t0);
  if (spec.qEnd !== undefined) {
    f.Q.linearRampToValueAtTime(Math.max(0.0001, spec.qEnd), t0 + sweepDur);
  }
  if (spec.gain !== undefined) f.gain.setValueAtTime(spec.gain, t0);
  return f;
}

/** Creates a StereoPannerNode when available, with optional pan automation. */
export function createPanner(
  ctx: BaseAudioContext,
  panStart: number,
  panEnd: number | undefined,
  when: number,
  duration: number,
): StereoPannerNode | null {
  if (typeof ctx.createStereoPanner !== 'function') return null;
  const p = ctx.createStereoPanner();
  const t0 = Math.max(0, when);
  p.pan.setValueAtTime(clamp(panStart, -1, 1), t0);
  if (panEnd !== undefined) {
    p.pan.linearRampToValueAtTime(clamp(panEnd, -1, 1), t0 + Math.max(0.01, duration));
  }
  return p;
}

// ---------------------------------------------------------------------------
// One-shot oscillator voice
// ---------------------------------------------------------------------------

export interface ToneSpec {
  /** Absolute AudioContext start time (seconds). */
  when: number;
  /** Note-on length for sustained envelopes, or total ring time for percussive ones. */
  duration: number;
  freq: number;
  /** Optional exponential pitch glide target (Hz). */
  freqEnd?: number;
  /** Glide length in seconds (defaults to `duration`). */
  glide?: number;
  /** Oscillator waveform (default 'sine'). */
  type?: OscillatorType;
  /** Peak envelope gain. */
  gain: number;
  /** Envelope. Omit `sustain` (or set 0) for a percussive exp-decay hit. */
  attack?: number;
  decay?: number;
  sustain?: number;
  release?: number;
  /** Static detune in cents. */
  detune?: number;
  pan?: number;
  panEnd?: number;
  /** Filter placed before the waveshaper. */
  filter?: FilterSpec;
  /** Post-distortion low-pass / shaping filter. */
  postFilter?: FilterSpec;
  /** Soft-clipping amount (tanh waveshaper, 0/undefined = off). */
  drive?: number;
  /** Destination node. */
  dest: AudioNode;
}

/**
 * Plays a single oscillator voice with optional filtering, soft clipping,
 * panning and envelope. Cleans up its node graph in `onended`.
 */
export function playTone(ctx: BaseAudioContext, spec: ToneSpec): OscillatorNode | null {
  const t0 = Math.max(0, spec.when);
  const dur = Math.max(0.01, spec.duration);
  const osc = ctx.createOscillator();
  const nodes: AudioNode[] = [osc];
  try {
    osc.type = spec.type ?? 'sine';
    const f0 = clamp(spec.freq, 15, 16000);
    osc.frequency.setValueAtTime(f0, t0);
    if (spec.freqEnd !== undefined && spec.freqEnd > 0 && spec.freqEnd !== spec.freq) {
      const f1 = clamp(spec.freqEnd, 15, 16000);
      const glide = Math.max(0.005, spec.glide ?? dur);
      osc.frequency.exponentialRampToValueAtTime(f1, t0 + glide);
    }
    if (spec.detune) osc.detune.setValueAtTime(clamp(spec.detune, -4800, 4800), t0);

    let node: AudioNode = osc;
    if (spec.filter) {
      const f = createFilter(ctx, spec.filter, t0, dur);
      node.connect(f);
      node = f;
      nodes.push(f);
    }
    if (spec.drive && spec.drive > 0) {
      const shaper = ctx.createWaveShaper();
      shaper.curve = getDistortionCurve(spec.drive);
      shaper.oversample = '2x';
      node.connect(shaper);
      node = shaper;
      nodes.push(shaper);
    }
    if (spec.postFilter) {
      const pf = createFilter(ctx, spec.postFilter, t0, dur);
      node.connect(pf);
      node = pf;
      nodes.push(pf);
    }

    const gain = ctx.createGain();
    const percussive = spec.sustain === undefined || spec.sustain <= 0.0005;
    const env: AmpEnv = percussive
      ? {
          attack: spec.attack ?? 0.003,
          decay: spec.decay ?? dur,
          sustain: 0,
          release: 0,
        }
      : {
          attack: spec.attack ?? 0.006,
          decay: spec.decay ?? Math.min(0.12, dur * 0.5),
          sustain: spec.sustain ?? 0,
          release: spec.release ?? 0.05,
        };
    const end = applyAmpEnv(gain.gain, t0, dur, Math.max(0.0004, spec.gain), env);
    node.connect(gain);
    nodes.push(gain);

    let tail: AudioNode = gain;
    if (spec.pan !== undefined || spec.panEnd !== undefined) {
      const panner = createPanner(ctx, spec.pan ?? 0, spec.panEnd, t0, dur);
      if (panner) {
        gain.connect(panner);
        tail = panner;
        nodes.push(panner);
      }
    }
    tail.connect(spec.dest);

    osc.start(t0);
    osc.stop(end + 0.04);
    osc.onended = () => safeDisconnect(...nodes);
    return osc;
  } catch {
    safeDisconnect(...nodes);
    return null;
  }
}

// ---------------------------------------------------------------------------
// One-shot noise voice
// ---------------------------------------------------------------------------

export interface NoiseBurstSpec {
  when: number;
  /** Total burst length in seconds. */
  duration: number;
  gain: number;
  color?: NoiseColor;
  attack?: number;
  /** Optional peak hold before the exponential decay begins. */
  hold?: number;
  rate?: number;
  rateEnd?: number;
  offset?: number;
  pan?: number;
  panEnd?: number;
  filters?: FilterSpec[];
  /** RNG used to choose a random buffer offset when `offset` is omitted. */
  rng?: () => number;
  dest: AudioNode;
}

/**
 * Plays a filtered noise burst from the shared looping noise buffers.
 * Cleans up its node graph when the source stops.
 */
export function playNoiseBurst(
  ctx: BaseAudioContext,
  buffers: NoiseBuffers,
  spec: NoiseBurstSpec,
): AudioBufferSourceNode | null {
  const t0 = Math.max(0, spec.when);
  const dur = Math.max(0.01, spec.duration);
  const src = ctx.createBufferSource();
  const nodes: AudioNode[] = [src];
  try {
    const buffer = buffers[spec.color ?? 'white'];
    src.buffer = buffer;
    src.loop = true;
    const rate = clamp(spec.rate ?? 1, 0.05, 8);
    src.playbackRate.setValueAtTime(rate, t0);
    if (spec.rateEnd !== undefined) {
      src.playbackRate.exponentialRampToValueAtTime(clamp(spec.rateEnd, 0.05, 8), t0 + dur);
    }

    let node: AudioNode = src;
    if (spec.filters) {
      for (const fspec of spec.filters) {
        const f = createFilter(ctx, fspec, t0, dur);
        node.connect(f);
        node = f;
        nodes.push(f);
      }
    }

    const g = ctx.createGain();
    const attack = clamp(spec.attack ?? 0.002, 0.0005, dur * 0.9);
    const peak = Math.max(0.0003, spec.gain);
    g.gain.setValueAtTime(SILENCE, t0);
    g.gain.linearRampToValueAtTime(peak, t0 + attack);
    const hold = spec.hold ?? 0;
    const holdEnd = Math.min(t0 + dur - 0.006, Math.max(t0 + attack, t0 + hold));
    if (holdEnd > t0 + attack + 0.001) g.gain.setValueAtTime(peak, holdEnd);
    g.gain.exponentialRampToValueAtTime(SILENCE, t0 + dur);
    node.connect(g);
    nodes.push(g);

    let tail: AudioNode = g;
    if (spec.pan !== undefined || spec.panEnd !== undefined) {
      const panner = createPanner(ctx, spec.pan ?? 0, spec.panEnd, t0, dur);
      if (panner) {
        g.connect(panner);
        tail = panner;
        nodes.push(panner);
      }
    }
    tail.connect(spec.dest);

    const bufferDur = buffer.duration || 1;
    const offset =
      spec.offset !== undefined
        ? clamp(spec.offset, 0, Math.max(0, bufferDur - 0.02))
        : spec.rng
          ? spec.rng() * Math.max(0, bufferDur - 0.25)
          : 0;
    src.start(t0, offset);
    src.stop(t0 + dur + 0.04);
    src.onended = () => safeDisconnect(...nodes);
    return src;
  } catch {
    safeDisconnect(...nodes);
    return null;
  }
}
