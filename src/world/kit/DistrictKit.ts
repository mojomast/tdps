import * as THREE from 'three';
import type {
  ColliderSpec,
  DistrictBuild,
  DistrictId,
  GrindTarget,
  ObstacleDefinition,
  Quat,
  SurfaceKind,
  Vec3,
} from '../../contracts';
import { materials } from '../../rendering/Materials';

export type MaterialKey = keyof typeof materials;

export interface BoxOptions {
  w: number;
  h: number;
  d: number;
  /** Centre x. */
  x?: number;
  /** Bottom y (default 0) unless `centerY` is provided. */
  y?: number;
  /** Centre z. */
  z?: number;
  centerY?: number;
  material?: THREE.Material | MaterialKey;
  surface?: SurfaceKind;
  rotationY?: number;
  rotationX?: number;
  rotationZ?: number;
  collide?: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
  tag?: string;
  id?: string;
  name?: string;
  obstacle?: Omit<ObstacleDefinition, 'id' | 'districtId' | 'position' | 'rotationY'> & { id?: string };
}

export interface LedgeOptions {
  id?: string;
  label?: string;
  x: number;
  z: number;
  length: number;
  width: number;
  height: number;
  baseY?: number;
  rotationY?: number;
  material?: THREE.Material | MaterialKey;
  surface?: SurfaceKind;
  /** Adds a grind line along the top centre (default true). */
  grind?: boolean;
  /** Adds a metal coping strip on top (flushed with the collider top). */
  cap?: boolean;
  difficulty?: 1 | 2 | 3;
  kind?: 'ledge' | 'curb' | 'manualPad';
  /** Adds a thin dark plinth at ground level for visual grounding (default true). */
  plinth?: boolean;
}

export interface CurbOptions extends Omit<LedgeOptions, 'kind' | 'height' | 'width'> {
  /** Curb height (default 0.22). */
  height?: number;
  /** Curb thickness (default 0.32). */
  width?: number;
}

export interface ManualPadOptions extends Omit<LedgeOptions, 'kind' | 'height'> {
  /** Pad height (default 0.16). */
  height?: number;
}

export interface RailOptions {
  id?: string;
  label?: string;
  x1: number;
  z1: number;
  x2: number;
  z2: number;
  /** Height of the grindable top at each end (metres). */
  y1?: number;
  y2?: number;
  radius?: number;
  groundY?: number;
  posts?: boolean;
  postSpacing?: number;
  material?: THREE.Material | MaterialKey;
  surface?: 'metal' | 'concrete' | 'marble' | 'wood';
  difficulty?: 1 | 2 | 3;
  trickId?: string;
  /** Collide with the rail body (default true). Pass false for purely visual. */
  collide?: boolean;
}

export interface StairsOptions {
  id?: string;
  label?: string;
  /** Centre of the top edge of the staircase. */
  x: number;
  z: number;
  width: number;
  steps: number;
  rise: number;
  run: number;
  rotationY?: number;
  baseY?: number;
  material?: THREE.Material | MaterialKey;
  surface?: SurfaceKind;
  /** Adds rails on both sides of the stairs. */
  rails?: boolean;
  railMaterial?: THREE.Material | MaterialKey;
  railOffset?: number;
  /** Adds sloped side stringers along both flanks (default true). */
  stringers?: boolean;
  /** Adds metal nosing strips on the step edges (default true). */
  nosings?: boolean;
  /** Material for the side stringers (default concreteDark). */
  stringerMaterial?: THREE.Material | MaterialKey;
}

export interface BankOptions {
  id?: string;
  label?: string;
  x: number;
  z: number;
  width: number;
  length: number;
  height: number;
  rotationY?: number;
  baseY?: number;
  material?: THREE.Material | MaterialKey;
  surface?: SurfaceKind;
  /** 'bank' = flat inclined plane; 'quarter' = concave transition. */
  profile?: 'bank' | 'quarter';
  segments?: number;
  /** Extrude visual sides (top surface trimesh always added). */
  thickness?: number;
  /** Quarter pipes only: add a steel coping pipe at the lip (default true). */
  coping?: boolean;
  /**
   * Optional flat platform depth (m) extending behind the top edge at `height`.
   * Adds matching visual geometry and a cuboid collider.
   */
  topPlatform?: number;
}

function mat(m: THREE.Material | MaterialKey | undefined, fallback: MaterialKey): THREE.Material {
  if (!m) return materials[fallback];
  if (typeof m === 'string') return materials[m] ?? materials[fallback];
  return m;
}

function quatY(rotY: number): Quat {
  const h = rotY * 0.5;
  return { x: 0, y: Math.sin(h), z: 0, w: Math.cos(h) };
}

/** Applies a yaw rotation around +Y using Three.js conventions. */
function rotXZ(x: number, z: number, rotY: number): [number, number] {
  const c = Math.cos(rotY), s = Math.sin(rotY);
  return [x * c + z * s, -x * s + z * c];
}

/** Maps a general surface onto the subset that `GrindTarget.surface` supports. */
function toGrindSurface(s: SurfaceKind | undefined, fallback: GrindTarget['surface']): GrindTarget['surface'] {
  switch (s) {
    case 'metal':
    case 'coping':
      return 'metal';
    case 'marble':
      return 'marble';
    case 'wood':
      return 'wood';
    case 'concrete':
    case 'asphalt':
    case 'brick':
    case 'tile':
    case 'plastic':
    case 'dirt':
      return 'concrete';
    default:
      return fallback;
  }
}

// Shared unit geometries for rails, posts, welds and coping. They are scaled
// per mesh so dozens of obstacles reuse the same GPU buffers.
const UNIT_CYL_10 = new THREE.CylinderGeometry(1, 1, 1, 10);
const UNIT_CYL_8 = new THREE.CylinderGeometry(1, 1, 1, 8);
const UNIT_SPHERE = new THREE.SphereGeometry(1, 8, 6);
/** Rotation that turns a Y-axis cylinder into a Z-axis cylinder. */
const Q_CYL_TO_Z = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));

/**
 * Parametric obstacle toolkit. Every helper contributes visual geometry,
 * Rapier collider specs and gameplay metadata from the same dimensions.
 * All coordinates are district-local.
 */
export class DistrictKit {
  readonly id: DistrictId;
  readonly root = new THREE.Group();
  readonly colliders: ColliderSpec[] = [];
  readonly grinds: GrindTarget[] = [];
  readonly obstacles: ObstacleDefinition[] = [];
  readonly spawns: DistrictBuild['spawns'] = [];
  readonly landmarks: DistrictBuild['landmarks'] = [];
  private seq = 0;

  constructor(id: DistrictId, title?: string) {
    this.id = id;
    this.root.name = `district:${id}`;
    if (title) this.root.userData.title = title;
  }

  private nextId(prefix: string): string {
    this.seq += 1;
    return `${this.id}:${prefix}:${this.seq}`;
  }

  /** Generic textured box mesh + cuboid collider. y is the BOTTOM of the box. */
  box(o: BoxOptions): THREE.Mesh {
    const cy = o.centerY ?? (o.y ?? 0) + o.h / 2;
    const geo = new THREE.BoxGeometry(o.w, o.h, o.d);
    const mesh = new THREE.Mesh(geo, mat(o.material, 'concrete'));
    mesh.position.set(o.x ?? 0, cy, o.z ?? 0);
    if (o.rotationX || o.rotationY || o.rotationZ) {
      mesh.rotation.set(o.rotationX ?? 0, o.rotationY ?? 0, o.rotationZ ?? 0, 'YXZ');
    }
    mesh.castShadow = o.castShadow ?? true;
    mesh.receiveShadow = o.receiveShadow ?? true;
    mesh.name = o.id ?? o.name ?? this.nextId('box');
    this.root.add(mesh);
    if (o.collide !== false) {
      const q = new THREE.Quaternion().setFromEuler(mesh.rotation);
      this.colliders.push({
        id: o.id ?? this.nextId('col'),
        shape: 'cuboid',
        surface: o.surface ?? 'concrete',
        position: { x: o.x ?? 0, y: cy, z: o.z ?? 0 },
        rotation: { x: q.x, y: q.y, z: q.z, w: q.w },
        halfExtents: { x: o.w / 2, y: o.h / 2, z: o.d / 2 },
        tag: o.tag ?? 'obstacle',
      });
    }
    if (o.obstacle) {
      const bottomY = o.y ?? (o.centerY !== undefined ? o.centerY - o.h / 2 : 0);
      this.obstacles.push({
        id: o.obstacle.id ?? o.id ?? this.nextId('obs'),
        districtId: this.id,
        type: o.obstacle.type,
        label: o.obstacle.label,
        position: { x: o.x ?? 0, y: bottomY, z: o.z ?? 0 },
        size: { x: o.w, y: o.h, z: o.d },
        rotationY: o.rotationY,
        difficulty: o.obstacle.difficulty,
        tags: o.obstacle.tags,
      });
    }
    return mesh;
  }

  /** Adds an already-built mesh as pure visual geometry. */
  visual(obj: THREE.Object3D, localPosition?: Vec3, rotationY = 0): THREE.Object3D {
    if (localPosition) obj.position.set(localPosition.x, localPosition.y, localPosition.z);
    if (rotationY) obj.rotation.y = rotationY;
    this.root.add(obj);
    return obj;
  }

  /** Grindable marble/concrete ledge. `y` bottom is `baseY`; height is measured up from it. */
  ledge(o: LedgeOptions): void {
    const baseY = o.baseY ?? 0;
    const rot = o.rotationY ?? 0;
    const id = o.id ?? this.nextId('ledge');
    const kind = o.kind ?? 'ledge';
    const topY = baseY + o.height;
    const bodyMat = mat(o.material, 'marble');
    const surface = o.surface ?? 'marble';

    this.box({
      id,
      w: o.width,
      h: o.height,
      d: o.length,
      x: o.x,
      y: baseY,
      z: o.z,
      rotationY: rot,
      material: bodyMat,
      surface,
      tag: 'obstacle',
      obstacle: {
        type: kind,
        label: o.label ?? (kind === 'curb' ? 'Curb' : kind === 'manualPad' ? 'Manual pad' : 'Ledge'),
        difficulty: o.difficulty ?? 1,
        tags: ['grind', kind],
      },
    });

    // Subtle dark plinth at the base: grounds the ledge and reads as contact shadow.
    if (o.plinth !== false && o.height > 0.1) {
      const ph = Math.min(0.045, o.height * 0.4);
      this.box({
        w: o.width + 0.035,
        h: ph,
        d: o.length + 0.035,
        x: o.x,
        centerY: baseY + ph / 2,
        z: o.z,
        rotationY: rot,
        material: 'concreteDark',
        collide: false,
        castShadow: false,
        receiveShadow: true,
        name: `${id}:plinth`,
      });
    }

    // Steel cap: sits flush with the collider top (baseY + height) and wraps
    // 2 cm around the ledge so it reads as a metal coping band.
    if (o.cap) {
      const capH = 0.035;
      this.box({
        w: o.width + 0.04,
        h: capH,
        d: o.length + 0.04,
        x: o.x,
        centerY: topY - capH / 2,
        z: o.z,
        rotationY: rot,
        material: 'brushedSteel',
        surface: 'metal',
        collide: false,
        castShadow: true,
        receiveShadow: true,
        name: `${id}:cap`,
      });
    }

    if (o.grind !== false) {
      const half = Math.max(0, o.length / 2 - 0.06);
      const [dx, dz] = rotXZ(0, -half, rot);
      const [ex, ez] = rotXZ(0, half, rot);
      this.grinds.push({
        id: `${id}:grind`,
        kind: kind === 'curb' ? 'curb' : 'ledge',
        start: { x: o.x + dx, y: topY, z: o.z + dz },
        end: { x: o.x + ex, y: topY, z: o.z + ez },
        radius: 0.32,
        surface: o.cap ? 'metal' : toGrindSurface(surface, 'concrete'),
        difficulty: o.difficulty ?? 1,
        districtId: this.id,
      });
    }
  }

  /** Low grindable curb (ledge variant with concrete/concrete defaults). */
  curb(o: CurbOptions): void {
    this.ledge({
      material: 'concrete',
      surface: 'concrete',
      cap: false,
      ...o,
      width: o.width ?? 0.32,
      height: o.height ?? 0.22,
      kind: 'curb',
    });
  }

  /** Low flat manual pad (ledge variant, default 0.16 m tall). */
  manualPad(o: ManualPadOptions): void {
    this.ledge({
      material: 'concrete',
      surface: 'concrete',
      cap: false,
      ...o,
      height: o.height ?? 0.16,
      kind: 'manualPad',
    });
  }

  /**
   * Grindable round rail between two points. `y1` / `y2` are the heights of the
   * grindable TOP of the bar at each endpoint; the bar, posts and collider are
   * all derived from those heights. Returns early when both ends coincide.
   */
  rail(o: RailOptions): void {
    const id = o.id ?? this.nextId('rail');
    const y1 = o.y1 ?? 0.55;
    const y2 = o.y2 ?? y1;
    const radius = o.radius ?? 0.028;
    const groundY = o.groundY ?? 0;
    const dx = o.x2 - o.x1, dz = o.z2 - o.z1;
    const dy = y2 - y1;
    const flatLen = Math.hypot(dx, dz);
    if (flatLen < 0.1) return;
    const len = Math.hypot(flatLen, dy);
    const cosSlope = flatLen / len;
    const yaw = Math.atan2(dx, dz); // local +Z aligns with (dx, dz)
    const pitch = -Math.atan2(dy, flatLen);
    const barMat = mat(o.material, 'brushedSteel');
    const collides = o.collide !== false;

    // Bar centreline endpoints: lowered by the vertical radius of the pipe so
    // the TOP of the visual bar lands exactly on (y1, y2).
    const drop = radius * cosSlope;
    const yc1 = y1 - drop;
    const yc2 = y2 - drop;
    const midX = (o.x1 + o.x2) / 2;
    const midY = (yc1 + yc2) / 2;
    const midZ = (o.z1 + o.z2) / 2;

    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, 0, 'YXZ'));
    const qBar = q.clone().multiply(Q_CYL_TO_Z);

    // Main bar.
    const bar = new THREE.Mesh(UNIT_CYL_10, barMat);
    bar.scale.set(radius, len, radius);
    bar.position.set(midX, midY, midZ);
    bar.quaternion.copy(qBar);
    bar.castShadow = true;
    bar.receiveShadow = true;
    bar.name = `${id}:bar`;
    this.root.add(bar);

    // Rounded end caps.
    for (let e = 0; e < 2; e++) {
      const cap = new THREE.Mesh(UNIT_SPHERE, barMat);
      cap.scale.setScalar(radius * 1.02);
      cap.position.set(e === 0 ? o.x1 : o.x2, e === 0 ? yc1 : yc2, e === 0 ? o.z1 : o.z2);
      cap.castShadow = true;
      cap.receiveShadow = true;
      cap.name = `${id}:cap${e}`;
      this.root.add(cap);
    }

    // Supports: tapered posts with base plates and weld collars at the bar.
    if (o.posts !== false) {
      const spacing = o.postSpacing ?? 2.2;
      const count = Math.max(2, Math.round(flatLen / spacing) + 1);
      for (let i = 0; i < count; i++) {
        const t = i / (count - 1);
        const px = o.x1 + dx * t, pz = o.z1 + dz * t;
        const yc = yc1 + (yc2 - yc1) * t;
        const postTop = yc - drop + Math.min(0.01, radius * 0.3);
        const postH = Math.max(0.04, postTop - groundY);
        const post = new THREE.Mesh(UNIT_CYL_8, barMat);
        post.scale.set(radius * 0.85, postH, radius * 0.85);
        post.position.set(px, groundY + postH / 2, pz);
        post.castShadow = true;
        post.receiveShadow = true;
        post.name = `${id}:post${i}`;
        this.root.add(post);

        const base = new THREE.Mesh(UNIT_CYL_8, barMat);
        base.scale.set(0.085, 0.02, 0.085);
        base.position.set(px, groundY + 0.01, pz);
        base.castShadow = false;
        base.receiveShadow = true;
        base.name = `${id}:base${i}`;
        this.root.add(base);

        // Weld collar wrapped around the bar where the post meets it.
        const collar = new THREE.Mesh(UNIT_CYL_8, barMat);
        collar.scale.set(radius * 1.55, radius * 2.8, radius * 1.55);
        collar.position.set(px, yc, pz);
        collar.quaternion.copy(qBar);
        collar.castShadow = false;
        collar.receiveShadow = true;
        collar.name = `${id}:weld${i}`;
        this.root.add(collar);
      }
    }

    // Purely visual rails do not register collision, grind or obstacle data.
    if (!collides) return;

    this.colliders.push({
      id: `${id}:col`,
      shape: 'cuboid',
      surface: toGrindSurface(o.surface, 'metal'),
      position: { x: midX, y: midY, z: midZ },
      rotation: { x: q.x, y: q.y, z: q.z, w: q.w },
      halfExtents: { x: radius * 1.4, y: radius * 1.4, z: len / 2 },
      tag: 'rail',
    });

    const gSurface = toGrindSurface(o.surface, 'metal');
    this.grinds.push({
      id,
      kind: gSurface === 'metal' ? 'rail' : 'ledge',
      start: { x: o.x1, y: y1, z: o.z1 },
      end: { x: o.x2, y: y2, z: o.z2 },
      radius: Math.max(0.3, radius + 0.22),
      surface: gSurface,
      difficulty: o.difficulty ?? 1,
      trickId: o.trickId,
      districtId: this.id,
    });
    this.obstacles.push({
      id,
      districtId: this.id,
      type: 'rail',
      label: o.label ?? 'Rail',
      position: { x: midX, y: (y1 + y2) / 2, z: midZ },
      size: { x: flatLen, y: Math.max(y1, y2) - groundY, z: radius * 2 },
      rotationY: yaw,
      difficulty: o.difficulty ?? 1,
      tags: ['grind', 'rail'],
    });
  }

  /**
   * Stair set descending toward local +Z from the top edge (x,z).
   * With rotationY=0 a rider approaching from +Z climbs/descends north-south.
   * Each step is a full cuboid from `baseY` to its tread height.
   */
  stairs(o: StairsOptions): void {
    const id = o.id ?? this.nextId('stairs');
    const baseY = o.baseY ?? 0;
    const rot = o.rotationY ?? 0;
    const material = mat(o.material, 'concrete');
    const surface = o.surface ?? 'concrete';
    const steps = Math.max(1, Math.floor(o.steps));
    for (let i = 0; i < steps; i++) {
      const topY = baseY + (steps - i) * o.rise;
      const h = (steps - i) * o.rise;
      const [cx, cz] = rotXZ(0, (i + 0.5) * o.run, rot);
      this.box({
        id: `${id}:step:${i}`,
        w: o.width, h, d: o.run,
        x: o.x + cx, y: baseY, z: o.z + cz,
        rotationY: rot, material, surface, tag: 'stairs',
        centerY: baseY + h / 2,
      });
    }
    const topY = baseY + steps * o.rise;
    const totalRun = steps * o.run;

    // Metal nosing strips on each tread edge (instanced: one draw call).
    if (o.nosings !== false) {
      const nGeo = new THREE.BoxGeometry(Math.max(0.05, o.width - 0.03), 0.028, 0.06);
      const nosing = new THREE.InstancedMesh(nGeo, mat(undefined, 'brushedSteel'), steps);
      const dummy = new THREE.Object3D();
      for (let i = 0; i < steps; i++) {
        const stepTop = baseY + (steps - i) * o.rise;
        const [dx, dz] = rotXZ(0, (i + 1) * o.run - 0.032, rot);
        dummy.position.set(o.x + dx, stepTop - 0.014, o.z + dz);
        dummy.rotation.set(0, rot, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        nosing.setMatrixAt(i, dummy.matrix);
      }
      nosing.instanceMatrix.needsUpdate = true;
      nosing.castShadow = false;
      nosing.receiveShadow = true;
      nosing.name = `${id}:nosings`;
      nosing.computeBoundingSphere();
      this.root.add(nosing);
    }

    // Sloped side stringers along both flanks (pure visual).
    if (o.stringers !== false) {
      const stringerMat = mat(o.stringerMaterial, 'concreteDark');
      const slopeLen = Math.hypot(totalRun, steps * o.rise);
      const tilt = Math.atan2(o.rise, o.run);
      const sideOffset = o.width / 2 + 0.055;
      const sGeo = new THREE.BoxGeometry(0.12, 0.3, slopeLen + 0.1);
      for (const side of [-1, 1]) {
        const [sx, sz] = rotXZ(side * sideOffset, totalRun / 2, rot);
        const stringer = new THREE.Mesh(sGeo, stringerMat);
        stringer.position.set(o.x + sx, baseY + (steps * o.rise) / 2 - 0.05, o.z + sz);
        stringer.rotation.set(tilt, rot, 0, 'YXZ');
        stringer.castShadow = true;
        stringer.receiveShadow = true;
        stringer.name = `${id}:stringer:${side > 0 ? 'r' : 'l'}`;
        this.root.add(stringer);
      }
    }

    this.obstacles.push({
      id,
      districtId: this.id,
      type: 'stairs',
      label: o.label ?? `${steps}-stair`,
      position: { x: o.x, y: topY, z: o.z },
      size: { x: o.width, y: topY - baseY, z: totalRun },
      rotationY: rot,
      difficulty: steps >= 10 ? 3 : steps >= 6 ? 2 : 1,
      tags: ['stairs'],
    });
    if (o.rails) {
      const offset = o.railOffset ?? o.width / 2 + 0.12;
      const railMat = o.railMaterial ?? mat(undefined, 'brushedSteel');
      for (const side of [-1, 1]) {
        const [sx, sz] = rotXZ(side * offset, 0, rot);
        const [bx, bz] = rotXZ(side * offset, totalRun, rot);
        this.rail({
          id: `${id}:rail:${side > 0 ? 'r' : 'l'}`,
          x1: o.x + sx, z1: o.z + sz, y1: topY + 0.02 + 0.78,
          x2: o.x + bx, z2: o.z + bz, y2: baseY + 0.02 + 0.78,
          radius: 0.03, groundY: baseY, posts: true, material: railMat,
          difficulty: steps >= 10 ? 3 : 2, surface: 'metal',
          label: side > 0 ? 'Stair rail (R)' : 'Stair rail (L)',
        });
      }
    }
  }

  /**
   * Bank or quarter-pipe transition. With rotationY=0 the rider approaches from
   * local +Z (entry edge at z) and rides toward -Z up the transition.
   * `x,z` is the centre of the ENTRY edge at base height.
   *
   * The visual mesh and the trimesh collider are generated from the exact same
   * profile points; top winding/normals face up (out of the ramp) and all walls
   * are closed and consistently wound so Rapier raycasts from above hit the
   * riding surface at the height you see.
   */
  bank(o: BankOptions): void {
    const id = o.id ?? this.nextId(o.profile ?? 'bank');
    const baseY = o.baseY ?? 0;
    const rot = o.rotationY ?? 0;
    const quarter = o.profile === 'quarter';
    const segs = Math.max(1, Math.floor(o.segments ?? (quarter ? 16 : 1)));
    const W = o.width / 2;
    const L = o.length;
    const H = o.height;
    const surface = o.surface ?? 'concrete';
    const material = mat(o.material, 'concrete');
    /** Flat top lip added past the vertical top of a quarter pipe. */
    const LIP = quarter ? 0.12 : 0;

    // Curve points in local (z, y). Entry at (0, 0), top at (-L, H).
    const curve: [number, number][] = [];
    const curveNormals: [number, number][] = [];
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      const a = (t * Math.PI) / 2;
      let nz: number, ny: number;
      if (quarter) {
        curve.push([-L * Math.sin(a), H * (1 - Math.cos(a))]);
        // Normal in (z, y) points toward +Z at the lip and +Y at the entry.
        nz = H * Math.sin(a);
        ny = L * Math.cos(a);
      } else {
        curve.push([-L * t, H * t]);
        nz = H;
        ny = L;
      }
      const nl = Math.hypot(nz, ny) || 1;
      curveNormals.push([nz / nl, ny / nl]);
    }

    // Single profile shared by the visual mesh and the physics trimesh.
    const prof: [number, number][] = quarter ? [...curve, [-L - LIP, H]] : curve;
    const n = prof.length;
    const zMin = prof[n - 1][0];

    // ---- Visual geometry: non-indexed, explicit outward normals, smooth top ----
    const pos: number[] = [];
    const nor: number[] = [];
    const uvs: number[] = [];
    const UV_SCALE = 1; // one UV unit per metre (materials apply their own repeat)
    const arc: number[] = [0];
    for (let i = 1; i < n; i++) {
      arc.push(arc[i - 1] + Math.hypot(prof[i][0] - prof[i - 1][0], prof[i][1] - prof[i - 1][1]));
    }
    const tri = (
      a: [number, number, number], b: [number, number, number], c: [number, number, number],
      na: [number, number, number], nb: [number, number, number], nc: [number, number, number],
      ua: [number, number], ub: [number, number], uc: [number, number],
    ): void => {
      pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      nor.push(na[0], na[1], na[2], nb[0], nb[1], nb[2], nc[0], nc[1], nc[2]);
      uvs.push(ua[0], ua[1], ub[0], ub[1], uc[0], uc[1]);
    };
    const uOf = (x: number) => (x + W) / UV_SCALE;
    const vOf = (i: number) => arc[i] / UV_SCALE;

    for (let i = 0; i < n - 1; i++) {
      const [z0, y0] = prof[i];
      const [z1, y1] = prof[i + 1];
      // The flat lip segment (if any) uses a clean up-normal on both ends.
      const lipSeg = quarter && i === n - 2;
      const [nz0, ny0] = lipSeg ? [0, 1] : curveNormals[i];
      const [nz1, ny1] = lipSeg ? [0, 1] : curveNormals[i + 1];

      const L0: [number, number, number] = [-W, y0, z0];
      const R0: [number, number, number] = [W, y0, z0];
      const L1: [number, number, number] = [-W, y1, z1];
      const R1: [number, number, number] = [W, y1, z1];
      const N0: [number, number, number] = [0, ny0, nz0];
      const N1: [number, number, number] = [0, ny1, nz1];

      // Top surface (up-normal; smooth along the transition).
      tri(L0, R0, R1, N0, N0, N1, [uOf(-W), vOf(i)], [uOf(W), vOf(i)], [uOf(W), vOf(i + 1)]);
      tri(L0, R1, L1, N0, N1, N1, [uOf(-W), vOf(i)], [uOf(W), vOf(i + 1)], [uOf(-W), vOf(i + 1)]);

      // Left wall (x = -W), outward -X.
      const LB0: [number, number, number] = [-W, 0, z0];
      const LB1: [number, number, number] = [-W, 0, z1];
      if (y0 > 1e-6) {
        tri(LB0, L0, L1, [-1, 0, 0], [-1, 0, 0], [-1, 0, 0], [z0, 0], [z0, y0], [z1, y1]);
      }
      tri(LB0, L1, LB1, [-1, 0, 0], [-1, 0, 0], [-1, 0, 0], [z0, 0], [z1, y1], [z1, 0]);

      // Right wall (x = +W), outward +X. When y0 = 0 the second triangle
      // collapses (R0 coincides with RB0), so only the first is emitted.
      const RB0: [number, number, number] = [W, 0, z0];
      const RB1: [number, number, number] = [W, 0, z1];
      tri(RB0, RB1, R1, [1, 0, 0], [1, 0, 0], [1, 0, 0], [-z0, 0], [-z1, 0], [-z1, y1]);
      if (y0 > 1e-6) {
        tri(RB0, R1, R0, [1, 0, 0], [1, 0, 0], [1, 0, 0], [-z0, 0], [-z1, y1], [-z0, y0]);
      }
    }

    // Back wall at the top edge, outward -Z; plus bottom face, outward -Y.
    {
      const topY = prof[n - 1][1];
      const bL: [number, number, number] = [-W, 0, zMin];
      const bR: [number, number, number] = [W, 0, zMin];
      const pL: [number, number, number] = [-W, topY, zMin];
      const pR: [number, number, number] = [W, topY, zMin];
      const NZ: [number, number, number] = [0, 0, -1];
      tri(bL, pR, bR, NZ, NZ, NZ, [0, 0], [W / UV_SCALE, topY / UV_SCALE], [W / UV_SCALE, 0]);
      tri(bL, pL, pR, NZ, NZ, NZ, [0, 0], [0, topY / UV_SCALE], [W / UV_SCALE, topY / UV_SCALE]);

      const fL: [number, number, number] = [-W, 0, 0];
      const fR: [number, number, number] = [W, 0, 0];
      const NY: [number, number, number] = [0, -1, 0];
      tri(fL, bR, fR, NY, NY, NY, [0, 0], [W / UV_SCALE, zMin / UV_SCALE], [W / UV_SCALE, 0]);
      tri(fL, bL, bR, NY, NY, NY, [0, 0], [0, zMin / UV_SCALE], [W / UV_SCALE, zMin / UV_SCALE]);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.computeBoundingBox();
    geo.computeBoundingSphere();

    const mesh = new THREE.Mesh(geo, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.position.set(o.x, baseY, o.z);
    mesh.rotation.y = rot;
    mesh.name = id;
    this.root.add(mesh);

    // ---- Collider trimesh: local profile space, placed with position + quatY ----
    // Vertices: top profile (2 per point) followed by base profile (2 per point).
    const verts: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i < n; i++) {
      const [z, y] = prof[i];
      verts.push(-W, y, z, W, y, z); // 2i = left top, 2i+1 = right top
    }
    const sideBase = n * 2;
    for (let i = 0; i < n; i++) {
      const [z] = prof[i];
      verts.push(-W, 0, z, W, 0, z); // sideBase+2i = left base, +1 = right base
    }
    for (let i = 0; i < n - 1; i++) {
      const lt0 = i * 2, rt0 = lt0 + 1, lt1 = (i + 1) * 2, rt1 = lt1 + 1;
      idx.push(lt0, rt0, rt1, lt0, rt1, lt1); // top, up-facing
      const lb0 = sideBase + i * 2, rb0 = lb0 + 1, lb1 = sideBase + (i + 1) * 2, rb1 = lb1 + 1;
      idx.push(lb0, lt0, lt1, lb0, lt1, lb1); // left wall, outward -X
      idx.push(rb0, rb1, rt1, rb0, rt1, rt0); // right wall, outward +X
    }
    {
      const lastL = (n - 1) * 2, lastR = lastL + 1;
      const lbL = sideBase + (n - 1) * 2, rbL = lbL + 1;
      idx.push(lbL, lastR, rbL, lbL, lastL, lastR); // back wall, outward -Z
      idx.push(sideBase, rbL, sideBase + 1, sideBase, lbL, rbL); // bottom, outward -Y
    }

    this.colliders.push({
      id: `${id}:col`,
      shape: 'trimesh',
      surface,
      position: { x: o.x, y: baseY, z: o.z },
      rotation: quatY(rot),
      vertices: verts,
      indices: idx,
      tag: quarter ? 'quarter' : 'bank',
    });

    // Steel coping pipe at the lip of a quarter pipe (visual, flush with top).
    if (quarter && o.coping !== false) {
      const cr = Math.min(0.055, Math.max(0.025, Math.min(H, L) * 0.12));
      const coping = new THREE.Mesh(UNIT_CYL_10, mat(undefined, 'coping'));
      coping.scale.set(cr, Math.max(0.05, o.width - 0.01), cr);
      coping.rotation.z = Math.PI / 2;
      coping.position.set(0, H - cr, -L - 0.02);
      coping.castShadow = true;
      coping.receiveShadow = true;
      const holder = new THREE.Group();
      holder.name = `${id}:coping`;
      holder.position.set(o.x, baseY, o.z);
      holder.rotation.y = rot;
      holder.add(coping);
      this.root.add(holder);
    }

    // Optional flat platform behind the top edge at deck height.
    const platform = o.topPlatform && o.topPlatform > 0 ? o.topPlatform : 0;
    if (platform > 0) {
      const edgeZ = zMin;
      const [px, pz] = rotXZ(0, edgeZ - platform / 2, rot);
      this.box({
        id: `${id}:platform`,
        w: o.width,
        h: H,
        d: platform,
        x: o.x + px,
        y: baseY,
        z: o.z + pz,
        rotationY: rot,
        material,
        surface,
        tag: 'platform',
      });
    }

    this.obstacles.push({
      id,
      districtId: this.id,
      type: quarter ? 'quarterpipe' : 'bank',
      label: o.label ?? (quarter ? 'Quarter pipe' : 'Bank'),
      position: { x: o.x, y: baseY, z: o.z },
      size: { x: o.width, y: H, z: L + LIP + platform },
      rotationY: rot,
      difficulty: quarter ? 2 : 1,
      tags: [quarter ? 'transition' : 'bank'],
    });
  }

  /** Adds a fast-travel / respawn point. */
  addSpawn(id: string, label: string, x: number, y: number, z: number, yaw: number, kind: DistrictBuild['spawns'][number]['kind'] = 'checkpoint'): void {
    this.spawns.push({ id, label, kind, position: { x, y, z }, yaw, districtId: this.id });
  }

  addLandmark(id: string, name: string, description: string, x: number, y: number, z: number, radius = 8): void {
    this.landmarks.push({ id, districtId: this.id, name, description, position: { x, y, z }, radius });
  }

  finalize(bounds: { min: Vec3; max: Vec3 }): DistrictBuild {
    if (this.spawns.length === 0) {
      this.addSpawn(`${this.id}:spawn`, 'District spawn', 0, 0, 16, 0, 'spawn');
    }
    return {
      id: this.id,
      root: this.root,
      colliders: this.colliders,
      grinds: this.grinds,
      obstacles: this.obstacles,
      spawns: this.spawns,
      landmarks: this.landmarks,
      bounds,
    };
  }
}

/** Builds a rotated quaternion helper for agents. */
export function eulerQuat(rotX = 0, rotY = 0, rotZ = 0): Quat {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rotX, rotY, rotZ, 'YXZ'));
  return { x: q.x, y: q.y, z: q.z, w: q.w };
}

export interface SignPlaneOptions {
  fontSize?: number;
  padding?: number;
  /** Canvas width in pixels (default 512). */
  pxWidth?: number;
  /** Fallback/plain color used when no DOM is available. */
  background?: string;
  roughness?: number;
  /** Extra emissive self-illumination so signs read in shade (default 0.12). */
  emissiveIntensity?: number;
  doubleSided?: boolean;
}

/**
 * Small helper for adding text-based sign planes without external assets.
 * Node-safe: when `document` is unavailable a plain untextured plane mesh is
 * returned so tests and SSR can build kits/props without touching the DOM.
 */
export function makeSignPlane(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  opts: SignPlaneOptions = {},
): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(width, height);
  const side = opts.doubleSided ? THREE.DoubleSide : THREE.FrontSide;
  const makePlain = (): THREE.Mesh => {
    const plain = new THREE.MeshStandardMaterial({
      color: opts.background ?? '#f5ead6',
      roughness: opts.roughness ?? 0.72,
      metalness: 0.05,
      side,
    });
    const fallback = new THREE.Mesh(geo, plain);
    fallback.castShadow = false;
    fallback.receiveShadow = false;
    fallback.name = 'sign';
    return fallback;
  };

  if (typeof document === 'undefined') return makePlain();

  try {
    const pxW = Math.max(32, Math.round(opts.pxWidth ?? 512));
    const pxH = Math.max(32, Math.round((pxW * height) / Math.max(0.001, width)));
    const canvas = document.createElement('canvas');
    canvas.width = pxW;
    canvas.height = pxH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return makePlain();
    ctx.clearRect(0, 0, pxW, pxH);
    draw(ctx, pxW, pxH);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    const emissive = opts.emissiveIntensity ?? 0.12;
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: opts.roughness ?? 0.72,
      metalness: 0.05,
      side,
      emissive: emissive > 0 ? new THREE.Color('#ffffff') : new THREE.Color('#000000'),
      emissiveMap: emissive > 0 ? tex : null,
      emissiveIntensity: emissive,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.name = 'sign';
    mesh.userData.sign = true;
    return mesh;
  } catch {
    return makePlain();
  }
}
