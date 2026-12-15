/**
 * GRIPTAPE — original procedural soundtrack definitions.
 *
 * Every track is a complete multi-bar loop authored on a 16th-note grid
 * (16 steps per 4/4 bar) with drums, bass, chords and a lead/riff part.
 * This module is pure data + pure helpers: no Web Audio types or browser
 * globals are touched, so it can be imported and unit-tested in Node.
 */
import type { AudioTrackInfo } from '../contracts';
import { clamp, noteToMidi } from './synth';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type DrumKind = 'kick' | 'snare' | 'hat' | 'ohat' | 'crash' | 'clap' | 'rim' | 'tom_hi' | 'tom_lo';
export type DrumKitStyle = 'punk' | 'break' | 'lofi' | 'synth';
export type BassTone = 'pick' | 'sub' | 'round' | 'drive';
export type ChordTone = 'power' | 'skank' | 'pad' | 'rhodes';
export type LeadTone = 'overdrive' | 'dub' | 'bell' | 'arp' | 'lead';

export interface DrumEvent {
  step: number;
  kind: DrumKind;
  vel: number;
}

export interface BassEvent {
  step: number;
  midi: number;
  /** Length in 16th-note steps. */
  len: number;
  vel: number;
  tone: BassTone;
}

export interface ChordEvent {
  step: number;
  midis: number[];
  /** Length in 16th-note steps. */
  len: number;
  vel: number;
  tone: ChordTone;
}

export interface LeadEvent {
  step: number;
  midi: number;
  /** Length in 16th-note steps. */
  len: number;
  vel: number;
  tone: LeadTone;
}

export interface TrackPattern {
  drums: DrumEvent[];
  bass: BassEvent[];
  chords: ChordEvent[];
  lead: LeadEvent[];
}

export interface TrackMix {
  drums: number;
  bass: number;
  chords: number;
  lead: number;
  /** Reverb return level (0 disables the convolver for the deck). */
  reverb: number;
  /** Delay return level (0 disables the delay send for the deck). */
  delay: number;
}

export interface MusicTrackDefinition {
  info: AudioTrackInfo;
  bars: number;
  stepsPerBar: number;
  /** Total 16th-note steps in one seamless loop. */
  totalSteps: number;
  /** Swing amount: off-16ths are delayed by `swing * stepDuration`. 0 = straight. */
  swing: number;
  kit: DrumKitStyle;
  /** Optional persistent noise texture (lo-fi vinyl crackle). */
  texture?: 'vinyl';
  mix: TrackMix;
  /** Delay time in 16th-note steps. */
  delaySteps: number;
  delayFeedback: number;
  pattern: TrackPattern;
}

export interface StepBucket {
  drums: DrumEvent[];
  bass: BassEvent[];
  chords: ChordEvent[];
  lead: LeadEvent[];
}

export type StepIndex = StepBucket[];

export const STEP_RESOLUTION = 16;

// ---------------------------------------------------------------------------
// Pure helpers (exported for tests and the scheduler)
// ---------------------------------------------------------------------------

/** Loop length in seconds for `bars` bars of 4/4 at `bpm`. */
export function trackDurationSeconds(bars: number, bpm: number, stepsPerBar = STEP_RESOLUTION): number {
  return (bars * stepsPerBar * 60) / (bpm * 4);
}

/** Seconds per 16th-note step. */
export function stepDuration(track: MusicTrackDefinition): number {
  return 60 / track.info.bpm / 4;
}

/** Extra delay (seconds) applied to a step because of swing. */
export function swingOffset(track: MusicTrackDefinition, step: number): number {
  if (track.swing <= 0) return 0;
  const s = ((step % track.totalSteps) + track.totalSteps) % track.totalSteps;
  return s % 2 === 1 ? track.swing * stepDuration(track) : 0;
}

/** Advances a loop step index by one, wrapping around the loop length. */
export function nextLoopStep(step: number, totalSteps: number): number {
  if (totalSteps <= 0) return 0;
  return (step + 1) % totalSteps;
}

/** Buckets all pattern events by absolute step index for O(1) scheduler lookup. */
export function buildStepIndex(def: MusicTrackDefinition): StepIndex {
  const index: StepIndex = [];
  for (let i = 0; i < def.totalSteps; i++) index.push({ drums: [], bass: [], chords: [], lead: [] });
  for (const ev of def.pattern.drums) {
    const bucket = index[ev.step];
    if (bucket) bucket.drums.push(ev);
  }
  for (const ev of def.pattern.bass) {
    const bucket = index[ev.step];
    if (bucket) bucket.bass.push(ev);
  }
  for (const ev of def.pattern.chords) {
    const bucket = index[ev.step];
    if (bucket) bucket.chords.push(ev);
  }
  for (const ev of def.pattern.lead) {
    const bucket = index[ev.step];
    if (bucket) bucket.lead.push(ev);
  }
  return index;
}

export function getTrackById(id: string): MusicTrackDefinition | null {
  return TRACKS.find((t) => t.info.id === id) ?? null;
}

export function getTrackIndexById(id: string): number {
  return TRACKS.findIndex((t) => t.info.id === id);
}

// ---------------------------------------------------------------------------
// Authoring utilities
// ---------------------------------------------------------------------------

const STEP = STEP_RESOLUTION;
type DrumHit = readonly [kind: DrumKind, step: number, vel: number];
type NoteRow = readonly [step: number, midi: number, len: number, vel?: number];
const n = noteToMidi;

function addDrums(
  out: DrumEvent[],
  bar: number,
  hits: readonly DrumHit[],
  minStep = 0,
  maxStep = STEP,
): void {
  for (const [kind, step, vel] of hits) {
    if (step < minStep || step >= maxStep) continue;
    out.push({ step: bar * STEP + step, kind, vel: clamp(vel, 0.05, 1.2) });
  }
}

function addChord(
  out: ChordEvent[],
  bar: number,
  midis: readonly number[],
  step: number,
  len: number,
  vel: number,
  tone: ChordTone,
): void {
  out.push({ step: bar * STEP + step, midis: [...midis], len, vel: clamp(vel, 0.05, 1.2), tone });
}

function addBass(
  out: BassEvent[],
  bar: number,
  tone: BassTone,
  notes: readonly NoteRow[],
): void {
  for (const [step, midi, len, vel] of notes) {
    out.push({ step: bar * STEP + step, midi, len, vel: clamp(vel ?? 0.8, 0.05, 1.2), tone });
  }
}

function addLead(
  out: LeadEvent[],
  bar: number,
  tone: LeadTone,
  notes: readonly NoteRow[],
): void {
  for (const [step, midi, len, vel] of notes) {
    out.push({ step: bar * STEP + step, midi, len, vel: clamp(vel ?? 0.8, 0.05, 1.2), tone });
  }
}

// ===========================================================================
// 1. "Wax Poetic" — Curb Appeal — Skate Punk — 172 BPM — 32 bars (D major)
// ===========================================================================

function buildWaxPoetic(): TrackPattern {
  const drums: DrumEvent[] = [];
  const bass: BassEvent[] = [];
  const chords: ChordEvent[] = [];
  const lead: LeadEvent[] = [];

  type Sym = 'D' | 'A' | 'Bm' | 'G';
  // A (0-7) | B (8-15) | A (16-23) | C (24-31)
  const prog: Sym[] = [
    'D', 'A', 'Bm', 'G', 'D', 'A', 'G', 'A',
    'Bm', 'G', 'D', 'A', 'Bm', 'G', 'A', 'A',
    'D', 'A', 'Bm', 'G', 'D', 'A', 'G', 'A',
    'G', 'D', 'A', 'Bm', 'G', 'D', 'A', 'A',
  ];
  const power: Record<Sym, readonly number[]> = {
    D: [50, 57, 62],
    A: [45, 52, 57],
    Bm: [47, 54, 59],
    G: [43, 50, 55],
  };
  const bassRoot: Record<Sym, number> = { D: 38, A: 33, Bm: 35, G: 31 };

  const hatsA: DrumHit[] = [
    ['hat', 0, 0.55], ['hat', 2, 0.4], ['hat', 4, 0.52], ['hat', 6, 0.4],
    ['hat', 8, 0.55], ['hat', 10, 0.4], ['hat', 12, 0.52], ['hat', 14, 0.44],
  ];
  const hatsAOpen: DrumHit[] = [
    ['hat', 0, 0.55], ['hat', 2, 0.4], ['hat', 4, 0.52], ['hat', 6, 0.4],
    ['hat', 8, 0.55], ['hat', 10, 0.4], ['hat', 12, 0.52], ['ohat', 14, 0.46],
  ];
  const beatA: DrumHit[] = [
    ['kick', 0, 1.0], ['kick', 6, 0.72], ['kick', 8, 0.92], ['kick', 10, 0.78],
    ['snare', 4, 0.95], ['snare', 12, 1.0],
    ...hatsA,
  ];
  const beatAOpen: DrumHit[] = [
    ['kick', 0, 1.0], ['kick', 6, 0.72], ['kick', 8, 0.92], ['kick', 10, 0.78],
    ['snare', 4, 0.95], ['snare', 12, 1.0],
    ...hatsAOpen,
  ];
  const beatB: DrumHit[] = [
    ['kick', 0, 1.0], ['kick', 6, 0.72], ['kick', 8, 0.92], ['kick', 10, 0.78], ['kick', 14, 0.68],
    ['snare', 4, 0.95], ['snare', 12, 1.0],
    ['hat', 0, 0.55], ['hat', 2, 0.4], ['hat', 4, 0.52], ['ohat', 6, 0.44],
    ['hat', 8, 0.55], ['hat', 10, 0.4], ['hat', 12, 0.52], ['ohat', 14, 0.46],
  ];
  const beatC: DrumHit[] = [
    ['kick', 0, 1.0], ['kick', 3, 0.62], ['kick', 6, 0.75], ['kick', 8, 0.92],
    ['kick', 10, 0.78], ['kick', 12, 0.82],
    ['snare', 4, 0.95], ['snare', 12, 1.0],
    ['hat', 0, 0.55], ['hat', 2, 0.4], ['hat', 4, 0.52], ['ohat', 6, 0.42],
    ['hat', 8, 0.55], ['hat', 10, 0.4], ['hat', 12, 0.52], ['hat', 14, 0.44],
  ];
  const fill: DrumHit[] = [
    ['snare', 12, 0.82], ['snare', 13, 0.58], ['tom_hi', 14, 0.86], ['tom_lo', 15, 0.9],
  ];
  const crashBars = new Set([0, 4, 8, 12, 16, 20, 24, 28]);

  for (let bar = 0; bar < 32; bar++) {
    const isB = bar >= 8 && bar < 16;
    const isC = bar >= 24;
    const isFill = bar % 8 === 7;
    const beat = isC ? beatC : isB ? beatB : bar % 2 === 1 ? beatAOpen : beatA;
    if (isFill) {
      addDrums(drums, bar, beat, 0, 12);
      addDrums(drums, bar, fill);
    } else {
      addDrums(drums, bar, beat);
    }
    if (crashBars.has(bar)) addDrums(drums, bar, [['crash', 0, 0.82]]);

    // Eighth-note power-chord chugs.
    const chordVels = [0.9, 0.62, 0.8, 0.62, 0.9, 0.62, 0.8, 0.7];
    for (let i = 0; i < 8; i++) {
      addChord(chords, bar, power[prog[bar]], i * 2, 1.25, chordVels[i], 'power');
    }

    // Driving pick bass in eighths with fifth / octave pops.
    const root = bassRoot[prog[bar]];
    const bassVels = [0.95, 0.65, 0.8, 0.65, 0.9, 0.65, 0.8, 0.72];
    for (let i = 0; i < 8; i++) {
      let midi = root;
      if (i === 7) midi = root + (isB || isC ? 12 : bar % 2 === 0 ? 7 : 12);
      else if (i === 5 && isC) midi = root + 7;
      bass.push({ step: bar * STEP + i * 2, midi, len: 1.55, vel: bassVels[i], tone: 'pick' });
    }
  }

  // Lead guitar lines (D major). Bars 16-23 repeat bars 0-7.
  const A4 = n('A4'), B4 = n('B4'), Cs5 = n('C#5'), D5 = n('D5'), E5 = n('E5');
  const Fs5 = n('F#5'), G5 = n('G5'), A5 = n('A5'), B5 = n('B5'), Cs6 = n('C#6'), D6 = n('D6');

  const w0 = [
    [0, D5, 2, 0.8], [2, D5, 1, 0.65], [4, E5, 2, 0.75], [6, Fs5, 2, 0.85],
    [8, A5, 3, 0.9], [12, Fs5, 2, 0.75], [14, E5, 2, 0.7],
  ] as const;
  const w1 = [
    [0, E5, 3, 0.8], [4, Cs5, 2, 0.7], [6, E5, 2, 0.8], [8, A5, 4, 0.88],
    [12, A5, 2, 0.78], [14, Fs5, 2, 0.72],
  ] as const;
  const w2 = [
    [0, Fs5, 2, 0.82], [2, Fs5, 1, 0.66], [4, E5, 2, 0.74], [6, D5, 2, 0.76],
    [8, Fs5, 3, 0.84], [12, B5, 2, 0.86], [14, A5, 2, 0.78],
  ] as const;
  const w3 = [
    [0, G5, 3, 0.86], [4, Fs5, 2, 0.76], [6, E5, 2, 0.74], [8, D5, 2, 0.76],
    [10, B4, 2, 0.72], [12, A4, 2, 0.7], [14, B4, 2, 0.72],
  ] as const;
  const w6 = [
    [0, B4, 2, 0.76], [2, D5, 2, 0.78], [4, G5, 3, 0.86], [8, Fs5, 2, 0.78],
    [10, E5, 2, 0.74], [12, D5, 4, 0.8],
  ] as const;
  const w7 = [
    [0, E5, 2, 0.8], [2, Fs5, 2, 0.8], [4, E5, 2, 0.78], [6, Cs5, 2, 0.74],
    [8, A4, 4, 0.8], [12, Cs5, 2, 0.76], [14, E5, 2, 0.8],
  ] as const;

  const b0 = [
    [0, B5, 3, 0.88], [4, A5, 2, 0.8], [6, Fs5, 2, 0.78], [8, D5, 2, 0.76],
    [10, Fs5, 2, 0.8], [12, B5, 4, 0.88],
  ] as const;
  const b1 = [
    [0, A5, 2, 0.82], [2, B5, 2, 0.84], [4, G5, 3, 0.84], [8, D5, 2, 0.76],
    [10, E5, 2, 0.78], [12, Fs5, 2, 0.8], [14, G5, 2, 0.82],
  ] as const;
  const b2 = [
    [0, A5, 4, 0.88], [4, Fs5, 2, 0.78], [6, A5, 2, 0.84], [8, D6, 4, 0.92],
    [12, A5, 2, 0.82], [14, Fs5, 2, 0.78],
  ] as const;
  const b3 = [
    [0, E5, 3, 0.82], [4, Cs5, 2, 0.76], [6, E5, 2, 0.8], [8, A5, 4, 0.88],
    [12, E5, 2, 0.78], [14, Fs5, 2, 0.78], [15, E5, 1, 0.72],
  ] as const;
  const b5 = [
    [0, G5, 2, 0.82], [2, A5, 2, 0.82], [4, B5, 3, 0.86], [8, A5, 2, 0.8],
    [10, G5, 2, 0.78], [12, Fs5, 2, 0.8], [14, G5, 2, 0.8],
  ] as const;
  const b6 = [
    [0, A5, 3, 0.86], [4, E5, 2, 0.78], [6, Cs5, 2, 0.76], [8, E5, 2, 0.8],
    [10, Fs5, 2, 0.8], [12, A5, 4, 0.88],
  ] as const;
  const b7 = [
    [0, A5, 2, 0.84], [2, E5, 2, 0.78], [4, Cs5, 2, 0.76], [6, E5, 2, 0.8],
    [8, A4, 6, 0.8],
  ] as const;

  const c0 = [
    [0, D5, 4, 0.8], [4, G5, 4, 0.86], [8, Fs5, 2, 0.78], [10, E5, 2, 0.76],
    [12, D5, 4, 0.8],
  ] as const;
  const c1 = [
    [0, A4, 4, 0.76], [4, D5, 4, 0.8], [8, Fs5, 2, 0.8], [10, A5, 2, 0.84],
    [12, D6, 4, 0.9],
  ] as const;
  const c2 = [
    [0, E5, 4, 0.82], [4, A5, 4, 0.86], [8, E5, 2, 0.78], [10, Fs5, 2, 0.8],
    [12, E5, 4, 0.8],
  ] as const;
  const c3 = [
    [0, Fs5, 3, 0.84], [4, D5, 2, 0.76], [6, Fs5, 2, 0.8], [8, B5, 4, 0.88],
    [12, A5, 2, 0.82], [14, Fs5, 2, 0.78],
  ] as const;
  const c4 = [
    [0, B4, 2, 0.76], [2, D5, 2, 0.78], [4, G5, 4, 0.86], [8, Fs5, 2, 0.78],
    [10, E5, 2, 0.76], [12, D5, 2, 0.76], [14, B4, 2, 0.74],
  ] as const;
  const c5 = [
    [0, A4, 2, 0.76], [2, D5, 2, 0.78], [4, Fs5, 2, 0.8], [6, A5, 2, 0.84],
    [8, D6, 4, 0.92], [12, A5, 2, 0.84], [14, Fs5, 2, 0.8],
  ] as const;
  const c6 = [
    [0, E5, 2, 0.8], [2, Fs5, 2, 0.8], [4, E5, 2, 0.78], [6, Cs5, 2, 0.76],
    [8, E5, 2, 0.8], [10, A5, 2, 0.86], [12, Cs6, 4, 0.9],
  ] as const;
  const c7 = [
    [0, A5, 2, 0.86], [2, E5, 2, 0.78], [4, Cs5, 2, 0.76], [6, A4, 2, 0.74],
    [8, E5, 2, 0.78], [10, Cs5, 2, 0.76], [12, A4, 3, 0.8],
  ] as const;

  const sectionA: readonly (readonly NoteRow[])[] = [w0, w1, w2, w3, w0, w1, w6, w7];
  const sectionB: readonly (readonly NoteRow[])[] = [b0, b1, b2, b3, b0, b5, b6, b7];
  const sectionC: readonly (readonly NoteRow[])[] = [c0, c1, c2, c3, c4, c5, c6, c7];
  for (let bar = 0; bar < 32; bar++) {
    const phrase = bar < 8 ? sectionA : bar < 16 ? sectionB : bar < 24 ? sectionA : sectionC;
    addLead(lead, bar, 'overdrive', phrase[bar % 8]);
  }

  return { drums, bass, chords, lead };
}

// ===========================================================================
// 2. "Sidewalk Radio 101.3" — 77 Transmissions — Breakbeat — 136 BPM — 32 bars (G minor)
// ===========================================================================

function buildSidewalkRadio(): TrackPattern {
  const drums: DrumEvent[] = [];
  const bass: BassEvent[] = [];
  const chords: ChordEvent[] = [];
  const lead: LeadEvent[] = [];

  type Sym = 'Gm7' | 'Ebmaj7' | 'Cm7' | 'F7' | 'D7';
  const prog: Sym[] = [
    'Gm7', 'Ebmaj7', 'Cm7', 'F7', 'Gm7', 'Ebmaj7', 'Cm7', 'F7',
    'Gm7', 'Ebmaj7', 'Cm7', 'F7', 'Cm7', 'F7', 'Ebmaj7', 'D7',
    'Gm7', 'Ebmaj7', 'Cm7', 'F7', 'Gm7', 'Ebmaj7', 'Cm7', 'F7',
    'Cm7', 'Cm7', 'F7', 'F7', 'Ebmaj7', 'Ebmaj7', 'D7', 'D7',
  ];
  const voicing: Record<Sym, readonly number[]> = {
    Gm7: [55, 58, 62, 65],
    Ebmaj7: [51, 58, 62, 67],
    Cm7: [48, 55, 58, 63],
    F7: [53, 57, 60, 63],
    D7: [50, 54, 57, 60],
  };
  const bassRoot: Record<Sym, number> = { Gm7: 31, Ebmaj7: 27, Cm7: 36, F7: 29, D7: 38 };

  const makeHats = (exclude: readonly number[]): DrumHit[] => {
    const hits: DrumHit[] = [];
    for (let s = 0; s < 16; s++) {
      if (exclude.includes(s)) continue;
      hits.push(['hat', s, s % 4 === 0 ? 0.48 : s % 2 === 0 ? 0.34 : 0.22]);
    }
    return hits;
  };

  const breakA1: DrumHit[] = [
    ['kick', 0, 1.0], ['kick', 2, 0.68], ['kick', 7, 0.6], ['kick', 10, 0.85],
    ['snare', 4, 0.95], ['snare', 12, 1.0], ['snare', 14, 0.26], ['snare', 15, 0.34],
    ...makeHats([6, 14]),
    ['ohat', 6, 0.36], ['ohat', 14, 0.4],
  ];
  const breakA2: DrumHit[] = [
    ['kick', 0, 0.95], ['kick', 3, 0.62], ['kick', 5, 0.78], ['kick', 9, 0.62], ['kick', 11, 0.8],
    ['snare', 4, 0.95], ['snare', 12, 1.0], ['snare', 7, 0.24], ['snare', 10, 0.28],
    ['snare', 14, 0.42], ['snare', 15, 0.48],
    ...makeHats([2, 14]),
    ['ohat', 2, 0.34], ['ohat', 14, 0.38],
  ];
  const breakB1: DrumHit[] = [
    ['kick', 0, 1.0], ['kick', 2, 0.7], ['kick', 6, 0.64], ['kick', 8, 0.8], ['kick', 11, 0.72], ['kick', 14, 0.62],
    ['snare', 4, 0.95], ['snare', 12, 1.0], ['snare', 9, 0.26], ['snare', 15, 0.36],
    ...makeHats([6, 14]),
    ['ohat', 6, 0.38], ['ohat', 14, 0.4],
  ];
  const breakB2: DrumHit[] = [
    ['kick', 0, 0.95], ['kick', 3, 0.6], ['kick', 5, 0.75], ['kick', 7, 0.58], ['kick', 10, 0.82], ['kick', 13, 0.6],
    ['snare', 4, 0.95], ['snare', 12, 1.0], ['snare', 9, 0.24], ['snare', 14, 0.38], ['snare', 15, 0.52],
    ...makeHats([2, 14]),
    ['ohat', 2, 0.34], ['ohat', 14, 0.38],
  ];
  const rollFill: DrumHit[] = [
    ['snare', 12, 0.86], ['snare', 13, 0.55], ['snare', 14, 0.68], ['snare', 15, 0.82],
  ];

  for (let bar = 0; bar < 32; bar++) {
    const section = Math.floor(bar / 8);
    const isFill = bar % 8 === 7;
    const mainSection = section === 0 || section === 2;
    const beat = mainSection ? (bar % 2 === 0 ? breakA1 : breakA2) : bar % 2 === 0 ? breakB1 : breakB2;
    if (isFill) {
      addDrums(drums, bar, beat, 0, 12);
      addDrums(drums, bar, rollFill);
    } else {
      addDrums(drums, bar, beat);
    }
    if (bar % 8 === 0 || bar === 28) addDrums(drums, bar, [['crash', 0, 0.78]]);
    if (!mainSection) addDrums(drums, bar, [['clap', 4, 0.5], ['clap', 12, 0.58]]);

    // Sub bass with syncopated push.
    const root = bassRoot[prog[bar]];
    const pattern: NoteRow[] =
      bar % 2 === 0
        ? [[0, root, 4, 0.95], [6, root, 1.5, 0.6], [8, root, 3, 0.85], [12, root, 2.5, 0.8], [14, root + 7, 2, 0.66]]
        : [[0, root, 3.5, 0.95], [4, root, 2, 0.7], [7, root, 1.5, 0.62], [10, root + 7, 3, 0.82], [14, root + 12, 2, 0.7]];
    addBass(bass, bar, 'sub', pattern);

    // Warm pad + dubby organ skanks.
    const notes = voicing[prog[bar]];
    addChord(chords, bar, notes, 0, 15.2, 0.42, 'pad');
    const skankSteps = section === 3 && bar < 28 ? [6, 14] : [2, 6, 10, 14];
    for (const s of skankSteps) {
      addChord(chords, bar, notes, s, 1.15, s === 6 || s === 14 ? 0.64 : 0.56, 'skank');
    }
  }

  // Pirate-radio lead motifs (G minor / Dorian color).
  const G4 = n('G4'), A4 = n('A4'), Bb4 = n('Bb4'), C5 = n('C5'), D5 = n('D5'), Eb5 = n('Eb5');
  const F5 = n('F5'), Fs5 = n('F#5'), G5 = n('G5'), A5 = n('A5'), Bb5 = n('Bb5'), C6 = n('C6'), D6 = n('D6');

  const s0 = [
    [2, G4, 2, 0.8], [4, Bb4, 1, 0.7], [6, D5, 2, 0.85], [10, C5, 1, 0.65],
    [12, Bb4, 2, 0.76], [14, G4, 2, 0.66],
  ] as const;
  const s1 = [
    [0, Bb4, 3, 0.8], [4, G4, 2, 0.66], [8, Eb5, 2, 0.85], [10, D5, 2, 0.76], [12, Bb4, 4, 0.72],
  ] as const;
  const s2 = [
    [2, C5, 2, 0.8], [4, Eb5, 2, 0.8], [6, G5, 3, 0.9], [10, F5, 2, 0.76],
    [12, Eb5, 2, 0.76], [14, C5, 2, 0.7],
  ] as const;
  const s3 = [
    [0, D5, 2, 0.8], [2, C5, 1, 0.66], [4, A4, 2, 0.76], [6, C5, 2, 0.76], [8, D5, 2, 0.8],
    [10, F5, 2, 0.85], [12, Eb5, 3, 0.82], [15, C5, 1, 0.62],
  ] as const;
  const s4 = [
    [0, G5, 3, 0.86], [4, F5, 1, 0.68], [6, D5, 2, 0.78], [8, Bb4, 2, 0.74],
    [10, C5, 2, 0.76], [12, D5, 3, 0.82], [15, F5, 1, 0.7],
  ] as const;
  const s5 = [
    [0, Eb5, 2, 0.82], [2, D5, 2, 0.74], [4, Bb4, 3, 0.78], [8, G4, 2, 0.7],
    [10, Bb4, 2, 0.74], [12, Eb5, 2, 0.82], [14, F5, 2, 0.8],
  ] as const;
  const s6 = [
    [0, G5, 2, 0.88], [2, F5, 2, 0.78], [4, Eb5, 2, 0.8], [6, C5, 2, 0.74], [8, Eb5, 2, 0.8],
    [10, G5, 2, 0.86], [12, Bb5, 3, 0.9], [15, G5, 1, 0.76],
  ] as const;
  const s7 = [
    [0, F5, 2, 0.84], [2, Eb5, 2, 0.76], [4, C5, 2, 0.76], [6, A4, 2, 0.74], [8, D5, 2, 0.78],
    [10, F5, 2, 0.82], [12, A5, 2, 0.86], [14, G5, 2, 0.8],
  ] as const;

  const t0 = [
    [0, G5, 2, 0.85], [2, F5, 2, 0.7], [4, D5, 2, 0.8], [6, F5, 2, 0.76], [8, G5, 3, 0.9],
    [12, Bb5, 3, 0.9], [15, G5, 1, 0.72],
  ] as const;
  const t1 = [
    [0, G5, 2, 0.82], [2, F5, 2, 0.72], [4, Eb5, 3, 0.8], [8, D5, 2, 0.76],
    [10, Eb5, 2, 0.78], [12, G5, 4, 0.86],
  ] as const;
  const t2 = [
    [0, Eb5, 2, 0.8], [2, D5, 1, 0.66], [4, C5, 2, 0.76], [6, Eb5, 2, 0.8], [8, G5, 2, 0.86],
    [10, Bb5, 2, 0.9], [12, C6, 3, 0.94], [15, Bb5, 1, 0.76],
  ] as const;
  const t3 = [
    [0, A5, 2, 0.86], [2, G5, 2, 0.76], [4, F5, 2, 0.8], [6, Eb5, 2, 0.76], [8, F5, 2, 0.8],
    [10, A5, 2, 0.86], [12, C6, 4, 0.9],
  ] as const;
  const t4 = [
    [0, Bb5, 2, 0.86], [2, G5, 2, 0.76], [4, Eb5, 2, 0.8], [6, G5, 2, 0.76], [8, Bb5, 2, 0.86],
    [10, C6, 2, 0.9], [12, G5, 4, 0.8],
  ] as const;
  const t5 = [
    [0, A5, 2, 0.82], [2, C6, 2, 0.86], [4, A5, 2, 0.8], [6, F5, 2, 0.76], [8, Eb5, 2, 0.76],
    [10, F5, 2, 0.8], [12, A5, 2, 0.82], [14, G5, 2, 0.76],
  ] as const;
  const t6 = [
    [0, Bb5, 3, 0.86], [4, G5, 2, 0.76], [6, Bb5, 2, 0.82], [8, G5, 2, 0.8],
    [10, Bb5, 2, 0.84], [12, G5, 4, 0.8],
  ] as const;
  const t7 = [
    [0, Fs5, 2, 0.86], [2, A5, 2, 0.8], [4, C6, 2, 0.9], [6, A5, 2, 0.8], [8, Fs5, 2, 0.8],
    [10, D5, 2, 0.76], [12, A5, 3, 0.86], [15, C6, 1, 0.8],
  ] as const;

  const u0 = [
    [0, C5, 2, 0.78], [6, Eb5, 2, 0.8], [10, G5, 3, 0.86], [14, C5, 2, 0.7],
  ] as const;
  const u1 = [
    [2, C5, 2, 0.74], [6, Eb5, 2, 0.78], [10, G5, 2, 0.82], [12, Bb5, 3, 0.86],
  ] as const;
  const u2 = [
    [0, A4, 2, 0.76], [4, C5, 2, 0.76], [8, F5, 3, 0.82], [12, Eb5, 2, 0.76],
  ] as const;
  const u3 = [
    [0, D5, 2, 0.78], [4, C5, 2, 0.74], [8, A5, 3, 0.86], [12, F5, 2, 0.78],
  ] as const;
  const u4 = [
    [0, Bb4, 2, 0.76], [4, Eb5, 2, 0.8], [8, G5, 4, 0.86], [14, Bb5, 2, 0.82],
  ] as const;
  const u5 = [
    [0, G5, 2, 0.82], [4, Bb5, 2, 0.86], [8, Bb5, 4, 0.82], [12, G5, 2, 0.78], [14, Eb5, 2, 0.72],
  ] as const;
  const u6 = [
    [0, D5, 2, 0.8], [2, Fs5, 2, 0.82], [4, A5, 2, 0.84], [6, C6, 2, 0.88], [8, A5, 2, 0.82],
    [10, C6, 2, 0.86], [12, D6, 3, 0.92], [15, C6, 1, 0.82],
  ] as const;
  const u7 = [
    [0, A5, 2, 0.86], [2, Fs5, 2, 0.78], [4, D5, 2, 0.76], [6, A4, 2, 0.74], [8, D5, 2, 0.76],
    [10, Fs5, 2, 0.8], [12, A5, 3, 0.86],
  ] as const;

  const sA: readonly (readonly NoteRow[])[] = [s0, s1, s2, s3, s4, s5, s6, s7];
  const sB: readonly (readonly NoteRow[])[] = [t0, t1, t2, t3, t4, t5, t6, t7];
  const sC: readonly (readonly NoteRow[])[] = [u0, u1, u2, u3, u4, u5, u6, u7];
  for (let bar = 0; bar < 32; bar++) {
    const phrase = bar < 8 ? sA : bar < 16 ? sB : bar < 24 ? sA : sC;
    addLead(lead, bar, 'dub', phrase[bar % 8]);
  }

  return { drums, bass, chords, lead };
}

// ===========================================================================
// 3. "Marigold Nights" — Poe & Co. — Lo-fi Hip-Hop — 86 BPM — 16 bars (Eb major)
// ===========================================================================

function buildMarigoldNights(): TrackPattern {
  const drums: DrumEvent[] = [];
  const bass: BassEvent[] = [];
  const chords: ChordEvent[] = [];
  const lead: LeadEvent[] = [];

  type Sym = 'Ebmaj9' | 'Cm9' | 'Fm9' | 'Bb9' | 'Abmaj9' | 'Gm7';
  const prog: Sym[] = [
    'Ebmaj9', 'Cm9', 'Fm9', 'Bb9', 'Abmaj9', 'Gm7', 'Fm9', 'Bb9',
    'Ebmaj9', 'Cm9', 'Fm9', 'Bb9', 'Abmaj9', 'Gm7', 'Fm9', 'Bb9',
  ];
  const voicing: Record<Sym, readonly number[]> = {
    Ebmaj9: [51, 58, 62, 67, 75],
    Cm9: [48, 51, 55, 58, 62],
    Fm9: [53, 56, 60, 63, 67],
    Bb9: [58, 62, 65, 68, 72],
    Abmaj9: [56, 60, 63, 67, 70],
    Gm7: [55, 58, 62, 65],
  };
  const bassRoot: Record<Sym, number> = {
    Ebmaj9: 39, Cm9: 36, Fm9: 41, Bb9: 34, Abmaj9: 32, Gm7: 31,
  };

  // Swung 16th ghost hats (steps 3/7/11/15) land late via the track's 0.2 swing.
  const lofiA1: DrumHit[] = [
    ['kick', 0, 0.95], ['kick', 7, 0.62], ['kick', 10, 0.8],
    ['snare', 4, 0.82], ['snare', 12, 0.9], ['snare', 15, 0.22],
    ['rim', 9, 0.22],
    ['hat', 0, 0.46], ['hat', 2, 0.28], ['hat', 3, 0.16], ['hat', 4, 0.42], ['hat', 6, 0.26],
    ['hat', 7, 0.17], ['hat', 8, 0.44], ['hat', 10, 0.28], ['hat', 11, 0.18], ['hat', 12, 0.42],
    ['hat', 14, 0.3], ['hat', 15, 0.16],
  ];
  const lofiA2: DrumHit[] = [
    ['kick', 0, 0.95], ['kick', 3, 0.52], ['kick', 10, 0.8], ['kick', 11, 0.46],
    ['snare', 4, 0.82], ['snare', 12, 0.9], ['snare', 14, 0.24],
    ['hat', 0, 0.46], ['hat', 2, 0.28], ['hat', 3, 0.16], ['hat', 4, 0.42], ['hat', 6, 0.26],
    ['hat', 7, 0.17], ['hat', 8, 0.44], ['hat', 10, 0.28], ['hat', 11, 0.18], ['hat', 12, 0.42],
    ['hat', 14, 0.3], ['hat', 15, 0.18],
  ];
  const lofiB1: DrumHit[] = [
    ['kick', 0, 0.95], ['kick', 6, 0.6], ['kick', 10, 0.82],
    ['snare', 4, 0.82], ['snare', 12, 0.9], ['snare', 15, 0.22],
    ['hat', 0, 0.46], ['hat', 2, 0.28], ['hat', 4, 0.42], ['hat', 6, 0.26], ['hat', 7, 0.16],
    ['hat', 8, 0.44], ['hat', 10, 0.28], ['hat', 11, 0.17], ['hat', 12, 0.42], ['hat', 13, 0.2],
    ['hat', 14, 0.3], ['hat', 15, 0.17],
  ];
  const lofiB2: DrumHit[] = [
    ['kick', 0, 0.95], ['kick', 7, 0.6], ['kick', 10, 0.8], ['kick', 13, 0.5],
    ['snare', 4, 0.82], ['snare', 12, 0.9], ['snare', 14, 0.24],
    ['hat', 0, 0.46], ['hat', 2, 0.28], ['hat', 3, 0.16], ['hat', 4, 0.42], ['hat', 6, 0.26],
    ['hat', 8, 0.44], ['hat', 10, 0.28], ['hat', 11, 0.17], ['hat', 12, 0.42], ['hat', 13, 0.2],
    ['hat', 14, 0.3], ['hat', 15, 0.18],
  ];
  const softFill: DrumHit[] = [
    ['snare', 12, 0.86], ['snare', 13, 0.34], ['snare', 14, 0.46], ['tom_lo', 15, 0.46],
  ];

  for (let bar = 0; bar < 16; bar++) {
    const secondHalf = bar >= 8;
    const isFill = bar === 7 || bar === 15;
    const beat = secondHalf ? (bar % 2 === 0 ? lofiB1 : lofiB2) : bar % 2 === 0 ? lofiA1 : lofiA2;
    if (isFill) {
      addDrums(drums, bar, beat, 0, 12);
      addDrums(drums, bar, softFill);
    } else {
      addDrums(drums, bar, beat);
    }
    if (bar === 0 || bar === 8) addDrums(drums, bar, [['crash', 0, 0.44]]);

    // Round sub bass.
    const root = bassRoot[prog[bar]];
    const pattern: NoteRow[] =
      bar % 2 === 0
        ? [[0, root, 4.5, 0.92], [7, root, 1.8, 0.68], [10, root + 7, 3.5, 0.8]]
        : [[0, root, 3.5, 0.9], [4, root, 1.5, 0.62], [7, root + 12, 1.8, 0.72], [10, root + 7, 2.5, 0.8], [14, root, 2, 0.7]];
    addBass(bass, bar, 'round', pattern);

    // Warm electric keys with a syncopated push late in each phrase.
    const notes = voicing[prog[bar]];
    addChord(chords, bar, notes, 0, 7, 0.82, 'rhodes');
    addChord(chords, bar, notes, 10, 5, 0.6, 'rhodes');
    if (bar % 4 >= 2) addChord(chords, bar, notes, 6, 3, 0.42, 'rhodes');
  }

  const Ab4 = n('Ab4'), Bb4 = n('Bb4'), C5 = n('C5'), D5 = n('D5'), Eb5 = n('Eb5');
  const F5 = n('F5'), G4 = n('G4'), G5 = n('G5');

  const m0 = [
    [2, Bb4, 2, 0.75], [4, D5, 2, 0.7], [8, Eb5, 3, 0.8], [12, D5, 2, 0.66], [14, Bb4, 2, 0.64],
  ] as const;
  const m1 = [
    [0, C5, 3, 0.76], [4, Eb5, 2, 0.7], [6, D5, 2, 0.7], [8, C5, 4, 0.75], [14, Bb4, 2, 0.6],
  ] as const;
  const m2 = [
    [2, G4, 2, 0.7], [4, Bb4, 2, 0.7], [8, C5, 2, 0.74], [10, Eb5, 2, 0.76],
    [12, F5, 3, 0.8], [15, Eb5, 1, 0.64],
  ] as const;
  const m3 = [
    [0, D5, 3, 0.76], [4, C5, 2, 0.66], [6, Bb4, 2, 0.7], [8, C5, 2, 0.7],
    [10, D5, 2, 0.72], [12, Bb4, 4, 0.7],
  ] as const;
  const m4 = [
    [0, C5, 2, 0.75], [2, Eb5, 2, 0.72], [4, G5, 3, 0.8], [8, F5, 2, 0.72],
    [10, Eb5, 2, 0.7], [12, C5, 4, 0.7],
  ] as const;
  const m5 = [
    [0, D5, 2, 0.72], [2, Bb4, 2, 0.66], [4, D5, 2, 0.72], [6, F5, 2, 0.76],
    [8, G5, 3, 0.8], [12, F5, 2, 0.7], [14, D5, 2, 0.64],
  ] as const;
  const m6 = [
    [0, C5, 3, 0.76], [4, Ab4, 2, 0.66], [6, C5, 2, 0.72], [8, Eb5, 2, 0.76],
    [10, F5, 2, 0.76], [12, Eb5, 2, 0.7], [14, C5, 2, 0.64],
  ] as const;
  const m7 = [
    [0, Bb4, 2, 0.7], [2, D5, 2, 0.72], [4, F5, 3, 0.78], [8, Eb5, 2, 0.7],
    [10, D5, 2, 0.7], [12, Bb4, 3, 0.7], [15, C5, 1, 0.62],
  ] as const;
  const m14 = [
    [0, C5, 2, 0.72], [4, Eb5, 2, 0.72], [8, C5, 5, 0.7],
  ] as const;
  const m15 = [
    [0, D5, 2, 0.72], [2, F5, 2, 0.72], [4, D5, 2, 0.68], [6, Bb4, 2, 0.66], [12, C5, 2, 0.6],
  ] as const;

  const phraseBars: readonly (readonly NoteRow[])[] = [
    m0, m1, m2, m3, m4, m5, m6, m7,
    m0, m1, m2, m3, m4, m5, m14, m15,
  ];
  for (let bar = 0; bar < 16; bar++) {
    addLead(lead, bar, 'bell', phraseBars[bar]);
  }

  return { drums, bass, chords, lead };
}

// ===========================================================================
// 4. "Saltline" — Low Tide Wheels — Alt / Synth Rock — 118 BPM — 32 bars (A minor)
// ===========================================================================

function buildSaltline(): TrackPattern {
  const drums: DrumEvent[] = [];
  const bass: BassEvent[] = [];
  const chords: ChordEvent[] = [];
  const lead: LeadEvent[] = [];

  type Sym = 'Am' | 'F' | 'C' | 'G';
  const prog: Sym[] = [
    'Am', 'F', 'C', 'G', 'Am', 'F', 'C', 'G',
    'F', 'G', 'Am', 'Am', 'F', 'G', 'C', 'C',
    'Am', 'F', 'C', 'G', 'Am', 'F', 'G', 'G',
    'F', 'G', 'Am', 'C', 'F', 'G', 'Am', 'G',
  ];
  const padVoicing: Record<Sym, readonly number[]> = {
    Am: [57, 60, 64, 69],
    F: [53, 57, 60, 65],
    C: [48, 55, 60, 64],
    G: [55, 59, 62, 67],
  };
  const arpTones: Record<Sym, readonly [number, number, number, number]> = {
    Am: [69, 72, 76, 81],
    F: [65, 69, 72, 77],
    C: [60, 67, 72, 76],
    G: [67, 71, 74, 79],
  };
  const bassRoot: Record<Sym, number> = { Am: 33, F: 29, C: 36, G: 31 };

  const verseBeat: DrumHit[] = [
    ['kick', 0, 1.0], ['kick', 6, 0.68], ['kick', 8, 0.9], ['kick', 10, 0.76],
    ['snare', 4, 0.9], ['snare', 12, 0.98],
    ['hat', 0, 0.5], ['hat', 2, 0.34], ['hat', 4, 0.46], ['hat', 6, 0.34],
    ['hat', 8, 0.5], ['hat', 10, 0.34], ['hat', 12, 0.46], ['hat', 14, 0.4],
  ];
  const chorusBeat: DrumHit[] = [
    ['kick', 0, 1.0], ['kick', 4, 0.8], ['kick', 8, 0.92], ['kick', 10, 0.78], ['kick', 12, 0.84],
    ['snare', 4, 0.95], ['snare', 12, 1.0],
    ['hat', 0, 0.5], ['hat', 1, 0.24], ['hat', 2, 0.38], ['hat', 3, 0.24],
    ['hat', 4, 0.48], ['hat', 5, 0.24], ['ohat', 6, 0.36], ['hat', 7, 0.24],
    ['hat', 8, 0.5], ['hat', 9, 0.24], ['hat', 10, 0.38], ['hat', 11, 0.24],
    ['hat', 12, 0.48], ['hat', 13, 0.24], ['ohat', 14, 0.34], ['hat', 15, 0.26],
  ];
  const fill: DrumHit[] = [
    ['snare', 12, 0.84], ['snare', 13, 0.56], ['tom_hi', 14, 0.86], ['tom_lo', 15, 0.9],
  ];
  const crashBars = new Map<number, number>([
    [0, 0.52], [8, 0.86], [16, 0.52], [24, 0.86], [28, 0.86],
  ]);

  const arp8 = [0, 1, 2, 3, 2, 1, 2, 3];
  const arp8Vel = [0.5, 0.36, 0.44, 0.36, 0.5, 0.36, 0.44, 0.38];
  const arp16 = [0, 1, 2, 3, 1, 2, 3, 2, 0, 1, 2, 3, 2, 1, 2, 1];

  for (let bar = 0; bar < 32; bar++) {
    const isChorus = (bar >= 8 && bar < 16) || bar >= 24;
    const isFill = bar === 7 || bar === 15 || bar === 23 || bar === 31;
    const beat = isChorus ? chorusBeat : verseBeat;
    if (isFill) {
      addDrums(drums, bar, beat, 0, 12);
      addDrums(drums, bar, fill);
    } else {
      addDrums(drums, bar, beat);
    }
    const crashVel = crashBars.get(bar);
    if (crashVel !== undefined) addDrums(drums, bar, [['crash', 0, crashVel]]);

    // Driving eighth-note bass with octave lifts in the chorus.
    const root = bassRoot[prog[bar]];
    const vels = [0.94, 0.66, 0.8, 0.66, 0.92, 0.66, 0.8, 0.72];
    for (let i = 0; i < 8; i++) {
      let midi = root;
      if (isChorus && (i === 3 || i === 7)) midi = root + 12;
      else if (!isChorus && i === 7) midi = root + 7;
      bass.push({ step: bar * STEP + i * 2, midi, len: 1.6, vel: vels[i], tone: 'drive' });
    }

    // Sustained pad + arpeggio.
    addChord(chords, bar, padVoicing[prog[bar]], 0, 15.6, isChorus ? 0.62 : 0.48, 'pad');
    const tones = arpTones[prog[bar]];
    if (isChorus) {
      for (let i = 0; i < 16; i++) {
        lead.push({
          step: bar * STEP + i,
          midi: tones[arp16[i]],
          len: 0.9,
          vel: i % 2 === 0 ? 0.52 : 0.34,
          tone: 'arp',
        });
      }
    } else {
      for (let i = 0; i < 8; i++) {
        lead.push({
          step: bar * STEP + i * 2,
          midi: tones[arp8[i]],
          len: 1.0,
          vel: arp8Vel[i] * 0.82,
          tone: 'arp',
        });
      }
    }
  }

  const G4 = n('G4'), A4 = n('A4'), B4 = n('B4'), C5 = n('C5'), D5 = n('D5'), E5 = n('E5');
  const F5 = n('F5'), G5 = n('G5'), A5 = n('A5'), B5 = n('B5'), C6 = n('C6');

  const v0 = [
    [0, E5, 4, 0.66], [6, C5, 2, 0.6], [8, A4, 4, 0.62], [14, C5, 2, 0.6],
  ] as const;
  const v1 = [
    [0, A4, 4, 0.62], [6, C5, 2, 0.6], [8, F5, 4, 0.68], [14, E5, 2, 0.6],
  ] as const;
  const v2 = [
    [0, G4, 4, 0.62], [6, C5, 2, 0.6], [8, E5, 4, 0.66], [14, D5, 2, 0.6],
  ] as const;
  const v3 = [
    [0, D5, 3, 0.66], [4, B4, 2, 0.6], [6, D5, 2, 0.62], [8, G5, 3, 0.7],
    [12, D5, 2, 0.6], [14, B4, 2, 0.6],
  ] as const;
  const v4 = [
    [0, E5, 4, 0.66], [6, A5, 2, 0.68], [8, G5, 2, 0.64], [10, E5, 2, 0.62], [12, C5, 4, 0.62],
  ] as const;
  const v5 = [
    [0, A4, 4, 0.62], [6, C5, 2, 0.6], [8, F5, 2, 0.66], [10, A5, 2, 0.7],
    [12, G5, 2, 0.64], [14, F5, 2, 0.62],
  ] as const;
  const v6 = [
    [0, E5, 4, 0.66], [6, G5, 2, 0.68], [8, E5, 2, 0.64], [10, C5, 2, 0.6],
    [12, D5, 2, 0.62], [14, E5, 2, 0.64],
  ] as const;
  const v7 = [
    [0, D5, 2, 0.66], [2, B4, 2, 0.6], [4, D5, 2, 0.62], [6, G5, 2, 0.68], [12, A4, 2, 0.6], [14, B4, 2, 0.62],
  ] as const;
  const v6b = [
    [0, B4, 2, 0.62], [2, D5, 2, 0.64], [4, G5, 3, 0.7], [8, D5, 2, 0.64],
    [10, B4, 2, 0.6], [12, D5, 2, 0.62], [14, G5, 2, 0.68],
  ] as const;
  const v7b = [
    [0, G5, 3, 0.7], [4, D5, 2, 0.62], [6, B4, 2, 0.6], [12, D5, 2, 0.62], [14, E5, 2, 0.66],
  ] as const;

  const c0 = [
    [0, A4, 4, 0.8], [4, C5, 2, 0.75], [6, F5, 2, 0.85], [8, E5, 2, 0.8],
    [10, C5, 2, 0.75], [12, A4, 4, 0.75],
  ] as const;
  const c1 = [
    [0, B4, 4, 0.8], [4, D5, 2, 0.75], [6, G5, 2, 0.85], [8, F5, 2, 0.8],
    [10, D5, 2, 0.75], [12, B4, 4, 0.75],
  ] as const;
  const c2 = [
    [0, C5, 3, 0.82], [4, E5, 2, 0.8], [6, A5, 3, 0.9], [10, G5, 2, 0.8],
    [12, E5, 2, 0.78], [14, C5, 2, 0.72],
  ] as const;
  const c3 = [
    [0, A4, 2, 0.75], [2, C5, 2, 0.75], [4, E5, 3, 0.85], [8, D5, 2, 0.75],
    [10, C5, 2, 0.75], [12, A4, 4, 0.75],
  ] as const;
  const c3c = [
    [0, E5, 3, 0.82], [4, G5, 2, 0.8], [6, C6, 3, 0.9], [10, G5, 2, 0.8],
    [12, E5, 2, 0.78], [14, C5, 2, 0.72],
  ] as const;
  const c4 = [
    [0, A4, 4, 0.8], [4, C5, 2, 0.75], [6, F5, 2, 0.85], [8, A5, 4, 0.9],
    [12, G5, 2, 0.8], [14, F5, 2, 0.78],
  ] as const;
  const c5 = [
    [0, G5, 3, 0.85], [4, D5, 2, 0.75], [6, G5, 2, 0.82], [8, B5, 4, 0.9],
    [12, A5, 2, 0.82], [14, G5, 2, 0.78],
  ] as const;
  const c6 = [
    [0, E5, 3, 0.82], [4, G5, 2, 0.82], [6, C6, 4, 0.92], [10, G5, 2, 0.78],
    [12, E5, 2, 0.75], [14, D5, 2, 0.72],
  ] as const;
  const c7 = [
    [0, C5, 4, 0.8], [4, E5, 2, 0.78], [6, G5, 2, 0.82], [8, E5, 4, 0.8],
  ] as const;
  const o2 = [
    [0, A5, 4, 0.88], [4, E5, 2, 0.78], [6, C5, 2, 0.75], [8, E5, 2, 0.8],
    [10, A5, 2, 0.85], [12, C6, 4, 0.92],
  ] as const;
  const o3 = [
    [0, B5, 2, 0.85], [2, G5, 2, 0.78], [4, D5, 2, 0.75], [6, B4, 2, 0.75],
    [8, G4, 2, 0.72], [10, A4, 2, 0.72], [12, B4, 2, 0.75], [14, D5, 2, 0.78],
  ] as const;

  const verseA: readonly (readonly NoteRow[])[] = [v0, v1, v2, v3, v4, v5, v6, v7];
  const verseB: readonly (readonly NoteRow[])[] = [v0, v1, v2, v3, v4, v5, v6b, v7b];
  const chorusA: readonly (readonly NoteRow[])[] = [c0, c1, c2, c3, c4, c5, c6, c7];
  const chorusB: readonly (readonly NoteRow[])[] = [c0, c1, c2, c3c, c4, c5, o2, o3];
  for (let bar = 0; bar < 32; bar++) {
    const phrase = bar < 8 ? verseA : bar < 16 ? chorusA : bar < 24 ? verseB : chorusB;
    addLead(lead, bar, 'lead', phrase[bar % 8]);
  }

  return { drums, bass, chords, lead };
}

// ===========================================================================
// Track registry
// ===========================================================================

function makeTrack(
  meta: Omit<AudioTrackInfo, 'duration'>,
  bars: number,
  opts: Omit<MusicTrackDefinition, 'info' | 'bars' | 'stepsPerBar' | 'totalSteps' | 'pattern'>,
  pattern: TrackPattern,
): MusicTrackDefinition {
  const duration = Math.round(trackDurationSeconds(bars, meta.bpm) * 100) / 100;
  return {
    info: { ...meta, duration },
    bars,
    stepsPerBar: STEP_RESOLUTION,
    totalSteps: bars * STEP_RESOLUTION,
    pattern,
    ...opts,
  };
}

export const TRACKS: readonly MusicTrackDefinition[] = [
  makeTrack(
    {
      id: 'wax-poetic',
      title: 'Wax Poetic',
      artist: 'Curb Appeal',
      genre: 'Skate Punk',
      bpm: 172,
      description:
        'Fast, sun-bleached skate punk: driving drums, overdriven pick bass, buzzsaw power chords and a hook that never sits still.',
    },
    32,
    {
      swing: 0,
      kit: 'punk',
      mix: { drums: 0.95, bass: 0.78, chords: 0.5, lead: 0.62, reverb: 0.12, delay: 0.05 },
      delaySteps: 2,
      delayFeedback: 0.18,
    },
    buildWaxPoetic(),
  ),
  makeTrack(
    {
      id: 'sidewalk-radio',
      title: 'Sidewalk Radio 101.3',
      artist: '77 Transmissions',
      genre: 'Breakbeat',
      bpm: 136,
      description:
        'Chopped-up breakbeats, dubby organ stabs, sub bass and a pirate-radio synth lead drifting across the dial.',
    },
    32,
    {
      swing: 0.05,
      kit: 'break',
      mix: { drums: 0.95, bass: 0.86, chords: 0.62, lead: 0.56, reverb: 0.2, delay: 0.26 },
      delaySteps: 3,
      delayFeedback: 0.3,
    },
    buildSidewalkRadio(),
  ),
  makeTrack(
    {
      id: 'marigold-nights',
      title: 'Marigold Nights',
      artist: 'Poe & Co.',
      genre: 'Lo-fi Hip-Hop',
      bpm: 86,
      description:
        'Dusty swung drums, warm electric keys, round sub bass and a mellow bell motif for golden-hour cruising down Marigold Street.',
    },
    16,
    {
      swing: 0.2,
      kit: 'lofi',
      texture: 'vinyl',
      mix: { drums: 0.84, bass: 0.82, chords: 0.62, lead: 0.64, reverb: 0.24, delay: 0.14 },
      delaySteps: 2,
      delayFeedback: 0.22,
    },
    buildMarigoldNights(),
  ),
  makeTrack(
    {
      id: 'saltline',
      title: 'Saltline',
      artist: 'Low Tide Wheels',
      genre: 'Alt / Synth Rock',
      bpm: 118,
      description:
        'Shimmering arp runs, gated snare, driving bass and an anthemic lead — salt air and neon for the boardwalk sprint.',
    },
    32,
    {
      swing: 0,
      kit: 'synth',
      mix: { drums: 0.92, bass: 0.78, chords: 0.54, lead: 0.6, reverb: 0.24, delay: 0.16 },
      delaySteps: 3,
      delayFeedback: 0.24,
    },
    buildSaltline(),
  ),
];

/** Default track order for next/previous navigation. */
export const TRACK_IDS: readonly string[] = TRACKS.map((t) => t.info.id);
