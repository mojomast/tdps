/**
 * GRIPTAPE — OPERATION KICKFLIP: Arsenal Workbench helpers.
 *
 * Pure, DOM-free state/catalog/formatting helpers shared by the Workbench UI
 * and its unit tests. Nothing in this module touches `window` or `document`.
 */
import type {
  ComponentCategory,
  ComponentDefinition,
  ComponentEffects,
  LoadoutPreset,
  PaintConfig,
  PaintFinish,
  PaintPattern,
  RarityTier,
  UnlockRequirement,
  WeaponAppearance,
  WeaponCustomization,
  WeaponDefinition,
  WeaponFamilyId,
  WeaponStats,
} from '../../contracts/operation';

// ---------------------------------------------------------------------------
// Tabs
// ---------------------------------------------------------------------------

export type WorkbenchTabId =
  | 'arsenal'
  | 'customization'
  | 'energy'
  | 'tricks'
  | 'appearance'
  | 'paint'
  | 'stickers'
  | 'charms'
  | 'presets'
  | 'collection';

export interface WorkbenchTab {
  id: WorkbenchTabId;
  /** 1-based station number; key '0' is the 10th tab. */
  number: number;
  key: string;
  label: string;
  kicker: string;
  blurb: string;
  icon: string;
}

export const WORKBENCH_TABS: readonly WorkbenchTab[] = [
  { id: 'arsenal', number: 1, key: '1', label: 'Arsenal', kicker: 'RACK \u0026 ROLL', blurb: 'Every launcher on the wall. Pick your poison.', icon: 'arsenal' },
  { id: 'customization', number: 2, key: '2', label: 'Customization', kicker: 'NUTS \u0026 BOLTS', blurb: 'The whole build on one clipboard.', icon: 'customization' },
  { id: 'energy', number: 3, key: '3', label: 'Energy Modules', kicker: 'ZAP ZAP', blurb: 'Holo, core, power cell, elemental and arcade guts.', icon: 'energy' },
  { id: 'tricks', number: 4, key: '4', label: 'Trick Modifiers', kicker: 'SKATE \u2192 SHOOT', blurb: 'Turn kickflips, grinds and manuals into firepower.', icon: 'tricks' },
  { id: 'appearance', number: 5, key: '5', label: 'Appearance', kicker: 'LOOK BOOK', blurb: 'Housing, lighting, sound and whole-vibe swaps.', icon: 'appearance' },
  { id: 'paint', number: 6, key: '6', label: 'Paint Booth', kicker: 'WET PAINT', blurb: 'Colors, finishes, patterns and honest wear.', icon: 'paint' },
  { id: 'stickers', number: 7, key: '7', label: 'Stickers', kicker: 'SLAP HAPPY', blurb: 'Slap up to twelve die-cut bangers on the shell.', icon: 'stickers' },
  { id: 'charms', number: 8, key: '8', label: 'Charms', kicker: 'DANGLE ZONE', blurb: 'Lucky trinkets and loud decals.', icon: 'charms' },
  { id: 'presets', number: 9, key: '9', label: 'Presets', kicker: 'SAVE POINTS', blurb: 'Bottle lightning. Label the bottle.', icon: 'presets' },
  { id: 'collection', number: 10, key: '0', label: 'Collection', kicker: 'BRAG SHELF', blurb: 'What you own, what you want, what glitters.', icon: 'collection' },
] as const;

export const TAB_COUNT = 10;
export const TAB_IDS: readonly WorkbenchTabId[] = WORKBENCH_TABS.map((t) => t.id);
export const TAB_BY_ID: Record<WorkbenchTabId, WorkbenchTab> = WORKBENCH_TABS.reduce(
  (acc, tab) => {
    acc[tab.id] = tab;
    return acc;
  },
  {} as Record<WorkbenchTabId, WorkbenchTab>,
);

/** Keyboard map: 1-9 then 0 for the tenth tab. */
export const TAB_KEY_MAP: Readonly<Record<string, WorkbenchTabId>> = WORKBENCH_TABS.reduce(
  (acc, tab) => {
    acc[tab.key] = tab.id;
    return acc;
  },
  {} as Record<string, WorkbenchTabId>,
);

export function tabForKey(key: string): WorkbenchTabId | null {
  return Object.prototype.hasOwnProperty.call(TAB_KEY_MAP, key) ? TAB_KEY_MAP[key] : null;
}

export function cycleTab(current: WorkbenchTabId, direction: 1 | -1): WorkbenchTabId {
  const idx = TAB_IDS.indexOf(current);
  const next = (idx + direction + TAB_IDS.length) % TAB_IDS.length;
  return TAB_IDS[next] ?? 'arsenal';
}

// ---------------------------------------------------------------------------
// Debug state types
// ---------------------------------------------------------------------------

export type WorkbenchViewMode = '3d' | 'fallback';
export type WorkbenchCompareMode = 'off' | 'split' | 'overlay';

export interface WorkbenchDebugState {
  open: boolean;
  activeTab: WorkbenchTabId;
  selectedWeaponId: string;
  selectedModuleCategory: ComponentCategory;
  undoDepth: number;
  redoDepth: number;
  dirty: boolean;
  viewMode: WorkbenchViewMode;
  compareMode: WorkbenchCompareMode;
  randomizeCount: number;
  lastSavedAt: number | null;
}

/**
 * Structural view of OperationProgression (duck-typed so the Workbench can
 * never create a circular import and tolerates partial mocks in tests).
 */
export interface WorkbenchProgressionLike {
  getMastery?: () => { ownedWeapons?: readonly string[]; ownedComponents?: readonly string[] } | null | undefined;
  isWeaponUnlocked?: (def: WeaponDefinition) => boolean;
  isComponentUnlocked?: (def: ComponentDefinition) => boolean;
}

// ---------------------------------------------------------------------------
// Icons (trusted inline SVG strings)
// ---------------------------------------------------------------------------

export const OK_ICONS: Readonly<Record<string, string>> = {
  arsenal: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.2"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  customization: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
  energy: '<path d="M13 2 5 13h6l-1 9 8-11h-6z"/>',
  tricks: '<path d="M4 12a8 8 0 0 1 14-5.3M20 12a8 8 0 0 1-14 5.3"/><path d="M18 3v4h-4M6 21v-4h4"/>',
  appearance: '<path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z"/>',
  paint: '<path d="M12 3c-3 4-6 6.5-6 10a6 6 0 0 0 12 0c0-3.5-3-6-6-10z"/><path d="M9.5 14.5a2.5 2.5 0 0 0 2.5 2.5"/>',
  stickers: '<path d="M20 4H4v13l3 3h13z"/><path d="M9 10h.01M14 14h.01M9 15h.01M15 9h.01" stroke-width="2.6"/>',
  charms: '<circle cx="12" cy="6" r="3"/><path d="M12 9v3M8 15h8l-2 6h-4z"/>',
  presets: '<path d="M6 3h12v18l-6-4-6 4z"/>',
  collection: '<path d="M8 4h8v5a4 4 0 0 1-8 0z"/><path d="M8 5H5v2a3 3 0 0 0 3 3M16 5h3v2a3 3 0 0 1-3 3M12 13v3M8 20h8M10 16h4v4h-4z"/>',
  holo: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/><path d="M12 3v4M12 17v4M3 12h4M17 12h4"/>',
  core: '<circle cx="12" cy="12" r="3"/><path d="M12 3a9 9 0 0 1 9 9M12 21a9 9 0 0 1-9-9"/><circle cx="12" cy="12" r="8" stroke-dasharray="4 5"/>',
  muzzle: '<path d="M3 12h5M13 6l3 3-3 3M13 12h8M17 8l4 4-4 4M9 12l3-3M9 12l3 3"/>',
  housing: '<path d="M12 2 4 6.5v11L12 22l8-4.5v-11z"/><path d="M4 6.5 12 11l8-4.5M12 11v11"/>',
  light: '<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.6.5.9 1.2.9 2V16h5.4v-.2c0-.8.3-1.5.9-2A6 6 0 0 0 12 3z"/>',
  charm: '<circle cx="12" cy="6" r="3"/><path d="M12 9v3M8 15h8l-2 6h-4z"/>',
  sticker: '<path d="M20 4H4v13l3 3h13z"/><path d="M9 15l2.5-3.5L14 15M14 8h.01M9 9h.01" stroke-width="2"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>',
  undo: '<path d="M9 7 4 12l5 5"/><path d="M4 12h10a5 5 0 0 1 5 5v1"/>',
  redo: '<path d="m15 7 5 5-5 5"/><path d="M20 12H10a5 5 0 0 0-5 5v1"/>',
  save: '<path d="M5 3h11l3 3v15H5z"/><path d="M8 3v6h7V3M8 21v-7h8v7"/>',
  close: '<path d="M6 6l12 12M18 6 6 18"/>',
  compare: '<path d="M12 3v18M4 7h5v10H4zM15 7h5v10h-5z"/>',
  reset: '<path d="M4 12a8 8 0 1 0 2.5-5.8"/><path d="M4 4v5h5"/>',
  dice: '<rect x="4" y="4" width="16" height="16" rx="3"/><circle cx="8.5" cy="8.5" r="1.3" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  star: '<path d="M12 3l2.6 5.6 6.1.8-4.5 4.2 1.2 6-5.4-3-5.4 3 1.2-6L3.3 9.4l6.1-.8z"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  arrowLeft: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  eye: '<path d="M2.5 12Q12 4 21.5 12 12 20 2.5 12z"/><circle cx="12" cy="12" r="3"/>',
  spark: '<path d="M12 2v5M12 17v5M2 12h5M17 12h5M5 5l3.5 3.5M15.5 15.5 19 19M19 5l-3.5 3.5M8.5 15.5 5 19"/>',
  sliders: '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2" fill="currentColor"/><circle cx="15" cy="12" r="2" fill="currentColor"/><circle cx="7" cy="18" r="2" fill="currentColor"/>',
};

export function okIcon(name: string, cls = ''): string {
  const body = OK_ICONS[name] ?? OK_ICONS.star;
  return `<svg class="ok-ico${cls ? ` ${cls}` : ''}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;
}

// ---------------------------------------------------------------------------
// Rarity / family / category metadata
// ---------------------------------------------------------------------------

export const RARITY_ORDER: readonly RarityTier[] = [
  'common',
  'uncommon',
  'rare',
  'epic',
  'legendary',
  'unconstitutionally-powerful',
] as const;

export interface RarityMeta {
  label: string;
  short: string;
  color: string;
  blurb: string;
}

export const RARITY_META: Record<RarityTier, RarityMeta> = {
  common: { label: 'Common', short: 'COMMON', color: '#b9ab96', blurb: 'Does the job. Usually.' },
  uncommon: { label: 'Uncommon', short: 'UNCOMMON', color: '#77c27a', blurb: 'A cut above the bargain bin.' },
  rare: { label: 'Rare', short: 'RARE', color: '#58a8e6', blurb: 'The neighbours will file a complaint.' },
  epic: { label: 'Epic', short: 'EPIC', color: '#b678ee', blurb: 'Loud, proud and slightly illegal.' },
  legendary: { label: 'Legendary', short: 'LEGENDARY', color: '#f2b33d', blurb: 'Belongs in a museum. Or a skate park.' },
  'unconstitutionally-powerful': { label: 'Unconstitutionally Powerful', short: 'UNCONSTITUTIONAL', color: '#ff6257', blurb: 'The founding fathers would like a word.' },
};

export function rarityMeta(rarity: string | undefined | null): RarityMeta {
  return RARITY_META[rarity as RarityTier] ?? RARITY_META.common;
}

export function rarityLabel(rarity: string | undefined | null): string {
  return rarityMeta(rarity).label;
}

export function rarityRank(rarity: string | undefined | null): number {
  const idx = RARITY_ORDER.indexOf(rarity as RarityTier);
  return idx < 0 ? 0 : idx;
}

export const FAMILY_ORDER: readonly WeaponFamilyId[] = [
  'sidearms',
  'rapid',
  'scatter',
  'pulse',
  'precision',
  'heavy',
  'elemental',
  'experimental',
  'legendary',
] as const;

export const FAMILY_META: Record<WeaponFamilyId, { label: string; short: string; blurb: string }> = {
  sidearms: { label: 'Sidearms', short: 'SIDEARM', blurb: 'Small, sassy, dependable.' },
  rapid: { label: 'Rapid Fire', short: 'RAPID', blurb: 'Why fire one when forty will do?' },
  scatter: { label: 'Scatter', short: 'SCATTER', blurb: 'Precision through sheer volume.' },
  pulse: { label: 'Pulse', short: 'PULSE', blurb: 'Science-flavored light show.' },
  precision: { label: 'Precision', short: 'PRECISION', blurb: 'One shot, one strongly worded memo.' },
  heavy: { label: 'Heavy Ordnance', short: 'HEAVY', blurb: 'Subtlety is for other people.' },
  elemental: { label: 'Elemental', short: 'ELEMENTAL', blurb: 'Weapons with opinions about temperature.' },
  experimental: { label: 'Experimental', short: 'EXPERIMENTAL', blurb: 'The lab says do not lick it.' },
  legendary: { label: 'Legendary', short: 'LEGENDARY', blurb: 'Founding-father approved.' },
};

export function familyMeta(family: string | undefined | null): { label: string; short: string; blurb: string } {
  return FAMILY_META[family as WeaponFamilyId] ?? { label: String(family ?? 'Unknown'), short: String(family ?? 'UNKNOWN').toUpperCase(), blurb: '' };
}

export function familyLabel(family: string | undefined | null): string {
  return familyMeta(family).label;
}

export const ENERGY_CATEGORIES: readonly ComponentCategory[] = ['holo', 'core', 'power_cell', 'elemental', 'arcade_fx'] as const;
export const TRICK_CATEGORIES: readonly ComponentCategory[] = ['trick_amp', 'momentum', 'combo'] as const;
export const APPEARANCE_CATEGORIES: readonly ComponentCategory[] = ['housing', 'lighting', 'presentation', 'sound', 'color'] as const;
export const CHARM_CATEGORIES: readonly ComponentCategory[] = ['charm', 'decal'] as const;
export const ALL_COMPONENT_CATEGORIES: readonly ComponentCategory[] = [
  'holo',
  'core',
  'power_cell',
  'elemental',
  'arcade_fx',
  'trick_amp',
  'momentum',
  'combo',
  'housing',
  'decal',
  'charm',
  'lighting',
  'presentation',
  'sound',
  'color',
] as const;

export interface CategoryMeta {
  label: string;
  blurb: string;
  tab: WorkbenchTabId;
  icon: string;
}

export const CATEGORY_META: Record<ComponentCategory, CategoryMeta> = {
  holo: { label: 'Holo Sight', blurb: 'Projected reticles and smart-link optics that live in the air above your slide.', tab: 'energy', icon: 'holo' },
  core: { label: 'Core', blurb: 'The reactor heart. Changes how the whole launcher breathes, charges and hits.', tab: 'energy', icon: 'core' },
  power_cell: { label: 'Power Cell', blurb: 'Magazines, capacitors and questionable battery packs.', tab: 'energy', icon: 'energy' },
  elemental: { label: 'Elemental', blurb: 'Muzzle-mounted attitude adjusters: fire, ice, shock and other bad ideas.', tab: 'energy', icon: 'muzzle' },
  arcade_fx: { label: 'Arcade FX', blurb: 'Purely for the love of the game. Confetti, chimes and high-score energy.', tab: 'energy', icon: 'spark' },
  trick_amp: { label: 'Trick Amp', blurb: 'Land tricks, charge the weapon. Kickflips are now a reload button.', tab: 'tricks', icon: 'tricks' },
  momentum: { label: 'Momentum', blurb: 'Grinds, manuals and airtime top up your style energy and shield.', tab: 'tricks', icon: 'energy' },
  combo: { label: 'Combo Tech', blurb: 'Keeps long trick chains alive, slows the world and waves the flag.', tab: 'tricks', icon: 'star' },
  housing: { label: 'Housing', blurb: 'Physical shells, frames and fairings bolted onto the outside.', tab: 'appearance', icon: 'housing' },
  decal: { label: 'Decal', blurb: 'Paint-on graphics for the shell.', tab: 'stickers', icon: 'stickers' },
  charm: { label: 'Charm', blurb: 'Dangling lucky trinkets that jingle when you shred.', tab: 'charms', icon: 'charm' },
  lighting: { label: 'Lighting', blurb: 'LED strips, glow rails and reactive light rigs.', tab: 'appearance', icon: 'light' },
  presentation: { label: 'Presentation', blurb: 'How the weapon enters a room. Confetti budget included.', tab: 'appearance', icon: 'spark' },
  sound: { label: 'Sound Profile', blurb: 'The noise it makes. Neighbors are already typing a letter.', tab: 'appearance', icon: 'sliders' },
  color: { label: 'Color Lab', blurb: 'Preset color schemes and reactive finishes.', tab: 'appearance', icon: 'paint' },
};

export function categoryMeta(category: ComponentCategory): CategoryMeta {
  return CATEGORY_META[category] ?? { label: String(category), blurb: '', tab: 'customization', icon: 'customization' };
}

export function categoryLabel(category: ComponentCategory, peerLabels?: Partial<Record<string, unknown>> | null): string {
  const raw = peerLabels ? peerLabels[category] : null;
  let peer = '';
  if (typeof raw === 'string') peer = raw;
  else if (raw && typeof raw === 'object' && typeof (raw as { label?: unknown }).label === 'string') peer = (raw as { label: string }).label;
  return peer || categoryMeta(category).label;
}

export function categoryTab(category: ComponentCategory): WorkbenchTabId {
  return categoryMeta(category).tab;
}

// ---------------------------------------------------------------------------
// Small math / hashing utilities
// ---------------------------------------------------------------------------

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** FNV-1a 32-bit string hash. */
export function hashString(input: string): number {
  let hash = 0x811c9dc5;
  const text = String(input ?? '');
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** Deterministic mulberry32 PRNG. Returns floats in [0, 1). */
export function seededRandom(seed: number | string): () => number {
  let state = (typeof seed === 'string' ? hashString(seed) : Math.floor(seed)) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function trimNumber(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return '0';
  const fixed = value.toFixed(digits);
  if (!fixed.includes('.')) return fixed;
  return fixed.replace(/\.?0+$/, '') || '0';
}

/** Lighten (positive percent) or darken (negative percent) a hex colour. */
export function shadeHex(hex: string, percent: number): string {
  const norm = normalizeHex(hex) ?? '#808080';
  const num = parseInt(norm.slice(1), 16);
  const amt = Math.round(2.55 * percent);
  const r = clamp(((num >> 16) & 0xff) + amt, 0, 255);
  const g = clamp(((num >> 8) & 0xff) + amt, 0, 255);
  const b = clamp((num & 0xff) + amt, 0, 255);
  return `#${((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1)}`;
}

/** Normalise #rgb/#rrggbb to lowercase #rrggbb; returns null for invalid input. */
export function normalizeHex(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let hex = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{3}$/.test(hex)) {
    hex = `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`;
  }
  return /^#[0-9a-f]{6}$/.test(hex) ? hex : null;
}

// ---------------------------------------------------------------------------
// Deep clone / equality / undo history
// ---------------------------------------------------------------------------

export function cloneDeep<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      /* fall through to JSON clone */
    }
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null) return false;
  if (typeof a !== 'object') return Number.isNaN(a) && Number.isNaN(b);
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!deepEqual(a[i], b[i])) return false;
    return true;
  }
  const ao = a as Record<string, unknown>;
  const bo = b as Record<string, unknown>;
  const aKeys = Object.keys(ao).filter((k) => ao[k] !== undefined);
  const bKeys = Object.keys(bo).filter((k) => bo[k] !== undefined);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (!Object.prototype.hasOwnProperty.call(bo, key)) return false;
    if (!deepEqual(ao[key], bo[key])) return false;
  }
  return true;
}

export const UNDO_LIMIT = 40;

export interface UndoHistory<T> {
  /** Current snapshot (a defensive clone). */
  readonly current: T;
  /** Record a new snapshot; the previous current moves onto the undo stack. Returns false for no-op pushes. */
  push(next: T): boolean;
  undo(): T | null;
  redo(): T | null;
  canUndo(): boolean;
  canRedo(): boolean;
  undoDepth(): number;
  redoDepth(): number;
  reset(value: T): void;
  readonly limit: number;
}

/**
 * Snapshot-based undo/redo history. All snapshots are deep-cloned on the way
 * in and out so callers can freely mutate what they get back.
 */
export function createUndoHistory<T>(initial: T, limit: number = UNDO_LIMIT): UndoHistory<T> {
  const max = Math.max(1, Math.floor(Number.isFinite(limit) ? limit : UNDO_LIMIT));
  let present: T = cloneDeep(initial);
  const past: T[] = [];
  const future: T[] = [];

  return {
    get current(): T {
      return cloneDeep(present);
    },
    get limit(): number {
      return max;
    },
    push(next: T): boolean {
      const nextClone = cloneDeep(next);
      if (deepEqual(present, nextClone)) return false;
      past.push(present);
      while (past.length > max) past.shift();
      present = nextClone;
      future.length = 0;
      return true;
    },
    undo(): T | null {
      if (past.length === 0) return null;
      future.unshift(present);
      present = past.pop() as T;
      return cloneDeep(present);
    },
    redo(): T | null {
      if (future.length === 0) return null;
      past.push(present);
      while (past.length > max) past.shift();
      present = future.shift() as T;
      return cloneDeep(present);
    },
    canUndo(): boolean {
      return past.length > 0;
    },
    canRedo(): boolean {
      return future.length > 0;
    },
    undoDepth(): number {
      return past.length;
    },
    redoDepth(): number {
      return future.length;
    },
    reset(value: T): void {
      present = cloneDeep(value);
      past.length = 0;
      future.length = 0;
    },
  };
}

// ---------------------------------------------------------------------------
// Weapon name sanitisation
// ---------------------------------------------------------------------------

export const WEAPON_NAME_MAX = 28;
export const WEAPON_NAME_FALLBACK = 'Unnamed Ripper';

/**
 * Clean a user-entered weapon name: strip control characters and angle
 * brackets, collapse whitespace, trim to the limit and fall back when empty.
 */
export function sanitizeWeaponName(raw: unknown, fallback: string = WEAPON_NAME_FALLBACK, maxLength: number = WEAPON_NAME_MAX): string {
  const limit = Math.max(1, Math.floor(maxLength));
  const text = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .replace(/[<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const clipped = Array.from(text).slice(0, limit).join('').trim();
  if (clipped.length > 0) return clipped;
  const fb = Array.from(String(fallback ?? '').replace(/\s+/g, ' ').trim()).slice(0, limit).join('').trim();
  return fb || WEAPON_NAME_FALLBACK;
}

export function sanitizePresetName(raw: unknown, fallback: string = 'Untitled Banger', maxLength: number = 32): string {
  return sanitizeWeaponName(raw, fallback, maxLength);
}

// ---------------------------------------------------------------------------
// Stats formatting
// ---------------------------------------------------------------------------

export type StatKey = 'damage' | 'fireRate' | 'magazine' | 'reload' | 'spread' | 'range' | 'styleGain' | 'trickPower' | 'moveSpeed';

export interface StatRowDef {
  key: StatKey;
  label: string;
  blurb: string;
  /** True when a lower number is better (reload time, spread). */
  invert: boolean;
  /** Reference ceiling for the inspector bar. */
  barMax: number;
  extract(stats: WeaponStats): number;
  format(value: number): string;
}

export const STAT_ROWS: readonly StatRowDef[] = [
  { key: 'damage', label: 'Damage', blurb: 'How hard each round hits before anyone can complain.', invert: false, barMax: 160, extract: (s) => s.damage, format: (v) => trimNumber(v, 1) },
  { key: 'fireRate', label: 'Fire Rate', blurb: 'Rounds per minute. Higher means more noise per second.', invert: false, barMax: 900, extract: (s) => (s.fireInterval > 0 ? 60 / s.fireInterval : 600), format: (v) => `${Math.round(v)} rpm` },
  { key: 'magazine', label: 'Magazine', blurb: 'Shots before the awkward pause.', invert: false, barMax: 40, extract: (s) => s.magazineSize, format: (v) => trimNumber(v, 0) },
  { key: 'reload', label: 'Reload', blurb: 'Seconds spent fumbling. Lower is better.', invert: true, barMax: 4, extract: (s) => s.reloadTime, format: (v) => `${trimNumber(v, 2)}s` },
  { key: 'spread', label: 'Spread', blurb: 'Cone width in degrees. Lower means tighter groups.', invert: true, barMax: 16, extract: (s) => (s.spreadRad * 180) / Math.PI, format: (v) => `${trimNumber(v, 1)}\u00b0` },
  { key: 'range', label: 'Range', blurb: 'Metres before physics files a missing-person report.', invert: false, barMax: 80, extract: (s) => s.range, format: (v) => `${trimNumber(v, 0)}m` },
  { key: 'styleGain', label: 'Style Gain', blurb: 'Style energy earned per hit. Skate hard, shoot fancy.', invert: false, barMax: 20, extract: (s) => s.stylePerHit, format: (v) => trimNumber(v, 1) },
  { key: 'trickPower', label: 'Trick Power', blurb: 'Multiplier on trick score while this launcher is equipped.', invert: false, barMax: 2, extract: (s) => s.trickPowerMul, format: (v) => `\u00d7${trimNumber(v, 2)}` },
  { key: 'moveSpeed', label: 'Move Speed', blurb: 'Skating speed multiplier with the weapon out.', invert: false, barMax: 1.5, extract: (s) => s.moveSpeedMul, format: (v) => `\u00d7${trimNumber(v, 2)}` },
] as const;

export type DeltaTone = 'good' | 'bad' | 'neutral';
export type DeltaDirection = 'up' | 'down' | 'same';

export interface StatDelta {
  delta: number;
  pct: number | null;
  text: string;
  direction: DeltaDirection;
  tone: DeltaTone;
}

export interface StatDeltaOptions {
  /** 'percent' (default) shows relative change, 'flat' shows the raw difference. */
  mode?: 'percent' | 'flat';
  digits?: number;
  invert?: boolean;
  tolerance?: number;
}

/**
 * Format the difference between a live value and its base value, with
 * good/bad colouring (invert=true for stats where lower is better).
 */
export function formatStatDelta(current: number, base: number, opts: StatDeltaOptions = {}): StatDelta {
  const cur = Number.isFinite(current) ? current : 0;
  const ref = Number.isFinite(base) ? base : 0;
  const mode = opts.mode ?? 'percent';
  const delta = cur - ref;
  const eps = opts.tolerance ?? 1e-6;
  const pctRaw = ref !== 0 ? (delta / Math.abs(ref)) * 100 : null;

  if (Math.abs(delta) <= eps) {
    return { delta: 0, pct: pctRaw === null ? null : 0, text: '\u00b10', direction: 'same', tone: 'neutral' };
  }

  const direction: DeltaDirection = delta > 0 ? 'up' : 'down';
  const tone: DeltaTone = opts.invert ? (direction === 'up' ? 'bad' : 'good') : direction === 'up' ? 'good' : 'bad';
  const sign = delta > 0 ? '+' : '-';

  let text: string;
  if (mode === 'percent' && pctRaw !== null) {
    const digits = opts.digits ?? 0;
    const pct = Math.abs(pctRaw);
    const shown = digits <= 0 ? Math.max(1, Math.round(pct)) : Number(pct.toFixed(digits));
    text = `${sign}${digits <= 0 ? shown : shown.toFixed(digits)}%`;
  } else {
    const digits = opts.digits ?? 2;
    text = `${sign}${trimNumber(Math.abs(delta), digits)}`;
  }
  return { delta, pct: pctRaw, text, direction, tone };
}

// ---------------------------------------------------------------------------
// Unlock hints / collection progress / arsenal filtering
// ---------------------------------------------------------------------------

export function unlockHint(req: UnlockRequirement | null | undefined): string {
  if (!req) return 'Standard issue.';
  if (req.description && req.description.trim()) return req.description.trim();
  switch (req.type) {
    case 'default':
      return 'Standard issue.';
    case 'level':
      return `Reach Skate Level ${req.level ?? '?'}.`;
    case 'mission':
      return `Complete mission ${req.missionId ?? '???'}.`;
    case 'boss':
      return `Defeat ${req.bossId ?? 'the boss'}.`;
    case 'challenge':
      return `Clear challenge ${req.challengeId ?? '???'}.`;
    case 'currency':
      return `Buy it for $${req.cost ?? '???'}.`;
    case 'style-rank':
      return 'Climb the style ranks.';
    case 'collection':
      return 'Collect the rest of the set.';
    default:
      return 'Keep shredding to unlock.';
  }
}

export function collectUnlockedWeaponIds(
  weapons: readonly WeaponDefinition[],
  opts: { unlockedWeapons?: readonly string[] | null; progressionOwned?: readonly string[] | null } = {},
): Set<string> {
  const set = new Set<string>();
  const known = new Set<string>();
  for (const w of weapons) {
    known.add(w.id);
    if (w.unlock && w.unlock.type === 'default') set.add(w.id);
  }
  for (const id of opts.unlockedWeapons ?? []) if (known.has(id)) set.add(id);
  for (const id of opts.progressionOwned ?? []) if (known.has(id)) set.add(id);
  return set;
}

export function collectUnlockedComponentIds(
  components: readonly ComponentDefinition[],
  opts: { unlockedComponents?: readonly string[] | null; progressionOwned?: readonly string[] | null } = {},
): Set<string> {
  const set = new Set<string>();
  const known = new Set<string>();
  for (const c of components) {
    known.add(c.id);
    if (c.unlock && c.unlock.type === 'default') set.add(c.id);
  }
  for (const id of opts.unlockedComponents ?? []) if (known.has(id)) set.add(id);
  for (const id of opts.progressionOwned ?? []) if (known.has(id)) set.add(id);
  return set;
}

export type OwnershipFilter = 'all' | 'owned' | 'locked';

/**
 * Filter the arsenal by free-text query, family, rarity and ownership.
 * `ownedIds` supplies ownership; when it is null every weapon counts as locked
 * (useful for "locked preview" filters before progression loads).
 */
export function filterArsenal(
  weapons: readonly WeaponDefinition[],
  query = '',
  family: WeaponFamilyId | 'all' = 'all',
  rarity: RarityTier | 'all' = 'all',
  ownedIds: Iterable<string> | null = null,
  ownership: OwnershipFilter = 'all',
): WeaponDefinition[] {
  const owned = ownedIds === null ? null : new Set<string>(ownedIds);
  const tokens = String(query ?? '')
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);

  return weapons.filter((w) => {
    if (family !== 'all' && w.family !== family) return false;
    if (rarity !== 'all' && w.rarity !== rarity) return false;
    if (ownership !== 'all') {
      const isOwned = owned !== null && owned.has(w.id);
      if (ownership === 'owned' && !isOwned) return false;
      if (ownership === 'locked' && isOwned) return false;
    }
    if (tokens.length > 0) {
      const haystack = `${w.name} ${w.id} ${w.family} ${familyLabel(w.family)} ${w.rarity} ${rarityLabel(w.rarity)} ${w.tagline ?? ''} ${w.description ?? ''} ${w.special ?? ''}`.toLowerCase();
      for (const token of tokens) if (!haystack.includes(token)) return false;
    }
    return true;
  });
}

export function groupWeaponsByFamily(weapons: readonly WeaponDefinition[]): { family: WeaponFamilyId; label: string; weapons: WeaponDefinition[] }[] {
  const out: { family: WeaponFamilyId; label: string; weapons: WeaponDefinition[] }[] = [];
  for (const fam of FAMILY_ORDER) {
    const list = weapons.filter((w) => w.family === fam);
    if (list.length) out.push({ family: fam, label: familyLabel(fam), weapons: list });
  }
  for (const w of weapons) {
    if (!FAMILY_ORDER.includes(w.family)) {
      const existing = out.find((g) => g.family === w.family);
      if (existing) existing.weapons.push(w);
      else out.push({ family: w.family, label: familyLabel(w.family), weapons: [w] });
    }
  }
  return out;
}

export interface RarityBreakdown {
  rarity: RarityTier;
  weaponsOwned: number;
  weaponsTotal: number;
  componentsOwned: number;
  componentsTotal: number;
}

export interface CollectionProgress {
  weapons: { owned: number; total: number; pct: number };
  components: { owned: number; total: number; pct: number };
  byRarity: RarityBreakdown[];
  missingLegendaries: { weapons: WeaponDefinition[]; components: ComponentDefinition[] };
}

function pctOf(owned: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round(clamp((owned / total) * 100, 0, 100));
}

export function computeCollectionProgress(
  weapons: readonly WeaponDefinition[],
  components: readonly ComponentDefinition[],
  ownedWeaponIds: Iterable<string>,
  ownedComponentIds: Iterable<string>,
): CollectionProgress {
  const ow = new Set<string>(ownedWeaponIds);
  const oc = new Set<string>(ownedComponentIds);
  const wOwned = weapons.filter((w) => ow.has(w.id));
  const cOwned = components.filter((c) => oc.has(c.id));
  const byRarity: RarityBreakdown[] = RARITY_ORDER.map((rarity) => {
    const ws = weapons.filter((w) => w.rarity === rarity);
    const cs = components.filter((c) => c.rarity === rarity);
    return {
      rarity,
      weaponsOwned: ws.filter((w) => ow.has(w.id)).length,
      weaponsTotal: ws.length,
      componentsOwned: cs.filter((c) => oc.has(c.id)).length,
      componentsTotal: cs.length,
    };
  });
  const bigRarities: RarityTier[] = ['legendary', 'unconstitutionally-powerful'];
  return {
    weapons: { owned: wOwned.length, total: weapons.length, pct: pctOf(wOwned.length, weapons.length) },
    components: { owned: cOwned.length, total: components.length, pct: pctOf(cOwned.length, components.length) },
    byRarity,
    missingLegendaries: {
      weapons: weapons.filter((w) => bigRarities.includes(w.rarity) && !ow.has(w.id)),
      components: components.filter((c) => bigRarities.includes(c.rarity) && !oc.has(c.id)),
    },
  };
}

// ---------------------------------------------------------------------------
// Hotspots
// ---------------------------------------------------------------------------

export type HotspotId = 'holo' | 'core' | 'muzzle' | 'housing' | 'light' | 'charm' | 'sticker';

export interface HotspotDescriptor {
  id: HotspotId;
  category: ComponentCategory;
  label: string;
  shortLabel: string;
  hint: string;
  tab: WorkbenchTabId;
  icon: string;
  /** Normalised model-space anchor in [-1, 1] on each axis (+Y = up, +Z = toward the camera). */
  position: { x: number; y: number; z: number };
  /** Normalised viewport placement for the 2D fallback (percent, 0..100). */
  screen: { x: number; y: number };
  /** Raycast sphere radius in normalised model units. */
  radius: number;
}

interface HotspotSpec {
  id: HotspotId;
  category: ComponentCategory;
  label: string;
  shortLabel: string;
  tab: WorkbenchTabId;
  hint: string;
  icon: string;
  base: { x: number; y: number; z: number };
}

export const HOTSPOT_SPECS: readonly HotspotSpec[] = [
  { id: 'holo', category: 'holo', label: 'Holo Sight', shortLabel: 'Holo', tab: 'energy', icon: 'holo', hint: 'Aim here for projected reticles and smart-link optics.', base: { x: -0.34, y: 0.52, z: 0.14 } },
  { id: 'core', category: 'core', label: 'Reactor Core', shortLabel: 'Core', tab: 'energy', icon: 'core', hint: 'The pulsing heart of the launcher. Swap it and feel the difference.', base: { x: 0.04, y: 0.06, z: 0.1 } },
  { id: 'muzzle', category: 'elemental', label: 'Muzzle Module', shortLabel: 'Muzzle', tab: 'energy', icon: 'muzzle', hint: 'Where attitude comes out. Elemental and arcade muzzle gear.', base: { x: 0.88, y: 0.12, z: 0.0 } },
  { id: 'housing', category: 'housing', label: 'Housing Shell', shortLabel: 'Shell', tab: 'appearance', icon: 'housing', hint: 'Shells, frames and fairings. Mostly cosmetic, entirely cool.', base: { x: -0.62, y: -0.14, z: 0.24 } },
  { id: 'light', category: 'lighting', label: 'Lighting Rig', shortLabel: 'Light', tab: 'appearance', icon: 'light', hint: 'LED strips, glow rails and reactive light shows.', base: { x: -0.26, y: -0.36, z: 0.34 } },
  { id: 'charm', category: 'charm', label: 'Charm Mount', shortLabel: 'Charm', tab: 'charms', icon: 'charm', hint: 'Dangling lucky trinkets. Jingle responsibly.', base: { x: 0.3, y: -0.56, z: 0.22 } },
  { id: 'sticker', category: 'decal', label: 'Sticker Anchor', shortLabel: 'Sticker', tab: 'stickers', icon: 'sticker', hint: 'Slap a die-cut banger right here. Up to twelve.', base: { x: 0.36, y: 0.46, z: 0.5 } },
] as const;

/**
 * Deterministic interactive hotspots for a weapon. Same weapon id always
 * yields the same anchors; different weapons get a small seeded jitter so
 * each model feels individually mapped.
 */
export function computeHotspots(weaponId: string): HotspotDescriptor[] {
  const id = String(weaponId ?? 'unknown');
  return HOTSPOT_SPECS.map((spec) => {
    const rand = seededRandom(`${id}:${spec.id}`);
    const jx = (rand() - 0.5) * 0.16;
    const jy = (rand() - 0.5) * 0.12;
    const jz = (rand() - 0.5) * 0.14;
    const x = clamp(spec.base.x + jx, -0.96, 0.96);
    const y = clamp(spec.base.y + jy, -0.92, 0.92);
    const z = clamp(spec.base.z + jz, -0.9, 0.9);
    const round3 = (n: number) => Math.round(n * 1000) / 1000;
    return {
      id: spec.id,
      category: spec.category,
      label: spec.label,
      shortLabel: spec.shortLabel,
      hint: spec.hint,
      tab: spec.tab,
      icon: spec.icon,
      position: { x: round3(x), y: round3(y), z: round3(z) },
      screen: { x: Math.round(clamp(50 + x * 27, 8, 92)), y: Math.round(clamp(48 - y * 22 + z * 4, 8, 92)) },
      radius: round3(0.15 + rand() * 0.05),
    };
  });
}

// ---------------------------------------------------------------------------
// Component effects -> readable boost / tradeoff chips
// ---------------------------------------------------------------------------

function signedPct(mul: number): string {
  const pct = Math.round((mul - 1) * 100);
  return `${pct > 0 ? '+' : ''}${pct}%`;
}

export interface EffectSummary {
  boosts: string[];
  tradeoffs: string[];
  notes: string[];
}

/** Human-readable lines for component effects, split into boosts and tradeoffs. */
export function describeComponentEffects(effects: ComponentEffects | null | undefined): EffectSummary {
  const boosts: string[] = [];
  const tradeoffs: string[] = [];
  const notes: string[] = [];
  if (!effects) return { boosts, tradeoffs, notes };

  const mul = (value: number | undefined, label: string, higherIsBetter = true) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value - 1) < 0.0005) return;
    const better = higherIsBetter ? value > 1 : value < 1;
    (better ? boosts : tradeoffs).push(`${signedPct(value)} ${label}`);
  };
  const add = (value: number | undefined, label: string, unit = '') => {
    if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) < 0.0005) return;
    const text = `${value > 0 ? '+' : ''}${trimNumber(value, 2)}${unit ? ` ${unit}` : ''} ${label}`.trim();
    (value > 0 ? boosts : tradeoffs).push(text);
  };

  mul(effects.damageMul, 'damage');
  mul(effects.fireRateMul, 'fire rate');
  add(effects.magazineAdd, 'magazine', 'rounds');
  mul(effects.reloadMul, 'reload time', false);
  mul(effects.spreadMul, 'spread', false);
  mul(effects.rangeMul, 'range');
  mul(effects.projectileSpeedMul, 'muzzle velocity');
  add(effects.pelletAdd, 'pellets');
  add(effects.pierceAdd, 'pierce');
  add(effects.splashRadiusAdd, 'splash radius', 'm');
  mul(effects.splashDamageMul, 'splash damage');
  mul(effects.critMul, 'crit damage');
  mul(effects.knockbackMul, 'knockback');
  if (effects.element && effects.element !== 'none') {
    boosts.push(`Element: ${effects.element.charAt(0).toUpperCase()}${effects.element.slice(1)}`);
  }
  add(effects.elementDamage, 'elemental damage');
  mul(effects.styleGainMul, 'style gain');
  mul(effects.xpMul, 'XP gain');
  mul(effects.scoreMul, 'score');
  add(effects.kickflipCharge, 'kickflip charge');
  add(effects.grindEnergyPerSec, 'grind energy/sec');
  add(effects.manualPowerupExtend, 'manual window', 's');
  add(effects.airtimeEnergyBonus, 'airtime energy');
  add(effects.perfectLandingShield, 'perfect-landing shield');
  add(effects.comboGuard, 'combo guard');
  add(effects.slowMoOnChain, 'slow-mo on chain', 's');
  add(effects.slowMoPower, 'slow-mo power');
  add(effects.patrioticTier, 'patriotism tier');
  mul(effects.moveSpeedMul, 'move speed');
  mul(effects.trickPowerMul, 'trick power');
  if (effects.special) notes.push(`Special rule: ${effects.special}`);
  if (effects.cosmetic?.pattern) notes.push(`Pattern: ${effects.cosmetic.pattern}`);
  if (effects.cosmetic?.charm) notes.push(`Charm: ${effects.cosmetic.charm}`);
  if (effects.cosmetic?.decal) notes.push(`Decal: ${effects.cosmetic.decal}`);
  if (effects.cosmetic?.soundProfile) notes.push(`Sound: ${effects.cosmetic.soundProfile}`);
  if (effects.cosmetic?.presentation) notes.push(`Presentation: ${effects.cosmetic.presentation}`);
  if (effects.cosmetic?.glowColor) notes.push(`Glow: ${effects.cosmetic.glowColor}`);
  if (typeof effects.cosmetic?.emissivePulse === 'number' && effects.cosmetic.emissivePulse > 0) {
    notes.push(`Emissive pulse: ${trimNumber(effects.cosmetic.emissivePulse, 2)}`);
  }
  for (const note of effects.notes ?? []) if (note) notes.push(String(note));

  return { boosts, tradeoffs, notes };
}

// ---------------------------------------------------------------------------
// Paint booth catalogs
// ---------------------------------------------------------------------------

export interface PaintSwatch {
  name: string;
  hex: string;
  tag?: string;
}

export const PAINT_SWATCHES: readonly PaintSwatch[] = [
  { name: 'Grip Black', hex: '#1b1716', tag: 'classic' },
  { name: 'Faded Cream', hex: '#f4ead8', tag: 'classic' },
  { name: 'Marisol Marigold', hex: '#f2b33d', tag: 'classic' },
  { name: 'Boardwalk Coral', hex: '#e5613f', tag: 'classic' },
  { name: 'Bay Teal', hex: '#1f8a8c', tag: 'classic' },
  { name: 'Hot Wax Pink', hex: '#e3437a', tag: 'classic' },
  { name: 'Acid Grip Lime', hex: '#b9d44a', tag: 'classic' },
  { name: 'Harbor Sky', hex: '#6fb3c4', tag: 'classic' },
  { name: 'Midnight Navy', hex: '#1e2a44' },
  { name: 'Cannon Chrome', hex: '#c9ccd1' },
  { name: 'Rust Belt', hex: '#a8412f' },
  { name: 'Mustard Gas', hex: '#d79a1e' },
  { name: 'Mint Grip', hex: '#86e0c0' },
  { name: 'Grape Soda', hex: '#6c4bd8' },
  { name: 'Bubblegum', hex: '#ff8fb3' },
  { name: 'Eagle White', hex: '#fbf7ee' },
  { name: 'Toxic Sludge', hex: '#7ee03a' },
  { name: 'Laser Cyan', hex: '#3be8ff', tag: 'neon' },
  { name: 'Inferno Orange', hex: '#ff7a1a', tag: 'neon' },
  { name: 'Ultraviolet', hex: '#a35bff', tag: 'neon' },
  { name: 'Nuclear Yellow', hex: '#fff04a', tag: 'neon' },
  { name: 'Deep Space', hex: '#32264f' },
  { name: 'Old Penny', hex: '#b06a3b' },
  { name: 'Pure Static', hex: '#e9e4d8' },
] as const;

export type PaintRegion = 'primary' | 'secondary' | 'accent' | 'emissive';

export const PAINT_REGIONS: readonly { id: PaintRegion; label: string; blurb: string }[] = [
  { id: 'primary', label: 'Primary', blurb: 'The big slabs: barrel, body, receiver.' },
  { id: 'secondary', label: 'Secondary', blurb: 'Grips, stocks, under-barrel bits.' },
  { id: 'accent', label: 'Accent', blurb: 'Stripes, trims and "look at me" details.' },
  { id: 'emissive', label: 'Emissive', blurb: 'Glowing bits. Bright colors glow best.' },
] as const;

export const FINISH_IDS: readonly PaintFinish[] = ['matte', 'metallic', 'pearlescent', 'chrome', 'carbon', 'neon'] as const;

export interface FinishOption {
  id: PaintFinish;
  label: string;
  blurb: string;
}

export const FINISH_OPTIONS: readonly FinishOption[] = [
  { id: 'matte', label: 'Matte', blurb: 'Chalky, no-nonsense, zero reflections. Like a fresh sheet of grip.' },
  { id: 'metallic', label: 'Metallic', blurb: 'Flake-heavy shop-floor shine. Smells faintly of pennies.' },
  { id: 'pearlescent', label: 'Pearlescent', blurb: 'Changes mood with the light. Fancy.' },
  { id: 'chrome', label: 'Chrome', blurb: 'Mirror polish. You can see your regrets in it.' },
  { id: 'carbon', label: 'Carbon Weave', blurb: 'Weight-saving weave. Mostly for bragging.' },
  { id: 'neon', label: 'Neon Glow', blurb: 'Cranked-up glow with a permanent "open late" vibe.' },
] as const;

export const PATTERN_IDS: readonly PaintPattern[] = ['none', 'stripes', 'stars', 'camo', 'eagle', 'flames', 'halftone', 'grid', 'lightning'] as const;

export interface PatternOption {
  id: PaintPattern;
  label: string;
  blurb: string;
}

export const PATTERN_OPTIONS: readonly PatternOption[] = [
  { id: 'none', label: 'Clean Slate', blurb: 'No pattern. Let the finish do the talking.' },
  { id: 'stripes', label: 'Racing Stripes', blurb: 'Go-faster bands, mathematically proven to add at least 2 horsepower.' },
  { id: 'stars', label: 'Star Spangled', blurb: 'Scattered stars for that "burst into a garage sale" look.' },
  { id: 'camo', label: 'Couch Camo', blurb: 'Blobs. Technically concealment if you stand very still.' },
  { id: 'eagle', label: 'Freedom Eagle', blurb: 'A majestic bird of prey, wings wide, judgment looming.' },
  { id: 'flames', label: 'Parking Lot Flames', blurb: 'Old-school fire licks. Adds zero speed, adds all the attitude.' },
  { id: 'halftone', label: 'Comic Halftone', blurb: 'Print-dot texture straight out of a skate zine.' },
  { id: 'grid', label: 'Synth Grid', blurb: 'Retro-future wireframe vibes. Very neon, very 1984.' },
  { id: 'lightning', label: 'Lightning Bolts', blurb: 'Zig-zag electricity. Static cling for the soul.' },
] as const;

export function finishLabel(id: string): string {
  return FINISH_OPTIONS.find((f) => f.id === id)?.label ?? String(id);
}

export function patternLabel(id: string): string {
  return PATTERN_OPTIONS.find((p) => p.id === id)?.label ?? String(id);
}

export interface PaintBundle {
  id: string;
  name: string;
  blurb: string;
  primary: string;
  secondary: string;
  accent: string;
  emissive: string;
  finish: PaintFinish;
  pattern: PaintPattern;
}

export const COLOR_SCHEME_PRESETS: readonly PaintBundle[] = [
  { id: 'marisol-sunset', name: 'Marisol Sunset', blurb: 'Coral, marigold and a teal chaser.', primary: '#e5613f', secondary: '#f2b33d', accent: '#1f8a8c', emissive: '#ffd166', finish: 'metallic', pattern: 'stripes' },
  { id: 'baywatch-bruiser', name: 'Baywatch Bruiser', blurb: 'Lifeguard teal with a loud pink whistle.', primary: '#1f8a8c', secondary: '#f4ead8', accent: '#e3437a', emissive: '#3be8ff', finish: 'pearlescent', pattern: 'halftone' },
  { id: 'liberty-or-death', name: 'Liberty Or Death', blurb: 'Navy, eagle white and a chrome-dome finish.', primary: '#1e2a44', secondary: '#fbf7ee', accent: '#c4452b', emissive: '#ffd166', finish: 'chrome', pattern: 'stars' },
  { id: 'asphalt-biter', name: 'Asphalt Biter', blurb: 'Street-sweeper dark with acid-lime teeth.', primary: '#26221f', secondary: '#e9e4d8', accent: '#b9d44a', emissive: '#b9d44a', finish: 'matte', pattern: 'camo' },
  { id: 'mall-goth', name: 'Mall Goth', blurb: 'Purple, mint and a lightning bolt from Hot Topic.', primary: '#2a1e3f', secondary: '#b06ce8', accent: '#86e0c0', emissive: '#ff5ad1', finish: 'pearlescent', pattern: 'lightning' },
  { id: 'golden-hour', name: 'Golden Hour Hooligan', blurb: 'All the warmth of 7pm on the boardwalk.', primary: '#f2b33d', secondary: '#e5613f', accent: '#f4ead8', emissive: '#ffe29a', finish: 'metallic', pattern: 'flames' },
  { id: 'carbon-copy', name: 'Carbon Copy', blurb: 'Stealth weave with a single pink exclamation mark.', primary: '#1b1c1e', secondary: '#4a4f57', accent: '#e3437a', emissive: '#ff5ad1', finish: 'carbon', pattern: 'grid' },
  { id: 'static-kid', name: 'Static Kid', blurb: 'Cream TV glow and a neon blue screen burn.', primary: '#e9e4d8', secondary: '#6fb3c4', accent: '#ff7a1a', emissive: '#3be8ff', finish: 'neon', pattern: 'grid' },
] as const;

export function applyPaintBundle(paint: PaintConfig, bundle: PaintBundle): PaintConfig {
  return {
    ...paint,
    primary: bundle.primary,
    secondary: bundle.secondary,
    accent: bundle.accent,
    emissive: bundle.emissive,
    finish: bundle.finish,
    pattern: bundle.pattern,
  };
}

// ---------------------------------------------------------------------------
// SVG art helpers: patterns, stickers, charms, decals
// ---------------------------------------------------------------------------

export function starPoints(cx: number, cy: number, outer: number, inner: number, points = 5): string {
  const pts: string[] = [];
  const step = Math.PI / points;
  const start = -Math.PI / 2;
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? outer : inner;
    const angle = start + i * step;
    pts.push(`${(cx + Math.cos(angle) * r).toFixed(2)},${(cy + Math.sin(angle) * r).toFixed(2)}`);
  }
  return pts.join(' ');
}

/** Procedural preview tile for a paint pattern (pure SVG string, no external assets). */
export function patternSvg(pattern: PaintPattern, palette: Partial<Pick<PaintConfig, 'primary' | 'secondary' | 'accent' | 'emissive'>> = {}): string {
  const p = normalizeHex(palette.primary) ?? '#e5613f';
  const s = normalizeHex(palette.secondary) ?? '#f2b33d';
  const a = normalizeHex(palette.accent) ?? '#1f8a8c';
  const e = normalizeHex(palette.emissive) ?? '#ffd166';
  const ink = '#17120f';
  const parts: string[] = [];
  parts.push(`<rect width="160" height="100" fill="${p}"/>`);
  parts.push('<path d="M0 100 L160 0 L160 100 Z" fill="#000" opacity="0.14"/>');

  switch (pattern) {
    case 'stripes': {
      const cols = [s, a, e, s, a];
      for (let i = 0; i < 5; i++) {
        const x = -48 + i * 40;
        parts.push(`<path d="M${x} 100 L${x + 16} 100 L${x + 76} 0 L${x + 60} 0 Z" fill="${cols[i % cols.length]}" opacity="0.92"/>`);
      }
      break;
    }
    case 'stars': {
      const stars: [number, number, number, string][] = [
        [22, 24, 13, s], [52, 62, 9, e], [82, 28, 15, a], [112, 68, 11, s], [140, 30, 10, e], [136, 82, 6, s], [14, 76, 7, a], [68, 86, 5, e],
      ];
      for (const [x, y, r, col] of stars) {
        parts.push(`<polygon points="${starPoints(x, y, r, r * 0.44)}" fill="${col}" stroke="${ink}" stroke-width="1.6" stroke-linejoin="round" opacity="0.95"/>`);
      }
      break;
    }
    case 'camo': {
      const blobs: [number, number, number, number, string][] = [
        [18, 18, 34, 20, s], [70, 40, 42, 24, a], [132, 20, 36, 22, shadeHex(p, -34)], [30, 82, 40, 22, shadeHex(p, -30)],
        [104, 84, 46, 20, s], [140, 60, 24, 18, a], [58, 8, 26, 12, shadeHex(p, 18)],
      ];
      for (const [x, y, rx, ry, col] of blobs) parts.push(`<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${col}" opacity="0.95"/>`);
      break;
    }
    case 'eagle': {
      parts.push(`<circle cx="80" cy="50" r="34" fill="${a}" opacity="0.4"/>`);
      parts.push(`<path d="M80 20 L88 33 L118 16 L134 25 L113 46 L142 42 L128 62 L104 59 L96 84 L88 71 L80 88 L72 71 L64 84 L56 59 L32 62 L18 42 L47 46 L26 25 L42 16 L72 33 Z" fill="${s}" stroke="${ink}" stroke-width="2.6" stroke-linejoin="round"/>`);
      parts.push(`<circle cx="80" cy="30" r="7" fill="${e}" stroke="${ink}" stroke-width="2"/><path d="M86 29 L97 33 L86 36 Z" fill="${e}" stroke="${ink}" stroke-width="1.8" stroke-linejoin="round"/>`);
      break;
    }
    case 'flames': {
      const heights = [56, 74, 60, 86, 64, 78, 58];
      const cols = [s, e, a, s, e, a, s];
      for (let i = 0; i < heights.length; i++) {
        const x = i * 24 - 6;
        const h = heights[i];
        const col = cols[i];
        parts.push(`<path d="M${x} 100 C${x - 4} ${100 - h * 0.35} ${x + 6} ${100 - h * 0.55} ${x + 14} ${100 - h} C${x + 15} ${100 - h * 0.62} ${x + 23} ${100 - h * 0.55} ${x + 21} 74 C${x + 27} 82 ${x + 28} 92 ${x + 28} 100 Z" fill="${col}" stroke="${ink}" stroke-width="2" stroke-linejoin="round" opacity="0.94"/>`);
      }
      break;
    }
    case 'halftone': {
      for (let y = 8; y < 104; y += 12) {
        for (let x = 8; x < 164; x += 12) {
          const r = 1.1 + (x / 160) * 3.4;
          parts.push(`<circle cx="${x}" cy="${y}" r="${r.toFixed(2)}" fill="${s}" opacity="0.82"/>`);
        }
      }
      for (let y = 14; y < 104; y += 24) {
        for (let x = 14; x < 164; x += 24) parts.push(`<circle cx="${x}" cy="${y}" r="2.2" fill="${e}" opacity="0.85"/>`);
      }
      break;
    }
    case 'grid': {
      for (let x = 0; x <= 160; x += 20) parts.push(`<line x1="${x}" y1="0" x2="${x}" y2="100" stroke="${a}" stroke-width="1.8" opacity="0.75"/>`);
      for (let y = 0; y <= 100; y += 20) parts.push(`<line x1="0" y1="${y}" x2="160" y2="${y}" stroke="${a}" stroke-width="1.8" opacity="0.75"/>`);
      const cols = [e, s, e, s];
      [[20, 20], [60, 40], [100, 20], [140, 60], [40, 80], [120, 80]].forEach(([x, y], i) => {
        parts.push(`<rect x="${x - 5}" y="${y - 5}" width="10" height="10" fill="${cols[i % cols.length]}"/>`);
      });
      break;
    }
    case 'lightning': {
      parts.push(`<path d="M30 0 L78 0 L56 34 L86 34 L30 100 L46 52 L12 52 Z" fill="${e}" stroke="${ink}" stroke-width="2.6" stroke-linejoin="round"/>`);
      parts.push(`<path d="M104 0 L138 0 L122 28 L146 28 L104 86 L114 48 L90 48 Z" fill="${s}" stroke="${ink}" stroke-width="2.2" stroke-linejoin="round" opacity="0.95"/>`);
      parts.push(`<path d="M8 8 L20 14 L12 24 L24 30" fill="none" stroke="${a}" stroke-width="2.4" stroke-linecap="round"/>`);
      break;
    }
    case 'none':
    default:
      parts.push(`<path d="M8 84 C40 70 64 88 92 72 C116 58 134 68 152 56" fill="none" stroke="${e}" stroke-width="3" stroke-linecap="round" opacity="0.35"/>`);
      break;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 100" preserveAspectRatio="none" class="ok-pattern-svg" aria-hidden="true" focusable="false">${parts.join('')}</svg>`;
}

export type EmblemKind =
  | 'bolt'
  | 'star'
  | 'eagle'
  | 'hotdog'
  | 'bell'
  | 'cassette'
  | 'guitar'
  | 'skull'
  | 'flame'
  | 'tape'
  | 'pizza'
  | 'crown'
  | 'eye'
  | 'rocket'
  | 'torch'
  | 'wheel'
  | 'dice'
  | 'sendit';

const INK = '#17120f';

/** Original vector emblems drawn in a 64x64 box. Pure string output. */
export function emblemArt(kind: EmblemKind | string, color: string, accent: string): string {
  const c = normalizeHex(color) ?? '#f2b33d';
  const a = normalizeHex(accent) ?? '#1f8a8c';
  const st = `stroke="${INK}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"`;
  switch (kind) {
    case 'bolt':
      return `<polygon points="37,4 13,36 28,36 21,60 51,25 35,25 43,4" fill="${c}" ${st}/>`;
    case 'star':
      return `<polygon points="${starPoints(32, 33, 27, 11.5)}" fill="${c}" ${st}/><circle cx="32" cy="33" r="4" fill="${a}"/>`;
    case 'eagle':
      return `<path d="M32 12 L38 21 L53 10 L60 17 L48 30 L62 27 L54 40 L43 37 L38 55 L32 45 L26 55 L21 37 L10 40 L2 27 L16 30 L4 17 L11 10 L26 21 Z" fill="${c}" ${st}/><circle cx="32" cy="21" r="4.5" fill="${a}" ${st}/>`;
    case 'hotdog':
      return `<rect x="4" y="20" width="56" height="26" rx="13" fill="${a}" ${st}/><rect x="8" y="26" width="48" height="14" rx="7" fill="${c}" ${st}/><path d="M13 33 Q17 27 21 33 T29 33 T37 33 T45 33 T51 33" fill="none" stroke="#fff04a" stroke-width="3.2" stroke-linecap="round"/>`;
    case 'bell':
      return `<circle cx="32" cy="10" r="4" fill="${c}" ${st}/><path d="M13 47 C18 41 16 25 32 22 C48 25 46 41 51 47 Z" fill="${c}" ${st}/><path d="M20 37 H44" stroke="${INK}" stroke-width="2"/><path d="M34 43 L30 49 L35 52 L31 57" fill="none" stroke="${INK}" stroke-width="2.4"/><circle cx="32" cy="52" r="4" fill="${a}" ${st}/>`;
    case 'cassette':
      return `<rect x="4" y="14" width="56" height="36" rx="6" fill="${c}" ${st}/><rect x="12" y="20" width="40" height="15" rx="4" fill="${a}" ${st}/><circle cx="21" cy="27.5" r="4.6" fill="#fbf7ee" ${st}/><circle cx="43" cy="27.5" r="4.6" fill="#fbf7ee" ${st}/><path d="M16 50 L22 41 H42 L48 50 Z" fill="${a}" ${st}/><circle cx="27" cy="46" r="1.6" fill="${INK}"/><circle cx="37" cy="46" r="1.6" fill="${INK}"/>`;
    case 'guitar':
      return `<g transform="rotate(-28 32 32)"><rect x="28" y="3" width="7" height="26" fill="#b06a3b" ${st}/><rect x="24" y="2" width="15" height="9" rx="2" fill="${c}" ${st}/><ellipse cx="31.5" cy="42" rx="15" ry="13" fill="${c}" ${st}/><ellipse cx="31.5" cy="31" rx="10" ry="9" fill="${c}" ${st}/><circle cx="31.5" cy="37" r="4.4" fill="${a}" ${st}/><path d="M29 11 V48 M31.5 11 V48 M34 11 V48" stroke="${INK}" stroke-width="1"/></g>`;
    case 'skull':
      return `<path d="M12 30 C12 14 22 7 32 7 C42 7 52 14 52 30 C52 37 48 41 44 43 V50 C44 54 38 57 32 57 C26 57 20 54 20 50 V43 C16 41 12 37 12 30 Z" fill="${c}" ${st}/><circle cx="23.5" cy="30" r="5.4" fill="${INK}"/><circle cx="40.5" cy="30" r="5.4" fill="${INK}"/><path d="M32 37 L28 44 H36 Z" fill="${INK}"/><path d="M24 49 V56 M29 50 V57 M35 50 V57 M40 49 V56" stroke="${INK}" stroke-width="2.2"/>`;
    case 'flame':
      return `<path d="M32 4 C39 18 52 22 47 40 C45 52 37 59 32 60 C27 59 19 52 17 40 C13 24 27 20 32 4 Z" fill="${c}" ${st}/><path d="M32 28 C36 35 42 38 39 47 C38 53 34 55 32 56 C30 55 26 53 25 47 C22 39 29 36 32 28 Z" fill="${a}" ${st}/>`;
    case 'tape':
      return `<g transform="rotate(-16 32 32)"><rect x="2" y="21" width="60" height="22" fill="${c}" ${st}/><path d="M8 21 V43 M18 21 V43 M48 21 V43 M56 21 V43" stroke="${INK}" stroke-width="1.6" opacity="0.5"/><path d="M26 27 H38 V37 H26 Z" fill="none" stroke="${INK}" stroke-width="1.6" opacity="0.5"/></g>`;
    case 'pizza':
      return `<path d="M32 6 L58 50 Q46 60 32 54 Q18 60 6 50 Z" fill="${a}" ${st}/><path d="M32 15 L51 49 Q32 57 13 49 Z" fill="${c}" ${st}/><circle cx="32" cy="34" r="4" fill="#c4452b" ${st}/><circle cx="23" cy="44" r="3.4" fill="#c4452b" ${st}/><circle cx="40" cy="45" r="3.6" fill="#c4452b" ${st}/>`;
    case 'crown':
      return `<polygon points="9,48 5,18 22,31 32,10 42,31 59,18 55,48" fill="${c}" ${st}/><rect x="9" y="48" width="46" height="8" rx="2" fill="${a}" ${st}/><circle cx="32" cy="38" r="3.4" fill="${a}" ${st}/><circle cx="18" cy="41" r="2.4" fill="${a}"/><circle cx="46" cy="41" r="2.4" fill="${a}"/>`;
    case 'eye':
      return `<path d="M4 32 Q32 8 60 32 Q32 56 4 32 Z" fill="#fbf7ee" ${st}/><circle cx="32" cy="32" r="11" fill="${c}" ${st}/><circle cx="32" cy="32" r="5" fill="${INK}"/><circle cx="28" cy="28" r="2.2" fill="#fbf7ee"/>`;
    case 'rocket':
      return `<g transform="rotate(32 32 32)"><path d="M22 40 L12 50 L14 38 Z" fill="${c}" ${st}/><path d="M42 40 L52 50 L50 38 Z" fill="${c}" ${st}/><path d="M32 4 C43 13 43 36 38 46 H26 C21 36 21 13 32 4 Z" fill="${a}" ${st}/><circle cx="32" cy="24" r="6" fill="#fbf7ee" ${st}/><path d="M26 46 Q32 62 38 46 Z" fill="${c}" ${st}/></g>`;
    case 'torch':
      return `<path d="M22 34 H42 L37 58 H27 Z" fill="${a}" ${st}/><rect x="20" y="29" width="24" height="7" rx="2" fill="${c}" ${st}/><path d="M32 4 C38 12 45 15 41 24 C39 29 35 31 32 31 C29 31 25 29 23 24 C19 15 26 12 32 4 Z" fill="${c}" ${st}/><path d="M32 14 C35 18 37 20 35 25 C34 27 33 28 32 28 C31 28 30 27 29 25 C27 20 29 18 32 14 Z" fill="#fff04a"/>`;
    case 'wheel':
      return `<circle cx="32" cy="32" r="25" fill="${c}" ${st}/><circle cx="32" cy="32" r="11" fill="${a}" ${st}/><circle cx="32" cy="32" r="4.4" fill="#fbf7ee" ${st}/><path d="M32 14 V21 M32 43 V50 M14 32 H21 M43 32 H50" stroke="#fbf7ee" stroke-width="4" stroke-linecap="round"/>`;
    case 'dice':
      return `<g transform="rotate(-12 32 32)"><rect x="10" y="10" width="44" height="44" rx="9" fill="${c}" ${st}/><circle cx="22" cy="22" r="4" fill="${a}"/><circle cx="42" cy="42" r="4" fill="${a}"/><circle cx="32" cy="32" r="4" fill="${a}"/><circle cx="42" cy="22" r="4" fill="${a}"/><circle cx="22" cy="42" r="4" fill="${a}"/></g>`;
    case 'sendit':
      return `<rect x="4" y="16" width="56" height="34" rx="7" fill="${c}" ${st}/><text x="32" y="39" text-anchor="middle" font-family="Impact, 'Arial Black', sans-serif" font-size="15" font-weight="900" fill="${a}" stroke="${INK}" stroke-width="1.4" paint-order="stroke" letter-spacing="0.5">SEND IT</text>`;
    default:
      return `<polygon points="${starPoints(32, 32, 24, 10)}" fill="${c}" ${st}/>`;
  }
}

// ---------------------------------------------------------------------------
// Sticker / charm / decal catalogs
// ---------------------------------------------------------------------------

export interface StickerDef {
  id: string;
  name: string;
  blurb: string;
  color: string;
  accent: string;
  emblem: EmblemKind;
}

export const STICKER_CATALOG: readonly StickerDef[] = [
  { id: 'kola-bolt', name: 'Kickflip Kola Bolt', blurb: 'Caffeinated lightning from the vending machine that never restocks.', color: '#f2b33d', accent: '#e5613f', emblem: 'bolt' },
  { id: 'bald-bold', name: 'Bald & Bold Eagle', blurb: 'Soars above the food court, judges your kickflip form.', color: '#fbf7ee', accent: '#c4452b', emblem: 'eagle' },
  { id: 'boardwalk-frank', name: 'Boardwalk Frank', blurb: 'A hotdog with a dream and suspiciously bright mustard.', color: '#d8643a', accent: '#f2b33d', emblem: 'hotdog' },
  { id: 'lucky-landing', name: 'Lucky Landing Star', blurb: 'Slap it near the wheels. Cannot hurt. Probably.', color: '#ffd166', accent: '#e3437a', emblem: 'star' },
  { id: 'mixtape-98', name: 'Mixtape \u201998', blurb: 'Side A: punk. Side B: also punk. Rewind with a pencil.', color: '#1f8a8c', accent: '#f4ead8', emblem: 'cassette' },
  { id: 'liberty-bell', name: 'Liberty Bell', blurb: 'Cracked, loud and deeply patriotic. Same as the original.', color: '#d9a441', accent: '#1e2a44', emblem: 'bell' },
  { id: 'grip-skull', name: 'Grip Skull', blurb: 'For when "please don\u2019t scratch the paint" isn\u2019t clear enough.', color: '#e9e4d8', accent: '#e3437a', emblem: 'skull' },
  { id: 'tail-flame', name: 'Tail Flame', blurb: 'Classic flame lick. Scientifically adds +2 cool, +0 speed.', color: '#ff7a1a', accent: '#ffd166', emblem: 'flame' },
  { id: 'duct-tape-repair', name: 'Official Repair Tape', blurb: 'Holding half the garage together since last Tuesday.', color: '#9aa0a6', accent: '#f4ead8', emblem: 'tape' },
  { id: 'two-am-pizza', name: '2 A.M. Pizza', blurb: 'The sixth food group. Extra pepperoni, extra regret.', color: '#f2b33d', accent: '#e5613f', emblem: 'pizza' },
  { id: 'parking-lot-crown', name: 'Parking Lot Crown', blurb: 'You are the king of the mall lot. Act accordingly.', color: '#f2b33d', accent: '#e3437a', emblem: 'crown' },
  { id: 'sidewalk-eye', name: 'Sidewalk Eye', blurb: 'It saw you miss that tre flip. It tells everyone.', color: '#1f8a8c', accent: '#17120f', emblem: 'eye' },
  { id: 'garage-axe', name: 'Garage Band Axe', blurb: 'Three chords, one van, zero plan. The dream.', color: '#e5613f', accent: '#1e2a44', emblem: 'guitar' },
  { id: 'send-it', name: 'SEND IT', blurb: 'A full sentence of pure commitment in a badge.', color: '#e3437a', accent: '#f4ead8', emblem: 'sendit' },
] as const;

export const STICKER_BY_ID: Readonly<Record<string, StickerDef>> = STICKER_CATALOG.reduce(
  (acc, s) => {
    acc[s.id] = s;
    return acc;
  },
  {} as Record<string, StickerDef>,
);

export const MAX_STICKERS = 12;

export function stickerSvg(sticker: StickerDef | string, size = 64): string {
  const def = typeof sticker === 'string' ? STICKER_BY_ID[sticker] ?? STICKER_CATALOG[0] : sticker;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${size}" height="${size}" class="ok-sticker-svg" aria-hidden="true" focusable="false"><rect x="3" y="3" width="58" height="58" rx="15" fill="#fbf7ee" stroke="${INK}" stroke-width="3"/><g transform="translate(8 8) scale(0.75)">${emblemArt(def.emblem, def.color, def.accent)}</g></svg>`;
}

export interface CharmDef {
  id: string;
  name: string;
  blurb: string;
  color: string;
  accent: string;
  emblem: EmblemKind;
  rarity: RarityTier;
}

export const CHARM_CATALOG: readonly CharmDef[] = [
  { id: 'brass-eagle', name: 'Brass Eagle', blurb: 'Brass talons, wings spread, permanently disappointed in your aim.', color: '#d9a441', accent: '#f2b33d', emblem: 'eagle', rarity: 'legendary' },
  { id: 'liberty-star', name: 'Liberty Star', blurb: 'A five-pointed good-luck charm. Jingles in a patriotic key.', color: '#ffd166', accent: '#c4452b', emblem: 'star', rarity: 'rare' },
  { id: 'garage-axe', name: 'Garage Axe', blurb: 'A tiny guitar for the solo you will never actually play.', color: '#e5613f', accent: '#f4ead8', emblem: 'guitar', rarity: 'uncommon' },
  { id: 'boardwalk-frank', name: 'Boardwalk Frank', blurb: 'A tiny dangling hotdog with a dream and suspiciously bright mustard. Do not eat the charm. It is a load-bearing snack.', color: '#d8643a', accent: '#f2b33d', emblem: 'hotdog', rarity: 'uncommon' },
  { id: 'tiny-bell', name: 'Pocket Liberty Bell', blurb: 'Let freedom ring, quietly, against the trigger guard.', color: '#d9a441', accent: '#1e2a44', emblem: 'bell', rarity: 'epic' },
  { id: 'mixtape-charm', name: 'Mixtape Charm', blurb: 'A dangling cassette with 45 minutes of songs you pretend you discovered first.', color: '#1f8a8c', accent: '#f4ead8', emblem: 'cassette', rarity: 'uncommon' },
  { id: 'grip-skull', name: 'Grip Skull', blurb: 'Hand-painted resin skull with a tiny sticker of its own.', color: '#e9e4d8', accent: '#e3437a', emblem: 'skull', rarity: 'rare' },
  { id: 'lucky-urethane', name: 'Lucky Urethane', blurb: 'A retired skate wheel that survived one too many stair sets.', color: '#f2b33d', accent: '#1b1716', emblem: 'wheel', rarity: 'common' },
  { id: 'bay-rocket', name: 'Bay Rocket', blurb: 'Pointy, chrome and deeply unserious. Countdown not included.', color: '#6fb3c4', accent: '#e3437a', emblem: 'rocket', rarity: 'epic' },
  { id: 'mini-torch', name: 'Mini Torch', blurb: 'Enlightens absolutely nobody, but looks great swinging.', color: '#ffd166', accent: '#e5613f', emblem: 'torch', rarity: 'rare' },
  { id: 'lot-royalty', name: 'Lot Royalty', blurb: 'A crown for the undisputed ruler of the mall parking lot.', color: '#f2b33d', accent: '#e3437a', emblem: 'crown', rarity: 'legendary' },
  { id: 'loaded-dice', name: 'Loaded Dice', blurb: 'Always rolls a seven. Statistically suspicious. Morally flexible.', color: '#e3437a', accent: '#f4ead8', emblem: 'dice', rarity: 'uncommon' },
] as const;

export const CHARM_BY_ID: Readonly<Record<string, CharmDef>> = CHARM_CATALOG.reduce(
  (acc, c) => {
    acc[c.id] = c;
    return acc;
  },
  {} as Record<string, CharmDef>,
);

/** Keychain-style charm art: jump ring + medallion + emblem. */
export function charmSvg(charm: CharmDef | string): string {
  const def = typeof charm === 'string' ? CHARM_BY_ID[charm] ?? CHARM_CATALOG[0] : charm;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 74" class="ok-charm-svg" aria-hidden="true" focusable="false"><circle cx="32" cy="9" r="6.5" fill="none" stroke="#d7d2c8" stroke-width="3.2"/><path d="M32 15 V22" stroke="#d7d2c8" stroke-width="3.2"/><circle cx="32" cy="46" r="25" fill="${def.color}" stroke="${INK}" stroke-width="3"/><circle cx="32" cy="46" r="20" fill="#fbf7ee" stroke="${INK}" stroke-width="1.8"/><g transform="translate(12 26) scale(0.625)">${emblemArt(def.emblem, def.color, def.accent)}</g><path d="M16 38 Q22 27 34 25" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" opacity="0.55"/></svg>`;
}

export interface DecalDef {
  id: string;
  name: string;
  blurb: string;
  rarity: RarityTier;
  /** Pattern-ish paint job used for the preview tile. */
  pattern: PaintPattern;
  backdrop?: string;
  color: string;
}

export const DECAL_CATALOG: readonly DecalDef[] = [
  { id: 'decal-eagle', name: 'Freedom Eagle', blurb: 'Full wingspan heraldry across the housing. Subtle as a parade.', rarity: 'legendary', pattern: 'eagle', color: '#1e2a44' },
  { id: 'decal-flames', name: 'Burnout Flames', blurb: 'Licensed parking-lot flames with a heat shimmer guarantee.', rarity: 'rare', pattern: 'flames', color: '#a8412f' },
  { id: 'decal-stars', name: 'Star Spangled', blurb: 'Scattered stars in a bold repeat. Festive and slightly loud.', rarity: 'uncommon', pattern: 'stars', color: '#1f8a8c' },
  { id: 'decal-lightning', name: 'Static Bolt', blurb: 'Zig-zag bolts that look fast while standing completely still.', rarity: 'epic', pattern: 'lightning', color: '#2a1e3f' },
  { id: 'decal-stripes', name: 'Twin Stripes', blurb: 'Two no-nonsense racing bands. Timeless. Fast-looking.', rarity: 'common', pattern: 'stripes', color: '#e5613f' },
  { id: 'decal-grid', name: 'Synth Grid', blurb: 'Retro-future grid lines for when the launcher needs a soundtrack.', rarity: 'rare', pattern: 'grid', color: '#241b3a' },
  { id: 'decal-camo', name: 'Couch Camo', blurb: 'Blotchy camouflage ideal for hiding on a grandma\u2019s sofa.', rarity: 'common', pattern: 'camo', color: '#4f5a3a' },
  { id: 'decal-halftone', name: 'Zine Halftone', blurb: 'Comic-book print dots for that freshly photocopied edge.', rarity: 'uncommon', pattern: 'halftone', color: '#f2b33d' },
] as const;

export const DECAL_BY_ID: Readonly<Record<string, DecalDef>> = DECAL_CATALOG.reduce(
  (acc, d) => {
    acc[d.id] = d;
    return acc;
  },
  {} as Record<string, DecalDef>,
);

export function decalSvg(decal: DecalDef | string): string {
  const def = typeof decal === 'string' ? DECAL_BY_ID[decal] : decal;
  if (!def) return patternSvg('none', {});
  return patternSvg(def.pattern, { primary: def.color, secondary: '#f2b33d', accent: '#1f8a8c', emissive: '#ffd166' });
}

// ---------------------------------------------------------------------------
// Customization normalisation / defaults merging
// ---------------------------------------------------------------------------

const KNOWN_CATEGORIES: readonly string[] = ALL_COMPONENT_CATEGORIES;
const KNOWN_FINISHES: readonly string[] = FINISH_IDS;
const KNOWN_PATTERNS: readonly string[] = PATTERN_IDS;

/**
 * Coerce unknown/partially corrupt loaded data into a valid WeaponCustomization,
 * falling back to `fallback` for anything missing or malformed.
 */
export function normalizeCustomization(raw: unknown, fallback: WeaponCustomization): WeaponCustomization {
  const base = cloneDeep(fallback);
  if (!raw || typeof raw !== 'object') return base;
  const src = raw as Partial<WeaponCustomization>;

  // paint
  const rawPaint = (src.paint && typeof src.paint === 'object' ? src.paint : {}) as Partial<PaintConfig>;
  const paint: PaintConfig = { ...base.paint };
  for (const key of ['primary', 'secondary', 'accent', 'emissive'] as const) {
    const hex = normalizeHex(rawPaint[key]);
    if (hex) paint[key] = hex;
  }
  if (typeof rawPaint.finish === 'string' && KNOWN_FINISHES.includes(rawPaint.finish)) paint.finish = rawPaint.finish as PaintFinish;
  if (typeof rawPaint.pattern === 'string' && KNOWN_PATTERNS.includes(rawPaint.pattern)) paint.pattern = rawPaint.pattern as PaintPattern;
  if (typeof rawPaint.wear === 'number' && Number.isFinite(rawPaint.wear)) paint.wear = clamp(rawPaint.wear, 0, 1);
  if (typeof rawPaint.reactive === 'boolean') paint.reactive = rawPaint.reactive;

  // modules
  const modules: WeaponCustomization['modules'] = {};
  if (src.modules && typeof src.modules === 'object') {
    const rawModules = src.modules as Record<string, unknown>;
    for (const cat of KNOWN_CATEGORIES) {
      const value = rawModules[cat];
      if (typeof value === 'string' && value.length > 0) modules[cat as ComponentCategory] = value;
      else if (value === null) modules[cat as ComponentCategory] = null;
    }
  }

  // stickers
  let stickers: WeaponCustomization['stickers'] = [];
  if (Array.isArray(src.stickers)) {
    const seen = new Set<string>();
    stickers = [];
    for (const item of src.stickers) {
      if (!item || typeof item !== 'object' || stickers.length >= MAX_STICKERS) continue;
      const st = item as Partial<WeaponCustomization['stickers'][number]>;
      const stickerId = typeof st.id === 'string' && STICKER_BY_ID[st.id] ? st.id : null;
      if (!stickerId) continue;
      const x = typeof st.x === 'number' && Number.isFinite(st.x) ? clamp(st.x, 0, 1) : 0.5;
      const y = typeof st.y === 'number' && Number.isFinite(st.y) ? clamp(st.y, 0, 1) : 0.5;
      const rotation = typeof st.rotation === 'number' && Number.isFinite(st.rotation) ? clamp(st.rotation, -180, 180) : 0;
      const scale = typeof st.scale === 'number' && Number.isFinite(st.scale) ? clamp(st.scale, 0.25, 3) : 1;
      let uid = stickerId;
      let n = 1;
      while (seen.has(uid)) uid = `${stickerId}-${n++}`;
      seen.add(uid);
      stickers.push({ id: stickerId, x: Math.round(x * 1000) / 1000, y: Math.round(y * 1000) / 1000, rotation, scale });
    }
  }

  const charmId = typeof src.charmId === 'string' && CHARM_BY_ID[src.charmId] ? src.charmId : src.charmId === null ? null : base.charmId;
  const decalId = typeof src.decalId === 'string' && DECAL_BY_ID[src.decalId] ? src.decalId : src.decalId === null ? null : base.decalId;
  const upgradeTier = typeof src.upgradeTier === 'number' && Number.isFinite(src.upgradeTier) ? Math.max(0, Math.floor(src.upgradeTier)) : base.upgradeTier;
  const name = typeof src.name === 'string' && src.name.trim().length > 0 ? sanitizeWeaponName(src.name, base.name) : base.name;

  return {
    paint,
    modules,
    stickers,
    charmId,
    decalId,
    upgradeTier,
    name,
  };
}

// ---------------------------------------------------------------------------
// Presets
// ---------------------------------------------------------------------------

/** Sort presets: favourites first, then newest first. Pure (returns a new array). */
export function sortPresets(presets: readonly LoadoutPreset[]): LoadoutPreset[] {
  return [...presets].sort((a, b) => {
    const fav = Number(Boolean(b.favorite)) - Number(Boolean(a.favorite));
    if (fav !== 0) return fav;
    return (b.createdAt ?? 0) - (a.createdAt ?? 0);
  });
}

/** Build a new preset entry with a sanitized name and deterministic id inputs. */
export function createPresetEntry(
  name: string,
  weaponId: string,
  customization: WeaponCustomization,
  now: number = Date.now(),
  nonce = 0,
): LoadoutPreset {
  const clean = sanitizePresetName(name, 'Untitled Banger');
  const safeNonce = Math.max(0, Math.floor(nonce));
  return {
    id: `preset-${Math.floor(now).toString(36)}-${safeNonce}`,
    name: clean,
    weaponId,
    customization: cloneDeep(customization),
    createdAt: now,
    favorite: false,
  };
}

/** Next free nonce so preset ids never collide even when created in the same millisecond. */
export function nextPresetNonce(presets: readonly LoadoutPreset[], now: number): number {
  const prefix = `preset-${Math.floor(now).toString(36)}-`;
  let nonce = 0;
  while (presets.some((p) => p.id === `${prefix}${nonce}`)) nonce++;
  return nonce;
}

// ---------------------------------------------------------------------------
// Misc UI helpers
// ---------------------------------------------------------------------------

/** Build a safe WeaponAppearance fallback (used when resolveWeaponRuntime is unavailable). */
export function fallbackAppearance(customization: WeaponCustomization, weapon?: WeaponDefinition | null): WeaponAppearance {
  const model = weapon?.model;
  const paint = customization?.paint;
  return {
    primary: normalizeHex(paint?.primary) ?? model?.primary ?? '#e5613f',
    secondary: normalizeHex(paint?.secondary) ?? model?.secondary ?? '#f2b33d',
    accent: normalizeHex(paint?.accent) ?? model?.accent ?? '#1f8a8c',
    emissive: normalizeHex(paint?.emissive) ?? model?.emissive ?? '#ffd166',
    finish: paint?.finish ?? 'metallic',
    pattern: paint?.pattern ?? 'stripes',
    wear: clamp(paint?.wear ?? 0.2, 0, 1),
    reactive: Boolean(paint?.reactive),
    charmId: customization?.charmId ?? null,
    decalId: customization?.decalId ?? null,
    holoId: customization?.modules?.holo ?? null,
    lightingId: customization?.modules?.lighting ?? null,
    housingId: customization?.modules?.housing ?? null,
  };
}

/** Relative luminance-ish check to decide dark/light text on a chip. */
export function isLightColor(hex: string): boolean {
  const norm = normalizeHex(hex);
  if (!norm) return false;
  const num = parseInt(norm.slice(1), 16);
  const r = (num >> 16) & 0xff;
  const g = (num >> 8) & 0xff;
  const b = num & 0xff;
  return (r * 299 + g * 587 + b * 114) / 1000 > 150;
}

/** Format a unix-ms timestamp as a short clock string (local time). Pure-ish; accepts now for tests. */
export function formatClock(timestamp: number | null | undefined): string {
  if (!timestamp || !Number.isFinite(timestamp)) return '\u2014';
  const d = new Date(timestamp);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}
