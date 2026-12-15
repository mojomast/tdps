/**
 * GRIPTAPE — OPERATION KICKFLIP audio engine.
 *
 * Self-contained procedural Web Audio: every gunshot, UI stinger and music
 * layer is synthesized live from oscillators, filtered noise buffers and
 * envelopes. No samples, no imports from the base game's audio modules.
 *
 * Design
 * ------
 * - Lazy, gesture-safe unlock; everything is a safe no-op before unlock and in
 *   Node / headless environments where `AudioContext` does not exist.
 * - `audioContextFactory` may be injected (tests) to run against a fake context.
 * - Signal graph: sfx voices / music decks → sfx/music gains → (optional
 *   compressor) → master gain → destination. Master respects mute + volumes.
 * - SFX voices are capped (oldest-aware reservation list pruned against an
 *   internal `playhead` clock, so caps also work with a static fake `currentTime`).
 * - Dynamic music: six original 2-bar procedural patterns (drums, bass, chords,
 *   lead) scheduled with a short look-ahead, two crossfading decks, tempo and
 *   layer energy driven by intensity / overdrive / boss / menu / mission state.
 *
 * Owner: Team E (operation audio).
 */
import type { AbilityId, OperationModeId } from '../contracts/operation';

// ---------------------------------------------------------------------------
// Public types + metadata
// ---------------------------------------------------------------------------

export type OperationMusicTrackId =
  | 'skate-punk'
  | 'hardcore'
  | 'breakbeat'
  | 'industrial-rock'
  | 'alternative-metal'
  | 'hip-hop';

export interface MusicTrackMetadata {
  id: OperationMusicTrackId;
  name: string;
  style: string;
  bpm: number;
  tagline: string;
}

/** The six original procedural music styles of OPERATION KICKFLIP. */
export const MUSIC_TRACK_METADATA: readonly MusicTrackMetadata[] = Object.freeze([
  {
    id: 'skate-punk',
    name: 'Concrete Curfew',
    style: 'Skate Punk',
    bpm: 176,
    tagline: 'Three chords, one bell, zero brakes.',
  },
  {
    id: 'hardcore',
    name: 'Hall Pass Riot',
    style: 'Hardcore',
    bpm: 204,
    tagline: "Two-step, stage-dive, principal's office.",
  },
  {
    id: 'breakbeat',
    name: 'Loading Dock Shimmy',
    style: 'Breakbeat',
    bpm: 132,
    tagline: 'Funky breaks for fence hops and fire escapes.',
  },
  {
    id: 'industrial-rock',
    name: "Commissioner's Clock",
    style: 'Industrial Rock',
    bpm: 118,
    tagline: 'Rivets, steam and a very angry synth.',
  },
  {
    id: 'alternative-metal',
    name: 'Mall Goth Gravity',
    style: 'Alternative Metal',
    bpm: 138,
    tagline: 'Drop-D chugs for dropping in.',
  },
  {
    id: 'hip-hop',
    name: 'Bodega Instrumental',
    style: 'Instrumental Hip-Hop',
    bpm: 92,
    tagline: 'Dusty drums, warm bass, no vocals needed.',
  },
]);

export interface OperationMusicState {
  playing: boolean;
  track?: OperationMusicTrackId;
  /** Base energy 0..1 (movement / combo heat). Defaults to 0.55. */
  intensity?: number;
  mode?: OperationModeId;
  bossActive?: boolean;
  overdrive?: boolean;
  menu?: boolean;
  /** Campaign progress 0..1 (adds a little energy). */
  missionProgress?: number;
}

export interface ResolvedOperationMusicState {
  playing: boolean;
  track: OperationMusicTrackId;
  /** Effective intensity after boss / overdrive / menu / progress modifiers. */
  intensity: number;
  mode: OperationModeId | null;
  bossActive: boolean;
  overdrive: boolean;
  menu: boolean;
  missionProgress: number;
}

export interface OperationAudioDebugState {
  unlocked: boolean;
  contextState: string;
  track: OperationMusicTrackId;
  intensity: number;
  activeVoices: number;
  musicPlaying: boolean;
  eventsPlayed: number;
}

export interface OperationAudioOptions {
  /** Persist master/music/sfx volumes + mute (omit to use localStorage when available; null disables). */
  storage?: Storage | null;
  /** Monotonic millisecond clock (defaults to performance.now()). Debug / stats only. */
  now?: () => number;
  /** Inject a context factory (tests). Return null when Web Audio is unavailable. */
  audioContextFactory?: () => AudioContext | null;
}

// ---------------------------------------------------------------------------
// Caps + small helpers
// ---------------------------------------------------------------------------

export const MAX_SFX_VOICES = 20;
export const MAX_MUSIC_VOICES = 64;
const STORAGE_KEY = 'griptape:operation-audio:v1';
const SILENCE = 0.0001;
const LOOKAHEAD = 0.16;
const CROSSFADE = 0.55;
const DEFAULT_BASE_INTENSITY = 0.55;

type Wave = OscillatorType;
type NoiseColor = 'white' | 'pink' | 'brown';
type FilterKind = BiquadFilterType;

interface FilterOptions {
  type: FilterKind;
  freq: number;
  freqEnd?: number;
  q?: number;
  gain?: number;
  /** Sweep length as a fraction of the voice duration (default 1). */
  sweep?: number;
}

interface ToneOptions {
  type?: Wave;
  freq: number;
  freqEnd?: number;
  glide?: number;
  dur: number;
  gain: number;
  attack?: number;
  decay?: number;
  sustain?: number;
  release?: number;
  detune?: number;
  filter?: FilterOptions;
  drive?: number;
}

interface NoiseOptions {
  dur: number;
  gain: number;
  color?: NoiseColor;
  attack?: number;
  hold?: number;
  rate?: number;
  rateEnd?: number;
  offset?: number;
  filters?: FilterOptions[];
}

function finite(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function clamp01(v: number): number {
  return clamp(v, 0, 1);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/** FNV-1a 32-bit string hash (deterministic variation + speaker pitches). */
function hashString(text: string): number {
  let h = 0x811c9dc5;
  const s = String(text ?? '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Deterministic mulberry32 PRNG. */
function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function setAt(param: AudioParam | undefined | null, value: number, time: number): void {
  if (!param) return;
  const v = Number.isFinite(value) ? value : 0;
  const t = Math.max(0, Number.isFinite(time) ? time : 0);
  try {
    if (typeof param.setValueAtTime === 'function') param.setValueAtTime(v, t);
    else param.value = v;
  } catch {
    try {
      param.value = v;
    } catch {
      /* ignore */
    }
  }
}

function linRampAt(param: AudioParam | undefined | null, time: number, value: number): void {
  if (!param) return;
  const v = Number.isFinite(value) ? value : 0;
  const t = Math.max(0, Number.isFinite(time) ? time : 0);
  try {
    if (typeof param.linearRampToValueAtTime === 'function') param.linearRampToValueAtTime(v, t);
    else param.value = v;
  } catch {
    /* ignore */
  }
}

function expRampAt(param: AudioParam | undefined | null, time: number, value: number): void {
  if (!param) return;
  const v = Math.max(0.00001, Number.isFinite(value) ? value : 0.00001);
  const t = Math.max(0, Number.isFinite(time) ? time : 0);
  try {
    if (typeof param.exponentialRampToValueAtTime === 'function') param.exponentialRampToValueAtTime(v, t);
    else param.value = v;
  } catch {
    /* ignore */
  }
}

/** Smooth linear ramp for bus gains (click-free). */
function rampGain(param: AudioParam | undefined | null, target: number, now: number, seconds: number): void {
  if (!param) return;
  const v = clamp01(Number.isFinite(target) ? target : 0);
  const t = Math.max(0, Number.isFinite(now) ? now : 0);
  try {
    if (seconds <= 0) {
      if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(t);
      param.value = v;
      return;
    }
    if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(t);
    const current = typeof param.value === 'number' && Number.isFinite(param.value) ? param.value : v;
    if (typeof param.setValueAtTime === 'function') param.setValueAtTime(current, t);
    if (typeof param.linearRampToValueAtTime === 'function') param.linearRampToValueAtTime(v, t + seconds);
    else param.value = v;
  } catch {
    try {
      param.value = v;
    } catch {
      /* ignore */
    }
  }
}

function safeDisconnect(nodes: Array<AudioNode | null | undefined>): void {
  for (const n of nodes) {
    if (!n) continue;
    try {
      n.disconnect();
    } catch {
      /* already disconnected */
    }
  }
}

type AudioContextCtor = new (options?: AudioContextOptions) => AudioContext;

function defaultAudioContextFactory(): AudioContext | null {
  if (typeof AudioContext !== 'undefined') {
    return new (AudioContext as unknown as AudioContextCtor)({ latencyHint: 'interactive' });
  }
  if (typeof window !== 'undefined') {
    const w = window as Window & { webkitAudioContext?: AudioContextCtor };
    if (typeof w.webkitAudioContext === 'function') return new w.webkitAudioContext();
  }
  return null;
}

function safeLocalStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    /* ignore */
  }
  return null;
}

function defaultNow(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') return performance.now();
  return Date.now();
}

// ---------------------------------------------------------------------------
// Procedural music patterns (original, 2-bar 16th-grid loops)
// ---------------------------------------------------------------------------

interface DrumHit {
  step: number;
  vel: number;
}

interface PatternNote {
  s: number;
  m: number;
  l: number;
  v: number;
}

type ChordTone = 'power' | 'stab' | 'pad';
type LeadTone = 'overdrive' | 'shred' | 'synth' | 'blues' | 'bell';

interface PatternChord {
  s: number;
  ms: number[];
  l: number;
  v: number;
  tone: ChordTone;
}

interface MusicPattern {
  steps: number;
  kick: DrumHit[];
  snare: DrumHit[];
  hat: DrumHit[];
  ohat: DrumHit[];
  bass: PatternNote[];
  chords: PatternChord[];
  lead: PatternNote[];
  swing: number;
  leadTone: LeadTone;
}

/**
 * Parse a compact drum grid: 'x' hit, 'X' accent, 'g' ghost. Whitespace and
 * '|' are ignored so patterns can be authored in readable 4-step groups.
 */
function grid(pattern: string): DrumHit[] {
  const hits: DrumHit[] = [];
  let step = 0;
  for (const ch of pattern) {
    if (ch === '.') {
      step++;
    } else if (ch === 'x') {
      hits.push({ step, vel: 0.9 });
      step++;
    } else if (ch === 'X') {
      hits.push({ step, vel: 1.2 });
      step++;
    } else if (ch === 'g') {
      hits.push({ step, vel: 0.42 });
      step++;
    }
  }
  return hits;
}

function N(s: number, m: number, l = 1.5, v = 1): PatternNote {
  return { s, m, l, v };
}

function C(s: number, ms: number[], l = 3, v = 1, tone: ChordTone = 'power'): PatternChord {
  return { s, ms, l, v, tone };
}

function buildPatterns(): Record<OperationMusicTrackId, MusicPattern> {
  // --- Skate punk (E major, 176 bpm): driving 8ths, bright power chords -----
  const skateBass: PatternNote[] = [];
  for (const [start, root] of [
    [0, 40],
    [8, 45],
    [16, 47],
    [24, 40],
  ] as const) {
    for (let i = 0; i < 4; i++) skateBass.push(N(start + i * 2, root, 1.6, i === 0 ? 1.05 : 0.85));
  }
  const skatePunk: MusicPattern = {
    steps: 32,
    kick: grid('x... x.x. x.x. x.x. | x... x.x. x.x. x.x.'),
    snare: grid('.... x... .... x... | .... x... .... x.x.'),
    hat: grid('x.x. x.x. x.x. x.x. | x.x. x.x. x.x. x.x.'),
    ohat: grid('.... .... .... .... | .... .... .... ..x.'),
    bass: skateBass,
    chords: [
      C(0, [40, 47, 52], 7, 1, 'power'),
      C(8, [45, 52, 57], 7, 0.95, 'power'),
      C(16, [47, 54, 59], 7, 0.95, 'power'),
      C(24, [40, 47, 52, 59], 7, 1, 'power'),
    ],
    lead: [
      N(0, 76, 2), N(2, 73, 2), N(4, 71, 2), N(6, 68, 2),
      N(8, 69, 2), N(10, 71, 2), N(12, 73, 2), N(14, 76, 2),
      N(16, 71, 2), N(18, 75, 2), N(20, 76, 2), N(22, 78, 2),
      N(24, 76, 2), N(26, 73, 2), N(28, 71, 2), N(30, 68, 2),
    ],
    swing: 0,
    leadTone: 'overdrive',
  };

  // --- Hardcore (D minor, 204 bpm): relentless kicks, gallop bass -----------
  const hardBass: PatternNote[] = [];
  const hardRoots: Array<[number, number]> = [
    [0, 38],
    [8, 36],
    [16, 38],
    [24, 41],
  ];
  for (const [start, root] of hardRoots) {
    for (let i = 0; i < 4; i++) hardBass.push(N(start + i * 2, root, 1.5, i === 0 ? 1.05 : 0.85));
    hardBass.push(N(start + 3, root + 12, 0.7, 0.6));
    hardBass.push(N(start + 7, root + 12, 0.7, 0.6));
  }
  const hardcore: MusicPattern = {
    steps: 32,
    kick: grid('x.x. x.x. x.x. x.x. | x.x. x.x. x.x. xx..'),
    snare: grid('.... x... .... x... | .... x... ..x. x...'),
    hat: grid('x.x. x.x. x.x. x.x. | xxxx xxxx xxxx xxxx'),
    ohat: grid('X... .... .... .... | X... .... .... ....'),
    bass: hardBass,
    chords: [
      C(0, [38, 45, 50], 5, 1, 'power'),
      C(8, [36, 43, 48], 5, 0.95, 'power'),
      C(16, [38, 45, 50], 5, 1, 'power'),
      C(24, [41, 48, 53], 5, 0.95, 'power'),
    ],
    lead: [
      N(0, 74, 2), N(2, 72, 2), N(4, 69, 2), N(6, 67, 2),
      N(8, 69, 2), N(10, 72, 2), N(12, 74, 2), N(14, 77, 2),
      N(16, 74, 2), N(18, 72, 2), N(20, 69, 2), N(22, 67, 2),
      N(24, 65, 2), N(26, 69, 2), N(28, 72, 2), N(30, 74, 2),
    ],
    swing: 0,
    leadTone: 'shred',
  };

  // --- Breakbeat (A dorian, 132 bpm, swung): syncopated funk break ----------
  const breakbeat: MusicPattern = {
    steps: 32,
    kick: grid('x..x ..x. .x.. x... | x..x ..x. .x.. ..x.'),
    snare: grid('.... x..g .... x... | .... x... .... x..g'),
    hat: grid('x.x. xx.x x.x. xx.x | x.x. xx.x x.x. x.xx'),
    ohat: grid('.... ..x. .... ..x. | .... ..x. .... ..x.'),
    bass: [
      N(0, 45, 3, 1), N(3, 45, 1, 0.7), N(6, 52, 2, 0.85), N(8, 48, 2, 0.9),
      N(10, 50, 2, 0.9), N(12, 45, 3, 1), N(16, 45, 2, 0.95), N(18, 52, 2, 0.85),
      N(20, 55, 2, 0.85), N(22, 52, 2, 0.8), N(24, 50, 2, 0.9), N(26, 48, 2, 0.85),
      N(28, 43, 2, 0.9), N(30, 45, 2, 0.95),
    ],
    chords: [
      C(0, [57, 60, 64, 67], 6, 1, 'pad'),
      C(10, [50, 53, 57, 60], 5, 0.9, 'pad'),
      C(16, [53, 57, 60, 64], 6, 0.95, 'pad'),
      C(26, [55, 59, 62, 65], 5, 0.9, 'pad'),
    ],
    lead: [
      N(2, 72, 2), N(5, 69, 1), N(9, 67, 2), N(13, 69, 2),
      N(18, 72, 2), N(21, 76, 2), N(25, 74, 2), N(29, 72, 2),
    ],
    swing: 0.12,
    leadTone: 'blues',
  };

  // --- Industrial rock (E phrygian, 118 bpm): four-on-floor machine pump -----
  const indBass: PatternNote[] = [];
  for (let s = 0; s < 24; s += 2) indBass.push(N(s, 40, 1.5, s % 4 === 0 ? 1.05 : 0.85));
  for (let s = 24; s < 32; s += 2) indBass.push(N(s, 41, 1.5, s === 24 ? 1.05 : 0.9));
  const industrialRock: MusicPattern = {
    steps: 32,
    kick: grid('x... x... x... x... | x... x... x... x..x'),
    snare: grid('.... x... .... x... | .... x... .... x...'),
    hat: grid('..x. ..x. ..x. ..x. | ..x. ..x. ..x. ..xx'),
    ohat: grid('.... .... .... .... | .... .... .... ....'),
    bass: indBass,
    chords: [
      C(0, [40, 47, 52], 2, 1, 'stab'),
      C(6, [40, 47, 52], 2, 0.9, 'stab'),
      C(8, [41, 48, 53], 2, 0.9, 'stab'),
      C(14, [40, 47, 52], 2, 1, 'stab'),
      C(16, [40, 47, 52], 2, 1, 'stab'),
      C(22, [43, 50, 55], 2, 0.9, 'stab'),
      C(24, [41, 48, 53], 2, 0.95, 'stab'),
      C(30, [40, 47, 52], 2, 1, 'stab'),
    ],
    lead: [
      N(0, 64, 2), N(2, 65, 2), N(4, 64, 2), N(6, 67, 2),
      N(8, 64, 2), N(10, 71, 2), N(12, 70, 2), N(14, 67, 2),
      N(16, 64, 2), N(18, 65, 2), N(20, 64, 2), N(22, 62, 2),
      N(24, 65, 2), N(26, 64, 2), N(28, 59, 2), N(30, 67, 2),
    ],
    swing: 0,
    leadTone: 'synth',
  };

  // --- Alternative metal (drop D, 138 bpm): palm-muted chug + power chords --
  const metalMelody = new Map<number, number>([
    [3, 41],
    [7, 43],
    [11, 38],
    [15, 41],
    [19, 41],
    [23, 43],
    [27, 45],
    [31, 48],
  ]);
  const metalBass: PatternNote[] = [];
  for (let s = 0; s < 32; s++) {
    const melody = metalMelody.get(s);
    if (melody !== undefined) metalBass.push(N(s, melody, 1.2, 1.05));
    else metalBass.push(N(s, 38, 0.85, s % 4 === 0 ? 1 : 0.68));
  }
  const alternativeMetal: MusicPattern = {
    steps: 32,
    kick: grid('x..x ..x. x.x. ..x. | x..x ..x. x.x. x...'),
    snare: grid('.... x... .... x... | .... x... .... x...'),
    hat: grid('x.x. x.x. x.x. x.x. | x.x. x.x. x.x. x.x.'),
    ohat: grid('X... .... .... .... | X... .... .... ....'),
    bass: metalBass,
    chords: [
      C(0, [38, 45, 50], 3, 0.85, 'power'),
      C(8, [38, 45, 50], 3, 0.8, 'power'),
      C(16, [38, 45, 50], 3, 0.85, 'power'),
      C(24, [38, 45, 50], 2, 0.8, 'power'),
      C(28, [43, 50, 55], 2, 0.85, 'power'),
      C(30, [45, 52, 57], 2, 0.9, 'power'),
    ],
    lead: [N(0, 74, 3), N(4, 72, 3), N(8, 69, 3), N(12, 67, 3), N(16, 74, 3), N(20, 72, 3), N(24, 69, 3), N(28, 72, 3)],
    swing: 0,
    leadTone: 'overdrive',
  };

  // --- Instrumental hip-hop (F minor, 92 bpm, swung): dusty boom-bap --------
  const hipHop: MusicPattern = {
    steps: 32,
    kick: grid('x... ..x. .... x... | x... ..x. ..x. ....'),
    snare: grid('.... x..g .... x... | .... x..g .... x...'),
    hat: grid('x.x. x.x. x.x. x.x. | x.x. x.xx x.x. x.x.'),
    ohat: grid('.... .... .... ..x. | .... .... .... ....'),
    bass: [
      N(0, 41, 5, 1), N(6, 44, 2, 0.85), N(8, 46, 3, 0.9), N(12, 41, 3, 0.95),
      N(16, 41, 4, 1), N(20, 48, 2, 0.85), N(22, 46, 2, 0.8), N(24, 44, 3, 0.9),
      N(27, 41, 3, 0.9), N(30, 39, 2, 0.85),
    ],
    chords: [
      C(0, [53, 56, 60, 63], 7, 1, 'pad'),
      C(8, [49, 53, 56, 60], 6, 0.9, 'pad'),
      C(16, [53, 56, 60, 63], 6, 0.95, 'pad'),
      C(24, [51, 55, 58, 62], 6, 0.9, 'pad'),
    ],
    lead: [N(4, 68, 2), N(10, 72, 2), N(14, 70, 2), N(20, 72, 2), N(26, 68, 2), N(30, 65, 2)],
    swing: 0.18,
    leadTone: 'blues',
  };

  return {
    'skate-punk': skatePunk,
    hardcore,
    breakbeat,
    'industrial-rock': industrialRock,
    'alternative-metal': alternativeMetal,
    'hip-hop': hipHop,
  };
}

const PATTERNS: Record<OperationMusicTrackId, MusicPattern> = buildPatterns();

const TRACK_IDS: readonly OperationMusicTrackId[] = MUSIC_TRACK_METADATA.map((m) => m.id);

const TRACK_META: Record<OperationMusicTrackId, MusicTrackMetadata> = MUSIC_TRACK_METADATA.reduce(
  (acc, m) => {
    acc[m.id] = m;
    return acc;
  },
  {} as Record<OperationMusicTrackId, MusicTrackMetadata>,
);

/** Default music style per game mode (an explicit `track` always wins). */
export const MODE_DEFAULT_TRACK: Readonly<Record<OperationModeId, OperationMusicTrackId>> = Object.freeze({
  free: 'skate-punk',
  campaign: 'alternative-metal',
  'freedom-run': 'hip-hop',
  'last-board-standing': 'breakbeat',
  'trick-or-die': 'hardcore',
  sandbox: 'industrial-rock',
});

function isTrackId(v: unknown): v is OperationMusicTrackId {
  return typeof v === 'string' && (TRACK_IDS as readonly string[]).includes(v);
}

// ---------------------------------------------------------------------------
// Weapon audio profile classification
// ---------------------------------------------------------------------------

type WeaponSfxKind =
  | 'sidearm'
  | 'rapid'
  | 'scatter'
  | 'pulse'
  | 'rail'
  | 'heavy'
  | 'fire'
  | 'ice'
  | 'shock'
  | 'toxic'
  | 'gravity'
  | 'chrono'
  | 'quantum'
  | 'freedom';

/**
 * Explicit kind table for the 36 catalog weapon `audioProfile` strings so each
 * authored profile lands on its intended family / element voice.
 */
const WEAPON_PROFILE_KINDS: Readonly<Record<string, WeaponSfxKind>> = Object.freeze({
  // sidearms
  'liberty-belle-crack': 'sidearm',
  'patriot-pop': 'sidearm',
  'spangler-crack-firework': 'sidearm',
  'amendment-snap': 'sidearm',
  // rapid
  'freedom-machine-chatter': 'rapid',
  'shredder-rip': 'rapid',
  'revenge-double-chatter': 'rapid',
  'capital-burst': 'rapid',
  // scatter
  'boom-board-blast': 'scatter',
  'uncle-slam-boom': 'scatter',
  'ceiling-thump': 'scatter',
  'july-flare-thoom': 'scatter',
  // pulse
  'eagle-one-pulse-burst': 'pulse',
  'crisis-arc-burst': 'pulse',
  'circuit-zap-burst': 'pulse',
  'destiny-anthem-burst': 'pulse',
  // precision
  'weekend-crack': 'rail',
  'eagle-eye-charge-crack': 'rail',
  'pardon-charge-zap': 'rail',
  'union-beam-hum': 'rail',
  // heavy
  'taxpayer-chug': 'heavy',
  'deficit-spin-up': 'heavy',
  'big-gov-thoom': 'heavy',
  'filibuster-drone': 'heavy',
  // elemental
  'heatwave-roar': 'fire',
  'frostbite-hiss': 'ice',
  'thunder-truck-honk-zap': 'shock',
  'romance-gurgle': 'toxic',
  // experimental
  'gravity-violation-wub': 'gravity',
  'timeout-chime-warp': 'chrono',
  'kickflip-quantum-warp': 'quantum',
  'reserve-money-whir': 'chrono',
  // legendary
  'constitution-organ-charge': 'freedom',
  'eagle9000-screech-launch': 'freedom',
  'dispenser-whir-pop': 'freedom',
  'gdp-cataclysm': 'freedom',
});

function classifyWeaponProfile(profile: string): WeaponSfxKind {
  const p = String(profile ?? '').toLowerCase().trim();
  const explicit = WEAPON_PROFILE_KINDS[p];
  if (explicit) return explicit;
  const has = (...keys: string[]): boolean => keys.some((k) => p.includes(k));
  if (has('freedom', 'eagle', 'star', 'vault', 'monument', 'gdp', 'patriot', 'flag')) return 'freedom';
  if (has('chrono', 'time', 'temporal', 'slow')) return 'chrono';
  if (has('quantum', 'quanta', 'shimmer', 'phase')) return 'quantum';
  if (has('gravity', 'grav', 'singularity', 'blackhole', 'void')) return 'gravity';
  if (has('toxic', 'chem', 'acid', 'poison', 'venom', 'sludge', 'goo')) return 'toxic';
  if (has('shock', 'tesla', 'lightning', 'arc', 'static', 'volt', 'storm')) return 'shock';
  if (has('ice', 'cryo', 'frost', 'freeze', 'glacier', 'snow')) return 'ice';
  if (has('fire', 'flame', 'flare', 'incend', 'burn', 'pyro', 'heat')) return 'fire';
  if (has('heavy', 'cannon', 'launcher', 'minigun', 'drum', 'chain', 'mortar', 'titan', 'big')) return 'heavy';
  if (has('rail', 'precision', 'sniper', 'marksman', 'beam')) return 'rail';
  if (has('scatter', 'shotgun', 'boom', 'buck', 'pellet', 'blast')) return 'scatter';
  if (has('pulse', 'plasma', 'energy', 'zap', 'laser', 'blaster', 'ion')) return 'pulse';
  if (has('rapid', 'smg', 'burst', 'auto', 'twin', 'repeater', 'swift')) return 'rapid';
  return 'sidearm';
}

function buildDriveCurve(amount: number, samples = 1024): Float32Array<ArrayBuffer> {
  const curve = new Float32Array(samples);
  const k = Math.max(0.1, amount);
  const norm = Math.tanh(k);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(k * x) / norm;
  }
  return curve;
}

function fillNoise(data: Float32Array, color: NoiseColor, rnd: () => number): void {
  if (color === 'white') {
    for (let i = 0; i < data.length; i++) data[i] = rnd() * 2 - 1;
    return;
  }
  if (color === 'pink') {
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < data.length; i++) {
      const w = rnd() * 2 - 1;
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
  let last = 0;
  for (let i = 0; i < data.length; i++) {
    const w = rnd() * 2 - 1;
    last = (last + 0.02 * w) / 1.02;
    data[i] = clamp(last * 3.5, -1, 1);
  }
}

interface NoiseBuffers {
  white: AudioBuffer;
  pink: AudioBuffer;
  brown: AudioBuffer;
}

interface VoiceSlot {
  end: number;
}

// ---------------------------------------------------------------------------
// OperationAudio
// ---------------------------------------------------------------------------

export class OperationAudio {
  private readonly storage: Storage | null;
  private readonly nowMs: () => number;
  private readonly contextFactory: (() => AudioContext | null) | null;

  private ctx: AudioContext | null = null;
  private unlocked = false;
  private disposed = false;
  private unlocking: Promise<boolean> | null = null;

  private master: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private decks: [GainNode, GainNode] | null = null;
  private activeDeck = 0;
  private noiseBuffers: NoiseBuffers | null = null;
  private readonly driveCurve: Float32Array<ArrayBuffer>;

  // Volumes / persistence
  private masterVolume = 0.85;
  private musicVolume = 0.6;
  private sfxVolume = 0.85;
  private muted = false;

  // Clocks + voice bookkeeping.
  private playhead = 0;
  private baseCtxTime = 0;
  private eventsPlayed = 0;
  private unlockedAtMs = 0;
  private readonly sfxVoices: VoiceSlot[] = [];
  private readonly musicVoices: VoiceSlot[] = [];
  private readonly profileCounts = new Map<string, number>();

  // Music transport.
  private playing = false;
  private track: OperationMusicTrackId = 'skate-punk';
  private mode: OperationModeId | null = null;
  private baseIntensity = DEFAULT_BASE_INTENSITY;
  private bossActive = false;
  private overdrive = false;
  private menu = false;
  private missionProgress = 0;
  private transport = 0;
  private lastMusicTime: number | null = null;
  private nextStepTime: number | null = null;
  private stepIndex = 0;

  constructor(options: OperationAudioOptions = {}) {
    this.storage = options.storage !== undefined ? options.storage : safeLocalStorage();
    this.nowMs = options.now ?? defaultNow;
    this.contextFactory = options.audioContextFactory ?? null;
    this.driveCurve = buildDriveCurve(2.6);
    this.loadPersisted();
  }

  // -------------------------------------------------------------------------
  // Persistence
  // -------------------------------------------------------------------------

  private loadPersisted(): void {
    try {
      const raw = this.storage?.getItem(STORAGE_KEY);
      if (!raw) return;
      const data = JSON.parse(raw) as Partial<{ master: number; music: number; sfx: number; muted: boolean }>;
      if (typeof data.master === 'number' && Number.isFinite(data.master)) this.masterVolume = clamp01(data.master);
      if (typeof data.music === 'number' && Number.isFinite(data.music)) this.musicVolume = clamp01(data.music);
      if (typeof data.sfx === 'number' && Number.isFinite(data.sfx)) this.sfxVolume = clamp01(data.sfx);
      if (typeof data.muted === 'boolean') this.muted = data.muted;
    } catch {
      /* corrupt / unavailable storage — keep defaults */
    }
  }

  private persist(): void {
    try {
      this.storage?.setItem(
        STORAGE_KEY,
        JSON.stringify({ master: this.masterVolume, music: this.musicVolume, sfx: this.sfxVolume, muted: this.muted }),
      );
    } catch {
      /* ignore quota / privacy mode */
    }
  }

  // -------------------------------------------------------------------------
  // Lifecycle: unlock / graph / teardown
  // -------------------------------------------------------------------------

  /**
   * Lazily creates the AudioContext + bus graph (must originate from a user
   * gesture) and resumes it. Resolves to false when Web Audio is unavailable
   * or the context could not be created.
   */
  async unlock(): Promise<boolean> {
    if (this.disposed) return false;
    if (this.ctx) {
      if (this.ctx.state !== 'running') {
        try {
          const p = this.ctx.resume();
          if (p && typeof (p as PromiseLike<void>).then === 'function') await p;
        } catch {
          /* autoplay policy: stays suspended until the next gesture */
        }
      }
      return true;
    }
    if (this.unlocking) return this.unlocking;
    const pending = this.doUnlock();
    this.unlocking = pending;
    try {
      return await pending;
    } finally {
      if (this.unlocking === pending) this.unlocking = null;
    }
  }

  private async doUnlock(): Promise<boolean> {
    const factory = this.contextFactory ?? defaultAudioContextFactory;
    let ctx: AudioContext | null = null;
    try {
      ctx = factory();
    } catch {
      ctx = null;
    }
    if (!ctx) return false;
    if (this.disposed) {
      this.closeContext(ctx);
      return false;
    }
    try {
      this.buildGraph(ctx);
    } catch {
      this.teardownGraph();
      this.closeContext(ctx);
      return false;
    }
    this.ctx = ctx;
    this.unlocked = true;
    this.baseCtxTime = finite(ctx.currentTime, 0);
    this.playhead = 0;
    this.unlockedAtMs = this.nowMs();
    this.applyVolumes(0);
    this.nextStepTime = null;
    this.transport = 0;
    this.stepIndex = 0;
    try {
      const p = ctx.resume();
      if (p && typeof (p as PromiseLike<void>).then === 'function') await p;
    } catch {
      /* autoplay policy */
    }
    if (this.disposed) return false;
    return true;
  }

  isUnlocked(): boolean {
    return this.unlocked && !this.disposed && this.ctx !== null;
  }

  private isReady(): boolean {
    return this.unlocked && !this.disposed && this.ctx !== null && this.sfxGain !== null && this.musicGain !== null;
  }

  private buildGraph(ctx: AudioContext): void {
    const sr = clamp(Math.floor(finite(ctx.sampleRate, 44100)), 8000, 48000);
    const makeBuffer = (color: NoiseColor, seed: number): AudioBuffer => {
      const len = Math.max(256, Math.floor(sr * 0.8));
      const buf = ctx.createBuffer(1, len, sr);
      fillNoise(buf.getChannelData(0), color, makeRng(seed));
      return buf;
    };
    const buffers: NoiseBuffers = {
      white: makeBuffer('white', 0x778899aa),
      pink: makeBuffer('pink', 0x51525354),
      brown: makeBuffer('brown', 0x12345678),
    };

    const master = ctx.createGain();
    master.connect(ctx.destination);

    // Optional bus compressor (skipped silently when a fake context lacks it).
    let busIn: AudioNode = master;
    const maybeCtx = ctx as unknown as { createDynamicsCompressor?: () => DynamicsCompressorNode };
    if (typeof maybeCtx.createDynamicsCompressor === 'function') {
      try {
        const comp = ctx.createDynamicsCompressor();
        const c = comp as unknown as {
          threshold: AudioParam;
          knee: AudioParam;
          ratio: AudioParam;
          attack: AudioParam;
          release: AudioParam;
        };
        setAt(c.threshold, -14, 0);
        setAt(c.knee, 22, 0);
        setAt(c.ratio, 3.2, 0);
        setAt(c.attack, 0.005, 0);
        setAt(c.release, 0.2, 0);
        comp.connect(master);
        busIn = comp;
      } catch {
        busIn = master;
      }
    }

    const musicGain = ctx.createGain();
    const sfxGain = ctx.createGain();
    musicGain.connect(busIn);
    sfxGain.connect(busIn);

    const deckA = ctx.createGain();
    const deckB = ctx.createGain();
    setAt(deckA.gain, 0, 0);
    setAt(deckB.gain, 0, 0);
    deckA.connect(musicGain);
    deckB.connect(musicGain);

    this.master = master;
    this.musicGain = musicGain;
    this.sfxGain = sfxGain;
    this.decks = [deckA, deckB];
    this.activeDeck = 0;
    this.noiseBuffers = buffers;
    this.sfxVoices.length = 0;
    this.musicVoices.length = 0;
  }

  private teardownGraph(): void {
    const nodes: Array<AudioNode | null> = [
      this.decks?.[0] ?? null,
      this.decks?.[1] ?? null,
      this.sfxGain,
      this.musicGain,
      this.master,
    ];
    safeDisconnect(nodes);
    this.decks = null;
    this.sfxGain = null;
    this.musicGain = null;
    this.master = null;
    this.noiseBuffers = null;
  }

  private closeContext(ctx: AudioContext): void {
    try {
      const result = ctx.close();
      if (result && typeof (result as PromiseLike<void>).then === 'function') {
        (result as Promise<void>).catch(() => undefined);
      }
    } catch {
      /* ignore */
    }
  }

  // -------------------------------------------------------------------------
  // Volumes / mute
  // -------------------------------------------------------------------------

  private applyVolumes(seconds: number): void {
    if (!this.ctx) return;
    const now = this.nowTime();
    const master = this.muted ? 0 : this.masterVolume;
    rampGain(this.master?.gain, master, now, seconds);
    rampGain(this.musicGain?.gain, this.musicVolume, now, seconds);
    rampGain(this.sfxGain?.gain, this.sfxVolume, now, seconds);
  }

  setVolumes(master: number, music: number, sfx: number): void {
    this.masterVolume = clamp01(finite(master, this.masterVolume));
    this.musicVolume = clamp01(finite(music, this.musicVolume));
    this.sfxVolume = clamp01(finite(sfx, this.sfxVolume));
    this.applyVolumes(0.04);
    this.persist();
  }

  setMuted(muted: boolean): void {
    this.muted = muted === true;
    this.applyVolumes(0.04);
    this.persist();
  }

  // -------------------------------------------------------------------------
  // Clocks + voice caps
  // -------------------------------------------------------------------------

  private nowTime(): number {
    const c = this.ctx;
    const cur = c ? finite(c.currentTime, 0) : 0;
    return Math.max(cur, this.baseCtxTime + this.playhead);
  }

  private pruneVoices(): void {
    const now = this.playhead;
    pruneList(this.sfxVoices, now);
    pruneList(this.musicVoices, now);
  }

  private reserveSfx(dur: number): boolean {
    this.pruneVoices();
    if (this.sfxVoices.length >= MAX_SFX_VOICES) return false;
    this.sfxVoices.push({ end: this.playhead + Math.max(0.03, dur) });
    this.eventsPlayed++;
    return true;
  }

  private reserveMusic(end: number): boolean {
    this.pruneVoices();
    if (this.musicVoices.length >= MAX_MUSIC_VOICES) return false;
    this.musicVoices.push({ end });
    return true;
  }

  /** Reserve a music voice for a note starting at absolute context time `when`. */
  private reserveAt(when: number, dur: number): boolean {
    const delta = Math.max(0, when - this.nowTime());
    return this.reserveMusic(this.playhead + delta + dur + 0.04);
  }

  // -------------------------------------------------------------------------
  // Low-level synth primitives
  // -------------------------------------------------------------------------

  private tone(dest: AudioNode | null, when: number, o: ToneOptions): void {
    const ctx = this.ctx;
    if (!ctx || !dest) return;
    try {
      const t0 = Math.max(0, finite(when, 0));
      const dur = Math.max(0.015, finite(o.dur, 0.05));
      const end = t0 + dur;
      const osc = ctx.createOscillator();
      const nodes: Array<AudioNode | null> = [osc];
      osc.type = o.type ?? 'sine';
      const f0 = clamp(finite(o.freq, 440), 15, 16000);
      setAt(osc.frequency, f0, t0);
      if (o.freqEnd !== undefined && Number.isFinite(o.freqEnd)) {
        const f1 = clamp(o.freqEnd, 15, 16000);
        if (f1 !== f0) {
          const glide = clamp(finite(o.glide, dur * 0.85), 0.008, dur);
          expRampAt(osc.frequency, t0 + glide, f1);
        }
      }
      if (o.detune !== undefined && Number.isFinite(o.detune)) {
        setAt(osc.detune, clamp(o.detune, -4800, 4800), t0);
      }
      let node: AudioNode = osc;
      if (o.filter) {
        const f = this.makeFilter(o.filter, t0, dur);
        if (f) {
          node.connect(f);
          node = f;
          nodes.push(f);
        }
      }
      if (o.drive && o.drive > 0 && typeof (ctx as unknown as { createWaveShaper?: unknown }).createWaveShaper === 'function') {
        try {
          const shaper = ctx.createWaveShaper();
          shaper.curve = this.driveCurve;
          try {
            shaper.oversample = '2x';
          } catch {
            /* ignore */
          }
          node.connect(shaper);
          node = shaper;
          nodes.push(shaper);
        } catch {
          /* skip drive */
        }
      }
      const g = ctx.createGain();
      this.applyToneEnv(g.gain, t0, dur, Math.max(0.0005, finite(o.gain, 0.1)), o);
      node.connect(g);
      node = g;
      nodes.push(g);
      node.connect(dest);
      osc.start(t0);
      osc.stop(end + 0.03);
      osc.onended = () => safeDisconnect(nodes);
    } catch {
      /* never let a single voice break gameplay */
    }
  }

  private applyToneEnv(param: AudioParam, t0: number, dur: number, peak: number, o: ToneOptions): void {
    const end = t0 + dur;
    const attack = clamp(finite(o.attack, 0.004), 0.001, Math.max(0.002, dur * 0.6));
    const sustain = clamp(finite(o.sustain, 0), 0, 1);
    setAt(param, SILENCE, t0);
    linRampAt(param, t0 + attack, peak);
    if (sustain > 0.0005) {
      const release = clamp(finite(o.release, 0.04), 0.005, Math.max(0.006, dur - attack - 0.002));
      const relStart = Math.max(t0 + attack + 0.002, end - release);
      const decayEnd = Math.min(relStart, t0 + attack + Math.max(0.002, finite(o.decay, 0.06)));
      const level = Math.max(SILENCE, peak * sustain);
      expRampAt(param, decayEnd, level);
      if (relStart > decayEnd + 0.001) setAt(param, level, relStart);
      expRampAt(param, end, SILENCE);
    } else {
      expRampAt(param, end, SILENCE);
    }
  }

  private makeFilter(spec: FilterOptions, t0: number, dur: number): BiquadFilterNode | null {
    const ctx = this.ctx;
    if (!ctx || typeof ctx.createBiquadFilter !== 'function') return null;
    try {
      const f = ctx.createBiquadFilter();
      f.type = spec.type;
      const sweepTime = Math.max(0.01, dur * clamp(finite(spec.sweep, 1), 0.05, 2));
      const f0 = clamp(finite(spec.freq, 1000), 10, 18000);
      setAt(f.frequency, f0, t0);
      if (spec.freqEnd !== undefined && Number.isFinite(spec.freqEnd)) {
        const f1 = clamp(spec.freqEnd, 10, 18000);
        if (f1 !== f0) expRampAt(f.frequency, t0 + sweepTime, f1);
      }
      setAt(f.Q, clamp(finite(spec.q, 0.8), 0.0001, 30), t0);
      if (spec.gain !== undefined) setAt(f.gain, finite(spec.gain, 0), t0);
      return f;
    } catch {
      return null;
    }
  }

  private noise(dest: AudioNode | null, when: number, o: NoiseOptions): void {
    const ctx = this.ctx;
    if (!ctx || !dest || !this.noiseBuffers) return;
    const buf = this.noiseBuffers[o.color ?? 'white'];
    if (!buf) return;
    try {
      const t0 = Math.max(0, finite(when, 0));
      const dur = Math.max(0.02, finite(o.dur, 0.1));
      const end = t0 + dur;
      const src = ctx.createBufferSource();
      const nodes: Array<AudioNode | null> = [src];
      src.buffer = buf;
      src.loop = true;
      setAt(src.playbackRate, clamp(finite(o.rate, 1), 0.1, 4), t0);
      if (o.rateEnd !== undefined && Number.isFinite(o.rateEnd)) {
        expRampAt(src.playbackRate, end, clamp(o.rateEnd, 0.1, 4));
      }
      let node: AudioNode = src;
      if (o.filters) {
        for (const fs of o.filters) {
          const f = this.makeFilter(fs, t0, dur);
          if (f) {
            node.connect(f);
            node = f;
            nodes.push(f);
          }
        }
      }
      const g = ctx.createGain();
      const peak = Math.max(0.0005, finite(o.gain, 0.1));
      const attack = clamp(finite(o.attack, 0.003), 0.001, Math.max(0.002, dur * 0.5));
      setAt(g.gain, SILENCE, t0);
      linRampAt(g.gain, t0 + attack, peak);
      const hold = finite(o.hold, 0);
      if (hold > 0) {
        const holdEnd = Math.min(end - 0.008, t0 + hold);
        if (holdEnd > t0 + attack + 0.002) setAt(g.gain, holdEnd, peak);
      }
      expRampAt(g.gain, end, SILENCE);
      node.connect(g);
      node = g;
      nodes.push(g);
      node.connect(dest);
      const bufDur = Math.max(0.05, finite(buf.duration, 1));
      const offset = clamp(finite(o.offset, 0), 0, Math.max(0, bufDur - 0.08));
      src.start(t0, offset);
      src.stop(end + 0.03);
      src.onended = () => safeDisconnect(nodes);
    } catch {
      /* ignore */
    }
  }

  // -------------------------------------------------------------------------
  // SFX: shared trigger helpers
  // -------------------------------------------------------------------------

  private sfxBus(): { dest: AudioNode; t: number } | null {
    if (!this.isReady() || !this.sfxGain) return null;
    return { dest: this.sfxGain, t: this.nowTime() + 0.001 };
  }

  // -------------------------------------------------------------------------
  // SFX: weapons
  // -------------------------------------------------------------------------

  /**
   * Arcade weapon shot. `profile` may be a weapon audioProfile or any id
   * containing a family / element keyword (see classifyWeaponProfile).
   * Consecutive shots vary deterministically from `(profile, shotIndex)`.
   */
  playWeapon(profile: string, intensity = 1): void {
    const bus = this.sfxBus();
    if (!bus) return;
    const kind = classifyWeaponProfile(profile);
    const key = `w:${profile}:${kind}`;
    const count = (this.profileCounts.get(key) ?? 0) + 1;
    this.profileCounts.set(key, count);
    const rnd = makeRng((hashString(`weapon:${profile}:${kind}`) ^ Math.imul(count, 0x9e3779b1)) >>> 0);
    const g = clamp(finite(intensity, 1), 0.15, 2) * 0.9;
    const vp = 1 + (rnd() - 0.5) * 0.07;
    const vp2 = 1 + (rnd() - 0.5) * 0.1;
    const { dest, t } = bus;

    const durations: Record<WeaponSfxKind, number> = {
      sidearm: 0.24, rapid: 0.14, scatter: 0.46, pulse: 0.26, rail: 0.55, heavy: 0.68,
      fire: 0.58, ice: 0.46, shock: 0.4, toxic: 0.52, gravity: 0.66, chrono: 0.58,
      quantum: 0.48, freedom: 0.7,
    };
    if (!this.reserveSfx(durations[kind])) return;

    switch (kind) {
      case 'rapid': {
        this.tone(dest, t, { type: 'square', freq: 1500 * vp, freqEnd: 640 * vp2, dur: 0.05, gain: 0.24 * g, attack: 0.002, filter: { type: 'bandpass', freq: 1400, q: 1.1 } });
        this.tone(dest, t, { type: 'triangle', freq: 900 * vp, freqEnd: 420, dur: 0.04, gain: 0.12 * g });
        this.noise(dest, t, { dur: 0.03, gain: 0.22 * g, color: 'white', filters: [{ type: 'highpass', freq: 3200 }] });
        break;
      }
      case 'scatter': {
        this.noise(dest, t, { dur: 0.36, gain: 0.62 * g, color: 'brown', filters: [{ type: 'lowpass', freq: 2100 * vp, freqEnd: 240, q: 0.8 }] });
        this.tone(dest, t, { type: 'sine', freq: 118 * vp, freqEnd: 36, dur: 0.32, gain: 0.7 * g, attack: 0.002 });
        this.tone(dest, t, { type: 'sawtooth', freq: 240 * vp, freqEnd: 68, dur: 0.17, gain: 0.24 * g, drive: 2 });
        this.noise(dest, t, { dur: 0.09, gain: 0.34 * g, color: 'white', filters: [{ type: 'bandpass', freq: 1400 * vp, q: 0.9 }] });
        break;
      }
      case 'pulse': {
        this.tone(dest, t, { type: 'sawtooth', freq: 1600 * vp, freqEnd: 190 * vp2, dur: 0.18, gain: 0.3 * g, filter: { type: 'bandpass', freq: 1500, freqEnd: 580, q: 3 } });
        this.tone(dest, t, { type: 'triangle', freq: 330 * vp, freqEnd: 118, dur: 0.13, gain: 0.22 * g });
        this.tone(dest, t + 0.01, { type: 'sine', freq: 2400 * vp, freqEnd: 880, dur: 0.1, gain: 0.1 * g });
        break;
      }
      case 'rail': {
        this.tone(dest, t, { type: 'sawtooth', freq: 3000 * vp, freqEnd: 260, glide: 0.07, dur: 0.12, gain: 0.22 * g, filter: { type: 'highpass', freq: 500 } });
        this.noise(dest, t, { dur: 0.14, gain: 0.46 * g, color: 'white', filters: [{ type: 'highpass', freq: 4200 }] });
        this.noise(dest, t + 0.02, { dur: 0.38, gain: 0.24 * g, color: 'pink', filters: [{ type: 'bandpass', freq: 5200 * vp, freqEnd: 1100, q: 1.4 }] });
        this.tone(dest, t, { type: 'sine', freq: 112 * vp, freqEnd: 38, dur: 0.3, gain: 0.6 * g, attack: 0.002 });
        this.tone(dest, t + 0.01, { type: 'square', freq: 520 * vp, dur: 0.05, gain: 0.1 * g });
        break;
      }
      case 'heavy': {
        this.tone(dest, t, { type: 'sine', freq: 100 * vp, freqEnd: 26, dur: 0.58, gain: 0.95 * g, attack: 0.002 });
        this.noise(dest, t, { dur: 0.46, gain: 0.6 * g, color: 'brown', filters: [{ type: 'lowpass', freq: 1000 * vp, freqEnd: 80, q: 0.9 }] });
        this.tone(dest, t, { type: 'sawtooth', freq: 180 * vp, freqEnd: 42, dur: 0.25, gain: 0.36 * g, drive: 2.5, filter: { type: 'lowpass', freq: 700 } });
        this.noise(dest, t, { dur: 0.08, gain: 0.3 * g, color: 'white', filters: [{ type: 'bandpass', freq: 1800 * vp, q: 0.8 }] });
        break;
      }
      case 'fire': {
        this.noise(dest, t, { dur: 0.5, gain: 0.5 * g, color: 'pink', attack: 0.045, filters: [{ type: 'bandpass', freq: 950 * vp, freqEnd: 230, q: 0.9 }] });
        this.noise(dest, t, { dur: 0.46, gain: 0.3 * g, color: 'brown', filters: [{ type: 'lowpass', freq: 520, freqEnd: 180 }] });
        this.noise(dest, t + 0.02, { dur: 0.32, gain: 0.16 * g, color: 'white', attack: 0.03, filters: [{ type: 'highpass', freq: 2600 }] });
        this.tone(dest, t, { type: 'sine', freq: 140 * vp, freqEnd: 70, dur: 0.2, gain: 0.16 * g, sustain: 0.4, release: 0.08 });
        break;
      }
      case 'ice': {
        this.tone(dest, t, { type: 'triangle', freq: 2400 * vp, dur: 0.12, gain: 0.16 * g });
        this.tone(dest, t + 0.03, { type: 'triangle', freq: 3300 * vp2, dur: 0.17, gain: 0.13 * g });
        this.tone(dest, t + 0.07, { type: 'sine', freq: 4200 * vp, freqEnd: 4350 * vp, dur: 0.3, gain: 0.11 * g });
        this.noise(dest, t, { dur: 0.23, gain: 0.38 * g, color: 'white', filters: [{ type: 'highpass', freq: 4800 }] });
        this.tone(dest, t, { type: 'sine', freq: 150 * vp, freqEnd: 68, dur: 0.16, gain: 0.35 * g });
        break;
      }
      case 'shock': {
        for (let i = 0; i < 4; i++) {
          const off = i * 0.048 + rnd() * 0.016;
          this.noise(dest, t + off, { dur: 0.05, gain: 0.34 * g, color: 'white', filters: [{ type: 'bandpass', freq: 2600 + rnd() * 2400, q: 4 }] });
          this.tone(dest, t + off, { type: 'sawtooth', freq: 160 + rnd() * 140, freqEnd: 70, dur: 0.045, gain: 0.16 * g, drive: 3 });
        }
        this.tone(dest, t, { type: 'sawtooth', freq: 130 * vp, freqEnd: 86, dur: 0.3, gain: 0.2 * g, drive: 3, filter: { type: 'bandpass', freq: 900, q: 1.2 } });
        this.tone(dest, t, { type: 'sine', freq: 66 * vp, dur: 0.22, gain: 0.2 * g });
        break;
      }
      case 'toxic': {
        this.noise(dest, t, { dur: 0.46, gain: 0.42 * g, color: 'pink', attack: 0.035, filters: [{ type: 'bandpass', freq: 3200 * vp, freqEnd: 1700, q: 1.2 }] });
        this.noise(dest, t + 0.04, { dur: 0.3, gain: 0.17 * g, color: 'white', attack: 0.05, filters: [{ type: 'highpass', freq: 4300 }] });
        this.tone(dest, t, { type: 'triangle', freq: 210 * vp, freqEnd: 95, dur: 0.34, gain: 0.2 * g, sustain: 0.5, release: 0.1 });
        this.tone(dest, t + 0.03, { type: 'sine', freq: 310 * vp2, freqEnd: 150, dur: 0.26, gain: 0.08 * g });
        break;
      }
      case 'gravity': {
        this.tone(dest, t, { type: 'sine', freq: 78 * vp, freqEnd: 22, dur: 0.6, gain: 0.85 * g, attack: 0.004 });
        this.tone(dest, t, { type: 'triangle', freq: 150 * vp, freqEnd: 46, dur: 0.36, gain: 0.34 * g });
        this.noise(dest, t, { dur: 0.36, gain: 0.3 * g, color: 'brown', attack: 0.06, filters: [{ type: 'lowpass', freq: 280 * vp, freqEnd: 80 }] });
        this.tone(dest, t + 0.05, { type: 'sine', freq: 300 * vp2, freqEnd: 60, dur: 0.26, gain: 0.12 * g });
        break;
      }
      case 'chrono': {
        this.tone(dest, t, { type: 'sine', freq: 240 * vp, freqEnd: 1500 * vp, glide: 0.22, dur: 0.27, gain: 0.24 * g, sustain: 0.6, release: 0.06 });
        this.tone(dest, t + 0.14, { type: 'triangle', freq: 1500 * vp, freqEnd: 360 * vp2, glide: 0.25, dur: 0.3, gain: 0.18 * g });
        this.noise(dest, t, { dur: 0.36, gain: 0.22 * g, color: 'white', attack: 0.06, filters: [{ type: 'bandpass', freq: 1600, freqEnd: 5400, q: 1.5, sweep: 0.8 }] });
        this.tone(dest, t + 0.3, { type: 'sine', freq: 520 * vp2, dur: 0.11, gain: 0.1 * g });
        break;
      }
      case 'quantum': {
        const pings = [1320, 1760, 2640, 3520];
        for (let i = 0; i < pings.length; i++) {
          this.tone(dest, t + i * 0.028, {
            type: i % 2 === 0 ? 'sine' : 'triangle',
            freq: pings[i] * vp * (1 + (rnd() - 0.5) * 0.02),
            dur: 0.18 + i * 0.035,
            gain: (0.12 - i * 0.012) * g,
          });
        }
        this.noise(dest, t, { dur: 0.28, gain: 0.15 * g, color: 'white', attack: 0.03, filters: [{ type: 'highpass', freq: 6200 }] });
        this.tone(dest, t, { type: 'sine', freq: 660 * vp, dur: 0.2, gain: 0.09 * g });
        break;
      }
      case 'freedom': {
        const roots = [40, 47, 52, 64];
        for (let i = 0; i < roots.length; i++) {
          const f = midiToFreq(roots[i]) * vp;
          this.tone(dest, t, {
            type: 'sawtooth', freq: f, detune: -6, dur: 0.62, gain: (i === 3 ? 0.06 : 0.15) * g,
            attack: 0.006, sustain: 0.55, decay: 0.12, release: 0.12,
            filter: { type: 'lowpass', freq: 2300, freqEnd: 900, q: 1.1 }, drive: 5,
          });
          this.tone(dest, t, {
            type: 'sawtooth', freq: f, detune: 7, dur: 0.62, gain: (i === 3 ? 0.05 : 0.12) * g,
            attack: 0.006, sustain: 0.5, decay: 0.12, release: 0.12,
            filter: { type: 'lowpass', freq: 2100, freqEnd: 800, q: 1.1 }, drive: 4,
          });
        }
        this.tone(dest, t, { type: 'square', freq: midiToFreq(40) * vp, dur: 0.52, gain: 0.11 * g, sustain: 0.6, release: 0.1, filter: { type: 'lowpass', freq: 420 } });
        this.noise(dest, t, { dur: 0.035, gain: 0.3 * g, color: 'white', filters: [{ type: 'highpass', freq: 2500 }] });
        break;
      }
      case 'sidearm':
      default: {
        this.noise(dest, t, { dur: 0.075, gain: 0.5 * g, color: 'white', rate: 1.4, filters: [{ type: 'bandpass', freq: 2400 * vp, q: 0.9 }] });
        this.tone(dest, t, { type: 'square', freq: 950 * vp, freqEnd: 170, dur: 0.085, gain: 0.26 * g });
        this.tone(dest, t, { type: 'sine', freq: 190 * vp, freqEnd: 62, dur: 0.15, gain: 0.5 * g, attack: 0.002 });
        this.tone(dest, t, { type: 'sawtooth', freq: 430 * vp2, dur: 0.045, gain: 0.1 * g, filter: { type: 'highpass', freq: 300 } });
        break;
      }
    }
  }

  playDryFire(): void {
    const bus = this.sfxBus();
    if (!bus || !this.reserveSfx(0.09)) return;
    this.tone(bus.dest, bus.t, { type: 'square', freq: 1800, freqEnd: 900, dur: 0.028, gain: 0.14 });
    this.noise(bus.dest, bus.t, { dur: 0.025, gain: 0.14, color: 'white', filters: [{ type: 'highpass', freq: 2600 }] });
  }

  playReload(profile?: string): void {
    const bus = this.sfxBus();
    if (!bus || !this.reserveSfx(0.75)) return;
    const rnd = makeRng(hashString(`reload:${profile ?? 'default'}`));
    const pitch = 0.9 + rnd() * 0.25;
    const { dest, t } = bus;
    // Mag release click.
    this.noise(dest, t, { dur: 0.03, gain: 0.3, color: 'white', filters: [{ type: 'bandpass', freq: 2400 * pitch, q: 2 }] });
    this.tone(dest, t, { type: 'square', freq: 520 * pitch, freqEnd: 310, dur: 0.045, gain: 0.14 });
    // Magazine slide.
    this.noise(dest, t + 0.14, { dur: 0.15, gain: 0.22, color: 'pink', attack: 0.03, filters: [{ type: 'bandpass', freq: 900 * pitch, freqEnd: 1500 * pitch, q: 1.4 }] });
    this.tone(dest, t + 0.2, { type: 'triangle', freq: 220 * pitch, freqEnd: 160, dur: 0.1, gain: 0.12 });
    // Insert + lock.
    this.tone(dest, t + 0.4, { type: 'square', freq: 300 * pitch, freqEnd: 480 * pitch, dur: 0.04, gain: 0.16 });
    this.noise(dest, t + 0.46, { dur: 0.035, gain: 0.32, color: 'white', filters: [{ type: 'bandpass', freq: 2900 * pitch, q: 1.8 }] });
    this.tone(dest, t + 0.52, { type: 'triangle', freq: 880 * pitch, freqEnd: 1320 * pitch, dur: 0.07, gain: 0.1 });
  }

  playWeaponSwitch(): void {
    const bus = this.sfxBus();
    if (!bus || !this.reserveSfx(0.42)) return;
    const { dest, t } = bus;
    this.noise(dest, t, { dur: 0.14, gain: 0.2, color: 'pink', attack: 0.02, filters: [{ type: 'bandpass', freq: 1100, freqEnd: 2300, q: 1.2 }] });
    this.tone(dest, t + 0.06, { type: 'square', freq: 660, freqEnd: 420, dur: 0.04, gain: 0.12 });
    this.noise(dest, t + 0.2, { dur: 0.03, gain: 0.26, color: 'white', filters: [{ type: 'bandpass', freq: 2600, q: 1.8 }] });
    this.tone(dest, t + 0.24, { type: 'triangle', freq: 520, freqEnd: 980, dur: 0.1, gain: 0.12 });
  }

  // -------------------------------------------------------------------------
  // SFX: combat feedback
  // -------------------------------------------------------------------------

  playEnemyHit(element = 'none', crit = false): void {
    const bus = this.sfxBus();
    if (!bus || !this.reserveSfx(0.34)) return;
    const { dest, t } = bus;
    const g = crit ? 1.2 : 1;
    // Base impact thud.
    this.noise(dest, t, { dur: 0.065, gain: 0.34 * g, color: 'white', filters: [{ type: 'bandpass', freq: crit ? 1900 : 1300, q: 1.1 }] });
    this.tone(dest, t, { type: 'triangle', freq: crit ? 320 : 250, freqEnd: 115, dur: 0.09, gain: 0.28 * g });
    if (crit) {
      this.tone(dest, t, { type: 'sine', freq: 1320, freqEnd: 1980, dur: 0.09, gain: 0.14 });
      this.tone(dest, t + 0.02, { type: 'triangle', freq: 2640, dur: 0.12, gain: 0.08 });
    }
    switch ((element || '').toLowerCase()) {
      case 'fire':
        this.noise(dest, t + 0.01, { dur: 0.18, gain: 0.18, color: 'white', attack: 0.01, filters: [{ type: 'highpass', freq: 3200 }] });
        this.tone(dest, t, { type: 'sine', freq: 180, freqEnd: 80, dur: 0.18, gain: 0.12 });
        break;
      case 'ice':
        this.tone(dest, t + 0.02, { type: 'triangle', freq: 2500, freqEnd: 3100, dur: 0.14, gain: 0.14 });
        this.noise(dest, t + 0.02, { dur: 0.12, gain: 0.12, color: 'white', filters: [{ type: 'highpass', freq: 5200 }] });
        break;
      case 'shock':
        this.tone(dest, t + 0.01, { type: 'sawtooth', freq: 140, freqEnd: 90, dur: 0.14, gain: 0.2, drive: 3 });
        this.noise(dest, t + 0.03, { dur: 0.08, gain: 0.16, color: 'white', filters: [{ type: 'bandpass', freq: 3200, q: 4 }] });
        break;
      case 'toxic':
        this.noise(dest, t + 0.02, { dur: 0.18, gain: 0.16, color: 'pink', attack: 0.02, filters: [{ type: 'bandpass', freq: 2800, freqEnd: 1600, q: 1.4 }] });
        break;
      case 'gravity':
        this.tone(dest, t, { type: 'sine', freq: 90, freqEnd: 34, dur: 0.26, gain: 0.32 });
        break;
      case 'time':
      case 'chrono':
        this.tone(dest, t + 0.02, { type: 'sine', freq: 500, freqEnd: 260, dur: 0.2, gain: 0.12 });
        break;
      case 'quantum':
        this.tone(dest, t + 0.02, { type: 'sine', freq: 2200, freqEnd: 2800, dur: 0.12, gain: 0.11 });
        break;
      case 'freedom':
        this.tone(dest, t + 0.02, { type: 'sawtooth', freq: midiToFreq(52), dur: 0.26, gain: 0.16, drive: 4, sustain: 0.4, release: 0.08, filter: { type: 'lowpass', freq: 1800 } });
        this.tone(dest, t + 0.02, { type: 'sawtooth', freq: midiToFreq(59), dur: 0.26, gain: 0.12, drive: 4, sustain: 0.4, release: 0.08, filter: { type: 'lowpass', freq: 1800 } });
        break;
      default:
        break;
    }
  }

  playEnemyDefeated(big = false): void {
    const bus = this.sfxBus();
    if (!bus || !this.reserveSfx(big ? 0.75 : 0.4)) return;
    const { dest, t } = bus;
    this.tone(dest, t, { type: 'square', freq: 620, freqEnd: 180, dur: 0.18, gain: 0.14 });
    this.noise(dest, t + 0.04, { dur: 0.2, gain: 0.26, color: 'white', filters: [{ type: 'bandpass', freq: 1800, freqEnd: 600, q: 0.9 }] });
    if (big) {
      this.tone(dest, t, { type: 'sine', freq: 110, freqEnd: 32, dur: 0.5, gain: 0.6 });
      this.noise(dest, t, { dur: 0.4, gain: 0.34, color: 'brown', filters: [{ type: 'lowpass', freq: 900, freqEnd: 120 }] });
      this.tone(dest, t + 0.18, { type: 'triangle', freq: 440, freqEnd: 880, dur: 0.25, gain: 0.1 });
    }
  }

  playEnemyTelegraph(kind = 'default'): void {
    const bus = this.sfxBus();
    if (!bus || !this.reserveSfx(0.42)) return;
    const { dest, t } = bus;
    const k = (kind || 'default').toLowerCase();
    if (k.includes('boss')) {
      this.tone(dest, t, { type: 'sawtooth', freq: 98, freqEnd: 146, dur: 0.28, gain: 0.2, sustain: 0.6, release: 0.08, filter: { type: 'lowpass', freq: 900 } });
      this.tone(dest, t + 0.14, { type: 'square', freq: 146, freqEnd: 110, dur: 0.16, gain: 0.12 });
    } else if (k.includes('charge') || k.includes('rush')) {
      this.tone(dest, t, { type: 'sawtooth', freq: 180, freqEnd: 720, dur: 0.28, gain: 0.16, drive: 2 });
    } else if (k.includes('range') || k.includes('shoot') || k.includes('aim')) {
      this.tone(dest, t, { type: 'square', freq: 1320, freqEnd: 1320, dur: 0.05, gain: 0.1 });
      this.tone(dest, t + 0.1, { type: 'square', freq: 1320, freqEnd: 1320, dur: 0.05, gain: 0.1 });
    } else if (k.includes('melee') || k.includes('swing')) {
      this.noise(dest, t, { dur: 0.16, gain: 0.2, color: 'pink', attack: 0.04, filters: [{ type: 'bandpass', freq: 900, freqEnd: 2400, q: 1.5 }] });
    } else {
      this.tone(dest, t, { type: 'square', freq: 620, dur: 0.07, gain: 0.11, sustain: 0.7, release: 0.02 });
      this.tone(dest, t + 0.1, { type: 'square', freq: 830, dur: 0.07, gain: 0.11, sustain: 0.7, release: 0.02 });
    }
  }

  playPlayerHit(): void {
    const bus = this.sfxBus();
    if (!bus || !this.reserveSfx(0.28)) return;
    const { dest, t } = bus;
    this.noise(dest, t, { dur: 0.13, gain: 0.4, color: 'brown', filters: [{ type: 'lowpass', freq: 700, freqEnd: 250 }] });
    this.tone(dest, t, { type: 'sine', freq: 140, freqEnd: 68, dur: 0.2, gain: 0.5 });
    this.tone(dest, t, { type: 'square', freq: 220, freqEnd: 90, dur: 0.1, gain: 0.16, drive: 3 });
  }

  playBossStinger(bossId = 'boss'): void {
    const bus = this.sfxBus();
    if (!bus || !this.reserveSfx(1.45)) return;
    const { dest, t } = bus;
    const rnd = makeRng(hashString(`boss:${bossId}`));
    const root = 36 + Math.floor(rnd() * 5); // low C2..E2-ish
    const chord = [0, 3, 7, 12]; // minor stinger
    this.tone(dest, t, { type: 'sine', freq: 82, freqEnd: 34, dur: 0.7, gain: 0.75 });
    this.noise(dest, t, { dur: 0.6, gain: 0.3, color: 'brown', filters: [{ type: 'lowpass', freq: 500, freqEnd: 120 }] });
    for (let i = 0; i < chord.length; i++) {
      const f = midiToFreq(root + chord[i] + 12);
      this.tone(dest, t + i * 0.05, {
        type: 'sawtooth', freq: f, detune: i % 2 === 0 ? -6 : 6, dur: 1.1, gain: 0.16,
        attack: 0.02, decay: 0.2, sustain: 0.65, release: 0.25,
        filter: { type: 'lowpass', freq: 1500, freqEnd: 700, q: 1.2 }, drive: 3,
      });
    }
    this.tone(dest, t + 0.55, { type: 'sawtooth', freq: midiToFreq(root + 15), dur: 0.75, gain: 0.14, decay: 0.1, sustain: 0.6, release: 0.2, filter: { type: 'lowpass', freq: 2000 }, drive: 3 });
    this.noise(dest, t, { dur: 0.55, gain: 0.18, color: 'white', filters: [{ type: 'highpass', freq: 4200 }] });
  }

  playBossDefeated(): void {
    const bus = this.sfxBus();
    if (!bus || !this.reserveSfx(2.1)) return;
    const { dest, t } = bus;
    this.tone(dest, t, { type: 'sine', freq: 105, freqEnd: 28, dur: 0.9, gain: 0.85 });
    this.noise(dest, t, { dur: 0.8, gain: 0.4, color: 'brown', filters: [{ type: 'lowpass', freq: 1100, freqEnd: 90 }] });
    this.noise(dest, t, { dur: 0.75, gain: 0.22, color: 'white', filters: [{ type: 'highpass', freq: 3800 }] });
    const fanfare = [60, 64, 67, 72, 76];
    for (let i = 0; i < fanfare.length; i++) {
      const f = midiToFreq(fanfare[i]);
      this.tone(dest, t + 0.28 + i * 0.16, {
        type: 'sawtooth', freq: f, dur: i === fanfare.length - 1 ? 0.85 : 0.24, gain: 0.16,
        sustain: 0.65, decay: 0.06, release: 0.08, filter: { type: 'lowpass', freq: 2600 }, drive: 3,
      });
      this.tone(dest, t + 0.28 + i * 0.16, { type: 'triangle', freq: f * 2, dur: 0.2, gain: 0.07 });
    }
  }

  // -------------------------------------------------------------------------
  // SFX: abilities
  // -------------------------------------------------------------------------

  playAbility(id: AbilityId): void {
    const bus = this.sfxBus();
    if (!bus || !this.reserveSfx(1.25)) return;
    const { dest, t } = bus;
    switch (id) {
      case 'bullet-time':
        this.tone(dest, t, { type: 'sine', freq: 880, freqEnd: 110, glide: 0.6, dur: 0.7, gain: 0.32, sustain: 0.5, release: 0.15 });
        this.tone(dest, t + 0.05, { type: 'triangle', freq: 1760, freqEnd: 220, glide: 0.55, dur: 0.6, gain: 0.12 });
        this.noise(dest, t, { dur: 0.65, gain: 0.24, color: 'pink', attack: 0.08, filters: [{ type: 'bandpass', freq: 3200, freqEnd: 380, q: 1.6, sweep: 0.9 }] });
        this.tone(dest, t + 0.55, { type: 'sine', freq: 98, dur: 0.35, gain: 0.28 });
        break;
      case 'freedom-overdrive': {
        const roots = [40, 47, 52, 59];
        for (const r of roots) {
          this.tone(dest, t, { type: 'sawtooth', freq: midiToFreq(r), dur: 0.95, gain: 0.16, sustain: 0.6, decay: 0.1, release: 0.25, filter: { type: 'lowpass', freq: 2500, freqEnd: 1200, q: 1.2 }, drive: 5 });
          this.tone(dest, t, { type: 'sawtooth', freq: midiToFreq(r), detune: 9, dur: 0.95, gain: 0.1, sustain: 0.55, decay: 0.1, release: 0.25, filter: { type: 'lowpass', freq: 2200 }, drive: 4 });
        }
        // Rising rock lick.
        const lick = [64, 67, 71, 76, 79];
        for (let i = 0; i < lick.length; i++) {
          this.tone(dest, t + 0.16 + i * 0.1, { type: 'sawtooth', freq: midiToFreq(lick[i]), dur: 0.14, gain: 0.14, filter: { type: 'lowpass', freq: 3000 }, drive: 4 });
        }
        this.noise(dest, t, { dur: 0.18, gain: 0.26, color: 'white', filters: [{ type: 'highpass', freq: 3600 }] });
        this.tone(dest, t, { type: 'sine', freq: 96, freqEnd: 42, dur: 0.5, gain: 0.5 });
        break;
      }
      case 'eagle-vision':
        // Eagle cry: two falling-then-rising bends with breath noise.
        this.tone(dest, t, { type: 'sawtooth', freq: 2300, freqEnd: 1350, glide: 0.28, dur: 0.36, gain: 0.2, filter: { type: 'bandpass', freq: 2100, q: 2.2 } });
        this.tone(dest, t + 0.3, { type: 'sawtooth', freq: 1900, freqEnd: 980, glide: 0.32, dur: 0.44, gain: 0.18, filter: { type: 'bandpass', freq: 1800, q: 2 } });
        this.noise(dest, t, { dur: 0.45, gain: 0.16, color: 'white', attack: 0.04, filters: [{ type: 'bandpass', freq: 2800, freqEnd: 1500, q: 2.4 }] });
        this.tone(dest, t + 0.52, { type: 'sine', freq: 1760, dur: 0.3, gain: 0.08 });
        break;
      case 'gravity-vacation':
        this.tone(dest, t, { type: 'sine', freq: 64, freqEnd: 28, dur: 0.85, gain: 0.7 });
        this.tone(dest, t + 0.05, { type: 'triangle', freq: 160, freqEnd: 1240, glide: 0.5, dur: 0.55, gain: 0.16, sustain: 0.5, release: 0.1 });
        this.noise(dest, t, { dur: 0.7, gain: 0.26, color: 'brown', attack: 0.2, filters: [{ type: 'lowpass', freq: 140, freqEnd: 900, q: 1.2, sweep: 0.8 }] });
        break;
      case 'american-dream':
        // Bright cash-register bell + major chord fanfare.
        this.tone(dest, t, { type: 'triangle', freq: 1568, dur: 0.16, gain: 0.16 });
        this.tone(dest, t + 0.09, { type: 'triangle', freq: 2093, dur: 0.3, gain: 0.16 });
        this.noise(dest, t, { dur: 0.08, gain: 0.14, color: 'white', filters: [{ type: 'highpass', freq: 5000 }] });
        for (const [i, m] of [60, 64, 67, 72].entries()) {
          this.tone(dest, t + 0.22 + i * 0.06, { type: 'square', freq: midiToFreq(m), dur: 0.5, gain: 0.1, sustain: 0.55, release: 0.15, filter: { type: 'lowpass', freq: 3200 } });
        }
        this.tone(dest, t + 0.22, { type: 'sine', freq: midiToFreq(48), dur: 0.55, gain: 0.3 });
        break;
      default:
        this.tone(dest, t, { type: 'triangle', freq: 440, freqEnd: 880, dur: 0.3, gain: 0.2 });
        break;
    }
  }

  playAbilityEnd(id: AbilityId): void {
    const bus = this.sfxBus();
    if (!bus || !this.reserveSfx(0.6)) return;
    const { dest, t } = bus;
    switch (id) {
      case 'bullet-time':
        this.tone(dest, t, { type: 'sine', freq: 140, freqEnd: 720, glide: 0.3, dur: 0.38, gain: 0.24 });
        this.noise(dest, t, { dur: 0.32, gain: 0.16, color: 'pink', attack: 0.03, filters: [{ type: 'bandpass', freq: 500, freqEnd: 3000, q: 1.4 }] });
        break;
      case 'freedom-overdrive':
        this.tone(dest, t, { type: 'sawtooth', freq: midiToFreq(52), dur: 0.42, gain: 0.15, sustain: 0.5, release: 0.15, filter: { type: 'lowpass', freq: 2000, freqEnd: 600 }, drive: 4 });
        this.tone(dest, t, { type: 'sawtooth', freq: midiToFreq(59), dur: 0.42, gain: 0.1, sustain: 0.5, release: 0.15, filter: { type: 'lowpass', freq: 1800, freqEnd: 500 }, drive: 3 });
        break;
      case 'eagle-vision':
        this.tone(dest, t, { type: 'triangle', freq: 1700, freqEnd: 820, dur: 0.3, gain: 0.14 });
        this.noise(dest, t, { dur: 0.25, gain: 0.1, color: 'white', attack: 0.03, filters: [{ type: 'highpass', freq: 3000 }] });
        break;
      case 'gravity-vacation':
        this.tone(dest, t, { type: 'sine', freq: 60, freqEnd: 120, dur: 0.35, gain: 0.3 });
        this.noise(dest, t, { dur: 0.3, gain: 0.18, color: 'brown', filters: [{ type: 'lowpass', freq: 400 }] });
        break;
      case 'american-dream':
        this.tone(dest, t, { type: 'triangle', freq: 2093, dur: 0.18, gain: 0.13 });
        this.tone(dest, t + 0.08, { type: 'triangle', freq: 1568, dur: 0.28, gain: 0.12 });
        break;
      default:
        this.tone(dest, t, { type: 'triangle', freq: 660, freqEnd: 330, dur: 0.25, gain: 0.16 });
        break;
    }
  }

  // -------------------------------------------------------------------------
  // SFX: radio / mission / garage / collectibles / stings
  // -------------------------------------------------------------------------

  playRadioBlip(speaker = 'dispatch'): void {
    const bus = this.sfxBus();
    if (!bus || !this.reserveSfx(0.22)) return;
    const { dest, t } = bus;
    const h = hashString(`radio:${speaker}`);
    const base = 760 + (h % 5) * 70;
    this.noise(dest, t, { dur: 0.055, gain: 0.16, color: 'white', filters: [{ type: 'bandpass', freq: 1900 + (h % 7) * 120, q: 2.4 }] });
    this.tone(dest, t + 0.02, { type: 'square', freq: base, dur: 0.055, gain: 0.1, sustain: 0.7, release: 0.015 });
    this.tone(dest, t + 0.1, { type: 'square', freq: base * 1.25, dur: 0.07, gain: 0.09, sustain: 0.7, release: 0.02 });
    this.noise(dest, t + 0.15, { dur: 0.04, gain: 0.1, color: 'white', filters: [{ type: 'bandpass', freq: 2300, q: 2 }] });
  }

  playMissionStart(): void {
    const bus = this.sfxBus();
    if (!bus || !this.reserveSfx(1.25)) return;
    const { dest, t } = bus;
    this.noise(dest, t, { dur: 0.3, gain: 0.2, color: 'pink', attack: 0.05, filters: [{ type: 'bandpass', freq: 700, freqEnd: 3600, q: 1.2, sweep: 0.8 }] });
    this.tone(dest, t + 0.12, { type: 'sine', freq: 110, freqEnd: 40, dur: 0.3, gain: 0.5 });
    const notes = [57, 64, 69, 76];
    for (let i = 0; i < notes.length; i++) {
      this.tone(dest, t + 0.14 + i * 0.12, {
        type: 'sawtooth', freq: midiToFreq(notes[i]), dur: i === notes.length - 1 ? 0.55 : 0.15, gain: 0.13,
        sustain: 0.6, decay: 0.05, release: 0.08, filter: { type: 'lowpass', freq: 2600 }, drive: 3,
      });
    }
  }

  playMissionComplete(rating = 'A'): void {
    const bus = this.sfxBus();
    if (!bus || !this.reserveSfx(1.85)) return;
    const { dest, t } = bus;
    const r = String(rating).toUpperCase();
    const sequences: Record<string, number[]> = {
      S: [60, 64, 67, 72, 76, 79, 84],
      A: [60, 64, 67, 72, 76],
      B: [60, 64, 67, 72],
      C: [60, 64, 67],
    };
    const seq = sequences[r] ?? sequences.A;
    for (let i = 0; i < seq.length; i++) {
      const last = i === seq.length - 1;
      const f = midiToFreq(seq[i]);
      this.tone(dest, t + i * 0.13, {
        type: 'sawtooth', freq: f, dur: last ? 0.75 : 0.17, gain: 0.15, sustain: 0.6, decay: 0.05, release: 0.1,
        filter: { type: 'lowpass', freq: 2800 }, drive: 2.5,
      });
      this.tone(dest, t + i * 0.13, { type: 'triangle', freq: f * 2, dur: 0.16, gain: 0.06 });
    }
    const end = t + seq.length * 0.13;
    this.tone(dest, end, { type: 'sine', freq: 92, freqEnd: 44, dur: 0.5, gain: 0.5 });
    this.noise(dest, end, { dur: 0.55, gain: 0.2, color: 'white', filters: [{ type: 'highpass', freq: 4200 }] });
    if (r === 'S') {
      for (let i = 0; i < 4; i++) this.tone(dest, end + 0.1 + i * 0.08, { type: 'sine', freq: midiToFreq(88 + i * 3), dur: 0.16, gain: 0.06 });
    }
  }

  playMissionFail(): void {
    const bus = this.sfxBus();
    if (!bus || !this.reserveSfx(1.3)) return;
    const { dest, t } = bus;
    this.tone(dest, t, { type: 'sine', freq: 96, freqEnd: 34, dur: 0.7, gain: 0.6 });
    this.noise(dest, t, { dur: 0.5, gain: 0.22, color: 'brown', filters: [{ type: 'lowpass', freq: 600, freqEnd: 120 }] });
    const notes = [64, 60, 57, 52];
    for (let i = 0; i < notes.length; i++) {
      this.tone(dest, t + 0.1 + i * 0.2, {
        type: 'sawtooth', freq: midiToFreq(notes[i]), dur: i === notes.length - 1 ? 0.55 : 0.22, gain: 0.14,
        sustain: 0.55, decay: 0.07, release: 0.14, filter: { type: 'lowpass', freq: 1400, freqEnd: 600 }, drive: 2.5,
      });
    }
  }

  playPickup(rarity = 'common'): void {
    const bus = this.sfxBus();
    if (!bus || !this.reserveSfx(1.2)) return;
    const { dest, t } = bus;
    const r = (rarity || 'common').toLowerCase();
    let seq: number[];
    if (r.includes('unconstitutionally') || r.includes('power')) seq = [72, 76, 79, 84, 88, 91, 96];
    else if (r.includes('legendary')) seq = [72, 76, 79, 84, 88];
    else if (r.includes('epic')) seq = [69, 72, 76, 81];
    else if (r.includes('rare')) seq = [67, 71, 74, 79];
    else if (r.includes('uncommon')) seq = [64, 67, 72];
    else seq = [67, 72];
    for (let i = 0; i < seq.length; i++) {
      const last = i === seq.length - 1;
      this.tone(dest, t + i * 0.065, { type: 'triangle', freq: midiToFreq(seq[i]), dur: last ? 0.55 : 0.14, gain: 0.14, decay: 0.04, sustain: 0.35, release: 0.12 });
      this.tone(dest, t + i * 0.065, { type: 'sine', freq: midiToFreq(seq[i]) * 2, dur: 0.12, gain: 0.05 });
    }
    if (r.includes('legendary') || r.includes('unconstitutionally') || r.includes('power')) {
      this.noise(dest, t + 0.1, { dur: 0.6, gain: 0.12, color: 'white', attack: 0.1, filters: [{ type: 'highpass', freq: 6000 }] });
    }
  }

  playUpgrade(): void {
    const bus = this.sfxBus();
    if (!bus || !this.reserveSfx(0.95)) return;
    const { dest, t } = bus;
    // Ratchet clicks.
    for (let i = 0; i < 4; i++) {
      this.noise(dest, t + i * 0.045, { dur: 0.02, gain: 0.2, color: 'white', filters: [{ type: 'bandpass', freq: 2200 + i * 260, q: 2.4 }] });
      this.tone(dest, t + i * 0.045, { type: 'square', freq: 420 + i * 90, dur: 0.025, gain: 0.08 });
    }
    // Rising arpeggio + sparkle.
    const notes = [60, 64, 67, 72, 76];
    for (let i = 0; i < notes.length; i++) {
      this.tone(dest, t + 0.2 + i * 0.075, {
        type: 'sawtooth', freq: midiToFreq(notes[i]), dur: i === notes.length - 1 ? 0.35 : 0.12, gain: 0.11,
        sustain: 0.5, decay: 0.04, release: 0.08, filter: { type: 'lowpass', freq: 2800 }, drive: 2.5,
      });
    }
    this.noise(dest, t + 0.45, { dur: 0.35, gain: 0.1, color: 'white', attack: 0.04, filters: [{ type: 'highpass', freq: 5200 }] });
  }

  playWorkbenchClick(kind = 'click'): void {
    const bus = this.sfxBus();
    if (!bus || !this.reserveSfx(0.09)) return;
    const k = (kind || 'click').toLowerCase();
    const h = hashString(`wb:${k}`);
    const freq = k.includes('back') || k.includes('close') ? 620 : k.includes('tab') ? 980 : k.includes('apply') || k.includes('confirm') ? 1180 : 860;
    this.tone(bus.dest, bus.t, { type: 'triangle', freq: freq + (h % 5) * 22, freqEnd: freq * 0.72, dur: 0.045, gain: 0.14 });
    this.noise(bus.dest, bus.t, { dur: 0.02, gain: 0.1, color: 'white', filters: [{ type: 'bandpass', freq: 2600, q: 2 }] });
  }

  playWorkbenchApply(): void {
    const bus = this.sfxBus();
    if (!bus || !this.reserveSfx(0.8)) return;
    const { dest, t } = bus;
    this.noise(dest, t, { dur: 0.14, gain: 0.18, color: 'pink', attack: 0.02, filters: [{ type: 'bandpass', freq: 1300, freqEnd: 2900, q: 1.3 }] });
    this.tone(dest, t + 0.1, { type: 'square', freq: 660, dur: 0.07, gain: 0.1, sustain: 0.6, release: 0.02 });
    this.tone(dest, t + 0.2, { type: 'square', freq: 990, dur: 0.14, gain: 0.11, sustain: 0.6, release: 0.05 });
    this.tone(dest, t + 0.3, { type: 'sawtooth', freq: midiToFreq(64), dur: 0.32, gain: 0.11, sustain: 0.5, release: 0.12, filter: { type: 'lowpass', freq: 2400 }, drive: 2.5 });
    this.noise(dest, t + 0.12, { dur: 0.03, gain: 0.26, color: 'white', filters: [{ type: 'bandpass', freq: 2800, q: 2 }] });
  }

  playComicSting(): void {
    const bus = this.sfxBus();
    if (!bus || !this.reserveSfx(0.75)) return;
    const { dest, t } = bus;
    this.noise(dest, t, { dur: 0.3, gain: 0.2, color: 'white', rate: 1.6, filters: [{ type: 'bandpass', freq: 1600, freqEnd: 4200, q: 1.3 }] });
    this.tone(dest, t, { type: 'sawtooth', freq: midiToFreq(48), dur: 0.32, gain: 0.18, sustain: 0.5, release: 0.1, filter: { type: 'lowpass', freq: 1700 }, drive: 4 });
    this.tone(dest, t + 0.06, { type: 'sawtooth', freq: midiToFreq(55), dur: 0.3, gain: 0.14, sustain: 0.5, release: 0.1, filter: { type: 'lowpass', freq: 1900 }, drive: 4 });
    this.tone(dest, t + 0.14, { type: 'sawtooth', freq: midiToFreq(60), dur: 0.42, gain: 0.16, sustain: 0.55, release: 0.14, filter: { type: 'lowpass', freq: 2400 }, drive: 4 });
    this.tone(dest, t, { type: 'sine', freq: 120, freqEnd: 40, dur: 0.4, gain: 0.5 });
  }

  playEagleScreech(): void {
    const bus = this.sfxBus();
    if (!bus || !this.reserveSfx(1.0)) return;
    const { dest, t } = bus;
    this.tone(dest, t, { type: 'sawtooth', freq: 2500, freqEnd: 1500, glide: 0.14, dur: 0.2, gain: 0.16, filter: { type: 'bandpass', freq: 2300, q: 3 } });
    this.tone(dest, t + 0.16, { type: 'sawtooth', freq: 1900, freqEnd: 1300, glide: 0.12, dur: 0.2, gain: 0.15, filter: { type: 'bandpass', freq: 2200, q: 3 } });
    this.tone(dest, t + 0.36, { type: 'sawtooth', freq: 2400, freqEnd: 1000, glide: 0.45, dur: 0.55, gain: 0.17, filter: { type: 'bandpass', freq: 1900, q: 2.6 } });
    this.noise(dest, t, { dur: 0.85, gain: 0.14, color: 'white', attack: 0.05, filters: [{ type: 'bandpass', freq: 3000, freqEnd: 1400, q: 2.2, sweep: 0.9 }] });
  }

  playFirework(): void {
    const bus = this.sfxBus();
    if (!bus || !this.reserveSfx(1.25)) return;
    const { dest, t } = bus;
    // Whistle up.
    this.tone(dest, t, { type: 'sine', freq: 600, freqEnd: 2400, glide: 0.45, dur: 0.5, gain: 0.12, sustain: 0.4, release: 0.05 });
    this.noise(dest, t, { dur: 0.45, gain: 0.08, color: 'white', attack: 0.1, filters: [{ type: 'bandpass', freq: 1200, freqEnd: 4200, q: 3 }] });
    // Burst + crackles.
    this.noise(dest, t + 0.5, { dur: 0.35, gain: 0.45, color: 'white', filters: [{ type: 'lowpass', freq: 3800, freqEnd: 600 }] });
    this.tone(dest, t + 0.5, { type: 'sine', freq: 130, freqEnd: 44, dur: 0.3, gain: 0.45 });
    const rnd = makeRng(0xf1ee);
    for (let i = 0; i < 6; i++) {
      const off = 0.58 + rnd() * 0.42;
      this.noise(dest, t + off, { dur: 0.025, gain: 0.16, color: 'white', filters: [{ type: 'bandpass', freq: 3200 + rnd() * 2400, q: 3 }] });
    }
  }

  playGuitarStinger(index = 0): void {
    const bus = this.sfxBus();
    if (!bus || !this.reserveSfx(1.15)) return;
    const { dest, t } = bus;
    const idx = Math.abs(Math.floor(finite(index, 0))) % 4;
    const roots = [40, 43, 45, 38][idx];
    const accents = [52, 55, 57, 50][idx];
    // Distorted power chord.
    for (const [m, gain] of [
      [roots, 0.16],
      [roots + 7, 0.13],
      [roots + 12, 0.12],
      [accents + 12, 0.08],
    ] as const) {
      this.tone(dest, t, {
        type: 'sawtooth', freq: midiToFreq(m), dur: 1.0, gain, attack: 0.006, decay: 0.15, sustain: 0.55, release: 0.22,
        filter: { type: 'lowpass', freq: 2600, freqEnd: 900, q: 1.2 }, drive: 6,
      });
    }
    // Short lead lick specific to the index.
    const licks: number[][] = [
      [64, 67, 71, 76],
      [67, 70, 74, 79],
      [69, 72, 76, 81],
      [62, 67, 70, 74],
    ];
    const lick = licks[idx];
    for (let i = 0; i < lick.length; i++) {
      this.tone(dest, t + 0.24 + i * 0.1, {
        type: 'sawtooth', freq: midiToFreq(lick[i]), dur: i === lick.length - 1 ? 0.4 : 0.12, gain: 0.1,
        filter: { type: 'lowpass', freq: 3000 }, drive: 5,
      });
    }
    this.noise(dest, t, { dur: 0.06, gain: 0.24, color: 'white', filters: [{ type: 'highpass', freq: 2800 }] });
  }

  // -------------------------------------------------------------------------
  // Dynamic music
  // -------------------------------------------------------------------------

  /** Update the music state (partial patches merge with the current state). */
  setMusicState(state: OperationMusicState): void {
    if (this.disposed) return;
    const prevTrack = this.track;
    const prevPlaying = this.playing;

    if (typeof state.playing === 'boolean') this.playing = state.playing;
    if (isTrackId(state.track)) {
      this.track = state.track;
    } else if (state.mode && MODE_DEFAULT_TRACK[state.mode]) {
      // Unknown/missing track (e.g. legacy base-game track ids): use the mode's signature style.
      this.track = MODE_DEFAULT_TRACK[state.mode];
    }
    if (typeof state.intensity === 'number' && Number.isFinite(state.intensity)) {
      this.baseIntensity = clamp01(state.intensity);
    }
    if (state.mode) this.mode = state.mode;
    if (typeof state.bossActive === 'boolean') this.bossActive = state.bossActive;
    if (typeof state.overdrive === 'boolean') this.overdrive = state.overdrive;
    if (typeof state.menu === 'boolean') this.menu = state.menu;
    if (typeof state.missionProgress === 'number' && Number.isFinite(state.missionProgress)) {
      this.missionProgress = clamp01(state.missionProgress);
    }

    this.applyMusicTransition(prevPlaying, prevTrack);
  }

  private applyMusicTransition(prevPlaying: boolean, prevTrack: OperationMusicTrackId): void {
    if (!this.isReady() || !this.decks) {
      return;
    }
    const now = this.nowTime();
    const decks = this.decks;
    const trackChanged = prevTrack !== this.track;

    if (!this.playing) {
      // Fade out the active deck; keep the transport paused.
      this.lastMusicTime = null;
      rampGain(decks[this.activeDeck]?.gain, 0, now, 0.22);
      this.nextStepTime = null;
      return;
    }

    if (trackChanged && prevPlaying) {
      // Crossfade to the other deck and restart the pattern cleanly.
      const oldDeck = this.activeDeck;
      const newDeck = oldDeck === 0 ? 1 : 0;
      this.activeDeck = newDeck;
      this.stepIndex = 0;
      this.nextStepTime = this.transport;
      rampGain(decks[oldDeck]?.gain, 0, now, CROSSFADE);
      rampGain(decks[newDeck]?.gain, 1, now, CROSSFADE);
      return;
    }

    if (!prevPlaying && this.playing) {
      // Starting from stopped: restart transport and bring the active deck in.
      this.transport = 0;
      this.stepIndex = 0;
      this.nextStepTime = 0;
      this.musicVoices.length = 0;
      rampGain(decks[this.activeDeck]?.gain, 1, now, 0.25);
      return;
    }

    // Still playing, same track: make sure transport exists + deck target is up.
    if (this.nextStepTime === null) {
      this.transport = 0;
      this.stepIndex = 0;
      this.nextStepTime = 0;
    }
    if (!prevPlaying) rampGain(decks[this.activeDeck]?.gain, 1, now, 0.25);
  }

  private effectiveIntensity(): number {
    const value =
      this.baseIntensity +
      (this.bossActive ? 0.15 : 0) +
      (this.overdrive ? 0.2 : 0) +
      this.missionProgress * 0.1 -
      (this.menu ? 0.15 : 0);
    return clamp01(value);
  }

  private effectiveBpm(baseBpm: number): number {
    const inten = this.effectiveIntensity();
    const factor = 1 + (inten - 0.5) * 0.08 + (this.overdrive ? 0.05 : 0) + (this.bossActive ? 0.03 : 0);
    return clamp(baseBpm * factor, 60, 260);
  }

  private musicDest(): AudioNode | null {
    if (!this.decks) return null;
    return this.decks[this.activeDeck];
  }

  /** Advance the music scheduler + voice bookkeeping. Call every render frame. */
  update(dt: number): void {
    if (this.disposed) return;
    const step = clamp(finite(dt, 0), 0, 0.25);
    this.playhead += step;
    this.pruneVoices();
    if (!this.isReady()) return;
    if (!this.playing) return;

    if (this.nextStepTime === null) {
      this.transport = 0;
      this.stepIndex = 0;
      this.nextStepTime = 0;
      rampGain(this.decks?.[this.activeDeck]?.gain, 1, this.nowTime(), 0.25);
    }

    const meta = TRACK_META[this.track];
    const pat = PATTERNS[this.track];
    // The render delta is capped by the game. Follow the audio clock instead,
    // so a slow frame doesn't stretch the beat or dump a backlog of notes.
    const now = this.nowTime();
    this.transport += Math.max(0, now - (this.lastMusicTime ?? now));
    this.lastMusicTime = now;
    const stepDur = 60 / this.effectiveBpm(meta.bpm) / 4;
    const missed = Math.floor((this.transport - this.nextStepTime) / stepDur);
    if (missed > 0) {
      this.stepIndex += missed;
      this.nextStepTime += missed * stepDur;
    }
    let guard = 0;
    while (this.nextStepTime !== null && this.nextStepTime <= this.transport + LOOKAHEAD && guard < 24) {
      const delta = Math.max(0, this.nextStepTime - this.transport);
      this.scheduleStep(pat, meta, this.stepIndex, delta);
      this.nextStepTime += stepDur;
      this.stepIndex++;
      guard++;
    }
    if (this.nextStepTime !== null && this.nextStepTime < this.transport) {
      // Recover after a long stall instead of bursting notes.
      this.nextStepTime = this.transport;
    }
  }

  private scheduleStep(pat: MusicPattern, meta: MusicTrackMetadata, stepIndex: number, delta: number): void {
    const dest = this.musicDest();
    if (!dest) return;
    const s = ((stepIndex % pat.steps) + pat.steps) % pat.steps;
    const when0 = this.nowTime() + Math.max(0, delta);
    const bpm = this.effectiveBpm(meta.bpm);
    const stepDur = 60 / bpm / 4;
    const inten = this.effectiveIntensity();
    const menuScale = this.menu ? 0.68 : 1;
    const style = meta.id;
    const has = (hits: DrumHit[]): DrumHit | null => {
      for (const h of hits) if (h.step === s) return h;
      return null;
    };
    const swingOffset = (base: number): number => (base % 2 === 1 ? pat.swing * stepDur : 0);
    const density = 0.72 + 0.28 * inten;

    const kickHit = has(pat.kick);
    if (kickHit) {
      this.synthKick(dest, when0 + swingOffset(s), style, 0.56 * kickHit.vel * density * menuScale);
    }
    const snareHit = has(pat.snare);
    if (snareHit) {
      this.synthSnare(dest, when0 + swingOffset(s), style, (0.4 * snareHit.vel + 0.1) * density * menuScale);
    }
    const hatHit = has(pat.hat);
    if (hatHit) {
      // Thin out off-beat hats at low energy; keep the groove readable.
      if (!(inten < 0.28 && hatHit.step % 4 !== 2)) {
        this.synthHat(dest, when0 + swingOffset(s), style, 0.075 * hatHit.vel * (0.55 + 0.45 * inten) * menuScale, false);
      }
    }
    const ohatHit = has(pat.ohat);
    if (ohatHit) {
      this.synthHat(dest, when0 + swingOffset(s), style, 0.1 * ohatHit.vel * density * menuScale, true);
    }

    for (const n of pat.bass) {
      if (n.s === s) {
        this.synthBass(dest, when0, style, n.m, Math.max(0.08, n.l * stepDur), 0.34 * n.v * (0.8 + 0.2 * inten) * menuScale);
      }
    }
    const chordLevel = (0.72 + 0.28 * inten) * menuScale;
    for (const c of pat.chords) {
      if (c.s === s) {
        this.synthChord(dest, when0 + swingOffset(s), style, c.ms, Math.max(0.09, c.l * stepDur), c.tone, 0.14 * c.v * chordLevel, inten);
      }
    }
    const leadLevel = smoothstep(0.22, 0.78, inten) * menuScale;
    if (leadLevel > 0.02) {
      for (const n of pat.lead) {
        if (n.s === s) {
          this.synthLead(dest, when0 + swingOffset(s), style, n.m, Math.max(0.08, n.l * stepDur), pat.leadTone, 0.13 * n.v * leadLevel);
        }
      }
    }

    // --- Dynamic layers ------------------------------------------------------
    if (this.bossActive && !this.menu) {
      if (s % 16 === 0) {
        this.synthCrash(dest, when0, 0.16);
        this.synthBossDrone(dest, when0, 0.26);
      } else if (s % 8 === 4) {
        this.synthTom(dest, when0, 0.14);
      }
    }
    if (this.overdrive && !this.menu) {
      // Off-beat shimmer hats + octave blip.
      if (s % 2 === 1) {
        this.synthHat(dest, when0 + swingOffset(s), style, 0.055, false);
      }
      if (s % 8 === 0) {
        const rootMidi = pat.bass.length > 0 ? pat.bass[0].m + 24 : 76;
        this.synthLead(dest, when0, style, rootMidi + (s % 16 === 8 ? 7 : 0), stepDur * 3, 'bell', 0.07);
      }
    }
  }

  // --- Music instruments -----------------------------------------------------

  private synthKick(dest: AudioNode, when: number, style: OperationMusicTrackId, gain: number): void {
    const specs: Record<OperationMusicTrackId, [number, number, number]> = {
      'skate-punk': [168, 50, 0.16],
      hardcore: [188, 56, 0.115],
      breakbeat: [136, 46, 0.2],
      'industrial-rock': [132, 42, 0.21],
      'alternative-metal': [116, 40, 0.23],
      'hip-hop': [104, 38, 0.27],
    };
    const [f0, f1, dur] = specs[style];
    if (!this.reserveAt(when, dur)) return;
    this.tone(dest, when, { type: 'sine', freq: f0, freqEnd: f1, glide: dur * 0.75, dur, gain, attack: 0.002 });
    if (style === 'industrial-rock' || style === 'alternative-metal') {
      this.noise(dest, when, { dur: 0.03, gain: gain * 0.3, color: 'white', filters: [{ type: 'bandpass', freq: 2300, q: 1.1 }] });
    }
  }

  private synthSnare(dest: AudioNode, when: number, style: OperationMusicTrackId, gain: number): void {
    const specs: Record<OperationMusicTrackId, [number, number, number]> = {
      'skate-punk': [0.13, 1950, 190],
      hardcore: [0.1, 2350, 210],
      breakbeat: [0.15, 1700, 175],
      'industrial-rock': [0.14, 1500, 160],
      'alternative-metal': [0.18, 1650, 170],
      'hip-hop': [0.16, 1400, 168],
    };
    const [dur, band, body] = specs[style];
    if (!this.reserveAt(when, dur)) return;
    this.noise(dest, when, { dur, gain, color: 'white', filters: [{ type: 'bandpass', freq: band, q: 0.8 }] });
    this.tone(dest, when, { type: 'triangle', freq: body, freqEnd: body * 0.62, dur: dur * 0.7, gain: gain * 0.7, attack: 0.002 });
  }

  private synthHat(dest: AudioNode, when: number, style: OperationMusicTrackId, gain: number, open: boolean): void {
    const dur = open ? 0.19 : style === 'hip-hop' ? 0.045 : 0.032;
    if (!this.reserveAt(when, dur)) return;
    const cutoff = style === 'hip-hop' ? 6000 : style === 'industrial-rock' ? 7400 : 7600;
    this.noise(dest, when, { dur, gain, color: 'white', attack: 0.001, filters: [{ type: 'highpass', freq: open ? cutoff - 800 : cutoff, q: 0.7 }] });
  }

  private synthCrash(dest: AudioNode, when: number, gain: number): void {
    if (!this.reserveAt(when, 0.6)) return;
    this.noise(dest, when, { dur: 0.6, gain, color: 'white', attack: 0.003, filters: [{ type: 'highpass', freq: 4200, q: 0.7 }] });
  }

  private synthTom(dest: AudioNode, when: number, gain: number): void {
    if (!this.reserveAt(when, 0.22)) return;
    this.tone(dest, when, { type: 'sine', freq: 150, freqEnd: 72, glide: 0.14, dur: 0.22, gain, attack: 0.003 });
    this.noise(dest, when, { dur: 0.05, gain: gain * 0.3, color: 'brown', filters: [{ type: 'lowpass', freq: 800 }] });
  }

  private synthBossDrone(dest: AudioNode, when: number, gain: number): void {
    if (!this.reserveAt(when, 1.1)) return;
    this.tone(dest, when, {
      type: 'sawtooth', freq: 41.2, detune: -8, dur: 1.1, gain: Math.min(0.4, gain),
      attack: 0.03, decay: 0.2, sustain: 0.55, release: 0.3, filter: { type: 'lowpass', freq: 220, q: 2 }, drive: 3,
    });
    this.tone(dest, when, { type: 'sine', freq: 82.4, freqEnd: 36, dur: 0.7, gain: gain * 1.4, attack: 0.003 });
  }

  private synthBass(dest: AudioNode, when: number, style: OperationMusicTrackId, midi: number, dur: number, gain: number): void {
    const d = Math.max(0.08, dur);
    if (!this.reserveAt(when, d + 0.06)) return;
    const freq = midiToFreq(midi);
    if (style === 'breakbeat' || style === 'hip-hop') {
      this.tone(dest, when, {
        type: 'sine', freq, dur: d, gain: gain * 1.15, attack: 0.008, decay: 0.06, sustain: 0.75, release: 0.06,
        filter: { type: 'lowpass', freq: style === 'hip-hop' ? 260 : 320, q: 0.9 },
      });
      this.tone(dest, when, {
        type: 'triangle', freq, dur: d, gain: gain * 0.4, attack: 0.008, decay: 0.06, sustain: 0.6, release: 0.06,
      });
      return;
    }
    const drive = style === 'industrial-rock' || style === 'alternative-metal' ? 4 : style === 'hardcore' ? 3 : 1.6;
    const cutoff = style === 'industrial-rock' ? 640 : style === 'alternative-metal' ? 700 : style === 'hardcore' ? 950 : 1100;
    this.tone(dest, when, {
      type: 'sawtooth', freq, dur: d, gain, attack: 0.006, decay: 0.07, sustain: 0.72, release: 0.05,
      filter: { type: 'lowpass', freq: cutoff, q: style === 'industrial-rock' ? 3 : 1.1 }, drive,
    });
    if (style === 'skate-punk' || style === 'hardcore') {
      this.tone(dest, when, { type: 'triangle', freq: freq * 0.5, dur: d, gain: gain * 0.45, attack: 0.008, sustain: 0.6, release: 0.05 });
    }
  }

  private synthChord(
    dest: AudioNode,
    when: number,
    style: OperationMusicTrackId,
    midis: number[],
    dur: number,
    tone: ChordTone,
    gain: number,
    inten: number,
  ): void {
    const d = Math.max(0.09, dur);
    if (tone === 'pad') {
      for (const m of midis) {
        if (!this.reserveAt(when, d + 0.1)) break;
        this.tone(dest, when, {
          type: 'triangle', freq: midiToFreq(m), detune: style === 'hip-hop' ? -5 : 0, dur: d, gain: gain * 0.85,
          attack: style === 'hip-hop' ? 0.035 : 0.02, decay: 0.12, sustain: 0.55, release: 0.16,
          filter: { type: 'lowpass', freq: 1300 + inten * 900, q: 0.8 },
        });
      }
      return;
    }
    const drive = tone === 'power' ? 4 : tone === 'stab' ? 2.6 : 2;
    const cutoff = tone === 'power' ? 1900 + inten * 700 : 1700 + inten * 600;
    for (const m of midis) {
      if (!this.reserveAt(when, d + 0.05)) break;
      this.tone(dest, when, {
        type: 'sawtooth', freq: midiToFreq(m), dur: d, gain: gain * (tone === 'power' ? 1.15 : 0.95),
        attack: 0.004, decay: 0.05, sustain: tone === 'stab' ? 0.35 : 0.55, release: 0.04,
        filter: { type: 'lowpass', freq: cutoff, q: 1.1 }, drive,
      });
    }
  }

  private synthLead(
    dest: AudioNode,
    when: number,
    style: OperationMusicTrackId,
    midi: number,
    dur: number,
    tone: LeadTone,
    gain: number,
  ): void {
    const d = Math.max(0.08, dur);
    if (!this.reserveAt(when, d + 0.05)) return;
    const freq = midiToFreq(midi);
    if (tone === 'blues') {
      this.tone(dest, when, {
        type: 'square', freq, dur: d, gain: gain * 0.75, attack: 0.006, decay: 0.05, sustain: 0.5, release: 0.06,
        filter: { type: 'lowpass', freq: style === 'hip-hop' ? 1000 : 1500, q: 1.2 },
      });
      this.tone(dest, when, { type: 'triangle', freq, dur: d, gain: gain * 0.6, attack: 0.006, sustain: 0.55, release: 0.06 });
      return;
    }
    if (tone === 'bell') {
      this.tone(dest, when, { type: 'triangle', freq, dur: d, gain: gain * 1.1, attack: 0.003 });
      return;
    }
    const drive = tone === 'shred' ? 5 : tone === 'synth' ? 2 : 3.4;
    const cutoff = tone === 'synth' ? 1700 : 2500 + (this.overdrive ? 500 : 0);
    this.tone(dest, when, {
      type: 'sawtooth', freq, dur: d, gain, attack: 0.005, decay: 0.06, sustain: 0.58, release: 0.05,
      filter: { type: 'lowpass', freq: cutoff, q: 1.3 }, drive,
    });
  }

  // -------------------------------------------------------------------------
  // Introspection / transport control / teardown
  // -------------------------------------------------------------------------

  getMusicState(): ResolvedOperationMusicState {
    return {
      playing: this.playing,
      track: this.track,
      intensity: this.effectiveIntensity(),
      mode: this.mode,
      bossActive: this.bossActive,
      overdrive: this.overdrive,
      menu: this.menu,
      missionProgress: this.missionProgress,
    };
  }

  getDebugState(): OperationAudioDebugState {
    this.pruneVoices();
    return {
      unlocked: this.isUnlocked(),
      contextState: this.ctx ? String(this.ctx.state ?? 'unknown') : 'none',
      track: this.track,
      intensity: this.effectiveIntensity(),
      activeVoices: this.sfxVoices.length + this.musicVoices.length,
      musicPlaying: this.playing && this.isReady(),
      eventsPlayed: this.eventsPlayed,
    };
  }

  /** Stop music transport and silence every active voice immediately. */
  stopAll(): void {
    this.lastMusicTime = null;
    this.playing = false;
    this.nextStepTime = null;
    this.sfxVoices.length = 0;
    this.musicVoices.length = 0;
    if (this.ctx && this.decks) {
      const now = this.nowTime();
      for (const deck of this.decks) rampGain(deck?.gain, 0, now, 0.08);
    }
    this.eventsPlayed = Math.max(0, this.eventsPlayed);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.playing = false;
    this.unlocked = false;
    this.nextStepTime = null;
    this.sfxVoices.length = 0;
    this.musicVoices.length = 0;
    const ctx = this.ctx;
    this.teardownGraph();
    this.ctx = null;
    if (ctx) this.closeContext(ctx);
  }
}

function pruneList(list: VoiceSlot[], now: number): void {
  let write = 0;
  for (let read = 0; read < list.length; read++) {
    if (list[read].end > now) list[write++] = list[read];
  }
  list.length = write;
}
