/**
 * GRIPTAPE — OPERATION KICKFLIP: modes, procedural Freedom Run, Last Board
 * Standing waves/upgrades, Sandbox settings, Trick-or-Die rules.
 *
 * OWNERSHIP: Team A+H. Pure data + deterministic generators (no DOM / Three).
 * Everything here is seeded and reproducible for a given input tuple.
 */
import type {
  ArenaDefinition,
  EnemyArchetypeId,
  OperationModeDefinition,
  OperationModeId,
  OperationMastery,
  RarityTier,
  Vec3,
  WaveDef,
  WaveEntry,
} from '../contracts';
import { clamp, clamp01, lerp, seededRandom } from '../core/math';

export type Rng = () => number;

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function round(value: number, digits: number): number {
  const f = Math.pow(10, digits);
  return Math.round(value * f) / f;
}

function round2(value: number): number {
  return round(value, 2);
}

function round3(value: number): number {
  return round(value, 3);
}

// ---------------------------------------------------------------------------
// Operation modes
// ---------------------------------------------------------------------------

export const OPERATION_MODES: OperationModeDefinition[] = [
  {
    id: 'free',
    name: 'Free Skate',
    tagline: 'Marisol Bay is your halfpipe.',
    description:
      'Roam the city, stack lines and test your loadout. No enemies, no timers, no excuses — just you, the board and five Patriotic Superpowers.',
    icon: 'skate',
    combat: false,
    bullets: [
      'Pure cruising — no enemies or combat',
      'All five special abilities (keys 1-5) enabled',
      'Style energy flows from tricks, grinds, manuals and combos',
    ],
  },
  {
    id: 'campaign',
    name: 'Campaign',
    tagline: 'Five chapters. Five bosses. One very skateable city.',
    description:
      'Fight up the Commission chain of command from plaza goons to the floating fortress. Every mission mixes objectives, waves and a multi-phase boss.',
    icon: 'star',
    combat: true,
    bullets: [
      'Story missions across the city districts and the Fortress',
      'Boss fights with phased attack patterns',
      'Earn XP, currency, weapons and components',
    ],
  },
  {
    id: 'freedom-run',
    name: 'Freedom Run',
    tagline: 'One tank of freedom. Endless asphalt.',
    description:
      'An endless, procedurally generated downhill course. Distance cranks the difficulty — bigger gaps, meaner hazards, tighter lines. Keep the combo alive and the tank full.',
    icon: 'road',
    combat: false,
    bullets: [
      'Seeded procedural course (ramps, rails, gaps, banks, funboxes, hazards, boost pads)',
      'Difficulty rises with distance',
      'Trick and chain to keep your style energy alive',
    ],
  },
  {
    id: 'last-board-standing',
    name: 'Last Board Standing',
    tagline: 'They brought guns to a skateboard fight. Rude.',
    description:
      'Survive escalating waves of Commission goons, robots, rival skaters and heavy mechs. Pick one of three upgrades after every wave and see how long the board stays rolling.',
    icon: 'shield',
    combat: true,
    bullets: [
      'Escalating enemy waves with bosses every fifth wave',
      'Choose 1 of 3 upgrades between waves',
      'Style abilities, weapons and combos all matter',
    ],
  },
  {
    id: 'trick-or-die',
    name: 'Trick or Die',
    tagline: 'Keep moving. The asphalt is hungry.',
    description:
      'Stop skating and your style energy drains — then your health does. String tricks, grinds, manuals and combos to keep the tank alive while the city rolls past.',
    icon: 'flame',
    combat: false,
    bullets: [
      'Style energy drains when stopped or slower than 1.2 m/s',
      'Tricks, chains and clean landings refill the tank',
      'Empty tank while stationary drains health',
    ],
  },
  {
    id: 'sandbox',
    name: 'Sandbox',
    tagline: 'Dials go to eleven. Consequences go to zero.',
    description:
      'Tune gravity, time scale, enemy density, difficulty and cheats. Practice lines, stage chaotic battles or just watch the city from low orbit.',
    icon: 'sliders',
    combat: true,
    bullets: [
      'Adjust gravity, time scale and enemy density live',
      'Invincible + infinite resources toggles',
      'Difficulty presets from Easy to Absurd',
    ],
  },
];

const MODE_BY_ID: Readonly<Record<OperationModeId, OperationModeDefinition>> = (() => {
  const out = {} as Record<OperationModeId, OperationModeDefinition>;
  for (const mode of OPERATION_MODES) out[mode.id] = mode;
  return out;
})();

/** Mode lookup; unknown runtime ids fall back to Free Skate. */
export function getModeDefinition(id: OperationModeId): OperationModeDefinition {
  return MODE_BY_ID[id] ?? OPERATION_MODES[0];
}

// ---------------------------------------------------------------------------
// Trick-or-Die rules config
// ---------------------------------------------------------------------------

/**
 * Trick-or-Die tuning consumed by StyleEnergySystem and the Game.
 * - `minSpeed`: speed (m/s) required, together with `moving`, to count as rolling.
 * - `drainPerSec`: style energy drained per second when not rolling fast enough.
 * - `healthDrainPerSec`: suggested health drain once energy is empty (Game applies via onDrain).
 * - `flowEnergyPerSec`: tiny energy trickle while rolling (tricks are the real source).
 * - `grindEnergyPerSec` / `manualEnergyPerSec`: base continuous gain rates.
 * - `styleGainMul`: multiplier applied to all style energy gains in this mode.
 * - `scoreMul`: suggested score multiplier for the mode.
 */
export const TRICK_OR_DIE = Object.freeze({
  minSpeed: 1.2,
  drainPerSec: 6,
  healthDrainPerSec: 12,
  flowEnergyPerSec: 0.3,
  grindEnergyPerSec: 1.4,
  manualEnergyPerSec: 0.9,
  styleGainMul: 1.15,
  scoreMul: 1.25,
});

// ---------------------------------------------------------------------------
// Freedom Run — procedural course
// ---------------------------------------------------------------------------

export type FreedomSegmentKind =
  | 'cruise'
  | 'ramp'
  | 'rail'
  | 'gap'
  | 'bank'
  | 'funbox'
  | 'hazard'
  | 'boost';

export type FreedomFeatureKind =
  | 'rail'
  | 'ramp'
  | 'gap'
  | 'hazard'
  | 'boost'
  | 'funbox'
  | 'bank'
  | 'platform';

export interface FreedomFeature {
  id: string;
  kind: FreedomFeatureKind;
  /** Course-space centre: x = world lateral, y = deck elevation at the feature, z = along course (negative). */
  position: Vec3;
  width: number;
  height: number;
  length: number;
  /** 0..1 local difficulty. */
  difficulty: number;
  label: string;
}

export interface FreedomSegment {
  id: string;
  index: number;
  kind: FreedomSegmentKind;
  startZ: number;
  endZ: number;
  /** Track centreline X at startZ (metres). */
  offsetX: number;
  /** Lateral drift across the segment; next.offsetX === offsetX + driftX. */
  driftX: number;
  /** Rideable corridor width (metres). */
  width: number;
  /** Deck elevation at startZ relative to the course start (downhill is negative). */
  height: number;
  /** Downhill drop across the segment; next.height === height - drop. */
  drop: number;
  /** 0..1 local difficulty. */
  difficulty: number;
  features: FreedomFeature[];
}

export interface FreedomCourse {
  seed: number;
  /** Normalised 0..1 difficulty used to generate the course. */
  difficulty: number;
  totalLength: number;
  startZ: number;
  endZ: number;
  segments: FreedomSegment[];
}

export interface FreedomCourseSpans {
  startZ: number;
  endZ: number;
  totalLength: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export interface FreedomCourseValidation {
  valid: boolean;
  errors: string[];
}

export type FreedomPlatform = { offset: Vec3; size: Vec3; kind: 'platform' | 'ramp' | 'rail' };

export const FREEDOM_SEGMENT_KINDS: readonly FreedomSegmentKind[] = Object.freeze([
  'cruise',
  'ramp',
  'rail',
  'gap',
  'bank',
  'funbox',
  'hazard',
  'boost',
]);

export const FREEDOM_SEGMENT_COUNT = 28;
export const FREEDOM_MIN_TRACK_WIDTH = 5.5;
export const FREEDOM_DECK_THICKNESS = 0.4;
export const FREEDOM_DIFFICULTY_DISTANCE = 3000;
export const FREEDOM_MAX_GAP_LENGTH = 12;
export const FREEDOM_MIN_CLEAR_LANE = 3.0;

const SEGMENT_LENGTH_RANGES: Readonly<Record<FreedomSegmentKind, readonly [number, number]>> = Object.freeze({
  cruise: [22, 34],
  ramp: [13, 19],
  rail: [15, 23],
  gap: [12, 17],
  bank: [12, 18],
  funbox: [12, 18],
  hazard: [13, 19],
  boost: [12, 16],
});

const HAZARD_LABELS: readonly string[] = Object.freeze([
  'Roadwork Pothole',
  'Abandoned Cone Barricade',
  'Meter Maid Cart',
  'Unlicensed Hot Dog Stand',
  'Commission Checkpoint',
]);

/** 0..1 difficulty for a distance (metres) into a Freedom Run. Reaches 1.0 at 3000 m. */
export function difficultyForDistance(distance: number): number {
  return clamp01(finiteOr(distance, 0) / FREEDOM_DIFFICULTY_DISTANCE);
}

function freedomKindWeights(d: number): Record<FreedomSegmentKind, number> {
  return {
    cruise: 3.2 - 1.6 * d,
    ramp: 1.7 + 0.5 * d,
    rail: 1.3 + 1.3 * d,
    gap: 0.4 + 2.2 * d,
    bank: 0.9 + 0.7 * d,
    funbox: 1.25 - 0.2 * d,
    hazard: 0.15 + 2.4 * d,
    boost: 0.6 + 0.5 * d,
  };
}

function pickWeighted<T>(rng: Rng, items: readonly T[], weightOf: (item: T) => number): T {
  let total = 0;
  for (const item of items) total += Math.max(0, weightOf(item));
  if (total <= 0) return items[0];
  let roll = rng() * total;
  for (const item of items) {
    roll -= Math.max(0, weightOf(item));
    if (roll <= 0) return item;
  }
  return items[items.length - 1];
}

function chooseSegmentKind(
  rng: Rng,
  d: number,
  index: number,
  prevKind: FreedomSegmentKind | null,
): FreedomSegmentKind {
  if (index === 0) return 'cruise';
  const weights = freedomKindWeights(d);
  const kinds = FREEDOM_SEGMENT_KINDS.filter((kind) => {
    if (index === 1 && (kind === 'hazard' || kind === 'gap')) return false;
    if (prevKind === 'gap' && (kind === 'gap' || kind === 'hazard')) return false;
    if (prevKind === 'hazard' && (kind === 'hazard' || kind === 'gap')) return false;
    // Avoid three identical technical segments in a row.
    return true;
  });
  const adjusted: FreedomSegmentKind[] = kinds.map((kind) => kind);
  const picked = pickWeighted(rng, adjusted, (kind) => {
    let w = weights[kind];
    if (kind === prevKind) w *= kind === 'cruise' ? 0.3 : 0.25;
    return w;
  });
  if (picked === 'gap' && index === 1) return 'ramp';
  if (picked === 'hazard' && index === 1) return 'cruise';
  return picked;
}

/**
 * Generate a deterministic Freedom Run course.
 *
 * Continuity invariants (checked by validateFreedomCourse):
 * - segment[i].startZ === segment[i-1].endZ, endZ < startZ, first.startZ === 0
 * - segment[i].offsetX === segment[i-1].offsetX + segment[i-1].driftX
 * - segment[i].height === segment[i-1].height - segment[i-1].drop
 * - every segment width >= FREEDOM_MIN_TRACK_WIDTH (5.5 m)
 * - gap segments carry a takeoff ramp, gap marker and landing platform; gap
 *   length never exceeds FREEDOM_MAX_GAP_LENGTH (12 m) and fits in the segment.
 * - hazard segments always leave a clear lane >= FREEDOM_MIN_CLEAR_LANE (3 m).
 *
 * Higher difficulty biases selection toward gaps/hazards/rails, narrows the
 * track, lengthens gaps, raises ramps, increases rises/feature counts and
 * steepens drops.
 */
export function generateFreedomCourse(
  seed: number,
  difficulty: number,
  options?: { segments?: number },
): FreedomCourse {
  const safeSeed = (Number.isFinite(seed) ? Math.floor(seed) : 0) >>> 0;
  const diff = clamp01(finiteOr(difficulty, 0));
  const requested = Math.floor(finiteOr(options?.segments, FREEDOM_SEGMENT_COUNT));
  const count = clamp(requested, 1, 120);
  const rng = seededRandom(safeSeed);

  const segments: FreedomSegment[] = [];
  let cursorZ = 0;
  let offsetX = 0;
  let height = 0;
  let featureSeq = 0;
  let prevKind: FreedomSegmentKind | null = null;

  for (let i = 0; i < count; i++) {
    const progress = count <= 1 ? 0 : i / (count - 1);
    const segDifficulty = clamp01(
      diff * 0.78 + progress * 0.22 + (rng() - 0.5) * 0.08,
    );
    const kind = chooseSegmentKind(rng, diff, i, prevKind);

    const [minLen, maxLen] = SEGMENT_LENGTH_RANGES[kind];
    const lenScale = lerp(1.05, 0.9, segDifficulty);
    const segLen = round2(Math.max(9, lerp(minLen, maxLen, rng()) * lenScale));

    const width = round2(
      clamp(
        lerp(10.5, 6.6, segDifficulty) + (rng() - 0.5) * 1.4,
        FREEDOM_MIN_TRACK_WIDTH,
        13,
      ),
    );

    const segmentStartZ = round3(cursorZ);
    const segmentEndZ = round3(segmentStartZ - segLen);

    let driftX = 0;
    if (kind === 'bank') {
      const sign = rng() < 0.5 ? -1 : 1;
      const magnitude = clamp(lerp(1.0, 3.2, segDifficulty) + rng() * 0.8, 0, width * 0.42);
      driftX = round2(sign * magnitude);
    }

    const dropFactor =
      kind === 'bank' ? 1.35 : kind === 'gap' ? 0.55 : kind === 'ramp' ? 0.9 : kind === 'boost' ? 1.1 : 1;
    const rawDrop = clamp(
      lerp(0.35, 1.2, segDifficulty) * (segLen / 18) * dropFactor + rng() * 0.1,
      0.1,
      6,
    );
    const nextHeight = round3(height - rawDrop);
    const drop = round3(height - nextHeight);

    const segOffsetX = round3(offsetX);
    const segHeight = round3(height);
    const segStart = segmentStartZ;
    const segDrop = drop;
    const segDrift = driftX;
    const segWidth = width;

    const elevationAt = (dist: number): number =>
      round3(segHeight - segDrop * clamp01(dist / segLen));
    const centerAt = (dist: number): number =>
      segOffsetX + segDrift * clamp01(dist / segLen);

    const features: FreedomFeature[] = [];
    const addFeature = (
      fKind: FreedomFeatureKind,
      dist: number,
      lateral: number,
      fWidth: number,
      fHeight: number,
      fLength: number,
      label: string,
      fDifficulty = segDifficulty,
    ): FreedomFeature => {
      featureSeq += 1;
      const clampedDist = clamp(dist, 0, segLen);
      const feature: FreedomFeature = {
        id: `feature-${featureSeq}`,
        kind: fKind,
        position: {
          x: round3(centerAt(clampedDist) + lateral),
          y: elevationAt(clampedDist),
          z: round3(segStart - clampedDist),
        },
        width: round3(Math.max(0.05, fWidth)),
        height: round3(Math.max(0, fHeight)),
        length: round3(Math.max(0.1, fLength)),
        difficulty: round2(clamp01(fDifficulty)),
        label,
      };
      features.push(feature);
      return feature;
    };

    switch (kind) {
      case 'cruise': {
        if (segDifficulty > 0.3 && rng() < 0.35) {
          addFeature(
            'boost',
            segLen * 0.5,
            0,
            clamp(width * 0.4, 2.4, 3.2),
            0.06,
            3.0,
            'Cruise Boost',
          );
        }
        break;
      }
      case 'ramp': {
        const rampLen = clamp(segLen * lerp(0.42, 0.56, rng()), 4.5, 8);
        const rampH = lerp(1.2, 2.6, segDifficulty) + rng() * 0.4;
        const rampW = clamp(width * 0.7, 3.6, 5.2);
        const lateral = (rng() - 0.5) * Math.min(1.4, width * 0.16);
        addFeature('ramp', segLen * 0.45, lateral, rampW, rampH, rampLen, 'Launch Ramp');
        if (segDifficulty > 0.55 && rng() < 0.55) {
          addFeature(
            'rail',
            segLen * 0.82,
            -lateral * 0.5,
            0.16,
            lerp(0.6, 0.9, segDifficulty),
            segLen * 0.32,
            'Ramp Rail',
          );
        }
        break;
      }
      case 'rail': {
        const railCount = segDifficulty > 0.55 && rng() < 0.65 ? 2 : 1;
        const lanes = [-1, 1];
        for (let r = 0; r < railCount; r++) {
          const lane = lanes[r % 2];
          const lateral = lane * (width * 0.2 + rng() * width * 0.12);
          const railLen = segLen * lerp(0.62, 0.84, rng());
          addFeature(
            'rail',
            segLen * 0.5,
            lateral,
            0.16,
            lerp(0.55, 0.95, segDifficulty),
            railLen,
            'Grind Rail',
          );
        }
        break;
      }
      case 'gap': {
        const takeoffLen = 3.2;
        const landingLen = 3.2;
        const reserve = 0.5;
        const available = Math.max(3, segLen - takeoffLen - landingLen - reserve);
        const desired = lerp(3.5, 10.5, segDifficulty) + rng() * 1.2;
        const gapLen = round2(clamp(desired, 3.0, Math.min(FREEDOM_MAX_GAP_LENGTH, available)));
        const rampH = lerp(1.0, 2.0, segDifficulty) + rng() * 0.15;
        addFeature(
          'ramp',
          takeoffLen * 0.5,
          0,
          width * 0.92,
          rampH,
          takeoffLen,
          'Gap Takeoff',
        );
        addFeature(
          'gap',
          takeoffLen + gapLen * 0.5,
          0,
          width,
          0,
          gapLen,
          'Gap',
        );
        const landingStart = takeoffLen + gapLen;
        const landingLength = Math.max(1.5, segLen - landingStart);
        addFeature(
          'platform',
          landingStart + landingLength * 0.5,
          0,
          width,
          FREEDOM_DECK_THICKNESS,
          landingLength,
          'Gap Landing',
        );
        break;
      }
      case 'bank': {
        addFeature(
          'bank',
          segLen * 0.5,
          0,
          width,
          lerp(0.5, 1.1, segDifficulty),
          segLen,
          'Banked Turn',
        );
        if (segDifficulty > 0.5 && rng() < 0.5) {
          const outerSign = driftX >= 0 ? -1 : 1;
          addFeature(
            'rail',
            segLen * 0.5,
            outerSign * width * 0.3,
            0.16,
            0.75,
            segLen * 0.6,
            'Bank Rail',
          );
        }
        break;
      }
      case 'funbox': {
        const boxW = clamp(width * lerp(0.42, 0.52, rng()), 2.6, 4.2);
        const boxH = lerp(0.55, 1.2, segDifficulty) + rng() * 0.2;
        const boxL = segLen * 0.4;
        addFeature('funbox', segLen * 0.5, 0, boxW, boxH, boxL, 'Funbox');
        if (segDifficulty > 0.35 && rng() < 0.75) {
          addFeature('rail', segLen * 0.5, 0, 0.16, 0.85, boxL + 0.6, 'Funbox Rail');
        }
        break;
      }
      case 'hazard': {
        const hazardCount = clamp(1 + Math.floor(segDifficulty * 2 + rng() * 0.9), 1, 3);
        for (let h = 0; h < hazardCount; h++) {
          const side = h % 2 === 0 ? -1 : 1;
          const hw = clamp(lerp(1.3, 2.0, segDifficulty) + rng() * 0.4, 1.0, Math.max(1.0, width - FREEDOM_MIN_CLEAR_LANE - 0.5));
          const hl = lerp(1.6, 2.6, segDifficulty);
          const lateral = side * (width * 0.5 - hw * 0.5 - 0.35);
          const dist = segLen * ((h + 0.5) / hazardCount);
          addFeature(
            'hazard',
            dist,
            lateral,
            hw,
            0.7,
            hl,
            HAZARD_LABELS[(i + h) % HAZARD_LABELS.length],
          );
        }
        if (segDifficulty > 0.7 && rng() < 0.4) {
          addFeature('boost', segLen * 0.5, 0, clamp(width * 0.35, 2.2, 3.0), 0.06, 3.0, 'Hazard Boost');
        }
        break;
      }
      case 'boost': {
        const padW = clamp(width * 0.5, 2.4, 3.6);
        addFeature('boost', segLen * 0.5, 0, padW, 0.06, 3.6, 'Boost Pad');
        if (segDifficulty > 0.5 && rng() < 0.5) {
          addFeature('rail', segLen * 0.62, width * 0.28, 0.16, 0.7, segLen * 0.36, 'Boost Rail');
        }
        break;
      }
    }

    // Travel order: nearest feature (largest z) first; ties keep insertion order.
    features.sort((a, b) => b.position.z - a.position.z);

    const segment: FreedomSegment = {
      id: `freedom-seg-${i + 1}`,
      index: i,
      kind,
      startZ: segmentStartZ,
      endZ: segmentEndZ,
      offsetX: segOffsetX,
      driftX: segDrift,
      width: segWidth,
      height: segHeight,
      drop: segDrop,
      difficulty: round2(segDifficulty),
      features,
    };
    segments.push(segment);

    cursorZ = segmentEndZ;
    offsetX = round3(segOffsetX + segDrift);
    height = nextHeight;
    prevKind = kind;
  }

  const startZ = 0;
  const endZ = segments.length > 0 ? segments[segments.length - 1].endZ : 0;
  return {
    seed: safeSeed,
    difficulty: diff,
    totalLength: round3(startZ - endZ),
    startZ,
    endZ,
    segments,
  };
}

/**
 * Validate path continuity + reachability invariants for a generated course.
 * Returns `{ valid, errors }`; never throws.
 */
export function validateFreedomCourse(course: FreedomCourse): FreedomCourseValidation {
  const errors: string[] = [];
  const EPS = 1e-3;
  if (!course || !Array.isArray(course.segments) || course.segments.length === 0) {
    return { valid: false, errors: ['course has no segments'] };
  }
  const segs = course.segments;
  if (Math.abs(course.startZ - segs[0].startZ) > EPS) {
    errors.push(`course.startZ (${course.startZ}) !== first segment startZ (${segs[0].startZ})`);
  }
  const last = segs[segs.length - 1];
  if (Math.abs(course.endZ - last.endZ) > EPS) {
    errors.push(`course.endZ (${course.endZ}) !== last segment endZ (${last.endZ})`);
  }
  if (Math.abs(course.totalLength - (course.startZ - course.endZ)) > EPS) {
    errors.push('totalLength does not match startZ - endZ');
  }
  if (segs[0].kind !== 'cruise') errors.push('first segment must be a safe cruise segment');
  if (segs.length > 1 && (segs[1].kind === 'hazard' || segs[1].kind === 'gap')) {
    errors.push('second segment must not be a hazard or gap');
  }

  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    const label = `segment[${i}] (${seg.id})`;
    const nums = [
      seg.startZ,
      seg.endZ,
      seg.offsetX,
      seg.driftX,
      seg.width,
      seg.height,
      seg.drop,
      seg.difficulty,
    ];
    if (nums.some((n) => !Number.isFinite(n))) {
      errors.push(`${label} has non-finite fields`);
      continue;
    }
    if (!(seg.endZ < seg.startZ)) errors.push(`${label} has non-positive length`);
    if (seg.width < FREEDOM_MIN_TRACK_WIDTH - EPS) {
      errors.push(`${label} width ${seg.width} < minimum ${FREEDOM_MIN_TRACK_WIDTH}`);
    }
    if (seg.drop < -EPS) errors.push(`${label} has negative drop`);
    if (Math.abs(seg.offsetX + seg.driftX - round3(seg.offsetX + seg.driftX)) > 1e-6) {
      // Rounding hint only; continuity check below uses epsilon.
    }
    if (i > 0) {
      const prev = segs[i - 1];
      if (Math.abs(seg.startZ - prev.endZ) > EPS) {
        errors.push(`${label} startZ ${seg.startZ} does not meet previous endZ ${prev.endZ}`);
      }
      if (Math.abs(seg.offsetX - (prev.offsetX + prev.driftX)) > EPS) {
        errors.push(`${label} offsetX ${seg.offsetX} breaks centerline continuity`);
      }
      if (Math.abs(seg.height - (prev.height - prev.drop)) > EPS) {
        errors.push(`${label} height ${seg.height} breaks elevation continuity`);
      }
      if (prev.kind === 'gap' && (seg.kind === 'gap' || seg.kind === 'hazard')) {
        errors.push(`${label} follows gap with ${seg.kind}`);
      }
      if (prev.kind === 'hazard' && (seg.kind === 'hazard' || seg.kind === 'gap')) {
        errors.push(`${label} follows hazard with ${seg.kind}`);
      }
    }

    for (const f of seg.features) {
      const fNums = [f.position.x, f.position.y, f.position.z, f.width, f.height, f.length, f.difficulty];
      if (fNums.some((n) => !Number.isFinite(n))) {
        errors.push(`${label} feature ${f.id} has non-finite fields`);
        continue;
      }
      if (f.position.z > seg.startZ + EPS || f.position.z < seg.endZ - EPS) {
        errors.push(`${label} feature ${f.id} lies outside segment z-range`);
      }
      if (f.width <= 0 || f.length <= 0 || f.height < 0) {
        errors.push(`${label} feature ${f.id} has invalid dimensions`);
      }
    }

    if (seg.kind === 'gap') {
      const hasRamp = seg.features.some((f) => f.kind === 'ramp' && f.height >= 0.8);
      const gapFeature = seg.features.find((f) => f.kind === 'gap');
      const landing = seg.features.find((f) => f.kind === 'platform');
      if (!hasRamp) errors.push(`${label} gap is missing a takeoff ramp`);
      if (!gapFeature) errors.push(`${label} gap is missing its gap feature`);
      if (!landing || landing.length < 1.5) errors.push(`${label} gap is missing a landing platform`);
      if (gapFeature) {
        if (gapFeature.length > FREEDOM_MAX_GAP_LENGTH + EPS) {
          errors.push(`${label} gap length ${gapFeature.length} exceeds ${FREEDOM_MAX_GAP_LENGTH}`);
        }
        if (gapFeature.width < FREEDOM_MIN_TRACK_WIDTH - EPS) {
          errors.push(`${label} gap width ${gapFeature.width} is narrower than the track`);
        }
      }
    }

    if (seg.kind === 'hazard') {
      const hazards = seg.features.filter((f) => f.kind === 'hazard');
      if (hazards.length === 0) errors.push(`${label} hazard segment has no hazards`);
      let widest = 0;
      for (const h of hazards) {
        widest = Math.max(widest, h.width);
        const t = clamp01((seg.startZ - h.position.z) / (seg.startZ - seg.endZ));
        const center = seg.offsetX + seg.driftX * t;
        const rel = Math.abs(h.position.x - center) + h.width * 0.5;
        if (rel > seg.width * 0.5 + 0.02) {
          errors.push(`${label} hazard ${h.id} protrudes outside the track`);
        }
      }
      if (seg.width - widest < FREEDOM_MIN_CLEAR_LANE - EPS) {
        errors.push(`${label} hazards leave a clear lane narrower than ${FREEDOM_MIN_CLEAR_LANE} m`);
      }
    }

    if (seg.kind === 'rail') {
      const rails = seg.features.filter((f) => f.kind === 'rail');
      if (rails.length === 0) errors.push(`${label} rail segment has no rails`);
    }
    if (seg.kind === 'ramp' && !seg.features.some((f) => f.kind === 'ramp')) {
      errors.push(`${label} ramp segment has no ramp`);
    }
    if (seg.kind === 'funbox' && !seg.features.some((f) => f.kind === 'funbox')) {
      errors.push(`${label} funbox segment has no funbox`);
    }
    if (seg.kind === 'boost' && !seg.features.some((f) => f.kind === 'boost')) {
      errors.push(`${label} boost segment has no boost pad`);
    }
  }

  return { valid: errors.length === 0, errors };
}

/**
 * Convert a course into ArenaDefinition['platforms'] descriptors for
 * OperationEnvironment / physics consumption:
 * - every non-gap segment contributes a deck slab ('platform')
 * - features map to 'rail' (rails), 'ramp' (ramps) or 'platform' (funboxes,
 *   gap landing decks, boost pads)
 * - 'gap' (empty space), 'hazard' (obstacle) and 'bank' (already part of the
 *   deck slab) features produce no platform descriptor.
 * `offset` is the descriptor centre, `size` is full extents (x, y, z).
 */
export function freedomCourseToPlatforms(course: FreedomCourse): FreedomPlatform[] {
  const out: FreedomPlatform[] = [];
  if (!course || !Array.isArray(course.segments)) return out;

  for (const seg of course.segments) {
    const length = seg.startZ - seg.endZ;
    if (seg.kind !== 'gap' && length > 0) {
      const midX = seg.offsetX + seg.driftX * 0.5;
      const midY = seg.height - seg.drop * 0.5;
      out.push({
        offset: {
          x: round3(midX),
          y: round3(midY - FREEDOM_DECK_THICKNESS * 0.5),
          z: round3((seg.startZ + seg.endZ) * 0.5),
        },
        size: { x: seg.width, y: FREEDOM_DECK_THICKNESS, z: round3(length) },
        kind: 'platform',
      });
    }
    for (const f of seg.features) {
      let platformKind: FreedomPlatform['kind'] | null = null;
      if (f.kind === 'rail') platformKind = 'rail';
      else if (f.kind === 'ramp') platformKind = 'ramp';
      else if (f.kind === 'funbox' || f.kind === 'platform' || f.kind === 'boost') platformKind = 'platform';
      if (!platformKind) continue;
      out.push({
        offset: {
          x: round3(f.position.x),
          y: round3(f.position.y + f.height * 0.5),
          z: round3(f.position.z),
        },
        size: { x: f.width, y: f.height, z: f.length },
        kind: platformKind,
      });
    }
  }

  // Travel order (start of course -> end of course).
  out.sort((a, b) => b.offset.z - a.offset.z);
  return out;
}

/** Axis-aligned course extents in course space (includes segment widths and features). */
export function freedomCourseSpans(course: FreedomCourse): FreedomCourseSpans {
  if (!course || !Array.isArray(course.segments) || course.segments.length === 0) {
    return { startZ: 0, endZ: 0, totalLength: 0, minX: 0, maxX: 0, minY: 0, maxY: 0 };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const seg of course.segments) {
    minX = Math.min(minX, seg.offsetX - seg.width * 0.5, seg.offsetX + seg.driftX - seg.width * 0.5);
    maxX = Math.max(maxX, seg.offsetX + seg.width * 0.5, seg.offsetX + seg.driftX + seg.width * 0.5);
    minY = Math.min(minY, seg.height, seg.height - seg.drop);
    maxY = Math.max(maxY, seg.height);
    for (const f of seg.features) {
      minX = Math.min(minX, f.position.x - f.width * 0.5);
      maxX = Math.max(maxX, f.position.x + f.width * 0.5);
      minY = Math.min(minY, f.position.y);
      maxY = Math.max(maxY, f.position.y + f.height);
    }
  }
  const first = course.segments[0];
  const last = course.segments[course.segments.length - 1];
  return {
    startZ: first.startZ,
    endZ: last.endZ,
    totalLength: round3(first.startZ - last.endZ),
    minX: round3(minX),
    maxX: round3(maxX),
    minY: round3(minY),
    maxY: round3(maxY),
  };
}

// ---------------------------------------------------------------------------
// Last Board Standing — waves
// ---------------------------------------------------------------------------

export interface LbsArchetypeInfo {
  id: EnemyArchetypeId;
  name: string;
  unlockWave: number;
  weight: number;
}

/** Enemy archetypes used by Last Board Standing with their unlock wave/weight. */
export const LBS_ARCHETYPES: readonly LbsArchetypeInfo[] = Object.freeze([
  Object.freeze({ id: 'goon', name: 'Goon', unlockWave: 1, weight: 1.2 }),
  Object.freeze({ id: 'rollerblade', name: 'Rollerblade', unlockWave: 1, weight: 0.9 }),
  Object.freeze({ id: 'drone', name: 'Drone', unlockWave: 2, weight: 0.8 }),
  Object.freeze({ id: 'rival_skater', name: 'Rival Skater', unlockWave: 2, weight: 0.8 }),
  Object.freeze({ id: 'enforcer', name: 'Enforcer', unlockWave: 3, weight: 0.75 }),
  Object.freeze({ id: 'shield_robot', name: 'Shield Robot', unlockWave: 3, weight: 0.6 }),
  Object.freeze({ id: 'jetpack', name: 'Jetpack Trooper', unlockWave: 4, weight: 0.55 }),
  Object.freeze({ id: 'robot_guard', name: 'Robot Guard', unlockWave: 4, weight: 0.55 }),
  Object.freeze({ id: 'heavy_mech', name: 'Heavy Mech', unlockWave: 5, weight: 0.35 }),
  Object.freeze({ id: 'elite_agent', name: 'Elite Agent', unlockWave: 7, weight: 0.3 }),
]);

const WAVE_TITLES: readonly string[] = Object.freeze([
  'STREET PATROL',
  'HEAT WAVE',
  'CIVIC DUTY',
  'FREEDOM FRENZY',
  'CONSTITUTIONAL CRISIS',
  'MANIFEST MAYHEM',
  'UNCLE SAM SLAM',
  'STAR-SPANGLED SIEGE',
]);

const BOSS_WAVE_NAMES: readonly string[] = Object.freeze([
  'THE COMMISSIONER',
  'THE FORKLIFT KING',
  'SENATOR RED TAPE',
  'ADMIRAL LOOPHOLE',
  'SUPREME DIRECTOR',
]);

export const LBS_BOSS_WAVE_INTERVAL = 5;
export const LBS_MAX_WAVE_COUNT = 50;

function distributeCounts(weights: readonly number[], total: number): number[] {
  const n = weights.length;
  if (n === 0) return [];
  const safeTotal = Math.max(n, Math.floor(total));
  const sum = weights.reduce((a, b) => a + Math.max(0.0001, b), 0);
  const raw = weights.map((w) => (Math.max(0.0001, w) / sum) * safeTotal);
  const counts = raw.map((v) => Math.max(1, Math.floor(v)));
  let assigned = counts.reduce((a, b) => a + b, 0);
  // Distribute leftover rounds by largest fractional remainder.
  if (assigned < safeTotal) {
    const order = raw
      .map((v, idx) => ({ idx, frac: v - Math.floor(v), w: weights[idx] }))
      .sort((a, b) => b.frac - a.frac || b.w - a.w || a.idx - b.idx);
    let k = 0;
    while (assigned < safeTotal) {
      counts[order[k % n].idx] += 1;
      assigned += 1;
      k += 1;
    }
  } else if (assigned > safeTotal) {
    // Trim from the largest counts (keep minimum 1).
    let guard = 0;
    while (assigned > safeTotal && guard < 1000) {
      let best = -1;
      for (let i = 0; i < n; i++) {
        if (counts[i] > 1 && (best === -1 || counts[i] > counts[best])) best = i;
      }
      if (best === -1) break;
      counts[best] -= 1;
      assigned -= 1;
      guard += 1;
    }
  }
  return counts;
}

/**
 * Generate deterministic Last Board Standing waves.
 * - waveCount: 0..50 (non-finite -> 0, fractional floored)
 * - difficulty: 0..1 (clamped)
 * - seed: optional numeric seed (default 0x1B5); same inputs -> identical waves.
 * Every 5th wave is a boss wave (adds boss entries). Every wave carries 3
 * deterministic upgrade choices (ids into WAVE_UPGRADE_DEFINITIONS).
 */
export function generateLbsWaves(waveCount: number, difficulty: number, seed = 0x1b5): WaveDef[] {
  const count = clamp(Math.floor(finiteOr(waveCount, 0)), 0, LBS_MAX_WAVE_COUNT);
  if (count <= 0) return [];
  const diff = clamp01(finiteOr(difficulty, 0));
  const safeSeed = (Number.isFinite(seed) ? Math.floor(seed) : 0) >>> 0;
  const rng = seededRandom(safeSeed);
  const waves: WaveDef[] = [];

  for (let waveNumber = 1; waveNumber <= count; waveNumber++) {
    const progress = count <= 1 ? 0 : (waveNumber - 1) / (count - 1);
    const waveDifficulty = clamp01(diff * 0.75 + progress * 0.25 + diff * progress * 0.2);
    const unlocked = LBS_ARCHETYPES.filter((a) => a.unlockWave <= waveNumber);
    const roster = unlocked.length > 0 ? unlocked : [LBS_ARCHETYPES[0]];

    const baseCount = 2 + waveNumber * 1.15 + diff * waveNumber * 0.55 + rng() * 1.2;
    const total = clamp(Math.round(baseCount), 2, 60);

    const maxTypes = Math.min(4, roster.length);
    const typeCount = clamp(1 + Math.floor(rng() * Math.min(3, roster.length)), 1, maxTypes);

    const chosen: LbsArchetypeInfo[] = [];
    const pool = [...roster];
    for (let k = 0; k < typeCount && pool.length > 0; k++) {
      const picked = pickWeighted(rng, pool, (a) => a.weight);
      chosen.push(picked);
      pool.splice(pool.indexOf(picked), 1);
    }

    // Newer archetypes get slightly more weight in later waves.
    const weights = chosen.map((a) => {
      const freshness = 1 + Math.min(0.6, (waveNumber - a.unlockWave) * 0.08);
      return a.weight * freshness * (0.85 + rng() * 0.3);
    });
    const counts = distributeCounts(weights, total);

    const entries: WaveEntry[] = [];
    let delay = 0;
    for (let k = 0; k < chosen.length; k++) {
      entries.push({
        archetypeId: chosen[k].id,
        count: Math.max(1, counts[k] ?? 1),
        delay: round2(delay),
      });
      delay += 0.7 + rng() * 0.5;
    }

    const isBossWave = waveNumber % LBS_BOSS_WAVE_INTERVAL === 0;
    let label: string;
    if (isBossWave) {
      const bossTier = Math.floor(waveNumber / LBS_BOSS_WAVE_INTERVAL) - 1;
      const bossCount = 1 + Math.min(2, bossTier);
      entries.push({ archetypeId: 'boss', count: bossCount, delay: round2(1.5 + rng()) });
      label = `WAVE ${waveNumber} — BOSS: ${BOSS_WAVE_NAMES[bossTier % BOSS_WAVE_NAMES.length]}`;
    } else {
      const titleIndex = Math.min(WAVE_TITLES.length - 1, Math.floor((waveNumber - 1) / 2));
      label = `WAVE ${waveNumber} — ${WAVE_TITLES[titleIndex]}`;
    }

    const upgradeRng = seededRandom((safeSeed ^ Math.imul(waveNumber + 1, 7919)) >>> 0);
    const upgradeChoices = getWaveUpgradeChoices(3, upgradeRng).map((u) => u.id);

    waves.push({
      id: `lbs-wave-${waveNumber}`,
      label,
      entries,
      upgradeChoices,
    });
  }

  return waves;
}

// ---------------------------------------------------------------------------
// Last Board Standing — upgrades
// ---------------------------------------------------------------------------

export type WaveUpgradeStatKey =
  | 'damageMul'
  | 'fireRateMul'
  | 'reloadMul'
  | 'shieldAdd'
  | 'styleGainMul'
  | 'trickPowerMul'
  | 'maxHealthAdd'
  | 'comboGuardAdd'
  | 'kickflipChargeAdd'
  | 'moveSpeedMul'
  | 'abilityCooldownMul'
  | 'eagleDurationAdd'
  | 'magnetMul'
  | 'critChanceAdd'
  | 'splashRadiusAdd'
  | 'pierceAdd'
  | 'maxEnergyAdd'
  | 'lifestealPerKill';

/**
 * Aggregated wave-upgrade modifiers. `*Mul` fields are multipliers around 1;
 * upgrades contribute additive deltas per stack (e.g. +0.20 damageMul), and
 * `*Add` fields are flat additive bonuses. Clamp ranges live in
 * WAVE_UPGRADE_STAT_LIMITS.
 */
export interface WaveUpgradeStats {
  damageMul: number;
  fireRateMul: number;
  reloadMul: number;
  shieldAdd: number;
  styleGainMul: number;
  trickPowerMul: number;
  maxHealthAdd: number;
  comboGuardAdd: number;
  kickflipChargeAdd: number;
  moveSpeedMul: number;
  abilityCooldownMul: number;
  eagleDurationAdd: number;
  magnetMul: number;
  critChanceAdd: number;
  splashRadiusAdd: number;
  pierceAdd: number;
  maxEnergyAdd: number;
  lifestealPerKill: number;
}

export const WAVE_UPGRADE_STAT_KEYS: readonly WaveUpgradeStatKey[] = Object.freeze([
  'damageMul',
  'fireRateMul',
  'reloadMul',
  'shieldAdd',
  'styleGainMul',
  'trickPowerMul',
  'maxHealthAdd',
  'comboGuardAdd',
  'kickflipChargeAdd',
  'moveSpeedMul',
  'abilityCooldownMul',
  'eagleDurationAdd',
  'magnetMul',
  'critChanceAdd',
  'splashRadiusAdd',
  'pierceAdd',
  'maxEnergyAdd',
  'lifestealPerKill',
]);

export const DEFAULT_WAVE_UPGRADE_STATS: Readonly<WaveUpgradeStats> = Object.freeze({
  damageMul: 1,
  fireRateMul: 1,
  reloadMul: 1,
  shieldAdd: 0,
  styleGainMul: 1,
  trickPowerMul: 1,
  maxHealthAdd: 0,
  comboGuardAdd: 0,
  kickflipChargeAdd: 0,
  moveSpeedMul: 1,
  abilityCooldownMul: 1,
  eagleDurationAdd: 0,
  magnetMul: 1,
  critChanceAdd: 0,
  splashRadiusAdd: 0,
  pierceAdd: 0,
  maxEnergyAdd: 0,
  lifestealPerKill: 0,
});

export const WAVE_UPGRADE_STAT_LIMITS: Readonly<Record<WaveUpgradeStatKey, readonly [number, number]>> = Object.freeze({
  damageMul: [1, 5],
  fireRateMul: [1, 3],
  reloadMul: [0.35, 1.5],
  shieldAdd: [0, 500],
  styleGainMul: [1, 4],
  trickPowerMul: [1, 4],
  maxHealthAdd: [0, 500],
  comboGuardAdd: [0, 3],
  kickflipChargeAdd: [0, 2],
  moveSpeedMul: [1, 2.5],
  abilityCooldownMul: [0.4, 1.25],
  eagleDurationAdd: [0, 30],
  magnetMul: [1, 5],
  critChanceAdd: [0, 0.75],
  splashRadiusAdd: [0, 10],
  pierceAdd: [0, 8],
  maxEnergyAdd: [0, 200],
  lifestealPerKill: [0, 50],
});

export type WaveUpgradeEffect = Partial<Record<WaveUpgradeStatKey, number>>;

export interface WaveUpgradeDefinition {
  id: string;
  name: string;
  description: string;
  rarity: RarityTier;
  /** Additive per-stack deltas applied to WaveUpgradeStats. */
  effect: WaveUpgradeEffect;
  /** Maximum number of stacks. */
  stacks: number;
}

export const WAVE_UPGRADE_DEFINITIONS: readonly WaveUpgradeDefinition[] = Object.freeze([
  Object.freeze({
    id: 'damage-up',
    name: 'Bigger Bullets',
    description: '+20% weapon damage per stack. Subtle as a bald eagle in a china shop.',
    rarity: 'common',
    effect: Object.freeze({ damageMul: 0.2 }),
    stacks: 5,
  }),
  Object.freeze({
    id: 'fire-rate',
    name: 'Rapid Fire',
    description: '+16% fire rate per stack. The trigger finger of a caffeinated minuteman.',
    rarity: 'common',
    effect: Object.freeze({ fireRateMul: 0.16 }),
    stacks: 5,
  }),
  Object.freeze({
    id: 'reload',
    name: 'Speed Loader',
    description: '-15% reload time per stack (minimum 35% of base reload).',
    rarity: 'common',
    effect: Object.freeze({ reloadMul: -0.15 }),
    stacks: 4,
  }),
  Object.freeze({
    id: 'shield',
    name: 'Liberty Shield',
    description: '+25 max shield per stack. Extended warranty on your personal freedom.',
    rarity: 'uncommon',
    effect: Object.freeze({ shieldAdd: 25 }),
    stacks: 5,
  }),
  Object.freeze({
    id: 'style-gain',
    name: 'Style Sermon',
    description: '+20% style energy gain per stack. Preach the gospel of the kickflip.',
    rarity: 'common',
    effect: Object.freeze({ styleGainMul: 0.2 }),
    stacks: 5,
  }),
  Object.freeze({
    id: 'trick-power',
    name: 'Trick Amplifier',
    description: '+20% trick score power per stack. Every flip is a campaign speech.',
    rarity: 'uncommon',
    effect: Object.freeze({ trickPowerMul: 0.2 }),
    stacks: 5,
  }),
  Object.freeze({
    id: 'max-health',
    name: 'Apple Pie Diet',
    description: '+25 max health per stack. Grandma approves of this legislation.',
    rarity: 'common',
    effect: Object.freeze({ maxHealthAdd: 25 }),
    stacks: 4,
  }),
  Object.freeze({
    id: 'combo-guard',
    name: 'Constitution Guard',
    description: 'Gain 1 combo-guard charge per stack (max 2). Protects one combo from being lost.',
    rarity: 'rare',
    effect: Object.freeze({ comboGuardAdd: 1 }),
    stacks: 2,
  }),
  Object.freeze({
    id: 'weapon-charge',
    name: 'Kickflip Capacitor',
    description: '+8% weapon charge on every kickflip per stack. Flip to reload.',
    rarity: 'uncommon',
    effect: Object.freeze({ kickflipChargeAdd: 0.08 }),
    stacks: 4,
  }),
  Object.freeze({
    id: 'speed',
    name: 'Speed Demon',
    description: '+6% skating speed per stack. Speed limits are socialist propaganda.',
    rarity: 'common',
    effect: Object.freeze({ moveSpeedMul: 0.06 }),
    stacks: 5,
  }),
  Object.freeze({
    id: 'ability-cooldown',
    name: 'Executive Order',
    description: '-10% special ability cooldowns per stack (minimum 40% of base cooldown).',
    rarity: 'rare',
    effect: Object.freeze({ abilityCooldownMul: -0.1 }),
    stacks: 4,
  }),
  Object.freeze({
    id: 'eagle-duration',
    name: 'Eagle Eye',
    description: '+2.5 seconds of Eagle Vision duration per stack. The eagle never blinks.',
    rarity: 'uncommon',
    effect: Object.freeze({ eagleDurationAdd: 2.5 }),
    stacks: 4,
  }),
  Object.freeze({
    id: 'magnet',
    name: 'Magnet Diplomacy',
    description: '+35% pickup magnet radius per stack. Collectibles come to you now.',
    rarity: 'common',
    effect: Object.freeze({ magnetMul: 0.35 }),
    stacks: 4,
  }),
  Object.freeze({
    id: 'crit-chance',
    name: 'Critical Patriotism',
    description: '+7% critical hit chance per stack (cap 75%).',
    rarity: 'rare',
    effect: Object.freeze({ critChanceAdd: 0.07 }),
    stacks: 5,
  }),
  Object.freeze({
    id: 'splash-radius',
    name: 'Collateral Freedom',
    description: '+0.6 m splash radius per stack. Everything is within range of liberty.',
    rarity: 'epic',
    effect: Object.freeze({ splashRadiusAdd: 0.6 }),
    stacks: 4,
  }),
  Object.freeze({
    id: 'pierce',
    name: 'Line Cutter',
    description: '+1 pierce per stack. No waiting in line, no waiting behind targets.',
    rarity: 'uncommon',
    effect: Object.freeze({ pierceAdd: 1 }),
    stacks: 3,
  }),
  Object.freeze({
    id: 'max-energy',
    name: 'Unlimited Stamina',
    description: '+15 max style energy per stack. A bigger tank for bigger freedoms.',
    rarity: 'rare',
    effect: Object.freeze({ maxEnergyAdd: 15 }),
    stacks: 4,
  }),
  Object.freeze({
    id: 'lifesteal',
    name: 'Second Amendment Snacks',
    description: '+6 health restored per elimination per stack.',
    rarity: 'epic',
    effect: Object.freeze({ lifestealPerKill: 6 }),
    stacks: 3,
  }),
]);

const UPGRADE_BY_ID: ReadonlyMap<string, WaveUpgradeDefinition> = new Map(
  WAVE_UPGRADE_DEFINITIONS.map((def) => [def.id, def]),
);

const RARITY_PICK_WEIGHTS: Readonly<Record<RarityTier, number>> = Object.freeze({
  common: 10,
  uncommon: 6.5,
  rare: 4,
  epic: 2,
  legendary: 1.2,
  'unconstitutionally-powerful': 0.6,
});

export function getWaveUpgradeDefinition(id: string): WaveUpgradeDefinition | undefined {
  return UPGRADE_BY_ID.get(id);
}

function clampUpgradeStat(key: WaveUpgradeStatKey, value: number): number {
  const [min, max] = WAVE_UPGRADE_STAT_LIMITS[key];
  return clamp(value, min, max);
}

function normalizeUpgradeStats(base?: Partial<WaveUpgradeStats> | null): WaveUpgradeStats {
  const out = { ...DEFAULT_WAVE_UPGRADE_STATS };
  if (!base) return out;
  for (const key of WAVE_UPGRADE_STAT_KEYS) {
    const v = base[key];
    if (typeof v === 'number' && Number.isFinite(v)) {
      out[key] = clampUpgradeStat(key, v);
    }
  }
  return out;
}

/**
 * Pure helper: apply `stacks` of upgrade `id` to a base stat block, returning
 * a new clamped WaveUpgradeStats object. Unknown ids return the normalized
 * base unchanged; stacks are floored and clamped to the upgrade's max stacks.
 */
export function applyWaveUpgrade(
  base: Partial<WaveUpgradeStats> | null | undefined,
  id: string,
  stacks = 1,
): WaveUpgradeStats {
  const out = normalizeUpgradeStats(base);
  const def = UPGRADE_BY_ID.get(id);
  if (!def) return out;
  const count = clamp(Math.floor(finiteOr(stacks, 0)), 0, def.stacks);
  if (count <= 0) return out;
  for (const key of WAVE_UPGRADE_STAT_KEYS) {
    const delta = def.effect[key];
    if (typeof delta !== 'number' || !Number.isFinite(delta)) continue;
    out[key] = clampUpgradeStat(key, out[key] + delta * count);
  }
  return out;
}

export interface WaveUpgradeChoiceOptions {
  /** Upgrade ids to exclude (e.g. already offered). */
  exclude?: readonly string[];
  /** Owned stack counts by upgrade id; maxed upgrades are skipped. */
  owned?: Readonly<Record<string, number>>;
}

/**
 * Deterministically pick `count` distinct upgrades without replacement,
 * weighted by rarity. `rng` accepts a seed number or a random function;
 * omitted uses a fixed seed (fully deterministic).
 */
export function getWaveUpgradeChoices(
  count = 3,
  rng?: Rng | number,
  options?: WaveUpgradeChoiceOptions,
): WaveUpgradeDefinition[] {
  const wanted = clamp(Math.floor(finiteOr(count, 3)), 0, WAVE_UPGRADE_DEFINITIONS.length);
  if (wanted <= 0) return [];
  const random: Rng =
    typeof rng === 'function' ? rng : seededRandom(typeof rng === 'number' && Number.isFinite(rng) ? Math.floor(rng) >>> 0 : 0x5eed);
  const exclude = new Set(options?.exclude ?? []);
  const owned = options?.owned ?? {};
  const pool = WAVE_UPGRADE_DEFINITIONS.filter((def) => {
    if (exclude.has(def.id)) return false;
    const have = finiteOr(owned[def.id], 0);
    return have < def.stacks;
  });
  const picked: WaveUpgradeDefinition[] = [];
  while (picked.length < wanted && pool.length > 0) {
    const choice = pickWeighted(random, pool, (def) => RARITY_PICK_WEIGHTS[def.rarity] ?? 1);
    picked.push(choice);
    pool.splice(pool.indexOf(choice), 1);
  }
  return picked;
}

// ---------------------------------------------------------------------------
// Sandbox
// ---------------------------------------------------------------------------

export type SandboxSettings = OperationMastery['sandboxSettings'];
export type SandboxDifficulty = SandboxSettings['difficulty'];

export const SANDBOX_DIFFICULTIES: readonly SandboxDifficulty[] = Object.freeze([
  'easy',
  'normal',
  'hard',
  'absurd',
]);

export const SANDBOX_LIMITS = Object.freeze({
  gravityMul: Object.freeze({ min: 0.1, max: 3, step: 0.05 }),
  timeScale: Object.freeze({ min: 0.25, max: 2, step: 0.05 }),
  enemyDensity: Object.freeze({ min: 0, max: 3, step: 0.1 }),
});

export const DEFAULT_SANDBOX_SETTINGS: SandboxSettings = Object.freeze({
  difficulty: 'normal',
  infiniteResources: false,
  gravityMul: 1,
  timeScale: 1,
  enemyDensity: 1,
  invincible: false,
});

export type SandboxModifierKey = keyof SandboxSettings;

export interface SandboxModifierDef {
  key: SandboxModifierKey;
  label: string;
  description: string;
  type: 'select' | 'toggle' | 'slider';
  min?: number;
  max?: number;
  step?: number;
  options?: readonly string[];
}

export const SANDBOX_MODIFIERS: readonly SandboxModifierDef[] = Object.freeze([
  Object.freeze({
    key: 'difficulty',
    label: 'Difficulty',
    description: 'Enemy health, damage, speed and density preset.',
    type: 'select',
    options: SANDBOX_DIFFICULTIES,
  }),
  Object.freeze({
    key: 'gravityMul',
    label: 'Gravity',
    description: 'Multiplier on player and world gravity. 1.0 is Earth; 0.1 is "oops, moon".',
    type: 'slider',
    min: SANDBOX_LIMITS.gravityMul.min,
    max: SANDBOX_LIMITS.gravityMul.max,
    step: SANDBOX_LIMITS.gravityMul.step,
  }),
  Object.freeze({
    key: 'timeScale',
    label: 'Time Scale',
    description: 'Global simulation speed multiplier. 0.25 is slow motion, 2.0 is energy drink.',
    type: 'slider',
    min: SANDBOX_LIMITS.timeScale.min,
    max: SANDBOX_LIMITS.timeScale.max,
    step: SANDBOX_LIMITS.timeScale.step,
  }),
  Object.freeze({
    key: 'enemyDensity',
    label: 'Enemy Density',
    description: 'Multiplier on how many enemies spawn. 0 hides them entirely.',
    type: 'slider',
    min: SANDBOX_LIMITS.enemyDensity.min,
    max: SANDBOX_LIMITS.enemyDensity.max,
    step: SANDBOX_LIMITS.enemyDensity.step,
  }),
  Object.freeze({
    key: 'invincible',
    label: 'Invincible',
    description: 'Player takes no damage.',
    type: 'toggle',
  }),
  Object.freeze({
    key: 'infiniteResources',
    label: 'Infinite Resources',
    description: 'Unlimited ammo, style energy and no cooldowns.',
    type: 'toggle',
  }),
]);

export interface SandboxDifficultyTuning {
  enemyHealthMul: number;
  enemyDamageMul: number;
  enemySpeedMul: number;
  enemyDensityMul: number;
  scoreMul: number;
  styleGainMul: number;
}

export const SANDBOX_DIFFICULTY_TUNING: Readonly<Record<SandboxDifficulty, Readonly<SandboxDifficultyTuning>>> = Object.freeze({
  easy: Object.freeze({
    enemyHealthMul: 0.75,
    enemyDamageMul: 0.7,
    enemySpeedMul: 0.9,
    enemyDensityMul: 0.8,
    scoreMul: 1.0,
    styleGainMul: 1.1,
  }),
  normal: Object.freeze({
    enemyHealthMul: 1,
    enemyDamageMul: 1,
    enemySpeedMul: 1,
    enemyDensityMul: 1,
    scoreMul: 1,
    styleGainMul: 1,
  }),
  hard: Object.freeze({
    enemyHealthMul: 1.35,
    enemyDamageMul: 1.3,
    enemySpeedMul: 1.12,
    enemyDensityMul: 1.25,
    scoreMul: 1.25,
    styleGainMul: 1,
  }),
  absurd: Object.freeze({
    enemyHealthMul: 2,
    enemyDamageMul: 1.8,
    enemySpeedMul: 1.3,
    enemyDensityMul: 1.6,
    scoreMul: 1.75,
    styleGainMul: 0.95,
  }),
});

export interface SandboxDifficultyResult extends SandboxDifficultyTuning {
  difficulty: SandboxDifficulty;
  /** Effective enemy density: base density × difficulty density multiplier, clamped 0..3. */
  enemyDensity: number;
}

function isSandboxDifficulty(value: unknown): value is SandboxDifficulty {
  return value === 'easy' || value === 'normal' || value === 'hard' || value === 'absurd';
}

/**
 * Resolve difficulty multipliers and the effective enemy density.
 * `base` may be a sandbox settings-like object (uses `enemyDensity`) or a
 * plain base density number (default 1).
 */
export function applySandboxDifficulty(
  base: number | { enemyDensity?: number } | null | undefined,
  difficulty: SandboxDifficulty = 'normal',
): SandboxDifficultyResult {
  const diff: SandboxDifficulty = isSandboxDifficulty(difficulty) ? difficulty : 'normal';
  const tuning = SANDBOX_DIFFICULTY_TUNING[diff];
  let baseDensity = 1;
  if (typeof base === 'number') baseDensity = finiteOr(base, 1);
  else if (base && typeof base === 'object') baseDensity = finiteOr(base.enemyDensity, 1);
  baseDensity = clamp(baseDensity, SANDBOX_LIMITS.enemyDensity.min, SANDBOX_LIMITS.enemyDensity.max);
  return {
    difficulty: diff,
    enemyHealthMul: tuning.enemyHealthMul,
    enemyDamageMul: tuning.enemyDamageMul,
    enemySpeedMul: tuning.enemySpeedMul,
    enemyDensityMul: tuning.enemyDensityMul,
    scoreMul: tuning.scoreMul,
    styleGainMul: tuning.styleGainMul,
    enemyDensity: round2(clamp(baseDensity * tuning.enemyDensityMul, 0, SANDBOX_LIMITS.enemyDensity.max)),
  };
}

/** Merge arbitrary sandbox input with defaults and clamp to legal ranges. */
export function clampSandboxSettings(
  settings?: Partial<SandboxSettings> | null,
): SandboxSettings {
  const s = settings ?? {};
  const d = DEFAULT_SANDBOX_SETTINGS;
  return {
    difficulty: isSandboxDifficulty(s.difficulty) ? s.difficulty : d.difficulty,
    infiniteResources:
      typeof s.infiniteResources === 'boolean' ? s.infiniteResources : d.infiniteResources,
    gravityMul: round2(
      clamp(
        finiteOr(s.gravityMul, d.gravityMul),
        SANDBOX_LIMITS.gravityMul.min,
        SANDBOX_LIMITS.gravityMul.max,
      ),
    ),
    timeScale: round2(
      clamp(
        finiteOr(s.timeScale, d.timeScale),
        SANDBOX_LIMITS.timeScale.min,
        SANDBOX_LIMITS.timeScale.max,
      ),
    ),
    enemyDensity: round2(
      clamp(
        finiteOr(s.enemyDensity, d.enemyDensity),
        SANDBOX_LIMITS.enemyDensity.min,
        SANDBOX_LIMITS.enemyDensity.max,
      ),
    ),
    invincible: typeof s.invincible === 'boolean' ? s.invincible : d.invincible,
  };
}
