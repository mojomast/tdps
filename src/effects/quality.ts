import type { QualityLevel } from '../contracts';

/**
 * Quality scaling for the VFX system.
 *
 * Particle pool capacities are derived from the "high" (100%) baseline and
 * scaled by the quality fraction (low 25%, medium 55%, high 100%, ultra 130%).
 * Speed lines are a screen-space overlay and are disabled on low quality.
 */
export interface EffectsQualityConfig {
  readonly quality: QualityLevel;
  /** Fraction of the high-quality particle budget (0.25 / 0.55 / 1 / 1.3). */
  readonly fraction: number;
  readonly dust: number;
  readonly sparks: number;
  readonly glow: number;
  readonly rings: number;
  readonly speedLines: number;
  /** Multiplier applied to continuous emission rates and burst counts. */
  readonly rateScale: number;
  /** Peak additive strength of speed lines in linear light (0 disables them). */
  readonly speedLineOpacity: number;
}

export const EFFECTS_QUALITY_LEVELS: readonly QualityLevel[] = ['low', 'medium', 'high', 'ultra'];

/** Pool capacities at high (100%) quality. */
export const EFFECTS_BASE_CAPS = {
  dust: 320,
  sparks: 260,
  glow: 120,
  rings: 12,
  speedLines: 15,
} as const;

export const EFFECTS_QUALITY_FRACTION: Readonly<Record<QualityLevel, number>> = {
  low: 0.25,
  medium: 0.55,
  high: 1,
  ultra: 1.3,
};

/** Hard ceiling for camera-space speed lines (kept deliberately few: 8–20). */
export const EFFECTS_MAX_SPEED_LINES = 20;

export function isQualityLevel(value: unknown): value is QualityLevel {
  return value === 'low' || value === 'medium' || value === 'high' || value === 'ultra';
}

export function normalizeQuality(value: unknown): QualityLevel {
  return isQualityLevel(value) ? value : 'high';
}

const SPEED_LINE_OPACITY: Readonly<Record<QualityLevel, number>> = {
  low: 0,
  medium: 0.032,
  high: 0.05,
  ultra: 0.065,
};

export function getEffectsQualityConfig(quality: QualityLevel): EffectsQualityConfig {
  const q = normalizeQuality(quality);
  const fraction = EFFECTS_QUALITY_FRACTION[q];
  const scaled = (base: number): number => Math.max(1, Math.round(base * fraction));
  const speedLines =
    q === 'low'
      ? 0
      : Math.min(EFFECTS_MAX_SPEED_LINES, Math.round(EFFECTS_BASE_CAPS.speedLines * fraction));
  return {
    quality: q,
    fraction,
    dust: scaled(EFFECTS_BASE_CAPS.dust),
    sparks: scaled(EFFECTS_BASE_CAPS.sparks),
    glow: scaled(EFFECTS_BASE_CAPS.glow),
    rings: scaled(EFFECTS_BASE_CAPS.rings),
    speedLines,
    rateScale: fraction,
    speedLineOpacity: SPEED_LINE_OPACITY[q],
  };
}
