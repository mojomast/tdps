/**
 * GRIPTAPE — shared contracts.
 *
 * OWNER: orchestrator only. Do not edit from feature modules.
 *
 * COORDINATE CONVENTIONS
 * ----------------------
 * - 1 world unit = 1 metre. Y is up.
 * - A yaw of 0 faces -Z ("north"). Forward(yaw) = (-sin(yaw), 0, -cos(yaw)).
 * - Right(yaw) = (cos(yaw), 0, -sin(yaw)). Positive yaw turns LEFT (CCW from above).
 * - Board-local space: nose points -Z, tail +Z, up +Y, right +X.
 * - Quaternions are [x, y, z, w] in the same convention as Three.js.
 * - District builds are authored in district-local coordinates. The world
 *   integrator translates them by DISTRICT_CENTERS[id] and returns world poses.
 */
import type { Group } from 'three';

// ---------------------------------------------------------------------------
// Math / geometry
// ---------------------------------------------------------------------------

export interface Vec2 {
  x: number;
  y: number;
}
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}
export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

// ---------------------------------------------------------------------------
// Settings & context
// ---------------------------------------------------------------------------

export type QualityLevel = 'low' | 'medium' | 'high' | 'ultra';

export interface GameSettings {
  mouseSensitivity: number;
  invertY: boolean;
  fov: number;
  motionIntensity: number;
  cameraRoll: boolean;
  headBob: boolean;
  /** OPERATION KICKFLIP presentation sliders (0..1.5 unless noted). */
  cameraShake: number;
  viewmodelMovement: number;
  /** 0..1; cosmetic motion-blur/speed smear overlay. */
  motionBlur: number;
  /** 0..1; ability/combat screen tint & halftone comic effects. */
  screenEffects: number;
  /** 0..1; strength of slow-motion time dilation visuals. */
  slowMoIntensity: number;
  showSpeedometer: boolean;
  showHints: boolean;
  showFps: boolean;
  quality: QualityLevel;
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  muted: boolean;
  units: 'metric' | 'imperial';
  uiScale: number;
}

export interface SettingsStoreLike {
  get(): Readonly<GameSettings>;
  set<K extends keyof GameSettings>(key: K, value: GameSettings[K]): void;
  subscribe(listener: (settings: Readonly<GameSettings>) => void): () => void;
  reset(): void;
}

export type EventHandler<E> = (event: E) => void;

/** Payload passed to `emit(type, payload)`. `type` is added by the bus and may be omitted. */
export type GameEventPayload<K extends GameEvent['type']> = Omit<
  Extract<GameEvent, { type: K }>,
  'type'
> & { type?: K };

export interface EventBusLike {
  on<K extends GameEvent['type']>(
    type: K,
    handler: (event: Extract<GameEvent, { type: K }>) => void,
  ): () => void;
  onAny(handler: (event: GameEvent) => void): () => void;
  emit<K extends GameEvent['type']>(type: K, event?: GameEventPayload<K>): void;
  clear(): void;
}

export type AudioCue =
  | 'ui_move'
  | 'ui_select'
  | 'ui_back'
  | 'ui_open'
  | 'ui_close'
  | 'push'
  | 'pop'
  | 'land'
  | 'bail'
  | 'flip'
  | 'catch'
  | 'grind_start'
  | 'grind_end'
  | 'slide'
  | 'manual_start'
  | 'marker_place'
  | 'marker_return'
  | 'combo_bank'
  | 'combo_lost'
  | 'challenge_start'
  | 'challenge_complete'
  | 'collectible'
  | 'checkpoint'
  | 'trick_start'
  | 'bump';

export interface AudioPort {
  playCue(cue: AudioCue, intensity?: number): void;
}

export interface GameContext {
  readonly events: EventBusLike;
  readonly physics: PhysicsQuery;
  readonly settings: SettingsStoreLike;
  readonly audio: AudioPort;
  /** Simulation time in seconds (fixed-step clock). */
  now(): number;
  /** Simulation tick counter. */
  tick(): number;
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

export type ActionName =
  | 'push'
  | 'brake'
  | 'powerslide'
  | 'jump'
  | 'kickflip'
  | 'heelflip'
  | 'shoveit'
  | 'grab'
  | 'manual'
  | 'noseManual'
  | 'grind'
  | 'rotateLeft'
  | 'rotateRight'
  | 'placeMarker'
  | 'returnMarker'
  | 'replay'
  | 'challenges'
  | 'pause'
  | 'tutorial'
  | 'switchStance'
  | 'up'
  | 'down'
  | 'left'
  | 'right'
  | 'confirm'
  | 'back';

export interface InputSnapshot {
  tick: number;
  time: number;
  /** Continuous held state for every action. */
  actions: Readonly<Record<ActionName, boolean>>;
  /** Actions whose press edge is pending for this simulation step. */
  pressed: ReadonlySet<ActionName>;
  /** Actions whose release edge is pending for this simulation step. */
  released: ReadonlySet<ActionName>;
  /** Steering axis: -1 = left, +1 = right (A/D or left stick). */
  steer: number;
  /** Forward push axis 0..1 (W or trigger/stick). */
  pushAxis: number;
  /** Analogue brake axis 0..1. */
  brakeAxis: number;
  /** Raw mouse look delta accumulated since the previous sample, in pixels. */
  lookX: number;
  lookY: number;
  /** True when this sample carries fresh gamepad input (button/axis edge or activity). */
  gamepad: boolean;
  /**
   * Latched true while a gamepad is the active control device (until the
   * player uses the keyboard or mouse again). Used for THPS-style auto-push
   * and gamepad manual semantics; optional so hand-written fixtures stay valid.
   */
  gamepadActive?: boolean;
}

export function emptyInputSnapshot(tick = 0, time = 0): InputSnapshot {
  const actions = {} as Record<ActionName, boolean>;
  const names: ActionName[] = [
    'push', 'brake', 'powerslide', 'jump', 'kickflip', 'heelflip', 'shoveit', 'grab',
    'manual', 'noseManual', 'grind', 'rotateLeft', 'rotateRight', 'placeMarker',
    'returnMarker', 'replay', 'challenges', 'pause', 'tutorial', 'switchStance',
    'up', 'down', 'left', 'right', 'confirm', 'back',
  ];
  for (const n of names) actions[n] = false;
  return {
    tick, time, actions, pressed: new Set(), released: new Set(),
    steer: 0, pushAxis: 0, brakeAxis: 0, lookX: 0, lookY: 0, gamepad: false,
  };
}

// ---------------------------------------------------------------------------
// Surfaces & physics
// ---------------------------------------------------------------------------

export type SurfaceKind =
  | 'concrete'
  | 'asphalt'
  | 'marble'
  | 'wood'
  | 'metal'
  | 'brick'
  | 'tile'
  | 'plastic'
  | 'dirt'
  | 'coping';

export interface SurfaceDefinition {
  kind: SurfaceKind;
  label: string;
  /** Multiplier on push acceleration (0..1+). */
  pushGrip: number;
  /** Rolling drag coefficient applied with speed. */
  rollDrag: number;
  /** Multiplier on lateral grip when carving. */
  carveGrip: number;
  /** Multiplier on ollie pop. */
  jumpScale: number;
  /** Linear speed loss while grinding (m/s^2). */
  grindFriction: number;
  /** 0..1 visual spark strength. */
  spark: number;
  dust: 'concrete' | 'wood' | 'metal' | 'dirt' | 'none';
  audio: 'concrete' | 'asphalt' | 'wood' | 'metal' | 'brick' | 'tile' | 'dirt';
}

export type ColliderShape = 'cuboid' | 'trimesh' | 'ball' | 'cylinder' | 'capsule' | 'convexHull';

/**
 * A static collider to register in Rapier. Geometry is expressed in the
 * collider's local frame and placed with `position` / `rotation`.
 * For `trimesh`, `vertices` is a flat xyz array and `indices` a flat triangle
 * index array. For `convexHull`, `points` is a flat xyz array.
 */
export interface ColliderSpec {
  id?: string;
  shape: ColliderShape;
  surface: SurfaceKind;
  position: Vec3;
  rotation?: Quat;
  halfExtents?: Vec3;
  radius?: number;
  halfHeight?: number;
  vertices?: Float32Array | number[];
  indices?: Uint32Array | number[];
  points?: number[];
  tag?: string;
  friction?: number;
  restitution?: number;
}

export interface RayHit {
  colliderId: string;
  surface: SurfaceKind;
  point: Vec3;
  normal: Vec3;
  distance: number;
  tag?: string;
}

export interface ShapeCastHit extends RayHit {
  /** Collider handle as string, useful for exclusion. */
  handle?: string;
}

export interface ColliderFilter {
  includeTags?: string[];
  excludeTags?: string[];
  excludeColliderIds?: string[];
}

/** Read-only physics query surface consumed by movement, camera and gameplay. */
export interface PhysicsQuery {
  raycast(
    origin: Vec3,
    direction: Vec3,
    maxDistance: number,
    filter?: ColliderFilter,
    solid?: boolean,
  ): RayHit | null;
  castSphere(
    origin: Vec3,
    radius: number,
    direction: Vec3,
    maxDistance: number,
    filter?: ColliderFilter,
  ): ShapeCastHit | null;
  /** True if any static collider overlaps the point + radius. */
  overlapSphere(center: Vec3, radius: number, filter?: ColliderFilter): boolean;
}

// ---------------------------------------------------------------------------
// Player / skateboard simulation
// ---------------------------------------------------------------------------

export type MovementMode = 'ground' | 'air' | 'grind' | 'manual' | 'bail';
export type ManualKind = 'none' | 'manual' | 'nose';
export type StanceVisual = 'regular' | 'goofy' | 'switch';

export interface ContactState {
  grounded: boolean;
  groundNormal: Vec3;
  surface: SurfaceKind;
  /** Distance from reference point to ground along -normal (metres). */
  distance: number;
  slopeAngle: number;
  wallNormal: Vec3 | null;
}

export interface PlayerState {
  /** Ground-contact reference point under the board (metres, world space). */
  position: Vec3;
  velocity: Vec3;
  /** Heading radians, 0 = -Z, positive turns left. */
  yaw: number;
  /** Signed velocity along the heading. */
  forwardSpeed: number;
  /** Horizontal speed magnitude (m/s). */
  speed: number;
  mode: MovementMode;
  grounded: boolean;
  groundNormal: Vec3;
  surface: SurfaceKind;
  /** 0..1 crouch depth (charge / landing / tuck). */
  crouch: number;
  /** 0..1 jump charge while holding Space on the ground. */
  jumpCharge: number;
  airTime: number;
  coyoteTime: number;
  jumpBuffer: number;
  /** 0..1 landing compression impulse, decays quickly. */
  landingCompression: number;
  /** Seconds remaining in bail state. */
  bailTimer: number;
  switchStance: boolean;
  pushing: boolean;
  braking: boolean;
  sliding: boolean;
  /** -1..1 balance value for grind/manual; 0 is centred. */
  balance: number;
  /** 0..1 how close balance is to failing. */
  balanceDanger: number;
  grindTargetId: string | null;
  manualKind: ManualKind;
  /** Total distance rolled (metres). */
  distance: number;
  /** Visual stance selection for the rider rig. */
  stanceVisual: StanceVisual;
}

export interface BoardState {
  /** Board centre in world space (roughly 0.09m above the reference point). */
  position: Vec3;
  quaternion: Quat;
  velocity: Vec3;
  /** Current flip rotation around the board's long axis (radians, visual/authoritative). */
  flipAngle: number;
  /** Current shove-it rotation around the board's up axis (radians). */
  shoveAngle: number;
  /** Extra pitch/roll offsets for air pose, manuals and grabs (radians). */
  pitch: number;
  roll: number;
  /** Id of the active trick definition, if any. */
  activeTrickId: string | null;
  flipProgress: number;
  shoveProgress: number;
  grabAmount: number;
  footFlick: number;
  /** True when rider has bailed and the board is free. */
  separated: boolean;
}

/** Interpolated snapshot handed to presentation systems each render frame. */
export interface InterpolatedPlayer {
  player: PlayerState;
  board: BoardState;
  alpha: number;
}

// ---------------------------------------------------------------------------
// Tricks
// ---------------------------------------------------------------------------

export type TrickCategory = 'flip' | 'shove' | 'grab' | 'grind' | 'manual' | 'rotation' | 'ollie' | 'gap';
export type TrickVisual =
  | 'kickflip' | 'heelflip' | 'shoveit' | 'varial' | 'treflip'
  | 'indy' | 'melon' | 'ollie' | 'none';

export interface TrickDefinition {
  id: string;
  name: string;
  category: TrickCategory;
  baseScore: number;
  /** Visual/active duration in seconds. 0 for held tricks (grinds, manuals). */
  duration: number;
  flipAxis: 'kick' | 'heel' | 'shove' | 'none';
  flipTurns: number;
  shoveTurns: number;
  grab?: 'indy' | 'melon';
  repeatPenalty?: number;
  visual?: TrickVisual;
  description?: string;
}

export type TrickStatus = 'active' | 'landed' | 'missed' | 'cancelled';

export interface TrickState {
  defId: string;
  name: string;
  category: TrickCategory;
  baseScore: number;
  status: TrickStatus;
  elapsed: number;
  duration: number;
  /** 0..1 progress through the flip/shove timeline. */
  progress: number;
  /** 0..1 rotation completion, 1 when fully rotated. */
  flipProgress: number;
  shoveProgress: number;
  /** Multiplier earned at completion (timing / catch quality). */
  quality: number;
  points: number;
  /** Air yaw rotation accumulated during this trick, radians. */
  rotationYaw: number;
  caught: boolean;
}

export type ComboPhase = 'none' | 'tricks' | 'grind' | 'manual' | 'landing';

export interface ComboEntry {
  trickId: string;
  name: string;
  points: number;
  category: TrickCategory;
  repeatCount: number;
}

export interface ComboState {
  active: boolean;
  phase: ComboPhase;
  entries: ComboEntry[];
  basePoints: number;
  multiplier: number;
  /** Seconds left before the combo banks (or while in landing grace). */
  timer: number;
  maxTimer: number;
  grindSeconds: number;
  manualSeconds: number;
  airSeconds: number;
  /** Last trick category, used for variety bonus. */
  lastCategory: TrickCategory | null;
}

export interface ScoreState {
  /** Banked score for the current run. */
  totalScore: number;
  bestCombo: number;
  bestSingleTrick: number;
  combo: ComboState;
  lastBanked: { points: number; multiplier: number; total: number; at: number } | null;
  bailPenalty: number;
  tricksLanded: number;
}

// ---------------------------------------------------------------------------
// Grinding & manuals
// ---------------------------------------------------------------------------

export interface GrindTarget {
  id: string;
  kind: 'rail' | 'ledge' | 'coping' | 'curb' | 'bar';
  /** Grind line endpoints (world space once integrated). */
  start: Vec3;
  end: Vec3;
  /** Visual/collision radius around the line, metres. */
  radius?: number;
  surface: 'metal' | 'concrete' | 'marble' | 'wood';
  /** 1 = easy, 2 = medium, 3 = hard. Used for scoring. */
  difficulty?: 1 | 2 | 3;
  /** Optional named trick shown when locked on (e.g. "50-50", "Boardslide"). */
  trickId?: string;
  districtId?: string;
}

export type GrindTrickId = '50-50' | 'boardslide' | 'nosegrind' | 'five-0' | 'crooked';

export interface GrindState {
  active: boolean;
  targetId: string | null;
  trick: GrindTrickId;
  /** +1 from start→end, -1 from end→start. */
  direction: 1 | -1;
  /** 0..1 along the rail. */
  progress: number;
  speed: number;
  balance: number;
  balanceDanger: number;
  duration: number;
  distance: number;
}

export interface ManualState {
  active: boolean;
  kind: ManualKind;
  balance: number;
  balanceDanger: number;
  duration: number;
}

// ---------------------------------------------------------------------------
// World & districts
// ---------------------------------------------------------------------------

export type DistrictId = 'plaza' | 'park' | 'industrial' | 'downtown' | 'waterfront';

export interface SpawnPose {
  position: Vec3;
  yaw: number;
  districtId?: DistrictId;
  label?: string;
}

export interface DistrictSpawn extends SpawnPose {
  id: string;
  kind: 'spawn' | 'fasttravel' | 'checkpoint';
}

export interface ObstacleDefinition {
  id: string;
  districtId: DistrictId;
  type: string;
  label: string;
  position: Vec3;
  size?: Vec3;
  rotationY?: number;
  /** 1 = easy, 2 = medium, 3 = hard. */
  difficulty: 1 | 2 | 3;
  tags: string[];
}

export interface Landmark {
  id: string;
  districtId: DistrictId;
  name: string;
  description: string;
  position: Vec3;
  radius?: number;
}

export interface WorldBounds {
  min: Vec3;
  max: Vec3;
}

export interface DistrictDefinition {
  id: DistrictId;
  name: string;
  tagline: string;
  /** World-space centre of the district (local origin). */
  center: Vec3;
  radius: number;
  palette: string[];
}

/**
 * Output of a district builder. All positions/colliders/grinds/spawns are in
 * district-local coordinates; `root` is positioned at the district centre by
 * the world integrator. Never add `root` to the scene inside a builder.
 */
export interface DistrictBuild {
  id: DistrictId;
  root: Group;
  colliders: ColliderSpec[];
  grinds: GrindTarget[];
  obstacles: ObstacleDefinition[];
  spawns: DistrictSpawn[];
  landmarks: Landmark[];
  bounds: WorldBounds;
}

export interface WorldDefinition {
  id: string;
  name: string;
  tagline: string;
  districts: DistrictDefinition[];
}

// ---------------------------------------------------------------------------
// Challenges
// ---------------------------------------------------------------------------

export type ChallengeKind =
  | 'score' | 'grind' | 'combo' | 'gap' | 'line' | 'race'
  | 'precision' | 'collectible' | 'explore' | 'manual' | 'trick';

export interface ChallengeCheckpoint {
  id: string;
  position: Vec3;
  radius: number;
  label?: string;
}

export interface CollectibleDef {
  id: string;
  position: Vec3;
  label?: string;
}

export interface ChallengeDefinition {
  id: string;
  name: string;
  description: string;
  kind: ChallengeKind;
  districtId: DistrictId | 'any';
  difficulty: 1 | 2 | 3;
  /** Numeric goal: points, seconds, metres, count, etc. */
  target: number;
  timeLimit?: number;
  xp: number;
  scoreReward?: number;
  /** Optional start pose (world coords). */
  start?: SpawnPose;
  /** Ordered or unordered checkpoints in world coordinates. */
  checkpoints?: ChallengeCheckpoint[];
  collectibles?: CollectibleDef[];
  gap?: { from: Vec3; to: Vec3; radius: number; minAirTime?: number };
  zone?: { center: Vec3; radius: number; yaw?: number; label?: string };
  /** Specific trick id required for `trick` challenges. */
  trickId?: string;
  requires?: string[];
  tags?: string[];
}

export type ChallengeStatus = 'locked' | 'available' | 'active' | 'completed';

export interface ChallengeProgress {
  id: string;
  status: ChallengeStatus;
  /** Best recorded value (higher is better unless kind is race/line). */
  best: number;
  completedAt?: number;
  attempts: number;
}

// ---------------------------------------------------------------------------
// Replay
// ---------------------------------------------------------------------------

export interface CameraTarget {
  position: Vec3;
  yaw: number;
  pitch: number;
  /** Radians. Positive rolls the view counter-clockwise. */
  roll: number;
  fov: number;
  shake: number;
  mode: 'ride' | 'title' | 'orbit' | 'follow' | 'free' | 'replay';
}

export interface ReplayFrame {
  tick: number;
  time: number;
  player: PlayerState;
  board: BoardState;
  camera: CameraTarget;
  /** Short labels for trick events that occurred on this frame. */
  labels: string[];
}

// ---------------------------------------------------------------------------
// Audio
// ---------------------------------------------------------------------------

export interface AudioListenerState {
  position: Vec3;
  velocity: Vec3;
  speed: number;
  grounded: boolean;
  surface: SurfaceKind;
  grinding: boolean;
  grindSurface: SurfaceKind | null;
  sliding: boolean;
  crouching: boolean;
  mode: MovementMode;
  airTime: number;
  districtId: DistrictId | null;
}

export interface AudioTrackInfo {
  id: string;
  title: string;
  artist: string;
  genre: string;
  bpm: number;
  duration: number;
  description: string;
}

// ---------------------------------------------------------------------------
// UI
// ---------------------------------------------------------------------------

export interface ReplayHudState {
  active: boolean;
  playing: boolean;
  time: number;
  duration: number;
  speed: number;
  cameraMode: 'follow' | 'orbit' | 'free';
  selected: boolean;
}

export interface HudChallengeState {
  id: string;
  name: string;
  description: string;
  kind: ChallengeKind;
  progress: number;
  target: number;
  timeLeft?: number;
  active: boolean;
  completed: boolean;
}

export interface HudTutorialState {
  active: boolean;
  stepId: string;
  title: string;
  instruction: string;
  stepIndex: number;
  total: number;
  completed: boolean;
  successFlash: number;
}

export interface HudMarkerState {
  count: number;
  placedLabel: string | null;
  returnFlash: number;
  markers: { id: string; label: string; districtId: DistrictId | null }[];
}

export interface HudTrickFeedItem {
  id: string;
  name: string;
  points: number;
  quality: number;
  at: number;
  category: string;
}

export interface HudState {
  score: number;
  bestCombo: number;
  comboScore: number;
  multiplier: number;
  comboActive: boolean;
  comboTimer: number;
  comboTimerMax: number;
  comboEntries: { name: string; points: number }[];
  comboPhase: ComboPhase;
  currentTrick: { name: string; progress: number; quality: number } | null;
  speedKmh: number;
  speedMs: number;
  mode: MovementMode;
  stance: string;
  surface: SurfaceKind;
  balance: { visible: boolean; value: number; danger: number; kind: GrindTrickId | 'manual' | 'nose' | 'none' };
  charge: number;
  grounded: boolean;
  challenge: HudChallengeState | null;
  marker: HudMarkerState;
  trickFeed: HudTrickFeedItem[];
  hint: string | null;
  districtId: DistrictId;
  districtName: string;
  tutorial: HudTutorialState | null;
  replay: ReplayHudState | null;
  progression: { xp: number; level: number; progress: number; title: string };
  collectibles: { collected: number; total: number };
  fps: number;
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

export type BailReason = 'impact' | 'rotation' | 'balance' | 'manual' | 'grind' | 'outofbounds' | 'fall';

export type GameEvent =
  | { type: 'game:started'; mode: 'free' | 'tutorial' | 'challenge' | 'hunted' | 'replay'; challengeId?: string }
  | { type: 'game:paused' }
  | { type: 'game:resumed' }
  | { type: 'district:entered'; districtId: DistrictId; name: string }
  | { type: 'player:spawned'; spawnId: string; position: Vec3; districtId: DistrictId }
  | { type: 'player:reset'; reason: 'marker' | 'manual' | 'bail' | 'fall' | 'menu' | 'challenge'; position: Vec3 }
  | { type: 'player:bail'; reason: BailReason; impact: number; position: Vec3 }
  | { type: 'player:recovered'; position: Vec3 }
  | {
      type: 'player:land';
      impact: number;
      clean: boolean;
      surface: SurfaceKind;
      position: Vec3;
      airTime: number;
      rotationResidual: number;
    }
  | { type: 'player:push'; speed: number }
  | { type: 'player:jump'; kind: 'ollie' | 'nollie'; charge: number }
  | { type: 'player:slide'; surface: SurfaceKind; speed: number }
  | { type: 'trick:started'; trickId: string; name: string; definitionId: string; category: TrickCategory }
  | {
      type: 'trick:completed';
      trickId: string;
      name: string;
      definitionId: string;
      category: TrickCategory;
      points: number;
      quality: number;
    }
  | { type: 'trick:landed'; trickId: string; name: string; clean: boolean; rotation: number }
  | { type: 'grind:start'; targetId: string; speed: number; surface: GrindTarget['surface']; position: Vec3; trick: GrindTrickId }
  | {
      type: 'grind:end';
      targetId: string;
      duration: number;
      distance: number;
      success: boolean;
      position: Vec3;
      speed: number;
      reason: 'popped' | 'ended' | 'bail';
    }
  | { type: 'manual:start'; kind: 'manual' | 'nose' }
  | { type: 'manual:end'; kind: 'manual' | 'nose'; duration: number; success: boolean }
  | {
      type: 'combo:banked';
      points: number;
      multiplier: number;
      total: number;
      comboScore: number;
      trickCount: number;
    }
  | { type: 'combo:lost'; points: number; reason: string }
  | { type: 'challenge:started'; id: string; name: string }
  | { type: 'challenge:progress'; id: string; progress: number; target: number }
  | { type: 'challenge:completed'; id: string; name: string; xp: number; score: number; time: number }
  | { type: 'challenge:failed'; id: string; reason: string }
  | { type: 'collectible:collected'; id: string; challengeId: string; position: Vec3 }
  | { type: 'session:markerPlaced'; markerId: string; index: number; position: Vec3; label: string }
  | { type: 'session:markerReturned'; markerId: string; position: Vec3 }
  | { type: 'session:markerRemoved'; markerId: string }
  | { type: 'tutorial:step'; stepId: string; title: string; instruction: string; index: number; total: number }
  | { type: 'tutorial:completed' }
  | { type: 'replay:started' }
  | { type: 'replay:stopped' }
  | { type: 'ui:toast'; text: string; tone?: 'info' | 'success' | 'warning'; duration?: number }
  | { type: 'settings:changed'; key: keyof GameSettings; value: GameSettings[keyof GameSettings] };

// ---------------------------------------------------------------------------
// Progression / menus (shared between ProgressionSystem, Game and GameUI)
// ---------------------------------------------------------------------------

export interface DeckSkin {
  id: string;
  name: string;
  description: string;
  unlockLevel: number;
  requiredChallenge?: string;
  /** Underside artwork colours. */
  primary: string;
  accent: string;
  grip?: string;
  wheel?: string;
}

export interface WheelOption {
  id: string;
  name: string;
  color: string;
  unlockLevel: number;
}

export interface AchievementView {
  id: string;
  name: string;
  description: string;
  unlocked: boolean;
  unlockedAt?: number;
}

export interface ProgressionView {
  xp: number;
  level: number;
  title: string;
  levelProgress: number;
  xpIntoLevel: number;
  xpForNext: number;
  bestScore: number;
  bestCombo: number;
  decks: (DeckSkin & { unlocked: boolean; equipped: boolean })[];
  wheels: (WheelOption & { unlocked: boolean; equipped: boolean })[];
  clothing: {
    equippedDeckId: string;
    equippedWheelId: string;
    shirt: string;
    pants: string;
    shoes: string;
    hat: string;
  };
  stats: {
    totalDistance: number;
    totalTricks: number;
    totalGrinds: number;
    bailCount: number;
    playSeconds: number;
    bestCombo: number;
    bestScore: number;
    challengesCompleted: number;
    challengesTotal: number;
    districtsVisited: DistrictId[];
  };
  achievements: AchievementView[];
  canEquip: boolean;
}

export interface ChallengeCard {
  id: string;
  name: string;
  description: string;
  kind: ChallengeKind;
  districtId: DistrictId | 'any';
  difficulty: 1 | 2 | 3;
  target: number;
  timeLimit?: number;
  xp: number;
  status: ChallengeStatus;
  best: number;
  completedAt?: number;
  active: boolean;
  progress: number;
  lockedReason?: string;
  tags?: string[];
}

export interface UiMenuData {
  hunt?: { result: 'escaped' | 'caught' | null; seconds: number; repelled: number; lives: number };
  challenges: ChallengeCard[];
  progression: ProgressionView;
  districts: { id: DistrictId; name: string; tagline: string }[];
  tracks: AudioTrackInfo[];
  currentTrackId: string | null;
  musicPlaying: boolean;
  activeChallengeId: string | null;
  currentDistrictId: DistrictId;
  replayAvailable: boolean;
  version: string;
}

/** Calls from the UI layer into the game. Implemented by Game. */
export interface UiBridge {
  startHunted(): void;
  openOperation(): void;
  startFreeSkate(): void;
  startTutorial(): void;
  startChallenge(id: string): void;
  cancelChallenge(): void;
  resumeGame(): void;
  pauseGame(): void;
  restartRun(): void;
  returnToTitle(): void;
  fastTravel(districtId: DistrictId): void;
  placeMarker(): void;
  returnMarker(): void;
  equipDeck(id: string): void;
  equipWheel(id: string): void;
  equipClothing(colors: { shirt?: string; pants?: string; shoes?: string; hat?: string }): void;
  selectMusicTrack(id: string): void;
  toggleMusic(): void;
  replayStart(): void;
  replayExit(): void;
  replayToggle(): void;
  replayRestart(): void;
  replaySeek(fraction: number): void;
  replayCamera(): void;
  replaySpeed(): void;
  getMenuData(): UiMenuData;
  getAudio(): AudioPort;
  getSettings(): SettingsStoreLike;
}

export * from './operation';
