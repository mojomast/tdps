/**
 * GRIPTAPE UI — pure formatting helpers.
 *
 * No DOM / browser APIs in this module so it can be unit-tested in Node.
 */
import type {
  AudioTrackInfo,
  ChallengeKind,
  ComboPhase,
  DistrictId,
  MovementMode,
  SurfaceKind,
} from '../contracts';

// ---------------------------------------------------------------------------
// Numbers
// ---------------------------------------------------------------------------

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

/** Round to `decimals` and strip trailing zeros (1.50 -> "1.5", 2.0 -> "2"). */
export function trimNumber(value: number, decimals = 1): string {
  if (!Number.isFinite(value)) return '0';
  const fixed = value.toFixed(Math.max(0, Math.min(6, decimals)));
  if (!fixed.includes('.')) return fixed;
  return fixed.replace(/0+$/, '').replace(/\.$/, '');
}

/** 1234567 -> "1,234,567". Negative / non-finite values clamp to "0". */
export function formatScore(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  const rounded = Math.round(value);
  return String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function formatSignedScore(value: number): string {
  return `+${formatScore(value)}`;
}

/** 2.5 -> "×2.5", 3 -> "×3.0". */
export function formatMultiplier(multiplier: number): string {
  if (!Number.isFinite(multiplier)) return '×1.0';
  return `×${(Math.round(multiplier * 10) / 10).toFixed(1)}`;
}

/** 1.12 -> "×1.12" (trick catch quality). */
export function formatTrickQuality(quality: number): string {
  if (!Number.isFinite(quality)) return '×1.00';
  return `×${quality.toFixed(2)}`;
}

/** 0.734 -> "73%". */
export function formatPercent(fraction: number): string {
  return `${Math.round(clamp(fraction, 0, 1) * 100)}%`;
}

/** Safe progress ratio (never NaN / negative / > 1). */
export function progressFraction(value: number, target: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(target) || target <= 0) return 0;
  return clamp(value / target, 0, 1);
}

// ---------------------------------------------------------------------------
// Speed / distance
// ---------------------------------------------------------------------------

export type SpeedUnits = 'metric' | 'imperial';

export interface SpeedReadout {
  /** Rounded numeric string, e.g. "36". */
  value: string;
  /** "km/h" or "mph". */
  unit: 'km/h' | 'mph';
  numeric: number;
}

export function kmhToMph(kmh: number): number {
  if (!Number.isFinite(kmh)) return 0;
  return Math.max(0, kmh) * 0.621371;
}

export function formatSpeed(kmh: number, units: SpeedUnits): SpeedReadout {
  const safe = Number.isFinite(kmh) && kmh > 0 ? kmh : 0;
  if (units === 'imperial') {
    const mph = Math.round(kmhToMph(safe));
    return { value: String(mph), unit: 'mph', numeric: mph };
  }
  const metric = Math.round(safe);
  return { value: String(metric), unit: 'km/h', numeric: metric };
}

export function formatDistance(meters: number, units: SpeedUnits): string {
  const m = Number.isFinite(meters) && meters > 0 ? meters : 0;
  if (units === 'imperial') {
    const feet = m * 3.28084;
    if (feet < 5280) return `${Math.round(feet)} ft`;
    return `${(m / 1609.344).toFixed(1)} mi`;
  }
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(1)} km`;
}

// ---------------------------------------------------------------------------
// Time / dates
// ---------------------------------------------------------------------------

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** 84.7 -> "1:24". Unbounded minutes (3661 -> "61:01"). */
export function formatTime(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${pad2(secs)}`;
}

/** 8.44 -> "0:08.4" (replay clock, tenths; rounds with carry). */
export function formatTimePrecise(seconds: number): string {
  const tenths = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 10) : 0;
  const mins = Math.floor(tenths / 600);
  const rem = tenths % 600;
  const secs = Math.floor(rem / 10);
  const frac = rem % 10;
  return `${mins}:${pad2(secs)}.${frac}`;
}

/** Countdown: "1:24" above 10 s, "8.4s" in the final ten seconds. */
export function formatCountdown(seconds: number): string {
  const s = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  if (s >= 10) return formatTime(Math.ceil(s));
  return `${s.toFixed(1)}s`;
}

/** 42 -> "42s", 125 -> "2m 05s", 3725 -> "1h 02m". */
export function formatPlayTime(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  if (total < 60) return `${total}s`;
  if (total < 3600) return `${Math.floor(total / 60)}m ${pad2(total % 60)}s`;
  return `${Math.floor(total / 3600)}h ${pad2(Math.floor((total % 3600) / 60))}m`;
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'] as const;

/** UTC "12 FEB 2026" stamp, or "—" when missing/invalid. */
export function formatDate(timestamp?: number): string {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp) || timestamp <= 0) return '—';
  const d = new Date(timestamp);
  const ms = d.getTime();
  if (!Number.isFinite(ms)) return '—';
  return `${pad2(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

// ---------------------------------------------------------------------------
// Challenges
// ---------------------------------------------------------------------------

export const CHALLENGE_KINDS: readonly ChallengeKind[] = [
  'score', 'grind', 'combo', 'gap', 'line', 'race', 'precision', 'collectible', 'explore', 'manual', 'trick',
];

export const CHALLENGE_KIND_LABELS: Readonly<Record<ChallengeKind, string>> = Object.freeze({
  score: 'SCORE',
  grind: 'GRIND',
  combo: 'COMBO',
  gap: 'GAP',
  line: 'LINE',
  race: 'RACE',
  precision: 'PRECISION',
  collectible: 'COLLECT',
  explore: 'EXPLORE',
  manual: 'MANUAL',
  trick: 'TRICK',
});

export function isChallengeKind(value: unknown): value is ChallengeKind {
  return typeof value === 'string' && (CHALLENGE_KINDS as readonly string[]).includes(value);
}

export function challengeKindLabel(kind: string): string {
  if (isChallengeKind(kind)) return CHALLENGE_KIND_LABELS[kind];
  return kind ? kind.toUpperCase() : 'CHALLENGE';
}

export function formatChallengeTarget(kind: ChallengeKind | string, target: number): string {
  const t = Number.isFinite(target) && target > 0 ? target : 0;
  switch (kind) {
    case 'score':
    case 'combo':
      return `${formatScore(t)} PTS`;
    case 'grind':
    case 'manual':
      return `${trimNumber(t, 1)}s`;
    case 'gap':
      return `${trimNumber(t, 1)} m`;
    case 'line':
    case 'race':
      return `${trimNumber(t, 0)} CHECKPOINTS`;
    case 'collectible':
      return `${trimNumber(t, 0)} TAPES`;
    case 'explore':
      return `${trimNumber(t, 0)} SPOTS`;
    case 'precision':
      return `${formatScore(t)} PTS`;
    case 'trick':
      return 'LAND IT';
    default:
      return formatScore(t);
  }
}

/** Compact per-value readout used by the HUD tracker ("2,450 / 5,000"). */
export function formatChallengeValue(kind: ChallengeKind | string, value: number): string {
  const v = Number.isFinite(value) && value > 0 ? value : 0;
  switch (kind) {
    case 'score':
    case 'combo':
    case 'precision':
      return formatScore(v);
    case 'grind':
    case 'manual':
      return `${v.toFixed(1)}s`;
    case 'gap':
      return `${v.toFixed(1)}m`;
    case 'line':
    case 'race':
    case 'collectible':
    case 'explore':
    case 'trick':
      return String(Math.round(v));
    default:
      return formatScore(v);
  }
}

export function formatChallengeProgress(kind: ChallengeKind | string, progress: number, target: number): string {
  return `${formatChallengeValue(kind, progress)} / ${formatChallengeValue(kind, target)}`;
}

// ---------------------------------------------------------------------------
// HUD vocabulary
// ---------------------------------------------------------------------------

export function formatMode(mode: MovementMode | string): string {
  switch (mode) {
    case 'ground': return 'GROUND';
    case 'air': return 'AIR';
    case 'grind': return 'GRIND';
    case 'manual': return 'MANUAL';
    case 'bail': return 'BAIL';
    default: return String(mode || '').toUpperCase();
  }
}

export function formatStance(stance: string): string {
  if (!stance) return '';
  return stance.toUpperCase();
}

const SURFACE_LABELS: Readonly<Record<SurfaceKind, string>> = Object.freeze({
  concrete: 'CONCRETE',
  asphalt: 'ASPHALT',
  marble: 'MARBLE',
  wood: 'WOOD',
  metal: 'STEEL',
  brick: 'BRICK',
  tile: 'TILE',
  plastic: 'SPORT SURFACE',
  dirt: 'DIRT',
  coping: 'COPING',
});

export function formatSurface(surface: SurfaceKind | string): string {
  if (typeof surface === 'string' && surface in SURFACE_LABELS) return SURFACE_LABELS[surface as SurfaceKind];
  return String(surface || '').toUpperCase();
}

export function formatBalanceKind(kind: string): string {
  switch (kind) {
    case '50-50': return '50-50';
    case 'boardslide': return 'BOARDSLIDE';
    case 'nosegrind': return 'NOSEGRIND';
    case 'five-0': return '5-0 GRIND';
    case 'crooked': return 'CROOKED GRIND';
    case 'manual': return 'MANUAL';
    case 'nose': return 'NOSE MANUAL';
    case 'none':
    case '':
      return 'BALANCE';
    default:
      return String(kind).toUpperCase();
  }
}

export function formatComboPhase(phase: ComboPhase | string): string {
  switch (phase) {
    case 'tricks': return 'TRICKS';
    case 'grind': return 'GRIND';
    case 'manual': return 'MANUAL';
    case 'landing': return 'LAND IT';
    case 'none': return 'COMBO';
    default: return String(phase || 'COMBO').toUpperCase();
  }
}

const DISTRICT_NAMES: Readonly<Record<DistrictId, string>> = Object.freeze({
  plaza: 'Embarcadero Plaza',
  park: 'Tidewater Skatepark',
  industrial: 'Dockyard Works',
  downtown: 'Marigold Street',
  waterfront: 'Coral Bay Boardwalk',
});

export const DISTRICT_IDS: readonly DistrictId[] = ['plaza', 'park', 'industrial', 'downtown', 'waterfront'];

export function isDistrictId(value: unknown): value is DistrictId {
  return typeof value === 'string' && (DISTRICT_IDS as readonly string[]).includes(value);
}

export function formatDistrictName(id: DistrictId | 'any' | string, fallback?: string): string {
  if (id === 'any') return fallback || 'MARISOL BAY';
  if (isDistrictId(id)) return DISTRICT_NAMES[id];
  return fallback || String(id || '').toUpperCase();
}

// ---------------------------------------------------------------------------
// Audio / replay
// ---------------------------------------------------------------------------

export function formatTrackMeta(track: Pick<AudioTrackInfo, 'artist' | 'genre' | 'bpm'>): string {
  const parts: string[] = [];
  if (track.artist) parts.push(track.artist);
  if (track.genre) parts.push(track.genre);
  if (Number.isFinite(track.bpm) && track.bpm > 0) parts.push(`${Math.round(track.bpm)} BPM`);
  return parts.join(' · ');
}

/** Cycles forward through tracks; returns null when empty. */
export function nextTrackId(tracks: readonly { id: string }[], currentId: string | null): string | null {
  if (!tracks.length) return null;
  const idx = currentId ? tracks.findIndex((t) => t.id === currentId) : -1;
  if (idx === -1) return tracks[0].id;
  return tracks[(idx + 1) % tracks.length].id;
}

export function prevTrackId(tracks: readonly { id: string }[], currentId: string | null): string | null {
  if (!tracks.length) return null;
  const idx = currentId ? tracks.findIndex((t) => t.id === currentId) : -1;
  if (idx === -1) return tracks[tracks.length - 1].id;
  return tracks[(idx - 1 + tracks.length) % tracks.length].id;
}

/** 1 -> "1×", 0.25 -> "0.25×", 0.5 -> "0.5×". */
export function formatSpeedMultiplier(speed: number): string {
  const s = Number.isFinite(speed) && speed > 0 ? speed : 1;
  return `${trimNumber(s, 2)}×`;
}

export function formatCameraMode(mode: string): string {
  return String(mode || 'follow').toUpperCase();
}

// ---------------------------------------------------------------------------
// Settings readouts
// ---------------------------------------------------------------------------

export function formatSettingValue(key: string, value: number | string | boolean): string {
  switch (key) {
    case 'mouseSensitivity': {
      const v = typeof value === 'number' && Number.isFinite(value) ? value : 1;
      return `${v.toFixed(2)}×`;
    }
    case 'fov': {
      const v = typeof value === 'number' && Number.isFinite(value) ? value : 95;
      return `${Math.round(v)}°`;
    }
    case 'motionIntensity': {
      const v = typeof value === 'number' && Number.isFinite(value) ? value : 0.8;
      return v.toFixed(2);
    }
    case 'cameraShake':
    case 'viewmodelMovement': {
      const v = typeof value === 'number' && Number.isFinite(value) ? value : 1;
      return v.toFixed(2);
    }
    case 'motionBlur':
    case 'screenEffects':
    case 'slowMoIntensity': {
      const v = typeof value === 'number' && Number.isFinite(value) ? value : 1;
      return `${Math.round(clamp(v, 0, 1) * 100)}%`;
    }
    case 'masterVolume':
    case 'musicVolume':
    case 'sfxVolume': {
      const v = typeof value === 'number' && Number.isFinite(value) ? value : 0;
      return `${Math.round(clamp(v, 0, 1) * 100)}%`;
    }
    case 'uiScale': {
      const v = typeof value === 'number' && Number.isFinite(value) ? value : 1;
      return `${Math.round(v * 100)}%`;
    }
    default:
      return String(value);
  }
}
