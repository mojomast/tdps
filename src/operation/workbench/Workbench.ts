/**
 * GRIPTAPE — OPERATION KICKFLIP: Arsenal Workbench.
 *
 * A physical, interactive 3D customization bench that lives in the player's
 * skate garage. Everything on screen is procedural (Three.js primitives,
 * canvas-generated textures, inline SVG); there are no external assets.
 *
 * Public surface:
 *   new Workbench({ root, host?, progression?, storage?, onAudio?, onSave?, onClose?, unlockedWeapons?, unlockedComponents? })
 *   open(weaponId?), close(), isOpen(), update(dt), getState(), onKeyDown(e), dispose()
 */
import * as THREE from 'three';
import type {
  ComponentCategory,
  ComponentDefinition,
  ComponentEffects,
  LoadoutPreset,
  OperationHostBridge,
  OperationLoadoutState,
  PaintConfig,
  PaintFinish,
  PaintPattern,
  RarityTier,
  ResolvedWeaponRuntime,
  StickerPlacement,
  WeaponAppearance,
  WeaponCustomization,
  WeaponDefinition,
  WeaponFamilyId,
  WeaponStats,
} from '../../contracts/operation';
import * as weaponsApi from '../catalog/weapons';
import * as componentsApi from '../catalog/components';
import * as loadoutApi from '../loadout';
import * as modelsApi from '../models/weaponModels';
import './workbench.css';
import {
  ALL_COMPONENT_CATEGORIES,
  APPEARANCE_CATEGORIES,
  CHARM_BY_ID,
  CHARM_CATALOG,
  CHARM_CATEGORIES,
  COLOR_SCHEME_PRESETS,
  DECAL_BY_ID,
  DECAL_CATALOG,
  ENERGY_CATEGORIES,
  FAMILY_ORDER,
  FINISH_OPTIONS,
  HOTSPOT_SPECS,
  MAX_STICKERS,
  WEAPON_NAME_MAX,
  PAINT_REGIONS,
  PAINT_SWATCHES,
  PATTERN_OPTIONS,
  RARITY_META,
  RARITY_ORDER,
  STAT_ROWS,
  STICKER_BY_ID,
  STICKER_CATALOG,
  TAB_BY_ID,
  TRICK_CATEGORIES,
  UNDO_LIMIT,
  WORKBENCH_TABS,
  applyPaintBundle,
  categoryLabel,
  categoryMeta,
  categoryTab,
  charmSvg,
  clamp,
  cloneDeep,
  collectUnlockedComponentIds,
  collectUnlockedWeaponIds,
  computeCollectionProgress,
  computeHotspots,
  createPresetEntry,
  createUndoHistory,
  cycleTab,
  decalSvg,
  deepEqual,
  describeComponentEffects,
  emblemArt,
  fallbackAppearance,
  familyLabel,
  familyMeta,
  filterArsenal,
  finishLabel,
  formatClock,
  formatStatDelta,
  isLightColor,
  nextPresetNonce,
  normalizeCustomization,
  normalizeHex,
  okIcon,
  patternLabel,
  patternSvg,
  rarityMeta,
  rarityRank,
  sanitizePresetName,
  sanitizeWeaponName,
  seededRandom,
  shadeHex,
  sortPresets,
  starPoints,
  stickerSvg,
  tabForKey,
  unlockHint,
} from './helpers';
import type {
  HotspotDescriptor,
  HotspotId,
  OwnershipFilter,
  PaintRegion,
  StickerDef,
  UndoHistory,
  WorkbenchCompareMode,
  WorkbenchDebugState,
  WorkbenchProgressionLike,
  WorkbenchTabId,
  WorkbenchViewMode,
} from './helpers';

export * from './helpers';

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export interface WorkbenchOptions {
  /** Typically #ui-root or document.body. The overlay is appended here. */
  root: HTMLElement;
  host?: OperationHostBridge;
  progression?: WorkbenchProgressionLike;
  /** undefined = let loadout.ts use its default storage; null = do not touch local storage. */
  storage?: Storage | null;
  onAudio?: (cue: string, intensity?: number) => void;
  onSave?: (state: OperationLoadoutState) => void;
  onClose?: () => void;
  unlockedWeapons?: string[];
  unlockedComponents?: string[];
}

// ---------------------------------------------------------------------------
// Peer-module adapters (defensive: never assume a peer helper is well-behaved)
// ---------------------------------------------------------------------------

function peerWeaponList(): WeaponDefinition[] {
  const list = (weaponsApi as unknown as Record<string, unknown>).WEAPON_DEFINITIONS;
  return Array.isArray(list) ? (list as WeaponDefinition[]) : [];
}

function peerComponentList(): ComponentDefinition[] {
  const list = (componentsApi as unknown as Record<string, unknown>).COMPONENT_DEFINITIONS;
  return Array.isArray(list) ? (list as ComponentDefinition[]) : [];
}

function peerWeaponById(id: string): WeaponDefinition | null {
  try {
    const fn = (weaponsApi as unknown as Record<string, unknown>).getWeapon;
    if (typeof fn === 'function') {
      const res = (fn as (x: string) => WeaponDefinition | undefined | null)(id);
      if (res) return res;
    }
    const map = (weaponsApi as unknown as Record<string, unknown>).WEAPON_BY_ID as Record<string, WeaponDefinition> | undefined;
    if (map && typeof map === 'object' && map[id]) return map[id];
  } catch {
    /* ignore */
  }
  return null;
}

function peerThumbSvg(id: string): string {
  try {
    const fn = (weaponsApi as unknown as Record<string, unknown>).weaponThumbnailSvg;
    if (typeof fn === 'function') {
      const svg = String((fn as (x: string) => string)(id) ?? '');
      if (svg.indexOf('<svg') >= 0) return svg;
    }
  } catch {
    /* ignore */
  }
  return '';
}

function peerComponentsForCategory(cat: ComponentCategory, all: readonly ComponentDefinition[]): ComponentDefinition[] {
  try {
    const map = (componentsApi as unknown as Record<string, unknown>).COMPONENTS_BY_CATEGORY as Record<string, ComponentDefinition[]> | undefined;
    if (map && Array.isArray(map[cat])) return map[cat].slice();
  } catch {
    /* ignore */
  }
  return all.filter((c) => c.category === cat);
}

function peerCategoryLabels(): Record<string, unknown> {
  try {
    const labels = (componentsApi as unknown as Record<string, unknown>).CATEGORY_LABELS;
    if (labels && typeof labels === 'object') return labels as Record<string, unknown>;
  } catch {
    /* ignore */
  }
  return {};
}

function peerCompatibleIds(weapon: WeaponDefinition, all: readonly ComponentDefinition[]): Set<string> {
  try {
    const fn = (componentsApi as unknown as Record<string, unknown>).componentsCompatibleWith;
    if (typeof fn === 'function') {
      const res = (fn as (w: WeaponDefinition) => unknown)(weapon);
      if (Array.isArray(res)) {
        const ids = res.map((c) => (c && typeof c === 'object' ? (c as ComponentDefinition).id : '')).filter((x): x is string => typeof x === 'string' && x.length > 0);
        if (ids.length > 0) return new Set(ids);
      }
    }
  } catch {
    /* ignore */
  }
  const cats = new Set<ComponentCategory>(weapon.compatibleCategories ?? []);
  return new Set(
    all
      .filter((c) => {
        if (!cats.has(c.category)) return false;
        if (c.compatibleFamilies && c.compatibleFamilies.length > 0 && !c.compatibleFamilies.includes(weapon.family)) return false;
        return true;
      })
      .map((c) => c.id),
  );
}

function looksLikeCustomization(v: unknown): v is WeaponCustomization {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return Boolean(o.paint) && typeof o.paint === 'object' && Boolean(o.modules) && typeof o.modules === 'object' && Array.isArray(o.stickers);
}

function internalDefaultCustomization(weapon: WeaponDefinition): WeaponCustomization {
  const m = weapon.model ?? ({ primary: '#e5613f', secondary: '#f2b33d', accent: '#1f8a8c', emissive: '#ffd166' } as WeaponDefinition['model']);
  return {
    paint: {
      primary: normalizeHex(m.primary) ?? '#e5613f',
      secondary: normalizeHex(m.secondary) ?? '#f2b33d',
      accent: normalizeHex(m.accent) ?? '#1f8a8c',
      emissive: normalizeHex(m.emissive) ?? '#ffd166',
      finish: 'metallic',
      pattern: 'stripes',
      wear: 0.18,
      reactive: false,
    },
    modules: {},
    stickers: [],
    charmId: null,
    decalId: null,
    upgradeTier: 0,
    name: weapon.name,
  };
}

function peerDefaultCustomization(weapon: WeaponDefinition): WeaponCustomization {
  const fb = internalDefaultCustomization(weapon);
  try {
    const fn = (loadoutApi as unknown as Record<string, unknown>).createDefaultCustomization;
    if (typeof fn === 'function') {
      const res = (fn as (id: string) => unknown)(weapon.id);
      if (looksLikeCustomization(res)) return normalizeCustomization(res, fb);
    }
  } catch {
    /* ignore */
  }
  return fb;
}

function peerRestoreDefaults(weapon: WeaponDefinition): WeaponCustomization {
  const fb = peerDefaultCustomization(weapon);
  try {
    const fn = (loadoutApi as unknown as Record<string, unknown>).restoreDefaults;
    if (typeof fn === 'function') {
      const res = (fn as (id: string) => unknown)(weapon.id);
      if (looksLikeCustomization(res)) return normalizeCustomization(res, fb);
    }
  } catch {
    /* ignore */
  }
  return fb;
}

function internalRandomize(weapon: WeaponDefinition, current: WeaponCustomization, seed: number): WeaponCustomization {
  const rand = seededRandom(`${weapon.id}:${seed}`);
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(rand() * list.length) % list.length];
  const next = cloneDeep(current);
  const swatches = PAINT_SWATCHES;
  next.paint.primary = pick(swatches).hex;
  next.paint.secondary = pick(swatches).hex;
  next.paint.accent = pick(swatches).hex;
  const glowy = swatches.filter((s) => s.tag === 'neon' || s.hex === '#fbf7ee' || s.hex === '#f4ead8');
  next.paint.emissive = pick(glowy).hex;
  next.paint.finish = pick(FINISH_OPTIONS).id;
  next.paint.pattern = pick(PATTERN_OPTIONS).id;
  next.paint.wear = Math.round((0.05 + rand() * 0.45) * 100) / 100;
  next.paint.reactive = rand() > 0.55;
  if (rand() > 0.45) next.decalId = rand() > 0.35 ? pick(DECAL_CATALOG).id : null;
  next.name = current.name;
  return next;
}

function peerRandomizeCustomization(weapon: WeaponDefinition, current: WeaponCustomization, ownedComponents: readonly string[], seed: number): WeaponCustomization {
  const fb = internalRandomize(weapon, current, seed);
  try {
    const fn = (loadoutApi as unknown as Record<string, unknown>).randomizeCustomization;
    if (typeof fn === 'function') {
      const res = (fn as (id: string, owned?: readonly string[], seed?: number) => unknown)(weapon.id, ownedComponents, seed);
      if (looksLikeCustomization(res)) {
        const norm = normalizeCustomization(res, fb);
        norm.name = current.name;
        return norm;
      }
    }
  } catch {
    /* ignore */
  }
  return fb;
}

function isLoadoutShape(v: unknown): v is OperationLoadoutState {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return o.version === 1 && Boolean(o.customizations) && typeof o.customizations === 'object' && Array.isArray(o.presets) && Array.isArray(o.favorites);
}

function emptyLoadout(): OperationLoadoutState {
  return { version: 1, activeWeaponId: '', customizations: {}, presets: [], favorites: [], updatedAt: Date.now() };
}

function peerCreateDefaultLoadout(): OperationLoadoutState {
  try {
    const fn = (loadoutApi as unknown as Record<string, unknown>).createDefaultLoadoutState;
    if (typeof fn === 'function') {
      const res = (fn as () => unknown)();
      if (isLoadoutShape(res)) return res;
    }
  } catch {
    /* ignore */
  }
  return emptyLoadout();
}

function peerLoadLoadout(storage: Storage | undefined): OperationLoadoutState | null {
  try {
    const fn = (loadoutApi as unknown as Record<string, unknown>).loadOperationLoadout;
    if (typeof fn === 'function') {
      const res = storage === undefined ? (fn as () => unknown)() : (fn as (s: Storage) => unknown)(storage);
      if (isLoadoutShape(res)) return res;
    }
  } catch {
    /* ignore */
  }
  return null;
}

function peerSaveLoadout(state: OperationLoadoutState, storage: Storage | undefined): void {
  try {
    const fn = (loadoutApi as unknown as Record<string, unknown>).saveOperationLoadout;
    if (typeof fn === 'function') {
      if (storage === undefined) (fn as (s: OperationLoadoutState) => unknown)(state);
      else (fn as (s: OperationLoadoutState, st: Storage) => unknown)(state, storage);
    }
  } catch {
    /* ignore */
  }
}

function floorTier(tier: unknown, maxTier: number): number {
  const t = typeof tier === 'number' && Number.isFinite(tier) ? Math.floor(tier) : 0;
  return clamp(t, 0, maxTier);
}

/** Synthetic runtime used only if loadout.resolveWeaponRuntime is unavailable or throws. */
function synthesizeRuntime(weapon: WeaponDefinition, customization: WeaponCustomization): ResolvedWeaponRuntime {
  const maxTier = weapon.upgradeTiers ? weapon.upgradeTiers.length : 0;
  const tier = floorTier(customization.upgradeTier, maxTier);
  const upgrade = tier > 0 && weapon.upgradeTiers ? weapon.upgradeTiers[tier - 1] : null;
  const base = weapon.baseStats;
  const stats: WeaponStats = {
    ...base,
    damage: base.damage * (upgrade?.damageMul ?? 1),
    stylePerHit: base.stylePerHit * (upgrade?.styleMul ?? 1),
  };
  return {
    weaponId: weapon.id,
    name: customization.name || weapon.name,
    weapon,
    customization,
    stats,
    effects: {},
    appearance: fallbackAppearance(customization, weapon),
    visualModules: {},
    summary: [],
  };
}

function peerResolveRuntime(weapon: WeaponDefinition, customization: WeaponCustomization, ownedComponents?: readonly string[]): ResolvedWeaponRuntime {
  try {
    const fn = (loadoutApi as unknown as Record<string, unknown>).resolveWeaponRuntime;
    if (typeof fn === 'function') {
      const resolver = fn as (id: string, c: WeaponCustomization, opts?: { ownedComponents?: readonly string[] }) => unknown;
      const res = ownedComponents === undefined ? resolver(weapon.id, customization) : resolver(weapon.id, customization, { ownedComponents });
      if (res && typeof res === 'object') {
        const r = res as Partial<ResolvedWeaponRuntime>;
        if (r.stats && r.appearance && r.weapon) {
          const complete = r as ResolvedWeaponRuntime;
          if (!complete.visualModules) complete.visualModules = {};
          if (!complete.summary) complete.summary = [];
          if (!complete.effects) complete.effects = {};
          return complete;
        }
      }
    }
  } catch {
    /* ignore */
  }
  return synthesizeRuntime(weapon, customization);
}

function peerBuildModel(weaponId: string, appearance: WeaponAppearance): THREE.Object3D | null {
  try {
    const fn = (modelsApi as unknown as Record<string, unknown>).buildWeaponModel;
    if (typeof fn !== 'function') return null;
    const res = (fn as (id: string, a: WeaponAppearance) => unknown)(weaponId, appearance);
    if (res && typeof res === 'object' && (res as THREE.Object3D).isObject3D) return res as THREE.Object3D;
  } catch {
    /* ignore */
  }
  return null;
}

function peerApplyAppearance(group: THREE.Object3D, appearance: WeaponAppearance): boolean {
  try {
    const fn = (modelsApi as unknown as Record<string, unknown>).applyWeaponAppearance;
    if (typeof fn !== 'function') return false;
    (fn as (g: THREE.Object3D, a: WeaponAppearance) => unknown)(group, appearance);
    return true;
  } catch {
    return false;
  }
}

function peerUpdateModel(group: THREE.Object3D, dt: number, time: number, appearance: WeaponAppearance): void {
  try {
    const fn = (modelsApi as unknown as Record<string, unknown>).updateWeaponModel;
    if (typeof fn !== 'function') return;
    (fn as (g: THREE.Object3D, d: number, t: number, a: WeaponAppearance) => unknown)(group, dt, time, appearance);
  } catch {
    /* ignore */
  }
}

function peerDisposeModel(group: THREE.Object3D): void {
  try {
    const fn = (modelsApi as unknown as Record<string, unknown>).disposeWeaponModel;
    if (typeof fn === 'function') {
      (fn as (g: THREE.Object3D) => unknown)(group);
      return;
    }
  } catch {
    /* ignore */
  }
  disposeObjectTree(group, false);
}

// ---------------------------------------------------------------------------
// Tiny DOM helpers (local; keep Workbench self-contained)
// ---------------------------------------------------------------------------

type DomChild = Node | string | number | null | undefined | false;

interface ElOptions {
  class?: string;
  text?: string;
  html?: string;
  title?: string;
  fkey?: string;
  attrs?: Record<string, string | number | boolean | null | undefined>;
  style?: Record<string, string>;
  on?: Record<string, (ev: Event) => void>;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, opts: ElOptions | null = null, ...children: DomChild[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (opts) {
    if (opts.class) node.className = opts.class;
    if (opts.text !== undefined) node.textContent = opts.text;
    if (opts.html !== undefined) node.innerHTML = opts.html;
    if (opts.title !== undefined) node.title = opts.title;
    if (opts.fkey) node.setAttribute('data-fkey', opts.fkey);
    if (opts.attrs) {
      for (const key of Object.keys(opts.attrs)) {
        const value = opts.attrs[key];
        if (value === false || value === null || value === undefined) continue;
        node.setAttribute(key, value === true ? '' : String(value));
      }
    }
    if (opts.style) {
      for (const key of Object.keys(opts.style)) {
        const value = opts.style[key];
        if (value === undefined) continue;
        if (key.startsWith('--')) node.style.setProperty(key, value);
        else node.style.setProperty(key, value);
      }
    }
    if (opts.on) {
      for (const key of Object.keys(opts.on)) {
        const fn = opts.on[key];
        if (fn) node.addEventListener(key, fn);
      }
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === 'string' || typeof child === 'number') node.appendChild(document.createTextNode(String(child)));
    else node.appendChild(child);
  }
  return node;
}

function clearNode(node: Node): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const elTarget = target as HTMLElement;
  const tag = (elTarget.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(elTarget.isContentEditable);
}

function stripSvgSize(svg: string): string {
  // Thumbnails are authored for a 160x72 viewBox; let CSS scale them.
  return svg.replace(/\s(width|height)="[^"]*"/g, '');
}

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const x = clamp(t, 0, 1) - 1;
  return 1 + c3 * x * x * x + c1 * x * x;
}

function damp(current: number, goal: number, lambda: number, dt: number): number {
  return current + (goal - current) * (1 - Math.exp(-lambda * Math.max(0, dt)));
}

// ---------------------------------------------------------------------------
// Workbench
// ---------------------------------------------------------------------------

const TABLE_Y = 0.88;
const WALL_Z = -2.92;
const WEAPON_Y = 1.42;
const FOV_SINGLE = 2.55;
const FOV_SPLIT = 1.95;

export class Workbench {
  // --- injected options -----------------------------------------------------
  private readonly root: HTMLElement;
  private readonly host: OperationHostBridge | null;
  private readonly progression: WorkbenchProgressionLike | null;
  private readonly storage: Storage | null | undefined;
  private readonly onAudioCb?: (cue: string, intensity?: number) => void;
  private readonly onSaveCb?: (state: OperationLoadoutState) => void;
  private readonly onCloseCb?: () => void;
  private readonly optUnlockedWeapons?: readonly string[];
  private readonly optUnlockedComponents?: readonly string[];

  // --- catalogs / ownership ------------------------------------------------
  private readonly weapons: WeaponDefinition[];
  private readonly components: ComponentDefinition[];
  private readonly weaponMap = new Map<string, WeaponDefinition>();
  private readonly componentMap = new Map<string, ComponentDefinition>();
  private readonly categoryLabels: Record<string, unknown>;
  private ownedWeapons = new Set<string>();
  private ownedComponents = new Set<string>();
  private compatibleIds = new Set<string>();

  // --- overlay / flags -----------------------------------------------------
  private overlay!: HTMLDivElement;
  private openFlag = false;
  private disposed = false;
  private previousFocus: HTMLElement | null = null;

  // --- loadout + editing state --------------------------------------------
  private loadout!: OperationLoadoutState;
  private weaponId = '';
  private working!: WeaponCustomization;
  private savedSnapshot!: WeaponCustomization;
  private history!: UndoHistory<WeaponCustomization>;
  private liveBase: WeaponCustomization | null = null;
  private runtime!: ResolvedWeaponRuntime;
  private baseRuntime!: ResolvedWeaponRuntime;
  private lastSavedAt: number | null = null;

  // --- UI state ------------------------------------------------------------
  private activeTab: WorkbenchTabId = 'arsenal';
  private selectedModuleCategory: ComponentCategory = 'core';
  private compareMode: WorkbenchCompareMode = 'off';
  private viewMode: WorkbenchViewMode = '3d';
  private randomizeCount = 0;
  private subview: 'rename-preset' | null = null;
  private paintRegion: PaintRegion = 'primary';
  private selectedStickerId: string = STICKER_CATALOG[0].id;
  private selectedPlacementIndex: number | null = null;
  private renamingPresetId: string | null = null;
  private presetNameDraft = '';
  private arsenalQuery = '';
  private arsenalFamily: WeaponFamilyId | 'all' = 'all';
  private arsenalRarity: RarityTier | 'all' = 'all';
  private arsenalOwnership: OwnershipFilter = 'all';
  private pendingScrollCategory: ComponentCategory | null = null;
  private livePanelUpdater: (() => void) | null = null;
  private toastTimer = 0;
  private lastTabChangeAt = 0;

  // --- DOM refs ------------------------------------------------------------
  private shellEl!: HTMLDivElement;
  private nameInput!: HTMLInputElement;
  private headRarityEl!: HTMLSpanElement;
  private headFamilyEl!: HTMLSpanElement;
  private headLockEl!: HTMLSpanElement;
  private headEquippedEl!: HTMLSpanElement;
  private dirtyEl!: HTMLSpanElement;
  private saveBtn!: HTMLButtonElement;
  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private railBodyEl!: HTMLDivElement;
  private viewportEl!: HTMLDivElement;
  private canvasEl!: HTMLCanvasElement;
  private fallbackEl!: HTMLDivElement;
  private fallbackStageEl!: HTMLDivElement;
  private hotspotsEl!: HTMLDivElement;
  private hotspotTipEl!: HTMLDivElement;
  private vpKickerEl!: HTMLSpanElement;
  private vpNameEl!: HTMLHeadingElement;
  private vpTaglineEl!: HTMLParagraphElement;
  private vpChipsEl!: HTMLDivElement;
  private vpBadgesEl!: HTMLDivElement;
  private vpHintEl!: HTMLDivElement;
  private compareBtn!: HTMLButtonElement;
  private vpActionsEl!: HTMLDivElement;
  private compareTagsEl!: HTMLDivElement;
  private panelBodyEl!: HTMLDivElement;
  private inspectorBodyEl!: HTMLDivElement;
  private tabbarEl!: HTMLElement;
  private tabButtons = new Map<WorkbenchTabId, HTMLButtonElement>();
  private toastEl!: HTMLDivElement;
  private liveEl!: HTMLDivElement;
  private hotspotButtons = new Map<HotspotId, HTMLButtonElement>();
  private hotspots: HotspotDescriptor[] = computeHotspots('');

  // --- 3D scene state ------------------------------------------------------
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private env: SceneEnv | null = null;
  private turntableRoot: THREE.Group | null = null;
  private weaponPivot: THREE.Group | null = null;
  private slotCurrent: THREE.Group | null = null;
  private slotBefore: THREE.Group | null = null;
  private currentModel: THREE.Object3D | null = null;
  private beforeModel: THREE.Object3D | null = null;
  private currentFit: FitInfo | null = null;
  private beforeFit: FitInfo | null = null;
  private anchors: { descriptor: HotspotDescriptor; anchor: THREE.Object3D; hit: THREE.Mesh }[] = [];
  private hitMaterial: THREE.MeshBasicMaterial | null = null;
  private stickerLayer: THREE.Group | null = null;
  private hoveredHotspotId: HotspotId | null = null;
  private raycaster: THREE.Raycaster | null = null;
  private hoverPointer = { x: 0, y: 0 };
  private sceneInitialized = false;

  // --- orbit / camera ------------------------------------------------------
  private yaw = -0.34;
  private yawTarget = -0.34;
  private yawVel = 0;
  private tilt = 0.05;
  private tiltTarget = 0.05;
  private tiltVel = 0;
  private zoom = 1;
  private zoomTarget = 1;
  private cam = { yaw: 0.36, pitch: 0.16, dist: 6.55, tx: 0, ty: WEAPON_Y, tz: 0 };
  private camGoal = { yaw: 0.36, pitch: 0.16, dist: 6.55, tx: 0, ty: WEAPON_Y, tz: 0 };
  private dragging = false;
  private dragDistance = 0;
  private dragLastX = 0;
  private dragLastY = 0;
  private dragPointerId: number | null = null;
  private fallbackDirty = true;
  private pivotBaseY = 0.54;
  private spawnT = 1;
  private sceneTime = 0;
  private lastExternalStep = 0;
  private lastRafStamp = 0;
  private rafId = 0;
  private resizeObs: ResizeObserver | null = null;

  constructor(options: WorkbenchOptions) {
    if (typeof document === 'undefined' || typeof window === 'undefined') {
      throw new Error('Workbench requires a DOM environment (document/window are not available).');
    }
    if (!options || !options.root) throw new Error('Workbench requires a root element.');
    this.root = options.root;
    this.host = options.host ?? null;
    this.progression = options.progression ?? null;
    this.storage = options.storage;
    this.onAudioCb = options.onAudio;
    this.onSaveCb = options.onSave;
    this.onCloseCb = options.onClose;
    this.optUnlockedWeapons = options.unlockedWeapons;
    this.optUnlockedComponents = options.unlockedComponents;

    this.weapons = peerWeaponList();
    this.components = peerComponentList();
    for (const w of this.weapons) this.weaponMap.set(w.id, w);
    for (const c of this.components) this.componentMap.set(c.id, c);
    this.categoryLabels = peerCategoryLabels();

    this.loadout = this.readLoadoutFromStorage();
    this.refreshUnlocked();

    const initialWeapon = this.pickInitialWeapon(this.loadout.activeWeaponId);
    this.weaponId = initialWeapon;
    this.initEditingForWeapon(initialWeapon);

    this.buildOverlay();
    this.bindFallbackEvents();
    this.renderAll(false);
  }

  /** Fallback schematic drag/zoom listeners stay bound for the lifetime of the overlay. */
  private bindFallbackEvents(): void {
    const fb = this.fallbackEl;
    if (!fb) return;
    fb.addEventListener('pointerdown', this.onFallbackPointerDown);
    fb.addEventListener('pointermove', this.onFallbackPointerMove);
    fb.addEventListener('pointerup', this.onFallbackPointerUp);
    fb.addEventListener('pointercancel', this.onFallbackPointerUp);
    fb.addEventListener('wheel', this.onFallbackWheel, { passive: false });
    fb.addEventListener('dblclick', this.onFallbackDoubleClick);
  }

  // =========================================================================
  // Public API
  // =========================================================================

  isOpen(): boolean {
    return this.openFlag;
  }

  open(weaponId?: string): void {
    if (this.disposed || !this.overlay) return;
    if (this.openFlag) {
      if (weaponId && this.weaponMap.has(weaponId) && weaponId !== this.weaponId) this.selectWeapon(weaponId);
      return;
    }
    this.refreshUnlocked();
    this.previousFocus = (document.activeElement as HTMLElement | null) ?? null;
    this.openFlag = true;
    this.overlay.hidden = false;
    this.overlay.classList.add('is-open');

    const requested = weaponId && this.weaponMap.has(weaponId) ? weaponId : null;
    if (requested && requested !== this.weaponId) {
      this.weaponId = requested;
      this.initEditingForWeapon(requested);
    } else if (!this.weaponMap.has(this.weaponId)) {
      this.weaponId = this.pickInitialWeapon(this.loadout.activeWeaponId);
      this.initEditingForWeapon(this.weaponId);
    }

    window.addEventListener('keydown', this.onWindowKeyDownCapture, true);
    window.addEventListener('keyup', this.onWindowKeyUpCapture, true);
    window.addEventListener('keypress', this.onWindowKeyUpCapture, true);
    this.ensureScene();
    if (this.sceneInitialized) this.rebuildModels();
    this.renderAll(false);
    this.frameCameraGoal();
    if (this.sceneInitialized && this.scene) {
      // Snap camera on open so the first frame is already composed.
      this.cam.yaw = this.camGoal.yaw;
      this.cam.pitch = this.camGoal.pitch;
      this.cam.dist = this.camGoal.dist;
      this.cam.tx = this.camGoal.tx;
      this.cam.ty = this.camGoal.ty;
      this.cam.tz = this.camGoal.tz;
      this.resizeScene();
      this.stepScene(0.016, true);
    }
    this.startLoop();
    this.focusOverlay();
    this.cue('ui_open', 0.8);
    this.announce(`${this.weapon().name} is on the workbench.`);
  }

  close(): void {
    if (!this.openFlag) return;
    this.finishLiveEdit(false);
    // Auto-stash unsaved tweaks so nobody loses a masterpiece to the Back button.
    if (this.isDirty()) {
      this.stashCurrentWorking(true);
    }
    this.openFlag = false;
    this.overlay.hidden = true;
    this.overlay.classList.remove('is-open');
    this.hoveredHotspotId = null;
    this.dragging = false;
    this.dragPointerId = null;
    window.removeEventListener('keydown', this.onWindowKeyDownCapture, true);
    window.removeEventListener('keyup', this.onWindowKeyUpCapture, true);
    window.removeEventListener('keypress', this.onWindowKeyUpCapture, true);
    this.stopLoop();
    this.cue('ui_back', 0.7);
    if (this.previousFocus && typeof this.previousFocus.focus === 'function' && document.contains(this.previousFocus)) {
      try {
        this.previousFocus.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    }
    this.previousFocus = null;
    try {
      this.onCloseCb?.();
    } catch {
      /* ignore */
    }
  }

  /** Advance + render the 3D bench. Safe to call every Game frame while open. */
  update(dt: number): void {
    if (!this.openFlag || this.disposed) return;
    this.lastExternalStep = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const step = Number.isFinite(dt) ? clamp(dt, 0, 0.1) : 0.016;
    this.stepScene(step, false);
  }

  /** Called by the host when the window/viewport resizes. */
  onResize(): void {
    if (this.disposed) return;
    this.resizeScene();
  }

  getState(): WorkbenchDebugState {
    const weapon = this.weapon();
    return {
      open: this.openFlag,
      activeTab: this.activeTab,
      selectedWeaponId: this.weaponId || weapon.id,
      selectedModuleCategory: this.selectedModuleCategory,
      undoDepth: this.history ? this.history.undoDepth() : 0,
      redoDepth: this.history ? this.history.redoDepth() : 0,
      dirty: this.isDirty(),
      viewMode: this.viewMode,
      compareMode: this.compareMode,
      randomizeCount: this.randomizeCount,
      lastSavedAt: this.lastSavedAt,
    };
  }

  /**
   * Handle a keydown event as a Workbench shortcut. Exposed so the Game (or
   * tests) can forward keyboard input; capture listeners also route here.
   */
  onKeyDown(e: KeyboardEvent): void {
    if (this.disposed) return;
    const handled = this.handleKey(e, false);
    if (handled) {
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopPropagation === 'function') e.stopPropagation();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    if (this.openFlag) {
      this.finishLiveEdit(false);
      if (this.isDirty()) this.stashCurrentWorking(true);
      this.openFlag = false;
      window.removeEventListener('keydown', this.onWindowKeyDownCapture, true);
      window.removeEventListener('keyup', this.onWindowKeyUpCapture, true);
      window.removeEventListener('keypress', this.onWindowKeyUpCapture, true);
      this.stopLoop();
    }
    this.disposed = true;
    if (this.resizeObs) {
      try {
        this.resizeObs.disconnect();
      } catch {
        /* ignore */
      }
      this.resizeObs = null;
    }
    window.removeEventListener('resize', this.onWindowResize);
    this.disposeScene();
    this.stickerCanvases.clear();
    this.stickerPending.clear();
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    if (this.overlay && this.overlay.parentNode) this.overlay.parentNode.removeChild(this.overlay);
  }

  // =========================================================================
  // Keyboard handling
  // =========================================================================

  private onWindowKeyDownCapture = (e: KeyboardEvent): void => {
    if (!this.openFlag || this.disposed) return;
    const target = e.target as Node | null;
    if (target && this.overlay.contains(target)) return; // handled by overlay listener
    if (e.key === 'F5' || e.key === 'F11' || e.key === 'F12' || (e.altKey && (e.key === 'F4' || e.key === 'ArrowLeft' || e.key === 'ArrowRight'))) return;
    this.handleKey(e, false);
    e.stopPropagation();
  };

  /** Swallow keyup/keypress from reaching gameplay listeners while the bench is open. */
  private onWindowKeyUpCapture = (e: KeyboardEvent): void => {
    if (!this.openFlag || this.disposed) return;
    const target = e.target as Node | null;
    if (target && this.overlay.contains(target)) return;
    e.stopPropagation();
  };

  private onOverlayKeyDown = (e: KeyboardEvent): void => {
    if (!this.openFlag || this.disposed) return;
    if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) {
      this.trapFocus(e);
      e.stopPropagation();
      return;
    }
    const handled = this.handleKey(e, true);
    if (handled) e.preventDefault();
    e.stopPropagation();
  };

  private handleKey(e: KeyboardEvent, _fromOverlay: boolean): boolean {
    if (!this.openFlag) return false;
    const key = e.key;
    const target = e.target as HTMLElement | null;
    const typing = isTypingTarget(target);
    const mod = e.ctrlKey || e.metaKey;
    const lower = key.length === 1 ? key.toLowerCase() : key;

    if (key === 'Escape') {
      if (this.subview === 'rename-preset') {
        this.cancelRenamePreset();
        return true;
      }
      this.close();
      return true;
    }

    if (typing) return false;

    if (mod && lower === 'z') {
      if (e.shiftKey) this.redo();
      else this.undo();
      return true;
    }
    if (mod && lower === 'y') {
      this.redo();
      return true;
    }
    if (mod || e.altKey) return false;

    const tab = tabForKey(key);
    if (tab) {
      this.switchTab(tab);
      return true;
    }
    if (key === ']' || lower === 'e' || key === 'PageDown') {
      this.switchTab(cycleTab(this.activeTab, 1));
      return true;
    }
    if (key === '[' || lower === 'q' || key === 'PageUp') {
      this.switchTab(cycleTab(this.activeTab, -1));
      return true;
    }
    return false;
  }

  private trapFocus(e: KeyboardEvent): void {
    const focusables = this.focusableElements();
    if (focusables.length === 0) {
      e.preventDefault();
      this.focusOverlay();
      return;
    }
    const active = document.activeElement as HTMLElement | null;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (!active || !this.overlay.contains(active)) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
      return;
    }
    if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }

  private focusableElements(): HTMLElement[] {
    const nodes = Array.from(
      this.overlay.querySelectorAll<HTMLElement>('button, input, select, textarea, [tabindex]:not([tabindex="-1"])'),
    );
    return nodes.filter((n) => {
      if (n.hasAttribute('disabled')) return false;
      if (n.hidden) return false;
      if (n.closest('[hidden]')) return false;
      if (n.getAttribute('aria-hidden') === 'true') return false;
      return n.tabIndex >= 0;
    });
  }

  private focusOverlay(): void {
    const active = document.activeElement as HTMLElement | null;
    if (active && this.overlay.contains(active)) return;
    const target = this.tabButtons.get(this.activeTab) ?? this.overlay;
    try {
      target.focus({ preventScroll: true });
    } catch {
      try {
        target.focus();
      } catch {
        /* ignore */
      }
    }
  }

  // =========================================================================
  // Loadout, ownership, runtime
  // =========================================================================

  private weapon(): WeaponDefinition {
    return this.weaponMap.get(this.weaponId) ?? this.weapons[0] ?? fallbackWeaponDefinition(this.weaponId || 'liberty-belle');
  }

  private readLoadoutFromStorage(): OperationLoadoutState {
    if (this.storage === null) {
      const fresh = peerCreateDefaultLoadout();
      return this.normalizeLoadout(fresh);
    }
    const loaded = peerLoadLoadout(this.storage);
    if (loaded) return this.normalizeLoadout(loaded);
    return this.normalizeLoadout(peerCreateDefaultLoadout());
  }

  private normalizeLoadout(raw: OperationLoadoutState): OperationLoadoutState {
    const state: OperationLoadoutState = {
      version: 1,
      activeWeaponId: typeof raw.activeWeaponId === 'string' ? raw.activeWeaponId : '',
      customizations: raw.customizations && typeof raw.customizations === 'object' ? { ...raw.customizations } : {},
      presets: [],
      favorites: Array.isArray(raw.favorites) ? raw.favorites.filter((f): f is string => typeof f === 'string') : [],
      updatedAt: typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
    };
    if (Array.isArray(raw.presets)) {
      for (const p of raw.presets) {
        if (!p || typeof p !== 'object') continue;
        const preset = p as Partial<LoadoutPreset>;
        if (typeof preset.id !== 'string' || typeof preset.weaponId !== 'string' || !this.weaponMap.has(preset.weaponId)) continue;
        const weapon = this.weaponMap.get(preset.weaponId) as WeaponDefinition;
        const fallback = peerDefaultCustomization(weapon);
        if (!looksLikeCustomization(preset.customization)) continue;
        state.presets.push({
          id: preset.id,
          name: sanitizePresetName(preset.name, 'Untitled Banger'),
          weaponId: preset.weaponId,
          customization: normalizeCustomization(preset.customization, fallback),
          createdAt: typeof preset.createdAt === 'number' && Number.isFinite(preset.createdAt) ? preset.createdAt : Date.now(),
          favorite: Boolean(preset.favorite),
        });
      }
    }
    return state;
  }

  private pickInitialWeapon(preferred?: string): string {
    if (preferred && this.weaponMap.has(preferred)) return preferred;
    const firstOwned = this.weapons.find((w) => this.ownedWeapons.has(w.id));
    if (firstOwned) return firstOwned.id;
    const first = this.weapons[0];
    if (first) return first.id;
    return preferred || 'liberty-belle';
  }

  private refreshUnlocked(): void {
    const mastery = this.readProgressionMastery();
    const weaponSet = collectUnlockedWeaponIds(this.weapons, {
      unlockedWeapons: this.optUnlockedWeapons ?? null,
      progressionOwned: mastery?.ownedWeapons ?? null,
    });
    const compSet = collectUnlockedComponentIds(this.components, {
      unlockedComponents: this.optUnlockedComponents ?? null,
      progressionOwned: mastery?.ownedComponents ?? null,
    });
    const prog = this.progression;
    if (prog) {
      if (typeof prog.isWeaponUnlocked === 'function') {
        for (const w of this.weapons) {
          try {
            if (prog.isWeaponUnlocked(w)) weaponSet.add(w.id);
          } catch {
            /* ignore */
          }
        }
      }
      if (typeof prog.isComponentUnlocked === 'function') {
        for (const c of this.components) {
          try {
            if (prog.isComponentUnlocked(c)) compSet.add(c.id);
          } catch {
            /* ignore */
          }
        }
      }
    }
    this.ownedWeapons = weaponSet;
    this.ownedComponents = compSet;
  }

  private readProgressionMastery(): { ownedWeapons?: readonly string[]; ownedComponents?: readonly string[] } | null {
    try {
      const m = this.progression?.getMastery?.();
      return m ?? null;
    } catch {
      return null;
    }
  }

  private isWeaponOwned(id: string): boolean {
    return this.ownedWeapons.has(id);
  }

  private isComponentOwned(id: string): boolean {
    return this.ownedComponents.has(id);
  }

  private isEquippedWeapon(id: string): boolean {
    return this.loadout.activeWeaponId === id;
  }

  private defaultCustomizationFor(weapon: WeaponDefinition): WeaponCustomization {
    return peerDefaultCustomization(weapon);
  }

  private getSavedCustomization(weapon: WeaponDefinition): WeaponCustomization {
    const raw = this.loadout.customizations[weapon.id];
    const fallback = this.defaultCustomizationFor(weapon);
    if (raw && typeof raw === 'object') return normalizeCustomization(raw, fallback);
    return fallback;
  }

  private sanitizeDraft(draft: WeaponCustomization, weapon: WeaponDefinition): void {
    draft.name = sanitizeWeaponName(draft.name, weapon.name);
    draft.paint.wear = clamp(Number(draft.paint.wear) || 0, 0, 1);
    draft.paint.primary = normalizeHex(draft.paint.primary) ?? weapon.model.primary;
    draft.paint.secondary = normalizeHex(draft.paint.secondary) ?? weapon.model.secondary;
    draft.paint.accent = normalizeHex(draft.paint.accent) ?? weapon.model.accent;
    draft.paint.emissive = normalizeHex(draft.paint.emissive) ?? weapon.model.emissive;
    draft.paint.reactive = Boolean(draft.paint.reactive);
    draft.upgradeTier = floorTier(draft.upgradeTier, weapon.upgradeTiers ? weapon.upgradeTiers.length : 0);
    if (!Array.isArray(draft.stickers)) draft.stickers = [];
    if (draft.stickers.length > MAX_STICKERS) draft.stickers.length = MAX_STICKERS;
    for (const st of draft.stickers) {
      st.x = clamp(Number(st.x) || 0, 0, 1);
      st.y = clamp(Number(st.y) || 0, 0, 1);
      st.rotation = clamp(Number(st.rotation) || 0, -180, 180);
      st.scale = clamp(Number(st.scale) || 1, 0.3, 2.5);
      if (!STICKER_BY_ID[st.id]) st.id = STICKER_CATALOG[0].id;
    }
    if (draft.charmId && !CHARM_BY_ID[draft.charmId]) draft.charmId = null;
    if (draft.decalId && !DECAL_BY_ID[draft.decalId]) draft.decalId = null;
    const modules: WeaponCustomization['modules'] = {};
    for (const cat of ALL_COMPONENT_CATEGORIES) {
      const id = draft.modules?.[cat];
      if (typeof id === 'string' && id.length > 0) modules[cat] = id;
      else if (id === null) modules[cat] = null;
    }
    draft.modules = modules;
  }

  private initEditingForWeapon(id: string): void {
    const weapon = this.weaponMap.get(id) ?? this.weapon();
    this.weaponId = weapon.id;
    const saved = this.getSavedCustomization(weapon);
    this.working = cloneDeep(saved);
    this.savedSnapshot = cloneDeep(saved);
    this.history = createUndoHistory(this.working, UNDO_LIMIT);
    this.liveBase = null;
    this.randomizeCount = 0;
    this.selectedPlacementIndex = null;
    this.livePanelUpdater = null;
    this.syncRuntime();
    this.hotspots = computeHotspots(weapon.id);
    this.hoveredHotspotId = null;
  }

  private syncRuntime(): void {
    const weapon = this.weapon();
    const owned = Array.from(this.ownedComponents);
    this.sanitizeDraft(this.working, weapon);
    this.runtime = peerResolveRuntime(weapon, this.working, owned);
    this.baseRuntime = peerResolveRuntime(weapon, this.savedSnapshot, owned);
    this.compatibleIds = peerCompatibleIds(weapon, this.components);
  }

  private isDirty(): boolean {
    return !deepEqual(this.working, this.savedSnapshot);
  }

  /**
   * Persist the loadout locally (unless storage === null). When notifyHost is true the
   * onSave callback is invoked FIRST (so the host can adopt the new state), then
   * host.saveOperation() is asked to persist its runtime copy.
   */
  private persistLoadout(notifyHost = false): void {
    this.loadout.updatedAt = Date.now();
    if (this.storage !== null) {
      peerSaveLoadout(this.loadout, this.storage ?? undefined);
    }
    if (notifyHost) {
      try {
        this.onSaveCb?.(cloneDeep(this.loadout));
      } catch {
        /* ignore */
      }
      try {
        this.host?.saveOperation?.();
      } catch {
        /* ignore */
      }
    }
  }

  private stashCurrentWorking(notifyHost: boolean): void {
    const weapon = this.weapon();
    this.sanitizeDraft(this.working, weapon);
    this.loadout.customizations[this.weaponId] = cloneDeep(this.working);
    this.savedSnapshot = cloneDeep(this.working);
    this.baseRuntime = peerResolveRuntime(weapon, this.savedSnapshot, Array.from(this.ownedComponents));
    this.lastSavedAt = Date.now();
    this.persistLoadout(notifyHost);
  }

  /** Explicit SAVE: commit working copy, persist, notify callbacks and host. */
  private save(): void {
    this.finishLiveEdit(false);
    const weapon = this.weapon();
    const wasDirty = this.isDirty();
    this.stashCurrentWorking(true);
    this.cue('combo_bank', 0.9);
    const msg = wasDirty ? `${this.working.name} saved. The ledger is up to date.` : 'Already saved. The ledger appreciates the enthusiasm.';
    this.toast(msg, 'success');
    this.announce(msg);
    this.rebuildBeforeModelIfNeeded();
    this.renderAll(true);
  }

  // =========================================================================
  // Working-copy mutation + undo/redo
  // =========================================================================

  private applyChange(mutator: (draft: WeaponCustomization) => void, opts: { focus?: boolean; scroll?: boolean } = {}): boolean {
    this.finishLiveEdit(false);
    const draft = this.history.current;
    mutator(draft);
    this.sanitizeDraft(draft, this.weapon());
    const changed = this.history.push(draft);
    if (!changed) {
      this.working = this.history.current;
      return false;
    }
    this.working = this.history.current;
    this.afterWorkingChanged(opts);
    return true;
  }

  private afterWorkingChanged(opts: { focus?: boolean; scroll?: boolean } = {}): void {
    this.syncRuntime();
    this.applyLiveAppearance();
    this.renderAll(opts.focus !== false);
  }

  private undo(): void {
    this.finishLiveEdit(true);
    const prev = this.history.undo();
    if (prev === null) {
      this.toast('Nothing to undo. The paint is still wet, not magic.', 'info');
      return;
    }
    this.working = prev;
    this.syncRuntime();
    this.applyLiveAppearance();
    this.renderAll(true);
    this.cue('ui_back', 0.8);
    this.announce('Undone.');
  }

  private redo(): void {
    this.finishLiveEdit(true);
    const next = this.history.redo();
    if (next === null) {
      this.toast('Nothing to redo. Forward is the only way.', 'info');
      return;
    }
    this.working = next;
    this.syncRuntime();
    this.applyLiveAppearance();
    this.renderAll(true);
    this.cue('ui_select', 0.7);
    this.announce('Redone.');
  }

  /** Begin a live edit session (slider drags, color pickers, sticker drags). */
  private beginLiveEdit(): void {
    if (this.liveBase) return;
    this.liveBase = this.history.current;
  }

  /** Mutate the working copy without touching history (live feedback). */
  private updateLive(mutator: (draft: WeaponCustomization) => void): void {
    if (!this.liveBase) this.beginLiveEdit();
    const draft = cloneDeep(this.liveBase as WeaponCustomization);
    mutator(draft);
    this.sanitizeDraft(draft, this.weapon());
    this.working = draft;
    this.syncRuntime();
    this.applyLiveAppearance();
    this.updateChromeLive();
    if (this.livePanelUpdater) {
      try {
        this.livePanelUpdater();
      } catch {
        /* ignore */
      }
    }
    this.liveInspectorUpdate();
  }

  /** Commit a live edit session into the undo history. */
  private finishLiveEdit(silent: boolean): void {
    if (!this.liveBase) return;
    const base = this.liveBase;
    this.liveBase = null;
    if (deepEqual(base, this.working)) {
      this.working = this.history.current;
      return;
    }
    this.history.push(this.working);
    this.working = this.history.current;
    this.syncRuntime();
    if (!silent) {
      this.applyLiveAppearance();
      this.renderAll(true);
    }
  }

  private resetToDefaults(): void {
    const weapon = this.weapon();
    const defaults = peerRestoreDefaults(weapon);
    defaults.name = sanitizeWeaponName(defaults.name, weapon.name);
    const changed = this.applyChange((draft) => {
      const name = draft.name;
      draft.paint = cloneDeep(defaults.paint);
      draft.modules = cloneDeep(defaults.modules);
      draft.stickers = cloneDeep(defaults.stickers);
      draft.charmId = defaults.charmId;
      draft.decalId = defaults.decalId;
      draft.upgradeTier = defaults.upgradeTier;
      draft.name = sanitizeWeaponName(name, defaults.name);
    });
    if (changed) {
      this.cue('ui_back', 0.8);
      this.toast('Back to factory spec. The warranty is void either way.', 'info');
    } else {
      this.toast('Already factory fresh. Enjoy the new-paint smell.', 'info');
    }
  }

  private randomizeAppearance(): void {
    const weapon = this.weapon();
    const seed = (Math.imul(++this.randomizeCount, 2654435761) ^ 0x9e3779b9) >>> 0;
    const owned = Array.from(this.ownedComponents);
    const next = peerRandomizeCustomization(weapon, this.working, owned, seed);
    const changed = this.applyChange((draft) => {
      const name = draft.name;
      Object.assign(draft, cloneDeep(next));
      draft.name = sanitizeWeaponName(name, weapon.name);
    });
    this.cue('ui_apply', 0.8);
    this.toast(changed ? `Dice rolled. Seed #${this.randomizeCount} — new look, same questionable taste.` : 'Dice rolled a duplicate. The universe wants you to keep this look.', 'info');
    this.announce(`Randomized appearance, seed ${this.randomizeCount}.`);
  }

  // =========================================================================
  // Navigation: tabs, weapons, compare, hotspots
  // =========================================================================

  private switchTab(tab: WorkbenchTabId, opts: { focusTab?: boolean } = {}): void {
    if (!TAB_BY_ID[tab]) return;
    if (this.activeTab === tab) {
      this.renderAll(true);
      return;
    }
    this.finishLiveEdit(false);
    this.activeTab = tab;
    this.lastTabChangeAt = Date.now();
    this.livePanelUpdater = null;
    if (tab === 'energy' || tab === 'tricks' || tab === 'appearance' || tab === 'charms' || tab === 'paint' || tab === 'stickers') {
      // keep selectedModuleCategory but make sure it's relevant to the tab
      const relevant = this.categoriesForTab(tab);
      if (relevant.length > 0 && !relevant.includes(this.selectedModuleCategory) && tab !== 'paint' && tab !== 'stickers') {
        this.selectedModuleCategory = relevant[0];
      }
    }
    this.frameCameraGoal();
    this.cue('ui_move', 0.6);
    const activeEl = document.activeElement as HTMLElement | null;
    const keepTabFocus = Boolean(opts.focusTab || (activeEl && activeEl.classList && activeEl.classList.contains('ok-tabbtn')));
    this.renderAll(!keepTabFocus ? true : false);
    this.announce(`${TAB_BY_ID[tab].label} tab.`);
    const panelBody = this.panelBodyEl;
    if (panelBody) panelBody.scrollTop = 0;
    if (keepTabFocus) {
      try {
        this.tabButtons.get(tab)?.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    }
  }

  private categoriesForTab(tab: WorkbenchTabId): ComponentCategory[] {
    switch (tab) {
      case 'energy':
        return [...ENERGY_CATEGORIES];
      case 'tricks':
        return [...TRICK_CATEGORIES];
      case 'appearance':
        return [...APPEARANCE_CATEGORIES];
      case 'charms':
        return ['charm', 'decal'];
      case 'stickers':
        return ['decal'];
      default:
        return [];
    }
  }

  /** Select a weapon on the bench (previews locked weapons; stashes dirty work first). */
  private selectWeapon(id: string, opts: { equip?: boolean; silent?: boolean } = {}): void {
    const weapon = this.weaponMap.get(id);
    if (!weapon) return;
    this.finishLiveEdit(false);

    if (id === this.weaponId) {
      if (opts.equip) this.equipWeapon(id, true);
      return;
    }

    // stash unsaved tweaks for the weapon we're leaving
    if (this.isDirty()) {
      this.stashCurrentWorking(true);
      if (!opts.silent) this.toast(`Unsaved tweaks for ${this.weapon().name} stashed in the ledger.`, 'info');
    }

    this.weaponId = id;
    this.initEditingForWeapon(id);
    this.spawnT = 0;
    this.yawTarget = -0.34;
    this.tiltTarget = 0.05;
    this.zoomTarget = 1;
    this.pendingScrollCategory = null;
    this.selectedPlacementIndex = null;
    this.livePanelUpdater = null;
    this.subview = null;
    this.renamingPresetId = null;

    this.rebuildModels();
    this.frameCameraGoal();
    this.syncStickerPlanes();
    if (opts.equip && this.isWeaponOwned(id)) this.equipWeapon(id, false);
    this.applyFallbackPreview();
    this.renderAll(false);
    this.updateHotspotPositions();
    this.stepScene(0.016, true);
    if (!opts.silent) this.cue('ui_select', 0.8);
    this.announce(`Now inspecting ${weapon.name}.`);
  }

  private equipWeapon(id: string, render = true): void {
    const weapon = this.weaponMap.get(id);
    if (!weapon) return;
    if (!this.isWeaponOwned(id)) {
      this.toast(`LOCKED: ${unlockHint(weapon.unlock)}`, 'warning');
      this.cue('ui_back', 0.5);
      return;
    }
    const changed = this.loadout.activeWeaponId !== id;
    this.loadout.activeWeaponId = id;
    this.persistLoadout(true);
    this.cue('ui_apply', 0.8);
    this.toast(changed ? `${weapon.name} is now your equipped primary.` : `${weapon.name} is already riding shotgun.`, 'success');
    this.announce(`${weapon.name} equipped.`);
    if (render) this.renderAll(true);
  }

  private toggleFavorite(id: string): void {
    const weapon = this.weaponMap.get(id);
    if (!weapon) return;
    const idx = this.loadout.favorites.indexOf(id);
    if (idx >= 0) this.loadout.favorites.splice(idx, 1);
    else this.loadout.favorites.push(id);
    this.persistLoadout(true);
    this.cue('ui_select', 0.6);
    this.renderAll(true);
  }

  private cycleCompare(): void {
    this.compareMode = this.compareMode === 'off' ? 'split' : this.compareMode === 'split' ? 'overlay' : 'off';
    this.rebuildModels();
    this.frameCameraGoal();
    this.syncStickerPlanes();
    this.applyLiveAppearance();
    this.cue('ui_select', 0.7);
    const labels: Record<WorkbenchCompareMode, string> = {
      off: 'Comparison off. Solo beauty shot.',
      split: 'Side-by-side comparison: saved build on the left, live build on the right.',
      overlay: 'Overlay comparison: saved build shown as a ghost.',
    };
    this.toast(labels[this.compareMode], 'info');
    this.announce(labels[this.compareMode]);
    this.renderAll(true);
    this.stepScene(0.016, true);
  }

  private setCompareMode(mode: WorkbenchCompareMode): void {
    if (this.compareMode === mode) return;
    this.compareMode = mode;
    this.rebuildModels();
    this.frameCameraGoal();
    this.syncStickerPlanes();
    this.applyLiveAppearance();
    this.renderAll(true);
    this.stepScene(0.016, true);
  }

  private resetView(): void {
    this.yawTarget = -0.34;
    this.tiltTarget = 0.05;
    this.zoomTarget = 1;
    this.yawVel = 0;
    this.tiltVel = 0;
    this.frameCameraGoal();
    this.cue('pop', 0.5);
    this.announce('Camera reset.');
  }

  /** Click/hover on a weapon hotspot: jump to its tab + category. */
  private activateHotspot(id: HotspotId): void {
    const spot = this.hotspots.find((h) => h.id === id);
    if (!spot) return;
    this.selectedModuleCategory = spot.category;
    this.pendingScrollCategory = spot.category;
    this.cue('ui_select', 0.8);
    if (this.activeTab !== spot.tab) {
      this.finishLiveEdit(false);
      this.activeTab = spot.tab;
      this.livePanelUpdater = null;
      this.frameCameraGoal();
      this.renderAll(false);
      this.announce(`${spot.label}: opening ${TAB_BY_ID[spot.tab].label}.`);
    } else {
      this.renderAll(false);
    }
    this.scrollPanelToPendingCategory();
  }

  private pickCategory(cat: ComponentCategory, opts: { scroll?: boolean } = {}): void {
    this.selectedModuleCategory = cat;
    const tab = categoryTab(cat);
    this.pendingScrollCategory = opts.scroll === false ? null : cat;
    if (this.activeTab !== tab) {
      this.activeTab = tab;
      this.livePanelUpdater = null;
      this.frameCameraGoal();
    }
    this.renderAll(false);
    this.scrollPanelToPendingCategory();
  }

  private scrollPanelToPendingCategory(): void {
    const cat = this.pendingScrollCategory;
    this.pendingScrollCategory = null;
    if (!cat || !this.panelBodyEl) return;
    const section = this.panelBodyEl.querySelector<HTMLElement>(`[data-cat="${cat}"]`);
    if (section) {
      const top = section.offsetTop - this.panelBodyEl.offsetTop - 6;
      this.panelBodyEl.scrollTop = Math.max(0, top);
    }
  }

  // =========================================================================
  // Module equip logic (shared by cards, inspector, customization quick chips)
  // =========================================================================

  private moduleStatus(comp: ComponentDefinition): { usable: boolean; equipped: boolean; compatible: boolean; owned: boolean; reason: string } {
    const weapon = this.weapon();
    const equipped = this.working.modules?.[comp.category] === comp.id;
    const owned = this.isComponentOwned(comp.id);
    const compatible = this.compatibleIds.has(comp.id) && (weapon.compatibleCategories ?? []).includes(comp.category);
    let reason = '';
    if (!owned) reason = `LOCKED — ${unlockHint(comp.unlock)}`;
    else if (!compatible) reason = `Won't fit ${weapon.name}: ${familyLabel(weapon.family)} frames can't take this module.`;
    return { usable: owned && compatible, equipped, compatible, owned, reason };
  }

  private toggleModule(comp: ComponentDefinition, opts: { silent?: boolean } = {}): void {
    const status = this.moduleStatus(comp);
    if (!status.usable) {
      this.cue('ui_back', 0.5);
      this.toast(status.reason || 'This module cannot be fitted.', 'warning');
      this.announce(status.reason);
      return;
    }
    this.selectedModuleCategory = comp.category;
    const label = categoryLabel(comp.category, this.categoryLabels);
    if (status.equipped) {
      this.applyChange((draft) => {
        draft.modules[comp.category] = null;
      });
      this.cue('ui_back', 0.7);
      this.toast(`${comp.name} pulled from the ${label} slot.`, 'info');
      this.announce(`${comp.name} unequipped.`);
    } else {
      this.applyChange((draft) => {
        draft.modules[comp.category] = comp.id;
      });
      this.cue('ui_apply', 0.85);
      this.toast(`${comp.name} fitted to ${label}. ${this.familyHasTrait(comp) ? 'It fits like it was machined yesterday.' : ''}`.trim(), 'success');
      this.announce(`${comp.name} equipped.`);
    }
  }

  private familyHasTrait(_comp: ComponentDefinition): boolean {
    return false;
  }

  private unequipCategory(cat: ComponentCategory): void {
    if (!this.working.modules?.[cat]) return;
    this.applyChange((draft) => {
      draft.modules[cat] = null;
    });
    this.cue('pop', 0.6);
    this.announce(`${categoryLabel(cat, this.categoryLabels)} module removed.`);
  }

  // =========================================================================
  // Stickers / charms / decals / paint / presets operations
  // =========================================================================

  private placeSticker(stickerId: string, x: number, y: number, opts: { silent?: boolean; select?: boolean } = {}): boolean {
    if (!STICKER_BY_ID[stickerId]) return false;
    if (this.working.stickers.length >= MAX_STICKERS) {
      this.cue('ui_back', 0.5);
      this.toast(`STICKER LIMIT: ${MAX_STICKERS} slaps max. Peel one off before adding more art.`, 'warning');
      return false;
    }
    const rand = seededRandom(`${this.weaponId}:${stickerId}:${this.working.stickers.length}:${Math.round(x * 100)}:${Math.round(y * 100)}`);
    const rotation = Math.round((rand() - 0.5) * 34);
    const scale = 1;
    const idx = this.working.stickers.length;
    const clampedX = clamp(x, 0.06, 0.94);
    const clampedY = clamp(y, 0.06, 0.94);
    const changed = this.applyChange((draft) => {
      draft.stickers.push({ id: stickerId, x: Math.round(clampedX * 1000) / 1000, y: Math.round(clampedY * 1000) / 1000, rotation, scale });
    });
    if (changed) {
      if (opts.select !== false) this.selectedPlacementIndex = idx;
      this.selectedStickerId = stickerId;
      this.cue('pickup', 0.8);
      if (!opts.silent) {
        const def = STICKER_BY_ID[stickerId];
        this.toast(`${def.name} slapped on. ${this.working.stickers.length}/${MAX_STICKERS} stickers used.`, 'success');
        this.announce(`${def.name} sticker placed.`);
      }
    }
    return changed;
  }

  private removeSticker(index: number): void {
    if (index < 0 || index >= this.working.stickers.length) return;
    const def = STICKER_BY_ID[this.working.stickers[index].id];
    this.applyChange((draft) => {
      draft.stickers.splice(index, 1);
    });
    if (this.selectedPlacementIndex !== null) {
      if (this.selectedPlacementIndex === index) this.selectedPlacementIndex = null;
      else if (this.selectedPlacementIndex > index) this.selectedPlacementIndex--;
    }
    this.cue('pop', 0.6);
    this.toast(`${def?.name ?? 'Sticker'} peeled off.`, 'info');
  }

  private clearStickers(): void {
    if (this.working.stickers.length === 0) return;
    this.applyChange((draft) => {
      draft.stickers = [];
    });
    this.selectedPlacementIndex = null;
    this.cue('pop', 0.6);
    this.toast('Sticker bomb removed. Bare shell energy.', 'info');
  }

  /** Catalog-backed charms obey component ownership; novelty trinkets are always available. */
  private charmLock(charmId: string): { locked: boolean; hint: string; comp: ComponentDefinition | null } {
    const comp = this.componentMap.get(charmId);
    if (comp && comp.category === 'charm' && !this.isComponentOwned(comp.id)) {
      return { locked: true, hint: unlockHint(comp.unlock), comp };
    }
    return { locked: false, hint: '', comp: comp && comp.category === 'charm' ? comp : null };
  }

  private decalLock(decalId: string): { locked: boolean; hint: string; comp: ComponentDefinition | null } {
    const comp = this.componentMap.get(decalId);
    if (comp && comp.category === 'decal' && !this.isComponentOwned(comp.id)) {
      return { locked: true, hint: unlockHint(comp.unlock), comp };
    }
    return { locked: false, hint: '', comp: comp && comp.category === 'decal' ? comp : null };
  }

  private toggleCharm(charmId: string): void {
    const def = CHARM_BY_ID[charmId];
    if (!def) return;
    const isOn = this.working.charmId === charmId;
    if (!isOn) {
      const lock = this.charmLock(charmId);
      if (lock.locked) {
        this.cue('ui_back', 0.5);
        const msg = `LOCKED: ${def.name} — ${lock.hint}`;
        this.toast(msg, 'warning');
        this.announce(msg);
        return;
      }
    }
    this.applyChange((draft) => {
      draft.charmId = isOn ? null : charmId;
    });
    this.selectedModuleCategory = 'charm';
    this.cue(isOn ? 'ui_back' : 'ui_apply', 0.75);
    this.toast(isOn ? `${def.name} unhooked.` : `${def.name} now dangles from the charm mount.`, isOn ? 'info' : 'success');
    this.announce(isOn ? `${def.name} unequipped.` : `${def.name} equipped.`);
  }

  private toggleDecal(decalId: string | null): void {
    if (decalId !== null && !DECAL_BY_ID[decalId]) return;
    const isOn = this.working.decalId === decalId;
    const next = isOn || decalId === null ? null : decalId;
    if (next !== null) {
      const lock = this.decalLock(next);
      if (lock.locked) {
        this.cue('ui_back', 0.5);
        const msg = `LOCKED: ${DECAL_BY_ID[next]?.name ?? next} — ${lock.hint}`;
        this.toast(msg, 'warning');
        this.announce(msg);
        return;
      }
    }
    this.applyChange((draft) => {
      draft.decalId = next;
    });
    this.selectedModuleCategory = 'decal';
    this.cue(next ? 'ui_apply' : 'ui_back', 0.7);
    const def = next ? DECAL_BY_ID[next] : null;
    this.toast(def ? `${def.name} decal applied.` : 'Decal stripped. Clean-ish slate.', 'info');
  }

  private equipComponentById(compId: string | null, cat: ComponentCategory): void {
    if (compId === null) {
      this.unequipCategory(cat);
      return;
    }
    const comp = this.componentMap.get(compId);
    if (!comp) return;
    this.toggleModule(comp);
  }

  private setPaintRegionColor(region: PaintRegion, hex: string, live = false): void {
    const norm = normalizeHex(hex);
    if (!norm) return;
    if (live) {
      this.updateLive((draft) => {
        draft.paint[region] = norm;
      });
      return;
    }
    this.applyChange((draft) => {
      draft.paint[region] = norm;
    });
    this.cue('ui_move', 0.5);
  }

  private setFinish(finish: PaintFinish): void {
    if (this.working.paint.finish === finish) return;
    this.applyChange((draft) => {
      draft.paint.finish = finish;
    });
    this.cue('ui_select', 0.6);
  }

  private setPattern(pattern: PaintPattern): void {
    if (this.working.paint.pattern === pattern) return;
    this.applyChange((draft) => {
      draft.paint.pattern = pattern;
    });
    this.cue('ui_select', 0.6);
  }

  private applyScheme(bundle: (typeof COLOR_SCHEME_PRESETS)[number]): void {
    this.applyChange((draft) => {
      draft.paint = applyPaintBundle(draft.paint, bundle);
    });
    this.cue('ui_apply', 0.8);
    this.toast(`${bundle.name} slathered on. ${bundle.blurb}`, 'success');
    this.announce(`${bundle.name} color scheme applied.`);
  }

  private savePresetFromInput(rawName: string): void {
    const weapon = this.weapon();
    const name = sanitizePresetName(rawName.trim() || this.working.name || weapon.name, 'Untitled Banger');
    this.finishLiveEdit(false);
    const now = Date.now();
    const entry = createPresetEntry(name, weapon.id, this.working, now, nextPresetNonce(this.loadout.presets, now));
    this.loadout.presets.unshift(entry);
    this.persistLoadout(true);
    this.presetNameDraft = '';
    this.cue('collectible', 0.85);
    this.toast(`Preset "${entry.name}" bottled and labelled.`, 'success');
    this.announce(`Preset ${entry.name} saved.`);
    this.renderAll(true);
  }

  private applyPresetToBench(preset: LoadoutPreset): void {
    const weapon = this.weaponMap.get(preset.weaponId);
    if (!weapon) {
      this.toast('That preset references a weapon that no longer exists.', 'warning');
      return;
    }
    this.finishLiveEdit(false);
    if (preset.weaponId !== this.weaponId) {
      this.selectWeapon(preset.weaponId, { silent: true });
    }
    const fallback = this.defaultCustomizationFor(this.weaponMap.get(preset.weaponId) as WeaponDefinition);
    const incoming = normalizeCustomization(preset.customization, fallback);
    const changed = this.applyChange((draft) => {
      const currentName = draft.name;
      draft.paint = cloneDeep(incoming.paint);
      draft.modules = cloneDeep(incoming.modules);
      draft.stickers = cloneDeep(incoming.stickers);
      draft.charmId = incoming.charmId;
      draft.decalId = incoming.decalId;
      draft.upgradeTier = incoming.upgradeTier;
      draft.name = sanitizeWeaponName(incoming.name || currentName, this.weapon().name);
    });
    this.selectedPlacementIndex = null;
    this.cue('ui_apply', 0.8);
    this.toast(changed ? `Preset "${preset.name}" loaded onto ${this.weapon().name}.` : `"${preset.name}" already matches the bench.`, changed ? 'success' : 'info');
    this.announce(`Preset ${preset.name} applied.`);
  }

  private togglePresetFavorite(id: string): void {
    const p = this.loadout.presets.find((x) => x.id === id);
    if (!p) return;
    p.favorite = !p.favorite;
    this.persistLoadout(true);
    this.cue('ui_select', 0.6);
    this.renderAll(true);
  }

  private deletePresetById(id: string): void {
    const idx = this.loadout.presets.findIndex((x) => x.id === id);
    if (idx < 0) return;
    const [removed] = this.loadout.presets.splice(idx, 1);
    if (this.renamingPresetId === id) this.cancelRenamePreset(false);
    this.persistLoadout(true);
    this.cue('pop', 0.6);
    this.toast(`Preset "${removed.name}" shredded.`, 'info');
    this.renderAll(true);
  }

  private overwritePresetWithCurrent(id: string): void {
    const p = this.loadout.presets.find((x) => x.id === id);
    if (!p) return;
    this.finishLiveEdit(false);
    p.customization = cloneDeep(this.working);
    p.weaponId = this.weaponId;
    p.createdAt = Date.now();
    this.persistLoadout(true);
    this.cue('combo_bank', 0.75);
    this.toast(`Preset "${p.name}" overwritten with the live bench build.`, 'success');
    this.renderAll(true);
  }

  private commitRenamePreset(id: string, rawName: string): void {
    const p = this.loadout.presets.find((x) => x.id === id);
    if (!p) {
      this.cancelRenamePreset();
      return;
    }
    const clean = sanitizePresetName(rawName, p.name);
    p.name = clean;
    this.renamingPresetId = null;
    this.subview = null;
    this.persistLoadout(true);
    this.cue('ui_select', 0.6);
    this.toast(`Preset renamed to "${clean}".`, 'info');
    this.renderAll(true);
  }

  private cancelRenamePreset(render = true): void {
    this.renamingPresetId = null;
    this.subview = null;
    if (render) this.renderAll(true);
  }

  private startRenamePreset(id: string): void {
    const p = this.loadout.presets.find((x) => x.id === id);
    if (!p) return;
    this.renamingPresetId = id;
    this.subview = 'rename-preset';
    this.renderAll(false);
    const input = this.panelBodyEl.querySelector<HTMLInputElement>('input[data-rename-input]');
    if (input) {
      try {
        input.focus({ preventScroll: true });
        input.select();
        input.scrollIntoView({ block: 'nearest' });
      } catch {
        /* ignore */
      }
    }
  }

  private scrollIntoPanelView(node: HTMLElement): void {
    if (!this.panelBodyEl) return;
    const top = node.offsetTop - this.panelBodyEl.offsetTop - 32;
    this.panelBodyEl.scrollTop = Math.max(0, top);
  }

  // =========================================================================
  // Audio / toast / announcements
  // =========================================================================

  private cue(cue: string, intensity = 1): void {
    try {
      if (this.onAudioCb) this.onAudioCb(cue, intensity);
      else this.host?.playCue?.(cue, intensity);
    } catch {
      /* ignore */
    }
  }

  private toast(text: string, tone: 'info' | 'success' | 'warning' = 'info'): void {
    if (!this.toastEl) return;
    this.toastEl.textContent = text;
    this.toastEl.setAttribute('data-tone', tone);
    this.toastEl.classList.add('is-visible');
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => {
      if (this.toastEl) this.toastEl.classList.remove('is-visible');
    }, 3200);
  }

  private announce(text: string): void {
    if (!this.liveEl) return;
    this.liveEl.textContent = '';
    // Re-set on next tick so screen readers notice repeated messages.
    window.setTimeout(() => {
      if (this.liveEl) this.liveEl.textContent = text;
    }, 30);
  }

  // =========================================================================
  // DOM: overlay shell
  // =========================================================================

  private buildOverlay(): void {
    const overlay = el('div', {
      class: 'ok-workbench',
      attrs: { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Arsenal Workbench', 'data-view': '3d', 'data-compare': 'off' },
    });
    overlay.hidden = true;
    this.overlay = overlay;

    const shell = el('div', { class: 'ok-shell' });
    this.shellEl = shell;

    shell.appendChild(this.buildHeader());
    shell.appendChild(this.buildRail());
    shell.appendChild(this.buildStage());
    shell.appendChild(this.buildInspector());
    shell.appendChild(this.buildTabbar());

    this.toastEl = el('div', { class: 'ok-toast', attrs: { role: 'status', 'aria-live': 'off' } });
    this.liveEl = el('div', { class: 'ok-live', attrs: { 'aria-live': 'polite', 'aria-atomic': 'true' } });

    overlay.appendChild(el('div', { class: 'ok-backdrop', attrs: { 'aria-hidden': 'true' } }));
    overlay.appendChild(shell);
    overlay.appendChild(this.toastEl);
    overlay.appendChild(this.liveEl);

    overlay.addEventListener('keydown', this.onOverlayKeyDown);
    const stop = (e: Event) => e.stopPropagation();
    for (const type of ['pointerdown', 'pointerup', 'pointermove', 'pointercancel', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu']) {
      overlay.addEventListener(type, stop);
    }
    overlay.addEventListener('wheel', stop, { passive: true });
    overlay.addEventListener('touchstart', stop, { passive: true });
    overlay.addEventListener('touchmove', stop, { passive: true });

    this.root.appendChild(overlay);
  }

  private buildHeader(): HTMLElement {
    this.nameInput = el('input', {
      class: 'ok-name-input',
      fkey: 'name-input',
      attrs: {
        type: 'text',
        maxlength: WEAPON_NAME_MAX,
        spellcheck: 'false',
        autocomplete: 'off',
        'aria-label': 'Build name',
        placeholder: 'Name this beast',
      },
    });
    this.nameInput.addEventListener('input', () => this.onNameInput());
    this.nameInput.addEventListener('change', () => this.onNameCommit());
    this.nameInput.addEventListener('keydown', (e) => {
      const ke = e as KeyboardEvent;
      if (ke.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        this.nameInput.blur();
      }
    });
    this.nameInput.addEventListener('blur', () => this.onNameCommit());

    this.headRarityEl = el('span', { class: 'ok-chip ok-rarity' });
    this.headFamilyEl = el('span', { class: 'ok-chip' });
    this.headLockEl = el('span', { class: 'ok-chip ok-chip--lock' });
    this.headEquippedEl = el('span', { class: 'ok-chip ok-chip--equipped' });
    this.dirtyEl = el('span', { class: 'ok-dirty', attrs: { 'aria-live': 'off' } });

    this.undoBtn = this.iconButton('undo', 'Undo (Ctrl+Z)', () => this.undo(), 'hdr-undo');
    this.redoBtn = this.iconButton('redo', 'Redo (Ctrl+Y)', () => this.redo(), 'hdr-redo');
    this.saveBtn = el(
      'button',
      { class: 'ok-btn ok-btn--primary ok-savebtn', fkey: 'hdr-save', attrs: { type: 'button', title: 'Save build (ledger + autosave)' }, on: { click: () => this.save() } },
      el('span', { class: 'ok-ico-wrap', html: okIcon('save') }),
      el('span', { text: 'SAVE BUILD' }),
    );
    const closeBtn = el(
      'button',
      { class: 'ok-btn ok-btn--ghost ok-closebtn', fkey: 'hdr-close', attrs: { type: 'button', title: 'Back to garage (Esc)' }, on: { click: () => this.close() } },
      el('span', { class: 'ok-ico-wrap', html: okIcon('close') }),
      el('span', { text: 'BACK TO GARAGE' }),
      el('kbd', { text: 'ESC' }),
    );

    return el(
      'header',
      { class: 'ok-header' },
      el(
        'div',
        { class: 'ok-brand' },
        el('span', { class: 'ok-brand__kicker', html: 'OPERATION KICKFLIP <i>//</i> GARAGE BAY 04' }),
        el('div', { class: 'ok-brand__title', html: 'ARSENAL <b>WORKBENCH</b>' }),
      ),
      el(
        'div',
        { class: 'ok-headweapon' },
        el('label', { class: 'ok-namewrap' }, el('span', { class: 'ok-name-label', text: 'BUILD NAME' }), this.nameInput),
        el('div', { class: 'ok-headchips' }, this.headRarityEl, this.headFamilyEl, this.headLockEl, this.headEquippedEl),
      ),
      el('div', { class: 'ok-headactions' }, this.dirtyEl, this.undoBtn, this.redoBtn, this.saveBtn, closeBtn),
    );
  }

  private iconButton(icon: string, title: string, onClick: () => void, fkey?: string, extraClass = ''): HTMLButtonElement {
    return el('button', {
      class: `ok-iconbtn ${extraClass}`.trim(),
      fkey,
      title,
      attrs: { type: 'button', 'aria-label': title },
      on: { click: onClick },
      html: okIcon(icon),
    });
  }

  private buildRail(): HTMLElement {
    this.railBodyEl = el('div', { class: 'ok-rail__body' });
    return el('aside', { class: 'ok-rail', attrs: { 'aria-label': 'Arsenal selector' } }, this.railBodyEl);
  }

  private buildStage(): HTMLElement {
    // --- viewport -----------------------------------------------------------
    this.canvasEl = el('canvas', { class: 'ok-canvas', attrs: { 'aria-label': '3D weapon preview' } });
    this.fallbackStageEl = el('div', { class: 'ok-fallback__stage' });
    this.fallbackEl = el(
      'div',
      { class: 'ok-fallback', attrs: { 'aria-hidden': 'true' } },
      el('div', { class: 'ok-fallback__floor' }),
      this.fallbackStageEl,
    );
    this.fallbackEl.hidden = true;

    this.hotspotsEl = el('div', { class: 'ok-hotspots', attrs: { role: 'group', 'aria-label': 'Weapon hotspots' } });
    this.buildHotspotButtons();

    this.hotspotTipEl = el('div', { class: 'ok-hotspot-tip', attrs: { role: 'tooltip' } });
    this.hotspotTipEl.hidden = true;

    this.vpKickerEl = el('span', { class: 'ok-vp-kicker' });
    this.vpNameEl = el('h2', { class: 'ok-vp-name' });
    this.vpTaglineEl = el('p', { class: 'ok-vp-tagline' });
    this.vpChipsEl = el('div', { class: 'ok-vp-chips' });
    this.vpBadgesEl = el('div', { class: 'ok-vp-badges' });
    this.vpHintEl = el('div', { class: 'ok-vp-hint' });

    this.compareBtn = el('button', {
      class: 'ok-vpbtn ok-vpbtn--compare',
      fkey: 'vp-compare',
      attrs: { type: 'button', title: 'Cycle comparison: off / side-by-side / overlay' },
      on: { click: () => this.cycleCompare() },
    });
    const resetBtn = el('button', {
      class: 'ok-vpbtn',
      fkey: 'vp-reset',
      attrs: { type: 'button', title: 'Reset camera' },
      on: { click: () => this.resetView() },
    }, el('span', { class: 'ok-ico-wrap', html: okIcon('reset') }), el('span', { text: 'RESET VIEW' }));
    const randomBtn = el('button', {
      class: 'ok-vpbtn',
      fkey: 'vp-random',
      attrs: { type: 'button', title: 'Randomize appearance (deterministic dice)' },
      on: { click: () => this.randomizeAppearance() },
    }, el('span', { class: 'ok-ico-wrap', html: okIcon('dice') }), el('span', { text: 'DICE' }));
    const restoreBtn = el('button', {
      class: 'ok-vpbtn',
      fkey: 'vp-restore',
      attrs: { type: 'button', title: 'Restore factory defaults (undoable)' },
      on: { click: () => this.resetToDefaults() },
    }, el('span', { class: 'ok-ico-wrap', html: okIcon('undo') }), el('span', { text: 'FACTORY' }));
    const vpUndo = this.iconButton('undo', 'Undo (Ctrl+Z)', () => this.undo(), 'vp-undo', 'ok-vpbtn ok-vpbtn--icon');
    const vpRedo = this.iconButton('redo', 'Redo (Ctrl+Y)', () => this.redo(), 'vp-redo', 'ok-vpbtn ok-vpbtn--icon');

    this.vpActionsEl = el('div', { class: 'ok-vp-actions' }, this.compareBtn, resetBtn, randomBtn, restoreBtn, vpUndo, vpRedo);

    this.compareTagsEl = el(
      'div',
      { class: 'ok-compare-tags' },
      el('span', { class: 'ok-compare-tag ok-compare-tag--before', text: 'BEFORE · SAVED BUILD' }),
      el('span', { class: 'ok-compare-tag ok-compare-tag--after', text: 'AFTER · LIVE BUILD' }),
    );
    this.compareTagsEl.hidden = true;

    this.viewportEl = el(
      'div',
      { class: 'ok-viewport', attrs: { 'data-view': '3d', 'data-compare': 'off' } },
      this.canvasEl,
      this.fallbackEl,
      el('div', { class: 'ok-vp-vignette', attrs: { 'aria-hidden': 'true' } }),
      this.hotspotsEl,
      el(
        'div',
        { class: 'ok-vp-top' },
        el('div', { class: 'ok-vp-title' }, this.vpKickerEl, this.vpNameEl, this.vpTaglineEl, this.vpChipsEl),
        this.vpBadgesEl,
      ),
      this.hotspotTipEl,
      this.compareTagsEl,
      el('div', { class: 'ok-vp-bottom' }, this.vpHintEl, this.vpActionsEl),
    );

    // --- panel -------------------------------------------------------------
    this.panelBodyEl = el('div', { class: 'ok-panel__body', attrs: { role: 'tabpanel', id: 'ok-panel-body', tabindex: '-1' } });
    const panel = el('section', { class: 'ok-panel', attrs: { 'aria-label': 'Workbench station' } }, this.panelBodyEl);

    return el('main', { class: 'ok-stage' }, this.viewportEl, panel);
  }

  private buildInspector(): HTMLElement {
    this.inspectorBodyEl = el('div', { class: 'ok-inspector__body' });
    return el('aside', { class: 'ok-inspector', attrs: { 'aria-label': 'Live stats and fitted modules' } }, this.inspectorBodyEl);
  }

  private buildTabbar(): HTMLElement {
    this.tabbarEl = el('nav', { class: 'ok-tabbar__tabs', attrs: { role: 'tablist', 'aria-label': 'Workbench stations' } });
    this.tabButtons.clear();
    for (const tab of WORKBENCH_TABS) {
      const btn = el(
        'button',
        {
          class: 'ok-tabbtn',
          fkey: `tab-${tab.id}`,
          attrs: { type: 'button', role: 'tab', id: `ok-tab-${tab.id}`, 'aria-controls': 'ok-panel-body', 'aria-selected': 'false', title: tab.blurb },
          on: { click: () => this.switchTab(tab.id) },
        },
        el('span', { class: 'ok-tabbtn__key', text: tab.key }),
        el('span', { class: 'ok-tabbtn__label', text: tab.label }),
      );
      this.tabButtons.set(tab.id, btn);
      this.tabbarEl.appendChild(btn);
    }
    const hints = el(
      'div',
      { class: 'ok-tabbar__hints', attrs: { 'aria-hidden': 'true' } },
      el('span', { html: '<kbd>1</kbd>–<kbd>0</kbd> STATIONS' }),
      el('span', { html: '<kbd>Q</kbd>/<kbd>E</kbd> CYCLE' }),
      el('span', { html: '<kbd>CTRL</kbd>+<kbd>Z</kbd> UNDO' }),
    );
    return el('footer', { class: 'ok-tabbar' }, this.tabbarEl, hints);
  }

  // =========================================================================
  // Hotspot DOM buttons + tooltip
  // =========================================================================

  private buildHotspotButtons(): void {
    this.hotspotsEl.replaceChildren();
    this.hotspotButtons.clear();
    for (const spec of HOTSPOT_SPECS) {
      const btn = el(
        'button',
        {
          class: 'ok-hotspot',
          fkey: `hotspot-${spec.id}`,
          attrs: { type: 'button', 'data-hotspot': spec.id, 'aria-label': `${spec.label} hotspot` },
        },
        el('span', { class: 'ok-hotspot__dot', html: okIcon(spec.icon) }),
        el('span', { class: 'ok-hotspot__label', text: spec.shortLabel }),
      );
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.activateHotspot(spec.id);
      });
      btn.addEventListener('pointerenter', () => this.setHoveredHotspot(spec.id));
      btn.addEventListener('pointerleave', () => this.clearHoveredHotspot(spec.id));
      btn.addEventListener('focus', () => this.setHoveredHotspot(spec.id));
      btn.addEventListener('blur', () => this.clearHoveredHotspot(spec.id));
      this.hotspotButtons.set(spec.id, btn);
      this.hotspotsEl.appendChild(btn);
    }
  }

  private hotspotFor(id: HotspotId): HotspotDescriptor | undefined {
    return this.hotspots.find((h) => h.id === id);
  }

  private moduleNameForCategory(cat: ComponentCategory): string {
    if (cat === 'charm') return this.working.charmId ? CHARM_BY_ID[this.working.charmId]?.name ?? 'Charm fitted' : 'Nothing hanging';
    if (cat === 'decal') return this.working.decalId ? DECAL_BY_ID[this.working.decalId]?.name ?? 'Decal applied' : 'Bare shell';
    const id = this.working.modules?.[cat];
    if (!id) return 'Slot empty';
    return this.componentMap.get(id)?.name ?? 'Module fitted';
  }

  private setHoveredHotspot(id: HotspotId): void {
    if (this.hoveredHotspotId === id) return;
    this.hoveredHotspotId = id;
    this.updateHotspotStates();
    this.cue('ui_move', 0.25);
  }

  private clearHoveredHotspot(id: HotspotId): void {
    if (this.hoveredHotspotId !== id) return;
    this.hoveredHotspotId = null;
    this.updateHotspotStates();
  }

  private updateHotspotStates(): void {
    const hovered = this.hoveredHotspotId;
    for (const [id, btn] of this.hotspotButtons) {
      const spot = this.hotspotFor(id);
      btn.classList.toggle('is-hover', hovered === id);
      btn.classList.toggle('is-current', Boolean(spot && spot.category === this.selectedModuleCategory));
    }
    this.updateHotspotTip();
  }

  private updateHotspotTip(): void {
    if (!this.hotspotTipEl) return;
    const id = this.hoveredHotspotId;
    if (!id) {
      this.hotspotTipEl.hidden = true;
      return;
    }
    const spot = this.hotspotFor(id);
    const btn = this.hotspotButtons.get(id);
    if (!spot || !btn) {
      this.hotspotTipEl.hidden = true;
      return;
    }
    const tab = TAB_BY_ID[spot.tab];
    clearNode(this.hotspotTipEl);
    this.hotspotTipEl.appendChild(el('span', { class: 'ok-tip__kicker', text: `${spot.label.toUpperCase()} · CLICK TO OPEN ${tab.label.toUpperCase()}` }));
    this.hotspotTipEl.appendChild(el('span', { class: 'ok-tip__hint', text: spot.hint }));
    this.hotspotTipEl.appendChild(el('span', { class: 'ok-tip__now', text: `Now fitted: ${this.moduleNameForCategory(spot.category)}` }));
    this.hotspotTipEl.hidden = false;

    const vw = this.viewportEl.clientWidth || 600;
    const vh = this.viewportEl.clientHeight || 360;
    const bx = btn.offsetLeft;
    const by = btn.offsetTop;
    const tipW = 236;
    const tipH = 96;
    let left = bx + 18;
    if (left + tipW > vw - 8) left = bx - tipW - 14;
    left = clamp(left, 8, Math.max(8, vw - tipW - 8));
    let top = by - tipH - 10;
    if (top < 64) top = by + 26;
    top = clamp(top, 56, Math.max(56, vh - tipH - 8));
    this.hotspotTipEl.style.left = `${Math.round(left)}px`;
    this.hotspotTipEl.style.top = `${Math.round(top)}px`;
  }

  private updateHotspotPositions(): void {
    if (!this.hotspotsEl) return;
    const vw = this.viewportEl.clientWidth || 1;
    const vh = this.viewportEl.clientHeight || 1;
    const use3d = this.viewMode === '3d' && this.camera && this.sceneInitialized && this.viewportEl.getAttribute('data-view') === '3d';
    if (use3d && this.camera) {
      for (const spot of this.hotspots) {
        const btn = this.hotspotButtons.get(spot.id);
        const entry = this.anchors.find((a) => a.descriptor.id === spot.id);
        if (!btn || !entry) continue;
        const p = new THREE.Vector3();
        entry.anchor.getWorldPosition(p);
        p.project(this.camera);
        const onScreen = p.z > -1 && p.z < 1 && Math.abs(p.x) < 1.12 && Math.abs(p.y) < 1.12;
        btn.classList.toggle('is-offscreen', !onScreen);
        const x = (p.x * 0.5 + 0.5) * vw;
        const y = (-p.y * 0.5 + 0.5) * vh;
        btn.style.left = `${x.toFixed(1)}px`;
        btn.style.top = `${y.toFixed(1)}px`;
      }
    } else {
      for (const spot of this.hotspots) {
        const btn = this.hotspotButtons.get(spot.id);
        if (!btn) continue;
        btn.classList.remove('is-offscreen');
        btn.style.left = `${spot.screen.x}%`;
        btn.style.top = `${spot.screen.y}%`;
      }
    }
    this.updateHotspotStates();
  }

  // =========================================================================
  // Rendering orchestration
  // =========================================================================

  private captureFocusKey(): string | null {
    const active = document.activeElement as HTMLElement | null;
    if (!active || !this.overlay.contains(active)) return null;
    return active.getAttribute('data-fkey');
  }

  private restoreFocusKey(key: string | null): void {
    if (!key) return;
    const nodes = this.overlay.querySelectorAll<HTMLElement>('[data-fkey]');
    for (const node of Array.from(nodes)) {
      if (node.getAttribute('data-fkey') !== key) continue;
      if (node.hasAttribute('disabled')) return;
      if (node.closest('[hidden]')) return;
      try {
        node.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
      return;
    }
  }

  private renderAll(preserveFocus = true): void {
    if (!this.overlay) return;
    const activeBefore = document.activeElement as HTMLElement | null;
    const hadFocus = Boolean(activeBefore && this.overlay.contains(activeBefore));
    const fkey = preserveFocus ? this.captureFocusKey() : null;
    this.renderChrome();
    this.renderRail();
    this.renderPanel();
    this.renderInspector();
    this.updateHotspotPositions();
    this.applyFallbackPreview();
    if (fkey) this.restoreFocusKey(fkey);
    if (this.openFlag && (hadFocus || fkey)) {
      const now = document.activeElement as HTMLElement | null;
      if (!now || now === document.body || !this.overlay.contains(now)) {
        // The focused control was rebuilt away: park focus on the active station tab so
        // keyboard shortcuts and the Tab focus trap keep working.
        try {
          (this.tabButtons.get(this.activeTab) ?? this.overlay).focus({ preventScroll: true });
        } catch {
          /* ignore */
        }
      }
    }
    // Any UI change shows up on the 3D bench immediately, even before the next frame tick.
    if (this.openFlag && this.sceneInitialized) {
      this.stepScene(0.012, false);
      this.updateHotspotPositions();
    }
  }

  /** Cheap in-place updates used during live edits (no DOM rebuild). */
  private updateChromeLive(): void {
    this.renderChrome();
  }

  private liveInspectorUpdate(): void {
    this.renderInspector();
  }

  // =========================================================================
  // Header / chrome rendering
  // =========================================================================

  private renderChrome(): void {
    const weapon = this.weapon();
    const dirty = this.isDirty();
    const owned = this.isWeaponOwned(weapon.id);
    const equipped = this.isEquippedWeapon(weapon.id);
    const rarity = rarityMeta(weapon.rarity);
    const buildName = this.working.name || weapon.name;

    if (this.nameInput && document.activeElement !== this.nameInput) {
      this.nameInput.value = buildName;
    }
    if (this.headRarityEl) {
      this.headRarityEl.textContent = rarity.label.toUpperCase();
      this.headRarityEl.style.setProperty('--rarity', rarity.color);
    }
    if (this.headFamilyEl) this.headFamilyEl.textContent = familyLabel(weapon.family).toUpperCase();
    if (this.headLockEl) {
      this.headLockEl.textContent = owned ? 'OWNED' : 'LOCKED PREVIEW';
      this.headLockEl.classList.toggle('is-locked', !owned);
      this.headLockEl.classList.toggle('is-owned', owned);
    }
    if (this.headEquippedEl) {
      this.headEquippedEl.textContent = equipped ? 'EQUIPPED' : 'ON THE BENCH';
      this.headEquippedEl.classList.toggle('is-equipped', equipped);
    }
    if (this.dirtyEl) {
      this.dirtyEl.textContent = dirty ? 'UNSAVED INK' : 'LEDGER CLEAN';
      this.dirtyEl.classList.toggle('is-dirty', dirty);
    }
    const canUndo = this.history ? this.history.canUndo() : false;
    const canRedo = this.history ? this.history.canRedo() : false;
    for (const b of Array.from(this.overlay.querySelectorAll<HTMLButtonElement>('[data-act="undo"]'))) b.disabled = !canUndo;
    for (const b of Array.from(this.overlay.querySelectorAll<HTMLButtonElement>('[data-act="redo"]'))) b.disabled = !canRedo;
    if (this.undoBtn) {
      this.undoBtn.disabled = !canUndo;
      this.undoBtn.setAttribute('data-act', 'undo');
    }
    if (this.redoBtn) {
      this.redoBtn.disabled = !canRedo;
      this.redoBtn.setAttribute('data-act', 'redo');
    }
    const vpUndo = this.overlay.querySelector<HTMLButtonElement>('[data-fkey="vp-undo"]');
    const vpRedo = this.overlay.querySelector<HTMLButtonElement>('[data-fkey="vp-redo"]');
    if (vpUndo) {
      vpUndo.disabled = !canUndo;
      vpUndo.setAttribute('data-act', 'undo');
    }
    if (vpRedo) {
      vpRedo.disabled = !canRedo;
      vpRedo.setAttribute('data-act', 'redo');
    }
    if (this.saveBtn) this.saveBtn.classList.toggle('is-dirty', dirty);

    // --- viewport overlays ---------------------------------------------------
    if (this.vpKickerEl) this.vpKickerEl.textContent = `ON THE BENCH · ${weapon.name.toUpperCase()}`;
    if (this.vpNameEl) this.vpNameEl.textContent = buildName;
    if (this.vpTaglineEl) this.vpTaglineEl.textContent = `\u201c${weapon.tagline}\u201d`;

    if (this.vpChipsEl) {
      clearNode(this.vpChipsEl);
      const tier = floorTier(this.working.upgradeTier, weapon.upgradeTiers ? weapon.upgradeTiers.length : 0);
      const tierName = tier > 0 && weapon.upgradeTiers?.[tier - 1] ? weapon.upgradeTiers[tier - 1].name : 'Stock Tier';
      const chip = (text: string, cls: string, color?: string) => {
        const node = el('span', { class: `ok-chip ${cls}`.trim(), text });
        if (color) node.style.setProperty('--rarity', color);
        return node;
      };
      this.vpChipsEl.appendChild(chip(rarity.short, 'ok-rarity', rarity.color));
      this.vpChipsEl.appendChild(chip(familyLabel(weapon.family).toUpperCase(), 'ok-chip--plain'));
      this.vpChipsEl.appendChild(chip(`TIER ${tier} · ${tierName.toUpperCase()}`, 'ok-chip--plain'));
      if (!owned) this.vpChipsEl.appendChild(chip('LOCKED PREVIEW', 'ok-chip--lock'));
    }

    if (this.vpBadgesEl) {
      clearNode(this.vpBadgesEl);
      this.vpBadgesEl.appendChild(el('span', { class: `ok-badge ${this.viewMode === '3d' ? 'ok-badge--live' : 'ok-badge--warn'}`, text: this.viewMode === '3d' ? '3D BENCH LIVE' : '2D SCHEMATIC · NO WEBGL' }));
      if (this.compareMode !== 'off') {
        this.vpBadgesEl.appendChild(el('span', { class: 'ok-badge ok-badge--compare', text: this.compareMode === 'split' ? 'BEFORE / AFTER' : 'GHOST OVERLAY' }));
      }
      if (dirty) this.vpBadgesEl.appendChild(el('span', { class: 'ok-badge ok-badge--dirty', text: 'UNSAVED TWEAKS' }));
    }

    if (this.vpHintEl) {
      this.vpHintEl.textContent =
        this.viewMode === '3d'
          ? 'DRAG TO ROTATE \u00b7 SCROLL TO ZOOM \u00b7 DOUBLE-CLICK TO RESET'
          : '2D SCHEMATIC \u00b7 DRAG TO SPIN \u00b7 SCROLL TO ZOOM \u00b7 DOUBLE-CLICK TO RESET';
    }

    if (this.compareBtn) {
      const labels: Record<WorkbenchCompareMode, string> = { off: 'COMPARE', split: 'SPLIT VIEW', overlay: 'GHOST OVERLAY' };
      this.compareBtn.innerHTML = `${okIcon('compare')}<span>${labels[this.compareMode]}</span>`;
      this.compareBtn.classList.toggle('is-on', this.compareMode !== 'off');
      this.compareBtn.setAttribute('aria-pressed', this.compareMode !== 'off' ? 'true' : 'false');
    }

    if (this.compareTagsEl) {
      this.compareTagsEl.hidden = this.compareMode === 'off';
      const beforeTag = this.compareTagsEl.querySelector<HTMLElement>('.ok-compare-tag--before');
      const afterTag = this.compareTagsEl.querySelector<HTMLElement>('.ok-compare-tag--after');
      if (beforeTag) beforeTag.hidden = this.compareMode === 'overlay';
      if (afterTag) afterTag.textContent = this.compareMode === 'overlay' ? 'LIVE BUILD + BEFORE GHOST' : 'AFTER · LIVE BUILD';
    }

    if (this.viewportEl) {
      this.viewportEl.setAttribute('data-view', this.viewMode);
      this.viewportEl.setAttribute('data-compare', this.compareMode);
    }
    if (this.overlay) {
      this.overlay.setAttribute('data-view', this.viewMode);
      this.overlay.setAttribute('data-compare', this.compareMode);
    }

    // --- tabs ---------------------------------------------------------------
    for (const [id, btn] of this.tabButtons) {
      const on = id === this.activeTab;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
      btn.setAttribute('tabindex', on ? '0' : '-1');
    }
  }

  // =========================================================================
  // Left rail rendering
  // =========================================================================

  private onRailFilterChange(): void {
    this.renderAll(true);
  }

  private thumbHtml(id: string): string {
    const svg = peerThumbSvg(id);
    if (svg) return stripSvgSize(svg);
    return patternSvg('grid', {});
  }

  private renderRail(): void {
    if (!this.railBodyEl) return;
    clearNode(this.railBodyEl);
    const weapon = this.weapon();
    const rarity = rarityMeta(weapon.rarity);
    const owned = this.isWeaponOwned(weapon.id);
    const equipped = this.isEquippedWeapon(weapon.id);
    const isFav = this.loadout.favorites.includes(weapon.id);

    // --- preview card --------------------------------------------------------
    const thumb = el('div', { class: 'ok-preview-card__thumb', html: this.thumbHtml(weapon.id) });
    const favBtn = el('button', {
      class: `ok-favbtn ${isFav ? 'is-on' : ''}`,
      fkey: 'rail-fav-current',
      title: isFav ? 'Remove from favourites' : 'Add to favourites',
      attrs: { type: 'button', 'aria-label': isFav ? 'Remove from favourites' : 'Add to favourites', 'aria-pressed': isFav ? 'true' : 'false' },
      on: { click: () => this.toggleFavorite(weapon.id) },
      html: okIcon('star'),
    });
    const swatchDots = el('div', { class: 'ok-swatchdots' });
    for (const key of ['primary', 'secondary', 'accent', 'emissive'] as const) {
      const dot = el('i', { class: `ok-swatchdot ok-swatchdot--${key}` });
      dot.style.setProperty('background', this.working.paint[key]);
      swatchDots.appendChild(dot);
    }
    const card = el(
      'div',
      { class: 'ok-preview-card' },
      el('div', { class: 'ok-preview-card__media' }, thumb, favBtn, el('span', { class: `ok-preview-card__rarity ok-rarity`, text: rarity.short, style: { '--rarity': rarity.color } })),
      el(
        'div',
        { class: 'ok-preview-card__meta' },
        el('b', { class: 'ok-preview-card__build', text: this.working.name || weapon.name }),
        el('span', { class: 'ok-preview-card__weapon', text: weapon.name }),
        el('div', { class: 'ok-preview-card__tags' }, el('span', { class: 'ok-chip ok-chip--plain', text: familyLabel(weapon.family).toUpperCase() }), el('span', { class: `ok-chip ${equipped ? 'ok-chip--equipped' : owned ? 'ok-chip--owned' : 'ok-chip--lock'}`, text: equipped ? 'EQUIPPED' : owned ? 'OWNED' : 'LOCKED' })),
        el('div', { class: 'ok-preview-card__foot' }, swatchDots, el('span', { class: 'ok-preview-card__tier', text: finishLabel(this.working.paint.finish).toUpperCase() })),
      ),
    );

    // --- filters -------------------------------------------------------------
    const familySelect = el('select', { class: 'ok-select ok-select--sm', fkey: 'rail-family', attrs: { 'aria-label': 'Filter arsenal by family' } });
    familySelect.appendChild(el('option', { text: 'ALL FAMILIES', attrs: { value: 'all' } }));
    for (const fam of FAMILY_ORDER) {
      const has = this.weapons.some((w) => w.family === fam);
      if (!has) continue;
      familySelect.appendChild(el('option', { text: familyLabel(fam).toUpperCase(), attrs: { value: fam } }));
    }
    familySelect.value = this.arsenalFamily;
    familySelect.addEventListener('change', () => {
      this.arsenalFamily = familySelect.value as WeaponFamilyId | 'all';
      this.onRailFilterChange();
    });

    const raritySelect = el('select', { class: 'ok-select ok-select--sm', fkey: 'rail-rarity', attrs: { 'aria-label': 'Filter arsenal by rarity' } });
    raritySelect.appendChild(el('option', { text: 'ALL RARITIES', attrs: { value: 'all' } }));
    for (const r of RARITY_ORDER) raritySelect.appendChild(el('option', { text: rarityMeta(r).label.toUpperCase(), attrs: { value: r } }));
    raritySelect.value = this.arsenalRarity;
    raritySelect.addEventListener('change', () => {
      this.arsenalRarity = raritySelect.value as RarityTier | 'all';
      this.onRailFilterChange();
    });

    const filters = el('div', { class: 'ok-rail__filters' }, familySelect, raritySelect);

    // --- collection counter --------------------------------------------------
    const ownedCount = this.weapons.filter((w) => this.ownedWeapons.has(w.id)).length;
    const totalCount = Math.max(1, this.weapons.length);
    const counter = el(
      'div',
      { class: 'ok-rail__counter' },
      el('div', { class: 'ok-rail__counter-top' }, el('span', { text: 'COLLECTION' }), el('b', { text: `${ownedCount} / ${this.weapons.length}` })),
      el('div', { class: 'ok-bar ok-bar--thin' }, el('i', { style: { width: `${Math.round((ownedCount / totalCount) * 100)}%` } })),
    );

    // --- grouped weapon list -------------------------------------------------
    const filtered = filterArsenal(this.weapons, '', this.arsenalFamily, this.arsenalRarity, this.ownedWeapons, this.arsenalOwnership);
    const list = el('div', { class: 'ok-list', attrs: { role: 'list' } });
    if (filtered.length === 0) {
      list.appendChild(el('div', { class: 'ok-empty ok-empty--small' }, el('b', { text: 'No launchers match.' }), el('span', { text: 'Loosen the filters, hotshot.' })));
    }
    const groups: { family: WeaponFamilyId; items: WeaponDefinition[] }[] = [];
    for (const fam of FAMILY_ORDER) {
      const items = filtered.filter((w) => w.family === fam);
      if (items.length) groups.push({ family: fam, items });
    }
    for (const group of groups) {
      const ownedInGroup = group.items.filter((w) => this.ownedWeapons.has(w.id)).length;
      list.appendChild(
        el(
          'div',
          { class: 'ok-list__grouphead' },
          el('span', { text: familyLabel(group.family).toUpperCase() }),
          el('small', { text: `${ownedInGroup}/${group.items.length}` }),
        ),
      );
      for (const w of group.items) {
        const wOwned = this.weaponOwnedRow(w);
        const wFav = this.loadout.favorites.includes(w.id);
        const selected = w.id === this.weaponId;
        const rowMain = el(
          'button',
          {
            class: 'ok-listrow__main',
            fkey: `rail-weapon-${w.id}`,
            attrs: { type: 'button', 'aria-pressed': selected ? 'true' : 'false', title: wOwned ? w.tagline : `LOCKED — ${unlockHint(w.unlock)}` },
            on: { click: () => this.selectWeapon(w.id) },
          },
          el('span', { class: 'ok-listrow__thumb', html: this.thumbHtml(w.id) }),
          el('span', { class: 'ok-listrow__text' }, el('b', { text: w.name }), el('small', { text: `${rarityMeta(w.rarity).short}${wOwned ? '' : ' · LOCKED'}` })),
          el('span', { class: 'ok-listrow__state', html: w.id === this.loadout.activeWeaponId ? okIcon('check') : wOwned ? '' : okIcon('lock') }),
        );
        rowMain.style.setProperty('--rarity', rarityMeta(w.rarity).color);
        const star = el('button', {
          class: `ok-listrow__fav ${wFav ? 'is-on' : ''}`,
          fkey: `rail-fav-${w.id}`,
          title: wFav ? 'Unfavourite' : 'Favourite',
          attrs: { type: 'button', 'aria-label': `${wFav ? 'Unfavourite' : 'Favourite'} ${w.name}`, 'aria-pressed': wFav ? 'true' : 'false' },
          on: { click: (e) => {
            e.stopPropagation();
            this.toggleFavorite(w.id);
          } },
          html: okIcon('star'),
        });
        const row = el('div', { class: `ok-listrow ${selected ? 'is-selected' : ''} ${wOwned ? '' : 'is-locked'}`, attrs: { role: 'listitem' } }, rowMain, star);
        list.appendChild(row);
      }
    }

    this.railBodyEl.appendChild(card);
    this.railBodyEl.appendChild(filters);
    this.railBodyEl.appendChild(counter);
    this.railBodyEl.appendChild(list);
  }

  private weaponOwnedRow(w: WeaponDefinition): boolean {
    return this.isWeaponOwned(w.id);
  }

  // =========================================================================
  // Panel rendering
  // =========================================================================

  private renderPanel(): void {
    if (!this.panelBodyEl) return;
    this.livePanelUpdater = null;
    clearNode(this.panelBodyEl);
    const tab = TAB_BY_ID[this.activeTab];
    this.panelBodyEl.setAttribute('aria-labelledby', `ok-tab-${tab.id}`);
    let content: HTMLElement;
    switch (tab.id) {
      case 'arsenal':
        content = this.renderArsenalTab();
        break;
      case 'customization':
        content = this.renderCustomizationTab();
        break;
      case 'energy':
        content = this.renderEnergyTab();
        break;
      case 'tricks':
        content = this.renderTricksTab();
        break;
      case 'appearance':
        content = this.renderAppearanceTab();
        break;
      case 'paint':
        content = this.renderPaintTab();
        break;
      case 'stickers':
        content = this.renderStickersTab();
        break;
      case 'charms':
        content = this.renderCharmsTab();
        break;
      case 'presets':
        content = this.renderPresetsTab();
        break;
      case 'collection':
        content = this.renderCollectionTab();
        break;
      default:
        content = el('div', { class: 'ok-tab' });
    }
    this.panelBodyEl.appendChild(content);
  }

  private tabHead(tabId: WorkbenchTabId, extra?: DomChild): HTMLElement {
    const tab = TAB_BY_ID[tabId];
    return el(
      'div',
      { class: 'ok-tabhead' },
      el('div', { class: 'ok-tabhead__text' }, el('span', { class: 'ok-tabhead__kicker', text: `${tab.number}. ${tab.kicker}` }), el('h2', { class: 'ok-tabhead__title', text: tab.label }), el('p', { class: 'ok-tabhead__blurb', text: tab.blurb })),
      extra ? el('div', { class: 'ok-tabhead__extra' }, extra) : null,
    );
  }

  private sectionTitle(icon: string, title: string, sub: string, right?: DomChild): HTMLElement {
    return el(
      'div',
      { class: 'ok-sectitle' },
      el('span', { class: 'ok-sectitle__icon', html: okIcon(icon) }),
      el('div', { class: 'ok-sectitle__text' }, el('b', { text: title }), el('small', { text: sub })),
      right ? el('div', { class: 'ok-sectitle__extra' }, right) : null,
    );
  }

  private rarityBadge(rarity: RarityTier): HTMLElement {
    const meta = rarityMeta(rarity);
    return el('span', { class: 'ok-rarity ok-rarity--chip', text: meta.short, style: { '--rarity': meta.color } });
  }

  private ownedBadge(owned: boolean, equipped = false): HTMLElement {
    return el('span', { class: `ok-chip ${equipped ? 'ok-chip--equipped' : owned ? 'ok-chip--owned' : 'ok-chip--lock'}`, text: equipped ? 'EQUIPPED' : owned ? 'OWNED' : 'LOCKED' });
  }

  private effectChips(comp: ComponentDefinition, limit = 8): HTMLElement {
    const fx = describeComponentEffects(comp.effects);
    const wrap = el('div', { class: 'ok-fxrow' });
    let count = 0;
    for (const line of fx.boosts) {
      if (count >= limit) break;
      wrap.appendChild(el('span', { class: 'ok-fx ok-fx--up', text: line }));
      count++;
    }
    for (const line of fx.tradeoffs) {
      if (count >= limit) break;
      wrap.appendChild(el('span', { class: 'ok-fx ok-fx--down', text: line }));
      count++;
    }
    if (count === 0) {
      const fallback = fx.notes[0] ?? 'Flavor only — zero stat changes, all vibes.';
      wrap.appendChild(el('span', { class: 'ok-fx ok-fx--note', text: fallback }));
    }
    return wrap;
  }

  private buildModuleCard(comp: ComponentDefinition): HTMLButtonElement {
    const status = this.moduleStatus(comp);
    const rarity = rarityMeta(comp.rarity);
    const fx = describeComponentEffects(comp.effects);
    const cls = ['ok-modcard', status.equipped ? 'is-equipped' : '', !status.owned ? 'is-locked' : '', status.owned && !status.compatible ? 'is-incompat' : ''].filter(Boolean).join(' ');
    const notes = [...fx.boosts, ...fx.tradeoffs, ...fx.notes].join(' · ');
    const title = `${comp.name} (${rarity.label})\n${comp.description}\n${notes}\n${status.owned ? (status.compatible ? 'Compatible with this frame.' : 'Not compatible with this frame.') : `LOCKED — ${unlockHint(comp.unlock)}`}`;
    const stateText = status.equipped
      ? 'EQUIPPED · CLICK TO PULL'
      : !status.owned
        ? `LOCKED · ${unlockHint(comp.unlock)}`
        : !status.compatible
          ? 'WON\u2019T FIT THIS FRAME'
          : `CLICK TO FIT · ${categoryLabel(comp.category, this.categoryLabels).toUpperCase()}`;

    const card = el(
      'button',
      {
        class: cls,
        fkey: `mod-${comp.category}-${comp.id}`,
        title,
        attrs: { type: 'button', 'aria-pressed': status.equipped ? 'true' : 'false', 'data-rarity': comp.rarity },
        style: { '--rarity': rarity.color },
        on: { click: () => this.toggleModule(comp) },
      },
      el('span', { class: 'ok-modcard__stripe', attrs: { 'aria-hidden': 'true' } }),
      el('span', { class: 'ok-modcard__top' }, el('span', { class: 'ok-modcard__icon', html: okIcon(categoryMeta(comp.category).icon) }), el('span', { class: 'ok-modcard__name', text: comp.name })),
      el('span', { class: 'ok-modcard__meta' }, this.rarityBadge(comp.rarity), el('span', { class: 'ok-modcard__cat', text: categoryLabel(comp.category, this.categoryLabels).toUpperCase() }), comp.legendary ? el('span', { class: 'ok-chip ok-chip--gold', text: 'ICONIC' }) : null),
      el('span', { class: 'ok-modcard__desc', text: comp.description }),
      this.effectChips(comp, 7),
      fx.notes.length > 0 && fx.boosts.length + fx.tradeoffs.length > 0 ? el('span', { class: 'ok-modcard__notes', text: fx.notes.slice(0, 2).join(' · ') }) : null,
      el('span', { class: 'ok-modcard__foot' }, el('span', { class: 'ok-modcard__state', text: stateText }), el('span', { class: 'ok-modcard__dot', html: okIcon(status.equipped ? 'check' : !status.owned ? 'lock' : 'plus') })),
    );
    return card;
  }

  private buildEmptySlotCard(cat: ComponentCategory): HTMLButtonElement {
    const empty = !this.working.modules?.[cat];
    const label = categoryLabel(cat, this.categoryLabels);
    return el(
      'button',
      {
        class: `ok-modcard ok-modcard--none ${empty ? 'is-equipped' : ''}`,
        fkey: `mod-${cat}-none`,
        title: `Leave the ${label} slot empty.`,
        attrs: { type: 'button', 'aria-pressed': empty ? 'true' : 'false' },
        on: { click: () => this.unequipCategory(cat) },
      },
      el('span', { class: 'ok-modcard__stripe', attrs: { 'aria-hidden': 'true' } }),
      el('span', { class: 'ok-modcard__top' }, el('span', { class: 'ok-modcard__icon', html: okIcon('close') }), el('span', { class: 'ok-modcard__name', text: 'Bare Socket' })),
      el('span', { class: 'ok-modcard__meta' }, el('span', { class: 'ok-chip ok-chip--plain', text: 'NO MODULE' }), el('span', { class: 'ok-modcard__cat', text: label.toUpperCase() })),
      el('span', { class: 'ok-modcard__desc', text: 'Run the slot empty. Minimalists and people who forgot to equip something agree: it is technically an option.' }),
      el('span', { class: 'ok-modcard__foot' }, el('span', { class: 'ok-modcard__state', text: empty ? 'SLOT EMPTY · CLICK TO KEEP IT THAT WAY' : 'CLICK TO CLEAR SLOT' }), el('span', { class: 'ok-modcard__dot', html: okIcon(empty ? 'check' : 'close') })),
    );
  }

  private sortedComponentsFor(cat: ComponentCategory): ComponentDefinition[] {
    const all = peerComponentsForCategory(cat, this.components).filter((c) => c && c.category === cat);
    const rank = (c: ComponentDefinition): number => {
      const st = this.moduleStatus(c);
      if (st.equipped) return 0;
      if (st.usable) return 1;
      if (st.compatible) return 2; // compatible but locked
      return 3;
    };
    return all
      .map((c, i) => ({ c, i }))
      .sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i)
      .map((x) => x.c);
  }

  private categoryJumpStrip(cats: readonly ComponentCategory[], includeSpecial: { id: string; label: string; icon: string }[] = []): HTMLElement {
    const strip = el('div', { class: 'ok-subtabs', attrs: { role: 'group', 'aria-label': 'Jump to category' } });
    const weapon = this.weapon();
    for (const cat of cats) {
      const comp = this.working.modules?.[cat];
      const compName = comp ? this.componentMap.get(comp)?.name : '';
      const accepted = (weapon.compatibleCategories ?? []).includes(cat);
      const btn = el(
        'button',
        {
          class: `ok-subtab ${this.selectedModuleCategory === cat ? 'is-active' : ''} ${comp ? 'has-item' : ''} ${accepted ? '' : 'is-unsupported'}`,
          fkey: `subtab-${cat}`,
          attrs: { type: 'button', title: compName ? `Fitted: ${compName}` : `${categoryLabel(cat, this.categoryLabels)} — empty` },
          on: { click: () => this.categoryJump(cat) },
        },
        el('span', { class: 'ok-subtab__icon', html: okIcon(categoryMeta(cat).icon) }),
        el('span', { class: 'ok-subtab__label', text: categoryLabel(cat, this.categoryLabels) }),
        comp ? el('span', { class: 'ok-subtab__dot', attrs: { 'aria-hidden': 'true' } }) : null,
      );
      strip.appendChild(btn);
    }
    for (const sp of includeSpecial) {
      strip.appendChild(
        el('button', {
          class: 'ok-subtab ok-subtab--jump',
          fkey: `subtab-${sp.id}`,
          attrs: { type: 'button' },
          on: { click: () => this.jumpToPanelSection(sp.id) },
          html: `${okIcon(sp.icon)}<span class="ok-subtab__label">${sp.label}</span>`,
        }),
      );
    }
    return strip;
  }

  private categoryJump(cat: ComponentCategory): void {
    this.selectedModuleCategory = cat;
    this.pendingScrollCategory = cat;
    this.renderAll(false);
    this.scrollPanelToPendingCategory();
  }

  private jumpToPanelSection(key: string): void {
    if (!this.panelBodyEl) return;
    const target = this.panelBodyEl.querySelector<HTMLElement>(`[data-jump="${key}"]`);
    if (target) {
      const top = target.offsetTop - this.panelBodyEl.offsetTop - 6;
      this.panelBodyEl.scrollTop = Math.max(0, top);
    }
  }

  private buildModuleSection(cat: ComponentCategory, opts: { blurb?: string; step?: string } = {}): HTMLElement {
    const weapon = this.weapon();
    const label = categoryLabel(cat, this.categoryLabels);
    const meta = categoryMeta(cat);
    const supported = (weapon.compatibleCategories ?? []).includes(cat);
    const equippedId = this.working.modules?.[cat] ?? null;
    const equippedComp = equippedId ? this.componentMap.get(equippedId) : null;
    const comps = this.sortedComponentsFor(cat);
    const list = el('div', { class: 'ok-modgrid' }, this.buildEmptySlotCard(cat), ...comps.map((c) => this.buildModuleCard(c)));
    const head = el(
      'div',
      { class: 'ok-modsec__head' },
      el('span', { class: 'ok-modsec__icon', html: okIcon(meta.icon) }),
      el('div', { class: 'ok-modsec__title' }, opts.step ? el('span', { class: 'ok-modsec__step', text: opts.step }) : null, el('b', { text: label.toUpperCase() }), el('small', { text: opts.blurb ?? meta.blurb })),
      el(
        'div',
        { class: 'ok-modsec__pills' },
        el('span', { class: `ok-chip ${supported ? 'ok-chip--owned' : 'ok-chip--lock'}`, text: supported ? 'FRAME COMPATIBLE' : 'NOT SUPPORTED' }),
        el('span', { class: `ok-chip ${equippedComp ? 'ok-chip--equipped' : 'ok-chip--plain'}`, text: equippedComp ? `FITTED: ${equippedComp.name.toUpperCase()}` : 'SLOT EMPTY' }),
      ),
    );
    const banner = supported
      ? null
      : el('div', { class: 'ok-notice ok-notice--warn', text: `${weapon.name} doesn't accept ${label} modules. Window-shop all you like — the mounting bracket simply isn't there.` });
    return el(
      'section',
      { class: `ok-modsec ${this.selectedModuleCategory === cat ? 'is-focus' : ''} ${supported ? '' : 'is-unsupported'}`, attrs: { 'data-cat': cat } },
      head,
      banner,
      list,
    );
  }

  // -------------------------------------------------------------------------
  // Tab 1 — Arsenal
  // -------------------------------------------------------------------------

  private renderArsenalTab(): HTMLElement {
    const wrap = el('div', { class: 'ok-tab ok-tab--arsenal' });
    const ownedCount = this.weapons.filter((w) => this.ownedWeapons.has(w.id)).length;
    wrap.appendChild(
      this.tabHead(
        'arsenal',
        el(
          'span',
          { class: 'ok-headstats' },
          el('span', { class: 'ok-headstat', html: `<b>${ownedCount}</b><small>OWNED</small>` }),
          el('span', { class: 'ok-headstat', html: `<b>${this.weapons.length - ownedCount}</b><small>TO UNLOCK</small>` }),
        ),
      ),
    );

    // toolbar
    const searchInput = el('input', {
      class: 'ok-search__input',
      fkey: 'arsenal-search',
      attrs: { type: 'search', placeholder: 'SEARCH THE RACK — name, family, vibe\u2026', 'aria-label': 'Search arsenal', value: this.arsenalQuery, spellcheck: 'false', autocomplete: 'off' },
    });
    searchInput.value = this.arsenalQuery;
    searchInput.addEventListener('input', () => {
      this.arsenalQuery = searchInput.value;
      this.renderAll(true);
    });
    const search = el('label', { class: 'ok-search' }, el('span', { class: 'ok-search__icon', html: okIcon('search') }), searchInput);

    const seg = el('div', { class: 'ok-seg', attrs: { role: 'group', 'aria-label': 'Ownership filter' } });
    for (const opt of [
      { id: 'all' as const, label: 'ALL' },
      { id: 'owned' as const, label: 'OWNED' },
      { id: 'locked' as const, label: 'LOCKED' },
    ]) {
      seg.appendChild(
        el('button', {
          class: `ok-segbtn ${this.arsenalOwnership === opt.id ? 'is-active' : ''}`,
          fkey: `arsenal-own-${opt.id}`,
          attrs: { type: 'button', 'aria-pressed': this.arsenalOwnership === opt.id ? 'true' : 'false' },
          on: { click: () => {
            this.arsenalOwnership = opt.id;
            this.renderAll(true);
          } },
          text: opt.label,
        }),
      );
    }

    const raritySelect = el('select', { class: 'ok-select', fkey: 'arsenal-rarity', attrs: { 'aria-label': 'Filter by rarity' } });
    raritySelect.appendChild(el('option', { text: 'ALL RARITIES', attrs: { value: 'all' } }));
    for (const r of RARITY_ORDER) raritySelect.appendChild(el('option', { text: rarityMeta(r).label.toUpperCase(), attrs: { value: r } }));
    raritySelect.value = this.arsenalRarity;
    raritySelect.addEventListener('change', () => {
      this.arsenalRarity = raritySelect.value as RarityTier | 'all';
      this.renderAll(true);
    });

    const toolbar = el('div', { class: 'ok-toolbar' }, search, seg, raritySelect);

    const famRow = el('div', { class: 'ok-familychips', attrs: { role: 'group', 'aria-label': 'Family filter' } });
    const familiesPresent = FAMILY_ORDER.filter((f) => this.weapons.some((w) => w.family === f));
    const allChip = el('button', {
      class: `ok-famchip ${this.arsenalFamily === 'all' ? 'is-active' : ''}`,
      fkey: 'arsenal-fam-all',
      attrs: { type: 'button' },
      on: { click: () => {
        this.arsenalFamily = 'all';
        this.renderAll(true);
      } },
      text: 'ALL FAMILIES',
    });
    famRow.appendChild(allChip);
    for (const fam of familiesPresent) {
      const count = this.weapons.filter((w) => w.family === fam).length;
      famRow.appendChild(
        el('button', {
          class: `ok-famchip ${this.arsenalFamily === fam ? 'is-active' : ''}`,
          fkey: `arsenal-fam-${fam}`,
          title: familyMeta(fam).blurb,
          attrs: { type: 'button' },
          on: { click: () => {
            this.arsenalFamily = fam;
            this.renderAll(true);
          } },
        }, el('span', { text: familyLabel(fam).toUpperCase() }), el('small', { text: String(count) })),
      );
    }

    const filtered = filterArsenal(this.weapons, this.arsenalQuery, this.arsenalFamily, this.arsenalRarity, this.ownedWeapons, this.arsenalOwnership);
    const grid = el('div', { class: 'ok-arsenal-grid' });

    if (filtered.length === 0) {
      grid.appendChild(
        el(
          'div',
          { class: 'ok-empty' },
          el('b', { text: 'NOTHING ON THE RACK MATCHES.' }),
          el('span', { text: 'Try fewer words, a wider family, or fewer opinions about rarity.' }),
          el('button', { class: 'ok-btn ok-btn--small', attrs: { type: 'button' }, on: { click: () => {
            this.arsenalQuery = '';
            this.arsenalFamily = 'all';
            this.arsenalRarity = 'all';
            this.arsenalOwnership = 'all';
            this.renderAll(false);
          } }, text: 'CLEAR ALL FILTERS' }),
        ),
      );
    }

    for (const w of filtered) {
      const wOwned = this.isWeaponOwned(w.id);
      const equipped = this.isEquippedWeapon(w.id);
      const selected = w.id === this.weaponId;
      const rarity = rarityMeta(w.rarity);
      const fav = this.loadout.favorites.includes(w.id);
      const fireRate = w.baseStats.fireInterval > 0 ? Math.round(60 / w.baseStats.fireInterval) : 600;

      const selectBtn = el(
        'button',
        {
          class: 'ok-wcard__select',
          fkey: `arsenal-select-${w.id}`,
          attrs: { type: 'button', 'aria-pressed': selected ? 'true' : 'false', title: w.tagline },
          on: { click: () => this.selectWeapon(w.id) },
        },
        el('span', { class: 'ok-wcard__thumb', html: this.thumbHtml(w.id) }),
        el(
          'span',
          { class: 'ok-wcard__body' },
          el('span', { class: 'ok-wcard__name', text: w.name }),
          el('span', { class: 'ok-wcard__meta' }, this.rarityBadge(w.rarity), el('span', { class: 'ok-chip ok-chip--plain', text: familyMeta(w.family).short })),
          el('span', { class: 'ok-wcard__tag', text: w.tagline }),
          el(
            'span',
            { class: 'ok-wcard__stats' },
            el('span', { html: `<small>DMG</small><b>${Math.round(w.baseStats.damage)}</b>` }),
            el('span', { html: `<small>RPM</small><b>${fireRate}</b>` }),
            el('span', { html: `<small>MAG</small><b>${w.baseStats.magazineSize}</b>` }),
            el('span', { html: `<small>RNG</small><b>${Math.round(w.baseStats.range)}m</b>` }),
          ),
          el('span', { class: 'ok-wcard__compat', text: `TAKES: ${(w.compatibleCategories ?? []).filter((c) => !APPEARANCE_CATEGORIES.includes(c) && c !== 'holo' && c !== 'decal' && c !== 'charm').map((c) => categoryLabel(c, this.categoryLabels)).join(' · ').toUpperCase()}` }),
        ),
      );

      const lockNote = wOwned ? (equipped ? 'Equipped primary' : 'Ready to equip') : `LOCKED — ${unlockHint(w.unlock)}`;
      const equipBtn = el(
        'button',
        {
          class: `ok-btn ok-btn--small ok-wcard__equip ${equipped ? 'is-equipped' : ''} ${wOwned ? '' : 'is-locked'}`,
          fkey: `arsenal-equip-${w.id}`,
          attrs: { type: 'button', title: wOwned ? (equipped ? 'Already equipped' : `Equip ${w.name}`) : `LOCKED — ${unlockHint(w.unlock)}` },
          on: { click: (e) => {
            e.stopPropagation();
            this.equipWeapon(w.id);
          } },
        },
        el('span', { class: 'ok-ico-wrap', html: okIcon(wOwned ? (equipped ? 'check' : 'arrowRight') : 'lock') }),
        el('span', { text: wOwned ? (equipped ? 'EQUIPPED' : 'EQUIP') : 'LOCKED' }),
      );

      const favBtn = el('button', {
        class: `ok-favbtn ok-favbtn--tiny ${fav ? 'is-on' : ''}`,
        fkey: `arsenal-fav-${w.id}`,
        title: fav ? 'Unfavourite' : 'Favourite',
        attrs: { type: 'button', 'aria-label': `${fav ? 'Unfavourite' : 'Favourite'} ${w.name}`, 'aria-pressed': fav ? 'true' : 'false' },
        on: { click: (e) => {
          e.stopPropagation();
          this.toggleFavorite(w.id);
        } },
        html: okIcon('star'),
      });

      const foot = el(
        'div',
        { class: 'ok-wcard__foot' },
        el('span', { class: 'ok-wcard__locknote', text: lockNote }),
        el('div', { class: 'ok-wcard__actions' }, favBtn, equipBtn),
      );

      const card = el(
        'article',
        { class: `ok-wcard ${selected ? 'is-selected' : ''} ${wOwned ? '' : 'is-locked'} ${equipped ? 'is-equipped' : ''}`, style: { '--rarity': rarity.color }, attrs: { 'data-weapon': w.id } },
        selectBtn,
        foot,
        wOwned ? null : el('span', { class: 'ok-wcard__ribbon', text: 'LOCKED' }),
        selected ? el('span', { class: 'ok-wcard__onbench', text: 'ON THE BENCH' }) : null,
      );
      grid.appendChild(card);
    }

    wrap.appendChild(toolbar);
    wrap.appendChild(famRow);
    wrap.appendChild(el('div', { class: 'ok-resultline' }, el('span', { text: `SHOWING ${filtered.length} OF ${this.weapons.length} LAUNCHERS` }), el('span', { text: 'CLICK A CARD TO PUT IT ON THE BENCH · EQUIP TO MAKE IT YOUR PRIMARY' })));
    wrap.appendChild(grid);
    return wrap;
  }

  // -------------------------------------------------------------------------
  // Tab 2 — Customization overview
  // -------------------------------------------------------------------------

  private renderCustomizationTab(): HTMLElement {
    const weapon = this.weapon();
    const wrap = el('div', { class: 'ok-tab ok-tab--customization' });
    wrap.appendChild(this.tabHead('customization', this.ownedBadge(this.isWeaponOwned(weapon.id), this.isEquippedWeapon(weapon.id))));

    // --- overview -------------------------------------------------------------
    const compat = el('div', { class: 'ok-compatgrid' });
    for (const cat of ALL_COMPONENT_CATEGORIES) {
      const accepted = (weapon.compatibleCategories ?? []).includes(cat) && this.compatibleIds.size > 0 ? (weapon.compatibleCategories ?? []).includes(cat) : false;
      compat.appendChild(
        el('button', {
          class: `ok-compatbit ${accepted ? 'is-yes' : 'is-no'} ${this.selectedModuleCategory === cat ? 'is-focus' : ''}`,
          fkey: `compat-${cat}`,
          attrs: { type: 'button', title: `${categoryMeta(cat).blurb} — click to open` },
          on: { click: () => this.pickCategory(cat) },
        }, el('span', { class: 'ok-compatbit__mark', html: okIcon(accepted ? 'check' : 'close') }), el('span', { text: categoryLabel(cat, this.categoryLabels) })),
      );
    }

    const maxTier = weapon.upgradeTiers ? weapon.upgradeTiers.length : 0;
    const currentTier = floorTier(this.working.upgradeTier, maxTier);
    const tierRow = el('div', { class: 'ok-tierrow', attrs: { role: 'group', 'aria-label': 'Upgrade tier' } });
    const tierButton = (tier: number, name: string, desc: string) =>
      el('button', {
        class: `ok-tierbtn ${currentTier === tier ? 'is-active' : ''}`,
        fkey: `tier-${tier}`,
        title: desc,
        attrs: { type: 'button', 'aria-pressed': currentTier === tier ? 'true' : 'false' },
        on: { click: () => {
          if (currentTier === tier) return;
          this.applyChange((draft) => {
            draft.upgradeTier = tier;
          });
          this.cue('push', 0.7);
          this.toast(`Upgrade tier set to ${name}.`, 'success');
        } },
      }, el('small', { text: `TIER ${tier}` }), el('b', { text: name.toUpperCase() }));
    tierRow.appendChild(tierButton(0, 'Stock', 'Factory tune, factory attitude.'));
    for (let i = 0; i < maxTier; i++) {
      const t = weapon.upgradeTiers[i];
      if (t) tierRow.appendChild(tierButton(i + 1, t.name, t.description));
    }
    const tierDesc = currentTier > 0 && weapon.upgradeTiers?.[currentTier - 1] ? weapon.upgradeTiers[currentTier - 1].description : 'Factory tune. Everything is where the manual says it is.';

    const overview = el(
      'section',
      { class: 'ok-overview' },
      el(
        'div',
        { class: 'ok-overview__top' },
        el('div', { class: 'ok-overview__thumb', html: this.thumbHtml(weapon.id) }),
        el(
          'div',
          { class: 'ok-overview__text' },
          el('span', { class: 'ok-kicker', text: `${weapon.name.toUpperCase()} · ${familyLabel(weapon.family).toUpperCase()} · ${rarityMeta(weapon.rarity).label.toUpperCase()}` }),
          el('h3', { class: 'ok-overview__name', text: this.working.name || weapon.name }),
          el('p', { class: 'ok-overview__tag', text: `\u201c${weapon.tagline}\u201d` }),
          el('p', { class: 'ok-overview__desc', text: weapon.description }),
        ),
      ),
      el('div', { class: 'ok-overview__sub' }, el('b', { text: 'FRAME COMPATIBILITY' }), el('small', { text: 'Green means the mounting bracket exists. Click any chip to jump straight to that slot.' })),
      compat,
      el('div', { class: 'ok-overview__sub' }, el('b', { text: 'UPGRADE TRACK' }), el('small', { text: tierDesc })),
      tierRow,
    );
    wrap.appendChild(overview);

    // --- slots ----------------------------------------------------------------
    const renderSlot = (cat: ComponentCategory): HTMLElement => {
      const label = categoryLabel(cat, this.categoryLabels);
      const accepted = (weapon.compatibleCategories ?? []).includes(cat);
      const eqId = this.working.modules?.[cat] ?? null;
      const eqComp = eqId ? this.componentMap.get(eqId) ?? null : null;
      const options = this.sortedComponentsFor(cat).slice(0, 7);
      const quick = el('div', { class: 'ok-slotrow__quick' });
      quick.appendChild(
        el('button', {
          class: `ok-quickchip ok-quickchip--none ${eqComp ? '' : 'is-active'}`,
          fkey: `slot-${cat}-none`,
          attrs: { type: 'button' },
          on: { click: () => this.unequipCategory(cat) },
          text: 'NONE',
        }),
      );
      for (const c of options) {
        const st = this.moduleStatus(c);
        quick.appendChild(
          el('button', {
            class: `ok-quickchip ${st.equipped ? 'is-active' : ''} ${!st.owned ? 'is-locked' : !st.compatible ? 'is-incompat' : ''}`,
            fkey: `slot-${cat}-${c.id}`,
            title: `${c.name} — ${st.owned ? (st.compatible ? 'click to fit' : 'incompatible') : `LOCKED — ${unlockHint(c.unlock)}`}`,
            attrs: { type: 'button' },
            style: { '--rarity': rarityMeta(c.rarity).color },
            on: { click: () => this.toggleModule(c) },
          }, el('i', { class: 'ok-quickchip__dot' }), el('span', { text: c.name }), !st.owned ? el('span', { class: 'ok-quickchip__lock', html: okIcon('lock') }) : null),
        );
      }
      const fxRow = eqComp ? this.effectChips(eqComp, 6) : null;
      return el(
        'div',
        { class: `ok-slotrow ${eqComp ? 'is-filled' : ''} ${accepted ? '' : 'is-unsupported'}` },
        el(
          'div',
          { class: 'ok-slotrow__head' },
          el('span', { class: 'ok-slotrow__icon', html: okIcon(categoryMeta(cat).icon) }),
          el('div', { class: 'ok-slotrow__title' }, el('b', { text: label }), el('small', { text: accepted ? eqComp ? eqComp.description : 'Empty socket. Click a chip below to fit something.' : 'This frame has no bracket for it.' })),
          el('button', { class: 'ok-btn ok-btn--tiny', fkey: `slot-open-${cat}`, attrs: { type: 'button' }, on: { click: () => this.pickCategory(cat) } }, el('span', { text: 'OPEN' }), el('span', { class: 'ok-ico-wrap', html: okIcon('arrowRight') })),
        ),
        eqComp ? el('div', { class: 'ok-slotrow__eq' }, el('span', { class: 'ok-chip ok-chip--equipped', text: 'FITTED' }), el('b', { text: eqComp.name }), this.rarityBadge(eqComp.rarity), fxRow) : null,
        quick,
      );
    };

    const group = (title: string, cats: readonly ComponentCategory[]) =>
      el('div', { class: 'ok-slotgroup' }, el('div', { class: 'ok-slotgroup__title', text: title }), ...cats.map((c) => renderSlot(c)));

    wrap.appendChild(group('ENERGY MODULES', ENERGY_CATEGORIES));
    wrap.appendChild(group('TRICK MODIFIERS', TRICK_CATEGORIES));
    wrap.appendChild(group('VISUAL + VIBE', APPEARANCE_CATEGORIES));
    wrap.appendChild(group('CHARMS AND DECALS', CHARM_CATEGORIES));
    return wrap;
  }

  // -------------------------------------------------------------------------
  // Tab 3 — Energy modules
  // -------------------------------------------------------------------------

  private renderEnergyTab(): HTMLElement {
    const wrap = el('div', { class: 'ok-tab ok-tab--modules ok-tab--energy' });
    wrap.appendChild(this.tabHead('energy'));
    wrap.appendChild(
      el(
        'div',
        { class: 'ok-banner' },
        el('span', { class: 'ok-banner__icon', html: okIcon('energy') }),
        el('p', { html: '<b>ZAP ZAP.</b> Five sockets feed the launcher: <i>Holo</i> paints the reticle, <i>Core</i> sets its heartbeat, <i>Power Cell</i> feeds it, <i>Elemental</i> decides what comes out of the muzzle and <i>Arcade FX</i> makes it stylish. Click any card to fit it live on the bench.' }),
      ),
    );
    wrap.appendChild(this.categoryJumpStrip(ENERGY_CATEGORIES));
    for (const cat of ENERGY_CATEGORIES) wrap.appendChild(this.buildModuleSection(cat));
    return wrap;
  }

  // -------------------------------------------------------------------------
  // Tab 4 — Trick modifiers
  // -------------------------------------------------------------------------

  private renderTricksTab(): HTMLElement {
    const wrap = el('div', { class: 'ok-tab ok-tab--modules ok-tab--tricks' });
    wrap.appendChild(this.tabHead('tricks'));
    const steps: [string, string, string][] = [
      ['1', 'LAND TRICKS', 'Kickflips, heelflips and shuvs dump charge into the capacitor. Trick Amp modules decide how much.'],
      ['2', 'HOLD THE LINE', 'Grinds, manuals and big airtime top up style energy while you style. Momentum modules wire the generator.'],
      ['3', 'CHAIN IT', 'Long combos trigger slow-mo, guard your combo and fly the flag. Combo Tech keeps the party going.'],
    ];
    wrap.appendChild(
      el(
        'div',
        { class: 'ok-trickintro' },
        ...steps.map(([n, title, text]) =>
          el('div', { class: 'ok-trickstep' }, el('span', { class: 'ok-trickstep__num', text: n }), el('div', {}, el('b', { text: title }), el('p', { text }))),
        ),
      ),
    );
    wrap.appendChild(this.categoryJumpStrip(TRICK_CATEGORIES));
    wrap.appendChild(
      this.buildModuleSection('trick_amp', {
        step: 'A · TRICK AMPLIFIERS',
        blurb: 'Land tricks → charge the weapon. Kickflip Capacitor and friends turn flip tricks into reloads.',
      }),
    );
    wrap.appendChild(
      this.buildModuleSection('momentum', {
        step: 'B · MOMENTUM SYSTEMS',
        blurb: 'Grind Generator, Manual Transmitter, Airtime Amplifier and Perfect Landing Core keep energy and shields topped up.',
      }),
    );
    wrap.appendChild(
      this.buildModuleSection('combo', {
        step: 'C · COMBO TECH',
        blurb: 'Combo Preserver, Timeline Distorter, Patriot Processor and pals keep chains alive and slow the world down.',
      }),
    );
    return wrap;
  }

  // -------------------------------------------------------------------------
  // Tab 5 — Appearance
  // -------------------------------------------------------------------------

  private renderAppearanceTab(): HTMLElement {
    const wrap = el('div', { class: 'ok-tab ok-tab--appearance' });
    wrap.appendChild(this.tabHead('appearance'));
    wrap.appendChild(this.categoryJumpStrip(APPEARANCE_CATEGORIES, [
      { id: 'schemes', label: 'Color Schemes', icon: 'paint' },
      { id: 'decals', label: 'Decals', icon: 'stickers' },
      { id: 'patterns', label: 'Patterns + Glow', icon: 'spark' },
    ]));

    wrap.appendChild(this.buildModuleSection('housing'));
    wrap.appendChild(this.buildModuleSection('lighting'));
    wrap.appendChild(this.buildModuleSection('presentation'));
    wrap.appendChild(this.buildModuleSection('sound'));

    // --- color schemes --------------------------------------------------------
    const schemeGrid = el('div', { class: 'ok-schemegrid' });
    for (const bundle of COLOR_SCHEME_PRESETS) {
      const active =
        this.working.paint.primary === bundle.primary &&
        this.working.paint.secondary === bundle.secondary &&
        this.working.paint.accent === bundle.accent &&
        this.working.paint.finish === bundle.finish &&
        this.working.paint.pattern === bundle.pattern;
      schemeGrid.appendChild(
        el(
          'button',
          {
            class: `ok-schemecard ${active ? 'is-active' : ''}`,
            fkey: `scheme-${bundle.id}`,
            attrs: { type: 'button', 'aria-pressed': active ? 'true' : 'false' },
            on: { click: () => this.applyScheme(bundle) },
          },
          el('span', { class: 'ok-schemecard__art', html: patternSvg(bundle.pattern, bundle) }),
          el('span', { class: 'ok-schemecard__body' }, el('b', { text: bundle.name }), el('small', { text: bundle.blurb }), el('span', { class: 'ok-schemecard__meta' }, el('i', { text: finishLabel(bundle.finish).toUpperCase() }), el('i', { text: patternLabel(bundle.pattern).toUpperCase() }))),
          ...['primary', 'secondary', 'accent', 'emissive'].map((k) => {
            const dot = el('span', { class: 'ok-swatchdot' });
            dot.style.setProperty('background', (bundle as unknown as Record<string, string>)[k]);
            return dot;
          }),
        ),
      );
    }
    wrap.appendChild(
      el(
        'section',
        { class: 'ok-modsec ok-modsec--plain', attrs: { 'data-jump': 'schemes' } },
        this.sectionTitle('paint', 'COLOR SCHEMES', 'One-click full-house palette swaps. Everything here is undoable.'),
        schemeGrid,
      ),
    );

    // --- decals ---------------------------------------------------------------
    const decalGrid = el('div', { class: 'ok-decalgrid' });
    for (const decal of DECAL_CATALOG) {
      const on = this.working.decalId === decal.id;
      const lock = this.decalLock(decal.id);
      decalGrid.appendChild(
        el(
          'button',
          {
            class: `ok-decaltile ${on ? 'is-active' : ''} ${lock.locked ? 'is-locked' : ''}`,
            fkey: `appearance-decal-${decal.id}`,
            title: lock.locked ? `${decal.name} — LOCKED: ${lock.hint}` : `${decal.name} — ${decal.blurb}`,
            attrs: { type: 'button', 'aria-pressed': on ? 'true' : 'false' },
            on: { click: () => this.toggleDecal(decal.id) },
          },
          el('span', { class: 'ok-decaltile__art', html: decalSvg(decal) }),
          el('span', { class: 'ok-decaltile__body' }, el('b', { text: decal.name }), this.rarityBadge(decal.rarity)),
          el('span', { class: 'ok-decaltile__state', text: on ? 'APPLIED' : lock.locked ? `LOCKED · ${lock.hint}` : 'TAP TO APPLY' }),
        ),
      );
    }
    wrap.appendChild(
      el(
        'section',
        { class: 'ok-modsec ok-modsec--plain', attrs: { 'data-jump': 'decals' } },
        this.sectionTitle('stickers', 'DECALS', 'Big printed graphics for the housing shell.', this.working.decalId ? el('button', { class: 'ok-btn ok-btn--tiny', fkey: 'appearance-decal-clear', attrs: { type: 'button' }, on: { click: () => this.toggleDecal(null) }, text: 'STRIP DECAL' }) : null),
        decalGrid,
      ),
    );

    // --- patterns + reactive glow --------------------------------------------
    const patternGrid = el('div', { class: 'ok-patterngrid' });
    for (const p of PATTERN_OPTIONS) {
      const on = this.working.paint.pattern === p.id;
      patternGrid.appendChild(
        el(
          'button',
          {
            class: `ok-patterntile ${on ? 'is-active' : ''}`,
            fkey: `appearance-pattern-${p.id}`,
            title: p.blurb,
            attrs: { type: 'button', 'aria-pressed': on ? 'true' : 'false' },
            on: { click: () => this.setPattern(p.id) },
          },
          el('span', { class: 'ok-patterntile__art', html: patternSvg(p.id, this.working.paint) }),
          el('span', { class: 'ok-patterntile__label', text: p.label }),
        ),
      );
    }
    const reactiveOn = this.working.paint.reactive;
    const reactiveBtn = el(
      'button',
      {
        class: `ok-togglebtn ${reactiveOn ? 'is-on' : ''}`,
        fkey: 'appearance-reactive',
        attrs: { type: 'button', 'aria-pressed': reactiveOn ? 'true' : 'false' },
        on: { click: () => {
          this.applyChange((draft) => {
            draft.paint.reactive = !draft.paint.reactive;
          });
          this.cue('ui_select', 0.6);
          this.toast(this.working.paint.reactive ? 'Reactive color cycling switched ON. The paint now has moods.' : 'Reactive color cycling switched OFF. Calm, stable pigment.', 'info');
        } },
      },
      el('span', { class: 'ok-togglebtn__icon', html: okIcon('spark') }),
      el('span', {}, el('b', { text: `REACTIVE LIGHTING: ${reactiveOn ? 'ON' : 'OFF'}` }), el('small', { text: 'Shifts emissive colors and glow over time. Great for slow-mo replays.' })),
      el('span', { class: 'ok-togglebtn__switch', attrs: { 'aria-hidden': 'true' } }),
    );
    wrap.appendChild(
      el(
        'section',
        { class: 'ok-modsec ok-modsec--plain', attrs: { 'data-jump': 'patterns' } },
        this.sectionTitle('sliders', 'ANIMATED PATTERNS + REACTIVE GLOW', 'Pattern overlays double as decal artwork in the Paint Booth.', null),
        reactiveBtn,
        patternGrid,
        el('div', { class: 'ok-inline-note' }, el('span', { text: 'Want finer control over wear, finishes and custom colors?' }), el('button', { class: 'ok-btn ok-btn--small ok-btn--primary', attrs: { type: 'button' }, on: { click: () => this.switchTab('paint') }, text: 'OPEN PAINT BOOTH \u2192' })),
      ),
    );
    return wrap;
  }

  // -------------------------------------------------------------------------
  // Tab 6 — Paint booth
  // -------------------------------------------------------------------------

  private renderPaintTab(): HTMLElement {
    const wrap = el('div', { class: 'ok-tab ok-tab--paint' });
    wrap.appendChild(this.tabHead('paint', this.rarityBadge(this.weapon().rarity)));
    const region = this.paintRegion;
    const paint = this.working.paint;
    const currentHex = paint[region];

    const layout = el('div', { class: 'ok-paint' });
    const controls = el('div', { class: 'ok-paint__controls' });
    const preview = el('div', { class: 'ok-paint__preview' });

    // region selector
    const regionRow = el('div', { class: 'ok-regionbtns', attrs: { role: 'group', 'aria-label': 'Paint region' } });
    for (const r of PAINT_REGIONS) {
      const btn = el(
        'button',
        {
          class: `ok-regionbtn ${region === r.id ? 'is-active' : ''}`,
          fkey: `paint-region-${r.id}`,
          title: r.blurb,
          attrs: { type: 'button', 'aria-pressed': region === r.id ? 'true' : 'false' },
          on: { click: () => {
            this.paintRegion = r.id;
            this.renderAll(true);
          } },
        },
        el('i', { class: 'ok-regionbtn__swatch', attrs: { 'data-region-swatch': r.id } }),
        el('span', { class: 'ok-regionbtn__label', text: r.label.toUpperCase() }),
        el('small', { class: 'ok-regionbtn__hex', attrs: { 'data-region-hex': r.id }, text: paint[r.id].toUpperCase() }),
      );
      btn.querySelector<HTMLElement>('[data-region-swatch]')?.style.setProperty('background', paint[r.id]);
      regionRow.appendChild(btn);
    }
    const regionInfo = PAINT_REGIONS.find((r) => r.id === region);

    // palette swatches
    const swatches = el('div', { class: 'ok-swatches' });
    for (const sw of PAINT_SWATCHES) {
      const selected = normalizeHex(currentHex) === sw.hex;
      const s = el('button', {
        class: `ok-swatch ${selected ? 'is-active' : ''} ${sw.tag === 'neon' ? 'ok-swatch--neon' : ''}`.trim(),
        fkey: `paint-swatch-${sw.hex.slice(1)}`,
        title: `${sw.name} ${sw.hex.toUpperCase()}`,
        attrs: { type: 'button', 'aria-label': `${sw.name} ${sw.hex}`, 'aria-pressed': selected ? 'true' : 'false' },
        style: { background: sw.hex },
        on: { click: () => this.setPaintRegionColor(region, sw.hex) },
      });
      s.style.background = sw.hex;
      swatches.appendChild(s);
    }

    const colorInput = el('input', { class: 'ok-colorinput', fkey: 'paint-custom-color', attrs: { type: 'color', 'aria-label': `Custom ${region} color`, value: currentHex } });
    colorInput.value = currentHex;
    const colorHexEl = el('span', { class: 'ok-colorhex', text: currentHex.toUpperCase() });
    colorInput.addEventListener('input', () => {
      this.setPaintRegionColor(region, colorInput.value, true);
    });
    colorInput.addEventListener('change', () => {
      this.finishLiveEdit(false);
    });

    controls.appendChild(
      el(
        'div',
        { class: 'ok-paintblock' },
        this.sectionTitle('paint', '1 · PICK A REGION', regionInfo?.blurb ?? ''),
        regionRow,
        el('div', { class: 'ok-paintblock__sub' }, el('b', { text: `2 · SLAP A COLOR ON ${region.toUpperCase()}` }), el('label', { class: 'ok-customcolor' }, colorInput, el('span', { text: 'CUSTOM' }), colorHexEl)),
        swatches,
      ),
    );

    // finishes
    const finishGrid = el('div', { class: 'ok-finishgrid' });
    for (const f of FINISH_OPTIONS) {
      const on = paint.finish === f.id;
      finishGrid.appendChild(
        el(
          'button',
          {
            class: `ok-finishcard ok-finishcard--${f.id} ${on ? 'is-active' : ''}`,
            fkey: `paint-finish-${f.id}`,
            title: f.blurb,
            attrs: { type: 'button', 'aria-pressed': on ? 'true' : 'false' },
            on: { click: () => this.setFinish(f.id) },
          },
          el('span', { class: 'ok-finishcard__chip' }),
          el('span', { class: 'ok-finishcard__text' }, el('b', { text: f.label }), el('small', { text: f.blurb })),
        ),
      );
    }
    controls.appendChild(el('div', { class: 'ok-paintblock' }, this.sectionTitle('spark', '3 · PICK A FINISH', 'How light bounces off your bad decisions.'), finishGrid));

    // patterns
    const patternGrid = el('div', { class: 'ok-patterngrid ok-patterngrid--compact' });
    const patternBtns = new Map<string, HTMLButtonElement>();
    for (const p of PATTERN_OPTIONS) {
      const on = paint.pattern === p.id;
      const btn = el(
        'button',
        {
          class: `ok-patterntile ${on ? 'is-active' : ''}`,
          fkey: `paint-pattern-${p.id}`,
          title: p.blurb,
          attrs: { type: 'button', 'aria-pressed': on ? 'true' : 'false' },
          on: { click: () => this.setPattern(p.id) },
        },
        el('span', { class: 'ok-patterntile__art', html: patternSvg(p.id, paint) }),
        el('span', { class: 'ok-patterntile__label', text: p.label }),
      );
      patternBtns.set(p.id, btn);
      patternGrid.appendChild(btn);
    }
    controls.appendChild(el('div', { class: 'ok-paintblock' }, this.sectionTitle('stickers', '4 · PICK A PATTERN', 'Procedural overlays. No two wear patterns are ever quite the same.'), patternGrid));

    // wear + reactive
    const wearVal = Math.round(paint.wear * 100);
    const wearInput = el('input', { class: 'ok-range', fkey: 'paint-wear', attrs: { type: 'range', min: '0', max: '100', step: '1', 'aria-label': 'Wear intensity', value: String(wearVal) } });
    wearInput.value = String(wearVal);
    const wearOut = el('output', { class: 'ok-range__out', text: `${wearVal}%` });
    wearInput.addEventListener('input', () => {
      const v = clamp(Number(wearInput.value) || 0, 0, 100) / 100;
      this.updateLive((draft) => {
        draft.paint.wear = v;
      });
    });
    wearInput.addEventListener('change', () => this.finishLiveEdit(false));

    const reactiveOn = paint.reactive;
    const reactiveBtn = el(
      'button',
      {
        class: `ok-togglebtn ${reactiveOn ? 'is-on' : ''}`,
        fkey: 'paint-reactive',
        attrs: { type: 'button', 'aria-pressed': reactiveOn ? 'true' : 'false' },
        on: { click: () => {
          this.applyChange((draft) => {
            draft.paint.reactive = !draft.paint.reactive;
          });
          this.cue('ui_select', 0.6);
        } },
      },
      el('span', { class: 'ok-togglebtn__icon', html: okIcon('spark') }),
      el('span', {}, el('b', { text: `REACTIVE COLOR: ${reactiveOn ? 'ON' : 'OFF'}` }), el('small', { text: 'Cycles emissive glow like a haunted jukebox.' })),
      el('span', { class: 'ok-togglebtn__switch', attrs: { 'aria-hidden': 'true' } }),
    );
    controls.appendChild(
      el(
        'div',
        { class: 'ok-paintblock' },
        this.sectionTitle('sliders', '5 · WEAR + GLOW', 'Honest scratches, or a museum-piece finish.'),
        el('div', { class: 'ok-slider-row' }, el('label', { class: 'ok-slider-row__label', text: 'WEAR INTENSITY' }), wearInput, wearOut),
        reactiveBtn,
      ),
    );

    // preview hero
    const heroArt = el('div', { class: 'ok-pattern-hero__art', html: patternSvg(paint.pattern, paint) });
    const heroWear = el('div', { class: 'ok-pattern-hero__wear' });
    heroWear.style.opacity = String(paint.wear * 0.6);
    const heroSheen = el('div', { class: `ok-pattern-hero__sheen ok-pattern-hero__sheen--${paint.finish}` });
    const hero = el('div', { class: `ok-pattern-hero ${paint.reactive ? 'is-reactive' : ''}`, attrs: { 'aria-label': 'Procedural pattern preview' } }, heroArt, heroSheen, heroWear, el('span', { class: 'ok-pattern-hero__badge', text: 'LIVE PROCEDURAL PREVIEW' }));
    const metaFinish = el('b', { text: finishLabel(paint.finish) });
    const metaPattern = el('b', { text: patternLabel(paint.pattern) });
    const metaWear = el('b', { text: `${wearVal}%` });
    const metaReactive = el('b', { text: reactiveOn ? 'ON' : 'OFF' });
    const metaRegion = el('b', { text: `${region.toUpperCase()} · ${currentHex.toUpperCase()}` });
    const meta = el(
      'div',
      { class: 'ok-paintmeta' },
      el('div', {}, el('small', { text: 'FINISH' }), metaFinish),
      el('div', {}, el('small', { text: 'PATTERN' }), metaPattern),
      el('div', {}, el('small', { text: 'WEAR' }), metaWear),
      el('div', {}, el('small', { text: 'REACTIVE' }), metaReactive),
      el('div', {}, el('small', { text: 'EDITING' }), metaRegion),
    );
    preview.appendChild(hero);
    preview.appendChild(meta);
    preview.appendChild(el('div', { class: 'ok-inline-note ok-inline-note--stack' }, el('b', { text: 'PAINT GOES STRAIGHT TO THE 3D BENCH.' }), el('span', { text: 'Drag the sliders and watch the launcher change in real time. Every dab of paint is undoable with Ctrl+Z.' })));

    layout.appendChild(controls);
    layout.appendChild(preview);
    wrap.appendChild(layout);

    // live updater (keeps sliders/color picker smooth without rebuilding the panel)
    this.livePanelUpdater = () => {
      const p = this.working.paint;
      const reg = this.paintRegion;
      heroArt.innerHTML = patternSvg(p.pattern, p);
      heroWear.style.opacity = String(p.wear * 0.6);
      heroSheen.className = `ok-pattern-hero__sheen ok-pattern-hero__sheen--${p.finish}`;
      hero.classList.toggle('is-reactive', p.reactive);
      const wearPct = Math.round(p.wear * 100);
      if (document.activeElement !== wearInput) wearInput.value = String(wearPct);
      wearOut.textContent = `${wearPct}%`;
      metaWear.textContent = `${wearPct}%`;
      metaFinish.textContent = finishLabel(p.finish);
      metaPattern.textContent = patternLabel(p.pattern);
      metaReactive.textContent = p.reactive ? 'ON' : 'OFF';
      metaRegion.textContent = `${reg.toUpperCase()} · ${p[reg].toUpperCase()}`;
      colorHexEl.textContent = p[reg].toUpperCase();
      if (document.activeElement !== colorInput) colorInput.value = p[reg];
      for (const r of PAINT_REGIONS) {
        const sw = regionRow.querySelector<HTMLElement>(`[data-region-swatch="${r.id}"]`);
        const hx = regionRow.querySelector<HTMLElement>(`[data-region-hex="${r.id}"]`);
        if (sw) sw.style.setProperty('background', p[r.id]);
        if (hx) hx.textContent = p[r.id].toUpperCase();
      }
    };

    return wrap;
  }

  // -------------------------------------------------------------------------
  // Tab 7 — Stickers
  // -------------------------------------------------------------------------

  private renderStickersTab(): HTMLElement {
    const wrap = el('div', { class: 'ok-tab ok-tab--stickers' });
    const count = this.working.stickers.length;
    if (this.selectedPlacementIndex !== null && this.selectedPlacementIndex >= count) this.selectedPlacementIndex = null;
    wrap.appendChild(this.tabHead('stickers', el('span', { class: `ok-headstat ${count >= MAX_STICKERS ? 'is-full' : ''}` }, el('b', { text: `${count}/${MAX_STICKERS}` }), el('small', { text: 'SLAPS USED' }))));

    const layout = el('div', { class: 'ok-stickers' });
    const left = el('div', { class: 'ok-stickers__palette' });
    const right = el('div', { class: 'ok-stickers__board' });

    // palette
    const palette = el('div', { class: 'ok-stickergrid' });
    for (const s of STICKER_CATALOG) {
      const active = this.selectedStickerId === s.id;
      palette.appendChild(
        el(
          'button',
          {
            class: `ok-stickertile ${active ? 'is-active' : ''}`,
            fkey: `sticker-${s.id}`,
            title: `${s.name} — ${s.blurb}`,
            attrs: { type: 'button', 'aria-pressed': active ? 'true' : 'false' },
            on: { click: () => {
              this.selectedStickerId = s.id;
              const rand = seededRandom(`${this.weaponId}:${s.id}:${this.working.stickers.length}:${this.randomizeCount}`);
              const x = 0.28 + rand() * 0.44;
              const y = 0.24 + rand() * 0.52;
              this.placeSticker(s.id, x, y);
            } },
          },
          el('span', { class: 'ok-stickertile__art', html: stickerSvg(s, 56) }),
          el('span', { class: 'ok-stickertile__name', text: s.name }),
        ),
      );
    }
    left.appendChild(this.sectionTitle('stickers', 'STICKER PALETTE', 'Click a sticker to slap it on. Then drag it around the strip or fine-tune below.', null));
    left.appendChild(palette);

    // placement strip
    const strip = el('div', {
      class: 'ok-sticker-strip',
      attrs: { role: 'group', 'aria-label': 'Sticker placement strip. Click to place the selected sticker, drag stickers to move them.' },
    });
    strip.appendChild(el('div', { class: 'ok-sticker-strip__bg', html: patternSvg(this.working.paint.pattern, this.working.paint) }));
    strip.appendChild(el('div', { class: 'ok-sticker-strip__shell', attrs: { 'aria-hidden': 'true' } }));
    strip.appendChild(el('span', { class: 'ok-sticker-strip__hint', text: 'CLICK EMPTY STRIP TO PLACE · DRAG STICKERS TO MOVE' }));

    const placedEls: HTMLButtonElement[] = [];
    for (let i = 0; i < this.working.stickers.length; i++) {
      const st = this.working.stickers[i];
      const def = STICKER_BY_ID[st.id] ?? STICKER_CATALOG[0];
      const placed = el('button', {
        class: `ok-strip-sticker ${this.selectedPlacementIndex === i ? 'is-selected' : ''}`,
        fkey: `strip-sticker-${i}`,
        title: `${def.name} — drag to move, click to select`,
        attrs: { type: 'button', 'data-strip-index': String(i), 'aria-label': `${def.name} sticker at ${Math.round(st.x * 100)}%, ${Math.round(st.y * 100)}%` },
        html: stickerSvg(def, 58),
      });
      placed.style.left = `${st.x * 100}%`;
      placed.style.top = `${st.y * 100}%`;
      placed.style.transform = `translate(-50%, -50%) rotate(${st.rotation}deg) scale(${st.scale})`;
      placed.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        if (e.button !== undefined && e.button !== 0) return;
        const rect = strip.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        this.finishLiveEdit(false);
        const start = this.working.stickers[i];
        if (!start) return;
        this.beginLiveEdit();
        const drag = { index: i, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, baseX: start.x, baseY: start.y, moved: false, rect };
        this.stickerDrag = drag;
        try {
          strip.setPointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
        placed.classList.add('is-dragging');
      });
      placed.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this.stickerDrag && this.stickerDrag.moved) return;
        if (performance.now() < this.suppressStripClickUntil) return;
        this.finishLiveEdit(false);
        this.selectedPlacementIndex = this.selectedPlacementIndex === i ? null : i;
        this.cue('ui_select', 0.5);
        this.renderAll(true);
      });
      placedEls.push(placed);
      strip.appendChild(placed);
    }

    strip.addEventListener('pointermove', (e) => {
      const drag = this.stickerDrag;
      if (!drag || drag.pointerId !== e.pointerId) return;
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      drag.moved = true;
      const nx = clamp(drag.baseX + dx / drag.rect.width, 0.05, 0.95);
      const ny = clamp(drag.baseY + dy / drag.rect.height, 0.06, 0.94);
      this.updateLive((draft) => {
        const s = draft.stickers[drag.index];
        if (s) {
          s.x = Math.round(nx * 1000) / 1000;
          s.y = Math.round(ny * 1000) / 1000;
        }
      });
      this.liveSyncStickerDom(drag.index);
    });
    const endDrag = (e: PointerEvent) => {
      const drag = this.stickerDrag;
      if (!drag || drag.pointerId !== e.pointerId) return;
      this.stickerDrag = null;
      try {
        strip.releasePointerCapture(e.pointerId);
      } catch {
        /* ignore */
      }
      placedEls[drag.index]?.classList.remove('is-dragging');
      if (drag.moved) {
        this.selectedPlacementIndex = drag.index;
        this.suppressStripClickUntil = performance.now() + 300;
        this.finishLiveEdit(false);
        this.cue('pickup', 0.6);
      }
    };
    strip.addEventListener('pointerup', endDrag);
    strip.addEventListener('pointercancel', endDrag);
    strip.addEventListener('click', (e) => {
      if (e.target !== strip) return;
      if (performance.now() < this.suppressStripClickUntil) return;
      const rect = strip.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const x = (e.clientX - rect.left) / rect.width;
      const y = (e.clientY - rect.top) / rect.height;
      this.placeSticker(this.selectedStickerId, x, y);
    });

    right.appendChild(this.sectionTitle('stickers', 'PLACEMENT STRIP', 'A flat view of the shell. The same slaps appear on the 3D launcher.', null));
    right.appendChild(strip);

    // placements list
    const list = el('div', { class: 'ok-placement-list' });
    if (this.working.stickers.length === 0) {
      list.appendChild(el('div', { class: 'ok-empty ok-empty--small' }, el('b', { text: 'NO STICKERS YET.' }), el('span', { text: 'Pick one from the palette or click the strip to slap your first banger.' })));
    }
    for (let i = 0; i < this.working.stickers.length; i++) {
      const st = this.working.stickers[i];
      const def = STICKER_BY_ID[st.id] ?? STICKER_CATALOG[0];
      const sel = this.selectedPlacementIndex === i;
      const rotInput = el('input', { class: 'ok-range ok-range--sm', fkey: `sticker-rot-${i}`, attrs: { type: 'range', min: '-180', max: '180', step: '1', 'aria-label': `${def.name} rotation`, value: String(Math.round(st.rotation)) } });
      rotInput.value = String(Math.round(st.rotation));
      const rotOut = el('output', { class: 'ok-range__out', attrs: { 'data-rot-out': String(i) }, text: `${Math.round(st.rotation)}\u00b0` });
      rotInput.addEventListener('input', () => {
        const raw = clamp(Number(rotInput.value) || 0, -180, 180);
        this.updateLive((draft) => {
          const s = draft.stickers[i];
          if (s) s.rotation = Math.round(raw);
        });
        this.liveSyncStickerDom(i);
      });
      rotInput.addEventListener('change', () => this.finishLiveEdit(false));

      const scalePct = Math.round(st.scale * 100);
      const scaleInput = el('input', { class: 'ok-range ok-range--sm', fkey: `sticker-scale-${i}`, attrs: { type: 'range', min: '40', max: '200', step: '5', 'aria-label': `${def.name} size`, value: String(scalePct) } });
      scaleInput.value = String(scalePct);
      const scaleOut = el('output', { class: 'ok-range__out', attrs: { 'data-scale-out': String(i) }, text: `${scalePct}%` });
      scaleInput.addEventListener('input', () => {
        const raw = clamp(Number(scaleInput.value) || 100, 40, 200) / 100;
        this.updateLive((draft) => {
          const s = draft.stickers[i];
          if (s) s.scale = raw;
        });
        this.liveSyncStickerDom(i);
      });
      scaleInput.addEventListener('change', () => this.finishLiveEdit(false));

      const row = el(
        'div',
        { class: `ok-placement ${sel ? 'is-selected' : ''}`, attrs: { 'data-placement': String(i) } },
        el(
          'button',
          {
            class: 'ok-placement__pick',
            fkey: `placement-pick-${i}`,
            attrs: { type: 'button', 'aria-pressed': sel ? 'true' : 'false' },
            on: { click: () => {
              this.selectedPlacementIndex = sel ? null : i;
              this.renderAll(true);
            } },
          },
          el('span', { class: 'ok-placement__art', html: stickerSvg(def, 36) }),
          el('span', { class: 'ok-placement__name' }, el('b', { text: `${i + 1}. ${def.name}` }), el('small', { text: `x ${Math.round(st.x * 100)}% · y ${Math.round(st.y * 100)}%` })),
        ),
        el('label', { class: 'ok-placement__slider' }, el('span', { text: 'SPIN' }), rotInput, rotOut),
        el('label', { class: 'ok-placement__slider' }, el('span', { text: 'SIZE' }), scaleInput, scaleOut),
        el('button', {
          class: 'ok-iconbtn ok-iconbtn--danger ok-placement__remove',
          fkey: `placement-remove-${i}`,
          title: `Peel off ${def.name}`,
          attrs: { type: 'button', 'aria-label': `Remove ${def.name}` },
          on: { click: () => this.removeSticker(i) },
          html: okIcon('trash'),
        }),
      );
      list.appendChild(row);
    }
    right.appendChild(list);
    right.appendChild(
      el(
        'div',
        { class: 'ok-stickers__foot' },
        el('span', { class: 'ok-inline-note', text: `SLAPS USED ${count} / ${MAX_STICKERS}${count >= MAX_STICKERS ? ' — FULL. PEEL ONE OFF FIRST.' : ''}` }),
        count > 0 ? el('button', { class: 'ok-btn ok-btn--small ok-btn--ghost', fkey: 'stickers-clear', attrs: { type: 'button' }, on: { click: () => this.clearStickers() }, text: 'PEEL EVERYTHING' }) : null,
      ),
    );

    layout.appendChild(left);
    layout.appendChild(right);
    wrap.appendChild(layout);

    this.livePanelUpdater = () => {
      for (let i = 0; i < this.working.stickers.length; i++) this.liveSyncStickerDom(i);
    };
    return wrap;
  }

  private stickerDrag: { index: number; pointerId: number; startX: number; startY: number; baseX: number; baseY: number; moved: boolean; rect: DOMRect } | null = null;
  private suppressStripClickUntil = 0;

  private liveSyncStickerDom(index: number): void {
    const st = this.working.stickers[index];
    if (!st || !this.panelBodyEl) return;
    const placed = this.panelBodyEl.querySelector<HTMLElement>(`[data-strip-index="${index}"]`);
    if (placed) {
      placed.style.left = `${st.x * 100}%`;
      placed.style.top = `${st.y * 100}%`;
      placed.style.transform = `translate(-50%, -50%) rotate(${st.rotation}deg) scale(${st.scale})`;
    }
    const rotOut = this.panelBodyEl.querySelector<HTMLElement>(`[data-rot-out="${index}"]`);
    if (rotOut) rotOut.textContent = `${Math.round(st.rotation)}\u00b0`;
    const scaleOut = this.panelBodyEl.querySelector<HTMLElement>(`[data-scale-out="${index}"]`);
    if (scaleOut) scaleOut.textContent = `${Math.round(st.scale * 100)}%`;
    const small = this.panelBodyEl.querySelector<HTMLElement>(`[data-placement="${index}"] .ok-placement__name small`);
    if (small) small.textContent = `x ${Math.round(st.x * 100)}% \u00b7 y ${Math.round(st.y * 100)}%`;
  }

  // -------------------------------------------------------------------------
  // Tab 8 — Charms + decals
  // -------------------------------------------------------------------------

  private renderCharmsTab(): HTMLElement {
    const wrap = el('div', { class: 'ok-tab ok-tab--charms' });
    wrap.appendChild(this.tabHead('charms', this.ownedBadge(true, Boolean(this.working.charmId))));

    const charmGrid = el('div', { class: 'ok-charmgrid' });
    for (const charm of CHARM_CATALOG) {
      const on = this.working.charmId === charm.id;
      const lock = this.charmLock(charm.id);
      const comp = lock.comp;
      const fx = comp ? describeComponentEffects(comp.effects) : null;
      const fxText = fx ? [...fx.boosts.slice(0, 2), ...fx.tradeoffs.slice(0, 1)].join(' · ') : 'Purely decorative. Zero stats, all attitude.';
      charmGrid.appendChild(
        el(
          'button',
          {
            class: `ok-charmtile ${on ? 'is-active' : ''} ${lock.locked ? 'is-locked' : ''}`,
            fkey: `charm-${charm.id}`,
            title: lock.locked ? `${charm.name} — LOCKED: ${lock.hint}` : `${charm.name} — ${comp?.description || charm.blurb}\n${fxText}`,
            attrs: { type: 'button', 'aria-pressed': on ? 'true' : 'false' },
            on: { click: () => this.toggleCharm(charm.id) },
          },
          el('span', { class: 'ok-charmtile__art', html: charmSvg(charm) }),
          el('span', { class: 'ok-charmtile__body' }, el('b', { text: charm.name }), el('span', { class: 'ok-charmtile__meta' }, this.rarityBadge(charm.rarity), comp ? el('span', { class: 'ok-chip ok-chip--plain', text: 'STAT CHARM' }) : el('span', { class: 'ok-chip ok-chip--plain', text: 'NOVELTY' })), el('small', { text: comp?.description || charm.blurb }), el('small', { class: 'ok-charmtile__fx', text: fxText })),
          el('span', { class: 'ok-charmtile__state', text: on ? 'HANGING FROM THE MOUNT' : lock.locked ? `LOCKED · ${lock.hint}` : 'TAP TO HANG' }),
        ),
      );
    }
    const charmSection = el(
      'section',
      { class: 'ok-modsec ok-modsec--plain', attrs: { 'data-cat': 'charm' } },
      this.sectionTitle('charm', 'CHARM CATALOG', 'Lucky trinkets that dangle off the mount and jingle when you shred. One at a time.', this.working.charmId ? el('button', { class: 'ok-btn ok-btn--tiny', fkey: 'charm-clear', attrs: { type: 'button' }, on: { click: () => this.toggleCharm(this.working.charmId as string) }, text: 'UNHOOK CHARM' }) : null),
      charmGrid,
    );
    wrap.appendChild(charmSection);

    const decalGrid = el('div', { class: 'ok-decalgrid' });
    for (const decal of DECAL_CATALOG) {
      const on = this.working.decalId === decal.id;
      const lock = this.decalLock(decal.id);
      decalGrid.appendChild(
        el(
          'button',
          {
            class: `ok-decaltile ${on ? 'is-active' : ''} ${lock.locked ? 'is-locked' : ''}`,
            fkey: `charm-decal-${decal.id}`,
            title: lock.locked ? `${decal.name} — LOCKED: ${lock.hint}` : `${decal.name} — ${decal.blurb}`,
            attrs: { type: 'button', 'aria-pressed': on ? 'true' : 'false' },
            on: { click: () => this.toggleDecal(decal.id) },
          },
          el('span', { class: 'ok-decaltile__art', html: decalSvg(decal) }),
          el('span', { class: 'ok-decaltile__body' }, el('b', { text: decal.name }), this.rarityBadge(decal.rarity)),
          el('span', { class: 'ok-decaltile__state', text: on ? 'APPLIED TO SHELL' : lock.locked ? `LOCKED · ${lock.hint}` : 'TAP TO APPLY' }),
        ),
      );
    }
    wrap.appendChild(
      el(
        'section',
        { class: 'ok-modsec ok-modsec--plain', attrs: { 'data-cat': 'decal' } },
        this.sectionTitle('stickers', 'DECAL CATALOG', 'Big printed graphics wrapped across the housing. Pair with the Paint Booth for maximum visual noise.', this.working.decalId ? el('button', { class: 'ok-btn ok-btn--tiny', fkey: 'charms-decal-clear', attrs: { type: 'button' }, on: { click: () => this.toggleDecal(null) }, text: 'STRIP DECAL' }) : null),
        decalGrid,
      ),
    );
    return wrap;
  }

  // -------------------------------------------------------------------------
  // Tab 9 — Presets
  // -------------------------------------------------------------------------

  private renderPresetsTab(): HTMLElement {
    const wrap = el('div', { class: 'ok-tab ok-tab--presets' });
    const weapon = this.weapon();
    wrap.appendChild(this.tabHead('presets', el('span', { class: 'ok-headstat' }, el('b', { text: String(this.loadout.presets.length) }), el('small', { text: 'PRESETS' }))));

    // save form
    const nameField = el('input', { class: 'ok-input', fkey: 'preset-name', attrs: { type: 'text', maxlength: 32, placeholder: `Name it — e.g. "${this.working.name || weapon.name}"`, 'aria-label': 'New preset name', spellcheck: 'false', autocomplete: 'off' } });
    nameField.value = this.presetNameDraft;
    nameField.addEventListener('input', () => {
      this.presetNameDraft = nameField.value;
    });
    nameField.addEventListener('keydown', (e) => {
      const ke = e as KeyboardEvent;
      if (ke.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        this.savePresetFromInput(nameField.value);
      } else if (ke.key === 'Escape') {
        e.stopPropagation();
        this.cancelRenamePreset();
      }
    });
    const savePresetBtn = el(
      'button',
      { class: 'ok-btn ok-btn--primary', fkey: 'preset-save', attrs: { type: 'button' }, on: { click: () => this.savePresetFromInput(nameField.value) } },
      el('span', { class: 'ok-ico-wrap', html: okIcon('plus') }),
      el('span', { text: 'BOTTLE THIS BUILD' }),
    );
    wrap.appendChild(
      el(
        'section',
        { class: 'ok-preset-form' },
        this.sectionTitle('presets', 'SAVE CURRENT BUILD AS PRESET', `Snapshots the live bench build of ${weapon.name}: paint, modules, stickers, charm, decal and tier.`),
        el('div', { class: 'ok-preset-form__row' }, nameField, savePresetBtn),
      ),
    );

    // bench tools
    wrap.appendChild(
      el(
        'div',
        { class: 'ok-preset-tools' },
        el('button', { class: 'ok-btn ok-btn--small', fkey: 'preset-tool-random', attrs: { type: 'button' }, on: { click: () => this.randomizeAppearance() } }, el('span', { class: 'ok-ico-wrap', html: okIcon('dice') }), el('span', { text: `RANDOMIZE APPEARANCE · DICE #${this.randomizeCount}` })),
        el('button', { class: 'ok-btn ok-btn--small', fkey: 'preset-tool-restore', attrs: { type: 'button' }, on: { click: () => this.resetToDefaults() } }, el('span', { class: 'ok-ico-wrap', html: okIcon('undo') }), el('span', { text: 'RESTORE FACTORY DEFAULTS' })),
        el('span', { class: `ok-chip ${this.isDirty() ? 'ok-chip--lock' : 'ok-chip--owned'}`, text: this.isDirty() ? 'BENCH HAS UNSAVED TWEAKS' : 'BENCH MATCHES THE LEDGER' }),
      ),
    );

    // list
    const presets = sortPresets(this.loadout.presets);
    const list = el('div', { class: 'ok-preset-list' });
    if (presets.length === 0) {
      list.appendChild(
        el(
          'div',
          { class: 'ok-empty' },
          el('b', { text: 'NO PRESETS YET.' }),
          el('span', { text: 'Bottle your first build above. Future you, standing in the garage at 2 a.m., will be grateful.' }),
        ),
      );
    }
    for (const p of presets) {
      const pWeapon = this.weaponMap.get(p.weaponId);
      const pPaint = p.customization.paint;
      const isRenaming = this.renamingPresetId === p.id;
      const swatches = el('div', { class: 'ok-preset__swatches' });
      for (const key of ['primary', 'secondary', 'accent', 'emissive'] as const) {
        const dot = el('span', { class: 'ok-preset__swatch' });
        dot.style.setProperty('background', pPaint[key]);
        swatches.appendChild(dot);
      }
      const head = isRenaming
        ? (() => {
            const renameInput = el('input', { class: 'ok-input ok-input--sm', attrs: { type: 'text', maxlength: 32, 'aria-label': 'Rename preset', 'data-rename-input': 'true', spellcheck: 'false' } });
            renameInput.value = p.name;
            renameInput.addEventListener('keydown', (e) => {
              const ke = e as KeyboardEvent;
              if (ke.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                this.commitRenamePreset(p.id, renameInput.value);
              } else if (ke.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                this.cancelRenamePreset();
              }
            });
            return el(
              'div',
              { class: 'ok-preset__head ok-preset__head--rename' },
              renameInput,
              el('button', { class: 'ok-btn ok-btn--small ok-btn--primary', fkey: 'rename-save', attrs: { type: 'button' }, on: { click: () => this.commitRenamePreset(p.id, renameInput.value) }, text: 'SAVE NAME' }),
              el('button', { class: 'ok-btn ok-btn--small ok-btn--ghost', fkey: 'rename-cancel', attrs: { type: 'button' }, on: { click: () => this.cancelRenamePreset() }, text: 'CANCEL' }),
            );
          })()
        : el(
            'div',
            { class: 'ok-preset__head' },
            el('span', { class: 'ok-preset__name', text: p.name }),
            p.favorite ? el('span', { class: 'ok-chip ok-chip--gold', text: 'FAVE' }) : null,
            p.weaponId === this.weaponId ? el('span', { class: 'ok-chip ok-chip--owned', text: 'THIS LAUNCHER' }) : null,
          );

      const actions = isRenaming
        ? null
        : el(
            'div',
            { class: 'ok-preset__actions' },
            el('button', { class: 'ok-btn ok-btn--small ok-btn--primary', fkey: `preset-apply-${p.id}`, attrs: { type: 'button' }, on: { click: () => this.applyPresetToBench(p) }, text: 'APPLY TO BENCH' }),
            el('button', { class: `ok-favbtn ok-favbtn--tiny ${p.favorite ? 'is-on' : ''}`, fkey: `preset-fav-${p.id}`, title: p.favorite ? 'Unfavourite preset' : 'Favourite preset', attrs: { type: 'button', 'aria-label': `${p.favorite ? 'Unfavourite' : 'Favourite'} preset ${p.name}`, 'aria-pressed': p.favorite ? 'true' : 'false' }, on: { click: () => this.togglePresetFavorite(p.id) }, html: okIcon('star') }),
            el('button', { class: 'ok-btn ok-btn--small', fkey: `preset-overwrite-${p.id}`, title: 'Replace this preset with the current bench build', attrs: { type: 'button' }, on: { click: () => this.overwritePresetWithCurrent(p.id) }, text: 'OVERWRITE' }),
            el('button', { class: 'ok-btn ok-btn--small', fkey: `preset-rename-${p.id}`, attrs: { type: 'button' }, on: { click: () => this.startRenamePreset(p.id) }, text: 'RENAME' }),
            el('button', { class: 'ok-iconbtn ok-iconbtn--danger', fkey: `preset-delete-${p.id}`, title: `Shred preset ${p.name}`, attrs: { type: 'button', 'aria-label': `Delete preset ${p.name}` }, on: { click: () => this.deletePresetById(p.id) }, html: okIcon('trash') }),
          );

      list.appendChild(
        el(
          'article',
          { class: `ok-preset ${p.favorite ? 'is-fav' : ''} ${isRenaming ? 'is-renaming' : ''}` },
          swatches,
          el(
            'div',
            { class: 'ok-preset__main' },
            head,
            el('div', { class: 'ok-preset__meta' }, el('span', { text: pWeapon ? `${pWeapon.name} · ${familyLabel(pWeapon.family)}` : p.weaponId }), el('span', { text: `${finishLabel(pPaint.finish)} · ${patternLabel(pPaint.pattern)}` }), el('span', { text: `saved ${formatClock(p.createdAt)}` })),
            actions,
          ),
        ),
      );
    }
    wrap.appendChild(list);
    return wrap;
  }

  // -------------------------------------------------------------------------
  // Tab 10 — Collection
  // -------------------------------------------------------------------------

  private renderCollectionTab(): HTMLElement {
    const wrap = el('div', { class: 'ok-tab ok-tab--collection' });
    const progress = computeCollectionProgress(this.weapons, this.components, this.ownedWeapons, this.ownedComponents);
    wrap.appendChild(this.tabHead('collection', el('span', { class: 'ok-headstat' }, el('b', { text: `${progress.weapons.pct}%` }), el('small', { text: 'ARSENAL COMPLETE' }))));

    // progress cards
    const progressCard = (label: string, sub: string, owned: number, total: number, pct: number, icon: string) =>
      el(
        'div',
        { class: 'ok-progresscard' },
        el('span', { class: 'ok-progresscard__icon', html: okIcon(icon) }),
        el('div', { class: 'ok-progresscard__body' }, el('small', { text: label }), el('b', { text: `${owned} / ${total}` }), el('div', { class: 'ok-bar' }, el('i', { style: { width: `${pct}%` } })), el('span', { text: `${pct}% — ${sub}` })),
      );
    wrap.appendChild(
      el(
        'div',
        { class: 'ok-progress-grid' },
        progressCard('WEAPONS COLLECTED', 'every launcher accounted for', progress.weapons.owned, progress.weapons.total, progress.weapons.pct, 'arsenal'),
        progressCard('COMPONENTS COLLECTED', 'every module in the bins', progress.components.owned, progress.components.total, progress.components.pct, 'customization'),
      ),
    );

    // rarity breakdown
    const table = el('div', { class: 'ok-raritytable' });
    for (const row of progress.byRarity) {
      const meta = rarityMeta(row.rarity);
      table.appendChild(
        el(
          'div',
          { class: 'ok-rarityrow', style: { '--rarity': meta.color } },
          el('span', { class: 'ok-rarityrow__label' }, el('i', { class: 'ok-rarityrow__dot' }), el('b', { text: meta.label.toUpperCase() })),
          el('div', { class: 'ok-rarityrow__cell' }, el('small', { text: 'WEAPONS' }), el('div', { class: 'ok-bar ok-bar--thin' }, el('i', { style: { width: `${row.weaponsTotal ? Math.round((row.weaponsOwned / row.weaponsTotal) * 100) : 0}%` } })), el('b', { text: `${row.weaponsOwned}/${row.weaponsTotal}` })),
          el('div', { class: 'ok-rarityrow__cell' }, el('small', { text: 'COMPONENTS' }), el('div', { class: 'ok-bar ok-bar--thin' }, el('i', { style: { width: `${row.componentsTotal ? Math.round((row.componentsOwned / row.componentsTotal) * 100) : 0}%` } })), el('b', { text: `${row.componentsOwned}/${row.componentsTotal}` })),
        ),
      );
    }
    wrap.appendChild(el('section', { class: 'ok-modsec ok-modsec--plain' }, this.sectionTitle('collection', 'RARITY BREAKDOWN', 'What you own, sorted by how loudly it brags.'), table));

    // legendary showcase
    const biggies = this.weapons
      .filter((w) => w.rarity === 'legendary' || w.rarity === 'unconstitutionally-powerful')
      .sort((a, b) => rarityRank(b.rarity) - rarityRank(a.rarity));
    const showcase = el('div', { class: 'ok-showcase' });
    for (const w of biggies) {
      const owned = this.isWeaponOwned(w.id);
      showcase.appendChild(
        el(
          'button',
          {
            class: `ok-showcase__tile ${owned ? 'is-owned' : 'is-locked'} ${w.id === this.weaponId ? 'is-selected' : ''}`,
            fkey: `collection-show-${w.id}`,
            title: owned ? w.tagline : `LOCKED — ${unlockHint(w.unlock)}`,
            style: { '--rarity': rarityMeta(w.rarity).color },
            attrs: { type: 'button' },
            on: { click: () => this.selectWeapon(w.id) },
          },
          el('span', { class: 'ok-showcase__thumb', html: this.thumbHtml(w.id) }),
          el('span', { class: 'ok-showcase__body' }, el('b', { text: w.name }), this.rarityBadge(w.rarity), el('small', { text: owned ? w.tagline : unlockHint(w.unlock) }), el('span', { class: 'ok-showcase__state', text: owned ? 'IN YOUR RACK — CLICK TO INSPECT' : 'LOCKED — CLICK TO PREVIEW' })),
        ),
      );
    }
    const bigComps = this.components.filter((c) => c.rarity === 'legendary' || c.rarity === 'unconstitutionally-powerful');
    const bigCompRow = el('div', { class: 'ok-compchips ok-compchips--gold' });
    for (const c of bigComps) {
      const owned = this.isComponentOwned(c.id);
      bigCompRow.appendChild(
        el('button', {
          class: `ok-compchip ${owned ? 'is-owned' : 'is-locked'}`,
          fkey: `collection-bigcomp-${c.id}`,
          title: owned ? c.description : `LOCKED — ${unlockHint(c.unlock)}`,
          style: { '--rarity': rarityMeta(c.rarity).color },
          attrs: { type: 'button' },
          on: { click: () => this.collectionComponentClick(c) },
        }, el('span', { class: 'ok-compchip__dot' }), el('span', { text: c.name }), el('span', { class: 'ok-compchip__icon', html: okIcon(owned ? 'check' : 'lock') })),
      );
    }
    wrap.appendChild(el('section', { class: 'ok-modsec ok-modsec--plain' }, this.sectionTitle('star', 'LEGENDARY SHOWCASE', 'The museum pieces. Click a launcher to put it on the bench, locked or not.'), showcase, bigCompRow));

    // all weapons grid
    const weaponGrid = el('div', { class: 'ok-collgrid' });
    const sortedWeapons = [...this.weapons].sort((a, b) => rarityRank(b.rarity) - rarityRank(a.rarity) || a.name.localeCompare(b.name));
    for (const w of sortedWeapons) {
      const owned = this.isWeaponOwned(w.id);
      weaponGrid.appendChild(
        el(
          'button',
          {
            class: `ok-colltile ${owned ? 'is-owned' : 'is-locked'} ${w.id === this.weaponId ? 'is-selected' : ''}`,
            fkey: `collection-weapon-${w.id}`,
            title: owned ? w.name : `LOCKED — ${unlockHint(w.unlock)}`,
            style: { '--rarity': rarityMeta(w.rarity).color },
            attrs: { type: 'button' },
            on: { click: () => this.selectWeapon(w.id) },
          },
          el('span', { class: 'ok-colltile__art', html: this.thumbHtml(w.id) }),
          el('span', { class: 'ok-colltile__name', text: w.name }),
          el('span', { class: 'ok-colltile__meta', text: rarityMeta(w.rarity).short }),
          el('span', { class: 'ok-colltile__state', html: owned ? okIcon('check') : okIcon('lock') }),
        ),
      );
    }
    wrap.appendChild(el('section', { class: 'ok-modsec ok-modsec--plain' }, this.sectionTitle('arsenal', 'WEAPON WALL', 'Every launcher in OPERATION KICKFLIP. Owned ones are lit; locked ones still open for a test drive on the bench.'), weaponGrid));

    // components chips
    const compGrid = el('div', { class: 'ok-compchips' });
    const sortedComps = [...this.components].sort((a, b) => rarityRank(b.rarity) - rarityRank(a.rarity) || a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
    for (const c of sortedComps) {
      const owned = this.isComponentOwned(c.id);
      compGrid.appendChild(
        el('button', {
          class: `ok-compchip ${owned ? 'is-owned' : 'is-locked'}`,
          fkey: `collection-comp-${c.id}`,
          title: `${c.name} · ${categoryLabel(c.category, this.categoryLabels)}\n${owned ? c.description : `LOCKED — ${unlockHint(c.unlock)}`}`,
          style: { '--rarity': rarityMeta(c.rarity).color },
          attrs: { type: 'button' },
          on: { click: () => this.collectionComponentClick(c) },
        }, el('span', { class: 'ok-compchip__dot' }), el('span', { text: c.name }), el('span', { class: 'ok-compchip__icon', html: okIcon(owned ? 'check' : 'lock') })),
      );
    }
    wrap.appendChild(el('section', { class: 'ok-modsec ok-modsec--plain' }, this.sectionTitle('customization', 'COMPONENT BINS', 'Owned parts are clickable shortcuts to their slot. Locked parts show their unlock hint.'), compGrid));

    // missing unlock hints
    const missing = this.weapons.filter((w) => !this.isWeaponOwned(w.id));
    if (missing.length > 0) {
      const hints = el('div', { class: 'ok-hintlist' });
      for (const w of missing.slice(0, 12)) {
        hints.appendChild(el('div', { class: 'ok-hintrow' }, el('span', { class: 'ok-rarity ok-rarity--chip', text: rarityMeta(w.rarity).short, style: { '--rarity': rarityMeta(w.rarity).color } }), el('b', { text: w.name }), el('span', { text: unlockHint(w.unlock) })));
      }
      wrap.appendChild(el('section', { class: 'ok-modsec ok-modsec--plain' }, this.sectionTitle('lock', 'HOW TO UNLOCK THE REST', 'No secret codes. Just skating, missions and occasionally opening your wallet.'), hints));
    }

    return wrap;
  }

  private collectionComponentClick(c: ComponentDefinition): void {
    if (!this.isComponentOwned(c.id)) {
      this.cue('ui_back', 0.5);
      this.toast(`LOCKED: ${c.name} — ${unlockHint(c.unlock)}`, 'warning');
      this.announce(`${c.name} is locked. ${unlockHint(c.unlock)}`);
      return;
    }
    const compatible = this.compatibleIds.has(c.id);
    if (!compatible) {
      this.cue('ui_back', 0.5);
      this.toast(`${c.name} is owned, but it won't fit ${this.weapon().name}.`, 'warning');
      this.announce(`${c.name} does not fit this weapon.`);
      return;
    }
    this.selectedModuleCategory = c.category;
    this.pickCategory(c.category);
    this.toast(`${c.name} — ${categoryLabel(c.category, this.categoryLabels)} slot opened below the bench.`, 'info');
  }

  // =========================================================================
  // Right inspector rendering
  // =========================================================================

  private renderInspector(): void {
    if (!this.inspectorBodyEl) return;
    clearNode(this.inspectorBodyEl);
    const weapon = this.weapon();
    const cur = this.runtime;
    const base = this.baseRuntime;
    const dirty = this.isDirty();

    this.inspectorBodyEl.appendChild(
      el(
        'div',
        { class: 'ok-insp-head' },
        el('div', {}, el('span', { class: 'ok-kicker', text: 'LIVE READOUT' }), el('h2', { class: 'ok-insp-title', text: this.working.name || weapon.name })),
        el('span', { class: `ok-insp-flag ${dirty ? 'is-dirty' : ''}`, text: dirty ? 'DIFF VS SAVED' : 'MATCHES SAVED' }),
      ),
    );

    // --- numeric stats --------------------------------------------------------
    const stats = el('div', { class: 'ok-stats' });
    for (const row of STAT_ROWS) {
      const curVal = row.extract(cur.stats);
      const baseVal = row.extract(base.stats);
      const delta = formatStatDelta(curVal, baseVal, { invert: row.invert, mode: 'percent' });
      const curPct = clamp((curVal / row.barMax) * 100, 0, 100);
      const basePct = clamp((baseVal / row.barMax) * 100, 0, 100);
      const bar = el('div', { class: 'ok-stat__bar' }, el('i', { style: { width: `${curPct.toFixed(1)}%` } }), el('b', { class: 'ok-stat__base', style: { left: `${basePct.toFixed(1)}%` } }));
      stats.appendChild(
        el(
          'div',
          { class: `ok-stat ok-stat--${delta.tone}`, title: row.blurb, attrs: { 'data-stat': row.key } },
          el(
            'div',
            { class: 'ok-stat__top' },
            el('span', { class: 'ok-stat__label', text: row.label }),
            el('span', { class: 'ok-stat__value', text: row.format(curVal) }),
            el('span', { class: `ok-stat__delta ok-stat__delta--${delta.tone}`, text: delta.text }),
          ),
          bar,
        ),
      );
    }
    this.inspectorBodyEl.appendChild(stats);

    // --- special --------------------------------------------------------------
    const specialName = String(weapon.special || 'none').replace(/[-_]/g, ' ').toUpperCase();
    this.inspectorBodyEl.appendChild(
      el(
        'div',
        { class: 'ok-special', title: weapon.specialDescription },
        el('div', { class: 'ok-special__top' }, el('span', { class: 'ok-kicker', text: 'SPECIAL RULE' }), el('b', { text: specialName })),
        el('p', { text: weapon.specialDescription || 'No special rule. It just shoots.' }),
      ),
    );

    // --- slot focus (active category) -----------------------------------------
    const cat = this.selectedModuleCategory;
    const catLabel = categoryLabel(cat, this.categoryLabels);
    const accepted = (weapon.compatibleCategories ?? []).includes(cat);
    const catComps = this.sortedComponentsFor(cat).filter((c) => this.compatibleIds.has(c.id) && c.category === cat);
    const equippedId = this.working.modules?.[cat] ?? null;
    const slotRows = el('div', { class: 'ok-slotfocus__list' });
    for (const c of catComps) {
      const st = this.moduleStatus(c);
      const fx = describeComponentEffects(c.effects);
      const fxText = [...fx.boosts.slice(0, 2), ...fx.tradeoffs.slice(0, 1)].join(' · ') || fx.notes[0] || 'Cosmetic / flavor effect.';
      slotRows.appendChild(
        el(
          'button',
          {
            class: `ok-slotfocus__row ${st.equipped ? 'is-equipped' : ''} ${st.owned ? '' : 'is-locked'}`,
            fkey: `insp-slot-${cat}-${c.id}`,
            title: `${c.name}\n${c.description}\n${[...fx.boosts, ...fx.tradeoffs, ...fx.notes].join('\n')}\n${st.owned ? '' : `LOCKED — ${unlockHint(c.unlock)}`}`,
            style: { '--rarity': rarityMeta(c.rarity).color },
            attrs: { type: 'button' },
            on: { click: () => this.toggleModule(c) },
          },
          el('span', { class: 'ok-slotfocus__dot' }),
          el('span', { class: 'ok-slotfocus__text' }, el('b', { text: c.name }), el('small', { text: fxText })),
          el('span', { class: 'ok-slotfocus__state', html: okIcon(st.equipped ? 'check' : st.owned ? 'plus' : 'lock') }),
        ),
      );
    }
    if (slotRows.childElementCount === 0) {
      slotRows.appendChild(el('div', { class: 'ok-inline-note' }, el('span', { text: accepted ? 'No components in the catalog for this slot yet.' : `${weapon.name} has no bracket for ${catLabel} modules.` })));
    }
    const slotEquipped = equippedId ? this.componentMap.get(equippedId) : null;
    this.inspectorBodyEl.appendChild(
      el(
        'section',
        { class: 'ok-insp-section ok-slotfocus' },
        el(
          'div',
          { class: 'ok-insp-section__head' },
          el('span', { class: 'ok-insp-section__title', html: `${okIcon(categoryMeta(cat).icon)}<span>SLOT FOCUS · ${catLabel.toUpperCase()}</span>` }),
          el('button', { class: 'ok-minilink', fkey: 'insp-open-slot', attrs: { type: 'button' }, on: { click: () => this.pickCategory(cat) }, text: 'OPEN STATION \u2192' }),
        ),
        el('div', { class: 'ok-slotfocus__now' }, el('small', { text: slotEquipped ? `FITTED: ${slotEquipped.name}` : `EMPTY: nothing in the ${catLabel} slot` }), slotEquipped ? el('button', { class: 'ok-minilink ok-minilink--danger', attrs: { type: 'button' }, on: { click: () => this.unequipCategory(cat) }, text: 'PULL IT' }) : null),
        slotRows,
      ),
    );

    // --- fitted kit -----------------------------------------------------------
    const fitted = el('div', { class: 'ok-fitted' });
    const fittedCount = { n: 0 };
    for (const c of ALL_COMPONENT_CATEGORIES) {
      const id = this.working.modules?.[c];
      if (!id) continue;
      const comp = this.componentMap.get(id);
      if (!comp) continue;
      fittedCount.n++;
      const fx = describeComponentEffects(comp.effects);
      const fxText = [...fx.boosts.slice(0, 2), ...fx.tradeoffs.slice(0, 1)].join(' · ') || fx.notes[0] || categoryMeta(c).label;
      fitted.appendChild(
        el(
          'div',
          { class: 'ok-fitted__row', style: { '--rarity': rarityMeta(comp.rarity).color }, title: `${comp.name} — ${comp.description}\n${[...fx.boosts, ...fx.tradeoffs, ...fx.notes].join('\n')}` },
          el('span', { class: 'ok-fitted__dot' }),
          el('div', { class: 'ok-fitted__text' }, el('b', { text: comp.name }), el('small', { text: `${categoryLabel(c, this.categoryLabels).toUpperCase()} · ${fxText}` })),
          el('button', { class: 'ok-iconbtn ok-iconbtn--tiny ok-iconbtn--danger', attrs: { type: 'button', 'aria-label': `Unequip ${comp.name}` }, title: `Unequip ${comp.name}`, on: { click: () => this.unequipCategory(c) }, html: okIcon('close') }),
        ),
      );
    }
    if (this.working.charmId && CHARM_BY_ID[this.working.charmId]) {
      fittedCount.n++;
      const ch = CHARM_BY_ID[this.working.charmId];
      fitted.appendChild(
        el(
          'div',
          { class: 'ok-fitted__row', style: { '--rarity': rarityMeta(ch.rarity).color }, title: ch.blurb },
          el('span', { class: 'ok-fitted__dot' }),
          el('div', { class: 'ok-fitted__text' }, el('b', { text: ch.name }), el('small', { text: 'CHARM · DANGLING WITH PURPOSE' })),
          el('button', { class: 'ok-iconbtn ok-iconbtn--tiny ok-iconbtn--danger', attrs: { type: 'button', 'aria-label': `Unhook ${ch.name}` }, on: { click: () => this.toggleCharm(ch.id) }, html: okIcon('close') }),
        ),
      );
    }
    if (this.working.decalId && DECAL_BY_ID[this.working.decalId]) {
      fittedCount.n++;
      const d = DECAL_BY_ID[this.working.decalId];
      fitted.appendChild(
        el(
          'div',
          { class: 'ok-fitted__row', style: { '--rarity': rarityMeta(d.rarity).color }, title: d.blurb },
          el('span', { class: 'ok-fitted__dot' }),
          el('div', { class: 'ok-fitted__text' }, el('b', { text: d.name }), el('small', { text: 'DECAL · SHELL GRAPHICS' })),
          el('button', { class: 'ok-iconbtn ok-iconbtn--tiny ok-iconbtn--danger', attrs: { type: 'button', 'aria-label': `Strip ${d.name} decal` }, on: { click: () => this.toggleDecal(null) }, html: okIcon('close') }),
        ),
      );
    }
    this.inspectorBodyEl.appendChild(
      el(
        'section',
        { class: 'ok-insp-section' },
        el('div', { class: 'ok-insp-section__head' }, el('span', { class: 'ok-insp-section__title', html: `${okIcon('customization')}<span>FITTED KIT · ${fittedCount.n}</span>` }), el('span', { class: 'ok-insp-section__hint', text: 'click × to pull' })),
        fittedCount.n === 0 ? el('div', { class: 'ok-inline-note' }, el('span', { text: 'Bare bones build. Fit a module from the bench below or click a glowing hotspot on the launcher.' })) : fitted,
        el('div', { class: 'ok-insp-summary', html: `<span>${this.working.stickers.length} sticker${this.working.stickers.length === 1 ? '' : 's'}</span><span>${finishLabel(this.working.paint.finish)} finish</span><span>${patternLabel(this.working.paint.pattern)}</span>` }),
      ),
    );
  }

  // =========================================================================
  // 3D scene — lifecycle
  // =========================================================================

  private ghostMaterial: THREE.MeshBasicMaterial | null = null;
  private hitGeo: THREE.SphereGeometry | null = null;
  private turntableRotors: THREE.Object3D[] = [];

  private onWindowResize = (): void => {
    this.resizeScene();
  };

  private onContextLost = (e: Event): void => {
    e.preventDefault();
    this.switchToFallback();
  };

  private switchToFallback(): void {
    this.disposeScene();
    this.viewMode = 'fallback';
    this.fallbackDirty = true;
    this.renderAll(false);
  }

  /** Lazily create the WebGL scene; failures degrade gracefully to the 2D schematic. */
  private ensureScene(): void {
    if (this.sceneInitialized || this.disposed) return;
    try {
      this.initScene();
      this.viewMode = '3d';
    } catch (err) {
      console.warn('[Workbench] WebGL unavailable — falling back to 2D schematic preview.', err);
      this.disposeScene();
      this.viewMode = 'fallback';
      this.fallbackDirty = true;
    }
  }

  private initScene(): void {
    const canvas = this.canvasEl;
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0x120d0a, 1);
    this.renderer = renderer;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x130e0b);
    scene.fog = new THREE.Fog(0x150f0c, 10, 22);
    this.scene = scene;

    const camera = new THREE.PerspectiveCamera(36, 16 / 9, 0.1, 60);
    camera.position.set(2.4, 2.45, 6.05);
    camera.lookAt(0, WEAPON_Y, 0);
    this.camera = camera;

    this.raycaster = new THREE.Raycaster();
    this.raycaster.layers.set(1);
    this.hitGeo = new THREE.SphereGeometry(1, 10, 8);
    this.ghostMaterial = new THREE.MeshBasicMaterial({ color: 0xffcf66, wireframe: true, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });

    this.env = this.buildEnvironment(scene);
    this.buildTurntable(scene, this.env.ringMat, this.env.platterGlow);
    this.sceneInitialized = true;

    canvas.addEventListener('pointerdown', this.onCanvasPointerDown);
    canvas.addEventListener('pointermove', this.onCanvasPointerMove);
    canvas.addEventListener('pointerup', this.onCanvasPointerUp);
    canvas.addEventListener('pointercancel', this.onCanvasPointerUp);
    canvas.addEventListener('pointerleave', this.onCanvasPointerLeave);
    canvas.addEventListener('wheel', this.onCanvasWheel, { passive: false });
    canvas.addEventListener('dblclick', this.onCanvasDoubleClick);
    canvas.addEventListener('webglcontextlost', this.onContextLost);
    window.addEventListener('resize', this.onWindowResize);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObs = new ResizeObserver(() => this.resizeScene());
      this.resizeObs.observe(this.viewportEl);
    }

    this.resizeScene();
    this.rebuildModels();
    this.frameCameraGoal();
  }

  private disposeScene(): void {
    const canvas = this.canvasEl;
    if (canvas) {
      canvas.removeEventListener('pointerdown', this.onCanvasPointerDown);
      canvas.removeEventListener('pointermove', this.onCanvasPointerMove);
      canvas.removeEventListener('pointerup', this.onCanvasPointerUp);
      canvas.removeEventListener('pointercancel', this.onCanvasPointerUp);
      canvas.removeEventListener('pointerleave', this.onCanvasPointerLeave);
      canvas.removeEventListener('wheel', this.onCanvasWheel);
      canvas.removeEventListener('dblclick', this.onCanvasDoubleClick);
      canvas.removeEventListener('webglcontextlost', this.onContextLost);
    }
    window.removeEventListener('resize', this.onWindowResize);
    if (this.resizeObs) {
      try {
        this.resizeObs.disconnect();
      } catch {
        /* ignore */
      }
      this.resizeObs = null;
    }

    this.disposeModelPair();
    if (this.scene) {
      const envMap = this.scene.environment as THREE.Texture | null;
      if (envMap && typeof envMap.dispose === 'function') {
        try {
          envMap.dispose();
        } catch {
          /* ignore */
        }
      }
      this.scene.environment = null;
      disposeObjectTree(this.scene, false);
    }
    this.stickerLayer = null;

    if (this.ghostMaterial) {
      this.ghostMaterial.dispose();
      this.ghostMaterial = null;
    }
    if (this.hitMaterial) {
      this.hitMaterial.dispose();
      this.hitMaterial = null;
    }
    if (this.hitGeo) {
      this.hitGeo.dispose();
      this.hitGeo = null;
    }
    if (this.renderer) {
      try {
        this.renderer.dispose();
        this.renderer.forceContextLoss();
      } catch {
        /* ignore */
      }
    }
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.env = null;
    this.turntableRoot = null;
    this.weaponPivot = null;
    this.slotCurrent = null;
    this.slotBefore = null;
    this.turntableRotors = [];
    this.anchors = [];
    this.sceneInitialized = false;
  }

  private resizeScene(): void {
    if (!this.sceneInitialized || !this.renderer || !this.camera) return;
    const w = Math.max(2, Math.floor(this.viewportEl.clientWidth));
    const h = Math.max(2, Math.floor(this.viewportEl.clientHeight));
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.frameCameraGoal();
    if (this.openFlag) {
      this.updateCamera(0.016, true);
      this.renderFrame();
      this.updateHotspotPositions();
    }
  }

  private startLoop(): void {
    this.stopLoop();
    if (typeof requestAnimationFrame !== 'function') return;
    this.lastRafStamp = 0;
    const tick = (ts: number): void => {
      if (!this.openFlag || this.disposed) {
        this.rafId = 0;
        return;
      }
      this.rafId = requestAnimationFrame(tick);
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now - this.lastExternalStep < 55) {
        this.lastRafStamp = ts;
        return;
      }
      const dt = this.lastRafStamp > 0 ? clamp((ts - this.lastRafStamp) / 1000, 0, 0.1) : 0.016;
      this.lastRafStamp = ts;
      this.stepScene(dt, false);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  private stopLoop(): void {
    if (this.rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }

  // =========================================================================
  // 3D scene — turntable + environment
  // =========================================================================

  private buildTurntable(scene: THREE.Scene, ringMat: THREE.MeshStandardMaterial, platterGlow: THREE.MeshStandardMaterial): void {
    const root = new THREE.Group();
    root.position.set(0, TABLE_Y, 0);

    const baseMat = new THREE.MeshStandardMaterial({ color: 0x25211f, metalness: 0.6, roughness: 0.42 });
    const platter = new THREE.Mesh(new THREE.CylinderGeometry(1.36, 1.43, 0.075, 56), baseMat);
    platter.position.y = 0.0375;
    platter.castShadow = true;
    platter.receiveShadow = true;
    root.add(platter);

    const matTex = makeMatTexture();
    const matMesh = new THREE.Mesh(new THREE.CircleGeometry(1.28, 56), new THREE.MeshStandardMaterial({ map: matTex, roughness: 0.86, metalness: 0.05 }));
    matMesh.rotation.x = -Math.PI / 2;
    matMesh.position.y = 0.0765;
    matMesh.receiveShadow = true;
    root.add(matMesh);
    this.turntableRotors = [platter, matMesh];

    const rim = new THREE.Mesh(new THREE.TorusGeometry(1.39, 0.03, 10, 72), ringMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.066;
    root.add(rim);

    const glowRing = new THREE.Mesh(new THREE.TorusGeometry(1.465, 0.022, 8, 72), platterGlow);
    glowRing.rotation.x = Math.PI / 2;
    glowRing.position.y = 0.014;
    root.add(glowRing);

    const feetMat = new THREE.MeshStandardMaterial({ color: 0x151312, metalness: 0.5, roughness: 0.6 });
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.09, 0.05, 12), feetMat);
      foot.position.set(Math.cos(a) * 1.32, -0.02, Math.sin(a) * 1.32);
      root.add(foot);
    }

    const pivot = new THREE.Group();
    pivot.position.set(0, 0.54, 0);
    const slotCurrent = new THREE.Group();
    const slotBefore = new THREE.Group();
    pivot.add(slotCurrent);
    pivot.add(slotBefore);
    root.add(pivot);

    scene.add(root);
    this.turntableRoot = root;
    this.weaponPivot = pivot;
    this.slotCurrent = slotCurrent;
    this.slotBefore = slotBefore;
  }

  private buildEnvironment(scene: THREE.Scene): SceneEnv {
    const std = (params: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial(params);
    const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, cast = false, receive = false): THREE.Mesh => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = cast;
      m.receiveShadow = receive;
      return m;
    };

    // --- image-based lighting: procedural equirect environment ------------------
    // Metal and chrome finishes need reflections; this warm workshop panorama gives
    // every MeshStandardMaterial something to mirror without loading any asset.
    const envTex = makeEnvironmentTexture();
    envTex.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = envTex;
    scene.environmentIntensity = 0.85;

    // --- lighting rig --------------------------------------------------------
    scene.add(new THREE.HemisphereLight(0xffe3c0, 0x1c130e, 0.62));
    scene.add(new THREE.AmbientLight(0xfff0dd, 0.3));

    const keyLight = new THREE.DirectionalLight(0xfff0d8, 1.7);
    keyLight.position.set(2.4, 4.9, 4.4);
    keyLight.target.position.set(0, 1.15, 0);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -4.6;
    keyLight.shadow.camera.right = 4.6;
    keyLight.shadow.camera.top = 4.6;
    keyLight.shadow.camera.bottom = -2.4;
    keyLight.shadow.camera.near = 0.6;
    keyLight.shadow.camera.far = 16;
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);
    scene.add(keyLight.target);

    const fillLight = new THREE.DirectionalLight(0x8ecbff, 0.5);
    fillLight.position.set(-4.2, 3.0, 3.8);
    scene.add(fillLight);

    const rimLight = new THREE.SpotLight(0x7fdcff, 42, 12, 0.6, 0.8, 1.6);
    rimLight.position.set(-2.4, 2.7, -1.9);
    rimLight.target.position.set(0, WEAPON_Y, 0);
    scene.add(rimLight);
    scene.add(rimLight.target);

    const frontSpot = new THREE.SpotLight(0xfff3e0, 36, 11, 0.62, 0.85, 1.5);
    frontSpot.position.set(0.7, 2.5, 4.6);
    frontSpot.target.position.set(0, WEAPON_Y, 0);
    scene.add(frontSpot);
    scene.add(frontSpot.target);

    // --- room shell ----------------------------------------------------------
    const wallMat = std({ map: makeWallTexture(), roughness: 0.96, metalness: 0 });
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(20, 7), wallMat);
    wall.position.set(0, 3.1, WALL_Z);
    wall.receiveShadow = true;
    scene.add(wall);

    const floorMat = std({ color: 0x241c17, roughness: 0.92, metalness: 0.05, map: makeWoodTexture(3, 3) });
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(22, 16), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(0, -0.002, 2.6);
    floor.receiveShadow = true;
    scene.add(floor);

    const darkWood = std({ color: 0x4a3121, roughness: 0.72, metalness: 0.05 });
    const wainscot = new THREE.Mesh(new THREE.BoxGeometry(20, 0.9, 0.08), std({ color: 0x3a271b, roughness: 0.78, map: makeWoodTexture(3, 0.5) }));
    wainscot.position.set(0, 0.45, WALL_Z + 0.05);
    scene.add(wainscot);
    scene.add(box(20, 0.09, 0.13, darkWood, 0, 0.93, WALL_Z + 0.08));

    // ceiling darkness + beams
    const beamMat = std({ color: 0x2a1c14, roughness: 0.9 });
    scene.add(box(20, 0.16, 0.22, beamMat, 0, 4.95, -1.4));
    scene.add(box(20, 0.16, 0.22, beamMat, 0, 4.95, 0.6));

    // --- workbench -----------------------------------------------------------
    const topMat = std({ map: makeWoodTexture(2.4, 1), roughness: 0.6, metalness: 0.06 });
    const top = box(7.9, 0.12, 2.2, topMat, 0, TABLE_Y - 0.06, 0.06, true, true);
    scene.add(top);
    const apronMat = std({ map: makeWoodTexture(2, 0.5), color: 0xb59b86, roughness: 0.74 });
    scene.add(box(7.7, 0.58, 0.1, apronMat, 0, 0.57, 1.12, true, true));
    const legMat = std({ color: 0x34241a, roughness: 0.8 });
    for (const lx of [-3.72, 3.72]) {
      scene.add(box(0.16, 0.9, 0.16, legMat, lx, 0.45, 1.02, true, false));
      scene.add(box(0.16, 0.9, 0.16, legMat, lx, 0.45, -0.86, false, false));
    }
    scene.add(box(7.5, 0.06, 1.75, std({ color: 0x3c2a1e, roughness: 0.85 }), 0, 0.18, 0.08, false, true));

    const drawerMat = std({ map: makeWoodTexture(1, 0.4), color: 0xd9c3ab, roughness: 0.7 });
    const handleMat = std({ color: 0xb9b3a8, metalness: 0.9, roughness: 0.3 });
    const drawerXs = [-2.86, -0.95, 0.95, 2.86];
    for (const dx of drawerXs) {
      for (const dy of [0.7, 0.41]) {
        scene.add(box(1.62, 0.2, 0.05, drawerMat, dx, dy, 1.165, false, false));
        const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.62, 10), handleMat);
        handle.rotation.z = Math.PI / 2;
        handle.position.set(dx, dy + 0.02, 1.215);
        scene.add(handle);
        for (const ox of [-0.26, 0.26]) scene.add(box(0.03, 0.03, 0.05, handleMat, dx + ox, dy + 0.02, 1.195));
        const plate = box(0.2, 0.055, 0.012, std({ color: 0xf4ead8, roughness: 0.9 }), dx, dy - 0.055, 1.195, false, false);
        scene.add(plate);
      }
    }

    // --- pegboard + frame -------------------------------------------------------
    const pegTex = makePegboardTexture();
    pegTex.repeat.set(28.75, 9.4);
    const peg = box(4.6, 1.5, 0.06, std({ map: pegTex, roughness: 0.88, metalness: 0.02 }), 0, 2.17, WALL_Z + 0.06, false, true);
    scene.add(peg);
    const frameMat = std({ color: 0x4c3322, roughness: 0.7 });
    scene.add(box(4.82, 0.075, 0.1, frameMat, 0, 2.955, WALL_Z + 0.085, true));
    scene.add(box(4.82, 0.075, 0.1, frameMat, 0, 1.385, WALL_Z + 0.085));
    scene.add(box(0.075, 1.5, 0.1, frameMat, -2.37, 2.17, WALL_Z + 0.085));
    scene.add(box(0.075, 1.5, 0.1, frameMat, 2.37, 2.17, WALL_Z + 0.085));

    // --- pegboard contents ------------------------------------------------------
    const metalMat = std({ color: 0xaeb6bd, metalness: 0.9, roughness: 0.32 });
    const darkMetal = std({ color: 0x23272b, metalness: 0.75, roughness: 0.4 });
    const pegZ = WALL_Z + 0.115;

    const hang = (mesh: THREE.Mesh, x: number, y: number, z = pegZ): THREE.Mesh => {
      mesh.position.set(x, y, z);
      scene.add(mesh);
      return mesh;
    };
    const silhouettes: [Parameters<typeof makeGunSilhouette>[0], number, number, number][] = [
      ['smg', -1.55, 2.5, 0.5],
      ['pistol', -0.62, 2.63, 0.46],
      ['rifle', 1.28, 2.56, 0.44],
      ['shotgun', 0.42, 2.66, 0.4],
    ];
    for (const [kind, x, y, s] of silhouettes) {
      const m = makeGunSilhouette(kind);
      m.scale.setScalar(s);
      m.position.set(x, y, pegZ + 0.005);
      m.rotation.z = kind === 'pistol' ? -0.08 : 0.03;
      scene.add(m);
    }

    // top peg rail + pegs
    scene.add(box(4.4, 0.055, 0.07, frameMat, 0, 2.88, WALL_Z + 0.12));
    for (let x = -2.05; x <= 2.06; x += 0.41) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.11, 8), handleMat);
      p.rotation.x = Math.PI / 2;
      p.position.set(x, 2.88, pegZ + 0.04);
      scene.add(p);
    }
    // sparse extra pegs
    for (const [px, py] of [[-2.1, 2.2], [-2.1, 1.7], [2.12, 2.75], [2.12, 1.95], [-1.15, 1.85], [0.95, 1.9]]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.1, 8), handleMat);
      p.rotation.x = Math.PI / 2;
      p.position.set(px, py, pegZ + 0.03);
      scene.add(p);
    }

    // tools
    const wrench = new THREE.Group();
    wrench.add(box(0.05, 0.42, 0.022, metalMat, 0, -0.02, 0));
    const jaw = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.02, 8, 16, Math.PI * 1.45), metalMat);
    jaw.position.set(0, 0.21, 0);
    jaw.rotation.z = Math.PI * 0.78;
    wrench.add(jaw);
    const ringEnd = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.018, 8, 16), metalMat);
    ringEnd.position.set(0, -0.25, 0);
    wrench.add(ringEnd);
    wrench.position.set(-2.08, 2.42, pegZ);
    wrench.rotation.z = 0.06;
    scene.add(wrench);

    const hammer = new THREE.Group();
    const hHandle = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.022, 0.46, 10), std({ color: 0xb9823f, roughness: 0.6 }));
    hammer.add(hHandle);
    hammer.add(box(0.19, 0.07, 0.055, metalMat, 0, 0.23, 0));
    hammer.add(box(0.06, 0.085, 0.06, metalMat, -0.075, 0.23, 0));
    hammer.position.set(-2.04, 1.86, pegZ);
    hammer.rotation.z = -0.12;
    scene.add(hammer);

    const screwColors = [0xe5613f, 0x1f8a8c, 0xf2b33d];
    for (let i = 0; i < 3; i++) {
      const x = 1.95 + i * 0.11;
      const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.034, 0.12, 10), std({ color: screwColors[i], roughness: 0.5 }));
      handle.position.set(x, 2.36, pegZ);
      scene.add(handle);
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.26, 6), metalMat);
      shaft.position.set(x, 2.17, pegZ);
      scene.add(shaft);
    }

    const pliers = new THREE.Group();
    pliers.add(box(0.03, 0.28, 0.02, metalMat, -0.035, -0.08, 0));
    pliers.add(box(0.03, 0.28, 0.02, metalMat, 0.035, -0.08, 0));
    pliers.add(box(0.035, 0.14, 0.025, darkMetal, -0.025, 0.14, 0));
    pliers.add(box(0.035, 0.14, 0.025, darkMetal, 0.025, 0.14, 0));
    pliers.position.set(2.06, 1.74, pegZ);
    pliers.rotation.z = 0.15;
    scene.add(pliers);

    const coil = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.035, 10, 26), std({ color: 0xd7c04a, roughness: 0.55 }));
    coil.position.set(-1.3, 1.8, pegZ + 0.02);
    scene.add(coil);
    const coil2 = coil.clone();
    coil2.scale.setScalar(0.78);
    coil2.position.set(-1.3, 1.8, pegZ + 0.06);
    scene.add(coil2);

    const tapeRoll = new THREE.Mesh(new THREE.TorusGeometry(0.085, 0.04, 10, 20), std({ color: 0x2e2e33, roughness: 0.5, metalness: 0.2 }));
    tapeRoll.position.set(-1.02, 1.68, pegZ + 0.03);
    scene.add(tapeRoll);

    // --- shelf above pegboard + collectibles -------------------------------------
    scene.add(box(5.5, 0.06, 0.44, std({ map: makeWoodTexture(1.6, 0.2), color: 0xd8bfa2, roughness: 0.66 }), 0, 3.06, WALL_Z + 0.27, true, true));
    for (const bx of [-2.25, 2.25]) scene.add(box(0.06, 0.22, 0.34, darkWood, bx, 2.93, WALL_Z + 0.22));

    const cupBig = makeTrophyCup(1);
    cupBig.position.set(-2.02, 3.09, WALL_Z + 0.29);
    scene.add(cupBig);
    const starTrophy = makeStarTrophy(1);
    starTrophy.position.set(-1.45, 3.09, WALL_Z + 0.28);
    scene.add(starTrophy);
    const cupSmall = makeTrophyCup(0.78);
    cupSmall.position.set(-0.95, 3.09, WALL_Z + 0.29);
    cupSmall.rotation.y = -0.3;
    scene.add(cupSmall);
    const boombox = makeBoombox();
    boombox.position.set(0.95, 3.09, WALL_Z + 0.3);
    boombox.rotation.y = -0.14;
    scene.add(boombox);
    const shelfCans: ['kola' | 'fuel' | 'eagle', number][] = [['kola', 1.52], ['fuel', 1.68], ['eagle', 1.88]];
    for (const [kind, x] of shelfCans) {
      const can = makeCan(kind);
      can.position.set(x, 3.09, WALL_Z + 0.3 + ((x * 10) % 0.07) - 0.03);
      scene.add(can);
    }

    // --- neon sign ----------------------------------------------------------------
    const neonTex = makeNeonTexture();
    const neonMat = new THREE.MeshBasicMaterial({ map: neonTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, opacity: 0.95 });
    const neon = new THREE.Mesh(new THREE.PlaneGeometry(2.9, 0.78), neonMat);
    neon.position.set(0, 3.5, WALL_Z + 0.1);
    scene.add(neon);
    const neonLight = new THREE.PointLight(0xff4fa3, 2.4, 5.5, 2);
    neonLight.position.set(0, 3.4, WALL_Z + 0.75);
    scene.add(neonLight);

    // --- flag ---------------------------------------------------------------------
    const flagGeo = new THREE.PlaneGeometry(1.55, 1.03, 16, 8);
    const flagBase = new Float32Array(flagGeo.attributes.position.array as Float32Array);
    const flagMat = new THREE.MeshStandardMaterial({ map: makeFlagTexture(), roughness: 0.82, metalness: 0.0, side: THREE.DoubleSide, emissive: 0x1a0a08, emissiveIntensity: 0.35 });
    const flag = new THREE.Mesh(flagGeo, flagMat);
    flag.position.set(3.42, 2.98, WALL_Z + 0.16);
    flag.rotation.y = -0.13;
    scene.add(flag);
    scene.add(box(0.05, 1.14, 0.05, frameMat, 4.18, 2.98, WALL_Z + 0.1));

    // --- posters ------------------------------------------------------------------
    const posterMat = (kind: 'liberty' | 'kola' | 'rules'): THREE.MeshStandardMaterial => {
      const tex = makePosterTexture(kind);
      return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.86, metalness: 0, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.1 });
    };
    const posterA = new THREE.Mesh(new THREE.PlaneGeometry(1.12, 1.45), posterMat('liberty'));
    posterA.position.set(-4.35, 2.86, WALL_Z + 0.055);
    posterA.rotation.y = 0.1;
    scene.add(posterA);
    const posterB = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 1.22), posterMat('rules'));
    posterB.position.set(3.46, 1.66, WALL_Z + 0.055);
    posterB.rotation.y = -0.07;
    scene.add(posterB);
    const posterC = new THREE.Mesh(new THREE.PlaneGeometry(0.88, 0.88), posterMat('kola'));
    posterC.position.set(-4.4, 1.38, WALL_Z + 0.055);
    posterC.rotation.y = 0.07;
    scene.add(posterC);
    // poster tape corners
    for (const [px, py, rot] of [[-4.88, 3.52, 0.4], [-3.82, 3.52, -0.4], [3.94, 2.22, 0.35], [2.98, 2.22, -0.35]]) {
      const tape = box(0.14, 0.05, 0.006, std({ color: 0xf4ead8, roughness: 0.9 }), px, py, WALL_Z + 0.07);
      tape.rotation.z = rot;
      scene.add(tape);
    }

    // --- wall-mounted skate decks ---------------------------------------------------
    const deckA = makeDeck(0x1f8a8c, 0xe5613f, 0xf2b33d);
    deckA.position.set(-5.38, 2.72, WALL_Z + 0.12);
    deckA.rotation.z = 0.05;
    scene.add(deckA);
    const deckB = makeDeck(0xf2b33d, 0x1e2a44, 0xe3437a);
    deckB.position.set(-6.06, 2.72, WALL_Z + 0.12);
    deckB.rotation.z = -0.06;
    scene.add(deckB);
    // extra deck leaning against the left end of the bench, on the garage floor
    const deckC = makeDeck(0xe5613f, 0x1f8a8c, 0xf4ead8);
    deckC.position.set(-4.22, 0.86, 0.42);
    deckC.rotation.set(0.06, 0.25, -0.24);
    deckC.scale.setScalar(1.02);
    scene.add(deckC);

    // --- CRT television on the left of the bench ------------------------------------
    const tv = new THREE.Group();
    tv.position.set(-2.88, TABLE_Y, -1.24);
    tv.rotation.y = 0.3;
    const tvBody = box(0.92, 0.66, 0.6, std({ color: 0x3b3631, roughness: 0.62, metalness: 0.2 }), 0, 0.37, 0, true, false);
    tv.add(tvBody);
    tv.add(box(0.86, 0.6, 0.035, std({ color: 0x171514, roughness: 0.48, metalness: 0.25 }), 0, 0.37, 0.305));
    tv.add(box(0.8, 0.56, 0.02, std({ color: 0x262220, roughness: 0.4, metalness: 0.35 }), 0, 0.37, 0.322));
    const tvCanvas = document.createElement('canvas');
    tvCanvas.width = 256;
    tvCanvas.height = 192;
    const tvCtx = tvCanvas.getContext('2d');
    if (!tvCtx) throw new Error('2D canvas unavailable');
    const tvTex = new THREE.CanvasTexture(tvCanvas);
    tvTex.colorSpace = THREE.SRGBColorSpace;
    const tvMat = new THREE.MeshBasicMaterial({ map: tvTex, toneMapped: false });
    const tvScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.46), tvMat);
    tvScreen.position.set(-0.07, 0.38, 0.336);
    tv.add(tvScreen);
    for (let i = 0; i < 6; i++) tv.add(box(0.22, 0.012, 0.01, std({ color: 0x0f0e0d, roughness: 0.6 }), 0.3, 0.2 + i * 0.024, 0.335));
    for (let i = 0; i < 2; i++) {
      const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.036, 0.035, 14), std({ color: 0x9a9388, roughness: 0.4, metalness: 0.6 }));
      knob.rotation.x = Math.PI / 2;
      knob.position.set(0.3, 0.44 + i * 0.09, 0.34);
      tv.add(knob);
    }
    const tvLed = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 8), new THREE.MeshBasicMaterial({ color: 0xff4a3d, toneMapped: false }));
    tvLed.position.set(0.3, 0.16, 0.34);
    tv.add(tvLed);
    const antennaMat = std({ color: 0xc2c7cc, metalness: 0.9, roughness: 0.3 });
    for (const dir of [-1, 1]) {
      const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.01, 0.52, 6), antennaMat);
      ant.position.set(dir * 0.12, 0.94, -0.08);
      ant.rotation.z = -dir * 0.42;
      tv.add(ant);
    }
    const tvBase = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 0.05, 14), std({ color: 0x1a1817, roughness: 0.6 }));
    tvBase.position.set(0, 0.025, 0);
    tv.add(tvBase);
    scene.add(tv);
    const tvLight = new THREE.PointLight(0x86d4ff, 2.8, 3.4, 2);
    tvLight.position.set(-0.08, 0.45, 0.6);
    tv.add(tvLight);

    // --- computer terminal on the right of the bench --------------------------------
    const term = new THREE.Group();
    term.position.set(2.86, TABLE_Y, -1.2);
    term.rotation.y = -0.3;
    const beige = std({ color: 0xc9bfa6, roughness: 0.62, metalness: 0.12 });
    const beigeDark = std({ color: 0x9a917b, roughness: 0.66, metalness: 0.12 });
    term.add(box(0.8, 0.1, 0.52, beigeDark, 0, 0.05, 0, true, false));
    const kb = box(0.7, 0.035, 0.2, beige, 0, 0.115, 0.25);
    kb.rotation.x = 0.09;
    term.add(kb);
    for (let r = 0; r < 2; r++) for (let c = 0; c < 9; c++) term.add(box(0.056, 0.012, 0.05, std({ color: 0x6f6757, roughness: 0.7 }), -0.29 + c * 0.072, 0.148 + r * 0.002 - r * 0.012, 0.17 + r * 0.06));
    term.add(box(0.66, 0.5, 0.46, beige, 0, 0.37, -0.03, true, false));
    term.add(box(0.58, 0.42, 0.03, std({ color: 0x2a261f, roughness: 0.45, metalness: 0.2 }), 0, 0.38, 0.2));
    const termCanvas = document.createElement('canvas');
    termCanvas.width = 256;
    termCanvas.height = 192;
    const termCtx = termCanvas.getContext('2d');
    if (!termCtx) throw new Error('2D canvas unavailable');
    const termTex = new THREE.CanvasTexture(termCanvas);
    termTex.colorSpace = THREE.SRGBColorSpace;
    const termMat = new THREE.MeshBasicMaterial({ map: termTex, toneMapped: false });
    const termScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.34), termMat);
    termScreen.position.set(0, 0.38, 0.222);
    term.add(termScreen);
    term.add(box(0.18, 0.045, 0.012, std({ color: 0x2a2620, roughness: 0.5 }), 0, 0.155, 0.2));
    const termLed = new THREE.Mesh(new THREE.SphereGeometry(0.011, 8, 8), new THREE.MeshBasicMaterial({ color: 0x6cff98, toneMapped: false }));
    termLed.position.set(0.27, 0.155, 0.222);
    term.add(termLed);
    const termLight = new THREE.PointLight(0x5cff9a, 1.2, 2.0, 2);
    termLight.position.set(0, 0.42, 0.52);
    term.add(termLight);
    scene.add(term);
    const termLines = [
      '> KICKFLIP.SYS v4.04 BOOT .. OK',
      '> GARAGE LINK ........... ONLINE',
      '> TURNTABLE CAL ......... 0.03 DEG',
      '> LOADOUT LEDGER ........ SYNCED',
      '> PAINT RESERVOIR ....... 87% FULL',
      '> STICKERS .............. PLENTIFUL',
      '> EAGLE VISION .......... ENABLED',
      '> TAX AUDIT ............. PENDING',
      '> MORAL SUPPORT ......... LOADING',
      '> AWAITING INPUT_',
    ];

    // --- overhead pendant lamps --------------------------------------------------------
    const beamTex = makeBeamTexture();
    const lampMat = std({ color: 0x2f3b39, metalness: 0.7, roughness: 0.42 });
    const lampInnerMat = new THREE.MeshBasicMaterial({ color: 0xffd9a0, toneMapped: false });
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xfff1cc, toneMapped: false });
    const lamps: SceneEnv['lamps'] = [];
    const lampDefs: { x: number; topY: number; lampY: number; z: number; tx: number; ty: number; tz: number; intensity: number; beam: boolean; phase: number }[] = [
      { x: -1.95, topY: 5.3, lampY: 3.46, z: -0.86, tx: -0.55, ty: 1.05, tz: 0.05, intensity: 46, beam: true, phase: 0.2 },
      { x: 1.95, topY: 5.3, lampY: 3.46, z: -0.86, tx: 0.55, ty: 1.05, tz: 0.05, intensity: 46, beam: true, phase: 2.1 },
      { x: 0.0, topY: 5.3, lampY: 3.68, z: -1.62, tx: 0, ty: 1.25, tz: 0, intensity: 58, beam: false, phase: 4.0 },
    ];
    for (const def of lampDefs) {
      const pivot = new THREE.Group();
      pivot.position.set(def.x, def.topY, def.z);
      const drop = def.topY - def.lampY;
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, drop - 0.1, 8), lampMat);
      rod.position.y = -(drop - 0.1) / 2;
      pivot.add(rod);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 0.08, 14), lampMat);
      cap.position.y = -0.04;
      pivot.add(cap);
      const shade = new THREE.Mesh(new THREE.ConeGeometry(0.38, 0.32, 30, 1, true), lampMat);
      shade.position.y = -drop + 0.02;
      shade.material.side = THREE.DoubleSide;
      pivot.add(shade);
      const inner = new THREE.Mesh(new THREE.ConeGeometry(0.355, 0.3, 30, 1, true), lampInnerMat);
      inner.position.y = -drop + 0.015;
      inner.material.side = THREE.BackSide;
      pivot.add(inner);
      const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.075, 14, 10), bulbMat);
      bulb.position.y = -drop - 0.085;
      pivot.add(bulb);
      const spot = new THREE.SpotLight(0xffc98a, def.intensity, 11.5, 0.66, 0.8, 2);
      spot.position.set(0, -drop - 0.1, 0);
      const target = new THREE.Object3D();
      target.position.set(def.tx, def.ty, def.tz);
      scene.add(target);
      spot.target = target;
      pivot.add(spot);
      if (def.beam) {
        const beamGeo = new THREE.ConeGeometry(1.12, 2.2, 30, 1, true);
        const beamMat = new THREE.MeshBasicMaterial({ map: beamTex, color: 0xffc98a, transparent: true, opacity: 0.42, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false });
        const beam = new THREE.Mesh(beamGeo, beamMat);
        beam.position.y = -drop - 0.16 - 1.1;
        beam.renderOrder = 3;
        pivot.add(beam);
      }
      scene.add(pivot);
      lamps.push({ pivot, phase: def.phase, amp: 0.022 });
    }

    // --- floating dust ---------------------------------------------------------------
    const dustCount = 170;
    const dustPos = new Float32Array(dustCount * 3);
    const dustRand = seededRandom('griptape-dust');
    for (let i = 0; i < dustCount; i++) {
      dustPos[i * 3] = (dustRand() - 0.5) * 8.5;
      dustPos[i * 3 + 1] = 0.7 + dustRand() * 3.4;
      dustPos[i * 3 + 2] = -2.6 + dustRand() * 4.6;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    const dustMat = new THREE.PointsMaterial({ size: 0.042, map: makeDustSprite(), transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffe0b0, sizeAttenuation: true });
    const dustPoints = new THREE.Points(dustGeo, dustMat);
    scene.add(dustPoints);

    // --- props on the bench -------------------------------------------------------------
    const toolbox = new THREE.Group();
    const redMat = std({ color: 0xb3342a, metalness: 0.55, roughness: 0.42 });
    toolbox.add(box(0.62, 0.2, 0.3, redMat, 0, 0.1, 0, true, false));
    toolbox.add(box(0.64, 0.05, 0.32, std({ color: 0xc9463b, metalness: 0.6, roughness: 0.38 }), 0, 0.22, 0, true, false));
    toolbox.add(box(0.36, 0.045, 0.045, handleMat, 0, 0.28, 0));
    for (const hx of [-0.16, 0.16]) toolbox.add(box(0.035, 0.06, 0.035, handleMat, hx, 0.255, 0));
    for (const lx of [-0.18, 0.18]) toolbox.add(box(0.05, 0.07, 0.02, handleMat, lx, 0.215, 0.165));
    toolbox.position.set(2.68, TABLE_Y, 0.55);
    toolbox.rotation.y = -0.34;
    scene.add(toolbox);

    const benchCanDefs: ['kola' | 'fuel' | 'eagle', number, number, number, boolean][] = [
      ['kola', -2.52, TABLE_Y, 0.62, false],
      ['eagle', -2.72, TABLE_Y, 0.44, false],
      ['fuel', -2.95, TABLE_Y + 0.075, 0.2, true],
    ];
    for (const [kind, x, y, z, lying] of benchCanDefs) {
      const can = makeCan(kind);
      can.position.set(x, y, z);
      if (lying) {
        can.rotation.set(0, 0.5, Math.PI / 2);
        can.position.y = TABLE_Y + 0.078;
      }
      scene.add(can);
    }

    const sprayColors = [0xe3437a, 0x1f8a8c, 0xffd166];
    for (let i = 0; i < 3; i++) {
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.2, 14), std({ color: sprayColors[i], metalness: 0.45, roughness: 0.4 }));
      body.position.set(-2.12 + i * 0.11, TABLE_Y + 0.1, -0.42 + (i % 2) * 0.1);
      body.castShadow = true;
      scene.add(body);
      const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.036, 0.04, 12), std({ color: 0xf0ece2, metalness: 0.3, roughness: 0.5 }));
      cap.position.set(body.position.x, TABLE_Y + 0.22, body.position.z);
      scene.add(cap);
    }

    const flatWrench = wrench.clone();
    flatWrench.position.set(1.75, TABLE_Y + 0.024, 0.86);
    flatWrench.rotation.set(-Math.PI / 2, 0, 0.45);
    scene.add(flatWrench);

    const benchTape = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.05, 10, 22), std({ color: 0x2c2c30, roughness: 0.5, metalness: 0.25 }));
    benchTape.rotation.x = Math.PI / 2;
    benchTape.position.set(-1.82, TABLE_Y + 0.052, 0.84);
    scene.add(benchTape);

    const magazineStack = new THREE.Group();
    for (let i = 0; i < 4; i++) {
      const mag = box(0.5, 0.014, 0.34, std({ color: i % 2 === 0 ? 0xe5613f : 0xf2b33d, roughness: 0.8 }), 0, i * 0.015, 0, i === 3, false);
      mag.rotation.y = (i - 1.5) * 0.08;
      magazineStack.add(mag);
    }
    magazineStack.position.set(1.78, TABLE_Y, -0.74);
    magazineStack.rotation.y = 0.35;
    scene.add(magazineStack);

    // scattered stickers on the bench front & toolbox
    const slapDefs: [number, number, number, number, string][] = [
      [-3.35, TABLE_Y + 0.01, 0.92, 0.2, 'send-it'],
      [3.05, TABLE_Y + 0.01, 0.95, -0.3, 'lucky-landing'],
      [2.4, TABLE_Y + 0.014, 0.86, 0.5, 'mixtape-98'],
    ];
    for (const [sx, sy, sz, rot, sid] of slapDefs) {
      const def = STICKER_BY_ID[sid];
      if (!def) continue;
      const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(def.color), transparent: true, opacity: 0.92 });
      const patch = new THREE.Mesh(new THREE.CircleGeometry(0.07, 20), mat);
      patch.rotation.x = -Math.PI / 2;
      patch.rotation.z = rot;
      patch.position.set(sx, sy + 0.003, sz);
      scene.add(patch);
    }

    // small crate + paint tins under the bench (visible through the legs)
    scene.add(box(0.9, 0.42, 0.6, std({ color: 0x6a4a2f, roughness: 0.85 }), -2.7, 0.42, 0.25, false, false));
    scene.add(box(0.62, 0.34, 0.5, std({ color: 0x7a5636, roughness: 0.85 }), 2.55, 0.38, 0.18, false, false));

    const ringMat = new THREE.MeshStandardMaterial({ color: 0x9a8a6a, metalness: 0.85, roughness: 0.28, emissive: 0xffd166, emissiveIntensity: 0.9 });
    const platterGlow = new THREE.MeshStandardMaterial({ color: 0x3a3632, metalness: 0.4, roughness: 0.4, emissive: 0xffd166, emissiveIntensity: 0.7 });

    return {
      tv: { ctx: tvCtx, tex: tvTex, mat: tvMat, light: tvLight, timer: 0, tick: 0, width: 256, height: 192 },
      terminal: { ctx: termCtx, tex: termTex, mat: termMat, light: termLight, timer: 0, scroll: 0, width: 256, height: 192, lines: termLines },
      flag: { mesh: flag, base: flagBase },
      neon: { mat: neonMat, light: neonLight },
      lamps,
      dust: { points: dustPoints, base: dustPos.slice(), geo: dustGeo },
      platterGlow,
      ringMat,
      tvPosterMaterials: [],
    };
  }

  // =========================================================================
  // 3D scene — weapon models
  // =========================================================================

  private disposeModelPair(): void {
    if (this.stickerLayer) {
      this.disposeStickerLayer();
    }
    if (this.currentModel) {
      if (this.slotCurrent) this.slotCurrent.remove(this.currentFit?.fitGroup ?? this.currentModel);
      peerDisposeModel(this.currentModel);
      this.currentModel = null;
    }
    if (this.beforeModel) {
      if (this.slotBefore) this.slotBefore.remove(this.beforeFit?.fitGroup ?? this.beforeModel);
      peerDisposeModel(this.beforeModel);
      this.beforeModel = null;
    }
    if (this.currentFit) {
      if (this.currentFit.fitGroup.parent) this.currentFit.fitGroup.parent.remove(this.currentFit.fitGroup);
    }
    if (this.beforeFit) {
      if (this.beforeFit.fitGroup.parent) this.beforeFit.fitGroup.parent.remove(this.beforeFit.fitGroup);
    }
    this.currentFit = null;
    this.beforeFit = null;
    this.anchors = [];
  }

  private disposeStickerLayer(): void {
    const layer = this.stickerLayer;
    if (!layer) return;
    if (layer.parent) layer.parent.remove(layer);
    layer.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.geometry?.dispose?.();
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          if (!m) continue;
          const mat = m as THREE.MeshBasicMaterial;
          if (mat.map) mat.map.dispose();
          mat.dispose();
        }
      }
    });
    this.stickerLayer = null;
  }

  private rebuildModels(): void {
    this.disposeModelPair();
    if (!this.slotCurrent || !this.slotBefore) return;
    const weapon = this.weapon();
    const appCur = this.runtime?.appearance ?? fallbackAppearance(this.working, weapon);
    const appBase = this.baseRuntime?.appearance ?? fallbackAppearance(this.savedSnapshot, weapon);
    const split = this.compareMode === 'split';
    const span = split ? FOV_SPLIT : FOV_SINGLE;
    this.slotCurrent.position.set(split ? 1.22 : 0, 0, 0);
    this.slotBefore.position.set(split ? -1.22 : 0, 0, 0);

    let current = peerBuildModel(weapon.id, appCur);
    const usedFallback = !current;
    if (!current) current = this.buildProceduralFallbackModel(appCur);
    this.currentModel = current;
    const fit = this.createFit(current, span, this.slotCurrent, false);
    this.currentFit = fit;
    if (!usedFallback) peerApplyAppearance(current, appCur);
    this.anchors = this.createAnchors(fit);

    // Hover height follows the model's real proportions so tall pistols never sink into the platter.
    const scaledHeight = fit.size.y * fit.scale;
    this.pivotBaseY = 0.26 + clamp(scaledHeight / 2, 0.18, 0.86);
    if (this.weaponPivot) this.weaponPivot.position.y = this.pivotBaseY;

    if (this.compareMode !== 'off') {
      let before = peerBuildModel(weapon.id, appBase);
      if (!before) before = this.buildProceduralFallbackModel(appBase);
      this.beforeModel = before;
      if (this.compareMode === 'overlay') {
        // Fresh material per ghost build: disposeWeaponModel(beforeModel) owns and disposes it.
        this.ghostMaterial = new THREE.MeshBasicMaterial({ color: 0xffcf66, wireframe: true, transparent: true, opacity: 0.32, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false });
      }
      this.beforeFit = this.createFit(before, span, this.slotBefore, this.compareMode === 'overlay');
    }

    this.spawnT = 0;
    this.syncStickerPlanes();
    this.applyPlatterTheme();
    if (this.slotCurrent) this.slotCurrent.scale.setScalar(0.82);
    if (this.slotBefore) this.slotBefore.scale.setScalar(0.82);
  }

  private createFit(model: THREE.Object3D, targetSpan: number, slot: THREE.Group, ghost: boolean): FitInfo {
    const fitGroup = new THREE.Group();
    fitGroup.add(model);
    model.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.castShadow = !ghost;
        mesh.receiveShadow = !ghost;
      }
    });
    if (ghost && this.ghostMaterial) {
      model.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.material = this.ghostMaterial as THREE.Material;
          mesh.castShadow = false;
          mesh.receiveShadow = false;
        }
      });
    }
    fitGroup.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const scale = targetSpan / maxDim;
    fitGroup.scale.setScalar(scale);
    fitGroup.position.copy(center).multiplyScalar(-scale);
    // Present long weapons lying along the turntable's X axis (barrel to the right).
    const rotated = size.z > size.x * 1.1;
    if (rotated) fitGroup.rotation.y = -Math.PI / 2;
    slot.add(fitGroup);
    return { fitGroup, size, maxDim, scale, rotated };
  }

  private createAnchors(fit: FitInfo): { descriptor: HotspotDescriptor; anchor: THREE.Object3D; hit: THREE.Mesh }[] {
    const out: { descriptor: HotspotDescriptor; anchor: THREE.Object3D; hit: THREE.Mesh }[] = [];
    if (!this.hitMaterial) {
      this.hitMaterial = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false, colorWrite: false });
    }
    const geo = this.hitGeo ?? new THREE.SphereGeometry(1, 10, 8);
    // Extent of the model in display space: X = barrel length, Y = height, Z = depth.
    const extentX = fit.rotated ? fit.size.z : fit.size.x;
    const extentZ = fit.rotated ? fit.size.x : fit.size.z;
    for (const spot of this.hotspots) {
      const dx = spot.position.x * extentX * 0.5;
      const dy = spot.position.y * fit.size.y * 0.5;
      const dz = spot.position.z * extentZ * 0.5;
      const [lx, ly, lz] = fitLocalFromDisplay(fit, dx, dy, dz);
      const anchor = new THREE.Object3D();
      anchor.position.set(lx, ly, lz);
      fit.fitGroup.add(anchor);
      const hit = new THREE.Mesh(geo, this.hitMaterial);
      hit.scale.setScalar(spot.radius * fit.maxDim * 0.5);
      hit.layers.set(1);
      hit.userData.hotspotId = spot.id;
      anchor.add(hit);
      out.push({ descriptor: spot, anchor, hit });
    }
    return out;
  }

  /** Last-resort procedural gun used when the weapon model builder fails. */
  private buildProceduralFallbackModel(app: WeaponAppearance): THREE.Object3D {
    const group = new THREE.Group();
    const primary = new THREE.MeshStandardMaterial({ color: app.primary, metalness: 0.62, roughness: 0.38 });
    const secondary = new THREE.MeshStandardMaterial({ color: app.secondary, metalness: 0.45, roughness: 0.5 });
    const accent = new THREE.MeshStandardMaterial({ color: app.accent, metalness: 0.5, roughness: 0.4 });
    const glow = new THREE.MeshStandardMaterial({ color: app.emissive, emissive: app.emissive, emissiveIntensity: 1.3, roughness: 0.35 });
    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.Mesh => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, rz);
      group.add(m);
      return m;
    };
    add(new THREE.BoxGeometry(0.95, 0.24, 0.17), primary, 0.05, 0.02, 0);
    add(new THREE.BoxGeometry(0.2, 0.38, 0.15), secondary, -0.3, -0.26, 0, 0, 0, 0.28);
    add(new THREE.CylinderGeometry(0.05, 0.055, 0.52, 16), primary, 0.72, 0.06, 0, 0, 0, Math.PI / 2);
    add(new THREE.CylinderGeometry(0.07, 0.07, 0.1, 16), accent, 0.98, 0.06, 0, 0, 0, Math.PI / 2);
    add(new THREE.CylinderGeometry(0.012, 0.012, 0.7, 8), secondary, 0.14, -0.1, 0, 0, 0, Math.PI / 2);
    add(new THREE.BoxGeometry(0.32, 0.045, 0.06), glow, 0.1, 0.16, 0);
    add(new THREE.BoxGeometry(0.05, 0.055, 0.19), accent, 0.28, 0.155, 0);
    add(new THREE.BoxGeometry(0.42, 0.03, 0.12), accent, -0.22, 0.14, 0);
    group.userData.__fallback = true;
    return group;
  }

  private applyGhostAppearance(): void {
    /* ghost material is applied in createFit; hook kept for rebuild symmetry */
  }

  private applyLiveAppearance(): void {
    this.fallbackDirty = true;
    if (!this.currentModel) return;
    const weapon = this.weapon();
    const app = this.runtime?.appearance ?? fallbackAppearance(this.working, weapon);
    if (!this.currentModel.userData.__fallback) {
      const ok = peerApplyAppearance(this.currentModel, app);
      if (!ok) {
        // The peer model helper could not update in place: rebuild once.
        this.rebuildModels();
      }
    }
    this.syncStickerPlanes();
    this.applyPlatterTheme();
  }

  private applyPlatterTheme(): void {
    if (!this.env) return;
    const weapon = this.weapon();
    const emissive = normalizeHex(this.working.paint.emissive) ?? normalizeHex(weapon.model.emissive) ?? '#ffd166';
    this.env.ringMat.emissive.set(emissive);
    this.env.platterGlow.emissive.set(emissive);
  }

  private rebuildBeforeModelIfNeeded(): void {
    if (this.compareMode === 'off' || !this.sceneInitialized) return;
    this.rebuildModels();
    this.applyLiveAppearance();
    this.stepScene(0.016, true);
  }

  private stickerCanvases = new Map<string, HTMLCanvasElement>();
  private stickerPending = new Map<string, Array<(canvas: HTMLCanvasElement) => void>>();
  private stickerToken = 0;

  /** Rasterise an inline SVG sticker once and cache the 128px canvas for reuse. */
  private withStickerCanvas(def: StickerDef, cb: (canvas: HTMLCanvasElement) => void): void {
    const cached = this.stickerCanvases.get(def.id);
    if (cached) {
      cb(cached);
      return;
    }
    const waiters = this.stickerPending.get(def.id);
    if (waiters) {
      waiters.push(cb);
      return;
    }
    this.stickerPending.set(def.id, [cb]);
    if (typeof Image === 'undefined') return;
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 128;
        c.height = 128;
        const ctx = c.getContext('2d');
        if (!ctx) throw new Error('no 2d ctx');
        ctx.drawImage(img, 0, 0, 128, 128);
        this.stickerCanvases.set(def.id, c);
        const list = this.stickerPending.get(def.id) ?? [];
        this.stickerPending.delete(def.id);
        for (const fn of list) fn(c);
      } catch {
        this.stickerPending.delete(def.id);
      }
    };
    img.onerror = () => {
      this.stickerPending.delete(def.id);
    };
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(stickerSvg(def, 128))}`;
  }

  private syncStickerPlanes(): void {
    this.disposeStickerLayer();
    const fit = this.currentFit;
    if (!fit) return;
    if (this.working.stickers.length === 0) return;
    const layer = new THREE.Group();
    layer.name = 'workbench-sticker-layer';
    const planeGeo = new THREE.PlaneGeometry(1, 1);
    const baseSize = fit.maxDim * 0.2;
    const extentX = fit.rotated ? fit.size.z : fit.size.x;
    const extentZ = fit.rotated ? fit.size.x : fit.size.z;
    const token = ++this.stickerToken;
    for (const st of this.working.stickers) {
      const def = STICKER_BY_ID[st.id];
      if (!def) continue;
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.97, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, side: THREE.DoubleSide, alphaTest: 0.02 });
      const mesh = new THREE.Mesh(planeGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.scale.setScalar(baseSize * clamp(st.scale, 0.3, 2.5));
      mesh.visible = false;
      mesh.renderOrder = 5;
      const holder = new THREE.Group();
      // Stickers lie flat on top of the shell; x runs along the barrel, y across the body.
      const dx = (st.x - 0.5) * extentX * 0.72;
      const dy = fit.size.y * 0.5 + fit.maxDim * 0.018;
      const dz = (st.y - 0.5) * extentZ * 0.86;
      const [lx, ly, lz] = fitLocalFromDisplay(fit, dx, dy, dz);
      holder.position.set(lx, ly, lz);
      holder.rotation.y = ((fit.rotated ? 1 : -1) * st.rotation * Math.PI) / 180;
      holder.add(mesh);
      layer.add(holder);
      this.withStickerCanvas(def, (canvas) => {
        if (token !== this.stickerToken) return;
        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        mat.map = tex;
        mat.needsUpdate = true;
        mesh.visible = true;
      });
    }
    fit.fitGroup.add(layer);
    this.stickerLayer = layer;
  }

  // =========================================================================
  // 3D scene — camera, animation, render loop
  // =========================================================================

  private frameCameraGoal(): void {
    this.camGoal = this.computeCameraGoal();
  }

  private computeCameraGoal(): { yaw: number; pitch: number; dist: number; tx: number; ty: number; tz: number } {
    const w = this.viewportEl?.clientWidth || 820;
    const h = this.viewportEl?.clientHeight || 430;
    const aspect = w / Math.max(1, h);
    let yaw = 0.36;
    let pitch = 0.16;
    let dist = 6.55;
    let ty = TABLE_Y + this.pivotBaseY;
    if (this.compareMode === 'split') {
      yaw = 0.12;
      pitch = 0.15;
      dist = 8.7;
    } else if (this.compareMode === 'overlay') {
      dist = 6.85;
    }
    switch (this.activeTab) {
      case 'paint':
        dist *= 0.9;
        pitch = 0.13;
        break;
      case 'stickers':
        dist *= 0.87;
        pitch = 0.14;
        break;
      case 'charms':
        dist *= 0.92;
        yaw = 0.18;
        break;
      case 'appearance':
        dist *= 0.95;
        break;
      case 'energy':
      case 'tricks':
        dist *= 0.97;
        break;
      default:
        break;
    }
    const aspectK = aspect < 1.7 ? clamp(1.7 / Math.max(0.9, aspect), 1, 1.45) : 1;
    dist *= aspectK;
    return { yaw, pitch, dist, tx: 0, ty, tz: 0 };
  }

  private updateOrbitState(dt: number): void {
    if (!this.dragging) {
      if (Math.abs(this.yawVel) > 0.002 || Math.abs(this.tiltVel) > 0.002) {
        this.yawTarget += this.yawVel * dt;
        this.tiltTarget = clamp(this.tiltTarget + this.tiltVel * dt, -0.34, 0.34);
        const decay = Math.exp(-3.4 * dt);
        this.yawVel *= decay;
        this.tiltVel *= decay;
      } else {
        this.yawVel = 0;
        this.tiltVel = 0;
      }
    }
    this.yaw = damp(this.yaw, this.yawTarget, 13, dt);
    this.tilt = damp(this.tilt, this.tiltTarget, 13, dt);
    this.zoom = damp(this.zoom, this.zoomTarget, 8, dt);
  }

  private updateCamera(dt: number, immediate: boolean): void {
    if (!this.camera) return;
    const k = immediate ? 1 : 1 - Math.exp(-3.9 * Math.max(0.0001, dt));
    this.cam.yaw += (this.camGoal.yaw - this.cam.yaw) * k;
    this.cam.pitch += (this.camGoal.pitch - this.cam.pitch) * k;
    this.cam.tx += (this.camGoal.tx - this.cam.tx) * k;
    this.cam.ty += (this.camGoal.ty - this.cam.ty) * k;
    this.cam.tz += (this.camGoal.tz - this.cam.tz) * k;
    const targetDist = this.camGoal.dist * this.zoom;
    this.cam.dist = immediate ? targetDist : damp(this.cam.dist, targetDist, 4.4, dt);
    const cp = Math.cos(this.cam.pitch);
    const sp = Math.sin(this.cam.pitch);
    const sy = Math.sin(this.cam.yaw);
    const cy = Math.cos(this.cam.yaw);
    this.camera.position.set(this.cam.tx + this.cam.dist * sy * cp, this.cam.ty + this.cam.dist * sp, this.cam.tz + this.cam.dist * cy * cp);
    this.camera.lookAt(this.cam.tx, this.cam.ty, this.cam.tz);
  }

  private animateEnvironment(dt: number): void {
    const env = this.env;
    if (!env) return;
    const t = this.sceneTime;

    // turntable / weapon pose
    if (this.weaponPivot) {
      this.weaponPivot.rotation.set(0, this.yaw, this.tilt);
      this.weaponPivot.position.y = this.pivotBaseY + Math.sin(t * 1.25) * 0.02;
    }
    // The mat and platter spin with the weapon so the turntable reads as one physical rig.
    for (const rotor of this.turntableRotors) {
      if (rotor === this.turntableRotors[0]) rotor.rotation.y = this.yaw;
      else rotor.rotation.z = this.yaw; // mat circle is rotated -90° about X, so its in-plane spin axis is local Z
    }

    // spawn pop (uses a minimum time step so it still finishes if the host feeds dt = 0 while paused)
    if (this.spawnT < 1) {
      this.spawnT = Math.min(1, this.spawnT + Math.max(dt, 0.016) * 2.6);
      const s = 0.82 + 0.18 * easeOutBack(this.spawnT);
      this.slotCurrent?.scale.setScalar(s);
      this.slotBefore?.scale.setScalar(s);
    }

    // update models (reactive pulses, emissive charge, animations by weaponModels.ts)
    const app = this.runtime?.appearance;
    if (app && this.currentModel) peerUpdateModel(this.currentModel, dt, t, app);

    // platter glow ring pulse reacts to runtime appearance
    const reactive = Boolean(this.working.paint.reactive);
    const pulse = 0.72 + Math.sin(t * (reactive ? 3.4 : 1.7)) * (reactive ? 0.4 : 0.18) + (this.spawnT < 1 ? (1 - this.spawnT) * 1.6 : 0);
    env.ringMat.emissiveIntensity = pulse;
    env.platterGlow.emissiveIntensity = pulse * 0.8;
    if (reactive) {
      const hue = (t * 0.12) % 1;
      const col = new THREE.Color().setHSL(hue, 0.85, 0.6);
      env.ringMat.emissive.copy(col);
      env.platterGlow.emissive.copy(col);
    } else {
      const weapon = this.weapon();
      const hex = normalizeHex(this.working.paint.emissive) ?? normalizeHex(weapon.model.emissive) ?? '#ffd166';
      env.ringMat.emissive.set(hex);
      env.platterGlow.emissive.set(hex);
    }

    // CRT television static + test pattern
    env.tv.timer += dt;
    if (env.tv.timer >= 0.075) {
      env.tv.timer = 0;
      env.tv.tick++;
      drawTvFrame(env.tv.ctx, env.tv.width, env.tv.height, env.tv.tick);
      env.tv.tex.needsUpdate = true;
      const flick = 0.84 + Math.random() * 0.26;
      env.tv.mat.color.setScalar(flick);
      env.tv.light.intensity = 2.2 + flick * 1.1;
    }

    // terminal scrolling green text
    env.terminal.timer += dt;
    if (env.terminal.timer >= 0.12) {
      env.terminal.timer = 0;
      env.terminal.scroll += 0.14;
      drawTerminalFrame(env.terminal.ctx, env.terminal.width, env.terminal.height, env.terminal.lines, env.terminal.scroll, t);
      env.terminal.tex.needsUpdate = true;
      env.terminal.mat.color.setScalar(0.9 + Math.sin(t * 30) * 0.04 + 0.05);
      env.terminal.light.intensity = 1.0 + Math.sin(t * 5.3) * 0.12;
    }

    // flag wave
    const flagPos = env.flag.mesh.geometry.attributes.position as THREE.BufferAttribute;
    const base = env.flag.base;
    const arr = flagPos.array as Float32Array;
    for (let i = 0; i < arr.length; i += 3) {
      const x = base[i];
      const y = base[i + 1];
      const weight = (x + 0.775) / 1.55;
      arr[i + 2] = Math.sin(x * 5.4 + t * 2.7) * 0.075 * weight + Math.sin(y * 3.2 + t * 1.8) * 0.02 * weight;
    }
    flagPos.needsUpdate = true;
    env.flag.mesh.geometry.computeVertexNormals();

    // neon flicker
    const flickerGate = Math.sin(t * 1.3) > 0.96 || Math.sin(t * 7.1) > 0.995;
    env.neon.mat.opacity = flickerGate ? 0.55 : 0.9 + Math.sin(t * 2.2) * 0.06;
    env.neon.light.intensity = (flickerGate ? 1.2 : 2.2) + Math.sin(t * 2.2) * 0.35;

    // lamp sway
    for (const lamp of env.lamps) {
      lamp.pivot.rotation.z = Math.sin(t * 0.55 + lamp.phase) * lamp.amp;
      lamp.pivot.rotation.x = Math.cos(t * 0.47 + lamp.phase * 1.7) * lamp.amp * 0.7;
    }

    // floating dust
    const dArr = env.dust.geo.attributes.position.array as Float32Array;
    const dBase = env.dust.base;
    for (let i = 0; i < dBase.length; i += 3) {
      const k = i * 0.37;
      dArr[i] = dBase[i] + Math.sin(t * 0.21 + k) * 0.22;
      dArr[i + 1] = dBase[i + 1] + Math.sin(t * 0.33 + k * 1.3) * 0.16;
      dArr[i + 2] = dBase[i + 2] + Math.cos(t * 0.17 + k * 0.7) * 0.18;
    }
    env.dust.geo.attributes.position.needsUpdate = true;
  }

  private renderFrame(): void {
    if (!this.renderer || !this.scene || !this.camera) return;
    try {
      this.renderer.render(this.scene, this.camera);
    } catch (err) {
      console.warn('[Workbench] Render failed — switching to 2D schematic.', err);
      this.switchToFallback();
    }
  }

  /** Advance the bench by dt and render immediately. */
  private stepScene(dt: number, immediate: boolean): void {
    if (!this.openFlag && !immediate) return;
    const step = clamp(Number.isFinite(dt) ? dt : 0.016, 0, 0.1);
    this.sceneTime += step;
    this.updateOrbitState(step);
    if (!this.sceneInitialized || !this.renderer || !this.scene || !this.camera) {
      this.applyFallbackTransform();
      return;
    }
    this.updateCamera(step, immediate);
    this.animateEnvironment(step);
    this.updateHotspotPositions();
    this.renderFrame();
  }

  // =========================================================================
  // Pointer interaction — 3D canvas (orbit, zoom, hover raycast, hotspots)
  // =========================================================================

  private onCanvasPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    e.stopPropagation();
    this.dragging = true;
    this.dragDistance = 0;
    this.dragLastX = e.clientX;
    this.dragLastY = e.clientY;
    this.dragPointerId = e.pointerId;
    this.yawVel = 0;
    this.tiltVel = 0;
    try {
      this.canvasEl.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    this.canvasEl.classList.add('is-dragging');
  };

  private onCanvasPointerMove = (e: PointerEvent): void => {
    if (this.dragging && this.dragPointerId === e.pointerId) {
      const dx = e.clientX - this.dragLastX;
      const dy = e.clientY - this.dragLastY;
      this.dragLastX = e.clientX;
      this.dragLastY = e.clientY;
      this.dragDistance += Math.abs(dx) + Math.abs(dy);
      this.yawTarget += dx * 0.0095;
      this.tiltTarget = clamp(this.tiltTarget + dy * 0.0052, -0.34, 0.34);
      this.yawVel = clamp(dx * 0.0095 * 26, -7, 7);
      this.tiltVel = clamp(dy * 0.0052 * 20, -4, 4);
      return;
    }
    this.hoverPointer.x = e.clientX;
    this.hoverPointer.y = e.clientY;
    this.updateHoverFromPointer();
  };

  private onCanvasPointerUp = (e: PointerEvent): void => {
    if (this.dragPointerId !== e.pointerId) return;
    const wasDragging = this.dragging;
    this.dragging = false;
    this.dragPointerId = null;
    try {
      this.canvasEl.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    this.canvasEl.classList.remove('is-dragging');
    if (wasDragging && this.dragDistance < 7) {
      this.yawVel = 0;
      this.tiltVel = 0;
      const hit = this.raycastHotspotAt(e.clientX, e.clientY);
      if (hit) this.activateHotspot(hit.id);
    }
  };

  private onCanvasPointerLeave = (): void => {
    if (!this.dragging && this.hoveredHotspotId) {
      this.hoveredHotspotId = null;
      this.updateHotspotStates();
    }
  };

  private onCanvasWheel = (e: WheelEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    const factor = e.deltaY > 0 ? 1.08 : 0.925;
    this.zoomTarget = clamp(this.zoomTarget * factor, 0.62, 1.5);
  };

  private onCanvasDoubleClick = (e: MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    this.resetView();
  };

  private raycastHotspotAt(clientX: number, clientY: number): HotspotDescriptor | null {
    if (!this.camera || !this.raycaster || this.anchors.length === 0) return null;
    const rect = this.canvasEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const nx = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ny = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(new THREE.Vector2(nx, ny), this.camera);
    const hits = this.raycaster.intersectObjects(this.anchors.map((a) => a.hit), false);
    if (hits.length === 0) return null;
    const entry = this.anchors.find((a) => a.hit === hits[0].object);
    return entry ? entry.descriptor : null;
  }

  private updateHoverFromPointer(): void {
    if (this.dragging) return;
    const hit = this.raycastHotspotAt(this.hoverPointer.x, this.hoverPointer.y);
    const next = hit ? hit.id : null;
    if (next !== this.hoveredHotspotId) {
      this.hoveredHotspotId = next;
      this.updateHotspotStates();
    }
  }

  // -------------------------------------------------------------------------
  // Fallback (2D schematic) interaction + rendering
  // -------------------------------------------------------------------------

  private onFallbackPointerDown = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    e.stopPropagation();
    this.dragging = true;
    this.dragDistance = 0;
    this.dragLastX = e.clientX;
    this.dragLastY = e.clientY;
    this.dragPointerId = e.pointerId;
    this.yawVel = 0;
    this.tiltVel = 0;
    try {
      this.fallbackEl.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  private onFallbackPointerMove = (e: PointerEvent): void => {
    if (!this.dragging || this.dragPointerId !== e.pointerId) return;
    const dx = e.clientX - this.dragLastX;
    const dy = e.clientY - this.dragLastY;
    this.dragLastX = e.clientX;
    this.dragLastY = e.clientY;
    this.dragDistance += Math.abs(dx) + Math.abs(dy);
    this.yawTarget += dx * 0.011;
    this.tiltTarget = clamp(this.tiltTarget + dy * 0.006, -0.34, 0.34);
    this.yawVel = clamp(dx * 0.011 * 26, -7, 7);
    this.tiltVel = clamp(dy * 0.006 * 20, -4, 4);
    this.applyFallbackTransform();
  };

  private onFallbackPointerUp = (e: PointerEvent): void => {
    if (this.dragPointerId !== e.pointerId) return;
    this.dragging = false;
    this.dragPointerId = null;
    try {
      this.fallbackEl.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  };

  private onFallbackWheel = (e: WheelEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    const factor = e.deltaY > 0 ? 1.08 : 0.925;
    this.zoomTarget = clamp(this.zoomTarget * factor, 0.62, 1.5);
  };

  private onFallbackDoubleClick = (e: MouseEvent): void => {
    e.preventDefault();
    e.stopPropagation();
    this.resetView();
  };

  private applyFallbackTransform(): void {
    if (this.viewMode !== 'fallback' || !this.fallbackStageEl) return;
    const yawDeg = (this.yaw * 180) / Math.PI * 0.55;
    const tiltDeg = (this.tilt * 180) / Math.PI * 0.6;
    const scale = clamp(1 / this.zoom, 0.65, 1.45);
    this.fallbackStageEl.style.transform = `scale(${scale.toFixed(3)}) rotateY(${yawDeg.toFixed(2)}deg) rotateX(${(-tiltDeg).toFixed(2)}deg)`;
  }

  private applyFallbackPreview(): void {
    if (!this.fallbackEl || !this.fallbackStageEl) return;
    const fallback = this.viewMode === 'fallback';
    this.fallbackEl.hidden = !fallback;
    this.fallbackEl.setAttribute('aria-hidden', fallback ? 'false' : 'true');
    if (this.canvasEl) this.canvasEl.style.visibility = fallback ? 'hidden' : 'visible';
    if (!fallback) return;

    const weapon = this.weapon();
    const paint = this.working.paint;
    const card = el('div', { class: 'ok-fallback__card' });
    card.style.setProperty('--fb-primary', paint.primary);
    card.style.setProperty('--fb-secondary', paint.secondary);
    card.style.setProperty('--fb-accent', paint.accent);
    card.style.setProperty('--fb-emissive', paint.emissive);
    card.appendChild(el('div', { class: 'ok-fallback__glow' }));
    card.appendChild(el('div', { class: `ok-fallback__model ${paint.reactive ? 'is-reactive' : ''}`, html: this.thumbHtml(weapon.id) }));
    const stickerWrap = el('div', { class: 'ok-fallback__stickers' });
    for (const st of this.working.stickers) {
      const def = STICKER_BY_ID[st.id];
      if (!def) continue;
      const sticker = el('span', { class: 'ok-fallback__sticker', html: stickerSvg(def, 44) });
      sticker.style.left = `${st.x * 100}%`;
      sticker.style.top = `${st.y * 100}%`;
      sticker.style.transform = `translate(-50%, -50%) rotate(${st.rotation}deg) scale(${st.scale})`;
      stickerWrap.appendChild(sticker);
    }
    card.appendChild(stickerWrap);
    card.appendChild(
      el(
        'div',
        { class: 'ok-fallback__meta' },
        el('b', { text: this.working.name || weapon.name }),
        el('span', { text: `${finishLabel(paint.finish)} · ${patternLabel(paint.pattern)} · wear ${Math.round(paint.wear * 100)}%` }),
      ),
    );
    clearNode(this.fallbackStageEl);
    this.fallbackStageEl.appendChild(card);
    this.applyFallbackTransform();
  }

  // =========================================================================
  // Name input handling
  // =========================================================================

  private onNameInput(): void {
    if (!this.nameInput) return;
    const clean = sanitizeWeaponName(this.nameInput.value, this.working.name || this.weapon().name);
    if (clean !== this.working.name) {
      this.working.name = clean;
      this.syncRuntime();
      this.updateChromeLive();
      this.applyLiveAppearance();
    }
  }

  private onNameCommit(): void {
    if (!this.nameInput) return;
    const weapon = this.weapon();
    const clean = sanitizeWeaponName(this.nameInput.value, weapon.name);
    const target = this.history.current.name;
    if (clean !== target) {
      this.working = this.history.current;
      this.applyChange((draft) => {
        draft.name = clean;
      }, { focus: false });
    } else {
      // Discard any stray live character edits and resync.
      this.working = this.history.current;
      this.syncRuntime();
      this.updateChromeLive();
    }
    this.nameInput.value = this.working.name;
    // If the commit came from pressing Enter (blur left focus on <body>), keep focus inside the bench.
    const active = document.activeElement as HTMLElement | null;
    if (this.openFlag && (!active || active === document.body)) {
      try {
        this.nameInput.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Public re-exports (for convenience: `import { Workbench, WORKBENCH_TABS } ...`)
// ---------------------------------------------------------------------------

export {
  WORKBENCH_TABS,
  TAB_COUNT,
  TAB_IDS,
  TAB_BY_ID,
  TAB_KEY_MAP,
  tabForKey,
  cycleTab,
  createUndoHistory,
  formatStatDelta,
  sanitizeWeaponName,
  filterArsenal,
  computeHotspots,
} from './helpers';

// ---------------------------------------------------------------------------
// Fallback weapon definition (only if the catalog is completely empty)
// ---------------------------------------------------------------------------

function fallbackWeaponDefinition(id: string): WeaponDefinition {
  const base: WeaponStats = {
    damage: 40,
    fireInterval: 0.25,
    pelletCount: 1,
    spreadRad: 0.02,
    range: 50,
    magazineSize: 12,
    reloadTime: 1.4,
    projectileSpeed: 0,
    splashRadius: 0,
    splashDamage: 0,
    element: 'none',
    chargeTime: 0,
    styleCost: 0,
    stylePerHit: 5,
    knockback: 2,
    pierce: 0,
    critMultiplier: 2,
    moveSpeedMul: 1,
    trickPowerMul: 1,
    fireMode: 'semi',
  };
  return {
    id: id || 'liberty-belle',
    name: 'Mystery Launcher',
    family: 'sidearms',
    rarity: 'common',
    description: 'An unmarked launcher found behind the workbench.',
    tagline: 'Somebody definitely left this here on purpose.',
    baseStats: base,
    special: 'mystery',
    specialDescription: 'Nobody knows what it does yet.',
    unlock: { type: 'default', description: 'Already on the bench.' },
    model: { silhouette: 'pistol', primary: '#e5613f', secondary: '#f2b33d', accent: '#1f8a8c', emissive: '#ffd166', length: 0.3, width: 0.08, height: 0.18, flags: [] },
    audioProfile: 'pop',
    vfxProfile: 'spark',
    compatibleCategories: ['holo', 'core', 'power_cell', 'elemental', 'arcade_fx', 'trick_amp', 'momentum', 'combo', 'housing', 'decal', 'charm', 'lighting', 'presentation', 'sound', 'color'],
    upgradeTiers: [],
  };
}

// ---------------------------------------------------------------------------
// Module-level types used by the scene code (declared early for the class)
// ---------------------------------------------------------------------------

interface FitInfo {
  fitGroup: THREE.Group;
  size: THREE.Vector3;
  maxDim: number;
  scale: number;
  /** True when the model's long axis was authored along Z and rotated -90° so it lies along X. */
  rotated: boolean;
}

/** Convert a display-space offset (X = along barrel, Y = up, Z = toward camera) into fitGroup-local space. */
function fitLocalFromDisplay(fit: FitInfo, dx: number, dy: number, dz: number): [number, number, number] {
  if (!fit.rotated) return [dx, dy, dz];
  // fitGroup.rotation.y = -PI/2 maps local (x, y, z) -> display (-z, y, x); invert it.
  return [dz, dy, -dx];
}

interface SceneEnv {
  tv: {
    ctx: CanvasRenderingContext2D;
    tex: THREE.CanvasTexture;
    mat: THREE.MeshBasicMaterial;
    light: THREE.PointLight;
    timer: number;
    tick: number;
    width: number;
    height: number;
  };
  terminal: {
    ctx: CanvasRenderingContext2D;
    tex: THREE.CanvasTexture;
    mat: THREE.MeshBasicMaterial;
    light: THREE.PointLight;
    timer: number;
    scroll: number;
    width: number;
    height: number;
    lines: string[];
  };
  flag: { mesh: THREE.Mesh; base: Float32Array };
  neon: { mat: THREE.MeshBasicMaterial; light: THREE.PointLight };
  lamps: { pivot: THREE.Group; phase: number; amp: number }[];
  dust: { points: THREE.Points; base: Float32Array; geo: THREE.BufferGeometry };
  platterGlow: THREE.MeshStandardMaterial;
  ringMat: THREE.MeshStandardMaterial;
  tvPosterMaterials: THREE.MeshStandardMaterial[];
}

// ---------------------------------------------------------------------------
// Procedural textures (canvas-generated at scene init; no external assets)
// ---------------------------------------------------------------------------

function make2d(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas context unavailable');
  return { canvas, ctx };
}

function canvasTex(canvas: HTMLCanvasElement, repeat?: [number, number]): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeat[0], repeat[1]);
  }
  return tex;
}

function makeWoodTexture(repeatX = 2, repeatY = 1): THREE.CanvasTexture {
  const { canvas, ctx } = make2d(512, 256);
  const rand = seededRandom('griptape-wood');
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#8a5a35');
  grad.addColorStop(0.5, '#76492a');
  grad.addColorStop(1, '#5f3a21');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);
  const planks = 4;
  const ph = 256 / planks;
  for (let p = 0; p < planks; p++) {
    const top = p * ph;
    ctx.fillStyle = `rgba(${p % 2 === 0 ? '255,220,170' : '20,10,0'},${0.03 + rand() * 0.05})`;
    ctx.fillRect(0, top, 512, ph);
    for (let g = 0; g < 34; g++) {
      const baseY = top + rand() * ph;
      const amp = 1 + rand() * 3.5;
      const freq = 0.008 + rand() * 0.014;
      const phase = rand() * Math.PI * 2;
      ctx.beginPath();
      for (let x = 0; x <= 512; x += 12) {
        const y = baseY + Math.sin(x * freq + phase) * amp;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      const dark = rand() > 0.42;
      ctx.strokeStyle = dark ? `rgba(40,20,8,${0.07 + rand() * 0.16})` : `rgba(255,214,160,${0.04 + rand() * 0.09})`;
      ctx.lineWidth = 0.6 + rand() * 1.4;
      ctx.stroke();
    }
    const knots = 1 + Math.floor(rand() * 2);
    for (let k = 0; k < knots; k++) {
      const kx = 40 + rand() * 432;
      const ky = top + 16 + rand() * (ph - 32);
      for (let r = 9; r >= 2; r -= 2.2) {
        ctx.beginPath();
        ctx.ellipse(kx, ky, r * 1.7, r, 0, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(40,20,8,${0.1 + (9 - r) * 0.035})`;
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
    }
    ctx.fillStyle = 'rgba(20,10,4,0.5)';
    ctx.fillRect(0, top, 512, 1.6);
    ctx.fillStyle = 'rgba(255,220,170,0.08)';
    ctx.fillRect(0, top + 1.6, 512, 1);
  }
  for (let i = 0; i < 520; i++) {
    ctx.fillStyle = `rgba(${rand() > 0.5 ? '255,230,190' : '20,10,4'},${0.03 + rand() * 0.05})`;
    ctx.fillRect(rand() * 512, rand() * 256, 1 + rand() * 3, 1 + rand() * 1.5);
  }
  return canvasTex(canvas, [repeatX, repeatY]);
}

function makePegboardTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = make2d(64, 64);
  ctx.fillStyle = '#b28e5c';
  ctx.fillRect(0, 0, 64, 64);
  const rand = seededRandom('pegboard');
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = `rgba(${rand() > 0.5 ? '255,236,200' : '60,40,20'},${0.03 + rand() * 0.05})`;
    ctx.fillRect(rand() * 64, rand() * 64, 2, 2);
  }
  ctx.fillStyle = '#2c2117';
  ctx.beginPath();
  ctx.arc(32, 32, 7.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,230,190,0.35)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(32, 32, 8.4, 0.2, 1.7);
  ctx.stroke();
  return canvasTex(canvas, [1, 1]);
}

function makeMatTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = make2d(256, 256);
  const c = 128;
  ctx.fillStyle = '#1a1715';
  ctx.fillRect(0, 0, 256, 256);
  for (let r = 18; r <= 126; r += 13) {
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(244,234,216,${r % 26 === 5 ? 0.16 : 0.07})`;
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
  for (let a = 0; a < 360; a += 10) {
    const rad = (a * Math.PI) / 180;
    const inner = a % 30 === 0 ? 104 : 112;
    ctx.beginPath();
    ctx.moveTo(c + Math.cos(rad) * inner, c + Math.sin(rad) * inner);
    ctx.lineTo(c + Math.cos(rad) * 122, c + Math.sin(rad) * 122);
    ctx.strokeStyle = a % 30 === 0 ? 'rgba(242,179,61,0.75)' : 'rgba(244,234,216,0.28)';
    ctx.lineWidth = a % 30 === 0 ? 2.4 : 1.2;
    ctx.stroke();
  }
  for (let i = 0; i < 2; i++) {
    ctx.beginPath();
    ctx.arc(c, c, 98, i === 0 ? 0.2 : 3.34, i === 0 ? 0.95 : 4.09);
    ctx.strokeStyle = 'rgba(229,97,63,0.65)';
    ctx.lineWidth = 5;
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(c, c, 34, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(229,97,63,0.18)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(229,97,63,0.8)';
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.fillStyle = '#f4ead8';
  ctx.font = "900 26px Impact, 'Arial Black', sans-serif";
  ctx.textAlign = 'center';
  ctx.fillText('GK-01', c, c + 6);
  ctx.font = 'bold 10px Consolas, monospace';
  ctx.fillStyle = 'rgba(244,234,216,0.65)';
  ctx.fillText('TURNTABLE · BAY 04', c, c + 22);
  return canvasTex(canvas);
}

function makeWallTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = make2d(512, 512);
  const rand = seededRandom('wall');
  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0, '#2c4447');
  grad.addColorStop(0.6, '#22383b');
  grad.addColorStop(1, '#182b2e');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 46; i++) {
    const x = rand() * 512;
    const y = rand() * 512;
    const r = 22 + rand() * 70;
    const g = ctx.createRadialGradient(x, y, 2, x, y, r);
    const dark = rand() > 0.5;
    g.addColorStop(0, dark ? 'rgba(8,16,18,0.16)' : 'rgba(140,190,190,0.08)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  for (let x = 0; x <= 512; x += 128) {
    ctx.fillStyle = 'rgba(6,12,14,0.35)';
    ctx.fillRect(x, 0, 2, 512);
    ctx.fillStyle = 'rgba(190,220,220,0.05)';
    ctx.fillRect(x + 2, 0, 1.5, 512);
  }
  for (let i = 0; i < 1400; i++) {
    ctx.fillStyle = `rgba(${rand() > 0.5 ? '220,235,225' : '0,8,10'},${0.02 + rand() * 0.05})`;
    ctx.fillRect(rand() * 512, rand() * 512, 1 + rand() * 2, 1 + rand() * 2);
  }
  return canvasTex(canvas, [3, 1]);
}

function makeFlagTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = make2d(260, 172);
  const stripes = 13;
  const sh = 172 / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#b22234' : '#f4ead8';
    ctx.fillRect(0, i * sh, 260, sh + 1);
  }
  ctx.fillStyle = '#1e2a44';
  ctx.fillRect(0, 0, 108, sh * 7);
  ctx.fillStyle = '#fbf7ee';
  for (let row = 0; row < 9; row++) {
    const count = row % 2 === 0 ? 6 : 5;
    const offset = row % 2 === 0 ? 9 : 18;
    for (let col = 0; col < count; col++) {
      const cx = offset + col * 18;
      const cy = 7 + (row * (sh * 7 - 14)) / 8;
      ctx.beginPath();
      const pts = starPoints(0, 0, 4.6, 2, 5).split(' ');
      pts.forEach((pt, idx) => {
        const [px, py] = pt.split(',').map(Number);
        if (idx === 0) ctx.moveTo(cx + px, cy + py);
        else ctx.lineTo(cx + px, cy + py);
      });
      ctx.closePath();
      ctx.fill();
    }
  }
  const grad = ctx.createLinearGradient(0, 0, 260, 172);
  grad.addColorStop(0, 'rgba(255,255,255,0.08)');
  grad.addColorStop(0.5, 'rgba(0,0,0,0)');
  grad.addColorStop(1, 'rgba(0,0,0,0.2)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 260, 172);
  return canvasTex(canvas);
}

function makePosterTexture(kind: 'liberty' | 'kola' | 'rules'): THREE.CanvasTexture {
  if (kind === 'kola') {
    const { canvas, ctx } = make2d(256, 256);
    ctx.fillStyle = '#c4452b';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#f4ead8';
    ctx.beginPath();
    ctx.arc(128, 108, 84, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#1e2a44';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.fillStyle = '#f2b33d';
    ctx.beginPath();
    ctx.moveTo(140, 36);
    ctx.lineTo(92, 108);
    ctx.lineTo(122, 108);
    ctx.lineTo(104, 170);
    ctx.lineTo(170, 92);
    ctx.lineTo(136, 92);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#17120f';
    ctx.lineWidth = 5;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.fillStyle = '#fbf3e4';
    ctx.font = "900 32px Impact, 'Arial Black', sans-serif";
    ctx.textAlign = 'center';
    ctx.strokeStyle = '#17120f';
    ctx.lineWidth = 6;
    ctx.strokeText('KICKFLIP KOLA', 128, 226);
    ctx.fillText('KICKFLIP KOLA', 128, 226);
    ctx.fillStyle = '#ffd166';
    ctx.font = 'bold 13px Consolas, monospace';
    ctx.fillText('TASTES LIKE A SECOND WIND', 128, 246);
    return canvasTex(canvas);
  }
  if (kind === 'rules') {
    const { canvas, ctx } = make2d(256, 312);
    ctx.fillStyle = '#1e2a44';
    ctx.fillRect(0, 0, 256, 312);
    ctx.strokeStyle = '#f2b33d';
    ctx.lineWidth = 5;
    ctx.strokeRect(10, 10, 236, 292);
    ctx.fillStyle = '#f2b33d';
    ctx.font = "900 34px Impact, 'Arial Black', sans-serif";
    ctx.textAlign = 'center';
    ctx.fillText('GARAGE RULES', 128, 54);
    ctx.fillStyle = '#e5613f';
    ctx.fillRect(28, 66, 200, 4);
    const rules = ['1. NO FAKE GRINDS', '2. SHARE THE LEDGER', '3. LOUD NOISES: YES', '4. HELMETS ON, EGO OFF', '5. CLEAN YOUR TRUCKS', '6. PIZZA IS A TOOL', '7. SEND IT RESPONSIBLY', '8. HAVE FUN, DARN IT'];
    ctx.textAlign = 'left';
    ctx.font = 'bold 15px Consolas, monospace';
    rules.forEach((line, i) => {
      ctx.fillStyle = i % 2 === 0 ? '#f4ead8' : '#ffd166';
      ctx.fillText(line, 28, 96 + i * 24);
    });
    ctx.fillStyle = '#f4ead8';
    ctx.font = 'italic 13px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText('— Management (the skateboard)', 128, 296);
    return canvasTex(canvas);
  }
  const { canvas, ctx } = make2d(256, 330);
  ctx.fillStyle = '#f4ead8';
  ctx.fillRect(0, 0, 256, 330);
  ctx.fillStyle = '#1e2a44';
  ctx.fillRect(0, 0, 256, 86);
  ctx.fillStyle = '#f2b33d';
  ctx.font = "900 44px Impact, 'Arial Black', sans-serif";
  ctx.textAlign = 'center';
  ctx.fillText('LIBERTY', 128, 52);
  ctx.fillStyle = '#f4ead8';
  ctx.font = 'bold 13px Consolas, monospace';
  ctx.fillText('\u2605 MARISOL BAY SKATE JAM \u2605', 128, 74);
  ctx.fillStyle = '#c4452b';
  ctx.font = "900 46px Impact, 'Arial Black', sans-serif";
  ctx.fillText('ON WHEELS', 128, 140);
  ctx.fillStyle = '#1e2a44';
  ctx.beginPath();
  ctx.arc(128, 196, 42, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#f2b33d';
  ctx.beginPath();
  starPoints(128, 200, 32, 13).split(' ').forEach((pt, idx) => {
    const [px, py] = pt.split(',').map(Number);
    if (idx === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#17120f';
  ctx.font = "900 21px Impact, 'Arial Black', sans-serif";
  ctx.fillText('SATURDAY \u00b7 7 PM', 128, 270);
  ctx.font = 'bold 12px Consolas, monospace';
  ctx.fillStyle = '#c4452b';
  ctx.fillText('FREE PIZZA \u00b7 BRING A HELMET', 128, 290);
  ctx.fillStyle = '#1f8a8c';
  ctx.fillRect(0, 304, 256, 26);
  ctx.fillStyle = '#f4ead8';
  ctx.font = 'bold 12px Consolas, monospace';
  ctx.fillText('PLAZA RAMP \u00b7 ALL AGES \u00b7 ALL GRIT', 128, 321);
  return canvasTex(canvas);
}

function makeNeonTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = make2d(512, 140);
  ctx.clearRect(0, 0, 512, 140);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.font = "italic 900 86px Impact, 'Arial Black', sans-serif";
  ctx.shadowColor = '#ff2d8a';
  ctx.shadowBlur = 34;
  ctx.fillStyle = '#ff2d8a';
  ctx.fillText('KICKFLIP', 256, 60);
  ctx.fillText('KICKFLIP', 256, 60);
  ctx.shadowBlur = 14;
  ctx.fillStyle = '#ff8cc6';
  ctx.fillText('KICKFLIP', 256, 60);
  ctx.shadowBlur = 0;
  ctx.strokeStyle = '#ffe1f0';
  ctx.lineWidth = 2.4;
  ctx.strokeText('KICKFLIP', 256, 60);
  ctx.strokeStyle = '#63e8ff';
  ctx.shadowColor = '#2bd8ff';
  ctx.shadowBlur = 16;
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(120, 108);
  ctx.lineTo(392, 108);
  ctx.stroke();
  ctx.font = "bold 22px Consolas, 'Cascadia Mono', monospace";
  ctx.fillStyle = '#a9f3ff';
  ctx.fillText('OPEN LATE \u00b7 EST. 1998', 256, 126);
  ctx.shadowBlur = 0;
  ctx.strokeStyle = '#ffe1f0';
  ctx.lineWidth = 3;
  for (const [sx, sy] of [[36, 62], [476, 62]]) {
    ctx.beginPath();
    starPoints(sx, sy, 17, 7).split(' ').forEach((pt, idx) => {
      const [px, py] = pt.split(',').map(Number);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.stroke();
  }
  return canvasTex(canvas);
}

function makeCanTexture(kind: 'kola' | 'fuel' | 'eagle'): THREE.CanvasTexture {
  const { canvas, ctx } = make2d(128, 128);
  const palettes: Record<string, { bg: string; band: string; text: string; accent: string; l1: string; l2: string }> = {
    kola: { bg: '#c4452b', band: '#f4ead8', text: '#c4452b', accent: '#f2b33d', l1: 'KICKFLIP', l2: 'KOLA' },
    fuel: { bg: '#155f63', band: '#b9d44a', text: '#0e3436', accent: '#f4ead8', l1: 'BOARD', l2: 'FUEL' },
    eagle: { bg: '#1e2a44', band: '#ffd166', text: '#1e2a44', accent: '#fbf7ee', l1: 'EAGLE', l2: 'ENERGY' },
  };
  const p = palettes[kind];
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#cfd3d8';
  ctx.fillRect(0, 0, 128, 7);
  ctx.fillRect(0, 121, 128, 7);
  ctx.fillStyle = p.band;
  ctx.beginPath();
  ctx.moveTo(0, 44);
  ctx.lineTo(128, 22);
  ctx.lineTo(128, 92);
  ctx.lineTo(0, 114);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = p.text;
  ctx.textAlign = 'center';
  ctx.font = "900 26px Impact, 'Arial Black', sans-serif";
  ctx.fillText(p.l1, 64, 66);
  ctx.font = "900 22px Impact, 'Arial Black', sans-serif";
  ctx.fillText(p.l2, 64, 90);
  ctx.fillStyle = p.accent;
  for (const cx of [20, 108]) {
    ctx.beginPath();
    starPoints(cx, 20, 7, 3).split(' ').forEach((pt, idx) => {
      const [px, py] = pt.split(',').map(Number);
      if (idx === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.fill();
  }
  ctx.font = 'bold 9px Consolas, monospace';
  ctx.fillStyle = p.bg;
  ctx.fillText('ICE COLD \u00b7 12 FL OZ', 64, 108);
  return canvasTex(canvas);
}

/** Equirectangular "garage panorama" used for image-based reflections on metals. */
function makeEnvironmentTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = make2d(512, 256);
  const sky = ctx.createLinearGradient(0, 0, 0, 256);
  sky.addColorStop(0, '#1c1511');
  sky.addColorStop(0.34, '#2c231c');
  sky.addColorStop(0.5, '#27414a');
  sky.addColorStop(0.56, '#2a1d15');
  sky.addColorStop(1, '#0e0a08');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 512, 256);
  // warm pendant-lamp pools across the upper band
  const blobs: [number, number, number, string, number][] = [
    [92, 54, 46, '255,214,150', 0.95],
    [256, 40, 56, '255,222,168', 1.0],
    [420, 58, 44, '255,206,140', 0.9],
    [160, 92, 30, '255,190,120', 0.55],
    [350, 88, 34, '255,190,120', 0.5],
  ];
  for (const [x, y, r, rgb, a] of blobs) {
    const g = ctx.createRadialGradient(x, y, 2, x, y, r);
    g.addColorStop(0, `rgba(${rgb},${a})`);
    g.addColorStop(0.4, `rgba(${rgb},${a * 0.45})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // teal wall glow + magenta neon accent around the horizon
  const accents: [number, number, number, string, number][] = [
    [24, 128, 70, '70,196,214', 0.4],
    [492, 122, 76, '70,196,214', 0.4],
    [372, 142, 48, '255,86,166', 0.42],
    [140, 148, 40, '229,97,63', 0.25],
    [256, 178, 120, '244,234,216', 0.12],
  ];
  for (const [x, y, r, rgb, a] of accents) {
    const g = ctx.createRadialGradient(x, y, 2, x, y, r);
    g.addColorStop(0, `rgba(${rgb},${a})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // bright ceiling strips (give chrome long specular streaks)
  ctx.fillStyle = 'rgba(255,236,205,0.75)';
  ctx.fillRect(40, 30, 78, 5);
  ctx.fillRect(210, 20, 92, 6);
  ctx.fillRect(382, 34, 76, 5);
  // dark floor band
  const floor = ctx.createLinearGradient(0, 176, 0, 256);
  floor.addColorStop(0, 'rgba(18,12,9,0)');
  floor.addColorStop(0.5, 'rgba(18,12,9,0.72)');
  floor.addColorStop(1, 'rgba(8,6,5,0.95)');
  ctx.fillStyle = floor;
  ctx.fillRect(0, 176, 512, 80);
  return canvasTex(canvas);
}

function makeDustSprite(): THREE.CanvasTexture {
  const { canvas, ctx } = make2d(32, 32);
  const g = ctx.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, 'rgba(255,244,224,1)');
  g.addColorStop(0.35, 'rgba(255,230,190,0.55)');
  g.addColorStop(1, 'rgba(255,220,170,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 32, 32);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeBeamTexture(): THREE.CanvasTexture {
  const { canvas, ctx } = make2d(8, 64);
  const g = ctx.createLinearGradient(0, 0, 0, 64);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.28, 'rgba(255,255,255,0.6)');
  g.addColorStop(0.7, 'rgba(255,255,255,0.34)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 8, 64);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ---------------------------------------------------------------------------
// Animated screen content (CRT television + green terminal)
// ---------------------------------------------------------------------------

function drawTvFrame(ctx: CanvasRenderingContext2D, w: number, h: number, tick: number): void {
  ctx.fillStyle = '#08131d';
  ctx.fillRect(0, 0, w, h);

  const bars = ['#f4ead8', '#f2d43d', '#4fe0e8', '#4fd06a', '#e3437a', '#e5613f', '#3d6fe0'];
  const bw = w / bars.length;
  bars.forEach((c, i) => {
    ctx.fillStyle = c;
    ctx.fillRect(Math.floor(i * bw), 0, Math.ceil(bw) + 1, h * 0.25);
  });

  ctx.fillStyle = '#1e2a44';
  ctx.fillRect(0, h * 0.25, w, h * 0.39);
  for (const side of [0, 1]) {
    for (let i = 0; i < 5; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#c4452b' : '#f4ead8';
      const x = side === 0 ? 0 : w * 0.76;
      const yOff = Math.sin(tick * 0.13 + i + side) * 2;
      ctx.fillRect(x, h * 0.25 + i * h * 0.078 + 2 + yOff, w * 0.24, h * 0.078);
    }
  }
  ctx.beginPath();
  ctx.arc(w / 2, h * 0.43, h * 0.145, 0, Math.PI * 2);
  ctx.fillStyle = '#f4ead8';
  ctx.fill();
  ctx.strokeStyle = '#c4452b';
  ctx.lineWidth = 5;
  ctx.stroke();
  ctx.fillStyle = '#1e2a44';
  ctx.beginPath();
  starPoints(w / 2, h * 0.435, h * 0.105, h * 0.042).split(' ').forEach((pt, idx) => {
    const [px, py] = pt.split(',').map(Number);
    if (idx === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#ffd166';
  ctx.font = "900 22px Impact, 'Arial Black', sans-serif";
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('MBCT 7', w / 2, h * 0.635);

  ctx.fillStyle = '#f2b33d';
  ctx.fillRect(0, h * 0.64, w, h * 0.11);
  ctx.fillStyle = '#17120f';
  ctx.font = "900 15px Impact, 'Arial Black', sans-serif";
  ctx.fillText('COMMUNITY BULLETIN BOARD', w / 2, h * 0.713);

  ctx.save();
  ctx.beginPath();
  ctx.rect(0, h * 0.75, w, h * 0.14);
  ctx.clip();
  ctx.fillStyle = '#c4452b';
  ctx.fillRect(0, h * 0.75, w, h * 0.14);
  ctx.fillStyle = '#f4ead8';
  ctx.font = "bold 13px Consolas, 'Cascadia Mono', monospace";
  ctx.textAlign = 'left';
  const ticker = '\u2605 SKATE OR SALUTE \u2605 TOWN HALL MEETING PREEMPTED \u2605 FREE PIZZA FRIDAY \u2605 SEND IT \u2605 ';
  const tw = ctx.measureText(ticker).width;
  let tx = -((tick * 1.6) % tw);
  while (tx < w) {
    ctx.fillText(ticker, tx, h * 0.835);
    tx += tw;
  }
  ctx.restore();

  for (let i = 0; i < 380; i++) {
    const bright = Math.random() > 0.5;
    ctx.fillStyle = bright ? `rgba(255,255,255,${Math.random() * 0.17})` : `rgba(0,0,0,${Math.random() * 0.2})`;
    ctx.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 6, 1 + Math.random() * 2);
  }
  if (tick % 29 < 3) {
    ctx.fillStyle = `rgba(255,255,255,${0.08 + Math.random() * 0.1})`;
    ctx.fillRect(0, Math.random() * h, w, 3 + Math.random() * 9);
  }
  ctx.fillStyle = 'rgba(0,0,0,0.17)';
  for (let y = 0; y < h; y += 3) ctx.fillRect(0, y, w, 1);
  const roll = (tick * 5) % (h + 60);
  const g = ctx.createLinearGradient(0, roll - 30, 0, roll + 30);
  g.addColorStop(0, 'rgba(255,255,255,0)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.09)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, roll - 30, w, 60);
}

function drawTerminalFrame(ctx: CanvasRenderingContext2D, w: number, h: number, lines: string[], scroll: number, t: number): void {
  ctx.fillStyle = '#03120a';
  ctx.fillRect(0, 0, w, h);
  const lineH = 16;
  const period = lines.length * lineH + h;
  const shift = (scroll * 26) % period;
  ctx.font = "bold 11px Consolas, 'Cascadia Mono', monospace";
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.shadowColor = '#1cff6a';
  ctx.shadowBlur = 6;
  for (let k = 0; k < 2; k++) {
    for (let i = 0; i < lines.length; i++) {
      const y = h - shift + k * period + i * lineH;
      if (y < -lineH || y > h) continue;
      ctx.fillStyle = i === lines.length - 1 ? '#b6ffc9' : '#46f584';
      ctx.fillText(lines[i], 10, y);
    }
  }
  if (Math.floor(t * 2.2) % 2 === 0) {
    ctx.fillStyle = '#7dffa6';
    ctx.fillRect(12, h - 16, 8, 11);
  }
  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(0,0,0,0.24)';
  for (let y = 0; y < h; y += 3) ctx.fillRect(0, y, w, 1);
  const vg = ctx.createRadialGradient(w / 2, h / 2, h * 0.2, w / 2, h / 2, h * 0.72);
  vg.addColorStop(0, 'rgba(0,0,0,0)');
  vg.addColorStop(1, 'rgba(0,0,0,0.5)');
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, w, h);
}

// ---------------------------------------------------------------------------
// Environment prop builders (pure Three.js primitives)
// ---------------------------------------------------------------------------

const GUN_SHAPES: Record<string, [number, number][]> = {
  pistol: [[0, 0.45], [0.95, 0.45], [0.95, 0.25], [0.62, 0.25], [0.58, 0.05], [0.3, 0.05], [0.2, -0.55], [-0.18, -0.55], [-0.05, -0.15], [0, -0.05]],
  smg: [[0, 0.4], [1.0, 0.4], [1.0, 0.18], [0.72, 0.18], [0.72, -0.02], [0.5, -0.02], [0.5, -0.5], [0.32, -0.5], [0.32, -0.02], [0.2, -0.02], [0.14, -0.42], [-0.05, -0.42], [-0.05, 0.0], [-0.3, 0.0], [-0.3, 0.28], [0, 0.28]],
  rifle: [[0, 0.42], [1.3, 0.42], [1.3, 0.3], [0.9, 0.3], [0.86, 0.16], [0.5, 0.16], [0.46, 0.02], [0.3, 0.02], [0.24, -0.32], [0.08, -0.32], [0.1, 0.02], [-0.12, 0.02], [-0.3, -0.25], [-0.42, -0.25], [-0.32, 0.08], [-0.42, 0.12], [-0.42, 0.42]],
  shotgun: [[0, 0.4], [1.35, 0.4], [1.35, 0.26], [0.7, 0.26], [0.66, 0.12], [0.36, 0.1], [0.3, -0.28], [0.12, -0.28], [0.16, 0.08], [-0.28, -0.18], [-0.4, -0.18], [-0.34, 0.2], [-0.42, 0.26], [-0.42, 0.4]],
};

function makeGunSilhouette(kind: 'pistol' | 'smg' | 'rifle' | 'shotgun'): THREE.Mesh {
  const pts = GUN_SHAPES[kind] ?? GUN_SHAPES.pistol;
  const shape = new THREE.Shape();
  pts.forEach(([x, y], i) => {
    const px = x - 0.45;
    const py = y + 0.05;
    if (i === 0) shape.moveTo(px, py);
    else shape.lineTo(px, py);
  });
  shape.closePath();
  const geo = new THREE.ShapeGeometry(shape);
  const mat = new THREE.MeshStandardMaterial({ color: 0x1a1e22, metalness: 0.65, roughness: 0.42, side: THREE.DoubleSide });
  return new THREE.Mesh(geo, mat);
}

function makeDeck(colorHex: number, accentHex: number, stripeHex: number): THREE.Group {
  const group = new THREE.Group();
  const W = 0.27;
  const L = 1.72;
  const shape = new THREE.Shape();
  shape.moveTo(-W, -L / 2 + 0.3);
  shape.quadraticCurveTo(-W - 0.11, -L / 2 - 0.08, 0, -L / 2 - 0.03);
  shape.quadraticCurveTo(W + 0.11, -L / 2 - 0.08, W, -L / 2 + 0.3);
  shape.lineTo(W, L / 2 - 0.3);
  shape.quadraticCurveTo(W + 0.11, L / 2 + 0.08, 0, L / 2 + 0.03);
  shape.quadraticCurveTo(-W - 0.11, L / 2 + 0.08, -W, L / 2 - 0.3);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.045, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2, curveSegments: 10 });
  const board = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.52, metalness: 0.12 }));
  group.add(board);
  const z = 0.064;
  const s1 = new THREE.Mesh(new THREE.BoxGeometry(0.075, 1.05, 0.008), new THREE.MeshStandardMaterial({ color: stripeHex, roughness: 0.5 }));
  s1.position.set(-0.05, 0.05, z);
  s1.rotation.z = 0.32;
  group.add(s1);
  const s2 = new THREE.Mesh(new THREE.BoxGeometry(0.075, 1.05, 0.008), new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.5 }));
  s2.position.set(0.09, 0.05, z);
  s2.rotation.z = 0.32;
  group.add(s2);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(0.11, 26), new THREE.MeshStandardMaterial({ color: stripeHex, roughness: 0.5 }));
  disc.position.set(0, 0.42, z + 0.004);
  group.add(disc);
  const disc2 = new THREE.Mesh(new THREE.CircleGeometry(0.07, 22), new THREE.MeshStandardMaterial({ color: accentHex, roughness: 0.5 }));
  disc2.position.set(0, -0.36, z + 0.004);
  group.add(disc2);
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.94, 0.01), new THREE.MeshStandardMaterial({ color: 0x16130f, roughness: 0.96 }));
  grip.position.set(0, 0, -0.012);
  group.add(grip);
  return group;
}

function makeTrophyCup(scale: number): THREE.Group {
  const group = new THREE.Group();
  const gold = new THREE.MeshStandardMaterial({ color: 0xe8b23a, metalness: 0.95, roughness: 0.22, emissive: 0x3d2500, emissiveIntensity: 0.35 });
  const profile = [
    new THREE.Vector2(0.028, 0),
    new THREE.Vector2(0.13, 0.015),
    new THREE.Vector2(0.14, 0.04),
    new THREE.Vector2(0.06, 0.075),
    new THREE.Vector2(0.04, 0.16),
    new THREE.Vector2(0.046, 0.23),
    new THREE.Vector2(0.13, 0.27),
    new THREE.Vector2(0.165, 0.34),
    new THREE.Vector2(0.175, 0.44),
  ];
  const cup = new THREE.Mesh(new THREE.LatheGeometry(profile, 24), gold);
  cup.position.y = 0.055;
  cup.castShadow = true;
  group.add(cup);
  for (const side of [-1, 1]) {
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.015, 8, 20), gold);
    handle.position.set(side * 0.185, 0.055 + 0.35, 0);
    handle.scale.set(0.85, 1.15, 1);
    group.add(handle);
  }
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.23, 0.05, 0.23), new THREE.MeshStandardMaterial({ color: 0x2b1c14, roughness: 0.62 }));
  base.position.y = 0.025;
  base.castShadow = true;
  group.add(base);
  const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.032, 0.012), new THREE.MeshStandardMaterial({ color: 0xf2b33d, metalness: 0.8, roughness: 0.3 }));
  plaque.position.set(0, 0.025, 0.12);
  group.add(plaque);
  group.scale.setScalar(scale);
  return group;
}

function makeStarTrophy(scale: number): THREE.Group {
  const group = new THREE.Group();
  const gold = new THREE.MeshStandardMaterial({ color: 0xf2c14e, metalness: 0.93, roughness: 0.24, emissive: 0x3d2500, emissiveIntensity: 0.3 });
  const shape = new THREE.Shape();
  starPoints(0, 0, 0.135, 0.058).split(' ').forEach((pt, idx) => {
    const [px, py] = pt.split(',').map(Number);
    if (idx === 0) shape.moveTo(px, py);
    else shape.lineTo(px, py);
  });
  shape.closePath();
  const star = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.035, bevelEnabled: true, bevelSize: 0.01, bevelThickness: 0.01, bevelSegments: 2 }), gold);
  star.position.set(0, 0.31, -0.02);
  star.castShadow = true;
  group.add(star);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.03, 0.12, 12), gold);
  stem.position.y = 0.13;
  group.add(stem);
  const base = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.05, 0.2), new THREE.MeshStandardMaterial({ color: 0x1e2a44, roughness: 0.55 }));
  base.position.y = 0.025;
  base.castShadow = true;
  group.add(base);
  group.scale.setScalar(scale);
  return group;
}

function makeCan(kind: 'kola' | 'fuel' | 'eagle'): THREE.Group {
  const group = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.21, 22), new THREE.MeshStandardMaterial({ map: makeCanTexture(kind), metalness: 0.5, roughness: 0.3 }));
  body.position.y = 0.117;
  body.castShadow = true;
  group.add(body);
  const metal = new THREE.MeshStandardMaterial({ color: 0xd0d4d9, metalness: 0.92, roughness: 0.26 });
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.068, 0.014, 22), metal);
  top.position.y = 0.229;
  group.add(top);
  const bottom = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.058, 0.012, 22), metal);
  bottom.position.y = 0.006;
  group.add(bottom);
  const tab = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.008, 0.045), metal);
  tab.position.set(0.012, 0.239, 0.006);
  group.add(tab);
  return group;
}

function makeBoombox(): THREE.Group {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x2e3238, metalness: 0.45, roughness: 0.48 });
  const body = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.25, 0.13), bodyMat);
  body.position.y = 0.125;
  body.castShadow = true;
  group.add(body);
  const dark = new THREE.MeshStandardMaterial({ color: 0x121417, roughness: 0.5, metalness: 0.3 });
  const accent = new THREE.MeshStandardMaterial({ color: 0xf2b33d, metalness: 0.6, roughness: 0.35 });
  for (const sx of [-0.14, 0.14]) {
    const speaker = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.078, 0.02, 22), dark);
    speaker.rotation.x = Math.PI / 2;
    speaker.position.set(sx, 0.115, 0.068);
    group.add(speaker);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.022, 16), accent);
    hub.rotation.x = Math.PI / 2;
    hub.position.set(sx, 0.115, 0.072);
    group.add(hub);
  }
  const radio = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.075, 0.015), new THREE.MeshStandardMaterial({ color: 0xd8dee2, roughness: 0.6 }));
  radio.position.set(0, 0.12, 0.068);
  group.add(radio);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.125, 0.013, 8, 18, Math.PI), new THREE.MeshStandardMaterial({ color: 0xb9b3a8, metalness: 0.85, roughness: 0.3 }));
  handle.position.set(0, 0.25, 0);
  group.add(handle);
  const antenna = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.007, 0.34, 6), new THREE.MeshStandardMaterial({ color: 0xc5cad0, metalness: 0.9, roughness: 0.3 }));
  antenna.position.set(0.2, 0.39, -0.02);
  antenna.rotation.z = -0.22;
  group.add(antenna);
  return group;
}

function disposeObjectTree(root: THREE.Object3D, _disposeRoot = true): void {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  const texs = new Set<THREE.Texture>();
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry && typeof mesh.geometry.dispose === 'function') geos.add(mesh.geometry);
    const material = (mesh as unknown as { material?: THREE.Material | THREE.Material[] }).material;
    if (!material) return;
    const list = Array.isArray(material) ? material : [material];
    for (const m of list) {
      if (!m) continue;
      mats.add(m);
      const mm = m as unknown as Record<string, unknown>;
      for (const key of ['map', 'emissiveMap', 'alphaMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'bumpMap', 'aoMap']) {
        const t = mm[key];
        if (t && typeof t === 'object' && (t as THREE.Texture).isTexture) texs.add(t as THREE.Texture);
      }
    }
  });
  for (const t of texs) {
    try {
      t.dispose();
    } catch {
      /* ignore */
    }
  }
  for (const m of mats) {
    try {
      m.dispose();
    } catch {
      /* ignore */
    }
  }
  for (const g of geos) {
    try {
      g.dispose();
    } catch {
      /* ignore */
    }
  }
}
