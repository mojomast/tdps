/**
 * GRIPTAPE — procedural music engine.
 *
 * A look-ahead step sequencer (16th-note resolution) that synthesizes every
 * drum, bass, chord and lead voice live with Web Audio nodes. Four original
 * multi-bar loops live in `tracks.ts`; each playing track gets its own "deck"
 * (instrument buses + convolution reverb send + tempo-synced feedback delay +
 * optional vinyl texture) so track switches can crossfade cleanly.
 *
 * Scheduling is driven by BOTH a 45 ms `setInterval` and explicit `update(dt)`
 * calls; `scheduleAhead()` only ever queues notes inside a short look-ahead
 * window relative to `ctx.currentTime`, and skips missed steps if a background
 * tab throttles timers (no bursts, no runaway timers after `dispose`).
 */
import type { AudioTrackInfo } from '../contracts';
import {
  clamp,
  createRng,
  fadeParam,
  midiToFreq,
  playNoiseBurst,
  playTone,
  safeDisconnect,
  type FilterSpec,
  type NoiseBuffers,
} from './synth';
import {
  TRACKS,
  buildStepIndex,
  getTrackIndexById,
  nextLoopStep,
  stepDuration,
  swingOffset,
  type BassEvent,
  type ChordEvent,
  type DrumEvent,
  type DrumKitStyle,
  type LeadEvent,
  type MusicTrackDefinition,
  type StepIndex,
} from './tracks';

const LOOKAHEAD = 0.24;
const TIMER_MS = 45;
const DECK_LEVEL = 0.92;
const CROSSFADE_IN = 0.4;
const CROSSFADE_OUT = 0.7;
const PAUSE_FADE = 0.08;

// ---------------------------------------------------------------------------
// Drum kit voicings
// ---------------------------------------------------------------------------

interface KickCfg {
  f0: number;
  f1: number;
  glide: number;
  decay: number;
  gain: number;
  lp?: number;
}

interface SnareCfg {
  hp: number;
  bp: number;
  q: number;
  noiseDecay: number;
  noiseGain: number;
  lp?: number;
  bodyF0: number;
  bodyF1: number;
  bodyDecay: number;
  bodyGain: number;
  tail?: number;
  tailDur?: number;
}

interface HatCfg {
  hp: number;
  closedDecay: number;
  closedGain: number;
  openDecay: number;
  openGain: number;
  lp?: number;
}

interface KitCfg {
  kick: KickCfg;
  snare: SnareCfg;
  hat: HatCfg;
  crashGain: number;
  crashDecay: number;
  crashHp: number;
}

const KITS: Record<DrumKitStyle, KitCfg> = {
  punk: {
    kick: { f0: 168, f1: 52, glide: 0.07, decay: 0.2, gain: 0.82 },
    snare: { hp: 900, bp: 2000, q: 0.6, noiseDecay: 0.17, noiseGain: 0.46, lp: 7000, bodyF0: 205, bodyF1: 175, bodyDecay: 0.09, bodyGain: 0.28 },
    hat: { hp: 7600, closedDecay: 0.045, closedGain: 0.19, openDecay: 0.22, openGain: 0.16 },
    crashGain: 0.19, crashDecay: 1.15, crashHp: 5000,
  },
  break: {
    kick: { f0: 195, f1: 47, glide: 0.055, decay: 0.26, gain: 0.86 },
    snare: { hp: 1100, bp: 2100, q: 0.8, noiseDecay: 0.16, noiseGain: 0.42, lp: 8000, bodyF0: 190, bodyF1: 160, bodyDecay: 0.075, bodyGain: 0.26 },
    hat: { hp: 8000, closedDecay: 0.035, closedGain: 0.16, openDecay: 0.2, openGain: 0.145 },
    crashGain: 0.18, crashDecay: 1.2, crashHp: 5200,
  },
  lofi: {
    kick: { f0: 118, f1: 46, glide: 0.09, decay: 0.36, gain: 0.82, lp: 620 },
    snare: { hp: 550, bp: 1500, q: 0.7, noiseDecay: 0.2, noiseGain: 0.34, lp: 3800, bodyF0: 176, bodyF1: 150, bodyDecay: 0.09, bodyGain: 0.28 },
    hat: { hp: 5800, closedDecay: 0.032, closedGain: 0.11, openDecay: 0.17, openGain: 0.095, lp: 8000 },
    crashGain: 0.11, crashDecay: 0.7, crashHp: 4200,
  },
  synth: {
    kick: { f0: 155, f1: 50, glide: 0.075, decay: 0.28, gain: 0.84 },
    snare: { hp: 800, bp: 1900, q: 0.6, noiseDecay: 0.34, noiseGain: 0.38, lp: 6800, bodyF0: 196, bodyF1: 164, bodyDecay: 0.11, bodyGain: 0.32, tail: 0.14, tailDur: 0.55 },
    hat: { hp: 7400, closedDecay: 0.042, closedGain: 0.15, openDecay: 0.25, openGain: 0.14 },
    crashGain: 0.18, crashDecay: 1.25, crashHp: 5000,
  },
};

// ---------------------------------------------------------------------------
// Deck: one playing instance of a track
// ---------------------------------------------------------------------------

class MusicDeck {
  readonly track: MusicTrackDefinition;
  readonly stepIndex: StepIndex;
  readonly gain: GainNode;
  readonly drums: GainNode;
  readonly bass: GainNode;
  readonly chords: GainNode;
  readonly lead: GainNode;

  private readonly nodes: AudioNode[] = [];
  private readonly persistentSources: AudioScheduledSourceNode[] = [];
  private disposed = false;

  constructor(
    ctx: BaseAudioContext,
    dest: AudioNode,
    track: MusicTrackDefinition,
    stepIndex: StepIndex,
    buffers: NoiseBuffers,
    reverbBuffer: AudioBuffer | null,
  ) {
    this.track = track;
    this.stepIndex = stepIndex;

    this.gain = ctx.createGain();
    this.gain.gain.value = 0;
    this.gain.connect(dest);

    const mkBus = (level: number): GainNode => {
      const g = ctx.createGain();
      g.gain.value = level;
      g.connect(this.gain);
      return g;
    };
    this.drums = mkBus(track.mix.drums);
    this.bass = mkBus(track.mix.bass);
    this.chords = mkBus(track.mix.chords);
    this.lead = mkBus(track.mix.lead);
    this.nodes.push(this.gain, this.drums, this.bass, this.chords, this.lead);

    // --- Convolution reverb send (shared synthetic IR, per-deck convolver) ---
    if (reverbBuffer && track.mix.reverb > 0 && typeof ctx.createConvolver === 'function') {
      const conv = ctx.createConvolver();
      conv.buffer = reverbBuffer;
      const wet = ctx.createGain();
      wet.gain.value = track.mix.reverb;
      conv.connect(wet);
      wet.connect(this.gain);
      this.nodes.push(conv, wet);
      const send = (from: AudioNode, amount: number): void => {
        if (amount <= 0) return;
        const g = ctx.createGain();
        g.gain.value = amount;
        from.connect(g);
        g.connect(conv);
        this.nodes.push(g);
      };
      send(this.drums, 0.12);
      send(this.chords, 0.38);
      send(this.lead, 0.34);
    }

    // --- Tempo-synced feedback delay for lead (dub / synth / bell tails) ---
    if (track.mix.delay > 0 && typeof ctx.createDelay === 'function') {
      const sd = stepDuration(track);
      const delay = ctx.createDelay(1.6);
      delay.delayTime.value = clamp(sd * track.delaySteps, 0.05, 1.5);
      const send = ctx.createGain();
      send.gain.value = track.mix.delay;
      const fb = ctx.createGain();
      fb.gain.value = clamp(track.delayFeedback, 0, 0.72);
      const damp = ctx.createBiquadFilter();
      damp.type = 'lowpass';
      damp.frequency.value = 2600;
      damp.Q.value = 0.6;
      const wet = ctx.createGain();
      wet.gain.value = 0.9;
      this.lead.connect(send);
      send.connect(delay);
      delay.connect(wet);
      wet.connect(this.gain);
      delay.connect(damp);
      damp.connect(fb);
      fb.connect(delay);
      this.nodes.push(delay, send, fb, damp, wet);
    }

    // --- Lo-fi vinyl crackle texture ---
    if (track.texture === 'vinyl' && buffers.white) {
      const src = ctx.createBufferSource();
      src.buffer = buffers.white;
      src.loop = true;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 3000;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 6800;
      lp.Q.value = 0.6;
      const g = ctx.createGain();
      g.gain.value = 0.022;
      src.connect(hp);
      hp.connect(lp);
      lp.connect(g);
      g.connect(this.gain);
      try {
        src.start(0, (track.info.bpm % 1) * 0.9);
      } catch {
        src.start(0);
      }
      this.persistentSources.push(src);
      this.nodes.push(src, hp, lp, g);
    }
  }

  fadeIn(now: number, seconds: number): void {
    fadeParam(this.gain.gain, DECK_LEVEL, now, seconds);
  }

  fadeOut(now: number, seconds: number): void {
    fadeParam(this.gain.gain, 0, now, seconds);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const s of this.persistentSources) {
      try {
        s.stop(0);
      } catch {
        /* ignore */
      }
    }
    safeDisconnect(...this.nodes);
    this.persistentSources.length = 0;
    this.nodes.length = 0;
  }
}

// ---------------------------------------------------------------------------
// MusicEngine
// ---------------------------------------------------------------------------

export interface MusicEngineOptions {
  /** Override the initial track id (defaults to the first track). */
  initialTrackId?: string;
}

export class MusicEngine {
  private readonly ctx: BaseAudioContext;
  private readonly dest: AudioNode;
  private readonly buffers: NoiseBuffers;
  private readonly reverbBuffer: AudioBuffer | null;
  private readonly stepIndexCache = new Map<string, StepIndex>();
  private readonly rng: () => number;

  private deck: MusicDeck | null = null;
  private retiring: Array<{ deck: MusicDeck; at: number; wallDue: number }> = [];
  private timer: ReturnType<typeof setInterval> | null = null;
  private cleanupTimer: ReturnType<typeof setTimeout> | null = null;

  private currentIndex = 0;
  private playing = false;
  private nextStep = 0;
  private nextStepTime = 0;
  private disposed = false;

  constructor(
    ctx: BaseAudioContext,
    dest: AudioNode,
    buffers: NoiseBuffers,
    reverbBuffer: AudioBuffer | null = null,
    options: MusicEngineOptions = {},
  ) {
    this.ctx = ctx;
    this.dest = dest;
    this.buffers = buffers;
    this.reverbBuffer = reverbBuffer;
    this.rng = createRng(0x4d555349);
    if (options.initialTrackId) {
      const idx = getTrackIndexById(options.initialTrackId);
      if (idx >= 0) this.currentIndex = idx;
    }
  }

  // -------------------------------------------------------------------------
  // Public transport API
  // -------------------------------------------------------------------------

  getTracks(): AudioTrackInfo[] {
    return TRACKS.map((t) => ({ ...t.info }));
  }

  getCurrentTrack(): AudioTrackInfo {
    return { ...TRACKS[this.currentIndex].info };
  }

  getCurrentTrackId(): string {
    return TRACKS[this.currentIndex].info.id;
  }

  getCurrentIndex(): number {
    return this.currentIndex;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  /** Starts (or resumes) playback of the selected track after unlock. */
  play(): void {
    if (this.disposed || this.playing) return;
    const track = TRACKS[this.currentIndex];
    this.playing = true;
    this.startDeck(this.currentIndex, this.nextStep % track.totalSteps, 0.12, 0);
    this.ensureTimer();
  }

  /** Fades the deck out quickly, stops the scheduler and remembers the loop position. */
  pause(): void {
    if (this.disposed || !this.playing) return;
    this.playing = false;
    this.stopTimer();
    if (this.deck) {
      const now = this.ctx.currentTime;
      const old = this.deck;
      this.deck = null;
      old.fadeOut(now, PAUSE_FADE);
      this.retireDeck(old, PAUSE_FADE);
    }
    this.flushRetiring();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  /** Selects a track by id. Invalid ids are ignored. Switches with crossfade while playing. */
  select(id: string): void {
    if (this.disposed) return;
    const idx = getTrackIndexById(id);
    if (idx < 0) return;
    if (idx === this.currentIndex) {
      if (!this.playing) this.nextStep = 0;
      return;
    }
    this.currentIndex = idx;
    this.nextStep = 0;
    if (this.playing) {
      this.startDeck(idx, 0, CROSSFADE_IN, CROSSFADE_OUT);
    }
  }

  next(): void {
    if (this.disposed) return;
    const idx = (this.currentIndex + 1) % TRACKS.length;
    this.select(TRACKS[idx].info.id);
  }

  previous(): void {
    if (this.disposed) return;
    const idx = (this.currentIndex - 1 + TRACKS.length) % TRACKS.length;
    this.select(TRACKS[idx].info.id);
  }

  /** Called every render frame. Also flushes retired decks and tops up the look-ahead. */
  update(_dt: number): void {
    if (this.disposed) return;
    this.flushRetiring();
    if (this.playing) this.scheduleAhead();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.playing = false;
    this.stopTimer();
    if (this.cleanupTimer !== null) {
      clearTimeout(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    if (this.deck) {
      this.deck.dispose();
      this.deck = null;
    }
    for (const r of this.retiring) r.deck.dispose();
    this.retiring = [];
    this.stepIndexCache.clear();
  }

  // -------------------------------------------------------------------------
  // Transport internals
  // -------------------------------------------------------------------------

  private getStepIndex(track: MusicTrackDefinition): StepIndex {
    let idx = this.stepIndexCache.get(track.info.id);
    if (!idx) {
      idx = buildStepIndex(track);
      this.stepIndexCache.set(track.info.id, idx);
    }
    return idx;
  }

  private ensureTimer(): void {
    if (this.timer !== null || this.disposed) return;
    this.timer = setInterval(() => {
      if (this.disposed) return;
      try {
        this.scheduleAhead();
        this.flushRetiring();
      } catch {
        // e.g. the AudioContext was closed externally — stay silent, never spam errors.
        this.stopTimer();
      }
    }, TIMER_MS);
  }

  private stopTimer(): void {
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private startDeck(trackIndex: number, startStep: number, fadeIn: number, fadeOutOld: number): void {
    const now = this.ctx.currentTime;
    const old = this.deck;
    this.deck = null;
    if (old) {
      if (fadeOutOld > 0) {
        old.fadeOut(now, fadeOutOld);
        this.retireDeck(old, fadeOutOld);
      } else {
        old.dispose();
      }
    }
    const track = TRACKS[trackIndex];
    const deck = new MusicDeck(
      this.ctx,
      this.dest,
      track,
      this.getStepIndex(track),
      this.buffers,
      this.reverbBuffer,
    );
    deck.fadeIn(now, Math.max(0.05, fadeIn));
    this.deck = deck;
    this.nextStep = ((startStep % track.totalSteps) + track.totalSteps) % track.totalSteps;
    this.nextStepTime = now + 0.06;
    if (this.playing) this.scheduleAhead();
  }

  private retireDeck(deck: MusicDeck, fadeSeconds: number): void {
    const now = this.ctx.currentTime;
    const fade = Math.max(0.02, fadeSeconds);
    // `at` is authoritative in AudioContext time; `wallDue` is a safety net so a
    // deck is still released if the context is suspended while fading.
    this.retiring.push({
      deck,
      at: now + fade + 0.1,
      wallDue: Date.now() + (fade + 0.1) * 1000 + 80,
    });
    this.armCleanup();
  }

  private armCleanup(): void {
    if (this.cleanupTimer !== null) {
      clearTimeout(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    if (this.disposed || this.retiring.length === 0) return;
    let earliest = Infinity;
    for (const r of this.retiring) earliest = Math.min(earliest, r.at);
    const delay = Math.max(25, (earliest - this.ctx.currentTime) * 1000 + 60);
    this.cleanupTimer = setTimeout(() => {
      this.cleanupTimer = null;
      if (this.disposed) return;
      this.flushRetiring();
      if (this.retiring.length > 0) this.armCleanup();
    }, delay);
  }

  /** Disposes retired decks whose fade-out has completed (plus 0.1 s safety margin). */
  private flushRetiring(now = this.ctx.currentTime): void {
    if (this.retiring.length === 0) return;
    const wall = Date.now();
    const keep: Array<{ deck: MusicDeck; at: number; wallDue: number }> = [];
    for (const r of this.retiring) {
      // The 60 ms grace keeps extra margin after the gain ramp has reached zero.
      if (r.at <= now + 0.06 || wall >= r.wallDue) r.deck.dispose();
      else keep.push(r);
    }
    this.retiring = keep;
  }

  /**
   * Look-ahead scheduler: queues every step that falls inside the look-ahead
   * window at its exact AudioContext time. Safe to call from both the timer
   * and `update(dt)`; steps are never queued twice.
   */
  private scheduleAhead(): void {
    if (this.disposed || !this.playing) return;
    const deck = this.deck;
    if (!deck) return;
    const now = this.ctx.currentTime;
    if (this.nextStepTime < now - 0.04) {
      // Background-tab throttling or a long stall: skip missed steps instead of bursting.
      this.nextStepTime = now + 0.05;
    }
    const track = deck.track;
    const sd = stepDuration(track);
    const index = deck.stepIndex;
    const horizon = now + LOOKAHEAD;
    let guard = 0;
    try {
      while (this.nextStepTime < horizon && guard < 64) {
        guard++;
        const step = this.nextStep;
        const bucket = index[step];
        if (bucket) {
          const when = this.nextStepTime + swingOffset(track, step);
          for (const d of bucket.drums) this.playDrum(deck, track.kit, d, when);
          for (const b of bucket.bass) this.playBass(deck, b, when, sd);
          for (const c of bucket.chords) this.playChord(deck, c, when, sd);
          for (const l of bucket.lead) this.playLead(deck, l, when, sd);
        }
        this.nextStep = nextLoopStep(step, track.totalSteps);
        this.nextStepTime += sd;
      }
    } catch {
      // A closed/interrupted context should never crash the game loop; skip ahead quietly.
      this.nextStepTime = now + 0.08;
    }
    this.flushRetiring(now);
  }

  // -------------------------------------------------------------------------
  // Instruments
  // -------------------------------------------------------------------------

  private playDrum(deck: MusicDeck, kitName: DrumKitStyle, ev: DrumEvent, when: number): void {
    const ctx = this.ctx;
    const kit = KITS[kitName];
    const bus = deck.drums;
    const v = clamp(ev.vel, 0.05, 1.2);

    switch (ev.kind) {
      case 'kick': {
        const k = kit.kick;
        playTone(ctx, {
          dest: bus, type: 'sine', freq: k.f0, freqEnd: k.f1, glide: k.glide, when,
          duration: k.decay, gain: k.gain * v, attack: 0.0015, decay: k.decay,
          filter: k.lp ? { type: 'lowpass', freq: k.lp, q: 0.7 } : undefined,
        });
        if (kitName !== 'lofi') {
          playNoiseBurst(ctx, this.buffers, {
            dest: bus, when, duration: 0.02, gain: 0.1 * v, color: 'white', attack: 0.0008,
            filters: [{ type: 'highpass', freq: 2200 }], rng: this.rng,
          });
        }
        break;
      }
      case 'snare': {
        const s = kit.snare;
        const filters: FilterSpec[] = [
          { type: 'highpass', freq: s.hp },
          { type: 'bandpass', freq: s.bp, q: s.q },
        ];
        if (s.lp) filters.push({ type: 'lowpass', freq: s.lp, q: 0.7 });
        playNoiseBurst(ctx, this.buffers, {
          dest: bus, when, duration: s.noiseDecay, gain: s.noiseGain * v, color: 'white',
          attack: 0.001, filters, rng: this.rng,
        });
        playTone(ctx, {
          dest: bus, type: 'triangle', freq: s.bodyF0, freqEnd: s.bodyF1, glide: 0.05, when,
          duration: s.bodyDecay, gain: s.bodyGain * v, attack: 0.001, decay: s.bodyDecay,
        });
        if (s.tail && s.tailDur) {
          // Gated "big room" snare tail for the synth-rock kit.
          playNoiseBurst(ctx, this.buffers, {
            dest: bus, when: when + 0.012, duration: s.tailDur, gain: s.tail * v, color: 'white',
            attack: 0.002, hold: s.tailDur * 0.45,
            filters: [{ type: 'bandpass', freq: 2400, q: 0.6 }, { type: 'lowpass', freq: 5200, q: 0.7 }],
            rng: this.rng,
          });
        }
        break;
      }
      case 'hat':
      case 'ohat': {
        const h = kit.hat;
        const open = ev.kind === 'ohat';
        const filters: FilterSpec[] = [{ type: 'highpass', freq: open ? h.hp - 600 : h.hp }];
        if (h.lp) filters.push({ type: 'lowpass', freq: h.lp, q: 0.7 });
        playNoiseBurst(ctx, this.buffers, {
          dest: bus, when, duration: open ? h.openDecay : h.closedDecay,
          gain: (open ? h.openGain : h.closedGain) * v, color: 'white', attack: 0.0008,
          filters, pan: (this.rng() - 0.5) * 0.4, rng: this.rng,
        });
        break;
      }
      case 'crash': {
        const pan = (this.rng() - 0.5) * 0.6;
        playNoiseBurst(ctx, this.buffers, {
          dest: bus, when, duration: kit.crashDecay, gain: kit.crashGain * v, color: 'white',
          attack: 0.003, pan,
          filters: [{ type: 'highpass', freq: kit.crashHp }, { type: 'bandpass', freq: 8200, q: 0.4 }],
          rng: this.rng,
        });
        playNoiseBurst(ctx, this.buffers, {
          dest: bus, when: when + 0.004, duration: kit.crashDecay * 0.82,
          gain: kit.crashGain * 0.65 * v, color: 'white', attack: 0.004, pan: -pan,
          filters: [{ type: 'highpass', freq: kit.crashHp + 900 }], rng: this.rng,
        });
        break;
      }
      case 'clap': {
        const times = [0, 0.012, 0.024];
        const decays = [0.028, 0.028, 0.13];
        const gains = [0.2, 0.18, 0.26];
        for (let i = 0; i < 3; i++) {
          playNoiseBurst(ctx, this.buffers, {
            dest: bus, when: when + times[i], duration: decays[i], gain: gains[i] * v,
            color: 'white', attack: 0.001, pan: 0.08,
            filters: [{ type: 'highpass', freq: 620 }, { type: 'bandpass', freq: 1250, q: 1.3 }],
            rng: this.rng,
          });
        }
        break;
      }
      case 'rim': {
        playTone(ctx, {
          dest: bus, type: 'triangle', freq: 810, freqEnd: 640, glide: 0.025, when,
          duration: 0.036, gain: 0.19 * v, attack: 0.001, decay: 0.036,
        });
        playNoiseBurst(ctx, this.buffers, {
          dest: bus, when, duration: 0.028, gain: 0.12 * v, color: 'white', attack: 0.001,
          filters: [{ type: 'bandpass', freq: 2400, q: 2.0 }], pan: -0.12, rng: this.rng,
        });
        break;
      }
      case 'tom_hi':
      case 'tom_lo': {
        const hi = ev.kind === 'tom_hi';
        const f0 = hi ? 168 : 118;
        const f1 = hi ? 92 : 62;
        const decay = hi ? 0.24 : 0.3;
        playTone(ctx, {
          dest: bus, type: 'sine', freq: f0, freqEnd: f1, glide: 0.13, when,
          duration: decay, gain: 0.5 * v, attack: 0.0015, decay,
        });
        playNoiseBurst(ctx, this.buffers, {
          dest: bus, when, duration: 0.03, gain: 0.12 * v, color: 'pink', attack: 0.001,
          filters: [{ type: 'lowpass', freq: 1100, q: 0.7 }], pan: hi ? -0.15 : 0.15, rng: this.rng,
        });
        break;
      }
      default:
        break;
    }
  }

  private playBass(deck: MusicDeck, ev: BassEvent, when: number, sd: number): void {
    const ctx = this.ctx;
    const dest = deck.bass;
    const v = clamp(ev.vel, 0.05, 1.2);
    const freq = midiToFreq(ev.midi);
    const hold = Math.max(0.045, ev.len * sd * 0.9);

    switch (ev.tone) {
      case 'pick': {
        // Overdriven punk pick bass.
        playTone(ctx, {
          dest, type: 'sawtooth', freq, when, duration: hold, gain: 0.3 * v,
          attack: 0.003, decay: 0.1, sustain: 0.72, release: 0.035,
          filter: { type: 'lowpass', freq: 1100 + v * 600, freqEnd: 430, q: 2.2, sweep: 0.7 },
          drive: 2.2, postFilter: { type: 'lowpass', freq: 2200, q: 0.7 },
        });
        playTone(ctx, {
          dest, type: 'square', freq, when, duration: hold, gain: 0.09 * v,
          attack: 0.003, decay: 0.1, sustain: 0.7, release: 0.035,
          filter: { type: 'lowpass', freq: 700, q: 0.8 },
        });
        playTone(ctx, {
          dest, type: 'sine', freq, when, duration: hold, gain: 0.16 * v,
          attack: 0.004, decay: 0.08, sustain: 0.85, release: 0.04,
        });
        break;
      }
      case 'sub': {
        // Deep sine sub with triangle / square harmonics for definition.
        playTone(ctx, {
          dest, type: 'sine', freq, when, duration: hold, gain: 0.48 * v,
          attack: 0.008, decay: 0.12, sustain: 0.82, release: 0.07,
        });
        playTone(ctx, {
          dest, type: 'triangle', freq: freq * 2, when, duration: hold, gain: 0.12 * v,
          attack: 0.008, decay: 0.1, sustain: 0.75, release: 0.07,
          filter: { type: 'lowpass', freq: 360, q: 0.7 },
        });
        playTone(ctx, {
          dest, type: 'square', freq: freq * 2, when, duration: hold, gain: 0.045 * v,
          attack: 0.01, decay: 0.1, sustain: 0.7, release: 0.07,
          filter: { type: 'lowpass', freq: 340, q: 0.7 },
        });
        break;
      }
      case 'round': {
        // Warm lo-fi round bass.
        playTone(ctx, {
          dest, type: 'triangle', freq, when, duration: hold, gain: 0.38 * v,
          attack: 0.02, decay: 0.3, sustain: 0.62, release: 0.09,
          filter: { type: 'lowpass', freq: 480, q: 0.8 },
        });
        playTone(ctx, {
          dest, type: 'sine', freq, when, duration: hold, gain: 0.24 * v,
          attack: 0.015, decay: 0.25, sustain: 0.7, release: 0.09,
        });
        playTone(ctx, {
          dest, type: 'sine', freq: freq * 2, when, duration: hold, gain: 0.045 * v,
          attack: 0.02, decay: 0.18, sustain: 0.25, release: 0.08,
        });
        break;
      }
      case 'drive': {
        // Synth-rock driving bass with filter envelope + mild drive.
        playTone(ctx, {
          dest, type: 'sawtooth', freq, when, duration: hold, gain: 0.28 * v,
          attack: 0.004, decay: 0.12, sustain: 0.7, release: 0.03,
          filter: { type: 'lowpass', freq: 1900, freqEnd: 560, q: 1.6, sweep: 0.8 },
          drive: 2.0, postFilter: { type: 'lowpass', freq: 2600, q: 0.7 },
        });
        playTone(ctx, {
          dest, type: 'square', freq, detune: 7, when, duration: hold, gain: 0.085 * v,
          attack: 0.004, decay: 0.12, sustain: 0.65, release: 0.03,
          filter: { type: 'lowpass', freq: 900, q: 0.8 },
        });
        playTone(ctx, {
          dest, type: 'sine', freq, when, duration: hold, gain: 0.16 * v,
          attack: 0.004, decay: 0.08, sustain: 0.85, release: 0.035,
        });
        break;
      }
      default:
        break;
    }
  }

  private playChord(deck: MusicDeck, ev: ChordEvent, when: number, sd: number): void {
    const ctx = this.ctx;
    const dest = deck.chords;
    const v = clamp(ev.vel, 0.05, 1.2);
    const hold = Math.max(0.035, ev.len * sd * 0.92);

    switch (ev.tone) {
      case 'power': {
        // Buzzsaw skate-punk power chords: detuned saws -> filter -> clipping.
        for (const midi of ev.midis) {
          const freq = midiToFreq(midi);
          playTone(ctx, {
            dest, type: 'sawtooth', freq, detune: -7, when, duration: hold, gain: 0.075 * v,
            attack: 0.003, decay: 0.05, sustain: 0.5, release: 0.028,
            filter: { type: 'lowpass', freq: 2000, q: 0.8 }, drive: 3.2,
            postFilter: { type: 'lowpass', freq: 3600, q: 0.7 },
          });
          playTone(ctx, {
            dest, type: 'sawtooth', freq, detune: 7, when, duration: hold, gain: 0.065 * v,
            attack: 0.003, decay: 0.05, sustain: 0.5, release: 0.028,
            filter: { type: 'lowpass', freq: 2000, q: 0.8 }, drive: 3.2,
            postFilter: { type: 'lowpass', freq: 3600, q: 0.7 },
          });
        }
        break;
      }
      case 'skank': {
        // Dubby organ-ish off-beat stabs.
        for (const midi of ev.midis) {
          const freq = midiToFreq(midi);
          playTone(ctx, {
            dest, type: 'triangle', freq, when, duration: hold, gain: 0.082 * v,
            attack: 0.004, decay: 0.14, sustain: 0.22, release: 0.055,
            filter: { type: 'lowpass', freq: 2400, q: 0.8 },
          });
          playTone(ctx, {
            dest, type: 'sine', freq: freq * 2, when, duration: hold, gain: 0.028 * v,
            attack: 0.004, decay: 0.08, sustain: 0.1, release: 0.05,
          });
        }
        break;
      }
      case 'pad': {
        // Wide, slow synth-rock / breakbeat pad.
        for (const midi of ev.midis) {
          const freq = midiToFreq(midi);
          const cut = 620 + v * 900;
          playTone(ctx, {
            dest, type: 'sawtooth', freq, detune: -8, when, duration: hold, gain: 0.034 * v,
            attack: 0.2, decay: 0.45, sustain: 0.78, release: 0.32,
            filter: { type: 'lowpass', freq: cut, q: 0.7 },
          });
          playTone(ctx, {
            dest, type: 'sawtooth', freq, detune: 8, when, duration: hold, gain: 0.034 * v,
            attack: 0.2, decay: 0.45, sustain: 0.78, release: 0.32,
            filter: { type: 'lowpass', freq: cut, q: 0.7 },
          });
          playTone(ctx, {
            dest, type: 'triangle', freq, when, duration: hold, gain: 0.036 * v,
            attack: 0.22, decay: 0.45, sustain: 0.8, release: 0.32,
          });
        }
        break;
      }
      case 'rhodes': {
        // Lo-fi electric keys.
        for (const midi of ev.midis) {
          const freq = midiToFreq(midi);
          playTone(ctx, {
            dest, type: 'sine', freq, when, duration: hold, gain: 0.095 * v,
            attack: 0.016, decay: 0.85, sustain: 0.22, release: 0.32,
            filter: { type: 'lowpass', freq: 880 + v * 480, q: 0.6 },
          });
          playTone(ctx, {
            dest, type: 'triangle', freq, detune: 4, when, duration: hold, gain: 0.05 * v,
            attack: 0.02, decay: 0.35, sustain: 0.12, release: 0.25,
            filter: { type: 'lowpass', freq: 1300, q: 0.6 },
          });
        }
        break;
      }
      default:
        break;
    }
  }

  private playLead(deck: MusicDeck, ev: LeadEvent, when: number, sd: number): void {
    const ctx = this.ctx;
    const dest = deck.lead;
    const v = clamp(ev.vel, 0.05, 1.2);
    const freq = midiToFreq(ev.midi);
    const hold = Math.max(0.04, ev.len * sd * 0.9);

    switch (ev.tone) {
      case 'overdrive': {
        // Punk lead: clipped detuned saws with a touch of square body.
        playTone(ctx, {
          dest, type: 'sawtooth', freq, detune: -5, when, duration: hold, gain: 0.14 * v,
          attack: 0.004, decay: 0.07, sustain: 0.72, release: 0.05,
          filter: { type: 'lowpass', freq: 2300, q: 0.9 }, drive: 4.0,
          postFilter: { type: 'lowpass', freq: 3600, q: 0.7 },
        });
        playTone(ctx, {
          dest, type: 'sawtooth', freq, detune: 5, when, duration: hold, gain: 0.11 * v,
          attack: 0.004, decay: 0.07, sustain: 0.72, release: 0.05,
          filter: { type: 'lowpass', freq: 2300, q: 0.9 }, drive: 4.0,
          postFilter: { type: 'lowpass', freq: 3600, q: 0.7 },
        });
        playTone(ctx, {
          dest, type: 'square', freq, when, duration: hold, gain: 0.045 * v,
          attack: 0.004, decay: 0.07, sustain: 0.65, release: 0.05,
          filter: { type: 'lowpass', freq: 1800, q: 0.8 },
        });
        break;
      }
      case 'dub': {
        // Radio / dub lead with a resonant low-pass sweep; delay send adds echoes.
        playTone(ctx, {
          dest, type: 'square', freq, when, duration: hold, gain: 0.105 * v,
          attack: 0.004, decay: 0.11, sustain: 0.42, release: 0.09,
          filter: { type: 'lowpass', freq: 2200, freqEnd: 900, q: 3.2, sweep: 0.8 },
        });
        playTone(ctx, {
          dest, type: 'triangle', freq, when, duration: hold, gain: 0.085 * v,
          attack: 0.004, decay: 0.12, sustain: 0.45, release: 0.09,
          filter: { type: 'lowpass', freq: 1900, q: 1.0 },
        });
        break;
      }
      case 'bell': {
        // Soft mellow bell / electric piano lead.
        playTone(ctx, {
          dest, type: 'sine', freq, when, duration: hold, gain: 0.16 * v,
          attack: 0.006, decay: 0.5, sustain: 0.22, release: 0.28,
        });
        playTone(ctx, {
          dest, type: 'sine', freq: freq * 2, when, duration: hold, gain: 0.032 * v,
          attack: 0.004, decay: 0.25, sustain: 0.05, release: 0.2,
        });
        playTone(ctx, {
          dest, type: 'triangle', freq, detune: 5, when, duration: hold, gain: 0.05 * v,
          attack: 0.01, decay: 0.3, sustain: 0.15, release: 0.22,
        });
        break;
      }
      case 'arp': {
        // Shimmering plucked arpeggio voice.
        playTone(ctx, {
          dest, type: 'triangle', freq, when, duration: hold, gain: 0.095 * v,
          attack: 0.003, decay: 0.1, sustain: 0.1, release: 0.06,
          filter: { type: 'lowpass', freq: 2100, freqEnd: 800, q: 2.0, sweep: 0.8 },
        });
        playTone(ctx, {
          dest, type: 'sawtooth', freq, detune: 4, when, duration: hold, gain: 0.035 * v,
          attack: 0.003, decay: 0.09, sustain: 0.1, release: 0.05,
          filter: { type: 'lowpass', freq: 1500, freqEnd: 700, q: 1.4, sweep: 0.8 },
        });
        break;
      }
      case 'lead': {
        // Anthemic synth-rock lead: detuned saws with mild drive + triangle core.
        playTone(ctx, {
          dest, type: 'sawtooth', freq, detune: -7, when, duration: hold, gain: 0.1 * v,
          attack: 0.01, decay: 0.2, sustain: 0.7, release: 0.1,
          filter: { type: 'lowpass', freq: 2600, freqEnd: 1700, q: 1.2, sweep: 0.6 },
          drive: 1.6, postFilter: { type: 'lowpass', freq: 3800, q: 0.7 },
        });
        playTone(ctx, {
          dest, type: 'sawtooth', freq, detune: 7, when, duration: hold, gain: 0.085 * v,
          attack: 0.01, decay: 0.2, sustain: 0.7, release: 0.1,
          filter: { type: 'lowpass', freq: 2600, freqEnd: 1700, q: 1.2, sweep: 0.6 },
          drive: 1.6, postFilter: { type: 'lowpass', freq: 3800, q: 0.7 },
        });
        playTone(ctx, {
          dest, type: 'triangle', freq, when, duration: hold, gain: 0.06 * v,
          attack: 0.01, decay: 0.2, sustain: 0.72, release: 0.1,
        });
        break;
      }
      default:
        break;
    }
  }
}
