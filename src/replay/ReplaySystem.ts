import type {
  BoardState,
  CameraTarget,
  EventBusLike,
  PlayerState,
  Quat,
  ReplayFrame,
  ReplayHudState,
  Vec3,
} from '../contracts';
import { REPLAY } from '../config/tuning';
import { clamp, clamp01, forwardFromYaw, lerp, lerpAngle, rightFromYaw } from '../core/math';

export type ReplayCameraMode = 'follow' | 'orbit' | 'free';

/**
 * Aggregate camera control axes supplied by Game each render frame.
 *
 * Orbit mode: `orbitX` yaw rate in rad/s, `orbitY` elevation rate in rad/s,
 * `zoom` dolly speed in metres/second (positive pulls the camera away);
 * `lookX/lookY/panX/panY` unused.
 *
 * Free mode: `lookX/lookY` are raw look deltas in radians (Game applies mouse
 * sensitivity before passing them); `orbitX` pans right m/s, `orbitY` pans
 * forward m/s, `panY` pans up m/s. `panX` and `zoom` are currently unused.
 *
 * Follow mode ignores all axes. `dt` is reserved: ReplaySystem uses the `dt`
 * passed to `update()` as the authoritative camera timestep.
 */
export interface ReplayControlInput {
  lookX: number;
  lookY: number;
  orbitX: number;
  orbitY: number;
  zoom: number;
  panX: number;
  panY: number;
  dt: number;
}

export interface ReplayRecordSample {
  tick: number;
  time: number;
  player: Readonly<PlayerState>;
  board: Readonly<BoardState>;
  camera: CameraTarget;
}

export interface ReplayPresentation {
  player: PlayerState;
  board: BoardState;
  camera: CameraTarget;
  labels: string[];
}

const RECORD_INTERVAL = 1 / REPLAY.recordHz;
const TIME_EPSILON = 1e-6;
const MAX_LABELS = 8;
const MAX_LABEL_LENGTH = 64;

const ORBIT_MIN_DISTANCE = 2.5;
const ORBIT_MAX_DISTANCE = 14;
const ORBIT_DEFAULT_DISTANCE = 5.5;
const ORBIT_MIN_ELEVATION = 0.03;
const ORBIT_MAX_ELEVATION = 1.2;
const ORBIT_DEFAULT_ELEVATION = 0.26;
const ORBIT_YAW_RATE = 1;
const ORBIT_PITCH_RATE = 1;
const ORBIT_ZOOM_RATE = 1;
const ORBIT_AUTO_RATE = 0.15;
const ORBIT_FOV = 62;
const ORBIT_GROUND_Y = 0.35;
const ORBIT_TARGET_HEIGHT = 1.0;

const FREE_FOV = 70;
const FREE_GROUND_Y = 0.3;
const FREE_START_BACK = 6.5;
const FREE_START_UP = 2.6;
const FREE_START_PITCH = -0.18;
const FREE_MAX_PITCH = 1.45;

const CAMERA_MODES: readonly ReplayCameraMode[] = ['follow', 'orbit', 'free'];

function num(value: number): number {
  return Number.isFinite(value) ? value : 0;
}

function copyVec(v: Readonly<Vec3>): Vec3 {
  return { x: num(v.x), y: num(v.y), z: num(v.z) };
}

function lerpVec(a: Readonly<Vec3>, b: Readonly<Vec3>, t: number): Vec3 {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), z: lerp(a.z, b.z, t) };
}

function normalizeVec(v: Vec3): Vec3 {
  const length = Math.hypot(v.x, v.y, v.z);
  if (length < 1e-9) return { x: 0, y: 0, z: 0 };
  return { x: v.x / length, y: v.y / length, z: v.z / length };
}

function isFiniteVec(v: Readonly<Vec3> | undefined): boolean {
  return !!v && Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

function copyPlayer(p: Readonly<PlayerState>): PlayerState {
  return {
    position: copyVec(p.position),
    velocity: copyVec(p.velocity),
    yaw: num(p.yaw),
    forwardSpeed: num(p.forwardSpeed),
    speed: num(p.speed),
    mode: p.mode,
    grounded: p.grounded,
    groundNormal: copyVec(p.groundNormal),
    surface: p.surface,
    crouch: num(p.crouch),
    jumpCharge: num(p.jumpCharge),
    airTime: num(p.airTime),
    coyoteTime: num(p.coyoteTime),
    jumpBuffer: num(p.jumpBuffer),
    landingCompression: num(p.landingCompression),
    bailTimer: num(p.bailTimer),
    switchStance: p.switchStance,
    pushing: p.pushing,
    braking: p.braking,
    sliding: p.sliding,
    balance: num(p.balance),
    balanceDanger: num(p.balanceDanger),
    grindTargetId: p.grindTargetId,
    manualKind: p.manualKind,
    distance: num(p.distance),
    stanceVisual: p.stanceVisual,
  };
}

function copyBoard(b: Readonly<BoardState>): BoardState {
  return {
    position: copyVec(b.position),
    quaternion: { x: num(b.quaternion.x), y: num(b.quaternion.y), z: num(b.quaternion.z), w: num(b.quaternion.w) },
    velocity: copyVec(b.velocity),
    flipAngle: num(b.flipAngle),
    shoveAngle: num(b.shoveAngle),
    pitch: num(b.pitch),
    roll: num(b.roll),
    activeTrickId: b.activeTrickId,
    flipProgress: num(b.flipProgress),
    shoveProgress: num(b.shoveProgress),
    grabAmount: num(b.grabAmount),
    footFlick: num(b.footFlick),
    separated: b.separated,
  };
}

function copyCamera(c: CameraTarget): CameraTarget {
  return {
    position: copyVec(c.position),
    yaw: num(c.yaw),
    pitch: num(c.pitch),
    roll: num(c.roll),
    fov: num(c.fov),
    shake: num(c.shake),
    mode: c.mode,
  };
}

function copyLabels(labels: readonly string[] | undefined): string[] {
  if (!labels) return [];
  const result: string[] = [];
  for (const label of labels) {
    if (typeof label !== 'string') continue;
    const trimmed = label.trim();
    if (!trimmed || trimmed.length > MAX_LABEL_LENGTH || result.includes(trimmed)) continue;
    result.push(trimmed);
    if (result.length >= MAX_LABELS) break;
  }
  return result;
}

function normalizeQuat(q: Quat): Quat {
  const length = Math.hypot(q.x, q.y, q.z, q.w);
  if (length < 1e-9) return { x: 0, y: 0, z: 0, w: 1 };
  return { x: q.x / length, y: q.y / length, z: q.z / length, w: q.w / length };
}

function slerpQuat(a: Readonly<Quat>, b: Readonly<Quat>, t: number): Quat {
  let bx = b.x;
  let by = b.y;
  let bz = b.z;
  let bw = b.w;
  let dot = a.x * bx + a.y * by + a.z * bz + a.w * bw;

  if (dot < 0) {
    bx = -bx;
    by = -by;
    bz = -bz;
    bw = -bw;
    dot = -dot;
  }
  dot = clamp(dot, -1, 1);

  if (dot > 0.9995) {
    return normalizeQuat({
      x: lerp(a.x, bx, t),
      y: lerp(a.y, by, t),
      z: lerp(a.z, bz, t),
      w: lerp(a.w, bw, t),
    });
  }

  const theta = Math.acos(dot);
  const sinTheta = Math.sin(theta);
  if (Math.abs(sinTheta) < 1e-6) return normalizeQuat({ x: a.x, y: a.y, z: a.z, w: a.w });
  const scaleA = Math.sin((1 - t) * theta) / sinTheta;
  const scaleB = Math.sin(t * theta) / sinTheta;
  return normalizeQuat({
    x: a.x * scaleA + bx * scaleB,
    y: a.y * scaleA + by * scaleB,
    z: a.z * scaleA + bz * scaleB,
    w: a.w * scaleA + bw * scaleB,
  });
}

function interpolatePlayer(a: Readonly<PlayerState>, b: Readonly<PlayerState>, t: number): PlayerState {
  const near = t < 0.5 ? a : b;
  return {
    position: lerpVec(a.position, b.position, t),
    velocity: lerpVec(a.velocity, b.velocity, t),
    yaw: lerpAngle(a.yaw, b.yaw, t),
    forwardSpeed: lerp(a.forwardSpeed, b.forwardSpeed, t),
    speed: lerp(a.speed, b.speed, t),
    mode: near.mode,
    grounded: near.grounded,
    groundNormal: normalizeVec(lerpVec(a.groundNormal, b.groundNormal, t)),
    surface: near.surface,
    crouch: lerp(a.crouch, b.crouch, t),
    jumpCharge: lerp(a.jumpCharge, b.jumpCharge, t),
    airTime: lerp(a.airTime, b.airTime, t),
    coyoteTime: lerp(a.coyoteTime, b.coyoteTime, t),
    jumpBuffer: lerp(a.jumpBuffer, b.jumpBuffer, t),
    landingCompression: lerp(a.landingCompression, b.landingCompression, t),
    bailTimer: lerp(a.bailTimer, b.bailTimer, t),
    switchStance: near.switchStance,
    pushing: near.pushing,
    braking: near.braking,
    sliding: near.sliding,
    balance: lerp(a.balance, b.balance, t),
    balanceDanger: lerp(a.balanceDanger, b.balanceDanger, t),
    grindTargetId: near.grindTargetId,
    manualKind: near.manualKind,
    distance: lerp(a.distance, b.distance, t),
    stanceVisual: near.stanceVisual,
  };
}

function interpolateBoard(a: Readonly<BoardState>, b: Readonly<BoardState>, t: number): BoardState {
  const near = t < 0.5 ? a : b;
  return {
    position: lerpVec(a.position, b.position, t),
    quaternion: slerpQuat(a.quaternion, b.quaternion, t),
    velocity: lerpVec(a.velocity, b.velocity, t),
    flipAngle: lerp(a.flipAngle, b.flipAngle, t),
    shoveAngle: lerp(a.shoveAngle, b.shoveAngle, t),
    pitch: lerp(a.pitch, b.pitch, t),
    roll: lerp(a.roll, b.roll, t),
    activeTrickId: near.activeTrickId,
    flipProgress: lerp(a.flipProgress, b.flipProgress, t),
    shoveProgress: lerp(a.shoveProgress, b.shoveProgress, t),
    grabAmount: lerp(a.grabAmount, b.grabAmount, t),
    footFlick: lerp(a.footFlick, b.footFlick, t),
    separated: near.separated,
  };
}

function interpolateCamera(a: Readonly<CameraTarget>, b: Readonly<CameraTarget>, t: number): CameraTarget {
  const near = t < 0.5 ? a : b;
  return {
    position: lerpVec(a.position, b.position, t),
    yaw: lerpAngle(a.yaw, b.yaw, t),
    pitch: lerp(a.pitch, b.pitch, t),
    roll: lerp(a.roll, b.roll, t),
    fov: lerp(a.fov, b.fov, t),
    shake: lerp(a.shake, b.shake, t),
    mode: near.mode,
  };
}

/**
 * Rolling 24 s, 60 Hz replay recorder with three presentation cameras.
 *
 * Recording is intentionally disabled while a replay is active; Game should
 * call `record()` once per fixed step (the internal throttle keeps every second
 * accepted sample at `REPLAY.recordHz`). `start()` always begins at the oldest
 * buffered frame. Playback clamps at the end and pauses; `restart()` rewinds.
 */
export class ReplaySystem {
  readonly bufferSeconds: number;

  private readonly events?: EventBusLike;
  private readonly maxFrames: number;
  private frames: ReplayFrame[] = [];
  private lastRecordedTime = Number.NEGATIVE_INFINITY;
  private active = false;
  private playing = false;
  private playbackTime = 0;
  private speed = 1;
  private cameraMode: ReplayCameraMode = 'follow';

  private orbitYaw = 0;
  private orbitElevation = ORBIT_DEFAULT_ELEVATION;
  private orbitDistance = ORBIT_DEFAULT_DISTANCE;
  private orbitInitialized = false;

  private freePosition: Vec3 = { x: 0, y: FREE_START_UP, z: FREE_START_BACK };
  private freeYaw = 0;
  private freePitch = FREE_START_PITCH;
  private freeInitialized = false;

  constructor(events?: EventBusLike) {
    this.events = events;
    this.bufferSeconds = REPLAY.bufferSeconds;
    this.maxFrames = REPLAY.maxFrames;
  }

  reset(): void {
    this.clear();
  }

  clear(): void {
    this.frames = [];
    this.lastRecordedTime = Number.NEGATIVE_INFINITY;
    this.active = false;
    this.playing = false;
    this.playbackTime = 0;
    this.speed = 1;
    this.cameraMode = 'follow';
    this.orbitInitialized = false;
    this.freeInitialized = false;
  }

  record(sample: ReplayRecordSample, labels?: string[]): void {
    if (this.active) return;
    if (!sample || !Number.isFinite(sample.time) || !Number.isFinite(sample.tick)) return;
    if (!sample.player || !sample.board || !sample.camera) return;
    if (!isFiniteVec(sample.player.position) || !isFiniteVec(sample.board.position) || !isFiniteVec(sample.camera.position)) {
      return;
    }

    const time = sample.time;
    const hasHistory = this.frames.length > 0;
    if (hasHistory) {
      if (time < this.lastRecordedTime - TIME_EPSILON) return;
      if (time - this.lastRecordedTime < RECORD_INTERVAL - TIME_EPSILON) {
        this.appendLabels(this.frames[this.frames.length - 1], labels);
        return;
      }
    }

    const frame: ReplayFrame = {
      tick: Math.floor(sample.tick),
      time,
      player: copyPlayer(sample.player),
      board: copyBoard(sample.board),
      camera: copyCamera(sample.camera),
      labels: copyLabels(labels),
    };

    this.frames.push(frame);
    this.lastRecordedTime = time;

    // At 60 Hz this cap is ~24.07 s, matching the REPLAY.bufferSeconds window.
    while (this.frames.length > this.maxFrames) {
      this.frames.shift();
    }
  }

  canReplay(): boolean {
    return this.frames.length >= 2;
  }

  start(): boolean {
    if (!this.canReplay()) return false;
    this.active = true;
    this.playing = true;
    this.playbackTime = 0;
    this.speed = 1;
    this.cameraMode = 'follow';
    this.orbitInitialized = false;
    this.freeInitialized = false;
    this.emitStarted();
    return true;
  }

  stop(): void {
    if (!this.active) {
      this.playing = false;
      return;
    }
    this.active = false;
    this.playing = false;
    this.playbackTime = 0;
    this.emitStopped();
  }

  isActive(): boolean {
    return this.active;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  togglePlay(): void {
    if (!this.active) return;
    if (this.playing) this.pause();
    else this.play();
  }

  pause(): void {
    this.playing = false;
  }

  play(): void {
    if (!this.active) return;
    const duration = this.getDuration();
    if (duration > 0 && this.playbackTime >= duration - TIME_EPSILON) {
      this.playbackTime = 0;
    }
    this.playing = true;
  }

  restart(): void {
    if (!this.active) return;
    this.playbackTime = 0;
    this.playing = true;
  }

  setSpeed(speed: number): void {
    if (!Number.isFinite(speed)) return;
    this.speed = clamp(speed, 0.1, 2);
  }

  cycleSpeed(): void {
    const times = REPLAY.slowMoTimes;
    let index = times.findIndex((value) => Math.abs(value - this.speed) < 1e-3);
    if (index < 0) index = times.length - 1;
    this.speed = times[(index + 1) % times.length];
  }

  seek(fraction: number): void {
    if (!Number.isFinite(fraction)) return;
    const duration = this.getDuration();
    this.playbackTime = duration <= 0 ? 0 : clamp01(fraction) * duration;
  }

  cycleCamera(): void {
    const index = CAMERA_MODES.indexOf(this.cameraMode);
    const next = CAMERA_MODES[(index + 1) % CAMERA_MODES.length];
    this.setCameraMode(next);
  }

  setCameraMode(mode: ReplayCameraMode): void {
    if (mode !== 'follow' && mode !== 'orbit' && mode !== 'free') return;
    if (mode === this.cameraMode) {
      this.ensureCameraModeInitialized();
      return;
    }
    this.cameraMode = mode;
    this.ensureCameraModeInitialized();
  }

  getCameraMode(): ReplayCameraMode {
    return this.cameraMode;
  }

  update(dt: number, input?: ReplayControlInput): void {
    if (!this.active) return;
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;

    if (this.playing && step > 0) {
      const duration = this.getDuration();
      this.playbackTime += step * this.speed;
      if (this.playbackTime >= duration) {
        this.playbackTime = duration;
        this.playing = false;
      }
    }

    if (this.cameraMode === 'follow') return;

    const inputDt = input && Number.isFinite(input.dt) && input.dt > 0 ? clamp(input.dt, 0, 0.25) : 0;
    const cameraDt = step > 0 ? Math.min(step, 0.25) : inputDt;

    if (this.cameraMode === 'orbit') this.updateOrbit(cameraDt, input);
    else this.updateFree(cameraDt, input);
  }

  getPresentation(): ReplayPresentation | null {
    if (!this.active || this.frames.length === 0) return null;

    const duration = this.getDuration();
    const relative = clamp(this.playbackTime, 0, duration);
    const absoluteTime = this.frames[0].time + relative;
    const window = this.findFrameWindow(absoluteTime);

    const player = interpolatePlayer(window.a.player, window.b.player, window.alpha);
    const board = interpolateBoard(window.a.board, window.b.board, window.alpha);
    const recordedCamera = interpolateCamera(window.a.camera, window.b.camera, window.alpha);

    let camera: CameraTarget;
    if (this.cameraMode === 'orbit') {
      camera = this.buildOrbitCamera(player);
    } else if (this.cameraMode === 'free') {
      camera = this.buildFreeCamera();
    } else {
      camera = { ...recordedCamera, mode: 'replay' };
    }

    const labels: string[] = [];
    for (const label of [...window.a.labels, ...window.b.labels]) {
      if (!labels.includes(label)) labels.push(label);
    }

    return { player, board, camera, labels };
  }

  getHud(): ReplayHudState {
    const duration = this.getDuration();
    return {
      active: this.active,
      playing: this.playing,
      time: this.active ? clamp(this.playbackTime, 0, duration) : 0,
      duration,
      speed: this.speed,
      cameraMode: this.cameraMode,
      selected: false,
    };
  }

  getDuration(): number {
    if (this.frames.length < 2) return 0;
    const first = this.frames[0];
    const last = this.frames[this.frames.length - 1];
    const duration = last.time - first.time;
    return Number.isFinite(duration) && duration > 0 ? duration : 0;
  }

  dispose(): void {
    this.frames = [];
    this.active = false;
    this.playing = false;
    this.playbackTime = 0;
  }

  private appendLabels(frame: ReplayFrame | undefined, labels: readonly string[] | undefined): void {
    if (!frame || !labels || labels.length === 0) return;
    const merged = new Set(frame.labels);
    for (const label of labels) {
      if (typeof label !== 'string') continue;
      const trimmed = label.trim();
      if (!trimmed || trimmed.length > MAX_LABEL_LENGTH) continue;
      merged.add(trimmed);
      if (merged.size >= MAX_LABELS) break;
    }
    frame.labels = [...merged];
  }

  private emitStarted(): void {
    this.events?.emit('replay:started', { type: 'replay:started' });
  }

  private emitStopped(): void {
    this.events?.emit('replay:stopped', { type: 'replay:stopped' });
  }

  private findFrameWindow(absoluteTime: number): { a: ReplayFrame; b: ReplayFrame; alpha: number } {
    const lastIndex = this.frames.length - 1;
    const first = this.frames[0];
    const last = this.frames[lastIndex];
    if (lastIndex === 0 || absoluteTime <= first.time) {
      return { a: first, b: first, alpha: 0 };
    }
    if (absoluteTime >= last.time) {
      return { a: last, b: last, alpha: 0 };
    }

    let low = 0;
    let high = lastIndex;
    while (low + 1 < high) {
      const mid = (low + high) >> 1;
      if (this.frames[mid].time <= absoluteTime) low = mid;
      else high = mid;
    }
    const a = this.frames[low];
    const b = this.frames[high];
    const span = b.time - a.time;
    const alpha = span > TIME_EPSILON ? clamp01((absoluteTime - a.time) / span) : 0;
    return { a, b, alpha };
  }

  private currentPlayer(): PlayerState | null {
    if (this.frames.length === 0) return null;
    const duration = this.getDuration();
    const relative = clamp(this.playbackTime, 0, duration);
    const absoluteTime = this.frames[0].time + relative;
    const window = this.findFrameWindow(absoluteTime);
    return interpolatePlayer(window.a.player, window.b.player, window.alpha);
  }

  private ensureCameraModeInitialized(): void {
    if (this.cameraMode === 'orbit' && !this.orbitInitialized) {
      const player = this.currentPlayer();
      this.orbitYaw = player ? player.yaw : 0;
      this.orbitElevation = ORBIT_DEFAULT_ELEVATION;
      this.orbitDistance = ORBIT_DEFAULT_DISTANCE;
      this.orbitInitialized = true;
    } else if (this.cameraMode === 'free' && !this.freeInitialized) {
      const player = this.currentPlayer();
      const position = player?.position ?? { x: 0, y: 0, z: 0 };
      const yaw = player?.yaw ?? 0;
      const forward = forwardFromYaw(yaw);
      this.freePosition = {
        x: position.x - forward.x * FREE_START_BACK,
        y: position.y + FREE_START_UP,
        z: position.z - forward.z * FREE_START_BACK,
      };
      this.freeYaw = yaw;
      this.freePitch = FREE_START_PITCH;
      this.freeInitialized = true;
    }
  }

  private updateOrbit(dt: number, input: ReplayControlInput | undefined): void {
    if (dt <= 0) {
      this.ensureCameraModeInitialized();
      return;
    }
    const yawAxis = input && Number.isFinite(input.orbitX) ? input.orbitX : 0;
    const pitchAxis = input && Number.isFinite(input.orbitY) ? input.orbitY : 0;
    const zoomAxis = input && Number.isFinite(input.zoom) ? input.zoom : 0;

    if (Math.abs(yawAxis) + Math.abs(pitchAxis) + Math.abs(zoomAxis) < 0.01) {
      this.orbitYaw += ORBIT_AUTO_RATE * dt;
    } else {
      this.orbitYaw += yawAxis * ORBIT_YAW_RATE * dt;
      this.orbitElevation = clamp(
        this.orbitElevation + pitchAxis * ORBIT_PITCH_RATE * dt,
        ORBIT_MIN_ELEVATION,
        ORBIT_MAX_ELEVATION,
      );
      this.orbitDistance = clamp(
        this.orbitDistance + zoomAxis * ORBIT_ZOOM_RATE * dt,
        ORBIT_MIN_DISTANCE,
        ORBIT_MAX_DISTANCE,
      );
    }
  }

  private updateFree(dt: number, input: ReplayControlInput | undefined): void {
    if (!this.freeInitialized) this.ensureCameraModeInitialized();
    if (dt <= 0 || !input) return;

    const lookX = Number.isFinite(input.lookX) ? input.lookX : 0;
    const lookY = Number.isFinite(input.lookY) ? input.lookY : 0;
    const panRight = Number.isFinite(input.orbitX) ? input.orbitX : 0;
    const panForward = Number.isFinite(input.orbitY) ? input.orbitY : 0;
    const panUp = Number.isFinite(input.panY) ? input.panY : 0;

    this.freeYaw -= lookX;
    this.freePitch = clamp(this.freePitch - lookY, -FREE_MAX_PITCH, FREE_MAX_PITCH);

    const forward = forwardFromYaw(this.freeYaw);
    const right = rightFromYaw(this.freeYaw);
    this.freePosition.x += (right.x * panRight + forward.x * panForward) * dt;
    this.freePosition.y += (panUp) * dt;
    this.freePosition.z += (right.z * panRight + forward.z * panForward) * dt;
    if (this.freePosition.y < FREE_GROUND_Y) this.freePosition.y = FREE_GROUND_Y;
  }

  private buildOrbitCamera(player: Readonly<PlayerState>): CameraTarget {
    const target: Vec3 = {
      x: player.position.x,
      y: player.position.y + ORBIT_TARGET_HEIGHT,
      z: player.position.z,
    };
    const horizontal = Math.cos(this.orbitElevation) * this.orbitDistance;
    const position: Vec3 = {
      x: target.x + Math.sin(this.orbitYaw) * horizontal,
      y: target.y + Math.sin(this.orbitElevation) * this.orbitDistance,
      z: target.z + Math.cos(this.orbitYaw) * horizontal,
    };
    if (position.y < ORBIT_GROUND_Y) position.y = ORBIT_GROUND_Y;

    const dx = target.x - position.x;
    const dy = target.y - position.y;
    const dz = target.z - position.z;
    const horizontalLength = Math.hypot(dx, dz);
    const yaw = horizontalLength > 1e-6 ? Math.atan2(-dx, -dz) : this.orbitYaw;
    const pitch = Math.atan2(dy, horizontalLength);
    return { position, yaw, pitch, roll: 0, fov: ORBIT_FOV, shake: 0, mode: 'replay' };
  }

  private buildFreeCamera(): CameraTarget {
    if (this.freePosition.y < FREE_GROUND_Y) this.freePosition.y = FREE_GROUND_Y;
    return {
      position: copyVec(this.freePosition),
      yaw: this.freeYaw,
      pitch: this.freePitch,
      roll: 0,
      fov: FREE_FOV,
      shake: 0,
      mode: 'replay',
    };
  }
}
