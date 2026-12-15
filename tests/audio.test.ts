import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AudioCue, AudioListenerState, DistrictId, GameEvent, SurfaceKind } from '../src/contracts';
import { EventBus } from '../src/core/EventBus';
import { SettingsStore } from '../src/core/Settings';
import {
  AMBIENCE_LAYERS,
  AmbienceEngine,
  AudioSystem,
  AUTO_SUBSCRIBED_EVENTS,
  DISTRICT_AMBIENCE_MIX,
  MANUAL_ONLY_CUES,
  MusicEngine,
  SfxEngine,
  STEP_RESOLUTION,
  TRACKS,
  buildStepIndex,
  clamp,
  createNoiseBuffers,
  createReverbBuffer,
  createRng,
  fillNoise,
  getDistortionCurve,
  getTrackById,
  getTrackIndexById,
  lerp,
  midiToFreq,
  nextLoopStep,
  noteToMidi,
  stepDuration,
  swingOffset,
  trackDurationSeconds,
} from '../src/audio';

// ===========================================================================
// Fake Web Audio implementation (validates graph calls + AudioParam rules)
// ===========================================================================

const fakeErrors: string[] = [];

function fail(message: string): never {
  fakeErrors.push(message);
  throw new Error(message);
}

class FakeParam {
  value: number;
  ops = 0;

  constructor(value = 0) {
    this.value = value;
  }

  private checkNumber(v: number, what: string, time?: number): void {
    if (!Number.isFinite(v)) fail(`${what}: non-finite value ${v}`);
    if (time !== undefined && (!Number.isFinite(time) || time < 0)) fail(`${what}: bad time ${time}`);
  }

  setValueAtTime(v: number, t: number): FakeParam {
    this.checkNumber(v, 'setValueAtTime value');
    this.checkNumber(t, 'setValueAtTime time', t);
    this.value = v;
    this.ops++;
    return this;
  }

  linearRampToValueAtTime(v: number, t: number): FakeParam {
    this.checkNumber(v, 'linearRamp value');
    this.checkNumber(t, 'linearRamp time', t);
    this.value = v;
    this.ops++;
    return this;
  }

  exponentialRampToValueAtTime(v: number, t: number): FakeParam {
    this.checkNumber(v, 'exponentialRamp value');
    this.checkNumber(t, 'exponentialRamp time', t);
    if (v <= 0) fail(`exponentialRamp target must be > 0 (got ${v})`);
    if (this.value <= 0) fail(`exponentialRamp start value must be > 0 (got ${this.value})`);
    this.value = v;
    this.ops++;
    return this;
  }

  setTargetAtTime(v: number, t: number, tc: number): FakeParam {
    this.checkNumber(v, 'setTarget value');
    this.checkNumber(t, 'setTarget time', t);
    if (!(tc > 0) || !Number.isFinite(tc)) fail(`setTarget time constant must be > 0 (got ${tc})`);
    this.value = v;
    this.ops++;
    return this;
  }

  cancelScheduledValues(t: number): FakeParam {
    this.checkNumber(t, 'cancelScheduledValues time', t);
    this.ops++;
    return this;
  }

  cancelAndHoldAtTime(t: number): FakeParam {
    this.checkNumber(t, 'cancelAndHoldAtTime time', t);
    this.ops++;
    return this;
  }
}

type FakeConnectable = FakeNode | FakeParam;

class FakeNode {
  readonly kind: string;
  outputs: FakeConnectable[] = [];

  constructor(kind: string) {
    this.kind = kind;
  }

  connect<T extends FakeConnectable>(dest: T): T {
    if (!dest) fail(`${this.kind}.connect called with ${String(dest)}`);
    this.outputs.push(dest);
    return dest;
  }

  disconnect(): void {
    this.outputs = [];
  }
}

class FakeGain extends FakeNode {
  gain = new FakeParam(1);
  constructor() { super('gain'); }
}

class FakeOscillator extends FakeNode {
  type = 'sine';
  frequency = new FakeParam(440);
  detune = new FakeParam(0);
  started = false;
  startTime = 0;
  onended: (() => void) | null = null;

  constructor() { super('oscillator'); }

  start(when = 0): void {
    if (this.started) fail('oscillator started twice');
    if (!Number.isFinite(when) || when < 0) fail(`oscillator bad start time ${when}`);
    this.started = true;
    this.startTime = when;
  }

  stop(when = 0): void {
    if (!this.started) fail('oscillator stopped before start');
    if (when < this.startTime - 1e-9) fail(`oscillator stop ${when} before start ${this.startTime}`);
  }
}

class FakeBuffer {
  readonly duration: number;
  readonly length: number;
  readonly sampleRate: number;
  readonly numberOfChannels: number;
  private readonly channels: Float32Array[];

  constructor(channels: number, length: number, sampleRate: number) {
    if (channels < 1 || length < 1 || sampleRate < 1) fail('createBuffer called with invalid dimensions');
    this.numberOfChannels = channels;
    this.length = length;
    this.sampleRate = sampleRate;
    this.duration = length / sampleRate;
    this.channels = [];
    for (let i = 0; i < channels; i++) this.channels.push(new Float32Array(length));
  }

  getChannelData(channel: number): Float32Array {
    const c = this.channels[channel];
    if (!c) fail(`getChannelData invalid channel ${channel}`);
    return c;
  }
}

class FakeBufferSource extends FakeNode {
  buffer: FakeBuffer | null = null;
  loop = false;
  playbackRate = new FakeParam(1);
  started = false;
  onended: (() => void) | null = null;

  constructor() { super('bufferSource'); }

  start(when = 0, offset = 0): void {
    if (this.started) fail('buffer source started twice');
    if (!this.buffer) fail('buffer source started without a buffer');
    if (!Number.isFinite(when) || when < 0) fail(`buffer source bad start time ${when}`);
    if (!Number.isFinite(offset) || offset < 0 || offset >= this.buffer.duration) {
      fail(`buffer source offset ${offset} out of range [0, ${this.buffer.duration})`);
    }
    this.started = true;
  }

  stop(when = 0): void {
    if (!this.started) fail('buffer source stopped before start');
    if (when < 0) fail(`buffer source bad stop time ${when}`);
  }
}

class FakeBiquad extends FakeNode {
  type: BiquadFilterType = 'lowpass';
  frequency = new FakeParam(350);
  Q = new FakeParam(1);
  gain = new FakeParam(0);
  constructor() { super('biquad'); }
}

class FakePanner extends FakeNode {
  pan = new FakeParam(0);
  constructor() { super('panner'); }
}

class FakeCompressor extends FakeNode {
  threshold = new FakeParam(-24);
  knee = new FakeParam(30);
  ratio = new FakeParam(12);
  attack = new FakeParam(0.003);
  release = new FakeParam(0.25);
  constructor() { super('compressor'); }
}

class FakeConvolver extends FakeNode {
  buffer: FakeBuffer | null = null;
  constructor() { super('convolver'); }
}

class FakeDelay extends FakeNode {
  delayTime = new FakeParam(0);
  constructor() { super('delay'); }
}

class FakeWaveShaper extends FakeNode {
  curve: Float32Array | null = null;
  oversample: OverSampleType = 'none';
  constructor() { super('waveshaper'); }
}

class FakeDestination extends FakeNode {
  constructor() { super('destination'); }
}

class FakeAudioContext {
  sampleRate = 8000;
  currentTime = 0;
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  destination = new FakeDestination();
  gains: FakeGain[] = [];
  oscillators: FakeOscillator[] = [];
  sources: FakeBufferSource[] = [];
  created = 0;

  constructor(_options?: unknown) {
    lastContext = this;
    contextCount++;
  }

  private count(): void {
    this.created++;
  }

  createGain(): FakeGain {
    this.count();
    const n = new FakeGain();
    this.gains.push(n);
    return n;
  }

  createOscillator(): FakeOscillator {
    this.count();
    const n = new FakeOscillator();
    this.oscillators.push(n);
    return n;
  }

  createBufferSource(): FakeBufferSource {
    this.count();
    const n = new FakeBufferSource();
    this.sources.push(n);
    return n;
  }

  createBiquadFilter(): FakeBiquad {
    this.count();
    return new FakeBiquad();
  }

  createStereoPanner(): FakePanner {
    this.count();
    return new FakePanner();
  }

  createDynamicsCompressor(): FakeCompressor {
    this.count();
    return new FakeCompressor();
  }

  createConvolver(): FakeConvolver {
    this.count();
    return new FakeConvolver();
  }

  createDelay(_maxDelayTime?: number): FakeDelay {
    this.count();
    return new FakeDelay();
  }

  createWaveShaper(): FakeWaveShaper {
    this.count();
    return new FakeWaveShaper();
  }

  createBuffer(channels: number, length: number, sampleRate: number): FakeBuffer {
    this.count();
    return new FakeBuffer(channels, length, sampleRate);
  }

  resume(): Promise<void> {
    this.state = 'running';
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }
}

let lastContext: FakeAudioContext | null = null;
let contextCount = 0;

function installFakeAudio(): void {
  (globalThis as unknown as { AudioContext?: unknown }).AudioContext = FakeAudioContext;
}

function uninstallFakeAudio(): void {
  delete (globalThis as unknown as { AudioContext?: unknown }).AudioContext;
}

function makeListener(partial: Partial<AudioListenerState> = {}): AudioListenerState {
  return {
    position: { x: 0, y: 0, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    speed: 8,
    grounded: true,
    surface: 'concrete',
    grinding: false,
    grindSurface: null,
    sliding: false,
    crouching: false,
    mode: 'ground',
    airTime: 0,
    districtId: 'plaza',
    ...partial,
  };
}

// Every AudioCue name, enforced at compile time via Record<AudioCue, true>.
const ALL_CUES: Record<AudioCue, true> = {
  ui_move: true,
  ui_select: true,
  ui_back: true,
  ui_open: true,
  ui_close: true,
  push: true,
  pop: true,
  land: true,
  bail: true,
  flip: true,
  catch: true,
  grind_start: true,
  grind_end: true,
  slide: true,
  manual_start: true,
  marker_place: true,
  marker_return: true,
  combo_bank: true,
  combo_lost: true,
  challenge_start: true,
  challenge_complete: true,
  collectible: true,
  checkpoint: true,
  trick_start: true,
  bump: true,
};
const CUE_NAMES = Object.keys(ALL_CUES) as AudioCue[];

/** Gameplay events auto-handled by AudioSystem, with realistic payloads. */
function autoSoundEvents(): GameEvent[] {
  return [
    { type: 'player:push', speed: 7 },
    { type: 'player:jump', kind: 'ollie', charge: 0.5 },
    { type: 'player:land', impact: 6, clean: true, surface: 'wood', position: { x: 0, y: 0, z: 0 }, airTime: 0.6, rotationResidual: 0 },
    { type: 'player:bail', reason: 'impact', impact: 9, position: { x: 0, y: 0, z: 0 } },
    { type: 'player:slide', surface: 'concrete', speed: 8 },
    { type: 'trick:started', trickId: 't1', name: 'Kickflip', definitionId: 'kickflip', category: 'flip' },
    { type: 'trick:completed', trickId: 't1', name: 'Kickflip', definitionId: 'kickflip', category: 'flip', points: 120, quality: 1.1 },
    { type: 'grind:start', targetId: 'rail1', speed: 8, surface: 'metal', position: { x: 0, y: 0, z: 0 }, trick: '50-50' },
    { type: 'grind:end', targetId: 'rail1', duration: 1.2, distance: 9, success: true, position: { x: 0, y: 0, z: 0 }, speed: 8, reason: 'popped' },
    { type: 'manual:start', kind: 'manual' },
    { type: 'combo:banked', points: 500, multiplier: 2, total: 1000, comboScore: 500, trickCount: 3 },
    { type: 'combo:lost', points: 300, reason: 'bail' },
    { type: 'session:markerPlaced', markerId: 'm1', index: 0, position: { x: 0, y: 0, z: 0 }, label: 'Marker 1' },
    { type: 'session:markerReturned', markerId: 'm1', position: { x: 0, y: 0, z: 0 } },
    { type: 'collectible:collected', id: 'c1', challengeId: 'ch1', position: { x: 0, y: 0, z: 0 } },
    { type: 'challenge:completed', id: 'ch1', name: 'Test', xp: 100, score: 500, time: 12 },
    { type: 'challenge:started', id: 'ch1', name: 'Test' },
    { type: 'tutorial:completed' },
  ];
}

// ===========================================================================
// 1. Pure data & helpers (no Web Audio)
// ===========================================================================

describe('track metadata', () => {
  it('exposes 4 unique original tracks with the expected identity', () => {
    expect(TRACKS).toHaveLength(4);
    const infos = TRACKS.map((t) => t.info);
    expect(new Set(infos.map((i) => i.id)).size).toBe(4);
    expect(new Set(infos.map((i) => i.title)).size).toBe(4);
    expect(infos.map((i) => i.id)).toEqual(['wax-poetic', 'sidewalk-radio', 'marigold-nights', 'saltline']);
    expect(infos.map((i) => i.bpm)).toEqual([172, 136, 86, 118]);

    const wax = getTrackById('wax-poetic')!.info;
    expect(wax.title).toBe('Wax Poetic');
    expect(wax.artist).toBe('Curb Appeal');
    expect(wax.genre).toBe('Skate Punk');
    const sidewalk = getTrackById('sidewalk-radio')!.info;
    expect(sidewalk.title).toBe('Sidewalk Radio 101.3');
    expect(sidewalk.artist).toBe('77 Transmissions');
    expect(sidewalk.genre).toBe('Breakbeat');
    const marigold = getTrackById('marigold-nights')!.info;
    expect(marigold.title).toBe('Marigold Nights');
    expect(marigold.artist).toBe('Poe & Co.');
    expect(marigold.genre).toBe('Lo-fi Hip-Hop');
    const saltline = getTrackById('saltline')!.info;
    expect(saltline.title).toBe('Saltline');
    expect(saltline.artist).toBe('Low Tide Wheels');
    expect(saltline.genre).toBe('Alt / Synth Rock');
  });

  it('has valid bpm, durations and descriptions', () => {
    for (const track of TRACKS) {
      const info = track.info;
      expect(info.bpm).toBeGreaterThan(60);
      expect(info.bpm).toBeLessThan(200);
      expect(info.description.length).toBeGreaterThan(30);
      expect(track.stepsPerBar).toBe(STEP_RESOLUTION);
      expect(track.totalSteps).toBe(track.bars * STEP_RESOLUTION);
      const expected = Math.round(trackDurationSeconds(track.bars, info.bpm) * 100) / 100;
      expect(info.duration).toBe(expected);
      expect(info.duration).toBeGreaterThan(20);
      expect(info.duration).toBeLessThan(90);
      expect(stepDuration(track)).toBeCloseTo(60 / info.bpm / 4, 10);
    }
    expect(getTrackById('nope')).toBeNull();
    expect(getTrackIndexById('saltline')).toBe(3);
    expect(getTrackIndexById('nope')).toBe(-1);
  });
});

describe('composition patterns', () => {
  it('contains full multi-bar drums, bass, chords and lead for every track', () => {
    for (const track of TRACKS) {
      const p = track.pattern;
      expect(p.drums.length, `${track.info.id} drums`).toBeGreaterThan(150);
      expect(p.bass.length, `${track.info.id} bass`).toBeGreaterThanOrEqual(60);
      expect(p.chords.length, `${track.info.id} chords`).toBeGreaterThanOrEqual(30);
      expect(p.lead.length, `${track.info.id} lead`).toBeGreaterThanOrEqual(50);

      const kinds = new Set(p.drums.map((d) => d.kind));
      for (const required of ['kick', 'snare', 'hat', 'crash'] as const) {
        expect(kinds.has(required), `${track.info.id} has ${required}`).toBe(true);
      }
      // Events must be distributed across the whole loop, including the final bar.
      const lastBarStart = (track.bars - 1) * STEP_RESOLUTION;
      expect(p.drums.some((d) => d.step >= lastBarStart)).toBe(true);
      expect(p.bass.some((d) => d.step >= lastBarStart)).toBe(true);
      expect(p.chords.some((d) => d.step >= lastBarStart)).toBe(true);
      expect(p.lead.some((d) => d.step >= lastBarStart)).toBe(true);
    }
  });

  it('keeps every event on the grid with sane pitches, lengths and velocities', () => {
    const bassTones = new Set(['pick', 'sub', 'round', 'drive']);
    const chordTones = new Set(['power', 'skank', 'pad', 'rhodes']);
    const leadTones = new Set(['overdrive', 'dub', 'bell', 'arp', 'lead']);
    const validKinds = new Set(['kick', 'snare', 'hat', 'ohat', 'crash', 'clap', 'rim', 'tom_hi', 'tom_lo']);

    for (const track of TRACKS) {
      const total = track.totalSteps;
      const p = track.pattern;
      for (const d of p.drums) {
        expect(Number.isInteger(d.step)).toBe(true);
        expect(d.step).toBeGreaterThanOrEqual(0);
        expect(d.step).toBeLessThan(total);
        expect(validKinds.has(d.kind)).toBe(true);
        expect(d.vel).toBeGreaterThan(0);
        expect(d.vel).toBeLessThanOrEqual(1.2);
      }
      for (const b of p.bass) {
        expect(Number.isInteger(b.step)).toBe(true);
        expect(b.step >= 0 && b.step < total).toBe(true);
        expect(b.midi).toBeGreaterThanOrEqual(24);
        expect(b.midi).toBeLessThan(60);
        expect(b.len).toBeGreaterThan(0);
        expect(b.step + b.len).toBeLessThanOrEqual(total + 1);
        expect(bassTones.has(b.tone)).toBe(true);
      }
      for (const c of p.chords) {
        expect(Number.isInteger(c.step)).toBe(true);
        expect(c.step >= 0 && c.step < total).toBe(true);
        expect(c.midis.length).toBeGreaterThanOrEqual(3);
        for (const m of c.midis) {
          expect(m).toBeGreaterThanOrEqual(36);
          expect(m).toBeLessThanOrEqual(84);
        }
        expect(c.len).toBeGreaterThan(0);
        expect(chordTones.has(c.tone)).toBe(true);
      }
      for (const l of p.lead) {
        expect(Number.isInteger(l.step)).toBe(true);
        expect(l.step >= 0 && l.step < total).toBe(true);
        expect(l.midi).toBeGreaterThanOrEqual(55);
        expect(l.midi).toBeLessThanOrEqual(96);
        expect(l.len).toBeGreaterThan(0);
        expect(leadTones.has(l.tone)).toBe(true);
      }
    }
  });

  it('gives each track a distinct drum groove and lead line (not the same pattern)', () => {
    const drumSignatures = TRACKS.map((t) => t.pattern.drums.map((d) => `${d.kind}@${d.step}`).join('|'));
    const leadSignatures = TRACKS.map((t) => t.pattern.lead.map((l) => `${l.midi}@${l.step}:${l.len}`).join('|'));
    const bassSignatures = TRACKS.map((t) => t.pattern.bass.map((b) => `${b.midi}@${b.step}`).join('|'));
    const chordSignatures = TRACKS.map((t) => t.pattern.chords.map((c) => `${c.midis.join(',')}@${c.step}`).join('|'));
    expect(new Set(drumSignatures).size).toBe(4);
    expect(new Set(leadSignatures).size).toBe(4);
    expect(new Set(bassSignatures).size).toBe(4);
    expect(new Set(chordSignatures).size).toBe(4);
  });

  it('uses the intended instrument palettes for each track', () => {
    const [wax, sidewalk, marigold, saltline] = TRACKS;
    expect(wax.kit).toBe('punk');
    expect(new Set(wax.pattern.chords.map((c) => c.tone))).toEqual(new Set(['power']));
    expect(new Set(wax.pattern.bass.map((b) => b.tone))).toEqual(new Set(['pick']));
    expect(new Set(wax.pattern.lead.map((l) => l.tone))).toEqual(new Set(['overdrive']));

    expect(sidewalk.kit).toBe('break');
    expect(new Set(sidewalk.pattern.chords.map((c) => c.tone))).toEqual(new Set(['skank', 'pad']));
    expect(new Set(sidewalk.pattern.bass.map((b) => b.tone))).toEqual(new Set(['sub']));
    expect(new Set(sidewalk.pattern.lead.map((l) => l.tone))).toEqual(new Set(['dub']));
    expect(sidewalk.pattern.drums.some((d) => d.kind === 'clap')).toBe(true);
    expect(sidewalk.pattern.drums.some((d) => d.kind === 'ohat')).toBe(true);

    expect(marigold.kit).toBe('lofi');
    expect(marigold.texture).toBe('vinyl');
    expect(new Set(marigold.pattern.chords.map((c) => c.tone))).toEqual(new Set(['rhodes']));
    expect(new Set(marigold.pattern.bass.map((b) => b.tone))).toEqual(new Set(['round']));
    expect(new Set(marigold.pattern.lead.map((l) => l.tone))).toEqual(new Set(['bell']));
    expect(marigold.pattern.drums.some((d) => d.kind === 'rim')).toBe(true);

    expect(saltline.kit).toBe('synth');
    expect(new Set(saltline.pattern.chords.map((c) => c.tone))).toEqual(new Set(['pad']));
    expect(new Set(saltline.pattern.bass.map((b) => b.tone))).toEqual(new Set(['drive']));
    expect(new Set(saltline.pattern.lead.map((l) => l.tone))).toEqual(new Set(['arp', 'lead']));
    expect(saltline.pattern.drums.some((d) => d.kind === 'tom_hi')).toBe(true);
  });
});

describe('step index & scheduler helpers', () => {
  it('buckets all events by step without loss', () => {
    for (const track of TRACKS) {
      const index = buildStepIndex(track);
      expect(index).toHaveLength(track.totalSteps);
      let drums = 0, bass = 0, chords = 0, lead = 0;
      for (let s = 0; s < index.length; s++) {
        const bucket = index[s];
        for (const d of bucket.drums) { expect(d.step).toBe(s); drums++; }
        for (const b of bucket.bass) { expect(b.step).toBe(s); bass++; }
        for (const c of bucket.chords) { expect(c.step).toBe(s); chords++; }
        for (const l of bucket.lead) { expect(l.step).toBe(s); lead++; }
      }
      expect(drums).toBe(track.pattern.drums.length);
      expect(bass).toBe(track.pattern.bass.length);
      expect(chords).toBe(track.pattern.chords.length);
      expect(lead).toBe(track.pattern.lead.length);
      // Every bar downbeat has kick + bass + chord.
      for (let bar = 0; bar < track.bars; bar++) {
        const downbeat = index[bar * STEP_RESOLUTION];
        expect(downbeat.drums.some((d) => d.kind === 'kick')).toBe(true);
        expect(downbeat.bass.length).toBeGreaterThan(0);
        expect(downbeat.chords.length).toBeGreaterThan(0);
      }
    }
  });

  it('computes swing, loop wrap and durations', () => {
    // 16 bars of 4/4 at 120 BPM = 16 * 4 beats * 0.5 s = 32 s.
    expect(trackDurationSeconds(16, 120)).toBe(32);
    expect(trackDurationSeconds(4, 60)).toBe(16);
    const wax = getTrackById('wax-poetic')!;
    const marigold = getTrackById('marigold-nights')!;
    expect(swingOffset(wax, 1)).toBe(0);
    expect(swingOffset(marigold, 0)).toBe(0);
    expect(swingOffset(marigold, 2)).toBe(0);
    expect(swingOffset(marigold, 1)).toBeCloseTo(marigold.swing * stepDuration(marigold), 10);
    expect(swingOffset(marigold, 3)).toBeCloseTo(swingOffset(marigold, 1), 10);
    expect(marigold.swing).toBeGreaterThan(0);
    expect(wax.swing).toBe(0);

    expect(nextLoopStep(0, 512)).toBe(1);
    expect(nextLoopStep(511, 512)).toBe(0);
    expect(nextLoopStep(255, 256)).toBe(0);
    expect(nextLoopStep(0, 0)).toBe(0);
  });
});

describe('synth helper math', () => {
  it('converts note names and midi numbers to frequencies', () => {
    expect(noteToMidi('C4')).toBe(60);
    expect(noteToMidi('A4')).toBe(69);
    expect(noteToMidi('F#3')).toBe(54);
    expect(noteToMidi('Bb2')).toBe(46);
    expect(noteToMidi('C-1')).toBe(0);
    expect(() => noteToMidi('H4')).toThrow();
    expect(() => noteToMidi('A')).toThrow();
    expect(midiToFreq(69)).toBeCloseTo(440, 8);
    expect(midiToFreq(81)).toBeCloseTo(880, 8);
    expect(midiToFreq(57)).toBeCloseTo(220, 8);
    expect(clamp(5, 0, 1)).toBe(1);
    expect(clamp(-2, 0, 1)).toBe(0);
    expect(lerp(10, 20, 0.25)).toBe(12.5);
  });

  it('generates deterministic RNG streams', () => {
    const a = createRng(123);
    const b = createRng(123);
    const c = createRng(124);
    const seqA = Array.from({ length: 8 }, () => a());
    const seqB = Array.from({ length: 8 }, () => b());
    const seqC = Array.from({ length: 8 }, () => c());
    expect(seqA).toEqual(seqB);
    expect(seqA).not.toEqual(seqC);
    for (const v of seqA) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('fills white, pink and brown noise with bounded non-silent samples', () => {
    for (const color of ['white', 'pink', 'brown'] as const) {
      const data = new Float32Array(2048);
      fillNoise(data, color, createRng(42));
      let energy = 0;
      let peak = 0;
      for (const v of data) {
        expect(Number.isFinite(v)).toBe(true);
        expect(Math.abs(v)).toBeLessThanOrEqual(1.05);
        energy += v * v;
        peak = Math.max(peak, Math.abs(v));
      }
      expect(energy).toBeGreaterThan(1);
      expect(peak).toBeGreaterThan(0.01);
    }
  });

  it('builds cached tanh distortion curves spanning [-1, 1]', () => {
    const curve = getDistortionCurve(3);
    expect(curve.length).toBe(1024);
    expect(curve[0]).toBeCloseTo(-1, 5);
    expect(curve[curve.length - 1]).toBeCloseTo(1, 5);
    for (const v of curve) {
      expect(Number.isFinite(v)).toBe(true);
      expect(Math.abs(v)).toBeLessThanOrEqual(1.0001);
    }
    expect(getDistortionCurve(3)).toBe(curve);
    expect(getDistortionCurve(8)).not.toBe(curve);
  });
});

// ===========================================================================
// 2. Node environment without AudioContext — graceful no-ops
// ===========================================================================

describe('AudioSystem without AudioContext (headless / SSR safety)', () => {
  it('constructs, unlocks as a no-op and never throws before/after dispose', async () => {
    expect(typeof AudioContext).toBe('undefined');
    const events = new EventBus();
    const settings = new SettingsStore(null);
    const audio = new AudioSystem(events, settings);

    expect(audio.isUnlocked).toBe(false);
    expect(audio.isMusicPlaying()).toBe(false);
    expect(audio.getTracks()).toHaveLength(4);
    expect(audio.getTracks().map((t) => t.id)).toEqual(TRACKS.map((t) => t.info.id));
    // Defensive copy: mutating the returned list must not affect internals.
    audio.getTracks()[0].title = 'Mutated';
    expect(audio.getTracks()[0].title).toBe('Wax Poetic');
    expect(audio.getCurrentTrack()?.id).toBe('wax-poetic');

    await expect(audio.unlock()).resolves.toBeUndefined();
    expect(audio.isUnlocked).toBe(false);

    // All methods remain safe no-ops while locked.
    expect(() => {
      for (const cue of CUE_NAMES) audio.playCue(cue, 0.9);
      audio.setListenerState(makeListener());
      audio.update(0.016);
      audio.update(Number.NaN);
      audio.update(-1);
      audio.playMusic();
      audio.pauseMusic();
      audio.toggleMusic();
      audio.selectTrack('saltline');
      audio.nextTrack();
      audio.previousTrack();
      audio.selectTrack('does-not-exist');
    }).not.toThrow();
    expect(audio.isMusicPlaying()).toBe(false);
    expect(audio.getCurrentTrack()?.id).toBe('wax-poetic');
    settings.set('muted', true);
    settings.set('masterVolume', 0.3);
    settings.reset();

    // Event subscriptions exist before unlock and are safe no-ops.
    expect(() => {
      for (const ev of autoSoundEvents()) events.emit(ev.type, ev as never);
      events.emit('game:paused', { type: 'game:paused' });
      events.emit('game:resumed', { type: 'game:resumed' });
      events.emit('ui:toast', { type: 'ui:toast', text: 'hi', tone: 'info' });
    }).not.toThrow();

    audio.dispose();
    expect(audio.isUnlocked).toBe(false);
    expect(() => {
      audio.dispose();
      audio.playCue('pop');
      audio.update(0.016);
      audio.playMusic();
      audio.setListenerState(makeListener());
      settings.set('musicVolume', 0.2);
      events.emit('player:jump', { type: 'player:jump', kind: 'ollie', charge: 1 });
    }).not.toThrow();
  });

  it('declares the auto-subscribed event list and manual-only cues', () => {
    expect(AUTO_SUBSCRIBED_EVENTS).toContain('player:push');
    expect(AUTO_SUBSCRIBED_EVENTS).toContain('player:jump');
    expect(AUTO_SUBSCRIBED_EVENTS).toContain('player:land');
    expect(AUTO_SUBSCRIBED_EVENTS).not.toContain('ui:toast');
    expect(AUTO_SUBSCRIBED_EVENTS).not.toContain('checkpoint');
    for (const cue of MANUAL_ONLY_CUES) expect(CUE_NAMES).toContain(cue);
    expect(MANUAL_ONLY_CUES).toEqual(expect.arrayContaining(['ui_select', 'ui_move', 'ui_back', 'ui_open', 'ui_close', 'bump', 'checkpoint']));
  });
});

// ===========================================================================
// 3. Fake AudioContext integration tests
// ===========================================================================

describe('AudioSystem with a fake AudioContext', () => {
  beforeEach(() => {
    fakeErrors.length = 0;
    lastContext = null;
    contextCount = 0;
    installFakeAudio();
  });

  afterEach(() => {
    uninstallFakeAudio();
    expect(fakeErrors).toEqual([]);
  });

  it('unlocks once, builds the mix graph, applies settings live and disposes', async () => {
    const events = new EventBus();
    const settings = new SettingsStore(null);
    const audio = new AudioSystem(events, settings);
    expect(audio.isUnlocked).toBe(false);

    await Promise.all([audio.unlock(), audio.unlock()]);
    await audio.unlock();
    expect(audio.isUnlocked).toBe(true);
    expect(contextCount).toBe(1);
    const ctx = lastContext!;
    expect(ctx.state).toBe('running');

    // First gain nodes created by the graph: master, music, sfx (ambience is fourth).
    expect(ctx.gains[0].gain.value).toBeCloseTo(0.8, 5);
    expect(ctx.gains[1].gain.value).toBeCloseTo(0.55, 5);
    expect(ctx.gains[2].gain.value).toBeCloseTo(0.85, 5);

    settings.set('masterVolume', 0.5);
    expect(ctx.gains[0].gain.value).toBeCloseTo(0.5, 5);
    settings.set('muted', true);
    expect(ctx.gains[0].gain.value).toBe(0);
    settings.set('muted', false);
    expect(ctx.gains[0].gain.value).toBeCloseTo(0.5, 5);
    settings.set('musicVolume', 0.2);
    expect(ctx.gains[1].gain.value).toBeCloseTo(0.2, 5);
    settings.set('sfxVolume', 0.3);
    expect(ctx.gains[2].gain.value).toBeCloseTo(0.3, 5);

    // Persistent continuous + ambience layers were created at unlock.
    expect(ctx.sources.length).toBeGreaterThanOrEqual(16);
    expect(ctx.oscillators.length).toBeGreaterThanOrEqual(17);

    audio.dispose();
    audio.dispose();
    expect(audio.isUnlocked).toBe(false);
    expect(ctx.state).toBe('closed');
    const createdAtDispose = ctx.created;
    expect(() => {
      audio.playCue('pop');
      audio.playMusic();
      audio.update(0.016);
      audio.nextTrack();
    }).not.toThrow();
    expect(ctx.created).toBe(createdAtDispose);
  });

  it('playCue produces synthesized nodes for every AudioCue name', async () => {
    const events = new EventBus();
    const settings = new SettingsStore(null);
    const audio = new AudioSystem(events, settings);
    await audio.unlock();
    const ctx = lastContext!;

    for (const cue of CUE_NAMES) {
      const before = ctx.created;
      audio.playCue(cue, 1);
      expect(ctx.created, `cue ${cue} should create nodes`).toBeGreaterThan(before);
    }
    // Out-of-range intensities are clamped and still safe.
    audio.playCue('land', 99);
    audio.playCue('ui_move', -5);
    audio.playCue('challenge_complete', Number.NaN);
    audio.dispose();
  });

  it('auto-plays one-shots for subscribed events and keeps ui:toast silent', async () => {
    const events = new EventBus();
    const settings = new SettingsStore(null);
    const audio = new AudioSystem(events, settings);
    await audio.unlock();
    const ctx = lastContext!;

    for (const ev of autoSoundEvents()) {
      const before = ctx.created;
      events.emit(ev.type, ev as never);
      expect(ctx.created, `event ${ev.type} should synthesize a one-shot`).toBeGreaterThan(before);
    }

    // ui:toast is intentionally silent.
    const beforeToast = ctx.created;
    events.emit('ui:toast', { type: 'ui:toast', text: 'Nice combo!', tone: 'success' });
    expect(ctx.created).toBe(beforeToast);

    // Pause/resume housekeeping creates no one-shot nodes.
    const beforePause = ctx.created;
    events.emit('game:paused', { type: 'game:paused' });
    events.emit('game:resumed', { type: 'game:resumed' });
    expect(ctx.created).toBe(beforePause);

    // A second pass over a few varied payloads stays safe.
    for (const surface of ['concrete', 'wood', 'metal', 'dirt', 'tile', 'marble', 'plastic', 'coping', 'asphalt', 'brick'] as SurfaceKind[]) {
      events.emit('player:land', { type: 'player:land', impact: 8, clean: false, surface, position: { x: 0, y: 0, z: 0 }, airTime: 0.4, rotationResidual: 0.2 });
      events.emit('grind:start', { type: 'grind:start', targetId: 'r', speed: 10, surface: surface === 'wood' ? 'wood' : surface === 'metal' || surface === 'coping' ? 'metal' : 'concrete', position: { x: 0, y: 0, z: 0 }, trick: 'boardslide' });
    }
    audio.dispose();
  });

  it('hands music to an external mode across unlock and restores only if still playing', async () => {
    const audio = new AudioSystem(new EventBus(), new SettingsStore(null));
    audio.setExternalMusic(true);
    await audio.unlock();
    const ctx = lastContext!;
    const before = ctx.created;
    audio.playMusic();
    audio.setExternalMusic(true);
    expect(audio.isMusicPlaying()).toBe(true);
    expect(ctx.created).toBe(before);
    audio.setExternalMusic(false);
    expect(ctx.created).toBeGreaterThan(before);
    audio.setExternalMusic(true);
    audio.toggleMusic();
    audio.setExternalMusic(false);
    expect(audio.isMusicPlaying()).toBe(false);
    audio.dispose();
  });

  it('starts, crossfades, switches, wraps, pauses and stops music with no timers left behind', async () => {
    const events = new EventBus();
    const settings = new SettingsStore(null);
    const audio = new AudioSystem(events, settings);
    await audio.unlock();
    const ctx = lastContext!;

    expect(audio.isMusicPlaying()).toBe(false);
    expect(audio.getCurrentTrack()?.id).toBe('wax-poetic');

    audio.playMusic();
    expect(audio.isMusicPlaying()).toBe(true);
    const afterPlay = ctx.created;
    expect(afterPlay).toBeGreaterThan(0);
    audio.playMusic(); // idempotent

    // Advance through 2 seconds of audio with update-driven scheduling (also exercises setInterval path).
    for (let i = 0; i < 40; i++) {
      ctx.currentTime += 0.05;
      audio.update(0.05);
    }
    const afterTwoSeconds = ctx.created;
    expect(afterTwoSeconds).toBeGreaterThan(afterPlay + 40);

    // Crossfade to another track while playing.
    audio.selectTrack('saltline');
    expect(audio.getCurrentTrack()?.id).toBe('saltline');
    expect(audio.isMusicPlaying()).toBe(true);
    for (let i = 0; i < 30; i++) {
      ctx.currentTime += 0.08;
      audio.update(0.08);
    }
    const afterSwitch = ctx.created;
    expect(afterSwitch).toBeGreaterThan(afterTwoSeconds + 30);

    // next / previous wrap around the 4 tracks.
    audio.nextTrack();
    expect(audio.getCurrentTrack()?.id).toBe('wax-poetic');
    audio.previousTrack();
    expect(audio.getCurrentTrack()?.id).toBe('saltline');
    audio.previousTrack();
    expect(audio.getCurrentTrack()?.id).toBe('marigold-nights');
    audio.previousTrack();
    expect(audio.getCurrentTrack()?.id).toBe('sidewalk-radio');
    audio.previousTrack();
    expect(audio.getCurrentTrack()?.id).toBe('wax-poetic');
    audio.previousTrack();
    expect(audio.getCurrentTrack()?.id).toBe('saltline');
    // Invalid id is ignored.
    audio.selectTrack('not-a-track');
    expect(audio.getCurrentTrack()?.id).toBe('saltline');
    // Selecting the current track while playing is a no-op.
    const beforeSame = ctx.created;
    ctx.currentTime += 1.0; // let lookahead lapse; a restart would schedule immediately
    audio.selectTrack('saltline');
    expect(ctx.created).toBe(beforeSame);

    // Pause: no new notes are scheduled, clock does not advance playback.
    audio.pauseMusic();
    expect(audio.isMusicPlaying()).toBe(false);
    const beforePaused = ctx.created;
    for (let i = 0; i < 10; i++) {
      ctx.currentTime += 0.1;
      audio.update(0.1);
    }
    expect(ctx.created).toBe(beforePaused);

    // Resume works.
    audio.toggleMusic();
    expect(audio.isMusicPlaying()).toBe(true);
    const beforeResume = ctx.created;
    for (let i = 0; i < 10; i++) {
      ctx.currentTime += 0.1;
      audio.update(0.1);
    }
    expect(ctx.created).toBeGreaterThan(beforeResume);

    // Changing the selection while paused only updates metadata.
    audio.pauseMusic();
    const beforeSelectPaused = ctx.created;
    audio.selectTrack('wax-poetic');
    expect(audio.getCurrentTrack()?.id).toBe('wax-poetic');
    expect(audio.isMusicPlaying()).toBe(false);
    expect(ctx.created).toBe(beforeSelectPaused);

    audio.dispose();
    expect(audio.isMusicPlaying()).toBe(false);
    expect(ctx.state).toBe('closed');
  });

  it('licks a full loop of the shortest track without errors (seamless wrap-around)', async () => {
    const events = new EventBus();
    const settings = new SettingsStore(null);
    const audio = new AudioSystem(events, settings);
    await audio.unlock();
    const ctx = lastContext!;

    audio.selectTrack('marigold-nights');
    audio.playMusic();
    const loopSeconds = getTrackById('marigold-nights')!.info.duration;
    // Step the fake clock in 0.2 s increments through more than one full loop.
    const frames = Math.ceil((loopSeconds + 3) / 0.2);
    const before = ctx.created;
    for (let i = 0; i < frames; i++) {
      ctx.currentTime += 0.2;
      audio.update(0.2);
    }
    expect(ctx.created).toBeGreaterThan(before + 500);
    expect(audio.isMusicPlaying()).toBe(true);
    audio.dispose();
  });

  it('handles listener state + continuous layers and ambience across districts', async () => {
    const events = new EventBus();
    const settings = new SettingsStore(null);
    const audio = new AudioSystem(events, settings);
    // Listener state before unlock is remembered and applied at unlock.
    audio.setListenerState(makeListener({ speed: 7, surface: 'wood', districtId: 'waterfront' }));
    await audio.unlock();
    const ctx = lastContext!;

    const districts: DistrictId[] = ['plaza', 'park', 'industrial', 'downtown', 'waterfront'];
    for (const d of districts) {
      audio.setListenerState(makeListener({ districtId: d, speed: 9, surface: 'marble' }));
      for (let i = 0; i < 4; i++) {
        ctx.currentTime += 0.04;
        audio.update(0.04);
      }
    }
    // Ride through air, grind, slide and bail modes.
    audio.setListenerState(makeListener({ grounded: false, mode: 'air', airTime: 0.8, speed: 12 }));
    ctx.currentTime += 0.05;
    audio.update(0.05);
    audio.setListenerState(makeListener({ grinding: true, grindSurface: 'metal', mode: 'grind', grounded: false, speed: 10 }));
    ctx.currentTime += 0.05;
    audio.update(0.05);
    audio.setListenerState(makeListener({ grinding: true, grindSurface: 'wood', mode: 'grind', grounded: false, speed: 7 }));
    ctx.currentTime += 0.05;
    audio.update(0.05);
    audio.setListenerState(makeListener({ sliding: true, mode: 'ground', speed: 8 }));
    ctx.currentTime += 0.05;
    audio.update(0.05);
    audio.setListenerState(makeListener({ mode: 'bail', grounded: false, speed: 6 }));
    ctx.currentTime += 0.05;
    audio.update(0.05);
    // Null district disables beds safely.
    audio.setListenerState(makeListener({ districtId: null }));
    ctx.currentTime += 0.05;
    audio.update(0.05);
    expect(() => audio.dispose()).not.toThrow();
  });
});

// ===========================================================================
// 4. Direct engine tests (continuous layers, ambience timers, music transport)
// ===========================================================================

describe('SfxEngine continuous layers', () => {
  beforeEach(() => {
    fakeErrors.length = 0;
    lastContext = null;
    installFakeAudio();
  });
  afterEach(() => {
    uninstallFakeAudio();
    expect(fakeErrors).toEqual([]);
  });

  it('drives rolling, wind, grind, slide layers from listener state and ducks when paused', () => {
    const ctx = new FakeAudioContext();
    (ctx as unknown as { destination: FakeDestination }).destination = new FakeDestination();
    const dest = new FakeGain();
    const buffers = createNoiseBuffers(ctx as unknown as BaseAudioContext, createRng(7));
    const sfx = new SfxEngine(ctx as unknown as BaseAudioContext, dest as unknown as AudioNode, buffers, createRng(9));

    // Gain creation order inside SfxEngine.buildContinuous:
    // 0 roll, 1 grit, 2 wind, 3 whistle, 4 metal, 5..7 metal layers, 8 dry, 9..10 dry layers,
    // 11 slide, 12..13 slide layers.
    const gain = (i: number) => ctx.gains[i].gain.value;
    expect(ctx.gains.length).toBeGreaterThanOrEqual(14);

    // Rolling on concrete at speed.
    const state = makeListener({ speed: 9, grounded: true, surface: 'concrete', mode: 'ground', districtId: 'plaza' });
    sfx.setListenerState(state);
    sfx.update(0.05);
    expect(gain(0)).toBeGreaterThan(0.05); // rolling body
    expect(gain(1)).toBeGreaterThan(0); // grit
    expect(gain(2)).toBeGreaterThan(0.05); // wind
    expect(gain(4)).toBe(0); // metal grind silent
    expect(gain(8)).toBe(0); // dry grind silent
    expect(gain(11)).toBe(0); // slide silent

    // Slower speed lowers rolling gain (update same state object in place).
    const fastRoll = gain(0);
    state.speed = 2;
    sfx.update(0.05);
    expect(gain(0)).toBeLessThan(fastRoll);
    expect(gain(0)).toBeGreaterThan(0);

    // Airborne: no wheel rolling, wind grows.
    state.speed = 12;
    state.grounded = false;
    state.mode = 'air';
    state.airTime = 0.9;
    sfx.update(0.05);
    expect(gain(0)).toBe(0);
    expect(gain(2)).toBeGreaterThan(0.12);

    // Metal grind.
    state.grounded = false;
    state.mode = 'grind';
    state.airTime = 0;
    state.grinding = true;
    state.grindSurface = 'metal';
    sfx.update(0.05);
    expect(gain(4)).toBeGreaterThan(0.1);
    expect(gain(8)).toBe(0);
    expect(gain(0)).toBe(0);

    // Concrete / wood dry grind crossfades from metal.
    state.grindSurface = 'wood';
    sfx.update(0.05);
    expect(gain(4)).toBe(0);
    expect(gain(8)).toBeGreaterThan(0.1);

    // Powerslide.
    state.grinding = false;
    state.grindSurface = null;
    state.grounded = true;
    state.mode = 'ground';
    state.sliding = true;
    state.surface = 'concrete';
    sfx.update(0.05);
    expect(gain(8)).toBe(0);
    expect(gain(11)).toBeGreaterThan(0.1);
    expect(gain(0)).toBeGreaterThan(0);

    // Pause ducks all movement layers.
    sfx.setPaused(true);
    sfx.update(0.05);
    expect(gain(0)).toBe(0);
    expect(gain(1)).toBe(0);
    expect(gain(2)).toBe(0);
    expect(gain(11)).toBe(0);
    sfx.setPaused(false);
    sfx.update(0.05);
    expect(gain(0)).toBeGreaterThan(0);

    // Bail silences movement.
    state.mode = 'bail';
    sfx.update(0.05);
    expect(gain(0)).toBe(0);
    expect(gain(2)).toBe(0);
    expect(gain(11)).toBe(0);

    sfx.dispose();
    sfx.dispose();
    sfx.update(0.05);
    sfx.playCue('pop');
  });
});

describe('AmbienceEngine districts & timers', () => {
  beforeEach(() => {
    fakeErrors.length = 0;
    lastContext = null;
    installFakeAudio();
  });
  afterEach(() => {
    uninstallFakeAudio();
    expect(fakeErrors).toEqual([]);
  });

  it('crossfades district mixes and only schedules one-shots while unpaused', () => {
    const ctx = new FakeAudioContext();
    const dest = new FakeGain();
    const buffers = createNoiseBuffers(ctx as unknown as BaseAudioContext, createRng(11));
    const ambience = new AmbienceEngine(ctx as unknown as BaseAudioContext, dest as unknown as AudioNode, buffers, createRng(13));

    expect(ambience.getDistrict()).toBeNull();
    for (const layer of AMBIENCE_LAYERS) expect(ambience.getLayerMix(layer)).toBe(0);

    ambience.setDistrict('waterfront');
    expect(ambience.getDistrict()).toBe('waterfront');
    for (const layer of AMBIENCE_LAYERS) {
      expect(ambience.getLayerMix(layer)).toBeCloseTo(DISTRICT_AMBIENCE_MIX.waterfront[layer], 6);
    }
    expect(ambience.getLayerMix('waves')).toBe(1);
    expect(ambience.getLayerMix('industrial')).toBe(0);

    ambience.setDistrict('industrial');
    expect(ambience.getLayerMix('industrial')).toBe(1);
    expect(ambience.getLayerMix('waves')).toBeCloseTo(0.14, 6);
    expect(ambience.getLayerMix('crowd')).toBe(0);

    ambience.setDistrict('downtown');
    expect(ambience.getLayerMix('traffic')).toBeCloseTo(0.8, 6);
    expect(ambience.getLayerMix('crowd')).toBeCloseTo(0.85, 6);

    // Paused: many update calls must NOT accumulate timers or spawn one-shots.
    const before = ctx.created;
    for (let i = 0; i < 200; i++) ambience.update(0.25, true);
    expect(ctx.created).toBe(before);

    // Unpaused: within ~20 s of simulated time at least one one-shot fires.
    for (let i = 0; i < 80; i++) ambience.update(0.25, false);
    expect(ctx.created).toBeGreaterThan(before);

    // Every district has a sane mix table and at least one one-shot rule.
    for (const id of ['plaza', 'park', 'industrial', 'downtown', 'waterfront'] as DistrictId[]) {
      const mix = DISTRICT_AMBIENCE_MIX[id];
      for (const layer of AMBIENCE_LAYERS) {
        expect(mix[layer]).toBeGreaterThanOrEqual(0);
        expect(mix[layer]).toBeLessThanOrEqual(1);
      }
      expect(Math.max(...AMBIENCE_LAYERS.map((l) => mix[l]))).toBeGreaterThan(0.5);
    }

    // Null district fades everything out and stops timers.
    ambience.setDistrict(null);
    for (const layer of AMBIENCE_LAYERS) expect(ambience.getLayerMix(layer)).toBe(0);
    const afterNull = ctx.created;
    for (let i = 0; i < 200; i++) ambience.update(0.25, false);
    expect(ctx.created).toBe(afterNull);

    ambience.dispose();
    ambience.dispose();
    ambience.update(0.25, false);
  });
});

describe('MusicEngine direct transport & synthesis', () => {
  beforeEach(() => {
    fakeErrors.length = 0;
    lastContext = null;
    installFakeAudio();
  });
  afterEach(() => {
    uninstallFakeAudio();
    expect(fakeErrors).toEqual([]);
  });

  it('synthesizes every track with reverb/delay and supports play/pause/select/next/previous/dispose', () => {
    const ctx = new FakeAudioContext();
    const dest = new FakeGain();
    const buffers = createNoiseBuffers(ctx as unknown as BaseAudioContext, createRng(17));
    const reverb = createReverbBuffer(ctx as unknown as BaseAudioContext, 1.8, 2.6, createRng(19));
    const engine = new MusicEngine(ctx as unknown as BaseAudioContext, dest as unknown as AudioNode, buffers, reverb);

    expect(engine.getTracks()).toHaveLength(4);
    expect(engine.getCurrentTrack().id).toBe('wax-poetic');
    expect(engine.isPlaying()).toBe(false);

    // Playing before any update immediately schedules the first look-ahead steps (step 0 downbeat).
    engine.play();
    expect(engine.isPlaying()).toBe(true);
    expect(ctx.created).toBeGreaterThan(15);
    expect(ctx.oscillators.length).toBeGreaterThan(10);

    // Step through every track for a few seconds each; verify all patches execute cleanly.
    const order = ['wax-poetic', 'sidewalk-radio', 'marigold-nights', 'saltline'];
    let previousCreated = ctx.created;
    for (const id of order) {
      engine.select(id);
      expect(engine.getCurrentTrack().id).toBe(id);
      for (let i = 0; i < 30; i++) {
        ctx.currentTime += 0.1;
        engine.update(0.1);
      }
      expect(ctx.created, `${id} should create voices`).toBeGreaterThan(previousCreated + 30);
      previousCreated = ctx.created;
    }

    // next/previous wrap correctly.
    engine.select('saltline');
    engine.next();
    expect(engine.getCurrentTrack().id).toBe('wax-poetic');
    engine.previous();
    expect(engine.getCurrentTrack().id).toBe('saltline');
    engine.next();
    engine.next();
    expect(engine.getCurrentTrack().id).toBe('sidewalk-radio');
    engine.previous();
    engine.previous();
    engine.previous();
    expect(engine.getCurrentTrack().id).toBe('marigold-nights');
    engine.previous();
    engine.previous();
    engine.previous();
    expect(engine.getCurrentTrack().id).toBe('saltline');
    engine.select('invalid-id');
    expect(engine.getCurrentTrack().id).toBe('saltline');

    // Pause stops scheduling; play resumes.
    ctx.currentTime += 0.5;
    engine.update(0.1);
    engine.pause();
    expect(engine.isPlaying()).toBe(false);
    const beforePaused = ctx.created;
    for (let i = 0; i < 20; i++) {
      ctx.currentTime += 0.1;
      engine.update(0.1);
    }
    expect(ctx.created).toBe(beforePaused);
    engine.toggle();
    expect(engine.isPlaying()).toBe(true);
    for (let i = 0; i < 10; i++) {
      ctx.currentTime += 0.1;
      engine.update(0.1);
    }
    expect(ctx.created).toBeGreaterThan(beforePaused);

    // Throttled timer catch-up: jumping the clock must skip missed steps instead of bursting past-due notes.
    const beforeJump = ctx.created;
    ctx.currentTime += 30;
    engine.update(0.016);
    const burst = ctx.created - beforeJump;
    expect(burst).toBeGreaterThan(0);
    expect(burst).toBeLessThan(80); // only the short look-ahead window is queued

    engine.dispose();
    engine.dispose();
    expect(engine.isPlaying()).toBe(false);
    const afterDispose = ctx.created;
    ctx.currentTime += 5;
    engine.update(0.1);
    engine.play();
    engine.next();
    expect(ctx.created).toBe(afterDispose);
    expect(engine.isPlaying()).toBe(false);
  });
});
