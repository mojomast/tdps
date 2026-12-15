/**
 * GRIPTAPE — OPERATION KICKFLIP UI helpers.
 *
 * Pure, DOM-free functions shared by OperationUI and its tests. This module
 * must stay importable in plain Node: only `import type` from contracts and the
 * pure constants table are allowed here (no document/window access).
 */
import type {
  AbilityId,
  ElementId,
  GarageStationId,
  MissionDefinition,
  MissionObjectiveDef,
  MissionResult,
  MissionRewards,
  OperationModeDefinition,
  OperationModeId,
  OperationProgressionView,
  RarityTier,
  StyleEnergyState,
  UnlockRequirement,
  WeaponFamilyId,
  WeaponFireMode,
  WeaponHudState,
} from '../../contracts/operation';
import { GARAGE_STATION_POSITIONS } from '../constants';

// ---------------------------------------------------------------------------
// Constants & identity
// ---------------------------------------------------------------------------

/** Canonical presentation order for the six modes on the cover. */
export const OPERATION_MODE_IDS: readonly OperationModeId[] = [
  'free',
  'campaign',
  'freedom-run',
  'last-board-standing',
  'trick-or-die',
  'sandbox',
] as const;

export type OperationRouteId = 'freedom-run' | 'last-board-standing' | 'trick-or-die' | 'sandbox';

export const ROUTE_MODE_IDS: readonly OperationRouteId[] = [
  'freedom-run',
  'last-board-standing',
  'trick-or-die',
  'sandbox',
] as const;

export const ABILITY_IDS: readonly AbilityId[] = [
  'bullet-time',
  'freedom-overdrive',
  'eagle-vision',
  'gravity-vacation',
  'american-dream',
] as const;

export type RatingLetter = 'S' | 'A' | 'B' | 'C' | 'D';

export function isOperationModeId(value: unknown): value is OperationModeId {
  return typeof value === 'string' && (OPERATION_MODE_IDS as readonly string[]).includes(value);
}

export function isRouteModeId(value: unknown): value is OperationRouteId {
  return typeof value === 'string' && (ROUTE_MODE_IDS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Tiny pure utilities
// ---------------------------------------------------------------------------

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Only allow simple hex colours inside inline SVG (defence-in-depth). */
export function sanitizeColor(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(value.trim()) ? value.trim() : fallback;
}

/** "ch1-m1" / "boss_forkliftKing" → "Ch1 M1" / "Boss Forklift King". */
export function prettifyId(id: unknown): string {
  const raw = String(id ?? '').trim();
  if (!raw) return '';
  return raw
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_:]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/** Thousands separators without relying on locale data. */
export function formatNumber(value: number): string {
  const n = Number.isFinite(value) ? Math.trunc(value) : 0;
  const sign = n < 0 ? '-' : '';
  const digits = Math.abs(n).toString();
  return sign + digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function formatScore(value: number): string {
  return formatNumber(Math.max(0, Number.isFinite(value) ? value : 0));
}

/** seconds → "mm:ss" (minutes may exceed 99 for marathon sessions). */
export function formatTime(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/** seconds → "0:07" (compact, for radio / cooldown chips). */
export function formatCompactTime(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 0;
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

export function formatPercent(current: number, max: number): number {
  if (!Number.isFinite(current) || !Number.isFinite(max) || max <= 0) return 0;
  return Math.round(clamp01(current / max) * 100);
}

// ---------------------------------------------------------------------------
// Ratings / rarity / elements
// ---------------------------------------------------------------------------

export const RATING_COLORS: Record<RatingLetter, string> = {
  S: '#f2b33d',
  A: '#e5613f',
  B: '#1f8a8c',
  C: '#8a7a68',
  D: '#6c625b',
};

export const RATING_LABELS: Record<RatingLetter, string> = {
  S: 'SICKNASTY',
  A: 'AWESOME',
  B: 'BRUTAL',
  C: 'COMPETENT',
  D: 'DISMAL',
};

export function ratingColor(rating: string | null | undefined): string {
  const key = String(rating ?? '').toUpperCase() as RatingLetter;
  return RATING_COLORS[key] ?? RATING_COLORS.C;
}

export function ratingLabel(rating: string | null | undefined): string {
  const key = String(rating ?? '').toUpperCase() as RatingLetter;
  return RATING_LABELS[key] ?? 'UNRATED';
}

/** Live style rank from the energy multiplier (shown as a comic stamp). */
export function liveStyleRank(style: Pick<StyleEnergyState, 'multiplier'> | null | undefined): RatingLetter {
  const m = Number.isFinite(style?.multiplier) ? Number(style?.multiplier) : 1;
  if (m >= 4.5) return 'S';
  if (m >= 3) return 'A';
  if (m >= 2) return 'B';
  if (m >= 1.25) return 'C';
  return 'D';
}

/** Ranking for a finished run's score. */
export function scoreRank(score: number): RatingLetter {
  const s = Number.isFinite(score) ? score : 0;
  if (s >= 250000) return 'S';
  if (s >= 100000) return 'A';
  if (s >= 45000) return 'B';
  if (s >= 12000) return 'C';
  return 'D';
}

export const RARITY_LABELS: Record<RarityTier, string> = {
  common: 'COMMON',
  uncommon: 'UNCOMMON',
  rare: 'RARE',
  epic: 'EPIC',
  legendary: 'LEGENDARY',
  'unconstitutionally-powerful': 'UNCONSTITUTIONALLY POWERFUL',
};

export const RARITY_COLORS: Record<RarityTier, string> = {
  common: '#8a7a68',
  uncommon: '#1f8a8c',
  rare: '#2f5fb3',
  epic: '#8f3fb3',
  legendary: '#e08a1e',
  'unconstitutionally-powerful': '#c8322b',
};

export function rarityLabel(rarity: RarityTier | string | null | undefined): string {
  const key = String(rarity ?? 'common') as RarityTier;
  return RARITY_LABELS[key] ?? prettifyId(rarity).toUpperCase() ?? 'COMMON';
}

export function rarityColor(rarity: RarityTier | string | null | undefined): string {
  return RARITY_COLORS[String(rarity ?? 'common') as RarityTier] ?? RARITY_COLORS.common;
}

export const WEAPON_FAMILY_LABELS: Record<WeaponFamilyId, string> = {
  sidearms: 'SIDEARM',
  rapid: 'RAPID',
  scatter: 'SCATTER',
  pulse: 'PULSE',
  precision: 'PRECISION',
  heavy: 'HEAVY',
  elemental: 'ELEMENTAL',
  experimental: 'EXPERIMENTAL',
  legendary: 'LEGENDARY',
};

export function weaponFamilyLabel(family: WeaponFamilyId | string | null | undefined): string {
  return WEAPON_FAMILY_LABELS[String(family ?? '') as WeaponFamilyId] ?? (prettifyId(family).toUpperCase() || 'WEAPON');
}

export const ELEMENT_LABELS: Record<ElementId, string> = {
  none: 'KINETIC',
  fire: 'FIRE',
  ice: 'ICE',
  shock: 'SHOCK',
  toxic: 'TOXIC',
  gravity: 'GRAVITY',
  time: 'TIME',
  quantum: 'QUANTUM',
  freedom: 'FREEDOM',
};

export const ELEMENT_COLORS: Record<ElementId, string> = {
  none: '#8a7a68',
  fire: '#e5613f',
  ice: '#6fb3c4',
  shock: '#f2b33d',
  toxic: '#8fbf3f',
  gravity: '#7a6bd6',
  time: '#39b7b0',
  quantum: '#e3437a',
  freedom: '#c8322b',
};

export function elementLabel(element: ElementId | string | null | undefined): string {
  return ELEMENT_LABELS[String(element ?? 'none') as ElementId] ?? (prettifyId(element).toUpperCase() || 'KINETIC');
}

export function elementColor(element: ElementId | string | null | undefined): string {
  return ELEMENT_COLORS[String(element ?? 'none') as ElementId] ?? ELEMENT_COLORS.none;
}

export function fireModeLabel(mode: WeaponFireMode | string | null | undefined): string {
  const key = String(mode ?? '');
  const labels: Record<string, string> = {
    semi: 'SEMI-AUTO',
    auto: 'FULL AUTO',
    burst: 'BURST',
    charge: 'CHARGE',
    beam: 'BEAM',
    scatter: 'SCATTER',
    continuous: 'STREAM',
    lob: 'LOB',
  };
  return labels[key] ?? (prettifyId(mode).toUpperCase() || 'FIRE');
}

// ---------------------------------------------------------------------------
// Mode cards
// ---------------------------------------------------------------------------

export interface ModeCardMeta {
  id: OperationModeId;
  /** Poster name used on the comic cover (differs from the internal mode name for campaign). */
  displayName: string;
  number: string;
  issue: string;
  kicker: string;
  actionLabel: string;
  accent: 'teal' | 'coral' | 'marigold' | 'red' | 'navy' | 'ink';
  /** Short uppercase label used on stamps/tickers. */
  stamp: string;
  route: OperationRouteId | null;
  /** Decorative CSS panel variant. */
  panel: string;
}

export const MODE_CARD_META: Record<OperationModeId, ModeCardMeta> = {
  free: {
    id: 'free',
    displayName: 'FREE SKATE',
    number: '01',
    issue: '#01',
    kicker: 'THE GOLDEN HOUR CLASSIC',
    actionLabel: 'DROP IN',
    accent: 'teal',
    stamp: 'NO RULES',
    route: null,
    panel: 'sunburst',
  },
  campaign: {
    id: 'campaign',
    displayName: 'OPERATION KICKFLIP',
    number: '02',
    issue: '#02',
    kicker: 'THE MAIN EVENT',
    actionLabel: 'OPEN WAR ROOM',
    accent: 'red',
    stamp: '15 MISSIONS',
    route: null,
    panel: 'eagle',
  },
  'freedom-run': {
    id: 'freedom-run',
    displayName: 'FREEDOM RUN',
    number: '03',
    issue: '#03',
    kicker: 'ENDLESS PURSUIT',
    actionLabel: 'BREAK OUT',
    accent: 'marigold',
    stamp: 'RUN FOREVER',
    route: 'freedom-run',
    panel: 'stripes',
  },
  'last-board-standing': {
    id: 'last-board-standing',
    displayName: 'LAST BOARD STANDING',
    number: '04',
    issue: '#04',
    kicker: 'WAVE SURVIVAL',
    actionLabel: 'HOLD THE LINE',
    accent: 'navy',
    stamp: 'NO RETREAT',
    route: 'last-board-standing',
    panel: 'grid',
  },
  'trick-or-die': {
    id: 'trick-or-die',
    displayName: 'TRICK OR DIE',
    number: '05',
    issue: '#05',
    kicker: 'STYLE IS LIFE',
    actionLabel: 'KEEP MOVING',
    accent: 'coral',
    stamp: 'MOVE OR LOSE',
    route: 'trick-or-die',
    panel: 'flames',
  },
  sandbox: {
    id: 'sandbox',
    displayName: 'SANDBOX',
    number: '06',
    issue: '#06',
    kicker: 'LAB RAT DIVISION',
    actionLabel: 'ENTER LAB',
    accent: 'ink',
    stamp: 'YOUR CHAOS',
    route: 'sandbox',
    panel: 'blueprint',
  },
};

export function modeCardMeta(id: OperationModeId): ModeCardMeta {
  return MODE_CARD_META[id] ?? MODE_CARD_META.free;
}

/** Local fallback copy: only used when a mode is missing from OPERATION_MODES. */
export const FALLBACK_MODE_DEFINITIONS: Record<OperationModeId, OperationModeDefinition> = {
  free: {
    id: 'free',
    name: 'Free Skate',
    tagline: 'No rules. Just roll.',
    description: 'The golden-hour classic. Cruise all five districts of Marisol Bay with zero enemies, zero timers and maximum vibe.',
    icon: 'skate',
    combat: false,
    bullets: ['Cruise all five districts', 'No enemies, no timers', 'Session every line at your pace'],
  },
  campaign: {
    id: 'campaign',
    name: 'Operation Kickflip',
    tagline: 'Land tricks. Save America.',
    description: 'The President has outlawed fun. Skate the resistance, bust five absurd bosses and declassify the Constitution one kickflip at a time.',
    icon: 'eagle',
    combat: true,
    bullets: ['15 missions across 5 chapters', '5 bosses with strong opinions', 'Unlock weapons, decks & garage upgrades'],
  },
  'freedom-run': {
    id: 'freedom-run',
    name: 'Freedom Run',
    tagline: "Keep rollin'. Keep breathin'.",
    description: 'An endless escape through Marisol Bay. The heat keeps coming, the gates keep opening, and only your line keeps you free.',
    icon: 'bolt',
    combat: true,
    bullets: ['Endless escalating pursuit', 'Bank style to stay alive', 'Every district stays open'],
  },
  'last-board-standing': {
    id: 'last-board-standing',
    name: 'Last Board Standing',
    tagline: 'One board. Every goon.',
    description: 'Wave survival in a sealed arena. Between waves, pick one of three upgrades and build a build that should be illegal.',
    icon: 'shield',
    combat: true,
    bullets: ['Escalating enemy waves', 'Pick 1 of 3 upgrades between waves', 'How far can one deck carry you?'],
  },
  'trick-or-die': {
    id: 'trick-or-die',
    name: 'Trick or Die',
    tagline: 'Move or lose style.',
    description: 'Style energy is your lifeline. Stop rolling and it drains. Trick, grind and eliminate to keep the meter — and yourself — alive.',
    icon: 'skull',
    combat: true,
    bullets: ['Style drains when you stop', 'Abilities burn style energy', 'Tricks and eliminations refuel it'],
  },
  sandbox: {
    id: 'sandbox',
    name: 'Sandbox',
    tagline: 'Chaos, with settings.',
    description: 'Tune gravity, time, difficulty and enemy density. Break the laws of physics, then skate through the loopholes.',
    icon: 'flask',
    combat: true,
    bullets: ['Adjustable gravity & time scale', 'Difficulty, density & resources', 'A lab for line-crafting lunatics'],
  },
};

/** Merge a definition from OPERATION_MODES with the fallback copy. */
export function resolveModeDefinition(
  id: OperationModeId,
  definitions?: readonly OperationModeDefinition[] | Record<string, OperationModeDefinition> | null,
): OperationModeDefinition {
  const fb = FALLBACK_MODE_DEFINITIONS[id] ?? FALLBACK_MODE_DEFINITIONS.free;
  if (!definitions) return fb;
  const found = Array.isArray(definitions)
    ? definitions.find((d) => d && d.id === id)
    : (definitions as Record<string, OperationModeDefinition>)[id];
  if (!found) return fb;
  return {
    id,
    name: found.name || fb.name,
    tagline: found.tagline || fb.tagline,
    description: found.description || fb.description,
    icon: found.icon || fb.icon,
    combat: typeof found.combat === 'boolean' ? found.combat : fb.combat,
    bullets: Array.isArray(found.bullets) && found.bullets.length ? found.bullets : fb.bullets,
  };
}

export interface ModeCardView extends OperationModeDefinition {
  /** Poster name (e.g. "OPERATION KICKFLIP" for the campaign mode). */
  displayName: string;
  meta: ModeCardMeta;
}

/** Ordered mode cards ready for render. */
export function buildModeCards(
  definitions?: readonly OperationModeDefinition[] | Record<string, OperationModeDefinition> | null,
): ModeCardView[] {
  return OPERATION_MODE_IDS.map((id) => {
    const meta = modeCardMeta(id);
    return {
      ...resolveModeDefinition(id, definitions),
      displayName: meta.displayName,
      meta,
    };
  });
}

// ---------------------------------------------------------------------------
// Missions, chapters, unlock rules
// ---------------------------------------------------------------------------

export function filterMissionsByChapter(
  missions: readonly MissionDefinition[],
  chapterId: string,
): MissionDefinition[] {
  return missions.filter((m) => m.chapterId === chapterId).sort((a, b) => a.order - b.order);
}

/** Group missions under chapters, sorted by chapter number then mission order. */
export function groupMissionsByChapter<
  C extends { id: string; number: number; missionIds?: readonly string[] },
>(
  chapters: readonly C[],
  missions: readonly MissionDefinition[],
): { chapter: C; missions: MissionDefinition[] }[] {
  return [...chapters]
    .sort((a, b) => a.number - b.number)
    .map((chapter) => ({
      chapter,
      missions: filterMissionsByChapter(missions, chapter.id),
    }));
}

export function globalMissionOrder(
  chapters: readonly { id: string; number: number }[],
  missions: readonly MissionDefinition[],
): MissionDefinition[] {
  const order = new Map<string, number>();
  [...chapters].sort((a, b) => a.number - b.number).forEach((c, i) => order.set(c.id, i));
  return [...missions].sort((a, b) => {
    const ca = order.get(a.chapterId) ?? 999;
    const cb = order.get(b.chapterId) ?? 999;
    if (ca !== cb) return ca - cb;
    return a.order - b.order;
  });
}

export interface UnlockContext {
  level?: number;
  completedMissions?: Record<string, MissionResult> | null;
  defeatedBosses?: readonly string[] | null;
  currency?: number;
  styleRank?: number;
  ownedWeapons?: number;
  ownedComponents?: number;
}

function unlockContextFromView(view: OperationProgressionView | null | undefined): UnlockContext | null {
  if (!view) return null;
  const m = view.mastery;
  return {
    level: m.skateLevel,
    completedMissions: m.missionsCompleted ?? {},
    defeatedBosses: [...(m.bossesDefeated ?? []), ...(view.defeatedBossIds ?? [])],
    currency: m.currency,
    styleRank: m.styleRank,
    ownedWeapons: view.ownedWeapons,
    ownedComponents: view.ownedComponents,
  };
}

/**
 * Evaluate an UnlockRequirement. Returns false when progression data is
 * missing and the requirement cannot be proven (except 'default').
 */
export function meetsUnlockRequirement(
  req: UnlockRequirement | null | undefined,
  viewOrContext: OperationProgressionView | UnlockContext | null | undefined,
): boolean {
  if (!req || req.type === 'default') return true;
  const ctx: UnlockContext | null =
    viewOrContext && 'mastery' in viewOrContext
      ? unlockContextFromView(viewOrContext as OperationProgressionView)
      : ((viewOrContext as UnlockContext | null | undefined) ?? null);
  if (!ctx) return false;
  switch (req.type) {
    case 'level':
      return (ctx.level ?? 0) >= (req.level ?? 1);
    case 'mission':
      return !!req.missionId && !!ctx.completedMissions?.[req.missionId];
    case 'boss':
      return !!req.bossId && (ctx.defeatedBosses ?? []).includes(req.bossId);
    case 'currency':
      return (ctx.currency ?? 0) >= (req.cost ?? 0);
    case 'style-rank':
      return (ctx.styleRank ?? 0) >= (req.level ?? 1);
    case 'collection':
      return (ctx.ownedWeapons ?? 0) + (ctx.ownedComponents ?? 0) >= (req.cost ?? req.level ?? 1);
    case 'challenge':
      // The mastery view does not carry challenge completion; never hard-block.
      return true;
    default:
      return true;
  }
}

export function isMissionCompleted(
  view: OperationProgressionView | null | undefined,
  missionId: string,
): boolean {
  return !!view?.mastery?.missionsCompleted?.[missionId];
}

export function missionRating(
  view: OperationProgressionView | null | undefined,
  missionId: string,
): MissionResult['rating'] | null {
  return view?.mastery?.missionsCompleted?.[missionId]?.rating ?? null;
}

export function isBossDefeated(
  view: OperationProgressionView | null | undefined,
  bossId: string | null | undefined,
): boolean {
  if (!view || !bossId) return false;
  if (view.defeatedBossIds?.includes(bossId)) return true;
  return !!view.mastery?.bossesDefeated?.includes(bossId);
}

export interface MissionCardState {
  mission: MissionDefinition;
  index: number;
  unlocked: boolean;
  locked: boolean;
  completed: boolean;
  rating: MissionResult['rating'] | null;
  lockReason: string | null;
  actionLabel: 'START' | 'REPLAY';
  secretFound: boolean;
  boss: boolean;
}

/**
 * Compute lock/replay state for one mission.
 *
 * With a progression view: `unlockedMissionIds` + `missionsCompleted` are
 * authoritative, with sequential fallback when `unlockedMissionIds` is empty
 * and explicit `unlockRequirement` checks on top.
 *
 * Without a view: chapter 1's missions are treated as an unlocked sequential
 * chain for demo purposes; later chapters stay locked unless their
 * requirement is `default`.
 */
export function missionLockReason(
  mission: MissionDefinition,
  view: OperationProgressionView | null | undefined,
  allMissions: readonly MissionDefinition[] = [],
): string | null {
  const list = allMissions.length ? allMissions : [mission];
  const index = list.findIndex((m) => m.id === mission.id);
  const req = mission.unlockRequirement;

  if (view) {
    const completed = isMissionCompleted(view, mission.id);
    if (completed) return null;

    const unlockedIds = view.unlockedMissionIds ?? [];
    const reqOk = req ? meetsUnlockRequirement(req, view) : true;
    if (!unlockedIds.includes(mission.id) && req && !reqOk) {
      return req.description || 'REQUIREMENT NOT MET';
    }
    if (unlockedIds.includes(mission.id)) return null;

    const firstChapterId = list[0]?.chapterId ?? mission.chapterId;
    const prev = index > 0 ? list[index - 1] : null;
    if (prev) {
      const prevDone = !!view.mastery?.missionsCompleted?.[prev.id];
      if (!prevDone) return `COMPLETE ${prev.codename || prev.title || prev.id} FIRST`;
    }
    if (index === 0) return null;
    if (unlockedIds.length > 0) {
      return req?.description || `LOCKED — CLEAR ${firstChapterId ? 'PRIOR OPERATIONS' : 'PRIOR OPS'}`;
    }
    // unlockedMissionIds not populated: fall back to sequential completion.
    if (prev) return null;
    return req?.description || 'LOCKED';
  }

  // No progression view -----------------------------------------------------
  const firstChapterId = list[0]?.chapterId ?? mission.chapterId;
  if (index === 0) return null;
  if (req?.type === 'default') return null;
  if (mission.chapterId === firstChapterId) return null; // demo chain in chapter 1
  const distinctChapters = [...new Set(list.map((m) => m.chapterId))];
  const position = distinctChapters.indexOf(mission.chapterId) + 1;
  const parsed = chapterNumberFromId(mission.chapterId);
  const chapterNo = parsed > 1 ? parsed : position;
  return req?.description || `COMPLETE CHAPTER ${chapterNo > 1 ? chapterNo - 1 : 1} TO UNLOCK`;
}

function chapterNumberFromId(chapterId: string): number {
  const match = /(\d+)/.exec(chapterId || '');
  return match ? Math.max(1, parseInt(match[1], 10)) : 1;
}

export function missionCardState(
  mission: MissionDefinition,
  view: OperationProgressionView | null | undefined,
  allMissions: readonly MissionDefinition[] = [],
): MissionCardState {
  const index = allMissions.findIndex((m) => m.id === mission.id);
  const lockReason = missionLockReason(mission, view, allMissions);
  const completed = isMissionCompleted(view, mission.id);
  const secretFound = !!mission.secret && !!view?.mastery?.collectedSecrets?.includes(mission.secret.id);
  return {
    mission,
    index: index >= 0 ? index : 0,
    unlocked: lockReason === null,
    locked: lockReason !== null,
    completed,
    rating: missionRating(view, mission.id),
    lockReason,
    actionLabel: completed ? 'REPLAY' : 'START',
    secretFound,
    boss: !!mission.bossId || !!mission.waves?.some((w) => w.entries?.some((e) => e.archetypeId === 'boss')),
  };
}

export function buildMissionStates(
  missions: readonly MissionDefinition[],
  view: OperationProgressionView | null | undefined,
): MissionCardState[] {
  return missions.map((m) => missionCardState(m, view, missions));
}

export function nextMissionId(
  missions: readonly MissionDefinition[],
  currentMissionId: string,
): string | null {
  const idx = missions.findIndex((m) => m.id === currentMissionId);
  if (idx < 0 || idx + 1 >= missions.length) return null;
  return missions[idx + 1]?.id ?? null;
}

export function missionNumberLabel(mission: Pick<MissionDefinition, 'order'> | null | undefined): string {
  const order = mission && Number.isFinite(mission.order) ? Math.max(1, Math.round(mission.order)) : 1;
  return String(order).padStart(2, '0');
}

export function missionLocationLabel(
  mission: Pick<MissionDefinition, 'locationName' | 'districtId'> | null | undefined,
): string {
  if (!mission) return 'MARISOL BAY';
  return (mission.locationName || prettifyId(mission.districtId) || 'MARISOL BAY').toUpperCase();
}

export function countObjectives(
  required: readonly MissionObjectiveDef[] | null | undefined,
  optional: readonly MissionObjectiveDef[] | null | undefined,
): { required: number; optional: number; total: number } {
  const r = required?.length ?? 0;
  const o = optional?.length ?? 0;
  return { required: r, optional: o, total: r + o };
}

// ---------------------------------------------------------------------------
// Objectives
// ---------------------------------------------------------------------------

export function objectivePercent(progress: number, target: number): number {
  const p = Number.isFinite(progress) ? Math.max(0, progress) : 0;
  const t = Number.isFinite(target) ? target : 0;
  if (t <= 0) return p > 0 ? 100 : 0;
  return Math.round(clamp01(p / t) * 100);
}

export function objectiveProgressText(
  objective: Pick<MissionObjectiveDef, 'target'> & { progress: number; completed?: boolean },
): string {
  const target = Number.isFinite(objective.target) ? objective.target : 0;
  const progress = Number.isFinite(objective.progress) ? objective.progress : 0;
  const shown = target > 0 ? Math.min(Math.floor(progress), Math.floor(target)) : Math.floor(progress);
  if (target >= 1000) return `${formatNumber(Math.max(0, shown))} / ${formatNumber(target)}`;
  return `${Math.max(0, shown)} / ${Math.max(0, Math.floor(target))}`;
}

// ---------------------------------------------------------------------------
// HUD formatting helpers
// ---------------------------------------------------------------------------

export function healthPercent(current: number, max: number): number {
  return formatPercent(current, max);
}

export function bossHealthPercent(boss: { health: number; maxHealth: number } | null | undefined): number {
  if (!boss) return 0;
  return formatPercent(boss.health, boss.maxHealth);
}

/** Returns the big ammo readout. Style-energy weapons show "INF". */
export function formatAmmo(ammo: number, magazineSize: number): { text: string; infinite: boolean } {
  if (!Number.isFinite(ammo) || magazineSize <= 0) return { text: 'INF', infinite: true };
  return { text: String(Math.max(0, Math.floor(ammo))), infinite: false };
}

export interface WeaponAmmoDisplay {
  ammoText: string;
  magText: string;
  infinite: boolean;
  percent: number;
  low: boolean;
}

export function weaponAmmoDisplay(
  weapon: Pick<WeaponHudState, 'ammo' | 'magazineSize'> | null | undefined,
): WeaponAmmoDisplay {
  if (!weapon) {
    return { ammoText: 'INF', magText: '∞', infinite: true, percent: 100, low: false };
  }
  const { text, infinite } = formatAmmo(weapon.ammo, weapon.magazineSize);
  const mag = Number.isFinite(weapon.magazineSize) && weapon.magazineSize > 0 ? Math.floor(weapon.magazineSize) : 0;
  const percent = infinite ? 100 : formatPercent(weapon.ammo, weapon.magazineSize);
  return {
    ammoText: text,
    magText: infinite ? '∞' : String(mag),
    infinite,
    percent,
    low: !infinite && percent <= 25,
  };
}

export function formatStyleEnergy(style: Pick<StyleEnergyState, 'energy' | 'maxEnergy'> | null | undefined): string {
  if (!style) return '0';
  const e = Number.isFinite(style.energy) ? Math.max(0, Math.round(style.energy)) : 0;
  return String(e);
}

export function formatStyleEnergyMax(style: Pick<StyleEnergyState, 'maxEnergy'> | null | undefined): string {
  if (!style) return '100';
  return String(Number.isFinite(style.maxEnergy) ? Math.max(0, Math.round(style.maxEnergy)) : 100);
}

export function styleEnergyPercent(style: Pick<StyleEnergyState, 'energy' | 'maxEnergy'> | null | undefined): number {
  if (!style) return 0;
  return formatPercent(style.energy, style.maxEnergy);
}

export function formatMultiplier(multiplier: number | null | undefined): string {
  const m = Number.isFinite(multiplier) ? Math.max(0, Number(multiplier)) : 1;
  return `×${m.toFixed(1)}`;
}

export function formatHeatPercent(heat: number | null | undefined): number {
  return Math.round(clamp01(Number.isFinite(heat) ? Number(heat) : 0) * 100);
}

/** True when Trick or Die should scream at the player. */
export function isStyleDrainWarning(
  mode: OperationModeId,
  style: Pick<StyleEnergyState, 'moving'> | null | undefined,
): boolean {
  return mode === 'trick-or-die' && !!style && !style.moving;
}

export interface TimerReadout {
  text: string;
  remainingText: string | null;
  remaining: number | null;
  urgent: boolean;
  overtime: boolean;
}

export function timerReadout(
  timeSeconds: number,
  timeLimit?: number | null,
): TimerReadout {
  const elapsed = Number.isFinite(timeSeconds) ? Math.max(0, timeSeconds) : 0;
  const text = formatTime(elapsed);
  if (!Number.isFinite(timeLimit) || (timeLimit ?? 0) <= 0) {
    return { text, remainingText: null, remaining: null, urgent: false, overtime: false };
  }
  const limit = Math.max(0, Number(timeLimit));
  const remaining = Math.max(0, limit - elapsed);
  const overtime = elapsed > limit;
  const urgent = !overtime && remaining <= Math.min(30, Math.max(10, limit * 0.2));
  return {
    text: `${text} / ${formatTime(limit)}`,
    remainingText: overtime ? `+${formatTime(elapsed - limit)}` : formatTime(remaining),
    remaining,
    urgent,
    overtime,
  };
}

export function waveSummary(
  mission: {
    waveLabel: string | null;
    waveIndex: number;
    waveCount: number;
    enemiesRemaining: number;
  } | null | undefined,
): { title: string; detail: string } | null {
  if (!mission) return null;
  const hasWave = !!mission.waveLabel || mission.waveCount > 0;
  if (!hasWave) return null;
  const count = Math.max(0, Math.floor(mission.waveCount || 0));
  const idx = Math.min(Math.max(0, Math.floor(mission.waveIndex || 0)), Math.max(0, count - 1));
  const waveText = count > 0 ? `WAVE ${idx + 1}/${count}` : 'WAVE';
  const title = mission.waveLabel ? `${waveText} · ${mission.waveLabel.toUpperCase()}` : waveText;
  const remaining = Math.max(0, Math.floor(mission.enemiesRemaining || 0));
  return {
    title,
    detail: remaining === 0 ? 'AREA CLEAR' : `${remaining} ${remaining === 1 ? 'ENEMY' : 'ENEMIES'} REMAINING`,
  };
}

export function formatRadioRemaining(remaining: number | null | undefined): string {
  return formatCompactTime(Number.isFinite(remaining) ? Number(remaining) : 0);
}

/** Radio text shouldn't jump around while rendering: stable, trimmed, typed. */
export function formatRadio(
  radio: { speaker: string; text: string; remaining: number } | null | undefined,
): { speaker: string; text: string; remaining: string; progress: number } | null {
  if (!radio) return null;
  const speaker = String(radio.speaker || 'RADIO').trim().toUpperCase();
  const text = String(radio.text || '').trim();
  if (!text) return null;
  const secs = Math.max(0, Number.isFinite(radio.remaining) ? radio.remaining : 0);
  return {
    speaker,
    text,
    remaining: formatCompactTime(secs),
    progress: Math.round(clamp01(secs / 8) * 100),
  };
}

export function modeLabel(
  mode: OperationModeId,
  definitions?: readonly OperationModeDefinition[] | Record<string, OperationModeDefinition> | null,
): string {
  if (mode === 'campaign') return 'OPERATION KICKFLIP';
  return resolveModeDefinition(mode, definitions).name.toUpperCase();
}

export function modeMissionPlate(
  mode: OperationModeId,
  missionTitle: string | null | undefined,
  definitions?: readonly OperationModeDefinition[] | Record<string, OperationModeDefinition> | null,
): { mode: string; title: string } {
  const modeName = modeLabel(mode, definitions);
  const title = (missionTitle || '').trim();
  if (title) return { mode: modeName, title: title.toUpperCase() };
  const def = resolveModeDefinition(mode, definitions);
  return { mode: modeName, title: def.tagline.toUpperCase() };
}

// ---------------------------------------------------------------------------
// Garage stations
// ---------------------------------------------------------------------------

export interface GarageStationMeta {
  id: GarageStationId;
  label: string;
  kicker: string;
  description: string;
  actionLabel: string;
  /** 'callback' | 'toast' | 'tab' | 'campaign' | 'workbench' */
  kind: 'workbench' | 'campaign' | 'toast' | 'tab';
  tab?: 'hub' | 'upgrades' | 'trophies' | 'music' | 'map';
  toastText?: string;
  icon: string;
}

export const GARAGE_STATION_ORDER: readonly GarageStationId[] = Object.keys(
  GARAGE_STATION_POSITIONS,
) as GarageStationId[];

export const GARAGE_STATION_META: Record<GarageStationId, GarageStationMeta> = {
  workbench: {
    id: 'workbench',
    label: 'WORKBENCH',
    kicker: 'STATION 01 · MOD IT',
    description: 'Tear down your arsenal. Swap receivers, bolt on questionable modules and paint it loud enough to void a warranty.',
    actionLabel: 'OPEN WORKBENCH',
    kind: 'workbench',
    icon: 'wrench',
  },
  'deck-bench': {
    id: 'deck-bench',
    label: 'DECK BENCH',
    kicker: 'STATION 02 · GRIP IT',
    description: 'Fresh grip tape, rattling trucks and a deck wall with more attitude than a filibuster.',
    actionLabel: 'CHECK THE DECK',
    kind: 'toast',
    toastText: 'DECK BENCH: Trucks tightened, grip fresh, bearings loud. Swap decks from CUSTOMIZE on the title screen.',
    icon: 'deck',
  },
  'mission-map': {
    id: 'mission-map',
    label: 'MISSION MAP',
    kicker: 'STATION 03 · PICK A FIGHT',
    description: 'A laminated map of Marisol Bay covered in red string, pushpins and one very illegal kickflip diagram.',
    actionLabel: 'OPEN WAR ROOM',
    kind: 'campaign',
    icon: 'map',
  },
  'music-player': {
    id: 'music-player',
    label: 'TAPE DECK',
    kicker: 'STATION 04 · FEEL THE HITS',
    description: 'The garage stereo. A shoebox of unlabeled tapes and one CD that definitely belongs to the Mayor.',
    actionLabel: 'TUNE IN',
    kind: 'toast',
    toastText: 'TAPE DECK: 101.3 FM — THE GOLDEN HOUR TAPE is rolling. Press M in-game to cycle the station.',
    icon: 'cassette',
  },
  television: {
    id: 'television',
    label: 'TELEVISION',
    kicker: 'STATION 05 · STAY INFORMED',
    description: 'A CRT TV with rabbit ears and a news ticker that is legally required to be wrong.',
    actionLabel: 'CHANGE CHANNEL',
    kind: 'toast',
    toastText: 'CHANNEL 7 NEWS: "Kickflips linked to declining respect for authority." Experts recommend helmets and compliance.',
    icon: 'tv',
  },
  mirror: {
    id: 'mirror',
    label: 'MIRROR',
    kicker: 'STATION 06 · FIND YOURSELF',
    description: 'A cracked full-length mirror. Stickers on the frame count your victories out loud.',
    actionLabel: 'CHECK OUTFIT',
    kind: 'toast',
    toastText: 'MIRROR: Looking radical, champ. The board agrees.',
    icon: 'mirror',
  },
  practice: {
    id: 'practice',
    label: 'PRACTICE',
    kicker: 'STATION 07 · WARM UP',
    description: 'The roll-up door is open. The plaza is right there. No excuses, no enemies, just wax and consequence.',
    actionLabel: 'RUN THE DRILL',
    kind: 'toast',
    toastText: 'PRACTICE: Door’s open — drop out and session the plaza. Freedom Run and Sandbox modes are on the cover.',
    icon: 'skate',
  },
  arcade: {
    id: 'arcade',
    label: 'ARCADE CABINET',
    kicker: 'STATION 08 · INSERT COIN',
    description: 'A suspiciously familiar arcade cabinet. High score: 198,400 by MAYOR. You have questions.',
    actionLabel: 'INSERT COIN',
    kind: 'toast',
    toastText: 'ARCADE: INSERT COIN — The Mayor’s high score is 198,400. Allegedly earned without thumbs.',
    icon: 'joystick',
  },
  'trophy-shelf': {
    id: 'trophy-shelf',
    label: 'TROPHY SHELF',
    kicker: 'STATION 09 · PROVE IT',
    description: 'Boss heads, laminated mission stamps and a participation ribbon you refuse to throw away.',
    actionLabel: 'VIEW TROPHIES',
    kind: 'tab',
    tab: 'trophies',
    icon: 'trophy',
  },
  'display-wall': {
    id: 'display-wall',
    label: 'DISPLAY WALL',
    kicker: 'STATION 10 · SHOW OFF',
    description: 'Pegboard shrine to every weapon and component you have liberated from the military-industrial complex.',
    actionLabel: 'SURVEY COLLECTION',
    kind: 'tab',
    tab: 'trophies',
    icon: 'wall',
  },
};

/** Ordered station metas built from the shared constants (10 stations). */
export function garageStations(): GarageStationMeta[] {
  return GARAGE_STATION_ORDER.map((id) => {
    const meta = GARAGE_STATION_META[id];
    return meta ?? {
      id,
      label: prettifyId(id).toUpperCase(),
      kicker: 'STATION',
      description: '',
      actionLabel: 'OPEN',
      kind: 'toast' as const,
      toastText: `${prettifyId(id)}: nothing to see yet.`,
      icon: 'star',
    };
  });
}

export type GarageTab = 'hub' | 'upgrades' | 'trophies' | 'music' | 'map';

export const GARAGE_TABS: readonly { id: GarageTab; label: string; kicker: string }[] = [
  { id: 'hub', label: 'GARAGE FLOOR', kicker: '01' },
  { id: 'upgrades', label: 'UPGRADES', kicker: '02' },
  { id: 'trophies', label: 'TROPHIES', kicker: '03' },
  { id: 'music', label: 'TAPES & VIDEOS', kicker: '04' },
  { id: 'map', label: 'OPS MAP', kicker: '05' },
];

// ---------------------------------------------------------------------------
// Rewards / results
// ---------------------------------------------------------------------------

export interface RewardLine {
  label: string;
  value: string;
  tone: 'xp' | 'currency' | 'unlock' | 'secret' | 'bonus';
}

/** Build the reward rows for a mission result (rating bonus included once). */
export function resultRewardLines(result: MissionResult): RewardLine[] {
  const lines: RewardLine[] = [];
  const rewards: Partial<MissionRewards> = result.rewards ?? {};
  lines.push({ label: 'SKATE XP', value: `+${formatNumber(Math.max(0, rewards.xp ?? 0))} XP`, tone: 'xp' });
  const bonusTable = rewards.ratingBonus;
  const ratingKey = String(result.rating || 'c').toLowerCase() as 's' | 'a' | 'b';
  const bonus = bonusTable ? Number(bonusTable[ratingKey] ?? 0) : 0;
  // Campaign and arcade results already include the rating bonus inside
  // rewards.currency; show the base amount here and itemise the bonus once.
  const totalCurrency = Math.max(0, rewards.currency ?? 0);
  const ratingBonus = result.success ? Math.max(0, Number.isFinite(bonus) ? bonus : 0) : 0;
  const baseCurrency = Math.max(0, totalCurrency - ratingBonus);
  lines.push({
    label: 'LIBERTY BUCKS',
    value: `+$${formatNumber(baseCurrency)}`,
    tone: 'currency',
  });
  if (ratingBonus > 0) {
    lines.push({
      label: `${result.rating} RATING BONUS`,
      value: `+$${formatNumber(ratingBonus)}`,
      tone: 'bonus',
    });
  }
  if (result.secretFound) {
    lines.push({ label: 'CONTRABAND SECRET', value: 'RECOVERED', tone: 'secret' });
  }
  const unlocks = [...new Set([...(rewards.unlocks ?? []), ...(result.newUnlocks ?? [])])];
  for (const unlock of unlocks) {
    lines.push({ label: 'UNLOCKED', value: prettifyId(unlock).toUpperCase(), tone: 'unlock' });
  }
  return lines;
}

/** "A" → "AWESOME" style result headline. */
export function resultHeadline(result: Pick<MissionResult, 'success' | 'rating'>): {
  title: string;
  stamp: string;
  subtitle: string;
  tone: 'success' | 'failed';
} {
  if (!result.success) {
    return {
      title: 'MISSION FAILED',
      stamp: 'BAILED!',
      subtitle: 'The revolution has been temporarily postponed. Rub some dirt on it and drop back in.',
      tone: 'failed',
    };
  }
  return {
    title: 'MISSION COMPLETE',
    stamp: result.rating === 'S' ? 'SICKNASTY!' : result.rating === 'A' ? 'RADICAL!' : result.rating === 'B' ? 'SOLID!' : 'YOU DID IT!',
    subtitle: `Rated ${result.rating} — ${ratingLabel(result.rating)}. America is slightly less illegal because of you.`,
    tone: 'success',
  };
}

// ---------------------------------------------------------------------------
// Ability slots
// ---------------------------------------------------------------------------

export interface AbilityMeta {
  id: AbilityId;
  keyHint: string;
  name: string;
  short: string;
  cost: number;
  color: string;
}

export const ABILITY_META: Record<AbilityId, AbilityMeta> = {
  'bullet-time': {
    id: 'bullet-time',
    keyHint: '1',
    name: 'BULLET TIME',
    short: 'SLOW-MO',
    cost: 30,
    color: '#45d6ff',
  },
  'freedom-overdrive': {
    id: 'freedom-overdrive',
    keyHint: '2',
    name: 'FREEDOM OVERDRIVE',
    short: 'OVERDRIVE',
    cost: 40,
    color: '#ffd447',
  },
  'eagle-vision': {
    id: 'eagle-vision',
    keyHint: '3',
    name: 'EAGLE VISION',
    short: 'EAGLE',
    cost: 25,
    color: '#ffb347',
  },
  'gravity-vacation': {
    id: 'gravity-vacation',
    keyHint: '4',
    name: 'GRAVITY VACATION',
    short: 'ANTI-GRAV',
    cost: 35,
    color: '#b388ff',
  },
  'american-dream': {
    id: 'american-dream',
    keyHint: '5',
    name: 'AMERICAN DREAM',
    short: 'DREAM',
    cost: 70,
    color: '#ff3b4f',
  },
};

export function abilityMeta(id: AbilityId): AbilityMeta {
  return ABILITY_META[id] ?? { id, keyHint: '?', name: prettifyId(id).toUpperCase(), short: 'ABILITY', cost: 25, color: '#1f8a8c' };
}

// ---------------------------------------------------------------------------
// Inline SVG iconography (original, procedural — no external assets)
// ---------------------------------------------------------------------------

const SVG_OPEN = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" aria-hidden="true" focusable="false"';

export function starPoints(cx: number, cy: number, outer: number, inner: number, points = 5, rotDeg = -90): string {
  const pts: string[] = [];
  const total = Math.max(3, Math.round(points)) * 2;
  for (let i = 0; i < total; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const a = ((rotDeg + (i * 180) / (total / 2)) * Math.PI) / 180;
    pts.push(`${(cx + Math.cos(a) * r).toFixed(2)},${(cy + Math.sin(a) * r).toFixed(2)}`);
  }
  return pts.join(' ');
}

/** Irregular comic starburst polygon points for a 100×100 viewBox. */
export function starburstPoints(spikes = 16, outer = 48, inner = 34, seed = 7): string {
  const pts: string[] = [];
  const n = Math.max(6, Math.round(spikes)) * 2;
  let s = seed;
  const rand = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  for (let i = 0; i < n; i++) {
    const base = i % 2 === 0 ? outer : inner;
    const r = base + (rand() - 0.5) * (i % 2 === 0 ? 4 : 5);
    const a = ((i * 180) / (n / 2) - 90) * (Math.PI / 180);
    pts.push(`${(50 + Math.cos(a) * r).toFixed(2)},${(50 + Math.sin(a) * r).toFixed(2)}`);
  }
  return pts.join(' ');
}

export function starburstSvg(
  opts: { spikes?: number; outer?: string; inner?: string; ink?: string; className?: string } = {},
): string {
  const outer = opts.outer ?? 'var(--ok-star, #ffd166)';
  const inner = opts.inner ?? 'var(--ok-coral, #e5613f)';
  const ink = opts.ink ?? 'var(--ok-ink, #191514)';
  const cls = opts.className ? ` class="${escapeHtml(opts.className)}"` : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" aria-hidden="true" focusable="false"${cls}>` +
    `<polygon points="${starburstPoints(opts.spikes ?? 18, 48, 35)}" fill="${inner}" stroke="${ink}" stroke-width="3" stroke-linejoin="round"/>` +
    `<polygon points="${starburstPoints(opts.spikes ?? 18, 40, 29, 19)}" fill="${outer}" stroke="${ink}" stroke-width="2.4" stroke-linejoin="round"/>` +
    `</svg>`
  );
}

/** Original spread-wing eagle + shield emblem for the Operation Kickflip identity. */
export function eagleEmblemSvg(className = ''): string {
  const cls = className ? ` class="${escapeHtml(className)}"` : '';
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 140 100" aria-hidden="true" focusable="false"${cls}>` +
    `<g stroke="var(--ok-ink, #191514)" stroke-width="3.4" stroke-linejoin="round" stroke-linecap="round">` +
    `<path d="M68 45 L46 33 L16 20 L5 32 L22 37 L10 48 L26 51 L16 64 L38 59 L34 74 L54 63 L65 58 Z" fill="var(--ok-star, #ffd166)"/>` +
    `<path d="M72 45 L94 33 L124 20 L135 32 L118 37 L130 48 L114 51 L124 64 L102 59 L106 74 L86 63 L75 58 Z" fill="var(--ok-star, #ffd166)"/>` +
    `<path d="M70 25 C77 19 87 21 90 28 L99 33 L89 36 C87 44 81 49 77 56 L70 67 L63 56 C59 49 53 44 51 36 L41 33 L50 28 C53 21 63 19 70 25 Z" fill="var(--ok-paper-hi, #fbf3e4)"/>` +
    `<path d="M70 41 L85 49 L83 70 L70 86 L57 70 L55 49 Z" fill="var(--ok-navy, #14213d)"/>` +
    `<path d="M70 47 L78 51 L77 66 L70 76 L63 66 L62 51 Z" fill="var(--ok-red, #c8322b)" stroke="none"/>` +
    `<path d="M61 39 L79 39 M61 45 L79 45" stroke="var(--ok-red, #c8322b)" stroke-width="4"/>` +
    `<circle cx="70" cy="29" r="2.2" fill="var(--ok-ink, #191514)" stroke="none"/>` +
    `</g>` +
    `<polygon points="${starPoints(70, 12, 7, 3, 5)}" fill="var(--ok-red, #c8322b)" stroke="var(--ok-ink, #191514)" stroke-width="2"/>` +
    `<polygon points="${starPoints(22, 82, 5.5, 2.4, 5)}" fill="var(--ok-coral, #e5613f)" stroke="var(--ok-ink, #191514)" stroke-width="1.8"/>` +
    `<polygon points="${starPoints(118, 82, 5.5, 2.4, 5)}" fill="var(--ok-coral, #e5613f)" stroke="var(--ok-ink, #191514)" stroke-width="1.8"/>` +
    `</svg>`
  );
}

export function starSvg(className = ''): string {
  const cls = className ? ` class="${escapeHtml(className)}"` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" aria-hidden="true" focusable="false"${cls}><polygon points="${starPoints(12, 12.6, 10.4, 4.4, 5)}" fill="currentColor" stroke="var(--ok-ink, #191514)" stroke-width="1.6" stroke-linejoin="round"/></svg>`;
}

/** Small icon set for modes / stations (stroke follows currentColor). */
export function uiIconSvg(name: string): string {
  const paths: Record<string, string> = {
    skate:
      '<path d="M7 38 C12 46 22 48 32 48 L48 48 C55 48 57 41 51 38 L36 34 L20 34 Z" fill="currentColor"/><circle cx="19" cy="50" r="5" fill="var(--ok-paper-hi, #fbf3e4)" stroke="currentColor" stroke-width="3.5"/><circle cx="45" cy="50" r="5" fill="var(--ok-paper-hi, #fbf3e4)" stroke="currentColor" stroke-width="3.5"/><path d="M12 24 L30 16 L44 22" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>',
    eagle: '',
    bolt: '<path d="M36 6 L14 36 L29 36 L24 58 L50 26 L35 26 Z" fill="currentColor" stroke="var(--ok-ink, #191514)" stroke-width="3.4" stroke-linejoin="round"/>',
    shield:
      '<path d="M32 7 L54 15 L51 38 C48 48 40 54 32 58 C24 54 16 48 13 38 L10 15 Z" fill="currentColor" stroke="var(--ok-ink, #191514)" stroke-width="3.6" stroke-linejoin="round"/><polygon points="32 19 36 27 45 28 38 34 40 43 32 39 24 43 26 34 19 28 28 27" fill="var(--ok-paper-hi, #fbf3e4)" stroke="var(--ok-ink, #191514)" stroke-width="2.2" stroke-linejoin="round"/>',
    skull:
      '<path d="M32 8 C19 8 12 17 12 28 C12 36 16 40 21 43 L21 52 L43 52 L43 43 C48 40 52 36 52 28 C52 17 45 8 32 8 Z" fill="currentColor" stroke="var(--ok-ink, #191514)" stroke-width="3.4" stroke-linejoin="round"/><circle cx="24" cy="28" r="5" fill="var(--ok-ink, #191514)"/><circle cx="40" cy="28" r="5" fill="var(--ok-ink, #191514)"/><path d="M32 34 L28 41 L36 41 Z" fill="var(--ok-ink, #191514)"/><path d="M26 52 L26 57 M32 52 L32 58 M38 52 L38 57" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"/>',
    flask:
      '<path d="M24 8 L40 8 M27 8 L27 24 L13 48 C10 53 13 57 19 57 L45 57 C51 57 54 53 51 48 L37 24 L37 8" fill="color-mix(in srgb, currentColor 30%, transparent)" stroke="currentColor" stroke-width="3.6" stroke-linejoin="round"/><circle cx="27" cy="45" r="3" fill="currentColor"/><circle cx="38" cy="40" r="2.4" fill="currentColor"/><circle cx="35" cy="50" r="2" fill="currentColor"/>',
    wrench:
      '<path d="M42 8 C34 8 28 14 28 22 C28 25 29 28 30 30 L12 48 C9 51 9 55 12 57 C15 60 19 60 22 57 L40 39 C42 40 45 41 48 41 C52 41 55 38 56 35 L47 33 L44 26 L47 18 C46 12 44 8 42 8 Z" fill="currentColor" stroke="var(--ok-ink, #191514)" stroke-width="3.2" stroke-linejoin="round"/>',
    deck:
      '<rect x="9" y="22" width="46" height="20" rx="10" fill="currentColor" stroke="var(--ok-ink, #191514)" stroke-width="3.4"/><path d="M20 22 L20 42 M44 22 L44 42" stroke="var(--ok-ink, #191514)" stroke-width="3"/><circle cx="18" cy="49" r="4.5" fill="var(--ok-paper-hi, #fbf3e4)" stroke="var(--ok-ink, #191514)" stroke-width="3"/><circle cx="46" cy="49" r="4.5" fill="var(--ok-paper-hi, #fbf3e4)" stroke="var(--ok-ink, #191514)" stroke-width="3"/>',
    map:
      '<path d="M8 14 L23 9 L41 15 L56 9 L56 50 L41 56 L23 50 L8 55 Z" fill="color-mix(in srgb, currentColor 28%, var(--ok-paper-hi, #fbf3e4))" stroke="currentColor" stroke-width="3.4" stroke-linejoin="round"/><path d="M23 9 L23 50 M41 15 L41 56" stroke="currentColor" stroke-width="3"/><path d="M15 36 C22 26 30 28 34 34 C38 40 44 38 49 28" fill="none" stroke="var(--ok-red, #c8322b)" stroke-width="3.4" stroke-dasharray="5 4" stroke-linecap="round"/><circle cx="49" cy="28" r="3.8" fill="var(--ok-red, #c8322b)"/>',
    cassette:
      '<rect x="7" y="14" width="50" height="36" rx="4" fill="currentColor" stroke="var(--ok-ink, #191514)" stroke-width="3.4"/><rect x="14" y="20" width="36" height="12" rx="2" fill="var(--ok-paper-hi, #fbf3e4)" stroke="var(--ok-ink, #191514)" stroke-width="2.6"/><circle cx="22" cy="36" r="5" fill="var(--ok-paper-hi, #fbf3e4)" stroke="var(--ok-ink, #191514)" stroke-width="2.6"/><circle cx="42" cy="36" r="5" fill="var(--ok-paper-hi, #fbf3e4)" stroke="var(--ok-ink, #191514)" stroke-width="2.6"/><path d="M22 36 L42 36" stroke="var(--ok-ink, #191514)" stroke-width="2.4"/>',
    tv:
      '<rect x="6" y="14" width="52" height="34" rx="6" fill="currentColor" stroke="var(--ok-ink, #191514)" stroke-width="3.4"/><rect x="13" y="20" width="30" height="22" rx="3" fill="var(--ok-paper-hi, #fbf3e4)" stroke="var(--ok-ink, #191514)" stroke-width="2.6"/><circle cx="50" cy="24" r="2.6" fill="var(--ok-ink, #191514)"/><circle cx="50" cy="32" r="2.6" fill="var(--ok-ink, #191514)"/><path d="M22 14 L16 6 M42 14 L48 6" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/><path d="M18 54 L46 54" stroke="var(--ok-ink, #191514)" stroke-width="4" stroke-linecap="round"/>',
    mirror:
      '<ellipse cx="32" cy="25" rx="17" ry="21" fill="color-mix(in srgb, currentColor 28%, var(--ok-paper-hi, #fbf3e4))" stroke="currentColor" stroke-width="3.8"/><path d="M32 46 L32 58 M22 58 L42 58" stroke="currentColor" stroke-width="3.8" stroke-linecap="round"/><path d="M24 18 L32 12 L36 22 L28 28 Z" fill="currentColor" opacity="0.85"/>',
    joystick:
      '<rect x="10" y="38" width="44" height="16" rx="4" fill="currentColor" stroke="var(--ok-ink, #191514)" stroke-width="3.4"/><path d="M32 38 L38 20" stroke="var(--ok-ink, #191514)" stroke-width="5" stroke-linecap="round"/><circle cx="40" cy="15" r="8" fill="var(--ok-red, #c8322b)" stroke="var(--ok-ink, #191514)" stroke-width="3.2"/><circle cx="20" cy="46" r="3" fill="var(--ok-paper-hi, #fbf3e4)"/><circle cx="30" cy="46" r="3" fill="var(--ok-paper-hi, #fbf3e4)"/>',
    trophy:
      '<path d="M20 8 L44 8 L42 28 C41 36 37 40 32 42 C27 40 23 36 22 28 Z" fill="currentColor" stroke="var(--ok-ink, #191514)" stroke-width="3.4" stroke-linejoin="round"/><path d="M21 13 C10 13 10 28 23 29 M43 13 C54 13 54 28 41 29" fill="none" stroke="var(--ok-ink, #191514)" stroke-width="3.4" stroke-linecap="round"/><path d="M32 42 L32 52 M22 56 L42 56 L40 50 L24 50 Z" fill="currentColor" stroke="var(--ok-ink, #191514)" stroke-width="3.4" stroke-linejoin="round"/>',
    wall:
      '<rect x="7" y="9" width="50" height="42" rx="3" fill="color-mix(in srgb, currentColor 22%, var(--ok-paper-hi, #fbf3e4))" stroke="currentColor" stroke-width="3.4"/><path d="M7 23 L57 23 M7 37 L57 37 M21 9 L21 51 M35 9 L35 51 M48 9 L48 51" stroke="currentColor" stroke-width="2.2" opacity="0.7"/><rect x="12" y="14" width="6" height="6" fill="var(--ok-red, #c8322b)"/><rect x="38" y="28" width="7" height="6" fill="var(--ok-star, #ffd166)"/><rect x="25" y="41" width="6" height="6" fill="var(--ok-coral, #e5613f)"/>',
    star: `<polygon points="${starPoints(32, 34, 25, 10.5, 5)}" fill="currentColor" stroke="var(--ok-ink, #191514)" stroke-width="3.4" stroke-linejoin="round"/>`,
    lock:
      '<rect x="13" y="28" width="38" height="28" rx="4" fill="currentColor" stroke="var(--ok-ink, #191514)" stroke-width="3.4"/><path d="M21 28 L21 19 C21 10 43 10 43 19 L43 28" fill="none" stroke="var(--ok-ink, #191514)" stroke-width="4.4" stroke-linecap="round"/><circle cx="32" cy="40" r="4" fill="var(--ok-ink, #191514)"/><path d="M32 42 L32 49" stroke="var(--ok-ink, #191514)" stroke-width="3.6" stroke-linecap="round"/>',
    check:
      '<path d="M11 34 L25 47 L53 14" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>',
    clock:
      '<circle cx="32" cy="32" r="23" fill="color-mix(in srgb, currentColor 24%, var(--ok-paper-hi, #fbf3e4))" stroke="currentColor" stroke-width="4"/><path d="M32 18 L32 33 L43 39" fill="none" stroke="currentColor" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round"/>',
    close:
      '<path d="M14 14 L50 50 M50 14 L14 50" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round"/>',
    arrow:
      '<path d="M10 32 L52 32 M36 16 L53 32 L36 48" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>',
  };
  if (name === 'eagle') return eagleEmblemSvg();
  const body = paths[name] ?? paths.star;
  return `${SVG_OPEN}>${body}</svg>`;
}

/** Mode-cover emblem for each mode id (campaign gets the original eagle). */
export function modeIconSvg(id: OperationModeId): string {
  switch (id) {
    case 'campaign':
      return eagleEmblemSvg();
    case 'free':
      return uiIconSvg('skate');
    case 'freedom-run':
      return uiIconSvg('bolt');
    case 'last-board-standing':
      return uiIconSvg('shield');
    case 'trick-or-die':
      return uiIconSvg('skull');
    case 'sandbox':
      return uiIconSvg('flask');
    default:
      return uiIconSvg('star');
  }
}

/** Ability icons for the five style abilities. */
export function abilityIconSvg(id: AbilityId): string {
  let body = '';
  switch (id) {
    case 'bullet-time':
      body =
        '<circle cx="30" cy="34" r="19" fill="color-mix(in srgb, currentColor 24%, var(--ok-paper-hi, #fbf3e4))" stroke="currentColor" stroke-width="4"/>' +
        '<path d="M30 21 L30 34 L40 40" fill="none" stroke="currentColor" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<path d="M30 9 L30 14 M50 15 L46 19 M9 30 L14 30 M44 46 L48 50" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>';
      break;
    case 'freedom-overdrive':
      body =
        '<path d="M34 6 L14 34 L28 34 L24 58 L50 26 L36 26 L42 6 Z" fill="currentColor" stroke="var(--ok-ink, #191514)" stroke-width="3.4" stroke-linejoin="round"/>' +
        '<polygon points="' + starPoints(52, 12, 7, 3, 5) + '" fill="var(--ok-star, #ffd166)" stroke="currentColor" stroke-width="2"/>';
      break;
    case 'eagle-vision':
      body =
        '<path d="M6 32 C15 17 27 12 32 12 C37 12 49 17 58 32 C49 47 37 52 32 52 C27 52 15 47 6 32 Z" fill="color-mix(in srgb, currentColor 22%, var(--ok-paper-hi, #fbf3e4))" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/>' +
        '<circle cx="32" cy="32" r="10" fill="var(--ok-star, #ffd166)" stroke="currentColor" stroke-width="3.4"/>' +
        '<polygon points="' + starPoints(32, 32.6, 7, 3, 5) + '" fill="var(--ok-ink, #191514)"/>';
      break;
    case 'gravity-vacation':
      body =
        '<circle cx="32" cy="32" r="13" fill="currentColor" stroke="var(--ok-ink, #191514)" stroke-width="3.4"/>' +
        '<ellipse cx="32" cy="32" rx="26" ry="9" fill="none" stroke="currentColor" stroke-width="3.8" transform="rotate(-24 32 32)"/>' +
        '<circle cx="53" cy="20" r="4" fill="var(--ok-star, #ffd166)" stroke="var(--ok-ink, #191514)" stroke-width="2"/>' +
        '<path d="M23 28 C26 24 32 23 36 24" fill="none" stroke="var(--ok-paper-hi, #fbf3e4)" stroke-width="3" stroke-linecap="round"/>';
      break;
    case 'american-dream':
      body =
        '<path d="M10 30 L32 10 L54 30" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<path d="M16 30 L16 54 L48 54 L48 30" fill="color-mix(in srgb, currentColor 24%, var(--ok-paper-hi, #fbf3e4))" stroke="currentColor" stroke-width="4" stroke-linejoin="round"/>' +
        '<polygon points="' + starPoints(32, 40, 9, 3.8, 5) + '" fill="currentColor" stroke="var(--ok-ink, #191514)" stroke-width="2"/>';
      break;
    default:
      body = `<polygon points="${starPoints(32, 34, 24, 10, 5)}" fill="currentColor" stroke="var(--ok-ink, #191514)" stroke-width="3.4"/>`;
  }
  return `${SVG_OPEN}>${body}</svg>`;
}

/** Stylised skate-blaster thumbnail built from weapon family + paint colours. */
export function weaponThumbnailSvg(input: Partial<WeaponHudState> | {
  family?: WeaponFamilyId;
  rarity?: RarityTier;
  appearance?: { primary?: string; secondary?: string; accent?: string; emissive?: string } | null;
} | null | undefined): string {
  const src = (input ?? {}) as {
    family?: WeaponFamilyId;
    rarity?: RarityTier;
    appearance?: { primary?: string; secondary?: string; accent?: string; emissive?: string } | null;
  };
  const family = (src.family ?? 'sidearms') as WeaponFamilyId;
  const rarity = (src.rarity ?? 'common') as RarityTier;
  const app = src.appearance ?? {};
  const primary = sanitizeColor(app.primary, '#f2b33d');
  const secondary = sanitizeColor(app.secondary, '#191514');
  const accent = sanitizeColor(app.accent, '#e5613f');
  const emissive = sanitizeColor(app.emissive, '#39b7b0');
  const ink = '#191514';
  const rarityRing = rarityColor(rarity);

  let barrel = '<rect x="112" y="31" width="30" height="11" rx="4" fill="' + secondary + '" stroke="' + ink + '" stroke-width="3.4"/>';
  let extra = '';
  let stock = '<path d="M18 32 L6 40 L10 52 L26 44 Z" fill="' + secondary + '" stroke="' + ink + '" stroke-width="3.4" stroke-linejoin="round"/>';
  let bodyX = 34;
  let bodyW = 86;

  switch (family) {
    case 'rapid':
      barrel =
        '<rect x="108" y="26" width="38" height="8" rx="3" fill="' + secondary + '" stroke="' + ink + '" stroke-width="3"/>' +
        '<rect x="108" y="37" width="34" height="8" rx="3" fill="' + secondary + '" stroke="' + ink + '" stroke-width="3"/>' +
        '<rect x="74" y="48" width="18" height="24" rx="3" fill="' + accent + '" stroke="' + ink + '" stroke-width="3" transform="rotate(-10 74 48)"/>';
      break;
    case 'scatter':
      bodyX = 30;
      barrel =
        '<path d="M108 24 L144 18 L148 30 L112 36 Z" fill="' + secondary + '" stroke="' + ink + '" stroke-width="3.2" stroke-linejoin="round"/>' +
        '<path d="M108 42 L144 48 L140 60 L108 52 Z" fill="' + secondary + '" stroke="' + ink + '" stroke-width="3.2" stroke-linejoin="round"/>' +
        '<circle cx="128" cy="40" r="9" fill="' + primary + '" stroke="' + ink + '" stroke-width="3"/>';
      break;
    case 'pulse':
      barrel =
        '<rect x="106" y="29" width="34" height="14" rx="7" fill="' + secondary + '" stroke="' + ink + '" stroke-width="3.4"/>' +
        '<circle cx="142" cy="36" r="9" fill="' + emissive + '" stroke="' + ink + '" stroke-width="3.2"/>' +
        '<circle cx="142" cy="36" r="3.4" fill="' + ink + '"/>';
      extra = '<path d="M52 24 C60 16 70 16 78 24" fill="none" stroke="' + emissive + '" stroke-width="4" stroke-linecap="round"/>';
      break;
    case 'precision':
      bodyW = 78;
      barrel = '<rect x="104" y="33" width="48" height="6" rx="3" fill="' + secondary + '" stroke="' + ink + '" stroke-width="3"/>';
      extra =
        '<rect x="58" y="16" width="34" height="10" rx="5" fill="' + emissive + '" stroke="' + ink + '" stroke-width="3"/>' +
        '<path d="M62 26 L62 32 M88 26 L88 32" stroke="' + ink + '" stroke-width="3.4"/>';
      stock = '<path d="M20 32 L4 28 L4 42 L24 44 Z" fill="' + secondary + '" stroke="' + ink + '" stroke-width="3.4" stroke-linejoin="round"/>';
      break;
    case 'heavy':
      bodyX = 26;
      bodyW = 92;
      barrel =
        '<rect x="112" y="24" width="38" height="24" rx="6" fill="' + secondary + '" stroke="' + ink + '" stroke-width="3.6"/>' +
        '<circle cx="84" cy="52" r="17" fill="' + accent + '" stroke="' + ink + '" stroke-width="3.6"/>' +
        '<circle cx="84" cy="52" r="6" fill="' + ink + '"/>';
      break;
    case 'elemental':
      barrel =
        '<rect x="110" y="30" width="34" height="12" rx="5" fill="' + secondary + '" stroke="' + ink + '" stroke-width="3.4"/>' +
        '<circle cx="88" cy="24" r="12" fill="' + emissive + '" stroke="' + ink + '" stroke-width="3.4"/>' +
        '<path d="M82 24 C84 18 92 18 94 24" fill="none" stroke="' + ink + '" stroke-width="2.6" stroke-linecap="round"/>';
      break;
    case 'experimental':
      barrel =
        '<ellipse cx="128" cy="36" rx="18" ry="15" fill="' + emissive + '" stroke="' + ink + '" stroke-width="3.4"/>' +
        '<ellipse cx="128" cy="36" rx="26" ry="6" fill="none" stroke="' + accent + '" stroke-width="3" transform="rotate(-18 128 36)"/>' +
        '<circle cx="88" cy="22" r="7" fill="' + accent + '" stroke="' + ink + '" stroke-width="3"/>';
      break;
    case 'legendary':
      barrel =
        '<path d="M104 28 L146 22 L150 34 L108 44 Z" fill="' + primary + '" stroke="' + ink + '" stroke-width="3.4" stroke-linejoin="round"/>' +
        '<polygon points="' + starPoints(130, 30, 10, 4.5, 5) + '" fill="' + emissive + '" stroke="' + ink + '" stroke-width="2.4"/>';
      extra = '<path d="M40 22 L52 12 L64 20 L76 10 L88 18" fill="none" stroke="' + accent + '" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>';
      break;
    default:
      // sidearms
      bodyW = 72;
      barrel = '<rect x="100" y="25" width="20" height="9" rx="4" fill="' + secondary + '" stroke="' + ink + '" stroke-width="3.4"/>';
      stock = '';
      extra = '<path d="M52 46 L64 70 L82 66 L72 46 Z" fill="' + secondary + '" stroke="' + ink + '" stroke-width="3.4" stroke-linejoin="round"/>';
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 84" aria-hidden="true" focusable="false">` +
    `<ellipse cx="82" cy="74" rx="62" ry="6" fill="rgba(25,21,20,0.28)"/>` +
    `<circle cx="146" cy="14" r="8" fill="${rarityRing}" stroke="${ink}" stroke-width="2.6"/>` +
    `<polygon points="${starPoints(146, 14, 5, 2.2, 5)}" fill="${ink}"/>` +
    stock +
    barrel +
    `<path d="M${bodyX} 34 C${bodyX + 4} 23 ${bodyX + 16} 20 ${bodyX + 28} 22 L${bodyX + bodyW} 26 L${bodyX + bodyW} 46 L${bodyX + 26} 49 C${bodyX + 12} 50 ${bodyX + 2} 45 ${bodyX} 34 Z" fill="${primary}" stroke="${ink}" stroke-width="4" stroke-linejoin="round"/>` +
    `<path d="M${bodyX + 14} 30 L${bodyX + bodyW - 10} 33" stroke="${accent}" stroke-width="6" stroke-linecap="round"/>` +
    `<rect x="${bodyX + 30}" y="36" width="22" height="8" rx="3" fill="${secondary}"/>` +
    `<circle cx="${bodyX + 64}" cy="40" r="5" fill="${emissive}" stroke="${ink}" stroke-width="2.4"/>` +
    `<polygon points="${starPoints(bodyX + 12, 39, 5, 2.2, 5)}" fill="${accent}" stroke="${ink}" stroke-width="1.6"/>` +
    extra +
    `</svg>`
  );
}

/** Weapon-family crosshair (minimal, readable over bright scenes). */
export function crosshairSvg(weapon: Partial<WeaponHudState> | null | undefined): string {
  const family = (weapon?.family ?? 'sidearms') as WeaponFamilyId;
  let marks = '';
  switch (family) {
    case 'scatter':
      marks =
        '<circle cx="24" cy="24" r="11" fill="none" stroke="currentColor" stroke-width="2.2" stroke-dasharray="5 4"/>' +
        '<circle cx="24" cy="24" r="1.8" fill="currentColor"/>' +
        '<path d="M24 6 L24 12 M24 36 L24 42 M6 24 L12 24 M36 24 L42 24" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>';
      break;
    case 'precision':
      marks =
        '<path d="M24 4 L24 17 M24 31 L24 44 M4 24 L17 24 M31 24 L44 24" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>' +
        '<circle cx="24" cy="24" r="2" fill="currentColor"/>';
      break;
    case 'heavy':
      marks =
        '<path d="M10 17 L10 10 L17 10 M31 10 L38 10 L38 17 M38 31 L38 38 L31 38 M17 38 L10 38 L10 31" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>' +
        '<circle cx="24" cy="24" r="2.2" fill="currentColor"/>';
      break;
    case 'pulse':
    case 'experimental':
    case 'elemental':
      marks =
        '<circle cx="24" cy="24" r="9" fill="none" stroke="currentColor" stroke-width="2.2"/>' +
        '<circle cx="24" cy="24" r="2" fill="currentColor"/>' +
        '<path d="M24 8 L24 12 M24 36 L24 40 M8 24 L12 24 M36 24 L40 24" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>';
      break;
    case 'legendary':
      marks =
        '<polygon points="' + starPoints(24, 24.6, 16, 6.5, 5) + '" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>' +
        '<circle cx="24" cy="24" r="2" fill="currentColor"/>';
      break;
    default:
      marks =
        '<path d="M24 9 L24 18 M24 30 L24 39 M9 24 L18 24 M30 24 L39 24" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>' +
        '<circle cx="24" cy="24" r="1.9" fill="currentColor"/>';
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" aria-hidden="true" focusable="false">${marks}</svg>`;
}

/** Squad of radio speakers for the mission dossier. */
export function missionCast(mission: MissionDefinition | null | undefined): { speaker: string; text: string }[] {
  if (!mission) return [];
  const seen = new Set<string>();
  const out: { speaker: string; text: string }[] = [];
  for (const line of mission.radio ?? []) {
    const speaker = String(line.speaker || '').trim();
    if (!speaker || seen.has(speaker)) continue;
    seen.add(speaker);
    out.push({ speaker, text: String(line.text || '').trim() });
    if (out.length >= 4) break;
  }
  return out;
}

/** Lightweight shape check for WAVE_UPGRADE_DEFINITIONS entries. */
export interface UpgradeChoiceView {
  id: string;
  name: string;
  description: string;
  rarity: RarityTier;
  tagline: string;
  icon: string;
}

export function normalizeUpgradeChoice(
  id: string,
  source?: readonly unknown[] | Record<string, unknown> | null,
): UpgradeChoiceView {
  let raw: Record<string, unknown> | undefined;
  if (Array.isArray(source)) {
    const found = source.find(
      (entry) => !!entry && typeof entry === 'object' && String((entry as Record<string, unknown>).id) === id,
    );
    raw = found as Record<string, unknown> | undefined;
  } else if (source) {
    const rec = (source as Record<string, unknown>)[id];
    raw = rec && typeof rec === 'object' ? (rec as Record<string, unknown>) : undefined;
  }
  const rarityRaw = String(raw?.rarity ?? 'common');
  const rarity = (rarityRaw in RARITY_LABELS ? rarityRaw : 'common') as RarityTier;
  const name = String(raw?.name ?? raw?.title ?? prettifyId(id) ?? 'Mystery Upgrade');
  const description = String(raw?.description ?? raw?.desc ?? raw?.effect ?? 'A suspiciously generous upgrade.');
  const tagline = String(raw?.tagline ?? raw?.flavor ?? raw?.flavour ?? '');
  return {
    id,
    name,
    description,
    rarity,
    tagline,
    icon: String(raw?.icon ?? 'star'),
  };
}
