import type { TrickDefinition } from '../contracts';
import { MANUAL, SCORING, TRICKS } from '../config/tuning';

/**
 * GRIPTAPE trick catalogue.
 *
 * Canonical ids follow the naming used across the game (e.g. `frontside-180`,
 * `360-flip`, `pop-shove-it`). Legacy short ids from CONTRACTS.md (`fs-180`,
 * `bs-540`, ...) are accepted by `getTrickDefinition` / `resolveTrickId`.
 *
 * Base scores for flip/shove tricks are multiplied by a timing quality in
 * [0.9, 1.15] at completion. Grab definitions use `TRICKS.grabScorePerSecond`
 * as their per-second rate (points = baseScore * heldSeconds * holdQuality).
 * Grind / manual definitions carry reference scores only; scoring for those
 * categories is time-based in `ScoringSystem`.
 */

function define(def: TrickDefinition): TrickDefinition {
  return Object.freeze(def);
}

export const TRICK_DEFINITIONS: readonly TrickDefinition[] = Object.freeze([
  // --- Ollies -------------------------------------------------------------
  define({
    id: 'ollie',
    name: 'Ollie',
    category: 'ollie',
    baseScore: 50,
    duration: 0.32,
    flipAxis: 'none',
    flipTurns: 0,
    shoveTurns: 0,
    visual: 'ollie',
    description: 'Pop straight off the tail.',
  }),
  define({
    id: 'nollie',
    name: 'Nollie',
    category: 'ollie',
    baseScore: 60,
    duration: 0.32,
    flipAxis: 'none',
    flipTurns: 0,
    shoveTurns: 0,
    visual: 'ollie',
    description: 'Pop off the nose for a little extra style.',
  }),

  // --- Flips --------------------------------------------------------------
  define({
    id: 'kickflip',
    name: 'Kickflip',
    category: 'flip',
    baseScore: 100,
    duration: TRICKS.flipDuration,
    flipAxis: 'kick',
    flipTurns: 1,
    shoveTurns: 0,
    visual: 'kickflip',
    description: 'Flick the front foot off the rail and catch the board after one full flip.',
  }),
  define({
    id: 'heelflip',
    name: 'Heelflip',
    category: 'flip',
    baseScore: 100,
    duration: TRICKS.flipDuration,
    flipAxis: 'heel',
    flipTurns: 1,
    shoveTurns: 0,
    visual: 'heelflip',
    description: 'Flick the heel edge and catch the board after one full flip.',
  }),

  // --- Shove-its ----------------------------------------------------------
  define({
    id: 'pop-shove-it',
    name: 'Pop Shove-it',
    category: 'shove',
    baseScore: 80,
    duration: TRICKS.shoveDuration,
    flipAxis: 'shove',
    flipTurns: 0,
    shoveTurns: 1,
    visual: 'shoveit',
    description: 'Pop and shove the board through a 180 under your feet.',
  }),
  define({
    id: 'frontside-shove-it',
    name: 'Frontside Shove-it',
    category: 'shove',
    baseScore: 90,
    duration: TRICKS.fsShoveDuration,
    flipAxis: 'shove',
    flipTurns: 0,
    shoveTurns: 1,
    visual: 'shoveit',
    description: 'Steer into the pop shove-it for a frontside 180 spin.',
  }),

  // --- Combo flips --------------------------------------------------------
  define({
    id: 'varial-kickflip',
    name: 'Varial Kickflip',
    category: 'flip',
    baseScore: 200,
    duration: TRICKS.varialDuration,
    flipAxis: 'kick',
    flipTurns: 1,
    shoveTurns: 1,
    visual: 'varial',
    description: 'Heelflip + Shove-it (or Kickflip + Shove-it) within the combo window.',
  }),
  define({
    id: '360-flip',
    name: '360 Flip',
    category: 'flip',
    baseScore: 400,
    duration: TRICKS.treFlipDuration,
    flipAxis: 'kick',
    flipTurns: 1,
    shoveTurns: 1,
    visual: 'treflip',
    description: 'Kickflip + Shove-it (either order) inside the combo window.',
  }),

  // --- Grabs (held, scored per second) ------------------------------------
  define({
    id: 'indy',
    name: 'Indy Grab',
    category: 'grab',
    baseScore: TRICKS.grabScorePerSecond,
    duration: 0,
    flipAxis: 'none',
    flipTurns: 0,
    shoveTurns: 0,
    grab: 'indy',
    visual: 'indy',
    description: 'Hold G in the air and keep the steering neutral or right.',
  }),
  define({
    id: 'melon',
    name: 'Melon Grab',
    category: 'grab',
    baseScore: TRICKS.grabScorePerSecond,
    duration: 0,
    flipAxis: 'none',
    flipTurns: 0,
    shoveTurns: 0,
    grab: 'melon',
    visual: 'melon',
    description: 'Hold G in the air while steering left (steer < -0.3).',
  }),

  // --- Grinds (handled by GrindSystem + ScoringSystem) --------------------
  define({
    id: '50-50',
    name: '50-50',
    category: 'grind',
    baseScore: 100,
    duration: 0,
    flipAxis: 'none',
    flipTurns: 0,
    shoveTurns: 0,
    visual: 'none',
    description: 'Both trucks locked on the rail or ledge.',
  }),
  define({
    id: 'boardslide',
    name: 'Boardslide',
    category: 'grind',
    baseScore: 130,
    duration: 0,
    flipAxis: 'none',
    flipTurns: 0,
    shoveTurns: 0,
    visual: 'none',
    description: 'Deck perpendicular to the rail, sliding on the middle.',
  }),
  define({
    id: 'nosegrind',
    name: 'Nosegrind',
    category: 'grind',
    baseScore: 140,
    duration: 0,
    flipAxis: 'none',
    flipTurns: 0,
    shoveTurns: 0,
    visual: 'none',
    description: 'Balanced on the front truck.',
  }),
  define({
    id: '5-0',
    name: '5-0 Grind',
    category: 'grind',
    baseScore: 150,
    duration: 0,
    flipAxis: 'none',
    flipTurns: 0,
    shoveTurns: 0,
    visual: 'none',
    description: 'Balanced on the back truck.',
  }),
  define({
    id: 'crooked',
    name: 'Crooked Grind',
    category: 'grind',
    baseScore: 180,
    duration: 0,
    flipAxis: 'none',
    flipTurns: 0,
    shoveTurns: 0,
    visual: 'none',
    description: 'Nosegrind with the tail dipped and deck angled out.',
  }),

  // --- Manuals (handled by ManualSystem + ScoringSystem) ------------------
  define({
    id: 'manual',
    name: 'Manual',
    category: 'manual',
    baseScore: MANUAL.manualScoreRate,
    duration: 0,
    flipAxis: 'none',
    flipTurns: 0,
    shoveTurns: 0,
    visual: 'none',
    description: 'Wheelie balanced on the back wheels.',
  }),
  define({
    id: 'nose-manual',
    name: 'Nose Manual',
    category: 'manual',
    baseScore: MANUAL.noseScoreRate,
    duration: 0,
    flipAxis: 'none',
    flipTurns: 0,
    shoveTurns: 0,
    visual: 'none',
    description: 'Wheelie balanced on the front wheels.',
  }),

  // --- Air rotations (created by TrickEngine.land) ------------------------
  define({
    id: 'frontside-180',
    name: 'Frontside 180',
    category: 'rotation',
    baseScore: TRICKS.rotation180Score,
    duration: 0,
    flipAxis: 'none',
    flipTurns: 0,
    shoveTurns: 0,
    visual: 'none',
    description: 'Clean 180-degree frontside spin (positive net yaw).',
  }),
  define({
    id: 'backside-180',
    name: 'Backside 180',
    category: 'rotation',
    baseScore: TRICKS.rotation180Score,
    duration: 0,
    flipAxis: 'none',
    flipTurns: 0,
    shoveTurns: 0,
    visual: 'none',
    description: 'Clean 180-degree backside spin (negative net yaw).',
  }),
  define({
    id: 'frontside-360',
    name: 'Frontside 360',
    category: 'rotation',
    baseScore: TRICKS.rotation360Score,
    duration: 0,
    flipAxis: 'none',
    flipTurns: 0,
    shoveTurns: 0,
    visual: 'none',
    description: 'Clean 360-degree frontside spin.',
  }),
  define({
    id: 'backside-360',
    name: 'Backside 360',
    category: 'rotation',
    baseScore: TRICKS.rotation360Score,
    duration: 0,
    flipAxis: 'none',
    flipTurns: 0,
    shoveTurns: 0,
    visual: 'none',
    description: 'Clean 360-degree backside spin.',
  }),
  define({
    id: 'frontside-540',
    name: 'Frontside 540',
    category: 'rotation',
    baseScore: TRICKS.rotation540Score,
    duration: 0,
    flipAxis: 'none',
    flipTurns: 0,
    shoveTurns: 0,
    visual: 'none',
    description: 'Clean 540-degree frontside spin.',
  }),
  define({
    id: 'backside-540',
    name: 'Backside 540',
    category: 'rotation',
    baseScore: TRICKS.rotation540Score,
    duration: 0,
    flipAxis: 'none',
    flipTurns: 0,
    shoveTurns: 0,
    visual: 'none',
    description: 'Clean 540-degree backside spin.',
  }),

  // --- Gaps (triggered by the world / challenge systems) ------------------
  define({
    id: 'gap',
    name: 'Gap',
    category: 'gap',
    baseScore: SCORING.gapBaseScore,
    duration: 0,
    flipAxis: 'none',
    flipTurns: 0,
    shoveTurns: 0,
    visual: 'none',
    description: 'Cleared a gap between two spots.',
  }),
]);

/** Canonical lookup: definition id -> definition. */
export const TRICK_DEFINITION_MAP: ReadonlyMap<string, TrickDefinition> = new Map(
  TRICK_DEFINITIONS.map((def) => [def.id, def] as const),
);

/**
 * Short historical ids (documented in CONTRACTS.md) mapped to canonical ids.
 * `getTrickDefinition` resolves these transparently.
 */
export const TRICK_ID_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  'fs-180': 'frontside-180',
  'bs-180': 'backside-180',
  'fs-360': 'frontside-360',
  'bs-360': 'backside-360',
  'fs-540': 'frontside-540',
  'bs-540': 'backside-540',
});

/** Resolve a canonical or alias trick id to the canonical definition id. */
export function resolveTrickId(id: string): string {
  return TRICK_ID_ALIASES[id] ?? id;
}

/** Look up a trick definition by canonical id or short alias (e.g. `fs-180`). */
export function getTrickDefinition(id: string): TrickDefinition | undefined {
  const direct = TRICK_DEFINITION_MAP.get(id);
  if (direct) return direct;
  const canonical = TRICK_ID_ALIASES[id];
  return canonical ? TRICK_DEFINITION_MAP.get(canonical) : undefined;
}
