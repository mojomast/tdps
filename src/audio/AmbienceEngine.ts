/**
 * GRIPTAPE — district ambience engine.
 *
 * Persistent procedural beds per district, crossfaded over ~1.5 s when the
 * listener enters a new district:
 *   plaza      — traffic, light crowd, breeze, faint plaza PA hum + horns/gulls
 *   park       — sea breeze, distant surf, light gulls, occasional far whoop
 *   industrial — machinery hum, low rumble + metallic clanks, horns, gulls
 *   downtown   — heavy traffic, crowd/shop murmur, horns, distant clanks
 *   waterfront — waves swell, breeze, gulls, horns, far whoops
 *
 * Sparse one-shot events are scheduled by an internal timer advanced only by
 * `update(dt)` while NOT paused (timers never accumulate during pause).
 */
import type { DistrictId } from '../contracts';
import {
  applyAmpEnv,
  clamp,
  createPanner,
  playNoiseBurst,
  playTone,
  safeDisconnect,
  smoothParam,
  type NoiseBuffers,
  type NoiseColor,
} from './synth';

export type AmbienceLayer = 'traffic' | 'waves' | 'wind' | 'industrial' | 'crowd' | 'radio';

export const AMBIENCE_LAYERS: readonly AmbienceLayer[] = [
  'traffic', 'waves', 'wind', 'industrial', 'crowd', 'radio',
];

/** Mix weights (0..1) for every persistent bed in each district. */
export const DISTRICT_AMBIENCE_MIX: Record<DistrictId, Record<AmbienceLayer, number>> = {
  plaza: { traffic: 0.55, waves: 0.1, wind: 0.25, industrial: 0, crowd: 0.3, radio: 1.0 },
  park: { traffic: 0.1, waves: 0.45, wind: 1.0, industrial: 0, crowd: 0.18, radio: 0.3 },
  industrial: { traffic: 0.25, waves: 0.14, wind: 0.45, industrial: 1.0, crowd: 0, radio: 0 },
  downtown: { traffic: 0.8, waves: 0, wind: 0.12, industrial: 0.12, crowd: 0.85, radio: 0.18 },
  waterfront: { traffic: 0.1, waves: 1.0, wind: 0.75, industrial: 0, crowd: 0.2, radio: 0 },
};

export type AmbienceOneShotKind = 'horn' | 'gulls' | 'clank' | 'whoop';

export interface AmbienceOneShotRule {
  kind: AmbienceOneShotKind;
  /** Minimum seconds until this event can fire again. */
  min: number;
  /** Maximum seconds until this event can fire again. */
  max: number;
}

/** Candidate one-shot events per district (one is chosen at random each tick). */
export const DISTRICT_ONE_SHOT_RULES: Record<DistrictId, readonly AmbienceOneShotRule[]> = {
  plaza: [
    { kind: 'horn', min: 13, max: 26 },
    { kind: 'gulls', min: 8, max: 17 },
  ],
  park: [
    { kind: 'gulls', min: 8, max: 16 },
    { kind: 'whoop', min: 18, max: 34 },
  ],
  industrial: [
    { kind: 'clank', min: 5, max: 12 },
    { kind: 'horn', min: 16, max: 30 },
    { kind: 'gulls', min: 20, max: 40 },
  ],
  downtown: [
    { kind: 'horn', min: 7, max: 15 },
    { kind: 'clank', min: 16, max: 30 },
  ],
  waterfront: [
    { kind: 'gulls', min: 4, max: 10 },
    { kind: 'horn', min: 18, max: 34 },
    { kind: 'whoop', min: 14, max: 28 },
  ],
};

export class AmbienceEngine {
  private readonly ctx: BaseAudioContext;
  private readonly dest: AudioNode;
  private readonly buffers: NoiseBuffers;
  private readonly rng: () => number;

  private readonly mixes: Record<AmbienceLayer, GainNode>;
  private readonly sources: AudioScheduledSourceNode[] = [];
  private readonly nodes: AudioNode[] = [];

  private current: DistrictId | null = null;
  private hasDistrict = false;
  private timer = 0;
  private disposed = false;

  constructor(ctx: BaseAudioContext, dest: AudioNode, buffers: NoiseBuffers, rng: () => number) {
    this.ctx = ctx;
    this.dest = dest;
    this.buffers = buffers;
    this.rng = rng;

    const mkMix = (): GainNode => {
      const g = ctx.createGain();
      g.gain.value = 0;
      g.connect(dest);
      this.nodes.push(g);
      return g;
    };
    const mkFilter = (type: BiquadFilterType, freq: number, q = 0.7): BiquadFilterNode => {
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = freq;
      f.Q.value = q;
      this.nodes.push(f);
      return f;
    };
    const mkGain = (value: number): GainNode => {
      const g = ctx.createGain();
      g.gain.value = value;
      this.nodes.push(g);
      return g;
    };
    const mkNoise = (color: NoiseColor): AudioBufferSourceNode => {
      const src = ctx.createBufferSource();
      src.buffer = buffers[color];
      src.loop = true;
      src.start(0);
      this.sources.push(src);
      this.nodes.push(src);
      return src;
    };
    const mkOsc = (type: OscillatorType, freq: number): OscillatorNode => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      o.start(0);
      this.sources.push(o);
      this.nodes.push(o);
      return o;
    };

    this.mixes = {
      traffic: mkMix(),
      waves: mkMix(),
      wind: mkMix(),
      industrial: mkMix(),
      crowd: mkMix(),
      radio: mkMix(),
    };

    // ---- traffic: low brown-noise rumble with slow filter + gain drift ----
    {
      const src = mkNoise('brown');
      const lp = mkFilter('lowpass', 250, 0.7);
      const body = mkGain(0.24);
      src.connect(lp);
      lp.connect(body);
      body.connect(this.mixes.traffic);
      this.lfo(0.06, 0.055, body.gain);
      this.lfo(0.045, 65, lp.frequency);
    }

    // ---- waves: pink noise swell (amplitude + filter modulated together) ----
    {
      const src = mkNoise('pink');
      const hp = mkFilter('highpass', 110, 0.7);
      const lp = mkFilter('lowpass', 660, 0.45);
      const body = mkGain(0.15);
      src.connect(hp);
      hp.connect(lp);
      lp.connect(body);
      body.connect(this.mixes.waves);
      this.lfo(0.105, 0.075, body.gain);
      this.lfo(0.21, 0.015, body.gain);
      this.lfo(0.105, 280, lp.frequency);
    }

    // ---- wind: airy band-passed noise with gentle wandering filter ----
    {
      const src = mkNoise('white');
      const bp = mkFilter('bandpass', 480, 0.8);
      const lp = mkFilter('lowpass', 1600, 0.6);
      const body = mkGain(0.085);
      src.connect(bp);
      bp.connect(lp);
      lp.connect(body);
      body.connect(this.mixes.wind);
      this.lfo(0.07, 0.03, body.gain);
      this.lfo(0.11, 130, bp.frequency);
    }

    // ---- industrial: 55 Hz machinery hum with beating + low chugging noise ----
    {
      const saw = mkOsc('sawtooth', 55);
      const lp = mkFilter('lowpass', 210, 1.6);
      const hum = mkGain(0.045);
      saw.connect(lp);
      lp.connect(hum);
      hum.connect(this.mixes.industrial);

      const sine = mkOsc('sine', 110.6);
      const hum2 = mkGain(0.024);
      sine.connect(hum2);
      hum2.connect(this.mixes.industrial);

      const src = mkNoise('brown');
      const bp = mkFilter('bandpass', 170, 2.2);
      const mach = mkGain(0.075);
      src.connect(bp);
      bp.connect(mach);
      mach.connect(this.mixes.industrial);
      this.lfo(0.27, 0.018, mach.gain);
      this.lfo(0.31, 0.008, hum.gain);
    }

    // ---- crowd: mid-band murmur + light chattering upper band ----
    {
      const src = mkNoise('pink');
      const bp = mkFilter('bandpass', 520, 0.65);
      const crowd = mkGain(0.085);
      src.connect(bp);
      bp.connect(crowd);
      crowd.connect(this.mixes.crowd);
      this.lfo(0.17, 0.02, crowd.gain);
      this.lfo(0.09, 60, bp.frequency);

      const hi = mkNoise('white');
      const hiBp = mkFilter('bandpass', 980, 1.2);
      const chatter = mkGain(0.022);
      hi.connect(hiBp);
      hiBp.connect(chatter);
      chatter.connect(this.mixes.crowd);
      this.lfo(0.53, 0.009, chatter.gain);
    }

    // ---- radio: very quiet far-off PA/busker open-fifth hum (plaza flavour) ----
    {
      const lp = mkFilter('lowpass', 780, 0.6);
      const body = mkGain(0.011);
      const oscA = mkOsc('triangle', 220);
      const oscB = mkOsc('triangle', 330.4);
      oscA.connect(lp);
      oscB.connect(lp);
      lp.connect(body);
      body.connect(this.mixes.radio);
      this.lfo(0.63, 0.0055, body.gain);
    }
  }

  private lfo(freq: number, depth: number, param: AudioParam): void {
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq;
    const g = this.ctx.createGain();
    g.gain.value = depth;
    osc.connect(g);
    g.connect(param);
    osc.start(0);
    this.sources.push(osc);
    this.nodes.push(osc, g);
  }

  /** Crossfades the district beds (~1.5 s to settle) and resets the one-shot timer. */
  setDistrict(district: DistrictId | null): void {
    if (this.disposed) return;
    if (district === this.current) return;
    this.current = district;
    const now = this.ctx.currentTime;
    const mix = district ? DISTRICT_AMBIENCE_MIX[district] : null;
    // ~0.5 s time constant => 3 tc ≈ 1.5 s crossfade. Slightly faster first fade-in.
    const tc = this.hasDistrict ? 0.5 : 0.3;
    for (const layer of AMBIENCE_LAYERS) {
      smoothParam(this.mixes[layer].gain, mix ? mix[layer] : 0, now, tc);
    }
    if (district) {
      this.hasDistrict = true;
      this.timer = 1.8 + this.rng() * 2.5;
    } else {
      this.timer = 0;
    }
  }

  getDistrict(): DistrictId | null {
    return this.current;
  }

  /** Current target mix for a bed (0..1). */
  getLayerMix(layer: AmbienceLayer): number {
    return this.mixes[layer].gain.value;
  }

  /**
   * Advances the one-shot timer. When `paused` is true the timer does not
   * advance (no accumulation while paused / hidden).
   */
  update(dt: number, paused: boolean): void {
    if (this.disposed || paused || !this.current) return;
    const step = clamp(dt, 0, 0.25);
    if (step <= 0) return;
    this.timer -= step;
    let guard = 0;
    while (this.timer <= 0 && guard < 2) {
      guard++;
      const rules = DISTRICT_ONE_SHOT_RULES[this.current];
      if (!rules || rules.length === 0) {
        this.timer = 60;
        break;
      }
      const rule = rules[Math.min(rules.length - 1, Math.floor(this.rng() * rules.length))];
      this.playOneShot(rule.kind);
      this.timer += rule.min + this.rng() * (rule.max - rule.min);
    }
    if (this.timer <= 0) this.timer = 0.5;
  }

  private playOneShot(kind: AmbienceOneShotKind): void {
    const at = this.ctx.currentTime + 0.02;
    try {
      switch (kind) {
        case 'horn':
          this.playHorn(at);
          break;
        case 'gulls':
          this.playGulls(at);
          break;
        case 'clank':
          this.playClank(at);
          break;
        case 'whoop':
          this.playWhoop(at);
          break;
        default:
          break;
      }
    } catch {
      // Never let an occasional ambience voice interrupt the game loop.
    }
  }

  // -------------------------------------------------------------------------
  // One-shot voices
  // -------------------------------------------------------------------------

  /** Distant two-tone car horn, sometimes a double honk. */
  private playHorn(at: number): void {
    const rng = this.rng;
    const pairs: ReadonlyArray<readonly [number, number]> = [
      [392, 494], [330, 415], [440, 554], [262, 330],
    ];
    const pair = pairs[Math.min(pairs.length - 1, Math.floor(rng() * pairs.length))];
    const pan = -0.55 + rng() * 1.1;
    const honks = rng() < 0.4 ? 2 : 1;
    for (let h = 0; h < honks; h++) {
      const start = at + h * (0.28 + rng() * 0.08);
      const dur = h === 0 ? 0.22 + rng() * 0.26 : 0.14 + rng() * 0.12;
      const gain = h === 0 ? 0.03 : 0.025;
      for (const f of pair) {
        playTone(this.ctx, {
          dest: this.dest,
          type: 'square',
          freq: f * (1 + (rng() - 0.5) * 0.008),
          when: start,
          duration: dur,
          gain,
          attack: 0.022,
          decay: 0.05,
          sustain: 0.82,
          release: 0.12,
          filter: { type: 'lowpass', freq: 1250, q: 0.8 },
          pan,
        });
      }
    }
  }

  /** A small flock of 2-4 synthesized gull calls. */
  private playGulls(at: number): void {
    const rng = this.rng;
    const calls = 2 + Math.floor(rng() * 3);
    let offset = 0;
    for (let i = 0; i < calls; i++) {
      this.gullCall(at + offset, rng);
      offset += 0.2 + rng() * 0.17;
    }
  }

  private gullCall(when: number, rng: () => number): void {
    const ctx = this.ctx;
    const dur = 0.22 + rng() * 0.16;
    const f0 = 1300 + rng() * 380;
    const fPeak = 2150 + rng() * 550;
    const fEnd = 1120 + rng() * 280;
    const pan = -0.65 + rng() * 1.3;
    const peak = 0.024 + rng() * 0.014;

    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(f0, when);
    osc.frequency.exponentialRampToValueAtTime(fPeak, when + dur * 0.32);
    osc.frequency.exponentialRampToValueAtTime(fEnd, when + dur);

    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(24 + rng() * 10, when);
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 55;
    lfo.connect(lfoGain);
    lfoGain.connect(osc.frequency);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1950, when);
    bp.Q.setValueAtTime(1.3, when);

    const g = ctx.createGain();
    const end = applyAmpEnv(g.gain, when, dur, peak, { attack: 0.028, decay: dur, sustain: 0, release: 0 });

    const panner = createPanner(ctx, pan, pan + (rng() - 0.5) * 0.15, when, dur);
    osc.connect(bp);
    bp.connect(g);
    let tail: AudioNode = g;
    if (panner) {
      g.connect(panner);
      tail = panner;
    }
    tail.connect(this.dest);

    const stopAt = Math.max(end, when + dur) + 0.04;
    lfo.start(when);
    osc.start(when);
    lfo.stop(stopAt);
    osc.stop(stopAt);
    osc.onended = () => safeDisconnect(osc, lfo, lfoGain, bp, g, panner);
  }

  /** Inharmonic metallic clank (pipes, containers, machinery settling). */
  private playClank(at: number): void {
    const rng = this.rng;
    const base = 170 + rng() * 230;
    const pan = -0.6 + rng() * 1.2;
    const ratios = [1, 2.32, 3.9, 5.7, 7.1];
    const gains = [0.055, 0.034, 0.022, 0.014, 0.008];
    const decays = [0.5, 0.36, 0.28, 0.2, 0.15];
    const scale = 0.8 + rng() * 0.4;
    for (let i = 0; i < ratios.length; i++) {
      const freq = base * ratios[i];
      const dur = decays[i] * (0.75 + rng() * 0.5);
      playTone(this.ctx, {
        dest: this.dest,
        type: i % 2 === 0 ? 'sine' : 'triangle',
        freq,
        when: at,
        duration: dur,
        gain: gains[i] * scale,
        attack: 0.0015,
        decay: dur,
        pan,
      });
    }
    playNoiseBurst(this.ctx, this.buffers, {
      dest: this.dest,
      color: 'white',
      when: at,
      duration: 0.035,
      gain: 0.035 * scale,
      attack: 0.001,
      filters: [{ type: 'bandpass', freq: 2200, q: 2.0 }],
      pan,
      rng,
    });
    playTone(this.ctx, {
      dest: this.dest,
      type: 'sine',
      freq: 76,
      freqEnd: 48,
      glide: 0.08,
      when: at,
      duration: 0.13,
      gain: 0.06 * scale,
      attack: 0.002,
      decay: 0.13,
      pan,
    });
  }

  /** Far-away skatepark "woo!" — two rising formant-filtered syllables. */
  private playWhoop(at: number): void {
    const rng = this.rng;
    const f0 = 290 + rng() * 70;
    const pan = -0.3 + rng() * 0.6;
    for (let i = 0; i < 2; i++) {
      const when = at + i * (0.26 + rng() * 0.05);
      const dur = 0.2 + rng() * 0.05;
      playTone(this.ctx, {
        dest: this.dest,
        type: 'triangle',
        freq: f0 * (i === 1 ? 1.12 : 1),
        freqEnd: f0 * (i === 1 ? 1.85 : 1.6),
        glide: dur * 0.55,
        when,
        duration: dur,
        gain: 0.028,
        attack: 0.032,
        decay: dur,
        filter: { type: 'bandpass', freq: 700, freqEnd: 1080, q: 3.2, sweep: 0.7 },
        pan,
      });
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const s of this.sources) {
      try {
        s.stop(0);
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
    this.sources.length = 0;
    this.nodes.length = 0;
  }
}
