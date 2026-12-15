import * as THREE from 'three';
import { SURFACE_DEFINITIONS } from '../config/tuning';
import type {
  BoardState,
  EventBusLike,
  GameEvent,
  PlayerState,
  QualityLevel,
  SurfaceKind,
} from '../contracts';
import {
  AMBER_SPARKLE_COLORS,
  CONFETTI_COLORS,
  DULL_SPARK_COLORS,
  DUST_PALETTES,
  GRIND_GLOW_COLORS,
  METAL_SPARK_COLORS,
  RING_FLASH_COLOR,
  TRICK_FLASH_COLORS,
  pickRGB,
  type DustClass,
  type RGB,
} from './palette';
import {
  ParticlePool,
  createParticleSpawn,
  type CameraBasis,
  type ParticleSpawn,
} from './ParticlePool';
import { createParticleTextures, type ParticleTextures } from './particleTextures';
import { RingPool } from './RingPool';
import { SpeedLines } from './SpeedLines';
import {
  EFFECTS_MAX_SPEED_LINES,
  getEffectsQualityConfig,
  normalizeQuality,
  type EffectsQualityConfig,
} from './quality';

type GrindStartEvent = Extract<GameEvent, { type: 'grind:start' }>;
type GrindEndEvent = Extract<GameEvent, { type: 'grind:end' }>;
type LandEvent = Extract<GameEvent, { type: 'player:land' }>;
type BailEvent = Extract<GameEvent, { type: 'player:bail' }>;
type SlideEvent = Extract<GameEvent, { type: 'player:slide' }>;
type ChallengeCompletedEvent = Extract<GameEvent, { type: 'challenge:completed' }>;
type ComboBankedEvent = Extract<GameEvent, { type: 'combo:banked' }>;
type TrickCompletedEvent = Extract<GameEvent, { type: 'trick:completed' }>;
type PlayerResetEvent = Extract<GameEvent, { type: 'player:reset' }>;

export interface EffectsStats {
  quality: QualityLevel;
  disposed: boolean;
  dustActive: number;
  dustCapacity: number;
  sparksActive: number;
  sparksCapacity: number;
  glowActive: number;
  glowCapacity: number;
  ringsActive: number;
  ringsCapacity: number;
  speedLinesActive: number;
  speedLineCapacity: number;
  totalActive: number;
}

const TAU = Math.PI * 2;
const INITIAL_RNG = 0x9e3779b9;
/** Floor positions are expressed relative to spawn when a spark bounces. */
const SPARK_FLOOR_MIN = 0.42;
const SPARK_FLOOR_MAX = 0.72;
/** Combo bank points at or above this get the restrained amber sparkle. */
const LARGE_COMBO_POINTS = 300;
const LARGE_COMBO_MULTIPLIER = 4;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function finiteOr(v: number, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function normalizeSurface(surface: SurfaceKind | string | null | undefined): SurfaceKind {
  if (typeof surface === 'string' && Object.prototype.hasOwnProperty.call(SURFACE_DEFINITIONS, surface)) {
    return surface as SurfaceKind;
  }
  return 'concrete';
}

function surfaceDustKind(surface: SurfaceKind): 'concrete' | 'wood' | 'metal' | 'dirt' | 'none' {
  const def = SURFACE_DEFINITIONS[surface];
  return def ? def.dust : 'concrete';
}

function dustClassForSurface(surface: SurfaceKind): DustClass {
  const kind = surfaceDustKind(surface);
  return kind === 'none' ? 'concrete' : kind;
}

function sparkFactor(surface: SurfaceKind): number {
  const def = SURFACE_DEFINITIONS[surface];
  return def ? clamp(def.spark, 0, 1) : 0.3;
}

function isMetalGrindSurface(surface: SurfaceKind): boolean {
  return surface === 'metal' || surface === 'coping';
}

/** Without a cached grind:start surface, rails/coping are the safest guess. */
function fallbackGrindSurface(playerSurface: SurfaceKind): SurfaceKind {
  return isMetalGrindSurface(playerSurface) ? playerSurface : 'metal';
}

/** Half the drawing-buffer height in pixels, matching THREE.PointsMaterial. */
function computePointScale(): number {
  if (typeof window === 'undefined') return 360;
  const height = window.innerHeight;
  if (!Number.isFinite(height) || height <= 0) return 360;
  const rawDpr = window.devicePixelRatio;
  const dpr = typeof rawDpr === 'number' && rawDpr > 0 ? Math.min(rawDpr, 2.5) : 1;
  return height * dpr * 0.5;
}

/**
 * GRIPTAPE's pooled, restrained VFX system.
 *
 * Owns `group` (added to the scene by the constructor) and renders:
 *  - grind sparks: velocity-aligned additive streak sprites + tiny glow
 *    sprites on metal/coping, fewer dull embers + dust puffs on concrete /
 *    marble / wood; a burst on `grind:start` and continuous emission while
 *    `player.mode === 'grind'`;
 *  - landing dust bursts + pooled surface-tinted impact rings, plus a subtle
 *    additive flash ring on clean landings (`player:land`);
 *  - powerslide smoke behind the board (`player.sliding` / `player:slide`) and
 *    occasional fine wheel dust while pushing fast on concrete/asphalt;
 *  - bail dust/debris burst (`player:bail`);
 *  - subtle camera-space speed lines above ~10 m/s (stronger above 15 m/s),
 *    only when a camera is supplied (setCamera or update arg) and never on
 *    low quality;
 *  - short gold confetti on `challenge:completed`, a tiny amber sparkle at the
 *    board when a large combo banks, and a minimal pale flash on
 *    `trick:completed`.
 *
 * All particle storage is preallocated typed arrays (no per-frame allocations)
 * sized for ultra quality; quality presets only change runtime capacities and
 * emission scales. `dispose()` unsubscribes from the event bus and releases
 * geometries, materials and textures; event handlers are no-ops once disposed.
 */
export class EffectsSystem {
  readonly group: THREE.Group;

  private readonly scene: THREE.Scene;
  private readonly textures: ParticleTextures;
  private readonly dust: ParticlePool;
  private readonly sparks: ParticlePool;
  private readonly glow: ParticlePool;
  private readonly rings: RingPool;
  private readonly speedLines: SpeedLines;
  private readonly unsubscribers: Array<() => void> = [];
  private readonly scratch: ParticleSpawn;
  private readonly camBasis: CameraBasis;

  private quality: QualityLevel;
  private config: EffectsQualityConfig;
  private camera: THREE.Camera | null = null;
  private disposed = false;
  private hasState = false;

  // Latest presentation snapshot, copied into scalars so event handlers fired
  // between update() calls can still place bursts near the player/board.
  private lastPlayerX = 0;
  private lastPlayerY = 0;
  private lastPlayerZ = 0;
  private lastPlayerVx = 0;
  private lastPlayerVz = 0;
  private lastYaw = 0;
  private lastSurface: SurfaceKind = 'concrete';
  private lastBoardX = 0;
  private lastBoardY = 0;
  private lastBoardZ = 0;
  private lastBoardVx = 0;
  private lastBoardVz = 0;

  // Active grind context, populated by grind:start and cleared on grind:end /
  // bail / reset.
  private grindTargetId: string | null = null;
  private grindSurface: SurfaceKind | null = null;

  // Continuous emission accumulators (particles per second -> integer counts).
  private grindAcc = 0;
  private grindAuxAcc = 0;
  private slideAcc = 0;
  private wheelAcc = 0;

  // Scratch horizontal unit direction (XZ plane).
  private dirX = 0;
  private dirZ = -1;

  private rngState = INITIAL_RNG;

  constructor(scene: THREE.Scene, events: EventBusLike, quality: QualityLevel = 'high') {
    this.scene = scene;
    this.quality = normalizeQuality(quality);
    this.config = getEffectsQualityConfig(this.quality);
    const ultra = getEffectsQualityConfig('ultra');

    this.group = new THREE.Group();
    this.group.name = 'effects';
    scene.add(this.group);

    this.textures = createParticleTextures();
    this.scratch = createParticleSpawn();
    this.camBasis = { rx: 1, ry: 0, rz: 0, ux: 0, uy: 1, uz: 0 };

    // Buffers are always allocated at ultra capacity; quality caps are applied
    // at runtime via setCapacity so switching quality never reallocates.
    this.dust = new ParticlePool({
      name: 'fx-dust',
      kind: 'dust',
      max: ultra.dust,
      textures: this.textures,
      fadeInFrac: 0.1,
      fadePower: 1.0,
      renderOrder: 4,
    });
    this.sparks = new ParticlePool({
      name: 'fx-sparks',
      kind: 'streak',
      max: ultra.sparks,
      textures: this.textures,
      fadeInFrac: 0,
      fadePower: 1.2,
      renderOrder: 7,
    });
    this.glow = new ParticlePool({
      name: 'fx-glow',
      kind: 'additive',
      max: ultra.glow,
      textures: this.textures,
      fadeInFrac: 0,
      fadePower: 1.5,
      renderOrder: 6,
    });
    this.rings = new RingPool(ultra.rings);
    this.speedLines = new SpeedLines(EFFECTS_MAX_SPEED_LINES);

    this.group.add(this.rings.group);
    this.group.add(this.dust.points);
    this.group.add(this.glow.points);
    this.group.add(this.sparks.points);
    this.group.add(this.speedLines.object);

    this.applyConfigToPools();

    this.unsubscribers.push(
      events.on('grind:start', (ev) => this.onGrindStart(ev)),
      events.on('grind:end', (ev) => this.onGrindEnd(ev)),
      events.on('player:land', (ev) => this.onLand(ev)),
      events.on('player:bail', (ev) => this.onBail(ev)),
      events.on('player:slide', (ev) => this.onSlide(ev)),
      events.on('player:reset', (ev) => this.onPlayerReset(ev)),
      events.on('challenge:completed', (ev) => this.onChallengeCompleted(ev)),
      events.on('combo:banked', (ev) => this.onComboBanked(ev)),
      events.on('trick:completed', (ev) => this.onTrickCompleted(ev)),
    );
  }

  getQuality(): QualityLevel {
    return this.quality;
  }

  /** Snapshot of pool occupancy/capacities (diagnostics + tests). */
  getStats(): EffectsStats {
    const dustActive = this.dust.activeCount;
    const sparksActive = this.sparks.activeCount;
    const glowActive = this.glow.activeCount;
    const ringsActive = this.rings.activeCount;
    const speedLinesActive = this.speedLines.activeCount;
    return {
      quality: this.quality,
      disposed: this.disposed,
      dustActive,
      dustCapacity: this.dust.capacity,
      sparksActive,
      sparksCapacity: this.sparks.capacity,
      glowActive,
      glowCapacity: this.glow.capacity,
      ringsActive,
      ringsCapacity: this.rings.capacity,
      speedLinesActive,
      speedLineCapacity: this.speedLines.capacity,
      totalActive: dustActive + sparksActive + glowActive + ringsActive + speedLinesActive,
    };
  }

  setQuality(q: QualityLevel): void {
    if (this.disposed) return;
    this.quality = normalizeQuality(q);
    this.config = getEffectsQualityConfig(this.quality);
    this.applyConfigToPools();
  }

  setCamera(camera: THREE.Camera): void {
    if (this.disposed) return;
    if (camera) this.camera = camera;
  }

  /**
   * Advance all effects for one rendered frame.
   * Call after the camera has been positioned and before rendering. The
   * optional `camera` argument is used for speed lines and spark streak
   * orientation, and is remembered for subsequent frames.
   */
  update(
    dt: number,
    player: Readonly<PlayerState>,
    board: Readonly<BoardState>,
    camera?: THREE.Camera,
  ): void {
    if (this.disposed) return;
    if (camera) this.camera = camera;
    const step = Number.isFinite(dt) && dt > 0 ? dt : 0;

    // Snapshot presentation state (consumed by event-driven and continuous
    // emitters; never mutates the supplied objects).
    const pos = player.position;
    const pvel = player.velocity;
    const bpos = board.position;
    const bvel = board.velocity;
    if (pos && pvel && bpos && bvel) {
      this.lastPlayerX = finiteOr(pos.x, this.lastPlayerX);
      this.lastPlayerY = finiteOr(pos.y, this.lastPlayerY);
      this.lastPlayerZ = finiteOr(pos.z, this.lastPlayerZ);
      this.lastPlayerVx = finiteOr(pvel.x, this.lastPlayerVx);
      this.lastPlayerVz = finiteOr(pvel.z, this.lastPlayerVz);
      this.lastYaw = finiteOr(player.yaw, this.lastYaw);
      this.lastSurface = normalizeSurface(player.surface);
      this.lastBoardX = finiteOr(bpos.x, this.lastPlayerX);
      this.lastBoardY = finiteOr(bpos.y, this.lastPlayerY);
      this.lastBoardZ = finiteOr(bpos.z, this.lastPlayerZ);
      this.lastBoardVx = finiteOr(bvel.x, 0);
      this.lastBoardVz = finiteOr(bvel.z, 0);
      this.hasState = true;
    }

    // Continuous emitters are clamped to at most 0.1 s of accumulation per
    // frame so a long hitch cannot dump a burst of particles.
    const emitDt = Math.min(step, 0.1);
    if (emitDt > 0) this.updateContinuous(emitDt, player);

    const basis = this.updateCameraBasis();
    const pointScale = computePointScale();

    this.dust.update(step, basis, pointScale);
    this.sparks.update(step, basis, pointScale);
    this.glow.update(step, basis, pointScale);
    this.rings.update(step);

    const lineSpeed = player.mode === 'bail' ? 0 : finiteOr(player.speed, this.lastSpeed());
    this.speedLines.update(step, lineSpeed, this.camera, this.config);
  }

  /** Clear every live particle, ring, speed line and emission accumulator. */
  reset(): void {
    if (this.disposed) return;
    this.dust.reset();
    this.sparks.reset();
    this.glow.reset();
    this.rings.reset();
    this.speedLines.reset();
    this.grindAcc = 0;
    this.grindAuxAcc = 0;
    this.slideAcc = 0;
    this.wheelAcc = 0;
    this.grindTargetId = null;
    this.grindSurface = null;
    this.rngState = INITIAL_RNG;
    this.hasState = false;
  }

  /** Unsubscribe, release GPU resources and detach the group from the scene. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const off of this.unsubscribers) {
      try {
        off();
      } catch {
        // A misbehaving bus must not prevent resource cleanup.
      }
    }
    this.unsubscribers.length = 0;
    this.camera = null;
    this.dust.dispose();
    this.sparks.dispose();
    this.glow.dispose();
    this.rings.dispose();
    this.speedLines.dispose();
    this.textures.dispose();
    this.scene.remove(this.group);
    this.group.clear();
  }

  // -------------------------------------------------------------------------
  // Configuration / camera helpers
  // -------------------------------------------------------------------------

  private applyConfigToPools(): void {
    this.dust.setCapacity(this.config.dust);
    this.sparks.setCapacity(this.config.sparks);
    this.glow.setCapacity(this.config.glow);
    this.rings.setCapacity(this.config.rings);
    this.speedLines.setCapacity(this.config.speedLines);
  }

  private updateCameraBasis(): CameraBasis | null {
    const cam = this.camera;
    if (cam === null) return null;
    cam.updateWorldMatrix(true, false);
    const e = cam.matrixWorld.elements;
    const b = this.camBasis;
    b.rx = e[0];
    b.ry = e[1];
    b.rz = e[2];
    b.ux = e[4];
    b.uy = e[5];
    b.uz = e[6];
    if (!Number.isFinite(b.rx + b.ry + b.rz + b.ux + b.uy + b.uz)) return null;
    return b;
  }

  private lastSpeed(): number {
    return Math.hypot(this.lastPlayerVx, this.lastPlayerVz);
  }

  private rand(): number {
    let s = this.rngState;
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    this.rngState = s | 0;
    return (s >>> 0) / 4294967296;
  }

  private range(min: number, max: number): number {
    return min + (max - min) * this.rand();
  }

  /** Populate dirX/dirZ from board velocity, then player velocity, then yaw. */
  private setDir(
    boardVx: number,
    boardVz: number,
    playerVx: number,
    playerVz: number,
    yaw: number,
  ): void {
    let vx = finiteOr(boardVx, 0);
    let vz = finiteOr(boardVz, 0);
    let len = Math.hypot(vx, vz);
    if (len < 0.35) {
      vx = finiteOr(playerVx, 0);
      vz = finiteOr(playerVz, 0);
      len = Math.hypot(vx, vz);
    }
    if (len >= 0.35) {
      this.dirX = vx / len;
      this.dirZ = vz / len;
    } else {
      const y = finiteOr(yaw, 0);
      // yaw 0 faces -Z; positive yaw turns left.
      this.dirX = -Math.sin(y);
      this.dirZ = -Math.cos(y);
    }
  }

  private setDirFromLastState(): void {
    this.setDir(this.lastBoardVx, this.lastBoardVz, this.lastPlayerVx, this.lastPlayerVz, this.lastYaw);
  }

  // -------------------------------------------------------------------------
  // Event handlers
  // -------------------------------------------------------------------------

  private onGrindStart(ev: GrindStartEvent): void {
    if (this.disposed) return;
    const surface = normalizeSurface(ev.surface);
    this.grindTargetId = ev.targetId;
    this.grindSurface = surface;
    this.grindAcc = 0;
    this.grindAuxAcc = 0;

    const x = finiteOr(ev.position?.x, this.lastPlayerX);
    const y = finiteOr(ev.position?.y, this.lastPlayerY);
    const z = finiteOr(ev.position?.z, this.lastPlayerZ);
    const speed = Math.max(0, finiteOr(ev.speed, 0));
    this.setDirFromLastState();
    this.emitGrindBurst(x, y + 0.03, z, speed, surface);
  }

  private onGrindEnd(_ev: GrindEndEvent): void {
    if (this.disposed) return;
    // Only one grind can be active at a time, so any grind:end clears the
    // cached target/surface (even if the target id was never recorded).
    this.grindTargetId = null;
    this.grindSurface = null;
    this.grindAcc = 0;
    this.grindAuxAcc = 0;
  }

  private onPlayerReset(_ev: PlayerResetEvent): void {
    if (this.disposed) return;
    this.grindTargetId = null;
    this.grindSurface = null;
    this.grindAcc = 0;
    this.grindAuxAcc = 0;
    this.slideAcc = 0;
    this.wheelAcc = 0;
  }

  private onLand(ev: LandEvent): void {
    if (this.disposed) return;
    const surface = normalizeSurface(ev.surface);
    const px = finiteOr(ev.position?.x, this.lastPlayerX);
    const py = finiteOr(ev.position?.y, this.lastPlayerY);
    const pz = finiteOr(ev.position?.z, this.lastPlayerZ);
    const impact = clamp(finiteOr(ev.impact, 0), 0, 30);
    const airTime = clamp(finiteOr(ev.airTime, 0), 0, 4);
    const strength = clamp(impact / 9 + airTime * 0.16, 0, 1.25);
    const capped = Math.min(1, strength);
    const quality = this.config.rateScale;
    const dustClass = dustClassForSurface(surface);
    const palette = DUST_PALETTES[dustClass];
    const plastic = surfaceDustKind(surface) === 'none';

    // Surface-tinted expanding dust ring (heavier landings make larger rings).
    const ringEnd = 0.5 + 1.35 * strength;
    this.rings.spawn(
      px,
      py + 0.022,
      pz,
      0.12,
      ringEnd,
      0.4 + 0.2 * capped,
      palette.ring[0],
      palette.ring[1],
      palette.ring[2],
      clamp(0.16 + 0.22 * strength, 0, 0.5),
      false,
    );

    // Clean/perfect landings add a subtle additive flash ring.
    if (ev.clean) {
      const flashEnd = 0.36 + 0.6 * strength;
      const flash = RING_FLASH_COLOR;
      this.rings.spawn(
        px,
        py + 0.027,
        pz,
        0.1,
        flashEnd,
        0.24 + 0.12 * capped,
        flash[0],
        flash[1],
        flash[2],
        0.24 + 0.16 * capped,
        true,
      );
    }

    // Dust burst (heavier landings throw larger, denser puffs). Most puffs
    // billow ahead along the rider's heading so they are visible at the lower
    // edge of the first-person view; the rest roll out radially at the feet.
    const fwdX = -Math.sin(this.lastYaw);
    const fwdZ = -Math.cos(this.lastYaw);
    const sideX = -fwdZ;
    const sideZ = fwdX;
    const count = Math.max(
      1,
      Math.round((3 + 14 * capped) * quality * (plastic ? 0.5 : 1)),
    );
    for (let i = 0; i < count; i++) {
      let x: number;
      let z: number;
      let vx: number;
      let vz: number;
      if (i % 5 < 3) {
        const ahead = this.range(0.75, 1.55);
        const lateral = this.range(-0.55, 0.55);
        x = px + fwdX * ahead + sideX * lateral;
        z = pz + fwdZ * ahead + sideZ * lateral;
        const fwdVel = this.range(0.9, 2.3) * (0.6 + 0.5 * capped);
        const sideVel = this.range(-0.7, 0.7) * (0.5 + 0.4 * capped);
        vx = fwdX * fwdVel + sideX * sideVel;
        vz = fwdZ * fwdVel + sideZ * sideVel;
      } else {
        const ang = this.rand() * TAU;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const offset = this.range(0.08, 0.28);
        const out = this.range(0.55, 1.6) * (0.55 + 0.7 * strength);
        x = px + ca * offset;
        z = pz + sa * offset;
        vx = ca * out;
        vz = sa * out;
      }
      const size0 = this.range(0.14, 0.22) * (0.8 + 0.22 * capped);
      const size1 = size0 * this.range(2.6, 3.6);
      const life = this.range(0.45, 0.75) * (0.85 + 0.25 * capped);
      const alpha = this.range(0.42, 0.6) * (0.7 + 0.3 * capped) * (plastic ? 0.7 : 1);
      this.emitDust(
        x,
        py + this.range(0.05, 0.13),
        z,
        vx,
        this.range(0.35, 1.15) * (0.55 + 0.55 * strength),
        vz,
        pickRGB(palette.puff, this.rand()),
        size0,
        size1,
        life,
        alpha,
        this.range(-0.2, 0.1),
        this.range(2.2, 3.1),
      );
    }

    // Surface debris chips: warm wood flecks, dirt clods, metal specks and a
    // few concrete pebbles on heavy landings.
    let chipCount = 0;
    if (dustClass === 'wood' || dustClass === 'dirt') {
      chipCount = Math.round((2 + 5 * capped) * quality);
    } else if (dustClass === 'metal') {
      chipCount = Math.round((1 + 3 * capped) * quality);
    } else if (strength > 0.75) {
      chipCount = Math.round(2 * quality);
    }
    for (let i = 0; chipCount > 0 && i < chipCount; i++) {
      const ang = this.rand() * TAU;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const out = this.range(1.1, 3.0) * (0.6 + 0.5 * strength);
      const size = this.range(0.035, 0.06);
      const chip = this.rand() < 0.62 ? palette.chip : palette.chipAlt;
      this.emitDebris(
        px + ca * 0.12,
        py + this.range(0.05, 0.12),
        pz + sa * 0.12,
        ca * out,
        this.range(1.4, 3.1) * (0.55 + 0.5 * capped),
        sa * out,
        chip,
        size,
        size * 0.85,
        this.range(0.38, 0.62),
        this.range(0.6, 0.88),
        this.range(9.5, 12),
        this.range(0.4, 0.8),
        0.25,
        py + 0.01,
      );
    }
  }

  private onBail(ev: BailEvent): void {
    if (this.disposed) return;
    this.grindTargetId = null;
    this.grindSurface = null;
    this.grindAcc = 0;
    this.grindAuxAcc = 0;
    this.slideAcc = 0;
    this.wheelAcc = 0;

    const surface = this.hasState ? this.lastSurface : 'concrete';
    const px = finiteOr(ev.position?.x, this.hasState ? this.lastPlayerX : 0);
    const py = finiteOr(ev.position?.y, this.hasState ? this.lastPlayerY : 0);
    const pz = finiteOr(ev.position?.z, this.hasState ? this.lastPlayerZ : 0);
    const impact = clamp(finiteOr(ev.impact, 0), 0, 30);
    const strength = clamp(0.55 + impact / 11, 0, 1.3);
    const capped = Math.min(1, strength);
    const quality = this.config.rateScale;
    const dustClass = dustClassForSurface(surface);
    const palette = DUST_PALETTES[dustClass];
    // Forward bias keeps the cloud readable from the first-person camera
    // (which sits above the bail position) instead of blooming only behind it.
    const fx = -Math.sin(this.lastYaw);
    const fz = -Math.cos(this.lastYaw);

    // Grounded dust cloud (lower, wider and heavier than a landing puff).
    const count = Math.max(2, Math.round((8 + 9 * capped) * quality));
    for (let i = 0; i < count; i++) {
      const ang = this.rand() * TAU;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const offset = this.range(0.08, 0.32);
      const ahead = this.range(0.35, 1.15);
      const out = this.range(1.0, 3.0) * (0.55 + 0.55 * strength);
      const size0 = this.range(0.15, 0.24) * (0.85 + 0.25 * capped);
      const size1 = size0 * this.range(2.8, 3.8);
      const life = this.range(0.5, 0.92) * (0.85 + 0.25 * capped);
      const alpha = this.range(0.38, 0.56) * (0.75 + 0.25 * capped);
      this.emitDust(
        px + fx * ahead + ca * offset,
        py + this.range(0.05, 0.16),
        pz + fz * ahead + sa * offset,
        fx * this.range(0.6, 1.8) + ca * out,
        this.range(0.6, 2.1) * (0.5 + 0.6 * capped),
        fz * this.range(0.6, 1.8) + sa * out,
        pickRGB(palette.puff, this.rand()),
        size0,
        size1,
        life,
        alpha,
        this.range(-0.15, 0.12),
        this.range(2.2, 3.2),
      );
    }

    // Airborne debris kicked out from under the board.
    const chips = Math.max(1, Math.round((4 + 4 * capped) * quality));
    for (let i = 0; i < chips; i++) {
      const ang = this.rand() * TAU;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const ahead = this.range(0.3, 1.0);
      const out = this.range(1.2, 3.6) * (0.55 + 0.5 * capped);
      const size = this.range(0.035, 0.062);
      const chip = this.rand() < 0.62 ? palette.chip : palette.chipAlt;
      this.emitDebris(
        px + fx * ahead + ca * 0.08,
        py + this.range(0.06, 0.2),
        pz + fz * ahead + sa * 0.08,
        fx * this.range(0.6, 1.8) + ca * out,
        this.range(1.2, 3.0) * (0.55 + 0.55 * capped),
        fz * this.range(0.6, 1.8) + sa * out,
        chip,
        size,
        size * 0.85,
        this.range(0.38, 0.66),
        this.range(0.65, 0.9),
        this.range(10, 12.5),
        this.range(0.4, 0.8),
        0.28,
        py + 0.01,
      );
    }

    // A single soft dust ring gives heavy falls a readable ground contact.
    if (impact > 2 || ev.reason === 'impact') {
      this.rings.spawn(
        px,
        py + 0.022,
        pz,
        0.15,
        0.75 + 0.85 * capped,
        0.45,
        palette.ring[0],
        palette.ring[1],
        palette.ring[2],
        clamp(0.22 + 0.12 * capped, 0, 0.4),
        false,
      );
    }
  }

  private onSlide(ev: SlideEvent): void {
    if (this.disposed || !this.hasState) return;
    const speed = Math.max(0, finiteOr(ev.speed, this.lastSpeed()));
    if (speed < 1.6) return;
    const surface = normalizeSurface(ev.surface ?? this.lastSurface);
    const speedN = clamp(speed / 12, 0, 1);
    const count = Math.max(1, Math.round((3 + 3 * speedN) * this.config.rateScale));
    this.setDirFromLastState();
    for (let i = 0; i < count; i++) {
      this.emitSlidePuff(
        surface,
        speedN,
        this.lastPlayerX,
        this.lastPlayerY,
        this.lastPlayerZ,
        true,
        speed,
      );
    }
  }

  private onChallengeCompleted(_ev: ChallengeCompletedEvent): void {
    if (this.disposed || !this.hasState) return;
    // Short gold confetti burst just ahead of the rider at eye level so it
    // reads immediately in first person and still sits near the body.
    const fx = -Math.sin(this.lastYaw);
    const fz = -Math.cos(this.lastYaw);
    const lx = -fz;
    const lz = fx;
    const cx = this.lastPlayerX + fx * 0.65;
    const cy = this.lastPlayerY + 1.25;
    const cz = this.lastPlayerZ + fz * 0.65;
    const count = clamp(Math.round(26 * this.config.rateScale), 4, 36);
    for (let i = 0; i < count; i++) {
      const ang = this.rand() * TAU;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const dirFx = fx * ca + lx * sa;
      const dirFz = fz * ca + lz * sa;
      const out = this.range(1.2, 3.8);
      const size0 = this.range(0.055, 0.095);
      const spread = this.range(-0.22, 0.22);
      // Normal-blended (not additive) flecks keep their marigold colour when
      // seen against the teal sky instead of washing out to pale cyan.
      this.emitDebris(
        cx + lx * spread + this.range(-0.12, 0.12),
        cy + this.range(-0.12, 0.18),
        cz + lz * spread + this.range(-0.12, 0.12),
        dirFx * out + fx * this.range(0.2, 1.0),
        this.range(2.0, 4.2),
        dirFz * out + fz * this.range(0.2, 1.0),
        pickRGB(CONFETTI_COLORS, this.rand()),
        size0,
        size0,
        this.range(0.65, 1.05),
        this.range(0.85, 1.0),
        this.range(6.0, 8.5),
        this.range(0.9, 1.4),
        0,
        -1e9,
      );
    }
  }

  private onComboBanked(ev: ComboBankedEvent): void {
    if (this.disposed || !this.hasState) return;
    const points = finiteOr(ev.points, 0);
    const multiplier = finiteOr(ev.multiplier, 1);
    if (points < LARGE_COMBO_POINTS && multiplier < LARGE_COMBO_MULTIPLIER) return;
    // Tiny restrained amber sparkle popping off the deck and drifting forward
    // into view (the board itself sits below the first-person camera).
    this.setDirFromLastState();
    const dx = this.dirX;
    const dz = this.dirZ;
    const lx = -dz;
    const lz = dx;
    const count = Math.max(2, Math.round(7 * this.config.rateScale));
    for (let i = 0; i < count; i++) {
      const fwd = this.range(0.3, 0.58);
      const lat = this.range(-0.16, 0.16);
      const size0 = this.range(0.05, 0.08);
      const side = this.range(-0.45, 0.45);
      this.emitGlow(
        this.lastBoardX + dx * fwd + lx * lat,
        this.lastBoardY + this.range(0.22, 0.36),
        this.lastBoardZ + dz * fwd + lz * lat,
        dx * this.range(1.8, 2.8) + lx * side,
        this.range(2.4, 3.4),
        dz * this.range(1.8, 2.8) + lz * side,
        pickRGB(AMBER_SPARKLE_COLORS, this.rand()),
        size0,
        size0 * 0.5,
        this.range(0.42, 0.68),
        this.range(0.6, 0.85),
        2.6,
        1.5,
      );
    }
  }

  private onTrickCompleted(_ev: TrickCompletedEvent): void {
    if (this.disposed || !this.hasState) return;
    // Minimal pale flash popping off the board catch; kept very small so
    // combos stay readable without visual noise.
    this.setDirFromLastState();
    const dx = this.dirX;
    const dz = this.dirZ;
    const lx = -dz;
    const lz = dx;
    const count = Math.max(1, Math.round(4 * this.config.rateScale));
    for (let i = 0; i < count; i++) {
      const fwd = this.range(0.28, 0.55);
      const lat = this.range(-0.14, 0.14);
      const size0 = this.range(0.045, 0.075);
      const side = this.range(-0.35, 0.35);
      this.emitGlow(
        this.lastBoardX + dx * fwd + lx * lat,
        this.lastBoardY + this.range(0.12, 0.22),
        this.lastBoardZ + dz * fwd + lz * lat,
        dx * this.range(1.5, 2.4) + lx * side,
        this.range(2.0, 3.0),
        dz * this.range(1.5, 2.4) + lz * side,
        pickRGB(TRICK_FLASH_COLORS, this.rand()),
        size0,
        size0 * 0.5,
        this.range(0.22, 0.34),
        this.range(0.5, 0.7),
        1.6,
        2.0,
      );
    }
  }

  // -------------------------------------------------------------------------
  // Continuous emitters
  // -------------------------------------------------------------------------

  private updateContinuous(dt: number, player: Readonly<PlayerState>): void {
    this.updateGrind(dt, player);
    this.updateSlide(dt, player);
    this.updateWheelDust(dt, player);
  }

  private updateGrind(dt: number, player: Readonly<PlayerState>): void {
    const speed = Math.max(0, finiteOr(player.speed, 0));
    if (player.mode !== 'grind' || speed < 0.5) {
      this.grindAcc = 0;
      this.grindAuxAcc = 0;
      return;
    }
    const px = this.lastPlayerX;
    const py = this.lastPlayerY + 0.03;
    const pz = this.lastPlayerZ;
    if (!Number.isFinite(px + py + pz)) return;

    this.setDirFromLastState();
    const dx = this.dirX;
    const dz = this.dirZ;
    // Trust the cached grind:start surface only while it matches the player's
    // active grind target (or when one side has no id yet); otherwise fall back
    // to the best guess from the player's current surface.
    const surfaceMatches =
      this.grindSurface !== null &&
      (player.grindTargetId === null ||
        this.grindTargetId === null ||
        player.grindTargetId === this.grindTargetId);
    const surface = surfaceMatches && this.grindSurface !== null
      ? this.grindSurface
      : fallbackGrindSurface(this.lastSurface);
    const speedN = clamp((speed - 1.5) / 11.5, 0, 1);
    const energy = 0.35 + 0.65 * speedN;
    const spark = sparkFactor(surface);
    const quality = this.config.rateScale;

    if (isMetalGrindSurface(surface)) {
      // Bright, fast sparks + tiny glow sprites; rates scale strongly with
      // speed so slow grinds stay restrained.
      const rate = (6 + 46 * Math.pow(speedN, 1.25)) * (0.45 + 0.55 * spark) * quality;
      this.grindAcc = Math.min(this.grindAcc + rate * dt, 3);
      let n = Math.floor(this.grindAcc);
      this.grindAcc -= n;
      n = Math.min(n, 12);
      for (let i = 0; i < n; i++) this.emitMetalSpark(px, py, pz, dx, dz, energy, speed);

      const glowRate = rate * 0.32;
      this.grindAuxAcc = Math.min(this.grindAuxAcc + glowRate * dt, 2);
      let gn = Math.floor(this.grindAuxAcc);
      this.grindAuxAcc -= gn;
      gn = Math.min(gn, 4);
      for (let i = 0; i < gn; i++) this.emitGrindGlow(px, py, pz, dx, dz, energy, speed);
    } else {
      // Concrete / marble / wood: fewer, shorter dull sparks + dust puffs.
      const rate = (2.2 + 11 * Math.pow(speedN, 1.25)) * (0.45 + spark * 0.85) * quality;
      this.grindAcc = Math.min(this.grindAcc + rate * dt, 2);
      let n = Math.floor(this.grindAcc);
      this.grindAcc -= n;
      n = Math.min(n, 8);
      for (let i = 0; i < n; i++) this.emitDullSpark(px, py, pz, dx, dz, surface, energy, speed);

      const dustRate = (4 + 13 * Math.pow(speedN, 1.05)) * (0.85 + 0.3 * spark) * quality;
      this.grindAuxAcc = Math.min(this.grindAuxAcc + dustRate * dt, 2);
      let dn = Math.floor(this.grindAuxAcc);
      this.grindAuxAcc -= dn;
      dn = Math.min(dn, 6);
      for (let i = 0; i < dn; i++) this.emitGrindDust(px, py, pz, dx, dz, surface, energy, speed);
    }
  }

  private updateSlide(dt: number, player: Readonly<PlayerState>): void {
    const speed = Math.max(0, finiteOr(player.speed, 0));
    if (!player.sliding || speed < 2.0) {
      this.slideAcc = 0;
      return;
    }
    const px = this.lastPlayerX;
    const py = this.lastPlayerY;
    const pz = this.lastPlayerZ;
    if (!Number.isFinite(px + py + pz)) return;

    this.setDirFromLastState();
    const surface = this.lastSurface;
    const speedN = clamp((speed - 2) / 10, 0, 1);
    const rate = (8 + 20 * speedN) * this.config.rateScale;
    this.slideAcc = Math.min(this.slideAcc + rate * dt, 2);
    let n = Math.floor(this.slideAcc);
    this.slideAcc -= n;
    n = Math.min(n, 7);
    for (let i = 0; i < n; i++) this.emitSlidePuff(surface, speedN, px, py, pz, false, speed);
  }

  private updateWheelDust(dt: number, player: Readonly<PlayerState>): void {
    const speed = Math.max(0, finiteOr(player.speed, 0));
    const surface = this.lastSurface;
    if (
      !player.grounded ||
      !player.pushing ||
      player.sliding ||
      speed <= 3.0 ||
      surfaceDustKind(surface) !== 'concrete'
    ) {
      this.wheelAcc = 0;
      return;
    }
    const px = this.lastPlayerX;
    const py = this.lastPlayerY;
    const pz = this.lastPlayerZ;
    if (!Number.isFinite(px + py + pz)) return;

    this.setDirFromLastState();
    const speedN = clamp((speed - 3) / 8, 0, 1);
    const rate = (2.2 + 4.2 * speedN) * this.config.rateScale;
    this.wheelAcc = Math.min(this.wheelAcc + rate * dt, 1.5);
    let n = Math.floor(this.wheelAcc);
    this.wheelAcc -= n;
    n = Math.min(n, 2);
    for (let i = 0; i < n; i++) this.emitWheelWisp(surface, speedN, px, py, pz, speed);
  }

  // -------------------------------------------------------------------------
  // Emitter helpers
  // -------------------------------------------------------------------------

  private emitGrindBurst(x: number, y: number, z: number, speed: number, surface: SurfaceKind): void {
    if (!Number.isFinite(x + y + z + speed)) return;
    const dx = this.dirX;
    const dz = this.dirZ;
    const speedN = clamp((speed - 1.5) / 12, 0, 1);
    const energy = 0.4 + 0.6 * speedN;
    const spark = sparkFactor(surface);
    const quality = this.config.rateScale;

    if (isMetalGrindSurface(surface)) {
      const n = Math.max(1, Math.round((8 + 10 * speedN) * (0.55 + 0.45 * spark) * quality));
      for (let i = 0; i < n; i++) this.emitMetalSpark(x, y, z, dx, dz, energy, speed);
      const gn = Math.max(1, Math.round(n * 0.4));
      for (let i = 0; i < gn; i++) this.emitGrindGlow(x, y, z, dx, dz, energy, speed);
    } else {
      const n = Math.max(1, Math.round((2 + 5 * speedN) * (0.45 + spark * 0.7) * quality));
      for (let i = 0; i < n; i++) this.emitDullSpark(x, y, z, dx, dz, surface, energy, speed);
      const pn = Math.max(1, Math.round((1 + 2 * speedN) * quality));
      for (let i = 0; i < pn; i++) this.emitGrindDust(x, y, z, dx, dz, surface, energy, speed);
    }
  }

  private emitMetalSpark(
    x: number,
    y: number,
    z: number,
    dx: number,
    dz: number,
    energy: number,
    carry: number,
  ): void {
    const lx = -dz;
    const lz = dx;
    // Two families keep sparks readable in first person and in replay:
    //  - "spray" sparks leave faster than the rider so they arc ahead along
    //    the rail into the lower part of the first-person view;
    //  - "trail" sparks stream back from the rail contact point.
    const spray = this.rand() < 0.55;
    const ahead = spray ? this.range(0.1, 0.55) : this.range(0.2, 0.75);
    const lateralAt = this.range(-0.05, 0.05);
    const sx = x + dx * ahead + lx * lateralAt;
    const sy = y + this.range(0, 0.03);
    const sz = z + dz * ahead + lz * lateralAt;
    const along = spray
      ? carry * 0.92 + this.range(2.0, 5.2)
      : this.range(-4.2, 0.2) * (0.7 + 0.4 * energy);
    const lateral = this.range(-1.25, 1.25);
    const vx = dx * along + lx * lateral;
    const vz = dz * along + lz * lateral;
    const vy = spray
      ? this.range(1.2, 3.8) * (0.75 + 0.35 * energy)
      : this.range(0.7, 3.0) * (0.75 + 0.35 * energy);
    const size0 = this.range(0.065, 0.115) * (0.85 + 0.25 * energy);
    const life =
      (spray ? this.range(0.22, 0.38) : this.range(0.17, 0.33)) * (0.85 + 0.3 * energy);
    const color = pickRGB(METAL_SPARK_COLORS, this.rand());
    const floorY = sy - this.range(SPARK_FLOOR_MIN, SPARK_FLOOR_MAX);
    this.emitSpark(
      sx,
      sy,
      sz,
      vx,
      vy,
      vz,
      color,
      size0,
      size0 * 0.5,
      life,
      this.range(0.78, 1.0),
      this.range(10.5, 15),
      this.range(0.7, 1.6),
      0.34,
      floorY,
    );
  }

  private emitGrindGlow(
    x: number,
    y: number,
    z: number,
    dx: number,
    dz: number,
    energy: number,
    carry: number,
  ): void {
    const lx = -dz;
    const lz = dx;
    const ahead = this.range(0.55, 1.35) * (0.65 + 0.45 * energy);
    const lateralAt = this.range(-0.05, 0.05);
    const along = carry * 0.9 + this.range(0.2, 1.6);
    const lateral = this.range(-0.5, 0.5);
    const vx = dx * along + lx * lateral;
    const vz = dz * along + lz * lateral;
    const vy = this.range(0.15, 0.9);
    const size0 = this.range(0.1, 0.2) * (0.8 + 0.3 * energy);
    this.emitGlow(
      x + dx * ahead + lx * lateralAt,
      y + this.range(0, 0.04),
      z + dz * ahead + lz * lateralAt,
      vx,
      vy,
      vz,
      pickRGB(GRIND_GLOW_COLORS, this.rand()),
      size0,
      size0 * 0.55,
      this.range(0.08, 0.17),
      this.range(0.5, 0.72),
      1.5,
      1.8,
    );
  }

  private emitDullSpark(
    x: number,
    y: number,
    z: number,
    dx: number,
    dz: number,
    surface: SurfaceKind,
    energy: number,
    carry: number,
  ): void {
    const lx = -dz;
    const lz = dx;
    const spray = this.rand() < 0.4;
    const ahead = spray ? this.range(0.12, 0.5) : this.range(0.2, 0.7);
    const lateralAt = this.range(-0.04, 0.04);
    const along = spray
      ? carry * 0.92 + this.range(0.8, 2.8)
      : this.range(-1.9, 0.15) * (0.7 + 0.35 * energy);
    const lateral = this.range(-0.7, 0.7);
    const vx = dx * along + lx * lateral;
    const vz = dz * along + lz * lateral;
    const vy = spray ? this.range(0.8, 2.2) : this.range(0.4, 1.6);
    const size0 = this.range(0.045, 0.078);
    const surfaceKey = surface === 'marble' || surface === 'wood' ? surface : 'concrete';
    const color = pickRGB(DULL_SPARK_COLORS[surfaceKey], this.rand());
    const sy = y + this.range(0, 0.02);
    this.emitSpark(
      x + dx * ahead + lx * lateralAt,
      sy,
      z + dz * ahead + lz * lateralAt,
      vx,
      vy,
      vz,
      color,
      size0,
      size0 * 0.5,
      this.range(0.13, 0.27),
      this.range(0.5, 0.75),
      11.5,
      2.2,
      0.22,
      sy - 0.4,
    );
  }

  private emitGrindDust(
    x: number,
    y: number,
    z: number,
    dx: number,
    dz: number,
    surface: SurfaceKind,
    energy: number,
    carry: number,
  ): void {
    const palette = DUST_PALETTES[dustClassForSurface(surface)];
    const lx = -dz;
    const lz = dx;
    // Low dust drifting off the grind line; seeded ahead along travel with most
    // of the rider's momentum so it stays visible from the first-person camera.
    const ahead = this.range(0.6, 1.35) * (0.65 + 0.45 * energy);
    const lateralAt = this.range(-0.06, 0.06);
    const along = carry * 0.88 + this.range(-0.2, 0.5);
    const lateral = this.range(-0.45, 0.45);
    const vx = dx * along + lx * lateral;
    const vz = dz * along + lz * lateral;
    const vy = this.range(0.2, 0.8) * (0.6 + 0.4 * energy);
    const size0 = this.range(0.15, 0.24) * (0.85 + 0.25 * energy);
    const size1 = size0 * this.range(2.8, 3.8);
    const life = this.range(0.34, 0.62) * (0.85 + 0.2 * energy);
    this.emitDust(
      x + dx * ahead + lx * lateralAt,
      y + this.range(0, 0.03),
      z + dz * ahead + lz * lateralAt,
      vx,
      vy,
      vz,
      pickRGB(palette.puff, this.rand()),
      size0,
      size1,
      life,
      this.range(0.42, 0.58),
      this.range(-0.18, 0.08),
      this.range(2.2, 3.0),
    );
  }

  private emitSlidePuff(
    surface: SurfaceKind,
    speedN: number,
    px: number,
    py: number,
    pz: number,
    burst: boolean,
    carry: number,
  ): void {
    const dx = this.dirX;
    const dz = this.dirZ;
    const lx = -dz;
    const lz = dx;
    // Low smoke rolling off the board's sides. Puffs are seeded along the
    // travel line and carry part of the rider's momentum, so they stay in the
    // first-person view briefly before drifting back behind the board.
    const lateral = burst ? this.range(-0.6, 0.6) : this.range(-0.42, 0.42);
    const ahead = burst ? this.range(0.3, 1.3) : this.range(0.85, 1.75);
    const x = px + dx * ahead + lx * lateral;
    const z = pz + dz * ahead + lz * lateral;
    const y = py + this.range(0.06, 0.2);
    const palette = DUST_PALETTES[dustClassForSurface(surface)];
    const dim = surfaceDustKind(surface) === 'none' ? 0.55 : 1;
    const along = carry * (burst ? 0.72 : 0.78) + this.range(-0.3, 0.3);
    const side = this.range(-0.8, 0.8) * (burst ? 1.3 : 1);
    const vx = dx * along + lx * side;
    const vz = dz * along + lz * side;
    const vy = this.range(0.5, 1.4) * (0.6 + 0.5 * speedN) * (burst ? 1.15 : 1);
    const size0 = this.range(0.15, 0.24) * (0.85 + 0.3 * speedN);
    const size1 = size0 * this.range(2.8, 3.8);
    const life = this.range(0.55, 0.92) * (0.9 + 0.2 * speedN);
    const alpha =
      this.range(0.4, 0.54) * (0.65 + 0.35 * speedN) * dim * (burst ? 1.1 : 1);
    this.emitDust(
      x,
      y,
      z,
      vx,
      vy,
      vz,
      pickRGB(palette.puff, this.rand()),
      size0,
      size1,
      life,
      alpha,
      this.range(-0.15, 0.12),
      this.range(2.0, 2.9),
    );
  }

  private emitWheelWisp(
    surface: SurfaceKind,
    speedN: number,
    px: number,
    py: number,
    pz: number,
    carry: number,
  ): void {
    const dx = this.dirX;
    const dz = this.dirZ;
    const lx = -dz;
    const lz = dx;
    // Fine wisps kicked up near the pushing wheel; biased ahead of the eye
    // line with partial rider momentum so they register in first person.
    const lateral = this.range(-0.16, 0.16);
    const ahead = this.range(0.9, 1.5);
    const x = px + dx * ahead + lx * lateral;
    const z = pz + dz * ahead + lz * lateral;
    const y = py + this.range(0.04, 0.09);
    const palette = DUST_PALETTES[dustClassForSurface(surface)];
    const along = carry * 0.72 + this.range(-0.2, 0.2);
    const side = this.range(-0.3, 0.3);
    const vx = dx * along + lx * side;
    const vz = dz * along + lz * side;
    const vy = this.range(0.12, 0.42);
    const size0 = this.range(0.08, 0.12);
    const size1 = size0 * this.range(2.3, 3.0);
    const life = this.range(0.3, 0.5) * (0.9 + 0.2 * speedN);
    const alpha = this.range(0.2, 0.28) * (0.7 + 0.3 * speedN);
    this.emitDust(
      x,
      y,
      z,
      vx,
      vy,
      vz,
      pickRGB(palette.puff, this.rand()),
      size0,
      size1,
      life,
      alpha,
      this.range(-0.05, 0.08),
      this.range(2.4, 3.2),
    );
  }

  private emitDust(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    color: RGB,
    size0: number,
    size1: number,
    life: number,
    alpha: number,
    gravity: number,
    drag: number,
  ): void {
    const s = this.scratch;
    s.x = x;
    s.y = y;
    s.z = z;
    s.vx = vx;
    s.vy = vy;
    s.vz = vz;
    s.r = color[0];
    s.g = color[1];
    s.b = color[2];
    s.size0 = size0;
    s.size1 = size1;
    s.life = life;
    s.alpha = alpha;
    s.gravity = gravity;
    s.drag = drag;
    s.bounce = 0;
    s.floorY = -1e9;
    s.angle = 0;
    this.dust.spawn(s);
  }

  private emitDebris(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    color: RGB,
    size0: number,
    size1: number,
    life: number,
    alpha: number,
    gravity: number,
    drag: number,
    bounce: number,
    floorY: number,
  ): void {
    const s = this.scratch;
    s.x = x;
    s.y = y;
    s.z = z;
    s.vx = vx;
    s.vy = vy;
    s.vz = vz;
    s.r = color[0];
    s.g = color[1];
    s.b = color[2];
    s.size0 = size0;
    s.size1 = size1;
    s.life = life;
    s.alpha = alpha;
    s.gravity = gravity;
    s.drag = drag;
    s.bounce = bounce;
    s.floorY = floorY;
    s.angle = 0;
    this.dust.spawn(s);
  }

  private emitSpark(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    color: RGB,
    size0: number,
    size1: number,
    life: number,
    alpha: number,
    gravity: number,
    drag: number,
    bounce: number,
    floorY: number,
  ): void {
    const s = this.scratch;
    s.x = x;
    s.y = y;
    s.z = z;
    s.vx = vx;
    s.vy = vy;
    s.vz = vz;
    s.r = color[0];
    s.g = color[1];
    s.b = color[2];
    s.size0 = size0;
    s.size1 = size1;
    s.life = life;
    s.alpha = alpha;
    s.gravity = gravity;
    s.drag = drag;
    s.bounce = bounce;
    s.floorY = floorY;
    s.angle = this.rand() * TAU;
    this.sparks.spawn(s);
  }

  private emitGlow(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    color: RGB,
    size0: number,
    size1: number,
    life: number,
    alpha: number,
    gravity: number,
    drag: number,
  ): void {
    const s = this.scratch;
    s.x = x;
    s.y = y;
    s.z = z;
    s.vx = vx;
    s.vy = vy;
    s.vz = vz;
    s.r = color[0];
    s.g = color[1];
    s.b = color[2];
    s.size0 = size0;
    s.size1 = size1;
    s.life = life;
    s.alpha = alpha;
    s.gravity = gravity;
    s.drag = drag;
    s.bounce = 0;
    s.floorY = -1e9;
    s.angle = 0;
    this.glow.spawn(s);
  }
}
