/**
 * GRIPTAPE UI — menu data fallback + normalization.
 *
 * Pure module (no DOM). Keeps the UI crash-proof if the bridge returns partial
 * data during early integration or while systems are still booting.
 */
import type {
  AchievementView,
  AudioTrackInfo,
  ChallengeCard,
  ChallengeKind,
  ChallengeStatus,
  DeckSkin,
  DistrictId,
  GameSettings,
  ProgressionView,
  UiMenuData,
  WheelOption,
} from '../contracts';
import {
  DISTRICT_IDS,
  clamp,
  formatDistrictName,
  isChallengeKind,
  isDistrictId,
} from './format';

export const VERSION_FALLBACK = '1.0.0';

/** Mirrors the contract defaults; used only when `bridge.getSettings()` is unavailable. */
export const FALLBACK_SETTINGS: Readonly<GameSettings> = Object.freeze({
  mouseSensitivity: 1.0,
  invertY: false,
  fov: 95,
  motionIntensity: 0.8,
  cameraRoll: true,
  headBob: true,
  cameraShake: 1.0,
  viewmodelMovement: 1.0,
  motionBlur: 0.25,
  screenEffects: 1.0,
  slowMoIntensity: 1.0,
  showSpeedometer: true,
  showHints: true,
  showFps: false,
  quality: 'high',
  masterVolume: 0.8,
  musicVolume: 0.55,
  sfxVolume: 0.85,
  muted: false,
  units: 'metric',
  uiScale: 1.0,
});

export const FALLBACK_DISTRICTS: readonly { id: DistrictId; name: string; tagline: string }[] = [
  { id: 'plaza', name: 'Embarcadero Plaza', tagline: 'Sun-baked marble, long ledges and the city’s favourite meeting spot.' },
  { id: 'park', name: 'Tidewater Skatepark', tagline: 'Concrete waves, deep bowls and coping that sings.' },
  { id: 'industrial', name: 'Dockyard Works', tagline: 'Shipping containers, loading docks and heavy metal.' },
  { id: 'downtown', name: 'Marigold Street', tagline: 'Neon storefronts, alleys and a hillside of handrails.' },
  { id: 'waterfront', name: 'Coral Bay Boardwalk', tagline: 'Salt air, long rails and a downhill sprint into the sunset.' },
];

export const CLOTHING_DEFAULTS = Object.freeze({
  shirt: '#e5613f',
  pants: '#33495c',
  shoes: '#f5ead6',
  hat: '#f2b33d',
});

export function createEmptyProgression(): ProgressionView {
  return {
    xp: 0,
    level: 1,
    title: 'Sidewalk Regular',
    levelProgress: 0,
    xpIntoLevel: 0,
    xpForNext: 120,
    bestScore: 0,
    bestCombo: 0,
    decks: [],
    wheels: [],
    clothing: {
      equippedDeckId: '',
      equippedWheelId: '',
      shirt: CLOTHING_DEFAULTS.shirt,
      pants: CLOTHING_DEFAULTS.pants,
      shoes: CLOTHING_DEFAULTS.shoes,
      hat: CLOTHING_DEFAULTS.hat,
    },
    stats: {
      totalDistance: 0,
      totalTricks: 0,
      totalGrinds: 0,
      bailCount: 0,
      playSeconds: 0,
      bestCombo: 0,
      bestScore: 0,
      challengesCompleted: 0,
      challengesTotal: 0,
      districtsVisited: [],
    },
    achievements: [],
    canEquip: true,
  };
}

export function createFallbackMenuData(): UiMenuData {
  return {
    challenges: [],
    progression: createEmptyProgression(),
    districts: FALLBACK_DISTRICTS.map((d) => ({ ...d })),
    tracks: [],
    currentTrackId: null,
    musicPlaying: false,
    activeChallengeId: null,
    currentDistrictId: 'plaza',
    replayAvailable: false,
    version: VERSION_FALLBACK,
  };
}

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function bool(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function sanitizeStatus(value: unknown, active: boolean, lockedReason?: string): ChallengeStatus {
  if (value === 'completed' || value === 'active' || value === 'locked' || value === 'available') return value;
  if (active) return 'active';
  return lockedReason ? 'locked' : 'available';
}

function sanitizeCard(raw: unknown): ChallengeCard | null {
  if (!isRecord(raw)) return null;
  const id = str(raw.id).trim();
  if (!id) return null;
  const kind: ChallengeKind = isChallengeKind(raw.kind) ? raw.kind : 'score';
  const rawDistrict = raw.districtId;
  const districtId: DistrictId | 'any' = typeof rawDistrict === 'string' && isDistrictId(rawDistrict) ? rawDistrict : 'any';
  const rawDiff = num(raw.difficulty, 1);
  const difficulty: 1 | 2 | 3 = rawDiff >= 3 ? 3 : rawDiff >= 2 ? 2 : 1;
  const active = bool(raw.active, false);
  const lockedReason = typeof raw.lockedReason === 'string' && raw.lockedReason ? raw.lockedReason : undefined;
  const status = sanitizeStatus(raw.status, active, lockedReason);
  const card: ChallengeCard = {
    id,
    name: str(raw.name, 'Untitled Challenge'),
    description: str(raw.description),
    kind,
    districtId,
    difficulty,
    target: Math.max(0, num(raw.target, 0)),
    xp: Math.max(0, num(raw.xp, 0)),
    status,
    best: Math.max(0, num(raw.best, 0)),
    active: active || status === 'active',
    progress: Math.max(0, num(raw.progress, 0)),
  };
  if (typeof raw.timeLimit === 'number' && Number.isFinite(raw.timeLimit) && raw.timeLimit > 0) card.timeLimit = raw.timeLimit;
  if (typeof raw.completedAt === 'number' && Number.isFinite(raw.completedAt) && raw.completedAt > 0) card.completedAt = raw.completedAt;
  if (status === 'locked' && lockedReason) card.lockedReason = lockedReason;
  if (status === 'locked' && !card.lockedReason) card.lockedReason = 'Clear the prerequisite challenge first.';
  if (Array.isArray(raw.tags)) card.tags = raw.tags.filter((t): t is string => typeof t === 'string');
  return card;
}

function sanitizeDeck(raw: unknown): DeckSkin & { unlocked: boolean; equipped: boolean } | null {
  if (!isRecord(raw)) return null;
  const id = str(raw.id).trim();
  if (!id) return null;
  return {
    id,
    name: str(raw.name, 'Deck'),
    description: str(raw.description),
    unlockLevel: Math.max(1, num(raw.unlockLevel, 1)),
    requiredChallenge: typeof raw.requiredChallenge === 'string' && raw.requiredChallenge ? raw.requiredChallenge : undefined,
    primary: str(raw.primary, '#e5613f'),
    accent: str(raw.accent, '#f2b33d'),
    grip: typeof raw.grip === 'string' ? raw.grip : undefined,
    wheel: typeof raw.wheel === 'string' ? raw.wheel : undefined,
    unlocked: bool(raw.unlocked, false),
    equipped: bool(raw.equipped, false),
  };
}

function sanitizeWheel(raw: unknown): WheelOption & { unlocked: boolean; equipped: boolean } | null {
  if (!isRecord(raw)) return null;
  const id = str(raw.id).trim();
  if (!id) return null;
  return {
    id,
    name: str(raw.name, 'Wheels'),
    color: str(raw.color, '#f2b33d'),
    unlockLevel: Math.max(1, num(raw.unlockLevel, 1)),
    unlocked: bool(raw.unlocked, false),
    equipped: bool(raw.equipped, false),
  };
}

function sanitizeAchievement(raw: unknown): AchievementView | null {
  if (!isRecord(raw)) return null;
  const id = str(raw.id).trim();
  if (!id) return null;
  const unlockedAt = typeof raw.unlockedAt === 'number' && Number.isFinite(raw.unlockedAt) && raw.unlockedAt > 0
    ? raw.unlockedAt
    : undefined;
  const out: AchievementView = {
    id,
    name: str(raw.name, 'Achievement'),
    description: str(raw.description),
    unlocked: bool(raw.unlocked, false),
  };
  if (unlockedAt !== undefined) out.unlockedAt = unlockedAt;
  return out;
}

function sanitizeTrack(raw: unknown): AudioTrackInfo | null {
  if (!isRecord(raw)) return null;
  const id = str(raw.id).trim();
  const title = str(raw.title).trim();
  if (!id || !title) return null;
  return {
    id,
    title,
    artist: str(raw.artist, 'Unknown Artist'),
    genre: str(raw.genre, 'Skate Mix'),
    bpm: Math.max(0, num(raw.bpm, 0)),
    duration: Math.max(0, num(raw.duration, 0)),
    description: str(raw.description),
  };
}

function sanitizeProgression(raw: unknown): ProgressionView {
  const base = createEmptyProgression();
  if (!isRecord(raw)) return base;
  const clothing = isRecord(raw.clothing) ? raw.clothing : {};
  const stats = isRecord(raw.stats) ? raw.stats : {};
  const decks = Array.isArray(raw.decks)
    ? raw.decks.map(sanitizeDeck).filter((d): d is DeckSkin & { unlocked: boolean; equipped: boolean } => d !== null)
    : [];
  const wheels = Array.isArray(raw.wheels)
    ? raw.wheels.map(sanitizeWheel).filter((w): w is WheelOption & { unlocked: boolean; equipped: boolean } => w !== null)
    : [];
  const achievements = Array.isArray(raw.achievements)
    ? raw.achievements.map(sanitizeAchievement).filter((a): a is AchievementView => a !== null)
    : [];
  const visited = Array.isArray(stats.districtsVisited)
    ? stats.districtsVisited.filter((d): d is DistrictId => isDistrictId(d))
    : [];
  const xpForNext = Math.max(1, num(raw.xpForNext, base.xpForNext));
  return {
    xp: Math.max(0, num(raw.xp, 0)),
    level: Math.max(1, Math.round(num(raw.level, 1))),
    title: str(raw.title, base.title) || base.title,
    levelProgress: clamp(num(raw.levelProgress, 0), 0, 1),
    xpIntoLevel: Math.max(0, num(raw.xpIntoLevel, 0)),
    xpForNext,
    bestScore: Math.max(0, num(raw.bestScore, 0)),
    bestCombo: Math.max(0, num(raw.bestCombo, 0)),
    decks,
    wheels,
    clothing: {
      equippedDeckId: str(clothing.equippedDeckId),
      equippedWheelId: str(clothing.equippedWheelId),
      shirt: str(clothing.shirt, CLOTHING_DEFAULTS.shirt) || CLOTHING_DEFAULTS.shirt,
      pants: str(clothing.pants, CLOTHING_DEFAULTS.pants) || CLOTHING_DEFAULTS.pants,
      shoes: str(clothing.shoes, CLOTHING_DEFAULTS.shoes) || CLOTHING_DEFAULTS.shoes,
      hat: str(clothing.hat, CLOTHING_DEFAULTS.hat) || CLOTHING_DEFAULTS.hat,
    },
    stats: {
      totalDistance: Math.max(0, num(stats.totalDistance, 0)),
      totalTricks: Math.max(0, num(stats.totalTricks, 0)),
      totalGrinds: Math.max(0, num(stats.totalGrinds, 0)),
      bailCount: Math.max(0, num(stats.bailCount, 0)),
      playSeconds: Math.max(0, num(stats.playSeconds, 0)),
      bestCombo: Math.max(0, num(stats.bestCombo, 0)),
      bestScore: Math.max(0, num(stats.bestScore, 0)),
      challengesCompleted: Math.max(0, num(stats.challengesCompleted, 0)),
      challengesTotal: Math.max(0, num(stats.challengesTotal, 0)),
      districtsVisited: visited,
    },
    achievements,
    canEquip: bool(raw.canEquip, true),
  };
}

/** Normalize arbitrary bridge data into a complete, safe `UiMenuData`. */
export function normalizeMenuData(raw: Partial<UiMenuData> | null | undefined): UiMenuData {
  const fallback = createFallbackMenuData();
  if (!raw || typeof raw !== 'object') return fallback;

  const challenges = Array.isArray(raw.challenges)
    ? raw.challenges.map(sanitizeCard).filter((c): c is ChallengeCard => c !== null)
    : [];

  const districts = Array.isArray(raw.districts) && raw.districts.length
    ? raw.districts
        .filter((d): d is { id: DistrictId; name: string; tagline: string } => isRecord(d) && isDistrictId(d.id))
        .map((d) => ({
          id: d.id,
          name: str(d.name, formatDistrictName(d.id)) || formatDistrictName(d.id),
          tagline: str(d.tagline),
        }))
    : fallback.districts;

  // Guarantee every district filter tab exists even if data omitted one.
  if (districts.length < DISTRICT_IDS.length) {
    for (const id of DISTRICT_IDS) {
      if (!districts.some((d) => d.id === id)) {
        districts.push({ id, name: formatDistrictName(id), tagline: '' });
      }
    }
  }

  const tracks = Array.isArray(raw.tracks)
    ? raw.tracks.map(sanitizeTrack).filter((t): t is AudioTrackInfo => t !== null)
    : [];

  const progression = sanitizeProgression(raw.progression);

  // Keep completion stats coherent with the card list if the view lags behind.
  if (challenges.length > 0) {
    const done = challenges.filter((c) => c.status === 'completed').length;
    if (progression.stats.challengesTotal < challenges.length) {
      progression.stats.challengesTotal = challenges.length;
      progression.stats.challengesCompleted = Math.max(progression.stats.challengesCompleted, done);
    }
  }

  const currentTrackId = typeof raw.currentTrackId === 'string' && tracks.some((t) => t.id === raw.currentTrackId)
    ? raw.currentTrackId
    : tracks.length
      ? (tracks.find((t) => t.id === raw.currentTrackId)?.id ?? null)
      : null;

  const activeChallengeId = typeof raw.activeChallengeId === 'string' && raw.activeChallengeId
    ? raw.activeChallengeId
    : null;

  return {
    hunt: raw.hunt,
    challenges,
    progression,
    districts,
    tracks,
    currentTrackId,
    musicPlaying: bool(raw.musicPlaying, false),
    activeChallengeId,
    currentDistrictId: isDistrictId(raw.currentDistrictId) ? raw.currentDistrictId : 'plaza',
    replayAvailable: bool(raw.replayAvailable, false),
    version: str(raw.version, fallback.version) || fallback.version,
  };
}
