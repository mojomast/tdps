/**
 * GRIPTAPE — graphics quality presets.
 *
 * Pure data + renderer helpers (no DOM access at import time), safe to import
 * from node tests and worker contexts.
 */
import * as THREE from 'three';
import type { QualityLevel } from '../contracts';

export interface QualityPreset {
  /** Hard cap applied to `window.devicePixelRatio` when sizing the drawing buffer. */
  readonly pixelRatioCap: number;
  /** Whether the sun casts real-time shadow maps. */
  readonly shadows: boolean;
  /** Square shadow map edge length in texels (power of two). */
  readonly shadowMapSize: number;
  /** Half-extent (metres) of the orthographic sun-shadow frustum around the player. */
  readonly shadowDistance: number;
  /** Multiplier applied to VFX particle counts by the effects system. */
  readonly particleScale: number;
  /** Alias of `particleScale` (contract wording: "particles"). */
  readonly particles: number;
  /** Whether MSAA should be requested when the WebGL context is created. */
  readonly msaa: boolean;
  /** Alias of `msaa` (contract wording: "antialias"). */
  readonly antialias: boolean;
  /** Linear fog start distance (metres). */
  readonly fogNear: number;
  /** Linear fog end distance (metres). */
  readonly fogFar: number;
  /** Number of procedural cloud layers rendered by the sky shader. */
  readonly cloudLayers: number;
  /** Target anisotropy for procedural material textures. */
  readonly textureAnisotropy: number;
}

function definePreset(
  p: Omit<QualityPreset, 'particles' | 'antialias'>,
): QualityPreset {
  return Object.freeze({ ...p, particles: p.particleScale, antialias: p.msaa });
}

/**
 * Presets are ordered low → ultra. `high` is the default target and respects
 * the 1080p performance budget (2048 shadow map, 1.0 particle scale).
 */
export const QUALITY_PRESETS: Readonly<Record<QualityLevel, QualityPreset>> = Object.freeze({
  low: definePreset({
    pixelRatioCap: 1,
    shadows: false,
    shadowMapSize: 512,
    shadowDistance: 26,
    particleScale: 0.35,
    msaa: false,
    fogNear: 60,
    fogFar: 300,
    cloudLayers: 1,
    textureAnisotropy: 1,
  }),
  medium: definePreset({
    pixelRatioCap: 1.25,
    shadows: true,
    shadowMapSize: 1024,
    shadowDistance: 38,
    particleScale: 0.65,
    msaa: false,
    fogNear: 70,
    fogFar: 340,
    cloudLayers: 2,
    textureAnisotropy: 4,
  }),
  high: definePreset({
    pixelRatioCap: 1.5,
    shadows: true,
    shadowMapSize: 2048,
    shadowDistance: 48,
    particleScale: 1,
    msaa: true,
    fogNear: 85,
    fogFar: 380,
    cloudLayers: 2,
    textureAnisotropy: 8,
  }),
  ultra: definePreset({
    pixelRatioCap: 2,
    shadows: true,
    shadowMapSize: 4096,
    shadowDistance: 64,
    particleScale: 1.35,
    msaa: true,
    fogNear: 95,
    fogFar: 420,
    cloudLayers: 3,
    textureAnisotropy: 16,
  }),
});

/** Ordered list of all quality levels, cheapest first. */
export const QUALITY_LEVELS: readonly QualityLevel[] = Object.freeze([
  'low',
  'medium',
  'high',
  'ultra',
]);

/** Safe lookup that falls back to `high` for unknown values. */
export function getQualityPreset(level: QualityLevel | string | null | undefined): QualityPreset {
  if (level === 'low' || level === 'medium' || level === 'high' || level === 'ultra') {
    return QUALITY_PRESETS[level];
  }
  return QUALITY_PRESETS.high;
}

function currentDevicePixelRatio(): number {
  if (typeof window === 'undefined') return 1;
  const dpr = window.devicePixelRatio;
  return typeof dpr === 'number' && Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
}

/**
 * Applies pixel-ratio cap and shadow-map toggles for a quality level.
 * Returns the preset that was applied. Call `renderer.setSize` afterwards if
 * the window dimensions changed (setPixelRatio already refreshes the buffer).
 */
export function applyQualityToRenderer(
  renderer: THREE.WebGLRenderer,
  level: QualityLevel,
): QualityPreset {
  const preset = getQualityPreset(level);
  const ratio = Math.min(currentDevicePixelRatio(), preset.pixelRatioCap);
  renderer.setPixelRatio(ratio);
  renderer.shadowMap.enabled = preset.shadows;
  // three r186+ folded the soft PCF path into PCFShadowMap (PCFSoftShadowMap is deprecated).
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.needsUpdate = true;
  return preset;
}
