import * as THREE from 'three';
import type {
  ActionName,
  AudioListenerState,
  BailReason,
  BoardState,
  CameraTarget,
  ChallengeCard,
  ChallengeDefinition,
  ChallengeProgress,
  DistrictId,
  GameEvent,
  GameSettings,
  HudState,
  HudTrickFeedItem,
  InputSnapshot,
  InterpolatedPlayer,
  PlayerState,
  ReplayHudState,
  ScoreState,
  SpawnPose,
  TrickCategory,
  UiBridge,
  UiMenuData,
} from './contracts';
import { emptyInputSnapshot } from './contracts';
import {
  CAMERA,
  INTERACTION,
  MOVEMENT,
  PHYSICS,
  REPLAY,
  SURFACE_DEFINITIONS,
} from './config/tuning';
import { DISTRICT_BY_ID, DISTRICTS, DISTRICT_IDS } from './config/districts';
import { EventBus } from './core/EventBus';
import { SettingsStore } from './core/Settings';
import { clamp, clamp01, v3Clone } from './core/math';
import { RapierPhysics } from './physics/RapierPhysics';
import { PhysicsDebugView } from './physics/PhysicsDebug';
import { DynamicProps } from './physics/DynamicProps';
import { Pursuit } from './hunted/Pursuit';
import { HuntView } from './hunted/HuntView';
import { OperationKickflip, type OperationContext } from './operation/OperationKickflip';
import { OperationCarry } from './operation/OperationCarry';
import { InputManager } from './input/InputManager';
import { FirstPersonCamera } from './camera/FirstPersonCamera';
import { ThirdPersonCamera } from './camera/ThirdPersonCamera';
import { PlayerRig } from './player/PlayerRig';
import { SkateController } from './movement/SkateController';
import { ScoringSystem } from './scoring/ScoringSystem';
import { ChallengeSystem } from './challenges/ChallengeSystem';
import { ChallengeMarkerRenderer } from './challenges/ChallengeMarkers';
import { ProgressionSystem } from './progression/ProgressionSystem';
import { SessionMarkerSystem } from './session/SessionMarkerSystem';
import { ReplaySystem, type ReplayControlInput } from './replay/ReplaySystem';
import { TutorialSystem } from './tutorial/TutorialSystem';
import { AudioSystem } from './audio/AudioSystem';
import { EffectsSystem } from './effects/EffectsSystem';
import { LightingSystem } from './rendering/Lighting';
import { configureMaterials } from './rendering/Materials';
import { applyQualityToRenderer, getQualityPreset } from './rendering/Quality';
import { PerformanceMonitor } from './rendering/PerformanceMonitor';
import { buildWorld, type WorldRuntime } from './world/World';
import { GameUI } from './ui/GameUI';
import type { DebugSnapshot, GriptapeDebugApi } from './debug/types';

type Flow = 'loading' | 'title' | 'playing' | 'paused' | 'replay';
type GameMode = 'free' | 'tutorial' | 'challenge' | 'hunted';
type PauseScreen = 'pause' | 'challenges' | 'settings' | 'controls' | 'customize' | 'credits';

const VERSION = '1.0.0';
const TITLE_ORBIT_CENTER = { x: -4, y: 1.8, z: -2 };
const MAX_TRICK_FEED = 8;

export class Game {
  private readonly canvas: HTMLCanvasElement;
  private readonly uiRoot: HTMLElement;

  private readonly settings = new SettingsStore();
  private readonly events = new EventBus();
  private readonly errors: string[] = [];

  private renderer!: THREE.WebGLRenderer;
  private softwareRendering = false;
  private scene!: THREE.Scene;
  private lighting!: LightingSystem;
  private perf!: PerformanceMonitor;
  private physics!: RapierPhysics;
  private physicsDebug!: PhysicsDebugView;
  private dynamicProps!: DynamicProps;
  private operation!: OperationKickflip;
  private operationCarry!: OperationCarry;
  private hunt: Pursuit | null = null;
  private huntView: HuntView | null = null;
  private previousCamera: 'first' | 'third' | null = null;
  private world!: WorldRuntime;

  private audio!: AudioSystem;
  private input!: InputManager;
  private cameraRig!: FirstPersonCamera;
  private thirdCamera!: ThirdPersonCamera;
  private cameraView: 'first' | 'third' = 'first';
  private rig!: PlayerRig;
  private controller!: SkateController;
  private scoring!: ScoringSystem;
  private challenges!: ChallengeSystem;
  private challengeMarkers!: ChallengeMarkerRenderer;
  private progression!: ProgressionSystem;
  private session!: SessionMarkerSystem;
  private replay!: ReplaySystem;
  private tutorial!: TutorialSystem;
  private effects!: EffectsSystem;
  private ui!: GameUI;

  private flow: Flow = 'loading';
  private mode: GameMode = 'free';
  private activeChallengeId: string | null = null;
  private currentDistrict: DistrictId = 'plaza';
  private screenBeforeDebug: string = 'title';

  private simTick = 0;
  private simTime = 0;
  private accumulator = 0;
  private lastFrameTime = 0;
  private playStartedAt = 0;
  private orbitElapsed = 0;
  private lastInput: InputSnapshot = emptyInputSnapshot();
  private lastInterp: InterpolatedPlayer | null = null;
  private lastHud!: HudState;
  private trickFeed: HudTrickFeedItem[] = [];
  private pendingLabels: string[] = [];
  private lastRollDistance = 0;
  private lastChallengeProgress = new Map<string, number>();
  /** Challenge ids that were already unlocked (used to toast newly unlocked ones). */
  private unlockedChallengeIds = new Set<string>();
  private lastSeenLevel = 1;
  /** Local point lights grouped by district (only the active district's lights stay on). */
  private districtLights = new Map<DistrictId, THREE.PointLight[]>();
  private dummyLights: THREE.PointLight[] = [];
  private static readonly ACTIVE_POINT_LIGHTS = 3;
  private titleOrbitInitialised = false;
  private debugMode = false;
  private started = false;
  private lastQuality: GameSettings['quality'] = 'high';

  private readonly replayKeys = new Set<string>();
  private readonly replayDrag = { active: false, lastX: 0, lastY: 0, dx: 0, dy: 0 };
  private pointerLockEverRequested = false;
  private hadPointerLock = false;

  private readonly onResizeBound = () => this.onResize();
  private readonly onKeyDownBound = (e: KeyboardEvent) => this.onWindowKeyDown(e);
  private readonly onKeyUpBound = (e: KeyboardEvent) => this.onWindowKeyUp(e);
  private readonly onPointerLockBound = () => this.onPointerLockChange();
  private readonly onVisibilityBound = () => this.onVisibilityChange();
  private readonly onErrorBound = (e: ErrorEvent) => this.recordError(e.message || 'Unknown error');
  private readonly onRejectionBound = (e: PromiseRejectionEvent) => this.recordError(String(e.reason ?? 'Unhandled rejection'));

  constructor(canvas: HTMLCanvasElement, uiRoot: HTMLElement) {
    this.canvas = canvas;
    this.uiRoot = uiRoot;
  }

  // =========================================================================
  // Boot
  // =========================================================================

  async init(): Promise<void> {
    window.addEventListener('error', this.onErrorBound);
    window.addEventListener('unhandledrejection', this.onRejectionBound);

    this.ui = new GameUI(this.uiRoot, this.makeBridge());
    this.ui.setLoading(0.06, 'Waking up Marisol Bay…');
    // NOTE: bridge methods trigger UI transitions; GameUI is constructed before systems exist
    // but no bridge methods are invoked until after init completes.

    // --- Renderer & scene -------------------------------------------------
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: this.settings.get().quality !== 'low',
      powerPreference: 'high-performance',
      alpha: false,
      stencil: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    const gl = this.renderer.getContext();
    const info = gl.getExtension('WEBGL_debug_renderer_info');
    const driver = gl.getParameter(info?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
    this.softwareRendering = /swiftshader|llvmpipe|software rasterizer|softpipe/i.test(driver);
    if (this.softwareRendering) this.settings.useSoftwareDefaults();
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    applyQualityToRenderer(this.renderer, this.settings.get().quality);
    this.renderer.shadowMap.enabled = getQualityPreset(this.settings.get().quality).shadows;
    configureMaterials(this.renderer);
    this.scene = new THREE.Scene();
    this.perf = new PerformanceMonitor(this.renderer, { longFrameMs: 28 });

    this.ui.setLoading(0.14, 'Hanging the golden hour…');
    this.lighting = new LightingSystem(this.scene, this.renderer);
    this.lighting.applyQuality(this.settings.get().quality);

    // --- Core systems -----------------------------------------------------
    this.progression = new ProgressionSystem(this.events, safeStorage());
    this.progression.init();
    this.audio = new AudioSystem(this.events, this.settings);
    this.scoring = new ScoringSystem(this.events);
    this.challenges = new ChallengeSystem(this.events);
    this.tutorial = new TutorialSystem(this.events);
    this.session = new SessionMarkerSystem(this.events, INTERACTION.markerMaxCount);
    this.replay = new ReplaySystem(this.events);

    // Restore challenge progress from the save.
    const savedChallenges = this.loadSavedChallengeProgress();
    this.challenges.init(savedChallenges, {...this.progression.getState().collected});
    this.syncUnlockedChallenges(false);
    this.lastSeenLevel = this.progression.getLevelInfo().level;
    this.challengeMarkers = new ChallengeMarkerRenderer(this.scene);
    if (!this.challengeMarkers.group.parent) this.scene.add(this.challengeMarkers.group);

    this.ui.setLoading(0.26, 'Waxing the ledges and laying concrete…');
    this.physics = new RapierPhysics();
    try {
      await this.physics.init();
    } catch (err) {
      this.recordError(`Physics init failed: ${String(err)}`);
      throw err;
    }

    this.ui.setLoading(0.42, 'Raising five districts of Marisol Bay…');
    // Let the loading screen paint before the heavy synchronous world build.
    await nextFrame();
    this.world = buildWorld();
    this.physics.addColliders(this.world.colliders);
    this.scene.add(this.world.root);
    this.setupDistrictLights();
    // ARC Raiders-inspired physical street dressing: cones, cans and boxes the
    // skater can plow through and scatter (deterministic mini rigid-body solver).
    this.dynamicProps = new DynamicProps({
      physics: this.physics,
      onHit: (hit) => {
        this.audio.playCue('bump', clamp01(0.35 + hit.speed * 0.045));
      },
    });
    this.scene.add(this.dynamicProps.group);
    this.physicsDebug = new PhysicsDebugView(this.scene);
    this.physicsDebug.update(this.physics, false);

    this.ui.setLoading(0.68, 'Tuning trucks, waxing rails…');
    await nextFrame();

    // --- Player & input ---------------------------------------------------
    this.controller = new SkateController({ physics: this.physics, events: this.events });
    this.controller.setGrinds(this.world.grinds);
    this.rig = new PlayerRig(this.physics);
    this.scene.add(this.rig.group);
    this.cameraRig = new FirstPersonCamera(this.settings, this.physics);
    // Third-person mode shares the first-person PerspectiveCamera so switching
    // views never allocates or resizes a second render target.
    this.thirdCamera = new ThirdPersonCamera(this.cameraRig.camera, this.settings, this.physics);
    this.thirdCamera.setEnabled(false);
    try {
      const savedView = safeStorage()?.getItem('griptape:cameraView');
      if (savedView === 'third' || savedView === 'first') this.cameraView = savedView;
    } catch {
      /* default first person */
    }
    this.effects = new EffectsSystem(this.scene, this.events, this.settings.get().quality);
    this.input = new InputManager(this.settings, this.events, window);
    this.input.attach();
    this.input.setEnabled(false);

    this.applyRigColors();
    this.progression.subscribe(() => {
      this.applyRigColors();
      this.refreshMenuData();
      const info = this.progression.getLevelInfo();
      if (info.level > this.lastSeenLevel) {
        this.lastSeenLevel = info.level;
        this.ui.toast(`Level up — Lv ${info.level}: ${info.title}`, 'success', 4.2);
      } else if (info.level < this.lastSeenLevel) {
        this.lastSeenLevel = info.level;
      }
    });

    if (typeof document !== 'undefined' && typeof document.exitPointerLock === 'function') {
      // No-op; pointer lock release is only called when held.
    }

    // Register event glue.
    this.registerEventHandlers();

    this.ui.setLoading(0.86, 'Tuning the radio…');
    await nextFrame();

    this.onResize();
    this.bindWindowEvents();

    // OPERATION KICKFLIP expansion runtime (Free Skate stays on original paths).
    this.operation = new OperationKickflip(this.makeOperationContext());
    this.operationCarry = new OperationCarry(this.rig.group, this.operation.viewmodel);

    // Initial pose (so HUD/debug work before the player starts).
    this.controller.reset(this.world.mainSpawn, { emit: false });
    this.cameraRig.snapTo(this.controller.getState(), this.world.mainSpawn.yaw);
    this.thirdCamera.snapTo(this.controller.getState(), this.world.mainSpawn.yaw);
    this.cameraRig.setEnabled(false);
    this.thirdCamera.setEnabled(false);
    this.rig.setVisible(false);
    this.rigSetFirstPerson(this.cameraView === 'first');
    this.lastInterp = this.clonePresentation(this.controller.getInterpolated(0));
    this.lastHud = this.buildHudState(60);

    this.ui.setLoading(1, 'Ready to roll.');
    this.ui.setMenuData(this.buildMenuData());
    this.enterTitle(true);
    await nextFrame();
    this.ui.hideLoading();
    this.flow = 'title';
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.lastFrameTime = performance.now();
    requestAnimationFrame(this.frameBound);
  }

  private readonly frameBound = (now: number) => this.frame(now);

  // =========================================================================
  // Loading helpers / event glue
  // =========================================================================

  private loadSavedChallengeProgress(): ChallengeProgress[] {
    const state = this.progression.getState();
    const out: ChallengeProgress[] = [];
    for (const def of this.challenges.definitions) {
      const saved = state.challenges[def.id];
      if (saved && (saved.completedAt || saved.best > 0)) {
        out.push({
          id: def.id,
          status: saved.completedAt ? 'completed' : 'available',
          best: saved.best ?? 0,
          completedAt: saved.completedAt,
          attempts: 0,
        });
      }
    }
    return out;
  }

  private registerEventHandlers(): void {
    this.events.on('trick:completed', (e) => {
      if (this.flow === 'playing') {
        if (e.category === 'flip' || e.category === 'grab') this.hunt?.rewardTrick();
        this.pendingLabels.push(`${e.name} +${Math.round(e.points)}`);
        this.trickFeed.push({
          id: e.trickId || `${e.definitionId}:${this.simTick}`,
          name: e.name,
          points: Math.round(e.points),
          quality: e.quality,
          at: this.simTime,
          category: e.category,
        });
        if (this.trickFeed.length > MAX_TRICK_FEED) this.trickFeed.shift();
      }
    });
    this.events.on('combo:banked', (e) => {
      if (this.flow === 'playing') {
        this.pendingLabels.push(`BANKED +${Math.round(e.comboScore)}`);
        this.refreshMenuData();
      }
    });
    this.events.on('combo:lost', (e) => {
      if (this.flow === 'playing') this.pendingLabels.push(`BAILED -${Math.round(e.points)}`);
    });
    this.events.on('player:land', (e) => {
      if (e.clean && e.airTime > 0.35) this.hunt?.recharge(1);
      if (this.flow === 'playing' && e.clean && e.airTime > 0.55) {
        this.pendingLabels.push(e.airTime > 1.1 ? 'BIG AIR' : 'CLEAN LANDING');
      }
    });
    this.events.on('challenge:started', (e) => {
      this.activeChallengeId = e.id;
      this.lastChallengeProgress.set(e.id, 0);
      this.refreshMenuData();
    });
    this.events.on('challenge:progress', (e) => {
      // Checkpoint / zone progress deserves physical feedback; score and combo
      // challenges update continuously and only need the HUD.
      const def = this.challenges.definitions.find((d) => d.id === e.id);
      if (!def || (def.kind !== 'line' && def.kind !== 'race' && def.kind !== 'explore')) return;
      const prev = this.lastChallengeProgress.get(e.id) ?? 0;
      if (e.progress > prev) {
        this.lastChallengeProgress.set(e.id, e.progress);
        this.audio.playCue('checkpoint', 1);
        this.ui.toast(`Checkpoint ${Math.floor(e.progress)} / ${Math.floor(e.target)}`, 'info', 1.5);
      }
    });
    this.events.on('challenge:completed', (e) => {
      this.activeChallengeId = null;
      this.progression.setChallengeProgress(this.challenges.getProgress(), { ...this.challenges.getCollected() });
      this.ui.toast(`Challenge complete — ${e.name}  ·  +${e.xp} XP`, 'success', 4.5);
      const newlyUnlocked = this.syncUnlockedChallenges(true);
      if (newlyUnlocked.length > 0) {
        this.ui.toast(
          `New challenge${newlyUnlocked.length > 1 ? 's' : ''} unlocked — ${newlyUnlocked.join(', ')}`,
          'info',
          4.5,
        );
      }
      this.refreshMenuData();
    });
    this.events.on('challenge:failed', (e) => {
      if (e.id === this.activeChallengeId) this.activeChallengeId = null;
      if (e.reason !== 'cancelled' && e.reason !== 'switch' && e.reason !== 'restart') {
        const def = this.challenges.definitions.find((d) => d.id === e.id);
        this.ui.toast(`Challenge failed${def ? ` — ${def.name}` : ''}`, 'warning', 3.2);
      }
      this.refreshMenuData();
    });
    this.events.on('collectible:collected', () => {
      this.progression.setChallengeProgress(this.challenges.getProgress(), { ...this.challenges.getCollected() });
    });
    this.events.on('tutorial:completed', () => {
      if (this.flow === 'playing') {
        if (this.mode === 'tutorial') this.mode = 'free';
        this.ui.toast('Tutorial complete — the city is yours. Keep skating!', 'success', 3.6);
      }
    });
    this.events.on('player:reset', (e) => {
      // Out-of-bounds / auto-bail recovery teleports the skater; snap the view
      // so the camera never glides across the map after a reset.
      if (e.reason === 'fall' && this.flow === 'playing') {
        const st = this.controller.getState();
        this.cameraRig.snapTo(st, st.yaw);
        this.thirdCamera.snapTo(st, st.yaw);
      }
    });
    this.events.on('ui:toast', (e) => {
      this.ui.toast(e.text, e.tone ?? 'info', e.duration ?? 2.8);
    });
    this.lastQuality = this.settings.get().quality;
    this.settings.subscribe((next) => {
      if (this.renderer && next.quality !== this.lastQuality) {
        this.applyQuality(next.quality);
        this.lastQuality = next.quality;
      }
    });
    this.events.on('district:entered', () => this.refreshMenuData());
  }

  private applyQuality(quality: GameSettings['quality']): void {
    if (!this.renderer) return;
    const hadShadows = getQualityPreset(this.lastQuality).shadows;
    applyQualityToRenderer(this.renderer, quality);
    this.lighting.applyQuality(quality);
    this.effects.setQuality(quality);
    this.renderer.shadowMap.needsUpdate = true;
    // Shader programs only depend on whether shadows are sampled at all. Only
    // force a material recompile when crossing the shadowed/unshadowed boundary;
    // toggling resolution/shadow-map size should not hitch for hundreds of ms.
    const hasShadows = getQualityPreset(quality).shadows;
    if (hadShadows !== hasShadows) {
      this.scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.isMesh && mesh.material) {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats) m.needsUpdate = true;
        }
      });
    }
    this.onResize();
  }

  private bindWindowEvents(): void {
    window.addEventListener('resize', this.onResizeBound);
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    document.addEventListener('pointerlockchange', this.onPointerLockBound);
    document.addEventListener('visibilitychange', this.onVisibilityBound);
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('mousedown', (e) => {
      if (this.flow === 'replay' && e.button === 0) {
        this.replayDrag.active = true;
        this.replayDrag.lastX = e.clientX;
        this.replayDrag.lastY = e.clientY;
      } else if (this.flow === 'playing' && e.button === 0 && !this.input.isPointerLocked()) {
        this.input.requestPointerLock();
      }
    });
    window.addEventListener('mousemove', (e) => {
      if (this.flow !== 'replay' || !this.replayDrag.active) return;
      this.replayDrag.dx += e.clientX - this.replayDrag.lastX;
      this.replayDrag.dy += e.clientY - this.replayDrag.lastY;
      this.replayDrag.lastX = e.clientX;
      this.replayDrag.lastY = e.clientY;
    });
    window.addEventListener('mouseup', () => {
      this.replayDrag.active = false;
    });
    // Audio may only start after a user gesture. This runs once: re-rendering the
    // active menu inside a pointerdown handler would replace buttons between
    // pointerdown and mousedown and swallow the click.
    window.addEventListener('pointerdown', this.onFirstGestureBound);
    window.addEventListener('keydown', this.onFirstGestureBound);
  }

  private readonly onFirstGestureBound = () => {
    window.removeEventListener('pointerdown', this.onFirstGestureBound);
    window.removeEventListener('keydown', this.onFirstGestureBound);
    void this.audio
      .unlock()
      .then(() => {
        if (!this.audio.isMusicPlaying() && this.settings.get().masterVolume > 0 && this.settings.get().musicVolume > 0) {
          this.audio.playMusic();
        }
        // Refresh after the gesture has finished dispatching clicks.
        if (this.ui && this.ui.isMenuOpen()) {
          window.setTimeout(() => this.refreshMenuData(), 140);
        }
      })
      .catch(() => undefined);
  };

  /**
   * Refresh the set of unlocked challenges. When `notify` is true, returns the
   * display names that just transitioned from locked to available.
   */
  private syncUnlockedChallenges(notify: boolean): string[] {
    const newly: string[] = [];
    for (const def of this.challenges.definitions) {
      const card = this.challenges.getCard(def.id);
      if (!card || card.status === 'locked') continue;
      if (!this.unlockedChallengeIds.has(def.id)) {
        this.unlockedChallengeIds.add(def.id);
        if (notify) newly.push(def.name);
      }
    }
    return newly;
  }

  private onResize(): void {
    if (!this.renderer || !this.cameraRig) return;
    const w = Math.max(320, window.innerWidth);
    const h = Math.max(240, window.innerHeight);
    const preset = getQualityPreset(this.settings.get().quality);
    // Keep the UI at native resolution while limiting software rasterization work.
    const limit = this.softwareRendering && !preset.shadows ? Math.min(1, 640 / w, 420 / h) : preset.pixelRatioCap;
    const ratio = Math.min(window.devicePixelRatio || 1, limit);
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(w, h, false);
    this.cameraRig.resize(w, h);
    this.operation?.onResize();
  }

  private onVisibilityChange(): void {
    if (document.hidden && this.flow === 'playing') {
      this.pauseGame('pause');
    }
  }

  private onPointerLockChange(): void {
    const locked = this.input.isPointerLocked();
    if (locked) {
      this.hadPointerLock = true;
      return;
    }
    // Only an actual lock -> unlock transition pauses (browsers swallow Esc
    // while pointer-locked). A failed/unsupported lock request must not pause,
    // otherwise keyboard-only or automation sessions could never play.
    const wasLocked = this.hadPointerLock;
    this.hadPointerLock = false;
    if (wasLocked && this.flow === 'playing' && !this.operation?.isBlockingOverlay()) {
      this.pauseGame('pause');
    }
  }

  private onWindowKeyDown(e: KeyboardEvent): void {
    if (this.operation?.isBlockingOverlay()) return;
    if (e.code === 'F3' && !e.repeat) {
      e.preventDefault();
      this.togglePhysicsDebug();
      return;
    }
    if (e.code === 'KeyP' && !e.repeat && this.flow === 'playing') {
      e.preventDefault();
      this.toggleCameraView();
      return;
    }
    if (e.code === 'Backspace' && !e.repeat && this.flow === 'playing' && this.tutorial.isActive()) {
      // Pointer lock hides the cursor, so the on-screen Skip Tutorial button is
      // reinforced by this keyboard shortcut.
      e.preventDefault();
      this.startFreeSkate();
      return;
    }
    if (this.flow !== 'replay') return;
    if (e.repeat) {
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        this.replayKeys.add(e.code);
      }
      return;
    }
    switch (e.code) {
      case 'Space':
        e.preventDefault();
        this.replay.togglePlay();
        break;
      case 'KeyR':
        this.replay.restart();
        break;
      case 'KeyV':
      case 'Escape':
        e.preventDefault();
        this.exitReplay();
        break;
      case 'Digit1':
        this.replay.setCameraMode('follow');
        break;
      case 'Digit2':
        this.replay.setCameraMode('orbit');
        break;
      case 'Digit3':
        this.replay.setCameraMode('free');
        break;
      case 'KeyB':
        this.replay.cycleSpeed();
        break;
      case 'ArrowLeft':
        e.preventDefault();
        this.seekReplayBy(-2);
        break;
      case 'ArrowRight':
        e.preventDefault();
        this.seekReplayBy(2);
        break;
      default:
        this.replayKeys.add(e.code);
    }
  }

  private onWindowKeyUp(e: KeyboardEvent): void {
    this.replayKeys.delete(e.code);
  }

  private seekReplayBy(delta: number): void {
    const dur = this.replay.getDuration();
    if (dur <= 0) return;
    const hud = this.replay.getHud();
    this.replay.seek(clamp01((hud.time + delta) / dur));
  }

  private togglePhysicsDebug(): void {
    const next = !this.physicsDebugVisible;
    this.physicsDebugVisible = next;
    this.physicsDebug.update(this.physics, next);
  }
  private physicsDebugVisible = false;

  private recordError(message: string): void {
    if (!message) return;
    this.errors.push(message);
    if (this.errors.length > 30) this.errors.shift();
  }

  // =========================================================================
  // Main loop
  // =========================================================================

  private frame(now: number): void {
    requestAnimationFrame(this.frameBound);
    if (this.flow === 'loading') {
      this.lastFrameTime = now;
      return;
    }
    const rawDt = Math.min(Math.max((now - this.lastFrameTime) / 1000, 0), PHYSICS.maxFrameDt);
    this.lastFrameTime = now;
    this.perf.update(rawDt);

    try {
      if (this.flow === 'playing') {
        const blocked = this.operation?.isBlockingOverlay() ?? false;
        if (!blocked) {
          this.accumulator += rawDt * (this.operation?.getTimeScale() ?? 1);
          let steps = 0;
          while (this.accumulator >= PHYSICS.fixedDt && steps < PHYSICS.maxSubSteps) {
            this.accumulator -= PHYSICS.fixedDt;
            const snapshot = this.input.sample(this.simTick, this.simTime);
            this.stepSimulation(snapshot);
            steps++;
            if (this.flow !== 'playing') break;
            if (this.operation?.isBlockingOverlay()) { this.accumulator = 0; break; }
          }
          if (this.accumulator > PHYSICS.fixedDt * PHYSICS.maxSubSteps) this.accumulator = 0;
        } else {
          this.accumulator = 0;
        }

        if (this.flow === 'playing') {
          const alpha = blocked ? 0 : clamp01(this.accumulator / PHYSICS.fixedDt);
          const interp = this.clonePresentation(this.controller.getInterpolated(alpha));
          this.lastInterp = interp;
          if (snapshotNeedsLook(this.lastInput)) {
            // look deltas are applied during stepSimulation via cameraRig.addLook
          }
          if (!blocked) this.updateRideCamera(rawDt, interp.player, interp.board);
          const first = this.cameraView === 'first';
          const op = this.operation;
          const carry = !this.huntView && !first && !blocked && op.isOperationMode()
            ? this.operationCarry.prepare(rawDt * op.getTimeScale(), this.cameraRig.camera, interp.player, interp.board,
              op.isAiming(), op.getShotPulse(), op.combat.getHudState())
            : this.operationCarry.hide();
          this.rig.update(rawDt, interp.player, interp.board, alpha,
            carry ?? this.huntView?.carry.prepare(this.cameraRig.camera, first, interp.player));
          this.operationCarry.update();
          this.dynamicProps.updateVisuals();
          this.huntView?.update(interp.player, this.cameraRig.camera, !!this.lastInput.gamepadActive);
          this.operation?.frameUpdate(rawDt, interp.player, interp.board, this.cameraRig.camera);
          this.rig.setExternalArms(first && op.viewmodel.group.visible);
          this.effects.update(rawDt, interp.player, interp.board, this.cameraRig.camera);
          this.updateAudio(rawDt, interp.player);
          this.lighting.update(rawDt, this.cameraRig.camera, interp.player.position, this.simTime);
          this.challengeMarkers.update(
            rawDt,
            this.hunt ? [] : this.visibleChallengeMarkers(this.challenges.getWorldMarkers(), interp.player.position),
            this.simTime,
          );
          this.lastHud = this.buildHudState(this.perf.getSnapshot().fps);
          this.ui.update(rawDt, this.lastHud);
          this.renderer.render(this.scene, this.cameraRig.camera);
        }
      } else if (this.flow === 'title') {
        // The illustrated menu covers the entire canvas. Don't draw the city behind it.
        if (this.ui.getScreen() === 'title' && !this.operation.isBlockingOverlay()) {
          this.ui.update(rawDt, this.lastHud);
          return;
        }
        this.orbitElapsed += rawDt;
        if (!this.titleOrbitInitialised) {
          this.titleOrbitInitialised = true;
        }
        const target = this.cameraRig.updateOrbit(
          rawDt,
          TITLE_ORBIT_CENTER,
          CAMERA.titleOrbitRadius,
          CAMERA.titleHeight,
          0.14,
        );
        this.cameraRig.applyTarget(target);
        this.lighting.update(rawDt, this.cameraRig.camera, TITLE_ORBIT_CENTER, this.orbitElapsed);
        this.challengeMarkers.update(rawDt, this.challenges.getWorldMarkers(), this.orbitElapsed);
        this.lastHud = this.buildHudState(this.perf.getSnapshot().fps);
        this.ui.update(rawDt, this.lastHud);
        {
          const opPres = this.lastInterp ?? this.clonePresentation(this.controller.getInterpolated(0));
          this.operation?.frameUpdate(rawDt, opPres.player, opPres.board, this.cameraRig.camera);
        }
        this.renderer.render(this.scene, this.cameraRig.camera);
      } else if (this.flow === 'paused') {
        this.lighting.update(rawDt, this.cameraRig.camera, this.lastHud ? this.lastInterp?.player.position ?? TITLE_ORBIT_CENTER : TITLE_ORBIT_CENTER, this.simTime);
        this.ui.update(rawDt, this.lastHud);
        {
          const opPres = this.lastInterp ?? this.clonePresentation(this.controller.getInterpolated(0));
          this.operation?.frameUpdate(rawDt, opPres.player, opPres.board, this.cameraRig.camera);
        }
        this.renderer.render(this.scene, this.cameraRig.camera);
      } else if (this.flow === 'replay') {
        this.frameReplay(rawDt);
      }
    } catch (err) {
      this.recordError(err instanceof Error ? `${err.message}` : String(err));
      console.error('[GRIPTAPE] frame error', err);
    }
  }

  private frameReplay(rawDt: number): void {
    const ctrl = this.buildReplayInput(rawDt);
    this.replay.update(rawDt, ctrl);
    const pres = this.replay.getPresentation();
    if (pres) {
      // Follow replays the recorded game camera. If it was recorded in first
      // person, hide the whole rig for a clean POV (a hide-head-only rider
      // looks decapitated from outside); if recorded in third person, show the
      // full rig. Orbit/free cameras always show the third-person rider.
      const followMode = this.replay.getCameraMode() === 'follow';
      const cp = pres.camera.position;
      const pp = pres.player.position;
      const recordedThird =
        Math.hypot(cp.x - pp.x, cp.y - (pp.y + 1.0), cp.z - pp.z) > 2.1;
      const showRig = !followMode || recordedThird;
      this.rig.setVisible(showRig);
      this.rigSetFirstPerson(false);
      if (showRig) {
        this.rig.update(rawDt, pres.player, pres.board, 0);
      }
      this.cameraRig.applyTarget(pres.camera);
      this.applyLookDownFraming(showRig ? 0 : pres.camera.pitch);
      this.dynamicProps.updateVisuals();
      this.effects.update(rawDt, pres.player, pres.board, this.cameraRig.camera);
      this.updateAudio(rawDt, pres.player);
      this.lighting.update(rawDt, this.cameraRig.camera, pres.player.position, pres.player.airTime + this.simTime);
      this.challengeMarkers.update(
        rawDt,
        this.visibleChallengeMarkers(this.challenges.getWorldMarkers(), pres.player.position),
        this.simTime,
      );
    }
    this.lastHud = this.buildHudState(this.perf.getSnapshot().fps);
    this.lastHud.replay = this.replay.getHud();
    this.ui.update(rawDt, this.lastHud);
    this.renderer.render(this.scene, this.cameraRig.camera);
  }

  private buildReplayInput(rawDt: number): ReplayControlInput {
    const k = this.replayKeys;
    const axis = (pos: string, neg: string) => (k.has(pos) ? 1 : 0) - (k.has(neg) ? 1 : 0);
    const shift = k.has('ShiftLeft') || k.has('ShiftRight') ? 2 : 1;
    const camMode = this.replay.getCameraMode();
    const dtSafe = Math.max(rawDt, 1 / 240);
    const dragDX = this.replayDrag.dx;
    const dragDY = this.replayDrag.dy;
    this.replayDrag.dx = 0;
    this.replayDrag.dy = 0;
    const input: ReplayControlInput = {
      lookX: dragDX * 0.005,
      lookY: dragDY * 0.005,
      orbitX: 0,
      orbitY: 0,
      zoom: 0,
      panX: 0,
      panY: 0,
      dt: rawDt,
    };
    if (camMode === 'orbit') {
      input.orbitX = axis('KeyD', 'KeyA') * 1.8 * shift - (dragDX * 0.006) / dtSafe;
      input.orbitY = axis('KeyW', 'KeyS') * 1.2 * shift - (dragDY * 0.005) / dtSafe;
      input.zoom = axis('KeyE', 'KeyQ') * 4.5 * shift;
    } else if (camMode === 'free') {
      input.orbitX = axis('KeyD', 'KeyA') * 6 * shift;
      input.orbitY = axis('KeyW', 'KeyS') * 6 * shift;
      input.panY = axis('KeyE', 'KeyQ') * 4 * shift;
      input.zoom = 0;
    }
    return input;
  }

  // =========================================================================
  // Fixed-step simulation
  // =========================================================================

  private stepSimulation(snapshot: InputSnapshot): void {
    this.lastInput = snapshot;
    if (snapshot.lookX !== 0 || snapshot.lookY !== 0) {
      this.addCameraLook(snapshot.lookX, snapshot.lookY);
    }

    // High-level flow keys first. They may change `this.flow` and abort the step.
    if (snapshot.pressed.has('pause')) {
      this.pauseGame('pause');
      return;
    }
    if (!this.hunt && snapshot.pressed.has('challenges')) {
      this.pauseGame('challenges');
      return;
    }
    if (!this.hunt && snapshot.pressed.has('replay')) {
      this.startReplay();
      return;
    }
    if (!this.hunt && snapshot.pressed.has('placeMarker')) {
      this.placeMarker();
    }
    if (!this.hunt && snapshot.pressed.has('returnMarker') && !this.operation?.isOperationMode()) {
      this.returnMarker();
    }
    if (!this.hunt && snapshot.pressed.has('tutorial') && !this.operation?.isOperationMode()) {
      this.restartTutorial();
    }

    this.pendingLabels.length = 0;
    const tick = this.simTick;
    const time = this.simTime;

    this.controller.setGravityScale(this.operation?.getGravityScale() ?? 1);
    this.controller.step(PHYSICS.fixedDt, snapshot, { time, tick });
    const player = this.controller.getState();
    const board = this.controller.getBoard();
    // Emergent street props react physically to the skater every fixed step.
    this.dynamicProps.step(PHYSICS.fixedDt, player);
    // OPERATION KICKFLIP systems (combat, enemies, campaign, style, etc.).
    this.operation?.stepFixed(PHYSICS.fixedDt, player, board, snapshot);
    if (this.hunt) {
      const run = this.hunt;
      const aim = this.cameraView === 'third' ? this.thirdCamera.getTarget() : this.cameraRig.getTarget();
      const held = snapshot.actions.replay || snapshot.actions.challenges;
      const released = !held && (snapshot.released.has('replay') || snapshot.released.has('challenges'));
      run.setAim(player, aim, held);
      const move = snapshot.pressed.has('placeMarker') ? 'shotgun'
        : released ? 'molotov'
        : snapshot.pressed.has('returnMarker') ? 'pulse' : undefined;
      if (snapshot.pushAxis || snapshot.pressed.has('push') || snapshot.actions.jump || player.speed > 1 || move) run.started = true;
      const lives = run.lives;
      run.step(PHYSICS.fixedDt, player, move, aim);
      if (run.pulse && run.pulseAge === 0) this.audio.playCue('checkpoint', 1);
      if (run.blast?.age === 0) this.audio.playCue('bail', 1.2);
      if (run.flames?.age === 0) this.audio.playCue('slide', 1.1);
      if (lives > run.lives) this.audio.playCue('bump', 1);
    }

    // Feed rolling distance to progression (grind distance is counted by grind:end events).
    const rollDelta = player.distance - this.lastRollDistance;
    if (rollDelta > 0 && rollDelta < 2 && player.mode !== 'grind' && player.mode !== 'bail') {
      this.progression.addDistance(rollDelta);
    }
    this.lastRollDistance = player.distance;
    if (rollDelta < 0) this.lastRollDistance = player.distance;

    const district = this.world.getDistrictAt(player.position);
    if (district && district !== this.currentDistrict) {
      this.setDistrict(district);
    }

    const grindLive = this.controller.getGrindState();
    const manualLive = this.controller.getManualState();
    this.challenges.tick(PHYSICS.fixedDt, {
      time,
      player,
      board,
      grindTime: player.mode === 'grind' && grindLive.active ? grindLive.duration : 0,
      grindDistance: player.mode === 'grind' && grindLive.active ? grindLive.distance : 0,
      manualTime: player.mode === 'manual' && manualLive.active ? manualLive.duration : 0,
    });
    this.tutorial.tick(PHYSICS.fixedDt, player, snapshot);
    this.scoring.tick(PHYSICS.fixedDt);
    this.progression.tick(PHYSICS.fixedDt);
    this.sessionTick(PHYSICS.fixedDt);

    // Rolling replay buffer at 60 Hz (ReplaySystem throttles internally).
    const liveCamera = this.cameraView === 'third' ? this.thirdCamera.getTarget() : this.cameraRig.getTarget();
    const cameraTarget = { ...liveCamera, position: { ...liveCamera.position } } as CameraTarget;
    this.replay.record(
      { tick, time, player, board, camera: cameraTarget },
      this.pendingLabels.length ? this.pendingLabels.slice() : undefined,
    );
    this.pendingLabels.length = 0;

    this.simTick += 1;
    this.simTime += PHYSICS.fixedDt;
    if (this.hunt?.result) this.pauseGame();
  }

  private sessionTick(dt: number): void {
    const s = this.session as unknown as { tick?: (dt: number) => void };
    if (typeof s.tick === 'function') s.tick(dt);
  }

  /**
   * Keep world beacons readable from the player's eyes: never draw a start gate
   * around the skater who just spawned on it (it would fill the camera), and
   * drop any marker that sits inside the view frustum's near zone.
   */
  private visibleChallengeMarkers<T extends { kind: string; position: { x: number; y: number; z: number } }>(
    markers: readonly T[],
    playerPos: Readonly<{ x: number; y: number; z: number }>,
  ): T[] {
    const out: T[] = [];
    for (const m of markers) {
      const d = Math.hypot(m.position.x - playerPos.x, m.position.z - playerPos.z);
      if (m.kind === 'start' && d < 4.5) continue;
      if (d < 1.7) continue;
      out.push(m);
    }
    return out;
  }

  // =========================================================================
  // Flow transitions
  // =========================================================================

  private enterTitle(initial = false): void {
    this.operationCarry.hide();
    this.endHunt();
    if (!initial) this.operation?.deactivate();
    if (this.flow === 'replay') {
      this.replay.stop();
    }
    if (this.activeChallengeId) {
      this.challenges.cancel('title');
      this.activeChallengeId = null;
    }
    this.tutorial.stop();
    this.input.setEnabled(false);
    this.cameraRig.setEnabled(false);
    this.thirdCamera.setEnabled(false);
    this.rig.setVisible(false);
    this.input.exitPointerLock();
    this.flow = 'title';
    this.mode = 'free';
    this.accumulator = 0;
    this.orbitElapsed = 0;
    this.lastInterp = null;
    this.scoring.resetRun();
    this.trickFeed = [];
    this.session.clear();
    // The title orbit looks at Embarcadero Plaza, so its accent lights should be active.
    this.currentDistrict = 'plaza';
    this.applyDistrictLights('plaza');
    this.ui.setMenuData(this.buildMenuData());
    this.ui.showScreen('title');
    if (!initial) {
      this.progression.save();
    }
  }

  private beginPlay(spawn: SpawnPose, mode: GameMode, challengeId: string | null): void {
    this.operationCarry.hide();
    const wasPaused = this.flow === 'paused';
    if (mode !== 'hunted') this.endHunt();
    this.mode = mode;
    this.activeChallengeId = challengeId;
    this.scoring.resetRun();
    this.replay.clear();
    this.trickFeed = [];
    this.pendingLabels.length = 0;
    this.controller.reset(spawn, { emit: false });
    this.rig.reset();
    const ps = this.controller.getState();
    if (mode === 'hunted') {
      this.input.setHuntMode(true);
      this.huntView?.dispose();
      this.hunt = new Pursuit(this.physics, ps);
      this.huntView = new HuntView(this.hunt, this.scene, this.uiRoot);
      if (!this.previousCamera) {
        this.previousCamera = this.cameraView;
        this.cameraView = 'third';
      }
    }
    this.lastRollDistance = ps.distance;
    this.cameraRig.snapTo(ps, spawn.yaw);
    this.thirdCamera.snapTo(ps, spawn.yaw);
    this.cameraRig.setEnabled(this.cameraView === 'first');
    this.thirdCamera.setEnabled(this.cameraView === 'third');
    this.rig.setVisible(true);
    this.rigSetFirstPerson(this.cameraView === 'first');
    this.lastInterp = this.clonePresentation(this.controller.getInterpolated(0));
    this.flow = 'playing';
    this.accumulator = 0;
    this.lastInput = emptyInputSnapshot(this.simTick, this.simTime);
    this.playStartedAt = this.simTime;
    this.input.clearVirtual();
    this.input.setEnabled(true);
    this.ui.showScreen('none');

    const district = spawn.districtId ?? this.world.getDistrictAt(spawn.position) ?? this.currentDistrict;
    this.setDistrict(district, true);
    this.events.emit('game:started', { mode, challengeId: challengeId ?? undefined });
    if (wasPaused) this.events.emit('game:resumed');
    this.events.emit('player:spawned', {
      spawnId: `${mode}:spawn`,
      position: v3Clone(ps.position),
      districtId: this.currentDistrict,
    });

    void this.audio
      .unlock()
      .then(() => {
        if (!this.audio.isMusicPlaying() && this.settings.get().masterVolume > 0 && this.settings.get().musicVolume > 0) {
          this.audio.playMusic();
        }
      })
      .catch(() => undefined);
    this.pointerLockEverRequested = true;
    this.input.requestPointerLock();
    this.refreshMenuData();
  }

  private endHunt() {
    this.input.setHuntMode(false);
    this.huntView?.dispose();
    this.huntView = null;
    this.hunt = null;
    if (this.previousCamera) this.cameraView = this.previousCamera;
    this.previousCamera = null;
  }

  startHunted(): void {
    this.operation.deactivate();
    this.tutorial.stop();
    this.session.clear();
    this.beginPlay(this.world.mainSpawn, 'hunted', null);
  }

  startFreeSkate(): void {
    if (this.flow === 'loading') return;
    this.operation?.deactivate();
    if (this.activeChallengeId) {
      this.challenges.cancel('switch');
      this.activeChallengeId = null;
    }
    this.tutorial.stop();
    this.beginPlay(this.world.mainSpawn, 'free', null);
    this.ui.toast('Free skate — find a line.', 'info', 2.2);
  }

  /** Public hook used by OPERATION KICKFLIP to enter gameplay at a mission/gate pose. */
  beginOperationPlay(spawn: SpawnPose): void {
    if (this.flow === 'loading') return;
    this.audio.setExternalMusic(true);
    if (this.activeChallengeId) {
      this.challenges.cancel('switch');
      this.activeChallengeId = null;
    }
    this.tutorial.stop();
    if (this.flow === 'replay') this.replay.stop();
    if (this.flow === 'paused') this.ui.showScreen('none');
    this.beginPlay(spawn, 'free', null);
  }

  /** Complete an Operation mission and grant existing-layer challenge/score-independent rewards. */
  finishOperationMission(result: import('./contracts').MissionResult): void {
    this.refreshMenuData();
    this.progression.save();
    void result;
  }

  startTutorial(): void {
    if (this.flow === 'loading') return;
    if (this.activeChallengeId) {
      this.challenges.cancel('switch');
      this.activeChallengeId = null;
    }
    this.tutorial.stop();
    this.beginPlay(this.world.mainSpawn, 'tutorial', null);
    this.tutorial.start();
  }

  startChallenge(id: string): boolean {
    if (this.flow === 'loading') return false;
    const def = this.challenges.definitions.find((d) => d.id === id);
    if (!def) {
      this.ui.toast('That challenge is not available.', 'warning');
      return false;
    }
    const card = this.challenges.getCard(id);
    if (card && card.status === 'locked') {
      this.ui.toast(card.lockedReason ? `Locked — ${card.lockedReason}` : 'Complete the earlier challenge first.', 'warning', 3.2);
      return false;
    }
    if (this.activeChallengeId) {
      this.challenges.cancel('switch');
      this.activeChallengeId = null;
    }
    this.tutorial.stop();
    const spawn: SpawnPose = def.start
      ? { ...def.start, districtId: def.start.districtId ?? (def.districtId !== 'any' ? def.districtId : undefined) }
      : this.world.mainSpawn;
    const started = this.challenges.start(id);
    if (!started) {
      this.ui.toast('Could not start that challenge.', 'warning');
      return false;
    }
    this.beginPlay(spawn, 'challenge', id);
    this.events.emit('ui:toast', { text: `Challenge: ${def.name}`, tone: 'info', duration: 2.8 });
    return true;
  }

  cancelChallenge(): void {
    if (!this.activeChallengeId) return;
    this.challenges.cancel('cancelled');
    this.activeChallengeId = null;
    if (this.mode === 'challenge') this.mode = this.tutorial.isActive() ? 'tutorial' : 'free';
    this.refreshMenuData();
    this.ui.toast('Challenge cancelled.', 'info', 2);
  }

  pauseGame(screen: PauseScreen = 'pause'): void {
    if (screen === 'pause' && this.operation?.isBlockingOverlay()) return;
    if (this.flow === 'paused') {
      this.ui.setMenuData(this.buildMenuData());
      this.ui.showScreen(screen);
      return;
    }
    if (this.flow !== 'playing') return;
    this.flow = 'paused';
    if (this.hunt) {
      this.hunt.aiming = false;
      this.hunt.preview = null;
    }
    this.operation?.onPause();
    this.input.setEnabled(false);
    this.cameraRig.setEnabled(false);
    this.thirdCamera.setEnabled(false);
    this.input.exitPointerLock();
    this.events.emit('game:paused');
    this.refreshMenuData();
    this.ui.showScreen(screen);
    this.scoring.bankCombo();
    this.progression.save();
  }

  resumeGame(): void {
    if (this.flow !== 'paused') return;
    if (this.hunt?.result) return this.returnToTitle();
    this.flow = 'playing';
    this.accumulator = 0;
    this.lastInput = emptyInputSnapshot(this.simTick, this.simTime);
    this.input.clearVirtual();
    this.input.setEnabled(true);
    this.cameraRig.setEnabled(this.cameraView === 'first');
    this.thirdCamera.setEnabled(this.cameraView === 'third');
    this.ui.showScreen('none');
    this.operation?.onResume();
    this.events.emit('game:resumed');
    void this.audio.unlock().then(() => {
      if (!this.audio.isMusicPlaying()) this.audio.playMusic();
    }).catch(() => undefined);
    this.pointerLockEverRequested = true;
    this.input.requestPointerLock();
  }

  restartRun(): void {
    if (this.flow === 'loading' || this.flow === 'title' || this.flow === 'replay') return;
    if (this.hunt) return this.startHunted();
    const challengeId = this.activeChallengeId;
    const wasTutorial = this.tutorial.isActive();
    if (challengeId) {
      this.challenges.cancel('restart');
      this.activeChallengeId = null;
    }
    this.tutorial.stop();
    let spawn: SpawnPose = this.world.mainSpawn;
    if (challengeId) {
      const def = this.challenges.definitions.find((d) => d.id === challengeId);
      if (def) {
        spawn = def.start ?? this.world.mainSpawn;
        if (this.challenges.start(challengeId)) {
          this.beginPlay(spawn, 'challenge', challengeId);
        } else {
          this.beginPlay(spawn, 'free', null);
        }
      } else {
        this.beginPlay(spawn, 'free', null);
      }
    } else {
      this.beginPlay(spawn, wasTutorial ? 'tutorial' : 'free', null);
      if (wasTutorial) this.tutorial.start();
    }
    this.ui.toast('Run restarted — fresh legs.', 'info', 2);
  }

  returnToTitle(): void {
    if (this.flow === 'loading') return;
    this.enterTitle(false);
  }

  restartTutorial(): void {
    if (this.flow !== 'playing') return;
    if (this.activeChallengeId) {
      this.challenges.cancel('switch');
      this.activeChallengeId = null;
    }
    this.tutorial.start();
    this.ui.toast('Tutorial restarted.', 'info', 2);
  }

  placeMarker(): void {
    if (this.flow !== 'playing' || this.hunt) return;
    const ps = this.controller.getState();
    if (!ps.grounded && ps.mode !== 'manual') {
      this.ui.toast('Land before planting a marker.', 'info', 1.8);
      return;
    }
    if (ps.mode === 'bail') return;
    const marker = this.session.place(
      { position: v3Clone(ps.position), yaw: ps.yaw, districtId: this.currentDistrict, label: 'Session marker' },
      this.currentDistrict,
    );
    if (!marker) {
      this.ui.toast('Marker limit reached.', 'warning', 2);
      return;
    }
    this.refreshMenuData();
  }

  returnMarker(): void {
    if (this.flow !== 'playing' || this.hunt) return;
    const active = this.session.getActive();
    if (!active) {
      this.ui.toast('No session marker yet — press T to place one.', 'info', 2.4);
      return;
    }
    const spawn = this.session.getSpawn(active.id);
    if (!spawn) return;
    this.controller.reset(spawn, { emit: false, preserveRun: true });
    this.cameraRig.snapTo(this.controller.getState(), spawn.yaw);
    this.thirdCamera.snapTo(this.controller.getState(), spawn.yaw);
    this.session.notifyReturned(active);
    this.cancelActiveComboOnTeleport();
    if (spawn.districtId) this.setDistrict(spawn.districtId);
    this.pointerLockEverRequested = true;
    this.input.requestPointerLock();
  }

  private cancelActiveComboOnTeleport(): void {
    const sc = this.scoring as unknown as { cancelCombo?: (penalty?: boolean) => void };
    const state = this.scoring.getState();
    if (state.combo.active) {
      if (typeof sc.cancelCombo === 'function') {
        sc.cancelCombo(false);
      } else if (typeof (this.scoring as unknown as { loseCombo?: (reason: string) => void }).loseCombo === 'function') {
        (this.scoring as unknown as { loseCombo: (reason: string) => void }).loseCombo('marker');
      }
    }
  }

  fastTravel(districtId: DistrictId): void {
    if (this.hunt) return;
    if (this.flow === 'loading') return;
    if (this.activeChallengeId) {
      this.ui.toast('Finish or cancel the active challenge before travelling.', 'warning', 2.8);
      return;
    }
    const spawn = this.world.getFastTravelSpawn(districtId);
    if (this.flow === 'title') {
      this.tutorial.stop();
      this.beginPlay(spawn, 'free', null);
      this.ui.toast(`${DISTRICT_BY_ID[districtId].name} — ${DISTRICT_BY_ID[districtId].tagline}`, 'info', 3);
      return;
    }
    this.scoring.resetRun();
    this.replay.clear();
    this.controller.reset(spawn, { emit: false });
    this.cameraRig.snapTo(this.controller.getState(), spawn.yaw);
    this.setDistrict(districtId, true);
    this.trickFeed = [];
    if (this.flow === 'paused') {
      this.resumeGame();
    } else {
      this.pointerLockEverRequested = true;
      this.input.requestPointerLock();
    }
    this.ui.toast(`${DISTRICT_BY_ID[districtId].name} — ${DISTRICT_BY_ID[districtId].tagline}`, 'info', 3);
  }

  // =========================================================================
  // Replay flow
  // =========================================================================

  startReplay(): boolean {
    if (this.hunt) return false;
    if (this.flow !== 'playing') return false;
    if (!this.replay.canReplay()) {
      this.ui.toast('Ride for a second first — the tape is still blank.', 'info', 2.4);
      return false;
    }
    this.flow = 'replay';
    this.operationCarry.hide();
    this.operation.viewmodel.setVisible(false);
    this.replayKeys.clear();
    this.replayDrag.active = false;
    this.replayDrag.dx = 0;
    this.replayDrag.dy = 0;
    this.input.setEnabled(false);
    this.cameraRig.setEnabled(false);
    this.thirdCamera.setEnabled(false);
    this.input.exitPointerLock();
    const ok = this.replay.start();
    if (!ok) {
      this.flow = 'playing';
      this.input.setEnabled(true);
      this.cameraRig.setEnabled(this.cameraView === 'first');
      this.thirdCamera.setEnabled(this.cameraView === 'third');
      return false;
    }
    this.input.setEnabled(false);
    return true;
  }

  exitReplay(): void {
    if (this.flow !== 'replay') return;
    this.replay.stop();
    this.replayKeys.clear();
    this.replayDrag.active = false;
    const first = this.cameraView === 'first';
    this.rigSetFirstPerson(first);
    this.cameraRig.setEnabled(first);
    this.thirdCamera.setEnabled(!first);
    if (first) {
      this.cameraRig.applyTarget(this.cameraRig.getTarget() as CameraTarget);
      this.applyLookDownFraming(this.cameraRig.getTarget().pitch);
    } else {
      this.thirdCamera.applyTarget(this.thirdCamera.getTarget() as CameraTarget);
      this.applyLookDownFraming(0);
    }
    this.rig.setVisible(true);
    this.flow = 'playing';
    this.accumulator = 0;
    this.lastInput = emptyInputSnapshot(this.simTick, this.simTime);
    this.input.clearVirtual();
    this.input.setEnabled(true);
    this.ui.showScreen('none');
    this.pointerLockEverRequested = true;
    this.input.requestPointerLock();
  }

  private replayToggle(): void {
    if (this.flow === 'replay') this.replay.togglePlay();
  }
  private replaySeek(fraction: number): void {
    if (this.flow === 'replay') this.replay.seek(clamp01(fraction));
  }
  private replayCamera(): void {
    if (this.flow === 'replay') this.replay.cycleCamera();
  }
  private replaySpeed(): void {
    if (this.flow === 'replay') this.replay.cycleSpeed();
  }
  private replayRestart(): void {
    if (this.flow === 'replay') this.replay.restart();
  }

  // =========================================================================
  // District / audio / rig helpers
  // =========================================================================

  private setDistrict(id: DistrictId, force = false): void {
    if (!force && id === this.currentDistrict) return;
    this.currentDistrict = id;
    this.applyDistrictLights(id);
    this.progression.markDistrictVisited(id);
    this.events.emit('district:entered', { districtId: id, name: DISTRICT_BY_ID[id].name });
  }

  /**
   * Forward rendering evaluates every visible PointLight for every lit pixel.
   * The city has 2–3 local accent lights per district; keeping the other
   * districts' lights disabled cuts the active point-light count from 13 to 3.
   * Inactive dummy lights keep the total at a constant 3 so shaders do not
   * recompile while rolling between districts.
   */
  private setupDistrictLights(): void {
    const lights: THREE.PointLight[] = [];
    this.scene.traverse((obj) => {
      if ((obj as THREE.PointLight).isPointLight) lights.push(obj as THREE.PointLight);
    });
    for (const light of lights) {
      let node: THREE.Object3D | null = light;
      let district: DistrictId | null = null;
      while (node && node !== this.world.root) {
        if (node.name.startsWith('district:')) {
          const id = node.name.slice('district:'.length) as DistrictId;
          if (DISTRICT_IDS.includes(id)) district = id;
          break;
        }
        node = node.parent;
      }
      if (!district) continue;
      const list = this.districtLights.get(district) ?? [];
      list.push(light);
      this.districtLights.set(district, list);
    }
    for (let i = 0; i < Game.ACTIVE_POINT_LIGHTS; i++) {
      const dummy = new THREE.PointLight(0x000000, 0, 1, 2);
      dummy.name = `dummyPointLight:${i}`;
      dummy.visible = false;
      this.scene.add(dummy);
      this.dummyLights.push(dummy);
    }
    this.applyDistrictLights(this.currentDistrict);
  }

  private applyDistrictLights(id: DistrictId): void {
    if (this.districtLights.size === 0) return;
    const active = (this.districtLights.get(id) ?? []).slice(0, Game.ACTIVE_POINT_LIGHTS);
    for (const [districtId, list] of this.districtLights) {
      for (const light of list) light.visible = districtId === id && active.includes(light);
    }
    const missing = Math.max(0, Game.ACTIVE_POINT_LIGHTS - active.length);
    for (let i = 0; i < this.dummyLights.length; i++) {
      this.dummyLights[i].visible = i < missing;
    }
  }

  private applyRigColors(): void {
    if (!this.rig) return;
    const view = this.progression.getView(this.challenges.definitions.length);
    const deck = view.decks.find((d) => d.equipped) ?? view.decks[0];
    const wheel = view.wheels.find((w) => w.equipped) ?? view.wheels[0];
    this.rig.setColors({
      deckPrimary: deck?.primary,
      deckAccent: deck?.accent,
      grip: deck?.grip ?? '#171514',
      wheel: wheel?.color,
      shirt: view.clothing.shirt,
      pants: view.clothing.pants,
      shoes: view.clothing.shoes,
      hat: view.clothing.hat,
    });
  }

  private rigSetFirstPerson(firstPerson: boolean): void {
    const rig = this.rig as unknown as { setFirstPerson?: (v: boolean) => void };
    if (typeof rig.setFirstPerson === 'function') rig.setFirstPerson(firstPerson);
    this.applyLookDownFraming(0);
  }

  private addCameraLook(dx: number, dy: number): void {
    if (this.cameraView === 'third') this.thirdCamera.addLook(dx, dy);
    else this.cameraRig.addLook(dx, dy);
  }

  /** Advance whichever gameplay camera is active and apply it to the shared render camera. */
  private updateRideCamera(dt: number, player: Readonly<PlayerState>, board: Readonly<BoardState>): void {
    const opts = { steer: this.lastInput.steer, speed: player.speed, mode: player.mode };
    if (this.cameraView === 'third') {
      const combat = this.operation?.isOperationMode();
      this.thirdCamera.update(dt, player, board, { ...opts, shoulderView: !!this.hunt || combat, holdLook: this.hunt?.aiming || combat });
      this.applyLookDownFraming(0);
    } else {
      const target = this.cameraRig.update(dt, player, board, opts);
      this.cameraRig.applyTarget(target);
      this.applyLookDownFraming(this.hunt ? 0 : target.pitch);
    }
  }

  /**
   * Switch between the first-person head camera and the third-person spring-arm
   * camera. The simulation is untouched; both rigs snap to the current pose so
   * the cut is immediate and clean.
   */
  toggleCameraView(view?: 'first' | 'third'): void {
    if (this.flow !== 'playing' && this.flow !== 'paused') return;
    const next = view ?? (this.cameraView === 'first' ? 'third' : 'first');
    if (next === this.cameraView) {
      if (view) this.ui.toast(next === 'third' ? 'Third-person camera' : 'First-person camera', 'info', 1.4);
      return;
    }
    this.cameraView = next;
    try {
      if (!this.hunt) safeStorage()?.setItem('griptape:cameraView', next);
    } catch {
      /* ignore storage errors */
    }
    const ps = this.controller.getState();
    const live = this.flow !== 'paused';
    if (next === 'third') {
      this.thirdCamera.snapTo(ps, ps.yaw);
      this.thirdCamera.setEnabled(live);
      this.cameraRig.setEnabled(false);
      this.rigSetFirstPerson(false);
      this.applyLookDownFraming(0);
    } else {
      this.cameraRig.snapTo(ps, ps.yaw);
      this.cameraRig.setEnabled(live);
      this.thirdCamera.setEnabled(false);
      this.rigSetFirstPerson(true);
    }
    if (this.flow === 'playing' && this.lastInterp) {
      this.updateRideCamera(0, this.lastInterp.player, this.lastInterp.board);
      this.rig.setVisible(true);
    }
    this.refreshMenuData();
    this.ui.toast(next === 'third' ? 'Third-person camera' : 'First-person camera', 'info', 1.4);
  }

  private applyLookDownFraming(pitch: number): void {
    // 0 looking ahead, 1 staring straight down at the deck.
    const amount = clamp01((-pitch - 0.72) / 0.35);
    const rig = this.rig as unknown as { setLookDown?: (v: number) => void };
    if (typeof rig.setLookDown === 'function') rig.setLookDown(amount);
  }

  private updateAudio(dt: number, player: Readonly<PlayerState>): void {
    const grind = this.controller.getGrindState();
    const state: AudioListenerState = {
      position: v3Clone(player.position),
      velocity: v3Clone(player.velocity),
      speed: player.speed,
      grounded: player.grounded,
      surface: player.surface,
      grinding: player.mode === 'grind',
      grindSurface: player.mode === 'grind' ? (this.grindSurfaceById(player.grindTargetId) ?? 'metal') : null,
      sliding: player.sliding,
      crouching: player.crouch > 0.35,
      mode: player.mode,
      airTime: player.airTime,
      districtId: this.currentDistrict,
    };
    void grind;
    this.audio.setListenerState(state);
    this.audio.update(dt);
  }

  private grindSurfaceById(id: string | null): 'metal' | 'concrete' | 'marble' | 'wood' | null {
    if (!id) return null;
    const g = this.world.grinds.find((t) => t.id === id);
    return g ? g.surface : null;
  }

  // =========================================================================
  // HUD / menu data
  // =========================================================================

  private clonePresentation(p: InterpolatedPlayer): InterpolatedPlayer {
    return {
      player: clonePlayer(p.player),
      board: cloneBoard(p.board),
      alpha: p.alpha,
    };
  }

  private buildHudState(fps: number): HudState {
    const interp = this.lastInterp ?? this.controller.getInterpolated(0);
    const player = interp.player;
    const scoreState = this.scoring.getState();
    const combo = scoreState.combo;
    const grindState = this.controller.getGrindState();
    const entries = combo.entries;
    const comboScore = combo.active ? this.scoring.getComboScore() : 0;

    let currentTrick: HudState['currentTrick'] = null;
    const active = this.controller.getActiveTrick();
    if (active && active.status === 'active') {
      currentTrick = { name: active.name, progress: active.progress, quality: active.quality };
    } else if (player.mode === 'grind') {
      currentTrick = { name: grindState.trick, progress: grindState.progress, quality: 1 };
    } else if (player.mode === 'manual') {
      currentTrick = { name: player.manualKind === 'nose' ? 'Nose Manual' : 'Manual', progress: 0, quality: 1 };
    }

    const balanceVisible = player.mode === 'grind' || player.mode === 'manual';
    const balanceKind: HudState['balance']['kind'] =
      player.mode === 'grind' ? grindState.trick : player.mode === 'manual' ? (player.manualKind === 'nose' ? 'nose' : 'manual') : 'none';

    const progInfo = this.progression.getLevelInfo();
    const collectedMap = this.challenges.getCollected();
    let collectedCount = 0;
    for (const arr of Object.values(collectedMap)) collectedCount += arr.length;
    let collectibleTotal = 0;
    for (const def of this.challenges.definitions) collectibleTotal += def.collectibles?.length ?? 0;

    const view = this.progression.getView(this.challenges.definitions.length);

    let hint: string | null = null;
    if (this.settings.get().showHints && this.flow === 'playing' && !this.tutorial.isActive()) {
      if (this.hunt) {
        hint = this.hunt.aiming ? (this.hunt.preview ? 'Release to throw' : 'No landing in range')
          : this.lastInput.gamepadActive ? 'Right stick aim · L3 blast · Hold Back to aim throw · R3 pulse'
          : 'Mouse aim · Left click blast · Hold right click to aim throw · R pulse · J/K/L tricks · P camera';
      } else if (!this.operation?.isOperationMode() && this.simTime - this.playStartedAt < 22) {
        hint = 'W push · A/D carve · hold + release SPACE to ollie · LMB flip · hold C manual · pop then F grind · P camera';
      }
    }

    const stance = player.switchStance
      ? 'Switch'
      : player.stanceVisual === 'goofy'
        ? 'Goofy'
        : 'Regular';

    const replayHud: ReplayHudState | null = this.flow === 'replay' ? this.replay.getHud() : null;
    const tutorialHud = this.tutorial.getHudState();
    const challengeHud = this.challenges.getHudChallenge();

    return {
      score: scoreState.totalScore,
      bestCombo: scoreState.bestCombo,
      comboScore,
      multiplier: combo.multiplier,
      comboActive: combo.active,
      comboTimer: combo.timer,
      comboTimerMax: combo.maxTimer,
      comboEntries: entries.map((e) => ({ name: e.name, points: Math.round(e.points) })),
      comboPhase: combo.phase,
      currentTrick,
      speedKmh: player.speed * 3.6,
      speedMs: player.speed,
      mode: player.mode,
      stance,
      surface: player.surface,
      balance: {
        visible: balanceVisible,
        value: player.balance,
        danger: player.balanceDanger,
        kind: balanceKind,
      },
      charge: player.jumpCharge,
      grounded: player.grounded,
      challenge: challengeHud,
      marker: this.session.getHudState(),
      trickFeed: this.trickFeed.slice(-6),
      hint,
      districtId: this.currentDistrict,
      districtName: DISTRICT_BY_ID[this.currentDistrict]?.name ?? this.currentDistrict,
      tutorial: tutorialHud,
      replay: replayHud,
      progression: {
        xp: view.xp,
        level: view.level,
        progress: view.levelProgress,
        title: view.title,
      },
      collectibles: { collected: collectedCount, total: collectibleTotal },
      fps: Math.round(fps),
    };
  }

  private buildMenuData(): UiMenuData {
    const total = this.challenges.definitions.length;
    const view = this.progression.getView(total);
    const cards: ChallengeCard[] = [];
    for (const def of this.challenges.definitions) {
      const card = this.challenges.getCard(def.id);
      if (card) {
        cards.push({ ...card, active: this.activeChallengeId === def.id });
      }
    }
    const currentTrack = this.audio.getCurrentTrack();
    return {
      hunt: this.hunt ? { result: this.hunt.result, seconds: this.hunt.time, repelled: this.hunt.repelled, lives: this.hunt.lives } : undefined,
      challenges: cards,
      progression: view,
      districts: DISTRICTS.map((d) => ({ id: d.id, name: d.name, tagline: d.tagline })),
      tracks: this.audio.getTracks(),
      currentTrackId: currentTrack?.id ?? null,
      musicPlaying: this.audio.isMusicPlaying(),
      activeChallengeId: this.activeChallengeId,
      currentDistrictId: this.currentDistrict,
      replayAvailable: this.replay.canReplay(),
      version: VERSION,
    };
  }

  private refreshMenuData(): void {
    if (!this.ui) return;
    this.ui.setMenuData(this.buildMenuData());
  }

  // =========================================================================
  // UI bridge
  // =========================================================================

  private makeOperationContext(): OperationContext {
    return {
      scene: this.scene,
      camera: this.cameraRig.camera,
      physics: this.physics,
      controller: this.controller,
      input: this.input,
      events: this.events,
      settings: this.settings,
      uiRoot: this.uiRoot,
      audio: this.audio,
      world: this.world,
      getFlow: () => this.flow,
      getCameraView: () => this.cameraView,
      toast: (text, tone = 'info', duration = 2.8) => this.ui.toast(text, tone, duration),
      playCue: (cue, intensity = 1) => {
        try {
          this.audio.playCue(cue as never, intensity);
        } catch {
          /* unknown cue: ignore */
        }
      },
      beginOperationPlay: (spawn) => this.beginOperationPlay(spawn),
      pauseGame: (screen = 'pause') => this.pauseGame(screen as PauseScreen),
      resumeGame: () => this.resumeGame(),
      requestPointerLock: () => this.input.requestPointerLock(),
      exitPointerLock: () => this.input.exitPointerLock(),
      setInputEnabled: (enabled) => this.input.setEnabled(enabled),
      startFreeSkate: () => this.startFreeSkate(),
      returnToTitle: () => this.returnToTitle(),
      openUiScreen: (screen) => {
        if (this.flow === 'playing') this.pauseGame(screen as PauseScreen);
        else {
          this.refreshMenuData();
          this.ui.showScreen(screen);
        }
      },
      startReplay: () => this.startReplay(),
      cycleMusicTrack: () => {
        try {
          const tracks = this.audio.getTracks();
          if (!tracks.length) return;
          const cur = this.audio.getCurrentTrack();
          const idx = tracks.findIndex((t) => t.id === (cur?.id ?? ''));
          const next = tracks[(idx + 1) % tracks.length];
          this.audio.selectTrack(next.id);
          if (!this.audio.isMusicPlaying()) this.audio.playMusic();
          this.ui.toast(`Radio: ${next.title}`, 'info', 2);
          this.refreshMenuData();
        } catch {
          /* ignore */
        }
      },
      getFastTravelSpawn: (districtId) => this.world.getFastTravelSpawn(districtId),
    };
  }

  private makeBridge(): UiBridge {
    return {
      startHunted: () => this.startHunted(),
      openOperation: () => this.operation.openModeSelect(),
      startFreeSkate: () => this.startFreeSkate(),
      startTutorial: () => this.startTutorial(),
      startChallenge: (id) => {
        this.startChallenge(id);
      },
      cancelChallenge: () => this.cancelChallenge(),
      resumeGame: () => this.resumeGame(),
      pauseGame: () => this.pauseGame('pause'),
      restartRun: () => this.restartRun(),
      returnToTitle: () => this.returnToTitle(),
      fastTravel: (districtId) => this.fastTravel(districtId),
      placeMarker: () => this.placeMarker(),
      returnMarker: () => this.returnMarker(),
      equipDeck: (id) => {
        const ok = this.progression.equipDeck(id);
        if (ok) this.applyRigColors();
        this.refreshMenuData();
        return ok;
      },
      equipWheel: (id) => {
        const ok = this.progression.equipWheel(id);
        if (ok) this.applyRigColors();
        this.refreshMenuData();
        return ok;
      },
      equipClothing: (colors) => {
        const ok = this.progression.equipClothing(colors);
        if (ok) this.applyRigColors();
        this.refreshMenuData();
        return ok;
      },
      selectMusicTrack: (id) => {
        void this.audio.unlock().then(() => {
          this.audio.selectTrack(id);
          if (!this.audio.isMusicPlaying()) this.audio.playMusic();
          this.refreshMenuData();
        }).catch(() => undefined);
      },
      toggleMusic: () => {
        void this.audio.unlock().then(() => {
          this.audio.toggleMusic();
          this.refreshMenuData();
        }).catch(() => undefined);
      },
      replayStart: () => {
        this.startReplay();
      },
      replayExit: () => this.exitReplay(),
      replayToggle: () => this.replayToggle(),
      replayRestart: () => this.replayRestart(),
      replaySeek: (f) => this.replaySeek(f),
      replayCamera: () => this.replayCamera(),
      replaySpeed: () => this.replaySpeed(),
      getMenuData: () => this.buildMenuData(),
      getAudio: () => this.audio,
      getSettings: () => this.settings,
    };
  }

  // =========================================================================
  // Debug harness
  // =========================================================================

  getDebugApi(): GriptapeDebugApi {
    this.debugMode = true;
    // Developer inspection hooks (used by QA scripts); harmless in production.
    (window as unknown as { __GT_DEBUG__?: unknown }).__GT_DEBUG__ = {
      scene: this.scene,
      rig: this.rig,
      controller: this.controller,
      camera: this.cameraRig.camera,
      firstPersonCamera: this.cameraRig,
      thirdPersonCamera: this.thirdCamera,
      dynamicProps: this.dynamicProps,
      operation: this.operation,
      operationUI: (this.operation as unknown as { ui?: unknown })?.ui,
      workbench: (this.operation as unknown as { workbench?: unknown })?.workbench,
    };
    return {
      get ready() {
        return true;
      },
      getState: () => this.debugState(),
      getLastInput: () => this.lastInput,
      getChallenges: () => this.buildMenuData().challenges,
      getWorld: () => ({
        districts: [...DISTRICT_IDS],
        spawns: this.world.spawns.map((s) => ({ id: s.id, label: s.label ?? s.id, districtId: s.districtId ?? null, position: { ...s.position } })),
        landmarks: this.world.landmarks.map((l) => ({ ...l, position: { ...l.position } })),
        obstacles: this.world.obstacles.map((o) => ({ ...o, position: { ...o.position } })),
        grinds: this.world.grinds.map((g) => ({ id: g.id, start: { ...g.start }, end: { ...g.end }, surface: g.surface })),
        colliderCount: this.world.colliders.length,
      }),
      startFreeSkate: () => this.startFreeSkate(),
      startTutorial: () => this.startTutorial(),
      startChallenge: (id) => this.startChallenge(id),
      cancelChallenge: () => this.cancelChallenge(),
      pause: (screen = 'pause') => this.pauseGame(screen),
      resume: () => this.resumeGame(),
      restartRun: () => this.restartRun(),
      returnToTitle: () => this.returnToTitle(),
      showScreen: (screen) => this.debugShowScreen(screen),
      teleport: (districtId) => this.fastTravel(districtId),
      teleportPose: (pose) => this.teleportPose(pose),
      placeMarker: () => this.placeMarker(),
      returnMarker: () => this.returnMarker(),
      setVirtualAction: (action, down) => {
        this.input.setVirtualAction(action, down);
      },
      pulseAction: (action) => {
        this.input.pulseAction(action);
      },
      setVirtualAxes: (steer, pushAxis, brakeAxis) => {
        this.input.setVirtualAxes(steer, pushAxis, brakeAxis);
      },
      injectLook: (dx, dy) => {
        this.input.injectLook(dx, dy);
      },
      clearVirtual: () => this.input.clearVirtual(),
      advance: (seconds) => this.debugAdvance(seconds),
      toggleCamera: () => this.toggleCameraView(),
      setCameraView: (view) => this.toggleCameraView(view),
      startReplay: () => this.startReplay(),
      exitReplay: () => this.exitReplay(),
      replayToggle: () => this.replayToggle(),
      replaySeek: (f) => this.replaySeek(f),
      replayCamera: () => this.replayCamera(),
      replaySpeed: () => this.replaySpeed(),
      setSetting: (key, value) => {
        this.settings.set(key as keyof GameSettings, value as never);
      },
      getMenuItemIds: () => this.getMenuItems(),
      // OPERATION KICKFLIP helpers
      startOperationMode: (mode, options) => this.operation.startMode(mode, options),
      startOperationMission: (missionId) => this.operation.startMission(missionId),
      openOperationModeSelect: () => this.operation.openModeSelect(),
      openOperationCampaign: () => this.operation.openCampaignMap(),
      openOperationGarage: () => this.operation.openGarage(),
      openOperationWorkbench: (weaponId) => this.operation.openWorkbench(weaponId),
      closeOperationWorkbench: () => this.operation.closeWorkbench(),
      getOperationState: () => this.operation.getDebugState(),
      getOperationHud: () => this.operation.getHudState(),
      setOperationInput: (input) => this.operation.setDebugInput(input),
      loadOperationWeapon: (weaponId) => this.operation.loadWeapon(weaponId),
    };
  }

  private debugShowScreen(screen: 'title' | 'none' | 'pause' | 'challenges' | 'settings' | 'controls' | 'customize' | 'credits'): void {
    if (screen === 'title') {
      this.enterTitle(false);
      return;
    }
    if (screen === 'none') {
      if (this.flow === 'paused') this.resumeGame();
      else this.ui.showScreen('none');
      return;
    }
    if (this.flow === 'playing') {
      this.pauseGame(screen);
    } else if (this.flow === 'paused') {
      this.refreshMenuData();
      this.ui.showScreen(screen);
    } else {
      this.refreshMenuData();
      this.ui.showScreen(screen);
    }
  }

  private teleportPose(pose: SpawnPose): void {
    if (!pose || !pose.position) return;
    const district = pose.districtId ?? this.world.getDistrictAt(pose.position) ?? this.currentDistrict;
    const spawn: SpawnPose = { ...pose, districtId: district };
    this.scoring.resetRun();
    this.replay.clear();
    this.controller.reset(spawn, { emit: false });
    this.cameraRig.snapTo(this.controller.getState(), spawn.yaw);
    this.lastInterp = this.clonePresentation(this.controller.getInterpolated(0));
    this.setDistrict(district, true);
    if (this.flow === 'title' || this.flow === 'paused') this.beginPlay(spawn, 'free', null);
    this.events.emit('player:spawned', { spawnId: 'debug:teleport', position: v3Clone(spawn.position), districtId: district });
  }

  private debugAdvance(seconds: number): void {
    const total = clamp(seconds, 0, 30);
    if (this.flow !== 'playing') return;
    const ticks = Math.round(total / PHYSICS.fixedDt);
    for (let i = 0; i < ticks; i++) {
      const snap = this.input.sample(this.simTick, this.simTime);
      this.stepSimulation(snap);
      if (this.flow !== 'playing') break;
    }
    if (this.flow === 'playing') {
      const interp = this.clonePresentation(this.controller.getInterpolated(0));
      this.lastInterp = interp;
      // Apply any injected look deltas without resetting free-look offsets.
      this.updateRideCamera(0, interp.player, interp.board);
    }
    this.lastHud = this.buildHudState(this.perf.getSnapshot().fps);
  }

  private getMenuItems(): string[] {
    const ids: string[] = [];
    this.uiRoot.querySelectorAll<HTMLElement>('[data-testid]').forEach((el) => {
      const id = el.getAttribute('data-testid');
      if (id) ids.push(id);
    });
    return ids;
  }

  private debugState(): DebugSnapshot {
    const interp = this.lastInterp ?? this.clonePresentation(this.controller.getInterpolated(0));
    const snap = this.perf ? this.perf.getSnapshot() : null;
    const hud = this.buildHudState(snap?.fps ?? 60);
    const ps = this.controller.getState();
    const bs = this.controller.getBoard();
    return {
      ready: this.flow !== 'loading',
      flow: this.flow,
      mode: this.mode,
      screen: this.ui.getScreen(),
      tick: this.simTick,
      simTime: this.simTime,
      alpha: this.accumulator / PHYSICS.fixedDt,
      player: clonePlayer({ ...interp.player, ...ps, position: v3Clone(ps.position) }),
      board: cloneBoard({ ...interp.board, ...bs, position: v3Clone(bs.position), quaternion: { ...bs.quaternion } }),
      score: JSON.parse(JSON.stringify(this.scoring.getState())) as ScoreState,
      hud,
      districtId: this.currentDistrict,
      activeChallengeId: this.activeChallengeId,
      cameraView: this.cameraView,
      markers: this.session.getMarkers().length,
      replayActive: this.flow === 'replay',
      replayAvailable: this.replay.canReplay(),
      pointerLocked: this.input.isPointerLocked(),
      audioUnlocked: this.audio.isUnlocked,
      fps: snap?.fps ?? 0,
      drawCalls: snap?.drawCalls ?? 0,
      triangles: snap?.triangles ?? 0,
      geometries: snap?.geometries ?? 0,
      textures: snap?.textures ?? 0,
      errors: [...this.errors],
    };
  }

  // =========================================================================
  // Disposal (dev/tests)
  // =========================================================================

  dispose(): void {
    this.endHunt();
    window.removeEventListener('resize', this.onResizeBound);
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('error', this.onErrorBound);
    window.removeEventListener('unhandledrejection', this.onRejectionBound);
    window.removeEventListener('pointerdown', this.onFirstGestureBound);
    window.removeEventListener('keydown', this.onFirstGestureBound);
    document.removeEventListener('pointerlockchange', this.onPointerLockBound);
    document.removeEventListener('visibilitychange', this.onVisibilityBound);
    this.input?.dispose();
    this.audio?.dispose();
    this.challenges?.dispose();
    this.tutorial?.dispose();
    this.progression?.dispose();
    this.scoring?.dispose();
    this.replay?.dispose();
    this.operationCarry?.dispose();
    this.operation?.dispose();
    this.rig?.dispose();
    this.dynamicProps?.dispose();
    this.effects?.dispose();
    this.challengeMarkers?.dispose();
    this.lighting?.dispose();
    this.physicsDebug?.dispose();
    this.physics?.dispose();
    this.cameraRig?.dispose();
    this.renderer?.dispose();
    this.ui?.dispose();
  }
}

function snapshotNeedsLook(s: InputSnapshot): boolean {
  return s.lookX !== 0 || s.lookY !== 0;
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => resolve());
    else setTimeout(resolve, 0);
  });
}

function safeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
  } catch {
    /* ignore */
  }
  return null;
}

function clonePlayer(p: Readonly<PlayerState>): PlayerState {
  return {
    ...p,
    position: { ...p.position },
    velocity: { ...p.velocity },
    groundNormal: { ...p.groundNormal },
  };
}

function cloneBoard(b: Readonly<BoardState>): BoardState {
  return {
    ...b,
    position: { ...b.position },
    velocity: { ...b.velocity },
    quaternion: { ...b.quaternion },
  };
}
