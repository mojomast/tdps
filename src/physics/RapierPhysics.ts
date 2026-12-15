/**
 * GRIPTAPE — static-world Rapier physics queries.
 *
 * Owns a private Rapier world containing one fixed rigid body with every
 * static collider attached to it. The gameplay controller never simulates a
 * dynamic body here: this module only answers geometric queries (ray casts,
 * shape casts, overlaps) against the authored world.
 *
 * Notes:
 * - Rapier 0.21 updates its broad-phase acceleration structure during
 *   `World.step()`. Adding colliders therefore marks the query structure dirty
 *   and the next query performs exactly one refresh step. In a static world
 *   that step is a one-off build and does not move anything.
 * - Ray/shape directions are normalized and `maxDistance` is interpreted in
 *   metres, so `RayHit.distance` / `ShapeCastHit.distance` are metres too.
 * - Coordinates are world space, 1 unit = 1 metre, Y up.
 */
import RAPIER, {
  type Ball,
  type Collider,
  type ColliderDesc,
  type Ray,
  type RigidBody,
  type World,
} from '@dimforge/rapier3d-compat';
import type {
  ColliderFilter,
  ColliderSpec,
  PhysicsQuery,
  Quat,
  RayHit,
  ShapeCastHit,
  SurfaceKind,
  Vec3,
} from '../contracts';
import { PHYSICS } from '../config/tuning';

const IDENTITY_ROTATION = { x: 0, y: 0, z: 0, w: 1 };
const DEFAULT_SURFACE: SurfaceKind = 'concrete';
const EPSILON = 1e-9;
const MAX_DISTANCE_SLOP = 1e-4;

const SURFACE_SET: ReadonlySet<string> = new Set<SurfaceKind>([
  'concrete',
  'asphalt',
  'marble',
  'wood',
  'metal',
  'brick',
  'tile',
  'plastic',
  'dirt',
  'coping',
]);

/** Optional extended filter: a per-collider predicate (in addition to tag/id filters). */
type ColliderPredicateInfo = {
  colliderId: string;
  surface: SurfaceKind;
  tag?: string;
};
type ColliderPredicate = (info: ColliderPredicateInfo) => boolean;
interface ExtendedColliderFilter extends ColliderFilter {
  shouldHitCollider?: ColliderPredicate;
}

interface ColliderMeta {
  id: string;
  /** Rapier's opaque numeric collider handle, used as the map key. */
  handle: number;
  surface: SurfaceKind;
  tag?: string;
}

/** Shared one-time WASM initialisation for every RapierPhysics instance. */
let rapierInitPromise: Promise<void> | null = null;
function ensureRapier(): Promise<void> {
  if (!rapierInitPromise) {
    rapierInitPromise = RAPIER.init().catch((error: unknown) => {
      // Allow a later retry instead of caching a permanent failure.
      rapierInitPromise = null;
      throw error;
    });
  }
  return rapierInitPromise;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isFiniteVec(value: Vec3 | undefined | null): value is Vec3 {
  return (
    !!value &&
    isFiniteNumber(value.x) &&
    isFiniteNumber(value.y) &&
    isFiniteNumber(value.z)
  );
}

function normalizeSurface(surface: unknown, fallback: SurfaceKind = DEFAULT_SURFACE): SurfaceKind {
  if (typeof surface === 'string' && SURFACE_SET.has(surface)) {
    return surface as SurfaceKind;
  }
  return fallback;
}

function normalizeQuaternion(
  rotation: Quat | undefined,
): { x: number; y: number; z: number; w: number } {
  if (
    !rotation ||
    !isFiniteNumber(rotation.x) ||
    !isFiniteNumber(rotation.y) ||
    !isFiniteNumber(rotation.z) ||
    !isFiniteNumber(rotation.w)
  ) {
    return { ...IDENTITY_ROTATION };
  }
  const length = Math.hypot(rotation.x, rotation.y, rotation.z, rotation.w);
  if (!Number.isFinite(length) || length < EPSILON) {
    return { ...IDENTITY_ROTATION };
  }
  return {
    x: rotation.x / length,
    y: rotation.y / length,
    z: rotation.z / length,
    w: rotation.w / length,
  };
}

function toFloat32Array(source: Float32Array | number[] | undefined): Float32Array | null {
  if (!source || source.length === 0 || source.length % 3 !== 0) return null;
  const array = source instanceof Float32Array ? source : Float32Array.from(source);
  for (let i = 0; i < array.length; i++) {
    if (!Number.isFinite(array[i])) return null;
  }
  return array;
}

function toUint32Array(
  source: Uint32Array | number[] | undefined,
  vertexCount: number,
): Uint32Array | null {
  if (!source || source.length === 0 || source.length % 3 !== 0) return null;
  if (Array.isArray(source)) {
    for (let i = 0; i < source.length; i++) {
      const value = source[i];
      if (!Number.isInteger(value) || value < 0 || value >= vertexCount) return null;
    }
    return Uint32Array.from(source);
  }
  for (let i = 0; i < source.length; i++) {
    if (source[i] >= vertexCount) return null;
  }
  return source;
}

export class RapierPhysics implements PhysicsQuery {
  private world: World | null = null;
  private body: RigidBody | null = null;
  private rayScratch: Ray | null = null;
  private sphereScratch: Ball | null = null;

  private readonly byId = new Map<string, ColliderMeta>();
  private readonly byHandle = new Map<number, ColliderMeta>();

  private readonly castOrigin = { x: 0, y: 0, z: 0 };
  private readonly castDirection = { x: 0, y: 1, z: 0 };

  private initialized = false;
  private queriesSynced = false;
  private debugLinesCache: Float32Array | null = null;
  private nextAutoId = 0;
  private initTask: Promise<void> | null = null;
  private generation = 0;
  private warnedSyncFailure = false;

  /** True once `init()` has completed and the world is usable. */
  get ready(): boolean {
    return this.initialized && this.world !== null;
  }

  async init(): Promise<void> {
    if (this.ready) return;
    if (this.initTask) return this.initTask;
    const generation = ++this.generation;
    const task = this.initialize(generation);
    this.initTask = task;
    try {
      await task;
    } finally {
      if (this.initTask === task) this.initTask = null;
    }
  }

  private async initialize(generation: number): Promise<void> {
    await ensureRapier();
    // A dispose() raced with the WASM load: do not install anything.
    if (generation !== this.generation || this.ready) return;

    const world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    world.timestep = PHYSICS.fixedDt;
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());

    this.world = world;
    this.body = body;
    this.rayScratch = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });
    this.sphereScratch = new RAPIER.Ball(0.5);
    this.initialized = true;
    this.queriesSynced = false;
    this.debugLinesCache = null;
  }

  /**
   * Register one static collider. Returns the collider id (explicit `spec.id`
   * or a generated `col:<n>`). Duplicate ids update surface/tag metadata and
   * skip the duplicate geometry, so repeated world loads stay stable.
   * Returns '' when the world is not initialised or the spec is invalid.
   */
  addCollider(spec: ColliderSpec): string {
    const world = this.world;
    const body = this.body;
    if (!this.ready || !world || !body || !spec) return '';

    const position = spec.position;
    if (!isFiniteVec(position)) return '';

    const id =
      typeof spec.id === 'string' && spec.id.length > 0 ? spec.id : this.makeId();
    const existing = this.byId.get(id);
    if (existing) {
      // Same stable id: keep the original geometry, refresh metadata only.
      existing.surface = normalizeSurface(spec.surface, existing.surface);
      existing.tag = typeof spec.tag === 'string' ? spec.tag : undefined;
      return id;
    }

    const desc = this.createShapeDesc(spec);
    if (!desc) return '';

    const rotation = normalizeQuaternion(spec.rotation);
    try {
      desc.setTranslation(position.x, position.y, position.z);
      desc.setRotation(rotation);
      if (isFiniteNumber(spec.friction) && spec.friction >= 0) {
        desc.setFriction(spec.friction);
      }
      if (isFiniteNumber(spec.restitution) && spec.restitution >= 0) {
        desc.setRestitution(Math.min(1, spec.restitution));
      }
      const collider = world.createCollider(desc, body);
      const meta: ColliderMeta = {
        id,
        handle: collider.handle,
        surface: normalizeSurface(spec.surface),
        tag: typeof spec.tag === 'string' ? spec.tag : undefined,
      };
      this.byId.set(id, meta);
      this.byHandle.set(meta.handle, meta);
      this.queriesSynced = false;
      this.debugLinesCache = null;
      return id;
    } catch (error: unknown) {
      // Malformed geometry must never take down the game boot.
      console.warn(`[RapierPhysics] failed to add collider "${id}"`, error);
      return '';
    }
  }

  /** Register many colliders. Ids are de-duplicated, safe to call again. */
  addColliders(specs: ColliderSpec[]): void {
    if (!Array.isArray(specs)) return;
    for (let i = 0; i < specs.length; i++) this.addCollider(specs[i]);
  }

  /**
   * Nearest ray hit in metres. Direction is normalized; `solid = true`
   * (default) reports a ray starting inside a collider as a distance-0 hit.
   * Returns null for invalid input or when nothing is hit within maxDistance.
   */
  raycast(
    origin: Vec3,
    direction: Vec3,
    maxDistance: number,
    filter?: ColliderFilter,
    solid = true,
  ): RayHit | null {
    const world = this.world;
    const ray = this.rayScratch;
    if (!this.ready || !world || !ray) return null;
    if (!isFiniteVec(origin) || !isFiniteVec(direction)) return null;
    if (!isFiniteNumber(maxDistance) || maxDistance < 0) return null;

    const length = Math.hypot(direction.x, direction.y, direction.z);
    if (!(length > 0) || !Number.isFinite(1 / length)) return null;
    const inverseLength = 1 / length;
    const dirX = direction.x * inverseLength;
    const dirY = direction.y * inverseLength;
    const dirZ = direction.z * inverseLength;

    if (!this.ensureQueriesSynced()) return null;

    ray.origin.x = origin.x;
    ray.origin.y = origin.y;
    ray.origin.z = origin.z;
    ray.dir.x = dirX;
    ray.dir.y = dirY;
    ray.dir.z = dirZ;

    const predicate = this.createFilterPredicate(filter);
    const hit = world.castRayAndGetNormal(
      ray,
      maxDistance,
      solid,
      undefined,
      undefined,
      undefined,
      undefined,
      predicate,
    );
    if (!hit) return null;

    let distance = hit.timeOfImpact;
    if (!Number.isFinite(distance)) return null;
    if (distance < 0) distance = 0;
    if (distance > maxDistance + MAX_DISTANCE_SLOP) return null;
    distance = Math.min(distance, maxDistance);

    const meta = this.byHandle.get(hit.collider.handle);
    if (!meta) return null;

    let nx = hit.normal.x;
    let ny = hit.normal.y;
    let nz = hit.normal.z;
    const normalLength = Math.hypot(nx, ny, nz);
    if (normalLength > 1e-6) {
      nx /= normalLength;
      ny /= normalLength;
      nz /= normalLength;
    } else {
      // Rapier reports a zero normal for a solid ray that begins inside a
      // shape. Face back along the probe so callers still get a usable normal.
      nx = -dirX;
      ny = -dirY;
      nz = -dirZ;
    }

    const point: Vec3 = {
      x: origin.x + dirX * distance,
      y: origin.y + dirY * distance,
      z: origin.z + dirZ * distance,
    };
    if (distance === 0) {
      point.x = origin.x;
      point.y = origin.y;
      point.z = origin.z;
    }

    const result: RayHit = {
      colliderId: meta.id,
      surface: meta.surface,
      point,
      normal: { x: nx, y: ny, z: nz },
      distance,
    };
    if (meta.tag !== undefined) result.tag = meta.tag;
    return result;
  }

  /**
   * Linear sphere cast in metres. `point` is the witness point on the hit
   * collider (world space) and `normal` its outward world normal. An initially
   * overlapping sphere reports distance 0.
   */
  castSphere(
    origin: Vec3,
    radius: number,
    direction: Vec3,
    maxDistance: number,
    filter?: ColliderFilter,
  ): ShapeCastHit | null {
    const world = this.world;
    const sphere = this.sphereScratch;
    if (!this.ready || !world || !sphere) return null;
    if (!isFiniteVec(origin) || !isFiniteVec(direction)) return null;
    if (!isFiniteNumber(radius) || radius <= 0) return null;
    if (!isFiniteNumber(maxDistance) || maxDistance < 0) return null;

    const length = Math.hypot(direction.x, direction.y, direction.z);
    if (!(length > 0) || !Number.isFinite(1 / length)) return null;
    const inverseLength = 1 / length;
    const dirX = direction.x * inverseLength;
    const dirY = direction.y * inverseLength;
    const dirZ = direction.z * inverseLength;

    if (!this.ensureQueriesSynced()) return null;

    sphere.radius = radius;
    this.castOrigin.x = origin.x;
    this.castOrigin.y = origin.y;
    this.castOrigin.z = origin.z;
    this.castDirection.x = dirX;
    this.castDirection.y = dirY;
    this.castDirection.z = dirZ;

    const predicate = this.createFilterPredicate(filter);
    const hit = world.castShape(
      this.castOrigin,
      IDENTITY_ROTATION,
      this.castDirection,
      sphere,
      0,
      maxDistance,
      true,
      undefined,
      undefined,
      undefined,
      undefined,
      predicate,
    );
    if (!hit) return null;

    let distance = hit.time_of_impact;
    if (!Number.isFinite(distance)) return null;
    if (distance < 0) distance = 0;
    if (distance > maxDistance + MAX_DISTANCE_SLOP) return null;
    distance = Math.min(distance, maxDistance);

    const meta = this.byHandle.get(hit.collider.handle);
    if (!meta) return null;

    // witness1/normal1 are world-space on the hit collider (Rapier contract).
    const witness = hit.witness1;
    const point: Vec3 = isFiniteVec(witness)
      ? { x: witness.x, y: witness.y, z: witness.z }
      : {
          x: origin.x + dirX * distance,
          y: origin.y + dirY * distance,
          z: origin.z + dirZ * distance,
        };

    let nx = hit.normal1.x;
    let ny = hit.normal1.y;
    let nz = hit.normal1.z;
    const normalLength = Math.hypot(nx, ny, nz);
    if (normalLength > 1e-6) {
      nx /= normalLength;
      ny /= normalLength;
      nz /= normalLength;
    } else {
      nx = -dirX;
      ny = -dirY;
      nz = -dirZ;
    }

    const result: ShapeCastHit = {
      colliderId: meta.id,
      surface: meta.surface,
      point,
      normal: { x: nx, y: ny, z: nz },
      distance,
      handle: String(meta.handle),
    };
    if (meta.tag !== undefined) result.tag = meta.tag;
    return result;
  }

  /** True when any static collider overlaps the sphere (point + radius). */
  overlapSphere(center: Vec3, radius: number, filter?: ColliderFilter): boolean {
    const world = this.world;
    const sphere = this.sphereScratch;
    if (!this.ready || !world || !sphere) return false;
    if (!isFiniteVec(center)) return false;
    if (!isFiniteNumber(radius) || radius < 0) return false;

    if (!this.ensureQueriesSynced()) return false;

    // A zero-radius query is a point containment test; Rapier's Ball(0) is
    // valid, but a tiny epsilon keeps the broad-phase happy too.
    sphere.radius = Math.max(radius, 1e-5);
    const predicate = this.createFilterPredicate(filter);
    let found = false;
    world.intersectionsWithShape(
      center,
      IDENTITY_ROTATION,
      sphere,
      () => {
        found = true;
        return false; // stop after the first overlap
      },
      undefined,
      undefined,
      undefined,
      undefined,
      predicate,
    );
    return found;
  }

  /** Update listener/camera metadata for an existing collider id. No-op if unknown. */
  setColliderSurface(id: string, surface: SurfaceKind): void {
    const meta = this.byId.get(id);
    if (!meta) return;
    meta.surface = normalizeSurface(surface, meta.surface);
  }

  /** All registered collider ids, in insertion order. */
  getColliderIds(): string[] {
    return Array.from(this.byId.keys());
  }

  /**
   * Rapier's collider wireframes as a flat triangle-less line list
   * (two XYZ vertices per line segment). Cached until colliders change.
   * Returns null when no colliders exist / physics is not ready.
   */
  getDebugLines(): Float32Array | null {
    if (this.debugLinesCache) return this.debugLinesCache;
    const world = this.world;
    if (!this.ready || !world) return null;
    if (!this.ensureQueriesSynced()) return null;
    try {
      const buffers = world.debugRender();
      if (!buffers.vertices || buffers.vertices.length === 0) return null;
      this.debugLinesCache = buffers.vertices;
      return this.debugLinesCache;
    } catch {
      return null;
    }
  }

  /** Free the Rapier world. The instance can be `init()`-ed again afterwards. */
  dispose(): void {
    this.generation += 1;
    this.initTask = null;
    this.initialized = false;

    const world = this.world;
    this.world = null;
    this.body = null;
    this.rayScratch = null;
    this.sphereScratch = null;
    this.byId.clear();
    this.byHandle.clear();
    this.queriesSynced = false;
    this.debugLinesCache = null;
    this.nextAutoId = 0;
    this.warnedSyncFailure = false;

    if (world) {
      try {
        world.free();
      } catch {
        // Already freed or WASM torn down during shutdown: nothing to do.
      }
    }
  }

  // -------------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------------

  /**
   * Rapier 0.21 builds its broad-phase/query acceleration during `step()`.
   * Colliders are static, so one step per geometry change is sufficient.
   */
  private ensureQueriesSynced(): boolean {
    const world = this.world;
    if (!world || this.byId.size === 0) return false;
    if (this.queriesSynced) return true;
    try {
      world.step();
      this.queriesSynced = true;
      return true;
    } catch (error: unknown) {
      if (!this.warnedSyncFailure) {
        this.warnedSyncFailure = true;
        console.warn('[RapierPhysics] failed to refresh scene queries', error);
      }
      return false;
    }
  }

  private makeId(): string {
    let id: string;
    do {
      id = `col:${this.nextAutoId++}`;
    } while (this.byId.has(id));
    return id;
  }

  private createShapeDesc(spec: ColliderSpec): ColliderDesc | null {
    switch (spec.shape) {
      case 'cuboid': {
        const half = spec.halfExtents;
        if (
          !isFiniteVec(half) ||
          half.x < 0 ||
          half.y < 0 ||
          half.z < 0 ||
          (half.x === 0 && half.y === 0 && half.z === 0)
        ) {
          return null;
        }
        return RAPIER.ColliderDesc.cuboid(half.x, half.y, half.z);
      }
      case 'ball': {
        const radius = spec.radius;
        if (!isFiniteNumber(radius) || radius <= 0) return null;
        return RAPIER.ColliderDesc.ball(radius);
      }
      case 'cylinder': {
        const radius = spec.radius;
        const halfHeight = spec.halfHeight;
        if (!isFiniteNumber(radius) || radius <= 0) return null;
        if (!isFiniteNumber(halfHeight) || halfHeight < 0) return null;
        return RAPIER.ColliderDesc.cylinder(halfHeight, radius);
      }
      case 'capsule': {
        const radius = spec.radius;
        const halfHeight = spec.halfHeight;
        if (!isFiniteNumber(radius) || radius <= 0) return null;
        if (!isFiniteNumber(halfHeight) || halfHeight < 0) return null;
        return RAPIER.ColliderDesc.capsule(halfHeight, radius);
      }
      case 'trimesh': {
        const vertices = toFloat32Array(spec.vertices);
        if (!vertices || vertices.length < 9) return null;
        const indices = toUint32Array(spec.indices, vertices.length / 3);
        if (!indices || indices.length < 3) return null;
        return RAPIER.ColliderDesc.trimesh(vertices, indices);
      }
      case 'convexHull': {
        const points = toFloat32Array(spec.points);
        if (!points || points.length < 12) return null;
        return RAPIER.ColliderDesc.convexHull(points);
      }
      default:
        // Unknown shape at runtime: ignore gracefully.
        return null;
    }
  }

  /**
   * Build a Rapier `filterPredicate` from the shared filter contract. Prefer
   * one predicate over post-filtering so nearest-hit queries stay correct
   * (e.g. excluding the nearest floor still finds the ramp below it).
   */
  private createFilterPredicate(
    filter?: ColliderFilter,
  ): ((collider: Collider) => boolean) | undefined {
    if (!filter) return undefined;

    const includeRaw = Array.isArray(filter.includeTags) ? filter.includeTags : null;
    const excludeRaw = Array.isArray(filter.excludeTags) ? filter.excludeTags : null;
    const excludeIdsRaw = Array.isArray(filter.excludeColliderIds)
      ? filter.excludeColliderIds
      : null;
    const includeTags = includeRaw && includeRaw.length > 0 ? includeRaw : null;
    const excludeTags = excludeRaw && excludeRaw.length > 0 ? excludeRaw : null;
    const excludeIds = excludeIdsRaw && excludeIdsRaw.length > 0 ? excludeIdsRaw : null;
    const custom = (filter as ExtendedColliderFilter).shouldHitCollider;
    const hasCustom = typeof custom === 'function';

    if (!includeTags && !excludeTags && !excludeIds && !hasCustom) return undefined;

    return (collider: Collider): boolean => {
      const meta = this.byHandle.get(collider.handle);
      if (!meta) return false;

      if (includeTags) {
        if (meta.tag === undefined || !includeTags.includes(meta.tag)) return false;
      }
      if (excludeTags) {
        if (meta.tag !== undefined && excludeTags.includes(meta.tag)) return false;
      }
      if (excludeIds) {
        if (
          excludeIds.includes(meta.id) ||
          excludeIds.includes(String(meta.handle))
        ) {
          return false;
        }
      }
      if (hasCustom && custom) {
        try {
          return custom({
            colliderId: meta.id,
            surface: meta.surface,
            tag: meta.tag,
          });
        } catch {
          return false;
        }
      }
      return true;
    };
  }
}
