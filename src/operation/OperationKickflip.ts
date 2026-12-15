/**
 * GRIPTAPE: OPERATION KICKFLIP - integrated expansion runtime.
 *
 * Orchestrator-owned glue between the original Game / SkateController /
 * Three.js / Rapier / AudioSystem and the expansion packages. Free Skate never
 * enters this runtime's combat paths; Operation modes run on the same fixed
 * 120 Hz skate simulation with combat, enemies, objectives and style layered on.
 */
import * as THREE from 'three';
import { GoreBurst } from '../effects/GoreBurst';
import type {
  AbilityId,
  ArenaDefinition,
  BoardState,
  ChapterDefinition,
  ComponentCategory,
  ComponentDefinition,
  DistrictId,
  GameEvent,
  GameSettings,
  InputSnapshot,
  MissionDefinition,
  MissionHudState,
  MissionResult,
  OperationFrameInput,
  OperationHudState,
  OperationLoadoutState,
  OperationModeId,
  OperationProgressionView,
  PlayerState,
  ResolvedWeaponRuntime,
  SettingsStoreLike,
  SpawnPose,
  StyleEnergyState,
  TrickCategory,
  Vec3,
  WeaponDefinition,
  WaveDef,
} from '../contracts';
import type { EventBus } from '../core/EventBus';
import type { AudioSystem } from '../audio/AudioSystem';
import type { SkateController } from '../movement/SkateController';
import type { RapierPhysics } from '../physics/RapierPhysics';
import type { InputManager } from '../input/InputManager';
import type { WorldRuntime } from '../world/World';
import { WEAPON_DEFINITIONS, WEAPON_BY_ID, getWeapon, weaponThumbnailSvg } from './catalog/weapons';
import { COMPONENT_DEFINITIONS, COMPONENT_BY_ID, componentsCompatibleWith } from './catalog/components';
import {
  DEFAULT_PAINT,
  loadOperationLoadout,
  saveOperationLoadout,
  resolveWeaponRuntime,
  randomizeCustomization,
  restoreDefaults,
  updateWeaponCustomization,
  getCustomization,
  savePreset,
  deletePreset,
  applyPreset,
  toggleFavorite,
} from './loadout';
import {
  StyleEnergySystem,
  ABILITY_DEFINITIONS,
  comboAnnouncement,
  type StyleModifiers,
  type StyleSystemEvent,
} from './style';
import { CombatSystem, type EnemyPort, type EnemyTarget } from './combat';
import { bodyZones, reticleTarget, zoneLabels } from './Targeting';
import type { HitZone } from './HitZones';
import { RunDrops } from './RunDrops';
import {
  OPERATION_MODES,
  TRICK_OR_DIE,
  DEFAULT_WAVE_UPGRADE_STATS,
  applyWaveUpgrade,
  generateFreedomCourse,
  generateLbsWaves,
  getWaveUpgradeChoices,
  getWaveUpgradeDefinition,
  WAVE_UPGRADE_DEFINITIONS,
  DEFAULT_SANDBOX_SETTINGS,
  type FreedomCourse,
  type WaveUpgradeStats,
} from './modes';
import { EnemySystem, ENEMY_BY_ID } from './enemies';
import { BOSS_DEFINITIONS, BOSS_BY_ID, getBoss } from './bosses';
import {
  MISSIONS,
  MISSION_BY_ID,
  CHAPTERS,
  CampaignSystem,
  getMission,
  getChapter,
} from './campaign';
import { OperationProgression } from './progression';
import { OperationVfx } from './vfx';
import { WeaponViewModel } from './viewmodel';
import { OperationAudio } from './operationAudio';
import {
  OperationEnvironment,
  DestructibleScenery,
  getGarageStations,
  findNearbyGarageStation,
  isInsideGarage,
} from './environment';
import { Workbench } from './workbench/Workbench';
import { FreedomRunCourse, FREEDOM_RUN_SEGMENTS } from './FreedomRunCourse';
import { OperationUI } from './ui/OperationUI';
import {
  SANDBOX_ARENA,
  GARAGE_CENTER,
  FORTRESS_ARENA_CENTER,
  FORTRESS_FLOOR_Y,
  FORTRESS_RADIUS,
} from './constants';

export interface OperationContext {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  physics: RapierPhysics;
  controller: SkateController;
  input: InputManager;
  events: EventBus;
  settings: SettingsStoreLike;
  uiRoot: HTMLElement;
  audio: AudioSystem;
  world: WorldRuntime;
  getFlow(): string;
  getCameraView(): 'first' | 'third';
  toast(text: string, tone?: 'info' | 'success' | 'warning', duration?: number): void;
  playCue(cue: string, intensity?: number): void;
  beginOperationPlay(spawn: SpawnPose): void;
  pauseGame(screen?: string): void;
  resumeGame(): void;
  requestPointerLock(): void;
  exitPointerLock(): void;
  setInputEnabled(enabled: boolean): void;
  startFreeSkate(): void;
  returnToTitle(): void;
  openUiScreen(screen: 'customize' | 'settings' | 'challenges' | 'controls' | 'credits'): void;
  startReplay(): boolean;
  cycleMusicTrack(): void;
  getFastTravelSpawn(districtId: DistrictId): SpawnPose;
}

export interface OperationDebugState {
  active: boolean;
  mode: OperationModeId;
  combatMode: boolean;
  missionId: string | null;
  missionTitle: string;
  chapterTitle: string;
  waveIndex: number;
  waveCount: number;
  enemies: number;
  boss: MissionHudState['boss'];
  health: number;
  maxHealth: number;
  shield: number;
  score: number;
  style: StyleEnergyState;
  weaponId: string | null;
  weaponName: string | null;
  loadout: ResolvedWeaponRuntime | null;
  progression: OperationProgressionView | null;
  loadouts: OperationLoadoutState | null;
  overlays: {
    blocking: boolean;
    workbench: boolean;
    modeSelect: boolean;
    campaign: boolean;
    garage: boolean;
    result: boolean;
    upgrade: boolean;
  };
  props: number;
  propHits?: number;
  garageStation: string | null;
  sandbox: boolean;
  timeScale: number;
  gravityScale: number;
}

type ActiveRunKind = 'campaign' | 'freedom-run' | 'last-board-standing' | 'trick-or-die' | 'sandbox';

interface FreedomGate {
  index: number;
  mesh: THREE.Mesh;
  position: Vec3;
  radius: number;
  kind: string;
  collected: boolean;
}

interface InputState {
  fireHeld: boolean;
  firePressed: boolean;
  aimHeld: boolean;
  reloadPressed: boolean;
  abilityPressed: AbilityId | null;
  cycleWeapon: -1 | 0 | 1;
  interactPressed: boolean;
  inspectPressed: boolean;
}

const MISSION_DIFFICULTY: Record<string, number> = {
  'campaign-ch1': 0.15,
  'campaign-ch2': 0.32,
  'campaign-ch3': 0.5,
  'campaign-ch4': 0.68,
  'campaign-ch5': 0.86,
};

function safeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    /* ignore */
  }
  return null;
}

function finite(v: unknown, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function copyVec(v: Readonly<Vec3>): Vec3 {
  return { x: finite(v?.x), y: finite(v?.y), z: finite(v?.z) };
}

function addVec(a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 {
  return { x: finite(a.x) + finite(b.x), y: finite(a.y) + finite(b.y), z: finite(a.z) + finite(b.z) };
}

function yawToFace(from: Readonly<Vec3>, to: Readonly<Vec3>): number {
  return Math.atan2(-(to.x - from.x), -(to.z - from.z));
}

function dist2D(a: Readonly<Vec3>, b: Readonly<Vec3>): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

function normalizeColor(c: unknown, fallback = '#f2b33d'): string {
  return typeof c === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(c) ? c : fallback;
}

function toThreeColor(c: unknown, fallback = 0xf2b33d): number {
  try {
    return new THREE.Color(normalizeColor(c, '#f2b33d')).getHex();
  } catch {
    return fallback;
  }
}

/**
 * Convert an arena-local offset (contract: spawn anchors are relative to
 * `arena.center`) into world space. Campaign data and SANDBOX_ARENA follow this.
 */
function arenaPoint(arena: ArenaDefinition, local: Readonly<Vec3>): Vec3 {
  return { x: arena.center.x + local.x, y: arena.floorY + local.y, z: arena.center.z + local.z };
}

/** Enemy snapshots use feet-origin positions; combat targets need torso centres. */
function enemyBodyOffset(archetypeId: string, bossId?: string): number {
  if (archetypeId === 'drone' || archetypeId === 'jetpack') return 0;
  if (bossId && BOSS_BY_ID[bossId]) return Math.max(0.8, BOSS_BY_ID[bossId].height * 0.48);
  const def = (ENEMY_BY_ID as Record<string, { height?: number } | undefined>)[archetypeId];
  const h = finite(def?.height, 1.8);
  return Math.max(0.65, h * 0.48);
}

function enemyRadiusFor(archetypeId: string, bossId?: string): number {
  if (bossId && BOSS_BY_ID[bossId]) return Math.max(0.8, BOSS_BY_ID[bossId].radius * 1.1);
  const def = (ENEMY_BY_ID as Record<string, { radius?: number } | undefined>)[archetypeId];
  // Slightly generous arcade hit spheres so torso shots feel reliable.
  return Math.max(0.55, finite(def?.radius, 0.5) * 1.25);
}

export class OperationKickflip {
  readonly ctx: OperationContext;
  readonly progression: OperationProgression;
  combat!: CombatSystem;
  enemies!: EnemySystem;
  campaign!: CampaignSystem;
  vfx!: OperationVfx;
  viewmodel!: WeaponViewModel;
  opAudio!: OperationAudio;
  env!: OperationEnvironment;
  destructibles!: DestructibleScenery;
  workbench!: Workbench;
  ui!: OperationUI;

  private style!: StyleEnergySystem;
  private loadoutState!: OperationLoadoutState;
  private runtime: ResolvedWeaponRuntime | null = null;

  private activeMode: OperationModeId = 'free';
  private active = false;
  private activeRun: ActiveRunKind | null = null;
  private mission: MissionDefinition | null = null;
  private chapter: ChapterDefinition | null = null;
  private arena: ArenaDefinition | null = null;
  private waveIndex = 0;
  private waves: WaveDef[] = [];
  private waveActive = false;
  private waveBossSpawned = false;
  private bossDefeated = false;
  private waveClearDelay = 0;
  private pendingUpgrades: string[] | null = null;
  private pendingUpgradeHandler: ((id: string) => void) | null = null;
  private pendingResult: MissionResult | null = null;
  private resultHandlers: { onContinue?: () => void; onRetry?: () => void; onNextMission?: (id: string) => void } | null = null;

  private playerHealth = 100;
  private maxHealth = 100;
  private shield = 0;
  private lastDamageTime = -100;
  private simClock = 0;
  private invincible = false;
  private waveUpgrades: WaveUpgradeStats = { ...DEFAULT_WAVE_UPGRADE_STATS };
  private upgradeStacks: Record<string, number> = {};
  private arcadeScore = 0;
  private arcadeCombo = 0;
  private freedomCourse: FreedomCourse | null = null;
  private freedomSeed = 1;
  private freedomGateIndex = 0;
  private freedomGates: FreedomGate[] = [];
  private freedomGroup = new THREE.Group();
  private freedomRunCourse: FreedomRunCourse | null = null;
  private freedomLap = 1;
  private freedomLapGates = 0;
  private freedomLapReady = true;
  private pendingFreedomLap = false;
  private beaconGroup = new THREE.Group();
  private beaconMeshes = new Map<string, THREE.Mesh>();

  private comboText = '';
  private comboTier = 1;
  private comboAnnounceTimer = 0;
  private comboTrickCount = 0;
  private comboCats: TrickCategory[] = [];
  private radioLine: { speaker: string; text: string; duration: number; remaining: number } | null = null;

  private stations = getGarageStations();
  private nearStation: ReturnType<typeof findNearbyGarageStation> = null;
  private inGarage = false;

  // Input
  private physKeys = new Set<string>();
  private physFireHeld = false;
  private physAimHeld = false;
  private physReloadPressed = false;
  private physAbilityPressed: AbilityId | null = null;
  private physCycle = 0 as -1 | 0 | 1;
  private physInteractPressed = false;
  private physInspectPressed = false;
  private debugInput: Partial<OperationFrameInput> & { abilityPressed?: AbilityId | null; inspectPressed?: boolean } = {};
  private prevFireHeld = false;

  // Settings / cleanup
  private unsubSettings: (() => void) | null = null;
  private eventUnsubs: Array<() => void> = [];
  private prevBlocking = false;
  private workbenchOpenFlag = false;
  private disposed = false;
  private hudVisible = false;
  private lastHudFps = 60;
  private freeCameraDir = new THREE.Vector3();
  private tmpV = new THREE.Vector3();
  private gore!: GoreBurst;
  private drops!: RunDrops;
  private readonly collected = new Set<string>();
  private shotPulse = 0;
  private queuedTap = 0;
  private hitMarkerTimer = 0;
  private hitLabel = '';
  private propHitCount = 0;
  private slowMoActive = false;
  private cameraShakeImpulse = 0;

  constructor(ctx: OperationContext) {
    this.ctx = ctx;
    this.progression = new OperationProgression(safeStorage());
    this.progression.syncUnlockedCatalog?.(WEAPON_DEFINITIONS, COMPONENT_DEFINITIONS);
    this.loadoutState = loadOperationLoadout(safeStorage(), this.unlockedWeaponIds());
    this.waveUpgrades = { ...DEFAULT_WAVE_UPGRADE_STATS };
    this.ensureLoadoutValid();
    this.initSystems();
    this.attachListeners();
  }

  // =========================================================================
  // Initialization
  // =========================================================================

  private unlockedWeaponIds(): string[] {
    const mastery = this.progression.getMastery();
    const sandbox = this.activeMode === 'sandbox';
    const out: string[] = [];
    for (const def of WEAPON_DEFINITIONS) {
      if (sandbox || (mastery.ownedWeapons ?? []).includes(def.id) || this.progression.isWeaponUnlocked(def)) out.push(def.id);
    }
    return out.length > 0 ? out : [WEAPON_DEFINITIONS[0]?.id ?? 'liberty-belle'];
  }

  private unlockedComponentIds(): string[] {
    const mastery = this.progression.getMastery();
    const sandbox = this.activeMode === 'sandbox';
    const out: string[] = [];
    for (const def of COMPONENT_DEFINITIONS) {
      if (sandbox || (mastery.ownedComponents ?? []).includes(def.id) || this.progression.isComponentUnlocked(def)) out.push(def.id);
    }
    return out;
  }

  private ensureLoadoutValid(): void {
    const unlocked = this.unlockedWeaponIds();
    if (!unlocked.includes(this.loadoutState.activeWeaponId)) {
      this.loadoutState.activeWeaponId = unlocked[0] ?? WEAPON_DEFINITIONS[0]?.id ?? 'liberty-belle';
    }
  }

  private initSystems(): void {
    const { scene, physics, camera, events, settings } = this.ctx;
    const quality = settings.get().quality;

    this.opAudio = new OperationAudio({ storage: safeStorage() });
    this.syncAudioSettings(settings.get());

    this.style = new StyleEnergySystem({
      events,
      trickOrDie: false,
      onDrain: (drained: number, dt: number, energyEmpty: boolean) => {
        if (this.activeMode === 'trick-or-die' && this.active && energyEmpty) {
          this.damagePlayer(TRICK_OR_DIE.healthDrainPerSec * dt, null, 'trick-or-die');
        }
      },
    });

    this.vfx = new OperationVfx({ scene, quality });
    this.gore = new GoreBurst(scene);
    this.drops = new RunDrops(scene);
    if (!this.vfx.group.parent) scene.add(this.vfx.group);

    this.env = new OperationEnvironment({ scene, physics });
    if (!this.env.group.parent) scene.add(this.env.group);
    this.destructibles = this.env.destructibles;
    for (const spec of this.env.getColliders()) {
      try {
        this.ctx.physics.addCollider(spec);
      } catch {
        /* duplicate collider on hot reload */
      }
    }
    const mastery = this.progression.getMastery();
    this.env.setGarageLevel(mastery.garageLevel, mastery.unlockedUpgrades);

    this.freedomGroup.name = 'operation:freedom-gates';
    this.beaconGroup.name = 'operation:beacons';
    scene.add(this.freedomGroup);
    scene.add(this.beaconGroup);

    this.enemies = new EnemySystem({
      scene,
      quality,
      onPlayerDamage: (amount: number, from: Vec3, sourceId: string) => {
        this.damagePlayer(amount, from, sourceId);
      },
      onEvent: (ev: any) => this.handleEnemyEvent(ev),
    });
    if (!this.enemies.group?.parent) scene.add((this.enemies as any).group);

    this.combat = new CombatSystem({
      unlockedWeapons: this.unlockedWeaponIds(),
      callbacks: {
        onVfx: (ev: any) => this.handleCombatVfx(ev),
        onStyle: (amount: number, label: string) => {
          this.style.addEnergy(amount, label || 'combat');
        },
        onAudio: (profile: string, intensity?: number) => {
          this.opAudio.playWeapon(profile, intensity);
        },
        onToast: (text: string) => this.ctx.toast(text, 'info', 1.6),
      },
    });

    this.campaign = new CampaignSystem({
      onRadio: (line: any) => this.receiveRadio(line),
      onEvent: (ev: any) => this.handleCampaignEvent(ev),
      onToast: (text: string) => this.ctx.toast(text, 'info', 2.2),
    } as any);

    this.viewmodel = new WeaponViewModel({ scene, camera, quality });
    this.viewmodel.setVisible(false);
    this.refreshRuntime(false);

    this.workbench = new Workbench({
      root: this.ctx.uiRoot,
      host: this.makeHostBridge(),
      progression: this.progression,
      storage: safeStorage(),
      unlockedWeapons: this.unlockedWeaponIds(),
      unlockedComponents: this.unlockedComponentIds(),
      onAudio: (cue: string, intensity?: number) => this.playUiCue(cue, intensity),
      onSave: (state: OperationLoadoutState) => this.handleLoadoutSaved(state),
      onClose: () => this.handleWorkbenchClosed(),
    });

    this.ui = new OperationUI({
      root: this.ctx.uiRoot,
      host: this.makeHostBridge(),
      storage: safeStorage(),
      callbacks: {
        onSelectMode: (mode: OperationModeId) => {
          this.startMode(mode);
        },
        onStartMission: (id: string) => {
          this.startMission(id);
        },
        onOpenWorkbench: (weaponId?: string) => this.openWorkbench(weaponId),
        onCloseWorkbench: () => this.closeWorkbench(),
        onFastTravelGarage: () => this.teleportToGarage(),
        onPurchaseUpgrade: (id: string) => this.purchaseGarageUpgrade(id),
        onSelectUpgradeChoice: (id: string) => this.pickWaveUpgrade(id),
        onContinueResult: () => this.resultHandlers?.onContinue?.(),
        onRetryMission: () => this.resultHandlers?.onRetry?.(),
        onNextMission: (id: string) => this.resultHandlers?.onNextMission?.(id),
        onResume: () => this.closeOperationOverlays(),
        onReturnToTitle: () => this.exitToTitle(),
        onCloseOverlay: () => this.handleOverlayClosed(),
        onOpenCampaign: () => this.openCampaignMap(),
        onOpenModeSelect: () => this.openModeSelect(),
        onOpenOperationPause: () => this.openGarage(),
        onStartRoute: (mode: any) => this.startMode(mode),
        onActivateAbility: (id: AbilityId) => {
          this.queueAbility(id);
        },
        getProgressionView: () => this.getProgressionView(),
        getLoadoutSummary: () =>
          this.runtime ? `${this.runtime.name} · ${this.runtime.weapon.family} · ${this.runtime.weapon.rarity}` : null,
      } as any,
    } as any);
    this.ui.updateProgression?.(this.getProgressionView());

    if (this.runtime) this.viewmodel.setWeapon(this.runtime.weaponId, this.runtime.appearance);

    this.unsubSettings = settings.subscribe((s) => {
      this.syncAudioSettings(s);
      this.vfx?.setQuality?.(s.quality);
      this.enemies?.setQuality?.(s.quality);
    });

    this.subscribeEvents();
  }

  private subscribeEvents(): void {
    const names: GameEvent['type'][] = [
      'trick:completed', 'player:land', 'grind:start', 'grind:end', 'manual:start', 'manual:end',
      'combo:banked', 'combo:lost', 'player:bail', 'player:recovered', 'challenge:completed',
    ];
    for (const name of names) {
      try {
        const off = this.ctx.events.on(name as never, ((ev: GameEvent) => this.handleGameEvent(ev)) as never);
        if (typeof off === 'function') this.eventUnsubs.push(off);
      } catch {
        /* ignore unsupported event names */
      }
    }
  }

  private receiveRadio(line: any): void {
    if (!line) return;
    const speaker = String(line.speaker ?? 'RADIO');
    const text = String(line.text ?? '');
    const duration = Math.max(1.2, finite(line.duration, Math.min(5.5, 1.8 + text.length * 0.045)));
    this.radioLine = { speaker, text, duration, remaining: duration };
    this.opAudio.playRadioBlip?.(speaker);
  }

  private makeHostBridge() {
    return {
      toast: (text: string, tone: 'info' | 'success' | 'warning' = 'info', duration = 2.8) => this.ctx.toast(text, tone, duration),
      playCue: (cue: string, intensity = 1) => this.playUiCue(cue, intensity),
      teleportPlayer: (position: Vec3, yaw = 0, districtId?: DistrictId | 'fortress') => {
        void districtId;
        this.ctx.beginOperationPlay({ position: copyVec(position), yaw, districtId: districtId === 'fortress' ? undefined : districtId });
      },
      openWorkbench: (weaponId?: string) => this.openWorkbench(weaponId),
      closeWorkbench: () => this.closeWorkbench(),
      startMission: (missionId: string) => this.startMission(missionId),
      finishMission: (result: MissionResult) => this.finishMission(result),
      openGarage: () => this.openGarage(),
      closeGarage: () => this.closeOperationOverlays(),
      startMode: (mode: OperationModeId, options?: { missionId?: string; sandbox?: Partial<OperationMasterySandbox> }) =>
        this.startMode(mode, options as any),
      exitToTitle: () => this.exitToTitle(),
      openMissionSelect: () => this.openCampaignMap(),
      saveOperation: () => this.saveAll(),
    };
  }

  // =========================================================================
  // Input
  // =========================================================================

  private attachListeners(): void {
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('keyup', this.onKeyUp, true);
    window.addEventListener('mousedown', this.onMouseDown, true);
    window.addEventListener('mouseup', this.onMouseUp, true);
    window.addEventListener('wheel', this.onWheel, { capture: true, passive: false });
    window.addEventListener('contextmenu', this.onContextMenu, true);
    window.addEventListener('blur', this.onBlur);
  }

  private removeListeners(): void {
    window.removeEventListener('keydown', this.onKeyDown, true);
    window.removeEventListener('keyup', this.onKeyUp, true);
    window.removeEventListener('mousedown', this.onMouseDown, true);
    window.removeEventListener('mouseup', this.onMouseUp, true);
    window.removeEventListener('wheel', this.onWheel, true);
    window.removeEventListener('contextmenu', this.onContextMenu, true);
    window.removeEventListener('blur', this.onBlur);
  }

  private canAcceptGameplayInput(): boolean {
    if (!this.active || this.activeMode === 'free' || this.disposed) return false;
    if (this.ctx.getFlow() !== 'playing') return false;
    if (this.isBlockingOverlay()) return false;
    return true;
  }

  private isEditableTarget(target: EventTarget | null): boolean {
    const el = target as HTMLElement | null;
    if (!el || typeof el.tagName !== 'string') return false;
    const tag = el.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable === true;
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (!this.canAcceptGameplayInput()) return;
    if (this.isEditableTarget(e.target)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    this.physKeys.add(e.code);
    switch (e.code) {
      case 'KeyR':
        e.preventDefault();
        this.physReloadPressed = true;
        break;
      case 'KeyH':
        e.preventDefault();
        this.openGarage();
        break;
      case 'KeyM':
        e.preventDefault();
        this.openCampaignMap();
        break;
      case 'KeyE':
        e.preventDefault();
        this.physInteractPressed = true;
        break;
      case 'Digit1': case 'Digit2': case 'Digit3': case 'Digit4': case 'Digit5': {
        e.preventDefault();
        const idx = Number(e.code.slice(5)) - 1;
        const def = ABILITY_DEFINITIONS[idx];
        if (def) {
          this.physAbilityPressed = def.id;
          this.triggerAbility(def.id);
        }
        break;
      }
      default:
        break;
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.physKeys.delete(e.code);
  };

  private onMouseDown = (e: MouseEvent): void => {
    // Only capture clicks aimed at the game viewport, not overlays/buttons.
    const targetEl = e.target as HTMLElement | null;
    if (targetEl && typeof targetEl.closest === 'function') {
      if (targetEl.closest('.ok-overlay, .ok-workbench, [data-testid="operation-mode-select"], [data-testid="operation-campaign"], [data-testid="operation-briefing"], [data-testid="operation-result"], [data-testid="operation-garage"], [data-testid="upgrade-choices"]')) return;
      if (targetEl.closest('button, input, select, textarea, a')) return;
    }
    if (!this.canAcceptGameplayInput()) return;
    if (e.button === 0) {
      e.preventDefault();
      this.physFireHeld = true;
      this.firePressedEdge = true;
    } else if (e.button === 2) {
      e.preventDefault();
      this.physAimHeld = true;
    }
  };

  private firePressedEdge = false;

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 0) {
      this.physFireHeld = false;
      // A complete click can land between physics steps. consumeInput owns the edge.
    } else if (e.button === 2) {
      this.physAimHeld = false;
    }
  };

  private onWheel = (e: WheelEvent): void => {
    if (!this.canAcceptGameplayInput()) return;
    if (Math.abs(e.deltaY) < 1) return;
    e.preventDefault();
    this.physCycle = e.deltaY > 0 ? 1 : -1;
  };

  private onContextMenu = (e: MouseEvent): void => {
    if (this.canAcceptGameplayInput()) e.preventDefault();
  };

  private onBlur = (): void => {
    this.physKeys.clear();
    this.physFireHeld = false;
    this.physAimHeld = false;
    this.firePressedEdge = false;
    this.physCycle = 0;
    this.physReloadPressed = false;
    this.physAbilityPressed = null;
    this.physInteractPressed = false;
    this.physInspectPressed = false;
  };

  private clearHeldInputs(): void {
    this.queuedTap = 0;
    this.physKeys.clear();
    this.physFireHeld = false;
    this.physAimHeld = false;
    this.firePressedEdge = false;
    this.physCycle = 0;
    this.physReloadPressed = false;
    this.physAbilityPressed = null;
    this.physInteractPressed = false;
  }

  setDebugInput(partial: Partial<OperationFrameInput> & { abilityPressed?: AbilityId | null }): void {
    if ('fireHeld' in partial && partial.fireHeld !== undefined) this.debugInput.fireHeld = !!partial.fireHeld;
    if ('firePressed' in partial && partial.firePressed !== undefined) this.debugInput.firePressed = !!partial.firePressed;
    if ('aimHeld' in partial && partial.aimHeld !== undefined) this.debugInput.aimHeld = !!partial.aimHeld;
    if ('reloadPressed' in partial && partial.reloadPressed !== undefined) this.debugInput.reloadPressed = !!partial.reloadPressed;
    if ('abilityPressed' in partial) this.debugInput.abilityPressed = partial.abilityPressed ?? null;
    if ('cycleWeapon' in partial && partial.cycleWeapon !== undefined) this.debugInput.cycleWeapon = partial.cycleWeapon;
    if ('interactPressed' in partial && partial.interactPressed !== undefined) this.debugInput.interactPressed = !!partial.interactPressed;
  }

  private consumeInput(): InputState {
    const edgeFire = this.firePressedEdge || this.debugInput.firePressed === true || (!this.prevFireHeld && this.physFireHeld);
    const fireHeld = this.physFireHeld || this.debugInput.fireHeld === true;
    this.prevFireHeld = this.physFireHeld;
    const state: InputState = {
      fireHeld,
      firePressed: edgeFire,
      aimHeld: this.physAimHeld || this.debugInput.aimHeld === true,
      reloadPressed: this.physReloadPressed || this.debugInput.reloadPressed === true,
      abilityPressed: (this.debugInput.abilityPressed as AbilityId | null | undefined) ?? this.physAbilityPressed,
      cycleWeapon: this.debugInput.cycleWeapon ?? this.physCycle,
      interactPressed: this.physInteractPressed || this.debugInput.interactPressed === true,
      inspectPressed: this.physInspectPressed,
    };
    // consume one-shot edges
    this.firePressedEdge = false;
    this.physReloadPressed = false;
    this.physAbilityPressed = null;
    this.physCycle = 0;
    this.physInteractPressed = false;
    this.physInspectPressed = false;
    this.debugInput.firePressed = false;
    this.debugInput.reloadPressed = false;
    this.debugInput.abilityPressed = null;
    this.debugInput.cycleWeapon = 0;
    this.debugInput.interactPressed = false;
    return state;
  }

  private queueAbility(id: AbilityId): void {
    if (this.active && this.canAcceptGameplayInput()) this.triggerAbility(id);
  }

  private triggerAbility(id: AbilityId): void {
    const res = this.style.activate(id);
    if (!res.ok) {
      const def = ABILITY_DEFINITIONS.find((d) => d.id === id);
      const why = res.reason === 'cooldown' ? 'Still cooling down' : res.reason === 'already-active' ? 'Already active' : 'Not enough Style Energy';
      this.ctx.toast(`${def?.name ?? id}: ${why}`, 'warning', 1.6);
      return;
    }
    this.opAudio.playAbility?.(id);
    const player = this.ctx.controller.getState();
    this.vfx.spawnAbilityBurst?.(id, { x: player.position.x, y: player.position.y + 1.2, z: player.position.z });
    this.viewmodel.triggerAbility?.(id);
    if (id === 'american-dream') {
      const forward = new THREE.Vector3(-Math.sin(player.yaw), 0.2, -Math.cos(player.yaw));
      const origin = { x: player.position.x + forward.x * 8, y: player.position.y + 4.5, z: player.position.z + forward.z * 8 };
      this.vfx.spawnEagle?.(origin, 5.5);
      this.vfx.spawnFireworks?.(origin);
      this.opAudio.playEagleScreech?.();
      this.opAudio.playGuitarStinger?.(0);
    } else if (id === 'freedom-overdrive') {
      this.opAudio.playGuitarStinger?.(1);
      this.applyOverdriveBoost(player);
    } else if (id === 'eagle-vision') {
      this.spawnObjectiveBeacons();
    }
  }

  private applyOverdriveBoost(player: Readonly<PlayerState>): void {
    try {
      const vel = player.velocity as { x: number; y: number; z: number };
      if (player.mode === 'ground' || player.mode === 'manual') {
        vel.x += -Math.sin(player.yaw) * 2.6;
        vel.z += -Math.cos(player.yaw) * 2.6;
      }
    } catch {
      /* ignore frozen state */
    }
  }

  // =========================================================================
  // Loadout / workbench
  // =========================================================================

  private handleLoadoutSaved(state: OperationLoadoutState): void {
    this.loadoutState = state;
    this.ensureLoadoutValid();
    this.saveAll();
    this.refreshRuntime(true);
  }

  private runWeaponIds() {
    return [...new Set([...this.unlockedWeaponIds(), ...this.collected])];
  }

  private resolveRunWeapon(id: string, ownedComponents: string[]) {
    const resolved = resolveWeaponRuntime(id, getCustomization(this.loadoutState, id), { ownedComponents, applyUpgradeTier: true });
    return this.applyWaveModifiers({
      ...resolved,
      stats: { ...resolved.stats, magazineSize: Math.ceil(resolved.stats.magazineSize * 1.5) },
    });
  }

  private collectDrop(weapon: WeaponDefinition, position: Vec3) {
    this.collected.add(weapon.id);
    this.combat.setUnlockedWeapons(this.runWeaponIds());
    // Register just this pickup: other weapons keep their current ammo and cooldowns.
    const runtime = this.resolveRunWeapon(weapon.id, this.unlockedComponentIds());
    this.combat.setLoadout(runtime);
    this.showWeapon(runtime);
    this.opAudio.playPickup(weapon.rarity);
    this.vfx.spawnPickup(position, toThreeColor(weapon.model.accent));
    this.ctx.toast(`RUN PICKUP • ${weapon.name} — ${weapon.baseStats.fireMode.toUpperCase()}`, 'success', 2.4);
  }

  private showWeapon(runtime: ResolvedWeaponRuntime) {
    this.runtime = runtime;
    this.style.setLoadoutEffects(runtime.effects);
    this.viewmodel.setWeapon(runtime.weaponId, runtime.appearance);
    this.viewmodel.triggerSwitch();
    this.shotPulse = this.queuedTap = 0;
  }

  private refreshRuntime(persist = true): void {
    const weaponId = this.loadoutState.activeWeaponId;
    const ownedComponents = this.unlockedComponentIds();
    const unlockedIds = this.runWeaponIds();
    const runtimes = unlockedIds.map(id => this.resolveRunWeapon(id, ownedComponents));
    const activeRuntime = runtimes.find(r => r.weaponId === weaponId) ?? runtimes[0];
    if (!activeRuntime) return;
    this.runtime = activeRuntime;
    this.style.setLoadoutEffects(this.runtime.effects);
    this.combat.setUnlockedWeapons(unlockedIds);
    this.combat.setLoadout(runtimes);
    this.combat.equipWeapon(this.runtime.weaponId);
    this.viewmodel.setWeapon(this.runtime.weaponId, this.runtime.appearance);
    if (this.active) this.viewmodel.setVisible(this.ctx.getCameraView() === 'first');
    if (persist) {
      try {
        saveOperationLoadout(this.loadoutState, safeStorage());
      } catch {
        /* ignore */
      }
    }
  }

  private applyWaveModifiers(runtime: ResolvedWeaponRuntime): ResolvedWeaponRuntime {
    const w = this.waveUpgrade;
    const base = runtime.stats;
    const e = runtime.effects;
    const stats = {
      ...base,
      damage: base.damage * w.damageMul,
      fireInterval: base.fireInterval / Math.max(0.1, w.fireRateMul),
      reloadTime: base.reloadTime * w.reloadMul,
      splashRadius: base.splashRadius + w.splashRadiusAdd,
      pierce: base.pierce + Math.round(w.pierceAdd),
      trickPowerMul: base.trickPowerMul * w.trickPowerMul,
      moveSpeedMul: base.moveSpeedMul * w.moveSpeedMul,
    };
    const effects = {
      ...e,
      styleGainMul: (e.styleGainMul ?? 1) * w.styleGainMul,
      comboGuard: (e.comboGuard ?? 0) + Math.round(w.comboGuardAdd),
      kickflipCharge: (e.kickflipCharge ?? 0) + w.kickflipChargeAdd,
    };
    return { ...runtime, stats, effects };
  }

  private get waveUpgrade(): WaveUpgradeStats {
    return this.waveUpgrades;
  }

  loadWeapon(weaponId: string): boolean {
    const def = getWeapon(weaponId);
    if (!def) return false;
    const unlocked = this.unlockedWeaponIds();
    if (!unlocked.includes(weaponId)) {
      this.ctx.toast(`LOCKED - ${def.name}: ${def.unlock.description}`, 'warning', 2.6);
      return false;
    }
    this.loadoutState.activeWeaponId = weaponId;
    this.refreshRuntime(true);
    this.ctx.toast(`Equipped ${def.name}`, 'info', 1.4);
    this.opAudio.playWeaponSwitch?.();
    return true;
  }

  openWorkbench(weaponId?: string): void {
    if (!this.workbench || this.workbenchOpenFlag) return;
    this.workbenchOpenFlag = true;
    this.clearHeldInputs();
    this.ctx.exitPointerLock();
    try {
      this.progression.syncUnlockedCatalog?.(WEAPON_DEFINITIONS, COMPONENT_DEFINITIONS);
      this.workbench.open(weaponId ?? this.loadoutState.activeWeaponId);
      this.playUiCue('workbench_open');
    } catch (err) {
      console.warn('[operation] workbench open failed', err);
      this.workbenchOpenFlag = false;
    }
  }

  closeWorkbench(): void {
    if (!this.workbench) return;
    try {
      this.workbench.close();
    } catch {
      /* ignore */
    }
    if (this.workbenchOpenFlag) this.handleWorkbenchClosed();
  }

  private handleWorkbenchClosed(): void {
    if (!this.workbenchOpenFlag) return;
    this.workbenchOpenFlag = false;
    this.ensureLoadoutValid();
    this.refreshRuntime(true);
    this.saveAll();
    this.handleOverlayClosed();
    this.ctx.toast('Workbench saved.', 'success', 1.4);
  }

  // =========================================================================
  // Flow / overlays
  // =========================================================================

  isOperationMode(): boolean {
    return this.active && this.activeMode !== 'free';
  }

  isAiming(): boolean { return this.physAimHeld || this.debugInput.aimHeld === true; }
  getShotPulse(): number { return this.shotPulse; }

  isCombatActive(): boolean {
    return this.isOperationMode();
  }

  isBlockingOverlay(): boolean {
    if (this.workbenchOpenFlag || this.workbench?.isOpen?.()) return true;
    if (this.pendingUpgrades !== null) return true;
    if (this.pendingResult !== null) return true;
    try {
      if (this.ui && typeof this.ui.isBlocking === 'function' && this.ui.isBlocking(this.pendingUpgrades !== null || this.pendingResult !== null)) return true;
      if (this.ui && typeof this.ui.isOverlayOpen === 'function' && this.ui.isOverlayOpen()) return true;
    } catch {
      /* ignore */
    }
    return false;
  }

  getActiveMode(): OperationModeId {
    return this.activeMode;
  }

  getTimeScale(): number {
    if (!this.active) return 1;
    const mods = this.style.getModifiers();
    const sandboxScale = this.activeMode === 'sandbox' ? finite(this.progression.getMastery().sandboxSettings?.timeScale, 1) : 1;
    const raw = clamp(mods.timeScale * sandboxScale, 0.15, 2);
    // The slow-motion intensity slider scales ability-driven time dilation.
    if (raw < 1 && Math.abs(sandboxScale - 1) < 0.001) {
      const intensity = clamp(finite(this.ctx.settings.get().slowMoIntensity, 1), 0, 1);
      return clamp(1 - (1 - raw) * intensity, 0.2, 2);
    }
    return raw;
  }

  getGravityScale(): number {
    if (!this.active) return 1;
    const mods = this.style.getModifiers();
    const sandboxG = this.activeMode === 'sandbox' ? finite(this.progression.getMastery().sandboxSettings?.gravityMul, 1) : 1;
    return clamp(mods.gravityMul * sandboxG, 0.15, 2.5);
  }

  openModeSelect(): void {
    if (!this.ui) return;
    this.clearHeldInputs();
    this.ctx.exitPointerLock();
    this.ui.openModeSelect();
  }

  openCampaignMap(): void {
    if (!this.ui) return;
    this.clearHeldInputs();
    this.ctx.exitPointerLock();
    this.ui.updateProgression?.(this.getProgressionView());
    try {
      this.ui.openMissionSelect?.();
    } catch {
      this.ui.openCampaign?.();
    }
  }

  openGarage(): void {
    if (!this.ui) return;
    this.clearHeldInputs();
    this.ctx.exitPointerLock();
    this.ui.updateProgression?.(this.getProgressionView());
    try {
      this.ui.openGarageMenu?.(this.getProgressionView(), { mode: 'hub' });
    } catch {
      /* ignore */
    }
  }

  private closeOperationOverlays(): void {
    try {
      this.ui?.hideOverlays?.();
    } catch {
      /* ignore */
    }
    this.handleOverlayClosed();
  }

  private handleOverlayClosed(): void {
    if (this.ctx.getFlow() === 'playing' && this.isOperationMode() && !this.isBlockingOverlay()) {
      this.clearHeldInputs();
      this.ctx.requestPointerLock();
    }
  }

  private exitToTitle(): void {
    this.deactivate();
    this.ctx.returnToTitle();
  }

  private syncBlockingState(): void {
    const blocking = this.isBlockingOverlay();
    if (this.prevBlocking && !blocking && this.ctx.getFlow() === 'playing' && this.isOperationMode()) {
      this.handleOverlayClosed();
    }
    if (!this.prevBlocking && blocking) {
      this.clearHeldInputs();
      this.ctx.exitPointerLock();
    }
    this.prevBlocking = blocking;
  }

  // =========================================================================
  // Mode / mission lifecycle
  // =========================================================================

  startMode(mode: OperationModeId, options?: { missionId?: string }): boolean {
    void this.opAudio.unlock();
    if (mode === 'free') {
      this.deactivate();
      this.ctx.startFreeSkate();
      return true;
    }
    if (mode === 'campaign') {
      if (options?.missionId) return this.startMission(options.missionId);
      this.openCampaignMap();
      return true;
    }
    if (mode === 'freedom-run') return this.beginArcadeRun('freedom-run');
    if (mode === 'last-board-standing') return this.beginArcadeRun('last-board-standing');
    if (mode === 'trick-or-die') return this.beginArcadeRun('trick-or-die');
    if (mode === 'sandbox') return this.beginArcadeRun('sandbox');
    return false;
  }

  private resetRunState(): void {
    this.drops.clear();
    this.collected.clear();
    this.shotPulse = this.queuedTap = 0;
    this.hitMarkerTimer = 0;
    this.gore.clear();
    this.waveUpgrades = { ...DEFAULT_WAVE_UPGRADE_STATS };
    this.upgradeStacks = {};
    this.maxHealth = 100;
    this.playerHealth = 100;
    this.shield = 0;
    this.invincible = false;
    this.arcadeScore = 0;
    this.arcadeCombo = 0;
    this.simClock = 0;
    this.lastDamageTime = -100;
    this.pendingUpgrades = null;
    this.pendingUpgradeHandler = null;
    this.pendingResult = null;
    this.resultHandlers = null;
    this.pendingUpgradeChoicesForUi?.();
    this.waveIndex = 0;
    this.waveActive = false;
    this.waveBossSpawned = false;
    this.bossDefeated = false;
    this.waveClearDelay = 0;
    this.mission = null;
    this.chapter = null;
    this.arena = null;
    this.waves = [];
    this.radioLine = null;
    this.comboAnnounceTimer = 0;
    this.comboText = '';
    this.arcadeScore = 0;
    this.freedomGateIndex = 0;
    this.freedomGates = [];
    this.freedomLap = 1;
    this.freedomLapGates = 0;
    this.freedomLapReady = true;
    this.pendingFreedomLap = false;
    this.freedomRunCourse?.setVisible(false);
    this.clearBeacons();
    this.propHitCount = 0;
    this.ctx.controller.setGravityScale(1);
    try {
      this.enemies.clear();
      this.enemies.setArena(null);
      this.combat.reset();
      this.vfx.clear();
      this.destructibles.clear();
      this.destructibles.reset();
    } catch {
      /* ignore */
    }
  }

  private pendingUpgradeChoicesForUi: (() => void) | null = null;

  private setupStyleForMode(mode: OperationModeId): void {
    const savedEffects = this.runtime?.effects;
    this.style = new StyleEnergySystem({
      events: this.ctx.events,
      trickOrDie: mode === 'trick-or-die',
      maxEnergy: 100 + this.waveUpgrades.maxEnergyAdd,
      onDrain: (drained: number, dt: number, energyEmpty: boolean) => {
        if (this.activeMode === 'trick-or-die' && this.active && energyEmpty) {
          this.damagePlayer(TRICK_OR_DIE.healthDrainPerSec * dt, null, 'trick-or-die');
        }
      },
    } as any);
    if (savedEffects) this.style.setLoadoutEffects(savedEffects);
    this.style.reset();
  }

  private enterMode(mode: ActiveRunKind, spawn: SpawnPose, arena: ArenaDefinition): void {
    this.active = true;
    this.activeMode = mode;
    this.activeRun = mode;
    this.arena = arena;
    this.closeOperationOverlays();
    this.clearHeldInputs();
    this.resetRunState();
    this.arena = arena;
    this.setupStyleForMode(mode);
    this.ctx.input.setCombatMode(true);
    this.ensureSandboxAccess();
    this.env.setGarageLevel(this.progression.getMastery().garageLevel, this.progression.getMastery().unlockedUpgrades);
    this.env.prepareArena?.(arena);
    this.enemies.setArena(arena);
    this.destructibles.spawnArenaSet?.(arena);
    this.refreshRuntime(false);
    this.ctx.beginOperationPlay(spawn);
    this.viewmodel.setVisible(this.ctx.getCameraView() === 'first');
    this.ui.setHudVisible?.(true);
    this.hudVisible = true;
    this.ctx.toast(`${OPERATION_MODES.find((m) => m.id === mode)?.name ?? mode} - LET'S GO.`, 'success', 2.4);
    this.opAudio.setMusicState?.({
      playing: true,
      track: this.currentTrackForMode() as any,
      intensity: 0.55,
      mode,
      bossActive: false,
      overdrive: false,
      menu: false,
    });
    this.progression.setSelectedMode?.(mode);
    this.saveAll();
  }

  private ensureSandboxAccess(): void {
    if (this.activeMode !== 'sandbox') return;
    const sandbox = this.progression.getMastery().sandboxSettings;
    this.invincible = sandbox.invincible === true;
    try {
      this.combat.setUnlockedWeapons(this.unlockedWeaponIds());
    } catch {
      /* ignore */
    }
  }

  private beginArcadeRun(mode: ActiveRunKind): boolean {
    this.opAudio.unlock().catch(() => undefined);
    let spawn: SpawnPose;
    let arena: ArenaDefinition;
    if (mode === 'freedom-run') {
      // Dedicated procedural skyway descent: starts at the top of a 32-segment
      // descending ring high above Marisol Bay, not on the waterfront boardwalk.
      const course = this.ensureFreedomRunCourse();
      this.freedomSeed = (Date.now() >>> 0) || 0x0f7eed;
      const initialDifficulty = clamp(0.15 + this.difficultyForMode() * 0.35, 0, 1);
      course.configureLap(this.freedomSeed, initialDifficulty);
      const start = course.getStartPose();
      spawn = { position: { x: start.position.x, y: start.position.y, z: start.position.z }, yaw: start.yaw };
      arena = {
        id: 'arena-freedom-run',
        name: 'Freedom Run - Skyway Descent',
        center: { x: 0, y: 0, z: 0 },
        radius: 190,
        floorY: 0,
        preset: 'open',
        playerSpawn: { x: 0, y: 0, z: 0 },
        enemySpawns: [],
        collectibleSpawns: [],
      };
    } else {
      const base = SANDBOX_ARENA;
      const center = copyVec(base.center);
      const floorY = finite(base.floorY, 0);
      spawn = {
        position: { x: center.x + base.playerSpawn.x, y: floorY + base.playerSpawn.y, z: center.z + base.playerSpawn.z },
        yaw: 0,
        districtId: 'plaza',
      };
      arena = {
        ...base,
        center,
        floorY,
        playerSpawn: copyVec(base.playerSpawn),
        enemySpawns: base.enemySpawns.map(copyVec),
        collectibleSpawns: (base.collectibleSpawns ?? []).map(copyVec),
      };
    }
    if (mode === 'sandbox') {
      const s = this.progression.getMastery().sandboxSettings;
      this.invincible = s.invincible === true;
    }
    this.enterMode(mode, spawn, arena);
    this.drops.start(spawn, this.ctx.physics, this.runtime!.weaponId,
      mode === 'freedom-run' ? this.freedomRunCourse?.getGates() : undefined);
    if (mode === 'freedom-run') {
      this.startFreedomRun();
    } else if (mode === 'sandbox') {
      this.startSandbox();
    } else {
      // Generate waves AFTER enterMode/resetRunState so the run state survives.
      const diff = this.difficultyForMode();
      if (mode === 'last-board-standing') {
        this.waves = generateLbsWaves(10, diff, 0x1b5 + Math.floor(diff * 100));
      } else if (mode === 'trick-or-die') {
        this.waves = generateLbsWaves(12, diff, 0x70d1 + Math.floor(diff * 100));
      }
      this.waveIndex = 0;
      this.beginWave(0);
    }
    return true;
  }

  private difficultyForMode(): number {
    const settings = this.progression.getMastery().sandboxSettings;
    const base = settings.difficulty === 'easy' ? 0.15 : settings.difficulty === 'hard' ? 0.7 : settings.difficulty === 'absurd' ? 0.95 : 0.38;
    return base;
  }

  private makeSandboxWave(): WaveDef {
    return {
      id: 'sandbox-wave',
      label: 'SANDBOX - FREE PLAY',
      entries: [
        { archetypeId: 'goon', count: 2, delay: 0 },
        { archetypeId: 'drone', count: 1, delay: 1.2 },
      ],
      upgradeChoices: [],
    };
  }

  private startSandbox(): void {
    this.pendingUpgradeChoicesForUi = null;
    this.invincible = this.progression.getMastery().sandboxSettings.invincible === true;
    // Spawn a small mixed roster for immediate experimentation.
    this.spawnWaveEntries(this.makeSandboxWave(), this.arena, true);
    this.ctx.toast('SANDBOX - all gear unlocked. H for garage - E at stations.', 'info', 3.2);
  }

  startMission(missionId: string): boolean {
    const mission = getMission(missionId);
    if (!mission) {
      this.ctx.toast('Unknown mission dossier.', 'warning', 2);
      return false;
    }
    if (!this.isMissionUnlocked(mission)) {
      const req = mission.unlockRequirement?.description ?? 'Complete the previous operation first.';
      this.ctx.toast(`LOCKED - ${req}`, 'warning', 3);
      return false;
    }
    this.opAudio.unlock().catch(() => undefined);
    const arena = mission.arena;
    const worldSpawn = arenaPoint(arena, arena.playerSpawn);
    const center = copyVec(arena.center);
    const yaw = yawToFace(worldSpawn, { x: center.x, y: worldSpawn.y, z: center.z });
    const spawn: SpawnPose = {
      position: worldSpawn,
      yaw,
      districtId: mission.districtId === 'fortress' ? undefined : mission.districtId,
    };
    this.active = true;
    this.activeMode = 'campaign';
    this.activeRun = 'campaign';
    this.mission = mission;
    this.chapter = getChapter(mission.chapterId);
    this.arena = arena;
    this.closeOperationOverlays();
    this.clearHeldInputs();
    this.resetRunState();
    this.mission = mission;
    this.chapter = getChapter(mission.chapterId);
    this.arena = arena;
    this.setupStyleForMode('campaign');
    this.ctx.input.setCombatMode(true);
    this.maxHealth = 100;
    this.playerHealth = 100;
    this.env.setGarageLevel(this.progression.getMastery().garageLevel, this.progression.getMastery().unlockedUpgrades);
    this.env.prepareArena?.(arena);
    this.enemies.setArena(arena);
    this.destructibles.spawnArenaSet?.(arena);
    this.refreshRuntime(false);
    this.ctx.beginOperationPlay(spawn);
    this.viewmodel.setVisible(this.ctx.getCameraView() === 'first');
    this.ui.setHudVisible?.(true);
    this.hudVisible = true;
    this.waves = mission.waves ?? [];
    this.waveIndex = 0;
    this.waveActive = false;
    this.waveBossSpawned = false;
    this.bossDefeated = false;
    this.waveClearDelay = 0;
    try {
      this.campaign.startMission(mission.id, { playerPosition: worldSpawn });
    } catch {
      try {
        this.campaign.startMission(mission.id);
      } catch {
        /* ignore */
      }
    }
    const chapterLabel = this.chapter ? `CHAPTER ${this.chapter.number}: ${this.chapter.title}` : 'OPERATION KICKFLIP';
    this.drops.start(spawn, this.ctx.physics, this.runtime!.weaponId);
    this.ui.showComicTransition?.(
      mission.codename || mission.title,
      `${chapterLabel} - ${mission.locationName}`,
      1500,
    );
    this.opAudio.playMissionStart?.();
    this.ctx.toast(`${mission.codename}: ${mission.title}`, 'success', 3);
    this.opAudio.setMusicState?.({
      playing: true,
      track: this.currentTrackForMode() as any,
      intensity: 0.65,
      mode: 'campaign',
      bossActive: false,
      overdrive: false,
      menu: false,
    });
    this.progression.setSelectedMode?.('campaign');
    // Spawn the first wave immediately through the campaign runtime.
    this.waves = mission.waves ?? [];
    this.waveIndex = 0;
    this.waveActive = false;
    const firstWave = this.campaign.advanceWave?.();
    if (firstWave) {
      const activeRt = this.campaign.getActive?.();
      this.waveIndex = activeRt?.waveIndex ?? 0;
      this.waveActive = true;
      this.spawnWaveEntries(firstWave, arena);
    }
    return true;
  }

  isMissionUnlocked(mission: MissionDefinition): boolean {
    const req = mission.unlockRequirement;
    if (!req || req.type === 'default') return true;
    const mastery = this.progression.getMastery();
    switch (req.type) {
      case 'mission': return !req.missionId || mastery.missionsCompleted[req.missionId]?.success === true;
      case 'boss': return !req.bossId || mastery.bossesDefeated.includes(req.bossId);
      case 'level': return mastery.skateLevel >= (req.level ?? 1);
      case 'style-rank': return mastery.styleRank >= (req.level ?? 1);
      case 'challenge': return mastery.missionsCompleted[req.challengeId ?? '']?.success === true;
      case 'currency': return mastery.currency >= (req.cost ?? 0);
      default: return true;
    }
  }

  private beginWave(index: number): void {
    if (!this.waves.length) return;
    const clamped = clamp(index, 0, this.waves.length - 1);
    this.waveIndex = clamped;
    this.waveActive = false;
    this.waveBossSpawned = false;
    this.waveClearDelay = 0.85;
    const wave = this.waves[clamped];
    if (!wave) return;
    this.ctx.toast(wave.label ?? `WAVE ${clamped + 1}`, 'warning', 2);
    this.opAudio.playEnemyTelegraph?.('wave');
  }

  private isBossMission(): boolean {
    return this.activeRun === 'campaign' && !!this.mission?.bossId;
  }

  private spawnWaveEntries(wave: WaveDef, arena: ArenaDefinition | null, sandbox = false): void {
    if (!arena) return;
    const anchors = arena.enemySpawns?.length ? arena.enemySpawns : [{ x: 0, y: 0, z: -8 } as Vec3];
    let anchorIdx = 0;
    const playerPos = this.ctx.controller.getState().position;
    const spawnBossNow = (bossId: string): void => {
      try {
        const boss = this.enemies.spawnBoss(bossId, arena);
        if (boss) {
          this.bossDefeated = false;
          this.opAudio.playBossStinger?.(bossId);
        }
      } catch {
        /* ignore */
      }
    };
    // Boss mission: spawn the chapter boss on the final wave (or first wave if only one).
    const isFinalWave = this.isBossMission() && this.waveIndex >= Math.max(0, this.waves.length - 1);
    for (const entry of wave.entries ?? []) {
      const count = clamp(Math.floor(finite(entry.count, 1)), 0, sandbox ? 4 : 12);
      for (let i = 0; i < count; i++) {
        if (entry.archetypeId === 'boss') {
          const bossList = this.isBossMission()
            ? [this.mission?.bossId ?? BOSS_DEFINITIONS[this.waveIndex % BOSS_DEFINITIONS.length].id]
            : [BOSS_DEFINITIONS[(this.waveIndex + i) % BOSS_DEFINITIONS.length].id];
          const bossId = bossList[0];
          if (bossId && !this.bossDefeated) spawnBossNow(bossId);
          continue;
        }
        const rel = anchors[anchorIdx % anchors.length];
        anchorIdx++;
        const pos = {
          x: arena.center.x + rel.x + (i % 3) * 0.8 - 0.8,
          y: arena.floorY + Math.max(0, rel.y ?? 0),
          z: arena.center.z + rel.z + Math.floor(i / 3) * 0.8,
        };
        // Avoid spawning on top of the player.
        if (dist2D(pos, playerPos) < 4) {
          pos.x += pos.x >= playerPos.x ? 4.5 : -4.5;
          pos.z += pos.z >= playerPos.z ? 4.5 : -4.5;
        }
        try {
          this.enemies.spawnEnemy(entry.archetypeId, pos, {});
        } catch {
          /* ignore invalid archetype */
        }
      }
    }
    if (isFinalWave && this.mission?.bossId && !this.bossDefeated && !this.enemies.getBossHud?.()) {
      // Ensure the boss exists even if the wave data did not list a boss entry.
      spawnBossNow(this.mission.bossId);
    }
    this.waveActive = true;
    this.waveBossSpawned = isFinalWave;
  }

  // =========================================================================
  // Campaign/radio/result handling
  // =========================================================================

  private handleCampaignEvent(ev: any): void {
    if (!ev || typeof ev !== 'object') return;
    if (ev.type === 'mission:complete' || ev.type === 'complete') {
      // Completion is driven explicitly in tickRunLogic.
    }
  }

  private handleEnemyEvent(ev: any): void {
    if (!ev || typeof ev !== 'object') return;
    const type = String(ev.type ?? '');
    if (type === 'enemy:spawned' || type === 'spawned') return;
    if (type === 'enemy:telegraph' || type === 'telegraph') {
      this.opAudio.playEnemyTelegraph?.(ev.kind ?? ev.attack ?? 'attack');
      return;
    }
    if (type === 'enemy:attack' || type === 'attack') {
      this.opAudio.playEnemyDefeated?.(false);
      return;
    }
    if (type === 'enemy:damaged' || type === 'damaged') {
      if (ev.damage > 0 && ev.position) {
        this.gore.burst(ev.position, enemyBodyOffset(ev.archetypeId), ev.health <= 0 || ev.crit);
      }
      const zone = ev.hitZone as HitZone | undefined;
      const location = zone ? zoneLabels[zone] + ' ' : '';
      this.hitLabel = ev.health <= 0 ? `${location}KO!` : ev.damage > 0 ? `${location}−${Math.ceil(ev.damage)}` : 'BLOCKED';
      this.hitMarkerTimer = 0.35;
      this.opAudio.playEnemyHit?.(ev.element, ev.crit === true);
      return;
    }
    if (type === 'boss:phase' || type === 'boss:phaseChange' || type === 'phaseChange') {
      this.ctx.toast(`BOSS PHASE - ${ev.phaseName ?? ev.name ?? 'ENRAGED'}`, 'warning', 2.2);
      this.opAudio.playBossStinger?.(ev.bossId);
      this.vfx.spawnComicBurst?.(this.enemyPosition(ev.id) ?? this.ctx.controller.getState().position, 'PHASE SHIFT', '#e5613f');
      return;
    }
    if (type === 'boss:defeated') { return; }
    if (type === 'enemy:defeated' || type === 'defeated' || type === 'bossDefeated') {
      this.onEnemyDefeated(ev);
    }
  }

  private enemyPosition(id?: string): Vec3 | null {
    if (!id) return null;
    const snap = this.enemies.getSnapshots?.().find((e: any) => e.id === id);
    return snap ? copyVec(snap.position) : null;
  }

  private onEnemyDefeated(ev: any): void {
    const archetypeId = String(ev.archetypeId ?? 'goon');
    const bossId: string | undefined = ev.bossId ?? ((ev.isBoss || ev.boss) ? ev.bossId : undefined);
    const position = copyVec(ev.position ?? this.enemyPosition(ev.id) ?? this.ctx.controller.getState().position);
    const score = Math.max(0, finite(ev.score, archetypeId === 'boss' ? 500 : 100));
    const styleReward = Math.max(0, finite(ev.styleReward, archetypeId === 'boss' ? 40 : 8));
    this.style.registerElimination(styleReward);
    this.style.onCombatHit(2);
    this.arcadeScore += Math.round(score * (this.activeRun === 'campaign' ? 1 : 1.5) * (1 + 0.1 * this.comboTrickCount));
    this.comboTrickCount = Math.min(20, this.comboTrickCount + 1);
    this.progression.recordElimination?.();
    this.opAudio.playEnemyDefeated?.(archetypeId === 'boss' || !!bossId);
    this.vfx.spawnEnemyDefeat?.(position, toThreeColor(ev.color, 0xe5613f));
    // Reward shield/lifesteal from wave upgrades.
    if (this.waveUpgrades.lifestealPerKill > 0) this.healPlayer(this.waveUpgrades.lifestealPerKill);
    const boss = bossId ?? ((ev.isBoss || ev.boss) ? ev.bossId : undefined);
    const isBoss = !!boss || ev.isBoss === true || ev.boss === true || archetypeId === 'boss';
    if (isBoss) {
      const actualBoss = boss ?? ev.bossId ?? this.mission?.bossId ?? null;
      this.bossDefeated = true;
      if (actualBoss) {
        try {
          this.campaign.onBossDefeated?.(actualBoss);
        } catch {
          /* ignore */
        }
        this.ctx.toast(`BOSS DEFEATED - ${BOSS_BY_ID[actualBoss]?.name ?? actualBoss}`, 'success', 3.5);
        this.ui.showComicTransition?.('BOSS DEFEATED', BOSS_BY_ID[actualBoss]?.defeatLine ?? 'DEMOCRACY PREVAILS', 1800);
        this.opAudio.playBossDefeated?.();
        this.vfx.spawnFireworks?.(position);
      }
    }
    try {
      this.campaign.onEnemyDefeated?.({
        archetypeId: archetypeId as never,
        bossId: boss,
        score,
        position,
      } as any);
    } catch {
      /* ignore */
    }
    this.spawnObjectiveBeacons();
  }

  private damagePlayer(amount: number, from: Vec3 | null, sourceId?: string): void {
    if (!this.active || !this.isOperationMode()) return;
    if (this.invincible || this.activeMode === 'sandbox' && this.progression.getMastery().sandboxSettings.invincible) return;
    const dmg = Math.max(0, finite(amount, 0));
    if (dmg <= 0) return;
    let remaining = dmg;
    if (this.shield > 0) {
      const absorbed = Math.min(this.shield, remaining);
      this.shield -= absorbed;
      remaining -= absorbed;
      this.vfx.spawnImpact?.(this.ctx.controller.getState().position, 0x4cc9f0, 1.2);
    }
    this.cameraShakeImpulse = Math.min(1, this.cameraShakeImpulse + 0.55);
    if (remaining > 0) {
      this.playerHealth = Math.max(0, this.playerHealth - remaining);
      this.opAudio.playPlayerHit?.();
      this.ctx.playCue('bump', 0.8);
      this.vfx.spawnImpact?.(this.ctx.controller.getState().position, 0xd94a3a, 0.8);
    }
    this.lastDamageTime = this.simClock;
    if (this.playerHealth <= 0) {
      this.handlePlayerDefeated(sourceId ?? 'enemy');
    }
  }

  private healPlayer(amount: number): void {
    this.playerHealth = Math.min(this.maxHealth, this.playerHealth + Math.max(0, amount));
  }

  private handlePlayerDefeated(source: string): void {
    if (this.invincible || this.pendingResult) return;
    if (this.activeRun === 'campaign') {
      const mission = this.mission;
      if (mission) {
        let result: MissionResult | null = null;
        try {
          result = this.campaign.complete?.(false) ?? null;
        } catch {
          result = null;
        }
        if (!result) result = this.buildResult(false);
        this.finishMission(result);
        void source;
      }
    } else if (this.activeRun === 'last-board-standing' || this.activeRun === 'trick-or-die' || this.activeRun === 'freedom-run') {
      const result = this.buildResult(false);
      this.finishMission(result);
    } else if (this.activeRun === 'sandbox') {
      // Sandbox: quick respawn at spawn, no fail screen.
      this.playerHealth = this.maxHealth;
      this.shield = 0;
      this.ctx.toast('SANDBOX - RESPAWNED. Physics forgives.', 'info', 2);
      this.teleportToArenaSpawn();
    }
  }

  private teleportToArenaSpawn(): void {
    const arena = this.arena;
    if (!arena) return;
    const local = arena.playerSpawn;
    const world = arenaPoint(arena, local);
    const yaw = yawToFace(world, arena.center);
    this.ctx.beginOperationPlay({ position: world, yaw, districtId: arena.districtId === 'fortress' ? undefined : arena.districtId });
    this.opAudio.setMusicState?.({
      playing: true,
      track: this.currentTrackForMode() as any,
      intensity: 0.6,
      mode: this.activeMode,
      bossActive: !!this.enemies.getBossHud?.(),
      overdrive: this.style.isActive('freedom-overdrive'),
      menu: false,
    });
  }

  private currentTrackForMode(): string {
    if (this.activeRun === 'campaign' && this.mission?.musicTrack) {
      const valid = ['skate-punk', 'hardcore', 'breakbeat', 'industrial-rock', 'alternative-metal', 'hip-hop'];
      if (valid.includes(this.mission.musicTrack)) return this.mission.musicTrack;
      const chapterTracks: Record<string, string> = {
        ch1: 'skate-punk', ch2: 'industrial-rock', ch3: 'breakbeat', ch4: 'alternative-metal', ch5: 'hardcore',
      };
      return chapterTracks[this.mission.chapterId] ?? 'skate-punk';
    }
    switch (this.activeRun) {
      case 'freedom-run': return 'skate-punk';
      case 'last-board-standing': return 'industrial-rock';
      case 'trick-or-die': return 'hardcore';
      case 'sandbox': return 'hip-hop';
      default: return 'skate-punk';
    }
  }

  private buildResult(success: boolean): MissionResult {
    const mastery = this.progression.getMastery();
    const mission = this.mission;
    let camHud: any = null;
    try {
      camHud = this.campaign.getHudState?.();
    } catch {
      camHud = null;
    }
    const objectives = camHud?.objectives ?? [];
    const optionalTotal = mission?.optionalObjectives?.length ?? 0;
    const optionalCompleted = objectives.filter((o: any) => o.optional && o.completed).length;
    const timeSeconds = Math.max(0, finite(camHud?.timeSeconds, this.simClock));
    const score = Math.round(Math.max(this.arcadeScore, finite(camHud?.score, 0)));
    const missionId = mission?.id ?? (this.activeRun === 'freedom-run' ? 'freedom-run' : this.activeRun === 'last-board-standing' ? 'last-board-standing' : this.activeRun === 'trick-or-die' ? 'trick-or-die' : 'sandbox');
    let rating: MissionResult['rating'] = success ? 'B' : 'C';
    if (success) {
      if (optionalCompleted >= optionalTotal && optionalTotal > 0 && timeSeconds < 300) rating = 'S';
      else if (optionalCompleted > 0 || score > 1500) rating = 'A';
      else rating = 'B';
    }
    const baseRewards = mission?.rewards ?? {
      xp: this.activeRun === 'freedom-run' ? 120 + Math.floor(this.arcadeScore / 50) : 150,
      currency: this.activeRun === 'freedom-run' ? 40 + Math.floor(this.arcadeScore / 150) : 60,
      unlocks: [],
      ratingBonus: { s: 80, a: 50, b: 20 },
    };
    const bonus = baseRewards.ratingBonus?.[rating.toLowerCase() as 's' | 'a' | 'b'] ?? 0;
    const rewards = {
      xp: Math.round((baseRewards.xp + (success ? bonus : 0)) * (success ? 1 : 0.25)),
      currency: Math.round((baseRewards.currency + (success ? bonus : 0)) * (success ? 1 : 0.25)),
      unlocks: success ? [...(baseRewards.unlocks ?? [])] : [],
      ratingBonus: baseRewards.ratingBonus,
    };
    const secretFound = mastery.collectedSecrets.includes(mission?.secret?.id ?? '') || (camHud?.secretFound === true);
    void missionId;
    return {
      missionId,
      success,
      rating,
      score,
      timeSeconds,
      enemiesDefeated: mastery.totalEliminations,
      tricksLanded: this.comboTrickCount,
      optionalCompleted,
      optionalTotal,
      rewards,
      newUnlocks: [],
      secretFound,
    };
  }

  private finishMission(result: MissionResult): void {
    this.pendingResult = result;
    const prevMastery = this.progression.getMastery();
    const prevOwned = new Set<string>([...(prevMastery.ownedWeapons ?? []), ...(prevMastery.ownedComponents ?? [])]);
    const isCampaign = this.activeRun === 'campaign' && !!this.mission;
    let newUnlocks: string[] = [];
    if (isCampaign && this.mission) {
      try {
        const record = this.progression.recordMissionResult(result, {
          weaponIds: this.runtime ? [this.runtime.weaponId] : [],
          defeatedBossId: this.bossDefeated ? this.mission.bossId : undefined,
        }) as any;
        newUnlocks = Array.isArray(record?.newUnlocks) ? [...record.newUnlocks] : [];
        if (result.secretFound && this.mission.secret) {
          this.progression.recordSecret?.(this.mission.secret.id);
        }
      } catch (err) {
        console.warn('[operation] mission progression failed', err);
      }
    } else {
      try {
        this.progression.addCurrency?.(result.rewards.currency);
        this.progression.addXp?.(result.rewards.xp, 'arcade');
      } catch {
        /* ignore */
      }
    }
    this.progression.syncUnlockedCatalog?.(WEAPON_DEFINITIONS, COMPONENT_DEFINITIONS);
    const mastered = this.progression.getMastery();
    const nowOwned = new Set<string>([...(mastered.ownedWeapons ?? []), ...(mastered.ownedComponents ?? [])]);
    const unlockedNow = new Set<string>(newUnlocks.filter((id) => !prevOwned.has(id) && nowOwned.has(id)));
    for (const id of result.rewards.unlocks ?? []) {
      if (!prevOwned.has(id) && nowOwned.has(id)) unlockedNow.add(id);
    }
    result.newUnlocks = [...unlockedNow];
    this.saveAll();
    this.progression.setSelectedMode?.(this.activeMode);
    if (result.success) this.opAudio.playMissionComplete?.(result.rating);
    else this.opAudio.playMissionFail?.();
    this.arcadeScore = Math.round(result.score);
    this.ui.updateProgression?.(this.getProgressionView());
    this.viewmodel.setVisible(false);
    const missionId = this.mission?.id ?? null;
    const nextMission = this.findNextMission(missionId);
    this.resultHandlers = {
      onContinue: () => {
        this.pendingResult = null;
        this.ui.hideOverlays?.();
        this.deactivate();
        this.ctx.returnToTitle();
      },
      onRetry: () => {
        this.pendingResult = null;
        this.ui.hideOverlays?.();
        if (isCampaign && missionId) {
          this.startMission(missionId);
        } else if (this.activeRun) {
          this.beginArcadeRun(this.activeRun);
        }
      },
      onNextMission: nextMission
        ? () => {
            this.pendingResult = null;
            this.ui.hideOverlays?.();
            this.startMission(nextMission);
          }
        : undefined,
    };
    this.ui.showMissionResult?.(result, this.resultHandlers as any);
    this.clearHeldInputs();
    this.ctx.exitPointerLock();
  }

  private findNextMission(currentId: string | null): string | null {
    if (!currentId) return null;
    const idx = MISSIONS.findIndex((m) => m.id === currentId);
    if (idx < 0) return null;
    const next = MISSIONS[idx + 1];
    return next && this.isMissionUnlocked(next) ? next.id : null;
  }

  private receiveMissionResult(result: MissionResult): void {
    void result;
  }

  // =========================================================================
  // Garage / stations
  // =========================================================================

  private teleportToGarage(): void {
    const wasFinished = this.pendingResult !== null || !this.active || this.activeMode === 'free';
    this.pendingResult = null;
    this.pendingUpgrades = null;
    this.closeOperationOverlays();
    if (wasFinished) {
      // From a result screen / title: enter garage-friendly sandbox with all gear unlocked.
      this.beginArcadeRun('sandbox');
    } else {
      try {
        this.ui.setHudVisible?.(true);
      } catch { /* ignore */ }
      this.hudVisible = true;
    }
    const yaw = Math.PI;
    this.ctx.beginOperationPlay({
      position: { x: GARAGE_CENTER.x, y: 0, z: GARAGE_CENTER.z - 5.5 },
      yaw,
      districtId: 'plaza',
    });
    this.viewmodel.setVisible(this.ctx.getCameraView() === 'first');
    this.ctx.toast('HOME BASE - roll into the garage - E to interact', 'info', 2.6);
  }

  private purchaseGarageUpgrade(id: string): void {
    const ok = this.progression.purchaseGarageUpgrade?.(id) ?? false;
    if (!ok) {
      const def = this.progression.getGarageUpgrades?.().find((u) => u.id === id);
      this.ctx.toast(def ? `Need Lv ${def.requiresLevel} and $${def.cost}. Win missions, hero.` : 'Upgrade unavailable.', 'warning', 2.4);
      return;
    }
    const mastery = this.progression.getMastery();
    this.env.setGarageLevel(mastery.garageLevel, mastery.unlockedUpgrades);
    this.opAudio.playUpgrade?.();
    this.ctx.toast(`GARAGE UPGRADED - ${id.replace(/-/g, ' ')}`, 'success', 2.4);
    this.ui.updateProgression?.(this.getProgressionView());
    this.saveAll();
  }

  private handleStationInteract(station: ReturnType<typeof findNearbyGarageStation>): void {
    if (!station) return;
    this.opAudio.playWorkbenchClick?.('click');
    switch (station.id) {
      case 'workbench':
        this.openWorkbench();
        return;
      case 'mission-map':
        this.openCampaignMap();
        return;
      case 'music-player':
        this.ctx.cycleMusicTrack();
        return;
      case 'television':
        if (this.ctx.startReplay()) {
          this.ui.setHudVisible?.(false);
          this.viewmodel.setVisible(false);
        }
        return;
      case 'mirror':
      case 'deck-bench':
        this.ctx.openUiScreen('customize');
        return;
      case 'practice':
        this.ctx.toast('PRACTICE LINE - dropped a session marker. Send it.', 'info', 2.2);
        return;
      case 'arcade':
        this.opAudio.playGuitarStinger?.(2);
        this.ui.showComicTransition?.('ARCADE HIGH SCORE', '1984 - STILL UNDEFEATED', 1300);
        return;
      case 'trophy-shelf':
      case 'display-wall':
      default:
        this.openGarage();
        return;
    }
  }

  // =========================================================================
  // Fixed-step gameplay
  // =========================================================================

  stepFixed(dt: number, player: Readonly<PlayerState>, board: Readonly<BoardState>, input: InputSnapshot): void {
    if (!this.active || this.activeMode === 'free' || this.disposed) return;
    if (this.ctx.getFlow() !== 'playing') return;
    this.simClock += dt;
    const arena = this.arena;
    const mods = this.style.getModifiers();
    const frame = this.consumeInput();
    this.shotPulse = Math.max(0, this.shotPulse - dt / 0.18);
    if (player.mode !== 'bail') {
      const drop = this.drops.step(dt, player.position, this.runtime!.weaponId);
      if (drop) this.collectDrop(drop, player.position);
    }
    const inCampaign = this.activeRun === 'campaign';
    const bossActive = !!this.enemies.getBossHud?.();

    // --- Abilities ----------------------------------------------------------
    if (frame.abilityPressed) this.triggerAbility(frame.abilityPressed);

    // --- Style tick + events ------------------------------------------------
    const moving = player.speed > 1.2 || player.mode === 'air' || player.mode === 'grind' || player.mode === 'manual';
    this.style.tick(dt, {
      moving,
      speed: player.speed,
      trickTimeScale: this.getTimeScale(),
      gameTimeScale: this.getTimeScale(),
    });
    if (player.mode === 'grind') this.style.onGrindTick(dt, true);
    if (player.mode === 'manual') this.style.onManualActive(dt, true);
    this.handleStyleEvents();

    if (this.comboAnnounceTimer > 0) this.comboAnnounceTimer = Math.max(0, this.comboAnnounceTimer - dt);
    if (this.hitMarkerTimer > 0) this.hitMarkerTimer = Math.max(0, this.hitMarkerTimer - dt);
    if (this.radioLine) {
      this.radioLine.remaining -= dt;
      if (this.radioLine.remaining <= 0) this.radioLine = null;
    }

    // --- Camera aim + combat ------------------------------------------------
    const origin = this.tmpV.set(player.position.x, player.position.y + 1.55, player.position.z);
    const enemyPort = this.makeEnemyPort();
    const camera = this.ctx.camera;
    const aimDir = camera.getWorldDirection(this.freeCameraDir);
    const selection = reticleTarget(camera.position, aimDir, enemyPort.getAliveEnemies(), frame.aimHeld);
    if (selection) aimDir.copy(selection).sub(origin).normalize();
    let combatResult: any = null;
    // Keep a quick tap just before a semi-auto cooldown ends. Never replay a
    // press across a reload, swap or charge release.
    this.queuedTap = Math.max(0, this.queuedTap - dt);
    if (frame.firePressed && this.runtime?.stats.fireMode === 'semi') this.queuedTap = 0.11;
    if (frame.reloadPressed || frame.cycleWeapon) this.queuedTap = 0;
    try {
      combatResult = this.combat.step(dt, {
        fireHeld: frame.fireHeld,
        firePressed: frame.firePressed || this.queuedTap > 0,
        reloadPressed: frame.reloadPressed,
        cycleWeapon: frame.cycleWeapon,
      }, {
        player,
        origin: { x: origin.x, y: origin.y, z: origin.z },
        aimDir: { x: aimDir.x, y: aimDir.y, z: aimDir.z },
        timeScale: mods.timeScale,
        enemies: enemyPort,
      });
    } catch (err) {
      console.error('[Operation] Combat update failed', err);
    }
    if (combatResult?.shotsFired || combatResult?.reloading || combatResult?.dryFire) this.queuedTap = 0;
    if (combatResult?.reloadStarted) this.opAudio.playReload?.(this.runtime?.weapon.audioProfile);
    if (combatResult?.dryFire) this.opAudio.playDryFire?.();
    // Keep the active runtime in sync when combat cycles/equips weapons.
    const currentLoadout = this.combat.getLoadout();
    if (currentLoadout && currentLoadout.weaponId !== this.runtime?.weaponId) {
      this.showWeapon(currentLoadout);
      this.opAudio.playWeaponSwitch();
      if (!this.collected.has(currentLoadout.weaponId) && this.activeMode !== 'sandbox') {
        this.loadoutState.activeWeaponId = currentLoadout.weaponId;
        saveOperationLoadout(this.loadoutState, safeStorage());
      }
    }
    // Destructible scenery hit by weapon fire.
    if (combatResult?.shotsFired && this.runtime) {
      this.damageDestructibleAlongAim(player, origin, aimDir, dt);
    }

    // --- Enemies ------------------------------------------------------------
    try {
      this.enemies.update(dt, {
        playerPosition: { x: player.position.x, y: player.position.y, z: player.position.z },
        playerVelocity: { x: player.velocity.x, y: player.velocity.y, z: player.velocity.z },
        playerYaw: player.yaw,
        playerMode: player.mode,
        timeScale: 1,
        bulletTime: mods.bulletTime,
      });
    } catch {
      /* ignore */
    }

    // --- Campaign objectives / waves ----------------------------------------
    if (inCampaign && this.mission) {
      try {
        this.campaign.update(dt);
        this.campaign.updatePlayerPosition?.(player.position);
      } catch {
        /* ignore */
      }
      this.updateCampaignWaves(dt);
    } else if (this.activeRun === 'freedom-run') {
      this.updateFreedomRun(dt, player);
    } else if (this.activeRun === 'last-board-standing' || this.activeRun === 'trick-or-die') {
      this.updateSurvivalWaves(dt);
    } else if (this.activeRun === 'sandbox') {
      this.updateSandbox(dt);
    }

    // --- Player health regen / cooldown / radio timing ----------------------
    if (this.simClock - this.lastDamageTime > 5 && this.playerHealth < this.maxHealth) {
      this.playerHealth = Math.min(this.maxHealth, this.playerHealth + 6 * dt);
    }
    if (this.playerHealth <= 0 && !this.pendingResult) this.handlePlayerDefeated('enemy');

    // --- Garage hub stations & proximity ------------------------------------
    this.nearStation = this.active ? findNearbyGarageStation(player.position, this.stations, 1.2) : null;
    this.inGarage = isInsideGarage(player.position);
    if (frame.interactPressed && this.nearStation) {
      this.handleStationInteract(this.nearStation);
    }
    if (frame.interactPressed && !this.nearStation && this.inGarage) {
      this.openGarage();
    }

    // --- Viewmodel / audio triggers ------------------------------------------
    if (combatResult?.shotsFired) {
      this.shotPulse = 1;
      this.viewmodel.triggerFire(1);
    }
    if (combatResult?.reloadStarted) this.viewmodel.triggerReload();
    if (frame.inspectPressed) this.viewmodel.triggerInspect?.();

    // --- Objective beacons visibility ---------------------------------------
    this.updateBeaconPulse(dt);

    // --- Debug mission completion shortcut for tests ------------------------
    void input;
    void board;
    void arena;
    void bossActive;
  }

  private makeEnemyPort(): EnemyPort {
    const targets: EnemyTarget[] = [];
    for (const e of this.enemies.getSnapshots()) {
      if (!e.alive) continue;
      targets.push({
        id: e.id, alive: true, isBoss: e.isBoss, velocity: e.velocity,
        position: { ...e.position, y: e.position.y + enemyBodyOffset(e.archetypeId, e.bossId) },
        hitZones: bodyZones(e), radius: enemyRadiusFor(e.archetypeId, e.bossId),
      });
    }
    return {
      getAliveEnemies: () => targets,
      damageEnemy: (id: string, amount: number, opts?: any) => {
        try {
          const res = this.enemies.takeDamage(id, amount, {
            element: opts?.element,
            hitZone: opts?.hitZone,
            crit: opts?.crit,
            splash: opts?.splash,
            fromPosition: opts?.fromPosition ?? { x: this.ctx.camera.position.x, y: this.ctx.camera.position.y, z: this.ctx.camera.position.z },
          });
          if (res?.killed) {
            const enemy = targets.find(t => t.id === id);
            if (enemy) enemy.alive = false;
          }
          return res ?? null;
        } catch {
          return null;
        }
      },
    };
  }

  private handleCombatVfx(ev: any): void {
    if (!ev || typeof ev !== 'object') return;
    if (ev.type === 'muzzle' || ev.type === 'explosion') {
      this.cameraShakeImpulse = Math.min(1, this.cameraShakeImpulse + (ev.type === 'explosion' ? 0.6 : 0.14));
    }
    try {
      this.vfx.handleCombatEvent?.(ev);
    } catch {
      /* ignore */
    }
    if (ev.type === 'explosion' && ev.position) {
      const radius = Math.max(1, finite(ev.radius, 2.8));
      const res = this.destructibles.damageAt?.(ev.position, radius, Math.max(40, finite(ev.damage, 60)));
      if (res && res.destroyed?.length) {
        this.arcadeScore += res.score ?? 0;
        this.style.addEnergy(4 * res.destroyed.length, 'destruction');
      }
    }
    if (ev.type === 'impact' && ev.position) {
      // minor chance to punch through destructibles handled elsewhere
    }
  }

  private damageDestructibleAlongAim(player: Readonly<PlayerState>, origin: THREE.Vector3, aimDir: THREE.Vector3, dt: number): void {
    if (!this.runtime) return;
    const stat = this.runtime.stats;
    const range = Math.max(8, stat.range || 24);
    const hits = this.destructibles.getSnapshots?.() ?? [];
    if (!hits.length) return;
    let bestId: string | null = null;
    let bestAlong = Infinity;
    for (const d of hits) {
      if (!d.alive) continue;
      const dx = d.position.x - origin.x;
      const dy = d.position.y + 0.5 - origin.y;
      const dz = d.position.z - origin.z;
      const along = dx * aimDir.x + dy * aimDir.y + dz * aimDir.z;
      if (along < 0.5 || along > range) continue;
      const px = origin.x + aimDir.x * along;
      const py = origin.y + aimDir.y * along;
      const pz = origin.z + aimDir.z * along;
      const lateral = Math.hypot(d.position.x - px, d.position.y + 0.5 - py, d.position.z - pz);
      if (lateral <= 1.15 + 0.3 && along < bestAlong) {
        bestAlong = along;
        bestId = d.id;
      }
    }
    if (!bestId) return;
    // Rate-limit destructible damage so automatic fire doesn't delete it in one tick.
    const rate = Math.max(0.08, stat.fireInterval || 0.2);
    const key = `destructible:${bestId}`;
    if (this.destructibleCooldowns.get(key) ?? 0 > 0) return;
    this.destructibleCooldowns.set(key, rate);
    const hit = this.destructibles.hit?.(bestId, Math.max(8, stat.damage * 0.55));
    if (hit?.destroyed) {
      this.arcadeScore += hit.score ?? 0;
      this.style.addEnergy(3, 'destruction');
      this.vfx.spawnImpact?.(hit.snapshot?.position ?? origin, 0xf2b33d, 1.2);
      this.opAudio.playEnemyHit?.('physical', false);
    }
    void player;
    void dt;
  }

  private destructibleCooldowns = new Map<string, number>();

  private handleStyleEvents(): void {
    const evs = this.style.drainEvents();
    if (!evs.length) return;
    for (const ev of evs) {
      switch (ev.type) {
        case 'weapon-charge': {
          this.chargeWeaponFromStyle(ev.amount);
          break;
        }
        case 'shield': {
          const maxShield = 100 + this.waveUpgrades.shieldAdd;
          this.shield = Math.min(maxShield, this.shield + ev.amount);
          this.vfx.spawnAbilityBurst?.('eagle-vision', this.ctx.controller.getState().position);
          break;
        }
        case 'ability': {
          if (ev.active) {
            this.opAudio.playAbility?.(ev.id);
          } else {
            this.opAudio.playAbilityEnd?.(ev.id);
            if (ev.id === 'eagle-vision') this.clearBeacons();
          }
          break;
        }
        case 'slow-mo-pulse': {
          this.ctx.toast('TIMELINE DISTORTER - SLO-MO', 'info', 1.4);
          this.opAudio.playAbility?.('bullet-time');
          break;
        }
        case 'combo-guard': {
          this.ctx.toast(`COMBO GUARD - ${ev.chargesLeft} charge${ev.chargesLeft === 1 ? '' : 's'} left`, 'success', 1.6);
          break;
        }
        case 'ability-extended': {
          this.ctx.toast('POWER-UP EXTENDED', 'info', 1.2);
          break;
        }
        default:
          break;
      }
    }
  }

  private chargeWeaponFromStyle(amount: number): void {
    const combat = this.combat as any;
    if (typeof combat.addCharge === 'function') {
      combat.addCharge(amount);
    } else if (typeof combat.chargeWeapon === 'function') {
      combat.chargeWeapon(amount);
    } else if (this.runtime) {
      // Fallback: build a temporary bonus effect not available; grant matching
      // Style Energy so trick amplifiers still have gameplay value.
      this.style.addEnergy(Math.min(6, amount * 0.08), 'weapon-charge');
    }
    this.ctx.toast('WEAPON CHARGED', 'info', 1.1);
    this.opAudio.playUpgrade?.();
  }

  // =========================================================================
  // Mode-specific fixed updates
  // =========================================================================

  private updateCampaignWaves(dt: number): void {
    void dt;
    const mission = this.mission;
    if (!mission || this.pendingResult) return;
    const alive = this.enemies.getAliveCount?.() ?? 0;
    try {
      // Sync live count; CampaignSystem auto-clears the wave when spawned enemies hit 0.
      this.campaign.syncWaves?.(alive);
      const nextWave = this.campaign.advanceWave?.();
      if (nextWave) {
        const activeRt = this.campaign.getActive?.();
        this.waveIndex = activeRt?.waveIndex ?? this.waveIndex;
        this.waveActive = true;
        this.spawnWaveEntries(nextWave, this.arena);
      } else {
        const activeRt = this.campaign.getActive?.();
        if (activeRt) this.waveIndex = activeRt.waveIndex;
        const currentWave = this.campaign.getCurrentWave?.();
        this.waveActive = !!currentWave;
      }
    } catch {
      /* ignore campaign edge cases */
    }
    this.checkMissionComplete();
  }

  private checkMissionComplete(): void {
    const mission = this.mission;
    if (!mission || this.pendingResult) return;
    let ready = false;
    try {
      ready = this.campaign.isReadyToComplete?.() === true || this.campaign.canComplete?.() === true;
    } catch {
      ready = false;
    }
    if (!ready) return;
    let result: MissionResult | null = null;
    try {
      const healthFactor = clamp(this.playerHealth / Math.max(1, this.maxHealth), 0, 1);
      result = this.campaign.complete?.({ healthFactor }) ?? this.campaign.complete?.(true) ?? null;
    } catch {
      result = null;
    }
    if (!result) result = this.buildResult(true);
    result.score = Math.round(Math.max(result.score, this.arcadeScore));
    this.finishMission(result);
  }

  private updateSurvivalWaves(dt: number): void {
    if (this.pendingResult || this.pendingUpgrades !== null) return;
    const alive = this.enemies.getAliveCount?.() ?? 0;
    if (!this.waveActive) {
      // Spawn the pending wave after a short breather between waves.
      this.waveClearDelay -= dt;
      if (this.waveClearDelay <= 0) {
        const wave = this.waves[this.waveIndex];
        if (wave) {
          this.spawnWaveEntries(wave, this.arena);
          this.waveActive = true;
        }
      }
      return;
    }
    if (alive === 0) {
      if (this.waveClearDelay <= 0) this.waveClearDelay = 0.7;
      this.waveClearDelay -= dt;
      if (this.waveClearDelay <= 0) {
        this.waveActive = false;
        const finished = this.waveIndex >= this.waves.length - 1;
        if (finished) {
          const result = this.buildResult(true);
          this.finishMission(result);
          return;
        }
        // Offer upgrade choices (Last Board Standing / Trick or Die).
        const wave = this.waves[this.waveIndex];
        const owned = this.upgradeStacks;
        let choices: string[] = wave?.upgradeChoices ?? [];
        if (!choices.length) {
          choices = getWaveUpgradeChoices(3, 0x5eed + this.waveIndex * 17, { owned }).map((u) => u.id);
        }
        this.pendingUpgrades = choices;
        this.pendingUpgradeHandler = (id: string) => {
          this.pickWaveUpgrade(id);
        };
        this.ui.showUpgradeChoices?.(choices, (id: string) => this.pickWaveUpgrade(id));
        this.clearHeldInputs();
        this.ctx.exitPointerLock();
      }
    }
  }

  private pickWaveUpgrade(id: string): void {
    if (this.pendingUpgrades === null) return;
    const def = getWaveUpgradeDefinition(id);
    if (!def) return;
    const have = this.upgradeStacks[id] ?? 0;
    const nextStacks = Math.min(def.stacks, have + 1);
    this.upgradeStacks[id] = nextStacks;
    this.waveUpgrades = applyWaveUpgrade(this.waveUpgrades, id, 1);
    this.maxHealth = 100 + this.waveUpgrades.maxHealthAdd;
    this.playerHealth = Math.min(this.maxHealth, this.playerHealth + 25);
    this.shield += this.waveUpgrades.shieldAdd > 0 ? 25 : 0;
    this.refreshRuntime(false);
    this.opAudio.playUpgrade?.();
    this.ctx.toast(`${def.name.toUpperCase()} - ${def.description}`, 'success', 2.4);
    this.pendingUpgrades = null;
    this.pendingUpgradeHandler = null;
    this.ui.hideOverlays?.();
    this.waveIndex++;
    this.beginWave(this.waveIndex);
    this.handleOverlayClosed();
  }

  private updateSandbox(dt: number): void {
    this.invincible = this.progression.getMastery().sandboxSettings.invincible === true;
    const alive = this.enemies.getAliveCount?.() ?? 0;
    const density = clamp(finite(this.progression.getMastery().sandboxSettings.enemyDensity, 1), 0.25, 2.5);
    const target = Math.round(3 * density);
    if (alive < target) {
      this.waveClearDelay -= dt;
      if (this.waveClearDelay <= 0) {
        this.waveClearDelay = 2.2;
        const roster = ['goon', 'enforcer', 'drone', 'shield_robot', 'rival_skater', 'rollerblade', 'jetpack'] as const;
        const pick = roster[Math.floor(this.simClock * 7 + this.enemies.getAliveCount() * 3) % roster.length];
        this.spawnWaveEntries({ id: 'sandbox-respawn', label: 'Sandbox', entries: [{ archetypeId: pick, count: 1 }] }, this.arena, true);
      }
    }
  }

  // =========================================================================
  // Freedom Run (procedural endless course)
  // =========================================================================

  private ensureFreedomRunCourse(): FreedomRunCourse {
    if (!this.freedomRunCourse) {
      this.freedomRunCourse = new FreedomRunCourse(this.ctx.scene);
    }
    try {
      this.freedomRunCourse.ensureBuilt(this.ctx.physics);
    } catch (err) {
      console.warn('[operation] freedom run course collider setup failed', err);
    }
    return this.freedomRunCourse;
  }

  private startFreedomRun(): void {
    const course = this.ensureFreedomRunCourse();
    this.freedomLap = 1;
    this.freedomLapGates = 0;
    this.freedomLapReady = true;
    this.pendingFreedomLap = false;
    this.arcadeScore = 0;
    this.arcadeCombo = 1;
    course.setVisible(true);
    if (!course.getGates().length) {
      this.freedomSeed = (Date.now() >>> 0) || 0x0f7eed;
      course.configureLap(this.freedomSeed, clamp(0.15 + this.difficultyForMode() * 0.35, 0, 1));
    }
    // Pure downhill score attack: remove ground arena attackers/dressing.
    try {
      this.enemies.clear();
      this.destructibles.clear();
    } catch {
      /* ignore */
    }
    const meta = OPERATION_MODES.find((m) => m.id === 'freedom-run');
    this.ui.showComicTransition?.('FREEDOM RUN', meta?.tagline ?? 'SKYWAY DESCENT - ENDLESS DOWNHILL', 1500);
    this.opAudio.playMissionStart?.();
    this.ctx.toast('FREEDOM RUN - carve the skyway gates. Gates are optional; reach the bottom finish to launch the next lap.', 'info', 3.2);
  }

  private updateFreedomRun(dt: number, player: Readonly<PlayerState>): void {
    void dt;
    const course = this.freedomRunCourse;
    if (!course) return;
    // Collect every untaken gate the rider passes through.
    for (const gate of course.getGates()) {
      if (gate.collected) continue;
      const dx = player.position.x - gate.position.x;
      const dz = player.position.z - gate.position.z;
      const horizontal = Math.hypot(dx, dz);
      const vertical = Math.abs(player.position.y + 1.0 - gate.position.y);
      if (horizontal <= 3.3 && vertical <= 3.0) {
        course.markCollected(gate);
        const base =
          gate.kind === 'boost' ? 250 :
          gate.kind === 'gap' || gate.kind === 'hazard' ? 180 :
          gate.kind === 'rail' ? 150 :
          gate.kind === 'ramp' ? 130 : 100;
        this.arcadeCombo = Math.min(25, this.arcadeCombo + 0.12);
        const pts = Math.round(base * this.arcadeCombo * (1 + this.style.getState().multiplier * 0.12));
        this.arcadeScore += pts;
        this.freedomLapGates += 1;
        this.style.addEnergy(gate.kind === 'boost' ? 16 : 9, 'freedom-gate');
        this.style.onCombatHit(2);
        this.opAudio.playPickup?.(gate.kind === 'boost' ? 'legendary' : 'rare');
        this.vfx.spawnPickup?.(
          gate.position,
          toThreeColor(gate.kind === 'boost' ? '#39d98a' : gate.kind === 'gap' || gate.kind === 'hazard' ? '#e5613f' : '#f2b33d'),
        );
        if (this.freedomLapGates <= 3 || gate.kind === 'boost') {
          this.ctx.toast(`GATE +${pts} - x${this.arcadeCombo.toFixed(2)} - ${gate.kind.toUpperCase()}`, 'success', 1.3);
        }
      }
    }
    // Finish line near the bottom of the descending ring.
    if (this.freedomLapReady) {
      const end = course.getEndPoint();
      const endXZ = Math.hypot(player.position.x - end.x, player.position.z - end.z);
      const endDY = player.position.y - end.y;
      if (endXZ <= 6.0 && endDY >= -4.0 && endDY <= 4.5) {
        this.freedomLapReady = false;
        this.pendingFreedomLap = true;
      }
    }
  }

  private completeFreedomLap(): void {
    const course = this.freedomRunCourse;
    if (!course) return;
    this.freedomLap += 1;
    const lapBonus = Math.round(500 * (this.freedomLap - 1) * Math.max(1, this.arcadeCombo));
    this.arcadeScore += lapBonus;
    this.freedomLapGates = 0;
    this.freedomSeed = (this.freedomSeed + this.freedomLap * 7919 + 104729) >>> 0;
    const difficulty = clamp(this.difficultyForMode() * 0.5 + Math.min(0.55, (this.freedomLap - 1) * 0.11), 0, 1);
    course.configureLap(this.freedomSeed, difficulty);
    course.setVisible(true);
    const start = course.getStartPose();
    this.drops.start(start, this.ctx.physics, this.runtime!.weaponId, course.getGates());
    this.arcadeCombo = Math.min(25, this.arcadeCombo + 0.25);
    this.style.addEnergy(25, 'freedom-lap');
    this.ctx.beginOperationPlay({
      position: { x: start.position.x, y: start.position.y, z: start.position.z },
      yaw: start.yaw,
    });
    this.viewmodel.setVisible(this.ctx.getCameraView() === 'first');
    this.ui.setHudVisible?.(true);
    this.hudVisible = true;
    this.freedomLapReady = true;
    this.opAudio.playGuitarStinger?.(1);
    this.opAudio.playMissionComplete?.('A');
    this.ui.showComicTransition?.(`LAP ${this.freedomLap}`, `SKYWAY DESCENT - +${lapBonus} BONUS - DIFFICULTY UP`, 1300);
    this.ctx.toast(`LAP ${this.freedomLap} - +${lapBonus} bonus. Gates re-rolled; difficulty up.`, 'success', 2.8);
    this.clearHeldInputs();
    this.ctx.requestPointerLock();
  }

  // =========================================================================
  // Objective beacons
  // =========================================================================

  private clearBeacons(): void {
    for (const m of this.beaconMeshes.values()) {
      this.beaconGroup.remove(m);
      m.geometry?.dispose?.();
      const mat = m.material as THREE.Material | undefined;
      mat?.dispose?.();
    }
    this.beaconMeshes.clear();
  }

  private updateBeaconPulse(dt: number): void {
    void dt;
    for (const m of this.beaconMeshes.values()) {
      m.rotation.y += 0.02;
    }
  }

  private spawnObjectiveBeacons(): void {
    this.clearBeacons();
    const show = this.style.getModifiers().eagleVision || this.activeRun === 'campaign';
    if (!show || !this.arena) return;
    // Place beacons on objective positions, secrets, and enemy clusters.
    const mission = this.mission;
    const items: Array<{ id: string; pos: Vec3; color: number }> = [];
    if (mission) {
      const objectives = [...mission.objectives, ...mission.optionalObjectives];
      for (const obj of objectives) {
        if (obj.position) {
          items.push({ id: obj.id, pos: arenaPoint(this.arena, obj.position), color: 0xf2b33d });
        }
      }
      if (mission.secret) {
        items.push({ id: `secret:${mission.secret.id}`, pos: arenaPoint(this.arena, mission.secret.position), color: 0x39d98a });
      }
      for (const c of this.arena.collectibleSpawns ?? []) {
        items.push({ id: `collect:${items.length}`, pos: arenaPoint(this.arena, c), color: 0x4cc9f0 });
      }
    } else if (this.activeRun === 'freedom-run') {
      for (const g of this.freedomGates) {
        if (!g.collected) items.push({ id: `gate:${g.index}`, pos: g.position, color: 0xf2b33d });
      }
    }
    // Add enemy markers when Eagle Vision is active.
    if (this.style.getModifiers().eagleVision) {
      for (const e of this.enemies.getSnapshots?.() ?? []) {
        if (e.alive) items.push({ id: `enemy:${e.id}`, pos: { ...e.position, y: e.position.y + 1.8 }, color: e.isBoss ? 0xe5613f : 0xf25f5c });
      }
    }
    for (const item of items) {
      if (this.beaconMeshes.has(item.id)) continue;
      const geo = new THREE.OctahedronGeometry(0.32, 0);
      const mat = new THREE.MeshStandardMaterial({ color: item.color, emissive: item.color, emissiveIntensity: 1.6, roughness: 0.3, transparent: true, opacity: 0.85 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(item.pos.x, item.pos.y + 1.4, item.pos.z);
      mesh.name = `beacon:${item.id}`;
      this.beaconGroup.add(mesh);
      this.beaconMeshes.set(item.id, mesh);
    }
  }

  // =========================================================================
  // Event handling (style, campaign, combo announcements, guard)
  // =========================================================================

  handleGameEvent(event: GameEvent): void {
    if (!this.active || !this.isOperationMode()) return;
    // Style energy reacts to everything; campaign/system events may too.
    try {
      this.style.handleGameEvent(event);
    } catch {
      /* ignore */
    }
    try {
      this.campaign.handleGameEvent?.(event);
    } catch {
      /* ignore */
    }
    if (event.type === 'trick:completed') {
      this.comboTrickCount++;
      if (event.category && !this.comboCats.includes(event.category)) this.comboCats.push(event.category);
      const currentScore = this.scoringComboScore();
      const ann = comboAnnouncement(this.comboTrickCount, currentScore + Math.round(finite(event.points, 0) * 10), this.comboCats);
      this.comboText = ann.text;
      this.comboTier = ann.tier;
      this.comboAnnounceTimer = 2.6;
      // Kickflips charge products like Quantum Kickflip's Superposition rule.
      if (event.definitionId?.includes('kickflip') || event.name?.toLowerCase().includes('kickflip')) {
        try {
          (this.combat as unknown as { onKickflipLanded?: (ev?: unknown) => void }).onKickflipLanded?.(event);
        } catch {
          /* ignore */
        }
      }
    } else if (event.type === 'combo:banked') {
      const pts = Math.round(finite(event.comboScore, event.points));
      const mult = Math.max(1, finite(event.multiplier, 1));
      const modeMul = this.activeRun === 'freedom-run' ? 1.5 : this.activeRun === 'trick-or-die' ? TRICK_OR_DIE.scoreMul : 1;
      const styleMul = this.style.getModifiers().scoreMul * (this.runtime?.stats.trickPowerMul ?? 1);
      const gained = Math.round(pts * (1 + 0.2 * Math.max(0, mult - 1)) * modeMul * styleMul);
      this.arcadeScore += gained;
      this.comboTrickCount = 0;
      this.comboCats = [];
      if (this.activeRun === 'freedom-run') this.arcadeCombo = Math.min(20, this.arcadeCombo + 0.1);
    } else if (event.type === 'combo:lost') {
      try {
        if (this.style.tryProtectCombo({ type: 'combo:lost', points: Math.round(finite(event.points, 0)) })) {
          // Protected by combo guard - Game scoring already lost combo, but we
          // keep the Operation combo heat alive and notify the player.
          this.comboAnnounceTimer = 2.2;
          this.comboText = 'COMBO GUARD!';
          this.comboTier = 4;
        } else {
          this.comboTrickCount = 0;
          this.comboCats = [];
        }
      } catch {
        this.comboTrickCount = 0;
        this.comboCats = [];
      }
    } else if (event.type === 'player:land' && event.clean && event.airTime > 0.55) {
      this.vfx.spawnImpact?.({ x: event.position.x, y: event.position.y + 0.1, z: event.position.z }, 0xf2e3c3, 0.8);
    }
  }

  private scoringComboScore(): number {
    const hud = this.ui as unknown as { lastComboScore?: number };
    void hud;
    return 0;
  }

  // =========================================================================
  // Visual frame update
  // =========================================================================

  frameUpdate(rawDt: number, player: Readonly<PlayerState>, board: Readonly<BoardState>, camera: THREE.PerspectiveCamera): void {
    if (this.disposed) return;
    this.syncBlockingState();
    const clampDt = Math.min(Math.max(rawDt, 0), 0.1);
    this.tickDestructibleCooldowns(clampDt);
    if (this.freedomRunCourse && this.freedomRunCourse.isVisible()) {
      this.freedomRunCourse.update(clampDt);
    }
    if (
      this.pendingFreedomLap &&
      this.active &&
      this.activeMode === 'freedom-run' &&
      this.ctx.getFlow() === 'playing' &&
      !this.isBlockingOverlay()
    ) {
      this.pendingFreedomLap = false;
      this.completeFreedomLap();
    }

    // Workbench has its own overlay/canvas; keep its animation running even when
    // gameplay simulation is blocked.
    if (this.workbenchOpenFlag) {
      try {
        this.workbench.update(clampDt);
      } catch {
        /* ignore */
      }
    }

    if (!this.active || this.activeMode === 'free') {
      this.ui.setHudVisible?.(false);
      this.viewmodel.setVisible(false);
      return;
    }

    const mods = this.style.getModifiers();
    const sandbox = this.progression.getMastery().sandboxSettings;
    const firstPerson = this.ctx.getCameraView() === 'first';
    const blocking = this.isBlockingOverlay();
    // Independent camera shake slider: short-lived additive kick on fire/explosions/hits.
    if (!blocking && this.ctx.getFlow() === 'playing') this.gore.update(clampDt);
    this.drops.animate(this.simClock, camera);
    const shakeStrength = clamp(finite(this.ctx.settings.get().cameraShake, 1), 0, 1.5);
    if (this.cameraShakeImpulse > 0.001 && shakeStrength > 0 && !blocking && this.ctx.getFlow() === 'playing') {
      const t = this.simClock * 61;
      camera.position.x += Math.sin(t * 1.7) * 0.018 * this.cameraShakeImpulse * shakeStrength;
      camera.position.y += Math.cos(t * 2.3) * 0.014 * this.cameraShakeImpulse * shakeStrength;
      camera.rotation.z += Math.sin(t * 2.9) * 0.006 * this.cameraShakeImpulse * shakeStrength;
    }
    this.cameraShakeImpulse = Math.max(0, this.cameraShakeImpulse - clampDt * 2.8);
    this.viewmodel.setVisible(firstPerson && !blocking && this.ctx.getFlow() === 'playing');
    if (this.viewmodel.group.visible) {
      const hudWeapon = this.combat.getHudState?.();
      try {
        this.viewmodel.update(clampDt, {
          player,
          board,
          camera,
          firing: this.shotPulse > 0.7,
          firePulse: 0,
          aiming: this.physAimHeld || this.debugInput.aimHeld === true,
          reloading: hudWeapon?.reloading === true,
          reloadProgress: hudWeapon?.reloadProgress ?? 0,
          charge: hudWeapon?.charge ?? 0,
          switching: false,
          switchProgress: 0,
          inspect: false,
          abilityActive: Object.keys(this.style.getState().active ?? {}).length > 0 || mods.bulletTime || mods.americanDream,
          overdrive: mods.overdrive,
          timeScale: this.getTimeScale(),
          settings: {
            viewmodelMovement: this.ctx.settings.get().viewmodelMovement,
            cameraShake: this.ctx.settings.get().cameraShake,
            fov: this.ctx.settings.get().fov,
            motionBlur: this.ctx.settings.get().motionBlur,
            screenEffects: this.ctx.settings.get().screenEffects,
            slowMoIntensity: this.ctx.settings.get().slowMoIntensity,
          },
        });
      } catch {
        /* ignore viewmodel edge cases */
      }
    }

    // VFX / slow-mo visuals
    const slow = this.getTimeScale() < 0.85 || mods.bulletTime;
    if (slow !== this.slowMoActive) {
      this.slowMoActive = slow;
      this.vfx.setSlowMo?.(slow, clamp(1 - this.getTimeScale(), 0.1, 0.8));
    }
    try {
      this.vfx.update?.(clampDt, camera);
    } catch {
      /* ignore */
    }
    try {
      this.env.update?.(clampDt, { playerPosition: player.position, arena: this.arena, active: true });
    } catch {
      /* ignore */
    }

    // Radio timing uses render dt so lines stay readable even at low simulation FPS.
    if (this.radioLine) {
      const before = this.radioLine.remaining;
      if (this.simClock <= 0) this.radioLine.remaining = Math.max(0, before - clampDt);
    }

    // Audio: volumes/mute, dynamic music state.
    this.syncMusicState(mods);
    this.opAudio.update?.(clampDt);

    // HUD snapshot
    this.lastHudFps = this.lastHudFps || 60;
    const hud = this.buildHudState(player, mods, sandbox);
    try {
      this.ui.update?.(clampDt, hud, {
        abilities: this.style.getAbilityState?.(),
        reloadProgress: hud.weapon?.reloadProgress ?? 0,
        hitLabel: this.hitMarkerTimer > 0 ? this.hitLabel : '',
        radio: this.radioLine,
      } as any);
    } catch {
      /* ignore UI races */
    }
    // Update beacons & viewmodel muzzle transform are handled by their systems.
    void camera;
  }

  private tickDestructibleCooldowns(dt: number): void {
    if (this.destructibleCooldowns.size === 0) return;
    for (const [k, v] of this.destructibleCooldowns) {
      const next = v - dt;
      if (next <= 0) this.destructibleCooldowns.delete(k);
      else this.destructibleCooldowns.set(k, next);
    }
  }

  private syncMusicState(mods: StyleModifiers): void {
    if (this.ctx.getFlow() !== 'playing' || !this.ctx.audio.isMusicPlaying()) {
      if (this.opAudio.getMusicState().playing) this.opAudio.setMusicState({ playing: false });
      return;
    }
    const boss = !!this.enemies.getBossHud?.();
    const intensity = clamp(
      0.45 + Math.min(0.35, this.style.getState().heat * 0.35) + (boss ? 0.2 : 0) + (mods.overdrive > 0 ? 0.2 : 0),
      0,
      1,
    );
    this.opAudio.setMusicState?.({
      playing: true,
      track: this.currentTrackForMode() as any,
      intensity,
      mode: this.activeMode,
      bossActive: boss,
      overdrive: mods.overdrive > 0,
      menu: false,
      missionProgress: this.waves.length ? this.waveIndex / Math.max(1, this.waves.length) : 0,
    });
  }

  private buildHudState(player: Readonly<PlayerState>, mods: StyleModifiers, sandbox: OperationMasterySandbox): OperationHudState {
    const styleState = this.style.getState();
    let missionHud: MissionHudState | null = null;
    if (this.activeRun === 'campaign' && this.mission) {
      let base: any = null;
      try {
        base = this.campaign.getHudState?.();
      } catch {
        base = null;
      }
      const boss = this.enemies.getBossHud?.() ?? null;
      const enemyAlive = this.enemies.getAliveCount?.() ?? 0;
      const fallbackWave = this.waves[this.waveIndex];
      missionHud = {
        mode: this.activeMode,
        missionId: this.mission.id,
        missionTitle: this.mission.title,
        chapterTitle: this.chapter ? `CH ${this.chapter.number} - ${this.chapter.title}` : '',
        stamp: this.mission.stamp,
        timeSeconds: finite(base?.timeSeconds, finite(base?.elapsed, this.simClock)),
        timeLimit: base?.timeLimit,
        objectives: Array.isArray(base?.objectives) && base.objectives.length > 0 ? base.objectives : (this.mission.objectives ?? []).map((o) => ({ id: o.id, label: o.label, progress: 0, target: o.target, completed: false, optional: o.optional === true })),
        waveLabel: base?.waveLabel ?? fallbackWave?.label ?? null,
        waveIndex: finite(base?.waveIndex, this.waveIndex),
        waveCount: finite(base?.waveCount, this.waves.length),
        enemiesRemaining: enemyAlive + (this.waveActive ? 0 : 0),
        boss: boss ? {
          id: boss.id ?? this.mission.bossId ?? 'boss',
          name: boss.name ?? BOSS_BY_ID[this.mission.bossId ?? '']?.name ?? 'BOSS',
          title: boss.title ?? BOSS_BY_ID[this.mission.bossId ?? '']?.title ?? 'NULL FRONT',
          health: finite(boss.health, 0),
          maxHealth: finite(boss.maxHealth, 1),
          phase: finite(boss.phase, 0),
          phaseName: boss.phaseName ?? '',
        } : null,
        radio: this.radioLine ? { speaker: this.radioLine.speaker, text: this.radioLine.text, remaining: this.radioLine.remaining } : null,
        comboAnnouncement: this.comboAnnounceTimer > 0 ? { text: this.comboText, remaining: this.comboAnnounceTimer, tier: this.comboTier } : null,
        score: Math.round(this.arcadeScore + finite(base?.score, 0)),
        pendingUpgradeChoices: this.pendingUpgrades,
      };
    } else {
      const label = OPERATION_MODES.find((m) => m.id === this.activeMode)?.name ?? this.activeMode;
      missionHud = {
        mode: this.activeMode,
        missionId: this.activeRun === 'freedom-run' ? `freedom-${this.freedomGateIndex}` : this.activeRun,
        missionTitle: label,
        chapterTitle: this.activeRun === 'freedom-run' ? `LAP ${this.freedomLap} - ${this.freedomLapGates}/${FREEDOM_RUN_SEGMENTS} GATES - x${this.arcadeCombo.toFixed(2)}` : this.activeRun === 'last-board-standing' || this.activeRun === 'trick-or-die' ? `WAVE ${Math.min(this.waveIndex + 1, Math.max(1, this.waves.length))} / ${Math.max(1, this.waves.length)}` : 'UNLIMITED EXPERIMENTS',
        stamp: this.activeRun === 'freedom-run' ? 'ENDLESS' : this.activeRun === 'sandbox' ? 'SANDBOX' : 'SURVIVE',
        timeSeconds: this.simClock,
        objectives: this.buildArcadeObjectives(),
        waveLabel: this.waves[this.waveIndex]?.label ?? null,
        waveIndex: this.waveIndex,
        waveCount: this.waves.length,
        enemiesRemaining: this.enemies.getAliveCount?.() ?? 0,
        boss: this.enemies.getBossHud?.() ?? null,
        radio: this.radioLine ? { speaker: this.radioLine.speaker, text: this.radioLine.text, remaining: this.radioLine.remaining } : null,
        comboAnnouncement: this.comboAnnounceTimer > 0 ? { text: this.comboText, remaining: this.comboAnnounceTimer, tier: this.comboTier } : null,
        score: Math.round(this.arcadeScore),
        pendingUpgradeChoices: this.pendingUpgrades,
      };
    }
    const weaponHud = this.combat.getHudState?.() ?? null;
    const hint = this.buildHint(player);
    return {
      active: this.active && this.activeMode !== 'free',
      mode: this.activeMode,
      style: styleState,
      weapon: weaponHud,
      mission: missionHud,
      playerHealth: Math.max(0, Math.round(this.playerHealth)),
      playerMaxHealth: Math.round(this.maxHealth),
      shield: Math.max(0, Math.round(this.shield)),
      overdrive: Math.max(0, finite(mods.overdrive, 0)),
      eagleVision: mods.eagleVision === true,
      gravityMul: this.getGravityScale(),
      timeScale: this.getTimeScale(),
      sandbox: this.activeMode === 'sandbox',
      hint,
      fps: Math.round(this.lastHudFps),
    };
  }

  private buildArcadeObjectives(): { id: string; label: string; progress: number; target: number; completed: boolean; optional: boolean }[] {
    if (this.activeRun === 'freedom-run') {
      return [{
        id: 'gates',
        label: `Skyway gates - Lap ${this.freedomLap}`,
        progress: this.freedomLapGates,
        target: FREEDOM_RUN_SEGMENTS,
        completed: false,
        optional: false,
      }];
    }
    if (this.activeRun === 'last-board-standing' || this.activeRun === 'trick-or-die') {
      return [{
        id: 'waves',
        label: `Clear waves (${this.enemies.getAliveCount?.() ?? 0} enemies left)`,
        progress: this.waveIndex + (this.waves.length && this.waveIndex >= this.waves.length - 1 && (this.enemies.getAliveCount?.() ?? 0) === 0 ? 1 : 0),
        target: Math.max(1, this.waves.length),
        completed: false,
        optional: false,
      }];
    }
    return [
      { id: 'sandbox', label: 'Experiment freely - E at stations, H for garage', progress: 1, target: 1, completed: false, optional: false },
    ];
  }

  private buildHint(player: Readonly<PlayerState>): string | null {
    if (!this.active || this.activeMode === 'free') return null;
    if (this.nearStation) {
      return `[E] ${this.nearStation.label} - ${this.nearStation.description}`;
    }
    if (this.simClock < 8 && !this.collected.size) return 'Skate through a card to equip it for this run · Wheel to switch · P camera';
    if (this.activeMode === 'sandbox') return 'SANDBOX - LMB fire - RMB aim - R reload - 1-5 style abilities - H garage - M mission map';
    if (this.activeMode === 'trick-or-die') return 'TRICK OR DIE - keep moving & landing tricks to keep Style Energy alive';
    if (this.inGarage) return 'HOME BASE - approach a station and press E - H opens the garage menu';
    return null;
  }

  // =========================================================================
  // Progression / save / debug
  // =========================================================================

  getProgressionView(): OperationProgressionView | null {
    try {
      return this.progression.getView(WEAPON_DEFINITIONS.length, COMPONENT_DEFINITIONS.length);
    } catch {
      return null;
    }
  }

  private saveAll(): void {
    try {
      this.progression.save?.();
      saveOperationLoadout(this.loadoutState, safeStorage());
    } catch {
      /* ignore */
    }
  }

  getHudState(): OperationHudState {
    const mastery = this.progression.getMastery();
    const mods = this.style?.getModifiers?.() ?? {
      timeScale: 1, gravityMul: 1, scoreMul: 1, speedMul: 1, eagleVision: false, screenTint: null,
      overdrive: 0, americanDream: false, bulletTime: false, slowMoPulse: 0, slowMoPower: 0, airtimeEnergyMul: 1, immuneToTrickOrDie: false,
    };
    const player = this.ctx.controller.getState();
    return this.buildHudState(player, mods as StyleModifiers, mastery.sandboxSettings);
  }

  getDebugState(): OperationDebugState {
    let boss = null;
    try {
      boss = this.enemies?.getBossHud?.() ?? null;
    } catch {
      boss = null;
    }
    const mastery = this.progression.getMastery();
    return {
      active: this.isOperationMode(),
      mode: this.activeMode,
      combatMode: this.ctx.input.isCombatMode?.() ?? false,
      missionId: this.mission?.id ?? null,
      missionTitle: this.mission?.title ?? '',
      chapterTitle: this.chapter?.title ?? '',
      waveIndex: this.waveIndex,
      waveCount: this.waves.length,
      enemies: this.enemies?.getAliveCount?.() ?? 0,
      boss,
      health: this.playerHealth,
      maxHealth: this.maxHealth,
      shield: this.shield,
      score: Math.round(this.arcadeScore),
      style: this.style?.getState?.() ?? {
        energy: 0, maxEnergy: 100, heat: 0, totalEarned: 0, active: {}, cooldowns: {}, moving: false, multiplier: 1,
      },
      weaponId: this.runtime?.weaponId ?? null,
      weaponName: this.runtime?.name ?? null,
      loadout: this.runtime,
      progression: this.getProgressionView(),
      loadouts: this.loadoutState,
      overlays: {
        blocking: this.isBlockingOverlay(),
        workbench: !!(this.workbenchOpenFlag || this.workbench?.isOpen?.()),
        modeSelect: false,
        campaign: false,
        garage: false,
        result: this.pendingResult !== null,
        upgrade: this.pendingUpgrades !== null,
      },
      props: this.ctx.scene ? (this.ctx.scene.getObjectByName('dynamicProps') ? this.ctx.scene.getObjectByName('dynamicProps')!.children.length : 0) : 0,
      propHits: this.propHitCount,
      garageStation: this.nearStation?.id ?? null,
      sandbox: this.activeMode === 'sandbox',
      timeScale: this.getTimeScale(),
      gravityScale: this.getGravityScale(),
    };
  }

  // =========================================================================
  // Flow / pause hooks / lifecycle
  // =========================================================================

  onFlowChanged(_flow: string): void {
    // no-op; frameUpdate checks flow live
  }

  onPause(): void {
    this.clearHeldInputs();
    if (this.viewmodel) this.viewmodel.setVisible(false);
    this.opAudio.setMusicState?.({ playing: false, track: this.currentTrackForMode() as any, intensity: 0.2, mode: this.activeMode, bossActive: false, overdrive: false, menu: true });
  }

  onResume(): void {
    if (this.active && this.isOperationMode()) {
      if (this.hudVisible) this.ui.setHudVisible?.(true);
      this.viewmodel.setVisible(this.ctx.getCameraView() === 'first' && !this.isBlockingOverlay());
    }
  }

  deactivate(): void {
    if (!this.active && this.activeMode === 'free') return;
    this.active = false;
    this.drops.clear();
    this.collected.clear();
    this.combat.setUnlockedWeapons(this.unlockedWeaponIds());
    this.gore.clear();
    this.activeMode = 'free';
    this.activeRun = null;
    this.mission = null;
    this.chapter = null;
    this.arena = null;
    this.hudVisible = false;
    this.workbenchOpenFlag = false;
    this.pendingUpgrades = null;
    this.pendingResult = null;
    this.clearHeldInputs();
    this.radioLine = null;
    this.comboAnnounceTimer = 0;
    try {
      this.ctx.input.setCombatMode(false);
    } catch {
      /* ignore */
    }
    try {
      this.ctx.controller.setGravityScale(1);
    } catch {
      /* ignore */
    }
    try {
      this.viewmodel.setVisible(false);
      this.enemies.clear();
      this.enemies.setArena(null);
      this.combat.reset();
      this.vfx.clear();
      this.destructibles.clear();
      this.env.prepareArena?.(null);
      this.workbench.close?.();
      this.ui.hideOverlays?.();
      this.ui.setHudVisible?.(false);
    } catch {
      /* ignore */
    }
    this.freedomRunCourse?.setVisible(false);
    this.pendingFreedomLap = false;
    this.clearBeacons();
    this.opAudio.setMusicState?.({ playing: false, track: this.currentTrackForMode() as any, intensity: 0, mode: 'free', bossActive: false, overdrive: false, menu: false });
    this.ctx.audio.setExternalMusic(false);
  }

  onResize(): void {
    try {
      (this.workbench as unknown as { onResize?: () => void } | undefined)?.onResize?.();
    } catch {
      /* ignore */
    }
  }

  private syncAudioSettings(s: Readonly<GameSettings>): void {
    try {
      this.opAudio.setVolumes?.(s.masterVolume, s.musicVolume, s.sfxVolume);
      this.opAudio.setMuted?.(s.muted);
    } catch {
      /* ignore */
    }
  }

  private playUiCue(cue: string, intensity = 1): void {
    switch (cue) {
      case 'ui_click': case 'ui_select': this.opAudio.playWorkbenchClick?.('click'); break;
      case 'ui_open': this.opAudio.playWorkbenchClick?.('open'); break;
      case 'ui_back': this.opAudio.playWorkbenchClick?.('back'); break;
      case 'ui_apply': case 'workbench_apply': this.opAudio.playWorkbenchApply?.(); break;
      case 'combo_bank': this.opAudio.playGuitarStinger?.(0); break;
      case 'pickup': this.opAudio.playPickup?.('common'); break;
      default:
        try {
          this.ctx.playCue(cue, intensity);
        } catch {
          /* ignore */
        }
        break;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.gore.dispose();
    this.drops.clear();
    this.removeListeners();
    this.unsubSettings?.();
    for (const off of this.eventUnsubs) {
      try {
        off();
      } catch {
        /* ignore */
      }
    }
    this.eventUnsubs = [];
    try {
      this.freedomRunCourse?.dispose?.();
      this.workbench?.dispose?.();
      this.ui?.dispose?.();
      this.viewmodel?.dispose?.();
      this.vfx?.dispose?.();
      this.opAudio?.dispose?.();
      this.enemies?.dispose?.();
      this.env?.dispose?.();
    } catch {
      /* ignore */
    }
    this.freedomRunCourse?.setVisible(false);
    this.clearBeacons();
    try {
      this.ctx.scene.remove(this.freedomGroup);
      this.ctx.scene.remove(this.beaconGroup);
    } catch {
      /* ignore */
    }
  }

  // Unused-but-helpful hooks kept for tests/e2e
  setHudVisible(visible: boolean): void {
    this.hudVisible = visible;
    try {
      this.ui?.setHudVisible?.(visible);
    } catch {
      /* ignore */
    }
  }

  getWorkbench(): Workbench | null {
    return this.workbench ?? null;
  }

  getUi(): OperationUI | null {
    return this.ui ?? null;
  }

  getEnvironment(): OperationEnvironment | null {
    return this.env ?? null;
  }

  getActiveMission(): MissionDefinition | null {
    return this.mission ?? null;
  }

  getActiveArena(): ArenaDefinition | null {
    return this.arena ?? null;
  }
}

// Local alias to keep the host bridge typing self-contained.
type OperationMasterySandbox = {
  difficulty: 'easy' | 'normal' | 'hard' | 'absurd';
  infiniteResources: boolean;
  gravityMul: number;
  timeScale: number;
  enemyDensity: number;
  invincible: boolean;
};


